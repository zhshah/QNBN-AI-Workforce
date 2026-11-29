// The AI workforce foundation (server/noc/workforce.js, services.js and their routes and views): playbooks are found by
// the NOC registry; handing work to the workforce starts a real mission tagged with the work it is about; every mission
// reads as a card (its lead, the agents, QNBN's people, the partners' agents and the clients, live steps, what waits for a
// person and the value); the day rolls up; QNBN's seven service lines carry live KPIs. Nothing here reaches Azure, the AI
// model, a phone or an inbox. The mission engine and the agents' access requests keep their state in data/ without an
// override, so every file under data/ is redirected to a temporary folder before the app is loaded.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { syncBuiltinESMExports } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";

for (const [key, value] of Object.entries({ ACS_ENDPOINT: "https://acs.example.invalid", VOICELIVE_ENDPOINT: "https://ai.example.invalid", EMBEDDING_ENDPOINT: "https://ai.example.invalid", SEARCH_ENDPOINT: "https://search.example.invalid", CHAT_DEPLOYMENT: "" })) process.env[key] ??= value;
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "noc-workforce-"));
const temp = (name) => path.join(scratch, name);
Object.assign(process.env, { NOC_DATA_DIR: scratch, QNBN_FILE: temp("qnbn.json"), FORESIGHT_FILE: temp("foresight.json"), HUMAN_LOOP_FILE: temp("human-loop.json"), ACCESS_FILE: temp("access.json"), GUARDRAILS_FILE: temp("guardrails.json"), QNBN_INVENTORY_FILE: temp("qnbn-inventory.json"), SIGNAL_HUB_FILE: temp("signal-hub.json"), TMF_FILE: temp("tmf.json"), BTWIN_FILE: temp("business-twin.json"), COPILOT_FILE: temp("copilot.json"), LEADS_FILE: temp("leads.json") });
delete process.env.D365_READ_URL;

// ---- every read and write under data/ goes to the scratch folder (the engine has no store override) ----
const DATA = path.resolve(import.meta.dirname, "..", "data");
const SHADOW = temp("data");
fs.mkdirSync(SHADOW, { recursive: true });
const realRead = fs.readFileSync.bind(fs);
const WATCHED = ["workflows.json", "agent-access.json", "agent-jobs.json"].map((f) => path.join(DATA, f));
// The real files as they are on disk (another copy of the app may be writing them: only this test's missions matter).
const realText = (file) => {
  try {
    return realRead(file, "utf8");
  } catch {
    return "";
  }
};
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

const express = (await import("express")).default;
const { qnbn } = await import("../server/qnbn.js");
const { AGENTS, CONTACTS } = await import("../server/personas.js");
const { TELECOM } = await import("../server/industry-telecom.js");
const { workflows } = await import("../server/workflows.js");
const { mailer } = await import("../server/mailer.js");
const { whatsapp } = await import("../server/whatsapp.js");
const { sms } = await import("../server/sms.js");
const { agentMesh } = await import("../server/agent-mesh.js");
const { agentAccess } = await import("../server/agent-access.js");
const { CLIENTS } = await import("../server/qnbn-data.js");
const { loadNoc, mountNoc, nocPlaybooks, nocRoutes, nocRule, nocServices, nocViews, registerPlaybooks } = await import("../server/noc/registry.js");
const W = await import("../server/noc/workforce.js");
const S = await import("../server/noc/services.js");
await qnbn.load();

// The telecom edition's specialists and people known, as an installed pack makes them (no phones: nothing is sent).
for (const sp of TELECOM.specialists) AGENTS[sp.ref] ??= { key: sp.ref, name: sp.name, title: sp.title, custom: true, industry: "telecom", portrait: sp.portrait, skills: sp.skills, autonomy: sp.autonomy };
for (const c of TELECOM.contacts) CONTACTS[c.key] ??= { ...c, phone: "" };
// The channels and the partners' agents, recorded.
const sent = [];
mailer.send = async (spec) => (sent.push(["email", spec.to?.name]), { id: `M-${sent.length}`, status: "simulated", deliveredTo: null, to: spec.to });
whatsapp.send = async (spec) => (sent.push(["whatsapp", spec.name]), { id: `WA-${sent.length}`, status: "simulated", phone: spec.to });
sms.send = async (spec) => (sent.push(["sms", spec.name]), { id: `S-${sent.length}`, status: "simulated", phone: spec.to });
agentMesh.send = async ({ partner }) => ({ state: "completed", reply: `${partner}: reference EXC-26-4123`, exchange: { id: "A2A-TEST", removed: [] } });

