import { Activity, BadgeCheck, BookOpen, Box, BriefcaseBusiness, Cable, ChartNoAxesCombined, ChartSpline, Telescope, Clapperboard, ContactRound, Crosshair, FileChartColumn, Handshake, HeartPulse, Layers, LayoutDashboard, LibraryBig, MessageSquareText, MessagesSquare, MonitorPlay, Network, Orbit, PencilRuler, PlugZap, Radar, Radio, Rocket, Scale, ScrollText, Send, Settings, ShieldCheck, ShieldUser, Siren, SlidersHorizontal, Sparkles, Terminal, UserCheck, Waypoints, Webhook, Workflow, Zap } from "lucide-react";

/** Every view of the console: its rail label, icon and the short line under the page title in the top bar. */
export const VIEWS = {
  dashboard: { label: "Hotel today", icon: LayoutDashboard, subtitle: "Executive overview and the front office board" },
  services: { label: "Services", icon: Layers, subtitle: "Every QNBN service delivered end to end by the AI workforce with QNBN's people, partners and clients: each line's promise, live figures and value stream, and its story to run live" },
  showcase: { label: "Showcase", icon: MonitorPlay, subtitle: "The demo booth: pick a story by who starts it, run it live in one click, and watch agents and people deliver it" },
  orchestrator: { label: "AI Orchestrator", icon: Sparkles, subtitle: "Your AI chief of staff: ask anything, then get it done with agents, people and partners, within your permissions" },
  cases: { label: "Cases", icon: BriefcaseBusiness, subtitle: "Every end-to-end job the AI workforce runs with customers, partners, suppliers and your people: who owes what by when, every hand-off, reply and chase" },
  command: { label: "AI command", icon: Orbit, subtitle: "Every agent, signal and hand-off, live" },
  foresight: { label: "Foresight", icon: Telescope, subtitle: "Ahead of the signal: what is likely to happen and the next best action, the goals the agents defend on their own, forecasts, anomalies and client health" },
  decisions: { label: "Decision Room", icon: Scale, subtitle: "For a decision bigger than one agent's job: the agents bring the evidence and the costed options and argue them; a person with the authority decides" },
  humanloop: { label: "Human in the loop", icon: UserCheck, subtitle: "Whatever waits for a person reaches a named person on Teams, email, SMS or a phone call, and escalates to the backup and the manager until someone takes it" },
  integrations: { label: "Integration Hub", icon: Cable, subtitle: "How Copilot, partners' AI agents and business systems work with the workforce, on open standards: MCP, A2A, TM Forum Open APIs and webhooks" },
  guardrails: { label: "Guardrails", icon: ShieldCheck, subtitle: "The rules every agent obeys, in plain words (ask, deny, redact); one switch pauses every agent; the ledger shows each time a rule stepped in" },
  workforce: { label: "AI workforce", icon: Handshake, subtitle: "Agents and people together: the operating model, Agent 360, job rules and what the agents learned from their missions" },
  twin: { label: "3D Digital Twin", icon: Box, subtitle: "Live in 3D: rooms, agents, arrivals and IoT" },
  network: { label: "Live Operations", icon: Radar, subtitle: "The national fibre and 5G network across Qatar, live in 3D on Azure Maps: simulate a fault and watch the agents restore it" },
  noc: { label: "NOC", icon: Siren, subtitle: "The network operations centre: major incidents and their war room, the alarm console, OTDR fibre monitoring, the change calendar, the AI shift handover, security and the video wall" },
  planning: { label: "Network planning", icon: Waypoints, subtitle: "A new connection from the route on the map to activation, every order against R5, fibre capacity, shared-route risk, rollout and international capacity" },
  operations: { label: "Operations center", icon: Workflow, subtitle: "What each agent did, every mission and its value" },
  scenarios: { label: "Scenarios", icon: Clapperboard, subtitle: "Run any story, rehearsed by AI or live" },
  studio: { label: "Live studio", icon: Radio, subtitle: "Walk-up avatar and AI phone calls, live" },
  mail: { label: "Messages", icon: MessageSquareText, subtitle: "Email, WhatsApp and SMS the agents send and answer" },
  conversations: { label: "Conversations", icon: MessagesSquare, subtitle: "Recorded, transcribed and summarised by AI" },
  guests: { label: "CRM", icon: ContactRound, subtitle: "Dynamics 365 Customer Service and Sales, live" },
  fabric: { label: "Fabric", icon: ChartNoAxesCombined, subtitle: "Microsoft Fabric: the hotel's data, live reports and AI analytics" },
  designer: { label: "Designer", icon: PencilRuler, subtitle: "Processes, customers, contacts and agents" },
  platform: { label: "Platform", icon: Network, subtitle: "Architecture, autonomy, industries, trust and cloud" },
  access: { label: "Access management", icon: ShieldUser, subtitle: "Microsoft Entra ID users and roles (RBAC), AI agent permissions and the audit log" },
  audit: { label: "Audit & logs", icon: ScrollText, subtitle: "Every log of the platform in Azure SQL: sign-ins, security, administration, people's and agents' activity, approvals, AI usage, messages, integrations and NOC alerts" },
  reports: { label: "Reports", icon: FileChartColumn, subtitle: "Reports on the platform itself, from its audit log and AI meter: who did what, security, access, administration, AI usage and cost, communications, integrations and system health; exported, emailed and scheduled" },
  admin: { label: "Admin", icon: Settings, subtitle: "Branding, theme, terminology and the home page" },
  about: { label: "About", icon: BookOpen, subtitle: "The solution guide: every section, workflow and service" },
  docs: { label: "Documentation", icon: LibraryBig, subtitle: "The product manual: the complete walkthrough film, tutorials and the full reference" },
  deploy: { label: "Deployment", icon: Rocket, subtitle: "How the platform is deployed in your own Azure tenant, privately, and set up in Admin" },
};

