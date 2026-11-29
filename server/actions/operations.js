import { config } from "../config.js";
import { foresight } from "../foresight.js";
import { goals } from "../goals.js";
import { humanLoop } from "../human-loop.js";
import { defineAction } from "../platform-actions.js";
import { calendarSettings, isWorkingDay, workingWeek } from "../qnbn-data.js";
import { systemHealth } from "../system-health.js";
import { valueLedger } from "../value.js";
import { clip, edition, plural, qar, top } from "./kit.js";

/**
 * The operation at a glance: what waits for people (Human in the loop), the platform's own health (Monitoring &
 * alerts), the organisation's date and working calendar, the value the AI workforce created, the business goals and the
 * predictions with their next best actions. All read only.
 */

const OPEN = new Set(["waiting", "taken", "handing", "handed"]);
const STATUS = { on_track: "on track", at_risk: "at risk", off_track: "off track" };
const pct = (p) => (p == null ? null : Math.round(p * 100));

defineAction({
  id: "humanloop.queue",
  module: "Operations",
  title: "What waits for people",
  description: "Human in the loop's queue: the emails the agents could not take on, the approvals waiting for a decision and the missions that stopped, with who has taken each and how long it has waited.",
  inputs: [{ key: "kind", label: "Which", type: "enum", options: [{ value: "all", label: "Everything" }, { value: "email", label: "Emails that need a person" }, { value: "approval", label: "Approvals waiting for a decision" }, { value: "mission", label: "Missions that need a person" }], default: "all" }],
  outputs: [
    { key: "waiting", label: "Waiting for someone to take them", type: "number" },
    { key: "items", label: "The items", type: "list" },
  ],
  risk: "read",
  permission: "view.operations",
  agentOp: null,
  async run(input) {
    const v = humanLoop.view();
    const kind = input.kind ?? "all";
    const open = v.cases.filter((c) => OPEN.has(c.status) && (kind === "all" || c.kind === kind));
    const items = top(open).map((c) => ({ id: c.id, kind: c.kindLabel, title: clip(c.title, 200), status: c.statusLabel, waitingMinutes: c.minutes, takenBy: c.takenBy ?? null, agent: c.agent?.name ?? null, amountQar: c.amount ?? null, next: c.next ?? null }));
    const waiting = open.filter((c) => c.status === "waiting").length;
    return { summary: open.length ? `${plural(open.length, "item")} with people: ${waiting} waiting for someone to take ${waiting === 1 ? "it" : "them"}${v.alerts?.on === false ? " (nobody is paged: paging is off in Admin › Organisation)" : ""}` : "Nothing waits for a person", data: { waiting, withPeople: v.stats.withPeople, withAgents: v.stats.withAgents, takenToday: v.stats.takenToday, medianTakeMinutes: v.stats.medianTakeMinutes, paging: v.alerts?.on !== false, items } };
  },
});

defineAction({
  id: "health.status",
  module: "Operations",
  title: "System health and open incidents",
  description: "Whether every service the platform relies on works now (Monitoring & alerts): the overall state, the open incidents with what is wrong and since when, and the services that are not working.",
  inputs: [],
  outputs: [
    { key: "state", label: "ok, degraded, down or unknown" },
    { key: "incidents", label: "The open incidents", type: "list" },
  ],
  risk: "read",
  permission: "view.operations",
  agentOp: null,
  async run() {
    const s = systemHealth.summary();
    const incidents = s.services.map((x) => systemHealth.incident(x.id)).filter(Boolean).map((i) => ({ id: i.id, service: i.service, area: i.groupLabel, severity: i.severity, since: i.since, detail: clip(i.detail, 300), acknowledged: i.acknowledged ? `by ${i.acknowledged.by}` : null }));
    const notWorking = systemHealth
      .view()
      .groups.flatMap((g) => g.checks.map((c) => ({ ...c, area: g.label })))
      .filter((c) => ["down", "degraded"].includes(c.state))
      .map((c) => ({ service: c.label, area: c.area, state: c.state, detail: clip(c.detail, 200), since: c.since }));
    return { summary: `${s.label}${s.at ? "" : " (the first checks run a minute after the app starts)"}`, data: { state: s.state, label: s.label, checkedAt: s.at, open: s.open, critical: s.critical, warning: s.warning, incidents, notWorking: top(notWorking) } };
  },
});

