// The AI's views of the CTO's picture (query_network views "technology", "cto_work", "cto_partners", "cto_decisions" and
// "cto_controls"): the network risk index and who in the AI workforce takes each driver down, the engineering work the
// agents carry with the engineers' hours they give back, the field partners they manage, the decisions waiting for the
// CTO with their business case, the controls on the agents, the fixes before failure, availability by ring and cable
// tier and MTTR and MTBF, so Ask and the AI Orchestrator answer the CTO from the same figures as the tab.
import { barsOf, kpiTiles } from "../visuals.js";
import { technologyView } from "./technology.js";

const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;
const clip = (text, max) => String(text ?? "").replace(/\s+/g, " ").trim().slice(0, max);
const dataOf = (ctx, text, max) => (typeof ctx?.data === "function" ? ctx.data(text, max) : clip(text, max));
function columnsOf(rows) {
  return Object.keys(rows[0] ?? {}).map((name) => {
    const values = rows.map((r) => r[name]).filter((v) => v != null && v !== "");
    const type = !values.length ? "string" : values.every((v) => typeof v === "number") ? (values.every(Number.isInteger) ? "int" : "real") : values.every((v) => typeof v === "boolean") ? "bool" : values.every((v) => typeof v === "string" && ISO.test(v)) ? "datetime" : "string";
    return { name, type };
  });
}
const table = (title, rows, more = {}) => (rows.length ? { type: "table", title, columns: columnsOf(rows), rows, ...more } : null);
const toneOf = (band) => ({ ok: "ok", info: "info", warn: "warn", bad: "bad" })[band] ?? "info";
const words = (args) => clip(args.search, 60).toLowerCase();
const story = (m) => (m ? m.story.map((s) => `${s.name} ${s.does}`).join(", then ") : null);

