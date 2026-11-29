import { useCallback, useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  Ban,
  CircleAlert,
  CircleCheck,
  CircleDashed,
  CircleDot,
  CircleEllipsis,
  CircleX,
  ClipboardList,
  Cpu,
  Folder,
  GitPullRequestArrow,
  Link2,
  Mail,
  MessageCircle,
  MessageSquareText,
  MessageSquareWarning,
  PackageCheck,
  Pencil,
  PhoneCall,
  Users,
  Waypoints,
  X,
  Zap,
} from "lucide-react";
import { useLive } from "../../api.js";
import Avatar, { agentLook, crestLook, personLook } from "../Avatar.jsx";
import { agentOf } from "../team.js";
import { agentLine } from "../agentIdentity.js";
import { logoOfOrg, useBrands } from "../../brandLogos.js";
import { timeZone } from "./casesApi.js";

// ---------- the words ----------
export const KIND = {
  "service-order": { label: "Service order", icon: PackageCheck },
  fault: { label: "Fault", icon: Zap },
  complaint: { label: "Complaint", icon: MessageSquareWarning },
  change: { label: "Change", icon: GitPullRequestArrow },
  request: { label: "Request", icon: ClipboardList },
  other: { label: "Other", icon: Folder },
};
export const PRIORITY = {
  critical: { label: "Critical", tone: "bad", rank: 0 },
  high: { label: "High", tone: "warn", rank: 1 },
  normal: { label: "Normal", tone: "muted", rank: 2 },
  low: { label: "Low", tone: "muted", rank: 3 },
};
export const STATUS = {
  overdue: { label: "Overdue", tone: "bad", rank: 0 },
  "at-risk": { label: "At risk", tone: "warn", rank: 1 },
  open: { label: "Open", tone: "info", rank: 2 },
  waiting: { label: "Waiting on others", tone: "ai", rank: 3 },
  resolved: { label: "Resolved", tone: "ok", rank: 4 },
  closed: { label: "Closed", tone: "ok", rank: 5 },
  cancelled: { label: "Cancelled", tone: "muted", rank: 6 },
};
export const SETTLED = new Set(["resolved", "closed", "cancelled"]);
/** Closed or cancelled: nothing more happens on it until someone reopens it. */
export const ENDED = new Set(["closed", "cancelled"]);
/** When a case finished: closed, else resolved, else last changed. */
export const endedAt = (c) => c?.closedAt ?? c?.resolvedAt ?? c?.updatedAt ?? null;
export const CM_STATUS = {
  overdue: { label: "Overdue", tone: "bad", icon: CircleAlert, rank: 0 },
  requested: { label: "Requested", tone: "info", icon: CircleDashed, rank: 1 },
  acknowledged: { label: "Acknowledged", tone: "info", icon: CircleDot, rank: 2 },
  "in-progress": { label: "In progress", tone: "ai", icon: CircleEllipsis, rank: 3 },
  done: { label: "Done", tone: "ok", icon: CircleCheck, rank: 4 },
  declined: { label: "Declined", tone: "muted", icon: CircleX, rank: 5 },
  cancelled: { label: "Cancelled", tone: "muted", icon: Ban, rank: 6 },
};
export const OPEN_CM = new Set(["requested", "acknowledged", "in-progress", "overdue"]);
export const ROLE = {
  customer: { label: "Customer", plural: "Customers", tone: "c1" },
  partner: { label: "Partner", plural: "Partners", tone: "c2" },
  supplier: { label: "Supplier", plural: "Suppliers", tone: "c3" },
  regulator: { label: "Authority", plural: "Authorities and regulators", tone: "c4" },
  internal: { label: "Internal", plural: "Our people", tone: "c5" },
  agent: { label: "AI agent", plural: "AI agents", tone: "c6" },
};
export const ROLE_ORDER = ["customer", "partner", "supplier", "regulator", "internal", "agent"];
export const CHANNEL = {
  email: { label: "Email", icon: Mail },
  whatsapp: { label: "WhatsApp", icon: MessageCircle },
  sms: { label: "SMS", icon: MessageSquareText },
  a2a: { label: "Partner agent (A2A)", short: "A2A", icon: Waypoints },
  teams: { label: "Microsoft Teams", short: "Teams", icon: Users },
  call: { label: "Phone call", short: "Call", icon: PhoneCall },
  link: { label: "Update link", icon: Link2 },
  manual: { label: "Recorded by hand", short: "By hand", icon: Pencil },
};
export const REPLY = { done: { label: "Done", tone: "ok" }, "in-progress": { label: "In progress", tone: "ai" }, blocked: { label: "Held up", tone: "bad" } };
/** How an answer came in, said in a sentence ("replied on WhatsApp"). */
export const VIA = { email: "by email", whatsapp: "on WhatsApp", sms: "by SMS", a2a: "through their AI agent (A2A)", link: "on their update link", teams: "in Microsoft Teams", call: "by phone" };

