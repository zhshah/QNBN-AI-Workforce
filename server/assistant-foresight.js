// Foresight and the 3D Digital Twin's what-if sandbox as read-only tools for Ask and the AI Orchestrator: what is likely
// next, with how likely, why, the money at stake and the next best action; the forecasts and the anomalies; each client's
// health; and a response rehearsed on the twin before anyone acts (a sandbox: nothing real changes), every option
// compared. The visuals are drawn from the engines' own figures, never from the model's words.
import { businessTwin } from "./business-twin.js";
import { foresight } from "./foresight.js";
import { industry } from "./industry.js";
import { barsOf, donutOf, kpiTiles, timelineOf } from "./visuals.js";

const fn = (name, description, properties, required = []) => ({ type: "function", function: { name, description, parameters: { type: "object", properties, required } } });
const clip = (text, max) => {
  const flat = String(text ?? "").replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
};
const qar = (n) => `QAR ${Math.round(n ?? 0).toLocaleString("en-US")}`;
const pct = (p) => `${Math.round((p ?? 0) * 100)}%`;
const isTelecom = () => industry.active().id === "telecom";
const TONE = { critical: "bad", warning: "warn", watch: "info", info: "info" };
const HOUR = 3_600_000;

export const FORESIGHT_TOOL = fn(
  "foresight",
  "Foresight, the predictive and prescriptive engine: what is likely to happen next (the next 72 hours and beyond) with its probability, confidence, drivers, the money at stake and the next best action with its owner; the forecasts (the next weeks, with the 80% band and each model's backtest against a naive baseline); the anomalies in what already happened, explained; and, in Telecommunications, each business client's health and its risk at renewal. Use it for “what should I worry about”, “what's coming”, risk, forecasts, trends ahead and churn.",
  {
    focus: { type: "string", enum: ["outlook", "predictions", "forecasts", "health", "anomalies"], description: "outlook (default: the predictions, their timing and money at stake), predictions (the full list), forecasts, health (clients' health and renewal risk) or anomalies" },
    client: { type: "string", description: "health: one client organisation (its name, short name or ID) for its health drivers" },
  },
);

export const TWIN_TOOL = fn(
  "twin_simulate",
  "Rehearse a response on the 3D Digital Twin before anyone acts: a sandbox run on the twin's physics (heat, power, traffic, the network), so nothing real changes. The twin models one site: the West Bay core exchange (CO-WB), its hall and plant, and the district around it (its trunk cables and the DECC). Other central offices (Al Rayyan, Lusail and the rest) have no twin: read them with network_status and facility_status instead of this tool. Scenarios: cooling (a West Bay cooling unit trips and the standby does not start), power (West Bay loses mains and the generator fails to start), cut (a trunk cable cut), surge (an MWC traffic surge at the DECC), dig (an excavator next to a trunk). Every response option is compared (outcome, cost, downtime, loss avoided, approval needed) and one is recommended. Use it for “what if…”, “what would happen…”, “what's the best way to respond…” at West Bay or its district.",
  {
    scenario: { type: "string", enum: ["cooling", "power", "cut", "surge", "dig"] },
    target: { type: "string", description: "Optional: the cooling unit (CRAC-1…3), the trunk cable (WB-MS-01, LUS-WB-02, RY-WB-01, WB-KAT-01, WB-PRL-01, WB-DECC-01) or the building (B-DECC); power is West Bay's own (CO-WB); empty for the most telling one" },
  },
  ["scenario"],
);

/** A short label for a chart: the start of a title, before its first colon or dash. */
const short = (title, max = 46) => clip(String(title ?? "").split(/[:—–]| - /)[0], max);

const lineVisual = (title, x, xType, series, rows, format = "num1") => ({
  type: "line",
  title: clip(title, 90),
  x,
  y: series,
  columns: [{ name: x, type: xType }, ...series.map((name) => ({ name, type: "real" }))],
  rows,
  formats: Object.fromEntries(series.map((name) => [name, format])),
});

