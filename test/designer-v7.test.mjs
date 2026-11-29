// V7 Designer engine: platform actions, AI agents' jobs and values worked out with expressions as steps, an error route
// and retries on any step (kept on the mission, so they survive a restart), honest pick-up after a restart, the new
// triggers' checks, the AI co-designer's repairs, the test run and the ready-made processes that use them. Everything
// runs on an in-memory engine with the test's own platform actions and AI agent jobs: nothing reaches Azure, Dynamics
// 365, a phone or an inbox, and nothing is written to data/.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { EventEmitter } from "node:events";

for (const [key, value] of Object.entries({ ACS_ENDPOINT: "https://acs.example.invalid", VOICELIVE_ENDPOINT: "https://ai.example.invalid", EMBEDDING_ENDPOINT: "https://ai.example.invalid", SEARCH_ENDPOINT: "https://search.example.invalid" })) process.env[key] ??= value;
process.env.CHAT_DEPLOYMENT = "";
for (const key of ["D365_READ_URL", "SQL_SERVER", "SQL_DATABASE"]) delete process.env[key];
const SCRATCH = fs.mkdtempSync(path.join(os.tmpdir(), "designer-v7-"));
const scratch = (name) => path.join(SCRATCH, name);
Object.assign(process.env, {
  NOC_DATA_DIR: SCRATCH,
  ...Object.fromEntries(
    ["QNBN", "QNBN_INVENTORY", "D365_RECORDS", "D365_OUTBOX", "FORESIGHT", "GUARDRAILS", "HUMAN_LOOP", "ACCESS", "AGENT_ACCESS", "SETTINGS", "COPILOT", "BTWIN", "LEADS", "ORCHESTRATOR", "SIGNAL_HUB", "TMF", "PLATFORM_EVENTS", "PLATFORM_ACTIONS", "AGENT_WORK", "DESIGNER_CACHE", "DESIGNER_VERSIONS", "DESIGNER_WATCH", "DESIGNER_SCHEDULE", "INTEGRATIONS", "INDUSTRY", "PLATFORM", "TEAMS"].map((k) => [`${k}_FILE`, scratch(`${k.toLowerCase()}.json`)]),
  ),
});
process.on("exit", () => fs.rmSync(SCRATCH, { recursive: true, force: true }));

const { AGENTS, CONTACTS } = await import("../server/personas.js");
const { industry } = await import("../server/industry.js");
const { TELECOM } = await import("../server/industry-telecom.js");
const { capturedLabels, checkScenario, triggerText } = await import("../server/designer.js");
// The engine first: the designed playbook is one of its playbooks (server/workflows.js imports it).
await import("../server/workflows.js");
const { default: custom, flowForTests } = await import("../server/playbooks/custom.js");
const { actionsReady, defineAction } = await import("../server/platform-actions.js");
const { defineEvent } = await import("../server/platform-events.js");
const { eventRecord } = await import("../server/designer-events.js");
const { mailer } = await import("../server/mailer.js");
const { testRun } = await import("../server/designer-testrun.js");
const { designContext, repairDraft, reviewScenario, scenarioSchema, simulateScenario } = await import("../server/designer-ai.js");
const { templatesFor } = await import("../server/designer-templates.js");
await actionsReady;

// ---- the Telecommunications edition, its people as an installed pack makes them ----
industry.active = () => industry.pack("telecom");
for (const sp of TELECOM.specialists) AGENTS[`x_${sp.ref}`] ??= { key: `x_${sp.ref}`, name: sp.name, title: sp.title, custom: true };
for (const c of TELECOM.contacts) CONTACTS[c.key] ??= { ...c };
/** Runs `fn` in another edition (the hotel's, a bank's), then back in Telecommunications. */
async function inEdition(id, fn) {
  industry.active = () => industry.pack(id);
  try {
    return await fn();
  } finally {
    industry.active = () => industry.pack("telecom");
  }
}

// ---- the test's own platform actions: a read, a send that can be made to fail, and a write with JSON fields ----
const runs = { lookup: [], notify: [], write: [] };
let failures = 0;
defineAction({ id: "test.lookup", module: "Tests", title: "Look a client up", risk: "read", inputs: [{ key: "client", label: "Client", required: true }], run: async (input) => (runs.lookup.push(input), { summary: `Found ${input.client}`, data: { items: [{ id: "ACC-7", name: input.client }], total: 1, token: "t0k-secret", notes: "n".repeat(5_000) } }) });
defineAction({
  id: "test.notify",
  module: "Tests",
  title: "Tell someone",
  risk: "send",
  agentOp: "email.send",
  inputs: [
    { key: "to", label: "To", required: true },
    { key: "message", label: "Message", required: true },
  ],
  run: async (input) => {
    runs.notify.push(input);
    if (failures > 0) {
      failures -= 1;
      throw new Error("the mail server did not answer");
    }
    return { summary: `Told ${input.to}`, data: { status: "sent" } };
  },
});
defineAction({ id: "test.write", module: "Tests", title: "Write a case", risk: "write", agentOp: "crm.write", inputs: [{ key: "fields", label: "Fields", type: "json", required: true }], run: async (input) => (runs.write.push(input), { summary: `Case written: ${input.fields.title}`, data: { id: "SR-26-000042" } }) });

// ---- the AI agents' jobs, as server/agent-work.js answers them ----
const jobs = [];
const JOB_DONE = () => ({
  ok: true,
  status: "done",
  summary: "Read it: a fault on a live circuit",
  outputs: { Category: "fault", Circuits: 3, Clients: ["Ooredoo", "HMC"] },
  trace: [
    { at: "2026-11-26T05:30:00.000Z", kind: "tool", tool: "crm.find", title: "Find records in Dynamics 365", input: { source: "cases", apiKey: "k-secret" }, ok: true, status: "done", summary: "2 open cases" },
    { at: "2026-11-26T05:30:05.000Z", kind: "delegate", tool: "ask_agent", title: "Asked Karim", input: { agent: "transport", question: "Crew ETA?" }, ok: true, status: "done", summary: "40 minutes" },
  ],
  needsApproval: [],
});
let nextJob = JOB_DONE;
flowForTests.useAgentWork({ runAgentJob: async (options) => (jobs.push(options), nextJob(options)) });

