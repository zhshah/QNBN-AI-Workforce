import { crm, hotelToday } from "../../crm.js";
import { agentAccess } from "../../agent-access.js";
import { normalizeDate } from "../../booking.js";
import { roomTypeOf } from "../../rates.js";
import { ROOM_TYPES } from "../../seed-data.js";
import { AGENTS, CONTACTS } from "../../personas.js";
import { clip, dateLabel, nowIso, plural } from "../common.js";
import { ending, openMission, qar, realPhone, sameChannelText } from "./common.js";
import { EMERGENCY_SIGNS, emergencySigns, mergeSymptoms, patientOf, recentEmergency, signsIn, updateEmergency } from "./medical.js";
import { replan } from "./group.js";
import { acceptedText, bookedOccasion, expireQuote, explicitYes, guestReplyAfter, makeQuote, QUOTE_MINUTES, quoteById, quoteProblem, replaceOthers } from "./occasion.js";

/**
 * The concierge's Frontier tools, on every channel it answers (phone, the lobby avatar, WhatsApp, SMS and email): a doctor
 * on the call, a stranded group, and a special occasion priced then booked on the guest's explicit yes. `engine` is the
 * mission engine (passed in: this module never imports it).
 */

const NEEDS_GUEST = { output: { error: "No booking identified yet. Ask for their name or booking reference (in a chat: the booking reference and the last name) and call find_booking; then call this tool again." }, label: "Waiting for the guest to be identified" };
const SAFETY_FIRST = "If anyone is in danger right now — struggling to breathe, unconscious, chest pain, severe bleeding — call 999 now.";
// Someone unwell before the hotel knows who they are: the 999 line comes first, then who they are.
const MEDICAL_NEEDS_GUEST = {
  output: {
    error: `No booking identified yet. Start your reply with exactly this sentence: "${SAFETY_FIRST}" Then ask for their booking reference and last name (on a call: their name or booking reference) and call find_booking; then call get_medical_help again. If they describe any emergency sign, call get_medical_help at once with emergency_signs, without waiting for the booking.`,
  },
  label: "999 first, then who they are",
};
const PRACTICE = { output: { error: "Not available in a practice run." }, label: "Frontier stories do not run in practice runs", failed: true };
const NO_ADVICE = "Never give medical advice, never name medicines or doses and never say what the illness might be.";
const practice = (ctx) => crm.getConversation(ctx.callId)?.transport === "simulated";
const people = (n) => (n === 1 ? "1 person" : `${n} people`);

export const FRONTIER_TOOLS = [
  {
    type: "function",
    name: "get_medical_help",
    get description() {
      return `When a guest asks for a doctor or medical help for themselves or someone with them who is unwell (a fever, pain, being sick, an injury): ${AGENTS.concierge.name} calls the guest straight back and brings the hotel's on-call doctor, ${CONTACTS.oncall_doctor.name}, into the same call; the duty manager, security and housekeeping help. If they only mention a symptom while asking for something else (fresh sheets after a child was sick, a taxi to an appointment), do what they ask and offer the doctor: call this only if they want one. You are not a doctor: ${NO_ADVICE.replace(/^N/, "n")} If you hear ANY emergency sign (struggling to breathe, chest pain, unconscious or unresponsive, a seizure, severe bleeding, a severe allergic reaction, signs of a stroke), call it at once with emergency_signs, even before you know who they are, and say exactly what it returns.`;
    },
    parameters: {
      type: "object",
      properties: {
        patient: { type: "string", description: "Who is unwell, in English, e.g. 'her son Adam, 6' or 'the guest himself'." },
        symptoms: { type: "string", description: "What they said, in English, e.g. 'fever of 39.5, shivering'." },
        since: { type: "string", description: "Since when, e.g. 'this afternoon'." },
        emergency_signs: { type: "array", items: { type: "string", enum: Object.keys(EMERGENCY_SIGNS) }, description: "Every emergency sign you heard; leave it empty when there is none." },
        room_number: { type: "string", description: "Their room number, if they said (needed in an emergency before they are identified)." },
        callback_number: { type: "string", description: "Only if they want the doctor's call on another number: the number with its country code." },
      },
      required: ["patient", "symptoms"],
    },
  },
  {
    type: "function",
    name: "rescue_group_travel",
    get description() {
      return `When a group staying with us (a delegation, colleagues, a team) is stranded because their flight is cancelled and needs rooms and a way home: ${AGENTS.frontoffice.name} holds rooms tonight at a group rate, ${AGENTS.transport.name} rebooks the flight with our travel partner and the airport coach with our coach partner on one call, and the group lead gets the itinerary. Call it once you know how many people and the company; never promise rooms, rates, seats or times yourself.`;
    },
    parameters: {
      type: "object",
      properties: {
        group_size: { type: "integer", description: "How many people in the group, the lead included." },
        rooms: { type: "integer", description: "Rooms they need, if they said (default: one each)." },
        room_type: { type: "string", description: "Room type, if they asked for one." },
        nights: { type: "integer", description: "Nights they need (default 1)." },
        company: { type: "string", description: "The company or organisation, e.g. Nordwerk." },
        flight: { type: "string", description: "The cancelled flight, e.g. QR 59." },
        destination: { type: "string", description: "Where they fly to, e.g. Munich." },
        billing: { type: "string", description: "Who pays, e.g. 'company invoice' (the default)." },
        needs: { type: "string", description: "Anything else: dietary needs, accessibility, early breakfast." },
        date: { type: "string", description: "The night they need a room: 'today' (default), 'tomorrow' or YYYY-MM-DD." },
      },
      required: ["group_size", "company"],
    },
  },
  {
    type: "function",
    name: "plan_special_occasion",
    description:
      "Prices a special occasion out of the hotel with our partners (an anniversary, a birthday, a proposal) when the guest wants a private boat, dhow, yacht or cruise: a private dhow at sunset, flowers on board, a photographer, the chef's dinner on board, a limousine and a surprise in the room. Returns every part with its price, the total (within the budget when it can be) and a quote_id to book it with. Present it, then book only after a clear yes. Not for flowers, a cake or a surprise in the room on their own: those are a celebration for hand_over_request.",
    parameters: {
      type: "object",
      properties: {
        occasion: { type: "string", description: "What they are celebrating, in two or three words: 'wedding anniversary', 'birthday', 'proposal' (not the plan)." },
        date: { type: "string", description: "'today' (default), 'tomorrow' or YYYY-MM-DD." },
        time: { type: "string", description: "Boarding time if they asked for one, HH:MM (default: just before sunset)." },
        people: { type: "integer", description: "How many guests (default 2)." },
        budget: { type: "number", description: "Their budget in QAR, if they gave one." },
        wishes: { type: "string", description: "What they asked for, in English, e.g. 'flowers and a photographer'." },
      },
      required: ["occasion"],
    },
  },
  {
    type: "function",
    name: "book_special_occasion",
    description: "Books the package plan_special_occasion priced. Call it ONLY after the guest has clearly said yes to that exact total in their own words: the system checks their reply and refuses otherwise.",
    parameters: { type: "object", properties: { quote_id: { type: "string", description: "The quote_id plan_special_occasion returned." } }, required: ["quote_id"] },
  },
];

