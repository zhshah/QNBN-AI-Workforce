// Guardrails, the impact before and the reason after: before a policy is added it says what it would change (the agents
// and operations whose verdict it tightens, the designed processes' steps and the missions running now it would step
// into, how often it would have stepped in over the last week), and whatever a guardrail refuses names it: the API
// error, the mission step and its ledger entry, the plan and the AI Orchestrator's refusal to run it. Nothing here
// reaches Azure or the model: every store is a temporary file, the processes and missions are stubs or in memory.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { EventEmitter } from "node:events";

for (const [key, value] of Object.entries({ ACS_ENDPOINT: "https://acs.example.invalid", VOICELIVE_ENDPOINT: "https://ai.example.invalid", EMBEDDING_ENDPOINT: "https://ai.example.invalid", SEARCH_ENDPOINT: "https://search.example.invalid", CHAT_DEPLOYMENT: "" })) process.env[key] ??= value;
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "guardrails-impact-"));
const file = (name) => path.join(scratch, name);
Object.assign(process.env, {
  NOC_DATA_DIR: scratch,
  QNBN_FILE: file("qnbn.json"),
  QNBN_INVENTORY_FILE: file("inventory.json"),
  FORESIGHT_FILE: file("foresight.json"),
  BTWIN_FILE: file("btwin.json"),
  ACCESS_FILE: file("access.json"),
  AGENT_ACCESS_FILE: file("agent-access.json"),
  GUARDRAILS_FILE: file("guardrails.json"),
  HUMAN_LOOP_FILE: file("human-loop.json"),
  SIGNAL_HUB_FILE: file("signal-hub.json"),
  TMF_FILE: file("tmf.json"),
  LEADS_FILE: file("leads.json"),
  COPILOT_FILE: file("copilot.json"),
  ORCHESTRATOR_FILE: file("orchestrator.json"),
  D365_OUTBOX_FILE: file("outbox.json"),
  D365_RECORDS_FILE: file("records.json"),
  D365_SERVICE_URL: "",
  D365_SALES_URL: "",
  D365_READ_URL: "",
});
process.on("exit", () => fs.rmSync(scratch, { recursive: true, force: true }));

const { industry } = await import("../server/industry.js");
const realActive = industry.active;
industry.active = () => industry.pack("hospitality");
const { AGENTS } = await import("../server/personas.js");
const { guardrails, guardrailError } = await import("../server/guardrails.js");
const { agentAccess, OPERATION } = await import("../server/agent-access.js");
const { designer } = await import("../server/designer.js");
const { workflows } = await import("../server/workflows.js");
const { access, ruleFor } = await import("../server/access.js");
const { cleanPlan, evaluate, orchestrator } = await import("../server/orchestrator.js");
const { default: registerImpact, policyImpact } = await import("../server/routes/guardrails-impact.js");

const DAY = 86_400_000;
const ago = (days) => new Date(Date.now() - days * DAY).toISOString();
const amira = AGENTS.finance.name;
const layla = AGENTS.concierge.name;
const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const real = { editionScenarios: designer.editionScenarios, list: workflows.list, effective: access.effective, check: access.check };
after(() => {
  Object.assign(designer, { editionScenarios: real.editionScenarios });
  Object.assign(workflows, { list: real.list });
  Object.assign(access, { effective: real.effective, check: real.check });
  industry.active = realActive;
});

const approval = (id, agent, amount, extra = {}) => ({ id, type: "approval", agent, title: `Approve ${id}`, op: "po.approve", amount, signOff: false, ...extra });
const hire = { id: "SC-HIRE01", name: "Emergency generator hire", leadAgent: "finance", steps: [approval("s1", "finance", 80_000), approval("s2", "finance", 20_000), { id: "s3", type: "email", agent: "finance", to: "c_x", subject: "Hire booked", message: "Booked" }, approval("s4", "finance", null, { op: "po.request", amountFrom: "Quote", signOff: true })] };
const welcome = { id: "SC-WELCOME", name: "VIP welcome", leadAgent: "concierge", steps: [approval("s1", "concierge", 90_000), { id: "s2", type: "call", agent: "concierge", contact: "c_x", title: "Call the guest" }] };
const mission = (id, status, extra = {}) => ({ id, type: "custom", title: `Mission ${id}`, lead: "finance", status, statusText: status, steps: [], calls: [], data: { scenario: hire, visits: [], log: [] }, createdAt: ago(1), ...extra });

