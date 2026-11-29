// The NOC alert operations' shared pieces (Alert centre, Shifts & on-call, NOC reports, Monitoring integrations):
// severities, statuses and sources in one visual language, people and agents, SLA countdowns, permission gates,
// dialogs and small SVG charts. Styles in alerts.css (nal-).
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  Activity,
  BadgeAlert,
  BellOff,
  BellRing,
  Boxes,
  Check,
  CircleAlert,
  CircleCheck,
  CircleDashed,
  CircleX,
  Cloud,
  Copy,
  Dog,
  Flame,
  Gauge,
  Hand,
  Hourglass,
  Inbox,
  Info,
  LoaderCircle,
  Mail,
  MessageCircle,
  MessagesSquare,
  OctagonAlert,
  PhoneCall,
  Radar,
  RadioTower,
  RefreshCw,
  Search,
  ServerCog,
  Smartphone,
  Sparkles,
  Sun,
  Ticket,
  TriangleAlert,
  Waypoints,
  Webhook,
  X,
} from "lucide-react";
import Avatar, { personLook } from "../../Avatar.jsx";
import { can, permissionLabel, useAccess } from "../../access/accessStore.js";
import { Face, resolveAgent } from "../workforce/workforceKit.jsx";
import "../workforce/workforce.css";
import "./alerts.css";

// ---------- words and marks ----------

export const SEVERITIES = ["critical", "major", "minor", "warning", "info"];
export const SEVERITY = {
  critical: { label: "Critical", icon: OctagonAlert },
  major: { label: "Major", icon: TriangleAlert },
  minor: { label: "Minor", icon: CircleAlert },
  warning: { label: "Warning", icon: BadgeAlert },
  info: { label: "Info", icon: Info },
};
const SEV_RANK = Object.fromEntries(SEVERITIES.map((s, i) => [s, i]));
export const sevRank = (s) => SEV_RANK[s] ?? 9;

export const STATUS = {
  open: { label: "New", tone: "bad", icon: CircleDashed },
  acknowledged: { label: "Acknowledged", tone: "info", icon: Check },
  escalated: { label: "Escalated", tone: "bad", icon: BadgeAlert },
  resolved: { label: "Resolved", tone: "ok", icon: CircleCheck },
  closed: { label: "Closed", tone: "muted", icon: CircleCheck },
  suppressed: { label: "Suppressed", tone: "muted", icon: BellOff },
};
export const ACTIVE = ["open", "acknowledged", "escalated", "suppressed"];
export const isActive = (a) => ACTIVE.includes(a?.status);

export const RESOLUTIONS = [
  { code: "fixed", label: "Fixed", note: "Someone repaired the cause" },
  { code: "false-positive", label: "False positive", note: "Nothing was wrong" },
  { code: "duplicate", label: "Duplicate", note: "Another alert covers it" },
  { code: "external", label: "External", note: "A partner's or a client's side" },
  { code: "auto-cleared", label: "Cleared by itself", note: "It recovered on its own" },
  { code: "other", label: "Other", note: "Say why in the note" },
];
export const resolutionLabel = (code) => RESOLUTIONS.find((r) => r.code === code)?.label ?? code ?? "";

/** Monitoring tools as marks: an icon in a chip of the tool's own colour (never a vendor's logo redrawn). */
export const SOURCE_KIND = {
  "azure-monitor": { label: "Azure Monitor", icon: Cloud, hue: "azure" },
  prometheus: { label: "Prometheus", icon: Flame, hue: "orange" },
  grafana: { label: "Grafana", icon: Activity, hue: "amber" },
  zabbix: { label: "Zabbix", icon: Radar, hue: "rose" },
  solarwinds: { label: "SolarWinds", icon: Sun, hue: "amber" },
  nagios: { label: "Nagios / Icinga", icon: Gauge, hue: "emerald" },
  splunk: { label: "Splunk", icon: Search, hue: "emerald" },
  servicenow: { label: "ServiceNow", icon: Ticket, hue: "teal" },
  datadog: { label: "Datadog", icon: Dog, hue: "iris" },
  generic: { label: "JSON webhook", icon: Webhook, hue: "slate" },
  "network-twin": { label: "Network twin", icon: Waypoints, hue: "cyan" },
  "network-alarms": { label: "Runbook alarms", icon: BellRing, hue: "amber" },
  tmf642: { label: "TMF642", icon: RadioTower, hue: "magenta" },
  manual: { label: "Raised by hand", icon: Hand, hue: "slate" },
  platform: { label: "Platform", icon: Boxes, hue: "iris" },
};
export const kindOf = (kind) => SOURCE_KIND[kind] ?? { label: kind ?? "Source", icon: ServerCog, hue: "slate" };

