// Admin › Monitoring & alerts: who is told when a service of the platform is interrupted, how the checks decide, and
// which Azure resources are watched. server/system-health.js runs the checks and sends the alerts; server/cloud-health.js
// reads the Azure resources. Global Administrators only (read "admin": the settings name people and numbers).
import { settings } from "./settings.js";

export const AREA = "Monitoring & alerts";

export const CHECK_GROUPS = [
  { id: "communications", label: "Communications" },
  { id: "ai", label: "AI" },
  { id: "data", label: "Data" },
  { id: "business", label: "Business apps" },
  { id: "teams", label: "Microsoft Teams" },
  { id: "jobs", label: "Background jobs" },
  { id: "platform", label: "Platform" },
];

/** Every service the platform watches, by group (the checks themselves are in server/system-health.js). */
export const CHECK_LIST = [
  { id: "calls", group: "communications", label: "Phone calls" },
  { id: "sms", group: "communications", label: "SMS" },
  { id: "whatsapp", group: "communications", label: "WhatsApp" },
  { id: "email", group: "communications", label: "Email" },
  { id: "voicelive", group: "ai", label: "Voice Live" },
  { id: "chat", group: "ai", label: "Chat model" },
  { id: "embeddings", group: "ai", label: "Embeddings" },
  { id: "search", group: "ai", label: "Azure AI Search" },
  { id: "docintel", group: "ai", label: "Document Intelligence" },
  { id: "ai-spend", group: "ai", label: "AI spend and budget" },
  { id: "ai-limits", group: "ai", label: "AI limits and pauses" },
  { id: "sql", group: "data", label: "Azure SQL Database" },
  { id: "storage", group: "data", label: "The app's data folder" },
  { id: "fabric", group: "data", label: "Microsoft Fabric" },
  { id: "dynamics", group: "business", label: "Dynamics 365" },
  { id: "graph", group: "business", label: "Microsoft Graph" },
  { id: "teams", group: "teams", label: "Microsoft Teams" },
  { id: "autopilot", group: "jobs", label: "Autopilot" },
  { id: "inbox", group: "jobs", label: "Mailbox reader" },
  { id: "designer-watch", group: "jobs", label: "Record triggers" },
  { id: "handover", group: "jobs", label: "NOC shift handover" },
  { id: "directory-sync", group: "jobs", label: "Directory sync" },
  { id: "fabric-stream", group: "jobs", label: "Fabric streaming" },
  { id: "cpu", group: "platform", label: "Container CPU" },
  { id: "memory", group: "platform", label: "Container memory" },
  { id: "event-loop", group: "platform", label: "Event loop" },
  { id: "restarts", group: "platform", label: "Restarts" },
  { id: "azure", group: "platform", label: "Azure resources" },
];

export const CHANNELS = [
  { value: "email", label: "Email" },
  { value: "teams", label: "Microsoft Teams" },
  { value: "sms", label: "SMS" },
  { value: "whatsapp", label: "WhatsApp" },
];

export const SEVERITIES = [
  { value: "critical", label: "Interruptions only" },
  { value: "warning", label: "Degraded service and interruptions" },
];

const GUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const EMAIL = "[^\\s@<>()\",;:]+@[A-Za-z0-9-]+(\\.[A-Za-z0-9-]+)+";
/**
 * Who a rule alerts: "admins" (the Global Administrators of Access management at the time of the alert), a person or a
 * group of Microsoft Entra ID ("user:<object ID>", "group:<object ID>"), one of the organisation's own contacts
 * ("contact:<key>"), an email address or distribution list ("email:<address>") or a mobile number ("phone:+<digits>").
 */
