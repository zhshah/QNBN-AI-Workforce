import { config } from "../../config.js";
import { crm, hotelToday } from "../../crm.js";
import { hhmm, hotelClock, parseTime } from "../../clock.js";
import { agentAccess } from "../../agent-access.js";
import { AGENTS, CONTACTS } from "../../personas.js";
import { addDays, agentBrief, clip, conferenceTools, dateLabel, emailStep, END_CALL, firstName, newId, nowIso, plural, standInBrief } from "../common.js";
import { askPerson, guestOnly, inBackground, isRunning, qar, tellGuest, toldText } from "./common.js";
import { ASSUMPTIONS } from "../../mission-value.js";

/**
 * Frontier story 3, "Sunset surprise on the bay": the concierge prices a special-occasion package on the server (a quote
 * bound to the conversation and the guest, valid 30 minutes) and books it only after the guest's own explicit yes. The
 * transport agent calls the dhow charter and brings the florist into the same call, finance's partner orders go to the
 * designated approver, the photographer is booked by email, the kitchen, housekeeping and the front office prepare the
 * in-house parts, and the guest (only the guest: it is a surprise) gets the itinerary.
 */

export const QUOTE_MINUTES = 30;
// The hotel's margin on partner services (included in their prices): what the hotel keeps of what the guest pays them.
// The hotel's margin on partners' prices (Admin › AI value & ROI), read where it is used.
const SUNSET = "17:30";
const CRUISE_MINUTES = 120;
const PREPARE_MINUTES = 120;
const LAST_RETURN = 23 * 60;
const quotes = new Map();

const CATALOGUE = {
  dhow: { label: "Private dhow, 2 hours", partner: "dhow_partner", price: (people) => (people <= 8 ? 6500 : 9500), includes: "a traditional wooden dhow with its captain and crew, two hours along the Corniche, soft drinks on board" },
  flowers: { label: "Floral styling on board", partner: "florist", price: () => 2800, includes: "white and blush roses and orchids dressing the deck and the dinner table" },
  photographer: { label: "Photographer, 2 hours", partner: "photographer", price: () => 2400, includes: "two hours on board, about 60 edited photos delivered within 48 hours" },
  dinner: { label: "Chef's dinner on board", inHouse: true, price: (people) => 950 * people, includes: "three courses by the hotel's chef (seafood or vegetarian options), served on board with mocktails and an anniversary cake" },
  limousine: { label: "Limousine to the marina and back", inHouse: true, price: () => 450, includes: "the hotel's limousine from the main entrance to the marina and back" },
  suite: { label: "Room surprise: rose petals, candles and a cake", inHouse: true, price: () => 900, includes: "rose petals, candles and a cake set up in the room while the guests are out" },
};
// Ways to bring a package within the budget, in order (what the guest asked for by name is kept longest).
const TRIMS = [
  { key: "flowers", wished: /flower|rose|floral|bouquet/i, to: { label: "A signature bouquet on board", price: () => 1200, includes: "a hand-tied bouquet of roses waiting on board" } },
  { key: "photographer", wished: /photo|picture|camera/i, to: null },
  { key: "dinner", wished: /dinner|dine|meal|food/i, to: { label: "Canapés and a cake on board", price: (people) => 380 * people, includes: "the chef's canapés and an anniversary cake served on board with mocktails" } },
  { key: "limousine", wished: /limo|car|chauffeur/i, to: null },
  { key: "suite", wished: /suite|petal|cake|room/i, to: null },
];

