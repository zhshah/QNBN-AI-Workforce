import { useCallback, useEffect, useRef, useState } from "react";
import { useLive } from "../../../api.js";
import { can, useAccess } from "../../access/accessStore.js";
import { dashboardTab, useConsoleSettings } from "../../shell/consoleSettings.js";
import { nocApi } from "../nocApi.js";
import "./planning.css";

/** Pieces the network planning tabs share: live data, the fill bars, the maps' frames and the forecast chart. */

/** A planning endpoint, read now, every minute and whenever the network, QNBN's records or a setting change. */
export function usePlanning(path, { every = 60_000 } = {}) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const live = useRef(true);
  const timer = useRef(null);
  const load = useCallback(async () => {
    try {
      const body = await nocApi.get(path);
      if (!live.current) return;
      setData(body);
      setError(null);
    } catch (e) {
      if (live.current) setError(e.message);
    }
  }, [path]);
  // Bursts of live events (a cut moves many things at once) become one read.
  const soon = useCallback(() => {
    clearTimeout(timer.current);
    timer.current = setTimeout(load, 800);
  }, [load]);
  useEffect(() => {
    live.current = true;
    load();
    const t = setInterval(load, every);
    return () => {
      live.current = false;
      clearInterval(t);
      clearTimeout(timer.current);
    };
  }, [load, every]);
  useLive("network.updated", soon);
  useLive("qnbn.updated", soon);
  useLive("settings.updated", soon);
  return { data, error, reload: load };
}

export const pct1 = (v, d = 1) => (v === null || v === undefined || Number.isNaN(v) ? "–" : `${(v * 100).toFixed(d)}%`);
/** "1 month", "3 months", "1,250 homes". */
export const plural = (n, word, many = `${word}s`) => `${Number(n ?? 0).toLocaleString("en-US")} ${n === 1 ? word : many}`;
/** A share of fibre committed as a tone: red from the urgent share, amber from the hot one, then a watch band 20 points below (Admin › Processes). */
export const toneOf = (u, { amberPct = 80, redPct = 90 } = {}) => (u >= redPct / 100 ? "bad" : u >= amberPct / 100 ? "risk" : u >= Math.max(0, amberPct - 20) / 100 ? "warn" : "ok");
export const SEVERITY_TONE = { critical: "bad", high: "risk", medium: "warn" };
/** The map's key to those tones. */
export function mapLegend({ amberPct = 80, redPct = 90 } = {}) {
  const watch = Math.max(0, amberPct - 20);
  return [
    { tone: "bad", label: `${redPct}% or more` },
    { tone: "risk", label: `${amberPct}-${redPct}%` },
    { tone: "warn", label: `${watch}-${amberPct}%` },
    { tone: "ok", label: `Under ${watch}%` },
  ];
}
export const MAP_LEGEND = mapLegend();
export const monthYear = (iso) => (iso ? new Date(iso).toLocaleDateString("en-GB", { month: "short", year: "numeric", timeZone: "Asia/Qatar" }) : "–");

const KM_LAT = 110.574;
const kmLon = (lat) => 111.32 * Math.cos((lat * Math.PI) / 180);
/** A frame [minLon, minLat, maxLon, maxLat] around [lat, lon] points, padded and never narrower than `minKm`. */
export function frameOf(points, { pad = 0.25, minKm = 6 } = {}) {
  const list = points.filter((p) => Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1]));
  if (!list.length) return [50.7, 24.45, 51.72, 26.2];
  const lats = list.map((p) => p[0]);
  const lons = list.map((p) => p[1]);
  const mid = [(Math.min(...lats) + Math.max(...lats)) / 2, (Math.min(...lons) + Math.max(...lons)) / 2];
  const halfLat = Math.max(((Math.max(...lats) - Math.min(...lats)) / 2) * (1 + pad), minKm / 2 / KM_LAT);
  const halfLon = Math.max(((Math.max(...lons) - Math.min(...lons)) / 2) * (1 + pad), minKm / 2 / kmLon(mid[0]));
  return [mid[1] - halfLon, mid[0] - halfLat, mid[1] + halfLon, mid[0] + halfLat];
}
export const DOHA_FRAME = [51.38, 25.14, 51.64, 25.46];
export const QATAR_FRAME = [50.7, 24.45, 51.72, 26.2];

