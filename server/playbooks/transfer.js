import { config } from "../config.js";
import { chatJson } from "../azure.js";
import { crm } from "../crm.js";
import { AGENTS, CONTACTS, guestContact } from "../personas.js";
import { agentAccess } from "../agent-access.js";
import { agentBrief, clip, dateLabel, emailStep, END_CALL, newId, nowIso, plural, standInBrief, stamp } from "./common.js";

export const VENDOR = {
  id: "V-2041",
  // The partner's name is the transport contact's organisation, which presenters can change in the scenario designer.
  get name() {
    return CONTACTS.transport_vendor.organisation || CONTACTS.transport_vendor.name;
  },
  paymentTerms: "Net 30",
  fleet: {
    "Mercedes S-Class": { passengers: 3, luggage: 3, rate: 450 },
    "Cadillac Escalade": { passengers: 6, luggage: 6, rate: 650 },
    "Mercedes V-Class": { passengers: 7, luggage: 8, rate: 750 },
  },
};
const COST_CENTRE = { code: "GS-410", name: "Guest Services - Transport", monthlyBudget: 25_000, committedBefore: 14_850 };
const vehicleKey = (name) => Object.keys(VENDOR.fleet).find((key) => String(name ?? "").toLowerCase().includes(key.split(" ").at(-1).toLowerCase()));
const route = (r) => (r.direction === "departure" ? `${config.hotel.name}, West Bay → Hamad International Airport` : `Hamad International Airport (arrivals hall) → ${config.hotel.name}, West Bay`);

const FINANCE_PROMPT = `You are the Finance agent of a five-star hotel. Other AI agents book services with suppliers; you draft the purchase order (PO) for the finance manager.
Return JSON: {"lines":[{"description":string,"quantity":number,"unitPrice":number}],"justification":string (1-2 sentences for the approver),"notes":string (1 sentence of service instructions for the supplier),"riskFlags":string[] (only real concerns, max 3)}.
Rules: the PO total must equal the supplier's confirmed price exactly; normally one line. Never invent discounts or fees. Mention any failed check in riskFlags. English only.`;

const RECORD_VENDOR = {
  type: "function",
  name: "record_vendor_confirmation",
  description: "Record the transport company's answer as soon as they confirm or decline. Include the vehicle, total price and their booking reference.",
  parameters: {
    type: "object",
    properties: {
      accepted: { type: "boolean" },
      vehicle: { type: "string", description: "e.g. Cadillac Escalade" },
      price_qar: { type: "number", description: "Total price in Qatari riyals." },
      vendor_reference: { type: "string", description: "Their booking reference, e.g. PLL-4821." },
      chauffeur_name: { type: "string" },
      notes: { type: "string", description: "Anything else they said, in English." },
      decline_reason: { type: "string" },
    },
    required: ["accepted"],
  },
};

const RECORD_APPROVAL = {
  type: "function",
  name: "record_approval_decision",
  description: "Record the Finance Manager's decision on the purchase order as soon as they give it.",
  parameters: {
    type: "object",
    properties: {
      decision: { type: "string", enum: ["approve", "reject", "defer"] },
      comment: { type: "string", description: "Their words or conditions, in English." },
    },
    required: ["decision"],
  },
};

const summaryOf = (r) =>
  `${r.direction === "departure" ? "Hotel → airport" : "Airport → hotel"} · ${r.dateLabel} ${r.time}${r.flightNumber ? ` · ${r.flightNumber}` : ""} · ${plural(r.passengers, "passenger")} · ${plural(r.luggage, "bag")}`;

