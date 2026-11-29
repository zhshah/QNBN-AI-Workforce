import { aiControl, kindOfName } from "./ai-control.js";
import { aiUsage } from "./ai-usage.js";
import { chatOnModel, embed, getToken } from "./azure.js";
import { config } from "./config.js";
import { testVoiceLive } from "./voice-test.js";

/**
 * Admin › AI control center's lookups in Azure, with the app's own identity: the AI resources it can read and their model
 * deployments (Azure Resource Graph and Resource Manager: Reader on their resource groups), what Azure billed for them this
 * month (Azure Cost Management: Cost Management Reader on their resource groups), Azure's public list prices (the Azure Retail
 * Prices API, no sign-in) and a short test of a model or of Voice Live. Each lookup is kept a while (the models 5 minutes,
 * the cost an hour, the prices 6 hours; `refresh` reads again) and answers { ok: false, error } in plain words instead of
 * throwing.
 */

const ARM = "https://management.azure.com";
const ARM_SCOPE = `${ARM}/.default`;
const PRICES = "https://prices.azure.com/api/retail/prices";
const API = { graph: "2022-10-01", deployments: "2024-10-01", cost: "2023-11-01" };
const MINUTE = 60_000;
const TTL = { models: 5 * MINUTE, cost: 60 * MINUTE, prices: 6 * 60 * MINUTE, failed: MINUTE, refresh: 10_000 };
const MAX_ACCOUNTS = 15;
const MAX_PAGES = 5;
const MAX_ENTRIES = 200;
const TEST_TIMEOUT_MS = 30_000;
export const DEFAULT_REGION = "swedencentral";
export const AI_URL = /^https:\/\/[a-z0-9][a-z0-9-]{0,62}\.(cognitiveservices\.azure\.com|openai\.azure\.com|services\.ai\.azure\.com)\/?$/i;
export const DEPLOYMENT = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
export const REGION = /^[a-z][a-z0-9]{1,39}$/;
const AI_HOST = /^([a-z0-9][a-z0-9-]{0,62})\.(?:cognitiveservices\.azure\.com|openai\.azure\.com|services\.ai\.azure\.com)$/i;
const ACCOUNT_ID = /^\/subscriptions\/([0-9a-f-]{36})\/resourceGroups\/[-\w.()]{1,90}\/providers\/Microsoft\.CognitiveServices\/accounts\/[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/i;
const SEARCH_ID = /^\/subscriptions\/([0-9a-f-]{36})\/resourceGroups\/[-\w.()]{1,90}\/providers\/Microsoft\.Search\/searchServices\/[a-z0-9][a-z0-9-]{0,59}$/i;
const SEARCH_HOST = /^([a-z0-9][a-z0-9-]{0,59})\.search\.windows\.net$/i;
// A Standard deployment's capacity is thousands of tokens a minute (a provisioned one's is PTUs).
const PER_MINUTE_SKU = /^(Standard|GlobalStandard|DataZoneStandard)$/i;

export const MESSAGES = {
  readerDenied: "The app's identity may not read the AI resources: give it Reader on their resource group (Access control (IAM))",
  costDenied: "Give the app's identity Cost Management Reader on the AI resources' resource group to see what Azure billed",
  pricesUnreachable: "Azure's price list (prices.azure.com) could not be reached from this deployment: enter the prices yourself",
  costLag: "Azure records costs several hours after the use: the latest day may still grow",
};

/** How the lookups reach Azure (the tests replace them): a token with the app's identity, HTTPS, and a Voice Live session. */
export const probe = {
  token: (scope) => getToken(scope),
  fetch: (url, init) => fetch(url, init),
  voice: (options) => testVoiceLive(options),
};

const clip = (value, max = 200) => String(value ?? "").replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
const round = (value, digits = 6) => Math.round((Number(value) || 0) * 10 ** digits) / 10 ** digits;
const trimSlash = (url) => String(url ?? "").trim().replace(/\/+$/, "");
const hostOf = (url) => {
  try {
    return new URL(url).host.toLowerCase();
  } catch {
    return null;
  }
};
/** An AI resource's own name in its endpoints (its custom subdomain), or null. */
const subOf = (host) => AI_HOST.exec(String(host ?? ""))?.[1]?.toLowerCase() ?? null;
const subscriptionOf = (id) => /^\/subscriptions\/([0-9a-f-]{36})\//i.exec(String(id ?? ""))?.[1]?.toLowerCase() ?? null;
/** A resource's resource group, as the scope Azure Cost Management is asked at, or null. */
const groupScopeOf = (id) => /^\/subscriptions\/[0-9a-f-]{36}\/resourceGroups\/[-\w.()]{1,90}(?=\/)/i.exec(String(id ?? ""))?.[0] ?? null;
const duration = (ms) => (ms >= 1000 ? `${(ms / 1000).toFixed(1)} s` : `${Math.round(ms)} ms`);
/** A value quoted for Azure Resource Graph's query language. */
const kql = (value) => `'${String(value).replace(/['\\]/g, "\\$&")}'`;
/** A value quoted for an OData filter. */
const odata = (value) => `'${String(value).replace(/'/g, "''")}'`;

// ---------- what each lookup keeps ----------

const entries = new Map();

/** A lookup kept for `ttl` (a failure or a partial answer for a minute); `refresh` reads again, at most every 10 seconds. One read at a time. */
function cached(key, ttl, refresh, load) {
  const hit = entries.get(key);
  if (hit?.pending) return hit.pending;
  const fresh = hit && Date.now() - hit.at < (hit.value?.ok === false || hit.value?.partial ? Math.min(ttl, TTL.failed) : ttl);
  if (fresh && !(refresh && Date.now() - hit.at >= TTL.refresh)) return Promise.resolve(hit.value);
  const pending = load()
    .catch((error) => ({ ok: false, error: clip(error?.message ?? error, 300) || "The lookup failed", at: new Date().toISOString() }))
    .then((value) => {
      entries.delete(key);
      entries.set(key, { at: Date.now(), value });
      if (entries.size > MAX_ENTRIES) entries.delete(entries.keys().next().value);
      return value;
    });
  entries.set(key, { ...(hit ?? { at: 0 }), pending });
  return pending;
}

/** Forgets every lookup (the tests). */
export const forgetLookups = () => entries.clear();

// ---------- Azure Resource Manager, with the app's identity ----------

function failure(status, code, message) {
  return Object.assign(new Error(clip(message, 300) || `HTTP ${status}`), { httpStatus: status, code: code ?? null, denied: status === 401 || status === 403 || /^Authoriz/i.test(code ?? "") });
}

async function arm(pathOrUrl, { method = "GET", body, timeoutMs = 20_000 } = {}) {
  const url = pathOrUrl.startsWith("https://") ? pathOrUrl : `${ARM}${pathOrUrl}`;
  if (hostOf(url) !== "management.azure.com") throw failure(0, "BadHost", "Only Azure Resource Manager is asked");
  let token;
  try {
    token = await probe.token(ARM_SCOPE);
  } catch (error) {
    throw failure(0, "NoIdentity", `The app could not sign in to Azure with its identity: ${clip(error?.message, 160)}`);
  }
  let response;
  try {
    response = await probe.fetch(url, { method, headers: { Authorization: `Bearer ${token}`, Accept: "application/json", ...(body !== undefined ? { "Content-Type": "application/json" } : {}) }, body: body !== undefined ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(timeoutMs) });
  } catch (error) {
    const late = error?.name === "TimeoutError" || error?.name === "AbortError";
    throw failure(0, late ? "Timeout" : "Unreachable", late ? `Azure did not answer in ${timeoutMs / 1000} seconds` : `Azure could not be reached: ${clip(error?.cause?.code ?? error?.message, 120)}`);
  }
  const text = await response.text().catch(() => "");
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = null;
  }
  if (!response.ok) throw failure(response.status, data?.error?.code ?? null, data?.error?.message ?? (text.startsWith("<") ? "" : text));
  return data;
}

