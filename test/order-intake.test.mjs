// New orders (server/order-intake.js, Admin › Processes › New orders): the ready-made process passes the Designer's checks
// (a record trigger on QNBN's service orders, the approval's amount read from the order); without Dynamics 365 its intake
// waits and never takes the platform's own records; a new order in Dynamics 365 becomes one of QNBN's orders, starts the
// process once, shows on the order journey and has each step written back; an order that cannot start is tried again,
// then left for a person (who is emailed) until someone tries again; the TM Forum API takes orders while that way in is
// open and refuses them, saying why, when it is closed. An order keeps the number and order time it came with (the
// platform's own numbers skip it); a read-only module's list is read but never written to (the status is kept in the app);
// Prepare adds the intake status column. Nothing here reaches Azure, Dynamics 365 or the AI model: the
// reads, writes, runs and emails are stand-ins, and every file is a temporary one.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import path from "node:path";

for (const [key, value] of Object.entries({ ACS_ENDPOINT: "https://acs.example.invalid", VOICELIVE_ENDPOINT: "https://ai.example.invalid", EMBEDDING_ENDPOINT: "https://ai.example.invalid", SEARCH_ENDPOINT: "https://search.example.invalid", CHAT_DEPLOYMENT: "" })) process.env[key] ??= value;
process.env.CHAT_DEPLOYMENT = "";
for (const key of ["D365_SERVICE_URL", "D365_SALES_URL", "D365_CONTACT_CENTER_URL", "D365_READ_URL", "SQL_SERVER", "SQL_DATABASE", "FABRIC_QUERY_URI"]) delete process.env[key];
const SCRATCH = path.join(import.meta.dirname, `.order-intake-${process.pid}`);
fs.mkdirSync(SCRATCH, { recursive: true });
const file = (name) => path.join(SCRATCH, `${name}.json`);
Object.assign(process.env, { NOC_DATA_DIR: SCRATCH, QNBN_FILE: file("qnbn"), SETTINGS_FILE: file("settings"), ORDER_INTAKE_FILE: file("order-intake"), DESIGNER_WATCH_FILE: file("designer-watch"), DESIGNER_CACHE_FILE: file("designer-cache"), INDUSTRY_FILE: file("industry"), INTEGRATIONS_FILE: file("integrations"), TMF_FILE: file("tmf"), ACCESS_FILE: file("access") });
const cleanUp = () => fs.rmSync(SCRATCH, { recursive: true, force: true });
process.on("exit", cleanUp);
after(cleanUp);
// Anything that tries the network fails the test that caused it.
globalThis.fetch = async (url) => {
  throw new Error(`no network in these tests: ${url}`);
};

const { config } = await import("../server/config.js");
const { industry } = await import("../server/industry.js");
const { CONTACTS } = await import("../server/personas.js");
const { TELECOM } = await import("../server/industry-telecom.js");
const { checkScenario, designer } = await import("../server/designer.js");
industry.active = () => industry.pack("telecom");
// The edition's people, as its install puts them in the designer (loading the designer's copy puts back its own).
const addPeople = () => {
  for (const c of TELECOM.contacts) CONTACTS[c.key] ??= { key: c.key, name: c.name, role: c.role, email: `${c.key}@qnbn.example` };
};
addPeople();
const READY = TELECOM.processes.find((p) => p.name === "New service order (from Dynamics 365)");
const { scenario: readyMade } = checkScenario(READY, "SC-0A0001");
// A list from a read-only module's own Dynamics 365 environment (Field Service), as Admin › Integrations › Data sources keeps it.
const FS_FIELDS = [["name", "Work order", "msdyn_name"], ["account", "Client", "msdyn_serviceaccount"], ["product", "Product", "qnbn_product"], ["aend", "A-end", "qnbn_aend"], ["bend", "B-end", "qnbn_bend"], ["status", "Status", "msdyn_systemstatus"]];
const FIELD_ORDERS = { key: "ds_field_orders", name: "Field Service orders", system: "dynamics", kind: "table", environment: "fieldService", url: "https://fieldops.crm4.dynamics.com", entity: "msdyn_workorder", set: "msdyn_workorders", primaryId: "msdyn_workorderid", primaryName: "msdyn_name", columns: FS_FIELDS.map(([, , column]) => column), fields: FS_FIELDS.map(([key, label, column]) => ({ key, label, type: "text", column })) };
fs.writeFileSync(file("designer-cache"), JSON.stringify({ version: 1, contacts: [], agents: [], customers: [], scenarios: [{ ...readyMade, version: 1 }], sources: [FIELD_ORDERS], runs: [] }));
await designer.loadCache();
addPeople();

