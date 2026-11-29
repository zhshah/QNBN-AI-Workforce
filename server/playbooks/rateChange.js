import { AGENTS, guestContact } from "../personas.js";
import { agentAccess } from "../agent-access.js";
import { crm } from "../crm.js";
import { directory } from "../directory.js";
import { rates } from "../rates.js";
import { callName, emailStep, nowIso } from "./common.js";

/**
 * A rate change an AI agent was asked for in Microsoft Teams: checked against the agent's own limit and the floor; within
 * them the agent changes the rate at once, otherwise the designated approver decides first (in Teams or in the app). Then
 * the agent changes it, confirms by email (the approver in copy), tells the person who asked in Teams and, for a booking,
 * the guest. A rejection is explained to the person who asked, with what the agent can still do.
 */

const qar = (n) => `QAR ${Math.round(n).toLocaleString("en-US")}`;
const pct = (n) => `${n > 0 ? "+" : ""}${n}%`;
const VIA = { teams: "in Microsoft Teams", app: "in the app" };
const STEPS = [
  { key: "request", title: "Rate change asked in Microsoft Teams" },
  { key: "policy", title: "Check it against the rate policy" },
  { key: "decision", title: "Designated approver decides" },
  { key: "apply", title: "Change the rate" },
  { key: "confirm_email", title: "Confirm by email" },
  { key: "notify", title: "Tell the person who asked, in Teams" },
  { key: "guest", title: "Tell the guest" },
];

const nameOf = (w) => AGENTS[w.lead]?.name ?? w.lead;
const subjectOf = (c) => (c.kind === "booking" ? `${c.guestName}'s booking ${c.ref}` : `${c.roomType} ${c.nightsText}`);
const approverText = (a) => (a ? `${a.name}${a.note ? ` (${a.note})` : ""}` : "a manager who may approve it");
/** A directory person as an email contact: their own mailbox when they have one, else the demo inbox. */
const personContact = (p, role) => ({ key: `person:${p.id ?? p.upn}`, name: p.name, role, email: p.upn ?? null, realEmail: (p.id && directory.user(p.id)?.mail) || null });

export const changeWhat = (c, current) => (c.kind === "booking" ? `change ${c.guestName}'s rate on ${c.ref} from ${qar(current)} to ${qar(c.rate)} a night` : `change the ${c.roomType} rate ${c.nightsText} from ${qar(current)} to ${qar(c.rate)}`);

/** What the agent can still do by itself after a rejection: the furthest change within its limit and the floor. */
export function withinLimit(p) {
  if (p.limitPct == null || p.direction === "same") return null;
  const step = (p.current * p.limitPct) / 100;
  // Rounded towards the current rate, so the offer never goes past the limit.
  const value = p.direction === "cut" ? Math.ceil(Math.max(p.floor, p.current - step) / 10) * 10 : Math.floor((p.current + step) / 10) * 10;
  return value !== p.current ? value : null;
}

/**
 * The smaller change offered after a rejection: only when the agent's limit or the floor was why it needed approval,
 * the agent may change rates (and bookings) by itself, and the offer moves the rate less than the change refused.
 */
function offerAfterRejection(w) {
  const p = w.data.policy;
  const overLimit = p.limitPct != null && Math.abs(p.changePct) > p.limitPct;
  if (!overLimit && !p.belowFloor) return null;
  if (!agentAccess.allows(w.lead, "rate.change") || (w.data.change.kind === "booking" && !agentAccess.allows(w.lead, "booking.change"))) return null;
  const alt = withinLimit(p);
  return alt != null && Math.abs(alt - p.current) < Math.abs(w.data.change.rate - p.current) ? alt : null;
}

async function askApprover(engine, w) {
  const { change, policy, requester, approver } = w.data;
  const what = changeWhat(change, policy.current);
  const request = await agentAccess.request({
    kind: "gate",
    agent: w.lead,
    op: "rate.change",
    what,
    missionId: w.id,
    detail: policy.reasons.join("; "),
    payload: { approvalType: "rates", requester, approver, rate: { ...change, current: policy.current, changePct: policy.changePct, limitPct: policy.limitPct, floor: policy.floor, belowFloor: policy.belowFloor, reasons: policy.reasons, impact: policy.impact } },
  });
  const decided = agentAccess.wait(request.id);
  await engine.update(w.id, (x) => {
    (x.access ??= {}).pending = [...(x.access.pending ?? []), { id: request.id, agent: w.lead, op: "rate.change", what: request.what, amount: null, at: request.at, clock: request.clock }];
    Object.assign(x, { status: "awaiting_approval", statusText: `Waiting for ${approverText(approver)}${approver?.teams ? " in Microsoft Teams" : ""}` });
    engine.step(x, "decision", { status: "waiting", detail: `Sent to ${approverText(approver)}${approver?.teams ? " in Microsoft Teams" : " (waiting in the app)"}: ${policy.reasons.join("; ")}` });
  });
  const approved = await decided;
  const r = agentAccess.get(request.id);
  const decision = { approved, by: String(r.decidedBy ?? "").replace(/ \(placed the call\)$/, ""), via: r.via ?? null, comment: r.comment ?? null, decider: r.decider ?? null, clock: r.decidedClock ?? null, at: r.decidedAt, requestId: r.id };
  await engine.update(w.id, (x) => {
    x.access.pending = (x.access.pending ?? []).filter((p) => p.id !== request.id);
    x.data.decision = decision;
    const where = VIA[decision.via] ? ` ${VIA[decision.via]}` : "";
    engine.step(x, "decision", { status: approved ? "done" : "failed", detail: `${approved ? "Approved" : "Rejected"} by ${decision.by}${where}${decision.comment ? `: “${decision.comment}”` : ""}` });
    if (approved) Object.assign(x, { status: "working", statusText: `Approved by ${decision.by}: changing the rate` });
  });
  return decision;
}

