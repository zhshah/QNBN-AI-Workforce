// The Dataverse-only flavour of scripts/qnbn-d365.js: QNBN's solution on an environment without the Dynamics 365 apps
// (a Developer or plain Dataverse environment has no case, opportunity, product, price list or entitlement table).
// scripts/qnbn-d365.js runs it by itself when the environment has no case table, or with --dataverse:
//
//   node --env-file=.env scripts/qnbn-d365.js --setup --seed --app --service <url> [--sales <url>] [--dataverse] [--dry [--verbose]]
//
// --setup builds what the Dynamics 365 flavour builds, on QNBN's own tables (server/dataverse-only.js): the Qatari
// riyal, the publisher and solution, every QNBN table with QNBN Case, QNBN Opportunity, QNBN Product, QNBN Price List
// and its items and Support Entitlement in place of the standard tables, the account and contact columns, lookups,
// alternate keys, the Resolved and Won statuses, the app identity's rights, the views and forms (QNBN Client 360 and
// QNBN Case among them), the product catalogue and price list, the QNBN logo, the "QNBN · Network operations" dashboard
// and the "QNBN Network Operations" app. --seed then loads the same records as the Dynamics 365 flavour (the app's and
// Fabric's: scripts/qnbn-d365.js writes them through the stand-ins). Safe to run again. With --dry nothing is sent at
// all: every request the setup would make is printed (reads too with --verbose), and for --seed one request of each
// kind of record with the counts. Without --sales (or D365_SALES_URL) the pipeline goes to the same environment.
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { config } from "../server/config.js";
import { Dataverse, DataverseError, odataString } from "../server/dataverse.js";
import { CASE, detectFlavour, DV_KEYS, DV_LOOKUPS, DV_STATES, DV_TABLES, ENTITLEMENT, flavoured, FLAVOUR, keyFor, layoutFor, lookupFor, OPPORTUNITY, PRICE_ITEM, PRICE_LIST, priceItemBody, priceItemName, priceListBody, PRODUCT, productBody, rememberFlavour, setsFor, standInSets, translateRequest, viewFor } from "../server/dataverse-only.js";
import { NETWORK, networkAlong, networkRoute } from "../server/network-twin.js";
import { CLIENTS, QNBN_ANCHOR } from "../server/qnbn-data.js";
import { buildQnbnRecords } from "../server/qnbn-commercial.js";
import { ACCOUNT_COLUMNS, accountRef, caseBody, caseRef, CONTACT_COLUMNS, FIBRE, incidentCaseBody, KEYS, LOOKUPS, OPPORTUNITY_COLUMNS, ORDER, SOLUTION } from "../server/qnbn-d365-schema.js";
import { ACCESS, AGREEMENT, B2B_KEYS, B2B_LOOKUPS, B2B_TABLES, CLAIM, complaintCaseBody, disputeCaseBody, INVOICE, resolutionSubject, REVIEW, WORKS } from "../server/qnbn-d365-commercial.js";
import { ACCOUNT_360_COLUMNS, accountFigures, CATALOGUE, catalogueProducts, CONTACT_360_COLUMNS, entitlementBody } from "../server/qnbn-d365-crm.js";
import { buildFormXml, field, grid, guid, layoutParts, NEW_FORMS, TABLE_FORMS, timeline } from "../server/qnbn-d365-forms.js";
import { INVENTORY_KEYS, INVENTORY_LOOKUPS, INVENTORY_TABLES, MOVE, PART, relationshipOf, STOCK, STORE } from "../server/qnbn-d365-inventory.js";
import { VENDOR_COLUMNS, VENDOR_KEY, WORK_ORDER, WORK_ORDER_KEY, WORK_ORDER_LOOKUPS } from "../server/qnbn-d365-vendors.js";

