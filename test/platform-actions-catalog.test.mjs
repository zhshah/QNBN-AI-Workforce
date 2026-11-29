// The platform's action catalog (server/actions/*.js): every module's actions defined once, each with its risk, the
// person's permission it needs and the agent operation that governs it, in the editions it belongs to. Each one is run
// through runAction with the module it wraps stubbed where that would send, start or reach Azure; every send and write
// only says what it would do in a practice run. Nothing reaches Azure, a phone or an inbox, and every file the app would
// keep under data/ goes to a temporary folder.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { syncBuiltinESMExports } from "node:module";
import { fileURLToPath } from "node:url";

for (const [key, value] of Object.entries({ ACS_ENDPOINT: "https://acs.example.invalid", VOICELIVE_ENDPOINT: "https://ai.example.invalid", EMBEDDING_ENDPOINT: "https://ai.example.invalid", SEARCH_ENDPOINT: "https://search.example.invalid", CHAT_DEPLOYMENT: "" })) process.env[key] ??= value;
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "platform-actions-catalog-"));
const temp = (name) => path.join(scratch, name);
Object.assign(process.env, {
  NOC_DATA_DIR: scratch,
  SETTINGS_FILE: temp("settings.json"),
  PLATFORM_EVENTS_FILE: temp("events.json"),
  PLATFORM_ACTIONS_FILE: temp("actions.json"),
  AGENT_ACCESS_FILE: temp("agent-access.json"),
  ACCESS_FILE: temp("access.json"),
  GUARDRAILS_FILE: temp("guardrails.json"),
  HUMAN_LOOP_FILE: temp("human-loop.json"),
  QNBN_FILE: temp("qnbn.json"),
  QNBN_INVENTORY_FILE: temp("qnbn-inventory.json"),
  FORESIGHT_FILE: temp("foresight.json"),
  SIGNAL_HUB_FILE: temp("signal-hub.json"),
  TMF_FILE: temp("tmf.json"),
  BTWIN_FILE: temp("business-twin.json"),
  COPILOT_FILE: temp("copilot.json"),
  LEADS_FILE: temp("leads.json"),
  TEAMS_FILE: temp("teams.json"),
  D365_RECORDS_FILE: temp("d365-records.json"),
  D365_OUTBOX_FILE: temp("d365-outbox.json"),
  DIRECTORY_FILE: temp("directory.json"),
  DIRECTORY_SNAPSHOT_FILE: temp("directory-snapshot.json"),
  INDUSTRY_FILE: temp("industry.json"),
  PLATFORM_FILE: temp("platform.json"),
  INTEGRATIONS_FILE: temp("integrations.json"),
  D365_SERVICE_URL: "",
  D365_SALES_URL: "",
  D365_CONTACT_CENTER_URL: "",
  D365_READ_URL: "",
  D365_FLAVOUR: "",
});

// ---- every read and write under data/ goes to the scratch folder (the mission engine and the channels have no override) ----
const DATA = path.resolve(import.meta.dirname, "..", "data");
const SHADOW = temp("data");
fs.mkdirSync(SHADOW, { recursive: true });
const shadowOf = (p) => {
  if (typeof p !== "string" && !(p instanceof URL)) return p;
  const abs = path.resolve(p instanceof URL ? fileURLToPath(p) : p);
  if (abs.toLowerCase() === DATA.toLowerCase()) return SHADOW;
  const rel = path.relative(DATA, abs);
  return rel && !rel.startsWith("..") && !path.isAbsolute(rel) ? path.join(SHADOW, rel) : p;
};
const ONE = ["readFile", "writeFile", "appendFile", "mkdir", "rm", "rmdir", "unlink", "readdir", "stat", "lstat", "access", "open", "utimes", "truncate"];
const TWO = ["rename", "copyFile", "link"];
const wrap = (target, names, two) => {
  for (const name of names) {
    const original = target[name];
    if (typeof original !== "function") continue;
    target[name] = two ? (a, b, ...rest) => original.call(target, shadowOf(a), shadowOf(b), ...rest) : (p, ...rest) => original.call(target, shadowOf(p), ...rest);
  }
};
wrap(fsp, ONE, false);
wrap(fsp, TWO, true);
wrap(fs, [...ONE, ...ONE.map((n) => `${n}Sync`), "existsSync", "exists", "createReadStream", "createWriteStream"], false);
wrap(fs, [...TWO, ...TWO.map((n) => `${n}Sync`)], true);
syncBuiltinESMExports();
process.on("exit", () => fs.rmSync(scratch, { recursive: true, force: true }));

