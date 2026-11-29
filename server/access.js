import { EventEmitter } from "node:events";
import path from "node:path";
import { randomBytes } from "node:crypto";
import { config } from "./config.js";
import { hotelClock } from "./clock.js";
import { readJson, writeQueue } from "./store.js";
import { directory, GUID } from "./directory.js";
import { isDemoTenant } from "./demo-tenant.js";
import { easyAuthInFront, signedInUser } from "./governance.js";
import { PRESENTER, branding } from "./branding.js";
import { AGENTS } from "./personas.js";
import { workflows } from "./workflows.js";
import { autonomy } from "./autonomy.js";
import { agentAccess, limitText, MODE_LABEL, OPERATION } from "./agent-access.js";
import { qnbn } from "./qnbn.js";
import { nocRule } from "./noc/registry.js";
import { dashboards, DASHBOARD_TABS } from "./dashboards.js";
import { people } from "./entra-people.js";
import { FIXED_PAGES, HIDEABLE_PAGES, PAGES, TABS, hiddenTabs, navigation } from "./customize/navigation.js";
import { auditLog } from "./audit-log.js";

/**
 * Access management: role-based access control for the people who use the platform, on identities from Microsoft
 * Entra ID. A permission catalogue by area, built-in and custom roles, assignments to users or groups (permanent,
 * time-bound or scheduled to start later) and an audit trail of every change. Every changing API request is authorised here.
 */