export const plural = (n, word, many = `${word}s`) => `${Number(n ?? 0).toLocaleString("en-US")} ${n === 1 ? word : many}`;
export const lowerFirst = (text) => (/^[A-Z][a-z]/.test(text ?? "") ? text.charAt(0).toLowerCase() + text.slice(1) : (text ?? ""));
/** The name of the party's organisation as people say it (an internal person by their name). */
export const partyOrg = (p) => (!p ? "" : p.role === "internal" || p.kind === "agent" || !p.org ? p.name : p.org);
/** An organisation's short name where it gives one in brackets: "Public Works Authority (Ashghal)" → "Ashghal". */
export const shortOrg = (name) => /\(([^()]{2,16})\)\s*$/.exec(name ?? "")?.[1] ?? name ?? "";

// ---------- time, in the organisation's time zone ----------
const formats = new Map();
function format(options) {
  const key = `${timeZone()}|${JSON.stringify(options)}`;
  if (!formats.has(key)) formats.set(key, new Intl.DateTimeFormat("en-GB", { ...options, timeZone: timeZone() }));
  return formats.get(key);
}
const valid = (iso) => iso && Number.isFinite(Date.parse(iso));
export const clock = (iso) => (valid(iso) ? format({ hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(iso)) : "");
export const day = (iso) => (valid(iso) ? format({ weekday: "short", day: "numeric", month: "short" }).format(new Date(iso)) : "");
export const stamp = (iso) => (valid(iso) ? `${day(iso)}, ${clock(iso)}` : "");
export const dateKey = (iso) => (valid(iso) ? format({ year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(iso)) : "");

/** A stretch of time the way people say it: "35 min", "2 h 15 min", "3 d 4 h". */
export function span(minutes) {
  const m = Math.round(Math.abs(Number(minutes) || 0));
  if (m < 1) return "under a minute";
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  const rest = m % 60;
  if (h < 10) return rest ? `${h} h ${rest} min` : `${h} h`;
  if (h < 48) return `${h} h`;
  const d = Math.floor(h / 24);
  return d < 7 && h % 24 ? `${d} d ${h % 24} h` : `${d} d`;
}
/** The same, rounded for a card: "35 min", "2 h", "3 d". */
export function spanShort(minutes) {
  const m = Math.abs(Number(minutes) || 0);
  if (m < 60) return `${Math.max(1, Math.round(m))} min`;
  if (m < 48 * 60) return `${Math.round(m / 60)} h`;
  return `${Math.round(m / 1440)} d`;
}
/** Hours as a figure with its unit: "45 min", "2.4 h", "3.1 d". */
export function hours(h) {
  const n = Number(h);
  if (!Number.isFinite(n)) return { value: "–", unit: "" };
  if (n < 1) return { value: String(Math.round(n * 60)), unit: "min" };
  if (n < 48) return { value: n.toFixed(n < 10 ? 1 : 0).replace(/\.0$/, ""), unit: "h" };
  return { value: (n / 24).toFixed(1).replace(/\.0$/, ""), unit: "d" };
}
export function ago(iso, now = Date.now()) {
  if (!valid(iso)) return "";
  const min = (now - Date.parse(iso)) / 60_000;
  if (min < 1) return "just now";
  return `${spanShort(min)} ago`;
}
/**
 * When something is due, said for a card: "due in 2 h", "overdue 3 h"; its tone. `overdue`: the server's word on it (past
 * its due time and its grace); past due but still within the grace reads "due 40 min ago".
 */
export function dueIn(iso, now = Date.now(), overdue = null) {
  if (!valid(iso)) return { text: "no due time", tone: "muted", late: false };
  const min = (Date.parse(iso) - now) / 60_000;
  if (min < 0 && overdue === false) return { text: `due ${spanShort(min)} ago`, tone: "warn", late: false };
  if (min < 0 || overdue) return { text: `overdue ${spanShort(min)}`, tone: "bad", late: true };
  if (min < 1) return { text: "due now", tone: "warn", late: false };
  return { text: `due in ${spanShort(min)}`, tone: min <= 180 ? "warn" : "muted", late: false };
}
/** A case's time against its due time: the countdown, or how late it ran or closed. */
export function slaOf(c, now = Date.now()) {
  const due = c?.sla?.dueAt ?? c?.dueAt ?? null;
  if (!valid(due)) return { tone: "muted", short: "No due time", long: "No due time", late: false, none: true };
  const dueMs = Date.parse(due);
  if (SETTLED.has(c.status)) {
    const end = Date.parse(endedAt(c) ?? due);
    const late = end > dueMs;
    return { tone: late ? "bad" : "ok", short: late ? "Late" : "On time", long: late ? `Finished ${span((end - dueMs) / 60_000)} late` : `Finished ${span((dueMs - end) / 60_000)} early`, late, settled: true };
  }
  const min = (dueMs - now) / 60_000;
  if (min <= 0) return { tone: "bad", short: `${spanShort(min)} over`, long: `${span(min)} over`, late: true, minutes: min };
  const risk = c.status === "at-risk" || c.sla?.atRisk || min <= 8 * 60;
  return { tone: risk ? "warn" : "muted", short: `${spanShort(min)} left`, long: `${span(min)} left`, late: false, minutes: min };
}

/** The time now, refreshed every half minute: countdowns move on by themselves. */
export function useNow(every = 30_000) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), every);
    return () => clearInterval(timer);
  }, [every]);
  return now;
}

