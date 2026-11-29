// The AI workforce: AI agents and people working together. "Operating model" tells today's story from the signals to the
// value (who does what in every process, with real examples); "Agent 360" is one agent's whole configuration: profile,
// jobs, workflows, permissions, memory, people, job rules and performance, and the place to assign it a job; "Learning"
// is what the workforce learned from its missions: lessons the AI proposes after each one and people approve.
import { lazy, Suspense } from "react";
import { GraduationCap, Handshake, ScanFace } from "lucide-react";
import { visibleTabs } from "../access/accessStore.js";
import OperatingModel from "./OperatingModel.jsx";
import Agent360 from "./Agent360.jsx";
import "./workforce.css";

const Learning = lazy(() => import("../agentic/Learning.jsx"));

export const WORKFORCE_TABS = [
  { id: "model", label: "Operating model", sub: "Agents + people · who does what", icon: Handshake },
  { id: "agent", label: "Agent 360", sub: "Each agent's job, rules and people", icon: ScanFace },
  { id: "learning", label: "Agent Knowledge", sub: "Approved lessons and knowledge sources", icon: GraduationCap },
];
const NOTES = {
  model: "Live from today's missions, approvals and calls",
  agent: "Every rule here is enforced by the server when work is assigned or started",
  learning: "Lessons proposed by the AI and approved by people; sources indexed in Azure AI Search",
};

/**
 * The AI workforce view. `section` is "model", "agent" or "learning"; `agentKey` the agent Agent 360 shows and `tab` its page.
 * `liveKey` changes with every mission, conversation and email, `revision` with every Access management or job-rule change.
 */
export default function Workforce({ section, onSection, agentKey, onAgent, tab, onTab, team, config, hotel, workflows, calls, liveKey, revision, onOpenWorkflow, onOpenDesigner, onNavigate }) {
  // Tabs an administrator hid (Admin › Pages & tabs) are left out; the first one shown stands in for a hidden one.
  const tabs = visibleTabs("workforce", WORKFORCE_TABS);
  const current = tabs.some((t) => t.id === section) ? section : (tabs[0]?.id ?? "model");
  const agent = team.agents.some((a) => a.key === agentKey) ? agentKey : team.agents[0]?.key;
  const openAgent = (key) => {
    onAgent(key);
    onSection("agent");
  };
  return (
    <div className={`wk is-${current}`}>
      <div className="ht-bar">
        <div className="seg seg-light dz-tabs" role="tablist" aria-label="AI workforce">
          {tabs.map(({ id, label, sub, icon: Icon }) => (
            <button key={id} type="button" role="tab" aria-selected={current === id} aria-pressed={current === id} onClick={() => onSection(id)}>
              <Icon size={16} aria-hidden="true" />
              <span>
                <strong>{label}</strong>
                <small>{sub}</small>
              </span>
            </button>
          ))}
        </div>
        <p className="ht-note">{NOTES[current]}</p>
      </div>
      {current === "model" && <OperatingModel team={team} config={config} liveKey={liveKey} revision={revision} onOpenAgent={openAgent} onOpenWorkflow={onOpenWorkflow} onOpenDesigner={onOpenDesigner} onNavigate={onNavigate} />}
      {current === "agent" && <Agent360 agentKey={agent} onAgent={onAgent} tab={tab} onTab={onTab} team={team} config={config} hotel={hotel} workflows={workflows} calls={calls} liveKey={liveKey} revision={revision} onOpenWorkflow={onOpenWorkflow} onOpenDesigner={onOpenDesigner} onNavigate={onNavigate} />}
      {current === "learning" && (
        <Suspense fallback={<div className="wk-loading">Loading what the workforce learned…</div>}>
          <Learning onOpenWorkflow={onOpenWorkflow} onNavigate={onNavigate} />
        </Suspense>
      )}
    </div>
  );
}
