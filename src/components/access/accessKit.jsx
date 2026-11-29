import { useEffect, useState } from "react";
import { CalendarClock, CircleCheck, CircleDashed, Hourglass, ShieldAlert, ShieldCheck, ShieldUser } from "lucide-react";
import { initials, PresenterPhoto, useBranding } from "../../branding.jsx";
import { personLook } from "../Avatar.jsx";

/** Role colours are theme tokens (server/access.js COLOURS): no new hues. */
export const ROLE_COLOURS = ["gold", "navy", "steel", "green", "amber", "red", "slate"];

export const AREA_ORDER = ["View", "Dashboards", "Operate", "Configure", "Administer"];

/** The permissions a role grants ("*" = every permission). */
export const grants = (role, keys) => (role.permissions.includes("*") ? keys : role.permissions);

export const qar = (n) => `QAR ${Math.round(n).toLocaleString("en-US")}`;

/** "11 Oct, 14:32" in the hotel's time zone. */
export function when(iso, timeZone) {
  if (!iso) return "";
  return new Intl.DateTimeFormat("en-GB", { timeZone, day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }).format(new Date(iso));
}

/** "28 Nov 19:00" in the organisation's time zone: when time-bound access starts and ends. */
export function at(iso, timeZone) {
  if (!iso) return "";
  return new Intl.DateTimeFormat("en-GB", { timeZone, day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(iso)).replace(",", "");
}

/** "in 3 h 58 min", "in 6 days", "expired". */
export function untilText(iso, now = Date.now()) {
  const ms = Date.parse(iso) - now;
  if (ms <= 0) return "expired";
  const minutes = Math.round(ms / 60_000);
  if (minutes < 60) return `in ${minutes} min`;
  if (minutes < 48 * 60) return `in ${Math.floor(minutes / 60)} h${minutes % 60 ? ` ${minutes % 60} min` : ""}`;
  return `in ${Math.round(minutes / 1440)} days`;
}

/** A stretch of time in a few characters: "45 min", "3 h", "6 days". */
export function spanText(ms) {
  const minutes = Math.max(1, Math.round(ms / 60_000));
  if (minutes < 60) return `${minutes} min`;
  const hours = minutes / 60;
  if (hours < 48) return `${Math.round(hours)} h`;
  return `${Math.round(hours / 24)} days`;
}

/** The time now, again every `everyMs` (countdowns such as "ends in 3 h" stay right while the page is open). */
export function useNow(everyMs = 30_000) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), everyMs);
    return () => clearInterval(timer);
  }, [everyMs]);
  return now;
}

/** Where an assignment stands at `now`: scheduled (starts later), time-bound (ends by itself), active (permanent) or expired. */
export function stateOf(a, now = Date.now()) {
  const start = a.startsAt ? Date.parse(a.startsAt) : Number.NEGATIVE_INFINITY;
  const end = a.expiresAt ? Date.parse(a.expiresAt) : Number.POSITIVE_INFINITY;
  return end <= now ? "expired" : start > now ? "scheduled" : a.expiresAt ? "time-bound" : "active";
}

/** Whether an assignment gives its role right now. */
export const applies = (a, now = Date.now()) => ["active", "time-bound"].includes(stateOf(a, now));

/** The presets for how long time-bound access lasts (and for extending it). */
export const DURATIONS = [
  { hours: 1, label: "1 hour", short: "1 h" },
  { hours: 4, label: "4 hours", short: "4 h" },
  { hours: 8, label: "8 hours", short: "8 h" },
  { hours: 24, label: "1 day", short: "1 day" },
  { hours: 72, label: "3 days", short: "3 days" },
  { hours: 168, label: "7 days", short: "7 days" },
  { hours: 720, label: "30 days", short: "30 days" },
  { hours: 2160, label: "90 days", short: "90 days" },
];

export const HOUR_MS = 3_600_000;
export const MAX_SPAN_MS = 365 * 24 * HOUR_MS;

/** A time zone's offset from UTC at an instant, in milliseconds (Asia/Qatar: 3 hours). */
function offsetAt(ms, timeZone) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", { timeZone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" })
      .formatToParts(new Date(ms))
      .map((p) => [p.type, p.value]),
  );
  return Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day), Number(parts.hour) % 24, Number(parts.minute), Number(parts.second)) - Math.floor(ms / 1000) * 1000;
}

