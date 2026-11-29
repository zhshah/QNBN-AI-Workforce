// Loads the hotel's history into Dynamics 365 so the integration has real-looking data behind it, from the same 90 days
// as the Microsoft Fabric history (the same mission IDs and arrivals), moved so they end yesterday:
//   Sales            corporate accounts and partners, past guests, the AI's conversations on guest timelines, the paid
//                    extras the AI sold (won opportunities) and the corporate sales pipeline
//   Customer Service past guests, every arrival as a row in the GuestBooking table (plus cancellations and no-shows),
//                    every guest and building mission as a case (resolved by the AI agents), the AI's conversations,
//                    hand-offs to Guest Relations (the latest still open in the queue), the knowledge base
//   Contact Center   past guests, hand-offs from the AI concierge to Guest Relations, the knowledge base
// Records are dated when they happened. Safe to run again: records already there are skipped.
//
//   node --env-file=.env scripts/d365-history.js [--anchor 2026-10-07] [--only accounts,guests,...] [--limit N] [--dry]
//   node --env-file=.env scripts/d365-history.js --purge-bookings      (deletes the GuestBooking history rows)
//
// Parts: accounts, guests, notes, conversations, upsells, pipeline, cases, handoffs, knowledge, bookings. Uses your Azure
// CLI sign-in (System Administrator in each environment). --anchor is the day the Fabric history was generated for.
import { createHash } from "node:crypto";
import { config } from "../server/config.js";
import { Dataverse, odataString } from "../server/dataverse.js";
import { historyRows } from "../server/fabric-history.js";
import { BOOKINGS, CHANNELS, CHECK_IN, LANGUAGES, ROOMS, SENTIMENT, SOURCE, STATUS, TIERS as TIER_CHOICES } from "../server/guestbooking.js";
import { buildSeedGuests, HOTEL_KNOWLEDGE, ROOM_TYPES } from "../server/seed-data.js";
import { VENUES } from "../server/booking.js";
import { AGENTS } from "../server/personas.js";

const argv = process.argv.slice(2);
const arg = (name, fallback) => (argv.includes(`--${name}`) ? (argv[argv.indexOf(`--${name}`) + 1] ?? true) : fallback);
const DRY = argv.includes("--dry");
const PURGE_BOOKINGS = argv.includes("--purge-bookings");
const LIMIT = Number(arg("limit", Infinity));
const ONLY = arg("only") ? new Set(String(arg("only")).split(",")) : null;
const wants = (part) => !ONLY || ONLY.has(part);
const ANCHOR = arg("anchor", "2026-10-07");
const APP_CLIENT_ID = arg("app", process.env.AZURE_CLIENT_ID);
const CONCURRENCY = 6;
const DAY_MS = 86_400_000;

const today = new Intl.DateTimeFormat("en-CA", { timeZone: config.hotel.timeZone }).format(new Date());
const SHIFT_MS = Math.round((Date.parse(today) - Date.parse(ANCHOR)) / DAY_MS) * DAY_MS;
const shifted = (date) => new Date(new Date(date).getTime() + SHIFT_MS);
const iso = (date) => shifted(date).toISOString();
const day = (date) => iso(date).slice(0, 10);

// ---- deterministic choices: the same key always gives the same answer ----
const unit = (key) => createHash("sha256").update(key).digest().readUInt32BE(0) / 2 ** 32;
const pick = (key, list) => list[Math.floor(unit(key) * list.length)];
const between = (key, lo, hi) => lo + Math.floor(unit(key) * (hi - lo + 1));
function weighted(key, table) {
  const entries = Object.entries(table);
  let x = unit(key) * entries.reduce((sum, [, w]) => sum + w, 0);
  for (const [value, w] of entries) if ((x -= w) < 0) return value;
  return entries.at(-1)[0];
}
const clip = (text, max) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);
const ascii = (text) => text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^A-Za-z-]/g, "").toLowerCase();

// ---- the people and companies in the hotel's history (all fictional) ----
const COUNTRY = { QAT: "Qatar", SAU: "Saudi Arabia", ARE: "United Arab Emirates", KWT: "Kuwait", OMN: "Oman", BHR: "Bahrain", GBR: "United Kingdom", USA: "United States", IND: "India", PAK: "Pakistan", DEU: "Germany", FRA: "France", ITA: "Italy", ESP: "Spain", CHN: "China", JPN: "Japan", KOR: "South Korea", AUS: "Australia", EGY: "Egypt", JOR: "Jordan", LBN: "Lebanon", TUR: "Türkiye", PHL: "Philippines", CAN: "Canada", NLD: "Netherlands", BRA: "Brazil", ZAF: "South Africa" };
const NATIONALITIES = { QAT: 12, SAU: 8, ARE: 5, KWT: 3, OMN: 2, BHR: 2, GBR: 9, USA: 7, IND: 10, PAK: 4, DEU: 5, FRA: 4, ITA: 3, ESP: 2, CHN: 5, JPN: 3, KOR: 2, AUS: 3, EGY: 4, JOR: 2, LBN: 2, TUR: 3, PHL: 2, CAN: 2, NLD: 1, BRA: 1, ZAF: 1 };
const GULF = { m: ["Abdullah", "Khalid", "Faisal", "Nasser", "Hamad", "Mohammed", "Ahmed", "Sultan", "Yousef", "Fahad", "Rashid", "Jassim"], f: ["Noora", "Maryam", "Latifa", "Hessa", "Shaikha", "Dana", "Reem", "Alanoud", "Moza", "Lulwa"], last: ["Al-Kaabi", "Al-Mohannadi", "Al-Sulaiti", "Al-Hajri", "Al-Naimi", "Al-Ansari", "Al-Emadi", "Al-Jaber", "Al-Otaibi", "Al-Qahtani", "Al-Ghamdi", "Al-Shamsi", "Al-Mazrouei", "Al-Mutairi", "Al-Balushi", "Al-Hashimi"] };
const ANGLO = { m: ["James", "Oliver", "William", "Henry", "Thomas", "Daniel", "Michael", "Robert", "Edward", "George"], f: ["Emily", "Sophie", "Charlotte", "Olivia", "Emma", "Grace", "Hannah", "Lucy", "Amelia", "Isabel"], last: ["Smith", "Johnson", "Brown", "Taylor", "Wilson", "Evans", "Clarke", "Walker", "Hughes", "Turner", "Bennett", "Morgan", "Cooper", "Reed", "Foster", "Hayes"] };
const NAMES = {
  QAT: GULF, SAU: GULF, ARE: GULF, KWT: GULF, OMN: GULF, BHR: GULF, GBR: ANGLO, USA: ANGLO, AUS: ANGLO, CAN: ANGLO, ZAF: ANGLO,
  IND: { m: ["Arjun", "Rohan", "Vikram", "Rahul", "Aditya", "Karan"], f: ["Ananya", "Priyanka", "Kavya", "Meera", "Neha", "Divya"], last: ["Sharma", "Patel", "Iyer", "Nair", "Reddy", "Gupta", "Kapoor", "Desai", "Joshi"] },
  PAK: { m: ["Bilal", "Usman", "Hamza", "Imran", "Faraz"], f: ["Ayesha", "Sana", "Zainab", "Hira", "Mahnoor"], last: ["Khan", "Malik", "Qureshi", "Siddiqui", "Chaudhry", "Raza"] },
  DEU: { m: ["Lukas", "Felix", "Jonas", "Maximilian", "Tobias"], f: ["Anna", "Lena", "Laura", "Julia", "Katrin"], last: ["Müller", "Schmidt", "Fischer", "Wagner", "Becker", "Hoffmann", "Koch"] },
  FRA: { m: ["Louis", "Hugo", "Lucas", "Antoine", "Julien"], f: ["Camille", "Léa", "Manon", "Inès", "Margaux"], last: ["Bernard", "Dubois", "Moreau", "Laurent", "Lefebvre", "Girard", "Fontaine"] },
  ITA: { m: ["Luca", "Matteo", "Alessandro", "Giorgio"], f: ["Giulia", "Francesca", "Sofia", "Chiara"], last: ["Bianchi", "Romano", "Colombo", "Ricci", "Marino", "Greco"] },
  ESP: { m: ["Pablo", "Javier", "Carlos"], f: ["Lucía", "Carmen", "Elena"], last: ["García", "Fernández", "López", "Martínez", "Ruiz"] },
  CHN: { m: ["Wei", "Jun", "Hao", "Ming"], f: ["Mei", "Xin", "Lin", "Yan"], last: ["Wang", "Li", "Zhang", "Liu", "Chen", "Yang"] },
  JPN: { m: ["Haruto", "Ren", "Sota", "Kaito"], f: ["Yui", "Aoi", "Sakura", "Hina"], last: ["Suzuki", "Takahashi", "Watanabe", "Ito", "Yamamoto", "Nakamura"] },
  KOR: { m: ["Min-jun", "Seo-jun", "Ji-ho"], f: ["Seo-yeon", "Ha-eun", "Ji-woo"], last: ["Park", "Lee", "Choi", "Jung", "Kang"] },
  EGY: { m: ["Omar", "Karim", "Tarek", "Youssef"], f: ["Nour", "Layla", "Rana", "Salma"], last: ["Nassar", "Saleh", "Mansour", "Farouk", "Aziz", "Hamdy"] },
  JOR: { m: ["Omar", "Zaid", "Tariq"], f: ["Rania", "Dina", "Lina"], last: ["Haddad", "Khoury", "Nasser", "Odeh"] },
  LBN: { m: ["Karim", "Elie", "Rami"], f: ["Maya", "Nour", "Yasmine"], last: ["Haddad", "Khoury", "Aoun", "Gemayel"] },
  TUR: { m: ["Emre", "Can", "Mehmet"], f: ["Elif", "Zeynep", "Ayşe"], last: ["Yılmaz", "Kaya", "Demir", "Şahin", "Çelik"] },
  PHL: { m: ["Miguel", "Paolo"], f: ["Andrea", "Bea", "Camille"], last: ["Santos", "Reyes", "Cruz", "Bautista"] },
  NLD: { m: ["Daan", "Sem"], f: ["Emma", "Sanne"], last: ["de Jong", "Jansen", "de Vries", "Bakker"] },
  BRA: { m: ["Gabriel", "Lucas"], f: ["Ana", "Beatriz"], last: ["Silva", "Souza", "Oliveira", "Costa"] },
};
const ARABIC = new Set(["QAT", "SAU", "ARE", "KWT", "OMN", "BHR", "EGY", "JOR", "LBN"]);
const TIERS = { Member: 48, Silver: 22, Gold: 20, Platinum: 10 };
const ROOM_FLOORS = { "Deluxe City View King": [6, 12], "Deluxe Sea View King": [6, 12], "Executive Club Room": [14, 17], "Family Suite": [18, 19], "Junior Suite": [18, 19], "Royal Suite": [21, 21] };
const ROOM_WEIGHTS = { "Deluxe City View King": 60, "Deluxe Sea View King": 48, "Executive Club Room": 30, "Family Suite": 16, "Junior Suite": 14, "Royal Suite": 3 };
const PREFERENCES = ["High floor", "Sea view", "Feather-free pillows", "Quiet room away from the lift", "Twin beds", "Extra towels", "Vegetarian meals", "Halal dining confirmed", "Airport limousine on arrival", "Executive Club lounge access", "Late check-out when possible", "Arabic newspaper", "Sparkling water in the room", "Prayer mat and Qibla direction", "Connecting rooms for the family"];