async function draftPo(engine, id) {
  let workflow = await engine.update(id, (w) => {
    if (w.status !== "vendor_confirmed") return false;
    Object.assign(w, { status: "working", statusText: `${AGENTS.finance.name} is drafting the purchase order` });
    engine.step(w, "po_draft", { status: "running", detail: "Checking supplier, contract rate, capacity and budget…" });
  });
  if (!workflow) return;
  const { request: r, vendorCall: v } = workflow.data;
  // Raising the purchase order is the finance agent's to do under its access policy.
  const raise = await engine.permitted(id, { agent: "finance", op: "po.request", amount: v.price, what: `raise a ${qarText(v.price)} purchase order to ${VENDOR.name}`, step: "po_draft" });
  if (!raise.ok) {
    await engine.update(id, (x) => void (x.status = "needs_attention"));
    return;
  }
  const key = vehicleKey(v.vehicle);
  const fleet = key ? VENDOR.fleet[key] : null;
  const committed = engine
    .list()
    .filter((w) => w.id !== id && w.type === "airport_transfer" && w.data.po?.approval && !w.data.po.approval.rejected)
    .reduce((sum, w) => sum + w.data.po.total, COST_CENTRE.committedBefore);
  const remaining = COST_CENTRE.monthlyBudget - committed;
  const checks = [
    { key: "supplier", label: "Approved supplier", ok: true, detail: `${VENDOR.name} · ${VENDOR.id} · ${VENDOR.paymentTerms}` },
    { key: "rate", label: "Contracted rate", ok: fleet ? v.price <= fleet.rate : null, detail: fleet ? `Quoted QAR ${v.price} · contract QAR ${fleet.rate} (${key})` : `No contracted rate for “${v.vehicle}”` },
    { key: "capacity", label: "Vehicle fits the party", ok: fleet ? r.passengers <= fleet.passengers && r.luggage <= fleet.luggage : null, detail: fleet ? `${r.passengers}/${fleet.passengers} seats · ${r.luggage}/${fleet.luggage} bags` : "Capacity unknown" },
    { key: "budget", label: `Budget ${COST_CENTRE.code}`, ok: remaining >= v.price, detail: `QAR ${remaining.toLocaleString("en-US")} left this month` },
  ];

  let draft = null;
  try {
    const guest = crm.get(workflow.guestId);
    draft = await chatJson(
      [
        { role: "system", content: FINANCE_PROMPT },
        { role: "user", content: JSON.stringify({ guest: { name: workflow.guestName, loyaltyTier: guest?.loyalty.tier }, request: r, supplierQuote: v, checks }) },
      ],
      { maxTokens: 1500 },
    );
  } catch (error) {
    console.error("[finance] PO draft failed, using the supplier quote:", error.message);
  }
  const proposed = Array.isArray(draft?.lines)
    ? draft.lines
        .map((line) => ({ description: clip(line.description, 160), quantity: Number(line.quantity), unitPrice: Number(line.unitPrice) }))
        .filter((line) => line.description && line.quantity > 0 && line.unitPrice >= 0)
    : [];
  const proposedTotal = proposed.reduce((sum, line) => sum + line.quantity * line.unitPrice, 0);
  // Amounts come from the supplier's confirmed price, never from the model.
  const lines =
    proposed.length && Math.abs(proposedTotal - v.price) < 0.01
      ? proposed
      : [{ description: `Luxury airport transfer · ${v.vehicle} · ${r.dateLabel} ${r.time}${r.flightNumber ? ` · flight ${r.flightNumber}` : ""}`, quantity: 1, unitPrice: v.price }];
  const total = lines.reduce((sum, line) => sum + line.quantity * line.unitPrice, 0);
  const failed = checks.filter((check) => check.ok === false);
  // The finance agent approves on its own up to its approval limit (Access management; the hotel's threshold by default).
  const own = agentAccess.decide("finance", "po.approve", { amount: total });
  const limit = agentAccess.profile("finance")?.ops["po.approve"].limit ?? config.finance.approvalThreshold;
  const needsApproval = own.mode !== "allow" || failed.length > 0;
  if (own.mode !== "allow" && (limit == null || total <= limit)) agentAccess.log({ agent: "finance", op: "po.approve", outcome: "asked", what: `approve ${qarText(total)} without a manager: sent to ${CONTACTS.finance_manager.name}`, amount: total, missionId: id, practice: Boolean(workflow.data?.autopilot) });
  const manager = CONTACTS.finance_manager;

  workflow = await engine.update(id, (w) => {
    const sequence = engine.list().filter((x) => x.data?.po).length + 1;
    w.data.po = {
      number: `PO-${new Date().getFullYear()}-${String(sequence).padStart(5, "0")}`,
      date: stamp().split(",")[0],
      currency: "QAR",
      vendor: { id: VENDOR.id, name: VENDOR.name },
      costCentre: { code: COST_CENTRE.code, name: COST_CENTRE.name },
      lines,
      total,
      terms: VENDOR.paymentTerms,
      justification: clip(draft?.justification, 400) ?? `Confirmed luxury transfer for ${w.guestName} at the supplier's quoted price.`,
      notes: clip(draft?.notes, 300),
      riskFlags: [...(Array.isArray(draft?.riskFlags) ? draft.riskFlags.map((flag) => clip(flag, 160)).filter(Boolean) : []), ...failed.map((c) => `${c.label}: ${c.detail}`)].slice(0, 4),
      checks,
      draftedBy: config.chat.deployment ? `${AGENTS.finance.name}, Finance agent (${config.chat.deployment})` : "Finance agent",
      draftedAt: nowIso(),
      approval: null,
    };
    engine.step(w, "po_draft", { status: "done", detail: `${w.data.po.number} · QAR ${total.toLocaleString("en-US")} · ${checks.filter((c) => c.ok).length}/${checks.length} checks passed` });
    if (needsApproval) {
      Object.assign(w, { status: "awaiting_approval", statusText: `Waiting for ${manager.name}'s approval` });
      engine.step(w, "approval", { status: "waiting", detail: `${AGENTS.finance.name} will call ${manager.name}; she can also approve in the app` });
      engine.addCall(w, { purpose: "po_approval", agent: "finance", contact: "finance_manager", status: "queued" });
    } else {
      w.data.po.approval = { by: "Auto-approved (below threshold)", via: "policy", at: nowIso(), atLabel: stamp() };
      Object.assign(w, { status: "approved", statusText: "Approved by policy" });
      engine.step(w, "approval", { status: "skipped", detail: limit == null ? `Within ${AGENTS.finance.name}'s approval authority (no limit set)` : `Below the QAR ${limit} approval threshold` });
    }
  });
  if (workflow.status === "approved") await finalize(engine, id);
  else {
    await engine.email(id, {
      agentKey: "finance",
      to: manager,
      kind: "approval_request",
      subject: `Approval needed: ${workflow.data.po.number} · QAR ${total.toLocaleString("en-US")} · ${VENDOR.name}`,
      heading: `Approval needed · ${workflow.data.po.number}`,
      subheading: `${VENDOR.name} · ${qarText(total)}`,
      blocks: [
        { type: "paragraph", text: `Dear ${manager.name.split(" ")[0]}, I have drafted a purchase order for a confirmed guest transfer. I will call you in a moment to take your decision; you can also approve it in the operations app.` },
        { type: "facts", rows: [["Guest", workflow.guestName], ["Service", `${v.vehicle} · ${summaryOf(r)}`], ["Partner reference", v.reference], ["Cost centre", `${COST_CENTRE.code} · ${COST_CENTRE.name}`]] },
        { type: "lines", rows: lines, total },
        { type: "list", title: "Checks", items: checks.map((c) => `${c.ok === false ? "✗" : c.ok ? "✓" : "?"} ${c.label}: ${c.detail}`) },
        { type: "callout", tone: failed.length ? "warn" : "ok", title: failed.length ? "Needs your attention" : "All checks passed", text: workflow.data.po.justification },
      ],
    });
  }
}

