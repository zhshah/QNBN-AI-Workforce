// The audit log covers what the platform does beyond its API calls and events (server/audit-log.js): each AI model call
// (its figures, never the prompt or the answer), an email sent, a call to a connected system, an AI agent's job and its
// tool calls, a webhook delivery that failed, and Human in the loop's alerts and escalations. Email goes through a stub
// of ACS Email, the connected system and the webhook receiver are local HTTP servers, the agent's model is a script:
// nothing reaches Azure, and every store is a temporary file.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";

for (const [key, value] of Object.entries({ ACS_ENDPOINT: "https://acs.example.invalid", VOICELIVE_ENDPOINT: "https://ai.example.invalid", EMBEDDING_ENDPOINT: "https://ai.example.invalid", SEARCH_ENDPOINT: "https://search.example.invalid", CHAT_DEPLOYMENT: "" })) process.env[key] ??= value;
delete process.env.SQL_SERVER;
delete process.env.SQL_DATABASE;
delete process.env.D365_READ_URL;
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "audit-coverage-"));
const file = (name) => path.join(scratch, `${name}.json`);
Object.assign(process.env, {
  AUDIT_LOG_FILE: path.join(scratch, "audit-log.jsonl"),
  AUDIT_LOG_STORE: "file",
  SETTINGS_FILE: file("settings"),
  AI_USAGE_FILE: file("ai-usage"),
  ACCESS_FILE: file("access"),
  AGENT_ACCESS_FILE: file("agent-access"),
  AGENT_WORK_FILE: file("agent-work"),
  PLATFORM_EVENTS_FILE: file("events"),
  PLATFORM_ACTIONS_FILE: file("actions"),
  GUARDRAILS_FILE: file("guardrails"),
  DIRECTORY_FILE: file("directory"),
  DIRECTORY_SNAPSHOT_FILE: file("snapshot"),
  INDUSTRY_FILE: file("industry"),
  PLATFORM_FILE: file("platform"),
  INTEGRATIONS_FILE: file("integrations"),
  WEBHOOKS_FILE: file("webhooks"),
  WEBHOOKS_SECRETS_FILE: file("webhook-secrets"),
  EMAILS_FILE: file("emails"),
  TEAMS_FILE: file("teams"),
  HUMAN_LOOP_FILE: file("human-loop"),
  HUMAN_LOOP_ALERTS: "on",
  ORCHESTRATOR_FILE: file("orchestrator"),
  NOC_DATA_DIR: scratch,
  QNBN_FILE: file("qnbn"),
  QNBN_INVENTORY_FILE: file("inventory"),
  FORESIGHT_FILE: file("foresight"),
  BTWIN_FILE: file("btwin"),
  SIGNAL_HUB_FILE: file("signal-hub"),
  TMF_FILE: file("tmf"),
  LEADS_FILE: file("leads"),
  COPILOT_FILE: file("copilot"),
  SYSTEM_HEALTH_FILE: file("system-health"),
  D365_OUTBOX_FILE: file("outbox"),
  D365_RECORDS_FILE: file("records"),
  D365_SERVICE_URL: "",
  D365_SALES_URL: "",
  // Email goes out with ACS Email (stubbed below), not a mailbox.
  M365_MAILBOX: "",
  EMAIL_SENDER: "DoNotReply@contoso.example",
  PUBLIC_HOSTNAME: "",
});
process.on("exit", () => fs.rmSync(scratch, { recursive: true, force: true }));

const { EmailClient } = await import("@azure/communication-email");
const acsSent = [];
EmailClient.prototype.beginSend = async function (message) {
  acsSent.push(message);
  return { pollUntilDone: async () => ({ id: `acs-${acsSent.length}`, status: "Succeeded" }) };
};

const { auditLog } = await import("../server/audit-log.js");
const { settings } = await import("../server/settings.js");
await import("../server/ai-control.js");
const { aiUsage } = await import("../server/ai-usage.js");
const { mailer } = await import("../server/mailer.js");
const { callConnection } = await import("../server/connections.js");
const { platformEvents } = await import("../server/platform-events.js");
const { webhooks } = await import("../server/webhooks.js");
const { defineAction, actionsReady, resetActionsForTests } = await import("../server/platform-actions.js");
const { runAgentJob } = await import("../server/agent-work.js");
await actionsReady;
// The audit log and the workloads' names reach the AI meter a moment after it loads.
await new Promise((resolve) => setTimeout(resolve, 50));
auditLog.resetForTests();

