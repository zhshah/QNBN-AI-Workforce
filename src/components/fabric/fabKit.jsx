import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { AlertTriangle, ExternalLink, Loader2 } from "lucide-react";

/**
 * Loads `load(fresh)` whenever `key` changes (`every` ms: again in the background); `reload()` asks the server for a
 * fresh answer. A newer request wins over an older one; `keep` leaves the last answer on screen while the next loads.
 */
export function useFab(key, load, { every = 0, keep = false, skip = false } = {}) {
  const loadRef = useRef(load);
  const seq = useRef(0);
  const [state, setState] = useState({ data: null, error: null, loading: !skip, at: 0 });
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
    if (skip) return;
    run(false, !keep);
    if (!every) return;
    const timer = setInterval(() => {
      if (!document.hidden) run(false, false);
    }, every);
    return () => clearInterval(timer);
  }, [key, every, keep, skip, run]);
  const reload = useCallback(() => run(true, false), [run]);
  return { ...state, reload };
}

// ---------------- numbers and dates ----------------

const TZ = "Asia/Qatar";
const n = (v, digits) => v.toLocaleString("en-US", { maximumFractionDigits: digits, minimumFractionDigits: 0 });

/** 1.2M, 450K, 980; `extra` more decimals when axis ticks would otherwise read the same (1.25K, 1.3K). */
export function compact(v, extra = 0) {
  const a = Math.abs(v);
  if (a >= 1e9) return `${n(v / 1e9, 1 + extra)}B`;
  if (a >= 1e6) return `${n(v / 1e6, (a >= 1e7 ? 0 : 1) + extra)}M`;
  if (a >= 1e3) return `${n(v / 1e3, (a >= 1e4 ? 0 : 1) + extra)}K`;
  return n(v, (a >= 10 ? 0 : 1) + extra);
}

function minutes(m) {
  if (m >= 60) return `${Math.floor(m / 60)} h ${Math.round(m % 60)} min`;
  return `${n(m, m < 10 ? 1 : 0)} min`;
}

function seconds(s) {
  if (s >= 90) return `${Math.floor(s / 60)} min ${Math.round(s % 60)} s`;
  return `${n(s, s < 10 ? 1 : 0)} s`;
}

/** A value in a report's format (qar, pct, csat, minutes…); `short` for chart axes and tight spaces, `extra` decimals. */
export function fmt(v, format, { short = false, extra = 0 } = {}) {
  if (v == null || v === "" || (typeof v === "number" && !Number.isFinite(v))) return "–";
  if (typeof v === "boolean") return v ? "Yes" : "No";
  if (typeof v !== "number") return isoDate(v) ? when(v) : String(v);
  const c = (x) => compact(x, extra);
  switch (format) {
    case "qar":
      return short ? `QAR ${c(v)}` : `QAR ${n(v, 0)}`;
    case "qar2":
      return short ? `QAR ${c(v)}` : `QAR ${v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
    case "pct":
      return `${n(v, (short ? 0 : 1) + extra)}%`;
    case "pct2":
      return `${n(v, (short ? 1 : 2) + extra)}%`;
    case "csat":
      return n(v, 2 + extra);
    case "num1":
      return short ? c(v) : n(v, 1);
    case "num2":
      return short ? c(v) : n(v, 2);
    case "minutes":
      return short ? `${c(v)} min` : minutes(v);
    case "hours":
      return short ? `${c(v)} h` : `${n(v, v < 10 ? 2 : 1)} h`;
    case "days":
      return `${n(v, 1 + extra)} days`;
    case "duration":
      return short ? `${c(v)} s` : seconds(v);
    case "ms":
      return `${short ? c(v) : n(v, 0)} ms`;
    case "x":
      return `${n(v, 1 + extra)}×`;
    case "celsius":
      return `${n(v, 1 + extra)} °C`;
    case "int":
      return short ? c(v) : n(v, 0);
    default:
      return short ? c(v) : n(v, Math.abs(v) >= 100 ? 0 : 2);
  }
}

export const isoDate = (v) => typeof v === "string" && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(v);
// Hotel dates arrive as 00:00 UTC of the hotel day; moments in UTC are shown in hotel time (Doha).
export const isDay = (iso) => /T00:00:00(\.0+)?Z$/.test(iso);
export const dayLabel = (iso) => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: isDay(iso) ? "UTC" : TZ });
/** 06:30 in hotel time (axes of minute and hour series). */
export const hm = (iso) => new Date(iso).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: TZ });
export const when = (iso) =>
  isDay(iso) ? new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }) : new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: TZ });
export const clock = (iso) => new Date(iso).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", second: "2-digit", timeZone: TZ });
export const periodText = (p) => (p ? `${dayLabel(`${p.from}T00:00:00Z`)} – ${new Date(`${p.to}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" })}` : "");
export function ago(iso) {
  if (!iso) return "–";
  const s = Math.max(0, (Date.now() - Date.parse(iso)) / 1000);
  if (s < 60) return `${Math.round(s)} s ago`;
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86_400) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86_400)} days ago`;
}
/** Codes as words: "on_hold" → "On hold". */
export const words = (text) => {
  const s = String(text ?? "");
  return /^[a-z]+(_[a-z]+)+$/.test(s) ? s.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase()) : s;
};
/** "AiHoursReturned" → "AI hours returned" (columns without a label); hotel terms such as RevPAR stay whole. */
export const columnLabel = (name, labels) =>
  labels?.[name] ??
  String(name)
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/_/g, " ")
    .replace(/\b(Qar)\b/g, "QAR")
    .replace(/\bAi\b/g, "AI")
    .replace(/\b(T?)Rev PAR\b/g, "$1RevPAR")
    .replace(/\bIo T\b/g, "IoT");

/**
 * The KQL as shown to people: without the shared header's single-line `let`s this query never uses (_agent, _dEnd…),
 * so it reads like the query someone would write. Dropping unused lets does not change the result.
 */
export function tidyKql(kql) {
  let lines = String(kql ?? "").split("\n");
  for (let pass = 0; pass < 10; pass++) {
    const next = lines.filter((line, i) => {
      const m = /^let\s+([A-Za-z_]\w*)\s*=.*;\s*$/.exec(line);
      if (!m) return true;
      const word = new RegExp(`(^|[^\\w])${m[1]}(?!\\w)`);
      return lines.some((other, j) => j !== i && word.test(other));
    });
    if (next.length === lines.length) break;
    lines = next;
  }
  return lines.join("\n");
}

/** Rows as a CSV file download (values as they are: numbers plain, dates ISO). */
export function downloadCsv(filename, columns, rows) {
  const cell = (v) => {
    if (v == null) return "";
    const text = typeof v === "object" ? JSON.stringify(v) : String(v);
    return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  };
  const lines = [columns.map((c) => cell(c.label ?? c.name)).join(","), ...rows.map((r) => columns.map((c) => cell(r[c.name])).join(","))];
  const blob = new Blob([`\uFEFF${lines.join("\r\n")}\r\n`], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename.replace(/[^\w.-]+/g, "-");
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

// ---------------- small pieces ----------------

/** A Fabric-style mark (drawn here; not the product logo). */
export function FabricMark({ size = 22 }) {
  const id = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  return (
    <svg className="fab-mark" width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
      <defs>
        <linearGradient id={`${id}a`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#4fd1a8" />
          <stop offset="1" stopColor="#117865" />
        </linearGradient>
        <linearGradient id={`${id}b`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#1ea68a" />
          <stop offset="1" stopColor="#0b4f45" />
        </linearGradient>
      </defs>
      <path d="M8.5 3H21l-2.5 5H6z" fill={`url(#${id}a)`} stroke={`url(#${id}a)`} strokeWidth="1.2" strokeLinejoin="round" />
      <path d="M6.7 9.5h9.8L14 14.5H4.2z" fill={`url(#${id}b)`} stroke={`url(#${id}b)`} strokeWidth="1.2" strokeLinejoin="round" />
      <path d="M4.9 16H10l-2.5 5H2.4z" fill="#0b4f45" stroke="#0b4f45" strokeWidth="1.2" strokeLinejoin="round" />
    </svg>
  );
}