const qarText = (amount) => `QAR ${Number(amount).toLocaleString("en-US")}`;
const VIA_TEXT = { phone: "on the phone", email: "by email", teams: "in Microsoft Teams" };
// In the app the Finance Manager's approval is recorded; in Teams the person who decided is named.
const decider = (via, by, comment) => ({ by: via === "teams" && by ? by : CONTACTS.finance_manager.name, via: via === "email" || via === "teams" ? via : "app", comment });

async function approve(engine, id, { by, via, comment }) {
  const workflow = await engine.update(id, (w) => {
    if (w.status !== "awaiting_approval") return false;
    w.data.po.approval = { by, via, at: nowIso(), atLabel: stamp(), comment: clip(comment, 300) };
    Object.assign(w, { status: "approved", statusText: `Approved by ${by}` });
    engine.step(w, "approval", { status: "done", detail: `Approved by ${by} ${VIA_TEXT[via] ?? "in the app"}${w.data.po.approval.comment ? ` · “${w.data.po.approval.comment}”` : ""}` });
    engine.cancelCalls(w, (call) => call.purpose === "po_approval" && ["queued", "held"].includes(call.status));
  });
  if (workflow) finalize(engine, id).catch((error) => console.error("[workflow] finalize failed:", error.message));
  return workflow;
}

