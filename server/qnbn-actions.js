// What an AI agent may do to QNBN's records inside a confirmed plan or a designed process (Telecommunications):
// register and move complaints, notify and settle billing disputes, request and decide central office access, move
// planned works, open trouble tickets and move service orders. Each action names the agent permission it needs (its
// own permissions in Access management · AI agents) and the person's (who confirms the plan); QNBN's own rules (the
// framework agreement's 30-day dispute window, access only where the client has equipment) still apply when it runs.
import { qnbn } from "./qnbn.js";
import { COMPLAINT_CATEGORIES, SEVERITIES } from "./qnbn-commercial.js";
import { PARTS, qnbnInventory, WAREHOUSES } from "./qnbn-inventory.js";

export const RECORD_ACTIONS = {
  "complaint.open": { label: "Register a complaint", agentOp: "crm.write", person: "missions.start", needs: ["client", "subject"], capture: "Complaint" },
  "complaint.update": { label: "Move a complaint on", agentOp: "crm.write", person: "missions.manage", needs: ["id", "step"], capture: "Complaint status" },
  "dispute.raise": { label: "Notify a billing dispute", agentOp: "crm.write", person: "missions.start", needs: ["id", "amount"], capture: "Dispute" },
  "dispute.update": { label: "Move a billing dispute on", agentOp: "crm.write", person: "missions.manage", needs: ["id", "step"], capture: "Dispute status" },
  "dispute.settle": { label: "Settle a billing dispute", agentOp: "fee.waive", person: "missions.approve", needs: ["id"], capture: "Credit note" },
  "access.request": { label: "Request central office access", agentOp: "crm.write", person: "missions.start", needs: ["client", "site"], capture: "Access request" },
  "access.decide": { label: "Decide central office access", agentOp: "crm.write", person: "missions.approve", needs: ["id"], capture: "Access decision" },
  "works.reschedule": { label: "Move planned works", agentOp: "crm.write", person: "missions.manage", needs: ["id"], capture: "New works window" },
  "ticket.open": { label: "Open a trouble ticket", agentOp: "crm.write", person: "missions.start", needs: ["service", "subject"], capture: "Ticket" },
  "order.advance": { label: "Move a service order on", agentOp: "crm.write", person: "missions.manage", needs: ["id"], capture: "Order stage" },
  // Spare parts (kept live in Dynamics 365): reserve the nearest one, issue it to the engineer, move or reorder.
  "part.reserve": { label: "Reserve a spare part", agentOp: "crm.write", person: "missions.start", needs: ["sku"], capture: "Reservation" },
  "part.issue": { label: "Issue a reserved part to an engineer", agentOp: "crm.write", person: "missions.start", needs: ["id"], capture: "Part issued" },
  "part.transfer": { label: "Move a part between stores", agentOp: "crm.write", person: "missions.manage", needs: ["sku", "warehouse", "to"], capture: "Transfer" },
  "part.reorder": { label: "Order a part from its vendor", agentOp: "po.request", person: "missions.start", needs: ["sku"], capture: "Purchase order" },
};
export const RECORD_STEPS = { complaint: ["acknowledge", "investigate", "await", "resolve", "close", "escalate", "reopen"], dispute: ["investigate", "joint", "escalate", "refer"] };
const RELATED = { TT: "ticket", SO: "order", MI: "incident", INV: "invoice", PW: "work", AR: "access", QN: "service" };
const FIELDS = [["id", 30], ["client", 80], ["contact", 80], ["channel", 80], ["category", 20], ["severity", 10], ["subject", 200], ["text", 1500], ["reason", 120], ["site", 40], ["decision", 10], ["outcome", 40], ["root_cause", 200], ["compensation", 160], ["service", 30], ["priority", 3], ["step", 20], ["related", 30], ["sku", 40], ["warehouse", 10], ["to", 10], ["engineer", 80]];
const line = (v, max) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, max);
const qar = (n) => `QAR ${Math.round(Number(n) || 0).toLocaleString("en-US")}`;

/**
 * The credit a dispute.settle step gives: the amount every approval limit and guardrail is checked against, also when
 * the step leaves it out (then the disputed amount, half of it when partly upheld, nothing when the charges stand).
 */
export function settleCredit(r) {
  if (r?.action !== "dispute.settle") return null;
  if (r.outcome === "Charges confirmed") return 0;
  if (r.amount != null && r.amount !== "") return Number(r.amount);
  const d = r.id ? qnbn.dispute(String(r.id)) : null;
  return d ? Math.round((r.outcome === "Partly upheld" ? d.amount / 2 : d.amount) * 100) / 100 : null;
}