export function Loading({ text = "Reading Microsoft Fabric…" }) {
  return (
    <p className="fab-loading" role="status">
      <Loader2 size={15} className="spin" aria-hidden="true" />
      {text}
    </p>
  );
}

export function ErrorNote({ text, onRetry }) {
  return (
    <div className="fab-error" role="alert">
      <AlertTriangle size={15} aria-hidden="true" />
      <span>{text}</span>
      {onRetry && (
        <button type="button" className="fab-link" onClick={onRetry}>
          Retry
        </button>
      )}
    </div>
  );
}

/** A command (button) in a Fabric-style command bar; `href` makes it a link to Microsoft Fabric. */
export function Cmd({ icon: Icon, children, onClick, href, title, busy, disabled, primary, pressed }) {
  const cls = `fab-cmd${primary ? " is-primary" : ""}`;
  if (href !== undefined) {
    if (!href) return null;
    return (
      <a className={cls} href={href} target="_blank" rel="noreferrer" title={title}>
        {Icon && <Icon size={15} aria-hidden="true" />}
        {children}
        <ExternalLink size={12} className="fab-cmd-ext" aria-hidden="true" />
      </a>
    );
  }
  return (
    <button type="button" className={cls} onClick={onClick} title={title} disabled={disabled || busy} aria-pressed={pressed}>
      {Icon && <Icon size={15} className={busy ? "spin" : undefined} aria-hidden="true" />}
      {children}
    </button>
  );
}

/** Pill buttons for one choice (periods, views). */
export function Seg({ value, options, onChange, label, size }) {
  return (
    <div className={`fab-seg${size === "sm" ? " is-sm" : ""}`} role="radiogroup" aria-label={label}>
      {options.map((o) => (
        <button key={o.value} type="button" role="radio" aria-checked={o.value === value} className="fab-seg-btn" onClick={() => onChange(o.value)} title={o.title}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function PageTitle({ title, sub, icon: Icon, children }) {
  return (
    <div className="fab-title">
      <div className="fab-title-text">
        <h2>
          {Icon && <Icon size={19} aria-hidden="true" />}
          {title}
        </h2>
        {sub && <p>{sub}</p>}
      </div>
      {children && <div className="fab-title-actions fab-noprint">{children}</div>}
    </div>
  );
}

/** A KQL block with a copy button; `tidy` hides the header lets the query does not use. */
export function KqlBlock({ kql: full, label = "KQL", tidy = true }) {
  const kql = useMemo(() => (tidy ? tidyKql(full) : full), [full, tidy]);
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(kql);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // clipboard not available: the text can still be selected
    }
  };
  return (
    <div className="fab-kql">
      <div className="fab-kql-head">
        <span>{label}</span>
        <button type="button" className="fab-link" onClick={copy}>
          {copied ? "Copied" : "Copy"}
        </button>
      </div>
      <pre tabIndex={0}>
        <code>{kql}</code>
      </pre>
    </div>
  );
}
