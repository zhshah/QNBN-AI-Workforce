import { hhmm, parseTime } from "./clock.js";
import { FLOORS_BY_TYPE, ROOM_TYPES, ROOMS_PER_FLOOR, roomNumberOf } from "./seed-data.js";

export const TIERS = ["Member", "Silver", "Gold", "Platinum"];
export const TITLES = ["Mr.", "Ms.", "Mrs.", "Dr."];
export const STAY_STATUSES = ["Reserved", "CheckedIn", "CheckedOut"];

const PHONE = /^\+[1-9]\d{6,14}$/;
const EMAIL = /^[^\s@<>"',;]+@[^\s@<>"',;]+\.[^\s@<>"',;]{2,}$/;
const NAME = /^\p{L}[\p{L}\p{M} .'-]{0,59}$/u;
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const ROOM = /^\d{3,4}$/;
// The CRM booking a demo guest was made from (Designer → Customers): a ledger (ATH-) or Dynamics 365 (CGD-) reference.
const CRM_REF = /^(ATH-\d{6}|CGD-\d{5,6})$/;
const CONTROL = /[\u0000-\u0008\u000B-\u001F\u007F]/g;
// How the AI stand-in plays the guest: in designed scenarios, in the late-arrival and overdue check-out calls, and the
// chauffeur waiting at the airport when the late-arrival call adds him.
const REHEARSAL_TEXTS = ["persona", "lateArrival", "overdueCheckout", "chauffeur"];
const POINTS = { Member: 1200, Silver: 9500, Gold: 31000, Platinum: 185000 };

const line = (value, max) => String(value ?? "").replace(CONTROL, "").replace(/\s+/g, " ").trim().slice(0, max);
const para = (value, max) =>
  String(value ?? "")
    .replace(/\r\n?/g, "\n")
    .replace(CONTROL, "")
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
    .slice(0, max);
const addDays = (ymd, days) => {
  const date = new Date(`${ymd}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
};
const daysBetween = (from, to) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
const timeOf = (value) => {
  const minutes = parseTime(value);
  return minutes == null ? "" : hhmm(minutes);
};
const digits = (n) => String(Math.floor(10 ** (n - 1) + Math.random() * 9 * 10 ** (n - 1)));
const fleetFor = (party) => (party <= 3 ? ["Mercedes S-Class", 450] : party <= 6 ? ["Cadillac Escalade", 650] : ["Mercedes V-Class", 750]);
const isPickup = (r, dates) => r.service === "airport_transfer" && r.status !== "cancelled" && dates.includes(r.date);

/** The part of a guest the designer edits. Dates are days from today, so a saved demo works on any day. */
export function profileOf(guest, today) {
  const b = guest.booking;
  const pickup = (guest.reservations ?? []).find((r) => isPickup(r, [b.checkIn]));
  return {
    id: guest.id,
    title: guest.title,
    firstName: guest.firstName,
    lastName: guest.lastName,
    nationality: guest.nationality ?? "",
    phone: guest.phone,
    email: guest.email ?? "",
    deliverEmail: Boolean(guest.deliverTo),
    language: guest.language === "ar" ? "ar" : "en",
    tier: guest.loyalty?.tier ?? "Member",
    stay: {
      status: STAY_STATUSES.includes(b.status) ? b.status : "Reserved",
      checkIn: daysBetween(today, b.checkIn),
      nights: Math.max(1, daysBetween(b.checkIn, b.checkOut)),
      roomType: b.roomType,
      roomNumber: b.roomNumber ?? "",
      adults: b.adults ?? 1,
      children: b.children ?? 0,
    },
    arrival: { flight: b.arrival?.flight ?? "", eta: timeOf(b.arrival?.eta), confirmed: Boolean(b.arrival?.confirmed), landed: timeOf(b.arrival?.landed), pickup: Boolean(pickup), pickupTime: timeOf(pickup?.time) },
    notes: guest.notes ?? "",
    preferences: guest.preferences ?? [],
    rehearsal: { voice: guest.rehearsal?.voice ?? "", ...Object.fromEntries(REHEARSAL_TEXTS.map((key) => [key, guest.rehearsal?.[key] ?? ""])) },
    crmRef: typeof guest.crmRef === "string" ? guest.crmRef : "",
  };
}

/**
 * Normalises a customer from the designer; returns the profile and every problem found. With `stay: false` (the stay
 * is not being changed) the stay and arrival are not checked, so an odd booking left by a mission never blocks a new
 * phone number.
 */
export function checkProfile(input, voiceIds, { stay: checkStay = true } = {}) {
  const stay = input.stay ?? {};
  const arrival = input.arrival ?? {};
  const p = {
    title: TITLES.includes(input.title) ? input.title : "",
    firstName: line(input.firstName, 60),
    lastName: line(input.lastName, 60),
    nationality: line(input.nationality, 60),
    phone: line(input.phone, 24).replace(/[\s().-]/g, ""),
    email: line(input.email, 254),
    deliverEmail: input.deliverEmail === true,
    language: input.language === "ar" ? "ar" : "en",
    tier: TIERS.includes(input.tier) ? input.tier : "",
    stay: {
      status: STAY_STATUSES.includes(stay.status) ? stay.status : "",
      checkIn: Number(stay.checkIn),
      nights: Number(stay.nights),
      roomType: line(stay.roomType, 40),
      roomNumber: line(stay.roomNumber, 6),
      adults: Number(stay.adults),
      children: Number(stay.children ?? 0),
    },
    arrival: {
      flight: line(arrival.flight, 60),
      eta: line(arrival.eta, 5),
      confirmed: arrival.confirmed === true,
      landed: line(arrival.landed, 5),
      pickup: arrival.pickup === true,
      pickupTime: line(arrival.pickupTime, 5),
    },
    notes: para(input.notes, 300),
    preferences: (Array.isArray(input.preferences) ? input.preferences : String(input.preferences ?? "").split("\n"))
      .map((x) => line(x, 100))
      .filter(Boolean)
      .slice(0, 8),
    rehearsal: { voice: line(input.rehearsal?.voice, 64), ...Object.fromEntries(REHEARSAL_TEXTS.map((key) => [key, para(input.rehearsal?.[key], 800)])) },
    crmRef: typeof input.crmRef === "string" && CRM_REF.test(input.crmRef) ? input.crmRef : "",
  };
  const s = p.stay;
  const errors = [];
  if (!p.title) errors.push("Choose a title");
  if (!NAME.test(p.firstName)) errors.push("First name: letters only, up to 60 characters");
  if (!NAME.test(p.lastName)) errors.push("Last name: letters only, up to 60 characters");
  if (!PHONE.test(p.phone)) errors.push("Mobile number must be in international format, e.g. +97455512345");
  if (p.email && !EMAIL.test(p.email)) errors.push("Email address is not valid");
  if (p.deliverEmail && !p.email) errors.push("Add the email address the agents should send to");
  if (!p.tier) errors.push("Choose a loyalty tier");
  if (p.rehearsal.voice && !voiceIds.has(p.rehearsal.voice)) errors.push("Choose a stand-in voice from the list");
  if (!checkStay) return { profile: p, errors };
  if (!s.status) errors.push("Choose the stay status");
  if (!Number.isInteger(s.checkIn) || s.checkIn < -60 || s.checkIn > 365) errors.push("Check-in must be within 60 days before and a year after today");
  if (!Number.isInteger(s.nights) || s.nights < 1 || s.nights > 30) errors.push("Nights: 1 to 30");
  if (s.status === "Reserved" && s.checkIn < 0) errors.push("An arriving guest checks in today or later");
  if (s.status === "CheckedIn" && (s.checkIn > 0 || s.checkIn + s.nights < 0)) errors.push("An in-house guest checked in today or earlier and leaves today or later");
  if (s.status === "CheckedOut" && s.checkIn + s.nights > 0) errors.push("A checked-out guest left today or earlier");
  if (!ROOM_TYPES[s.roomType]) errors.push("Choose a room type");
  if (s.roomNumber && !ROOM.test(s.roomNumber)) errors.push("Room number: 3 or 4 digits");
  if (!Number.isInteger(s.adults) || s.adults < 1 || s.adults > 6) errors.push("Adults: 1 to 6");
  if (!Number.isInteger(s.children) || s.children < 0 || s.children > 4) errors.push("Children: 0 to 4");
  for (const [label, value] of [["Arrival time", p.arrival.eta], ["Landing time", p.arrival.landed], ["Pickup time", p.arrival.pickupTime]]) if (value && !HHMM.test(value)) errors.push(`${label} must be HH:MM`);
  if (p.arrival.pickup && !p.arrival.pickupTime && !p.arrival.eta) errors.push("Give the pickup time or the arrival time");
  return { profile: p, errors };
}

/**
 * Writes a profile onto a guest record. The stay (status, dates, room, arrival, pickup) is only applied when asked, so
 * changing a phone number never undoes what a mission did to the booking.
 */
export function applyProfile(guest, p, { stay, today, vendor }) {
  Object.assign(guest, {
    title: p.title,
    firstName: p.firstName,
    lastName: p.lastName,
    nationality: p.nationality,
    phone: p.phone,
    email: p.email,
    deliverTo: p.deliverEmail ? p.email : null,
    language: p.language,
    notes: p.notes,
    preferences: p.preferences,
  });
  guest.loyalty = { ...(guest.loyalty ?? { number: `CR-${digits(6)}`, points: POINTS[p.tier] }), tier: p.tier };
  const rehearsal = { ...(guest.rehearsal ?? {}) };
  for (const key of ["voice", ...REHEARSAL_TEXTS]) {
    if (p.rehearsal[key]) rehearsal[key] = p.rehearsal[key];
    else delete rehearsal[key];
  }
  if (Object.keys(rehearsal).length) guest.rehearsal = rehearsal;
  else delete guest.rehearsal;
  if (p.crmRef) guest.crmRef = p.crmRef;
  else delete guest.crmRef;
  if (!stay) return guest;

  const b = guest.booking;
  const s = p.stay;
  const before = b.checkIn;
  const checkIn = addDays(today, s.checkIn);
  const checkOut = addDays(checkIn, s.nights);
  // A new status or new dates start the stay afresh: what missions recorded about the old one no longer applies.
  const moved = b.status !== s.status || b.checkIn !== checkIn || b.checkOut !== checkOut;
  // A designed guest without a room number gets one on the top floor of the booked type.
  const floor = (FLOORS_BY_TYPE[s.roomType] ?? FLOORS_BY_TYPE["Deluxe City View King"])[1];
  const roomNumber = s.status === "Reserved" ? null : s.roomNumber || b.roomNumber || roomNumberOf(floor, (Number(guest.id.slice(1)) % ROOMS_PER_FLOOR) + 1);
  Object.assign(b, {
    status: s.status,
    roomType: s.roomType,
    roomNumber,
    checkIn,
    checkOut,
    adults: s.adults,
    children: s.children,
    nightlyRate: b.roomType === s.roomType && b.nightlyRate ? b.nightlyRate : ROOM_TYPES[s.roomType],
    arrival: { ...b.arrival, flight: p.arrival.flight || null, eta: p.arrival.eta || null, confirmed: p.arrival.confirmed, landed: p.arrival.landed || null },
  });
  if (moved) {
    Object.assign(b, { checkInConfirmed: s.status !== "Reserved", earlyCheckIn: null, lateCheckout: null });
    delete b.noShow;
    delete b.lateArrival;
  }

  // Room charges for the nights already stayed, so the bill looks lived-in. Nights that already have a charge keep it;
  // room charges outside the (possibly new) dates go.
  guest.folio.charges = guest.folio.charges.filter((c) => c.source !== "Designer" && !(c.category === "room" && (c.date < checkIn || c.date >= checkOut)));
  const charged = new Set(guest.folio.charges.filter((c) => c.category === "room").map((c) => c.date));
  for (let day = checkIn; day < checkOut && day < today && s.status !== "Reserved"; day = addDays(day, 1)) {
    if (!charged.has(day)) guest.folio.charges.push({ id: `F-${digits(6)}`, date: day, description: "Room charge", amount: b.nightlyRate, category: "room", source: "Designer" });
  }

  // The partner pickup that meets the flight: with it, the late-arrival mission can add the chauffeur to the call.
  const existing = guest.reservations.find((r) => isPickup(r, [before, checkIn]));
  if (p.arrival.pickup && s.status === "Reserved") {
    const party = s.adults + s.children;
    const [vehicle, price] = fleetFor(party);
    const time = p.arrival.pickupTime || p.arrival.eta;
    if (existing) Object.assign(existing, { date: checkIn, time, partySize: party });
    else guest.reservations.push({ id: `B-${digits(6)}`, service: "airport_transfer", venue: vendor, date: checkIn, time, vehicle, partySize: party, price, status: "confirmed", source: "Designer", vendorReference: `PLL-${digits(4)}`, notes: "Meet at arrivals with a name sign" });
  } else if (existing) {
    guest.reservations = guest.reservations.filter((r) => r !== existing);
  }
  return guest;
}

/** A new guest record from a designer profile. */
export function buildGuest(id, p, { today, vendor }) {
  const guest = {
    id,
    loyalty: { tier: p.tier, number: `CR-${digits(6)}`, points: POINTS[p.tier] },
    booking: {
      confirmation: `CGD-${digits(5)}`,
      status: "Reserved",
      roomType: p.stay.roomType,
      roomNumber: null,
      checkIn: today,
      checkOut: addDays(today, 1),
      adults: 1,
      children: 0,
      ratePlan: "Bed & Breakfast",
      nightlyRate: ROOM_TYPES[p.stay.roomType],
      currency: "QAR",
      arrival: { flight: null, eta: null, confirmed: false },
      guarantee: "Credit card on file",
      earlyCheckIn: null,
      lateCheckout: null,
      checkInConfirmed: false,
    },
    requests: [],
    reservations: [],
    folio: { charges: [], payments: [] },
    tasks: [],
    stays: [],
  };
  return applyProfile(guest, p, { stay: true, today, vendor });
}

const wholeIn = (value, lo, hi, fallback) => {
  const n = Math.round(Number(value));
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : fallback;
};

/**
 * A demo guest made from a booking in the CRM (Designer → Customers): the guest's name, nationality, language, tier,
 * email and requests, and the same stay when the editor can show it (arriving within a year, in house now, or left in
 * the last 60 days); any other stay becomes one arriving today. The mobile is the presenter's demo number. So that no
 * call starts on its own, an arrival today has no arrival time and an in-house guest leaving today stays one more night:
 * the AI watch only notices them once the presenter sets that up in the editor.
 */
export function profileFromBooking(src, { today, phone }) {
  const name = (value) => {
    const text = line(value, 60);
    return NAME.test(text) ? text : "";
  };
  // A booking with only the full name: the title comes off the front, then the first word is the first name.
  const words = line(src.fullName, 120).replace(/^(Mr|Ms|Mrs|Dr)\.?\s+/i, "").split(" ");
  const firstName = name(src.firstName) || name(words[0]);
  const lastName = name(src.lastName) || name(words.slice(1).join(" "));
  let nights = wholeIn(src.nights ?? (src.checkIn && src.checkOut ? daysBetween(src.checkIn, src.checkOut) : null), 1, 30, 2);
  const from = src.checkIn ? daysBetween(today, src.checkIn) : null;
  const room = ROOM.test(String(src.roomNumber ?? "")) ? src.roomNumber : "";
  const notes = [];
  let stay = null;
  if (from != null && src.status === "Reserved" && from >= 0 && from <= 365) stay = { status: "Reserved", checkIn: from, roomNumber: "" };
  else if (from != null && src.status === "CheckedIn" && from <= 0 && from + nights >= 0 && (from + nights > 0 || nights < 30)) {
    stay = { status: "CheckedIn", checkIn: from, roomNumber: room };
    if (from + nights === 0) {
      nights += 1;
      notes.push("Demo stay: leaves tomorrow.");
    }
  } else if (from != null && src.status === "CheckedOut" && from >= -60 && from + nights <= 0) stay = { status: "CheckedOut", checkIn: from, roomNumber: room };
  if (!stay) {
    stay = { status: "Reserved", checkIn: 0, roomNumber: "" };
    notes.push("Demo stay: arriving today.");
  }
  const eta = stay.status === "Reserved" && stay.checkIn > 0 && HHMM.test(String(src.eta ?? "")) ? src.eta : "";
  const channel = line(src.channel, 40);
  notes.unshift(`${channel ? `${channel} booking` : "Booking"} ${src.ref} in the CRM${src.company ? ` for ${line(src.company, 60)}` : ""}${src.ratePlan ? `, ${line(src.ratePlan, 60)}` : ""}.`);
  return {
    title: TITLES.includes(src.title) ? src.title : "Mr.",
    firstName,
    lastName,
    nationality: line(src.nationality, 60),
    phone,
    email: EMAIL.test(String(src.email ?? "")) ? src.email : "",
    deliverEmail: false,
    language: src.language === "ar" ? "ar" : "en",
    tier: TIERS.includes(src.tier) ? src.tier : "Member",
    stay: { ...stay, nights, roomType: ROOM_TYPES[src.roomType] ? src.roomType : Object.keys(ROOM_TYPES)[0], adults: wholeIn(src.adults, 1, 6, 1), children: wholeIn(src.children, 0, 4, 0) },
    arrival: { flight: "", eta, confirmed: false, landed: "", pickup: false, pickupTime: "" },
    notes: notes.join(" ").slice(0, 300),
    preferences: [...new Set((src.requests ?? []).map((x) => line(x, 100)).filter(Boolean))].slice(0, 8),
    rehearsal: {},
    crmRef: src.ref,
  };
}