// A date-time field's value ("2026-11-28T14:00") read and written in the organisation's time zone, whatever the browser's.
function wallParts(ms) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", { timeZone: timeZone(), hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" })
      .formatToParts(new Date(ms))
      .map((p) => [p.type, p.value]),
  );
  return { y: Number(parts.year), mo: Number(parts.month), d: Number(parts.day), h: Number(parts.hour) % 24, mi: Number(parts.minute) };
}
const pad = (n) => String(n).padStart(2, "0");
export function toInput(iso) {
  if (!valid(iso)) return "";
  const p = wallParts(Date.parse(iso));
  return `${p.y}-${pad(p.mo)}-${pad(p.d)}T${pad(p.h)}:${pad(p.mi)}`;
}
export function fromInput(value) {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(value ?? "");
  if (!m) return null;
  const [y, mo, d, h, mi] = m.slice(1).map(Number);
  const wall = Date.UTC(y, mo - 1, d, h, mi);
  const offset = (ms) => {
    const p = wallParts(ms);
    return Date.UTC(p.y, p.mo - 1, p.d, p.h, p.mi) - ms;
  };
  let ms = wall - offset(wall);
  ms = wall - offset(ms);
  return new Date(ms).toISOString();
}
/** "Qatar time (GMT+3)": the zone the date-time fields are in. */
export function zoneLabel() {
  const tz = timeZone();
  const gmt = new Intl.DateTimeFormat("en-GB", { timeZone: tz, timeZoneName: "short" }).formatToParts(new Date()).find((p) => p.type === "timeZoneName")?.value ?? "";
  return `${tz.split("/").pop().replace(/_/g, " ")} time${gmt ? ` (${gmt})` : ""}`;
}
/** A sensible default due time: `hours` from now, on the hour. */
export function inHours(h) {
  const ms = Date.now() + h * 3_600_000;
  return new Date(Math.ceil(ms / 3_600_000) * 3_600_000).toISOString();
}

// ---------- faces ----------
const hash = (text) => [...String(text ?? "")].reduce((h, ch) => (h * 31 + ch.charCodeAt(0)) >>> 0, 7);
const initials = (name) => {
  const words = String(name ?? "")
    .replace(/\([^)]*\)/g, " ")
    .replace(/^(the|eng\.|dr\.)\s+/i, "")
    .split(/[\s·-]+/)
    .filter((w) => /^[A-Za-z0-9]/.test(w) && !/^(of|and|for|the|&)$/i.test(w));
  return ((words[0]?.[0] ?? "") + (words.length > 1 ? words[1][0] : "")).toUpperCase() || "?";
};

