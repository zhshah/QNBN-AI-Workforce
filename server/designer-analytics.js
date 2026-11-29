// Process analytics for the Designer: how each designed process and runbook performs, from its missions over the last
// 30 days (missions are kept that long). Runs, completed, needing attention, the average time a run takes, the slowest
// steps, how long the work waited for people, what it returned in hours and QAR, and the daily trend. Value is worked
// out by the value ledger's rules (server/mission-value.js), with the staff time read from the steps the agents did.
import { config } from "./config.js";
import { AGENTS } from "./personas.js";
import { designer } from "./designer.js";
import { workflows } from "./workflows.js";
import { missionValue, RATES, STAFF_MINUTES } from "./mission-value.js";

const DAY = 86_400_000;
const DAYS = 30;
const FINAL = new Set(["completed", "cancelled", "rejected"]);
const SETTLED = new Set(["done", "failed", "skipped", "preview"]);
const doha = new Intl.DateTimeFormat("en-CA", { timeZone: config.hotel.timeZone });
const dayOf = (ms) => doha.format(new Date(ms));
const round = (n, places = 1) => Math.round(n * 10 ** places) / 10 ** places;
// What each kind of step would take a person by hand (minutes), as the Designer's rehearsal counts it: what the agents
// returned when they did it. People's own work (approvals, tasks) and the flow's own steps return nothing.
export const MANUAL_MINUTES = { call: 8, email: 6, sms: 2, whatsapp: 2, approval: 0, task: 10, d365: 4, partner: 15, human: 0, data: 12, crm: 15, each: 5, vendor: 25, decide: 5, condition: 1, record: 6, d365record: 5, wait: 0, parallel: 0, subprocess: 0, end: 0 };
export const valueBasis = () => `Hours returned: what the steps the agents did would take a person (a call 8 min, an email 6, a partner's agent 15, a vendor found 25…), at least the value ledger's ${STAFF_MINUTES.custom} minutes for a designed process; valued at QAR ${RATES.staffRatePerHour} an hour. Value: that staff time, plus what the value ledger and the mission's business case count for completed runs (revenue protected or recovered, credits avoided).`;

/** One run (a mission of a designed process) as the analytics count it. */
function runOf(w) {
  const scenario = w.data?.scenario ?? {};
  const byId = new Map((scenario.steps ?? []).map((s) => [s.id, s]));
  const start = Date.parse(w.createdAt);
  const endEntry = [...(w.data?.log ?? [])].reverse().find((e) => e.type === "end");
  const finished = FINAL.has(w.status) || (w.status === "needs_attention" && Boolean(endEntry));
  const end = endEntry?.at ? Date.parse(endEntry.at) : finished ? Date.parse(w.updatedAt) : null;
  const bucket = w.status === "completed" ? "completed" : w.status === "needs_attention" ? "needsAttention" : w.status === "rejected" ? "rejected" : w.status === "cancelled" ? "cancelled" : "running";
  const steps = [];
  for (const v of w.data?.visits ?? []) {
    const row = (w.steps ?? []).find((s) => s.key === v.key);
    const step = byId.get(v.stepId);
    if (!row || !step || !SETTLED.has(row.status) || !row.at || !v.at) continue;
    steps.push({ stepId: v.stepId, type: step.type, title: row.title ?? step.title ?? step.type, status: row.status, minutes: Math.max(0, (Date.parse(row.at) - Date.parse(v.at)) / 60_000) });
  }
  const sum = (types) => steps.filter((s) => types.includes(s.type)).reduce((t, s) => t + s.minutes, 0);
  let hours = 0;
  let valueQar = 0;
  if (w.status === "completed") {
    const items = missionValue(w);
    const ledgerMinutes = items.filter((i) => i.category === "staff").reduce((t, i) => t + (i.amount / RATES.staffRatePerHour) * 60, 0);
    const stepMinutes = steps.filter((s) => s.status === "done").reduce((t, s) => t + (MANUAL_MINUTES[s.type] ?? 0), 0);
    const context = w.data?.context?.value ?? null;
    const minutes = Math.max(ledgerMinutes, stepMinutes, (Number(context?.hoursReturned) || 0) * 60);
    const business = context ? ["revenueProtectedQar", "revenueRecoveredQar", "creditsAvoidedQar"].reduce((t, k) => t + (Number(context[k]) || 0), 0) : 0;
    hours = minutes / 60;
    valueQar = items.filter((i) => i.category !== "staff").reduce((t, i) => t + i.amount, 0) + business + hours * RATES.staffRatePerHour;
  }
  return {
    id: w.id,
    scenarioId: w.data?.scenarioId ?? null,
    name: scenario.name ?? w.title,
    snapshot: { name: scenario.name, leadAgent: scenario.leadAgent ?? w.lead, trigger: scenario.trigger ?? null, industry: scenario.industry ?? null, description: scenario.description ?? null, steps: scenario.steps ?? [] },
    status: w.status,
    statusText: w.statusText ?? null,
    bucket,
    practice: Boolean(w.data?.autopilot),
    start,
    end,
    finished,
    minutes: end != null ? Math.max(0, (end - start) / 60_000) : null,
    steps,
    peopleMinutes: sum(["approval", "human"]),
    replyMinutes: sum(["wait"]),
    escalations: (w.data?.escalations ?? []).length,
    hours,
    valueQar,
  };
}

