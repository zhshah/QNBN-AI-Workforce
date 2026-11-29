// The hotel's business history for Microsoft Fabric, day by day beside server/fabric-history.js (which hands over each
// day's figures): the bookings (the same stays as the Dynamics 365 GuestBooking history, scripts/d365-history.js),
// folio postings, purchase orders and invoices, guest feedback, housekeeping, shifts, the AI models' usage, the calls to
// the systems the agents keep in sync and the agents' autonomous decisions. Its own seeded streams: the original tables'
// rows never change. Money adds up with the record: room postings make each day's room revenue to the riyal, the AI
// hours returned and the AI cost follow the value rules (server/mission-value.js).
import { createHash } from "node:crypto";
import { VENUES } from "./booking.js";
import { config } from "./config.js";
import { HOTEL_UTC_OFFSET_H } from "./fabric-schema.js";
import { CHANNELS } from "./guestbooking.js";
import { INVENTORY } from "./inventory.js";
import { ASSUMPTIONS, MODEL_COST_PER_TASK, RATES, STAFF_MINUTES, valueModel, WARNINGS } from "./mission-value.js";
import { FLOORS_BY_TYPE, ROOM_TYPES, ROOMS_PER_FLOOR } from "./seed-data.js";

const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;
const MIN_MS = 60_000;
const OFFSET_MS = HOTEL_UTC_OFFSET_H * HOUR_MS;

// ---- keyed choices, exactly as scripts/d365-history.js makes them (the same key always gives the same answer) ----
const unit = (key) => createHash("sha256").update(key).digest().readUInt32BE(0) / 2 ** 32;
const pickKey = (key, list) => list[Math.floor(unit(key) * list.length)];
const betweenKey = (key, lo, hi) => lo + Math.floor(unit(key) * (hi - lo + 1));
function choose(u, table) {
  const entries = Object.entries(table);
  let x = u * entries.reduce((sum, [, w]) => sum + w, 0);
  for (const [value, w] of entries) if ((x -= w) < 0) return value;
  return entries.at(-1)[0];
}
const weightedKey = (key, table) => choose(unit(key), table);