export const CHANNEL = {
  email: { label: "Email", icon: Mail },
  sms: { label: "SMS", icon: Smartphone },
  whatsapp: { label: "WhatsApp", icon: MessageCircle },
  teams: { label: "Teams", icon: MessagesSquare },
  call: { label: "Phone call", icon: PhoneCall },
};

/** A severity: its icon and name in its colour (the queue's marker). `bare` shows the icon alone. */
export function SevChip({ severity, bare = false, className = "" }) {
  const s = SEVERITY[severity] ?? SEVERITY.info;
  const Icon = s.icon;
  return (
    <span className={`nal-sev is-${SEVERITY[severity] ? severity : "info"}${bare ? " is-bare" : ""} ${className}`} title={s.label}>
      <Icon size={bare ? 15 : 13} aria-hidden="true" />
      <span className={bare ? "nal-sr" : "nal-sev-text"}>{s.label}</span>
    </span>
  );
}

export function StatusChip({ status, until = null }) {
  const s = STATUS[status] ?? { label: status ?? "–", tone: "muted", icon: CircleDashed };
  const Icon = s.icon;
  return (
    <span className={`nal-status is-${s.tone} is-${status}`} title={until ? `Until ${dohaWhen(until)}` : undefined}>
      <Icon size={12} aria-hidden="true" />
      {s.label}
    </span>
  );
}

/** A monitoring tool's mark; `withName` adds its name. */
export function SourceMark({ source, size = 26, withName = false }) {
  const k = kindOf(source?.kind);
  const Icon = k.icon;
  const name = source?.name ?? k.label;
  return (
    <span className={`nal-src${withName ? " has-name" : ""}`} title={withName ? undefined : `${name} · ${k.label}`}>
      <span className={`nal-src-mark is-${k.hue}`} style={{ "--s": `${size}px` }} aria-hidden="true">
        <Icon size={Math.round(size * 0.56)} />
      </span>
      {withName ? <span className="nal-src-name">{name}</span> : <span className="nal-sr">{name}</span>}
    </span>
  );
}

// ---------- time ----------