/** A datetime-local input's value ("2026-11-28T19:00") for an instant, on the clock of `timeZone`. */
export function zonedInput(ms, timeZone) {
  return new Date(ms + offsetAt(ms, timeZone)).toISOString().slice(0, 16);
}

/** The instant a datetime-local value means on the clock of `timeZone` (NaN when it is not a date and time). */
export function fromZonedInput(value, timeZone) {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(String(value ?? ""));
  if (!m) return Number.NaN;
  const wall = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]));
  // Twice, so a time next to a daylight-saving change lands on the right side of it.
  return wall - offsetAt(wall - offsetAt(wall, timeZone), timeZone);
}

/** The time zone as people read it next to a time: "GMT+3". */
export function zoneName(timeZone, ms = Date.now()) {
  return new Intl.DateTimeFormat("en-GB", { timeZone, timeZoneName: "short" }).formatToParts(new Date(ms)).find((p) => p.type === "timeZoneName")?.value ?? timeZone;
}

/** A role's name in its colour; time-bound with an hourglass (and its end, with `showEnd`), scheduled with a dashed edge. */
export function RoleChip({ role, name = role?.name, colour = role?.colour, via = null, expiresAt = null, startsAt = null, small = false, showEnd = false, timeZone = undefined }) {
  const scheduled = Boolean(startsAt) && Date.parse(startsAt) > Date.now();
  const title = [name, via && via !== "Direct" ? `through ${via.replace(/^Group · /, "the group ")}` : null, scheduled ? `scheduled: starts ${untilText(startsAt)}` : null, expiresAt ? `time-bound: ends ${untilText(expiresAt)}` : null].filter(Boolean).join(" · ");
  return (
    <span className={`acm-role acm-c-${colour ?? "slate"}${small ? " is-small" : ""}${scheduled ? " is-scheduled" : ""}`} title={title}>
      <i aria-hidden="true" />
      {name}
      {showEnd && expiresAt && <em className="acm-role-end">until {at(expiresAt, timeZone)}</em>}
      {scheduled ? <CalendarClock size={11} aria-hidden="true" /> : expiresAt && <Hourglass size={11} aria-hidden="true" />}
    </span>
  );
}

const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// Photos asked for once per page load, by address: "ok", "none" (initials from then on) or the load still on its way, so
// a long list never asks twice for the same person.
const PHOTOS = new Map();

function loadPhoto(src) {
  let entry = PHOTOS.get(src);
  if (!entry) {
    entry = new Promise((resolve) => {
      const img = new Image();
      img.decoding = "async";
      img.onload = () => resolve("ok");
      img.onerror = () => resolve("none");
      img.src = src;
    }).then((state) => {
      PHOTOS.set(src, state);
      return state;
    });
    PHOTOS.set(src, entry);
  }
  return entry;
}

/** A photo's address once it has loaded; null while it loads, or when there is none. */
export function usePhoto(src) {
  const [, setLoaded] = useState(0);
  const state = src ? PHOTOS.get(src) : "none";
  useEffect(() => {
    if (!src || typeof PHOTOS.get(src) === "string") return undefined;
    let live = true;
    loadPhoto(src).then(() => live && setLoaded((n) => n + 1));
    return () => {
      live = false;
    };
  }, [src]);
  return state === "ok" ? src : null;
}

/** Where a colleague's Microsoft Entra ID photo is, by their object ID (GET /api/people/<id>/photo); null for anyone else. */
export const photoOf = (id) => (GUID.test(String(id ?? "")) ? `/api/people/${String(id).toLowerCase()}/photo` : null);

/**
 * A person: the presenter's branded photo, else their Microsoft Entra ID photo (`src`, or by object ID `id`) once it has
 * loaded, over their initials on a stable colour (shown while it loads, and when there is none).
 */
export function PersonMark({ name, presenter = false, size = 32, id = null, src = null }) {
  const branding = useBranding();
  const branded = presenter && branding?.presenter;
  const photo = usePhoto(branded ? null : (src ?? photoOf(id)));
  if (branded) {
    return (
      <span className="acm-photo" style={{ "--size": `${size}px` }}>
        <PresenterPhoto presenter={branding.presenter} size={size} />
      </span>
    );
  }
  const look = personLook(name);
  return (
    <span className={`acm-person${photo ? " has-photo" : ""}`} style={photo ? { "--size": `${size}px` } : { "--size": `${size}px`, background: look.color }} aria-hidden="true">
      {photo ? <img src={photo} alt="" width={size} height={size} draggable="false" decoding="async" /> : initials(name)}
    </span>
  );
}