async function reject(engine, id, { by, via, comment }) {
  const workflow = await engine.update(id, (w) => {
    if (w.status !== "awaiting_approval") return false;
    w.data.po.approval = { rejected: true, by, via, at: nowIso(), atLabel: stamp(), comment: clip(comment, 300) };
    Object.assign(w, { status: "rejected", statusText: `Rejected by ${by}` });
    engine.step(w, "approval", { status: "failed", detail: `Rejected by ${by}${via === "email" || via === "teams" ? ` ${VIA_TEXT[via]}` : ""}${w.data.po.approval.comment ? ` · “${w.data.po.approval.comment}”` : ""}` });
    for (const key of ["po_email", "guest_email", "booking"]) engine.step(w, key, { status: "skipped", detail: null });
    engine.cancelCalls(w, (call) => ["queued", "held"].includes(call.status));
  });
  if (workflow) {
    await crm.update(
      workflow.guestId,
      (g) => {
        const reservation = g.reservations?.find((r) => r.workflowId === id);
        if (reservation) Object.assign(reservation, { status: "on hold", notes: "PO rejected by finance; front desk to arrange an alternative" });
        g.tasks.push({ id: newId("T"), type: "front_desk_callback", reason: `Airport transfer PO ${workflow.data.po.number} was rejected${workflow.data.po.approval.comment ? `: ${workflow.data.po.approval.comment}` : ""}. Arrange an alternative.`, urgency: "normal", status: "open", createdAt: nowIso() });
      },
      "AI agent (finance)",
    );
  }
  return workflow;
}

/** After approval: PO to the partner, chauffeur details to the guest, booking and bill updated. */
async function finalize(engine, id) {
  let workflow = await engine.update(id, (w) => {
    Object.assign(w, { status: "working", statusText: "Sending the purchase order" });
    engine.step(w, "po_email", { status: "running", detail: "Sending the email…" });
  });
  const { request: r, vendorCall: v, po } = workflow.data;
  const vendor = CONTACTS.transport_vendor;
  const poEmail = await engine.email(id, {
    agentKey: "finance",
    to: vendor,
    kind: "purchase_order",
    subject: `Purchase order ${po.number} - airport transfer for ${r.guestName} (${r.dateLabel})`,
    heading: `Purchase order ${po.number}`,
    subheading: `Issued ${po.date} · Payment terms ${po.terms}`,
    blocks: [
      { type: "paragraph", text: `Dear ${VENDOR.name} team, thank you for confirming the booking by phone${v.reference ? ` (your reference ${v.reference})` : ""}. Please find our purchase order below, and kindly reply with your acceptance and the chauffeur details.` },
      { type: "facts", rows: [["Vendor", `${VENDOR.name} (${VENDOR.id})`], ["Guest", r.guestName], ["Service", `Luxury airport transfer · ${v.vehicle}`], ["Route", route(r)], ["Date and time", `${r.dateLabel} · ${r.direction === "departure" ? "pickup" : "flight lands"} ${r.time}`], ["Flight", r.flightNumber], ["Passengers · luggage", `${plural(r.passengers, "passenger")} · ${plural(r.luggage, "suitcase")}`], ["Guest mobile", r.contactPhone], ["Cost centre", `${po.costCentre.code} · ${po.costCentre.name}`]] },
      { type: "lines", rows: po.lines, total: po.total },
      { type: "callout", tone: "ok", title: `Approved by ${po.approval.by}`, text: `${po.approval.atLabel}${po.approval.comment ? ` · “${po.approval.comment}”` : ""}. Please quote ${po.number} on your invoice; payable ${po.terms} from receipt.` },
    ],
  });
  const guest = crm.get(workflow.guestId);
  // Platinum guests ride free (a waiver); the others are charged: both under the finance agent's access policy.
  const complimentary = guest?.loyalty.tier === "Platinum" && (await engine.permitted(id, { agent: "finance", op: "fee.waive", amount: po.total, what: `waive the ${qarText(po.total)} transfer charge (Platinum benefit)` })).ok;
  const charge = !complimentary && Boolean(guest) && (await engine.permitted(id, { agent: "finance", op: "charge.post", amount: po.total, what: `post the ${qarText(po.total)} transfer charge to ${r.guestName}'s bill` })).ok;
  const guestEmail = await engine.email(id, {
    agentKey: "concierge",
    to: guestContact(guest ?? { id: workflow.guestId, fullName: workflow.guestName, phone: r.contactPhone, title: "" }),
    kind: "guest_confirmation",
    subject: `Your ${r.direction === "departure" ? "ride to the airport" : "airport pickup"} is confirmed - ${r.dateLabel}`,
    heading: r.direction === "departure" ? "Your ride to the airport is confirmed" : "Your airport pickup is confirmed",
    subheading: `${r.dateLabel} · ${r.time}${r.flightNumber ? ` · ${r.flightNumber}` : ""}`,
    blocks: [
      { type: "paragraph", text: `Dear ${r.guestName}, as promised, our transport team has booked your chauffeur with our partner ${VENDOR.name}.` },
      { type: "facts", rows: [["Vehicle", v.vehicle], ["Chauffeur", v.chauffeur], ["Meeting point", r.direction === "departure" ? "Hotel main entrance" : "Arrivals hall, with a name sign (the chauffeur tracks your flight)"], ["Booking reference", v.reference], ["Party", `${plural(r.passengers, "passenger")} · ${plural(r.luggage, "suitcase")}`], ["Price", complimentary ? "Complimentary for Platinum members" : charge ? `${qarText(po.total)}, charged to your room` : `${qarText(po.total)}, settled with our front desk`]] },
      { type: "paragraph", text: `If your plans change, simply reply to this email or call us. We look forward to welcoming you. ${AGENTS.concierge.name}, your AI concierge.` },
    ],
  });

  workflow = await engine.update(id, (w) => {
    const ok = poEmail.status !== "failed";
    engine.step(w, "po_email", emailStep(poEmail, `Purchase order issued to ${poEmail.to?.name ?? poEmail.deliveredTo} · by email`));
    engine.step(w, "guest_email", emailStep(guestEmail, "Chauffeur details confirmed · guest notified by email"));
    if (ok) {
      engine.step(w, "booking", { status: "done", detail: `Transfer confirmed on the reservation · ${po.number}` });
      w.data.roomCharge = charge ? po.total : 0;
      Object.assign(w, { status: "completed", statusText: `${po.number} issued · transfer confirmed` });
    } else Object.assign(w, { status: "failed", statusText: "The PO email failed; retry to resend" });
  });
  if (workflow.status !== "completed") return;
  await crm.update(
    workflow.guestId,
    (g) => {
      const reservation = g.reservations?.find((x) => x.workflowId === id);
      if (reservation) Object.assign(reservation, { status: "confirmed", poNumber: po.number, notes: `${r.flightNumber ? `Flight ${r.flightNumber} · ` : ""}${po.number} issued` });
      // Platinum guests ride free; others see the transfer on their bill on the day.
      if (charge && !g.folio.charges.some((c) => c.workflowId === id)) {
        g.folio.charges.push({ id: newId("F"), date: r.date, description: `Airport transfer · ${VENDOR.name} (${v.vehicle})`, amount: po.total, category: "transport", pending: true, workflowId: id });
      }
    },
    "AI agent (finance)",
  );
}

