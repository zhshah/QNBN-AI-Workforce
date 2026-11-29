import { hhmm, hotelClock, parseTime } from "../clock.js";
import { crm, hotelToday } from "../crm.js";
import { availableTonight } from "../inventory.js";
import { AGENTS, CONTACTS, guestContact } from "../personas.js";
import { agentBrief, clip, emailStep, END_CALL, firstName, newId, plural, standInBrief } from "./common.js";

export const CHECKOUT_MINUTES = 12 * 60;
export const CHECKOUT_GRACE_MINUTES = 30;
// Complimentary late check-out by loyalty tier (see the late check-out policy in the hotel knowledge base).
const FREE_UNTIL = { Platinum: 16 * 60, Gold: 14 * 60, Silver: 13 * 60 };

const RECORD_PLAN = {
  type: "function",
  name: "record_checkout_plan",
  description: "Record the guest's check-out plan as soon as they decide.",
  parameters: {
    type: "object",
    properties: {
      checkout_time: { type: "string", description: "When they will leave the room, 24-hour HH:MM." },
      luggage_storage: { type: "boolean", description: "True if they will leave luggage with the hotel after leaving the room." },
      airport_transfer: { type: "boolean", description: "True if they want a car to the airport." },
      pickup_time: { type: "string", description: "Pickup time for the airport car, 24-hour HH:MM." },
      passengers: { type: "integer" },
      luggage: { type: "integer", description: "Number of suitcases." },
      flight_number: { type: "string" },
      notes: { type: "string", description: "Anything else they asked for, in English." },
    },
    required: ["checkout_time"],
  },
};

const qarText = (amount) => `QAR ${Number(amount).toLocaleString("en-US")}`;

export function lateCheckoutPrice(tier, rate, minutes) {
  const free = FREE_UNTIL[tier] ?? null;
  if (minutes <= CHECKOUT_MINUTES) return { fee: 0, basis: "Leaving at check-out time" };
  if (free != null && minutes <= free) return { fee: 0, basis: `${tier} benefit: complimentary until ${hhmm(free)}` };
  if (minutes <= 14 * 60) return { fee: 150, basis: "Late check-out until 14:00" };
  if (minutes <= 18 * 60) return { fee: Math.round(rate * 0.5), basis: "Until 18:00 at 50% of the nightly rate" };
  return { fee: rate, basis: "After 18:00 it is charged as an extra night" };
}

function options(tier, rate) {
  const free = FREE_UNTIL[tier];
  return [
    free ? { label: `Stay until ${hhmm(free)}`, price: 0, note: `${tier} benefit` } : { label: "Stay until 14:00", price: 150, note: "Late check-out fee" },
    { label: "Stay until 18:00", price: Math.round(rate * 0.5), note: "50% of the nightly rate" },
    { label: "Leave the room now, store the luggage", price: 0, note: "Free luggage storage; lounge and spa showers for Club and Platinum guests" },
  ];
}

