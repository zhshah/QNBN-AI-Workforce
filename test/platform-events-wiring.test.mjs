// The platform's events from its modules (server/platform-events-wiring.js): each type is defined with its fields and a
// sample; missions, approvals, messages, calls, Human in the loop, monitoring, guardrails, goals, Foresight, the Decision
// Room, orders, the network, signals, knowledge, the Designer, Access management, Teams and the platform's actions publish
// once for each moment (what a module held before the wiring is never published again), tied to their mission by its
// correlation ID. The modules are stand-ins with their emitters' shapes, except AI agent access, the guardrails and the
// action log, which are the real ones. Nothing reaches Azure; every file is temporary.
import { test } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

for (const [key, value] of Object.entries({ ACS_ENDPOINT: "https://acs.example.invalid", VOICELIVE_ENDPOINT: "https://ai.example.invalid", EMBEDDING_ENDPOINT: "https://ai.example.invalid", SEARCH_ENDPOINT: "https://search.example.invalid", CHAT_DEPLOYMENT: "" })) process.env[key] = value;
const tmp = (name) => path.join(os.tmpdir(), `events-wiring-${process.pid}-${name}.json`);
const FILES = { PLATFORM_EVENTS_FILE: tmp("events"), PLATFORM_ACTIONS_FILE: tmp("actions"), AGENT_ACCESS_FILE: tmp("agent-access"), ACCESS_FILE: tmp("access"), SETTINGS_FILE: tmp("settings"), GUARDRAILS_FILE: tmp("guardrails") };
Object.assign(process.env, FILES);
process.on("exit", () => {
  for (const f of Object.values(FILES)) fs.rmSync(f, { force: true });
});

const { platformEvents } = await import("../server/platform-events.js");
const { EVENT_TYPES, defineEventTypes, wirePlatformEvents } = await import("../server/platform-events-wiring.js");
const { actionLog, actionsReady, defineAction, resetActionsForTests, runAction } = await import("../server/platform-actions.js");
const { agentAccess } = await import("../server/agent-access.js");
const { guardrails } = await import("../server/guardrails.js");
await actionsReady;

const AGENTS = { operations: { name: "Yousef" }, finance: { name: "Amira" }, transport: { name: "Karim" }, concierge: { name: "Layla" }, frontoffice: { name: "Reem" } };
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
/** A module's stand-in: an emitter with what the wiring reads. */
const stub = (extra = {}) => Object.assign(new EventEmitter(), extra);
const of = (type) => platformEvents.recent({ types: [type] }).toReversed();
const types = () => platformEvents.recent({ limit: 1000 }).toReversed().map((e) => e.type);

async function wired(modules, options = {}) {
  platformEvents.resetForTests();
  return wirePlatformEvents({ modules: { AGENTS, ...modules }, load: false, started: false, pollPredictionsMs: 0, accessDelayMs: 5, ...options });
}

test("the catalog: every type once, with its fields and a sample that fills them", () => {
  defineEventTypes();
  assert.equal(new Set(EVENT_TYPES.map((t) => t.type)).size, EVENT_TYPES.length);
  const catalog = new Map(platformEvents.catalog().map((t) => [t.type, t]));
  for (const def of EVENT_TYPES) {
    const t = catalog.get(def.type);
    assert.ok(t, def.type);
    assert.ok(t.title && t.description && t.module, `${def.type} is described`);
    const keys = t.fields.map((x) => x.key);
    assert.deepEqual(Object.keys(def.sample).sort(), [...keys].sort(), `${def.type}: the sample has exactly its fields`);
    for (const field of t.fields) {
      const value = def.sample[field.key];
      if (value === null) continue;
      const expected = { number: "number", boolean: "boolean", list: "object" }[field.type] ?? "string";
      assert.equal(typeof value, expected, `${def.type}.${field.key} is ${field.type}`);
    }
  }
  for (const wanted of ["mission.started", "mission.waiting", "mission.completed", "mission.failed", "mission.cancelled", "approval.requested", "approval.decided", "email.received", "sms.received", "whatsapp.received", "message.failed", "call.started", "call.ended", "humanloop.case-opened", "humanloop.case-taken", "humanloop.case-resolved", "monitoring.incident-opened", "monitoring.incident-resolved", "guardrail.triggered", "goal.at-risk", "prediction.raised", "decision.made", "order.received", "order.updated", "alarm.raised", "incident.opened", "incident.updated", "incident.resolved", "signal.received", "knowledge.source-indexed", "process.saved", "access.changed", "teams.message", "action.completed", "action.failed", "platform.started", "webhook.test"]) assert.ok(catalog.has(wanted), wanted);
});

