import path from "node:path";
import { EventEmitter } from "node:events";
import { randomBytes } from "node:crypto";
import { readJson, writeQueue } from "./store.js";
import { config } from "./config.js";
import { hotelClock } from "./clock.js";
import { crm, hotelToday } from "./crm.js";
import { nightOccupancy } from "./inventory.js";
import { ROOM_TYPES } from "./seed-data.js";
import { agentAccess, limitText } from "./agent-access.js";
import { AGENTS } from "./personas.js";

/**
 * Room rates: the best available rate (BAR) each room type sells at on each night (its rack rate in seed-data.js, with a
 * demand adjustment from the night's forecast occupancy and a weekend uplift), the changes agents made (a room type on
 * some nights, or one guest's booking) with who asked and who approved, and the policy an agent's change is checked
 * against: its own limit (Access management › AI agents) and a floor per room type.
 */

const FILE = path.join(import.meta.dirname, "..", "data", "rates.json");
const MAX_CHANGES = 300;
export const MAX_NIGHTS = 14;
// Nothing extra below 55% booked, up to +30% at 95% and over; Thursday, Friday and Saturday nights +8% (as the ledger prices them).
const DEMAND = { from: 0.55, span: 0.4, max: 0.3 };
const WEEKEND = 0.08;
// Below 80% of the rack rate an agent always asks a person; under half or above three times it nobody sets it here.
export const FLOOR_SHARE = 0.8;
const MIN_SHARE = 0.5;
const MAX_SHARE = 3;
const DAY_MS = 86_400_000;

