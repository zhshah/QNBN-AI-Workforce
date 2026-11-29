// Dataverse-only mode (server/dataverse-only.js, scripts/qnbn-dataverse.js): an environment without the Dynamics 365
// apps has no case, opportunity, product, price list or entitlement table, so QNBN's own tables stand in. The mode is
// found once per environment; every request for the standard tables is translated (cases of every kind created,
// updated and closed, opportunities won, entitlements and the catalogue), rows come back under the standard names, and
// the readers and their links move with them; with the Dynamics 365 apps nothing changes. The setup script's dry run
// lists the schema it would create. Nothing here reaches Dataverse.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

for (const [key, value] of Object.entries({ ACS_ENDPOINT: "https://acs.example.invalid", VOICELIVE_ENDPOINT: "https://ai.example.invalid", EMBEDDING_ENDPOINT: "https://ai.example.invalid", SEARCH_ENDPOINT: "https://search.example.invalid", CHAT_DEPLOYMENT: "" })) process.env[key] ??= value;
const TMP = path.join(os.tmpdir(), `dataverse-only-${process.pid}`);
process.env.QNBN_FILE = `${TMP}-qnbn.json`;
process.env.BTWIN_FILE = `${TMP}-btwin.json`;
process.env.QNBN_INVENTORY_FILE = `${TMP}-inventory.json`;
delete process.env.D365_READ_URL;
delete process.env.D365_FLAVOUR;
after(() => Promise.all([process.env.QNBN_FILE, process.env.BTWIN_FILE, process.env.QNBN_INVENTORY_FILE].map((f) => rm(f, { force: true }))));

const { Dataverse, DataverseError } = await import("../server/dataverse.js");
// Every request a reader or the sync makes lands here (no token, no network).
const calls = [];
let respond = () => ({ value: [] });
const realRequest = Dataverse.prototype.request;
Dataverse.prototype.request = async function (method, p, options = {}) {
  const call = { url: this.url, method, path: p, body: options.body };
  calls.push(call);
  return respond(call);
};
after(() => {
  Dataverse.prototype.request = realRequest;
});

const dvo = await import("../server/dataverse-only.js");
const { config } = await import("../server/config.js");
const { CASE_COLUMNS, CASE_KIND, caseBody, caseRef, incidentCaseBody, LOOKUPS, KEYS } = await import("../server/qnbn-d365-schema.js");
const { B2B_CHOICES, CASE_COLUMNS_B2B, complaintCaseBody, disputeCaseBody, resolutionSubject } = await import("../server/qnbn-d365-commercial.js");
const { buildQnbnRecords } = await import("../server/qnbn-commercial.js");
const { NETWORK, networkAlong, networkRoute } = await import("../server/network-twin.js");
const { QNBN_ANCHOR } = await import("../server/qnbn-data.js");
const { buildFormXml, NEW_FORMS } = await import("../server/qnbn-d365-forms.js");
const { qnbnDynamics } = await import("../server/qnbn-dynamics.js");
const { designerData } = await import("../server/designer-data.js");
const { TELECOM_HANDLERS } = await import("../server/assistant-telecom.js");
const { dataverseForms, dataverseViews, describeBody, dryClient, dryMeta, sampleRequests } = await import("../scripts/qnbn-dataverse.js");

const { FLAVOUR, CASE, OPPORTUNITY, PRODUCT, PRICE_LIST, PRICE_ITEM, ENTITLEMENT, DV_CHOICES, RESOLVED, translateRequest } = dvo;
const GUID = "11111111-2222-3333-4444-555555555555";
const ACCOUNT_GUID = "aaaaaaaa-2222-3333-4444-555555555555";
const F = "@OData.Community.Display.V1.FormattedValue";
const NOW = Date.UTC(2026, 10, 20, 9, 0);
const data = buildQnbnRecords({ net: NETWORK, route: networkRoute, along: networkAlong, anchor: QNBN_ANCHOR });
const ticket = data.tickets.find((t) => t.incident && t.status === "resolved") ?? data.tickets.find((t) => t.incident);
const incident = data.incidents.find((i) => i.id === ticket.incident);
const complaint = data.complaints[0];
const dispute = data.disputes[0];
/** A client with only what translateRequest's caller passes on (a Dataverse instance's shape). */
const fakeDv = (url, answer = () => ({ value: [] })) => {
  const seen = [];
  return { url, api: `${url}/api/data/v9.2`, seen, request: async (method, p, options = {}) => (seen.push({ method, path: p, body: options.body }), answer({ method, path: p, body: options.body })) };
};
const notFound = (p) => new DataverseError(404, "0x80060888", `GET /${p}: HTTP 404 EntityMetadata With Id = LogicalName='incident' does not exist.`);

// ---------- the mode: found once per environment ----------
test("an environment with the case table is Dynamics 365; without it, Dataverse only", async () => {
  assert.equal(await dvo.detectFlavour(fakeDv("https://d365.example", () => ({ LogicalName: "incident" }))), FLAVOUR.dynamics);
  assert.equal(await dvo.detectFlavour(fakeDv("https://plain.example", ({ path: p }) => Promise.reject(notFound(p)))), FLAVOUR.dataverse);
  // Metadata refused to this identity: the case table itself answers.
  const refused = (then) => fakeDv("https://refused.example", ({ path: p }) => (p.startsWith("EntityDefinitions") ? Promise.reject(new DataverseError(403, "0x80040220", "no metadata")) : then(p)));
  assert.equal(await dvo.detectFlavour(refused((p) => Promise.reject(new DataverseError(404, "0x80060888", `Resource not found for the segment '${p.split("?")[0]}'.`)))), FLAVOUR.dataverse);
  assert.equal(await dvo.detectFlavour(refused(() => ({ value: [] }))), FLAVOUR.dynamics);
  await assert.rejects(dvo.detectFlavour(fakeDv("https://offline.example", () => Promise.reject(new TypeError("fetch failed")))), /fetch failed/, "an unreachable environment decides nothing");
});

