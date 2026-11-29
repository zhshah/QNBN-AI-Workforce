import { useEffect, useState } from "react";

/** Small pieces the Telecommunications pages share: formats, SLA countdowns, gauges and charts drawn in SVG. */
export const qar = (n, compact = false) => {
  const v = Number(n) || 0;
  if (compact && Math.abs(v) >= 1_000_000) return `QAR ${(v / 1_000_000).toFixed(v >= 10_000_000 ? 1 : 2)}M`;
  if (compact && Math.abs(v) >= 10_000) return `QAR ${Math.round(v / 1000)}k`;
  return `QAR ${Math.round(v).toLocaleString("en-US")}`;
};
export const pct = (v, digits = 1) => (v === null || v === undefined ? "–" : `${(v * 100).toFixed(digits)}%`);
export const num = (v) => Number(v ?? 0).toLocaleString("en-US");
export const shortDate = (iso) => (iso ? new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "Asia/Qatar" }) : "–");
export const dateTime = (iso) => (iso ? new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Asia/Qatar" }) : "–");
export function ago(iso, now = Date.now()) {
  if (!iso) return "–";
  const m = Math.round((now - Date.parse(iso)) / 60_000);
  if (m < 1) return "just now";
  if (m < 60) return `${m} min ago`;
  if (m < 48 * 60) return `${Math.round(m / 60)} h ago`;
  return `${Math.round(m / 1440)} days ago`;
}
export function dueIn(iso, now = Date.now()) {
  if (!iso) return "–";
  const m = Math.round((Date.parse(iso) - now) / 60_000);
  const a = Math.abs(m);
  const text = a < 60 ? `${a} min` : a < 48 * 60 ? `${Math.floor(a / 60)} h ${a % 60 ? `${a % 60} min` : ""}`.trim() : `${Math.round(a / 1440)} days`;
  return m >= 0 ? `in ${text}` : `${text} late`;
}

/** Re-renders every `ms` (live countdowns). */
export function useNow(ms = 30_000) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(t);
  }, [ms]);
  return now;
}

export const PRIORITY_TONE = { P1: "is-bad", P2: "is-warn", P3: "is-info", P4: "is-muted" };
export const STAGE_ORDER = ["Received", "Feasibility", "Quoted", "Approved", "Survey", "Permits", "Civil works", "Splicing", "OTDR acceptance", "Handover"];
export const PRODUCT_LABEL = { "P2P-2": "Point to Point (2 fibres)", "P2P-1F": "Point to Point (1 fibre)", "CO-CO": "CO to CO", MBH: "Mobile backhaul", "C2C-2": "Cabinet to cabinet", C2NSE: "National security sub-ring", GPON: "GPON wholesale", COLO: "Colocation", XC: "Cross-connect" };
export const PRODUCT_COLOR = { "P2P-2": "#5b8cff", "P2P-1F": "#7aa2ff", "CO-CO": "#a78bfa", MBH: "#22d3ee", "C2C-2": "#2ee6c5", C2NSE: "#f472b6", GPON: "#fbbf24", COLO: "#94a3b8", XC: "#64748b" };

/** How much of a ticket's repair time has gone: a bar that turns amber, then red. */
export function SlaMeter({ openedAt, dueAt, restoredAt = null, now = Date.now() }) {
  if (!openedAt || !dueAt) return <span className="aur-muted">–</span>;
  const total = Date.parse(dueAt) - Date.parse(openedAt);
  const used = (restoredAt ? Date.parse(restoredAt) : now) - Date.parse(openedAt);
  const share = total > 0 ? used / total : 1;
  const tone = share >= 1 ? "is-bad" : share >= 0.75 ? "is-warn" : "is-ok";
  return (
    <span className="qn-sla" title={`Repair due ${dateTime(dueAt)}`}>
      <span className={`aur-meter ${tone}`}>
        <span style={{ width: `${Math.min(100, Math.max(4, share * 100))}%` }} />
      </span>
      <small className={share >= 1 ? "qn-late" : ""}>{restoredAt ? "restored" : dueIn(dueAt, now)}</small>
    </span>
  );
}