/** The rail's groups, by purpose; the last one is pinned to the bottom of the rail. */
export const NAV_GROUPS = [
  { id: "overview", label: "Overview", views: ["dashboard", "services", "showcase", "orchestrator", "cases", "command", "workforce"] },
  { id: "agentic", label: "Agentic OS", views: ["foresight", "decisions", "humanloop", "integrations", "guardrails"] },
  { id: "operate", label: "Operate", views: ["twin", "network", "noc", "operations", "scenarios", "studio"] },
  { id: "engage", label: "Engage", views: ["mail", "conversations", "guests", "fabric"] },
  { id: "build", label: "Build", views: ["planning", "designer", "platform"] },
  { id: "adopt", label: "Reuse & adopt", views: ["docs", "deploy"] },
  { id: "system", label: "System", views: ["access", "audit", "reports", "admin", "about"], pinned: true },
];

/**
 * Former views that now live inside another one, as [view, section]: older links, Teams cards and the documentation still
 * open them. Goals are a page of Foresight, the Agent Mesh is the Integration Hub's partner agents, Learning is a page of
 * the AI workforce; "cloud" is the Microsoft Cloud page of Platform.
 */
export const VIEW_ALIASES = { cloud: ["platform", "cloud"], goals: ["foresight", "goals"], mesh: ["integrations", "partners"], learning: ["workforce", "learning"], copilot: ["integrations", "copilot"], signals: ["integrations", "webhooks"] };

/** Pages that moved to another view, "view:section" → [view, section]: MCP & A2A and Connected operations are Integration Hub pages now. */
export const SECTION_MOVES = { "platform:copilot": ["integrations", "copilot"], "platform:signals": ["integrations", "webhooks"], "integrations:systems": ["integrations", "overview"] };

/** Foresight's pages (also found by the command palette, which loads before the page itself). */
export const FORESIGHT_TABS = [
  { id: "predictions", label: "Predictions", sub: "What is likely to happen, why, the money at stake and the next best action", icon: Telescope },
  { id: "goals", label: "Goals", sub: "Business targets the agents measure every minute and defend on their own", icon: Crosshair },
  { id: "forecasts", label: "Forecasts", sub: "The weeks ahead, with their confidence and backtests", icon: ChartSpline },
  { id: "anomalies", label: "Anomalies", sub: "What was unusual, explained by the day's incidents", icon: Activity },
  { id: "health", label: "Client health", sub: "Each client's health and risk at renewal", icon: HeartPulse },
  { id: "scorecard", label: "Scorecard", sub: "How well the models did against what really happened", icon: BadgeCheck },
];

/** Human in the loop's pages. */
export const HUMANLOOP_TABS = [
  { id: "queue", label: "Waiting for people", sub: "Who has each item, who was alerted and what comes next", icon: UserCheck },
  { id: "rules", label: "Escalation rules", sub: "Who is alerted, on which channels, after how long", icon: SlidersHorizontal },
  { id: "channels", label: "Channels", sub: "Teams, email, SMS, WhatsApp and phone calls: on or off", icon: Radio },
];

/** The Integration Hub's pages: the overview, then one page per door (the TM Forum Open APIs are the telecom edition's). */
export const HUB_TABS = [
  { id: "overview", label: "Overview", sub: "The doors into the workforce, who uses them and what came through", icon: Cable },
  { id: "copilot", label: "Copilot & MCP", sub: "Microsoft 365 Copilot, Copilot Studio, Agent 365: tools, keys and a console", icon: PlugZap },
  { id: "partners", label: "Partner agents (A2A)", sub: "Other organisations' AI agents, both ways, every message governed", icon: Waypoints },
  { id: "tmf", label: "TM Forum Open APIs", sub: "Operators' OSS/BSS: order, qualify, report faults and receive events", icon: Terminal, editions: ["telecom"] },
  { id: "webhooks", label: "Webhooks & signals", sub: "Any business system's event becomes the right agent's work", icon: Webhook },
  { id: "events", label: "Events", sub: "Everything that happens across the platform, live: the events processes start on and webhooks send", icon: Activity },
  { id: "actions", label: "Actions", sub: "Everything the platform can do, for agents, processes, Copilot and you: who may run each, try one, every run", icon: Zap },
  { id: "outbound", label: "Outbound webhooks", sub: "Send the platform's events to Power Automate, Logic Apps, ServiceNow or any HTTPS endpoint", icon: Send },
];

