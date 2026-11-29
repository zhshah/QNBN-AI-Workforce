// The CEO's views for Ask and the AI Orchestrator (query_network): the executive summary, what the AI workforce is doing
// and delivered for the CEO, client health and revenue assurance, answered from the same functions the CEO's page
// reads, with references and visuals.
import { percentText, SLA } from "../qnbn-data.js";
import { barsOf, donutOf, kpiTiles } from "../visuals.js";
import { cachedBrief, executiveSummary, ruleBrief } from "./executive.js";
import { clientHealth, findClient, qarShort } from "./client-health.js";
import { revenueAssurance } from "./revenue-assurance.js";

const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;
function columnsOf(rows) {
  return Object.keys(rows[0] ?? {}).map((name) => {
    const values = rows.map((r) => r[name]).filter((v) => v != null && v !== "");
    const type = !values.length ? "string" : values.every((v) => typeof v === "number") ? (values.every(Number.isInteger) ? "int" : "real") : values.every((v) => typeof v === "boolean") ? "bool" : values.every((v) => typeof v === "string" && ISO.test(v)) ? "datetime" : "string";
    return { name, type };
  });
}
const table = (title, rows, more = {}) => (rows.length ? { type: "table", title, columns: columnsOf(rows), rows, ...more } : null);
const qar = (n) => `QAR ${Math.round(n ?? 0).toLocaleString("en-US")}`;
const pct = (v, digits = 1) => (v == null ? "n/a" : `${(v * 100).toFixed(digits)}%`);
const clip = (text, max) => {
  const flat = String(text ?? "").replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
};
const lower = (text) => String(text ?? "").toLowerCase().trim();
const cite = (ctx, ref) => ctx?.cite?.(ref) ?? null;
const visuals = (...list) => list.filter(Boolean);
const TIERS = { "at risk": "at_risk", at_risk: "at_risk", risk: "at_risk", watch: "watch", healthy: "healthy" };
const UNIT = { qar: (v) => qar(v), days: (v) => `${Math.round(v)} days`, hours: (v) => `${Math.round(v)} hours` };
const castLine = (c) => [c?.agents?.map((a) => a.name).join(", "), c?.people?.map((p) => p.name).join(", "), c?.partners?.map((p) => p.name).join(", "), c?.customers?.map((p) => `${p.name}${p.org && p.org !== p.name ? ` (${p.org})` : ""}`).join(", ")].map((x, i) => (x ? `${["agents", "people", "partners", "customers"][i]}: ${x}` : null)).filter(Boolean).join(" · ");
const missionLine = (m) => (m ? `${m.title}: ${m.statusText ?? m.status}${m.waiting?.length ? ` (waiting: ${m.waiting.map((w) => w.title).join("; ")})` : ""}` : null);
/** What the AI workforce delivered this month, figure by figure, with the work behind each. */
const monthOf = (s) => ({
  period: s.value.period.label,
  totals: s.value.totals,
  figures: s.value.figures.map((f) => ({ figure: f.label, value: UNIT[f.unit](f.value), pieces: f.count, behindIt: f.missions.slice(0, 4).map((m) => ({ what: m.sentence, amount: UNIT[f.unit](m.amount), who: castLine(m.cast), mission: m.missionId })) })),
  rules: s.value.rules,
});
/** Today's AI workforce: what runs, what was done, who is doing what now and the notable missions. */
const todayOf = (s) => {
  const t = s.workforce?.today;
  if (!t) return { available: Boolean(s.workforce?.available), note: "The workforce roll-up is not available" };
  return { totals: t.totals, value: t.value, notable: (t.notable ?? []).map((n) => ({ what: n.sentence, mission: n.missionId, valueQar: n.valueQar ?? null })), doingNow: (t.byAgent ?? []).filter((a) => a.now).map((a) => ({ agent: a.name, now: a.now, mission: a.missionId ?? null })) };
};
const decisionOf = (d) => ({ decision: d.en, preparedBy: d.agent ? `${d.agent.name}, ${d.agent.title}` : null, recommendation: d.recommendation ?? null, facts: d.facts ?? [], mission: missionLine(d.mission), playbook: d.playbook?.id ?? null });
const saveOf = (x) => ({ client: x.name, health: x.score, tier: x.tierLabel, revenueAtRiskQar: x.revenueAtRiskQar, why: x.drivers.map((d) => `${d.label} (−${d.points})`), plan: x.plan?.points ?? [], goodwillQar: x.plan?.goodwillQar ?? 0, goodwillNeedsTheCeo: Boolean(x.plan?.needsCeo), accountManager: x.accountManager, savePlanMission: missionLine(x.mission) });
const growthItem = (o) => ({ id: o.id, client: o.clientShort, title: clip(o.title, 90), stage: o.stage, valueQar: o.valueQar, agentsActions: o.actions.map((a) => `${a.state === "done" ? "Done" : a.state === "now" ? "Now" : "Next"}: ${a.text}`), pursueMission: missionLine(o.mission) });