export const ROOM_TYPE_NAMES = Object.keys(ROOM_TYPES);
const addDays = (ymd, days) => new Date(Date.parse(`${ymd}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);
const weekday = (ymd) => new Date(`${ymd}T12:00:00Z`).getUTCDay();
const round10 = (n) => Math.round(n / 10) * 10;
const round1 = (n) => Math.round(n * 10) / 10;
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const newId = (prefix) => `${prefix}-${randomBytes(3).toString("hex").toUpperCase()}`;
const qar = (n) => `QAR ${Math.round(n).toLocaleString("en-US")}`;
const clip = (value, max) => String(value ?? "").replace(/\s+/g, " ").trim().slice(0, max);
export const dayLabel = (ymd) => new Date(`${ymd}T12:00:00Z`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
export const floorOf = (roomType) => round10(ROOM_TYPES[roomType] * FLOOR_SHARE);
/** What can be set for a room type at all (half to three times its rack rate): outside it, nobody sets it here. */
export const rateBounds = (roomType) => ({ min: round10(ROOM_TYPES[roomType] * MIN_SHARE), max: round10(ROOM_TYPES[roomType] * MAX_SHARE) });
/** "a" or "an" before a percentage said aloud ("an 8% cut", "an 11% rise", "a 14% cut"). */
export const article = (n) => {
  const whole = String(Math.floor(Math.abs(n)));
  return whole.startsWith("8") || whole === "11" || whole === "18" ? "an" : "a";
};

/** "tonight" or "Mon 12 Oct", and "Mon 12 – Wed 14 Oct" for several nights. */
export function nightsText(nights, today = hotelToday()) {
  if (!nights.length) return "";
  const one = (n) => (n === today ? "tonight" : n === addDays(today, 1) ? "tomorrow night" : dayLabel(n));
  return nights.length === 1 ? one(nights[0]) : `${one(nights[0])} to ${one(nights.at(-1))} (${nights.length} nights)`;
}

const WORDS = [
  [/city/i, "Deluxe City View King"],
  [/sea/i, "Deluxe Sea View King"],
  [/club|executive/i, "Executive Club Room"],
  [/family/i, "Family Suite"],
  [/junior/i, "Junior Suite"],
  [/royal|presidential/i, "Royal Suite"],
];

/** A room type from its name or the words people use ("sea view", "the royal suite"); null when unclear. */
export function roomTypeOf(text) {
  const t = clip(text, 80).toLowerCase();
  if (!t) return null;
  const exact = ROOM_TYPE_NAMES.find((name) => name.toLowerCase() === t);
  if (exact) return exact;
  const hits = WORDS.filter(([pattern]) => pattern.test(t)).map(([, name]) => name);
  return hits.length === 1 ? hits[0] : null;
}

/** The nights from a start (today, tonight, tomorrow or YYYY-MM-DD) and a count: { nights } or { error }. */
export function nightsFrom(date, count = 1) {
  const today = hotelToday();
  const text = clip(date, 20).toLowerCase();
  const start = !text || text === "today" || text === "tonight" ? today : text === "tomorrow" ? addDays(today, 1) : /^\d{4}-\d{2}-\d{2}$/.test(text) && !Number.isNaN(Date.parse(`${text}T00:00:00Z`)) ? text : null;
  if (!start) return { error: "Give the first night as today, tomorrow or YYYY-MM-DD" };
  if (start < today) return { error: `${dayLabel(start)} has passed: rates can change from tonight on` };
  if (start > addDays(today, 34)) return { error: "Rates can change up to five weeks ahead" };
  const n = Math.round(Number(count) || 1);
  if (n < 1 || n > MAX_NIGHTS) return { error: `From 1 to ${MAX_NIGHTS} nights at a time` };
  return { nights: Array.from({ length: n }, (_, i) => addDays(start, i)) };
}

class Rates extends EventEmitter {
  #changes = [];
  #write = writeQueue(FILE, "rates");

  async load() {
    const data = await readJson(FILE);
    if (data?.version === 1) this.#changes = data.changes ?? [];
  }

  #save() {
    this.#write(JSON.stringify({ version: 1, changes: this.#changes }, null, 1));
    this.emit("change");
  }

  async reset() {
    this.#changes = [];
    this.#save();
  }

  /** The latest room-type change that sets this night's rate, if any. */
  #overrideFor(roomType, night) {
    return this.#changes.find((c) => c.kind === "type" && c.roomType === roomType && c.nights.includes(night)) ?? null;
  }

  /** One room type on some nights: the BAR, the rate it sells at (a change wins), and how full the night is. */
  quote(roomType, nights, guests = crm.list()) {
    const base = ROOM_TYPES[roomType];
    return nights.map((night) => {
      const t = nightOccupancy(guests, night).byType.find((x) => x.roomType === roomType);
      const share = t.rooms ? t.sold / t.rooms : 0;
      const demand = clamp((share - DEMAND.from) / DEMAND.span, 0, 1) * DEMAND.max;
      const weekend = [4, 5, 6].includes(weekday(night)) ? WEEKEND : 0;
      const bar = round10(base * (1 + demand + weekend));
      const o = this.#overrideFor(roomType, night);
      return {
        night,
        label: dayLabel(night),
        roomType,
        base,
        demandPct: Math.round(demand * 100),
        weekend: weekend > 0,
        bar,
        rate: o?.rate ?? bar,
        changed: o ? { id: o.id, rate: o.rate, before: o.before?.[night] ?? bar, agent: o.agent, agentName: o.agentName, requestedBy: o.requestedBy?.name ?? null, approvedBy: o.approvedBy?.name ?? null, via: o.approvedBy?.via ?? null, clock: o.clock, at: o.at, missionId: o.missionId } : null,
        sold: t.sold,
        rooms: t.rooms,
        unsold: t.available,
        occupancy: Math.round(share * 1000) / 10,
      };
    });
  }

  /** The rate an agent set for a room type on a night (a change in force), or null: the agents' new bookings take it. */
  changedRate(roomType, night = hotelToday()) {
    return this.#overrideFor(roomType, night)?.rate ?? null;
  }

  /**
   * What the policy says about `agent` setting `rate`: the change against the current rate (the largest change over the
   * nights), the agent's own limit, the floor, and whether a person must approve it. A booking's change compares with
   * the booking's rate. Never changes anything.
   */
  policy(agent, { roomType, nights, rate, booking = null }) {
    const base = ROOM_TYPES[roomType];
    const quotes = booking ? null : this.quote(roomType, nights);
    const currents = booking ? [booking.nightlyRate] : quotes.map((q) => q.rate);
    const changes = currents.map((c) => (rate - c) / c);
    const largest = changes.reduce((a, b) => (Math.abs(b) > Math.abs(a) ? b : a), 0);
    const changePct = round1(largest * 100);
    const floor = floorOf(roomType);
    const min = round10(base * MIN_SHARE);
    const max = round10(base * MAX_SHARE);
    const verdict = agentAccess.decide(agent, "rate.change", { amount: Math.abs(changePct) });
    const limit = agentAccess.profile(agent)?.ops["rate.change"]?.limit ?? null;
    const belowFloor = rate < floor;
    const name = AGENTS[agent]?.name ?? agent;
    const reasons = [];
    if (verdict.mode === "ask") reasons.push(limit != null && Math.abs(changePct) > limit ? `${article(changePct)} ${Math.abs(changePct)}% ${changePct < 0 ? "cut" : "rise"} is above ${name}'s ${limitText("rate.change", limit)} limit` : `${name} asks a person before any rate change`);
    if (belowFloor) reasons.push(`${qar(rate)} is below the ${qar(floor)} floor for a ${roomType}`);
    const current = Math.round(currents.reduce((s, c) => s + c, 0) / currents.length);
    const unsold = quotes ? quotes.reduce((s, q) => s + q.unsold, 0) : 0;
    return {
      roomType,
      nights,
      nightsText: nightsText(nights),
      booking: booking ? { guestId: booking.guestId, guestName: booking.guestName, ref: booking.confirmation } : null,
      quotes,
      current,
      rate,
      changePct,
      direction: changePct < 0 ? "cut" : changePct > 0 ? "rise" : "same",
      limitPct: limit,
      floor,
      belowFloor,
      mode: verdict.mode,
      notPermitted: verdict.mode === "deny",
      refused: rate < min || rate > max ? `${qar(rate)} is outside what can be set for a ${roomType} here (${qar(min)} to ${qar(max)})` : rate === current && !belowFloor ? `It is already ${qar(rate)}` : null,
      needsApproval: verdict.mode === "ask" || belowFloor,
      reasons,
      impact: booking
        ? { stay: (rate - booking.nightlyRate) * booking.nights, nights: booking.nights }
        : { unsold, perNight: quotes.map((q) => ({ night: q.night, sold: q.sold, rooms: q.rooms, unsold: q.unsold, occupancy: q.occupancy })), atStake: quotes.reduce((s, q) => s + q.unsold * (rate - q.rate), 0), perExtraRoom: rate },
    };
  }

  /** A room type's rate on some nights, set (new bookings get it; bookings already made keep theirs). */
  applyType({ roomType, nights, rate, agent, requestedBy, approvedBy = null, missionId = null, reason = null, policy = "within" }) {
    const before = Object.fromEntries(this.quote(roomType, nights).map((q) => [q.night, q.rate]));
    const change = { id: newId("RT"), kind: "type", roomType, nights: [...nights], rate, before, agent, agentName: AGENTS[agent]?.name ?? agent, requestedBy, approvedBy, missionId, reason: clip(reason, 200) || null, policy, at: new Date().toISOString(), clock: hotelClock.hhmm() };
    this.#changes = [change, ...this.#changes].slice(0, MAX_CHANGES);
    this.#save();
    return change;
  }

  /** One guest's booking moved to a new nightly rate (the stay's value follows). */
  async applyBooking({ guestId, rate, agent, requestedBy, approvedBy = null, missionId = null, reason = null, policy = "within" }) {
    const guest = crm.get(guestId);
    if (!guest?.booking) throw Object.assign(new Error("That booking is no longer in the hotel's records"), { status: 404 });
    const before = guest.booking.nightlyRate;
    await crm.update(
      guestId,
      (g) => {
        g.booking.modifications = [...(g.booking.modifications ?? []), { id: newId("B"), type: "Rate change", from: before, to: rate, source: "AI agent", agent, approvedBy: approvedBy?.name ?? null, missionId, createdAt: new Date().toISOString() }];
        g.booking.nightlyRate = rate;
      },
      `${AGENTS[agent]?.name ?? agent} (rate change)`,
    );
    const b = guest.booking;
    const change = { id: newId("RT"), kind: "booking", roomType: b.roomType, nights: [], guestId, guestName: guest.fullName, ref: b.confirmation, stay: { checkIn: b.checkIn, checkOut: b.checkOut }, rate, before: { booking: before }, agent, agentName: AGENTS[agent]?.name ?? agent, requestedBy, approvedBy, missionId, reason: clip(reason, 200) || null, policy, at: new Date().toISOString(), clock: hotelClock.hhmm() };
    this.#changes = [change, ...this.#changes].slice(0, MAX_CHANGES);
    this.#save();
    return change;
  }

  changes() {
    return [...this.#changes];
  }

  /** Tonight's rates for the front office board, the changes that still apply and the approvals they wait for. */
  board(pending = []) {
    const today = hotelToday();
    const guests = crm.list();
    const types = ROOM_TYPE_NAMES.map((roomType) => {
      const [q] = this.quote(roomType, [today], guests);
      return { ...q, floor: floorOf(roomType), waiting: pending.filter((p) => p.roomType === roomType && (p.nights ?? []).includes(today)).length };
    });
    const live = this.#changes.filter((c) => (c.kind === "booking" ? c.stay.checkOut > today : c.nights.some((n) => n >= today)));
    return {
      night: today,
      label: dayLabel(today),
      types,
      changes: live.slice(0, 8).map((c) => ({ ...c, nightsText: c.kind === "type" ? nightsText(c.nights.filter((n) => n >= today), today) : null })),
      changedToday: this.#changes.filter((c) => new Intl.DateTimeFormat("en-CA", { timeZone: config.hotel.timeZone }).format(new Date(c.at)) === today).length,
      pending,
      policy: { floorShare: FLOOR_SHARE, demand: `Up to +${DEMAND.max * 100}% as a room type fills (from ${DEMAND.from * 100}% booked); Thursday to Saturday nights +${WEEKEND * 100}%` },
    };
  }
}

export const rates = new Rates();
