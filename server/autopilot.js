import { EventEmitter } from "node:events";
import { createHash } from "node:crypto";
import path from "node:path";
import { config, showcaseOf } from "./config.js";
import { hhmm, hotelClock, parseTime, realMinutes } from "./clock.js";
import { crm, hotelToday, isAutopilot } from "./crm.js";
import { addDays, reservations } from "./reservations.js";
import { extendWaitlist } from "./inventory.js";
import { AGENTS } from "./personas.js";
import { agentAccess, AUTONOMY_LEVELS } from "./agent-access.js";
import { agentJobs } from "./agent-jobs.js";
import { dayOf, workflows } from "./workflows.js";
import { fleet } from "./fleet.js";
import { designer } from "./designer.js";
import { industry } from "./industry.js";
import { autonomy } from "./autonomy.js";
import { assignRoom } from "./checkin.js";
import { CHANNELS } from "./guestbooking.js";
import { ROOM_TYPES } from "./seed-data.js";
import { missionValue, RATES, STAFF_MINUTES } from "./value.js";
import { VENDOR } from "./playbooks/transfer.js";
import { lateCheckoutPrice } from "./playbooks/lateCheckout.js";
import { readJson, writeQueue } from "./store.js";
import { guardrails } from "./guardrails.js";

/**
 * Autopilot: the hotel runs on its own. Every Doha day gets a plan of signals (about 50) taken from the reservation
 * ledger, the IoT predictions and the designer: overdue arrivals and check-outs, flights landing, guests' requests, room
 * faults, Wi-Fi reports, sick calls, wearing equipment and rooms released for the waitlist. When a signal is due, the
 * lead agent starts its mission as a background mission (simulated calls, recorded messages), the decision is logged
 * with autonomous operations, and the value it creates is counted like any other mission's. The ledger guests involved
 * come into the CRM for their mission (same booking reference, so Dynamics 365 updates their GuestBooking row) and leave
 * it the day after. A showcase day (config.showcase) gets the largest plan, its signals in the demonstration's window.
 */

const FILE = path.join(import.meta.dirname, "..", "data", "autopilot.json");
const VERSION = 1;
const DAY = 1440;
// A time never reached on its day: the arrival or departure waits for the mission.
const HOLD = DAY;
const MIN_PER_DAY = 20;
const MAX_PER_DAY = 80;
const DEFAULT_PER_DAY = 50;
const MAX_IN_FLIGHT = 4;
const MAX_STARTS = 120;
const CATCH_UP_MINUTES = 180;
const CATCH_UP_MS = 90_000;
const FINAL = new Set(["completed", "rejected", "cancelled"]);
const STUCK = new Set(["needs_attention", "failed"]);
const OPEN = new Set(["scheduled", "due"]);
const PENDING_CALL = new Set(["held", "queued", "live"]);
const SEA_VIEW = ["Deluxe Sea View King", "Executive Club Room", "Junior Suite"];
const BY = "Autopilot · front office";

// The day's mix at 50 signals (other sizes keep the proportions): every agent leads several missions a day.
const MIX = { request: 15, transfer: 6, late_arrival: 5, late_checkout: 5, room_issue: 5, wifi: 3, waitlist: 3, staff: 3, iot: 3, designed: 2 };
const KIND = {
  late_arrival: { type: "late_arrival", agent: "frontoffice" },
  late_checkout: { type: "late_checkout", agent: "operations" },
  transfer: { type: "airport_transfer", agent: "transport" },
  request: { type: "guest_request", agent: "operations" },
  room_issue: { type: "maintenance", agent: "operations" },
  wifi: { type: "it_incident", agent: "it" },
  staff: { type: "staff_cover", agent: "hr" },
  iot: { type: "facility_maintenance", agent: "operations" },
  waitlist: { type: "waitlist_offer", agent: "frontoffice" },
  designed: { type: "custom", agent: "concierge" },
};
// Signals by the hour of the day: mostly 06:30 to 23:30, a few overnight.
const HOURS = [0.3, 0.2, 0.15, 0.1, 0.1, 0.25, 0.7, 1.2, 1.4, 1.4, 1.3, 1.3, 1.3, 1.3, 1.3, 1.4, 1.5, 1.6, 1.7, 1.7, 1.6, 1.4, 1.1, 0.6];
const HOURS_TOTAL = HOURS.reduce((s, w) => s + w, 0);

const FLIGHTS = {
  "United Kingdom": ["QR", 8, "London"],
  "United States": ["QR", 702, "New York"],
  India: ["QR", 557, "Mumbai"],
  Pakistan: ["QR", 605, "Karachi"],
  "Saudi Arabia": ["QR", 1169, "Riyadh"],
  "United Arab Emirates": ["QR", 1017, "Dubai"],
  Kuwait: ["QR", 1085, "Kuwait City"],
  Oman: ["WY", 663, "Muscat"],
  Bahrain: ["GF", 151, "Bahrain"],
  Egypt: ["QR", 1302, "Cairo"],
  Jordan: ["RJ", 668, "Amman"],
  Germany: ["QR", 60, "Frankfurt"],
  France: ["QR", 40, "Paris"],
  Italy: ["QR", 128, "Milan"],
  Spain: ["QR", 148, "Madrid"],
  China: ["QR", 873, "Beijing"],
  Japan: ["QR", 806, "Tokyo"],
  "South Korea": ["QR", 859, "Seoul"],
  Russia: ["QR", 234, "Moscow"],
  Philippines: ["QR", 935, "Manila"],
  Australia: ["QR", 909, "Sydney"],
  Canada: ["QR", 764, "Montreal"],
  Türkiye: ["TK", 784, "Istanbul"],
};
const PREFERENCES = new Set(["High floor", "Quiet room away from the lift", "Extra pillows", "Feather-free pillows", "Twin beds", "Prayer mat and Qibla direction", "Vegetarian breakfast", "Halal dining confirmed"]);