test("missions: started once, waiting each time, ended once; the mission is the correlation ID", async () => {
  const mission = (id, status, extra = {}) => ({ id, type: "custom", label: "Designed scenario", title: `Fibre cut · Ooredoo Qatar`, lead: "operations", status, statusText: `${status} text`, trigger: "alarm", guestName: "Ooredoo Qatar", data: { scenarioId: "SC-7C21D0", scenario: { name: "Fibre cut: restore the trunk" } }, ...extra });
  const workflows = stub({ list: () => [mission("WF-OLD001", "completed"), mission("WF-OLD002", "needs_attention")] });
  const wiring = await wired({ workflows });
  try {
    workflows.emit("workflow", mission("WF-OLD001", "completed"));
    workflows.emit("workflow", mission("WF-OLD002", "needs_attention"));
    assert.deepEqual(types(), [], "what was there before is not published again");

    workflows.emit("workflow", mission("WF-AAA001", "working"));
    workflows.emit("workflow", mission("WF-AAA001", "working"));
    const [started] = of("mission.started");
    assert.equal(of("mission.started").length, 1);
    assert.equal(started.correlationId, "WF-AAA001");
    assert.deepEqual(started.subject, { kind: "mission", id: "WF-AAA001", name: "Fibre cut · Ooredoo Qatar" });
    assert.deepEqual(started.actor, { kind: "agent", name: "Yousef", id: "operations" });
    assert.equal(started.summary, "Yousef started “Fibre cut: restore the trunk” for Ooredoo Qatar (WF-AAA001)");
    assert.deepEqual([started.data.process, started.data.processId, started.data.agentName, started.data.trigger, started.data.practice], ["Fibre cut: restore the trunk", "SC-7C21D0", "Yousef", "alarm", false]);

    for (const status of ["awaiting_approval", "working", "needs_attention", "needs_attention", "completed", "completed", "needs_attention", "completed"]) workflows.emit("workflow", mission("WF-AAA001", status));
    assert.deepEqual(of("mission.waiting").map((e) => e.data.waitingFor), ["approval", "person", "person"], "each time it starts waiting (a hold too)");
    assert.equal(of("mission.completed").length, 1, "completed once, though saved again and put on hold");
    assert.ok(platformEvents.recent({ correlationId: "WF-AAA001" }).length === 5);

    workflows.emit("workflow", mission("WF-BBB002", "working", { startedBy: { name: "Hamad Saleh", roles: ["NOC Duty Manager"] } }));
    workflows.emit("workflow", mission("WF-BBB002", "cancelled"));
    workflows.emit("workflow", mission("WF-BBB002", "cancelled"));
    assert.deepEqual(of("mission.started").at(-1).actor, { kind: "person", name: "Hamad Saleh", id: null });
    assert.equal(of("mission.cancelled").length, 1);
    workflows.emit("workflow", mission("WF-CCC003", "rejected", { type: "rate_change", label: "Rate change", data: { autopilot: true } }));
    const [failed] = of("mission.failed");
    assert.deepEqual([failed.data.process, failed.data.processId, failed.data.status, failed.data.practice], ["Rate change", "rate_change", "rejected", true]);
    assert.match(failed.summary, /^“Rate change” was declined/);
  } finally {
    wiring.stop();
  }
});