test("the mode is looked up once per environment and kept; an environment that does not answer is asked again later", async () => {
  const url = "https://once.crm.dynamics.com/";
  const dv = fakeDv(url, ({ path: p }) => (p.startsWith("EntityDefinitions(") ? Promise.reject(notFound(p)) : { value: [{ LogicalName: "qnbn_opportunity", EntitySetName: "qnbn_opportunitys" }] }));
  assert.equal(dvo.knownFlavour(url), null);
  const [a, b] = await Promise.all([dvo.flavourOf(url, dv), dvo.flavourOf(url, dv)]);
  assert.equal(a, FLAVOUR.dataverse);
  assert.equal(b, FLAVOUR.dataverse);
  assert.equal(await dvo.flavourOf("https://ONCE.crm.dynamics.com", dv), FLAVOUR.dataverse, "the same environment, however it is written");
  assert.equal(dv.seen.filter((c) => c.path.startsWith("EntityDefinitions(LogicalName='incident')")).length, 1, "one lookup");
  assert.equal(dvo.isDataverseOnly(url), true);
  assert.equal(dvo.tableFor("opportunity", FLAVOUR.dataverse, url).set, "qnbn_opportunitys", "the set name the environment gave the table");
  const down = fakeDv("https://down.crm.dynamics.com", () => Promise.reject(new TypeError("fetch failed")));
  assert.equal(await dvo.flavourOf(down.url, down), null);
  assert.equal(await dvo.flavourOf(down.url, down), null);
  assert.equal(down.seen.length, 1, "not asked again within the minute");
  assert.equal(dvo.knownFlavour(down.url), null);
  process.env.D365_FLAVOUR = "dataverse";
  assert.equal(dvo.knownFlavour("https://anything.crm.dynamics.com"), FLAVOUR.dataverse, "D365_FLAVOUR decides when set");
  delete process.env.D365_FLAVOUR;
  assert.equal(dvo.knownFlavour("https://anything.crm.dynamics.com"), null);
});

// ---------- the schema contract ----------
test("the table map: each standard table, its stand-in and its entity set", () => {
  const expect = { case: ["incident", "incidents", "qnbn_case", "qnbn_cases"], opportunity: ["opportunity", "opportunities", "qnbn_opportunity", "qnbn_opportunities"], product: ["product", "products", "qnbn_product", "qnbn_products"], pricelist: ["pricelevel", "pricelevels", "qnbn_pricelist", "qnbn_pricelists"], pricelistitem: ["productpricelevel", "productpricelevels", "qnbn_pricelistitem", "qnbn_pricelistitems"], entitlement: ["entitlement", "entitlements", "qnbn_entitlement", "qnbn_entitlements"] };
  for (const [kind, [std, stdSet, dv, dvSet]] of Object.entries(expect)) {
    assert.deepEqual(dvo.tableFor(kind), { logical: std, set: stdSet, id: `${std}id` }, kind);
    assert.deepEqual(dvo.tableFor(kind, FLAVOUR.dataverse), { logical: dv, set: dvSet, id: `${dv}id` }, kind);
    assert.equal(dvo.entityFor(std), dv);
    assert.equal(dvo.entityFor(std, FLAVOUR.dynamics), std);
  }
  for (const standard of ["account", "contact", "task", "phonecall", "email", "annotation", "qnbn_fibreservice"]) assert.equal(dvo.entityFor(standard), standard, `${standard} stays`);
  assert.deepEqual(dvo.tableFor("account", FLAVOUR.dataverse), { logical: "account", set: "accounts", id: "accountid" });
});

test("QNBN Case carries every qnbn_ column of the case customisation, a kind choice and the case's own fields", () => {
  const columns = new Set(CASE.columns.map((c) => c.schema));
  for (const c of [...CASE_COLUMNS, ...CASE_COLUMNS_B2B]) assert.ok(columns.has(c.schema), `${c.schema} on QNBN Case`);
  for (const own of ["qnbn_Description", "qnbn_CasePriority", "qnbn_Origin", "qnbn_Resolution", "qnbn_ResolvedOn"]) assert.ok(columns.has(own), own);
  assert.equal(CASE.primary.schema, "qnbn_Title", "the case title is the primary name");
  assert.equal(columns.size, CASE.columns.length, "no column twice");
  assert.deepEqual(Object.keys(B2B_CHOICES.caseKind), ["Trouble ticket", "Major incident", "Complaint", "Billing dispute"]);
  assert.deepEqual(Object.keys(DV_CHOICES.casePriority), ["High", "Normal", "Low"]);
  for (const t of dvo.DV_TABLES) assert.match(t.schema, /^qnbn_/);
  const lookups = dvo.DV_LOOKUPS.map(([schema, referenced, referencing]) => `${referencing}.${schema}→${referenced}`);
  for (const l of ["qnbn_case.qnbn_Account→account", "qnbn_case.qnbn_ParentCase→qnbn_case", "qnbn_opportunity.qnbn_Account→account", "qnbn_entitlement.qnbn_Account→account", "qnbn_pricelistitem.qnbn_Product→qnbn_product", "account.qnbn_PriceList→qnbn_pricelist"]) assert.ok(lookups.includes(l), l);
  assert.deepEqual(dvo.lookupFor(LOOKUPS.find((l) => l[2] === "incident")), ["qnbn_FibreService", "qnbn_fibreservice", "qnbn_case", "Fibre service"]);
  assert.deepEqual(dvo.keyFor(KEYS.find((k) => k[0] === "incident")), ["qnbn_case", "qnbn_ticketnumber", "qnbn_TicketNumberKey", "QNBN ticket"]);
});

// ---------- cases of every kind: created, updated and closed ----------
const KINDS = [
  ["trouble ticket", () => ({ ...caseBody(ticket), "parentcaseid@odata.bind": caseRef(incident.id) }), ticket.id, CASE_KIND.ticket],
  ["major incident", () => incidentCaseBody(incident), incident.id, CASE_KIND.incident],
  ["complaint", () => complaintCaseBody(complaint, NOW), complaint.id, B2B_CHOICES.caseKind.Complaint.value],
  ["billing dispute", () => disputeCaseBody(dispute, NOW), dispute.id, B2B_CHOICES.caseKind["Billing dispute"].value],
];