const ACCOUNTS = [
  { number: "AT-PLL", name: "Pearl Luxury Limousines", type: 11, city: "Doha", description: "The hotel's luxury airport transfer partner: contracted rates, purchase orders approved by Finance, booked by the AI transport agent." },
  { number: "AT-C01", name: "Gulf Horizon Energy", type: 3, city: "Doha", description: "Corporate rate agreement: energy conference delegates and visiting engineers.", business: true },
  { number: "AT-C02", name: "West Bay Financial Group", type: 3, city: "Doha", description: "Corporate account: executives and board guests in West Bay.", business: true },
  { number: "AT-C03", name: "Lusail Events & Exhibitions", type: 5, city: "Lusail", description: "MICE partner: conferences and exhibitions at Lusail and QNCC.", business: true },
  { number: "AT-C04", name: "Doha Tech Summit", type: 3, city: "Doha", description: "Annual technology summit: speakers and partner delegations.", business: true },
  { number: "AT-C05", name: "Desert Rose Travel", type: 9, city: "Doha", description: "Travel agency: leisure packages and desert safaris.", business: false },
  { number: "AT-C06", name: "Arabian Gulf Holidays", type: 9, city: "Dubai", description: "Tour operator: winter sun packages from Europe.", business: false },
  { number: "AT-C07", name: "Contoso Pharmaceuticals", type: 3, city: "Doha", description: "Corporate account: regional sales team and medical congresses.", business: true },
  { number: "AT-C08", name: "Fabrikam Engineering", type: 3, city: "Lusail", description: "Corporate account: project teams on long stays.", business: true },
  { number: "AT-C09", name: "Qamar Aviation Services", type: 3, city: "Doha", description: "Crew and visiting-pilot accommodation agreement.", business: true },
  { number: "AT-C10", name: "Al Wakra Medical Group", type: 3, city: "Al Wakrah", description: "Medical congress delegates and visiting specialists.", business: true },
  { number: "AT-C11", name: "Northwind Logistics Middle East", type: 3, city: "Doha", description: "Corporate account: regional logistics managers.", business: true },
  { number: "AT-S01", name: "Sidra Floral Design", type: 11, city: "Doha", description: "Supplier: flowers and celebration set-ups arranged by the AI concierge's colleagues." },
  { number: "AT-S02", name: "Gulf Fresh Seafood Supply", type: 11, city: "Doha", description: "Supplier: seafood for The Pearl Grill." },
  { number: "AT-S03", name: "Cool Air Engineering", type: 11, city: "Doha", description: "Maintenance contractor for the chiller plant: called in by the AI when the vibration sensors warn." },
  { number: "AT-S04", name: "Lift & Escalator Services Qatar", type: 11, city: "Doha", description: "Maintenance contractor for the lifts: called in when the AI predicts a door operator failure." },
];
const BUSINESS_ACCOUNTS = ACCOUNTS.filter((a) => a.business);
const JOBS = ["Regional Director", "Project Manager", "Sales Manager", "Chief Engineer", "Head of Procurement", "Finance Director", "Conference Speaker", "Operations Lead", "Senior Consultant", "Vice President"];

function pastGuests(count) {
  return Array.from({ length: count }, (_, i) => {
    const id = `P${String(i + 1).padStart(4, "0")}`;
    const country = weighted(`${id}|country`, NATIONALITIES);
    const names = NAMES[country];
    const female = unit(`${id}|gender`) < 0.42;
    const first = pick(`${id}|first`, female ? names.f : names.m);
    const last = pick(`${id}|last`, names.last);
    const tier = weighted(`${id}|tier`, TIERS);
    const roomType = weighted(`${id}|room`, ROOM_WEIGHTS);
    const [lo, hi] = ROOM_FLOORS[roomType];
    const nights = between(`${id}|nights`, 1, 6);
    const arrival = new Date(Date.parse(ANCHOR) - between(`${id}|arrival`, nights + 1, 88) * DAY_MS);
    const company = unit(`${id}|business`) < 0.36 ? pick(`${id}|account`, BUSINESS_ACCOUNTS) : null;
    const prefs = [...new Set(Array.from({ length: between(`${id}|prefs`, 1, 3) }, (_, k) => pick(`${id}|pref${k}`, PREFERENCES)))];
    return {
      id,
      tier,
      company,
      country,
      arrival,
      nights,
      roomType,
      prefs,
      record: {
        thur_guestid: id,
        salutation: female ? pick(`${id}|title`, ["Ms.", "Mrs.", "Ms.", "Dr."]) : pick(`${id}|title`, ["Mr.", "Mr.", "Mr.", "Dr."]),
        firstname: first,
        lastname: last,
        emailaddress1: `${ascii(first)}.${ascii(last)}${between(`${id}|mail`, 1, 99)}@example.com`,
        jobtitle: company ? pick(`${id}|job`, JOBS) : null,
        thur_loyaltytier: tier,
        thur_loyaltynumber: `CR-${between(`${id}|loyalty`, 100000, 999999)}`,
        thur_bookingref: `CGD-${between(`${id}|booking`, 10000, 99999)}`,
        thur_roomtype: roomType,
        thur_roomnumber: `${between(`${id}|floor`, lo, hi)}${String(between(`${id}|door`, 1, 18)).padStart(2, "0")}`,
        thur_arrival: day(arrival),
        thur_departure: day(new Date(arrival.getTime() + nights * DAY_MS)),
        thur_staystatus: "Checked out",
        thur_nationality: COUNTRY[country],
        thur_language: ARABIC.has(country) && unit(`${id}|lang`) < 0.7 ? "Arabic" : "English",
        thur_preferences: prefs.join("; "),
        description: `${tier} member of Thuraya Rewards${company ? `, travelling for ${company.name}` : ""}. ${between(`${id}|stays`, 1, 7)} stay(s) at Al Thuraya.`,
        overriddencreatedon: new Date(arrival.getTime() - between(`${id}|since`, 30, 700) * DAY_MS).toISOString(),
      },
    };
  });
}