/** The answer for the AI from the CTO's view `t` (`search`: a ring or tier; `id`: one driver: fibre, spof, ageing, digging, plant or cyber). */
export function technologyAnswer(t, args = {}, ctx = {}) {
  const search = words(args);
  const driver = t.risk.drivers.find((d) => d.id === clip(args.id, 20).toLowerCase()) ?? null;
  const match = (r) => !search || `${r.name} ${r.label}`.toLowerCase().includes(search);
  const rings = t.availability.rings.filter(match);
  const tiers = t.availability.tiers.filter(match);
  const totals = t.reliability.totals;
  const fixes = t.fixes?.items ?? [];
  const ref = ctx.cite?.({
    label: "QNBN NOC · Technology & resilience",
    title: `Network risk index ${t.risk.score}/100 (${t.risk.band})${driver ? ` · ${driver.label}` : ""}`,
    detail: [`${t.availability.overall.availabilityPct ?? "–"}% available over 12 weeks`, `MTTR ${totals.mttrH ?? "–"} h`, `MTBF ${totals.mtbfDays ?? "–"} days per cable`, `${fixes.length} failure${fixes.length === 1 ? "" : "s"} to fix before ${fixes.length === 1 ? "it happens" : "they happen"}`, t.work ? `${Math.round(t.work.totals.week.hours)} engineer-hours given back this week` : null].filter(Boolean).join(" · "),
  }) ?? null;
  const drivers = t.risk.drivers.map((d) => ({ id: d.id, driver: d.label, score: d.score, weight: d.weight, points: d.points, headline: dataOf(ctx, d.headline, 220), top: d.items.slice(0, 3).map((i) => dataOf(ctx, i.label, 120)), whoTakesItDown: story(d.mitigation), inHand: d.mitigation?.quiet ? "nothing to do now" : "handed to the AI workforce from the tab (cto.mitigate)" }));
  const fixList = fixes.map((x) => ({ id: x.id, prediction: dataOf(ctx, x.title, 160), daysToFailure: x.daysToFailure, probability: x.probability, window: x.window, vendor: x.vendor, state: x.state, mission: x.mission ? { id: x.mission.id, status: x.mission.status, statusText: dataOf(ctx, x.mission.statusText, 120) } : null, clientsProtected: x.impact?.clients ?? null, servicesProtected: x.impact?.services ?? null, monthlyQarProtected: x.impact?.monthlyQar ?? null, costAvoidedQar: x.costAvoidedQar, jobCostQar: x.jobCostQar }));
  const output = {
    ref,
    at: t.at,
    headline: dataOf(ctx, t.headline, 300),
    riskIndex: { score: t.risk.score, band: t.risk.band, drivers: driver ? drivers.filter((d) => d.id === driver.id) : drivers },
    ...(driver ? { driverDetail: { id: driver.id, label: driver.label, score: driver.score, headline: dataOf(ctx, driver.headline, 260), source: driver.source, whoTakesItDown: story(driver.mitigation), items: driver.items.map((i) => ({ label: dataOf(ctx, i.label, 140), detail: dataOf(ctx, i.detail, 180), points: i.points })) } } : {}),
    fixesBeforeFailure: { items: fixList, totals: t.fixes?.totals ?? null },
    engineeringWork: t.work ? { hoursGivenBackThisWeek: t.work.totals.week.hours, hoursGivenBackThisMonth: t.work.totals.month.hours, engineersThisMonth: t.work.totals.month.engineers } : null,
    decisionsForTheCto: t.decisions ? { count: t.decisions.totals.count, capexQar: t.decisions.totals.capexQar, revenueAtRiskQar: t.decisions.totals.revenueAtRiskQar } : null,
    availability12Weeks: {
      networkPct: t.availability.overall.availabilityPct,
      cableFaultsOnlyPct: t.availability.overall.fibreAvailabilityPct,
      services: t.availability.overall.services,
      rings: rings.map((r) => ({ ring: r.name, availabilityPct: r.availabilityPct, cableFaults: r.faults, mttrH: r.mttrH, services: r.services, cables: r.cables, km: r.km, now: r.status })),
      tiers: tiers.map((r) => ({ tier: r.label, availabilityPct: r.availabilityPct, cableFaults: r.faults, mttrH: r.mttrH, services: r.services, cables: r.cables, km: r.km, now: r.status })),
    },
    reliability12Weeks: { mttrHours: totals.mttrH, mttrLast4WeeksHours: totals.mttrRecentH, mttrEarlier8WeeksHours: totals.mttrEarlierH, mttrTrendPct: totals.mttrTrendPct, mtbfDaysPerCable: totals.mtbfDays, mtbfTrendPct: totals.mtbfTrendPct, hoursBetweenCableFaultsNetworkWide: totals.hoursBetweenCableFaults, repairsInsideSlaPct: totals.withinSlaPct, faults: totals.faults, cableFaults: totals.fibreFaults, weeks: t.reliability.weeks.map((w) => ({ weekOf: w.label, faults: w.faults, cableFaults: w.fibreFaults, mttrH: w.mttrH, mtbfH: w.mtbfH, insideSlaPct: w.withinSlaPct })) },
    faultCauses12Weeks: t.reliability.causes.map((c) => ({ cause: c.label, faults: c.count })),
    singlePointsOfFailure: { criticalServices: t.resilience.critical, exposed: t.resilience.exposed, noDiverseRoute: t.resilience.unprotected, sharedCable: t.resilience.shared, worstCables: (t.resilience.cables ?? []).slice(0, 5).map((c) => ({ cable: c.segment, name: c.name, criticalServices: c.services, clients: c.clients })), source: t.resilience.source },
    ageing: { routeKm: t.ages.km, ageingKm: t.ages.oldKm, closures: t.ages.closures, closuresNotReentered10Years: t.ages.oldClosures, meanCableAgeYears: t.ages.meanCableAge },
    security: t.security ? { threatsDealtWith24h: t.security.dealtWith, contained24h: t.security.contained, closedAfterTriage24h: t.security.closed, openAlerts: t.security.open, waitingForADecision: t.security.waiting, meanTimeToContainMin: t.security.mttcMin, ncsaReportsFiled: t.security.ncsaReported, ncsaReportsDue: t.security.ncsaDue } : null,
  };
  const visuals = [
    kpiTiles("Technology & resilience", [
      { label: "Network risk index", value: t.risk.score, tone: toneOf(t.risk.tone), hint: `${t.risk.band} · top: ${t.risk.drivers[0]?.label ?? "–"}` },
      { label: "Availability (12 weeks)", value: t.availability.overall.availabilityPct, format: "pct", tone: (t.availability.overall.availabilityPct ?? 0) >= 99.9 ? "ok" : "warn", hint: `${t.availability.overall.services} services` },
      { label: "MTTR", value: totals.mttrH, format: "num1", unit: "h", tone: "info", hint: totals.mttrTrendPct != null ? `${totals.mttrTrendPct > 0 ? "+" : ""}${totals.mttrTrendPct}% last 4 weeks` : null, spark: t.reliability.weeks.map((w) => w.mttrH ?? 0) },
      { label: "MTBF per cable", value: totals.mtbfDays, format: "num1", unit: "days", tone: "info", spark: t.reliability.weeks.map((w) => (w.mtbfH ?? 0) / 24) },
      { label: "Fixes before failure", value: fixes.length, tone: fixes.length ? "warn" : "ok", hint: t.fixes?.totals ? `${t.fixes.totals.inHand} in hand` : null },
      t.work ? { label: "Engineer-hours given back (week)", value: t.work.totals.week.hours, format: "num1", unit: "h", tone: "ai", spark: t.work.weeks.map((w) => w.hours ?? 0) } : { label: "Failure cost avoided", value: t.fixes?.totals?.avoidedQar ?? 0, format: "qar", tone: "ai" },
    ]),
    barsOf("Network risk index · points by driver", t.risk.drivers.map((d) => [d.label, d.points]), { label: "Driver", value: "Points", format: "num1", sort: false }),
    {
      type: "combo",
      title: "Cable faults and MTTR by week · 12 weeks",
      x: "Week",
      bars: ["CableFaults"],
      lines: ["MttrHours"],
      columns: [{ name: "Week", type: "string" }, { name: "CableFaults", type: "int" }, { name: "MttrHours", type: "real" }],
      rows: t.reliability.weeks.map((w) => ({ Week: w.label, CableFaults: w.fibreFaults, MttrHours: w.mttrH ?? 0 })),
      formats: { MttrHours: "num1" },
    },
    table(
      "Availability by ring · 12 weeks",
      rings.map((r) => ({ Ring: r.name, AvailabilityPct: r.availabilityPct, CableFaults: r.faults, MttrHours: r.mttrH, Services: r.services, Now: r.status })),
    ),
    driver
      ? table(driver.label, driver.items.map((i) => ({ Item: clip(i.label, 80), Detail: clip(i.detail, 100), Points: i.points })))
      : table("Fixes before they fail", fixList.map((x) => ({ Prediction: clip(x.prediction, 80), Days: x.daysToFailure, State: x.state, ClientsProtected: x.clientsProtected, CostAvoidedQar: x.costAvoidedQar })), { formats: { CostAvoidedQar: "qar" } }),
  ].filter(Boolean);
  return { output, rows: rings.length + tiers.length + fixList.length, visuals, args: driver ? `driver ${driver.id}` : search || "technology" };
}

