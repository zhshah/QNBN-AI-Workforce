import { EventEmitter } from "node:events";
import path from "node:path";
import { config, showcaseOf } from "./config.js";
import { readJson, writeQueue } from "./store.js";

const FILE = path.join(import.meta.dirname, "..", "data", "clock.json");
// Just before the first time-based mission (overdue check-out at 12:30), so a demo starts calm.
const DEMO_START = 12 * 60 + 10;
const LAST_MINUTE = 23 * 60 + 59;
const hotelDate = () => new Intl.DateTimeFormat("en-CA", { timeZone: config.hotel.timeZone }).format(new Date());

export const hhmm = (minutes) => {
  const m = ((Math.round(minutes) % 1440) + 1440) % 1440;
  return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
};

/** Accepts "15:00", "3:00 PM", "3 pm" or "1500" and returns minutes after midnight, or null. */
export function parseTime(value) {
  const match = String(value ?? "").trim().toLowerCase().match(/^(\d{1,2})(?::?(\d{2}))?\s*(am|pm|a\.m\.|p\.m\.)?$/);
  if (!match) return null;
  let hours = Number(match[1]);
  const minutes = Number(match[2] ?? 0);
  if (match[3]?.startsWith("p") && hours < 12) hours += 12;
  if (match[3]?.startsWith("a") && hours === 12) hours = 0;
  return hours < 24 && minutes < 60 ? hours * 60 + minutes : null;
}

/** Live Doha time in minutes after midnight (with fractions), whatever the demo clock says. */
export function realMinutes() {
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone: config.hotel.timeZone, hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" }).formatToParts(new Date());
  const get = (type) => Number(parts.find((p) => p.type === type).value);
  return get("hour") * 60 + get("minute") + get("second") / 60;
}

/**
 * The hotel's operations clock. "live" follows Doha time; "demo" starts at a chosen time and runs on in real time,
 * so a presenter can jump to the moments the AI agents act (overdue check-out, late arrival). Also holds the AI
 * watch switch ("autopilot").
 */
class HotelClock extends EventEmitter {
  #state = { mode: "demo", anchor: DEMO_START, setAt: Date.now(), autopilot: true };
  #write = writeQueue(FILE, "clock");

  async load() {
    Object.assign(this.#state, (await readJson(FILE)) ?? {});
  }

  /** Minutes after midnight, with fractions (the demo clock stops at 23:59 so the date never rolls over). */
  exact() {
    if (this.#state.mode === "live") return realMinutes();
    return Math.min(LAST_MINUTE, this.#state.anchor + (Date.now() - this.#state.setAt) / 60_000);
  }

  minutes() {
    return Math.floor(this.exact());
  }

  hhmm() {
    return hhmm(this.minutes());
  }

  get autopilot() {
    return this.#state.autopilot;
  }

  /** A showcase day holds the AI watch (it starts nothing) and keeps the clock on live time through a demo reset. */
  get watchHeld() {
    return Boolean(showcaseOf(hotelDate()));
  }

  view() {
    // The demo clock's anchor lets a screen turn any past moment into the time the clock showed then.
    const demo = this.#state.mode === "demo";
    return { mode: this.#state.mode, minutes: this.exact(), time: this.hhmm(), at: Date.now(), anchor: demo ? this.#state.anchor : null, setAt: demo ? this.#state.setAt : null, timeZone: config.hotel.timeZone, autopilot: this.#state.autopilot, watchHeld: this.watchHeld };
  }

  set(minutes) {
    return this.#save({ mode: "demo", anchor: Math.max(0, Math.min(LAST_MINUTE, Math.round(minutes))), setAt: Date.now() });
  }

  advance(delta) {
    return this.set(this.minutes() + delta);
  }

  live() {
    return this.#save({ mode: "live", anchor: 0, setAt: Date.now() });
  }

  reset() {
    // A showcase day stays on live time and keeps the AI watch's setting (it is held all day anyway).
    if (this.watchHeld) return this.#save({ mode: "live", anchor: 0, setAt: Date.now() });
    return this.#save({ mode: "demo", anchor: DEMO_START, setAt: Date.now(), autopilot: true });
  }

  setAutopilot(enabled) {
    return this.#save({ autopilot: Boolean(enabled) });
  }

  async #save(patch) {
    Object.assign(this.#state, patch);
    await this.#write(JSON.stringify(this.#state));
    this.emit("change", this.view());
    return this.view();
  }
}

export const hotelClock = new HotelClock();
