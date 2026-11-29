// The CEO's view of QNBN, for Eng. Ahmad Mohamed Al-Kuwari: the business as the AI workforce runs it. Monthly recurring
// revenue and ARR; revenue by segment (the UGN and government, the operators' wholesale, enterprise, private fibre
// networks, colocation, international through GBI) month by month against the plan and year to date; the pipeline and
// the agents' actions on the largest opportunities; service performance against the CRA's targets and the reputational
// risk of the major incidents; the clients (reviews, complaints, client health) and the agents' save plans for those at
// risk; what the AI workforce delivered this month and the work behind each figure; the strategic programmes with their
// RAG status; revenue assurance; and the decisions waiting for him today, each prepared by an agent. Every figure is read
// from QNBN's live records (server/qnbn.js), the live network twin and the missions the console runs; the plan is a
// deterministic budget set from last December's revenue. The morning brief (5 to 7 bullets, English or Arabic) is
// written by the AI from executiveSummary() with a rules-based brief of the same shape when the AI is not there, and
// kept for the day in data/noc-executive.json.
import { EventEmitter } from "node:events";
import { chatJson } from "../azure.js";
import { config } from "../config.js";
import { TELECOM } from "../industry-telecom.js";
import { networkTwin } from "../network-twin.js";
import { qnbn } from "../qnbn.js";
import { CLIENTS, DAY, dohaDay, H, hash, ORDER_STAGES, round, seeded, SLA } from "../qnbn-data.js";
import { readJson, writeQueue } from "../store.js";
import { nocFile } from "./files.js";
import { clientFacts, clientHealth, clientSegment, dayText, qarShort, qarText, SEGMENT_LABEL, SEGMENTS, segmentOf, snapshot } from "./client-health.js";
import { recover as recoverFinding, revenueAssurance } from "./revenue-assurance.js";
import { savePlanOf } from "./executive-playbooks.js";
import { accountManagerOf } from "../qnbn-commercial.js";
import { agentOf, castOf, CEO_PLAYBOOKS, customerOf, followCeoMissions, growthActions, kamContactOf, liveWorkforce, missionBrief, missionFor, ninetyDayRules, personOf, playbookCard, valueThisMonth, waitsOnCeo } from "./executive-workforce.js";

const table = (entries) => Object.assign(Object.create(null), Object.fromEntries(entries));
const CLIENT = table(CLIENTS.map((c) => [c.id, c]));
const sum = (list, key) => list.reduce((s, x) => s + (Number(typeof key === "function" ? key(x) : x[key]) || 0), 0);
const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));
const clip = (text, max) => {
  const flat = String(text ?? "").replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
};
const plural = (n, word, many = `${word}s`) => `${Number(n).toLocaleString("en-US")} ${n === 1 ? word : many}`;
const pct = (v, digits = 1) => (v == null ? "–" : `${round(v * 100, digits)}%`);
const iso = (t) => (t == null || !Number.isFinite(t) ? null : new Date(t).toISOString());
const OFFSET = 3 * H;
const dohaParts = (t) => {
  const d = new Date(t + OFFSET);
  return { y: d.getUTCFullYear(), m: d.getUTCMonth(), day: d.getUTCDate(), weekday: d.getUTCDay() };
};
/** Doha midnight on the given day of a month (months may run past 11 or below 0). */
const dohaDate = (y, m, day = 1) => Date.UTC(y, m, day) - OFFSET;

export const CEO = { name: "Eng. Ahmad Mohamed Al-Kuwari", short: "Eng. Ahmad", title: "Chief Executive Officer", ar: "المهندس أحمد محمد الكواري", shortAr: "المهندس أحمد", titleAr: "الرئيس التنفيذي" };

