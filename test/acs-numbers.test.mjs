// Phone numbers added in the app (server/acs-numbers.js, Admin › Communications › 2. Phone numbers): what Communication
// Services sells (its countries, each country's numbers for an application with their monthly cost, the cities and area
// codes) read with the app's identity; a search followed through its operation to the numbers Azure holds, their cost and
// until when; a purchase only with "buy" typed (and the agreement not to resell when Azure asks), followed to its end,
// also after the answer; a release only with the number typed and never of a number the app uses unless forced; Azure's
// refusals in plain words; each one in the audit log, and all of it the Global Administrator's alone. A real Express app
// with the app's guards on a local port; Communication Services is a fake behind a mocked fetch: nothing reaches Azure.
import { after, before, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "acs-numbers-"));
const file = (name) => path.join(scratch, `${name}.json`);
const HOST = "acs-numbers.unitedstates.communication.azure.com";
// The numbers the app uses: calls and texts from one, WhatsApp on another.
const CALLS = "+18885550100";
const WHATSAPP = "+18885550101";
const SPARE = "+14255550123";
for (const key of ["PUBLIC_HOSTNAME", "ACCESS_REQUIRE_SIGN_IN", "AUTH_SIGN_IN", "AZURE_TENANT_ID", "ACS_RESOURCE_ID", "SQL_SERVER", "SQL_DATABASE", "SMS_COUNTRIES", "WHATSAPP_PROVIDER", "WHATSAPP_CHANNEL_ID", "M365_MAILBOX", "INFOBIP_BASE_URL", "INFOBIP_API_KEY", "INFOBIP_SMS_SENDER", "INFOBIP_WHATSAPP_SENDER"]) delete process.env[key];
Object.assign(process.env, {
  ACS_ENDPOINT: `https://${HOST}`,
  ACS_CALLER_ID: CALLS,
  SMS_FROM: CALLS,
  WHATSAPP_NUMBER: WHATSAPP,
  VOICELIVE_ENDPOINT: "https://ai.example.invalid",
  EMBEDDING_ENDPOINT: "https://ai.example.invalid",
  SEARCH_ENDPOINT: "https://search.example.invalid",
  CHAT_DEPLOYMENT: "",
  SETTINGS_FILE: file("settings"),
  ACCESS_FILE: file("access"),
  DIRECTORY_FILE: file("directory"),
  DIRECTORY_SNAPSHOT_FILE: file("snapshot"),
  INDUSTRY_FILE: file("industry"),
  PLATFORM_FILE: file("platform"),
  INTEGRATIONS_FILE: file("integrations"),
  AUDIT_LOG_STORE: "file",
  AUDIT_LOG_FILE: path.join(scratch, "audit-log.jsonl"),
});
process.on("exit", () => fs.rmSync(scratch, { recursive: true, force: true }));
// Someone of the organisation the console may view the app as (sign-in is off in the tests).
const VIEWER = "dddddddd-0000-4000-8000-000000000002";
fs.writeFileSync(process.env.DIRECTORY_SNAPSHOT_FILE, JSON.stringify({ version: 1, source: "snapshot", syncedAt: "2026-11-01T00:00:00.000Z", users: [{ id: VIEWER, displayName: "Nadia Saleh", userPrincipalName: "nadia@contoso.test", mail: "nadia@contoso.test", jobTitle: null, department: null, accountEnabled: true, userType: "Member" }], groups: [] }));

