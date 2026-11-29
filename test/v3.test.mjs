// V3 unit tests: guardrails (verdicts, the autonomy switch, redaction, policy checks), the Agent Mesh's A2A endpoint,
// the Decision Room's SLA credit curve and the telecom data tools. Nothing here reaches Azure or the model: the settings
// below only let the server modules load (no model is configured), and every check runs in memory.
import { test } from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";

for (const [key, value] of Object.entries({ ACS_ENDPOINT: "https://acs.example.invalid", VOICELIVE_ENDPOINT: "https://ai.example.invalid", EMBEDDING_ENDPOINT: "https://ai.example.invalid", SEARCH_ENDPOINT: "https://search.example.invalid", CHAT_DEPLOYMENT: "" })) process.env[key] ??= value;
// The guardrails these tests add are written to a temporary file, never to the app's data.
process.env.GUARDRAILS_FILE = path.join(os.tmpdir(), `guardrails-test-${process.pid}.json`);

const { guardrails, checkPolicy } = await import("../server/guardrails.js");
const { agentAccess, OPERATIONS } = await import("../server/agent-access.js");
const { agentMesh } = await import("../server/agent-mesh.js");
const { creditsAt } = await import("../server/decision-room.js");
const { findClient, TELECOM_HANDLERS } = await import("../server/assistant-telecom.js");
const { AGENTS } = await import("../server/personas.js");

const OP_KEYS = OPERATIONS.map((o) => o.key);
const agent = Object.keys(AGENTS)[0];
const DAY = 86_400_000;
// Doha is UTC+3: a time of day there as a UTC instant on a fixed date.
const doha = (hhmm) => Date.parse(`2026-10-28T${hhmm}:00+03:00`);

/** A guardrail added for one test and removed after it (the store is in memory until saved). */
function withPolicy(input, fn) {
  const p = guardrails.add(input, { by: "Test", opKeys: OP_KEYS });
  try {
    return fn(p);
  } finally {
    guardrails.remove(p.id, { by: "Test" });
  }
}

test("guardrails: only the operations, agents, amounts and hours a policy names are tightened", () => {
  withPolicy({ name: "Big waivers need a person", effect: "ask", scope: { ops: ["fee.waive"], agents: [] }, when: { amountOver: 10_000 } }, (p) => {
    assert.equal(guardrails.check(agent, "fee.waive", { amount: 9_999 }), null);
    const over = guardrails.check(agent, "fee.waive", { amount: 10_001 });
    assert.equal(over.mode, "ask");
    assert.equal(over.policy.id, p.id);
    assert.match(over.reason, /QAR 10,001 is above QAR 10,000/);
    assert.equal(guardrails.check(agent, "email.send", { amount: 50_000 }), null, "another operation is not touched");
    // An operation that cannot wait for a person is refused instead.
    assert.equal(guardrails.check(agent, "fee.waive", { amount: 20_000, canAsk: false }).mode, "deny");
  });
  withPolicy({ name: "Quiet hours", effect: "ask", scope: { ops: ["call.outbound"] }, when: { window: { from: "22:00", to: "06:00" } } }, () => {
    assert.equal(guardrails.check(agent, "call.outbound", { at: doha("23:30") })?.mode, "ask", "inside a window that runs past midnight");
    assert.equal(guardrails.check(agent, "call.outbound", { at: doha("05:59") })?.mode, "ask");
    assert.equal(guardrails.check(agent, "call.outbound", { at: doha("12:00") }), null, "outside the window");
  });
  withPolicy({ name: "Only Basel", effect: "deny", scope: { ops: ["sms.send"], agents: [agent] } }, () => {
    assert.equal(guardrails.check(agent, "sms.send")?.mode, "deny");
    const other = Object.keys(AGENTS).find((k) => k !== agent);
    assert.equal(guardrails.check(other, "sms.send"), null, "an agent the policy does not name");
  });
});

test("guardrails: the strictest applies, and they never loosen an agent's own permissions", () => {
  withPolicy({ name: "Ask above 5k", effect: "ask", scope: { ops: ["po.approve"] }, when: { amountOver: 5_000 } }, () =>
    withPolicy({ name: "Deny above 50k", effect: "deny", scope: { ops: ["po.approve"] }, when: { amountOver: 50_000 } }, () => {
      assert.equal(guardrails.check(agent, "po.approve", { amount: 6_000 }).mode, "ask");
      assert.equal(guardrails.check(agent, "po.approve", { amount: 60_000 }).mode, "deny");
      // The agent's decision combines both: a guardrail can turn "allow" into "ask" or "deny", never the reverse.
      const v = agentAccess.decide(agent, "po.approve", { amount: 60_000 });
      assert.equal(v.mode, "deny");
    }),
  );
});

test("guardrails: pausing autonomy makes every action that can wait for a person wait, and resuming lifts it", () => {
  assert.equal(guardrails.halted, null);
  guardrails.halt({ by: "Test", reason: "drill" });
  try {
    assert.equal(guardrails.check(agent, "email.send").mode, "ask");
    assert.equal(guardrails.check(agent, "call.outbound").mode, "ask");
    assert.equal(guardrails.check(agent, "crm.write", { canAsk: false }), null, "records are still written");
    assert.equal(agentAccess.decide(agent, "whatsapp.send").mode, "ask");
  } finally {
    guardrails.resume({ by: "Test" });
  }
  assert.equal(guardrails.halted, null);
  assert.equal(guardrails.check(agent, "email.send"), null);
});

