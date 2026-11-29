import { useCallback, useEffect, useId, useRef, useState } from "react";
import { AlertTriangle, BedDouble, BriefcaseBusiness, CheckCircle2, ExternalLink, Headset, ListTodo, Loader2, MessageCircle, NotebookPen, PhoneCall, RefreshCw, Sparkles, Unplug, Users, Workflow } from "lucide-react";
import { dateTime, timeAgo } from "../../format.js";
import CallRecording, { callOfConversation } from "./CallRecording.jsx";

export const NOT_CONNECTED = "Dynamics 365 isn't connected in this environment";

const EVENT_ICON = { contact: Users, booking: BedDouble, ledger: BedDouble, activity: PhoneCall, opportunity: BriefcaseBusiness, case: Workflow, "case-closed": CheckCircle2, handoff: Headset, "handoff-closed": CheckCircle2, notes: NotebookPen, task: ListTodo, message: MessageCircle, reconcile: RefreshCw };

export const STATUS_META = {
  Reserved: { label: "Reserved", tone: "info", color: "var(--accent-2)" },
  CheckedIn: { label: "Checked in", tone: "ok", color: "var(--ok)" },
  CheckedOut: { label: "Checked out", tone: "muted", color: "oklch(from var(--accent) 0.679 0.026 h)" },
  NoShow: { label: "No-show", tone: "bad", color: "var(--bad)" },
  Cancelled: { label: "Cancelled", tone: "warn", color: "var(--gold)" },
};

// The booking channels of the GuestBooking table (server/guestbooking.js).
export const CHANNEL_LABEL = { website: "Hotel website", app: "Al Thuraya app", ota: "Online travel agency", agent: "Travel agent", corporate: "Corporate agreement", phone: "Phone reservations", ai: "AI concierge", walkin: "Walk-in", other: "Other" };

export const num = (value) => (value == null ? "–" : Number(value).toLocaleString("en-US"));
export const qar = (value) => (value == null ? "–" : `QAR ${Math.round(value).toLocaleString("en-US")}`);
export function qarShort(value) {
  if (value == null) return "–";
  if (value >= 1e6) return `QAR ${(value / 1e6).toFixed(value >= 1e7 ? 0 : 1)}M`;
  if (value >= 1e4) return `QAR ${Math.round(value / 1e3)}K`;
  return qar(value);
}
export const day = (iso) => (iso ? new Date(`${String(iso).slice(0, 10)}T12:00:00Z`).toLocaleDateString("en-GB", { day: "2-digit", month: "short", timeZone: "UTC" }) : "–");
export const stamp = (iso) => (iso ? dateTime(iso) : "–");
export const envShort = (label) => String(label ?? "").replace(/^Dynamics 365 /, "");
export const tierClass = (tier) => `tier tier-${String(tier ?? "member").toLowerCase()}`;

/**
 * Loads `load(fresh)` whenever `key` changes (`every` ms: again in the background); `reload()` asks the server for a
 * fresh answer. A newer request wins over an older one. `keep` leaves the last answer on screen while the next loads.
 */
export function useCrm(key, load, { every = 0, keep = false } = {}) {
  const loadRef = useRef(load);
  const seq = useRef(0);
  const [state, setState] = useState({ data: null, error: null, loading: true, at: 0 });
  useEffect(() => {
    loadRef.current = load;
  });
  const run = useCallback((fresh, reset) => {
    const id = ++seq.current;
    setState((s) => ({ ...s, data: reset ? null : s.data, error: null, loading: true }));
    loadRef.current(fresh).then(
      (data) => {
        if (id === seq.current) setState({ data, error: null, loading: false, at: Date.now() });
      },
      (error) => {
        if (id === seq.current) setState((s) => ({ ...s, error: error.message, loading: false }));
      },
    );
  }, []);
  useEffect(() => {
    run(false, !keep);
    if (!every) return;
    const timer = setInterval(() => run(false, false), every);
    return () => clearInterval(timer);
  }, [key, every, keep, run]);
  const reload = useCallback(() => run(true, false), [run]);
  return { ...state, reload };
}

