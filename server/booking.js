import { createHash, randomBytes } from "node:crypto";
import { hotelToday } from "./crm.js";
import { ROOM_TYPES } from "./seed-data.js";

export const VENUES = {
  restaurant: {
    "The Pearl Grill": { open: "18:30", close: "22:30", step: 30, peak: ["20:00", "20:30"], maxParty: 10 },
    "Saffron Lounge": { open: "19:00", close: "23:00", step: 30, peak: ["20:30"], maxParty: 8 },
    "Al Bahr": { open: "06:30", close: "10:00", step: 30, peak: [], maxParty: 12 },
  },
  spa: {
    "Sidra Spa": {
      open: "09:00",
      close: "21:00",
      step: 60,
      peak: ["17:00", "18:00"],
      treatments: {
        "Signature massage (60 min)": 550,
        "Traditional hammam (45 min)": 380,
        "Hydrating facial (60 min)": 480,
        "Couples massage (60 min)": 1050,
      },
    },
  },
  airport_transfer: { vehicles: { sedan: 180, suv: 350 } },
};

const addDays = (iso, days) => {
  const date = new Date(`${iso}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
};
const toMinutes = (hhmm) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3));
const toHhmm = (minutes) => `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
const nightsBetween = (from, to) => Math.round((new Date(to) - new Date(from)) / 86_400_000);

export function normalizeDate(value) {
  const text = String(value ?? "").trim().toLowerCase();
  const today = hotelToday();
  if (!text || text === "today" || text === "tonight") return today;
  if (text === "tomorrow") return addDays(today, 1);
  return /^\d{4}-\d{2}-\d{2}$/.test(text) ? text : null;
}

// Deterministic "is this slot already taken?" so the demo behaves the same every time.
function taken(key, peak) {
  const roll = createHash("sha256").update(key).digest()[0] / 255;
  return roll < (peak ? 0.85 : 0.3);
}

function slots({ open, close, step }) {
  const list = [];
  for (let m = toMinutes(open); m <= toMinutes(close); m += step) list.push(toHhmm(m));
  return list;
}

function slotAvailability(service, venue, date, time) {
  const info = VENUES[service][venue];
  const all = slots(info);
  const free = all.filter((slot) => !taken(`${service}|${venue}|${date}|${slot}`, info.peak.includes(slot)));
  if (!time) return { available: free.length > 0, requested: null, alternatives: free.slice(0, 6) };
  const ok = free.includes(time);
  const nearest = free
    .map((slot) => ({ slot, distance: Math.abs(toMinutes(slot) - toMinutes(time)) }))
    .sort((a, b) => a.distance - b.distance)
    .slice(0, 3)
    .map((item) => item.slot)
    .sort();
  return { available: ok, requested: time, alternatives: ok ? [] : nearest, withinHours: all.includes(time) };
}

const upgradeOptions = (booking) =>
  Object.entries(ROOM_TYPES)
    .filter(([name, rate]) => rate > booking.nightlyRate && name !== booking.roomType)
    .filter(([name]) => !taken(`upgrade|${name}|${booking.checkIn}`, false))
    .map(([name, rate]) => ({
      roomType: name,
      extraPerNight: rate - booking.nightlyRate,
      extraTotal: (rate - booking.nightlyRate) * nightsBetween(booking.checkIn, booking.checkOut),
    }));

/** Returns availability plus price information; never changes data. */
export function checkAvailability(guest, args) {
  const { service } = args;
  const date = normalizeDate(args.date);
  const time = args.time ?? null;
  const b = guest.booking;
  const existing = (guest.reservations ?? []).find((r) => r.service === service && r.date === date && r.time === time && r.status !== "cancelled");
  if (existing && time) return { service, date, requested: time, available: false, alreadyBooked: `The guest already has this: ${describeReservation(existing)}` };

  switch (service) {
    case "restaurant": {
      const venue = args.venue in VENUES.restaurant ? args.venue : "The Pearl Grill";
      if (!date) return { error: "date must be YYYY-MM-DD" };
      const party = Number(args.party_size ?? 2);
      if (party > VENUES.restaurant[venue].maxParty) return { available: false, reason: `Parties over ${VENUES.restaurant[venue].maxParty} need the events team.` };
      return { service, venue, date, partySize: party, ...slotAvailability(service, venue, date, time) };
    }
    case "spa": {
      if (!date) return { error: "date must be YYYY-MM-DD" };
      const treatments = VENUES.spa["Sidra Spa"].treatments;
      const treatment = args.treatment in treatments ? args.treatment : "Signature massage (60 min)";
      return { service, venue: "Sidra Spa", date, treatment, price: treatments[treatment], ...slotAvailability(service, "Sidra Spa", date, time) };
    }
    case "airport_transfer": {
      if (!date || !time) return { error: "date and time are required" };
      const vehicle = args.vehicle === "suv" ? "suv" : "sedan";
      return { service, date, time, vehicle, price: VENUES.airport_transfer.vehicles[vehicle], available: true, note: "Chauffeur meets the guest with a name sign and tracks the flight." };
    }
    case "room_upgrade": {
      const options = upgradeOptions(b);
      const wanted = args.room_type ? options.find((o) => o.roomType === args.room_type) : null;
      return { service, currentRoom: b.roomType, stay: `${b.checkIn} to ${b.checkOut}`, available: args.room_type ? Boolean(wanted) : options.length > 0, requested: wanted ?? args.room_type ?? null, options: options.slice(0, 3) };
    }
    case "stay_extension": {
      const newCheckOut = normalizeDate(args.new_check_out);
      if (!newCheckOut || newCheckOut <= b.checkOut) return { error: `new_check_out must be a date after ${b.checkOut}` };
      const extraNights = nightsBetween(b.checkOut, newCheckOut);
      const available = !taken(`extend|${b.roomType}|${b.checkOut}|${extraNights}`, false);
      return { service, currentCheckOut: b.checkOut, newCheckOut, extraNights, pricePerNight: b.nightlyRate, extraTotal: extraNights * b.nightlyRate, available };
    }
    default:
      return { error: `Unknown service ${service}` };
  }
}

/** Books a service after the guest agreed; mutates the (cloned) guest record and returns the result. */
export function makeReservation(guest, args) {
  const check = checkAvailability(guest, args);
  if (check.error) return { ok: false, error: check.error };
  if (!check.available) return { ok: false, error: check.alreadyBooked ?? "Not available", alternatives: check.alternatives ?? check.options ?? [] };
  const b = guest.booking;
  const id = `B-${randomBytes(3).toString("hex")}`;
  const base = { id, service: args.service, status: "confirmed", source: "AI agent", createdAt: new Date().toISOString(), notes: args.notes ?? null };

  if (args.service === "room_upgrade") {
    const option = check.requested;
    if (!option?.roomType) return { ok: false, error: "room_type is required", options: check.options };
    b.modifications = [...(b.modifications ?? []), { ...base, type: "Room upgrade", from: b.roomType, to: option.roomType, extraTotal: option.extraTotal }];
    b.roomType = option.roomType;
    b.nightlyRate = ROOM_TYPES[option.roomType];
    return { ok: true, confirmation: id, summary: `Upgraded to ${option.roomType} for QAR ${option.extraPerNight} more per night (QAR ${option.extraTotal} total).` };
  }
  if (args.service === "stay_extension") {
    b.modifications = [...(b.modifications ?? []), { ...base, type: "Stay extension", from: b.checkOut, to: check.newCheckOut, extraTotal: check.extraTotal }];
    b.checkOut = check.newCheckOut;
    return { ok: true, confirmation: id, summary: `Stay extended to ${check.newCheckOut} (${check.extraNights} extra night(s), QAR ${check.extraTotal}).` };
  }
  if (!check.requested && args.service !== "airport_transfer") return { ok: false, error: "time is required", alternatives: check.alternatives };

  const entry = {
    ...base,
    venue: check.venue ?? "Hamad International Airport",
    date: check.date,
    time: check.requested ?? check.time,
    partySize: check.partySize,
    treatment: check.treatment,
    vehicle: check.vehicle,
    price: check.price ?? null,
  };
  guest.reservations = [...(guest.reservations ?? []), entry];
  if (entry.price) {
    guest.folio.charges.push({ id: `F-${randomBytes(3).toString("hex")}`, date: entry.date, description: `${entry.treatment ?? `Airport transfer (${entry.vehicle})`} - reserved`, amount: entry.price, category: args.service, pending: true });
  }
  return { ok: true, confirmation: id, reservation: entry };
}

export function describeReservation(r) {
  const what = { restaurant: `table for ${r.partySize ?? 2} at ${r.venue}`, spa: `${r.treatment} at Sidra Spa`, airport_transfer: `${r.vehicle ?? "sedan"} airport transfer` }[r.service] ?? r.service;
  return `(${r.status}) ${what} on ${r.date} at ${r.time}${r.price ? `, QAR ${r.price}` : ""}${r.notes ? ` - ${r.notes}` : ""}`;
}

export function folioSummary(guest) {
  const charges = guest.folio?.charges ?? [];
  const payments = guest.folio?.payments ?? [];
  const posted = charges.filter((c) => !c.pending);
  const total = posted.reduce((sum, c) => sum + c.amount, 0);
  const paid = payments.reduce((sum, p) => sum + p.amount, 0);
  return {
    currency: guest.booking.currency,
    charges: posted.map(({ date, description, amount }) => ({ date, description, amount })),
    pendingCharges: charges.filter((c) => c.pending).map(({ date, description, amount }) => ({ date, description, amount })),
    totalCharges: total,
    paid,
    balanceDue: Math.max(0, total - paid),
  };
}
