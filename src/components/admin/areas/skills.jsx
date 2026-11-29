// Admin › Skills: above the organisation's own skills, the platform's: what each lets an agent do and the platform actions
// it grants in this edition (read only). Every action an agent takes is still checked against its permissions.
import { useCallback, useEffect, useState } from "react";
import { Sparkles } from "lucide-react";
import { apiRequest, useLive } from "../../../api.js";
import { RiskBadge } from "../editors/agents.skills.jsx";
import "../editors/agents.skills.css";

export default function SkillsArea() {
  const [skills, setSkills] = useState(null);
  const [error, setError] = useState(null);
  const load = useCallback(() => apiRequest("/api/skills").then(setSkills, (e) => setError(e.message)), []);
  useEffect(() => {
    load();
  }, [load]);
  const onSettings = useCallback((e) => (e.id === "agents.skills" ? load() : null), [load]);
  useLive("settings.updated", onSettings);
  if (!skills) return <div className="aur-muted">{error ? `Could not read the skills: ${error}` : "Reading the skills…"}</div>;
  const own = skills.filter((s) => !s.custom);
  return (
    <section className="sk-platform" aria-labelledby="sk-platform-title">
      <header>
        <h3 id="sk-platform-title">The platform's skills</h3>
        <p>What each one lets an agent do, and the platform actions it grants in this edition. Give skills to agents in Admin › Agents or the Agent Studio; add your own below.</p>
      </header>
      <ul>
        {own.map((s) => (
          <li key={s.key}>
            <span className="sk-platform-head">
              <Sparkles size={13} aria-hidden="true" />
              <b>{s.label}</b>
              <code>{s.key}</code>
            </span>
            <small>{s.detail}</small>
            {s.tools.length ? (
              <span className="sk-tools">
                {s.tools.map((t) => (
                  <span key={t.id} className="sk-tool" title={`${t.module} · ${t.id}`}>
                    {t.title} <RiskBadge risk={t.risk} />
                  </span>
                ))}
              </span>
            ) : (
              <span className="sk-none">{s.actions.length ? "Its actions are not offered in this edition" : "Works through the designed processes' steps: no action of its own yet"}</span>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
