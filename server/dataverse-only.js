// Dataverse-only mode: the Telecommunications edition on a Dataverse environment without the Dynamics 365 apps. A
// Developer or plain Dataverse environment has accounts, contacts, activities and notes, but no cases (incident),
// opportunities, products, price lists or entitlements. The mode switches on by itself for an environment with no case
// table (looked up once per environment and kept), or with D365_FLAVOUR=dataverse, and QNBN's own tables stand in:
// QNBN Case holds every case (trouble tickets, major incidents, complaints and billing disputes) with the same qnbn_
// columns as the case customisation, beside QNBN Opportunity, QNBN Product, QNBN Price List and its items, and Support
// Entitlement. The rest of the app keeps speaking the standard tables' names: flavoured(dv) translates each request
// (table, columns, lookups, choice values, closing a case, winning an opportunity) and gives rows back under the
// standard names too, so the live sync and every reader work unchanged. With the Dynamics 365 apps it does nothing.
// Shared by server/qnbn-dynamics.js and server/designer-data.js (the sync, the readers and their links),
// server/dynamics.js (found at connect time) and scripts/qnbn-dataverse.js (the tables, views, forms and app).
import { odataString } from "./dataverse.js";
import { offline } from "./d365-health.js";
import { CASE_COLUMNS, col, FIBRE, OPPORTUNITY_COLUMNS } from "./qnbn-d365-schema.js";
import { CASE_COLUMNS_B2B } from "./qnbn-d365-commercial.js";
import { relationshipOf } from "./qnbn-d365-inventory.js";

export const FLAVOUR = { dynamics: "dynamics365", dataverse: "dataverse" };
const DV = FLAVOUR.dataverse;
const V = (i) => 736400000 + i;
const options = (list) => Object.fromEntries(list.map((item, i) => [item, { value: V(i), label: item }]));
export const DV_CHOICES = { casePriority: options(["High", "Normal", "Low"]), origin: options(["Phone", "Email", "Web"]) };
const table = (schema, display, plural, description, primary, columns, set = `${schema.toLowerCase()}s`) => ({ schema, logical: schema.toLowerCase(), set, display, plural, description, primary, columns });

