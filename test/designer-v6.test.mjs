// V6 Designer engine: parallel branches, waits, time limits (SLA), sub-processes and Dynamics 365 records, checked by
// the Designer (server/designer.js) and run by the process engine (server/playbooks/custom.js) on an in-memory engine;
// the safe test run (server/designer-testrun.js), the process analytics (server/designer-analytics.js) and their routes
// (server/designer-v6-routes.js). Nothing here reaches Azure, Dynamics 365, a phone or the model, and nothing is
// written to data/: the stores point at a temp folder, people's tasks and partners' agents are stubs, the engine keeps
// its missions in memory and the Dynamics 365 records module is a recorder.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { EventEmitter } from "node:events";

for (const [key, value] of Object.entries({ ACS_ENDPOINT: "https://acs.example.invalid", VOICELIVE_ENDPOINT: "https://ai.example.invalid", EMBEDDING_ENDPOINT: "https://ai.example.invalid", SEARCH_ENDPOINT: "https://search.example.invalid" })) process.env[key] ??= value;
process.env.CHAT_DEPLOYMENT = "";
delete process.env.D365_READ_URL;
const SCRATCH = fs.mkdtempSync(path.join(os.tmpdir(), "designer-v6-"));
const scratch = (name) => path.join(SCRATCH, name);
Object.assign(process.env, {
  NOC_DATA_DIR: SCRATCH,
  QNBN_FILE: scratch("qnbn.json"),
  QNBN_INVENTORY_FILE: scratch("qnbn-inventory.json"),
  D365_RECORDS_FILE: scratch("d365-records.json"),
  D365_OUTBOX_FILE: scratch("d365-outbox.json"),
  FORESIGHT_FILE: scratch("foresight.json"),
  GUARDRAILS_FILE: scratch("guardrails.json"),
  HUMAN_LOOP_FILE: scratch("human-loop.json"),
  ACCESS_FILE: scratch("access.json"),
  COPILOT_FILE: scratch("copilot.json"),
  BTWIN_FILE: scratch("btwin.json"),
  LEADS_FILE: scratch("leads.json"),
  ORCHESTRATOR_FILE: scratch("orchestrator.json"),
  SIGNAL_HUB_FILE: scratch("signal-hub.json"),
  TMF_FILE: scratch("tmf.json"),
});
process.on("exit", () => fs.rmSync(SCRATCH, { recursive: true, force: true }));

const { AGENTS, CONTACTS } = await import("../server/personas.js");
const { industry } = await import("../server/industry.js");
const { TELECOM } = await import("../server/industry-telecom.js");
const { askToApprove, capturedLabels, checkScenario, designer, parseUntil } = await import("../server/designer.js");
// The engine first: the designed playbook is one of its playbooks (server/workflows.js imports it).
const { workflows } = await import("../server/workflows.js");
const { default: custom, flowForTests } = await import("../server/playbooks/custom.js");
const { agentAccess } = await import("../server/agent-access.js");
const { agentMesh } = await import("../server/agent-mesh.js");
const { whatsapp } = await import("../server/whatsapp.js");
const { mailer } = await import("../server/mailer.js");
const { sms } = await import("../server/sms.js");
const { testRun } = await import("../server/designer-testrun.js");
const { processAnalytics, processDetail } = await import("../server/designer-analytics.js");
const { default: designerV6Routes } = await import("../server/designer-v6-routes.js");
const express = (await import("express")).default;

// ---- the telecom edition, its people known as an installed pack makes them ----
industry.active = () => industry.pack("telecom");
for (const sp of TELECOM.specialists) AGENTS[`x_${sp.ref}`] ??= { key: `x_${sp.ref}`, name: sp.name, title: sp.title, custom: true };
for (const c of TELECOM.contacts) CONTACTS[c.key] ??= { ...c };
Object.assign(CONTACTS.c_noc_manager, { phone: "+97455572201", email: "mariam@example.invalid" });
Object.assign(CONTACTS.c_splicing_lead, { phone: "+97455572202" });
delete CONTACTS.c_regulatory.phone;

// ---- stubs: partners' agents, people's tasks, the channels, saved processes ----
const a2a = [];
agentMesh.send = async ({ partner, text }) => {
  a2a.push({ partner, text });
  return { reply: `${partner}: crew booked, ETA 40 minutes, permit PRM-7781`, state: "completed", data: null, exchange: { id: `A2A-${a2a.length}`, removed: [] } };
};
const requests = new Map();
const waiting = new Map();
let requestNo = 0;
agentAccess.request = async (r) => {
  const id = `AR-T${String(++requestNo).padStart(3, "0")}`;
  requests.set(id, { ...r, id, status: "pending", at: new Date().toISOString(), clock: "12:10" });
  return requests.get(id);
};
agentAccess.wait = (id) => new Promise((resolve) => waiting.set(id, resolve));
agentAccess.get = (id) => requests.get(id) ?? null;
agentAccess.withdraw = async (id, reason) => {
  const r = requests.get(id);
  if (r?.status !== "pending") return null;
  Object.assign(r, { status: "expired", decidedBy: reason });
  waiting.get(id)?.(false);
  waiting.delete(id);
  return r;
};
const decide = (id, ok, comment = null) => {
  Object.assign(requests.get(id), { status: ok ? "approved" : "declined", decidedBy: "Mariam Al-Sulaiti", comment });
  waiting.get(id)?.(ok);
  waiting.delete(id);
};
/** A person's decision as server/agent-access.js takes it: a step's request the engine does not listen to yet has stopped waiting. */
const decideAsTheApp = (id, ok, comment = null) => {
  const r = requests.get(id);
  if (r?.status !== "pending") throw Object.assign(new Error(`This request was already ${r?.status}`), { status: 409 });
  if (!waiting.has(id)) {
    Object.assign(r, { status: "expired", decidedBy: "no longer waiting" });
    throw Object.assign(new Error("This step is no longer waiting: retry the mission"), { status: 409 });
  }
  decide(id, ok, comment);
};
const reached = [];
mailer.send = async (spec) => (reached.push(spec), { id: "M-X", status: "simulated" });
sms.send = async (spec) => (reached.push(spec), { id: "S-X", status: "simulated" });
const saved = new Map();
designer.scenario = (id) => saved.get(id) ?? null;
designer.editionScenarios = () => [...saved.values()];

// What the steps write to Dynamics 365, recorded (the module's own tests cover the writes themselves).
const writes = [];
let nextWrite = (call) => ({ ok: true, id: call.table === "opportunity" ? "OP-26-123456" : "SR-26-654321", table: call.table, pending: false, local: false, link: `https://crm.example.invalid/${call.table}`, summary: `${call.table} ${call.op} in Dynamics 365` });
flowForTests.useRecords({
  createRecord: async (args) => (writes.push({ op: "create", ...args }), nextWrite({ op: "create", ...args })),
  updateRecord: async (args) => (writes.push({ op: "update", ...args }), nextWrite({ op: "update", ...args })),
});

after(() => {
  flowForTests.clear();
  flowForTests.setNow(null);
});