const { settings } = await import("../server/settings.js");
const { qnbn } = await import("../server/qnbn.js");
const { orderJourney } = await import("../server/noc/order-journey.js");
const { designerWatch } = await import("../server/designer-watch.js");
const { tmf } = await import("../server/tmf.js");
const { access } = await import("../server/access.js");
const { orderIntake, WATCH } = await import("../server/order-intake.js");
await settings.load();
await qnbn.load();
await tmf.load();
access.check = (identity, permission) => (permission === null || identity.permissions?.includes(permission) ? { ok: true } : { ok: false, reason: "missing", message: `missing ${permission}` });
access.audit = () => null;

// ---------- stand-ins: Dynamics 365, the mission engine and the mailbox ----------
const ENV = "https://contoso.crm4.dynamics.com";
const guid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const d365 = { rows: [], reads: 0, writes: [], orders: new Map() };
/** A new order as QNBN's people place it in Dynamics 365 (its row, and the full record the intake reads). */
function placeInD365(number, { client = "ACC-MOI", product = "P2P-2", from = "CO-WB", to = "CO-MS", title = "MoI: a new link West Bay CO ↔ Msheireb CO", n = d365.rows.length + 1, ordered = new Date(Date.now() - 3 * 3_600_000).toISOString() } = {}) {
  const row = { id: number, name: `${number} · ${title}`, recipient: `client:${client}`, entity: "qnbn_serviceorder", d365Id: guid(n), link: `${ENV}/main.aspx?pagetype=entityrecord&etn=qnbn_serviceorder&id=${guid(n)}`, values: { name: number, title, client: "Ministry of Interior", stage: "Received", status: "Open", ordered: ordered.slice(0, 10), committed: null, atRisk: false, mrc: null }, source: "orders" };
  d365.rows = [...d365.rows.filter((r) => r.id !== number), row];
  d365.orders.set(guid(n), { qnbn_name: number, qnbn_title: title, qnbn_product: 736400000, "qnbn_product@OData.Community.Display.V1.FormattedValue": product, qnbn_aend: from, qnbn_bend: to, qnbn_readyforservice: false, qnbn_orderedon: ordered, qnbn_Account: { qnbn_clientid: client, name: "Ministry of Interior" } });
  return row;
}
const missions = Object.assign(new EventEmitter(), { items: new Map(), get: (id) => missions.items.get(id) ?? null });
const runs = [];
const emails = [];
/** A run moves on, as the mission engine tells it. */
const move = (id, patch) => {
  const w = { ...missions.items.get(id), ...patch };
  missions.items.set(id, w);
  missions.emit("workflow", w);
};
await orderIntake.start({
  read: async () => {
    d365.reads++;
    return { rows: d365.rows, total: d365.rows.length, system: "Dynamics 365", live: true, fallback: false, note: null, text: "Service orders where Stage is Received and Status is Open" };
  },
  recordOf: async (_source, id) => d365.rows.find((r) => r.id === id) ?? null,
  fetchOrder: async (record) => structuredClone(d365.orders.get(record.d365Id)),
  write: async (target, body) => void d365.writes.push({ ...target, body }),
  notify: async ({ contact, entry }) => (emails.push({ to: contact.name, order: entry.key, reason: entry.reason }), { status: "sent" }),
  startRun: async (scenario, record) => {
    const w = { id: `WF-T${String(runs.length + 1).padStart(4, "0")}`, status: "working", statusText: "Working", data: { log: [] } };
    runs.push({ scenario, record, id: w.id });
    missions.items.set(w.id, w);
    return w;
  },
  missions,
  tmf,
});
const view = () => orderIntake.view();
const entry = (key) => [...view().recent, ...view().failures].find((e) => e.key === key);
const save = (values) => settings.save("process.intake", values, { name: "Test administrator" });
const lastWrite = () => d365.writes.at(-1)?.body?.qnbn_intakestatus;