// ---- Communication Services, faked behind fetch: what it sells, its numbers and its long-running operations ----
const realFetch = globalThis.fetch;
const sent = [];
const json = (body, status = 200, headers = {}) => new Response(body === undefined ? null : JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });
const cost = (amount) => ({ amount, currencyCode: "USD", billingFrequency: "monthly" });
const OFFERINGS = {
  US: [
    { phoneNumberType: "geographic", assignmentType: "person", availableCapabilities: { calling: "inbound+outbound", sms: "none" }, cost: cost(1) },
    { phoneNumberType: "geographic", assignmentType: "application", availableCapabilities: { calling: "inbound+outbound", sms: "none" }, cost: cost(1) },
    { phoneNumberType: "tollFree", assignmentType: "application", availableCapabilities: { calling: "inbound+outbound", sms: "inbound+outbound" }, cost: cost(2) },
  ],
  GB: [{ phoneNumberType: "tollFree", assignmentType: "application", availableCapabilities: { calling: "inbound+outbound", sms: "none" }, cost: cost(2) }],
  CA: [{ phoneNumberType: "geographic", assignmentType: "person", availableCapabilities: { calling: "outbound", sms: "outbound" }, cost: cost(1) }],
  AE: [],
};
const number = (phoneNumber, type, calling, sms) => ({ phoneNumber, countryCode: "US", phoneNumberType: type, capabilities: { calling, sms }, assignmentType: "application", purchaseDate: "2026-01-05T10:00:00Z", cost: cost(type === "tollFree" ? 2 : 1) });
const azure = {
  numbers: [],
  searches: new Map(),
  operations: new Map(),
  // What the next search finds: its numbers, polls before it ends, whether Azure asks for the agreement, how it fails.
  plan: {},
  seq: 0,
};
function reset() {
  azure.numbers = [number(CALLS, "tollFree", "inbound+outbound", "inbound+outbound"), number(WHATSAPP, "tollFree", "inbound+outbound", "inbound+outbound"), number(SPARE, "geographic", "inbound+outbound", "none")];
  azure.searches.clear();
  azure.operations.clear();
  azure.plan = {};
}
/** A long-running operation: "running" for `polls - 1` reads, then its end (and what it changes, once). */
function operation(kind, id, { polls = 1, end = "succeeded", error = null, resourceLocation = null, done = null } = {}) {
  const opId = `${kind}_${id}`;
  azure.operations.set(opId, { opId, kind, polls, reads: 0, end, error, resourceLocation, done });
  return opId;
}
function readOperation(opId) {
  const op = azure.operations.get(opId);
  if (!op) return json({ error: { code: "NotFound", message: "Operation not found" } }, 404);
  op.reads += 1;
  const over = op.reads >= op.polls;
  if (over && op.done) {
    op.done();
    op.done = null;
  }
  const status = over ? op.end : "running";
  return json({ id: opId, operationType: op.kind, status, createdDateTime: "2026-11-27T10:00:00Z", ...(status === "succeeded" && op.resourceLocation ? { resourceLocation: op.resourceLocation } : {}), ...(status === "failed" ? { error: op.error } : {}) });
}