/** An organisation: its logo from the registry, else its monogram on a tile. */
export function OrgMark({ name, size = 32, title = null }) {
  useBrands();
  const logo = logoOfOrg(name);
  return (
    <span className={`cas-mark is-org${logo ? " has-logo" : ` is-h${(hash(name) % 6) + 1}`}`} style={{ "--face": `${size}px` }} title={title ?? name ?? undefined}>
      {logo ? <img src={logo} alt="" decoding="async" /> : <span>{initials(name)}</span>}
    </span>
  );
}

/** A person (their directory initials) or an AI agent (its portrait, else its crest); a system as a chip. */
export function PersonMark({ who, team, size = 28, title = null }) {
  const style = { "--face": `${size}px` };
  const label = title ?? who?.name ?? undefined;
  if (who?.kind === "system" || (!who?.name && who?.byKind === "system")) {
    return (
      <span className="cas-mark is-system" style={style} title={label ?? "The platform"}>
        <Cpu size={Math.round(size * 0.5)} aria-hidden="true" />
      </span>
    );
  }
  if (who?.kind === "agent") {
    const agent = agentOf(team, who.id) ?? team?.agents?.find((a) => a.name === who.name) ?? null;
    return (
      <span className="cas-mark is-agent" style={style} title={label}>
        <Avatar look={agent ? agentLook(agent) : crestLook({ name: who.name })} />
      </span>
    );
  }
  return (
    <span className="cas-mark is-person" style={style} title={label}>
      <Avatar look={personLook(String(who?.name ?? "?").replace(/^(Eng\.|Dr\.)\s+/, ""))} />
    </span>
  );
}

/** A party of a case: an outside organisation by its logo, one of ours or an agent by their face. */
export function PartyMark({ party, team, size = 32 }) {
  if (!party) return null;
  if (party.kind === "agent" || party.role === "agent") return <PersonMark who={{ kind: "agent", id: party.contact?.agent ?? party.id, name: party.name }} team={team} size={size} />;
  if (party.role === "internal" || (party.kind === "person" && !party.org)) return <PersonMark who={{ kind: "person", name: party.name }} team={team} size={size} />;
  return <OrgMark name={party.org || party.name} size={size} title={party.org ? `${party.name}, ${party.org}` : party.name} />;
}

/** Who did a timeline entry: an agent, a person, an outside party (their organisation's logo), the platform. */
export function ActorMark({ entry, party, team, size = 26 }) {
  if (entry.byKind === "system" || !entry.by) return <PersonMark who={{ kind: "system" }} size={size} />;
  if (entry.byKind === "agent") return <PersonMark who={{ kind: "agent", name: entry.by }} team={team} size={size} />;
  if (entry.byKind === "external" && party) return <PartyMark party={party} team={team} size={size} />;
  return <PersonMark who={{ kind: "person", name: entry.by }} team={team} size={size} />;
}

// ---------- small things ----------
export function StatusPill({ status, className = "" }) {
  const s = STATUS[status] ?? { label: status, tone: "muted" };
  return (
    <span className={`cas-pill is-${s.tone} ${className}`.trim()}>
      <i aria-hidden="true" />
      {s.label}
    </span>
  );
}
export function PriorityTag({ priority, quiet = false }) {
  const p = PRIORITY[priority] ?? PRIORITY.normal;
  if (quiet && p.tone === "muted") return null;
  return <span className={`cas-prio is-${priority}`}>{p.label}</span>;
}
export function KindTag({ kind }) {
  const k = KIND[kind] ?? KIND.other;
  const Icon = k.icon;
  return (
    <span className="cas-kind">
      <Icon size={13} aria-hidden="true" />
      {k.label}
    </span>
  );
}
export function RoleTag({ role }) {
  const r = ROLE[role] ?? { label: role, tone: "c6" };
  return <span className={`cas-role is-${r.tone}`}>{r.label}</span>;
}
export function Progress({ done, total, label = "commitments" }) {
  const pct = total ? Math.round((done / total) * 100) : 0;
  return (
    <span className={`cas-progress${total && done === total ? " is-full" : ""}`} title={`${done} of ${plural(total, label.replace(/s$/, ""), label)} done`}>
      <span className="cas-progress-bar" aria-hidden="true">
        <i style={{ width: `${pct}%` }} />
      </span>
      <b>
        {done}/{total}
      </b>
    </span>
  );
}
/** The commitments a case counts (not the cancelled ones) and how many are done. */
export function tally(c) {
  const counted = (c?.commitments ?? []).filter((x) => x.status !== "cancelled");
  return { done: counted.filter((x) => x.status === "done").length, total: counted.length };
}