// ---------- Arabic, for the brief ----------
export const CLIENT_AR = {
  "ACC-OOREDOO": "أوريدو",
  "ACC-VODAFONE": "فودافون قطر",
  "ACC-MOI": "وزارة الداخلية",
  "ACC-MOFA": "وزارة الخارجية",
  "ACC-MCIT": "وزارة الاتصالات وتكنولوجيا المعلومات",
  "ACC-DIWAN": "الديوان الأميري",
  "ACC-CRA": "هيئة تنظيم الاتصالات",
  "ACC-MME": "وزارة البلدية",
  "ACC-MOEHE": "وزارة التربية والتعليم والتعليم العالي",
  "ACC-MOPH": "وزارة الصحة العامة",
  "ACC-HMC": "مؤسسة حمد الطبية",
  "ACC-PWA": "هيئة الأشغال العامة (أشغال)",
  "ACC-ISF": "قوة الأمن الداخلي",
  "ACC-QAG": "الحرس الأميري",
  "ACC-GN": "الشبكة الحكومية",
  "ACC-SC": "اللجنة العليا للمشاريع والإرث",
  "ACC-SJC": "المجلس الأعلى للقضاء",
  "ACC-NCSA": "الوكالة الوطنية للأمن السيبراني",
  "ACC-GAC": "الهيئة العامة للجمارك",
  "ACC-QM": "متاحف قطر",
  "ACC-QE": "قطر للطاقة",
  "ACC-QG": "قطر غاز",
  "ACC-MCD": "ماكدرموت",
  "ACC-TOTAL": "توتال إنرجيز",
  "ACC-SAIPEM": "سايبم",
  "ACC-DUKHAN": "بنك دخان",
  "ACC-QIIB": "بنك قطر الدولي الإسلامي",
  "ACC-TGS": "مجموعة للأوراق المالية",
  "ACC-ARTV": "قناة الريان",
  "ACC-BEIN": "بي إن سبورتس",
  "ACC-ALKASS": "قنوات الكأس الرياضية",
  "ACC-MSHEIREB": "مشيرب العقارية",
  "ACC-AKH": "أسباير كتارا للضيافة",
  "ACC-JAIDAH": "شركة الجيدة للسيارات والتجارة",
  "ACC-QCHEH": "QCHEH",
  "ACC-MSFT": "مايكروسوفت",
  "ACC-GOOGLE": "جوجل",
  "ACC-ESHAILSAT": "سهيل سات",
  "ACC-GBI": "جلف بريدج إنترناشيونال",
  "ACC-GSMA": "المؤتمر العالمي للجوال في الدوحة",
  "ACC-HIA": "مطار حمد الدولي",
  "ACC-QF": "مؤسسة قطر",
  "ACC-QSTP": "واحة قطر للعلوم والتكنولوجيا",
  "ACC-ASPIRE": "مؤسسة أسباير زون",
  "ACC-KAHRAMAA": "كهرماء",
};
export const SEGMENT_AR = { ugn: "الشبكة الحكومية الموحدة والجهات الحكومية", operators: "المشغلون (خدمات الجملة)", private: "شبكات الألياف الخاصة", enterprise: "قطاع الأعمال", colocation: "الاستضافة في المقاسم", international: "الدولي (GBI)" };
const MONTH_EN = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const MONTH_EN_LONG = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const MONTH_AR = ["يناير", "فبراير", "مارس", "أبريل", "مايو", "يونيو", "يوليو", "أغسطس", "سبتمبر", "أكتوبر", "نوفمبر", "ديسمبر"];
const WEEKDAY_EN = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const WEEKDAY_AR = ["الأحد", "الاثنين", "الثلاثاء", "الأربعاء", "الخميس", "الجمعة", "السبت"];
const nameAr = (id) => CLIENT_AR[id] ?? CLIENT[id]?.short ?? id;
const dayAr = (t) => {
  if (t == null) return "–";
  const p = dohaParts(t);
  return `${p.day} ${MONTH_AR[p.m]} ${p.y}`;
};
/** QAR in Arabic, numbers as digits: 4.2 مليون ريال قطري, 386 ألف ريال قطري, 9,400 ريال قطري. */
export const qarAr = (n) => {
  const v = Math.round(n ?? 0);
  const a = Math.abs(v);
  if (a >= 1e6) return `${(v / 1e6).toFixed(a >= 1e8 ? 0 : 1)} مليون ريال قطري`;
  if (a >= 1e5) return `${Math.round(v / 1000)} ألف ريال قطري`;
  return `${v.toLocaleString("en-US")} ريال قطري`;
};
const listAr = (items) => (items.length <= 1 ? items.join("") : `${items.slice(0, -1).join("، ")} و${items.at(-1)}`);
const listEn = (items) => (items.length <= 1 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`);

// ---------- the plan: a deterministic budget ----------
/**
 * The year's plan by segment: last December's revenue grown evenly through the year at each segment's target, with a
 * planned capacity sale for GBI from June, phased by month (a seeded ±0.6%). The same every time for the same records.
 */
export const PLAN = {
  growth: { ugn: 0.08, operators: 0.09, private: 0.07, enterprise: 0.1, colocation: 0.12, international: 0.12 },
  steps: { international: [{ fromMonth: 5, qar: 300_000, label: "GBI subsea capacity sale (100G waves to Doha)" }] },
  note: "Last December's revenue by segment grown evenly to each segment's target for the year (UGN 8%, operators 9%, private networks 7%, enterprise 10%, colocation 12%, international 12% plus the planned GBI capacity sale from June), phased by month.",
};

/** Revenue billed in a month (Doha), by segment: monthly charges live on the 15th, set-up charges in the month, less credits. */
function monthRevenue(d, y, m) {
  const first = dohaDate(y, m, 1);
  const next = dohaDate(y, m + 1, 1);
  const mid = first + 14 * DAY;
  const out = Object.fromEntries(SEGMENTS.map((s) => [s.id, 0]));
  const svc = table(d.services.map((s) => [s.id, s]));
  for (const s of d.services) {
    const seg = segmentOf(s);
    if (s.activatedAt != null && s.activatedAt <= mid && (s.ceasedAt == null || s.ceasedAt > mid)) out[seg] += s.mrc;
    if (s.activatedAt != null && s.activatedAt >= first && s.activatedAt < next) out[seg] += s.nrc;
  }
  for (const t of d.tickets) if (t.creditQar && t.openedAt >= first && t.openedAt < next) out[svc[t.service] ? segmentOf(svc[t.service]) : clientSegment(t.client)] -= t.creditQar;
  return out;
}

function planFor(base, segId, y, m) {
  const g = PLAN.growth[segId] ?? 0.08;
  const phase = (seeded(hash(`plan:${segId}:${y}-${m}`))() - 0.5) * 0.012;
  const steps = sum((PLAN.steps[segId] ?? []).filter((s) => m >= s.fromMonth), "qar");
  return round((base * (1 + g) ** ((m + 1) / 12) + steps) * (1 + phase));
}

/** Revenue by segment, month by month this year, against the plan; year to date, the full-year plan and forecast. */
export function revenueBySegment(d) {
  const now = dohaParts(d.now);
  const base = monthRevenue(d, now.y - 1, 11);
  const months = [];
  for (let m = 0; m < 12; m++) {
    const future = m > now.m;
    const actual = future ? null : monthRevenue(d, now.y, m);
    const plan = Object.fromEntries(SEGMENTS.map((s) => [s.id, planFor(base[s.id], s.id, now.y, m)]));
    months.push({ month: `${now.y}-${String(m + 1).padStart(2, "0")}`, label: MONTH_EN[m], labelAr: MONTH_AR[m], current: m === now.m, future, actual: actual ? Object.fromEntries(Object.entries(actual).map(([k, v]) => [k, round(v)])) : null, plan, actualTotal: actual ? round(sum(Object.values(actual), (v) => v)) : null, planTotal: round(sum(Object.values(plan), (v) => v)) });
  }
  const done = months.filter((x) => !x.future);
  const last = done.at(-1);
  const remaining = 12 - done.length;
  const segments = SEGMENTS.map((s) => {
    const ytd = round(sum(done, (x) => x.actual[s.id]));
    const ytdPlan = round(sum(done, (x) => x.plan[s.id]));
    const fullYearPlan = round(sum(months, (x) => x.plan[s.id]));
    const forecast = round(ytd + remaining * (last?.actual[s.id] ?? 0));
    const yearAgo = base[s.id];
    return { id: s.id, label: s.label, labelAr: SEGMENT_AR[s.id], detail: s.detail, ytd, ytdPlan, variancePct: ytdPlan ? round(((ytd - ytdPlan) / ytdPlan) * 100, 1) : null, monthQar: round(last?.actual[s.id] ?? 0), monthPlanQar: round(last?.plan[s.id] ?? 0), fullYearPlan, forecast, forecastVsPlanPct: fullYearPlan ? round(((forecast - fullYearPlan) / fullYearPlan) * 100, 1) : null, growthSinceDecemberPct: yearAgo ? round((((last?.actual[s.id] ?? 0) - yearAgo) / yearAgo) * 100, 1) : null, growthTargetPct: round((PLAN.growth[s.id] ?? 0) * 100, 1) };
  });
  const ytd = round(sum(segments, "ytd"));
  const ytdPlan = round(sum(segments, "ytdPlan"));
  const fullYearPlan = round(sum(segments, "fullYearPlan"));
  const forecast = round(sum(segments, "forecast"));
  return {
    year: now.y,
    monthsToDate: done.length,
    months,
    segments,
    ytd: { actualQar: ytd, planQar: ytdPlan, variancePct: ytdPlan ? round(((ytd - ytdPlan) / ytdPlan) * 100, 1) : null, attainmentPct: ytdPlan ? round((ytd / ytdPlan) * 100, 1) : null },
    fullYear: { planQar: fullYearPlan, forecastQar: forecast, variancePct: fullYearPlan ? round(((forecast - fullYearPlan) / fullYearPlan) * 100, 1) : null },
    december: { label: `December ${now.y - 1}`, baseQar: round(sum(Object.values(base), (v) => v)) },
    planRule: PLAN.note,
  };
}

// ---------- the pipeline ----------
const OPEN_STAGES = ["Qualify", "Develop", "Propose", "Negotiate"];
/** The sales pipeline in QNBN's records: open opportunities by stage and segment, weighted, closing soon, the largest. */
export function pipelineOf(d) {
  const all = d.opportunities;
  const open = all.filter((o) => OPEN_STAGES.includes(o.stage));
  const won = all.filter((o) => o.stage === "Won");
  const item = (o) => ({ id: o.id, client: o.client, clientShort: CLIENT[o.client]?.short ?? o.client, title: o.title, product: o.product, stage: o.stage, probability: o.probability, valueQar: round(o.value), weightedQar: round(o.value * o.probability), mrcQar: round(o.mrc), closeAt: iso(o.closeAt), segment: clientSegment(o.client), source: o.source });
  const soon = open.filter((o) => o.closeAt != null && o.closeAt <= d.now + 90 * DAY);
  return {
    open: open.length,
    valueQar: round(sum(open, "value")),
    weightedQar: round(sum(open, (o) => o.value * o.probability)),
    newMrcQar: round(sum(open, "mrc")),
    byStage: OPEN_STAGES.map((stage) => {
      const list = open.filter((o) => o.stage === stage);
      return { stage, count: list.length, valueQar: round(sum(list, "value")), weightedQar: round(sum(list, (o) => o.value * o.probability)), probability: list[0]?.probability ?? null };
    }),
    bySegment: SEGMENTS.filter((s) => s.id !== "colocation").map((s) => {
      const list = open.filter((o) => clientSegment(o.client) === s.id);
      return { id: s.id, label: s.label, count: list.length, valueQar: round(sum(list, "value")), weightedQar: round(sum(list, (o) => o.value * o.probability)) };
    }),
    closing90: { count: soon.length, valueQar: round(sum(soon, "value")), weightedQar: round(sum(soon, (o) => o.value * o.probability)) },
    won: { count: won.length, valueQar: round(sum(won, "value")) },
    top: open.slice().sort((a, b) => b.value * b.probability - a.value * a.probability).slice(0, 6).map(item),
    rule: "First-year value of each opportunity (12 months of the monthly charge plus set-up), weighted by its stage's probability: qualify 20%, develop 40%, propose 60%, negotiate 80%.",
  };
}

// ---------- service performance ----------
function quarterOf(t) {
  const p = dohaParts(t);
  const q = Math.floor(p.m / 3);
  return { label: `Q${q + 1} ${p.y}`, from: dohaDate(p.y, q * 3, 1) };
}
/** Availability, R5 and R6 against the CRA's targets, credits this quarter, major incidents in 90 days and their reputational risk. */
export function servicePerformance(d, { records, twin }) {
  const now = d.now;
  const o = records.overview();
  const q = quarterOf(now);
  const qos = records.qos({ from: q.from, to: now });
  const ugnClients = new Set(CLIENTS.filter((c) => clientSegment(c) === "ugn").map((c) => c.id));
  const summaries = Object.values(d.clients);
  const ugn = summaries.filter((c) => ugnClients.has(c.id));
  const ugnMrc = sum(ugn, "mrcQar");
  const ticketsOf = (id) => d.tickets.filter((t) => t.incident === id);
  const majors = d.incidents
    .filter((i) => i.openedAt >= now - 90 * DAY)
    .sort((a, b) => b.openedAt - a.openedAt)
    .map((i) => {
      const kids = ticketsOf(i.id).filter((t) => t.outage);
      const ugnHit = kids.filter((t) => ugnClients.has(t.client)).map((t) => t.client);
      const critical = kids.filter((t) => t.priority === "P1").length;
      const risk = (ugnHit.length && critical) || i.servicesDown >= 100 ? "high" : ugnHit.length || critical || i.servicesDown >= 30 ? "medium" : "low";
      return { id: i.id, title: i.title, openedAt: iso(i.openedAt), restoredAt: iso(i.restoredAt), durationH: i.durationH, status: i.status, segment: i.segment, cause: i.causeLabel ?? i.cause, servicesDown: i.servicesDown, servicesRerouted: i.servicesRerouted, clients: i.clients, ugnClients: [...new Set(ugnHit)].map((id) => CLIENT[id]?.short ?? id), criticalTickets: critical, creditsQar: round(i.creditsQar), cellsAffected: i.cellsAffected, homesAffected: i.homesAffected, risk, permit: i.permit };
    });
  const t = twin?.summary?.() ?? null;
  const liveIncidents = (t?.incidents ?? []).filter((x) => x.status !== "resolved");
  const impact = t?.impact ?? { down: 0, rerouted: 0, criticalDown: 0, creditsAtRiskQar: 0, clients: [] };
  const liveUgn = (impact.clients ?? []).filter((c) => ugnClients.has(CLIENTS.find((x) => x.name === c.client || x.short === c.client)?.id));
  const liveRisk = !liveIncidents.length ? null : impact.criticalDown || liveUgn.some((c) => c.down) ? "high" : impact.down ? "medium" : "low";
  const worst = majors.find((m) => m.risk === "high") ?? majors[0] ?? null;
  return {
    availability30: o.availability30,
    availabilityUgn30: ugnMrc ? round(sum(ugn, (c) => (c.availability30 ?? 100) * c.mrcQar) / ugnMrc, 3) : null,
    quarter: {
      label: q.label,
      from: iso(q.from),
      r5: { value: qos.r5.value, target: qos.r5.target, orders: qos.r5.orders, late: qos.r5.late, met: qos.r5.value == null ? null : qos.r5.value >= qos.r5.target, rule: qos.r5.rule },
      r6: { value: qos.r6.value, target: qos.r6.target, value48: qos.r6.value2, target48: qos.r6.target2, faults: qos.r6.faults, met: qos.r6.value == null ? null : qos.r6.value >= qos.r6.target, rule: qos.r6.rule },
      creditsQar: round(qos.contractual.creditsQar),
      breaches: qos.contractual.breaches,
      compensationDays: qos.contractual.compensationDays,
      availability: qos.availability,
    },
    tickets: { open: o.tickets.open, p1: o.tickets.byPriority?.P1 ?? 0, p2: o.tickets.byPriority?.P2 ?? 0 },
    majors90: majors,
    majorsCount: majors.length,
    reputationalRisk: liveRisk ?? (majors.some((m) => m.risk === "high" && Date.parse(m.openedAt) >= now - 30 * DAY) ? "high" : majors.some((m) => m.risk !== "low") ? "medium" : "low"),
    worstMajor: worst,
    live: { incidents: liveIncidents.map((x) => ({ id: x.id, kind: x.kind, title: x.title, target: x.target, clock: x.clock, missionId: x.missionId ?? null })), down: impact.down ?? 0, rerouted: impact.rerouted ?? 0, criticalDown: impact.criticalDown ?? 0, creditsAtRiskQar: impact.creditsAtRiskQar ?? 0, cellsOffAir: impact.cellsOffAir ?? impact.cells?.down ?? 0, risk: liveRisk },
    permitsActive: o.permits?.active ?? 0,
    permitsHighRisk: o.permits?.highRisk ?? 0,
    targets: { r5: `${round(SLA.supplyTarget * 100)}% within ${SLA.supplyWorkingDays} working days`, r6: `${round(SLA.frtTarget * 100)}% within ${SLA.frtWorkingHours} working hours, ${round(SLA.frtTarget2 * 100)}% within ${SLA.frtWorkingHours2}`, source: SLA.source },
  };
}

// ---------- the clients ----------
/** What the clients said at their service reviews, their complaints, and client health. */
export function customersOf(d, { records, health }) {
  const now = d.now;
  const latest = (pick) => {
    const out = new Map();
    for (const r of d.reviews.filter((x) => x.status === "Held" && x.heldAt <= now && pick(x) != null).sort((a, b) => b.heldAt - a.heldAt)) if (!out.has(r.client)) out.set(r.client, r);
    return [...out.values()];
  };
  const csat = latest((r) => r.csat);
  const nps = latest((r) => (r.heldAt >= now - 200 * DAY ? r.nps : null));
  const stats = records.complaintStats({ days: 90 });
  const open = d.complaints.filter((c) => c.open);
  const t = health.totals;
  return {
    csat: csat.length ? round(sum(csat, "csat") / csat.length, 2) : null,
    nps: nps.length ? Math.round(sum(nps, "nps") / nps.length) : null,
    reviews: csat.length,
    lowestCsat: csat.sort((a, b) => a.csat - b.csat).slice(0, 4).map((r) => ({ client: r.client, short: CLIENT[r.client]?.short ?? r.client, csat: r.csat, period: r.period, review: r.id })),
    complaints: { open: open.length, escalated: open.filter((c) => c.escalation > 0).length, toChiefExecutives: open.filter((c) => c.escalation >= 2).length, overdue: open.filter((c) => c.overdue).length, last90: stats.total, last7: stats.last7Days, ackWithin1WorkingDay: stats.ackWithin1WorkingDay, resolvedWithin10WorkingDays: stats.resolvedWithin10WorkingDays, csat: stats.csat, byClient: stats.byClient.slice(0, 5) },
    health: { healthy: t.healthy, watch: t.watch, atRisk: t.atRisk, revenueAtRiskQar: t.revenueAtRiskQar, weightedScore: t.weightedScore, renewalsWithin6Months: t.renewalsWithin6Months, upsellQar: t.upsellQar, atRiskClients: health.clients.filter((c) => c.tier !== "healthy").sort((a, b) => b.revenueAtRiskQar - a.revenueAtRiskQar || a.score - b.score).slice(0, 6).map((c) => ({ id: c.id, short: c.short, name: c.name, score: c.score, tier: c.tier, tierLabel: c.tierLabel, revenueAtRiskQar: c.revenueAtRiskQar, topDriver: c.drivers[0]?.label ?? null, action: c.actions[0]?.text ?? null })) },
  };
}

// ---------- the AI workforce's value ----------
async function defaultLiveValue() {
  try {
    const { todayLedger } = await import("../value.js");
    const t = todayLedger();
    return { totalQar: Math.round(t.total ?? 0), items: t.items?.length ?? 0, staffMinutes: t.staffMinutes ?? 0, aiCostQar: Math.round(t.aiCost ?? 0) };
  } catch {
    return null;
  }
}
let liveSource = defaultLiveValue;
/** Where today's value comes from (the app's value ledger); the tests set null so nothing else is loaded. */
export const useLiveValue = (fn) => void (liveSource = fn);
/**
 * What the AI workforce's work was worth over 90 days: hours returned, MTTR, credits avoided and revenue protected,
 * valued by the CEO's 90-day rules as saved now (ninetyDayRules: Admin › AI value & ROI).
 */
export function aiValueOf(d, assurance, today = null) {
  const now = d.now;
  const since = now - 90 * DAY;
  const R = ninetyDayRules();
  const majors = d.incidents.filter((i) => i.restoredAt != null && i.restoredAt >= since && i.restoredAt <= now);
  const faults = d.tickets.filter((t) => !t.incident && ["P1", "P2"].includes(t.priority) && t.status === "resolved" && t.restoredAt >= since && t.restoredAt <= now);
  const orders = d.orders.filter((o) => o.status === "completed" && o.rfsAt != null && o.rfsAt >= since && o.rfsAt <= now);
  const minutes = sum(majors, (i) => R.minutes.majorBase + R.minutes.majorPerClient * (i.clients ?? 0)) + faults.length * R.minutes.fault + sum(orders, (o) => (o.rfsBuilding ? R.minutes.orderReady : R.minutes.orderBuild));
  const repairs = d.tickets.filter((t) => t.outage && !t.excused && t.status === "resolved" && ["P1", "P2"].includes(t.priority) && t.restoredAt != null);
  const mean = (list) => (list.length ? round(sum(list, (t) => (t.restoredAt - t.openedAt) / H) / list.length, 2) : null);
  const recent = repairs.filter((t) => t.openedAt >= now - 45 * DAY && t.openedAt < now);
  const before = repairs.filter((t) => t.openedAt >= now - 90 * DAY && t.openedAt < now - 45 * DAY);
  const mttrNow = mean(recent);
  const mttrBefore = mean(before);
  const creditsAvoided = round(sum(majors, (i) => Math.max(0, i.servicesDown * R.creditPerServiceDown - (i.creditsQar ?? 0))));
  const recoveredClaims = round(sum(d.claims.filter((c) => c.closedAt != null && c.closedAt >= since && c.closedAt <= now), "recoveredQar"));
  const assuranceQar = round((assurance?.totals?.inRecoveryQar ?? 0) + (assurance?.totals?.recoveredQar ?? 0));
  const staffValue = round(minutes * R.staffRatePerMinute);
  return {
    days: 90,
    hoursReturned: round(minutes / 60),
    staffValueQar: staffValue,
    missions: { majors: majors.length, faults: faults.length, orders: orders.length, total: majors.length + faults.length + orders.length },
    mttr: { recentH: mttrNow, previousH: mttrBefore, reductionPct: mttrNow != null && mttrBefore ? round(((mttrBefore - mttrNow) / mttrBefore) * 100, 1) : null, recentFaults: recent.length, previousFaults: before.length },
    creditsAvoidedQar: creditsAvoided,
    revenueProtectedQar: round(recoveredClaims + assuranceQar),
    costRecoveredQar: recoveredClaims,
    assuranceQar,
    totalQar: round(staffValue + creditsAvoided + recoveredClaims + assuranceQar),
    today,
    agents: Object.keys(TELECOM.agents ?? {}).length + (TELECOM.specialists?.length ?? 0),
    rules: R.rules,
  };
}

// ---------- the strategic programmes ----------
const stagePct = (stage) => Math.round(((Math.max(0, ORDER_STAGES.indexOf(stage)) + 1) / ORDER_STAGES.length) * 100);
function ragOf(orders, now, extra = "green") {
  if (orders.some((o) => o.committedAt < now)) return "red";
  if (extra === "red") return "red";
  if (orders.some((o) => o.atRisk) || extra === "amber") return "amber";
  return "green";
}
const orderText = (o, now) => `${o.id} ${clip(o.title, 80)}: ${o.stage}, ${o.committedAt < now ? `${Math.max(1, Math.round((now - o.committedAt) / DAY))} days late` : `due ${dayText(o.committedAt)}`}`;
const RAG_LABEL = { green: "On track", amber: "At risk", red: "Off track" };

/** QNBN's strategic programmes, each with its RAG status from the records: progress, KPIs, the next milestone, risks. */
export function programmesOf(d, { twin, revenue, service, aiValue, customers }) {
  const now = d.now;
  const t = twin?.summary?.() ?? null;
  const open = d.orders.filter((o) => o.status === "open");
  const recent = (o) => o.status === "completed" && o.rfsAt != null && o.rfsAt >= now - 90 * DAY;
  const active = d.services.filter((s) => s.status === "active");
  const seg = table(revenue.segments.map((s) => [s.id, s]));
  const pipeOf = (filter) => d.opportunities.filter((o) => OPEN_STAGES.includes(o.stage) && filter(o));
  const next = (orders) => orders.slice().sort((a, b) => a.committedAt - b.committedAt)[0] ?? null;
  const progress = (orders, fallback = 100) => (orders.length ? Math.round(sum(orders, (o) => stagePct(o.stage)) / orders.length) : fallback);
  const problemAt = (id) => (t?.problems ?? []).find((p) => p.id === id) ?? null;
  const build = (p) => ({ ...p, ragLabel: RAG_LABEL[p.rag], next: p.next ? { label: p.next.label, at: iso(p.next.at) } : null });
  const out = [];

  // 1. 5G densification: backhaul to the operators' new cell sites.
  {
    const flight = open.filter((o) => o.product === "MBH");
    const done = d.orders.filter((o) => recent(o) && o.product === "MBH");
    const pipe = pipeOf((o) => o.product === "MBH");
    const n = next(flight);
    const sites = active.filter((s) => s.product === "MBH").length;
    out.push(build({ id: "5g", name: "5G densification for the operators", nameAr: "تكثيف شبكات الجيل الخامس للمشغلين", sponsor: "Wholesale & operators", rag: ragOf(flight, now), progressPct: progress(flight), status: `${plural(sites, "cell site")} on QNBN fibre; ${sum(done, "connections")} delivered in 90 days, ${sum(flight, "connections")} in flight and ${sum(pipe, "connections")} in the operators' pipeline.`, kpis: [{ label: "Cell sites on QNBN fibre", value: sites.toLocaleString("en-US") }, { label: "Delivered in 90 days", value: String(sum(done, "connections")) }, { label: "In flight", value: String(sum(flight, "connections")) }, { label: "Pipeline", value: `${sum(pipe, "connections")} sites · ${qarShort(sum(pipe, "value"))}` }, t?.kpis ? { label: "5G sites on air", value: `${t.kpis.cellsOnAir.toLocaleString("en-US")} of ${t.kpis.cells.toLocaleString("en-US")}` } : null].filter(Boolean), next: n ? { label: orderText(n, now), at: n.committedAt } : null, risks: flight.filter((o) => o.atRisk || o.committedAt < now).map((o) => orderText(o, now)), refs: [...flight.map((o) => o.id), ...pipe.map((o) => o.id)] }));
  }
  // 2. UGN expansion: the government's own network.
  {
    const isUgn = (c) => clientSegment(c) === "ugn";
    const flight = open.filter((o) => isUgn(o.client));
    const done = d.orders.filter((o) => recent(o) && isUgn(o.client));
    const services = active.filter((s) => segmentOf(s) === "ugn");
    const late = done.filter((o) => !o.onTime).length;
    const n = next(flight);
    const avail = service.availabilityUgn30;
    out.push(build({ id: "ugn", name: "UGN expansion", nameAr: "توسعة الشبكة الحكومية الموحدة", sponsor: "Government accounts", rag: ragOf(flight, now, avail != null && avail < 99.95 ? "amber" : "green"), progressPct: progress(flight), status: `${plural(services.length, "government connection")} live (${qarShort(seg.ugn?.monthQar)} a month, ${seg.ugn?.variancePct >= 0 ? "+" : ""}${seg.ugn?.variancePct}% to plan this year); ${plural(done.length, "order")} delivered in 90 days${late ? `, ${late} late` : ""}, ${flight.length} in flight.`, kpis: [{ label: "Government connections", value: services.length.toLocaleString("en-US") }, { label: "Availability (30 days)", value: avail != null ? `${avail}%` : "–" }, { label: "Delivered in 90 days", value: `${done.length}${late ? ` (${late} late)` : ""}` }, { label: "Revenue to plan", value: `${seg.ugn?.variancePct >= 0 ? "+" : ""}${seg.ugn?.variancePct}%` }], next: n ? { label: orderText(n, now), at: n.committedAt } : null, risks: flight.filter((o) => o.atRisk || o.committedAt < now).map((o) => orderText(o, now)), refs: flight.map((o) => o.id) }));
  }
  // 3. Ashghal's smart-city camera rings (R-05 cabinet to cabinet).
  {
    const flight = open.filter((o) => o.product === "C2C-2");
    const links = active.filter((s) => s.product === "C2C-2");
    const pipe = pipeOf((o) => o.product === "C2C-2");
    const n = next(flight);
    const ashghal = links.filter((s) => s.client === "ACC-PWA").length;
    out.push(build({ id: "c2c", name: "Ashghal smart-city C2C camera rings", nameAr: "حلقات كاميرات المدينة الذكية لأشغال (C2C)", sponsor: "Mass network (R-05)", rag: ragOf(flight, now), progressPct: progress(flight), status: `${plural(links.length, "cabinet link")} live, ${ashghal} of them Ashghal's road cameras; ${sum(flight, "connections")} links in flight and ${sum(pipe, "connections")} in the smart-city pipeline.`, kpis: [{ label: "Cabinet links live", value: links.length.toLocaleString("en-US") }, { label: "Ashghal's", value: String(ashghal) }, { label: "In flight", value: String(sum(flight, "connections")) }, { label: "Pipeline", value: `${sum(pipe, "connections")} links · ${qarShort(sum(pipe, "value"))}` }], next: n ? { label: orderText(n, now), at: n.committedAt } : null, risks: flight.filter((o) => o.atRisk || o.committedAt < now).map((o) => orderText(o, now)), refs: [...flight.map((o) => o.id), ...pipe.map((o) => o.id)] }));
  }
  // 4. MWC Doha and the national events.
  {
    const eventsClients = new Set(["ACC-GSMA", "ACC-BEIN", "ACC-SC", "ACC-ASPIRE", "ACC-QCHEH"]);
    const flight = open.filter((o) => eventsClients.has(o.client));
    const venues = NETWORK_VENUES.filter((id) => problemAt(id));
    const avail = ["ACC-GSMA", "ACC-SC", "ACC-BEIN"].map((id) => d.clients[id]?.availability30).filter((v) => v != null);
    const n = next(flight);
    out.push(build({ id: "events", name: "MWC Doha and national events readiness", nameAr: "جاهزية المؤتمر العالمي للجوال في الدوحة والفعاليات الوطنية", sponsor: "Operations", rag: ragOf(flight, now, venues.length ? "amber" : "green"), progressPct: progress(flight), status: flight.length ? `${plural(flight.length, "order")} for the venues and broadcasters in flight: ${flight.map((o) => `${clip(o.title.split(":")[0], 40)} (${o.stage})`).join("; ")}.` : "Every venue and broadcast link is in service.", kpis: [{ label: "Orders in flight", value: String(flight.length) }, { label: "Links being built", value: String(sum(flight, "connections")) }, { label: "Lowest availability (30 days)", value: avail.length ? `${Math.min(...avail)}%` : "–" }, { label: "Venues with a fault", value: String(venues.length) }], next: n ? { label: orderText(n, now), at: n.committedAt } : null, risks: [...flight.filter((o) => o.atRisk || o.committedAt < now).map((o) => orderText(o, now)), ...venues.map((id) => `${id}: ${problemAt(id).status}`)], refs: flight.map((o) => o.id) }));
  }
  // 5. GBI's international capacity, landed in Doha.
  {
    const gbi = active.filter((s) => s.client === "ACC-GBI");
    const landing = problemAt("LS-GBI");
    const avail = d.clients["ACC-GBI"]?.availability30 ?? null;
    const intl = seg.international;
    const pipe = pipeOf((o) => o.client === "ACC-GBI");
    out.push(build({ id: "gbi", name: "GBI international capacity", nameAr: "السعة الدولية عبر GBI", sponsor: "QNBN Group · international", rag: landing ? "red" : avail != null && avail < 99.95 ? "amber" : "green", progressPct: 100, status: `${plural(gbi.length, "GBI service")} from the Doha landing station (${avail ?? "–"}% available over 30 days); international revenue ${intl?.variancePct >= 0 ? "+" : ""}${intl?.variancePct}% to plan this year${landing ? `; the landing station reports ${landing.status}` : ""}.`, kpis: [{ label: "GBI services", value: String(gbi.length) }, { label: "Monthly revenue", value: qarShort(intl?.monthQar) }, { label: "Revenue to plan", value: `${intl?.variancePct >= 0 ? "+" : ""}${intl?.variancePct}%` }, { label: "Availability (30 days)", value: avail != null ? `${avail}%` : "–" }], next: pipe[0] ? { label: `${pipe[0].id}: ${pipe[0].title} (${pipe[0].stage})`, at: pipe[0].closeAt } : null, risks: landing ? [`Doha landing station: ${landing.status}`] : [], refs: pipe.map((o) => o.id) }));
  }
  // 6. Digital and AI transformation with Microsoft (the MACC): one view of the business, the AI workforce, cyber
  // security and customer service, in business terms.
  {
    const msft = open.filter((o) => o.client === "ACC-MSFT");
    const oneView = Boolean(config.fabric?.queryUri && (config.fabric?.databases?.telecom || config.fabric?.database));
    const ack = customers.complaints.ackWithin1WorkingDay;
    const work = [
      { name: "One view of the business", state: oneView ? "Live" : "In rollout", detail: oneView ? "The network, orders, billing and clients in one place for every team" : "Bringing the network, orders, billing and clients into one place; the teams work from QNBN's records meanwhile" },
      { name: "AI workforce", state: "Live", detail: `${aiValue.agents} AI agents ran ${aiValue.missions.total.toLocaleString("en-US")} missions in 90 days with QNBN's people, partners and clients, and returned ${aiValue.hoursReturned.toLocaleString("en-US")} hours` },
      { name: "Cyber security", state: "Live", detail: "Sam works with the security operations shift lead; incidents are reported to the NCSA" },
      { name: "Customer service excellence", state: ack != null && ack < 0.9 ? "Improving" : "Live", detail: `Complaints acknowledged within 1 working day: ${pct(ack)}; resolved within 10: ${pct(customers.complaints.resolvedWithin10WorkingDays)}` },
    ];
    const n = next(msft);
    out.push(build({ id: "macc", name: "Digital and AI transformation with Microsoft", nameAr: "التحول الرقمي والذكاء الاصطناعي بالشراكة مع مايكروسوفت", sponsor: "CEO office", rag: ragOf(msft, now, !oneView || (ack != null && ack < 0.9) ? "amber" : "green"), progressPct: Math.round((work.filter((w) => w.state === "Live").length / work.length) * 100), status: `${work.filter((w) => w.state === "Live").length} of ${work.length} workstreams live; Microsoft as a client: ${msft.length ? msft.map((o) => `${clip(o.title.split(":")[0], 50)} (${o.stage})`).join("; ") : "every data-centre link in service"}.`, kpis: work.map((w) => ({ label: w.name, value: w.state })), workstreams: work, next: n ? { label: orderText(n, now), at: n.committedAt } : null, risks: [...msft.filter((o) => o.atRisk || o.committedAt < now).map((o) => orderText(o, now)), ...(!oneView ? ["One view of the business is still in rollout"] : [])], refs: msft.map((o) => o.id) }));
  }
  return out;
}
const NETWORK_VENUES = ["SITE-DECC", "SITE-LST", "SITE-ABS", "SITE-AJS", "SITE-EDS", "SITE-KIS", "SITE-THM", "SITE-ABA"];

