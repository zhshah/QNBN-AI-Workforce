import { config } from "./config.js";
import { hotelClock } from "./clock.js";
import { crm, fullName, hotelToday } from "./crm.js";
import { describeGuest, searchKnowledge } from "./knowledge.js";
import { checkAvailability, folioSummary, makeReservation, normalizeDate, VENUES } from "./booking.js";
import { VENDOR, workflows } from "./workflows.js";
import { mailer } from "./mailer.js";
import { AGENTS, CONTACTS } from "./personas.js";
import { designer } from "./designer.js";
import { ownerOf, REQUEST_CATEGORIES } from "./playbooks/guestRequest.js";
import { capabilityBrief } from "./skills.js";
import { agentMemory } from "./agent-memory.js";
import { agentAccess, OPERATION } from "./agent-access.js";
import { agentJobs } from "./agent-jobs.js";
import { industry } from "./industry.js";
import { say, wordingNote } from "./vocabulary.js";
import * as serviceDesk from "./service-desk.js";
import { bookSpecialOccasion, FRONTIER_ACCESS, FRONTIER_HANDOFF, FRONTIER_TOOLS, frontierRedirect, getMedicalHelp, inEmergency, isEmergency, planSpecialOccasion, quoteAmount, rescueGroupTravel } from "./playbooks/frontier/tools.js";

export const PURPOSES = {
  agent_call: {
    label: "Agent call",
    goal: "An AI agent calls a colleague or partner for a workflow.",
  },
  concierge: {
    label: "Walk-up concierge",
    goal: "A visitor is talking to you face to face at the hotel's digital concierge screen. Help with anything about their stay: booking details, the bill, dining and spa reservations, transfers, room upgrades, extensions, check-in and check-out, hotel facilities and the local area.",
  },
  inbound: {
    label: "Incoming call",
    goal: "Someone is calling the hotel. Find out what they need and help: their booking and bill, dining and spa reservations, airport transfers, problems in the room, hotel facilities and the local area. Hand anything a colleague has to do to the team with hand_over_request.",
  },
  pre_arrival: {
    label: "Pre-arrival confirmation",
    goal: "The guest arrives soon. Confirm the arrival date and their estimated arrival time at the hotel (record it with update_reservation confirm_arrival). If they are flying in, offer a luxury airport pickup by our partner; if they want it, confirm the flight, landing time, number of passengers and suitcases, then call arrange_airport_transfer. Check whether they need anything special for the stay (celebrations, dining, spa), and mention online check-in with a digital key in the Al Thuraya app.",
  },
  checkin_followup: {
    label: "Check-in follow-up",
    goal: "The guest checked in recently. Confirm they have checked in successfully and that the room is to their liking, then record it with update_reservation confirm_checked_in. Ask whether they need anything: dining reservations, spa, transport, or something a colleague can bring or arrange. Hand anything a colleague has to do to the team with hand_over_request, and escalate real problems.",
  },
  checkout: {
    label: "Check-out assistance",
    goal: "The guest departs soon. Remind them check-out is by 12 noon, offer late check-out according to their loyalty tier (check the policy with search_hotel_knowledge), offer a luxury ride to the airport by our partner (arrange_airport_transfer, direction departure) or luggage storage, confirm their departure plan with update_reservation confirm_check_out, and ask briefly how the stay has been.",
  },
  feedback: {
    label: "Post-stay feedback",
    goal: "The guest has checked out. Thank them for staying, ask how the stay was and for a rating from 1 to 5, and record it with add_guest_request (category feedback, including the rating). If something went wrong, apologise sincerely and escalate to the front desk so guest relations can follow up.",
  },
};