/** The next thing a case waits for: who, what, by when (the soonest, overdue first). */
export function nextDue(c) {
  const parties = new Map((c?.parties ?? []).map((p) => [p.id, p]));
  const open = (c?.commitments ?? []).filter((x) => OPEN_CM.has(x.status) && x.request?.outcome !== "pending").sort((a, b) => Date.parse(a.dueAt) - Date.parse(b.dueAt));
  const first = open[0];
  if (first) return { party: parties.get(first.partyId) ?? null, name: partyOrg(parties.get(first.partyId)) || c.waitingOn?.[0]?.name || "", what: first.what, dueAt: first.dueAt, overdue: first.status === "overdue", more: open.length - 1 };
  const w = [...(c?.waitingOn ?? [])].sort((a, b) => Date.parse(a.dueAt) - Date.parse(b.dueAt))[0];
  return w ? { party: parties.get(w.partyId) ?? null, name: w.name, what: w.what, dueAt: w.dueAt, overdue: Boolean(w.overdue), more: (c.waitingOn.length ?? 1) - 1 } : null;
}

export function Empty({ icon: Icon = CircleDashed, title, children, action = null, compact = false }) {
  return (
    <div className={`cas-empty${compact ? " is-compact" : ""}`}>
      <span className="cas-empty-icon">
        <Icon size={compact ? 16 : 20} aria-hidden="true" />
      </span>
      <div>
        <strong>{title}</strong>
        {children && <p>{children}</p>}
      </div>
      {action}
    </div>
  );
}
export function Note({ tone = "info", icon: Icon = CircleAlert, children, action = null }) {
  return (
    <div className={`cas-note is-${tone}`} role={tone === "bad" ? "alert" : "note"}>
      <Icon size={15} aria-hidden="true" />
      <div>{children}</div>
      {action}
    </div>
  );
}

/** A labelled form field; the control is the child. */
export function Field({ label, hint, children, wide = false, optional = false }) {
  return (
    <label className={`cas-field${wide ? " is-wide" : ""}`}>
      <span>
        {label}
        {optional && <em> (optional)</em>}
      </span>
      {children}
      {hint && <small>{hint}</small>}
    </label>
  );
}

/** Reloads on each "cases.updated" push (once for a burst), and every minute while the page is in view. */
export function useLiveReload(load, every = 60_000) {
  const timer = useRef(null);
  const onLive = useCallback(() => {
    clearTimeout(timer.current);
    timer.current = setTimeout(load, 350);
  }, [load]);
  useLive("cases.updated", onLive);
  useEffect(() => {
    const tick = setInterval(() => {
      if (document.visibilityState === "visible") load();
    }, every);
    return () => {
      clearInterval(tick);
      clearTimeout(timer.current);
    };
  }, [load, every]);
}

/** Owners a case may have: you, the AI agents, and the organisation's people from the contacts. */
export function ownerOptions(team, me, organisation) {
  const people = (team?.contacts ?? []).filter((c) => organisation && c.organisation === organisation && c.name && !/ team$| desk$|^office of/i.test(c.name));
  const agents = (team?.agents ?? []).filter((a) => !a.expiresAt || Date.parse(a.expiresAt) > Date.now());
  return [
    ...(me ? [{ group: null, value: `person:${me.id}`, label: `Me (${me.name})`, owner: { kind: "person", id: me.id, name: me.name, upn: me.upn ?? null } }] : []),
    ...agents.map((a) => ({ group: "AI agents", value: `agent:${a.key}`, label: agentLine(a), owner: { kind: "agent", id: a.key, name: a.name } })),
    ...people.map((c) => ({ group: "People", value: `person:${c.key}`, label: `${c.name} · ${c.role}`, owner: { kind: "person", id: c.key, name: c.name } })),
  ];
}
export function OwnerSelect({ options, value, onChange, id }) {
  const groups = [...new Set(options.map((o) => o.group))];
  return (
    <select id={id} value={value} onChange={(e) => onChange(e.target.value)}>
      {!options.some((o) => o.value === value) && value ? <option value={value}>Current owner</option> : null}
      {groups.map((g) =>
        g ? (
          <optgroup key={g} label={g}>
            {options
              .filter((o) => o.group === g)
              .map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
          </optgroup>
        ) : (
          options
            .filter((o) => !o.group)
            .map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))
        ),
      )}
    </select>
  );
}