const ROOT = path.join(import.meta.dirname, "..");
const DV = FLAVOUR.dataverse;
const APP = { unique: "qnbn_NetworkOperations", name: "QNBN Network Operations", description: "QNBN's clients, fibre services, service orders, cases and field inventory on Dataverse: kept in sync by the AI Workforce" };
// The standard app icon, kept when the QNBN logo cannot be added.
const DEFAULT_ICON = "953b9fac-1e5e-e611-80d6-00155ded156f";
const DASHBOARD = "QNBN · Network operations";
const BRAND = {
  icon: { name: "qnbn_/brand/qnbn-favicon.png", display: "QNBN logo (app icon)", file: "public/brand/qnbn-favicon.png" },
  wordmark: { name: "qnbn_/brand/qnbn-wordmark.png", display: "QNBN wordmark", file: "public/brand/qnbn-wordmark.png" },
  header: { name: "qnbn_/dashboard/header.html", display: "QNBN · dashboard header" },
};
const QNBN_TABLES = [FIBRE, ORDER, ...B2B_TABLES, WORK_ORDER, ...INVENTORY_TABLES];
const ALL_TABLES = [...QNBN_TABLES, ...DV_TABLES];
const ALL_LOOKUPS = [...LOOKUPS.map(lookupFor), ...B2B_LOOKUPS, ...WORK_ORDER_LOOKUPS, ...INVENTORY_LOOKUPS, ...DV_LOOKUPS];
const ALL_KEYS = [...KEYS.map(keyFor), ...B2B_KEYS, VENDOR_KEY, WORK_ORDER_KEY, ...INVENTORY_KEYS, ...DV_KEYS];
const norm = (url) => String(url ?? "").trim().replace(/\/+$/, "").toLowerCase();
const label = (value) => ({ "@odata.type": "Microsoft.Dynamics.CRM.Label", LocalizedLabels: [{ "@odata.type": "Microsoft.Dynamics.CRM.LocalizedLabel", Label: value, LanguageCode: 1033 }] });
const fakeId = (seed) => {
  const h = createHash("md5").update(String(seed)).digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20, 32)}`;
};
const isId = (value) => typeof value === "string" && /^[0-9a-f-]{36}$/i.test(value);

// ---------- the dry run: a client that sends nothing ----------
/** A request body in one line: what it creates or changes, never the whole body. */
export function describeBody(body) {
  if (!body || typeof body !== "object") return JSON.stringify(body ?? null);
  const text = (l) => l?.LocalizedLabels?.[0]?.Label;
  const facts = [
    body.SchemaName,
    text(body.DisplayName) && `"${text(body.DisplayName)}"`,
    body.Lookup?.SchemaName && `lookup ${body.Lookup.SchemaName} (${body.ReferencingEntity} → ${body.ReferencedEntity})`,
    body.KeyAttributes && `key on ${body.KeyAttributes.join(", ")}`,
    body.EntityLogicalName && `${body.EntityLogicalName}.${body.AttributeLogicalName} ${body.Value} "${text(body.Label)}"`,
    body.name ?? body.qnbn_name ?? body.qnbn_title ?? body.title ?? body.subject ?? body.currencyname ?? body.friendlyname,
    body.uniquename ?? body.sitemapnameunique,
    body.returnedtypecode && `on ${body.returnedtypecode}`,
    body.objecttypecode && `on ${body.objecttypecode}`,
    body.content && `${Math.round((body.content.length * 3) / 4 / 1024)} KB`,
    body.formxml && `form XML ${Math.round(body.formxml.length / 1024)} KB`,
    body.Components && body.Components.map((c) => c["@odata.type"]?.split(".").pop()).join(", "),
    body.Privileges && `${body.Privileges.length} privileges`,
    body.ParameterXml && body.ParameterXml.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().slice(0, 120),
  ].filter(Boolean);
  const n = Object.keys(body).length;
  return `{ ${facts.length ? facts.join(" · ") : Object.keys(body).slice(0, 5).join(", ")}${n > 5 ? ` … ${n} fields` : ""} }`;
}

/**
 * The Dataverse client for --dry: it sends nothing and answers like an empty environment, so every create the setup
 * would make is printed (reads too when `verbose`). Alternate keys it is asked to create read back as active.
 */
export function dryClient(url, { verbose = false, log = console.log } = {}) {
  const keys = new Map();
  const counts = { reads: 0, writes: 0 };
  let n = 0;
  const id = (seed) => fakeId(`${url}|${seed}|${++n}`);
  const absent = (p) => {
    throw new DataverseError(404, "0x80060888", `GET /${p.split("?")[0]}: HTTP 404 (dry run: an empty environment)`);
  };
  const CANNED = {
    systemusers: (p) => (/applicationid eq/.test(p) ? [{ systemuserid: fakeId("dry app user") }] : []),
    businessunits: () => [{ businessunitid: fakeId("dry root business unit") }],
    privileges: (p) => [...decodeURIComponent(p).matchAll(/name eq '([^']+)'/g)].map((m) => ({ privilegeid: fakeId(m[1]), name: m[1] })),
    // A table's own "Information" form is there as soon as the table is.
    systemforms: (p) => (/name eq 'Information'/.test(decodeURIComponent(p)) ? [{ formid: fakeId(p) }] : []),
  };
  function answer(method, p, body) {
    const resource = p.split("?")[0];
    const entity = /^EntityDefinitions\(LogicalName='([^']+)'\)/.exec(resource)?.[1];
    if (method === "GET") {
      if (resource === "WhoAmI") return { UserId: fakeId("dry user"), BusinessUnitId: fakeId("dry root business unit"), OrganizationId: fakeId("dry organisation") };
      if (entity) {
        if (/\/Keys$/.test(resource)) return { value: keys.get(entity) ?? [] };
        if (/AttributeMetadata$/.test(resource)) return { LogicalName: entity, OptionSet: { Options: [] } };
        if (/\/Attributes\(/.test(resource)) return absent(p);
        if (/\/Attributes/.test(resource)) return { value: [] };
        if (/\$select=LogicalName$/.test(p)) return absent(p);
        return { LogicalName: entity, ObjectTypeCode: 10000 + (parseInt(fakeId(entity).slice(0, 4), 16) % 9000), MetadataId: fakeId(`metadata ${entity}`), PrimaryIdAttribute: `${entity}id`, EntitySetName: `${entity}s` };
      }
      return { value: CANNED[/^[A-Za-z_]\w*/.exec(resource)?.[0]]?.(p) ?? [] };
    }
    if (method === "POST" && entity && /\/Keys$/.test(resource)) {
      keys.set(entity, [...(keys.get(entity) ?? []), { SchemaName: body.SchemaName, KeyAttributes: body.KeyAttributes, EntityKeyIndexStatus: "Active" }]);
      return { id: id("key") };
    }
    if (method === "POST") {
      const select = /\$select=([^&]+)/.exec(p)?.[1];
      return { id: id(resource), ...(select ? Object.fromEntries(select.split(",").map((c) => [c, id(c)])) : {}) };
    }
    return { id: null };
  }
  return {
    url,
    api: `${url}/api/data/v9.2`,
    dry: true,
    counts,
    async request(method, p, { body } = {}) {
      const verb = String(method).toUpperCase();
      counts[verb === "GET" ? "reads" : "writes"]++;
      if (verb !== "GET" || verbose) log(`        ${verb.padEnd(6)} ${p}${body === undefined ? "" : `  ${describeBody(body)}`}`);
      return answer(verb, p, body);
    },
    get(p, headers) {
      return this.request("GET", p, { headers });
    },
    post(p, body, headers) {
      return this.request("POST", p, { body, headers });
    },
    patch(p, body, headers) {
      return this.request("PATCH", p, { body, headers });
    },
    delete(p) {
      return this.request("DELETE", p);
    },
    async list(p, headers) {
      return (await this.get(p, headers)).value ?? [];
    },
  };
}

// ---------- views and forms for the stand-ins that have no standard counterpart in scripts/qnbn-d365.js ----------
const fetchXml = (entity, attrs, filter, order) => `<fetch version="1.0" mapping="logical"><entity name="${entity}">${attrs.map((a) => `<attribute name="${a}" />`).join("")}${order ? `<order attribute="${order[0]}" descending="${order[1]}" />` : ""}<filter type="and">${filter}</filter></entity></fetch>`;
const DV_VIEWS = [
  { name: "QNBN · Fibre pipeline", entity: OPPORTUNITY.logical, primary: `${OPPORTUNITY.logical}id`, description: "Open opportunities with QNBN's clients, the highest value first", fetchxml: fetchXml(OPPORTUNITY.logical, ["qnbn_name", "qnbn_account", "qnbn_opportunitynumber", "qnbn_productcode", "qnbn_salesstage", "qnbn_estimatedvalue", "qnbn_closeprobability", "qnbn_estimatedclosedate"], `<condition attribute="statecode" operator="eq" value="0" />`, ["qnbn_estimatedvalue", "true"]), columns: [["qnbn_name", 300], ["qnbn_account", 200], ["qnbn_productcode", 90], ["qnbn_salesstage", 110], ["qnbn_estimatedvalue", 130], ["qnbn_closeprobability", 90], ["qnbn_estimatedclosedate", 120]] },
  { name: "QNBN · All opportunities", entity: OPPORTUNITY.logical, primary: `${OPPORTUNITY.logical}id`, description: "Every opportunity, open and won, newest first", fetchxml: fetchXml(OPPORTUNITY.logical, ["qnbn_name", "qnbn_account", "qnbn_opportunitynumber", "qnbn_salesstage", "qnbn_estimatedvalue", "qnbn_actualvalue", "statecode", "createdon"], `<condition attribute="qnbn_opportunitynumber" operator="not-null" />`, ["createdon", "true"]), columns: [["qnbn_name", 300], ["qnbn_account", 200], ["qnbn_opportunitynumber", 120], ["qnbn_salesstage", 110], ["qnbn_estimatedvalue", 130], ["qnbn_actualvalue", 130], ["statecode", 90]] },
  { name: "QNBN · Price lists", entity: PRICE_LIST.logical, primary: `${PRICE_LIST.logical}id`, description: "QNBN's price lists with the dates they apply", fetchxml: fetchXml(PRICE_LIST.logical, ["qnbn_name", "qnbn_beginson", "qnbn_endson"], `<condition attribute="qnbn_name" operator="not-null" />`, ["qnbn_beginson", "true"]), columns: [["qnbn_name", 260], ["qnbn_beginson", 120], ["qnbn_endson", 120]] },
  { name: "QNBN · Price list items", entity: PRICE_ITEM.logical, primary: `${PRICE_ITEM.logical}id`, description: "Each product's price on each price list (QAR a month)", fetchxml: fetchXml(PRICE_ITEM.logical, ["qnbn_name", "qnbn_product", "qnbn_pricelist", "qnbn_amount", "qnbn_unit"], `<condition attribute="qnbn_name" operator="not-null" />`, ["qnbn_name", "false"]), columns: [["qnbn_name", 320], ["qnbn_product", 240], ["qnbn_pricelist", 200], ["qnbn_amount", 120], ["qnbn_unit", 90]] },
];
const fields = (...names) => names.map((n) => (Array.isArray(n) ? field(n[0], n[1]) : field(n)));
const section = (name, sectionLabel, items) => ({ name, label: sectionLabel, items });
const tableForm = (entity, header, columns) => ({ name: "Information", entity, header, notes: true, tabs: [{ name: "general", label: "General", columns }] });
const DV_FORMS = [
  tableForm(OPPORTUNITY.logical, ["qnbn_account", "qnbn_estimatedvalue", "qnbn_closeprobability", "qnbn_estimatedclosedate"], [
    [33, [section("opportunity", "Opportunity", fields("qnbn_name", "qnbn_opportunitynumber", "qnbn_account", "qnbn_productcode", "qnbn_salesstage", "statuscode")), section("about", "About", fields("qnbn_description"))]],
    [33, [section("forecast", "Forecast", fields("qnbn_estimatedvalue", "qnbn_closeprobability", "qnbn_estimatedclosedate", ["transactioncurrencyid", "Currency"])), section("close", "Close", fields("qnbn_actualvalue", "qnbn_actualclosedate", "qnbn_outcome"))]],
    [34, [section("notes", "", [timeline(18)])]],
  ]),
  tableForm(PRODUCT.logical, ["qnbn_productnumber", "qnbn_family", "qnbn_price", "statecode"], [
    [50, [section("product", "Product", fields("qnbn_name", "qnbn_productnumber", "qnbn_family", "qnbn_unit", "qnbn_pricelist", "qnbn_price", ["transactioncurrencyid", "Currency"], "qnbn_description"))]],
    [50, [section("prices", "", [grid("prices_grid", "Price list items", relationshipOf(["qnbn_Product", PRODUCT.logical, PRICE_ITEM.logical]), PRICE_ITEM.logical, "QNBN · Price list items", 6)])]],
  ]),
  tableForm(PRICE_LIST.logical, ["qnbn_beginson", "qnbn_endson"], [
    [40, [section("pricelist", "Price list", fields("qnbn_name", "qnbn_beginson", "qnbn_endson", "qnbn_description"))]],
    [60, [section("items", "", [grid("items_grid", "Price list items", relationshipOf(["qnbn_PriceList", PRICE_LIST.logical, PRICE_ITEM.logical]), PRICE_ITEM.logical, "QNBN · Price list items", 14)])]],
  ]),
  tableForm(PRICE_ITEM.logical, ["qnbn_product", "qnbn_amount"], [[100, [section("item", "Price list item", fields("qnbn_name", "qnbn_product", "qnbn_pricelist", "qnbn_amount", "qnbn_unit", ["transactioncurrencyid", "Currency"]))]]]),
  tableForm(ENTITLEMENT.logical, ["qnbn_account", "qnbn_startdate", "qnbn_enddate", "statecode"], [
    [50, [section("entitlement", "Entitlement", fields("qnbn_name", "qnbn_account", "qnbn_startdate", "qnbn_enddate", "qnbn_totalterms", "qnbn_remainingterms", "qnbn_isdefault"))]],
    [50, [section("about", "About", fields("qnbn_description")), section("notes", "", [timeline(12)])]],
  ]),
];

/** Every view and form the flavour writes: the standard ones moved to the stand-ins, and the stand-ins' own. */
export const dataverseViews = (views) => [...views.map(viewFor), ...DV_VIEWS];
export const dataverseForms = () => [...TABLE_FORMS.map(layoutFor), ...NEW_FORMS.map(layoutFor), ...DV_FORMS];
const NEW_FORM_NAMES = new Set(NEW_FORMS.map((f) => f.name));

// A column's type on a form, from the definitions (a dry run reads no metadata): QNBN's columns must be defined.
const KIND_TYPE = { String: "String", Memo: "Memo", Picklist: "Picklist", Boolean: "Boolean", Date: "DateTime", DateTime: "DateTime", Integer: "Integer", Decimal: "Decimal", Money: "Money" };
function standardMeta(name) {
  const type = name === "statecode" ? "State" : name === "statuscode" ? "Status" : /code$/.test(name) ? "Picklist" : name === "parentcustomerid" ? "Customer" : /id$/.test(name) ? "Lookup" : name === "description" ? "Memo" : /on$/.test(name) ? "DateTime" : /^(revenue|creditlimit)$/.test(name) ? "Money" : /^numberof/.test(name) ? "Integer" : "String";
  const format = /^emailaddress/.test(name) ? "Email" : name === "websiteurl" ? "Url" : name === "tickersymbol" ? "TickerSymbol" : null;
  return { type, format, label: null };
}
/** The columns a table's forms may place, as a dry run knows them (scripts read the environment's metadata instead). */
export function dryMeta(entity) {
  const known = new Map();
  const add = (c) => known.set(c.schema.toLowerCase(), { type: KIND_TYPE[c.kind], format: null, label: c.label });
  const t = ALL_TABLES.find((x) => x.logical === entity);
  if (t) [t.primary, ...t.columns].forEach(add);
  if (entity === "account") [...ACCOUNT_COLUMNS, ...ACCOUNT_360_COLUMNS, ...VENDOR_COLUMNS].forEach(add);
  if (entity === "contact") [...CONTACT_COLUMNS, ...CONTACT_360_COLUMNS].forEach(add);
  for (const [schema, , referencing, lbl] of ALL_LOOKUPS) if (referencing === entity) known.set(schema.toLowerCase(), { type: "Lookup", format: null, label: lbl });
  return { get: (name) => known.get(name) ?? (name.startsWith("qnbn_") ? null : standardMeta(name)) };
}

async function attributeMeta(dv, entity) {
  const all = await dv.list(`EntityDefinitions(LogicalName='${entity}')/Attributes?$select=LogicalName,AttributeType,DisplayName,IsValidForForm`);
  const strings = await dv.list(`EntityDefinitions(LogicalName='${entity}')/Attributes/Microsoft.Dynamics.CRM.StringAttributeMetadata?$select=LogicalName,FormatName`);
  const format = new Map(strings.map((s) => [s.LogicalName, s.FormatName?.Value ?? null]));
  return new Map(all.filter((a) => a.IsValidForForm !== false).map((a) => [a.LogicalName, { type: a.AttributeType, format: format.get(a.LogicalName) ?? null, label: a.DisplayName?.UserLocalizedLabel?.Label ?? null }]));
}

// ---------- the setup ----------
/**
 * One step, as scripts/qnbn-d365.js prints them ("ok" or "FAIL"; under a dry run the requests come first). `work` gives
 * a note, or { note, value } when the step's result is needed later; the value (or true) comes back, null on failure.
 */
async function step(name, work, dry = false) {
  if (dry) console.log(`  ·     ${name}`);
  try {
    const result = await work();
    const note = typeof result === "string" ? result : result?.note;
    console.log(`  ok    ${name}${note ? ` (${note})` : ""}`);
    return result && typeof result === "object" && "value" in result ? result.value : (result ?? true);
  } catch (error) {
    console.log(`  FAIL  ${name}: ${String(error.message).slice(0, 400)}`);
    return null;
  }
}

async function qarCurrency(dv) {
  if ((await dv.get("transactioncurrencies?$select=transactioncurrencyid&$filter=isocurrencycode eq 'QAR'")).value.length) return "exists";
  await dv.post("transactioncurrencies", { currencyname: "Qatari Riyal", isocurrencycode: "QAR", currencysymbol: "QAR", exchangerate: 3.64, currencyprecision: 2 });
  return "created";
}
async function qarBind(dv) {
  const row = (await dv.get("transactioncurrencies?$select=transactioncurrencyid&$filter=isocurrencycode eq 'QAR'")).value[0];
  return row ? { "transactioncurrencyid@odata.bind": `/transactioncurrencies(${row.transactioncurrencyid})` } : {};
}

/** The stand-ins' state and status labels: Resolved cases, Open and Won opportunities, Retired products, Expired entitlements. */
async function statusLabels(dv, tables = DV_TABLES.map((t) => t.logical)) {
  let changed = 0;
  for (const [entity, states, statuses] of DV_STATES.filter(([e]) => tables.includes(e))) {
    for (const [attribute, kind, wanted, action] of [["statecode", "State", states, "UpdateStateValue"], ["statuscode", "Status", statuses, "UpdateOptionValue"]]) {
      const meta = await dv.get(`EntityDefinitions(LogicalName='${entity}')/Attributes(LogicalName='${attribute}')/Microsoft.Dynamics.CRM.${kind}AttributeMetadata?$select=LogicalName&$expand=OptionSet($select=Options)`);
      const have = new Map((meta.OptionSet?.Options ?? []).map((o) => [o.Value, o.Label?.UserLocalizedLabel?.Label ?? null]));
      for (const [value, text] of wanted) {
        if (have.get(value) === text) continue;
        await dv.post(action, { EntityLogicalName: entity, AttributeLogicalName: attribute, Value: value, Label: label(text), MergeLabels: true, ...(action === "UpdateOptionValue" ? { SolutionUniqueName: SOLUTION.uniquename } : {}) });
        changed++;
      }
    }
  }
  return changed ? `${changed} labels set` : "all labelled";
}

/** The app identity's role with full rights on every QNBN table, the stand-ins among them (scripts/qnbn-d365.js's role). */
async function appRole(dv, { appClientId, roleName }) {
  if (!appClientId) return "no client ID for the app's identity: set AZURE_CLIENT_ID to the managed identity's client ID";
  const user = (await dv.get(`systemusers?$select=systemuserid&$filter=applicationid eq ${appClientId}`)).value[0];
  if (!user) return "no application user for the app in this environment yet";
  const root = (await dv.get("businessunits?$select=businessunitid&$filter=_parentbusinessunitid_value eq null")).value[0].businessunitid;
  let role = (await dv.get(`roles?$select=roleid&$filter=name eq ${odataString(roleName)} and _businessunitid_value eq ${root}`)).value[0];
  if (!role) role = { roleid: (await dv.post("roles", { name: roleName, description: "The AI Workforce app's identity", "businessunitid@odata.bind": `/businessunits(${root})` })).id };
  const names = ALL_TABLES.flatMap((t) => ["Create", "Read", "Write", "Append", "AppendTo"].map((p) => `prv${p}${t.schema}`));
  const privileges = [];
  for (let i = 0; i < names.length; i += 40) privileges.push(...(await dv.get(`privileges?$select=privilegeid,name&$filter=${names.slice(i, i + 40).map((n) => `name eq '${n}'`).join(" or ")}`)).value);
  await dv.post(`roles(${role.roleid})/Microsoft.Dynamics.CRM.AddPrivilegesRole`, { Privileges: privileges.map((p) => ({ PrivilegeId: p.privilegeid, Depth: "Global", BusinessUnitId: root })) });
  const assigned = (await dv.get(`systemusers(${user.systemuserid})/systemuserroles_association?$select=roleid&$filter=roleid eq ${role.roleid}`)).value.length > 0;
  if (!assigned) await dv.post(`systemusers(${user.systemuserid})/systemuserroles_association/$ref`, { "@odata.id": `${dv.api}/roles(${role.roleid})` });
  return `${privileges.length} privileges on the QNBN tables`;
}

const publish = (dv, entities) => dv.request("POST", "PublishXml", { body: { ParameterXml: `<importexportxml><entities>${[...new Set(entities)].map((e) => `<entity>${e}</entity>`).join("")}</entities></importexportxml>` }, timeoutMs: 600_000 });

/** A form from its layout: a table's "Information" form is rewritten, the QNBN forms created or updated. */
async function writeForm(dv, layout, ctx, inSolution) {
  const meta = await ctx.meta(layout.entity);
  const formxml = buildFormXml(layout, { meta: (name) => meta.get(name) ?? null, viewId: (name) => ctx.viewId(name) });
  const found = (await dv.get(`systemforms?$select=formid&$filter=${encodeURIComponent(`name eq ${odataString(layout.name)} and objecttypecode eq '${layout.entity}' and type eq 2`)}`)).value[0];
  const parts = layoutParts(layout);
  if (found) {
    await dv.patch(`systemforms(${found.formid})`, { formxml, ...(layout.description ? { description: layout.description } : {}) });
    return `updated: ${parts.fields.size} fields, ${parts.grids.length} grids`;
  }
  if (!NEW_FORM_NAMES.has(layout.name)) throw new Error(`${layout.entity} has no main form named ${layout.name}`);
  await dv.request("POST", "systemforms", { body: { name: layout.name, description: layout.description, objecttypecode: layout.entity, type: 2, formxml, formactivationstate: 1 }, headers: inSolution, timeoutMs: 120_000 });
  return `created: ${parts.fields.size} fields, ${parts.grids.length} grids`;
}

async function qnbnViews(dv, dry) {
  if (dry) return (name) => fakeId(`view ${name}`);
  const views = new Map((await dv.list(`savedqueries?$select=savedqueryid,name&$filter=${encodeURIComponent("startswith(name,'QNBN · ')")}`)).map((v) => [v.name, v.savedqueryid]));
  return (name) => views.get(name) ?? null;
}

async function webResource(dv, { name, display }, type, content, inSolution) {
  const found = (await dv.get(`webresourceset?$select=webresourceid&$filter=name eq ${odataString(name)}`)).value[0];
  if (found) {
    await dv.patch(`webresourceset(${found.webresourceid})`, { content, displayname: display });
    return found.webresourceid;
  }
  return (await dv.request("POST", "webresourceset?$select=webresourceid", { body: { name, displayname: display, webresourcetype: type, content }, headers: { ...inSolution, Prefer: "return=representation" } })).webresourceid;
}
const brandFile = async (file) => (await fs.readFile(path.join(ROOT, file))).toString("base64");
const HEADER_HTML = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>QNBN Network Operations</title><style>body{margin:0;padding:12px 18px;display:flex;align-items:center;gap:18px;font-family:"Segoe UI",system-ui,sans-serif;background:#fff;color:#1b2a41}img{height:46px}h1{margin:0;font-size:19px;font-weight:600}p{margin:3px 0 0;font-size:12.5px;color:#5b6573}</style></head><body><img src="../brand/qnbn-wordmark.png" alt="QNBN"><div><h1>QNBN Network Operations</h1><p>Clients, fibre services, orders, cases and field inventory, kept in step with QNBN's network by the AI Workforce</p></div></body></html>`;

