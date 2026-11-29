// The Alert centre for Ask and the AI Orchestrator (query_network views): the active alerts with who has them and the
// escalation (noc_alerts), one alert in full with its timeline and the NOC agent's triage (noc_alert), the alert report
// over the last days (noc_report) and who is on shift and on call (noc_oncall).
import { barsOf, kpiTiles } from "../visuals.js";
import { alertCentre } from "./alert-centre.js";
import { alertReport } from "./alert-reports.js";
import { SEVERITY_LABEL } from "./alert-settings.js";
import { shifts, timeZone } from "./shifts.js";

const plural = (n, word, many = `${word}s`) => `${Number(n).toLocaleString("en-US")} ${n === 1 ? word : many}`;
const text = (ctx, value, max = 200) => (typeof ctx?.data === "function" ? ctx.data(value, max) : String(value ?? "").slice(0, max));
const lower = (v) => String(v ?? "").trim().toLowerCase();
const clock = (iso) => (iso ? new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: timeZone() }) : null);
function table(title, rows) {
  if (!rows.length) return null;
  const columns = Object.keys(rows[0]).map((name) => ({ name, type: rows.every((r) => typeof r[name] === "number") ? "int" : "string" }));
  return { type: "table", title, columns, rows };
}
const cite = (ctx, title, detail) => (typeof ctx?.cite === "function" ? ctx.cite({ label: "NOC · Alert centre", title, detail }) : null);

function brief(ctx, a) {
  return {
    id: a.id,
    title: text(ctx, a.title, 160),
    severity: a.severity,
    status: a.status,
    source: a.source?.name ?? null,
    resource: a.resource?.name ?? null,
    site: a.resource?.site ?? null,
    cable: a.resource?.segment ?? null,
    service: a.service ?? null,
    fired: a.count,
    raised: clock(a.createdAt),
    lastSeen: clock(a.lastSeenAt),
    assignee: a.assignee ? `${a.assignee.name}${a.assignee.kind === "agent" ? " (AI agent)" : ""}` : null,
    acknowledgedBy: a.acknowledgedBy?.name ?? null,
    escalation: a.escalation ? `level ${a.escalation.level} of ${a.escalation.levels ?? "?"}${a.escalation.levelName ? ` (${a.escalation.levelName})` : ""}${a.escalation.nextAt ? `, next at ${clock(a.escalation.nextAt)}` : ""}` : null,
    ackDue: clock(a.sla?.ackDueAt),
    slaBreached: Boolean(a.sla?.ackBreached || a.sla?.resolveBreached),
    triage: a.agent?.triage === "done" ? text(ctx, a.agent.recommendation ?? a.agent.summary, 300) : (a.agent?.triage ?? null),
    resolution: a.resolution ? `${a.resolution.code}${a.resolution.note ? `: ${text(ctx, a.resolution.note, 120)}` : ""}` : null,
    incident: a.links?.incidentId ?? null,
    mission: a.links?.missionId ?? a.agent?.missionId ?? null,
  };
}

async function alertsView(args, ctx) {
  await alertCentre.load();
  const status = lower(args.status);
  const days = Math.min(90, Math.max(1, Number(args.days) || 1));
  const query = { status: !status || status === "active" || status === "open" ? "active" : status === "all" ? "" : status, q: args.search ?? args.cable ?? args.client ?? "", severity: args.severity ?? "", limit: 40 };
  if (query.status !== "active") query.from = new Date(Date.now() - days * 86_400_000).toISOString();
  const r = alertCentre.list(query);
  const c = r.counts;
  const onCall = shifts.onCallSummary();
  const ref = cite(ctx, `${plural(c.active, "active alert")}: ${c.critical} critical, ${c.escalated} escalated, ${c.breached} past their target`, `${c.open} waiting to be acknowledged · ${c.resolved24h} resolved in 24 h · on shift: ${onCall.crew}, duty NOC manager ${onCall.dutyManager ?? "–"}`);
  const alerts = r.alerts.map((a) => brief(ctx, a));
  const bySeverity = ["critical", "major", "minor", "warning", "info"].map((s) => [SEVERITY_LABEL[s], r.alerts.filter((a) => a.severity === s).length]);
  return {
    output: { ref, counts: c, matched: r.total, alerts, onCall: { crew: onCall.crew, dutyManager: onCall.dutyManager, engineers: onCall.engineers, until: clock(onCall.endsAt) }, rule: "Each alert is deduplicated by its fingerprint (a repeat counts, it never doubles); its escalation policy tells the on-call engineer first, then the duty NOC manager, until someone acknowledges it." },
    rows: r.total,
    visuals: [
      kpiTiles("Alert centre", [
        { label: "Active alerts", value: c.active, tone: c.critical ? "bad" : c.active ? "warn" : "ok", hint: `${c.critical} critical` },
        { label: "Waiting for a person", value: c.open, tone: c.open ? "warn" : "ok" },
        { label: "Escalated", value: c.escalated, tone: c.escalated ? "bad" : "ok" },
        { label: "Past their target", value: c.breached, tone: c.breached ? "bad" : "ok" },
        { label: "Resolved in 24 h", value: c.resolved24h, tone: "info" },
      ]),
      barsOf("Alerts by severity", bySeverity, { label: "Severity", value: "Alerts", sort: false }),
      table("Alerts", alerts.slice(0, 15).map((a) => ({ Alert: a.id, Severity: a.severity, Status: a.status, Title: a.title, Resource: a.resource ?? "", Who: a.assignee ?? "" }))),
    ].filter(Boolean),
    args: [query.status || "all", query.q || null, query.severity || null].filter(Boolean).join(" · "),
  };
}

