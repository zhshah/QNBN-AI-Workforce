import { config } from "../../config.js";
import { crm, hotelToday } from "../../crm.js";
import { hhmm, hotelClock, parseTime } from "../../clock.js";
import { agentAccess } from "../../agent-access.js";
import { nightOccupancy, occupiesNight } from "../../inventory.js";
import { floorOf, nightsText, rates } from "../../rates.js";
import { ROOM_TYPES } from "../../seed-data.js";
import { AGENTS, CONTACTS } from "../../personas.js";
import { addDays, agentBrief, clip, conferenceTools, dateLabel, emailStep, END_CALL, firstName, newId, nowIso, plural, standInBrief } from "../common.js";
import { withinLimit } from "../rateChange.js";
import { askPerson, guestOnly, inBackground, isRunning, qar, tellGuest, toldText } from "./common.js";

/**
 * Frontier story 2, "Stranded delegation": a group's flight is cancelled. The front office agent holds rooms for the
 * night (a real hold: the rooms stop being sold) at a distressed-group rate the designated rates approver confirms,
 * the transport agent calls the travel agency and brings the coach company into the same call to rebook the flight
 * and the airport coach, finance orders the coach, the kitchen plans dinner and breakfast boxes, and the group lead gets
 * the itinerary on the channel they used. Revenue counts only the room-nights that end up booked.
 */

// The distressed-group rate: 30% below tonight's best available rate, never under the room type's floor.
export const GROUP_DISCOUNT = 0.3;
const MAX_GROUP = 60;
// The coach company's contracted airport runs (QAR, hotel lobby to Hamad International Airport).
const COACHES = [
  { upTo: 14, vehicles: "one 20-seat coach with luggage space", price: 1150 },
  { upTo: 45, vehicles: "one 50-seat coach", price: 1650 },
  { upTo: MAX_GROUP, vehicles: "two 50-seat coaches", price: 3200 },
];
const coachFor = (people) => COACHES.find((c) => people <= c.upTo) ?? COACHES.at(-1);
const round10 = (n) => Math.round(n / 10) * 10;
const signed = (n) => `${n > 0 ? "+" : n < 0 ? "−" : ""}${Math.abs(n)}%`;
const time = (value) => {
  const minutes = parseTime(String(value ?? "").trim());
  return minutes == null ? null : hhmm(minutes);
};

const STEPS = [
  { key: "report", actor: "frontoffice", title: "A group's flight is cancelled" },
  { key: "rooms", actor: "frontoffice", title: "Hold rooms tonight and price a group rate" },
  { key: "rate_approval", actor: "frontoffice", title: "Designated approver decides the group rate" },
  { key: "partners_call", actor: "transport", title: "Rebook the flight and the coach on one call" },
  { key: "po", actor: "finance", title: "Purchase order for the airport coach" },
  { key: "services", actor: "operations", title: "Group dinner and breakfast boxes" },
  { key: "confirmation", actor: "concierge", title: "Itinerary to the group lead" },
  { key: "booking", actor: "booking", title: "Rooms booked for the group" },
];

const RECORD_GROUP_PLAN = {
  type: "function",
  name: "record_group_plan",
  description: "Record what the travel agency and the coach company agreed, once all three of you have settled it (before you take the coach company off the call).",
  parameters: {
    type: "object",
    properties: {
      flight: { type: "string", description: "The new flight, e.g. QR 57." },
      departs: { type: "string", description: "Its departure time, 24-hour HH:MM." },
      seats_confirmed: { type: "integer", description: "Seats the travel agency confirmed." },
      pickup_time: { type: "string", description: "Coach pickup at the hotel lobby, 24-hour HH:MM." },
      vehicles: { type: "string", description: "The vehicles agreed, e.g. one 20-seat coach." },
      checkin_closes: { type: "string", description: "When check-in closes, HH:MM, if they said." },
      coach_price: { type: "number", description: "The coach company's price in QAR, if they said." },
      notes: { type: "string", description: "Anything else agreed, in English." },
    },
    required: ["flight", "departs", "seats_confirmed", "pickup_time", "vehicles"],
  },
};

const leadOf = (w) => crm.get(w.guestId);

/**
 * The nights a group needs and the rooms to hold: the lead's own room is never held twice, whether their booking already
 * covers the nights or is extended over them (a checked-in lead's stay is extended when the group is booked).
 */
export function groupNeeds(guest, request) {
  const first = request.date && request.date >= hotelToday() ? request.date : hotelToday();
  const nights = Array.from({ length: request.nights }, (_, i) => addDays(first, i));
  const leadCovered = nights.every((n) => occupiesNight(guest.booking, n));
  const leadExtends = !leadCovered && guest.booking?.status === "CheckedIn";
  return { nights, leadCovered, leadExtends, roomsNeeded: Math.max(1, request.rooms - (leadCovered || leadExtends ? 1 : 0)) };
}

