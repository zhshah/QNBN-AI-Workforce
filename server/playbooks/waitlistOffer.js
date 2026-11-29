import { config } from "../config.js";
import { hotelClock, hhmm, parseTime } from "../clock.js";
import { crm, hotelToday } from "../crm.js";
import { availableTonight, waitlist } from "../inventory.js";
import { AGENTS, CONTACTS, waitlistContact } from "../personas.js";
import { ROOM_TYPES } from "../seed-data.js";
import { rates } from "../rates.js";
import { addDays, agentBrief, clip, dateLabel, emailStep, END_CALL, plural, standInBrief } from "./common.js";

const RECORD_OFFER = {
  type: "function",
  name: "record_offer_response",
  description: "Record whether the caller takes the room, as soon as they decide.",
  parameters: {
    type: "object",
    properties: {
      accepted: { type: "boolean" },
      arrival_time: { type: "string", description: "When they will arrive at the hotel, 24-hour HH:MM." },
      notes: { type: "string", description: "Anything else they asked for, in English." },
    },
    required: ["accepted"],
  },
};

const qarText = (amount) => `QAR ${Number(amount).toLocaleString("en-US")}`;

export default {
  type: "waitlist_offer",
  label: "Waitlist resale",
  lead: "frontoffice",
  steps: [
    { key: "match", actor: "frontoffice", title: "Match the released room to the waitlist" },
    { key: "pricing", actor: "finance", title: "Price the offer against the guest's budget" },
    { key: "offer_call", actor: "frontoffice", title: "Offer the room to the waitlisted guest" },
    { key: "booking", actor: "frontoffice", title: "Create the booking in the CRM" },
    { key: "confirmation_email", actor: "frontoffice", title: "Confirm the booking to the guest" },
    { key: "revenue_email", actor: "finance", title: "Report the recovered revenue to Finance" },
  ],

  title: (w) => `Waitlist: ${w.data.entry.roomType} for ${w.data.entry.name}`,

  async create(engine, { entryId, trigger = "operator" }) {
    const entry = waitlist().find((e) => e.id === entryId);
    if (!entry) throw new Error(`Unknown waitlist entry ${entryId}`);
    const existing = engine.list().find((w) => w.type === this.type && w.data.entry.id === entryId && w.status !== "cancelled");
    if (existing) return existing;
    const name = `${entry.title} ${entry.firstName} ${entry.lastName}`;
    const free = availableTonight(crm.list(), hotelToday(), entry.roomType);
    return engine.create(this, {
      guestName: name,
      trigger,
      data: { entry: { ...entry, name }, freeAtStart: free, offer: null, response: null, booking: null },
      steps: { match: { status: "done", detail: `${name} asked for a ${entry.roomType} tonight (${plural(entry.nights, "night")}, up to ${qarText(entry.maxRate)} per night) · ${free} free now` } },
    });
  },

  async onRelease(engine, w) {
    const { entry } = w.data;
    if (availableTonight(crm.list(), hotelToday(), entry.roomType) < 1) {
      await engine.update(w.id, (x) => {
        engine.step(x, "pricing", { status: "failed", detail: `No ${entry.roomType} is free tonight any more` });
        Object.assign(x, { status: "needs_attention", statusText: "The room was sold in the meantime" });
      });
      return;
    }
    await engine.update(w.id, (x) => {
      Object.assign(x, { status: "working", statusText: `${AGENTS.finance.name} is pricing the offer` });
      engine.step(x, "pricing", { status: "running", detail: "Best available rate, loyalty and budget…" });
    });
    await engine.pause(1800);
    await engine.update(w.id, (x) => {
      // A rate an agent changed for that night (Rates on the front office board) applies to the offer.
      const rate = rates.changedRate(entry.roomType, entry.checkIn) ?? ROOM_TYPES[entry.roomType];
      x.data.offer = { rate, nights: entry.nights, total: rate * entry.nights, ratePlan: "Bed & Breakfast", withinBudget: rate <= entry.maxRate, guarantee: "Card guarantee by secure payment link" };
      const o = x.data.offer;
      engine.step(x, "pricing", { status: "done", detail: `Best available rate ${qarText(o.rate)}/night, breakfast included · ${qarText(o.total)} for ${plural(o.nights, "night")} · ${o.withinBudget ? "within" : "above"} his budget of ${qarText(entry.maxRate)}` });
      engine.addCall(x, { purpose: "offer", agent: "frontoffice", contact: `waitlist:${entry.id}`, status: "queued" });
      Object.assign(x, { status: "waiting_call", statusText: `${AGENTS.frontoffice.name} will call ${entry.name}` });
      engine.step(x, "offer_call", { status: "waiting", detail: `Ready: ${AGENTS.frontoffice.name} will offer the room to ${entry.name}` });
    });
  },

  calls: {
    offer: {
      step: "offer_call",
      title: (w) => `${AGENTS.frontoffice.name} offers the released room to ${w.data.entry.name}`,
      brief(w) {
        const { entry, offer } = w.data;
        return {
          instructions: agentBrief({
            agent: AGENTS.frontoffice,
            contact: waitlistContact(entry),
            goal: `Offer a room that has just become free to a caller on the waitlist, and book it if they accept.`,
            facts: [
              `${entry.name} called this morning for a ${entry.roomType} for tonight and tomorrow (${plural(entry.nights, "night")}, ${entry.adults} adults); the hotel was full, so he was waitlisted. His note: ${entry.notes}`,
              `A ${entry.roomType} has just been released. Rate: ${qarText(offer.rate)} per night, breakfast included, ${qarText(offer.total)} in total.`,
              "To confirm, the hotel emails a secure payment link for the card guarantee; never take card details on the phone.",
            ],
            steps: [
              `Ask whether you are speaking with ${entry.name}, remind him of his waitlist request and say a sea-view room has just become available.`,
              "Offer it with the dates and the total price in one turn and ask whether he would like it.",
              "If he accepts, ask for his arrival time. Then call record_offer_response.",
              "Say the confirmation and the secure guarantee link follow by email right after the call.",
            ],
          }),
          tools: [RECORD_OFFER, END_CALL],
        };
      },
      standIn(w) {
        const { entry, offer } = w.data;
        return standInBrief({
          contact: waitlistContact(entry),
          intro: `You are ${entry.name}, ${entry.reason ?? "a visitor in Doha for a wedding at Katara"}.`,
          greeting: `Hello, ${entry.firstName} speaking.`,
          situation: `This morning you asked ${config.hotel.name} for a ${entry.roomType} for ${plural(entry.nights, "night")} from tonight, but they were full and put you on the waitlist. The hotel is calling you back; the rate would be ${qarText(offer.rate)} per night.`,
          behaviour: entry.rehearsal?.answer ?? "Accept the room and say you will arrive at about 7 PM.",
        });
      },
      tools: {
        async record_offer_response(engine, w, call, args) {
          const accepted = args.accepted === true;
          const arrival = parseTime(args.arrival_time);
          await engine.update(w.id, (x) => {
            x.data.response = { accepted, arrival: arrival == null ? null : hhmm(arrival), notes: clip(args.notes, 200), clock: hotelClock.hhmm() };
            engine.step(x, "offer_call", { status: accepted ? "done" : "failed", detail: accepted ? `Accepted${x.data.response.arrival ? ` · arriving ${x.data.response.arrival}` : ""}${x.data.response.notes ? ` · ${x.data.response.notes}` : ""}` : `Declined${x.data.response.notes ? `: ${x.data.response.notes}` : ""}` });
          });
          return {
            output: { ok: true, next: accepted ? "Confirm the booking in one sentence, say the confirmation and the secure guarantee link follow by email, then say goodbye and call end_call." : "Thank him, say you will keep him in mind, say goodbye and call end_call." },
            label: accepted ? `${w.data.entry.name} took the room` : `${w.data.entry.name} declined`,
            detail: clip(args.notes, 200),
            crm: accepted,
          };
        },
      },
      async after(engine, w) {
        const { entry, offer, response } = w.data;
        if (!response?.accepted) {
          await engine.update(w.id, (x) => {
            if (!response) engine.step(x, "offer_call", { status: "failed", detail: "No answer" });
            for (const key of ["booking", "confirmation_email", "revenue_email"]) engine.step(x, key, { status: "skipped", detail: null });
            Object.assign(x, { status: response ? "completed" : "needs_attention", statusText: response ? `${entry.name} declined · the room stays on sale` : "No answer · retry the call" });
          });
          return;
        }
        await engine.update(w.id, (x) => {
          Object.assign(x, { status: "working", statusText: `${AGENTS.frontoffice.name} is creating the reservation` });
          engine.step(x, "booking", { status: "running", detail: "Creating the booking in the CRM…" });
        });
        const before = availableTonight(crm.list(), hotelToday(), entry.roomType);
        const created = await crm.add({ id: entry.guestId ?? null, source: entry.autopilot ? "autopilot" : null, title: entry.title, firstName: entry.firstName, lastName: entry.lastName, phone: entry.phone, language: entry.language, roomType: entry.roomType, checkIn: entry.checkIn, nights: entry.nights, adults: entry.adults, notes: `Booked from the waitlist by ${AGENTS.frontoffice.name}, the AI Front Office agent.` });
        const guest = await crm.update(
          created.id,
          (g) => {
            Object.assign(g, { email: entry.email, nationality: entry.nationality });
            Object.assign(g.booking, { nightlyRate: offer.rate, guarantee: "Card guarantee link sent", source: "Waitlist", arrival: { flight: null, eta: response.arrival, confirmed: Boolean(response.arrival), source: "AI agent (front office)" } });
          },
          "AI agent (front office)",
        );
        const after = availableTonight(crm.list(), hotelToday(), entry.roomType);
        await engine.update(w.id, (x) => {
          x.guestId = guest.id;
          x.data.booking = { guestId: guest.id, confirmation: guest.booking.confirmation, total: offer.total, freeBefore: before, freeAfter: after, clock: hotelClock.hhmm() };
          engine.step(x, "booking", { status: "done", detail: `${guest.booking.confirmation} · ${entry.roomType} · ${plural(entry.nights, "night")} · ${qarText(offer.total)} · free tonight ${before} → ${after}` });
          x.statusText = "Emailing the confirmation";
          engine.step(x, "confirmation_email", { status: "running", detail: "Sending the email…" });
        });
        const confirmation = await engine.email(w.id, {
          agentKey: "frontoffice",
          to: waitlistContact(entry),
          kind: "booking_confirmation",
          subject: `Booking confirmed: ${entry.roomType}, ${dateLabel(entry.checkIn)} - ${guest.booking.confirmation}`,
          heading: "Good news: your room is confirmed",
          subheading: `${guest.booking.confirmation} · ${entry.roomType}`,
          blocks: [
            { type: "paragraph", text: `Dear ${entry.name}, as promised on the phone, a ${entry.roomType} became available and it is now yours.` },
            { type: "facts", rows: [["Dates", `${dateLabel(entry.checkIn)} to ${dateLabel(addDays(entry.checkIn, entry.nights))} (${plural(entry.nights, "night")})`], ["Rate", `${qarText(offer.rate)} per night, breakfast included`], ["Total", qarText(offer.total)], ["Arrival", response.arrival ?? "Any time from 3:00 PM"], ["Guarantee", "Please use the secure payment link sent separately; we never take card details by phone"]] },
            { type: "paragraph", text: `We look forward to welcoming you tonight. ${AGENTS.frontoffice.name}, Front Office Agent.` },
          ],
        });
        const revenue = await engine.email(w.id, {
          agentKey: "finance",
          to: CONTACTS.revenue_manager,
          kind: "revenue_recovered",
          subject: `Revenue recovered: released ${entry.roomType} resold from the waitlist (${qarText(offer.total)})`,
          heading: "Released room resold",
          subheading: `${guest.booking.confirmation} · ${entry.name}`,
          blocks: [
            { type: "facts", rows: [["Room type", entry.roomType], ["Nights", plural(entry.nights, "night")], ["Revenue", qarText(offer.total)], ["Free tonight", `${before} → ${after}`], ["Sold by", `${AGENTS.frontoffice.name}, by phone from the waitlist`]] },
            { type: "callout", tone: "ok", title: "No-show room back in revenue", text: "The room released by tonight's no-show was offered to the waitlist and booked within minutes." },
          ],
        });
        await engine.update(w.id, (x) => {
          engine.step(x, "confirmation_email", emailStep(confirmation, `Booking confirmed · ${entry.name} notified by email`));
          engine.step(x, "revenue_email", emailStep(revenue, `${qarText(offer.total)} reported to ${CONTACTS.revenue_manager.name} · by email`));
          Object.assign(x, { status: "completed", statusText: `Resold: ${guest.booking.confirmation} · ${qarText(offer.total)} recovered` });
        });
      },
    },
  },

  async retry(engine, w) {
    if (w.status !== "needs_attention" || !w.data.offer) return null;
    return engine.update(w.id, (x) => {
      engine.addCall(x, { purpose: "offer", agent: "frontoffice", contact: `waitlist:${x.data.entry.id}`, status: "queued" });
      Object.assign(x, { status: "waiting_call", statusText: `${AGENTS.frontoffice.name} will call ${x.data.entry.name} again` });
    });
  },
};