export default {
  type: "airport_transfer",
  label: "Luxury airport transfer",
  lead: "transport",
  steps: [
    { key: "request", actor: "concierge", title: "Guest asked for an airport transfer" },
    {
      key: "vendor_call",
      actor: "transport",
      get title() {
        return `Book the car with ${VENDOR.name}`;
      },
    },
    { key: "po_draft", actor: "finance", title: "Check the quote and draft the purchase order" },
    { key: "approval", actor: "human:finance_manager", title: "Finance Manager approves the purchase order" },
    {
      key: "po_email",
      actor: "finance",
      get title() {
        return `Issue the purchase order to ${VENDOR.name}`;
      },
    },
    { key: "guest_email", actor: "concierge", title: "Confirm the chauffeur details to the guest" },
    { key: "booking", actor: "booking", title: "Confirm the transfer on the booking in the CRM" },
  ],

  title: (w) => `Luxury airport ${w.data.request.direction === "departure" ? "drop-off" : "pickup"} for ${w.guestName}`,

  /** From Layla's arrange_airport_transfer tool; a corrected request in the same conversation replaces the earlier one. */
  async create(engine, { guest, conversationId, channel, request }) {
    const r = { ...request, guestName: guest.fullName, dateLabel: dateLabel(request.date), contactPhone: request.contactPhone || guest.phone };
    const existing = engine.list().find((w) => w.type === "airport_transfer" && w.sourceConversationId === conversationId && w.status === "waiting_handoff" && w.data.request.direction === r.direction);
    if (existing) {
      return engine.update(existing.id, (w) => {
        w.data.request = r;
        engine.step(w, "request", { status: "done", detail: summaryOf(r) });
      });
    }
    return engine.create(this, {
      guestId: guest.id,
      guestName: guest.fullName,
      sourceConversationId: conversationId,
      sourceChannel: channel,
      data: { request: r, vendorCall: null, po: null },
      steps: { request: { status: "done", detail: summaryOf(r) }, vendor_call: { status: "waiting", detail: "Starts as soon as the guest conversation ends" } },
      calls: [{ purpose: "book_transfer", agent: "transport", contact: "transport_vendor" }],
    });
  },

  calls: {
    book_transfer: {
      step: "vendor_call",
      title: () => `${AGENTS.transport.name} calls ${VENDOR.name}`,
      prepare: () => ({ reference: `PLL-${Math.floor(1000 + Math.random() * 9000)}`, chauffeur: ["Faisal", "Imran", "Yousef", "Tariq"][Math.floor(Math.random() * 4)] }),
      brief(w) {
        const r = w.data.request;
        const rates = Object.entries(VENDOR.fleet).map(([vehicle, f]) => `${vehicle} (up to ${f.passengers} passengers, ${f.luggage} suitcases) QAR ${f.rate}`).join("; ");
        return {
          instructions: agentBrief({
            agent: AGENTS.transport,
            contact: CONTACTS.transport_vendor,
            goal: `Book a luxury chauffeur transfer for a hotel guest. ${AGENTS.concierge.name}, the concierge agent, just agreed it with the guest.`,
            facts: [
              `Guest: ${r.guestName}`,
              `Transfer: ${r.direction === "departure" ? `from ${config.hotel.name} (West Bay) to Hamad International Airport` : `from Hamad International Airport (arrivals hall) to ${config.hotel.name} in West Bay`}`,
              `Date: ${r.dateLabel}; ${r.direction === "departure" ? `pickup at ${r.time}` : `${r.flightNumber ? `flight ${r.flightNumber} ` : "flight "}lands at ${r.time}`}`,
              `Passengers: ${r.passengers}; suitcases: ${r.luggage}`,
              r.contactPhone && `Guest mobile for the chauffeur: ${r.contactPhone}`,
              r.notes && `Notes: ${r.notes}`,
              `Our contracted partner rates: ${rates}. Payment is by purchase order, ${VENDOR.paymentTerms}.`,
            ],
            steps: [
              "Say you would like to book an airport transfer for one of our guests and give all the details in one turn, then ask them to confirm availability, the vehicle, the total price in Qatari riyals and their booking reference.",
              `Explain that once they confirm, ${AGENTS.finance.name}, our finance agent, issues a purchase order right after this call and emails it to them.`,
              "As soon as they confirm or decline, call record_vendor_confirmation. If they cannot do it, first ask for an alternative vehicle or time.",
            ],
            rules: ["Never agree to card payments: payment is only by purchase order.", "If the price is above the contracted rate, record it anyway and say our finance manager will review it."],
          }),
          tools: [RECORD_VENDOR, END_CALL],
        };
      },
      standIn(w, call) {
        const r = w.data.request;
        const fleet = Object.entries(VENDOR.fleet).map(([vehicle, f]) => `${vehicle}: up to ${f.passengers} passengers and ${f.luggage} suitcases, QAR ${f.rate}`).join("; ");
        return standInBrief({
          contact: CONTACTS.transport_vendor,
          greeting: `${VENDOR.name}, good day, ${CONTACTS.transport_vendor.standIn?.name ?? "reservations"} speaking, how can I help?`,
          situation: `A partner hotel calls to book a chauffeur transfer. Your fleet and partner rates: ${fleet}.`,
          behaviour: `If the date, time, flight, passengers or suitcases are missing, ask for them. As soon as you have the details, reply in ONE turn: confirm availability, the smallest vehicle that fits everyone and all suitcases (${r.passengers} passengers, ${r.luggage} suitcases), the total price, and booking reference ${call.data.reference.split("").join(" ")} (${call.data.reference}). Chauffeur ${call.data.chauffeur} will wait with a name sign and tracks the flight. Agree to email the confirmation and say you look forward to the purchase order.`,
        });
      },
      tools: {
        async record_vendor_confirmation(engine, w, call, args) {
          const accepted = args.accepted === true;
          const vehicle = clip(args.vehicle, 60);
          const price = Math.round(Number(args.price_qar) * 100) / 100;
          if (accepted && !vehicle) return { output: { error: "Ask which vehicle they will send, then record the confirmation." }, label: "Confirmation needs the vehicle" };
          if (accepted && !(price > 0 && price < 20_000)) return { output: { error: "Ask for the total price in Qatari riyals, then record the confirmation." }, label: "Confirmation needs the price" };
          const reference = clip(args.vendor_reference, 40);
          const workflow = await engine.update(w.id, (x) => {
            x.data.vendorCall = { accepted, vehicle, price: accepted ? price : null, reference, chauffeur: clip(args.chauffeur_name, 40) ?? (accepted ? call.data.chauffeur ?? null : null), notes: clip(args.notes, 200), declineReason: accepted ? null : (clip(args.decline_reason, 200) ?? "Not available"), conversationId: call.conversationId, at: nowIso() };
            x.status = accepted ? "vendor_confirmed" : "vendor_declined";
            x.statusText = accepted ? `${VENDOR.name} confirmed` : `${VENDOR.name} declined`;
            engine.step(x, "vendor_call", { status: accepted ? "done" : "failed", detail: accepted ? `${vehicle} · QAR ${price}${reference ? ` · ref ${reference}` : ""}` : `Declined: ${x.data.vendorCall.declineReason}` });
          });
          if (accepted) {
            const r = workflow.data.request;
            await crm.update(
              w.guestId,
              (g) => {
                const entry = { id: newId("B"), service: "airport_transfer", venue: VENDOR.name, date: r.date, time: r.time, vehicle, partySize: r.passengers, luggage: r.luggage, price, status: "confirmed", source: "AI agent (transport)", vendorReference: reference, workflowId: w.id, notes: `${r.flightNumber ? `Flight ${r.flightNumber} · ` : ""}PO pending approval`, createdAt: nowIso() };
                g.reservations = [...(g.reservations ?? []).filter((x) => x.workflowId !== w.id), entry];
              },
              "AI agent (transport)",
            );
          }
          return {
            output: { ok: true, next: `Thank them, confirm ${AGENTS.finance.name} from finance will email the purchase order right after this call, say goodbye and call end_call.` },
            label: accepted ? `${VENDOR.name} confirmed the booking` : `${VENDOR.name} declined`,
            detail: accepted ? `${vehicle} · QAR ${price}${reference ? ` · ref ${reference}` : ""}` : workflow.data.vendorCall.declineReason,
            crm: accepted,
          };
        },
      },
      async after(engine, w) {
        if (w.status === "vendor_confirmed") return draftPo(engine, w.id);
        await engine.update(w.id, (x) => {
          if (x.status === "vendor_declined") return void Object.assign(x, { status: "needs_attention", statusText: `${VENDOR.name} could not take it · retry or cancel` });
          Object.assign(x, { status: "needs_attention", statusText: "No confirmation on the call · retry" });
          engine.step(x, "vendor_call", { status: "failed", detail: "The call ended without a confirmation; retry the call." });
        });
      },
    },

    po_approval: {
      step: "approval",
      title: () => `${AGENTS.finance.name} calls ${CONTACTS.finance_manager.name} for approval`,
      brief(w) {
        const { po, vendorCall: v, request: r } = w.data;
        return {
          instructions: agentBrief({
            agent: AGENTS.finance,
            contact: CONTACTS.finance_manager,
            goal: `Get the Finance Manager's decision on purchase order ${po.number}.`,
            facts: [
              `Purchase order ${po.number}: ${qarText(po.total)} to ${VENDOR.name} for a ${v.vehicle} airport transfer for guest ${w.guestName} on ${r.dateLabel} at ${r.time}.`,
              `Checks: ${po.checks.map((c) => `${c.label} ${c.ok === false ? "FAILED" : c.ok ? "passed" : "unknown"} (${c.detail})`).join("; ")}.`,
              po.riskFlags.length ? `Risk flags: ${po.riskFlags.join("; ")}` : "No risk flags.",
              `Why: ${po.justification}`,
              "The approval request was also sent to her by email.",
            ],
            steps: [
              "Summarise the purchase order and the checks in one turn, then ask whether she approves.",
              "Answer her questions only from the facts above.",
              "As soon as she decides, call record_approval_decision (approve, reject, or defer if she wants to decide later).",
            ],
            rules: ["Never pressure her; a rejection is a valid outcome."],
          }),
          tools: [RECORD_APPROVAL, END_CALL],
        };
      },
      standIn(w) {
        const { po } = w.data;
        return standInBrief({
          contact: CONTACTS.finance_manager,
          greeting: `${CONTACTS.finance_manager.name.split(" ")[0]} speaking.`,
          situation: `The hotel's AI finance agent calls you for approval of purchase order ${po.number} for ${qarText(po.total)} to ${VENDOR.name}.`,
          behaviour: `Listen, then ask one short question: whether it is within the contracted rate and the monthly transport budget. If the checks passed, approve clearly ("Yes, approved.") and ask them to go ahead. If a check failed, reject and ask for a cheaper option.`,
        });
      },
      tools: {
        async record_approval_decision(engine, w, call, args) {
          const manager = CONTACTS.finance_manager.name;
          if (args.decision === "approve") {
            const done = await approve(engine, w.id, { by: manager, via: "phone", comment: args.comment });
            return done ? { output: { ok: true, next: `Confirm the purchase order is sent to ${VENDOR.name} now and the guest gets the chauffeur details by email, then say goodbye.` }, label: `${manager} approved ${w.data.po.number}`, detail: "Approved on the phone", crm: true } : { output: { error: "This purchase order is no longer waiting for approval." }, label: "Approval not needed any more" };
          }
          if (args.decision === "reject") {
            const done = await reject(engine, w.id, { by: manager, via: "phone", comment: args.comment });
            return done ? { output: { ok: true, next: "Acknowledge, say the front desk will arrange an alternative, then say goodbye." }, label: `${manager} rejected ${w.data.po.number}`, detail: args.comment ?? "Rejected on the phone" } : { output: { error: "This purchase order is no longer waiting for approval." }, label: "Approval not needed any more" };
          }
          await engine.update(w.id, (x) => engine.step(x, "approval", { status: "waiting", detail: `${manager} will decide later${args.comment ? ` · “${clip(args.comment, 200)}”` : ""}; approve in the app` }));
          return { output: { ok: true, next: "Thank her, say the request stays in her approvals app, then say goodbye." }, label: `${manager} will decide later` };
        },
      },
      async after(engine, w) {
        if (w.status !== "awaiting_approval") return;
        await engine.update(w.id, (x) => engine.step(x, "approval", { status: "waiting", detail: `No decision on the call · ${CONTACTS.finance_manager.name} can approve in the app` }));
      },
    },
  },

  // `via: "email"` only from the inbox, after it checked the reply came from the manager's address and says so plainly.
  // `via: "teams"`: a person in Microsoft Teams whose role allows it decided; the record names them.
  actions: {
    approve: (engine, w, { comment, via, by }) => approve(engine, w.id, decider(via, by, comment)),
    reject: (engine, w, { comment, via, by }) => reject(engine, w.id, decider(via, by, comment)),
  },

  /** Restart recovery for work that was in flight; true when it could resume. */
  async recover(engine, w) {
    if (w.data.vendorCall?.accepted && !w.data.po) {
      await engine.update(w.id, (x) => void (x.status = "vendor_confirmed"));
      draftPo(engine, w.id).catch((error) => console.error("[finance] PO redraft failed:", error.message));
      return true;
    }
    if (w.data.po?.approval && !w.data.po.approval.rejected) {
      finalize(engine, w.id).catch((error) => console.error("[workflow] finalize failed:", error.message));
      return true;
    }
    return false;
  },

  /** After a failed partner call: try again. After an approved PO that was not sent: resend. A PO the policy blocked: draft it again. */
  async retry(engine, w) {
    if (w.data.po?.approval && !w.data.po.approval.rejected && ["failed", "needs_attention"].includes(w.status)) {
      await finalize(engine, w.id);
      return engine.get(w.id);
    }
    if (w.status !== "needs_attention") return null;
    if (w.data.vendorCall?.accepted && !w.data.po) {
      const ready = await engine.update(w.id, (x) => void (x.status = "vendor_confirmed"));
      draftPo(engine, w.id).catch((error) => console.error("[finance] PO redraft failed:", error.message));
      return ready;
    }
    return engine.update(w.id, (x) => {
      engine.addCall(x, { purpose: "book_transfer", agent: "transport", contact: "transport_vendor", status: "queued" });
      Object.assign(x, { status: "waiting_call", statusText: `${AGENTS.transport.name} will call ${VENDOR.name} again` });
      engine.step(x, "vendor_call", { status: "waiting", detail: `Ready: ${AGENTS.transport.name} will call ${VENDOR.name}` });
    });
  },
};