/** The permissions that open each view (any one of them, Access management); About, Documentation and Deployment are open to everyone. */
export const VIEW_PERMISSIONS = {
  dashboard: ["view.operations"],
  showcase: ["missions.start"],
  orchestrator: ["view.operations"],
  cases: ["view.operations"],
  command: ["view.operations"],
  foresight: ["view.operations"],
  decisions: ["view.operations"],
  humanloop: ["view.operations"],
  integrations: ["view.operations"],
  guardrails: ["view.operations", "view.access"],
  workforce: ["view.operations"],
  twin: ["view.operations"],
  network: ["view.operations"],
  noc: ["view.operations"],
  planning: ["view.operations"],
  services: ["view.operations"],
  operations: ["view.operations"],
  scenarios: ["view.operations"],
  studio: ["view.operations"],
  mail: ["view.guests"],
  conversations: ["view.guests"],
  guests: ["view.crm"],
  fabric: ["view.fabric"],
  designer: ["designer.processes", "designer.agents"],
  platform: ["view.operations"],
  access: ["view.access", "access.manage", "access.agents"],
  audit: ["view.audit"],
  reports: ["view.audit"],
  admin: ["admin.branding", "home.configure", "integrations.manage"],
};

/** A view's line under its title in an edition that has its own page for it (written in the edition's words). */
const KIT_EDITIONS = ["banking", "oilgas", "energy", "aviation", "manufacturing", "construction", "media", "retail", "healthcare"];
/** The industry editions with their own 3D digital twin (src/components/twins/<id>/Scene.jsx). */
export const TWIN_EDITIONS = ["oilgas", "healthcare", "banking"];
const KIT_SUBTITLES = {
  dashboard: "Executive overview and the operations board, live from the records",
  guests: "Dynamics 365 records: accounts, work, assets, inventory and contracts",
  network: "The whole operation across Qatar, live in 3D on Azure Maps: every site, route and vehicle, the alarms where they happen and the crews on their way",
};
const TWIN_SUBTITLES = {
  oilgas: "The North Field platform in 3D, above and below the sea: every module, well and sensor live, the alarms where they happen and the agents at work",
  healthcare: "The hospital in 3D: every department, the operating theatres' air and medical gases, devices and patients, live",
  banking: "Any ATM in 3D, inside and out: its cash, sensors, transactions and alarms, live",
};
export const EDITION_SUBTITLES = {
  telecom: {
    twin: "West Bay core exchange and its district in 3D: clients, cables, racks, the plant, people and AI agents, live and 72 hours ahead",
  },
  ...Object.fromEntries(KIT_EDITIONS.map((id) => [id, TWIN_SUBTITLES[id] ? { ...KIT_SUBTITLES, twin: TWIN_SUBTITLES[id] } : KIT_SUBTITLES])),
};

/** The line under a view's title in this edition. */
export const viewSubtitle = (id, edition = null) => EDITION_SUBTITLES[edition]?.[id] ?? VIEWS[id]?.subtitle ?? "";

/** Views that belong to some editions only: Live Operations is QNBN's network twin, and each industry edition's live map. */
export const EDITION_VIEWS = { network: ["telecom", ...KIT_EDITIONS], noc: ["telecom"], planning: ["telecom"], services: ["telecom"] };
/** Views an edition leaves out: an industry edition without its own 3D twin has its Live Operations map, not the hotel's 3D twin. */
export const EDITION_HIDDEN = { twin: KIT_EDITIONS.filter((id) => !TWIN_EDITIONS.includes(id)) };

/** Whether `can` (the console's permission check) opens a view, in this edition. */
export const viewAllowed = (id, can, edition = null) => (!EDITION_VIEWS[id] || EDITION_VIEWS[id].includes(edition)) && !EDITION_HIDDEN[id]?.includes(edition) && (!VIEW_PERMISSIONS[id] || VIEW_PERMISSIONS[id].some((p) => can(p)));

/** The group a view belongs to (the top bar's breadcrumb). */
export const groupOf = (id) => NAV_GROUPS.find((g) => g.views.includes(id)) ?? null;

/** A view's label; "Hotel today" follows the edition's terms. */
export const viewLabel = (id, terms) => (id === "dashboard" ? terms?.today || VIEWS.dashboard.label : (VIEWS[id]?.label ?? id));
