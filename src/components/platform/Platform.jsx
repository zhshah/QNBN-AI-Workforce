import { lazy, Suspense } from "react";
import { BadgeCheck, Bot, Cloud, Factory, Network, ShieldCheck, Sparkles, Target, Waypoints } from "lucide-react";
import { visibleTabs } from "../access/accessStore.js";
import { industryChangesOn, useConsoleSettings } from "../shell/consoleSettings.js";
import { Agent365Page, M365CopilotPage } from "../copilot/CopilotSteps.jsx";
import MicrosoftCloud from "../cloud/MicrosoftCloud.jsx";
import AutonomousOps from "../ops/AutonomousOps.jsx";
import IndustryStudio from "../industry/IndustryStudio.jsx";
import TeamsMark from "../teams/TeamsMark.jsx";
import TeamsPage from "../teams/TeamsPage.jsx";
import TrustCenter from "../trust/TrustCenter.jsx";
import BusinessCase from "./BusinessCase.jsx";
import DataFlow from "./DataFlow.jsx";
import "./platform.css";

// The 3D map loads its engine (three.js) only when it is opened.
const Estate = lazy(() => import("../estate/Estate.jsx"));

// The Teams mark in the text colour, sized like the other tabs' icons.
const TeamsIcon = ({ size }) => <TeamsMark size={size} mono />;

export const PLATFORM_TABS = [
  { id: "business", label: "Business case", sub: "Challenge · impact · reuse", icon: Target },
  { id: "estate", label: "Live architecture", sub: "Every resource, live", icon: Network },
  { id: "ops", label: "Autonomous operations", sub: "Predict · decide · act · value", icon: Bot },
  { id: "industry", label: "Industry studio", sub: "Hotel · bank · retail · health · telecom", icon: Factory },
  { id: "trust", label: "Trust center", sub: "Identity · Responsible AI · audit", icon: ShieldCheck },
  { id: "cloud", label: "Microsoft Cloud", sub: "Azure · Microsoft 365 · Dynamics 365 · Fabric", icon: Cloud },
  { id: "teams", label: "Microsoft Teams", sub: "Approvals · alerts · chat", icon: TeamsIcon },
  { id: "m365", label: "Microsoft 365 Copilot", sub: "3 steps · agents in Copilot Chat", icon: Sparkles },
  { id: "agent365", label: "Microsoft Agent 365", sub: "3 steps · register · govern", icon: BadgeCheck },
  { id: "dataflow", label: "Data flow", sub: "CRM system of record → Fabric", icon: Waypoints },
];

/**
 * The platform behind the agents: the live architecture map, autonomous operations, the industry studio and the
 * connected Microsoft Cloud. `section` picks the page (and, after a colon, a page within it: "teams:simulator"); the
 * header's Platform tab remembers the last one. MCP & A2A and Connected operations are Integration Hub pages.
 */
export default function Platform({ section, onSection, tabs: given = PLATFORM_TABS, children, onOpenWorkflow, ...props }) {
  const [base, sub = null] = String(section ?? "").split(":");
  // Without the tabs an administrator hid (Admin › Pages & tabs), and without the Industry studio while the deployment
  // may not change its industry (Admin › Industry).
  const changes = industryChangesOn(useConsoleSettings());
  const shown = visibleTabs("platform", given).filter((t) => changes || t.id !== "industry");
  const tabs = shown.length ? shown : given.filter((t) => t.id !== "industry");
  const current = tabs.some((t) => t.id === base) ? base : tabs[0].id;
  // The Copilot step pages link to the connector keys and tools, on the Integration Hub's Copilot & MCP page.
  const toSection = (id) => (id === "copilot" ? props.onNavigate?.("integrations", "copilot") : onSection(id));
  return (
    <div className="platform">
      <div className="platform-bar">
        <div className="seg seg-light dz-tabs" role="tablist" aria-label="Platform sections">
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
      </div>
      <div className="platform-body">
        {current === "business" && (
          <BusinessCase
            // A Platform section opens here; another page (the Designer) opens through the app, for whoever may open it.
            canOpen={(view) => tabs.some((t) => t.id === view) || Boolean(props.canOpen?.(view))}
            onOpen={(view, sub) => (tabs.some((t) => t.id === view) ? onSection(view) : props.onNavigate?.(view, sub))}
          />
        )}
        {current === "estate" && (
          <Suspense fallback={<div className="estate estate-loading">Loading the live architecture…</div>}>
            <Estate />
          </Suspense>
        )}
        {current === "ops" && <AutonomousOps onOpenWorkflow={onOpenWorkflow} workflows={props.workflows} />}
        {current === "industry" && <IndustryStudio config={props.config} onOpenWorkflow={onOpenWorkflow} />}
        {current === "trust" && <TrustCenter />}
        {current === "cloud" && <MicrosoftCloud {...props} />}
        {current === "teams" && <TeamsPage page={sub} onOpenWorkflow={onOpenWorkflow} onNavigate={props.onNavigate} />}
        {current === "m365" && <M365CopilotPage onSection={toSection} />}
        {current === "agent365" && <Agent365Page onSection={toSection} />}
        {current === "dataflow" && <DataFlow />}
        {children?.(current)}
      </div>
    </div>
  );
}