/** The next page Azure names: on Azure Resource Manager only (the identity's token goes with it). */
const nextArm = (link) => (link && hostOf(link) === "management.azure.com" && String(link).startsWith("https://") ? link : null);

async function graph(query, top = 200) {
  const data = await arm(`/providers/Microsoft.ResourceGraph/resources?api-version=${API.graph}`, { method: "POST", body: { query, options: { resultFormat: "objectArray", $top: top } } });
  return Array.isArray(data?.data) ? data.data : [];
}

/** An Azure failure in words: who may not do what, or what went wrong. */
function said(error, denied) {
  if (error?.denied) return denied;
  if (error?.code === "NoIdentity" || error?.code === "Unreachable" || error?.code === "Timeout") return error.message;
  if (error?.httpStatus === 429) return "Azure is busy right now (HTTP 429): try again in a minute";
  return `Azure answered HTTP ${error?.httpStatus ?? "?"}${error?.message ? `: ${clip(error.message, 200)}` : ""}`;
}

// ---------- the AI resources and their deployments ----------

/** Every host name of an AI resource (its endpoint and the endpoints it lists), as its custom subdomains. */
function subdomainsOf(row) {
  const listed = row?.endpoints && typeof row.endpoints === "object" ? Object.values(row.endpoints) : [];
  return new Set([row?.endpoint, ...listed].map(hostOf).map(subOf).filter(Boolean));
}

