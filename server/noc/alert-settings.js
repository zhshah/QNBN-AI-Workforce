// The NOC alert centre's settings (Admin › NOC & alerts): the acknowledge and resolve targets by severity (used when an
// escalation policy has none of its own), whether the NOC agent triages new alerts and how, how long resolved alerts are
// kept, and which of the platform's own sources become alerts (the network twin, the runbook alarms, platform health).
import { settings } from "../settings.js";

export const SEVERITIES = ["critical", "major", "minor", "warning", "info"];
export const SEVERITY_LABEL = { critical: "Critical", major: "Major", minor: "Minor", warning: "Warning", info: "Info" };
export const SEVERITY_RANK = { critical: 5, major: 4, minor: 3, warning: 2, info: 1 };
// The targets the code starts with: [acknowledge, resolve] in minutes.
export const DEFAULT_SLA = { critical: [15, 240], major: [30, 480], minor: [120, 1440], warning: [240, 2880], info: [1440, 10080] };
// Nobody is paged until a Global Administrator turns notifying on, once the rota names the organisation's real people (the
// default crews are examples); NOC_ALERT_NOTIFY=on|off sets the start.
const NOTIFY_DEFAULT = { on: true, off: false }[process.env.NOC_ALERT_NOTIFY?.trim().toLowerCase()] ?? false;

export const alertSettings = settings.define({
  id: "noc.alerts",
  title: "NOC alerts",
  area: "NOC & alerts",
  editions: ["telecom"],
  read: "admin",
  description:
    "How the NOC's Alert centre handles alerts: the targets to acknowledge and resolve them by severity (an escalation policy can set its own), the NOC agent's triage of each new alert, how long resolved alerts are kept, and which of the platform's own sources open alerts. Escalation policies, shifts and monitoring integrations are set in the NOC itself.",
  fields: [
    {
      key: "sla",
      label: "Targets by severity",
      help: "Used when an escalation policy has no targets of its own. One row per severity.",
      type: "list",
      unique: "severity",
      min: 1,
      max: 5,
      fields: [
        { key: "severity", label: "Severity", type: "select", options: SEVERITIES.map((value) => ({ value, label: SEVERITY_LABEL[value] })), default: "critical" },
        { key: "ackMinutes", label: "Acknowledge within", type: "number", integer: true, min: 1, max: 10080, unit: "minutes", default: 15 },
        { key: "resolveMinutes", label: "Resolve within", type: "number", integer: true, min: 1, max: 43200, unit: "minutes", default: 240 },
      ],
      default: SEVERITIES.map((severity) => ({ severity, ackMinutes: DEFAULT_SLA[severity][0], resolveMinutes: DEFAULT_SLA[severity][1] })),
    },
    { key: "notify", label: "Notify people as the escalation policies say", type: "toggle", default: NOTIFY_DEFAULT, help: "Email, SMS, WhatsApp, Teams and phone calls to the people the policies name. Turn it on once NOC › Shifts & on-call names the organisation's real people. Off: each notification is recorded on the alert, not sent (the AI agents still triage)." },
    { key: "autoTriage", label: "The NOC agent triages each new alert", type: "toggle", default: true, help: "For the built-in escalation policies and new ones: the agent works out the impact from the network twin, the related alerts and the runbook, and recommends the next step." },
    {
      key: "triageMissions",
      label: "Run the triage as a mission of the AI workforce",
      type: "select",
      options: [
        { value: "none", label: "Never (the triage is written on the alert only)" },
        { value: "critical", label: "Critical alerts" },
        { value: "major", label: "Critical and major alerts" },
        { value: "all", label: "Every alert" },
      ],
      default: "major",
      help: "A mission shows the agent's work in the AI workforce, with the time it saved. A triage asked for by a person always runs as a mission.",
    },
    { key: "missionsPerHour", label: "Triage missions an hour, at most", type: "number", integer: true, min: 1, max: 200, default: 20, help: "During an alert storm the rest are triaged on the alert only." },
    { key: "aiTriage", label: "Write the triage with the AI model", type: "toggle", default: true, help: "For critical and major alerts, when an AI model is set up (Admin › AI control center). Otherwise, and for the rest, the triage is written from the rules." },
    { key: "reopenMinutes", label: "Reopen an alert that fires again within", type: "number", integer: true, min: 0, max: 1440, unit: "minutes", default: 10, help: "0: an alert that fires again after it was resolved is always a new alert." },
    { key: "closeHours", label: "Close resolved alerts after", type: "number", integer: true, min: 1, max: 720, unit: "hours", default: 24 },
    { key: "retentionDays", label: "Keep resolved alerts for", type: "number", integer: true, min: 7, max: 365, unit: "days", default: 90, help: "Open alerts are always kept; at most 5,000 alerts in all." },
    { key: "bridgeTwin", label: "Network twin incidents open alerts", type: "toggle", default: true, help: "A fibre cut, degrading fibre, digging near a cable, water in a closure or a site on batteries; resolved when the twin is back to normal." },
    { key: "bridgeAlarms", label: "Runbook alarms open alerts", type: "toggle", default: true, help: "Alarms from TMF642, connected systems' signals, SMS, WhatsApp, email and the console." },
    { key: "bridgePlatform", label: "Platform health incidents open alerts", type: "toggle", default: false, help: "The platform's own services (Admin › Monitoring & alerts): an interruption opens an alert, the recovery resolves it." },
  ],
});

/** The targets of a severity from the settings (the code's defaults for a severity without a row): { ackMinutes, resolveMinutes }. */
export function slaMinutes(severity) {
  const fallback = DEFAULT_SLA[severity] ?? DEFAULT_SLA.warning;
  let rows = [];
  try {
    rows = alertSettings.value("sla") ?? [];
  } catch {
    rows = [];
  }
  const row = rows.find((r) => r.severity === severity);
  return { ackMinutes: row?.ackMinutes ?? fallback[0], resolveMinutes: row?.resolveMinutes ?? fallback[1] };
}

/** One setting's value, or `fallback` while the settings cannot be read. */
export function alertSetting(key, fallback = null) {
  try {
    return alertSettings.value(key) ?? fallback;
  } catch {
    return fallback;
  }
}