/** A record step's fields, cleaned (unknown fields dropped, text clipped). */
export function cleanRecord(r = {}) {
  const out = { action: RECORD_ACTIONS[r?.action] ? r.action : "complaint.open" };
  for (const [key, max] of FIELDS) {
    const value = line(r?.[key], max);
    if (value) out[key] = value;
  }
  for (const key of ["amount", "days", "qty"]) if (r?.[key] !== null && r?.[key] !== "" && Number.isFinite(Number(r?.[key]))) out[key] = Number(r[key]);
  return out;
}

/** What stops a record step before it runs: an unknown action or record, a missing field, a step that does not exist. */
export function recordProblems(r) {
  const a = RECORD_ACTIONS[r?.action];
  if (!a) return [`Unknown record action ${r?.action ?? ""}`];
  const problems = a.needs.filter((k) => r[k] == null || r[k] === "").map((k) => `${a.label} needs ${k === "id" ? "the record's ID" : k}`);
  const placeholder = (v) => /\{[^}]+\}/.test(String(v ?? ""));
  const part = r.action.startsWith("part.");
  if (r.id && !part && !placeholder(r.id) && !qnbn.entity(r.id)) problems.push(`${r.id} is not one of QNBN's records`);
  if (part && r.sku && !placeholder(r.sku) && !qnbnInventory.find(r.sku)) problems.push(`${r.sku} is not a part in QNBN's catalogue (${PARTS.map((p) => p.sku).join(", ")})`);
  for (const key of ["warehouse", "to"]) if (part && r[key] && !placeholder(r[key]) && !WAREHOUSES.some((w) => w.id === r[key])) problems.push(`${r[key]} is not one of QNBN's stores (${WAREHOUSES.map((w) => w.id).join(", ")})`);
  if (r.service && !placeholder(r.service) && !qnbn.entity(`service:${r.service}`)) problems.push(`${r.service} is not a QNBN service`);
  if (r.client && !placeholder(r.client) && !qnbn.client(r.client)) problems.push(`${r.client} is not a QNBN client`);
  if (r.category && !COMPLAINT_CATEGORIES[r.category]) problems.push(`Unknown complaint category ${r.category} (use ${Object.keys(COMPLAINT_CATEGORIES).join(", ")})`);
  if (r.severity && !SEVERITIES.includes(r.severity)) problems.push(`Severity is one of ${SEVERITIES.join(", ")}`);
  if (r.action === "complaint.update" && r.step && !RECORD_STEPS.complaint.includes(r.step)) problems.push(`A complaint moves with ${RECORD_STEPS.complaint.join(", ")}`);
  if (r.action === "dispute.update" && r.step && !RECORD_STEPS.dispute.includes(r.step)) problems.push(`A billing dispute moves with ${RECORD_STEPS.dispute.join(", ")} (settling it is dispute.settle)`);
  if (r.action === "dispute.settle") {
    // The credit must be known when the plan is checked, so the approval limits and guardrails see it.
    const d = r.id && !placeholder(r.id) ? qnbn.dispute(String(r.id)) : null;
    if (!r.id || placeholder(r.id)) problems.push("Settle a billing dispute that exists now, by its ID (BD-…)");
    else if (d && !d.open) problems.push(`${r.id} is already settled (${d.outcome ?? d.status})`);
    else if (d && r.amount != null && Number(r.amount) > d.amount) problems.push(`The credit cannot be more than the QAR ${d.amount.toLocaleString("en-US")} disputed`);
    if (r.outcome && !["Credit note issued", "Partly upheld", "Charges confirmed"].includes(r.outcome)) problems.push("The outcome is Credit note issued, Partly upheld or Charges confirmed");
  }
  return problems;
}

