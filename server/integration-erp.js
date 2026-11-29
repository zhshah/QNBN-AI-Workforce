// Dynamics 365's finance and operations apps (Finance, Supply Chain Management, Commerce, Human Resources) and Business
// Central, read with the app's own Microsoft Entra identity: no keys, and nothing is ever written. Finance and operations:
// its OData service (https://<env>.operations.dynamics.com/data/<entity set>, cross-company=true for every legal entity)
// and its metadata service (/Metadata/DataEntities, /Metadata/PublicEntities), once the app is registered in System
// administration › Setup › Microsoft Entra applications. Business Central: API v2.0
// (https://api.businesscentral.dynamics.com/v2.0/<tenant>/<environment>/api/v2.0/companies(<id>)/<entity set>), once the
// app has the API.ReadWrite.All application permission and an entry in its Microsoft Entra applications page; the
// environments list (/environments/v1.2) says whether one is Production or a Sandbox.
import { getToken } from "./azure.js";

export const BC_API = "https://api.businesscentral.dynamics.com";
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const clip = (value, max) => String(value ?? "").slice(0, max);
const odataKey = (value) => `'${String(value).replace(/'/g, "''")}'`;
const attempt = (work) => work().then((value) => ({ value }), (error) => ({ error }));

/** A refusal or failure from finance and operations or Business Central (its HTTP status, Microsoft's error code). */
export class ErpError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.httpStatus = status;
    this.code = code;
  }
}

/** One service, reached with a token for `scope`; waits and tries again (three times) when it asks the app to slow down. */
export class ErpClient {
  constructor({ base, scope }) {
    this.base = String(base).replace(/\/+$/, "");
    this.scope = scope;
  }

  async request(path, { accept = "application/json", timeoutMs = 30_000 } = {}) {
    const url = /^https:\/\//.test(path) ? path : `${this.base}/${path}`;
    for (let n = 0; ; n++) {
      const json = accept.includes("json");
      const response = await fetch(url, { headers: { Authorization: `Bearer ${await getToken(this.scope)}`, Accept: accept, ...(json ? { "OData-MaxVersion": "4.0", "OData-Version": "4.0" } : {}) }, signal: AbortSignal.timeout(timeoutMs) });
      if ((response.status === 429 || response.status === 503) && n < 3) {
        await sleep(Math.min(Number(response.headers.get("retry-after")) || 2 ** (n + 1), 30) * 1000);
        continue;
      }
      const text = await response.text();
      if (!response.ok) {
        let code = null;
        let message = text.slice(0, 300);
        try {
          const e = JSON.parse(text).error ?? {};
          code = e.code ?? null;
          message = e.innererror?.message ?? e.message ?? message;
        } catch {
          // not JSON: keep the raw text
        }
        throw new ErpError(response.status, code, `GET ${url.replace(this.base, "").replace(/^\//, "").split("?")[0]}: HTTP ${response.status}${message ? ` ${clip(message, 300)}` : ""}`);
      }
      return json ? (text ? JSON.parse(text) : {}) : text;
    }
  }

  get(path, options) {
    return this.request(path, options);
  }

  /** Every row, following the server's paging links. */
  async list(path, options) {
    const rows = [];
    for (let next = path; next; ) {
      const page = await this.get(next, options);
      rows.push(...(page.value ?? []));
      next = page["@odata.nextLink"] ?? null;
    }
    return rows;
  }

  text(path, options) {
    return this.request(path, { accept: "application/xml", ...options });
  }
}

/** A name as people read it: PurchaseOrderNumber › Purchase order number, dataAreaId › Data area id (V2 stays V2). */
export function words(name) {
  const parts = String(name ?? "").replace(/_/g, " ").replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2").trim().split(/\s+/).filter(Boolean);
  return parts.map((w, i) => (i === 0 ? w[0].toUpperCase() + w.slice(1) : /^[A-Z0-9]{2,}$/.test(w) ? w : w.toLowerCase())).join(" ");
}