/** A regulator target: the value against its threshold on a half-ring (80% to 100%). */
export function TargetGauge({ label, value, target, note }) {
  const v = value ?? 0;
  const ok = value !== null && value >= target;
  const r = 52;
  const len = Math.PI * r;
  const at = (x) => len * Math.min(1, Math.max(0, (x - 0.8) / 0.2));
  const id = `g-${label.replace(/\W/g, "")}`;
  const angle = Math.PI * (1 - Math.min(1, Math.max(0, (target - 0.8) / 0.2)));
  return (
    <figure className={`qn-gauge ${ok ? "is-ok" : "is-bad"}`}>
      <svg viewBox="0 0 132 76" role="img" aria-label={`${label}: ${pct(value)} against a target of ${pct(target, 0)}`}>
        <defs>
          <linearGradient id={id} x1="0" x2="1">
            <stop offset="0" stopColor={ok ? "#22d3ee" : "#fb7185"} />
            <stop offset="1" stopColor={ok ? "#34d399" : "#f59e0b"} />
          </linearGradient>
        </defs>
        <path d={`M ${66 - r} 70 A ${r} ${r} 0 0 1 ${66 + r} 70`} className="qn-gauge-track" />
        <path d={`M ${66 - r} 70 A ${r} ${r} 0 0 1 ${66 + r} 70`} className="qn-gauge-value" stroke={`url(#${id})`} strokeDasharray={`${at(v)} ${len}`} />
        <line x1={66 + (r - 9) * Math.cos(angle)} y1={70 - (r - 9) * Math.sin(angle)} x2={66 + (r + 7) * Math.cos(angle)} y2={70 - (r + 7) * Math.sin(angle)} className="qn-gauge-target" />
      </svg>
      <figcaption>
        <strong>{pct(value)}</strong>
        <span>{label}</span>
        <small>
          target {pct(target, 0)}
          {note ? ` · ${note}` : ""}
        </small>
      </figcaption>
    </figure>
  );
}

/** Vertical bars with an optional line (e.g. monthly charges and credits). */
export function Bars({ data, value, line = null, label, format = (v) => v, height = 150 }) {
  const max = Math.max(1, ...data.map(value));
  const lmax = line ? Math.max(1, ...data.map(line)) : 1;
  const w = 100 / Math.max(1, data.length);
  return (
    <svg className="qn-bars" viewBox={`0 0 100 ${height}`} preserveAspectRatio="none" role="img" aria-label="Bar chart">
      <defs>
        <linearGradient id="qn-bar" x1="0" x2="0" y1="0" y2="1">
          <stop offset="0" stopColor="#6b98ff" />
          <stop offset="1" stopColor="#a78bfa" stopOpacity="0.35" />
        </linearGradient>
      </defs>
      {data.map((d, i) => {
        const h = (value(d) / max) * (height - 18);
        return (
          <rect key={i} x={i * w + w * 0.18} y={height - 14 - h} width={w * 0.64} height={Math.max(0.5, h)} rx="0.8" fill="url(#qn-bar)">
            <title>{`${label(d)}: ${format(value(d))}`}</title>
          </rect>
        );
      })}
      {line && <polyline fill="none" stroke="#fb7185" strokeWidth="1.6" vectorEffect="non-scaling-stroke" points={data.map((d, i) => `${i * w + w / 2},${height - 14 - (line(d) / lmax) * (height - 40)}`).join(" ")} />}
    </svg>
  );
}

/** Horizontal bars with labels and values. */
export function HBars({ rows, max = null }) {
  const top = max ?? Math.max(1, ...rows.map((r) => r.value));
  return (
    <ul className="qn-hbars">
      {rows.map((r) => (
        <li key={r.key ?? r.label}>
          <span className="qn-hbars-label">{r.label}</span>
          <span className="qn-hbars-track">
            <span style={{ width: `${(r.value / top) * 100}%`, background: r.color ?? undefined }} />
          </span>
          <b>{r.display ?? num(r.value)}</b>
        </li>
      ))}
    </ul>
  );
}

/** A donut with its legend (shares of a whole). */
export function Donut({ rows, center, sub }) {
  const total = rows.reduce((s, r) => s + r.value, 0) || 1;
  let acc = 0;
  const r = 38;
  const c = 2 * Math.PI * r;
  return (
    <div className="qn-donut">
      <svg viewBox="0 0 100 100" role="img" aria-label="Share chart">
        <circle cx="50" cy="50" r={r} className="qn-donut-track" />
        {rows.map((row) => {
          const len = (row.value / total) * c;
          const el = <circle key={row.label} cx="50" cy="50" r={r} fill="none" stroke={row.color} strokeWidth="11" strokeDasharray={`${Math.max(0, len - 0.8)} ${c}`} strokeDashoffset={-acc} transform="rotate(-90 50 50)" />;
          acc += len;
          return el;
        })}
        <text x="50" y="49" textAnchor="middle" className="qn-donut-center">
          {center}
        </text>
        <text x="50" y="61" textAnchor="middle" className="qn-donut-sub">
          {sub}
        </text>
      </svg>
      <ul>
        {rows.map((row) => (
          <li key={row.label}>
            <i style={{ background: row.color }} />
            <span>{row.label}</span>
            <b>{pct(row.value / total, 0)}</b>
          </li>
        ))}
      </ul>
    </div>
  );
}
