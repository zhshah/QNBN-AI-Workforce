import { config } from "../config.js";
import { hhmm, hotelClock, parseTime } from "../clock.js";
import { crm, hotelToday } from "../crm.js";
import { availableTonight, waitlist } from "../inventory.js";
import { AGENTS, CONTACTS, guestContact } from "../personas.js";
import { agentAccess } from "../agent-access.js";
import { agentBrief, clip, conferenceTools, dateLabel, END_CALL, firstName, newId, nowIso, plural, QUEUED_NOTE, standInBrief } from "./common.js";
import { VENDOR } from "./transfer.js";

export const ARRIVAL_GRACE_MINUTES = 120;
// The partner's airport terms: the first hour after landing is free, then a supplement per started half hour.
const FREE_WAIT_MINUTES = 60;
const WAIT_RATE = 100;

const RECORD_ARRIVAL = {
  type: "function",
  name: "record_arrival_status",
  description: "Record what the guest said about arriving today, as soon as they tell you.",
  parameters: {
    type: "object",
    properties: {
      status: { type: "string", enum: ["arriving_late", "not_coming"] },
      new_eta: { type: "string", description: "When they now expect to reach the hotel, 24-hour HH:MM (arriving_late only)." },
      pickup_time: { type: "string", description: "If they have an airport pickup and their flight changed: the new landing time, 24-hour HH:MM." },
      reason: { type: "string", description: "Why they are late or not coming, in English." },
      notes: { type: "string", description: "Anything else they asked for, in English." },
    },
    required: ["status", "reason"],
  },
};

const RECORD_PICKUP = {
  type: "function",
  name: "record_pickup_change",
  description: "Record the partner's answer about moving the pickup, as soon as they give it.",
  parameters: {
    type: "object",
    properties: {
      accepted: { type: "boolean" },
      new_time: { type: "string", description: "The confirmed new pickup time, 24-hour HH:MM." },
      notes: { type: "string", description: "Chauffeur name or anything else they said, in English." },
    },
    required: ["accepted"],
  },
};

const RECORD_MEETUP = {
  type: "function",
  name: "record_meeting_point",
  description: "On the three-way call, record the meeting point the guest and the chauffeur agreed, as soon as both have confirmed it.",
  parameters: {
    type: "object",
    properties: {
      meeting_point: { type: "string", description: "Where they will meet, in English (for example 'Exit 2, by the taxi rank')." },
      chauffeur_eta_minutes: { type: "integer", description: "How many minutes the chauffeur needs to get there." },
      guest_location: { type: "string", description: "Where the guest is waiting now, in English." },
      chauffeur_waiting_since: { type: "string", description: "If the chauffeur said since when he has been waiting (the landing time), 24-hour HH:MM." },
      vehicle: { type: "string", description: "Car and plate exactly as the chauffeur said them on this call. Leave it out if he did not say them; never guess." },
      notes: { type: "string", description: "How to recognise each other, in English." },
    },
    required: ["meeting_point", "chauffeur_eta_minutes"],
  },
};

const qarText = (amount) => `QAR ${Number(amount).toLocaleString("en-US")}`;
const nightsOf = (b) => Math.round((new Date(b.checkOut) - new Date(b.checkIn)) / 86_400_000);
const lateText = (minutes) => (minutes >= 60 ? `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, "0")} min` : `${minutes} min`);
const pickupOf = (guest) => (guest.reservations ?? []).find((r) => r.service === "airport_transfer" && r.date === guest.booking.checkIn && r.status !== "cancelled") ?? null;
const emailStep = (emails) => {
  const blocked = emails.find((e) => e.blocked);
  if (blocked) return { status: "failed", detail: blocked.reason, blocked: true };
  const failed = emails.find((e) => e.status === "failed");
  if (failed) return { status: "failed", detail: `Failed: ${failed.reason}` };
  const preview = emails.find((e) => e.status === "preview");
  if (preview) return { status: "preview", detail: `Preview only (${preview.reason})` };
  if (emails.some((e) => e.status === "simulated")) return { status: "done", detail: `${emails.map((e) => e.to.name).join(" and ")} notified by email (practice run: recorded, not sent)` };
  return { status: "done", detail: `${emails.map((e) => e.to.name).join(" and ")} notified by email${emails.some((e) => e.status !== "sent") ? QUEUED_NOTE : ""}` };
};