export const views = {
  executive: {
    dashboard: "executive",
    describe: "executive: the CEO's view of QNBN today: monthly recurring revenue and ARR, revenue by segment (UGN and government, operators, enterprise, private fibre networks, colocation, international GBI) against the plan and year to date, the pipeline and the agents' actions on the largest opportunities, R5/R6 and availability against the CRA targets with credits paid, major incidents and their reputational risk, NPS/CSAT and complaints, clients at risk with the agents' save plans, what the AI workforce delivered this month and today, the strategic programmes with RAG status, revenue assurance and the decisions waiting for the CEO today (each prepared by an agent), with today's morning brief",
    run: async (args, ctx) => {
      const s = await executiveSummary();
      const h = s.headline;
      const brief = cachedBrief("en") ?? ruleBrief(s, "en");
      const ref = cite(ctx, { label: "QNBN executive · the CEO's view", title: `QNBN today: ${qarShort(h.mrrQar)} a month, ARR ${qarShort(h.arrQar)}, ${h.ytdAttainmentPct}% of plan year to date`, detail: `${s.revenue.year} plan ${qarShort(h.fullYearPlanQar)}, forecast ${qarShort(h.forecastQar)} · R6 ${pct(h.r6)} · ${h.atRiskClients} clients at risk (${qarShort(h.revenueAtRiskQar)} a year) · ${h.programmesRed} programmes off track, ${h.programmesAmber} at risk` });
      return {
        output: {
          ref,
          ceo: s.ceo.name,
          headline: h,
          revenueBySegment: s.revenue.segments.map((x) => ({ segment: x.label, ytdQar: x.ytd, ytdPlanQar: x.ytdPlan, toPlanPct: x.variancePct, thisMonthQar: x.monthQar, fullYearPlanQar: x.fullYearPlan, forecastQar: x.forecast })),
          planRule: s.revenue.planRule,
          pipeline: { openOpportunities: s.pipeline.open, valueQar: s.pipeline.valueQar, weightedQar: s.pipeline.weightedQar, byStage: s.pipeline.byStage, closingIn90Days: s.pipeline.closing90, top: s.pipeline.top.map((o) => ({ id: o.id, client: o.clientShort, title: clip(o.title, 90), stage: o.stage, valueQar: o.valueQar })) },
          serviceLevels: { availability30DaysPct: s.service.availability30, ugnAvailability30DaysPct: s.service.availabilityUgn30, quarter: s.service.quarter.label, r5: s.service.quarter.r5, r6: s.service.quarter.r6, creditsPaidQar: s.service.quarter.creditsQar, reputationalRisk: s.service.reputationalRisk, liveNow: s.service.live },
          majorIncidents90Days: s.service.majors90.map((m) => ({ id: m.id, title: clip(m.title, 100), opened: m.openedAt, hours: m.durationH, servicesDown: m.servicesDown, clients: m.clients, ugnClients: m.ugnClients, risk: m.risk, creditsQar: m.creditsQar })),
          customers: { csat: s.customers.csat, nps: s.customers.nps, complaints: s.customers.complaints, clientHealth: s.customers.health },
          aiWorkforceValue90Days: { hoursReturned: s.aiValue.hoursReturned, staffValueQar: s.aiValue.staffValueQar, mttr: s.aiValue.mttr, creditsAvoidedQar: s.aiValue.creditsAvoidedQar, revenueProtectedQar: s.aiValue.revenueProtectedQar, totalQar: s.aiValue.totalQar, today: s.aiValue.today, rules: s.aiValue.rules },
          programmes: s.programmes.map((p) => ({ name: p.name, rag: p.rag, status: p.status, progressPct: p.progressPct, next: p.next?.label ?? null, risks: p.risks.slice(0, 3) })),
          revenueAssurance: s.assurance.totals,
          aiWorkforceThisMonth: monthOf(s),
          aiWorkforceToday: todayOf(s),
          decisionsToday: s.decisions.map(decisionOf),
          customersAtRiskAndSavePlans: s.saves.map(saveOf),
          growthTheAgentsAreWorking: s.growth.top.map(growthItem),
          askTheAiWorkforce: s.ask.map((a) => ({ playbook: a.id, label: a.label, what: a.describe, facts: a.facts })),
          morningBrief: { headline: brief.headline, bullets: brief.bullets.map((b) => b.text), source: brief.source },
        },
        rows: s.revenue.segments.length + s.programmes.length,
        visuals: visuals(
          kpiTiles("QNBN for the CEO", [
            { label: "Monthly recurring revenue", value: h.mrrQar, format: "qar", tone: "ai", hint: `ARR ${qarShort(h.arrQar)} · ${h.mrrGrowthPct >= 0 ? "+" : ""}${h.mrrGrowthPct}% in 12 months` },
            { label: "Year to date against plan", value: h.ytdAttainmentPct, format: "pct", tone: h.ytdAttainmentPct >= 100 ? "ok" : "warn", hint: `${qarShort(h.ytdQar)} of ${qarShort(h.ytdPlanQar)}` },
            { label: "R6 fault repair", value: h.r6, format: "ratio", tone: h.r6 >= SLA.frtTarget ? "ok" : "bad", hint: `target ${percentText(SLA.frtTarget)} within ${SLA.frtWorkingHours} working hours` },
            { label: "R5 supply", value: h.r5, format: "ratio", tone: h.r5 >= SLA.supplyTarget ? "ok" : "warn", hint: `target ${percentText(SLA.supplyTarget)} within ${SLA.supplyWorkingDays} working days` },
            { label: "Clients at risk", value: h.atRiskClients, tone: h.atRiskClients ? "bad" : "ok", hint: `${qarShort(h.revenueAtRiskQar)} a year at risk` },
            { label: `AI workforce value (${s.value.period.label})`, value: s.value.totals.valueQar, format: "qar", tone: "ai", hint: `${s.value.totals.hoursReturned} hours returned · ${s.value.totals.daysSaved} days saved on orders` },
          ]),
          barsOf("Revenue year to date by segment", s.revenue.segments.map((x) => [x.label, x.ytd]), { label: "Segment", value: "YtdQar", format: "qar" }),
          table("Revenue by segment against the plan", s.revenue.segments.map((x) => ({ Segment: x.label, YtdQar: x.ytd, PlanQar: x.ytdPlan, ToPlanPct: x.variancePct, ForecastQar: x.forecast })), { formats: { YtdQar: "qar", PlanQar: "qar", ForecastQar: "qar" } }),
          table("Strategic programmes", s.programmes.map((p) => ({ Programme: p.name, Rag: p.ragLabel, ProgressPct: p.progressPct, Next: clip(p.next?.label ?? "–", 90) }))),
        ),
        args: "CEO view",
      };
    },
  },

  ceo_workforce: {
    dashboard: "executive",
    describe: "ceo_workforce: what QNBN's AI workforce is doing and delivered, for the CEO: today's missions (running, completed, the notable ones and what each agent is doing now), the value delivered this month (revenue protected and recovered, credits avoided, days saved on orders, hours returned) with the work behind each figure and who did it (agents, people, partners, clients), the decisions the agents prepared for the CEO, the save plans for clients at risk, the growth the agents are working and what the CEO can hand them; search = a figure (credits, days, hours, protected, recovered) or a client",
    run: async (args, ctx) => {
      const s = await executiveSummary();
      const m = monthOf(s);
      const words = lower(args.search);
      const pick = words ? s.value.figures.find((f) => lower(`${f.key} ${f.label}`).includes(words)) : null;
      const client = words && !pick ? findClient(args.search) : null;
      const figures = pick ? [pick] : s.value.figures;
      const behind = figures.flatMap((f) => f.missions.map((x) => ({ Figure: f.label, What: clip(x.sentence, 120), Amount: UNIT[f.unit](x.amount), Who: clip(castLine(x.cast), 120) }))).filter((r) => !client || r.What.includes(client.short) || r.Who.includes(client.name));
      const t = s.workforce?.today;
      const ref = cite(ctx, { label: "QNBN AI workforce · for the CEO", title: `${m.period}: ${qarShort(s.value.totals.valueQar)} delivered by the AI workforce`, detail: `${qarShort(s.value.totals.revenueProtectedQar)} protected · ${qarShort(s.value.totals.revenueRecoveredQar)} recovered · ${qarShort(s.value.totals.creditsAvoidedQar)} of credits avoided · ${s.value.totals.daysSaved} days saved on orders · ${s.value.totals.hoursReturned} hours returned${t?.totals ? ` · today ${t.totals.running ?? 0} running, ${t.totals.completed ?? 0} completed` : ""}` });
      return {
        output: { ref, thisMonth: pick ? { ...m, figures: m.figures.filter((f) => f.figure === pick.label) } : m, today: todayOf(s), decisions: s.decisions.map(decisionOf), savePlans: s.saves.map(saveOf), growth: s.growth.top.map(growthItem), playbooks: s.ask.map((a) => ({ playbook: a.id, label: a.label, what: a.describe, facts: a.facts })) },
        rows: behind.length,
        visuals: visuals(
          kpiTiles(`AI workforce, ${m.period}`, [
            { label: "Revenue protected", value: s.value.totals.revenueProtectedQar, format: "qar", tone: "ai" },
            { label: "Revenue recovered", value: s.value.totals.revenueRecoveredQar, format: "qar", tone: "ok" },
            { label: "Credits avoided", value: s.value.totals.creditsAvoidedQar, format: "qar", tone: "ok" },
            { label: "Days saved on orders", value: s.value.totals.daysSaved, tone: "info" },
            { label: "Hours returned", value: s.value.totals.hoursReturned, tone: "info", hint: `${qarShort(s.value.totals.staffValueQar)} of staff time` },
            ...(t?.totals ? [{ label: "Missions today", value: (t.totals.running ?? 0) + (t.totals.completed ?? 0), tone: "ai", hint: `${t.totals.running ?? 0} running · ${t.totals.needsAttention ?? 0} need attention` }] : []),
          ]),
          barsOf("Value delivered this month (QAR)", s.value.figures.filter((f) => f.unit === "qar").map((f) => [f.label, f.value]), { label: "Figure", value: "Qar", format: "qar", sort: false }),
          table("The work behind the figures", behind.slice(0, 25)),
          table("Decisions the agents prepared", s.decisions.map((d) => ({ Decision: clip(d.en, 100), PreparedBy: d.agent?.name ?? "–", Recommendation: clip(d.recommendation ?? "–", 120), Mission: clip(d.mission?.statusText ?? "–", 80) }))),
        ),
        args: pick ? pick.label : client ? client.short : "this month and today",
      };
    },
  },

  client_health: {
    dashboard: "executive",
    describe: "client_health: every QNBN client's health score (0-100) with its drivers (availability against its SLA, outages and repair-time breaches, credits, complaints, disputes, overdue invoices, renewal, growth, review scores), its tier (healthy, watch, at risk), revenue at risk, recommended actions in plain words and upsell signals; one client with client, a tier with status (at risk, watch, healthy), a sector or name with search",
    run: async (args, ctx) => {
      if (args.client) {
        const c = findClient(args.client);
        if (!c) return { error: `No QNBN client matches “${clip(args.client, 40)}”. Try its short name (e.g. Vodafone, MoPH, HMC).` };
        const x = clientHealth({ client: c }).client;
        const ref = cite(ctx, { label: `QNBN client health · ${x.name}`, title: `${x.name}: health ${x.score} of 100 (${x.tierLabel})`, detail: `${qarShort(x.arrQar)} a year · ${qarShort(x.revenueAtRiskQar)} at risk · ${x.drivers.filter((d) => d.points > 0).slice(0, 3).map((d) => `${d.label} −${d.points}`).join(" · ") || "no points lost"}` });
        return {
          output: { ref, client: { name: x.name, sector: x.sector, segment: x.segmentLabel, sla: x.slaLabel, accountManager: x.accountManager, score: x.score, tier: x.tierLabel, arrQar: x.arrQar, revenueAtRiskQar: x.revenueAtRiskQar }, drivers: x.drivers.map((d) => ({ driver: d.label, pointsLost: d.points, of: d.max, why: d.detail })), bonus: x.bonus, actions: x.actions.map((a) => a.text), upsell: x.upsell.map((u) => ({ signal: u.text, valueQar: u.valueQar })), figures: x.kpis, renewal: x.renewal },
          rows: x.drivers.length,
          visuals: visuals(
            kpiTiles(`${x.short}: client health`, [
              { label: "Health score", value: x.score, of: 100, tone: x.tier === "healthy" ? "ok" : x.tier === "watch" ? "warn" : "bad", hint: x.tierLabel },
              { label: "Annual revenue", value: x.arrQar, format: "qar", tone: "info" },
              { label: "Revenue at risk", value: x.revenueAtRiskQar, format: "qar", tone: x.revenueAtRiskQar ? "bad" : "ok" },
              { label: "Availability (30 days)", value: x.kpis.availability30, format: "pct", tone: x.kpis.availability30 >= x.kpis.availabilityTarget ? "ok" : "warn", hint: `objective ${x.kpis.availabilityTarget}%` },
              { label: "Open complaints", value: x.kpis.complaintsOpen, tone: x.kpis.complaintsOpen ? "warn" : "ok" },
              { label: "CSAT", value: x.kpis.csat ?? "–", tone: x.kpis.csat != null && x.kpis.csat < 4 ? "bad" : "ok", hint: x.kpis.csatPeriod ? `${x.kpis.csatPeriod} review` : null },
            ]),
            barsOf(`${x.short}: points lost by driver`, x.drivers.filter((d) => d.points > 0).map((d) => [d.label, d.points]), { label: "Driver", value: "Points", format: "num1" }),
            table(`${x.short}: what to do`, x.actions.map((a) => ({ Action: a.text }))),
          ),
          args: x.name,
        };
      }
      const all = clientHealth();
      const tier = TIERS[lower(args.status)] ?? null;
      const words = lower(args.search);
      const list = all.clients.filter((c) => (!tier || c.tier === tier) && (!words || lower(`${c.name} ${c.short} ${c.sector} ${c.segmentLabel}`).includes(words)));
      const t = all.totals;
      const ref = cite(ctx, { label: "QNBN client health", title: `${t.atRisk} clients at risk, ${t.watch} to watch, ${t.healthy} healthy`, detail: `${qarShort(t.revenueAtRiskQar)} of annual revenue at risk · revenue-weighted health ${t.weightedScore} · ${t.renewalsWithin6Months} renewal decisions within 6 months` });
      const items = list.slice(0, 25).map((c) => ({ client: c.name, short: c.short, score: c.score, tier: c.tierLabel, sector: c.sector, arrQar: c.arrQar, revenueAtRiskQar: c.revenueAtRiskQar, topDrivers: c.drivers.filter((d) => d.points > 0).slice(0, 3).map((d) => `${d.label} (−${d.points})`), action: c.actions[0]?.text ?? null, upsell: c.upsell[0]?.text ?? null }));
      return {
        output: { ref, totals: t, rules: { tiers: all.rules.tiers, exposure: all.rules.note }, shown: items.length, clients: items },
        rows: list.length,
        visuals: visuals(
          kpiTiles("Client health", [
            { label: "At risk", value: t.atRisk, of: t.clients, tone: t.atRisk ? "bad" : "ok" },
            { label: "Watch", value: t.watch, of: t.clients, tone: t.watch ? "warn" : "ok" },
            { label: "Healthy", value: t.healthy, of: t.clients, tone: "ok" },
            { label: "Revenue at risk", value: t.revenueAtRiskQar, format: "qar", tone: t.revenueAtRiskQar ? "bad" : "ok" },
            { label: "Weighted health", value: t.weightedScore, format: "num1", tone: "info", hint: "by annual revenue" },
            { label: "Upsell signals", value: t.upsellQar, format: "qar", tone: "ai", hint: "a month, diverse routes and capacity" },
          ]),
          barsOf("Lowest client health", list.slice(0, 10).map((c) => [c.short, c.score]), { label: "Client", value: "Score", sort: false }),
          table("Client health", items.map((c) => ({ Client: c.short, Score: c.score, Tier: c.tier, RevenueAtRiskQar: c.revenueAtRiskQar, Action: clip(c.action ?? "–", 90) })), { formats: { RevenueAtRiskQar: "qar" } }),
        ),
        args: [tier ? args.status : null, words || null].filter(Boolean).join(" · ") || "all clients",
      };
    },
  },

  revenue_assurance: {
    dashboard: "executive",
    describe: "revenue_assurance: QNBN's revenue assurance findings, each with its evidence, QAR and owner (services live but not billed, billing after a service ceased, charges off the published tariff, avoidable service credits, damage claims not raised for third-party cuts, renewals past or at their notice date, late-payment charges not applied), the totals found, open, in recovery and recovered this year; id = one finding (RA-…), status = open, in recovery or recovered, search = a client or a type",
    run: async (args, ctx) => {
      const r = revenueAssurance();
      if (args.id) {
        const f = r.findings.find((x) => lower(x.id) === lower(args.id));
        if (!f) return { error: `No revenue assurance finding ${clip(args.id, 30)}.` };
        const ref = cite(ctx, { label: `QNBN revenue assurance · ${f.id}`, title: `${f.id} · ${f.typeLabel} · ${qar(f.amountQar)}`, detail: `${clip(f.title, 120)} · ${f.statusLabel} · owner ${f.owner.team}` });
        return { output: { ref, finding: { id: f.id, type: f.typeLabel, client: f.clientName, title: f.title, amountQar: f.amountQar, basis: f.basis, status: f.statusLabel, owner: f.owner, action: f.action, evidence: f.evidence, recovery: f.recovery } }, rows: 1, visuals: visuals(table(`${f.id}: evidence`, f.evidence.map((e) => ({ Evidence: e })))), args: f.id };
      }
      const status = lower(args.status);
      const wanted = status.includes("recover") && !status.includes("in") ? "recovered" : status.includes("in") ? "in_recovery" : status === "open" ? "open" : null;
      const words = lower(args.search);
      const list = r.findings.filter((f) => (!wanted || f.status === wanted) && (!words || lower(`${f.clientName} ${f.clientShort} ${f.typeLabel} ${f.type} ${f.title}`).includes(words)));
      const t = r.totals;
      const ref = cite(ctx, { label: "QNBN revenue assurance", title: `${qar(t.foundQar)} found in ${t.findings} findings`, detail: `${qar(t.openQar)} open · ${qar(t.inRecoveryQar)} in recovery · ${qar(r.recoveredThisYear.totalQar)} recovered this year (damage claims, late-payment charges, findings)` });
      const items = list.slice(0, 25).map((f) => ({ id: f.id, type: f.typeLabel, client: f.clientShort, title: clip(f.title, 120), amountQar: f.amountQar, status: f.statusLabel, owner: f.owner.team, action: clip(f.action, 140) }));
      return {
        output: { ref, totals: t, recoveredThisYear: r.recoveredThisYear, byType: r.byType.map(({ rule, ...x }) => x), shown: items.length, findings: items },
        rows: list.length,
        visuals: visuals(
          kpiTiles("Revenue assurance", [
            { label: "Found", value: t.foundQar, format: "qar", tone: "warn", hint: `${t.findings} findings` },
            { label: "Open", value: t.openQar, format: "qar", tone: t.open ? "bad" : "ok", hint: `${t.open} findings` },
            { label: "In recovery", value: t.inRecoveryQar, format: "qar", tone: "info", hint: `${t.inRecovery} findings` },
            { label: "Recovered this year", value: r.recoveredThisYear.totalQar, format: "qar", tone: "ok" },
          ]),
          donutOf("Found by type", r.byType.map((x) => [x.label, x.amountQar]), { label: "Type", value: "Qar", format: "qar" }),
          table("Revenue assurance findings", items.map((f) => ({ Finding: f.id, Type: f.type, Client: f.client ?? "–", AmountQar: f.amountQar, Status: f.status, Owner: f.owner })), { formats: { AmountQar: "qar" } }),
        ),
        args: [wanted ? args.status : null, words || null].filter(Boolean).join(" · ") || "all findings",
      };
    },
  },
};