// ---------- the stand-in tables ----------
export const CASE = table("qnbn_Case", "QNBN Case", "QNBN Cases", "A QNBN case where Dynamics 365 has none: a trouble ticket with its repair deadline, SLA and service credit, a major incident with one child case per client, a complaint or a billing dispute (Case kind tells them apart; a resolved case is Resolved)", col("qnbn_Title", "String", "Case title", { maxLength: 200 }), [
  col("qnbn_Description", "Memo", "Description", { maxLength: 2000 }),
  col("qnbn_CasePriority", "Picklist", "Priority", { options: DV_CHOICES.casePriority }),
  col("qnbn_Origin", "Picklist", "Origin", { options: DV_CHOICES.origin }),
  col("qnbn_Resolution", "String", "Resolution", { maxLength: 200 }),
  col("qnbn_ResolvedOn", "DateTime", "Resolved on"),
  ...CASE_COLUMNS,
  ...CASE_COLUMNS_B2B,
]);
export const OPPORTUNITY = table("qnbn_Opportunity", "QNBN Opportunity", "QNBN Opportunities", "A sale QNBN is working on with a client (the fibre pipeline) where Dynamics 365 Sales has no opportunity table: product, value, probability and expected close; a won sale is closed as Won", col("qnbn_Name", "String", "Topic", { maxLength: 300 }), [
  ...OPPORTUNITY_COLUMNS,
  col("qnbn_SalesStage", "String", "Sales stage", { maxLength: 60 }),
  col("qnbn_EstimatedValue", "Money", "Estimated revenue"),
  col("qnbn_CloseProbability", "Integer", "Probability (%)"),
  col("qnbn_EstimatedCloseDate", "Date", "Estimated close date"),
  col("qnbn_ActualValue", "Money", "Actual revenue"),
  col("qnbn_ActualCloseDate", "Date", "Closed on"),
  col("qnbn_Outcome", "String", "Outcome", { maxLength: 200 }),
  col("qnbn_Description", "Memo", "Description", { maxLength: 2000 }),
], "qnbn_opportunities");
export const PRODUCT = table("qnbn_Product", "QNBN Product", "QNBN Products", "A product in QNBN's catalogue (its published tariffs and reference-offer prices) where Dynamics 365 has no product table: the list price a month, the set-up charge and the terms", col("qnbn_Name", "String", "Name", { maxLength: 100 }), [
  col("qnbn_ProductNumber", "String", "Product ID", { maxLength: 100 }),
  col("qnbn_Family", "String", "Product family", { maxLength: 100 }),
  col("qnbn_Price", "Money", "List price"),
  col("qnbn_Unit", "String", "Unit", { maxLength: 60 }),
  col("qnbn_Description", "Memo", "Description", { maxLength: 2000 }),
]);
export const PRICE_LIST = table("qnbn_PriceList", "QNBN Price List", "QNBN Price Lists", "A price list of QNBN's products (the reference offer for a year) where Dynamics 365 has no price list table", col("qnbn_Name", "String", "Name", { maxLength: 100 }), [
  col("qnbn_BeginsOn", "Date", "Start date"),
  col("qnbn_EndsOn", "Date", "End date"),
  col("qnbn_Description", "Memo", "Description", { maxLength: 2000 }),
]);
export const PRICE_ITEM = table("qnbn_PriceListItem", "QNBN Price List Item", "QNBN Price List Items", "One product's price on a price list", col("qnbn_Name", "String", "Name", { maxLength: 200 }), [
  col("qnbn_Amount", "Money", "Amount"),
  col("qnbn_Unit", "String", "Unit", { maxLength: 60 }),
]);
export const ENTITLEMENT = table("qnbn_Entitlement", "Support Entitlement", "Support Entitlements", "A client's support entitlement for its framework agreement's current term, where Dynamics 365 Customer Service has no entitlement table", col("qnbn_Name", "String", "Name", { maxLength: 100 }), [
  col("qnbn_StartDate", "Date", "Start date"),
  col("qnbn_EndDate", "Date", "End date"),
  col("qnbn_TotalTerms", "Integer", "Total cases"),
  col("qnbn_RemainingTerms", "Integer", "Remaining cases"),
  col("qnbn_IsDefault", "Boolean", "Default entitlement"),
  col("qnbn_Description", "Memo", "Description", { maxLength: 2000 }),
]);
export const DV_TABLES = [CASE, OPPORTUNITY, PRODUCT, PRICE_LIST, PRICE_ITEM, ENTITLEMENT];
// Lookups: [schema, referenced, referencing, label] (the fibre service on a case comes from the standard LOOKUPS, moved).
export const DV_LOOKUPS = [
  ["qnbn_Account", "account", CASE.logical, "Client"],
  ["qnbn_ParentCase", CASE.logical, CASE.logical, "Major incident case"],
  ["qnbn_Account", "account", OPPORTUNITY.logical, "Potential client"],
  ["qnbn_PriceList", PRICE_LIST.logical, PRODUCT.logical, "Default price list"],
  ["qnbn_PriceList", PRICE_LIST.logical, PRICE_ITEM.logical, "Price list"],
  ["qnbn_Product", PRODUCT.logical, PRICE_ITEM.logical, "Product"],
  ["qnbn_Account", "account", ENTITLEMENT.logical, "Customer"],
  ["qnbn_PriceList", PRICE_LIST.logical, "account", "Price list"],
];
export const DV_KEYS = [
  [OPPORTUNITY.logical, "qnbn_opportunitynumber", "qnbn_OpportunityNumberKey", "QNBN opportunity"],
  [PRODUCT.logical, "qnbn_productnumber", "qnbn_ProductNumberKey", "Product ID"],
  [PRICE_LIST.logical, "qnbn_name", "qnbn_PriceListKey", "Price list"],
  [PRICE_ITEM.logical, "qnbn_name", "qnbn_PriceListItemKey", "Price list item"],
  [ENTITLEMENT.logical, "qnbn_name", "qnbn_EntitlementKey", "Entitlement"],
];
// A stand-in table's inactive status (statuscode 2) carries the standard meaning: a resolved case, a won opportunity.
export const RESOLVED = 2;
// The state and status labels the stand-in tables take: [table, [statecode, label], [statuscode, label]].
export const DV_STATES = [
  [CASE.logical, [[1, "Resolved"]], [[2, "Resolved"]]],
  [OPPORTUNITY.logical, [[0, "Open"], [1, "Won"]], [[1, "In progress"], [2, "Won"]]],
  [PRODUCT.logical, [[1, "Retired"]], [[2, "Retired"]]],
  [ENTITLEMENT.logical, [[1, "Expired"]], [[2, "Expired"]]],
];