/** "Microsoft Entra ID" as a source tag. */
export function EntraTag({ children = "Microsoft Entra ID" }) {
  return (
    <span className="acm-entra">
      <ShieldUser size={13} aria-hidden="true" />
      {children}
    </span>
  );
}

export const RISK = { high: ["High impact", "bad"], medium: ["Medium", "warn"], low: ["Low", "muted"] };

export function RiskChip({ risk }) {
  if (risk !== "high") return null;
  return (
    <span className="acm-risk" title="High-impact permission: grant it sparingly">
      <ShieldAlert size={11} aria-hidden="true" /> High impact
    </span>
  );
}

/**
 * Where an assignment stands, in words: permanent; time-bound (until, and how long is left); scheduled (when it starts);
 * or ended (by itself, early, or cancelled before it started).
 */
export function AssignmentState({ a, timeZone, now = Date.now() }) {
  const state = stateOf(a, now);
  if (state === "expired") {
    const cancelled = a.endedEarly && Date.parse(a.startsAt) >= Date.parse(a.endedEarly.at);
    const text = cancelled ? "Cancelled before it started" : a.endedEarly ? `Ended early ${at(a.expiresAt, timeZone)}` : `Ended ${at(a.expiresAt, timeZone)}`;
    return (
      <span className="acm-state is-expired" title={a.endedEarly ? `${text}, by ${a.endedEarly.by?.name ?? "an administrator"}` : "Ended by itself, as planned"}>
        <CircleDashed size={12} aria-hidden="true" /> {text}
      </span>
    );
  }
  if (state === "scheduled") {
    return (
      <span className="acm-state is-scheduled" title={`Scheduled: starts by itself ${untilText(a.startsAt, now)}`}>
        <CalendarClock size={12} aria-hidden="true" /> Scheduled · starts {at(a.startsAt, timeZone)}
        {a.expiresAt ? ` · until ${at(a.expiresAt, timeZone)}` : " · permanent"}
      </span>
    );
  }
  if (state === "time-bound") {
    return (
      <span className="acm-state is-timebound" title={`Time-bound: ends by itself ${at(a.expiresAt, timeZone)}`}>
        <Hourglass size={12} aria-hidden="true" /> Time-bound · until {at(a.expiresAt, timeZone)} · ends in {spanText(Date.parse(a.expiresAt) - now)}
      </span>
    );
  }
  return (
    <span className="acm-state is-active">
      <CircleCheck size={12} aria-hidden="true" /> Permanent
    </span>
  );
}

/** A badge for a list: "Time-bound · ends in 3 h", "Scheduled · starts 28 Nov 19:00", "Expired". */
export function TimeBadge({ a, timeZone, now = Date.now() }) {
  const state = stateOf(a, now);
  if (state === "time-bound") {
    return (
      <span className="acm-tb is-timebound" title={`${a.roleName}: until ${at(a.expiresAt, timeZone)}`}>
        <Hourglass size={11} aria-hidden="true" /> Time-bound · ends in {spanText(Date.parse(a.expiresAt) - now)}
      </span>
    );
  }
  if (state === "scheduled") {
    return (
      <span className="acm-tb is-scheduled" title={`${a.roleName}: ${a.expiresAt ? `from ${at(a.startsAt, timeZone)} until ${at(a.expiresAt, timeZone)}` : `permanent from ${at(a.startsAt, timeZone)}`}`}>
        <CalendarClock size={11} aria-hidden="true" /> Scheduled · starts {at(a.startsAt, timeZone)}
      </span>
    );
  }
  if (state === "expired") {
    return (
      <span className="acm-tb is-expired" title={`${a.roleName}: ended ${at(a.expiresAt, timeZone)}`}>
        <CircleDashed size={11} aria-hidden="true" /> Expired
      </span>
    );
  }
  return null;
}

/** A section's title row: heading, one line of explanation, and actions on the right. */
export function PageHead({ icon: Icon = ShieldCheck, title, children, actions = null }) {
  return (
    <header className="acm-head">
      <div className="acm-head-text">
        <h2>
          <Icon size={18} aria-hidden="true" />
          {title}
        </h2>
        {children && <p>{children}</p>}
      </div>
      {actions && <div className="acm-head-actions">{actions}</div>}
    </header>
  );
}