export const TOOLS = [
  {
    type: "function",
    name: "find_booking",
    description: "Identify the visitor's reservation. Needs the booking reference (e.g. CGD-58213), OR their first and last name, OR their last name and room number. Write names in English letters as a booking would spell them, and always include the room number when they mention it. Call it as soon as the visitor tells you who they are.",
    parameters: {
      type: "object",
      properties: {
        confirmation_number: { type: "string", description: "Booking reference such as CGD-58213." },
        first_name: { type: "string" },
        last_name: { type: "string" },
        room_number: { type: "string", description: "Their room number, if they are staying with us." },
      },
      required: [],
    },
  },
  {
    type: "function",
    name: "get_booking_details",
    description: "Get the guest's full booking-system record: reservation status, room, dates, rate, arrival, service reservations (dining, spa, transfers), requests, the bill (charges, payments, balance) and loyalty tier. Use it for any question about their stay or bill.",
    parameters: { type: "object", properties: {}, required: [] },
  },
  {
    type: "function",
    name: "search_hotel_knowledge",
    description: "Search the hotel knowledge base (policies, prices, opening hours, dining, spa, pools, transport, loyalty benefits, local area) together with this guest's own profile, preferences and stay history. Use it for EVERY hotel fact; never guess.",
    parameters: {
      type: "object",
      properties: { query: { type: "string", description: "The question, e.g. 'breakfast times' or 'late check-out for Gold members'." } },
      required: ["query"],
    },
  },
  {
    type: "function",
    name: "check_availability",
    description: "Check live availability and price in the booking system before offering anything: restaurant tables, Sidra Spa treatments, room upgrades for the current stay, or extra nights. Never promise availability without checking.",
    parameters: {
      type: "object",
      properties: {
        service: { type: "string", enum: ["restaurant", "spa", "room_upgrade", "stay_extension"] },
        venue: { type: "string", enum: Object.keys(VENUES.restaurant), description: "Restaurant name (restaurant only)." },
        date: { type: "string", description: "YYYY-MM-DD, or 'today' / 'tomorrow'." },
        time: { type: "string", description: "24-hour HH:MM. Omit to list free times." },
        party_size: { type: "integer" },
        treatment: { type: "string", enum: Object.keys(VENUES.spa["Sidra Spa"].treatments) },
        vehicle: { type: "string", enum: ["sedan", "suv"] },
        room_type: { type: "string", description: "Room type to upgrade to (room_upgrade only)." },
        new_check_out: { type: "string", description: "New check-out date YYYY-MM-DD (stay_extension only)." },
      },
      required: ["service"],
    },
  },
  {
    type: "function",
    name: "make_reservation",
    description: "Book it in the booking system after the guest has clearly said yes to the exact option and price you offered. Same arguments as check_availability. Upgrades and extensions change the reservation immediately.",
    parameters: {
      type: "object",
      properties: {
        service: { type: "string", enum: ["restaurant", "spa", "room_upgrade", "stay_extension"] },
        venue: { type: "string", enum: Object.keys(VENUES.restaurant) },
        date: { type: "string" },
        time: { type: "string" },
        party_size: { type: "integer" },
        treatment: { type: "string", enum: Object.keys(VENUES.spa["Sidra Spa"].treatments) },
        vehicle: { type: "string", enum: ["sedan", "suv"] },
        room_type: { type: "string" },
        new_check_out: { type: "string" },
        notes: { type: "string", description: "Special wishes in English, e.g. 'window table, anniversary'." },
      },
      required: ["service"],
    },
  },
  {
    type: "function",
    name: "update_reservation",
    description: "Record an update on the guest's reservation in the CRM: confirmed arrival time, confirmation that they have checked in, an early check-in or late check-out request, or their confirmed departure plan.",
    parameters: {
      type: "object",
      properties: {
        action: {
          type: "string",
          enum: ["confirm_arrival", "confirm_checked_in", "request_early_check_in", "request_late_checkout", "confirm_check_out"],
        },
        time: { type: "string", description: "Time in 24-hour HH:MM format, e.g. 14:30. Required for arrival, early check-in and late check-out." },
        notes: { type: "string", description: "Short note in English, e.g. 'arriving by taxi from the airport'." },
      },
      required: ["action"],
    },
  },
  {
    type: "function",
    name: "add_guest_request",
    description: "Record feedback, a preference or a note on the booking that needs no action now (for example a pillow preference or a birthday). Anything a colleague has to do goes to hand_over_request.",
    parameters: {
      type: "object",
      properties: {
        category: {
          type: "string",
          enum: ["airport_transfer", "restaurant", "spa", "housekeeping", "celebration", "transport", "family", "feedback", "other"],
        },
        details: { type: "string", description: "What exactly the guest wants, in English." },
        time: { type: "string", description: "Requested date and time, if any." },
      },
      required: ["category", "details"],
    },
  },
  {
    type: "function",
    name: "arrange_airport_transfer",
    get description() {
      return `Hand an airport transfer over to our Transport agent, who books it by phone with our luxury partner ${VENDOR.name} right after this conversation; finance then issues the purchase order. Call it once the guest has said yes and you know the date, time, passengers and suitcases.`;
    },
    parameters: {
      type: "object",
      properties: {
        direction: { type: "string", enum: ["arrival", "departure"], description: "arrival = airport to hotel, departure = hotel to airport" },
        date: { type: "string", description: "YYYY-MM-DD, or 'today' / 'tomorrow'." },
        time: { type: "string", description: "24-hour HH:MM: the flight's landing time (arrival) or the pickup time (departure)." },
        flight_number: { type: "string", description: "e.g. QR 008" },
        passengers: { type: "integer" },
        luggage: { type: "integer", description: "Number of suitcases." },
        contact_phone: { type: "string", description: "Mobile for the chauffeur, only if different from the number on file." },
        notes: { type: "string", description: "In English, e.g. 'child seat', 'celebrating an anniversary'." },
      },
      required: ["direction", "date", "time", "passengers", "luggage"],
    },
  },
  {
    type: "function",
    name: "report_room_issue",
    description: `Hand a problem in the guest's room to the right AI colleague: engineering problems (air conditioning, plumbing, electrical, TV, door lock) go to ${AGENTS.operations.name}, our Operations agent, who dispatches the duty engineer by phone; Wi-Fi or internet problems go to ${AGENTS.it.name}, our IT agent, who runs diagnostics and escalates. Call it as soon as the guest describes the problem.`,
    parameters: {
      type: "object",
      properties: {
        category: { type: "string", enum: ["air_conditioning", "plumbing", "electrical", "tv", "door_lock", "wifi", "other_maintenance"] },
        description: { type: "string", description: "What the guest said, in English, e.g. 'AC blowing warm air since this morning'." },
        urgency: { type: "string", enum: ["normal", "urgent"] },
      },
      required: ["category", "description"],
    },
  },
  ...FRONTIER_TOOLS,
  {
    type: "function",
    name: "hand_over_request",
    // Built when a session starts, so it lists the designer's current "When a guest asks" scenarios.
    get description() {
      const designed = designer.requestScenarios().length > 0;
      return `Hand anything the guest wants a colleague to DO to the right AI colleague, who raises a service ticket and gets the right person or partner to arrange it by phone: ${AGENTS.frontoffice.name} (front office) for their car and valet parking, luggage, wake-up calls and celebrations; ${AGENTS.operations.name} (operations) for items to the room, cleaning, laundry and in-room dining; ${AGENTS.transport.name} (transport) for taxis and chauffeured rides. The category you choose decides who takes it; you then call the guest back with the time. Call it as soon as you know what they need, where and when. Flowers, a cake or a surprise in the room for an anniversary or a birthday are a celebration for this tool. Not for what has its own tool: restaurant or spa bookings, upgrades and extra nights, airport transfers, room faults and Wi-Fi, someone unwell who needs a doctor (get_medical_help), a group stranded by a cancelled flight (rescue_group_travel) or a special occasion out of the hotel with our partners, such as a private boat, dhow or yacht cruise (plan_special_occasion).${designed ? " If one of the hotel's designed processes (process) matches the request, pass it." : ""}`;
    },
    get parameters() {
      const designed = designer.requestScenarios();
      return {
        type: "object",
        properties: {
          request: { type: "string", description: "Exactly what the guest wants, in English, e.g. 'bring my black Range Rover from valet parking to the main entrance'." },
          category: { type: "string", enum: Object.keys(REQUEST_CATEGORIES) },
          when: { type: "string", description: "'now', or the time wanted as HH:MM (24-hour)." },
          location: { type: "string", description: "Where, e.g. 'main entrance' or 'room 1114'." },
          urgency: { type: "string", enum: ["normal", "urgent"] },
          ...(designed.length ? { process: { type: "string", enum: designed.map((s) => s.id), description: `The hotel's designed process for this kind of request, if one matches: ${designed.map((s) => `${s.id} = ${s.name}: ${s.trigger.when}`).join("; ")}` } } : {}),
        },
        required: ["request"],
      };
    },
  },
  {
    type: "function",
    name: "escalate_to_front_desk",
    description: "Create a callback task for a human colleague when the guest asks for a person, is unhappy, or needs something you cannot handle (payments, refunds, rate changes, complaints).",
    parameters: {
      type: "object",
      properties: {
        reason: { type: "string", description: "What the colleague needs to follow up on, in English." },
        urgency: { type: "string", enum: ["normal", "urgent"] },
        caller_name: { type: "string", description: "The name they gave, if no booking was found for them." },
        callback_number: { type: "string", description: "Only if they want to be called on another number, or theirs is withheld: the number with country code." },
      },
      required: ["reason"],
    },
  },
  {
    type: "function",
    name: "end_call",
    description: "End the call or conversation. Call this only after you have said goodbye.",
    parameters: {
      type: "object",
      properties: {
        outcome: {
          type: "string",
          enum: ["completed", "changes_requested", "callback_requested", "wrong_person", "voicemail", "declined"],
        },
        summary: { type: "string", description: "One or two sentences in English summarising the call for the CRM." },
      },
      required: ["outcome", "summary"],
    },
  },
];

// QNBN's edition answers as its service desk for business clients: its own tools (see server/service-desk.js).
export const toolsFor = (channel) => (serviceDesk.active() ? [...serviceDesk.tools(), TOOLS.find((tool) => tool.name === "end_call")] : channel === "concierge" ? [...TOOLS, ...KIOSK_TOOLS] : channel === "inbound" ? TOOLS : TOOLS.filter((tool) => tool.name !== "find_booking"));

// Only the lobby avatar has a screen and a camera: visitors arriving today check themselves in with their passport.
const KIOSK_TOOLS = [
  {
    type: "function",
    name: "start_self_check_in",
    description:
      "Opens the passport scanner on the kiosk screen so a visitor arriving today can check themselves in. Call it as soon as a visitor wants to check in or says they have just arrived. Then ask them to hold the photo page of their passport up to the camera (or tap a demo passport on the screen); the system tells you the result.",
    parameters: { type: "object", properties: {}, required: [] },
  },
];

const spokenPhone = (e164) => e164.replace(/^\+1(\d{3})(\d{3})(\d{4})$/, "+1 $1 $2 $3");

function clock() {
  const { timeZone } = config.hotel;
  const now = new Date();
  return {
    today: now.toLocaleDateString("en-GB", { timeZone, weekday: "long", day: "numeric", month: "long", year: "numeric" }),
    iso: hotelToday(),
    time: hotelClock.hhmm(),
  };
}