test("a case of each kind is created on QNBN Case: the standard fields become its own, the qnbn_ columns stay as they are", () => {
  for (const [kind, body, id, caseKind] of KINDS) {
    const standard = body();
    const r = translateRequest("POST", "incidents", standard);
    assert.equal(r.method, "POST", kind);
    assert.equal(r.path, "qnbn_cases", kind);
    const b = r.body;
    for (const gone of ["title", "description", "prioritycode", "caseorigincode", "casetypecode", "customerid_account@odata.bind", "parentcaseid@odata.bind"]) assert.equal(gone in b, false, `${kind}: no ${gone}`);
    assert.equal(b.qnbn_title, standard.title, `${kind}: the title`);
    assert.equal(b.qnbn_description, standard.description, `${kind}: the description`);
    assert.equal(b["qnbn_Account@odata.bind"], standard["customerid_account@odata.bind"], `${kind}: the client account`);
    assert.match(b["qnbn_Account@odata.bind"], /^\/accounts\(qnbn_clientid='ACC-[A-Z0-9-]+'\)$/);
    assert.equal(b.qnbn_casepriority, { 1: DV_CHOICES.casePriority.High.value, 2: DV_CHOICES.casePriority.Normal.value, 3: DV_CHOICES.casePriority.Low.value }[standard.prioritycode], `${kind}: the priority`);
    if (standard.caseorigincode) assert.equal(b.qnbn_origin, DV_CHOICES.origin[{ 1: "Phone", 2: "Email", 3: "Web" }[standard.caseorigincode]].value, `${kind}: the origin`);
    assert.equal(b.qnbn_ticketnumber, id, `${kind}: addressed by its QNBN ID`);
    assert.equal(b.qnbn_casekind, caseKind, `${kind}: the kind`);
    for (const [key, value] of Object.entries(standard)) if (key.startsWith("qnbn_")) assert.deepEqual(b[key], value, `${kind}: ${key} unchanged`);
  }
  const t = translateRequest("POST", "incidents", KINDS[0][1]()).body;
  assert.equal(t["qnbn_ParentCase@odata.bind"], `/qnbn_cases(qnbn_ticketnumber='${incident.id}')`, "a ticket names its major incident's case");
  assert.equal(t["qnbn_FibreService@odata.bind"], `/qnbn_fibreservices(qnbn_name='${ticket.service}')`, "QNBN's own tables are untouched");
  const d = translateRequest("POST", "incidents", KINDS[3][1]()).body;
  assert.equal(d.qnbn_invoicenumber, dispute.invoice);
  assert.equal(d.qnbn_disputedamount, dispute.amount);
});

test("a case is updated, closed as Resolved with its resolution, and reopened on its QNBN ID", () => {
  for (const [kind, , id] of KINDS) {
    const update = translateRequest("PATCH", caseRef(id).slice(1), { qnbn_restoredon: "2026-11-20T10:00:00.000Z", qnbn_frthours: 4.5, qnbn_servicecredit: 1200 });
    assert.equal(update.path, `qnbn_cases(qnbn_ticketnumber='${id}')`, kind);
    assert.deepEqual(update.body, { qnbn_restoredon: "2026-11-20T10:00:00.000Z", qnbn_frthours: 4.5, qnbn_servicecredit: 1200 });
    const subject = kind === "complaint" ? resolutionSubject("complaint", complaint) : kind === "billing dispute" ? resolutionSubject("dispute", dispute) : "Restored: repaired and tested";
    const close = translateRequest("POST", "CloseIncident", { Status: 5, IncidentResolution: { subject, actualend: "2026-11-20T11:00:00.000Z", "incidentid@odata.bind": caseRef(id) } });
    assert.deepEqual({ method: close.method, path: close.path }, { method: "PATCH", path: `qnbn_cases(qnbn_ticketnumber='${id}')` }, `${kind}: closed in place`);
    assert.deepEqual(close.body, { statecode: 1, statuscode: RESOLVED, qnbn_resolution: subject.slice(0, 200), qnbn_resolvedon: "2026-11-20T11:00:00.000Z" }, `${kind}: Resolved`);
    assert.deepEqual(translateRequest("PATCH", caseRef(id).slice(1), { statecode: 0, statuscode: 1 }).body, { statecode: 0, statuscode: 1 }, `${kind}: reopened`);
  }
  const byGuid = translateRequest("POST", "CloseIncident", { Status: 5, IncidentResolution: { subject: "Major incident restored: RFO sent to every client", actualend: "2026-11-20T11:00:00.000Z", "incidentid@odata.bind": `/incidents(${GUID})` } });
  assert.equal(byGuid.path, `qnbn_cases(${GUID})`, "the seed closes the cases it just made by their row ID");
  assert.throws(() => translateRequest("POST", "CloseIncident", { Status: 5, IncidentResolution: { subject: "x" } }), /names no case/);
});