test("the ready-made process passes the Designer's checks: a record trigger on the service orders, the approval's amount read from the order", () => {
  assert.equal(readyMade.trigger.type, "record");
  assert.equal(readyMade.trigger.record.source, "orders");
  assert.deepEqual(readyMade.subject, { type: "record", guestId: null, source: "orders", recordId: null });
  assert.equal(readyMade.industry, "telecom");
  const approval = readyMade.steps.find((s) => s.type === "approval");
  assert.equal(approval.amountFrom, "record.Monthly charge (QAR)");
  assert.equal(approval.signOff, true, "a person always decides");
  assert.ok(readyMade.steps.some((s) => s.type === "record" && s.record.action === "order.advance"));
  const survey = readyMade.steps.find((s) => s.type === "vendor");
  assert.equal(survey.category, "Cable locating & surveys", "a telecom vendor category");
  assert.equal(survey.workOrder, true, "the survey contractor gets a work order");
  assert.ok(readyMade.steps.some((s) => s.type === "email" && s.to === "record"), "the client is told");
  // Read from a record only when the process is about one, and only a field the list has.
  const manual = { ...READY, trigger: { type: "manual" }, subject: { type: "none" }, steps: READY.steps.map((s) => (s.to === "record" ? { ...s, to: "c_account_manager" } : s)) };
  assert.throws(() => checkScenario(manual, "SC-0A0002"), /set "About" to a record/);
  const wrong = { ...READY, steps: READY.steps.map((s) => (s.type === "approval" ? { ...s, amountFrom: "record.Colour" } : s)) };
  assert.throws(() => checkScenario(wrong, "SC-0A0003"), /no field “Colour”/);
});

