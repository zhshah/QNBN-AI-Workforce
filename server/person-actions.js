import { AGENTS } from "./personas.js";
import { access, ruleFor } from "./access.js";
import { agentAccess } from "./agent-access.js";
import { approvers, samePerson, typeOfDecision, typeOfRequest } from "./approvers.js";
import { autonomy } from "./autonomy.js";
import { workflows } from "./workflows.js";
import { buildJob } from "./job-board.js";

/**
 * What a person decides or gives the AI agents, the same from the console and from Microsoft Teams: checked against the
 * person's roles in Access management (the route table's permission and amount) and the designated approvers (never
 * one's own request), done by the engine, then audited.
 */

const VIA = { teams: " in Microsoft Teams", copilot: " in Microsoft 365 Copilot", "copilot-studio": " in Copilot Studio", agent365: " through Agent 365", mcp: " through an MCP client", a2a: " by another AI agent (A2A)", signal: " on a signal from a connected system" };
const qar = (n) => `QAR ${Math.round(n).toLocaleString("en-US")}`;
const whoOf = (identity) => ({ id: identity.id ?? null, upn: identity.upn ?? null });

/** Throws a 403 refusal (as the console shows it) unless `identity` may make this request. */
function allow(identity, method, path) {
  const rule = ruleFor(method, path);
  const verdict = access.check(identity, rule.permission, { amount: rule.amount });
  if (!verdict.ok) throw Object.assign(new Error(verdict.message), { status: 403, denied: true, action: rule.label, reason: verdict.reason });
}

/** Throws a 403 unless `identity` is among the designated approvers of this kind (and did not ask for it), or is the person a plan named. */
function nominated(identity, type, requester = null, nominee = null, action = "Approve or reject") {
  // Under "View as" the person at the keyboard is the presenter (or the signed-in account): they may not approve their own request either.
  const behind = [identity.kind === "view-as" && identity.presenter, identity.signedInAs && { upn: identity.signedInAs }].filter(Boolean);
  if (requester && behind.some((p) => samePerson(p, requester))) throw Object.assign(new Error("You asked for this, so someone else has to approve it (separation of duties)."), { status: 403, denied: true, action, reason: "requester" });
  const verdict = approvers.mayDecide(identity, { type, requester, nominee });
  if (!verdict.ok) throw Object.assign(new Error(verdict.message), { status: 403, denied: true, action, reason: verdict.reason });
}

/** The kind of approval an open mission decision is, who asked for it (a person, for a rate change) and who a plan named to decide it. */
export function missionApproval(w) {
  const open = w?.access?.pending?.[0] ? agentAccess.get(w.access.pending[0].id) : null;
  if (open?.status === "pending") return { type: typeOfRequest(open), requester: open.payload?.requester ?? null, nominee: open.payload?.nominee ?? null };
  return { type: w?.data?.po ? "purchases" : "other", requester: null, nominee: null };
}

/** The person giving work, for the lead agent's job rules: their name and roles. */
export function operatorFor(identity) {
  return { name: identity.name, roles: access.effective(identity).roles.map((r) => ({ id: r.role.id, name: r.role.name })) };
}

/** Approve, reject (or another action) on a mission: an agent's open request first, else the playbook's own decision. */
export async function decideMission(identity, id, action, { comment = "", via = "app" } = {}) {
  allow(identity, "POST", `/api/workflows/${id}/actions/${action}`);
  const before = workflows.get(id);
  if (!before) throw Object.assign(new Error("Workflow not found"), { status: 404 });
  if (["approve", "reject"].includes(action)) {
    const { type, requester, nominee } = missionApproval(before);
    nominated(identity, type, requester, nominee);
  }
  const amount = before.access?.pending?.[0]?.amount ?? before.data?.po?.total ?? null;
  const workflow = await workflows.act(id, action, { comment: String(comment ?? "").slice(0, 300), by: identity.name, via, who: whoOf(identity) });
  if (!workflow) throw Object.assign(new Error("That step is not available for this workflow right now."), { status: 409 });
  const verb = { approve: "Approved", reject: "Rejected", no_show: "Recorded a no-show on" }[action];
  if (verb) access.audit(identity, { category: "approval", action: `${verb} a mission${VIA[via] ?? ""}`, target: `${workflow.id} · ${workflow.title}`, detail: amount != null && action !== "no_show" ? qar(amount) : "" });
  return workflow;
}

/** An AI agent's "ask a person" request, approved or declined; a person's task marked done (or not). */
export async function decideAgentRequest(identity, id, approve, { via = "app", comment = null } = {}) {
  allow(identity, "POST", `/api/access/requests/${id}/${approve ? "approve" : "deny"}`);
  const open = agentAccess.get(id);
  if (open) nominated(identity, typeOfRequest(open), open.payload?.requester ?? null, open.payload?.nominee ?? null);
  const r = await agentAccess.decideRequest(id, approve, identity.name, { via, comment, who: whoOf(identity) });
  if (r.payload?.task) access.audit(identity, { category: "approval", action: `${approve ? "Marked a person's task done" : "Marked a person's task as not done"}${VIA[via] ?? ""}`, target: `${r.payload.task.assignee} · ${r.payload.task.title}`, detail: `${r.agentName} handed it over${r.missionId ? ` · ${r.missionId}` : ""}` });
  else access.audit(identity, { category: "approval", action: `${approve ? "Approved an AI agent's request" : "Declined an AI agent's request"}${VIA[via] ?? ""}`, target: `${r.agentName} · ${r.opLabel}`, detail: `${r.what}${r.amount != null ? ` · ${qar(r.amount)}` : ""}` });
  return r;
}

/** An autonomous decision the policy sent to a person, approved or declined. */
export async function decideAutonomy(identity, id, approve, { via = "app" } = {}) {
  allow(identity, "POST", `/api/autonomy/decisions/${id}/${approve ? "approve" : "decline"}`);
  const open = autonomy.decisions().find((d) => d.id === id);
  if (open) nominated(identity, typeOfDecision(open));
  const decision = await autonomy.decide(id, approve, identity.name, { via });
  access.audit(identity, { category: "approval", action: `${approve ? "Approved an autonomous decision" : "Declined an autonomous decision"}${VIA[via] ?? ""}`, target: `${decision.agentName} · ${decision.title}`, detail: decision.costQar ? qar(decision.costQar) : "" });
  return decision;
}

/** A job given to an AI agent: checked (400 with every problem), then started under the agent's job rules (403/409). */
export async function assignJob(identity, key, body, { via = "app" } = {}) {
  allow(identity, "POST", `/api/agents/${key}/jobs`);
  const { type, input, job } = buildJob(key, body ?? {});
  // The mission remembers where the job was given (Teams shows on its "Job assigned" line).
  const w = await workflows.asOperator(operatorFor(identity), () => workflows.start(type, input), via === "app" ? job : { ...job, via });
  if (!w.assigned) throw Object.assign(new Error(`${w.title} is already running (${w.id}): open it in the mission ledger`), { status: 409 });
  access.audit(identity, { category: "job", action: `Assigned a job to an AI agent${VIA[via] ?? ""}`, target: `${AGENTS[w.lead]?.name ?? w.lead} · ${job.label}`, detail: [w.id, job.subject?.name, job.priority !== "normal" && `${job.priority} priority`, job.due && `due ${job.due}`].filter(Boolean).join(" · ") });
  return w;
}
