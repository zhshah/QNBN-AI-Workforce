import { useCallback } from "react";
import { AlertTriangle, ArrowRight, Box, Sparkles } from "lucide-react";
import { api } from "../../api.js";
import { usePolled } from "../dashboard/overviewKit.jsx";
import { StageFlow } from "../qnbn/networkCharts.jsx";
import { dateTime, num } from "../qnbn/qnbnKit.jsx";
import { WorkQueue } from "./EditionOverview.jsx";
import { kitIcon } from "./kitIcons.js";
import { LiveAlarms, LiveFeed } from "./LiveOperations.jsx";
import "../qnbn/qnbn.css";
import "./edition.css";

/** One board cell: text, a number, or a status shown as a badge in its tone. */
export function Cell({ value }) {
  if (value && typeof value === "object") return <span className={`aur-badge is-${value.tone === "bad" ? "bad" : value.tone === "warn" ? "warn" : value.tone === "ok" ? "ok" : "info"}`}>{value.t}</span>;
  return typeof value === "number" ? num(value) : value;
}

/** An edition's operations board (its home page's second tab): every queue and status in detail, from its records. */
export default function EditionBoard({ team = { agents: [] }, onNavigate }) {
  const board = usePolled(api.editionBoard, 30_000);
  const overview = usePolled(api.editionOverview, 60_000);
  const agentName = useCallback((key) => team.agents.find((a) => a.key === key)?.name ?? key, [team]);
  const b = board.data;
  const o = overview.data;
  if (!b) return <div className="aur-empty aur-scan">{board.error ? `The board could not be read: ${board.error}` : "Reading the operations board…"}</div>;
  return (
    <div className="aur-page ed-board" data-raw>
      <header className="aur-hero qn-hero">
        <div>
          <div className="aur-eyebrow">
            <span className="aur-pulse" style={{ "--pulse": o?.incident ? "var(--bad)" : "var(--ok)" }} /> {b.title} · live
          </div>
          <h1>
            {o?.edition.organisation ?? b.title}, <span className="aur-gradient-text">run with an AI workforce</span>
          </h1>
          <p>
            {o?.scale ? `${o.scale} · ` : ""}
            {num(b.queue.open)} {b.queue.noun[1]} on the clock · {num(b.pipeline.open)} {b.pipeline.unit} in flight{b.pipeline.atRisk ? `, ${b.pipeline.atRisk} at risk` : ""}
          </p>
        </div>
        <div className="aur-actions">
          <button type="button" className="aur-btn" onClick={() => onNavigate?.("orchestrator")}>
            <Sparkles size={15} aria-hidden="true" /> Ask the AI Orchestrator
          </button>
          <button type="button" className="aur-btn is-ghost" onClick={() => onNavigate?.("twin")}>
            <Box size={15} aria-hidden="true" /> 3D Digital Twin
          </button>
        </div>
      </header>

      {o?.incident && (
        <div className="qn-incident-banner aur-glow-border" role="alert">
          <AlertTriangle size={18} aria-hidden="true" />
          <div>
            <strong>
              {o.incident.id} · {o.incident.title}
            </strong>
            <span>
              {o.incident.detail} · opened {dateTime(o.incident.openedAt)}
            </span>
          </div>
          <button type="button" className="aur-btn is-small is-danger" onClick={() => onNavigate?.("orchestrator")}>
            Plan the response <ArrowRight size={14} aria-hidden="true" />
          </button>
        </div>
      )}

      {b.live && (
        <div className="ed-board-top">
          <LiveAlarms live={b.live} onNavigate={onNavigate} limit={10} />
          <LiveFeed live={b.live} limit={14} />
        </div>
      )}

      <div className="ed-board-top">
        <WorkQueue queue={b.queue} agentName={agentName} limit={14} />
        <section className="aur-card ed-board-flow" aria-label={b.pipeline.title}>
          <header className="xo-card-head">
            <h3>{b.pipeline.title}</h3>
            <span className="xo-card-meta">
              {num(b.pipeline.open)} {b.pipeline.unit}
              {b.pipeline.meta ? ` · ${b.pipeline.meta}` : ""}
            </span>
          </header>
          <StageFlow stages={b.pipeline.stages} order={b.pipeline.order} atRisk={b.pipeline.atRisk} />
        </section>
      </div>

      <div className="ed-board-grid">
        {b.sections.map((s) => {
          const Icon = kitIcon(s.icon);
          return (
            <section key={s.title} className="aur-card ed-board-card" aria-label={s.title}>
              <header className="xo-card-head">
                <Icon size={15} aria-hidden="true" className="xo-head-icon" />
                <h3>{s.title}</h3>
                {s.meta && <span className="xo-card-meta">{s.meta}</span>}
              </header>
              <div className="ed-table-wrap">
                <table className="ed-table">
                  <thead>
                    <tr>
                      {s.columns.map((c) => (
                        <th key={c} scope="col">
                          {c}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {s.rows.map((r, i) => (
                      <tr key={i}>
                        {r.map((c, j) => (
                          <td key={j}>
                            <Cell value={c} />
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          );
        })}
      </div>
    </div>
  );
}