// What in-house guests ask for, and whose desk it lands on (the owner agent raises the ticket and finds the person).
const REQUESTS = [
  { owner: "concierge", title: "Dinner table request", category: "other", make: (m, n) => (m < 21 * 60 ? { details: `A table for ${n} at The Pearl Grill at ${later(m, 120, 19 * 60, 22 * 60)}, by the window if possible`, at: later(m, 120, 19 * 60, 22 * 60) } : { details: `A table for ${n} at The Pearl Grill tomorrow at 20:00`, when: "tomorrow 20:00" }) },
  { owner: "operations", title: "Baby cot requested", category: "housekeeping", make: () => ({ details: "A baby cot and a bottle warmer in the room", when: "within the hour" }) },
  { owner: "finance", title: "Invoice copy", category: "other", make: () => ({ details: "A VAT invoice of the stay in the company's name for expenses, by email", when: "today" }) },
  { owner: "frontoffice", title: "Anniversary set-up", category: "celebration", make: (m) => (m < 19 * 60 ? { details: `An anniversary surprise in the room by ${later(m, 150, 15 * 60, 20 * 60)}: flowers, a cake and a handwritten card`, at: later(m, 150, 15 * 60, 20 * 60) } : { details: "An anniversary surprise in the room tomorrow evening: flowers, a cake and a handwritten card", when: "tomorrow 19:00" }) },
  { owner: "concierge", title: "Spa booking request", category: "other", make: (m) => (m < 19 * 60 ? { details: `A 60-minute couples massage at Sidra Spa at ${later(m, 120, 10 * 60, 21 * 60)}`, at: later(m, 120, 10 * 60, 21 * 60) } : { details: "A 60-minute couples massage at Sidra Spa tomorrow at 11:00", when: "tomorrow 11:00" }) },
  { owner: "operations", title: "Express laundry", category: "laundry", make: () => ({ details: "Express laundry: a suit pressed and three shirts washed before a meeting tomorrow at 08:00", when: "tonight" }) },
  { owner: "transport", title: "Car to Souq Waqif", category: "transport", make: (m, n) => (m < 20 * 60 ? { details: `A car to Souq Waqif at ${later(m, 60, 9 * 60, 21 * 60)} for ${n}, and back three hours later`, at: later(m, 60, 9 * 60, 21 * 60) } : { details: `A car to Souq Waqif tomorrow at 18:00 for ${n}, and back at 21:00`, when: "tomorrow 18:00" }) },
  { owner: "finance", title: "Split the bill", category: "other", make: () => ({ details: "To split the room bill between two credit cards at check-out", when: "at check-out" }) },
  { owner: "concierge", title: "Desert safari request", category: "other", make: (m, n) => ({ details: `A desert safari to the Inland Sea tomorrow morning for ${n}, with hotel pickup at 08:00`, when: "tomorrow 08:00" }) },
  { owner: "operations", title: "Early breakfast", category: "in_room_dining", make: () => ({ details: "Breakfast in the room at 05:30 tomorrow, before an early flight", when: "tomorrow 05:30" }) },
  { owner: "frontoffice", title: "Room move request", category: "other", make: () => ({ details: "A quieter room away from the lift: the guest is a light sleeper", when: "today" }) },
  { owner: "it", title: "Printing help", category: "other", make: () => ({ details: "Help printing boarding passes and a presentation from their laptop", when: "now", urgency: "urgent" }) },
  { owner: "concierge", title: "Museum tickets", category: "other", make: (m, n) => ({ details: `${n === 1 ? "A ticket" : `${n} tickets`} and a guided tour of the Museum of Islamic Art tomorrow at 10:00`, when: "tomorrow 10:00" }) },
  { owner: "operations", title: "Extra pillows", category: "housekeeping", make: () => ({ details: "Two extra feather-free pillows and a blanket", when: "within the hour" }) },
  { owner: "finance", title: "Minibar charge query", category: "other", make: () => ({ details: "A minibar charge on the bill they did not take: please check it and take it off", when: "today" }) },
  { owner: "frontoffice", title: "Car from valet", category: "valet_parking", make: () => ({ details: "Their car brought from valet parking to the main entrance", when: "in 15 minutes", urgency: "urgent" }) },
];
const ISSUES = [
  ["air_conditioning", "The air conditioning blows warm air and the room is at 26 degrees", "urgent"],
  ["plumbing", "The shower drain is blocked and water is pooling on the floor", "normal"],
  ["electrical", "The bedside lights and two sockets stopped working", "normal"],
  ["tv", "The TV shows no signal on any channel", "normal"],
  ["door_lock", "The key card no longer opens the door", "urgent"],
  ["other_maintenance", "The balcony door does not close properly and lets hot air in", "normal"],
];
const WIFI = ["The Wi-Fi keeps dropping during video calls", "The internet is very slow in the room: pages will not load", "The laptop cannot connect to AlThuraya-Guest at all", "Streaming on the TV keeps buffering over the Wi-Fi"];
const SICK_CALLS = [
  "A room attendant called in sick for tomorrow's early shift",
  "Two room attendants are off sick tomorrow and occupancy is above 90%",
  "A room attendant's child is unwell: tomorrow's 07:00 shift is uncovered",
  "A VIP group arrives tomorrow: one more room attendant is needed for the suites",
];
// Waitlisted callers for the rooms no-shows release (fictional).
const CALLERS = [
  ["Jonas", "Becker", "Germany", "in Doha for a wedding at Katara"],
  ["Rafael", "Costa", "Brazil", "in Doha for the Qatar Economic Forum"],
  ["Omar", "Haddad", "Jordan", "in Doha for a family celebration"],
  ["Lucas", "Moreau", "France", "in Doha for an art fair at the Fire Station"],
  ["Arjun", "Mehta", "India", "in Doha for a client workshop at QNCC"],
  ["Thomas", "Reid", "United Kingdom", "in Doha for a friend's wedding"],
  ["Faisal", "Al-Otaibi", "Saudi Arabia", "in Doha for the weekend with his wife"],
  ["Matteo", "Romano", "Italy", "in Doha for a design conference"],
  ["Samuel", "Okoye", "Nigeria", "in Doha for an energy summit"],
  ["Hiroshi", "Kato", "Japan", "on a business trip to Doha"],
];
const NOT_COMING = [
  "Apologise for not calling the hotel: this morning a family emergency made you cancel the whole trip. Say clearly you will not come today or this week. When told about the one-night charge, accept it politely and ask them to email you the details.",
  "Your company cancelled the meetings in Doha at the last minute, so you are not travelling. Say clearly you will not arrive today. Accept the policy charge without arguing and ask for the details by email.",
  "Your flight was cancelled and the next seat is in three days, so you have decided not to come. Say clearly you are not coming today. Accept the first-night charge politely.",
  "You are unwell and your doctor told you not to fly. Apologise and say clearly you will not come today. Accept the policy and ask for the confirmation by email.",
];
const OVERDUE = [
  { leave: 14 * 60, text: () => "Sorry, you lost track of time packing. Ask to stay until 14:00; you need nothing else." },
  { leave: 18 * 60, car: true, text: (f) => `Your flight home, ${f.code} to ${f.city}, is only at ${f.time}. Ask to keep the room until 18:00. Yes, you would like a car to the airport at ${f.pickup}, for ${f.pax} with ${f.bags} suitcases.` },
  { leave: 16 * 60, text: () => "Your meeting ran late: ask to keep the room until 16:00, then you will leave. You need nothing else." },
  { leave: null, text: () => "Apologise: you are leaving in about 20 minutes. Please keep your luggage at the lobby until 17:00; you need nothing else." },
];