test("before it is added, a policy says which agents, operations, processes and running missions it changes, and how often it would have stepped in", () => {
  designer.editionScenarios = () => [hire, welcome];
  workflows.list = () => [
    // Running: its first step is done and the second running; the quote's approval (s4) is still to come.
    mission("WF-RUN001", "working", { steps: [{ key: "s1", status: "done" }, { key: "s2", status: "running" }], data: { scenario: hire, visits: [{ key: "s1", stepId: "s1" }, { key: "s2", stepId: "s2" }], log: [] } }),
    // Finished two days ago: its QAR 80,000 approval would have been refused, its email not; one approval is too old.
    mission("WF-DONE01", "completed", { data: { scenario: hire, visits: [], log: [{ stepId: "s1", type: "approval", title: "Approve s1", result: "approved", at: ago(2) }, { stepId: "s3", type: "email", title: "Email", result: "sent", at: ago(2) }, { stepId: "s1", type: "approval", title: "Approve s1", result: "approved", at: ago(10) }] } }),
  ];
  // A purchase order Amira asked a person about yesterday (outside any designed process).
  agentAccess.log({ agent: "finance", op: "po.request", outcome: "asked", what: "raise a QAR 70,000 purchase order", amount: 70_000, requestId: "AR-TEST01" });

  const draft = { name: "Large spend is a person's decision", text: "Agents never approve or raise purchase orders above QAR 50,000: a person does it.", effect: "deny", scope: { ops: ["po.approve", "po.request"], agents: ["finance", "concierge"] }, when: { amountOver: 50_000 } };
  const impact = policyImpact({ policy: draft });
  assert.deepEqual(impact.agents.map((a) => [a.name, a.ops]), [[amira, ["po.approve", "po.request"]]], `${layla} may not spend at all: nothing changes for her`);
  assert.ok(impact.notes.some((n) => n.startsWith(`Nothing changes for ${layla}`)));
  assert.deepEqual(impact.operations.map((o) => o.label), [OPERATION["po.approve"].label, OPERATION["po.request"].label]);
  assert.deepEqual(
    impact.processes.map((p) => [p.id, p.steps.map((s) => [s.step, s.mode])]),
    [["SC-HIRE01", [["s1", "deny"], ["s4", "ask"]]]],
    "the QAR 80,000 approval is refused, the quote known only when it runs goes to the person who signs it off; QAR 20,000 and the email are untouched",
  );
  assert.deepEqual(impact.missions.map((m) => [m.id, m.steps.map((s) => s.step)]), [["WF-RUN001", ["s4"]]]);
  assert.deepEqual([impact.history.basis, impact.history.times], ["replay", 2]);
  assert.equal(impact.summary, "This policy will impact: 1 agent · 2 operations · 1 process · 1 mission running now · would have stepped in 2 times in the last 7 days");

  // Once it is in force, the same question is answered from its own ledger; the page asks for every policy at once.
  const p = guardrails.add(draft, { by: "Test", opKeys: Object.keys(OPERATION) });
  try {
    assert.equal(policyImpact({ id: p.id }).summary, "This policy impacts: 1 agent · 2 operations · 1 process · 1 mission running now · stepped in 0 times in the last 7 days");
    agentAccess.decide("finance", "po.approve", { amount: 60_000, context: { what: "approve the generator hire" } });
    assert.equal(policyImpact({ id: p.id }).history.times, 1);
    const routes = {};
    registerImpact({ post: (route, handler) => (routes[route] = handler) }, { errorRoute: (handler) => handler });
    const { impacts } = routes["/api/guardrails/impact"]({ body: { ids: [p.id, "GR-NOSUCH"] } });
    assert.deepEqual(Object.keys(impacts), [p.id]);
    assert.equal(ruleFor("POST", "/api/guardrails/impact").permission, "view.operations");
  } finally {
    guardrails.remove(p.id, { by: "Test" });
  }
});

/** The process engine's surface its access gate uses, in memory; the gate and its refusal are the real ones. */
class Engine extends EventEmitter {
  items = new Map();
  permitted = Object.getPrototypeOf(workflows).permitted;
  blocked = Object.getPrototypeOf(workflows).blocked;
  get(id) {
    return this.items.get(id) ?? null;
  }
  async update(id, mutate) {
    const next = structuredClone(this.items.get(id));
    if (mutate(next) === false) return null;
    this.items.set(id, next);
    return next;
  }
  step(w, key, patch) {
    const s = w.steps.find((x) => x.key === key);
    if (s) Object.assign(s, patch);
  }
}

