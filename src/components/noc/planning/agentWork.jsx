// The AI workforce on the planning pages: which piece of planning work (a cable, a circuit, an area, a programme, an
// order, a GBI segment) the agents have in hand, as a small tag on the lists, and the decisions their planning missions
// wait for, decided right here (server/noc/planning-playbooks.js builds the missions; the workforce foundation runs them).
import { useMemo } from "react";
import { ArrowUpRight, Hourglass, Sparkles, UsersRound } from "lucide-react";
import { useWorkforce } from "../workforce/useWorkforce.js";
import { WaitingCard } from "../workforce/MissionView.jsx";
import { FINAL, money } from "../workforce/workforceKit.jsx";
import { plural } from "./planningKit.jsx";
import "./agents.css";

/** The latest AI workforce mission about each piece of work of one kind ("capacity", "order"…), by the work's id. */
export function useAgentWork(kind, { limit = 50 } = {}) {
  const { missions } = useWorkforce({ kind, limit });
  return useMemo(() => {
    const byId = new Map();
    for (const m of missions) {
      const id = m.context?.id;
      if (id !== null && id !== undefined && !byId.has(String(id))) byId.set(String(id), m);
    }
    return byId;
  }, [missions]);
}

function tagOf(m) {
  if (m.status === "completed") return ["Done by the agents", "ok"];
  if (m.status === "cancelled" || m.status === "rejected") return ["Stopped", "muted"];
  if (m.status === "needs_attention" || m.status === "failed") return ["Needs a person", "bad"];
  if ((m.waiting ?? []).some((w) => w.actions)) return ["Waiting for a decision", "warn"];
  return ["Agents on it", "ai"];
}

/** A small tag on a list row: what the AI workforce is doing about it (nothing when no mission is about it). */
export function AgentTag({ mission }) {
  if (!mission) return null;
  const [text, tone] = tagOf(mission);
  return (
    <span className={`pla-tag is-${tone}`} title={mission.title}>
      <Sparkles size={11} aria-hidden="true" />
      {text}
    </span>
  );
}

/**
 * The decisions the agents' planning work waits for (approvals of capex, purchase orders and free days), decided here,
 * and the tasks with QNBN's people the missions wait on.
 */
export function PlanningDecisions({ onOpenWorkflow = null, limit = 4 }) {
  const { missions, loading, error, reload } = useWorkforce({ kind: "area", id: "planning", limit: 50 });
  const waits = missions.filter((m) => !FINAL.has(m.status)).flatMap((m) => (m.waiting ?? []).filter((w) => w.actions).map((w) => ({ m, w })));
  const decisions = waits.filter((x) => x.w.kind !== "person");
  const tasks = waits.filter((x) => x.w.kind === "person");
  const atStake = decisions.reduce((s, x) => s + (Number(x.w.amountQar) || 0), 0);
  return (
    <section className="aur-card pla-decisions" aria-label="Decisions waiting on the planning manager" data-raw>
      <header className="aur-card-head">
        <Hourglass size={16} aria-hidden="true" />
        <div>
          <h2>Decisions waiting on the planning manager</h2>
          <span className="aur-card-sub">{decisions.length ? `${plural(decisions.length, "approval")} in the agents' planning work${atStake ? ` · ${money(atStake)} at stake` : ""}` : "what the agents' planning work asks you to approve"}</span>
        </div>
        {decisions.length ? <span className="pla-count">{decisions.length}</span> : null}
      </header>
      <div className="aur-card-body pla-decisions-body">
        {loading && !missions.length ? (
          <div className="aur-empty aur-scan">Reading what the agents' planning work waits for…</div>
        ) : error && !missions.length ? (
          <div className="aur-empty">The agents' planning work could not be read: {error}</div>
        ) : decisions.length ? (
          <ul className="pla-decision-list">
            {decisions.slice(0, limit).map(({ m, w }) => (
              <li key={`${m.id}-${w.requestId ?? w.stepKey}`}>
                <div className="pla-decision-about">
                  <span>{m.context?.label ?? m.title}</span>
                  {onOpenWorkflow ? (
                    <button type="button" className="wkf-link" onClick={() => onOpenWorkflow(m.id)} aria-label={`Open mission ${m.id}: ${m.title}`}>
                      Open <ArrowUpRight size={13} aria-hidden="true" />
                    </button>
                  ) : null}
                </div>
                <WaitingCard mission={m} wait={w} onDecided={reload} />
              </li>
            ))}
          </ul>
        ) : (
          <p className="pla-none">Nothing waits on you. When the agents need a capex, a purchase order or free days approved, it comes here first, with the facts to decide.</p>
        )}
        {decisions.length > limit ? <p className="pla-more">And {plural(decisions.length - limit, "more decision")} in the missions.</p> : null}
        {tasks.length ? (
          <div className="pla-tasks">
            <h3>
              <UsersRound size={14} aria-hidden="true" /> With QNBN's people ({tasks.length})
            </h3>
            <ul>
              {tasks.slice(0, 4).map(({ m, w }) => (
                <li key={`${m.id}-${w.requestId ?? w.stepKey}`}>
                  <b>{w.who}</b>
                  <span title={w.title}>{w.title}</span>
                  <small>{m.context?.label ?? m.title}</small>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </div>
    </section>
  );
}