/** The entries of a category, newest first (after what waits is written). */
async function entries(category, filters = {}) {
  await auditLog.flush();
  return (await auditLog.query({ category, limit: 500, ...filters })).items;
}
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(check, what, ms = 8_000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await check()) return;
    await sleep(25);
  }
  assert.fail(`Timed out waiting for ${what}`);
}

// A connected system and a webhook receiver, both on this computer.
const system = http.createServer((req, res) => {
  req.resume();
  req.on("end", () => res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({ ok: true })));
});
const receiver = http.createServer((req, res) => {
  req.resume();
  req.on("end", () => res.writeHead(500, { "Content-Type": "text/plain" }).end("the receiver is down"));
});
await Promise.all([system, receiver].map((s) => new Promise((resolve) => s.listen(0, "127.0.0.1", resolve))));
after(() => {
  webhooks.stop();
  system.close();
  receiver.close();
});

test("an AI model call: its workload, model, tokens, cost and time, for the agent and mission it worked for; never its prompt", async () => {
  aiUsage.record({ workload: "agent-jobs", kind: "chat", status: "ok", model: "gpt-5.6-luna", deployment: "gpt-5.6-luna", agent: "operations", missionId: "WF-AB12CD", input: 1200, cached: 200, output: 340, ms: 1834, cost: 0.00065 });
  aiUsage.record({ workload: "assistant", status: "blocked", reason: "daily-cap", error: "“Ask (the AI assistant)” used its tokens for today", user: "Hamad Saleh", userId: "u-hamad" });
  const [blocked, ok] = await entries("ai");
  assert.equal(ok.action, "AI call · Agent jobs");
  assert.equal(ok.outcome, "success");
  assert.deepEqual([ok.actor.kind, ok.actor.name, ok.actor.id], ["agent", "Yousef", "operations"]);
  assert.equal(ok.correlationId, "WF-AB12CD");
  assert.match(ok.detail, /gpt-5\.6-luna · 1,200 tokens in \(200 cached\), 340 out · USD 0\.00065 · 1,834 ms/);
  assert.deepEqual([ok.data.input, ok.data.output, ok.data.costUsd], [1200, 340, 0.00065]);
  assert.equal(blocked.action, "AI call · Ask (the AI assistant)");
  assert.equal(blocked.outcome, "failure", "a call the AI control center blocked is a failure");
  assert.equal(blocked.actor.name, "Hamad Saleh");
  assert.match(blocked.detail, /blocked by the AI control center \(daily-cap\)/);

  // Figures added to a call already counted are no call of their own, and Admin can stop logging the calls.
  aiUsage.record({ workload: "voice-standins", kind: "voice", count: 0, input: 50 });
  await settings.save("audit.logging", { aiCalls: false });
  aiUsage.record({ workload: "assistant", status: "ok", input: 10, output: 5 });
  await settings.reset("audit.logging");
  assert.equal((await entries("ai")).length, 2);
});

test("an email sent: to whom and its subject, by the agent, for its mission; never its body", async () => {
  const before = acsSent.length;
  const e = await mailer.send({ agentKey: "operations", to: { key: "c_noc", name: "NOC duty desk", email: "noc@client.example", realEmail: "noc@client.example" }, subject: "Planned works on TR-WB-03 tonight", heading: "Planned works", blocks: [{ type: "paragraph", text: "PRIVATE-BODY the splice starts at 23:00" }], kind: "update", workflowId: "WF-3F9A21" });
  assert.equal(e.status, "sent");
  assert.equal(acsSent.length, before + 1, "ACS Email (the stub) sent it");
  const [sent] = (await entries("communication")).filter((x) => x.action === "Sent an email");
  assert.ok(sent, "the send is in the audit log");
  assert.equal(sent.target, "NOC duty desk <noc@client.example>");
  assert.match(sent.detail, /^“Planned works on TR-WB-03 tonight · Ref WF-3F9A21” · update email · with ACS Email$/);
  assert.deepEqual([sent.actor.kind, sent.actor.name], ["agent", "Yousef"]);
  assert.equal(sent.correlationId, "WF-3F9A21");
  assert.ok(!JSON.stringify(sent).includes("PRIVATE-BODY"), "never the body");
});