test("opportunities, entitlements, the price list and the account's price list on the stand-ins", () => {
  const opp = translateRequest("POST", "opportunities?$select=opportunityid", { name: "Ooredoo: 5G densification", "customerid_account@odata.bind": "/accounts(qnbn_clientid='ACC-OOREDOO')", qnbn_opportunitynumber: "OP-26-0201", qnbn_productcode: "MBH", isrevenuesystemcalculated: false, estimatedvalue: 2163840, closeprobability: 20, estimatedclosedate: "2027-02-09", stepname: "Qualify" });
  assert.equal(opp.path, "qnbn_opportunities?$select=qnbn_opportunityid");
  assert.deepEqual(opp.body, { qnbn_name: "Ooredoo: 5G densification", "qnbn_Account@odata.bind": "/accounts(qnbn_clientid='ACC-OOREDOO')", qnbn_opportunitynumber: "OP-26-0201", qnbn_productcode: "MBH", qnbn_estimatedvalue: 2163840, qnbn_closeprobability: 20, qnbn_estimatedclosedate: "2027-02-09", qnbn_salesstage: "Qualify" });
  const won = translateRequest("POST", "WinOpportunity", { Status: 3, OpportunityClose: { subject: "Won: order placed", actualrevenue: 2163840, actualend: "2026-11-20", "opportunityid@odata.bind": `/opportunities(${GUID})` } });
  assert.deepEqual(won, { method: "PATCH", path: `qnbn_opportunities(${GUID})`, body: { statecode: 1, statuscode: RESOLVED, qnbn_actualvalue: 2163840, qnbn_actualclosedate: "2026-11-20", qnbn_outcome: "Won: order placed" }, stand: won.stand });
  const ent = translateRequest("POST", "entitlements?$select=entitlementid", { name: "MSFA-OOREDOO · Support entitlement", "customerid_account@odata.bind": "/accounts(qnbn_clientid='ACC-OOREDOO')", startdate: "2024-08-18", enddate: "2029-08-17", allocationtypecode: 0, decreaseremainingon: 1, totalterms: 5000, restrictcasecreation: false, description: "Support" });
  assert.deepEqual(ent.body, { qnbn_name: "MSFA-OOREDOO · Support entitlement", "qnbn_Account@odata.bind": "/accounts(qnbn_clientid='ACC-OOREDOO')", qnbn_startdate: "2024-08-18", qnbn_enddate: "2029-08-17", qnbn_totalterms: 5000, qnbn_description: "Support", qnbn_remainingterms: 5000 });
  assert.deepEqual(translateRequest("PATCH", `entitlements(${GUID})`, { statecode: 1, statuscode: 1 }).body, { statecode: 0, statuscode: 1 }, "Dynamics 365's activation: a stand-in row is active already");
  assert.deepEqual(translateRequest("PATCH", `entitlements(${GUID})`, { isdefault: true }).body, { qnbn_isdefault: true });
  const account = translateRequest("PATCH", "accounts(qnbn_clientid='ACC-OOREDOO')", { name: "Ooredoo", "defaultpricelevelid@odata.bind": `/pricelevels(${GUID})` });
  assert.deepEqual(account, { method: "PATCH", path: "accounts(qnbn_clientid='ACC-OOREDOO')", body: { name: "Ooredoo", "qnbn_PriceList@odata.bind": `/qnbn_pricelists(${GUID})` }, stand: account.stand });
  assert.deepEqual(translateRequest("POST", `products(${GUID})/Microsoft.Dynamics.CRM.PublishProductHierarchy`, {}), { skip: true, result: {} }, "a stand-in product needs no publishing");
  const list = translateRequest("GET", `pricelevels?$select=pricelevelid&$filter=${encodeURIComponent("name eq 'QNBN Reference Offer 2026'")}`);
  assert.equal(decodeURIComponent(list.path), "qnbn_pricelists?$select=qnbn_pricelistid&$filter=qnbn_name eq 'QNBN Reference Offer 2026'");
  const item = dvo.priceItemBody({ productnumber: "QNBN-P2P-2", price: 2500 }, { priceList: "QNBN Reference Offer 2026", baseUnit: "Service" });
  assert.equal(item["qnbn_Product@odata.bind"], "/qnbn_products(qnbn_productnumber='QNBN-P2P-2')");
  assert.equal(item["qnbn_PriceList@odata.bind"], "/qnbn_pricelists(qnbn_name='QNBN Reference Offer 2026')");
});

test("accounts, contacts, activities and QNBN's own tables pass unchanged (the vendor directory and the field inventory)", () => {
  const same = [
    ["GET", `accounts?$select=accountid,name,qnbn_vendorid&$filter=${encodeURIComponent("qnbn_vendorid ne null")}&$orderby=name`],
    ["GET", `contacts?$select=contactid,fullname,qnbn_contactkey&$filter=${encodeURIComponent("startswith(qnbn_contactkey,'VC-')")}`],
    ["PATCH", "qnbn_spareparts(qnbn_name='OLT-GPON-16')", { qnbn_available: 3, "qnbn_SparePart@odata.bind": "/qnbn_spareparts(qnbn_name='OLT-GPON-16')" }],
    ["POST", "qnbn_vendorworkorders?$select=qnbn_vendorworkorderid", { qnbn_name: "WO-1", "qnbn_Client@odata.bind": "/accounts(qnbn_clientid='ACC-QIIB')" }],
    ["POST", "tasks?$select=activityid", { subject: "Call", prioritycode: 1, "regardingobjectid_account@odata.bind": "/accounts(qnbn_clientid='ACC-QIIB')" }],
    ["GET", "transactioncurrencies?$select=transactioncurrencyid&$filter=isocurrencycode eq 'QAR'"],
  ];
  for (const [method, p, body] of same) {
    const r = translateRequest(method, p, body);
    assert.equal(r.path, p);
    assert.deepEqual(r.body, body);
  }
});

test("with the Dynamics 365 apps every request goes through untouched", async () => {
  const dv = fakeDv("https://standard.crm.dynamics.com", ({ path: p }) => (p.startsWith("EntityDefinitions(LogicalName='incident')") ? { LogicalName: "incident" } : { value: [] }));
  const client = dvo.flavoured(dv);
  const requests = [
    ...KINDS.map(([, body]) => ["POST", "incidents", body()]),
    ["PATCH", caseRef(ticket.id).slice(1), { statecode: 0, statuscode: 1 }],
    ["POST", "CloseIncident", { Status: 5, IncidentResolution: { subject: "Restored", actualend: "2026-11-20T11:00:00.000Z", "incidentid@odata.bind": caseRef(ticket.id) } }],
    ["GET", `incidents?$select=incidentid,title&$filter=${encodeURIComponent("statecode eq 0")}`],
    ["POST", "WinOpportunity", { Status: 3, OpportunityClose: { subject: "Won", "opportunityid@odata.bind": `/opportunities(${GUID})` } }],
  ];
  for (const [method, p, body] of requests) await client.request(method, p, { body });
  assert.deepEqual(dv.seen.slice(1).map((c) => [c.method, c.path, c.body]), requests.map(([method, p, body]) => [method, p, body]), "the same method, path and body");
  assert.equal(dv.seen.filter((c) => c.path.startsWith("EntityDefinitions")).length, 1, "one lookup, then nothing extra");
});

test("rows from a stand-in also answer to the standard names, with their labels and lookups", async () => {
  const url = "https://rows.crm.dynamics.com";
  dvo.rememberFlavour(url, FLAVOUR.dataverse, {});
  const dv = fakeDv(url, () => ({ qnbn_caseid: GUID, qnbn_title: "TT-1 · Fibre cut", qnbn_casepriority: DV_CHOICES.casePriority.High.value, [`qnbn_casepriority${F}`]: "High", _qnbn_account_value: ACCOUNT_GUID, [`_qnbn_account_value${F}`]: "Ooredoo", "_qnbn_account_value@Microsoft.Dynamics.CRM.lookuplogicalname": "account", qnbn_Account: { qnbn_clientid: "ACC-OOREDOO" }, statecode: 1, statuscode: RESOLVED }));
  const row = await dvo.flavoured(dv).post("incidents?$select=incidentid", KINDS[0][1](), { Prefer: "return=representation" });
  assert.equal(dv.seen[0].path, "qnbn_cases?$select=qnbn_caseid");
  assert.equal(row.incidentid, GUID);
  assert.equal(row.title, "TT-1 · Fibre cut");
  assert.equal(row.prioritycode, 1, "the standard choice value");
  assert.equal(row[`prioritycode${F}`], "High");
  assert.equal(row._customerid_value, ACCOUNT_GUID);
  assert.equal(row[`_customerid_value${F}`], "Ooredoo");
  assert.equal(row["_customerid_value@Microsoft.Dynamics.CRM.lookuplogicalname"], "account");
  assert.deepEqual(row.customerid_account, { qnbn_clientid: "ACC-OOREDOO" });
  assert.equal(row.statuscode, 5, "Resolved reads as Problem Solved");
  assert.equal(row.qnbn_title, "TT-1 · Fibre cut", "the stand-in's own names stay too");
});

