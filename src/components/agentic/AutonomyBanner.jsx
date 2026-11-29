import { useCallback, useEffect, useState } from "react";
import { OctagonPause } from "lucide-react";
import { api, useLive } from "../../api.js";
import "./agentic.css";

/** Across the console while every agent's autonomy is paused (Guardrails): who paused it, and a way back. */
export default function AutonomyBanner({ can, onOpen }) {
  const [halted, setHalted] = useState(null);
  const load = useCallback(() => {
    api.guardrails().then((g) => setHalted(g.halted ?? null), () => {});
  }, []);
  useEffect(() => {
    load();
  }, [load]);
  useLive("agentic.updated", useCallback((e) => e?.part === "guardrails" && load(), [load]));
  if (!halted) return null;
  return (
    <div className="ag-banner" role="status">
      <OctagonPause size={18} style={{ color: "var(--bad)" }} />
      <span>
        <b>Autonomy paused</b> by {halted.by} at {halted.clock}
        {halted.reason ? `: ${halted.reason}` : ""}. Every agent action waits for a person.
      </span>
      <button type="button" className="aur-btn is-ghost is-small" onClick={onOpen}>
        Guardrails
      </button>
      {can?.("autonomy.policy") && (
        <button type="button" className="aur-btn is-small" onClick={() => api.resumeAutonomy().then(load, () => {})}>
          Resume
        </button>
      )}
    </div>
  );
}