test("a call to a connected system: its method, host and path (no query), status and time; a refused one too", async () => {
  const connection = Object.fromEntries(settings.group("connections").fields[0].fields.map((f) => [f.key, structuredClone(f.default)]));
  await settings.save("connections", { connections: [{ ...connection, id: "tickets", name: "Ticketing", baseUrl: `http://localhost:${system.address().port}/api`, methods: ["GET"], agents: false }] });
  const out = await callConnection("tickets", { path: "/tickets/42", query: { customer: "PRIVATE-QUERY" } });
  assert.equal(out.status, 200);
  await assert.rejects(callConnection("tickets", { path: "/tickets/42" }, { agent: "operations" }), (error) => error.status === 403);
  const [refused, called] = await entries("integration", { q: "Ticketing" });
  assert.equal(called.action, "Called Ticketing");
  assert.equal(called.outcome, "success");
  assert.equal(called.target, `GET localhost:${system.address().port}/api/tickets/42`);
  assert.match(called.detail, /^HTTP 200 · \d+ ms$/);
  assert.equal(called.data.status, 200);
  assert.ok(!JSON.stringify(called).includes("PRIVATE-QUERY"), "never the query");
  assert.equal(refused.action, "Refused a call to Ticketing");
  assert.equal(refused.outcome, "denied");
  assert.deepEqual([refused.actor.kind, refused.actor.name], ["agent", "Yousef"]);
  assert.match(refused.detail, /not open to AI agents/);
});

test("an outbound webhook's delivery that failed: the receiver's answer, the attempt and that no more tries follow", async () => {
  await webhooks.resetForTests();
  platformEvents.resetForTests();
  webhooks.tune({ retryDelays: [] });
  webhooks.start();
  const { webhook } = await webhooks.create({ name: "Service desk", url: `http://localhost:${receiver.address().port}/hook`, events: ["test.ping"] }, { kind: "person", name: "Aisha Al-Thani" });
  const event = platformEvents.publish("test.ping", { n: 1 }, { summary: "Ping", correlationId: "WF-123ABC" });
  await until(async () => (await entries("integration", { q: "Service desk" })).length > 0, "the delivery");
  const [failed] = await entries("integration", { q: "Service desk" });
  assert.equal(failed.action, "Could not deliver an event to the outbound webhook “Service desk”");
  assert.equal(failed.outcome, "failure");
  assert.equal(failed.severity, "medium", "its last try");
  assert.match(failed.detail, new RegExp(`^test\\.ping \\(${event.id}\\) · attempt 1 · HTTP 500 · \\d+ ms · HTTP 500: the receiver is down · no more tries$`));
  assert.equal(failed.correlationId, "WF-123ABC", "tied to the event's mission");
  assert.equal(failed.data.subscriptionId, webhook.id);
});

test("an AI agent's job: its start, each tool call and its end, tied together by the job; never its goal or its answer", async () => {
  resetActionsForTests();
  defineAction({ id: "time.now", module: "Operations", title: "The organisation's date and time", risk: "read", run: async () => ({ summary: "Thursday 26 November 2026, 10:00" }) });
  const replies = [
    { content: null, tool_calls: [{ id: "c1", type: "function", function: { name: "time__now", arguments: "{}" } }] },
    { content: null, tool_calls: [{ id: "c2", type: "function", function: { name: "finish", arguments: JSON.stringify({ summary: "PRIVATE-ANSWER it is ten" }) } }] },
  ];
  let turn = 0;
  const job = await runAgentJob({ agent: "operations", goal: "PRIVATE-GOAL tell the team the time", actions: ["time.now"], missionId: "WF-77AA00", model: async () => replies[Math.min(turn++, replies.length - 1)] });
  assert.equal(job.status, "done");
  const trail = (await entries("agent", { correlationId: job.jobId })).reverse();
  assert.deepEqual(trail.map((e) => e.action), ["Started a job", "Used the tool “The organisation's date and time”", "Finished a job"]);
  assert.ok(trail.every((e) => e.actor.kind === "agent" && e.actor.name === "Yousef" && e.actor.id === "operations"));
  assert.match(trail[1].detail, /^done: Thursday 26 November 2026, 10:00 · job AJ-[0-9A-F]{6} · mission WF-77AA00$/);
  assert.equal(trail[2].outcome, "success");
  assert.match(trail[2].detail, /1 step|2 steps/);
  assert.ok(!JSON.stringify(trail).includes("PRIVATE-"), "never the goal or the answer");
});

