// The AI workforce on a data panel: the mission (or missions) about this piece of work, with the cast, the live steps,
// inline approvals and the value; when nobody has it yet, the primary action hands it to the AI workforce, and the
// mission it starts plays out right here.
import { useState } from "react";
import { ArrowUpRight, ChevronDown, RotateCcw, Sparkles } from "lucide-react";
import { useWorkforce } from "./useWorkforce.js";
import { MissionView } from "./MissionView.jsx";
import { HandToWorkforce } from "./HandToWorkforce.jsx";
import { clock, dayText, FINAL, money, statusOf, valueQar } from "./workforceKit.jsx";
import "./workforce.css";

const sameDay = (a, b) => dayText(a) === dayText(b);

/**
 * <WorkforcePanel context={{ kind, id, label }} playbook={{ id, args, label }} onOpenWorkflow={(id) => …} title compact />.
 * `limit` is how many missions about the work it keeps (the newest is shown in full, the others listed).
 */
export function WorkforcePanel({ context, playbook = null, onOpenWorkflow = null, title = null, compact = false, limit = 4 }) {
  const { missions, loading, error, start, reload } = useWorkforce({ kind: context?.kind ?? null, id: context?.id ?? null, limit });
  const [earlierOpen, setEarlierOpen] = useState(false);
  const latest = missions[0] ?? null;
  const earlier = missions.slice(1);
  const live = Boolean(latest && !FINAL.has(latest.status) && latest.status !== "needs_attention");
  const heading = title ?? "AI workforce";
  return (
    <section className={`aur-card wkf-panel${compact ? " is-compact" : ""}${live ? " is-live" : ""}`} aria-label={`${heading}${context?.label ? `: ${context.label}` : ""}`} data-raw>
      <header className="wkf-panel-head">
        <span className="wkf-panel-mark" aria-hidden="true">
          <Sparkles size={15} />
        </span>
        <div className="wkf-panel-titles">
          <h3>{heading}</h3>
          {context?.label ? <span className="aur-card-sub">{context.label}</span> : null}
        </div>
        {live ? (
          <span className="wkf-live">
            <i aria-hidden="true" /> Live
          </span>
        ) : latest?.status === "completed" ? (
          <span className="aur-badge is-ok">Delivered</span>
        ) : null}
      </header>
      <div className="wkf-panel-body">
        {loading && !missions.length ? (
          <div className="wkf-skeleton aur-scan" aria-busy="true">
            <span />
            <span />
            <span />
            <span className="aur-muted">Reading what the AI workforce is doing…</span>
          </div>
        ) : error && !missions.length ? (
          <div className="aur-empty wkf-error">
            The AI workforce could not be read: {error}
            <button type="button" className="wkf-link" onClick={reload}>
              <RotateCcw size={13} aria-hidden="true" /> Try again
            </button>
          </div>
        ) : !latest ? (
          <div className="wkf-idle">
            {playbook?.id ? (
              <>
                <p className="wkf-idle-lead">The AI workforce is ready to take this on, end to end, with your people, partners and clients.</p>
                <HandToWorkforce playbook={playbook.id} args={playbook.args ?? {}} label={playbook.label ?? context?.label ?? null} start={start} onOpenWorkflow={onOpenWorkflow} compact={false} />
              </>
            ) : (
              <p className="aur-empty">No mission yet for {context?.label ?? "this work"}.</p>
            )}
          </div>
        ) : (
          <>
            <MissionView key={latest.id} mission={latest} onOpenWorkflow={onOpenWorkflow} compact={compact} onChanged={reload} />
            {playbook?.id && (FINAL.has(latest.status) || latest.status === "needs_attention") ? (
              <div className="wkf-again">
                <HandToWorkforce playbook={playbook.id} args={playbook.args ?? {}} label={playbook.label ?? context?.label ?? null} start={start} onOpenWorkflow={onOpenWorkflow} compact />
                <span className="aur-muted">Hand it over again: a new mission starts with today's facts.</span>
              </div>
            ) : null}
            {earlier.length ? (
              <div className="wkf-earlier">
                <button type="button" className="wkf-link" onClick={() => setEarlierOpen((v) => !v)} aria-expanded={earlierOpen}>
                  <ChevronDown size={13} aria-hidden="true" className={earlierOpen ? "wkf-flip" : undefined} /> Earlier missions ({earlier.length})
                </button>
                {earlierOpen ? (
                  <ul className="wkf-earlier-list">
                    {earlier.map((m) => {
                      const s = statusOf(m);
                      const v = valueQar(m.value);
                      return (
                        <li key={m.id}>
                          <span className={`wkf-status is-${s.tone}`}>{s.label}</span>
                          <b className="wkf-earlier-title">{m.title}</b>
                          <span className="aur-muted">{sameDay(m.startedAt, new Date().toISOString()) ? clock(m.startedAt) : `${dayText(m.startedAt)} ${clock(m.startedAt)}`}</span>
                          {v ? <span className="wkf-amount is-ok">{money(v)}</span> : null}
                          {onOpenWorkflow ? (
                            <button type="button" className="wkf-link" onClick={() => onOpenWorkflow(m.id)} aria-label={`Open mission ${m.id}`}>
                              Open <ArrowUpRight size={13} aria-hidden="true" />
                            </button>
                          ) : null}
                        </li>
                      );
                    })}
                  </ul>
                ) : null}
              </div>
            ) : null}
          </>
        )}
      </div>
    </section>
  );
}

export default WorkforcePanel;