/** The dashboard the app opens on: what needs attention in assurance, delivery and the commercial side. */
function dashboardXml(viewId, headerId) {
  const labels = (text) => `<labels><label description="${String(text).replace(/&/g, "&amp;").replace(/"/g, "&quot;")}" languagecode="1033" /></labels>`;
  const cell = (title, entity, view, rows = 12) => {
    const id = viewId(view);
    if (!id) throw new Error(`no view "${view}" for the dashboard`);
    return `<cell id="${guid(`dashboard:${title}`)}" showlabel="true" colspan="1" rowspan="${rows}">${labels(title)}<control id="qnbn_${fakeId(title).slice(0, 8)}" classid="{E7A81278-8635-4d9e-8D4D-59480B391C5B}"><parameters><ViewId>{${id}}</ViewId><IsUserView>false</IsUserView><RelationshipName /><TargetEntityType>${entity}</TargetEntityType><AutoExpand>Fixed</AutoExpand><EnableQuickFind>false</EnableQuickFind><EnableViewPicker>false</EnableViewPicker><EnableJumpBar>false</EnableJumpBar><ChartGridMode>Grid</ChartGridMode><RecordsPerPage>8</RecordsPerPage></parameters></control></cell>`;
  };
  const block = (name, title, cells, rows = 12) => `<section name="qnbn_${name}" showlabel="false" showbar="false" columns="${"1".repeat(cells.length)}" id="${guid(`dashboard:section:${name}`)}">${labels(title)}<rows><row>${cells.join("")}</row>${"<row />".repeat(rows - 1)}</rows></section>`;
  const header = headerId ? block("header", "QNBN", [`<cell id="${guid("dashboard:header")}" showlabel="false" colspan="1" rowspan="3">${labels("QNBN Network Operations")}<control id="WebResource_qnbn_header" classid="{9FDF5F91-88B1-47f4-AD53-C11EFC01A01D}"><parameters><Url>${BRAND.header.name}</Url><PassParameters>false</PassParameters><Security>false</Security><Scrolling>no</Scrolling><Border>false</Border><WebResourceId>{${headerId}}</WebResourceId><ShowOnMobileClient>false</ShowOnMobileClient></parameters></control></cell>`], 3) : "";
  const sections = [
    header,
    block("assurance", "Service assurance", [cell("Open trouble tickets", CASE.logical, "QNBN · Open trouble tickets"), cell("Major incidents", CASE.logical, "QNBN · Major incidents"), cell("Open complaints", CASE.logical, "QNBN · Open complaints")]),
    block("delivery", "Service delivery", [cell("Open service orders", ORDER.logical, "QNBN · Open service orders"), cell("Upcoming planned works", WORKS.logical, "QNBN · Upcoming planned works"), cell("Spare parts below minimum", PART.logical, "QNBN · Parts below minimum")]),
    block("commercial", "Commercial", [cell("Overdue invoices", INVOICE.logical, "QNBN · Overdue invoices"), cell("Renewals due in six months", AGREEMENT.logical, "QNBN · Renewals due in 6 months"), cell("Fibre pipeline", OPPORTUNITY.logical, "QNBN · Fibre pipeline")]),
  ];
  return `<form><tabs><tab name="qnbn_dashboard" verticallayout="true" showlabel="false" id="${guid("dashboard:tab")}">${labels(DASHBOARD)}<columns><column width="100%"><sections>${sections.join("")}</sections></column></columns></tab></tabs></form>`;
}