/** The report step's line: who is stranded, the rooms wanted and the lead's own room. */
function reportText(guest, request, needs) {
  const own = needs.leadCovered ? ` (${guest.title} ${guest.lastName}'s own room is already booked)` : needs.leadExtends ? ` (${guest.title} ${guest.lastName}'s own stay is extended)` : "";
  return `${request.company}: ${request.groupSize === 1 ? "1 person" : `${request.groupSize} people`}${request.flight ? ` · ${request.flight}` : ""}${request.destination ? ` to ${request.destination}` : ""} cancelled · ${plural(request.rooms, "room")} wanted ${nightsText(needs.nights)}${own}`;
}

/** Applies a changed request to a group mission that has not started yet (nothing is held). */
export function replan(engine, w, guest, request) {
  const needs = groupNeeds(guest, request);
  return engine.update(w.id, (x) => {
    if (x.status !== "waiting_handoff" || x.data.hold) return false;
    x.data.request = { ...x.data.request, ...request };
    Object.assign(x.data, needs);
    engine.step(x, "report", { status: "done", detail: reportText(guest, x.data.request, needs) });
  });
}

const linesText = (lines) => lines.map((l) => `${l.rooms} × ${l.roomType}`).join(" · ");
const roomNights = (w, lines) => lines.reduce((n, l) => n + l.rooms, 0) * w.data.nights.length;
const totalOf = (w, lines) => lines.reduce((sum, l) => sum + l.rooms * (l.rate ?? l.bar) * w.data.nights.length, 0);

/** Room types to fill from, the guest's own first, then the nearest in price (never the Royal Suite). */
function typeOrder(roomType) {
  const base = ROOM_TYPES[roomType];
  return [roomType, ...Object.keys(ROOM_TYPES).filter((t) => t !== roomType && t !== "Royal Suite").sort((a, b) => Math.abs(ROOM_TYPES[a] - base) - Math.abs(ROOM_TYPES[b] - base))];
}

/** Tonight's free rooms by type, the hold over the nights (mixing the next best types when one runs out) and the group rate. */
async function holdRooms(engine, id) {
  const w = engine.get(id);
  const r = w.data.request;
  const guests = crm.list();
  const tonight = nightOccupancy(guests, w.data.nights[0]);
  // On a sold-out showcase night the rooms come from the allotment the hotel keeps for stranded travellers.
  const freeOf = (type) => Math.min(...w.data.nights.map((n) => nightOccupancy(guests, n, { firm: true }).byType.find((t) => t.roomType === type)?.available ?? 0));
  let left = w.data.roomsNeeded;
  const lines = [];
  for (const roomType of typeOrder(r.roomType)) {
    const take = Math.min(left, freeOf(roomType));
    if (take <= 0) continue;
    const [q] = rates.quote(roomType, w.data.nights.slice(0, 1), guests);
    const floor = floorOf(roomType);
    lines.push({ roomType, rooms: take, bar: q.rate, floor, rate: Math.max(floor, round10(q.rate * (1 - GROUP_DISCOUNT))) });
    left -= take;
    if (!left) break;
  }
  const own = tonight.byType.find((t) => t.roomType === r.roomType);
  const hold = { ref: `GRP-${newId("", 3).slice(1)}`, lines, nights: w.data.nights, status: lines.length ? "held" : "none", shortfall: left, at: nowIso(), clock: hotelClock.hhmm() };
  await engine.update(id, (x) => {
    x.data.hold = hold;
    x.data.occupancy = { night: tonight.night, sold: tonight.sold, rooms: tonight.rooms, occupancy: tonight.occupancy, typeFree: own?.available ?? 0, roomType: r.roomType };
    const rate = lines.map((l) => `${l.roomType} ${qar(l.bar)} → ${qar(l.rate)}`).join(" · ");
    engine.step(x, "rooms", lines.length ? { status: "done", detail: `${hold.ref}: ${linesText(lines)} held ${nightsText(x.data.nights)}${left ? ` (${left} short: none free)` : ""} · group rate ${rate} (${GROUP_DISCOUNT * 100}% below tonight's rate, never under the floor) · ${tonight.sold} of ${tonight.rooms} rooms sold before the hold${tonight.available ? "" : ": sold out, so they come from the allotment the hotel keeps for stranded travellers"}` } : { status: "failed", detail: `No rooms free ${nightsText(x.data.nights)}` });
  });
  return hold;
}