async function deploymentsOf(accountId) {
  const list = [];
  let url = `${accountId}/deployments?api-version=${API.deployments}`;
  for (let page = 0; url && page < 3; page++) {
    const data = await arm(url);
    list.push(...(Array.isArray(data?.value) ? data.value : []));
    url = nextArm(data?.nextLink);
  }
  return list;
}

function deploymentView(d, subdomains, catalog) {
  const p = d?.properties ?? {};
  const sku = d?.sku?.name ?? null;
  const capacity = Number.isFinite(Number(d?.sku?.capacity)) ? Number(d.sku.capacity) : null;
  const name = String(d?.name ?? "");
  const models = catalog.filter((m) => m.deployment && m.deployment.toLowerCase() === name.toLowerCase() && subdomains.has(subOf(m.host)));
  return {
    name,
    model: p.model?.name ?? null,
    version: p.model?.version ?? null,
    format: p.model?.format ?? null,
    sku,
    capacity,
    tokensPerMinute: capacity != null && PER_MINUTE_SKU.test(sku ?? "") ? capacity * 1000 : null,
    raiPolicy: p.raiPolicyName ?? null,
    state: p.provisioningState ?? null,
    inCatalog: models.length > 0,
    catalogIds: models.map((m) => m.id),
  };
}

async function readModels() {
  const at = new Date().toISOString();
  const catalog = aiControl.catalog();
  const ours = new Set(catalog.map((m) => subOf(m.host)).filter(Boolean));
  let rows;
  try {
    rows = await graph("resources | where type =~ 'microsoft.cognitiveservices/accounts' | project id, name, location, kind, sku = tostring(sku.name), endpoint = tostring(properties.endpoint), endpoints = properties.endpoints");
  } catch (error) {
    return { ok: false, error: said(error, MESSAGES.readerDenied), at, accounts: [] };
  }
  const found = rows.filter((r) => ACCOUNT_ID.test(String(r?.id ?? "")));
  // Azure Resource Graph lists only what the identity may read: none at all means it may read none of them.
  if (!found.length) return { ok: false, error: MESSAGES.readerDenied, at, accounts: [] };
  const picked = found
    .map((row) => {
      const subdomains = subdomainsOf(row);
      return { row, subdomains, inCatalog: [...subdomains].some((s) => ours.has(s)) };
    })
    .sort((a, b) => Number(b.inCatalog) - Number(a.inCatalog) || String(a.row.name).localeCompare(String(b.row.name)))
    .slice(0, MAX_ACCOUNTS);
  const accounts = await Promise.all(
    picked.map(async ({ row, subdomains, inCatalog }) => {
      const account = { id: row.id, name: row.name ?? null, endpoint: trimSlash(row.endpoint), location: row.location ?? null, kind: row.kind ?? null, sku: row.sku || null, subscriptionId: subscriptionOf(row.id), inCatalog };
      try {
        const list = await deploymentsOf(row.id);
        return { ...account, deployments: list.map((d) => deploymentView(d, subdomains, catalog)).sort((a, b) => Number(b.inCatalog) - Number(a.inCatalog) || a.name.localeCompare(b.name)), error: null };
      } catch (error) {
        return { ...account, deployments: [], error: said(error, "The app's identity may not read its deployments: give it Reader on the resource (Access control (IAM))") };
      }
    }),
  );
  return { ok: true, error: null, at, accounts };
}

/**
 * The AI resources (Azure AI Foundry, Azure OpenAI) the app's identity can read, the ones its models are on first, with
 * their deployments: { ok, error, at, accounts: [{ id, name, endpoint, location, kind, sku, inCatalog, deployments }] }.
 */
