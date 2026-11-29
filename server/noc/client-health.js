// The health of every QNBN client, for the CEO and the account managers. Each client's score (0 to 100) is built from
// what it lives with: availability against the objective of its SLA profile, outages and repair-time breaches in the
// last 90 days, service credits, complaints, billing disputes, overdue invoices, the renewal of its framework agreement,
// its growth and what it said at its service reviews. Each driver costs points (the drivers list says how many and why),
// growth earns a few back; the tier follows the score (healthy, watch, at risk). With it: the revenue at risk, the
// actions that would move the client, in plain words, and the signals for more business. Everything is read from QNBN's
// live records (server/qnbn.js); the score is a pure function of a client's facts (scoreClient), so it can be checked.
// This module also keeps the read of QNBN's records the CEO's views share (snapshot) and the revenue segments.
import { qnbn } from "../qnbn.js";
import { NETWORK } from "../network-twin.js";
import { accountManagerOf } from "../qnbn-commercial.js";
import { CLIENTS, DAY, dohaDay, dohaMidnight, PRODUCTS, QNBN_ANCHOR, quote, round, SLA_PROFILES } from "../qnbn-data.js";

const table = (entries) => Object.assign(Object.create(null), Object.fromEntries(entries));
const CLIENT = table(CLIENTS.map((c) => [c.id, c]));
const SITE = table(NETWORK.sites.map((s) => [s.id, s]));
const SEGMENT = table(NETWORK.segments.map((s) => [s.id, s]));
const ms = (iso) => (iso == null ? null : typeof iso === "number" ? iso : Number.isFinite(Date.parse(iso)) ? Date.parse(iso) : null);
const sum = (list, key) => list.reduce((s, x) => s + (Number(typeof key === "function" ? key(x) : x[key]) || 0), 0);
const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));
const lower = (text) => String(text ?? "").toLowerCase().trim();
export const qarText = (n) => `QAR ${Math.round(n ?? 0).toLocaleString("en-US")}`;
/** QAR as the headlines say it: QAR 4.2M, QAR 386k, QAR 9,400. */
export const qarShort = (n) => {
  const v = Math.round(n ?? 0);
  const a = Math.abs(v);
  if (a >= 1e6) return `QAR ${(v / 1e6).toFixed(a >= 1e8 ? 0 : a >= 1e7 ? 1 : 2)}M`;
  if (a >= 1e5) return `QAR ${Math.round(v / 1000)}k`;
  return qarText(v);
};
export const dayText = (t) => (t == null ? "–" : new Date(t).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Qatar" }));
const plural = (n, word, many = `${word}s`) => `${Number(n).toLocaleString("en-US")} ${n === 1 ? word : many}`;
const byKey = (list, key = "client") => {
  const map = new Map();
  for (const x of list) {
    const k = x[key];
    if (!map.has(k)) map.set(k, []);
    map.get(k).push(x);
  }
  return map;
};

// ---------- QNBN's revenue segments ----------
/** QNBN's revenue segments as the CEO reads them (colocation by product, the others by client). */
export const SEGMENTS = [
  { id: "ugn", label: "UGN & government", detail: "The Unified Government Network: ministries, security, municipality, utilities and public bodies" },
  { id: "operators", label: "Operators (wholesale)", detail: "Ooredoo and Vodafone Qatar: mobile backhaul, GPON wholesale access and central office links" },
  { id: "private", label: "Private fibre networks", detail: "Real estate, healthcare, oil & gas and education networks" },
  { id: "enterprise", label: "Enterprise", detail: "Banks, broadcasters, hyperscalers, the airport, venues and events" },
  { id: "colocation", label: "Colocation", detail: "Racks and cross-connects in QNBN's six central offices" },
  { id: "international", label: "International (GBI)", detail: "Gulf Bridge International: subsea capacity landed in Doha" },
];
export const SEGMENT_LABEL = table(SEGMENTS.map((s) => [s.id, s.label]));
const PRIVATE_SECTORS = new Set(["Health", "Education", "Energy", "Real estate & hospitality"]);
/** A client's segment: GBI international, the operators wholesale, government bodies the UGN, then private networks or enterprise. */
export function clientSegment(client) {
  const c = typeof client === "string" ? CLIENT[client] : client;
  if (!c) return "enterprise";
  if (c.type === "International carrier") return "international";
  if (c.sector === "Telecom operators") return "operators";
  if (["Government", "Regulator"].includes(c.type) && !["Health", "Education"].includes(c.sector)) return "ugn";
  if (PRIVATE_SECTORS.has(c.sector)) return "private";
  return "enterprise";
}
/** A fibre service's segment: racks and cross-connects are colocation, whoever rents them. */
export const segmentOf = (service, client = CLIENT[service?.client]) => (["COLO", "XC"].includes(service?.product) ? "colocation" : clientSegment(client));

/** A client by ID, short name or name ("Vodafone", "MoPH", "ACC-HMC"). */
export function findClient(text) {
  const q = lower(text);
  if (!q) return null;
  return CLIENTS.find((c) => lower(c.id) === q || lower(c.short) === q || lower(c.name) === q || lower(c.id) === `acc-${q}`) ?? CLIENTS.find((c) => lower(`${c.name} ${c.short}`).includes(q)) ?? null;
}

// ---------- the read of QNBN's records the CEO's views share ----------
/**
 * How far QNBN's generated history has been moved forward (server/qnbn.js moves it so it always ends yesterday): the
 * invoices keep their calendar dates, the services move, so comparing them needs it.
 */
export const historyShift = (now = Date.now()) => dohaMidnight(dohaDay(now)) - dohaMidnight(QNBN_ANCHOR);

const service = (s) => ({ id: s.id, client: s.client, name: s.name, product: s.product, status: s.status, criticality: s.criticality, sla: s.sla, mrc: s.mrc ?? 0, nrc: s.nrc ?? 0, distanceKm: s.distanceKm ?? 0, connections: s.connections ?? 1, homes: s.homes ?? 0, protection: s.protection ?? null, path: s.path ?? [], aEnd: s.aEnd, bEnd: s.bEnd, flagship: Boolean(s.flagship), showcase: Boolean(s.showcase), order: s.order ?? null, region: s.region, activatedAt: ms(s.activatedOn), ceasedAt: ms(s.ceasedOn) });
const ticket = (t) => ({ id: t.id, client: t.client, service: t.service, services: t.services ?? [t.service], product: t.product, priority: t.priority, cause: t.cause, causeLabel: t.causeLabel, detectedBy: t.detectedBy, title: t.title, segment: t.segment ?? null, openedAt: ms(t.openedAt), restoredAt: ms(t.restoredAt), frtHours: t.frtHours ?? null, frtTargetHours: t.frtTargetHours ?? null, slaProfile: t.slaProfile, outage: Boolean(t.outage), excused: Boolean(t.excused), breach: Boolean(t.breach), hoursOver: t.hoursOver ?? 0, creditQar: t.creditQar ?? 0, status: t.status, incident: t.incident ?? null });
const incident = (i) => ({ id: i.id, title: i.title, segment: i.segment ?? null, site: i.site ?? null, permit: i.permit ?? null, cause: i.cause, causeLabel: i.causeLabel, openedAt: ms(i.openedAt), restoredAt: ms(i.restoredAt), durationH: i.durationH ?? null, servicesDown: i.servicesDown ?? 0, servicesRerouted: i.servicesRerouted ?? 0, clients: i.clients ?? 0, clientIds: i.clientIds ?? [], tickets: i.tickets ?? [], creditsQar: i.creditsQar ?? 0, repairQar: i.repairQar ?? 0, recoveryQar: i.recoveryQar ?? 0, cellsAffected: i.cellsAffected ?? 0, homesAffected: i.homesAffected ?? 0, contractor: i.contractor ?? null, status: i.status ?? (i.restoredAt ? "resolved" : "open"), live: Boolean(i.live), region: i.region });
const order = (o) => ({ id: o.id, client: o.client, product: o.product, title: o.title, status: o.status, stage: o.stage, orderedAt: ms(o.orderedAt), committedAt: ms(o.committedAt), rfsAt: ms(o.rfsAt), atRisk: Boolean(o.atRisk), connections: o.connections ?? 1, mrc: o.mrc ?? 0, nrc: o.nrc ?? 0, quoteQar: o.quoteQar ?? 0, service: o.service ?? null, delayDays: o.delayDays ?? 0, onTime: o.onTime !== false, rfsBuilding: Boolean(o.rfsBuilding), supplyDays: o.supplyDays ?? null, aEnd: o.aEnd, bEnd: o.bEnd });
const complaint = (c) => ({ id: c.id, client: c.client, category: c.category, categoryLabel: c.categoryLabel ?? c.category, severity: c.severity, status: c.status, open: Boolean(c.open), escalation: c.escalation ?? 0, escalationLabel: c.escalationLabel ?? null, overdue: Boolean(c.overdue), subject: c.subject, openedAt: ms(c.openedAt), ageDays: c.ageDays ?? 0, related: c.related ?? null, relatedType: c.relatedType ?? null, rootCause: c.rootCause ?? null, compensationQar: c.compensationQar ?? 0, resolution: c.resolution ?? null, channel: c.channel });
const dispute = (x) => ({ id: x.id, client: x.client, invoice: x.invoice, reason: x.reason, reasonLabel: x.reasonLabel, amount: x.amount ?? 0, status: x.status, open: Boolean(x.open), noticeAt: ms(x.noticeAt), negotiationDueAt: ms(x.negotiationDueAt), negotiationOverdue: Boolean(x.negotiationOverdue), escalatedAt: ms(x.escalatedAt), craAt: ms(x.craAt) });
const invoice = (i) => ({ id: i.id, client: i.client, period: i.period, periodStartAt: ms(i.periodStartAt), periodEndAt: ms(i.periodEndAt), issuedAt: ms(i.issuedAt), dueAt: ms(i.dueAt), total: i.total ?? 0, balance: i.balance ?? 0, daysOverdue: i.daysOverdue ?? 0, status: i.status, latePaymentCharge: i.latePaymentCharge ?? 0, lastPaymentAt: ms(i.lastPaymentAt), disputed: i.disputed ?? 0, paid: i.paid ?? 0, live: Boolean(i.live), lines: Array.isArray(i.lines) ? i.lines : null, payments: (i.payments ?? []).map((p) => ({ ...p, at: ms(p.at) })) });
const agreement = (a) => ({ id: a.id, type: a.type, client: a.client, title: a.title, status: a.status, edition: a.edition ?? null, noticeByAt: ms(a.noticeByAt), termStartAt: ms(a.termStartAt), termEndAt: ms(a.termEndAt), daysToNotice: a.daysToNotice ?? null, monthlyValue: a.monthlyValue ?? 0, qnbnRepresentative: a.qnbnRepresentative ?? null, clientRepresentative: a.clientRepresentative ?? null });
const review = (r) => ({ id: r.id, client: r.client, status: r.status, cadence: r.cadence, period: r.period, heldAt: ms(r.heldAt), csat: r.csat ?? null, nps: r.nps ?? null, breaches: r.breaches ?? 0, complaints: r.complaints ?? 0, availability: r.availability ?? null, actions: r.actions ?? [] });
const claim = (c) => ({ id: c.id, incident: c.incident ?? null, ticket: c.ticket ?? null, permit: c.permit ?? null, permitHolder: c.permitHolder ?? null, contractor: c.contractor ?? null, segment: c.segment ?? null, damageAt: ms(c.damageAt), raisedAt: ms(c.raisedAt), claimQar: c.claimQar ?? 0, recoveredQar: c.recoveredQar ?? 0, status: c.status, outcome: c.outcome ?? null, closedAt: ms(c.closedAt) });
const permit = (p) => ({ id: p.id, authority: p.authority, holder: p.holder, project: p.project, segment: p.segment, km: p.km, startsAt: ms(p.startsAt), endsAt: ms(p.endsAt), distanceM: p.distanceM ?? null, risk: p.risk ?? null, state: p.state, incident: p.incident ?? null });
const job = (j) => ({ id: j.id, kind: j.kind, ticket: j.ticket ?? null, order: j.order ?? null, incident: j.incident ?? null, type: j.type, crew: j.crew, contractor: j.contractor, region: j.region, dispatchedAt: ms(j.dispatchedAt), arrivedAt: ms(j.arrivedAt), completedAt: ms(j.completedAt), travelMin: j.travelMin ?? null, workMin: j.workMin ?? null, status: j.status });
const opportunity = (o) => ({ id: o.id, client: o.client, title: o.title, product: o.product, connections: o.connections ?? 1, mrc: o.mrc ?? 0, nrc: o.nrc ?? 0, value: o.value ?? 0, stage: o.stage, probability: o.probability ?? 0, closeAt: ms(o.closeAt), source: o.source ?? null, order: o.order ?? null });

const SNAPSHOT_MS = 15_000;
let cached = null;

/**
 * QNBN's records as the CEO's views read them (times in epoch milliseconds), read once and shared for a few seconds:
 * services, tickets, incidents, orders, complaints, disputes, invoices (a period's invoices once: the history's own
 * when a live copy of the same period exists), agreements, reviews, claims, permits, field jobs, the clients' summaries
 * and, when first asked for, the sales pipeline. `records` is server/qnbn.js's `qnbn` (the tests pass the same).
 */
export function snapshot({ records = qnbn, now = Date.now() } = {}) {
  if (cached && cached.records === records && Math.abs(now - cached.now) < SNAPSHOT_MS) return cached.data;
  const all = { limit: 10_000_000 };
  const invoices = records.invoices(all).items.map(invoice);
  // A period the history covers is billed once: a live run for the same period (left from an earlier history) is dropped.
  const historyPeriods = new Set(invoices.filter((i) => !i.live).map((i) => `${i.client}|${i.period}`));
  const data = {
    now,
    shift: historyShift(now),
    services: records.services(all).items.map(service),
    tickets: records.tickets(all).items.map(ticket),
    incidents: records.incidents().map(incident),
    orders: records.orders(all).items.map(order),
    complaints: records.complaints(all).items.map(complaint),
    disputes: records.disputes().items.map(dispute),
    invoices: invoices.filter((i) => !i.live || !historyPeriods.has(`${i.client}|${i.period}`)),
    agreements: records.agreements().items.map(agreement),
    reviews: records.reviews().items.map(review),
    claims: records.claims().items.map(claim),
    permits: records.permits().map(permit),
    jobs: records.jobs({ days: 120 }).map(job),
    clients: table(records.clients().map((c) => [c.id, c])),
  };
  let pipeline = null;
  Object.defineProperty(data, "opportunities", {
    enumerable: true,
    get: () => (pipeline ??= CLIENTS.flatMap((c) => (records.client(c.id)?.opportunities ?? []).map(opportunity))),
  });
  data.by = {
    services: byKey(data.services),
    tickets: byKey(data.tickets),
    complaints: byKey(data.complaints),
    disputes: byKey(data.disputes),
    invoices: byKey(data.invoices),
    orders: byKey(data.orders),
    reviews: byKey(data.reviews),
    agreements: byKey(data.agreements.filter((a) => a.type === "msfa")),
  };
  const lineCache = new Map();
  data.invoiceLines = (id, live = false) => {
    const key = `${id}|${live ? 1 : 0}`;
    if (lineCache.has(key)) return lineCache.get(key);
    let lines = null;
    try {
      // An invoice of the history and a live one can share an ID: only the record asked for gives its lines.
      const full = records.invoice(id);
      lines = full && Boolean(full.live) === Boolean(live) && Array.isArray(full.lines) ? full.lines : null;
    } catch {
      lines = null;
    }
    lineCache.set(key, lines);
    return lines;
  };
  cached = { records, now, data };
  return data;
}
/** Forget the shared read (after a change the caller made itself). */
export const freshSnapshot = () => void (cached = null);

// ---------- the score ----------
/**
 * The rules behind every score, so the page can show them: points each driver can cost, the tiers, the availability
 * objectives by SLA profile, and the share of a client's annual revenue its tier puts at risk.
 */
export const HEALTH_RULES = {
  tiers: [
    { id: "healthy", label: "Healthy", min: 80 },
    { id: "watch", label: "Watch", min: 60 },
    { id: "at_risk", label: "At risk", min: 0 },
  ],
  drivers: [
    { key: "availability", label: "Availability", max: 12, rule: "4 points for every 0.1 percentage point below the objective of the client's SLA profile (30 days)" },
    { key: "outages", label: "Outages and repair-time breaches", max: 18, rule: "3 points a breach of the repair time and 2 a major incident that took its services down, in 90 days, and 3 for every repeat outage on the same cable" },
    { key: "credits", label: "Service credits", max: 6, rule: "6 points when credits reach 1% of the client's billing over 90 days, in proportion below that" },
    { key: "complaints", label: "Complaints", max: 14, rule: "3 points an open complaint, 4 more if escalated, 2 more if past its 10 working days, and 1 for every complaint beyond two in 90 days" },
    { key: "disputes", label: "Billing disputes", max: 10, rule: "4 points an open dispute, 3 more when escalated to senior management or the CRA" },
    { key: "overdue", label: "Overdue invoices", max: 10, rule: "3 points for every month of charges overdue, 2 more when the oldest is over 60 days" },
    { key: "satisfaction", label: "Service reviews", max: 12, rule: "7 points for every CSAT point below 4.5 and 1 for every 4 NPS points below 40 (the latest reviews)" },
    { key: "renewal", label: "Renewal decision", max: 8, rule: "4 points when the framework agreement's notice date is within 6 months, 6 within 3, 8 within 1" },
    { key: "growth", label: "Growth", max: 10, rule: "1.5 points for every 1% the monthly charges fell over 12 months; growth, orders and pipeline earn up to 3 back" },
  ],
  availabilityObjective: { Critical: 99.95, Enhanced: 99.9, Standard: 99.8 },
  exposure: { healthy: 0, watch: 0.05, at_risk: 0.15 },
  renewalFactor: 1.5,
  maxExposure: 0.3,
  note: "Revenue at risk: the client's annual revenue times the share its tier puts at risk (downgrades, services moved to the operator's own fibre, a renewal lost), half as much again when its renewal decision falls within 6 months.",
};
const DRIVER = table(HEALTH_RULES.drivers.map((d) => [d.key, d]));
export const TIER_LABEL = table(HEALTH_RULES.tiers.map((t) => [t.id, t.label]));
/** The tier of a score: healthy from 80, watch from 60, at risk below. */
export const tierOf = (score) => HEALTH_RULES.tiers.find((t) => score >= t.min)?.id ?? "at_risk";

/**
 * A client's score from its facts (all optional numbers): availability and its objective (%), breaches90, majors90,
 * repeatOutages (the most outages on one cable in 90 days), credits90Qar, mrcQar, complaintsOpen, complaintsEscalated,
 * complaintsOverdue, complaints90, disputesOpen, disputesEscalated, overdueQar, oldestOverdueDays, csat, nps, renewalDays (days to
 * the framework agreement's notice date, null when it is not within the next 6 months), growthPct (12 months), orders90
 * and pipelineQar. Returns the score, its tier, the points lost and earned back, and each driver with its points.
 */
export function scoreClient(f = {}) {
  const drivers = [];
  const add = (key, points, detail) => {
    const d = DRIVER[key];
    drivers.push({ key, label: d.label, max: d.max, points: round(clamp(points, 0, d.max), 1), detail });
  };
  const mrc = Math.max(0, f.mrcQar ?? 0);
  const availability = f.availability ?? 100;
  const objective = f.availabilityTarget ?? 99.9;
  add("availability", Math.max(0, objective - availability) * 40, `${round(availability, 3)}% over 30 days against the ${objective}% objective`);
  const breaches = f.breaches90 ?? 0;
  const majors = f.majors90 ?? 0;
  const repeat = f.repeatOutages ?? 0;
  add("outages", breaches * 3 + majors * 2 + (repeat >= 2 ? (repeat - 1) * 3 : 0), `${plural(breaches, "repair-time breach", "repair-time breaches")}, ${plural(majors, "major incident")} with services down${repeat >= 2 ? `, ${repeat} outages on one cable` : ""} (90 days)`);
  const credits = f.credits90Qar ?? 0;
  add("credits", mrc > 0 ? (credits / (mrc * 3)) * 600 : credits > 0 ? 6 : 0, `${qarText(credits)} in 90 days${mrc > 0 ? ` (${round((credits / (mrc * 3)) * 100, 2)}% of its billing)` : ""}`);
  const open = f.complaintsOpen ?? 0;
  const escalated = f.complaintsEscalated ?? 0;
  const late = f.complaintsOverdue ?? 0;
  const many = Math.max(0, (f.complaints90 ?? 0) - 2);
  add("complaints", open * 3 + escalated * 4 + late * 2 + many, `${plural(open, "open complaint")}${escalated ? `, ${escalated} escalated` : ""}${late ? `, ${late} past 10 working days` : ""}${f.complaints90 ? ` · ${plural(f.complaints90, "complaint")} in 90 days` : ""}`);
  const disputes = f.disputesOpen ?? 0;
  const disputesUp = f.disputesEscalated ?? 0;
  add("disputes", disputes * 4 + disputesUp * 3, `${plural(disputes, "open dispute")}${disputesUp ? `, ${disputesUp} escalated` : ""}`);
  const overdue = f.overdueQar ?? 0;
  const months = mrc > 0 ? overdue / mrc : overdue > 0 ? 1 : 0;
  add("overdue", months * 3 + ((f.oldestOverdueDays ?? 0) > 60 && overdue > 0 ? 2 : 0), overdue > 0 ? `${qarText(overdue)} overdue (${round(months, 1)} months of charges), the oldest ${f.oldestOverdueDays ?? 0} days` : "Nothing overdue");
  const csatLoss = f.csat == null ? 0 : Math.max(0, 4.5 - f.csat) * 7;
  const npsLoss = f.nps == null ? 0 : Math.max(0, 40 - f.nps) / 4;
  add("satisfaction", csatLoss + npsLoss, f.csat == null && f.nps == null ? "No review held yet" : [f.csat != null ? `CSAT ${f.csat} of 5` : null, f.nps != null ? `NPS ${f.nps}` : null].filter(Boolean).join(" · "));
  const days = f.renewalDays;
  add("renewal", days == null || days < 0 || days > 183 ? 0 : days <= 31 ? 8 : days <= 92 ? 6 : 4, days == null || days < 0 || days > 183 ? "No renewal decision in the next 6 months" : `Notice date in ${plural(days, "day")}`);
  const growth = f.growthPct ?? 0;
  add("growth", growth < 0 ? -growth * 1.5 : 0, `${growth >= 0 ? "+" : ""}${round(growth, 1)}% monthly charges over 12 months`);
  const bonus = round(clamp(Math.max(0, growth) / 4 + ((f.orders90 ?? 0) > 0 ? 1 : 0) + ((f.pipelineQar ?? 0) > 0 ? 1 : 0), 0, 3), 1);
  const lost = round(drivers.reduce((s, d) => s + d.points, 0), 1);
  const score = clamp(Math.round(100 - lost + bonus), 0, 100);
  return { score, tier: tierOf(score), lost, bonus, drivers };
}

/** The share of a client's annual revenue at risk for its tier (half as much again with a renewal decision within 6 months). */
export function exposureOf(tier, renewalDays = null) {
  const base = HEALTH_RULES.exposure[tier] ?? 0;
  const soon = renewalDays != null && renewalDays >= 0 && renewalDays <= 183;
  return round(Math.min(HEALTH_RULES.maxExposure, base * (soon ? HEALTH_RULES.renewalFactor : 1)), 3);
}

// ---------- the facts of one client ----------
const ACTIVE_AT = (s, t) => s.activatedAt != null && s.activatedAt <= t && (s.ceasedAt == null || s.ceasedAt > t) && s.status !== "pending";
const DC_SITES = new Set(NETWORK.sites.filter((s) => s.kind === "dc").map((s) => s.id));
const segName = (id) => (SEGMENT[id] ? `${id}, ${SEGMENT[id].name}` : id);

/** What the score is made of, for one client, from the shared read of the records. */
export function clientFacts(c, d) {
  const now = d.now;
  const since = now - 90 * DAY;
  const services = d.by.services.get(c.id) ?? [];
  const active = services.filter((s) => s.status === "active");
  const mrc = sum(active, "mrc");
  const summary = d.clients[c.id] ?? {};
  const tickets = (d.by.tickets.get(c.id) ?? []).filter((t) => t.openedAt >= since);
  const outages = tickets.filter((t) => t.outage && !t.excused);
  const breaches = tickets.filter((t) => t.breach);
  const serviceOf = table(services.map((s) => [s.id, s]));
  // Outages on one cable: those that hit services without a working diverse route there are what a diverse route fixes.
  const routes = new Map();
  for (const t of outages) {
    if (!t.segment) continue;
    const r = routes.get(t.segment) ?? { segment: t.segment, count: 0, tickets: [], services: new Set() };
    r.count++;
    r.tickets.push(t.id);
    for (const id of t.services) r.services.add(id);
    routes.set(t.segment, r);
  }
  const repeat = [...routes.values()].sort((a, b) => b.count - a.count || a.segment.localeCompare(b.segment))[0] ?? null;
  const repeatUnprotected = repeat ? [...repeat.services].map((id) => serviceOf[id]).filter((s) => s && s.status === "active" && (!s.protection?.length || s.protection.includes(repeat.segment))) : [];
  const majors = d.incidents.filter((i) => i.openedAt >= since && tickets.some((t) => t.incident === i.id && t.outage));
  const complaints = d.by.complaints.get(c.id) ?? [];
  const openComplaints = complaints.filter((x) => x.open);
  const disputes = (d.by.disputes.get(c.id) ?? []).filter((x) => x.open);
  const overdueInvoices = (d.by.invoices.get(c.id) ?? []).filter((i) => i.balance > 0.5 && i.daysOverdue > 0);
  const msfa = (d.by.agreements.get(c.id) ?? [])[0] ?? null;
  const daysToNotice = msfa?.noticeByAt != null ? Math.floor((msfa.noticeByAt - now) / DAY) : null;
  const held = (d.by.reviews.get(c.id) ?? []).filter((r) => r.status === "Held" && r.heldAt <= now).sort((a, b) => b.heldAt - a.heldAt);
  const csatReview = held.find((r) => r.csat != null) ?? null;
  const npsReview = held.find((r) => r.nps != null && r.heldAt >= now - 200 * DAY) ?? null;
  const billedNow = sum(services.filter((s) => ACTIVE_AT(s, now)), "mrc");
  const billedThen = sum(services.filter((s) => ACTIVE_AT(s, now - 365 * DAY)), "mrc");
  const orders = d.by.orders.get(c.id) ?? [];
  const delivered = orders.filter((o) => o.status === "completed" && o.rfsAt >= since);
  const inFlight = orders.filter((o) => o.status === "open");
  const pipeline = d.opportunities.filter((o) => o.client === c.id && o.stage !== "Won");
  // Cabinet rings (R-05, R-06) protect themselves around the ring: a diverse route is for point-to-point links.
  const unprotectedCritical = active.filter((s) => s.criticality === "critical" && ["P2P-2", "P2P-1F", "CO-CO", "MBH"].includes(s.product) && s.path.length && !s.protection?.length);
  const dcServices = active.filter((s) => DC_SITES.has(s.aEnd) || DC_SITES.has(s.bEnd));
  return {
    client: c,
    segment: clientSegment(c),
    active,
    mrc,
    availability: summary.availability30 ?? 100,
    availabilityTarget: HEALTH_RULES.availabilityObjective[c.sla] ?? 99.9,
    tickets,
    outages,
    breaches,
    credits90: sum(tickets, "creditQar"),
    repeat: repeat ? { segment: repeat.segment, name: SEGMENT[repeat.segment]?.name ?? repeat.segment, count: repeat.count, tickets: repeat.tickets, unprotected: repeatUnprotected.map((s) => s.id) } : null,
    majors,
    openComplaints,
    complaints90: complaints.filter((x) => x.openedAt >= since).length,
    disputes,
    overdueInvoices,
    overdueQar: round(sum(overdueInvoices, "balance")),
    oldestOverdueDays: overdueInvoices.reduce((m, i) => Math.max(m, i.daysOverdue), 0),
    msfa,
    daysToNotice,
    csatReview,
    npsReview,
    growthPct: billedThen > 0 ? round(((billedNow - billedThen) / billedThen) * 100, 1) : billedNow > 0 ? 100 : 0,
    delivered,
    inFlight,
    pipeline,
    unprotectedCritical,
    dcServices,
  };
}

/** The facts scoreClient takes, from clientFacts. */
export function scoreInput(x) {
  return {
    availability: x.availability,
    availabilityTarget: x.availabilityTarget,
    breaches90: x.breaches.length,
    majors90: x.majors.length,
    repeatOutages: x.repeat?.unprotected.length ? x.repeat.count : 0,
    credits90Qar: x.credits90,
    mrcQar: x.mrc,
    complaintsOpen: x.openComplaints.length,
    complaintsEscalated: x.openComplaints.filter((c) => c.escalation > 0).length,
    complaintsOverdue: x.openComplaints.filter((c) => c.overdue).length,
    complaints90: x.complaints90,
    disputesOpen: x.disputes.length,
    disputesEscalated: x.disputes.filter((d) => /Escalated|CRA/.test(d.status)).length,
    overdueQar: x.overdueQar,
    oldestOverdueDays: x.oldestOverdueDays,
    csat: x.csatReview?.csat ?? null,
    nps: x.npsReview?.nps ?? null,
    renewalDays: x.daysToNotice != null && x.daysToNotice >= 0 && x.daysToNotice <= 183 ? x.daysToNotice : null,
    growthPct: x.growthPct,
    orders90: x.delivered.length + x.inFlight.length,
    pipelineQar: sum(x.pipeline, "value"),
  };
}

// ---------- what to do, in plain words ----------
function actionsOf(x, now) {
  const c = x.client;
  const out = [];
  const add = (priority, kind, text, ref = null) => out.push({ priority, kind, text, ref });
  if (x.repeat && x.repeat.count >= 2 && x.repeat.unprotected.length) add(9, "diverse-route", `Offer a diverse route to ${c.short}: ${x.repeat.count} incidents on a single route (${segName(x.repeat.segment)}) in 90 days`, x.repeat.segment);
  if (x.daysToNotice != null && x.daysToNotice >= 0 && x.daysToNotice <= 183) add(x.daysToNotice <= 31 ? 10 : 8, "renewal", `Hold an executive review with ${c.short} before its renewal notice date (${dayText(x.msfa.noticeByAt)})`, x.msfa.id);
  else if (x.daysToNotice != null && x.daysToNotice < 0 && x.daysToNotice >= -183 && x.msfa?.termEndAt > now) add(5, "renewal", `Confirm ${c.short}'s renewal in writing: its notice date passed on ${dayText(x.msfa.noticeByAt)} and ${x.msfa.id} renews on ${dayText(x.msfa.termEndAt)}`, x.msfa.id);
  for (const dsp of x.disputes.slice(0, 2)) {
    const up = /Escalated|CRA/.test(dsp.status);
    add(up ? 9 : 7, "dispute", up ? `Settle dispute ${dsp.id} with ${c.short} (${qarText(dsp.amount)}, ${lower(dsp.reasonLabel)}): ${lower(dsp.status)} since ${dayText(dsp.escalatedAt ?? dsp.noticeAt)}` : `Settle dispute ${dsp.id} with ${c.short} (${qarText(dsp.amount)}, ${lower(dsp.reasonLabel)}) before it escalates${dsp.negotiationOverdue ? ": its 30 days to settle have passed" : ""}`, dsp.id);
  }
  if (x.overdueQar > 0) add(x.oldestOverdueDays > 60 ? 8 : 6, "overdue", `Agree a payment plan with ${c.short}: ${qarShort(x.overdueQar)} overdue on ${plural(x.overdueInvoices.length, "invoice")}, the oldest ${x.oldestOverdueDays} days`, x.overdueInvoices[0]?.id ?? null);
  for (const cmp of x.openComplaints.filter((y) => y.escalation > 0 || y.overdue).slice(0, 2)) add(cmp.escalation > 0 ? 8 : 6, "complaint", `Close complaint ${cmp.id} from ${c.short} (${lower(cmp.categoryLabel)}): ${cmp.escalation > 0 ? `escalated to ${lower(cmp.escalationLabel ?? "senior management")}` : "past its 10 working days"}`, cmp.id);
  if (x.csatReview && x.csatReview.csat < 4) add(7, "review", `Call ${c.short}'s representative: CSAT ${x.csatReview.csat} at the ${x.csatReview.period} review${x.npsReview?.nps != null && x.npsReview.nps < 30 ? ` (NPS ${x.npsReview.nps})` : ""}`, x.csatReview.id);
  if (x.availability < x.availabilityTarget) add(6, "availability", `Review ${c.short}'s availability with its NOC: ${round(x.availability, 3)}% over 30 days against the ${x.availabilityTarget}% objective`, null);
  if (x.credits90 >= 2500) add(4, "credits", `Share the root cause of ${qarText(x.credits90)} in service credits (90 days) with ${c.short}`, null);
  return out.sort((a, b) => b.priority - a.priority).slice(0, 4);
}

// The R-02 price of a second, diverse connection on the same route (an additional connection added later).
function diverseRouteQar(s, education) {
  if (!["P2P-2", "CO-CO", "P2P-1F", "MBH"].includes(s.product)) return 0;
  try {
    return quote({ product: s.product === "P2P-1F" ? "P2P-2" : s.product, distanceKm: s.distanceKm, connections: 1, addedLater: true, education }).mrc;
  } catch {
    return 0;
  }
}

function upsellOf(x) {
  const c = x.client;
  const out = [];
  if (x.unprotectedCritical.length) {
    const value = round(sum(x.unprotectedCritical, (s) => diverseRouteQar(s, c.education)));
    out.push({ kind: "diverse-route", text: `Diverse route: ${plural(x.unprotectedCritical.length, "critical circuit")} without one${value ? ` (${qarText(value)} a month at the tariff for an additional connection)` : ""}`, valueQar: value, services: x.unprotectedCritical.slice(0, 12).map((s) => s.id) });
  }
  if (c.sector === "Telecom operators") {
    const mbh = x.delivered.filter((o) => o.product === "MBH");
    const sites = sum(mbh, "connections");
    const flight = sum(x.inFlight.filter((o) => o.product === "MBH"), "connections");
    const pipe = sum(x.pipeline.filter((o) => o.product === "MBH"), "connections");
    if (sites || flight || pipe || x.growthPct > 2) {
      const value = round((pipe || 24) * PRODUCTS.MBH.mrc.first[1]);
      out.push({ kind: "capacity", text: `Capacity reservation: ${plural(sites, "5G site")} delivered in 90 days, ${flight} in flight and ${pipe} in the pipeline: offer reserved fibre on the rings where it is densifying`, valueQar: value });
    }
  }
  const racks = x.active.filter((s) => s.product === "COLO").length;
  if (x.dcServices.length || racks || c.sector === "Cloud & data centres") {
    const ends = new Set(x.dcServices.flatMap((s) => [s.aEnd, s.bEnd]).filter((id) => DC_SITES.has(id)));
    const n = Math.max(2, x.dcServices.length + racks);
    out.push({ kind: "cross-connects", text: `Cross-connects: ${plural(x.dcServices.length + racks, "data-centre link or rack", "data-centre links and racks")}${ends.size ? ` at ${[...ends].map((id) => SITE[id]?.name ?? id).join(" and ")}` : ""}: offer cross-connects at ${qarText(PRODUCTS.XC.flat)} a month each`, valueQar: n * PRODUCTS.XC.flat });
  }
  const best = x.pipeline.slice().sort((a, b) => b.value * b.probability - a.value * a.probability)[0];
  if (best) out.push({ kind: "pipeline", text: `Progress ${best.id}: ${best.title.replace(/^[^:]+:\s*/, "")} (${best.stage}, ${qarShort(best.value)} in the first year)`, valueQar: round(best.value), opportunity: best.id });
  return out;
}

/** One client's health: score, tier, drivers, revenue at risk, actions, upsell signals and the figures behind them. */
export function healthOf(c, d) {
  const x = clientFacts(c, d);
  const f = scoreInput(x);
  const s = scoreClient(f);
  const arr = round(x.mrc * 12);
  const exposure = exposureOf(s.tier, f.renewalDays);
  const manager = accountManagerOf(c);
  return {
    id: c.id,
    name: c.name,
    short: c.short,
    sector: c.sector,
    type: c.type,
    segment: x.segment,
    segmentLabel: SEGMENT_LABEL[x.segment],
    sla: c.sla,
    slaLabel: SLA_PROFILES[c.sla]?.label ?? c.sla,
    accountManager: manager.name,
    services: x.active.length,
    mrcQar: round(x.mrc),
    arrQar: arr,
    score: s.score,
    tier: s.tier,
    tierLabel: TIER_LABEL[s.tier],
    lost: s.lost,
    bonus: s.bonus,
    drivers: s.drivers.sort((a, b) => b.points - a.points),
    revenueAtRiskQar: round(arr * exposure),
    exposure,
    actions: actionsOf(x, d.now),
    upsell: upsellOf(x),
    renewal: x.msfa ? { agreement: x.msfa.id, status: x.msfa.status, noticeByAt: x.msfa.noticeByAt ? new Date(x.msfa.noticeByAt).toISOString() : null, termEndAt: x.msfa.termEndAt ? new Date(x.msfa.termEndAt).toISOString() : null, daysToNotice: x.daysToNotice } : null,
    kpis: {
      availability30: round(x.availability, 3),
      availabilityTarget: x.availabilityTarget,
      outages90: x.outages.length,
      breaches90: x.breaches.length,
      majors90: x.majors.length,
      credits90Qar: round(x.credits90),
      repeatRoute: x.repeat?.count >= 2 ? { segment: x.repeat.segment, name: x.repeat.name, outages: x.repeat.count, unprotected: x.repeat.unprotected.length } : null,
      complaintsOpen: f.complaintsOpen,
      complaintsEscalated: f.complaintsEscalated,
      complaints90: x.complaints90,
      disputesOpen: f.disputesOpen,
      disputedQar: round(sum(x.disputes, "amount")),
      overdueQar: x.overdueQar,
      oldestOverdueDays: x.oldestOverdueDays,
      csat: f.csat,
      csatPeriod: x.csatReview?.period ?? null,
      nps: f.nps,
      growthPct: x.growthPct,
      delivered90: x.delivered.length,
      ordersInFlight: x.inFlight.length,
      pipelineQar: round(f.pipelineQar),
      unprotectedCritical: x.unprotectedCritical.length,
    },
  };
}

/** Every client's health from a shared read of the records (or one client's with `client`). */
export function healthFrom(d, { client = null } = {}) {
  const list = (client ? [client] : CLIENTS).map((c) => healthOf(c, d));
  return list;
}

/**
 * QNBN's client health: every client (QNBN's CLIENTS) with its score, tier, drivers, revenue at risk, actions and
 * upsell signals, and the totals; with `client` (an ID, short name or name) that client alone. Plain JSON.
 */
export function clientHealth({ client = null, records = qnbn, now = Date.now() } = {}) {
  const d = snapshot({ records, now });
  if (client) {
    const c = typeof client === "object" ? client : findClient(client);
    if (!c) throw Object.assign(new Error(`No QNBN client matches “${String(client).slice(0, 40)}”`), { status: 404 });
    return { at: new Date(now).toISOString(), rules: HEALTH_RULES, client: healthOf(c, d) };
  }
  const clients = healthFrom(d).sort((a, b) => a.score - b.score || b.arrQar - a.arrQar);
  const arr = sum(clients, "arrQar");
  const count = (tier) => clients.filter((c) => c.tier === tier).length;
  const arrOf = (tier) => round(sum(clients.filter((c) => c.tier === tier), "arrQar"));
  return {
    at: new Date(now).toISOString(),
    rules: HEALTH_RULES,
    totals: {
      clients: clients.length,
      healthy: count("healthy"),
      watch: count("watch"),
      atRisk: count("at_risk"),
      arrQar: round(arr),
      arrByTier: { healthy: arrOf("healthy"), watch: arrOf("watch"), at_risk: arrOf("at_risk") },
      revenueAtRiskQar: round(sum(clients, "revenueAtRiskQar")),
      // Weighted by revenue, as the CEO reads it: a large client's health counts for more.
      weightedScore: arr ? round(sum(clients, (c) => c.score * c.arrQar) / arr, 1) : null,
      averageScore: clients.length ? round(sum(clients, "score") / clients.length, 1) : null,
      renewalsWithin6Months: clients.filter((c) => c.renewal?.daysToNotice != null && c.renewal.daysToNotice >= 0 && c.renewal.daysToNotice <= 183).length,
      upsellQar: round(sum(clients, (c) => sum(c.upsell.filter((u) => u.kind !== "pipeline"), "valueQar"))),
    },
    sectors: [...new Set(clients.map((c) => c.sector))].sort(),
    segments: SEGMENTS.filter((s) => s.id !== "colocation").map((s) => ({ id: s.id, label: s.label, clients: clients.filter((c) => c.segment === s.id).length })),
    clients,
  };
}
