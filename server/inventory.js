import { config } from "./config.js";
import { hotelToday } from "./crm.js";
import { reservations } from "./reservations.js";
import { buildWaitlist, FLOORS_BY_TYPE, HOTEL_ROOMS, roomsOfType, roomTypeOfRoom } from "./seed-data.js";
import { addDays } from "./playbooks/common.js";

/** Today's waitlist (static demo data plus the autopilot's callers; offers and bookings are tracked by the Front Office agent's missions). */
let extraWaitlist = () => [];
export const waitlist = () => [...buildWaitlist({ today: hotelToday(), demoPhone: config.demoGuestPhone }), ...extraWaitlist()];
/** Adds entries to the waitlist (the autopilot's callers for rooms its no-shows release). */
export const extendWaitlist = (source) => void (extraWaitlist = source);

/**
 * Rooms per type in the tower (the floors are in seed-data.js). `soldTonight` is kept for older readers: what is sold
 * comes from the reservation ledger (server/reservations.js) and the featured demo guests.
 */
export const INVENTORY = Object.fromEntries(Object.keys(FLOORS_BY_TYPE).map((type) => [type, { rooms: roomsOfType(type), soldTonight: null }]));

export const TOTAL_ROOMS = HOTEL_ROOMS;

/** A booking occupies a room on each night from check-in up to (not including) check-out, unless it is a no-show. */
export const occupiesNight = (booking, night) => booking.checkIn <= night && night < booking.checkOut && !["NoShow", "Cancelled"].includes(booking.status);

// Rooms missions hold (a stranded group's): sold for those nights until the mission is cancelled or rejected.
let holdsOf = () => [];
/** Registers the rooms held by missions: `fn(night)` returns [{ roomType, rooms }]. */
export const provideHolds = (fn) => void (holdsOf = fn);

/**
 * Rooms sold on a night: the reservation ledger plus the featured demo guests, counted by room number, so a demo guest in
 * a room the ledger also has replaces that stay; a demo guest without a room yet counts one. A guest in a room counts
 * against that room's own type. Never more than a type has. `firm: true` leaves out a showcase night's extra stays (what
 * the hotel had sold on its own: the rooms a stranded group may still take).
 */
export function nightOccupancy(guests, night, { firm = false } = {}) {
  const ledger = firm ? reservations.firmOccupancyByType(night) : reservations.occupancyByType(night);
  const sold = { ...ledger.byType };
  const rooms = new Set();
  for (const g of guests) {
    const b = g.booking;
    if (!INVENTORY[b?.roomType] || !occupiesNight(b, night)) continue;
    let type = b.roomType;
    if (b.roomNumber) {
      if (rooms.has(b.roomNumber)) continue;
      rooms.add(b.roomNumber);
      type = roomTypeOfRoom(b.roomNumber) ?? b.roomType;
      const replaced = ledger.rooms.has(b.roomNumber) ? roomTypeOfRoom(b.roomNumber) : null;
      if (replaced) sold[replaced] -= 1;
    }
    sold[type] += 1;
  }
  const held = {};
  for (const h of holdsOf(night)) if (INVENTORY[h.roomType]) held[h.roomType] = (held[h.roomType] ?? 0) + h.rooms;
  const byType = Object.entries(INVENTORY).map(([roomType, { rooms: total }]) => {
    const count = Math.min(total, Math.max(0, sold[roomType] + (held[roomType] ?? 0)));
    return { roomType, rooms: total, sold: count, available: total - count, held: held[roomType] ?? 0 };
  });
  const total = byType.reduce((n, t) => n + t.sold, 0);
  return { night, rooms: TOTAL_ROOMS, sold: total, available: TOTAL_ROOMS - total, occupancy: Math.round((total / TOTAL_ROOMS) * 1000) / 10, byType };
}

export function forecast(guests, today, nights = 7) {
  return Array.from({ length: nights }, (_, offset) => nightOccupancy(guests, addDays(today, offset)));
}

export const availableTonight = (guests, today, roomType) => nightOccupancy(guests, today).byType.find((t) => t.roomType === roomType)?.available ?? 0;