/** The guest will not come (or never answered by the night audit): charge per policy, release the room, look at the waitlist. */
async function recordNoShow(engine, id, { via }) {
  let w = await engine.update(id, (x) => {
    if (x.data.noShow || x.status === "completed") return false;
    engine.step(x, "decision", { status: "done", detail: via === "call" ? "Not arriving today: no-show under the guarantee policy" : "Could not reach the guest by the night audit: no-show under the policy" });
    engine.step(x, "pickup", { status: "skipped", detail: "No pickup to move" });
    Object.assign(x, { status: "working", statusText: `${AGENTS.finance.name} is settling the no-show charge` });
    engine.step(x, "no_show_charge", { status: "running", detail: `Applying the policy to ${x.data.booking.guarantee}…` });
  });
  if (!w) return null;
  await engine.pause(1800);
  const { booking: b, policy: p } = w.data;
  // The Platinum benefit is a waiver and the first night a charge: both under the finance agent's access policy.
  const waived = p.waived && (await engine.permitted(id, { agent: "finance", op: "fee.waive", amount: b.nightlyRate, what: `waive the ${qarText(b.nightlyRate)} no-show charge (Platinum benefit)` })).ok;
  const due = waived ? 0 : p.waived ? b.nightlyRate : p.fee;
  const posted = due > 0 && (await engine.permitted(id, { agent: "finance", op: "charge.post", amount: due, what: `post the ${qarText(due)} no-show charge to ${b.guarantee}`, step: "no_show_charge" })).ok;
  const charge = { fee: posted ? due : 0, waived, blocked: due > 0 && !posted };
  await crm.update(
    w.guestId,
    (g) => {
      if (posted && !g.folio.charges.some((c) => c.workflowId === id)) {
        g.folio.charges.push({ id: newId("F"), date: b.checkIn, description: "No-show charge: first night (guarantee policy)", amount: due, category: "no_show", workflowId: id });
        g.folio.payments.push({ date: b.checkIn, description: `Guarantee charged: ${b.guarantee}`, amount: due, workflowId: id });
      }
    },
    "AI agent (finance)",
  );
  const before = availableTonight(crm.list(), hotelToday(), b.roomType);
  w = await engine.update(id, (x) => {
    if (!charge.blocked) engine.step(x, "no_show_charge", { status: "done", detail: waived ? "Charge waived: Platinum once-a-year benefit" : `${qarText(due)} first-night charge posted and settled on ${b.guarantee}` });
    x.statusText = `${AGENTS.frontoffice.name} is releasing the room`;
    engine.step(x, "release", { status: "running", detail: `Releasing ${plural(b.nights, "room-night")} of ${b.roomType}…` });
  });
  await engine.pause(1500);
  await crm.update(
    w.guestId,
    (g) => {
      g.booking.status = "NoShow";
      g.booking.noShow = { recordedAt: nowIso(), clock: hotelClock.hhmm(), fee: charge.fee, waived: charge.waived, reason: w.data.outcome?.reason ?? null, nightsReleased: b.nights, source: "AI agent (front office)", workflowId: id };
    },
    "AI agent (front office)",
  );
  const after = availableTonight(crm.list(), hotelToday(), b.roomType);
  // A background (autopilot) no-show is matched to the autopilot's waitlist callers, a demo one to the demo waitlist.
  const match = waitlist().find((e) => e.roomType === b.roomType && e.checkIn === b.checkIn && Boolean(e.autopilot) === Boolean(w.data.autopilot) && !engine.list().some((x) => x.type === "waitlist_offer" && x.data.entry.id === e.id));
  w = await engine.update(id, (x) => {
    x.data.noShow = { fee: charge.fee, waived: charge.waived, blocked: charge.blocked, nights: b.nights, availableBefore: before, availableAfter: after, clock: hotelClock.hhmm() };
    x.data.waitlistMatch = match ? { entryId: match.id, name: `${match.title} ${match.firstName} ${match.lastName}`, nights: match.nights, maxRate: match.maxRate } : null;
    engine.step(x, "release", { status: "done", detail: `Released ${plural(b.nights, "room-night")} (${dateLabel(b.checkIn)} to ${dateLabel(b.checkOut)}) · ${b.roomType} free tonight ${before} → ${after}${match ? ` · waitlist match: ${x.data.waitlistMatch.name}` : ""}` });
    x.statusText = "Emailing the guest and revenue";
  engine.step(x, "emails", { status: "running", detail: "Sending the emails…" });
  });

  const guest = crm.get(w.guestId);
  const o = w.data.outcome;
  const guestEmail = await engine.email(id, {
    agentKey: "frontoffice",
    to: guestContact(guest),
    kind: "no_show_notice",
    subject: `Reservation ${b.confirmation} cancelled - we hope to welcome you soon`,
    heading: "Your reservation has been cancelled",
    subheading: `${b.confirmation} · ${b.roomType} · ${dateLabel(b.checkIn)}`,
    blocks: [
      { type: "paragraph", text: `Dear ${w.guestName}, ${o ? `thank you for speaking with us${o.reason ? ` and sorry to hear about ${o.reason.charAt(0).toLowerCase()}${o.reason.slice(1).replace(/\.$/, "")}` : ""}.` : "we tried to reach you about today's arrival."} As agreed, we have cancelled your stay.` },
      { type: "facts", rows: [["Reservation", `${b.confirmation} · ${b.roomType}`], ["Dates", `${dateLabel(b.checkIn)} to ${dateLabel(b.checkOut)} (${plural(b.nights, "night")})`], ["Recorded as", "No-show on the arrival day"], ["Charge", charge.waived ? "Waived (Platinum benefit)" : charge.blocked ? "To be confirmed by our front office" : `${qarText(charge.fee)} (first night) to ${b.guarantee}`], ["Other nights", "Cancelled without charge"]] },
      { type: "callout", tone: "info", title: "Our late-arrival policy", text: "Guaranteed rooms are held all night on the arrival day. When a guest will not arrive, the first night is charged to the guarantee and the rest of the stay is released." },
      { type: "paragraph", text: `Whenever you are ready to travel, reply to this email and we will gladly rebook you. ${AGENTS.frontoffice.name}, Front Office Agent.` },
    ],
  });
  const revenue = await engine.email(id, {
    agentKey: "frontoffice",
    to: CONTACTS.revenue_manager,
    kind: "inventory_release",
    subject: `Room released: ${b.roomType} · ${plural(b.nights, "night")} back on sale${match ? " · waitlist match" : ""}`,
    heading: "No-show: room released",
    subheading: `${b.confirmation} · ${w.guestName}`,
    blocks: [
      { type: "facts", rows: [["Room type", b.roomType], ["Nights released", `${plural(b.nights, "night")}: ${dateLabel(b.checkIn)} to ${dateLabel(b.checkOut)}`], ["Free tonight", `${before} → ${after}`], ["No-show revenue", charge.waived ? "Waived (Platinum)" : charge.blocked ? "Not posted: blocked by policy" : qarText(charge.fee)], ["Guest's reason", o?.reason ?? "No answer by the night audit"]] },
      { type: "callout", tone: match ? "ok" : "info", title: match ? `Waitlist match: ${w.data.waitlistMatch.name}` : "No waitlist match", text: match ? `Asked for a ${match.roomType} tonight (${plural(match.nights, "night")}, up to ${qarText(match.maxRate)} per night). ${AGENTS.frontoffice.name} can offer it by phone from the dashboard.` : "The nights are back on sale in all channels." },
    ],
  });
  const emailState = emailStep([guestEmail, revenue]);
  await engine.update(id, (x) => {
    engine.step(x, "emails", { ...emailState, emailId: guestEmail.id });
    engine.step(x, "booking", { status: "done", detail: `Reservation ${b.confirmation} marked no-show${charge.fee ? ` · ${qarText(charge.fee)} charged` : ""}` });
    Object.assign(x, { status: "completed", statusText: `No-show recorded · ${b.roomType} released${x.data.waitlistMatch ? ` · waitlist match: ${x.data.waitlistMatch.name}` : ""}` });
  });
  return engine.get(id);
}