/** The rate the designated approver decides (beyond the front office agent's own limit); on a rejection or no answer, her best rate. */
async function decideRate(engine, id) {
  const w = engine.get(id);
  const r = w.data.request;
  const lines = w.data.hold.lines;
  // Against tonight's rate before the hold (the hold's own rooms must not raise the rate it is measured against).
  const policies = lines.map((l) => ({ line: l, policy: rates.policy("frontoffice", { roomType: l.roomType, nights: w.data.nights, rate: l.rate, booking: { nightlyRate: l.bar, nights: w.data.nights.length } }) }));
  const needs = policies.filter((p) => p.policy.needsApproval || p.policy.notPermitted);
  const fallback = (p) => (p.policy.notPermitted ? p.line.bar : (withinLimit({ ...p.policy, current: p.line.bar }) ?? p.line.bar));
  if (!needs.length) {
    await engine.update(id, (x) => {
      x.data.rate = { lines, approved: true, within: true };
      engine.step(x, "rate_approval", { status: "skipped", detail: `Not needed: within ${AGENTS.frontoffice.name}'s own limit` });
    });
    return;
  }
  const largest = policies.reduce((a, b) => (Math.abs(b.policy.changePct) > Math.abs(a.policy.changePct) ? b : a)).policy;
  const nights = roomNights(w, lines);
  const total = totalOf(w, lines);
  const own = policies.map((p) => ({ ...p.line, rate: fallback(p) }));
  const limit = largest.limitPct;
  const decision = await askPerson(engine, id, {
    step: "rate_approval",
    agent: "frontoffice",
    op: "rate.change",
    approvalType: "rates",
    what: `give ${r.company}'s stranded group ${plural(nights, "room-night")} at ${lines.map((l) => `${qar(l.rate)} (${l.roomType})`).join(", ")}`,
    detail: largest.reasons.join("; ") || "Beyond the agent's own rate limit",
    card: {
      kicker: "Group rate approval",
      title: `${r.company} · ${plural(lines.reduce((n, l) => n + l.rooms, 0), "room")} · ${lines.map((l) => `${qar(l.bar)} → ${qar(l.rate)}`).join(", ")}`,
      subtitle: `${signed(largest.changePct)} · ${nightsText(w.data.nights)} · ${w.id}`,
      ask: `Asks you to approve a distressed-group rate: ${lines.map((l) => `${qar(l.bar)} → ${qar(l.rate)}`).join(", ")} a night`,
      askSub: `${r.flight ? `${r.flight} to ` : "Their flight to "}${r.destination ?? "their destination"} was cancelled: ${r.groupSize} people from ${r.company} need rooms ${nightsText(w.data.nights)}`,
      facts: [
        ["Rooms", linesText(lines)],
        ["Nights", nightsText(w.data.nights)],
        ["Rate", lines.map((l) => `${l.roomType}: best available ${qar(l.bar)} → group ${qar(l.rate)} (${signed(Math.round(((l.rate - l.bar) / l.bar) * 1000) / 10)})`).join(" · ")],
        ["Revenue", `${qar(total)} for ${plural(nights, "room-night")} that would otherwise stand empty tonight`],
        ["Occupancy tonight", `${w.data.occupancy.sold} of ${w.data.occupancy.rooms} rooms sold (${w.data.occupancy.occupancy}%) before the hold · ${w.data.occupancy.typeFree} ${w.data.occupancy.roomType} free`],
        ["If you reject", `${AGENTS.frontoffice.name} offers ${own.map((l) => qar(l.rate)).join(", ")} (her own limit): ${qar(totalOf(w, own))}`],
        ["Billing", r.billing],
      ],
      checks: [
        { ok: limit != null && Math.abs(largest.changePct) <= limit, label: `${AGENTS.frontoffice.name}'s own limit`, detail: limit != null ? `${limit}% either way; this is ${Math.abs(largest.changePct)}%` : "She may not change rates by herself" },
        { ok: !lines.some((l) => l.rate < l.floor), label: "Floor", detail: lines.map((l) => `${qar(l.floor)} for a ${l.roomType}`).join(" · ") },
      ],
      why: "A cancelled flight strands the group tonight: a fair rate fills rooms that would otherwise stay empty and keeps a corporate account loyal.",
    },
  });
  if (decision.cancelled) return;
  const final = decision.approved ? lines : own;
  await engine.update(id, (x) => {
    x.data.hold.lines = final;
    x.data.rate = { lines: final, proposed: lines, approved: decision.approved, timedOut: decision.timedOut, decision };
    if (!decision.approved) {
      const s = x.steps.find((st) => st.key === "rate_approval");
      if (s) s.detail = `${s.detail} · ${AGENTS.frontoffice.name} applies her best rate instead: ${final.map((l) => `${qar(l.rate)} (${l.roomType})`).join(", ")}`;
    }
  });
}

function queuePartnersCall(engine, id) {
  return engine.update(id, (x) => {
    engine.addCall(x, { purpose: "partners_call", agent: "transport", contact: "travel_partner", status: "queued" });
    Object.assign(x, { status: "waiting_call", statusText: `${AGENTS.transport.name} calls ${CONTACTS.travel_partner.organisation} and adds ${CONTACTS.coach_partner.organisation}` });
    engine.step(x, "partners_call", { status: "waiting", detail: `Ready: ${AGENTS.transport.name} calls ${CONTACTS.travel_partner.name} (${CONTACTS.travel_partner.organisation}) and brings ${CONTACTS.coach_partner.name} (${CONTACTS.coach_partner.organisation}) into the call` });
  });
}

/** The rate decision (it may wait for the designated approver), then the partners' call: never one without the other. */
async function rateThenPartners(engine, id) {
  await decideRate(engine, id);
  const w = engine.get(id);
  if (w.status === "cancelled" || !w.data.rate) return;
  await queuePartnersCall(engine, id);
}

