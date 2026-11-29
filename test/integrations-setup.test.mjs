// Admin › Integrations, the guided setup of a customer's own Dynamics 365 and Microsoft Fabric: the request to their
// administrators names the app's identity and what it uses, a view's link is read, an environment's readiness is worked
// out from its metadata and prepared, production is refused, and a saved data source is a list the Designer reads. The
// Dynamics 365 modules (Field Service, the finance and operations apps, Business Central …) are switched on, checked
// where they live and read as lists; one switched off says so. Nothing here reaches Azure: Dataverse, finance and
// operations, Business Central and the Eventhouse are stand-ins answering from memory; every file is temporary.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

for (const [key, value] of Object.entries({ ACS_ENDPOINT: "https://acs.example.invalid", VOICELIVE_ENDPOINT: "https://ai.example.invalid", EMBEDDING_ENDPOINT: "https://ai.example.invalid", SEARCH_ENDPOINT: "https://search.example.invalid", CHAT_DEPLOYMENT: "" })) process.env[key] ??= value;
for (const key of ["D365_SERVICE_URL", "D365_SALES_URL", "D365_CONTACT_CENTER_URL", "D365_READ_URL", "FABRIC_QUERY_URI", "FABRIC_DATABASE", "FABRIC_DATABASE_TELECOM", "SQL_SERVER", "SQL_DATABASE"]) delete process.env[key];
const CLIENT = "4f1d2c3b-aaaa-4bbb-8ccc-0123456789ab";
const TENANT = "d3d3d3d3-d3d3-4d3d-8d3d-d3d3d3d3d3d3";
const tmp = (name) => path.join(os.tmpdir(), `integrations-setup-${process.pid}-${name}.json`);
const FILES = { INTEGRATIONS_FILE: tmp("integrations"), DESIGNER_CACHE_FILE: tmp("designer-cache"), INDUSTRY_FILE: tmp("industry"), SETTINGS_FILE: tmp("settings"), ACCESS_FILE: tmp("access") };
Object.assign(process.env, FILES, { AZURE_CLIENT_ID: CLIENT, AZURE_TENANT_ID: TENANT });
process.on("exit", () => {
  for (const f of Object.values(FILES)) fs.rmSync(f, { force: true });
});
// Anything that tries the network fails the test that caused it.
globalThis.fetch = async (url) => {
  throw new Error(`no network in these tests: ${url}`);
};

const { config } = await import("../server/config.js");
const { integrationSettings } = await import("../server/integration-settings.js");
const { integrationSetup } = await import("../server/integration-setup.js");
const { APP_ROLE, dataversePlan, fabricPlan } = await import("../server/integration-requirements.js");
const { checkDataverse, environmentKind, prepareSteps, readDataverse } = await import("../server/integration-dataverse.js");
const { checkFabric, fabricSteps } = await import("../server/integration-fabric.js");
const { capFetch, fetchColumns, parseViewLink, sourceClients } = await import("../server/integration-sources.js");
const { moduleState } = await import("../server/integration-modules.js");
const { designerData, sourcesFor } = await import("../server/designer-data.js");
const { checkScenario, designer } = await import("../server/designer.js");
await integrationSettings.load();
await designer.loadCache();
const admin = { kind: "presenter", name: "Global Admin" };
const SANDBOX = "https://contoso-sandbox.crm4.dynamics.com";
const VIEW_ID = "00000000-0000-0000-00aa-000010001029";
integrationSetup.wait = async () => {};

/**
 * A Dataverse environment in memory, answering the Web API requests the setup makes: its tables (columns, keys),
 * solutions, queues, case categories, currencies and the app's user and roles. What the setup creates is added to it.
 */