async function alertView(args, ctx) {
  await alertCentre.load();
  const id = String(args.id ?? "").trim().toUpperCase();
  let a = id ? alertCentre.raw(id) : null;
  if (!a && (args.search || id)) {
    const hit = alertCentre.list({ q: args.search ?? id, limit: 1 }).alerts[0];
    a = hit ? alertCentre.raw(hit.id) : null;
  }
  if (!a) return { error: `There is no alert ${id || String(args.search ?? "").slice(0, 40)}: the active ones are ${alertCentre.list({ status: "active", limit: 5 }).alerts.map((x) => x.id).join(", ") || "none"}.` };
  const d = await alertCentre.detail(a.id);
  const v = d.alert;
  const ref = cite(ctx, `${v.id} · ${SEVERITY_LABEL[v.severity]} · ${text(ctx, v.title, 100)}`, `${v.status}${v.assignee ? ` · ${v.assignee.name}` : ""} · raised by ${v.source.name} ${clock(v.createdAt)}${v.count > 1 ? ` · fired ${v.count} times` : ""}`);
  return {
    output: {
      ref,
      ...brief(ctx, v),
      description: text(ctx, v.description, 800),
      policy: v.escalation?.policyName ?? null,
      triage: v.agent ? { state: v.agent.triage, by: v.agent.by, summary: text(ctx, v.agent.summary, 900), recommendation: text(ctx, v.agent.recommendation, 300), likelyCause: text(ctx, v.agent.likelyCause, 300), impact: v.agent.impact ?? null, runbook: v.agent.runbook ?? null, mission: v.agent.missionId ?? null } : null,
      timeline: v.timeline.slice(-25).map((t) => `${clock(t.at)} · ${t.kind}${t.by ? ` · ${t.by}` : ""}: ${text(ctx, t.text, 200)}`),
      related: d.related.map((x) => ({ id: x.id, severity: x.severity, status: x.status, title: text(ctx, x.title, 120) })),
      incident: d.incident,
    },
    rows: 1 + d.related.length,
    visuals: [
      kpiTiles(`${v.id} · ${SEVERITY_LABEL[v.severity]}`, [
        { label: "Status", value: v.status, tone: ["resolved", "closed"].includes(v.status) ? "ok" : v.status === "escalated" ? "bad" : "warn" },
        { label: "Fired", value: v.count, tone: "info" },
        { label: "Escalation level", value: v.escalation?.level ?? 0, tone: (v.escalation?.level ?? 0) >= 2 ? "bad" : "info" },
        v.agent?.impact ? { label: "Circuits on it", value: v.agent.impact.circuits, tone: v.agent.impact.critical ? "bad" : "info", hint: `${v.agent.impact.clients} clients` } : null,
      ]),
    ].filter(Boolean),
    args: v.id,
  };
}