/** The engineering work the AI workforce carried (`days`: 7 for this week, else this month; `search`: one kind of work). */
export function workAnswer(t, args = {}, ctx = {}) {
  const w = t.work;
  if (!w) return { output: { note: "The engineering work is not available right now." }, rows: 0, visuals: [], args: "engineering work" };
  const key = Number(args.days) > 0 && Number(args.days) <= 7 ? "week" : "month";
  const search = words(args);
  const rows = w.rows.filter((r) => !search || `${r.id} ${r.label}`.toLowerCase().includes(search));
  const ref = ctx.cite?.({ label: "QNBN NOC · Technology & resilience · Engineering work", title: `${Math.round(w.totals[key].hours)} engineer-hours given back ${key === "week" ? "this week" : "this month"}`, detail: rows.map((r) => `${r.label}: ${r[key].figures.map((f) => `${f.value} ${f.label}`).join(", ")}`).join(" · ") }) ?? null;
  const output = {
    ref,
    period: w.periods[key],
    hoursGivenBack: w.totals[key].hours,
    ...(key === "month" ? { engineers: w.totals.month.engineers } : {}),
    work: rows.map((r) => ({ id: r.id, work: r.label, by: r.agents.map((a) => a.name).join(", "), with: r.partners.join(", ") || null, what: dataOf(ctx, r.what, 220), figures: Object.fromEntries(r[key].figures.map((f) => [f.label, f.value])), hours: r[key].hours, ...(r[key].noiseRemovedPct != null ? { noiseRemovedPct: r[key].noiseRemovedPct } : {}) })),
    weeks: w.weeks.map((x) => ({ weekFrom: x.from, hours: x.hours })),
    basis: w.basis,
  };
  const visuals = [
    kpiTiles(`Engineering work · ${key === "week" ? "this week" : "this month"}`, [
      { label: "Engineer-hours given back", value: w.totals[key].hours, format: "num1", unit: "h", tone: "ai", spark: w.weeks.map((x) => x.hours ?? 0) },
      ...rows.slice(0, 5).map((r) => ({ label: r.label, value: r[key].figures[0]?.value ?? 0, tone: "info", hint: r[key].figures.slice(1).map((f) => `${f.value} ${f.label}`).join(" · ") || null })),
    ]),
    barsOf(`Engineer-hours given back by kind of work · ${key === "week" ? "this week" : "this month"}`, rows.map((r) => [r.label, r[key].hours]), { label: "Work", value: "Hours", format: "num1" }),
  ].filter(Boolean);
  return { output, rows: rows.length, visuals, args: `${key}${search ? ` · ${search}` : ""}` };
}

