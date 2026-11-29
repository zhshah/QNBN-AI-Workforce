import { barPoints, bars, capital, col, ENTRY_COLUMNS, entryRow, finding, kpi, n, pct, plural, round, slotPoints, sum, table, timeline, troubleTone } from "./kit.js";
import { clockOf, DAY, dateTime, dayLabel, dayStart, HOUR, periodWords } from "./periods.js";

/**
 * Operations: integrations, the platform's health and the NOC's alerts. Monitoring & alerts and the NOC's alert centre
 * are read as they stand (no check is run); the audit log adds what happened over the period.
 */

const MONITORING = { label: "Admin › Monitoring & alerts", view: "admin", section: "area:monitoring-alerts" };
const STATE = { ok: ["ok", "Working"], degraded: ["warn", "Degraded"], down: ["bad", "Not working"], unknown: ["neutral", "Not checked yet"], off: ["neutral", "Off"], muted: ["neutral", "Muted"] };
const stateOf = (state) => STATE[state] ?? ["neutral", capital(state ?? "unknown")];
const health = (run) => run.safe("Monitoring & alerts", async () => (await import("../system-health.js")).systemHealth.view(), null);
// The checks of the services the platform connects to (Admin › Monitoring & alerts' groups).
const INTEGRATION_GROUPS = new Set(["business", "data", "communications", "teams"]);

const checkRow = (c) => {
  const [tone, text] = stateOf(c.state);
  return { service: c.label, group: c.groupLabel, state: tone, stateText: text, detail: c.detail ?? null, since: c.since ?? null, latencyMs: c.latencyMs ?? null };
};
const CHECK_COLUMNS = [col("service", "Service"), col("group", "Group"), col("state", "State", "tone"), col("detail", "What the check sees"), col("since", "Since", "time"), col("latencyMs", "Answer time", "ms")];
const checksOf = (view, groups = null) => (view?.groups ?? []).filter((g) => !groups || groups.has(g.id)).flatMap((g) => g.checks.map((c) => ({ ...c, groupLabel: g.label })));

// ---------- Integrations ----------

