// What the agents' work touches: integration events from the missions' relay steps and the money each step moved, and
// today's AI workforce in counts.

/** The hotel's systems and channels the agents work through, placed around the constellation (1000 x 600 space). */
export const SYSTEMS = {
  phone: { label: "Phone line", sub: "Calls in and out", x: 104, y: 150 },
  avatar: { label: "Lobby concierge", sub: "AI concierge · live", x: 100, y: 300 },
  whatsapp: { label: "WhatsApp & SMS", sub: "Guest chats and texts", x: 104, y: 450 },
  knowledge: { label: "Hotel knowledge", sub: "Policies, services, FAQs", x: 300, y: 44 },
  iot: { label: "Building & sensors", sub: "Rooms, plant, energy", x: 500, y: 40 },
  email: { label: "Email", sub: "The hotel's mailbox", x: 700, y: 44 },
  pms: { label: "Dynamics 365", sub: "CRM · cases & bookings", x: 892, y: 110 },
  cmms: { label: "Work orders", sub: "Maintenance & IT tickets", x: 900, y: 236 },
  erp: { label: "Finance", sub: "Purchasing & folios", x: 900, y: 364 },
  partner: { label: "Partners", sub: "Limousine & suppliers", x: 892, y: 490 },
  hris: { label: "Staff roster", sub: "HR system", x: 300, y: 556 },
};

const CHANNEL = { concierge: "avatar", whatsapp: "whatsapp", sms: "whatsapp", phone: "phone", inbound: "phone" };

/** Which system a relay step works in. */
export function systemOf(w, step) {
  const k = step.key;
  if (w.calls?.some((c) => c.step === k)) return "phone";
  if (/whatsapp|sms/.test(k)) return "whatsapp";
  if (/email/.test(k)) return "email";
  if (/^(detect|bms_change|monitor)$/.test(k)) return "iot";
  if (k === "report" || k === "request") return CHANNEL[w.sourceChannel] ?? "pms";
  if (/charge|po_|approval|pricing|options|waiting_time|fee|revenue/.test(k)) return "erp";
  if (/work_order|housekeeping|welcome|triage|ticket|diagnos|remediation|incident/.test(k)) return "cmms";
  if (/shortlist|roster/.test(k)) return "hris";
  if (/pickup|vendor|partner|transfer|meeting/.test(k)) return "partner";
  if (/policy/.test(k)) return "knowledge";
  return "pms";
}

/** Money a step moved: revenue protected or earned, spend committed or stopped. */
export function moneyOf(w, step) {
  const d = w.data ?? {};
  if (step.key === "no_show_charge" && d.noShow?.fee && !d.noShow.waived) return { amount: d.noShow.fee, kind: "protected" };
  if (w.type === "waitlist_offer" && step.key === "booking" && d.booking?.total) return { amount: d.booking.total, kind: "revenue" };
  if (w.type === "late_checkout" && step.key === "charge" && d.plan?.fee) return { amount: d.plan.fee, kind: "revenue" };
  if (step.key === "po_draft" && d.po?.total) return { amount: d.po.total, kind: "spend" };
  if (step.key === "approval" && d.po?.total && d.po.approval) return { amount: d.po.total, kind: d.po.approval.rejected ? "stopped" : "spend" };
  if (w.type === "frontier_group" && step.key === "booking" && d.groupBooking?.total) return { amount: d.groupBooking.total, kind: "revenue" };
  if (w.type === "frontier_group" && step.key === "po" && d.order?.total && d.order.status !== "draft") return { amount: d.order.total, kind: d.order.status === "approved" ? "spend" : "stopped" };
  if (w.type === "frontier_occasion" && step.key === "charge" && d.charge?.revenue) return { amount: d.charge.revenue.total, kind: "revenue" };
  return null;
}

/** Every relay step that has happened and every record written to the CRM, newest first: who did it, in which system, and any money it moved. */
export function integrationEvents(workflows) {
  const events = [];
  for (const w of workflows) {
    for (const step of w.steps ?? []) {
      if (!step.at || !["done", "running", "failed", "preview"].includes(step.status)) continue;
      events.push({
        id: `${w.id}:${step.key}`,
        at: Date.parse(step.at),
        clock: step.clock ?? null,
        workflowId: w.id,
        type: w.type,
        actor: step.actor === "booking" ? w.lead : step.actor,
        system: systemOf(w, step),
        title: step.title,
        detail: step.detail,
        status: step.status,
        money: step.status === "done" ? moneyOf(w, step) : null,
      });
    }
    // The case, tasks, notes, booking updates and resolution in Dynamics 365 (calls and emails are logged there too).
    for (const op of w.crm?.ops ?? []) {
      if (op.state !== "done" || op.secondary || op.external || !op.at) continue;
      events.push({ id: `${w.id}:crm:${op.key}`, at: Date.parse(op.at), clock: op.clock ?? null, workflowId: w.id, type: w.type, actor: op.actor && !op.actor.includes(":") ? op.actor : w.lead, system: "pms", title: op.title, detail: op.detail, status: "done", money: null });
    }
  }
  return events.sort((a, b) => b.at - a.at);
}

const sum = (list) => list.reduce((total, x) => total + x, 0);
const dayOf = (iso, timeZone) => (iso ? new Intl.DateTimeFormat("en-CA", { timeZone }).format(new Date(iso)) : null);

/** Today's AI workforce in counts. What it is worth comes from the server's value ledger (/api/value), the one set of rules. */
export function businessValue({ workflows, hotel, conversations, timeZone = "Asia/Qatar" }) {
  const today = hotel?.date;
  const talks = conversations.filter((c) => c.connectedAt && dayOf(c.startedAt, timeZone) === today);
  return {
    missionsCompleted: workflows.filter((w) => w.status === "completed").length,
    conversations: talks.length,
    callMinutes: sum(talks.filter((c) => !["whatsapp", "sms"].includes(c.channel)).map((c) => (c.durationSec ?? 0) / 60)),
  };
}