export function discoverModels({ refresh = false } = {}) {
  return cached("models", TTL.models, refresh, readModels);
}

/** The Azure region of the default text model's AI resource (its list prices), else Sweden Central. */
export async function defaultRegion() {
  const found = await discoverModels().catch(() => null);
  const sub = subOf(aiControl.catalog()[0]?.host);
  const account = found?.ok && sub ? found.accounts.find((a) => subOf(hostOf(a.endpoint)) === sub) : null;
  const location = String(account?.location ?? "").toLowerCase();
  return REGION.test(location) ? location : DEFAULT_REGION;
}

/** The deployment's Azure AI Search service, by the name in its endpoint (its cost counts with the AI's). */
async function findSearch() {
  const name = SEARCH_HOST.exec(hostOf(config.search?.endpoint) ?? "")?.[1];
  if (!name) return null;
  const [row] = await graph(`resources | where type =~ 'microsoft.search/searchservices' and name =~ ${kql(name)} | project id, name`, 5);
  return row && SEARCH_ID.test(String(row.id)) ? { id: row.id, name: row.name } : null;
}

// ---------- what Azure billed (Azure Cost Management) ----------

/**
 * Azure Cost Management's rows for resources of one resource group, this month so far, by day, resource and meter. Asked
 * at the resource group, so Cost Management Reader there is enough (one on the subscription covers it too).
 */
async function costRows(scope, ids) {
  let column = "Cost";
  for (let attempt = 0; ; attempt++) {
    const body = {
      type: "ActualCost",
      timeframe: "MonthToDate",
      dataset: {
        granularity: "Daily",
        aggregation: { totalCost: { name: column, function: "Sum" } },
        grouping: [
          { type: "Dimension", name: "ResourceId" },
          { type: "Dimension", name: "Meter" },
        ],
        filter: { dimensions: { name: "ResourceId", operator: "In", values: ids.map((id) => id.toLowerCase()) } },
      },
    };
    try {
      const pages = [];
      let url = `${scope}/providers/Microsoft.CostManagement/query?api-version=${API.cost}`;
      for (let page = 0; url && page < MAX_PAGES; page++) {
        const data = await arm(url, { method: "POST", body, timeoutMs: 30_000 });
        pages.push(data?.properties ?? {});
        url = nextArm(data?.properties?.nextLink);
      }
      return pages;
    } catch (error) {
      // Some billing accounts (Enterprise Agreements, pay as you go) total "PreTaxCost" instead of "Cost".
      if (attempt === 0 && error.httpStatus === 400 && /PreTaxCost|aggregation|column/i.test(error.message)) {
        column = "PreTaxCost";
        continue;
      }
      throw error;
    }
  }
}

const dayOfUsage = (value) => {
  const text = String(value ?? "");
  const m = /^(\d{4})-?(\d{2})-?(\d{2})/.exec(text);
  return m ? `${m[1]}-${m[2]}-${m[3]}` : null;
};