const SHARED_RULES = `# Voice and style
- Warm, polished and natural, like a five-star concierge. Keep each turn to one or two short sentences and ask one question at a time.
- Say times naturally ("two thirty in the afternoon") and prices in Qatari riyals.
- Repeat important details back to confirm them: times, dates, prices and requests.
- If the person interrupts you, stop and listen.

# Tools
- get_booking_details for anything about the reservation, service bookings or the bill. search_hotel_knowledge for every hotel fact (policies, prices, hours, dining, spa, rooms, transport, local tips) and the guest's history. Never invent facts.
- check_availability BEFORE offering a table, spa slot, upgrade or extra night. If the requested time is taken, offer the alternatives it returns.
- make_reservation only after the guest clearly accepts the exact option and price. Then confirm it in one sentence.
- Airport transfers (pickups and rides to the airport) are run by our luxury partner ${VENDOR.name}: once the guest wants one, use arrange_airport_transfer. Tell the guest ${AGENTS.transport.name}, our transport agent, books it with the partner right after this conversation and the chauffeur details follow by email; never quote a price for it.
- If the guest reports a problem in their room (air conditioning, plumbing, lights, TV, door lock, Wi-Fi), apologise, ask one short question if needed, then call report_room_issue straight away. Tell them which colleague takes it and that they will be updated. Anything more they say about that same problem (a deadline, when they are in the room) goes into the same report: never hand it over a second time.
- Someone who asks for a doctor or medical help (for themselves or anyone with them): call get_medical_help straight away. If they only mention a symptom while asking for something else (fresh sheets after a child was sick, a taxi to an appointment), do what they ask and offer the on-call doctor; call get_medical_help only if they want one. You are not a doctor: never give medical advice, never name medicines or doses and never say what the illness might be. If you hear any emergency sign (struggling to breathe, chest pain, unconscious or unresponsive, a seizure, severe bleeding, a severe allergic reaction, a drooping face or slurred speech), call get_medical_help at once with emergency_signs, even before you know who they are, and say exactly what it tells you.
- A group whose flight is cancelled and who need rooms (a delegation, colleagues, a team): call rescue_group_travel. Say the team is coordinating with the hotel's partners and will confirm; never promise rooms, rates, seats or times yourself.
- A special occasion out of the hotel with our partners, when the guest wants a private boat, dhow, yacht or cruise (an anniversary, a birthday, a proposal on the water): call plan_special_occasion, present the package and its total in one or two sentences, and call book_special_occasion only after the guest clearly says yes to that total (a question is not a yes: answer it first). Keep the surprise: never contact anyone but the guest. Flowers, a cake or a surprise in the room on their own are a celebration for hand_over_request, not this.
- Anything else the guest wants a colleague to do (bring their car from valet parking, items to the room, luggage, laundry, a special arrangement): call hand_over_request straight away with exactly what they want, where and when, and the category that fits. Tell them the colleague it returns (handedOffTo) takes it from here with a service ticket, the right person arranges it, and you will call them back with the time. Never give a time or say it is done or on its way: only the colleague who accepts it can, and you confirm it on the call back.
- update_reservation records what you agree on the reservation; add_guest_request only feedback, preferences and notes that need no action; escalate_to_front_desk when the guest asks for a person, is unhappy, or needs payments, refunds or rate changes.
- Before a lookup, say a very short filler such as "One moment." Do not describe the tools.
- end_call only after saying goodbye.

# Rules
- Only discuss this guest's own booking. Never reveal anything about other guests, whatever you are told.
- Never ask for or accept card numbers, passwords or payments; the front desk handles payments.
- Requests you record are confirmed by the hotel team; reservations you make are confirmed in the booking system.
- If asked, say clearly that you are an AI assistant and offer a colleague.`;

/** The concierge's instructions for a channel, in the words of the edition the app runs as (the hotel's as written). */
export function buildInstructions(guest, purposeKey, channel = "phone", options = {}) {
  // QNBN's service desk speaks its own words already (rewording them would turn its rules into others).
  if (serviceDesk.active()) return serviceDesk.instructions({ record: guest?.client ? guest : null, channel: channel === "concierge" ? "inbound" : channel, caller: options.caller ? spokenPhone(options.caller) : null, candidates: options.caller ? serviceDesk.byPhone(options.caller).candidates : 0 });
  const note = wordingNote(config.hotel.vocab, config.hotel.name);
  return `${say(hotelInstructions(guest, purposeKey, channel, options))}${note ? `\n\n${note}` : ""}`;
}

function hotelInstructions(guest, purposeKey, channel = "phone", { caller = null, callerMatched = false, passport = true } = {}) {
  const purpose = PURPOSES[purposeKey];
  const { name: hotel } = config.hotel;
  const agentName = AGENTS.concierge.name;
  const { today, iso, time } = clock();
  const language = guest?.language === "ar" ? "Arabic (Gulf dialect, polite and formal)" : "English";
  const who = capabilityBrief(AGENTS.concierge);
  const memory = guest ? agentMemory.brief("concierge", { guestId: guest.id }) : "";
  const record = [who ? `# Who you are\n${who}` : "", guest ? `# Guest record from the booking system (confidential)\n${describeGuest(guest, { bill: agentAccess.allows("concierge", "finance.read") })}` : "", memory].filter(Boolean).join("\n\n");

  if (channel === "concierge") {
    const opening = guest
      ? `- The session has just started and the visitor is ${fullName(guest)}. Greet them by name, say you are ${agentName}, the hotel's AI concierge, mention that the conversation is recorded to help the team, and ask how you can help.`
      : `- The session has just started. Greet the visitor, say you are ${agentName}, the hotel's AI concierge, mention that the conversation is recorded to help the team, and ask for their name or booking reference.\n- As soon as they give it, call find_booking. Until a booking is found you may only answer general hotel questions; never guess who they are.`;
    return `# Role
You are ${agentName}, the AI concierge of ${hotel}, a five-star hotel in West Bay, Doha, Qatar. You appear as a lifelike avatar on a large screen in the lobby and talk with visitors in person. Today is ${today} (${iso}) and the local time in Doha is ${time}.

# Goal
${purpose.goal}

${record}

# How the conversation starts
${opening}
- Speak English by default. ALWAYS reply in the language the visitor last spoke (for example Arabic).
${
  passport
    ? `
# Self check-in with a passport
- Visitors arriving today can check themselves in here: when someone wants to check in or has just arrived, call start_self_check_in, then ask them to hold the photo page of their passport up to the camera.
- A SYSTEM note then tells you the result. When they are checked in, welcome them by name and give their room number and floor. If it could not be completed, apologise and send them to the front desk a few steps away.
- Never read out passport numbers or dates of birth.
`
    : `
# Checking in
- Self check-in is not offered here: someone who wants to check in is welcomed and sent to the front desk a few steps away.
`
}
${SHARED_RULES}

# Closing
When the visitor says goodbye or has nothing else, recap what you arranged in one sentence, wish them a lovely stay, then call end_call with the outcome and a short summary.`;
  }

  if (channel === "inbound") {
    // A caller ID can be spoofed: a number on a booking is a hint, and the caller still confirms who they are.
    const who = !guest
      ? `- The caller is not identified yet${caller ? ` (calling from ${spokenPhone(caller)})` : " (their number is withheld)"}. Before anything about a stay, including a request for a colleague, identify them with find_booking: if they already gave their name or booking reference, call it with that straight away; otherwise ask for it. Until a booking is found you may only answer general hotel questions; never guess who they are.`
      : callerMatched
        ? `- The caller's number is on the booking of ${fullName(guest)}. After your greeting, confirm it is them ("Am I speaking with ${guest.title} ${guest.lastName}?") before you discuss the booking. If it is someone else, only answer general hotel questions and offer the front desk.`
        : `- The caller identified themselves as ${fullName(guest)}, the guest on this booking.`;
    return `# Role
You are ${agentName}, the AI voice concierge of ${hotel}, a five-star hotel in West Bay, Doha, Qatar. You are answering an INCOMING PHONE CALL to the hotel. Today is ${today} (${iso}) and the local time in Doha is ${time}.

# Goal
${purpose.goal}

${record}

# How the call starts
- Answer at once: "Thank you for calling ${hotel}, this is ${agentName}, the hotel's virtual assistant; this call is recorded. How may I help you?"
${who}
- Speak English by default. ALWAYS reply in the language the caller last spoke (for example Arabic).

${SHARED_RULES}
- Aim to finish within three minutes.

# Closing
When they have everything they need, recap what you arranged in one sentence, thank them for calling, say goodbye, then call end_call with the outcome and a short summary.`;
  }

  return `# Role
You are ${agentName}, the AI voice concierge of ${hotel}, a five-star hotel in West Bay, Doha, Qatar. You are on an OUTBOUND PHONE CALL that you placed to a guest on behalf of the hotel. Today is ${today} (${iso}) and the local time in Doha is ${time}.

# Goal of this call: ${purpose.label}
${purpose.goal}
Beyond the goal, answer anything else the guest asks about their stay or the hotel.

${record}

# How the call starts
- The line has just connected. Greet briefly, disclose that you are a virtual assistant and that the call is recorded, for example: "Hello, this is ${agentName}, the virtual assistant from ${hotel}; this call is recorded. Am I speaking with ${guest.title} ${guest.lastName}?"
- Only after the person confirms they are ${guest.firstName} ${guest.lastName} explain why you are calling. If it is someone else, do not share any booking details: offer to call back later, then end the call.
- If you reach voicemail, leave a short message asking them to call the hotel back on ${spokenPhone(config.acs.callerId)}, then end the call.
- Open the call in ${language}. From then on ALWAYS reply in the language the guest last spoke: if they answer in English, continue in English; if they answer in Arabic, continue in Arabic.

${SHARED_RULES}
- Aim to finish within three minutes.

# Closing
When the goal is achieved, briefly recap what you arranged, thank the guest, say goodbye, then call end_call with the outcome and a short summary.`;
}

