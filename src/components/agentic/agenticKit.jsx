import { useCallback, useEffect, useRef, useState } from "react";
import { useLive } from "../../api.js";
import Avatar, { agentLook, crestLook, personLook } from "../Avatar.jsx";
import { rosterAgent } from "../team.js";

/**
 * Shared pieces of the agentic pages (Foresight's goals, the Decision Room, the partner agents, learning, guardrails): a
 * loader that follows the server's live "agentic.updated" events, sparklines, rings, agent orbs and number formats.
 */

/** Loads a page's data, again on its live events (and every `every` ms as a fallback). */
export function useAgentic(part, load, { every = 20_000 } = {}) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const busy = useRef(false);
  const refresh = useCallback(async () => {
    if (busy.current) return;
    busy.current = true;
    try {
      setData(await load());
      setError(null);
    } catch (e) {
      setError(e.message);
    } finally {
      busy.current = false;
    }
  }, [load]);
  useEffect(() => {
    refresh();
    const timer = setInterval(refresh, every);
    return () => clearInterval(timer);
  }, [refresh, every]);
  useLive(
    "agentic.updated",
    useCallback((e) => {
      if (!part || e?.part === part) refresh();
    }, [part, refresh]),
  );
  return { data, error, refresh, setData };
}

export const qar = (n) => (n == null ? "–" : `QAR ${Math.round(n).toLocaleString("en-US")}`);
export const num = (n, digits = 0) => (n == null ? "–" : Number(n).toLocaleString("en-US", { maximumFractionDigits: digits, minimumFractionDigits: 0 }));
export const plural = (n, word, many = `${word}s`) => `${Number(n ?? 0).toLocaleString("en-US")} ${n === 1 ? word : many}`;

/** A measure in its unit: a share (0.987 → 98.7%), a percentage, money or a count. */
export function fmtValue(unit, v) {
  if (v == null) return "–";
  if (unit === "share") return `${(v * 100).toFixed(1)}%`;
  if (unit === "pct") return `${Number(v).toFixed(v >= 99 ? 2 : 1)}%`;
  if (unit === "qar") return qar(v);
  return num(v, 1);
}

export function ago(iso) {
  if (!iso) return "";
  const s = Math.max(0, (Date.now() - Date.parse(iso)) / 1000);
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86_400) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86_400)} d ago`;
}

export const timeOf = (iso) => (iso ? new Date(iso).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Qatar" }) : "");

/** Opens a conversation of the AI Orchestrator (it keeps the open conversation in the session). */
export function openThread(threadId, navigate) {
  if (threadId) sessionStorage.setItem("orc.thread", threadId);
  navigate?.("orchestrator");
}

/**
 * An agent's picture wherever it appears: its portrait (or the one chosen in Admin), else the crest of its role; a person or
 * an organisation without one: their initials in the brand's neutral tones (`logo`: an organisation's logo). Busy: a quiet
 * ring in the accent colour.
 */
export function AgentOrb({ agentKey, name, size = 34, busy = false, title = null, logo = null }) {
  const agent = rosterAgent(agentKey) ?? (agentKey === "orchestrator" ? null : agentKey ? { key: agentKey, name } : null);
  const look = logo ? { src: logo } : agent ? agentLook(agent) : agentKey === "orchestrator" ? crestLook({ name: name || "AI Orchestrator", title: "AI Orchestrator" }) : personLook(String(name ?? "?").replace(/^(Eng\.|Dr\.)\s+/, ""));
  return (
    <span className={`ag-face${busy ? " is-busy" : ""}${logo ? " is-logo" : ""}`} style={{ "--face": `${size}px` }} title={title ?? name} aria-hidden="true">
      <Avatar look={look} />
    </span>
  );
}

let sparkSeq = 0;
/** A small line of the recent values, with the target as a dashed line. */
export function Spark({ values, target = null, width = 220, height = 46, tone = "ai" }) {
  const [id] = useState(() => `ag-spark-${++sparkSeq}`);
  const list = (values ?? []).filter((v) => v != null && Number.isFinite(v));
  if (list.length < 2) return <svg className="ag-spark" width={width} height={height} aria-hidden="true" />;
  const all = target == null ? list : [...list, target];
  let lo = Math.min(...all);
  let hi = Math.max(...all);
  if (hi - lo < 1e-9) {
    hi += 1;
    lo -= 1;
  }
  const pad = 4;
  const x = (i) => pad + (i * (width - pad * 2)) / (list.length - 1);
  const y = (v) => height - pad - ((v - lo) / (hi - lo)) * (height - pad * 2);
  const d = list.map((v, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(" ");
  return (
    <svg className={`ag-spark is-${tone}`} width={width} height={height} viewBox={`0 0 ${width} ${height}`} aria-hidden="true">
      <defs>
        <linearGradient id={id} x1="0" x2="0" y1="0" y2="1">
          <stop offset="0%" stopColor="currentColor" stopOpacity="0.35" />
          <stop offset="100%" stopColor="currentColor" stopOpacity="0" />
        </linearGradient>
      </defs>
      {target != null && <line x1={pad} x2={width - pad} y1={y(target)} y2={y(target)} className="ag-spark-target" />}
      <path d={`${d} L${x(list.length - 1).toFixed(1)},${height - pad} L${x(0).toFixed(1)},${height - pad} Z`} fill={`url(#${id})`} />
      <path d={d} className="ag-spark-line" />
      <circle cx={x(list.length - 1)} cy={y(list.at(-1))} r="3" className="ag-spark-dot" />
    </svg>
  );
}

/** A ring gauge: a share of 1 (value / max), with a label in the middle. */
export function Ring({ value, max = 1, size = 86, stroke = 8, tone = "ai", label, sub }) {
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const share = Math.max(0, Math.min(1, max ? value / max : 0));
  return (
    <div className={`ag-ring is-${tone}`} style={{ width: size, height: size }}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden="true">
        <circle cx={size / 2} cy={size / 2} r={r} className="ag-ring-track" strokeWidth={stroke} />
        <circle cx={size / 2} cy={size / 2} r={r} className="ag-ring-value" strokeWidth={stroke} strokeDasharray={`${(c * share).toFixed(1)} ${c.toFixed(1)}`} transform={`rotate(-90 ${size / 2} ${size / 2})`} />
      </svg>
      <span className="ag-ring-label">
        <b>{label}</b>
        {sub && <small>{sub}</small>}
      </span>
    </div>
  );
}

/** An error or an empty state, in the page's own words. */
export function Note({ children, tone = "muted" }) {
  return <div className={`ag-note is-${tone}`}>{children}</div>;
}

/**
 * The head of an agentic page that lives inside another one (Foresight's goals, the Integration Hub's partner agents, the
 * AI workforce's learning): what it is for in one or two sentences, its figures and its main action.
 */
export function Lead({ icon: Icon, title, use, children = null, actions = null }) {
  return (
    <section className="ag-lead">
      <span className="ag-lead-icon" aria-hidden="true">
        <Icon size={18} />
      </span>
      <div className="ag-lead-text">
        <h2>{title}</h2>
        <p>{use}</p>
        {children && <div className="ag-hero-meta">{children}</div>}
      </div>
      {actions && <div className="ag-lead-actions">{actions}</div>}
    </section>
  );
}