async function readCost() {
  const at = new Date().toISOString();
  const empty = { at, month: at.slice(0, 7), currency: null, total: 0, byResource: [], byMeter: [], daily: [], note: MESSAGES.costLag };
  const found = await discoverModels();
  if (!found.ok) return { ok: false, error: found.error, ...empty };
  const names = new Map(found.accounts.map((a) => [a.id.toLowerCase(), a.name]));
  const search = await findSearch().catch(() => null);
  if (search) names.set(search.id.toLowerCase(), search.name);
  const byGroup = new Map();
  for (const id of [...found.accounts.map((a) => a.id), ...(search ? [search.id] : [])]) {
    const scope = groupScopeOf(id);
    if (!scope) continue;
    const group = byGroup.get(scope.toLowerCase()) ?? { scope, ids: [] };
    group.ids.push(id);
    byGroup.set(scope.toLowerCase(), group);
  }
  const outcomes = await Promise.all([...byGroup.values()].map(({ scope, ids }) => costRows(scope, ids).then((pages) => ({ pages }), (error) => ({ error }))));
  const failures = outcomes.filter((o) => o.error);
  const costError = (error) => said(error, MESSAGES.costDenied);
  if (!outcomes.length || failures.length === outcomes.length) return { ok: false, error: failures.length ? costError(failures[0].error) : MESSAGES.readerDenied, ...empty };
  let total = 0;
  let currency = null;
  const byResource = new Map();
  const byMeter = new Map();
  const daily = new Map();
  const add = (map, key, cost) => map.set(key, (map.get(key) ?? 0) + cost);
  for (const page of outcomes.flatMap((o) => o.pages ?? [])) {
    const columns = (page.columns ?? []).map((c) => String(c?.name ?? ""));
    const col = (pattern) => columns.findIndex((name) => pattern.test(name));
    const [iCost, iDate, iResource, iMeter, iCurrency] = [col(/^(PreTaxCost|Cost)(USD)?$/i), col(/^UsageDate$/i), col(/^ResourceId$/i), col(/^Meter$/i), col(/^(Currency|BillingCurrency|BillingCurrencyCode)$/i)];
    if (iCost < 0) continue;
    for (const row of page.rows ?? []) {
      const cost = Number(row[iCost]) || 0;
      total += cost;
      if (iCurrency >= 0 && row[iCurrency]) currency ??= String(row[iCurrency]);
      if (iResource >= 0) add(byResource, String(row[iResource] ?? "").toLowerCase(), cost);
      if (iMeter >= 0) add(byMeter, clip(row[iMeter], 120) || "Other", cost);
      const day = iDate >= 0 ? dayOfUsage(row[iDate]) : null;
      if (day) add(daily, day, cost);
    }
  }
  const partly = failures.length ? ` · ${failures.length} of ${outcomes.length} resource groups could not be read: ${costError(failures[0].error)}` : "";
  return {
    ok: true,
    error: null,
    ...empty,
    partial: failures.length > 0,
    currency,
    total: round(total, 4),
    byResource: [...byResource].map(([id, cost]) => ({ id, name: names.get(id) ?? id.split("/").pop(), cost: round(cost, 4) })).sort((a, b) => b.cost - a.cost),
    byMeter: [...byMeter].map(([meter, cost]) => ({ meter, cost: round(cost, 4) })).sort((a, b) => b.cost - a.cost).slice(0, 50),
    daily: [...daily].map(([day, cost]) => ({ day, cost: round(cost, 4) })).sort((a, b) => a.day.localeCompare(b.day)),
    note: `${MESSAGES.costLag}${partly}`,
  };
}

/**
 * What Azure billed this month for the AI resources (and the deployment's Azure AI Search service), from Azure Cost
 * Management: { ok, error, at, month, currency (the billing currency), total, byResource, byMeter, daily, note }.
 */
export function azureCost({ refresh = false } = {}) {
  return cached("cost", TTL.cost, refresh, readCost);
}

// ---------- Azure's list prices (the Azure Retail Prices API: public, no sign-in) ----------

const titleCase = (text) => text.replace(/\b([a-z])/g, (c) => c.toUpperCase()).replace(/\b(Api|Llm|Gpt)\b/g, (w) => w.toUpperCase());

/**
 * The texts to look for in meter names, which Azure abbreviates as it likes ("5.6 luna ShortCo Inp Std Gl" for
 * gpt-5.6-luna, "gpt rt 1.5 aud opt Gl" for gpt-realtime-1.5): as typed, without "gpt-", with spaces for dashes,
 * "rt" for "realtime", the digits joined, and in title case for words. A text that contains another one finds nothing more.
 */
export function priceCandidates(q) {
  const typed = String(q ?? "").trim().replace(/\s+/g, " ");
  const lower = typed.toLowerCase();
  const bare = lower.replace(/^gpt-?/, "");
  const spaced = (text) => text.replace(/[-_]+/g, " ").replace(/\s+/g, " ").trim();
  const list = [typed, lower, bare, spaced(lower), spaced(bare)];
  if (lower.includes("realtime")) {
    const rest = spaced(lower.slice(lower.indexOf("realtime") + "realtime".length));
    list.push(`gpt rt ${rest}`.trim(), `rt ${rest}`.trim());
  }
  const joined = bare.replace(/[^a-z0-9]/g, "");
  if (/\d/.test(joined) && /[a-z]/.test(joined)) list.push(joined);
  if (!/\d/.test(lower)) list.push(titleCase(spaced(lower)));
  const unique = [...new Set(list.map((text) => text.trim()).filter((text) => text.length >= 3))];
  return unique.filter((text) => !unique.some((other) => other !== text && text.includes(other)));
}