// ---------- the table map: each standard table and what stands in for it ----------
// columns: the standard column → the stand-in's (null: none, left out); lookups: the same for the `_x_value` form;
// navigation: a lookup's navigation property → [the stand-in's, the table it points to]; values: choice values both ways.
const both = (pairs) => ({ to: Object.fromEntries(pairs), from: Object.fromEntries(pairs.map(([a, b]) => [b, a])) });
const STAND_INS = {
  incident: {
    table: CASE,
    set: "incidents",
    columns: { incidentid: "qnbn_caseid", title: "qnbn_title", description: "qnbn_description", prioritycode: "qnbn_casepriority", caseorigincode: "qnbn_origin", customerid: "qnbn_account", parentcaseid: "qnbn_parentcase", ticketnumber: null, casetypecode: null, entitlementid: null, subjectid: null, primarycontactid: null, productid: null },
    lookups: { customerid: "qnbn_account", parentcaseid: "qnbn_parentcase", entitlementid: null, subjectid: null, primarycontactid: null, productid: null },
    navigation: { customerid_account: ["qnbn_Account", "account"], parentcaseid: ["qnbn_ParentCase", "incident"], customerid_contact: null, entitlementid: null, subjectid: null, primarycontactid: null, productid: null },
    values: {
      prioritycode: both([[1, V(0)], [2, V(1)], [3, V(2)]]),
      caseorigincode: both([[1, V(0)], [2, V(1)], [3, V(2)]]),
      statecode: { to: { 2: 1 } },
      statuscode: { to: { 2: 1, 3: 1, 4: 1, 5: RESOLVED, 6: RESOLVED, 1000: RESOLVED, 2000: RESOLVED }, from: { [RESOLVED]: 5 } },
    },
  },
  opportunity: {
    table: OPPORTUNITY,
    set: "opportunities",
    columns: { opportunityid: "qnbn_opportunityid", name: "qnbn_name", description: "qnbn_description", estimatedvalue: "qnbn_estimatedvalue", actualvalue: "qnbn_actualvalue", closeprobability: "qnbn_closeprobability", estimatedclosedate: "qnbn_estimatedclosedate", actualclosedate: "qnbn_actualclosedate", stepname: "qnbn_salesstage", customerid: "qnbn_account", parentaccountid: "qnbn_account", isrevenuesystemcalculated: null, pricelevelid: null, parentcontactid: null },
    lookups: { customerid: "qnbn_account", parentaccountid: "qnbn_account", pricelevelid: null, parentcontactid: null },
    navigation: { customerid_account: ["qnbn_Account", "account"], parentaccountid: ["qnbn_Account", "account"], customerid_contact: null, parentcontactid: null, pricelevelid: null },
    values: { statecode: { to: { 2: 1 } }, statuscode: { to: { 2: 1, 3: RESOLVED, 4: RESOLVED, 5: RESOLVED }, from: { [RESOLVED]: 3 } } },
  },
  product: {
    table: PRODUCT,
    set: "products",
    columns: { productid: "qnbn_productid", name: "qnbn_name", productnumber: "qnbn_productnumber", description: "qnbn_description", price: "qnbn_price", pricelevelid: "qnbn_pricelist", defaultuomid: "qnbn_unit", producttypecode: null, quantitydecimal: null, defaultuomscheduleid: null, productstructure: null },
    lookups: { pricelevelid: "qnbn_pricelist", defaultuomid: null, defaultuomscheduleid: null },
    navigation: { pricelevelid: ["qnbn_PriceList", "pricelevel"], defaultuomid: null, defaultuomscheduleid: null },
    values: { statecode: { to: { 2: 0, 3: 0 } }, statuscode: { to: { 0: 1, 3: 1 } } },
  },
  pricelevel: {
    table: PRICE_LIST,
    set: "pricelevels",
    columns: { pricelevelid: "qnbn_pricelistid", name: "qnbn_name", description: "qnbn_description", begindate: "qnbn_beginson", enddate: "qnbn_endson", transactioncurrencyid: null },
    lookups: { transactioncurrencyid: null },
    navigation: { transactioncurrencyid: null },
  },
  productpricelevel: {
    table: PRICE_ITEM,
    set: "productpricelevels",
    columns: { productpricelevelid: "qnbn_pricelistitemid", amount: "qnbn_amount", productid: "qnbn_product", pricelevelid: "qnbn_pricelist", uomid: null, uomscheduleid: null, pricingmethodcode: null, quantitysellingcode: null },
    lookups: { productid: "qnbn_product", pricelevelid: "qnbn_pricelist", uomid: null, uomscheduleid: null },
    navigation: { productid: ["qnbn_Product", "product"], pricelevelid: ["qnbn_PriceList", "pricelevel"], uomid: null, uomscheduleid: null },
  },
  entitlement: {
    table: ENTITLEMENT,
    set: "entitlements",
    columns: { entitlementid: "qnbn_entitlementid", name: "qnbn_name", description: "qnbn_description", startdate: "qnbn_startdate", enddate: "qnbn_enddate", totalterms: "qnbn_totalterms", remainingterms: "qnbn_remainingterms", isdefault: "qnbn_isdefault", customerid: "qnbn_account", allocationtypecode: null, decreaseremainingon: null, restrictcasecreation: null, entitlementtemplateid: null, slaid: null },
    lookups: { customerid: "qnbn_account", entitlementtemplateid: null, slaid: null },
    navigation: { customerid_account: ["qnbn_Account", "account"], customerid_contact: null, entitlementtemplateid: null, slaid: null },
    // Dynamics 365 makes an entitlement a draft (0) and activates it (1); a stand-in row is active (0) from the start.
    values: { statecode: { to: { 0: 0, 1: 0, 2: 1 }, from: { 0: 1, 1: 2 } }, statuscode: { to: { 0: 1, 2: RESOLVED } } },
    // A new entitlement has all its cases left (Dynamics 365 works that out itself).
    created: (body) => (body.qnbn_totalterms != null && body.qnbn_remainingterms === undefined ? { ...body, qnbn_remainingterms: body.qnbn_totalterms } : body),
  },
  // Accounts stay standard; only their price list points at the stand-in.
  account: {
    table: null,
    set: "accounts",
    columns: { defaultpricelevelid: "qnbn_pricelist" },
    lookups: { defaultpricelevelid: "qnbn_pricelist" },
    navigation: { defaultpricelevelid: ["qnbn_PriceList", "pricelevel"] },
  },
};
const STANDARD_SETS = Object.fromEntries(Object.entries(STAND_INS).map(([logical, s]) => [s.set, logical]));
const KINDS = { case: "incident", opportunity: "opportunity", product: "product", pricelist: "pricelevel", pricelistitem: "productpricelevel", entitlement: "entitlement" };
const DEFAULT_SETS = Object.fromEntries(DV_TABLES.map((t) => [t.logical, t.set]));
// The relationships the forms' grids follow, standard → stand-in (scripts/qnbn-d365.js names a lookup's relationship).
const RELATIONSHIPS = {
  incident_customer_accounts: relationshipOf(["qnbn_Account", "account", CASE.logical]),
  incident_parent_incident: relationshipOf(["qnbn_ParentCase", CASE.logical, CASE.logical]),
  account_entitlement_Customer: relationshipOf(["qnbn_Account", "account", ENTITLEMENT.logical]),
  opportunity_customer_accounts: relationshipOf(["qnbn_Account", "account", OPPORTUNITY.logical]),
  [relationshipOf(["qnbn_FibreService", FIBRE.logical, "incident"])]: relationshipOf(["qnbn_FibreService", FIBRE.logical, CASE.logical]),
};