/** A daily series' last four weeks as recorded and its next two weeks as forecast, joined at today. */
function forecastLine(s) {
  const past = s.history.slice(-28);
  const next = s.forecast.slice(0, 14);
  const rows = [...past.map((h, i) => ({ Day: h.t, Recorded: h.value, Forecast: i === past.length - 1 ? h.value : null })), ...next.map((f) => ({ Day: f.t, Recorded: null, Forecast: Math.round(f.value * 10) / 10 }))];
  return lineVisual(`${s.label}: the last 4 weeks and the next 2`, "Day", "datetime", ["Recorded", "Forecast"], rows, s.unit === "QAR" ? "qar" : s.unit === "%" ? "pct" : "num1");
}

async function outlook(focus, ctx) {
  const p = await foresight.predictions();
  const items = p.items ?? [];
  const now = Date.now();
  const ref = ctx.cite({ label: "Foresight · predictions", title: `${items.length} predictions: ${p.counts.critical} critical, ${p.counts.warning} warnings, ${p.counts.watch} to watch`, detail: `${qar(p.expectedLossQar)} expected loss if nobody acts${p.renewalRiskQar ? ` · ${qar(p.renewalRiskQar)} a year at risk at renewal` : ""} · from ${p.sources.join(", ")}` });
  const list = items.slice(0, focus === "predictions" ? 14 : 8).map((x) => ({
    ref: ctx.cite({ label: `Foresight · ${x.source}`, title: x.title, detail: [`${pct(x.probability)} likely`, x.confidence != null && `${pct(x.confidence)} confidence`, x.impact?.valueQar && `${qar(x.impact.valueQar)} at stake`, x.nba?.title && `next: ${x.nba.title}`].filter(Boolean).join(" · ") }),
    id: x.id,
    severity: x.severity,
    title: ctx.data(x.title, 160),
    detail: ctx.data(x.detail, 260),
    when: x.at,
    probability: x.probability,
    confidence: x.confidence ?? null,
    atStakeQar: x.impact?.valueQar ?? null,
    expectedLossQar: x.kind === "churn" ? null : Math.round((x.impact?.valueQar ?? 0) * (x.probability ?? 0)),
    drivers: (x.drivers ?? []).slice(0, 4).map((d) => ctx.data(d.label, 90)),
    nextBestAction: x.nba?.title ? ctx.data(x.nba.title, 140) : null,
    owner: x.ownerName ?? null,
    acted: x.acted ? true : undefined,
  }));
  const visuals = [
    kpiTiles("What is likely next", [
      { label: "Critical", value: p.counts.critical, tone: p.counts.critical ? "bad" : "ok" },
      { label: "Warnings", value: p.counts.warning, tone: p.counts.warning ? "warn" : "ok" },
      { label: "To watch", value: p.counts.watch, tone: "info" },
      { label: "Expected loss if nobody acts", value: p.expectedLossQar, format: "qar", tone: p.expectedLossQar ? "bad" : "ok" },
      p.renewalRiskQar ? { label: "At risk at renewal", value: p.renewalRiskQar, format: "qar", tone: "warn", hint: "a year, weighted by the risk" } : null,
      { label: "Foresight autopilot", value: p.autopilot?.enabled ? "On" : "Off", format: "text", tone: p.autopilot?.enabled ? "ai" : "info", hint: p.autopilot?.enabled ? `acts from ${pct(p.autopilot.minProbability)}` : "people decide" },
    ]),
    barsOf(
      "Expected loss if nobody acts",
      items.filter((x) => x.kind !== "churn").slice(0, 10).map((x) => [short(x.title), Math.round((x.impact?.valueQar ?? 0) * (x.probability ?? 0))]),
      { label: "Prediction", value: "Expected loss (QAR)", format: "qar" },
    ),
    timelineOf(
      "The next 72 hours",
      items.filter((x) => Date.parse(x.at) - now <= 72 * HOUR).map((x) => ({ id: x.id, label: short(x.title, 80), detail: `${pct(x.probability)} likely${x.nba?.title ? ` · ${x.nba.title}` : ""}`, start: x.at, tone: TONE[x.severity] ?? "info", kind: x.kind ?? "risk" })),
      { now },
    ),
  ].filter(Boolean);
  return { output: { ref, at: p.generatedAt, counts: p.counts, expectedLossQar: p.expectedLossQar, renewalRiskQar: p.renewalRiskQar || null, autopilot: { on: Boolean(p.autopilot?.enabled), actsFrom: p.autopilot?.minProbability ?? null }, predictions: list }, rows: items.length, visuals, args: focus };
}