// The guest's own words: an explicit yes, without a "but", a change or a hesitation.
const YES = /\b(yes|yeah|yep|yup|sure|ok|okay|alright|all right|go ahead|book it|book that|book this|please book|let'?s do it|let'?s book|do it|confirm|confirmed|i confirm|i accept|accepted|accept it|agree|agreed|deal|proceed|go for it|sounds (good|great|perfect|lovely|wonderful|amazing)|perfect|absolutely|definitely|of course|that'?s (fine|great|perfect)|please do)\b|(^|[\s،,.!])(نعم|أيوه|ايوه|أكيد|اكيد|تمام|موافق|موافقة|احجز|احجزي|ماشي|يلا)([\s،,.!]|$)/i;
const NO = /\b(no|not|don'?t|do not|never|wait|hold on|hang on|later|maybe|perhaps|unsure|think about|too (much|expensive|pricey)|cheaper|change|instead|without|except|but|reduce|lower|cancel|stop|rather|hmm|let me)\b|(^|[\s،,.!])(لا|لأ|مش|مو|انتظر|بعدين|لكن)([\s،,.!]|$)/i;
const HARMLESS = /\b(no problem|no worries|not a problem|why not|no doubt)\b/gi;
// A question is never a decision, whatever else it says ("Can you confirm the photographer is included?"): a question
// mark, or a sentence that opens like one (after a "yes," or an "ok," in front of it).
const OPENER = /^(yes|yeah|yep|ok|okay|alright|all right|sure|great|perfect|lovely|wonderful|thanks|thank you|please|and|so|well|oh|hi|hello|نعم|طيب|تمام|يعني)(?=[\s,،:!-])[\s,،:!-]*/;
const INTERROGATIVE =
  /^(?:(?:what|when|where|how|which|who|whom|whose|why)\b(?!\s+an?\s)|(?:can|could|would|will|is|are|am|was|were|does|did|shall|should|may|might|has|have|had|isn'?t|aren'?t|wasn'?t|won'?t|wouldn'?t|couldn'?t|can'?t|doesn'?t|didn'?t)\s+(?:you|we|i|it|there|this|that|these|those|the|they|he|she|my|our|your|someone|anyone|anybody|somebody|one)\b|(?:do|don'?t)\s+(?:you|we|i|they|the|my|our|your|these|those|someone|anyone)\b|(?:هل|متى|كيف|ماذا|ما|أين|اين|لماذا|ليش|كم|بكم|ممكن)(?:\s|$))/;
const EXCLAMATION = /^(?:what an? |how (?:lovely|nice|wonderful|great|amazing|perfect|kind|sweet|beautiful|exciting|fantastic|romantic|thoughtful)\b)/;

/** Whether the guest's words ask something: a question mark, or a sentence that opens as a question. */
export function asksSomething(text) {
  const t = String(text ?? "").toLowerCase().replace(/[’‘`´]/g, "'");
  if (/[?؟]/.test(t)) return true;
  return t.split(/[.!;\n]+/).some((part) => {
    let s = part.trim();
    for (let before = null; before !== s; ) {
      before = s;
      s = s.replace(OPENER, "").trim();
    }
    return !EXCLAMATION.test(s) && INTERROGATIVE.test(s);
  });
}

/** Whether a guest's message is an explicit acceptance (any language the guest wrote; the model's words never count). */
export function explicitYes(text) {
  const t = String(text ?? "").toLowerCase().replace(/[’‘`´]/g, "'").replace(HARMLESS, " ").trim();
  if (!t || NO.test(t) || asksSomething(t)) return false;
  return YES.test(t);
}

/** The guest's last line after `at`, once it is written down (a phone line's transcription can lag a moment). */
export async function guestReplyAfter(heard, at, { waitMs = 4000 } = {}) {
  const deadline = Date.now() + waitMs;
  for (;;) {
    const after = heard().filter((e) => e.at > at);
    const last = after.at(-1) ?? null;
    if (!last || last.text || Date.now() > deadline) return last?.text ? last : null;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
}

const sumOf = (components) => components.reduce((s, c) => s + c.price, 0);

/** A package priced on the server: every part and its price, within the budget when it can be. */
export function makeQuote({ conversationId, guestId, occasion, date, time, people, budget, wishes }) {
  for (const [id, q] of quotes) if (Date.now() - Date.parse(q.createdAt) > 3 * 3_600_000) quotes.delete(id);
  const count = Math.min(20, Math.max(1, Math.round(Number(people) || 2)));
  const wanted = String(wishes ?? "");
  let components = Object.entries(CATALOGUE).map(([key, c]) => ({ key, label: c.label, price: c.price(count), partner: c.partner ?? null, inHouse: Boolean(c.inHouse), includes: c.includes }));
  const limit = Number(budget) > 0 ? Math.round(Number(budget)) : null;
  for (const trim of TRIMS) {
    if (!limit || sumOf(components) <= limit) break;
    if (trim.wished.test(wanted)) continue;
    components = trim.to ? components.map((c) => (c.key === trim.key ? { ...c, label: trim.to.label, price: trim.to.price(count), includes: trim.to.includes } : c)) : components.filter((c) => c.key !== trim.key);
  }
  const wantedAt = parseTime(time) ?? parseTime(SUNSET) - 30;
  // The partners need two hours to prepare the boat: when the time asked for today is too soon, the cruise sails later
  // this evening (back by 23:00), or tomorrow at the time asked for.
  const today = hotelToday();
  let day = date ?? today;
  let boardingAt = wantedAt;
  let change = null;
  if (day === today) {
    const earliest = Math.ceil((hotelClock.minutes() + PREPARE_MINUTES) / 30) * 30;
    if (wantedAt < earliest && earliest + CRUISE_MINUTES <= LAST_RETURN) [boardingAt, change] = [earliest, "later"];
    else if (wantedAt < earliest) [day, change] = [addDays(day, 1), "tomorrow"];
  }
  const boarding = hhmm(boardingAt);
  const quote = {
    id: `Q-${newId("", 3).slice(1)}`,
    conversationId,
    guestId,
    occasion: clip(occasion, 60) ?? "special occasion",
    date: day,
    change,
    asked: hhmm(wantedAt),
    boarding,
    returnBy: hhmm(parseTime(boarding) + CRUISE_MINUTES),
    people: count,
    budget: limit,
    wishes: clip(wishes, 200),
    components,
    total: sumOf(components),
    createdAt: nowIso(),
    clock: hotelClock.hhmm(),
    validUntil: new Date(Date.now() + QUOTE_MINUTES * 60_000).toISOString(),
    validClock: hhmm(hotelClock.minutes() + QUOTE_MINUTES),
    booked: null,
  };
  quote.overBudget = Boolean(limit && quote.total > limit);
  quotes.set(quote.id, quote);
  return quote;
}

export const quoteById = (id) => quotes.get(String(id ?? "").trim().toUpperCase()) ?? null;
/** Ends a quote early: it can no longer be booked (one that cannot be arranged, and tests of the expiry rule). */
export const expireQuote = (id) => {
  const q = quoteById(id);
  if (q) q.validUntil = new Date(Date.now() - 1000).toISOString();
  return q;
};

/**
 * Only the conversation's latest quote can be booked: a new quote presented to the guest, or a booking, retires the
 * conversation's other quotes that are not booked (a later "yes" can never book an older price).
 */
export function replaceOthers(conversationId, keepId) {
  for (const q of quotes.values()) {
    if (q.conversationId !== conversationId || q.id === keepId || q.booked || q.replacedBy) continue;
    q.replacedBy = keepId;
    q.validUntil = new Date(Date.now() - 1000).toISOString();
  }
}

/** Why a quote cannot be booked by this conversation now, or null. */
export function quoteProblem(quote, { conversationId, guestId }) {
  if (!quote) return "unknown";
  if (quote.conversationId !== conversationId || quote.guestId !== guestId) return "elsewhere";
  if (quote.replacedBy) return "replaced";
  if (quote.booked) return "booked";
  if (Date.parse(quote.validUntil) < Date.now()) return "expired";
  return null;
}

/**
 * The guest's special occasion already booked from this conversation (or by the same guest in the last two hours), in
 * any state but cancelled or rejected: a second "yes" changes that booking (before it starts) or goes to a colleague,
 * never books and charges twice.
 */
export function bookedOccasion(list, { conversationId = null, guestId = null }) {
  const recent = Date.now() - 2 * 3_600_000;
  const sameTalk = (w) => conversationId && (w.sourceConversationId === conversationId || w.data?.conversationId === conversationId);
  const sameGuest = (w) => guestId && w.guestId === guestId && Date.parse(w.createdAt) > recent;
  return list.find((w) => w.type === "frontier_occasion" && !["cancelled", "rejected"].includes(w.status) && (sameTalk(w) || sameGuest(w))) ?? null;
}

/** The report step's line for an accepted quote. */
export const acceptedText = (quote, acceptance) => `Quote ${quote.id} accepted (“${clip(acceptance?.text, 80)}”): ${qar(quote.total)} for ${listText(quote.components)} · ${dateLabel(quote.date)} from ${quote.boarding}`;

/** What the hotel earns: its own services in full, and its margin on the partners'. */
export function occasionRevenue(components) {
  const inHouse = components.filter((c) => c.inHouse).reduce((s, c) => s + c.price, 0);
  const partners = components.filter((c) => c.partner).reduce((s, c) => s + c.price, 0);
  return { inHouse, partners, margin: Math.round(partners * partnerMargin()), total: inHouse + Math.round(partners * partnerMargin()) };
}

const STEPS = [
  { key: "report", actor: "concierge", title: "Guest accepts the package" },
  { key: "partners_call", actor: "transport", title: "Dhow and florist agree the boat on one call" },
  { key: "approval", actor: "finance", title: "Designated approver approves the partner orders" },
  { key: "photographer", actor: "concierge", title: "Book the photographer" },
  { key: "in_house", actor: "operations", title: "Dinner on board, the car and the room surprise" },
  { key: "itinerary", actor: "concierge", title: "Itinerary to the guest" },
  { key: "charge", actor: "finance", title: "Package on the room bill" },
  { key: "booking", actor: "booking", title: "Log it on the guest's profile" },
];

const RECORD_BOAT_PLAN = {
  type: "function",
  name: "record_boat_plan",
  description: "Record what the dhow charter and the florist agreed, once all three of you have settled it (before you take the florist off the call).",
  parameters: {
    type: "object",
    properties: {
      boat: { type: "string", description: "The boat, e.g. the dhow's name." },
      berth: { type: "string", description: "Where the guests board." },
      florist_access: { type: "string", description: "When the florist can dress the boat, e.g. 15:30 to 16:30." },
      boarding_time: { type: "string", description: "Boarding time, 24-hour HH:MM." },
      notes: { type: "string", description: "Anything else agreed (colours, the cake, the photographer), in English." },
    },
    required: ["boat", "berth", "florist_access", "boarding_time"],
  },
};

const guestOf = (w) => crm.get(w.guestId);
const partnersOf = (w) => w.data.quote.components.filter((c) => c.partner);
const has = (w, key) => w.data.quote.components.some((c) => c.key === key);
const net = (price) => Math.round(price * (1 - partnerMargin()));
const listText = (components) => components.map((c) => c.label.charAt(0).toLowerCase() + c.label.slice(1)).join(", ");

function queuePartnersCall(engine, id) {
  return engine.update(id, (x) => {
    engine.addCall(x, { purpose: "partners_call", agent: "transport", contact: "dhow_partner", status: "queued" });
    Object.assign(x, { status: "waiting_call", statusText: `${AGENTS.transport.name} calls ${CONTACTS.dhow_partner.organisation} and adds ${CONTACTS.florist.organisation}` });
    engine.step(x, "partners_call", { status: "waiting", detail: `Ready: ${AGENTS.transport.name} calls ${CONTACTS.dhow_partner.name} (${CONTACTS.dhow_partner.organisation}) and brings ${CONTACTS.florist.name} (${CONTACTS.florist.organisation}) into the call` });
  });
}

/** The partners' orders (at cost: the guest's price less the hotel's margin) go to the designated purchases approver above the finance agent's limit. */
async function approveOrders(engine, id) {
  const w = engine.get(id);
  const q = w.data.quote;
  const orders = partnersOf(w).map((c) => ({ number: `PO-${new Date().getFullYear()}-${newId("", 3).slice(1)}`, key: c.key, partner: c.partner, vendor: CONTACTS[c.partner]?.organisation ?? c.partner, description: c.label, total: net(c.price) }));
  const total = orders.reduce((s, o) => s + o.total, 0);
  await engine.update(id, (x) => {
    x.data.orders = orders.map((o) => ({ ...o, status: "draft" }));
    engine.step(x, "approval", { status: "running", detail: `${plural(orders.length, "partner order")} · ${qar(total)} at cost: checking ${AGENTS.finance.name}'s approval limit` });
  });
  const verdict = agentAccess.decide("finance", "po.approve", { amount: total });
  if (verdict.mode === "allow") {
    await engine.update(id, (x) => {
      x.data.orders = x.data.orders.map((o) => ({ ...o, status: "approved" }));
      engine.step(x, "approval", { status: "done", detail: `${qar(total)} within ${AGENTS.finance.name}'s own limit: approved` });
    });
    return true;
  }
  const plan = w.data.boatPlan;
  const decision = await askPerson(engine, id, {
    step: "approval",
    agent: "finance",
    op: "po.approve",
    approvalType: "purchases",
    what: `approve ${plural(orders.length, "partner order")} for ${w.guestName}'s ${q.occasion} (${qar(total)})`,
    amount: total,
    detail: verdict.reason ?? "Above the finance agent's approval limit",
    card: {
      kicker: "Partner orders approval",
      title: `${w.guestName} · ${q.occasion} · ${qar(total)}`,
      subtitle: `${plural(orders.length, "order")} · ${w.id}`,
      ask: `Asks you to approve the partner orders for a guest's ${q.occasion} the guest has accepted`,
      askSub: `The guest accepted ${qar(q.total)} at ${q.clock}; the hotel keeps ${qar(occasionRevenue(q.components).total)}`,
      facts: [
        ...orders.map((o) => [o.vendor, `${o.number} · ${o.description} · ${qar(o.total)}`]),
        ["Boat", plan ? `${plan.boat} · ${plan.berth} · boarding ${plan.boardingTime}` : null],
        ["Guest pays", `${qar(q.total)} on the room bill (accepted)`],
        ["Hotel revenue", `${qar(occasionRevenue(q.components).total)}: in-house ${qar(occasionRevenue(q.components).inHouse)} + ${Math.round(partnerMargin() * 100)}% of the partners' ${qar(occasionRevenue(q.components).partners)}`],
      ],
      checks: [
        { ok: false, label: `${AGENTS.finance.name}'s approval limit`, detail: verdict.reason ?? "Above her limit" },
        { ok: true, label: "Guest's acceptance", detail: `An explicit yes to ${qar(q.total)} in the conversation` },
      ],
      why: "The guest accepted the package: the partners need confirmed orders to hold the boat, the flowers and the photographer.",
    },
  });
  if (decision.cancelled) return null;
  await engine.update(id, (x) => void (x.data.orders = x.data.orders.map((o) => ({ ...o, status: decision.approved ? "approved" : decision.timedOut ? "timed_out" : "rejected" }))));
  return decision.approved;
}

/** The orders were not approved: a person takes it over and the guest hears (once) that a colleague will call. */
async function notApproved(engine, id) {
  const w = engine.get(id);
  const last = w.data.approvals?.at(-1);
  const already = (w.data.sent ?? []).some((m) => m.kind === "frontier_occasion_hold");
  const told = already
    ? null
    : await tellGuest(engine, id, {
        agentKey: "concierge",
        kind: "frontier_occasion_hold",
        subject: `Your ${w.data.quote.occasion}: a colleague will call you`,
        heading: "A colleague will call you",
        subheading: `${w.guestName} · ${dateLabel(w.data.quote.date)}`,
        blocks: [{ type: "paragraph", text: `Dear ${w.guestName}, thank you for choosing your ${w.data.quote.occasion} with us. A colleague from our concierge team will call you shortly to confirm the final details. Nothing is charged until then.` }],
        lines: [`Thank you for choosing your ${w.data.quote.occasion} with us.`, "A colleague from our concierge team will call you shortly to confirm the final details; nothing is charged until then."],
      });
  await engine.update(id, (x) => {
    for (const key of ["photographer", "in_house", "charge", "booking"]) engine.step(x, key, { status: "skipped", detail: "Waiting for the partner orders' approval" });
    if (told) engine.step(x, "itinerary", { status: "done", detail: `Guest told a colleague will call: ${toldText(told)}` });
    Object.assign(x, { status: "needs_attention", statusText: `Partner orders ${last?.timedOut ? "not decided in time" : `rejected by ${last?.by ?? "the approver"}`}: a colleague calls the guest · Retry asks again` });
  });
}

async function bookPhotographer(engine, id) {
  const w = engine.get(id);
  if (!has(w, "photographer")) return engine.update(id, (x) => engine.step(x, "photographer", { status: "skipped", detail: "Not in the package" }));
  const q = w.data.quote;
  const plan = w.data.boatPlan;
  const order = w.data.orders.find((o) => o.key === "photographer");
  const photographer = CONTACTS.photographer;
  const email = await engine.email(id, {
    agentKey: "concierge",
    to: photographer,
    kind: "frontier_po",
    subject: `Booking ${order.number} · ${q.occasion} on a private dhow · ${dateLabel(q.date)} ${plan.boardingTime}`,
    heading: `Photographer booking ${order.number}`,
    subheading: `${photographer.organisation} · ${qar(order.total)}`,
    blocks: [
      { type: "paragraph", text: `Hello ${firstName(photographer.name)}, please photograph a couple's ${q.occasion} on a private dhow.` },
      { type: "facts", rows: [["When", `${dateLabel(q.date)}, at the berth by ${hhmm(parseTime(plan.boardingTime) - 15)}; the cruise is ${plan.boardingTime} to ${q.returnBy}`], ["Where", `${plan.boat} · ${plan.berth}`], ["Guests", `${w.guestName} and partner (${plural(q.people, "guest")})`], ["Shots", "Boarding, the dressed boat, sunset portraits, dinner on board"], ["Please", "It is a surprise: be discreet and contact only the hotel, never the guests"]] },
      { type: "lines", rows: [{ description: order.description, quantity: 1, unitPrice: order.total }], total: order.total },
    ],
  });
  await engine.update(id, (x) => engine.step(x, "photographer", emailStep(email, `${photographer.organisation} booked by email (${order.number}, ${qar(order.total)}) · at the berth by ${hhmm(parseTime(plan.boardingTime) - 15)}`)));
}

async function inHouse(engine, id) {
  const w = engine.get(id);
  const q = w.data.quote;
  const plan = w.data.boatPlan;
  const guest = guestOf(w);
  const room = guest?.booking?.roomNumber;
  const ticket = `ST-${newId("", 3).slice(1)}`;
  const dinner = q.components.find((c) => c.key === "dinner");
  const sent = [];
  if (dinner) {
    sent.push(
      await engine.email(id, {
        agentKey: "operations",
        to: CONTACTS.fnb_team,
        kind: "service_ticket",
        subject: `Service ticket ${ticket} · ${dinner.label} · ${plan.boat} ${plan.boardingTime}`,
        heading: `Service ticket ${ticket}`,
        subheading: "Food & Beverage · special occasion",
        blocks: [{ type: "facts", rows: [["What", `${dinner.label} for ${plural(q.people, "guest")}`], ["Deliver to", `${plan.boat}, ${plan.berth}, by ${hhmm(parseTime(plan.boardingTime) - 20)}`], ["Occasion", `${w.guestName}'s ${q.occasion} (a surprise)`], ["Notes", q.wishes]] }],
      }),
    );
  }
  if (has(w, "suite")) {
    sent.push(
      await engine.email(id, {
        agentKey: "operations",
        to: CONTACTS.housekeeping_supervisor,
        kind: "service_ticket",
        subject: `Service ticket ${ticket}-S · room surprise ${room ? `room ${room}` : ""} ready by ${q.returnBy}`,
        heading: `Room surprise ${ticket}-S`,
        subheading: `Housekeeping · ready by ${q.returnBy}`,
        blocks: [{ type: "facts", rows: [["Room", room ?? "the guest's room"], ["Ready by", `${q.returnBy} (they return from the dhow)`], ["Set up", "Rose petals, candles and an anniversary cake"], ["Discreet", "Set it up while the guests are out; it is a surprise"]] }],
      }),
    );
  }
  if (has(w, "limousine")) {
    sent.push(
      await engine.email(id, {
        agentKey: "operations",
        to: CONTACTS.front_office_manager,
        kind: "service_ticket",
        subject: `Hotel limousine · ${hhmm(parseTime(plan.boardingTime) - 30)} to ${plan.berth} and back at ${q.returnBy}`,
        heading: "Hotel limousine for a special occasion",
        subheading: `${w.guestName} · ${dateLabel(q.date)}`,
        blocks: [{ type: "facts", rows: [["Pick up", `Main entrance at ${hhmm(parseTime(plan.boardingTime) - 30)}`], ["To", `${plan.boat}, ${plan.berth}`], ["Back", `From the berth at ${q.returnBy} to the hotel`], ["Guests", w.guestName]] }],
      }),
    );
  }
  // A guest who leaves today keeps the room for the surprise (part of the package).
  const keep = q.date === hotelToday() && guest?.booking?.checkOut === hotelToday() && guest.booking.status === "CheckedIn" && has(w, "suite");
  if (keep) {
    await crm.update(guest.id, (g) => void (g.booking.lateCheckout = { time: "23:00", status: "confirmed", complimentary: true, reason: `${q.occasion}: the room surprise`, source: "AI agent (special occasion)", missionId: id, at: nowIso() }), `${AGENTS.operations.name} (AI operations agent)`);
  }
  await engine.update(id, (x) => {
    x.data.inHouse = { ticket, emails: sent.map((e) => e.id), lateCheckout: keep ? "23:00" : null };
    const failed = sent.find((e) => e.status === "failed" || e.blocked);
    engine.step(x, "in_house", failed ? { status: "failed", detail: `Not sent: ${failed.reason ?? "email error"}`, ...(failed.blocked ? { blocked: true } : {}) } : { status: "done", detail: [dinner && `${dinner.label} to the berth by ${hhmm(parseTime(plan.boardingTime) - 20)} (kitchen)`, has(x, "suite") && `room surprise ready by ${q.returnBy} (housekeeping)`, has(x, "limousine") && `limousine at ${hhmm(parseTime(plan.boardingTime) - 30)} (front office)`, keep && "room kept until 23:00"].filter(Boolean).join(" · ") });
  });
}

async function itinerary(engine, id) {
  const w = engine.get(id);
  const q = w.data.quote;
  const plan = w.data.boatPlan;
  const pick = has(w, "limousine") ? hhmm(parseTime(plan.boardingTime) - 30) : null;
  const onBoard = q.components.filter((c) => ["flowers", "dinner"].includes(c.key));
  const told = await tellGuest(engine, id, {
    agentKey: "concierge",
    kind: "frontier_occasion_itinerary",
    subject: `Your ${q.occasion} on the bay, ${dateLabel(q.date)}`,
    heading: `Your ${q.occasion}, ${dateLabel(q.date)}`,
    subheading: `${w.guestName} · a surprise, just for you`,
    blocks: [
      { type: "paragraph", text: `Dear ${w.guestName}, everything is ready for a beautiful evening on the bay. Here is your plan; we have told no one else.` },
      {
        type: "facts",
        rows: [
          pick ? ["Limousine", `${pick} at the main entrance`] : null,
          ["Boarding", `${plan.boardingTime} · ${plan.boat}, ${plan.berth}`],
          onBoard.length ? ["On board", `${listText(onBoard)} as the sun sets`] : null,
          has(w, "photographer") ? ["Photographer", `${CONTACTS.photographer.organisation}, from boarding to the end of the cruise`] : null,
          ["Back at the hotel", `${q.returnBy}${has(w, "suite") ? " · a surprise in your room" : ""}`],
          ["Total", `${qar(q.total)} on your room bill, as you accepted`],
        ].filter(Boolean),
      },
      { type: "list", title: "Your package", items: q.components.map((c) => `${c.label}: ${qar(c.price)}`) },
      { type: "paragraph", text: `${AGENTS.concierge.name}, ${AGENTS.transport.name} and ${AGENTS.finance.name}, your hotel's AI team, arranged it with our partners. Reply any time if you need anything.` },
    ],
    lines: [`Your ${q.occasion} is all set for ${dateLabel(q.date)}.`, `${pick ? `Limousine at ${pick}, ` : ""}boarding at ${plan.boardingTime} on ${plan.boat} (${plan.berth}).`, `Back at ${q.returnBy}. ${qar(q.total)} on your room bill. It stays a surprise: we only message you.`],
  });
  await engine.update(id, (x) => engine.step(x, "itinerary", told.email ? emailStep(told.email, `Itinerary to ${x.guestName}: ${toldText(told)}`) : { status: told.message ? "done" : "failed", detail: `Itinerary: ${toldText(told)}` }));
}

async function chargeAndLog(engine, id) {
  const w = engine.get(id);
  const q = w.data.quote;
  const gate = await engine.permitted(id, { agent: "finance", op: "charge.post", amount: q.total, what: `post the ${q.occasion} package (${qar(q.total)}) to ${w.guestName}'s room bill`, step: "charge" });
  if (gate.ok) {
    const charge = { id: `F-${newId("", 3).slice(1).toLowerCase()}`, date: q.date, description: `${q.occasion.charAt(0).toUpperCase()}${q.occasion.slice(1)} package · quote ${q.id}`, amount: q.total, category: "experience", source: "AI agent (finance)", workflowId: id };
    await crm.update(w.guestId, (g) => void g.folio.charges.push(charge), `${AGENTS.finance.name} (AI finance agent)`);
    await engine.update(id, (x) => {
      x.data.charge = { amount: q.total, chargeId: charge.id, revenue: occasionRevenue(q.components), marginPct: Math.round(partnerMargin() * 100), at: nowIso(), clock: hotelClock.hhmm() };
      engine.step(x, "charge", { status: "done", detail: `${qar(q.total)} posted to the room bill (the guest accepted quote ${q.id})` });
    });
  }
  const plan = w.data.boatPlan;
  await crm.update(
    w.guestId,
    (g) => {
      g.requests = [...g.requests.filter((r) => r.workflowId !== id), { id: newId("R"), category: "celebration", details: `${q.occasion}: ${listText(q.components)}`, time: plan.boardingTime, status: `booked · ${plan.boat} at ${plan.boardingTime}`, source: "AI agent (concierge)", workflowId: id, createdAt: nowIso() }];
      g.reservations = [...(g.reservations ?? []).filter((r) => r.workflowId !== id), { id: `B-${newId("", 3).slice(1).toLowerCase()}`, service: "special occasion", venue: `${plan.boat}, ${CONTACTS.dhow_partner.organisation}`, date: q.date, time: plan.boardingTime, status: "confirmed", source: "AI agent", price: q.total, notes: `${q.occasion} · quote ${q.id}`, workflowId: id, createdAt: nowIso() }];
    },
    `${AGENTS.concierge.name} (AI concierge)`,
  );
  await engine.update(id, (x) => engine.step(x, "booking", { status: "done", detail: `Logged on ${x.guestName}'s profile: ${q.occasion} on ${plan.boat} at ${plan.boardingTime}` }));
}

export default {
  type: "frontier_occasion",
  label: "Special occasion",
  lead: "concierge",
  steps: STEPS,

  title: (w) => `${w.data.quote.occasion.charAt(0).toUpperCase()}${w.data.quote.occasion.slice(1)} · ${w.guestName} · ${qar(w.data.quote.total)}`,

  /** `guest`, the conversation and the accepted `quote` (makeQuote). */
  async create(engine, input) {
    guestOnly(input);
    const { guest, conversationId = null, channel = null, quote, acceptance } = input;
    return engine.create(this, {
      guestId: guest.id,
      guestName: guest.fullName,
      sourceConversationId: conversationId,
      sourceChannel: channel,
      trigger: "conversation",
      data: { conversationId, quote: structuredClone(quote), acceptance, boatPlan: null, orders: [] },
      steps: { report: { status: "done", detail: acceptedText(quote, acceptance) } },
    });
  },

  async onRelease(engine, w) {
    await queuePartnersCall(engine, w.id);
  },

  calls: {
    partners_call: {
      step: "partners_call",
      title: () => `${AGENTS.transport.name} calls ${CONTACTS.dhow_partner.organisation} and adds ${CONTACTS.florist.organisation}`,
      brief(w) {
        const q = w.data.quote;
        const dhow = CONTACTS.dhow_partner;
        const florist = CONTACTS.florist;
        return {
          instructions: agentBrief({
            agent: AGENTS.transport,
            contact: dhow,
            goal: `Reserve a private dhow for a guest's ${q.occasion} on ${dateLabel(q.date)} from ${q.boarding}, and on the same call agree with the florist when she can dress the boat.`,
            facts: [
              `${plural(q.people, "guest")}: ${w.guestName} and partner. Boarding about ${q.boarding} for two hours (back by ${q.returnBy}).`,
              has(w, "dinner") ? "The hotel's chef serves dinner on board: the kitchen delivers it to the berth before boarding." : null,
              has(w, "photographer") ? `A photographer from ${CONTACTS.photographer.organisation} comes along (the hotel books them).` : null,
              `${florist.name} (${florist.role}, ${florist.organisation}) dresses the boat: you can add her to this call.`,
              "It is a surprise for the guest's partner: the partners contact only the hotel, never the guests.",
            ].filter(Boolean),
            steps: [
              `Ask ${firstName(dhow.name)} to reserve a dhow for ${dateLabel(q.date)} from about ${q.boarding} for two hours, and where the guests board.`,
              `Once the boat and berth are confirmed, say you are bringing ${firstName(florist.name)} from ${florist.organisation} into the call now and call add_to_call.`,
              "With both of them, agree when the florist can come aboard to dress the boat and the boarding time.",
              "As soon as all three of you have agreed, call record_boat_plan.",
              `Thank ${firstName(florist.name)} and call remove_from_call, then thank ${firstName(dhow.name)}, say finance confirms the order by email and say goodbye.`,
            ],
            rules: ["While three of you are on the call, begin every turn with the name of the person you are speaking to.", "Never share the guests' contact details: the partners deal only with the hotel."],
          }),
          tools: [RECORD_BOAT_PLAN, ...conferenceTools(CONTACTS.florist), END_CALL],
        };
      },
      standIn(w) {
        const q = w.data.quote;
        const dhow = CONTACTS.dhow_partner;
        return standInBrief({
          contact: dhow,
          greeting: `${dhow.organisation}, charter desk, ${firstName(dhow.name)} speaking.`,
          situation: `${config.hotel.name}'s AI transport agent calls to book a private dhow for a couple's ${q.occasion} on ${dateLabel(q.date)} at about ${q.boarding}.`,
          behaviour: `Confirm the dhow "Noor Al Bahr", a 60-foot traditional dhow, for two hours from ${q.boarding}, boarding at berth 4 of the Old Doha Port marina. The florist can come aboard from ${hhmm(parseTime(q.boarding) - 90)}. Only answer when you are addressed by name, in one or two short sentences.`,
        });
      },
      conference(w) {
        const q = w.data.quote;
        const florist = CONTACTS.florist;
        return {
          contact: "florist",
          standIn: standInBrief({
            contact: florist,
            greeting: `${florist.organisation}, ${firstName(florist.name)}.`,
            situation: `${config.hotel.name}'s AI transport agent adds you to a call with ${CONTACTS.dhow_partner.organisation} about dressing a dhow with flowers for a couple's ${q.occasion} on ${dateLabel(q.date)}, boarding at about ${q.boarding}.`,
            behaviour: `Agree to dress the boat with white and blush roses and orchids: you arrive at the berth ${hhmm(parseTime(q.boarding) - 90)} and finish 30 minutes before boarding. Only answer when you are addressed by name, in one or two short sentences.`,
          }),
        };
      },
      tools: {
        async record_boat_plan(engine, w, call, args) {
          const boarding = parseTime(args.boarding_time);
          if (!clip(args.boat, 60) || !clip(args.berth, 80) || !clip(args.florist_access, 60) || boarding == null) return { output: { error: "Record the boat, the berth, when the florist can dress it and the boarding time (HH:MM)." }, label: "Boat plan needs the details" };
          const conference = engine.get(w.id).calls.find((c) => c.id === call.id)?.conference;
          await engine.update(w.id, (x) => {
            x.data.boatPlan = { boat: clip(args.boat, 60), berth: clip(args.berth, 80), floristAccess: clip(args.florist_access, 60), boardingTime: hhmm(boarding), notes: clip(args.notes, 200), joinedClock: conference?.joinedClock ?? null, at: nowIso(), clock: hotelClock.hhmm() };
            x.data.quote.returnBy = hhmm(boarding + CRUISE_MINUTES);
            const p = x.data.boatPlan;
            engine.step(x, "partners_call", { status: "done", detail: `${p.boat} at ${p.berth}, boarding ${p.boardingTime} (${CONTACTS.dhow_partner.organisation}) · florist on board ${p.floristAccess} (${CONTACTS.florist.organisation}${p.joinedClock ? `, joined the call at ${p.joinedClock}` : ""})` });
            x.statusText = `${p.boat} · boarding ${p.boardingTime}`;
          });
          const partnerOn = conference?.state === "connected";
          return { output: { ok: true, next: `${partnerOn ? `Thank ${firstName(CONTACTS.florist.name)} and call remove_from_call. Then ` : ""}thank ${firstName(CONTACTS.dhow_partner.name)}, say finance confirms the order by email, say goodbye and call end_call.` }, label: `${clip(args.boat, 40)} · boarding ${hhmm(boarding)}`, detail: clip(args.florist_access, 60), crm: true };
        },
      },
      async after(engine, w) {
        if (!engine.get(w.id).data.boatPlan) {
          await engine.update(w.id, (x) => {
            engine.step(x, "partners_call", { status: "failed", detail: "The call ended without a boat plan · retry the call" });
            Object.assign(x, { status: "needs_attention", statusText: "No boat plan yet · Retry calls the dhow charter again" });
          });
          return;
        }
        await engine.update(w.id, (x) => void Object.assign(x, { status: "working", statusText: `${AGENTS.finance.name} confirms the partner orders` }));
        // The orders may wait for the designated approver: the end of the call (or the app's start) does not.
        inBackground(engine, w.id, "could not continue after the partners' call", () => ordersThenBooking(engine, w.id));
      },
    },
  },

  /** After a restart nothing runs in the background; a call that ended at start-up may have started the rest again. */
  async recover(engine, w) {
    return isRunning(w.id);
  },

  /** No boat plan: call again. Orders not approved: ask again, then carry on. */
  async retry(engine, w) {
    if (w.status !== "needs_attention" || w.hold) return null;
    if (!w.data.boatPlan) {
      await queuePartnersCall(engine, w.id);
      return engine.get(w.id);
    }
    if (!w.data.orders?.length || w.data.orders.some((o) => o.status !== "approved")) {
      const latest = await engine.update(w.id, (x) => void Object.assign(x, { status: "working", statusText: `${AGENTS.finance.name} asks again for the partner orders` }));
      inBackground(engine, w.id, "could not confirm the partner orders", () => ordersThenBooking(engine, w.id));
      return latest;
    }
    return null;
  },
};

/** The partner orders (they may wait for the designated approver), then everything the booking needs, or a person takes over. */
async function ordersThenBooking(engine, id) {
  const approved = await approveOrders(engine, id);
  if (approved === null || engine.get(id).status === "cancelled") return;
  if (!approved) return notApproved(engine, id);
  await continueBooked(engine, id);
}

/** The approved orders to the dhow charter and the florist, by email (as the transport agent told them on the call). */
async function sendPartnerOrders(engine, id) {
  const w = engine.get(id);
  const q = w.data.quote;
  const plan = w.data.boatPlan;
  const sent = [];
  for (const order of w.data.orders.filter((o) => o.key !== "photographer" && o.status === "approved")) {
    const partner = CONTACTS[order.partner];
    if (!partner) continue;
    const email = await engine.email(id, {
      agentKey: "finance",
      to: partner,
      kind: "frontier_po",
      subject: `Purchase order ${order.number} · ${order.description} · ${dateLabel(q.date)} ${plan.boardingTime}`,
      heading: `Purchase order ${order.number}`,
      subheading: `${partner.organisation} · ${qar(order.total)}`,
      blocks: [
        { type: "paragraph", text: `Hello ${firstName(partner.name)}, as agreed on the call with ${AGENTS.transport.name}, please find our order.` },
        { type: "facts", rows: [["When", `${dateLabel(q.date)} · boarding ${plan.boardingTime}, back by ${q.returnBy}`], ["Where", `${plan.boat} · ${plan.berth}`], order.key === "flowers" ? ["On board", `From ${plan.floristAccess}, done 30 minutes before boarding`] : ["Guests", plural(q.people, "guest")], ["Please", "It is a surprise: contact only the hotel, never the guests"]] },
        { type: "lines", rows: [{ description: order.description, quantity: 1, unitPrice: order.total }], total: order.total },
      ],
    });
    sent.push({ order, email });
  }
  if (!sent.length) return;
  await engine.update(id, (x) => {
    const s = x.steps.find((st) => st.key === "approval");
    const ok = sent.filter(({ email }) => email.id && email.status !== "failed");
    if (s) s.detail = `${s.detail} · ${ok.length ? `orders emailed to ${ok.map(({ order }) => order.vendor).join(" and ")}` : "the orders could not be emailed"}`;
  });
}

async function continueBooked(engine, id) {
  await sendPartnerOrders(engine, id);
  await bookPhotographer(engine, id);
  await inHouse(engine, id);
  await itinerary(engine, id);
  await chargeAndLog(engine, id);
  const w = engine.get(id);
  const p = w.data.boatPlan;
  await engine.update(id, (x) => void Object.assign(x, { status: "completed", statusText: `${p.boat} at ${p.boardingTime} · florist ${p.floristAccess}${has(x, "photographer") ? " · photographer booked" : ""} · ${qar(x.data.quote.total)} on the bill` }));
}
