import path from "node:path";
import { config } from "./config.js";
import { crm, fullName, isAutopilot } from "./crm.js";
import { readJson, writeQueue } from "./store.js";

/**
 * Channel identity: who is writing to the hotel. A message from the mobile number or email address on a guest's booking
 * is that guest, verified and authorised to act on their own stay. A sender the hotel does not know proves who they are
 * with the booking reference and the last name (both): the app then remembers that number or address for the stay.
 */
const FILE = path.join(import.meta.dirname, "..", "data", "channel-identity.json");
const DAY = 86_400_000;
// Failed verifications a sender may make per hour before the agents stop trying (booking references are short).
const MAX_FAILURES = 5;

const digits = (value) => String(value ?? "").replace(/\D/g, "");
const address = (value) => String(value ?? "").trim().toLowerCase();
const compact = (value) => String(value ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");
// Typed names: accents, case, spaces, hyphens and a leading "Al"/"El" do not matter (Al-Suwaidi = Suwaidi).
const nameKey = (value) =>
  String(value ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z]/g, "")
    .replace(/^(al|el)(?=[a-z]{3})/, "");

const HOW = {
  known_number: (via) => `known ${via === "whatsapp" ? "WhatsApp number" : "mobile number"}`,
  known_email: () => "known email address",
  booking_reference: () => "booking reference and last name",
};

const guests = () => crm.list().filter((g) => !isAutopilot(g));

/** The verified identity a channel shows: who, how, and the words the console uses. */
export function verifiedIdentity(guest, how, via) {
  const by = HOW[how](via);
  return { verified: true, guestId: guest.id, guestName: fullName(guest), how, label: `${by} of ${fullName(guest)}`, at: new Date().toISOString() };
}

/**
 * The one guest a number belongs to. The demo's number is on several demo bookings: the presenter's own booking owns it
 * (the face check-in guest), else the one booking that gave a real email address.
 */
export function ownerOfPhone(phone) {
  const key = digits(phone);
  const matches = key ? guests().filter((g) => digits(g.phone) === key) : [];
  if (matches.length <= 1) return { guest: matches[0] ?? null, candidates: matches.length };
  const presenter = matches.find((g) => g.id === config.faceCheckIn.guestId);
  const real = matches.filter((g) => g.deliverTo);
  return { guest: presenter ?? (real.length === 1 ? real[0] : null), candidates: matches.length };
}

class ChannelIdentity {
  #bindings = [];
  #failures = new Map();
  #write = writeQueue(FILE, "identity");

  async load() {
    const data = await readJson(FILE);
    this.#bindings = (data?.bindings ?? []).filter((b) => Date.parse(b.until) > Date.now());
  }

  /** Who writes from this phone (WhatsApp or SMS): { guest, identity, candidates }. */
  forPhone(phone, via = "sms") {
    const { guest, candidates } = ownerOfPhone(phone);
    if (guest) return { guest, identity: verifiedIdentity(guest, "known_number", via), candidates };
    const bound = this.#bound("phone", digits(phone));
    return bound ? { guest: bound.guest, identity: verifiedIdentity(bound.guest, "booking_reference", via), candidates } : { guest: null, identity: null, candidates };
  }

  /** Who writes from this email address: the one guest with it on their booking, or one who verified it. */
  forEmail(value) {
    const key = address(value);
    const matches = key ? guests().filter((g) => [g.email, g.deliverTo].some((e) => address(e) === key)) : [];
    if (matches.length === 1) return { guest: matches[0], identity: verifiedIdentity(matches[0], "known_email", "email"), candidates: 1 };
    const bound = matches.length ? null : this.#bound("email", key);
    return bound ? { guest: bound.guest, identity: verifiedIdentity(bound.guest, "booking_reference", "email"), candidates: 0 } : { guest: null, identity: null, candidates: matches.length };
  }

  /**
   * A sender proves who they are with the booking reference and the last name (both). The number or address is then
   * remembered for that guest until the day after check-out. Returns { guest, identity } or { reason }.
   */
  async verify({ kind, value, via, reference, lastName }) {
    const key = kind === "email" ? address(value) : digits(value);
    const ref = compact(reference);
    const last = nameKey(lastName);
    if (!ref || !last) return { reason: "details" };
    const tries = (this.#failures.get(key) ?? []).filter((at) => Date.now() - at < 60 * 60_000);
    if (tries.length >= MAX_FAILURES) return { reason: "locked" };
    const guest = guests().find((g) => compact(g.booking.confirmation) === ref && nameKey(g.lastName) === last);
    if (!guest) {
      this.#failures.set(key, [...tries, Date.now()]);
      return { reason: "no_match" };
    }
    this.#failures.delete(key);
    const own = kind === "email" ? [guest.email, guest.deliverTo].some((e) => address(e) === key) : digits(guest.phone) === key;
    if (key && !own) {
      const until = new Date(Date.parse(`${guest.booking.checkOut}T23:59:59Z`) + DAY).toISOString();
      this.#bindings = [...this.#bindings.filter((b) => !(b.kind === kind && b.value === key)), { kind, value: key, guestId: guest.id, at: new Date().toISOString(), until }];
      await this.#persist();
    }
    return { guest, identity: verifiedIdentity(guest, own ? (kind === "email" ? "known_email" : "known_number") : "booking_reference", via ?? kind) };
  }

  #bound(kind, key) {
    const b = key ? this.#bindings.find((x) => x.kind === kind && x.value === key && Date.parse(x.until) > Date.now()) : null;
    const guest = b ? crm.get(b.guestId) : null;
    return guest ? { ...b, guest } : null;
  }

  #persist() {
    return this.#write(JSON.stringify({ version: 1, bindings: this.#bindings }, null, 2));
  }
}

export const channelIdentity = new ChannelIdentity();