/** The guest is running late: the room stays held, the pickup moves with the flight. */
async function holdRoom(engine, id) {
  const w = await engine.update(id, (x) => {
    engine.step(x, "decision", { status: "done", detail: `Guaranteed late arrival: room held for ${x.data.outcome.newEta} at no extra cost` });
    engine.step(x, "no_show_charge", { status: "skipped", detail: "Not needed: the guest is still coming" });
    engine.step(x, "release", { status: "skipped", detail: "Room held" });
    Object.assign(x, { status: "working", statusText: `Holding the room for ${x.data.outcome.newEta}` });
  });
  const o = w.data.outcome;
  await crm.update(
    w.guestId,
    (g) => {
      g.booking.arrival = { ...g.booking.arrival, eta: o.newEta, confirmed: true, source: "AI agent (front office)" };
      g.booking.lateArrival = { eta: o.newEta, reason: o.reason, heldUntil: "02:00 night audit", clock: hotelClock.hhmm(), source: "AI agent (front office)", workflowId: id };
    },
    "AI agent (front office)",
  );
  const pickup = pickupOf(crm.get(w.guestId));
  if (!pickup) {
    await engine.update(id, (x) => engine.step(x, "pickup", { status: "skipped", detail: "No airport pickup booked" }));
    return finishHeld(engine, id);
  }
  if (w.data.meetup) return pickupRecovered(engine, id, pickup);
  const newTime = o.pickupTime ?? hhmm(parseTime(o.newEta) - 50);
  await engine.update(id, (x) => {
    x.data.pickup = { reservationId: pickup.id, from: pickup.time, to: newTime, vendorReference: pickup.vendorReference ?? null, vehicle: pickup.vehicle ?? "sedan", accepted: null };
    engine.addCall(x, { purpose: "retime_pickup", agent: "transport", contact: "transport_vendor", status: "queued" });
    Object.assign(x, { status: "waiting_call", statusText: `${AGENTS.transport.name} will move the pickup to ${newTime}` });
    engine.step(x, "pickup", { status: "waiting", detail: `Ready: ${AGENTS.transport.name} will ask ${VENDOR.name} to move the ${pickup.time} pickup to ${newTime}` });
  });
}

/**
 * The guest could not find the chauffeur and the front office agent sorted it out on a three-way call. The transport
 * agent updates the booking once Finance has settled the extra waiting time; Operations prepares a welcome.
 */