function summary(runs) {
  const count = (bucket) => runs.filter((r) => r.bucket === bucket).length;
  const completed = count("completed");
  const needsAttention = count("needsAttention");
  const rejected = count("rejected");
  const cancelled = count("cancelled");
  const ended = completed + needsAttention + rejected + cancelled;
  const timed = runs.filter((r) => r.finished && r.minutes != null);
  return {
    runs: runs.length,
    completed,
    needsAttention,
    failed: needsAttention + rejected,
    cancelled,
    running: count("running"),
    practice: runs.filter((r) => r.practice).length,
    completionPct: ended ? Math.round((completed / ended) * 100) : null,
    avgMinutes: timed.length ? round(timed.reduce((t, r) => t + r.minutes, 0) / timed.length) : null,
    hoursReturned: round(runs.reduce((t, r) => t + r.hours, 0)),
    valueQar: Math.round(runs.reduce((t, r) => t + r.valueQar, 0)),
    peopleWaitMinutes: runs.length ? round(runs.reduce((t, r) => t + r.peopleMinutes, 0) / runs.length) : null,
    replyWaitMinutes: runs.length ? round(runs.reduce((t, r) => t + r.replyMinutes, 0) / runs.length) : null,
    escalations: runs.reduce((t, r) => t + r.escalations, 0),
    lastRunAt: runs.length ? new Date(Math.max(...runs.map((r) => r.start))).toISOString() : null,
  };
}

/** The steps that take longest on average across the runs: [{ stepId, title, type, avgMinutes, maxMinutes, runs }]. */
function slowest(runs, limit = 5) {
  const by = new Map();
  for (const r of runs) {
    for (const s of r.steps) {
      const e = by.get(s.stepId) ?? { stepId: s.stepId, title: s.title, type: s.type, total: 0, max: 0, runs: 0 };
      Object.assign(e, { title: s.title, total: e.total + s.minutes, max: Math.max(e.max, s.minutes), runs: e.runs + 1 });
      by.set(s.stepId, e);
    }
  }
  return [...by.values()]
    .map((e) => ({ stepId: e.stepId, title: e.title, type: e.type, avgMinutes: round(e.total / e.runs), maxMinutes: round(e.max), runs: e.runs }))
    .filter((e) => e.avgMinutes > 0)
    .sort((a, b) => b.avgMinutes - a.avgMinutes)
    .slice(0, limit);
}

