// The business twin's card kit: KPI tiles, stats, card heads, bars, sparklines and the AI's insight blocks.
import { Sparkles } from "lucide-react";

export function Kpi({ icon: Icon, label, value, sub, tone }) {
  return (
    <div className={`bt-kpi${tone ? ` tone-${tone}` : ""}`}>
      <span className="bt-kpi-icon">
        <Icon size={18} aria-hidden="true" />
      </span>
      <span className="bt-kpi-text">
        <small>{label}</small>
        <b>{value}</b>
        {sub && <em>{sub}</em>}
      </span>
    </div>
  );
}

export function Stat({ label, value, tone, sub }) {
  return (
    <div className={`bt-stat${tone ? ` tone-${tone}` : ""}`}>
      <small>{label}</small>
      <b>{value}</b>
      {sub && <em>{sub}</em>}
    </div>
  );
}

export function Head({ icon: Icon, kicker, title, tone = "ok", children }) {
  return (
    <div className="bt-head">
      <span className={`bt-head-icon tone-${tone}`}>
        <Icon size={18} aria-hidden="true" />
      </span>
      <span>
        <small>{kicker}</small>
        <b>{title}</b>
        {children}
      </span>
    </div>
  );
}

export function Bar({ value, max = 100, tone = "ok" }) {
  return (
    <span className={`bt-bar tone-${tone}`}>
      <i style={{ width: `${Math.max(2, Math.min(100, (value / max) * 100))}%` }} />
    </span>
  );
}

export function Actions({ children }) {
  return <div className="bt-actions">{children}</div>;
}

/** The last hour of a reading as a small line with its area, the newest value at the end. */
export function Trend({ label, values, unit = "", color = "#0ea5e9", digits = 0 }) {
  const list = (values ?? []).filter((v) => v != null);
  if (list.length < 2) return null;
  const w = 220;
  const h = 34;
  const lo = Math.min(...list);
  const hi = Math.max(...list);
  const span = hi - lo || 1;
  const x = (i) => (i / (list.length - 1)) * w;
  const y = (v) => h - 3 - ((v - lo) / span) * (h - 8);
  const line = list.map((v, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join("");
  const last = list.at(-1);
  return (
    <div className="bt-trend">
      <span className="bt-trend-head">
        <small>{label}</small>
        <b>
          {Number(last).toLocaleString("en-US", { maximumFractionDigits: digits, minimumFractionDigits: digits })}
          {unit && <em>{unit}</em>}
        </b>
      </span>
      <svg viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" aria-hidden="true">
        <path d={`${line}L${w},${h}L0,${h}Z`} fill={color} opacity="0.12" />
        <path d={line} fill="none" stroke={color} strokeWidth="1.8" vectorEffect="non-scaling-stroke" />
        <circle cx={x(list.length - 1)} cy={y(last)} r="2.6" fill={color} />
      </svg>
      <span className="bt-trend-axis">
        <i>60 min ago</i>
        <i>now</i>
      </span>
    </div>
  );
}

const KIND_LABEL = { risk: "AI prediction", opportunity: "AI opportunity" };
const qarText = (n) => `QAR ${Math.round(n ?? 0).toLocaleString("en-US")}`;

/** What the AI sees in the sensors: the finding, its confidence and value, and the next best action for the agents. */
export function InsightBlock({ insight, onAct }) {
  const tone = insight.severity === "warning" || insight.severity === "critical" ? "warn" : insight.kind === "opportunity" ? "info" : "watch";
  return (
    <div className={`bt-insight tone-${tone}`}>
      <span className="bt-insight-head">
        <Sparkles size={13} aria-hidden="true" /> {KIND_LABEL[insight.kind] ?? "AI insight"} · {Math.round((insight.confidence ?? 0) * 100)}% confident
        {insight.valueQar ? <em>{`${qarText(insight.valueQar)} ${insight.valueLabel ?? ""}`.trim()}</em> : null}
      </span>
      <b>{insight.title}</b>
      <p>{insight.detail}</p>
      {insight.nba && onAct && (
        <button type="button" className="bt-btn is-primary" onClick={() => onAct(insight)}>
          <Sparkles size={14} aria-hidden="true" /> {insight.nba.title}
        </button>
      )}
    </div>
  );
}