const FINAL = new Set(["completed", "cancelled", "rejected"]);
// Mission ids stay unique across the engines of the tests below (the requests stub is shared).
let missionNo = 0;
/** The process engine's surface the designed playbook uses, in memory (missions, relay steps, calls, messages, approvals). */
class Engine extends EventEmitter {
  items = new Map();
  sent = [];
  asked = [];
  errors = [];
  seq = 0;
  verdict = () => ({ ok: true });
  get(id) {
    return this.items.get(id) ?? null;
  }
  list() {
    return [...this.items.values()];
  }
  async create(playbook, spec) {
    const now = new Date().toISOString();
    const w = { id: `WF-T${String(++missionNo).padStart(3, "0")}`, type: playbook.type, label: playbook.label, lead: spec.lead ?? playbook.lead, title: "", status: "working", statusText: "Starting", guestId: spec.guestId ?? null, guestName: spec.guestName ?? null, trigger: spec.trigger ?? "operator", clock: "12:10", data: spec.data, steps: [], calls: [], emails: [], createdAt: now, updatedAt: now };
    w.title = playbook.title(w);
    this.items.set(w.id, w);
    Promise.resolve()
      .then(() => playbook.onRelease(this, this.get(w.id)))
      .catch((error) => this.errors.push(error));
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
    if (s) Object.assign(s, patch, { at: new Date().toISOString(), clock: "12:10" });
  }
  addCall(w, { purpose, agent, contact, status = "queued", data = {}, step = null }) {
    const call = { id: `C-${++this.seq}`, purpose, step, agent, contact, status, data, createdAt: new Date().toISOString() };
    w.calls.push(call);
    return call;
  }
  cancelCalls(w, predicate) {
    for (const c of w.calls.filter(predicate)) c.status = "cancelled";
  }
  async permitted(id, args) {
    this.asked.push({ id, ...args });
    return this.verdict(args);
  }
  async email(id, spec) {
    this.sent.push({ channel: "email", mission: id, to: spec.to?.name, subject: spec.subject, text: (spec.blocks ?? []).map((b) => b.text ?? "").join("\n") });
    return { id: `EM-${this.sent.length}`, status: "sent", to: spec.to, deliveredTo: "inbox@example.invalid" };
  }
  async sms(id, spec) {
    this.sent.push({ channel: "sms", mission: id, to: spec.name, text: spec.text });
    return { id: `SM-${this.sent.length}`, status: "sent", phone: spec.to };
  }
  async whatsapp(id, spec) {
    this.sent.push({ channel: "whatsapp", mission: id, to: spec.name, text: spec.text });
    return { id: `WA-${this.sent.length}`, status: "sent", phone: spec.to };
  }
  pause() {
    return Promise.resolve();
  }
  start(type, input) {
    assert.equal(type, "custom");
    return custom.create(this, input);
  }
  async cancel(id) {
    const w = await this.update(id, (x) => {
      if (FINAL.has(x.status)) return false;
      Object.assign(x, { status: "cancelled", statusText: "Cancelled by an operator" });
    });
    if (w) custom.onCancel(this, w);
    return w;
  }
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(fn, what, timeout = 4000, debug = null) {
  const end = Date.now() + timeout;
  for (;;) {
    const v = fn();
    if (v) return v;
    if (Date.now() > end) {
      if (debug) console.log("DEBUG", what, JSON.stringify(debug(), null, 1));
      throw new Error(`Timed out waiting for ${what}`);
    }
    await sleep(5);
  }
}
let scenarioNo = 0;
/** A process as the Designer saves it (checked and normalised). */
const process_ = (steps, extra = {}) => checkScenario({ name: `Test ${++scenarioNo}`, leadAgent: "operations", trigger: { type: "manual" }, subject: { type: "none" }, steps, ...extra }, `SC-${String(scenarioNo).padStart(6, "0")}`).scenario;
const errorsOf = (steps) => {
  try {
    process_(steps);
    return [];
  } catch (error) {
    if (!error.errors) throw error;
    return error.errors;
  }
};
async function runMission(engine, scenario) {
  const w = await custom.create(engine, { scenario, trigger: "operator" });
  return w.id;
}
const rowOf = (w, key) => w.steps.find((s) => s.key === key);
const logOf = (w, type) => w.data.log.filter((e) => e.type === type);
const later = (minutes) => () => Date.now() + minutes * 60_000;

// ---------- validation ----------

test("parallel: branches end at “join”, all or any, under the lead agent when none is named", () => {
  const s = process_([
    { id: "s1", type: "parallel", title: "Crew and permit at once", branches: ["s10", "s20"], next: "s2" },
    { id: "s10", type: "task", agent: "transport", title: "Find a crew", next: "join" },
    { id: "s20", type: "task", agent: "operations", title: "Get the permit", next: "join" },
    { id: "s2", type: "end", status: "completed", summary: "Done" },
  ]);
  const p = s.steps[0];
  assert.deepEqual({ type: p.type, agent: p.agent, branches: p.branches, join: p.join, next: p.next }, { type: "parallel", agent: "operations", branches: ["s10", "s20"], join: "all", next: "s2" });
  assert.equal(s.steps[1].next, "join");
  assert.equal(process_([{ id: "s1", type: "parallel", branches: ["s10", "s20"], join: "any", next: "" }, { id: "s10", type: "task", agent: "transport", title: "A", next: "join" }, { id: "s20", type: "task", agent: "transport", title: "B" }]).steps[0].join, "any", "a branch's last step with no route ends the branch too");

  assert.match(errorsOf([{ id: "s1", type: "parallel", branches: ["s10"], next: "" }, { id: "s10", type: "task", agent: "transport", title: "A", next: "join" }]).join(" "), /at least two branches/);
  assert.match(errorsOf([{ id: "s1", type: "parallel", branches: ["s10", "s99"], next: "" }, { id: "s10", type: "task", agent: "transport", title: "A", next: "join" }]).join(" "), /a branch goes to a step that no longer exists/);
  assert.match(errorsOf([{ id: "s1", type: "task", agent: "transport", title: "A", next: "join" }]).join(" "), /no parallel step has branches to join/);
  assert.match(errorsOf([{ id: "s1", type: "task", agent: "transport", title: "A", next: "join" }, { id: "s2", type: "parallel", branches: ["s3", "s4"] }, { id: "s3", type: "task", agent: "transport", title: "B", next: "join" }, { id: "s4", type: "task", agent: "transport", title: "C", next: "join" }]).join(" "), /“join” only ends a branch of a parallel step/);
  assert.match(
    errorsOf([
      { id: "s1", type: "parallel", branches: ["s10", "s20"], next: "s2" },
      { id: "s10", type: "task", agent: "transport", title: "A", next: "s11" },
      { id: "s11", type: "end", status: "completed" },
      { id: "s20", type: "task", agent: "transport", title: "B", next: "join" },
      { id: "s2", type: "end" },
    ]).join(" "),
    /branch 1 never reaches “join”/,
  );
  assert.match(errorsOf([{ id: "s1", type: "parallel", branches: ["s10", "s20"], next: "s10" }, { id: "s10", type: "task", agent: "transport", title: "A", next: "join" }, { id: "s20", type: "task", agent: "transport", title: "B", next: "join" }]).join(" "), /goes to one of its own branches/);
  assert.match(errorsOf([{ id: "s1", type: "parallel", agent: "nobody", branches: ["s10", "s20"] }, { id: "s10", type: "task", agent: "transport", title: "A", next: "join" }, { id: "s20", type: "task", agent: "transport", title: "B", next: "join" }]).join(" "), /choose an agent/);
});

test("wait: minutes, a reply to a step that gets one, or a condition on what was captured, with a time-out route", () => {
  const s = process_([
    { id: "s1", type: "email", agent: "transport", to: "c_splicing_lead", subject: "Crew needed", message: "Please send a crew.", next: "s2" },
    { id: "s2", type: "wait", for: "reply", from: "s1", timeoutMinutes: 30, timeout: "s9", next: "s3" },
    { id: "s3", type: "wait", for: "time", minutes: 15, next: "s4" },
    { id: "s4", type: "partner", agent: "operations", partner: "gulf-fiberworks", message: "ETA?", capture: "Crew ETA", next: "s5" },
    { id: "s5", type: "wait", for: "condition", until: "{Crew ETA} is filled in", next: "s8" },
    { id: "s8", type: "end" },
    { id: "s9", type: "end", status: "needs_attention", summary: "No reply" },
  ]);
  const [reply, time, , condition] = [s.steps[1], s.steps[2], s.steps[3], s.steps[4]];
  assert.deepEqual({ for: reply.for, from: reply.from, timeoutMinutes: reply.timeoutMinutes, timeout: reply.timeout, capture: reply.capture, agent: reply.agent }, { for: "reply", from: "s1", timeoutMinutes: 30, timeout: "s9", capture: "Reply", agent: "operations" });
  assert.deepEqual({ minutes: time.minutes, timeoutMinutes: time.timeoutMinutes, timeout: time.timeout }, { minutes: 15, timeoutMinutes: null, timeout: "" });
  assert.equal(condition.timeoutMinutes, 60, "a condition waits an hour at most unless the step says otherwise");
  assert.deepEqual(capturedLabels(reply), ["Reply"]);
  assert.deepEqual(capturedLabels(time), []);

  assert.match(errorsOf([{ id: "s1", type: "wait", for: "time" }]).join(" "), /how many minutes to wait/);
  assert.match(errorsOf([{ id: "s1", type: "wait", for: "time", minutes: 20000 }]).join(" "), /1 minute to 7 days/);
  assert.match(errorsOf([{ id: "s1", type: "wait", for: "reply", from: "s9" }]).join(" "), /choose the step whose reply to wait for/);
  assert.match(errorsOf([{ id: "s1", type: "task", agent: "transport", title: "A", next: "s2" }, { id: "s2", type: "wait", for: "reply", from: "s1" }]).join(" "), /nobody replies to that step/);
  assert.match(errorsOf([{ id: "s1", type: "wait", for: "condition", until: "whenever it feels right" }]).join(" "), /write the condition as what was captured/);
  assert.match(errorsOf([{ id: "s1", type: "wait", for: "condition", until: "{Permit} is granted" }]).join(" "), /no step captures “Permit”/);
  assert.match(errorsOf([{ id: "s1", type: "email", agent: "transport", to: "c_splicing_lead", subject: "A", message: "B", next: "s2" }, { id: "s2", type: "wait", for: "reply", from: "s1", timeout: "s7" }]).join(" "), /the time-out goes to a step that no longer exists/);
});

test("conditions in plain words read as Condition steps' operators", () => {
  assert.deepEqual(parseUntil("{Crew ETA} is filled in"), { any: false, clauses: [{ field: "Crew ETA", operator: "not_empty", value: "" }] });
  assert.deepEqual(parseUntil("Permit status is granted"), { any: false, clauses: [{ field: "Permit status", operator: "equals", value: "granted" }] });
  assert.deepEqual(parseUntil("the Quote is more than 5000"), { any: false, clauses: [{ field: "Quote", operator: "greater", value: "5000" }] });
  assert.deepEqual(parseUntil("Ooredoo reply contains agreed or Vodafone reply contains agreed").clauses.map((c) => c.operator), ["contains", "contains"]);
  assert.equal(parseUntil("Ooredoo reply contains agreed or Vodafone reply contains agreed").any, true);
  assert.deepEqual(parseUntil("{Status} is not “closed” and {Crew ETA} is filled in").clauses, [
    { field: "Status", operator: "not_equals", value: "closed" },
    { field: "Crew ETA", operator: "not_empty", value: "" },
  ]);
  assert.equal(parseUntil("Reply does not mention refused").clauses[0].operator, "not_contains");
  assert.equal(parseUntil("soon"), null);
  assert.equal(parseUntil(""), null);
});

test("an SLA on any step: minutes, and a contact or an agent (a specialist by its reference too) who is told", () => {
  const s = process_([
    { id: "s1", type: "task", agent: "transport", title: "Dispatch", sla: { minutes: 20, escalateTo: "c_noc_manager", message: "The crew is late" }, next: "s2" },
    { id: "s2", type: "task", agent: "operations", title: "Check", sla: { minutes: 10, escalateTo: "finance" }, next: "s3" },
    { id: "s3", type: "task", agent: "operations", title: "Ask Ziad", sla: { minutes: 5, escalateTo: "ziad" }, next: "s4" },
    { id: "s4", type: "end", sla: { minutes: 5, escalateTo: "finance" } },
  ]);
  assert.deepEqual(s.steps[0].sla, { minutes: 20, escalateTo: "c_noc_manager", message: "The crew is late" });
  assert.deepEqual(s.steps[1].sla, { minutes: 10, escalateTo: "finance", message: "" });
  assert.equal(s.steps[2].sla.escalateTo, "x_ziad", "a specialist's reference becomes its agent here");
  assert.equal(s.steps[3].sla, undefined, "an end has no time limit");
  assert.equal(process_([{ id: "s1", type: "task", agent: "transport", title: "A", sla: { minutes: "", escalateTo: "" } }]).steps[0].sla, undefined, "an empty SLA is none");
  assert.match(errorsOf([{ id: "s1", type: "task", agent: "transport", title: "A", sla: { minutes: 0, escalateTo: "finance" } }]).join(" "), /time limit \(SLA\) must be from 1 minute to 7 days/);
  assert.match(errorsOf([{ id: "s1", type: "task", agent: "transport", title: "A", sla: { minutes: 10, escalateTo: "c_nobody" } }]).join(" "), /not in your contacts or AI agents/);
  assert.match(errorsOf([{ id: "s1", type: "task", agent: "transport", title: "A", sla: { minutes: 10 } }]).join(" "), /say who is told/);
});

test("sub-process: another process by name or id (found when it runs), its inputs and its outcome's label", () => {
  const s = process_([{ id: "s1", type: "subprocess", title: "Get the permit", scenario: "Permit check", inputs: { "{Cable}": "LUS-WB-02", Site: "{Crew ETA}", "": "x" }, next: "" }]);
  assert.deepEqual(s.steps[0], { id: "s1", type: "subprocess", agent: "operations", title: "Get the permit", scenario: "Permit check", inputs: { Cable: "LUS-WB-02", Site: "{Crew ETA}" }, capture: "Sub-process outcome", next: "", otherwise: "" });
  assert.deepEqual(capturedLabels(s.steps[0]), ["Sub-process outcome"]);
  assert.match(errorsOf([{ id: "s1", type: "subprocess" }]).join(" "), /choose the process to run/);
  assert.match(errorsOf([{ id: "s1", type: "subprocess", scenario: `Test ${scenarioNo + 1}` }]).join(" "), /cannot run itself/);
});

test("d365record: create or update an opportunity, work order, case, task, note or account, with {Capture} fields", () => {
  const s = process_([
    { id: "s1", type: "d365record", op: "create", table: "opportunity", fields: { name: "5G backhaul for {Client}", estimatedvalue: 450000, client: "Ooredoo" }, next: "s2" },
    { id: "s2", type: "d365record", op: "update", table: "case", fields: { statuscode: "Resolved" }, match: { field: "title", value: "Fibre cut {Opportunity}" }, capture: "Closed case", next: "s3" },
    { id: "s3", type: "d365record", op: "create", table: "note", fields: { subject: "Won", notetext: "Signed" }, regarding: { table: "opportunity", id: "{Opportunity}" } },
  ]);
  assert.deepEqual(s.steps[0], { id: "s1", type: "d365record", agent: "operations", title: "", op: "create", table: "opportunity", fields: { name: "5G backhaul for {Client}", estimatedvalue: "450000", client: "Ooredoo" }, capture: "Opportunity", next: "s2", otherwise: "" });
  assert.deepEqual(s.steps[1].match, { field: "title", value: "Fibre cut {Opportunity}" });
  assert.deepEqual(s.steps[2].regarding, { table: "opportunity", id: "{Opportunity}" });
  assert.deepEqual(capturedLabels(s.steps[0]), ["Opportunity", "Opportunity link"]);
  assert.deepEqual(capturedLabels(s.steps[1]), ["Closed case", "Closed case link"]);
  assert.match(errorsOf([{ id: "s1", type: "d365record", table: "lead", fields: { a: "b" } }]).join(" "), /choose what to write in Dynamics 365/);
  assert.match(errorsOf([{ id: "s1", type: "d365record", table: "task", fields: {} }]).join(" "), /at least one field/);
  assert.match(errorsOf([{ id: "s1", type: "d365record", table: "task", fields: { "due date": "x" } }]).join(" "), /“due date” is not a Dynamics 365 field name/);
  assert.match(errorsOf([{ id: "s1", type: "d365record", op: "update", table: "case", fields: { description: "x" } }]).join(" "), /say which record to update/);
});

test("existing processes are checked exactly as before: no new fields, the same labels", () => {
  for (const p of TELECOM.processes) {
    const steps = p.steps.map((st) => ({ ...st, ...(st.to && !CONTACTS[st.to] ? { to: "c_noc_manager" } : {}), ...(st.contact && !CONTACTS[st.contact] && st.contact !== "guest" ? { contact: "c_noc_manager" } : {}) }));
    let s;
    try {
      s = checkScenario({ ...p, steps }, "SC-ABCDEF").scenario;
    } catch (error) {
      if (error.errors) continue; // a process whose people or records this test does not install
      throw error;
    }
    for (const st of s.steps) {
      assert.ok(!("sla" in st) && !("branches" in st) && !("timeout" in st) && !("join" in st), `${p.name} ${st.id} keeps its own fields`);
      assert.ok(!["parallel", "wait", "subprocess", "d365record"].includes(st.type));
    }
  }
});

// ---------- execution ----------

test("parallel (all): branches run side by side with their own steps, the process carries on when both are done", async () => {
  const engine = new Engine();
  const s = process_([
    { id: "s1", type: "task", agent: "operations", title: "Assess the cut", next: "s2" },
    { id: "s2", type: "parallel", title: "Crew and client at once", branches: ["s10", "s20"], join: "all", next: "s3" },
    { id: "s10", type: "partner", agent: "transport", partner: "gulf-fiberworks", message: "Send a crew to LUS-WB-02", capture: "Crew", next: "s11" },
    { id: "s11", type: "task", agent: "transport", title: "Track the crew: {Crew}", next: "join" },
    { id: "s20", type: "email", agent: "concierge", to: "c_moi", subject: "Fibre cut", message: "We are on it.", next: "s21" },
    { id: "s21", type: "approval", agent: "finance", title: "Approve the emergency spend", amount: 12000, next: "join", otherwise: "s9" },
    { id: "s3", type: "email", agent: "concierge", to: "c_moi", subject: "Restored", message: "Crew: {Crew}", next: "s4" },
    { id: "s4", type: "end", status: "completed", summary: "Restored with {Crew}" },
    { id: "s9", type: "end", status: "needs_attention", summary: "Spend not approved" },
  ]);
  const id = await runMission(engine, s);
  const w = await until(() => (engine.get(id)?.status === "completed" ? engine.get(id) : null), "the mission to complete");
  assert.deepEqual(engine.errors, []);
  assert.equal(rowOf(w, "s2").status, "done");
  assert.match(rowOf(w, "s2").detail, /All 2 branches done/);
  for (const key of ["s10", "s11", "s20", "s21", "s3"]) assert.equal(rowOf(w, key).status, "done", key);
  assert.deepEqual(rowOf(w, "s10").branch, { of: "s2", n: 1 });
  assert.deepEqual(rowOf(w, "s21").branch, { of: "s2", n: 2 });
  assert.equal(rowOf(w, "s3").branch, undefined, "after the join the main flow carries on");
  assert.deepEqual(w.data.visits.find((v) => v.key === "s20").branch, { group: "s2", index: 1 });
  const order = w.data.log.map((e) => e.stepId ?? e.type);
  assert.ok(order.indexOf("s2") > order.indexOf("s11") && order.indexOf("s2") > order.indexOf("s21") && order.indexOf("s3") > order.indexOf("s2"), order.join(" "));
  assert.equal(w.data.parallel.s2.status, "joined");
  assert.deepEqual(w.data.parallel.s2.branches.map((b) => b.status), ["joined", "joined"]);
  assert.match(engine.sent.find((m) => m.subject === "Restored").text, /crew booked/, "the main flow reads what a branch captured");
  assert.ok(engine.asked.some((a) => a.op === "partner.request") && engine.asked.some((a) => a.op === "po.approve"), "the agents' permissions apply in branches");
  assert.match(w.statusText, /Restored with gulf-fiberworks: crew booked/);
});

test("parallel (any): the first branch done carries on; the other stops and its person's task is withdrawn", async () => {
  const engine = new Engine();
  const s = process_([
    { id: "s1", type: "parallel", branches: ["s10", "s20"], join: "any", next: "s2" },
    { id: "s10", type: "human", agent: "hr", to: "c_noc_manager", title: "Approve the standby engineer", next: "join" },
    { id: "s20", type: "partner", agent: "transport", partner: "gulf-fiberworks", message: "Any crew free?", capture: "Crew", next: "join" },
    { id: "s2", type: "end", status: "completed", summary: "Covered: {Crew}" },
  ]);
  const id = await runMission(engine, s);
  const settled = () => {
    const x = engine.get(id);
    const task = [...requests.values()].find((r) => r.missionId === id);
    return x?.status === "completed" && task?.status === "expired" && !(x.access?.pending ?? []).length && rowOf(x, "s10")?.status === "skipped" ? x : null;
  };
  const w = await until(settled, "the race to settle", 4000, () => ({ errors: engine.errors.map((e) => e.stack), w: engine.get(id) }));
  assert.deepEqual(engine.errors, []);
  assert.match(rowOf(w, "s1").detail, /Branch 2 finished first: carrying on \(1 other branch stopped\)/);
  assert.equal(rowOf(w, "s20").status, "done");
  assert.match(rowOf(w, "s10").detail, /Not needed/);
  const task = [...requests.values()].find((r) => r.missionId === id);
  assert.equal(task.status, "expired", "the person's task was withdrawn, not refused");
  assert.deepEqual(w.data.parallel.s1.branches.map((b) => b.status), ["stopped", "joined"]);
  assert.deepEqual(w.access?.blocked ?? [], []);
});

test("parallel: a branch that ends the process stops the other branches; a call in a branch carries its branch", async () => {
  const engine = new Engine();
  const s = process_([
    { id: "s1", type: "parallel", branches: ["s10", "s20"], next: "s2" },
    { id: "s10", type: "call", agent: "transport", contact: "c_splicing_lead", goal: "Get a crew", outcomes: [{ label: "Coming", next: "join" }], noAnswer: "" },
    { id: "s20", type: "approval", agent: "finance", title: "Spend", amount: 5000, next: "join", otherwise: "s9" },
    { id: "s2", type: "end" },
    { id: "s9", type: "end", status: "needs_attention", summary: "Spend declined" },
  ]);
  engine.verdict = (args) => ({ ok: args.op !== "po.approve" });
  const id = await runMission(engine, s);
  const w = await until(() => (engine.get(id)?.status === "needs_attention" && engine.get(id).data.parallel?.s1?.status === "stopped" && engine.get(id).calls[0]?.status === "cancelled" ? engine.get(id) : null), "the declined branch to end the process");
  const call = w.calls[0];
  assert.deepEqual(call.data.branch, { group: "s1", index: 0 });
  assert.equal(call.status, "cancelled", "the queued call of the other branch is dropped");
  assert.equal(rowOf(w, "s10").status, "skipped");
  assert.equal(w.statusText, "Spend declined");
  assert.equal(w.data.parallel.s1.status, "stopped");
});

test("wait for a reply: it times out on time and takes the time-out route; durable across a restart", async () => {
  const engine = new Engine();
  const s = process_([
    { id: "s1", type: "email", agent: "transport", to: "c_splicing_lead", subject: "Crew needed", message: "Please confirm a crew.", next: "s2" },
    { id: "s2", type: "wait", for: "reply", from: "s1", timeoutMinutes: 30, timeout: "s9", next: "s3" },
    { id: "s3", type: "end", summary: "Crew confirmed" },
    { id: "s9", type: "end", status: "needs_attention", summary: "No reply from the contractor" },
  ]);
  const id = await runMission(engine, s);
  let w = await until(() => (rowOf(engine.get(id), "s2")?.status === "waiting" ? engine.get(id) : null), "the wait");
  assert.equal(w.status, "working");
  assert.equal(w.data.waits.s2.status, "waiting");
  assert.match(rowOf(w, "s2").detail, /Waiting for Arjun Nair to answer/);
  assert.ok(flowForTests.armed().some((k) => k.endsWith("|wait|s2")));

  // A restart: the timers are gone, the wait is on the mission; recovering arms it again.
  flowForTests.clear();
  assert.equal(flowForTests.armed().length, 0);
  assert.equal(await custom.recover(engine, engine.get(id)), true);
  await until(() => flowForTests.armed().some((k) => k.endsWith("|wait|s2")), "the wait armed again");

  flowForTests.setNow(later(10));
  await flowForTests.lookAll();
  assert.equal(engine.get(id).data.waits.s2.status, "waiting", "not yet");
  flowForTests.setNow(later(31));
  await flowForTests.lookAll();
  w = await until(() => (engine.get(id).status === "needs_attention" ? engine.get(id) : null), "the time-out route");
  flowForTests.setNow(null);
  assert.equal(w.statusText, "No reply from the contractor");
  assert.match(rowOf(w, "s2").detail, /No reply within 30 min: took the time-out route/);
  assert.equal(rowOf(w, "s2").timedOut, true);
  assert.equal(logOf(w, "wait")[0].result, "timeout");
  assert.equal(w.data.waits.s2.outcome, "timeout");
});

test("after a restart, a mission waiting on a call has its waits and time limits armed again; a cut-off branch goes to a person", async () => {
  const engine = new Engine();
  const s = process_([
    { id: "s1", type: "parallel", branches: ["s10", "s20", "s30"], next: "s2" },
    { id: "s10", type: "call", agent: "transport", contact: "c_splicing_lead", goal: "Get a crew", outcomes: [{ label: "Coming", next: "join" }], noAnswer: "", sla: { minutes: 15, escalateTo: "c_noc_manager" } },
    { id: "s20", type: "wait", for: "time", minutes: 30, next: "join" },
    { id: "s30", type: "partner", agent: "transport", partner: "gulf-fiberworks", message: "HOLD: permit status?", capture: "Permit", next: "join" },
    { id: "s2", type: "end", summary: "All three done" },
  ]);
  const send = agentMesh.send;
  // The partner's agent is still working on its answer when the app stops.
  agentMesh.send = (args) => (args.text.startsWith("HOLD") ? new Promise(() => {}) : send(args));
  try {
    const id = await runMission(engine, s);
    await until(() => {
      const x = engine.get(id);
      return x && rowOf(x, "s10")?.status === "waiting" && x.data.waits?.s20?.status === "waiting" && rowOf(x, "s30")?.status === "running";
    }, "the three branches to be under way");
    // The app stops while the call waits to be placed: the engine hands back only working missions, and this one is not.
    flowForTests.clear();
    await engine.update(id, (x) => void Object.assign(x, { status: "waiting_call", statusText: "Next: a call" }));
    const restartedAt = new Date(Date.now() + 1000).toISOString();
    flowForTests.sweep(engine, { before: restartedAt });
    assert.ok(flowForTests.armed().includes(`${id}|sla|s10`) && flowForTests.armed().includes(`${id}|wait|s20`), flowForTests.armed().join(" "));
    let w = await until(() => (engine.get(id).status === "needs_attention" ? engine.get(id) : null), "the cut-off branch to go to a person");
    assert.equal(rowOf(w, "s30").status, "failed");
    assert.equal(rowOf(w, "s30").detail, "Interrupted by a restart");
    assert.deepEqual(w.data.parallel.s1.branches.map((b) => b.status), ["running", "running", "stalled"]);
    // Looked at again a minute later: nothing is picked up twice.
    const armed = flowForTests.armed().length;
    flowForTests.sweep(engine, { before: restartedAt });
    assert.equal(flowForTests.armed().length, armed);
    assert.equal(rowOf(engine.get(id), "s30").status, "failed");

    // The time limit still escalates, the wait still ends, and the call carries its branch to the join.
    flowForTests.setNow(later(16));
    await flowForTests.lookAll();
    assert.equal(engine.get(id).data.slas.s10.status, "escalated");
    assert.ok(engine.sent.some((m) => m.mission === id && m.subject?.startsWith("Time limit missed")));
    flowForTests.setNow(later(31));
    await flowForTests.lookAll();
    flowForTests.setNow(null);
    await until(() => engine.get(id).data.parallel.s1.branches[1].status === "joined", "the wait's branch to join");
    const call = engine.get(id).calls[0];
    assert.deepEqual(call.data.branch, { group: "s1", index: 0 });
    await custom.calls.step.after(engine, engine.get(id), { ...call, status: "completed", data: { ...call.data, result: { outcome: s.steps.find((x) => x.id === "s10").outcomes[0].key } } });
    w = await until(() => (engine.get(id).data.parallel.s1.branches[0].status === "joined" ? engine.get(id) : null), "the call's branch to join");
    assert.equal(w.status, "needs_attention");
    assert.match(w.statusText, /needs a person/);
    assert.equal(w.data.parallel.s1.status, "running", "the process waits for the branch a person has to look at");
  } finally {
    agentMesh.send = send;
    flowForTests.setNow(null);
  }
});

test("wait for a reply: a WhatsApp answer from the person carries on and is captured for the next steps", async () => {
  const engine = new Engine();
  const s = process_([
    { id: "s1", type: "whatsapp", agent: "transport", to: "c_splicing_lead", message: "Can you take the job?", next: "s2" },
    { id: "s2", type: "wait", for: "reply", from: "s1", timeoutMinutes: 45, capture: "Crew answer", next: "s3" },
    { id: "s3", type: "email", agent: "operations", to: "c_noc_manager", subject: "Crew", message: "Arjun says: {Crew answer}", next: "" },
  ]);
  const id = await runMission(engine, s);
  await until(() => rowOf(engine.get(id), "s2")?.status === "waiting", "the wait");
  const original = whatsapp.list;
  whatsapp.list = () => [{ direction: "in", phone: "+97455572202", text: "Yes, crew on the way, ETA 40 min", createdAt: new Date(Date.now() + 1000).toISOString() }];
  try {
    await flowForTests.lookAll();
  } finally {
    whatsapp.list = original;
  }
  const w = await until(() => (engine.get(id).status === "completed" ? engine.get(id) : null), "the flow to carry on");
  assert.match(rowOf(w, "s2").detail, /replied on WhatsApp: “Yes, crew on the way/);
  assert.equal(engine.sent.find((m) => m.subject === "Crew").text.includes("Arjun says: Yes, crew on the way, ETA 40 min"), true);
});

test("wait for some minutes, and for a condition another branch makes true", async () => {
  const engine = new Engine();
  const s = process_([
    { id: "s1", type: "wait", for: "time", minutes: 15, next: "s2" },
    { id: "s2", type: "parallel", branches: ["s10", "s20"], next: "s3" },
    { id: "s10", type: "wait", for: "condition", until: "{Crew} contains ETA", timeoutMinutes: 60, next: "join" },
    { id: "s20", type: "partner", agent: "transport", partner: "gulf-fiberworks", message: "ETA?", capture: "Crew", next: "join" },
    { id: "s3", type: "end", summary: "Both done" },
  ]);
  const id = await runMission(engine, s);
  await until(() => rowOf(engine.get(id), "s1")?.status === "waiting", "the timed wait");
  flowForTests.setNow(later(16));
  await flowForTests.lookAll();
  flowForTests.setNow(null);
  await until(() => engine.get(id).data.parallel?.s2, "the branches");
  await until(() => rowOf(engine.get(id), "s20")?.status === "done", "the partner's reply");
  await flowForTests.lookAll();
  const w = await until(() => (engine.get(id).status === "completed" ? engine.get(id) : null), "the condition to be met");
  assert.equal(rowOf(w, "s1").detail, "Waited 15 min");
  assert.match(rowOf(w, "s10").detail, /: yes$/);
  assert.equal(w.statusText, "Both done");
});

test("SLA: a step not done in time is escalated (email to a contact, or handed to an agent) and carries on", async () => {
  const engine = new Engine();
  const s = process_([
    { id: "s1", type: "human", agent: "transport", to: "c_splicing_lead", title: "Confirm the crew is on site", sla: { minutes: 15, escalateTo: "c_noc_manager", message: "{agent}: the crew is not confirmed yet" }, next: "s2" },
    { id: "s2", type: "human", agent: "finance", to: "c_noc_manager", title: "Sign the call-out", sla: { minutes: 10, escalateTo: "finance" }, next: "s3" },
    { id: "s3", type: "task", agent: "operations", title: "Close it", sla: { minutes: 30, escalateTo: "c_noc_manager" }, next: "" },
  ]);
  const id = await runMission(engine, s);
  await until(() => rowOf(engine.get(id), "s1")?.status === "waiting", "the person's task");
  assert.equal(engine.get(id).data.slas.s1.status, "open");
  flowForTests.setNow(later(16));
  await flowForTests.lookAll();
  let w = engine.get(id);
  assert.equal(w.data.slas.s1.status, "escalated");
  const mail = engine.sent.find((m) => m.subject?.startsWith("Time limit missed"));
  assert.equal(mail.to, "Mariam Al-Sulaiti");
  assert.match(mail.text, /the crew is not confirmed yet/);
  assert.equal(w.steps[w.steps.findIndex((r) => r.key === "s1") + 1].key, "s1-sla", "logged on the mission, right after its step");
  assert.equal(rowOf(w, "s1-sla").status, "done");
  assert.equal(logOf(w, "sla")[0].to, "Mariam Al-Sulaiti");
  assert.equal(w.data.escalations.length, 1);
  assert.equal(rowOf(w, "s1").status, "waiting", "the step carries on");

  // The person does it: the process goes on; the next step's limit goes to an agent.
  decide([...requests.values()].find((r) => r.missionId === id && r.status === "pending").id, true, "On site");
  await until(() => rowOf(engine.get(id), "s2")?.status === "waiting", "the second task");
  flowForTests.setNow(() => Date.now() + 26 * 60_000);
  await flowForTests.lookAll();
  w = engine.get(id);
  assert.equal(w.data.slas.s2.status, "escalated");
  assert.match(rowOf(w, "s2-sla").title, /takes it over/);
  assert.equal(rowOf(w, "s2-sla").actor, "finance");
  decide([...requests.values()].find((r) => r.missionId === id && r.status === "pending").id, true);
  w = await until(() => (engine.get(id).status === "completed" ? engine.get(id) : null), "the process to finish");
  await flowForTests.lookAll();
  flowForTests.setNow(null);
  assert.equal(engine.get(id).data.slas.s3.status, "met", "done in time: nobody is told");
  assert.equal(engine.get(id).data.escalations.length, 2);
});

test("sub-process: a saved process runs as a linked child mission; the parent waits, then captures its outcome", async () => {
  const engine = new Engine();
  const child = process_([
    { id: "s1", type: "task", agent: "x_basel", title: "Check the permit for {Cable}", next: "s2" },
    { id: "s2", type: "partner", agent: "x_basel", partner: "ashghal-permits", message: "Permit for {Cable}?", capture: "Permit reply", next: "s3" },
    { id: "s3", type: "end", status: "completed", summary: "Permit granted" },
  ], { name: "Permit check" });
  saved.set(child.id, child);
  const parent = process_([
    { id: "s1", type: "subprocess", title: "Get the permit", scenario: "permit check", inputs: { Cable: "LUS-WB-02" }, capture: "Permit outcome", next: "s2", otherwise: "s9" },
    { id: "s2", type: "email", agent: "operations", to: "c_noc_manager", subject: "Permit", message: "{Permit outcome} · {Permit reply}", next: "s3" },
    { id: "s3", type: "end", summary: "Permit in hand" },
    { id: "s9", type: "end", status: "needs_attention", summary: "No permit" },
  ]);
  const id = await runMission(engine, parent);
  const w = await until(() => (engine.get(id)?.status === "completed" ? engine.get(id) : null), "the parent to complete");
  assert.deepEqual(engine.errors, []);
  const kid = engine.list().find((x) => x.data.parent?.id === id);
  assert.ok(kid, "a child mission was started");
  assert.equal(kid.status, "completed");
  assert.deepEqual({ id: kid.data.parent.id, visit: kid.data.parent.visit, depth: kid.data.parent.depth }, { id, visit: "s1", depth: 1 });
  assert.deepEqual(w.data.children.map((c) => c.id), [kid.id]);
  assert.equal(kid.data.log[0].type, "handoff");
  assert.deepEqual(kid.data.log[0].answers, { Cable: "LUS-WB-02" });
  assert.match(a2a.find((x) => x.partner === "ashghal-permits").text, /Permit for LUS-WB-02/, "the child reads its inputs");
  assert.equal(rowOf(w, "s1").status, "done");
  assert.match(rowOf(w, "s1").detail, /“Permit check” completed/);
  const entry = logOf(w, "subprocess")[0];
  assert.equal(entry.child, kid.id);
  assert.equal(entry.answers["Permit outcome"], "Permit granted");
  assert.match(engine.sent.find((m) => m.subject === "Permit").text, /^Permit granted · ashghal-permits: crew booked/);
  assert.ok(engine.asked.some((a) => a.op === "handoff.start" && a.id === id), "starting it is the agent's “hand work to colleagues” permission");
});

test("sub-process: one that ends needing a person, or is not saved, takes “If it does not complete”", async () => {
  const engine = new Engine();
  const failing = process_([{ id: "s1", type: "end", status: "needs_attention", summary: "Permit refused" }], { name: "Refused permit" });
  saved.set(failing.id, failing);
  const parent = process_([
    { id: "s1", type: "subprocess", scenario: failing.id, next: "s2", otherwise: "s3" },
    { id: "s2", type: "subprocess", scenario: "No such process", next: "s4", otherwise: "s5" },
    { id: "s3", type: "task", agent: "operations", title: "Ask the NOC manager", next: "s2" },
    { id: "s4", type: "end", summary: "Wrong route" },
    { id: "s5", type: "end", status: "needs_attention", summary: "Handled by a person" },
  ]);
  const id = await runMission(engine, parent);
  const w = await until(() => (engine.get(id)?.status === "needs_attention" ? engine.get(id) : null), "the parent to end");
  assert.equal(w.statusText, "Handled by a person");
  assert.equal(rowOf(w, "s1").status, "failed");
  assert.match(rowOf(w, "s1").detail, /ended needing a person/);
  assert.equal(rowOf(w, "s3").status, "done");
  assert.match(rowOf(w, "s2").detail, /not a saved process/);
});

test("d365record: writes through the records module with the work's values, keeps the reference, gates big ones", async () => {
  const engine = new Engine();
  writes.length = 0;
  const s = process_([
    { id: "s1", type: "partner", agent: "frontoffice", partner: "gulf-fiberworks", message: "Quote 12 tower links", capture: "Client", next: "s2" },
    { id: "s2", type: "d365record", agent: "x_lina", op: "create", table: "opportunity", fields: { name: "5G backhaul · {Client}", estimatedvalue: "QAR 120,000", client: "Ooredoo" }, next: "s3" },
    { id: "s3", type: "d365record", op: "create", table: "note", fields: { subject: "Opportunity {Opportunity}", notetext: "Link {Opportunity link}" }, regarding: { table: "opportunity", id: "{Opportunity}" }, capture: "Note", next: "s4" },
    { id: "s4", type: "d365record", op: "update", table: "case", fields: { statuscode: "Resolved" }, match: { field: "id", value: "SR-26-000111" }, next: "s5" },
    { id: "s5", type: "email", agent: "operations", to: "c_noc_manager", subject: "Booked", message: "Opportunity {Opportunity}", next: "" },
  ]);
  const id = await runMission(engine, s);
  const w = await until(() => (engine.get(id)?.status === "completed" ? engine.get(id) : null), "the writes");
  assert.equal(writes.length, 3);
  assert.deepEqual({ op: writes[0].op, table: writes[0].table, name: writes[0].fields.name, value: writes[0].fields.estimatedvalue }, { op: "create", table: "opportunity", name: "5G backhaul · gulf-fiberworks: crew booked, ETA 40 minutes, permit PRM-7781", value: "QAR 120,000" });
  assert.match(writes[0].by, /\(AI agent\) · Test/);
  assert.deepEqual(writes[1].regarding, { table: "opportunity", id: "OP-26-123456" });
  assert.equal(writes[1].fields.subject, "Opportunity OP-26-123456");
  assert.deepEqual({ op: writes[2].op, id: writes[2].id, match: writes[2].match }, { op: "update", id: "SR-26-000111", match: undefined }, "an update by the record's own reference");
  assert.equal(rowOf(w, "s2").d365Id, "OP-26-123456");
  assert.equal(rowOf(w, "s2").d365Url, "https://crm.example.invalid/opportunity");
  assert.equal(logOf(w, "d365record")[0].answers.Opportunity, "OP-26-123456");
  assert.match(engine.sent.find((m) => m.subject === "Booked").text, /OP-26-123456/);
  assert.ok(engine.asked.filter((a) => a.op === "crm.write").every((a) => a.signOff === false), "small writes follow the agent's own permission");
});

test("d365record: a large opportunity needs a person; declined → not written; Dynamics 365 away → waits to sync", async () => {
  const engine = new Engine();
  writes.length = 0;
  engine.verdict = (args) => ({ ok: !(args.op === "crm.write" && args.signOff) });
  const s = process_([
    { id: "s1", type: "d365record", op: "create", table: "opportunity", fields: { name: "National 5G backhaul", estimatedvalue: "QAR 900,000", client: "Ooredoo" }, next: "s3", otherwise: "s2" },
    { id: "s2", type: "d365record", op: "create", table: "case", fields: { title: "Follow up the big deal" }, next: "s3" },
    { id: "s3", type: "end" },
  ]);
  nextWrite = (call) => ({ ok: true, id: "SR-26-777777", table: call.table, pending: true, local: false, link: null, summary: "Case SR-26-777777 waits to sync" });
  const id = await runMission(engine, s);
  const w = await until(() => (engine.get(id)?.status === "completed" ? engine.get(id) : null), "the process");
  const gate = engine.asked.find((a) => a.op === "crm.write" && a.signOff);
  assert.equal(gate.amount, 900000, "the amount goes to the approval and the guardrails");
  assert.equal(writes.length, 1, "the declined opportunity was not written");
  assert.equal(writes[0].table, "case");
  assert.equal(logOf(w, "d365record")[0].result, "blocked");
  assert.equal(logOf(w, "d365record")[1].result, "queued");
  assert.match(rowOf(w, "s2").detail, /waiting to sync: Dynamics 365 is reconnecting/);
  assert.equal(rowOf(w, "s2").sync, "waiting");
});

test("an approval is asked in words that follow “asks to”: a leading verb in lower case, any other title by name", () => {
  assert.equal(askToApprove("Approve the upgrade of KH-SIM-01: the CTO's sign-off"), "approve the upgrade of KH-SIM-01: the CTO's sign-off");
  assert.equal(askToApprove("Upgrade WB-MS-01 to 288 fibres"), "upgrade WB-MS-01 to 288 fibres");
  assert.equal(askToApprove("Allocate 4 spare fibres to Vodafone"), "allocate 4 spare fibres to Vodafone");
  assert.equal(askToApprove("Sign off the build"), "sign off the build");
  assert.equal(askToApprove("Authorize the call-out"), "authorize the call-out");
  assert.equal(askToApprove("approve the spend"), "approve the spend");
  assert.equal(askToApprove("Upgrade of WB-MS-01"), "approve “Upgrade of WB-MS-01”");
  assert.equal(askToApprove("Emergency excavation and splicing"), "approve “Emergency excavation and splicing”");
  assert.equal(askToApprove("Sign-off for the build"), "approve “Sign-off for the build”");
  assert.equal(askToApprove("Order-to-cash review"), "approve “Order-to-cash review”");
  assert.equal(askToApprove("Release: phase 2"), "approve “Release: phase 2”");
  assert.equal(askToApprove(""), "approve it");
});

test("approval wording through the engine's own gate: the mission, its step and the Teams request read “Amira asks to approve …”", async () => {
  const engine = new Engine();
  // The engine's own approval gate (server/workflows.js), on this in-memory engine.
  engine.permitted = Object.getPrototypeOf(workflows).permitted;
  engine.blocked = Object.getPrototypeOf(workflows).blocked;
  const amira = AGENTS.finance.name;
  const s = process_([
    { id: "s1", type: "approval", agent: "finance", title: "Approve the upgrade of KH-SIM-01: the CTO's sign-off", amount: 90000, next: "s2", otherwise: "s3" },
    { id: "s2", type: "approval", agent: "finance", title: "Emergency excavation and splicing", amount: 12000, next: "s4", otherwise: "s3" },
    { id: "s3", type: "end", status: "needs_attention", summary: "Not approved" },
    { id: "s4", type: "end", status: "completed", summary: "Approved" },
  ]);
  const id = await runMission(engine, s);
  const open = (n) => until(() => (engine.get(id)?.status === "awaiting_approval" && engine.get(id).access.pending.length === 1 && requests.get(engine.get(id).access.pending[0].id)?.status === "pending" && engine.get(id).steps.length === n ? engine.get(id) : null), `approval ${n}`);
  let w = await open(1);
  assert.equal(w.statusText, `Waiting for a person: ${amira} asks to approve the upgrade of KH-SIM-01: the CTO's sign-off`);
  assert.equal(rowOf(w, "s1").detail, `Waiting for a person's approval: ${amira} asks to approve the upgrade of KH-SIM-01: the CTO's sign-off (QAR 90,000)`);
  assert.equal(rowOf(w, "s1").title, "Approval: Approve the upgrade of KH-SIM-01: the CTO's sign-off (QAR 90,000)", "the title is not changed");
  assert.equal(requests.get(w.access.pending[0].id).what, "approve the upgrade of KH-SIM-01: the CTO's sign-off", "Teams' card reads “Asks to approve the upgrade…”");
  await sleep(10);
  decide(w.access.pending[0].id, true);
  w = await open(2);
  assert.equal(w.statusText, `Waiting for a person: ${amira} asks to approve “Emergency excavation and splicing”`);
  await sleep(10);
  decide(w.access.pending[0].id, false);
  w = await until(() => (engine.get(id)?.status === "needs_attention" ? engine.get(id) : null), "the declined approval");
  assert.equal(rowOf(w, "s1").status, "done");
  assert.equal(rowOf(w, "s2").detail, `Blocked by policy: ${amira} may not approve “Emergency excavation and splicing” (a person declined it)`);
  assert.equal(w.statusText, "Not approved");
});

test("a person's task marked done the moment it shows as waiting is heard: the engine listens before it shows it", async () => {
  const engine = new Engine();
  const s = process_([
    { id: "s1", type: "human", agent: "transport", to: "c_splicing_lead", title: "Confirm the crew is on site", capture: "Crew note", next: "s2" },
    { id: "s2", type: "end", status: "completed", summary: "Crew on site: {Crew note}" },
  ]);
  // Someone acting as soon as the mission shows the task: on the engine's own event, at once.
  const refused = [];
  engine.on("workflow", (x) => {
    const p = x.access?.pending?.find((e) => e.task && requests.get(e.id)?.status === "pending");
    if (!p) return;
    try {
      decideAsTheApp(p.id, true, "On site now");
    } catch (error) {
      refused.push(error.message);
    }
  });
  const id = await runMission(engine, s);
  await until(() => refused.length || engine.get(id)?.status === "completed", "the answer to be taken");
  assert.deepEqual(refused, [], "accepted, not “no longer waiting”");
  const w = engine.get(id);
  assert.match(rowOf(w, "s1").detail, /^Done · confirmed by Mariam Al-Sulaiti: “On site now”/);
  assert.equal(w.statusText, "Crew on site: On site now");
  assert.deepEqual(w.access.pending, []);
});

test("an approval decided the moment it shows as waiting is heard", async () => {
  const engine = new Engine();
  engine.permitted = Object.getPrototypeOf(workflows).permitted;
  engine.blocked = Object.getPrototypeOf(workflows).blocked;
  const s = process_([
    { id: "s1", type: "approval", agent: "finance", title: "Approve the emergency spend", amount: 48000, next: "s2", otherwise: "s3" },
    { id: "s2", type: "end", status: "completed", summary: "Approved" },
    { id: "s3", type: "end", status: "needs_attention", summary: "Not approved" },
  ]);
  const refused = [];
  engine.on("workflow", (x) => {
    const p = x.access?.pending?.find((e) => requests.get(e.id)?.status === "pending");
    if (!p) return;
    try {
      decideAsTheApp(p.id, true);
    } catch (error) {
      refused.push(error.message);
    }
  });
  const id = await runMission(engine, s);
  await until(() => refused.length || engine.get(id)?.status === "completed", "the decision to be taken");
  assert.deepEqual(refused, [], "accepted, not “no longer waiting”");
  assert.equal(engine.get(id).statusText, "Approved");
});

// ---------- the safe test run ----------

test("test run: a multi-agent process walked as a simulation, with its timeline, cast and what would be sent or written", async () => {
  const child = process_([
    { id: "s1", type: "partner", agent: "x_basel", partner: "ashghal-permits", message: "Permit for {Cable}?", capture: "Permit reply", next: "s2" },
    { id: "s2", type: "end", status: "completed", summary: "Permit granted" },
  ], { name: "Permit check (test run)" });
  saved.set(child.id, child);
  const before = { a2a: a2a.length, writes: writes.length, reached: reached.length, requests: requests.size };
  const draft = {
    name: "Fibre cut: crew, permit and the client at once",
    leadAgent: "operations",
    trigger: { type: "manual" },
    subject: { type: "none" },
    steps: [
      { id: "s1", type: "task", agent: "operations", title: "Assess the cut", next: "s2" },
      { id: "s2", type: "parallel", title: "Crew, permit and client", branches: ["s10", "s20", "s30"], join: "all", next: "s3" },
      { id: "s10", type: "partner", agent: "transport", partner: "gulf-fiberworks", message: "Send a crew", capture: "Crew ETA", next: "s11" },
      { id: "s11", type: "human", agent: "transport", to: "c_duty_engineer", title: "Meet the crew on site", sla: { minutes: 15, escalateTo: "c_noc_manager" }, next: "join" },
      { id: "s20", type: "subprocess", scenario: "Permit check (test run)", inputs: { Cable: "LUS-WB-02" }, capture: "Permit", next: "join" },
      { id: "s30", type: "email", agent: "concierge", to: "c_moi", subject: "Fibre cut", message: "Crew ETA {Crew ETA}", next: "s31" },
      { id: "s31", type: "wait", for: "reply", from: "s30", timeoutMinutes: 60, timeout: "join", next: "join" },
      { id: "s3", type: "d365record", agent: "x_lina", op: "create", table: "opportunity", fields: { name: "Diverse route for MoI", estimatedvalue: "QAR 80,000", client: "MoI" }, next: "s4" },
      { id: "s4", type: "sms", agent: "concierge", to: "c_regulatory", message: "Report {Unknown thing}", next: "s5" },
      { id: "s5", type: "end", status: "completed", summary: "Restored · {Permit}" },
      { id: "s6", type: "task", agent: "operations", title: "Never reached", next: "s5" },
    ],
  };
  const r = await testRun({ scenario: draft });
  assert.equal(r.ok, true);
  assert.equal(r.simulated, true);
  assert.equal(r.ai, false, "no AI in tests: the rules simulate");
  assert.deepEqual({ before }, { before: { a2a: a2a.length, writes: writes.length, reached: reached.length, requests: requests.size } }, "nothing was sent, asked or written");
  const at = r.steps.map((x) => x.at);
  assert.deepEqual(at, [...at].sort((a, b) => a - b), "the timeline is in time order");
  const step = (id, type = null) => r.steps.find((x) => x.id === id && (!type || x.type === type));
  assert.equal(step("s10").actor.kind, "agent");
  assert.equal(step("s10").with[0].kind, "partner");
  assert.equal(step("s10").branch, "Branch 1 of step 2");
  assert.equal(step("s11").actor.kind, "person");
  assert.equal(step("s11").actor.name, "Khalid Al-Marri");
  assert.equal(step("s30").sends[0].channel, "email");
  assert.equal(step("s30").with[0].kind, "customer");
  assert.equal(step("s30").sends[0].text, "Crew ETA (not recorded)", "the client's email goes out before the crew's ETA comes back in the other branch");
  assert.match(step("s30").note, /captured by step 3 only later/);
  const escalation = step("s11", "sla");
  assert.ok(escalation, "the 30-minute task misses its 15-minute limit");
  assert.equal(escalation.sends[0].to, "Mariam Al-Sulaiti");
  assert.equal(escalation.at, step("s11").at + 15);
  assert.equal(step("s20").sub.name, "Permit check (test run)");
  assert.match(step("s20").outcome, /completes/);
  assert.match(step("s31").outcome, /reply after about 25 min/);
  assert.equal(step("s2").outcome.startsWith("All 3 branches done"), true);
  assert.equal(step("s3").writes[0].system, "Dynamics 365");
  assert.equal(step("s3").writes[0].table, "opportunity");
  assert.ok(step("s3").writes[0].summary, "Dynamics 365's own preview of the write");
  assert.match(step("s5").outcome, /Restored · Permit granted/);
  assert.equal(r.end.status, "completed");
  assert.ok(r.minutes >= 30, "the person's task sets the pace");
  const messages = r.problems.map((p) => p.message).join("\n");
  assert.match(messages, /Step 11 is never reached/);
  assert.match(messages, /“\{Unknown thing\}”, which no step captures/);
  assert.match(messages, /Hessa Al-Kubaisi has no mobile number/);
  assert.ok(r.problems.every((p) => ["error", "warn", "info"].includes(p.severity)));
  assert.deepEqual(Object.keys(r.summary).filter((k) => ["steps", "messages", "writes", "people", "partners", "customers"].includes(k)).sort(), ["customers", "messages", "partners", "people", "steps", "writes"]);
  assert.ok(r.summary.partners >= 2 && r.summary.customers >= 1 && r.summary.people >= 2 && r.summary.escalations === 1);
  assert.ok(r.cast.partners.some((p) => p.name.includes("Gulf FiberWorks") || p.org?.includes("Gulf FiberWorks")));
});

test("test run: the first branch wins a race; a dead end, a missing time-out and an invalid draft are reported", async () => {
  const r = await testRun({
    scenario: {
      name: "Race",
      leadAgent: "operations",
      steps: [
        { id: "s1", type: "parallel", branches: ["s10", "s20"], join: "any", next: "s2" },
        { id: "s10", type: "task", agent: "transport", title: "Quick", next: "join" },
        { id: "s20", type: "human", agent: "transport", to: "c_duty_engineer", title: "Slow", dueMinutes: 90, next: "s21" },
        { id: "s21", type: "task", agent: "transport", title: "After the slow one", next: "join" },
        { id: "s2", type: "wait", for: "condition", until: "{Never} is filled in", next: "s3" },
        { id: "s3", type: "task", agent: "operations", title: "Dead end" },
      ],
      knownLabels: ["Never"],
    },
  });
  assert.equal(r.ok, true);
  assert.match(r.steps.find((x) => x.id === "s1").outcome, /Branch 1 finishes first/);
  assert.equal(r.steps.find((x) => x.id === "s21").stopped, true);
  assert.match(r.steps.find((x) => x.id === "s2").outcome, /No change in 60 min/);
  const messages = r.problems.map((p) => p.message).join("\n");
  assert.match(messages, /Step 6 is a dead end/);
  assert.match(messages, /give it a time-out route/);
  assert.match(messages, /Step 3: if Khalid Al-Marri can't do it the process ends as completed/);

  const bad = await testRun({ scenario: { name: "", leadAgent: "operations", steps: [{ id: "s1", type: "wait", for: "time" }] } });
  assert.equal(bad.ok, false);
  assert.ok(bad.problems.length >= 2 && bad.problems.every((p) => p.severity === "error"));
  assert.equal(bad.problems.find((p) => /minutes to wait/.test(p.message)).step, "s1");
  await assert.rejects(testRun({}), /Open a process to test-run/);
  await assert.rejects(testRun({ scenarioId: "SC-FFFFFF" }), /not saved/);
});

// ---------- analytics ----------

test("analytics: runs, completion, time, slowest steps, people's waiting, hours and QAR returned, and the 30-day trend", () => {
  const scenario = process_([
    { id: "s1", type: "call", agent: "transport", contact: "c_splicing_lead", goal: "Crew", outcomes: [{ label: "Coming", next: "s2" }] },
    { id: "s2", type: "approval", agent: "finance", title: "Spend", amount: 1000, next: "s3" },
    { id: "s3", type: "email", agent: "concierge", to: "c_moi", subject: "Done", message: "Done", next: "s4" },
    { id: "s4", type: "end" },
  ], { name: "Crew dispatch" });
  saved.set(scenario.id, scenario);
  const now = Date.parse("2026-11-23T12:00:00Z");
  const iso = (minutesAgo) => new Date(now - minutesAgo * 60_000).toISOString();
  const mission = (n, { daysAgo = 0, status = "completed", minutes = [10, 40, 1] } = {}) => {
    const start = daysAgo * 1440 + 120;
    const at = [start - 0, start - minutes[0], start - minutes[0] - minutes[1], start - minutes[0] - minutes[1] - minutes[2]];
    const done = status === "completed" || status === "needs_attention";
    return {
      id: `WF-A${n}`,
      type: "custom",
      lead: "operations",
      status,
      statusText: status === "completed" ? "Crew dispatched" : "Waiting",
      createdAt: iso(start),
      updatedAt: iso(at[3]),
      data: {
        scenarioId: scenario.id,
        scenario,
        visits: [{ key: "s1", stepId: "s1", at: iso(at[0]) }, { key: "s2", stepId: "s2", at: iso(at[1]) }, { key: "s3", stepId: "s3", at: iso(at[2]) }],
        log: done ? [{ type: "end", result: status, at: iso(at[3]) }] : [],
        escalations: n === 1 ? [{ key: "s2" }] : [],
      },
      steps: [
        { key: "s1", status: "done", title: "Karim calls Arjun", at: iso(at[1]) },
        { key: "s2", status: "done", title: "Approval: Spend", at: iso(at[2]) },
        { key: "s3", status: done ? "done" : "running", title: "Email MoI: Done", at: done ? iso(at[3]) : null },
      ],
    };
  };
  const missions = [mission(1), mission(2, { daysAgo: 1, minutes: [20, 60, 2] }), mission(3, { daysAgo: 3, status: "needs_attention" }), mission(4, { status: "working" }), { id: "WF-OLD", type: "custom", status: "completed", createdAt: iso(40 * 1440), updatedAt: iso(40 * 1440), data: { scenarioId: scenario.id, scenario, visits: [], log: [] }, steps: [] }, { id: "WF-HOTEL", type: "maintenance", status: "completed", createdAt: iso(10), updatedAt: iso(5), data: {}, steps: [] }];
  const all = processAnalytics({ missions, now });
  const row = all.processes.find((p) => p.id === scenario.id);
  assert.deepEqual({ runs: row.runs, completed: row.completed, needsAttention: row.needsAttention, failed: row.failed, running: row.running, completionPct: row.completionPct }, { runs: 4, completed: 2, needsAttention: 1, failed: 1, running: 1, completionPct: 67 });
  assert.equal(row.name, "Crew dispatch");
  assert.equal(row.kind, "process");
  assert.equal(row.leadAgent.key, "operations");
  assert.equal(row.avgMinutes, round1((51 + 82 + 51) / 3));
  assert.equal(row.hoursReturned, 1, "each completed run: the ledger's 30 minutes (call 8 + email 6 by step is less)");
  assert.equal(row.valueQar, 90);
  assert.equal(row.escalations, 1);
  assert.equal(all.totals.runs, 4, "only designed processes within 30 days");
  assert.ok(all.processes.every((p) => typeof p.runs === "number" && "valueQar" in p && "lastRunAt" in p));

  const d = processDetail(scenario.id, { missions, now });
  assert.equal(d.slowest[0].stepId, "s2", "the approval waits longest");
  assert.equal(d.slowest[0].avgMinutes, round1((40 + 60 + 40 + 40) / 4));
  assert.deepEqual(d.slowest.map((x) => x.stepId), ["s2", "s1", "s3"]);
  assert.equal(d.waiting.peopleMinutes, round1((40 + 60 + 40 + 40) / 4));
  assert.equal(d.trend.length, 30);
  assert.equal(d.trend.at(-1).day, "2026-11-23");
  assert.equal(d.trend.at(-1).runs, 2);
  assert.equal(d.trend.at(-2).completed, 1);
  assert.equal(d.trend.at(-4).needsAttention, 1);
  assert.equal(d.recent.length, 4);
  assert.deepEqual(Object.keys(d.recent[0]).sort(), ["minutes", "practice", "runId", "startedAt", "status", "statusText", "valueQar"]);
  assert.match(d.basis, /QAR 90 an hour/);
  assert.equal(processDetail("SC-FFFFFF", { missions, now }), null);
  saved.delete(scenario.id);
});
const round1 = (n) => Math.round(n * 10) / 10;

// ---------- routes ----------

test("routes: the test run and the analytics answer JSON; unknown processes are 404 with a plain reason", async () => {
  const app = express();
  app.use(express.json());
  app.use(designerV6Routes);
  const server = app.listen(0);
  await new Promise((resolve) => server.once("listening", resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const post = (body) => fetch(`${base}/api/designer/testrun`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const ok = await post({ scenario: { name: "Quick", leadAgent: "operations", steps: [{ id: "s1", type: "task", agent: "operations", title: "Do it", next: "s2" }, { id: "s2", type: "end" }] } });
    assert.equal(ok.status, 200);
    const run = await ok.json();
    assert.equal(run.ok, true);
    assert.equal(run.steps.length, 2);
    const missing = await post({});
    assert.equal(missing.status, 400);
    assert.deepEqual(await missing.json(), { error: "Open a process to test-run" });
    assert.equal((await post({ scenarioId: "SC-FFFFFF" })).status, 404);
    const list = await fetch(`${base}/api/designer/analytics`);
    assert.equal(list.status, 200);
    const body = await list.json();
    assert.ok(Array.isArray(body.processes) && body.totals && body.days === 30);
    const none = await fetch(`${base}/api/designer/analytics/SC-FFFFFF`);
    assert.equal(none.status, 404);
    assert.match((await none.json()).error, /No figures/);
  } finally {
    server.close();
  }
});