/** The last 30 Doha days, oldest first: runs started, and runs ended completed or needing a person, with their value. */
function trend(runs, now) {
  const days = Array.from({ length: DAYS }, (_, i) => ({ day: dayOf(now - (DAYS - 1 - i) * DAY), runs: 0, completed: 0, needsAttention: 0, hoursReturned: 0, valueQar: 0 }));
  const index = new Map(days.map((d, i) => [d.day, i]));
  for (const r of runs) {
    const started = index.get(dayOf(r.start));
    if (started != null) days[started].runs++;
    if (r.end == null) continue;
    const ended = index.get(dayOf(r.end));
    if (ended == null) continue;
    if (r.bucket === "completed") days[ended].completed++;
    if (r.bucket === "needsAttention") days[ended].needsAttention++;
    days[ended].hoursReturned = round(days[ended].hoursReturned + r.hours);
    days[ended].valueQar = Math.round(days[ended].valueQar + r.valueQar);
  }
  return days;
}

/** A process's name, kind and lead agent: from the saved process, else from its latest run's copy of it. */
function meta(id, runs) {
  const s = designer.scenario(id) ?? runs[0]?.snapshot ?? null;
  const lead = s?.leadAgent ?? null;
  return {
    id,
    name: s?.name ?? runs[0]?.name ?? id,
    kind: s?.trigger?.type === "signal" ? "runbook" : "process",
    saved: Boolean(designer.scenario(id)),
    industry: s?.industry ?? null,
    description: s?.description ?? null,
    steps: s?.steps?.length ?? null,
    leadAgent: lead ? { key: lead, name: AGENTS[lead]?.name ?? lead, title: AGENTS[lead]?.title ?? null } : null,
  };
}

const designedRuns = (missions, now) =>
  missions
    .filter((w) => w.type === "custom" && w.data?.scenarioId && now - Date.parse(w.createdAt) < DAYS * DAY)
    .map(runOf)
    .sort((a, b) => b.start - a.start);

/**
 * Every designed process and runbook of this edition (saved ones with no runs too) with its figures over the last 30
 * days: { at, days, basis, totals, processes }, the busiest first.
 */
export function processAnalytics({ missions = workflows.list(), now = Date.now() } = {}) {
  const runs = designedRuns(missions, now);
  const ids = new Set([...runs.map((r) => r.scenarioId), ...designer.editionScenarios().map((s) => s.id)]);
  const processes = [...ids]
    .map((id) => {
      const mine = runs.filter((r) => r.scenarioId === id);
      return { ...meta(id, mine), ...summary(mine) };
    })
    .sort((a, b) => b.runs - a.runs || a.name.localeCompare(b.name));
  return { at: new Date(now).toISOString(), days: DAYS, basis: valueBasis(), totals: { ...summary(runs), processes: processes.length, active: processes.filter((p) => p.runs).length }, processes };
}

/** One process's figures in detail (the slowest steps, waiting, the trend and its recent runs), or null if it is unknown. */
export function processDetail(scenarioId, { missions = workflows.list(), now = Date.now() } = {}) {
  const id = String(scenarioId ?? "");
  const runs = designedRuns(missions, now).filter((r) => r.scenarioId === id);
  if (!runs.length && !designer.scenario(id)) return null;
  const figures = summary(runs);
  return {
    ...meta(id, runs),
    ...figures,
    at: new Date(now).toISOString(),
    days: DAYS,
    basis: valueBasis(),
    slowest: slowest(runs),
    waiting: { peopleMinutes: figures.peopleWaitMinutes, replyMinutes: figures.replyWaitMinutes, totalPeopleMinutes: round(runs.reduce((t, r) => t + r.peopleMinutes, 0)) },
    trend: trend(runs, now),
    recent: runs.slice(0, 10).map((r) => ({ runId: r.id, status: r.status, statusText: r.statusText, startedAt: new Date(r.start).toISOString(), minutes: r.minutes == null ? null : round(r.minutes), valueQar: Math.round(r.valueQar), practice: r.practice })),
  };
}