export async function integrations(run) {
  const cat = { category: "integration" };
  const [now, before, byTarget, slots, failed, view] = await Promise.all([run.totals(cat), run.totals(cat, { previous: true }), run.audit(cat, "target", { top: 200 }), run.timeline(cat), run.entries({ ...cat, outcome: "failure" }), health(run)]);
  if (view && !view.at) run.note("Monitoring & alerts has not checked the services yet: it starts a minute after the app.");
  const checks = view ? checksOf(view, INTEGRATION_GROUPS) : null;
  const notOk = (checks ?? []).filter((c) => c.state === "down" || c.state === "degraded");
  const failRate = now ? pct(now.failures, now.total) : null;
  const systems = (byTarget?.rows ?? []).filter((r) => r.key);

  const kpis = [
    kpi("events", "Integration entries", now?.total, { previous: before?.total }),
    kpi("failures", "Failed", now?.failures, { previous: before?.failures, tone: failRate == null ? "neutral" : failRate >= 10 ? "bad" : now.failures ? "warn" : "ok", hint: failRate != null ? `${failRate}% of entries` : null }),
    kpi("systems", "Systems", systems.length, { text: byTarget?.more ? "200+" : null, hint: "Distinct systems and targets in the log" }),
    kpi("checks-not-ok", "Checks not working now", checks ? notOk.length : null, { tone: checks ? (notOk.some((c) => c.state === "down") ? "bad" : notOk.length ? "warn" : "ok") : "neutral", hint: checks ? `Of ${plural(checks.length, "check")}` : null }),
  ];
  const charts = [
    timeline(run, {
      id: "integration-activity",
      title: "Integration activity",
      series: [
        { key: "entries", label: "Entries" },
        { key: "failures", label: "Failed", tone: "bad" },
      ],
      points: slotPoints(run, { entries: slots, failures: slots }, (row, name) => (name === "entries" ? row.count : row.failures)),
    }),
    bars({
      id: "by-system",
      title: "By system",
      series: [
        { key: "count", label: "Entries" },
        { key: "failures", label: "Failed", tone: "bad" },
      ],
      points: barPoints(systems, { values: (r) => ({ count: r.count, failures: r.failures }) }),
    }),
  ];
  const tables = [
    table({
      id: "by-system",
      title: "By system and outcome",
      columns: [col("system", "System"), col("count", "Entries", "count"), col("failures", "Failed", "count"), col("denied", "Refused", "count"), col("rate", "Failure rate", "pct"), col("last", "Last", "time")],
      rows: systems.map((r) => ({ system: r.key, count: r.count, failures: r.failures, denied: r.denied, rate: pct(r.failures, r.count), last: r.last, _drill: run.drill("integration", { target: r.key, exact: ["target"] }) })),
      more: byTarget?.more,
      empty: "No integration activity in this period.",
      drill: run.drill("integration"),
    }),
    table({ id: "checks", title: "Their checks now", description: "As Monitoring & alerts last checked them (nothing is checked again here).", columns: CHECK_COLUMNS, rows: (checks ?? []).map(checkRow), empty: checks ? "Monitoring & alerts has no checks for these services." : "Monitoring & alerts could not be read." }),
    table({ id: "latest-failures", title: "Latest failures", description: "The newest first.", columns: ENTRY_COLUMNS, rows: failed.map((e) => entryRow(run, e, "integration")), more: (now?.failures ?? 0) > failed.length, empty: "No integration failed in this period.", drill: run.drill("integration", { outcomes: ["failure"] }) }),
  ];
  const findings = [];
  for (const c of notOk) findings.push(finding(c.state === "down" ? "high" : "medium", `${c.label}: ${stateOf(c.state)[1].toLowerCase()}`, c.detail ?? "", { go: { ...MONITORING, label: "Open Monitoring & alerts" } }));
  for (const r of systems.filter((x) => x.failures >= 5 && x.failures / x.count >= 0.25).slice(0, 5)) findings.push(finding("medium", `${r.key}: ${n(r.failures)} of ${n(r.count)} failed`, "Open them to see what the system answered.", { drill: run.drill("integration", { target: r.key, outcomes: ["failure"], exact: ["target"] }) }));

  const checksWords = !checks ? "" : !view.at ? " Monitoring & alerts has not checked them yet." : notOk.length ? ` ${capital(plural(notOk.length, "check"))} ${notOk.length === 1 ? "is" : "are"} not working now.` : " Their checks are working now.";
  const summary = now?.total ? `${capital(plural(now.total, "integration entry", "integration entries"))} over ${periodWords(run.period)} with ${plural(systems.length, "system")}; ${n(now.failures)} failed.${checksWords}` : `No integration activity over ${periodWords(run.period)}.${checksWords}`;
  return {
    summary,
    kpis,
    charts,
    tables,
    findings,
    links: [{ label: "Admin › Integrations", view: "admin", section: "integrations" }, { label: "Integration Hub", view: "integrations", section: null }, MONITORING, { label: "Audit & logs › Integrations", view: "audit", section: "integration" }],
  };
}

// ---------- System health ----------

const INCIDENT_STATE = { critical: ["bad", "Interrupted"], warning: ["warn", "Degraded"] };
const incidentState = (i) => INCIDENT_STATE[i.severity] ?? ["neutral", capital(i.severity ?? "")];
const STATUS = { open: "Open", recovered: "Recovered", closed: "Closed", muted: "Muted" };