/** Runs a record step for an agent; returns the record's ID and a one-line summary (QNBN's rules may refuse it). */
export async function runRecordAction(r, by) {
  const related = r.related ?? (r.action === "complaint.open" ? r.id : null);
  switch (r.action) {
    case "complaint.open": {
      const c = await qnbn.openComplaint({ client: r.client, contact: r.contact ?? null, channel: r.channel || undefined, category: r.category ?? "account", severity: r.severity ?? "Medium", subject: r.subject, description: r.text ?? "", related: related ?? null, relatedType: related ? (RELATED[related.split("-")[0]] ?? null) : null, service: r.service ?? null, by });
      return { id: c.id, summary: `${c.id} registered for ${c.clientName}: ${c.categoryLabel}, ${c.severity}; acknowledged, to resolve by ${c.resolveDueAt.slice(0, 10)}` };
    }
    case "complaint.update": {
      const c = await qnbn.updateComplaint(r.id, { action: r.step, note: r.text ?? null, rootCause: r.root_cause ?? null, resolution: r.text ?? null, compensation: r.compensation ?? null, compensationQar: r.amount ?? null, by });
      return { id: c.status, summary: `${c.id} is now ${c.status}${c.escalation ? ` (${c.escalationLabel})` : ""}` };
    }
    case "dispute.raise": {
      const d = await qnbn.raiseDispute({ invoice: r.id, reason: r.reason ?? "rate", amount: r.amount, contact: r.contact ?? null, note: r.text ?? null, by });
      return { id: d.id, summary: `${d.id}: ${qar(d.amount)} of ${d.invoice} in dispute (${d.reasonLabel}); the rest stays payable` };
    }
    case "dispute.update": {
      const d = await qnbn.updateDispute(r.id, { action: r.step, note: r.text ?? null, by });
      return { id: d.status, summary: `${d.id} is now ${d.status}` };
    }
    case "dispute.settle": {
      const d = await qnbn.updateDispute(r.id, { action: "resolve", outcome: r.outcome ?? "Credit note issued", creditAmount: settleCredit(r), note: r.text ?? null, by });
      return { id: d.creditNote ?? d.outcome, summary: `${d.id} settled: ${d.outcome}${d.creditNote ? `, credit note ${d.creditNote} for ${qar(d.creditAmount)}` : ""}` };
    }
    case "access.request": {
      const a = await qnbn.requestAccess({ client: r.client, site: r.site, purpose: r.text || undefined, emergency: r.priority === "P1", contact: r.contact ?? null, by });
      return { id: a.id, summary: `${a.id}: ${a.clientName} at ${a.siteName}, ${a.slotStartAt.slice(0, 16).replace("T", " ")} UTC, waiting for a decision${a.leadTimeShort ? " (less than 2 working days ahead)" : ""}` };
    }
    case "access.decide": {
      const a = await qnbn.decideAccess(r.id, { decision: r.decision === "Rejected" ? "Rejected" : "Approved", reason: r.text ?? null, by });
      return { id: a.status, summary: `${a.id} ${a.status.toLowerCase()}${a.rejectReason ? `: ${a.rejectReason}` : ""}` };
    }
    case "works.reschedule": {
      const w = await qnbn.rescheduleWork(r.id, { days: r.days ?? null, reason: r.text ?? null, by });
      return { id: w.windowStartAt.slice(0, 16).replace("T", " "), summary: `${w.id} moved to ${w.windowStartAt.slice(0, 10)}; clients notified again with ${w.noticeWorkingDays} working days' notice` };
    }
    case "ticket.open": {
      const t = await qnbn.openTicket({ service: r.service, priority: r.priority ?? "P3", title: r.subject, description: r.text ?? "", by });
      return { id: t.id, summary: `${t.id} opened (${t.priority}) on ${t.service}` };
    }
    case "order.advance": {
      const o = await qnbn.advanceOrder(r.id, { stage: r.step ?? null, by });
      return { id: o.stage, summary: `${o.id} is at ${o.stage}${o.status === "completed" ? " (ready for service)" : ""}` };
    }
    case "part.reserve": {
      // The nearest store that has it to the central office the work is at (`site`), unless a store is named. The captured
      // reservation says where it waits, so the engineer's call can tell him.
      const x = await qnbnInventory.reserve({ sku: r.sku, qty: r.qty ?? 1, warehouse: r.warehouse ?? null, near: r.site ?? null, for: r.text || r.related || r.subject || null, by });
      return { id: `${x.id} · ${x.warehouseName}, bin ${x.bin}${x.driveMinutes != null ? `, ${x.driveMinutes} min from ${r.site}` : ""}`, summary: x.summary };
    }
    case "part.issue": {
      const x = await qnbnInventory.issue({ id: r.id, engineer: r.engineer ?? r.contact ?? null, by });
      return { id: `${x.id} · ${x.qty} × ${x.name}${x.engineer ? ` to ${x.engineer}` : ""}${x.serials?.length ? ` (serial ${x.serials.join(", ")})` : ""}`, summary: x.summary };
    }
    case "part.transfer": {
      const x = await qnbnInventory.transfer({ sku: r.sku, from: r.warehouse, to: r.to, qty: r.qty ?? 1, by });
      return { id: x.id, summary: x.summary };
    }
    case "part.reorder": {
      const x = await qnbnInventory.reorder({ sku: r.sku, qty: r.qty ?? null, by });
      return { id: x.id, summary: x.summary };
    }
    default:
      throw new Error(`Unknown record action ${r.action}`);
  }
}