async function dashboard(dv, viewId, headerId, inSolution) {
  const formxml = dashboardXml(viewId, headerId);
  const found = (await dv.get(`systemforms?$select=formid&$filter=${encodeURIComponent(`type eq 0 and name eq ${odataString(DASHBOARD)}`)}`)).value[0];
  const body = { name: DASHBOARD, description: "QNBN's network operations at a glance: open trouble tickets, major incidents, complaints, orders, planned works, spare parts, overdue invoices, renewals and the pipeline", formxml };
  if (found) {
    await dv.patch(`systemforms(${found.formid})`, body);
    return found.formid;
  }
  return (await dv.request("POST", "systemforms?$select=formid", { body: { ...body, type: 0 }, headers: { ...inSolution, Prefer: "return=representation" } })).formid;
}
/** The app's site map: clients, services, assurance, commercial, vendors and field inventory, as in Dynamics 365. */
function sitemapXml({ vendorView, dashboardId }) {
  const sub = (id, attrs, title) => `<SubArea Id="qnbn_${id}" ${attrs} Title="${title}" />`;
  const entity = (id, logical, title) => sub(id, `Entity="${logical}"`, title);
  const group = (id, title, subs) => `<Group Id="qnbn_${id}" Title="${title}">${subs.join("")}</Group>`;
  const vendors = vendorView ? sub("vendors", `Url="/main.aspx?pagetype=entitylist&amp;etn=account&amp;viewid=${vendorView}"`, "Vendors &amp; partners") : entity("vendors", "account", "Vendors &amp; partners");
  return `<SiteMap IntroducedVersion="7.0.0.0"><Area Id="qnbn_area" Title="Network operations" ShowGroups="true">${[
    dashboardId ? group("overview", "Overview", [sub("dashboard", `Url="/main.aspx?pagetype=dashboard&amp;id=${dashboardId}" Icon="/_imgs/area/16_dashboards.png"`, "Network operations dashboard")]) : "",
    group("clients", "Clients", [entity("accounts", "account", "Clients"), entity("contacts", "contact", "People"), entity("activities", "activitypointer", "Activities"), entity("entitlements", ENTITLEMENT.logical, "Support entitlements")]),
    group("services", "Services", [entity("fibre", FIBRE.logical, "Fibre services"), entity("orders", ORDER.logical, "Service orders")]),
    group("assurance", "Assurance", [entity("cases", CASE.logical, "Trouble tickets and complaints"), entity("works", WORKS.logical, "Planned works"), entity("access", ACCESS.logical, "Central office access"), entity("claims", CLAIM.logical, "Damage claims")]),
    group("commercial", "Commercial", [entity("invoices", INVOICE.logical, "Invoices"), entity("agreements", AGREEMENT.logical, "Framework agreements"), entity("reviews", REVIEW.logical, "Service reviews"), entity("pipeline", OPPORTUNITY.logical, "Fibre pipeline"), entity("products", PRODUCT.logical, "Product catalogue"), entity("pricelists", PRICE_LIST.logical, "Price lists")]),
    group("vendormgmt", "Vendors &amp; partners", [vendors, entity("workorders", WORK_ORDER.logical, "Vendor work orders")]),
    group("inventory", "Field inventory", [entity("spareparts", PART.logical, "Spare parts"), entity("stocklevels", STOCK.logical, "Stock by store"), entity("stockmovements", MOVE.logical, "Stock movements"), entity("partsstores", STORE.logical, "Parts stores")]),
  ].join("")}</Area></SiteMap>`;
}