export default {
  type: "late_checkout",
  label: "Overdue check-out",
  lead: "operations",
  steps: [
    { key: "detect", actor: "operations", title: "Spot a room not vacated after check-out time" },
    { key: "options", actor: "finance", title: "Price the late check-out options per policy" },
    { key: "guest_call", actor: "concierge", title: "Agree a check-out plan with the guest" },
    { key: "charge", actor: "finance", title: "Post or waive the late check-out charge" },
    { key: "housekeeping", actor: "operations", title: "Re-plan housekeeping and tonight's room assignment" },
    { key: "transfer", actor: "transport", title: "Hand the airport ride to the transport agent" },
    { key: "email", actor: "concierge", title: "Confirm the plan to the guest" },
    { key: "booking", actor: "booking", title: "Update the booking in the CRM" },
  ],

  title: (w) => `Room ${w.data.room} not vacated: ${w.guestName}`,

  /** Started by the departure watch 30 minutes after check-out time, or from the dashboard. */
  async create(engine, { guest, trigger = "watch" }) {
    const b = guest.booking;
    const existing = engine.list().find((w) => w.type === this.type && w.guestId === guest.id && w.data.checkOut === b.checkOut);
    if (existing) return existing;
    const soldOut = availableTonight(crm.list(), hotelToday(), b.roomType) === 0;
    return engine.create(this, {
      guestId: guest.id,
      guestName: guest.fullName,
      trigger,
      data: { room: b.roomNumber, roomType: b.roomType, checkOut: b.checkOut, tier: guest.loyalty.tier, rate: b.nightlyRate, soldOut, options: [], plan: null, transferId: null },
      steps: {
        detect: {
          status: "done",
          detail: `Room ${b.roomNumber} still occupied at ${hotelClock.hhmm()} · check-out was 12:00${soldOut ? ` · ${b.roomType}s are sold out tonight, so housekeeping needs the room` : ""}`,
        },
      },
    });
  },

  async onRelease(engine, w) {
    await engine.update(w.id, (x) => {
      Object.assign(x, { status: "working", statusText: `${AGENTS.finance.name} is pricing the late check-out options` });
      engine.step(x, "options", { status: "running", detail: "Applying the late check-out policy and loyalty benefits…" });
    });
    await engine.pause(1600);
    await engine.update(w.id, (x) => {
      x.data.options = options(x.data.tier, x.data.rate);
      engine.step(x, "options", { status: "done", detail: x.data.options.map((o) => `${o.label}: ${o.price ? qarText(o.price) : "free"}`).join(" · ") });
      engine.addCall(x, { purpose: "checkout_call", agent: "concierge", contact: `guest:${x.guestId}`, status: "queued" });
      Object.assign(x, { status: "waiting_call", statusText: `${AGENTS.concierge.name} will call ${x.guestName}` });
      engine.step(x, "guest_call", { status: "waiting", detail: `Ready: ${AGENTS.concierge.name} will call ${x.guestName}` });
    });
  },

  calls: {
    checkout_call: {
      step: "guest_call",
      title: (w) => `${AGENTS.concierge.name} calls ${w.guestName} about check-out`,
      brief(w) {
        const guest = crm.get(w.guestId);
        return {
          instructions: agentBrief({
            agent: AGENTS.concierge,
            contact: guestContact(guest),
            goal: "The guest has not checked out and check-out time has passed. Kindly agree a check-out plan that works for them, within the hotel's policy.",
            facts: [
              `Room ${w.data.room}, ${w.data.roomType}; check-out was at 12:00 and the hotel clock now says ${hotelClock.hhmm()}.`,
              w.data.soldOut && `The room is needed for an arriving guest tonight (${w.data.roomType}s are fully booked).`,
              `The guest is a ${w.data.tier} member. Options under the policy: ${w.data.options.map((o) => `${o.label} (${o.price ? qarText(o.price) : "free"}, ${o.note})`).join("; ")}.`,
              guest.notes && `From the guest profile: ${guest.notes}`,
              `Airport rides are booked with our luxury partner by ${AGENTS.transport.name}, the transport agent, right after the call.`,
            ],
            steps: [
              `Ask whether you are speaking with ${w.guestName} before discussing the stay.`,
              "Say kindly that check-out time has passed and you would like to help with the best plan; there is no pressure.",
              "Offer the options in one turn and answer questions.",
              "As soon as they decide, call record_checkout_plan. If they want a car to the airport, include the pickup time, passengers, suitcases and flight.",
              `If they want a car, say ${AGENTS.transport.name} books it right after this call and the details follow by email.`,
            ],
            rules: ["Speak the guest's language (English unless they speak Arabic)."],
          }),
          tools: [RECORD_PLAN, END_CALL],
        };
      },
      standIn(w) {
        const guest = crm.get(w.guestId);
        return standInBrief({
          contact: { ...guestContact(guest), role: `a guest in room ${w.data.room}` },
          greeting: "Hello?",
          situation: `You are still in your room; check-out was at 12:00. The hotel is calling you.`,
          behaviour: guest.rehearsal?.overdueCheckout ?? "Apologise, ask to stay until 2 PM, and say you do not need anything else.",
        });
      },
      tools: {
        async record_checkout_plan(engine, w, call, args) {
          const leave = parseTime(args.checkout_time);
          if (leave == null) return { output: { error: "Ask when they will leave the room, then record it." }, label: "Check-out plan needs a time" };
          const guest = crm.get(w.guestId);
          const price = lateCheckoutPrice(w.data.tier, w.data.rate, leave);
          const wantsCar = args.airport_transfer === true;
          const pickup = parseTime(args.pickup_time);
          if (wantsCar && pickup == null) return { output: { error: "Ask what time the car should pick them up, then record the plan." }, label: "Airport car needs a pickup time" };
          let transfer = null;
          if (wantsCar) {
            // Karim's airport-transfer mission starts as soon as this call ends.
            transfer = await engine.start("airport_transfer", {
              guest,
              conversationId: call.conversationId,
              channel: "agent",
              request: {
                direction: "departure",
                date: hotelToday(),
                time: hhmm(pickup),
                flightNumber: clip(args.flight_number, 12)?.toUpperCase() ?? null,
                passengers: Math.min(12, Math.max(1, Number(args.passengers) || 1)),
                luggage: Math.min(20, Math.max(0, Number.isInteger(args.luggage) ? args.luggage : 1)),
                contactPhone: guest.phone,
                notes: `Late check-out at ${hhmm(leave)}; luggage stored at the lobby`,
              },
            });
          }
          await engine.update(w.id, (x) => {
            x.data.plan = { leave: hhmm(leave), luggageStorage: args.luggage_storage === true, fee: price.fee, basis: price.basis, airportCar: wantsCar ? hhmm(pickup) : null, notes: clip(args.notes, 200), clock: hotelClock.hhmm() };
            x.data.transferId = transfer?.id ?? null;
            engine.step(x, "guest_call", { status: "done", detail: `Leaves the room at ${hhmm(leave)}${x.data.plan.luggageStorage ? " · luggage storage" : ""}${wantsCar ? ` · airport car ${hhmm(pickup)}` : ""}` });
            x.statusText = `Check-out at ${hhmm(leave)} agreed`;
          });
          return {
            output: { ok: true, charge: price.fee ? qarText(price.fee) : "complimentary", next: `Confirm the plan in one sentence (${price.fee ? `${qarText(price.fee)} added to the bill` : "complimentary"})${wantsCar ? `, say ${AGENTS.transport.name} books the car now and the details follow by email` : ""}; say goodbye and call end_call.` },
            label: `Late check-out until ${hhmm(leave)} · ${price.fee ? qarText(price.fee) : "complimentary"}${wantsCar ? ` · car at ${hhmm(pickup)}` : ""}`,
            detail: price.basis,
            crm: true,
            handoff: wantsCar,
          };
        },
      },
      async after(engine, w) {
        const plan = w.data.plan;
        if (!plan) {
          await engine.update(w.id, (x) => {
            engine.step(x, "guest_call", { status: "failed", detail: "No answer; the front desk will knock on the door" });
            Object.assign(x, { status: "needs_attention", statusText: "No answer · retry the call" });
          });
          return;
        }
        await engine.update(w.id, (x) => {
          Object.assign(x, { status: "working", statusText: `${AGENTS.finance.name} is updating the bill` });
          engine.step(x, "charge", { status: "running", detail: "Applying the charge to the folio…" });
        });
        await engine.pause(1500);
        // A tier benefit is a waiver the finance agent applies and the fee a charge it posts, under its access policy.
        let { fee, basis } = plan;
        if (!fee && /benefit/.test(basis)) {
          const standard = lateCheckoutPrice(null, w.data.rate, parseTime(plan.leave));
          if (standard.fee > 0 && !(await engine.permitted(w.id, { agent: "finance", op: "fee.waive", amount: standard.fee, what: `waive the ${qarText(standard.fee)} late check-out charge (${basis})` })).ok) ({ fee, basis } = standard);
        }
        const posted = fee > 0 && (await engine.permitted(w.id, { agent: "finance", op: "charge.post", amount: fee, what: `post the ${qarText(fee)} late check-out charge to ${w.guestName}'s bill`, step: "charge" })).ok;
        if (posted) {
          await crm.update(
            w.guestId,
            (g) => {
              if (!g.folio.charges.some((c) => c.workflowId === w.id)) g.folio.charges.push({ id: newId("F"), date: hotelToday(), description: `Late check-out until ${plan.leave}`, amount: fee, category: "late_checkout", workflowId: w.id });
            },
            "AI agent (finance)",
          );
        }
        const charged = posted ? fee : 0;
        const turnFrom = hhmm(parseTime(plan.leave) + 15);
        const newRoom = String(Number(w.data.room) + 2).padStart(w.data.room.length, "0");
        await engine.update(w.id, (x) => {
          x.data.charged = charged;
          if (posted || !fee) engine.step(x, "charge", { status: "done", detail: fee ? `${qarText(fee)} posted to the folio (${basis})` : `No charge: ${basis}` });
          engine.step(x, "housekeeping", { status: "done", detail: `Room ${x.data.room} turn moved to ${turnFrom}${x.data.soldOut ? ` · tonight's ${x.data.roomType} arrival re-assigned to room ${newRoom}` : ""}` });
          engine.step(x, "transfer", x.data.transferId ? { status: "done", detail: `Handed to ${AGENTS.transport.name}: airport car at ${plan.airportCar} (${x.data.transferId})` } : { status: "skipped", detail: "No airport car needed" });
          x.statusText = "Emailing the guest";
          engine.step(x, "email", { status: "running", detail: "Sending the email…" });
        });
        const guest = crm.get(w.guestId);
        const email = await engine.email(w.id, {
          agentKey: "concierge",
          to: guestContact(guest),
          kind: "checkout_plan",
          subject: `Your late check-out until ${plan.leave} is confirmed`,
          heading: "Take your time",
          subheading: `Room ${w.data.room} · late check-out until ${plan.leave}`,
          blocks: [
            { type: "paragraph", text: `Dear ${w.guestName}, as agreed on the phone, your room is yours until ${plan.leave}.` },
            { type: "facts", rows: [["Leave the room by", plan.leave], ["Charge", charged ? `${qarText(charged)} (${basis})` : fee ? "To be confirmed by our front desk" : `Complimentary (${basis})`], ["Luggage", plan.luggageStorage ? "Stored at the lobby after check-out, free of charge" : null], ["Airport car", plan.airportCar ? `${plan.airportCar} from the main entrance; ${AGENTS.transport.name} emails the chauffeur details` : null], ["Notes", plan.notes]] },
            { type: "paragraph", text: `Thank you for staying with us, and have a wonderful journey. ${AGENTS.concierge.name}, your AI concierge.` },
          ],
        });
        await crm.update(
          w.guestId,
          (g) => {
            g.booking.lateCheckout = { time: plan.leave, status: "confirmed", fee: charged, source: "AI agent (concierge)", workflowId: w.id };
            g.booking.checkOutPlan = { time: plan.leave, luggageStorage: plan.luggageStorage, airportCar: plan.airportCar, confirmed: true, source: "AI agent (concierge)" };
          },
          "AI agent (concierge)",
        );
        await engine.update(w.id, (x) => {
          engine.step(x, "email", emailStep(email, `Plan confirmed · ${firstName(x.guestName)} notified by email`));
          engine.step(x, "booking", { status: "done", detail: `Late check-out ${plan.leave} confirmed on the booking` });
          Object.assign(x, { status: "completed", statusText: `Late check-out until ${plan.leave}${charged ? ` · ${qarText(charged)}` : fee ? "" : " · complimentary"}${plan.airportCar ? ` · car at ${plan.airportCar}` : ""}` });
        });
        await engine.email(w.id, {
          agentKey: "operations",
          to: CONTACTS.housekeeping_supervisor,
          kind: "housekeeping_update",
          subject: `Room ${w.data.room}: late check-out until ${plan.leave} · turn at ${turnFrom}`,
          heading: `Room ${w.data.room} turn rescheduled`,
          subheading: `${w.data.roomType} · ${plural(1, "room")}`,
          blocks: [
            { type: "facts", rows: [["Guest leaves", plan.leave], ["Turn from", turnFrom], ["Tonight's arrival", w.data.soldOut ? `Re-assigned to room ${newRoom}` : "Not affected"], ["Luggage", plan.luggageStorage ? "To the lobby store at check-out" : "None"]] },
            { type: "callout", tone: "info", title: `Raised by ${AGENTS.operations.name}`, text: `${AGENTS.concierge.name} agreed the plan with the guest by phone.` },
          ],
        });
      },
    },
  },

  async retry(engine, w) {
    if (w.status !== "needs_attention") return null;
    return engine.update(w.id, (x) => {
      engine.addCall(x, { purpose: "checkout_call", agent: "concierge", contact: `guest:${x.guestId}`, status: "queued" });
      Object.assign(x, { status: "waiting_call", statusText: `${AGENTS.concierge.name} will call ${x.guestName} again` });
    });
  },
};