/** The table standing in for a standard one in a flavour (incident → qnbn_case in Dataverse-only mode). */
export const entityFor = (logical, flavour = DV) => (flavour === DV ? (STAND_INS[logical]?.table?.logical ?? logical) : logical);

/** A kind of record's table in a flavour: { logical, set, id }. Kinds: case, opportunity, product, pricelist, pricelistitem, entitlement (or a table's logical name). */
export function tableFor(kind, flavour = FLAVOUR.dynamics, url = null) {
  const logical = KINDS[kind] ?? kind;
  const s = STAND_INS[logical];
  if (flavour !== DV || !s?.table) return { logical, set: s?.set ?? `${logical}s`, id: `${logical}id` };
  return { logical: s.table.logical, set: setsFor(url)(s.table.logical), id: `${s.table.logical}id` };
}

// ---------- requests: OData paths, bodies and rows ----------
/** OData text as [part, quoted]: single-quoted literals ('O''Brien') are never translated. */
function segments(text) {
  const out = [];
  let i = 0;
  while (i < text.length) {
    const q = text.indexOf("'", i);
    if (q < 0) {
      out.push([text.slice(i), false]);
      break;
    }
    if (q > i) out.push([text.slice(i, q), false]);
    let j = q + 1;
    while (j < text.length && !(text[j] === "'" && text[j + 1] !== "'")) j += text[j] === "'" ? 2 : 1;
    out.push([text.slice(q, j + 1), true]);
    i = j + 1;
  }
  return out;
}

/** A standard column's name in the stand-in (`_x_value` lookups too); null when it has none. */
function renameColumn(name, s) {
  const lookup = /^_(\w+)_value$/.exec(name);
  if (lookup) {
    if (s.lookups && Object.hasOwn(s.lookups, lookup[1])) return s.lookups[lookup[1]] ? `_${s.lookups[lookup[1]]}_value` : null;
    return name;
  }
  return Object.hasOwn(s.columns, name) ? s.columns[name] : name;
}

function renameToken(name, s) {
  if (s.navigation && Object.hasOwn(s.navigation, name)) return s.navigation[name]?.[0] ?? name;
  return renameColumn(name, s) ?? name;
}

/** A $filter, $orderby or $apply expression: choice values first (written against the standard names), then the names. */
function translateExpression(text, s) {
  const code = (part) =>
    part
      .replace(/(?<![\w./-])([A-Za-z_]\w*)(\s+(?:eq|ne|gt|ge|lt|le)\s+)(-?\d+)(?![\w.])/g, (all, name, op, value) => {
        const to = s.values?.[name]?.to;
        return to && Object.hasOwn(to, value) ? `${name}${op}${to[value]}` : all;
      })
      .replace(/(?<![\w-])[A-Za-z_]\w*/g, (name, at, whole) => {
        // After a navigation property (customerid_account/qnbn_clientid) the name is the related table's.
        if (whole[at - 1] === "/") {
          const nav = s.navigation?.[/([A-Za-z_]\w*)\/$/.exec(whole.slice(0, at))?.[1]];
          return nav && STAND_INS[nav[1]] ? renameToken(name, STAND_INS[nav[1]]) : name;
        }
        return renameToken(name, s);
      });
  return segments(text).map(([part, quoted]) => (quoted ? part : code(part))).join("");
}

const translateSelect = (text, s) => [...new Set(text.split(",").map((name) => renameColumn(name.trim(), s)).filter(Boolean))].join(",");

/** Splits at a separator outside parentheses and quotes. */
function splitTop(text, separator) {
  const out = [];
  let depth = 0;
  let quoted = false;
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === "'") quoted = !quoted;
    else if (!quoted && c === "(") depth++;
    else if (!quoted && c === ")") depth--;
    else if (!quoted && depth === 0 && c === separator) {
      out.push(text.slice(start, i));
      start = i + 1;
    }
  }
  out.push(text.slice(start));
  return out;
}

/** $expand: each navigation property renamed, and its options in terms of the table it points to. */
function translateExpand(text, s) {
  return splitTop(text, ",")
    .map((item) => {
      const m = /^\s*([A-Za-z_]\w*)(?:\((.*)\))?\s*$/s.exec(item);
      if (!m) return item;
      const nav = s.navigation && Object.hasOwn(s.navigation, m[1]) ? s.navigation[m[1]] : undefined;
      if (nav === null) return null;
      const target = nav ? STAND_INS[nav[1]] : null;
      const options = m[2] == null ? "" : `(${target ? splitTop(m[2], ";").map((o) => translateOption(o, target)).join(";") : m[2]})`;
      return `${nav ? nav[0] : m[1]}${options}`;
    })
    .filter(Boolean)
    .join(",");
}