/**
 * What a meter prices, from its abbreviated name: { type: input|cached|output|audio-input|audio-output|other,
 * deployment: global|datazone|regional|other, context: short|long|null }. Batch, cache writes, provisioned (PP),
 * flex, images and fine-tuned models are "other".
 */
export function classifyMeter(meterName, priceType = "Consumption") {
  const words = ` ${String(meterName ?? "").toLowerCase().replace(/[^a-z0-9.]+/g, " ").trim()} `;
  const has = (...list) => list.some((w) => words.includes(` ${w} `));
  const deployment = has("gl", "glbl", "global") ? "global" : has("dz", "dzone", "datazone") || words.includes(" data zone ") ? "datazone" : has("regional", "regnl", "rgnl", "reg") ? "regional" : "other";
  const context = has("longco") ? "long" : has("shortco") ? "short" : null;
  const other = (priceType && priceType !== "Consumption") || has("batch", "pp", "ptu", "provisioned", "flex", "fl", "img", "image", "ft", "training", "hosting", "grdr", "grader") || /\b(cd|cache|cached) (wr|write)\b/.test(words);
  let type = "other";
  if (!other) {
    const cached = has("cd", "cached", "cache", "cchd");
    const input = has("inp", "inpt", "input", "in");
    const output = has("opt", "outp", "outpt", "output", "out");
    if (has("aud", "audio")) type = cached ? "other" : input ? "audio-input" : output ? "audio-output" : "other";
    else if (cached) type = "cached";
    else if (input) type = "input";
    else if (output) type = "output";
    else if (words.includes("embedding")) type = "input";
  }
  return { type, deployment, context };
}

/** How many units a price is for ("1M" → 1,000,000; "1K" → 1,000), or null when it is not per token ("1 Hour"). */
function unitSize(unit) {
  const m = /^\s*(\d+(?:\.\d+)?)\s*([KM])?\s*$/i.exec(String(unit ?? ""));
  if (!m) return null;
  return Number(m[1]) * ({ k: 1e3, m: 1e6 }[String(m[2] ?? "").toLowerCase()] ?? 1) || null;
}

const ORDER = { deployment: ["global", "datazone", "regional", "other"], type: ["input", "cached", "output", "audio-input", "audio-output", "other"] };

function priceItem(item) {
  const size = unitSize(item.unitOfMeasure);
  const retailPrice = Number(item.retailPrice ?? item.unitPrice) || 0;
  return {
    meterName: clip(item.meterName, 160),
    productName: clip(item.productName, 160),
    skuName: clip(item.skuName, 160),
    unit: clip(item.unitOfMeasure, 30),
    retailPrice,
    perMillionUsd: size ? round((retailPrice * 1e6) / size, 6) : null,
    currency: clip(item.currencyCode, 3) || "USD",
    ...classifyMeter(item.meterName, item.type),
  };
}

const nextPrices = (link) => (link && hostOf(link) === "prices.azure.com" && String(link).startsWith("https://") ? link : null);

async function pricePages(filter) {
  const items = [];
  let url = `${PRICES}?$filter=${encodeURIComponent(filter)}`;
  for (let page = 0; url && page < MAX_PAGES; page++) {
    const response = await probe.fetch(url, { headers: { Accept: "application/json" }, signal: AbortSignal.timeout(20_000) });
    const text = await response.text().catch(() => "");
    if (!response.ok) {
      let message = "";
      try {
        message = JSON.parse(text)?.Error?.Message ?? JSON.parse(text)?.error?.message ?? "";
      } catch {
        message = "";
      }
      throw Object.assign(new Error(clip(message, 200)), { httpStatus: response.status });
    }
    const data = JSON.parse(text);
    items.push(...(Array.isArray(data?.Items) ? data.Items : []));
    url = nextPrices(data?.NextPageLink);
  }
  return items;
}

/**
 * Azure's list prices (pay as you go, USD) for a model or a service in a region: every meter whose name has one of the
 * query's forms, classified. { ok, error, region, q, items: [{ meterName, productName, skuName, unit, retailPrice,
 * perMillionUsd, type, deployment, context }], note }.
 */