async function pickupRecovered(engine, id, pickup) {
  const ref = pickup.vendorReference ?? "the hotel's booking";
  let w = await engine.update(id, (x) => {
    engine.insertSteps(x, "pickup", [
      { key: "waiting_time", actor: "finance", title: "Settle the chauffeur's extra waiting time" },
      { key: "welcome", actor: "operations", title: "Prepare a welcome after the airport mix-up" },
    ]);
    x.data.pickup = { reservationId: pickup.id, from: pickup.time, to: x.data.meetup.meetAt, vendorReference: pickup.vendorReference ?? null, vehicle: pickup.vehicle ?? "sedan", accepted: true, live: true };
    Object.assign(x, { status: "working", statusText: `${AGENTS.transport.name} is updating ${ref} with ${VENDOR.name}` });
    engine.step(x, "pickup", { status: "running", detail: `Updating ${ref} with the meeting point from the three-way call; asking ${AGENTS.finance.name} about the waiting time…` });
    engine.step(x, "waiting_time", { status: "running", detail: `Checking ${VENDOR.name}'s waiting-time terms…` });
  });
  const m = w.data.meetup;
  await engine.pause(1800);

  const landed = parseTime(m.waitingSince) ?? parseTime(w.data.arrival.landed) ?? parseTime(w.data.outcome?.pickupTime);
  const meet = parseTime(m.meetAt);
  const waited = landed != null && meet != null ? Math.max(0, meet - landed) : null;
  const extra = Math.max(0, (waited ?? 0) - FREE_WAIT_MINUTES);
  const supplement = extra ? Math.ceil(extra / 30) * WAIT_RATE : 0;
  // The finance agent approves within its own approval limit (Access management; the hotel's threshold by default).
  const limit = agentAccess.profile("finance")?.ops["po.approve"].limit ?? config.finance.approvalThreshold;
  const within = agentAccess.allows("finance", "po.approve", { amount: supplement });
  w = await engine.update(id, (x) => {
    x.data.waiting = { landed: landed == null ? null : hhmm(landed), meetAt: m.meetAt, minutes: waited, freeMinutes: FREE_WAIT_MINUTES, supplement, withinLimit: within, clock: hotelClock.hhmm() };
    engine.step(x, "waiting_time", {
      status: "done",
      detail:
        waited == null
          ? `No landing time on record: ${AGENTS.finance.name} checks the waiting time on ${VENDOR.name}'s invoice`
          : supplement
            ? `${waited} min from landing (${hhmm(landed)}) to pickup, ${FREE_WAIT_MINUTES} free: ${qarText(supplement)} supplement ${within ? (limit == null ? "approved (no limit set)" : `approved within the QAR ${limit} limit`) : `sent to ${config.finance.managerName} (${supplement > (limit ?? Infinity) ? `above QAR ${limit}` : `${AGENTS.finance.name} may not approve it alone`})`}, absorbed as service recovery, not billed to the guest`
            : `${waited} min from landing: within the ${FREE_WAIT_MINUTES} free minutes, no supplement`,
    });
    x.statusText = `${AGENTS.transport.name} is confirming the meeting point to ${VENDOR.name}`;
  });
  await crm.update(
    w.guestId,
    (g) => {
      const r = g.reservations.find((x) => x.id === pickup.id);
      if (r) Object.assign(r, { time: m.meetAt, notes: `Meeting point moved to ${m.point} on a three-way call at ${m.clock}` });
    },
    "AI agent (transport)",
  );
  const partner = await engine.email(id, {
    agentKey: "transport",
    to: CONTACTS.transport_vendor,
    kind: "pickup_meetup",
    subject: `${ref}: new meeting point for ${w.guestName} at ${m.meetAt}`,
    heading: "Meeting point confirmed",
    subheading: `${ref} · ${w.guestName} · today`,
    blocks: [
      { type: "paragraph", text: `Hello ${CONTACTS.transport_vendor.standIn?.name ?? "team"}, thank you for having ${firstName(m.chauffeur)} join our call with the guest. For your records, this is what the three of us agreed.` },
      { type: "facts", rows: [["Booking", ref], ["Guest", w.guestName], ["Chauffeur", m.chauffeur], ["Meeting point", m.point], ["Guest waiting at", m.guestLocation ?? m.point], ["Meeting time", `${m.meetAt} (${m.etaMinutes} min after the call)`], ["Vehicle", m.vehicle ?? pickup.vehicle ?? "sedan"]] },
      supplement
        ? { type: "callout", tone: "ok", title: `Waiting-time supplement approved: ${qarText(supplement)}`, text: `${waited} minutes from landing to pickup, of which ${FREE_WAIT_MINUTES} are free. Please add it to the invoice for ${ref}; approved by ${AGENTS.finance.name}, our Finance agent.` }
        : { type: "callout", tone: "info", title: "No waiting-time supplement", text: `The pickup is within your ${FREE_WAIT_MINUTES} free minutes after landing.` },
      { type: "paragraph", text: `${AGENTS.transport.name}, Transport Coordination Agent.` },
    ],
  });
  w = await engine.update(id, (x) => {
    engine.step(x, "pickup", { status: partner.status === "failed" ? "failed" : "done", detail: `Resolved live on a three-way call: ${m.chauffeur} meets ${x.guestName} at ${m.point} at ${m.meetAt} · ${ref} updated and confirmed to ${VENDOR.name}`, emailId: partner.id });
    Object.assign(x, { statusText: `${AGENTS.operations.name} is preparing the welcome` });
    engine.step(x, "welcome", { status: "running", detail: "Arranging express check-in and a welcome amenity…" });
  });
  await engine.pause(1500);

  const o = w.data.outcome;
  const b = w.data.booking;
  const readyBy = hhmm((parseTime(o.newEta) ?? meet + 45) - 15);
  const housekeeping = await engine.email(id, {
    agentKey: "operations",
    to: CONTACTS.housekeeping_supervisor,
    kind: "welcome_prep",
    subject: `Welcome amenity by ${readyBy}: ${w.guestName}, arriving about ${o.newEta}`,
    heading: "Service recovery: welcome amenity",
    subheading: `${b.roomType} · ${w.guestName} (${b.tier})`,
    blocks: [
      { type: "paragraph", text: `Hello ${firstName(CONTACTS.housekeeping_supervisor.name)}, ${w.guestName} had a long wait at the airport before meeting the chauffeur. Please make the arrival effortless.` },
      { type: "facts", rows: [["Guest", `${w.guestName} (${b.tier})`], ["Room type", b.roomType], ["Arriving", `about ${o.newEta}`], ["Amenity", "Fruit plate, dates and a handwritten welcome note"], ["Ready by", readyBy], ["Check-in", "Express check-in at the car, key ready at the door"]] },
      { type: "paragraph", text: `${AGENTS.operations.name}, Operations Agent.` },
    ],
  });
  await engine.update(id, (x) => {
    x.data.welcome = { readyBy, amenity: "Fruit plate, dates and a welcome note", checkIn: "Express check-in at the car" };
    engine.step(x, "welcome", { status: housekeeping.status === "failed" ? "failed" : "done", detail: `Express check-in at the car on arrival (about ${o.newEta}) and a welcome amenity in the room by ${readyBy}`, emailId: housekeeping.id });
  });
  return finishHeld(engine, id);
}