// ---------- the decisions waiting for the CEO, each prepared by an agent ----------
const TYPE_AR = { unbilled: "خدمات مفعّلة غير مفوترة", ceased: "فوترة بعد إيقاف الخدمة", tariff: "أسعار أقل من التعرفة المعتمدة", credits: "تعويضات خدمة كان يمكن تجنبها", claims: "مطالبات أضرار لم تُرفع", renewals: "تجديد بأسعار أقل من التعرفة", late: "رسوم تأخير سداد غير مطبقة" };
const lowerFirst = (text) => (text && /^[A-Z][a-z]/.test(text) ? text[0].toLowerCase() + text.slice(1) : (text ?? ""));
const plain = (list) => list.filter(Boolean).map((x) => clip(x, 120));

/**
 * The decisions for the CEO today, in order of priority: each with the agent who prepared it, the recommendation and
 * the facts (in English and Arabic), the playbook that has the agents prepare it, the context its missions are filed
 * under and where it is acted on in the console. The missions themselves are attached by executiveSummary.
 */
export function decisionsOf({ service, health, customers, assurance, programmes, d }) {
  const out = [];
  const add = (x) => out.push({ ref: null, facts: [], factsAr: [], playbook: null, context: null, go: null, missionId: null, ...x, agent: x.agent ? agentOf(x.agent) : null });
  for (const i of service.live.incidents.slice(0, 1)) {
    const l = service.live;
    add({ priority: 10, kind: "incident", ref: i.id, en: `approve the client communication on ${i.id} (${clip(i.title, 60)})`, ar: `اعتماد التواصل مع العملاء بشأن الحادث ${i.id}`, agent: "rania", recommendation: `Send Rania's update to the clients now: ${plural(l.down, "circuit")} down, ${l.rerouted} on their diverse route, ${qarShort(l.creditsAtRiskQar)} of credits at risk; the next update in 30 minutes.`, recommendationAr: `اعتماد إرسال تحديث رانيا إلى العملاء الآن: ${l.down} دائرة متوقفة و${l.rerouted} على المسار البديل؛ والتحديث التالي خلال 30 دقيقة.`, facts: plain([clip(i.title, 80), `${l.down} down · ${l.rerouted} on their diverse route · ${l.criticalDown} critical`, `${qarShort(l.creditsAtRiskQar)} of credits at risk`]), factsAr: [`الدوائر المتوقفة: ${l.down} · على المسار البديل: ${l.rerouted}`, `التعويضات المعرّضة للخطر: ${qarAr(l.creditsAtRiskQar)}`], missionId: i.missionId ?? null, go: ["noc", "incidents"] });
  }
  for (const c of health.clients.filter((x) => x.renewal?.daysToNotice != null && x.renewal.daysToNotice >= 0 && x.renewal.daysToNotice <= 31).slice(0, 2)) {
    const at = Date.parse(c.renewal.noticeByAt);
    const f = assurance.findings.find((x) => x.type === "renewals" && x.client === c.id && x.status !== "dismissed");
    add({
      priority: 9,
      kind: "renewal",
      ref: c.renewal.agreement,
      en: `agree the renewal position for ${c.short} before its notice date (${dayText(at)})`,
      ar: `اعتماد موقف التجديد مع ${nameAr(c.id)} قبل موعد الإخطار (${dayAr(at)})`,
      agent: "lina",
      recommendation: f?.monthlyQar ? `Re-price at the renewal review before ${dayText(at)}: ${qarText(f.monthlyQar)} a month below today's tariff; offer five years at the tariff with a diverse route.` : `Renew on today's terms before ${dayText(at)} and book a quarterly service review; client health ${c.score} (${c.tierLabel.toLowerCase()}).`,
      recommendationAr: f?.monthlyQar ? `إعادة التسعير في مراجعة التجديد قبل ${dayAr(at)}: السعر الحالي أقل من التعرفة بمقدار ${qarAr(f.monthlyQar)} شهريًا؛ مع عرض التجديد لخمس سنوات بالتعرفة المعتمدة ومسار بديل.` : `التجديد بالشروط الحالية قبل ${dayAr(at)} مع مراجعة ربع سنوية للخدمة؛ مؤشر صحة العميل ${c.score}.`,
      facts: plain([`Notice date ${dayText(at)}, in ${plural(c.renewal.daysToNotice, "day")}`, `${qarShort(c.arrQar)} a year`, f?.monthlyQar ? `${qarText(f.monthlyQar)} a month below the tariff` : `Client health ${c.score} of 100`]),
      factsAr: [`موعد الإخطار: ${dayAr(at)}`, `الإيرادات السنوية: ${qarAr(c.arrQar)}`],
      playbook: { id: "ceo.meeting-brief", args: { client: c.id, purpose: "renewal" }, label: "Prepare the renewal position" },
      context: CEO_PLAYBOOKS["ceo.meeting-brief"].context({ client: c.id }),
      go: ["guests", "agreements"],
    });
  }
  for (const c of health.clients.filter((x) => x.tier === "at_risk").sort((a, b) => b.revenueAtRiskQar - a.revenueAtRiskQar).slice(0, 2)) {
    add({
      priority: 8,
      kind: "client",
      ref: c.id,
      en: `call ${c.short}'s top management (client health ${c.score}, ${qarShort(c.revenueAtRiskQar)} a year at risk)`,
      ar: `التواصل مع الإدارة العليا في ${nameAr(c.id)} (مؤشر صحة العميل ${c.score}، والإيرادات السنوية المعرّضة للخطر ${qarAr(c.revenueAtRiskQar)})`,
      agent: "lina",
      recommendation: `Back the agents' save plan: ${lowerFirst(clip(c.actions[0]?.text ?? `a service review with ${c.short}'s leadership`, 160))}.`,
      recommendationAr: `اعتماد خطة الوكلاء للاحتفاظ بالعميل: مسار بديل للدوائر المتأثرة، ومعالجة الشكاوى، ومراجعة للخدمة مع الإدارة العليا.`,
      facts: plain([`Client health ${c.score} of 100 (${c.tierLabel.toLowerCase()})`, ...c.drivers.filter((x) => x.points > 0).slice(0, 2).map((x) => `${x.label}: −${x.points} points`)]),
      factsAr: [`مؤشر صحة العميل: ${c.score} من 100`, `الإيرادات السنوية المعرّضة للخطر: ${qarAr(c.revenueAtRiskQar)}`],
      playbook: { id: "ceo.save-plan", args: { client: c.id }, label: "Prepare the save plan" },
      context: CEO_PLAYBOOKS["ceo.save-plan"].context({ client: c.id }),
      go: "health",
    });
  }
  for (const cmp of d.complaints.filter((c) => c.open && c.escalation >= 2).slice(0, 1)) {
    add({
      priority: 8,
      kind: "complaint",
      ref: cmp.id,
      en: `answer complaint ${cmp.id} from ${CLIENT[cmp.client]?.short ?? cmp.client}, escalated to the chief executives`,
      ar: `الرد على الشكوى ${cmp.id} من ${nameAr(cmp.client)} بعد تصعيدها إلى الرؤساء التنفيذيين`,
      agent: "concierge",
      recommendation: "Reply within one working day with the root cause and the fix; Amira checks whether a credit is due.",
      recommendationAr: "الرد خلال يوم عمل واحد بالسبب الجذري والإجراء التصحيحي؛ وتتحقق أميرة من استحقاق أي تعويض.",
      facts: plain([cmp.categoryLabel, `Escalated to ${lowerFirst(cmp.escalationLabel ?? "the chief executives")}`, cmp.overdue ? "Past its 10 working days" : null]),
      factsAr: ["شكوى مصعّدة إلى الرؤساء التنفيذيين"],
      playbook: { id: "ceo.save-plan", args: { client: cmp.client, focus: "complaint", complaint: cmp.id }, label: "Prepare the reply and the plan" },
      context: CEO_PLAYBOOKS["ceo.save-plan"].context({ client: cmp.client }),
      go: ["guests", "complaints"],
    });
  }
  for (const x of d.disputes.filter((y) => y.open && /Escalated|CRA/.test(y.status)).slice(0, 1)) {
    add({
      priority: 7,
      kind: "dispute",
      ref: x.id,
      en: `settle dispute ${x.id} with ${CLIENT[x.client]?.short ?? x.client} (${qarText(x.amount)}), now with senior management`,
      ar: `تسوية النزاع ${x.id} مع ${nameAr(x.client)} (${qarAr(x.amount)}) بعد تصعيده إلى الإدارة العليا`,
      agent: "finance",
      recommendation: `Agree a settlement before it reaches the CRA: ${qarText(x.amount)} disputed (${lowerFirst(x.reasonLabel ?? "billing")}).`,
      recommendationAr: `الاتفاق على تسوية قبل وصول النزاع إلى هيئة تنظيم الاتصالات: المبلغ المتنازع عليه ${qarAr(x.amount)}.`,
      facts: plain([x.reasonLabel, x.status, x.invoice ? `Invoice ${x.invoice}` : null]),
      factsAr: [`المبلغ المتنازع عليه: ${qarAr(x.amount)}`],
      playbook: { id: "ceo.save-plan", args: { client: x.client, focus: "dispute", dispute: x.id }, label: "Prepare the settlement" },
      context: CEO_PLAYBOOKS["ceo.save-plan"].context({ client: x.client }),
      go: ["guests", "billing"],
    });
  }
  const big = assurance.findings.find((f) => f.status === "open");
  if (big)
    add({
      priority: 6,
      kind: "assurance",
      ref: big.id,
      en: `back the recovery of ${big.id} (${qarShort(big.amountQar)}: ${clip(big.title, 70)})`,
      ar: `دعم استرداد ${big.id} بقيمة ${qarAr(big.amountQar)}`,
      agent: "finance",
      recommendation: `Back the recovery: ${lowerFirst(big.action)} (${qarText(big.amountQar)}${big.recurring && big.monthlyQar ? `, ${qarText(big.monthlyQar)} a month from now on` : ""}).`,
      recommendationAr: `دعم الاسترداد: ${TYPE_AR[big.type] ?? "إيرادات غير محصّلة"} بقيمة ${qarAr(big.amountQar)}.`,
      facts: plain([big.typeLabel, big.clientShort ? `${big.clientShort} · owner ${big.owner.team}` : `Owner ${big.owner.team}`, big.evidence?.[0]]),
      factsAr: [`${TYPE_AR[big.type] ?? "إيرادات غير محصّلة"}`, `المبلغ: ${qarAr(big.amountQar)}`],
      playbook: { id: "ceo.recover-revenue", args: { findings: [big.id] }, label: "Recover it" },
      context: CEO_PLAYBOOKS["ceo.recover-revenue"].context({ findings: [big.id] }),
      go: "assurance",
    });
  for (const p of programmes.filter((x) => x.rag === "red").slice(0, 1))
    add({ priority: 7, kind: "programme", ref: p.id, en: `unblock ${p.name}: ${clip(p.risks[0] ?? p.status, 80)}`, ar: `إزالة العوائق أمام برنامج ${p.nameAr}`, agent: "frontoffice", recommendation: `Unblock it with ${p.sponsor}: ${clip(p.risks[0] ?? p.status, 140)}`, recommendationAr: "إزالة العوائق مع الجهة الراعية للبرنامج وتحديد موعد التسليم التالي.", facts: plain([`${p.progressPct}% through`, p.next?.label]), factsAr: [`نسبة الإنجاز: ${p.progressPct}%`], go: ["planning", "programmes"] });
  if (customers.complaints.toChiefExecutives === 0 && !out.length) add({ priority: 1, kind: "none", en: "no decision is waiting for you", ar: "لا توجد قرارات بانتظاركم اليوم" });
  return out.sort((a, b) => b.priority - a.priority).slice(0, 5);
}

