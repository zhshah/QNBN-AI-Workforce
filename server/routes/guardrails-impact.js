import { addRules } from "../access.js";
import { agentAccess, OPERATIONS } from "../agent-access.js";
import { agentIdentity } from "../agent-identity.js";
import { agentMesh } from "../agent-mesh.js";
import { approvalFor } from "../d365-records.js";
import { designer } from "../designer.js";
import { dataIn, guardrails } from "../guardrails.js";
import { AGENTS } from "../personas.js";
import { RECORD_ACTIONS, settleCredit } from "../qnbn-actions.js";
import { workflows } from "../workflows.js";

/**
 * Guardrails: what a policy would impact, said before it is added or switched on, and on each policy in force. What it
 * changes is decided by server/guardrails.js (impact()); this gathers the facts it weighs: each agent's own permissions,
 * the designed processes, the missions running now and those of the last days, the agents' enforcement log and the
 * messages they sent to partners' agents.
 */

addRules({ changing: [["POST", /^\/api\/guardrails\/impact$/, "view.operations", "Guardrails: what a policy would impact"]] });

const DAYS = 7;
const DAY = 86_400_000;
const FINAL = new Set(["completed", "rejected", "cancelled"]);
// A visit of a step that has run its course.
const SETTLED = new Set(["done", "failed", "skipped", "preview"]);
// The operation each kind of designed step does under the agents' permissions (server/playbooks/custom.js).
const STEP_OP = { call: "call.outbound", email: "email.send", whatsapp: "whatsapp.send", sms: "sms.send", partner: "partner.request", d365: "crm.write", human: "handoff.start", subprocess: "handoff.start" };
const EACH_OP = { email: "email.send", sms: "sms.send", whatsapp: "whatsapp.send", task: "crm.write", note: "crm.write" };
const STEP_WORD = { call: "Call", email: "Email", whatsapp: "WhatsApp message", sms: "SMS", partner: "Request to a partner's agent", d365: "Dynamics 365 task", record: "QNBN's records", human: "A person's task", approval: "Approval", each: "A message to each record", vendor: "Work order for a vendor", subprocess: "Sub-process", d365record: "Dynamics 365 record" };

function safe(fn, fallback) {
  try {
    return fn();
  } catch (error) {
    console.warn("[guardrails] impact:", error.message);
    return fallback;
  }
}

/**
 * What one step of a designed process does under the agents' permissions: [{ agent, op, amount }], with `amountLater`
 * when the amount is only known as it runs and `signOff` when a person signs it off (as the engine asks them).
 */
export function stepActions(step, scenario) {
  const agent = AGENTS[step.agent] ? step.agent : scenario.leadAgent;
  const one = (op, more = {}) => (op ? [{ agent, op, amount: null, ...more }] : []);
  if (step.type === "approval") return one(step.op, { amount: step.amount ?? null, amountLater: step.amount == null && Boolean(step.amountFrom), signOff: Boolean(step.signOff) });
  if (step.type === "record") {
    const settle = step.record?.action === "dispute.settle";
    const credit = settle ? safe(() => settleCredit(step.record), null) : null;
    return one(RECORD_ACTIONS[step.record?.action]?.agentOp, { amount: credit, amountLater: settle && credit == null });
  }
  if (step.type === "d365record") {
    const gate = safe(() => approvalFor({ table: step.table, op: step.op, fields: step.fields }), null);
    return one("crm.write", { amount: gate?.amount ?? null, amountLater: Boolean(gate?.amountFrom), signOff: Boolean(gate) });
  }
  if (step.type === "each") return one(EACH_OP[step.channel]);
  if (step.type === "vendor") return one(step.workOrder ? "crm.write" : null);
  return one(STEP_OP[step.type]);
}

const titleOf = (step) => step.title || (step.subject ? `Email: ${step.subject}` : (STEP_WORD[step.type] ?? step.type));

/** The actions of a process's steps (those `keep` keeps), numbered as its steps. */
function processActions(scenario, keep = () => true) {
  return (scenario.steps ?? []).flatMap((step, i) => (keep(step) ? stepActions(step, scenario).map((a) => ({ ...a, step: step.id, n: i + 1, title: titleOf(step) })) : []));
}

const scenarioOf = (w) => (w.type === "custom" && w.data?.scenario ? { ...w.data.scenario, leadAgent: w.data.scenario.leadAgent ?? w.lead } : null);