export const RECIPIENT = new RegExp(`^(admins|user:${GUID}|group:${GUID}|contact:[a-z][a-z0-9_]{0,59}|email:${EMAIL}|phone:\\+[1-9]\\d{6,14})$`, "i");
export const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const RESOURCE_GROUP_ID = /^\/subscriptions\/[0-9a-f-]{36}\/resourceGroups\/[-\w.()]{1,90}$/i;
const RESOURCE_ID = /^\/subscriptions\/[0-9a-f-]{36}\/resourceGroups\/[-\w.()]{1,90}\/providers\/[A-Za-z][A-Za-z0-9.]*\/[^\s?#]+$/i;

const SERVICES = [
  { value: "all", label: "Every service" },
  ...CHECK_GROUPS.map((g) => ({ value: `group:${g.id}`, label: `${g.label} (all)` })),
  ...CHECK_LIST.map((c) => ({ value: c.id, label: `${CHECK_GROUPS.find((g) => g.id === c.group).label} › ${c.label}` })),
];

export const DEFAULT_RULE = Object.freeze({ name: "Critical interruptions", enabled: true, services: ["all"], severity: "critical", recipients: ["admins"], channels: ["email"], repeatMinutes: 60, recovery: true, quietFrom: "", quietTo: "", dailySummary: false });

/** What stops a rule from reaching anyone (the console's editor says the same before saving). */
export function ruleProblems(r) {
  if (!r.enabled) return [];
  const out = [];
  const name = r.name || "A rule";
  if (!r.services.length) out.push(`${name}: choose the services it watches`);
  if (!r.recipients.length) out.push(`${name}: choose who is alerted`);
  if (!r.channels.length) out.push(`${name}: choose at least one channel`);
  if (Boolean(r.quietFrom) !== Boolean(r.quietTo)) out.push(`${name}: quiet hours need a start and an end`);
  else if (r.quietFrom && r.quietFrom === r.quietTo) out.push(`${name}: quiet hours start and end at the same time`);
  const kinds = new Set(r.recipients.map((ref) => String(ref).split(":")[0].toLowerCase()));
  const texts = r.channels.some((c) => c === "sms" || c === "whatsapp");
  if (r.recipients.length && [...kinds].every((k) => k === "phone") && !texts) out.push(`${name}: mobile numbers are reached by SMS or WhatsApp: choose one of them`);
  if (r.recipients.length && [...kinds].every((k) => k === "email") && !r.channels.includes("email")) out.push(`${name}: email addresses are reached by email: choose it`);
  return out;
}

export const monitoringRules = settings.define({
  id: "monitoring.rules",
  title: "Alert rules",
  area: AREA,
  description: "Who is told when a service of the platform is interrupted or degraded, on which channels, how often while it lasts and when to keep quiet. Global Administrators are whoever Access management names at the time of the alert; an interruption alerts even in quiet hours.",
  read: "admin",
  fields: [
    {
      key: "rules",
      label: "Rules",
      type: "list",
      unique: "name",
      max: 20,
      addLabel: "Add a rule",
      help: "Each rule matches services (or whole groups) from a severity up and tells its people on its channels.",
      fields: [
        { key: "name", label: "Name", type: "text", max: 60, required: true, default: "New rule" },
        { key: "enabled", label: "On", type: "toggle", default: true },
        { key: "services", label: "Services", type: "tags", options: SERVICES, max: 40, default: ["all"] },
        { key: "severity", label: "From", type: "select", options: SEVERITIES, default: "critical" },
        { key: "recipients", label: "Who", type: "tags", pattern: RECIPIENT, patternHelp: "a person or group of Microsoft Entra ID, an email address, a mobile number or the Global Administrators", itemMax: 270, max: 30, default: ["admins"] },
        { key: "channels", label: "Channels", type: "tags", options: CHANNELS, default: ["email"] },
        { key: "repeatMinutes", label: "Repeat every", type: "number", integer: true, min: 0, max: 1440, unit: "minutes", default: 60, help: "While it is not acknowledged; 0 tells once." },
        { key: "recovery", label: "Tell on recovery", type: "toggle", default: true },
        { key: "quietFrom", label: "Quiet from", type: "text", max: 5, pattern: HHMM, patternHelp: "a time such as 22:00", default: "" },
        { key: "quietTo", label: "Quiet until", type: "text", max: 5, pattern: HHMM, patternHelp: "a time such as 07:00", default: "" },
        { key: "dailySummary", label: "Daily summary", type: "toggle", default: false },
      ],
      default: [{ ...DEFAULT_RULE }],
    },
  ],
  validate: ({ rules }) => rules.flatMap(ruleProblems),
});

export const monitoringChecks = settings.define({
  id: "monitoring.checks",
  title: "How the checks decide",
  area: AREA,
  description: "How often the services are checked, how many failed checks in a row open an incident and how many good ones close it (so a passing hiccup alerts nobody), and the container's limits.",
  read: "admin",
  fields: [
    { key: "failuresToOpen", label: "Failed checks before an incident opens", type: "number", integer: true, min: 1, max: 20, default: 3, help: "In a row: one failed check alone never alerts anyone." },
    { key: "successesToClose", label: "Good checks before it recovers", type: "number", integer: true, min: 1, max: 20, default: 2 },
    { key: "intervalSeconds", label: "Check every", type: "number", integer: true, min: 30, max: 600, unit: "seconds", default: 60 },
    { key: "probeMinutes", label: "Ask an idle service at most every", type: "number", integer: true, min: 2, max: 60, unit: "minutes", default: 5, help: "A service the agents used in the last minutes is judged by those calls; an idle one is asked with a read-only request." },
    { key: "errorRatePct", label: "Failed calls that make a service degraded", type: "number", integer: true, min: 1, max: 100, unit: "%", default: 25, help: "Of its calls in the last five minutes, with three failures at least." },
    { key: "cpuPct", label: "Container CPU above", type: "number", integer: true, min: 50, max: 100, unit: "%", default: 90 },
    { key: "memoryPct", label: "Container memory above", type: "number", integer: true, min: 50, max: 100, unit: "%", default: 90 },
    { key: "loopMs", label: "Event loop delay (p99) above", type: "number", integer: true, min: 100, max: 10000, unit: "ms", default: 500 },
    { key: "summaryTime", label: "Daily summary at", type: "text", max: 5, pattern: HHMM, patternHelp: "a time such as 08:00", required: true, default: "08:00", help: "In the organisation's time zone, for the rules that send one." },
    { key: "muted", label: "Not watched", type: "tags", options: CHECK_LIST.map((c) => ({ value: c.id, label: c.label })), default: [], help: "Shown as muted: they open no incident and alert nobody." },
  ],
});

export const monitoringAzure = settings.define({
  id: "monitoring.azure",
  title: "Azure resources watched",
  area: AREA,
  description: "The Azure resources whose state, Azure Resource Health, metrics and alerts the platform reads with its own identity (read-only: Monitoring Reader on their resource groups). It finds the deployment's own resource groups by itself; add others here.",
  read: "admin",
  fields: [
    // A deployment that set ESTATE_MONITOR=off starts with it off.
    { key: "watch", label: "Watch the app's Azure resources", type: "toggle", default: process.env.ESTATE_MONITOR?.trim().toLowerCase() !== "off" },
    { key: "discover", label: "Find the app's own resource groups", type: "toggle", default: true, help: "From the container app, its managed identity and the endpoints the app is set up with (Azure Resource Graph)." },
    { key: "resourceGroups", label: "More resource groups", type: "tags", pattern: RESOURCE_GROUP_ID, patternHelp: "a resource group's ID: /subscriptions/<ID>/resourceGroups/<name>", itemMax: 200, max: 10, default: [], help: "Everything in them is watched." },
    { key: "resources", label: "More resources", type: "tags", pattern: RESOURCE_ID, patternHelp: "a resource ID: /subscriptions/<ID>/resourceGroups/<name>/providers/…", itemMax: 400, max: 40, default: [] },
  ],
});