/** A Dynamics-style geometric mark (drawn here; not the product logo). */
export function DynamicsMark({ size = 20 }) {
  const id = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  return (
    <svg className="crm-mark" width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
      <defs>
        <linearGradient id={`${id}a`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#4a97f2" />
          <stop offset="1" stopColor="#0d4aa8" />
        </linearGradient>
        <linearGradient id={`${id}b`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#a184f5" />
          <stop offset="1" stopColor="#4b3fa0" />
        </linearGradient>
      </defs>
      <path d="M4.5 2.5 11 5v16.5L4.5 19z" fill={`url(#${id}a)`} />
      <path d="M11 5l8.5 4.6L11 21.5z" fill={`url(#${id}b)`} />
      <path d="M11 13.2l4.3-1.1L11 21.5z" fill="#062a6b" opacity="0.35" />
    </svg>
  );
}

/** The page's command bar (children) above its title, as in a model-driven app. */
export function PageHead({ title, sub, children }) {
  return (
    <div className="crm-head">
      {children}
      <div className="crm-title">
        <h2>{title}</h2>
        {sub && <p>{sub}</p>}
      </div>
    </div>
  );
}

export function CommandBar({ label, children }) {
  return (
    <div className="crm-cmd" role="toolbar" aria-label={label}>
      {children}
    </div>
  );
}

/** A command: a button, or a link that opens Dynamics 365 in a new tab (nothing when there is no link yet). */
export function Cmd({ icon: Icon, children, onClick, href, title, busy, disabled }) {
  if (href !== undefined) {
    if (!href) return null;
    return (
      <a className="crm-cmd-btn" href={href} target="_blank" rel="noreferrer" title={title}>
        <Icon size={15} aria-hidden="true" />
        {children}
      </a>
    );
  }
  return (
    <button type="button" className="crm-cmd-btn" onClick={onClick} title={title} disabled={disabled}>
      <Icon size={15} className={busy ? "spin" : undefined} aria-hidden="true" />
      {children}
    </button>
  );
}

export function Refresh({ state, label = "Refresh" }) {
  return (
    <Cmd icon={RefreshCw} onClick={state.reload} busy={state.loading} title="Read again from Dynamics 365">
      {label}
    </Cmd>
  );
}

/** Pill tabs (Fluent style) with optional counts. */
export function Seg({ value, options, onChange, label }) {
  return (
    <div className="crm-seg" role="group" aria-label={label}>
      {options.map((o) => (
        <button key={o.id} type="button" aria-pressed={value === o.id} onClick={() => onChange(o.id)}>
          {o.label}
          {o.count != null && <span>{num(o.count)}</span>}
        </button>
      ))}
    </div>
  );
}

export function StatusChip({ status, label }) {
  const meta = STATUS_META[status];
  if (!meta && !label) return <span className="chip chip-muted">–</span>;
  return <span className={`chip chip-${meta?.tone ?? "muted"}`}>{label ?? meta.label}</span>;
}

/** A record in Dynamics 365 inside a grid or list (opens in a new tab). */
export function OpenLink({ href, children, title }) {
  if (!href) return <span>{children}</span>;
  return (
    <a className="crm-link" href={href} target="_blank" rel="noreferrer" title={title ?? "Open in Dynamics 365"} onClick={(e) => e.stopPropagation()}>
      {children}
      <ExternalLink size={11} aria-hidden="true" />
    </a>
  );
}

export function NotConnected({ reason, compact, children }) {
  return (
    <div className={`crm-empty${compact ? " is-compact" : ""}`}>
      <Unplug size={compact ? 20 : 28} aria-hidden="true" />
      <strong>{reason ?? NOT_CONNECTED}</strong>
      <p>{children ?? "No Dynamics 365 environment is configured, so these pages have nothing to read. Once Customer Service and Sales are connected in Admin › Integrations, they are read live."}</p>
    </div>
  );
}

export function ErrorNote({ error, onRetry }) {
  return (
    <div className="crm-error" role="alert">
      <AlertTriangle size={16} aria-hidden="true" />
      <span>{error}</span>
      {onRetry && (
        <button type="button" className="crm-btn" onClick={onRetry}>
          Try again
        </button>
      )}
    </div>
  );
}

export function Loading({ text = "Reading Dynamics 365…" }) {
  return (
    <div className="crm-loading" role="status">
      <Loader2 size={16} className="spin" aria-hidden="true" /> {text}
    </div>
  );
}

export const updated = (at) => (at ? `updated ${timeAgo(new Date(at).toISOString())}` : "");

/** What the agents wrote to Dynamics 365, newest first (the app's live integration feed); a logged call plays here. */
export function EventFeed({ events, limit = 12, conversations = null, onOpenConversation = null }) {
  if (!events.length) return <p className="crm-muted">The agents' next conversation, mission, sale or hand-off appears here the moment it reaches Dynamics 365.</p>;
  return (
    <ol className="crm-events">
      {events.slice(0, limit).map((e) => {
        const Icon = EVENT_ICON[e.kind] ?? Sparkles;
        const call = e.conversationId && conversations ? callOfConversation(conversations.find((c) => c.id === e.conversationId)) : null;
        return (
          <li key={`${e.at}-${e.text}`}>
            <Icon size={15} aria-hidden="true" />
            <div>
              <span>{e.text}</span>
              <small>
                {e.label} · {timeAgo(e.at)}
              </small>
              <CallRecording call={call} onOpenConversation={onOpenConversation} />
            </div>
            {e.url && <OpenLink href={e.url}>Open</OpenLink>}
          </li>
        );
      })}
    </ol>
  );
}

// ---- charts (plain SVG and CSS) ----

export function Donut({ items, size = 132, thickness = 18, value, caption }) {
  const total = items.reduce((sum, item) => sum + item.value, 0);
  const r = (size - thickness) / 2;
  const c = 2 * Math.PI * r;
  const middle = size / 2;
  let offset = 0;
  const arcs = total
    ? items
        .filter((item) => item.value > 0)
        .map((item) => {
          const length = (item.value / total) * c;
          const arc = { ...item, dash: `${length} ${c - length}`, offset: -offset };
          offset += length;
          return arc;
        })
    : [];
  return (
    <svg className="crm-donut" width={size} height={size} viewBox={`0 0 ${size} ${size}`} role="img" aria-label={items.map((i) => `${i.label} ${i.value}`).join(", ")}>
      <circle cx={middle} cy={middle} r={r} fill="none" stroke="#eef0f3" strokeWidth={thickness} />
      {arcs.map((arc) => (
        <circle key={arc.key} cx={middle} cy={middle} r={r} fill="none" stroke={arc.color} strokeWidth={thickness} strokeDasharray={arc.dash} strokeDashoffset={arc.offset} transform={`rotate(-90 ${middle} ${middle})`}>
          <title>{`${arc.label}: ${num(arc.value)}`}</title>
        </circle>
      ))}
      <text x={middle} y={middle - 2} textAnchor="middle" className="crm-donut-value">
        {value}
      </text>
      <text x={middle} y={middle + 15} textAnchor="middle" className="crm-donut-caption">
        {caption}
      </text>
    </svg>
  );
}

export function BarList({ items, format = num }) {
  const max = Math.max(1, ...items.map((item) => item.value));
  return (
    <ul className="crm-bars">
      {items.map((item) => (
        <li key={item.key} title={`${item.label}: ${format(item.value)}`}>
          <span className="crm-bars-label">{item.label}</span>
          <span className="crm-bars-track">
            <span className="crm-bars-fill" style={{ width: `${(item.value / max) * 100}%`, background: item.color }} />
          </span>
          <span className="crm-bars-value">{format(item.value)}</span>
        </li>
      ))}
    </ul>
  );
}

/** A small area chart: `points` [{ key, label, value }], with the first, peak and last points named underneath. */
export function Sparkline({ points, height = 84 }) {
  const width = 300;
  if (points.length < 2) return null;
  const max = Math.max(1, ...points.map((p) => p.value));
  const xy = points.map((p, i) => [(i / (points.length - 1)) * width, height - 4 - (p.value / max) * (height - 14)]);
  const line = xy.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(" ");
  const peak = points.reduce((best, p, i) => (p.value > points[best].value ? i : best), 0);
  return (
    <figure className="crm-spark">
      <svg viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none" role="img" aria-label={points.map((p) => `${p.label} ${p.value}`).join(", ")}>
        <polygon points={`0,${height} ${line} ${width},${height}`} fill="rgba(15, 108, 189, 0.12)" />
        <polyline points={line} fill="none" stroke="#0f6cbd" strokeWidth="2" vectorEffect="non-scaling-stroke" strokeLinejoin="round" />
        <line x1={xy[peak][0]} x2={xy[peak][0]} y1={xy[peak][1]} y2={height} stroke="#0f6cbd" strokeDasharray="3 3" vectorEffect="non-scaling-stroke" opacity="0.5" />
      </svg>
      <figcaption>
        <span>
          {points[0].label} · <b>{num(points[0].value)}</b>
        </span>
        <span>
          Peak {points[peak].label} · <b>{num(points[peak].value)}</b>
        </span>
        <span>
          {points.at(-1).label} · <b>{num(points.at(-1).value)}</b>
        </span>
      </figcaption>
    </figure>
  );
}