test("approvals from AI agent access: asked and decided, tied to their mission", async () => {
  const wiring = await wired({ agentAccess });
  try {
    const r = await agentAccess.request({ kind: "tool", agent: "finance", op: "po.approve", what: "approve the emergency splicing crew", amount: 42000, missionId: "WF-ABC123" });
    const [asked] = of("approval.requested");
    assert.deepEqual([asked.correlationId, asked.data.requestId, asked.data.amount, asked.data.op, asked.actor.kind, asked.actor.id], ["WF-ABC123", r.id, 42000, "po.approve", "agent", "finance"]);
    assert.match(asked.summary, /asks to approve the emergency splicing crew \(QAR 42,000\): a person decides$/);
    await agentAccess.decideRequest(r.id, true, "Hamad Saleh", { via: "teams", comment: "Critical circuits first" });
    const [decided] = of("approval.decided");
    assert.deepEqual([decided.correlationId, decided.data.decision, decided.data.by, decided.data.via, decided.data.comment, decided.actor], ["WF-ABC123", "approved", "Hamad Saleh", "teams", "Critical circuits first", { kind: "person", name: "Hamad Saleh", id: null }]);
    const dropped = await agentAccess.request({ kind: "tool", agent: "finance", op: "po.approve", what: "approve a second crew", amount: 9000, missionId: "WF-ABC124" });
    await agentAccess.dropFor("WF-ABC124", "the mission was cancelled");
    const last = of("approval.decided").at(-1);
    assert.deepEqual([last.data.requestId, last.data.decision, last.actor.kind], [dropped.id, "declined", "system"], "the platform's own decline names its reason");
  } finally {
    wiring.stop();
  }
});

test("messages: an email once it is read, texts once each, and each delivery that failed", async () => {
  const inbox = stub({ list: () => [{ id: "IN-old", status: "resolved" }] });
  const sms = stub({ list: () => [{ id: "S-old", direction: "in" }, { id: "S-oldfail", direction: "out", status: "failed" }] });
  const whatsapp = stub({ list: () => [] });
  const mailer = stub({ list: () => [{ id: "M-oldfail", status: "failed" }] });
  const wiring = await wired({ inbox, sms, whatsapp, mailer, config: { email: { mailbox: "servicedesk@qnbn.example" } } });
  try {
    const email = { id: "IN-new", status: "processing", from: { name: "Ooredoo NOC", address: "noc@ooredoo.example" }, subject: "Re: Restoration update · Ref WF-3F9A21", preview: "x".repeat(1_000), internetMessageId: "<a@b>", test: false };
    inbox.emit("message", email);
    assert.deepEqual(types(), [], "not while the agents are reading it");
    inbox.emit("message", { ...email, status: "mission_updated", workflowId: "WF-3F9A21", triage: { intent: "confirmation" } });
    inbox.emit("message", { ...email, status: "resolved", workflowId: "WF-3F9A21" });
    inbox.emit("message", { id: "IN-own", status: "logged", route: "own", from: { address: "servicedesk@qnbn.example" } });
    inbox.emit("message", { id: "IN-old", status: "resolved" });
    const [received] = of("email.received");
    assert.equal(of("email.received").length, 1);
    assert.deepEqual([received.correlationId, received.data.to, received.data.intent, received.data.status, received.data.from], ["WF-3F9A21", "servicedesk@qnbn.example", "confirmation", "mission_updated", "noc@ooredoo.example"]);
    assert.ok(received.data.snippet.length <= 300 && received.data.snippet.endsWith("…"), "only a snippet of the text");

    sms.emit("message", { id: "S-old", direction: "in", text: "old" });
    sms.emit("message", { id: "S-1", direction: "in", phone: "+97455501234", name: "Eng. Tariq Mansour", text: "Crew on site at MH-114", status: "received", via: "acs" });
    sms.emit("message", { id: "S-1", direction: "in", phone: "+97455501234", text: "Crew on site at MH-114", status: "replied" });
    whatsapp.emit("message", { id: "W-1", direction: "in", phone: "+97455507788", text: "Is West Bay fixed?", kind: "text", line: "acs" });
    assert.deepEqual([of("sms.received").length, of("sms.received")[0].data.from, of("whatsapp.received")[0].data.snippet], [1, "+97455501234", "Is West Bay fixed?"]);

    sms.emit("message", { id: "S-oldfail", direction: "out", status: "failed" });
    sms.emit("message", { id: "S-2", direction: "out", phone: "+97455501234", name: "Eng. Tariq Mansour", status: "sending" });
    sms.emit("message", { id: "S-2", direction: "out", phone: "+97455501234", name: "Eng. Tariq Mansour", status: "failed", reason: "the carrier could not deliver it", workflowId: "WF-3F9A21", agentKey: "transport" });
    sms.emit("message", { id: "S-2", direction: "out", status: "failed" });
    mailer.emit("email", { id: "M-oldfail", status: "failed" });
    mailer.emit("email", { id: "M-1", status: "failed", to: { name: "Client operations desk" }, deliveredTo: "ops@client.example", subject: "Planned works tonight", reason: "Not delivered: bounced", workflowId: "WF-3F9A21", agentKey: "concierge", html: "<p>secret-free but never sent on</p>" });
    const failed = of("message.failed");
    assert.deepEqual(failed.map((e) => [e.data.channel, e.data.to, e.correlationId, e.actor.name]), [["sms", "+97455501234", "WF-3F9A21", "Karim"], ["email", "ops@client.example", "WF-3F9A21", "Layla"]]);
    assert.ok(!("html" in failed[1].data));
  } finally {
    wiring.stop();
  }
});