async function forecasts(ctx) {
  const f = await foresight.forecasts();
  if (!f.series?.length) return { output: { note: f.note ?? "Not enough history to forecast yet." }, rows: 0, args: "forecasts" };
  // A week of a rate (occupancy) is its average; of anything else, its total.
  const weekOf = (s) => (s.aggregate === "mean" ? "average over the" : "in the");
  const figure = (s, v) => (s.unit === "%" ? `${v}%` : s.unit === "QAR" ? qar(v) : `${v}`);
  const ref = ctx.cite({ label: "Foresight · forecasts", title: `Forecasts of ${f.series.map((s) => s.label.toLowerCase()).join(", ")}`, detail: f.series.map((s) => `${s.label}: ${figure(s, s.next7)} ${weekOf(s)} next 7 days${s.backtest ? ` (backtest ${s.backtest.mapePct}% error, naive ${s.backtest.naivePct}%)` : ""}`).join(" · ") });
  const series = f.series.map((s) => ({ ref, series: s.label, unit: s.unit, week: s.aggregate === "mean" ? "average a day" : "total", last7Days: s.last7, next7Days: s.next7, changePct: s.changePct, changeOver: `the next ${s.changeWeeks ?? 4} weeks against the last ${s.changeWeeks ?? 4}`, method: s.method, backtestErrorPct: s.backtest?.mapePct ?? null, naiveErrorPct: s.backtest?.naivePct ?? null, bandCoveragePct: s.backtest?.bandCoveragePct ?? null, note: s.backtest?.note ?? null }));
  const revenue = f.revenue ? { thisMonthQar: f.revenue.history.at(-1)?.value ?? null, inSixMonthsQar: f.revenue.forecast.at(-1)?.value ?? null, growthPctYear: f.revenue.growthPctYear } : null;
  const visuals = [
    kpiTiles(
      "The weeks ahead",
      f.series.slice(0, 4).map((s) => ({ label: `${s.label}, next 7 days${s.aggregate === "mean" ? " (average)" : ""}`, value: s.next7, format: s.unit === "%" ? "pct" : s.unit === "QAR" ? "qar" : undefined, tone: "info", hint: `${s.changePct > 0 ? "+" : ""}${s.changePct ?? 0}% over the next ${s.changeWeeks ?? 4} weeks · last 7 days ${figure(s, s.last7)}` })),
    ),
    ...f.series.slice(0, 2).map(forecastLine),
    f.revenue ? lineVisual("Monthly recurring revenue: the last 12 months and the next 6", "Month", "string", ["Recorded", "Forecast"], [...f.revenue.history.map((h, i, all) => ({ Month: h.t, Recorded: h.value, Forecast: i === all.length - 1 ? h.value : null })), ...f.revenue.forecast.map((x) => ({ Month: x.t, Recorded: null, Forecast: x.value }))], "qar") : null,
  ].filter(Boolean);
  return { output: { ref, series, ...(revenue ? { revenue } : {}) }, rows: f.series.length, visuals, args: "forecasts" };
}

async function anomalies(ctx) {
  const f = await foresight.forecasts();
  const days = f.anomalies ?? [];
  const live = f.live ?? [];
  const ref = ctx.cite({ label: "Foresight · anomalies", title: `${days.length} days broke from the pattern${live.length ? `; ${live.length} readings off their range now` : ""}`, detail: "Robust z-scores against each series' weekly baseline, explained by the incidents of the day" });
  const visuals = [
    timelineOf(
      "Days that broke from the pattern",
      days.slice(0, 12).map((a) => ({ label: `${a.label}: ${a.value} (about ${a.expected} expected)`, detail: a.why ?? null, start: `${a.day}T12:00:00+03:00`, tone: a.z > 0 ? "bad" : "info", kind: "anomaly" })),
    ),
  ].filter(Boolean);
  return { output: { ref, days: days.slice(0, 12).map((a) => ({ series: a.label, day: a.day, weekday: a.weekday, value: a.value, expected: a.expected, z: a.z, why: a.why ? ctx.data(a.why, 200) : null })), liveNow: live.slice(0, 8).map((a) => ({ reading: a.label, value: a.value, usually: a.expected, z: a.z, why: a.why ? ctx.data(a.why, 160) : null })) }, rows: days.length + live.length, visuals, args: "anomalies" };
}

