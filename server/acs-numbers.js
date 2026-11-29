import { auditLog } from "./audit-log.js";
import { API, listNumbers, probe, SCOPES } from "./acs-setup.js";
import { config } from "./config.js";

/**
 * Admin › Communications › Phone numbers: what Azure Communication Services sells, and the resource's own numbers
 * searched, bought and released from the app with its own identity. Everything goes to the connected resource's data
 * plane (the Phone Numbers REST API, api-version API.phoneNumbers) with a token for https://communication.azure.com from
 * server/azure.js's credential (through acs-setup's probe, which the tests replace); no key and no SDK. A search holds
 * the numbers it finds for about 15 minutes; buying them starts their monthly charge on the resource's subscription;
 * releasing one gives it back to Azure for good. Searches, purchases and releases are long-running operations, followed
 * through their Operation-Location. The resource's numbers themselves are listed by server/acs-setup.js (listNumbers).
 */

export const TYPES = { tollFree: "Toll-free", geographic: "Local", mobile: "Mobile" };
const CAPABILITIES = new Set(["none", "inbound", "outbound", "inbound+outbound"]);
// The app places, answers and texts from its numbers itself (Call Automation, SMS): an application's numbers.
const ASSIGNMENT = "application";
const E164 = /^\+[1-9]\d{6,14}$/;
const COUNTRY = /^[A-Z]{2}$/;
const AREA_CODE = /^\d{1,8}$/;
const SEARCH_ID = /^[A-Za-z0-9_-]{8,100}$/;
/** How long the app waits on Azure; a purchase or a release still running then is followed in the background. */
export const timing = { pollMs: 1500, searchWaitMs: 60_000, purchaseWaitMs: 100_000, releaseWaitMs: 90_000, backgroundPollMs: 5000, backgroundMs: 20 * 60_000 };
// At most 10 numbers a search, and 10 searches in ten minutes (each one holds numbers for a while), whoever asks.
export const LIMITS = { quantity: 10, searches: 10, windowMs: 10 * 60_000 };
// What Azure sells changes rarely: kept for a while, read again when the resource changes.
const KEEP_MS = 30 * 60_000;
const USE_NAMES = { calls: "calls", sms: "texts", whatsapp: "WhatsApp" };
const CAN = {
  calling: { "inbound+outbound": "calls in and out", outbound: "calls out", inbound: "calls in" },
  sms: { "inbound+outbound": "texts in and out", outbound: "texts out", inbound: "texts in" },
};
const ELIGIBLE = "Azure sells phone numbers only to paid subscriptions (not free trials or Azure credits), and each country's numbers only to subscriptions billed in certain countries";
// What a search's or a purchase's error code means, in plain words.
const PROBLEM = {
  OutOfStock: "none are available right now; try another area code, other capabilities or fewer numbers",
  AuthorizationDenied: `Azure does not sell them to this resource's subscription. ${ELIGIBLE}`,
  MissingAddress: "Azure needs the organisation's address for these numbers; buy them in the Azure portal, which asks for it",
  InvalidAddress: "Azure refused the organisation's address for these numbers; check it in the Azure portal",
  InvalidOfferModel: "Azure does not offer them with these capabilities; choose other capabilities",
  NotEnoughLicenses: "the subscription has no licences left for these numbers",
  NoWallet: "the subscription has no way to pay for numbers (free trials and Azure credits can't buy them)",
  NotEnoughCredit: "the subscription has no credit left to pay for these numbers",
  NumbersPartiallyAcquired: "Azure bought only some of them; the list shows which",
  AllNumbersNotAcquired: "Azure could not get any of them",
  ReservationExpired: "Azure no longer holds them (a search holds numbers for about 15 minutes); search again",
  PurchaseFailed: "Azure could not complete the purchase; try again later",
  BillingUnavailable: "Azure's billing could not be reached; try again later",
  ProvisioningFailed: "Azure could not set them up; try again later",
  UnknownSearchError: "Azure could not complete the search; try again",
};