test("calls: each voice conversation starts and ends once; chats are not calls", async () => {
  const crm = stub({ listConversations: () => [{ id: "old-call", channel: "phone", endedAt: "2026-11-26T10:00:00Z" }] });
  const wiring = await wired({ crm });
  try {
    const call = { id: "c-1", channel: "agent", agentKey: "transport", agentName: "Karim", counterpart: "Eng. Tariq Mansour", purposeLabel: "Dispatch the splicing crew", workflowId: "WF-3F9A21", status: "live", connectedAt: null, endedAt: null };
    crm.emit("conversation", call);
    crm.emit("conversation", { ...call, connectedAt: "2026-11-27T06:00:00Z" });
    crm.emit("conversation", { ...call, connectedAt: "2026-11-27T06:00:00Z", endedAt: "2026-11-27T06:03:12Z", durationSec: 192, outcome: "completed", endReason: "the other side hung up" });
    crm.emit("conversation", { ...call, connectedAt: "2026-11-27T06:00:00Z", endedAt: "2026-11-27T06:03:12Z", durationSec: 192, outcome: "completed", aiNotes: {} });
    crm.emit("conversation", { id: "old-call", channel: "phone", endedAt: "2026-11-26T10:00:00Z" });
    crm.emit("conversation", { id: "chat-1", channel: "whatsapp" });
    crm.emit("conversation", { id: "c-2", channel: "inbound", caller: "+97444440000", agentKey: "concierge" });
    assert.deepEqual(types(), ["call.started", "call.ended", "call.started"]);
    const [ended] = of("call.ended");
    assert.deepEqual([ended.correlationId, ended.data.direction, ended.data.party, ended.data.durationSec, ended.data.connected, ended.data.outcome], ["WF-3F9A21", "outbound", "Eng. Tariq Mansour", 192, true, "completed"]);
    assert.equal(ended.summary, "Karim's call with Eng. Tariq Mansour ended after 3:12 · completed");
    assert.deepEqual([of("call.started")[1].data.direction, of("call.started")[1].data.party], ["inbound", "+97444440000"]);
  } finally {
    wiring.stop();
  }
});

