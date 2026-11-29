import { settings } from "../settings.js";

/**
 * What the console shows (Admin › Pages & tabs): an administrator hides pages and tabs for everyone, and each custom role
 * can list the pages its people see (Access management). The pages and tabs are the console's own
 * (src/components/shell/nav.js and each page's tab list; test/navigation.test.mjs keeps the two in step). Hiding is about
 * what people are shown: what they may read or change is still each permission's (server/access.js).
 */

export const PAGES = [
  { id: "dashboard", label: "Home (Hotel today / Network today)", group: "Overview" },
  { id: "services", label: "Services", group: "Overview" },
  { id: "showcase", label: "Showcase", group: "Overview" },
  { id: "orchestrator", label: "AI Orchestrator", group: "Overview" },
  { id: "cases", label: "Cases", group: "Overview" },
  { id: "command", label: "AI command", group: "Overview" },
  { id: "workforce", label: "AI workforce", group: "Overview" },
  { id: "foresight", label: "Foresight", group: "Agentic OS" },
  { id: "decisions", label: "Decision Room", group: "Agentic OS" },
  { id: "humanloop", label: "Human in the loop", group: "Agentic OS" },
  { id: "integrations", label: "Integration Hub", group: "Agentic OS" },
  { id: "guardrails", label: "Guardrails", group: "Agentic OS" },
  { id: "twin", label: "3D Digital Twin", group: "Operate" },
  { id: "network", label: "Live Operations", group: "Operate" },
  { id: "noc", label: "NOC", group: "Operate" },
  { id: "operations", label: "Operations center", group: "Operate" },
  { id: "scenarios", label: "Scenarios", group: "Operate" },
  { id: "studio", label: "Live studio", group: "Operate" },
  { id: "mail", label: "Messages", group: "Engage" },
  { id: "conversations", label: "Conversations", group: "Engage" },
  { id: "guests", label: "CRM", group: "Engage" },
  { id: "fabric", label: "Fabric", group: "Engage" },
  { id: "planning", label: "Network planning", group: "Build" },
  { id: "designer", label: "Designer", group: "Build" },
  { id: "platform", label: "Platform", group: "Build" },
  { id: "docs", label: "Documentation", group: "Reuse & adopt" },
  { id: "deploy", label: "Deployment", group: "Reuse & adopt" },
  { id: "access", label: "Access management", group: "System" },
  { id: "audit", label: "Audit & logs", group: "System" },
  { id: "reports", label: "Reports", group: "System" },
  { id: "admin", label: "Admin", group: "System" },
  { id: "about", label: "About", group: "System" },
];

/** Always shown (to whoever their permissions open them): an administrator must always find the way back, and an auditor the logs. */
export const FIXED_PAGES = new Set(["access", "audit", "reports", "admin", "about"]);

export const TABS = {
  workforce: [
    ["model", "Operating model"],
    ["agent", "Agent 360"],
    ["learning", "Agent Knowledge"],
  ],
  foresight: [
    ["predictions", "Predictions"],
    ["goals", "Goals"],
    ["forecasts", "Forecasts"],
    ["anomalies", "Anomalies"],
    ["health", "Client health"],
    ["scorecard", "Scorecard"],
  ],
  humanloop: [
    ["queue", "Waiting for people"],
    ["rules", "Escalation rules"],
    ["channels", "Channels"],
  ],
  integrations: [
    ["overview", "Overview"],
    ["copilot", "Copilot & MCP"],
    ["partners", "Partner agents (A2A)"],
    ["tmf", "TM Forum Open APIs"],
    ["webhooks", "Webhooks & signals"],
    ["events", "Events"],
    ["actions", "Actions"],
    ["outbound", "Outbound webhooks"],
  ],
  noc: [
    ["alerts", "Alert centre"],
    ["workforce", "AI workforce"],
    ["incidents", "Incidents & war room"],
    ["alarms", "Alarm console"],
    ["otdr", "Fibre monitoring"],
    ["changes", "Change calendar"],
    ["oncall", "Shifts & on-call"],
    ["handover", "Shift handover"],
    ["reports", "NOC reports"],
    ["sources", "Monitoring integrations"],
    ["security", "Security"],
  ],
  cases: [
    ["board", "Board"],
    ["parties", "Parties & commitments"],
    ["performance", "Performance"],
  ],
  operations: [
    ["agents", "Agent operations"],
    ["ledger", "Mission ledger"],
  ],
  guests: [
    ["overview", "Overview"],
    ["customers", "Customers 360"],
    ["reservations", "Reservations"],
    ["cases", "Cases"],
    ["pipeline", "Sales pipeline"],
    ["knowledge", "Knowledge"],
    ["activity", "Activity"],
  ],
  fabric: [
    ["workspace", "Workspace"],
    ["explore", "Explore data"],
    ["query", "KQL queryset"],
    ["realtime", "Real-time hub"],
    ["reports", "Report gallery"],
    ["mine", "My reports"],
    ["builder", "Build with AI"],
  ],
  planning: [
    ["design", "Connection designer"],
    ["orders", "Order journey"],
    ["programmes", "Programmes"],
    ["capacity", "Capacity"],
    ["resilience", "Resilience"],
    ["rollout", "Rollout & demand"],
    ["international", "International"],
  ],
  platform: [
    ["business", "Business case"],
    ["estate", "Live architecture"],
    ["ops", "Autonomous operations"],
    ["industry", "Industry studio"],
    ["trust", "Trust center"],
    ["cloud", "Microsoft Cloud"],
    ["teams", "Microsoft Teams"],
    ["m365", "Microsoft 365 Copilot"],
    ["agent365", "Microsoft Agent 365"],
    ["dataflow", "Data flow"],
  ],
};

const PAGE_LABEL = Object.fromEntries(PAGES.map((p) => [p.id, p.label]));
export const HIDEABLE_PAGES = PAGES.filter((p) => !FIXED_PAGES.has(p.id)).map((p) => p.id);
const TAB_OPTIONS = Object.entries(TABS).flatMap(([page, tabs]) => tabs.map(([id, label]) => ({ value: `${page}:${id}`, label: `${PAGE_LABEL[page]} › ${label}` })));

export const navigation = settings.define({
  id: "navigation",
  title: "Pages and tabs",
  area: "Pages & tabs",
  description: "What everyone sees: hide a page or a tab the organisation doesn't use, and the rail, search and links leave it out. Each custom role can also list the pages its people see (Access management › Roles). Access management, Admin and About always stay.",
  fields: [
    { key: "hiddenPages", label: "Hidden pages", type: "tags", options: PAGES.filter((p) => !FIXED_PAGES.has(p.id)).map((p) => ({ value: p.id, label: p.label })), default: [] },
    { key: "hiddenTabs", label: "Hidden tabs", type: "tags", options: TAB_OPTIONS, max: TAB_OPTIONS.length, default: [] },
  ],
  validate(values) {
    const hidden = new Set(values.hiddenTabs);
    return Object.entries(TABS)
      .filter(([page, tabs]) => !values.hiddenPages.includes(page) && tabs.every(([id]) => hidden.has(`${page}:${id}`)))
      .map(([page]) => `${PAGE_LABEL[page]}: keep at least one of its tabs, or hide the page itself`);
  },
});

/** The tabs hidden on each page: { page: [tab ids] }. */
export function hiddenTabs(values = navigation.get()) {
  const out = {};
  for (const ref of values.hiddenTabs) {
    const [page, tab] = ref.split(":");
    (out[page] ??= []).push(tab);
  }
  return out;
}
