import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Bot, Building2, Handshake, UserRound } from "lucide-react";
import { liveBus } from "../../../api.js";
import { nocApi } from "../nocApi.js";

/** Shared pieces of the connection designer, the order journey and the programmes (prefixes cd-, oj-, pg-). */

export const wdText = (n) => `${Number(n ?? 0).toLocaleString("en-US", { maximumFractionDigits: 1 })} working day${n === 1 ? "" : "s"}`;
export const kmText = (n, d = 1) => (n === null || n === undefined ? "–" : n < 1 ? `${Math.round(n * 1000).toLocaleString("en-US")} m` : `${Number(n).toLocaleString("en-US", { maximumFractionDigits: d })} km`);
export const dbText = (n) => (n === null || n === undefined ? "–" : `${Number(n).toFixed(2)} dB`);
export const dayDate = (iso) => (iso ? new Date(iso).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "Asia/Qatar" }) : "–");

export const RISK = {
  late: { label: "Late", tone: "is-bad" },
  at_risk: { label: "At risk", tone: "is-warn" },
  on_track: { label: "On track", tone: "is-ok" },
  ready: { label: "Ready for service", tone: "is-ok" },
  delivered: { label: "Delivered", tone: "is-ok" },
  delivered_late: { label: "Delivered late", tone: "is-warn" },
};

export function RiskBadge({ risk, text = null }) {
  const r = RISK[risk] ?? { label: risk ?? "–", tone: "is-muted" };
  return (
    <span className={`aur-badge ${r.tone}`} title={text ?? r.label}>
      {r.label}
    </span>
  );
}

const PARTY_ICON = { agent: Bot, person: UserRound, partner: Handshake, client: Building2 };
/** Who has the next move: an AI agent, a person, a partner or the client. */
export function Party({ who, compact = false }) {
  if (!who) return <span className="aur-muted">–</span>;
  const Icon = PARTY_ICON[who.kind] ?? UserRound;
  return (
    <span className={`oj-party is-${who.kind ?? "person"}`} title={[who.name, who.role].filter(Boolean).join(" · ")}>
      <Icon size={13} aria-hidden="true" />
      <span>
        <strong>{who.name}</strong>
        {!compact && who.role && <small>{who.role}</small>}
      </span>
    </span>
  );
}

/** The supply clock: working days used against R5's supply time (or the committed window); `risk` colours it when the forecast is late. */
export function ClockMeter({ clock, compact = false, risk = null }) {
  if (!clock) return null;
  const share = Math.min(1, clock.share ?? 0);
  const tone = clock.lateDays > 0 || (clock.share ?? 0) >= 1 || risk === "late" ? "is-bad" : (clock.share ?? 0) >= 0.8 || risk === "at_risk" ? "is-warn" : "is-ok";
  const left = clock.leftDays;
  return (
    <span className={`oj-clock${compact ? " is-compact" : ""}`} title={`${clock.label}: ${clock.elapsedDays} of ${clock.targetDays} working days used`}>
      <span className={`aur-meter ${tone}`} role="meter" aria-valuemin={0} aria-valuemax={clock.targetDays} aria-valuenow={Math.min(clock.targetDays, clock.elapsedDays)} aria-label={clock.label}>
        <span style={{ width: `${Math.round(share * 100)}%` }} />
      </span>
      <small>
        {clock.lateDays > 0 ? <b className="oj-late">{wdText(clock.lateDays)} late</b> : `${Math.max(0, left).toLocaleString("en-US", { maximumFractionDigits: 1 })} wd left`}
        {!compact && <span className="aur-muted"> · {clock.elapsedDays}/{clock.targetDays} wd</span>}
      </small>
    </span>
  );
}

/**
 * Reads a NOC route and keeps it current: again on the live events given (at most every `throttleMs`) and every `every`
 * ms. `reload()` reads it now; `setData` lets an action's answer replace it.
 */
export function useNocData(path, { events = [], throttleMs = 3000, every = 0 } = {}) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const seq = useRef(0);
  const last = useRef(0);
  const timer = useRef(null);
  const key = events.join("|");

  const reload = useCallback(() => {
    if (!path) return Promise.resolve(null);
    const n = ++seq.current;
    last.current = Date.now();
    return nocApi.get(path).then(
      (d) => {
        if (n === seq.current) {
          setData(d);
          setError(null);
        }
        return d;
      },
      (e) => {
        if (n === seq.current) setError(e.message);
        return null;
      },
    );
  }, [path]);

  useEffect(() => {
    setData(null);
    setError(null);
    reload();
    return () => {
      seq.current += 1;
      clearTimeout(timer.current);
    };
  }, [reload]);

  useEffect(() => {
    const types = key ? key.split("|") : [];
    if (!types.length) return undefined;
    const onEvent = () => {
      clearTimeout(timer.current);
      timer.current = setTimeout(reload, Math.max(250, throttleMs - (Date.now() - last.current)));
    };
    for (const t of types) liveBus.addEventListener(t, onEvent);
    return () => {
      for (const t of types) liveBus.removeEventListener(t, onEvent);
      clearTimeout(timer.current);
    };
  }, [key, reload, throttleMs]);

  useEffect(() => {
    if (!every) return undefined;
    const t = setInterval(() => {
      if (document.visibilityState !== "hidden") reload();
    }, every);
    return () => clearInterval(t);
  }, [every, reload]);

  return { data, error, reload, setData };
}

/** A drawer over the page: Escape and the backdrop close it, focus goes to it when it opens and back when it closes. */
export function Drawer({ label, onClose, children, className = "" }) {
  const panel = useRef(null);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const before = document.activeElement;
    panel.current?.focus();
    const onKey = (e) => e.key === "Escape" && close.current?.();
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      if (before && typeof before.focus === "function") before.focus();
    };
  }, []);
  return createPortal(
    <div className="oj-drawer-wrap" data-raw>
      <button type="button" className="oj-backdrop" aria-label="Close" tabIndex={-1} onClick={onClose} />
      <aside ref={panel} className={`oj-drawer ${className}`} role="dialog" aria-modal="true" aria-label={label} tabIndex={-1}>
        {children}
      </aside>
    </div>,
    document.body,
  );
}