defineAction({
  id: "time.now",
  module: "Operations",
  title: "The organisation's date and time",
  description: "The date and time in the organisation's time zone (Admin › Organisation), and whether today is a working day by its working week and public holidays (Admin › Processes).",
  inputs: [],
  outputs: [
    { key: "date", label: "Today (YYYY-MM-DD)" },
    { key: "time", label: "The time (HH:MM)" },
    { key: "workingDay", label: "Whether today is a working day", type: "boolean" },
  ],
  risk: "read",
  permission: null,
  agentOp: null,
  async run() {
    const now = new Date();
    const zone = config.hotel.timeZone;
    const date = new Intl.DateTimeFormat("en-CA", { timeZone: zone }).format(now);
    const time = new Intl.DateTimeFormat("en-GB", { timeZone: zone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(now);
    const weekday = new Intl.DateTimeFormat("en-GB", { timeZone: zone, weekday: "long" }).format(now);
    const working = isWorkingDay(now.getTime());
    const day = Date.parse(`${date}T00:00:00Z`);
    const holiday = calendarSettings.get().holidays.find((h) => {
      const first = Date.parse(`${h.date}T00:00:00Z`);
      return Number.isFinite(first) && day >= first && day < first + (h.days || 1) * 86_400_000;
    });
    return {
      summary: `${weekday} ${date}, ${time} (${zone}): ${working ? "a working day" : holiday ? `a public holiday (${holiday.name || "holiday"})` : "not a working day"}`,
      data: { date, time, weekday, timeZone: zone, iso: now.toISOString(), workingDay: working, holiday: holiday ? holiday.name || "Public holiday" : null, workingWeek: workingWeek() },
    };
  },
});

defineAction({
  id: "value.summary",
  module: "Operations",
  title: "Value created by the AI workforce",
  description: "What the AI workforce's work is worth, as AI value & ROI counts it with the organisation's own figures (Admin › AI value & ROI): the total, how it is made up and its return on the AI and platform cost.",
  inputs: [],
  outputs: [
    { key: "totalQar", label: "The value in QAR", type: "number" },
    { key: "parts", label: "How it is made up", type: "list" },
  ],
  risk: "read",
  permission: "view.finance",
  agentOp: "finance.read",
  timeoutMs: 45_000,
  async run() {
    if (edition() === "telecom") {
      const { executiveSummary } = await import("../noc/executive.js");
      const s = await executiveSummary();
      const month = s.value;
      const ninety = s.aiValue;
      return {
        summary: `${month.period.label}: ${qar(month.totals.valueQar)} of value from the AI workforce; ${qar(ninety.totalQar)} over the last ${ninety.days} days (${Number(ninety.hoursReturned).toLocaleString("en-US")} hours returned)`,
        data: {
          period: month.period.label,
          totalQar: month.totals.valueQar,
          parts: month.figures.map((f) => ({ label: f.label, value: f.value, unit: f.unit, note: f.note })),
          last90Days: { totalQar: ninety.totalQar, hoursReturned: ninety.hoursReturned, staffValueQar: ninety.staffValueQar, creditsAvoidedQar: ninety.creditsAvoidedQar, revenueProtectedQar: ninety.revenueProtectedQar, mttrReductionPct: ninety.mttr?.reductionPct ?? null },
          rules: (month.rules ?? []).slice(0, 6),
        },
      };
    }
    const l = await valueLedger.ledger();
    const v = l.last90;
    return {
      summary: `${qar(l.total90)} of value over the last ${l.period.days} days, after ${qar(v.cost)} of AI and Azure cost: about ${qar(l.runRate.perDay)} a day${v.sanity?.valuePerQarOfCost ? ` (QAR ${v.sanity.valuePerQarOfCost} for each riyal it costs)` : ""}`,
      data: {
        period: `${l.period.from} to ${l.period.to}`,
        source: l.period.source,
        totalQar: l.total90,
        createdQar: v.created,
        costQar: v.cost,
        perDayQar: l.runRate.perDay,
        perYearQar: l.runRate.perYear,
        valuePerQarOfCost: v.sanity?.valuePerQarOfCost ?? null,
        parts: v.categories.map((c) => ({ label: c.label, valueQar: c.subtotal })),
        todayQar: l.today?.total ?? null,
      },
    };
  },
});

defineAction({
  id: "goals.status",
  module: "Operations",
  title: "Business goals and how they're doing",
  description: "The business goals the AI workforce watches: each one's measure now, its target, whether it is on track, at risk or off track, what drives it and the interventions proposed.",
  inputs: [],
  outputs: [{ key: "goals", label: "The goals", type: "list" }],
  risk: "read",
  permission: "view.operations",
  agentOp: null,
  async run() {
    const v = goals.view();
    const list = top(v.goals).map((g) => ({
      id: g.id,
      title: g.title,
      measure: g.metricLabel,
      unit: g.unit,
      target: g.target,
      better: g.direction === "min" ? "at least the target" : "at most the target",
      value: g.state?.value ?? null,
      status: STATUS[g.state?.status] ?? "not measured yet",
      forecast: g.state?.forecast ?? null,
      owner: g.ownerName,
      drivers: (g.state?.drivers ?? []).slice(0, 3).map((d) => clip(d.title ?? d.detail, 160)),
      interventions: g.interventions,
    }));
    return { summary: `${plural(v.stats.goals, "goal")}: ${v.stats.onTrack} on track, ${v.stats.atRisk} at risk, ${v.stats.offTrack} off track${v.halted ? " (the agents' autonomy is paused)" : ""}`, data: { stats: v.stats, goals: list } };
  },
});

defineAction({
  id: "foresight.predictions",
  module: "Operations",
  title: "Predictions and next best actions",
  description: "What Foresight expects to go wrong, the likeliest and costliest first: each prediction's chance, when, what is at stake, who owns it and the next best action.",
  inputs: [{ key: "severity", label: "Which", type: "enum", options: [{ value: "all", label: "All" }, { value: "critical", label: "Critical" }, { value: "warning", label: "Warnings" }, { value: "watch", label: "To watch" }], default: "all" }],
  outputs: [{ key: "predictions", label: "The predictions", type: "list" }],
  risk: "read",
  permission: "view.operations",
  agentOp: null,
  timeoutMs: 45_000,
  async run(input) {
    const p = await foresight.predictions();
    const which = input.severity ?? "all";
    const list = p.items.filter((x) => which === "all" || x.severity === which);
    const predictions = top(list).map((x) => ({ id: x.id, title: clip(x.title, 200), severity: x.severity, chancePct: pct(x.probability), when: x.at ?? null, detail: clip(x.detail, 300), atStakeQar: x.impact?.valueQar ?? null, owner: x.ownerName ?? null, nextBestAction: x.nba?.title ?? null, acted: x.acted ? `${x.acted.outcome}${x.acted.by ? ` by ${x.acted.by}` : ""}` : null }));
    return { summary: `${plural(list.length, "prediction")}: ${p.counts.critical} critical, ${p.counts.warning} warnings, ${p.counts.watch} to watch · expected loss ${qar(p.expectedLossQar)}`, data: { counts: p.counts, expectedLossQar: p.expectedLossQar, renewalRiskQar: p.renewalRiskQar ?? null, predictions } };
  },
});