const until = async (check, what, timeout = 25_000) => {
  const end = Date.now() + timeout;
  for (;;) {
    const v = check();
    if (v) return v;
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
};
const iso = (minutesAgo = 0) => new Date(Date.now() - minutesAgo * 60_000).toISOString();

// A playbook of the test's own: Yousef checks the cable, the duty NOC manager approves the spend, Reem books the works.
const PLAYBOOK = {
  label: "Prepare the upgrade",
  describe: "Yousef checks the cable on the twin, the duty NOC manager approves the spend and Reem books the works",
  service: "operators",
  area: "planning",
  agents: ["operations", "finance", "frontoffice"],
  context: (args) => ({ kind: "capacity", id: args.segment, label: `Upgrade of ${args.segment}` }),
  value: () => ({ revenueProtectedQar: 250_000, daysSaved: 4, hoursReturned: 6 }),
  build: async (args, ctx) => ({
    name: `Upgrade ${args.segment}: business case and build`,
    description: `Capacity upgrade of ${args.segment} for ${ctx.context.label}`,
    leadAgent: "operations",
    trigger: { type: "manual" },
    subject: { type: "none" },
    steps: [
      { id: "s1", type: "task", agent: "operations", title: `Check ${args.segment} on the network twin`, detail: "Spare fibres, splice closures and the 12-month forecast.", next: "s2" },
      { id: "s2", type: "approval", agent: "finance", title: `Upgrade ${args.segment} to 288 fibres`, amount: 180_000, op: "po.approve", signOff: true, next: "s3", otherwise: "s5" },
      { id: "s3", type: "task", agent: "frontoffice", title: "Book the works with Gulf FiberWorks", detail: "Night window, two splicing crews.", next: "s4" },
      { id: "s4", type: "end", status: "completed", summary: `Upgrade of ${args.segment} approved and booked` },
      { id: "s5", type: "end", status: "needs_attention", summary: "Not approved: back to planning" },
    ],
  }),
};
registerPlaybooks({ "test.fibre-upgrade": PLAYBOOK, "test.broken": { label: "No build" }, "no-area": { label: "Bad id", build: () => null } }, "noc-workforce.test");

test("registry: every *-playbooks.js file's playbooks are found, and a playbook without a build or an <area>.<action> id is skipped", async () => {
  const summary = await loadNoc();
  assert.equal(typeof summary.playbooks, "number");
  const files = fs.readdirSync(path.resolve(import.meta.dirname, "..", "server", "noc")).filter((f) => f.endsWith("-playbooks.js"));
  for (const file of files) {
    // A file another feature is still writing may not load: the registry skips it too.
    const mod = await import(pathToFileURL(path.resolve(import.meta.dirname, "..", "server", "noc", file)).href).catch(() => null);
    for (const [id, p] of Object.entries(mod?.playbooks ?? {})) if (typeof p?.build === "function" && p.label && /^[a-z][\w-]*(\.[\w-]+)+$/i.test(id)) assert.ok(nocPlaybooks()[id], `${file}: ${id} is registered`);
  }
  assert.ok(nocPlaybooks()["test.fibre-upgrade"]);
  assert.equal(nocPlaybooks()["test.broken"], undefined, "a playbook without a build function is skipped");
  assert.equal(nocPlaybooks()["no-area"], undefined, "an id that is not <area>.<action> is skipped");
  assert.equal(nocPlaybooks().constructor, undefined, "ids find no prototype");
  for (const p of Object.values(nocPlaybooks())) {
    assert.match(p.id, /^[a-z][\w-]*(\.[\w-]+)+$/i);
    assert.equal(typeof p.build, "function", p.id);
    assert.ok(p.label, p.id);
  }
  const listed = W.playbookList({ area: "planning" });
  const mine = listed.find((p) => p.id === "test.fibre-upgrade");
  assert.deepEqual(Object.keys(mine).slice(0, 6), ["id", "label", "describe", "service", "area", "agents"]);
  assert.deepEqual(mine.agents, ["operations", "finance", "frontoffice"]);
  assert.deepEqual(mine.cast.map((a) => a.key), ["operations", "finance", "frontoffice"]);
  assert.ok(listed.every((p) => p.area === "planning"));
});

let first = null;
let routeMission = null;
test("startForContext: a real mission starts, tagged with the work it is about, runs its steps and waits for the approval", async () => {
  first = await W.startForContext({ playbook: "test.fibre-upgrade", args: { segment: "WB-MS-01" }, by: { name: "Test Planner", roles: [] } });
  assert.match(first.missionId, /^WF-/);
  assert.equal(first.title, "Upgrade WB-MS-01: business case and build");
  assert.deepEqual({ kind: first.context.kind, id: first.context.id, label: first.context.label, service: first.context.service, playbook: first.context.playbook, area: first.context.area }, { kind: "capacity", id: "WB-MS-01", label: "Upgrade of WB-MS-01", service: "operators", playbook: "test.fibre-upgrade", area: "planning" });
  assert.deepEqual(first.context.value, { revenueProtectedQar: 250_000, revenueRecoveredQar: 0, creditsAvoidedQar: 0, daysSaved: 4, hoursReturned: 6 });
  const w = workflows.get(first.missionId);
  assert.equal(w.type, "custom");
  assert.equal(w.data.context.playbook, "test.fibre-upgrade", "the mission itself carries data.context");
  assert.equal(w.startedBy.name, "Test Planner", "started as the person who handed it over");
  assert.match(w.data.scenarioId, /^SC-[0-9A-F]{6}$/);
  // The same work handed over again while it runs is the same mission.
  const again = await W.startForContext({ playbook: "test.fibre-upgrade", args: { segment: "WB-MS-01" }, by: "Test Planner" });
  assert.equal(again.missionId, first.missionId);
  assert.equal(again.existing, true);
  await until(() => workflows.get(first.missionId).status === "awaiting_approval", "the approval");
  const [card] = W.missionsFor("capacity", "WB-MS-01");
  assert.equal(card.id, first.missionId);
  assert.equal(card.status, "awaiting_approval");
  assert.equal(card.lead.key, "operations");
  assert.equal(card.lead.portrait, "/agents/operations.webp");
  assert.deepEqual(card.steps.map((s) => [s.key, s.status]), [["s1", "done"], ["s2", "waiting"], ["plan-s3", "pending"]], "done, waiting, and the plan still ahead");
  assert.equal(card.steps[2].planned, true);
  assert.equal(card.steps[0].actor.kind, "agent");
  assert.equal(card.steps[1].actor.kind, "person", "an approval is a person's");
  assert.equal(card.waiting.length, 1);
  assert.deepEqual({ kind: card.waiting[0].kind, via: card.waiting[0].via, actions: card.waiting[0].actions, amount: card.waiting[0].amountQar }, { kind: "approval", via: "mission", actions: { approve: "approve", decline: "reject" }, amount: 180_000 });
  assert.ok(card.waiting[0].who, "who decides it");
  assert.deepEqual(card.cast.agents.map((a) => a.key).sort(), ["finance", "frontoffice", "operations"]);
  assert.equal(card.value.estimate, true);
  assert.equal(card.value.revenueProtectedQar, 250_000);
  assert.equal(card.outcome, null);
  assert.equal(card.service, "operators");
  assert.equal(W.missionsFor("capacity", "WB-MS-02").length, 0);
  assert.equal(W.missionsFor("mission", first.missionId)[0].id, first.missionId);
  assert.equal(W.missionsFor("agent", "Reem")[0].id, first.missionId, "an agent's missions, by name");
  assert.equal(W.missionsFor("service", "operators")[0].id, first.missionId);
});

test("an approval decided inline lets the mission finish; its card shows the outcome and the value delivered", async () => {
  assert.ok(first, "the mission from the test before");
  const decided = await workflows.act(first.missionId, "approve", { by: "Mariam Al-Sulaiti", comment: "Go ahead", via: "app" });
  assert.ok(decided);
  await until(() => workflows.get(first.missionId).status === "completed", "the mission to finish");
  const [card] = W.missionsFor("capacity", "WB-MS-01");
  assert.equal(card.status, "completed");
  assert.equal(card.outcome, "Upgrade of WB-MS-01 approved and booked");
  assert.deepEqual(card.steps.filter((s) => !s.planned).map((s) => s.status), ["done", "done", "done", "done"]);
  assert.ok(card.steps.every((s) => !s.planned), "nothing planned once it is over");
  assert.equal(card.waiting.length, 0);
  assert.equal(card.value.estimate, false);
  assert.equal(card.value.revenueProtectedQar, 250_000);
  assert.equal(card.value.daysSaved, 4);
  assert.ok(card.value.hoursReturned >= 6);
  assert.match(W.sentenceOf(card), /completed “Upgrade WB-MS-01: business case and build”.*QAR 250k of revenue protected/);
});

test("missionCard: every actor kind (agent, person, partner, customer, system), every kind of wait, and the value rules", () => {
  const steps = [
    { id: "s1", type: "task", agent: "operations", title: "Locate the cut from the OTDR", next: "s2" },
    { id: "s2", type: "partner", agent: "basel", partner: "ashghal-permits", message: "Which permits are active near LUS-WB-02?", capture: "Ashghal reply", next: "s3" },
    { id: "s3", type: "human", agent: "transport", to: "c_duty_engineer", title: "Splice the priority fibres", message: "Government circuits first.", next: "s4", otherwise: "s4" },
    { id: "s4", type: "approval", agent: "finance", title: "Emergency excavation and splicing", amount: 48_000, op: "po.approve", signOff: true, next: "s5", otherwise: "s10" },
    { id: "s5", type: "wait", for: "time", minutes: 30, title: "Soak test for 30 minutes", next: "s6" },
    { id: "s6", type: "email", agent: "rania", to: "c_moi", subject: "Your protected circuits are back on their main route", message: "Dear {recipient}", next: "s7" },
    { id: "s7", type: "call", agent: "transport", contact: "c_splicing_lead", title: "Karim confirms the crews with Gulf FiberWorks", outcomes: [{ key: "ok", label: "Crews confirmed", next: "s8" }], capture: [] },
    { id: "s8", type: "sms", agent: "concierge", to: "c_noc_manager", message: "Restored", next: "s9" },
    { id: "s9", type: "d365", agent: "operations", title: "Log the restoration on the case", next: "s10" },
    { id: "s10", type: "end", status: "completed", summary: "Restored and every client told" },
  ];
  const w = {
    id: "WF-TEST01",
    type: "custom",
    label: "Designed scenario",
    lead: "operations",
    title: "Lusail cut: restore and tell the clients",
    status: "awaiting_approval",
    statusText: "Waiting for Khalid Al-Marri: Splice the priority fibres",
    createdAt: iso(20),
    updatedAt: iso(1),
    clock: "14:02",
    trigger: "operator",
    data: { context: { kind: "incident", id: "NI-TEST01", label: "Lusail cut", service: "ugn", playbook: "noc.restore", area: "noc", value: { revenueProtectedQar: 1_200_000, creditsAvoidedQar: 36_000 } }, scenario: { id: "SC-TEST01", name: "Lusail cut", leadAgent: "operations", steps }, visits: ["s1", "s2", "s3"].map((k) => ({ key: k, stepId: k, at: iso(10) })), log: [] },
    steps: [
      { key: "s1", actor: "operations", title: "Locate the cut from the OTDR", status: "done", detail: "Break at 3.42 km, manhole MH-LUSWB-118", at: iso(18) },
      { key: "s2", actor: "basel", title: "Basel asks Ashghal Permits Agent (A2A)", status: "running", detail: "Asking Ashghal Permits Agent over A2A…", at: iso(12) },
      { key: "s3", actor: "transport", title: "Khalid Al-Marri: Splice the priority fibres", status: "waiting", detail: "With Khalid Al-Marri · marked done in the app", at: iso(10), assignee: "Khalid Al-Marri" },
    ],
    access: {
      pending: [
        { id: "AR-T1", agent: "transport", op: "handoff.start", what: "Splice the priority fibres (Khalid Al-Marri)", at: iso(10), task: true, assignee: "Khalid Al-Marri", step: "s3" },
        { id: "AR-T2", agent: "finance", op: "po.approve", what: "approve the emergency spend", amount: 48_000, at: iso(9) },
      ],
    },
    calls: [],
    emails: [],
  };
  const card = W.missionCard(w);
  const kinds = Object.fromEntries(card.steps.map((s) => [s.key.replace(/^plan-/, ""), s.actor.kind]));
  assert.deepEqual(kinds, { s1: "agent", s2: "partner", s3: "person", s4: "person", s5: "system", s6: "customer", s7: "partner", s8: "person", s9: "agent" });
  const by = Object.fromEntries(card.steps.map((s) => [s.key.replace(/^plan-/, ""), s]));
  assert.equal(by.s2.actor.org, "Public Works Authority (Ashghal)");
  assert.equal(by.s2.actor.via.key, "basel", "the agent who asked the partner's agent");
  assert.equal(by.s2.title, "Basel asks Ashghal Permits Agent", "no protocol names");
  assert.equal(by.s3.actor.name, "Khalid Al-Marri");
  assert.equal(by.s3.actor.org, "QNBN");
  assert.ok(by.s4.actor.name, "the approver");
  assert.equal(by.s6.actor.org, "Ministry of Interior (MoI)");
  assert.equal(by.s6.actor.via.key, "rania");
  assert.equal(by.s7.actor.org, "Gulf FiberWorks");
  assert.equal(by.s8.actor.name, "Mariam Al-Sulaiti");
  assert.equal(by.s9.title, "On the case: Log the restoration on the case");
  assert.ok(card.steps.slice(3).every((s) => s.planned && s.status === "pending"));
  assert.deepEqual(card.cast.agents.map((a) => a.key), ["operations", "basel", "transport", "finance", "rania", "concierge"]);
  assert.equal(card.cast.agents.find((a) => a.key === "basel").portrait, "/agents/basel.webp");
  assert.deepEqual(card.cast.partners.map((p) => p.org), ["Public Works Authority (Ashghal)", "Gulf FiberWorks"]);
  assert.deepEqual(card.cast.customers.map((c) => c.org), ["Ministry of Interior (MoI)"]);
  assert.ok(card.cast.people.some((p) => p.name === "Khalid Al-Marri" && p.org === "QNBN"));
  assert.ok(card.cast.people.some((p) => p.name === "Mariam Al-Sulaiti"));
  const waits = card.waiting.map((x) => [x.kind, x.via ?? null, x.actions ? "actions" : "none"]);
  assert.deepEqual(waits, [["person", "mission", "actions"], ["approval", "request", "actions"], ["partner", null, "none"]]);
  assert.equal(card.waiting[0].who, "Khalid Al-Marri");
  assert.equal(card.waiting[1].requestId, "AR-T2");
  assert.equal(card.waiting[1].amountQar, 48_000);
  assert.equal(card.waiting[0].title, "Splice the priority fibres", "the person's name is said once, as who");
  const amira = W.agentCard("finance").name;
  const asked = (what) => W.missionCard({ ...w, access: { pending: [{ id: "AR-T3", agent: "finance", op: "po.approve", what, at: iso(2) }] } }).waiting[0].title;
  assert.equal(card.waiting[1].title, `${amira} asks to approve the emergency spend`);
  assert.equal(asked("Approve the upgrade of KH-SIM-01: the CTO's sign-off"), `${amira} asks to approve the upgrade of KH-SIM-01: the CTO's sign-off`);
  assert.equal(asked("Upgrade WB-MS-01 to 288 fibres"), `${amira} asks to upgrade WB-MS-01 to 288 fibres`);
  assert.equal(asked("Upgrade of WB-MS-01"), `${amira} asks for approval: Upgrade of WB-MS-01`);
  assert.equal(asked("Emergency excavation and splicing"), `${amira} asks for approval: Emergency excavation and splicing`);
  assert.equal(asked("Sign-off for the build"), `${amira} asks for approval: Sign-off for the build`);
  assert.equal(card.waiting[2].who, "Public Works Authority (Ashghal)");
  assert.deepEqual(card.value, { revenueProtectedQar: 1_200_000, revenueRecoveredQar: 0, creditsAvoidedQar: 36_000, daysSaved: 0, hoursReturned: 0, estimate: true });
  assert.equal(card.current.key, "s3");
  assert.match(W.sentenceOf(card), /^Yousef is waiting for Khalid Al-Marri on “Lusail cut: restore and tell the clients”/);
  // A customer waits on a call; once completed the value rules add the people's time returned.
  const done = W.missionCard({ ...w, status: "completed", statusText: "Restored and every client told", access: { pending: [] }, steps: w.steps.map((s) => ({ ...s, status: "done" })) });
  assert.equal(done.outcome, "Restored and every client told");
  assert.equal(done.value.estimate, false);
  assert.equal(done.value.revenueProtectedQar, 1_200_000);
  assert.equal(done.value.hoursReturned, 0.5, "30 minutes of a designed process's staff time");
  assert.equal(W.valueQar(done.value), 1_236_000);
  const calling = W.missionCard({ ...w, access: { pending: [] }, data: { ...w.data, visits: [...w.data.visits, { key: "s7", stepId: "s7" }] }, steps: [...w.steps.map((s) => ({ ...s, status: "done" })), { key: "s7", actor: "transport", title: "Karim confirms the crews with Gulf FiberWorks", status: "waiting", detail: "Ready: Karim will call Arjun Nair", at: iso(1) }] });
  assert.deepEqual(calling.waiting.map((x) => [x.kind, x.who]), [["partner", "Arjun Nair, Gulf FiberWorks"]]);
  // A built-in playbook's mission reads too: agents by key, a person by contact, a system otherwise.
  const builtIn = W.missionCard({ id: "WF-TEST02", type: "maintenance", label: "Repair", lead: "operations", title: "Repair", status: "completed", statusText: "Fixed", createdAt: iso(5), updatedAt: iso(1), data: {}, steps: [{ key: "dispatch", actor: "operations", title: "Dispatch", status: "done" }, { key: "call", actor: "human:c_duty_engineer", title: "Engineer", status: "done" }, { key: "log", actor: "booking", title: "Logged", status: "done" }], calls: [], emails: [] });
  assert.deepEqual(builtIn.steps.map((s) => s.actor.kind), ["agent", "person", "system"]);
  assert.equal(builtIn.context, null);
});

test("missionCard: one chip per partner or client organisation, and an approval within the agent's own limit is the agent's", () => {
  // Ziad raises purchase orders up to QAR 25,000 by himself (his Agent Studio profile); above it a person approves.
  assert.equal(agentAccess.decide("ziad", "po.approve", { amount: 18_000 }).mode, "allow");
  assert.equal(agentAccess.decide("ziad", "po.approve", { amount: 60_000 }).mode, "ask");
  const steps = [
    { id: "p1", type: "partner", agent: "basel", partner: "ashghal-permits", message: "Which permits are active near LUS-WB-02?", capture: "Ashghal reply", next: "p2" },
    { id: "p2", type: "email", agent: "basel", to: "c_ashghal_engineer", subject: "Emergency excavation at km 3.4", message: "Dear {recipient}", next: "p3" },
    { id: "p3", type: "email", agent: "rania", to: "guest", subject: "Your circuits", message: "Dear {recipient}", next: "p4" },
    { id: "p4", type: "whatsapp", agent: "rania", to: "c_moi", message: "Your circuits are back", next: "a1" },
    { id: "a1", type: "approval", agent: "ziad", title: "Approve the splice closures", op: "po.approve", amount: 18_000, signOff: false, next: "a2", otherwise: "e" },
    { id: "a2", type: "approval", agent: "ziad", title: "Approve the cable drums", op: "po.approve", amount: 60_000, signOff: false, next: "a3", otherwise: "e" },
    { id: "a3", type: "approval", agent: "ziad", title: "Approve the night crew", op: "po.approve", amount: 5_000, signOff: true, next: "e", otherwise: "e" },
    { id: "e", type: "end", status: "completed", summary: "Permits, parts and crews in place" },
  ];
  const mission = (id, list, more = {}) => ({ id, type: "custom", label: "Designed scenario", lead: "operations", title: "Lusail cut: permits and parts", status: "working", statusText: "Working", guestName: "MoI", createdAt: iso(30), updatedAt: iso(1), data: { context: { kind: "incident", id: "NI-TEST03", label: "Lusail cut", service: "ugn" }, scenario: { id: "SC-TEST03", name: "Lusail cut", leadAgent: "operations", steps: list }, visits: [], log: [] }, steps: [], access: { pending: [] }, calls: [], emails: [], ...more });
  const card = W.missionCard(mission("WF-TEST03", steps));
  // Ashghal's permits agent (over the mesh) and its engineer (emailed) are one Ashghal, the agent first.
  const ashghal = card.cast.partners.filter((p) => /Ashghal/.test(p.org));
  assert.equal(ashghal.length, 1);
  assert.equal(ashghal[0].agent, true);
  assert.match(ashghal[0].name, /agent$/i);
  assert.deepEqual(ashghal[0].contacts, ["Eng. Saad Al-Naimi"]);
  // "MoI" (the client named on the mission) and its representative are one client, shown by the person.
  assert.deepEqual(card.cast.customers.map((c) => [c.org, c.name]), [["Ministry of Interior (MoI)", "Ali Al-Hajri"]]);
  // The day's cast too: two missions, one with Ashghal's agent and one with its engineer, show one Ashghal.
  const day = W.summaryOf([mission("WF-TEST04", [steps[0], steps.at(-1)].map((s) => (s.id === "p1" ? { ...s, next: "e" } : s))), mission("WF-TEST05", [steps[1], steps.at(-1)].map((s) => (s.id === "p2" ? { ...s, next: "e" } : s)))]);
  assert.deepEqual(day.cast.partners.map((p) => [p.org, p.name, p.contacts ?? []]), [[ashghal[0].org, ashghal[0].name, ["Eng. Saad Al-Naimi"]]]);

  // Ziad's purchase order within his limit is his to approve: no person in it, nothing waits for anyone.
  const by = Object.fromEntries(card.steps.map((s) => [s.stepId, s]));
  assert.deepEqual([by.a1.actor.kind, by.a1.actor.key], ["agent", "ziad"]);
  assert.match(by.a1.actor.note, /within its own limit \(QAR 25,000\)/);
  assert.equal(by.a2.actor.kind, "person", "above his limit a person approves");
  assert.equal(by.a3.actor.kind, "person", "a sign-off is always a person's");
  const alone = W.missionCard(mission("WF-TEST06", [{ ...steps[4], next: "e" }, steps.at(-1)]));
  assert.deepEqual(alone.cast.people, [], "no approver in the cast");
  assert.equal(alone.waiting.length, 0);
  assert.deepEqual(alone.cast.agents.map((a) => a.key), ["operations", "ziad"]);
  // Once it ran: approved by policy is still Ziad's; the drums above his limit wait for the person actually asked.
  const ran = W.missionCard(
    mission("WF-TEST07", steps, {
      status: "awaiting_approval",
      data: { ...mission("x", steps).data, visits: [{ key: "a1", stepId: "a1" }, { key: "a2", stepId: "a2" }] },
      steps: [
        { key: "a1", actor: "ziad", title: "Approval: Approve the splice closures (QAR 18,000)", status: "done", detail: "Within Ziad's own limit: approved by policy", at: iso(5) },
        { key: "a2", actor: "ziad", title: "Approval: Approve the cable drums (QAR 60,000)", status: "waiting", detail: "Waiting for a person's approval: Ziad asks to Approve the cable drums (QAR 60,000)", at: iso(4) },
      ],
      access: { pending: [{ id: "AR-T9", agent: "ziad", op: "po.approve", what: "Approve the cable drums", amount: 60_000, at: iso(4), step: "a2" }] },
    }),
  );
  const r = Object.fromEntries(ran.steps.map((s) => [s.key, s]));
  assert.deepEqual([r.a1.actor.kind, r.a1.title], ["agent", "Approve the splice closures (QAR 18,000)"]);
  assert.equal(r.a2.actor.kind, "person");
  assert.deepEqual(ran.waiting.map((x) => [x.kind, x.who, x.title]), [["approval", r.a2.actor.name, "Ziad asks to approve the cable drums"]]);
});

test("todaySummary: every mission of the Doha day, by agent and service line, with the cast, the value and plain sentences", () => {
  const today = W.todaySummary();
  assert.ok(today.at);
  for (const k of ["running", "completed", "needsAttention", "waitingOnPeople"]) assert.equal(typeof today.totals[k], "number", k);
  assert.ok(today.totals.completed >= 1);
  assert.deepEqual(Object.keys(today.value).sort(), ["creditsAvoidedQar", "daysSaved", "hoursReturned", "revenueProtectedQar", "revenueRecoveredQar"]);
  assert.ok(today.value.revenueProtectedQar >= 250_000);
  const yousef = today.byAgent.find((a) => a.key === "operations");
  assert.ok(yousef.completed >= 1);
  assert.equal(yousef.portrait, "/agents/operations.webp");
  for (const sp of TELECOM.specialists) assert.ok(today.byAgent.some((a) => a.key === sp.ref), `${sp.name} is on the team`);
  assert.equal(today.byAgent.find((a) => a.key === "aya").portrait, "/agents/aya.webp");
  assert.deepEqual(today.byService.map((s) => s.id), ["ugn", "operators", "enterprise", "private", "colocation", "ftth", "international"]);
  const ops = today.byService.find((s) => s.id === "operators");
  assert.ok(ops.completed >= 1 && ops.valueQar >= 250_000);
  assert.ok(Array.isArray(today.cast.people) && Array.isArray(today.cast.partners) && Array.isArray(today.cast.customers));
  assert.ok(today.notable.length >= 1);
  const n = today.notable.find((x) => x.missionId === first.missionId);
  assert.match(n.sentence, /completed/);
  assert.deepEqual(Object.keys(n).filter((k) => ["missionId", "at", "sentence", "service", "agents", "people", "partners", "customers", "valueQar"].includes(k)).length, 9);
  assert.equal(n.service, "operators");
  // Filters: an area, a service line, an agent; another day has nothing.
  assert.ok(W.todaySummary({ area: "planning" }).totals.completed >= 1);
  assert.equal(W.todaySummary({ area: "cto" }).totals.completed, 0);
  assert.equal(W.todaySummary({ service: "ugn" }).notable.some((x) => x.missionId === first.missionId), false);
  assert.ok(W.todaySummary({ agent: "Amira" }).totals.completed >= 1);
  assert.equal(W.todaySummary({ now: Date.now() - 3 * 86_400_000 }).totals.completed, 0);
});

test("service lines: the seven lines with realistic stages and actors, serviceOf, and live KPIs for each", () => {
  assert.deepEqual(S.SERVICE_LINES.map((l) => l.id), ["ugn", "operators", "enterprise", "private", "colocation", "ftth", "international"]);
  const agents = new Set([...Object.keys(TELECOM.agents), ...TELECOM.specialists.map((s) => s.ref)]);
  const people = new Set(TELECOM.contacts.map((c) => c.key));
  const clientIds = new Set(CLIENTS.map((c) => c.id));
  for (const l of S.SERVICE_LINES) {
    assert.ok(l.name && l.short && l.promise.length > 60, l.id);
    assert.ok(l.clients.length >= 1 && l.clients.every((c) => clientIds.has(c)), `${l.id} clients`);
    assert.ok(l.products.length >= 1, l.id);
    assert.ok(l.stages.length >= 6, `${l.id} has its end-to-end stages`);
    for (const st of l.stages) {
      assert.ok(st.id && st.name && st.what.length > 30, `${l.id}.${st.id}`);
      assert.ok(st.actors.length >= 1);
      for (const a of st.actors) {
        assert.ok(["agent", "person", "partner", "customer", "system"].includes(a.kind), a.kind);
        if (a.kind === "agent") assert.ok(agents.has(a.ref), `${l.id}.${st.id}: agent ${a.ref}`);
        if (a.kind === "person") assert.ok(people.has(a.ref), `${l.id}.${st.id}: person ${a.ref}`);
        if (a.kind === "partner") assert.ok(agentMesh.known(a.ref) || people.has(a.ref), `${l.id}.${st.id}: partner ${a.ref}`);
        if (a.kind === "customer") assert.ok(a.ref === "client" || clientIds.has(a.ref), `${l.id}.${st.id}: client ${a.ref}`);
      }
    }
    assert.ok(Array.isArray(l.playbooks));
  }
  assert.ok(S.serviceLine("operators").playbooks.includes("test.fibre-upgrade"), "a line lists the playbooks that serve it");
  const names = (l) => l.stages.map((s) => s.name).join(" | ");
  assert.match(names(S.serviceLine("ugn")), /Ashghal permits.*Civil works.*OTDR acceptance.*Handover.*Billing.*Fault repair/);
  const cases = { "ACC-MOI|P2P-2": "ugn", "ACC-MOI|C2NSE": "ugn", "ACC-OOREDOO|CO-CO": "operators", "ACC-VODAFONE|MBH": "operators", "ACC-OOREDOO|COLO": "colocation", "ACC-VODAFONE|XC": "colocation", "ACC-OOREDOO|GPON": "ftth", "ACC-DUKHAN|P2P-2": "enterprise", "ACC-BEIN|P2P-2": "enterprise", "ACC-QE|P2P-2": "private", "Msheireb|C2C-2": "private", "ACC-GBI|P2P-2": "international", "c_hmc|": "ugn" };
  for (const [k, line] of Object.entries(cases)) {
    const [client, product] = k.split("|");
    assert.equal(S.serviceOf({ client, product: product || null }), line, k);
  }
  assert.equal(S.serviceOf({}), null);
  const total = qnbn.services({ status: "active", limit: 1_000_000 }).total;
  let sum = 0;
  for (const l of S.SERVICE_LINES) {
    const k = S.serviceKpis(l.id);
    for (const key of ["clients", "activeServices", "mrcQar", "ordersInFlight", "ordersLate", "ticketsOpen", "availability30", "r5", "r6", "atRiskQar"]) assert.ok(key in k, `${l.id}.${key}`);
    for (const key of ["clients", "activeServices", "mrcQar", "ordersInFlight", "ordersLate", "ticketsOpen", "atRiskQar"]) assert.ok(Number.isInteger(k[key]) && k[key] >= 0, `${l.id}.${key} = ${k[key]}`);
    assert.ok(k.activeServices > 0 && k.mrcQar > 0, `${l.id} has live services`);
    assert.ok(k.availability30 > 95 && k.availability30 <= 100, `${l.id} availability ${k.availability30}`);
    for (const key of ["r5", "r6"]) assert.ok(k[key] === null || (k[key] >= 0 && k[key] <= 1), `${l.id}.${key}`);
    assert.ok(k.ordersLate <= k.ordersInFlight);
    sum += k.activeServices;
  }
  assert.equal(sum, total, "every active service is on one line");
  assert.ok(S.serviceKpis("ugn").clients >= 15, "the UGN is the foundation of the business");
  assert.equal(S.serviceKpis("nothing"), null);
});

test("routes: today, missions, playbooks and the hand-over (missions.start), which broadcasts noc.workforce.updated", async () => {
  const app = express();
  app.use(express.json());
  const errorRoute = (handler) => async (req, res) => {
    try {
      res.json(await handler(req, res));
    } catch (error) {
      res.status(error.status ?? 500).json({ error: error.message });
    }
  };
  const broadcasts = [];
  const operator = { name: "Hessa Al-Kubaisi", roles: [] };
  await mountNoc(app, { errorRoute, operatorOf: () => operator, asOperator: (_req, fn) => workflows.asOperator(operator, fn), broadcast: (m) => broadcasts.push(m) });
  const server = await new Promise((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  const get = (p) => fetch(`${base}${p}`).then(async (r) => ({ status: r.status, body: await r.json() }));
  const post = (p, body) => fetch(`${base}${p}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).then(async (r) => ({ status: r.status, body: await r.json() }));
  try {
    assert.equal(nocRule("POST", "/api/noc/workforce/start").permission, "missions.start");
    assert.equal(nocRule("GET", "/api/noc/workforce/today").permission, "view.operations");
    assert.ok(nocRoutes().some((r) => r.path === "/api/noc/workforce/missions"));
    assert.ok(nocServices().some((s) => s.name === "workforce"));
    const today = await get("/api/noc/workforce/today?area=planning");
    assert.equal(today.status, 200);
    assert.ok(today.body.totals.completed >= 1 && today.body.byAgent.length >= 7);
    const missions = await get("/api/noc/workforce/missions?kind=capacity&id=WB-MS-01");
    assert.equal(missions.body.missions[0].id, first.missionId);
    assert.equal((await get("/api/noc/workforce/missions")).status, 200);
    const playbooks = await get("/api/noc/workforce/playbooks?area=planning");
    assert.ok(playbooks.body.playbooks.some((p) => p.id === "test.fibre-upgrade"));
    assert.equal((await post("/api/noc/workforce/start", {})).status, 400);
    assert.equal((await post("/api/noc/workforce/start", { playbook: "test.nothing" })).status, 404);
    assert.equal((await post("/api/noc/workforce/start", { playbook: "test.fibre-upgrade", args: [1, 2] })).status, 400);
    const heard = broadcasts.length;
    const started = await post("/api/noc/workforce/start", { playbook: "test.fibre-upgrade", args: { segment: "LUS-WB-02" } });
    assert.equal(started.status, 200);
    assert.match(started.body.missionId, /^WF-/);
    routeMission = started.body.missionId;
    assert.equal(started.body.context.id, "LUS-WB-02");
    assert.equal(workflows.get(started.body.missionId).startedBy.name, "Hessa Al-Kubaisi", "the route starts it as the operator");
    assert.ok(broadcasts.slice(heard).some((m) => m.type === "noc.workforce.updated"));
    const mine = await get(`/api/noc/workforce/missions?kind=mission&id=${started.body.missionId}`);
    assert.equal(mine.body.missions[0].context.label, "Upgrade of LUS-WB-02");
    // Many pieces of work at once (a screen with a card for each): one entry per context asked, empty when none runs.
    const asked = ["capacity:WB-MS-01", "capacity:LUS-WB-02", `mission:${first.missionId}`, "nothing:here", "odd:a%2Cb"];
    const many = await get(`/api/noc/workforce/missions?${new URLSearchParams({ contexts: asked.join(","), limit: "2" })}`);
    assert.equal(many.status, 200);
    assert.deepEqual(Object.keys(many.body.byContext), ["capacity:WB-MS-01", "capacity:LUS-WB-02", `mission:${first.missionId}`, "nothing:here", "odd:a,b"], "a comma inside an id travels escaped");
    assert.equal(many.body.byContext["capacity:WB-MS-01"][0].id, first.missionId);
    assert.equal(many.body.byContext["capacity:LUS-WB-02"][0].id, started.body.missionId);
    assert.equal(many.body.byContext[`mission:${first.missionId}`][0].id, first.missionId);
    assert.deepEqual(many.body.byContext["nothing:here"], []);
    assert.deepEqual(many.body.byContext["capacity:WB-MS-01"], (await get("/api/noc/workforce/missions?kind=capacity&id=WB-MS-01&limit=2")).body.missions, "the same cards as one at a time");
    assert.deepEqual(Object.keys(W.missionsForMany([{ kind: "capacity", id: "WB-MS-01" }, "capacity:WB-MS-01 "])), ["capacity:WB-MS-01"], "each context once");
    assert.equal((await get(`/api/noc/workforce/missions?contexts=${Array.from({ length: 51 }, (_, i) => `k:${i}`).join(",")}`)).status, 400, "at most 50");
    assert.equal((await get("/api/noc/workforce/missions?contexts=")).status, 400);
    await workflows.cancel(started.body.missionId);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    for (const s of nocServices()) s.stop?.();
  }
});

test("AI views: workforce (the day, an agent, a mission) and service_lines (all lines, one line)", async () => {
  const cites = [];
  const ctx = { cite: (x) => (cites.push(x), `[${cites.length}]`) };
  const views = nocViews();
  assert.ok(views.workforce?.describe && views.service_lines?.describe);
  const day = await views.workforce.run({}, ctx);
  assert.ok(day.output.totals.completed >= 1);
  assert.ok(day.visuals.some((v) => v.type === "kpis"));
  assert.ok(day.output.missions.some((m) => m.id === first.missionId));
  const reem = await views.workforce.run({ id: "Reem" }, ctx);
  assert.match(reem.args, /Reem/);
  assert.ok(reem.output.missions.every((m) => m.agents.includes("Reem")));
  const one = await views.workforce.run({ id: first.missionId }, ctx);
  assert.equal(one.output.mission.id, first.missionId);
  assert.ok(one.output.steps.length >= 4);
  const cable = await views.workforce.run({ id: "WB-MS-01" }, ctx);
  assert.ok(cable.output.missions.length >= 1);
  const all = await views.service_lines.run({}, ctx);
  assert.equal(all.output.lines.length, 7);
  const ugn = await views.service_lines.run({ id: "ugn" }, ctx);
  assert.equal(ugn.output.line.id, "ugn");
  assert.ok(ugn.output.stages.length >= 6);
  assert.ok(ugn.visuals.some((v) => v.type === "kpis"));
  assert.ok(cites.length >= 6 && cites.every((c) => c.label && c.title));
});

test("nothing under data/ was touched", () => {
  const ids = [first?.missionId, routeMission].filter(Boolean);
  assert.equal(ids.length, 2);
  for (const file of WATCHED) for (const id of ids) assert.equal(realText(file).includes(id), false, `${path.basename(file)} has ${id}`);
  assert.ok(fs.readFileSync(path.join(SHADOW, "workflows.json"), "utf8").includes(first.missionId), "the missions were kept in the scratch copy");
});