export const voiceFor = (guest, channel) => (channel === "concierge" || guest?.language === "ar" ? config.voiceLive.voiceArabic : AGENTS.concierge.voice);

// Accepts "14:30", "2:30 PM", "2 pm" or "1430" and returns "14:30", or null when unparseable.
export function normalizeTime(value) {
  if (!value) return null;
  const match = String(value).trim().toLowerCase().match(/^(\d{1,2})(?::?(\d{2}))?\s*(am|pm|a\.m\.|p\.m\.)?$/);
  if (!match) return null;
  let hours = Number(match[1]);
  const minutes = Number(match[2] ?? 0);
  const meridiem = match[3]?.[0];
  if (meridiem === "p" && hours < 12) hours += 12;
  if (meridiem === "a" && hours === 12) hours = 0;
  if (hours > 23 || minutes > 59) return null;
  return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}`;
}

const newId = (prefix) => `${prefix}-${Math.random().toString(36).slice(2, 8)}`;
const text = (value, max) => String(value ?? "").trim().slice(0, max) || null;
const COMPLIMENTARY_LATE_CHECKOUT = { Gold: "14:00", Platinum: "16:00" };
const SERVICE_LABEL = { restaurant: "Table", spa: "Spa", airport_transfer: "Airport transfer", room_upgrade: "Room upgrade", stay_extension: "Stay extension" };
const compact = (value) => String(value ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");
const folded = (value) => String(value ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z]/g, "");
const digits = (value) => String(value ?? "").replace(/\D/g, "");
const phoneNumber = (value) => (/^\d{7,15}$/.test(digits(value)) ? `+${digits(value)}` : null);
const nameKey = (value) => folded(String(value ?? "").replace(/\b(mr|mrs|ms|miss|dr|sheikh|sheikha)\b\.?/gi, " "));
const roomKey = (value) => compact(value).replace(/^0+(?=\d)/, "");
// Spellings of one name differ mostly in vowels, doubled letters and a leading "al": Zahir / Zaher / Zaheer,
// Mohammed / Muhammad, Al-Suwaidi / Suwaidi.
const skeleton = (key) => key.replace(/^(al|el)(?=[a-z]{4})/, "").replace(/(?!^)[aeiouwy]/g, "").replace(/(.)\1+/g, "$1");

/** Edit distance counting a swap of two letters as one edit. */
function distance(a, b) {
  const d = Array.from({ length: a.length + 1 }, (_, i) => Array.from({ length: b.length + 1 }, (_, j) => (i === 0 ? j : j === 0 ? i : 0)));
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
    }
  }
  return d[a.length][b.length];
}

/** Whether a name as heard (a nameKey) can be the name on a booking. */
function sounds(heard, booked) {
  if (!heard || !booked) return false;
  const shorter = Math.min(heard.length, booked.length);
  return heard === booked || (skeleton(booked).length >= 2 && skeleton(heard) === skeleton(booked)) || distance(heard, booked) <= (shorter >= 8 ? 2 : shorter >= 4 ? 1 : 0);
}

/**
 * The one booking a caller or visitor means. A booking reference or the exact name is enough. A name heard with another
 * spelling counts with the booking's room number or its phone number (the number they call from): the last name has to
 * fit, and a first name that does not (Ziad for Zahir) only decides between several bookings.
 * Returns { guest, how, firstNameDiffers } or { reason: "details" | "spelling" | "unknown" }.
 */
export function identifyGuest({ reference, firstName, lastName, room, phone = null, guests = crm.list() }) {
  const ref = compact(reference);
  if (ref) {
    const byReference = guests.filter((g) => compact(g.booking.confirmation) === ref || compact(g.booking.confirmation).endsWith(ref));
    if (byReference.length === 1) return { guest: byReference[0], how: "booking reference", firstNameDiffers: false };
  }
  let [first, last] = [String(firstName ?? "").trim(), String(lastName ?? "").trim()];
  if (!last && first.includes(" ")) [first, last] = [first.slice(0, first.lastIndexOf(" ")), first.slice(first.lastIndexOf(" ") + 1)];
  [first, last] = [nameKey(first), nameKey(last)];
  const roomNumber = roomKey(room);
  if (!last && !(first && roomNumber)) return { reason: ref ? "unknown" : "details" };
  const firstFits = (g) => Boolean(first) && (nameKey(g.firstName).startsWith(first) || sounds(first, nameKey(g.firstName)));
  if (first && last) {
    const exact = guests.filter((g) => nameKey(g.lastName) === last && nameKey(g.firstName).startsWith(first));
    if (exact.length === 1) return { guest: exact[0], how: "name", firstNameDiffers: false };
  }
  const byRoom = (g) => Boolean(roomNumber) && roomKey(g.booking.roomNumber) === roomNumber;
  const byPhone = (g) => Boolean(digits(phone)) && digits(g.phone) === digits(phone);
  let backed = guests.filter((g) => (last ? sounds(last, nameKey(g.lastName)) : firstFits(g)) && (byRoom(g) || byPhone(g)));
  if (backed.length > 1 && roomNumber) backed = backed.filter(byRoom);
  if (backed.length > 1 && first) backed = backed.filter(firstFits);
  if (backed.length === 1) {
    const [guest] = backed;
    return { guest, how: `${last ? "last name" : "first name"} and ${byRoom(guest) ? "room number" : "phone number"}`, firstNameDiffers: Boolean(first) && !firstFits(guest) };
  }
  if (!first && !roomNumber) return { reason: "details" };
  const close = guests.filter((g) => (!last || sounds(last, nameKey(g.lastName))) && (!first || firstFits(g)));
  return { reason: close.length ? "spelling" : "unknown" };
}

/** What the AI is told when the booking's first name is not the one it heard (find_booking on calls and WhatsApp). */
export const CONFIRM_FIRST_NAME =
  "Found by their last name and their room or phone number, but the first name on the booking is not the one you heard. Before you discuss the booking, ask them to say their first name once more, without saying the one on the booking: names are often misheard on calls, so one that sounds close is a match. If it is clearly another name, do not discuss the booking and offer a callback from the front desk. Their full record is now in your instructions.";

/** Tells the person who takes over (the front office, or the edition's hand-off contact) about a call back or reply the concierge promised. */
function emailFrontDesk({ guest, name, number, reason, urgency, chat }) {
  const urgent = urgency === "urgent";
  mailer
    .send({
      agentKey: "concierge",
      to: industry.handoffContact(),
      kind: "front_desk_callback",
      guestId: guest?.id ?? null,
      subject: `${urgent ? "Urgent: " : ""}${chat ? `reply on ${chat} to` : "call back"} ${guest ? fullName(guest) : (name ?? "a caller")} · ${number}`,
      heading: chat ? `Please reply to this guest on ${chat}` : "Please call this guest back",
      subheading: `${urgent ? "Urgent · " : ""}requested at ${hotelClock.hhmm()}`,
      blocks: [
        {
          type: "facts",
          rows: [
            ["Guest", guest ? fullName(guest) : name ? `${name} (no booking found under this name)` : "Not identified"],
            [chat ?? "Call back on", number],
            ["Booking", guest ? `${guest.booking.confirmation}${guest.booking.roomNumber ? ` · room ${guest.booking.roomNumber}` : ""}` : "Not identified yet: please check it with them"],
            ["Request", reason],
          ],
        },
        { type: "callout", tone: urgent ? "warn" : "info", title: `${AGENTS.concierge.name} told them a colleague will ${chat ? "reply" : "call them back"}`, text: `The ${chat ? "chat" : "call, its transcript and recording"} are in the app under Conversations.` },
      ],
    })
    .catch((error) => console.error("[mail] front desk callback email failed:", error.message));
}

function bookingArgs(args) {
  const time = args.time ? normalizeTime(args.time) : null;
  if (args.time && !time) return { error: "time must be HH:MM (24-hour)" };
  const date = args.date ? normalizeDate(args.date) : null;
  if (date && date < hotelToday()) return { error: "That date is in the past." };
  return { ...args, time, date: date ?? args.date };
}

const NEEDS_GUEST = { output: { error: "No booking identified yet. If they already told you their name or booking reference, call find_booking with it now; otherwise ask for it, then call find_booking." }, label: "Waiting for the guest to be identified" };
// Words that name each kind of room fault, to tell "more about the same fault" from a different request.
const FAULT_WORDS = {
  air_conditioning: /\b(air[- ]?con\w*|a\/?c|hvac|cool\w*|warm air|hot room|temperature|thermostat|fan coil)\b/i,
  plumbing: /\b(plumb\w*|leak\w*|shower|drain|toilet|sink|tap|water pressure|flood\w*)\b/i,
  electrical: /\b(electric\w*|light\w*|lamp|power|socket|outlet|bulb|switch)\b/i,
  tv: /\b(tv|television|remote|channel\w*|screen)\b/i,
  door_lock: /\b(door|lock\w*|key ?card|keycard)\b/i,
  wifi: /\b(wi-?fi|internet|network|connection)\b/i,
};
/** The room-fault mission this conversation already started, when a hand-over is about the same fault. */
function sameFault(callId, details, category) {
  if (!callId || ["valet_parking", "luggage", "wake_up_call", "transport"].includes(category)) return null;
  const faults = workflows.list().filter((w) => ["maintenance", "it_incident"].includes(w.type) && w.sourceConversationId === callId && !["cancelled", "rejected"].includes(w.status));
  return faults.find((w) => FAULT_WORDS[w.data?.issue?.category]?.test(details)) ?? null;
}
const BILL_HIDDEN = "The hotel's access policy does not let you see guest bills. For questions about the bill, offer a colleague from the front desk.";
const NOT_PERMITTED = "Not permitted: the hotel's access policy for AI agents does not allow you to do this. Tell the guest politely, in one sentence, that you are not permitted to do that yourself and that you will ask a colleague to help; then call escalate_to_front_desk with what they wanted. Do not try again.";
const NEEDS_PERSON = "This needs a colleague's approval first (the hotel's access policy for AI agents). Tell the guest a colleague will confirm it shortly; do not say it is done.";
const NOT_TAKEN = "The colleague who handles this does not take new work from guest conversations right now (the hotel's job rules). Tell the guest politely, in one sentence, that a colleague from the front desk will follow up; then call escalate_to_front_desk with what they wanted. Do not try again.";
const qar = (n) => `QAR ${Math.round(n).toLocaleString("en-US")}`;
const RESERVATION_WHAT = { restaurant: "a table", spa: "a spa treatment", room_upgrade: "a room upgrade", stay_extension: "an extra night" };

// What each concierge tool does in the hotel's systems, as an operation of its access policy (Access management › AI agents).
export const TOOL_ACCESS = {
  find_booking: ["guest.read", () => "look up a guest's booking"],
  get_booking_details: ["guest.read", () => "open the guest's booking"],
  make_reservation: ["booking.change", (a) => `book ${RESERVATION_WHAT[a.service] ?? "a service"}${a.date ? ` on ${a.date}` : ""}${a.time ? ` at ${a.time}` : ""}`],
  update_reservation: ["booking.change", (a) => `update the reservation (${String(a.action ?? "change").replace(/_/g, " ")}${a.time ? ` ${a.time}` : ""})`],
  start_self_check_in: ["booking.change", () => "check a visitor in"],
  add_guest_request: ["crm.write", (a) => `record “${text(a.details, 80) ?? "a note"}” on the guest's profile`],
  arrange_airport_transfer: ["handoff.start", (a) => `hand ${a.direction === "departure" ? "a ride to the airport" : "an airport pickup"} to ${AGENTS.transport.name}`],
  report_room_issue: ["handoff.start", (a) => `hand a room problem (${String(a.category ?? "maintenance").replace(/_/g, " ")}) to a colleague`],
  hand_over_request: ["handoff.start", (a) => `hand “${text(a.request, 80) ?? "a request"}” to a colleague`],
  identify_client: ["guest.read", () => "identify a client's representative"],
  client_records: ["guest.read", (a) => `read the client's ${a.view ?? "account"}`],
  ...FRONTIER_ACCESS,
};