function translateOption(option, s) {
  const eq = option.indexOf("=");
  if (eq < 0) return option;
  const name = option.slice(0, eq).trim();
  const value = option.slice(eq + 1);
  if (name === "$select") return `${name}=${translateSelect(value, s)}`;
  if (name === "$expand") return `${name}=${translateExpand(value, s)}`;
  if (["$filter", "$orderby", "$apply"].includes(name)) return `${name}=${translateExpression(value, s)}`;
  return option;
}

/** A query string: encoded values (encodeURIComponent) stay encoded. */
function translateQuery(query, s) {
  return query
    .split("&")
    .map((part) => {
      const eq = part.indexOf("=");
      if (eq < 0 || !["$select", "$filter", "$orderby", "$expand", "$apply"].includes(part.slice(0, eq))) return part;
      const raw = part.slice(eq + 1);
      let text = raw;
      try {
        if (raw.includes("%")) text = decodeURIComponent(raw);
      } catch {
        return part;
      }
      const out = translateOption(`${part.slice(0, eq)}=${text}`, s).slice(eq + 1);
      return `${part.slice(0, eq)}=${raw.includes("%") ? encodeURIComponent(out) : out}`;
    })
    .join("&");
}

/** A resource path's parts: name(key)/rest (a key may hold quoted text with parentheses). */
function parseResource(resource) {
  const name = /^[A-Za-z_][\w.]*/.exec(resource)?.[0] ?? "";
  let i = name.length;
  let key = null;
  if (resource[i] === "(") {
    let j = i + 1;
    for (let quoted = false; j < resource.length; j++) {
      if (resource[j] === "'") quoted = !quoted;
      else if (resource[j] === ")" && !quoted) break;
    }
    key = resource.slice(i + 1, j);
    i = j + 1;
  }
  return { name, key, rest: resource.slice(i) || null };
}
const isGuid = (text) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(text);
const translateKey = (key, s) => (isGuid(key) ? key : translateExpression(key, s));