/** Each tool as an operation of the concierge's access policy (Access management › AI agents). */
export const FRONTIER_ACCESS = {
  get_medical_help: ["handoff.start", () => "bring the on-call doctor to a guest"],
  rescue_group_travel: ["handoff.start", (a) => `hand a stranded group${a.group_size ? ` of ${a.group_size}` : ""} to ${AGENTS.frontoffice.name}`],
  plan_special_occasion: ["handoff.start", (a) => `price a ${clip(a.occasion, 40) ?? "special occasion"} with partners`],
  book_special_occasion: ["handoff.start", () => "book a special-occasion package"],
};

/** The agent each tool gives the work to (its job rules apply). An emergency is never held back by job rules. */
export const FRONTIER_HANDOFF = {
  get_medical_help: (a) => (isEmergency(a) ? null : "concierge"),
  rescue_group_travel: () => "frontoffice",
  plan_special_occasion: () => "concierge",
  book_special_occasion: () => "concierge",
};

export const isEmergency = (args) => emergencySigns(args ?? {}).length > 0;
/** Whether this conversation raised an emergency in the last two hours (what they say next joins it, never held back). */
export const inEmergency = (ctx, engine) => Boolean(recentEmergency(engine.list(), ctx?.callId));
/** What booking a quote puts on the guest's bill (for the charge check of the access policy). */
export const quoteAmount = (args, ctx) => {
  const quote = quoteById(args?.quote_id);
  return quote && !quoteProblem(quote, { conversationId: ctx.callId, guestId: ctx.guestId }) ? quote.total : 0;
};