// The hotel team's notes for the AI concierge on today's demo guests: the app reads them into the agents' instructions.
const NOTES = {
  G1001: "10th wedding anniversary: Guest Relations has arranged a cake and rose petals in the room for tonight. If he asks about dinner, recommend The Pearl Grill and offer to book the table.",
  G1005: "Prefers a female therapist at Sidra Spa. Allergic to nuts: mention it to the restaurant whenever you book a table for her.",
  G1008: "VIP guest: greet her by name and offer the Executive Club lounge. Guest Relations follows up personally on anything she raises.",
};

// ---- what the AI sold and talked about ----
const CHANNEL = { phone: "AI phone call", inbound: "AI phone call (incoming)", concierge: "Lobby avatar conversation", whatsapp: "WhatsApp chat with the AI concierge", sms: "SMS chat with the AI concierge" };
const PURPOSE = { pre_arrival: "Pre-arrival confirmation", checkin_followup: "Check-in follow-up", checkout: "Check-out", feedback: "Stay feedback", inbound: "Incoming call", concierge: "Lobby concierge", whatsapp: "WhatsApp chat", sms: "SMS chat" };
const ARRANGED = {
  "Arrival time": "Recorded the arrival time on the booking",
  "Airport transfer": "Booked a chauffeur with Pearl Luxury Limousines",
  "Early check-in": "Requested early check-in for the guest",
  "Room preferences": "Added the guest's room preferences to the booking",
  "Room comfort": "Logged the request with housekeeping",
  Dining: "Booked a table at The Pearl Grill",
  "Spa booking": "Booked a treatment at Sidra Spa",
  Housekeeping: "Sent housekeeping to the room",
  "Late check-out": "Offered late check-out per the policy",
  Bill: "Explained the bill and posted no changes",
  "Stay feedback": "Recorded the guest's rating and feedback",
  "Loyalty points": "Explained the Thuraya Rewards points balance",
  "Return visit": "Noted the guest's next planned visit",
  "Booking change": "Updated the reservation",
  "Restaurant booking": "Booked a table at Saffron Lounge",
  Directions: "Shared directions and the valet details",
  "Room issue": "Raised a work order with Engineering",
  "Doha tips": "Recommended places to visit in Doha",
  Spa: "Booked a treatment at Sidra Spa",
  Upgrade: "Upgraded the room for an agreed supplement",
  Breakfast: "Explained breakfast at Al Bahr from 6:30 AM",
  "Extra towels": "Sent extra towels to the room",
  "Wi-Fi": "Shared the premium Wi-Fi details",
  "Pickup details": "Confirmed the chauffeur pickup details",
};
const TREATMENTS = Object.entries(VENUES.spa["Sidra Spa"].treatments);
const VEHICLES = Object.entries(VENUES.airport_transfer.vehicles);
const ROOM_RATES = Object.entries(ROOM_TYPES);

/** A paid extra the AI sold in a conversation, from its topics (most conversations sell nothing). */
function upsellOf(c) {
  const topics = new Set(c.Topics);
  const key = c.ConversationId;
  if (c.Outcome !== "completed" || unit(`${key}|sold`) > 0.45) return null;
  if (topics.has("Spa") || topics.has("Spa booking")) {
    const [treatment, price] = pick(`${key}|treatment`, TREATMENTS);
    return { label: `Spa: ${treatment}`, value: price };
  }
  if (topics.has("Airport transfer")) {
    const [vehicle, price] = pick(`${key}|vehicle`, VEHICLES);
    return { label: `Airport transfer: ${vehicle === "suv" ? "SUV" : "sedan"}`, value: price };
  }
  if (topics.has("Upgrade")) {
    const [room, rate] = pick(`${key}|upgrade`, ROOM_RATES.filter(([, r]) => r >= 1100));
    const nights = between(`${key}|nights`, 1, 4);
    const extra = Math.max(200, rate - 850) * nights;
    return { label: `Room upgrade: ${room} (${nights} night${nights > 1 ? "s" : ""})`, value: extra };
  }
  if (topics.has("Booking change") && unit(`${key}|extend`) < 0.5) {
    const nights = between(`${key}|ext`, 1, 2);
    return { label: `Stay extension: ${nights} extra night${nights > 1 ? "s" : ""}`, value: nights * between(`${key}|rate`, 850, 1450) };
  }
  return null;
}

const PIPELINE = [
  ["AT-C01", "Q4 energy conference room block (40 rooms × 3 nights)", 168_000, 60, 25],
  ["AT-C03", "Winter MICE package for exhibitors", 240_000, 40, 50],
  ["AT-C04", "Doha Tech Summit 2027: speaker accommodation", 96_000, 70, 40],
  ["AT-C05", "2027 allotment: 12 rooms a night", 860_000, 50, 75],
  ["AT-C07", "Regional sales kick-off (60 guests, ballroom)", 185_000, 30, 60],
  ["AT-C08", "Project team long stay (6 rooms × 60 nights)", 420_000, 55, 20],
  ["AT-C09", "Crew rate agreement 2027", 650_000, 45, 90],
  ["AT-C02", "Board retreat: Royal Suite and 10 rooms", 140_000, 65, 35],
  ["AT-C10", "Medical congress delegates (35 rooms)", 88_000, 50, 45],
  ["AT-C06", "Winter sun packages from Europe", 310_000, 35, 70],
  ["AT-C11", "Regional managers' quarterly meetings", 72_000, 75, 15],
];
const PIPELINE_CLOSED = [
  ["AT-C01", "Summer engineering secondments", 132_000, true, 70],
  ["AT-C04", "Doha Tech Summit 2026: speakers", 84_000, true, 55],
  ["AT-C07", "Medical affairs advisory board", 46_000, true, 40],
  ["AT-C09", "Visiting pilots: September block", 58_000, true, 30],
  ["AT-C03", "Spring exhibition: exhibitor rooms", 210_000, false, 80],
  ["AT-C06", "Autumn packages", 150_000, false, 60],
];

// ---- missions as cases ----
const CASE_TYPES = new Set(["maintenance", "it_incident", "guest_request", "airport_transfer", "late_checkout", "late_arrival", "facility_maintenance", "custom"]);
const PROBLEMS = new Set(["maintenance", "it_incident", "facility_maintenance"]);
const GUEST_TYPES = new Set(["guest_request", "maintenance", "airport_transfer", "late_checkout", "late_arrival", "it_incident", "custom"]);
const TRIGGER = { conversation: "a guest conversation", watch: "the AI watch (hotel rules)", iot: "an IoT prediction from the building sensors", operator: "an operator in the console" };
const MARK = { done: "✓", skipped: "–" };
const IOT_ORIGIN = 700610000;

function caseOf(m, events, guest) {
  const lead = AGENTS[m.Lead];
  const steps = events.filter((e) => e.Step).map((e) => `${MARK[e.StepStatus] ?? "○"} ${e.StepTitle}`);
  const urgent = PROBLEMS.has(m.Type) ? weighted(`${m.MissionId}|prio`, { 1: 25, 2: 60, 3: 15 }) : weighted(`${m.MissionId}|prio`, { 2: 80, 3: 20 });
  const origin = m.Trigger === "iot" ? IOT_ORIGIN : m.Trigger === "conversation" ? (unit(`${m.MissionId}|origin`) < 0.55 ? 1 : 3) : m.Trigger === "operator" ? 1 : null;
  const description = [
    `${m.Label} · mission ${m.MissionId}${lead ? ` · led by ${lead.name} (${lead.title}), AI agent` : ""}`,
    `Started by ${TRIGGER[m.Trigger] ?? m.Trigger}; ${m.Status === "completed" ? `completed in ${Math.max(1, Math.round(m.DurationMin))} min` : m.Status}.`,
    guest ? `Guest: ${guest.record.firstname} ${guest.record.lastname} · ${guest.tier}` : "Customer: the hotel (building and facilities)",
    "",
    "Steps:",
    ...steps,
    "",
    `${m.Calls} agent call(s) · ${m.Emails} email(s) · agents: ${(m.Agents ?? []).map((a) => AGENTS[a]?.name ?? a).join(", ")}.`,
  ].join("\n");
  return { thur_missionid: m.MissionId, title: clip(m.Title, 200), description: clip(description, 2000), prioritycode: Number(urgent), casetypecode: PROBLEMS.has(m.Type) ? 2 : 3, caseorigincode: origin, overriddencreatedon: iso(m.StartedAt) };
}