/** An @odata.bind reference ("/incidents(qnbn_ticketnumber='TT-1')") in the stand-in's terms. */
function translateBind(value, setOf) {
  if (typeof value !== "string") return value;
  const m = /^(\/?)([^/(]+)\((.*)\)$/.exec(value);
  const s = m ? STAND_INS[STANDARD_SETS[m[2]]] : null;
  if (!s?.table) return value;
  return `${m[1]}${setOf(s.table.logical)}(${translateKey(m[3], s)})`;
}

/** A body for a standard table, written for its stand-in. */
function toStandIn(s, body, setOf, { create = false } = {}) {
  const out = {};
  for (const [key, value] of Object.entries(body)) {
    const bind = /^(.+)@odata\.bind$/.exec(key);
    if (bind) {
      const nav = s.navigation && Object.hasOwn(s.navigation, bind[1]) ? s.navigation[bind[1]] : undefined;
      if (nav !== null) out[`${nav ? nav[0] : bind[1]}@odata.bind`] = translateBind(value, setOf);
      continue;
    }
    if (key.includes("@")) {
      out[key] = value;
      continue;
    }
    const name = Object.hasOwn(s.columns, key) ? s.columns[key] : key;
    if (name === null) continue;
    const to = s.values?.[key]?.to;
    out[name] = to && value != null && Object.hasOwn(to, value) ? to[value] : value;
  }
  return create && s.created ? s.created(out) : out;
}

/** A row read from a stand-in, given the standard names as well (values, formatted values and lookups). */
function aliasRow(s, row) {
  if (!row || typeof row !== "object" || Array.isArray(row)) return row;
  const out = { ...row };
  const copy = (from, to) => {
    if (from === to) return;
    for (const k of Object.keys(row)) {
      if (k === from) out[to] = row[k];
      else if (k.startsWith(`${from}@`)) out[`${to}${k.slice(from.length)}`] = row[k];
    }
  };
  for (const [std, dv] of Object.entries(s.columns)) if (dv) copy(dv, std);
  for (const [std, dv] of Object.entries(s.lookups ?? {})) if (dv) copy(`_${dv}_value`, `_${std}_value`);
  for (const [std, nav] of Object.entries(s.navigation ?? {})) if (nav && Object.hasOwn(row, nav[0])) out[std] = STAND_INS[nav[1]]?.table ? fromStandIn(STAND_INS[nav[1]], row[nav[0]]) : row[nav[0]];
  for (const [std, v] of Object.entries(s.values ?? {})) if (v.from && out[std] != null && Object.hasOwn(v.from, out[std])) out[std] = v.from[out[std]];
  return out;
}
function fromStandIn(s, answer) {
  if (!answer || typeof answer !== "object") return answer;
  if (Array.isArray(answer.value)) return { ...answer, value: answer.value.map((row) => aliasRow(s, row)) };
  return aliasRow(s, answer);
}

const clip = (text, max) => (text == null ? null : String(text).slice(0, max));
const isoOf = (when) => (when == null ? new Date().toISOString() : typeof when === "number" ? new Date(when).toISOString() : String(when));

/** Closing a case: Dynamics 365 resolves it (CloseIncident); a stand-in case is made Resolved with its resolution. */
export const closeCaseBody = (subject, when) => ({ statecode: 1, statuscode: RESOLVED, qnbn_resolution: clip(subject, 200) || "Resolved", qnbn_resolvedon: isoOf(when) });
/** Winning an opportunity (WinOpportunity): the stand-in is closed as Won with its revenue, date and outcome. */
export const winBody = (close = {}) => ({ statecode: 1, statuscode: RESOLVED, qnbn_actualvalue: close.actualrevenue ?? null, qnbn_actualclosedate: close.actualend ? String(close.actualend).slice(0, 10) : new Date().toISOString().slice(0, 10), qnbn_outcome: clip(close.subject, 200) });

function closing(body, kind, setOf) {
  const [record, column] = kind === "incident" ? ["IncidentResolution", "incidentid"] : ["OpportunityClose", "opportunityid"];
  const close = body?.[record] ?? {};
  const m = /^\/?([^/(]+)\((.*)\)$/.exec(String(close[`${column}@odata.bind`] ?? ""));
  const s = STAND_INS[kind];
  if (!m || STANDARD_SETS[m[1]] !== kind) throw new Error(`${record} names no ${kind === "incident" ? "case" : "opportunity"} (${column}@odata.bind)`);
  return { method: "PATCH", path: `${setOf(s.table.logical)}(${translateKey(m[2], s)})`, body: kind === "incident" ? closeCaseBody(close.subject, close.actualend) : winBody(close), stand: s };
}

/** The stand-in for a set already in the stand-in's terms (a next page), or null. */
function standInOfSet(name, setOf) {
  if (Object.hasOwn(STANDARD_SETS, name)) return STAND_INS[STANDARD_SETS[name]];
  return Object.values(STAND_INS).find((s) => s.table && setOf(s.table.logical) === name) ?? null;
}

/**
 * A request for the standard tables, as it goes to an environment without them: { method, path, body, stand } (`stand`
 * gives the rows back their standard names), or { skip: true, result } for a step a stand-in does not need (publishing a
 * product). Anything else (accounts, contacts, activities, QNBN's own tables) passes unchanged.
 */
export function translateRequest(method, path, body, setOf = (logical) => DEFAULT_SETS[logical] ?? logical) {
  const verb = String(method).toUpperCase();
  if (/^https?:\/\//i.test(path)) {
    const rel = path.replace(/^https?:\/\/[^/]+\/api\/data\/v[\d.]+\//i, "");
    return { method: verb, path, body, stand: standInOfSet(parseResource(rel).name, setOf) };
  }
  const q = path.indexOf("?");
  const resource = q < 0 ? path : path.slice(0, q);
  const query = q < 0 ? null : path.slice(q + 1);
  if (verb === "POST" && resource === "CloseIncident") return closing(body, "incident", setOf);
  if (verb === "POST" && resource === "WinOpportunity") return closing(body, "opportunity", setOf);
  const res = parseResource(resource);
  const logical = Object.hasOwn(STANDARD_SETS, res.name) ? STANDARD_SETS[res.name] : null;
  if (!logical) return { method: verb, path, body, stand: standInOfSet(res.name, setOf) };
  const s = STAND_INS[logical];
  if (logical === "product" && /PublishProductHierarchy$/.test(res.rest ?? "")) return { skip: true, result: {} };
  const name = s.table ? setOf(s.table.logical) : res.name;
  const key = res.key == null ? "" : `(${translateKey(res.key, s)})`;
  const rest = res.rest ? res.rest.replace(/[A-Za-z_]\w*/g, (n) => s.navigation?.[n]?.[0] ?? n) : "";
  const translated = body && typeof body === "object" && !Array.isArray(body) ? toStandIn(s, body, setOf, { create: verb === "POST" && res.key == null }) : body;
  return { method: verb, path: `${name}${key}${rest}${query == null ? "" : `?${translateQuery(query, s)}`}`, body: translated, stand: s };
}

// ---------- which flavour an environment is: found once per environment and kept ----------
const RETRY_MS = 60_000;
// A request waits at most this long for the lookup; after that it goes as for Dynamics 365 while the lookup finishes.
const LOOKUP_WAIT_MS = 10_000;
const environments = new Map();
const keyOf = (url) => String(url ?? "").trim().replace(/\/+$/, "").toLowerCase();
const hostOf = (url) => keyOf(url).replace(/^https?:\/\//, "");
const entryOf = (url) => {
  const k = keyOf(url);
  if (!environments.has(k)) environments.set(k, { value: null, at: 0, loading: null, warned: false, sets: null, setsAt: 0, setsLoading: null });
  return environments.get(k);
};
/** D365_FLAVOUR=dataverse or dynamics365 decides for every environment (when the lookup cannot be made). */
const forced = () => {
  const f = String(process.env.D365_FLAVOUR ?? "").trim().toLowerCase();
  return f === DV || f === FLAVOUR.dynamics ? f : null;
};

/**
 * Whether the environment has the Dynamics 365 apps: its case table is there ("dynamics365") or is not ("dataverse").
 * Any other answer (offline, signed out) throws: it decides nothing.
 */
export async function detectFlavour(dv) {
  try {
    await dv.request("GET", "EntityDefinitions(LogicalName='incident')?$select=LogicalName", { timeoutMs: LOOKUP_WAIT_MS });
    return FLAVOUR.dynamics;
  } catch (error) {
    if (error?.status === 404) return DV;
    if (error?.status !== 401 && error?.status !== 403) throw error;
  }
  // Metadata not readable with this identity: the case table itself answers (404 when it is not there).
  try {
    await dv.request("GET", "incidents?$select=incidentid&$top=1", { timeoutMs: LOOKUP_WAIT_MS });
    return FLAVOUR.dynamics;
  } catch (error) {
    if (error?.status === 404) return DV;
    if (error?.status === 403) return FLAVOUR.dynamics;
    throw error;
  }
}

/** The stand-in tables' entity set names in an environment (as it named them), by logical name. */
export async function standInSets(dv) {
  const filter = DV_TABLES.map((t) => `LogicalName eq '${t.logical}'`).join(" or ");
  const rows = (await dv.request("GET", `EntityDefinitions?$select=LogicalName,EntitySetName&$filter=${encodeURIComponent(filter)}`, { timeoutMs: LOOKUP_WAIT_MS })).value ?? [];
  return Object.fromEntries(rows.filter((r) => r.EntitySetName).map((r) => [r.LogicalName, r.EntitySetName]));
}

/** An environment's flavour: looked up once (a failed lookup is tried again a minute later; null until it answers). */
export function flavourOf(url, dv = null) {
  const f = forced();
  if (f) return Promise.resolve(f);
  if (!keyOf(url)) return Promise.resolve(null);
  const entry = entryOf(url);
  if (entry.value) return Promise.resolve(entry.value);
  if (entry.loading) return entry.loading;
  if (!dv || (entry.at && Date.now() - entry.at < RETRY_MS)) return Promise.resolve(null);
  entry.loading = detectFlavour(dv)
    .then(
      async (value) => {
        entry.value = value;
        if (value === DV) {
          entry.sets = await standInSets(dv).catch(() => null);
          console.log(`[dataverse] ${hostOf(url)} has no Dynamics 365 apps (no case table): Dataverse-only mode, QNBN's own tables stand in for cases, opportunities, products and entitlements`);
        }
        return value;
      },
      (error) => {
        // Once per environment, and not while it does not answer (server/d365-health.js says so already): the next
        // lookups (a minute apart) stay quiet until one answers.
        if (offline(error)) return null;
        if (!entry.warned) console.warn(`[dataverse] ${hostOf(url)}: could not tell yet whether the Dynamics 365 apps are there (${String(error?.message ?? error).slice(0, 160)}); going on as Dynamics 365 and asking again`);
        entry.warned = true;
        return null;
      },
    )
    .finally(() => {
      entry.at = Date.now();
      entry.loading = null;
    });
  return entry.loading;
}

/** The flavour already known for an environment (no request), or null. */
export const knownFlavour = (url) => forced() ?? (keyOf(url) ? (environments.get(keyOf(url))?.value ?? null) : null);
export const isDataverseOnly = (url) => knownFlavour(url) === DV;
/** Records an environment's flavour (the setup script, tests), with its stand-in set names when known. */
export function rememberFlavour(url, flavour, sets = null) {
  const entry = entryOf(url);
  Object.assign(entry, { value: flavour === DV || flavour === FLAVOUR.dynamics ? flavour : null, at: Date.now(), loading: null });
  if (sets) entry.sets = sets;
}
/** The stand-in tables' set names in an environment (the names it gave them, else the usual plurals). */
export function setsFor(url) {
  const sets = keyOf(url) ? environments.get(keyOf(url))?.sets : null;
  return (logical) => sets?.[logical] ?? DEFAULT_SETS[logical] ?? logical;
}
async function loadSets(dv) {
  const entry = entryOf(dv.url);
  if (!entry.sets && !entry.setsLoading && !dv.dry && Date.now() - entry.setsAt > RETRY_MS) {
    entry.setsLoading = standInSets(dv)
      .then((sets) => (entry.sets = sets), () => null)
      .finally(() => {
        entry.setsAt = Date.now();
        entry.setsLoading = null;
      });
  }
  if (entry.setsLoading) await entry.setsLoading;
  return setsFor(dv.url);
}

/** A record's table for a link into the environment (`etn=`): the stand-in's in Dataverse-only mode. */
export const linkEntity = (url, logical) => (isDataverseOnly(url) ? entityFor(logical, DV) : logical);

const ADAPTED = Symbol("dataverse-only");

/**
 * The Dataverse client as the app uses it, in either flavour: with the Dynamics 365 apps every call passes through
 * untouched; without them each request is translated for the stand-in tables (translateRequest) and rows come back
 * under the standard names too. `flavour` fixes the flavour (the setup script); otherwise it is looked up once.
 */
export function flavoured(dv, { flavour = null } = {}) {
  if (!dv || dv[ADAPTED]) return dv;
  const which = () => {
    if (flavour) return Promise.resolve(flavour);
    let timer;
    const waited = new Promise((resolve) => {
      timer = setTimeout(() => resolve(null), LOOKUP_WAIT_MS);
      timer.unref?.();
    });
    return Promise.race([flavourOf(dv.url, dv), waited]).finally(() => clearTimeout(timer));
  };
  return {
    [ADAPTED]: true,
    inner: dv,
    url: dv.url,
    api: dv.api,
    dry: Boolean(dv.dry),
    flavour: which,
    async request(method, path, options = {}) {
      if ((await which()) !== DV) return dv.request(method, path, options);
      const plan = translateRequest(method, path, options.body, await loadSets(dv));
      if (plan.skip) return plan.result;
      const answer = await dv.request(plan.method, plan.path, { ...options, body: plan.body });
      return plan.stand ? fromStandIn(plan.stand, answer) : answer;
    },
    get(path, headers) {
      return this.request("GET", path, { headers });
    },
    post(path, body, headers) {
      return this.request("POST", path, { body, headers });
    },
    patch(path, body, headers) {
      return this.request("PATCH", path, { body, headers });
    },
    delete(path) {
      return this.request("DELETE", path);
    },
    async list(path, headers) {
      const rows = [];
      for (let next = path; next; ) {
        const page = await this.get(next, headers);
        rows.push(...(page.value ?? []));
        next = page["@odata.nextLink"] ?? null;
      }
      return rows;
    },
  };
}

// ---------- the setup: the standard customisation's lookups, keys, views and forms moved to the stand-ins ----------
/** A lookup [schema, referenced, referencing, label] between stand-ins where it named a standard table. */
export const lookupFor = ([schema, referenced, referencing, lbl]) => [schema, entityFor(referenced), entityFor(referencing), lbl];
/** An alternate key [table, column, schema, label] on the stand-in where it was on a standard table. */
export const keyFor = ([entity, column, schema, lbl]) => [entityFor(entity), STAND_INS[entity] ? (renameColumn(column, STAND_INS[entity]) ?? column) : column, schema, lbl];

/** A saved view (scripts/qnbn-d365.js VIEWS) on the stand-in: its FetchXML, layout columns and primary key. */
export function viewFor(view) {
  const s = STAND_INS[view.entity];
  if (!s?.table) return view;
  const rename = (name) => renameColumn(name, s);
  const fetchxml = view.fetchxml
    .replace(/<entity name="([^"]+)"/g, (all, e) => (STAND_INS[e]?.table ? `<entity name="${STAND_INS[e].table.logical}"` : all))
    .replace(/<attribute name="([^"]+)" \/>/g, (all, name) => (rename(name) ? `<attribute name="${rename(name)}" />` : ""))
    .replace(/<order attribute="([^"]+)"/g, (all, name) => `<order attribute="${rename(name) ?? name}"`)
    .replace(/<condition attribute="([^"]+)" operator="([^"]+)"(?: value="([^"]*)")?/g, (all, name, op, value) => {
      const to = s.values?.[name]?.to;
      const v = value !== undefined && to && Object.hasOwn(to, value) ? to[value] : value;
      return `<condition attribute="${rename(name) ?? name}" operator="${op}"${v === undefined ? "" : ` value="${v}"`}`;
    });
  return { ...view, entity: s.table.logical, primary: `${s.table.logical}id`, fetchxml, columns: view.columns.map(([name, width]) => [rename(name), width]).filter(([name]) => name) };
}