async function health(args, ctx) {
  if (!isTelecom()) return { error: "Client health reads the business clients of the Telecommunications edition." };
  const h = await foresight.health();
  const items = h.items ?? [];
  const words = clip(args.client, 80).toLowerCase();
  if (words) {
    const c = items.find((x) => [x.id, x.name, x.short].some((v) => String(v ?? "").toLowerCase() === words)) ?? items.find((x) => `${x.id} ${x.name} ${x.short}`.toLowerCase().includes(words));
    if (!c) return { error: `No client matches “${clip(args.client, 40)}”.` };
    const ref = ctx.cite({ label: `Foresight · client health · ${c.short ?? c.name}`, title: `${c.name}: health ${c.health}/100 (${c.tier})`, detail: `${pct(c.churnRisk)} risk at renewal · ${qar(c.annualAtRiskQar)} a year at risk · ${c.services} services · ${qar(c.mrcQar)} a month` });
    const visuals = [
      kpiTiles(`${c.short ?? c.name}: health`, [
        { label: "Health", value: c.health, unit: "/100", tone: c.health >= 85 ? "ok" : c.health >= 70 ? "warn" : "bad" },
        { label: "Risk at renewal", value: Math.round(c.churnRisk * 100), format: "pct", tone: c.churnRisk >= 0.2 ? "bad" : c.churnRisk >= 0.05 ? "warn" : "ok" },
        { label: "At risk a year", value: c.annualAtRiskQar, format: "qar", tone: c.annualAtRiskQar ? "warn" : "ok" },
        { label: "Monthly revenue", value: c.mrcQar, format: "qar", tone: "info" },
        { label: "Services", value: c.services, tone: "info", hint: c.critical ? `${c.critical} critical` : null },
      ]),
      barsOf(`What costs ${c.short ?? c.name} health points`, (c.drivers ?? []).map((d) => [clip(d.label, 60), Math.abs(d.points)]), { label: "Driver", value: "Points lost", format: "num1" }),
    ].filter(Boolean);
    return { output: { ref, client: c.name, health: c.health, tier: c.tier, riskAtRenewal: c.churnRisk, annualAtRiskQar: c.annualAtRiskQar, accountManager: c.accountManager, drivers: (c.drivers ?? []).map((d) => ({ driver: ctx.data(d.label, 120), points: -Math.abs(d.points) })), strengths: (c.expansion ?? []).map((e) => ctx.data(e.label ?? e, 120)), nextBestAction: c.nba?.title ?? null }, rows: 1, visuals, args: c.short ?? c.name };
  }
  const s = h.summary;
  const ref = ctx.cite({ label: "Foresight · client health", title: `${s.clients} business clients: average health ${s.averageHealth}/100`, detail: `${s.healthy} healthy · ${s.watch} to watch · ${s.atRisk} at risk · ${qar(s.revenueAtRiskQar)} a year at risk at renewal` });
  const weakest = items.slice(0, 10);
  const visuals = [
    kpiTiles("Client health", [
      { label: "Average health", value: s.averageHealth, unit: "/100", tone: s.averageHealth >= 85 ? "ok" : "warn" },
      { label: "Healthy", value: s.healthy, of: s.clients, tone: "ok" },
      { label: "To watch", value: s.watch, tone: s.watch ? "warn" : "ok" },
      { label: "At risk", value: s.atRisk, tone: s.atRisk ? "bad" : "ok" },
      { label: "At risk at renewal", value: s.revenueAtRiskQar, format: "qar", tone: "warn", hint: "a year, weighted by the risk" },
    ]),
    donutOf("Clients by health", [["Healthy (85+)", s.healthy], ["Watch (70-84)", s.watch], ["At risk (under 70)", s.atRisk]], { label: "Health", value: "Clients" }),
    barsOf("Revenue at risk at renewal, by client", weakest.map((c) => [c.short ?? c.name, c.annualAtRiskQar]), { label: "Client", value: "QAR a year", format: "qar" }),
  ].filter(Boolean);
  return {
    output: { ref, summary: s, weakest: weakest.map((c) => ({ client: c.name, health: c.health, tier: c.tier, riskAtRenewal: c.churnRisk, annualAtRiskQar: c.annualAtRiskQar, mainDrivers: (c.drivers ?? []).slice(0, 3).map((d) => ctx.data(d.label, 100)), nextBestAction: c.nba?.title ?? null })) },
    rows: items.length,
    visuals,
    args: "health",
  };
}