// ---------- a dialog ----------
const FOCUSABLE = 'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
export function Modal({ title, sub = null, icon: Icon = null, onClose, children, footer = null, size = "md", busy = false, onSubmit = null }) {
  const id = useId();
  const box = useRef(null);
  const closeRef = useRef(onClose);
  closeRef.current = busy ? () => {} : onClose;
  useEffect(() => {
    const before = document.activeElement;
    const first = box.current?.querySelector(".cas-modal-body :is(input, select, textarea)") ?? box.current?.querySelector(FOCUSABLE);
    first?.focus({ preventScroll: true });
    const onKey = (e) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        closeRef.current();
      }
      if (e.key !== "Tab" || !box.current) return;
      const items = [...box.current.querySelectorAll(FOCUSABLE)].filter((el) => el.offsetParent !== null);
      if (!items.length) return;
      if (e.shiftKey && document.activeElement === items[0]) {
        e.preventDefault();
        items.at(-1).focus();
      } else if (!e.shiftKey && document.activeElement === items.at(-1)) {
        e.preventDefault();
        items[0].focus();
      }
    };
    document.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("keydown", onKey, true);
      if (before instanceof HTMLElement && before.isConnected) before.focus({ preventScroll: true });
    };
  }, []);
  const Body = onSubmit ? "form" : "div";
  return createPortal(
    <div className="cas-layer" data-raw="">
      <button type="button" className="cas-scrim" aria-label="Close" tabIndex={-1} onClick={() => closeRef.current()} />
      <section ref={box} className={`cas-modal is-${size}`} role="dialog" aria-modal="true" aria-labelledby={`${id}-title`}>
        <Body
          className="cas-modal-in"
          {...(onSubmit
            ? {
                onSubmit: (e) => {
                  e.preventDefault();
                  if (!busy) onSubmit();
                },
              }
            : {})}
        >
          <header className="cas-modal-head">
            {Icon && (
              <span className="cas-modal-icon">
                <Icon size={17} aria-hidden="true" />
              </span>
            )}
            <div>
              <h2 id={`${id}-title`}>{title}</h2>
              {sub && <p>{sub}</p>}
            </div>
            <button type="button" className="cas-icon-btn" aria-label="Close" title="Close (Esc)" onClick={() => closeRef.current()}>
              <X size={16} aria-hidden="true" />
            </button>
          </header>
          <div className="cas-modal-body">{children}</div>
          {footer && <footer className="cas-modal-foot">{footer}</footer>}
        </Body>
      </section>
    </div>,
    document.body,
  );
}

// ---------- what an action did ----------
const toasts = new EventTarget();
export const toast = (text, tone = "ok") => toasts.dispatchEvent(new CustomEvent("toast", { detail: { id: `${Date.now()}-${Math.random()}`, text, tone } }));
export function Toaster() {
  const [items, setItems] = useState([]);
  useEffect(() => {
    const onToast = (e) => {
      const item = e.detail;
      setItems((list) => [...list.slice(-2), item]);
      setTimeout(() => setItems((list) => list.filter((x) => x.id !== item.id)), item.tone === "bad" ? 7000 : 4200);
    };
    toasts.addEventListener("toast", onToast);
    return () => toasts.removeEventListener("toast", onToast);
  }, []);
  return (
    <div className="cas-toasts" role="status" aria-live="polite">
      {items.map((t) => (
        <div key={t.id} className={`cas-toast is-${t.tone}`}>
          {t.tone === "bad" ? <CircleAlert size={15} aria-hidden="true" /> : <CircleCheck size={15} aria-hidden="true" />}
          <span>{t.text}</span>
        </div>
      ))}
    </div>
  );
}

/** Runs one action at a time per key and says how it went; a refusal is already shown by the console. */
export function useAction() {
  const [busy, setBusy] = useState(null);
  const run = useCallback(async (key, fn, { ok = null, fail = null } = {}) => {
    setBusy(key);
    try {
      const result = await fn();
      if (ok) toast(typeof ok === "function" ? ok(result) : ok);
      return result ?? true;
    } catch (error) {
      if (!error.denied) toast(fail ? `${fail}: ${error.message}` : error.message, "bad");
      return null;
    } finally {
      setBusy(null);
    }
  }, []);
  return [run, busy];
}

/** Copies a text; a browser without a clipboard here gets the text to copy by hand. */
export async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}