after(() => {
  flowForTests.clear();
  flowForTests.setNow(null);
  flowForTests.useAgentWork(null);
});

const FINAL = new Set(["completed", "cancelled", "rejected"]);
let missionNo = 0;
/** The process engine's surface the designed playbook uses, in memory. */
class Engine extends EventEmitter {
  items = new Map();
  asked = [];
  sent = [];
  verdict = () => ({ ok: true });
  get(id) {
    return this.items.get(id) ?? null;
  }
  list() {
    return [...this.items.values()];
  }
  async create(playbook, spec) {
    const now = new Date().toISOString();
    const w = { id: `WF-V${String(++missionNo).padStart(3, "0")}`, type: playbook.type, label: playbook.label, lead: spec.lead ?? playbook.lead, title: "", status: "working", statusText: "Starting", guestId: spec.guestId ?? null, guestName: spec.guestName ?? null, trigger: spec.trigger ?? "operator", clock: "08:30", data: spec.data, steps: [], calls: [], emails: [], createdAt: now, updatedAt: now };
    w.title = playbook.title(w);
    this.items.set(w.id, w);
    Promise.resolve().then(() => playbook.onRelease(this, this.get(w.id)));
    return w;
  }
  async update(id, mutate) {
    const current = this.items.get(id);
    if (!current) return null;
    const next = structuredClone(current);
    if (mutate(next) === false) return null;
    if (FINAL.has(current.status)) Object.assign(next, { status: current.status, statusText: current.statusText });
    next.updatedAt = new Date().toISOString();
    this.items.set(id, next);
    await Promise.resolve();
    this.emit("workflow", next);
    return next;
  }
  step(w, key, patch) {
    const s = w.steps.find((x) => x.key === key);
    if (s) Object.assign(s, patch, { at: new Date().toISOString(), clock: "08:30" });
  }
  async permitted(id, args) {
    this.asked.push({ id, ...args });
    return this.verdict(args);
  }
  async email(id, spec) {
    this.sent.push({ channel: "email", mission: id, to: spec.to?.name, subject: spec.subject });
    return { id: `EM-${this.sent.length}`, status: "sent", to: spec.to, deliveredTo: "inbox@example.invalid" };
  }
  pause() {
    return Promise.resolve();
  }
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(fn, what, timeout = 4000) {
  const end = Date.now() + timeout;
  for (;;) {
    const v = fn();
    if (v) return v;
    if (Date.now() > end) throw new Error(`Timed out waiting for ${what}`);
    await sleep(5);
  }
}
let scenarioNo = 0;
/** A process as the Designer saves it (checked and normalised). */
const process_ = (steps, extra = {}) => checkScenario({ name: `V7 test ${++scenarioNo}`, leadAgent: "operations", trigger: { type: "manual" }, subject: { type: "none" }, steps, ...extra }, `SC-7${String(scenarioNo).padStart(5, "0")}`).scenario;
const errorsOf = (steps, extra = {}) => {
  try {
    process_(steps, extra);
    return [];
  } catch (error) {
    if (!error.errors) throw error;
    return error.errors;
  }
};
const start = async (engine, scenario, extra = {}) => (await custom.create(engine, { scenario, trigger: "operator", ...extra })).id;
const done = (engine, id) => until(() => FINAL.has(engine.get(id)?.status) || engine.get(id)?.status === "needs_attention", "the mission to stop");
/** The row of a step's last visit. */
const rowOf = (w, stepId) => {
  const visit = [...w.data.visits].reverse().find((v) => v.stepId === stepId);
  return visit ? w.steps.find((r) => r.key === visit.key) : null;
};

// ---------- what the steps and triggers must say ----------

test("action, agent's job and values: what each step must say, the labels it keeps and where it goes when it fails", () => {
  const s = process_([
    { id: "s1", type: "action", title: "Find the client", action: "test.lookup", inputs: { client: "{record}" }, outputs: [{ label: "Client ID", from: "items.0.id" }, { label: "Matches", from: "total" }], next: "s2", otherwise: "s9" },
    { id: "s2", type: "agent", agent: "operations", title: "Read the email", goal: "Classify the email about {Client ID}", actions: ["test.lookup"], outputs: [{ label: "Category", type: "text", description: "fault or order" }], maxSteps: 4, next: "s3", onError: "s9", retry: { times: 2, delayMinutes: 5 } },
    { id: "s3", type: "set", values: [{ label: "Due", value: "=addDays(today(), 3)" }, { label: "Note", value: "{Category} due {Due}" }], next: "s4" },
    { id: "s4", type: "condition", operator: "expression", value: '={Category} = "fault"', next: "s5", otherwise: "s9" },
    { id: "s5", type: "end", status: "completed", summary: "{Note}" },
    { id: "s9", type: "end", status: "needs_attention", summary: "A person looks" },
  ]);
  const [action, agent, set, condition] = s.steps;
  assert.deepEqual({ agent: action.agent, inputs: action.inputs, outputs: action.outputs, otherwise: action.otherwise }, { agent: "operations", inputs: { client: "{record}" }, outputs: [{ label: "Client ID", from: "items.0.id" }, { label: "Matches", from: "total" }], otherwise: "s9" }, "a step that names no agent runs under the lead");
  assert.deepEqual(capturedLabels(action), ["Find the client", "Client ID", "Matches"]);
  assert.deepEqual({ knowledge: agent.knowledge, maxSteps: agent.maxSteps, onError: agent.onError, retry: agent.retry }, { knowledge: true, maxSteps: 4, onError: "s9", retry: { times: 2, delayMinutes: 5 } });
  assert.deepEqual(capturedLabels(set), ["Due", "Note"]);
  assert.deepEqual({ operator: condition.operator, value: condition.value }, { operator: "expression", value: '={Category} = "fault"' });
  assert.equal(process_([{ id: "s1", type: "action", action: "test.lookup", inputs: { client: "x" } }]).steps[0].title, "Look a client up", "untitled, it keeps its summary under the action's title");
  assert.equal(process_([{ id: "s1", type: "task", agent: "operations", title: "A", retry: { times: 0, delayMinutes: 5 } }]).steps[0].retry, undefined, "no tries again is none");

  const fails = (steps, pattern) => assert.match(errorsOf(steps).join(" · "), pattern);
  fails([{ id: "s1", type: "action", action: "nope.nothing" }], /“nope.nothing” is not one of the platform's actions/);
  fails([{ id: "s1", type: "action", action: "Not An Id" }], /choose the platform action the step runs/);
  fails([{ id: "s1", type: "action", action: "test.notify", inputs: { to: "c_noc_manager" } }], /Tell someone needs “Message”/);
  fails([{ id: "s1", type: "action", action: "test.lookup", inputs: Object.fromEntries(Array.from({ length: 31 }, (_, i) => [`k${i}`, "x"])) }], /at most 30 inputs/);
  fails([{ id: "s1", type: "action", action: "test.lookup", inputs: { client: "x".repeat(2001) } }], /longer than 2,000 characters/);
  fails([{ id: "s1", type: "action", action: "test.lookup", inputs: { client: "x" }, outputs: [{ label: "A", from: "id" }, { label: "a", from: "name" }] }], /“a” is kept twice/);
  fails([{ id: "s1", type: "action", action: "test.lookup", inputs: { client: "x" }, outputs: [{ label: "A", from: "a b" }] }], /not a path in the action's result/);
  fails([{ id: "s1", type: "agent", goal: "short" }], /write the goal of the agent's job/);
  fails([{ id: "s1", type: "agent", goal: "Work out the impact", maxSteps: 20 }], /1 to 12 steps/);
  fails([{ id: "s1", type: "agent", goal: "Work out the impact", outputs: [{ label: "Impact", type: "essay" }] }], /text, a number, yes or no, or a list/);
  fails([{ id: "s1", type: "set", values: [] }], /add a value to set/);
  fails([{ id: "s1", type: "set", values: [{ label: "A", value: "=round(" }] }], /“A”: The expression ends too early/);
  fails([{ id: "s1", type: "set", values: [{ label: "A", value: "1" }, { label: "a", value: "2" }] }], /“a” is set twice/);
  fails([{ id: "s1", type: "condition", operator: "expression", value: "{Score} > 7" }], /write the expression after an “=”/);
  fails([{ id: "s1", type: "task", agent: "operations", title: "A", onError: "s7" }], /If it fails goes to a step that no longer exists/);
  fails([{ id: "s1", type: "task", agent: "operations", title: "A", retry: { times: 6, delayMinutes: 5 } }], /try again 0 to 5 times/);
  fails([{ id: "s1", type: "task", agent: "operations", title: "A", retry: { times: 1, delayMinutes: 61 } }], /0 to 60 minutes between tries/);
  fails([{ id: "s1", type: "end", status: "completed", onError: "s1" }], /an end has no “If it fails” route or retries/);
});

test("triggers: a schedule at a time or every so many minutes, an event filter, and Dynamics 365 records where there are no bookings", async () => {
  const end = [{ id: "s1", type: "end", status: "completed" }];
  const triggerOf = (trigger, extra = {}) => process_(end, { trigger, ...extra }).trigger;
  const failsWith = (trigger, pattern) => assert.match(errorsOf(end, { trigger }).join(" · "), pattern);
  assert.deepEqual(triggerOf({ type: "clock", at: "08:00" }), { type: "clock", at: "08:00", every: null, days: [], armed: false }, "a schedule saved before stays off until someone turns it on");
  assert.deepEqual(triggerOf({ type: "clock", every: 30, days: ["sun", "Mon", "thu"], armed: true }), { type: "clock", at: null, every: 30, days: ["mon", "thu", "sun"], armed: true });
  assert.equal(triggerText(triggerOf({ type: "clock", at: "08:00", days: ["sun", "mon", "tue", "wed", "thu"], armed: true })), "At 08:00 from Sunday to Thursday");
  failsWith({ type: "clock", at: "08:00", every: 30 }, /not both/);
  failsWith({ type: "clock", every: 2 }, /every 5 to 1440 minutes/);
  failsWith({ type: "clock", at: "25:00" }, /HH:MM/);
  failsWith({ type: "clock", at: "08:00", days: ["someday"] }, /Choose the schedule's days/);

  assert.deepEqual(triggerOf({ type: "event", events: ["email.received"], where: [{ field: "missionId", op: "is_empty" }] }), { type: "event", at: null, events: ["email.received"], where: [{ field: "missionId", op: "is_empty", value: "" }], perHour: 20, armed: false });
  failsWith({ type: "event", events: ["*"] }, /can't start on every event/);
  failsWith({ type: "event", events: [] }, /Choose at least one event type/);
  failsWith({ type: "event", events: ["email.received"], perHour: 500 }, /1 to 120 runs an hour/);
  failsWith({ type: "event", events: ["email.received"], where: [{ field: "", op: "equals" }] }, /choose the field it checks/);
  assert.deepEqual(process_(end, { trigger: { type: "event", events: ["monitoring.*"] }, subject: { type: "guest", guestId: null } }).subject, { type: "none", guestId: null }, "the event is what the run is about");

  // Telecommunications has no bookings: a new or changed service order in Dynamics 365 starts the run, about the order.
  const order = process_([{ id: "s1", type: "email", agent: "operations", to: "record", subject: "Your order {record.Order}", message: "We have it.", next: "" }], { trigger: { type: "d365", d365: { event: "changed" } } });
  assert.deepEqual(order.subject, { type: "record", guestId: null, source: "orders", recordId: null });
  assert.equal(triggerText(order.trigger), "When a service order is changed in Dynamics 365");
  await inEdition("hospitality", () => {
    const { scenario, warnings } = checkScenario({ name: "Welcome", leadAgent: "concierge", trigger: { type: "d365", d365: { event: "created" } }, steps: end }, "SC-7A0001");
    assert.deepEqual([scenario.subject.type, warnings], ["guest", []], "the hotel's are about the booking's guest");
  });
  const bank = checkScenario({ name: "Bank", leadAgent: "operations", industry: "banking", trigger: { type: "d365", d365: { event: "created" } }, steps: end }, "SC-7A0002");
  assert.match(bank.warnings.join(" "), /No bookings come from Dynamics 365 in this edition/);
});

// ---------- the engine ----------

test("a platform action: its inputs filled from the work (JSON stays JSON), checked against the agent's permissions, its results kept", async () => {
  const s = process_([
    { id: "s1", type: "set", values: [{ label: "Client", value: 'Gulf "Fibre" Works' }, { label: "Due", value: "=addDays(today(), 2)" }], next: "s2" },
    { id: "s2", type: "action", title: "Find the client", action: "test.lookup", inputs: { client: "{Client}" }, outputs: [{ label: "Client ID", from: "items.0.id" }, { label: "Matches", from: "total" }, { label: "Second", from: "items.1.id" }], next: "s3" },
    { id: "s3", type: "action", title: "Open the case", action: "test.write", inputs: { fields: '{"title": "Case for {Client}", "client": "{Client ID}", "due": "{Due}", "second": "{Second}", "password": "p4ss"}' }, next: "s4" },
    { id: "s4", type: "end", status: "completed", summary: "{Open the case} ({Client ID}, {Matches} found)" },
  ]);
  const engine = new Engine();
  const id = await start(engine, s);
  await done(engine, id);
  const w = engine.get(id);
  assert.equal(w.status, "completed");
  assert.deepEqual(runs.lookup.at(-1), { client: 'Gulf "Fibre" Works' });
  const fields = runs.write.at(-1).fields;
  assert.deepEqual({ ...fields, due: /^\d{4}-\d{2}-\d{2}$/.test(fields.due) }, { title: 'Case for Gulf "Fibre" Works', client: "ACC-7", due: true, second: "", password: "p4ss" }, "a value with quotes is escaped, one nothing captured is empty");
  assert.equal(w.statusText, 'Case written: Case for Gulf "Fibre" Works (ACC-7, 1 found)');
  assert.deepEqual(engine.asked.map((a) => [a.op, a.agent]), [["crm.write", "operations"]], "a write is checked against the agent's permissions; a read without an operation is not");
  const [lookup, write] = w.data.log.filter((e) => e.type === "action");
  assert.deepEqual([lookup.action, lookup.result, write.action, write.result], ["test.lookup", "done", "test.write", "done"]);
  // The log keeps what each ran with and what came back: clipped, and never a secret.
  assert.deepEqual(lookup.inputs, { client: 'Gulf "Fibre" Works' });
  assert.deepEqual([lookup.data.clipped, lookup.data.preview.length, lookup.data.preview.includes("t0k-secret")], [true, 4_000, false]);
  assert.deepEqual({ ...write.inputs.fields, due: undefined }, { title: 'Case for Gulf "Fibre" Works', client: "ACC-7", due: undefined, second: "" }, "a JSON input is kept as JSON, without its password");
  assert.deepEqual(write.data, { id: "SR-26-000042" });
});

test("an action the agent may not run: its own route, else the mission waits for a person and Retry runs it again", async () => {
  const engine = new Engine();
  engine.verdict = (args) => (args.op === "email.send" ? { ok: false } : { ok: true });
  const told = runs.notify.length;
  const routed = process_([
    { id: "s1", type: "action", action: "test.notify", inputs: { to: "c_noc_manager", message: "Crew on site" }, next: "s2", otherwise: "s3" },
    { id: "s2", type: "end", status: "completed", summary: "Told" },
    { id: "s3", type: "end", status: "completed", summary: "Told another way" },
  ]);
  const a = await start(engine, routed);
  await done(engine, a);
  assert.deepEqual([engine.get(a).statusText, engine.get(a).data.log.find((e) => e.type === "action").result], ["Told another way", "blocked"]);

  const plain = process_([
    { id: "s1", type: "action", action: "test.notify", inputs: { to: "c_noc_manager", message: "Crew on site" }, next: "s2" },
    { id: "s2", type: "end", status: "completed", summary: "Told" },
  ]);
  const b = await start(engine, plain);
  await done(engine, b);
  const stuck = engine.get(b);
  assert.equal(stuck.status, "needs_attention");
  assert.match(stuck.statusText, /did not succeed/);
  assert.equal(runs.notify.length, told, "nothing was sent");
  assert.ok(custom.canRetry(stuck));
  engine.verdict = () => ({ ok: true });
  await custom.retry(engine, stuck);
  await until(() => engine.get(b).status === "completed", "the retried mission");
  assert.equal(runs.notify.length, told + 1);
});

test("an AI agent's job: its goal filled from the work, its results kept under their labels, its tool calls on the step", async () => {
  jobs.length = 0;
  nextJob = JOB_DONE;
  const s = process_([
    { id: "s1", type: "set", values: [{ label: "Customer", value: "Ooredoo" }], next: "s2" },
    { id: "s2", type: "agent", agent: "operations", title: "Read the email", goal: "Classify the email from {Customer}", knowledge: false, outputs: [{ label: "Category", type: "text" }, { label: "Circuits", type: "number" }, { label: "Clients", type: "list" }], maxSteps: 3, next: "s3" },
    { id: "s3", type: "condition", operator: "expression", value: '={Category} = "fault" and {Circuits} > 2', next: "s4", otherwise: "s5" },
    { id: "s4", type: "end", status: "completed", summary: "{Read the email} · {Clients}" },
    { id: "s5", type: "end", status: "completed", summary: "Not urgent" },
  ]);
  const engine = new Engine();
  const id = await start(engine, s);
  await done(engine, id);
  const w = engine.get(id);
  assert.equal(w.statusText, "Read it: a fault on a live circuit · Ooredoo, HMC");
  const [job] = jobs;
  assert.equal(job.goal, "Classify the email from Ooredoo");
  assert.deepEqual({ agent: job.agent, actions: job.actions, knowledge: job.knowledge, maxSteps: job.maxSteps, missionId: job.missionId, practice: job.practice }, { agent: "operations", actions: null, knowledge: false, maxSteps: 3, missionId: id, practice: false }, "no actions named: its skills decide");
  assert.deepEqual(job.outputs.map((o) => [o.label, o.type]), [["Category", "text"], ["Circuits", "number"], ["Clients", "list"]]);
  assert.equal(job.context.answers.Customer, "Ooredoo");
  const entry = w.data.log.find((e) => e.type === "agent");
  assert.deepEqual(entry.answers, { "Read the email": "Read it: a fault on a live circuit", Category: "fault", Circuits: "3", Clients: "Ooredoo, HMC" });
  assert.equal(entry.goal, "Classify the email from Ooredoo", "the goal as the agent was given it");
  const [tool, asked] = rowOf(w, "s2").trace;
  assert.deepEqual([tool.tool, tool.title, tool.status, tool.ok], ["crm.find", "Find records in Dynamics 365", "done", true]);
  assert.ok(tool.input.includes("cases") && !tool.input.includes("k-secret"), "a tool's inputs are kept without secrets");
  assert.deepEqual([asked.kind, asked.title, asked.agent, asked.agentName], ["delegate", "Asked Karim", "transport", AGENTS.transport.name]);
  assert.deepEqual(entry.trace, rowOf(w, "s2").trace);

  // A job that needs a person's approval did not succeed: its error route, saying what waits.
  nextJob = () => ({ ok: false, status: "needs_approval", summary: "It needs a person's go-ahead", outputs: {}, trace: [], needsApproval: [{ action: "crm.create", reason: "a person approves new cases" }] });
  const routed = process_([
    { id: "s1", type: "agent", goal: "Open the case for the email", next: "s2", onError: "s3" },
    { id: "s2", type: "end", status: "completed", summary: "Opened" },
    { id: "s3", type: "end", status: "needs_attention", summary: "A person opens it" },
  ]);
  const r = await start(engine, routed);
  await done(engine, r);
  const failed = engine.get(r);
  assert.equal(failed.statusText, "A person opens it");
  assert.match(rowOf(failed, "s1").detail, /Needs a person's approval first: crm\.create \(a person approves new cases\)/);
  assert.ok(failed.data.log.some((e) => e.type === "error" && e.to === "s3"));
  nextJob = JOB_DONE;
});

test("values that can't be worked out fail the step: its error route, else a person", async () => {
  const engine = new Engine();
  const s = process_([
    { id: "s1", type: "set", values: [{ label: "Total", value: "={Quote} * 2" }], next: "s2", onError: "s3" },
    { id: "s2", type: "end", status: "completed", summary: "{Total}" },
    { id: "s3", type: "end", status: "needs_attention", summary: "No quote to work with" },
  ]);
  const id = await start(engine, s);
  await done(engine, id);
  assert.equal(engine.get(id).statusText, "No quote to work with");
  assert.match(rowOf(engine.get(id), "s1").detail, /Total: No step captures “\{Quote\}”/);

  const plain = process_([{ id: "s1", type: "set", values: [{ label: "Total", value: "={Quote} * 2" }], next: "" }]);
  const p = await start(engine, plain);
  await done(engine, p);
  assert.equal(engine.get(p).status, "needs_attention");
  assert.ok(custom.canRetry(engine.get(p)));
});

test("a run an event started reads the event: {record.<field>} its data, {event} and {event.type}", async () => {
  const engine = new Engine();
  const s = process_([{ id: "s1", type: "end", status: "completed", summary: "{event.type}: {record.subject} from {record.from} ({event})" }], { trigger: { type: "event", events: ["email.received"] } });
  const event = { id: "EV-1", type: "email.received", summary: "Email from Ooredoo NOC: “Link down”", data: { from: "noc@ooredoo.qa", subject: "Link down" }, occurredAt: new Date().toISOString() };
  const id = (await custom.create(engine, { scenario: s, record: eventRecord(event), trigger: "event" })).id;
  await done(engine, id);
  assert.equal(engine.get(id).statusText, "email.received: Link down from noc@ooredoo.qa (Email from Ooredoo NOC: “Link down”)");
});

test("retries: a step that fails is tried again later on a timer kept on the mission (also across a restart), then takes its error route", async () => {
  const base = Date.now();
  let now = base;
  flowForTests.setNow(() => now);
  try {
    const s = process_([
      { id: "s1", type: "action", title: "Tell the NOC", action: "test.notify", inputs: { to: "c_noc_manager", message: "Crew on site" }, retry: { times: 2, delayMinutes: 5 }, onError: "s9", next: "s2" },
      { id: "s2", type: "end", status: "completed", summary: "{Tell the NOC}" },
      { id: "s9", type: "end", status: "needs_attention", summary: "The NOC was not told" },
    ]);
    const before = runs.notify.length;
    failures = 2;
    const first = new Engine();
    const id = await start(first, s);
    await until(() => Object.values(first.get(id).data.retries ?? {}).some((r) => r.status === "waiting"), "the first try again to be planned");
    assert.equal(runs.notify.length, before + 1);
    // The app restarts: the timer is gone, the retry is kept on the mission.
    flowForTests.clear();
    const second = new Engine();
    second.items.set(id, structuredClone(first.get(id)));
    await custom.recover(second, second.get(id));
    now = base + 4 * 60_000;
    await flowForTests.lookAll();
    assert.equal(runs.notify.length, before + 1, "not before its time");
    now = base + 6 * 60_000;
    await flowForTests.lookAll();
    await until(() => runs.notify.length === before + 2 && Object.values(second.get(id).data.retries).some((r) => r.status === "waiting" && r.attempt === 2), "the second try to fail and the third to be planned");
    now = base + 12 * 60_000;
    await flowForTests.lookAll();
    await until(() => second.get(id).status === "completed", "the third try to succeed");
    const w = second.get(id);
    assert.equal(runs.notify.length, before + 3);
    assert.equal(w.data.log.filter((e) => e.type === "retry").length, 2, "each try again is logged");
    assert.match(rowOf(w, "s1").detail, /\(try 3\)/);
    assert.equal(w.statusText, "Told c_noc_manager");

    // Every try fails: after its tries, the error route.
    failures = 99;
    const third = new Engine();
    const once = process_([
      { id: "s1", type: "action", action: "test.notify", inputs: { to: "c_noc_manager", message: "Crew on site" }, retry: { times: 1, delayMinutes: 1 }, onError: "s9", next: "s2" },
      { id: "s2", type: "end", status: "completed", summary: "Told" },
      { id: "s9", type: "end", status: "needs_attention", summary: "The NOC was not told" },
    ]);
    const b = await start(third, once);
    await until(() => Object.values(third.get(b).data.retries ?? {}).some((r) => r.status === "waiting"), "the try again");
    now = base + 20 * 60_000;
    await flowForTests.lookAll();
    await done(third, b);
    const gave = third.get(b);
    assert.equal(gave.statusText, "The NOC was not told");
    assert.ok(gave.data.log.some((e) => e.type === "error" && e.attempts === 2));
    assert.match(rowOf(gave, "s1").detail, /gave up after 2 tries/);
  } finally {
    failures = 0;
    flowForTests.setNow(null);
    flowForTests.clear();
  }
});

test("after a restart a message cut off is confirmed from the message records, never assumed sent", async () => {
  const s = process_([
    { id: "s1", type: "email", agent: "operations", to: "c_noc_manager", subject: "Fibre cut", message: "The crew is on the way.", next: "s2" },
    { id: "s2", type: "end", status: "completed", summary: "Told" },
  ]);
  const first = new Engine();
  first.email = () => new Promise(() => {});
  const id = await start(first, s);
  await until(() => rowOf(first.get(id), "s1")?.status === "running", "the email going out");
  const cut = structuredClone(first.get(id));
  const list = mailer.list;
  try {
    // Found in the mail records: confirmed, and the process carries on.
    mailer.list = () => [{ id: "M-77", workflowId: id, kind: "designed", to: { key: "c_noc_manager", name: CONTACTS.c_noc_manager.name }, status: "sent", createdAt: new Date().toISOString(), deliveredTo: "noc@example.invalid" }];
    const found = new Engine();
    found.items.set(id, structuredClone(cut));
    assert.equal(await custom.recover(found, found.get(id)), true);
    await done(found, id);
    assert.equal(found.get(id).status, "completed");
    assert.deepEqual([rowOf(found.get(id), "s1").status, rowOf(found.get(id), "s1").emailId], ["done", "M-77"]);
    assert.match(rowOf(found.get(id), "s1").detail, /confirmed after a restart/);

    // Not found: not confirmed, and the log says the process carried on without it.
    mailer.list = () => [];
    const missing = new Engine();
    missing.items.set(id, structuredClone(cut));
    await custom.recover(missing, missing.get(id));
    await done(missing, id);
    assert.equal(rowOf(missing.get(id), "s1").status, "failed");
    assert.match(rowOf(missing.get(id), "s1").detail, /Interrupted by a restart: not confirmed \(no record of it was found\) · the process carried on/);
    assert.ok(missing.get(id).data.log.some((e) => e.result === "unconfirmed" && e.note === "carried on without confirmation"));

    // With an error route, an unconfirmed message takes it.
    const routed = process_([
      { id: "s1", type: "email", agent: "operations", to: "c_noc_manager", subject: "Fibre cut", message: "The crew is on the way.", next: "s2", onError: "s3" },
      { id: "s2", type: "end", status: "completed", summary: "Told" },
      { id: "s3", type: "end", status: "needs_attention", summary: "Check that the NOC was told" },
    ]);
    const r = await start(first, routed);
    await until(() => rowOf(first.get(r), "s1")?.status === "running", "the email going out");
    const again = new Engine();
    again.items.set(r, structuredClone(first.get(r)));
    await custom.recover(again, again.get(r));
    await done(again, r);
    assert.equal(again.get(r).statusText, "Check that the NOC was told");
  } finally {
    mailer.list = list;
  }
});

test("after a restart an action is confirmed from the action log, never run twice; a read runs again; a write not logged goes to a person", async () => {
  const s = process_([
    { id: "s1", type: "action", title: "Open the case", action: "test.write", inputs: { fields: '{"title": "Fibre cut"}' }, next: "s2" },
    { id: "s2", type: "end", status: "completed", summary: "{Open the case}" },
  ]);
  const engine = new Engine();
  const id = await start(engine, s);
  await done(engine, id);
  const written = runs.write.length;
  // The app stopped after the write ran and before its step was closed.
  const cutOff = (w) => {
    const x = structuredClone(w);
    const key = x.data.visits.find((v) => v.stepId === "s1").key;
    x.data.visits = x.data.visits.filter((v) => v.key === key);
    x.steps = x.steps.filter((r) => r.key === key).map((r) => ({ ...r, status: "running", detail: "Write a case…" }));
    x.data.log = x.data.log.filter((e) => e.visit !== key && e.type !== "end");
    return Object.assign(x, { status: "working", statusText: "Working" });
  };
  const after = new Engine();
  after.items.set(id, cutOff(engine.get(id)));
  await custom.recover(after, after.get(id));
  await done(after, id);
  assert.equal(after.get(id).status, "completed");
  assert.match(rowOf(after.get(id), "s1").detail, /Case written: Fibre cut \(confirmed after a restart\)/);
  assert.equal(runs.write.length, written, "the write is not made twice");

  // Not in the action log (it may or may not have run): a person decides.
  const unknown = new Engine();
  const copy = cutOff(engine.get(id));
  copy.id = "WF-V999";
  unknown.items.set(copy.id, copy);
  await custom.recover(unknown, copy);
  await done(unknown, copy.id);
  assert.equal(unknown.get(copy.id).status, "needs_attention");
  assert.match(rowOf(unknown.get(copy.id), "s1").detail, /not confirmed \(the action may or may not have run\) · a person decides/);
  assert.equal(runs.write.length, written);

  // A read is simply run again.
  const read = process_([
    { id: "s1", type: "action", action: "test.lookup", inputs: { client: "HMC" }, next: "s2" },
    { id: "s2", type: "end", status: "completed", summary: "Read" },
  ]);
  const r = await start(engine, read);
  await done(engine, r);
  const looked = runs.lookup.length;
  const fresh = new Engine();
  const readCopy = cutOff(engine.get(r));
  readCopy.id = "WF-V998";
  fresh.items.set(readCopy.id, readCopy);
  await custom.recover(fresh, readCopy);
  await until(() => fresh.get(readCopy.id).status === "completed", "the read run again");
  assert.equal(runs.lookup.length, looked + 1);
});

// ---------- the test run, the AI co-designer and the ready-made processes ----------

test("the test run walks actions, agents' jobs and values without running them, and says what happens if a step fails", async () => {
  const sent = runs.notify.length;
  const asked = jobs.length;
  const r = await testRun({
    scenario: {
      name: "Brief",
      leadAgent: "operations",
      trigger: { type: "clock", at: "08:00", days: ["sun", "mon", "tue", "wed", "thu"] },
      subject: { type: "none" },
      steps: [
        { id: "s1", type: "set", values: [{ label: "Total", value: "=round(100 * 1.05, 2)" }], next: "s2" },
        { id: "s2", type: "agent", goal: "Summarise the night for the leadership", outputs: [{ label: "Brief", type: "text" }], next: "s3" },
        { id: "s3", type: "action", action: "test.notify", inputs: { to: "c_noc_manager", message: "{Brief} · {Total}" }, retry: { times: 2, delayMinutes: 5 }, onError: "s5", next: "s4" },
        { id: "s4", type: "end", status: "completed", summary: "Sent" },
        { id: "s5", type: "end", status: "needs_attention", summary: "Not sent" },
      ],
    },
    ai: false,
  });
  assert.equal(r.ok, true);
  assert.equal(r.trigger, "At 08:00 from Sunday to Thursday (switched off)");
  const [set, agent, action] = r.steps;
  assert.match(set.outcome, /Total: 105/);
  assert.equal(agent.assumed, true);
  assert.equal(action.sends.length, 1);
  assert.deepEqual(action.ifFails.retry, { times: 2, delayMinutes: 5 });
  assert.equal(action.ifFails.to.id, "s5");
  assert.deepEqual([runs.notify.length, jobs.length], [sent, asked], "nothing ran and no agent worked");
});

test("the AI co-designer: drafts with actions, agents' jobs, values, error routes and the new triggers are made valid", async () => {
  defineEvent({ type: "email.received", module: "Messages", title: "An email arrived", fields: [{ key: "from", label: "From" }, { key: "subject", label: "Subject" }, { key: "missionId", label: "Mission" }] });
  const schema = scenarioSchema("telecom");
  for (const part of ['"type":"action"', '"type":"agent"', '"type":"set"', '"onError"', '"retry"', '"type":"record"', '"type":"partner"', '"type":"event"', '"every"', '"type":"d365"', '"operator":"expression"']) assert.ok(schema.includes(part), `the format says ${part}`);
  const context = designContext("telecom");
  assert.ok(context.actions.some((a) => a.id === "test.notify" && a.needs.includes("message")));
  assert.ok(context.actions.some((a) => a.id === "test.write" && a.json?.includes("fields")));
  assert.ok(context.events.some((e) => e.type === "email.received" && e.fields.includes("subject")));

  const { scenario, fixes } = repairDraft({
    name: "Client email to case",
    leadAgent: "concierge",
    trigger: { type: "event", events: ["email.received", "email.arrived"], where: [{ field: "missionId", op: "empty" }, { field: "", op: "=" }], perHour: 500 },
    subject: { type: "guest" },
    steps: [
      { id: "s1", type: "agent", agent: "concierge", goal: "Read it", actions: ["test.lookup", "nope.never"], outputs: [{ label: "Category", type: "string" }, { label: "category" }], maxSteps: 40, next: "s2", onError: "s99", retry: { times: 9, delayMinutes: 90 } },
      { id: "s2", type: "action", agent: "concierge", title: "Tell the NOC", action: "test.notify", inputs: { to: "c_noc_manager", junk: "x" }, outputs: [{ label: "Sent", from: "a b" }], next: "s3" },
      { id: "s3", type: "action", agent: "concierge", action: "nope.never", inputs: {}, next: "s4" },
      { id: "s4", type: "set", values: [{ label: "Due", value: "=addDays(today(), 3" }, { label: "Note", value: "{Category}" }], next: "s5" },
      { id: "s5", type: "condition", operator: "expression", value: '{Category} = "fault"', next: "s6", otherwise: "s7" },
      { id: "s6", type: "end", status: "completed", summary: "Done", onError: "s7" },
      { id: "s7", type: "end", status: "needs_attention", summary: "A person looks" },
    ],
  });
  assert.doesNotThrow(() => checkScenario(scenario, "SC-7B0001"));
  assert.deepEqual([scenario.trigger.events, scenario.trigger.where, scenario.trigger.perHour, scenario.subject.type], [["email.received"], [{ field: "missionId", op: "is_empty", value: "" }], 120, "none"]);
  const [agent, action, task, set, condition, end] = scenario.steps;
  assert.deepEqual({ actions: agent.actions, maxSteps: agent.maxSteps, outputs: agent.outputs, onError: agent.onError, retry: agent.retry }, { actions: ["test.lookup"], maxSteps: 12, outputs: [{ label: "Category", type: "text", description: "" }], onError: "s7", retry: { times: 5, delayMinutes: 60 } });
  assert.deepEqual({ inputs: action.inputs, outputs: action.outputs }, { inputs: { to: "c_noc_manager", message: "Tell the NOC" }, outputs: [{ label: "Sent", from: "" }] });
  assert.equal(task.type, "task", "an action that is not the platform's is a task");
  assert.deepEqual(set.values, [{ label: "Note", value: "{Category}" }]);
  assert.equal(condition.value, '={Category} = "fault"');
  assert.equal(end.onError, undefined);
  assert.ok(fixes.length >= 8, fixes.join("; "));
  assert.deepEqual(repairDraft(scenario).fixes, [], "a valid draft needs no fixes");

  const clock = (trigger) => repairDraft({ name: "Clock", leadAgent: "operations", trigger, steps: [{ id: "s1", type: "end", status: "completed" }] }).scenario.trigger;
  assert.deepEqual([clock({ type: "clock", every: 3 }).every, clock({ type: "clock", at: "8:00", every: 30 }).at, clock({ type: "clock", at: "8:00", every: 30 }).every], [5, "08:00", null]);
  assert.equal(clock({ type: "clock", at: "25:00" }).type, "manual");
  assert.equal(clock({ type: "event", events: ["nothing.happens"] }).type, "manual");

  const review = await reviewScenario(process_([{ id: "s1", type: "action", action: "test.lookup", inputs: { client: "HMC" }, next: "" }]), { ai: false });
  assert.ok(review.findings.some((f) => f.title === "No plan if step 1 does not succeed"));
  const rehearsal = await simulateScenario(process_([{ id: "s1", type: "set", values: [{ label: "Total", value: "=round(100 * 1.05, 2)" }], next: "s2" }, { id: "s2", type: "condition", operator: "expression", value: "={Total} > 100", next: "s3", otherwise: "" }, { id: "s3", type: "end", status: "completed" }]), { ai: false });
  assert.match(rehearsal.trace[0].detail, /Total: 105/);
  assert.match(rehearsal.trace[1].outcome, /→ yes/);
});

test("ready-made processes with agents' jobs and platform actions: offered once their actions are here, valid, never switched on", async () => {
  const text = (key, extra = {}) => ({ key, label: key, ...extra });
  const catalog = {
    "health.status": [],
    "mission.list": [text("status"), text("search")],
    "knowledge.search": [text("query", { required: true })],
    "value.summary": [],
    "goals.status": [],
    "contact.find": [text("name")],
    "crm.find": [text("source", { required: true }), text("filters", { type: "json" })],
    "message.teams": [text("to", { required: true }), text("title", { required: true }), text("message", { required: true })],
    "message.email": [text("to", { required: true }), text("subject", { required: true }), text("message", { required: true })],
    "crm.create": [text("table", { required: true }), text("fields", { required: true, type: "json" }), text("regarding")],
    "crm.update": [text("table", { required: true }), text("id"), text("matchField"), text("matchValue"), text("fields", { required: true, type: "json" })],
    "connection.call": [text("connection", { required: true }), text("method"), text("path"), text("query", { type: "json" }), text("body", { type: "json" }), text("headers", { type: "json" })],
  };
  assert.ok(!templatesFor("telecom").some((t) => t.group?.id === "platform"), "not offered while their actions are not here");
  for (const [id, inputs] of Object.entries(catalog)) defineAction({ id, module: "Tests", title: id, risk: id.startsWith("message.") ? "send" : id === "crm.create" || id === "crm.update" ? "write" : "read", inputs, run: async () => ({ summary: id }) });
  const list = templatesFor("telecom").filter((t) => t.group?.id === "platform");
  assert.deepEqual(list.map((t) => t.key), ["incident-investigate", "morning-brief", "client-email-case", "outside-system"]);
  for (const t of list) {
    const { scenario, warnings } = checkScenario(t.scenario, "SC-7C0001");
    assert.deepEqual(warnings, [], `${t.key} passes without warnings`);
    assert.ok(scenario.trigger.type === "manual" || scenario.trigger.armed === false, `${t.key} never starts by itself until someone switches it on`);
    assert.ok(t.value && t.tags.length && t.steps === scenario.steps.length);
  }
  const [incident, brief, email] = list.map((t) => t.scenario);
  assert.deepEqual(incident.trigger, { type: "event", events: ["monitoring.incident-opened"], where: [], perHour: 10, armed: false });
  assert.equal(incident.steps[1].inputs.to, "contact:c_noc_manager");
  assert.deepEqual(brief.trigger, { type: "clock", at: "08:00", every: null, days: ["sun", "mon", "tue", "wed", "thu"], armed: false });
  assert.deepEqual(email.steps.map((s) => s.type), ["agent", "condition", "action", "end", "end", "human", "end"]);
  await inEdition("hospitality", () => assert.equal(templatesFor("hospitality").filter((t) => t.group?.id === "platform").length, 4, "every edition has them"));
});
