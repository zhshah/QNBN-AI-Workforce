import { useCallback, useEffect, useRef, useState } from "react";
import { useLive } from "../../../api.js";
import { nocApi } from "../nocApi.js";

/**
 * Small pieces the CTO's view and the Security tab share: a live loader (polls, and reloads on the console's live events,
 * at most every few seconds), severity and status badges, and the formats.
 */
export function useNocView(path, { events = [], every = 60_000, throttle = 2500 } = {}) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(false);
  const last = useRef(0);
  const pending = useRef(null);
  const busy = useRef(false);
  const load = useCallback(async () => {
    if (busy.current) return;
    busy.current = true;
    setLoading(true);
    try {
      setData(await nocApi.get(path));
      setError(null);
    } catch (e) {
      setError(e.message);
    } finally {
      busy.current = false;
      last.current = Date.now();
      setLoading(false);
    }
  }, [path]);
  // Live events come in bursts (a twin change, then the records): one reload, a moment later.
  const soon = useCallback(() => {
    if (pending.current) return;
    const wait = Math.max(0, throttle - (Date.now() - last.current));
    pending.current = setTimeout(() => {
      pending.current = null;
      load();
    }, wait);
  }, [load, throttle]);
  useEffect(() => {
    load();
    const t = setInterval(load, every);
    return () => {
      clearInterval(t);
      clearTimeout(pending.current);
      pending.current = null;
    };
  }, [load, every]);
  useLive(events[0] ?? "noc.none", soon);
  useLive(events[1] ?? "noc.none", soon);
  useLive(events[2] ?? "noc.none", soon);
  return { data, error, loading, reload: load, setData };
}

export const SEVERITY_TONE = { critical: "is-bad", high: "is-bad", medium: "is-warn", low: "is-info" };
export const STATE_TONE = { ok: "is-ok", warning: "is-warn", critical: "is-bad", cut: "is-bad", degraded: "is-warn", at_risk: "is-warn" };
export const STATE_LABEL = { ok: "OK", warning: "Warning", critical: "Critical", cut: "Cut", degraded: "Degrading", at_risk: "Digging near" };

export function Sev({ level, label }) {
  return <span className={`aur-badge tech-sev ${SEVERITY_TONE[level] ?? "is-muted"}`}>{label ?? level}</span>;
}

export const fmt = {
  num: (v) => (v == null || Number.isNaN(Number(v)) ? "–" : Number(v).toLocaleString("en-US")),
  pct3: (v) => (v == null ? "–" : `${Number(v).toFixed(3)}%`),
  pct: (v, d = 0) => (v == null ? "–" : `${(Number(v) * 100).toFixed(d)}%`),
  hours: (v) => (v == null ? "–" : `${Number(v).toFixed(1)} h`),
  days: (v) => (v == null ? "–" : `${Number(v).toFixed(1)} days`),
  temp: (v) => (v == null || !Number.isFinite(Number(v)) ? "–" : `${Number(v).toFixed(1)} °C`),
  share: (v) => (v == null || !Number.isFinite(Number(v)) ? "–" : `${Math.round(Number(v))}%`),
  qar: (n) => {
    const v = Number(n) || 0;
    if (Math.abs(v) >= 1_000_000) return `QAR ${(v / 1_000_000).toFixed(2)}M`;
    if (Math.abs(v) >= 10_000) return `QAR ${Math.round(v / 1000)}k`;
    return `QAR ${Math.round(v).toLocaleString("en-US")}`;
  },
  when: (iso) => (iso ? new Date(iso).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Qatar" }) : "–"),
  dayTime: (iso) => (iso ? new Date(iso).toLocaleString("en-GB", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Asia/Qatar" }) : "–"),
  trend: (pctChange, { lowerIsBetter = true } = {}) => {
    if (pctChange == null || !Number.isFinite(pctChange)) return { text: "no trend yet", tone: "is-muted" };
    if (pctChange === 0) return { text: "flat on the 8 weeks before", tone: "is-muted" };
    const better = lowerIsBetter ? pctChange < 0 : pctChange > 0;
    return { text: `${pctChange > 0 ? "+" : ""}${pctChange}% on the 8 weeks before`, tone: better ? "is-ok" : "is-warn" };
  },
};

/** "1 cable fault", "3 cable faults". */
export const plural = (n, word, many = `${word}s`) => `${fmt.num(n)} ${Number(n) === 1 ? word : many}`;

/** How long ago, in minutes or hours. */
export function since(iso, now = Date.now()) {
  if (!iso) return "–";
  const m = Math.round((now - Date.parse(iso)) / 60_000);
  if (m < 1) return "just now";
  if (m < 60) return `${m} min ago`;
  const h = Math.floor(m / 60);
  return h < 48 ? `${h} h ${m % 60 ? `${m % 60} min ` : ""}ago` : `${Math.round(h / 24)} days ago`;
}