const TZ = "Asia/Qatar";
const ms = (v) => (typeof v === "number" ? v : v ? Date.parse(v) : NaN);
/** "14:05" in Doha. */
export const dohaTime = (v) => (Number.isFinite(ms(v)) ? new Date(ms(v)).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: TZ }) : "–");
/** "Fri 27 Nov" in Doha. */
export const dohaDay = (v) => (Number.isFinite(ms(v)) ? new Date(ms(v)).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: TZ }) : "–");
/** "Fri 27 Nov, 14:05" in Doha. */
export const dohaWhen = (v) => (Number.isFinite(ms(v)) ? `${dohaDay(v)}, ${dohaTime(v)}` : "–");
/** "14:05" today, else "Thu 26 Nov, 14:05". */
export function shortWhen(v, now = Date.now()) {
  if (!Number.isFinite(ms(v))) return "–";
  return dohaDay(v) === dohaDay(now) ? dohaTime(v) : dohaWhen(v);
}
/** A length of time in minutes: "45 s", "6.4 min", "48 min", "2 h 5 min", "4 h", "3 d 4 h". */
export function mins(n) {
  const v = Number(n);
  if (n == null || !Number.isFinite(v)) return "–";
  if (v < 1) return `${Math.max(1, Math.round(v * 60))} s`;
  if (v < 10) return `${Math.round(v * 10) / 10} min`;
  if (v < 60) return `${Math.round(v)} min`;
  const total = Math.round(v);
  if (total < 48 * 60) return total % 60 ? `${Math.floor(total / 60)} h ${total % 60} min` : `${total / 60} h`;
  const hours = Math.round((total % 1440) / 60);
  return hours ? `${Math.floor(total / 1440)} d ${hours} h` : `${Math.floor(total / 1440)} d`;
}
/** How long ago, short: "now", "4 min", "1 h 20 min", "5 h", "2 d". */
export function age(v, now = Date.now()) {
  const t = ms(v);
  if (!Number.isFinite(t)) return "–";
  const m = Math.max(0, Math.round((now - t) / 60_000));
  if (m < 1) return "now";
  if (m < 60) return `${m} min`;
  if (m < 180) return m % 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m / 60} h`;
  if (m < 48 * 60) return `${Math.floor(m / 60)} h`;
  return `${Math.floor(m / 1440)} d`;
}
/** "in 12 min", "12 min ago". */
export function relative(v, now = Date.now()) {
  const t = ms(v);
  if (!Number.isFinite(t)) return "–";
  const m = Math.round((t - now) / 60_000);
  if (Math.abs(m) < 1) return "now";
  return m > 0 ? `in ${mins(m)}` : `${mins(-m)} ago`;
}

/** Re-renders every `every` ms (countdowns); returns the time. */
export function useNow(every = 15_000) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), every);
    return () => clearInterval(timer);
  }, [every]);
  return now;
}

/**
 * Where an alert stands against its SLA: the acknowledgement clock until someone acknowledges it, then the resolution
 * clock. { kind: "ack" | "resolve" | "done" | "paused", text, tone: "ok" | "warn" | "bad" | "muted", due }.
 */
export function slaOf(a, now = Date.now()) {
  const sla = a?.sla;
  if (!sla) return { kind: "none", text: "–", tone: "muted", due: null };
  if (a.status === "resolved" || a.status === "closed") {
    const missed = sla.ackBreached || sla.resolveBreached;
    return { kind: "done", text: missed ? (sla.resolveBreached ? "Resolve missed" : "Ack missed") : "Met", tone: missed ? "bad" : "ok", due: null };
  }
  if (a.status === "suppressed") return { kind: "paused", text: "Paused", tone: "muted", due: null };
  const acked = Boolean(a.acknowledgedAt);
  const due = acked ? sla.resolveDueAt : sla.ackDueAt;
  const left = (ms(due) - now) / 60_000;
  const breached = acked ? sla.resolveBreached || left < 0 : sla.ackBreached || left < 0;
  const word = acked ? "Resolve" : "Ack";
  if (!Number.isFinite(left)) return { kind: acked ? "resolve" : "ack", text: "–", tone: "muted", due };
  const whole = (m) => (m >= 1 ? Math.round(m) : m);
  if (breached) return { kind: acked ? "resolve" : "ack", word, text: `${mins(whole(Math.max(0, -left)))} over`, tone: "bad", due, breached: true };
  // The SLA's own length when the API gives it, else the time from the alert (or its acknowledgement) to the due time.
  const given = Number(acked ? sla.resolveMinutes : sla.ackMinutes);
  const window = given > 0 ? given : acked ? Math.max(1, (ms(sla.resolveDueAt) - ms(a.acknowledgedAt)) / 60_000) : Math.max(1, (ms(sla.ackDueAt) - ms(a.createdAt ?? a.firstSeenAt)) / 60_000);
  return { kind: acked ? "resolve" : "ack", word, text: mins(whole(left)), tone: left <= Math.min(5, window * 0.25) || left / window < 0.2 ? "warn" : "ok", due };
}

// ---------- numbers ----------

export const num = (n) => (n == null || !Number.isFinite(Number(n)) ? "–" : Number(n).toLocaleString("en-US"));
export const pct = (v, digits = 1) => (v == null || !Number.isFinite(Number(v)) ? "–" : `${Number(v).toFixed(digits).replace(/\.0$/, "")}%`);
export const plural = (n, word, many = `${word}s`) => `${num(n)} ${Number(n) === 1 ? word : many}`;

// ---------- people and agents ----------

const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isGuid = (id) => GUID.test(String(id ?? ""));

/** A person: their Microsoft Entra ID photo when they have an object ID, else their initials on a stable colour. */
export function PersonAvatar({ id = null, name, size = 28, ring = null }) {
  const src = isGuid(id) ? `/api/people/${String(id).toLowerCase()}/photo` : null;
  const [seen, setSeen] = useState({ src: null, ok: false });
  const settled = seen.src === src;
  return (
    <span className={`nal-avatar${ring ? ` is-${ring}` : ""}`} style={{ "--s": `${size}px` }} aria-hidden="true">
      <Avatar look={personLook(name ?? "")} />
      {src && !(settled && !seen.ok) && <img src={src} alt="" loading="lazy" decoding="async" draggable="false" className={settled && seen.ok ? "is-loaded" : undefined} onLoad={() => setSeen({ src, ok: true })} onError={() => setSeen({ src, ok: false })} />}
    </span>
  );
}

const FACE_SIZE = (size) => (size <= 22 ? "xs" : size <= 30 ? "sm" : size <= 40 ? "md" : "lg");
/** An AI agent's face (its studio portrait or crest), by key or name. */
export function AgentAvatar({ agent, size = 28, live = false }) {
  return (
    <span className="nal-agent-face" style={{ "--nal-face": `${size}px` }}>
      <Face agent={agent} size={FACE_SIZE(size)} live={live} />
    </span>
  );
}

/** Someone who did something: { kind: "person" | "agent", id, name }. */
export function WhoAvatar({ who, size = 28 }) {
  if (!who) return null;
  if (who.kind === "agent") return <AgentAvatar agent={who.id ?? who.key ?? who.name} size={size} />;
  return <PersonAvatar id={who.id} name={who.name} size={size} />;
}

/** A crew's colour token (the categorical palette): crew A, B, C… always take the same colours on every page. */
export function crewTone(crewId) {
  const id = String(crewId ?? "").replace(/^crew\s+/i, "").trim();
  const k = /^[a-z]$/i.test(id) ? id.toUpperCase().charCodeAt(0) - 65 : [...id].reduce((h, c) => h + c.charCodeAt(0), 0);
  return `is-c${k % 8}`;
}

/** A crew's name in its colour. */
export function CrewTag({ crew, size = "md" }) {
  if (!crew) return <span className="nal-crew is-none">No crew</span>;
  const id = crew.id ?? crew.name;
  return (
    <span className={`nal-crew ${crewTone(id)} is-${size}`} title={size === "dot" ? (crew.name ?? `Crew ${id}`) : undefined}>
      <i aria-hidden="true" />
      {size === "dot" ? <span className="nal-sr">{crew.name ?? `Crew ${id}`}</span> : (crew.name ?? `Crew ${id}`)}
    </span>
  );
}

/** An agent's display name from its key (the live roster's name when renamed in Admin). */
export const agentName = (key) => resolveAgent(key)?.name ?? key;

export function Who({ who, size = 24, sub = null, empty = "Unassigned" }) {
  if (!who) return <span className="nal-who is-empty">{empty}</span>;
  return (
    <span className={`nal-who is-${who.kind ?? "person"}`}>
      <WhoAvatar who={who} size={size} />
      <span className="nal-who-text">
        <span className="nal-who-name">{who.kind === "agent" ? agentName(who.id ?? who.name) : who.name}</span>
        {sub && <small>{sub}</small>}
      </span>
    </span>
  );
}

// ---------- permissions ----------

/** What this console may do: `gate("missions.manage")` → { ok, why }. "*" is the Global Administrator's alone. */
export function useGate() {
  const { me } = useAccess();
  return useCallback(
    (permission) => {
      if (!permission) return { ok: true, why: null };
      if (permission === "*") return me && !me.all ? { ok: false, why: "Only a Global Administrator can change this." } : { ok: true, why: null };
      return can(permission) ? { ok: true, why: null } : { ok: false, why: `You need the “${permissionLabel(permission)}” permission. A Global Administrator can grant it in Access management.` };
    },
    [me],
  );
}

/**
 * A button that a missing permission turns off (still focusable, with the reason as its tooltip). `busy` shows a
 * spinner; `tone`: primary (default), ghost, danger, ai, quiet.
 */
export function Btn({ gate = null, onClick, busy = false, disabled = false, icon: Icon = null, tone = "ghost", size = "md", title, children, className = "", type = "button", ...rest }) {
  const g = gate ?? { ok: true, why: null };
  const off = !g.ok || disabled || busy;
  return (
    <button
      type={type}
      className={`nal-btn is-${tone} is-${size}${!g.ok ? " is-denied" : ""} ${className}`}
      aria-disabled={off || undefined}
      aria-busy={busy || undefined}
      title={!g.ok ? g.why : title}
      onClick={(e) => {
        if (off) {
          e.preventDefault();
          return;
        }
        onClick?.(e);
      }}
      {...rest}
    >
      {busy ? <LoaderCircle size={14} className="nal-spin" aria-hidden="true" /> : Icon ? <Icon size={14} aria-hidden="true" /> : null}
      {children}
    </button>
  );
}

// ---------- frames ----------

/** A titled porcelain card. */
export function Card({ icon: Icon, title, sub, actions = null, children, className = "", bodyClass = "", id, label }) {
  return (
    <section className={`nal-card ${className}`} id={id} aria-label={label ?? (typeof title === "string" ? title : undefined)}>
      {(title || actions) && (
        <header className="nal-card-head">
          {Icon && (
            <span className="nal-card-icon" aria-hidden="true">
              <Icon size={16} />
            </span>
          )}
          <div className="nal-card-title">
            {title && <h3>{title}</h3>}
            {sub && <small>{sub}</small>}
          </div>
          {actions && <div className="nal-card-actions">{actions}</div>}
        </header>
      )}
      <div className={`nal-card-body ${bodyClass}`}>{children}</div>
    </section>
  );
}

export function Empty({ icon: Icon = Inbox, title, children, action = null, compact = false }) {
  return (
    <div className={`nal-empty${compact ? " is-compact" : ""}`}>
      <span className="nal-empty-icon" aria-hidden="true">
        <Icon size={compact ? 16 : 20} />
      </span>
      {title && <strong>{title}</strong>}
      {children && <p>{children}</p>}
      {action}
    </div>
  );
}

/** A read that failed: what happened and a way to try again. */
export function ErrorNote({ error, onRetry = null, title = "This could not be read", compact = false }) {
  const missing = error?.status === 404;
  return (
    <div className={`nal-error${compact ? " is-compact" : ""}`} role="alert">
      <span className="nal-error-icon" aria-hidden="true">
        <CircleX size={compact ? 15 : 18} />
      </span>
      <div>
        <strong>{title}</strong>
        <p>{missing ? "The NOC alert service is not answering on this server yet. It starts with the server; once it is up, this page fills in by itself." : (error?.message ?? String(error ?? "Unknown error"))}</p>
      </div>
      {onRetry && (
        <button type="button" className="nal-btn is-ghost is-sm" onClick={onRetry}>
          <RefreshCw size={13} aria-hidden="true" /> Try again
        </button>
      )}
    </div>
  );
}

/** Grey shapes where figures will be. */
export function Skeleton({ rows = 4, kpis = 0 }) {
  return (
    <div className="nal-skeleton" aria-hidden="true">
      {kpis > 0 && (
        <div className="nal-skel-kpis">
          {Array.from({ length: kpis }, (_, i) => (
            <span key={i} />
          ))}
        </div>
      )}
      {Array.from({ length: rows }, (_, i) => (
        <i key={i} style={{ width: `${92 - ((i * 17) % 30)}%` }} />
      ))}
    </div>
  );
}

/** A small notice inside a card or dialog: tone ok | warn | bad | info | ai. */
export function Note({ tone = "info", icon: Icon = Info, children, title = null }) {
  return (
    <div className={`nal-note is-${tone}`} role={tone === "bad" ? "alert" : undefined}>
      <Icon size={14} aria-hidden="true" />
      <div>
        {title && <strong>{title}</strong>}
        <span>{children}</span>
      </div>
    </div>
  );
}

/** A radio group of buttons. options: [{ value, label, count?, icon?, title? }] */
export function Segmented({ label, value, options, onChange, size = "md", className = "" }) {
  return (
    <div className={`nal-seg is-${size} ${className}`} role="radiogroup" aria-label={label}>
      {options.map((o) => {
        const Icon = o.icon;
        return (
          <button key={o.value} type="button" role="radio" aria-checked={value === o.value} title={o.title} onClick={() => onChange(o.value)}>
            {Icon && <Icon size={13} aria-hidden="true" />}
            {o.label}
            {o.count != null && <b className={o.alert ? "is-alert" : undefined}>{num(o.count)}</b>}
          </button>
        );
      })}
    </div>
  );
}

/** An on/off switch with its label. */
export function Toggle({ checked, onChange, label, disabled = false, title, hideLabel = false }) {
  return (
    <label className={`nal-toggle${disabled ? " is-off" : ""}`} title={title}>
      <input type="checkbox" role="switch" checked={Boolean(checked)} disabled={disabled} onChange={(e) => onChange?.(e.target.checked)} />
      <span className="nal-toggle-track" aria-hidden="true">
        <span />
      </span>
      <span className={hideLabel ? "nal-sr" : "nal-toggle-label"}>{label}</span>
    </label>
  );
}

/** A labelled form field. */
export function Field({ label, hint = null, children, className = "", wide = false }) {
  return (
    <label className={`nal-field${wide ? " is-wide" : ""} ${className}`}>
      <span className="nal-field-label">{label}</span>
      {children}
      {hint && <small className="nal-field-hint">{hint}</small>}
    </label>
  );
}

/** Copies `text` to the clipboard; says so for a moment. */
export function CopyButton({ text, label = "Copy", size = "sm", tone = "ghost" }) {
  const [done, setDone] = useState(false);
  const timer = useRef(null);
  useEffect(() => () => clearTimeout(timer.current), []);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const area = Object.assign(document.createElement("textarea"), { value: text });
      document.body.append(area);
      area.select();
      document.execCommand("copy");
      area.remove();
    }
    setDone(true);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setDone(false), 1800);
  };
  return (
    <button type="button" className={`nal-btn is-${tone} is-${size} nal-copy${done ? " is-done" : ""}`} onClick={copy} aria-live="polite">
      {done ? <Check size={13} aria-hidden="true" /> : <Copy size={13} aria-hidden="true" />}
      {done ? "Copied" : label}
    </button>
  );
}

// ---------- dialogs ----------

const FOCUSABLE = 'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/** Escape closes, Tab stays inside, focus returns to where it was. */
export function useDialogKeys(ref, onClose) {
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const before = document.activeElement;
    const node = ref.current;
    const first = node?.querySelector("[data-autofocus]") ?? node?.querySelector(FOCUSABLE);
    first?.focus({ preventScroll: true });
    const onKey = (e) => {
      if (!node) return;
      // Only the topmost dialog answers.
      const layers = document.querySelectorAll(".nal-layer");
      if (layers[layers.length - 1] !== node.closest(".nal-layer")) return;
      if (e.key === "Escape") {
        e.stopPropagation();
        close.current?.();
      } else if (e.key === "Tab") {
        const items = [...node.querySelectorAll(FOCUSABLE)].filter((el) => el.offsetParent !== null || el === document.activeElement);
        if (!items.length) return;
        const [a, z] = [items[0], items[items.length - 1]];
        if (e.shiftKey && document.activeElement === a) {
          e.preventDefault();
          z.focus();
        } else if (!e.shiftKey && document.activeElement === z) {
          e.preventDefault();
          a.focus();
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      if (before && typeof before.focus === "function" && document.contains(before)) before.focus({ preventScroll: true });
    };
  }, [ref]);
}

/** A centred dialog over the page. */
export function Modal({ title, sub = null, icon: Icon = null, onClose, children, footer = null, width = 520, className = "" }) {
  const ref = useRef(null);
  const titleId = useId();
  useDialogKeys(ref, onClose);
  return createPortal(
    <div className="nal-layer is-modal" role="presentation" data-raw onMouseDown={(e) => e.target === e.currentTarget && onClose?.()}>
      <div ref={ref} className={`nal-modal ${className}`} role="dialog" aria-modal="true" aria-labelledby={titleId} style={{ "--w": `${width}px` }}>
        <header className="nal-modal-head">
          {Icon && (
            <span className="nal-card-icon" aria-hidden="true">
              <Icon size={16} />
            </span>
          )}
          <div>
            <h2 id={titleId}>{title}</h2>
            {sub && <p>{sub}</p>}
          </div>
          <button type="button" className="nal-icon-btn" onClick={onClose} aria-label="Close">
            <X size={16} aria-hidden="true" />
          </button>
        </header>
        <div className="nal-modal-body">{children}</div>
        {footer && <footer className="nal-modal-foot">{footer}</footer>}
      </div>
    </div>,
    document.body,
  );
}

/** "Are you sure?" with the consequence spelt out. */
export function Confirm({ title, children, confirm = "Confirm", tone = "danger", busy = false, error = null, onConfirm, onClose, icon }) {
  return (
    <Modal
      title={title}
      icon={icon}
      onClose={onClose}
      width={460}
      footer={
        <>
          <button type="button" className="nal-btn is-ghost" onClick={onClose}>
            Cancel
          </button>
          <Btn tone={tone} busy={busy} onClick={onConfirm}>
            {confirm}
          </Btn>
        </>
      }
    >
      <div className="nal-confirm">{children}</div>
      {error && (
        <Note tone="bad" icon={CircleX}>
          {error}
        </Note>
      )}
    </Modal>
  );
}

// ---------- data ----------

/**
 * A read with its state: { data, error, loading, reload }. Reads again when `deps` change, when any `live` event
 * arrives (coalesced) and every `pollMs` while the page is visible. The last data stays while it reads again.
 */
export function useRead(load, deps = [], { pollMs = 0 } = {}) {
  const [state, setState] = useState({ data: null, error: null, loading: true });
  const loader = useRef(load);
  loader.current = load;
  const seq = useRef(0);
  const reload = useCallback(() => {
    const n = ++seq.current;
    setState((s) => (s.loading ? s : { ...s, loading: true }));
    return Promise.resolve()
      .then(() => loader.current())
      .then(
        (data) => n === seq.current && setState({ data, error: null, loading: false }),
        (error) => n === seq.current && setState((s) => ({ ...s, error, loading: false })),
      );
  }, []);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => void reload(), deps);
  useEffect(() => {
    if (!pollMs) return undefined;
    const timer = setInterval(() => document.visibilityState === "visible" && reload(), pollMs);
    return () => clearInterval(timer);
  }, [pollMs, reload]);
  return { ...state, reload, setData: (data) => setState((s) => ({ ...s, data: typeof data === "function" ? data(s.data) : data })) };
}

/** A handler for live events that runs at most once every `wait` ms (a burst of changes reads once). */
export function useCoalesced(fn, wait = 500) {
  const timer = useRef(null);
  const latest = useRef(fn);
  latest.current = fn;
  useEffect(() => () => clearTimeout(timer.current), []);
  return useCallback(() => {
    if (timer.current) return;
    timer.current = setTimeout(() => {
      timer.current = null;
      latest.current?.();
    }, wait);
  }, [wait]);
}

// ---------- charts (inline SVG) ----------

/** A container's width, followed as it changes. */
export function useWidth() {
  const [width, setWidth] = useState(0);
  const observer = useRef(null);
  const ref = useCallback((el) => {
    observer.current?.disconnect();
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => setWidth((w) => (Math.abs(w - entry.contentRect.width) < 0.5 ? w : entry.contentRect.width)));
    ro.observe(el);
    observer.current = ro;
  }, []);
  useEffect(() => () => observer.current?.disconnect(), []);
  return [ref, width];
}

const f1 = (v) => Math.round(v * 10) / 10;
function smooth(points) {
  if (points.length < 2) return "";
  let d = `M${f1(points[0][0])},${f1(points[0][1])}`;
  for (let i = 1; i < points.length; i++) {
    const [x0, y0] = points[i - 1];
    const [x1, y1] = points[i];
    const cx = (x0 + x1) / 2;
    d += `C${f1(cx)},${f1(y0)} ${f1(cx)},${f1(y1)} ${f1(x1)},${f1(y1)}`;
  }
  return d;
}
function niceTop(max) {
  if (!(max > 0)) return 1;
  const p = 10 ** Math.floor(Math.log10(max));
  return [1, 2, 2.5, 5, 10].map((m) => m * p).find((v) => v >= max) ?? max;
}

/**
 * Raised and resolved over time: two lines with soft areas. points: [{ at, raised, resolved }]; `label(at, i)` writes
 * the time axis; `axis` adds the value axis; hover or the arrow keys read each point.
 */
export function TrendChart({ points = [], height = 160, axis = true, label, timeLabel = (at) => dohaTime(at), tip = (p) => `${shortWhen(p.at)} · ${num(p.raised)} raised · ${num(p.resolved)} resolved`, compact = false }) {
  const [ref, width] = useWidth();
  const [active, setActive] = useState(null);
  const gid = useId().replace(/[^a-zA-Z0-9]/g, "");
  const n = points.length;
  const m = compact ? { l: 2, r: 2, t: 6, b: 2 } : { l: axis ? 34 : 6, r: 8, t: 10, b: 22 };
  const w = Math.max(0, width - m.l - m.r);
  const h = Math.max(0, height - m.t - m.b);
  const top = niceTop(Math.max(1, ...points.flatMap((p) => [Number(p.raised) || 0, Number(p.resolved) || 0])));
  const x = (i) => m.l + (n > 1 ? (i / (n - 1)) * w : w / 2);
  const y = (v) => m.t + h - ((Number(v) || 0) / top) * h;
  const raised = points.map((p, i) => [x(i), y(p.raised)]);
  const resolved = points.map((p, i) => [x(i), y(p.resolved)]);
  const area = (pts) => (pts.length > 1 ? `${smooth(pts)}L${f1(pts[pts.length - 1][0])},${f1(m.t + h)}L${f1(pts[0][0])},${f1(m.t + h)}Z` : "");
  const every = Math.max(1, Math.ceil(n / Math.max(1, Math.floor(w / 64))));
  const pick = (e) => {
    if (n < 2 || !w) return;
    const r = e.currentTarget.getBoundingClientRect();
    const i = Math.round(((e.clientX - r.left - m.l) / w) * (n - 1));
    setActive(Math.max(0, Math.min(n - 1, i)));
  };
  const keys = (e) => {
    const next = { ArrowRight: Math.min(n - 1, (active ?? -1) + 1), ArrowLeft: Math.max(0, (active ?? n) - 1), Home: 0, End: n - 1 }[e.key];
    if (e.key === "Escape") return setActive(null);
    if (next == null || !n) return;
    e.preventDefault();
    setActive(next);
  };
  const p = active != null ? points[active] : null;
  return (
    <div ref={ref} className={`nal-trend${compact ? " is-compact" : ""}`} style={{ height }} role="group" aria-label={`${label}. Use the arrow keys to read each point.`} tabIndex={n && !compact ? 0 : undefined} onKeyDown={compact ? undefined : keys} onBlur={() => setActive(null)}>
      {width > 0 && n > 1 && (
        <svg width={width} height={height} aria-hidden="true" onPointerMove={compact ? undefined : pick} onPointerLeave={() => setActive(null)}>
          <defs>
            <linearGradient id={`r${gid}`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" className="nal-stop-raised" stopOpacity="0.22" />
              <stop offset="1" className="nal-stop-raised" stopOpacity="0" />
            </linearGradient>
            <linearGradient id={`s${gid}`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" className="nal-stop-resolved" stopOpacity="0.16" />
              <stop offset="1" className="nal-stop-resolved" stopOpacity="0" />
            </linearGradient>
          </defs>
          {!compact &&
            [0, 0.5, 1].map((f) => (
              <g key={f}>
                <line className="nal-grid" x1={m.l} x2={m.l + w} y1={f1(y(top * f))} y2={f1(y(top * f))} />
                {axis && (
                  <text className="nal-axis" x={m.l - 6} y={y(top * f) + 3.5} textAnchor="end">
                    {num(Math.round(top * f))}
                  </text>
                )}
              </g>
            ))}
          <path d={area(raised)} fill={`url(#r${gid})`} />
          <path d={area(resolved)} fill={`url(#s${gid})`} />
          <path className="nal-line is-resolved" d={smooth(resolved)} />
          <path className="nal-line is-raised" d={smooth(raised)} />
          {!compact &&
            points.map((pt, i) =>
              (n - 1 - i) % every === 0 ? (
                <text key={pt.at} className="nal-axis" x={x(i)} y={height - 6} textAnchor={i === 0 ? "start" : i === n - 1 ? "end" : "middle"}>
                  {timeLabel(pt.at, i)}
                </text>
              ) : null,
            )}
          {p && (
            <g>
              <line className="nal-cursor" x1={x(active)} x2={x(active)} y1={m.t} y2={m.t + h} />
              <circle className="nal-dot is-raised" cx={x(active)} cy={y(p.raised)} r="3.5" />
              <circle className="nal-dot is-resolved" cx={x(active)} cy={y(p.resolved)} r="3.5" />
            </g>
          )}
        </svg>
      )}
      {p && !compact && (
        <div className={`nal-tip${x(active) > width / 2 ? " is-left" : ""}`} style={x(active) > width / 2 ? { right: width - x(active) + 10 } : { left: x(active) + 10 }} role="status">
          {tip(p)}
        </div>
      )}
    </div>
  );
}