async function finishHeld(engine, id) {
  let w = await engine.update(id, (x) => {
    Object.assign(x, { status: "working", statusText: "Emailing the guest and the front office" });
  engine.step(x, "emails", { status: "running", detail: "Sending the emails…" });
  });
  const { outcome: o, pickup: p, booking: b, meetup: m } = w.data;
  if (p?.accepted && !p.live) {
    await crm.update(
      w.guestId,
      (g) => {
        const r = g.reservations.find((x) => x.id === p.reservationId);
        if (r) Object.assign(r, { time: p.to, notes: `Moved from ${p.from}: flight delayed` });
      },
      "AI agent (transport)",
    );
  }
  const guest = crm.get(w.guestId);
  const pickupText = m
    ? `${m.chauffeur} meets you at ${m.point} at ${m.meetAt}${m.vehicle ? ` · ${m.vehicle}` : ""}`
    : p
      ? p.accepted
        ? `Moved to ${p.to} with ${VENDOR.name}${p.notes ? ` (${p.notes})` : ""}`
        : "Our front desk will confirm the new time"
      : "Not booked";
  const guestEmail = await engine.email(id, {
    agentKey: "frontoffice",
    to: guestContact(guest),
    kind: "late_arrival_hold",
    subject: m ? `Your chauffeur is on his way - ${m.point}, ${m.meetAt}` : `We're holding your room tonight - ${b.confirmation}`,
    heading: m ? "See you shortly" : "Your room is waiting for you",
    subheading: `${b.roomType} · arriving about ${o.newEta}`,
    blocks: [
      {
        type: "paragraph",
        text: m
          ? `Dear ${w.guestName}, we are sorry you had trouble finding your driver. As agreed on our call with ${firstName(m.chauffeur)}, here are the details. Your room is held and ready for an express check-in.`
          : `Dear ${w.guestName}, thank you for letting us know. There is no need to rush: your room is held for you tonight at no extra cost.`,
      },
      { type: "facts", rows: [["Reservation", `${b.confirmation} · ${b.roomType}`], ["New arrival time", o.newEta], ["Airport pickup", pickupText], ["Late check-in", "The front desk is open 24 hours"]] },
      ...(m?.notes ? [{ type: "callout", tone: "info", title: "How to find each other", text: m.notes }] : []),
      { type: "paragraph", text: `${m ? "See you soon." : "Safe travels, and see you tonight."} ${AGENTS.frontoffice.name}, Front Office Agent.` },
    ],
  });
  const notice = await engine.email(id, {
    agentKey: "frontoffice",
    to: CONTACTS.front_office_manager,
    kind: "front_office_notice",
    subject: `Late arrival hold: ${w.guestName} · ETA ${o.newEta} · do not release`,
    heading: "Late arrival: hold the room",
    subheading: `${b.confirmation} · ${b.roomType}`,
    blocks: [
      {
        type: "facts",
        rows: [
          ["Guest", `${w.guestName} (${b.tier})`],
          ["Reason", o.reason],
          ["New ETA", o.newEta],
          ["Guarantee", b.guarantee],
          ["Pickup", m ? `Could not find the chauffeur: three-way call with ${m.chauffeur}, meet at ${m.point} at ${m.meetAt}` : p ? `${p.from} → ${p.to}${p.accepted ? " (confirmed by the partner)" : " (not confirmed)"}` : "None"],
          ...(w.data.welcome ? [["Welcome", `${w.data.welcome.checkIn}; amenity by ${w.data.welcome.readyBy}`]] : []),
        ],
      },
      { type: "callout", tone: "info", title: "Keep the room until the night audit", text: "Guaranteed late arrival: do not release the room before the 2:00 AM night audit." },
    ],
  });
  const emailState = emailStep([guestEmail, notice]);
  await engine.update(id, (x) => {
    engine.step(x, "emails", { ...emailState, emailId: guestEmail.id });
    engine.step(x, "booking", { status: "done", detail: `Arrival ${o.newEta} · late arrival hold${m ? ` · chauffeur meets the guest at ${m.meetAt}` : p?.accepted ? ` · pickup ${p.to}` : ""}` });
    Object.assign(x, { status: "completed", statusText: `Room held for a ${o.newEta} arrival${m ? ` · chauffeur found on a three-way call` : p?.accepted ? ` · pickup moved to ${p.to}` : ""}` });
  });
}