function acs({ method, path: p, query, body }) {
  if (query["api-version"] !== "2025-06-01") return json({ error: { code: "ApiVersionUnspecified", message: "An API version is required" } }, 400);
  if (method === "GET" && p === "/availablePhoneNumbers/countries") {
    // Two pages: the first one's nextLink is relative and carries the query, as Azure's does.
    if (query.skip === "2") return json({ countries: [{ countryCode: "GB", localizedName: "United Kingdom" }, { countryCode: "AE", localizedName: "United Arab Emirates" }], nextLink: null });
    return json({ countries: [{ countryCode: "US", localizedName: "United States" }, { countryCode: "CA", localizedName: "Canada" }], nextLink: "/availablePhoneNumbers/countries?skip=2&maxPageSize=2&api-version=2025-06-01" });
  }
  const offer = /^\/availablePhoneNumbers\/countries\/([A-Z]{2})\/offerings$/.exec(p);
  if (method === "GET" && offer) {
    if (!OFFERINGS[offer[1]]) return json({ error: { code: "InternalError", message: "The server encountered an internal error.", innererror: { code: "NotFound", message: "We are unable to find phone numbers matching the given capabilities." } } }, 404);
    return json({ phoneNumberOfferings: OFFERINGS[offer[1]], nextLink: null });
  }
  if (method === "GET" && /^\/availablePhoneNumbers\/countries\/US\/localities$/.test(p)) {
    return json({ phoneNumberLocalities: [{ localizedName: "Seattle", administrativeDivision: { localizedName: "WA", abbreviatedName: "WA" } }, { localizedName: "Anchorage", administrativeDivision: { localizedName: "AK", abbreviatedName: "AK" } }], nextLink: null });
  }
  if (method === "GET" && /^\/availablePhoneNumbers\/countries\/US\/areaCodes$/.test(p)) {
    if (query.phoneNumberType === "geographic" && !query.locality) return json({ error: { code: "MissingInput", message: "Request was missing locality." } }, 400);
    return json({ areaCodes: query.phoneNumberType === "tollFree" ? [{ areaCode: "877" }, { areaCode: "866" }] : query.locality === "Seattle" ? [{ areaCode: "206" }, { areaCode: "425" }] : [], nextLink: null });
  }
  const searching = /^\/availablePhoneNumbers\/countries\/([A-Z]{2})\/:search$/.exec(p);
  if (method === "POST" && searching) {
    const plan = azure.plan;
    if (plan.refuse) return json({ error: plan.refuse }, plan.refuseStatus ?? 403);
    const id = `0000000${++azure.seq}-aaaa-4bbb-8ccc-dddddddddddd`;
    azure.searches.set(id, {
      searchId: id,
      phoneNumbers: plan.numbers ?? [],
      phoneNumberType: body.phoneNumberType,
      assignmentType: body.assignmentType,
      capabilities: body.capabilities,
      cost: cost(body.phoneNumberType === "tollFree" ? 2 : 1),
      searchExpiresBy: new Date(Date.now() + (plan.expiresInMs ?? 15 * 60_000)).toISOString(),
      isAgreementToNotResellRequired: plan.agreement === true,
      ...(plan.outOfStock ? { errorCode: 1000, error: "OutOfStock" } : {}),
    });
    const opId = operation("search", id, { polls: plan.polls ?? 1, end: plan.fail ? "failed" : "succeeded", error: plan.fail ?? null, resourceLocation: `/availablePhoneNumbers/searchResults/${id}` });
    const where = plan.elsewhere ? `https://elsewhere.example/phoneNumbers/operations/${opId}` : `/phoneNumbers/operations/${opId}`;
    return json(undefined, 202, { "operation-location": where, location: `/availablePhoneNumbers/searchResults/${id}`, "operation-id": opId, "search-id": id });
  }
  const reading = /^\/phoneNumbers\/operations\/(.+)$/.exec(p);
  if (method === "GET" && reading) return readOperation(reading[1]);
  const result = /^\/availablePhoneNumbers\/searchResults\/(.+)$/.exec(p);
  if (method === "GET" && result) return azure.searches.has(result[1]) ? json(azure.searches.get(result[1])) : json({ error: { code: "NotFound", message: "Search result not found" } }, 404);
  if (method === "POST" && p === "/availablePhoneNumbers/:purchase") {
    const held = azure.searches.get(body.searchId);
    if (!held) return json({ error: { code: "NotFound", message: "Search not found" } }, 404);
    const plan = azure.plan;
    const opId = operation("purchase", body.searchId, {
      polls: plan.purchasePolls ?? 2,
      end: plan.purchaseFails ? "failed" : "succeeded",
      error: plan.purchaseFails ?? null,
      done: plan.purchaseFails ? null : () => {
        azure.numbers.push(...held.phoneNumbers.map((n) => number(n, held.phoneNumberType, held.capabilities.calling, held.capabilities.sms)));
        azure.searches.delete(body.searchId);
      },
    });
    return json(undefined, 202, { "operation-location": `/phoneNumbers/operations/${opId}`, "operation-id": opId, "purchase-id": body.searchId });
  }
  if (method === "GET" && p === "/phoneNumbers") return json({ phoneNumbers: azure.numbers, nextLink: null });
  const releasing = /^\/phoneNumbers\/(\+\d+)$/.exec(p);
  if (method === "DELETE" && releasing) {
    if (!azure.numbers.some((n) => n.phoneNumber === releasing[1])) return json({ error: { code: "NotFound", message: "Phone number not found" } }, 404);
    const opId = operation("releasePhoneNumber", `${++azure.seq}`, { polls: 2, done: () => (azure.numbers = azure.numbers.filter((n) => n.phoneNumber !== releasing[1])) });
    return json(undefined, 202, { "operation-location": `/phoneNumbers/operations/${opId}`, "operation-id": opId, "release-id": opId });
  }
  return json({ error: { code: "NotFound", message: `no fake for ${method} ${p}` } }, 404);
}

globalThis.fetch = async (url, init = {}) => {
  const u = new URL(String(url));
  if (u.hostname === "127.0.0.1") return realFetch(url, init);
  const entry = { method: init.method ?? "GET", host: u.host, path: decodeURIComponent(u.pathname), query: Object.fromEntries(u.searchParams), body: init.body ? JSON.parse(init.body) : undefined, auth: init.headers?.Authorization ?? null };
  sent.push(entry);
  if (u.host !== HOST) throw new TypeError("fetch failed");
  return acs(entry);
};

