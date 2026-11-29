// Designer → Customers lists every guest in the CRM: the GuestBooking table in Dynamics 365 Customer Service (the system
// of record) when it is connected, otherwise the hotel's reservation ledger, which the app keeps in that table. The demo
// guests (the app's own guest records, edited in the Designer) are marked on their rows, and any other guest can be
// made a demo guest so the agents can reach them in a demo.
import { config } from "./config.js";
import { crmBookingForDemo, crmGuestDirectory } from "./crm-view.js";
import { crm, hotelToday, isAutopilot } from "./crm.js";
import { profileFromBooking } from "./customers.js";
import { designer } from "./designer.js";
import { CHANNELS } from "./guestbooking.js";
import { reservations, STATUSES } from "./reservations.js";

const LEDGER_PAGE = /^L(\d{1,6})$/;
const BOOKING_REF = /^(ATH-\d{6}|CGD-\d{5,6})$/;
// The demo number when none is configured: a fictional one, so a demo guest is always valid (the presenter sets theirs).
const FALLBACK_PHONE = "+14255550140";

const bad = (status, message) => Object.assign(new Error(message), { status, expose: true });
const short = (error) => String(error?.message ?? error).replace(/\s+/g, " ").slice(0, 160);

/** The demo guests by guest ID, and by the CRM booking each was made from. */
function demoGuests() {
  const byId = new Set();
  const byRef = new Map();
  for (const guest of crm.list()) {
    if (isAutopilot(guest)) continue;
    byId.add(guest.id);
    if (typeof guest.crmRef === "string" && guest.crmRef) byRef.set(guest.crmRef, guest.id);
  }
  return { byId, byRef };
}

const fromDynamics = (b) => ({ ref: b.ref, guestId: b.guestId, name: b.guest, tier: b.tier, nationality: b.nationality, status: b.statusKey, roomType: b.roomType, roomNumber: b.roomNumber, arrival: b.arrival, departure: b.departure, nights: b.nights, channel: b.channel, total: b.total, url: b.url });
const fromLedger = (r) => ({ ref: r.confirmation, guestId: r.id, name: r.name, tier: r.loyalty.tier, nationality: r.guest.nationality, status: r.status, roomType: r.roomType, roomNumber: r.roomNumber, arrival: r.checkIn, departure: r.checkOut, nights: r.nights, channel: CHANNELS[r.channel]?.label ?? r.channel, total: r.total, url: null });

function marked(result, rows) {
  const { byId, byRef } = demoGuests();
  return { ...result, rows: rows.map((row) => ({ ...row, demoId: byId.has(row.guestId) ? row.guestId : (byRef.get(row.ref) ?? null) })) };
}

/** The hotel's reservation ledger as the directory's source (Dynamics 365 not connected, or not answering). */
function ledgerPage(q, offset, note) {
  const text = (name) => (typeof q[name] === "string" && q[name] !== "" ? q[name] : undefined);
  const search = text("search");
  const status = text("status");
  if (search !== undefined && search.length > 60) throw bad(400, "search: up to 60 characters");
  if (status !== undefined && !STATUSES.includes(status)) throw bad(400, `status must be one of ${STATUSES.join(", ")}`);
  const top = text("top") === undefined ? 50 : Number(text("top"));
  if (!Number.isInteger(top) || top < 1 || top > 100) throw bad(400, "top must be a whole number from 1 to 100");
  const { total, rows } = reservations.list({ search: search?.trim() || undefined, status, sort: "name", limit: top, offset });
  const next = offset + rows.length < total ? `L${offset + rows.length}` : null;
  // Every ledger booking has a guest of its own.
  return marked({ source: "ledger", label: "Reservation ledger", note, total, guests: total, offset, next, listUrl: null, at: new Date().toISOString() }, rows.map(fromLedger));
}

/**
 * GET /api/designer/customers/crm: a page of every guest in the CRM, by name, with the matching bookings and distinct
 * guests counted. `page` continues a list (its token says which source it came from).
 */
export async function customerDirectory(q = {}) {
  const page = typeof q.page === "string" ? q.page : undefined;
  const ledger = page ? LEDGER_PAGE.exec(page) : null;
  if (ledger) return ledgerPage(q, Number(ledger[1]), null);
  let note = null;
  try {
    const { connected, reason, rows, ...rest } = await crmGuestDirectory(q);
    if (connected) return marked({ source: "dynamics", note: null, ...rest }, rows.map(fromDynamics));
    note = reason;
  } catch (error) {
    // A later page of Dynamics 365, or a request it refused, can't continue from the ledger.
    if (page || (error.expose && error.status < 500)) throw error;
    console.warn(`[designer] customers from Dynamics 365: ${short(error)}`);
    note = `Dynamics 365 could not answer (${short(error)})`;
  }
  return ledgerPage(q, 0, note);
}

/** A ledger reservation as profileFromBooking reads a booking. */
const ledgerBooking = (r) => ({ ref: r.confirmation, guestId: r.id, title: r.guest.title, firstName: r.guest.firstName, lastName: r.guest.lastName, email: r.guest.email, nationality: r.guest.nationality, language: r.guest.language, tier: r.loyalty.tier, status: r.status, channel: CHANNELS[r.channel]?.label ?? r.channel, company: r.company, roomType: r.roomType, roomNumber: r.roomNumber, checkIn: r.checkIn, checkOut: r.checkOut, nights: r.nights, adults: r.adults, children: r.children, ratePlan: r.ratePlan, eta: r.eta, requests: r.specialRequests });

/**
 * POST /api/designer/customers/from-crm: makes the guest of a CRM booking a demo guest (saved like any customer in
 * Azure SQL, with the presenter's demo number), or returns the demo guest already made from it.
 */
export async function makeDemoGuest(ref) {
  if (typeof ref !== "string" || !BOOKING_REF.test(ref)) throw bad(400, "Give the booking reference of the guest (ATH-… or CGD-…)");
  const { byId, byRef } = demoGuests();
  if (byRef.has(ref)) return { customer: designer.customer(byRef.get(ref)), existing: true };
  const row = reservations.get(ref);
  const booking = row
    ? ledgerBooking(row)
    : await crmBookingForDemo(ref).catch((error) => {
        throw error.status ? error : bad(502, `Dynamics 365 could not answer right now: ${short(error)}`);
      });
  // The booking of a demo guest: that guest is already in the demo.
  if (booking.guestId && byId.has(booking.guestId)) return { customer: designer.customer(booking.guestId), existing: true };
  const profile = profileFromBooking(booking, { today: hotelToday(), phone: config.demoGuestPhone || FALLBACK_PHONE });
  if (!profile.firstName || !profile.lastName) throw bad(422, `The guest on ${ref} has no first and last name the demo can use: add them as a new customer instead`);
  return { ...(await designer.saveCustomer(null, profile)), existing: false };
}