export async function systemHealthReport(run) {
  const failures = { category: "system", outcome: "failure" };
  const [now, before, slots, latest, view] = await Promise.all([run.totals(failures), run.totals(failures, { previous: true }), run.timeline(failures), run.entries(failures), health(run)]);
  if (view && !view.at) run.note("Monitoring & alerts has not checked the services yet: it starts a minute after the app.");
  const open = view?.incidents.open ?? [];
  const known = view ? [...view.incidents.open, ...view.incidents.recent] : [];
  const openedIn = (range) => known.filter((i) => {
    const t = Date.parse(i.openedAt ?? i.since);
    return t >= Date.parse(range.from) && t < Date.parse(range.to);
  });
  const opened = openedIn(run.period).sort((a, b) => String(b.openedAt).localeCompare(String(a.openedAt)));
  const openedBefore = openedIn(run.period.previous);
  const closed = opened.filter((i) => i.status !== "open");
  const recovery = closed.length ? round(sum(closed, (i) => i.lastsMs) / closed.length / 60_000, 1) : null;
  const recent = view?.incidents.recent ?? [];
  if (recent.length >= 30 && Date.parse(recent.at(-1).openedAt) > Date.parse(run.period.previous.from)) run.note("Monitoring & alerts keeps the latest 30 closed incidents: older ones are not counted.");
  const checks = view ? checksOf(view) : null;
  const notOk = (checks ?? []).filter((c) => c.state === "down" || c.state === "degraded");
  const critical = open.filter((i) => i.severity === "critical");
  const byService = new Map();
  for (const i of opened) byService.set(i.service, (byService.get(i.service) ?? 0) + 1);

  const kpis = [
    kpi("open", "Open incidents", view ? open.length : null, { tone: !view ? "neutral" : critical.length ? "bad" : open.length ? "warn" : "ok", hint: critical.length ? `${n(critical.length)} interrupted` : null }),
    kpi("incidents", "Incidents in the period", view ? opened.length : null, { previous: view ? openedBefore.length : null }),
    kpi("recovery", "Average time to recover", recovery, { unit: "min", hint: closed.length ? `Over ${plural(closed.length, "closed incident")}` : null }),
    kpi("checks-not-ok", "Checks not working now", checks ? notOk.length : null, { tone: checks ? (notOk.some((c) => c.state === "down") ? "bad" : notOk.length ? "warn" : "ok") : "neutral", hint: checks ? `Of ${plural(checks.length, "check")}` : null }),
    kpi("failures", "System failures", now?.total, { previous: before?.total, tone: troubleTone(now?.total, 50), hint: "Server errors and failures in the audit log" }),
  ];
  const charts = [
    timeline(run, { id: "system-failures", title: "System failures over time", series: [{ key: "failures", label: "Failures", tone: "bad" }], points: slotPoints(run, { failures: slots }) }),
    bars({ id: "incidents-by-service", title: "Incidents by service", series: [{ key: "count", label: "Incidents" }], points: [...byService.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10).map(([service, count]) => ({ key: service, label: service, values: { count } })) }),
  ];
  // An incident's own entries: its alerts, reminders and recovery notice name it, from its start to an hour after its end.
  const incidentRange = (i, end) => {
    const after = Date.parse(end ?? "") + HOUR;
    return { from: run.since(i.since).from, to: new Date(Number.isFinite(after) ? Math.min(run.now, after) : run.now).toISOString() };
  };
  const incidentRow = (i) => {
    const [tone, text] = incidentState(i);
    const end = i.closedAt ?? i.recoveredAt ?? null;
    return { service: i.service, group: i.groupLabel ?? null, state: tone, stateText: text, status: STATUS[i.status] ?? capital(i.status ?? ""), since: i.since ?? null, opened: i.openedAt ?? null, closed: end, lasted: i.lastsMs ?? null, acknowledged: i.acknowledged ? `By ${typeof i.acknowledged.by === "string" ? i.acknowledged.by : (i.acknowledged.by?.name ?? "someone")}` : "No", _drill: run.drill("system", { q: i.id }, incidentRange(i, end)) };
  };
  const tables = [
    table({ id: "open-incidents", title: "Open incidents", columns: [col("service", "Service"), col("group", "Group"), col("state", "State", "tone"), col("since", "Since", "time"), col("lasted", "So far", "duration"), col("acknowledged", "Acknowledged")], rows: open.map(incidentRow), empty: view ? "No incident is open." : "Monitoring & alerts could not be read." }),
    table({ id: "incidents", title: "Incidents in the period", description: "The newest first, with how long each lasted.", columns: [col("service", "Service"), col("state", "Severity", "tone"), col("status", "Status"), col("opened", "Opened", "time"), col("closed", "Closed", "time"), col("lasted", "Lasted", "duration")], rows: opened.map(incidentRow), empty: view ? "No incident in this period." : "Monitoring & alerts could not be read." }),
    table({ id: "checks-not-ok", title: "Checks not working now", columns: CHECK_COLUMNS, rows: notOk.map(checkRow), empty: checks ? "Every check is working." : "Monitoring & alerts could not be read." }),
    table({ id: "latest-failures", title: "Latest system failures", description: "The newest first.", columns: ENTRY_COLUMNS, rows: latest.map((e) => entryRow(run, e, "system")), more: (now?.total ?? 0) > latest.length, empty: "No system failure in this period.", drill: run.drill("system", { outcomes: ["failure"] }) }),
  ];
  const findings = [];
  for (const i of open.slice(0, 5)) findings.push(finding(i.severity === "critical" ? "high" : "medium", `${i.service}: ${incidentState(i)[1].toLowerCase()} since ${clockOf(Date.parse(i.since), run.timeZone)}`, i.detail ?? "", { go: { ...MONITORING, label: "Open Monitoring & alerts" } }));
  for (const c of notOk.filter((x) => !x.incident).slice(0, 5)) findings.push(finding(c.state === "down" ? "medium" : "low", `${c.label}: ${stateOf(c.state)[1].toLowerCase()}`, c.detail ?? "", { go: { ...MONITORING, label: "Open Monitoring & alerts" } }));

  const summary = view
    ? `${open.length ? `${capital(plural(open.length, "incident"))} open now${critical.length ? ` (${n(critical.length)} interrupted)` : ""}` : "No incident is open now"}; ${plural(opened.length, "incident")} over ${periodWords(run.period)}${recovery != null ? `, recovered in ${n(recovery)} minutes on average` : ""}. ${capital(plural(now?.total, "system failure"))} in the audit log.`
    : `Monitoring & alerts could not be read. ${capital(plural(now?.total, "system failure"))} in the audit log over ${periodWords(run.period)}.`;
  return { summary, kpis, charts, tables, findings, links: [MONITORING, { label: "Audit & logs › System", view: "audit", section: "system" }] };
}