/** The Designer's kind of value for an OData type (Edm.*, an enum, or the metadata service's data types). */
export function fieldTypeOf(type) {
  const t = String(type ?? "");
  if (/NoYes$|Boolean$/i.test(t)) return "bool";
  if (/^Edm\.(Int16|Int32|Int64|Decimal|Double|Single|Byte|SByte)$|^(Int|Int32|Int64|Integer|Real|Decimal)$/i.test(t)) return "number";
  if (/^Edm\.(Date|DateTimeOffset)$|^(Date|DateTime|UtcDateTime)$/i.test(t)) return "date";
  if (/^Edm\.|^(String|Guid|Memo|Time|Container)$/i.test(t)) return "text";
  if (/^Microsoft\.|^Enum$/i.test(t)) return "choice";
  return "text";
}

// ---------- finance and operations ----------
export const operationsClient = (url) => {
  const origin = new URL(url).origin;
  return new ErpClient({ base: origin, scope: `${origin}/.default` });
};

/** What an environment's address says about it (its type can't be read from the service itself). */
export function operationsKind(url) {
  const host = String(url ?? "").replace(/^https:\/\//, "").toLowerCase();
  if (/\.sandbox\.operations\./.test(host)) return { label: "Sandbox (its address says so)", production: false, readable: true };
  if (/\.(cloudax|axcloud)\.dynamics\.com$/.test(host)) return { label: "A development or test environment (its address says so)", production: false, readable: true };
  return { label: "Not known: finance and operations does not say what kind of environment it is", production: null, readable: false };
}

/** A data entity by its name (Metadata/DataEntities('<name>')): its public name and OData entity set, or null when none. */
export async function operationsEntity(client, name) {
  try {
    const e = await client.get(`Metadata/DataEntities(${odataKey(name)})`);
    return { name: e.Name ?? name, publicName: e.PublicEntityName ?? null, collection: e.PublicCollectionName ?? null, odata: e.DataServiceEnabled !== false && Boolean(e.PublicCollectionName), readOnly: Boolean(e.IsReadOnly), category: e.EntityCategory ?? null };
  } catch (error) {
    if (error.status === 404) return null;
    throw error;
  }
}

/** Every data entity on the OData service: [{ name, publicName, collection, label, category }]. */
export async function operationsEntities(client) {
  const rows = await client.list("Metadata/DataEntities", { timeoutMs: 120_000 });
  return rows.filter((e) => e.PublicCollectionName && e.DataServiceEnabled !== false).map((e) => ({ name: e.Name, publicName: e.PublicEntityName ?? null, collection: e.PublicCollectionName, label: words(e.PublicEntityName ?? e.Name), category: e.EntityCategory ?? null }));
}

/** A public entity's columns (Metadata/PublicEntities('<public name>')): { name, collection, keys, columns }. */
export async function operationsColumns(client, publicName) {
  const e = await client.get(`Metadata/PublicEntities(${odataKey(publicName)})`);
  const props = Array.isArray(e.Properties) ? e.Properties : [];
  return { name: e.Name ?? publicName, collection: e.EntitySetName ?? null, keys: props.filter((p) => p.IsKey).map((p) => p.Name), columns: props.filter((p) => p.Name).map((p) => ({ name: p.Name, label: words(p.Name), type: fieldTypeOf(p.TypeName ?? p.DataType) })) };
}

/** The legal entities (companies) the app can read: [{ id, name }] (the first request: it fails when the app is unknown). */
export async function operationsCompanies(client) {
  const legal = await operationsEntity(client, "OMLegalEntity");
  const set = legal?.collection ?? "LegalEntities";
  const rows = (await client.get(`data/${set}?$select=LegalEntityId,Name&$top=500`)).value ?? [];
  return rows.map((r) => ({ id: String(r.LegalEntityId ?? "").toLowerCase(), name: r.Name ?? String(r.LegalEntityId ?? "") })).filter((c) => c.id);
}

// ---------- Business Central ----------
export const businessCentralBase = ({ tenant, environment }) => `${BC_API}/v2.0/${encodeURIComponent(tenant)}/${encodeURIComponent(environment)}/api/v2.0`;
export const businessCentralClient = (home) => new ErpClient({ base: businessCentralBase(home), scope: `${BC_API}/.default` });

/** The companies of an environment: [{ id, name }] (the first request: it fails when the app is unknown there). */
export async function businessCentralCompanies(client) {
  const rows = (await client.get("companies?$select=id,name,displayName")).value ?? [];
  return rows.map((c) => ({ id: String(c.id ?? "").toLowerCase(), name: c.displayName || c.name || String(c.id ?? "") })).filter((c) => c.id);
}

/** An environment's type as Business Central lists it (Production or Sandbox), or null when the list can't be read. */
export async function businessCentralKind(client, environment) {
  const r = await attempt(() => client.get(`${BC_API}/environments/v1.2`, { timeoutMs: 15_000 }));
  const env = (r.value?.value ?? []).find((e) => String(e.name ?? "").toLowerCase() === String(environment).toLowerCase());
  if (!env?.type) return { label: "Not known: the environments list could not be read", production: null, readable: false };
  const production = /^production$/i.test(env.type);
  return { label: production ? "Production (Business Central says so)" : `${env.type} (Business Central says so)`, production, readable: true, country: env.countryCode ?? null };
}

const attr = (tag, name) => new RegExp(`\\b${name}\\s*=\\s*"([^"]*)"`).exec(tag)?.[1] ?? null;

/** The entity sets of an OData service's $metadata (EDMX): Map(name › { name, type, keys, columns: [{ name, label, type }] }). */
export function entitySets(edmx) {
  const xml = String(edmx ?? "");
  const types = new Map();
  for (const m of xml.matchAll(/<EntityType\b([^>]*)>([\s\S]*?)<\/EntityType>/g)) {
    const name = attr(m[1], "Name");
    if (!name) continue;
    const keys = [...m[2].matchAll(/<PropertyRef\b[^>]*>/g)].map((k) => attr(k[0], "Name")).filter(Boolean);
    const columns = [...m[2].matchAll(/<Property\b[^>]*>/g)].map((p) => ({ name: attr(p[0], "Name"), type: attr(p[0], "Type") })).filter((p) => p.name).map((p) => ({ name: p.name, label: words(p.name), type: fieldTypeOf(p.type) }));
    types.set(name, { keys, columns });
  }
  const sets = new Map();
  for (const m of xml.matchAll(/<EntitySet\b[^>]*>/g)) {
    const name = attr(m[0], "Name");
    const type = types.get(String(attr(m[0], "EntityType") ?? "").split(".").pop());
    if (name && type) sets.set(name, { name, label: words(name), ...type });
  }
  return sets;
}

/** Business Central's API entity sets (its $metadata). */
export async function businessCentralSets(client) {
  return entitySets(await client.text("$metadata", { timeoutMs: 60_000 }));
}

// ---------- what to do about a failure ----------
/** Why a finance and operations or Business Central request failed, with what to do about it. */
export function erpAdvice(home, error, identity) {
  const status = error?.status ?? error?.httpStatus ?? null;
  const app = identity?.clientId ? `client ID ${identity.clientId}` : "the app's client ID";
  const text = `${error?.code ?? ""} ${error?.cause?.code ?? ""} ${error?.message ?? ""}`;
  if (/AADSTS500011|resource principal/i.test(text)) return "Microsoft Entra ID knows no service at this address: check that it is the environment's own URL.";
  if (home === "operations") {
    if (status === 401) return `The environment does not know the app (HTTP 401). In finance and operations: System administration › Setup › Microsoft Entra applications › New: ${app}, mapped to a user whose roles read these entities.`;
    if (status === 403) return "The app's user may not read this (HTTP 403): give the user it is mapped to (Microsoft Entra applications) a security role that reads these entities.";
  } else if (home === "businesscentral") {
    if (status === 401) return `Business Central refused the app (HTTP 401): its identity needs the Dynamics 365 Business Central application permission API.ReadWrite.All (with admin consent), and an entry in Business Central's Microsoft Entra applications page (${app}, State Enabled).`;
    if (status === 403) return "The app's permission set does not cover this (HTTP 403): give it D365 READ in Business Central's Microsoft Entra applications page.";
    if (status === 404) return "No such environment or company: check the environment's name (as the Business Central admin center shows it) and the tenant.";
  }
  if (/ENOTFOUND|getaddrinfo|EAI_AGAIN/i.test(text)) return "No service answers at this address: check it, and that the app's network reaches it.";
  if (/timeout|aborted/i.test(`${error?.name ?? ""} ${text}`)) return "No answer in time: check the address and that the app's network reaches it.";
  return null;
}

// ---------- readiness ----------
const summarise = (items) => {
  const count = (test) => items.filter(test).length;
  const blocked = count((i) => i.fix === "admin" && i.status !== "ok");
  return { total: items.length, ok: count((i) => i.status === "ok"), toPrepare: 0, blocked, building: 0, ready: !items.some((i) => i.group !== "Connection" && i.status !== "ok") };
};

/** Whether the app may read one row of an entity set: ok, refused (403), missing (404), or the error it got. */
async function readable(client, path) {
  const r = await attempt(() => client.get(path, { timeoutMs: 30_000 }));
  if (r.value) return { status: "ok" };
  if (r.error?.status === 403 || r.error?.status === 401) return { status: "refused", error: r.error };
  if (r.error?.status === 404) return { status: "missing", error: r.error };
  return { status: "unknown", error: r.error };
}

/** Whether a finance and operations environment knows the app, and the legal entities it can read. */
export async function testOperations(client, { url }) {
  const companies = await operationsCompanies(client);
  const kind = operationsKind(url);
  return { ok: true, detail: `The environment knows the app: it reads ${companies.length} legal entit${companies.length === 1 ? "y" : "ies"}${companies.length ? ` (${companies.slice(0, 6).map((c) => c.id.toUpperCase()).join(", ")}${companies.length > 6 ? ", …" : ""})` : ""} · ${kind.label}`, companies, environment: kind };
}

/**
 * A finance and operations module's readiness: the app is known there, the legal entity, and each of its data entities
 * is on the OData service and readable by the app's user. Items as for Dynamics 365 (status, detail, who fixes it).
 */
export async function checkOperations(client, module, { url, company }) {
  const companies = await operationsCompanies(client);
  const items = [];
  const add = (item) => items.push({ missing: [], fix: null, detail: null, ...item });
  const kind = operationsKind(url);
  add({ id: "connection", group: "Connection", label: "The app is registered in Microsoft Entra applications", status: "ok", detail: `${companies.length} legal entit${companies.length === 1 ? "y" : "ies"} it can read` });
  add({ id: "environment", group: "Connection", label: "The environment", status: kind.readable ? "ok" : "warning", detail: `${kind.label}. The app only reads here: it never writes` });
  if (company) {
    const found = companies.find((c) => c.id === company.toLowerCase());
    add({ id: "company", group: "Connection", label: `Legal entity ${company.toUpperCase()}`, status: found ? "ok" : "warning", detail: found ? found.name : `Not among the legal entities the app can read (${companies.map((c) => c.id.toUpperCase()).slice(0, 8).join(", ") || "none"})`, fix: found ? null : "admin" });
  } else add({ id: "company", group: "Connection", label: "Legal entity", status: "warning", detail: "None chosen: lists read every legal entity the app can see (cross-company)" });
  for (const e of module.entities) {
    const meta = await attempt(() => operationsEntity(client, e.name));
    const label = `${e.label} (${e.name})`;
    if (meta.error) {
      add({ id: `entity:${e.name}`, group: "Data entities", label, status: "unknown", detail: `Could not be read: ${clip(meta.error.message, 160)}` });
      continue;
    }
    if (!meta.value) {
      add({ id: `entity:${e.name}`, group: "Data entities", label, status: "missing", detail: `Not in this environment: ${module.product} (or its configuration key) is not there`, fix: "admin" });
      continue;
    }
    if (!meta.value.odata) {
      add({ id: `entity:${e.name}`, group: "Data entities", label, status: "missing", detail: "There, but not on the OData service: your administrator makes it public", fix: "admin" });
      continue;
    }
    const r = await readable(client, `data/${meta.value.collection}?$top=1&cross-company=true`);
    add({ id: `entity:${e.name}`, group: "Data entities", label: `${label} · ${meta.value.collection}`, status: r.status === "ok" ? "ok" : r.status === "refused" ? "warning" : r.status === "missing" ? "missing" : "unknown", detail: { ok: "On the OData service, and the app can read it", refused: "There, but the app's user may not read it: give it a role that does", missing: "Not on the OData service", unknown: `Could not be read: ${clip(r.error?.message, 160)}` }[r.status], fix: r.status === "ok" || r.status === "unknown" ? null : "admin" });
  }
  return { ok: true, items, summary: summarise(items), errors: [], companies, environment: kind };
}

/** Whether a Business Central environment knows the app: its companies and its type. */
export async function testBusinessCentral(client, { environment }) {
  const companies = await businessCentralCompanies(client);
  const kind = await businessCentralKind(client, environment);
  return { ok: true, detail: `Business Central knows the app: ${companies.length} compan${companies.length === 1 ? "y" : "ies"}${companies.length ? ` (${companies.slice(0, 4).map((c) => c.name).join(", ")}${companies.length > 4 ? ", …" : ""})` : ""} · ${kind.label}`, companies, environment: kind };
}

/** Business Central's readiness: the app is known, the environment's type, the company, and each entity set is readable. */
export async function checkBusinessCentral(client, module, { environment, company }) {
  const companies = await businessCentralCompanies(client);
  const kind = await businessCentralKind(client, environment);
  const items = [];
  const add = (item) => items.push({ missing: [], fix: null, detail: null, ...item });
  add({ id: "connection", group: "Connection", label: "Business Central knows the app", status: "ok", detail: `${companies.length} compan${companies.length === 1 ? "y" : "ies"} it can read` });
  add({ id: "environment", group: "Connection", label: `Environment ${environment}`, status: kind.production ? "warning" : kind.readable ? "ok" : "warning", detail: kind.production ? `${kind.label}: the app only reads here, but the request asks for a Sandbox` : `${kind.label}. The app only reads here: it never writes` });
  const found = company ? companies.find((c) => c.id === company.toLowerCase()) : null;
  add({ id: "company", group: "Connection", label: found ? `Company ${found.name}` : "Company", status: found ? "ok" : "warning", detail: found ? "The company the lists read" : company ? "Not among the companies the app can read: choose another" : "None chosen: choose the company the lists read", fix: found ? null : "admin" });
  for (const e of module.entities) {
    const label = `${e.label} (${e.name})`;
    if (!found) {
      add({ id: `entity:${e.name}`, group: "Data", label, status: "unknown", detail: "Choose the company first" });
      continue;
    }
    const r = await readable(client, `companies(${found.id})/${e.name}?$top=1`);
    add({ id: `entity:${e.name}`, group: "Data", label, status: r.status === "ok" ? "ok" : r.status === "refused" ? "warning" : r.status === "missing" ? "missing" : "unknown", detail: { ok: "The app can read it", refused: "The app's permission set does not cover it (D365 READ does)", missing: "Not in this environment's API", unknown: `Could not be read: ${clip(r.error?.message, 160)}` }[r.status], fix: r.status === "ok" || r.status === "unknown" ? null : "admin" });
  }
  return { ok: true, items, summary: summarise(items), errors: [], companies, environment: kind };
}
