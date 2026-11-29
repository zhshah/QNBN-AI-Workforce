import { config } from "../../config.js";
import { crm, hotelToday } from "../../crm.js";
import { hhmm, hotelClock } from "../../clock.js";
import { AGENTS, CONTACTS, guestContact } from "../../personas.js";
import { toE164 } from "../../whatsapp.js";
import { addDays, agentBrief, clip, conferenceTools, dateLabel, emailStep, END_CALL, firstName, newId, nowIso, standInBrief } from "../common.js";
import { alertTeams, ending, firstContactAt, guestOnly, inBackground, isRunning, minutesBetween, qar, realPhone, reachOf, tellGuest, toldText } from "./common.js";

/**
 * Frontier story 1, "Midnight fever": a guest asks for a doctor on any channel. The concierge calls them back and brings
 * the hotel's on-call doctor into the same call; the doctor decides (a room visit, or the emergency department) and the
 * agents arrange the rest: the duty manager, a security escort, blankets and water, tomorrow's check-out, the visit fee
 * (only with consent), the plan in writing and a wellbeing call. The AI never gives medical advice. Emergency signs take
 * a fixed path: the guest is told to call 999 and the duty manager is called at once.
 */

export const VISIT_FEE = 650;
const DOCTOR = () => CONTACTS.oncall_doctor;
const LATE_CHECKOUT = "16:00";
export const EMERGENCY_SIGNS = {
  struggling_to_breathe: "struggling to breathe",
  chest_pain: "chest pain",
  unconscious_or_unresponsive: "unconscious or unresponsive",
  seizure: "a seizure",
  severe_bleeding: "severe bleeding",
  severe_allergic_reaction: "a severe allergic reaction",
  stroke_signs: "signs of a stroke",
};
// Words that mean an emergency whatever the model chose to pass (a deterministic net under emergency_signs).
const EMERGENCY_WORDS = [
  [
    /\b(can't|cannot|can not|unable to|struggl\w* to|hard to|difficult\w* to|trouble|difficulty|difficulties|problems?|hard time)\s+(in\s+|with\s+)?breath\w*|\bbreathing (difficult\w*|problems?|trouble)\b|\b(short(ness)? of breath|breathless\w*)\b|\b(isn't|is not|not|stopped|has stopped|no longer|barely|hardly)\s+breathing\b|\bgasping\b|\bcan't (catch|get) (his|her|their|my|a) breath\b|\b(blue lips|lips (are |turning |gone |look )?blue|turn(ing|ed|s)? blue|gone blue)\b|\bchok(ing|ed|es)\b/i,
    "struggling_to_breathe",
  ],
  [/\bchest (pains?|is (tight|hurting|painful)|tightness|pressure)\b|\bpains? in (his|her|their|my|the) chest\b|\bheart attack\b|\bcardiac arrest\b/i, "chest_pain"],
  [/\b(unconscious|unresponsive|non-?responsive|passed out|blacked out|fainted|lost consciousness|not waking( up)?|won't wake( up)?|can't wake (him|her|them)( up)?|collapsed|no pulse|no heartbeat)\b|\b(isn't|is not|not|stopped|won't|doesn't|does not)\s+respond(ing)?\b/i, "unconscious_or_unresponsive"],
  [/\b(seizures?|convuls\w*|fitting|having (a )?fits?)\b/i, "seizure"],
  [/\b(bleeding (heavily|badly|a lot|profusely|everywhere|non-?stop)|heavy bleeding|severe bleeding|(won't|doesn't|does not|will not|can't|cannot) stop (the )?bleeding|bleeding (that )?(won't|will not|doesn't|does not) stop|lots of blood|losing (a lot of )?blood|blood everywhere)\b/i, "severe_bleeding"],
  [/\b(anaphyla\w*|throat (is )?(swelling|swollen|closing|tight)|swelling (in|of) (his|her|their|my|the) throat|severe allergic|swollen (lips|tongue|throat|face)|tongue (is )?swelling|epi-?pen)\b/i, "severe_allergic_reaction"],
  [/\b(stroke|face (is )?(drooping|droops|droopy)|drooping (face|mouth|eye)|slurred speech|speech is slurred|slurring (his|her|their|my) words|can't move (his|her|their|my|one) (arm|leg|side)|sudden numbness)\b/i, "stroke_signs"],
];
// "No difficulty breathing", "no chest pain", "not choking": a sign they say is absent is not a sign (up to a "but").
const NEGATED =
  /\b(no|without|denies|denied|never|nor|not|isn't|is not|wasn't|was not|no signs? of)\s+(any\s+|signs? of\s+|real\s+|more\s+|obvious\s+)?(difficulty|difficulties|trouble|problems?|issues?|struggl\w*|shortness|short of breath|breathlessness|chest pains?|pains? in (his|her|their|my|the) chest|seizures?|fits?|fitting|bleeding|blood|swelling|choking|stroke|rash|allergic\w*|anaphyla\w*|blue lips|unconscious|unresponsive|collapsed|fainted)\b.*?(?=\b(but|and|though|although|however|yet|while|except|now)\b|[,.;!?]|$)/gi;
const plain = (text) => String(text ?? "").replace(/[’‘`´]/g, "'");
const MEDICINE = /\b\d+(\.\d+)?\s?(mg|ml|mcg)\b|\b(dose|dosage|tablets?|pills?|capsules?|syrup|paracetamol|acetaminophen|panadol|calpol|ibuprofen|brufen|nurofen|aspirin|antibiotics?|amoxicillin|medicines?|medications?|drugs?)\b/i;

const STEPS = [
  { key: "report", actor: "concierge", title: "Guest asks for a doctor" },
  { key: "doctor_call", actor: "concierge", title: "Call the guest back with the on-call doctor on the line" },
  { key: "duty_manager", actor: "frontoffice", title: "Inform the duty manager" },
  { key: "room_support", actor: "operations", title: "Security escort, blankets and water" },
  { key: "checkout_care", actor: "frontoffice", title: "Move tomorrow's check-out at no charge" },
  { key: "fee", actor: "finance", title: "Visit fee, only with the guest's consent" },
  { key: "guest_summary", actor: "concierge", title: "Send the guest the plan" },
  { key: "follow_up", actor: "concierge", title: "Wellbeing call tomorrow at 09:00" },
  { key: "booking", actor: "booking", title: "Log it on the guest's profile" },
];
const EMERGENCY_STEPS = [
  { key: "report", actor: "concierge", title: "Emergency signs: told to call 999" },
  { key: "duty_call", actor: "concierge", title: "Call the duty manager at once" },
  { key: "security", actor: "operations", title: "Security to the room and the main entrance" },
  { key: "guest_summary", actor: "concierge", title: "Message the guest: 999, help on the way" },
  { key: "follow_up", actor: "concierge", title: "Wellbeing call tomorrow at 09:00" },
  { key: "booking", actor: "booking", title: "Log it on the guest's profile" },
];

/** The emergency signs in what was said: the ones the agent passed, plus any the words themselves show. */
export function emergencySigns({ emergency_signs: passed, symptoms, patient } = {}) {
  const given = (Array.isArray(passed) ? passed : passed ? [passed] : []).filter((s) => Object.hasOwn(EMERGENCY_SIGNS, s));
  return [...new Set([...given, ...signsIn(`${symptoms ?? ""}. ${patient ?? ""}`)])];
}

/** The emergency signs the words show (signs they say are absent do not count). */
export function signsIn(text) {
  const t = plain(text).replace(NEGATED, " ");
  return EMERGENCY_WORDS.filter(([pattern]) => pattern.test(t)).map(([, key]) => key);
}

/**
 * This conversation's emergency in the last two hours, whatever its state (unless an operator cancelled it): what the
 * guest says next (their room, who they are, more signs) joins it, and it is never raised a second time.
 */
export function recentEmergency(list, conversationId) {
  if (!conversationId) return null;
  const since = Date.now() - 2 * 3_600_000;
  return list.find((w) => w.type === "frontier_medical" && w.data?.emergency && w.data.conversationId === conversationId && w.status !== "cancelled" && Date.parse(w.createdAt) > since) ?? null;
}

/** Who is unwell: in the third person (`who`, for the team), to the guest (`you`), a child or not, and how to refer to them. */
export function patientOf(text, guest) {
  const raw = clip(text, 80);
  const named = guest ? `${guest.title} ${guest.lastName}` : "the guest";
  const self = !raw || /^(me|myself|i|guest|the guest|(the )?guest (himself|herself|themselves)|(him|her|them)sel(f|ves))$/i.test(raw.trim());
  const own = raw?.match(/^(my|our)\s+(.+)$/i);
  const theirs = raw?.match(/^(her|his|their|the guest'?s|guest'?s)\s+(.+)$/i);
  const rel = own?.[2] ?? theirs?.[2] ?? null;
  const age = Number(/\b(\d{1,2})\b/.exec(raw ?? "")?.[1]);
  const child = !self && (/\b(son|daughter|child|children|kid|baby|boy|girl|infant|toddler|little one)\b/i.test(raw) || (age > 0 && age < 14));
  const male = self ? guest?.title === "Mr." : /\b(son|boy|husband|father|dad|brother|he|him)\b/i.test(raw);
  const female = self ? ["Mrs.", "Ms.", "Miss"].includes(guest?.title) : /\b(daughter|girl|wife|mother|mum|mom|sister|she)\b/i.test(raw);
  return { who: self ? named : rel ? `${named}'s ${rel}` : raw, you: self ? "you" : rel ? `your ${rel}` : raw, self, child, pronoun: male ? "he" : female ? "she" : "they" };
}

const hospitalFor = (p) => (p.child ? "Sidra Medicine (children's emergency department)" : "Hamad General Hospital (emergency department)");
// "Dr. Farouk" for a doctor, else the first name.
const addressOf = (name) => (/^Dr\.?\s/.test(name) ? `Dr. ${String(name).trim().split(/\s+/).at(-1)}` : firstName(name));
/** The general safety line every message carries (it is not advice: it says when to call for help). */
export const safetyLine = (p) =>
  p.self
    ? "If your breathing changes or you become drowsy, call 999 at once."
    : p.pronoun === "he"
      ? "If his breathing changes or he becomes drowsy, call 999 at once."
      : p.pronoun === "she"
        ? "If her breathing changes or she becomes drowsy, call 999 at once."
        : "If their breathing changes or they become drowsy, call 999 at once.";
const signsText = (signs) => signs.map((s) => EMERGENCY_SIGNS[s] ?? s).join(", ");
const channelWord = (channel) => ({ inbound: "on a call to the hotel", phone: "on a call", whatsapp: "on WhatsApp", sms: "by text message", email: "by email", concierge: "at the lobby screen" })[channel] ?? "";

const RECORD_DOCTOR_PLAN = {
  type: "function",
  name: "record_doctor_plan",
  description:
    "Record ONLY what the doctor decided, in the doctor's words: a room visit with the doctor's arrival time in minutes, or that the patient should go to the emergency department. Never your own view. Call it again with only fee_consent once the guest has answered about the visit fee.",
  parameters: {
    type: "object",
    properties: {
      visit: { type: "boolean", description: "True when the doctor will come to the room." },
      eta_minutes: { type: "integer", description: "Minutes until the doctor arrives, as the doctor said." },
      hospital_advised: { type: "boolean", description: "True when the doctor said the patient should go to the emergency department now." },
      notes: { type: "string", description: "What the doctor asked the guest to do meanwhile, in a few words of English (no medicines or doses)." },
      fee_consent: { type: "boolean", description: `Whether the guest agreed to the ${qar(VISIT_FEE)} visit fee going on the room bill (only after you asked).` },
    },
  },
};

const RECORD_DUTY_RESPONSE = {
  type: "function",
  name: "record_duty_response",
  description: "Record the duty manager's answer as soon as they say whether they are on their way, with their time to the guest in minutes.",
  parameters: {
    type: "object",
    properties: {
      on_the_way: { type: "boolean" },
      eta_minutes: { type: "integer", description: "Minutes until they are with the guest." },
      notes: { type: "string", description: "Who they bring and who meets the ambulance, in English." },
    },
    required: ["on_the_way"],
  },
};

const roomText = (w) => (w.data.room ? `room ${w.data.room}` : "their room");
const guestOf = (w) => (w.guestId ? crm.get(w.guestId) : null);

async function queueCall(engine, id, purpose) {
  await engine.update(id, (x) => {
    const sameLine = purpose === "duty_call" && dutyOnCallersLine(x);
    const call = engine.addCall(x, { purpose, agent: "concierge", contact: purpose === "doctor_call" ? `guest:${x.guestId}` : "duty_manager", status: "queued", data: sameLine ? { standInOnly: true } : {} });
    const reach = call.realGuest ? ` on their phone ${ending(toE164(x.data.callGuestOnFile ?? reachOf(x).phone))}` : "";
    Object.assign(x, { status: "waiting_call", statusText: purpose === "doctor_call" ? `${AGENTS.concierge.name} calls ${x.guestName} back with ${DOCTOR().name}` : `Emergency: ${AGENTS.concierge.name} calls the duty manager now` });
    engine.step(x, call.step, {
      status: "waiting",
      detail:
        purpose === "doctor_call"
          ? `Ready: ${AGENTS.concierge.name} calls ${x.guestName}${reach} and adds ${DOCTOR().name} (${DOCTOR().organisation})`
          : `Ready: urgent call to ${CONTACTS.duty_manager.name}, ${CONTACTS.duty_manager.role}${sameLine ? ` · an AI stand-in answers: the duty manager's number is the caller's own line (set CONTACT_DUTY_MANAGER_PHONE or Designer › Contacts) · security and Teams are alerted` : ""}`,
    });
  });
}

/**
 * Whether the duty manager's number is the line the emergency came from (by default every staff phone is the demo
 * phone): calling it would wait for the caller to hang up, so an AI stand-in takes that call and email and Teams carry it.
 */
function dutyOnCallersLine(w) {
  const duty = toE164(CONTACTS.duty_manager.phone);
  if (!duty) return false;
  const guest = w.guestId ? crm.get(w.guestId) : null;
  return [w.data?.caller, reachOf(w).phone, guest?.phone].some((phone) => toE164(phone) === duty);
}

/** The duty manager hears about it by email and, when Teams is set up, by a Teams alert. */
async function informDutyManager(engine, id, { heading, subject, facts, callout, alert }) {
  const w = engine.get(id);
  const email = await engine.email(id, {
    agentKey: "frontoffice",
    to: CONTACTS.duty_manager,
    kind: "frontier_medical_duty",
    subject,
    heading,
    subheading: `${w.guestName ?? "Caller not identified yet"}${w.data.room ? ` · room ${w.data.room}` : ""}`,
    blocks: [{ type: "facts", rows: facts }, callout],
  });
  const teams = await alertTeams(engine, id, alert);
  const said = teams == null ? "Teams is not set up here" : teams ? `Teams alert to ${teams} chat${teams === 1 ? "" : "s"}` : "Teams alert: nobody with the app may see it";
  return { email, teams, said };
}

async function carryOn(engine, id) {
  const w = engine.get(id);
  const guest = guestOf(w);
  const doctor = DOCTOR();
  const plan = w.data.doctor;
  const hospital = plan.hospitalAdvised;
  const p = w.data.patient;
  await engine.update(id, (x) => void Object.assign(x, { status: "working", statusText: hospital ? `${doctor.name} advised the emergency department` : `${doctor.name} arrives at ${plan.arriveBy}` }));

  // 3. The duty manager.
  const decision = hospital ? `Go to the emergency department now: ${plan.hospital}` : `Room visit: ${doctor.name} arrives in about ${plan.etaMinutes} minutes (by ${plan.arriveBy})`;
  const duty = await informDutyManager(engine, id, {
    heading: hospital ? "Guest to the emergency department" : "Doctor's visit for a guest",
    subject: hospital ? `Guest to the emergency department · ${roomText(w)} · ${w.guestName}` : `Doctor's visit ${plan.arriveBy} · ${roomText(w)} · ${w.guestName}`,
    facts: [
      ["Guest", `${w.guestName} · ${guest?.loyalty?.tier ?? "Member"} · ${roomText(w)}`],
      ["Patient", p.who],
      ["What they reported", `${w.data.symptoms}${w.data.since ? ` (since ${w.data.since})` : ""}`],
      ["Doctor", `${doctor.name}, ${doctor.role}, ${doctor.organisation}`],
      ["Doctor's decision", decision],
      ["Doctor's instructions", plan.notes],
      hospital ? ["Transport", `${AGENTS.transport.name} has the hotel car at the main entrance`] : ["Security", `Meet ${doctor.name} in the lobby at ${plan.arriveBy} and escort her to ${roomText(w)}`],
      ["Visit fee", hospital ? "None (no room visit)" : plan.feeConsent ? `${qar(VISIT_FEE)} on the room bill: the guest agreed on the call` : "Not agreed on the call: please settle it with the guest"],
    ],
    callout: { type: "callout", tone: "warn", title: "Only the doctor gives medical advice", text: `The agents arranged the logistics. The guest was told: ${safetyLine(p)}` },
    alert: { kicker: "Guest medical assistance", title: `${roomText(w).replace(/^r/, "R")} · ${hospital ? "to the emergency department" : `doctor arrives ${plan.arriveBy}`}`, subtitle: `${w.guestName} · ${p.who}`, status: hospital ? "Hospital" : "Doctor coming", tone: "Warning", agent: "frontoffice", line: `${CONTACTS.duty_manager.name}: ${decision}.`, facts: [["Reported", w.data.symptoms], ["Fee", hospital ? "None" : plan.feeConsent ? `${qar(VISIT_FEE)} with consent` : "To settle with the guest"]] },
  });
  await engine.update(id, (x) => {
    x.data.dutyManager = { emailId: duty.email.id, teams: duty.teams, at: nowIso(), clock: hotelClock.hhmm() };
    engine.step(x, "duty_manager", emailStep(duty.email, `${CONTACTS.duty_manager.name} informed by email · ${duty.said}`));
  });

  // 4. The hotel car to the emergency department, or the doctor's visit: security escort, blankets and water.
  if (hospital) {
    const car = await engine.email(id, {
      agentKey: "transport",
      to: CONTACTS.front_office_manager,
      kind: "frontier_hospital_car",
      subject: `Hotel car now: ${roomText(w)} to ${plan.hospital.split(" (")[0]}`,
      heading: "Hotel car to the emergency department",
      subheading: `${w.guestName} · ${roomText(w)}`,
      blocks: [
        { type: "facts", rows: [["Pick up", `${p.self ? w.guestName : `${w.guestName} and ${p.who}`} at the main entrance, now`], ["Destination", plan.hospital], ["Arranged by", `${AGENTS.transport.name} (AI transport agent), on ${doctor.name}'s advice`], ["Duty manager", `${CONTACTS.duty_manager.name} is informed`]] },
        { type: "callout", tone: "warn", title: "Urgent", text: "Have the car at the entrance within 10 minutes and a colleague to help the family to it." },
      ],
    });
    await engine.update(id, (x) => {
      x.data.hospitalCar = { hospital: plan.hospital, emailId: car.id, at: nowIso(), clock: hotelClock.hhmm() };
      engine.insertSteps(x, "duty_manager", [{ key: "hospital_car", actor: "transport", title: "Hotel car to the emergency department" }]);
      engine.step(x, "hospital_car", emailStep(car, `Hotel car at the main entrance for ${plan.hospital.split(" (")[0]} · front office told by email`));
      engine.step(x, "room_support", { status: "skipped", detail: "No room visit: the doctor advised the emergency department" });
    });
  } else {
    const ticket = `ST-${newId("", 3).slice(1)}`;
    const blankets = await engine.email(id, {
      agentKey: "operations",
      to: CONTACTS.housekeeping_supervisor,
      kind: "service_ticket",
      subject: `P1 service ticket ${ticket} · extra blankets and water · ${roomText(w)}`,
      heading: `Service ticket ${ticket}`,
      subheading: `P1 · Housekeeping · now`,
      blocks: [{ type: "facts", rows: [["Guest", `${w.guestName} · ${roomText(w)}`], ["Request", "Two extra blankets and a large bottle of water to the room now"], ["Why", `${p.who} is unwell; ${doctor.name} visits at ${plan.arriveBy}`], ["Note", "Comfort items only: no medicines"]] }],
    });
    const escort = await engine.email(id, {
      agentKey: "operations",
      to: CONTACTS.security_desk,
      kind: "service_ticket",
      subject: `Escort ${doctor.name} at ${plan.arriveBy} · lobby to ${roomText(w)}`,
      heading: "Doctor's arrival: escort to the room",
      subheading: `${doctor.organisation} · ${plan.arriveBy}`,
      blocks: [{ type: "facts", rows: [["Who", `${doctor.name}, ${doctor.role}, ${doctor.organisation}`], ["When", `${plan.arriveBy} at the main lobby`], ["Take her to", `${roomText(w)} (${w.guestName})`], ["Duty manager", CONTACTS.duty_manager.name]] }],
    });
    await engine.update(id, (x) => {
      x.data.support = { ticket, escortAt: plan.arriveBy, emails: [blankets.id, escort.id], at: nowIso(), clock: hotelClock.hhmm() };
      engine.step(x, "room_support", emailStep(blankets, `${ticket}: blankets and water to ${roomText(x)} now (housekeeping) · security meets ${doctor.name} in the lobby at ${plan.arriveBy} and escorts her up`));
    });
  }

  // 5. Tomorrow's check-out, moved at no charge.
  await checkoutCare(engine, id);
  // 6. The visit fee, only with the guest's consent.
  await visitFee(engine, id);
  // 7. The plan in writing, on the guest's channel.
  await guestSummary(engine, id);
  // 8-9. Tomorrow's wellbeing call and the profile.
  await followUp(engine, id);
  const done = engine.get(id);
  const kpi = done.data.kpi;
  await engine.update(id, (x) => void Object.assign(x, { status: "completed", statusText: `${hospital ? `${doctor.name} advised ${plan.hospital.split(" (")[0]}` : `${doctor.name} arrives at ${plan.arriveBy}`}${kpi?.text ? ` · doctor on the line ${kpi.text} after the first message` : ""}` }));
}

async function checkoutCare(engine, id) {
  const w = engine.get(id);
  const guest = guestOf(w);
  const tomorrow = addDays(hotelToday(), 1);
  if (!guest?.booking || guest.booking.checkOut !== tomorrow || guest.booking.status !== "CheckedIn") {
    await engine.update(id, (x) => engine.step(x, "checkout_care", { status: "skipped", detail: guest?.booking ? `Not needed: ${guest.title} ${guest.lastName} checks out on ${dateLabel(guest.booking.checkOut)}` : "Not needed" }));
    return;
  }
  const change = await engine.permitted(id, { agent: "frontoffice", op: "booking.change", what: `move ${guest.fullName}'s check-out to ${LATE_CHECKOUT}`, step: "checkout_care" });
  if (!change.ok) return;
  const platinum = guest.loyalty?.tier === "Platinum";
  const waiver = platinum ? { ok: true } : await engine.permitted(id, { agent: "finance", op: "fee.waive", what: `waive ${guest.fullName}'s late check-out fee (a doctor's visit)`, step: "checkout_care" });
  if (!waiver.ok) return;
  await crm.update(
    guest.id,
    (g) => {
      g.booking.lateCheckout = { time: LATE_CHECKOUT, status: "confirmed", complimentary: true, reason: "A doctor's visit the night before", source: "AI agent (frontier medical)", missionId: id, at: nowIso() };
    },
    `${AGENTS.frontoffice.name} (AI front office agent)`,
  );
  await engine.update(id, (x) => {
    x.data.checkout = { time: LATE_CHECKOUT, date: tomorrow, complimentary: true, basis: platinum ? "Platinum benefit" : `waived by ${AGENTS.finance.name} as a courtesy` };
    engine.step(x, "checkout_care", { status: "done", detail: `Check-out tomorrow moved to ${LATE_CHECKOUT} at no charge (${x.data.checkout.basis}) · on the booking` });
  });
}

async function visitFee(engine, id) {
  const w = engine.get(id);
  const plan = w.data.doctor;
  if (plan.hospitalAdvised) return engine.update(id, (x) => engine.step(x, "fee", { status: "skipped", detail: "No visit fee: the doctor advised the emergency department" }));
  if (plan.feeConsent !== true) return engine.update(id, (x) => engine.step(x, "fee", { status: "skipped", detail: `Not posted: the guest did not agree on the call · noted for ${CONTACTS.duty_manager.name} to settle` }));
  const gate = await engine.permitted(id, { agent: "finance", op: "charge.post", amount: VISIT_FEE, what: `post the doctor's ${qar(VISIT_FEE)} visit fee to ${w.guestName}'s room bill`, step: "fee" });
  if (!gate.ok) return;
  const charge = { id: `F-${newId("", 3).slice(1).toLowerCase()}`, date: hotelToday(), description: `Doctor's room visit · ${DOCTOR().organisation}`, amount: VISIT_FEE, category: "medical", source: "AI agent (finance)", workflowId: id };
  await crm.update(w.guestId, (g) => void g.folio.charges.push(charge), `${AGENTS.finance.name} (AI finance agent)`);
  await engine.update(id, (x) => {
    x.data.fee = { posted: true, amount: VISIT_FEE, chargeId: charge.id, at: nowIso(), clock: hotelClock.hhmm() };
    engine.step(x, "fee", { status: "done", detail: `${qar(VISIT_FEE)} visit fee posted to the room bill (the guest agreed on the call)` });
  });
}

async function guestSummary(engine, id) {
  const w = engine.get(id);
  const doctor = DOCTOR();
  const plan = w.data.doctor;
  const p = w.data.patient;
  const hospital = plan.hospitalAdvised;
  const checkout = w.data.checkout;
  const lines = hospital
    ? [p.self ? `${doctor.name} advises you to go to ${plan.hospital.split(" (")[0]} now.` : `${doctor.name} advises taking ${p.you} to ${plan.hospital.split(" (")[0]} now.`, `${AGENTS.transport.name} has the hotel car waiting at the main entrance and our duty manager, ${CONTACTS.duty_manager.name}, will help you.`, safetyLine(p), `${AGENTS.concierge.name} will check in with you tomorrow.`]
    : [
        `${doctor.name} (${doctor.organisation}) arrives at about ${plan.arriveBy}; our security team meets her in the lobby and brings her to your room.`,
        "Extra blankets and water are on their way.",
        checkout ? `Your check-out tomorrow is moved to ${checkout.time} at no charge.` : null,
        safetyLine(p),
        `${AGENTS.concierge.name} will check in with you tomorrow morning.`,
      ].filter(Boolean);
  const told = await tellGuest(engine, id, {
    agentKey: "concierge",
    kind: "frontier_medical_plan",
    subject: hospital ? `The hotel car to ${plan.hospital.split(" (")[0]}` : `${doctor.name} arrives at ${plan.arriveBy}`,
    heading: hospital ? "Your car to the emergency department" : "Your doctor is on the way",
    subheading: `${w.guestName} · ${roomText(w)}`,
    blocks: [
      { type: "paragraph", text: `Dear ${w.guestName}, as agreed on the call with ${doctor.name}, this is what happens now.` },
      {
        type: "facts",
        rows: [
          ["Doctor", `${doctor.name}, ${doctor.role}, ${doctor.organisation}`],
          hospital ? ["Doctor's advice", `Go to ${plan.hospital} now`] : ["Arrives", `about ${plan.arriveBy} (in ${plan.etaMinutes} minutes)`],
          hospital ? ["Car", `${AGENTS.transport.name} has the hotel car at the main entrance`] : ["Escort", "Our security team meets the doctor in the lobby and brings her to your room"],
          hospital ? null : ["In the room", "Extra blankets and water, now"],
          checkout ? ["Check-out", `Tomorrow at ${checkout.time}, no charge`] : null,
          hospital ? null : ["Visit fee", plan.feeConsent ? `${qar(VISIT_FEE)} on your room bill, as you agreed` : "Our duty manager will talk to you about it"],
          ["Tomorrow", `${AGENTS.concierge.name} calls to see how ${p.self ? "you are" : p.pronoun === "they" ? "everyone is" : `${p.pronoun} is`}`],
        ].filter(Boolean),
      },
      { type: "callout", tone: "warn", title: "If anything changes", text: safetyLine(p) },
      { type: "paragraph", text: "Only the doctor gives medical advice; our team arranges everything else. We are here day and night." },
    ],
    lines,
  });
  await engine.update(id, (x) => engine.step(x, "guest_summary", told.email ? emailStep(told.email, `Plan sent to ${x.guestName}: ${toldText(told)}`) : { status: told.message ? "done" : "failed", detail: `Plan: ${toldText(told)}` }));
}

/** The wellbeing call tomorrow at 09:00 (a task on the guest's record) and the request logged on the profile. */
async function followUp(engine, id) {
  const w = engine.get(id);
  if (!w.guestId) {
    await engine.update(id, (x) => {
      engine.step(x, "follow_up", { status: "skipped", detail: "The caller was not identified: the duty manager follows up" });
      engine.step(x, "booking", { status: "skipped", detail: "No guest profile identified" });
    });
    return;
  }
  const tomorrow = addDays(hotelToday(), 1);
  const due = new Date(`${tomorrow}T09:00:00+03:00`).toISOString();
  const task = { id: newId("T"), type: "wellbeing_follow_up", reason: `Wellbeing call: how is ${w.data.patient.who}? (${w.data.emergency ? "medical emergency" : "doctor's visit"} last night)`, urgency: "normal", due, dueClock: "09:00", status: "open", owner: "concierge", workflowId: id, createdAt: nowIso() };
  const plan = w.data.doctor;
  const status = w.data.emergency ? "emergency: duty manager and security sent; the guest called 999" : plan?.hospitalAdvised ? `doctor advised ${plan.hospital.split(" (")[0]}` : `doctor's visit at ${plan?.arriveBy ?? "?"}`;
  await crm.update(
    w.guestId,
    (g) => {
      g.tasks.push(task);
      g.requests = [...g.requests.filter((r) => r.workflowId !== id), { id: newId("R"), category: "medical", details: `${w.data.patient.who}: ${w.data.symptoms}`, time: null, status, source: "AI agent (concierge)", workflowId: id, createdAt: nowIso() }];
    },
    `${AGENTS.concierge.name} (AI concierge)`,
  );
  await engine.update(id, (x) => {
    x.data.followUp = { taskId: task.id, due, clock: "09:00", date: tomorrow };
    engine.step(x, "follow_up", { status: "done", detail: `Task for ${AGENTS.concierge.name}: wellbeing call on ${dateLabel(tomorrow)} at 09:00` });
    engine.step(x, "booking", { status: "done", detail: `Logged on ${x.guestName}'s profile: ${status}` });
  });
}

/** The doctor call ended without a plan: the guest did not answer, or the doctor did not join. */
async function unresolved(engine, id, reason) {
  const w = engine.get(id);
  const doctor = DOCTOR();
  const p = w.data.patient;
  const text = { no_answer: `${w.guestName} did not answer the call back`, doctor_missing: `${doctor.name} did not join the call`, no_plan: "The call ended before the doctor decided" }[reason];
  const duty = await informDutyManager(engine, id, {
    heading: "A guest needs a doctor: please follow up now",
    subject: `URGENT · doctor for ${roomText(w)} · ${w.guestName}: ${text}`,
    facts: [
      ["Guest", `${w.guestName} · ${roomText(w)}`],
      ["Patient", p.who],
      ["What they reported", `${w.data.symptoms}${w.data.since ? ` (since ${w.data.since})` : ""}`],
      ["What happened", text],
      ["Please", reason === "no_answer" ? `Go to ${roomText(w)} and ask ${doctor.name} (${doctor.organisation}) to call the guest directly` : `Ask ${doctor.name} (${doctor.organisation}) to call ${w.guestName} directly within minutes`],
    ],
    callout: { type: "callout", tone: "bad", title: "Needs a person now", text: "The AI agents could not complete the doctor's call. Only the doctor gives medical advice." },
    alert: { kicker: "Guest medical assistance", title: `${roomText(w).replace(/^r/, "R")} · needs a person now`, subtitle: `${w.guestName} · ${p.who}`, status: "Needs a person", tone: "Attention", agent: "frontoffice", line: `${CONTACTS.duty_manager.name}: ${text}.`, facts: [["Reported", w.data.symptoms]] },
  });
  const told = await tellGuest(engine, id, {
    agentKey: "concierge",
    kind: "frontier_medical_followup",
    subject: `Your doctor: ${doctor.name} calls you directly`,
    heading: reason === "no_answer" ? "We tried to call you back" : "Your doctor will call you directly",
    subheading: `${w.guestName} · ${roomText(w)}`,
    blocks: [
      { type: "paragraph", text: reason === "no_answer" ? `Dear ${w.guestName}, we tried to call you back with ${doctor.name}, the hotel's on-call doctor.` : `Dear ${w.guestName}, ${doctor.name} could not join our call.` },
      { type: "facts", rows: [["Doctor", `${doctor.name}, ${doctor.organisation}`], ["Next", `${doctor.name} calls you directly within minutes; our duty manager, ${CONTACTS.duty_manager.name}, is following up`]] },
      { type: "callout", tone: "warn", title: "If anything changes", text: safetyLine(p) },
    ],
    lines: [reason === "no_answer" ? `We tried to call you back with ${doctor.name}.` : `${doctor.name} could not join our call.`, `She will call you directly within minutes and our duty manager is following up.`, safetyLine(p)],
  });
  await engine.update(id, (x) => {
    x.data.dutyManager = { emailId: duty.email.id, teams: duty.teams, at: nowIso(), clock: hotelClock.hhmm(), unresolved: reason };
    engine.step(x, "doctor_call", { status: "failed", detail: `${text} · the duty manager is following up` });
    engine.step(x, "duty_manager", emailStep(duty.email, `${CONTACTS.duty_manager.name} alerted by email (urgent) · ${duty.said}`));
    engine.step(x, "guest_summary", { status: told.email || told.message ? "done" : "failed", detail: `Guest told ${doctor.name} calls directly: ${toldText(told)}` });
    Object.assign(x, { status: "needs_attention", statusText: `${text}: ${CONTACTS.duty_manager.name} is following up · Retry calls the guest again` });
  });
}

async function afterDoctorCall(engine, id, call) {
  const w = engine.get(id);
  const done = w.calls.find((c) => c.id === call.id);
  if (w.data.doctor && !w.data.doctor.hospitalAdvised && !w.data.doctor.visit) return unresolved(engine, id, "no_plan");
  if (w.data.doctor) return carryOn(engine, id);
  const joined = Boolean(done?.conference?.joinedClock);
  return unresolved(engine, id, done?.status === "failed" ? "no_answer" : joined ? "no_plan" : "doctor_missing");
}

/** An emergency: the duty manager is called at once, security alerted and the guest messaged; the AI never calls 999 itself. */
async function startEmergency(engine, released) {
  const id = released.id;
  await queueCall(engine, id, "duty_call");
  // What the guest has said since the mission was created (their room, who they are) is in the alert.
  const w = engine.get(id);
  const p = w.data.patient;
  const where = whereOf(w);
  const security = await engine.email(id, {
    agentKey: "operations",
    to: CONTACTS.security_desk,
    kind: "frontier_medical_emergency",
    subject: `EMERGENCY · ${where} · meet the ambulance at the main entrance`,
    heading: "Medical emergency: security now",
    subheading: `${w.guestName ?? "Caller not identified yet"} · ${where}`,
    blocks: [
      { type: "facts", rows: [["Where", where], ["Who", `${p.who}${w.guestName ? ` (${w.guestName})` : ""}`], ["Signs", signsText(w.data.signs)], ["Reported", w.data.symptoms], ["Caller", w.data.caller ?? w.guestName ?? "on the call"], ["Ambulance", "The guest was told to call 999 now"], ["Duty manager", `${CONTACTS.duty_manager.name} is being called`]] },
      { type: "callout", tone: "bad", title: "Now", text: "Send an officer with the first-aid kit to the room and one to the main entrance to meet the ambulance and bring the crew up. Keep the lift ready." },
    ],
  });
  const teams = await alertTeams(engine, id, { kicker: "Medical emergency", title: `${where.replace(/^r/, "R")} · ambulance expected`, subtitle: `${w.guestName ?? "Caller not identified yet"} · ${signsText(w.data.signs)}`, status: "Emergency", tone: "Attention", agent: "concierge", line: `The guest was told to call 999. ${CONTACTS.duty_manager.name} and security: go now and meet the ambulance at the main entrance.`, facts: [["Reported", w.data.symptoms]] });
  await engine.update(id, (x) => {
    x.data.security = { emailId: security.id, teams, where, at: nowIso(), clock: hotelClock.hhmm() };
    engine.step(x, "security", emailStep(security, `Security alerted by email: an officer to ${where}, one to meet the ambulance at the main entrance · ${teams == null ? "Teams is not set up here" : `Teams alert to ${teams} chat${teams === 1 ? "" : "s"}`}`));
  });
  // The room became known while the alert was going out: security hears it now.
  if (whereOf(engine.get(id)) !== where) await securityUpdate(engine, id);
  const told = await tellGuest(engine, id, {
    agentKey: "concierge",
    kind: "frontier_medical_emergency_guest",
    subject: "Call 999 now · help is on the way",
    heading: "Help is on the way",
    subheading: w.guestName ? `${w.guestName} · ${where}` : where,
    blocks: [
      { type: "callout", tone: "bad", title: "Call 999 now", text: "If you have not called 999 for an ambulance yet, please call now." },
      { type: "paragraph", text: `Our duty manager, ${CONTACTS.duty_manager.name}, and our security team are on their way to you and will meet the ambulance at the main entrance.` },
    ],
    lines: ["Please call 999 now for an ambulance if you have not already.", `Our duty manager, ${CONTACTS.duty_manager.name}, and security are on their way to you and will meet the ambulance at the main entrance.`],
  });
  await engine.update(id, (x) => engine.step(x, "guest_summary", { status: told.email || told.message ? "done" : "skipped", detail: told.email || told.message ? `Guest told to call 999 and that help is coming: ${toldText(told)}` : "No number or address to message: the guest was told on the conversation" }));
}

const whereOf = (w) => (w.data.room ? `room ${w.data.room}` : "location not known yet");
const updating = new Set();

/** Security (and Teams) hear where the emergency is, once it is known after the first alert. */
async function securityUpdate(engine, id) {
  if (updating.has(id)) return;
  updating.add(id);
  try {
    const w = engine.get(id);
    const where = whereOf(w);
    if (!w.data.security || w.data.security.where === where) return;
    const duty = w.data.dutyResponse?.onTheWay ? `${CONTACTS.duty_manager.name} is on the way${w.data.dutyResponse.etaMinutes ? ` (${w.data.dutyResponse.etaMinutes} min)` : ""}` : `${CONTACTS.duty_manager.name} is being called`;
    const email = await engine.email(id, {
      agentKey: "operations",
      to: CONTACTS.security_desk,
      kind: "frontier_medical_emergency",
      subject: `EMERGENCY UPDATE · ${where} · bring the ambulance crew up`,
      heading: `Medical emergency: it is ${where}`,
      subheading: `${w.guestName ?? "Caller not identified yet"} · ${where}`,
      blocks: [
        { type: "facts", rows: [["Where", where], ["Who", `${w.data.patient.who}${w.guestName ? ` (${w.guestName})` : ""}`], ["Signs", signsText(w.data.signs)], ["Duty manager", duty]] },
        { type: "callout", tone: "bad", title: "Now", text: `The officer with the first-aid kit goes to ${where}; the officer at the main entrance brings the ambulance crew up to ${where}.` },
      ],
    });
    const teams = await alertTeams(engine, id, { kicker: "Medical emergency · update", title: `${where.replace(/^r/, "R")} · ambulance expected`, subtitle: `${w.guestName ?? "Caller not identified yet"} · ${signsText(w.data.signs)}`, status: "Emergency", tone: "Attention", agent: "concierge", line: `Now known: ${where}. Security: bring the ambulance crew up to ${where}.`, facts: [["Reported", w.data.symptoms]] });
    await engine.update(id, (x) => {
      x.data.security = { ...x.data.security, where, updates: [...(x.data.security.updates ?? []), { where, emailId: email.id, teams, at: nowIso(), clock: hotelClock.hhmm() }] };
      const s = x.steps.find((st) => st.key === "security");
      if (s) s.detail = `${s.detail} · update at ${hotelClock.hhmm()}: ${where} (${email.id ? "email" : "email not sent"}${teams ? ` and Teams to ${teams} chat${teams === 1 ? "" : "s"}` : ""})`;
    });
  } finally {
    updating.delete(id);
  }
}

/**
 * More about an emergency already raised in this conversation (their room, who they are, more signs): it joins that
 * emergency, never a second one. When the room becomes known, security and Teams hear it; a guest identified after the
 * duty manager's call still gets tomorrow's wellbeing call. Returns the mission.
 */
export async function updateEmergency(engine, id, { guest = null, room = null, signs = [], symptoms = null, patient = null }) {
  const before = engine.get(id);
  const identified = guest && !before.guestId ? guest : null;
  const newRoom = before.data.room ? null : (guest?.booking?.roomNumber ?? clip(room, 12));
  const added = signs.filter((s) => !before.data.signs.includes(s));
  const more = clip(symptoms, 200);
  const changed = identified || newRoom || added.length || (more && !before.data.symptoms.includes(more));
  if (changed) {
    await engine.update(id, (x) => {
      if (identified) {
        Object.assign(x, { guestId: identified.id, guestName: identified.fullName });
        x.data.patient = patientOf(x.data.patientSaid ?? patient, identified);
      }
      if (newRoom) x.data.room = newRoom;
      if (added.length) x.data.signs = [...x.data.signs, ...added];
      if (more && !x.data.symptoms.includes(more)) x.data.symptoms = mergeSymptoms(x.data.symptoms, more);
      const said = [identified ? `identified as ${identified.fullName}` : null, newRoom ? `room ${newRoom}` : null, added.length ? `also ${signsText(added)}` : null].filter(Boolean);
      x.data.updates = [...(x.data.updates ?? []), { at: nowIso(), clock: hotelClock.hhmm(), room: newRoom, guest: identified?.fullName ?? null, signs: added }];
      const s = x.steps.find((st) => st.key === "report");
      if (s && said.length) s.detail = `${s.detail} · later: ${said.join(", ")}`;
    });
  }
  const latest = engine.get(id);
  if (latest.data.security && latest.data.security.where !== whereOf(latest)) await securityUpdate(engine, id);
  // Identified after the duty manager's call: the wellbeing call and the profile follow now.
  if (identified && latest.status === "completed" && !latest.data.followUp) await followUp(engine, id);
  return engine.get(id);
}

/** A fuller description replaces the first one (it usually repeats it); something new is added to it. */
export function mergeSymptoms(before, more) {
  const words = (text) => new Set(String(text).toLowerCase().match(/[\p{L}\p{N}.]{4,}/gu) ?? []);
  const old = [...words(before)];
  const now = words(more);
  const kept = old.filter((w) => now.has(w)).length;
  return clip(old.length && kept / old.length >= 0.6 ? more : `${before}; ${more}`, 300);
}

async function afterDutyCall(engine, id, call) {
  const w = engine.get(id);
  const r = w.data.dutyResponse;
  if (!r?.onTheWay) {
    await engine.update(id, (x) => {
      engine.step(x, "duty_call", { status: "failed", detail: call.status === "failed" ? `${CONTACTS.duty_manager.name} did not answer · security and Teams were alerted · retry` : `${CONTACTS.duty_manager.name} is not on the way · retry or call another manager` });
      Object.assign(x, { status: "needs_attention", statusText: "Emergency: the duty manager was not reached by phone · security was alerted · Retry calls again" });
    });
    return;
  }
  await followUp(engine, id);
  await engine.update(id, (x) => void Object.assign(x, { status: "completed", statusText: `Emergency: ${CONTACTS.duty_manager.name} with the guest in about ${r.etaMinutes ?? "a few"} min · security meets the ambulance` }));
}

export default {
  type: "frontier_medical",
  label: "Doctor on the call",
  lead: "concierge",
  steps: STEPS,

  title: (w) => `${w.data.emergency ? "Medical emergency" : "Doctor on the call"}${w.data.room ? ` · room ${w.data.room}` : ""}${w.guestName ? ` · ${w.guestName}` : ""}`,

  /**
   * `guest` (may be null in an emergency), the conversation and its channel, who is unwell, the symptoms and since when,
   * the emergency signs and, for an email, the number to call them on (the phone on file unless they gave another).
   */
  async create(engine, input) {
    guestOnly(input);
    const { guest = null, conversationId = null, channel = null } = input;
    const signs = input.signs ?? [];
    const emergency = signs.length > 0;
    const patient = patientOf(input.patient, guest);
    const room = guest?.booking.roomNumber ?? clip(input.room, 12);
    const callGuestOnFile = !emergency && channel === "email" ? (realPhone(input.callbackNumber) ?? realPhone(guest?.phone)) : null;
    const data = {
      conversationId,
      caller: toE164(input.caller) ?? null,
      patient,
      patientSaid: clip(input.patient, 80),
      symptoms: clip(input.symptoms, 300) ?? "unwell",
      since: clip(input.since, 80),
      signs,
      emergency,
      room,
      callGuestOnFile,
      firstContactAt: (conversationId && crm.getConversation(conversationId)?.startedAt) || nowIso(),
      doctor: null,
    };
    const report = `${patient.who}: ${data.symptoms}${data.since ? ` since ${data.since}` : ""} · ${room ? `room ${room}` : "room not known yet"}${channel ? ` · ${channelWord(channel)}` : ""}${emergency ? ` · EMERGENCY (${signsText(signs)}): told to call 999` : ""}`;
    return engine.create(
      { ...this, steps: emergency ? EMERGENCY_STEPS : STEPS },
      {
        guestId: guest?.id ?? null,
        guestName: guest?.fullName ?? null,
        // An emergency starts at once, while the guest may still be on the line; the doctor's call waits for the conversation to end.
        sourceConversationId: emergency ? null : conversationId,
        sourceChannel: channel,
        trigger: "conversation",
        data,
        steps: { report: { status: "done", detail: report } },
      },
    );
  },

  async onRelease(engine, w) {
    if (w.data.emergency) return startEmergency(engine, w);
    return queueCall(engine, w.id, "doctor_call");
  },

  /** After a restart nothing runs in the background; a call that ended at start-up may have started the rest again. */
  async recover(engine, w) {
    return isRunning(w.id);
  },

  calls: {
    doctor_call: {
      step: "doctor_call",
      title: (w) => `${AGENTS.concierge.name} calls ${w.guestName} back with ${DOCTOR().name}`,
      brief(w) {
        const guest = guestOf(w);
        const doctor = DOCTOR();
        const p = w.data.patient;
        const addressed = `${guest.title} ${guest.lastName}`;
        return {
          instructions: agentBrief({
            agent: AGENTS.concierge,
            contact: guestContact(guest),
            goal: `Connect ${w.guestName} with ${doctor.name}, the hotel's on-call doctor, on this call, so that the doctor can speak with them and decide what ${p.who} needs. Then arrange what the doctor decided.`,
            facts: [
              `${w.guestName} asked the hotel for a doctor${channelWord(w.sourceChannel) ? ` ${channelWord(w.sourceChannel)}` : ""}: ${p.who}, ${w.data.symptoms}${w.data.since ? `, since ${w.data.since}` : ""}. They are in ${roomText(w)}.`,
              `${doctor.name} (${doctor.role}, ${doctor.organisation}) is on call for the hotel: you can add her to this call.`,
              `If the doctor comes to the room: our security team meets her in the lobby and brings her up, housekeeping brings extra blankets and water, and the visit fee is ${qar(VISIT_FEE)}, which goes on the room bill only if the guest agrees.`,
              `If the doctor advises the emergency department: ${AGENTS.transport.name} has the hotel car ready at the main entrance (${hospitalFor(p).split(" (")[0]}).`,
            ],
            steps: [
              `Confirm you are speaking with ${addressed}, say you are calling back about ${p.self ? "how they are feeling" : p.you} and that you are bringing ${doctor.name} into this call now (do not ask whether they want it), then call add_to_call.`,
              `When ${addressOf(doctor.name)} joins, introduce her and the situation in one sentence ("${addressOf(doctor.name)}, ..."), then let the doctor speak with the guest. If the doctor asks the guest something and the guest does not answer, say "${addressed}," and repeat the question in a few words.`,
              "As soon as the doctor has decided (a room visit with her arrival time in minutes, or the emergency department), call record_doctor_plan with exactly what she decided.",
              `Thank ${addressOf(doctor.name)} by name and call remove_from_call.`,
              "Then confirm the plan with the guest in one or two sentences (who comes when, the security escort, blankets and water; or the hotel car to the hospital).",
              `For a room visit, ask whether the ${qar(VISIT_FEE)} visit fee may go on the room bill, and call record_doctor_plan again with only fee_consent.`,
              `Before you say goodbye, give the doctor's safety line: "${safetyLine(p)}" and say ${AGENTS.concierge.name} will check in tomorrow.`,
              `If ${addressOf(doctor.name)} does not join the call, apologise, tell the guest she will call them directly within minutes and that the duty manager is informed, then say goodbye.`,
            ],
            rules: [
              "You are not a doctor: never give medical advice, never name medicines or doses and never say what the illness might be. Leave every medical question to the doctor and record only what she decided.",
              `If anyone mentions an emergency sign (struggling to breathe, chest pain, unconscious or unresponsive, a seizure, severe bleeding, a severe allergic reaction, signs of a stroke), tell them to call 999 at once.`,
              `While three of you are on the call, begin every turn with the name of the person you are speaking to ("${addressOf(doctor.name)}, ..." or "${addressed}, ...").`,
            ],
          }),
          tools: [RECORD_DOCTOR_PLAN, ...conferenceTools(DOCTOR()), END_CALL],
        };
      },
      standIn(w) {
        const guest = guestOf(w);
        const p = w.data.patient;
        return standInBrief({
          contact: { ...guestContact(guest), role: `a guest staying in ${roomText(w)}` },
          intro: `You are ${w.guestName}, a guest staying in ${roomText(w)} at ${config.hotel.name} in Doha.`,
          greeting: `Hello, ${firstName(w.guestName)} speaking.`,
          situation: `Earlier you asked the hotel for a doctor because ${p.self ? "you are" : `${p.you} is`} unwell: ${w.data.symptoms}${w.data.since ? `, since ${w.data.since}` : ""}. Now the hotel's AI concierge calls you back.`,
          behaviour: "You are worried but calm. When the doctor asks, answer briefly: drinking a little water, no rash, breathing normally and awake; no medicine given yet. Accept the doctor's plan gratefully and say yes, the visit fee can go on the room bill.",
        });
      },
      conference(w) {
        const doctor = DOCTOR();
        const p = w.data.patient;
        return {
          contact: "oncall_doctor",
          standIn: standInBrief({
            contact: doctor,
            intro: `You are ${doctor.name}, an on-call physician with ${doctor.organisation} in Doha, covering ${config.hotel.name}.`,
            greeting: `${addressOf(doctor.name)} speaking.`,
            situation: `The hotel's AI concierge adds you to her call with ${w.guestName} in ${roomText(w)}: ${p.who}, ${w.data.symptoms}${w.data.since ? `, since ${w.data.since}` : ""}.`,
            behaviour: `Speak to the guest by name. Ask at most two short questions (for example whether ${p.pronoun === "they" ? "the patient is" : `${p.pronoun} is`} drinking, and whether there is any rash, trouble breathing or unusual drowsiness), then decide: you will come to the room, arriving in about 35 minutes. Give the general safety line once: if breathing changes or ${p.pronoun === "they" ? "they become" : `${p.pronoun} becomes`} drowsy, call 999 at once. Never name medicines or doses and never give a diagnosis over the phone. Only answer when you are addressed by name, in one or two short sentences.`,
          }),
        };
      },
      tools: {
        async record_doctor_plan(engine, w, call, args) {
          const latest = engine.get(w.id);
          const current = latest.data.doctor;
          const conference = latest.calls.find((c) => c.id === call.id)?.conference;
          const onlyConsent = typeof args.fee_consent === "boolean" && args.visit == null && args.hospital_advised == null && args.eta_minutes == null;
          if (onlyConsent && !current) return { output: { error: "Record the doctor's decision first (visit and arrival time, or the emergency department)." }, label: "Doctor's plan needed first" };
          if (!onlyConsent && !conference?.joinedClock) return { output: { error: `${DOCTOR().name} has not joined the call yet: add her with add_to_call and let her decide. Record only what she decides.` }, label: "The doctor has not joined yet" };
          const hospital = onlyConsent ? Boolean(current.hospitalAdvised) : args.hospital_advised === true;
          const visit = onlyConsent ? Boolean(current.visit) : !hospital && args.visit !== false;
          const eta = onlyConsent ? current.etaMinutes : Math.round(Number(args.eta_minutes));
          if (visit && !(eta >= 5 && eta <= 240)) return { output: { error: "Ask the doctor how many minutes until she reaches the room, then record it." }, label: "Doctor's plan needs her arrival time" };
          if (!visit && !hospital) return { output: { error: "Record what the doctor decided: a room visit with her arrival time, or the emergency department." }, label: "Doctor's plan not clear yet" };
          const notes = onlyConsent ? current.notes : clip(args.notes, 200);
          const plan = {
            ...(current ?? {}),
            visit,
            hospitalAdvised: hospital,
            hospital: hospital ? hospitalFor(latest.data.patient) : null,
            etaMinutes: visit ? eta : null,
            arriveBy: visit ? (onlyConsent ? current.arriveBy : hhmm(hotelClock.minutes() + eta)) : null,
            notes: notes && MEDICINE.test(notes) ? null : notes,
            feeConsent: typeof args.fee_consent === "boolean" ? args.fee_consent : (current?.feeConsent ?? null),
            joinedAt: conference?.joinedAt ?? current?.joinedAt ?? null,
            joinedClock: conference?.joinedClock ?? current?.joinedClock ?? null,
            recordedAt: current?.recordedAt ?? nowIso(),
            clock: current?.clock ?? hotelClock.hhmm(),
          };
          await engine.update(w.id, (x) => {
            x.data.doctor = plan;
            const first = x.data.firstContactAt ?? x.createdAt;
            const minutes = minutesBetween(first, plan.joinedAt);
            const seconds = plan.joinedAt ? Math.max(0, Math.round((Date.parse(plan.joinedAt) - Date.parse(first)) / 1000)) : null;
            x.data.kpi = { firstContactAt: first, doctorOnLineAt: plan.joinedAt, doctorOnLineClock: plan.joinedClock, minutes, seconds, text: seconds == null ? null : seconds < 60 ? `${seconds} s` : `${Math.round(seconds / 60)} min` };
            const what = hospital ? `advised the emergency department (${plan.hospital.split(" (")[0]})` : `room visit, arriving in ${plan.etaMinutes} min (by ${plan.arriveBy})`;
            engine.step(x, "doctor_call", { status: "done", detail: `${DOCTOR().name} joined at ${plan.joinedClock ?? "?"}${x.data.kpi.text ? ` (${x.data.kpi.text} after the first message)` : ""} · decided: ${what}${plan.feeConsent != null ? ` · visit fee ${plan.feeConsent ? "agreed" : "not agreed"}` : ""}` });
            x.statusText = hospital ? `${DOCTOR().name} advised the emergency department` : `${DOCTOR().name} arrives at ${plan.arriveBy}`;
          });
          const partnerOn = conference?.state === "connected";
          return {
            output: {
              ok: true,
              next: onlyConsent
                ? `Thank them, give the safety line ("${safetyLine(latest.data.patient)}"), say ${AGENTS.concierge.name} will check in tomorrow, say goodbye and call end_call.`
                : `${partnerOn ? `Thank ${addressOf(DOCTOR().name)} and call remove_from_call. Then ` : ""}confirm the plan with the guest${visit ? `, ask whether the ${qar(VISIT_FEE)} visit fee may go on the room bill and record fee_consent` : ""}. Never add medical advice of your own.`,
            },
            label: hospital ? "Doctor advised the emergency department" : `Doctor's visit at ${plan.arriveBy}`,
            detail: onlyConsent ? `Visit fee ${plan.feeConsent ? "agreed" : "not agreed"}` : (plan.notes ?? null),
            crm: true,
          };
        },
      },
      // What follows the doctor's decision may wait for a person (the late check-out, the fee): the end of the call does not.
      after: (engine, w, call) => inBackground(engine, w.id, "could not continue after the doctor's call", () => afterDoctorCall(engine, w.id, call)),
    },

    duty_call: {
      step: "duty_call",
      title: () => `${AGENTS.concierge.name} calls ${CONTACTS.duty_manager.name} (${CONTACTS.duty_manager.role}): emergency`,
      brief(w) {
        const p = w.data.patient;
        return {
          instructions: agentBrief({
            agent: AGENTS.concierge,
            contact: CONTACTS.duty_manager,
            goal: "Get the duty manager to the guest at once with security, and someone to meet the ambulance at the main entrance.",
            facts: [
              `A medical emergency: ${p.who}, ${w.data.symptoms} (${signsText(w.data.signs)}).`,
              w.data.room ? `${w.guestName ?? "The guest"}, ${roomText(w)}.` : `The caller is not identified yet${w.data.caller ? ` (calling from ${w.data.caller})` : ""}; the room is not known yet.`,
              "The guest was told to call 999 for an ambulance now. You never call 999 yourself.",
              "Security has been alerted by email to send an officer to the room and one to the main entrance.",
            ],
            steps: [
              "Say at once that it is an emergency and give the place and what is happening in one turn.",
              "Ask them to go now with security and the first-aid kit, and to have someone meet the ambulance at the main entrance and bring the crew up.",
              "Ask how many minutes until they are with the guest, then call record_duty_response.",
            ],
            rules: ["Never give medical advice and never name medicines.", "Be brief: every second counts."],
          }),
          tools: [RECORD_DUTY_RESPONSE, END_CALL],
        };
      },
      standIn(w) {
        return standInBrief({
          contact: CONTACTS.duty_manager,
          greeting: `${firstName(CONTACTS.duty_manager.name)}, duty manager.`,
          situation: `The hotel's AI concierge calls you about a medical emergency${w.data.room ? ` in ${roomText(w)}` : ""}.`,
          behaviour: "Take it seriously and act fast: say you are going now with a security officer and the first-aid kit, that the doorman meets the ambulance at the main entrance, and that you are with the guest in about 3 minutes.",
        });
      },
      tools: {
        async record_duty_response(engine, w, call, args) {
          const eta = Math.round(Number(args.eta_minutes));
          await engine.update(w.id, (x) => {
            x.data.dutyResponse = { onTheWay: args.on_the_way === true, etaMinutes: eta > 0 && eta < 120 ? eta : null, notes: clip(args.notes, 200), at: nowIso(), clock: hotelClock.hhmm() };
            const r = x.data.dutyResponse;
            engine.step(x, "duty_call", { status: r.onTheWay ? "done" : "failed", detail: r.onTheWay ? `${CONTACTS.duty_manager.name} on the way${r.etaMinutes ? ` · with the guest in ${r.etaMinutes} min` : ""}${r.notes ? ` · ${r.notes}` : ""}` : `${CONTACTS.duty_manager.name} cannot go${r.notes ? `: ${r.notes}` : ""}` });
          });
          return { output: { ok: true, next: "Thank them, say goodbye and call end_call." }, label: args.on_the_way ? "Duty manager on the way" : "Duty manager cannot go", detail: args.notes ?? null, crm: true };
        },
      },
      after: (engine, w, call) => afterDutyCall(engine, w.id, call),
    },
  },

  /** No answer or no doctor: the concierge calls the guest again (an emergency's duty manager call is placed again). */
  async retry(engine, w) {
    if (w.status !== "needs_attention" || w.hold) return null;
    if (w.data.emergency) {
      if (w.data.dutyResponse?.onTheWay) return null;
      await queueCall(engine, w.id, "duty_call");
      return engine.get(w.id);
    }
    if (w.data.doctor?.visit || w.data.doctor?.hospitalAdvised) return null;
    await queueCall(engine, w.id, "doctor_call");
    return engine.get(w.id);
  },
};
