import { EventEmitter } from "node:events";
import fs from "node:fs/promises";
import path from "node:path";
import { config } from "./config.js";
import { buildSeedGuests, ROOM_TYPES } from "./seed-data.js";
import { readJson, writeQueue } from "./store.js";

const DATA_DIR = path.join(import.meta.dirname, "..", "data");
const DATA_FILE = path.join(DATA_DIR, "crm.json");
export const RECORDINGS_DIR = path.join(DATA_DIR, "recordings");
const DATA_VERSION = 2;

export const hotelToday = () =>
  new Intl.DateTimeFormat("en-CA", { timeZone: config.hotel.timeZone }).format(new Date());

export const fullName = (guest) => `${guest.title} ${guest.firstName} ${guest.lastName}`.trim();

/** A guest the autopilot brought in from the reservation ledger for one of its signals (not a featured demo guest). */
export const isAutopilot = (guest) => guest?.source === "autopilot";

/** The next free featured-style id (G1018, G2002...): ledger guests (R100123) and other ids do not count. */
export const nextGuestNumber = (ids, floor) => Math.max(floor, ...[...ids].filter((id) => /^G\d+$/.test(id)).map((id) => Number(id.slice(1)))) + 1;

export function suggestedPurpose(guest, today = hotelToday()) {
  const { status, checkOut } = guest.booking;
  if (status === "CheckedOut") return "feedback";
  if (status === "CheckedIn") return checkOut <= today ? "checkout" : "checkin_followup";
  return "pre_arrival";
}

const withDerived = (guest) => ({ ...guest, fullName: fullName(guest), suggestedPurpose: suggestedPurpose(guest) });

class CrmStore extends EventEmitter {
  #guests = new Map();
  #conversations = new Map();
  #seededFor = null;
  #virtual = null;
  #write = writeQueue(DATA_FILE, "crm");

  /**
   * Records another module keeps ("rep:…", an edition's client representatives): `get` finds them, `update` changes a
   * copy (the CRM they live in is their own) and nothing is stored here.
   */
  useVirtual(resolve) {
    this.#virtual = resolve;
  }

  /** The hotel day the demo guests' bookings were built for (null for data saved before this was recorded). */
  get seededFor() {
    return this.#seededFor;
  }

  async load() {
    const data = await readJson(DATA_FILE);
    if (data?.version === DATA_VERSION) {
      for (const guest of data.guests) this.#guests.set(guest.id, guest);
      for (const conversation of data.conversations) this.#conversations.set(conversation.id, conversation);
      this.#seededFor = data.seededFor ?? null;
      return false;
    }
    await this.reset();
    return true;
  }

  async reset() {
    this.#guests.clear();
    this.#conversations.clear();
    await fs.rm(RECORDINGS_DIR, { recursive: true, force: true });
    await fs.mkdir(RECORDINGS_DIR, { recursive: true });
    this.#seed("Demo seed");
    await this.#persist();
    this.emit("reset");
  }

  /** A new hotel day: the demo guests' bookings start again from today; conversations, recordings and other guests stay. */
  async rollForward() {
    this.#seed("New hotel day");
    await this.#persist();
    this.emit("reset");
  }

