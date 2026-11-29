// Data sources a Global Administrator adds in Admin › Integrations, for the Designer's processes and agents: a Dynamics 365
// view given by its link (the table, the view's own query and columns), a Dynamics 365 table with chosen columns, a
// finance and operations data entity (OData) or a Business Central API entity with chosen columns, or a Microsoft Fabric
// KQL query or table. Each becomes a list the Designer's Find steps and record triggers read like its built-in ones
// (server/designer-data.js), under a key that never changes; the designer store keeps them (Azure SQL). A source reads
// its system only while the app runs connected to it, and while its Dynamics 365 module is on (server/integration-modules.js).
import { createHash } from "node:crypto";
import { config } from "./config.js";
import { Dataverse } from "./dataverse.js";
import { businessCentralClient, businessCentralSets, operationsClient, operationsColumns, operationsEntity, words } from "./integration-erp.js";
import { BC_ENVIRONMENT, COMPANY, MODULE_IDS, moduleState, OPERATIONS_URL, TENANT } from "./integration-modules.js";
import { FabricClient } from "./fabric.js";
import { capped, limits, readOnlyProblem } from "./kql-guard.js";

export const SOURCE_SYSTEMS = { dynamics: "Dynamics 365", operations: "Dynamics 365 Finance & Operations", businesscentral: "Dynamics 365 Business Central", fabric: "Microsoft Fabric" };
export const SOURCE_KINDS = { dynamics: ["view", "table"], operations: ["entity"], businesscentral: ["entity"], fabric: ["query", "table"] };
/** The systems of each card in Admin › Integrations (Dynamics 365 holds its finance and operations apps and Business Central). */
export const SYSTEMS_OF = { dynamics: ["dynamics", "operations", "businesscentral"], fabric: ["fabric"] };
/** How many rows a source reads (in its own order); a process filters those. */
export const READ_ROWS = 400;
const MAX_FIELDS = 40;
const MAX_FETCH = 12_000;
// Where a Dynamics 365 source was added from: an environment in Connect (its role) or a module's own environment.
const ENVIRONMENTS = ["service", "sales", "contactCenter", ...MODULE_IDS];
const D365_HOST = /^[a-z0-9][a-z0-9-]{0,62}\.crm\d{0,2}\.dynamics\.com$/i;
const D365_URL = /^https:\/\/[a-z0-9][a-z0-9-]{0,62}\.crm\d{0,2}\.dynamics\.com$/;
const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const LOGICAL = /^[a-z][a-z0-9_]{0,63}$/;
// A Dynamics 365 column as a row carries it: its name, a lookup's _name_value, or a related table's alias.name.
const COLUMN = /^[a-z_][a-z0-9_]{0,99}(\.[a-z_][a-z0-9_]{0,99})?$/;
const KQL_NAME = /^[A-Za-z_][A-Za-z0-9_]{0,99}$/;
// A finance and operations entity or column, or a Business Central column (PurchaseOrderNumber, displayName).
const ERP_NAME = /^[A-Za-z_][A-Za-z0-9_]{0,99}$/;
// A Business Central API entity set (purchaseOrders).
const BC_SET = /^[a-z][A-Za-z0-9]{0,79}$/;
const DATABASE = /^[A-Za-z0-9_][A-Za-z0-9_ .-]{0,259}$/;
const KEY = /^ds_[a-z0-9_]{1,17}$/;
const FIELD_KEY = /^[a-z][a-z0-9_]{0,59}$/;
const FIELD_TYPES = new Set(["text", "number", "money", "date", "choice", "bool"]);
const F = "@OData.Community.Display.V1.FormattedValue";
const FORMATTED = { Prefer: 'odata.include-annotations="OData.Community.Display.V1.FormattedValue"' };
// Conditions that depend on who reads the view ("My active cases"): the app reads as its application user.
const PER_USER = /operator\s*=\s*["'](eq-userid|ne-userid|eq-userteams|eq-useroruserteams|eq-useroruserhierarchy|eq-useroruserhierarchyandteams|eq-businessid|ne-businessid|eq-userlanguage)["']/i;
const bad = (message, status = 400, errors = null) => Object.assign(new Error(message), { status, ...(errors ? { errors } : {}) });
const line = (value, max) => String(value ?? "").replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
const labelText = (l) => l?.UserLocalizedLabel?.Label ?? l?.LocalizedLabels?.[0]?.Label ?? null;
const originOf = (url) => {
  try {
    return new URL(String(url)).origin.toLowerCase();
  } catch {
    return "";
  }
};
const hostOf = (url) => originOf(url).replace(/^https:\/\//, "") || String(url ?? "");

/** How the sources reach Dynamics 365, its finance and operations apps, Business Central and Fabric (the tests replace them). */
export const sourceClients = {
  dynamics: (url) => new Dataverse(url),
  operations: (url) => operationsClient(url),
  businesscentral: (home) => businessCentralClient(home),
  fabric: (queryUri, database) => new FabricClient({ queryUri, database }),
};

// ---------- Dynamics 365 ----------
/**
 * A Dynamics 365 address: its environment, table (etn=) and view (viewid=; viewtype=4230 for a personal view). A list
 * without a view gives the table alone; a link to one record is refused.
 */
export function parseViewLink(link) {
  let u;
  try {
    u = new URL(String(link ?? "").trim());
  } catch {
    throw bad("Paste the address of a view in Dynamics 365: https://<environment>.crm<N>.dynamics.com/main.aspx?…&etn=…&viewid=…");
  }
  if (u.protocol !== "https:" || !D365_HOST.test(u.hostname)) throw bad("That is not a Dynamics 365 address: it starts with https://<environment>.crm<N>.dynamics.com");
  const params = new Map();
  const take = (search) => {
    for (const [k, v] of new URLSearchParams(search)) if (!params.has(k.toLowerCase())) params.set(k.toLowerCase(), v);
  };
  take(u.search);
  // Older links carry their parameters after the #.
  if (u.hash.includes("=")) take(u.hash.slice(u.hash.indexOf("?") + 1 || 1));
  if ((params.get("pagetype") ?? "").toLowerCase() === "entityrecord") throw bad("This link opens one record: open the list (the view) in Dynamics 365 and copy its address instead");
  const entity = (params.get("etn") ?? "").trim().toLowerCase();
  if (!LOGICAL.test(entity)) throw bad("The link names no table (etn=…): open the view in Dynamics 365 and copy the address from the browser");
  const viewId = (params.get("viewid") ?? "").replace(/[{}]/g, "").trim().toLowerCase();
  if (viewId && !GUID.test(viewId)) throw bad("The view in the link (viewid=…) is not a view ID");
  return { url: u.origin.toLowerCase(), entity, viewId: viewId || null, viewType: viewId ? (Number(params.get("viewtype")) === 4230 ? "userquery" : "savedquery") : null };
}

const attr = (tag, name) => new RegExp(`\\b${name}\\s*=\\s*(["'])(.*?)\\1`, "i").exec(tag)?.[2] ?? null;
const INNER_LINK = /<link-entity\b([^>]*)>((?:(?!<link-entity\b)[\s\S])*?)<\/link-entity>/i;

/**
 * A view's query (FetchXML) in parts: its table, its own columns, and the columns of related tables that have an alias
 * (they come back as alias.column); `skipped`: related columns without an alias (their names can't be known).
 */
export function fetchColumns(fetchXml) {
  let xml = String(fetchXml ?? "");
  const fetch = /<fetch\b[^>]*>/i.exec(xml)?.[0];
  if (!fetch) throw bad("The view has no query (FetchXML)");
  if (/\baggregate\s*=\s*["']true["']/i.test(fetch)) throw bad("This view adds records up (an aggregate): choose a view that lists records");
  const entity = attr(/<entity\b[^>]*>/i.exec(xml)?.[0] ?? "", "name");
  const linked = [];
  let skipped = 0;
  xml = xml.replace(/<link-entity\b[^>]*\/>/gi, "");
  for (let m = INNER_LINK.exec(xml); m; m = INNER_LINK.exec(xml)) {
    const alias = attr(m[1], "alias");
    const names = [...m[2].matchAll(/<attribute\b[^>]*>/gi)].map((a) => attr(a[0], "name")).filter(Boolean);
    if (alias) for (const name of names) linked.push({ alias: alias.toLowerCase(), entity: attr(m[1], "name"), name });
    else skipped += names.length;
    xml = xml.slice(0, m.index) + xml.slice(m.index + m[0].length);
  }
  const own = [...new Set([...xml.matchAll(/<attribute\b[^>]*>/gi)].map((a) => attr(a[0], "name")).filter(Boolean))];
  return { entity, own, linked, skipped, all: /<all-attributes\b/i.test(xml) };
}

/** The query with at most `max` rows (a view's own top is kept when it is smaller). */
export function capFetch(fetchXml, max = READ_ROWS) {
  return String(fetchXml).replace(/<fetch\b[^>]*>/i, (tag) => {
    const top = Number(attr(tag, "top"));
    if (Number.isFinite(top) && top > 0) return tag.replace(/\btop\s*=\s*(["'])\d+\1/i, `top="${Math.min(top, max)}"`);
    return tag.replace(/\s(count|page|paging-cookie)\s*=\s*(["'])[^"']*\2/gi, "").replace(/^<fetch\b/i, `<fetch count="${max}"`);
  });
}

/** The query reading these columns of its table too (the record's ID and name). */
export function withAttributes(fetchXml, names) {
  const { own } = fetchColumns(fetchXml);
  const missing = [...new Set(names.filter((n) => n && !own.includes(n)))];
  if (!missing.length) return String(fetchXml);
  return String(fetchXml).replace(/<entity\b[^>]*>/i, (tag) => `${tag}${missing.map((n) => `<attribute name="${n}" />`).join("")}`);
}

const D365_TYPES = { String: "text", Memo: "text", EntityName: "text", Uniqueidentifier: "text", Integer: "number", BigInt: "number", Decimal: "number", Double: "number", Money: "money", DateTime: "date", Boolean: "bool", Picklist: "choice", State: "choice", Status: "choice", Virtual: "choice", Lookup: "text", Customer: "text", Owner: "text", PartyList: "text" };
const LOOKUPS = new Set(["Lookup", "Customer", "Owner"]);

function keyOf(name, taken) {
  let key = String(name).toLowerCase().replace(/[^a-z0-9_]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 50);
  if (!/^[a-z]/.test(key)) key = `f_${key}`.slice(0, 50);
  let out = key;
  for (let n = 2; taken.has(out); n++) out = `${key}_${n}`;
  taken.add(out);
  return out;
}

function dynamicsField(name, meta, taken, alias = null) {
  const type = D365_TYPES[meta?.type] ?? "text";
  const lookup = LOOKUPS.has(meta?.type);
  const label = meta?.label ?? name;
  return { key: keyOf(alias ? `${alias}_${name}` : name, taken), label: line(alias ? `${label} (${alias})` : label, 80), type, column: alias ? `${alias}.${name}` : lookup ? `_${name}_value` : name, ...(lookup || type === "choice" ? { formatted: true } : {}) };
}

async function entityOf(dv, entity) {
  try {
    const e = await dv.get(`EntityDefinitions(LogicalName='${entity}')?$select=LogicalName,EntitySetName,PrimaryIdAttribute,PrimaryNameAttribute,DisplayName,DisplayCollectionName`);
    return { logical: e.LogicalName, set: e.EntitySetName, primaryId: e.PrimaryIdAttribute, primaryName: e.PrimaryNameAttribute ?? null, label: labelText(e.DisplayName) ?? entity, plural: labelText(e.DisplayCollectionName) };
  } catch (error) {
    if ([400, 404].includes(error.status)) throw bad(`There is no table “${entity}” in this environment`, 404);
    throw error;
  }
}

async function attributesOf(dv, entity) {
  const rows = await dv.list(`EntityDefinitions(LogicalName='${entity}')/Attributes?$select=LogicalName,AttributeType,DisplayName,AttributeOf,IsValidForRead`);
  return new Map(rows.map((a) => [a.LogicalName, { type: a.AttributeType, label: labelText(a.DisplayName), of: a.AttributeOf ?? null, readable: a.IsValidForRead !== false }]));
}

/** The tables of an environment a source can read, by name (for the administrator's picker). */
export async function dynamicsTables(dv) {
  const rows = await dv.list("EntityDefinitions?$select=LogicalName,EntitySetName,DisplayName,IsPrivate,IsIntersect");
  return rows.filter((t) => t.EntitySetName && !t.IsPrivate && !t.IsIntersect).map((t) => ({ logical: t.LogicalName, label: labelText(t.DisplayName) ?? t.LogicalName })).sort((a, b) => a.label.localeCompare(b.label));
}

/** A table's columns a source can read: [{ logical, label, type }]. */
export async function dynamicsColumns(dv, entity) {
  if (!LOGICAL.test(entity)) throw bad("Choose the table");
  const info = await entityOf(dv, entity);
  const meta = await attributesOf(dv, entity);
  const columns = [...meta].filter(([, a]) => a.readable && !a.of && D365_TYPES[a.type]).map(([logical, a]) => ({ logical, label: a.label ?? logical, type: D365_TYPES[a.type] })).sort((a, b) => a.label.localeCompare(b.label));
  return { table: info.logical, label: info.label, primaryName: info.primaryName, columns };
}

async function readView(dv, id, type) {
  const sets = type === "userquery" ? ["userqueries", "savedqueries"] : ["savedqueries", "userqueries"];
  for (const set of sets) {
    try {
      const v = await dv.get(`${set}(${id})?$select=name,fetchxml,returnedtypecode`);
      return { id, name: v.name, fetchXml: v.fetchxml, entity: v.returnedtypecode ?? null, type: set === "savedqueries" ? "savedquery" : "userquery" };
    } catch (error) {
      if (![403, 404].includes(error.status)) throw error;
    }
  }
  throw bad("No view with this ID can be read there: a personal view must be shared with the app's application user (or use a system view)", 404);
}

/**
 * A Dynamics 365 source from what the administrator gave ({ kind: "view", link } or { kind: "table", table, columns }):
 * the table's definition and the view's query and columns are read, then its rows. { definition, rows, warnings }.
 */
export async function resolveDynamics(input, { url, environment, dv }) {
  const warnings = [];
  const link = input.kind === "view" ? parseViewLink(input.link) : null;
  if (link && !link.viewId) throw bad("The link opens a table without a view: add it as “A table and its columns”, or open a view and copy its address");
  const entity = link ? link.entity : String(input.table ?? "").trim().toLowerCase();
  if (!LOGICAL.test(entity)) throw bad("Choose the table");
  const info = await entityOf(dv, entity);
  const meta = await attributesOf(dv, entity);
  const taken = new Set();
  let fields;
  let view = null;
  if (link) {
    view = await readView(dv, link.viewId, link.viewType);
    if (view.entity && view.entity !== entity) throw bad(`The view lists ${view.entity} records, not ${entity}: copy the address again from the view`);
    const cols = fetchColumns(view.fetchXml);
    if (cols.all) throw bad("This view reads every column: add the table as “A table and its columns” and choose the ones the processes need");
    fields = cols.own.filter((n) => n !== info.primaryId && meta.has(n)).map((n) => dynamicsField(n, meta.get(n), taken));
    const related = new Map();
    for (const l of cols.linked) {
      if (l.entity && LOGICAL.test(l.entity) && !related.has(l.entity)) related.set(l.entity, await attributesOf(dv, l.entity).catch(() => new Map()));
      fields.push(dynamicsField(l.name, related.get(l.entity)?.get(l.name), taken, l.alias));
    }
    if (cols.skipped) warnings.push(`${cols.skipped} column${cols.skipped === 1 ? "" : "s"} of related tables without an alias ${cols.skipped === 1 ? "is" : "are"} left out`);
    if (PER_USER.test(view.fetchXml)) warnings.push("The view's conditions depend on who reads it (“my”, “my team”): the app reads it as its own application user");
  } else {
    const wanted = [...new Set((Array.isArray(input.columns) ? input.columns : []).map((c) => String(c).trim().toLowerCase()).filter(Boolean))];
    const unknown = wanted.filter((c) => !meta.has(c));
    if (unknown.length) throw bad(`Not columns of ${info.label}: ${unknown.slice(0, 5).join(", ")}`);
    fields = wanted.filter((c) => c !== info.primaryId).map((n) => dynamicsField(n, meta.get(n), taken));
  }
  if (!fields.length) throw bad(link ? "The view shows no columns the app can read" : "Choose the columns to read");
  if (fields.length > MAX_FIELDS) {
    warnings.push(`The first ${MAX_FIELDS} of its ${fields.length} columns are used`);
    fields = fields.slice(0, MAX_FIELDS);
  }
  const plural = info.plural ?? `${info.label}s`;
  const definition = {
    system: "dynamics",
    kind: link ? "view" : "table",
    environment,
    url: originOf(url),
    entity,
    set: info.set,
    primaryId: info.primaryId,
    primaryName: info.primaryName && meta.has(info.primaryName) ? info.primaryName : null,
    entityLabel: info.label,
    noun: [info.label.toLowerCase(), plural.toLowerCase()],
    fields,
    ...(link ? { view: { id: view.id, name: view.name, type: view.type }, fetchXml: withAttributes(view.fetchXml, [info.primaryId, info.primaryName]), link: String(input.link).trim().slice(0, 2000) } : { columns: fields.filter((f) => !f.column.includes(".")).map((f) => f.column.replace(/^_(.+)_value$/, "$1")), order: meta.has("modifiedon") ? "modifiedon desc" : null }),
    describe: link ? `The view “${view.name}” of ${plural} in Dynamics 365 (${hostOf(url)})` : `${plural} in Dynamics 365 (${hostOf(url)}): ${fields.length} column${fields.length === 1 ? "" : "s"}`,
    title: link ? view.name : plural,
    warnings,
  };
  if (definition.fetchXml && definition.fetchXml.length > MAX_FETCH) throw bad("The view's query is too long to read by link: add the table as “A table and its columns” instead");
  return { definition, rows: await readDynamics(definition, dv), warnings };
}

function dynamicsValue(f, r) {
  const raw = r[f.column];
  if (f.formatted) return r[`${f.column}${F}`] ?? raw ?? null;
  if (f.type === "date") return raw ? String(raw).slice(0, 10) : null;
  if (f.type === "bool") return raw == null ? null : Boolean(raw);
  return raw ?? null;
}

function dynamicsRow(def, r) {
  const id = r[def.primaryId] ?? null;
  const values = Object.fromEntries(def.fields.map((f) => [f.key, dynamicsValue(f, r)]));
  const name = (def.primaryName ? (r[`${def.primaryName}${F}`] ?? r[def.primaryName]) : null) ?? Object.values(values).find((v) => typeof v === "string" && v) ?? id;
  return { id: String(id ?? name ?? ""), name: String(name ?? ""), recipient: null, entity: def.entity, d365Id: id, values, link: id ? `${def.url}/main.aspx?pagetype=entityrecord&etn=${def.entity}&id=${id}` : null };
}

async function readDynamics(def, dv) {
  const select = [...new Set([def.primaryId, def.primaryName, ...def.fields.map((f) => f.column)].filter(Boolean))].join(",");
  const path = def.kind === "view" ? `${def.set}?fetchXml=${encodeURIComponent(capFetch(def.fetchXml, READ_ROWS))}` : `${def.set}?$select=${select}&$top=${READ_ROWS}${def.order ? `&$orderby=${encodeURIComponent(def.order)}` : ""}`;
  return ((await dv.get(path, FORMATTED)).value ?? []).map((r) => dynamicsRow(def, r));
}

// ---------- finance and operations, and Business Central (read only) ----------
const NAME_COLUMN = /name|title|description/i;
// Finance and operations keeps 1900-01-01 for "no date".
const erpValue = (f, v) => {
  if (v === null || v === undefined || v === "") return null;
  if (f.type === "date") return /^1900-01-01/.test(String(v)) ? null : String(v).slice(0, 10);
  if (f.type === "bool") return typeof v === "string" ? /^(yes|true)$/i.test(v) : Boolean(v);
  return typeof v === "object" ? JSON.stringify(v) : v;
};

function erpField(column, taken) {
  return { key: keyOf(column.name, taken), label: line(column.label ?? words(column.name), 80), type: FIELD_TYPES.has(column.type) ? column.type : "text", column: column.name };
}

function erpRow(def, r) {
  const values = Object.fromEntries(def.fields.map((f) => [f.key, erpValue(f, r[f.column])]));
  const keyValues = def.keys.map((k) => r[k]).filter((v) => v !== null && v !== undefined && v !== "");
  // Without a key a row is known by its values: the same row reads as the same record each time.
  const id = keyValues.length ? keyValues.join(" · ") : createHash("sha1").update(JSON.stringify(values)).digest("hex").slice(0, 16);
  const shown = def.keys.filter((k) => k !== def.companyColumn).map((k) => r[k]).filter((v) => v !== null && v !== undefined && v !== "");
  const name = def.nameColumn && r[def.nameColumn] ? String(r[def.nameColumn]) : shown.length ? shown.join(" · ") : String(id);
  return { id: String(id), name, recipient: null, entity: null, d365Id: null, values, link: null };
}

/** The columns asked for, checked against the entity's: fields (at most 40) and warnings. */
function erpFields(input, byName, what) {
  const wanted = [...new Set((Array.isArray(input.columns) ? input.columns : []).map((c) => String(c).trim()).filter(Boolean))];
  const unknown = wanted.filter((c) => !byName.has(c));
  if (unknown.length) throw bad(`Not columns of ${what}: ${unknown.slice(0, 5).join(", ")}`);
  if (!wanted.length) throw bad("Choose the columns to read");
  const warnings = [];
  const taken = new Set();
  let fields = wanted.map((c) => erpField(byName.get(c), taken));
  if (fields.length > MAX_FIELDS) {
    warnings.push(`The first ${MAX_FIELDS} of its ${fields.length} columns are used`);
    fields = fields.slice(0, MAX_FIELDS);
  }
  return { fields, warnings };
}

async function readOperationsRows(def, client) {
  const select = [...new Set([...def.keys, ...def.columns])].join(",");
  const filter = def.company && def.companyColumn ? `&$filter=${encodeURIComponent(`${def.companyColumn} eq '${def.company}'`)}` : "";
  const page = await client.get(`data/${def.collection}?$select=${select}&$top=${READ_ROWS}&cross-company=true${filter}`, { timeoutMs: 60_000 });
  return (page.value ?? []).map((r) => erpRow(def, r));
}

/**
 * A finance and operations source ({ kind: "entity", entity, columns, company }): the entity is found by its name in the
 * metadata service, read through its OData entity set (cross-company, or one legal entity's rows). { definition, rows }.
 */
export async function resolveOperations(input, { client, url, company = "" }) {
  const name = String(input.entity ?? "").trim();
  if (!ERP_NAME.test(name)) throw bad("Choose the data entity");
  const meta = await operationsEntity(client, name);
  if (!meta) throw bad(`There is no data entity “${name}” in this environment`, 404);
  if (!meta.odata) throw bad(`${name} is not on the OData service: your administrator makes it public`);
  const info = await operationsColumns(client, meta.publicName ?? name);
  const byName = new Map(info.columns.map((c) => [c.name, c]));
  const { fields, warnings } = erpFields(input, byName, meta.publicName ?? name);
  const companyColumn = byName.has("dataAreaId") ? "dataAreaId" : null;
  const chosen = companyColumn ? String(input.company ?? company ?? "").trim().toLowerCase() : "";
  if (chosen && !COMPANY.test(chosen)) throw bad("The legal entity: its ID, like usmf");
  const keys = info.keys.filter((k) => ERP_NAME.test(k));
  if (!keys.length) warnings.push("The entity has no key: rows are told apart by their values, so a record trigger takes a changed row for a new one");
  const label = words(meta.publicName ?? name);
  const plural = words(meta.collection);
  const definition = {
    system: "operations",
    kind: "entity",
    url: originOf(url),
    company: chosen || null,
    companyColumn,
    entity: meta.name,
    collection: meta.collection,
    entityLabel: label,
    keys,
    columns: fields.map((f) => f.column),
    nameColumn: fields.find((f) => f.type === "text" && NAME_COLUMN.test(f.column))?.column ?? null,
    noun: [label.toLowerCase(), plural.toLowerCase()],
    fields,
    describe: `${plural} in Dynamics 365 Finance & Operations (${hostOf(url)}, ${chosen ? `legal entity ${chosen.toUpperCase()}` : "every legal entity"}): ${fields.length} column${fields.length === 1 ? "" : "s"}`,
    title: plural,
    warnings,
  };
  return { definition, rows: await readOperationsRows(definition, client), warnings };
}

async function readBusinessCentralRows(def, client) {
  const select = [...new Set([...def.keys, ...def.columns])].join(",");
  const page = await client.get(`companies(${def.company})/${def.entity}?$select=${select}&$top=${READ_ROWS}${def.order ? `&$orderby=${encodeURIComponent(def.order)}` : ""}`, { timeoutMs: 60_000 });
  return (page.value ?? []).map((r) => erpRow(def, r));
}

/** A Business Central source ({ kind: "entity", entity, columns }): an API v2.0 entity set of the chosen company. */
export async function resolveBusinessCentral(input, { client, home }) {
  const set = String(input.entity ?? "").trim();
  if (!BC_SET.test(set) || set === "companies") throw bad("Choose what to read");
  const company = String(input.company || home.company || "").toLowerCase();
  if (!GUID.test(company)) throw bad("Choose the company first: Admin › Integrations › Dynamics 365 › Modules › Business Central");
  const info = (await businessCentralSets(client)).get(set);
  if (!info) throw bad(`Business Central's API has no “${set}”`, 404);
  const byName = new Map(info.columns.map((c) => [c.name, c]));
  const { fields, warnings } = erpFields(input, byName, info.label);
  const keys = (info.keys.length ? info.keys : byName.has("id") ? ["id"] : []).filter((k) => ERP_NAME.test(k));
  const columns = fields.map((f) => f.column);
  const definition = {
    system: "businesscentral",
    kind: "entity",
    tenant: String(home.tenant).toLowerCase(),
    environment: home.environment,
    company,
    companyName: home.company === company ? home.companyName || null : null,
    entity: set,
    entityLabel: info.label,
    keys,
    columns,
    order: byName.has("lastModifiedDateTime") ? "lastModifiedDateTime desc" : null,
    nameColumn: ["displayName", "name", "number", "description"].find((c) => columns.includes(c)) ?? fields.find((f) => f.type === "text" && NAME_COLUMN.test(f.column))?.column ?? null,
    noun: [info.label.toLowerCase().replace(/s$/, ""), info.label.toLowerCase()],
    fields,
    describe: `${info.label} in Dynamics 365 Business Central (${home.environment}${home.companyName && home.company === company ? `, ${home.companyName}` : ""}): ${fields.length} column${fields.length === 1 ? "" : "s"}`,
    title: info.label,
    warnings,
  };
  return { definition, rows: await readBusinessCentralRows(definition, client), warnings };
}

// ---------- Microsoft Fabric ----------
const quoted = (name) => `['${String(name).replace(/'/g, "")}']`;
const kqlType = (type) => (/^(int|long|real|double|decimal|int32|int64|single|float)$/.test(type) ? "number" : /^(datetime|date)$/.test(type) ? "date" : /^(bool|boolean)$/.test(type) ? "bool" : "text");
const ID_COLUMN = /(^id$|id$|^key$|number$)/i;
const tableQuery = (def) => `${quoted(def.table)}${def.timeColumn ? ` | top ${READ_ROWS} by ${quoted(def.timeColumn)} desc` : ` | take ${READ_ROWS}`}${def.columns?.length ? ` | project ${def.columns.map(quoted).join(", ")}` : ""}`;

function fabricField(column, taken) {
  const type = kqlType(column.type);
  return { key: keyOf(column.name, taken), label: line(column.name, 80), type: type === "number" && /qar$/i.test(column.name) ? "money" : type, column: column.name };
}

function fabricRow(def, r) {
  const values = Object.fromEntries(def.fields.map((f) => [f.key, r[f.column] == null ? null : f.type === "bool" ? Boolean(r[f.column]) : typeof r[f.column] === "object" ? JSON.stringify(r[f.column]) : r[f.column]]));
  // Without an ID column a row is known by its values: the same row reads as the same record each time.
  const id = def.idColumn && r[def.idColumn] != null ? String(r[def.idColumn]) : createHash("sha1").update(JSON.stringify(values)).digest("hex").slice(0, 16);
  return { id, name: def.nameColumn && r[def.nameColumn] != null ? String(r[def.nameColumn]) : id, recipient: null, entity: null, d365Id: null, values, link: null };
}

async function readFabricRows(def, client) {
  const csl = def.kind === "query" ? capped(def.query, READ_ROWS) : tableQuery(def);
  const result = await client.table(csl, { properties: limits({ timeoutSec: 30, maxRecords: READ_ROWS }), timeoutMs: 40_000 });
  return result.rows.map((r) => fabricRow(def, r));
}

/**
 * A Fabric source from what the administrator gave ({ kind: "query", query } read only, or { kind: "table", table, columns }):
 * its columns are read from a first run, then its rows. { definition, rows, warnings }.
 */
export async function resolveFabric(input, { queryUri, database, databaseKey, client }) {
  const warnings = [];
  const kind = input.kind === "table" ? "table" : "query";
  const query = String(input.query ?? "").trim();
  const table = String(input.table ?? "").trim();
  const chosen = [...new Set((Array.isArray(input.columns) ? input.columns : []).map((c) => String(c).trim()).filter(Boolean))];
  if (kind === "query") {
    const problem = readOnlyProblem(query);
    if (problem) throw bad(problem);
  } else {
    if (!KQL_NAME.test(table)) throw bad("Choose the table");
    const wrong = chosen.filter((c) => !KQL_NAME.test(c));
    if (wrong.length) throw bad(`Not column names: ${wrong.slice(0, 3).join(", ")}`);
  }
  const sample = await client.table(kind === "query" ? capped(query, 10) : `${quoted(table)} | take 10`, { properties: limits({ timeoutSec: 30, maxRecords: 100 }), timeoutMs: 40_000 });
  if (!sample.columns.length) throw bad("The query returns no columns");
  const names = new Set(sample.columns.map((c) => c.name));
  const unknown = chosen.filter((c) => !names.has(c));
  if (unknown.length) throw bad(`Not columns of ${table}: ${unknown.slice(0, 5).join(", ")}`);
  const shown = kind === "table" && chosen.length ? sample.columns.filter((c) => chosen.includes(c.name)) : sample.columns;
  if (shown.length > MAX_FIELDS) warnings.push(`The first ${MAX_FIELDS} of its ${shown.length} columns are used`);
  const taken = new Set();
  const fields = shown.slice(0, MAX_FIELDS).map((c) => fabricField(c, taken));
  const pick = (want, test) => (want && fields.some((f) => f.column === want) ? want : (fields.find(test)?.column ?? null));
  const idColumn = pick(input.idColumn, (f) => ID_COLUMN.test(f.column) && f.type !== "date");
  const nameColumn = pick(input.nameColumn, (f) => f.type === "text" && f.column !== idColumn);
  if (!idColumn) warnings.push("No column identifies a row (an ID): rows are told apart by their values, so a record trigger takes a changed row for a new one");
  const timeColumn = kind === "table" ? ((sample.columns.find((c) => c.name === "Timestamp" && kqlType(c.type) === "date") ?? sample.columns.find((c) => kqlType(c.type) === "date"))?.name ?? null) : null;
  const definition = {
    system: "fabric",
    kind,
    database,
    databaseKey,
    queryUri: originOf(queryUri),
    ...(kind === "query" ? { query } : { table, columns: chosen, timeColumn }),
    idColumn,
    nameColumn,
    noun: ["row", "rows"],
    fields,
    describe: kind === "query" ? `A KQL query on ${database} in Microsoft Fabric` : `The ${table} table of ${database} in Microsoft Fabric${timeColumn ? ` (the latest ${READ_ROWS} rows by ${timeColumn})` : ""}`,
    title: kind === "table" ? table : `${database} query`,
    warnings,
  };
  return { definition, rows: await readFabricRows(definition, client), warnings };
}

// ---------- saved sources ----------
/** What the administrator gave, kept with a source so it can be read again from its system (Refresh). */
export function cleanInput(input) {
  const i = input && typeof input === "object" ? input : {};
  const system = Object.hasOwn(SOURCE_SYSTEMS, i.system) ? i.system : null;
  const out = { system, kind: system && SOURCE_KINDS[system].includes(i.kind) ? i.kind : null };
  if (i.link != null) out.link = String(i.link).trim().slice(0, 2000);
  if (i.target != null) out.target = String(i.target).slice(0, 40);
  if (i.table != null) out.table = String(i.table).trim().slice(0, 100);
  if (Array.isArray(i.columns)) out.columns = i.columns.map((c) => String(c).trim().slice(0, 100)).filter(Boolean).slice(0, MAX_FIELDS);
  if (i.query != null) out.query = String(i.query).slice(0, 6000);
  if (i.entity != null) out.entity = String(i.entity).trim().slice(0, 100);
  if (i.company != null) out.company = String(i.company).trim().slice(0, 40);
  if (i.idColumn) out.idColumn = String(i.idColumn).slice(0, 100);
  if (i.nameColumn) out.nameColumn = String(i.nameColumn).slice(0, 100);
  return out;
}

/** A saved source, checked and normalised (what the designer store keeps and loads); throws with every problem found. */
export function checkSource(input) {
  const s = input && typeof input === "object" ? input : {};
  const errors = [];
  const need = (ok, what) => {
    if (!ok) errors.push(what);
  };
  const key = String(s.key ?? "");
  need(KEY.test(key), "a key like ds_open_cases");
  const name = line(s.name, 80);
  need(name, "a name");
  need(Object.hasOwn(SOURCE_SYSTEMS, s.system), "its system (Dynamics 365, its finance and operations apps, Business Central or Microsoft Fabric)");
  need(SOURCE_KINDS[s.system]?.includes(s.kind), "what kind of source it is");
  const erp = s.system === "operations" || s.system === "businesscentral";
  const taken = new Set();
  const fields = (Array.isArray(s.fields) ? s.fields : []).slice(0, MAX_FIELDS).map((f) => ({ key: String(f?.key ?? ""), label: line(f?.label, 80), type: String(f?.type ?? ""), column: String(f?.column ?? ""), ...(f?.formatted ? { formatted: true } : {}) }));
  need(fields.length, "at least one column");
  for (const f of fields) {
    need(FIELD_KEY.test(f.key) && !taken.has(f.key), `a key of its own for the column ${f.label || f.key}`);
    taken.add(f.key);
    need(f.label && FIELD_TYPES.has(f.type), `a label and a type for the column ${f.key}`);
    need(s.system === "fabric" ? KQL_NAME.test(f.column) : erp ? ERP_NAME.test(f.column) : COLUMN.test(f.column), `the column ${f.key}'s name in its system`);
  }
  const noun = Array.isArray(s.noun) && s.noun.length === 2 ? s.noun.map((n) => line(n, 40) || "record") : ["record", "records"];
  const out = { key, name, system: s.system, kind: s.kind, noun, describe: line(s.describe, 300), fields };
  if (s.system === "dynamics") {
    need(D365_URL.test(s.url ?? ""), "the environment's address");
    need(ENVIRONMENTS.includes(s.environment), "the environment it was added from");
    need(LOGICAL.test(s.entity ?? "") && /^[a-z_][a-z0-9_]*$/.test(s.set ?? "") && LOGICAL.test(s.primaryId ?? ""), "its table");
    need(s.primaryName == null || LOGICAL.test(s.primaryName), "the table's name column");
    Object.assign(out, { environment: s.environment, url: s.url, entity: s.entity, set: s.set, primaryId: s.primaryId, primaryName: s.primaryName ?? null, entityLabel: line(s.entityLabel, 100) || s.entity });
    if (s.kind === "view") {
      const fetchXml = String(s.fetchXml ?? "");
      need(/^\s*<fetch\b/i.test(fetchXml) && fetchXml.length <= MAX_FETCH, "the view's query (FetchXML)");
      need(GUID.test(s.view?.id ?? ""), "the view's ID");
      Object.assign(out, { view: { id: s.view?.id, name: line(s.view?.name, 200), type: s.view?.type === "userquery" ? "userquery" : "savedquery" }, fetchXml, link: line(s.link, 2000) });
    } else if (s.kind === "table") {
      const columns = (Array.isArray(s.columns) ? s.columns : []).map(String);
      need(columns.length && columns.every((c) => LOGICAL.test(c)), "the table's columns");
      need(s.order == null || /^[a-z_][a-z0-9_]* (asc|desc)$/.test(s.order), "the order it is read in");
      Object.assign(out, { columns, order: s.order ?? null });
    }
  } else if (s.system === "fabric") {
    need(DATABASE.test(s.database ?? ""), "its KQL database");
    Object.assign(out, { database: s.database, databaseKey: s.databaseKey === "databaseTelecom" ? "databaseTelecom" : "database", queryUri: line(s.queryUri, 300) });
    if (s.kind === "query") {
      const problem = readOnlyProblem(s.query);
      need(!problem, `a read-only query${problem ? ` (${problem})` : ""}`);
      out.query = String(s.query ?? "").trim();
    } else if (s.kind === "table") {
      const columns = Array.isArray(s.columns) ? s.columns.map(String) : [];
      need(KQL_NAME.test(s.table ?? "") && columns.every((c) => KQL_NAME.test(c)) && (s.timeColumn == null || KQL_NAME.test(s.timeColumn)), "its table and columns");
      Object.assign(out, { table: s.table, columns, timeColumn: s.timeColumn ?? null });
    }
    const known = new Set(fields.map((f) => f.column));
    Object.assign(out, { idColumn: known.has(s.idColumn) ? s.idColumn : null, nameColumn: known.has(s.nameColumn) ? s.nameColumn : null });
  } else if (erp) {
    const keys = Array.isArray(s.keys) ? s.keys.map(String) : [];
    const columns = Array.isArray(s.columns) ? s.columns.map(String) : [];
    need(keys.every((k) => ERP_NAME.test(k)) && columns.length && columns.every((c) => ERP_NAME.test(c)), "its columns");
    const known = new Set([...keys, ...columns]);
    if (s.system === "operations") {
      need(OPERATIONS_URL.test(s.url ?? ""), "the finance and operations environment's address");
      need(ERP_NAME.test(s.entity ?? "") && ERP_NAME.test(s.collection ?? ""), "its data entity");
      need(s.company == null || COMPANY.test(s.company), "its legal entity");
      Object.assign(out, { url: String(s.url).toLowerCase(), entity: s.entity, collection: s.collection, company: s.company ? String(s.company).toLowerCase() : null, companyColumn: s.companyColumn === "dataAreaId" ? "dataAreaId" : null });
    } else {
      need(TENANT.test(s.tenant ?? "") && BC_ENVIRONMENT.test(s.environment ?? "") && GUID.test(s.company ?? ""), "its tenant, environment and company");
      need(BC_SET.test(s.entity ?? ""), "its API entity");
      need(s.order == null || /^[A-Za-z_][A-Za-z0-9_]* (asc|desc)$/.test(s.order), "the order it is read in");
      Object.assign(out, { tenant: String(s.tenant).toLowerCase(), environment: s.environment, company: s.company, companyName: s.companyName ? line(s.companyName, 120) : null, entity: s.entity, order: s.order ?? null, companyColumn: null });
    }
    Object.assign(out, { entityLabel: line(s.entityLabel, 100) || s.entity, keys, columns, nameColumn: known.has(s.nameColumn) ? s.nameColumn : null });
  }
  out.input = cleanInput(s.input);
  out.warnings = (Array.isArray(s.warnings) ? s.warnings : []).map((w) => line(w, 300)).filter(Boolean).slice(0, 5);
  for (const k of ["createdAt", "createdBy", "updatedAt", "updatedBy"]) out[k] = s[k] ? line(s[k], 120) : null;
  if (errors.length) throw bad(`The data source needs ${errors.join(", ")}`, 400, errors);
  return out;
}

/** A new source's key from its name (ds_open_cases): unique, and never changed afterwards (processes name it). */
export function newSourceKey(name, taken) {
  const base = `ds_${String(name ?? "").toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "") || "source"}`.slice(0, 17).replace(/_+$/, "");
  let key = base;
  for (let n = 2; taken.has(key); n++) key = `${base}_${n}`;
  return key;
}

// The Dynamics 365 environments the app reads: Connect's (as it runs), a read-only copy's, and the modules' that are on.
const runningUrls = () => [config.dynamics.service, config.dynamics.sales, config.dynamics.contactCenter, process.env.D365_READ_URL?.trim(), ...moduleState.dataverseUrls()].filter(Boolean);
const MODULES_PAGE = "Admin › Integrations › Dynamics 365 › Modules";

/** A saved source's rows from its system, as the Designer reads them (only while the app runs connected to it). */
export async function readSource(def) {
  const off = moduleState.sourceProblem(def);
  if (off) throw bad(off, 503);
  if (def.system === "dynamics") {
    const url = runningUrls().find((u) => originOf(u) === def.url);
    if (!url) throw bad(`${hostOf(def.url)} is not among the Dynamics 365 environments the app runs with (Admin › Integrations)`, 503);
    return readDynamics(def, sourceClients.dynamics(url.replace(/\/+$/, "")));
  }
  if (def.system === "operations") {
    const home = moduleState.operations();
    if (!home.url || originOf(home.url) !== def.url) throw bad(`${hostOf(def.url)} is not the finance and operations environment the app is set up with (${MODULES_PAGE})`, 503);
    return readOperationsRows(def, sourceClients.operations(home.url));
  }
  if (def.system === "businesscentral") {
    const home = moduleState.businessCentral();
    if (home.tenant.toLowerCase() !== def.tenant || home.environment.toLowerCase() !== String(def.environment).toLowerCase()) throw bad(`Business Central's ${def.environment} environment is not the one the app is set up with (${MODULES_PAGE})`, 503);
    return readBusinessCentralRows(def, sourceClients.businesscentral({ tenant: home.tenant, environment: home.environment }));
  }
  const database = [config.fabric.database, config.fabric.databases?.telecom].find((d) => d && d.toLowerCase() === def.database.toLowerCase());
  if (!config.fabric.queryUri || !database) throw bad(`The KQL database ${def.database} is not among the ones the app runs with (Admin › Integrations)`, 503);
  return readFabricRows(def, sourceClients.fabric(config.fabric.queryUri, database));
}
