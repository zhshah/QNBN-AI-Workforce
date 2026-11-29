// The Telecommunications edition's organisation renamed in a Dynamics 365 environment (server/rebrand.js has the rules,
// both ways): the app and its site map, the views and forms, the tables' and columns' labels, and the text of the
// records that name the organisation by the other name: clients, products, notes, open cases, every row of the
// edition's own tables, and completed tasks and phone calls (reopened, renamed and closed again as they were, with their
// original end). Resolved and cancelled cases keep their text: Dynamics 365 locks them, and reopening them would rewrite
// when they were resolved. Codes and keys never change (ACC-QNBN, QNBN-CS-RY, the qnbn_ schema names). Safe to run
// again: a record whose text has nothing left to rename is not written.
//
//   node --env-file=.env scripts/rebrand-d365.js [--service <url>] [--to qnbn|althuraya] [--apply]
//
// --to is the name to give (the code's by default: QNBN). Without --apply it only counts what it would change. Uses your
// Azure CLI sign-in (az login) as a System Administrator.
import { Dataverse, odataString } from "../server/dataverse.js";
import { BRAND, SEARCH_TERMS, rebrand } from "../server/rebrand.js";

const arg = (name) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : null;
};
const APPLY = process.argv.includes("--apply");
const TO = arg("to") ?? BRAND;
if (!["qnbn", "althuraya"].includes(TO)) throw new Error("--to is qnbn or althuraya");
const SERVICE_URL = (arg("service") ?? process.env.D365_SERVICE_URL ?? "").trim();
if (!SERVICE_URL) throw new Error("Give the Customer Service environment: --service https://<org>.crm.dynamics.com (or D365_SERVICE_URL)");
const dv = new Dataverse(SERVICE_URL);
// The words of the other name (Dataverse compares text without case).
const TERMS = SEARCH_TERMS[TO];
const named = (column) => `(${TERMS.map((t) => `contains(${column},${odataString(t)})`).join(" or ")})`;
const renamed = (text) => rebrand(text, TO);
const MERGE = { "MSCRM.MergeLabels": "true" };
// A definition read back for an update: without the response's own annotations (its @odata.type stays: a column needs it).
const definition = ({ "@odata.context": _context, "@odata.etag": _etag, ...rest }) => rest;
const done = { changed: 0, unchanged: 0, failed: [] };
const say = (line) => console.log(`${APPLY ? "" : "[dry] "}${line}`);

/** Runs `fn` over `items`, `width` at a time. */
async function each(items, width, fn) {
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(width, items.length) }, async () => {
    while (next < items.length) await fn(items[next++]);
  }));
}

/** A label object (DisplayName, Description...) with every language's text renamed; null when nothing changes. */
function renamedLabel(label) {
  if (!label?.LocalizedLabels?.length) return null;
  let changed = false;
  const out = structuredClone(label);
  for (const l of [...out.LocalizedLabels, out.UserLocalizedLabel].filter(Boolean)) {
    const next = renamed(l.Label);
    if (next !== l.Label) (l.Label = next), (changed = true);
  }
  return changed ? out : null;
}

