// Times for cases (server/cases.js) in the organisation's time zone (Admin › Organisation, config.hotel.timeZone): a
// local day and clock time as an instant, the next moment inside working hours (chases wait for it), and due times
// in words for the messages parties read ("Thu 27 Nov, 18:00").
import { config } from "./config.js";

export const MINUTE = 60_000;
export const HOUR = 3_600_000;
export const DAY = 86_400_000;
export const WEEKDAYS = [
  { value: "sun", label: "Sunday" },
  { value: "mon", label: "Monday" },
  { value: "tue", label: "Tuesday" },
  { value: "wed", label: "Wednesday" },
  { value: "thu", label: "Thursday" },
  { value: "fri", label: "Friday" },
  { value: "sat", label: "Saturday" },
];
export const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;

export const zoneOf = () => config.hotel?.timeZone || "UTC";
const formats = new Map();
function partsFormat(timeZone) {
  if (!formats.has(timeZone)) formats.set(timeZone, new Intl.DateTimeFormat("en-GB", { timeZone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" }));
  return formats.get(timeZone);
}

/** The local date and time of an instant: { y, m, d, minutes (after midnight), weekday (0 = Sunday) }. */
export function localParts(ms, timeZone = zoneOf()) {
  const p = Object.fromEntries(partsFormat(timeZone).formatToParts(new Date(ms)).filter((x) => x.type !== "literal").map((x) => [x.type, Number(x.value)]));
  const hour = p.hour === 24 ? 0 : p.hour;
  return { y: p.year, m: p.month, d: p.day, minutes: hour * 60 + p.minute, seconds: p.second, weekday: new Date(Date.UTC(p.year, p.month - 1, p.day)).getUTCDay() };
}

/** How far the zone's clock is ahead of UTC at an instant, in milliseconds. */
function offsetAt(ms, timeZone) {
  const p = localParts(ms, timeZone);
  const asUtc = Date.UTC(p.y, p.m - 1, p.d, Math.floor(p.minutes / 60), p.minutes % 60, p.seconds);
  return asUtc - Math.floor(ms / 1000) * 1000;
}

/** The instant a local date and clock time names (minutes after midnight), in the zone. */
export function zonedTime(y, m, d, minutes, timeZone = zoneOf()) {
  const guess = Date.UTC(y, m - 1, d, Math.floor(minutes / 60), minutes % 60);
  const first = offsetAt(guess, timeZone);
  let at = guess - first;
  const second = offsetAt(at, timeZone);
  if (second !== first) at = guess - second;
  return at;
}

/** The local date after `days` days ({ y, m, d }). */
export function addDays({ y, m, d }, days) {
  const t = new Date(Date.UTC(y, m - 1, d + days));
  return { y: t.getUTCFullYear(), m: t.getUTCMonth() + 1, d: t.getUTCDate() };
}

export const minutesOf = (hhmm) => {
  const match = HHMM.exec(String(hhmm ?? ""));
  return match ? Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5)) : null;
};

/**
 * The first moment from `ms` inside working hours ({ workDays: ["sun", …], workFrom: "08:00", workTo: "17:00" }): `ms`
 * itself when it is in them, else the start of the next working day. Hours that cannot be met leave `ms` as it is.
 */
export function nextWorkingTime(ms, { workDays = [], workFrom, workTo } = {}, timeZone = zoneOf()) {
  const from = minutesOf(workFrom);
  const to = minutesOf(workTo);
  const days = new Set(workDays);
  if (!days.size || from == null || to == null || from >= to) return ms;
  let t = ms;
  for (let guard = 0; guard < 10; guard++) {
    const p = localParts(t, timeZone);
    const working = days.has(WEEKDAYS[p.weekday].value);
    if (working && p.minutes >= from && p.minutes < to) return t;
    if (working && p.minutes < from) return zonedTime(p.y, p.m, p.d, from, timeZone);
    const next = addDays(p, 1);
    t = zonedTime(next.y, next.m, next.d, from, timeZone);
  }
  return ms;
}

/** A local calendar day as YYYY-MM-DD. */
export function localDay(ms, timeZone = zoneOf()) {
  const p = localParts(ms, timeZone);
  return `${p.y}-${String(p.m).padStart(2, "0")}-${String(p.d).padStart(2, "0")}`;
}

/** A due time as a party reads it: "Thu 27 Nov, 18:00" (in the organisation's time zone). */
export function dueText(iso, timeZone = zoneOf()) {
  const ms = Date.parse(iso ?? "");
  if (!Number.isFinite(ms)) return "as soon as you can";
  return new Intl.DateTimeFormat("en-GB", { timeZone, weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(ms)).replace(" at ", ", ");
}