test("Human in the loop, monitoring, guardrails and the platform's actions", async () => {
  const humanLoop = stub();
  const systemHealth = stub();
  const agentAccessStub = { get: (id) => (id === "AR-1" ? { missionId: "WF-3F9A21" } : null) };
  const wiring = await wired({ humanLoop, systemHealth, guardrails, actionLog, agentAccess: Object.assign(stub(), agentAccessStub) });
  try {
    const c = { id: "HL-2B7E01", kind: "approval", title: "Approve the emergency splicing crew", why: "Amira asks a person to decide", agent: "finance", amount: 42000, source: { type: "request", id: "AR-1" }, createdAt: "2026-11-27T06:00:00.000Z" };
    humanLoop.emit("case", { type: "opened", case: c });
    humanLoop.emit("case", { type: "opened", case: c });
    humanLoop.emit("case", { type: "taken", case: { ...c, takenBy: { name: "Hamad Saleh", upn: "hamad@qnbn.example" }, takenVia: "teams", takenAt: "2026-11-27T06:06:00.000Z" } });
    humanLoop.emit("case", { type: "resolved", case: { ...c, resolution: "Approved by Hamad Saleh in Microsoft Teams", resolvedBy: null, resolvedAt: "2026-11-27T06:09:00.000Z" } });
    humanLoop.emit("case", { type: "opened", case: { ...c, id: "HL-TEST00", test: true } });
    assert.deepEqual(types(), ["humanloop.case-opened", "humanloop.case-taken", "humanloop.case-resolved"]);
    assert.ok(platformEvents.recent({ types: ["humanloop.*"] }).every((e) => e.correlationId === "WF-3F9A21"), "the request's mission");
    assert.deepEqual([of("humanloop.case-taken")[0].data.minutesWaiting, of("humanloop.case-resolved")[0].data.minutesOpen, of("humanloop.case-resolved")[0].actor.kind], [6, 9, "system"]);

    const incident = { id: "SI-4D20A7", check: "dynamics", group: "business", service: "Dynamics 365", severity: "warning", state: "degraded", detail: "Slow answers", since: "2026-11-27T05:40:00.000Z" };
    systemHealth.emit("incident", { kind: "open", incident });
    systemHealth.emit("incident", { kind: "escalate", incident: { ...incident, severity: "critical", state: "down", detail: "Dynamics 365 does not answer" } });
    systemHealth.emit("incident", { kind: "recovery", incident: { ...incident, severity: "critical", state: "ok", recoveryDetail: "Answers again", recoveredAt: "2026-11-27T06:03:00.000Z" } });
    systemHealth.emit("incident", { kind: "recovery", incident });
    assert.deepEqual(platformEvents.recent({ types: ["monitoring.*"] }).toReversed().map((e) => e.type), ["monitoring.incident-opened", "monitoring.incident-escalated", "monitoring.incident-resolved"]);
    assert.deepEqual([of("monitoring.incident-resolved")[0].data.minutes, of("monitoring.incident-resolved")[0].summary], [23, "Dynamics 365 works again after 23 min"]);

    guardrails.note({ kind: "gate", agent: "finance", op: "po.approve", amount: 42000, mode: "ask", policy: { id: "GR-5E1C77", name: "Spend above QAR 25,000 needs the duty manager", effect: "ask" }, reason: "above QAR 25,000", what: "approve the emergency splicing crew", missionId: "WF-3F9A21" });
    guardrails.note({ kind: "policy", mode: "deny", policy: { id: "GR-NEW", name: "A new guardrail" }, reason: "Added", by: "Aisha" });
    const [stepped] = of("guardrail.triggered");
    assert.equal(of("guardrail.triggered").length, 1, "a change of policy is not a guardrail stepping in");
    assert.deepEqual([stepped.correlationId, stepped.data.effect, stepped.data.policyId, stepped.data.amount], ["WF-3F9A21", "ask", "GR-5E1C77", 42000]);
    assert.match(stepped.summary, /^The guardrail “Spend above QAR 25,000 needs the duty manager” sent .*'s action to a person/);

    resetActionsForTests();
    defineAction({ id: "test.find", module: "Tests", title: "Find a client", risk: "read", run: async () => ({ summary: "3 clients found" }) });
    defineAction({ id: "test.boom", module: "Tests", title: "Update a case", risk: "write", run: async () => { throw new Error("the record is locked"); } });
    await runAction("test.find", {}, { via: "designer", missionId: "WF-3F9A21", step: "s4" });
    await runAction("test.boom", {}, { via: "console" });
    const [done] = of("action.completed");
    const [failedAction] = of("action.failed");
    assert.deepEqual([done.correlationId, done.data.via, done.data.status, done.summary], ["WF-3F9A21", "designer", "done", "Find a client: 3 clients found"]);
    assert.deepEqual([failedAction.correlationId, failedAction.data.status, failedAction.summary], [null, "failed", "Update a case: the record is locked"]);
  } finally {
    wiring.stop();
  }
});

test("goals, decisions, knowledge and access: what changed is compared with what was seen", async () => {
  let goalList = [{ id: "GO-1", title: "No more than 3 orders at risk", target: 3, owner: "frontoffice", state: { status: "on_track", value: 2 } }];
  const goals = stub({ view: () => ({ goals: goalList }) });
  const sessions = new Map([["DR-OLD", { id: "DR-OLD", status: "decided", title: "Old", decision: { option: "A", by: { name: "X" } }, options: [] }]]);
  const decisionRoom = stub({ list: () => [...sessions.values()], get: (id) => sessions.get(id) });
  let sources = [{ id: "KS-OLD", name: "Old", status: "ready" }];
  const knowledgeSources = stub({ view: () => ({ sources }) });
  let audit = [{ id: "AU-OLD", category: "role", action: "Created a custom role" }];
  const access = stub({ view: () => ({ audit }) });
  const wiring = await wired({ goals, decisionRoom, knowledgeSources, access });
  try {
    const goal = (status, value) => [{ ...goalList[0], state: { status, value, forecast: value + 1, drivers: [{ title: "SO-26-4100 · Vodafone Qatar" }] } }];
    for (const [status, value] of [["at_risk", 3], ["at_risk", 3], ["off_track", 4], ["at_risk", 3], ["on_track", 2], ["at_risk", 3]]) {
      goalList = goal(status, value);
      goals.emit("change");
    }
    assert.deepEqual(of("goal.at-risk").map((e) => e.data.status), ["at_risk", "off_track", "at_risk"], "falling behind and going off track, not getting better");
    assert.deepEqual([of("goal.at-risk")[1].data.value, of("goal.at-risk")[1].data.topDriver], [4, "SO-26-4100 · Vodafone Qatar"]);

    sessions.set("DR-NEW", { id: "DR-NEW", status: "ready", title: "MI-26-0412: Fibre cut on TR-WB-03", recommendation: { option: "B", confidence: 0.72 }, options: [{ id: "A", title: "Repair in place" }, { id: "B", title: "Contractor splicing now", metrics: { costQar: 42000, restoreHours: 5 } }], subject: { incident: "MI-26-0412" } });
    decisionRoom.emit("session", { id: "DR-NEW", status: "ready" });
    decisionRoom.emit("session", { id: "DR-NEW", status: "ready" });
    decisionRoom.emit("session", { id: "DR-OLD", status: "decided" });
    sessions.get("DR-NEW").status = "decided";
    sessions.get("DR-NEW").decision = { option: "B", title: "Contractor splicing now", by: { name: "Hamad Saleh" }, followedRecommendation: true };
    decisionRoom.emit("session", { id: "DR-NEW", status: "decided" });
    decisionRoom.emit("session", { id: "DR-NEW", status: "decided" });
    assert.deepEqual(types().filter((t) => t.startsWith("decision.")), ["decision.ready", "decision.made"]);
    assert.deepEqual([of("decision.made")[0].data.costQar, of("decision.made")[0].data.followedRecommendation, of("decision.made")[0].actor.name], [42000, true, "Hamad Saleh"]);

    sources = [...sources, { id: "KS-NEW", name: "SLA annex", kind: "file", audience: "internal", status: "indexing" }, { id: "KS-BAD", name: "qnbn.example", kind: "website", status: "indexing" }];
    knowledgeSources.emit("change");
    sources = [sources[0], { ...sources[1], status: "ready", passages: 48, pages: [{}], chars: 61240, fileName: "SLA-annex.pdf" }, { ...sources[2], status: "failed", error: "No readable text was found in it" }];
    knowledgeSources.emit("change");
    knowledgeSources.emit("change");
    assert.deepEqual([of("knowledge.source-indexed").length, of("knowledge.source-indexed")[0].data.passages, of("knowledge.source-failed")[0].data.error], [1, 48, "No readable text was found in it"]);

    audit = [
      { id: "AU-5", category: "settings", action: "Changed Branding", actor: { name: "Aisha" } },
      { id: "AU-4", category: "agent", action: "Gave an agent a picture", target: "Layla", actor: { name: "Aisha" } },
      { id: "AU-3", category: "agent", action: "Elevated an agent's permission", target: "Amira · Approve purchase orders on its own", detail: "Ask a person → Allowed up to QAR 50,000", actor: { name: "Aisha" } },
      { id: "AU-2", category: "assignment", action: "Assigned NOC Duty Manager", target: "Mariam Noor", detail: "permanent", actor: { name: "Aisha", upn: "aisha@qnbn.example" } },
      ...audit,
    ];
    access.emit("change");
    access.emit("change");
    await sleep(40);
    assert.deepEqual(of("access.changed").map((e) => [e.data.area, e.data.auditId]), [["assignments", "AU-2"], ["agent access", "AU-3"]], "role assignments and agent access, oldest first");
    assert.deepEqual(of("access.changed")[0].actor, { kind: "person", name: "Aisha", id: "aisha@qnbn.example" });
  } finally {
    wiring.stop();
  }
});

test("orders, the network, signals, Teams, Foresight and the Designer", async () => {
  const qnbn = stub();
  const orderIntake = stub();
  const networkAlarms = stub();
  const networkTwin = stub();
  const signalHub = stub();
  const teams = stub();
  const foresight = stub();
  const designer = stub();
  const wiring = await wired({ qnbn, orderIntake, networkAlarms, networkTwin, signalHub, teams, foresight, designer });
  try {
    const order = { id: "SO-26-4100", live: true, client: "ACC-VFQ", clientName: "Vodafone Qatar", title: "Vodafone: P2P 2 fibres", productName: "P2P, 2 fibres", channel: "Dynamics 365", stage: "Quoted", status: "open", committedAt: "2026-12-11T09:00:00.000Z", mrc: 6200 };
    qnbn.emit("order", { type: "opened", order });
    qnbn.emit("order", { type: "opened", order: { ...order, id: "SO-26-0001", live: undefined } });
    qnbn.emit("order", { type: "advanced", order: { ...order, stage: "Survey" } });
    qnbn.emit("order", { type: "completed", order: { ...order, stage: "Handover", status: "completed" } });
    orderIntake.emit("milestone", { at: "2026-11-27T06:00:00.000Z", key: "SO-26-4100", orderId: "SO-26-4100", kind: "picked_up", text: "From Dynamics 365" }, order);
    orderIntake.emit("milestone", { at: "2026-11-27T06:00:01.000Z", key: "SO-26-4100", orderId: "SO-26-4100", kind: "started", text: "“New service order” started (WF-8D21C4)", missionId: "WF-8D21C4" }, { ...order, state: "started", process: "New service order (from Dynamics 365)" });
    orderIntake.emit("milestone", { at: "2026-11-27T06:00:02.000Z", key: "SO-26-4100", orderId: "SO-26-4100", kind: "written", text: "not written" }, order);
    assert.deepEqual(of("order.received").map((e) => e.data.orderId), ["SO-26-4100"], "only the orders the platform received");
    assert.deepEqual(of("order.updated").map((e) => e.data.change), ["stage", "completed", "process-started"]);
    assert.equal(of("order.updated")[2].correlationId, "WF-8D21C4");

    networkAlarms.emit("alarm", { id: "ALM-1", severity: "critical", severityLabel: "Critical", text: "LOS on trunk TR-WB-03", channelLabel: "Network twin", status: "started", statusText: "Yousef started “Fibre cut” (mission WF-3F9A21)", missionId: "WF-3F9A21", scenarioName: "Fibre cut", agent: "operations" });
    const twin = { id: "NI-81C3F0", kind: "cut", label: "Fibre cut", title: "Fibre cut on TR-WB-03 at 2.41 km", target: "TR-WB-03", km: 2.41, status: "active", at: "2026-11-27T06:00:00.000Z", impact: { down: ["c1", "c2"], rerouted: ["c3"], clients: ["Ooredoo Qatar"] } };
    networkTwin.emit("incident", { type: "opened", incident: twin });
    networkTwin.emit("incident", { type: "updated", incident: { ...twin, missionId: "WF-3F9A21", runbook: "Fibre cut", runbookStatus: "Yousef started “Fibre cut”" } });
    networkTwin.emit("incident", { type: "resolved", incident: { ...twin, status: "resolved", missionId: "WF-3F9A21", resolvedAt: "2026-11-27T10:34:00.000Z" } });
    networkTwin.emit("incident", { type: "reset" });
    assert.deepEqual([of("alarm.raised")[0].correlationId, of("incident.opened")[0].data.circuitsDown, of("incident.updated")[0].correlationId, of("incident.resolved")[0].data.minutes], ["WF-3F9A21", 2, "WF-3F9A21", 274]);

    signalHub.emit("signal", { id: "SG-1", connector: "itsm", connectorName: "ServiceNow", title: "INC0041127 · Link down", status: "acted", missionId: "WF-1", by: "ServiceNow integration" });
    teams.emit("message", { from: "Hamad Saleh", upn: "hamad@qnbn.example", text: "y".repeat(500), agent: "operations", copilot: false, conversationId: "a:1" });
    foresight.emit("prediction", { id: "FX-1", kind: "sla-breach", title: "TT-26-18241 will miss its deadline", probability: 0.78, severity: "warning", owner: "transport", entity: { kind: "ticket", id: "TT-26-18241" }, impact: { valueQar: 23500 } });
    foresight.emit("prediction", { id: "FX-1", title: "again" });
    designer.emit("change");
    designer.emit("scenario", { type: "saved", scenario: { id: "SC-7C21D0", name: "Fibre cut", version: 7, leadAgent: "operations", trigger: { type: "signal" }, steps: [{}, {}] } });
    assert.deepEqual([of("signal.received")[0].correlationId, of("teams.message")[0].data.text.length, of("teams.message")[0].data.agentName, of("prediction.raised").length, of("prediction.raised")[0].data.ownerName, of("process.saved")[0].data.steps], ["WF-1", 300, "Yousef", 1, "Karim", 2]);
  } finally {
    wiring.stop();
  }
});

test("platform.started once; a listener that fails never breaks the module that emits", async () => {
  const workflows = stub({ list: () => [] });
  platformEvents.resetForTests();
  const first = wirePlatformEvents({ modules: { AGENTS, workflows, industry: { active: () => ({ id: "telecom", name: "Telecommunications" }) }, config: { hotel: { product: "QNBN AI Workforce" }, publicHost: "workforce.example.test" } }, pollPredictionsMs: 0 });
  const again = wirePlatformEvents({ modules: {} });
  assert.equal(first, again, "one wiring");
  const wiring = await first;
  try {
    const started = of("platform.started");
    assert.equal(started.length, 1);
    assert.deepEqual([started[0].data.edition, started[0].data.product, started[0].data.address, started[0].data.eventTypes], ["telecom", "QNBN AI Workforce", "https://workforce.example.test", platformEvents.catalog().length]);
    assert.ok(started[0].data.eventTypes >= EVENT_TYPES.length, "the wiring's types and those other modules define");
    assert.equal(wiring.started.id, started[0].id);
    const broken = { id: "WF-BROKEN", get status() {
      throw new Error("a mission that cannot be read");
    } };
    assert.doesNotThrow(() => workflows.emit("workflow", broken));
  } finally {
    wiring.stop();
  }
});
