import { lazy, Suspense } from "react";
import { Gauge, Globe2, Layers, Map as MapIcon, Route, ShieldCheck, Workflow } from "lucide-react";
import { visibleTabs } from "../access/accessStore.js";
import DemoGuide from "./DemoGuide.jsx";
import "../dashboard/dashboard.css";
import "./noc.css";

const ConnectionDesigner = lazy(() => import("./connection/ConnectionDesigner.jsx"));
const OrderJourney = lazy(() => import("./connection/OrderJourney.jsx"));
const Programmes = lazy(() => import("./connection/Programmes.jsx"));
const AcceptanceTest = lazy(() => import("./otdr/AcceptanceTest.jsx"));
const CapacityPlanner = lazy(() => import("./planning/CapacityPlanner.jsx"));
const ResilienceAudit = lazy(() => import("./planning/ResilienceAudit.jsx"));
const RolloutTracker = lazy(() => import("./planning/RolloutTracker.jsx"));
const International = lazy(() => import("./intl/International.jsx"));

export const PLANNING_TABS = [
  { id: "design", label: "Connection designer", sub: "Route · loss · price · lead time", icon: Route },
  { id: "orders", label: "Order journey", sub: "Every order against R5", icon: Workflow },
  { id: "programmes", label: "Programmes", sub: "Batch builds, site by site", icon: Layers },
  { id: "capacity", label: "Capacity", sub: "Fibres, ducts, exhaustion", icon: Gauge },
  { id: "resilience", label: "Resilience", sub: "Shared-route risk audit", icon: ShieldCheck },
  { id: "rollout", label: "Rollout & demand", sub: "Coverage vs the national plan", icon: MapIcon },
  { id: "international", label: "International", sub: "GBI subsea", icon: Globe2 },
];

const Loading = ({ what }) => <div className="aur-empty aur-scan">Loading {what}…</div>;

/**
 * Network planning (Telecommunications edition): a new connection from the route on the map to its acceptance test, the
 * orders' journey against R5, batch programmes, fibre capacity, the shared-route resilience audit, rollout against the
 * national broadband plan and international capacity through GBI. On each, the AI workforce plans, sells and builds:
 * every piece of work has its agents' mission beside it.
 */
export default function PlanningPage({ section = "design", onSection, onNavigate, onOpenWorkflow }) {
  const tabs = visibleTabs("planning", PLANNING_TABS);
  const current = tabs.some((t) => t.id === section) ? section : (tabs[0]?.id ?? "design");
  return (
    <div className={`hotel-today noc-page plan-page is-${current}`} data-raw>
      <div className="ht-bar">
        <div className="seg seg-light dz-tabs" role="tablist" aria-label="Network planning">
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
          <DemoGuide onNavigate={onNavigate} />
        </div>
      </div>
      <Suspense fallback={<Loading what="network planning" />}>
        {current === "design" && <ConnectionDesigner onNavigate={onNavigate} onOpenWorkflow={onOpenWorkflow} />}
        {current === "orders" && (
          <OrderJourney
            onNavigate={onNavigate}
            onOpenWorkflow={onOpenWorkflow}
            renderAcceptance={(order) => (
              <Suspense fallback={<Loading what="the acceptance test" />}>
                <AcceptanceTest orderId={order?.id} segments={order?.route ?? order?.segments ?? undefined} label={order?.title ?? order?.id} />
              </Suspense>
            )}
          />
        )}
        {current === "programmes" && <Programmes onNavigate={onNavigate} onOpenWorkflow={onOpenWorkflow} />}
        {current === "capacity" && <CapacityPlanner onNavigate={onNavigate} onOpenWorkflow={onOpenWorkflow} />}
        {current === "resilience" && <ResilienceAudit onNavigate={onNavigate} onOpenWorkflow={onOpenWorkflow} />}
        {current === "rollout" && <RolloutTracker onNavigate={onNavigate} onOpenWorkflow={onOpenWorkflow} />}
        {current === "international" && <International onNavigate={onNavigate} onOpenWorkflow={onOpenWorkflow} />}
      </Suspense>
    </div>
  );
}