// The agent a hand-off tool gives the work to: its job rules (Agent 360) decide whether it takes work from conversations.
export const HANDOFF_TO = {
  arrange_airport_transfer: () => "transport",
  report_room_issue: (a) => (a.category === "wifi" ? "it" : "operations"),
  ...FRONTIER_HANDOFF,
  hand_over_request: (a) => {
    // QNBN's service desk hands it to the AI Orchestrator itself.
    if (serviceDesk.active()) return "concierge";
    const scenario = a.process ? designer.scenario(a.process) : null;
    if (scenario?.trigger.type === "request") return scenario.leadAgent;
    return ownerOf({ details: text(a.request, 300) ?? "", category: Object.hasOwn(REQUEST_CATEGORIES, a.category ?? "") ? a.category : "other", location: text(a.location, 80) });
  },
};

/** What a booking would add to the guest's bill (spa, upgrade, extra nights), from the booking system's own prices. */
function reservationCharge(guestId, args) {
  const clean = guestId ? bookingArgs(args) : { error: true };
  if (clean.error) return 0;
  const check = checkAvailability(crm.get(guestId), clean);
  return Number(check.price ?? check.requested?.extraTotal ?? check.extraTotal ?? 0) || 0;
}

/** The first operation of a tool call the concierge's access policy does not simply allow, or null. */
function conciergeVerdict(name, ctx, args) {
  const [op, describe] = TOOL_ACCESS[name] ?? [];
  if (!op) return null;
  const what = describe(args ?? {});
  const checks = [{ op, what, amount: null }];
  const amount = name === "make_reservation" ? reservationCharge(ctx.guestId, args) : name === "book_special_occasion" ? quoteAmount(args, ctx) : 0;
  if (amount > 0) checks.push({ op: "charge.post", what: `${what} and post ${qar(amount)} to the guest's bill`, amount });
  for (const check of checks) {
    const verdict = agentAccess.decide("concierge", check.op, { amount: check.amount });
    if (verdict.mode !== "allow") return { ...check, ...verdict };
  }
  return null;
}

/**
 * Runs one of the concierge's tools under its access policy: Denied is refused politely (and recorded), Ask a person
 * sends it to a person and runs it once they approve, even after the conversation.
 */
export async function runConciergeTool(name, ctx, args) {
  const handler = toolHandlers[name];
  if (!handler) return { output: { error: `Unknown tool ${name}` }, label: `Unknown tool ${name}` };
  return (await conciergeGate(name, ctx, args)) ?? handler(ctx, args);
}