const HANDOFF_REASON = {
  Bill: "has a question about a charge on the bill",
  "Late check-out": "wants a later check-out than the policy allows",
  "Room issue": "is still unhappy with the room after the fix",
  "Booking change": "asks for a rate change on the booking",
  "Restaurant booking": "wants a table that was fully booked",
  Upgrade: "asks about a complimentary upgrade",
  "Spa booking": "wants a spa slot that was taken",
  Directions: "asked to speak to a person about parking",
  "Stay feedback": "left low feedback and asked for a call",
  "Loyalty points": "asks about missing loyalty points",
};

// ---- the hotel's bookings: rows of the GuestBooking table (Customer Service) ----
const RATE_FACTOR = { "Room only": 0.9, "Bed & Breakfast": 1, "Half board": 1.18, "Advance purchase (non-refundable)": 0.85, "Corporate rate": 0.88, "App member rate": 0.95, "Club (breakfast and lounge access)": 1 };
const DINING = [["The Pearl Grill", 380, 1250], ["Saffron Lounge", 240, 760], ["Al Bahr", 120, 300]];
const UPGRADE_TO = { "Deluxe City View King": "Deluxe Sea View King", "Deluxe Sea View King": "Executive Club Room", "Executive Club Room": "Junior Suite", "Family Suite": "Junior Suite" };
const DOCUMENT = { "idDocument.passport": "Passport", "idDocument.nationalIdentityCard": "National ID card" };
const FLIGHTS = { GBR: ["QR 008 from London", "BA 125 from London"], USA: ["QR 701 from New York", "QR 729 from Washington"], IND: ["QR 573 from Mumbai", "QR 541 from Kochi"], PAK: ["QR 611 from Karachi"], DEU: ["LH 624 from Frankfurt", "QR 059 from Munich"], FRA: ["AF 662 from Paris"], ITA: ["QR 123 from Milan"], JPN: ["QR 807 from Tokyo"], CHN: ["QR 899 from Beijing"], KOR: ["QR 859 from Seoul"], AUS: ["QR 909 from Sydney"], SAU: ["QR 1167 from Riyadh", "SV 562 from Jeddah"], ARE: ["EK 845 from Dubai", "QR 1003 from Dubai"], KWT: ["QR 1081 from Kuwait"], EGY: ["MS 911 from Cairo"], JOR: ["RJ 666 from Amman"], LBN: ["ME 434 from Beirut"], TUR: ["TK 780 from Istanbul"] };
const REQUESTS = ["Airport pickup on arrival", "Baby cot in the room", "Anniversary cake and flowers on arrival", "Extra pillows", "Arriving after midnight: hold the room", "Quiet room away from the lift", "Connecting rooms for the family", "Late check-out if possible", "Prayer mat and Qibla direction", "Vegetarian breakfast"];
const SUMMARIES = {
  positive: ["Pre-arrival call: confirmed the arrival time and booked the airport transfer", "Asked about breakfast and the spa; booked a treatment for the second evening", "Check-in follow-up: happy with the room and the view", "Stay feedback: rated the stay 5/5 and thanked the concierge", "Booked a table at The Pearl Grill for the anniversary dinner"],
  neutral: ["Asked about late check-out; offered 14:00 under the policy", "Asked for directions to Souq Waqif and the valet details", "Confirmed the bill before check-out; no changes", "Asked for the Wi-Fi details and the gym hours"],
  negative: ["Noise from the corridor: moved to a quieter room and Guest Relations called back", "Room too warm: Engineering fixed the air conditioning within 30 minutes and the AI called back", "Waited too long for the airport car: transfer fee waived and Guest Relations apologised"],
};
const qatarTime = new Intl.DateTimeFormat("en-GB", { timeZone: config.hotel.timeZone, hour: "2-digit", minute: "2-digit" });
const pad2 = (n) => String(n).padStart(2, "0");
const roomFor = (key, type) => `${between(`${key}|floor`, ...ROOM_FLOORS[type])}${pad2(between(`${key}|door`, 1, 18))}`;

function channelMix(daysAgo) {
  const recent = Math.max(0, 1 - daysAgo / 90);
  return { website: 24, app: 6 + 12 * recent, ota: 26, agent: 10, corporate: 15, phone: 9 - 4 * recent, ai: 1 + 6 * recent, walkin: 3 };
}

function ratePlanOf(key, channel, roomType) {
  if (roomType === "Executive Club Room") return "Club (breakfast and lounge access)";
  if (channel === "corporate") return "Corporate rate";
  if (channel === "app") return "App member rate";
  if (channel === "ota") return pick(`${key}|plan`, ["Room only", "Bed & Breakfast", "Advance purchase (non-refundable)"]);
  return pick(`${key}|plan`, ["Bed & Breakfast", "Bed & Breakfast", "Room only", "Half board", "Advance purchase (non-refundable)"]);
}

/**
 * The stays behind the GuestBooking history: every arrival in the Fabric check-ins (same day, room type, nationality,
 * tier and check-in method), bookings that never arrived (cancellations and no-shows), and the past guests in the CRM.
 */
function bookingHistory(checkIns, past) {
  const start = Date.parse(ANCHOR) - 90 * DAY_MS;
  const stays = [];
  const perDay = new Map();
  const person = (key, country) => {
    const names = NAMES[country] ?? ANGLO;
    const female = unit(`${key}|gender`) < 0.42;
    return { female, first: pick(`${key}|first`, female ? names.f : names.m), last: pick(`${key}|last`, names.last), salutation: female ? pick(`${key}|title`, ["Ms.", "Mrs.", "Ms.", "Dr."]) : pick(`${key}|title`, ["Mr.", "Mr.", "Mr.", "Dr."]) };
  };
  for (const c of checkIns) {
    const at = new Date(c.Timestamp);
    const dayIndex = Math.floor((at.getTime() - start) / DAY_MS);
    const seq = Number(c.CheckInId.split("-").at(-1));
    const kiosk = c.Method.startsWith("Passport");
    const key = c.CheckInId;
    stays.push({
      key,
      ref: `CGD-${700000 + dayIndex * 100 + seq}`,
      guestId: `HG-${pad2(dayIndex)}${pad2(seq)}`,
      ...person(key, c.Nationality),
      country: c.Nationality,
      tier: c.Tier,
      roomType: c.RoomType,
      roomNumber: c.RoomNumber || roomFor(key, c.RoomType),
      arrival: at,
      nights: Number(weighted(`${key}|nights`, { 1: 16, 2: 30, 3: 25, 4: 14, 5: 8, 6: 4, 7: 3 })),
      checkIn: { method: kiosk ? (c.Result === "referred" ? "referred" : "kiosk") : "desk", at, document: c.DocumentType, issuing: c.IssuingCountry, confidence: c.Confidence },
    });
    perDay.set(dayIndex, (perDay.get(dayIndex) ?? 0) + 1);
  }
  for (const [dayIndex, arrivals] of perDay) {
    const cancelled = Math.round(arrivals * 0.03 * (0.5 + unit(`cancel|${dayIndex}`)));
    const noShows = unit(`noshow|${dayIndex}`) < 0.6 ? 1 : 0;
    for (let j = 0; j < cancelled + noShows; j++) {
      const key = `HX-${dayIndex}-${j}`;
      const country = weighted(`${key}|country`, NATIONALITIES);
      stays.push({ key, ref: `CGD-${710000 + dayIndex * 10 + j}`, guestId: `HX-${pad2(dayIndex)}${j}`, ...person(key, country), country, tier: weighted(`${key}|tier`, TIERS), roomType: weighted(`${key}|room`, ROOM_WEIGHTS), roomNumber: null, arrival: new Date(start + dayIndex * DAY_MS + between(`${key}|hour`, 11, 20) * 3_600_000), nights: between(`${key}|nights`, 1, 4), status: j < cancelled ? "Cancelled" : "NoShow", checkIn: null });
    }
  }
  for (const g of past) {
    const daysAgo = (Date.parse(ANCHOR) - g.arrival.getTime()) / DAY_MS;
    const kiosk = daysAgo < 45 && unit(`${g.id}|kiosk`) < 0.3;
    const at = new Date(g.arrival.getTime() + between(`${g.id}|hour`, 12, 21) * 3_600_000);
    stays.push({ key: g.id, ref: g.record.thur_bookingref, guestId: g.id, guest: g, first: g.record.firstname, last: g.record.lastname, salutation: g.record.salutation, email: g.record.emailaddress1, country: g.country, tier: g.tier, roomType: g.roomType, roomNumber: g.record.thur_roomnumber, arrival: at, nights: g.nights, prefs: g.prefs, channel: g.company ? "corporate" : undefined, checkIn: { method: kiosk ? "kiosk" : "desk", at, document: kiosk ? "idDocument.passport" : "", issuing: g.country, confidence: kiosk ? Math.round((0.94 + 0.05 * unit(`${g.id}|conf`)) * 1000) / 1000 : null } });
  }
  // Arrivals after midnight in Doha fall on the previous UTC day: the first stay keeps a shared reference, later ones move up.
  const used = new Set();
  for (const s of stays) {
    while (used.has(s.ref)) s.ref = `CGD-${Number(s.ref.slice(4)) + 100000}`;
    used.add(s.ref);
  }
  return stays;
}

