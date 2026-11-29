import { lazy, Suspense, useState } from "react";
import { BellDot, BellRing, Bot, Cable, CalendarClock, ChartColumn, ClipboardCheck, MonitorUp, PlugZap, ShieldAlert, Siren, UsersRound } from "lucide-react";
import { visibleTabs } from "../access/accessStore.js";
import DemoGuide from "./DemoGuide.jsx";
import "../dashboard/dashboard.css";
import "./noc.css";

const AlertCentre = lazy(() => import("./alerts/AlertCentre.jsx"));
const OnCall = lazy(() => import("./alerts/OnCall.jsx"));
const NocReports = lazy(() => import("./alerts/Reports.jsx"));
const AlertSources = lazy(() => import("./alerts/Sources.jsx"));
const WorkforceBoard = lazy(() => import("./ops/WorkforceBoard.jsx"));
const WarRoom = lazy(() => import("./warroom/WarRoom.jsx"));
const AlarmConsole = lazy(() => import("./alarms/AlarmConsole.jsx"));
const OtdrExplorer = lazy(() => import("./otdr/OtdrExplorer.jsx"));
const OtdrTrace = lazy(() => import("./otdr/OtdrTrace.jsx"));
const BreakLocator = lazy(() => import("./otdr/BreakLocator.jsx"));
const ChangeCalendar = lazy(() => import("./ops/ChangeCalendar.jsx"));
const ShiftHandover = lazy(() => import("./ops/ShiftHandover.jsx"));
const SecurityPanel = lazy(() => import("./tech/SecurityPanel.jsx"));
const NocWall = lazy(() => import("./ops/NocWall.jsx"));

export const NOC_TABS = [
  { id: "alerts", label: "Alert centre", sub: "Live queue, every tool", icon: BellDot },
  { id: "workforce", label: "AI workforce", sub: "Agents on shift, live", icon: Bot },
  { id: "incidents", label: "Incidents & war room", sub: "Major incidents, live", icon: Siren },
  { id: "alarms", label: "Alarm console", sub: "Every alarm, correlated", icon: BellRing },
  { id: "otdr", label: "Fibre monitoring", sub: "OTDR traces · breaks located", icon: Cable },
  { id: "changes", label: "Change calendar", sub: "Works · freezes · conflicts", icon: CalendarClock },
  { id: "oncall", label: "Shifts & on-call", sub: "Rota · escalation", icon: UsersRound },
  { id: "handover", label: "Shift handover", sub: "07:00 and 19:00, by AI", icon: ClipboardCheck },
  { id: "reports", label: "NOC reports", sub: "MTTA · MTTR · SLA", icon: ChartColumn },
  { id: "sources", label: "Monitoring integrations", sub: "Tools that send alerts", icon: PlugZap },
  { id: "security", label: "Security", sub: "Cyber · physical · plant", icon: ShieldAlert },
];

const Loading = ({ what }) => <div className="aur-empty aur-scan">Loading {what}…</div>;

/** The war room's place for the OTDR evidence of an incident on a cable: the trace and where the break is. */
function IncidentOtdr({ incident, onNavigate }) {
  const segmentId = incident?.segmentId ?? incident?.segment ?? (incident?.kind && incident.kind !== "power" ? incident?.target : null);
  if (!segmentId) return null;
  return (
    <Suspense fallback={<Loading what="the OTDR trace" />}>
      <div className="noc-otdr-pair">
        <OtdrTrace segmentId={segmentId} compact />
        <BreakLocator segmentId={segmentId} onNavigate={onNavigate} />
      </div>
    </Suspense>
  );
}

/**
 * The NOC (Telecommunications edition): the network operations centre's own page. The alert centre (every alert from
 * every monitoring tool, in one live queue), the AI workforce on shift, major incidents and their war room, the alarm
 * console, fibre monitoring with OTDR, the change calendar, shifts and on-call with the escalation policies, the AI
 * shift handover, the NOC reports, the monitoring integrations and security, and the NOC video wall in full screen.
 * `section` is kept by the app, so the duty manager comes back to the same page.
 */
export default function NocPage({ section = "alerts", onSection, onNavigate, onOpenWorkflow }) {
  const [wall, setWall] = useState(false);
  const tabs = visibleTabs("noc", NOC_TABS);
  const current = tabs.some((t) => t.id === section) ? section : (tabs[0]?.id ?? "alerts");
  const alarmsCompact = () => (
    <Suspense fallback={<Loading what="the alarms" />}>
      <AlarmConsole compact onNavigate={onNavigate} onOpenWorkflow={onOpenWorkflow} />
    </Suspense>
  );
  return (
    <div className={`hotel-today noc-page is-${current}`} data-raw>
      <div className="ht-bar">
        <div className="seg seg-light dz-tabs" role="tablist" aria-label="NOC">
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
        <div className="noc-actions">
          <button type="button" className="aur-btn noc-wall-btn" onClick={() => setWall(true)}>
            <MonitorUp size={15} aria-hidden="true" /> Video wall
          </button>
          <DemoGuide onNavigate={onNavigate} />
        </div>
      </div>
      <Suspense fallback={<Loading what="the NOC" />}>
        {current === "alerts" && <AlertCentre onNavigate={onNavigate} onOpenWorkflow={onOpenWorkflow} />}
        {current === "workforce" && <WorkforceBoard onNavigate={onNavigate} onOpenWorkflow={onOpenWorkflow} />}
        {current === "incidents" && <WarRoom onNavigate={onNavigate} onOpenWorkflow={onOpenWorkflow} renderOtdr={(incident) => <IncidentOtdr incident={incident} onNavigate={onNavigate} />} renderAlarms={alarmsCompact} />}
        {current === "alarms" && <AlarmConsole onNavigate={onNavigate} onOpenWorkflow={onOpenWorkflow} />}
        {current === "otdr" && <OtdrExplorer onNavigate={onNavigate} onOpenWorkflow={onOpenWorkflow} />}
        {current === "changes" && <ChangeCalendar onNavigate={onNavigate} onOpenWorkflow={onOpenWorkflow} />}
        {current === "oncall" && <OnCall />}
        {current === "handover" && <ShiftHandover onNavigate={onNavigate} onOpenWorkflow={onOpenWorkflow} />}
        {current === "reports" && <NocReports />}
        {current === "sources" && <AlertSources />}
        {current === "security" && <SecurityPanel onNavigate={onNavigate} onOpenWorkflow={onOpenWorkflow} />}
      </Suspense>
      {wall && (
        <Suspense fallback={null}>
          <NocWall onClose={() => setWall(false)} onNavigate={onNavigate} onOpenWorkflow={onOpenWorkflow} renderAlarms={alarmsCompact} />
        </Suspense>
      )}
    </div>
  );
}