test("Human in the loop: whom it alerted on which channel, a person escalating it now and the escalation to the backup", async () => {
  const { AGENTS, CONTACTS } = await import("../server/personas.js");
  const { industry } = await import("../server/industry.js");
  const { TELECOM } = await import("../server/industry-telecom.js");
  const { access } = await import("../server/access.js");
  const { agentAccess } = await import("../server/agent-access.js");
  const { workflows } = await import("../server/workflows.js");
  const { inbox } = await import("../server/inbox.js");
  const { humanLoop } = await import("../server/human-loop.js");
  industry.active = () => industry.pack("telecom");
  for (const sp of TELECOM.specialists) AGENTS[sp.ref] ??= { key: sp.ref, name: sp.name, title: sp.title, custom: true };
  for (const c of TELECOM.contacts) CONTACTS[c.key] ??= { ...c, phone: "+97455572293" };
  Object.assign(CONTACTS.c_account_manager, { email: "noor@qnbn.example", realEmail: "noor@qnbn.example" });
  Object.assign(CONTACTS.c_noc_manager, { email: "mariam@qnbn.example", realEmail: "mariam@qnbn.example" });
  access.check = (identity, permission) => (permission === null || identity.permissions?.includes(permission) ? { ok: true } : { ok: false, reason: "missing", message: `missing ${permission}` });
  const emails = new Map();
  inbox.list = () => [...emails.values()];
  inbox.get = (id) => emails.get(id) ?? null;
  inbox.update = async (id, patch) => emails.set(id, { ...emails.get(id), ...patch }).get(id);
  agentAccess.get = () => null;
  agentAccess.pending = () => [];
  workflows.list = () => [];
  workflows.get = () => null;
  await humanLoop.load();
  humanLoop.start();
  const admin = { kind: "user", id: "u-admin", name: "Adam Admin", upn: "adam@example.invalid", permissions: ["view.operations", "missions.start", "humanloop.manage"] };
  const operator = { kind: "user", id: "u-op", name: "Fatima Operator", upn: "fatima@example.invalid", permissions: ["view.operations", "missions.start"] };
  await humanLoop.updateRule(admin, "email", { enabled: true, people: { owner: "contact:c_account_manager", backup: "contact:c_noc_manager", manager: null }, steps: [{ after: 0, to: "owner", channels: ["email"] }, { after: 5, to: "backup", channels: ["email"] }], repeat: 0, remind: 0 });

  const m = { id: "IN-audit01", status: "needs_person", statusText: "A disconnection: a person should act", subject: "Fault on a government circuit", from: { name: "Ali Al-Hajri", address: "ali@moi.example" }, receivedAt: new Date().toISOString(), triage: { intent: "change_request", summary: "A disconnection" }, agent: "concierge" };
  emails.set(m.id, m);
  inbox.emit("message", m);
  const caseOf = () => humanLoop.view().cases.find((c) => c.source.id === m.id);
  // The first step's alerts are out (its level moved on) and that round of the ladder has finished.
  await until(() => caseOf()?.level === 1, "the first alert");
  await sleep(100);
  const c = caseOf();
  await humanLoop.act(c.id, "escalate", operator);
  await until(async () => (await entries("approval", { correlationId: c.id })).length >= 4, "the escalation");

  const trail = (await entries("approval", { correlationId: c.id })).reverse();
  assert.deepEqual(trail.map((e) => e.action), ["Alerted Noor Al-Jaber by Email", `Escalated ${c.id} now`, "Escalated to Mariam Al-Sulaiti (backup) by Email", "Tried every step of the escalation ladder"]);
  assert.deepEqual(trail.map((e) => e.outcome), ["success", "success", "success", "failure"]);
  assert.equal(trail[0].actor.name, "Human in the loop");
  assert.match(trail[0].detail, new RegExp(`^${c.id}: .+ · step 1 · Emailed noor@qnbn\\.example`));
  assert.equal(trail[1].actor.name, "Fatima Operator", "the person who escalated it");
  assert.match(trail[2].detail, /step 2 · Emailed mariam@qnbn\.example/);
  const sent = (await entries("communication")).filter((e) => e.action === "Sent an email" && e.detail.includes(c.id));
  assert.deepEqual(sent.map((e) => e.target).sort(), ["Mariam Al-Sulaiti <mariam@qnbn.example>", "Noor Al-Jaber <noor@qnbn.example>"], "each alert email is a communication too");
});