// ---- seeded randomness and small helpers ----
function rng(key) {
  const h = createHash("sha256").update(`autopilot|${key}`).digest();
  let [a, b, c, d] = [0, 4, 8, 12].map((i) => h.readInt32LE(i));
  return () => {
    const t = (((a + b) | 0) + d) | 0;
    d = (d + 1) | 0;
    a = b ^ (b >>> 9);
    b = (c + (c << 3)) | 0;
    c = (c << 21) | (c >>> 11);
    c = (c + t) | 0;
    return (t >>> 0) / 4294967296;
  };
}
const shuffle = (r, list) => {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(r() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
};
const between = (r, lo, hi) => lo + Math.floor(r() * (hi - lo + 1));
const hashOf = (text) => createHash("sha256").update(text).digest().readUInt32LE(0);
const minutesOf = (time) => parseTime(time) ?? 0;
// A time `plus` minutes after m, rounded to the quarter hour and kept within [lo, hi].
function later(m, plus, lo, hi) {
  return hhmm(Math.min(hi, Math.max(lo, Math.ceil((m + plus) / 15) * 15)));
}
const qar = (n) => `QAR ${Math.round(n).toLocaleString("en-US")}`;
const staffQar = (type) => ((STAFF_MINUTES[type] ?? valueModel().otherMissionMinutes) / 60) * RATES.staffRatePerHour;
const nameOf = (row) => `${row.guest.title} ${row.guest.firstName} ${row.guest.lastName}`;
const party = (row) => row.adults + row.children;
const plural = (n, noun) => `${n} ${noun}${n === 1 ? "" : "s"}`;
// Waiting for a person: stuck, or an approval nobody gave on the call (a manager can still approve it in the app).
const waitsForPerson = (w) => STUCK.has(w.status) || (w.status === "awaiting_approval" && !w.calls.some((c) => PENDING_CALL.has(c.status)));

/** The everyday requests, faults, connectivity reports and sick calls of the edition running now (else the hotel's). */
function catalogue() {
  const s = industry.active().signals;
  return {
    requests: s?.requests?.length ? s.requests.map((spec) => ({ ...spec, make: () => ({ details: spec.details, when: spec.when, urgency: spec.urgency }) })) : REQUESTS,
    issues: s?.issues?.length ? s.issues : ISSUES,
    wifi: s?.wifi?.length ? s.wifi : WIFI,
    sick: s?.sick?.length ? s.sick : SICK_CALLS,
  };
}

/**
 * What an everyday signal says and asks: entry `pick` of the running edition's catalogue. Its frame is in the hotel's
 * words like every stored text (the screens word it); what the customer asked is quoted, so it stays as they put it.
 */
function everyday(kind, pick, row, minute, cat = catalogue()) {
  if (kind === "request") {
    const spec = cat.requests[pick % cat.requests.length];
    const made = spec.make(minute, party(row));
    return { agent: spec.owner, owner: spec.owner, title: spec.title, detail: `Room ${row.roomNumber} · ${nameOf(row)} · ${row.loyalty.tier}: “${made.details}”`, request: { details: made.details, category: spec.category, when: made.when ?? made.at ?? null, at: made.at ?? null, location: null, urgency: made.urgency ?? "normal" } };
  }
  if (kind === "room_issue") {
    const [category, description, urgency] = cat.issues[pick % cat.issues.length];
    return { title: "Room issue reported", detail: `Room ${row.roomNumber} · ${nameOf(row)} · ${row.loyalty.tier}: ${description}`, issue: { category, description, urgency } };
  }
  if (kind === "wifi") {
    const description = cat.wifi[pick % cat.wifi.length];
    return { title: "Wi-Fi outage report", detail: `Room ${row.roomNumber} · ${nameOf(row)}: ${description}`, issue: { category: "wifi", description, urgency: "normal" } };
  }
  const reason = cat.sick[pick % cat.sick.length];
  return { title: "Staff sick call", detail: `${reason} · Room Attendant, tomorrow 07:00-15:00`, reason };
}
const EVERYDAY = new Set(["request", "room_issue", "wifi", "staff"]);
// QNBN's customers are organisations: the Telecommunications edition's day has no ledger guests and no hotel shifts.
const isB2b = () => industry.active().id === "telecom";
const B2B_RUNBOOKS_PER_DAY = 12;

/** A weighted time of day within [from, to] (minutes). */
function minuteIn(r, from, to) {
  for (let i = 0; i < 30; i++) {
    let x = r() * HOURS_TOTAL;
    let h = 0;
    while ((x -= HOURS[h]) > 0 && h < 23) h += 1;
    const m = h * 60 + Math.floor(r() * 60);
    if (m >= from && m <= to) return m;
  }
  return between(r, from, to);
}

/** The guest's flight home or here, from their country (none for residents of Qatar). */
function flightOf(row, landing = null) {
  const f = FLIGHTS[row.guest.nationality];
  if (!f) return null;
  const [airline, number, city] = f;
  return { code: `${airline} ${number}`, back: `${airline} ${number + 1}`, city, label: landing == null ? null : `${airline} ${number} from ${city}, lands ${hhmm(landing)}` };
}

/** Kinds in the order they join the day as it grows: the first N of them make a day of N signals. */
function growth(capacity) {
  const counts = Object.fromEntries(Object.keys(MIX).map((k) => [k, 0]));
  const order = [];
  for (let n = 1; n <= MAX_PER_DAY; n++) {
    let best = null;
    for (const k of Object.keys(MIX)) {
      if (counts[k] >= capacity[k]) continue;
      const deficit = (MIX[k] / DEFAULT_PER_DAY) * n - counts[k];
      if (!best || deficit > best.deficit + 1e-9) best = { k, deficit };
    }
    if (!best) break;
    counts[best.k] += 1;
    order.push(best.k);
  }
  return order;
}

/** A ledger guest as a CRM guest for one signal: the same booking reference, room, dates, tier and requests. */
function guestRecord(row, status, story = {}) {
  const h = hashOf(row.id);
  const tier = row.loyalty.tier;
  const points = { Member: 500 + (h % 4500), Silver: 10_000 + (h % 10_000), Gold: 25_000 + (h % 35_000), Platinum: 120_000 + (h % 200_000) }[tier] ?? 0;
  const guarantee = row.company ? `Company account (${row.company})` : `${["Visa", "Mastercard", "Amex"][h % 3]} ending ${String(1000 + (h % 9000))}`;
  const flight = flightOf(row, minutesOf(row.eta) - 50);
  const channel = CHANNELS[row.channel]?.label ?? row.channel;
  return {
    id: row.id,
    source: "autopilot",
    title: row.guest.title,
    firstName: row.guest.firstName,
    lastName: row.guest.lastName,
    phone: null,
    email: row.guest.email,
    language: row.guest.language,
    nationality: row.guest.nationality,
    loyalty: { tier, number: row.loyalty.number, points },
    preferences: row.specialRequests.filter((x) => PREFERENCES.has(x)),
    notes: `${row.company ? `Corporate guest (${row.company}). ` : ""}Booked through ${channel}${row.ratePlan ? ` on the ${row.ratePlan} rate` : ""}.`,
    ...(story.rehearsal ? { rehearsal: story.rehearsal } : {}),
    booking: {
      confirmation: row.confirmation,
      status,
      roomType: row.roomType,
      roomNumber: row.roomNumber,
      checkIn: row.checkIn,
      checkOut: row.checkOut,
      adults: row.adults,
      children: row.children,
      ratePlan: row.ratePlan,
      nightlyRate: row.nightlyRate,
      currency: "QAR",
      arrival: { flight: flight?.label ?? null, eta: row.eta, confirmed: true },
      guarantee,
      earlyCheckIn: null,
      lateCheckout: null,
      checkInConfirmed: status !== "Reserved",
      channel: row.channel,
      source: "Reservation ledger",
    },
    requests: row.specialRequests.filter((x) => !PREFERENCES.has(x)).map((details, i) => ({ id: `R-${row.id}-${i + 1}`, category: "booking", details, time: null, status: "confirmed", source: "Booking", createdAt: row.createdAt })),
    reservations: story.reservations ?? [],
    folio: { charges: [], payments: [] },
    tasks: [],
    stays: [],
  };
}

class Autopilot extends EventEmitter {
  #state = { version: VERSION, settings: { enabled: null, perDay: DEFAULT_PER_DAY }, plan: null, noShows: {}, guests: {} };
  #write = writeQueue(FILE, "autopilot");
  #enabled = false;
  #timer = null;
  #busy = () => false;
  #bootAt = Date.now();
  #bootMinutes = realMinutes();
  #activeSince = null;
  #ticks = 0;
  #lastStart = 0;
  #starting = false;
  #notify = null;
  #syncing = Promise.resolve();
  #syncTimer = null;

  async load() {
    const data = await readJson(FILE);
    if (data?.version === VERSION) this.#state = { ...this.#state, ...data, settings: { ...this.#state.settings, ...data.settings } };
    this.#enabled = config.autopilot.enabled ?? this.#state.settings.enabled ?? config.hosted;
    extendWaitlist(() => this.#waitlistEntries());
  }

  /** Runs the day: `busy` says whether a presenter's voice call (or the lobby avatar) is live. */
  start({ busy } = {}) {
    if (this.#timer) return;
    if (busy) this.#busy = busy;
    this.#activeSince = this.#now();
    this.#lastStart = Date.now();
    workflows.on("workflow", (w) => this.#onMission(w));
    workflows.on("reset", () => this.#reset().catch((error) => console.error("[autopilot] reset:", error.message)));
    const speed = config.autopilot.testSpeed;
    this.#timer = setInterval(() => this.#tick(), speed > 1 ? 3000 : 10_000);
    this.#timer.unref();
    this.#tick();
    console.log(`[autopilot] ${this.#enabled ? "on" : "off"} (${this.#source()})${speed > 1 || config.autopilot.testStart ? ` · test clock ${config.autopilot.testStart ?? "now"} at ${speed}x` : ""}`);
  }

  // ---- time ----

  /** Minutes after midnight on the autopilot's clock: live Doha time (a test copy can run it faster from a set time). */
  #now() {
    const { testSpeed, testStart } = config.autopilot;
    if (testSpeed === 1 && !testStart) return realMinutes();
    const from = testStart ? parseTime(testStart) : this.#bootMinutes;
    return Math.min(DAY - 1, from + ((Date.now() - this.#bootAt) / 60_000) * testSpeed);
  }

  #source() {
    return config.autopilot.enabled !== null ? "AUTOPILOT setting" : this.#state.settings.enabled !== null ? "saved switch" : config.hosted ? "default with a public address" : "default without a public address";
  }

  // ---- the plan ----

  #signals() {
    return this.#state.plan?.signals ?? [];
  }

  /** The signals of today's plan at the chosen size, plus any that already started a mission. */
  #active() {
    const perDay = this.#perDay();
    return this.#signals().filter((s) => s.rank < perDay || s.missionId);
  }

  /** The day's size: the chosen one, or the largest on a showcase day (config.showcase). */
  #perDay(date = this.#state.plan?.date ?? hotelToday()) {
    return showcaseOf(date) ? MAX_PER_DAY : this.#state.settings.perDay;
  }

  /** The plan a hotel date would get, built but not kept (GET /api/autopilot/preview: a showcase day checked ahead). */
  preview(date) {
    const perDay = this.#perDay(date);
    const signals = this.#build(date)
      .filter((s) => s.rank < perDay)
      .map((s) => ({ time: s.time, kind: s.kind, agent: s.agent, agentName: AGENTS[s.agent]?.name ?? s.agent, title: s.title, detail: s.detail ?? null }));
    return { date, showcase: showcaseOf(date), perDay, planned: signals.length, signals };
  }

  /**
   * Every candidate signal for a day (80), each with the rank at which it joins a smaller day. On a showcase day the
   * day's signals come in its window: overdue arrivals that fall due in it, airport cars for tomorrow's departures.
   */
  #build(date) {
    const r = rng(`plan|${date}`);
    const show = showcaseOf(date);
    // A time within [from, to], inside the showcase window when the two overlap. The window's first two hours already have
    // the overdue arrivals, check-outs and waitlist offers, so the other signals lean to its later hours: a steady pace.
    const at = (from, to) => {
      const lo = show ? Math.max(from, show.from) : from;
      const hi = show ? Math.min(to, show.to - 1) : to;
      if (!show || lo > hi) return minuteIn(r, from, to);
      const hours = [];
      for (let h = Math.floor(lo / 60); h <= Math.floor(hi / 60); h++) hours.push([h, h * 60 < show.from + 60 ? 0.35 : h * 60 < show.from + 120 ? 0.6 : 1]);
      let x = r() * hours.reduce((sum, [, w]) => sum + w, 0);
      const [hour] = hours.find(([, w]) => (x -= w) < 0) ?? hours.at(-1);
      return Math.min(hi, Math.max(lo, hour * 60 + Math.floor(r() * 60)));
    };
    const day = reservations.day(date);
    // A showcase night's extra stays only take part on their own day: every other day's plan stays as it was.
    const own = (list) => (show ? list : list.filter((x) => !x.showcase));
    const used = new Set();
    const pools = { arrivals: shuffle(r, own(day.arrivals)), departures: shuffle(r, own(day.departures)), staying: shuffle(r, own(day.staying)) };
    const take = (pool, ok = () => true) => {
      const row = pools[pool].find((x) => !used.has(x.id) && ok(x)) ?? null;
      if (row) used.add(row.id);
      return row;
    };
    const insights = shuffle(r, fleet.insights());
    const signalScenarios = designer.scenarios().filter((s) => s.trigger?.type === "signal" && (!s.industry || s.industry === industry.active().id) && (s.subject?.type !== "guest" || !s.subject.guestId));
    // The Telecommunications day has no arrivals, check-outs, transfers, room faults, Wi-Fi reports, guests' requests,
    // waitlist or hotel shifts (QNBN serves organisations): it runs QNBN's own runbooks, a different dozen each day, and
    // the headquarters' sensor detections. Every other edition keeps the ledger's day in its own words.
    const b2b = isB2b();
    const scenarios = b2b ? shuffle(r, signalScenarios) : signalScenarios;
    const open = Object.fromEntries(Object.keys(MIX).map((k) => [k, b2b ? 0 : Infinity]));
    const target = Object.fromEntries(Object.entries(MIX).map(([k]) => [k, 0]));
    for (const k of growth({ ...open, iot: insights.length, designed: b2b ? Math.min(B2B_RUNBOOKS_PER_DAY, scenarios.length) : scenarios.length })) target[k] += 1;
    const lists = Object.fromEntries(Object.keys(MIX).map((k) => [k, []]));
    const add = (kind, s) => lists[kind].push({ kind, type: KIND[kind].type, agent: KIND[kind].agent, confidence: 0.9, ...s, id: `${date}-${kind}-${lists[kind].length + 1}`, date, time: hhmm(s.minute) });

    // Overdue arrivals: two hours past the expected time and not checked in. Two in three will not come today (the
    // room is released and offered to the waitlist); the others are running late, one lost at the airport.
    let noShows = 0;
    for (let k = 0; k < target.late_arrival; k++) {
      const noShow = k % 3 !== 1;
      const pickup = !noShow && [1, 4].includes(k);
      const fits = (x) => x.channel !== "walkin" && minutesOf(x.eta) >= 8 * 60 && minutesOf(x.eta) <= 21 * 60 + 30 && (!noShow || SEA_VIEW.includes(x.roomType)) && (!pickup || flightOf(x));
      const due = (x) => minutesOf(x.eta) + 120 >= show.from && minutesOf(x.eta) + 120 < show.to;
      const row = (show && take("arrivals", (x) => fits(x) && due(x))) || take("arrivals", fits);
      if (!row) continue;
      const eta = minutesOf(row.eta);
      const minute = eta + 120;
      const flight = flightOf(row, eta - 50);
      const story = { noShow, rehearsal: { voice: row.guest.title === "Mr." ? "en-GB-RyanNeural" : "en-GB-SoniaNeural" } };
      if (noShow) {
        story.rehearsal.lateArrival = NOT_COMING[(noShows + hashOf(date)) % NOT_COMING.length];
        noShows += 1;
      } else if (pickup && k === 1) {
        const landed = minute - 45;
        story.rehearsal.lateArrival = `You are still coming today. Your flight ${flight.code} from ${flight.city} landed late, at ${hhmm(landed)}, and immigration took ages. You are now outside the terminal but cannot find your chauffeur: you came out through exit 2 and are standing by the taxi rank with a large grey suitcase. You have looked for a name sign for twenty minutes, so you sound tired but friendly. Tell them you cannot find the driver and ask for help. If they offer to bring the chauffeur into the call, gladly accept and wait. When asked, say exactly where you are and agree to wait there. You expect to reach the hotel around ${hhmm(Math.min(minute + 75, 23 * 60 + 45))}.`;
        story.rehearsal.chauffeur = `You have waited since the guest's flight landed at ${hhmm(landed)} at the ${VENDOR.name} meeting point in the arrivals hall, opposite the Costa Coffee next to exit 4, holding a sign that says '${row.guest.lastName}, ${config.hotel.brand}'. When asked where you are, describe that spot. When you hear where the guest is, offer to walk over right away: you will be there in five minutes, in a black suit with the name sign. You are glad to help and not annoyed.`;
        story.pickup = { time: hhmm(eta - 50), reference: `PLL-${4000 + (hashOf(row.id) % 5000)}` };
      } else if (pickup) {
        const lands = Math.min(minute + between(r, 50, 90), 23 * 60);
        story.rehearsal.lateArrival = `You are still coming: your flight ${flight.code} from ${flight.city} was held for three hours and now lands at ${hhmm(lands)}, so you will reach the hotel around ${hhmm(Math.min(lands + 50, 23 * 60 + 45))}. Ask them to keep the room and to move your airport pickup to ${hhmm(lands)}. Be gracious.`;
        story.pickup = { time: hhmm(eta - 50), reference: `PLL-${4000 + (hashOf(row.id) % 5000)}` };
      } else {
        story.rehearsal.lateArrival = `You are still coming, just late: your connection was delayed and you will reach the hotel at about ${hhmm(Math.min(minute + between(r, 60, 150), 23 * 60 + 45))}. Ask them to keep the room. Be friendly.`;
      }
      add("late_arrival", {
        minute,
        rowId: row.id,
        guestName: nameOf(row),
        ref: row.confirmation,
        room: row.roomNumber,
        title: "No-show risk",
        detail: `${nameOf(row)} · ${row.confirmation} · ${row.loyalty.tier} · ${row.roomType} · ETA ${row.eta}${flight ? ` (${flight.code} from ${flight.city})` : ""} · 2 h late, not checked in`,
        confidence: 0.84 + r() * 0.1,
        estimateQar: (row.loyalty.tier === "Platinum" ? 0 : row.nightlyRate) + staffQar("late_arrival"),
        story,
      });
    }

    // Released rooms for the waitlist: one caller per room the no-shows free (same room type, from tonight).
    const freed = lists.late_arrival.filter((s) => s.story.noShow);
    for (let k = 0; k < Math.min(target.waitlist, freed.length); k++) {
      const s = freed[k];
      const roomType = reservations.row(s.rowId).roomType;
      const [firstName, lastName, nationality, reason] = CALLERS[(hashOf(date) + k) % CALLERS.length];
      const nights = 2;
      const maxRate = ROOM_TYPES[roomType] + 150;
      const arrive = hhmm(Math.min(s.minute + 120, 23 * 60));
      const entry = {
        id: `W-${date.slice(5).replace("-", "")}-${k + 1}`,
        autopilot: true,
        guestId: `RW${date.replace(/-/g, "")}${k + 1}`,
        title: "Mr.",
        firstName,
        lastName,
        phone: null,
        email: `${firstName}.${lastName}`.toLowerCase().replace(/[^a-z.]/g, "") + "@example.com",
        language: "en",
        nationality,
        roomType,
        checkIn: date,
        nights,
        adults: 2,
        maxRate,
        reason,
        requestedAt: `${date}T09:30:00+03:00`,
        notes: `Called this morning: ${reason}; asked for a ${roomType} for tonight and tomorrow. Sold out, so he was waitlisted.`,
        rehearsal: { voice: "en-US-ChristopherNeural", answer: `Delighted: you are still looking for a room. Accept it for ${nights} nights at the quoted rate and say you will arrive at about ${arrive}.` },
      };
      add("waitlist", {
        minute: Math.min(s.minute + 15, DAY - 1),
        estimated: true,
        linkedTo: s.id,
        entry,
        guestName: `Mr. ${firstName} ${lastName}`,
        title: "Room released – waitlist match",
        detail: `${roomType} released by a no-show · ${entry.title} ${firstName} ${lastName} waitlisted for ${plural(nights, "night")} (up to ${qar(maxRate)} a night)`,
        confidence: 0.9,
        estimateQar: ROOM_TYPES[roomType] * nights + staffQar("waitlist_offer"),
      });
    }

    // Overdue check-outs: the room is still occupied half an hour after the 12:00 check-out.
    for (let k = 0; k < target.late_checkout; k++) {
      const variant = OVERDUE[[0, 1, 2, 3, 1][k % 5]];
      const row = take("departures", (x) => !variant.car || flightOf(x));
      if (!row) continue;
      const minute = 12 * 60 + 31 + Math.floor((k * 75) / Math.max(1, target.late_checkout)) + between(r, 0, 6);
      const flight = flightOf(row);
      const flightTime = between(r, 21 * 60 + 30, 23 * 60 + 55);
      const facts = flight && { code: flight.back, city: flight.city, time: hhmm(flightTime), pickup: hhmm(flightTime - 195), pax: plural(party(row), "person"), bags: party(row) + 1 };
      const leave = variant.leave ?? minute + 20;
      const fee = lateCheckoutPrice(row.loyalty.tier, row.nightlyRate, leave).fee;
      add("late_checkout", {
        minute,
        rowId: row.id,
        guestName: nameOf(row),
        ref: row.confirmation,
        room: row.roomNumber,
        title: "Overdue check-out",
        detail: `Room ${row.roomNumber} still occupied at ${hhmm(minute)} · ${nameOf(row)} · ${row.loyalty.tier} · check-out was 12:00`,
        confidence: 0.97,
        estimateQar: fee + (variant.car && row.loyalty.tier !== "Platinum" ? VENDOR.fleet["Mercedes S-Class"].rate : 0) + staffQar("late_checkout"),
        story: { rehearsal: { voice: row.guest.title === "Mr." ? "en-GB-RyanNeural" : "en-GB-SoniaNeural", overdueCheckout: variant.text(facts) } },
      });
    }

    // Airport transfers: a guest's flight has landed and they need a car, or a departing guest needs one to the airport.
    // On a showcase day the guests are all in by the window: the cars are for tomorrow's departures, booked in it.
    const tomorrow = addDays(date, 1);
    for (let k = 0; k < target.transfer; k++) {
      const departure = Boolean(show) || k % 3 === 2;
      const row = show ? take("staying", (x) => x.checkOut === tomorrow && flightOf(x)) : departure ? take("departures", (x) => flightOf(x) && minutesOf(x.departure) >= 8 * 60 + 30) : take("arrivals", (x) => flightOf(x) && x.channel !== "walkin" && minutesOf(x.eta) >= 7 * 60 + 30 && minutesOf(x.eta) <= 23 * 60);
      if (!row) continue;
      const pax = Math.min(7, party(row));
      const vehicle = pax > 3 ? VENDOR.fleet["Cadillac Escalade"] : VENDOR.fleet["Mercedes S-Class"];
      const price = row.loyalty.tier === "Platinum" ? 0 : vehicle.rate;
      if (departure) {
        const pickup = minutesOf(row.departure);
        const flight = flightOf(row);
        const flightTime = Math.min(pickup + 210, 23 * 60 + 50);
        const when = show ? " tomorrow" : "";
        add("transfer", {
          minute: show ? at(9 * 60, 21 * 60) : pickup - 90,
          rowId: row.id,
          guestName: nameOf(row),
          ref: row.confirmation,
          room: row.roomNumber,
          title: show ? "Tomorrow's departure – airport car needed" : "Departure – airport car needed",
          detail: `${nameOf(row)} · room ${row.roomNumber} · ${flight.back} to ${flight.city}${when} at ${hhmm(flightTime)} · car at ${hhmm(pickup)} for ${plural(pax, "passenger")}`,
          confidence: 0.95,
          estimateQar: price + staffQar("airport_transfer"),
          request: { direction: "departure", date: show ? tomorrow : date, time: hhmm(pickup), flightNumber: flight.back, passengers: pax, luggage: pax + 1, contactPhone: null, notes: `Flight ${flight.back} to ${flight.city}${when} at ${hhmm(flightTime)}` },
        });
      } else {
        const landing = minutesOf(row.eta) - 50;
        const flight = flightOf(row, landing);
        add("transfer", {
          minute: landing,
          rowId: row.id,
          guestName: nameOf(row),
          ref: row.confirmation,
          title: "Flight landed – pickup needed",
          detail: `${flight.code} from ${flight.city} landed ${hhmm(landing)} · ${nameOf(row)} · ${row.confirmation} · ${plural(pax, "passenger")}, no car booked`,
          confidence: 0.95,
          estimateQar: price + staffQar("airport_transfer"),
          request: { direction: "arrival", date, time: hhmm(landing), flightNumber: flight.code, passengers: pax, luggage: pax + 1, contactPhone: null, notes: "Guest has landed and is waiting at arrivals" },
        });
      }
    }

    // Room faults and Wi-Fi reports from in-house guests (one fault comes in overnight).
    const offset = hashOf(date);
    const cat = catalogue();
    for (let k = 0; k < target.room_issue; k++) {
      const row = take("staying");
      if (!row) continue;
      const minute = k === 0 ? between(r, 40, 330) : at(7 * 60, 23 * 60 + 30);
      add("room_issue", { minute, rowId: row.id, guestName: nameOf(row), ref: row.confirmation, room: row.roomNumber, title: "Room issue reported", confidence: 0.98, estimateQar: staffQar("maintenance"), pick: offset + k, ...everyday("room_issue", offset + k, row, minute, cat) });
    }
    for (let k = 0; k < target.wifi; k++) {
      const row = take("staying");
      if (!row) continue;
      add("wifi", { minute: at(8 * 60, 23 * 60 + 40), rowId: row.id, guestName: nameOf(row), ref: row.confirmation, room: row.roomNumber, title: "Wi-Fi outage report", confidence: 0.92, estimateQar: staffQar("it_incident"), pick: offset + k, ...everyday("wifi", offset + k, row, 0, cat) });
    }

    // Guests' requests, landing on different desks through the day.
    for (let k = 0; k < target.request; k++) {
      const row = take("staying");
      if (!row) continue;
      const minute = at(6 * 60 + 30, 23 * 60);
      add("request", { minute, rowId: row.id, guestName: nameOf(row), ref: row.confirmation, room: row.roomNumber, confidence: 0.99, estimateQar: staffQar("guest_request"), pick: offset + k, ...everyday("request", offset + k, row, minute, cat) });
    }

    // Sick calls: People & HR fills tomorrow's shift (one call comes in before dawn).
    for (let k = 0; k < target.staff; k++) {
      add("staff", { minute: k === 0 ? between(r, 5 * 60 + 15, 6 * 60 + 10) : at(9 * 60, 21 * 60), title: "Staff sick call", confidence: 0.99, estimateQar: staffQar("staff_cover"), pick: offset + k, ...everyday("staff", offset + k, null, 0, cat) });
    }

    // Wear the AI predicts on the plant (IoT sensors): one detection overnight.
    for (let k = 0; k < Math.min(target.iot, insights.length); k++) {
      const i = insights[k];
      const optimise = i.action?.kind === "optimize";
      add("iot", { minute: k === 0 ? between(r, 60, 300) : at(6 * 60, 21 * 60), agent: AGENTS[i.agent] ? i.agent : "operations", insightId: i.id, title: i.title, detail: `${i.asset} · ${i.evidence[0]} · ${i.prediction}`, confidence: i.confidence, estimateQar: (optimise ? i.valueQar / 30 : i.valueQar) + staffQar("facility_maintenance") });
    }

    // Processes designed in the Designer to start "when a signal appears".
    for (let k = 0; k < Math.min(target.designed, scenarios.length); k++) {
      const sc = scenarios[k];
      const row = sc.subject?.type === "guest" ? take("staying") : null;
      if (sc.subject?.type === "guest" && !row) continue;
      add("designed", { minute: at(9 * 60, 21 * 60), agent: AGENTS[sc.leadAgent] ? sc.leadAgent : "concierge", scenarioId: sc.id, rowId: row?.id ?? null, guestName: row ? nameOf(row) : null, ref: row?.confirmation ?? null, room: row?.roomNumber ?? null, title: sc.name, detail: `${sc.trigger.signal?.match ? `Signal: ${sc.trigger.signal.match}` : "Designed process"}${row ? ` · ${nameOf(row)}, room ${row.roomNumber}` : ""}`, confidence: 0.85, estimateQar: staffQar("custom") });
    }

    // Ranks: the order the kinds join a growing day, so a day of N signals is the first N.
    const capacity = Object.fromEntries(Object.entries(lists).map(([k, list]) => [k, list.length]));
    const seen = Object.fromEntries(Object.keys(MIX).map((k) => [k, 0]));
    const signals = [];
    growth(capacity).forEach((kind, rank) => signals.push({ ...lists[kind][seen[kind]++], rank, status: "scheduled", reason: null, missionId: null, outcome: null }));
    return signals.sort((a, b) => a.minute - b.minute || a.rank - b.rank);
  }

  /** Today's plan (built once per Doha date; the same date always gives the same plan). */
  async #ensureDay() {
    const date = hotelToday();
    const plan = this.#state.plan;
    if (plan?.date === date) {
      // Planned for the other kind of edition (the app restarted after a switch): what has not started is planned again.
      if (Boolean(plan.b2b) !== isB2b()) this.#replan(plan);
      return false;
    }
    if (plan) await this.#closeDay(plan);
    const signals = this.#build(date);
    this.#state.plan = { date, builtAt: new Date().toISOString(), b2b: isB2b(), signals };
    // A day that starts while the autopilot runs runs from midnight; after a restart the missed signals catch up.
    if (plan && this.#ticks > 1) this.#activeSince = 0;
    const counts = Object.entries(Object.groupBy(this.#active(), (s) => s.kind)).map(([k, list]) => `${list.length} ${k}`);
    console.log(`[autopilot] ${date}: ${this.#active().length} signals planned (${counts.join(", ")})`);
    this.#changed();
    return true;
  }

  /** The night audit of the day that ended: arrivals that never came are no-shows; its guests can leave the CRM. */
  async #closeDay(plan) {
    for (const s of plan.signals.filter((x) => x.kind === "late_arrival" && x.status !== "skipped")) {
      const guest = crm.get(s.rowId);
      if (guest?.booking.status !== "Reserved") continue;
      this.#state.noShows[s.rowId] = guest.booking.checkOut;
      await crm.update(s.rowId, (g) => void (g.booking.status = "NoShow"), "Autopilot · night audit");
    }
  }

  // ---- the day's loop ----

  async #tick() {
    this.#ticks += 1;
    try {
      await this.#ensureDay();
      this.#evaluate();
      await this.#sync();
      // The guardrails' autonomy switch: while it is off the autopilot starts no new work.
      if (!guardrails.halted) await this.#startNext();
    } catch (error) {
      console.error("[autopilot]", error.message);
    }
  }

  /** Signals whose time has come are due; those missed while the autopilot was not running catch up or are skipped. */
  #evaluate() {
    if (!this.#enabled) return;
    const now = this.#now();
    for (const s of this.#active()) {
      if (s.status !== "scheduled" || s.kind === "waitlist" || s.minute > now) continue;
      if (s.minute >= this.#activeSince) Object.assign(s, { status: "due", dueAt: new Date().toISOString() });
      else if (now - s.minute <= CATCH_UP_MINUTES) Object.assign(s, { status: "due", catchUp: true, dueAt: new Date().toISOString() });
      else Object.assign(s, { status: "skipped", reason: "Missed while the autopilot was not running" });
      this.#changed();
    }
    // Every overdue arrival has been dealt with: no more rooms will be released today.
    const arrivals = this.#active().filter((s) => s.kind === "late_arrival");
    if (arrivals.length && arrivals.every((s) => !OPEN.has(s.status) && s.status !== "started")) {
      for (const s of this.#active().filter((x) => x.kind === "waitlist" && x.status === "scheduled")) {
        Object.assign(s, { status: "skipped", reason: "No room was released for this caller today" });
        this.#changed();
      }
    }
  }

  #inFlight() {
    return workflows.list().filter((w) => w.data?.autopilot && !FINAL.has(w.status) && !waitsForPerson(w)).length;
  }

  /** Starts the next due signal when the limits allow: one at a time, at most four background missions in flight. */
  async #startNext() {
    if (!this.#enabled || this.#starting || this.#busy()) return;
    const due = this.#active()
      .filter((s) => s.status === "due")
      .sort((a, b) => Number(Boolean(b.chained)) - Number(Boolean(a.chained)) || Number(Boolean(a.catchUp)) - Number(Boolean(b.catchUp)) || a.minute - b.minute);
    const next = due[0];
    if (!next) return;
    if (!next.chained && this.#inFlight() >= MAX_IN_FLIGHT) return;
    if (next.catchUp && Date.now() - this.#lastStart < Math.max(5000, CATCH_UP_MS / config.autopilot.testSpeed)) return;
    if (this.#signals().filter((s) => s.missionId).length >= MAX_STARTS) return;
    this.#starting = true;
    try {
      await this.#start(next);
    } finally {
      this.#starting = false;
      this.#lastStart = Date.now();
    }
  }

  async #start(s) {
    try {
      // The agent's job rules (Agent 360) may keep signals away from it, or outside its hours: left to a person.
      const job = agentJobs.accepts(s.agent, "signal");
      if (!job.ok) {
        agentJobs.log({ agent: s.agent, trigger: "signal", outcome: "held", what: s.title, reason: job.reason });
        throw Object.assign(new Error(`${job.reason}: left to a person`), { skip: true });
      }
      // A Supervised or Advisory agent does not start work on its own (Access management › AI agents).
      const { level } = agentAccess.autonomy(s.agent);
      if (level !== "autonomous") {
        agentAccess.log({ agent: s.agent, op: "autonomy", outcome: "held", what: `start “${s.title}” (set to ${AUTONOMY_LEVELS[level].label}: left to a person)`, practice: true });
        throw Object.assign(new Error(`${AGENTS[s.agent]?.name ?? s.agent} is set to ${AUTONOMY_LEVELS[level].label} in Access management: left to a person`), { skip: true });
      }
      const input = await this.#input(s);
      const w = await workflows.start(s.type, { ...input, autopilot: true, trigger: "signal" });
      Object.assign(s, { status: "started", missionId: w.id, startedAt: new Date().toISOString(), startedClock: hhmm(this.#now()), outcome: w.statusText });
      console.log(`[autopilot] ${hhmm(this.#now())} ${s.title}${s.guestName ? ` · ${s.guestName}` : ""} -> ${AGENTS[w.lead]?.name ?? w.lead}, ${w.id}`);
      await autonomy.logSignal({ signalId: `ap-${s.id}`, clock: hhmm(this.#now()), category: w.label, title: `${s.title}${s.guestName ? ` · ${s.guestName}` : ""}`, detail: s.detail, guestId: w.guestId, agent: w.lead, confidence: s.confidence, valueQar: Math.round(s.estimateQar), missionId: w.id }).catch((error) => console.error("[autopilot] decision log:", error.message));
    } catch (error) {
      if (error.skip || error.jobRule) Object.assign(s, { status: "skipped", reason: error.message });
      else {
        Object.assign(s, { status: "failed", reason: `Could not start: ${String(error.message).slice(0, 160)}` });
        console.error(`[autopilot] ${s.id} could not start:`, error.message);
      }
    }
    this.#changed();
  }

  /** What the signal's playbook needs; the ledger guest comes into the CRM first. */
  async #input(s) {
    const skip = (message) => Object.assign(new Error(message), { skip: true });
    if (s.kind === "staff") return { reason: s.reason };
    if (s.kind === "waitlist") return { entryId: s.entry.id };
    if (s.kind === "iot") {
      const open = fleet.insights().filter((i) => !workflows.list().some((w) => w.type === "facility_maintenance" && w.data?.insightId === i.id && dayOf(w.createdAt) === hotelToday() && w.status !== "cancelled"));
      const insight = open.find((i) => i.id === s.insightId) ?? open[0];
      if (!insight) throw skip("No open IoT prediction left today: the plant is healthy");
      const { rulDays, failureProb, health, ...rest } = insight;
      if (insight.id !== s.insightId) Object.assign(s, { insightId: insight.id, title: insight.title, detail: `${insight.asset} · ${insight.evidence[0]} · ${insight.prediction}` });
      return { insight: { ...rest, trigger: "signal" } };
    }
    if (s.kind === "designed") {
      const scenario = designer.scenario(s.scenarioId);
      if (!scenario) throw skip("The designed process was deleted");
      return { scenario, guest: s.rowId ? await this.#guest(s) : null };
    }
    const guest = await this.#guest(s);
    if (s.kind === "late_arrival" || s.kind === "late_checkout") return { guest };
    if (s.kind === "transfer") return { guest, conversationId: null, channel: null, request: s.request };
    if (s.kind === "request") return { guest, request: s.request, owner: s.owner };
    return { guest, conversationId: null, channel: null, issue: s.issue };
  }

  /** The signal's ledger guest in the CRM (brought in now, or already there for an earlier signal of the stay). */
  async #guest(s) {
    const current = crm.get(s.rowId);
    if (current && !isAutopilot(current)) throw Object.assign(new Error("The booking belongs to a featured guest"), { skip: true });
    const row = reservations.get(s.rowId);
    if (!row) throw Object.assign(new Error("The booking is no longer in the reservation ledger"), { skip: true });
    const story = s.story ?? {};
    const pickup = story.pickup ? [{ id: `B-${s.rowId}`, service: "airport_transfer", venue: VENDOR.name, date: row.checkIn, time: story.pickup.time, vehicle: "sedan", price: VENDOR.fleet["Mercedes S-Class"].rate, status: "confirmed", source: "Booking", vendorReference: story.pickup.reference, notes: "Meet at arrivals with a name sign" }] : [];
    const record = current ? { ...current, ...(story.rehearsal ? { rehearsal: story.rehearsal } : {}), reservations: [...(current.reservations ?? []).filter((x) => x.id !== `B-${s.rowId}`), ...pickup] } : guestRecord(row, row.status, { ...story, reservations: pickup });
    this.#state.guests[s.rowId] = { until: row.checkOut, signals: [...new Set([...(this.#state.guests[s.rowId]?.signals ?? []), s.id])] };
    return crm.put(record, current ? current.updatedBy : "Autopilot · reservation ledger");
  }

  // ---- missions, chains and guests ----

  #onMission(w) {
    if (!w.data?.autopilot || !this.#state.plan) return;
    // A completed mission (a signal's, or a follow-up it handed over) adds to the day's value.
    if (w.status === "completed") this.#changed();
    const s = this.#signals().find((x) => x.missionId === w.id);
    if (s) {
      const status = ["completed", "rejected"].includes(w.status) ? "done" : w.status === "cancelled" || waitsForPerson(w) ? "failed" : "started";
      if (s.status !== status || (status !== "started" && s.outcome !== w.statusText)) {
        Object.assign(s, { status, outcome: w.statusText, ...(status === "started" ? {} : { endedAt: new Date().toISOString(), endedClock: hhmm(this.#now()) }) });
        this.#changed();
      }
    }
    // A no-show released a room one of the day's waitlisted callers wanted: the offer is the next signal.
    const entryId = w.type === "late_arrival" ? w.data.waitlistMatch?.entryId : null;
    const offer = entryId && this.#signals().find((x) => x.kind === "waitlist" && x.entry.id === entryId && x.status === "scheduled");
    if (offer) {
      Object.assign(offer, { status: "due", chained: true, dueAt: new Date().toISOString(), minute: Math.max(offer.minute, Math.floor(this.#now())), time: hhmm(this.#now()), estimated: false, detail: `${offer.detail} · ${w.guestName} will not come` });
      this.#changed();
      // The no-show reaches the ledger first, so the released room is free when the offer looks for it.
      this.#sync()
        .then(() => this.#startNext())
        .catch(() => {});
    }
    // The waitlisted caller took the room: their new booking is the autopilot's guest too.
    if (w.type === "waitlist_offer" && w.data.booking?.guestId && !this.#state.guests[w.data.booking.guestId]) {
      this.#state.guests[w.data.booking.guestId] = { until: crm.get(w.data.booking.guestId)?.booking.checkOut ?? hotelToday(), signals: [] };
      this.#changed();
    }
    clearTimeout(this.#syncTimer);
    this.#syncTimer = setTimeout(() => this.#sync().catch((error) => console.error("[autopilot] sync:", error.message)), 1500);
  }

  /** The ledger follows the missions (held arrivals and departures, no-shows); the CRM copies follow the ledger. */
  #sync() {
    this.#syncing = this.#syncing.then(() => this.#syncNow()).catch((error) => console.error("[autopilot] sync:", error.message));
    return this.#syncing;
  }

  async #syncNow() {
    const today = hotelToday();
    for (const [id, until] of Object.entries(this.#state.noShows)) if (until < today) delete this.#state.noShows[id];
    const holds = Object.fromEntries(Object.keys(this.#state.noShows).map((id) => [id, { noShow: true }]));
    for (const s of this.#signals().filter((x) => ["late_arrival", "late_checkout"].includes(x.kind) && x.status !== "skipped")) {
      if (!this.#enabled && OPEN.has(s.status)) continue;
      if (OPEN.has(s.status) && s.rank >= this.#perDay()) continue;
      const b = crm.get(s.rowId)?.booking;
      if (s.kind === "late_arrival") {
        if (b?.status === "NoShow") {
          holds[s.rowId] = { noShow: true };
          this.#state.noShows[s.rowId] = b.checkOut;
        } else if (b?.lateArrival?.eta) {
          // A new arrival time before the signal's own time means after midnight: the room waits all day.
          const at = parseTime(b.lateArrival.eta);
          holds[s.rowId] = { in: at == null || at < s.minute - 120 ? HOLD : at };
        } else holds[s.rowId] = { in: HOLD };
      } else holds[s.rowId] = { out: b?.lateCheckout?.status === "confirmed" ? (parseTime(b.lateCheckout.time) ?? HOLD) : HOLD };
    }
    reservations.setHolds(holds);

    // The CRM copies of the autopilot's guests check in and out with the ledger.
    const now = hotelClock.minutes();
    for (const g of crm.list().filter(isAutopilot)) {
      const b = g.booking;
      if (b.status === "NoShow" || b.status === "Cancelled") continue;
      const row = reservations.get(g.id);
      const status = row ? row.status : b.checkIn > today ? "Reserved" : b.checkOut < today || (b.checkOut === today && now >= 11 * 60) ? "CheckedOut" : b.checkIn < today || now >= (parseTime(b.arrival?.eta) ?? 19 * 60) ? "CheckedIn" : "Reserved";
      if (status === b.status || (status === "NoShow" && !row)) continue;
      await crm.update(
        g.id,
        (x) => {
          x.booking.status = status;
          if (status !== "Reserved") x.booking.checkInConfirmed = true;
          if (status === "CheckedIn" && !x.booking.roomNumber) x.booking.roomNumber = assignRoom(x);
        },
        BY,
      );
    }
    await this.#prune(today);
  }

  /** The autopilot's guests leave the CRM the day after their signal was dealt with, or after their stay. */
  async #prune(today) {
    const missions = workflows.list();
    const signals = new Map(this.#signals().map((s) => [s.id, s]));
    // Its guests the autopilot lost track of (a reset while a mission was starting) leave by the same rule.
    for (const g of crm.list().filter(isAutopilot)) this.#state.guests[g.id] ??= { until: g.booking.checkOut, signals: [] };
    const gone = [];
    for (const [id, entry] of Object.entries(this.#state.guests)) {
      const guest = crm.get(id);
      if (!guest) {
        delete this.#state.guests[id];
        continue;
      }
      if (!isAutopilot(guest) || missions.some((w) => w.guestId === id && !FINAL.has(w.status) && dayOf(w.createdAt) === today)) continue;
      const open = entry.signals.some((sid) => signals.has(sid) && (OPEN.has(signals.get(sid).status) || signals.get(sid).status === "started"));
      const touchedToday = entry.signals.some((sid) => signals.has(sid)) || missions.some((w) => w.guestId === id && dayOf(w.createdAt) === today);
      if (open || (touchedToday && entry.until >= today)) continue;
      gone.push(id);
    }
    if (!gone.length) return;
    for (const id of await crm.removeMany(gone)) delete this.#state.guests[id];
    console.log(`[autopilot] ${gone.length} guest${gone.length === 1 ? "" : "s"} left the CRM after their stay or signal`);
    this.#changed();
  }

  #waitlistEntries() {
    return this.#active()
      .filter((s) => s.kind === "waitlist" && s.status !== "skipped" && s.date === hotelToday())
      .map((s) => s.entry);
  }

  /** Demo reset: today's plan starts again; signals already past catch up (three hours) or are skipped. */
  async #reset() {
    this.#state.plan = null;
    this.#state.guests = {};
    this.#state.noShows = {};
    reservations.setHolds({});
    this.#activeSince = this.#now();
    this.#lastStart = Date.now();
    await this.#ensureDay();
    this.#evaluate();
    this.#changed();
  }

  // ---- settings and the view ----

  get enabled() {
    return this.#enabled;
  }

  async updateSettings({ enabled, perDay } = {}) {
    if (enabled !== undefined && typeof enabled !== "boolean") throw Object.assign(new Error("enabled must be true or false"), { status: 400 });
    if (perDay !== undefined && !(Number.isInteger(perDay) && perDay >= MIN_PER_DAY && perDay <= MAX_PER_DAY)) throw Object.assign(new Error(`perDay must be a whole number from ${MIN_PER_DAY} to ${MAX_PER_DAY}`), { status: 400 });
    if (typeof enabled === "boolean" && enabled !== this.#enabled) {
      this.#enabled = enabled;
      this.#state.settings.enabled = enabled;
      // Switched on: what was missed in the last three hours catches up; switched off: nothing new starts.
      if (enabled) {
        this.#activeSince = this.#now();
        this.#lastStart = Date.now();
      }
      console.log(`[autopilot] switched ${enabled ? "on" : "off"}`);
    }
    if (perDay !== undefined && perDay !== this.#state.settings.perDay) {
      const before = this.#state.settings.perDay;
      this.#state.settings.perDay = perDay;
      // Signals that join a bigger day after their time has passed do not run (a showcase day keeps its full plan).
      const now = this.#now();
      if (!showcaseOf(this.#state.plan?.date)) for (const s of this.#signals()) if (s.rank >= before && s.rank < perDay && s.status === "scheduled" && s.kind !== "waitlist" && s.minute < now) Object.assign(s, { status: "skipped", reason: "Added to the day after its time" });
    }
    this.#changed();
    await this.#sync();
    this.#tick();
    return this.view();
  }

  /** After an industry switch: the day's everyday signals not started yet speak the new edition (same entries, its words). */
  async retarget() {
    const plan = this.#state.plan;
    if (!plan) return 0;
    // To or from QNBN's edition the customers change (organisations, not guests): the day is planned again.
    if (Boolean(plan.b2b) !== isB2b()) return this.#replan(plan);
    const cat = catalogue();
    const seen = {};
    let changed = 0;
    for (const s of plan.signals) {
      if (!EVERYDAY.has(s.kind)) continue;
      seen[s.kind] = (seen[s.kind] ?? -1) + 1;
      s.pick ??= hashOf(plan.date) + seen[s.kind];
      const row = s.rowId ? reservations.row(s.rowId) : null;
      if (s.status !== "scheduled" || (s.kind !== "staff" && !row)) continue;
      Object.assign(s, everyday(s.kind, s.pick, row, s.minute, cat));
      changed += 1;
    }
    if (changed) this.#changed();
    return changed;
  }

  /**
   * The day's signals that have not started are planned again for the edition running now; those started, done or
   * skipped stay in the day's record. Only signals still to come are added, so nothing missed catches up at once.
   */
  #replan(plan) {
    const b2b = isB2b();
    const now = this.#now();
    const kept = plan.signals.filter((s) => s.missionId || !OPEN.has(s.status));
    const fresh = this.#build(plan.date)
      .filter((s) => s.minute >= now)
      .map((s) => ({ ...s, id: `${s.id}-${b2b ? "b2b" : "ledger"}` }));
    plan.signals = [...kept, ...fresh].sort((a, b) => a.minute - b.minute || a.rank - b.rank);
    plan.b2b = b2b;
    console.log(`[autopilot] ${plan.date}: planned again for the ${industry.active().name} edition (${fresh.length} signals to come)`);
    this.#changed();
    return fresh.length;
  }

  /** Today's plan, what the agents did with it and what it was worth (QAR). */
  view() {
    const today = hotelToday();
    const missions = workflows.list().filter((w) => w.data?.autopilot && dayOf(w.createdAt) === today);
    const byId = new Map(missions.map((w) => [w.id, w]));
    const followUps = new Map();
    for (const w of missions) if (w.sourceConversationId) (followUps.get(w.sourceConversationId) ?? followUps.set(w.sourceConversationId, []).get(w.sourceConversationId)).push(w);
    const worth = (w) => missionValue(w).reduce((sum, item) => sum + item.amount, 0);
    const valueOf = (w, depth = 0) => (w ? worth(w) + (depth < 3 ? w.calls.flatMap((c) => followUps.get(c.conversationId) ?? []).reduce((sum, x) => sum + valueOf(x, depth + 1), 0) : 0) : 0);
    const signals = this.#active().map(({ story, entry, request, issue, rank, pick, ...s }) => {
      const w = s.missionId ? byId.get(s.missionId) : null;
      return { ...s, agentName: AGENTS[s.agent]?.name ?? s.agent, estimateQar: Math.round(s.estimateQar), valueQar: Math.round(valueOf(w)), lead: w?.lead ?? s.agent };
    });
    const byAgent = Object.fromEntries(Object.keys(AGENTS).map((k) => [k, { missions: 0, done: 0, valueQar: 0 }]));
    for (const w of missions) {
      const a = (byAgent[w.lead] ??= { missions: 0, done: 0, valueQar: 0 });
      a.missions += 1;
      if (["completed", "rejected"].includes(w.status)) a.done += 1;
      a.valueQar += Math.round(worth(w));
    }
    const count = (statuses) => signals.filter((s) => statuses.includes(s.status)).length;
    return {
      settings: { enabled: this.#enabled, perDay: this.#state.settings.perDay, source: this.#source(), minPerDay: MIN_PER_DAY, maxPerDay: MAX_PER_DAY, maxInFlight: MAX_IN_FLIGHT, testSpeed: config.autopilot.testSpeed },
      // A showcase day runs the largest plan in its window, whatever the chosen size.
      showcase: showcaseOf(today) ? { ...showcaseOf(today), window: `${hhmm(showcaseOf(today).from)}-${hhmm(showcaseOf(today).to)}`, perDay: MAX_PER_DAY } : null,
      clock: hhmm(this.#now()),
      today: {
        date: this.#state.plan?.date ?? today,
        planned: signals.length,
        started: count(["started", "done", "failed"]),
        running: count(["started"]),
        done: count(["done"]),
        failed: count(["failed"]),
        due: count(["due"]),
        skipped: count(["skipped"]),
        missions: missions.length,
        valueQar: Math.round(missions.reduce((sum, w) => sum + worth(w), 0)),
        byAgent,
      },
      signals,
    };
  }

  #changed() {
    clearTimeout(this.#notify);
    this.#notify = setTimeout(() => {
      this.#write(JSON.stringify(this.#state));
      this.emit("change");
    }, 300);
  }
}

export const autopilot = new Autopilot();