const trimSlash = (url) => String(url ?? "").replace(/\/+$/, "");
const short = (text, max = 220) => String(text ?? "").replace(/\s+/g, " ").trim().slice(0, max);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const bad = (message, status = 400) => Object.assign(new Error(message), { status });
const listed = (items) => (items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`);
const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
const round2 = (n) => Math.round(n * 100) / 100;
/** A phone number in international form (+ and digits), or null. */
const e164 = (value) => {
  const digits = String(value ?? "").replace(/[^\d]/g, "");
  return digits && E164.test(`+${digits}`) ? `+${digits}` : null;
};
const money = (cost) => (cost ? `${cost.currency ? `${cost.currency} ` : ""}${Number(cost.amount).toFixed(2)}` : null);

const regions = (() => {
  try {
    return new Intl.DisplayNames(["en-GB"], { type: "region" });
  } catch {
    return null;
  }
})();
// Azure's names for the countries it sells in (from its list), else the language's own.
const named = new Map();
function countryName(code) {
  if (named.has(code)) return named.get(code);
  try {
    return regions?.of(code) ?? code;
  } catch {
    return code;
  }
}

// ---------- requests ----------

/** A request failed: its HTTP status (0: none), Azure's error code and message, and its inner error's. */
function failure(httpStatus, code, message, inner = null, innerCode = null) {
  return Object.assign(new Error(short(message) || `HTTP ${httpStatus}`), { httpStatus, code: code ?? null, inner: inner ? short(inner) : null, innerCode: innerCode ?? null });
}

/** The connected resource's endpoint; refused while none is connected. */
function endpointOrRefuse() {
  const endpoint = trimSlash(config.acs.endpoint);
  if (!endpoint) throw bad("Connect the Communication Services resource first (1. The Communication Services resource)", 409);
  try {
    if (new URL(endpoint).protocol !== "https:") throw new Error("not https");
  } catch {
    throw bad(`The Communication Services endpoint set (${short(endpoint, 80)}) is not an https address: connect the resource again`, 409);
  }
  return endpoint;
}

/**
 * One request to the resource's Phone Numbers API with the app's identity: { status, data, headers }. A relative
 * address (Operation-Location, Location, nextLink) is taken on the resource's own host, the only host the token goes to.
 */
async function call(endpoint, target, { method = "GET", body, query = {}, timeoutMs = 20_000 } = {}) {
  const base = new URL(`${endpoint}/`);
  let url;
  try {
    url = new URL(target, base);
  } catch {
    throw failure(0, "BadLink", `Azure returned an address the app can't follow (${short(target, 80)})`);
  }
  if (url.protocol !== "https:" || url.host !== base.host) throw failure(0, "BadLink", `Azure pointed the app at ${url.host} instead of ${base.host}: not followed`);
  for (const [key, value] of Object.entries(query)) if (value !== undefined && value !== null && value !== "") url.searchParams.set(key, String(value));
  if (!url.searchParams.has("api-version")) url.searchParams.set("api-version", API.phoneNumbers);
  let token;
  try {
    token = await probe.token(SCOPES.acs);
  } catch (error) {
    throw failure(0, "NoIdentity", `The app could not sign in to Azure with its identity: ${short(error.message, 160)}`);
  }
  let response;
  try {
    response = await probe.fetch(url.href, {
      method,
      headers: { Authorization: `Bearer ${token}`, "Accept-Language": "en-US", ...(body !== undefined ? { "Content-Type": "application/json" } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (error) {
    throw failure(0, "Unreachable", `${base.host} could not be reached: ${short(error.message, 160)}`);
  }
  const text = await response.text().catch(() => "");
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = null;
  }
  if (!response.ok) {
    const e = data?.error ?? {};
    const inner = e.innererror ?? e.innerError ?? e.details?.[0] ?? null;
    throw failure(response.status, e.code ?? response.headers?.get?.("x-ms-error-code") ?? null, e.message ?? (text.startsWith("<") ? "" : text), inner?.message ?? null, inner?.code ?? null);
  }
  return { status: response.status, data, headers: response.headers };
}

/** Every page of a list (its nextLink carries the query), at most 20. */
async function pages(endpoint, path, key, query = {}) {
  const rows = [];
  let next = path;
  let q = query;
  for (let page = 0; next && page < 20; page++) {
    const { data } = await call(endpoint, next, { query: q });
    rows.push(...(Array.isArray(data?.[key]) ? data[key] : []));
    next = typeof data?.nextLink === "string" && data.nextLink ? data.nextLink : null;
    q = {};
  }
  return rows;
}

const statusOf = (data) => String(data?.status ?? "").toLowerCase();
const settled = (status) => status === "succeeded" || status === "failed";

/**
 * Follows a long-running operation through its Operation-Location until it ends or `waitMs` passes: the operation (its
 * status, resourceLocation and error), with `pending` while it still runs. A passing failure to read it is tried again.
 */
async function follow(endpoint, started, waitMs) {
  const location = started.headers?.get?.("operation-location");
  if (!location) return { status: "succeeded", resourceLocation: started.headers?.get?.("location") ?? null, location: null };
  const until = Date.now() + waitMs;
  let misses = 0;
  for (;;) {
    let op = null;
    let after = NaN;
    try {
      const { data, headers } = await call(endpoint, location);
      op = { ...data, status: statusOf(data) || "running", resourceLocation: data?.resourceLocation ?? headers?.get?.("location") ?? null };
      after = Number(headers?.get?.("retry-after"));
      misses = 0;
    } catch (error) {
      if (!(error.httpStatus === 0 || error.httpStatus >= 500 || error.httpStatus === 429) || ++misses > 3 || error.code === "BadLink" || error.code === "NoIdentity") throw error;
    }
    if (op && settled(op.status)) return { ...op, location };
    if (Date.now() >= until) return { ...(op ?? {}), status: op?.status ?? "running", pending: true, location };
    await sleep(Math.min(Math.max(after > 0 ? after * 1000 : 0, timing.pollMs), 10_000));
  }
}

/** Keeps following an operation after the request answered; `done(operation | null)` once it ends (null: no end seen). */
function followLater(endpoint, location, done) {
  const until = Date.now() + timing.backgroundMs;
  (async () => {
    while (Date.now() < until) {
      await sleep(timing.backgroundPollMs);
      try {
        const { data } = await call(endpoint, location);
        if (settled(statusOf(data))) return done({ ...data, status: statusOf(data) });
      } catch {
        // tried again at the next turn
      }
    }
    return done(null);
  })().catch(() => {});
}

const operationError = (op) => failure(0, op?.error?.code ?? "OperationFailed", op?.error?.message ?? "the operation failed", op?.error?.innererror?.message ?? op?.error?.details?.[0]?.message ?? null, op?.error?.innererror?.code ?? op?.error?.details?.[0]?.code ?? null);

/** What a failed request means for an administrator, in plain words. */
function plain(error, what) {
  if (error?.status) return error.message;
  if (["NoIdentity", "Unreachable", "BadLink"].includes(error?.code)) return error.message;
  if (error?.httpStatus === 401 || error?.httpStatus === 403) return `The app's identity may not ${what} (HTTP ${error.httpStatus}): give it Contributor on the Communication Services resource`;
  const text = `${error?.code ?? ""} ${error?.innerCode ?? ""} ${error?.message ?? ""} ${error?.inner ?? ""}`;
  const problem = Object.keys(PROBLEM).find((p) => new RegExp(`\\b${p}\\b`).test(text));
  if (problem) return `Communication Services could not ${what}: ${PROBLEM[problem]}.`;
  if (/missing locality/i.test(text)) return "Choose the city first: local numbers' area codes are listed by city";
  if (/unable to find phone numbers|no (phone )?numbers (are )?available|out of stock/i.test(text)) return `Communication Services has no numbers like these for this resource's subscription: ${PROBLEM.OutOfStock}.`;
  if (/eligib|billing (country|address|location)|not available to your|not supported for (your|this) (subscription|tenant)|free trial|azure credit|subscription type/i.test(text)) return `Communication Services would not ${what}: ${ELIGIBLE} (${short(error?.message, 160)}).`;
  if (error?.httpStatus === 429) return "Communication Services is busy (too many requests): try again in a minute";
  return `Communication Services refused to ${what}: ${short(error?.inner && error.inner !== error.message ? `${error.message} (${error.inner})` : error?.message, 240) || `HTTP ${error?.httpStatus}`}`;
}
/** The app's answer for a failed request to Azure: what Azure refused or an operation it ran and failed (409), Azure busy (429), else 502. */
function statusFor(error) {
  if (error?.status) return error.status;
  if (error?.httpStatus === 429) return 429;
  if (error?.httpStatus >= 400 && error.httpStatus < 500) return 409;
  if (error?.httpStatus === 0 && !["NoIdentity", "Unreachable", "BadLink"].includes(error.code)) return 409;
  return 502;
}
const refuse = (error, what) => (error?.status ? error : bad(plain(error, what), statusFor(error)));
const sentence = (text) => `${text.charAt(0).toUpperCase()}${text.slice(1)}`;

// ---------- what Communication Services sells ----------

const cache = new Map();
/** A list read once and kept for a while (per resource); a failure is not kept. */
function remember(key, fn) {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < KEEP_MS) return hit.promise;
  const promise = fn();
  cache.set(key, { at: Date.now(), promise });
  if (cache.size > 200) cache.delete(cache.keys().next().value);
  promise.catch(() => cache.delete(key));
  return promise;
}

function countryOf(value) {
  const code = String(value ?? "").trim().toUpperCase();
  if (!COUNTRY.test(code)) throw bad("Choose a country");
  return code;
}
function typeOf(value) {
  const v = String(value ?? "").trim().toLowerCase();
  const type = Object.keys(TYPES).find((t) => t.toLowerCase() === v);
  if (!type) throw bad("Choose the type of number: toll-free, local (geographic) or mobile");
  return type;
}
function capabilityOf(value, what) {
  const v = String(value ?? "none").trim().toLowerCase() || "none";
  if (!CAPABILITIES.has(v)) throw bad(`Choose what the numbers do with ${what}: inbound, outbound, inbound+outbound or none`);
  return v;
}

function costView(cost) {
  const amount = Number(cost?.amount);
  return cost && Number.isFinite(amount) ? { amount, currency: cost.currencyCode ?? null, every: cost.billingFrequency ?? "monthly" } : null;
}

function offeringView(o) {
  return { type: o?.phoneNumberType ?? null, assignment: o?.assignmentType ?? null, calling: o?.availableCapabilities?.calling ?? "none", sms: o?.availableCapabilities?.sms ?? "none", cost: costView(o?.cost) };
}

/** The countries Communication Services sells numbers in, by name: [{ code, name }]. */
export function countries() {
  const endpoint = endpointOrRefuse();
  return remember(`countries ${endpoint}`, async () => {
    let rows;
    try {
      rows = await pages(endpoint, "/availablePhoneNumbers/countries", "countries");
    } catch (error) {
      throw refuse(error, "list the countries it sells numbers in");
    }
    const list = [...new Map(rows.filter((c) => COUNTRY.test(c?.countryCode ?? "")).map((c) => [c.countryCode, { code: c.countryCode, name: short(c.localizedName, 80) || countryName(c.countryCode) }])).values()].sort((a, b) => a.name.localeCompare(b.name, "en"));
    for (const c of list) named.set(c.code, c.name);
    return { countries: list };
  });
}

/**
 * The numbers offered in a country for an application like this one: each type with the capabilities it can have and
 * its monthly cost. None: `note` says why (a country Azure does not sell to this subscription, or numbers for people only).
 */
export function offerings(country) {
  const endpoint = endpointOrRefuse();
  const code = countryOf(country);
  return remember(`offerings ${endpoint} ${code}`, async () => {
    const name = countryName(code);
    let rows;
    try {
      rows = await pages(endpoint, `/availablePhoneNumbers/countries/${code}/offerings`, "phoneNumberOfferings");
    } catch (error) {
      // Azure answers 404 ("unable to find phone numbers") for a country it sells nothing in.
      if (error.httpStatus === 404 || error.httpStatus === 400) rows = [];
      else throw refuse(error, `list the numbers it offers in ${name}`);
    }
    const all = rows.map(offeringView).filter((o) => TYPES[o.type]);
    const mine = all.filter((o) => o.assignment === ASSIGNMENT);
    const note = mine.length
      ? null
      : all.length
        ? `In ${name} Communication Services offers numbers for people only (Teams Phone users), not for an application like this one.`
        : `Communication Services offers no numbers in ${name} to this resource's subscription. ${ELIGIBLE}: see Countries and subscriptions.`;
    return { country: code, name, offerings: mine, note };
  });
}

/** The cities with numbers of a type in a country (local numbers' area codes are listed by city): [{ name, division }]. */
export function localities(country, type = "geographic") {
  const endpoint = endpointOrRefuse();
  const code = countryOf(country);
  const kind = typeOf(type || "geographic");
  return remember(`localities ${endpoint} ${code} ${kind}`, async () => {
    let rows;
    try {
      rows = await pages(endpoint, `/availablePhoneNumbers/countries/${code}/localities`, "phoneNumberLocalities", { phoneNumberType: kind });
    } catch (error) {
      throw refuse(error, `list the cities with ${TYPES[kind].toLowerCase()} numbers in ${countryName(code)}`);
    }
    const seen = new Map();
    for (const l of rows) {
      const name = short(l?.localizedName, 80);
      if (!name) continue;
      const division = short(l?.administrativeDivision?.abbreviatedName || l?.administrativeDivision?.localizedName, 40);
      seen.set(`${name}|${division}`, { name, division });
    }
    return { country: code, type: kind, localities: [...seen.values()].sort((a, b) => a.name.localeCompare(b.name, "en") || a.division.localeCompare(b.division, "en")) };
  });
}

/** The area codes with numbers of a type in a country; local (geographic) ones for a city (and its state or province). */
export function areaCodes(country, type, { locality = "", division = "" } = {}) {
  const endpoint = endpointOrRefuse();
  const code = countryOf(country);
  const kind = typeOf(type);
  const city = short(locality, 80);
  const region = short(division, 40);
  if (kind === "geographic" && !city) throw bad("Choose the city first: local numbers' area codes are listed by city");
  return remember(`areas ${endpoint} ${code} ${kind} ${city} ${region}`, async () => {
    let rows;
    try {
      rows = await pages(endpoint, `/availablePhoneNumbers/countries/${code}/areaCodes`, "areaCodes", { phoneNumberType: kind, assignmentType: ASSIGNMENT, locality: city, administrativeDivision: region });
    } catch (error) {
      throw refuse(error, `list the area codes of ${TYPES[kind].toLowerCase()} numbers in ${city || countryName(code)}`);
    }
    const list = [...new Set(rows.map((r) => String(r?.areaCode ?? "").trim()).filter((a) => AREA_CODE.test(a)))];
    return { country: code, type: kind, locality: city || null, division: region || null, areaCodes: list };
  });
}

// ---------- the resource's numbers: searched, bought, released ----------

/** What the app uses a number for now: "calls", "sms", "whatsapp" (as Admin › Communications lists the resource's numbers). */
export function usesOf(number) {
  const n = e164(number);
  if (!n) return [];
  return [e164(config.acs.callerId) === n && "calls", e164(config.sms.from) === n && "sms", e164(config.whatsapp.number) === n && "whatsapp"].filter(Boolean);
}

const does = ({ calling, sms }) => [CAN.calling[calling], CAN.sms[sms]].filter(Boolean).join(", ") || "no calls or texts";
/** "2 toll-free numbers in United States (area code 877) for calls in and out, texts in and out". */
const describe = ({ name, type, calling, sms, areaCode, quantity }) => `${plural(quantity, `${(TYPES[type] ?? "phone").toLowerCase()} number`)} in ${name}${areaCode ? ` (area code ${areaCode})` : ""} for ${does({ calling, sms })}`;

function searchView(r, asked = {}) {
  const cost = costView(r?.cost);
  const phoneNumbers = (Array.isArray(r?.phoneNumbers) ? r.phoneNumbers : []).map((n) => e164(n)).filter(Boolean);
  return {
    searchId: typeof r?.searchId === "string" ? r.searchId : (asked.searchId ?? null),
    country: asked.country ?? null,
    name: asked.name ?? null,
    type: r?.phoneNumberType ?? asked.type ?? null,
    calling: r?.capabilities?.calling ?? asked.calling ?? "none",
    sms: r?.capabilities?.sms ?? asked.sms ?? "none",
    areaCode: asked.areaCode ?? null,
    asked: asked.quantity ?? null,
    phoneNumbers,
    cost,
    total: cost ? { amount: round2(cost.amount * phoneNumbers.length), currency: cost.currency, every: cost.every } : null,
    expiresAt: typeof r?.searchExpiresBy === "string" ? r.searchExpiresBy : null,
    agreementRequired: r?.isAgreementToNotResellRequired === true,
    problem: r?.error && r.error !== "NoError" ? String(r.error) : null,
  };
}

const listeners = new Set();
/** Calls `fn()` when the resource's numbers changed: bought or released (also when Azure finishes after the request). */
export function onNumbersChanged(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
function changed() {
  for (const fn of listeners) {
    try {
      fn();
    } catch {
      // a listener's failure is its own
    }
  }
}

const TARGET = "Communications › Phone numbers";
function audit(outcome, action, { who = null, severity, detail, data } = {}) {
  auditLog.record({ category: "admin", action, outcome, severity, ...(who ? { actor: who } : {}), target: TARGET, detail, source: "acs-numbers", data });
}

const searches = new Map();
let searchTimes = [];
function takeSearch() {
  const now = Date.now();
  searchTimes = searchTimes.filter((at) => now - at < LIMITS.windowMs);
  if (searchTimes.length >= LIMITS.searches) {
    const minutes = Math.max(1, Math.ceil((searchTimes[0] + LIMITS.windowMs - now) / 60_000));
    throw bad(`${LIMITS.searches} searches in ten minutes, and each one holds numbers for a while: try again in ${plural(minutes, "minute")}`, 429);
  }
  searchTimes.push(now);
}
function keepSearch(view) {
  const now = Date.now();
  for (const [id, s] of searches) if (now - s.at > 60 * 60_000) searches.delete(id);
  searches.set(view.searchId, { ...view, at: now });
  if (searches.size > 50) searches.delete(searches.keys().next().value);
}

/**
 * Searches the numbers Communication Services has for this application: Azure holds the ones it finds for about 15
 * minutes (nothing is bought). Returns { searchId, phoneNumbers, cost (each, a month), total, expiresAt, agreementRequired }.
 */
export async function search(input = {}, who = null) {
  const endpoint = endpointOrRefuse();
  const code = countryOf(input.country);
  const type = typeOf(input.type);
  const calling = capabilityOf(input.calling, "calls");
  const sms = capabilityOf(input.sms, "texts");
  if (calling === "none" && sms === "none") throw bad("Choose what the numbers do: calls, texts or both");
  const areaCode = String(input.areaCode ?? "").trim();
  if (areaCode && !AREA_CODE.test(areaCode)) throw bad("An area code is digits only, e.g. 425");
  const quantity = input.quantity === undefined || input.quantity === null || input.quantity === "" ? 1 : Number(input.quantity);
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > LIMITS.quantity) throw bad(`Search for 1 to ${LIMITS.quantity} numbers at a time`);
  takeSearch();
  const asked = { country: code, name: countryName(code), type, calling, sms, areaCode: areaCode || null, quantity };
  const what = describe(asked);
  let view;
  try {
    const started = await call(endpoint, `/availablePhoneNumbers/countries/${code}/:search`, { method: "POST", body: { phoneNumberType: type, assignmentType: ASSIGNMENT, capabilities: { calling, sms }, ...(areaCode ? { areaCode } : {}), quantity }, timeoutMs: 30_000 });
    const searchId = started.headers?.get?.("search-id") || started.data?.searchId || null;
    const op = await follow(endpoint, started, timing.searchWaitMs);
    if (op.pending) throw bad("Communication Services is still searching after a minute: try again (anything it holds is let go by itself)", 504);
    if (op.status === "failed") throw operationError(op);
    const result = await call(endpoint, op.resourceLocation || `/availablePhoneNumbers/searchResults/${encodeURIComponent(searchId ?? "")}`);
    view = searchView(result.data, { ...asked, searchId });
  } catch (error) {
    const refusal = refuse(error, `find ${what}`);
    audit("failure", `Searched for phone numbers in ${asked.name}`, { who, detail: `${what}: ${refusal.message}`, data: { country: code, type, calling, sms, areaCode: areaCode || null, quantity } });
    throw refusal;
  }
  if (!view.phoneNumbers.length || !view.searchId) {
    const message = `No numbers found: ${what}. ${sentence(PROBLEM[view.problem] ?? PROBLEM.OutOfStock)}.`;
    audit("failure", `Searched for phone numbers in ${asked.name}`, { who, detail: message, data: { country: code, type, calling, sms, areaCode: areaCode || null, quantity, problem: view.problem } });
    throw bad(message, 409);
  }
  keepSearch(view);
  audit("success", `Searched for phone numbers in ${asked.name}: ${plural(view.phoneNumbers.length, "number")} held`, {
    who,
    severity: "low",
    detail: `${what}: ${view.phoneNumbers.join(", ")}${view.cost ? ` · ${money(view.cost)} a month each` : ""}${view.expiresAt ? ` · held until ${view.expiresAt}` : ""}`,
    data: { searchId: view.searchId, country: code, type, calling, sms, areaCode: areaCode || null, quantity, found: view.phoneNumbers.length, cost: view.cost },
  });
  return view;
}

/**
 * Follows a change Azure accepted (a purchase or a release) for `waitMs`: its end goes through `settle` (the answer and
 * its audit entry), then `done` and every listener. Still running then: { pending: true }, and it is followed in the
 * background, where `settle`, `done` and the listeners run once it ends.
 */
async function carryOut(endpoint, started, waitMs, settle, done) {
  let op;
  try {
    op = await follow(endpoint, started, waitMs);
  } catch (error) {
    op = { pending: true, location: started.headers?.get?.("operation-location") ?? null, unread: plain(error, "follow it") };
  }
  if (op.pending && op.location) {
    followLater(endpoint, op.location, (end) => {
      try {
        settle(end);
      } finally {
        done();
        changed();
      }
    });
    return { pending: true, unread: op.unread ?? null };
  }
  try {
    return settle(op.pending ? null : op);
  } finally {
    done();
    changed();
  }
}

const buying = new Set();

/**
 * Buys the numbers a search holds (typed confirmation "buy"; the agreement not to resell them when Azure asks for it).
 * { ok: true, phoneNumbers } once Azure has bought them; { ok: null, pending: true } while it is still buying (followed
 * in the background: the list changes when it finishes).
 */
export async function purchase(input = {}, who = null) {
  const endpoint = endpointOrRefuse();
  const searchId = String(input.searchId ?? "").trim();
  if (!SEARCH_ID.test(searchId)) throw bad("Search for numbers first: buying takes the numbers a search holds");
  if (String(input.confirm ?? "").trim().toLowerCase() !== "buy") throw bad("Type buy to confirm: buying the numbers starts their monthly charge");
  if (buying.has(searchId)) throw bad("These numbers are being bought already", 409);
  // The search as Azure holds it now: its numbers, their cost, how long they are held and whether Azure asks for the agreement.
  let held;
  try {
    held = searchView((await call(endpoint, `/availablePhoneNumbers/searchResults/${encodeURIComponent(searchId)}`)).data, searches.get(searchId) ?? { searchId });
  } catch (error) {
    if (error.httpStatus === 404) throw bad("Azure no longer holds these numbers (a search holds them for about 15 minutes): search again", 409);
    throw refuse(error, "read the numbers the search holds");
  }
  if (!held.phoneNumbers.length) throw bad("The search holds no numbers to buy: search again", 409);
  if (held.expiresAt && Date.parse(held.expiresAt) <= Date.now()) throw bad("Azure no longer holds these numbers (a search holds them for about 15 minutes): search again", 409);
  if (held.agreementRequired && input.agreeToNotResell !== true) throw bad("Azure sells these numbers only to buyers who agree not to resell them: tick the agreement to buy them");
  const count = plural(held.phoneNumbers.length, "phone number");
  const numbers = listed(held.phoneNumbers);
  const each = held.cost ? ` · ${money(held.cost)} a month each` : "";
  const data = { searchId, phoneNumbers: held.phoneNumbers, cost: held.cost, total: held.total, country: held.country, type: held.type };
  const settle = (op) => {
    if (op?.status === "succeeded") {
      audit("success", `Bought ${count}`, { who, severity: "high", detail: `${numbers}${each}${held.total && held.phoneNumbers.length > 1 ? ` (${money(held.total)} a month)` : ""}`, data });
      return { ok: true, phoneNumbers: held.phoneNumbers, cost: held.cost, total: held.total, detail: `Bought ${numbers}${held.cost ? ` at ${money(held.cost)} a month each` : ""}: choose what ${held.phoneNumbers.length === 1 ? "it is" : "each one is"} for in the list (Calls, Texts, WhatsApp)` };
    }
    const detail = op ? plain(operationError(op), `buy ${numbers}`) : `Azure did not say whether it bought ${numbers}: check the list, or the resource's Phone numbers in the Azure portal`;
    audit(op ? "failure" : "info", `Buying ${count} ${op ? "failed" : "did not finish"}`, { who, severity: "medium", detail, data });
    return { ok: false, detail, status: op ? 409 : 504 };
  };
  buying.add(searchId);
  let started;
  try {
    started = await call(endpoint, "/availablePhoneNumbers/:purchase", { method: "POST", body: { searchId, ...(held.agreementRequired || input.agreeToNotResell === true ? { agreeToNotResell: true } : {}) }, timeoutMs: 30_000 });
  } catch (error) {
    buying.delete(searchId);
    const refusal = refuse(error, `buy ${numbers}`);
    audit("failure", `Buying ${count} failed`, { who, severity: "medium", detail: refusal.message, data });
    throw refusal;
  }
  const outcome = await carryOut(endpoint, started, timing.purchaseWaitMs, settle, () => buying.delete(searchId));
  if (outcome.pending) {
    audit("info", `Started buying ${count}`, { who, severity: "medium", detail: `${numbers}${each}: Azure is still buying ${held.phoneNumbers.length === 1 ? "it" : "them"}`, data });
    return { ok: null, pending: true, phoneNumbers: held.phoneNumbers, cost: held.cost, total: held.total, detail: `Azure is still buying ${numbers}${outcome.unread ? ` (${outcome.unread})` : ""}: ${held.phoneNumbers.length === 1 ? "it shows" : "they show"} in the list once it finishes (a purchase can take a few minutes)` };
  }
  if (!outcome.ok) throw bad(outcome.detail, outcome.status);
  return outcome;
}

const releasing = new Set();

/**
 * Releases one of the resource's numbers (typed confirmation: the number). Refused while the app uses it for calls,
 * texts or WhatsApp, unless `force`. { ok: true } once released; { ok: null, pending: true } while Azure is still at it.
 */
export async function release(input = {}, who = null) {
  const endpoint = endpointOrRefuse();
  const number = e164(input.phoneNumber);
  if (!number) throw bad("Choose the number to release");
  if (e164(input.confirm) !== number) throw bad(`Type the number (${number}) to confirm: releasing it gives it back to Azure for good`);
  const uses = usesOf(number);
  const used = listed(uses.map((u) => USE_NAMES[u]));
  if (uses.length && input.force !== true) throw bad(`${number} is the app's number for ${used}: choose another number for ${used} first (Use for, in the list), or release it anyway`, 409);
  if (releasing.has(number)) throw bad(`${number} is being released already`, 409);
  let mine;
  try {
    mine = (await listNumbers(endpoint)).find((n) => n.number === number) ?? null;
  } catch (error) {
    throw refuse(error, "read the resource's numbers");
  }
  if (!mine) throw bad(`${number} is not one of the resource's numbers`, 404);
  const data = { phoneNumber: number, country: mine.country, type: mine.type, cost: mine.cost, uses, forced: uses.length > 0 };
  const after = uses.length ? `. It was the app's number for ${used}: choose another number for ${used}` : "";
  const settle = (op) => {
    if (op?.status === "succeeded") {
      audit("success", `Released phone number ${number}`, { who, severity: "high", detail: `${number}${mine.type ? ` (${(TYPES[mine.type] ?? mine.type).toLowerCase()}${mine.country ? `, ${mine.country}` : ""})` : ""} is no longer the resource's${uses.length ? `; it was the app's number for ${used}, released anyway` : ""}`, data });
      return { ok: true, phoneNumber: number, uses, detail: `Released ${number}: it is no longer the resource's${after}` };
    }
    const detail = op ? plain(operationError(op), `release ${number}`) : `Azure did not say whether it released ${number}: check the list`;
    audit(op ? "failure" : "info", `Releasing phone number ${number} ${op ? "failed" : "did not finish"}`, { who, severity: "medium", detail, data });
    return { ok: false, detail, status: op ? 409 : 504 };
  };
  releasing.add(number);
  let started;
  try {
    started = await call(endpoint, `/phoneNumbers/${encodeURIComponent(number)}`, { method: "DELETE" });
  } catch (error) {
    releasing.delete(number);
    const refusal = error.httpStatus === 404 ? bad(`${number} is not one of the resource's numbers`, 404) : refuse(error, `release ${number}`);
    audit("failure", `Releasing phone number ${number} failed`, { who, severity: "medium", detail: refusal.message, data });
    throw refusal;
  }
  const outcome = await carryOut(endpoint, started, timing.releaseWaitMs, settle, () => releasing.delete(number));
  if (outcome.pending) {
    audit("info", `Started releasing phone number ${number}`, { who, severity: "medium", detail: `Azure is still releasing ${number}${uses.length ? `; it was the app's number for ${used}` : ""}`, data });
    return { ok: null, pending: true, phoneNumber: number, uses, detail: `Azure is still releasing ${number}${outcome.unread ? ` (${outcome.unread})` : ""}: it leaves the list once it finishes${after}` };
  }
  if (!outcome.ok) throw bad(outcome.detail, outcome.status);
  return outcome;
}

/** For the tests: what was read, searched and counted, forgotten. */
export function resetNumbersForTests() {
  cache.clear();
  searches.clear();
  named.clear();
  searchTimes = [];
  buying.clear();
  releasing.clear();
}