test("Admin › Processes › New orders checks its values against the lists, the Designer and the contacts", async () => {
  await assert.rejects(save({ filters: [{ field: "colour", op: "equals", value: "blue" }] }), /no field “colour”/);
  await assert.rejects(save({ filters: [{ field: "stage", op: "equals", value: "" }] }), /give the value/);
  await assert.rejects(save({ process: "SC-ABCDEF" }), /SC-ABCDEF is not in the Designer/);
  await assert.rejects(save({ notify: "nobody_here" }), /no contact “nobody_here”/);
  await assert.rejects(save({ statusApproved: "Approved by {{who}}" }), /\{\{who\}\} is not filled in/);
  await assert.rejects(save({ source: "ds_nothing" }), /not QNBN's service orders or a Dynamics 365 data source/);
});

test("without Dynamics 365 the intake from it waits and never takes the platform's own records; the TM Forum API still takes orders", async () => {
  const before = qnbn.orders({ limit: 5000 }).total;
  await designerWatch.tick();
  assert.equal(d365.reads, 0, "nothing is read");
  assert.equal(qnbn.orders({ limit: 5000 }).total, before, "no order is invented");
  const [dyn, bss] = view().channels;
  assert.equal(dyn.state, "paused");
  assert.match(dyn.text, /Dynamics 365 is not connected/);
  assert.equal(bss.state, "open");
  assert.equal((await orderIntake.lookNow()).paused, dyn.text);
  // The process's own record trigger stays quiet: the intake has taken it over.
  assert.equal(designerWatch.status(designer.scenario("SC-0A0001")).claimedBy, "Admin › Processes › New orders");
});

test("a new order in Dynamics 365 becomes one of QNBN's orders, starts the process once, is on the order journey and is written back step by step", async (t) => {
  config.dynamics.service = ENV;
  t.after(() => (config.dynamics.service = ""));
  placeInD365("SO-26-9301");
  await designerWatch.tick();
  assert.equal(runs.length, 0, "the first look only notes the orders already there");
  assert.equal(view().channels[0].state, "watching");
  assert.equal(view().channels[0].waiting, 1, "the one already there waits for someone to start it");

  placeInD365("SO-26-9302", { title: "MoI: second link West Bay CO ↔ Msheireb CO" });
  await designerWatch.look(WATCH);
  assert.equal(runs.length, 1);
  const [run] = runs;
  assert.equal(run.scenario.id, "SC-0A0001");
  const e = entry("SO-26-9302");
  assert.equal(e.state, "started");
  assert.equal(e.from, "Dynamics 365");
  const order = qnbn.order(e.orderId);
  // It keeps the number QNBN's people gave it (the platform's sync writes to that row, never a second one) and the time
  // the client placed it: the supply time runs from then.
  assert.equal(order.id, "SO-26-9302");
  assert.equal(order.externalId, "SO-26-9302");
  assert.equal(order.orderedAt, d365.orders.get(guid(2)).qnbn_orderedon);
  assert.equal(order.client, "ACC-MOI");
  assert.equal(order.product, "P2P-2");
  assert.equal(order.channel, "Dynamics 365");
  // The run is about the platform's own order: the client to tell, its price at the tariff and its committed date.
  assert.equal(run.record.source, "orders");
  assert.equal(run.record.id, order.id);
  assert.equal(run.record.recipient, "client:ACC-MOI");
  assert.ok(run.record.values.mrc > 0 && run.record.values.committed);

  // Never twice: another look, or the same order again from the TM Forum side, starts nothing.
  await designerWatch.look(WATCH);
  assert.equal(runs.length, 1);
  assert.equal((await orderIntake.fromTmf(order)).missionId, run.id);
  assert.equal(runs.length, 1);

  // On the order journey: its row says where it came from, its timeline what the intake did.
  const row = orderJourney.board().orders.find((o) => o.id === order.id);
  assert.equal(row.intake.from, "Dynamics 365");
  const journey = orderJourney.journey(order.id);
  assert.equal(journey.intake.process, "New service order (from Dynamics 365)");
  assert.ok(journey.timeline.some((x) => x.kind === "intake" && /picked up from Dynamics 365/.test(x.label)));

  await orderIntake.settled();
  assert.equal(d365.writes.at(-1).path, `qnbn_serviceorders(${guid(2)})`, "on the order's own record");
  assert.equal(lastWrite(), "In progress: New service order (from Dynamics 365)");
  move(run.id, { status: "awaiting_approval", statusText: "Waiting for a person: Amira asks to approve the commercial terms" });
  await orderIntake.settled();
  assert.equal(entry("SO-26-9302").state, "waiting_approval");
  assert.equal(lastWrite(), "Waiting for approval");
  move(run.id, { status: "working", data: { log: [{ type: "approval", result: "approved" }] } });
  await orderIntake.settled();
  assert.equal(lastWrite(), "Approved");
  move(run.id, { status: "completed", statusText: "Order accepted · survey booked · client told" });
  await orderIntake.settled();
  assert.equal(entry("SO-26-9302").state, "completed");
  assert.equal(lastWrite(), "Completed: accepted and planned");
  assert.equal(view().today.completed, 1);

  // The order that was there before it watched starts when someone asks.
  const waiting = await orderIntake.startWaiting();
  assert.equal(waiting.started.filter((s) => s.missionId).length, 1);
  assert.equal(entry("SO-26-9301").state, "started");
  assert.equal(view().channels[0].waiting, 0);
});

test("an order that cannot start is tried again, then left for a person with the reason; Try again starts it once it is right", async (t) => {
  config.dynamics.service = ENV;
  const now = Date.now;
  t.after(async () => {
    Date.now = now;
    config.dynamics.service = "";
    await settings.reset("process.intake");
  });
  await save({ retries: 2 });
  placeInD365("SO-26-9303", { client: "ACC-NOPE" });
  const started = runs.length;
  await designerWatch.look(WATCH);
  let e = entry("SO-26-9303");
  assert.equal(e.state, "retrying");
  assert.match(e.reason, /“ACC-NOPE” is not one of QNBN's clients/);
  assert.equal(runs.length, started);
  // The next look's time: tried again, and left for a person after the last try.
  Date.now = () => now() + 16 * 60_000;
  await orderIntake.tick();
  Date.now = now;
  e = entry("SO-26-9303");
  assert.equal(e.state, "failed");
  assert.equal(e.tries, 2);
  await orderIntake.settled();
  assert.match(lastWrite(), /^Could not start: “ACC-NOPE” is not one of QNBN's clients/);
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(emails.map((m) => m.order), ["SO-26-9303"], "the person Admin names is emailed once");
  // Counted on the day of that last try, on the same clock: 16 minutes on is already tomorrow just before midnight.
  Date.now = () => now() + 16 * 60_000;
  assert.equal(view().today.failed, 1);
  Date.now = now;
  // Put right in Dynamics 365, it starts when someone tries again.
  placeInD365("SO-26-9303", { client: "ACC-MOI", n: 3 });
  const retried = await orderIntake.retry("SO-26-9303");
  assert.equal(retried.state, "started");
  assert.equal(runs.length, started + 1);
});

test("the TM Forum API takes a product order while that way in is open, and refuses new ones, saying why, when it is closed", async (t) => {
  t.after(() => settings.reset("process.intake"));
  const operator = { kind: "signed-in", name: "Ooredoo BSS key", permissions: ["missions.start", "view.operations"] };
  const place = () => tmf.handle({ method: "POST", path: "/productOrderingManagement/v4/productOrder", body: { description: "5G backhaul to a new site", relatedParty: [{ id: "ACC-MOI", role: "customer" }], productOrderItem: [{ quantity: 1, productOffering: { id: "P2P-2" }, product: { place: [{ id: "CO-WB", role: "A-end" }, { id: "CO-MS", role: "B-end" }] } }] }, identity: operator, scope: "act", caller: { kind: "key", label: "Ooredoo BSS" }, origin: "https://qnbn.example" });
  const before = runs.length;
  const r = await place();
  assert.equal(r.status, 201);
  assert.match(r.body.note.at(-1).text, /Picked up by the AI workforce: “New service order \(from Dynamics 365\)” started/);
  assert.equal(runs.length, before + 1);
  const e = entry(r.body.id);
  assert.equal(e.channel, "tmf");
  assert.equal(e.from, "Ooredoo BSS (TMF622)");
  await save({ fromTmf: false });
  const closed = await place();
  assert.equal(closed.status, 403);
  assert.match(closed.body.message, /switched off/);
  assert.equal(runs.length, before + 1);
});

test("the intake's routes have their permissions: its state for the operations view, Admin's lists for Global Administrators, starts for those who start missions", async () => {
  const { readRuleFor, ruleFor } = await import("../server/access.js");
  await import("../server/routes/order-intake.js");
  assert.equal(readRuleFor("/api/order-intake").permission, "view.operations");
  assert.equal(readRuleFor("/api/order-intake/options").permission, "*");
  for (const p of ["/api/order-intake/look", "/api/order-intake/waiting/start", "/api/order-intake/orders/SO-26-9303/retry"]) assert.equal(ruleFor("POST", p).permission, "missions.start", p);
});

test("an order placed elsewhere keeps its number, its reference and when it was placed; the platform's own numbers skip the ones taken", async () => {
  const { addWorkingDays } = await import("../server/qnbn-data.js");
  const base = { client: "ACC-MOI", product: "P2P-2", from: "CO-WB", to: "CO-MS", by: "Test" };
  const placed = new Date(Date.now() - 2 * 86_400_000).toISOString();
  const kept = await qnbn.createOrder({ ...base, id: "so-26-0420", externalId: "  CRM ref 42 ", orderedAt: placed });
  assert.equal(kept.id, "SO-26-0420");
  assert.equal(kept.externalId, "CRM ref 42");
  assert.equal(kept.orderedAt, placed);
  assert.deepEqual(kept.stages[0], { stage: "Received", at: placed });
  assert.equal(Date.parse(kept.committedAt), addWorkingDays(Date.parse(placed), kept.targetDays), "the committed date runs from when the client ordered");
  // Never twice (its own or one of the history's), and never a number in another form.
  await assert.rejects(qnbn.createOrder({ ...base, id: "SO-26-0420" }), (error) => error.status === 409 && /SO-26-0420 is already one of QNBN's orders/.test(error.message));
  await assert.rejects(qnbn.createOrder({ ...base, id: qnbn.orders({ status: "completed", limit: 1 }).items[0].id }), { status: 409 });
  await assert.rejects(qnbn.createOrder({ ...base, id: "ORD-42" }), { status: 400 });
  // A time still to come is when the platform took the order.
  const before = Date.now();
  const own = await qnbn.createOrder({ ...base, orderedAt: new Date(before + 86_400_000).toISOString() });
  assert.ok(Date.parse(own.orderedAt) >= before && Date.parse(own.orderedAt) <= Date.now());
  // The platform's next number is skipped when an order came in with it; each order has a new service of its own.
  const [, yy, n] = own.id.match(/^SO-(\d{2})-(\d+)$/);
  const taken = await qnbn.createOrder({ ...base, id: `SO-${yy}-${Number(n) + 1}` });
  const next = await qnbn.createOrder(base);
  assert.equal(next.id, `SO-${yy}-${Number(n) + 2}`);
  assert.equal(new Set([kept, own, taken, next].map((o) => o.service)).size, 4);
});

test("a read-only module's list is read from its own environment once the module is on, and never written to: each order's status is kept in the app, said once", async (t) => {
  const { moduleState } = await import("../server/integration-modules.js");
  const rows = d365.rows;
  t.after(async () => {
    moduleState.use({});
    d365.rows = rows;
    config.dynamics.service = "";
    await settings.reset("process.intake");
  });
  const listed = () => orderIntake.options().sources.find((s) => s.key === FIELD_ORDERS.key);
  assert.equal(listed().connected, false, "not an environment this deployment reaches");
  moduleState.use({ modules: { fieldService: { enabled: true, url: FIELD_ORDERS.url } } });
  assert.equal(listed().connected, true);
  const mapping = Object.entries({ number: "name", client: "account", product: "product", aEnd: "aend", bEnd: "bend", quantity: "", title: "" }).map(([part, field]) => ({ part, field }));
  await save({ source: FIELD_ORDERS.key, filters: [{ field: "status", op: "equals", value: "Unscheduled" }], mapping });
  assert.equal(view().writeBack.text, "Status kept in the app: Field Service is read only");
  d365.rows = [];
  await designerWatch.look(WATCH);
  d365.rows = [{ id: "WO-00042", name: "WO-00042", recipient: null, entity: FIELD_ORDERS.entity, d365Id: guid(42), link: null, values: { name: "WO-00042", account: "ACC-MOI", product: "P2P-2", aend: "CO-WB", bend: "CO-MS", status: "Unscheduled" }, source: FIELD_ORDERS.key }];
  const writes = d365.writes.length;
  const started = runs.length;
  await designerWatch.look(WATCH);
  assert.equal(runs.length, started + 1);
  move(runs.at(-1).id, { status: "completed", statusText: "Order accepted · survey booked · client told" });
  await orderIntake.settled();
  assert.equal(d365.writes.length, writes, "nothing is written to Field Service");
  const e = entry("WO-00042");
  assert.equal(e.state, "completed");
  assert.deepEqual(e.writeBack, { step: "completed", value: "Completed: accepted and planned", ok: null, pending: false, error: null, kept: true });
  const said = orderIntake.journeyInfo(e.orderId).events.filter((x) => x.label === "Status kept in the app");
  assert.deepEqual(said.map((x) => x.detail), ["Status kept in the app: Field Service is read only"], "said once, for all its steps");
  // Field Service sharing the environment the app writes to is no less read only.
  config.dynamics.service = FIELD_ORDERS.url;
  assert.equal(view().writeBack.text, "Status kept in the app: Field Service is read only");
});

test("Dynamics 365's Prepare step adds the intake status column to the service orders of an environment prepared before it", async () => {
  const { ORDER } = await import("../server/qnbn-d365-schema.js");
  const { dataversePlan } = await import("../server/integration-requirements.js");
  const { checkDataverse, prepareSteps } = await import("../server/integration-dataverse.js");
  const plan = dataversePlan({ edition: "telecom", roles: ["service"] });
  const id = `columns:${ORDER.logical}`;
  assert.ok(plan.components.find((c) => c.id === id).columns.some((c) => c.schema === "qnbn_IntakeStatus"));
  const had = ORDER.columns.filter((c) => c.schema !== "qnbn_IntakeStatus").map((c) => c.schema.toLowerCase());
  const tables = new Set(plan.components.flatMap((c) => (c.type === "standard" ? [c.logical] : c.type === "table" ? [c.table.logical] : [])));
  const snapshot = { tables, columns: new Map([[ORDER.logical, new Set(had)]]), keys: new Map(), options: new Map(), solutions: null, queues: null, subjects: null, currency: null, role: null, user: null, environment: null, errors: [] };
  const item = checkDataverse(plan, snapshot).items.find((i) => i.id === id);
  assert.equal(item.status, "partial");
  assert.deepEqual(item.missing, ["qnbn_intakestatus"]);
  const posted = [];
  const dv = { list: async () => had.map((LogicalName) => ({ LogicalName })), request: async (method, where, { body }) => void posted.push({ method, where, body }) };
  const step = prepareSteps(plan, [item]).find((s) => s.id === id);
  assert.match(await step.run(dv), /added 1: qnbn_intakestatus/);
  assert.deepEqual(posted.map((p) => [p.method, p.where, p.body.SchemaName, p.body.MaxLength]), [["POST", `EntityDefinitions(LogicalName='${ORDER.logical}')/Attributes`, "qnbn_IntakeStatus", 200]]);
});