// Someone asks for medical help: a doctor, nurse or ambulance for a person, or someone unwell who needs help. A service
// that merely mentions a doctor or a symptom is not (fresh sheets after a child was sick, a taxi to an appointment).
const CLINICIAN = /\b(doctors?|physicians?|p(a)?ediatricians?|gp|nurses?|medics?|paramedics?|ambulance|first[- ]aid|medical (help|attention|assistance|care))\b/i;
const ERRAND = /\b(appointments?|taxi|cab|ride|limo|limousine|chauffeur|driver|transport|transfer|shuttle|pharmacy|chemist|prescriptions?)\b|\b(car|lift|drive|directions?) to\b/i;
const UNWELL = /\b(unwell|not feeling well|(feels?|feeling) (very |really )?(ill|sick|unwell|faint|dizzy)|(is|are|am|'s|'m) (very |really |quite )?(ill|sick|poorly)|in (a lot of |severe |terrible )?pain|injured|hurt (himself|herself|themselves|myself|badly))\b/i;
const NEEDS_HELP = /\b(needs?|get|send|call|wants?)\s+(some\s+)?(help|someone|somebody|assistance)\b|\bcheck (on|in on) (him|her|them|me|us|my)\b|\b(look at|see) (him|her|them|me|my)\b/i;
const CHORE = /\b(sheets?|bedding|linen|clean\w*|towels?|carpet|laundry|housekeeping|bucket|bins?|rubbish|trash|mop)\b/i;
// Words that name an emergency sign but not here: a dress fitting, a backstroke lesson, a shelf that collapsed.
const NOT_A_PERSON = /\b(dress|suit|tailor\w*|clothes|wedding|shoe|uniform|tuxedo|gown)\s+fittings?\b|\bfittings?\s+(room|session|appointment)\b|\b(back|breast|butterfly|brush)\s?strokes?\b|\b(shelf|shelves|wardrobe|ceiling|bed|frame|curtain|rail|chair|table|cupboard|cabinet|sofa|tent|umbrella|roof|wall)\b[^.,;]{0,20}\bcollapsed\b/gi;