async function reportView(args, ctx) {
  await alertCentre.load();
  const days = Number(args.days) || 7;
  const range = days <= 1 ? "24h" : days <= 7 ? "7d" : days <= 30 ? "30d" : "90d";
  const r = alertReport({ range });
  const k = r.kpis;
  const ref = cite(ctx, `NOC alert report · ${r.label}: ${k.raised} raised, ${k.resolved} resolved`, `MTTA ${k.mttaMin ?? "–"} min · MTTR ${k.mttrMin ?? "–"} min · acknowledged on time ${k.ackSlaPct ?? "–"}% · ${k.agentTriaged} triaged by the NOC agent`);
  return {
    output: { ref, range: r.range, from: r.from, to: r.to, kpis: k, bySeverity: r.bySeverity, bySource: r.bySource.slice(0, 10), noisiest: r.noisy, byShift: r.byShift, byAssignee: r.byAssignee.slice(0, 10) },
    rows: k.raised,
    visuals: [
      kpiTiles(`NOC alerts · ${r.label}`, [
        { label: "Raised", value: k.raised, tone: "info" },
        { label: "Resolved", value: k.resolved, tone: "ok" },
        { label: "MTTA (min)", value: k.mttaMin, tone: "info" },
        { label: "MTTR (min)", value: k.mttrMin, tone: "info" },
        { label: "Acknowledged on time", value: k.ackSlaPct, format: "pct", tone: k.ackSlaPct != null && k.ackSlaPct < 90 ? "warn" : "ok" },
        { label: "Triaged by AI", value: k.agentTriaged, tone: "ai" },
      ]),
      barsOf("The noisiest resources", r.noisy.map((n) => [n.resource, n.raised]), { label: "Resource", value: "Alerts" }),
      barsOf("Alerts by source", r.bySource.map((s) => [s.name, s.raised]), { label: "Source", value: "Alerts" }),
    ].filter(Boolean),
    args: r.range,
  };
}

async function onCallView(args, ctx) {
  const v = shifts.view();
  const show = (s) => ({ shift: s.label, window: s.window, crew: s.crew.name, dutyManager: s.dutyManager?.name ?? null, onCall: s.onCall.map((p) => `${p.name} (${p.role})`), overridden: s.overridden });
  const ref = cite(ctx, `On shift: ${v.now.crew.name} (${v.now.label}), duty NOC manager ${v.now.dutyManager?.name ?? "–"}`, `Next: ${v.next.crew.name} from ${clock(v.next.startsAt)} · ${v.pattern.rotation.length} crews, day from ${v.pattern.dayStart}, night from ${v.pattern.nightStart} (${v.timeZone})`);
  return {
    output: { ref, now: show(v.now), next: show(v.next), schedule: v.schedule.slice(0, 7).map((d) => `${d.label}: day ${d.dayName}, night ${d.nightName}${d.overridden ? " (swapped)" : ""}`), crews: v.crews.map((c) => ({ crew: c.name, people: c.members.map((m) => `${m.name} (${m.role}${m.onCall ? ", on call" : ""})`) })) },
    rows: v.crews.length,
    visuals: [table("The next 7 days", v.schedule.slice(0, 7).map((d) => ({ Day: d.label, DayShift: d.dayName, NightShift: d.nightName })))].filter(Boolean),
    args: "now",
  };
}

export const views = {
  noc_alerts: {
    describe: "noc_alerts: the NOC's Alert centre: the active alerts from the monitoring tools (Azure Monitor, Prometheus, Grafana, Zabbix, SolarWinds, Nagios, Splunk, ServiceNow, Datadog…), the network twin and the runbook alarms, with severity, status (open, acknowledged, escalated, suppressed), who has each, its escalation level, its acknowledge and resolve targets and the NOC agent's triage, and who is on call; status all or resolved (days = the last N days) for others, search = a resource, site, cable or words",
    run: alertsView,
  },
  noc_alert: {
    describe: "noc_alert: one alert of the Alert centre in full (id = AL-…, or search): what the tool said, its timeline (raised, repeats, notifications, acknowledgement, escalations, comments, resolution), the NOC agent's triage (impact on circuits and clients from the network twin, related alerts, runbook, recommendation) and the related alerts",
    run: alertView,
  },
  noc_report: {
    describe: "noc_report: the NOC's alert report over the last N days (days = 1, 7, 30 or 90): alerts raised and resolved, mean time to acknowledge and to resolve, targets met, escalations, false positives, what the AI agents triaged and resolved against people, by severity, source, shift and assignee, and the noisiest resources",
    run: reportView,
  },
  noc_oncall: {
    describe: "noc_oncall: the NOC's shifts and on-call: the crew on shift now and next (day from 07:00, night from 19:00), the duty NOC manager, who is on call, the crews and the schedule of the next days",
    run: onCallView,
  },
};