// Colleagues in Microsoft Entra ID.
const uid = (n) => `eeeeeeee-0000-4000-8000-${String(n).padStart(12, "0")}`;
const user = (n, name, upn, extra = {}) => ({ id: uid(n), displayName: name, userPrincipalName: upn, mail: upn, jobTitle: null, department: null, accountEnabled: true, userType: "Member", ...extra });
fs.writeFileSync(process.env.DIRECTORY_SNAPSHOT_FILE, JSON.stringify({ version: 1, source: "snapshot", syncedAt: "2026-11-01T00:00:00.000Z", users: [user(1, "Aisha Al-Thani", "aisha@contoso.test", { jobTitle: "NOC Duty Manager", department: "Network Operations" }), user(2, "Hamad Saleh", "hamad@contoso.test", { jobTitle: "Field Engineer" })], groups: [] }));

const { industry } = await import("../server/industry.js");
await import("../server/actions/index.js");
const { runAction, listActions, getAction, actionsReady } = await import("../server/platform-actions.js");
const { access, PERMISSIONS } = await import("../server/access.js");
const { agentAccess } = await import("../server/agent-access.js");
const { directory } = await import("../server/directory.js");
const { people } = await import("../server/entra-people.js");
const { CONTACTS } = await import("../server/personas.js");
const { mailer } = await import("../server/mailer.js");
const { sms } = await import("../server/sms.js");
const { whatsapp } = await import("../server/whatsapp.js");
const { teams } = await import("../server/teams.js");
const { workflows } = await import("../server/workflows.js");
const { designer } = await import("../server/designer.js");
const { crm } = await import("../server/crm.js");
const { humanLoop } = await import("../server/human-loop.js");
const { systemHealth } = await import("../server/system-health.js");
const { valueLedger } = await import("../server/value.js");
const { goals } = await import("../server/goals.js");
const { foresight } = await import("../server/foresight.js");
const { qnbn } = await import("../server/qnbn.js");
const { localRecords } = await import("../server/d365-records.js");
const { warRoom } = await import("../server/noc/war-room.js");
const { searchForTests } = await import("../server/actions/knowledge.js");
await actionsReady;
await directory.load();
await qnbn.load();

const telecom = industry.pack("telecom");
const hospitality = industry.pack("hospitality");
const realActive = industry.active.bind(industry);
const useEdition = (pack) => void (industry.active = () => pack);
useEdition(telecom);
after(() => void (industry.active = realActive));

// People with exactly the permissions they are given (Access management's roles stand aside).
access.effective = (identity) => ({ roles: [], all: Boolean(identity.all), permissions: new Set(identity.all ? PERMISSIONS.map((p) => p.key) : (identity.permissions ?? [])), approvalLimit: null });
const person = (permissions, name = "Noor Test") => ({ kind: "signed-in", id: `id-${name}`, name, upn: null, permissions });
const everyone = { kind: "signed-in", id: "id-admin", name: "Fatima Admin", upn: null, all: true };

// A contact of the edition and the channels, recorded.
CONTACTS.c_test_desk = { key: "c_test_desk", name: "Rania Test", role: "Service Desk Lead", department: "Client Service", organisation: "QNBN", phone: "+97455500011", email: "rania.test@contoso.test", realEmail: "rania.test@contoso.test" };
CONTACTS.c_test_crew = { key: "c_test_crew", name: "Basel Crew", role: "Splicing crew", organisation: "Gulf FiberWorks", phone: "", email: null, realEmail: null };
const sent = [];
mailer.send = async (spec) => (sent.push({ channel: "email", ...spec }), { id: `M-${sent.length}`, status: spec.simulated ? "simulated" : "sent", deliveredTo: spec.to?.realEmail ?? null, to: spec.to });
sms.send = async (spec) => (sent.push({ channel: "sms", ...spec }), { id: `S-${sent.length}`, status: spec.simulated ? "simulated" : "sent", phone: spec.to });
whatsapp.send = async (spec) => (sent.push({ channel: "whatsapp", ...spec }), { id: `W-${sent.length}`, status: "held", reason: "waiting for this number to write (24-hour rule)", phone: spec.to });
people.search = async () => [];
industry.ensureIndexed = async () => {};