// ---------- NOC alerts ----------

const NOC_RANGES = [
  ["24h", DAY, "24 hours"],
  ["7d", 7 * DAY, "7 days"],
  ["30d", 30 * DAY, "30 days"],
  ["90d", 90 * DAY, "90 days"],
];

/** The NOC report's trend as points: by the hour over 24 hours, else by the organisation's day. */
function trendPoints(run, rep, hourly) {
  const points = new Map();
  for (const t of rep.trend ?? []) {
    const at = Date.parse(t.at);
    const start = hourly ? at : dayStart(at, run.timeZone);
    const key = new Date(start).toISOString();
    const p = points.get(key) ?? { key, label: hourly ? clockOf(start, run.timeZone) : dayLabel(start, run.timeZone), at: key, values: { raised: 0, resolved: 0 } };
    p.values.raised += t.raised;
    p.values.resolved += t.resolved;
    points.set(key, p);
  }
  return [...points.values()].sort((a, b) => a.key.localeCompare(b.key));
}

const minutes = (value) => (value == null ? null : round(value, 1));
const slaTone = (value) => (value == null ? "neutral" : value >= 95 ? "ok" : value >= 80 ? "warn" : "bad");

export async function noc(run) {
  const length = Date.parse(run.period.to) - Date.parse(run.period.from);
  const exact = NOC_RANGES.find(([id]) => id === run.period.id);
  const [range, span, words] = exact ?? NOC_RANGES.reduce((best, r) => (Math.abs(r[1] - length) < Math.abs(best[1] - length) ? r : best));
  const end = Date.parse(run.period.to);
  if (!exact) run.note(`The NOC's reports cover 24 hours, 7, 30 or 90 days: this shows the ${words} to ${dateTime(end, run.timeZone)}, the closest to ${run.period.label.charAt(0).toLowerCase()}${run.period.label.slice(1)}.`);
  const data = await run.safe(
    "the NOC's alert centre",
    async () => {
      const [{ alertReport }, { alertCentre }, { SEVERITY_LABEL }] = await Promise.all([import("../noc/alert-reports.js"), import("../noc/alert-centre.js"), import("../noc/alert-settings.js")]);
      await alertCentre.load();
      return { rep: alertReport({ range, now: end }), before: alertReport({ range, now: end - span }), labels: SEVERITY_LABEL };
    },
    null,
  );
  const links = [{ label: "NOC › Reports", view: "noc", section: "reports" }];
  if (!data) return { summary: "The NOC's alert centre could not be read.", kpis: [], charts: [], tables: [], findings: [], links };
  const k = data.rep.kpis;
  const p = data.before.kpis;
  const label = (severity) => data.labels?.[severity] ?? capital(severity);

  const kpis = [
    kpi("raised", "Alerts raised", k.raised, { previous: p.raised }),
    kpi("resolved", "Resolved", k.resolved, { previous: p.resolved }),
    kpi("open", "Open now", k.open, { tone: k.open ? "warn" : "ok" }),
    kpi("mtta", "Mean time to acknowledge", minutes(k.mttaMin), { unit: "min", previous: minutes(p.mttaMin) }),
    kpi("mttr", "Mean time to resolve", minutes(k.mttrMin), { unit: "min", previous: minutes(p.mttrMin) }),
    kpi("ack-sla", "Acknowledged on time", k.ackSlaPct, { unit: "pct", previous: p.ackSlaPct, tone: slaTone(k.ackSlaPct) }),
    kpi("resolve-sla", "Resolved on time", k.resolveSlaPct, { unit: "pct", previous: p.resolveSlaPct, tone: slaTone(k.resolveSlaPct) }),
    kpi("escalated", "Escalated", k.escalated, { previous: p.escalated, tone: k.escalated ? "warn" : "ok" }),
    kpi("false-positives", "False positives", k.falsePositivePct, { unit: "pct", previous: p.falsePositivePct }),
    kpi("ai-triaged", "Triaged by the AI agents", k.agentTriaged, { previous: p.agentTriaged, hint: `${n(k.agentResolved)} resolved by AI agents, ${n(k.humanResolved)} by people` }),
  ];
  const charts = [
    {
      id: "alert-trend",
      title: "Alerts raised and resolved",
      kind: "timeline",
      unit: "count",
      bucket: range === "24h" ? "hour" : "day",
      series: [
        { key: "raised", label: "Raised", tone: "warn" },
        { key: "resolved", label: "Resolved", tone: "ok" },
      ],
      points: trendPoints(run, data.rep, range === "24h"),
    },
    bars({ id: "by-severity", title: "Raised by severity", series: [{ key: "count", label: "Raised" }], points: data.rep.bySeverity.filter((s) => s.raised).map((s) => ({ key: s.severity, label: label(s.severity), values: { count: s.raised } })) }),
  ];
  const tables = [
    table({ id: "by-severity", title: "By severity", columns: [col("severity", "Severity"), col("raised", "Raised", "count"), col("mtta", "MTTA", "min"), col("mttr", "MTTR", "min")], rows: data.rep.bySeverity.map((s) => ({ severity: label(s.severity), raised: s.raised, mtta: minutes(s.mttaMin), mttr: minutes(s.mttrMin) })), empty: "No alert in this period." }),
    table({ id: "by-source", title: "By source", columns: [col("source", "Source"), col("kind", "Kind"), col("raised", "Raised", "count"), col("falsePositive", "False positives", "count")], rows: data.rep.bySource.map((s) => ({ source: s.name, kind: s.kind ?? null, raised: s.raised, falsePositive: s.falsePositive })), empty: "No alert in this period." }),
    table({ id: "noisiest", title: "The noisiest resources", columns: [col("resource", "Resource"), col("site", "Site"), col("raised", "Alerts", "count"), col("occurrences", "Firings", "count")], rows: data.rep.noisy.map((x) => ({ resource: x.resource, site: x.site ?? null, raised: x.raised, occurrences: x.occurrences })), empty: "No alert in this period." }),
    table({ id: "by-shift", title: "By shift", columns: [col("crew", "Shift"), col("raised", "Raised", "count"), col("mtta", "MTTA", "min"), col("mttr", "MTTR", "min")], rows: data.rep.byShift.map((s) => ({ crew: s.crew, raised: s.raised, mtta: minutes(s.mttaMin), mttr: minutes(s.mttrMin) })), empty: "No alert was raised in a shift in this period." }),
    table({ id: "by-assignee", title: "By assignee", columns: [col("actor", "Who", "actor"), col("handled", "Handled", "count"), col("mttr", "MTTR", "min")], rows: data.rep.byAssignee.map((a) => ({ actor: { kind: a.kind === "agent" ? "agent" : "person", name: a.name, upn: null, id: null }, handled: a.handled, mttr: minutes(a.mttrMin) })), empty: "No alert was handled in this period." }),
  ];
  const findings = [];
  if (k.ackSlaPct != null && k.ackSlaPct < 80) findings.push(finding("medium", `Only ${k.ackSlaPct}% of alerts were acknowledged on time`, `Mean time to acknowledge: ${n(minutes(k.mttaMin))} minutes.`, { go: { view: "noc", section: "reports", label: "Open NOC › Reports" } }));
  if (k.resolveSlaPct != null && k.resolveSlaPct < 80) findings.push(finding("medium", `Only ${k.resolveSlaPct}% of alerts were resolved on time`, `Mean time to resolve: ${n(minutes(k.mttrMin))} minutes.`, { go: { view: "noc", section: "reports", label: "Open NOC › Reports" } }));
  if (k.falsePositivePct != null && k.falsePositivePct >= 20) findings.push(finding("low", `${k.falsePositivePct}% of resolved alerts were false positives`, "Tune the noisiest sources' rules.", { go: { view: "noc", section: "reports", label: "Open NOC › Reports" } }));

  const summary = `${capital(plural(k.raised, "alert"))} raised and ${n(k.resolved)} resolved over the last ${words}${exact ? "" : ` to ${dateTime(end, run.timeZone)}`}; ${n(k.open)} open now.${k.mttaMin != null ? ` Mean time to acknowledge ${n(minutes(k.mttaMin))} minutes` : ""}${k.mttrMin != null ? `${k.mttaMin != null ? "," : " Mean time"} to resolve ${n(minutes(k.mttrMin))} minutes` : ""}${k.mttaMin != null || k.mttrMin != null ? "." : ""}`;
  return { summary, kpis, charts, tables, findings, links };
}