/** A published app module or site map's ID, else an unpublished one's (Dataverse cannot update an unpublished one). */
async function findComponent(dv, set, idField, filter) {
  const published = (await dv.get(`${set}?$select=${idField}&$filter=${filter}`)).value[0]?.[idField];
  if (published) return { id: published, published: true };
  const draft = (await dv.get(`${set}/Microsoft.Dynamics.CRM.RetrieveUnpublishedMultiple()?$select=${idField}&$filter=${filter}`).catch(() => null))?.value?.[0]?.[idField];
  return draft ? { id: draft, published: false } : null;
}

/** The QNBN Network Operations app: its site map, tables, QNBN views, forms and dashboard, shared with the app identity's role. */
async function app(dv, { iconId, dashboardId, roleName, inSolution }) {
  const vendorView = (await dv.get(`savedqueries?$select=savedqueryid&$filter=${encodeURIComponent("name eq 'QNBN · Vendors and partners' and returnedtypecode eq 'account'")}`)).value[0]?.savedqueryid;
  const sitemapxml = sitemapXml({ vendorView, dashboardId });
  const existing = await findComponent(dv, "appmodules", "appmoduleid", `uniquename eq '${APP.unique}'`);
  const appId = existing?.id ?? (await dv.request("POST", "appmodules", { body: { name: APP.name, uniquename: APP.unique, description: APP.description, webresourceid: iconId ?? DEFAULT_ICON, clienttype: 4, formfactor: 1, navigationtype: 0 }, headers: inSolution })).id;
  if (existing?.published) await dv.patch(`appmodules(${appId})`, { description: APP.description, webresourceid: iconId ?? DEFAULT_ICON });
  const map = await findComponent(dv, "sitemaps", "sitemapid", `sitemapnameunique eq '${APP.unique}'`);
  const sitemapId = map?.id ?? (await dv.request("POST", "sitemaps", { body: { sitemapname: APP.name, sitemapnameunique: APP.unique, isappaware: true, sitemapxml }, headers: inSolution })).id;
  if (map?.published) await dv.patch(`sitemaps(${sitemapId})`, { sitemapxml });
  // AddAppComponents takes a table as one of its own rows keyed by its metadata ID (as scripts/qnbn-d365.js does).
  const tableRef = async (logical) => {
    const m = await dv.get(`EntityDefinitions(LogicalName='${logical}')?$select=MetadataId,PrimaryIdAttribute`);
    return { "@odata.type": `Microsoft.Dynamics.CRM.${logical}`, [m.PrimaryIdAttribute]: m.MetadataId };
  };
  const components = [{ "@odata.type": "Microsoft.Dynamics.CRM.sitemap", sitemapid: sitemapId }];
  for (const logical of ["account", "contact", ...ALL_TABLES.map((t) => t.logical), "phonecall", "appointment", "task", "email"]) components.push(await tableRef(logical));
  for (const v of await dv.list(`savedqueries?$select=savedqueryid&$filter=${encodeURIComponent("startswith(name,'QNBN · ')")}`)) components.push({ "@odata.type": "Microsoft.Dynamics.CRM.savedquery", savedqueryid: v.savedqueryid });
  for (const f of NEW_FORMS.map(layoutFor)) {
    const form = (await dv.get(`systemforms?$select=formid&$filter=${encodeURIComponent(`name eq ${odataString(f.name)} and objecttypecode eq '${f.entity}' and type eq 2`)}`)).value[0];
    if (form) components.push({ "@odata.type": "Microsoft.Dynamics.CRM.systemform", formid: form.formid });
  }
  if (dashboardId) components.push({ "@odata.type": "Microsoft.Dynamics.CRM.systemform", formid: dashboardId });
  // One at a time: a batch with a component the app already has is refused as a whole.
  for (const component of components) {
    await dv.post("AddAppComponents", { AppId: appId, Components: [component] }).catch((error) => {
      if (!/already|duplicate|exists/i.test(error.message)) throw error;
    });
  }
  await dv.post("PublishXml", { ParameterXml: `<importexportxml><appmodules><appmodule>${appId}</appmodule></appmodules><sitemaps><sitemap>${sitemapId}</sitemap></sitemaps>${dashboardId ? `<dashboards><dashboard>${dashboardId}</dashboard></dashboards>` : ""}</importexportxml>` });
  const root = (await dv.get("businessunits?$select=businessunitid&$filter=_parentbusinessunitid_value eq null")).value[0].businessunitid;
  const role = (await dv.get(`roles?$select=roleid&$filter=name eq ${odataString(roleName)} and _businessunitid_value eq ${root}`)).value[0];
  const shared = role && (await dv.get(`appmodules(${appId})/appmoduleroles_association?$select=roleid&$filter=roleid eq ${role.roleid}`)).value.length > 0;
  if (role && !shared) await dv.post(`appmodules(${appId})/appmoduleroles_association/$ref`, { "@odata.id": `${dv.api}/roles(${role.roleid})` });
  return `app ${appId}, ${components.length} components${dashboardId ? ", opens on the dashboard" : ""}${role ? ", shared with the app identity's role" : ""}`;
}