/** A stay as a GuestBooking row: the guest, the stay and its value, arrival and check-in, and what the AI concierge did. */
function bookingRow(s) {
  const k = s.key;
  const daysAgo = Math.max(0, (Date.parse(ANCHOR) - s.arrival.getTime()) / DAY_MS);
  const recent = Math.max(0, 1 - daysAgo / 90);
  const departure = new Date(s.arrival.getTime() + s.nights * DAY_MS);
  const status = s.status ?? (day(departure) <= today ? "CheckedOut" : "CheckedIn");
  const stayed = status === "CheckedOut" || status === "CheckedIn";
  const channel = s.channel ?? weighted(`${k}|channel`, channelMix(daysAgo));
  const plan = ratePlanOf(k, channel, s.roomType);
  const rate = Math.round((ROOM_TYPES[s.roomType] * (RATE_FACTOR[plan] ?? 1) * (0.92 + 0.16 * unit(`${k}|season`))) / 10) * 10;
  const family = s.roomType === "Family Suite";
  const adults = family || s.roomType === "Royal Suite" ? 2 : channel === "corporate" ? 1 : between(`${k}|adults`, 1, 2);
  const children = family ? between(`${k}|kids`, 1, 3) : unit(`${k}|kids`) < 0.08 ? 1 : 0;
  const on = (offset) => day(new Date(s.arrival.getTime() + offset * DAY_MS));
  // What the guest booked during the stay, and what the AI concierge sold (its share grows as more guests talk to it).
  const items = [];
  if (stayed) {
    if (unit(`${k}|spa`) < 0.22) {
      const [treatment, price] = pick(`${k}|treat`, TREATMENTS);
      items.push({ text: `Spa · ${treatment} · Sidra Spa on ${on(between(`${k}|spaday`, 0, s.nights - 1))}`, value: price, ai: unit(`${k}|spa-ai`) < 0.25 + 0.4 * recent });
    }
    if (unit(`${k}|dine`) < 0.35) {
      const [venue, lo, hi] = pick(`${k}|venue`, DINING);
      items.push({ text: `Table · ${venue} for ${adults + children} on ${on(between(`${k}|dineday`, 0, s.nights - 1))}`, value: Math.round(between(`${k}|bill`, lo, hi) / 10) * 10, ai: unit(`${k}|dine-ai`) < 0.15 + 0.35 * recent });
    }
    if (unit(`${k}|car`) < 0.3) {
      const [vehicle, price] = pick(`${k}|vehicle`, VEHICLES);
      items.push({ text: `Airport transfer · ${vehicle === "suv" ? "SUV" : "Sedan"} · Pearl Luxury Limousines on ${on(0)}`, value: price, ai: unit(`${k}|car-ai`) < 0.3 + 0.4 * recent, transfer: vehicle === "suv" ? "SUV" : "Sedan" });
    }
  }
  const upgradeTo = stayed && UPGRADE_TO[s.roomType] && unit(`${k}|upgrade`) < 0.03 + 0.07 * recent ? UPGRADE_TO[s.roomType] : null;
  const supplement = upgradeTo ? Math.round(((ROOM_TYPES[upgradeTo] - ROOM_TYPES[s.roomType]) * 0.5 * s.nights) / 10) * 10 : 0;
  const roomType = upgradeTo ?? s.roomType;
  const charged = status === "Cancelled" ? 0 : status === "NoShow" ? 1 : s.nights;
  const extras = items.reduce((sum, i) => sum + i.value, 0);
  const roomRevenue = charged * rate + supplement;
  const talks = stayed ? (unit(`${k}|talks`) < 0.35 + 0.45 * recent ? between(`${k}|talkn`, 1, 3) : 0) : unit(`${k}|talks`) < 0.3 ? 1 : 0;
  const mood = talks ? weighted(`${k}|mood`, { positive: 74, neutral: 21, negative: 5 }) : null;
  const lastTalk = talks ? new Date(s.arrival.getTime() + between(`${k}|talkat`, -30, Math.max(1, s.nights * 24 - 6)) * 3_600_000) : null;
  const flight = FLIGHTS[s.country] && unit(`${k}|fly`) < 0.55 ? pick(`${k}|flight`, FLIGHTS[s.country]) : null;
  const previous = { Member: [0, 1], Silver: [1, 3], Gold: [2, 6], Platinum: [4, 12] }[s.tier] ?? [0, 1];
  const stays = between(`${k}|stays`, ...previous);
  const prefs = s.prefs ?? [...new Set(Array.from({ length: between(`${k}|prefs`, 0, 2) }, (_, i) => pick(`${k}|pref${i}`, PREFERENCES)))];
  const request = unit(`${k}|req`) < 0.2 ? pick(`${k}|request`, REQUESTS) : null;
  const self = s.checkIn;
  const transfer = items.find((i) => i.transfer);
  return {
    [BOOKINGS.name]: `${s.first} ${s.last} · ${s.ref}`,
    cr9ef_guestid: s.guestId,
    cr9ef_salutation: s.salutation,
    cr9ef_firstname: s.first,
    cr9ef_lastname: s.last,
    cr9ef_guestname: `${s.salutation} ${s.first} ${s.last}`,
    cr9ef_email: s.email ?? `${ascii(s.first)}.${ascii(s.last)}${between(`${k}|mail`, 1, 99)}@example.com`,
    cr9ef_mobilephone: null,
    cr9ef_nationality: COUNTRY[s.country] ?? s.country,
    cr9ef_language: LANGUAGES[ARABIC.has(s.country) && unit(`${k}|lang`) < 0.7 ? "ar" : "en"].value,
    cr9ef_loyaltytier: TIER_CHOICES[s.tier]?.value ?? null,
    cr9ef_loyaltynumber: `CR-${between(`${k}|loyalty`, 100000, 999999)}`,
    cr9ef_loyaltypoints: between(`${k}|points`, ...({ Member: [0, 5000], Silver: [5000, 20000], Gold: [20000, 60000], Platinum: [60000, 320000] }[s.tier] ?? [0, 5000])),
    cr9ef_previousstays: stays,
    cr9ef_bookingref: s.ref,
    cr9ef_bookingstatus: STATUS[status].value,
    cr9ef_bookingchannel: CHANNELS[channel].value,
    cr9ef_roomtype: ROOMS[roomType].value,
    cr9ef_roomnumber: stayed ? s.roomNumber : null,
    cr9ef_arrivaldate: day(s.arrival),
    cr9ef_departuredate: day(departure),
    cr9ef_nights: s.nights,
    cr9ef_adults: adults,
    cr9ef_children: children,
    cr9ef_rateplan: plan,
    cr9ef_guarantee: channel === "corporate" ? "Company billing" : channel === "ota" ? "Prepaid (online travel agency)" : plan.startsWith("Advance") ? "Prepaid" : "Credit card on file",
    cr9ef_nightlyrate: rate,
    cr9ef_roomrevenue: roomRevenue,
    cr9ef_extrasrevenue: extras,
    cr9ef_airevenue: items.filter((i) => i.ai).reduce((sum, i) => sum + i.value, 0) + supplement,
    cr9ef_totalvalue: roomRevenue + extras,
    cr9ef_arrivalflight: flight,
    cr9ef_expectedarrival: stayed || status === "NoShow" ? qatarTime.format(shifted(s.arrival)) : null,
    cr9ef_arrivalconfirmed: stayed && unit(`${k}|eta`) < 0.4 + 0.5 * recent,
    cr9ef_airporttransfer: transfer ? `${transfer.transfer} · Pearl Luxury Limousines · ${day(s.arrival)} ${qatarTime.format(shifted(new Date(s.arrival.getTime() - 3_600_000)))}` : null,
    cr9ef_earlycheckin: null,
    cr9ef_latecheckout: stayed && unit(`${k}|late`) < 0.12 ? `${pick(`${k}|latetime`, ["13:00", "14:00", "16:00"])} · confirmed · ${s.tier === "Gold" || s.tier === "Platinum" ? "complimentary" : "QAR 250"}` : null,
    cr9ef_checkinmethod: self ? CHECK_IN[self.method].value : null,
    cr9ef_checkedinon: self ? iso(self.at) : null,
    cr9ef_iddocument: self?.method === "kiosk" ? `${DOCUMENT[self.document] ?? "Passport"} (${self.issuing || s.country})` : null,
    cr9ef_idconfidence: self?.method === "kiosk" && typeof self.confidence === "number" ? self.confidence : null,
    cr9ef_conciergenotes: null,
    cr9ef_preferences: prefs.length ? prefs.join("; ") : null,
    cr9ef_specialrequests: request ? `${request} · confirmed · Booking` : null,
    cr9ef_hotelreservations: items.length ? items.map((i) => `${i.text} · QAR ${i.value}${i.ai ? " · booked by the AI concierge" : ""}`).join("\n") : null,
    cr9ef_bookingchanges: upgradeTo ? `Room upgrade: ${s.roomType} → ${upgradeTo} · QAR ${supplement} · sold by the AI concierge` : null,
    cr9ef_stayhistory: stays ? `${stays} previous stay${stays > 1 ? "s" : ""} at Al Thuraya` : null,
    cr9ef_guestnotes: null,
    cr9ef_aiconversations: talks,
    cr9ef_lastaicontact: lastTalk ? iso(lastTalk) : null,
    cr9ef_sentiment: mood ? SENTIMENT[mood].value : null,
    cr9ef_lastaisummary: mood ? `${pick(`${k}|chan`, ["AI phone call", "WhatsApp chat with the AI concierge", "Lobby avatar conversation", "AI phone call (incoming)"])}: ${pick(`${k}|sum`, SUMMARIES[mood])}` : null,
    cr9ef_aimissions: stayed && unit(`${k}|mission`) < 0.25 ? between(`${k}|missions`, 1, 2) : 0,
    cr9ef_openfollowups: 0,
    cr9ef_recordsource: SOURCE.history.value,
    cr9ef_appupdatedby: null,
    cr9ef_apprevision: null,
    cr9ef_syncedon: null,
  };
}

