// The hotel's reservation ledger: every booking in the tower apart from the featured demo guests (they live in the CRM),
// from 30 days ago to five weeks ahead. Generated night by night from a fixed start with seeded randomness, so the same
// nights always give the same bookings and extending the ledger never changes the ones already there; saved in
// data/reservations.json. Statuses are not stored: they follow the hotel date and the hotel clock. A showcase day
// (config.showcase) is sold out: one-night stays fill every room nobody has that night.
import { createHash } from "node:crypto";
import { EventEmitter } from "node:events";
import path from "node:path";
import { hotelClock } from "./clock.js";
import { config } from "./config.js";
import { hotelToday } from "./crm.js";
import { CHANNELS } from "./guestbooking.js";
import { buildSeedGuests, buildWaitlist, FLOORS_BY_TYPE, HOTEL_ROOMS, ROOMS_PER_FLOOR, roomNumberOf, roomsOfType } from "./seed-data.js";
import { readJson, writeQueue } from "./store.js";

const FILE = path.join(import.meta.dirname, "..", "data", "reservations.json");
const VERSION = 1;
const SEED = "al-thuraya-ledger";
// The simulation always starts three weeks before the 2026-09-01 epoch, so the epoch opens on a full house.
const START = "2026-08-11";
const EPOCH = "2026-09-01";
const MIN_END = "2026-10-31";
const DAYS_BACK = 30;
// Always covered: the 30-night forecast. Generated a few days further, so it is not rebuilt every day.
const DAYS_NEEDED = 31;
const DAYS_AHEAD = 35;
const FORECAST_NIGHTS = 30;

export const STATUSES = ["Reserved", "CheckedIn", "CheckedOut", "NoShow", "Cancelled"];

