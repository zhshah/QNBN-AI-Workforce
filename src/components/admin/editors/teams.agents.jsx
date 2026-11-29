import { useEffect, useState } from "react";
import { apiRequest } from "../../../api.js";
import { SettingField } from "../SettingsForm.jsx";
import "../areas/microsoft-teams.css";

/**
 * Admin › Microsoft Teams › AI agents in Teams: whether people chat with the AI agents in Teams, and with which (the
 * running edition's agents to tick; ones chosen in another edition stay chosen until removed).
 */
export default function TeamsAgents({ group, draft, set, disabled }) {
  const [agents, setAgents] = useState(null);
  useEffect(() => {
    apiRequest("/api/teams-setup").then(
      (view) => setAgents(view.agents),
      () => setAgents([]),
    );
  }, []);
  const field = (key) => group.fields.find((f) => f.key === key);
  const chosen = draft.agents ?? [];
  const toggle = (key, on) => set("agents", on ? [...new Set([...chosen, key])] : chosen.filter((k) => k !== key));
  const elsewhere = agents ? chosen.filter((k) => !agents.some((a) => a.key === k)) : [];
  return (
    <div className="mst-agents">
      <div className="set-fields">
        <SettingField field={field("enabled")} value={draft.enabled} disabled={disabled} onChange={(v) => set("enabled", v)} />
        {draft.enabled && <SettingField field={field("who")} value={draft.who} disabled={disabled} onChange={(v) => set("who", v)} />}
      </div>
      {draft.enabled && draft.who === "chosen" && (
        <div className="adm-field set-field is-wide">
          <div className="adm-field-top">
            <span>{field("agents").label}</span>
          </div>
          {!agents ? (
            <div className="aur-muted">Loading the agents…</div>
          ) : (
            <div className="set-checks" role="group" aria-label={field("agents").label}>
              {agents.map((a) => (
                <label key={a.key} className="adm-check">
                  <input type="checkbox" checked={chosen.includes(a.key)} disabled={disabled} onChange={(e) => toggle(a.key, e.target.checked)} />
                  {a.name}
                  <small>{a.title}</small>
                </label>
              ))}
            </div>
          )}
          {elsewhere.length > 0 && (
            <div className="adm-field-foot">
              <small>
                Also chosen, from another edition: {elsewhere.join(", ")}{" "}
                {!disabled && (
                  <button type="button" className="adm-link" onClick={() => set("agents", chosen.filter((k) => !elsewhere.includes(k)))}>
                    Remove them
                  </button>
                )}
              </small>
            </div>
          )}
          <div className="adm-field-foot">
            <small>{field("agents").help}</small>
          </div>
        </div>
      )}
    </div>
  );
}