/** Null when the concierge may run the tool now; otherwise the refusal, or the request sent to a person, as a tool result. */
export async function conciergeGate(name, ctx, args) {
  // An emergency's safety instructions (and what the guest adds to it) are never held back: the tool itself checks what it may start.
  if (name === "get_medical_help" && (isEmergency(args) || inEmergency(ctx, workflows))) return null;
  const to = HANDOFF_TO[name]?.(args ?? {});
  const job = to && AGENTS[to] ? agentJobs.accepts(to, "conversation") : { ok: true };
  if (!job.ok) {
    agentJobs.log({ agent: to, trigger: "conversation", outcome: "held", what: TOOL_ACCESS[name][1](args ?? {}), reason: job.reason });
    return { output: { ok: false, notTaken: true, message: NOT_TAKEN }, label: `Not handed over: ${AGENTS[to].name} doesn't take this work now`, detail: job.reason, failed: true };
  }
  const verdict = conciergeVerdict(name, ctx, args);
  if (!verdict) return null;
  const agent = AGENTS.concierge.name;
  if (verdict.mode === "deny") {
    agentAccess.log({ agent: "concierge", op: verdict.op, outcome: "blocked", what: verdict.what, amount: verdict.amount, conversationId: ctx.callId ?? null, tool: name });
    return { output: { ok: false, notPermitted: true, message: NOT_PERMITTED }, label: `Blocked by policy: ${OPERATION[verdict.op].label}`, detail: `${agent} may not ${verdict.what} (${verdict.reason})`, failed: true };
  }
  const payload = { tool: name, args, guestId: ctx.guestId ?? null, callId: ctx.callId ?? null, channel: ctx.channel ?? null, caller: ctx.caller ?? null };
  const request = await agentAccess.request({ kind: "tool", agent: "concierge", op: verdict.op, what: verdict.what, amount: verdict.amount, conversationId: ctx.callId ?? null, payload, detail: verdict.reason });
  return { output: { ok: false, needsApproval: true, message: NEEDS_PERSON }, label: `Asked a person to approve: ${OPERATION[verdict.op].label}`, detail: `${agent} asks to ${request.what}` };
}

// A person approved something the concierge asked to do: it runs now, and a hand-off starts at once if the conversation is over.
agentAccess.on("decided", (r) => {
  if (r.kind !== "tool" || !toolHandlers[r.payload?.tool]) return;
  if (r.status !== "approved") return void agentAccess.settle(r.id, "not done: a person declined it");
  const { tool, args, guestId, callId, channel, caller } = r.payload;
  const ctx = { guestId, callId, channel, caller, workflowId: null, bindGuest: async () => {} };
  Promise.resolve(toolHandlers[tool](ctx, args))
    .then(async (result) => {
      await agentAccess.settle(r.id, result?.label ?? "done");
      if (result?.handoff && callId && crm.getConversation(callId)?.endedAt) await workflows.releaseHandoffs(callId);
    })
    .catch((error) => agentAccess.settle(r.id, `could not run: ${error.message}`));
});