/**
 * A form layout (server/qnbn-d365-forms.js) on the stand-ins: the table, its fields and header, and each grid's
 * relationship and table. The case form gains the resolution a stand-in case keeps on itself.
 */
export function layoutFor(layout) {
  const s = STAND_INS[layout.entity];
  const rename = (name) => (s ? renameColumn(name, s) : name);
  const items = (list) =>
    list.flatMap((item) => {
      if (item.kind === "field") return rename(item.name) ? [{ ...item, name: rename(item.name) }] : [];
      if (item.kind === "grid") return [{ ...item, relationship: RELATIONSHIPS[item.relationship] ?? item.relationship, entity: entityFor(item.entity) }];
      return [item];
    });
  const tabs = layout.tabs.map((tab) => ({ ...tab, columns: tab.columns.map(([width, sections]) => [width, sections.map((section) => ({ ...section, items: items(section.items) }))]) }));
  if (layout.entity === "incident" && tabs[0]) {
    const last = tabs[0].columns.at(-1);
    last[1] = [...last[1], { name: "resolution", label: "Resolution", items: [{ kind: "field", name: "qnbn_resolution", label: null }, { kind: "field", name: "qnbn_resolvedon", label: null }] }];
  }
  return { ...layout, entity: entityFor(layout.entity), header: layout.header?.map(rename).filter(Boolean), tabs };
}

