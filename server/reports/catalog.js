import { access, PERMISSION } from "../access.js";

/**
 * The Reports area's library: the reports by category, what each covers and the permissions it needs. A person sees
 * every report; one they lack a permission for is locked, with the permission it needs.
 */

export const CATEGORIES = [
  { id: "security", label: "Security & access" },
  { id: "ai", label: "AI workforce" },
  { id: "operations", label: "Operations" },
  { id: "compliance", label: "Compliance" },
];

const R = (id, category, title, icon, description, sources, permissions = ["view.audit"]) => ({ id, title, category, description, icon, permissions, sources });

export const REPORTS = [
  R("security", "security", "Security overview", "ShieldCheck", "Sign-ins and failed sign-ins, refused requests and where they came from, high and critical events, other organisations and access risks.", ["Audit log: sign-ins, security, high and critical events", "Access management: the access review"]),
  R("access", "security", "Access & privileges", "KeyRound", "Who holds which role and how: Global Administrators, time-bound and group assignments, other organisations and AI agents with elevated permissions.", ["Access management: roles, assignments and the access review", "AI agent permissions", "Audit log: access & roles"]),
  R("admin-changes", "security", "Administration changes", "Settings2", "Every change made in Admin, the Designer and the Agent Studio, by person and by area, with the changes made out of hours.", ["Audit log: administration"]),
  R("people", "security", "People activity", "Users", "Who did what: each person's actions, changes, refusals and failures, when they were last seen, and the top actions.", ["Audit log: people and other organisations' people"]),
  R("agents", "ai", "AI agents activity", "Bot", "What the AI agents did: actions and failures by agent, the approvals they asked for, the top actions and the latest failures.", ["Audit log: AI agents and their requests for approval"]),
  R("ai-usage", "ai", "AI usage", "Cpu", "AI calls, tokens and voice minutes by part of the app, model, agent, person and channel, with errors and throttling.", ["The AI meter (Admin › AI control center)"]),
  R("ai-cost", "ai", "AI cost & budget", "Coins", "What AI cost per day and by part of the app, model and agent, against the month's budget and forecast.", ["The AI meter (Admin › AI control center)", "AI budget and prices"], ["view.audit", "view.finance"]),
  R("approvals", "ai", "Approvals & human in the loop", "UserCheck", "Requests for approval and their decisions, escalations and expiries, by approver and by channel.", ["Audit log: approvals & human in the loop"]),
  R("communications", "operations", "Communications", "MessagesSquare", "Emails, SMS, WhatsApp, Microsoft Teams messages and calls by channel, with their failures. Never the messages themselves.", ["Audit log: communications"]),
  R("integrations", "operations", "Integrations", "Cable", "Activity and failures by connected system, and the current state of their checks.", ["Audit log: integrations", "Monitoring & alerts: the latest checks"]),
  R("system-health", "operations", "System health", "Activity", "Open incidents, incidents in the period and how long they lasted, checks not working now and failures over time.", ["Monitoring & alerts: checks and incidents", "Audit log: system"]),
  R("noc", "operations", "NOC alerts", "Siren", "The NOC's alerts raised and resolved, time to acknowledge and resolve, SLA, escalations and false positives.", ["NOC alert centre"], ["view.audit", "view.operations"]),
  R("data-access", "compliance", "Data access & exports", "FileDown", "Exports, downloads, reports run and sent, and call recordings opened, by person.", ["Audit log: data access & exports"]),
  R("compliance", "compliance", "Compliance summary", "ClipboardCheck", "The audit log's store, retention and integrity, what is logged, route coverage, sign-in, Global Administrators and reports run.", ["Audit log: its status and settings", "Access management: coverage and assignments"]),
];
const BY_ID = new Map(REPORTS.map((r) => [r.id, r]));

export const reportOf = (id) => BY_ID.get(String(id ?? "")) ?? null;

export const permissionLabel = (permission) => (permission === "*" ? "Global Administrator" : (PERMISSION[permission]?.label ?? permission));

/** The first of a report's permissions an identity lacks, or null when it may run the report. */
export function missingPermission(report, identity) {
  for (const permission of report.permissions) if (!identity || !access.check(identity, permission).ok) return permission;
  return null;
}

/** Whether an identity is a Global Administrator (emailing and scheduling reports are theirs alone). */
export const mayManage = (identity) => Boolean(identity) && access.check(identity, "*").ok;