/** The field partners the AI workforce manages (`search`: a partner's name). */
export function partnersAnswer(t, args = {}, ctx = {}) {
  const p = t.partners;
  if (!p) return { output: { note: "The field partners are not available right now." }, rows: 0, visuals: [], args: "field partners" };
  const search = words(args);
  const rows = p.rows.filter((r) => !search || r.name.toLowerCase().includes(search));
  const ref = ctx.cite?.({ label: "QNBN NOC · Technology & resilience · Field partners", title: `${rows.length} field partner${rows.length === 1 ? "" : "s"} · ${p.totals.onTimePct ?? "–"}% of repairs reached on time this month`, detail: rows.map((r) => `${r.name}: ${r.month.jobs} jobs, ${r.month.onTimePct ?? "–"}% on time`).join(" · ") }) ?? null;
  const output = {
    ref,
    coordinatedBy: p.coordinators.map((a) => `${a.name} (${a.title})`),
    partners: rows.map((r) => ({ partner: r.name, role: r.role, overA2A: r.a2a, a2aExchangesThisWeek: r.a2aWeek, contractResponseMin: r.contractMin, thisMonth: r.month, thisWeek: r.week, openWorkOrders: r.open, lateArrivalsByRegion: r.lateRegions, how: dataOf(ctx, r.via, 160) })),
    totals: p.totals,
    basis: p.basis,
  };
  const visuals = [
    table("Field partners · this month", rows.map((r) => ({ Partner: r.name, Jobs: r.month.jobs, OnTimePct: r.month.onTimePct, ToSiteMin: r.month.avgToSiteMin, ContractMin: r.contractMin, RepairHours: r.month.repairH, InsideSlaPct: r.month.withinSlaPct, OpenNow: r.open, SpendQar: r.month.spendQar })), { formats: { SpendQar: "qar" } }),
    barsOf("Repairs reached on time · this month", rows.map((r) => [r.name, r.month.onTimePct ?? 0]), { label: "Partner", value: "On time %", format: "num1" }),
  ].filter(Boolean);
  return { output, rows: rows.length, visuals, args: search || "field partners" };
}

/** The decisions waiting for the CTO, each with its business case (`id` or `cable`: a decision, a cable or a circuit). */
export function decisionsAnswer(t, args = {}, ctx = {}) {
  const d = t.decisions;
  if (!d) return { output: { note: "The decisions are not available right now." }, rows: 0, visuals: [], args: "decisions" };
  const key = clip(args.id || args.cable, 40).toUpperCase();
  const items = d.items.filter((x) => !key || x.id.toUpperCase() === key || x.ref.toUpperCase() === key);
  const ref = ctx.cite?.({ label: "QNBN NOC · Technology & resilience · Decisions for the CTO", title: `${items.length} decision${items.length === 1 ? "" : "s"} waiting · QAR ${Math.round(items.reduce((s, x) => s + x.capexQar, 0)).toLocaleString("en-US")} of capex`, detail: items.map((x) => `${x.ref}: ${x.action}`).join(" · ") }) ?? null;
  const output = {
    ref,
    preparedBy: d.preparedBy ? `${d.preparedBy.name} (${d.preparedBy.title})` : null,
    decisions: items.map((x) => ({ id: x.id, kind: x.kind === "capacity" ? "Capex upgrade" : "Diverse route", what: x.title, action: x.action, why: dataOf(ctx, x.why, 160), capexQar: x.capexQar, revenueAtRiskQar: x.revenueAtRiskQar, paybackMonths: x.paybackMonths, leadTime: x.leadTime, startBy: x.startBy, businessCase: x.case.map((l) => dataOf(ctx, l, 220)), onApproval: "cto.approve-build: Ziad raises the purchase order with procurement and books Gulf FiberWorks over A2A, Reem plans the build, Basel handles the permits with Ashghal's agent and Rania tells the clients" })),
    totals: { count: items.length, capexQar: items.reduce((s, x) => s + x.capexQar, 0), revenueAtRiskQar: items.reduce((s, x) => s + x.revenueAtRiskQar, 0) },
  };
  const visuals = [table("Decisions for the CTO", items.map((x) => ({ Decision: x.title, Kind: x.kind === "capacity" ? "Capex upgrade" : "Diverse route", CapexQar: x.capexQar, RevenueAtRiskQar: x.revenueAtRiskQar, PaybackMonths: x.paybackMonths, LeadTime: clip(x.leadTime, 60) })), { formats: { CapexQar: "qar", RevenueAtRiskQar: "qar" } })].filter(Boolean);
  return { output, rows: items.length, visuals, args: key || "decisions" };
}

