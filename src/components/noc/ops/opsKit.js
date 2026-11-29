// Small pieces the NOC's daily tools share (the video wall, the shift handover and the change calendar): Doha times,
// countdowns, initials and the tone of a severity.
const TZ = "Asia/Qatar";
const parse = (v) => (typeof v === "number" ? v : v ? Date.parse(v) : NaN);

/** "14:32" in Doha. */
export const dohaTime = (v, seconds = false) => (Number.isFinite(parse(v)) ? new Date(parse(v)).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", ...(seconds ? { second: "2-digit" } : {}), hourCycle: "h23", timeZone: TZ }) : "–");
/** "Wed 25 Nov" in Doha. */
export const dohaDate = (v) => (Number.isFinite(parse(v)) ? new Date(parse(v)).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: TZ }) : "–");
/** "Wednesday 25 November 2026" in Doha. */
export const dohaLongDate = (v) => (Number.isFinite(parse(v)) ? new Date(parse(v)).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: TZ }) : "–");
/** "Wed 25 Nov, 14:32". */
export const dohaWhen = (v) => (Number.isFinite(parse(v)) ? `${dohaDate(v)}, ${dohaTime(v)}` : "–");

/** A countdown to `at`: { text: "2 h 14 min" | "40 min late", late, minutes }. */
export function countdown(at, now = Date.now()) {
  const t = parse(at);
  if (!Number.isFinite(t)) return { text: "–", late: false, minutes: null };
  const m = Math.round((t - now) / 60_000);
  const a = Math.abs(m);
  const text = a < 60 ? `${a} min` : a < 48 * 60 ? `${Math.floor(a / 60)} h ${String(a % 60).padStart(2, "0")} min` : `${Math.round(a / 1440)} days`;
  return { text: m >= 0 ? text : `${text} late`, late: m < 0, minutes: m };
}

/** "01:14:09" to `at` (hours can pass 24), or "+00:12:30" once late. */
export function clockTo(at, now = Date.now()) {
  const t = parse(at);
  if (!Number.isFinite(t)) return "–";
  const s = Math.round((t - now) / 1000);
  const a = Math.abs(s);
  const text = `${String(Math.floor(a / 3600)).padStart(2, "0")}:${String(Math.floor((a % 3600) / 60)).padStart(2, "0")}:${String(a % 60).padStart(2, "0")}`;
  return s >= 0 ? text : `+${text}`;
}

/** "MA" for "Mariam Al-Sulaiti" (titles such as "Eng." left out). */
export const initials = (name) =>
  String(name ?? "")
    .replace(/^(Eng\.|Dr\.)\s+/, "")
    .split(/[\s-]+/)
    .filter((w) => w && w[0] === w[0].toUpperCase() && w.toLowerCase() !== "al")
    .slice(0, 2)
    .map((w) => w[0])
    .join("") || "?";

export const SEVERITY_TONE = { critical: "is-bad", high: "is-bad", medium: "is-warn", low: "is-info" };
export const SEVERITY_LABEL = { critical: "Critical", high: "High", medium: "Medium", low: "Low" };
export const plural = (n, word, many = `${word}s`) => `${Number(n ?? 0).toLocaleString("en-US")} ${n === 1 ? word : many}`;

/** Whether the person asked for less motion. */
export const reducedMotion = () => typeof window !== "undefined" && Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)").matches);