/** QNBN's products and price list on the stand-ins, each upserted on its alternate key (QAR). */
async function catalogue(dv, setOf) {
  const currency = await qarBind(dv);
  await dv.patch(`${setOf(PRICE_LIST.logical)}(qnbn_name=${odataString(CATALOGUE.priceList)})`, priceListBody(CATALOGUE));
  const products = catalogueProducts();
  for (const p of products) {
    await dv.patch(`${setOf(PRODUCT.logical)}(qnbn_productnumber=${odataString(p.productnumber)})`, productBody(p, CATALOGUE, { currency, setOf }));
    await dv.patch(`${setOf(PRICE_ITEM.logical)}(qnbn_name=${odataString(priceItemName(p.productnumber, CATALOGUE.priceList))})`, priceItemBody(p, CATALOGUE, { currency, setOf }));
  }
  return `${products.length} products priced on ${CATALOGUE.priceList}`;
}

// ---------- the seed under a dry run: one request of each kind, as the stand-ins receive it ----------
/** One record of each kind (scripts/qnbn-d365.js seed() and server/qnbn-dynamics.js write the same), as the stand-ins take it. */
export function sampleRequests(now = Date.now()) {
  const raw = buildQnbnRecords({ net: NETWORK, route: networkRoute, along: networkAlong, anchor: QNBN_ANCHOR });
  const ticket = raw.tickets.find((t) => t.incident) ?? raw.tickets[0];
  const incident = raw.incidents.find((i) => i.id === ticket.incident) ?? raw.incidents[0];
  const complaint = raw.complaints[0];
  const dispute = raw.disputes[0];
  const opportunity = raw.opportunities[0];
  const client = CLIENTS.find((c) => accountFigures(c, raw, now, { siteName: (id) => id }).msfa?.termStartAt) ?? CLIENTS[0];
  const figures = accountFigures(client, raw, now, { siteName: (id) => id });
  const list = [
    ["trouble ticket", "POST", "incidents", { ...caseBody(ticket), "parentcaseid@odata.bind": caseRef(incident.id) }],
    ["major incident (the parent case)", "POST", "incidents", incidentCaseBody(incident)],
    ["complaint", "POST", "incidents", complaintCaseBody(complaint, now)],
    ["billing dispute", "POST", "incidents", disputeCaseBody(dispute, now)],
    ["a case brought up to date", "PATCH", caseRef(ticket.id).slice(1), { qnbn_restoredon: new Date(now).toISOString(), qnbn_frthours: 4.5, qnbn_breach: false }],
    ["a case resolved", "POST", "CloseIncident", { Status: 5, IncidentResolution: { subject: resolutionSubject("complaint", complaint), actualend: new Date(now).toISOString(), "incidentid@odata.bind": caseRef(complaint.id) } }],
    ["a complaint reopened", "PATCH", caseRef(complaint.id).slice(1), { statecode: 0, statuscode: 1 }],
    ["opportunity", "POST", "opportunities?$select=opportunityid", { name: opportunity.title, "customerid_account@odata.bind": accountRef(opportunity.client), qnbn_opportunitynumber: opportunity.id, qnbn_productcode: opportunity.product, isrevenuesystemcalculated: false, estimatedvalue: opportunity.value, closeprobability: Math.round(opportunity.probability * 100), estimatedclosedate: new Date(opportunity.closeAt).toISOString().slice(0, 10), stepname: opportunity.stage }],
    ["opportunity won", "POST", "WinOpportunity", { Status: 3, OpportunityClose: { subject: "Won: order placed", actualrevenue: opportunity.value, actualend: new Date(now).toISOString().slice(0, 10), "opportunityid@odata.bind": `/opportunities(${fakeId(opportunity.id)})` } }],
    ["support entitlement", "POST", "entitlements?$select=entitlementid", entitlementBody(client, figures)],
    ["support entitlement activated", "PATCH", `entitlements(${fakeId("entitlement")})`, { statecode: 1, statuscode: 1 }],
    ["client account's price list", "PATCH", accountRef(client.id).slice(1), { "defaultpricelevelid@odata.bind": `/pricelevels(${fakeId("price list")})` }],
    ["the price lists read back", "GET", `pricelevels?$select=pricelevelid&$filter=${encodeURIComponent(`name eq ${odataString(CATALOGUE.priceList)}`)}`, undefined],
  ];
  return list.map(([what, method, p, body]) => ({ what, standard: { method, path: p, body }, dataverse: translateRequest(method, p, body) }));
}