const CATALOG = [
  ["message.email", "send", "messages.send", "email.send", null],
  ["message.sms", "send", "messages.send", "sms.send", null],
  ["message.whatsapp", "send", "messages.send", "whatsapp.send", null],
  ["message.teams", "send", "messages.send", "teams.send", null],
  ["crm.find", "read", "view.operations", "guest.read", null],
  ["crm.create", "write", "missions.start", "crm.write", null],
  ["crm.update", "write", "missions.start", "crm.write", null],
  ["knowledge.search", "read", null, null, null],
  ["records.search", "read", "view.operations", "guest.read", null],
  ["fabric.query", "read", "view.fabric", null, null],
  ["process.list", "read", "view.operations", null, null],
  ["process.start", "write", "missions.start", "handoff.start", null],
  ["mission.list", "read", "view.operations", null, null],
  ["mission.get", "read", "view.operations", null, null],
  ["people.find", "read", null, null, null],
  ["contact.find", "read", "view.operations", null, null],
  ["person.task", "send", "missions.start", "handoff.start", null],
  ["humanloop.queue", "read", "view.operations", null, null],
  ["health.status", "read", "view.operations", null, null],
  ["time.now", "read", null, null, null],
  ["value.summary", "read", "view.finance", "finance.read", null],
  ["goals.status", "read", "view.operations", null, null],
  ["foresight.predictions", "read", "view.operations", null, null],
  ["connection.list", "read", "view.operations", null, null],
  ["connection.call", "send", "missions.start", "connection.call", null],
  ["network.status", "read", "view.operations", null, ["telecom"]],
  ["network.alarms", "read", "view.operations", null, ["telecom"]],
  ["network.incident", "read", "view.operations", null, ["telecom"]],
  ["client.services", "read", "view.crm", "guest.read", ["telecom"]],
  ["order.create", "write", "missions.start", "crm.write", ["telecom"]],
  ["order.status", "read", "view.crm", "guest.read", ["telecom"]],
  ["ticket.create", "write", "missions.start", "crm.write", ["telecom"]],
  ["playbook.start", "write", "missions.start", "handoff.start", ["telecom"]],
  ["booking.find", "read", "view.guests", "guest.read", ["hospitality"]],
  ["guest.request", "write", "missions.start", "handoff.start", ["hospitality"]],
];

test("the catalog: every action once, with its risk, the person's permission, the agent's operation and its editions", () => {
  for (const [id, risk, permission, agentOp, editions] of CATALOG) {
    const a = getAction(id);
    assert.ok(a, `${id} is defined`);
    assert.deepEqual([a.risk, a.permission, a.agentOp, a.editions ? [...a.editions] : null], [risk, permission, agentOp, editions], id);
    assert.ok(a.description.length > 40 && a.inputs.every((i) => i.label), `${id} says what it does and names its inputs`);
  }
  assert.equal(listActions({ edition: null }).length, CATALOG.length, "and nothing else");
  assert.ok(!listActions({ edition: "hospitality" }).some((a) => a.editions?.includes("telecom")));
  assert.ok(!listActions({ edition: "telecom" }).some((a) => a.id === "booking.find"));
  assert.deepEqual(listActions({ identity: person(["view.operations"]), edition: "telecom" }).filter((a) => a.risk !== "read").map((a) => a.id), [], "a viewer is offered no send or write");
});