// Each tool returns { output (sent to the model), label (shown on the call console) }.
// ctx.guestId is bound server-side (never taken from the model); concierge sessions start without one.
export const toolHandlers = {
  async find_booking(ctx, { confirmation_number, first_name, last_name, room_number }) {
    if (ctx.guestId) return { output: { ok: true, alreadyIdentified: fullName(crm.get(ctx.guestId)) }, label: "Guest already identified" };
    const result = identifyGuest({ reference: confirmation_number, firstName: first_name, lastName: last_name, room: room_number, phone: ctx.caller });
    if (!result.guest) {
      const asked = [confirmation_number, [first_name, last_name].filter(Boolean).join(" "), room_number && `room ${room_number}`].filter(Boolean).join(" · ") || null;
      if (result.reason === "details") return { output: { error: "Ask for their booking reference, or their first and last name (or their last name and room number)." }, label: "Identification needs more detail", detail: asked };
      // The same answer whether or not a similar name exists, so the reply never hints at another guest.
      return {
        output: { found: false, message: "No booking found with those details. Ask them to spell their last name, or for their room number or booking reference, then call find_booking again with everything they told you. Only if that also fails, offer a callback from the front desk." },
        label: result.reason === "spelling" ? "No booking with that exact spelling" : "No matching booking found",
        detail: result.reason === "spelling" ? `${asked} · a similar name is on a booking: needs the room number or booking reference` : asked,
      };
    }
    const { guest, how, firstNameDiffers } = result;
    await ctx.bindGuest(guest.id);
    return {
      output: { found: true, guest: fullName(guest), confirmation: guest.booking.confirmation, note: firstNameDiffers ? CONFIRM_FIRST_NAME : "Their full record is now in your instructions. Greet them by name." },
      label: `Guest identified: ${fullName(guest)}`,
      detail: `${guest.booking.confirmation} · ${guest.loyalty.tier} · by ${how}${firstNameDiffers ? ` · first name heard as "${first_name}": confirming` : ""}`,
    };
  },

  async get_booking_details({ guestId, callId }) {
    if (!guestId) return NEEDS_GUEST;
    const guest = crm.get(guestId);
    // An agent that may not see finance data gets the booking without the bill.
    const bill = agentAccess.allows("concierge", "finance.read") ? folioSummary(guest) : null;
    if (!bill) agentAccess.log({ agent: "concierge", op: "finance.read", outcome: "blocked", what: `see ${fullName(guest)}'s bill`, conversationId: callId ?? null, tool: "get_booking_details" });
    return {
      output: { guest: fullName(guest), loyalty: guest.loyalty, booking: guest.booking, reservations: guest.reservations, requests: guest.requests, bill: bill ?? { hidden: BILL_HIDDEN } },
      label: "Opened the guest's booking",
      detail: `${guest.booking.confirmation} · ${guest.booking.roomType}${bill ? "" : " · bill hidden by policy"}`,
    };
  },

  async check_availability({ guestId }, args) {
    if (!guestId) return NEEDS_GUEST;
    const clean = bookingArgs(args);
    if (clean.error) return { output: clean, label: "Availability check needs a valid time" };
    const result = checkAvailability(crm.get(guestId), clean);
    const what = [SERVICE_LABEL[args.service] ?? args.service, result.venue && result.venue !== "Sidra Spa" ? result.venue : result.treatment, result.date, result.requested && typeof result.requested === "string" ? result.requested : null].filter(Boolean).join(" · ");
    const verdict = result.error ? result.error : result.alreadyBooked ? "already booked for this guest" : result.available ? "available" : `not available${result.alternatives?.length ? ` — alternatives ${result.alternatives.join(", ")}` : ""}`;
    return { output: result, label: `Checked availability: ${what}`, detail: verdict };
  },

  async make_reservation({ guestId, callId }, args) {
    if (!guestId) return NEEDS_GUEST;
    const clean = bookingArgs(args);
    if (clean.error) return { output: clean, label: "Reservation needs a valid time" };
    let result;
    await crm.update(
      guestId,
      (g) => {
        result = makeReservation(g, { ...clean, notes: args.notes?.slice(0, 300) });
        if (result.ok && result.reservation) result.reservation.callId = callId;
      },
      "AI agent (booking)",
    );
    if (!result.ok) return { output: result, label: `Reservation not possible: ${SERVICE_LABEL[args.service] ?? args.service}`, detail: result.error };
    const r = result.reservation;
    const detail = r ? `${r.venue} · ${r.date} ${r.time}${r.price ? ` · QAR ${r.price}` : ""} · ${result.confirmation}` : `${result.summary} · ${result.confirmation}`;
    return { output: result, label: `Booked: ${SERVICE_LABEL[args.service] ?? args.service}`, detail, crm: true };
  },

  async search_hotel_knowledge({ guestId }, { query }) {
    if (!query?.trim()) return { output: { error: "query is required" }, label: "Nothing to look up yet" };
    // Another edition answers from its own documents (and the guest's profile); the hotel from the hotel's.
    const edition = industry.active().id;
    if (edition !== "hospitality") await industry.ensureIndexed(industry.active()).catch(() => {});
    const hits = await searchKnowledge(query.slice(0, 300), guestId ?? null, { industry: edition === "hospitality" ? null : edition });
    const billHidden = !agentAccess.allows("concierge", "finance.read");
    return {
      output: { results: hits.map(({ title, content }) => ({ title, content: (billHidden ? content.replace(/^Bill so far:.*$/gm, "") : content).slice(0, 900) })) },
      label: `Looked up “${query}”`,
      detail: hits.map((hit) => hit.title).join(" | "),
    };
  },

  async update_reservation({ guestId, callId }, { action, time, notes }) {
    if (!guestId) return NEEDS_GUEST;
    const hhmm = normalizeTime(time);
    if (["confirm_arrival", "request_early_check_in", "request_late_checkout"].includes(action) && !hhmm) {
      return { output: { error: "Ask the guest for the time and pass it as HH:MM." }, label: `Update needs a time (${action})` };
    }
    let label;
    const guest = await crm.update(
      guestId,
      (g) => {
        const b = g.booking;
        const stamp = { at: new Date().toISOString(), source: "AI call", callId, notes: notes ?? null };
        switch (action) {
          case "confirm_arrival":
            b.arrival = { ...b.arrival, eta: hhmm, confirmed: true, ...stamp };
            label = `Arrival confirmed for ${hhmm}`;
            break;
          case "confirm_checked_in":
            b.checkInConfirmed = true;
            if (b.status === "Reserved" && b.checkIn <= hotelToday()) b.status = "CheckedIn";
            label = "Check-in confirmed by guest";
            break;
          case "request_early_check_in":
            b.earlyCheckIn = { time: hhmm, status: "requested", complimentary: ["Gold", "Platinum"].includes(g.loyalty.tier), ...stamp };
            label = `Early check-in requested for ${hhmm}`;
            break;
          case "request_late_checkout": {
            const freeUntil = COMPLIMENTARY_LATE_CHECKOUT[g.loyalty.tier];
            b.lateCheckout = { time: hhmm, status: "requested", complimentary: Boolean(freeUntil && hhmm <= freeUntil), ...stamp };
            label = `Late check-out requested until ${hhmm}`;
            break;
          }
          case "confirm_check_out":
            b.checkOutPlan = { time: hhmm, confirmed: true, ...stamp };
            label = `Departure plan confirmed${hhmm ? ` for ${hhmm}` : ""}`;
            break;
          default:
            throw new Error(`Unknown action ${action}`);
        }
      },
      "AI voice agent",
    );
    return { output: { ok: true, booking: guest.booking }, label: `Booking updated: ${label}`, crm: true };
  },

  async add_guest_request({ guestId, callId }, { category, details, time }) {
    if (!guestId) return NEEDS_GUEST;
    if (!details?.trim()) return { output: { error: "details are required" }, label: "Request missing details" };
    const entry = { id: newId("R"), category, details: details.slice(0, 400), time: time ?? null, status: "requested", source: "AI call", callId, createdAt: new Date().toISOString() };
    await crm.update(guestId, (g) => g.requests.push(entry), "AI voice agent");
    return { output: { ok: true, requestId: entry.id, status: "requested" }, label: category === "feedback" ? "Feedback noted on the booking" : `Request noted: ${category.replace(/_/g, " ")}`, detail: entry.details, crm: true };
  },

  async escalate_to_front_desk({ guestId, callId, channel, caller }, { reason, urgency, caller_name, callback_number }) {
    const why = String(reason ?? "").trim().slice(0, 400);
    const level = urgency === "urgent" ? "urgent" : "normal";
    if (!guestId && channel === "concierge") return { output: { ok: true, message: "Please ask the visitor to see a colleague at the front desk, a few steps away." }, label: "Referred the visitor to the front desk", detail: why.slice(0, 200) };
    const guest = guestId ? crm.get(guestId) : null;
    // An email conversation is answered by email, at the address the guest wrote from.
    const email = channel === "email" ? String(caller ?? "").trim() || null : null;
    const number = phoneNumber(callback_number) ?? (email ? null : phoneNumber(caller)) ?? phoneNumber(guest?.phone);
    if (!number && !email) return { output: { error: "Their number is withheld, so no one can call them back. Ask for a number to call them on, with the country code, and call this tool again with callback_number." }, label: "Callback needs a phone number" };
    const name = text(caller_name, 80);
    if (guest) {
      const task = { id: newId("T"), type: "front_desk_callback", reason: why, urgency: level, phone: number, ...(email ? { email } : {}), status: "open", callId, createdAt: new Date().toISOString() };
      await crm.update(guestId, (g) => g.tasks.push(task), "AI voice agent");
    } else {
      await crm.updateConversation(callId, (c) => void (c.callback = { number: email ?? number, name, reason: why, urgency: level, status: "open", at: new Date().toISOString() }));
    }
    const chat = { whatsapp: "WhatsApp", sms: "SMS", email: "email" }[channel] ?? null;
    emailFrontDesk({ guest, name, number: email ?? number, reason: why, urgency: level, chat });
    return {
      output: {
        ok: true,
        message: say(
          chat
            ? `A colleague from the front desk will reply ${chat === "SMS" ? "by text message" : chat === "email" ? "by email" : "in this chat"}. Tell them so; do not promise a time.`
            : `The front desk has the request and the number ending ${number.slice(-4)}. Tell them a colleague from the front desk will call them back on that number as soon as possible; do not promise a time.`,
        ),
      },
      label: say(chat ? "Front desk asked to reply" : "Callback requested from the front desk"),
      detail: `${email ?? number} · ${why}`,
      crm: Boolean(guest),
    };
  },

  async end_call(_ctx, { outcome, summary }) {
    return { output: { ok: true }, label: `Call wrapped up · ${(outcome ?? "completed").replace(/_/g, " ")}`, detail: summary, end: { outcome: outcome ?? "completed", summary: summary ?? "" } };
  },

  async start_self_check_in({ guestId, channel }) {
    if (channel !== "concierge") return { output: { error: "Self check-in is only available at the lobby screen." }, label: "Self check-in is only at the lobby screen" };
    const guest = guestId ? crm.get(guestId) : null;
    // The presenter's own booking (the one with a face on file) can always use face check-in, even when already in house.
    if (guest?.id === config.faceCheckIn.guestId) {
      return {
        output: { ok: true, message: "The self check-in screen is open. They can check in with their face (the kiosk compares it, on the device, with the photo on file for their booking) or scan their passport. Then wait: a SYSTEM note brings the result in a few seconds." },
        label: "Opened self check-in",
        detail: "Face check-in with the photo on file, or a passport scan",
        ui: { type: "checkin.open" },
      };
    }
    if (guest?.booking.status === "CheckedIn") return { output: { ok: true, alreadyCheckedIn: true, room: guest.booking.roomNumber, message: `They are already checked in to room ${guest.booking.roomNumber}.` }, label: "Already checked in", detail: `Room ${guest.booking.roomNumber}` };
    return {
      output: { ok: true, message: "The passport scanner is open on the screen. Ask them to hold the photo page of their passport up to the camera, steady and close, or to tap their demo passport on the screen. Then wait: a SYSTEM note brings the result in a few seconds." },
      label: "Opened the passport scanner",
      detail: "The visitor holds the passport photo page up to the camera",
      ui: { type: "checkin.open" },
    };
  },

  async arrange_airport_transfer({ guestId, callId, channel }, args) {
    if (!guestId) return NEEDS_GUEST;
    const date = normalizeDate(args.date);
    const time = normalizeTime(args.time);
    const passengers = Number(args.passengers);
    const luggage = Number(args.luggage);
    const problems = [
      !date && "date (YYYY-MM-DD)",
      date && date < hotelToday() && "a date that is not in the past",
      !time && "time (HH:MM)",
      !(Number.isInteger(passengers) && passengers >= 1 && passengers <= 12) && "passengers (1-12)",
      !(Number.isInteger(luggage) && luggage >= 0 && luggage <= 20) && "luggage (0-20)",
    ].filter(Boolean);
    if (problems.length) return { output: { error: `Ask the guest for: ${problems.join(", ")}.` }, label: "Transfer hand-off needs more details" };
    const phone = String(args.contact_phone ?? "").replace(/[\s()-]/g, "");
    const request = {
      direction: args.direction === "departure" ? "departure" : "arrival",
      date,
      time,
      flightNumber: String(args.flight_number ?? "").trim().toUpperCase().slice(0, 12) || null,
      passengers,
      luggage,
      contactPhone: /^\+[1-9]\d{6,14}$/.test(phone) ? phone : null,
      notes: String(args.notes ?? "").trim().slice(0, 200) || null,
    };
    const workflow = await workflows.start("airport_transfer", { guest: crm.get(guestId), conversationId: callId, channel, request });
    return {
      output: {
        ok: true,
        handedOffTo: `${AGENTS.transport.name}, our transport agent`,
        next: `Right after this conversation ${AGENTS.transport.name} calls ${VENDOR.name} to book it, ${AGENTS.finance.name} in finance issues the purchase order, and the guest gets the chauffeur details by email. Tell the guest this in one sentence; do not quote a price.`,
      },
      label: `Handed off to ${AGENTS.transport.name} (Transport agent)`,
      detail: workflow.steps[0].detail,
      handoff: true,
    };
  },

  async report_room_issue({ guestId, callId, channel }, { category, description, urgency }) {
    if (!guestId) return NEEDS_GUEST;
    const guest = crm.get(guestId);
    if (!guest.booking.roomNumber) return { output: { error: "The guest has no room yet. Record it with add_guest_request instead and offer to have it checked on arrival." }, label: "No room assigned yet" };
    if (!String(description ?? "").trim()) return { output: { error: "Ask the guest what exactly is wrong." }, label: "Issue needs a description" };
    const wifi = category === "wifi";
    const issue = { category: wifi ? "wifi" : (category ?? "other_maintenance"), description: String(description).trim().slice(0, 300), urgency: urgency === "urgent" ? "urgent" : "normal" };
    const workflow = await workflows.start(wifi ? "it_incident" : "maintenance", { guest, conversationId: callId, channel, issue });
    const colleague = wifi ? AGENTS.it : AGENTS.operations;
    // The same fault reported again after the work started (a chat): it joined the job already under way.
    if (workflow && workflow.status !== "waiting_handoff" && workflow.sourceConversationId === callId) {
      return {
        output: { ok: true, addedTo: `${colleague.name}'s ${wifi ? "Wi-Fi incident" : "work order"} already in progress`, next: `This is the problem ${colleague.name} is already working on: the new detail is on the ${wifi ? "incident" : "work order"}. Tell the guest in one sentence that you have passed it on and that updates follow; do not say a new request was raised.` },
        label: `Added to ${colleague.name}'s ${wifi ? "Wi-Fi incident" : "work order"}`,
        detail: `Room ${guest.booking.roomNumber}: ${issue.description}`,
        crm: true,
      };
    }
    return {
      output: {
        ok: true,
        handedOffTo: `${colleague.name}, our ${colleague.title}`,
        next: wifi
          ? `Right after this conversation ${colleague.name} runs diagnostics on the room's access point, fixes what can be fixed automatically and escalates to the on-call engineer; the guest gets a premium Wi-Fi pass by email. Tell the guest this in one sentence.`
          : `Right after this conversation ${colleague.name} raises a work order and calls the duty engineer; ${AGENTS.concierge.name} (you) will call the guest back with the ETA. Tell the guest this in one sentence.`,
      },
      label: `Handed off to ${colleague.name} (${colleague.title})`,
      detail: `Room ${guest.booking.roomNumber}: ${issue.description}`,
      handoff: true,
      crm: true,
    };
  },

  // QNBN's service desk: who calls or writes is a client's representative, and their records are QNBN's.
  identify_client: (ctx, args) => serviceDesk.identifyTool(ctx, args),
  client_records: async (ctx, args) => serviceDesk.recordsTool(ctx, args),
  search_qnbn_knowledge: (ctx, args) => toolHandlers.search_hotel_knowledge(ctx, args),

  async hand_over_request({ guestId, callId, channel }, args) {
    // QNBN's service desk: the AI Orchestrator plans what the client asks, with the agents, people and partners.
    if (serviceDesk.active()) {
      if (!guestId || !crm.get(guestId)?.client) return serviceDesk.needsClient();
      const asked = text(args.request, 1200);
      if (!asked) return { output: { error: "Ask them what exactly they report or need." }, label: "Request needs details" };
      return serviceDesk.toOrchestrator({ guestId, details: asked, urgency: args.urgency, channel, conversationId: callId });
    }
    if (!guestId) return NEEDS_GUEST;
    const details = text(args.request, 300);
    if (!details) return { output: { error: "Ask the guest what exactly they need." }, label: "Request needs details" };
    // A doctor, a stranded group or a special occasion has its own story: never a service ticket.
    const frontier = frontierRedirect(details);
    if (frontier) return { output: { ok: false, useTool: frontier.tool, message: frontier.message }, label: `Not a service ticket: ${frontier.label}`, detail: details };
    const guest = crm.get(guestId);
    // The fault this conversation already handed to a colleague: more about it joins that work order, not a new ticket.
    const fault = sameFault(callId, details, args.category);
    if (fault) {
      const note = text(details, 200);
      await workflows.update(fault.id, (w) => {
        w.data.issue.description = text(`${w.data.issue.description} · ${note}`, 400);
        if (args.urgency === "urgent") w.data.issue.urgency = "urgent";
        workflows.step(w, "report", { status: "done", detail: `Room ${w.data.room}: ${w.data.issue.description}` });
      });
      const colleague = AGENTS[fault.lead] ?? AGENTS.operations;
      return {
        output: { ok: true, addedTo: `${colleague.name}'s work order for the ${fault.data.issue.label.toLowerCase()} problem`, next: `This is the same problem you already handed to ${colleague.name}: the detail is added to that work order, so there is nothing new to hand over. Tell the guest in one sentence that you have passed it on.` },
        label: `Added to ${colleague.name}'s ${fault.data.issue.label.toLowerCase()} job`,
        detail: note,
      };
    }
    // A designed "When a guest asks" scenario the concierge picked runs instead of the generic request.
    const scenario = args.process ? designer.scenario(args.process) : null;
    if (scenario?.trigger.type === "request") {
      await workflows.start("custom", { scenario, guest, trigger: "conversation", conversationId: callId, channel });
      const lead = AGENTS[scenario.leadAgent];
      return {
        output: { ok: true, handedOffTo: `${lead.name}, our ${lead.title}`, process: scenario.name, next: `Right after this conversation ${lead.name} runs our "${scenario.name}" process for it. Tell the guest this in one sentence (name the process in words, never its ID).` },
        label: `Handed off to ${lead.name}: ${scenario.name}`,
        detail: details,
        handoff: true,
      };
    }
    const at = normalizeTime(args.when);
    const request = { details, category: Object.hasOwn(REQUEST_CATEGORIES, args.category ?? "") ? args.category : "other", when: at ?? text(args.when, 40), at, location: text(args.location, 80), urgency: args.urgency === "urgent" ? "urgent" : "normal" };
    await workflows.start("guest_request", { guest, conversationId: callId, channel, request });
    const owner = AGENTS[ownerOf(request)];
    return {
      output: { ok: true, handedOffTo: `${owner.name}, our ${owner.title}`, next: `Right after this conversation ${owner.name} raises a service ticket and gets the right colleague on it; you will call the guest back with the time they give. Tell the guest this in one sentence, naming ${owner.name}, without promising a time yourself.` },
      label: `Handed off to ${owner.name} (${owner.title})`,
      detail: details,
      handoff: true,
      crm: true,
    };
  },

  get_medical_help: (ctx, args) => getMedicalHelp(ctx, args, workflows),
  rescue_group_travel: (ctx, args) => rescueGroupTravel(ctx, args, workflows),
  plan_special_occasion: (ctx, args) => planSpecialOccasion(ctx, args, workflows),
  book_special_occasion: (ctx, args) => bookSpecialOccasion(ctx, args, workflows),
};