// ---- dates as day numbers ----
const DAY_MS = 86_400_000;
const dayNo = (date) => Math.round(Date.parse(`${date}T00:00:00Z`) / DAY_MS);
const dateOf = (n) => new Date(n * DAY_MS).toISOString().slice(0, 10);
export const addDays = (date, days) => dateOf(dayNo(date) + days);
// 0 = Sunday (1 January 1970 was a Thursday).
const weekday = (n) => (n + 4) % 7;
const later = (a, b) => (a > b ? a : b);
const hhmm = (minutes) => `${String(Math.floor(minutes / 60) % 24).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
const minutesOf = (time) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const pct = (x) => Math.round(x * 1000) / 10;
const sum = (list, f) => list.reduce((s, x) => s + f(x), 0);

// ---- seeded randomness: one sfc32 stream per key (sha256 of the key seeds it) ----
function stream(key) {
  const h = createHash("sha256").update(`${SEED}|${key}`).digest();
  let a = h.readInt32LE(0);
  let b = h.readInt32LE(4);
  let c = h.readInt32LE(8);
  let d = h.readInt32LE(12);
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
const pick = (r, list) => list[Math.floor(r() * list.length)];
const int = (r, lo, hi) => lo + Math.floor(r() * (hi - lo + 1));
const table = (object) => Object.assign(Object.entries(object), { total: Object.values(object).reduce((s, w) => s + w, 0) });
function weighted(r, entries) {
  let x = r() * entries.total;
  for (const [value, w] of entries) if ((x -= w) < 0) return value;
  return entries[entries.length - 1][0];
}

// ---- the tower ----
const TYPES = Object.keys(FLOORS_BY_TYPE);
// The featured demo guests' own rooms stay out of the ledger, so no room is ever booked twice.
const FEATURED = buildSeedGuests({ today: EPOCH, demoPhone: "" });
const FEATURED_ROOMS = new Set(FEATURED.map((g) => g.booking.roomNumber).filter(Boolean));
const FEATURED_NAMES = new Set([...FEATURED, ...buildWaitlist({ today: EPOCH, demoPhone: "" })].map((g) => `${g.firstName} ${g.lastName}`));
const ROOMS = TYPES.flatMap((type) => {
  const [lo, hi] = FLOORS_BY_TYPE[type];
  const list = [];
  for (let floor = lo; floor <= hi; floor++) {
    for (let index = 1; index <= ROOMS_PER_FLOOR; index++) {
      const number = roomNumberOf(floor, index);
      if (!FEATURED_ROOMS.has(number)) list.push({ number, type });
    }
  }
  return list;
});
const KEY = createHash("sha256").update(JSON.stringify([VERSION, START, ROOMS.map((r) => r.number), config.showcase])).digest("hex").slice(0, 16);
// Every room in the tower, the featured guests' included (a showcase night fills the ones nobody has).
const ALL_ROOMS = TYPES.flatMap((type) => {
  const [lo, hi] = FLOORS_BY_TYPE[type];
  return Array.from({ length: (hi - lo + 1) * ROOMS_PER_FLOOR }, (_, i) => ({ number: roomNumberOf(lo + Math.floor(i / ROOMS_PER_FLOOR), (i % ROOMS_PER_FLOOR) + 1), type }));
});
// A showcase night's extra stays number from here (400 a night), so every other booking keeps its own number.
const SHOWCASE_SEQ = 600_000;

// ---- demand ----
// Hotel occupancy target by weekday (Sunday to Saturday): business midweek, fuller Thursday to Saturday.
const BASE = [0.855, 0.86, 0.865, 0.87, 0.91, 0.92, 0.905];
// Each type's lean against the hotel's occupancy, Sunday to Wednesday and Thursday to Saturday.
const BIAS = {
  "Deluxe City View King": [0, -0.01],
  "Deluxe Sea View King": [0.03, 0.03],
  "Executive Club Room": [0.05, -0.04],
  "Family Suite": [-0.1, 0.05],
  "Junior Suite": [-0.03, 0.01],
  "Royal Suite": [-0.12, -0.06],
};
// Rooms of each type the ledger always leaves free, so the featured guests, the waitlist and walk-ins find one.
const MIN_FREE = { "Deluxe City View King": 3, "Deluxe Sea View King": 4, "Executive Club Room": 2, "Family Suite": 2, "Junior Suite": 2, "Royal Suite": 2 };
const NIGHTS = table({ 1: 20, 2: 30, 3: 25, 4: 12, 5: 6, 6: 4, 7: 3 });
const CHANNEL_MIX = table({ website: 22, app: 8, ota: 30, corporate: 18, agent: 10, phone: 7, walkin: 2, ai: 3 });
const TIERS = table({ Member: 50, Silver: 22, Gold: 18, Platinum: 10 });
const RATES = { "Deluxe City View King": [950, 1250], "Deluxe Sea View King": [1150, 1500], "Executive Club Room": [1450, 1850], "Family Suite": [2100, 2700], "Junior Suite": [2400, 3100], "Royal Suite": [6500, 9500] };
const ETA_HOURS = table({ 0: 0.6, 1: 0.5, 2: 0.5, 3: 0.4, 4: 0.3, 5: 0.4, 6: 0.6, 7: 0.8, 8: 1, 9: 1.1, 10: 1.2, 11: 1.4, 12: 1.8, 13: 2.4, 14: 3.4, 15: 3.8, 16: 3.6, 17: 3.2, 18: 2.9, 19: 2.6, 20: 2.3, 21: 1.9, 22: 1.5, 23: 1 });
const REQUESTS = [
  "High floor",
  "Quiet room away from the lift",
  "Extra pillows",
  "Feather-free pillows",
  "Baby cot in the room",
  "Connecting rooms for the family",
  "Airport pickup on arrival",
  "Anniversary cake and flowers on arrival",
  "Birthday surprise in the room",
  "Arriving after midnight: hold the room",
  "Early check-in if possible",
  "Late check-out if possible",
  "Prayer mat and Qibla direction",
  "Vegetarian breakfast",
  "Halal dining confirmed",
  "Twin beds",
];
const COMPANIES = ["QatarEnergy", "Qatar Airways", "Ooredoo", "QNB", "Qatar Foundation", "Ashghal", "Hamad Medical Corporation", "Commercial Bank", "Doha Bank", "Kahramaa", "Mowasalat", "Qatar Museums", "Msheireb Properties", "Qatar Free Zones Authority"];

// ---- the guests (fictional): first names by gender and family names, by nationality ----
const names = (m, f, last, feminine = false) => ({ m: m.split(" "), f: f.split(" "), last: last.split(" "), feminine });
const GULF_M = "Mohammed Abdullah Khalid Saud Faisal Hamad Nasser Rashid Sultan Jassim Ali Fahad Majid Salem Yousef Abdulaziz Mubarak Saif Ahmed Omar";
const GULF_F = "Noora Maryam Fatima Aisha Hessa Latifa Moza Reem Shaikha Alanoud Dana Sara Lulwa Hind Amna Asma";
const NAMES = {
  Qatar: names(GULF_M, GULF_F, "Al-Kuwari Al-Mohannadi Al-Sulaiti Al-Emadi Al-Marri Al-Kaabi Al-Hajri Al-Khulaifi Al-Sada Al-Mannai Al-Obaidli Al-Muftah Al-Ansari Al-Jaber Al-Dosari Al-Shahwani"),
  "Saudi Arabia": names(GULF_M, GULF_F, "Al-Ghamdi Al-Zahrani Al-Qahtani Al-Otaibi Al-Shehri Al-Harbi Al-Dossari Al-Mutairi Al-Shammari Al-Anazi Al-Juhani Al-Subaie"),
  "United Arab Emirates": names(GULF_M, GULF_F, "Al-Mansoori Al-Mazrouei Al-Suwaidi Al-Falasi Al-Ketbi Al-Shamsi Al-Hammadi Al-Blooshi Al-Zaabi Al-Marzooqi"),
  Kuwait: names(GULF_M, GULF_F, "Al-Enezi Al-Rashidi Al-Ajmi Al-Azmi Al-Mutawa Al-Kandari Al-Fadhli Al-Shatti"),
  Oman: names(GULF_M, GULF_F, "Al-Balushi Al-Harthy Al-Hinai Al-Rawahi Al-Kindi Al-Siyabi Al-Maamari Al-Farsi"),
  Bahrain: names(GULF_M, GULF_F, "Al-Doseri Al-Mahmood Al-Sayed Al-Aali Janahi Al-Binali Al-Asfoor Al-Hashimi"),
  Egypt: names("Ahmed Mohamed Mahmoud Mostafa Karim Omar Tarek Amr Hossam Sherif Youssef", "Nour Yasmin Mariam Salma Dina Heba Rania Mona Layla", "Hassan Mansour Farouk Abdelrahman El-Sayed Fawzy Saleh Nasr Gamal Shawky Hamdy Aziz"),
  Jordan: names("Zaid Omar Hamza Laith Rami Tareq Khaled Yazan", "Lina Rana Dana Hala Ruba Tala Rania", "Haddad Khoury Nasser Masri Obeidat Tamimi Zoubi Qudah Odeh"),
  "United Kingdom": names("James Oliver Thomas Harry William George Daniel Matthew Edward Charles Henry", "Emily Sophie Charlotte Olivia Hannah Lucy Grace Amelia Eleanor Isabel", "Smith Taylor Brown Wilson Evans Thompson Walker Hughes Roberts Clarke Bennett Harrison Wright Cooper Morgan"),
  "United States": names("Michael David Christopher Andrew Ryan Brian Jason Kevin Matthew Robert Jonathan", "Jennifer Jessica Ashley Sarah Megan Lauren Rachel Emily Katherine Nicole", "Johnson Williams Miller Davis Garcia Martinez Anderson Jackson Moore Lee Turner Parker Collins Reed"),
  India: names("Rahul Arjun Vikram Rohan Amit Sanjay Karthik Aditya Nikhil Suresh Ravi Anand", "Priya Ananya Kavya Neha Pooja Shreya Divya Meera Lakshmi Anjali", "Sharma Patel Reddy Nair Iyer Menon Gupta Singh Kumar Rao Pillai Desai Mehta Kapoor Joshi"),
  Pakistan: names("Ali Hassan Bilal Usman Imran Faisal Zain Hamza Omar", "Ayesha Sana Hira Mahnoor Zara Amna Maryam", "Khan Malik Qureshi Chaudhry Butt Siddiqui Sheikh Mirza Raza"),
  Germany: names("Lukas Felix Jonas Maximilian Stefan Tobias Michael Andreas Florian", "Anna Laura Julia Katharina Lena Sabine Hannah Johanna", "Müller Schmidt Schneider Fischer Weber Meyer Wagner Becker Hoffmann Koch Richter Klein Wolf"),
  France: names("Louis Hugo Lucas Antoine Julien Nicolas Pierre Thomas Mathieu", "Camille Léa Manon Chloé Inès Juliette Claire Margaux", "Martin Bernard Dubois Durand Lefebvre Moreau Laurent Girard Roux Fontaine Mercier"),
  Italy: names("Marco Luca Alessandro Matteo Giovanni Andrea Francesco Lorenzo", "Giulia Chiara Francesca Sofia Elena Martina Alessia", "Rossi Russo Ferrari Esposito Bianchi Romano Colombo Ricci Greco Marino"),
  Spain: names("Javier Carlos Pablo Alejandro Diego Sergio Daniel", "Lucía María Carmen Paula Elena Laura Marta", "García Fernández López Martínez Sánchez Pérez Gómez Ruiz Navarro"),
  China: names("Wei Hao Jun Lei Ming Tao Bo Jian Yong", "Mei Xin Yan Lin Jing Hui Ying Xiu", "Wang Li Zhang Liu Chen Yang Huang Zhao Wu Zhou"),
  Japan: names("Hiroshi Takashi Kenta Daisuke Haruto Ryo Shota Kenji", "Yui Aiko Haruka Sakura Naomi Emi Mai Yuki", "Suzuki Takahashi Watanabe Ito Yamamoto Nakamura Kobayashi Kato Sato Tanaka"),
  "South Korea": names("Min-jun Ji-hoon Seo-jun Hyun-woo Dong-hyun Jae-won Sung-min", "Ji-yeon Seo-yeon Min-ji Su-bin Ha-eun Eun-ji Ji-woo", "Kim Lee Park Choi Jung Kang Cho Yoon Han"),
  Russia: names("Alexei Dmitri Sergei Ivan Mikhail Nikolai Andrei Pavel", "Anastasia Ekaterina Olga Natalia Irina Svetlana Maria Elena", "Ivanov Petrov Smirnov Volkov Sokolov Kuznetsov Popov Lebedev Morozov Novikov", true),
  Philippines: names("Jose Mark Carlo Miguel Paolo Rafael Christian", "Maria Kristine Angelica Joanna Patricia Camille Bea", "Santos Reyes Cruz Bautista Garcia Mendoza Torres Villanueva Ramos Flores"),
  Australia: names("Jack Liam Noah Ethan Lachlan Cooper Mitchell Oliver", "Chloe Mia Isla Zoe Ruby Jessica Georgia Sophie", "Smith Jones Williams Brown Wilson Taylor Kelly Ryan Murphy Walsh"),
  Canada: names("Ethan Liam Nathan Owen Connor Benjamin Samuel", "Emma Olivia Ava Abigail Madison Claire Sophie", "Tremblay Roy Gagnon MacDonald Campbell Anderson Stewart Martin Bouchard"),
  Türkiye: names("Mehmet Mustafa Ahmet Emre Burak Can Murat Kerem", "Elif Zeynep Ayşe Merve Selin Defne Ece", "Yılmaz Kaya Demir Şahin Çelik Yıldız Aydın Öztürk Arslan"),
};
const NATIONALITIES = table({
  Qatar: 14,
  "Saudi Arabia": 9,
  "United Arab Emirates": 5,
  Kuwait: 4,
  Oman: 2,
  Bahrain: 2,
  Egypt: 3,
  Jordan: 2,
  "United Kingdom": 10,
  "United States": 7,
  India: 10,
  Pakistan: 3,
  Germany: 4,
  France: 3,
  Italy: 2,
  Spain: 2,
  China: 4,
  Japan: 2,
  "South Korea": 2,
  Russia: 2,
  Philippines: 2,
  Australia: 2,
  Canada: 2,
  Türkiye: 2,
});
const ARABIC = new Set(["Qatar", "Saudi Arabia", "United Arab Emirates", "Kuwait", "Oman", "Bahrain", "Egypt", "Jordan"]);
const ascii = (text) => text.replace(/ı/g, "i").replace(/ß/g, "ss").normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^A-Za-z]/g, "").toLowerCase();

function ratePlanOf(r, channel, roomType) {
  if (roomType === "Royal Suite") return "Suite inclusive";
  if (roomType === "Executive Club Room" || roomType === "Junior Suite") return "Club (breakfast and lounge access)";
  if (channel === "corporate") return "Corporate rate";
  if (channel === "app") return "App member rate";
  if (channel === "ota") return pick(r, ["Room only", "Bed & Breakfast", "Advance purchase (non-refundable)"]);
  return pick(r, ["Bed & Breakfast", "Bed & Breakfast", "Room only", "Half board"]);
}

/** One reservation: everything about the guest and the booking comes from its own stream, so it never changes. */
function reservation(seq, { kind, roomType, roomNumber, start, nights }) {
  const r = stream(`booking|${seq}`);
  const nationality = weighted(r, NATIONALITIES);
  const pool = NAMES[nationality];
  const female = r() < 0.42;
  const firstName = pick(r, female ? pool.f : pool.m);
  const surname = () => {
    const last = pick(r, pool.last);
    return female && pool.feminine ? `${last}a` : last;
  };
  let lastName = surname();
  for (let k = 0; k < 4 && FEATURED_NAMES.has(`${firstName} ${lastName}`); k++) lastName = surname();
  const title = r() < 0.05 ? "Dr." : female ? (r() < 0.55 ? "Ms." : "Mrs.") : "Mr.";
  const language = ARABIC.has(nationality) && r() < 0.75 ? "ar" : "en";
  const email = `${ascii(firstName)}.${ascii(lastName)}${r() < 0.3 ? int(r, 2, 98) : ""}@${r() < 0.6 ? "example.com" : "example.net"}`;
  const tier = weighted(r, TIERS);
  const loyaltyNumber = `TR-${int(r, 100000, 999999)}`;
  let channel = weighted(r, CHANNEL_MIX);
  // A walk-in is standing at the desk: it is never cancelled and never a no-show.
  if (channel === "walkin" && kind !== "stay") channel = "website";
  const company = channel === "corporate" ? pick(r, COMPANIES) : null;
  const ratePlan = ratePlanOf(r, channel, roomType);
  let adults = channel === "corporate" ? 1 : r() < 0.68 ? 2 : 1;
  let children = 0;
  if (roomType === "Family Suite") {
    adults = 2;
    children = r() < 0.55 ? 2 : 1;
  } else if (roomType === "Royal Suite") {
    adults = 2;
    children = r() < 0.3 ? int(r, 1, 2) : 0;
  } else if (roomType === "Junior Suite" && adults === 2 && r() < 0.25) children = 1;
  const [lo, hi] = RATES[roomType];
  let weekendNights = 0;
  for (let n = start; n < start + nights; n++) if (weekday(n) >= 4) weekendNights += 1;
  const nightlyRate = Math.round(((lo + (hi - lo) * r()) * (1 + (0.08 * weekendNights) / nights)) / 5) * 5;
  const roomRevenue = nightlyRate * nights;
  const extrasRevenue = Math.round((roomRevenue * 0.35 * r() ** 2) / 10) * 10;
  const eta = Number(weighted(r, ETA_HOURS)) * 60 + Math.floor(r() * 12) * 5;
  const departure = 7 * 60 + Math.round((330 * r() ** 0.7) / 5) * 5;
  const specialRequests = r() < 0.32 ? [...new Set([pick(r, REQUESTS), ...(r() < 0.3 ? [pick(r, REQUESTS)] : [])])] : [];
  const lead = channel === "walkin" ? 0 : 1 + Math.floor(59 * r() ** 1.7);
  const bookedAt = channel === "walkin" ? Math.max(0, eta - 25) : 7 * 60 + Math.floor(r() * 16 * 60);
  const row = {
    id: `R${100000 + seq}`,
    // A bijection of the sequence (7919 is prime to 900000): unique, but not in booking order.
    confirmation: `ATH-${100000 + ((seq * 7919 + 4111) % 900000)}`,
    kind,
    guest: { title, firstName, lastName, nationality, language, email, phone: null },
    loyalty: { tier, number: loyaltyNumber },
    company,
    channel,
    ratePlan,
    roomType,
    roomNumber,
    checkIn: dateOf(start),
    checkOut: dateOf(start + nights),
    nights,
    adults,
    children,
    nightlyRate,
    roomRevenue,
    extrasRevenue,
    total: roomRevenue + extrasRevenue,
    eta: hhmm(eta),
    departure: hhmm(departure),
    specialRequests,
    // Doha is UTC+3.
    createdAt: new Date((start - lead) * DAY_MS + (bookedAt - 180) * 60_000).toISOString(),
  };
  if (kind === "cancelled") row.cancelledOn = dateOf(start - int(r, 1, lead));
  return row;
}

/** How many rooms of each type the ledger sells on night `n`: the hotel's target spread over the types, within their caps. */
function targets(n, r, pool) {
  const day = weekday(n);
  const busy = day >= 4 ? 1 : 0;
  const hotel = clamp(BASE[day] + (r() - 0.5) * 0.024, 0.8, 0.95);
  const total = Math.min(Math.round(HOTEL_ROOMS * hotel), Math.floor(HOTEL_ROOMS * 0.95));
  const shares = TYPES.map((t) => roomsOfType(t) * clamp(hotel + BIAS[t][busy] + (r() - 0.5) * 0.04, 0.5, 1));
  const scale = total / shares.reduce((s, x) => s + x, 0);
  const cap = TYPES.map((t) => pool[t] - MIN_FREE[t]);
  const want = shares.map((s, i) => Math.min(cap[i], Math.floor(s * scale)));
  // The rooms left over go one at a time to the types furthest below their share that still have rooms.
  for (let rest = total - want.reduce((s, x) => s + x, 0); rest > 0; rest--) {
    let best = -1;
    for (let i = 0; i < TYPES.length; i++) if (want[i] < cap[i] && (best < 0 || shares[i] * scale - want[i] > shares[best] * scale - want[best])) best = i;
    if (best < 0) break;
    want[best] += 1;
  }
  return Object.fromEntries(TYPES.map((t, i) => [t, want[i]]));
}

/**
 * Every reservation from the fixed start up to `end`, night by night: the rooms that free up are sold again until the
 * night's target is met (a free room at random, a stay length from the mix), plus about 3% cancellations and 1.5%
 * no-shows on top (they hold no room). A night only depends on the nights before it, so a later `end` adds bookings
 * without changing any made before.
 */
export function generate(end) {
  const busyUntil = new Int32Array(ROOMS.length);
  const ofType = Object.fromEntries(TYPES.map((t) => [t, []]));
  ROOMS.forEach((room, i) => ofType[room.type].push(i));
  const pool = Object.fromEntries(TYPES.map((t) => [t, ofType[t].length]));
  const mix = table(pool);
  const rows = [];
  let seq = 0;
  for (let n = dayNo(START), last = dayNo(end); n <= last; n++) {
    const r = stream(`night|${dateOf(n)}`);
    const want = targets(n, r, pool);
    let arrivals = 0;
    for (const type of TYPES) {
      const free = ofType[type].filter((i) => busyUntil[i] <= n);
      for (let occupied = ofType[type].length - free.length; occupied < want[type] && free.length; occupied++) {
        const j = Math.floor(r() * free.length);
        const room = free[j];
        free[j] = free[free.length - 1];
        free.pop();
        const nights = Number(weighted(r, NIGHTS));
        busyUntil[room] = n + nights;
        rows.push(reservation(++seq, { kind: "stay", roomType: type, roomNumber: ROOMS[room].number, start: n, nights }));
        arrivals += 1;
      }
    }
    for (const [kind, share] of [["cancelled", 0.03], ["noshow", 0.015]]) {
      for (let k = Math.floor(arrivals * share + r()); k > 0; k--) rows.push(reservation(++seq, { kind, roomType: weighted(r, mix), roomNumber: null, start: n, nights: Number(weighted(r, NIGHTS)) }));
    }
  }
  for (const day of config.showcase) if (day.date >= START && day.date <= end) soldOut(rows, day);
  return rows;
}

/**
 * A showcase night, sold out: every room nobody has that night (in the ledger, or a featured guest as seeded for that
 * day) gets a one-night stay, so the nights around it keep their bookings; featured guests arriving without a room keep
 * one of their type free. Everyone arriving that day is in by half an hour before the window, and its no-shows cancelled
 * the day before.
 */
function soldOut(rows, { date, from }) {
  const n = dayNo(date);
  const taken = new Set(rows.filter((x) => x.kind === "stay" && x.checkIn <= date && date < x.checkOut).map((x) => x.roomNumber));
  const roomless = [];
  for (const g of buildSeedGuests({ today: date, demoPhone: "" })) {
    const b = g.booking;
    if (!(b.checkIn <= date && date < b.checkOut) || ["NoShow", "Cancelled"].includes(b.status)) continue;
    if (b.roomNumber) taken.add(b.roomNumber);
    else roomless.push(b);
  }
  // Each featured guest arriving without a room keeps one of its type free, for the whole stay where one is: the room
  // check-in gives them (the ledger's own rooms, never a featured guest's).
  const stays = new Map();
  for (const x of rows) if (x.kind === "stay") (stays.get(x.roomNumber) ?? stays.set(x.roomNumber, []).get(x.roomNumber)).push(x);
  const freeOn = (number, night) => !(stays.get(number) ?? []).some((x) => x.checkIn <= night && night < x.checkOut);
  const kept = new Set();
  for (const b of roomless) {
    const candidates = ROOMS.filter((room) => room.type === b.roomType && !taken.has(room.number) && !kept.has(room.number));
    const whole = candidates.find((room) => {
      for (let m = n + 1; m < dayNo(b.checkOut); m++) if (!freeOn(room.number, dateOf(m))) return false;
      return true;
    });
    const room = whole ?? candidates[0];
    if (room) kept.add(room.number);
  }
  let k = 0;
  for (const room of ALL_ROOMS) {
    if (taken.has(room.number) || kept.has(room.number)) continue;
    rows.push({ ...reservation(SHOWCASE_SEQ + (n - dayNo(START)) * 400 + k++, { kind: "stay", roomType: room.type, roomNumber: room.number, start: n, nights: 1 }), showcase: true });
  }
  // Arrival times climb towards the late morning, the last half an hour before the window.
  const latest = from - 30;
  const earliest = Math.min(6 * 60, latest - 60);
  for (const x of rows) {
    if (x.checkIn !== date) continue;
    if (x.kind === "noshow") Object.assign(x, { kind: "cancelled", cancelledOn: dateOf(n - 1) });
    if (x.kind !== "stay") continue;
    const r = stream(`showcase|${x.id}`);
    x.eta = hhmm(earliest + Math.floor(((latest - earliest) * Math.sqrt(r())) / 5) * 5);
  }
}

/**
 * A reservation's status at a hotel date and clock time (minutes after midnight). A hold from the hotel's operations
 * changes it: `in` / `out` move the arrival or departure to another minute of the day (1440 holds it all day), `noShow`.
 */
export function statusOf(r, today, now, hold = null) {
  if (hold?.noShow && r.checkIn <= today) return "NoShow";
  if (r.kind === "cancelled") return r.cancelledOn <= today ? "Cancelled" : "Reserved";
  if (r.kind === "noshow") return r.checkIn < today ? "NoShow" : "Reserved";
  if (r.checkOut < today) return "CheckedOut";
  if (r.checkOut === today) return now >= (hold?.out ?? minutesOf(r.departure)) ? "CheckedOut" : "CheckedIn";
  if (r.checkIn < today) return "CheckedIn";
  if (r.checkIn === today) return now >= (hold?.in ?? minutesOf(r.eta)) ? "CheckedIn" : "Reserved";
  return "Reserved";
}

/** The dates the ledger must cover on a hotel day. */
function coverageFor(today) {
  return { from: later(EPOCH, addDays(today, -DAYS_BACK)), needed: later(MIN_END, addDays(today, DAYS_NEEDED)), to: later(MIN_END, addDays(today, DAYS_AHEAD)) };
}

const fold = (text) => String(text ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
const fullName = (r) => `${r.guest.title} ${r.guest.firstName} ${r.guest.lastName}`;
export const SORTS = {
  checkIn: (r) => `${r.checkIn} ${r.eta}`,
  checkOut: (r) => `${r.checkOut} ${r.departure}`,
  name: (r) => fold(`${r.guest.lastName} ${r.guest.firstName}`),
  room: (r) => r.roomNumber ?? "~",
  total: (r) => r.total,
  createdAt: (r) => r.createdAt,
};
const EMPTY_NIGHT = Object.freeze({ byType: Object.freeze(Object.fromEntries(TYPES.map((t) => [t, 0]))), rooms: new Set(), numbers: Object.freeze([]), rows: Object.freeze([]) });

/** The ledger, indexed by night so occupancy and the day's numbers are quick to read. */
export class Reservations extends EventEmitter {
  #write;
  #file;
  #data = null;
  #byId = new Map();
  #byRef = new Map();
  #nights = new Map();
  #arrivals = new Map();
  #departures = new Map();
  #search = new WeakMap();
  #generation = 0;
  #stats = null;
  #holds = new Map();
  // A showcase night's extra stays by night: their rooms and counts by type (check-in and group holds may use them).
  #extra = new Map();

  constructor(file = FILE) {
    super();
    this.#file = file;
    this.#write = writeQueue(file, "reservations");
  }

  get coverage() {
    const d = this.#data;
    return d ? { from: d.from, to: d.to, reservations: d.reservations.length, generatedAt: d.generatedAt } : null;
  }

  /** Reads the saved ledger; builds it again when it is missing, from another version or does not cover today. */
  async load(today = hotelToday()) {
    const data = await readJson(this.#file);
    if (data?.version === VERSION && data.key === KEY && Array.isArray(data.reservations)) this.#use(data);
    return this.ensure(today);
  }

  /** Extends the ledger when it no longer reaches 30 days back and a month ahead of `today`; true when it changed. */
  async ensure(today = hotelToday()) {
    const { from, needed, to } = coverageFor(today);
    const d = this.#data;
    if (d && d.from <= from && d.to >= needed) return false;
    const started = Date.now();
    const rows = generate(to).filter((r) => r.checkOut >= from);
    this.#use({ version: VERSION, key: KEY, from, to, generatedAt: new Date().toISOString(), reservations: rows });
    await this.#write(JSON.stringify(this.#data));
    console.log(`[reservations] ledger ${from} to ${to}: ${rows.length} reservations (${Date.now() - started} ms)`);
    this.emit("change", this.coverage);
    return true;
  }

  #use(data) {
    this.#data = data;
    for (const map of [this.#byId, this.#byRef, this.#nights, this.#arrivals, this.#departures, this.#extra]) map.clear();
    const push = (map, key, row) => (map.get(key) ?? map.set(key, []).get(key)).push(row);
    for (const r of data.reservations) {
      this.#byId.set(r.id, r);
      this.#byRef.set(r.confirmation, r);
      push(this.#arrivals, r.checkIn, r);
      // A no-show's room-nights are back on sale.
      if (r.kind !== "stay" || this.#holds.get(r.id)?.noShow) continue;
      push(this.#departures, r.checkOut, r);
      for (let n = dayNo(r.checkIn), end = dayNo(r.checkOut); n < end; n++) {
        const date = dateOf(n);
        let night = this.#nights.get(date);
        if (!night) this.#nights.set(date, (night = { byType: Object.fromEntries(TYPES.map((t) => [t, 0])), rooms: new Set(), numbers: null, rows: [] }));
        night.byType[r.roomType] += 1;
        night.rooms.add(r.roomNumber);
        night.rows.push(r);
        if (r.showcase) {
          let extra = this.#extra.get(date);
          if (!extra) this.#extra.set(date, (extra = { byType: Object.fromEntries(TYPES.map((t) => [t, 0])), rooms: new Set() }));
          extra.byType[r.roomType] += 1;
          extra.rooms.add(r.roomNumber);
        }
      }
    }
    for (const night of this.#nights.values()) night.numbers = [...night.rooms].sort();
    this.#generation += 1;
    this.#stats = null;
  }

  #at() {
    return { today: hotelToday(), now: hotelClock.minutes() };
  }

  #view(r, today, now) {
    return { ...r, name: fullName(r), status: statusOf(r, today, now, this.#holds.get(r.id)) };
  }

  /**
   * The hotel's operations on ledger bookings (the autopilot's late arrivals, overdue check-outs and no-shows), by
   * reservation ID: { in, out, noShow } as statusOf takes them. Replaces the previous set; emits "change" when it differs.
   */
  setHolds(holds) {
    const next = new Map(Object.entries(holds ?? {}).filter(([id]) => this.#byId.has(id)));
    const key = (map) => JSON.stringify([...map].sort(([a], [b]) => (a < b ? -1 : 1)));
    if (key(next) === key(this.#holds)) return false;
    const noShows = (map) => [...map].filter(([, h]) => h.noShow).map(([id]) => id).sort().join();
    const rebuild = noShows(next) !== noShows(this.#holds);
    this.#holds = next;
    if (rebuild && this.#data) this.#use(this.#data);
    else {
      this.#generation += 1;
      this.#stats = null;
    }
    this.emit("change", this.coverage);
    return true;
  }

  /** One hotel date's stays as generated (no status): arriving, leaving and staying through (in house all day). */
  day(date) {
    return {
      arrivals: (this.#arrivals.get(date) ?? []).filter((r) => r.kind === "stay"),
      departures: [...(this.#departures.get(date) ?? [])],
      staying: this.occupancyByType(date).rows.filter((r) => r.checkIn < date),
    };
  }

  /** One reservation as generated (no status), by its ID or confirmation. */
  row(idOrConfirmation) {
    return this.#byId.get(idOrConfirmation) ?? this.#byRef.get(idOrConfirmation) ?? null;
  }

  /**
   * Rooms the ledger has occupied on a night: counts by type, the set of room numbers (and the same sorted) and the
   * stays. The featured demo guests are not in it.
   */
  occupancyByType(night) {
    return this.#nights.get(night) ?? EMPTY_NIGHT;
  }

  /** The rooms a showcase night's extra stays hold (they give way to a guest checking in). Empty on other nights. */
  extraRooms(night) {
    return this.#extra.get(night)?.rooms ?? EMPTY_NIGHT.rooms;
  }

  /** The night without a showcase night's extra stays: what the hotel had sold on its own (rooms a group may take). */
  firmOccupancyByType(night) {
    const all = this.occupancyByType(night);
    const extra = this.#extra.get(night);
    if (!extra) return all;
    return { byType: Object.fromEntries(TYPES.map((t) => [t, all.byType[t] - extra.byType[t]])), rooms: new Set([...all.rooms].filter((n) => !extra.rooms.has(n))), rows: all.rows.filter((r) => !r.showcase) };
  }

  /** One reservation by its ID (R123456) or confirmation (ATH-123456), with its status now. */
  get(idOrConfirmation, { today, now } = this.#at()) {
    const r = this.#byId.get(idOrConfirmation) ?? this.#byRef.get(idOrConfirmation);
    return r ? this.#view(r, today, now) : null;
  }

  /** Every reservation whose stay touches [from, to] (arriving by `to`, leaving on or after `from`), with its status. */
  overlapping(from, to, { today, now } = this.#at()) {
    return (this.#data?.reservations ?? []).filter((r) => r.checkOut >= from && r.checkIn <= to).map((r) => this.#view(r, today, now));
  }

  /** A page of reservations: stays touching [from, to], filtered and sorted ("-total" for descending). */
  list({ from, to, status, search, roomType, channel, limit = 100, offset = 0, sort = "checkIn" } = {}, { today, now } = this.#at()) {
    const needle = search ? fold(search).trim() : "";
    const haystack = (r) => {
      let text = this.#search.get(r);
      if (!text) this.#search.set(r, (text = fold([r.id, r.confirmation, r.guest.firstName, r.guest.lastName, r.guest.email, r.guest.nationality, r.company, r.roomNumber].filter(Boolean).join(" "))));
      return text;
    };
    let rows = (this.#data?.reservations ?? []).filter((r) => (!from || r.checkOut >= from) && (!to || r.checkIn <= to) && (!roomType || r.roomType === roomType) && (!channel || r.channel === channel) && (!needle || haystack(r).includes(needle)));
    rows = rows.map((r) => this.#view(r, today, now));
    if (status) rows = rows.filter((r) => r.status === status);
    const descending = sort.startsWith("-");
    const key = SORTS[sort.replace(/^-/, "")] ?? SORTS.checkIn;
    rows.sort((a, b) => {
      const x = key(a);
      const y = key(b);
      return (x < y ? -1 : x > y ? 1 : a.id < b.id ? -1 : 1) * (descending ? -1 : 1);
    });
    return { total: rows.length, rows: rows.slice(offset, offset + limit) };
  }

  /** The day in numbers: tonight, in house, arrivals and departures, revenue, the 30-night forecast and the guest mix. */
  stats(today = hotelToday(), now = hotelClock.minutes()) {
    const cacheKey = `${today}|${Math.floor(now)}|${this.#generation}`;
    if (this.#stats?.key === cacheKey) return this.#stats.value;
    const status = (r) => statusOf(r, today, now, this.#holds.get(r.id));
    const tonight = this.occupancyByType(today);
    const sold = tonight.rows.length;
    const roomRevenueToday = sum(tonight.rows, (r) => r.nightlyRate);
    const arrivals = (this.#arrivals.get(today) ?? []).filter((r) => status(r) !== "Cancelled");
    const departures = this.#departures.get(today) ?? [];
    const inHouse = [...tonight.rows, ...departures].filter((r) => status(r) === "CheckedIn");

    const monthStart = `${today.slice(0, 8)}01`;
    let mtdRevenue = 0;
    let mtdRoomNights = 0;
    let mtdNights = 0;
    for (let d = monthStart; d <= today; d = addDays(d, 1)) {
      const night = this.occupancyByType(d);
      mtdNights += 1;
      mtdRoomNights += night.rows.length;
      mtdRevenue += sum(night.rows, (r) => r.nightlyRate + r.extrasRevenue / r.nights);
    }

    const forecast = [];
    const channels = {};
    let roomNights = 0;
    for (let i = 0; i < FORECAST_NIGHTS; i++) {
      const night = addDays(today, i);
      const { rows } = this.occupancyByType(night);
      const arriving = (this.#arrivals.get(night) ?? []).filter((r) => status(r) !== "Cancelled").length;
      forecast.push({ night, sold: rows.length, occupancy: pct(rows.length / HOTEL_ROOMS), adr: rows.length ? Math.round(sum(rows, (r) => r.nightlyRate) / rows.length) : 0, arrivals: arriving });
      for (const r of rows) channels[r.channel] = (channels[r.channel] ?? 0) + 1;
      roomNights += rows.length;
    }

    const count = (rows, of) => rows.reduce((map, r) => map.set(of(r), (map.get(of(r)) ?? 0) + 1), new Map());
    const recent = [];
    for (let i = 0; i < 30; i++) recent.push(...(this.#arrivals.get(addDays(today, -i)) ?? []).filter((r) => r.kind === "stay"));
    const value = {
      date: today,
      rooms: HOTEL_ROOMS,
      coverage: this.coverage,
      tonight: {
        sold,
        occupancy: pct(sold / HOTEL_ROOMS),
        available: HOTEL_ROOMS - sold,
        byType: TYPES.map((roomType) => ({ roomType, rooms: roomsOfType(roomType), sold: tonight.byType[roomType], available: roomsOfType(roomType) - tonight.byType[roomType] })),
      },
      inHouse: inHouse.length,
      inHouseGuests: sum(inHouse, (r) => r.adults + r.children),
      arrivalsToday: arrivals.length,
      arrivedToday: arrivals.filter((r) => status(r) === "CheckedIn").length,
      departuresToday: departures.length,
      departedToday: departures.filter((r) => status(r) === "CheckedOut").length,
      adrToday: sold ? Math.round(roomRevenueToday / sold) : 0,
      revparToday: Math.round(roomRevenueToday / HOTEL_ROOMS),
      roomRevenueToday,
      revenueMtd: Math.round(mtdRevenue),
      occupancyMtd: pct(mtdRoomNights / (HOTEL_ROOMS * mtdNights)),
      forecast,
      byChannel: Object.entries(channels)
        .map(([channel, nights]) => ({ channel, label: CHANNELS[channel]?.label ?? channel, roomNights: nights, share: pct(nights / (roomNights || 1)) }))
        .sort((a, b) => b.roomNights - a.roomNights),
      byNationality: [...count(inHouse, (r) => r.guest.nationality)]
        .sort((a, b) => b[1] - a[1])
        .slice(0, 8)
        .map(([nationality, rooms]) => ({ nationality, rooms, share: pct(rooms / (inHouse.length || 1)) })),
      byTier: Object.fromEntries(TIERS.map(([tier]) => [tier, inHouse.filter((r) => r.loyalty.tier === tier).length])),
      vipArrivals: arrivals
        .filter((r) => ["Platinum", "Gold"].includes(r.loyalty.tier))
        .sort((a, b) => a.eta.localeCompare(b.eta))
        .map((r) => ({ id: r.id, confirmation: r.confirmation, name: fullName(r), tier: r.loyalty.tier, nationality: r.guest.nationality, company: r.company, roomType: r.roomType, roomNumber: r.roomNumber, eta: r.eta, nights: r.nights, status: status(r) })),
      lengthOfStayAvg: recent.length ? Math.round((sum(recent, (r) => r.nights) / recent.length) * 10) / 10 : 0,
    };
    this.#stats = { key: cacheKey, value };
    return value;
  }
}

export const reservations = new Reservations();