// ---- The app, its site map, views and forms ----
const publish = { entities: new Set(), apps: new Set(), sitemaps: new Set() };
for (const [set, id, columns, filter] of [
  ["appmodules", "appmoduleid", ["name", "description"], named("name")],
  ["savedqueries", "savedqueryid", ["name", "description", "returnedtypecode"], named("name")],
  ["systemforms", "formid", ["name", "description", "objecttypecode"], named("name")],
]) {
  const rows = await dv.list(`${set}?$select=${[id, ...columns].join(",")}&$filter=${encodeURIComponent(filter)}`);
  for (const row of rows) {
    const body = {};
    for (const c of ["name", "description"]) if (typeof row[c] === "string" && renamed(row[c]) !== row[c]) body[c] = renamed(row[c]);
    if (!Object.keys(body).length) continue;
    say(`${set}: "${row.name}" → "${body.name ?? row.name}"`);
    if (APPLY) await dv.patch(`${set}(${row[id]})`, body);
    if (set === "appmodules") publish.apps.add(row[id]);
    else publish.entities.add(row.returnedtypecode ?? row.objecttypecode);
  }
}
for (const map of await dv.list("sitemaps?$select=sitemapid,sitemapname,sitemapnameunique,sitemapxml")) {
  const xml = renamed(map.sitemapxml ?? "");
  if (!map.sitemapxml || xml === map.sitemapxml) continue;
  say(`site map ${map.sitemapnameunique ?? map.sitemapname}: ${(map.sitemapxml.match(TO === "qnbn" ? /Al Thuraya Broadband/gi : /QNBN|Qatar National Broadband/g) ?? []).length} titles`);
  if (APPLY) await dv.patch(`sitemaps(${map.sitemapid})`, { sitemapxml: xml });
  publish.sitemaps.add(map.sitemapid);
}

// ---- Tables' and columns' labels (the edition's own tables, and its columns on the standard ones) ----
const custom = (await dv.list("EntityDefinitions?$select=LogicalName,EntitySetName,PrimaryIdAttribute,DisplayName,DisplayCollectionName,Description&$filter=IsCustomEntity eq true")).filter((t) => t.LogicalName.startsWith("qnbn_"));
for (const t of custom) {
  const body = {};
  for (const key of ["DisplayName", "DisplayCollectionName", "Description"]) {
    const label = renamedLabel(t[key]);
    if (label) body[key] = label;
  }
  if (!Object.keys(body).length) continue;
  say(`table ${t.LogicalName}: "${t.DisplayName?.UserLocalizedLabel?.Label}" → "${body.DisplayName?.UserLocalizedLabel?.Label ?? t.DisplayName?.UserLocalizedLabel?.Label}"`);
  if (APPLY) {
    const full = await dv.get(`EntityDefinitions(LogicalName='${t.LogicalName}')`);
    await dv.request("PUT", `EntityDefinitions(LogicalName='${t.LogicalName}')`, { body: { ...definition(full), ...body }, headers: MERGE });
  }
  publish.entities.add(t.LogicalName);
}
const STANDARD = ["account", "contact", "incident", "product", "opportunity", "salesorder", "task", "phonecall", "annotation"];
for (const entity of [...STANDARD, ...custom.map((t) => t.LogicalName)]) {
  const attrs = await dv.list(`EntityDefinitions(LogicalName='${entity}')/Attributes?$select=LogicalName,DisplayName,Description&$filter=IsCustomAttribute eq true`);
  for (const a of attrs) {
    const body = {};
    for (const key of ["DisplayName", "Description"]) {
      const label = renamedLabel(a[key]);
      if (label) body[key] = label;
    }
    if (!Object.keys(body).length) continue;
    say(`column ${entity}.${a.LogicalName}: "${a.DisplayName?.UserLocalizedLabel?.Label}" → "${body.DisplayName?.UserLocalizedLabel?.Label ?? a.DisplayName?.UserLocalizedLabel?.Label}"`);
    if (APPLY) {
      const path = `EntityDefinitions(LogicalName='${entity}')/Attributes(LogicalName='${a.LogicalName}')`;
      const full = await dv.get(path);
      await dv.request("PUT", path, { body: { ...definition(full), ...body }, headers: MERGE });
    }
    publish.entities.add(entity);
  }
}

// ---- Records ----
/** The text columns of a table with their maximum lengths (a longer name must still fit). */
async function textColumns(entity) {
  const lengths = new Map();
  for (const type of ["StringAttributeMetadata", "MemoAttributeMetadata"]) {
    for (const a of await dv.list(`EntityDefinitions(LogicalName='${entity}')/Attributes/Microsoft.Dynamics.CRM.${type}?$select=LogicalName,MaxLength,IsValidForUpdate,AttributeOf`)) {
      if (a.IsValidForUpdate && !a.AttributeOf) lengths.set(a.LogicalName, a.MaxLength);
    }
  }
  return lengths;
}
const fit = (text, max) => (max && text.length > max ? `${text.slice(0, max - 1)}…` : text);