/** The controls on the AI workforce: each agent's limits, the week's approvals, holds and stops, the audit trail (`search`: an agent). */
export function controlsAnswer(t, args = {}, ctx = {}) {
  const c = t.control;
  if (!c) return { output: { note: "The controls are not available right now." }, rows: 0, visuals: [], args: "controls" };
  const search = words(args);
  const agents = c.agents.filter((a) => !search || `${a.name} ${a.title}`.toLowerCase().includes(search));
  const ref = ctx.cite?.({ label: "QNBN NOC · Technology & resilience · Control of the AI workforce", title: `${c.week.approvals} approval${c.week.approvals === 1 ? "" : "s"} by people this week · ${c.week.holds} held · ${c.week.stops} stopped`, detail: c.paused ? `Autonomy paused by ${c.paused.by}` : `${c.audit.week} entries in the audit trail this week` }) ?? null;
  const output = {
    ref,
    paused: c.paused,
    thisWeek: c.week,
    agents: agents.map((a) => ({ agent: `${a.name} (${a.title})`, level: a.level, mayDoAlone: a.alone, needsAPerson: a.person, never: a.never, waitingNow: a.waiting })),
    guardrails: c.guardrails,
    auditTrail: { entriesThisWeek: c.audit.week, latest: c.audit.latest.map((e) => ({ at: e.at, what: dataOf(ctx, e.text, 200) })) },
  };
  const visuals = [
    kpiTiles("Control of the AI workforce · this week", [
      { label: "Approvals given by people", value: c.week.approvals, tone: "ok", hint: c.week.people.join(", ") || null },
      { label: "Held for a person", value: c.week.holds, tone: "info" },
      { label: "Stopped by policy", value: c.week.stops, tone: c.week.stops ? "warn" : "ok" },
      { label: "Audit trail entries", value: c.audit.week, tone: "info" },
    ]),
    table("What each agent may do alone", agents.map((a) => ({ Agent: a.name, Alone: a.alone.slice(0, 3).join("; "), NeedsAPerson: a.person.slice(0, 2).join("; ") || "–" }))),
  ].filter(Boolean);
  return { output, rows: agents.length, visuals, args: search || "controls" };
}

export const views = {
  technology: {
    dashboard: "technology",
    describe: `technology: the CTO's view — the network risk index (0-100) and its drivers (degrading fibre and wet closures, single points of failure, ageing cables and closures, third-party digging near the cables, central office power and cooling, open cyber alerts) with who in the AI workforce takes each down, the failures to fix before they happen (days to failure, the mission, the clients protected, the cost avoided), availability by ring and cable tier over 12 weeks, MTTR and MTBF trends and fault causes (search: a ring or tier, e.g. North ring, trunk; id: one driver: fibre, spof, ageing, digging, plant or cyber)`,
    run: async (args, ctx) => technologyAnswer(await technologyView(), args, ctx),
  },
  cto_work: {
    dashboard: "technology",
    describe: "cto_work: the engineering work the AI workforce carried this week or this month (predictive work orders raised and completed, change requests checked and conflicts caught, acceptance tests run, alarms triaged with the noise removed, outage reports drafted, dig permits checked) with the engineer-hours it gave back (days: 7 for this week, 30 for this month; search: one kind of work)",
    run: async (args, ctx) => workAnswer(await technologyView(), args, ctx),
  },
  cto_partners: {
    dashboard: "technology",
    describe: "cto_partners: the field partners the AI workforce manages (Gulf FiberWorks, the civil contractors, Gulf MEP Services): jobs, repairs reached on time against the contract, time to site, repair time, repairs inside the SLA, open work orders and spend this month and this week, coordinated by Karim and Ziad over A2A (search: a partner's name)",
    run: async (args, ctx) => partnersAnswer(await technologyView(), args, ctx),
  },
  cto_decisions: {
    dashboard: "technology",
    describe: "cto_decisions: the decisions waiting for the CTO — capex upgrades of cables filling up and diverse routes for exposed critical circuits — each with the business case Amira prepared: capex, revenue at risk, payback and lead time (id or cable: a decision, a cable or a circuit)",
    run: async (args, ctx) => decisionsAnswer(await technologyView(), args, ctx),
  },
  cto_controls: {
    dashboard: "technology",
    describe: "cto_controls: the controls on the AI workforce — what each agent may do alone and what needs a person, with its limits; the approvals people gave this week, the actions held for a person and stopped by policy, whether autonomy is paused, and the audit trail (search: an agent's name)",
    run: async (args, ctx) => controlsAnswer(await technologyView(), args, ctx),
  },
};
