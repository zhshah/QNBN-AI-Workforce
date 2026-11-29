import { config } from "../config.js";
import { zoneOffsetMinutes } from "../audit-log.js";

/**
 * The periods a report covers, in the organisation's time zone (Admin › Organisation): rolling ones (the last 24 hours,
 * 7, 30 or 90 days), calendar months (this month so far, last month) and a custom "from – to" of at most 400 days. Each
 * period carries the previous period of the same length, for the change shown beside each figure.
 */

export const HOUR = 3_600_000;
export const DAY = 24 * HOUR;
export const MAX_CUSTOM_DAYS = 400;

export const PERIODS = [
  { id: "24h", label: "Last 24 hours", ms: DAY },
  { id: "7d", label: "Last 7 days", ms: 7 * DAY },
  { id: "30d", label: "Last 30 days", ms: 30 * DAY },
  { id: "month", label: "This month" },
  { id: "last-month", label: "Last month" },
  { id: "90d", label: "Last 90 days", ms: 90 * DAY },
  { id: "custom", label: "From – to" },
];
const BY_ID = new Map(PERIODS.map((p) => [p.id, p]));
const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

const bad = (message) => Object.assign(new Error(message), { status: 400 });
const iso = (ms) => new Date(ms).toISOString();
const plural = (count, word, many = `${word}s`) => `${count.toLocaleString("en-US")} ${count === 1 ? word : many}`;

/** The organisation's time zone; one this runtime doesn't know reads as Asia/Qatar. */
export function zoneOf() {
  const zone = config.hotel?.timeZone || "Asia/Qatar";
  try {
    new Intl.DateTimeFormat("en-GB", { timeZone: zone });
    return zone;
  } catch {
    return "Asia/Qatar";
  }
}

/** A moment's wall clock in a time zone: { year, month, day, hour, minute, weekday (1 Monday … 7 Sunday) }. */
export function partsOf(ms, timeZone = zoneOf()) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-GB", { timeZone, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", weekday: "short" })
      .formatToParts(new Date(ms))
      .map((p) => [p.type, p.value]),
  );
  return { year: Number(parts.year), month: Number(parts.month), day: Number(parts.day), hour: Number(parts.hour) % 24, minute: Number(parts.minute), weekday: WEEKDAYS.indexOf(parts.weekday) + 1 };
}

/** The moment a wall-clock time happens in a time zone (a day or month past its end carries over, as Date.UTC does). */
export function zonedTime(year, month, day, hour = 0, minute = 0, timeZone = zoneOf()) {
  const wall = Date.UTC(year, month - 1, day, hour, minute);
  const first = wall - zoneOffsetMinutes(timeZone, wall) * 60_000;
  return wall - zoneOffsetMinutes(timeZone, first) * 60_000;
}

/** The start of the organisation's day a moment falls in. */
export function dayStart(ms, timeZone = zoneOf()) {
  const p = partsOf(ms, timeZone);
  return zonedTime(p.year, p.month, p.day, 0, 0, timeZone);
}

const format = (options) => (ms, timeZone = zoneOf()) => new Intl.DateTimeFormat("en-GB", { timeZone, ...options }).format(new Date(ms));
/** "28 Nov 2026, 14:05" */
export const dateTime = format({ day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
/** "28 Nov 14:05" */
export const shortDateTime = (ms, timeZone = zoneOf()) => format({ day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })(ms, timeZone).replace(",", "");
/** "28 Nov" */
export const dayLabel = format({ day: "numeric", month: "short" });
/** "14:05" */
export const clockOf = format({ hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
/** "November 2026" */
export const monthLabel = format({ month: "long", year: "numeric" });
/** "2026-11-28" (the organisation's day) */
export const isoDay = (ms, timeZone = zoneOf()) => new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(ms));

/** How long a period lasts, in words: hours up to two days, then days. */
export function spanWords(ms) {
  const hours = Math.round(ms / HOUR);
  return hours < 48 ? plural(hours, "hour") : plural(Math.round(ms / DAY), "day");
}

/**
 * The period a report covers: { id, label, from, to, timeZone, bucket, previous: { from, to, label } }. `input` is
 * { period, from, to } (from and to ISO, for "custom"); `to` later than now ends the period now.
 */
export function periodOf(input = {}, now = Date.now(), timeZone = zoneOf()) {
  const id = String(input.period ?? "") || "7d";
  const def = BY_ID.get(id);
  if (!def) throw bad(`Choose a period: ${PERIODS.map((p) => p.id).join(", ")}`);
  let from;
  let to = now;
  let label = def.label;
  if (def.ms) from = now - def.ms;
  else if (id === "month" || id === "last-month") {
    const p = partsOf(now, timeZone);
    const thisMonth = zonedTime(p.year, p.month, 1, 0, 0, timeZone);
    if (id === "month") {
      from = thisMonth;
      label = `This month (${monthLabel(now, timeZone)})`;
    } else {
      from = zonedTime(p.year, p.month - 1, 1, 0, 0, timeZone);
      to = thisMonth;
      label = `Last month (${monthLabel(from, timeZone)})`;
    }
  } else {
    const start = Date.parse(String(input.from ?? ""));
    const end = Date.parse(String(input.to ?? ""));
    if (!Number.isFinite(start) || !Number.isFinite(end)) throw bad("From – to: a start and an end, as dates and times");
    if (start >= now) throw bad("From – to: the period has to start before now");
    if (end <= start) throw bad("From – to: the end has to be after the start");
    from = start;
    to = Math.min(end, now);
    if (to - from > MAX_CUSTOM_DAYS * DAY) throw bad(`From – to: at most ${MAX_CUSTOM_DAYS} days`);
    label = `${dateTime(from, timeZone)} to ${dateTime(to, timeZone)}`;
  }
  const length = Math.max(0, to - from);
  return { id, label, from: iso(from), to: iso(to), timeZone, bucket: id === "24h" ? "hour" : "day", previous: { from: iso(from - length), to: iso(from), label: `the ${spanWords(length)} before` } };
}

/** A period in a sentence: "the last 7 days", "this month (November 2026)", "from 12 Nov 2026, 08:00 to 19 Nov 2026, 17:00". */
export function periodWords(period) {
  if (period.id === "custom") return `from ${period.label}`;
  if (period.id === "month" || period.id === "last-month") return `${period.label.charAt(0).toLowerCase()}${period.label.slice(1)}`;
  return `the ${period.label.toLowerCase()}`;
}