const TABLES = [
  { entity: "account", set: "accounts", id: "accountid", columns: ["name", "description", "websiteurl"] },
  { entity: "contact", set: "contacts", id: "contactid", columns: ["jobtitle", "description", "emailaddress1"] },
  { entity: "product", set: "products", id: "productid", columns: ["name", "description"] },
  { entity: "annotation", set: "annotations", id: "annotationid", columns: ["subject", "notetext"] },
  { entity: "incident", set: "incidents", id: "incidentid", columns: ["title", "description"], where: "statecode eq 0" },
  // Completed activities are read-only: reopened (to their open status), renamed, then closed again as they were.
  { entity: "task", set: "tasks", id: "activityid", columns: ["subject", "description"], reopen: { statecode: 0, statuscode: 2 } },
  { entity: "phonecall", set: "phonecalls", id: "activityid", columns: ["subject", "description"], reopen: { statecode: 0, statuscode: 1 } },
  ...custom.map((t) => ({ entity: t.LogicalName, set: t.EntitySetName, id: t.PrimaryIdAttribute, columns: null })),
];
for (const table of TABLES) {
  const lengths = await textColumns(table.entity);
  const columns = (table.columns ?? [...lengths.keys()]).filter((c) => lengths.has(c));
  if (!columns.length) continue;
  const filter = [`(${columns.map(named).join(" or ")})`, table.where].filter(Boolean).join(" and ");
  const state = table.reopen ? ",statecode,statuscode,actualend" : "";
  const rows = await dv.list(`${table.set}?$select=${table.id},${columns.join(",")}${state}&$filter=${encodeURIComponent(filter)}`, { Prefer: "odata.maxpagesize=500" });
  let changed = 0;
  await each(rows, 6, async (row) => {
    const body = {};
    for (const c of columns) {
      if (typeof row[c] !== "string") continue;
      const next = fit(renamed(row[c]), lengths.get(c));
      if (next !== row[c]) body[c] = next;
    }
    if (!Object.keys(body).length) return void done.unchanged++;
    changed++;
    if (!APPLY) return;
    const at = `${table.set}(${row[table.id]})`;
    try {
      const closed = table.reopen && row.statecode !== 0;
      if (closed) await dv.patch(at, table.reopen);
      try {
        await dv.patch(at, body);
      } finally {
        if (closed) await dv.patch(at, { statecode: row.statecode, statuscode: row.statuscode, ...(row.actualend ? { actualend: row.actualend } : {}) });
      }
      done.changed++;
    } catch (error) {
      done.failed.push(`${table.entity} ${row[table.id]}: ${error.message.slice(0, 200)}`);
    }
  });
  say(`${table.entity}: ${changed} of ${rows.length} records renamed${table.where ? ` (${table.where})` : ""}`);
}

// ---- Publish the customizations ----
const xml = [
  publish.entities.size ? `<entities>${[...publish.entities].map((e) => `<entity>${e}</entity>`).join("")}</entities>` : "",
  publish.apps.size ? `<appmodules>${[...publish.apps].map((a) => `<appmodule>${a}</appmodule>`).join("")}</appmodules>` : "",
  publish.sitemaps.size ? `<sitemaps>${[...publish.sitemaps].map((s) => `<sitemap>${s}</sitemap>`).join("")}</sitemaps>` : "",
].join("");
if (xml) {
  say(`publish: ${publish.entities.size} tables, ${publish.apps.size} apps, ${publish.sitemaps.size} site maps`);
  if (APPLY) await dv.request("POST", "PublishXml", { body: { ParameterXml: `<importexportxml>${xml}</importexportxml>` }, timeoutMs: 600_000 });
}
console.log(JSON.stringify({ apply: APPLY, ...done, failed: done.failed.slice(0, 20), failedCount: done.failed.length }));
if (done.failed.length) process.exitCode = 1;