async function rejected(engine, id, decision) {
  await engine.update(id, (x) => {
    const p = x.data.policy;
    const alt = offerAfterRejection(x);
    x.data.alternative = alt;
    for (const key of ["apply", "confirm_email", "guest"]) engine.step(x, key, { status: "skipped", detail: "Not changed: the approver rejected it" });
    engine.step(x, "notify", { status: x.data.teams ? "waiting" : "skipped", detail: x.data.teams ? `Telling ${x.data.requester.name} in Teams` : "Not asked in Teams" });
    Object.assign(x, { status: "rejected", statusText: `Rejected by ${decision.by}${decision.comment ? `: “${decision.comment}”` : ""} · ${subjectOf(x.data.change)} stays ${qar(p.current)}` });
  });
  engine.emit("teams-notify", { workflowId: id });
}

async function carryOut(engine, id, decision) {
  const w = engine.get(id);
  const { change, policy, requester } = w.data;
  const approvedBy = decision ? { name: decision.by, via: decision.via, id: decision.decider?.id ?? null } : null;
  let applied;
  try {
    const common = { rate: change.rate, agent: w.lead, requestedBy: { name: requester.name, upn: requester.upn ?? null }, approvedBy, missionId: id, reason: change.reason, policy: decision ? "approved" : "within" };
    applied = change.kind === "booking" ? await rates.applyBooking({ ...common, guestId: change.guestId }) : rates.applyType({ ...common, roomType: change.roomType, nights: change.nights });
  } catch (error) {
    await engine.update(id, (x) => {
      engine.step(x, "apply", { status: "failed", detail: `Could not change it: ${error.message}` });
      Object.assign(x, { status: "needs_attention", statusText: `The rate could not be changed: ${error.message}` });
    });
    return;
  }
  const done = change.kind === "booking" ? `${change.guestName}'s booking ${change.ref} is now ${qar(change.rate)} a night (was ${qar(policy.current)})` : `${change.roomType} ${change.nightsText} now sells at ${qar(change.rate)} (was ${qar(policy.current)}, ${pct(policy.changePct)}): new bookings get it, bookings already made keep their rate`;
  await engine.update(id, (x) => {
    x.data.applied = { id: applied.id, at: applied.at, clock: applied.clock };
    engine.step(x, "apply", { status: "done", detail: done });
    Object.assign(x, { statusText: "Rate changed: confirming" });
  });

  const approver = decision?.decider?.id ? directory.user(decision.decider.id) : null;
  const ccPerson = approver ? { id: approver.id, name: approver.displayName, upn: approver.userPrincipalName } : null;
  const subject = `Rate changed: ${subjectOf(change)} · ${qar(change.rate)}${change.kind === "booking" ? " a night" : ""}`;
  const email = await engine.email(id, {
    agentKey: w.lead,
    to: personContact(requester, "Asked for the change"),
    cc: ccPerson ? [personContact(ccPerson, "Approved the change")] : [],
    kind: "rate_change",
    subject,
    heading: "Rate change confirmed",
    subheading: `${subjectOf(change)} · asked in ${w.data.channel ?? "Microsoft Teams"}`,
    blocks: [
      { type: "paragraph", text: `${callName(requester.name)}, as you asked: ${done}.` },
      {
        type: "facts",
        rows: [
          ["Room type", change.roomType],
          change.kind === "booking" ? ["Booking", `${change.guestName} · ${change.ref}`] : ["Nights", change.nightsText],
          ["Rate", `${qar(policy.current)} → ${qar(change.rate)} (${pct(policy.changePct)})`],
          ["Approved", decision ? `${decision.by}${VIA[decision.via] ? ` ${VIA[decision.via]}` : ""}${decision.comment ? ` · “${decision.comment}”` : ""}` : `Within ${nameOf(w)}'s ${policy.limitPct}% limit: no approval needed`],
          ["Reference", applied.id],
        ],
      },
      { type: "callout", tone: "info", title: "Recorded", text: "The change, who asked and who approved it are in the mission's audit trail and the front office board's rates." },
    ],
    whatsappCopy: false,
    smsCopy: false,
  });
  await engine.update(id, (x) => engine.step(x, "confirm_email", emailStep(email, `Confirmation emailed to ${requester.name}${email.cc?.length ? `, copy to ${email.cc.map((c) => c.name).join(", ")}` : ""}`)));

  if (change.kind === "booking") {
    const guest = crm.get(change.guestId);
    if (guest) {
      const nights = guest.booking.checkIn && guest.booking.checkOut ? Math.max(1, Math.round((Date.parse(guest.booking.checkOut) - Date.parse(guest.booking.checkIn)) / 86_400_000)) : 1;
      const note = await engine.email(id, {
        agentKey: w.lead,
        to: guestContact(guest),
        kind: "rate_change_guest",
        subject: `Your stay: new nightly rate ${qar(change.rate)}`,
        heading: change.rate < policy.current ? `Good news, ${guest.title} ${guest.lastName}` : `An update to your stay, ${guest.title} ${guest.lastName}`,
        subheading: `${guest.booking.confirmation} · ${guest.booking.roomType}`,
        blocks: [
          { type: "paragraph", text: `We have updated the rate on your stay to ${qar(change.rate)} a night (it was ${qar(policy.current)}).` },
          { type: "facts", rows: [["Booking", guest.booking.confirmation], ["Room", guest.booking.roomType], ["New rate", `${qar(change.rate)} a night · ${qar(change.rate * nights)} for ${nights} night${nights === 1 ? "" : "s"}`]] },
        ],
      });
      const copies = engine.get(id)?.copies?.[note.id] ?? [];
      await engine.update(id, (x) => engine.step(x, "guest", emailStep(note, `${guest.fullName} told by email${copies.length ? ` and ${copies.join(" and ")}` : ""}`)));
    }
  }
  await engine.update(id, (x) => {
    engine.step(x, "notify", { status: x.data.teams ? "waiting" : "skipped", detail: x.data.teams ? `Telling ${requester.name} in Teams` : "Not asked in Teams" });
    Object.assign(x, { status: "completed", statusText: `${done}${decision ? ` · approved by ${decision.by}${VIA[decision.via] ? ` ${VIA[decision.via]}` : ""}` : ` · within ${nameOf(x)}'s limit`}` });
  });
  engine.emit("teams-notify", { workflowId: id });
}

export default {
  type: "rate_change",
  label: "Rate change",
  lead: "frontoffice",
  steps: STEPS.map((s) => ({ ...s, actor: "frontoffice" })),

  title: (w) => {
    const c = w.data.change;
    return c.kind === "booking" ? `Rate change · ${c.guestName} · ${qar(c.rate)} a night` : `Rate change · ${c.roomType} · ${c.nightsText} · ${qar(c.rate)}`;
  },

  /**
   * `change` ({ kind: type|booking, roomType, nights, nightsText, rate, guestId, guestName, ref, reason }), the `policy`
   * verdict (server/rates.js), the person who asked, the approver it is routed to and the Teams conversation to answer in.
   */
  async create(engine, { agent, change, policy, requester, approver = null, teams = null, channel = null }) {
    const lead = AGENTS[agent] ? agent : "frontoffice";
    const steps = STEPS.filter((s) => s.key !== "guest" || change.kind === "booking").map((s) => ({ ...s, actor: lead }));
    const name = AGENTS[lead].name;
    const verdict = policy.needsApproval ? `Needs approval: ${policy.reasons.join("; ")}` : `Within ${name}'s ${policy.limitPct}% limit and above the ${qar(policy.floor)} floor: ${name} changes it at once`;
    const where = channel ? ` in ${channel}` : teams ? " in Microsoft Teams" : "";
    return engine.create(
      { ...this, steps },
      {
        lead,
        guestId: change.guestId ?? null,
        guestName: change.guestName ?? null,
        trigger: "operator",
        data: { change, policy: { current: policy.current, changePct: policy.changePct, direction: policy.direction, limitPct: policy.limitPct, floor: policy.floor, belowFloor: policy.belowFloor, needsApproval: policy.needsApproval, reasons: policy.reasons, impact: policy.impact }, requester, approver, teams, channel, askedAt: nowIso() },
        steps: {
          request: { status: "done", ...(channel ? { title: `Rate change asked in ${channel}` } : {}), detail: `${requester.name} asked ${name}${where} to ${changeWhat(change, policy.current)}${change.reason ? ` (${change.reason})` : ""}` },
          policy: { status: "done", detail: `${pct(policy.changePct)} · ${verdict}` },
        },
      },
    );
  },

  async onRelease(engine, w) {
    if (!w.data.policy.needsApproval) {
      await engine.update(w.id, (x) => engine.step(x, "decision", { status: "skipped", detail: `Not needed: within ${nameOf(x)}'s limit` }));
      return carryOut(engine, w.id, null);
    }
    const decision = await askApprover(engine, w);
    return decision.approved ? carryOut(engine, w.id, decision) : rejected(engine, w.id, decision);
  },

  /** Interrupted while it waited for the approver (a restart): ask again. */
  async retry(engine, w) {
    if (w.status !== "needs_attention" || w.data.applied || w.data.decision) return null;
    const latest = await engine.update(w.id, (x) => void Object.assign(x, { status: "working", statusText: "Asking the approver again" }));
    this.onRelease(engine, latest).catch((error) => console.error(`[workflow] ${w.id} rate change retry failed:`, error.message));
    return latest;
  },
};
