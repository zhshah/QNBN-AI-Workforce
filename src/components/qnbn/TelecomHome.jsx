import { lazy, Suspense, useState } from "react";
import { Cpu, Crown, LayoutDashboard, Lock, MonitorUp, RadioTower, TrendingUp } from "lucide-react";
import NetworkOverview from "./NetworkOverview.jsx";
import NetworkToday from "./NetworkToday.jsx";
import DemoGuide from "../noc/DemoGuide.jsx";
import { can, useAccess } from "../access/accessStore.js";
import { dashboardTab, useConsoleSettings } from "../shell/consoleSettings.js";
import "../noc/noc.css";

// The role views (src/components/noc): the CEO's, the CTO's and the planning manager's, and the NOC video wall.
const ExecutiveLens = lazy(() => import("../noc/exec/ExecutiveLens.jsx"));
const BoardPackCard = lazy(() => import("../noc/boardpack/BoardPackCard.jsx"));
const TechnologyLens = lazy(() => import("../noc/tech/TechnologyLens.jsx"));
const PlanningLens = lazy(() => import("../noc/planning/PlanningLens.jsx"));
const NocWall = lazy(() => import("../noc/ops/NocWall.jsx"));
const AlarmConsole = lazy(() => import("../noc/alarms/AlarmConsole.jsx"));

// The tabs as they start (server/dashboards.js): Admin › Dashboards renames them and restricts each to its own permission.
export const TELECOM_TABS = [
  { id: "overview", label: "Executive overview", sub: "The business and its AI workforce, live", icon: LayoutDashboard, restricted: false },
  { id: "executive", label: "CEO", sub: "Business, customers, the board", icon: Crown, restricted: true },
  { id: "technology", label: "CTO", sub: "Technology & resilience", icon: Cpu, restricted: true },
  { id: "planning", label: "Planning & growth", sub: "Capacity · risk · rollout", icon: TrendingUp, restricted: true },
  { id: "board", label: "Network operations board", sub: "Faults · orders · clients · digging", icon: RadioTower, restricted: false },
];

/** The tabs this person sees, with the names an administrator gave them (restricted ones need their own permission). */
export function telecomTabs(settings) {
  return TELECOM_TABS.map((t) => {
    const own = dashboardTab(t.id, settings);
    return { ...t, label: own?.label ?? t.label, sub: own?.sub ?? t.sub, permission: own?.permission ?? (t.restricted ? `dashboard.${t.id}` : "view.operations") };
  }).filter((t) => can(t.permission));
}

const Loading = ({ what }) => <div className="aur-empty aur-scan">Loading {what}…</div>;

/**
 * Network today, the Telecommunications edition's home page: the executive overview (the business and the AI workforce
 * that runs it, live; the systems behind it are on Platform › Microsoft Cloud), a view for each of QNBN's leaders (the
 * CEO's business, customers and board pack; the CTO's technology and resilience; the planning manager's capacity, risk
 * and rollout) and the network operations board (every queue in detail, with the NOC video wall). Each tab carries the
 * name Admin › Dashboards gave it and shows only to the people whose role opens it. `section` is kept by the app with
 * the hotel's, so the presenter comes back to the same page.
 */
export default function TelecomHome({ section = "overview", onSection, onNavigate, onOpenWorkflow, team, ...props }) {
  const [wall, setWall] = useState(false);
  const settings = useConsoleSettings();
  // Roles change (an assignment, View as): the tabs follow.
  useAccess();
  const tabs = telecomTabs(settings);
  const current = tabs.some((t) => t.id === section) ? section : (tabs[0]?.id ?? null);
  if (!current) {
    return (
      <div className="hotel-today net-today">
        <div className="aur-empty">
          <Lock size={18} aria-hidden="true" /> None of Network today's dashboards is open to your role. An administrator can grant one in Access management.
        </div>
      </div>
    );
  }
  return (
    <div className={`hotel-today net-today is-${current}`}>
      <div className="ht-bar">
        <div className="seg seg-light dz-tabs" role="tablist" aria-label="Network today" data-raw>
          {tabs.map(({ id, label, sub, icon: Icon }) => (
            <button key={id} type="button" role="tab" aria-selected={current === id} aria-pressed={current === id} onClick={() => onSection?.(id)}>
              <Icon size={16} aria-hidden="true" />
              <span>
                <strong>{label}</strong>
                <small>{sub}</small>
              </span>
            </button>
          ))}
        </div>
        {current === "overview" && <p className="ht-note">Live from QNBN's network, field and client records · click an agent or a mission to open it</p>}
        <div className="noc-actions">
          {current === "board" && (
            <button type="button" className="aur-btn" onClick={() => setWall(true)}>
              <MonitorUp size={15} aria-hidden="true" /> NOC video wall
            </button>
          )}
          <DemoGuide onNavigate={onNavigate} />
        </div>
      </div>
      {current === "overview" && <NetworkOverview team={team} onNavigate={onNavigate} onOpenWorkflow={onOpenWorkflow} {...props} />}
      {current === "board" && <NetworkToday team={team} onNavigate={onNavigate} />}
      {current !== "overview" && current !== "board" && (
        <div data-raw>
          <Suspense fallback={<Loading what="the view" />}>
            {current === "executive" && (
              <ExecutiveLens
                onNavigate={onNavigate}
                onOpenWorkflow={onOpenWorkflow}
                extra={
                  <Suspense fallback={<Loading what="the board pack" />}>
                    <BoardPackCard onNavigate={onNavigate} />
                  </Suspense>
                }
              />
            )}
            {current === "technology" && <TechnologyLens onNavigate={onNavigate} onOpenWorkflow={onOpenWorkflow} />}
            {current === "planning" && <PlanningLens onNavigate={onNavigate} onOpenWorkflow={onOpenWorkflow} />}
          </Suspense>
        </div>
      )}
      {wall && (
        <Suspense fallback={null}>
          <NocWall
            onClose={() => setWall(false)}
            onNavigate={onNavigate}
            renderAlarms={() => (
              <Suspense fallback={<Loading what="the alarms" />}>
                <AlarmConsole compact onNavigate={onNavigate} />
              </Suspense>
            )}
          />
        </Suspense>
      )}
    </div>
  );
}