// ---------- the readers and their links, in both modes ----------
const CRM = "https://qnbn-crm.crm.dynamics.com";
const dvRows = (p) => {
  const set = p.split("?")[0];
  if (set === "qnbn_cases") return { "@odata.count": 1, value: [{ qnbn_caseid: GUID, qnbn_title: "TT-26-30001 · Fibre cut on LUS-KH-01", qnbn_ticketnumber: "TT-26-30001", qnbn_priority: 736400000, [`qnbn_priority${F}`]: "P1", qnbn_casekind: CASE_KIND.ticket, [`qnbn_casekind${F}`]: "Trouble ticket", _qnbn_account_value: ACCOUNT_GUID, [`_qnbn_account_value${F}`]: "Ooredoo", statecode: 0, createdon: "2026-11-20T08:00:00Z", qnbn_Account: { qnbn_clientid: "ACC-OOREDOO" } }] };
  if (set === "qnbn_products") return { value: [{ qnbn_productid: GUID, qnbn_name: "Point-to-point fibre", qnbn_productnumber: "QNBN-P2P-2", qnbn_price: 2500, statecode: 0, [`statecode${F}`]: "Active", qnbn_description: "Tariff R-02" }] };
  if (set === "qnbn_opportunities") return { "@odata.count": 1, value: [{ qnbn_opportunityid: GUID, qnbn_name: "Ooredoo: 5G densification", qnbn_estimatedvalue: 2163840, qnbn_closeprobability: 20, qnbn_estimatedclosedate: "2027-02-09", statecode: 0, qnbn_opportunitynumber: "OP-26-0201", qnbn_productcode: "MBH", _qnbn_account_value: ACCOUNT_GUID, [`_qnbn_account_value${F}`]: "Ooredoo" }] };
  if (set === "qnbn_entitlements") return { "@odata.count": 1, value: [{ qnbn_entitlementid: GUID, qnbn_name: "MSFA-OOREDOO · Support entitlement", qnbn_startdate: "2024-08-18", qnbn_enddate: "2029-08-17", statecode: 0, [`statecode${F}`]: "Active", qnbn_remainingterms: 5000, _qnbn_account_value: ACCOUNT_GUID, [`_qnbn_account_value${F}`]: "Ooredoo" }] };
  return { value: [] };
};
const standardRows = (p) => {
  const set = p.split("?")[0];
  if (set === "incidents") return { "@odata.count": 1, value: [{ incidentid: GUID, title: "TT-26-30001 · Fibre cut on LUS-KH-01", ticketnumber: "CAS-01001", qnbn_ticketnumber: "TT-26-30001", [`qnbn_priority${F}`]: "P1", [`qnbn_casekind${F}`]: "Trouble ticket", _customerid_value: ACCOUNT_GUID, [`_customerid_value${F}`]: "Ooredoo", statecode: 0, createdon: "2026-11-20T08:00:00Z", customerid_account: { qnbn_clientid: "ACC-OOREDOO" } }] };
  return { value: [] };
};
const ctx = { cite: (x) => x, data: (t, n) => String(t ?? "").slice(0, n), contactDetails: true };
const pathsTo = (set) => calls.filter((c) => c.url === CRM && c.path.startsWith(`${set}?`)).map((c) => decodeURIComponent(c.path));

