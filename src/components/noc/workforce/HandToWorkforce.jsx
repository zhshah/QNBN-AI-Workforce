// The primary action of every data panel: hand the work to the AI workforce. It starts the playbook as a real mission
// (its agents shown before it starts) and says who took it on.
import { useState } from "react";
import { ArrowUpRight, CircleCheck, LoaderCircle, RotateCcw, Sparkles, TriangleAlert } from "lucide-react";
import { start as startPlaybook } from "./workforceApi.js";
import { AgentFaces } from "./CastStrip.jsx";
import { usePlaybook } from "./workforceKit.jsx";
import "./workforce.css";

/**
 * <HandToWorkforce playbook="planning.upgrade" args={{ segment }} label="Prepare the upgrade" onStarted={(m) => …} />.
 * `onStarted({ missionId, title, context })` follows the hand-over; `onOpenWorkflow(id)` adds "Open the mission";
 * `compact` is a single button; `start(playbook, args)` replaces the hand-over call (a panel that reloads after it).
 */
export function HandToWorkforce({ playbook, args = {}, label = null, onStarted = null, onOpenWorkflow = null, compact = false, disabled = false, start = null }) {
  const meta = usePlaybook(playbook);
  const [state, setState] = useState({ phase: "idle", error: null, result: null });
  const what = label ?? meta?.label ?? "the work";
  const agents = meta?.cast?.length ? meta.cast : (meta?.agents ?? []);
  const busy = state.phase === "starting";
  const go = async () => {
    if (busy || !playbook) return;
    setState({ phase: "starting", error: null, result: null });
    try {
      const result = await (start ?? startPlaybook)(playbook, args);
      setState({ phase: "started", error: null, result });
      onStarted?.(result);
    } catch (error) {
      setState({ phase: "error", error: error.message, result: null });
    }
  };
  return (
    <div className={`wkf-hand is-${state.phase}${compact ? " is-compact" : ""}`} data-raw>
      <div className="wkf-hand-row">
        <button type="button" className="aur-btn wkf-hand-btn" onClick={go} disabled={disabled || busy || !playbook} aria-busy={busy} aria-label={`Hand to the AI workforce: ${what}`}>
          {busy ? <LoaderCircle size={16} className="wkf-spin" aria-hidden="true" /> : <Sparkles size={16} aria-hidden="true" />}
          <span className="wkf-hand-text">
            {busy ? (
              "Handing it over…"
            ) : compact ? (
              <>Hand to the AI workforce</>
            ) : (
              <>
                Hand to the AI workforce: <b>{what}</b>
              </>
            )}
          </span>
        </button>
        {!compact && agents.length ? <AgentFaces agents={agents} max={5} /> : null}
      </div>
      {!compact && meta?.describe && state.phase !== "started" ? <p className="wkf-hand-note">{meta.describe}</p> : null}
      {state.phase === "started" ? (
        <p className="wkf-hand-done" role="status">
          <CircleCheck size={15} aria-hidden="true" />
          <span>
            {state.result?.existing ? "Already under way" : "Handed over"}: <b>{state.result?.title}</b>
          </span>
          {onOpenWorkflow && state.result?.missionId ? (
            <button type="button" className="wkf-link" onClick={() => onOpenWorkflow(state.result.missionId)}>
              Open the mission <ArrowUpRight size={13} aria-hidden="true" />
            </button>
          ) : null}
        </p>
      ) : null}
      {state.phase === "error" ? (
        <p className="wkf-hand-error" role="alert">
          <TriangleAlert size={15} aria-hidden="true" />
          <span>{state.error}</span>
          <button type="button" className="wkf-link" onClick={go}>
            <RotateCcw size={13} aria-hidden="true" /> Try again
          </button>
        </p>
      ) : null}
    </div>
  );
}

export default HandToWorkforce;