// ---- helpers ----
async function pool(items, worker, concurrency = CONCURRENCY) {
  const queue = items.slice(0, LIMIT);
  let done = 0;
  let failed = 0;
  const runners = Array.from({ length: concurrency }, async () => {
    while (queue.length) {
      const item = queue.shift();
      try {
        await worker(item);
        done++;
      } catch (error) {
        failed++;
        if (failed <= 5) console.log(`    error: ${error.message.slice(0, 300)}`);
      }
    }
  });
  await Promise.all(runners);
  return { done, failed };
}

async function existing(dv, set, column, filter = `${column} ne null`) {
  return new Set((await dv.list(`${set}?$select=${column}&$filter=${filter}`)).map((row) => row[column]));
}

async function appUser(dv) {
  if (!APP_CLIENT_ID) return undefined;
  return (await dv.get(`systemusers?$select=systemuserid&$filter=applicationid eq ${APP_CLIENT_ID}`)).value[0]?.systemuserid;
}

function report(label, planned, result) {
  console.log(`  ${label.padEnd(34)} ${String(planned).padStart(5)} to add${DRY ? " (dry run)" : `, ${result.done} added${result.failed ? `, ${result.failed} failed` : ""}`}`);
}

// ---- build the history once ----
console.log(`History of ${ANCHOR} (as in Microsoft Fabric), moved ${SHIFT_MS / DAY_MS} day(s) so it ends yesterday (${today}).`);
const missions = [];
const events = new Map();
const conversations = [];
const checkIns = [];
for (const [table, row] of historyRows({ anchorDay: ANCHOR, days: 90, stepMin: 60, raw: true })) {
  if (table === "Missions") missions.push(row);
  else if (table === "MissionEvents") events.set(row.MissionId, [...(events.get(row.MissionId) ?? []), row]);
  else if (table === "Conversations") conversations.push(row);
  else if (table === "CheckIns") checkIns.push(row);
}
const guests = pastGuests(160);
const byTier = Object.fromEntries(Object.keys(TIERS).map((tier) => [tier, guests.filter((g) => g.tier === tier)]));
const guestFor = (key, tier) => pick(`${key}|guest`, byTier[tier]?.length ? byTier[tier] : guests);
const recentDays = (days) => (c) => Date.parse(iso(c.Timestamp)) > Date.now() - days * DAY_MS;
const guestTalks = conversations.filter((c) => c.Channel !== "agent" && c.GuestTier);
// Today's demo guests (their bookings are the app's: history never takes their booking references).
const demoGuests = buildSeedGuests({ today, demoPhone: "" });
console.log(`${missions.length} missions, ${conversations.length} conversations, ${checkIns.length} arrivals, ${guests.length} past guests.`);