test("Dataverse only: the AI's CRM tools, the Clients page's counts, the Designer and every link read and open the stand-ins", async () => {
  const saved = { service: config.dynamics.service, sales: config.dynamics.sales };
  try {
    config.dynamics.service = CRM;
    config.dynamics.sales = CRM;
    dvo.rememberFlavour(CRM, FLAVOUR.dataverse, {});
    respond = ({ path: p }) => dvRows(p);
    calls.length = 0;
    const cases = await TELECOM_HANDLERS.query_crm({ action: "cases" }, ctx);
    const c = cases.output.cases[0];
    assert.deepEqual([c.ticket, c.title, c.client, c.priority, c.state], ["TT-26-30001", "TT-26-30001 · Fibre cut on LUS-KH-01", "Ooredoo", "P1", "active"]);
    assert.equal(c.ref.link, `${CRM}/main.aspx?etn=qnbn_case&pagetype=entityrecord&id=${GUID}`);
    assert.match(pathsTo("qnbn_cases")[0], /^qnbn_cases\?\$select=qnbn_caseid,qnbn_title,qnbn_ticketnumber,.*_qnbn_account_value,_qnbn_parentcase_value&\$filter=qnbn_ticketnumber ne null and statecode eq 0&\$orderby=createdon desc/);
    const products = await TELECOM_HANDLERS.query_crm({ action: "products" }, ctx);
    assert.deepEqual([products.output.products[0].number, products.output.products[0].listPriceQarMonthly], ["QNBN-P2P-2", 2500]);
    assert.match(pathsTo("qnbn_products")[0], /\$filter=startswith\(qnbn_productnumber,'QNBN-'\)&\$orderby=qnbn_productnumber asc/);
    const pipeline = await TELECOM_HANDLERS.query_crm({ action: "pipeline" }, ctx);
    assert.deepEqual([pipeline.output.opportunities[0].client, pipeline.output.opportunities[0].valueQar, pipeline.output.opportunities[0].probabilityPct], ["Ooredoo", 2163840, 20]);
    assert.match(pathsTo("qnbn_opportunities")[0], /\$filter=qnbn_opportunitynumber ne null and statecode eq 0&\$orderby=qnbn_estimatedvalue desc/);
    const entitlements = await TELECOM_HANDLERS.query_crm({ action: "entitlements", state: "active" }, ctx);
    assert.equal(entitlements.output.entitlements[0].client, "Ooredoo");
    assert.equal(entitlements.output.entitlements[0].ref.link, `${CRM}/main.aspx?etn=qnbn_entitlement&pagetype=entityrecord&id=${GUID}`);
    assert.match(pathsTo("qnbn_entitlements")[0], /startswith\(qnbn_name,'MSFA-'\) and statecode eq 0/, "active is the stand-in's own state");
    const overview = await TELECOM_HANDLERS.query_crm({ action: "overview" }, ctx);
    assert.equal(overview.output.activeCases, 1);
    assert.equal(overview.output.openOpportunities, 1);
    // The Clients page's count and its lists, the record links it opens.
    assert.equal((await qnbnDynamics.read("incidents?$select=incidentid&$filter=qnbn_ticketnumber ne null and statecode eq 0&$count=true&$top=1"))["@odata.count"], 1);
    assert.ok(calls.some((x) => x.path === "qnbn_cases?$select=qnbn_caseid&$filter=qnbn_ticketnumber ne null and statecode eq 0&$count=true&$top=1"));
    const lists = qnbnDynamics.links().lists;
    for (const tab of ["tickets", "incidents", "complaints"]) assert.equal(lists[tab], `${CRM}/main.aspx?pagetype=entitylist&etn=qnbn_case`, tab);
    assert.equal(lists.clients, `${CRM}/main.aspx?pagetype=entitylist&etn=account`);
    assert.equal(lists.services, `${CRM}/main.aspx?pagetype=entitylist&etn=qnbn_fibreservice`);
    assert.equal(await qnbnDynamics.recordUrl("ticket", "TT-26-30001"), `${CRM}/main.aspx?pagetype=entityrecord&etn=qnbn_case&id=${GUID}`);
    assert.ok(calls.some((x) => x.path === "qnbn_cases?$select=qnbn_caseid&$filter=qnbn_ticketnumber eq 'TT-26-30001'&$top=1"));
    assert.equal(qnbnDynamics.link("incident", GUID), `${CRM}/main.aspx?etn=qnbn_case&pagetype=entityrecord&id=${GUID}`);
    assert.equal(qnbnDynamics.link("account", GUID), `${CRM}/main.aspx?etn=account&pagetype=entityrecord&id=${GUID}`);
    // The Designer's Find in Dynamics 365.
    const found = await designerData.rows("cases", { edition: "telecom", force: true });
    assert.equal(found.system, "Dynamics 365");
    assert.equal(found.live, true);
    const row = found.rows[0];
    assert.deepEqual([row.id, row.recipient, row.values.client, row.values.kind, row.values.priority], ["TT-26-30001", "client:ACC-OOREDOO", "Ooredoo", "Trouble ticket", "P1"]);
    assert.equal(row.link, `${CRM}/main.aspx?pagetype=entityrecord&etn=qnbn_case&id=${GUID}`);
    assert.match(pathsTo("qnbn_cases").at(-1), /_qnbn_account_value ne null&\$expand=qnbn_Account\(\$select=qnbn_clientid\)&\$orderby=createdon desc/);
    assert.equal(calls.filter((x) => x.url === CRM && /^(incidents|opportunities|products|entitlements|pricelevels)[?(]/.test(x.path)).length, 0, "no standard table is asked for");
  } finally {
    Object.assign(config.dynamics, saved);
    respond = () => ({ value: [] });
  }
});

test("with the Dynamics 365 apps the same readers ask for the standard tables and link to them, as before", async () => {
  const saved = { service: config.dynamics.service, sales: config.dynamics.sales };
  try {
    config.dynamics.service = CRM;
    config.dynamics.sales = CRM;
    dvo.rememberFlavour(CRM, FLAVOUR.dynamics);
    respond = ({ path: p }) => standardRows(p);
    calls.length = 0;
    const cases = await TELECOM_HANDLERS.query_crm({ action: "cases" }, ctx);
    assert.equal(cases.output.cases[0].client, "Ooredoo");
    assert.equal(cases.output.cases[0].caseNumber, "CAS-01001");
    assert.equal(cases.output.cases[0].ref.link, `${CRM}/main.aspx?etn=incident&pagetype=entityrecord&id=${GUID}`);
    assert.match(pathsTo("incidents")[0], /^incidents\?\$select=incidentid,title,ticketnumber,qnbn_ticketnumber,.*_customerid_value,_parentcaseid_value&\$filter=qnbn_ticketnumber ne null and statecode eq 0/);
    await TELECOM_HANDLERS.query_crm({ action: "products" }, ctx);
    assert.match(pathsTo("products")[0], /^products\?\$select=productid,name,productnumber,price,description,statecode/);
    assert.equal(qnbnDynamics.links().lists.tickets, `${CRM}/main.aspx?pagetype=entitylist&etn=incident`);
    assert.equal(await qnbnDynamics.recordUrl("ticket", "TT-26-30002"), `${CRM}/main.aspx?pagetype=entityrecord&etn=incident&id=${GUID}`);
    assert.ok(calls.some((x) => x.path === "incidents?$select=incidentid&$filter=qnbn_ticketnumber eq 'TT-26-30002'&$top=1"));
    assert.equal(qnbnDynamics.link("incident", GUID), `${CRM}/main.aspx?etn=incident&pagetype=entityrecord&id=${GUID}`);
    const found = await designerData.rows("cases", { edition: "telecom", force: true });
    assert.equal(found.rows[0].recipient, "client:ACC-OOREDOO");
    assert.equal(found.rows[0].link, `${CRM}/main.aspx?pagetype=entityrecord&etn=incident&id=${GUID}`);
    assert.match(pathsTo("incidents").at(-1), /_customerid_value ne null&\$expand=customerid_account\(\$select=qnbn_clientid\)/);
    assert.equal(calls.filter((x) => /^qnbn_(cases|opportunities|products|entitlements|pricelists)[?(]/.test(x.path)).length, 0, "no stand-in is asked for");
  } finally {
    Object.assign(config.dynamics, saved);
    respond = () => ({ value: [] });
  }
});

// ---------- the setup: views, forms and the dry run ----------
const fieldsOf = (layout) => new Set([...(layout.header ?? []), ...layout.tabs.flatMap((t) => t.columns.flatMap(([, sections]) => sections.flatMap((s) => s.items.filter((i) => i.kind === "field").map((i) => i.name))))]);
const gridsOf = (layout) => layout.tabs.flatMap((t) => t.columns.flatMap(([, sections]) => sections.flatMap((s) => s.items.filter((i) => i.kind === "grid"))));
const STANDARD_ONLY = ["incident", "opportunity", "product", "pricelevel", "productpricelevel", "entitlement"];

test("the case, entitlement and catalogue views move to the stand-ins: FetchXML, columns and choice values", () => {
  const majors = dvo.viewFor({ name: "QNBN · Major incidents", entity: "incident", primary: "incidentid", description: "x", fetchxml: `<fetch version="1.0" mapping="logical"><entity name="incident"><attribute name="title" /><attribute name="qnbn_majorincident" /><attribute name="ticketnumber" /><attribute name="statecode" /><order attribute="createdon" descending="true" /><filter type="and"><condition attribute="qnbn_majorincident" operator="not-null" /><condition attribute="parentcaseid" operator="null" /></filter></entity></fetch>`, columns: [["title", 380], ["qnbn_majorincident", 120], ["ticketnumber", 100], ["statecode", 90]] });
  assert.deepEqual([majors.entity, majors.primary], ["qnbn_case", "qnbn_caseid"]);
  assert.equal(majors.fetchxml, `<fetch version="1.0" mapping="logical"><entity name="qnbn_case"><attribute name="qnbn_title" /><attribute name="qnbn_majorincident" /><attribute name="statecode" /><order attribute="createdon" descending="true" /><filter type="and"><condition attribute="qnbn_majorincident" operator="not-null" /><condition attribute="qnbn_parentcase" operator="null" /></filter></entity></fetch>`);
  assert.deepEqual(majors.columns, [["qnbn_title", 380], ["qnbn_majorincident", 120], ["statecode", 90]], "a column with no stand-in is left out");
  const ent = dvo.viewFor({ name: "e", entity: "entitlement", primary: "entitlementid", fetchxml: `<fetch><entity name="entitlement"><attribute name="name" /><attribute name="customerid" /><filter type="and"><condition attribute="statecode" operator="eq" value="1" /><condition attribute="name" operator="like" value="MSFA-%" /></filter></entity></fetch>`, columns: [["name", 200], ["customerid", 200]] });
  assert.match(ent.fetchxml, /<condition attribute="statecode" operator="eq" value="0" \/><condition attribute="qnbn_name" operator="like" value="MSFA-%" \/>/);
  assert.deepEqual(ent.columns, [["qnbn_name", 200], ["qnbn_account", 200]]);
  const views = dataverseViews([]);
  assert.deepEqual(views.map((v) => v.entity), ["qnbn_opportunity", "qnbn_opportunity", "qnbn_pricelist", "qnbn_pricelistitem"]);
  const account = { name: "QNBN · Clients", entity: "account", fetchxml: "<fetch />", columns: [["name", 1]] };
  assert.equal(dvo.viewFor(account), account, "views on accounts and QNBN's tables stay as they are");
});

test("the forms move too: QNBN Case on the stand-in, the Client 360's grids, and every form builds from the definitions", () => {
  const forms = dataverseForms();
  for (const f of forms) {
    assert.ok(!STANDARD_ONLY.includes(f.entity), `${f.name} on ${f.entity}`);
    for (const g of gridsOf(f)) assert.ok(!STANDARD_ONLY.includes(g.entity), `${f.name}: grid ${g.id} on ${g.entity}`);
    assert.doesNotThrow(() => buildFormXml(f, { meta: (name) => dryMeta(f.entity).get(name), viewId: () => GUID }), `${f.entity} · ${f.name}: every field is defined`);
  }
  const kase = forms.find((f) => f.name === "QNBN Case");
  assert.equal(kase.entity, "qnbn_case");
  const fields = fieldsOf(kase);
  for (const name of ["qnbn_title", "qnbn_ticketnumber", "qnbn_account", "qnbn_casekind", "qnbn_priority", "qnbn_origin", "qnbn_fibreservice", "qnbn_parentcase", "qnbn_description", "qnbn_resolution", "qnbn_resolvedon", "statuscode"]) assert.ok(fields.has(name), `QNBN Case: ${name}`);
  for (const name of ["title", "customerid", "caseorigincode", "parentcaseid", "entitlementid", "description"]) assert.ok(!fields.has(name), `QNBN Case: no ${name}`);
  assert.deepEqual(gridsOf(kase).map((g) => [g.relationship, g.entity]), [["qnbn_qnbn_case_qnbn_case_parentcase", "qnbn_case"]]);
  const client360 = forms.find((f) => f.name === "QNBN Client 360");
  const grids = Object.fromEntries(gridsOf(client360).map((g) => [g.id, [g.relationship, g.entity]]));
  assert.deepEqual(grids.cases_grid, ["qnbn_account_qnbn_case_account", "qnbn_case"]);
  assert.deepEqual(grids.entitlements_grid, ["qnbn_account_qnbn_entitlement_account", "qnbn_entitlement"]);
  assert.deepEqual(grids.contacts_grid, ["contact_customer_accounts", "contact"], "standard relationships stay");
  assert.ok(fieldsOf(client360).has("qnbn_pricelist") && !fieldsOf(client360).has("defaultpricelevelid"), "the account's price list");
  const fibre = forms.find((f) => f.entity === "qnbn_fibreservice");
  assert.deepEqual(gridsOf(fibre).find((g) => g.id === "cases_grid").relationship, "qnbn_qnbn_fibreservice_qnbn_case_fibreservice");
  assert.equal(NEW_FORMS.find((f) => f.name === "QNBN Case").entity, "incident", "the Dynamics 365 flavour's own layouts are untouched");
});

test("the dry run answers like an empty environment, prints only what would change and sends nothing", async () => {
  const lines = [];
  const dv = dryClient("https://dry.example", { log: (line) => lines.push(line) });
  await assert.rejects(dv.get("EntityDefinitions(LogicalName='qnbn_case')?$select=LogicalName"), (error) => error.status === 404);
  assert.deepEqual(await dv.list("accounts?$select=accountid"), []);
  await dv.request("POST", "EntityDefinitions(LogicalName='qnbn_case')/Keys", { body: { SchemaName: "qnbn_TicketNumberKey", DisplayName: { LocalizedLabels: [{ Label: "QNBN ticket" }] }, KeyAttributes: ["qnbn_ticketnumber"] } });
  assert.equal((await dv.get("EntityDefinitions(LogicalName='qnbn_case')/Keys?$select=SchemaName,KeyAttributes,EntityKeyIndexStatus")).value[0].EntityKeyIndexStatus, "Active");
  assert.equal(lines.length, 1, "reads are counted, not printed");
  assert.match(lines[0], /POST\s+EntityDefinitions\(LogicalName='qnbn_case'\)\/Keys\s+\{ qnbn_TicketNumberKey · "QNBN ticket" · key on qnbn_ticketnumber \}/);
  assert.deepEqual(dv.counts, { reads: 3, writes: 1 });
  assert.match(describeBody({ name: "QNBN Network Operations", uniquename: "qnbn_NetworkOperations", webresourceid: GUID, clienttype: 4, formfactor: 1, navigationtype: 0, description: "x" }), /^\{ QNBN Network Operations · qnbn_NetworkOperations … 7 fields \}$/);
  for (const s of sampleRequests(NOW)) assert.doesNotMatch(s.dataverse.path, /^(incidents|opportunities|entitlements|pricelevels|products)\b|CloseIncident|WinOpportunity/, s.what);
});

test("the setup script's dry run lists the schema requests (Dataverse only) and contacts nothing", () => {
  const env = { ...process.env, QNBN_INVENTORY_FILE: `${TMP}-dry-inventory.json` };
  delete env.D365_SERVICE_URL;
  delete env.D365_SALES_URL;
  delete env.NODE_TEST_CONTEXT;
  const run = spawnSync(process.execPath, ["--import", "data:text/javascript,globalThis.fetch=()=>{throw new Error('network blocked in the dry run')}", "scripts/qnbn-d365.js", "--setup", "--app", "--seed", "--dry", "--dataverse", "--service", "https://dry-run.crm.dynamics.com"], { cwd: path.join(import.meta.dirname, ".."), env, encoding: "utf8", timeout: 120_000 });
  assert.equal(run.status, 0, run.stderr || run.stdout.slice(-2000));
  const out = run.stdout;
  assert.doesNotMatch(out, /FAIL|WARN|network blocked/);
  for (const expected of [
    /POST\s+transactioncurrencies\s+\{ Qatari Riyal \}/,
    /POST\s+solutions\s+\{ QNBN Network Operations \(AI Workforce\) · QnbnNetworkOperations \}/,
    ...["qnbn_Case · \"QNBN Case\"", "qnbn_Opportunity · \"QNBN Opportunity\"", "qnbn_Product · \"QNBN Product\"", "qnbn_PriceList · \"QNBN Price List\"", "qnbn_PriceListItem · \"QNBN Price List Item\"", "qnbn_Entitlement · \"Support Entitlement\"", "qnbn_FibreService", "qnbn_SparePart"].map((t) => new RegExp(`POST\\s+EntityDefinitions\\s+\\{ ${t.replace(/[()]/g, "\\$&")}`)),
    /POST\s+EntityDefinitions\(LogicalName='qnbn_case'\)\/Attributes\s+\{ qnbn_TicketNumber · "QNBN ticket"/,
    /POST\s+EntityDefinitions\(LogicalName='qnbn_case'\)\/Attributes\s+\{ qnbn_CaseKind · "QNBN case kind"/,
    /POST\s+EntityDefinitions\(LogicalName='qnbn_case'\)\/Attributes\s+\{ qnbn_Resolution · "Resolution"/,
    /POST\s+RelationshipDefinitions\s+\{ qnbn_account_qnbn_case_account · lookup qnbn_Account \(qnbn_case → account\)/,
    /POST\s+RelationshipDefinitions\s+\{ qnbn_qnbn_case_qnbn_case_parentcase · lookup qnbn_ParentCase \(qnbn_case → qnbn_case\)/,
    /POST\s+RelationshipDefinitions\s+\{ qnbn_qnbn_fibreservice_qnbn_case_fibreservice/,
    /POST\s+EntityDefinitions\(LogicalName='qnbn_case'\)\/Keys\s+\{ qnbn_TicketNumberKey · "QNBN ticket" · key on qnbn_ticketnumber \}/,
    /POST\s+UpdateStateValue\s+\{ qnbn_case\.statecode 1 "Resolved" \}/,
    /POST\s+UpdateOptionValue\s+\{ qnbn_opportunity\.statuscode 2 "Won"/,
    /AddPrivilegesRole\s+\{ \d{2,} privileges \}/,
    /POST\s+savedqueries\s+\{ QNBN · Open trouble tickets · on qnbn_case/,
    /POST\s+savedqueries\s+\{ QNBN · Support entitlements · on qnbn_entitlement/,
    /POST\s+savedqueries\s+\{ QNBN · Fibre pipeline · on qnbn_opportunity/,
    /POST\s+systemforms\s+\{ QNBN Case · on qnbn_case/,
    /POST\s+systemforms\s+\{ QNBN Client 360 · on account/,
    /POST\s+webresourceset\?\$select=webresourceid\s+\{ qnbn_\/brand\/qnbn-favicon\.png/,
    /POST\s+systemforms\?\$select=formid\s+\{ QNBN · Network operations/,
    /POST\s+appmodules\s+\{ QNBN Network Operations · qnbn_NetworkOperations/,
    /POST\s+sitemaps\s+\{ qnbn_NetworkOperations/,
    /PATCH\s+qnbn_products\(qnbn_productnumber='QNBN-P2P-2'\)/,
    /requests would change the environment, after \d+ reads .*nothing was sent/,
    /trouble ticket: POST incidents → POST qnbn_cases/,
    /a case resolved: POST CloseIncident → PATCH qnbn_cases\(qnbn_ticketnumber='CMP-/,
    /opportunity won: POST WinOpportunity → PATCH qnbn_opportunities\(/,
    /trouble tickets \(\d+ new of \d+\): \d+\/\d+/,
    /fibre pipeline \(\d+ new\)/,
  ]) assert.match(out, expected);
  assert.doesNotMatch(out, /LogicalName='(incident|opportunity|product|pricelevel|entitlement)'/, "no standard table is created or changed");
  assert.match(out, /Sales: https:\/\/dry-run\.crm\.dynamics\.com/, "the pipeline goes to the same environment");
});