/** A bar of parts of a whole (fibres lit, reserved, held, spare), each part a tone, with an optional target marker. */
export function FillBar({ parts, total, marker = null, markerLabel = null, label, tall = false }) {
  const whole = total || parts.reduce((s, p) => s + p.value, 0) || 1;
  return (
    <div className={`pl-fill${tall ? " is-tall" : ""}`} role="img" aria-label={label ?? parts.map((p) => `${p.label} ${p.value}`).join(", ")}>
      {parts
        .filter((p) => p.value > 0)
        .map((p) => (
          <span key={p.label} className={`pl-fill-part is-${p.tone}`} style={{ width: `${Math.min(100, (p.value / whole) * 100)}%` }} title={`${p.label}: ${p.display ?? p.value}`} />
        ))}
      {marker !== null && <i className="pl-fill-marker" style={{ left: `${Math.min(100, Math.max(0, marker * 100))}%` }} title={markerLabel ?? undefined} />}
    </div>
  );
}

/** A small meter (0-1) with its tone. */
export function Meter({ value, tone = null, label }) {
  return (
    <span className="pl-meter" role="img" aria-label={label ?? pct1(value)}>
      <span className={`is-${tone ?? toneOf(value)}`} style={{ width: `${Math.max(2, Math.min(100, value * 100))}%` }} />
    </span>
  );
}

/** Lines over time against a ceiling (the fibres a cable can sell), with the month it is crossed marked. */
export function ForecastChart({ months, ceiling, total, crossAt = null, height = 170 }) {
  if (!months?.length) return null;
  const w = 560;
  const pad = { l: 38, r: 12, t: 12, b: 24 };
  const horizon = months.length - 1;
  const max = Math.max(total, ...months.map((m) => m.committed)) * 1.05;
  const x = (i) => pad.l + (i / (months.length - 1)) * (w - pad.l - pad.r);
  const y = (v) => pad.t + (1 - v / max) * (height - pad.t - pad.b);
  const line = (key) => months.map((m, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(Math.min(max, m[key])).toFixed(1)}`).join("");
  const area = `${line("committed")}L${x(months.length - 1).toFixed(1)},${y(0).toFixed(1)}L${x(0).toFixed(1)},${y(0).toFixed(1)}Z`;
  const ticks = months.filter((_, i) => i % 6 === 0);
  const cross = crossAt !== null && crossAt <= horizon ? crossAt : null;
  return (
    <svg className="pl-chart" viewBox={`0 0 ${w} ${height}`} role="img" aria-label={`Fibres committed over ${horizon} months against the ${ceiling} that can be sold${cross !== null ? `: full in month ${Math.round(cross)}` : ""}`}>
      {[0, 0.5, 1].map((f) => (
        <g key={f}>
          <line x1={pad.l} x2={w - pad.r} y1={y(total * f)} y2={y(total * f)} className="pl-chart-grid" />
          <text x={pad.l - 6} y={y(total * f) + 3} textAnchor="end" className="pl-chart-axis">
            {Math.round(total * f)}
          </text>
        </g>
      ))}
      <path d={area} className="pl-chart-area" />
      <path d={line("lit")} className="pl-chart-lit" />
      <path d={line("committed")} className="pl-chart-committed" />
      <line x1={pad.l} x2={w - pad.r} y1={y(ceiling)} y2={y(ceiling)} className="pl-chart-ceiling" />
      <text x={w - pad.r} y={y(ceiling) - 4} textAnchor="end" className="pl-chart-note">
        {ceiling} fibres can be sold
      </text>
      {cross !== null && (
        <g>
          <line x1={x(cross)} x2={x(cross)} y1={pad.t} y2={height - pad.b} className="pl-chart-cross" />
          <circle cx={x(cross)} cy={y(ceiling)} r="4" className="pl-chart-dot" />
        </g>
      )}
      {ticks.map((m) => (
        <text key={m.m} x={x(m.m)} y={height - 6} textAnchor="middle" className="pl-chart-axis">
          {m.m === 0 ? "Now" : `+${m.m} mo`}
        </text>
      ))}
    </svg>
  );
}

export const BADGES = {
  "same-cable": { label: "Same cable", tone: "bad" },
  "same-duct": { label: "Same duct", tone: "risk" },
  "same-co": { label: "Same CO/POP", tone: "warn" },
  "same-landing": { label: "Same landing", tone: "warn" },
  "no-protection": { label: "No protection", tone: "bad" },
  "record-gap": { label: "Record gap", tone: "info" },
};
/** A shared-route badge. */
export function RiskBadge({ id }) {
  const b = BADGES[id] ?? { label: id, tone: "info" };
  return <span className={`pl-badge is-${b.tone}`}>{b.label}</span>;
}

/** The planning report (a printable document) in a new tab. */
export const reportHref = () => nocApi.href("planning/report");

/**
 * Whether this person may open the planning report: it opens with Planning & growth's summary, so that dashboard's
 * permission while Admin › Dashboards restricts it (until the settings are read, as restricted).
 */
export function useReportAllowed() {
  const settings = useConsoleSettings();
  useAccess();
  return can(dashboardTab("planning", settings)?.permission ?? "dashboard.planning");
}