function fakeDataverse({ orgType = "CustomerTest", tables = {}, solutions = [], queues = [], currency = false, roles = ["System Administrator"], views = {}, rows = {}, refuse = [] } = {}) {
  const state = { tables: structuredClone(tables), solutions: new Set(solutions.map((s) => s.toLowerCase())), queues: new Set(queues), subjects: [], currency, roles: [...roles], appRoles: [], options: {}, writes: [] };
  const USER = "11111111-1111-4111-8111-111111111111";
  const label = (text) => ({ UserLocalizedLabel: { Label: text } });
  const missing = (what) => Object.assign(new Error(`${what} does not exist`), { status: 404 });
  const table = (logical) => state.tables[logical] ?? null;
  const names = (filter, field) => [...decodeURIComponent(filter).matchAll(new RegExp(`${field} eq '([^']+)'`, "g"))].map((m) => m[1]);
  function answer(method, p, body) {
    let m;
    if (method !== "GET") {
      state.writes.push({ method, path: p, body });
      if (p === "EntityDefinitions") state.tables[body.SchemaName.toLowerCase()] = { set: `${body.SchemaName.toLowerCase()}s`, schema: body.SchemaName, columns: { [body.PrimaryNameAttribute]: { type: "String" } }, keys: [] };
      else if ((m = /^EntityDefinitions\(LogicalName='([^']+)'\)\/Attributes$/.exec(p))) table(m[1]).columns[body.SchemaName.toLowerCase()] = { type: body.AttributeType };
      else if ((m = /^EntityDefinitions\(LogicalName='([^']+)'\)\/Keys$/.exec(p))) table(m[1]).keys.push({ attributes: body.KeyAttributes, status: "Active" });
      else if (p === "RelationshipDefinitions") table(body.ReferencingEntity).columns[body.Lookup.SchemaName.toLowerCase()] = { type: "Lookup" };
      else if (p === "solutions") state.solutions.add(body.uniquename.toLowerCase());
      else if (p === "queues") state.queues.add(body.name);
      else if (p === "transactioncurrencies") state.currency = true;
      else if (p === "InsertOptionValue") (state.options[`${body.EntityLogicalName}.${body.AttributeLogicalName}`] ??= []).push(body.Value);
      else if (p.startsWith("subjects")) {
        const id = `subject-${state.subjects.length + 1}`;
        state.subjects.push({ subjectid: id, title: body.title, _parentsubject_value: /\(([^)]+)\)/.exec(body["parentsubject@odata.bind"] ?? "")?.[1] ?? null });
        return { subjectid: id, id };
      } else if (p === "roles") state.appRoles.push(body.name);
      else if (/systemuserroles_association\/\$ref$/.test(p)) state.roles.push(APP_ROLE);
      return { id: "22222222-2222-4222-8222-222222222222" };
    }
    if (p === "WhoAmI") return { UserId: USER };
    if (p.startsWith("RetrieveCurrentOrganization")) {
      if (orgType === null) throw missing("RetrieveCurrentOrganization");
      return { Detail: { OrganizationType: orgType, FriendlyName: "Contoso sandbox", Geo: "EMEA", OrganizationVersion: "9.2.25111.1" } };
    }
    if ((m = /^EntityDefinitions\?\$select=[^&]+&\$filter=(.+)$/.exec(p))) return { value: names(m[1], "LogicalName").filter(table).map((n) => ({ LogicalName: n, EntitySetName: table(n).set ?? `${n}s`, SchemaName: table(n).schema ?? n })) };
    if ((m = /^EntityDefinitions\(LogicalName='([^']+)'\)\/Attributes\(LogicalName='([^']+)'\)\/Microsoft\.Dynamics\.CRM\.PicklistAttributeMetadata/.exec(p))) return { OptionSet: { Options: (state.options[`${m[1]}.${m[2]}`] ?? []).map((Value) => ({ Value })) } };
    if ((m = /^EntityDefinitions\(LogicalName='([^']+)'\)\/Attributes\(LogicalName='([^']+)'\)/.exec(p))) {
      if (!table(m[1])?.columns[m[2]]) throw missing(m[2]);
      return { LogicalName: m[2] };
    }
    if ((m = /^EntityDefinitions\(LogicalName='([^']+)'\)\/Attributes\?/.exec(p))) {
      if (!table(m[1])) throw missing(m[1]);
      return { value: Object.entries(table(m[1]).columns).map(([n, a]) => ({ LogicalName: n, AttributeType: a.type ?? "String", DisplayName: label(a.label ?? n) })) };
    }
    if ((m = /^EntityDefinitions\(LogicalName='([^']+)'\)\/Keys/.exec(p))) return { value: (table(m[1])?.keys ?? []).map((k) => ({ KeyAttributes: k.attributes, EntityKeyIndexStatus: k.status })) };
    if ((m = /^EntityDefinitions\(LogicalName='([^']+)'\)\?\$select=/.exec(p))) {
      const t = table(m[1]);
      if (!t) throw missing(m[1]);
      return { LogicalName: m[1], EntitySetName: t.set ?? `${m[1]}s`, SchemaName: t.schema ?? m[1], PrimaryIdAttribute: t.primaryId ?? `${m[1]}id`, PrimaryNameAttribute: t.primaryName ?? "name", DisplayName: label(t.label ?? m[1]), DisplayCollectionName: label(t.plural ?? `${t.label ?? m[1]}s`) };
    }
    if (p.startsWith("publishers?")) return { value: [] };
    if (p.startsWith("solutions?")) return { value: names(p, "uniquename").filter((n) => state.solutions.has(n.toLowerCase())).map((uniquename) => ({ uniquename, solutionid: "s" })) };
    if (p.startsWith("queues?")) return { value: names(p, "name").filter((n) => state.queues.has(n)).map((name) => ({ name, queueid: "q" })) };
    if (p.startsWith("subjects?")) return { value: state.subjects };
    if (p.startsWith("transactioncurrencies?")) return { value: state.currency ? [{ transactioncurrencyid: "c" }] : [] };
    if (p.startsWith("systemusers?")) return { value: [{ systemuserid: USER }] };
    if (p.startsWith(`systemusers(${USER})/systemuserroles_association`)) return { value: state.roles.includes(APP_ROLE) ? [{ roleid: "r" }] : [] };
    if (p.startsWith(`systemusers(${USER})`)) return { fullname: "AI Workforce app", applicationid: CLIENT, systemuserroles_association: state.roles.map((name) => ({ name })) };
    if (p.startsWith("businessunits?")) return { value: [{ businessunitid: "33333333-3333-4333-8333-333333333333" }] };
    if (p.startsWith("roles?")) return { value: names(p, "name").filter((n) => state.appRoles.includes(n)).map(() => ({ roleid: "44444444-4444-4444-8444-444444444444" })) };
    if (p.startsWith("privileges?")) return { value: names(p, "name").map((name, i) => ({ privilegeid: `p${i}`, name })) };
    if ((m = /^(savedqueries|userqueries)\(([^)]+)\)/.exec(p))) {
      const v = views[m[2]];
      if (!v || (v.type ?? "savedqueries") !== m[1]) throw missing(`view ${m[2]}`);
      return v;
    }
    if ((m = /^([a-z_0-9]+)\?(fetchXml|\$select)=/.exec(p))) {
      // A table the app's security role may not read.
      if (refuse.includes(m[1])) throw Object.assign(new Error(`GET /${m[1]}: HTTP 403 Principal user is missing prvRead${m[1].replace(/s$/, "")} privilege`), { status: 403 });
      return { value: rows[m[1]] ?? [] };
    }
    throw new Error(`the stand-in has no answer for ${method} ${p}`);
  }
  const request = async (method, p, { body } = {}) => answer(method, p, body);
  return { url: SANDBOX, api: `${SANDBOX}/api/data/v9.2`, state, request, get: (p) => request("GET", p), post: (p, body) => request("POST", p, { body }), patch: (p, body) => request("PATCH", p, { body }), list: async (p) => (await request("GET", p)).value ?? [] };
}

/** An environment with the standard Dynamics 365 tables and a little of what the hotel edition adds. */
const hotelSandbox = (extra = {}) =>
  fakeDataverse({
    tables: {
      contact: { columns: { fullname: {}, thur_guestid: {} }, keys: [{ attributes: ["thur_guestid"], status: "Active" }] },
      incident: { columns: { title: {}, thur_missionid: {} }, keys: [] },
      phonecall: { columns: { subject: {} } },
      task: { columns: { subject: {} } },
      account: { columns: { name: {}, industrycode: { type: "Picklist" } }, keys: [] },
    },
    solutions: ["AlThurayaConcierge"],
    currency: true,
    ...extra,
  });

test("the request to the administrators names the app's identity, a non-production environment and what the app uses", () => {
  const d365 = integrationSetup.request("dynamics");
  assert.match(d365.text, new RegExp(`App \\(client\\) ID ${CLIENT} in tenant ${TENANT}`));
  assert.match(d365.text, /Sandbox environment/);
  assert.match(d365.text, /Please do not give the app a production environment/);
  assert.match(d365.text, /Security role: System Administrator, in this environment only/);
  // Every table the edition's plan uses or adds is named, from the code's own definitions.
  const plan = dataversePlan({ edition: "hospitality", roles: ["service", "sales"] });
  for (const c of plan.components.filter((x) => x.type === "standard" || x.type === "table")) assert.ok(d365.text.includes(`(${c.logical ?? c.table.logical}`), `${c.logical ?? c.table.logical} is listed`);
  assert.match(d365.text, /Guest Booking \(cr9ef_guestbooking, 58 columns\)/);
  assert.match(d365.text, /Contact \(contact, 13 columns added\)/);
  assert.ok(d365.mailto.startsWith("mailto:?subject=Request%3A%20a%20non-production%20Dynamics%20365"));

  const fabric = integrationSetup.request("fabric");
  assert.match(fabric.text, new RegExp(`\\.add database \\['WorkforceOps'\\] viewers \\('aadapp=${CLIENT};${TENANT}'\\)`));
  assert.match(fabric.text, /ingestors/);
  assert.match(fabric.text, /Query URI .* Ingestion URI/);
  for (const t of fabricPlan("database").tables) assert.ok(fabric.text.includes(t.name), `${t.name} is listed`);
});

test("a Dynamics 365 link gives its environment, table and view; a record's link or another site's is refused", () => {
  assert.deepEqual(parseViewLink(`${SANDBOX}/main.aspx?appid=5e4ff4f1&pagetype=entitylist&etn=incident&viewid=%7B${VIEW_ID.toUpperCase()}%7D&viewType=1039`), { url: SANDBOX, entity: "incident", viewId: VIEW_ID, viewType: "savedquery" });
  assert.equal(parseViewLink(`${SANDBOX}/main.aspx?pagetype=entitylist&etn=account&viewid=${VIEW_ID}&viewType=4230`).viewType, "userquery", "a personal view");
  assert.equal(parseViewLink(`https://contoso.crm.dynamics.com/main.aspx#etn=contact&pagetype=entitylist&viewid={${VIEW_ID}}`).entity, "contact", "an older link, after the #");
  assert.deepEqual(parseViewLink(`${SANDBOX}/main.aspx?pagetype=entitylist&etn=account`), { url: SANDBOX, entity: "account", viewId: null, viewType: null });
  assert.throws(() => parseViewLink(`${SANDBOX}/main.aspx?pagetype=entityrecord&etn=account&id=${VIEW_ID}`), /opens one record/);
  assert.throws(() => parseViewLink("https://evil.example.com/main.aspx?etn=account&viewid=x"), /not a Dynamics 365 address/);
  assert.throws(() => parseViewLink(`${SANDBOX}/main.aspx?pagetype=entitylist&viewid=${VIEW_ID}`), /names no table/);
  // The view's own columns and those of an aliased related table; at most 400 rows are read.
  const xml = `<fetch version="1.0" mapping="logical"><entity name="incident"><attribute name="title" /><attribute name="prioritycode" /><link-entity name="contact" from="contactid" to="primarycontactid" alias="pc"><attribute name="emailaddress1" /></link-entity><link-entity name="account" from="accountid" to="customerid"><attribute name="name" /></link-entity></entity></fetch>`;
  assert.deepEqual(fetchColumns(xml), { entity: "incident", own: ["title", "prioritycode"], linked: [{ alias: "pc", entity: "contact", name: "emailaddress1" }], skipped: 1, all: false });
  assert.match(capFetch(xml), /^<fetch count="400" version="1.0"/);
  assert.match(capFetch(xml.replace("<fetch ", '<fetch top="25" ')), /top="25"/);
  assert.throws(() => fetchColumns(`<fetch aggregate="true"><entity name="incident" /></fetch>`), /aggregate/);
});

test("readiness: what an environment has and lacks, from its metadata; preparing adds the rest and it is ready", async () => {
  const dv = hotelSandbox();
  const { plan, snapshot } = await readDataverse(dv, { edition: "hospitality", roles: ["service"], clientId: CLIENT, appRole: APP_ROLE });
  const { items, summary } = checkDataverse(plan, snapshot);
  const item = (id) => items.find((i) => i.id === id);
  assert.equal(item("environment").status, "ok");
  assert.match(item("environment").detail, /Sandbox · region EMEA/);
  assert.equal(item("table:cr9ef_guestbooking").status, "missing", "the GuestBooking table is the app's to add");
  assert.equal(item("columns:contact").status, "partial");
  assert.ok(item("columns:contact").missing.includes("thur_loyaltytier") && !item("columns:contact").missing.includes("thur_guestid"));
  assert.equal(item("columns:incident").status, "ok");
  assert.equal(item("key:contact.thur_guestid").status, "ok");
  assert.equal(item("key:incident.thur_missionid").status, "missing");
  assert.equal(item("solution:althurayaconcierge").status, "ok");
  assert.equal(item("currency").status, "ok");
  assert.equal(item("queues").status, "missing");
  assert.equal(summary.ready, false);
  const steps = prepareSteps(plan, items, { clientId: CLIENT });
  const ids = steps.map((s) => s.id);
  assert.ok(ids.indexOf("table:cr9ef_guestbooking") < ids.indexOf("columns:cr9ef_guestbooking"), "a table before its columns");
  assert.deepEqual(steps.find((s) => s.id === "columns:cr9ef_guestbooking").needs, ["table:cr9ef_guestbooking"]);
  assert.ok(!ids.includes("columns:incident") && !ids.includes("currency"), "nothing that is there already");
  assert.equal(ids.at(-1), "publish");

  // An environment without the Dynamics 365 apps: a standard table is the administrator's to add; Telecommunications
  // then uses QNBN's own tables in its place.
  const bare = fakeDataverse({ tables: { contact: { columns: {} }, account: { columns: { industrycode: { type: "Picklist" } } }, phonecall: { columns: {} }, task: { columns: {} } } });
  const hotel = checkDataverse(...Object.values(await readDataverse(bare, { edition: "hospitality", roles: ["service"], clientId: CLIENT, appRole: APP_ROLE })));
  assert.equal(hotel.items.find((i) => i.id === "standard:incident").status, "blocked");
  assert.match(hotel.items.find((i) => i.id === "standard:incident").detail, /install Dynamics 365 Customer Service/);
  assert.equal(hotel.items.find((i) => i.id === "columns:incident").fix, "admin");
  const telecom = await readDataverse(bare, { edition: "telecom", roles: ["service"], clientId: CLIENT, appRole: APP_ROLE });
  assert.equal(telecom.plan.flavour, "dataverse");
  assert.ok(checkDataverse(telecom.plan, telecom.snapshot).items.some((i) => i.id === "table:qnbn_case" && i.status === "missing"));

  // Fabric: the tables and functions the app needs, and the commands that add them.
  const fplan = fabricPlan("database");
  const fcheck = checkFabric(fplan, { who: { name: "AI Workforce app" }, tables: new Map([["Telemetry", new Set(["Timestamp", "AssetId"])]]), functions: new Set(["HotelDayStart"]), streaming: false, roles: ["Database Viewer"], errors: [] });
  assert.equal(fcheck.items.find((i) => i.id === "table:Telemetry").status, "partial");
  assert.equal(fcheck.items.find((i) => i.id === "table:Missions").status, "missing");
  assert.equal(fcheck.items.find((i) => i.id === "roles").status, "warning", "the app can't stream without the ingestor role");
  const commands = fabricSteps(fplan, fcheck.items, "HotelOps").map((s) => s.csl);
  assert.equal(commands[0], ".alter database ['HotelOps'] policy streamingingestion enable");
  assert.ok(commands.some((c) => c.startsWith(".create-merge table Missions (")));
  assert.ok(!commands.some((c) => /HotelDayStart\(\) \{/.test(c)), "a function that is there is left alone");

  // In the app: the check, then a preparation (a sandbox, which Dataverse says is not production), then ready.
  await integrationSettings.save("dynamics", { service: SANDBOX }, admin);
  integrationSetup.clients.dynamics = () => dv;
  const before = await integrationSetup.check("dynamics", "service");
  assert.equal(before.ok, true);
  assert.equal(before.summary.ready, false);
  const job = await integrationSetup.prepare("dynamics", "service", admin);
  assert.equal(job.status, "running");
  await integrationSetup.settled("dynamics");
  const done = integrationSetup.job("dynamics");
  assert.equal(done.status, "done", done.steps.filter((s) => s.status !== "done").map((s) => `${s.label}: ${s.note}`).join(" | "));
  assert.ok(dv.state.writes.some((w) => w.path === "EntityDefinitions" && w.body.SchemaName === "cr9ef_GuestBooking"));
  assert.ok(dv.state.writes.some((w) => w.path === "PublishXml"));
  const after = integrationSetup.view().dynamics.targets[0].check;
  assert.equal(after.summary.ready, true, after.items.filter((i) => i.status !== "ok").map((i) => `${i.id} ${i.status}`).join(", "));
});

test("production is refused: Dataverse's environment type, else a 'not production' confirmation kept with the connection", async () => {
  await integrationSettings.save("dynamics", { service: SANDBOX }, admin);
  integrationSetup.clients.dynamics = () => hotelSandbox({ orgType: "Customer" });
  assert.deepEqual(environmentKind("Customer"), { type: "Customer", label: "Production", production: true, readable: true });
  assert.equal(environmentKind(5).label, "Sandbox", "the numeric type too");
  await assert.rejects(integrationSetup.prepare("dynamics", "service", admin), (e) => e.status === 409 && e.production === true && /Production environment: the app prepares only a dedicated non-production/.test(e.message));
  await assert.rejects(integrationSetup.confirmNonProduction("dynamics", "service", admin), /can't be marked as not production/);

  // Dataverse doesn't say: an administrator confirms first, and the confirmation is kept with that environment.
  const unknown = hotelSandbox({ orgType: null });
  integrationSetup.clients.dynamics = () => unknown;
  await assert.rejects(integrationSetup.prepare("dynamics", "service", admin), (e) => e.status === 409 && e.needsConfirmation === true);
  const { nonProduction } = await integrationSetup.confirmNonProduction("dynamics", "service", admin);
  assert.equal(nonProduction.by, "Global Admin");
  const saved = JSON.parse(fs.readFileSync(FILES.INTEGRATIONS_FILE, "utf8"));
  assert.equal(saved.nonProduction[`dynamics ${SANDBOX}`].by, "Global Admin");
  await integrationSettings.save("dynamics", { service: SANDBOX, handoffs: "service" }, admin);
  assert.ok(integrationSettings.nonProduction("dynamics", SANDBOX), "saving the connection again keeps it");
  const job = await integrationSetup.prepare("dynamics", "service", admin);
  await integrationSetup.settled("dynamics");
  assert.ok(job.steps.length > 0);

  // Fabric can't say what a database is for: always confirmed first. Then the commands run in it.
  await integrationSettings.save("fabric", { queryUri: "https://trd-1.z5.kusto.fabric.microsoft.com", database: "HotelOps" }, admin);
  const sent = [];
  integrationSetup.clients.fabric = (queryUri, database) => ({
    database,
    query: async () => [{ who: { DisplayName: "AI Workforce app", FQN: `aadapp=${CLIENT}` } }],
    mgmt: async (csl) => {
      if (csl.startsWith(".show tables")) return [];
      if (csl.startsWith(".show functions")) return [];
      if (/schema as json/.test(csl)) return [{ DatabaseSchema: JSON.stringify({ Databases: { HotelOps: { Tables: {} } } }) }];
      if (/policy streamingingestion$/.test(csl)) return [{ Policy: "null" }];
      if (/principal roles/.test(csl)) return [{ Role: "Database Admin" }];
      sent.push(csl);
      return [];
    },
  });
  await assert.rejects(integrationSetup.prepare("fabric", "database", admin), (e) => e.status === 409 && /holds no production data/.test(e.message));
  await integrationSetup.confirmNonProduction("fabric", "database", admin);
  await integrationSetup.prepare("fabric", "database", admin);
  await integrationSetup.settled("fabric");
  assert.equal(integrationSetup.job("fabric").status, "done");
  assert.equal(sent[0], ".alter database ['HotelOps'] policy streamingingestion enable");
  assert.ok(sent.some((c) => c.startsWith(".create-merge table Missions (")) && sent.some((c) => /HotelMissions\(\)/.test(c)));
  await integrationSettings.reset("fabric");

  // Only a Global Administrator reaches any of the setup (integrations.manage is theirs alone).
  await import("../server/routes/integrations-setup.js");
  const { ADMIN_ONLY, readRuleFor, ruleFor } = await import("../server/access.js");
  for (const [method, url] of [["POST", "/api/integrations/setup/dynamics/prepare"], ["POST", "/api/integrations/setup/fabric/non-production"], ["POST", "/api/integrations/setup/sources"], ["DELETE", "/api/integrations/setup/sources/ds_open_cases"]]) assert.equal(ruleFor(method, url).permission, "integrations.manage", `${method} ${url}`);
  assert.equal(readRuleFor("/api/integrations/setup/dynamics/request").permission, "integrations.manage");
  assert.ok(ADMIN_ONLY.has("integrations.manage"));
});

test("a data source added by a view's link is a list the Designer's processes read, under a key that never changes", async () => {
  await integrationSettings.save("dynamics", { service: SANDBOX }, admin);
  const xml = `<fetch version="1.0" output-format="xml-platform" mapping="logical"><entity name="incident"><attribute name="title" /><attribute name="prioritycode" /><attribute name="createdon" /><attribute name="customerid" /><order attribute="createdon" descending="true" /><filter type="and"><condition attribute="statecode" operator="eq" value="0" /></filter><link-entity name="contact" from="contactid" to="primarycontactid" alias="pc"><attribute name="emailaddress1" /></link-entity></entity></fetch>`;
  const F = "@OData.Community.Display.V1.FormattedValue";
  const dv = fakeDataverse({
    tables: {
      incident: { set: "incidents", primaryId: "incidentid", primaryName: "title", label: "Case", plural: "Cases", columns: { incidentid: { type: "Uniqueidentifier" }, title: { label: "Case Title" }, prioritycode: { type: "Picklist", label: "Priority" }, createdon: { type: "DateTime", label: "Created On" }, customerid: { type: "Customer", label: "Customer" }, modifiedon: { type: "DateTime" } } },
      contact: { columns: { emailaddress1: { label: "Email" } } },
    },
    views: { [VIEW_ID]: { name: "Active Cases", fetchxml: xml, returnedtypecode: "incident" } },
    rows: {
      incidents: [
        { incidentid: "aaaaaaaa-0000-4000-8000-000000000001", title: "Fibre cut at West Bay", prioritycode: 1, [`prioritycode${F}`]: "High", createdon: "2026-11-20T10:00:00Z", _customerid_value: "c1", [`_customerid_value${F}`]: "Contoso Ltd", "pc.emailaddress1": "ops@contoso.test" },
        { incidentid: "aaaaaaaa-0000-4000-8000-000000000002", title: "Slow link in Lusail", prioritycode: 2, [`prioritycode${F}`]: "Normal", createdon: "2026-11-21T08:00:00Z", _customerid_value: "c2", [`_customerid_value${F}`]: "Fabrikam" },
      ],
    },
  });
  integrationSetup.clients.dynamics = () => dv;
  sourceClients.dynamics = () => dv;
  const link = `${SANDBOX}/main.aspx?appid=5e4ff4f1&pagetype=entitylist&etn=incident&viewid=%7B${VIEW_ID}%7D&viewType=1039`;

  const preview = await integrationSetup.preview({ system: "dynamics", kind: "view", link });
  assert.equal(preview.title, "Active Cases");
  assert.deepEqual(preview.fields.map((f) => [f.key, f.type]), [["title", "text"], ["prioritycode", "choice"], ["createdon", "date"], ["customerid", "text"], ["pc_emailaddress1", "text"]]);
  assert.equal(preview.total, 2);
  assert.deepEqual(preview.rows[0].values, { title: "Fibre cut at West Bay", prioritycode: "High", createdon: "2026-11-20", customerid: "Contoso Ltd", pc_emailaddress1: "ops@contoso.test" });
  await assert.rejects(integrationSetup.preview({ system: "dynamics", kind: "view", link: link.replace("contoso-sandbox", "contoso-prod") }), /not an environment connected in step 2/);

  const source = await integrationSetup.addSource({ system: "dynamics", kind: "view", link, name: "Open cases (sandbox)" }, admin);
  assert.equal(source.key, "ds_open_cases_san");
  assert.equal(source.storage, "file", "without Azure SQL set up, the app's local copy keeps it");
  assert.equal(JSON.parse(fs.readFileSync(FILES.DESIGNER_CACHE_FILE, "utf8")).sources[0].key, source.key);
  await assert.rejects(integrationSetup.addSource({ system: "dynamics", kind: "view", link, name: "open cases (SANDBOX)" }, admin), /already called/);
  for (const edition of ["hospitality", "telecom"]) {
    const listed = sourcesFor(edition).find((s) => s.key === source.key);
    assert.equal(listed?.system, "Dynamics 365", `${edition} lists it`);
    assert.deepEqual(listed.fields.find((f) => f.key === "prioritycode").operators, ["equals", "not_equals", "in", "is_empty", "not_empty"]);
  }
  // A process's Find step may name it; the app reads it while it runs connected to that environment.
  const { scenario } = checkScenario({ name: "Chase urgent cases", leadAgent: "concierge", trigger: { type: "manual" }, subject: { type: "none" }, steps: [{ id: "s1", type: "crm", agent: "concierge", title: "Find the urgent cases", source: source.key, filters: [{ field: "prioritycode", op: "equals", value: "High" }], limit: 5, capture: "Urgent cases", next: "", otherwise: "" }] }, "SC-ABC123");
  assert.equal(scenario.steps[0].source, source.key);
  assert.deepEqual(scenario.steps[0].filters, [{ field: "prioritycode", op: "equals", value: "High" }]);
  const running = config.dynamics.service;
  assert.equal(integrationSetup.view().dynamics.targets[0].running, false, "saved, not applied: the Designer can't read it yet");
  config.dynamics.service = SANDBOX;
  try {
    assert.equal(integrationSetup.view().dynamics.targets[0].running, true);
    const found = await designerData.query({ source: source.key, filters: scenario.steps[0].filters, limit: 5 }, { force: true });
    assert.equal(found.total, 1);
    assert.equal(found.system, "Dynamics 365");
    assert.equal(found.rows[0].name, "Fibre cut at West Bay");
    assert.equal(found.rows[0].link, `${SANDBOX}/main.aspx?pagetype=entityrecord&etn=incident&id=aaaaaaaa-0000-4000-8000-000000000001`);
  } finally {
    config.dynamics.service = running;
  }
  // Not connected to it: nothing stands in for the customer's own list, and the Find step is told why.
  const away = await designerData.query({ source: source.key, filters: [] }, { force: true });
  assert.equal(away.unavailable, true);
  assert.equal(away.total, 0);
  assert.match(away.note, /not among the Dynamics 365 environments the app runs with/);

  const renamed = await integrationSetup.updateSource(source.key, { name: "Open cases" }, admin);
  assert.equal(renamed.key, source.key, "renaming keeps the key");
  assert.equal(sourcesFor("hospitality").find((s) => s.key === source.key).label, "Open cases");
  await integrationSetup.removeSource(source.key);
  assert.equal(sourcesFor("hospitality").some((s) => s.key === source.key), false);
});

// ---------- the Dynamics 365 modules ----------
const OPERATIONS = "https://contoso.sandbox.operations.dynamics.com";
const BC_COMPANY = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
const httpError = (status, message) => Object.assign(new Error(message), { status, httpStatus: status });

/** A finance and operations environment in memory: its metadata service and OData entity sets (`refuse`: a 403). */
function fakeOperations({ entities = {}, companies = [{ LegalEntityId: "USMF", Name: "Contoso Entertainment System USA" }], refuse = [], rows = {}, unknownApp = false } = {}) {
  const calls = [];
  const byPublic = (name) => Object.values(entities).find((e) => e.publicName === name);
  const get = async (p) => {
    calls.push(p);
    if (unknownApp) throw httpError(401, "Finance and operations: HTTP 401");
    let m;
    if ((m = /^Metadata\/DataEntities\('([^']+)'\)$/.exec(p))) {
      const e = entities[m[1]];
      if (!e) throw httpError(404, "Finance and operations: HTTP 404");
      return { Name: m[1], PublicEntityName: e.publicName, PublicCollectionName: e.collection, DataServiceEnabled: e.odata !== false, IsReadOnly: false };
    }
    if (p === "Metadata/DataEntities") return { value: Object.entries(entities).map(([Name, e]) => ({ Name, PublicEntityName: e.publicName, PublicCollectionName: e.collection, DataServiceEnabled: e.odata !== false })) };
    if ((m = /^Metadata\/PublicEntities\('([^']+)'\)$/.exec(p))) return { Name: m[1], EntitySetName: byPublic(m[1]).collection, Properties: byPublic(m[1]).properties ?? [] };
    if ((m = /^data\/([A-Za-z0-9]+)\?/.exec(p))) {
      if (refuse.includes(m[1])) throw httpError(403, "Finance and operations: HTTP 403");
      return { value: m[1] === "LegalEntities" ? companies : (rows[m[1]] ?? []) };
    }
    throw new Error(`the stand-in has no answer for ${p}`);
  };
  return { calls, get, list: async (p) => (await get(p)).value ?? [], text: async () => "" };
}

const BC_METADATA = `<edmx:Edmx Version="4.0" xmlns:edmx="http://docs.oasis-open.org/odata/ns/edmx"><edmx:DataServices><Schema Namespace="Microsoft.NAV" xmlns="http://docs.oasis-open.org/odata/ns/edm">
<EntityType Name="vendor"><Key><PropertyRef Name="id" /></Key><Property Name="id" Type="Edm.Guid" Nullable="false" /><Property Name="number" Type="Edm.String" /><Property Name="displayName" Type="Edm.String" /></EntityType>
<EntityType Name="purchaseOrder"><Key><PropertyRef Name="id" /></Key><Property Name="id" Type="Edm.Guid" Nullable="false" /><Property Name="number" Type="Edm.String" MaxLength="20" /><Property Name="orderDate" Type="Edm.Date" /><Property Name="vendorName" Type="Edm.String" /><Property Name="totalAmountIncludingTax" Type="Edm.Decimal" Scale="Variable" /><Property Name="status" Type="Microsoft.NAV.purchaseOrderStatus" /><Property Name="lastModifiedDateTime" Type="Edm.DateTimeOffset" /></EntityType>
<EntityContainer Name="NAV"><EntitySet Name="vendors" EntityType="Microsoft.NAV.vendor" /><EntitySet Name="purchaseOrders" EntityType="Microsoft.NAV.purchaseOrder" /></EntityContainer></Schema></edmx:DataServices></edmx:Edmx>`;

/** A Business Central environment in memory: its companies, the tenant's environments, the API's $metadata and rows. */
function fakeBusinessCentral({ environments = [{ name: "Sandbox", type: "Sandbox" }, { name: "Production", type: "Production" }], refuse = [], rows = {} } = {}) {
  const calls = [];
  const get = async (p) => {
    calls.push(p);
    let m;
    if (p.startsWith("companies?")) return { value: [{ id: BC_COMPANY, name: "CRONUS", displayName: "CRONUS International Ltd." }] };
    if (p === "https://api.businesscentral.dynamics.com/environments/v1.2") return { value: environments };
    if ((m = /^companies\(([^)]+)\)\/([A-Za-z]+)\?/.exec(p))) {
      if (m[1] !== BC_COMPANY) throw httpError(404, "Business Central: HTTP 404");
      if (refuse.includes(m[2])) throw httpError(403, "Business Central: HTTP 403");
      return { value: rows[m[2]] ?? [] };
    }
    throw new Error(`the stand-in has no answer for ${p}`);
  };
  return { calls, get, list: async (p) => (await get(p)).value ?? [], text: async (p) => (p === "$metadata" ? BC_METADATA : "") };
}

test("Dynamics 365 modules: a read-only one is on at once, checked where it lives and read as a list; switched off, its lists say so", async () => {
  await integrationSettings.save("dynamics", { service: SANDBOX, sales: SANDBOX }, admin);
  const first = integrationSetup.modules();
  for (const m of first.modules) assert.ok(m.uses && m.reads.length && m.whenOff && first.homes[m.home], `${m.id} says what it is for, what it reads and where it lives`);
  const field = first.modules.find((m) => m.id === "fieldService");
  assert.equal(field.state, "off", "read-only modules start off");
  assert.equal(field.shares, true, "it shares the Customer Service environment unless given its own");

  // Read only: on at once (no restart), and the main request then lists what it needs.
  const on = (await integrationSetup.saveModule("fieldService", { enabled: true }, admin)).modules.find((m) => m.id === "fieldService");
  assert.equal(on.state, "on");
  assert.equal(integrationSettings.pending("dynamics"), true, "only the saved connection waits for a restart");
  assert.match(integrationSetup.request("dynamics").text, /5\. Other Dynamics 365 apps the app reads[\s\S]*Dynamics 365 Field Service: the app's application user needs Read on Work Order/);
  const request = integrationSetup.moduleRequest("fieldService");
  assert.match(request.text, new RegExp(`App \\(client\\) ID ${CLIENT} in tenant ${TENANT}`));
  assert.match(request.text, /read access \(Organization level\) to the tables below and nothing more/);
  assert.match(request.text, /Work Order \(msdyn_workorder\), Bookable Resource Booking \(bookableresourcebooking\)/);
  assert.match(request.text, /Never the production environment itself/);

  // Readiness: a table there and readable, one the app's role may not read, one the environment lacks.
  integrationSetup.clients.dynamics = () => fakeDataverse({ tables: { msdyn_workorder: { set: "msdyn_workorders", columns: {} }, bookableresourcebooking: { set: "bookableresourcebookings", columns: {} } }, refuse: ["bookableresourcebookings"] });
  const check = await integrationSetup.checkModule("fieldService");
  const item = (c, id) => c.items.find((i) => i.id === id);
  assert.equal(check.ok, true);
  assert.equal(item(check, "environment").status, "ok");
  assert.equal(item(check, "table:msdyn_workorder").status, "ok");
  assert.equal(item(check, "table:bookableresourcebooking").status, "warning");
  assert.match(item(check, "table:bookableresourcebooking").detail, /security role may not read it/);
  assert.equal(item(check, "table:msdyn_customerasset").status, "missing");
  assert.match(item(check, "table:msdyn_customerasset").detail, /install Dynamics 365 Field Service/);
  assert.equal(check.summary.ready, false);
  // Production, as Dataverse says: a warning where the app only reads; refused where it writes (as Prepare refuses it).
  integrationSetup.clients.dynamics = () => fakeDataverse({ orgType: "Customer", tables: { incident: { set: "incidents", columns: {} } } });
  assert.equal(item(await integrationSetup.checkModule("fieldService"), "environment").status, "warning");
  assert.equal(item(await integrationSetup.checkModule("customerService"), "environment").status, "blocked");

  // In an environment of its own: a list there is read from it while Field Service is on.
  const FIELD = "https://contoso-field.crm4.dynamics.com";
  await integrationSetup.saveModule("fieldService", { url: FIELD }, admin);
  assert.ok(integrationSetup.sourceTargets().some((t) => t.id === "fieldService" && t.url === FIELD && t.label === "Field Service"));
  const F = "@OData.Community.Display.V1.FormattedValue";
  const dv = fakeDataverse({
    tables: { msdyn_workorder: { set: "msdyn_workorders", primaryId: "msdyn_workorderid", primaryName: "msdyn_name", label: "Work Order", plural: "Work Orders", columns: { msdyn_workorderid: { type: "Uniqueidentifier" }, msdyn_name: { label: "Work Order Number" }, msdyn_systemstatus: { type: "Picklist", label: "System Status" }, modifiedon: { type: "DateTime" } } } },
    rows: { msdyn_workorders: [{ msdyn_workorderid: "bbbbbbbb-0000-4000-8000-000000000001", msdyn_name: "WO-00042", msdyn_systemstatus: 690970001, [`msdyn_systemstatus${F}`]: "Scheduled" }] },
  });
  const reached = [];
  integrationSetup.clients.dynamics = () => dv;
  sourceClients.dynamics = (url) => (reached.push(url), dv);
  const source = await integrationSetup.addSource({ system: "dynamics", kind: "table", target: "fieldService", table: "msdyn_workorder", columns: ["msdyn_name", "msdyn_systemstatus"], name: "Field work orders" }, admin);
  assert.equal(source.environment, "fieldService");
  assert.equal(source.module, "fieldService");
  const found = await designerData.query({ source: source.key, filters: [{ field: "msdyn_systemstatus", op: "equals", value: "Scheduled" }] }, { force: true });
  assert.equal(found.total, 1);
  assert.equal(found.rows[0].name, "WO-00042");
  assert.deepEqual(reached, [FIELD]);
  // Switched off: the list says so and is not read (a Find step stops with the reason).
  await integrationSetup.saveModule("fieldService", { enabled: false }, admin);
  const away = await designerData.query({ source: source.key, filters: [] }, { force: true });
  assert.equal(away.unavailable, true);
  assert.match(away.note, /Field Service is off in Admin › Integrations › Dynamics 365 › Modules/);
  assert.match(integrationSetup.sources().sources.find((s) => s.key === source.key).problem, /Field Service is off/);
  assert.deepEqual(reached, [FIELD], "nothing was read");
  await integrationSetup.removeSource(source.key);

  // An app the app writes to: switched off, its environment leaves the setup's targets and the request, and waits for a restart.
  await integrationSetup.saveModule("sales", { enabled: false }, admin);
  assert.deepEqual(integrationSetup.targets("dynamics").map((t) => t.roles), [["service"]]);
  assert.deepEqual(integrationSettings.view().dynamics.switchedOff, ["sales"]);
  assert.equal(integrationSetup.modules().modules.find((m) => m.id === "sales").state, "off");
  assert.doesNotMatch(integrationSetup.request("dynamics").text, /Dynamics 365 Sales/);
  await integrationSetup.saveModule("sales", { enabled: true }, admin);
  await integrationSettings.reset("dynamics");
});

test("an app switched off in Modules is left out from the next start; switching it back on waits for a restart", () => {
  const file = tmp("modules-start");
  fs.writeFileSync(file, JSON.stringify({ version: 1, modules: { sales: { enabled: false } } }));
  const url = (name) => JSON.stringify(pathToFileURL(path.join(import.meta.dirname, "..", "server", name)).href);
  const script = `const { config, RUNNING_INTEGRATIONS } = await import(${url("config.js")}); const { integrationSettings } = await import(${url("integration-settings.js")}); await integrationSettings.load(); const before = integrationSettings.pending("dynamics"); await integrationSettings.saveModules({ sales: { enabled: true } }); console.log(JSON.stringify({ sales: config.dynamics.sales, service: config.dynamics.service, running: RUNNING_INTEGRATIONS.dynamics.sales, before, after: integrationSettings.pending("dynamics") })); process.exit(0);`;
  try {
    const out = JSON.parse(execFileSync(process.execPath, ["--input-type=module", "-e", script], { env: { ...process.env, INTEGRATIONS_FILE: file, D365_SERVICE_URL: "https://deployed.crm4.dynamics.com", D365_SALES_URL: "https://deployed-sales.crm4.dynamics.com" }, encoding: "utf8" }).trim().split("\n").at(-1));
    assert.deepEqual(out, { sales: "", service: "https://deployed.crm4.dynamics.com", running: "", before: false, after: true });
  } finally {
    fs.rmSync(file, { force: true });
  }
});

test("finance and operations: the app registered, its data entities on the OData service and readable; an entity is a list the Designer reads", async () => {
  const header = { publicName: "PurchaseOrderHeaderV2", collection: "PurchaseOrderHeadersV2", properties: [{ Name: "dataAreaId", TypeName: "Edm.String", IsKey: true }, { Name: "PurchaseOrderNumber", TypeName: "Edm.String", IsKey: true }, { Name: "PurchaseOrderName", TypeName: "Edm.String" }, { Name: "OrderVendorAccountNumber", TypeName: "Edm.String" }, { Name: "RequestedDeliveryDate", TypeName: "Edm.DateTimeOffset" }, { Name: "PurchaseOrderStatus", TypeName: "Microsoft.Dynamics.DataEntities.PurchStatus" }] };
  const fno = fakeOperations({
    entities: { PurchPurchaseOrderHeaderV2Entity: header, PurchPurchaseOrderLineV2Entity: { publicName: "PurchaseOrderLineV2", collection: "PurchaseOrderLinesV2" }, EcoResReleasedProductV2Entity: { publicName: "ReleasedProductV2", collection: "ReleasedProductsV2", odata: false }, InventWarehouseEntity: { publicName: "Warehouse", collection: "Warehouses" }, OMLegalEntity: { publicName: "LegalEntity", collection: "LegalEntities" } },
    refuse: ["Warehouses"],
    rows: {
      PurchaseOrderHeadersV2: [
        { dataAreaId: "usmf", PurchaseOrderNumber: "00000123", PurchaseOrderName: "Fibre drums", OrderVendorAccountNumber: "US-104", RequestedDeliveryDate: "2026-12-01T12:00:00Z", PurchaseOrderStatus: "Backorder" },
        { dataAreaId: "usmf", PurchaseOrderNumber: "00000124", PurchaseOrderName: "Joint closures", OrderVendorAccountNumber: "US-101", RequestedDeliveryDate: "1900-01-01T12:00:00Z", PurchaseOrderStatus: "Received" },
      ],
    },
  });
  integrationSetup.clients.operations = () => fno;
  sourceClients.operations = () => fno;
  await assert.rejects(integrationSetup.saveModule("supplyChain", { enabled: true }, admin), /finance and operations environment's URL/);
  await integrationSetup.saveHome("operations", { url: OPERATIONS, company: "USMF" }, admin);
  const tested = await integrationSetup.testModule("supplyChain", { url: OPERATIONS });
  assert.equal(tested.ok, true);
  assert.deepEqual(tested.companies.map((c) => c.id), ["usmf"]);
  assert.match(tested.detail, /Sandbox \(its address says so\)/);
  await integrationSetup.saveModule("supplyChain", { enabled: true }, admin);

  const check = await integrationSetup.checkModule("supplyChain");
  const item = (id) => check.items.find((i) => i.id === id);
  assert.equal(item("company").status, "ok");
  assert.equal(item("entity:PurchPurchaseOrderHeaderV2Entity").status, "ok");
  assert.equal(item("entity:EcoResReleasedProductV2Entity").status, "missing");
  assert.match(item("entity:EcoResReleasedProductV2Entity").detail, /not on the OData service/);
  assert.equal(item("entity:InventWarehouseEntity").status, "warning", "the app's user may not read it");
  assert.equal(item("entity:InventWarehouseOnHandV2Entity").status, "missing");
  assert.ok(fno.calls.includes("data/PurchaseOrderHeadersV2?$top=1&cross-company=true"));
  const request = integrationSetup.moduleRequest("supplyChain");
  assert.match(request.text, /System administration › Setup › Microsoft Entra applications › New/);
  assert.match(request.text, /Purchase order headers V2 \(PurchPurchaseOrderHeaderV2Entity\)/);
  assert.match(request.text, /legal entity USMF/);

  // A list of purchase orders, read in the module's legal entity.
  const asked = { system: "operations", kind: "entity", entity: "PurchPurchaseOrderHeaderV2Entity", columns: ["PurchaseOrderName", "OrderVendorAccountNumber", "RequestedDeliveryDate", "PurchaseOrderStatus"] };
  assert.equal((await integrationSetup.erpEntities("operations", "purchase")).entities[0].moduleName, "Supply Chain Management");
  const preview = await integrationSetup.preview(asked);
  assert.equal(preview.title, "Purchase order headers V2");
  assert.deepEqual(preview.fields.map((f) => [f.key, f.type]), [["purchaseordername", "text"], ["ordervendoraccountnumber", "text"], ["requesteddeliverydate", "date"], ["purchaseorderstatus", "choice"]]);
  assert.ok(fno.calls.some((p) => p.startsWith("data/PurchaseOrderHeadersV2?$select=dataAreaId,PurchaseOrderNumber,PurchaseOrderName,") && p.includes("&cross-company=true&$filter=") && p.endsWith(encodeURIComponent("dataAreaId eq 'usmf'"))));
  assert.deepEqual(preview.rows.map((r) => [r.id, r.name, r.values.requesteddeliverydate]), [["usmf · 00000123", "Fibre drums", "2026-12-01"], ["usmf · 00000124", "Joint closures", null]]);
  const source = await integrationSetup.addSource({ ...asked, name: "Purchase orders" }, admin);
  assert.equal(source.systemLabel, "Dynamics 365 Finance & Operations");
  assert.equal(sourcesFor("telecom").find((s) => s.key === source.key).system, "Dynamics 365 Finance & Operations");
  const found = await designerData.query({ source: source.key, filters: [{ field: "purchaseorderstatus", op: "equals", value: "Backorder" }] }, { force: true });
  assert.equal(found.total, 1);
  assert.equal(found.rows[0].name, "Fibre drums");

  await integrationSetup.saveModule("supplyChain", { enabled: false }, admin);
  const away = await designerData.query({ source: source.key, filters: [] }, { force: true });
  assert.equal(away.unavailable, true);
  assert.match(away.note, /Supply Chain Management is off in Admin › Integrations › Dynamics 365 › Modules/);
  await integrationSetup.removeSource(source.key);

  // An app the environment does not know is told where to register it.
  integrationSetup.clients.operations = () => fakeOperations({ unknownApp: true });
  const refused = await integrationSetup.testModule("finance", { url: OPERATIONS });
  assert.equal(refused.ok, false);
  assert.match(refused.advice, /System administration › Setup › Microsoft Entra applications › New: client ID 4f1d2c3b/);
  await integrationSetup.saveHome("operations", { url: "", company: "" }, admin);
});

test("Business Central: its companies and its environment's type (Production said plainly); an API entity is a list the Designer reads", async () => {
  const bc = fakeBusinessCentral({ refuse: ["purchaseInvoices"], rows: { purchaseOrders: [{ id: "cccccccc-0000-4000-8000-000000000001", number: "106001", vendorName: "Fabrikam", orderDate: "2026-11-20", totalAmountIncludingTax: 12500, status: "Open" }] } });
  integrationSetup.clients.businesscentral = () => bc;
  sourceClients.businesscentral = () => bc;
  await assert.rejects(integrationSetup.saveModule("businessCentral", { enabled: true }, admin), /Business Central environment's name/);
  const tested = await integrationSetup.testModule("businessCentral", { environment: "Sandbox" });
  assert.equal(tested.ok, true);
  assert.match(tested.detail, /Sandbox \(Business Central says so\)/);
  assert.deepEqual(tested.companies, [{ id: BC_COMPANY, name: "CRONUS International Ltd." }]);
  await integrationSetup.saveModule("businessCentral", { enabled: true, environment: "Sandbox", company: BC_COMPANY, companyName: "CRONUS International Ltd." }, admin);

  const check = await integrationSetup.checkModule("businessCentral");
  const item = (c, id) => c.items.find((i) => i.id === id);
  assert.equal(item(check, "company").status, "ok");
  assert.equal(item(check, "entity:purchaseOrders").status, "ok");
  assert.equal(item(check, "entity:purchaseInvoices").status, "warning");
  assert.match(item(check, "entity:purchaseInvoices").detail, /D365 READ/);
  await integrationSetup.saveModule("businessCentral", { environment: "Production" }, admin);
  const production = item(await integrationSetup.checkModule("businessCentral"), "environment");
  assert.equal(production.status, "warning");
  assert.match(production.detail, /Production \(Business Central says so\): the app only reads here/);
  await integrationSetup.saveModule("businessCentral", { environment: "Sandbox" }, admin);
  const request = integrationSetup.moduleRequest("businessCentral");
  assert.match(request.text, /application permission API\.ReadWrite\.All, with admin consent/);
  assert.match(request.text, /the permission set D365 READ \(read access only\)\. Never SUPER/);

  const preview = await integrationSetup.preview({ system: "businesscentral", kind: "entity", entity: "purchaseOrders", columns: ["number", "vendorName", "orderDate", "totalAmountIncludingTax", "status"] });
  assert.equal(preview.title, "Purchase orders");
  assert.deepEqual(preview.fields.map((f) => f.type), ["text", "text", "date", "number", "choice"]);
  assert.ok(bc.calls.some((p) => p.startsWith(`companies(${BC_COMPANY})/purchaseOrders?$select=id,number,vendorName,`) && p.endsWith(`$orderby=${encodeURIComponent("lastModifiedDateTime desc")}`)));
  assert.equal(preview.rows[0].name, "106001");
  const source = await integrationSetup.addSource({ system: "businesscentral", kind: "entity", entity: "purchaseOrders", columns: ["number", "vendorName"], name: "BC purchase orders" }, admin);
  assert.equal((await designerData.query({ source: source.key, filters: [] }, { force: true })).total, 1);
  await integrationSetup.saveModule("businessCentral", { enabled: false }, admin);
  assert.match((await designerData.query({ source: source.key, filters: [] }, { force: true })).note, /Business Central is off/);
  await integrationSetup.removeSource(source.key);
});

/**
 * Azure SQL in memory, answering what the designer store sends it: its processes and data sources outlive a connection
 * (a restart reads them back), everything else reads as empty, and `down` makes the next connection fail.
 */
function fakeSql() {
  const db = { scenarios: new Map(), sources: new Map(), down: false };
  const SEEDED = ["contacts.seeded", "agents.seeded", "scenarios.seeded", "example.live_engineer"];
  class Pool {
    on() {
      return this;
    }
    async connect() {
      if (db.down) throw new Error("Login failed for user '<token-identified principal>'");
      return this;
    }
    async close() {}
    request() {
      const p = {};
      const request = {
        input: (name, _type, value) => ((p[name] = value), request),
        batch: async () => ({ recordset: [] }),
        query: async (text) => {
          const now = new Date();
          if (/^SELECT MetaKey, MetaValue FROM dbo\.DesignerMeta/.test(text)) return { recordset: SEEDED.map((MetaKey) => ({ MetaKey, MetaValue: now })) };
          if (/^SELECT \* FROM dbo\.DesignerScenarios/.test(text)) return { recordset: [...db.scenarios.values()] };
          if (/^SELECT SourceKey, Name, Definition FROM dbo\.DesignerSources/.test(text)) return { recordset: [...db.sources.values()] };
          if (/^MERGE dbo\.DesignerScenarios/.test(text)) db.scenarios.set(p.id, { ScenarioId: p.id, Name: p.name, Definition: p.definition, Version: p.version, CreatedAt: db.scenarios.get(p.id)?.CreatedAt ?? now, UpdatedAt: now });
          else if (/^MERGE dbo\.DesignerSources/.test(text)) db.sources.set(p.key, { SourceKey: p.key, Name: p.name, Definition: p.definition });
          else if (/^DELETE FROM dbo\.DesignerScenarios/.test(text)) db.scenarios.delete(p.id);
          else if (/^DELETE FROM dbo\.DesignerSources/.test(text)) db.sources.delete(p.key);
          return { recordset: [], rowsAffected: [0] };
        },
      };
      return request;
    }
  }
  return { db, Pool };
}

test("with Azure SQL set up, the Designer keeps its processes and data sources there; the local copy only stands in", async () => {
  const { default: mssql } = await import("mssql");
  const { db, Pool } = fakeSql();
  const realPool = mssql.ConnectionPool;
  mssql.ConnectionPool = Pool;
  const kql = (key, name) => ({ key, name, system: "fabric", kind: "query", database: "HotelOps", queryUri: "https://trd-1.z5.kusto.fabric.microsoft.com", query: "Missions | take 10", fields: [{ key: "room", label: "Room", type: "text", column: "Room" }], input: { system: "fabric", kind: "query", query: "Missions | take 10" } });
  try {
    // Added before Azure SQL was set up: the local copy keeps it until Azure SQL is, then it moves there.
    assert.equal((await designer.saveDataSource(kql("ds_late_rooms", "Late rooms"))).storage, "file");
    Object.assign(config.designer, { sqlServer: "contoso-sql.database.windows.net", sqlDatabase: "AiWorkforce" });
    await designer.load();
    assert.equal(designer.status.source, "sql", designer.status.error);
    assert.equal(designer.dataSource("ds_late_rooms").storage, "sql");
    const stored = JSON.parse(db.sources.get("ds_late_rooms").Definition);
    assert.equal(stored.query, "Missions | take 10");
    assert.equal("storage" in stored, false);

    // Saved while connected: straight to Azure SQL, with what an orchestrated plan hands a process (`known`).
    await designer.saveDataSource(kql("ds_vip_arrivals", "VIP arrivals"));
    const { scenario } = await designer.saveScenario(null, { name: "Greet the VIP arrivals", leadAgent: "concierge", trigger: { type: "manual" }, subject: { type: "none" }, knownLabels: ["Arrivals list"], steps: [{ id: "s1", type: "crm", agent: "concierge", title: "Find the VIP arrivals", source: "ds_vip_arrivals", filters: [], limit: 5, capture: "VIPs", next: "", otherwise: "" }] });
    assert.deepEqual(JSON.parse(db.scenarios.get(scenario.id).Definition).known, ["Arrivals list"]);

    // A restart reads them back from Azure SQL (not from the local copy).
    fs.rmSync(FILES.DESIGNER_CACHE_FILE, { force: true });
    await designer.load();
    assert.deepEqual(designer.dataSources().map((s) => `${s.key} ${s.storage}`).sort(), ["ds_late_rooms sql", "ds_vip_arrivals sql"]);
    assert.deepEqual(designer.scenario(scenario.id).known, ["Arrivals list"]);
    assert.ok(sourcesFor("telecom").some((s) => s.key === "ds_vip_arrivals"));
    await assert.rejects(designer.deleteDataSource("ds_vip_arrivals"), (e) => e.status === 409 && /Greet the VIP arrivals/.test(e.message));
    await designer.deleteScenario(scenario.id);
    await designer.deleteDataSource("ds_vip_arrivals");
    assert.equal(db.sources.has("ds_vip_arrivals"), false);

    // Set up but out of reach: refused like every other designer change, never kept only in the local copy.
    db.down = true;
    await designer.load();
    assert.equal(designer.status.source, "cache");
    assert.ok(designer.dataSource("ds_late_rooms"), "the local copy still lists what Azure SQL has");
    await assert.rejects(designer.saveDataSource(kql("ds_new_source", "New source")), (e) => e.status === 503);
    assert.equal(designer.dataSource("ds_new_source"), null);
  } finally {
    mssql.ConnectionPool = realPool;
    Object.assign(config.designer, { sqlServer: "", sqlDatabase: "" });
  }
});