test("a guardrail's refusal names it: the API error, the mission step and its ledger entry, the plan and the AI Orchestrator's refusal to run it", async () => {
  const p = guardrails.add({ name: "Agents never approve spend above QAR 100,000", text: "Spend above QAR 100,000 is never approved by an AI agent: a person does it.", effect: "deny", scope: { ops: ["po.approve"] }, when: { amountOver: 100_000 } }, { by: "Test", opKeys: Object.keys(OPERATION) });
  const named = `Blocked by the guardrail “${p.name}” (${p.id}): Spend above QAR 100,000 is never approved by an AI agent: a person does it (QAR 150,000 is above QAR 100,000)`;
  const ref = { id: p.id, name: p.name, effect: "deny" };
  try {
    const v = agentAccess.decide("finance", "po.approve", { amount: 150_000 });
    const error = guardrailError(v);
    assert.equal(error.message, named);
    assert.equal(error.status, 403);
    assert.deepEqual(error.guardrail, ref);

    const engine = new Engine();
    engine.items.set("WF-GR0001", { id: "WF-GR0001", status: "working", statusText: "Working", steps: [{ key: "s1", title: "Approve the generator hire", status: "running" }], calls: [], data: {} });
    const gate = await engine.permitted("WF-GR0001", { agent: "finance", op: "po.approve", amount: 150_000, what: "approve the generator hire", step: "s1" });
    assert.equal(gate.ok, false);
    assert.equal(gate.text, `${named} · ${amira} may not approve the generator hire`);
    assert.deepEqual(gate.guardrail, ref);
    const w = engine.get("WF-GR0001");
    assert.deepEqual([w.steps[0].status, w.steps[0].detail, w.steps[0].guardrail], ["failed", gate.text, ref]);
    assert.deepEqual(w.access.blocked[0].guardrail, ref);
    const entry = guardrails.view().ledger.find((e) => e.missionId === "WF-GR0001");
    assert.deepEqual([entry.policy, entry.mode, entry.reason], [ref, "deny", `Guardrail “${p.name}” (${p.id}): QAR 150,000 is above QAR 100,000`]);
    assert.deepEqual(agentAccess.events().find((e) => e.missionId === "WF-GR0001").guardrail, ref, "the agents' enforcement log names it too");

    const me = { kind: "signed-in", id: "test-guardrails", name: "Test Person", upn: "test@example.invalid", user: null, permissions: ["missions.start", "missions.approve", "view.operations"] };
    access.effective = (identity) => ({ roles: [], permissions: new Set(identity.permissions ?? []), all: false, approvalLimit: null });
    access.check = (identity, permission) => (permission === null || identity.permissions?.includes(permission) ? { ok: true } : { ok: false, reason: "missing", message: `missing ${permission}` });
    const hireStep = { type: "approval", agent: "finance", title: "Approve the generator hire", op: "po.approve", amount: 150_000, sign_off: false };
    const plan = evaluate(cleanPlan({ title: "Hire the standby generator", summary: "Hire it for the weekend", lead_agent: "finance", steps: [hireStep] }), me);
    assert.equal(plan.steps[0].verdict.status, "blocked");
    assert.match(plan.steps[0].verdict.reasons[0], new RegExp(`^${amira} may not: blocked by the guardrail “${escape(p.name)}” \\(${p.id}\\): Spend above`));
    assert.deepEqual(plan.steps[0].verdict.guardrails, [ref]);
    assert.deepEqual(plan.verdict.guardrails, [ref]);
    // Signed off by a person, the same spend is that person's decision: still named.
    const signed = evaluate(cleanPlan({ title: "Hire the standby generator", lead_agent: "finance", steps: [{ ...hireStep, sign_off: true }] }), me);
    assert.equal(signed.steps[0].verdict.status, "approval");
    assert.match(signed.steps[0].verdict.reasons[0], new RegExp(`signs off QAR 150,000: the guardrail “${escape(p.name)}” \\(${p.id}\\)`));
    assert.deepEqual(signed.steps[0].verdict.guardrails, [{ ...ref, effect: "ask" }]);

    const thread = orchestrator.create(me);
    Object.assign(thread, { plan: { ...plan, version: 1 }, status: "proposed" });
    await assert.rejects(orchestrator.confirm(thread.id, me, { version: 1 }), (e) => {
      assert.equal(e.status, 403);
      assert.match(e.message, new RegExp(`^You can't run this plan as it is: Step 1 \\(Approve the generator hire\\): ${amira} may not: blocked by the guardrail “${escape(p.name)}” \\(${p.id}\\)`));
      assert.deepEqual(e.guardrail, ref);
      return true;
    });
  } finally {
    guardrails.remove(p.id, { by: "Test" });
  }
});