/** After the partners' call: the coach order (it may wait for the designated approver), the services, the itinerary and the booking. */
async function afterPartners(engine, id) {
  const coach = await orderCoach(engine, id);
  if (coach === null || engine.get(id).status === "cancelled") return;
  await groupServices(engine, id);
  await confirmGroup(engine, id);
  await bookGroup(engine, id);
  const done = engine.get(id);
  const b = done.data.groupBooking;
  const p = done.data.groupPlan;
  await engine.update(id, (x) =>
    void Object.assign(
      x,
      coach
        ? { status: "completed", statusText: `${plural(b.roomNights, "room-night")} booked · ${p.flight} at ${p.departs} · coach ${p.pickupTime}` }
        : { status: "needs_attention", statusText: `Rooms and flight done; the coach was not ordered (${x.data.order?.status === "timed_out" ? "no decision in time" : "rejected"}): the front desk arranges the airport transfer · Retry asks again` },
    ),
  );
}

/** The coach order: within the finance agent's own limit it goes at once; above it, the designated purchases approver decides. */
async function orderCoach(engine, id) {
  const w = engine.get(id);
  const plan = w.data.groupPlan;
  const coach = CONTACTS.coach_partner;
  const price = plan.coachPrice ?? coachFor(w.data.request.groupSize).price;
  const order = { number: `PO-${new Date().getFullYear()}-${newId("", 3).slice(1)}`, vendor: coach.organisation, description: `${plan.vehicles} · hotel lobby ${plan.pickupTime} → Hamad International Airport`, total: price, terms: `Re-billed to ${w.data.request.company}` };
  await engine.update(id, (x) => {
    x.data.order = { ...order, status: "draft", at: nowIso(), clock: hotelClock.hhmm() };
    engine.step(x, "po", { status: "running", detail: `${order.number} · ${qar(price)} to ${coach.organisation}: checking ${AGENTS.finance.name}'s approval limit` });
  });
  const verdict = agentAccess.decide("finance", "po.approve", { amount: price });
  let approved = verdict.mode === "allow";
  let decision = null;
  if (!approved) {
    decision = await askPerson(engine, id, {
      step: "po",
      agent: "finance",
      op: "po.approve",
      approvalType: "purchases",
      what: `approve purchase order ${order.number} to ${coach.organisation} (${qar(price)})`,
      amount: price,
      detail: verdict.reason ?? "Above the finance agent's approval limit",
      card: {
        kicker: "Purchase order approval",
        title: `${order.number} · ${qar(price)} · ${coach.organisation}`,
        subtitle: `${w.data.request.company}'s airport coach · ${w.id}`,
        ask: `Asks you to approve the airport coach for ${w.data.request.company}'s stranded group`,
        askSub: `${plan.vehicles}, lobby at ${plan.pickupTime} for ${plan.flight} at ${plan.departs}`,
        facts: [
          ["Amount", `${qar(price)} · ${coach.organisation} · ${order.terms}`],
          ["Service", order.description],
          ["Group", `${w.data.request.groupSize} people · ${w.data.request.company}`],
          ["Flight", `${plan.flight} at ${plan.departs} · ${plan.seatsConfirmed} seats confirmed`],
          ["Agreed on", `${AGENTS.transport.name}'s call with ${CONTACTS.travel_partner.organisation} and ${coach.organisation}`],
        ],
        checks: [{ ok: false, label: `${AGENTS.finance.name}'s approval limit`, detail: verdict.reason ?? "Above her limit" }],
        why: "Without the coach the group misses the first flight home.",
      },
    });
    if (decision.cancelled) return null;
    approved = decision.approved;
  }
  let email = null;
  if (approved) {
    email = await engine.email(id, {
      agentKey: "finance",
      to: coach,
      kind: "frontier_po",
      subject: `Purchase order ${order.number} · ${plan.vehicles} · ${plan.pickupTime}`,
      heading: `Purchase order ${order.number}`,
      subheading: `${coach.organisation} · ${qar(price)}`,
      blocks: [
        { type: "paragraph", text: `Hello ${firstName(coach.name)}, as agreed on the call with ${AGENTS.transport.name}, please find our order for tomorrow's airport run.` },
        { type: "facts", rows: [["Pickup", `${config.hotel.name} lobby at ${plan.pickupTime}`], ["To", "Hamad International Airport"], ["Passengers", `${w.data.request.groupSize} with luggage`], ["Flight", `${plan.flight} at ${plan.departs}`], ["Vehicles", plan.vehicles], ["Terms", order.terms]] },
        { type: "lines", rows: [{ description: order.description, quantity: 1, unitPrice: price }], total: price },
      ],
    });
  }
  await engine.update(id, (x) => {
    x.data.order = { ...x.data.order, status: approved ? "approved" : decision?.timedOut ? "timed_out" : "rejected", approvedBy: approved ? (decision ? decision.by : `${AGENTS.finance.name} (within her limit)`) : null, emailId: email?.id ?? null };
    if (approved) engine.step(x, "po", emailStep(email, `${order.number} · ${qar(price)} ${decision ? `approved by ${decision.by}` : `within ${AGENTS.finance.name}'s limit`} · sent to ${coach.organisation}`));
    else {
      const s = x.steps.find((st) => st.key === "po");
      if (s) s.detail = `${s.detail} · the coach is not ordered: the front desk arranges the airport transfer`;
    }
  });
  return approved;
}

async function groupServices(engine, id) {
  const w = engine.get(id);
  const plan = w.data.groupPlan;
  const n = w.data.request.groupSize;
  const boxesBy = hhmm(Math.max(0, parseTime(plan.pickupTime) - 15));
  const ticket = `ST-${newId("", 3).slice(1)}`;
  const email = await engine.email(id, {
    agentKey: "operations",
    to: CONTACTS.fnb_team,
    kind: "service_ticket",
    subject: `Service ticket ${ticket} · group dinner tonight and ${n} breakfast boxes by ${boxesBy}`,
    heading: `Service ticket ${ticket}`,
    subheading: `${w.data.request.company} · ${plural(n, "guest")}`,
    blocks: [
      { type: "facts", rows: [["Dinner", `Tonight at 20:00 for ${n} (${w.data.request.company}): a private area, set menu`], ["Breakfast boxes", `${n} boxes at the lobby by ${boxesBy} (coach at ${plan.pickupTime})`], ["Dietary needs", w.data.request.needs], ["Billing", w.data.request.billing], ["Group lead", `${w.guestName}${leadOf(w)?.booking?.roomNumber ? `, room ${leadOf(w).booking.roomNumber}` : ""}`]] },
      { type: "callout", tone: "info", title: "Stranded group", text: `Their flight was cancelled: ${AGENTS.frontoffice.name} holds their rooms tonight and ${AGENTS.transport.name} booked the first flight home.` },
    ],
  });
  await engine.update(id, (x) => {
    x.data.services = { ticket, dinner: "20:00", boxesBy, emailId: email.id };
    engine.step(x, "services", emailStep(email, `${ticket}: dinner for ${n} at 20:00 tonight and ${n} breakfast boxes by ${boxesBy} · kitchen told by email`));
  });
}

async function confirmGroup(engine, id) {
  const w = engine.get(id);
  const r = w.data.request;
  const plan = w.data.groupPlan;
  const lines = w.data.hold.lines;
  const coach = w.data.order?.status === "approved";
  const rate = lines.map((l) => `${qar(l.rate)} (${l.roomType})`).join(", ");
  const rateNote = w.data.rate?.approved === false ? "our best rate available tonight" : "a special rate for your group";
  const told = await tellGuest(engine, id, {
    agentKey: "concierge",
    kind: "frontier_group_itinerary",
    subject: `Your group's night in Doha and ${plan.flight} home`,
    heading: "Your group is looked after",
    subheading: `${r.company} · ${plural(r.groupSize, "guest")} · ${nightsText(w.data.nights)}`,
    blocks: [
      { type: "paragraph", text: `Dear ${w.guestName}, we are sorry your flight was cancelled. Everything for your group is arranged.` },
      {
        type: "facts",
        rows: [
          ["Rooms", `${linesText(lines)} ${nightsText(w.data.nights)}${w.data.leadCovered ? " (your own room is already booked)" : ""}`],
          ["Rate", `${rate} a night: ${rateNote}`],
          ["Flight", `${plan.flight} at ${plan.departs} (${plan.seatsConfirmed} seats confirmed${plan.checkinCloses ? `, check-in closes ${plan.checkinCloses}` : ""})`],
          ["Coach to the airport", coach ? `${plan.vehicles}, at the lobby at ${plan.pickupTime}` : "Our front desk confirms your airport transfer with you this evening"],
          ["Dinner", "Tonight at 20:00 for the whole group"],
          ["Breakfast", `Breakfast boxes at the lobby by ${w.data.services?.boxesBy ?? "your pickup"}`],
          ["Invoice", r.billing],
        ],
      },
      { type: "paragraph", text: `${AGENTS.frontoffice.name}, ${AGENTS.transport.name} and ${AGENTS.concierge.name}, your hotel's AI team, arranged this with our travel and coach partners. Reply any time if you need anything.` },
    ],
    lines: [
      `All set for your group ${nightsText(w.data.nights)}: ${linesText(lines)} at ${rate}.`,
      `Flight ${plan.flight} at ${plan.departs} (${plan.seatsConfirmed} seats).`,
      coach ? `Coach at the lobby at ${plan.pickupTime}, breakfast boxes ready.` : "Our front desk confirms your airport transfer this evening.",
      "Group dinner tonight at 20:00. Invoice to your company.",
    ],
  });
  await engine.update(id, (x) => engine.step(x, "confirmation", told.email ? emailStep(told.email, `Itinerary to ${x.guestName}: ${toldText(told)}`) : { status: told.message ? "done" : "failed", detail: `Itinerary: ${toldText(told)}` }));
}

async function bookGroup(engine, id) {
  const w = engine.get(id);
  const lead = leadOf(w);
  const lines = w.data.hold.lines;
  const nights = w.data.nights;
  const extend = w.data.leadExtends ?? (!w.data.leadCovered && lead?.booking?.status === "CheckedIn");
  const newCheckOut = addDays(nights.at(-1), 1);
  const leadRate = lines.find((l) => l.roomType === lead?.booking?.roomType)?.rate ?? lines[0]?.rate ?? null;
  if (extend && lead.booking.checkOut < newCheckOut) {
    await crm.update(
      lead.id,
      (g) => {
        g.booking.modifications = [...(g.booking.modifications ?? []), { id: newId("B"), type: "Stay extension (stranded group)", from: g.booking.checkOut, to: newCheckOut, rate: leadRate, extraTotal: (leadRate ?? 0) * nights.length, source: "AI agent", agent: "frontoffice", missionId: id, createdAt: nowIso() }];
        g.booking.checkOut = newCheckOut;
      },
      `${AGENTS.frontoffice.name} (AI front office agent)`,
    );
  }
  await crm.update(
    w.guestId,
    (g) => {
      g.requests = [...g.requests.filter((x) => x.workflowId !== id), { id: newId("R"), category: "group", details: `${w.data.request.company}: ${w.data.request.groupSize} stranded (${w.data.request.flight ?? "flight"} cancelled) · ${w.data.hold.ref}`, time: null, status: `${linesText(lines)} booked ${nightsText(nights)}`, source: "AI agent (front office)", workflowId: id, createdAt: nowIso() }];
    },
    `${AGENTS.frontoffice.name} (AI front office agent)`,
  );
  const roomCount = lines.reduce((n, l) => n + l.rooms, 0) + (extend ? 1 : 0);
  const total = totalOf(w, lines) + (extend ? (leadRate ?? 0) * nights.length : 0);
  const revenue = await engine.email(id, {
    agentKey: "frontoffice",
    to: CONTACTS.revenue_manager,
    kind: "frontier_group_block",
    subject: `Group block ${w.data.hold.ref} · ${plural(roomCount, "room")} · ${nightsText(nights)} · ${qar(total)}`,
    heading: `Group block ${w.data.hold.ref}`,
    subheading: `${w.data.request.company} · stranded by a cancelled flight`,
    blocks: [{ type: "facts", rows: [["Rooms", `${linesText(lines)}${extend ? ` + ${w.guestName}'s stay extended` : ""}`], ["Nights", nightsText(nights)], ["Rate", lines.map((l) => `${l.roomType} ${qar(l.rate)} (best available ${qar(l.bar)})`).join(" · ")], ["Revenue", `${qar(total)} from rooms that would otherwise stand empty`], ["Approved", w.data.rate?.decision ? (w.data.rate.approved ? `by ${w.data.rate.decision.by}` : `not approved: ${AGENTS.frontoffice.name}'s own limit applied`) : `within ${AGENTS.frontoffice.name}'s own limit`], ["Billing", w.data.request.billing]] }],
    whatsappCopy: false,
    smsCopy: false,
  });
  await engine.update(id, (x) => {
    x.data.hold.status = "booked";
    x.data.groupBooking = { ref: x.data.hold.ref, lines, nights, rooms: roomCount, roomNights: roomCount * nights.length, total, leadExtended: extend, at: nowIso(), clock: hotelClock.hhmm() };
    engine.step(x, "booking", { status: "done", detail: `${x.data.hold.ref} booked: ${linesText(lines)}${extend ? ` and ${x.guestName}'s stay extended to ${dateLabel(newCheckOut)}` : ""} · ${qar(total)} · revenue manager told${revenue.status === "preview" ? " (preview)" : ""}` });
  });
}

export default {
  type: "frontier_group",
  label: "Stranded group rescue",
  lead: "frontoffice",
  steps: STEPS,

  title: (w) => `Stranded group · ${w.data.request.company} · ${plural(w.data.request.groupSize, "guest")}`,

  /** Rooms a stranded group's mission holds, sold on those nights until the mission is cancelled. */
  holds(list, night) {
    return list
      .filter((w) => w.type === "frontier_group" && !["cancelled", "rejected"].includes(w.status) && ["held", "booked"].includes(w.data?.hold?.status) && w.data.hold.nights.includes(night))
      .flatMap((w) => w.data.hold.lines.map((l) => ({ roomType: l.roomType, rooms: l.rooms })));
  },

  /** `guest` (the group lead) and the request: group size, rooms, room type, nights, company, flight, destination, billing, needs, date. */
  async create(engine, input) {
    guestOnly(input);
    const { guest, conversationId = null, channel = null, request } = input;
    const needs = groupNeeds(guest, request);
    return engine.create(this, {
      guestId: guest.id,
      guestName: guest.fullName,
      sourceConversationId: conversationId,
      sourceChannel: channel,
      trigger: "conversation",
      data: { conversationId, request, ...needs, hold: null },
      steps: { report: { status: "done", detail: reportText(guest, request, needs) } },
    });
  },

  async onRelease(engine, w) {
    await engine.update(w.id, (x) => {
      Object.assign(x, { status: "working", statusText: `${AGENTS.frontoffice.name} is holding rooms for the group` });
      engine.step(x, "rooms", { status: "running", detail: "Checking tonight's rooms and rates…" });
    });
    const hold = await holdRooms(engine, w.id);
    if (!hold.lines.length) {
      await engine.update(w.id, (x) => {
        for (const key of ["rate_approval", "partners_call", "po", "services", "confirmation", "booking"]) engine.step(x, key, { status: "skipped", detail: "No rooms free" });
        Object.assign(x, { status: "needs_attention", statusText: `No rooms free ${nightsText(x.data.nights)}: a person finds rooms nearby` });
      });
      return;
    }
    // The rate may wait for the designated approver: whoever released the mission (a chat, the inbox) carries on meanwhile.
    inBackground(engine, w.id, "could not settle the group rate", () => rateThenPartners(engine, w.id));
  },

  /** After a restart nothing runs in the background; a call that ended at start-up may have started the rest again. */
  async recover(engine, w) {
    return isRunning(w.id);
  },

  onCancel(engine, w) {
    engine.update(w.id, (x) => void (x.data.hold && x.data.hold.status === "held" && (x.data.hold.status = "released"))).catch(() => {});
  },

  calls: {
    partners_call: {
      step: "partners_call",
      title: () => `${AGENTS.transport.name} calls ${CONTACTS.travel_partner.organisation} and adds ${CONTACTS.coach_partner.organisation}`,
      brief(w) {
        const r = w.data.request;
        const travel = CONTACTS.travel_partner;
        const coach = CONTACTS.coach_partner;
        const lead = leadOf(w);
        return {
          instructions: agentBrief({
            agent: AGENTS.transport,
            contact: travel,
            goal: `Get ${r.company}'s stranded group of ${r.groupSize} home on the first suitable flight tomorrow, and settle the airport coach on the same call with ${coach.organisation}.`,
            facts: [
              `${r.company}'s group of ${r.groupSize}${r.flight ? ` was booked on ${r.flight}` : ""}${r.destination ? ` to ${r.destination}` : ""}; the flight was cancelled. The group lead is ${w.guestName}${lead?.booking?.roomNumber ? ` (room ${lead.booking.roomNumber})` : ""}.`,
              `The hotel holds rooms for them ${nightsText(w.data.nights)} (${w.data.hold.ref}).`,
              `${coach.name} (${coach.role}, ${coach.organisation}) runs the hotel's coaches: you can add him to this call. The coach goes from the hotel lobby to Hamad International Airport.`,
              `Billing: ${r.billing}.`,
            ],
            steps: [
              `Ask ${firstName(travel.name)} to rebook the group on the first suitable flight tomorrow${r.destination ? ` to ${r.destination}` : ""} and to confirm seats for all ${r.groupSize}.`,
              `When the flight and its departure time are confirmed, say you are bringing ${firstName(coach.name)} from ${coach.organisation} into the call now and call add_to_call.`,
              `With both of them, agree when check-in closes, the coach pickup time at the hotel lobby and the vehicles for ${r.groupSize} people with luggage.`,
              "As soon as all three of you have agreed, call record_group_plan.",
              `Thank ${firstName(coach.name)} and call remove_from_call, then thank ${firstName(travel.name)}, say the group lead gets the itinerary and say goodbye.`,
            ],
            rules: ["While three of you are on the call, begin every turn with the name of the person you are speaking to.", "Never share the guests' rates or room numbers with the partners beyond the lead's name."],
          }),
          tools: [RECORD_GROUP_PLAN, ...conferenceTools(coach), END_CALL],
        };
      },
      standIn(w) {
        const r = w.data.request;
        const travel = CONTACTS.travel_partner;
        return standInBrief({
          contact: travel,
          greeting: `${travel.organisation}, group desk, ${firstName(travel.name)} speaking.`,
          situation: `${config.hotel.name}'s AI transport agent calls about ${r.company}'s group of ${r.groupSize} whose ${r.flight ?? "flight"}${r.destination ? ` to ${r.destination}` : ""} was cancelled. You hold the group's tickets.`,
          behaviour: `Offer the first suitable flight tomorrow morning${r.destination ? ` to ${r.destination}` : ""}: a Qatar Airways flight between 07:00 and 09:00 (give a flight number and time), and confirm seats for all ${r.groupSize}. Check-in closes one hour before departure. When the coach company joins, agree a hotel pickup about two and a half hours before departure. Only answer when you are addressed by name, in one or two short sentences.`,
        });
      },
      conference(w) {
        const coach = CONTACTS.coach_partner;
        const offer = coachFor(w.data.request.groupSize);
        return {
          contact: "coach_partner",
          standIn: standInBrief({
            contact: coach,
            greeting: `${coach.organisation}, ${firstName(coach.name)}.`,
            situation: `${config.hotel.name}'s AI transport agent adds you to a call with ${CONTACTS.travel_partner.organisation} about an airport run tomorrow morning for ${w.data.request.groupSize} people with luggage, from the hotel lobby to Hamad International Airport.`,
            behaviour: `Offer ${offer.vehicles} for QAR ${offer.price.toLocaleString("en-US")} for the airport run, at the hotel lobby at the pickup time agreed, the driver there ten minutes early. Only answer when you are addressed by name, in one or two short sentences.`,
          }),
        };
      },
      tools: {
        async record_group_plan(engine, w, call, args) {
          const departs = time(args.departs);
          const pickup = time(args.pickup_time);
          const seats = Math.round(Number(args.seats_confirmed));
          const flight = clip(args.flight, 20)?.toUpperCase();
          if (!flight || !departs || !pickup || !(seats >= 1)) return { output: { error: "Record the flight, its departure time (HH:MM), the seats confirmed and the coach pickup time (HH:MM)." }, label: "Group plan needs the flight and times" };
          const price = Number(args.coach_price);
          const conference = engine.get(w.id).calls.find((c) => c.id === call.id)?.conference;
          await engine.update(w.id, (x) => {
            x.data.groupPlan = { flight, departs, seatsConfirmed: seats, pickupTime: pickup, vehicles: clip(args.vehicles, 120) ?? coachFor(x.data.request.groupSize).vehicles, checkinCloses: time(args.checkin_closes), coachPrice: price > 0 && price < 50_000 ? Math.round(price) : null, notes: clip(args.notes, 200), joinedClock: conference?.joinedClock ?? null, at: nowIso(), clock: hotelClock.hhmm() };
            const p = x.data.groupPlan;
            engine.step(x, "partners_call", { status: "done", detail: `${p.flight} at ${p.departs}: ${p.seatsConfirmed} seats (${CONTACTS.travel_partner.organisation}) · ${p.vehicles} at the lobby at ${p.pickupTime} (${CONTACTS.coach_partner.organisation}${p.joinedClock ? `, joined the call at ${p.joinedClock}` : ""})` });
            x.statusText = `${p.flight} at ${p.departs} · coach ${p.pickupTime}`;
          });
          const partnerOn = conference?.state === "connected";
          return { output: { ok: true, next: `${partnerOn ? `Thank ${firstName(CONTACTS.coach_partner.name)} and call remove_from_call. Then ` : ""}thank ${firstName(CONTACTS.travel_partner.name)}, say the group lead gets the itinerary, say goodbye and call end_call.` }, label: `${flight} at ${departs} · coach ${pickup}`, detail: clip(args.vehicles, 120), crm: true };
        },
      },
      async after(engine, w) {
        const latest = engine.get(w.id);
        if (!latest.data.groupPlan) {
          await engine.update(w.id, (x) => {
            engine.step(x, "partners_call", { status: "failed", detail: "The call ended without a flight and coach plan · retry the call" });
            Object.assign(x, { status: "needs_attention", statusText: "No flight and coach plan yet · Retry calls the travel agency again" });
          });
          return;
        }
        await engine.update(w.id, (x) => void Object.assign(x, { status: "working", statusText: `${AGENTS.finance.name} orders the coach` }));
        // The coach order may wait for the designated approver: the end of the call (or the app's start) does not.
        inBackground(engine, w.id, "could not continue after the partners' call", () => afterPartners(engine, w.id));
      },
    },
  },

  /**
   * Interrupted before the group rate was decided (the app restarted while the approver had the card): ask again, then
   * call the partners. The call ended without a plan: call again. The coach order was not approved: ask again.
   */
  async retry(engine, w) {
    if (w.status !== "needs_attention" || w.hold) return null;
    if (w.data.hold?.lines?.length && w.data.hold.status === "held" && !w.data.rate) {
      const latest = await engine.update(w.id, (x) => void Object.assign(x, { status: "working", statusText: `${AGENTS.frontoffice.name} asks again for the group rate` }));
      inBackground(engine, w.id, "could not settle the group rate", () => rateThenPartners(engine, w.id));
      return latest;
    }
    if (!w.data.groupPlan && w.data.hold?.lines?.length) {
      await queuePartnersCall(engine, w.id);
      return engine.get(w.id);
    }
    if (w.data.groupPlan && w.data.order && w.data.order.status !== "approved") {
      const latest = await engine.update(w.id, (x) => void Object.assign(x, { status: "working", statusText: `${AGENTS.finance.name} asks again for the coach order` }));
      inBackground(engine, w.id, "could not order the coach", async () => {
        const ok = await orderCoach(engine, w.id);
        if (ok === null) return;
        if (!ok) await engine.update(w.id, (x) => void Object.assign(x, { status: "needs_attention", statusText: "The coach was not ordered again: the front desk arranges the airport transfer" }));
        else await engine.update(w.id, (x) => void Object.assign(x, { status: "completed", statusText: `Coach ordered · ${x.data.groupPlan.vehicles} at ${x.data.groupPlan.pickupTime}` }));
      });
      return latest;
    }
    return null;
  },
};