export function lookupPrices({ q, region = DEFAULT_REGION, refresh = false } = {}) {
  return cached(`prices|${region}|${q}`, TTL.prices, refresh, async () => {
    const at = new Date().toISOString();
    const candidates = priceCandidates(q);
    let pages;
    try {
      pages = await Promise.all(candidates.map((text) => pricePages(`armRegionName eq ${odata(region)} and (serviceName eq 'Foundry Models' or serviceName eq 'Foundry Tools') and contains(meterName, ${odata(text)})`)));
    } catch (error) {
      const answered = error?.httpStatus ? `Azure's price list answered HTTP ${error.httpStatus}${error.message ? `: ${error.message}` : ""}` : MESSAGES.pricesUnreachable;
      return { ok: false, error: answered, at, region, q, items: [] };
    }
    const seen = new Set();
    const items = [];
    for (const item of pages.flat()) {
      const key = item?.meterId ? `${item.meterId}|${item.skuId ?? ""}|${item.tierMinimumUnits ?? 0}|${item.type ?? ""}` : `${item?.meterName}|${item?.skuName}|${item?.unitOfMeasure}|${item?.retailPrice}`;
      if (!item || seen.has(key)) continue;
      seen.add(key);
      items.push(priceItem(item));
    }
    const rank = (list, value) => (list.includes(value) ? list.indexOf(value) : list.length);
    items.sort((a, b) => rank(ORDER.deployment, a.deployment) - rank(ORDER.deployment, b.deployment) || Number(a.context === "long") - Number(b.context === "long") || rank(ORDER.type, a.type) - rank(ORDER.type, b.type) || a.meterName.localeCompare(b.meterName));
    return { ok: true, error: null, at, region, q, items, note: items.length ? null : `Azure's price list has no meter for “${q}” in ${region}: try the model's name as Azure writes it, or another region` };
  });
}

// ---------- a short test of a model, or of Voice Live ----------

/** Azure's own words in a failed request's message ("…returned HTTP 400: {"error":{"message":"…"}}"). */
function azureSaid(message) {
  const text = String(message ?? "");
  return /"message"\s*:\s*"((?:[^"\\]|\\.)*)"/.exec(text)?.[1]?.replace(/\\"/g, '"') ?? null;
}

/** What went wrong with an AI call, in words an administrator acts on. */
export function explainAi(error, { timeoutMs = TEST_TIMEOUT_MS } = {}) {
  if (!error) return "It failed";
  if (error.aiBlocked) return clip(error.message, 300);
  if (error.contentFilter) return "Azure OpenAI's content filter refused the prompt";
  const http = Number(error.http) || null;
  const azure = azureSaid(error.message);
  if (http === 401 || http === 403) return `The resource refuses the app's identity (HTTP ${http}): give it Cognitive Services OpenAI User on the resource (Access control (IAM))`;
  if (http === 404) return "There is no deployment of that name on the resource (HTTP 404)";
  if (http === 429) return "The deployment is at its rate limit (HTTP 429): try again shortly, or raise its tokens per minute";
  if (http >= 500) return `The resource answered HTTP ${http}: try again in a minute`;
  if (http) return `The resource refused the request (HTTP ${http})${azure ? `: ${clip(azure, 160)}` : ""}`;
  if (error.name === "TimeoutError" || error.name === "AbortError") return `No answer in ${Math.round(timeoutMs / 1000)} seconds`;
  const text = `${error.name ?? ""} ${error.code ?? ""} ${error.cause?.code ?? ""} ${error.message ?? ""}`;
  if (/AADSTS|CredentialUnavailable|ManagedIdentity|az login|authentication failed/i.test(text)) return `The app could not get a token with its identity: ${clip(error.message, 140)}`;
  if (/ENOTFOUND|EAI_AGAIN/.test(text)) return "Nothing answers at that address: check the endpoint, and that the app's network reaches it";
  if (/ECONNREFUSED|ECONNRESET|ETIMEDOUT|UND_ERR|fetch failed/i.test(text)) return "The resource could not be reached from the app's network (a firewall or a private endpoint?)";
  return clip(error.message ?? error, 240) || "It failed";
}

const testFailed = (detail, model = null) => ({ ok: false, ms: null, model, text: "", input: 0, output: 0, cost: 0, detail, headroom: null });
const headroomOf = (id) => (id ? (aiControl.catalog().find((m) => m.id === id)?.headroom ?? null) : null);