// ---------- the catalogue on the stand-ins (CATALOGUE and catalogueProducts in server/qnbn-d365-crm.js) ----------
export const priceItemName = (productNumber, priceList) => `${productNumber} · ${priceList}`.slice(0, 200);
export const priceListBody = (c) => ({ qnbn_name: c.priceList, qnbn_description: c.priceListDescription, qnbn_beginson: c.begins, qnbn_endson: c.ends });
export function productBody(p, c, { currency = {}, setOf = setsFor(null) } = {}) {
  return { qnbn_name: clip(p.name, 100), qnbn_productnumber: p.productnumber, qnbn_family: clip(p.family, 100), qnbn_price: p.price, qnbn_unit: c.baseUnit, qnbn_description: clip(p.description, 2000), "qnbn_PriceList@odata.bind": `/${setOf(PRICE_LIST.logical)}(qnbn_name=${odataString(c.priceList)})`, ...currency };
}
export function priceItemBody(p, c, { currency = {}, setOf = setsFor(null) } = {}) {
  return { qnbn_name: priceItemName(p.productnumber, c.priceList), qnbn_amount: p.price, qnbn_unit: c.baseUnit, "qnbn_Product@odata.bind": `/${setOf(PRODUCT.logical)}(qnbn_productnumber=${odataString(p.productnumber)})`, "qnbn_PriceList@odata.bind": `/${setOf(PRICE_LIST.logical)}(qnbn_name=${odataString(c.priceList)})`, ...currency };
}