test("practice runs only say what they would do: nothing is sent, started, asked for or written", async () => {
  const touched = [];
  const guard = (target, names) => {
    const saved = names.map((n) => [n, target[n]]);
    for (const n of names) target[n] = async () => (touched.push(n), assert.fail(`${n} ran in a practice run`));
    return () => saved.forEach(([n, f]) => (target[n] = f));
  };
  const restore = [guard(mailer, ["send"]), guard(sms, ["send"]), guard(whatsapp, ["send"]), guard(teams, ["sendCardTo"]), guard(workflows, ["start", "update"]), guard(agentAccess, ["request"]), guard(qnbn, ["createOrder", "openTicket"])];
  const scenario = { id: "SC-ABC123", name: "Escalate a late order", description: "", leadAgent: "frontoffice", trigger: { type: "manual" }, subject: { type: "none" }, steps: [{ id: "s1" }] };
  const scenarios = designer.editionScenarios;
  designer.editionScenarios = () => [scenario];
  const kept = (await localRecords()).length;
  const service = qnbn.services({ client: "ACC-OOREDOO", limit: 1 }).items[0] ?? qnbn.services({ limit: 1 }).items[0];
  const { playbookList } = await import("../server/noc/workforce.js");
  const { loadNoc } = await import("../server/noc/registry.js");
  await loadNoc();
  const playbook = playbookList()[0];
  try {
    const runs = [
      ["message.email", { to: "contact:c_test_desk", subject: "Your order", message: "It is on its way." }],
      ["message.sms", { to: "contact:c_test_desk", message: "On our way" }],
      ["message.whatsapp", { to: "contact:c_test_desk", message: "On our way" }],
      ["message.teams", { to: `user:${uid(1)}`, title: "Heads-up", message: "MI-26-0412 is yours" }],
      ["crm.create", { table: "case", fields: { title: "Fibre cut at Lusail", client: "Ooredoo" } }],
      ["crm.update", { table: "case", id: "SR-26-100001", fields: { status: "Resolved" } }],
      ["process.start", { process: "Escalate a late order", inputs: { Order: "SO-26-4100" } }],
      ["person.task", { person: "contact:c_test_desk", title: "Call the client back" }],
      ["order.create", { client: "Ooredoo", from: "CO-WB", to: "CO-LS", connections: 2 }],
      ["ticket.create", { service: service.id, priority: "P2", title: "Link down" }],
      ["playbook.start", { playbook: playbook.id, args: {} }],
    ];
    for (const [id, input] of runs) {
      const r = await runAction(id, input, { identity: everyone, via: "console", practice: true });
      assert.equal(r.status, "done", `${id}: ${r.summary}`);
      assert.match(r.summary, /^Would/, id);
      assert.equal(r.data.practice, true, id);
    }
    assert.equal((await runAction("crm.create", { table: "case", fields: {} }, { identity: everyone, practice: true })).status, "invalid", "a practice run refuses what the real one would");
    useEdition(hospitality);
    crm.get = (id) => (id === "G1001" ? { id: "G1001", fullName: "Ms. Sara Lane", booking: { confirmation: "ATH-100001", roomNumber: "1204", checkIn: "2026-11-27", checkOut: "2026-11-30", status: "CheckedIn", roomType: "Deluxe" } } : null);
    const g = await runAction("guest.request", { guest: "G1001", request: "Two extra towels", category: "housekeeping" }, { identity: everyone, practice: true });
    assert.match(g.summary, /^Would hand Ms\. Sara Lane's request to /);
  } finally {
    useEdition(telecom);
    restore.forEach((r) => r());
    designer.editionScenarios = scenarios;
  }
  assert.deepEqual(touched, []);
  assert.equal((await localRecords()).length, kept, "no record was written");
});

test("messages go out the way a process's steps send them, only to people on file", async () => {
  sent.length = 0;
  const email = await runAction("message.email", { to: "rania.test@contoso.test", subject: "Your order", message: "Dear Rania,\n\nIt is on its way." }, { agent: "frontoffice", via: "agent" });
  assert.equal(email.status, "done", email.summary);
  assert.match(email.summary, /^Emailed Rania Test/);
  assert.deepEqual([sent[0].to.realEmail, sent[0].agentKey, sent[0].blocks.length], ["rania.test@contoso.test", "frontoffice", 2]);
  assert.equal(email.data.to.ref, "contact:c_test_desk", "the run's data names the person, never their address");

  const stranger = await runAction("message.email", { to: "someone@elsewhere.example", subject: "Hi", message: "Hello" }, { agent: "frontoffice" });
  assert.equal(stranger.status, "forbidden");
  assert.match(stranger.summary, /only people the organisation knows/);

  const text = await runAction("message.sms", { to: "contact:c_test_crew", message: "Crew needed" }, { agent: "operations" });
  assert.match(text.summary, /^Kept as a preview, not sent to Basel Crew/, "no mobile number: a preview, as a designed step");

  const wa = await runAction("message.whatsapp", { to: "+974 5550 0011", message: "On our way" }, { identity: person(["messages.send"]) });
  assert.match(wa.summary, /^Held for Rania Test/);
  assert.equal(sent.at(-1).author, "operator");

  // Inside a practice mission: recorded, not sent, and linked to the mission.
  const real = { get: workflows.get, update: workflows.update };
  const linked = [];
  workflows.get = (id) => (id === "WF-AAAAAA" ? { id, title: "Practice run", trigger: "signal", guestId: null, data: { autopilot: true }, emails: [], createdAt: new Date().toISOString() } : real.get.call(workflows, id));
  workflows.update = async (id, fn) => {
    const x = { emails: [], texts: [] };
    fn(x);
    linked.push([id, x]);
  };
  try {
    const inMission = await runAction("message.email", { to: "contact:c_test_desk", subject: "Status", message: "Done" }, { agent: "frontoffice", via: "designer", gated: true, missionId: "WF-AAAAAA" });
    assert.match(inMission.summary, /^Recorded for Rania Test \(Service Desk Lead, QNBN\), not sent \(a practice mission\)/);
    assert.deepEqual([sent.at(-1).simulated, sent.at(-1).workflowId], [true, "WF-AAAAAA"]);
    assert.deepEqual(linked[0][1].emails, [`M-${sent.length}`]);
  } finally {
    Object.assign(workflows, real);
  }

  // Microsoft Teams: a colleague who added the app gets a card.
  const cards = [];
  Object.defineProperty(teams, "enabled", { value: true, configurable: true });
  const realTeams = { hasApp: teams.hasApp, sendCardTo: teams.sendCardTo, cardContext: teams.cardContext };
  teams.hasApp = () => true;
  teams.cardContext = () => ({ product: "QNBN AI Workforce", brand: "QNBN", logo: null, photo: () => null, url: (p) => p });
  teams.sendCardTo = async (who, content, summary) => (cards.push({ who, content, summary }), { ok: true, copy: {} });
  try {
    const card = await runAction("message.teams", { to: "aisha@contoso.test", title: "MI-26-0412", message: "The war room needs you" }, { agent: "operations", via: "agent" });
    assert.match(card.summary, /^Sent in Microsoft Teams to Aisha Al-Thani/);
    assert.equal(cards[0].who.id, uid(1));
    assert.equal(agentAccess.decide("operations", "teams.send").mode, "allow", "every agent may send Teams messages, like its other channels");
    teams.hasApp = () => false;
    assert.equal((await runAction("message.teams", { to: `user:${uid(2)}`, title: "Hi", message: "Hello" }, { agent: "operations" })).status, "failed", "someone without the app is not reached");
  } finally {
    Object.assign(teams, realTeams);
    delete teams.enabled;
  }
});

test("records: the Designer's lists read with conditions; Dynamics 365 writes kept in the app without it, large ones for a person", async () => {
  const found = await runAction("crm.find", { source: "Service orders", filters: [{ field: "status", op: "equals", value: "Open" }], limit: 3 }, { identity: person(["view.operations"]) });
  assert.equal(found.status, "done", found.summary);
  assert.ok(found.data.rows.length <= 3 && found.data.rows.every((r) => r.values.status === "Open"));
  assert.ok(found.data.fields.some((f) => f.key === "stage"));
  assert.equal((await runAction("crm.find", { source: "nothing-like-it" }, {})).status, "invalid");

  const made = await runAction("crm.create", { table: "case", fields: { title: "Fibre cut at Lusail", client: "Ooredoo" } }, { agent: "operations", via: "agent" });
  assert.equal(made.status, "done", made.summary);
  assert.deepEqual([made.data.table, made.data.local], ["case", true]);
  const changed = await runAction("crm.update", { table: "case", id: made.data.id, fields: { status: "Resolved" } }, { agent: "operations" });
  assert.equal(changed.status, "done", changed.summary);
  const kept = await localRecords();
  assert.deepEqual(kept.slice(0, 2).map((r) => r.op), ["update", "create"]);

  const big = await runAction("crm.create", { table: "opportunity", fields: { name: "National backbone", client: "Ooredoo", value: "QAR 2,400,000" } }, { agent: "frontoffice", via: "designer", gated: true });
  assert.equal(big.status, "needs_approval");
  assert.match(big.summary, /Needs a person's approval first/);
  assert.equal((await runAction("crm.create", { table: "case", fields: {} }, { identity: everyone })).status, "invalid", "a case needs a title");
});

test("knowledge, records and Fabric: what the searches and the query found, within the person's permissions", async () => {
  searchForTests.use({
    searchSources: async (query, options) => ({ hits: [{ id: "doc-1", title: "Splice closure maintenance", docType: "industry", category: options.industry, content: "Inspect closures every six months." }], filter: "x" }),
    records: async (query, options) => ({ hits: [{ id: "record-telecom-client-ACC-OOR", label: "Client", kind: "client", title: "Ooredoo (OOR)", content: "A QNBN client", key: "client:ACC-OOR", recordId: "ACC-OOR" }], filter: options.kind }),
    runQuery: async (kql) => ({ columns: [{ name: "Priority", type: "string" }, { name: "Count", type: "long" }], rows: Array.from({ length: 30 }, (_, i) => ({ Priority: `P${i}`, Count: i })), truncated: false, ms: 12, database: "qnbn", kql }),
  });
  try {
    const k = await runAction("knowledge.search", { query: "closure maintenance" }, { agent: "operations" });
    assert.deepEqual([k.status, k.data.results[0].title, k.data.results[0].from], ["done", "Splice closure maintenance", "The organisation's documents"]);
    const r = await runAction("records.search", { query: "ooredoo", kind: "clients" }, { identity: person(["view.operations"]) });
    assert.equal(r.data.results[0].key, "client:ACC-OOR");
    const f = await runAction("fabric.query", { kql: "Tickets | summarize count() by Priority", limit: 5 }, { identity: person(["view.fabric"]) });
    assert.deepEqual([f.data.rows.length, f.data.rowCount, f.data.truncated], [5, 30, true]);
    assert.equal((await runAction("fabric.query", { kql: "Tickets" }, { identity: person(["view.operations"]) })).status, "forbidden");
  } finally {
    searchForTests.reset();
  }
  const refused = await runAction("fabric.query", { kql: ".drop table Tickets" }, { identity: person(["view.fabric"]) });
  assert.ok(["invalid", "unavailable"].includes(refused.status), "a management command never runs");
});

test("processes and missions: a designed process starts as the person, handed its inputs; missions read with their steps", async () => {
  const scenario = { id: "SC-ABC123", name: "Escalate a late order", description: "When an order slips", leadAgent: "frontoffice", trigger: { type: "manual" }, subject: { type: "none" }, known: ["Client"], steps: [{ id: "s1" }, { id: "s2" }] };
  const real = { editionScenarios: designer.editionScenarios, start: workflows.start, asOperator: workflows.asOperator, list: workflows.list, get: workflows.get };
  const started = [];
  const operators = [];
  designer.editionScenarios = () => [scenario];
  workflows.start = async (type, input) => (started.push({ type, input }), { id: "WF-BBBBBB", title: input.scenario.name, status: "working" });
  workflows.asOperator = (by, fn) => (operators.push(by), fn());
  const mission = { id: "WF-BBBBBB", type: "custom", label: "Designed scenario", title: "Escalate a late order", lead: "frontoffice", status: "awaiting_approval", statusText: "Waiting for Aisha", guestName: null, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), steps: [{ key: "s1", title: "Check the order", status: "done", detail: "Late by 2 days" }, { key: "s2", title: "Approve the credit", status: "waiting", detail: "With Aisha" }], data: { scenario, log: [{ answers: { Order: "SO-26-4100" } }, { answers: { "Credit due": "QAR 1,200" } }] }, access: { pending: [{ what: "approve the credit", nominee: "Aisha Al-Thani", at: new Date().toISOString() }] } };
  workflows.list = () => [mission, { ...mission, id: "WF-CCCCCC", status: "completed", data: { autopilot: true } }];
  workflows.get = (id) => (id === mission.id ? mission : null);
  try {
    const listed = await runAction("process.list", { search: "late" }, { identity: person(["view.operations"]) });
    assert.deepEqual(listed.data.processes.map((p) => [p.id, p.lead, p.inputs]), [["SC-ABC123", "Reem", ["Client"]]]);
    const run = await runAction("process.start", { process: "SC-ABC123", inputs: { Order: "SO-26-4100" } }, { identity: person(["missions.start"], "Aisha Al-Thani"), via: "console" });
    assert.equal(run.status, "done", run.summary);
    assert.equal(run.data.missionId, "WF-BBBBBB");
    const { input } = started[0];
    assert.deepEqual([started[0].type, input.trigger, input.handoff.answers, input.scenario.known], ["custom", "operator", { Order: "SO-26-4100" }, ["Client", "Order"]]);
    assert.equal(operators[0].name, "Aisha Al-Thani", "started as the person: the lead agent's job rules apply to them");
    assert.equal((await runAction("process.start", { process: "No such process" }, { identity: everyone })).status, "invalid");
    assert.equal((await runAction("process.start", { process: "SC-ABC123" }, { agent: "frontoffice", via: "agent" })).status, "done", "an agent may hand work on");

    const waiting = await runAction("mission.list", { status: "waiting" }, { identity: person(["view.operations"]) });
    assert.deepEqual(waiting.data.missions.map((m) => m.id), ["WF-BBBBBB"], "practice missions are left out");
    const one = await runAction("mission.get", { id: "wf-bbbbbb" }, { identity: person(["view.operations"]) });
    assert.deepEqual(one.data.recorded, { Order: "SO-26-4100", "Credit due": "QAR 1,200" });
    assert.deepEqual(one.data.waitingFor.map((w) => w.who), ["Aisha Al-Thani"]);
    assert.equal(one.link, "/?mission=WF-BBBBBB");
  } finally {
    Object.assign(workflows, { start: real.start, asOperator: real.asOperator, list: real.list, get: real.get });
    designer.editionScenarios = real.editionScenarios;
  }
});

test("people: colleagues and contacts found with their references; a task handed over without waiting", async () => {
  const found = await runAction("people.find", { search: "aisha" }, { identity: person(["view.operations"]) });
  assert.deepEqual(found.data.people.map((p) => [p.ref, p.kind, p.role]), [[`user:${uid(1)}`, "colleague", "NOC Duty Manager"]]);
  const contacts = await runAction("contact.find", { search: "rania" }, { identity: person(["view.operations"]) });
  assert.deepEqual(contacts.data.contacts.map((c) => c.ref), ["contact:c_test_desk"]);

  sent.length = 0;
  const colleague = await runAction("person.task", { person: `user:${uid(1)}`, title: "Join the war room", dueMinutes: 30 }, { agent: "operations", via: "agent" });
  assert.equal(colleague.status, "done", colleague.summary);
  const r1 = agentAccess.get(colleague.data.requestId);
  assert.deepEqual([r1.kind, r1.op, r1.payload.task.assignee, r1.payload.nominee.id, r1.payload.approvalType], ["task", "handoff.start", "Aisha Al-Thani", uid(1), "tasks"]);
  assert.equal(sent.length, 0, "a colleague is told on the card, not by a message");

  const contact = await runAction("person.task", { person: "contact:c_test_desk", title: "Call the client back", message: "About SO-26-4100" }, { identity: person(["missions.start"], "Aisha Al-Thani"), via: "console" });
  assert.equal(contact.status, "done", contact.summary);
  assert.equal(sent.at(-1).channel, "sms", "a contact with a mobile number is texted");
  assert.match(sent.at(-1).text, /Call the client back/);
  const r2 = agentAccess.get(contact.data.requestId);
  assert.equal(r2.payload.nominee, undefined, "a colleague confirms a contact's task");
  assert.match(r2.payload.card.facts.find(([k]) => k === "From")[1], /Aisha Al-Thani/);
  for (const r of [r1, r2]) await agentAccess.decideRequest(r.id, true, "Test");
  assert.equal(agentAccess.get(r1.id).status, "approved", "marked done later, nothing waits on it");
});

test("the operation at a glance: the queue, health, the calendar, value, goals and predictions", async () => {
  const realView = humanLoop.view;
  humanLoop.view = () => ({ alerts: { on: true }, stats: { withPeople: 1, withAgents: 0, takenToday: 2, medianTakeMinutes: 4 }, cases: [{ id: "HL-AAAAAA", kind: "approval", kindLabel: "approval", title: "Approve the credit", status: "waiting", statusLabel: "Waiting", minutes: 12, agent: { name: "Amira" }, amount: 1200, next: "Next: Teams to Aisha in 3 min" }, { id: "HL-BBBBBB", kind: "email", kindLabel: "email", title: "Done one", status: "resolved", statusLabel: "Resolved", minutes: 50 }] });
  const queue = await runAction("humanloop.queue", {}, { identity: person(["view.operations"]) });
  humanLoop.view = realView;
  assert.deepEqual([queue.data.waiting, queue.data.items.map((i) => i.id)], [1, ["HL-AAAAAA"]]);

  const real = { summary: systemHealth.summary, view: systemHealth.view, incident: systemHealth.incident };
  systemHealth.summary = () => ({ state: "degraded", label: "1 degraded", open: 1, critical: 0, warning: 1, at: new Date().toISOString(), services: [{ id: "IN-1" }] });
  systemHealth.incident = () => ({ id: "IN-1", service: "SMS", groupLabel: "Communications", severity: "warning", since: new Date().toISOString(), detail: "Infobip answers slowly", acknowledged: null });
  systemHealth.view = () => ({ groups: [{ label: "Communications", checks: [{ label: "SMS", state: "degraded", detail: "slow", since: null }, { label: "Email", state: "ok", detail: "fine" }] }] });
  const health = await runAction("health.status", {}, { identity: person(["view.operations"]) });
  Object.assign(systemHealth, real);
  assert.deepEqual([health.data.state, health.data.incidents[0].service, health.data.notWorking.map((c) => c.service)], ["degraded", "SMS", ["SMS"]]);

  const now = await runAction("time.now", {}, {});
  assert.match(now.data.date, /^\d{4}-\d{2}-\d{2}$/);
  assert.match(now.data.time, /^\d{2}:\d{2}$/);
  assert.equal(typeof now.data.workingDay, "boolean");

  useEdition(hospitality);
  const ledger = valueLedger.ledger;
  valueLedger.ledger = async () => ({ period: { from: "2026-08-29", to: "2026-11-26", days: 90, source: "model" }, total90: 900_000, runRate: { perDay: 10_000, perYear: 3_650_000 }, last90: { created: 1_000_000, cost: 100_000, categories: [{ label: "Revenue", subtotal: 600_000 }], sanity: { valuePerQarOfCost: 10 } }, today: { total: 8_000 } });
  try {
    const value = await runAction("value.summary", {}, { identity: person(["view.finance"]) });
    assert.deepEqual([value.data.totalQar, value.data.valuePerQarOfCost, value.data.parts[0].label], [900_000, 10, "Revenue"]);
    assert.equal((await runAction("value.summary", {}, { identity: person(["view.operations"]) })).status, "forbidden", "finance figures need Finance figures");
    assert.equal((await runAction("value.summary", {}, { agent: "hr" })).status, "blocked", "an agent without finance data is refused");
  } finally {
    valueLedger.ledger = ledger;
    useEdition(telecom);
  }

  const realGoals = goals.view;
  goals.view = () => ({ halted: false, stats: { goals: 1, onTrack: 0, atRisk: 1, offTrack: 0 }, goals: [{ id: "GO-1", title: "No P1 breaches", metricLabel: "Tickets breaching soon", unit: "count", target: 0, direction: "max", ownerName: "Yousef", interventions: 1, state: { value: 2, status: "at_risk", forecast: 3, drivers: [{ title: "TT-26-18200" }] } }] });
  const g = await runAction("goals.status", {}, { identity: person(["view.operations"]) });
  goals.view = realGoals;
  assert.deepEqual([g.data.goals[0].status, g.data.goals[0].drivers], ["at risk", ["TT-26-18200"]]);

  const realPredictions = foresight.predictions;
  foresight.predictions = async () => ({ counts: { critical: 1, warning: 0, watch: 1 }, expectedLossQar: 50_000, items: [{ id: "FX-1", title: "Closure taking water", severity: "critical", probability: 0.82, at: null, detail: "Humidity rising", impact: { valueQar: 40_000 }, ownerName: "Yousef", nba: { title: "Dispatch a splicing crew" } }, { id: "FX-2", title: "Watch it", severity: "watch", probability: 0.2, nba: {} }] });
  const p = await runAction("foresight.predictions", { severity: "critical" }, { identity: person(["view.operations"]) });
  foresight.predictions = realPredictions;
  assert.deepEqual(p.data.predictions.map((x) => [x.id, x.chancePct, x.nextBestAction]), [["FX-1", 82, "Dispatch a splicing crew"]]);
});

test("the Telecommunications edition: the network now, a client's services, an order and its journey, a ticket", async () => {
  const status = await runAction("network.status", {}, { identity: person(["view.operations"]) });
  assert.equal(status.status, "done", status.summary);
  assert.ok(status.data.kpis.circuits > 0 && Array.isArray(status.data.problems));
  const alarms = await runAction("network.alarms", { minutes: 30 }, { identity: person(["view.operations"]) });
  assert.equal(alarms.status, "done", alarms.summary);
  assert.ok(alarms.data.groups.length <= 25 && alarms.data.latest.length <= 25);

  const aiView = warRoom.aiView;
  warRoom.aiView = async (args) => (args.id === "MI-26-0001" ? { output: { incident: { id: "MI-26-0001", title: "Fibre cut on LUS-WB-02", stage: "3 of 7: Splicing", eta: "Fri 27 Nov, 18:30", circuitsDown: 4 } } } : { error: "No major incident" });
  try {
    const inc = await runAction("network.incident", { id: "mi-26-0001" }, { identity: person(["view.operations"]) });
    assert.deepEqual([inc.data.incident.circuitsDown, inc.summary], [4, "MI-26-0001 · Fibre cut on LUS-WB-02: 3 of 7: Splicing · restoration expected Fri 27 Nov, 18:30"]);
    assert.equal((await runAction("network.incident", { id: "MI-99-9999" }, { identity: person(["view.operations"]) })).status, "invalid");
  } finally {
    warRoom.aiView = aiView;
  }

  const services = await runAction("client.services", { client: "Ooredoo" }, { identity: person(["view.crm"]) });
  assert.equal(services.status, "done", services.summary);
  assert.ok(services.data.services.length > 0 && services.data.circuits.some((c) => c.id === "OOR-5G-LUS"));
  assert.equal((await runAction("client.services", { client: "Ooredoo" }, { identity: person(["view.operations"]) })).status, "forbidden");

  const order = await runAction("order.create", { client: "Ooredoo", product: "P2P-2", from: "CO-WB", to: "CO-LS", connections: 2 }, { agent: "frontoffice", via: "agent" });
  assert.equal(order.status, "done", order.summary);
  const journey = await runAction("order.status", { id: order.data.orderId }, { identity: person(["view.crm"]) });
  assert.equal(journey.status, "done", journey.summary);
  assert.deepEqual([journey.data.id, journey.data.status], [order.data.orderId, "open"]);
  assert.ok(journey.data.timeline.length > 0);

  const service = qnbn.services({ status: "active", limit: 1 }).items[0];
  const ticket = await runAction("ticket.create", { service: service.id, priority: "P2", title: "Link down since 09:10" }, { identity: person(["missions.start"]) });
  assert.equal(ticket.status, "done", ticket.summary);
  assert.equal(qnbn.ticket(ticket.data.ticketId).priority, "P2");
  assert.equal((await runAction("ticket.create", { service: "QN-NOPE-1", title: "x" }, { identity: everyone })).status, "invalid");
  assert.equal((await runAction("playbook.start", { playbook: "no.such.playbook" }, { identity: everyone })).status, "invalid");

  useEdition(hospitality);
  try {
    assert.equal((await runAction("network.status", {}, { identity: everyone })).status, "unavailable", "not in this edition");
  } finally {
    useEdition(telecom);
  }
});

test("the Hospitality edition: a booking found, a guest's request handed to the right colleague", async () => {
  useEdition(hospitality);
  const guest = { id: "G1001", fullName: "Ms. Sara Lane", loyalty: { tier: "Gold" }, booking: { confirmation: "ATH-100001", roomNumber: "1204", checkIn: "2026-11-27", checkOut: "2026-11-30", status: "CheckedIn", roomType: "Deluxe" } };
  const real = { list: crm.list, get: crm.get, start: workflows.start };
  crm.list = () => [guest];
  crm.get = (id) => (id === "G1001" ? guest : null);
  const started = [];
  workflows.start = async (type, input) => (started.push({ type, input }), { id: "WF-DDDDDD", title: "Towels for Ms. Sara Lane", status: "working" });
  try {
    const found = await runAction("booking.find", { search: "sara lane" }, { identity: person(["view.guests"]) });
    assert.deepEqual(found.data.bookings.map((b) => [b.guestId, b.reference, b.room]), [["G1001", "ATH-100001", "1204"]]);
    const asked = await runAction("guest.request", { guest: "ATH-100001", request: "Two extra towels please", when: "6 pm" }, { agent: "concierge", via: "agent" });
    assert.equal(asked.status, "done", asked.summary);
    assert.deepEqual([started[0].type, started[0].input.request.category, started[0].input.request.at], ["guest_request", "other", "18:00"]);
    const doctor = await runAction("guest.request", { guest: "G1001", request: "My husband has chest pain and needs a doctor" }, { agent: "concierge" });
    assert.equal(doctor.status, "invalid", "a doctor is never a service request");
  } finally {
    Object.assign(crm, { list: real.list, get: real.get });
    workflows.start = real.start;
    useEdition(telecom);
  }
});