/** What a running mission may still do: its designed steps that have not run their course, or its calls still to be placed. */
function stillToDo(w) {
  const scenario = scenarioOf(w);
  if (!scenario) return (w.calls ?? []).filter((c) => ["held", "queued"].includes(c.status)).map((c) => ({ agent: c.agent, op: "call.outbound", amount: null, title: c.title }));
  const runs = new Map();
  for (const v of w.data.visits ?? []) runs.set(v.stepId, [...(runs.get(v.stepId) ?? []), w.steps.find((s) => s.key === v.key)?.status]);
  const done = (step) => Boolean(runs.get(step.id)?.length) && runs.get(step.id).every((status) => SETTLED.has(status));
  return processActions(scenario, (step) => !done(step));
}

/**
 * The agents' actions since `since`, newest first, for a draft to be replayed against: what designed missions' steps
 * did and other missions' calls, the enforcement log (each request once) and the messages sent to partners' agents.
 */
function recentActions(list, since) {
  const out = [];
  const designed = new Set();
  for (const w of list) {
    const scenario = scenarioOf(w);
    if (scenario) {
      designed.add(w.id);
      const byId = new Map((scenario.steps ?? []).map((s) => [s.id, s]));
      for (const e of w.data.log ?? []) {
        const step = e.stepId ? byId.get(e.stepId) : null;
        if (!step || !(Date.parse(e.at) >= since)) continue;
        for (const a of stepActions(step, scenario)) out.push({ ...a, amountLater: false, at: e.at, mode: e.result === "blocked" ? "deny" : "allow", what: e.title ?? titleOf(step), missionId: w.id });
      }
      continue;
    }
    for (const c of w.calls ?? []) {
      const at = c.startedAt ?? (c.blocked ? c.createdAt : null);
      if (at && Date.parse(at) >= since) out.push({ agent: c.agent, op: "call.outbound", amount: null, at, mode: c.blocked ? "deny" : c.access === "approved" ? "ask" : "allow", what: c.title, missionId: w.id });
    }
  }
  const requests = new Set();
  for (const e of agentAccess.events()) {
    if (!(Date.parse(e.at) >= since) || e.practice || designed.has(e.missionId)) continue;
    if (e.requestId) {
      if (requests.has(e.requestId)) continue;
      requests.add(e.requestId);
    }
    out.push({ agent: e.agent, op: e.op, amount: e.amount ?? null, at: e.at, mode: e.outcome === "blocked" ? "deny" : "ask", what: e.what, missionId: e.missionId ?? null });
  }
  for (const x of agentMesh.exchanges({ limit: 500 })) {
    if (!(Date.parse(x.at) >= since)) continue;
    const kinds = [...new Set([...(x.removed ?? []).map((r) => r.kind), ...dataIn(x.original ?? x.text)])];
    out.push({ agent: x.from ?? null, op: "partner.request", amount: null, at: x.at, mode: "allow", screen: true, kinds, what: `${x.fromName ?? "An agent"} to ${x.partnerName ?? x.partner}`, missionId: x.missionId ?? null, threadId: x.threadId ?? null });
  }
  return out.sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
}

/** The facts impact() weighs, as they are now. */
export function impactFacts(now = Date.now()) {
  const list = safe(() => workflows.list(), []);
  return {
    operations: OPERATIONS,
    agents: Object.values(AGENTS).map((a) => ({ key: a.key, name: a.name, title: a.title ?? "" })),
    own: (agent, op, amount) => (agentIdentity.blocked(agent) ? "deny" : agentAccess.own(agent, op, amount).mode),
    processes: safe(() => designer.editionScenarios(), []).map((s) => ({ id: s.id, name: s.name, actions: safe(() => processActions(s), []) })),
    missions: list.filter((w) => !FINAL.has(w.status) && !w.data?.autopilot).map((w) => ({ id: w.id, title: w.title, status: w.status, statusText: w.statusText ?? null, lead: w.lead ?? null, actions: safe(() => stillToDo(w), []) })),
    recent: safe(() => recentActions(list, now - DAYS * DAY), []),
    days: DAYS,
    now,
  };
}

/** What a policy would impact: a draft (`{ policy }`, or the policy itself), or `{ id }` for one in force. */
export function policyImpact(input, facts = impactFacts()) {
  if (input?.id) return guardrails.impact({ id: String(input.id) }, facts);
  const draft = { ...(input?.policy ?? input ?? {}) };
  delete draft.id;
  return guardrails.impact(draft, facts);
}

export default function register(app, { errorRoute }) {
  // { policy } (a draft before it is added), { id } (one in force) or { ids: [...] } (each of the page's policies).
  app.post(
    "/api/guardrails/impact",
    errorRoute((req) => {
      const body = req.body ?? {};
      if (!Array.isArray(body.ids)) return policyImpact(body);
      const facts = impactFacts();
      const known = new Set(guardrails.list().map((p) => p.id));
      return { impacts: Object.fromEntries(body.ids.slice(0, 60).map(String).filter((id) => known.has(id)).map((id) => [id, policyImpact({ id }, facts)])) };
    }),
  );
}