// ---- seeded streams (as server/fabric-history.js) for everything else ----
function seedOf(text) {
  let h = 1779033703 ^ text.length;
  for (let i = 0; i < text.length; i++) {
    h = Math.imul(h ^ text.charCodeAt(i), 3432918353);
    h = (h << 13) | (h >>> 19);
  }
  return h >>> 0;
}
function random(key) {
  let a = seedOf(key);
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const span = (r, lo, hi) => lo + (hi - lo) * r();
const int = (r, lo, hi) => Math.floor(span(r, lo, hi + 1));
const pick = (r, list) => list[Math.floor(r() * list.length)];
const weighted = (r, table) => choose(r(), table);
const round = (v, digits = 0) => Math.round(v * 10 ** digits) / 10 ** digits;
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const pad2 = (n) => String(n).padStart(2, "0");
const sum = (list) => list.reduce((s, x) => s + x, 0);

// ---- hotel time ----
const hotelDate = (ms) => new Date(ms + OFFSET_MS).toISOString().slice(0, 10);
const midnight = (date) => Date.parse(`${date}T00:00:00Z`) - OFFSET_MS;
const atLocal = (date, hours) => new Date(midnight(date) + hours * HOUR_MS);
const addDays = (date, n) => new Date(Date.parse(`${date}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);
/** The share of the hotel's work the AI agents took on (as server/fabric-history.js): x days before the history's end. */
const adoption = (x) => 0.32 + 0.68 * Math.max(0, 1 - x / 90) ** 1.1;
const recentOf = (x) => Math.max(0, 1 - x / 90);

/** Whole numbers in proportion to the weights that add up to `total` exactly (largest remainder). */
function allocate(total, weights) {
  const entries = Object.entries(weights).filter(([, w]) => w > 0);
  const out = Object.fromEntries(entries.map(([k]) => [k, 0]));
  const weight = sum(entries.map(([, w]) => w));
  if (!weight || total <= 0) return out;
  const raw = entries.map(([k, w]) => [k, (total * w) / weight]);
  for (const [k, v] of raw) out[k] = Math.floor(v);
  let left = total - sum(Object.values(out));
  for (const [k] of [...raw].sort((a, b) => (b[1] % 1) - (a[1] % 1))) {
    if (left <= 0) break;
    out[k] += 1;
    left -= 1;
  }
  return out;
}

// ---- the stays, ported from scripts/d365-history.js (bookingHistory and bookingRow) ----
const NATIONALITIES = { QAT: 12, SAU: 8, ARE: 5, KWT: 3, OMN: 2, BHR: 2, GBR: 9, USA: 7, IND: 10, PAK: 4, DEU: 5, FRA: 4, ITA: 3, ESP: 2, CHN: 5, JPN: 3, KOR: 2, AUS: 3, EGY: 4, JOR: 2, LBN: 2, TUR: 3, PHL: 2, CAN: 2, NLD: 1, BRA: 1, ZAF: 1 };
const TIERS = { Member: 48, Silver: 22, Gold: 20, Platinum: 10 };
const D365_ROOM_WEIGHTS = { "Deluxe City View King": 60, "Deluxe Sea View King": 48, "Executive Club Room": 30, "Family Suite": 16, "Junior Suite": 14, "Royal Suite": 3 };
const NIGHTS = { 1: 16, 2: 30, 3: 25, 4: 14, 5: 8, 6: 4, 7: 3 };
const RATE_FACTOR = { "Room only": 0.9, "Bed & Breakfast": 1, "Half board": 1.18, "Advance purchase (non-refundable)": 0.85, "Corporate rate": 0.88, "App member rate": 0.95, "Club (breakfast and lounge access)": 1 };
const DINING = [["The Pearl Grill", 380, 1250], ["Saffron Lounge", 240, 760], ["Al Bahr", 120, 300]];
const UPGRADE_TO = { "Deluxe City View King": "Deluxe Sea View King", "Deluxe Sea View King": "Executive Club Room", "Executive Club Room": "Junior Suite", "Family Suite": "Junior Suite" };
const TREATMENTS = Object.entries(VENUES.spa["Sidra Spa"].treatments);
const VEHICLES = Object.entries(VENUES.airport_transfer.vehicles);
// How many days ahead each channel books, on average.
const LEAD_DAYS = { website: 24, app: 18, ota: 21, agent: 38, corporate: 12, phone: 9, ai: 4, walkin: 0 };

function channelMix(daysAgo) {
  const recent = Math.max(0, 1 - daysAgo / 90);
  return { website: 24, app: 6 + 12 * recent, ota: 26, agent: 10, corporate: 15, phone: 9 - 4 * recent, ai: 1 + 6 * recent, walkin: 3 };
}
function ratePlanOf(key, channel, roomType) {
  if (roomType === "Executive Club Room") return "Club (breakfast and lounge access)";
  if (channel === "corporate") return "Corporate rate";
  if (channel === "app") return "App member rate";
  if (channel === "ota") return pickKey(`${key}|plan`, ["Room only", "Bed & Breakfast", "Advance purchase (non-refundable)"]);
  return pickKey(`${key}|plan`, ["Bed & Breakfast", "Bed & Breakfast", "Room only", "Half board", "Advance purchase (non-refundable)"]);
}
const roomFor = (key, type) => `${pad2(betweenKey(`${key}|floor`, ...FLOORS_BY_TYPE[type]))}${pad2(betweenKey(`${key}|door`, 1, ROOMS_PER_FLOOR))}`;

// ---- the hotel's operations vocabulary ----
// Rooms of each type that sell, relative to the type's size (suites sell less often).
const TYPE_OCCUPANCY = { "Deluxe City View King": 1, "Deluxe Sea View King": 1, "Executive Club Room": 0.95, "Family Suite": 0.8, "Junior Suite": 0.75, "Royal Suite": 0.45 };
const CHANNEL_RATE = { website: 1, app: 0.95, ota: 0.92, agent: 0.9, corporate: 0.88, phone: 1, ai: 1, walkin: 1.08 };
// [category, outlet, checks per occupied room, average check (QAR), share booked by the AI agents 90 days ago → now, agent]
const OUTLETS = [
  ["Food & beverage", "Al Bahr", 0.62, [92, 118], [0.02, 0.08], "concierge"],
  ["Food & beverage", "The Pearl Grill", 0.3, [340, 430], [0.06, 0.3], "concierge"],
  ["Food & beverage", "Saffron Lounge", 0.24, [210, 270], [0.06, 0.28], "concierge"],
  ["Food & beverage", "In-room dining", 0.16, [150, 190], [0.1, 0.42], "concierge"],
  ["Food & beverage", "Pool bar", 0.35, [62, 88], [0, 0.04], "concierge"],
  ["Spa", "Sidra Spa", 0.075, [470, 640], [0.12, 0.45], "concierge"],
  ["Minibar & laundry", "Minibar", 0.22, [45, 70], [0, 0], ""],
  ["Minibar & laundry", "Laundry", 0.07, [95, 150], [0.05, 0.25], "concierge"],
];
const PAYMENT_METHODS = { Card: 58, "City ledger": 17, "Online prepaid": 14, Cash: 4, "Loyalty points": 3, "Bank transfer": 4 };
const SERVICE_MIN = { "Deluxe City View King": [16, 24], "Deluxe Sea View King": [16, 24], "Executive Club Room": [18, 27], "Family Suite": [24, 34], "Junior Suite": [26, 36], "Royal Suite": [45, 70] };
const CLEAN_MIN = { "Deluxe City View King": [28, 38], "Deluxe Sea View King": [28, 38], "Executive Club Room": [33, 44], "Family Suite": [42, 56], "Junior Suite": [45, 60], "Royal Suite": [80, 110] };
const TURNDOWN_TYPES = new Set(["Executive Club Room", "Family Suite", "Junior Suite", "Royal Suite"]);
const HOUSEKEEPING_REQUESTS = /pillow|cot|towel|iron|prayer mat/i;
// Fictional room attendants, by the floors they look after.
const ATTENDANTS = [
  "Maria Santos", "Joseph Mensah", "Ana Reyes", "Ibrahim Saleh", "Grace Wanjiru", "Priya Nair", "Rina Gurung", "Dilnoza Karimova", "Fatima Zahra Idrissi", "Rosa Villanueva",
  "Samuel Owusu", "Mei Lin Tan", "Arjun Thapa", "Leah Mwangi", "Nimal Perera", "Hasan Uddin", "Carmen Dela Cruz", "Aisha Bello", "Tenzin Dorje", "Lucia Fernandes",
  "Kofi Asante", "Sunita Rai", "Rashid Karim", "Joy Okonkwo", "Marisol Ramos", "Bilal Ahmed", "Ewa Kowalska", "Nadia Haque",
];
const attendantOf = (r, floor) => ATTENDANTS[((floor - 4) * 3 + int(r, 0, 2)) % ATTENDANTS.length];
const POSITIVE_THEMES = ["Staff friendliness", "Room comfort", "Cleanliness", "Breakfast", "Sea view", "Spa", "Speed of service", "AI concierge was helpful", "Quick check-in", "Location"];
const NEGATIVE_THEMES = ["Noise", "Room not ready on arrival", "Wi-Fi", "Air conditioning", "Waiting for the car", "Price for value", "Slow check-in", "Housekeeping missed the room", "Breakfast queue"];
const NPS_BY_CSAT = { 5: { 10: 55, 9: 35, 8: 10 }, 4: { 9: 20, 8: 45, 7: 30, 6: 5 }, 3: { 7: 25, 6: 35, 5: 25, 4: 15 }, 2: { 5: 20, 4: 30, 3: 30, 2: 20 }, 1: { 3: 20, 2: 30, 1: 25, 0: 25 } };
const TYPE_LIFT = { "Deluxe City View King": -0.02, "Deluxe Sea View King": 0.02, "Executive Club Room": 0.04, "Family Suite": 0.02, "Junior Suite": 0.05, "Royal Suite": 0.08 };
const TIER_LIFT = { Member: 0, Silver: 0.01, Gold: 0.03, Platinum: 0.05 };

// [department, planned per shift (morning, evening, night)]; housekeeping and F&B follow the occupancy.
const DEPARTMENTS = [
  ["Front Office", () => [6, 6, 3]],
  ["Reservations", () => [4, 3, 0]],
  ["Guest Relations & Concierge", () => [4, 4, 2]],
  ["Housekeeping", (occ) => [Math.round(12 + 14 * occ), Math.round(4 + 6 * occ), 2]],
  ["Food & Beverage", (occ) => [Math.round(12 + 8 * occ), Math.round(15 + 9 * occ), 4]],
  ["Kitchen", (occ) => [Math.round(10 + 5 * occ), Math.round(11 + 6 * occ), 3]],
  ["Engineering", () => [6, 5, 3]],
  ["Security", () => [5, 5, 5]],
  ["Spa & Leisure", () => [5, 6, 0]],
  ["Finance", () => [4, 0, 1]],
  ["IT", () => [2, 1, 1]],
  ["Human Resources", () => [2, 0, 0]],
];
const SHIFTS = [["Morning", 7], ["Evening", 15], ["Night", 23]];
// Where the staff time each kind of AI work returns would have been spent (the value rules' minutes, server/mission-value.js).
const MISSION_DEPARTMENT = {
  maintenance: { Engineering: 1 },
  airport_transfer: { "Guest Relations & Concierge": 1 },
  late_arrival: { "Front Office": 1 },
  late_checkout: { "Front Office": 0.5, Housekeeping: 0.5 },
  waitlist_offer: { Reservations: 1 },
  guest_request: { "Guest Relations & Concierge": 0.5, Housekeeping: 0.5 },
  it_incident: { IT: 1 },
  staff_cover: { "Human Resources": 1 },
  facility_maintenance: { Engineering: 1 },
  custom: { "Guest Relations & Concierge": 1 },
};
const TALK_DEPARTMENT = { "Guest Relations & Concierge": 0.6, "Front Office": 0.25, Reservations: 0.15 };
const COVER_SHIFT = { "Housekeeping evening shift cover": ["Housekeeping", "Evening"], "Night audit cover": ["Finance", "Night"], "Banquet server cover": ["Food & Beverage", "Evening"] };

// The AI services: [service, model, requests per unit, tokens in / out per request, p50 / p95 latency (ms)].
const AI_SERVICES = [
  ["Azure OpenAI · chat", config.chat.deployment || "gpt-5.6-luna"],
  ["Voice Live · real-time voice", config.voiceLive.model || "gpt-realtime-1.5"],
  ["Azure OpenAI · embeddings", config.embeddings.deployment || "text-embedding-3-large"],
  ["Azure AI Search · hybrid", "semantic + vector"],
  ["Document Intelligence", "prebuilt-idDocument · prebuilt-invoice"],
  ["Azure Speech · avatar", "avatar + neural voices"],
];

// The systems the agents keep in sync: [service, operations, share of the day's calls, latency (ms) range].
const D365_OPS = ["POST /v9.2/incidents", "POST /v9.2/AddToQueue", "POST /v9.2/tasks", "POST /v9.2/annotations", "PATCH /v9.2/cr9ef_guestbookings(…)", "POST /v9.2/phonecalls", "POST /v9.2/emails", "PATCH /v9.2/incidents(…)", "POST /v9.2/CloseIncident"];
const D365_TALK_OPS = ["PATCH /v9.2/contacts(…)", "POST /v9.2/phonecalls", "POST /v9.2/annotations"];
const ERROR_STATUS = { 429: 45, 503: 25, 500: 15, 412: 15 };
const ERROR_TEXT = { 429: "Too many requests: retried", 503: "Service unavailable: retried", 500: "Internal server error", 412: "Precondition failed: the record changed, merged again" };

// Who supplies what (fictional companies), for purchase orders.
const TRANSPORT_PARTNER = config.transport.vendorName || "Pearl Luxury Limousines";
const PARTS_SUPPLIERS = ["Gulf HVAC Services", "Qatar Building Supplies", "Al Rayyan Electrical Trading", "Doha Plumbing Supply"];
const ASSET_SUPPLIER = { "chiller-1": "Cool Air Engineering", "chiller-2": "Cool Air Engineering", "chiller-3": "Cool Air Engineering", lifts: "Lift & Escalator Services Qatar", kitchen: "Coolserv Refrigeration", towers: "Gulf HVAC Services", air: "Gulf HVAC Services", pool: "Aqua Pool Care", ev: "Volt EV Services", solar: "Sunline Solar Maintenance", diesel: "Gulf Fuel Distribution", "water-roof": "Doha Plumbing Supply" };
// [category, suppliers, orders a day, amount range (QAR)] raised by the procurement team.
const STOCK_ORDERS = [
  ["F&B supplies", ["Gulf Fresh Seafood Supply", "Doha Fresh Produce", "Arabian Dairy Company", "Al Waha Bakery Supplies"], 4.2, [1_800, 14_500]],
  ["Housekeeping & linen", ["Gulf Linen Services", "Pure Spa Amenities"], 1.4, [2_400, 18_000]],
  ["Flowers & décor", ["Sidra Floral Design"], 0.6, [600, 4_800]],
  ["Laundry chemicals", ["Crystal Laundry Chemicals"], 0.4, [1_200, 6_500]],
  ["IT & telecom", ["Doha Digital Networks", "Gulf Secure IT"], 0.3, [900, 22_000]],
  ["Marketing", ["Lusail Creative Studio"], 0.2, [3_000, 28_000]],
  ["Engineering & parts", PARTS_SUPPLIERS, 0.8, [400, 9_500]],
];
const DIESEL_ORDER_QAR = 12_300;

/**
 * One generator per history: `day(context)` yields the rows of one hotel day as [table, row] (only the tables `want`
 * accepts), `finish()` the cancellations and no-shows, which need every day's arrivals first (as Dynamics 365 has them).
 */
export class HotelHistory {
  #used = new Set();
  #arrivalsByIndex = new Map();
  #poNumber = 10_000;

  constructor({ anchorDay, days, want }) {
    this.want = want;
    this.anchorDay = anchorDay;
    this.anchorUtc = midnight(anchorDay);
    // scripts/d365-history.js counts its days from midnight UTC of the anchor's date.
    this.anchorDate = Date.parse(`${anchorDay}T00:00:00Z`);
    this.start = this.anchorDate - days * DAY_MS;
    this.stays = ["Bookings", "GuestFeedback", "Housekeeping", "FolioPostings"].some((t) => want(t));
  }

  *day(c) {
    if (this.stays) for (const checkIn of c.checkIns) yield* this.#stay(this.#arrival(checkIn));
    if (this.want("Housekeeping")) yield* this.#requests(c);
    if (this.want("FolioPostings")) yield* this.#folio(c);
    if (this.want("Procurement")) yield* this.#procurement(c);
    if (this.want("Workforce")) yield* this.#workforce(c);
    if (this.want("AiUsage")) yield* this.#aiUsage(c);
    if (this.want("IntegrationEvents")) yield* this.#integration(c);
    if (this.want("Decisions")) yield* this.#decisions(c);
  }

  /** Bookings that never arrived (cancellations and no-shows, as Dynamics 365 has them) and the no-show charges. */
  *finish() {
    if (!this.stays) return;
    for (const [dayIndex, arrivals] of this.#arrivalsByIndex) {
      const cancelled = Math.round(arrivals * 0.03 * (0.5 + unit(`cancel|${dayIndex}`)));
      const noShows = unit(`noshow|${dayIndex}`) < 0.6 ? 1 : 0;
      for (let j = 0; j < cancelled + noShows; j++) {
        const key = `HX-${dayIndex}-${j}`;
        const s = {
          key,
          ref: `CGD-${710000 + dayIndex * 10 + j}`,
          guestId: `HX-${pad2(dayIndex)}${j}`,
          country: weightedKey(`${key}|country`, NATIONALITIES),
          tier: weightedKey(`${key}|tier`, TIERS),
          roomType: weightedKey(`${key}|room`, D365_ROOM_WEIGHTS),
          roomNumber: null,
          arrival: new Date(this.start + dayIndex * DAY_MS + betweenKey(`${key}|hour`, 11, 20) * HOUR_MS),
          nights: betweenKey(`${key}|nights`, 1, 4),
          status: j < cancelled ? "Cancelled" : "NoShow",
        };
        const f = this.#facts(s);
        const base = this.#bookingBase(s, f, s.roomType);
        const booked = this.#bookedAt(s, f);
        const ended = s.status === "Cancelled" ? new Date(booked.getTime() + (s.arrival.getTime() - booked.getTime()) * (0.3 + 0.6 * unit(`${key}|cancelat`))) : new Date(s.arrival.getTime() + 7 * HOUR_MS);
        if (ended.getTime() >= this.anchorUtc) continue;
        if (this.want("Bookings")) {
          yield ["Bookings", { ...base, Timestamp: booked, Event: "created", Status: "Reserved", TotalQar: f.rate * s.nights, ExtrasQar: 0 }];
          yield ["Bookings", { ...base, Timestamp: ended, Event: s.status === "Cancelled" ? "cancelled" : "no_show", Status: s.status }];
        }
        // A no-show pays the first night under the guarantee policy (Platinum members never do).
        if (s.status === "NoShow" && s.tier !== "Platinum" && this.want("FolioPostings")) {
          yield ["FolioPostings", this.#posting({ Timestamp: new Date(ended.getTime() + 40 * MIN_MS), PostingId: `HF-NS-${s.ref.slice(4)}`, Category: "No-show", Outlet: "Front office", Postings: 1, AmountQar: f.rate, PostedBy: "AI agent", Agent: "finance", BookingRef: s.ref, GuestId: s.guestId, RoomType: s.roomType, Channel: CHANNELS[f.channel].label })];
        }
      }
    }
  }

  // ---- bookings, feedback and room care: one stay per arrival in the record's check-ins ----

  #arrival(c) {
    const at = new Date(c.Timestamp);
    const dayIndex = Math.floor((at.getTime() - this.start) / DAY_MS);
    const seq = Number(c.CheckInId.split("-").at(-1));
    const key = c.CheckInId;
    let ref = `CGD-${700000 + dayIndex * 100 + seq}`;
    // Arrivals after midnight in Doha fall on the previous UTC day: as in Dynamics 365, a later stay moves up.
    while (this.#used.has(ref)) ref = `CGD-${Number(ref.slice(4)) + 100000}`;
    this.#used.add(ref);
    this.#arrivalsByIndex.set(dayIndex, (this.#arrivalsByIndex.get(dayIndex) ?? 0) + 1);
    return { key, ref, guestId: `HG-${pad2(dayIndex)}${pad2(seq)}`, country: c.Nationality, tier: c.Tier, roomType: c.RoomType, roomNumber: c.RoomNumber || roomFor(key, c.RoomType), arrival: at, nights: Number(weightedKey(`${key}|nights`, NIGHTS)), method: c.Method };
  }

  /** What Dynamics 365 has for the stay: channel, rate plan, rate, party, extras, upgrade and value. */
  #facts(s) {
    const k = s.key;
    const daysAgo = Math.max(0, (this.anchorDate - s.arrival.getTime()) / DAY_MS);
    const recent = recentOf(daysAgo);
    const departure = new Date(s.arrival.getTime() + s.nights * DAY_MS);
    const status = s.status ?? (departure.toISOString().slice(0, 10) <= this.anchorDay ? "CheckedOut" : "CheckedIn");
    const stayed = status === "CheckedOut" || status === "CheckedIn";
    const channel = weightedKey(`${k}|channel`, channelMix(daysAgo));
    const plan = ratePlanOf(k, channel, s.roomType);
    const rate = Math.round((ROOM_TYPES[s.roomType] * (RATE_FACTOR[plan] ?? 1) * (0.92 + 0.16 * unit(`${k}|season`))) / 10) * 10;
    const family = s.roomType === "Family Suite";
    const adults = family || s.roomType === "Royal Suite" ? 2 : channel === "corporate" ? 1 : betweenKey(`${k}|adults`, 1, 2);
    const children = family ? betweenKey(`${k}|kids`, 1, 3) : unit(`${k}|kids`) < 0.08 ? 1 : 0;
    let extras = 0;
    if (stayed) {
      if (unit(`${k}|spa`) < 0.22) extras += pickKey(`${k}|treat`, TREATMENTS)[1];
      if (unit(`${k}|dine`) < 0.35) {
        const [, lo, hi] = pickKey(`${k}|venue`, DINING);
        extras += Math.round(betweenKey(`${k}|bill`, lo, hi) / 10) * 10;
      }
      if (unit(`${k}|car`) < 0.3) extras += pickKey(`${k}|vehicle`, VEHICLES)[1];
    }
    const upgradeTo = stayed && UPGRADE_TO[s.roomType] && unit(`${k}|upgrade`) < 0.03 + 0.07 * recent ? UPGRADE_TO[s.roomType] : null;
    const supplement = upgradeTo ? Math.round(((ROOM_TYPES[upgradeTo] - ROOM_TYPES[s.roomType]) * 0.5 * s.nights) / 10) * 10 : 0;
    const charged = status === "Cancelled" ? 0 : status === "NoShow" ? 1 : s.nights;
    const roomRevenue = charged * rate + supplement;
    return { channel, plan, rate, adults, children, extras, upgradeTo, supplement, roomRevenue, total: roomRevenue + extras, late: stayed && unit(`${k}|late`) < 0.12 };
  }

  #bookingBase(s, f, roomType) {
    const arrivalDay = hotelDate(s.arrival.getTime());
    return { BookingRef: s.ref, GuestId: s.guestId, RoomType: roomType, RoomNumber: s.roomNumber ?? "", CheckIn: `${arrivalDay}T00:00:00Z`, CheckOut: `${addDays(arrivalDay, s.nights)}T00:00:00Z`, Nights: s.nights, Adults: f.adults, Children: f.children, Channel: CHANNELS[f.channel].label, RatePlan: f.plan, NightlyRateQar: f.rate, TotalQar: f.total, ExtrasQar: f.extras, Tier: s.tier, Nationality: s.country, Source: "history" };
  }

  #bookedAt(s, f) {
    const days = LEAD_DAYS[f.channel] * (0.25 + 1.5 * unit(`${s.key}|lead`));
    const at = midnight(hotelDate(s.arrival.getTime() - days * DAY_MS)) + (8 + 14 * unit(`${s.key}|leadhour`)) * HOUR_MS;
    return new Date(Math.min(at, s.arrival.getTime() - 25 * MIN_MS));
  }

  *#stay(s) {
    const f = this.#facts(s);
    const arrivalDay = hotelDate(s.arrival.getTime());
    const departureDay = addDays(arrivalDay, s.nights);
    const booked = this.#bookingBase(s, f, s.roomType);
    const final = f.upgradeTo ? { ...booked, RoomType: f.upgradeTo } : booked;
    // Check-out between 10:00 and 12:45, later for a late check-out (13:00-16:00).
    const checkout = atLocal(departureDay, f.late ? 13 + 3 * unit(`${s.key}|lateat`) : 10 + 2.75 * unit(`${s.key}|out`));
    const out = checkout.getTime() < this.anchorUtc;
    if (this.want("Bookings")) {
      yield ["Bookings", { ...booked, Timestamp: this.#bookedAt(s, f), Event: "created", Status: "Reserved", TotalQar: f.rate * s.nights, ExtrasQar: 0 }];
      yield ["Bookings", { ...booked, Timestamp: s.arrival, Event: "checked_in", Status: "CheckedIn", TotalQar: f.rate * s.nights, ExtrasQar: 0 }];
      if (f.upgradeTo) yield ["Bookings", { ...final, Timestamp: new Date(s.arrival.getTime() + 35 * MIN_MS), Event: "upgraded", Status: "CheckedIn", TotalQar: f.rate * s.nights + f.supplement, ExtrasQar: 0 }];
      if (out) yield ["Bookings", { ...final, Timestamp: checkout, Event: "checked_out", Status: "CheckedOut" }];
    }
    if (this.want("Housekeeping")) yield* this.#roomCare(s, f.upgradeTo ?? s.roomType, arrivalDay, out ? checkout : null);
    if (out && this.want("GuestFeedback")) {
      const row = this.#feedback(s, f, checkout);
      if (row) yield ["GuestFeedback", row];
    }
  }

  /** Stay-over services, turndowns and the departure clean with its inspection. */
  *#roomCare(s, type, arrivalDay, checkout) {
    const r = random(`hk|${s.key}`);
    const floor = Number(s.roomNumber.slice(0, -2));
    const base = { RoomNumber: s.roomNumber, RoomType: type, Floor: floor, BookingRef: s.ref, MissionId: "", Source: "history" };
    const task = (id, started, minutes, fields) => ["Housekeeping", { ...base, Timestamp: new Date(started.getTime() + minutes * MIN_MS), TaskId: `HK-${s.ref.slice(4)}-${id}`, StartedAt: started, DurationMin: round(minutes, 1), TurnaroundMin: null, Inspection: "", Priority: "Normal", Trigger: "Schedule", Attendant: attendantOf(r, floor), ...fields }];
    for (let n = 1; n < s.nights; n++) {
      const started = atLocal(addDays(arrivalDay, n), span(r, 9.5, 15));
      if (started.getTime() >= this.anchorUtc) break;
      yield task(`S${n}`, started, span(r, ...SERVICE_MIN[type]), { TaskType: "Stay-over service" });
    }
    if (TURNDOWN_TYPES.has(type) || s.tier === "Gold" || s.tier === "Platinum") {
      for (let n = 0; n < s.nights; n++) {
        const started = atLocal(addDays(arrivalDay, n), span(r, 19, 21.5));
        if (started.getTime() >= this.anchorUtc) break;
        yield task(`T${n}`, started, span(r, 8, 15), { TaskType: "Turndown", Priority: s.tier === "Platinum" ? "VIP" : "Normal" });
      }
    }
    if (!checkout) return;
    // The operations agent puts rooms for early arrivals and VIPs first, and calls the inspector the moment they are done.
    const a = adoption((this.anchorUtc - checkout.getTime()) / DAY_MS);
    const ai = r() < 0.08 + 0.72 * (a - 0.32) / 0.68;
    const wait = ai ? span(r, 3, 12) : span(r, 15, 50);
    const minutes = span(r, ...CLEAN_MIN[type]);
    const reclean = r() < 0.055 - 0.03 * a;
    const inspection = (ai ? span(r, 3, 9) : span(r, 8, 25)) + (reclean ? span(r, 12, 25) : 0);
    const started = new Date(checkout.getTime() + wait * MIN_MS);
    const turnaround = wait + minutes + inspection;
    if (checkout.getTime() + turnaround * MIN_MS >= this.anchorUtc) return;
    const vip = s.tier === "Platinum" || type === "Royal Suite";
    yield ["Housekeeping", { ...base, Timestamp: new Date(checkout.getTime() + turnaround * MIN_MS), TaskId: `HK-${s.ref.slice(4)}-D`, TaskType: "Departure clean", Attendant: attendantOf(r, floor), Priority: vip ? "VIP" : ai ? "Early arrival" : "Normal", Trigger: ai ? "AI priority" : "Schedule", StartedAt: started, DurationMin: round(minutes, 1), TurnaroundMin: round(turnaround, 1), Inspection: reclean ? "Re-clean" : "Passed" }];
  }

  /** The post-stay survey: more guests answer once the AI asks on WhatsApp and by phone, and satisfaction rises. */
  #feedback(s, f, checkout) {
    const r = random(`fb|${s.key}`);
    const recent = recentOf((this.anchorUtc - checkout.getTime()) / DAY_MS);
    if (r() > 0.2 + 0.22 * recent) return null;
    const at = new Date(checkout.getTime() + span(r, 2, 40) * HOUR_MS);
    if (at.getTime() >= this.anchorUtc) return null;
    const type = f.upgradeTo ?? s.roomType;
    const lift = 0.12 * recent + (TYPE_LIFT[type] ?? 0) + (TIER_LIFT[s.tier] ?? 0) + (f.upgradeTo ? 0.06 : 0);
    const csat = Number(weighted(r, { 5: 0.45 + lift, 4: 0.31, 3: Math.max(0.03, 0.12 - lift / 3), 2: Math.max(0.02, 0.07 - lift / 3), 1: Math.max(0.01, 0.05 - lift / 3) }));
    const nps = Number(weighted(r, NPS_BY_CSAT[csat]));
    const group = nps >= 9 ? "Promoter" : nps >= 7 ? "Passive" : "Detractor";
    const pool = csat >= 4 ? POSITIVE_THEMES : NEGATIVE_THEMES;
    const themes = [...new Set(Array.from({ length: int(r, 1, 3) }, () => pick(r, pool)))];
    if (csat === 3 && r() < 0.5) themes.push(pick(r, POSITIVE_THEMES));
    return {
      Timestamp: at,
      FeedbackId: `HFB-${s.ref.slice(4)}`,
      BookingRef: s.ref,
      GuestId: s.guestId,
      SurveyChannel: weighted(r, { "Email survey": 70 - 45 * recent, WhatsApp: 8 + 27 * recent, "AI phone call": 4 + 16 * recent, "Al Thuraya app": 12, "Lobby avatar": 6 + 2 * recent }),
      BookingChannel: CHANNELS[f.channel].label,
      Nationality: s.country,
      RoomType: type,
      Tier: s.tier,
      Nights: s.nights,
      Csat: csat,
      Nps: nps,
      NpsGroup: group,
      Sentiment: csat >= 4 ? "positive" : csat === 3 ? "neutral" : "negative",
      Themes: [...new Set(themes)],
      Recovered: group === "Detractor" ? r() < 0.25 + 0.55 * recent : false,
      MissionId: "",
      Source: "history",
    };
  }

  /** Guest requests the operations agent sent to housekeeping (pillows, cots, towels…). */
  *#requests(c) {
    for (const m of c.missions) {
      if (m.Type !== "guest_request" || m.Status !== "completed" || !HOUSEKEEPING_REQUESTS.test(m.Title)) continue;
      const r = random(`hkr|${m.MissionId}`);
      const room = /room (\d{4})/.exec(m.Title)?.[1] ?? "";
      const floor = Number(room.slice(0, -2)) || 0;
      const type = Object.keys(FLOORS_BY_TYPE).find((t) => floor >= FLOORS_BY_TYPE[t][0] && floor <= FLOORS_BY_TYPE[t][1]) ?? "";
      const minutes = span(r, 6, 16);
      const done = new Date(m.Timestamp);
      yield ["Housekeeping", { Timestamp: done, TaskId: `HK-${m.MissionId}`, TaskType: "Guest request", RoomNumber: room, RoomType: type, Floor: floor, Attendant: floor ? attendantOf(r, floor) : pick(r, ATTENDANTS), Priority: "Rush", Trigger: "Guest request", StartedAt: new Date(done.getTime() - minutes * MIN_MS), DurationMin: round(minutes, 1), TurnaroundMin: null, Inspection: "", BookingRef: "", MissionId: m.MissionId, Source: "history" }];
    }
  }

  // ---- folio postings: the night audit (adding up to the day's room revenue), outlets, AI fees, payments ----

  #posting(fields) {
    return { Kind: "charge", Method: "", Agent: "", MissionId: "", BookingRef: "", GuestId: "", RoomType: "", Channel: "", Source: "history", ...fields };
  }

  *#folio(c) {
    const r = random(`folio|${c.dateKey}`);
    const recent = recentOf(c.xNoon);
    const id = (tag) => `HF-${c.dateKey.replace(/-/g, "")}-${tag}`;
    const charges = [];
    const add = (fields) => {
      const row = this.#posting(fields);
      charges.push(row);
      return ["FolioPostings", row];
    };
    // Rooms the front office agent resold from the waitlist: the first night at the day's average rate (posted that day).
    const resold = c.missions.filter((m) => m.Type === "waitlist_offer" && m.Status === "completed");
    const adr = Math.round(c.adr);
    const audit = atLocal(c.dateKey, 23.5);
    for (const m of resold) yield add({ Timestamp: new Date(Math.min(new Date(m.Timestamp).getTime(), audit.getTime() - 5 * MIN_MS)), PostingId: id(`W${m.MissionId.slice(-5)}`), Category: "Room", Outlet: "Rooms", Postings: 1, AmountQar: adr, PostedBy: "AI agent", Agent: "frontoffice", MissionId: m.MissionId, RoomType: pick(r, ["Deluxe City View King", "Deluxe Sea View King"]), Channel: CHANNELS.ai.label });
    const nights = Math.max(0, c.roomsSold - resold.length);
    const revenue = Math.max(0, c.roomRevenue - resold.length * adr);
    const byType = allocate(nights, Object.fromEntries(Object.keys(INVENTORY).map((t) => [t, INVENTORY[t].rooms * TYPE_OCCUPANCY[t] * span(r, 0.92, 1.08)])));
    const mix = channelMix(c.xNoon);
    const cells = [];
    for (const [type, n] of Object.entries(byType)) for (const [channel, k] of Object.entries(allocate(n, mix))) if (k) cells.push({ type, channel, nights: k, weight: k * ROOM_TYPES[type] * CHANNEL_RATE[channel] });
    const amounts = allocate(revenue, Object.fromEntries(cells.map((x, i) => [i, x.weight])));
    for (const [i, x] of cells.entries()) yield add({ Timestamp: audit, PostingId: id(`R${i}`), Category: "Room", Outlet: "Rooms", Postings: x.nights, AmountQar: amounts[i] ?? 0, PostedBy: "Night audit", RoomType: x.type, Channel: CHANNELS[x.channel].label });
    // Late check-out fees the finance agent posted (guests without a loyalty benefit, the policy's lowest fee).
    for (const m of c.missions) {
      if (m.Type === "late_checkout" && m.Status === "completed" && m.GuestTier === "Member") yield add({ Timestamp: new Date(m.Timestamp), PostingId: id(`L${m.MissionId.slice(-5)}`), Category: "Late check-out", Outlet: "Front office", Postings: 1, AmountQar: ASSUMPTIONS.lateCheckoutFee, PostedBy: "AI agent", Agent: "finance", MissionId: m.MissionId });
    }
    // Outlets: the day's checks, split between the outlets' own tills and the bookings the AI agents made.
    const weekend = [4, 5].includes(new Date(`${c.dateKey}T12:00:00Z`).getUTCDay()) ? 1.18 : 1;
    for (const [category, outlet, perRoom, check, [aiFrom, aiTo], agent] of OUTLETS) {
      const count = Math.round(c.roomsSold * perRoom * span(r, 0.85, 1.15) * (category === "Food & beverage" ? weekend : 1));
      const amount = Math.round(count * span(r, ...check));
      const aiShare = aiFrom + (aiTo - aiFrom) * recent ** 0.8;
      const aiCount = Math.round(count * aiShare);
      const aiAmount = count ? Math.round((amount * aiCount) / count) : 0;
      const hour = category === "Spa" ? 18 : outlet === "Al Bahr" ? 10.5 : 22.5;
      if (count - aiCount > 0) yield add({ Timestamp: atLocal(c.dateKey, hour), PostingId: id(`${outlet.replace(/\W/g, "").slice(0, 6)}P`), Category: category, Outlet: outlet, Postings: count - aiCount, AmountQar: amount - aiAmount, PostedBy: "Outlet POS" });
      if (aiCount > 0) yield add({ Timestamp: atLocal(c.dateKey, hour + 0.25), PostingId: id(`${outlet.replace(/\W/g, "").slice(0, 6)}A`), Category: category, Outlet: outlet, Postings: aiCount, AmountQar: aiAmount, PostedBy: "AI agent", Agent: agent });
    }
    // Airport transfers charged to guests (the partner's price; the transport agent books more of them every week).
    const rides = Math.round(c.arrivals * span(r, 0.22, 0.32));
    const rideAmount = Math.round(rides * span(r, 230, 265));
    const aiRides = Math.round(rides * (0.25 + 0.45 * recent ** 0.8));
    const aiRideAmount = rides ? Math.round((rideAmount * aiRides) / rides) : 0;
    if (rides - aiRides > 0) yield add({ Timestamp: atLocal(c.dateKey, 21), PostingId: id("TRP"), Category: "Transfer", Outlet: TRANSPORT_PARTNER, Postings: rides - aiRides, AmountQar: rideAmount - aiRideAmount, PostedBy: "Front desk" });
    if (aiRides > 0) yield add({ Timestamp: atLocal(c.dateKey, 21.25), PostingId: id("TRA"), Category: "Transfer", Outlet: TRANSPORT_PARTNER, Postings: aiRides, AmountQar: aiRideAmount, PostedBy: "AI agent", Agent: "transport" });
    // Meetings and banqueting: busier on working days.
    const dow = new Date(`${c.dateKey}T12:00:00Z`).getUTCDay();
    const events = dow === 5 ? int(r, 0, 1) : int(r, 0, 3);
    if (events) yield add({ Timestamp: atLocal(c.dateKey, 22), PostingId: id("EVT"), Category: "Events", Outlet: "Ballroom & meetings", Postings: events, AmountQar: Math.round(events * span(r, 18_000, 62_000)), PostedBy: "Sales & events" });
    // Payments: what the day's departures and city-ledger accounts settled.
    const total = sum(charges.map((x) => x.AmountQar));
    const paid = allocate(Math.round(total * span(r, 0.93, 1.04)), PAYMENT_METHODS);
    const counts = allocate(Math.max(1, c.departures), PAYMENT_METHODS);
    for (const [method, amount] of Object.entries(paid)) {
      if (amount) yield ["FolioPostings", this.#posting({ Timestamp: atLocal(c.dateKey, 23.75), PostingId: id(`P${method.replace(/\W/g, "").slice(0, 4)}`), Kind: "payment", Category: "Payment", Outlet: method === "City ledger" ? "Accounts receivable" : "Front office", Method: method, Postings: Math.max(1, counts[method] ?? 1), AmountQar: amount, PostedBy: method === "Online prepaid" ? "Channel manager" : "Front desk" })];
    }
  }

  // ---- purchase orders and invoices ----

  #nextPo(date) {
    this.#poNumber += 1;
    return `PO-${date.slice(0, 4)}-${this.#poNumber}`;
  }

  *#procurement(c) {
    const r = random(`proc|${c.dateKey}`);
    const recent = recentOf(c.xNoon);
    const threshold = config.finance.approvalThreshold;
    // Supplier invoices: matched against the order by the finance agent with Document Intelligence (live 40 days ago),
    // else by accounts payable a day or more later.
    const aiMatching = c.xNoon < 40 ? 0.35 + 0.55 * (1 - c.xNoon / 40) : 0;
    const order = function* (fields, { days = [1, 6] } = {}) {
      const po = { Kind: "purchase_order", InvoiceNumber: "", MatchResult: "", Source: "history", MissionId: "", Agent: "", ...fields };
      yield ["Procurement", po];
      if (po.Status !== "approved") return;
      const received = new Date(po.Timestamp.getTime() + span(r, ...days) * DAY_MS);
      const ai = r() < aiMatching;
      const match = weighted(r, { "Full match": 92 + 5 * recent, "Price variance": 4, "Quantity variance": 2, "Duplicate invoice": 1 });
      const hours = ai ? span(r, 0.02, 0.4) : span(r, 18, 96);
      const at = new Date(received.getTime() + hours * HOUR_MS);
      if (at.getTime() >= this.anchorUtc) return;
      const amount = match === "Price variance" ? round(po.AmountQar * span(r, 1.04, 1.12), 0) : po.AmountQar;
      yield ["Procurement", { ...po, Timestamp: at, DocumentId: `INV-${po.DocumentId.slice(3)}`, Kind: "invoice", InvoiceNumber: `INV-${int(r, 10_000, 99_999)}`, AmountQar: amount, Status: match === "Full match" ? "approved_for_payment" : "on_hold", Approval: match === "Full match" ? "Matched to the order" : "Held for the Finance Manager", HandledBy: ai ? "AI agent" : "Accounts payable", Agent: ai ? "finance" : "", MatchResult: match, CycleHours: round(hours, 2) }];
    }.bind(this);
    for (const m of c.missions) {
      const started = new Date(m.StartedAt);
      if (m.Type === "airport_transfer" && m.Status !== "cancelled") {
        const amount = pick(r, VEHICLES.map(([, price]) => price));
        const above = amount > threshold;
        const rejected = m.Status === "rejected";
        const number = this.#nextPo(c.dateKey);
        yield* order({ Timestamp: new Date(started.getTime() + span(r, 3, 9) * MIN_MS), DocumentId: number, PoNumber: number, Supplier: TRANSPORT_PARTNER, Category: "Guest transport", AmountQar: amount, Status: rejected ? "rejected" : "approved", Approval: rejected ? "Rejected by the Finance Manager" : above ? "Finance Manager (by phone)" : `Auto-approved (below QAR ${threshold})`, HandledBy: "AI agent", Agent: "finance", MissionId: m.MissionId, CycleHours: round(above || rejected ? span(r, 0.08, 0.7) : span(r, 0.01, 0.03), 2) }, { days: [1, 5] });
      } else if (m.Type === "maintenance" && m.Status === "completed" && (m.Agents ?? []).includes("finance")) {
        const number = this.#nextPo(c.dateKey);
        const amount = Math.round(span(r, 120, 900) / 10) * 10;
        yield* order({ Timestamp: new Date(started.getTime() + span(r, 10, 40) * MIN_MS), DocumentId: number, PoNumber: number, Supplier: pick(r, PARTS_SUPPLIERS), Category: "Engineering & parts", AmountQar: amount, Status: "approved", Approval: amount > threshold ? "Finance Manager (by phone)" : `Auto-approved (below QAR ${threshold})`, HandledBy: "AI agent", Agent: "finance", MissionId: m.MissionId, CycleHours: round(amount > threshold ? span(r, 0.1, 0.9) : span(r, 0.01, 0.03), 2) }, { days: [2, 9] });
      }
    }
    // Parts and fuel for the work the AI's sensor warnings started.
    for (const f of c.facility) {
      const d = f.detection;
      const fix = d.effect === "refuel" ? DIESEL_ORDER_QAR : (WARNINGS[d.id]?.fix ?? 0);
      if (!fix) continue;
      const number = this.#nextPo(c.dateKey);
      yield* order({ Timestamp: new Date(f.startedAt.getTime() + span(r, 15, 50) * MIN_MS), DocumentId: number, PoNumber: number, Supplier: ASSET_SUPPLIER[d.assetId] ?? pick(r, PARTS_SUPPLIERS), Category: d.effect === "refuel" ? "Fuel" : "Engineering & parts", AmountQar: fix, Status: "approved", Approval: fix > 5_000 ? "Finance Manager (by phone)" : "Pre-approved maintenance contract", HandledBy: "AI agent", Agent: "finance", MissionId: f.missionId, CycleHours: round(fix > 5_000 ? span(r, 0.2, 1.5) : span(r, 0.01, 0.05), 2) }, { days: [2, 10] });
    }
    // Stock and services the procurement team orders.
    for (const [category, suppliers, perDay, range] of STOCK_ORDERS) {
      const n = Math.round(perDay * c.occ * 1.2 * span(r, 0.5, 1.5));
      for (let i = 0; i < n; i++) {
        const number = this.#nextPo(c.dateKey);
        const amount = Math.round(span(r, ...range) / 10) * 10;
        yield* order({ Timestamp: atLocal(c.dateKey, span(r, 8, 17)), DocumentId: number, PoNumber: number, Supplier: pick(r, suppliers), Category: category, AmountQar: amount, Status: "approved", Approval: amount > 20_000 ? "General Manager" : amount > 5_000 ? "Finance Manager" : "Procurement manager", HandledBy: "Procurement team", CycleHours: round(span(r, 2, amount > 5_000 ? 30 : 8), 1) }, { days: [3, 14] });
      }
    }
  }

  // ---- shifts: absences and how they were covered, hours and the hours the AI returned ----

  *#workforce(c) {
    const r = random(`work|${c.dateKey}`);
    const dow = new Date(`${c.dateKey}T12:00:00Z`).getUTCDay();
    const absence = 0.042 + ([4, 5].includes(dow) ? 0.012 : 0);
    // The staff time the agents returned that day, by the value rules, and where it would have been spent.
    const minutes = {};
    const give = (split, m) => {
      for (const [dept, share] of Object.entries(split)) minutes[dept] = (minutes[dept] ?? 0) + m * share;
    };
    give(TALK_DEPARTMENT, c.talks.guest * RATES.minutesPerConversation);
    give({ "Front Office": 1 }, c.selfCheckIns * RATES.minutesPerSelfCheckIn);
    for (const m of c.missions) if (m.Status === "completed") give(MISSION_DEPARTMENT[m.Type] ?? { "Guest Relations & Concierge": 1 }, STAFF_MINUTES[m.Type] ?? valueModel().otherMissionMinutes);
    // Shifts the HR agent covered with a standby colleague (its own missions).
    const covers = new Map();
    for (const m of c.missions) {
      if (m.Type !== "staff_cover" || m.Status !== "completed") continue;
      const [dept, shift] = COVER_SHIFT[m.Title.split(" · ")[0]] ?? ["Housekeeping", "Evening"];
      const list = covers.get(`${dept}|${shift}`) ?? [];
      list.push(m.MissionId);
      covers.set(`${dept}|${shift}`, list);
    }
    for (const [dept, plan] of DEPARTMENTS) {
      const planned = plan(c.occ);
      const total = planned.reduce((s, n) => s + n * 8, 0) || 1;
      for (const [i, [shift, hour]] of SHIFTS.entries()) {
        const n = planned[i];
        if (!n) continue;
        let absent = 0;
        for (let k = 0; k < n; k++) if (r() < absence) absent += 1;
        // Every shift the HR agent covered had an absence: the standby colleague it found filled it.
        const ai = covers.get(`${dept}|${shift}`) ?? [];
        absent = Math.min(n, Math.max(absent, ai.length));
        const standby = Math.min(absent, ai.length + (absent > ai.length && r() < 0.18 ? 1 : 0));
        const rest = Math.max(0, absent - standby);
        const overtime = Math.round(rest * span(r, 0.35, 0.6));
        const agency = Math.min(rest - overtime, Math.round((rest - overtime) * (0.75 - 0.45 * c.a) + (r() < 0.2 ? 1 : 0)));
        const uncovered = Math.max(0, rest - overtime - agency);
        const extraOvertime = r() < 0.3 ? round(span(r, 0.5, 3), 1) : 0;
        yield ["Workforce", { Timestamp: atLocal(c.dateKey, hour), Department: dept, Shift: shift, Planned: n, Present: n - absent + standby + agency, Absent: absent, CoveredStandby: standby, CoveredOvertime: overtime, CoveredAgency: agency, Uncovered: uncovered, HoursWorked: round((n - absent + standby + agency + overtime) * 8 + extraOvertime, 1), OvertimeHours: round(overtime * 8 + extraOvertime, 1), AiHoursReturned: round(((minutes[dept] ?? 0) / 60) * ((n * 8) / total), 2), MissionId: ai[0] ?? "", Source: "history" }];
      }
    }
  }

  // ---- the AI models at work, hour by hour ----

  *#aiUsage(c) {
    const r = random(`ai|${c.dateKey}`);
    const tasks = c.talks.total + c.missions.length;
    const kiosk = c.checkIns.filter((x) => x.Method.startsWith("Passport")).length;
    const invoicesByAi = Math.round(c.missions.length * 0.12 * (c.xNoon < 40 ? 1 - c.xNoon / 40 : 0));
    // [requests, tokens in, tokens out, audio minutes, cost, p50, p95, error rate]
    const totals = [
      [tasks * 9, tasks * ASSUMPTIONS.tokensPerTask.input, tasks * ASSUMPTIONS.tokensPerTask.output, 0, tasks * MODEL_COST_PER_TASK, [620, 980], [1_900, 3_600], 0.004],
      [c.talks.voice, c.talks.voice * 5_200, c.talks.voice * 3_100, c.talks.callMinutes, c.talks.callMinutes * RATES.aiCostPerCallMinute, [380, 520], [900, 1_400], 0.006],
      [Math.round(c.talks.total * 2.6), Math.round(c.talks.total * 2.6 * 180), 0, 0, 0, [45, 80], [140, 260], 0.002],
      [Math.round(c.talks.total * 2.6), 0, 0, 0, 0, [70, 120], [210, 380], 0.002],
      [kiosk + invoicesByAi, 0, 0, 0, 0, [2_400, 3_400], [5_200, 7_800], 0.01],
      [c.talks.concierge, 0, 0, round(c.talks.conciergeMinutes, 1), 0, [160, 240], [420, 700], 0.005],
    ];
    const hours = Object.fromEntries(Array.from({ length: 24 }, (_, h) => [h, HOUR_WEIGHTS[h]]));
    for (const [i, [service, model]] of AI_SERVICES.entries()) {
      const [requests, tokensIn, tokensOut, audio, cost, p50, p95, errorRate] = totals[i];
      if (!requests) continue;
      const byHour = allocate(requests, hours);
      for (const [hour, n] of Object.entries(byHour)) {
        if (!n) continue;
        const share = n / requests;
        const busy = HOUR_WEIGHTS[hour] / 2.3;
        const errors = Math.round(n * errorRate * span(r, 0.4, 1.6));
        yield ["AiUsage", { Timestamp: atLocal(c.dateKey, Number(hour)), Service: service, Model: model, Requests: n, TokensIn: Math.round(tokensIn * share), TokensOut: Math.round(tokensOut * share), AudioMinutes: round(audio * share, 2), Errors: errors, Throttled: i === 0 && busy > 0.9 && r() < 0.25 ? int(r, 1, 3) : 0, LatencyP50Ms: Math.round(span(r, ...p50) * (0.9 + 0.2 * busy)), LatencyP95Ms: Math.round(span(r, ...p95) * (0.9 + 0.25 * busy)), CostQar: round(cost * share, 4), Source: "history" }];
      }
    }
  }

  // ---- calls to the systems the agents keep in sync ----

  *#integration(c) {
    const r = random(`int|${c.dateKey}`);
    const calls = [];
    const add = (service, ops, n, [lo, hi]) => {
      for (let i = 0; i < n; i++) calls.push([service, pick(r, ops), lo, hi]);
    };
    add("d365-service", D365_OPS, Math.round(c.missions.length * span(r, 8, 11)), [110, 420]);
    add("d365-service", D365_TALK_OPS, Math.round(c.talks.guest * span(r, 1.4, 1.9)), [90, 360]);
    add("d365-cc", ["POST /v9.2/incidents", "POST /v9.2/AddToQueue"], Math.round(c.talks.handoffs * 2), [120, 450]);
    add("d365-sales", ["POST /v9.2/opportunities", "POST /v9.2/WinOpportunity"], Math.round(c.talks.guest * 0.09 * 2), [130, 480]);
    add("acs-email", ["POST /emails:send"], c.messages.email, [240, 900]);
    add("acs-whatsapp", ["POST /messages/notifications:send"], Math.round(c.messages.whatsapp * 0.6), [180, 600]);
    add("acs-sms", ["POST /sms"], Math.round(c.messages.sms * 0.6), [150, 520]);
    add("acs-calls", ["dial", "answer", "add participant"], c.talks.voice, [300, 1_100]);
    add("sql", ["read", "write"], int(r, 18, 40), [12, 90]);
    add("fabric-query", ["POST /v1/rest/query"], int(r, 30, 70), [90, 900]);
    for (const [service, op, lo, hi] of calls) {
      const failed = r() < (service === "acs-whatsapp" ? 0.012 : 0.005);
      const status = failed ? Number(weighted(r, ERROR_STATUS)) : service.startsWith("d365") && op.startsWith("POST") ? 204 : 200;
      const at = new Date(midnight(c.dateKey) + (Number(weighted(r, HOUR_WEIGHTS)) * 60 + span(r, 0, 59.99)) * MIN_MS);
      yield ["IntegrationEvents", { Timestamp: at, Service: service, Operation: op, Ok: !failed, Status: status, DurationMs: Math.round(span(r, lo, hi) * (failed ? 3 : 1) * (r() < 0.05 ? 2.5 : 1)), Error: failed ? ERROR_TEXT[status] : "", Source: "history" }];
    }
  }

  // ---- the agents' autonomous decisions: sensor warnings, the AI watch and business signals ----

  *#decisions(c) {
    const r = random(`dec|${c.dateKey}`);
    let n = 0;
    const row = (fields) => ["Decisions", { DecisionId: `HD-${c.dateKey.replace(/-/g, "")}-${pad2(n++)}`, AssetId: "", GuestId: "", MissionId: "", Confidence: 1, ValueQar: 0, CostQar: 0, Source: "history", ...fields }];
    for (const f of c.facility) {
      const d = f.detection;
      const cost = d.effect === "refuel" ? DIESEL_ORDER_QAR : (WARNINGS[d.id]?.fix ?? 0);
      const approval = cost > 5_000;
      yield row({ Timestamp: f.startedAt, SignalId: `det-${d.id}`, SignalKind: "detection", Category: d.category, AssetId: d.assetId, Title: d.title, Mode: approval ? "approval" : "auto", Policy: "done", Agent: d.agent, MissionId: f.missionId, Confidence: d.confidence, ValueQar: d.valueQar, CostQar: cost, Reason: approval ? `QAR ${cost.toLocaleString("en-US")} is above the QAR 5,000 the agents may spend on their own: the Finance Manager approved it` : `confidence ${Math.round(d.confidence * 100)}% ≥ 80% and ${cost ? `QAR ${cost.toLocaleString("en-US")} within the QAR 5,000 limit` : "no spend"}` });
    }
    for (const m of c.missions) {
      if (m.Trigger !== "watch") continue;
      yield row({ Timestamp: new Date(m.StartedAt), SignalId: `watch-${m.MissionId}`, SignalKind: "watch", Category: m.Label, Title: m.Title, Mode: "auto", Policy: m.Status === "completed" ? "done" : m.Status, Agent: m.Lead, MissionId: m.MissionId, Reason: "The AI watch starts this mission on its own when the hotel clock says it is due" });
    }
    // Platinum arrivals: the front office agent asks housekeeping to prepare the welcome.
    for (const x of c.checkIns) {
      if (x.Tier !== "Platinum" || r() > c.a) continue;
      yield row({ Timestamp: new Date(new Date(x.Timestamp).getTime() - span(r, 2, 6) * HOUR_MS), SignalId: `vip-${x.CheckInId}`, SignalKind: "business", Category: "Guest experience", Title: "Platinum arrival today: prepare the welcome", Mode: "auto", Policy: "done", Agent: "frontoffice", Reason: "the agents handle this kind of signal on their own" });
    }
    // Unhappy guests: the concierge asks the front office manager for a personal follow-up.
    for (let i = 0; i < c.talks.negative; i++) {
      if (r() > 0.35 * c.a) continue;
      yield row({ Timestamp: atLocal(c.dateKey, span(r, 9, 22)), SignalId: `rec-${c.dateKey}-${i}`, SignalKind: "business", Category: "Service recovery", Title: "A guest needs a personal follow-up", Mode: "auto", Policy: "done", Agent: "concierge", Confidence: round(span(r, 0.82, 0.97), 2), Reason: "negative sentiment in the conversation: the front office manager follows up today" });
    }
    // Low-value warnings: only noted for the team.
    for (let i = 0, k = int(r, 0, 3); i < k; i++) {
      yield row({ Timestamp: atLocal(c.dateKey, span(r, 6, 23)), SignalId: `iot-${c.dateKey}-${i}`, SignalKind: "predictive", Category: pick(r, ["Comfort", "Energy", "Guest experience"]), Title: pick(r, ["A room's fan coil drifting off its set-point", "Minibar fridge warming slowly", "Corridor lighting on longer than scheduled", "One EV charging session failed"]), Mode: "notify", Policy: "logged", Agent: "operations", Confidence: round(span(r, 0.62, 0.9), 2), ValueQar: int(r, 40, 280), CostQar: int(r, 0, 120), Reason: "worth less than QAR 300: noted for the team, no job raised" });
    }
  }
}

// How busy each hour of the hotel's day is (requests and calls), as server/fabric-history.js spreads the agents' work.
const HOUR_WEIGHTS = { 0: 0.4, 1: 0.2, 2: 0.15, 3: 0.1, 4: 0.1, 5: 0.2, 6: 0.6, 7: 1.4, 8: 2, 9: 2.2, 10: 2.3, 11: 2.2, 12: 2, 13: 2, 14: 2.2, 15: 2.2, 16: 2.1, 17: 2.1, 18: 2.2, 19: 2.3, 20: 2.1, 21: 1.7, 22: 1.2, 23: 0.8 };