function printSamples() {
  console.log("Seed (dry run): one record of each kind, as QNBN's own tables take it");
  for (const s of sampleRequests()) {
    console.log(`  ${s.what}: ${s.standard.method} ${s.standard.path.split("?")[0]} → ${s.dataverse.method} ${s.dataverse.path}`);
    if (s.dataverse.body !== undefined) console.log(`        ${JSON.stringify(s.dataverse.body).slice(0, 700)}`);
  }
}

// ---------- the flavour ----------
/**
 * Decides the flavour for scripts/qnbn-d365.js: null when the environment has the Dynamics 365 apps (the script goes on
 * as before), else { connect, setup }: connect(url) is the client its seed writes through, setup() builds the schema
 * and the app. `helpers` are the script's own schema steps (ensureTable, ensureColumns ...), shared by both flavours.
 */
export async function dataverseFlavour({ argv, serviceUrl, salesUrl, appClientId, roleName, views, helpers }) {
  const flag = (name) => argv.includes(`--${name}`);
  const dry = flag("dry");
  const verbose = flag("verbose");
  if (!flag("dataverse")) {
    let found = null;
    try {
      found = await detectFlavour(new Dataverse(serviceUrl));
    } catch (error) {
      console.log(`Could not tell whether ${serviceUrl} has the Dynamics 365 apps (${String(error.message).slice(0, 200)}): going on as Dynamics 365. Pass --dataverse for an environment without them.`);
      return null;
    }
    if (found !== DV) return null;
    console.log(`${serviceUrl} has no Dynamics 365 apps (no case table): QNBN's own tables stand in for cases, opportunities, products and entitlements.`);
  }
  // Without --sales (or D365_SALES_URL) the pipeline lives in the same environment.
  const sales = argv.includes("--sales") || config.dynamics.sales ? salesUrl : serviceUrl;
  const same = norm(sales) === norm(serviceUrl);
  let salesFlavour = DV;
  if (!same && !dry && !flag("dataverse")) salesFlavour = (await detectFlavour(new Dataverse(sales)).catch(() => DV)) ?? DV;
  const clients = new Map();
  const client = (url) => {
    if (!clients.has(norm(url))) clients.set(norm(url), dry ? dryClient(url, { verbose }) : new Dataverse(url));
    return clients.get(norm(url));
  };
  const flavourAt = (url) => (norm(url) === norm(serviceUrl) ? DV : salesFlavour);
  const inSolution = helpers.inSolution;
  const run = (name, work) => step(name, work, dry);

  async function serviceSchema(dv) {
    console.log(`Customer Service (Dataverse only): ${serviceUrl}`);
    await run("Qatari riyal (QAR)", () => qarCurrency(dv));
    await run("publisher and solution", () => helpers.ensureSolution(dv));
    for (const t of ALL_TABLES) {
      await run(`table ${t.logical}`, () => helpers.ensureTable(dv, t));
      await run(`${t.logical} columns`, () => helpers.ensureColumns(dv, t.logical, t.columns));
    }
    if (!dry) await run("stand-in table names", async () => Object.values(rememberSetsOf(serviceUrl, await standInSets(dv))).join(", "));
    await run("account columns", () => helpers.ensureColumns(dv, "account", [...ACCOUNT_COLUMNS, ...ACCOUNT_360_COLUMNS, ...VENDOR_COLUMNS]));
    await run("contact columns", () => helpers.ensureColumns(dv, "contact", [...CONTACT_COLUMNS, ...CONTACT_360_COLUMNS]));
    await run("account industries", () => helpers.ensureIndustries(dv));
    for (const lookup of ALL_LOOKUPS) await run(`lookup ${lookup[2]}.${lookup[0].toLowerCase()} → ${lookup[1]}`, () => helpers.ensureLookup(dv, lookup));
    for (const key of ALL_KEYS) await run(`key ${key[0]}.${key[1]}`, () => helpers.ensureKey(dv, key));
    await run("Resolved and Won statuses", () => statusLabels(dv));
    await run("app identity's rights", () => appRole(dv, { appClientId, roleName }));
    await run("publish", async () => void (await publish(dv, ["account", "contact", ...ALL_TABLES.map((t) => t.logical)])));
    for (const view of dataverseViews(views)) await run(`view ${view.name}`, () => helpers.ensureView(dv, view));
    const ctx = { meta: dry ? async (entity) => dryMeta(entity) : memo((entity) => attributeMeta(dv, entity)), viewId: await qnbnViews(dv, dry) };
    const forms = dataverseForms();
    for (const layout of forms) await run(`form ${layout.entity} · ${layout.name}`, () => writeForm(dv, layout, ctx, inSolution));
    await run("publish forms", async () => void (await publish(dv, forms.map((l) => l.entity))));
    await run("retired account columns", () => helpers.retireColumns(dv));
  }

  async function appPart(dv) {
    const icon = await run("QNBN logo (the app's icon)", async () => ({ note: BRAND.icon.name, value: await webResource(dv, BRAND.icon, 5, await brandFile(BRAND.icon.file), inSolution) }));
    const wordmark = await run("QNBN wordmark", async () => ({ note: BRAND.wordmark.name, value: await webResource(dv, BRAND.wordmark, 5, await brandFile(BRAND.wordmark.file), inSolution) }));
    const header = await run("dashboard header", async () => ({ note: BRAND.header.name, value: await webResource(dv, BRAND.header, 1, Buffer.from(HEADER_HTML).toString("base64"), inSolution) }));
    const ids = [icon, wordmark, header].filter(isId);
    if (ids.length) await run("publish the logo", async () => void (await dv.post("PublishXml", { ParameterXml: `<importexportxml><webresources>${ids.map((id) => `<webresource>{${id}}</webresource>`).join("")}</webresources></importexportxml>` })));
    const dashboardId = await run(`dashboard ${DASHBOARD}`, async () => ({ note: "tickets, incidents, complaints, orders, works, spares, invoices, renewals, pipeline", value: await dashboard(dv, await qnbnViews(dv, dry), isId(header) && isId(wordmark) ? header : null, inSolution) }));
    await run(APP.name, () => app(dv, { iconId: isId(icon) ? icon : null, dashboardId: isId(dashboardId) ? dashboardId : null, roleName, inSolution }));
  }

  async function salesSchema(dv, flavour) {
    console.log(`Sales (${flavour === DV ? "Dataverse only" : "Dynamics 365"}): ${sales}`);
    await run("Qatari riyal (QAR)", () => qarCurrency(dv));
    await run("publisher and solution", () => helpers.ensureSolution(dv));
    await run("account columns", () => helpers.ensureColumns(dv, "account", [...ACCOUNT_COLUMNS, ...ACCOUNT_360_COLUMNS]));
    await run("contact columns", () => helpers.ensureColumns(dv, "contact", [...CONTACT_COLUMNS, ...CONTACT_360_COLUMNS]));
    await run("account industries", () => helpers.ensureIndustries(dv));
    await run("retired account columns", () => helpers.retireColumns(dv));
    if (flavour !== DV) {
      // Dynamics 365 Sales beside a Dataverse-only Customer Service: the standard opportunity columns and catalogue.
      await run("opportunity columns", () => helpers.ensureColumns(dv, "opportunity", OPPORTUNITY_COLUMNS));
      for (const key of [KEYS[2], KEYS[3], ["opportunity", "qnbn_opportunitynumber", "qnbn_OpportunityNumberKey", "QNBN opportunity"]]) await run(`key ${key[0]}.${key[1]}`, () => helpers.ensureKey(dv, key));
      await run("publish", async () => void (await publish(dv, ["account", "contact", "opportunity"])));
      await run("product catalogue and price list", () => helpers.ensureCatalogue(dv));
      return;
    }
    const tables = [OPPORTUNITY, PRODUCT, PRICE_LIST, PRICE_ITEM];
    const here = new Set(["account", ...tables.map((t) => t.logical)]);
    for (const t of tables) {
      await run(`table ${t.logical}`, () => helpers.ensureTable(dv, t));
      await run(`${t.logical} columns`, () => helpers.ensureColumns(dv, t.logical, t.columns));
    }
    if (!dry) await run("stand-in table names", async () => Object.values(rememberSetsOf(sales, await standInSets(dv))).join(", "));
    for (const lookup of DV_LOOKUPS.filter(([, referenced, referencing]) => here.has(referenced) && here.has(referencing))) await run(`lookup ${lookup[2]}.${lookup[0].toLowerCase()} → ${lookup[1]}`, () => helpers.ensureLookup(dv, lookup));
    for (const key of [KEYS[2], KEYS[3], ...DV_KEYS.filter(([entity]) => here.has(entity))]) await run(`key ${key[0]}.${key[1]}`, () => helpers.ensureKey(dv, key));
    await run("Won and Retired statuses", () => statusLabels(dv, [...here]));
    await run("publish", async () => void (await publish(dv, ["account", "contact", ...tables.map((t) => t.logical)])));
    for (const view of dataverseViews(views).filter((v) => here.has(v.entity) && v.entity !== "account")) await run(`view ${view.name}`, () => helpers.ensureView(dv, view));
    await run("product catalogue and price list", () => catalogue(dv, setsFor(sales)));
  }

  return {
    flavour: DV,
    salesUrl: sales,
    /** The client scripts/qnbn-d365.js seeds through: the stand-ins take what it writes for the standard tables. */
    connect(url) {
      const target = norm(url) === norm(salesUrl) ? sales : url;
      rememberFlavour(target, flavourAt(target));
      return flavoured(client(target), { flavour: flavourAt(target) });
    },
    async setup() {
      console.log(`Dataverse only: ${serviceUrl}${same ? "" : ` (Sales: ${sales})`}${dry ? " · dry run, nothing is sent" : ""}`);
      const cs = client(serviceUrl);
      if (flag("setup")) await serviceSchema(cs);
      if (flag("setup") || flag("app")) await appPart(cs);
      if (flag("setup")) await run("product catalogue and price list", () => catalogue(cs, setsFor(serviceUrl)));
      if (flag("setup") && !same) await salesSchema(client(sales), salesFlavour);
      if (dry) {
        const counts = [...clients.values()].reduce((sum, c) => ({ reads: sum.reads + c.counts.reads, writes: sum.writes + c.counts.writes }), { reads: 0, writes: 0 });
        if (flag("setup") || flag("app")) console.log(`Dry run: ${counts.writes} requests would change the environment${counts.reads ? `, after ${counts.reads} reads${verbose ? "" : " (--verbose lists them)"}` : ""}; nothing was sent.`);
        if (flag("seed")) printSamples();
      }
    },
  };
}

const memo = (load) => {
  const cache = new Map();
  return async (key) => (cache.has(key) ? cache.get(key) : cache.set(key, await load(key)).get(key));
};
function rememberSetsOf(url, sets) {
  rememberFlavour(url, DV, sets);
  return sets;
}

if (process.argv[1] && path.resolve(process.argv[1]) === import.meta.filename) {
  console.log("This is the Dataverse-only flavour of scripts/qnbn-d365.js, which runs it by itself for an environment without the Dynamics 365 apps:\n  node --env-file=.env scripts/qnbn-d365.js --setup --seed --app --service <url> [--sales <url>] [--dataverse] [--dry [--verbose]]");
  process.exitCode = 1;
}