/** Whether a request asks for medical help for someone (not a service that merely mentions a symptom or a doctor). */
export function medicalRequest(text) {
  const t = String(text ?? "").replace(/[’‘`´]/g, "'");
  if (signsIn(t.replace(NOT_A_PERSON, " ")).length) return true;
  if (CLINICIAN.test(t) && !ERRAND.test(t)) return true;
  return UNWELL.test(t) && NEEDS_HELP.test(t) && !CHORE.test(t) && !ERRAND.test(t);
}

const CANCELLED = /\b(cancel+ed|grounded)\b/i;
const GROUPISH = /\b(group|delegation|colleagues|team|\d+\s+(of us|people|guests|rooms|colleagues))\b/i;
const OCCASION = /\b(anniversary|proposal|propose|birthday|honeymoon|engagement|celebrat\w*|surprise)\b/i;
// The occasion package is an outing on the water with our partners: a private boat, dhow, yacht or cruise.
export const EXPERIENCE = /\b(boats?|dhows?|yachts?|cruises?|cruising|sail(ing|boat)?|catamaran|speedboat|on the water|at sea|marina)\b/i;

/** A request that is unmistakably a Frontier story, with the tool to use instead of a service ticket, or null. */
export function frontierRedirect(text) {
  const t = String(text ?? "");
  if (medicalRequest(t)) return { tool: "get_medical_help", label: "a doctor is needed", message: "Not a service ticket: someone needs medical help. Call get_medical_help now (with emergency_signs if you heard any) and follow what it returns. Never give medical advice." };
  if (/\bflights?\b/i.test(t) && CANCELLED.test(t) && GROUPISH.test(t)) return { tool: "rescue_group_travel", label: "a stranded group", message: "Not a service ticket: a group is stranded by a cancelled flight. Call rescue_group_travel with the group size and the company instead." };
  if (OCCASION.test(t) && EXPERIENCE.test(t)) return { tool: "plan_special_occasion", label: "a special occasion", message: "Not a service ticket: this is a special occasion out with our partners. Call plan_special_occasion, present the package and its total, and book it with book_special_occasion only after the guest says yes." };
  return null;
}

function nextForDoctor(channel, w) {
  const doctor = `${CONTACTS.oncall_doctor.name}, the hotel's on-call doctor`;
  const safety = "If anyone mentions an emergency sign (struggling to breathe, chest pain, unconscious, a seizure, severe bleeding), tell them to call 999 at once.";
  if (channel === "whatsapp" || channel === "sms") return `Reply now: you are calling them straight away on this number with ${doctor}, on the line; ask them to keep their phone with them. ${NO_ADVICE} ${safety}`;
  if (channel === "email") {
    const phone = w.data.callGuestOnFile;
    return `Reply: you are calling them now${phone ? ` on their phone number ${ending(phone)}` : " on the phone number on their booking"} with ${doctor}, on the line; if they would rather be called on another number, they can reply with it. ${NO_ADVICE} ${safety}`;
  }
  if (channel === "concierge") return `Tell them ${AGENTS.concierge.name} calls their mobile within a minute with ${doctor}, on the line, so they should keep their phone with them. ${NO_ADVICE} ${safety}`;
  return `Tell them you will end this call now and call them straight back within a minute with ${doctor}, on the line (they do not need to do anything). Then say goodbye and call end_call. ${NO_ADVICE} ${safety}`;
}

/** A doctor for a guest (or, with emergency signs, the 999 instructions and the duty manager at once). */
export async function getMedicalHelp(ctx, args, engine) {
  if (practice(ctx)) return PRACTICE;
  const signs = emergencySigns(args);
  // Emergency signs, or more about this conversation's emergency (anything while it is under way; later, their room or
  // who they are): the emergency path, before and without a booking. A new, ordinary doctor's request after it is over
  // is a doctor's call.
  const recent = recentEmergency(engine.list(), ctx.callId);
  const joins = recent && (recent.status !== "completed" || Boolean(clip(args.room_number, 12)) || Boolean(ctx.guestId && !recent.guestId));
  if (signs.length || joins) return medicalEmergency(ctx, args, signs, engine);
  if (!ctx.guestId) return MEDICAL_NEEDS_GUEST;
  const guest = crm.get(ctx.guestId);
  if (guest.booking.status !== "CheckedIn") return { output: { ok: false, message: `The hotel's on-call doctor visits guests during their stay. Say so kindly and that if it is urgent they should call 999. ${NO_ADVICE}` }, label: "Not staying at the hotel now", detail: guest.booking.status };
  const callback = realPhone(args.callback_number);
  const existing = openMission(engine.list(), "frontier_medical", { conversationId: ctx.callId, guestId: guest.id });
  if (existing && !existing.data.emergency) {
    const updated = await engine.update(existing.id, (x) => {
      const more = clip(args.symptoms, 200);
      if (more && !x.data.symptoms.includes(more)) x.data.symptoms = mergeSymptoms(x.data.symptoms, more);
      if (callback && x.sourceChannel === "email") x.data.callGuestOnFile = callback;
    });
    // A guest who did not answer and gave another number is called again on it.
    if (callback && existing.status === "needs_attention" && !existing.data.doctor) await engine.retry(existing.id);
    return { output: { ok: true, alreadyArranged: true, next: callback ? `Tell them you are calling them on the number ${ending(callback)} with the doctor on the line. ${NO_ADVICE}` : `It is already in hand: ${AGENTS.concierge.name} calls them with the doctor on the line. ${NO_ADVICE}` }, label: "Doctor's call already arranged", detail: updated?.statusText ?? existing.statusText };
  }
  const w = await engine.start("frontier_medical", { guest, conversationId: ctx.callId, channel: ctx.channel, caller: ctx.caller, patient: args.patient, symptoms: args.symptoms, since: args.since, signs: [], room: args.room_number, callbackNumber: args.callback_number });
  return {
    output: { ok: true, handedOffTo: `${AGENTS.concierge.name} with ${CONTACTS.oncall_doctor.name}, the on-call doctor`, next: nextForDoctor(ctx.channel, w) },
    label: `Doctor on the call: ${AGENTS.concierge.name} calls back with ${CONTACTS.oncall_doctor.name}`,
    detail: `${patientOf(args.patient, guest).who}: ${clip(args.symptoms, 120)}`,
    handoff: true,
    crm: true,
  };
}

async function medicalEmergency(ctx, args, signs, engine) {
  const guest = ctx.guestId ? crm.get(ctx.guestId) : null;
  // This conversation's emergency (whatever its state, for two hours): what they say now joins it, never a second one.
  const known = recentEmergency(engine.list(), ctx.callId);
  let w = null;
  if (known) w = await updateEmergency(engine, known.id, { guest, room: args.room_number, signs, symptoms: args.symptoms, patient: args.patient });
  else {
    const open = openMission(engine.list(), "frontier_medical", { conversationId: ctx.callId });
    // A doctor's call still waiting for this conversation gives way to the emergency.
    if (open?.status === "waiting_handoff") await engine.cancel(open.id).catch(() => {});
    if (agentAccess.decide("concierge", "handoff.start").mode !== "deny") {
      w = await engine.start("frontier_medical", { guest, conversationId: ctx.callId, channel: ctx.channel, caller: ctx.caller, patient: args.patient, symptoms: args.symptoms, since: args.since, signs, room: args.room_number }).catch((error) => {
        console.error("[frontier] emergency mission could not start:", error.message);
        return null;
      });
    }
  }
  const room = w?.data?.room ?? guest?.booking.roomNumber ?? clip(args.room_number, 12);
  const dm = CONTACTS.duty_manager.name;
  const help = w ? `Tell them our duty manager, ${dm}, and our security team are on their way to them and will meet the ambulance at the main entrance${room ? ` and bring the crew to room ${room}` : ""}.` : "Tell them a colleague is coming to them now, then call escalate_to_front_desk with urgency urgent.";
  const voice = ["inbound", "phone", "concierge"].includes(ctx.channel);
  const where = room ? "" : " Ask for their room number (or where they are) right after telling them to call 999; when they say it, call get_medical_help again with room_number so security is told.";
  const again = known ? `This emergency is already raised: ${dm} and security have it${room && !known.data.room ? `, and security now knows it is room ${room}` : ""}. Do not raise it again. ` : "";
  return {
    output: {
      ok: true,
      emergency: true,
      next: `EMERGENCY. ${again}Say now, calmly and clearly: "Please call 999 for an ambulance right now."${voice ? " If they are speaking to you on the only phone they have, tell them to hang up and call 999 straight away." : ""} ${help}${where} If they tell you who they are, call find_booking, then get_medical_help again so the team knows. Do not end the conversation yourself: stay with them while they need you. ${NO_ADVICE} You never call 999 yourself.`,
    },
    label: known ? `Emergency already raised: ${[room && !known.data.room ? `room ${room} passed to security` : null, signs.filter((s) => !known.data.signs.includes(s)).length ? "more signs" : null].filter(Boolean).join(" · ") || "follow-up"}` : "Emergency: told to call 999 · duty manager and security called",
    detail: (signs.length ? signs : (w?.data?.signs ?? [])).map((s) => EMERGENCY_SIGNS[s]).join(", "),
    crm: Boolean(guest),
  };
}

/** A stranded group: rooms held tonight at a group rate, the flight and the coach rebooked, the itinerary to the lead. */
export async function rescueGroupTravel(ctx, args, engine) {
  if (practice(ctx)) return PRACTICE;
  if (!ctx.guestId) return NEEDS_GUEST;
  const guest = crm.get(ctx.guestId);
  if (["NoShow", "Cancelled"].includes(guest.booking.status)) return { output: { ok: false, message: "Their booking is not active: offer the front desk." }, label: "No active booking" };
  const size = Math.round(Number(args.group_size));
  if (!(size >= 2 && size <= 60)) return { output: { error: "Ask how many people are in the group (2 to 60), the lead included." }, label: "Group size needed" };
  const company = clip(args.company, 60);
  if (!company) return { output: { error: "Ask which company or organisation the group is from (for the invoice)." }, label: "Company needed" };
  const date = normalizeDate(args.date) ?? hotelToday();
  const request = {
    groupSize: size,
    rooms: Math.min(60, Math.max(1, Math.round(Number(args.rooms)) || size)),
    roomType: roomTypeOf(args.room_type) ?? (ROOM_TYPES[guest.booking.roomType] ? guest.booking.roomType : "Deluxe City View King"),
    nights: Math.min(7, Math.max(1, Math.round(Number(args.nights)) || 1)),
    company,
    flight: clip(args.flight, 20)?.toUpperCase() ?? null,
    destination: clip(args.destination, 60),
    billing: clip(args.billing, 80) ?? `Company invoice to ${company}`,
    needs: clip(args.needs, 200),
    date: date < hotelToday() ? hotelToday() : date,
  };
  const existing = openMission(engine.list(), "frontier_group", { conversationId: ctx.callId, guestId: guest.id });
  if (existing) {
    const was = existing.data.request;
    // What they did not say again stays as it was (one room each follows the group size).
    const given = (key) => args[key] != null && args[key] !== "";
    const now = {
      ...was,
      groupSize: request.groupSize,
      rooms: given("rooms") ? request.rooms : was.rooms === was.groupSize ? request.rooms : was.rooms,
      nights: given("nights") ? request.nights : was.nights,
      date: given("date") ? request.date : was.date,
      roomType: given("room_type") ? request.roomType : was.roomType,
      company: request.company,
      ...Object.fromEntries(["flight", "destination", "billing", "needs"].filter((key) => given(key)).map((key) => [key, request[key]])),
    };
    const changed = ["groupSize", "rooms", "nights", "date", "roomType"].filter((key) => now[key] !== was[key]);
    // Not started yet (nothing held): planned again with what they say now, rooms and nights included.
    if (existing.status === "waiting_handoff" && !existing.data.hold) {
      const updated = await replan(engine, existing, guest, now);
      return {
        output: { ok: true, alreadyArranged: true, updated: Boolean(updated && changed.length), next: `It is already in hand${updated && changed.length ? ` and updated: ${people(now.groupSize)}, ${plural(updated.data.roomsNeeded, "room")} to hold ${updated.data.nights.length === 1 ? "for the night" : `for ${updated.data.nights.length} nights`}` : ""}: ${AGENTS.frontoffice.name} and ${AGENTS.transport.name} confirm everything ${sameChannelText(ctx.channel)} shortly. Do not promise rooms, rates, seats or times yourself.` },
        label: updated && changed.length ? `Group rescue updated: ${plural(now.groupSize, "guest")}` : "Group rescue already in hand",
        detail: updated && changed.length ? `${plural(updated.data.roomsNeeded, "room")} · ${plural(updated.data.nights.length, "night")} from ${dateLabel(updated.data.nights[0])}` : existing.statusText,
      };
    }
    // Rooms already held: nothing changes by itself. A colleague adjusts the group and the guest is told so.
    if (changed.length) {
      const what = changed.map((key) => ({ groupSize: `${people(now.groupSize)} (was ${was.groupSize})`, rooms: `${plural(now.rooms, "room")} (was ${was.rooms})`, nights: `${plural(now.nights, "night")} (was ${was.nights})`, date: `from ${dateLabel(now.date)}`, roomType: now.roomType })[key]).join(", ");
      await engine.update(existing.id, (x) => {
        x.data.changeRequests = [...(x.data.changeRequests ?? []), { what, request: now, at: nowIso() }];
        const s = x.steps.find((st) => st.key === "report");
        if (s) s.detail = `${s.detail} · later asked to change: ${what} (a colleague adjusts the group)`;
      });
      return {
        output: { ok: true, alreadyArranged: true, changeNotApplied: true, next: `The rooms are already held for the group as first asked (${people(was.groupSize)}). Do not change anything yourself and do not promise the change: tell them a colleague from the front office adjusts the group (${what}) and confirms ${sameChannelText(ctx.channel)}. Then call escalate_to_front_desk with the change.` },
        label: "Group change for a colleague: rooms already held",
        detail: what,
      };
    }
    return { output: { ok: true, alreadyArranged: true, next: `It is already in hand: ${AGENTS.frontoffice.name} and ${AGENTS.transport.name} confirm everything ${sameChannelText(ctx.channel)} shortly. Do not promise rooms, rates, seats or times yourself.` }, label: "Group rescue already in hand", detail: existing.statusText };
  }
  await engine.start("frontier_group", { guest, conversationId: ctx.callId, channel: ctx.channel, request });
  return {
    output: {
      ok: true,
      handedOffTo: `${AGENTS.frontoffice.name} (front office) and ${AGENTS.transport.name} (transport)`,
      next: `Tell them in one or two sentences: ${AGENTS.frontoffice.name}, our front office agent, is holding rooms for the group now, and ${AGENTS.transport.name} is working with our travel and coach partners on the first flight tomorrow and the airport coach; they will confirm everything, with the rate, ${sameChannelText(ctx.channel)} shortly. Do not promise rooms, rates, seats or times yourself.`,
    },
    label: `Handed off to ${AGENTS.frontoffice.name}: ${company}'s stranded group of ${size}`,
    detail: `${request.flight ?? "Flight"}${request.destination ? ` to ${request.destination}` : ""} cancelled · ${plural(request.rooms, "room")} · ${plural(request.nights, "night")} from ${dateLabel(request.date)}`,
    handoff: true,
    crm: true,
  };
}

/** The guest's own recent words in this conversation (a call's transcription, or the chat's messages). */
function guestWords(ctx) {
  const heard = ctx.heard ? ctx.heard() : (crm.getConversation(ctx.callId)?.transcript ?? []).filter((e) => e.role === "guest");
  return heard.slice(-8).map((e) => e.text ?? "");
}

/** A special occasion priced on the server: the package and its total, bound to this conversation and guest. */
export async function planSpecialOccasion(ctx, args, engine) {
  if (practice(ctx)) return PRACTICE;
  if (!ctx.guestId) return NEEDS_GUEST;
  const guest = crm.get(ctx.guestId);
  if (!["CheckedIn", "Reserved"].includes(guest.booking.status)) return { output: { ok: false, message: "Special occasions are arranged for guests staying with us: offer to help when they book." }, label: "Not staying at the hotel" };
  // The package is an outing on the water with our partners: flowers or a cake in the room on their own are a celebration ticket.
  if (!EXPERIENCE.test([args.wishes, args.occasion, ...guestWords(ctx)].join(" "))) {
    return {
      output: { ok: false, useTool: "hand_over_request", message: "Not this tool: the package is an outing on the water with our partners (a private dhow at sunset), only for a guest who wants a private boat, dhow, yacht or cruise. Flowers, a cake or a surprise in the room are a celebration: call hand_over_request with category celebration (what, where and when). You may mention that a private dhow at sunset can be arranged; call this tool only if they want it." },
      label: "Not an outing: a celebration request instead",
      detail: clip(args.wishes, 100),
    };
  }
  // Already booked and under way: a colleague changes it (a new package is never priced on top of it).
  const booked = bookedOccasion(engine.list(), { conversationId: ctx.callId, guestId: guest.id });
  if (booked && booked.status !== "waiting_handoff") {
    const q = booked.data.quote;
    return {
      output: { ok: false, alreadyBooked: true, message: `Their ${q.occasion} is already booked (${qar(q.total)}, ${dateLabel(q.date)} from ${q.boarding}) and ${booked.status === "completed" ? "arranged" : "being arranged"}: do not price a new package. Tell them a colleague will contact them to change the existing booking, then call escalate_to_front_desk with what they want to change.` },
      label: "Already booked: a colleague changes it",
      detail: `${booked.id} · ${booked.statusText}`,
    };
  }
  const date = normalizeDate(args.date);
  if (!date || date < hotelToday()) return { output: { error: "Ask for the date (today, tomorrow or a date during their stay)." }, label: "Occasion needs a date" };
  const q = makeQuote({ conversationId: ctx.callId, guestId: guest.id, occasion: args.occasion, date, time: args.time, people: args.people, budget: args.budget, wishes: args.wishes });
  // Only on an evening of their stay (on their last day the package keeps their room until 23:00).
  const b = guest.booking;
  const stays = q.date < b.checkOut || (q.date === b.checkOut && q.date === hotelToday() && b.status === "CheckedIn");
  if (!stays) {
    expireQuote(q.id);
    return { output: { ok: false, message: `It cannot be arranged during their stay: ${q.change === "tomorrow" ? "tonight is too late for our partners to prepare the boat (they need two hours) and" : ""} they check out on ${dateLabel(b.checkOut)}. Say so kindly and offer a dinner at the hotel tonight instead, or to arrange it on a future stay.` }, label: "Not during the stay", detail: `${dateLabel(q.date)} · check-out ${dateLabel(b.checkOut)}` };
  }
  // The guest hears this price now: an earlier quote in this conversation can no longer be booked.
  replaceOthers(ctx.callId, q.id);
  const timing =
    q.change === "later"
      ? `Today's ${q.asked} is too soon for our partners to prepare the boat (they need two hours): the earliest is ${q.boarding} this evening, under the stars. Say so first; if they would rather have tomorrow at ${q.asked}, call plan_special_occasion again with tomorrow's date. `
      : q.change === "tomorrow"
        ? `Tonight is too late for our partners to prepare the boat (they need two hours), so it is for tomorrow, ${dateLabel(q.date)}, at ${q.boarding}: say so first. `
        : "";
  return {
    output: {
      ok: true,
      quote_id: q.id,
      valid_until: q.validClock,
      date: dateLabel(q.date),
      boarding: q.boarding,
      back_by: q.returnBy,
      components: q.components.map((c) => ({ item: c.label, price: qar(c.price), includes: c.includes })),
      total: qar(q.total),
      budget: q.budget ? qar(q.budget) : null,
      over_budget: q.overBudget,
      timing_changed: q.change,
      next: `${timing}Present it in one or two sentences: a private dhow (boarding about ${q.boarding}, ${dateLabel(q.date)}), what is included and the total, ${qar(q.total)}${q.overBudget ? `, which is above their ${qar(q.budget)} budget even after trimming it: ask whether they are happy at this total` : ""}. Ask whether you should book it. If they ask what a part includes, answer from its "includes" yourself (do not hand it to a colleague). Call book_special_occasion with quote_id ${q.id} only after they clearly say yes to this total (valid until ${q.validClock}). It is a surprise: you only ever message the guest.`,
    },
    label: `Quote ${q.id}: ${qar(q.total)} · ${q.occasion}`,
    detail: q.components.map((c) => `${c.label} ${qar(c.price)}`).join(" · "),
  };
}

/** Books a quote, only on the guest's own explicit yes after it (their latest words), while it is valid. */
export async function bookSpecialOccasion(ctx, args, engine) {
  if (practice(ctx)) return PRACTICE;
  if (!ctx.guestId) return NEEDS_GUEST;
  const quote = quoteById(args.quote_id);
  const problem = quoteProblem(quote, { conversationId: ctx.callId, guestId: ctx.guestId });
  if (problem === "unknown") return { output: { ok: false, message: "There is no such quote: call plan_special_occasion to price it, present the total and ask the guest to confirm." }, label: "Booking refused: no such quote", failed: true };
  if (problem === "elsewhere") return { output: { ok: false, message: "That quote was made for another conversation: call plan_special_occasion for this guest, present the total and ask them to confirm." }, label: "Booking refused: another conversation's quote", failed: true };
  if (problem === "replaced") {
    const newer = quoteById(quote.replacedBy);
    return { output: { ok: false, replaced: true, message: `Do not book it: quote ${quote.id} was replaced by a newer one (${quote.replacedBy}${newer ? `, ${qar(newer.total)}` : ""}). Only the latest quote can be booked, after the guest's clear yes to its total: read that total back and ask them to confirm it.` }, label: "Booking refused: a newer quote replaced it", detail: `${quote.id} → ${quote.replacedBy}`, failed: true };
  }
  if (problem === "booked") return { output: { ok: true, alreadyBooked: true, message: "It is already booked: tell them it is in hand." }, label: "Already booked", detail: quote.booked?.missionId ?? null };
  if (problem === "expired") return { output: { ok: false, expired: true, message: `The quote expired at ${quote.validClock} (quotes hold for ${QUOTE_MINUTES} minutes): call plan_special_occasion again, present the new total and ask the guest to confirm it.` }, label: "Booking refused: the quote expired", failed: true };
  const heard = ctx.heard ?? (() => (crm.getConversation(ctx.callId)?.transcript ?? []).filter((e) => e.role === "guest"));
  const reply = await guestReplyAfter(heard, quote.createdAt);
  if (!reply || !explicitYes(reply.text)) {
    return {
      output: { ok: false, needsConfirmation: true, message: `Do not book yet. Read the total back, ${qar(quote.total)} for ${quote.components.map((c) => c.label.toLowerCase()).join(", ")}, and ask them to confirm it with a clear yes (a question is not a yes: answer it first); then call book_special_occasion again.` },
      label: "Booking held: no explicit yes to the total yet",
      detail: reply?.text ? `Last reply: “${clip(reply.text, 100)}”` : "No reply since the quote",
    };
  }
  const acceptance = { text: clip(reply.text, 200), at: reply.at };
  // One booking at a time per conversation and guest (two tool calls at once must not both book).
  const locks = [`conversation:${ctx.callId}`, `guest:${ctx.guestId}`];
  if (locks.some((key) => bookingNow.has(key))) return { output: { ok: false, inProgress: true, message: "A booking for them is being made right now: do not book again; tell them it is in hand." }, label: "Booking already in progress", failed: true };
  for (const key of locks) bookingNow.add(key);
  try {
    return await bookAccepted(ctx, quote, reply, acceptance, engine);
  } finally {
    for (const key of locks) bookingNow.delete(key);
  }
}

const bookingNow = new Set();

/** The guest said yes to `quote`: book it, or change the booking that has not started, or refuse a second booking. */
async function bookAccepted(ctx, quote, reply, acceptance, engine) {
  // Already booked from this conversation (or by this guest just now): a booking that has not started takes the new
  // package instead; one that has started is changed by a colleague. Never a second booking and a second charge.
  const existing = bookedOccasion(engine.list(), { conversationId: ctx.callId, guestId: ctx.guestId });
  if (existing?.status === "waiting_handoff") {
    const before = existing.data.quote;
    const swapped = await engine.update(existing.id, (x) => {
      if (x.status !== "waiting_handoff") return false;
      x.data.quote = structuredClone({ ...quote, booked: { missionId: x.id, at: nowIso() } });
      x.data.acceptance = acceptance;
      x.data.replacedQuotes = [...(x.data.replacedQuotes ?? []), { id: before.id, total: before.total, at: nowIso() }];
      engine.step(x, "report", { status: "done", detail: `${acceptedText(quote, acceptance)} · replaces quote ${before.id} (${qar(before.total)})` });
    });
    if (swapped) {
      const old = quoteById(before.id);
      if (old) old.replacedBy = quote.id;
      quote.booked = { missionId: existing.id, at: nowIso() };
      replaceOthers(ctx.callId, quote.id);
      return {
        output: { ok: true, updated: true, handedOffTo: `${AGENTS.transport.name} (transport) and ${AGENTS.finance.name} (finance)`, next: `Booked: this package (${qar(quote.total)}) replaces the one they accepted before (${qar(before.total)}), which is not booked or charged. Tell them ${AGENTS.transport.name} arranges it with our partners and the itinerary follows ${sameChannelText(ctx.channel)}.` },
        label: `Booking changed: ${quote.occasion} · ${qar(quote.total)} (was ${qar(before.total)})`,
        detail: `Quote ${quote.id} accepted: “${clip(reply.text, 80)}” · replaces ${before.id}`,
        handoff: true,
        crm: true,
      };
    }
  }
  if (existing) {
    return {
      output: { ok: false, alreadyBooked: true, message: `Do not book it: their ${existing.data.quote.occasion} is already booked (${qar(existing.data.quote.total)}, ${dateLabel(existing.data.quote.date)} from ${existing.data.quote.boarding}) and ${existing.status === "completed" ? "arranged" : "being arranged"}. Nothing new is booked or charged. Tell them a colleague will contact them to change the existing booking, then call escalate_to_front_desk with what they want to change.` },
      label: "Booking refused: already booked (a colleague changes it)",
      detail: `${existing.id} · ${existing.statusText}`,
      failed: true,
    };
  }
  quote.booked = { at: nowIso() };
  const guest = crm.get(ctx.guestId);
  let w;
  try {
    w = await engine.start("frontier_occasion", { guest, conversationId: ctx.callId, channel: ctx.channel, quote, acceptance });
  } catch (error) {
    quote.booked = null;
    throw error;
  }
  quote.booked = { missionId: w.id, at: nowIso() };
  replaceOthers(ctx.callId, quote.id);
  return {
    output: { ok: true, handedOffTo: `${AGENTS.transport.name} (transport) and ${AGENTS.finance.name} (finance)`, next: `Booked. Tell them ${AGENTS.transport.name}, our transport agent, is arranging the dhow and the flowers with our partners now, ${AGENTS.finance.name} confirms the partner orders, and the itinerary follows ${sameChannelText(ctx.channel)}. It stays a surprise: we only ever message them.` },
    label: `Booked: ${quote.occasion} · ${qar(quote.total)}`,
    detail: `Quote ${quote.id} accepted: “${clip(reply.text, 80)}”`,
    handoff: true,
    crm: true,
  };
}