async function testEmbeddings(entry) {
  const started = Date.now();
  const seen = [];
  const listen = (e) => e.workload === "playground" && e.kind === "embeddings" && seen.push(e);
  aiUsage.on("record", listen);
  try {
    const [vector] = await embed(["Reply with the word OK."], { workload: "playground" });
    const ms = Date.now() - started;
    const call = seen.findLast((e) => e.status === "ok");
    const size = Array.isArray(vector) ? vector.length : 0;
    return { ok: true, ms, model: call?.model ?? entry.deployment, text: `A vector of ${size} numbers`, input: call?.input ?? 0, output: 0, cost: call?.cost ?? 0, priced: call?.priced !== false, detail: `${entry.deployment} answered in ${duration(ms)} with a vector of ${size} numbers`, headroom: headroomOf(entry.id) };
  } catch (error) {
    return { ...testFailed(explainAi(error), entry.deployment), ms: Date.now() - started, headroom: headroomOf(entry.id) };
  } finally {
    aiUsage.off("record", listen);
  }
}

/**
 * A short test of a model: { ref } (a model of Models, switched on or not) or { endpoint, deployment, kind } (one not
 * added yet). Asks it to reply "OK" with the app's identity, metered as the AI playground. Never throws:
 * { ok, ms, model, text, input, output, cost, priced, detail, headroom }.
 */
export async function testModel(input = {}) {
  const body = input && typeof input === "object" && !Array.isArray(input) ? input : {};
  const ref = typeof body.ref === "string" ? body.ref.trim().slice(0, 40) : "";
  let target;
  let kind;
  let entry = null;
  if (ref) {
    entry = aiControl.catalog().find((m) => m.id === ref) ?? null;
    if (!entry) return testFailed(`There is no model “${ref}” in Models`);
    if (!entry.endpoint || !entry.deployment) return testFailed("It has no endpoint or deployment name yet (Models)");
    if (entry.purpose === "embeddings") return testEmbeddings(entry);
    kind = entry.kind;
    target = entry.enabled ? ref : { endpoint: entry.endpoint, deployment: entry.deployment, kind };
  } else {
    const endpoint = String(body.endpoint ?? "").trim();
    const deployment = String(body.deployment ?? "").trim();
    // The app's token goes to this address: Azure's own AI hosts only.
    if (!AI_URL.test(endpoint)) return testFailed("Enter the AI resource's endpoint: https://<resource>.openai.azure.com, .cognitiveservices.azure.com or .services.ai.azure.com");
    if (!DEPLOYMENT.test(deployment)) return testFailed("Enter the deployment's name: letters, digits, dots, dashes and underscores");
    kind = body.kind === "reasoning" || body.kind === "standard" ? body.kind : kindOfName(deployment);
    target = { endpoint: trimSlash(endpoint), deployment, kind };
  }
  const started = Date.now();
  try {
    const r = await chatOnModel(target, [{ role: "user", content: "Reply with the word OK." }], { maxTokens: 400, workload: "playground", reasoningEffort: kind === "reasoning" ? "minimal" : "", timeoutMs: TEST_TIMEOUT_MS });
    const text = clip(r.text, 200);
    const detail = text ? `${r.model} answered in ${duration(r.ms)}: “${clip(text, 40)}”` : `${r.model} answered in ${duration(r.ms)}${r.finish === "length" ? ", but ran out of room before it replied (its output limit)" : " with an empty reply"}`;
    return { ok: true, ms: r.ms, model: r.model, text, input: r.input, output: r.output, cost: r.cost, priced: r.priced, detail, headroom: headroomOf(entry?.id) };
  } catch (error) {
    return { ...testFailed(explainAi(error), entry?.model ?? entry?.deployment ?? target.deployment ?? null), ms: Date.now() - started, headroom: headroomOf(entry?.id) };
  }
}

/**
 * Opens and closes a Voice Live session with the current settings (server/voice-test.js: nothing is said, so nothing is
 * metered). Never throws: { ok, ms, model, detail }.
 */
export async function testVoice({ timeoutMs = 15_000 } = {}) {
  const model = config.voiceLive?.model ?? null;
  try {
    const r = await probe.voice({ timeoutMs });
    return { ok: r?.ok === true, ms: Number.isFinite(r?.ms) ? Math.round(r.ms) : null, model: r?.model ?? model, detail: clip(r?.detail, 300) || (r?.ok ? "Voice Live answered" : "Voice Live did not answer") };
  } catch (error) {
    return { ok: false, ms: null, model, detail: explainAi(error, { timeoutMs }) };
  }
}