async function foresightTool(args, ctx) {
  const focus = ["outlook", "predictions", "forecasts", "health", "anomalies"].includes(args.focus) ? args.focus : args.client ? "health" : "outlook";
  if (focus === "forecasts") return forecasts(ctx);
  if (focus === "anomalies") return anomalies(ctx);
  if (focus === "health") return health(args, ctx);
  return outlook(focus, ctx);
}

// ---------- the twin's what-if sandbox ----------

/** The figure that tells each scenario's options apart, and how it reads. */
const MEASURE = {
  cooling: { label: "Hall peak temperature", value: (o) => o.peakC, unit: "°C", format: "num1", better: "low" },
  power: { label: "Hall peak temperature", value: (o) => o.peakC, unit: "°C", format: "num1", better: "low" },
  cut: { label: "Critical services back in", value: (o) => o.criticalBackInMin, unit: "min", format: "int", better: "low" },
  surge: { label: "Peak utilisation of the DECC feeds", value: (o) => o.peakUtilPct, unit: "%", format: "int", better: "low" },
  dig: { label: "Chance of a strike", value: (o) => Math.round((o.strikeProbability ?? 0) * 100), unit: "%", format: "int", better: "low" },
};

async function twinSimulate(args, ctx) {
  if (!isTelecom()) return { error: "The 3D Digital Twin's what-if runs in the Telecommunications edition." };
  const scenario = ["cooling", "power", "cut", "surge", "dig"].includes(args.scenario) ? args.scenario : null;
  if (!scenario) return { error: "Choose a scenario: cooling, power, cut, surge or dig." };
  // The twin models West Bay's exchange and its district only. Asked about anything else (another central office), it
  // answers that there is no twin there: a fact for the plan, not a system that failed to read.
  const asked = clip(args.target, 40);
  const spec = businessTwin.scenarios().find((s) => s.id === scenario);
  const known = asked ? spec?.targets.find((t) => t.id.toLowerCase() === asked.toLowerCase()) : null;
  if (asked && spec && !known) {
    const modelled = spec.targets.map((t) => t.id).join(", ");
    return {
      output: { modelled: false, scenario, asked, rehearsedFor: modelled, note: `Nothing was rehearsed: the 3D Digital Twin models the West Bay core exchange (CO-WB) and its district, not ${asked}. Read ${asked}'s live state with network_status and facility_status, and plan from those; this scenario can be rehearsed for ${modelled}.` },
      rows: 0,
      label: `No twin for ${asked}: the 3D Digital Twin models West Bay`,
      args: `${scenario} · ${asked} (not modelled)`,
    };
  }
  const w = await businessTwin.whatIf({ scenario, target: known?.id ?? null });
  const m = MEASURE[scenario];
  const rec = w.options.find((o) => o.recommended) ?? w.options[0];
  const ref = ctx.cite({ label: "3D Digital Twin · what-if sandbox", title: w.title, detail: `${w.options.length} responses compared on the twin · recommended: ${rec.title} (${qar(rec.avoidedQar)} avoided)` });
  const options = w.options.map((o) => ({ ref: ctx.cite({ label: "3D Digital Twin · what-if", title: o.title, detail: [`${m.label} ${m.value(o.outcome)}${m.unit === "°C" ? " °C" : ` ${m.unit}`}`, `cost ${qar(o.costQar)}`, `downtime ${qar(o.downtimeQar)}`, `${qar(o.avoidedQar)} avoided`, o.approval?.text].filter(Boolean).join(" · ") }), option: o.title, recommended: Boolean(o.recommended), owner: o.ownerName ?? null, steps: (o.steps ?? []).map((x) => clip(x, 160)), outcome: o.outcome, costQar: o.costQar, downtimeQar: o.downtimeQar, totalQar: o.totalQar, avoidedQar: o.avoidedQar, approval: o.approval?.text ?? null }));
  const all = [{ title: w.baseline.title, outcome: w.baseline.outcome, totalQar: w.baseline.totalQar }, ...w.options];
  const visuals = [
    kpiTiles(`Recommended: ${short(rec.title, 60)}`, [
      { label: "If nobody acts", value: m.value(w.baseline.outcome), format: m.format, unit: m.unit, tone: "bad", hint: m.label },
      { label: "With the response", value: m.value(rec.outcome), format: m.format, unit: m.unit, tone: "ok", hint: m.label },
      { label: "Loss avoided", value: rec.avoidedQar, format: "qar", tone: "ok" },
      { label: "Cost of the response", value: rec.costQar, format: "qar", tone: rec.costQar ? "info" : "ok", hint: rec.approval?.text ?? null },
      w.baseline.outcome.servicesDown != null ? { label: "Services down if nobody acts", value: w.baseline.outcome.servicesDown, tone: w.baseline.outcome.servicesDown ? "bad" : "ok" } : null,
    ]),
    barsOf(`${m.label} (${m.unit}): each response`, all.map((o) => [short(o.title, 48), m.value(o.outcome)]), { label: "Response", value: `${m.label} (${m.unit})`, format: m.format, sort: false }),
    barsOf("Total cost of each response: spend plus downtime", all.map((o) => [short(o.title, 48), o.totalQar ?? 0]), { label: "Response", value: "QAR", format: "qar", sort: false }),
  ];
  if ((scenario === "cooling" || scenario === "power") && w.baseline.series?.length) {
    const names = [["Nobody acts", w.baseline.series], ...w.options.slice(0, 3).map((o) => [short(o.title, 32), o.series ?? []])];
    const step = Math.max(1, Math.ceil(w.baseline.series.length / 40));
    const rows = w.baseline.series.filter((_, i) => i % step === 0).map((pt) => Object.fromEntries([["Minute", pt.min], ...names.map(([n, s]) => [n, s.find((x) => x.min === pt.min)?.hallC ?? null])]));
    visuals.push(lineVisual("Hall temperature, minute by minute (°C)", "Minute", "int", names.map(([n]) => n), rows));
  }
  return {
    output: { ref, scenario, title: w.title, sandbox: "A rehearsal on the twin: nothing real changed. A person runs the chosen response from the 3D Digital Twin's What-if, or asks the AI Orchestrator for a plan.", whatIfId: w.id, ifNobodyActs: { title: w.baseline.title, outcome: w.baseline.outcome, totalQar: w.baseline.totalQar }, options, recommended: rec.title, runbook: w.runbook?.name ?? w.runbook ?? null },
    rows: w.options.length,
    visuals: visuals.filter(Boolean),
    args: `${scenario}${w.target ? ` · ${w.target}` : ""}`,
  };
}

export const FORESIGHT_HANDLERS = { foresight: foresightTool, twin_simulate: twinSimulate };
export const FORESIGHT_KIND = { foresight: "foresight", twin_simulate: "btwin" };
export const FORESIGHT_SYSTEM = { foresight: "Foresight", btwin: "the 3D Digital Twin" };
export const FORESIGHT_DOING = { foresight: "Looking ahead with Foresight", twin_simulate: "Rehearsing it on the 3D Digital Twin" };
export const FORESIGHT_DONE = { foresight: "Looked ahead with Foresight", twin_simulate: "Rehearsed it on the 3D Digital Twin" };

/** The lines that tell the model when to use them. */
export const foresightPromptLines = (telecom) =>
  `- foresight: what is likely next (predictions with probability, money at stake, drivers and the next best action), forecasts with their backtests, anomalies${telecom ? ", and each business client's health and risk at renewal" : ""}.${telecom ? "\n- twin_simulate: rehearse a response on the 3D Digital Twin of the West Bay exchange before acting (cooling, power, cut, surge or dig): a sandbox that compares every option and recommends one; nothing real changes. Only West Bay and its district are modelled: other central offices have no twin." : ""}`;