test("guardrails: data that may not leave is removed before it goes to a partner's agent", () => {
  withPolicy({ name: "Data boundary", effect: "redact", scope: { ops: ["partner.request"] }, data: ["phone", "email", "customers"] }, () => {
    const r = guardrails.screen("Call Khalid on +974 5512 3456 or khalid@qnbn.example. Ooredoo and the Ministry of Interior are down; Gulf FiberWorks, please send a crew.", { customers: ["Ooredoo", "Ministry of Interior", "Gulf FiberWorks"], keep: ["Gulf FiberWorks"] });
    assert.doesNotMatch(r.text, /5512|khalid@|Ooredoo|Ministry of Interior/);
    assert.match(r.text, /Gulf FiberWorks/, "the partner's own name stays");
    assert.deepEqual(r.removed.map((x) => x.kind).sort(), ["customers", "customers", "email", "phone"]);
    assert.ok(r.policies.length >= 1);
  });
});

test("guardrails: a policy is checked like a form (known operations, numbers, hours, data to redact)", () => {
  assert.throws(() => checkPolicy({ name: "x", effect: "ask", scope: { ops: ["no.such"] } }, OP_KEYS), /Unknown operation/);
  assert.throws(() => checkPolicy({ name: "x", effect: "maybe" }, OP_KEYS), /Choose what the guardrail does/);
  assert.throws(() => checkPolicy({ name: "x", effect: "ask", when: { window: { from: "25:00", to: "06:00" } } }, OP_KEYS), /HH:MM/);
  assert.throws(() => checkPolicy({ name: "x", effect: "redact", data: [] }, OP_KEYS), /which data/);
  const ok = checkPolicy({ name: "Fine", effect: "deny", scope: { ops: ["rate.change"], agents: ["nobody"] }, when: { amountOver: "15" } }, OP_KEYS);
  assert.deepEqual(ok.scope, { ops: ["rate.change"], agents: [] });
  assert.equal(ok.when.amountOver, 15);
});

test("agent mesh: partner agents publish A2A cards and answer only their partners, only message/send", async () => {
  const card = agentMesh.card("gulf-fiberworks");
  assert.equal(card.preferredTransport, "JSONRPC");
  assert.ok(card.skills.length >= 2 && card.url.endsWith("/a2a/partners/gulf-fiberworks"));
  assert.equal(agentMesh.card("nobody"), null);
  const message = { kind: "message", role: "user", messageId: "m1", parts: [{ kind: "text", text: "Which crew is free?" }] };
  const noKey = await agentMesh.handle("gulf-fiberworks", { jsonrpc: "2.0", id: 1, method: "message/send", params: { message } }, null);
  assert.equal(noKey.status, 401);
  assert.equal(noKey.body.error.code, -32003);
  const { MESH_KEY_FOR_TESTS: key } = await import("../server/agent-mesh.js");
  const wrong = await agentMesh.handle("gulf-fiberworks", { jsonrpc: "2.0", id: 2, method: "tasks/get", params: {} }, `Bearer ${key}`);
  assert.equal(wrong.body.error.code, -32601);
  const empty = await agentMesh.handle("gulf-fiberworks", { jsonrpc: "2.0", id: 3, method: "message/send", params: { message: { ...message, parts: [] } } }, `Bearer ${key}`);
  assert.equal(empty.body.error.code, -32602);
  // With no model configured the partner answers from its own facts: still a well-formed A2A task.
  const ok = await agentMesh.handle("gulf-fiberworks", { jsonrpc: "2.0", id: 4, method: "message/send", params: { message } }, `Bearer ${key}`);
  assert.equal(ok.status, 200);
  assert.equal(ok.body.result.kind, "task");
  assert.equal(ok.body.result.status.state, "completed");
  assert.ok(ok.body.result.status.message.parts[0].text.length > 10);
  assert.equal(ok.body.result.artifacts[0].parts[0].kind, "data");
});

test("decision room: service credits follow the cut's own curve, interpolated between its points", () => {
  const curve = { "4h": 10_000, "8h": 30_000, "12h": 50_000, "24h": 130_000 };
  assert.equal(creditsAt(curve, 0), 0);
  assert.equal(creditsAt(curve, 2), 5_000);
  assert.equal(creditsAt(curve, 4), 10_000);
  assert.equal(creditsAt(curve, 6), 20_000);
  assert.equal(creditsAt(curve, 18), 90_000);
  assert.equal(creditsAt(curve, 30), 130_000, "capped at the 24-hour figure");
});

test("telecom tools: clients are found by ID, name or short name; the CRM tool says when Dynamics 365 is not connected", async () => {
  assert.equal(findClient("Ooredoo")?.short, "Ooredoo");
  assert.match(findClient("hamad medical")?.name ?? "", /Hamad Medical/);
  assert.equal(findClient(""), null);
  const refs = [];
  const ctx = { cite: (c) => refs.push(c), data: (t, m) => String(t ?? "").slice(0, m), remaining: () => 30_000 };
  const r = await TELECOM_HANDLERS.query_crm({ action: "cases" }, ctx);
  if (!process.env.D365_SERVICE_URL) assert.match(r.error, /not connected/);
  const q = await TELECOM_HANDLERS.query_network({ view: "quote", product: "P2P-2", distance_km: 12, connections: 3 }, ctx);
  assert.equal(q.output.mrc, 42_300 + 2 * 13_700, "12 km is in the 10-20 km band: the first link, then two more at the multi price");
  assert.ok(refs.length >= 1);
});