export default {
  type: "late_arrival",
  label: "Late arrival",
  lead: "frontoffice",
  steps: [
    { key: "detect", actor: "frontoffice", title: "Spot the overdue arrival on the hotel clock" },
    { key: "policy", actor: "frontoffice", title: "Check the guarantee and the late-arrival policy" },
    { key: "guest_call", actor: "frontoffice", title: "Call the guest" },
    { key: "decision", actor: "frontoffice", title: "Hold the room or record a no-show" },
    { key: "no_show_charge", actor: "finance", title: "Post the no-show charge per policy" },
    { key: "pickup", actor: "transport", title: "Move the airport pickup with the partner" },
    { key: "release", actor: "frontoffice", title: "Release the room-nights to inventory" },
    { key: "emails", actor: "frontoffice", title: "Notify the guest and the team" },
    { key: "booking", actor: "booking", title: "Update the booking in the CRM" },
  ],

  title: (w) => `Late arrival: ${w.guestName} (due ${w.data.arrival.eta ?? "today"})`,

  /** Started by the arrival watch two hours after the expected arrival, or from the dashboard. */
  async create(engine, { guest, trigger = "watch" }) {
    const b = guest.booking;
    const existing = engine.list().find((w) => w.type === this.type && w.guestId === guest.id && w.data.booking.checkIn === b.checkIn);
    if (existing) return existing;
    const eta = parseTime(b.arrival?.eta);
    const late = eta == null ? null : Math.max(0, hotelClock.minutes() - eta);
    const waived = guest.loyalty.tier === "Platinum";
    const flight = b.arrival?.flight ?? null;
    return engine.create(this, {
      guestId: guest.id,
      guestName: guest.fullName,
      trigger,
      data: {
        arrival: { eta: eta == null ? null : hhmm(eta), flight, landed: b.arrival?.landed ?? null, minutesLate: late, detectedClock: hotelClock.hhmm() },
        booking: { confirmation: b.confirmation, roomType: b.roomType, checkIn: b.checkIn, checkOut: b.checkOut, nights: nightsOf(b), nightlyRate: b.nightlyRate, guarantee: b.guarantee ?? "Credit card on file", tier: guest.loyalty.tier },
        policy: { graceMinutes: ARRIVAL_GRACE_MINUTES, fee: waived ? 0 : b.nightlyRate, waived },
        outcome: null,
        noShow: null,
        pickup: null,
        waitlistMatch: null,
      },
      steps: {
        detect: {
          status: "done",
          detail: `Due ${eta == null ? "today" : hhmm(eta)}${flight ? ` (${flight})` : ""} · hotel clock ${hotelClock.hhmm()}${late ? ` · ${lateText(late)} late` : ""} · not checked in`,
        },
      },
    });
  },

  async onRelease(engine, w) {
    await engine.update(w.id, (x) => {
      Object.assign(x, { status: "working", statusText: `${AGENTS.frontoffice.name} is checking the booking guarantee` });
      engine.step(x, "policy", { status: "running", detail: "Reading the reservation, the guarantee and the late-arrival policy…" });
    });
    await engine.pause(1800);
    await engine.update(w.id, (x) => {
      const { booking: b, policy: p } = x.data;
      engine.step(x, "policy", {
        status: "done",
        detail: `${b.guarantee} · ${b.roomType}, ${plural(b.nights, "night")} at ${qarText(b.nightlyRate)} · if not coming: ${p.waived ? "no-show charge waived (Platinum)" : `first night ${qarText(p.fee)} charged`}, other nights released`,
      });
      engine.addCall(x, { purpose: "arrival_check", agent: "frontoffice", contact: `guest:${x.guestId}`, status: "queued" });
      Object.assign(x, { status: "waiting_call", statusText: `${AGENTS.frontoffice.name} will call ${x.guestName}` });
      engine.step(x, "guest_call", { status: "waiting", detail: `Ready: ${AGENTS.frontoffice.name} will call ${x.guestName}` });
    });
  },

  calls: {
    arrival_check: {
      step: "guest_call",
      title: (w) => `${AGENTS.frontoffice.name} calls ${w.guestName} about today's arrival`,
      brief(w) {
        const guest = crm.get(w.guestId);
        const { arrival: a, booking: b, policy: p } = w.data;
        const pickup = pickupOf(guest);
        const driver = CONTACTS.chauffeur;
        const landed = parseTime(a.landed);
        return {
          instructions: agentBrief({
            agent: AGENTS.frontoffice,
            contact: guestContact(guest),
            goal: `Find out whether ${w.guestName} is still arriving today and whether they need help: they are past their expected arrival time and have not checked in. Then apply the hotel's late-arrival policy.`,
            facts: [
              `Reservation ${b.confirmation}: ${b.roomType}, ${plural(b.nights, "night")} from today at ${qarText(b.nightlyRate)} per night, guaranteed with ${b.guarantee}.`,
              `Expected arrival ${a.eta ?? "today"}${a.flight ? ` (flight ${a.flight})` : ""}; the hotel clock now says ${hotelClock.hhmm()}.`,
              landed != null && landed <= hotelClock.minutes() && `Flight status: the flight landed at ${a.landed}.`,
              pickup && `They have an airport pickup booked with ${VENDOR.name} at ${pickup.time}${pickup.vendorReference ? ` (reference ${pickup.vendorReference})` : ""}. The chauffeur, ${driver.name}, tracks the flight, and you can add him to this call.`,
              `Policy: guaranteed rooms are held all night. If the guest is running late, the room stays held at no extra cost and ${AGENTS.transport.name}, the transport agent, moves any airport pickup. If the guest will not arrive today, the booking becomes a no-show: ${p.waived ? "the first-night charge is waived as a Platinum benefit" : `the first night (${qarText(p.fee)}) is charged to the guarantee card`}, the other nights are cancelled and the room is released.`,
            ],
            steps: [
              `Ask whether you are speaking with ${w.guestName} before discussing the booking.`,
              "Say the hotel expected them earlier today and you are checking they are all right. Ask whether they are still coming today or need any help.",
              "If they are running late: reassure them the room is held, and ask what time they will reach the hotel.",
              pickup &&
                `If they are already at the airport but cannot find the chauffeur, say you will bring him into this call and call add_to_call. When ${firstName(driver.name)} joins, ask him exactly where he is waiting, ask the guest where they are, agree one meeting point and how many minutes he needs, and call record_meeting_point. Then thank ${firstName(driver.name)}, call remove_from_call and finish with the guest.`,
              pickup && "If their flight is delayed and they are not at the airport yet, ask for the new landing time and say the transport agent moves the pickup right after this call; do not add anyone to the call.",
              "If they will not come today: be understanding, explain the policy in one sentence and offer to help them rebook another date. Do not argue about the charge.",
              "As soon as you know whether and when they will arrive, call record_arrival_status.",
              "Say the confirmation follows by email.",
            ].filter(Boolean),
            rules: [
              "Never promise to waive a charge the policy applies; offer to pass the request to the Front Office Manager instead.",
              pickup && `On a three-way call, speak to one person at a time and begin every turn with the name of the person you are talking to, for example "${firstName(driver.name)}, ..." or "${guest.title} ${guest.lastName}, ...".`,
            ].filter(Boolean),
          }),
          tools: [RECORD_ARRIVAL, ...(pickup ? [...conferenceTools(driver), RECORD_MEETUP] : []), END_CALL],
        };
      },
      /** Who can be added to this call: the chauffeur, when the guest has an airport pickup today. */
      conference(w) {
        const guest = crm.get(w.guestId);
        const pickup = pickupOf(guest);
        if (!pickup) return null;
        const driver = CONTACTS.chauffeur;
        return {
          contact: "chauffeur",
          standIn: standInBrief({
            contact: driver,
            intro: `You are ${driver.name}, a chauffeur with ${VENDOR.name} in Doha, at Hamad International Airport to pick up ${w.guestName}, a guest of ${config.hotel.name} (booking ${pickup.vendorReference ?? "for the hotel"}).`,
            greeting: `${VENDOR.name}, ${firstName(driver.name)} speaking.`,
            situation: `The hotel's AI front office agent adds you to her call with ${w.guestName}, who cannot find you. You can hear both of them.`,
            behaviour: `${guest.rehearsal?.chauffeur ?? "You are at the meeting point in the arrivals hall holding a name sign. Explain where you are, offer to come to wherever the guest is and say how many minutes you need."} Only answer what you are asked, in one or two short sentences.`,
          }),
        };
      },
      standIn(w) {
        const guest = crm.get(w.guestId);
        const { arrival: a, booking: b } = w.data;
        return standInBrief({
          contact: guestContact(guest),
          intro: `You are ${w.guestName}, a traveller with a reservation at ${config.hotel.name}.`,
          greeting: `Hello, ${firstName(w.guestName)} speaking.`,
          situation: `You booked a ${b.roomType} for ${plural(b.nights, "night")} from today and told the hotel you would arrive at ${a.eta ?? "the afternoon"}. The hotel is calling you.`,
          behaviour: guest.rehearsal?.lateArrival ?? "You are still coming, about two hours later than planned because your flight was delayed. Give a new arrival time two hours after your original one.",
        });
      },
      tools: {
        async record_arrival_status(engine, w, call, args) {
          const status = ["arriving_late", "not_coming"].includes(args.status) ? args.status : null;
          if (!status) return { output: { error: "status must be arriving_late or not_coming" }, label: "Arrival update needs a status" };
          const newEta = status === "arriving_late" ? parseTime(args.new_eta) : null;
          if (status === "arriving_late" && newEta == null) return { output: { error: "Ask what time they will reach the hotel, then record it." }, label: "Arrival update needs the new time" };
          const pickup = parseTime(args.pickup_time);
          await engine.update(w.id, (x) => {
            x.data.outcome = { status, newEta: newEta == null ? null : hhmm(newEta), pickupTime: pickup == null ? null : hhmm(pickup), reason: clip(args.reason, 200), notes: clip(args.notes, 200), clock: hotelClock.hhmm() };
            const o = x.data.outcome;
            engine.step(x, "guest_call", { status: "done", detail: status === "not_coming" ? `Not coming today: ${o.reason ?? "trip cancelled"}` : `Running late: ${o.reason ?? "delayed"} · new arrival ${o.newEta}${o.pickupTime ? ` · lands ${o.pickupTime}` : ""}` });
            x.statusText = status === "not_coming" ? `${x.guestName} is not coming today` : `${x.guestName} arrives at ${o.newEta}`;
          });
          const waived = w.data.policy.waived;
          const met = w.data.meetup;
          const driver = firstName(CONTACTS.chauffeur.name);
          return {
            output: {
              ok: true,
              next:
                status === "not_coming"
                  ? `Confirm the reservation is cancelled under the policy (${waived ? "the first-night charge is waived" : `first night ${qarText(w.data.policy.fee)} charged to the guarantee`}), that the details follow by email, offer to help rebook later, then say goodbye and call end_call.`
                  : met
                    ? `Confirm the room is held for ${hhmm(newEta)} at no extra cost, that ${driver} meets them at ${met.point} and that a confirmation follows by email; say goodbye and call end_call.`
                    : pickupOf(crm.get(w.guestId))
                      ? `Confirm the room is held for ${hhmm(newEta)} at no extra cost. If they are at the airport and cannot find the chauffeur, bring ${driver} into this call now with add_to_call and agree the meeting point first; otherwise say ${AGENTS.transport.name} moves the pickup right after this call. When everything is settled, say a confirmation follows by email, say goodbye and call end_call.`
                      : `Confirm the room is held for ${hhmm(newEta)} at no extra cost and that a confirmation follows by email; say goodbye and call end_call.`,
            },
            label: status === "not_coming" ? `${w.guestName} is not coming: no-show under the policy` : `${w.guestName} arrives at ${hhmm(newEta)}: room held`,
            detail: clip(args.reason, 200),
            crm: true,
          };
        },
        async record_meeting_point(engine, w, call, args) {
          const point = clip(args.meeting_point, 120);
          if (!point) return { output: { error: "Agree one meeting point with both of them first, then record it." }, label: "Meeting point needed" };
          const minutes = Math.min(60, Math.max(1, Math.round(Number(args.chauffeur_eta_minutes) || 5)));
          const since = parseTime(args.chauffeur_waiting_since);
          const driver = CONTACTS.chauffeur.name;
          const updated = await engine.update(w.id, (x) => {
            x.data.meetup = {
              point,
              guestLocation: clip(args.guest_location, 120),
              etaMinutes: minutes,
              meetAt: hhmm(hotelClock.minutes() + minutes),
              vehicle: clip(args.vehicle, 80),
              notes: clip(args.notes, 200),
              waitingSince: since == null ? null : hhmm(since),
              chauffeur: driver,
              clock: hotelClock.hhmm(),
            };
            engine.step(x, "pickup", { status: "running", detail: `Three-way call: ${driver} meets ${x.guestName} at ${point} at ${x.data.meetup.meetAt}` });
          });
          const m = updated.data.meetup;
          return {
            output: {
              ok: true,
              meet_at: m.meetAt,
              next: `Confirm ${m.point} at ${m.meetAt} with both of them, thank ${firstName(driver)} and call remove_from_call. Then${updated.data.outcome ? "" : " call record_arrival_status with the time they now expect to reach the hotel, and"} finish with the guest.`,
            },
            label: `Meeting point agreed: ${m.point} at ${m.meetAt}`,
            detail: `${driver} there in ${plural(minutes, "minute")}${m.vehicle ? ` · ${m.vehicle}` : ""}`,
            crm: true,
          };
        },
      },
      async after(engine, w) {
        let o = w.data.outcome;
        // They met the chauffeur on the call but the arrival time was never recorded: about 45 minutes after the meeting.
        if (!o && w.data.meetup) {
          const updated = await engine.update(w.id, (x) => {
            x.data.outcome = { status: "arriving_late", newEta: hhmm(parseTime(x.data.meetup.meetAt) + 45), pickupTime: null, reason: "Could not find the chauffeur at the airport", notes: null, clock: hotelClock.hhmm() };
            engine.step(x, "guest_call", { status: "done", detail: `At the airport, could not find the chauffeur · arrives about ${x.data.outcome.newEta}` });
          });
          o = updated.data.outcome;
        }
        if (o?.status === "not_coming") return recordNoShow(engine, w.id, { via: "call" });
        if (o?.status === "arriving_late") return holdRoom(engine, w.id);
        await engine.update(w.id, (x) => {
          engine.step(x, "guest_call", { status: "failed", detail: "No answer: voicemail left. The guaranteed room stays held until the 2:00 AM night audit." });
          Object.assign(x, { status: "needs_attention", statusText: "No answer · retry the call, or record the no-show at the night audit" });
        });
      },
    },

    retime_pickup: {
      step: "pickup",
      title: () => `${AGENTS.transport.name} calls ${VENDOR.name} to move a pickup`,
      brief(w) {
        const p = w.data.pickup;
        return {
          instructions: agentBrief({
            agent: AGENTS.transport,
            contact: CONTACTS.transport_vendor,
            goal: "Move an existing airport pickup to a later time because the guest's flight is delayed.",
            facts: [
              `Booking ${p.vendorReference ?? "under the hotel's account"}: ${p.vehicle} pickup at Hamad International Airport today at ${p.from} for our guest ${w.guestName}.`,
              `The guest's flight is delayed and now lands at ${p.to}${w.data.outcome.reason ? ` (${w.data.outcome.reason})` : ""}.`,
            ],
            steps: [
              "Give the booking reference, the guest's name and the new landing time in one turn, then ask them to move the pickup and to track the flight.",
              "As soon as they confirm or decline, call record_pickup_change.",
            ],
            rules: ["This only changes the time of an existing booking: no new purchase order is needed."],
          }),
          tools: [RECORD_PICKUP, END_CALL],
        };
      },
      standIn(w) {
        const p = w.data.pickup;
        return standInBrief({
          contact: CONTACTS.transport_vendor,
          greeting: `${VENDOR.name}, good evening, ${CONTACTS.transport_vendor.standIn?.name ?? "reservations"} speaking.`,
          situation: `A partner hotel calls about booking ${p.vendorReference ?? "for their guest"}: an airport pickup today at ${p.from} for ${w.guestName}.`,
          behaviour: `Find the booking, confirm you can move it to ${p.to} at no extra charge, and say chauffeur ${firstName(CONTACTS.chauffeur.name)} will wait at arrivals with a name sign and track the flight.`,
        });
      },
      tools: {
        async record_pickup_change(engine, w, call, args) {
          const accepted = args.accepted === true;
          const time = parseTime(args.new_time);
          await engine.update(w.id, (x) => {
            Object.assign(x.data.pickup, { accepted, to: accepted && time != null ? hhmm(time) : x.data.pickup.to, notes: clip(args.notes, 160), clock: hotelClock.hhmm() });
            engine.step(x, "pickup", { status: accepted ? "done" : "failed", detail: accepted ? `${VENDOR.name} moved the pickup ${x.data.pickup.from} → ${x.data.pickup.to}${x.data.pickup.notes ? ` · ${x.data.pickup.notes}` : ""}` : `${VENDOR.name} could not move it; the front desk will follow up` });
          });
          return { output: { ok: true, next: "Thank them, say goodbye and call end_call." }, label: accepted ? `Pickup moved to ${time != null ? hhmm(time) : w.data.pickup.to}` : "Partner could not move the pickup", detail: clip(args.notes, 160), crm: accepted };
        },
      },
      async after(engine, w) {
        if (w.data.pickup?.accepted == null) await engine.update(w.id, (x) => engine.step(x, "pickup", { status: "failed", detail: "No confirmation from the partner; the front desk will follow up" }));
        await finishHeld(engine, w.id);
      },
    },
  },

  actions: {
    /** Night audit: the guest never answered, so the policy applies. */
    no_show: (engine, w) => (w.status === "needs_attention" ? recordNoShow(engine, w.id, { via: "audit" }) : null),
  },

  async retry(engine, w) {
    if (w.status !== "needs_attention") return null;
    return engine.update(w.id, (x) => {
      engine.addCall(x, { purpose: "arrival_check", agent: "frontoffice", contact: `guest:${x.guestId}`, status: "queued" });
      Object.assign(x, { status: "waiting_call", statusText: `${AGENTS.frontoffice.name} will call ${x.guestName} again` });
      engine.step(x, "guest_call", { status: "waiting", detail: `Ready: ${AGENTS.frontoffice.name} will call ${x.guestName} again` });
    });
  },
};