const VALUE_WORDS = { revenueProtectedQar: "protected", revenueRecoveredQar: "recovered", creditsAvoidedQar: "of credits avoided" };
/**
 * What an agent asks the CEO for, without who asks and the sign-off: { verb: true, what: "grant Vodafone a goodwill
 * credit" } for "Amira asks to grant Vodafone a goodwill credit with Eng. Ahmad's sign-off", { verb: false, what:
 * "Emergency splicing" } for "Amira asks for approval: Emergency splicing".
 */
const askedFor = (title) => {
  const t = String(title ?? "").trim();
  const m = /^.{1,40}? asks (to|for approval:)\s+(.+)$/i.exec(t);
  const what = (m ? m[2] : t)
    .replace(/,?\s*(?:with|on|after) Eng\. Ahmad's sign-off\s*$/i, "")
    .replace(/,?\s*(?:signed off by|for) Eng\. Ahmad(?: to sign off)?\s*$/i, "")
    .trim();
  return { verb: Boolean(m && m[1].toLowerCase() === "to"), what };
};
const APPROVAL_AR = {
  "ceo.save-plan": (m) => `اعتماد رصيد حسن نية لـ${nameAr(m.context?.client ?? m.context?.id)} ضمن خطة الاحتفاظ بالعميل`,
  "ceo.cra-submission": () => "اعتماد تقديم تقرير جودة الخدمة الفصلي إلى هيئة تنظيم الاتصالات",
  "ceo.recover-revenue": () => "اعتماد استرداد الإيرادات غير المحصّلة",
};
const APPROVAL_REC_AR = {
  "ceo.save-plan": "رصيد حسن النية ضمن خطة الاحتفاظ بالعميل يتجاوز حدّ الوكيل، والقرار لكم.",
  "ceo.cra-submission": "أرقام الربع جاهزة بعد مراجعة الشؤون التنظيمية، وتُقدَّم إلى الهيئة بعد اعتمادكم.",
  "ceo.recover-revenue": "الاسترداد جاهز، ويبدأ بعد اعتمادكم.",
};
/** A decision for each CEO mission waiting for his approval that no decision above already carries. */
function approvalsOf(cards, taken) {
  return cards
    .filter((m) => waitsOnCeo(m) && !taken.has(m.id))
    .map((m) => {
      const w = (m.waiting ?? []).find((x) => x.kind === "approval") ?? m.waiting[0];
      const value = Object.entries(m.value ?? {}).find(([k, v]) => VALUE_WORDS[k] && v > 0);
      const lead = agentOf(m.lead?.key ?? "finance");
      const asked = askedFor(w.title);
      return {
        priority: 11,
        kind: "approval",
        ref: m.id,
        en: w.kind !== "approval" || !asked.what ? `decide on “${clip(m.context?.label ?? m.title, 90)}”` : asked.verb ? `approve ${lead.name}'s request to ${lowerFirst(clip(asked.what, 110))}` : `approve ${lead.name}'s request: ${lowerFirst(clip(asked.what, 110))}`,
        ar: APPROVAL_AR[m.context?.playbook]?.(m) ?? `اعتماد طلب ${lead.nameAr ?? lead.name} لمتابعة المهمة`,
        agent: lead,
        recommendation: m.ceoNote ?? `${lead.name} asks for your approval to carry on with “${m.context?.label ?? m.title}”.`,
        recommendationAr: APPROVAL_REC_AR[m.context?.playbook] ?? "تنتظر المهمة موافقتكم للمتابعة.",
        facts: plain([m.context?.label ?? m.title, value ? `${qarShort(value[1])} ${VALUE_WORDS[value[0]]}` : null, w.amountQar ? `${qarText(w.amountQar)} to approve` : null]),
        factsAr: [w.amountQar ? `المبلغ المطلوب اعتماده: ${qarAr(w.amountQar)}` : null, m.context?.playbook === "ceo.cra-submission" ? `الفترة: ${String(m.context.id ?? "").replace(/^QoS-/, "").replace(/-/g, " ")}` : null, value ? `القيمة المتوقعة: ${qarAr(value[1])}` : null].filter(Boolean),
        playbook: null,
        context: m.context ? { kind: m.context.kind, id: m.context.id, label: m.context.label } : null,
        go: null,
        missionId: m.id,
      };
    });
}

/** The clients most at risk (by revenue at risk) with the agents' save plan for each and the mission running it. */
export function savePlansOf(d, health, cards, now) {
  return health.clients
    .filter((c) => c.tier !== "healthy")
    .sort((a, b) => b.revenueAtRiskQar - a.revenueAtRiskQar || a.score - b.score)
    .slice(0, 3)
    .map((h) => {
      const c = CLIENT[h.id];
      let plan = null;
      try {
        plan = savePlanOf({ c, d, x: clientFacts(c, d), h }, { now });
      } catch {
        plan = null;
      }
      const kam = accountManagerOf(c);
      const context = CEO_PLAYBOOKS["ceo.save-plan"].context({ client: h.id });
      return {
        id: h.id,
        name: h.name,
        short: h.short,
        sector: h.sector,
        segmentLabel: h.segmentLabel,
        score: h.score,
        tier: h.tier,
        tierLabel: h.tierLabel,
        arrQar: h.arrQar,
        revenueAtRiskQar: h.revenueAtRiskQar,
        accountManager: kam.name,
        drivers: h.drivers.filter((x) => x.points > 0).slice(0, 3).map((x) => ({ label: x.label, points: x.points, detail: x.detail })),
        action: h.actions[0]?.text ?? null,
        renewal: h.renewal,
        plan: plan ? { points: plan.points, goodwillQar: plan.goodwillQar, needsCeo: plan.needsCeo, reviewAt: plan.reviewAt } : null,
        cast: castOf({ agents: ["lina", "concierge", "finance"], people: [personOf(kamContactOf(c)) ?? { name: kam.name, role: kam.title }], customers: [customerOf(h.id)] }),
        playbook: { id: "ceo.save-plan", args: { client: h.id }, label: `Save plan for ${h.short}` },
        context,
        mission: missionBrief(missionFor(cards, "client", h.id, "ceo.save-plan")),
      };
    });
}

/** The pipeline with the agents' actions on the largest opportunities, each with "Pursue it" and its mission. */
export function growthOf(d, pipeline, cards, now) {
  const raw = table(d.opportunities.map((o) => [o.id, o]));
  return {
    open: pipeline.open,
    valueQar: pipeline.valueQar,
    weightedQar: pipeline.weightedQar,
    closing90: pipeline.closing90,
    won: pipeline.won,
    byStage: pipeline.byStage,
    top: pipeline.top.slice(0, 4).map((o) => {
      const r = raw[o.id] ?? o;
      return {
        ...o,
        connections: r.connections ?? 1,
        actions: growthActions(r, { now }),
        cast: castOf({ agents: ["lina", "frontoffice", "finance"], customers: [customerOf(o.client)] }),
        playbook: { id: "ceo.pursue", args: { opportunity: o.id }, label: "Pursue it" },
        context: CEO_PLAYBOOKS["ceo.pursue"].context({ opportunity: o.id }, r),
        mission: missionBrief(missionFor(cards, "opportunity", o.id, "ceo.pursue")),
      };
    }),
  };
}

/** "Ask the AI workforce": the CEO's five playbooks, each with what it would start on and its live facts. */
export function askOf({ health, assurance, service, pipeline, d }) {
  const byRisk = health.clients.slice().sort((a, b) => (a.tier === b.tier ? b.revenueAtRiskQar - a.revenueAtRiskQar || b.arrQar - a.arrQar : a.tier === "at_risk" ? -1 : b.tier === "at_risk" ? 1 : a.tier === "watch" ? -1 : 1));
  const clientOption = (playbook, c, extra = {}) => ({ value: c.id, label: c.short, note: c.tier === "healthy" ? `${qarShort(c.arrQar)} a year` : `${c.tierLabel}: ${qarShort(c.revenueAtRiskQar)} at risk`, args: { client: c.id, ...extra }, context: CEO_PLAYBOOKS[playbook].context({ client: c.id }) });
  const open = assurance.findings.filter((f) => f.status === "open" && ["unbilled", "tariff", "renewals", "late"].includes(f.type) && f.client).sort((a, b) => b.amountQar - a.amountQar).slice(0, 3);
  const openQar = round(sum(open, "amountQar"));
  const q = service.quarter;
  const previous = (() => {
    const t = new Date(Date.parse(q.from) + OFFSET);
    const m = t.getUTCMonth() - 3;
    return `Q${Math.floor(((m + 12) % 12) / 3) + 1} ${m < 0 ? t.getUTCFullYear() - 1 : t.getUTCFullYear()}`;
  })();
  const raw = table(d.opportunities.map((o) => [o.id, o]));
  return [
    { ...playbookCard("ceo.meeting-brief"), picker: { label: "Client", options: byRisk.map((c) => ({ ...clientOption("ceo.meeting-brief", c), action: `Brief me on ${c.short}` })) }, facts: "Network, service levels, billing and the commercial position, with talking points" },
    { ...playbookCard("ceo.recover-revenue"), picker: null, args: {}, context: CEO_PLAYBOOKS["ceo.recover-revenue"].context({}), action: open.length ? `Recover ${qarShort(openQar)}` : null, facts: open.length ? `${qarShort(openQar)} in the ${plural(open.length, "largest open finding")}: ${open.map((f) => f.clientShort).join(", ")}` : "Every open finding is already in recovery", disabled: !open.length },
    { ...playbookCard("ceo.cra-submission"), picker: { label: "Quarter", options: [{ value: "current", label: `${q.label} to date`, note: `R5 ${pct(q.r5.value)} · R6 ${pct(q.r6.value)}`, args: { quarter: "current" }, context: CEO_PLAYBOOKS["ceo.cra-submission"].context({ quarter: q.label }), action: `Prepare the ${q.label} submission` }, { value: "previous", label: previous, note: "the last full quarter", args: { quarter: "previous" }, context: CEO_PLAYBOOKS["ceo.cra-submission"].context({ quarter: previous }), action: `Prepare the ${previous} submission` }] }, facts: `${q.label} to date: R5 ${pct(q.r5.value)} (target ${pct(q.r5.target, 0)}), R6 ${pct(q.r6.value)} (target ${pct(q.r6.target, 0)})` },
    { ...playbookCard("ceo.save-plan"), picker: { label: "Client", options: byRisk.map((c) => ({ ...clientOption("ceo.save-plan", c), action: `Save plan for ${c.short}` })) }, facts: `${plural(health.totals.atRisk, "client")} at risk and ${health.totals.watch} to watch: ${qarShort(health.totals.revenueAtRiskQar)} a year at risk` },
    { ...playbookCard("ceo.pursue"), label: "Pursue an opportunity", picker: { label: "Opportunity", options: pipeline.top.map((o) => ({ value: o.id, label: `${o.clientShort}: ${clip(o.title.replace(/^[^:]+:\s*/, ""), 48)}`, note: `${o.stage} · ${qarShort(o.valueQar)}`, args: { opportunity: o.id }, context: CEO_PLAYBOOKS["ceo.pursue"].context({ opportunity: o.id }, raw[o.id] ?? o), action: `Pursue ${o.id}` })) }, facts: `${qarShort(pipeline.weightedQar)} weighted in ${plural(pipeline.open, "open opportunity", "open opportunities")}` },
  ];
}

// ---------- the summary ----------
/** Today's AI workforce for QNBN, as the CEO's page and the AI read it (the workforce foundation's roll-up). */
function workforceToday(live) {
  const t = live?.today ?? null;
  if (!t) return { available: Boolean(live), today: null };
  return {
    available: true,
    today: {
      at: t.at ?? null,
      totals: t.totals ?? null,
      value: t.value ?? null,
      notable: (t.notable ?? []).slice(0, 8),
      byAgent: (t.byAgent ?? []).slice(0, 12),
      byService: (t.byService ?? []).slice(0, 8),
      cast: t.cast ?? null,
    },
  };
}

/**
 * The CEO's view of QNBN, plain JSON: headline figures, revenue by segment against the plan, the pipeline and the
 * growth the agents are working, service performance, the clients and the agents' save plans, what the AI workforce
 * delivered this month and today, the strategic programmes, revenue assurance, the decisions waiting today (each
 * prepared by an agent, with its mission when one runs) and what the CEO can ask the AI workforce. `twin` is the live
 * network twin (the tests give a fixture with a summary()); `liveValue` gives today's value ledger and `workforce` the
 * missions the console runs ({ today, cards }); null leaves either out.
 */
export async function executiveSummary({ records = qnbn, twin = networkTwin, now = Date.now(), liveValue = liveSource, workforce = liveWorkforce } = {}) {
  const d = snapshot({ records, now });
  const health = clientHealth({ records, now });
  const assurance = revenueAssurance({ records, now });
  const revenue = revenueBySegment(d);
  const pipeline = pipelineOf(d);
  const service = servicePerformance(d, { records, twin });
  const customers = customersOf(d, { records, health });
  const today = typeof liveValue === "function" ? await Promise.resolve().then(() => liveValue()).catch(() => null) : null;
  const live = typeof workforce === "function" ? await Promise.resolve().then(() => workforce({ now })).catch(() => null) : null;
  const cards = live?.cards ?? [];
  const aiValue = aiValueOf(d, assurance, today);
  const value = valueThisMonth(d, { assurance, live, now });
  const programmes = programmesOf(d, { twin, revenue, service, aiValue, customers });
  const decided = decisionsOf({ service, health, customers, assurance, programmes, d }).map((x) => {
    const m = x.missionId ? (cards.find((c) => c.id === x.missionId) ?? null) : x.context && x.playbook ? missionFor(cards, x.context.kind, x.context.id, x.playbook.id) : null;
    return { ...x, mission: missionBrief(m) };
  });
  const taken = new Set(decided.map((x) => x.mission?.id).filter(Boolean));
  // What waits for the CEO's own approval comes first: the missions blocked on him, then the rest by priority.
  const yours = (x) => ((x.mission?.waiting ?? []).some((w) => w.kind === "approval") && x.mission.running ? 1 : 0);
  const decisions = [...approvalsOf(cards, taken).map((x) => ({ ...x, mission: missionBrief(cards.find((c) => c.id === x.missionId)) })), ...decided.filter((x) => x.kind !== "none" || !cards.some(waitsOnCeo)).sort((a, b) => yours(b) - yours(a))].slice(0, 6);
  const saves = savePlansOf(d, health, cards, now);
  const growth = growthOf(d, pipeline, cards, now);
  const ask = askOf({ health, assurance, service, pipeline, d });
  const active = d.services.filter((s) => s.status === "active");
  const mrr = round(sum(active, "mrc"));
  const yearAgo = now - 365 * DAY;
  const mrrThen = round(sum(d.services.filter((s) => s.activatedAt != null && s.activatedAt <= yearAgo && (s.ceasedAt == null || s.ceasedAt > yearAgo) && s.status !== "pending"), "mrc"));
  const ranked = revenue.segments.filter((s) => s.variancePct != null && s.ytdPlan > 0).sort((a, b) => b.variancePct - a.variancePct);
  return {
    at: iso(now),
    day: dohaDay(now),
    ceo: CEO,
    headline: {
      mrrQar: mrr,
      arrQar: mrr * 12,
      mrrGrowthPct: mrrThen ? round(((mrr - mrrThen) / mrrThen) * 100, 1) : null,
      activeServices: active.length,
      clients: CLIENTS.length,
      monthQar: revenue.months.find((m) => m.current)?.actualTotal ?? null,
      ytdQar: revenue.ytd.actualQar,
      ytdPlanQar: revenue.ytd.planQar,
      ytdVariancePct: revenue.ytd.variancePct,
      ytdAttainmentPct: revenue.ytd.attainmentPct,
      forecastQar: revenue.fullYear.forecastQar,
      fullYearPlanQar: revenue.fullYear.planQar,
      bestSegment: ranked[0] ? { id: ranked[0].id, label: ranked[0].label, variancePct: ranked[0].variancePct } : null,
      worstSegment: ranked.at(-1) ? { id: ranked.at(-1).id, label: ranked.at(-1).label, variancePct: ranked.at(-1).variancePct } : null,
      availability30: service.availability30,
      r5: service.quarter.r5.value,
      r6: service.quarter.r6.value,
      creditsQuarterQar: service.quarter.creditsQar,
      majorIncidents90: service.majorsCount,
      reputationalRisk: service.reputationalRisk,
      csat: customers.csat,
      nps: customers.nps,
      complaintsOpen: customers.complaints.open,
      atRiskClients: health.totals.atRisk,
      watchClients: health.totals.watch,
      revenueAtRiskQar: health.totals.revenueAtRiskQar,
      pipelineQar: pipeline.valueQar,
      pipelineWeightedQar: pipeline.weightedQar,
      aiValueQar: aiValue.totalQar,
      valueMonthQar: value.totals.valueQar,
      missionsRunning: live?.today?.totals?.running ?? null,
      missionsCompletedToday: live?.today?.totals?.completed ?? null,
      assuranceFoundQar: assurance.totals.foundQar,
      programmesRed: programmes.filter((p) => p.rag === "red").length,
      programmesAmber: programmes.filter((p) => p.rag === "amber").length,
    },
    revenue,
    pipeline,
    growth,
    service,
    customers,
    saves,
    aiValue,
    value,
    workforce: workforceToday(live),
    programmes,
    assurance: { totals: assurance.totals, recoveredThisYear: assurance.recoveredThisYear, byType: assurance.byType.map(({ rule, ...t }) => t), top: assurance.findings.filter((f) => f.status !== "dismissed").slice(0, 5).map((f) => ({ id: f.id, type: f.type, typeLabel: f.typeLabel, title: f.title, clientShort: f.clientShort, amountQar: f.amountQar, status: f.status, statusLabel: f.statusLabel, owner: f.owner.team })) },
    decisions,
    ask,
    segments: SEGMENTS.map((s) => ({ ...s, labelAr: SEGMENT_AR[s.id] })),
  };
}

// ---------- the morning brief ----------
export const BRIEF_AREAS = ["network", "customers", "money", "risks", "decisions"];
const signed = (v) => (v == null ? "–" : `${v >= 0 ? "+" : "−"}${Math.abs(v)}%`);
const pctOf = (v) => (v == null ? "–" : `${round(v * 100, 1)}%`);
const KIND_AR = { cut: "قطع في كابل الألياف", degrade: "تدهور في أداء الألياف على الكابل", dig: "أعمال حفر قرب الكابل", water: "تسرّب مياه إلى وصلة الألياف", power: "انقطاع التيار الكهربائي في" };

function headlineOf(s, lang) {
  const p = dohaParts(Date.parse(s.at));
  return lang === "ar" ? `صباح الخير، ${CEO.shortAr} — ${WEEKDAY_AR[p.weekday]} ${p.day} ${MONTH_AR[p.m]} ${p.y}` : `Good morning, ${CEO.short}: ${WEEKDAY_EN[p.weekday]} ${p.day} ${MONTH_EN_LONG[p.m]} ${p.y}`;
}

/** The morning brief from the summary by rules, in English or Arabic (numbers as digits): 5 to 7 bullets. */
export function ruleBrief(s, lang = "en") {
  const ar = lang === "ar";
  const h = s.headline;
  const sv = s.service;
  const cu = s.customers;
  const rv = s.revenue;
  const a = s.assurance.totals;
  const v = s.aiValue;
  const mv = s.value?.totals ?? null;
  const live = sv.live.incidents[0] ?? null;
  const worst = sv.worstMajor;
  const best = h.bestSegment;
  const lagging = h.worstSegment;
  const atRisk = cu.health.atRiskClients.filter((c) => c.tier === "at_risk");
  const q = sv.quarter;
  const bullets = [];
  const add = (area, text) => bullets.push({ area, text });
  if (ar) {
    add("network", live ? `الشبكة: ${KIND_AR[live.kind] ?? "عطل في"} ${live.target} حاليًا؛ الدوائر المتوقفة: ${sv.live.down}، والدوائر على المسار البديل: ${sv.live.rerouted}، والتعويضات المعرّضة للخطر ${qarAr(sv.live.creditsAtRiskQar)}، وخطة الاستعادة قيد التنفيذ.` : `الشبكة: بلغت نسبة التوافر ${sv.availability30}% خلال آخر 30 يومًا، ولا يوجد أي قطع في الكابلات حاليًا؛ الأعطال قيد الإصلاح: ${sv.tickets.open} (منها بأولوية P1: ${sv.tickets.p1}).`);
    add("network", `مستويات الخدمة في ${q.label.replace(/^Q(\d) (\d+)/, (m, n, y) => `الربع ${["الأول", "الثاني", "الثالث", "الرابع"][Number(n) - 1]} من ${y}`)}: نسبة إصلاح الأعطال خلال ${SLA.frtWorkingHours} ساعة عمل (R6) ‏${pctOf(q.r6.value)} مقابل مستهدف ${pctOf(SLA.frtTarget)}، ونسبة التوريد خلال ${SLA.supplyWorkingDays} أيام عمل (R5) ‏${pctOf(q.r5.value)} مقابل مستهدف ${pctOf(SLA.supplyTarget)}؛ وتعويضات الخدمة المدفوعة ${qarAr(q.creditsQar)}.`);
    add("money", `الإيرادات: ${qarAr(h.monthQar)} هذا الشهر، و${qarAr(h.ytdQar)} منذ بداية العام بنسبة ${h.ytdAttainmentPct}% من الخطة، والإيرادات السنوية المتكررة ${qarAr(h.arrQar)}.${best && lagging && best.id !== lagging.id ? ` الأفضل أداءً قطاع ${SEGMENT_AR[best.id]} بفارق ${signed(best.variancePct)} عن الخطة، والأقل قطاع ${SEGMENT_AR[lagging.id]} بفارق ${signed(lagging.variancePct)}.` : ""}`);
    add("customers", `العملاء: المعرّضون للخطر ${h.atRiskClients}${atRisk.length ? ` (${listAr(atRisk.slice(0, 3).map((c) => nameAr(c.id)))})` : ""}، وتحت المراقبة ${h.watchClients}، والإيرادات السنوية المعرّضة للخطر ${qarAr(h.revenueAtRiskQar)}؛ ومتوسط رضا العملاء ${cu.csat ?? "–"} من 5 في آخر المراجعات، والشكاوى المفتوحة ${cu.complaints.open} (المصعّدة منها ${cu.complaints.escalated}).`);
    if (worst) add("risks", `المخاطر: الحوادث الكبرى خلال 90 يومًا: ${sv.majorsCount}؛ أشدها ${worst.id} في ${dayAr(Date.parse(worst.openedAt))}: الخدمات المتوقفة ${worst.servicesDown} لدى ${worst.clients} من العملاء${worst.ugnClients.length ? "، ومنهم جهات في الشبكة الحكومية الموحدة" : ""}؛ وتصاريح الحفر النشطة قرب الكابلات: ${sv.permitsActive}.`);
    add("money", `ضمان الإيرادات: رُصد ${qarAr(a.foundQar)} (عدد الحالات ${a.findings})، ${a.inRecoveryQar > 0 ? `منها ${qarAr(a.inRecoveryQar)} قيد الاسترداد` : "ولم يبدأ استرداد أي منها بعد"}؛ ${mv ? `وخلال هذا الشهر تجنّبت القوى العاملة الرقمية تعويضات بقيمة ${qarAr(mv.creditsAvoidedQar)}، ووفّرت ${mv.daysSaved} يومًا في تسليم الطلبات و${mv.hoursReturned.toLocaleString("en-US")} ساعة عمل` : `ووفّرت القوى العاملة الرقمية ${v.hoursReturned.toLocaleString("en-US")} ساعة عمل وتجنّبت تعويضات بقيمة ${qarAr(v.creditsAvoidedQar)} خلال 90 يومًا`}${v.mttr.reductionPct != null && v.mttr.reductionPct > 0 ? `، وانخفض متوسط زمن الإصلاح بنسبة ${v.mttr.reductionPct}%` : ""}.`);
    if (s.decisions.length) add("decisions", `قرارات اليوم: ${s.decisions.slice(0, 3).map((x) => x.ar).join("؛ ")}.`);
  } else {
    add("network", live ? `Network: ${clip(live.title, 80)} now; ${plural(sv.live.down, "circuit")} down, ${sv.live.rerouted} on their diverse route, ${qarShort(sv.live.creditsAtRiskQar)} of credits at risk; the restoration runbook is running.` : `Network: ${sv.availability30}% available over 30 days and no cable cut now; ${plural(sv.tickets.open, "fault")} being repaired (${sv.tickets.p1} P1).`);
    add("network", `Service levels, ${q.label}: R6 ${pctOf(q.r6.value)} of faults repaired within ${SLA.frtWorkingHours} working hours (target ${pctOf(SLA.frtTarget)}), R5 ${pctOf(q.r5.value)} of orders supplied within ${SLA.supplyWorkingDays} working days (target ${pctOf(SLA.supplyTarget)}); ${qarShort(q.creditsQar)} of credits paid.`);
    add("money", `Money: ${qarShort(h.monthQar)} billed this month and ${qarShort(h.ytdQar)} year to date, ${h.ytdAttainmentPct}% of plan; ARR ${qarShort(h.arrQar)}.${best && lagging && best.id !== lagging.id ? ` ${best.label} ${signed(best.variancePct)} to plan, ${lagging.label} ${signed(lagging.variancePct)}.` : ""}`);
    add("customers", `Clients: ${h.atRiskClients} at risk${atRisk.length ? ` (${listEn(atRisk.slice(0, 3).map((c) => c.short))})` : ""} and ${h.watchClients} to watch, ${qarShort(h.revenueAtRiskQar)} of annual revenue at risk; CSAT ${cu.csat ?? "–"} of 5 at the latest reviews; ${plural(cu.complaints.open, "complaint")} open, ${cu.complaints.escalated} escalated.`);
    if (worst) add("risks", `Risks: ${plural(sv.majorsCount, "major incident")} in 90 days; the worst, ${worst.id} on ${dayText(Date.parse(worst.openedAt))} (${clip(worst.title, 70)}), took ${worst.servicesDown} services down at ${worst.clients} clients${worst.ugnClients.length ? ", the UGN among them" : ""}; ${plural(sv.permitsActive, "dig permit")} active near the cables.`);
    add("money", `Revenue assurance: ${qarShort(a.foundQar)} found in ${plural(a.findings, "finding")}, ${a.inRecoveryQar > 0 ? `${qarShort(a.inRecoveryQar)} in recovery` : "none in recovery yet"}; ${mv ? `this month the AI workforce avoided ${qarShort(mv.creditsAvoidedQar)} of credits, saved ${plural(mv.daysSaved, "day")} on orders and returned ${mv.hoursReturned.toLocaleString("en-US")} hours` : `the AI workforce returned ${v.hoursReturned.toLocaleString("en-US")} hours and avoided ${qarShort(v.creditsAvoidedQar)} of credits in 90 days`}${v.mttr.reductionPct != null && v.mttr.reductionPct > 0 ? `, with repair times down ${v.mttr.reductionPct}%` : ""}.`);
    if (s.decisions.length) add("decisions", `Decisions for you today: ${s.decisions.slice(0, 3).map((x) => x.en).join("; ")}.`);
  }
  return { lang: ar ? "ar" : "en", dir: ar ? "rtl" : "ltr", day: s.day, headline: headlineOf(s, ar ? "ar" : "en"), bullets: bullets.slice(0, 7), source: "rules", model: null, at: s.at };
}

/** The facts the AI writes the brief from: the summary, compact. */
function briefFacts(s) {
  const h = s.headline;
  return {
    date: s.day,
    ceo: CEO.name,
    network: { availability30Pct: s.service.availability30, faultsBeingRepaired: s.service.tickets.open, p1: s.service.tickets.p1, liveIncidents: s.service.live.incidents.map((i) => ({ id: i.id, kind: i.kind, title: i.title, target: i.target })), circuitsDownNow: s.service.live.down, circuitsReroutedNow: s.service.live.rerouted, creditsAtRiskNowQar: s.service.live.creditsAtRiskQar },
    serviceLevels: { quarter: s.service.quarter.label, r6Pct: s.service.quarter.r6.value == null ? null : round(s.service.quarter.r6.value * 100, 1), r6TargetPct: 90, r5Pct: s.service.quarter.r5.value == null ? null : round(s.service.quarter.r5.value * 100, 1), r5TargetPct: 95, creditsPaidQar: s.service.quarter.creditsQar },
    money: { mrrQar: h.mrrQar, arrQar: h.arrQar, billedThisMonthQar: h.monthQar, ytdQar: h.ytdQar, ytdPlanQar: h.ytdPlanQar, ytdAttainmentPct: h.ytdAttainmentPct, segments: s.revenue.segments.map((x) => ({ segment: x.label, segmentAr: x.labelAr, ytdQar: x.ytd, toPlanPct: x.variancePct })), pipelineQar: h.pipelineQar, pipelineWeightedQar: h.pipelineWeightedQar },
    customers: { atRisk: s.customers.health.atRiskClients.filter((c) => c.tier === "at_risk").map((c) => ({ client: c.short, clientAr: nameAr(c.id), score: c.score, revenueAtRiskQar: c.revenueAtRiskQar, why: c.topDriver })), watch: h.watchClients, revenueAtRiskQar: h.revenueAtRiskQar, csat: s.customers.csat, nps: s.customers.nps, complaintsOpen: s.customers.complaints.open, complaintsEscalated: s.customers.complaints.escalated },
    risks: { majorIncidents90: s.service.majorsCount, worst: s.service.worstMajor ? { id: s.service.worstMajor.id, date: s.service.worstMajor.openedAt?.slice(0, 10), title: s.service.worstMajor.title, servicesDown: s.service.worstMajor.servicesDown, clients: s.service.worstMajor.clients, ugn: s.service.worstMajor.ugnClients } : null, digPermitsActive: s.service.permitsActive, programmesOffTrack: s.programmes.filter((p) => p.rag !== "green").map((p) => ({ name: p.name, nameAr: p.nameAr, rag: p.rag, risk: p.risks[0] ?? null })) },
    revenueAssurance: { foundQar: s.assurance.totals.foundQar, findings: s.assurance.totals.findings, inRecoveryQar: s.assurance.totals.inRecoveryQar },
    aiWorkforce: { hoursReturned90d: s.aiValue.hoursReturned, creditsAvoided90dQar: s.aiValue.creditsAvoidedQar, mttrReductionPct: s.aiValue.mttr.reductionPct, thisMonth: s.value?.totals ?? null, missionsRunningNow: s.headline.missionsRunning, missionsCompletedToday: s.headline.missionsCompletedToday, notableToday: (s.workforce?.today?.notable ?? []).slice(0, 3).map((n) => n.sentence) },
    decisions: s.decisions.map((x) => ({ en: x.en, ar: x.ar })),
  };
}

const ARABIC = /[\u0600-\u06FF]/;
/** The AI's brief, checked: 5 to 7 bullets in the language asked, each with an area; null when it is not usable. */
async function aiBrief(s, lang, draft) {
  if (!config.chat?.endpoint || !config.chat?.deployment) return null;
  const ar = lang === "ar";
  const style = ar
    ? 'Write in Modern Standard Arabic (فصحى), formal and concise, as the executive office of a Qatari government-owned company would. Write every number as digits (0-9), amounts as "… ريال قطري" or "… مليون ريال قطري", and keep codes as they are (MI-26-046, R5, R6, UGN, QNBN, client IDs). Use the Arabic client and segment names given (clientAr, segmentAr, nameAr).'
    : "Write in clear British English for a chief executive: short, direct, no jargon beyond QNBN's own terms (UGN, R5, R6, CRA).";
  try {
    const result = await chatJson(
      [
        { role: "system", content: `You are the chief of staff of ${CEO.name}, CEO of Qatar National Broadband Network (QNBN), Qatar's national passive fibre provider. Write his morning brief for today from ONLY the JSON facts given: 5 to 7 bullets covering, in this order, the network, the customers, the money, the risks and the decisions that need him today. Each bullet starts with a one- or two-word label and a colon, has at most 40 words, and quotes figures exactly as given. Never invent clients, numbers or events. ${style} Return JSON only: {"headline": "a greeting with today's date, max 12 words", "bullets": [{"area": "network" | "customers" | "money" | "risks" | "decisions", "text": "..."}]}.` },
        { role: "user", content: JSON.stringify({ facts: briefFacts(s), draft: draft.bullets.map((b) => b.text) }).slice(0, 14_000) },
      ],
      { maxTokens: 1400, timeoutMs: 30_000 },
    );
    const bullets = (Array.isArray(result?.bullets) ? result.bullets : [])
      .map((b) => ({ area: BRIEF_AREAS.includes(b?.area) ? b.area : "network", text: clip(b?.text, 360) }))
      .filter((b) => b.text && (!ar || ARABIC.test(b.text)));
    if (bullets.length < 5) return null;
    return { ...draft, headline: clip(result.headline, 120) || draft.headline, bullets: bullets.slice(0, 7), source: "ai", model: config.chat.deployment };
  } catch (error) {
    console.warn("[noc] the morning brief fell back to rules:", clip(error.message, 160));
    return null;
  }
}

// ---------- the day's briefs, kept ----------
export const events = new EventEmitter();
let state = { version: 1, briefs: {} };
let write = null;
const save = () => (write ??= writeQueue(nocFile("executive"), "noc-executive"))(JSON.stringify(state, null, 1));
const writing = new Map();

export async function load() {
  const data = await readJson(nocFile("executive"));
  if (data?.version === 1) state = { version: 1, briefs: data.briefs ?? {} };
}
/** Follows the CEO's missions: a recovery QNBN Finance approved puts its findings in recovery. */
export function start() {
  followCeoMissions({ recover: recoverFinding }).catch(() => {});
}
export async function reset() {
  state = { version: 1, briefs: {} };
  await save();
  events.emit("change");
}

const langOf = (lang) => (String(lang ?? "").toLowerCase().startsWith("ar") ? "ar" : "en");
/** Today's brief in a language if one was written today, else null. */
export function cachedBrief(lang = "en", now = Date.now()) {
  return state.briefs[`${dohaDay(now)}|${langOf(lang)}`] ?? null;
}

/**
 * The CEO's morning brief in English or Arabic: written once a day by the AI model from executiveSummary() (the rules
 * write it when the model is not there or its answer does not hold up), kept for the day; `refresh` writes it again.
 */
export async function morningBrief({ lang = "en", refresh = false, records = qnbn, twin = networkTwin, now = Date.now(), summary = null, liveValue = liveSource, ai = true } = {}) {
  const l = langOf(lang);
  const key = `${dohaDay(now)}|${l}`;
  if (!refresh && state.briefs[key]) return state.briefs[key];
  if (writing.has(key)) return writing.get(key);
  const job = (async () => {
    const s = summary ?? (await executiveSummary({ records, twin, now, liveValue }));
    const draft = ruleBrief(s, l);
    const brief = { ...((ai ? await aiBrief(s, l, draft) : null) ?? draft), at: new Date().toISOString() };
    state.briefs[key] = brief;
    // The day's briefs and the two days before: nothing older is kept.
    const keep = new Set([0, 1, 2].map((n) => dohaDay(now - n * DAY)));
    for (const k of Object.keys(state.briefs)) if (!keep.has(k.split("|")[0])) delete state.briefs[k];
    await save();
    events.emit("change");
    return brief;
  })().finally(() => writing.delete(key));
  writing.set(key, job);
  return job;
}

export const service = { name: "executive", load, start, reset, events };