// ACCESS_FILE: a different file for the roles, assignments and audit trail (the tests use a temporary one).
const FILE = process.env.ACCESS_FILE || path.join(import.meta.dirname, "..", "data", "access.json");
const SEED_FILE = path.join(import.meta.dirname, "private", "access-seed.json");
const MAX_AUDIT = 500;
const CHANGING = new Set(["POST", "PUT", "PATCH", "DELETE"]);
// The account name a person of another organisation signs in with (their UPN), as an administrator types it.
const UPN = /^[^\s@"<>(),;:]{1,64}@[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}$/i;

export const AREAS = [
  { key: "View", detail: "What a person can see" },
  { key: "Dashboards", detail: "The leaders' dashboards on the home page: who sees each one (Admin › Dashboards names them and restricts them)" },
  { key: "Operate", detail: "Running the day: missions, approvals, calls and messages" },
  { key: "Configure", detail: "How the agents and processes work" },
  { key: "Administer", detail: "The platform itself" },
];

// One permission per home-page dashboard tab (server/dashboards.js): named after the tab as an administrator calls it.
const DASHBOARD_PERMISSIONS = DASHBOARD_TABS.map((t) => ({
  key: `dashboard.${t.id}`,
  area: "Dashboards",
  get label() {
    return `${dashboards.label(t.id)} dashboard`;
  },
  get description() {
    const tab = dashboards.tab(t.id);
    return `${tab.pageName} › ${tab.label}: ${t.what}. ${tab.restricted ? `Restricted: only people with this permission see the tab and ${t.data}.` : "Open now: everyone who sees the dashboards sees it (Admin › Dashboards can restrict it to this permission)."}`;
  },
  risk: "medium",
}));

export const PERMISSIONS = [
  { key: "view.operations", area: "View", label: "Dashboards and operations", description: "Hotel today, AI command, the 3D Digital Twin and Live Operations, the Operations center, scenarios and the platform pages; ask the AI assistant.", risk: "low" },
  { key: "view.crm", area: "View", label: "CRM (Dynamics 365)", description: "Customers, reservations, cases and the pipeline in Dynamics 365.", risk: "low" },
  { key: "view.fabric", area: "View", label: "Fabric and reports", description: "Microsoft Fabric data, the read-only KQL editor and every report, including reports built with AI.", risk: "low" },
  { key: "view.finance", area: "View", label: "Finance figures", description: "Value created, purchase orders, bills and budgets.", risk: "medium" },
  { key: "view.guests", area: "View", label: "Guest personal data", description: "Conversations and recordings, messages and guest profiles.", risk: "medium" },
  { key: "view.access", area: "View", label: "Access and audit", description: "Who can do what, the AI agents' permissions and the audit log (read-only).", risk: "low" },
  { key: "view.audit", area: "View", label: "Audit & logs", description: "Every log of the platform, read-only: sign-ins, security refusals, administration, what people and AI agents did, approvals, AI usage, messages, integrations, NOC alerts and exports; export them, verify their integrity and run the platform's reports (Reports: who did what, security, access, AI usage and cost). Emailing and scheduling reports stay with Global Administrators.", risk: "medium" },
  ...DASHBOARD_PERMISSIONS,
  { key: "missions.start", area: "Operate", label: "Start missions and scenarios", description: "Start missions, designed processes and library scenarios; act on a signal now.", risk: "medium" },
  { key: "missions.manage", area: "Operate", label: "Retry and cancel missions", description: "Retry a mission that needs a person, or cancel one.", risk: "medium" },
  { key: "missions.approve", area: "Operate", label: "Approve and reject", description: "Purchase orders, autonomous decisions and AI agents' requests, up to the role's approval limit.", risk: "high", limit: true },
  { key: "calls.place", area: "Operate", label: "Place and end calls", description: "Phone calls, mission calls, AI rehearsals and the lobby avatar.", risk: "medium" },
  { key: "messages.send", area: "Operate", label: "Send messages", description: "Email, WhatsApp and SMS sent by hand, and checking the mailbox.", risk: "medium" },
  { key: "autopilot.control", area: "Operate", label: "Control the autopilot", description: "The autopilot, the AI watch, automatic hand-offs and the hotel clock.", risk: "medium" },
  { key: "demo.reset", area: "Operate", label: "Reset the demo tools", description: "Put the showcase back for the next visitor, end a simulated network fault and undo the lobby's face check-in (only while Admin › Platform has the demo tools on). Nothing resets the organisation's own records.", risk: "medium" },
  { key: "designer.processes", area: "Configure", label: "Design processes", description: "Designed scenarios, customers and contacts.", risk: "medium" },
  { key: "designer.agents", area: "Configure", label: "Create and edit AI agents", description: "The Agent Studio: agents' profiles, skills, memory and test chats.", risk: "medium" },
  { key: "autonomy.policy", area: "Configure", label: "Autonomy policy", description: "When the agents act on their own, ask a manager or only flag a signal.", risk: "high" },
  { key: "home.configure", area: "Configure", label: "Home page", description: "Which Hotel today sections show, and in which order.", risk: "low" },
  { key: "admin.branding", area: "Administer", label: "Branding and Admin", description: "Names, logos, theme, terminology, footer, pictures and the dashboards' names and restrictions.", risk: "medium" },
  { key: "access.manage", area: "Administer", label: "Access management", description: "Custom roles, role assignments and the directory sync.", risk: "high" },
  { key: "access.agents", area: "Administer", label: "AI agent permissions", description: "Elevate or restrict what each AI agent may do on its own.", risk: "high" },
  { key: "integrations.manage", area: "Administer", label: "Integrations", description: "The Dynamics 365 and Microsoft Fabric connections, their guided setup and data sources (Admin › Integrations), communications (Admin › Communications), WhatsApp, SMS and Microsoft Teams settings, the designer database connection and test messages.", risk: "high" },
  { key: "humanloop.manage", area: "Administer", label: "Human in the loop", description: "Who is alerted when work waits for a person, on which channels (Teams, email, SMS, WhatsApp, a phone call) and how it escalates to the backup and the manager.", risk: "high" },
  { key: "knowledge.manage", area: "Administer", label: "Knowledge sources", description: "Add, refresh and remove the websites, documents and notes the agents learn from (Azure AI Search), and choose which may reach customers.", risk: "high" },
];
export const PERMISSION = Object.fromEntries(PERMISSIONS.map((p) => [p.key, p]));
const KEYS = PERMISSIONS.map((p) => p.key);
const area = (name) => PERMISSIONS.filter((p) => p.area === name).map((p) => p.key);
// Least privilege: the platform's settings are the Global Administrator's alone. No other role, built-in or custom, holds
// them (a custom role saved earlier keeps none of them): the Administer area, the autonomy policy, the home page and the
// AI agents themselves. Seeing, operating and designing processes stay grantable.
export const ADMIN_ONLY = new Set([...area("Administer"), "autonomy.policy", "home.configure", "designer.agents"]);
for (const p of PERMISSIONS) if (ADMIN_ONLY.has(p.key)) p.adminOnly = true;
/**
 * A role that only sees (dashboards, records, reports, logs) and changes nothing: the most everyone of another
 * organisation may get without a role of their own. More is given to a named person, and never full control.
 */
export const readOnly = (role) => Boolean(role?.permissions?.length) && role.permissions.every((p) => ["View", "Dashboards"].includes(PERMISSION[p]?.area));
const grantable = (permissions) => permissions.filter((p) => !ADMIN_ONLY.has(p) && !RETIRED.has(p));
// Permissions a custom role saved by an earlier version may still hold: dropped quietly when the role is edited. Changing
// the industry is the Global Administrator's alone now (Admin › Industry, two steps).
const RETIRED = new Set(["admin.industry"]);

// Role colours are the theme's tokens: no new hues.
export const COLOURS = ["gold", "navy", "steel", "green", "amber", "red", "slate"];

export const BUILT_IN_ROLES = [
  { id: "global-admin", name: "Global Administrator", colour: "gold", description: "Full control of the platform: every operation, every setting (Admin, Access management, integrations, guardrails, the AI agents and their permissions). The only role that changes settings.", permissions: ["*"], approvalLimit: null },
  { id: "general-manager", name: "General Manager", colour: "navy", description: "Runs the operation: sees everything, starts and approves any mission without a limit, and designs processes. Settings are the Global Administrator's.", permissions: grantable([...area("View"), ...area("Operate"), ...area("Configure")]), approvalLimit: null },
  { id: "front-office-manager", name: "Front Office Manager", colour: "steel", description: "Guests, calls and messages; starts and manages missions and approves front-office decisions up to QAR 2,000.", permissions: ["view.operations", "view.crm", "view.guests", "missions.start", "missions.manage", "missions.approve", "calls.place", "messages.send"], approvalLimit: 2_000 },
  { id: "finance-approver", name: "Finance Approver", colour: "green", description: "Approves or rejects purchase orders and spend up to QAR 10,000; sees finance figures, the CRM and reports.", permissions: ["view.operations", "view.crm", "view.fabric", "view.finance", "missions.approve"], approvalLimit: 10_000 },
  { id: "operations-supervisor", name: "Operations Supervisor", colour: "amber", description: "Runs the day's missions, calls and the autopilot; approves up to QAR 5,000.", permissions: ["view.operations", "view.fabric", "view.guests", "missions.start", "missions.manage", "missions.approve", "calls.place", "messages.send", "autopilot.control"], approvalLimit: 5_000 },
  { id: "agent-designer", name: "Process Designer", colour: "slate", description: "Designs processes and runbooks in the Designer and test-runs them. The AI agents themselves and every setting are the Global Administrator's.", permissions: ["view.operations", "view.fabric", "designer.processes", "missions.start"], approvalLimit: null },
  { id: "ai-supervisor", name: "AI Supervisor", colour: "navy", description: "Oversees the AI workforce: follows what the agents do, approves their requests up to QAR 5,000 and runs the autopilot. The autonomy policy, guardrails and the agents' permissions are the Global Administrator's.", permissions: ["view.operations", "view.fabric", "view.finance", "view.access", "missions.approve", "autopilot.control"], approvalLimit: 5_000 },
  { id: "auditor", name: "Auditor / Viewer", colour: "slate", description: "Read-only: dashboards, the CRM, Fabric reports, finance figures, Access management, every log in Audit & logs and the platform's Reports. No guest personal data and no changes.", permissions: ["view.operations", "view.crm", "view.fabric", "view.finance", "view.access", "view.audit"], approvalLimit: null },
].map((r) => ({ ...r, builtIn: true }));

// A role for each leader's dashboard (the CEO's, the CTO's, the planning manager's): assign it to the people, or the
// group, who lead with it. Named after the tab as Admin › Dashboards calls it; it adds the console's operations pages, so
// the role alone opens the app on that dashboard.
const DASHBOARD_COLOURS = { executive: "gold", technology: "steel", planning: "green" };
const DASHBOARD_ROLES = DASHBOARD_TABS.filter((t) => t.role).map((t) => ({
  id: `dashboard-${t.id}`,
  get name() {
    return `${dashboards.label(t.id)} dashboard`;
  },
  colour: DASHBOARD_COLOURS[t.id] ?? "navy",
  get description() {
    const tab = dashboards.tab(t.id);
    return `Sees ${tab.pageName} › ${tab.label} (${t.what}) and the operations pages. Read-only: starting, approving or changing anything needs another role.`;
  },
  permissions: ["view.operations", `dashboard.${t.id}`],
  approvalLimit: null,
  builtIn: true,
  dashboard: t.id,
}));
BUILT_IN_ROLES.push(...DASHBOARD_ROLES);

// The platform's own services and what they may do by themselves. The email desk (server/email-desk.js) may start work,
// send messages and place calls for an email it took on; approving, settling, moving records on and adding contacts or
// agents stay with people.
export const SERVICE_ROLES = {
  "email-desk": { id: "svc-email-desk", name: "AI email desk", colour: "slate", description: "Acts on the emails people send to the organisation's mailbox: starts work, sends messages and places calls; never approves.", permissions: ["view.operations", "view.crm", "missions.start", "messages.send", "calls.place"], approvalLimit: 0, builtIn: true },
  "service-desk": { id: "svc-service-desk", name: "AI service desk", colour: "slate", description: "Acts on what clients ask on calls, WhatsApp and SMS: starts work, sends messages and places calls; never approves.", permissions: ["view.operations", "view.crm", "missions.start", "messages.send", "calls.place"], approvalLimit: 0, builtIn: true },
  // Only ever used to ask whether a plan could run for someone with every permission (it never acts).
  "plan-check": { id: "svc-plan-check", name: "Plan check", colour: "slate", description: "Checks whether a plan could run at all, whoever confirms it.", permissions: ["*"], approvalLimit: null, builtIn: true },
};

const newId = (prefix) => `${prefix}-${randomBytes(3).toString("hex").toUpperCase()}`;
// The access trail's categories as the platform's audit log files them (server/audit-log.js CATEGORIES).
const AUDIT_CATEGORY = { assignment: "access", role: "access", approvers: "access", agent: "access", "view-as": "security", approval: "approval", job: "agent", directory: "admin", integration: "integration", integrations: "integration", settings: "admin", dashboard: "admin", industry: "admin", platform: "admin", designer: "admin", knowledge: "admin", branding: "admin", orchestrator: "activity", action: "activity", demo: "activity" };
const line = (value, max) => String(value ?? "").replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
const bad = (message, status = 400) => Object.assign(new Error(message), { status });
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const given = (value) => value !== undefined && value !== null && value !== "";
const iso = (ms) => new Date(ms).toISOString();
// A role assignment applies from its start (later than it was made: scheduled) until its end (none: permanent).
const startOf = (a) => (a.startsAt ? Date.parse(a.startsAt) : Number.NEGATIVE_INFINITY);
const endOf = (a) => (a.expiresAt ? Date.parse(a.expiresAt) : Number.POSITIVE_INFINITY);
const isActive = (a, now = Date.now()) => !(startOf(a) > now) && endOf(a) > now;
/** scheduled (starts later), time-bound (active, ends by itself), active (permanent) or expired. */
const statusOf = (a, now = Date.now()) => (endOf(a) <= now ? "expired" : startOf(a) > now ? "scheduled" : a.expiresAt ? "time-bound" : "active");
/** "28 Nov 19:00" in the organisation's time zone (Admin › Organisation). */
const dateTime = (ms) => new Date(ms).toLocaleString("en-GB", { timeZone: config.hotel.timeZone, day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).replace(",", "");
/** How long an assignment applies, in words: "permanent", "time-bound until 29 Nov 07:00", "from 28 Nov 19:00 …". */
function windowWords(a, now = Date.now()) {
  const start = startOf(a);
  const from = start > now ? `from ${dateTime(start)} ` : "";
  return a.expiresAt ? `time-bound ${from}until ${dateTime(endOf(a))}` : from ? `permanent, ${from.trim()}` : "permanent";
}
const qar = (n) => `QAR ${Math.round(n).toLocaleString("en-US")}`;
const ROLE_NAME = /^[\p{L}\p{N}][\p{L}\p{N} &/'()+.,-]{1,39}$/u;
// Every tab a custom role can list, as "page:tab" (Admin › Pages & tabs, server/customize/navigation.js).
const TAB_REFS = Object.entries(TABS).flatMap(([page, tabs]) => tabs.map(([id]) => `${page}:${id}`));

/** Who a request acts as, from Easy Auth, the demo's presenter, or (sign-in off only) the identity the console views as. */
function who(identity) {
  return identity.kind === "view-as" ? `${identity.name} (viewed as by ${identity.presenter?.name})` : identity.name;
}

// ---- people of other organisations: Microsoft 365 Copilot licensed in another tenant (COPILOT_ENTRA_ALLOWED_TENANTS) ----

/** The other organisations whose people may sign in through Microsoft 365 Copilot and the MCP server (tenant IDs). */
export const externalTenants = () => config.copilot.entraAllowedTenants.filter((t) => t !== config.copilot.homeTenantId);

/**
 * Whether an assignment to a person of another organisation (added by account name) is this caller: the Microsoft Entra
 * account it was linked to at their first sign-in (organisation and object ID), else their account name in an allowed
 * organisation. Never someone of this organisation's own directory.
 */
function isExternal(a, identity) {
  const x = identity?.external;
  if (a.principalType !== "external" || !x) return false;
  if (a.tenantId && a.tenantId !== x.tenantId) return false;
  if (a.objectId) return a.objectId === x.objectId;
  return Boolean(identity.upn) && a.principalUpn === String(identity.upn).toLowerCase();
}

// ---- which permission each changing API request needs (one table, checked for every POST, PUT, PATCH and DELETE) ----
const workflowAction = (id, action) => {
  const w = workflows.get(id);
  if (action === "approve") return { permission: "missions.approve", amount: w?.access?.pending?.[0]?.amount ?? w?.data?.po?.total ?? null };
  if (action === "reject") return { permission: "missions.approve", amount: null };
  if (action === "no_show") return { permission: "missions.approve", amount: w?.data?.policy?.fee ?? null };
  return { permission: "missions.manage", amount: null };
};
const decisionAmount = (id) => autonomy.decisions().find((d) => d.id === id)?.costQar ?? null;

export const ROUTES = [
  // Webhooks from Azure Communication Services, Infobip and Microsoft Teams (Bot Framework) are answered before this check:
  // their own signed token proves them.
  ["POST", /^\/api\/(acs\/callbacks|whatsapp\/infobip|sms\/infobip|teams\/messages)$/, null, "Service webhook (verified by its own token)"],
  ["POST", /^\/a2a\/partners\/[\w-]+$/, null, "The Agent Mesh's partner agents (A2A, checked with the key each partner issued)"],
  ["POST DELETE", /^\/(mcp|a2a)$/, null, "Copilot, Copilot Studio, Agent 365 and other AI agents (MCP and A2A, verified by a person's Microsoft Entra ID token or a connector key)"],
  ["POST", /^\/api\/signals\/[^/]+$/, null, "A connected system's signal (verified by a connector key that acts as its creator)"],
  ["POST", /^\/api\/public\/leads$/, null, "A booth visitor leaves their details (the QR code's form: same origin, checked and rate limited)"],
  ["DELETE", /^\/api\/leads\/LD-[0-9A-F]{6}$/, "admin.branding", "Delete a booth lead"],
  ["POST", /^\/api\/leads\/LD-[0-9A-F]{6}\/notify$/, "admin.branding", "Email a booth lead again"],
  ["POST", /^\/api\/signal-hub\/test\/[^/]+$/, "missions.start", "Webhooks & signals: send a test signal"],
  ["POST", /^\/api\/access\/view-as$/, null, "Switch the demo's View as"],
  ["POST", /^\/api\/access\/directory\/sync$/, "access.manage", "Sync the directory from Microsoft Entra ID"],
  ["POST PUT DELETE", /^\/api\/access\/(roles|assignments)(\/[A-Za-z0-9-]+)?$/, "access.manage", "Custom roles and role assignments"],
  ["PUT POST", /^\/api\/access\/agents\/[a-z][a-z0-9_]{0,19}(\/reset)?$/, "access.agents", "AI agent permissions"],
  ["POST", /^\/api\/access\/requests\/(AR-[0-9A-F]{6})\/(approve|deny)$/, (m) => (agentAccess.get(m[1])?.payload?.task || agentAccess.get(m[1])?.payload?.plan ? { permission: "missions.start", amount: null } : { permission: "missions.approve", amount: m[2] === "approve" ? (agentAccess.get(m[1])?.amount ?? null) : null }), "Approve an AI agent's request, or mark a person's task done"],
  ["PUT", /^\/api\/approvers$/, "access.manage", "Designated approvers"],
  ["PUT", /^\/api\/admin\/branding$/, (_m, req) => ({ permission: branding.changesOnlyHome(req.body) ? "home.configure" : "admin.branding" }), "Save branding or the home page"],
  ["PUT DELETE", /^\/api\/admin\/dashboards$/, "admin.branding", "Dashboards: their names and who sees each one"],
  ["PUT", /^\/api\/admin\/platform$/, "*", "Platform: the demo tools (Global Administrator only)"],
  ["PUT DELETE", /^\/api\/admin\/settings\/[a-z][a-z0-9-]*(\.[a-z0-9-]+){0,3}$/, "*", "Settings: change or reset what the platform shows and how it works (Global Administrator only)"],
  ["PUT POST DELETE", /^\/api\/integrations\/settings\/(dynamics|fabric)(\/test)?$/, "integrations.manage", "Integrations: the Dynamics 365 and Microsoft Fabric connections (save, test, back to the deployment's)"],
  ["POST", /^\/api\/integrations\/settings\/apply$/, "integrations.manage", "Integrations: apply saved connections (the app restarts)"],
  ["POST", /^\/api\/admin\/branding\/(reset|assets|import)$/, "admin.branding", "Reset, upload or import branding"],
  // An Agent Studio agent's picture is part of designing it; the seven built-in agents' pictures are the brand's.
  ["PUT", /^\/api\/admin\/branding\/agents\/([a-z][a-z0-9_]{1,39})$/, (m) => ({ permission: AGENTS[m[1]]?.custom ? "designer.agents" : "admin.branding", amount: null }), "Give an agent a picture"],
  ["POST", /^\/api\/designer\/reconnect$/, "integrations.manage", "Reconnect the designer database"],
  ["POST", /^\/api\/designer\/scenarios\/SC-[0-9A-F]{6}\/run$/, "missions.start", "Run a designed process"],
  ["POST", /^\/api\/designer\/scenarios\/SC-[0-9A-F]{6}\/watch\/check$/, "missions.start", "Look for matching Dynamics 365 records now (a designed process starts for each)"],
  ["POST PUT DELETE", /^\/api\/designer\/(contacts|customers|scenarios)(\/.*)?$/, "designer.processes", "Designed processes, customers and contacts"],
  ["POST", /^\/api\/designer\/testrun$/, "designer.processes", "Test-run a designed process (a simulation: nothing is sent or written)"],
  ["POST PUT DELETE", /^\/api\/designer\/agents(\/.*)?$/, "designer.agents", "Agent Studio"],
  ["POST PATCH DELETE", /^\/api\/agents\/[^/]+\/memory(\/.*)?$/, "designer.agents", "Agents' memory"],
  ["PUT POST", /^\/api\/agents\/[a-z][a-z0-9_]{0,19}\/jobs\/rules(\/reset)?$/, "access.agents", "Who may give an AI agent work (its job rules)"],
  ["POST", /^\/api\/agents\/[a-z][a-z0-9_]{0,19}\/jobs$/, "missions.start", "Assign a job to an AI agent"],
  ["POST DELETE", /^\/api\/industry(\/.*)?$/, "*", "Industry studio: allow industry changes, switch, generate, install or remove editions (Global Administrator only)"],
  ["POST", /^\/api\/conversations\/[^/]+\/recording$/, "calls.place", "Save the lobby avatar's recording"],
  ["POST", /^\/api\/scenarios\/[^/]+\/run$/, "missions.start", "Run a library scenario"],
  ["POST", /^\/api\/booth\/stories\/[\w-]{2,60}\/run$/, "missions.start", "Showcase: run a story live (the integration stories also need Manage integrations)"],
  ["POST", /^\/api\/booth\/reset$/, "demo.reset", "Showcase: reset for the next visitor (the network, the spare parts and the booth's open work)"],
  ["POST", /^\/api\/scenarios\/[^/]+\/rehearse$/, "calls.place", "Rehearse a scenario with an AI guest"],
  ["POST", /^\/api\/clock$/, "autopilot.control", "Hotel clock and the AI watch"],
  ["POST", /^\/api\/workflows$/, "missions.start", "Start a mission"],
  ["POST", /^\/api\/workflows\/WF-[0-9A-F]{6}\/calls\/[^/]+\/start$/, "calls.place", "Place a mission's call now"],
  ["POST", /^\/api\/workflows\/(WF-[0-9A-F]{6})\/actions\/([a-z_]{2,24})$/, (m) => workflowAction(m[1], m[2]), "Approve, reject or act on a mission"],
  ["POST", /^\/api\/workflows\/WF-[0-9A-F]{6}\/(retry|cancel)$/, "missions.manage", "Retry or cancel a mission"],
  ["POST", /^\/api\/calls\/settings$/, "calls.place", "Call settings (AI stand-in or phone, automatic hand-off)"],
  ["POST", /^\/api\/calls(\/[^/]+\/hangup)?$/, "calls.place", "Call a guest, or end a call"],
  ["POST", /^\/api\/inbox\/check$/, "messages.send", "Check the mailbox now"],
  ["POST", /^\/api\/inbox\/test$/, "integrations.manage", "Send a test email to the inbox"],
  ["POST", /^\/api\/inbox\/guest-test$/, "integrations.manage", "Send a test email to the hotel mailbox as a guest"],
  ["POST", /^\/api\/(whatsapp|sms)\/settings$/, "integrations.manage", "WhatsApp and SMS settings"],
  ["POST", /^\/api\/(whatsapp|sms)\/forwarding$/, "integrations.manage", "Forward the Infobip number's incoming messages to this app"],
  ["POST", /^\/api\/whatsapp\/(template-request|check)$/, "integrations.manage", "Request the WhatsApp template, check its approval"],
  ["PUT POST", /^\/api\/teams\/(settings|test|digest)$/, "integrations.manage", "Microsoft Teams: settings, a test message and the daily digest"],
  ["POST", /^\/api\/teams\/simulator\/(rate-change|decide)$/, "integrations.manage", "Microsoft Teams: the approval simulator (an agent's request, then Approve or Reject as the approver)"],
  ["PUT DELETE", /^\/api\/human-loop\/(settings|rules\/[a-z]+)$/, "humanloop.manage", "Human in the loop: who is alerted, on which channels and how it escalates"],
  ["POST", /^\/api\/human-loop\/test$/, "humanloop.manage", "Human in the loop: send yourself a test alert"],
  ["PUT", /^\/api\/human-loop\/people\/phone$/, "humanloop.manage", "Human in the loop: the number escalations text and ring for a person"],
  ["POST", /^\/api\/human-loop\/cases\/HL-[0-9A-F]{6}\/(take|done)$/, "view.operations", "Human in the loop: take an item that waits for a person, or mark it resolved"],
  ["POST", /^\/api\/human-loop\/cases\/HL-[0-9A-F]{6}\/(agents|escalate)$/, "missions.start", "Human in the loop: hand an email to the AI agents, or escalate an item now"],
  ["POST", /^\/api\/copilot\/keys$/, "integrations.manage", "Integration Hub: create a connector key"],
  ["POST", /^\/api\/agent365\/identities\/check$/, "view.operations", "Microsoft Agent 365: check now whether Microsoft Entra still lets each agent act"],
  ["DELETE", /^\/api\/copilot\/keys\/[^/]+$/, "integrations.manage", "Integration Hub: revoke a connector key"],
  ["POST", /^\/api\/copilot\/try$/, "integrations.manage", "Integration Hub: try a tool as Copilot calls it"],
  ["POST", /^\/api\/copilot\/try-a2a$/, "integrations.manage", "Integration Hub: send a message to the workforce as a partner's agent does (A2A)"],
  ["POST", /^\/api\/integrations\/tmf\/try$/, "integrations.manage", "Integration Hub: try a TM Forum Open API call as a connected OSS/BSS makes it (the call needs its own permission too)"],
  ["POST", /^\/api\/integrations\/tmf\/listeners\/HUB-[0-9A-F]{6}\/test$/, "integrations.manage", "Integration Hub: send a test event to a webhook listener"],
  ["POST", /^\/api\/(whatsapp\/messages|sms\/messages|sms\/handset)$/, "messages.send", "Send WhatsApp or SMS"],
  ["POST", /^\/api\/facility\/briefing$/, "view.operations", "The AI analyst's briefing"],
  ["POST", /^\/api\/facility\/insights\/[^/]+\/act$/, "missions.start", "Act on an IoT detection"],
  ["POST", /^\/api\/assistant\/chat$/, "view.operations", "Ask the AI assistant"],
  ["POST", /^\/api\/orchestrator\/threads$/, "view.operations", "AI Orchestrator: start a conversation"],
  ["POST", /^\/api\/orchestrator\/threads\/TH-[0-9A-F]{6}\/messages$/, "view.operations", "AI Orchestrator: ask a question or shape a plan (nothing runs before Confirm)"],
  ["POST", /^\/api\/orchestrator\/threads\/TH-[0-9A-F]{6}\/confirm$/, "missions.start", "AI Orchestrator: confirm a plan (every step is checked again for the person)"],
  ["POST", /^\/api\/orchestrator\/threads\/TH-[0-9A-F]{6}\/cancel$/, "view.operations", "AI Orchestrator: set a plan aside, or cancel its running work (that needs Retry and cancel missions)"],
  ["POST", /^\/api\/orchestrator\/threads\/TH-[0-9A-F]{6}\/save$/, "designer.processes", "AI Orchestrator: save a plan as a designed process"],
  ["DELETE", /^\/api\/orchestrator\/threads\/TH-[0-9A-F]{6}$/, "view.operations", "AI Orchestrator: delete a conversation"],
  ["POST", /^\/api\/network\/simulate$/, "missions.start", "Live Operations: simulate a fault (its alarm starts the runbook)"],
  ["POST", /^\/api\/network\/restore$/, "missions.manage", "Live Operations: restore after the repair"],
  ["POST", /^\/api\/network\/reset$/, "demo.reset", "Live Operations: back to normal"],
  ["POST", /^\/api\/network\/analyze$/, "view.operations", "Live Operations: the AI's analysis"],
  ["POST", /^\/api\/btwin\/whatif$/, "view.operations", "3D Digital Twin: rehearse a what-if in the sandbox (nothing changes live)"],
  ["POST", /^\/api\/btwin\/whatif\/WI-[0-9A-F]{6}\/run$/, "missions.start", "3D Digital Twin: run a what-if live with the chosen response (its runbook starts)"],
  ["POST", /^\/api\/btwin\/restore$/, "missions.manage", "3D Digital Twin: back to normal after a live what-if"],
  ["POST", /^\/api\/foresight\/predictions\/FX-[0-9A-F]{6}\/act$/, "missions.start", "Foresight: act on a prediction (its runbook or mission starts)"],
  ["POST", /^\/api\/foresight\/autopilot$/, "autonomy.policy", "Foresight: let the agents act on likely risks on their own"],
  ["POST", /^\/api\/guardrails\/draft$/, "access.agents", "Guardrails: draft a policy from plain words with AI"],
  ["POST", /^\/api\/guardrails\/test$/, "view.operations", "Guardrails: test what an agent may do"],
  ["POST", /^\/api\/guardrails\/(halt|resume)$/, "autonomy.policy", "Guardrails: pause or resume every agent's autonomy"],
  ["POST PATCH DELETE", /^\/api\/guardrails(\/GR-[\w-]+)?$/, "access.agents", "Guardrails: add, change or delete a policy"],
  ["POST", /^\/api\/mesh\/send$/, "missions.start", "Agent Mesh: send a partner's AI agent a request (A2A)"],
  ["POST DELETE", /^\/api\/mesh\/partners(\/[\w-]+)?$/, "integrations.manage", "Agent Mesh: add or remove a partner's AI agent"],
  ["POST", /^\/api\/decisions$/, "missions.start", "Decision Room: convene a decision"],
  ["POST", /^\/api\/decisions\/DR-[0-9A-F]{6}\/whatif$/, "view.operations", "Decision Room: what-if on an option"],
  ["POST", /^\/api\/decisions\/DR-[0-9A-F]{6}\/decide$/, "missions.approve", "Decision Room: decide (within the approval limit)"],
  ["POST", /^\/api\/goals\/interventions\/IV-[0-9A-F]{6}\/launch$/, "missions.start", "Goals: launch an intervention"],
  ["POST", /^\/api\/goals\/interventions\/IV-[0-9A-F]{6}\/plan$/, "view.operations", "Goals: plan an intervention with the AI Orchestrator"],
  ["POST", /^\/api\/goals\/interventions\/IV-[0-9A-F]{6}\/dismiss$/, "missions.manage", "Goals: dismiss an intervention"],
  ["POST PATCH DELETE", /^\/api\/goals(\/GO-[0-9A-F]{6})?$/, "autonomy.policy", "Goals: set, change or remove a goal"],
  ["POST", /^\/api\/learning\/lessons$/, "designer.agents", "Learning: teach the agents a lesson"],
  ["POST", /^\/api\/knowledge\/sources(\/KS-[0-9A-F]{6}\/refresh)?$/, "knowledge.manage", "Knowledge sources: add a website, document or note, or read one again"],
  ["PATCH DELETE", /^\/api\/knowledge\/sources\/KS-[0-9A-F]{6}$/, "knowledge.manage", "Knowledge sources: change who may use one, or remove it"],
  ["POST", /^\/api\/knowledge\/search$/, "view.operations", "Knowledge sources: try a search as the agents run it"],
  ["POST PUT", /^\/api\/brands(\/refresh|\/[a-z0-9-]{2,40}(\/logo)?)$/, "admin.branding", "Organisation logos: read them again, correct a website or upload a logo"],
  ["POST", /^\/api\/learning\/lessons\/LS-[0-9A-F]{6}\/review$/, "designer.agents", "Learning: approve, edit, retire or reject a lesson"],
  ["POST", /^\/api\/qnbn\/(quote|feasibility)$/, "view.operations", "QNBN: a quote at the published tariffs, or a route's feasibility"],
  ["POST", /^\/api\/qnbn\/orders$/, "missions.start", "QNBN: place a service order"],
  ["POST", /^\/api\/qnbn\/orders\/SO-\d{2}-\d{4,5}\/advance$/, "missions.manage", "QNBN: move a service order to its next stage"],
  ["POST", /^\/api\/qnbn\/tickets$/, "missions.start", "QNBN: open a trouble ticket"],
  ["POST", /^\/api\/qnbn\/tickets\/TT-\d{2}-\d{5}\/resolve$/, "missions.manage", "QNBN: resolve a trouble ticket"],
  ["POST", /^\/api\/qnbn\/complaints$/, "missions.start", "QNBN: register a client's complaint"],
  ["POST", /^\/api\/qnbn\/complaints\/CMP-\d{2}-\d{4}\/(acknowledge|investigate|await|resolve|close|escalate|reopen)$/, "missions.manage", "QNBN: acknowledge, investigate, resolve, close or escalate a complaint"],
  ["POST", /^\/api\/qnbn\/invoices\/INV-\d{4}-\d{4}\/dispute$/, "missions.start", "QNBN: notify a billing dispute (within 30 days of the invoice)"],
  ["POST", /^\/api\/qnbn\/disputes\/(BD-\d{2}-\d{3})\/(investigate|joint|escalate|refer|resolve)$/, (m, req) => ({ permission: m[2] === "resolve" ? "missions.approve" : "missions.manage", amount: m[2] === "resolve" && req.body?.outcome !== "Charges confirmed" ? Number(req.body?.creditAmount) || (qnbn.ready ? qnbn.dispute(m[1])?.amount : null) || null : null }), "QNBN: move a billing dispute on, or settle it (a credit note needs an approver within their limit)"],
  ["POST", /^\/api\/qnbn\/access$/, "missions.start", "QNBN: request central office access for a client"],
  ["POST", /^\/api\/qnbn\/access\/AR-\d{2}-\d{4}\/decide$/, "missions.approve", "QNBN: approve or reject central office access"],
  ["POST", /^\/api\/qnbn\/works\/PW-\d{2}-\d{4}\/reschedule$/, "missions.manage", "QNBN: move planned works to a later window (the clients are notified again)"],
  ["POST", /^\/api\/qnbn\/inventory\/(reserve|issue)$/, "missions.start", "QNBN: reserve a spare part, or issue it to an engineer"],
  ["POST", /^\/api\/qnbn\/inventory\/(transfer|reorder)$/, "missions.manage", "QNBN: move a spare part between stores, or order it from its vendor"],
  ["POST", /^\/api\/autonomy\/policy$/, "autonomy.policy", "Autonomy policy"],
  ["POST", /^\/api\/autonomy\/decisions\/(AD-[0-9A-F]{6})\/(approve|decline)$/, (m) => ({ permission: "missions.approve", amount: m[2] === "approve" ? decisionAmount(m[1]) : null }), "Approve or decline an autonomous decision"],
  ["POST", /^\/api\/autonomy\/signals\/[^/]+\/act$/, "missions.start", "Act on a signal now"],
  ["POST", /^\/api\/alarms$/, "missions.start", "Raise a monitoring alarm (it starts the edition's runbook)"],
  ["POST", /^\/api\/autopilot\/settings$/, "autopilot.control", "Autopilot"],
  ["POST PUT DELETE", /^\/api\/fabric\/(ask|query|reports)(\/.*)?$/, "view.fabric", "Fabric queries, AI reports and My reports"],
  ["POST", /^\/api\/checkin\/(scan|face)$/, "calls.place", "Self check-in at the lobby avatar (passport, or face check-in for the guest whose face is on file)"],
  ["POST", /^\/api\/checkin\/face\/reset$/, "demo.reset", "Reset the presenter's face check-in for the demo"],
  // The NOC features (server/noc): each route declares its own permission (server/noc/registry.js).
  ...["POST", "PUT", "PATCH", "DELETE"].map((method) => [method, /^\/api\/noc\/.+$/, (m) => nocRule(method, m[0]), "NOC"]),
];

/** The permission (and amount, for approvals) a changing request needs; unknown routes are Global Administrator only. */
export function ruleFor(method, pathname, req = null) {
  for (const [methods, pattern, need, label] of ROUTES) {
    if (!methods.split(" ").includes(method)) continue;
    const match = pattern.exec(pathname);
    if (!match) continue;
    const resolved = typeof need === "function" ? need(match, req ?? {}) : { permission: need, amount: null };
    return { ...resolved, label };
  }
  // No rule at all: Global Administrator only, and reported (Access management's coverage) as a gap to close.
  return { permission: "*", amount: null, label: "Platform administration", unmapped: true };
}

class Access extends EventEmitter {
  #roles = [];
  #assignments = [];
  #audit = [];
  #seed = null;
  #write = writeQueue(FILE, "access");
  coverage = null;

  async load() {
    // The bundled first-run roles are the demo tenant's people: a customer's own deployment starts without them.
    this.#seed = isDemoTenant(config.tenantId) ? await readJson(SEED_FILE) : null;
    const data = await readJson(FILE);
    if (data?.version === 1) {
      // A permission that no longer exists (changing the industry is now the Global Administrator's alone) leaves the roles,
      // and so do settings, which no custom role may hold.
      this.#roles = (data.roles ?? []).map((r) => ({ ...r, permissions: grantable(r.permissions ?? []) }));
      this.#assignments = data.assignments ?? [];
      this.#audit = data.audit ?? [];
    } else {
      this.#seedAssignments();
      await this.#save();
    }
    if (config.access.requireSignIn && !easyAuthInFront()) {
      console.warn("[access] ACCESS_REQUIRE_SIGN_IN=on, but no Microsoft Entra sign-in stands in front of the app (Container Apps authentication: AUTH_SIGN_IN with PUBLIC_HOSTNAME): nobody can sign in, so the console refuses everyone. Deploy it with an app registration (-EntraAppClientId, or azd's AUTH_CLIENT_ID).");
    }
    // No Global Administrator yet (a new deployment): who can set the organisation's roles up.
    if (config.access.requireSignIn && !this.hasGlobalAdmin()) {
      console.warn(config.access.admins.length ? `[access] No Global Administrator is assigned yet: ${config.access.admins.join(", ")} (ACCESS_ADMINS) act as Global Administrators until one is` : "[access] No Global Administrator is assigned and ACCESS_ADMINS names nobody: nobody can administer the console. Set ACCESS_ADMINS to the first administrators' account names or object IDs.");
    }
    const wanted = config.copilot.externalDefaultRole;
    if (wanted && !this.externalDefaultRole()) console.warn(`[access] The role for other organisations (Admin › Copilot & MCP sign-in) “${line(wanted, 60)}” ${this.#roleNamed(wanted) ? "is not a read-only role: people of other organisations get no role until one is given to them by name" : "is not a role here (give a role ID such as auditor, or a role's name)"}`);
    // People of other organisations never hold Global Administrator (an earlier version let one be given): it ends here.
    const outside = this.#assignments.filter((a) => a.principalType === "external" && this.role(a.roleId)?.permissions.includes("*"));
    if (outside.length) {
      this.#assignments = this.#assignments.filter((a) => !outside.includes(a));
      for (const a of outside) this.audit({ kind: "system", name: "Access management" }, { category: "assignment", action: `Removed ${this.role(a.roleId)?.name ?? a.roleId}`, target: this.#targetOf(a), detail: "Global Administrator is for the organisation's own people only" });
      await this.#save();
    }
  }

  #save() {
    return this.#write(JSON.stringify({ version: 1, roles: this.#roles, assignments: this.#assignments, audit: this.#audit }, null, 1));
  }

  /** First run: the presenter (and the seed file's demo staff, if any) get their roles. */
  #seedAssignments() {
    const presenter = this.presenter();
    const by = { name: "Access management (first run)", upn: null };
    const at = new Date().toISOString();
    const add = (principalType, principal, roleId, { days = null, justification = "" } = {}) => {
      if (!principal || !this.role(roleId)) return;
      const name = principal.displayName ?? principal.name;
      this.#assignments.push({ id: newId("RA"), principalType, principalId: principal.id, principalName: name, principalUpn: principal.userPrincipalName ?? principal.upn ?? null, roleId, scope: "organisation", startsAt: at, expiresAt: days ? new Date(Date.now() + days * 86_400_000).toISOString() : null, justification: line(justification, 200), assignedBy: by, assignedAt: at });
    };
    // A customer's own deployment with sign-in enforced starts with nobody: its first administrators (ACCESS_ADMINS) assign the roles.
    if (this.#seed || !config.access.requireSignIn) add("user", presenter.user ?? { id: presenter.id, name: presenter.name, upn: presenter.upn }, "global-admin", { justification: "The presenter: the demo's identity while sign-in is off" });
    for (const s of this.#seed?.assignments ?? []) {
      if (s.group) add("group", directory.groups.find((g) => g.displayName === s.group), s.role, s);
      else if (directory.byUpn(s.principal)?.id !== presenter.id) add("user", directory.byUpn(s.principal), s.role, s);
    }
    this.#audit.unshift({ id: newId("AU"), at, clock: hotelClock.hhmm(), category: "assignment", action: "Seeded the first role assignments", target: `${this.#assignments.length} assignments`, detail: this.#assignments.some((a) => a.roleId === "global-admin") ? `${presenter.name} is Global Administrator` : `No Global Administrator yet: ${(config.access.admins ?? []).join(", ") || "nobody (ACCESS_ADMINS is empty)"} act as one until someone is assigned`, actor: { name: by.name, upn: null, kind: "system" } });
  }

  /** The demo's identity while sign-in is off: the presenter, as a user of the directory when the seed names one. */
  presenter() {
    const user = directory.byUpn(this.#seed?.presenter) ?? directory.users.find((u) => u.displayName === PRESENTER.name && u.userType === "Member") ?? null;
    return user ? { id: user.id, name: user.displayName, upn: user.userPrincipalName, jobTitle: PRESENTER.title, user } : { id: "presenter", name: PRESENTER.name, upn: null, jobTitle: PRESENTER.title, user: null };
  }

  /**
   * The identity a request acts as. ACCESS_REQUIRE_SIGN_IN=on (enforced): the Easy Auth principal and its own roles,
   * nobody else. Off (the demo, the default): the presenter, whoever signed in to the hosted app, or the directory user
   * the console views as (header x-view-as); the signed-in account is kept for the audit trail.
   */
  identity(req) {
    // Easy Auth's principal headers count only with Container Apps authentication in front: it strips the ones a client sends.
    const signed = easyAuthInFront() ? signedInUser(req) : { signedIn: false };
    if (config.access.requireSignIn) {
      if (!signed.signedIn) return { kind: "anonymous", id: null, name: "Not signed in", upn: null, jobTitle: null, user: null };
      // The person by their Microsoft Entra object ID, as role assignments name them. Never by account name while the
      // sign-in has an object ID: a name can pass to a new account, which must not inherit the old one's roles.
      const user = signed.oid ? directory.user(signed.oid) : directory.byUpn(signed.upn);
      const id = user?.id ?? signed.oid ?? `upn:${signed.upn}`;
      const profile = people.profileOf(id);
      const me = { kind: "signed-in", id, name: user?.displayName ?? profile?.displayName ?? signed.name, upn: signed.upn, jobTitle: user?.jobTitle ?? profile?.jobTitle ?? null, user, oid: signed.oid, tenantId: signed.tenantId, groupIds: signed.groups };
      // An administrator may preview the app as a colleague (their roles, nobody else's): audited, and never the other way round.
      const previewed = req.get("x-view-as");
      if (previewed && GUID.test(previewed) && previewed !== me.id && this.mayViewAs(me)) {
        const other = directory.user(previewed);
        if (other) return { kind: "view-as", id: other.id, name: other.displayName, upn: other.userPrincipalName, jobTitle: other.jobTitle, user: other, presenter: { id: me.id, name: me.name, upn: me.upn, jobTitle: me.jobTitle }, signedInAs: signed.upn };
      }
      return me;
    }
    const presenter = { kind: "presenter", ...this.presenter(), signedInAs: signed.signedIn ? signed.upn : null };
    // A visitor of an open demo link who did not sign in runs the whole demo as the presenter; what they create that
    // outlasts the demo is time-limited (connector keys, server/copilot.js). View as keeps the mark.
    if (config.access.signIn === "open" && config.publicHost && !signed.signedIn) presenter.visitor = true;
    const viewAs = req.get("x-view-as");
    if (viewAs && GUID.test(viewAs) && viewAs !== presenter.id) {
      const user = directory.user(viewAs);
      if (user) return { kind: "view-as", id: user.id, name: user.displayName, upn: user.userPrincipalName, jobTitle: user.jobTitle, user, presenter: { id: presenter.id, name: presenter.name }, signedInAs: presenter.signedInAs, ...(presenter.visitor ? { visitor: true } : {}) };
    }
    return presenter;
  }

  role(id) {
    return BUILT_IN_ROLES.find((r) => r.id === id) ?? this.#roles.find((r) => r.id === id) ?? null;
  }

  /** A role by its ID or its name, in any case. */
  #roleNamed(value) {
    const key = String(value ?? "").trim().toLowerCase();
    return key ? (this.roles().find((r) => r.id.toLowerCase() === key || r.name.toLowerCase() === key) ?? null) : null;
  }

  /**
   * The role everyone of another allowed organisation gets while no assignment gives them one (Admin › Copilot & MCP
   * sign-in, COPILOT_EXTERNAL_DEFAULT_ROLE): a read-only role, or none. More is given to a named person.
   */
  externalDefaultRole() {
    const role = this.#roleNamed(config.copilot.externalDefaultRole);
    return readOnly(role) ? role : null;
  }

  /**
   * A person of another organisation signed in: assignments made for their account name are linked to their Microsoft
   * Entra account (organisation and object ID), so they follow that account from now on, not whoever takes the name later.
   */
  async linkExternal(identity) {
    const x = identity?.external;
    const upn = String(identity?.upn ?? "").toLowerCase();
    if (!x || !upn) return;
    const open = this.#assignments.filter((a) => a.principalType === "external" && !a.objectId && a.principalUpn === upn && (!a.tenantId || a.tenantId === x.tenantId));
    if (!open.length) return;
    for (const a of open) Object.assign(a, { tenantId: x.tenantId, objectId: x.objectId, linkedAt: new Date().toISOString(), ...(a.principalName === a.principalUpn && identity.name ? { principalName: line(identity.name, 80) } : {}) });
    this.audit({ kind: "signed-in", name: identity.name, upn: identity.upn }, { category: "assignment", action: "Linked to a Microsoft Entra account at first sign-in", target: `${open[0].principalName} (another organisation)`, detail: `tenant ${x.tenantId} · object ID ${x.objectId} · ${open.length} assignment${open.length === 1 ? "" : "s"}` });
  }

  /** Who may use View as: the demo's presenter (sign-in off), or a signed-in person who manages access. */
  mayViewAs(identity) {
    if (identity?.kind === "presenter") return true;
    if (identity?.kind !== "signed-in") return false;
    const eff = this.effective(identity);
    return eff.all || eff.permissions.has("access.manage");
  }

  /** Whether a person may see contacts' phone numbers and email addresses: those whose role lets them call or message. */
  mayContact(identity) {
    const eff = this.effective(identity);
    return eff.all || eff.permissions.has("calls.place") || eff.permissions.has("messages.send");
  }

  roles() {
    return [...BUILT_IN_ROLES, ...this.#roles];
  }

  /**
   * The groups a person belongs to, for roles assigned to groups: what Microsoft Graph said in the last minutes (nested
   * groups included, server/entra-people.js) when the app's identity may read it; else the groups their sign-in carried
   * together with the synced directory's.
   */
  groupIdsOf(identity) {
    if (!identity?.id) return new Set();
    const live = people.groupIdsOf(identity.id);
    if (live) return new Set(live);
    return new Set([...(identity.user || directory.user(identity.id) ? directory.groupsOf(identity.id).map((g) => g.id.toLowerCase()) : []), ...(identity.groupIds ?? [])]);
  }

  /** Whether any Global Administrator is assigned in this organisation (people of other organisations don't count). */
  hasGlobalAdmin(now = Date.now()) {
    return this.#assignments.some((a) => isActive(a, now) && a.roleId === "global-admin" && a.principalType !== "external");
  }

  /** A signed-in person the deployment names as a first administrator, while nobody is assigned Global Administrator. */
  #firstAdmin(identity) {
    const named = config.access.admins ?? [];
    if (identity.kind !== "signed-in" || identity.external || !named.length || this.hasGlobalAdmin()) return false;
    return [identity.oid, identity.id, identity.upn].some((v) => v && named.includes(String(v).toLowerCase()));
  }

  /** Roles (direct and through groups), permissions and approval limit an identity has right now. */
  effective(identity) {
    if (!identity?.id) return { roles: [], permissions: new Set(), all: false, approvalLimit: 0 };
    // A service of the platform acting on its own (the email desk): its fixed role, never assigned, never an approver.
    if (identity.kind === "service") {
      const role = SERVICE_ROLES[identity.service];
      if (!role) return { roles: [], permissions: new Set(), all: false, approvalLimit: 0 };
      const all = role.permissions.includes("*");
      return { roles: [{ role, assignment: null, via: "Service" }], permissions: new Set(all ? KEYS : role.permissions), all, approvalLimit: role.approvalLimit };
    }
    const groupIds = this.groupIdsOf(identity);
    const now = Date.now();
    const roles = [];
    for (const a of this.#assignments) {
      if (!isActive(a, now)) continue;
      const direct = (a.principalType === "user" && a.principalId === identity.id) || isExternal(a, identity);
      if (!direct && !(a.principalType === "group" && groupIds.has(String(a.principalId).toLowerCase()))) continue;
      const role = this.role(a.roleId);
      // People of other organisations never get full control, whatever an assignment says.
      if (role && !(identity.external && role.permissions.includes("*"))) roles.push({ role, assignment: a, via: direct ? "Direct" : `Group · ${directory.group(a.principalId)?.displayName ?? a.principalName}` });
    }
    // Someone of another allowed organisation that no assignment gives a role: the default for other organisations, if any.
    const fallback = !roles.length && identity.external ? this.externalDefaultRole() : null;
    if (fallback) roles.push({ role: fallback, assignment: null, via: "Default for other organisations" });
    // A new deployment with no Global Administrator assigned yet: the people it names (ACCESS_ADMINS) act as one until
    // someone is assigned, so the organisation sets up its own roles. Never alongside an assignment of the role.
    if (!roles.some((r) => r.role.permissions.includes("*")) && this.#firstAdmin(identity)) roles.push({ role: this.role("global-admin"), assignment: null, via: "First administrator (the deployment's ACCESS_ADMINS)" });
    const all = roles.some((r) => r.role.permissions.includes("*"));
    // Settings are the Global Administrator's alone, whatever a role says (least privilege).
    const permissions = new Set(all ? KEYS : roles.flatMap((r) => r.role.permissions).filter((p) => !ADMIN_ONLY.has(p)));
    const approvers = roles.filter((r) => r.role.permissions.includes("*") || r.role.permissions.includes("missions.approve"));
    const approvalLimit = !approvers.length ? 0 : approvers.some((r) => r.role.approvalLimit == null) ? null : Math.max(...approvers.map((r) => r.role.approvalLimit));
    return { roles, permissions, all, approvalLimit };
  }

  check(identity, permission, { amount = null } = {}) {
    if (permission === null) return { ok: true };
    const eff = this.effective(identity);
    const meta = PERMISSION[permission] ?? { key: "*", label: "Platform administration", area: "Administer" };
    if (identity.kind === "anonymous") return { ok: false, reason: "signin", message: "Sign in first: this app requires Microsoft Entra ID sign-in for changes." };
    if (permission === "*" ? !eff.all : !eff.permissions.has(permission)) {
      return { ok: false, reason: "missing", message: `${who(identity)} doesn't have the “${meta.label}” permission (${meta.area}). An administrator can grant a role that includes it in Access management.` };
    }
    if (meta.limit && amount != null && eff.approvalLimit != null && amount > eff.approvalLimit) {
      return { ok: false, reason: "limit", limit: eff.approvalLimit, message: `${who(identity)} can approve up to ${qar(eff.approvalLimit)}; this one is ${qar(amount)}. Someone with a higher approval limit has to decide.` };
    }
    return { ok: true, limit: eff.approvalLimit };
  }

  // ---- the audit trail ----

  audit(identity, { category, action, target = "", detail = "" }) {
    const entry = { id: newId("AU"), at: new Date().toISOString(), clock: hotelClock.hhmm(), category, action, target: line(target, 160), detail: line(detail, 400), actor: { name: identity?.name ?? "System", upn: identity?.upn ?? null, kind: identity?.kind ?? "system", presenter: identity?.presenter?.name ?? null, signedInAs: identity?.signedInAs ?? null } };
    this.#audit = [entry, ...this.#audit].slice(0, MAX_AUDIT);
    this.#save();
    this.emit("change");
    // Every entry of this trail is also in the platform's audit log (Azure SQL), in its category there.
    const where = AUDIT_CATEGORY[category] ?? AUDIT_CATEGORY[String(category ?? "").toLowerCase()] ?? "admin";
    const critical = /global administrator/i.test(`${action} ${detail}`);
    auditLog.record({ category: where, action, actor: identity ?? { kind: "system", name: "System" }, target, detail, source: "access", severity: critical ? "high" : ["access", "security", "integration"].includes(where) ? "medium" : "info", data: { auditId: entry.id, trail: category } });
    return entry;
  }

  // ---- custom roles ----

  #checkRole(input, id = null) {
    const name = line(input?.name, 40);
    const errors = [];
    if (!ROLE_NAME.test(name)) errors.push("Name: 2 to 40 letters, digits or spaces");
    else if (this.roles().some((r) => r.id !== id && r.name.toLowerCase() === name.toLowerCase())) errors.push(`A role called “${name}” already exists`);
    const permissions = [...new Set(Array.isArray(input?.permissions) ? input.permissions : [])].filter((p) => !RETIRED.has(p));
    const unknown = permissions.filter((p) => !PERMISSION[p]);
    if (unknown.length) errors.push(`Unknown permissions: ${unknown.slice(0, 3).map((p) => line(p, 40)).join(", ")}`);
    const settings = permissions.filter((p) => ADMIN_ONLY.has(p));
    if (settings.length) errors.push(`${settings.map((p) => PERMISSION[p].label).join(", ")}: settings are the Global Administrator's alone, so no other role can hold ${settings.length === 1 ? "it" : "them"}`);
    if (!permissions.length) errors.push("Choose at least one permission");
    const colour = COLOURS.includes(input?.colour) ? input.colour : "navy";
    let approvalLimit = null;
    if (permissions.includes("missions.approve") && input?.approvalLimit !== null && input?.approvalLimit !== undefined && input?.approvalLimit !== "") {
      approvalLimit = Number(input.approvalLimit);
      if (!Number.isFinite(approvalLimit) || approvalLimit < 0 || approvalLimit > 10_000_000) errors.push("Approval limit: a whole amount in QAR from 0 to 10,000,000, or empty for no limit");
      else approvalLimit = Math.round(approvalLimit);
    }
    // The pages its people see: a list (Admin › Pages & tabs hides some for everyone besides), or null for every page
    // its permissions open. Access management, Admin and About aren't in a list: their permissions decide.
    let pages = null;
    if (Array.isArray(input?.pages)) {
      const list = [...new Set(input.pages.map((p) => String(p)))];
      const unknown = list.filter((p) => !HIDEABLE_PAGES.includes(p));
      if (unknown.length) errors.push(`Unknown pages: ${unknown.slice(0, 3).map((p) => line(p, 30)).join(", ")}`);
      else if (!list.length) errors.push("Pages: choose at least one, or let the role see every page its permissions open");
      else pages = HIDEABLE_PAGES.filter((p) => list.includes(p));
    }
    // Within those pages, the tabs its people see ("noc:incidents"): a page none of whose tabs are listed shows them all.
    let tabs = null;
    if (pages && Array.isArray(input?.tabs) && input.tabs.length) {
      const list = [...new Set(input.tabs.map((t) => String(t)))];
      const unknown = list.filter((t) => !TAB_REFS.includes(t));
      const outside = list.filter((t) => TAB_REFS.includes(t) && !pages.includes(t.split(":")[0]));
      if (unknown.length) errors.push(`Unknown tabs: ${unknown.slice(0, 3).map((t) => line(t, 40)).join(", ")}`);
      else if (outside.length) errors.push(`Tabs of pages the role doesn't see: ${outside.slice(0, 3).join(", ")}`);
      else tabs = TAB_REFS.filter((t) => list.includes(t));
    }
    if (errors.length) throw Object.assign(bad(errors.join(" · ")), { errors });
    return { name, description: line(input?.description, 200), colour, permissions: KEYS.filter((k) => permissions.includes(k)), approvalLimit, pages, tabs };
  }

  async createRole(input, identity) {
    const base = input?.from ? this.role(input.from) : null;
    const draft = base && !input.permissions ? { ...base, ...input, name: input.name ?? `${base.name} (copy)`, permissions: grantable(base.permissions.includes("*") ? KEYS : base.permissions) } : input;
    const role = { id: newId("CR"), ...this.#checkRole(draft), builtIn: false, createdAt: new Date().toISOString(), createdBy: identity.name, updatedAt: null };
    this.#roles.push(role);
    this.audit(identity, { category: "role", action: base ? `Cloned “${base.name}” as a custom role` : "Created a custom role", target: role.name, detail: `${role.permissions.length} permissions${role.approvalLimit != null ? ` · approves up to ${qar(role.approvalLimit)}` : ""}${role.pages ? ` · ${role.pages.length} pages` : ""}` });
    await this.#save();
    return role;
  }

  async updateRole(id, input, identity) {
    const role = this.role(id);
    if (!role) throw bad("Role not found", 404);
    if (role.builtIn) throw bad("Built-in roles are read-only: clone it to make your own version");
    const next = this.#checkRole(input, id);
    // An update that doesn't mention the pages (or their tabs) keeps the role's lists.
    if (input?.pages === undefined) {
      next.pages = role.pages ?? null;
      next.tabs = role.tabs ?? null;
    } else if (input?.tabs === undefined && next.pages) next.tabs = (role.tabs ?? []).filter((t) => next.pages.includes(t.split(":")[0]));
    if (next.tabs && !next.tabs.length) next.tabs = null;
    // The audit's words first: the role changes only once they are known.
    const label = (p) => PERMISSION[p]?.label ?? p;
    const added = next.permissions.filter((p) => !role.permissions.includes(p));
    const removed = role.permissions.filter((p) => !next.permissions.includes(p));
    const changes = [added.length && `added ${added.map(label).join(", ")}`, removed.length && `removed ${removed.map(label).join(", ")}`, JSON.stringify(role.pages ?? null) !== JSON.stringify(next.pages) && (next.pages ? `sees ${next.pages.length} page${next.pages.length === 1 ? "" : "s"}` : "sees every page its permissions open"), JSON.stringify(role.tabs ?? null) !== JSON.stringify(next.tabs) && (next.tabs ? `sees ${next.tabs.length} chosen tab${next.tabs.length === 1 ? "" : "s"}` : "sees every tab of its pages")].filter(Boolean);
    Object.assign(role, next, { updatedAt: new Date().toISOString(), updatedBy: identity.name });
    this.audit(identity, { category: "role", action: "Changed a custom role", target: role.name, detail: changes.join(" · ") || "name, description, colour or limit" });
    await this.#save();
    return role;
  }

  async deleteRole(id, identity) {
    const role = this.role(id);
    if (!role) throw bad("Role not found", 404);
    if (role.builtIn) throw bad("Built-in roles cannot be deleted");
    const users = this.#assignments.filter((a) => a.roleId === id);
    if (users.length) throw bad(`${users.length} assignment${users.length === 1 ? " uses" : "s use"} this role: remove ${users.length === 1 ? "it" : "them"} first`, 409);
    this.#roles = this.#roles.filter((r) => r.id !== id);
    this.audit(identity, { category: "role", action: "Deleted a custom role", target: role.name });
    await this.#save();
  }

  // ---- role assignments ----

  /**
   * When an assignment applies: from `startsAt` (now up to a year ahead; empty, or less than a minute away: now) until
   * `hours` after its start or `expiresAt`, at most 365 days after the start (neither: permanent).
   */
  #window(input, now = Date.now()) {
    const start = this.#startFrom(input?.startsAt, now);
    let end = null;
    if (given(input?.hours)) end = start + this.#hours(input.hours, "Active for");
    else if (given(input?.expiresAt)) end = this.#checkEnd(Date.parse(input.expiresAt), start, now);
    return { startsAt: iso(start), expiresAt: end === null ? null : iso(end), scheduled: start > now };
  }

  /** A start: now, or a later time within a year (a time a few minutes past, or less than a minute ahead, counts as now). */
  #startFrom(value, now) {
    if (!given(value) || value === "now") return now;
    const t = Date.parse(value);
    if (!Number.isFinite(t)) throw bad("Starts: a date and time");
    if (t < now - 5 * MINUTE) throw bad("Starts: now or a later date and time");
    if (t > now + 365 * DAY) throw bad("Starts: within the next 365 days");
    return t - now > MINUTE ? t : now;
  }

  /** Whole hours, from 1 to 365 days, in milliseconds. */
  #hours(value, label) {
    const hours = Number(value);
    if (!Number.isFinite(hours) || hours < 1 || hours > 8760) throw bad(`${label}: 1 hour to 365 days`);
    return Math.round(hours) * HOUR;
  }

  /** An end: after the start and after now, at most 365 days after whichever is later. */
  #checkEnd(end, start, now) {
    const from = Math.max(start, now);
    if (!Number.isFinite(end)) throw bad("Active until: a date and time");
    if (end <= from) throw bad(start > now ? "Active until: after it starts" : "Active until: a time in the future");
    if (end - from > 365 * DAY + MINUTE) throw bad(start > now ? "Active until: at most 365 days after it starts" : "Active until: at most 365 days from now");
    return end;
  }

  /** One assignment of a role to someone at a time: another that is active, or scheduled in the same window, is refused. */
  #refuseOverlap({ principalType, principalId, roleId }, when, label, roleName, now) {
    const start = Date.parse(when.startsAt);
    const end = when.expiresAt ? Date.parse(when.expiresAt) : Number.POSITIVE_INFINITY;
    const clash = this.#assignments.find((a) => a.principalType === principalType && a.principalId === principalId && a.roleId === roleId && endOf(a) > now && startOf(a) < end && endOf(a) > start);
    if (clash) throw bad(isActive(clash, now) ? `${label} already has ${roleName}` : `${label} already has ${roleName} ${windowWords(clash, now).replace(/^(time-bound|permanent,) /, "")}`, 409);
  }

  /** Who an assignment is for, as the audit trail names them. */
  #targetOf(a) {
    return `${a.principalName}${a.principalType === "group" ? " (group)" : a.principalType === "external" ? " (another organisation)" : ""}`;
  }

  async assign(input, identity) {
    if (input?.principalType === "external") return this.#assignExternal(input, identity);
    const principalType = input?.principalType === "group" ? "group" : "user";
    const presenter = this.presenter();
    const principal = input?.principalId === presenter.id && !presenter.user ? { id: presenter.id, displayName: presenter.name } : directory.principal(principalType, String(input?.principalId ?? ""));
    if (!principal) throw bad(`That ${principalType} is not in the directory: sync it from Microsoft Entra ID first`);
    const role = this.role(String(input?.roleId ?? ""));
    if (!role) throw bad("Choose a role");
    const now = Date.now();
    const when = this.#window(input, now);
    this.#refuseOverlap({ principalType, principalId: principal.id, roleId: role.id }, when, principal.displayName, role.name, now);
    const a = { id: newId("RA"), principalType, principalId: principal.id, principalName: principal.displayName, principalUpn: principal.userPrincipalName ?? null, roleId: role.id, scope: "organisation", startsAt: when.startsAt, expiresAt: when.expiresAt, ...(when.scheduled ? { scheduled: true } : {}), justification: line(input?.justification, 200), assignedBy: { name: identity.name, upn: identity.upn ?? null }, assignedAt: iso(now) };
    this.#assignments.push(a);
    this.audit(identity, { category: "assignment", action: `Assigned ${role.name}`, target: this.#targetOf(a), detail: [windowWords(a, now), when.scheduled && "scheduled", a.justification && `“${a.justification}”`].filter(Boolean).join(" · ") });
    await this.#save();
    return a;
  }

  /**
   * A role for a person of another allowed organisation (Microsoft 365 Copilot in a partner's tenant), by the account name
   * they sign in with: they are not in this directory, so nothing is looked up. Their first sign-in links it to their
   * Microsoft Entra account. Never Global Administrator: the platform's settings stay with the organisation's own people.
   */
  async #assignExternal(input, identity) {
    const tenants = externalTenants();
    if (!tenants.length) throw bad("No other organisation may sign in yet: add its tenant ID in Admin › Copilot & MCP sign-in first");
    const upn = line(input?.principalUpn, 120).toLowerCase();
    if (!UPN.test(upn)) throw bad("Account name: the name the person signs in with, e.g. name@partner.onmicrosoft.com");
    if (directory.byUpn(upn)) throw bad(`${upn} is in your organisation's directory: assign the role to them in Users`);
    const tenantId = input?.tenantId ? line(input.tenantId, 40).toLowerCase() : null;
    if (tenantId && !tenants.includes(tenantId)) throw bad(`Organisation: one of the tenants allowed in Admin › Copilot & MCP sign-in (${tenants.join(", ")})`);
    const role = this.role(String(input?.roleId ?? ""));
    if (!role) throw bad("Choose a role");
    if (role.permissions.includes("*")) throw bad(`${role.name} is for your own organisation's people only: choose another role for people of other organisations`);
    const now = Date.now();
    const when = this.#window(input, now);
    const name = line(input?.principalName, 80) || upn;
    const principalId = `upn:${upn}`;
    this.#refuseOverlap({ principalType: "external", principalId, roleId: role.id }, when, name, role.name, now);
    const a = { id: newId("RA"), principalType: "external", principalId, principalName: name, principalUpn: upn, tenantId, objectId: null, roleId: role.id, scope: "organisation", startsAt: when.startsAt, expiresAt: when.expiresAt, ...(when.scheduled ? { scheduled: true } : {}), justification: line(input?.justification, 200), assignedBy: { name: identity.name, upn: identity.upn ?? null }, assignedAt: iso(now) };
    this.#assignments.push(a);
    this.audit(identity, { category: "assignment", action: `Assigned ${role.name}`, target: this.#targetOf(a), detail: [upn, tenantId ? `tenant ${tenantId}` : "any allowed organisation", windowWords(a, now), when.scheduled && "scheduled", a.justification && `“${a.justification}”`].filter(Boolean).join(" · ") });
    await this.#save();
    return a;
  }

  /** Whether `person` still manages access with only `list`'s assignments. */
  #keepsAccess(list, person) {
    const before = this.#assignments;
    this.#assignments = list;
    try {
      return this.effective(person).permissions.has("access.manage");
    } finally {
      this.#assignments = before;
    }
  }

  /**
   * Whether an active assignment may end (removed, ended early or shortened): never the one the presenter manages access
   * through while sign-in is off, nor this organisation's last active Global Administrator (someone of another
   * organisation never counts, and neither does a scheduled one). Scheduled and ended assignments can always go.
   */
  #mayEnd(a, now) {
    if (!isActive(a, now)) return;
    const rest = this.#assignments.filter((x) => x !== a);
    if (!config.access.requireSignIn) {
      const presenter = { kind: "presenter", ...this.presenter() };
      if (!this.#keepsAccess(rest, presenter)) throw bad(`This would lock ${presenter.name}, who the console acts as while sign-in is off, out of Access management`, 409);
    }
    if (a.roleId === "global-admin" && a.principalType !== "external" && !rest.some((x) => isActive(x, now) && x.roleId === "global-admin" && x.principalType !== "external")) throw bad("At least one Global Administrator assignment has to stay", 409);
  }

  async unassign(id, identity) {
    const a = this.#assignments.find((x) => x.id === id);
    if (!a) throw bad("Assignment not found", 404);
    const now = Date.now();
    this.#mayEnd(a, now);
    this.#assignments = this.#assignments.filter((x) => x.id !== id);
    this.audit(identity, { category: "assignment", action: `Removed ${this.role(a.roleId)?.name ?? a.roleId}`, target: this.#targetOf(a), detail: statusOf(a, now) === "active" ? "" : statusOf(a, now) === "expired" ? "it had ended" : windowWords(a, now) });
    await this.#save();
  }

  /**
   * Extends, shortens or ends a role assignment (PATCH /api/access/assignments/:id, server/routes/access-assignments.js):
   * one change of its end, `expiresAt` (a time), `hours` (from its start, or from now once it has started), `extendHours`
   * (after its current end) or `endNow: true`; while it hasn't started, `startsAt` moves its start. `justification` says
   * why. An ended assignment stays ended (assign the role again), and the last active Global Administrator can't be ended
   * or shortened.
   */
  async updateAssignment(id, input, identity, now = Date.now()) {
    const a = this.#assignments.find((x) => x.id === id);
    if (!a) throw bad("Assignment not found", 404);
    if (endOf(a) <= now) throw bad("This assignment has ended: assign the role again", 409);
    const body = input && typeof input === "object" && !Array.isArray(input) ? input : {};
    const [change, ...more] = ["expiresAt", "hours", "extendHours", "endNow"].filter((key) => given(body[key]));
    if (more.length) throw bad("One change at a time: a new end, more time, or end it now");
    const moving = given(body.startsAt);
    if (!change && !moving) throw bad("Say what changes: a new end, more time, end it now or a new start");
    const was = { start: startOf(a), end: endOf(a), words: windowWords(a, now) };
    const started = was.start <= now;
    let start = was.start;
    let end = was.end;
    if (change === "endNow") {
      if (body.endNow !== true) throw bad("End now: true, or leave it out");
      if (moving) throw bad("End now changes nothing else");
      end = now;
    } else {
      if (moving) {
        if (started) throw bad("It has started already: only its end can change", 409);
        start = this.#startFrom(body.startsAt, now);
      }
      if (change === "extendHours") {
        if (!Number.isFinite(end)) throw bad("It is permanent: give it an end instead");
        end += this.#hours(body.extendHours, "Extend by");
      } else if (change === "hours") end = Math.max(start, now) + this.#hours(body.hours, "Active for");
      else if (change === "expiresAt") end = Date.parse(body.expiresAt);
      if (moving && !change && end <= start) throw bad("It would end before it starts: give it a new end too");
      if (change || Number.isFinite(end)) this.#checkEnd(end, start, now);
      if (start === was.start && end === was.end) throw bad("Nothing changes: it already ends then");
    }
    if (end < was.end) this.#mayEnd(a, now);
    const by = { name: identity?.name ?? "System", upn: identity?.upn ?? null };
    const justification = line(body.justification, 200);
    if (moving) a.startsAt = iso(start);
    a.expiresAt = Number.isFinite(end) ? iso(end) : null;
    if (change === "endNow") {
      a.endedEarly = { at: iso(now), by };
      // Recorded here: the sweeper never reports it as ended by itself.
      a.endNoted = iso(now);
    }
    // More time: the reminder before it ends is sent again, before the new end.
    if (end > was.end) delete a.remindedAt;
    const roleName = this.role(a.roleId)?.name ?? a.roleId;
    const span = (s, e) => [s > now && `from ${dateTime(s)}`, Number.isFinite(e) && `until ${dateTime(e)}`].filter(Boolean).join(" ") || "permanent";
    const action = change === "endNow" ? (started ? `Ended ${roleName} early` : `Cancelled ${roleName} before it started`) : moving ? `Rescheduled ${roleName}` : !Number.isFinite(was.end) ? `Made ${roleName} time-bound` : end > was.end ? `Extended ${roleName}` : `Shortened ${roleName}`;
    const what = change === "endNow" ? `was ${was.words}` : moving ? `${span(start, end)} (was ${span(was.start, was.end)})` : `until ${dateTime(end)} (was ${Number.isFinite(was.end) ? dateTime(was.end) : "permanent"})`;
    a.history = [...(a.history ?? []), { at: iso(now), by, action, detail: what, justification }].slice(-20);
    a.updatedAt = iso(now);
    a.updatedBy = by;
    this.audit(identity, { category: "assignment", action, target: this.#targetOf(a), detail: [what, justification && `“${justification}”`].filter(Boolean).join(" · ") });
    await this.#save();
    return this.#assignmentView(a, now);
  }

  /**
   * Time-bound access since the last look (server/routes/access-assignments.js asks every minute): a scheduled or
   * time-bound assignment that started, one about to end (`remindMs` before its end, once, when it lasts longer than
   * that) and one that ended by itself. Each moment is reported once and marked on its assignment, so a restart never
   * repeats one; `late` when it happened more than 15 minutes ago (the app was stopped), and one more than a day old is
   * only marked.
   */
  async sweepAssignments({ now = Date.now(), remindMs = 0 } = {}) {
    const moments = [];
    let marked = false;
    for (const a of this.#assignments) {
      const start = startOf(a);
      const end = endOf(a);
      if ((a.scheduled || a.expiresAt) && !a.startNoted && start <= now) {
        a.startNoted = iso(now);
        marked = true;
        if (end > now && now - start <= DAY) moments.push({ kind: "started", at: start, a });
      }
      if (remindMs > 0 && Number.isFinite(end) && !a.remindedAt && start <= now && end > now && end - now <= remindMs && end - start > remindMs) {
        a.remindedAt = iso(now);
        marked = true;
        moments.push({ kind: "ending", at: now, a });
      }
      if (Number.isFinite(end) && end <= now && !a.endNoted) {
        a.endNoted = iso(now);
        marked = true;
        if (now - end <= DAY) moments.push({ kind: "ended", at: end, a });
      }
    }
    if (marked) await this.#save();
    return moments.map(({ kind, at, a }) => ({ kind, at: iso(at), late: now - at > 15 * MINUTE, assignment: this.#assignmentView(a, now) }));
  }

  // ---- views ----

  #assignmentView(a, now = Date.now()) {
    const role = this.role(a.roleId);
    const group = a.principalType === "group" ? directory.group(a.principalId) : null;
    const user = a.principalType === "user" ? directory.user(a.principalId) : null;
    const external = a.principalType === "external";
    const view = { ...a, principalName: user?.displayName ?? group?.displayName ?? a.principalName, principalUpn: user?.userPrincipalName ?? a.principalUpn, members: group ? group.memberIds.length : null, roleName: role?.name ?? "Deleted role", roleColour: role?.colour ?? "slate", builtInRole: Boolean(role?.builtIn), status: statusOf(a, now), active: isActive(a, now), inDirectory: Boolean(user || group || a.principalId === this.presenter().id), external, ...(external ? { linked: Boolean(a.objectId) } : {}) };
    // The sweeper's marks are its own.
    delete view.startNoted;
    delete view.endNoted;
    return view;
  }

  /** What one identity is and may do (the console hides and disables what it may not). */
  me(identity) {
    const eff = this.effective(identity);
    const signIn = config.access.requireSignIn;
    // Container Apps authentication in front of the console: its sign-in and sign-out pages.
    const easyAuth = easyAuthInFront();
    const signedIn = identity.kind === "signed-in" || (identity.kind === "view-as" && signIn) || Boolean(identity.signedInAs);
    return {
      identity: { kind: identity.kind, id: identity.id, name: identity.name, upn: identity.upn, jobTitle: identity.jobTitle ?? null, presenter: identity.presenter ?? null, signedInAs: identity.signedInAs ?? null },
      // The person in the account menu: whoever signed in (an administrator previewing a colleague stays themselves);
      // the presenter's profile only while sign-in is off (the demo).
      account: this.#account(identity, signIn),
      demoMode: !signIn && (identity.kind === "presenter" || identity.kind === "view-as"),
      signIn,
      // Signing in and out go through the app (/signed-in, /signing-out), so both reach the audit log.
      signInUrl: easyAuth && !signedIn ? `/.auth/login/aad?post_login_redirect_uri=${encodeURIComponent("/signed-in?next=%2F")}` : null,
      // Signing out lands on the console's sign-in page, which never signs anyone in by itself (server/sign-in-gate.js).
      signOutUrl: easyAuth && signedIn ? "/signing-out" : null,
      // Signed in, but no role yet: the console says so instead of opening.
      noAccess: identity.kind === "anonymous" || (signIn && !eff.all && eff.permissions.size === 0),
      viewAs: identity.kind === "view-as",
      // View as: the presenter while sign-in is off; with sign-in, people who manage access (previewing a colleague).
      canViewAs: identity.kind === "view-as" || this.mayViewAs(identity),
      roles: eff.roles.map((r) => ({ id: r.role.id, name: r.role.name, colour: r.role.colour, via: r.via, expiresAt: r.assignment?.expiresAt ?? null })),
      permissions: [...eff.permissions],
      all: eff.all,
      approvalLimit: eff.approvalLimit,
      // Names for the console's messages ("doesn't have the … permission"); "*" is the Global Administrator's alone.
      catalogue: [...PERMISSIONS.map(({ key, label, area, adminOnly }) => ({ key, label, area, adminOnly: Boolean(adminOnly) })), { key: "*", label: "Global Administrator", area: "Administer", adminOnly: true }],
      // What the console shows this person (Admin › Pages & tabs, and their roles' page and tab lists).
      ...this.#shownFor(eff),
    };
  }

  /**
   * The pages a person is shown: what an administrator left visible, narrowed by the page lists of their roles; and the
   * tabs hidden on each page, for everyone or by their roles' tab lists. A page with none of its tabs left goes too.
   */
  #shownFor(eff) {
    const hidden = hiddenTabs();
    let pages = this.#pagesFor(eff);
    if (!eff.all && eff.roles.length && eff.roles.every((r) => r.role.pages)) {
      for (const [page, tabs] of Object.entries(TABS)) {
        // A role that lists none of a page's tabs shows them all; the union of what each role shows is shown.
        const shown = new Set();
        for (const r of eff.roles) {
          if (!r.role.pages.includes(page)) continue;
          const mine = (r.role.tabs ?? []).filter((t) => t.startsWith(`${page}:`)).map((t) => t.split(":")[1]);
          for (const [id] of tabs) if (!mine.length || mine.includes(id)) shown.add(id);
        }
        const extra = tabs.map(([id]) => id).filter((id) => !shown.has(id));
        if (extra.length) hidden[page] = [...new Set([...(hidden[page] ?? []), ...extra])];
      }
    }
    pages = pages.filter((id) => !TABS[id] || TABS[id].some(([tab]) => !hidden[id]?.includes(tab)));
    return { pages, hiddenTabs: hidden };
  }

  /** The pages a person is shown: what an administrator left visible, narrowed by the page lists of their roles. */
  #pagesFor(eff) {
    const hidden = new Set(navigation.get().hiddenPages);
    const shown = PAGES.map((p) => p.id).filter((id) => FIXED_PAGES.has(id) || !hidden.has(id));
    if (eff.all) return shown;
    // A role without a list shows every page its permissions open, so one such role opens them all.
    const lists = eff.roles.map((r) => r.role.pages ?? null);
    if (!lists.length || lists.includes(null)) return shown;
    const allowed = new Set(lists.flat());
    return shown.filter((id) => FIXED_PAGES.has(id) || allowed.has(id));
  }

  /** The account menu's person: name, job title (else their first role) and a photo from Microsoft Entra ID. */
  #account(identity, signIn) {
    const real = identity.kind === "view-as" && signIn && identity.presenter ? { ...identity.presenter, kind: "signed-in" } : identity;
    if (real.kind !== "signed-in") return { kind: "presenter" };
    const roles = this.effective(real.kind === identity.kind ? identity : { kind: "signed-in", id: real.id, user: directory.user(real.id) }).roles;
    const title = real.jobTitle ?? people.profileOf(real.id)?.jobTitle ?? roles[0]?.role.name ?? null;
    return { kind: "person", id: real.id, name: real.name, upn: real.upn ?? null, title, photo: real.id ? `/api/access/me/photo?v=${encodeURIComponent(String(real.id).slice(0, 60))}` : null };
  }

  /** One user or group: details, groups, assignments (direct and inherited) and effective permissions. */
  principal(type, id) {
    const presenter = this.presenter();
    if (type === "group") {
      const group = directory.group(id);
      if (!group) return null;
      return { type, group, members: group.memberIds.map((m) => directory.user(m)).filter(Boolean), assignments: this.#assignments.filter((a) => a.principalType === "group" && a.principalId === id).map((a) => this.#assignmentView(a)) };
    }
    const user = directory.user(id) ?? (id === presenter.id ? { id, displayName: presenter.name, userPrincipalName: presenter.upn, jobTitle: presenter.jobTitle, accountEnabled: true, userType: "Member" } : null);
    if (!user) return null;
    const identity = { kind: "user", id: user.id, name: user.displayName, upn: user.userPrincipalName, user: directory.user(id) };
    const eff = this.effective(identity);
    const groups = directory.groupsOf(id);
    const mine = this.#assignments.filter((a) => (a.principalType === "user" && a.principalId === id) || (a.principalType === "group" && groups.some((g) => g.id === a.principalId)));
    return { type, user, presenter: id === presenter.id, groups, assignments: mine.map((a) => this.#assignmentView(a)), effective: { permissions: [...eff.permissions], all: eff.all, approvalLimit: eff.approvalLimit, roles: eff.roles.map((r) => ({ id: r.role.id, name: r.role.name, colour: r.role.colour, via: r.via })) } };
  }

  /** Risky grants: what an access review would raise first. */
  #risks(agents) {
    const now = Date.now();
    const list = [];
    const active = this.#assignments.filter((a) => isActive(a, now));
    const admins = active.filter((a) => a.roleId === "global-admin");
    const own = admins.filter((a) => a.principalType !== "external");
    const nextAdmins = this.#assignments.filter((a) => a.roleId === "global-admin" && a.principalType !== "external" && statusOf(a, now) === "scheduled").sort((a, b) => startOf(a) - startOf(b));
    if (!own.length) list.push({ level: "high", title: "No Global Administrator is assigned", detail: [(config.access.admins ?? []).length ? `${config.access.admins.join(", ")} (the deployment's ACCESS_ADMINS) act as one until someone is: assign the role to a person or a group here.` : "Nobody can change roles or settings: set ACCESS_ADMINS in the deployment to the first administrators' account names.", nextAdmins.length ? `${nextAdmins[0].principalName} is scheduled from ${dateTime(startOf(nextAdmins[0]))}.` : ""].filter(Boolean).join(" ") });
    else if (own.every((a) => a.expiresAt)) {
      // Every Global Administrator is time-bound: once the last one ends nobody is, unless a scheduled one takes over then.
      const last = Math.max(...own.map(endOf));
      const covered = nextAdmins.some((a) => startOf(a) <= last && endOf(a) > last);
      if (!covered && last - now <= 7 * DAY) list.push({ level: "high", title: `No Global Administrator after ${dateTime(last)}`, detail: `${own.map((a) => a.principalName).slice(0, 3).join(", ")} ${own.length === 1 ? "is" : "are"} Global Administrator until then (time-bound): extend it, or assign the role to someone for longer.` });
    }
    const standingAdmins = admins.filter((a) => !a.expiresAt);
    if (standingAdmins.length > 2) list.push({ level: "high", title: `${standingAdmins.length} standing Global Administrator assignments`, detail: "Keep two or fewer standing Global Administrators; use time-bound assignments for the rest." });
    const standing = active.filter((a) => !a.expiresAt && ["global-admin", "general-manager"].includes(a.roleId) && a.principalId !== this.presenter().id);
    if (standing.length) list.push({ level: "medium", title: `${standing.length} standing privileged assignment${standing.length === 1 ? "" : "s"}`, detail: `${standing.map((a) => `${a.principalName} (${this.role(a.roleId)?.name})`).slice(0, 3).join(", ")}: consider time-bound access.` });
    for (const a of active.filter((x) => x.principalType === "user")) {
      const u = directory.user(a.principalId);
      if (u && (!u.accountEnabled || u.userType === "Guest")) list.push({ level: "medium", title: `${u.userType === "Guest" ? "Guest" : "Disabled"} account holds ${this.role(a.roleId)?.name}`, detail: `${u.displayName}: review or remove the assignment.` });
    }
    const missing = active.filter((a) => a.principalType !== "external" && !this.#assignmentView(a, now).inDirectory);
    if (missing.length) list.push({ level: "medium", title: `${missing.length} assignment${missing.length === 1 ? "" : "s"} to people no longer in the directory`, detail: missing.map((a) => a.principalName).slice(0, 3).join(", ") });
    const outside = active.filter((a) => a.principalType === "external");
    if (outside.length) list.push({ level: "low", title: `${outside.length} role assignment${outside.length === 1 ? "" : "s"} to people of other organisations`, detail: `${outside.map((a) => `${a.principalName} (${this.role(a.roleId)?.name ?? a.roleId})`).slice(0, 3).join(", ")}: they sign in through Microsoft 365 Copilot from an allowed tenant.` });
    for (const r of this.#roles.filter((x) => x.permissions.some((p) => PERMISSION[p]?.risk === "high"))) list.push({ level: "low", title: `Custom role “${r.name}” grants high-impact permissions`, detail: r.permissions.filter((p) => PERMISSION[p]?.risk === "high").map((p) => PERMISSION[p].label).join(", ") });
    for (const a of agents.filter((x) => x.elevated.length)) list.push({ level: "medium", title: `${a.name} has elevated permissions`, detail: a.elevated.join(" · ") });
    const order = { high: 0, medium: 1, low: 2 };
    return list.sort((a, b) => order[a.level] - order[b.level]).slice(0, 12);
  }

  view() {
    const now = Date.now();
    const fallback = this.externalDefaultRole();
    const assignments = this.#assignments.map((a) => this.#assignmentView(a, now)).sort((a, b) => b.assignedAt.localeCompare(a.assignedAt));
    const agents = agentAccess.view().agents.map((a) => ({
      name: a.name,
      elevated: Object.entries(a.ops)
        .filter(([op, v]) => {
          const d = a.defaults[op];
          const rank = { deny: 0, ask: 1, allow: 2 };
          return rank[v.mode] > rank[d.mode] || (v.mode === "allow" && d.mode === "allow" && (v.limit == null ? d.limit != null : d.limit != null && v.limit > d.limit));
        })
        .map(([op, v]) => `${OPERATION[op]?.label ?? op}: ${MODE_LABEL[v.mode]}${v.limit != null ? ` up to ${limitText(op, v.limit)}` : ""}`),
    }));
    return {
      areas: AREAS,
      permissions: PERMISSIONS.map((p) => ({ ...p, routes: ROUTES.filter(([, , need]) => need === p.key).map(([methods, , , label]) => ({ methods, label })) })),
      colours: COLOURS,
      roles: this.roles().map((r) => ({ ...r, assignments: this.#assignments.filter((a) => a.roleId === r.id && isActive(a, now)).length })),
      // The pages a custom role can list, with their tabs (Access management, Admin and About always follow their permissions).
      pageCatalogue: PAGES.filter((p) => !FIXED_PAGES.has(p.id)).map((p) => ({ ...p, tabs: (TABS[p.id] ?? []).map(([id, label]) => ({ id, label })) })),
      assignments,
      directory: { ...directory.status(), users: directory.users, groups: directory.groups },
      presenter: (({ user, ...p }) => p)(this.presenter()),
      audit: this.#audit.slice(0, 250),
      risks: this.#risks(agents),
      coverage: this.coverage,
      signIn: { required: config.access.requireSignIn, hosted: Boolean(config.publicHost) },
      // People of other organisations (Microsoft 365 Copilot in a partner's tenant): who may sign in, and their default role.
      external: { tenants: externalTenants(), defaultRole: fallback ? { id: fallback.id, name: fallback.name, colour: fallback.colour } : null, configuredDefault: config.copilot.externalDefaultRole },
    };
  }

  /** People the demo's presenter can view the app as (names, accounts and roles only). */
  people() {
    const now = Date.now();
    return directory.users.map((u) => ({ id: u.id, displayName: u.displayName, userPrincipalName: u.userPrincipalName, jobTitle: u.jobTitle, accountEnabled: u.accountEnabled, userType: u.userType, roles: this.effective({ kind: "user", id: u.id, user: u }).roles.map((r) => ({ id: r.role.id, name: r.role.name, colour: r.role.colour })), assigned: this.#assignments.some((a) => isActive(a, now) && a.principalId === u.id) }));
  }

  /** Startup: every changing route the app registers, checked against the permission table (unmapped ones are reported). */
  measure(app) {
    const sample = { sessionId: "WI-ABCDEF", predictionId: "FX-ABCDEF", listenerId: "HUB-ABCDEF", workflowId: "WF-ABCDEF", callId: "C-ABCDEF", scenarioId: "SC-ABCDEF", agentKey: "concierge", contactKey: "c_sample", guestId: "G1001", packId: "banking", scenarioKey: "sample", insightId: "sample", decisionId: "AD-ABCDEF", verdict: "approve", signalId: "sample", memoryId: "MEM-ABCDEF", conversationId: "sample", id: "sample", action: "approve", requestId: "AR-ABCDEF", roleId: "CR-ABCDEF", assignmentId: "RA-ABCDEF", threadId: "TH-ABCDEF", entityId: "WB-MS-01", guardrailId: "GR-ABCDEF", partnerId: "ext-sample", roomId: "DR-ABCDEF", goalId: "GO-ABCDEF", interventionId: "IV-ABCDEF", lessonId: "LS-ABCDEF", sourceId: "KS-ABCDEF", brandId: "ooredoo", kind: "dynamics", orderId: "SO-26-4100", ticketId: "TT-26-18200", complaintId: "CMP-26-0301", step: "resolve", invoiceId: "INV-2609-0001", disputeId: "BD-26-001", accessId: "AR-26-1001", workId: "PW-26-0301", caseId: "HL-ABCDEF", leadId: "LD-ABCDEF" };
    const routes = [];
    for (const layer of app.router?.stack ?? []) {
      const route = layer.route;
      if (!route || typeof route.path !== "string") continue;
      for (const method of Object.keys(route.methods).map((m) => m.toUpperCase()).filter((m) => CHANGING.has(m))) {
        const pathname = route.path.replace(/:(\w+)/g, (_, name) => sample[name] ?? "sample");
        const rule = ruleFor(method, pathname, { body: {} });
        routes.push({ method, path: route.path, permission: rule.permission, label: rule.label, unmapped: Boolean(rule.unmapped) });
      }
    }
    // Global Administrator only: by a rule of their own (industry, platform switches), or for want of one (a gap).
    const unmapped = routes.filter((r) => r.unmapped);
    const globalAdmin = routes.filter((r) => r.permission === "*" && !r.unmapped);
    const open = routes.filter((r) => r.permission === null);
    this.coverage = { routes: routes.length, mapped: routes.length - unmapped.length, unmapped: unmapped.map((r) => `${r.method} ${r.path}`), globalAdmin: globalAdmin.map((r) => `${r.method} ${r.path}`), open: open.map((r) => `${r.method} ${r.path} · ${r.label}`) };
    if (unmapped.length) console.warn(`[access] ${unmapped.length} changing route(s) without a permission (Global Administrator only): ${this.coverage.unmapped.join(", ")}`);
    return this.coverage;
  }
}

export const access = new Access();

/** Express middleware: every changing request needs its permission (see ROUTES); denials are 403 with a plain reason. */
export async function authorize(req, res, next) {
  if (!CHANGING.has(req.method)) return next();
  const rule = ruleFor(req.method, req.path, req);
  const identity = access.identity(req);
  req.identity = identity;
  // A signed-in person's groups (roles assigned to a group) are read from Microsoft Entra ID before deciding.
  if (rule.permission !== null) await people.ensure(identity).catch(() => {});
  const verdict = access.check(identity, rule.permission, { amount: rule.amount });
  if (verdict.ok) return next();
  const meta = PERMISSION[rule.permission];
  (res.locals ??= {}).auditDenied = { reason: verdict.reason, permission: rule.permission, permissionLabel: meta?.label ?? "Platform administration", action: rule.label };
  res.status(403).json({ error: verdict.message, denied: true, reason: verdict.reason, permission: rule.permission, permissionLabel: meta?.label ?? "Platform administration", area: meta?.area ?? "Administer", action: rule.label, limit: verdict.limit ?? null, amount: rule.amount ?? null, identity: { name: identity.name, kind: identity.kind } });
}

// ---- reading: nothing without a role, and what has its own permission needs it ----

// What anyone may read without a role: their own access and photo, the look of the console, and what services outside
// the console fetch with no sign-in (Teams cards' pictures, the booth visitor's form).
const OPEN_READS = [/^\/api\/access\/me(\/photo)?$/, /^\/api\/branding$/, /^\/api\/public\//, /^\/api\/teams\/assets\//];

// Reads that need a permission of their own; any other API read needs a role (any role). The NOC routes declare theirs
// (server/noc: the leaders' dashboards need theirs while restricted, Admin › Dashboards).
export const READ_ROUTES = [
  [/^\/api\/integrations\/settings$/, "integrations.manage", "Integrations: the Dynamics 365 and Microsoft Fabric connections"],
  [/^\/api\/noc\/.+$/, (m) => nocRule("GET", m[0]), "NOC"],
];

/** The permission reading `pathname` needs: its own (READ_ROUTES), else "role" (any role); null when it needs none. */
export function readRuleFor(pathname) {
  if (OPEN_READS.some((p) => p.test(pathname))) return { permission: null, label: "Open" };
  for (const [pattern, need, label] of READ_ROUTES) {
    const match = pattern.exec(pathname);
    if (!match) continue;
    const resolved = typeof need === "function" ? need(match) : { permission: need };
    return { permission: resolved.permission, label: resolved.label ?? label };
  }
  return { permission: "role", label: "The console" };
}

/**
 * Feature routes (server/routes/*.js) add their permissions: `changing` rows as in ROUTES ([methods, pattern, permission,
 * label]) and `reads` as in READ_ROUTES ([pattern, permission, label]). They are checked before the ones above.
 */
export function addRules({ changing = [], reads = [] } = {}) {
  ROUTES.unshift(...changing);
  READ_ROUTES.unshift(...reads);
}

/** Whether an identity may use the console at all: a role, any role (sign-in off: the presenter has them all). */
export function checkRole(identity) {
  if (identity.kind === "anonymous") return { ok: false, reason: "signin", message: "Sign in first: this app requires Microsoft Entra ID sign-in." };
  const eff = access.effective(identity);
  if (eff.all || eff.permissions.size) return { ok: true };
  return { ok: false, reason: "norole", message: `${who(identity)} has no role in this app yet: an administrator assigns one (to them or to one of their groups) in Access management.` };
}

/**
 * Express middleware for reads (GET, HEAD) of the API: without a role nothing is served but the person's own access, and
 * reads with a permission of their own (a restricted dashboard's data) need it. Denials are 403 like a change's.
 */
export async function authorizeRead(req, res, next) {
  // Any case counts as the API: the app routes only the exact path (server/routing.js), and this never relies on it.
  if ((req.method !== "GET" && req.method !== "HEAD") || !/^\/api\//i.test(req.path)) return next();
  const rule = readRuleFor(req.path);
  if (rule.permission === null) return next();
  const identity = access.identity(req);
  req.identity = identity;
  await people.ensure(identity).catch(() => {});
  const verdict = rule.permission === "role" ? checkRole(identity) : access.check(identity, rule.permission);
  if (verdict.ok) return next();
  const meta = PERMISSION[rule.permission];
  (res.locals ??= {}).auditDenied = { reason: verdict.reason, permission: rule.permission, permissionLabel: meta?.label ?? (rule.permission === "role" ? "A role in this app" : "Platform administration"), action: rule.label };
  res.status(403).json({ error: verdict.message, denied: true, reason: verdict.reason, permission: rule.permission, permissionLabel: meta?.label ?? (rule.permission === "role" ? "A role in this app" : "Platform administration"), area: meta?.area ?? "View", action: rule.label, identity: { name: identity.name, kind: identity.kind } });
}