  #seed(updatedBy) {
    const today = hotelToday();
    const now = new Date().toISOString();
    for (const guest of buildSeedGuests({ today, demoPhone: config.demoGuestPhone })) {
      this.#guests.set(guest.id, { ...guest, revision: 1, updatedAt: now, updatedBy });
    }
    this.#seededFor = today;
  }

  list() {
    return [...this.#guests.values()].map(withDerived);
  }

  get(id) {
    const guest = this.#guests.get(id);
    if (guest) return withDerived(guest);
    return this.#virtual && typeof id === "string" && id.includes(":") ? (this.#virtual(id) ?? null) : null;
  }

  async update(id, mutate, updatedBy) {
    const current = this.#guests.get(id);
    if (!current) {
      const kept = this.get(id);
      if (!kept) throw new Error(`Guest ${id} not found`);
      const copy = structuredClone(kept);
      mutate(copy);
      return copy;
    }
    const next = structuredClone(current);
    mutate(next);
    next.revision = current.revision + 1;
    next.updatedAt = new Date().toISOString();
    next.updatedBy = updatedBy;
    this.#guests.set(id, next);
    await this.#persist();
    const view = withDerived(next);
    this.emit("guest", view);
    return view;
  }

  /** Stores a complete guest record under its own id (designer customers keep their id across demo resets). */
  async put(record, updatedBy) {
    const current = this.#guests.get(record.id);
    const next = structuredClone(record);
    delete next.fullName;
    delete next.suggestedPurpose;
    Object.assign(next, { revision: (current?.revision ?? 0) + 1, updatedAt: new Date().toISOString(), updatedBy });
    this.#guests.set(next.id, next);
    await this.#persist();
    const view = withDerived(next);
    this.emit("guest", view);
    return view;
  }

  async remove(id) {
    if (!this.#guests.delete(id)) return false;
    await this.#persist();
    this.emit("removed", id);
    return true;
  }

  /** Removes several guests with one save (the autopilot's guests after their stay). */
  async removeMany(ids) {
    const gone = ids.filter((id) => this.#guests.delete(id));
    if (!gone.length) return [];
    await this.#persist();
    for (const id of gone) this.emit("removed", id);
    return gone;
  }

  /** Drops conversations that match (background missions' simulated calls after a few days); returns how many. */
  async pruneConversations(match) {
    let count = 0;
    for (const [id, c] of this.#conversations) if (match(c)) count += Number(this.#conversations.delete(id));
    if (count) await this.#persist();
    return count;
  }

  async add({ id = null, source = null, title, firstName, lastName, phone, language, roomType, checkIn, nights, adults, notes }) {
    const checkOutDate = new Date(`${checkIn}T00:00:00Z`);
    checkOutDate.setUTCDate(checkOutDate.getUTCDate() + nights);
    const guest = {
      id: id ?? `G${nextGuestNumber(this.#guests.keys(), 1000)}`,
      ...(source ? { source } : {}),
      title,
      firstName,
      lastName,
      phone,
      email: "",
      language,
      nationality: "",
      loyalty: { tier: "Member", number: `CR-${Math.floor(100000 + Math.random() * 899999)}`, points: 0 },
      preferences: [],
      notes,
      booking: {
        confirmation: `CGD-${Math.floor(60000 + Math.random() * 39999)}`,
        status: "Reserved",
        roomType,
        roomNumber: null,
        checkIn,
        checkOut: checkOutDate.toISOString().slice(0, 10),
        adults,
        children: 0,
        ratePlan: "Bed & Breakfast",
        nightlyRate: ROOM_TYPES[roomType],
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
      revision: 1,
      updatedAt: new Date().toISOString(),
      updatedBy: "Front desk",
    };
    this.#guests.set(guest.id, guest);
    await this.#persist();
    const view = withDerived(guest);
    this.emit("guest", view);
    return view;
  }

  listConversations() {
    return [...this.#conversations.values()].sort((a, b) => b.startedAt.localeCompare(a.startedAt));
  }

  getConversation(id) {
    return this.#conversations.get(id) ?? null;
  }

  async saveConversation(record) {
    this.#conversations.set(record.id, record);
    await this.#persist();
    this.emit("conversation", record);
    return record;
  }

  async updateConversation(id, mutate) {
    const current = this.#conversations.get(id);
    if (!current) return null;
    const next = structuredClone(current);
    mutate(next);
    return this.saveConversation(next);
  }

  #persist() {
    return this.#write(JSON.stringify({ version: DATA_VERSION, seededFor: this.#seededFor, guests: [...this.#guests.values()], conversations: [...this.#conversations.values()] }, null, 2));
  }
}

export const crm = new CrmStore();