const ENVS = Object.entries({ sales: config.dynamics.sales, service: config.dynamics.service, contactCenter: config.dynamics.contactCenter }).filter(([, url]) => url);
for (const [envName, url] of ENVS) {
  const dv = new Dataverse(url);
  const ai = await appUser(dv);
  console.log(`\n${envName}: ${url} (AI agents' records owned by the app user ${ai ? "found" : "MISSING"})`);
  const owner = ai ? { "ownerid@odata.bind": `/systemusers(${ai})` } : {};
  const contactIds = new Map();
  const contactOf = (guest) => {
    const id = contactIds.get(guest.id);
    if (!id) throw new Error(`past guest ${guest.id} is not in ${envName} yet (load the guests part first)`);
    return `/contacts(${id})`;
  };
  const loadContacts = async () => {
    for (const row of await dv.list("contacts?$select=contactid,thur_guestid&$filter=thur_guestid ne null")) contactIds.set(row.thur_guestid, row.contactid);
  };

  // Accounts (Sales: the companies the hotel works with).
  const accountIds = new Map();
  if (envName === "sales" && wants("accounts")) {
    const have = new Map((await dv.list("accounts?$select=accountid,accountnumber&$filter=startswith(accountnumber,'AT-')")).map((a) => [a.accountnumber, a.accountid]));
    const todo = ACCOUNTS.filter((a) => !have.has(a.number));
    const result = DRY ? {} : await pool(todo, async (a) => {
      const row = await dv.post("accounts?$select=accountid", { name: a.name, accountnumber: a.number, customertypecode: a.type, address1_city: a.city, address1_country: a.city === "Dubai" ? "United Arab Emirates" : "Qatar", description: a.description }, { Prefer: "return=representation" });
      have.set(a.number, row.accountid);
    });
    report("accounts and partners", todo.length, result);
    for (const [number, id] of have) accountIds.set(number, id);
  } else if (envName === "sales") {
    for (const a of await dv.list("accounts?$select=accountid,accountnumber&$filter=startswith(accountnumber,'AT-')")) accountIds.set(a.accountnumber, a.accountid);
  }

  // Past guests (all environments).
  await loadContacts();
  if (wants("guests")) {
    const todo = guests.filter((g) => !contactIds.has(g.id));
    const result = DRY ? {} : await pool(todo, async (g) => {
      const account = envName === "sales" && g.company && accountIds.get(g.company.number);
      const row = await dv.post("contacts?$select=contactid", { ...g.record, ...(account ? { "parentcustomerid_account@odata.bind": `/accounts(${account})` } : {}) }, { Prefer: "return=representation" });
      contactIds.set(g.id, row.contactid);
    });
    report("past guests", todo.length, result);
  }

  // The hotel team's notes for the AI concierge (Sales: on the contact; Customer Service: on today's booking).
  if (envName === "sales" && wants("notes")) {
    const todo = Object.entries(NOTES).filter(([id]) => contactIds.has(id));
    const result = DRY ? {} : await pool(todo, async ([id, text]) => {
      const row = await dv.get(`contacts(${contactIds.get(id)})?$select=thur_conciergenotes`);
      if (!row.thur_conciergenotes) await dv.patch(`contacts(${contactIds.get(id)})`, { thur_conciergenotes: text });
    });
    report("notes for the AI concierge", todo.length, result);
  }
  if (envName === "service" && wants("notes")) {
    const refs = Object.fromEntries(demoGuests.map((g) => [g.id, g.booking.confirmation]));
    const todo = Object.entries(NOTES).filter(([id]) => refs[id]);
    const result = DRY ? {} : await pool(todo, async ([id, text]) => {
      // Only on bookings the app already created (If-Match: * never creates a row).
      const row = await dv.get(`${BOOKINGS.set}(cr9ef_bookingref=${odataString(refs[id])})?$select=cr9ef_conciergenotes`).catch(() => null);
      if (!row) throw new Error(`booking ${refs[id]} of ${id} is not there yet: start the app with D365_SERVICE_URL first`);
      if (!row.cr9ef_conciergenotes) await dv.request("PATCH", `${BOOKINGS.set}(cr9ef_bookingref=${odataString(refs[id])})`, { body: { cr9ef_conciergenotes: text }, headers: { "If-Match": "*" } });
    });
    report("notes on today's bookings", todo.length, result);
  }

  // The AI's conversations on past guests' timelines (Sales and Customer Service): the last 45 days, a sample.
  if ((envName === "sales" || envName === "service") && wants("conversations")) {
    const have = new Set([...(await existing(dv, "phonecalls", "thur_conversationid")), ...(await existing(dv, "tasks", "thur_conversationid"))]);
    const sample = guestTalks.filter(recentDays(45)).filter((c) => unit(`${c.ConversationId}|log`) < 0.17 && !have.has(c.ConversationId));
    const result = DRY ? {} : await pool(sample, async (c) => {
      const guest = guestFor(c.ConversationId, c.GuestTier);
      const contact = contactOf(guest);
      const chat = c.Channel === "whatsapp" || c.Channel === "sms";
      const incoming = c.Channel !== "phone";
      const arranged = c.Topics.map((t) => ARRANGED[t]).filter(Boolean);
      const end = iso(c.Timestamp);
      const start = new Date(Date.parse(end) - c.DurationSec * 1000).toISOString();
      const body = {
        subject: clip(`${CHANNEL[c.Channel]} · ${PURPOSE[c.Purpose] ?? c.Purpose}: ${c.Topics.join(", ")}`, 200),
        description: [
          `${AGENTS.concierge.name} (${AGENTS.concierge.title}) · ${CHANNEL[c.Channel]} · ${Math.max(1, Math.round(c.DurationSec / 60))} min · outcome: ${c.Outcome.replace(/_/g, " ")} · sentiment: ${c.Sentiment} · ${c.Language}`,
          "",
          `${guest.record.firstname} ${guest.record.lastname} talked to the AI concierge about ${c.Topics.join(", ").toLowerCase()}.`,
          arranged.length ? `\nWhat the AI arranged:\n${arranged.map((a) => `- ${a}`).join("\n")}` : "",
          "\nRecording, transcript and AI summary: Al Thuraya AI concierge console → Conversations.",
        ].filter(Boolean).join("\n"),
        thur_conversationid: c.ConversationId,
        actualstart: start,
        actualend: end,
        actualdurationminutes: Math.max(1, Math.round(c.DurationSec / 60)),
        overriddencreatedon: start,
        [`regardingobjectid_contact_${chat ? "task" : "phonecall"}@odata.bind`]: contact,
        ...owner,
      };
      if (!chat) {
        Object.assign(body, {
          directioncode: !incoming,
          phonecall_activity_parties: [
            { participationtypemask: 1, ...(incoming ? { "partyid_contact@odata.bind": contact } : { "partyid_systemuser@odata.bind": `/systemusers(${ai})` }) },
            { participationtypemask: 2, ...(incoming ? { "partyid_systemuser@odata.bind": `/systemusers(${ai})` } : { "partyid_contact@odata.bind": contact }) },
          ],
        });
      }
      const set = chat ? "tasks" : "phonecalls";
      const row = await dv.post(`${set}?$select=activityid`, body, { Prefer: "return=representation" });
      await dv.patch(`${set}(${row.activityid})`, chat ? { statecode: 1, statuscode: 5 } : { statecode: 1, statuscode: incoming ? 4 : 2 });
    });
    report("AI conversations on guest timelines", sample.length, result);
  }

  // Paid extras the AI sold (Sales): won opportunities.
  if (envName === "sales" && (wants("upsells") || wants("pipeline"))) {
    const currency = (await dv.get("transactioncurrencies?$select=transactioncurrencyid&$filter=isocurrencycode eq 'QAR'")).value[0]?.transactioncurrencyid;
    const qar = { "transactioncurrencyid@odata.bind": `/transactioncurrencies(${currency})` };
    const have = await existing(dv, "opportunities", "thur_reservationid");
    if (wants("upsells")) {
      const sold = guestTalks.map((c) => ({ c, item: upsellOf(c) })).filter(({ c, item }) => item && !have.has(`HR-${c.ConversationId}`));
      const result = DRY ? {} : await pool(sold, async ({ c, item }) => {
        const guest = guestFor(c.ConversationId, c.GuestTier);
        const closed = day(c.Timestamp);
        const row = await dv.post(
          "opportunities?$select=opportunityid",
          { thur_reservationid: `HR-${c.ConversationId}`, name: clip(`${item.label} · ${guest.record.firstname} ${guest.record.lastname}`, 300), "customerid_contact@odata.bind": contactOf(guest), ...qar, isrevenuesystemcalculated: false, estimatedvalue: item.value, estimatedclosedate: closed, description: `Sold by ${AGENTS.concierge.name}, the hotel's AI concierge (${CHANNEL[c.Channel]}), after the guest accepted the option and price.`, overriddencreatedon: iso(c.Timestamp), ...owner },
          { Prefer: "return=representation" },
        );
        await dv.post("WinOpportunity", { Status: 3, OpportunityClose: { subject: `Won by ${AGENTS.concierge.name}, AI concierge`, actualrevenue: item.value, actualend: closed, "opportunityid@odata.bind": `/opportunities(${row.opportunityid})` } });
      });
      report("upsells the AI sold (won)", sold.length, result);
    }
    if (wants("pipeline")) {
      const open = PIPELINE.filter(([number, name]) => !have.has(`CP-${number}-${createHash("sha1").update(name).digest("hex").slice(0, 6)}`));
      const closedDeals = PIPELINE_CLOSED.filter(([number, name]) => !have.has(`CP-${number}-${createHash("sha1").update(name).digest("hex").slice(0, 6)}`));
      const deal = (number, name) => {
        if (!accountIds.get(number)) throw new Error(`account ${number} is not in sales yet (load the accounts part first)`);
        return { thur_reservationid: `CP-${number}-${createHash("sha1").update(name).digest("hex").slice(0, 6)}`, name: `${ACCOUNTS.find((a) => a.number === number).name} · ${name}`, "customerid_account@odata.bind": `/accounts(${accountIds.get(number)})`, ...qar, isrevenuesystemcalculated: false };
      };
      const r1 = DRY ? {} : await pool(open, async ([number, name, value, probability, inDays]) => {
        await dv.post("opportunities", { ...deal(number, name), estimatedvalue: value, closeprobability: probability, estimatedclosedate: new Date(Date.now() + inDays * DAY_MS).toISOString().slice(0, 10), description: "Corporate and group business, managed by the hotel's sales team in Dynamics 365 Sales.", overriddencreatedon: new Date(Date.now() - between(`${number}|${name}`, 10, 80) * DAY_MS).toISOString() });
      });
      const r2 = DRY ? {} : await pool(closedDeals, async ([number, name, value, won, daysAgo]) => {
        const row = await dv.post("opportunities?$select=opportunityid", { ...deal(number, name), estimatedvalue: value, estimatedclosedate: new Date(Date.now() - daysAgo * DAY_MS).toISOString().slice(0, 10), overriddencreatedon: new Date(Date.now() - (daysAgo + 45) * DAY_MS).toISOString() }, { Prefer: "return=representation" });
        const close = { subject: won ? "Won: contract signed" : "Lost: chose a competitor", actualend: new Date(Date.now() - daysAgo * DAY_MS).toISOString().slice(0, 10), "opportunityid@odata.bind": `/opportunities(${row.opportunityid})`, ...(won ? { actualrevenue: value } : {}) };
        await dv.post(won ? "WinOpportunity" : "LoseOpportunity", { Status: won ? 3 : 4, OpportunityClose: close });
      });
      report("corporate pipeline (open)", open.length, r1);
      report("corporate deals (won and lost)", closedDeals.length, r2);
    }
  }

  // Every guest and building mission as a case, resolved by the AI agents (Customer Service).
  if (envName === "service" && wants("cases")) {
    const have = await existing(dv, "incidents", "thur_missionid");
    let hotel = (await dv.get("accounts?$select=accountid&$filter=accountnumber eq 'AT-HOTEL'")).value[0]?.accountid;
    if (!hotel && !DRY) hotel = (await dv.post("accounts?$select=accountid", { name: config.hotel.name, accountnumber: "AT-HOTEL", description: "The hotel itself: customer of the cases for its building and facilities" }, { Prefer: "return=representation" })).accountid;
    const todo = missions.filter((m) => CASE_TYPES.has(m.Type) && !have.has(m.MissionId));
    const result = DRY ? {} : await pool(todo, async (m) => {
      const guest = GUEST_TYPES.has(m.Type) ? guestFor(m.MissionId, m.GuestTier) : null;
      const customer = guest ? { "customerid_contact@odata.bind": contactOf(guest) } : { "customerid_account@odata.bind": `/accounts(${hotel})` };
      const row = await dv.post("incidents?$select=incidentid", { ...caseOf(m, events.get(m.MissionId) ?? [], guest), ...customer, ...owner }, { Prefer: "return=representation" });
      if (m.Status === "completed") await dv.post("CloseIncident", { Status: 5, IncidentResolution: { subject: clip(`Resolved by the Al Thuraya AI agents: ${m.Title}`, 200), actualend: iso(m.Timestamp), "incidentid@odata.bind": `/incidents(${row.incidentid})` } });
      else await dv.patch(`incidents(${row.incidentid})`, { statecode: 2, statuscode: 6 });
    });
    report("AI mission cases (90 days)", todo.length, result);
  }

  // Hand-offs to Guest Relations (Customer Service and Contact Center): the last 30 days; the latest are still open.
  if ((envName === "contactCenter" || envName === "service") && wants("handoffs")) {
    const have = await existing(dv, "incidents", "thur_missionid");
    const queue = (await dv.get(`queues?$select=queueid&$filter=name eq ${odataString("Al Thuraya Guest Relations")}`)).value[0]?.queueid;
    const handoffs = guestTalks.filter(recentDays(30)).filter((c) => c.Outcome === "callback_requested" || (c.Sentiment === "negative" && c.Handoffs > 0));
    const todo = handoffs.filter((c) => !have.has(`HT-${c.ConversationId}`));
    const openSince = Date.now() - 1.2 * DAY_MS;
    const result = DRY ? {} : await pool(todo, async (c) => {
      const guest = guestFor(c.ConversationId, c.GuestTier);
      const topic = c.Topics.find((t) => HANDOFF_REASON[t]) ?? c.Topics[0];
      const reason = HANDOFF_REASON[topic] ?? `asked for a person about ${topic.toLowerCase()}`;
      const at = iso(c.Timestamp);
      const row = await dv.post(
        "incidents?$select=incidentid",
        {
          thur_missionid: `HT-${c.ConversationId}`,
          title: clip(`Call back ${guest.record.firstname} ${guest.record.lastname}: ${reason}`, 200),
          description: `${AGENTS.concierge.name}, the AI concierge, handed this guest to a person during ${CHANNEL[c.Channel].replace(/^AI /, "an AI ").toLowerCase()}.\nReason: the guest ${reason}.\nSentiment: ${c.Sentiment} · ${c.Language}\n\nResolve this case when the guest is helped: the AI concierge's console shows the follow-up as done.`,
          "customerid_contact@odata.bind": contactOf(guest),
          prioritycode: c.Sentiment === "negative" ? 1 : 2,
          casetypecode: c.Sentiment === "negative" ? 2 : 3,
          caseorigincode: c.Channel === "whatsapp" || c.Channel === "sms" || c.Channel === "concierge" ? 3 : 1,
          overriddencreatedon: at,
        },
        { Prefer: "return=representation" },
      );
      if (Date.parse(at) > openSince) {
        if (queue) await dv.post(`queues(${queue})/Microsoft.Dynamics.CRM.AddToQueue`, { Target: { "@odata.type": "Microsoft.Dynamics.CRM.incident", incidentid: row.incidentid } });
      } else {
        const done = new Date(Date.parse(at) + between(`${c.ConversationId}|cb`, 15, 180) * 60_000).toISOString();
        await dv.post("CloseIncident", { Status: 5, IncidentResolution: { subject: pick(`${c.ConversationId}|res`, ["Called the guest back: resolved", "Guest Relations called back: guest satisfied", "Called back and adjusted the booking", "Called back and explained the policy"]), actualend: done, "incidentid@odata.bind": `/incidents(${row.incidentid})` } });
      }
    });
    report("hand-offs to Guest Relations", todo.length, result);
  }

  // The hotel's knowledge base, published (Customer Service and Contact Center).
  if (envName !== "sales" && wants("knowledge")) {
    const have = await existing(dv, "knowledgearticles", "title", "startswith(title,'Al Thuraya')");
    const docs = (Array.isArray(HOTEL_KNOWLEDGE) ? HOTEL_KNOWLEDGE : Object.values(HOTEL_KNOWLEDGE)).filter((d) => !have.has(`Al Thuraya · ${d.title}`));
    const result = DRY ? {} : await pool(docs, async (d) => {
      const row = await dv.post(
        "knowledgearticles?$select=knowledgearticleid",
        { title: `Al Thuraya · ${d.title}`, description: clip(d.content, 150), keywords: `Al Thuraya, ${d.category}`, content: `<p>${d.content.replace(/&/g, "&amp;").replace(/</g, "&lt;")}</p><p><i>The same article the Al Thuraya AI concierge answers guests from (Azure AI Search).</i></p>` },
        { Prefer: "return=representation" },
      );
      await dv.patch(`knowledgearticles(${row.knowledgearticleid})`, { statecode: 3, statuscode: 7 });
      // Article numbers are assigned in sequence: parallel creates deadlock in Dataverse.
    }, 1);
    report("hotel knowledge articles (published)", docs.length, result);
  }

  // Every arrival of the last 90 days as a GuestBooking row (Customer Service). Rows already there are updated, so a
  // run on another day moves the whole history to end yesterday again (stays still running are "Checked in").
  if (envName === "service" && (wants("bookings") || PURGE_BOOKINGS)) {
    const have = new Map((await dv.list(`${BOOKINGS.set}?$select=${BOOKINGS.id},cr9ef_bookingref&$filter=cr9ef_recordsource eq ${SOURCE.history.value}`)).map((row) => [row.cr9ef_bookingref, row[BOOKINGS.id]]));
    if (PURGE_BOOKINGS) {
      const result = DRY ? {} : await pool([...have.values()], (id) => dv.delete(`${BOOKINGS.set}(${id})`));
      report("GuestBooking history rows deleted", have.size, result);
    } else {
      const currency = (await dv.get("transactioncurrencies?$select=transactioncurrencyid&$filter=isocurrencycode eq 'QAR'")).value[0]?.transactioncurrencyid;
      if (!currency) throw new Error("the QAR currency is missing in Customer Service (run scripts/d365-setup.js)");
      const live = new Set(demoGuests.map((g) => g.booking.confirmation));
      const stays = bookingHistory(checkIns, guests).filter((s) => !live.has(s.ref));
      const result = DRY ? {} : await pool(stays, async (s) => {
        const body = { ...bookingRow(s), "transactioncurrencyid@odata.bind": `/transactioncurrencies(${currency})`, ...(s.guest ? { [`${BOOKINGS.contact}@odata.bind`]: contactOf(s.guest) } : {}) };
        const id = have.get(s.ref);
        if (id) await dv.patch(`${BOOKINGS.set}(${id})`, body);
        else await dv.post(BOOKINGS.set, { ...body, overriddencreatedon: iso(new Date(s.arrival.getTime() - between(`${s.key}|lead`, 1, 60) * DAY_MS)) });
      });
      const created = stays.filter((s) => !have.has(s.ref)).length;
      report(`guest bookings (${created} new, ${stays.length - created} updated)`, stays.length, result);
    }
  }
}
console.log("\nDone.");