/** Horizontal bars, largest first: rows [{ key, label, value, text?, note?, tone?, lead? }]. */
export function BarList({ rows = [], max = null, label, onPick = null, empty = "Nothing yet." }) {
  const top = max ?? Math.max(0, ...rows.map((r) => Number(r.value) || 0));
  if (!rows.length) return <p className="nal-muted nal-small">{empty}</p>;
  return (
    <ul className="nal-bars" aria-label={label}>
      {rows.map((r) => {
        const inner = (
          <>
            <span className="nal-bar-head">
              <span className="nal-bar-label">
                {r.lead}
                <span>{r.label}</span>
              </span>
              <b>{r.text ?? num(r.value)}</b>
            </span>
            <span className="nal-bar-track" aria-hidden="true">
              <span className={`is-${r.tone ?? "accent"}`} style={{ width: `${top > 0 ? Math.max(0, Math.min(1, (Number(r.value) || 0) / top)) * 100 : 0}%` }} />
            </span>
            {r.note && <small>{r.note}</small>}
          </>
        );
        return <li key={r.key}>{onPick ? <button type="button" className="nal-bar" onClick={() => onPick(r)}>{inner}</button> : <div className="nal-bar">{inner}</div>}</li>;
      })}
    </ul>
  );
}

/** One bar split into parts: [{ key, label, value, tone }] with a legend. */
export function SplitBar({ parts = [], label, legend = true }) {
  const total = parts.reduce((s, p) => s + (Number(p.value) || 0), 0);
  return (
    <div className="nal-split">
      <div className="nal-split-bar" role="img" aria-label={`${label}: ${parts.map((p) => `${p.label} ${num(p.value)}`).join(", ")}`}>
        {total > 0 ? parts.filter((p) => p.value > 0).map((p) => <span key={p.key} className={`is-${p.tone}`} style={{ flexGrow: p.value }} title={`${p.label}: ${num(p.value)}`} />) : <span className="is-empty" />}
      </div>
      {legend && (
        <ul className="nal-legend">
          {parts.map((p) => (
            <li key={p.key}>
              <i className={`is-${p.tone}`} aria-hidden="true" />
              {p.label} <b>{p.text ?? num(p.value)}</b>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** A figure tile: icon, label, the number, a note. tone: bad | warn | ok | ai | (none). */
export function Kpi({ icon: Icon, label, value, unit = null, note = null, tone = "", onClick = null, active = false, title, spark = null }) {
  const inner = (
    <>
      <span className="nal-kpi-top">
        {Icon && (
          <span className="nal-kpi-icon" aria-hidden="true">
            <Icon size={14} />
          </span>
        )}
        <span className="nal-kpi-label">{label}</span>
      </span>
      <span className="nal-kpi-value">
        {value}
        {unit && <small>{unit}</small>}
      </span>
      {note && <span className="nal-kpi-note">{note}</span>}
      {spark}
    </>
  );
  return onClick ? (
    <button type="button" className={`nal-kpi is-${tone || "plain"}${active ? " is-active" : ""}`} onClick={onClick} aria-pressed={active} title={title}>
      {inner}
    </button>
  ) : (
    <div className={`nal-kpi is-${tone || "plain"}`} title={title}>
      {inner}
    </div>
  );
}

/** The AI's state on an alert as a small mark. */
export function TriageMark({ agent, showText = false }) {
  const t = agent?.triage;
  if (!t) return showText ? <span className="nal-triage is-none">Not triaged</span> : <span className="nal-triage is-none" title="Not triaged by an AI agent">–</span>;
  const meta = {
    pending: [Hourglass, "Waiting for the AI agent", "pending"],
    running: [Sparkles, `${agent.by ?? "The AI agent"} is triaging`, "running"],
    done: [Sparkles, `Triaged by ${agent.by ?? "the AI agent"}`, "done"],
    failed: [CircleX, "The AI triage failed", "failed"],
  }[t] ?? [Sparkles, t, "done"];
  const [Icon, text, tone] = meta;
  return (
    <span className={`nal-triage is-${tone}`} title={agent.summary ? `${text}: ${agent.summary}` : text}>
      <Icon size={13} aria-hidden="true" />
      {showText ? text : <span className="nal-sr">{text}</span>}
    </span>
  );
}