const { credential } = await import("../server/azure.js");
credential.getToken = async () => ({ token: "app-token", expiresOnTimestamp: Date.now() + 3_600_000 });
const express = (await import("express")).default;
const { createApp } = await import("../server/routing.js");
const { access, authorize, authorizeRead, readRuleFor, ruleFor } = await import("../server/access.js");
const { directory } = await import("../server/directory.js");
const { people } = await import("../server/entra-people.js");
const { settings } = await import("../server/settings.js");
const { auditLog } = await import("../server/audit-log.js");
const { config } = await import("../server/config.js");
const numbers = await import("../server/acs-numbers.js");
const routes = await import("../server/routes/communications.js");
people.token = async () => {
  throw new Error("no Microsoft Graph in the tests");
};
await directory.load();
await access.load();
await settings.load();

// The app's own route helpers, as server/index.js has them.
const errorRoute = (handler) => async (req, res) => {
  try {
    res.json(await handler(req));
  } catch (error) {
    if (!error.status) throw error;
    res.status(error.status).json({ error: error.message });
  }
};
const adminRoute = (handler) => errorRoute((req) => handler(req, req.identity ?? access.identity(req)));
const broadcasts = [];
const app = createApp();
app.use(express.json({ limit: "16kb" }));
app.use(authorize);
app.use(authorizeRead);
routes.default(app, { adminRoute, errorRoute, broadcast: (message) => broadcasts.push(message) });
app.use((error, _req, res, _next) => res.status(500).json({ error: error.message }));
let base = "";
let server;
before(async () => {
  server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => {
  server.closeAllConnections?.();
  server.close();
});

async function call(method, p, { body, as = null } = {}) {
  const r = await realFetch(`${base}${p}`, { method, headers: { ...(body ? { "content-type": "application/json" } : {}), ...(as ? { "x-view-as": as } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const text = await r.text();
  let data = null;
  try {
    data = JSON.parse(text);
  } catch {
    data = null;
  }
  return { status: r.status, body: data };
}
const get = (p, options) => call("GET", p, options);
const post = (p, body, options = {}) => call("POST", p, { ...options, body });
const SEARCH = "/api/communications/numbers/search";
const BUY = "/api/communications/numbers/purchase";
const RELEASE = "/api/communications/numbers/release";
const TOLL_FREE = { country: "US", type: "tollFree", calling: "inbound+outbound", sms: "inbound+outbound", areaCode: "877", quantity: 2 };
/** This module's audit entries, newest first. */
const entries = () => auditLog.recent(200).filter((e) => e.source === "acs-numbers");
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(check, what, ms = 5000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (check()) return;
    await sleep(10);
  }
  assert.fail(`Timed out waiting for ${what}`);
}

beforeEach(() => {
  reset();
  numbers.resetNumbersForTests();
  Object.assign(numbers.timing, { pollMs: 1, searchWaitMs: 3000, purchaseWaitMs: 3000, releaseWaitMs: 3000, backgroundPollMs: 2, backgroundMs: 5000 });
  sent.length = 0;
  broadcasts.length = 0;
  auditLog.resetForTests();
});

test("what Azure sells and every change to the numbers are the Global Administrator's alone", async () => {
  for (const p of ["countries", "offerings", "localities", "area-codes"]) assert.equal(readRuleFor(`/api/communications/numbers/${p}`).permission, "*", p);
  for (const p of [SEARCH, BUY, RELEASE]) assert.equal(ruleFor("POST", p).permission, "*", p);
  // A General Manager holds every permission but the settings: Communications' setup, yes; buying numbers, no.
  await access.assign({ principalType: "user", principalId: VIEWER, roleId: "general-manager", justification: "Runs the operation" }, { kind: "presenter", name: "Test Admin" });
  assert.equal(readRuleFor("/api/communications/setup").permission, "integrations.manage");
  for (const p of ["/api/communications/numbers/countries", "/api/communications/numbers/offerings?country=US"]) {
    const r = await get(p, { as: VIEWER });
    assert.equal(r.status, 403, p);
    assert.match(r.body.error, /^Nadia Saleh /);
  }
  for (const [p, body] of [
    [SEARCH, TOLL_FREE],
    [BUY, { searchId: "00000001-aaaa-4bbb-8ccc-dddddddddddd", confirm: "buy" }],
    [RELEASE, { phoneNumber: SPARE, confirm: SPARE }],
  ])
    assert.equal((await post(p, body, { as: VIEWER })).status, 403, p);
  assert.equal(sent.length, 0, "nothing reached Azure");
  assert.deepEqual(entries(), []);
  assert.equal((await get("/api/communications/numbers/countries")).status, 200, "the presenter is a Global Administrator");
});

test("what Communication Services sells: its countries by name, and a country's numbers for an application with their monthly cost", async () => {
  let r = await get("/api/communications/numbers/countries");
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.countries, [
    { code: "CA", name: "Canada" },
    { code: "AE", name: "United Arab Emirates" },
    { code: "GB", name: "United Kingdom" },
    { code: "US", name: "United States" },
  ]);
  // Both pages were read on the resource itself, with the app's own token and the API version.
  assert.deepEqual(sent.map((s) => [s.host, s.path, s.query.skip ?? null]), [[HOST, "/availablePhoneNumbers/countries", null], [HOST, "/availablePhoneNumbers/countries", "2"]]);
  assert.ok(sent.every((s) => s.auth === "Bearer app-token" && s.query["api-version"] === "2025-06-01"));
  r = await get("/api/communications/numbers/offerings?country=us");
  assert.equal(r.status, 200);
  assert.deepEqual(r.body, {
    country: "US",
    name: "United States",
    offerings: [
      { type: "geographic", assignment: "application", calling: "inbound+outbound", sms: "none", cost: { amount: 1, currency: "USD", every: "monthly" } },
      { type: "tollFree", assignment: "application", calling: "inbound+outbound", sms: "inbound+outbound", cost: { amount: 2, currency: "USD", every: "monthly" } },
    ],
    note: null,
  });
  // Read once, then kept: asking again does not reach Azure.
  const reads = sent.length;
  await get("/api/communications/numbers/offerings?country=US");
  assert.equal(sent.length, reads);
  // A country Azure sells nothing in to this subscription (an empty list, or a 404), or numbers for people only: said plainly.
  r = await get("/api/communications/numbers/offerings?country=AE");
  assert.deepEqual([r.status, r.body.offerings], [200, []]);
  assert.match(r.body.note, /^Communication Services offers no numbers in United Arab Emirates to this resource's subscription\. Azure sells phone numbers only to paid subscriptions \(not free trials or Azure credits\), and each country's numbers only to subscriptions billed in certain countries/);
  r = await get("/api/communications/numbers/offerings?country=QA");
  assert.deepEqual([r.status, r.body.offerings], [200, []]);
  assert.match(r.body.note, /no numbers in Qatar/);
  r = await get("/api/communications/numbers/offerings?country=CA");
  assert.match(r.body.note, /^In Canada Communication Services offers numbers for people only/);
  assert.equal((await get("/api/communications/numbers/offerings?country=Qatar")).status, 400);
});

test("area codes: toll-free ones by country, local ones by city", async () => {
  let r = await get("/api/communications/numbers/area-codes?country=US&type=tollFree");
  assert.deepEqual(r.body.areaCodes, ["877", "866"]);
  assert.deepEqual([sent.at(-1).query.phoneNumberType, sent.at(-1).query.assignmentType], ["tollFree", "application"]);
  r = await get("/api/communications/numbers/area-codes?country=US&type=geographic");
  assert.deepEqual([r.status, r.body.error], [400, "Choose the city first: local numbers' area codes are listed by city"]);
  r = await get("/api/communications/numbers/localities?country=US&type=geographic");
  assert.deepEqual(r.body.localities, [
    { name: "Anchorage", division: "AK" },
    { name: "Seattle", division: "WA" },
  ]);
  r = await get("/api/communications/numbers/area-codes?country=US&type=geographic&locality=Seattle&division=WA");
  assert.deepEqual(r.body.areaCodes, ["206", "425"]);
  assert.deepEqual([sent.at(-1).query.locality, sent.at(-1).query.administrativeDivision], ["Seattle", "WA"]);
  assert.equal((await get("/api/communications/numbers/area-codes?country=US&type=landline")).status, 400);
});

test("a search is followed to its end: the numbers Azure holds, their monthly cost and until when", async () => {
  azure.plan = { numbers: ["+18775550111", "+18775550112"], polls: 3 };
  const r = await post(SEARCH, TOLL_FREE);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.searchId, "00000001-aaaa-4bbb-8ccc-dddddddddddd");
  assert.deepEqual(r.body.phoneNumbers, ["+18775550111", "+18775550112"]);
  assert.deepEqual([r.body.cost, r.body.total], [{ amount: 2, currency: "USD", every: "monthly" }, { amount: 4, currency: "USD", every: "monthly" }]);
  assert.ok(Date.parse(r.body.expiresAt) > Date.now() + 14 * 60_000, "held for about 15 minutes");
  assert.equal(r.body.agreementRequired, false);
  // An application's numbers were asked for, then the operation was read until it ended, then its result.
  assert.deepEqual(sent[0], { method: "POST", host: HOST, path: "/availablePhoneNumbers/countries/US/:search", query: { "api-version": "2025-06-01" }, body: { phoneNumberType: "tollFree", assignmentType: "application", capabilities: { calling: "inbound+outbound", sms: "inbound+outbound" }, areaCode: "877", quantity: 2 }, auth: "Bearer app-token" });
  assert.deepEqual(sent.slice(1).map((s) => s.path), ["/phoneNumbers/operations/search_00000001-aaaa-4bbb-8ccc-dddddddddddd", "/phoneNumbers/operations/search_00000001-aaaa-4bbb-8ccc-dddddddddddd", "/phoneNumbers/operations/search_00000001-aaaa-4bbb-8ccc-dddddddddddd", "/availablePhoneNumbers/searchResults/00000001-aaaa-4bbb-8ccc-dddddddddddd"]);
  const [entry] = entries();
  assert.equal(entry.action, "Searched for phone numbers in United States: 2 numbers held");
  assert.equal(entry.category, "admin");
  assert.equal(entry.actor.name, access.presenter().name);
  assert.match(entry.detail, /^2 toll-free numbers in United States \(area code 877\) for calls in and out, texts in and out: \+18775550111, \+18775550112 · USD 2\.00 a month each · held until 20\d\d-/);
});

test("a search asks for what Azure can sell, at most 10 numbers, and at most 10 searches in ten minutes", async () => {
  for (const [body, message] of [
    [{ ...TOLL_FREE, calling: "none", sms: "none" }, /^Choose what the numbers do: calls, texts or both$/],
    [{ ...TOLL_FREE, quantity: 11 }, /^Search for 1 to 10 numbers at a time$/],
    [{ ...TOLL_FREE, type: "landline" }, /^Choose the type of number/],
    [{ ...TOLL_FREE, country: "United States" }, /^Choose a country$/],
    [{ ...TOLL_FREE, calling: "always" }, /^Choose what the numbers do with calls/],
    [{ ...TOLL_FREE, areaCode: "8x7" }, /digits only/],
  ]) {
    const r = await post(SEARCH, body);
    assert.equal(r.status, 400, JSON.stringify(body));
    assert.match(r.body.error, message);
  }
  assert.equal(sent.length, 0);
  azure.plan = { numbers: ["+18775550111"] };
  for (let i = 0; i < 10; i++) assert.equal((await post(SEARCH, { ...TOLL_FREE, quantity: 1 })).status, 200);
  const r = await post(SEARCH, { ...TOLL_FREE, quantity: 1 });
  assert.equal(r.status, 429);
  assert.match(r.body.error, /^10 searches in ten minutes, and each one holds numbers for a while: try again in 10 minutes$/);
});

test("Azure's refusals in plain words: a country not sold to the subscription's billing country, none in stock, no access", async () => {
  azure.plan = { fail: { code: "InternalError", message: "Phone number search failed: the subscription's billing country is not eligible to acquire numbers in this country" } };
  let r = await post(SEARCH, { country: "GB", type: "tollFree", calling: "inbound+outbound" });
  assert.equal(r.status, 409);
  assert.match(r.body.error, /^Communication Services would not find 1 toll-free number in United Kingdom for calls in and out: Azure sells phone numbers only to paid subscriptions \(not free trials or Azure credits\), and each country's numbers only to subscriptions billed in certain countries \(Phone number search failed/);
  azure.plan = { numbers: [], outOfStock: true };
  r = await post(SEARCH, TOLL_FREE);
  assert.equal(r.status, 409);
  assert.equal(r.body.error, "No numbers found: 2 toll-free numbers in United States (area code 877) for calls in and out, texts in and out. None are available right now; try another area code, other capabilities or fewer numbers.");
  azure.plan = { refuse: { code: "Forbidden", message: "The identity is not authorized" }, refuseStatus: 403 };
  r = await post(SEARCH, TOLL_FREE);
  assert.equal(r.status, 409);
  assert.match(r.body.error, /^The app's identity may not find 2 toll-free numbers .* \(HTTP 403\): give it Contributor on the Communication Services resource$/);
  // The token goes to the resource's own host only: an operation elsewhere is not followed.
  azure.plan = { numbers: ["+18775550111"], elsewhere: true };
  r = await post(SEARCH, TOLL_FREE);
  assert.equal(r.status, 502);
  assert.match(r.body.error, /^Azure pointed the app at elsewhere\.example instead of acs-numbers\./);
  assert.ok(!sent.some((s) => s.host === "elsewhere.example"), "nothing was sent there");
  // Every refusal is in the audit log, as a failure.
  assert.deepEqual(entries().map((e) => [e.action, e.outcome]), [
    ["Searched for phone numbers in United States", "failure"],
    ["Searched for phone numbers in United States", "failure"],
    ["Searched for phone numbers in United States", "failure"],
    ["Searched for phone numbers in United Kingdom", "failure"],
  ]);
  // No resource connected: refused before anything is asked.
  const endpoint = config.acs.endpoint;
  config.acs.endpoint = "";
  try {
    r = await get("/api/communications/numbers/countries");
    assert.deepEqual([r.status, r.body.error], [409, "Connect the Communication Services resource first (1. The Communication Services resource)"]);
  } finally {
    config.acs.endpoint = endpoint;
  }
});

test("buying takes buy typed, and the agreement when Azure asks for it; Azure is followed to the end and every console hears of it", async () => {
  azure.plan = { numbers: ["+18775550111", "+18775550112"], agreement: true };
  const found = (await post(SEARCH, TOLL_FREE)).body;
  assert.equal(found.agreementRequired, true);
  sent.length = 0;
  let r = await post(BUY, { searchId: found.searchId, confirm: "yes" });
  assert.deepEqual([r.status, r.body.error], [400, "Type buy to confirm: buying the numbers starts their monthly charge"]);
  r = await post(BUY, { searchId: found.searchId, confirm: "buy" });
  assert.deepEqual([r.status, r.body.error], [400, "Azure sells these numbers only to buyers who agree not to resell them: tick the agreement to buy them"]);
  assert.ok(!sent.some((s) => s.method === "POST"), "nothing was bought");
  r = await post(BUY, { searchId: found.searchId, confirm: " Buy ", agreeToNotResell: true });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.ok, true);
  assert.equal(r.body.detail, "Bought +18775550111 and +18775550112 at USD 2.00 a month each: choose what each one is for in the list (Calls, Texts, WhatsApp)");
  assert.deepEqual(sent.find((s) => s.method === "POST").body, { searchId: found.searchId, agreeToNotResell: true });
  assert.equal(sent.filter((s) => s.path.startsWith("/phoneNumbers/operations/purchase_")).length, 2, "followed until it ended");
  assert.deepEqual(broadcasts, [{ type: "communications.numbers.updated" }]);
  const [entry] = entries();
  assert.deepEqual([entry.action, entry.outcome, entry.severity], ["Bought 2 phone numbers", "success", "high"]);
  assert.equal(entry.detail, "+18775550111 and +18775550112 · USD 2.00 a month each (USD 4.00 a month)");
  assert.deepEqual(entry.data.phoneNumbers, ["+18775550111", "+18775550112"]);
  // The setup lists them at once, ready to be used for calls, texts or WhatsApp.
  const setup = await get("/api/communications/setup");
  assert.deepEqual(setup.body.numbers.filter((n) => n.number.startsWith("+1877")).map((n) => [n.number, n.type, n.calling, n.sms, n.uses]), [
    ["+18775550111", "tollFree", "inbound+outbound", "inbound+outbound", []],
    ["+18775550112", "tollFree", "inbound+outbound", "inbound+outbound", []],
  ]);
  // Azure holds a search's numbers once: bought, the same search can't be bought again; nor one whose hold ended.
  r = await post(BUY, { searchId: found.searchId, confirm: "buy", agreeToNotResell: true });
  assert.deepEqual([r.status, r.body.error], [409, "Azure no longer holds these numbers (a search holds them for about 15 minutes): search again"]);
  azure.plan = { numbers: ["+18775550113"], expiresInMs: -1000 };
  const stale = (await post(SEARCH, { ...TOLL_FREE, quantity: 1 })).body;
  r = await post(BUY, { searchId: stale.searchId, confirm: "buy" });
  assert.equal(r.status, 409);
});

test("a purchase Azure refuses is said plainly; one it is still busy with is followed after the answer", async () => {
  azure.plan = { numbers: ["+18775550114"], purchaseFails: { code: "NotEnoughCredit", message: "Purchase failed" } };
  let found = (await post(SEARCH, { ...TOLL_FREE, quantity: 1 })).body;
  let r = await post(BUY, { searchId: found.searchId, confirm: "buy" });
  assert.deepEqual([r.status, r.body.error], [409, "Communication Services could not buy +18775550114: the subscription has no credit left to pay for these numbers."]);
  assert.deepEqual(entries().slice(0, 1).map((e) => [e.action, e.outcome, e.severity]), [["Buying 1 phone number failed", "failure", "medium"]]);
  // Still buying after the wait: the answer says so, and the list changes once Azure ends.
  numbers.timing.purchaseWaitMs = 5;
  azure.plan = { numbers: ["+18775550115"], purchasePolls: 30 };
  found = (await post(SEARCH, { ...TOLL_FREE, quantity: 1 })).body;
  broadcasts.length = 0;
  r = await post(BUY, { searchId: found.searchId, confirm: "buy" });
  assert.equal(r.status, 200);
  assert.deepEqual([r.body.ok, r.body.pending], [null, true]);
  assert.equal(r.body.detail, "Azure is still buying +18775550115: it shows in the list once it finishes (a purchase can take a few minutes)");
  assert.equal((await post(BUY, { searchId: found.searchId, confirm: "buy" })).status, 409, "being bought already");
  await until(() => broadcasts.length === 1, "the purchase to end");
  assert.ok(azure.numbers.some((n) => n.phoneNumber === "+18775550115"));
  assert.deepEqual(entries().slice(0, 2).map((e) => [e.action, e.outcome]), [
    ["Bought 1 phone number", "success"],
    ["Started buying 1 phone number", "info"],
  ]);
});

test("releasing takes the number typed, and never a number the app uses unless forced", async () => {
  let r = await post(RELEASE, { phoneNumber: CALLS, confirm: CALLS });
  assert.deepEqual([r.status, r.body.error], [409, `${CALLS} is the app's number for calls and texts: choose another number for calls and texts first (Use for, in the list), or release it anyway`]);
  r = await post(RELEASE, { phoneNumber: SPARE, confirm: "+1425555012" });
  assert.deepEqual([r.status, r.body.error], [400, `Type the number (${SPARE}) to confirm: releasing it gives it back to Azure for good`]);
  r = await post(RELEASE, { phoneNumber: "+19995550000", confirm: "+19995550000" });
  assert.deepEqual([r.status, r.body.error], [404, "+19995550000 is not one of the resource's numbers"]);
  assert.ok(!sent.some((s) => s.method === "DELETE"), "nothing was released");
  // A number the app does not use: released, and followed to the end.
  r = await post(RELEASE, { phoneNumber: "+1 (425) 555-0123", confirm: SPARE });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual([r.body.ok, r.body.detail], [true, `Released ${SPARE}: it is no longer the resource's`]);
  assert.equal(sent.find((s) => s.method === "DELETE").path, `/phoneNumbers/${SPARE}`);
  assert.ok(!azure.numbers.some((n) => n.phoneNumber === SPARE));
  let [entry] = entries();
  assert.deepEqual([entry.action, entry.outcome, entry.severity, entry.detail], [`Released phone number ${SPARE}`, "success", "high", `${SPARE} (local, US) is no longer the resource's`]);
  // Forced: the WhatsApp number goes, and the answer says to choose another one.
  r = await post(RELEASE, { phoneNumber: WHATSAPP, confirm: WHATSAPP, force: true });
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.uses, ["whatsapp"]);
  assert.equal(r.body.detail, `Released ${WHATSAPP}: it is no longer the resource's. It was the app's number for WhatsApp: choose another number for WhatsApp`);
  [entry] = entries();
  assert.match(entry.detail, /it was the app's number for WhatsApp, released anyway$/);
  assert.equal(entry.data.forced, true);
  assert.equal(broadcasts.length, 2);
});
