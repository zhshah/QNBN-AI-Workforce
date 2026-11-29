// The CTO's view of QNBN's network (Network today › Technology & resilience): technology and network operations, run
// with the AI workforce. A network risk index (0-100) with the drivers behind it and who in the AI workforce takes each
// down; the engineering work the agents carry and the engineers' hours they give back; the field partners they manage;
// the decisions waiting for the CTO with a business case; the fixes made before a failure (the plant's trend models, DAS
// and dig permits, the twin's live precursors); the controls on the agents; security in brief; and, below, availability
// by ring and cable tier, MTTR and MTBF over twelve weeks and what the faults were. The maths are pure functions over the
// records and the twin's state (the tests pass fixtures built from NETWORK); technologyView() reads the live modules,
// each one guarded so a missing one only empties its own section.
import { NETWORK } from "../network-twin.js";
import { qnbn } from "../qnbn.js";
import { CAUSES, DAY, H, dohaDay, dohaMidnight, hash, seeded } from "../qnbn-data.js";
import { cyberRisk, EMPTY_TWIN, plantStatus, securityView, twinState } from "./security.js";
import { alarmDays, conflictsAtRaise, ctoDecisions, engineeringWork, fieldPartners, fixesBeforeFailure, impactAtSite, impactFromServices, mitigationOf, plainSecurity, quickActions, securityBrief, workEvents, workforceControl } from "./technology-workforce.js";

const WEEK = 7 * DAY;
export const WEEKS = 12;
/** What breaks a cable (QNBN's fault categories); the ODF, a central office's power and the client's side do not. */
export const FIBRE_CAUSES = new Set(["excavation", "civil", "splice", "water", "rodent", "planned"]);
export const TIERS = ["trunk", "metro", "long-haul", "access"];
export const TIER_LABEL = { trunk: "Trunk", metro: "Metro", "long-haul": "Long-haul", access: "Access" };
/** How much each driver weighs in the network risk index (they add up to 1). */
export const RISK_WEIGHTS = { fibre: 0.22, spof: 0.18, ageing: 0.1, digging: 0.2, plant: 0.14, cyber: 0.16 };
export const RISK_BANDS = [
  { max: 29, label: "Low", tone: "ok" },
  { max: 49, label: "Guarded", tone: "info" },
  { max: 69, label: "Elevated", tone: "warn" },
  { max: 84, label: "High", tone: "bad" },
  { max: 100, label: "Severe", tone: "bad" },
];
/** Cables this many years old are ageing (ducts, joints and slack loops past half their life); closures not re-entered this long have tired gaskets and gel. */
export const CABLE_AGEING_YEARS = 12;
export const CLOSURE_AGEING_YEARS = 10;

const SEGMENT = Object.assign(Object.create(null), Object.fromEntries(NETWORK.segments.map((s) => [s.id, s])));
const clip =  (text, max) => String(text ?? "").replace(/\s+/g, " ").trim().slice(0, max);
const ms = (v) => (typeof v === "number" ? v : v ? Date.parse(v) : NaN);
const round = (v, d = 0) => (v == null || !Number.isFinite(v) ? null : Math.round(v * 10 ** d) / 10 ** d);
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const sum = (list, f = (x) => x) => list.reduce((s, x) => s + (Number(f(x)) || 0), 0);
const mean = (list) => (list.length ? sum(list) / list.length : null);
const qar = (n) => `QAR ${Math.round(n ?? 0).toLocaleString("en-US")}`;
const pct = (v, d = 0) => `${round(v * 100, d)}%`;
const plural = (n, word, many = `${word}s`) => `${Number(n).toLocaleString("en-US")} ${n === 1 ? word : many}`;
const shortDate = (t) => new Date(t).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "Asia/Qatar" });
const daysText = (d) => (d == null ? "beyond 14 days" : d < 1 ? "within a day" : `in about ${Math.round(d)} day${Math.round(d) === 1 ? "" : "s"}`);

/** Runs `fn`; its fallback when it throws (a module not ready, an edition without it). */
function safe(fn, fallback) {
  try {
    const v = fn();
    return v ?? fallback;
  } catch {
    return fallback;
  }
}
/** Awaits `fn()` for at most `ms` milliseconds; the fallback when it is slower or fails. */
async function timed(fn, limit, fallback) {
  let timer;
  try {
    return await Promise.race([Promise.resolve().then(fn), new Promise((resolve) => (timer = setTimeout(() => resolve(fallback), limit)))]);
  } catch {
    return fallback;
  } finally {
    clearTimeout(timer);
  }
}
/** A live module, imported when first needed (null when it cannot be). */
const modules = new Map();
async function optional(file) {
  if (!modules.has(file)) modules.set(file, import(file).catch(() => null));
  return modules.get(file);
}

// ---------- the plant's age ----------
const INSTALL_TIER = { trunk: [2012, 2015], "long-haul": [2013, 2018], metro: [2013, 2021], access: [2015, 2024] };
// Rings built for a purpose: the international backhaul first, the World Cup venues and the hyperscale campuses later.
const INSTALL_RING = { International: [2012, 2013], "Customer feeders": [2014, 2017], "Venue feeders": [2018, 2022], "Data-centre feeders": [2021, 2023] };

/** The year a cable was laid (demonstration data, the same every time: seeded by the cable's ID within its tier's build years). */
export function installYear(segment) {
  const [lo, hi] = INSTALL_RING[segment.ring] ?? INSTALL_TIER[segment.tier] ?? [2014, 2020];
  const r = seeded(hash(`install:${segment.id}`));
  return lo + Math.floor(r() * (hi - lo + 1));
}

/** The year a splice closure was installed: with its cable, or later for one added on a repair or a new branch. */
export function closureYear(closure, cableYear, year = new Date().getUTCFullYear()) {
  const r = seeded(hash(`closure-year:${closure.id}`));
  return r() < 0.22 ? Math.min(year - 1, cableYear + 1 + Math.floor(r() * 8)) : cableYear;
}

/**
 * How old the plant is: each cable's install year, each closure's year and when it was last re-entered (a splice or
 * water repair in the history renews it), the share of route-km and closures past their ageing threshold, and a 0-100
 * score from the two shares.
 */
export function assetAges({ segments = NETWORK.segments, closures = NETWORK.closures, tickets = [], now = Date.now() } = {}) {
  const year = Number(dohaDay(now).slice(0, 4));
  const reentered = new Map();
  for (const t of tickets) {
    if (!t.closure || !["splice", "water"].includes(t.cause) || t.status !== "resolved") continue;
    const at = ms(t.restoredAt);
    if (Number.isFinite(at) && at <= now) reentered.set(t.closure, Math.max(reentered.get(t.closure) ?? 0, at));
  }
  const cables = segments.map((s) => {
    const y = installYear(s);
    return { id: s.id, name: s.name, tier: s.tier, ring: s.ring, km: s.lengthKm, year: y, age: year - y };
  });
  const cableYear = Object.fromEntries(cables.map((c) => [c.id, c.year]));
  const aged = closures.map((c) => {
    const y = closureYear(c, cableYear[c.segment] ?? year - 8, year);
    const re = reentered.get(c.id) ?? null;
    const last = re ? Number(dohaDay(re).slice(0, 4)) : y;
    return { id: c.id, segment: c.segment, manhole: c.manhole, year: y, reenteredAt: re ? new Date(re).toISOString() : null, yearsSinceEntry: year - last };
  });
  const oldCables = cables.filter((c) => c.age >= CABLE_AGEING_YEARS);
  const oldClosures = aged.filter((c) => c.yearsSinceEntry >= CLOSURE_AGEING_YEARS);
  const km = sum(cables, (c) => c.km);
  const oldKm = sum(oldCables, (c) => c.km);
  const kmShare = km ? oldKm / km : 0;
  const closureShare = aged.length ? oldClosures.length / aged.length : 0;
  const bySegment = new Map();
  for (const c of oldClosures) bySegment.set(c.segment, (bySegment.get(c.segment) ?? 0) + 1);
  const worst = cables
    .map((c) => ({ ...c, oldClosures: bySegment.get(c.id) ?? 0, closures: aged.filter((x) => x.segment === c.id).length }))
    .filter((c) => c.age >= CABLE_AGEING_YEARS || c.oldClosures)
    .sort((a, b) => b.age * (1 + b.oldClosures) - a.age * (1 + a.oldClosures));
  return {
    year,
    cables,
    closures: aged,
    km: round(km, 1),
    oldKm: round(oldKm, 1),
    oldCables: oldCables.length,
    oldClosures: oldClosures.length,
    renewed: reentered.size,
    meanCableAge: round(mean(cables.map((c) => c.age)), 1),
    kmShare: round(kmShare, 3),
    closureShare: round(closureShare, 3),
    score: Math.round(clamp(100 * (0.45 * kmShare + 0.55 * closureShare), 0, 100)),
    worst: worst.slice(0, 6),
  };
}

// ---------- availability, repair and failure trends ----------
const iso = (t) => new Date(t).toISOString();
const countOf = (list, value) => list.filter((x) => x === value).length;

/**
 * Availability over [from, to) by ring or by cable tier (`key`): for the active services riding the group's cables,
 * 1 − the outage minutes its cable faults caused / the service minutes. With the faults (a major incident counts once),
 * faults per 100 route-km a year, the mean time to restore, the SLA breaches and the cables' state now (from the twin).
 */
export function availabilityBy({ services = [], tickets = [], segments = NETWORK.segments, twin = EMPTY_TWIN, from, to, key = "ring" }) {
  const groups = new Map();
  const group = (name) => {
    if (!groups.has(name)) groups.set(name, { name, cables: [], km: 0, services: new Set(), outage: 0, faults: new Set(), restore: [], breaches: 0 });
    return groups.get(name);
  };
  const segOf = new Map(segments.map((s) => [s.id, s]));
  for (const s of segments) {
    const g = group(s[key]);
    g.cables.push(s.id);
    g.km += s.lengthKm;
  }
  for (const svc of services) {
    if (svc.status !== "active") continue;
    for (const id of new Set(svc.path ?? [])) if (segOf.has(id)) group(segOf.get(id)[key]).services.add(svc.id);
  }
  for (const t of tickets) {
    if (!FIBRE_CAUSES.has(t.cause)) continue;
    const seg = segOf.get(t.segment);
    const opened = ms(t.openedAt);
    if (!seg || !(opened < to)) continue;
    const restored = ms(t.restoredAt);
    const end = Number.isFinite(restored) ? Math.min(restored, to) : to;
    if (end <= from) continue;
    const g = group(seg[key]);
    if (opened >= from) g.faults.add(t.incident ?? t.id);
    if (!t.outage || t.excused) continue;
    const hit = (t.services ?? [t.service]).filter((id) => g.services.has(id)).length;
    g.outage += hit * (end - Math.max(opened, from));
    if (t.status === "resolved" && Number.isFinite(restored) && restored >= from && restored <= to) {
      g.restore.push((restored - opened) / H);
      if (t.breach) g.breaches++;
    }
  }
  const years = (to - from) / (365 * DAY);
  const stateOf = new Map((twin.segments ?? []).map((s) => [s.id, s.status]));
  return [...groups.values()]
    .map((g) => {
      const serviceTime = g.services.size * (to - from);
      const states = g.cables.map((id) => stateOf.get(id) ?? "ok");
      const now = { cut: countOf(states, "cut"), degraded: countOf(states, "degraded"), atRisk: countOf(states, "at_risk") };
      return {
        name: g.name,
        label: key === "tier" ? (TIER_LABEL[g.name] ?? g.name) : g.name,
        cables: g.cables.length,
        km: round(g.km, 1),
        services: g.services.size,
        availabilityPct: serviceTime ? round(100 - (g.outage / serviceTime) * 100, 3) : null,
        outageServiceHours: round(g.outage / H, 1),
        faults: g.faults.size,
        faultsPer100KmYear: g.km && years ? round(((g.faults.size / g.km) * 100) / years, 1) : null,
        mttrH: round(mean(g.restore), 1),
        breaches: g.breaches,
        now,
        status: now.cut ? "cut" : now.degraded ? "degraded" : now.atRisk ? "at_risk" : "ok",
      };
    })
    .sort((a, b) => (a.availabilityPct ?? 101) - (b.availabilityPct ?? 101) || b.faults - a.faults);
}

/** The whole network's availability over [from, to): every service outage (all causes, client-side faults excused), and the cable faults' share. */
export function networkAvailability({ services = [], tickets = [], from, to }) {
  const active = new Set(services.filter((s) => s.status === "active").map((s) => s.id));
  let all = 0;
  let fibre = 0;
  for (const t of tickets) {
    if (!t.outage || t.excused) continue;
    const opened = ms(t.openedAt);
    if (!(opened < to)) continue;
    const restored = ms(t.restoredAt);
    const end = Number.isFinite(restored) ? Math.min(restored, to) : to;
    if (end <= from) continue;
    const span = (t.services ?? [t.service]).filter((id) => active.has(id)).length * (end - Math.max(opened, from));
    all += span;
    if (FIBRE_CAUSES.has(t.cause)) fibre += span;
  }
  const total = active.size * (to - from);
  return { services: active.size, availabilityPct: total ? round(100 - (all / total) * 100, 3) : null, fibreAvailabilityPct: total ? round(100 - (fibre / total) * 100, 3) : null, outageServiceHours: round(all / H, 1), fibreShare: all ? round(fibre / all, 3) : null };
}

/**
 * Twelve weeks (to `now`) week by week: the faults reported and their causes, the cable faults (a major incident once),
 * the mean time to restore the outages repaired that week (clock hours) and the share inside their SLA, and the mean
 * time between cable faults per cable (cables × hours / cable faults). With the twelve weeks' totals and the trend of
 * the last four weeks against the eight before.
 */
export function weeklyReliability({ tickets = [], cables = NETWORK.segments.length, now = Date.now(), weeks = WEEKS } = {}) {
  const start = now - weeks * WEEK;
  const buckets = Array.from({ length: weeks }, (_, k) => ({ k, from: start + k * WEEK, to: start + (k + 1) * WEEK, all: 0, causes: {}, faults: new Set(), outages: 0, restore: [], within: 0 }));
  const bucket = (t) => (Number.isFinite(t) && t >= start && t < now ? buckets[Math.min(weeks - 1, Math.floor((t - start) / WEEK))] : null);
  for (const t of tickets) {
    const opened = ms(t.openedAt);
    const b = bucket(opened);
    if (b) {
      b.all++;
      b.causes[t.cause] = (b.causes[t.cause] ?? 0) + 1;
      if (FIBRE_CAUSES.has(t.cause) && t.segment) b.faults.add(t.incident ?? t.id);
      if (t.outage && !t.excused) b.outages++;
    }
    const restored = ms(t.restoredAt);
    const rb = t.status === "resolved" && t.outage && !t.excused ? bucket(restored) : null;
    if (rb && restored >= opened) {
      rb.restore.push((restored - opened) / H);
      if (!t.breach) rb.within++;
    }
  }
  const mtbf = (list) => {
    const n = sum(list, (b) => b.faults.size);
    return n ? round((cables * sum(list, (b) => b.to - b.from)) / H / n, 0) : null;
  };
  const rows = buckets.map((b) => ({
    week: b.k + 1,
    from: iso(b.from),
    to: iso(b.to),
    label: shortDate(b.from),
    faults: b.all,
    fibreFaults: b.faults.size,
    outages: b.outages,
    causes: b.causes,
    repaired: b.restore.length,
    mttrH: round(mean(b.restore), 1),
    withinSlaPct: b.restore.length ? round((100 * b.within) / b.restore.length, 1) : null,
    mtbfH: mtbf([b]),
  }));
  const recent = buckets.slice(-4);
  const earlier = buckets.slice(0, -4);
  const restoreOf = (list) => list.flatMap((b) => b.restore);
  const mttrRecent = mean(restoreOf(recent));
  const mttrEarlier = mean(restoreOf(earlier));
  const mtbfRecent = mtbf(recent);
  const mtbfEarlier = mtbf(earlier);
  const repaired = restoreOf(buckets).length;
  const causes = {};
  for (const b of buckets) for (const [c, n] of Object.entries(b.causes)) causes[c] = (causes[c] ?? 0) + n;
  const fibreFaults = sum(rows, (r) => r.fibreFaults);
  return {
    weeks: rows,
    totals: {
      faults: sum(rows, (r) => r.faults),
      fibreFaults,
      repaired,
      mttrH: round(mean(restoreOf(buckets)), 1),
      mttrRecentH: round(mttrRecent, 1),
      mttrEarlierH: round(mttrEarlier, 1),
      mttrTrendPct: mttrEarlier ? round(((mttrRecent - mttrEarlier) / mttrEarlier) * 100, 0) : null,
      mtbfH: mtbf(buckets),
      mtbfDays: mtbf(buckets) == null ? null : round(mtbf(buckets) / 24, 1),
      mtbfRecentH: mtbfRecent,
      mtbfEarlierH: mtbfEarlier,
      mtbfTrendPct: mtbfEarlier && mtbfRecent ? round(((mtbfRecent - mtbfEarlier) / mtbfEarlier) * 100, 0) : null,
      hoursBetweenCableFaults: fibreFaults ? round((weeks * 168) / fibreFaults, 1) : null,
      withinSlaPct: repaired ? round((100 * sum(buckets, (b) => b.within)) / repaired, 1) : null,
      cables,
    },
    causes: Object.entries(causes)
      .map(([cause, count]) => ({ cause, label: CAUSES[cause] ?? cause, count, fibre: FIBRE_CAUSES.has(cause) }))
      .sort((a, b) => b.count - a.count),
  };
}
// ---------- the network risk index and its drivers ----------
/**
 * Single points of failure, the simple check: the critical services a single cable cut takes down because they have no
 * diverse route, or because their diverse route shares a cable with the primary; ranked by the cables that would take
 * most of them. Score: the share of critical services exposed, and how concentrated the worst cable is.
 */
export function spofSimple({ services = [], circuits = NETWORK.circuits } = {}) {
  const critical = services.filter((s) => s.status === "active" && s.criticality === "critical" && s.path?.length);
  const exposedOn = new Map();
  let unprotected = 0;
  let shared = 0;
  for (const s of critical) {
    const protection = s.protection?.length ? s.protection : null;
    const common = protection ? s.path.filter((x) => protection.includes(x)) : [];
    if (!protection) unprotected++;
    else if (common.length) shared++;
    else continue;
    for (const seg of protection ? common : s.path) {
      const e = exposedOn.get(seg) ?? { services: 0, clients: new Set() };
      e.services++;
      e.clients.add(s.clientName ?? s.client);
      exposedOn.set(seg, e);
    }
  }
  const cables = [...exposedOn]
    .map(([segment, e]) => ({ segment, name: SEGMENT[segment]?.name ?? segment, tier: SEGMENT[segment]?.tier ?? null, services: e.services, clients: e.clients.size, topClients: [...e.clients].slice(0, 4) }))
    .sort((a, b) => b.services - a.services || b.clients - a.clients);
  const exposed = unprotected + shared;
  const worst = cables[0]?.services ?? 0;
  // The twin's named critical circuits with the same weakness (the map shows them).
  const named = circuits
    .filter((c) => c.criticality === "critical" && (!c.protection || c.protection.some((x) => c.path.includes(x))))
    .map((c) => ({ id: c.id, client: c.client, issue: c.protection ? `its diverse route shares ${c.protection.filter((x) => c.path.includes(x)).join(", ")}` : "no diverse route" }));
  return { source: "Simple check: critical services without a diverse route or with a shared cable", critical: critical.length, unprotected, shared, exposed, share: critical.length ? round(exposed / critical.length, 3) : 0, cables: cables.slice(0, 8), named, score: critical.length ? Math.round(clamp((85 * exposed) / critical.length + 15 * Math.min(1, worst / 60), 0, 100)) : 0 };
}

/** The ranked audit of Network planning › Resilience (server/noc/resilience.js), when it is there and its shape is understood. */
export function fromAudit(result, simple) {
  if (Array.isArray(result?.rows)) return fromResilienceRows(result, simple);
  const list = Array.isArray(result) ? result : [result?.items, result?.ranked, result?.findings, result?.risks, result?.circuits, result?.audit].find(Array.isArray);
  if (!list?.length) return null;
  const items = list
    .map((x) => ({ id: clip(x?.circuit ?? x?.circuitId ?? x?.service ?? x?.serviceId ?? x?.id, 40), client: clip(x?.clientName ?? x?.client, 80) || null, criticality: x?.criticality ?? null, issue: clip(x?.issue ?? x?.reason ?? x?.finding ?? x?.title ?? x?.summary ?? x?.kind, 160) || null, segment: clip(x?.segment ?? x?.sharedSegment ?? x?.cable ?? (Array.isArray(x?.shared) ? x.shared[0] : ""), 40) || null, score: Number.isFinite(Number(x?.score ?? x?.risk ?? x?.riskScore)) ? Number(x?.score ?? x?.risk ?? x?.riskScore) : null }))
    .filter((x) => x.id);
  if (!items.length) return null;
  const top = Number(result?.score ?? result?.summary?.score ?? result?.riskScore);
  return { ...simple, source: "Network planning › Resilience audit", ranked: items.slice(0, 8), auditItems: items.length, score: Number.isFinite(top) && top >= 0 && top <= 100 ? Math.round(top) : simple.score };
}

const CRITICALITY_WEIGHT = { critical: 3, high: 2, standard: 1 };
/**
 * The resilience audit's own shape (liveAudit() / auditAll(): every named circuit with its shared risks, a 0-1 severity
 * and a rank, and the totals). The driver's score blends the services check with the audit's criticality-weighted
 * severity, half each; the ranked circuits become the driver's evidence.
 */
function fromResilienceRows(result, simple) {
  const all = result.rows.filter((r) => r?.id);
  if (!all.length) return null;
  const weight = (r) => CRITICALITY_WEIGHT[r.criticality] ?? 1;
  const severity = (r) => clamp(Number(r.severity) || 0, 0, 1);
  const weighted = sum(all, (r) => weight(r) * severity(r)) / Math.max(1, sum(all, weight));
  const atRisk = all.filter((r) => severity(r) > 0).sort((a, b) => (a.rank ?? Infinity) - (b.rank ?? Infinity) || (b.score ?? 0) - (a.score ?? 0));
  const t = result.totals ?? {};
  const ranked = atRisk.slice(0, 8).map((r) => ({
    id: clip(r.id, 40),
    rank: r.rank ?? null,
    client: clip(r.client, 80) || null,
    criticality: r.criticality ?? null,
    issue: clip([(r.risks ?? []).filter((x) => (x.severity ?? 0) > 0).map((x) => x.label).slice(0, 2).join(" · ") || "Single point of failure", r.endNames?.length === 2 ? `${r.endNames[0]} ↔ ${r.endNames[1]}` : null, Number.isFinite(r.monthlyQar) ? `QAR ${Math.round(r.monthlyQar / 1000)}k a month` : null, r.live && r.live !== "up" ? (r.live === "down" ? "down now" : "on its protection now") : null].filter(Boolean).join(" · "), 200),
    segment: clip((r.risks ?? []).find((x) => x.kind === "cable")?.id ?? r.primary?.segments?.[0] ?? "", 40) || null,
    score: Number.isFinite(Number(r.score)) ? Number(r.score) : null,
  }));
  return {
    ...simple,
    source: "Network planning › Resilience audit",
    ranked,
    auditItems: atRisk.length,
    audit: { circuits: t.circuits ?? all.length, atRisk: atRisk.length, sameCable: t.sameCable ?? 0, sameDuct: t.sameDuct ?? 0, sameSite: t.sameSite ?? 0, unprotected: t.unprotected ?? 0, criticalUnprotected: t.criticalUnprotected ?? 0, exposureMonthlyQar: t.exposureMonthlyQar ?? null, weightedSeverity: round(weighted, 3) },
    score: Math.round(clamp(0.5 * simple.score + 50 * weighted, 0, 100)),
  };
}

/** Degrading fibre and wet closures: the twin's faults and precursors now, the splice and closure failures predicted, and the recent splice and water faults. */
export function fibreDriver({ twin = EMPTY_TWIN, insights = [], tickets = [], now = Date.now() } = {}) {
  const items = [];
  for (const s of twin.segments ?? []) {
    const name = SEGMENT[s.id]?.name ?? s.name ?? s.id;
    if (s.status === "cut") items.push({ id: s.id, label: `${s.id} cut${s.faultKm != null ? ` at ${s.faultKm} km` : ""}`, detail: name, points: 40, tone: "bad" });
    else if (s.status === "degraded") items.push({ id: s.id, label: `${s.id} losing light${s.faultKm != null ? ` at ${s.faultKm} km` : ""}`, detail: `${name}${s.lossDbPerKm != null ? ` · ${s.lossDbPerKm} dB/km and rising` : ""}`, points: 28, tone: "bad" });
    else if (s.lossDbPerKm != null && s.lossDbPerKm > 0.3) items.push({ id: s.id, label: `${s.id} loss above baseline`, detail: `${name} · ${s.lossDbPerKm} dB/km`, points: 6, tone: "warn" });
  }
  for (const c of twin.closures ?? []) if (c.status === "water") items.push({ id: c.id, label: `Water in splice closure ${c.id}`, detail: `${c.manhole ?? ""} on ${c.segment} · humidity ${c.humidity ?? "–"}%`, points: 18, tone: "bad" });
  for (const i of insights.filter((x) => x.entity?.kind === "closure")) items.push({ id: i.entity.id, label: i.title, detail: `Limit ${daysText(i.rulDays)} · ${pct(i.failureProb ?? 0)} within 14 days`, points: i.rulDays != null && i.rulDays <= 7 ? 12 : 7, tone: "warn" });
  const chronic = tickets.filter((t) => ["water", "splice"].includes(t.cause) && ms(t.openedAt) > now - 14 * DAY && ms(t.openedAt) <= now).length;
  if (chronic) items.push({ id: "recent", label: `${plural(chronic, "splice or water fault")} in the last 14 days`, detail: "Closures re-entered after rain and stressed splices", points: Math.min(15, chronic * 1.5), tone: "info" });
  items.sort((a, b) => b.points - a.points);
  const faultsNow = items.filter((x) => x.tone === "bad").length;
  const drifting = items.filter((x) => x.tone === "warn").length;
  return { id: "fibre", label: "Degrading fibre and wet closures", score: Math.round(clamp(sum(items, (x) => x.points), 0, 100)), headline: faultsNow ? `${plural(faultsNow, "fault")} on the twin now · ${drifting} predicted or drifting` : `No fibre fault now · ${plural(drifting, "splice or closure", "splices or closures")} drifting · ${plural(chronic, "recent splice or water fault", "recent splice and water faults")}`, items: items.slice(0, 6), source: "Network twin (RFTS, IoT closures) · trend models · trouble tickets" };
}

/** Third-party digging near the cables: active permits within 60 m, by their risk, the cable's tier and the distance; DAS hearing an excavator now. */
export function diggingDriver({ permits = [], twin = EMPTY_TWIN, now = Date.now() } = {}) {
  const TIER = { trunk: 1.25, "long-haul": 1, metro: 0.7, access: 0.4 };
  const items = [];
  for (const p of permits) {
    const seg = SEGMENT[p.segment];
    const starts = ms(p.startsAt);
    const ends = ms(p.endsAt);
    if (!seg || (Number.isFinite(starts) && starts > now) || (Number.isFinite(ends) && ends <= now)) continue;
    const d = Number(p.distanceM ?? 30);
    if (d > 60) continue;
    const weight = (Number(p.risk ?? 0.4) * (TIER[seg.tier] ?? 0.7) * clamp(1 - d / 60, 0.1, 1)) * 4;
    items.push({ id: p.id, label: `${p.holder ?? p.authority ?? "Works"} · ${d} m from ${p.segment}`, detail: `${p.project ?? seg.name} · km ${p.km}${p.risk != null ? ` · permit risk ${round(p.risk, 2)}` : ""}`, points: round(weight, 1), tone: d <= 15 || p.risk >= 0.7 ? "bad" : "warn" });
  }
  const permitsNear = items.length;
  const das = (twin.segments ?? []).filter((s) => s.status === "at_risk");
  for (const s of das) items.push({ id: s.id, label: `DAS: excavator next to ${s.id}${s.faultKm != null ? ` at ${s.faultKm} km` : ""}`, detail: SEGMENT[s.id]?.name ?? s.id, points: 30, tone: "bad" });
  items.sort((a, b) => b.points - a.points);
  return { id: "digging", label: "Third-party digging near the cables", score: Math.round(clamp(sum(items, (x) => x.points), 0, 100)), headline: `${plural(permitsNear, "active permit")} within 60 m of a cable${das.length ? ` · DAS hears ${plural(das.length, "excavator")} now` : ""} · ${items.filter((x) => x.tone === "bad").length} close or high-risk`, items: items.slice(0, 6), source: "Ashghal and utility dig permits · DAS on the trunks" };
}

/** Central office plant: mains, generator, batteries and hall temperature from the twin's site sensors, and the plant failures the trend models predict. */
export function plantDriver({ plant = [], insights = [] } = {}) {
  const items = [];
  const scores = [];
  for (const p of plant) {
    let pts = 0;
    if (!p.mains) pts += 55;
    if (p.generator === "failed") pts += 15;
    else if (p.generator === "running") pts += 6;
    if (p.battery != null && p.battery < 60) pts += 15;
    else if (p.battery != null && p.battery < 90) pts += 5;
    if (p.temperature != null && p.temperature > 25.5) pts += (p.temperature - 25.5) * 12;
    if (pts > 0) {
      scores.push(pts);
      items.push({ id: p.id, label: !p.mains ? `${p.name} on batteries` : `${p.name} plant`, detail: [p.notes?.join(" · "), p.temperature != null ? `hall ${p.temperature} °C` : null, p.battery != null ? `batteries ${p.battery}%` : null].filter(Boolean).join(" · "), points: round(pts, 1), tone: !p.mains || p.status === "critical" ? "bad" : "warn" });
    }
  }
  scores.sort((a, b) => b - a);
  let score = scores.length ? scores[0] + 0.3 * sum(scores.slice(1)) : 0;
  for (const i of insights.filter((x) => ["crac", "plant"].includes(x.entity?.kind))) {
    const pts = i.rulDays != null && i.rulDays <= 6 ? 10 : 5;
    score += pts;
    items.push({ id: i.assetId ?? i.id, label: i.title, detail: `Limit ${daysText(i.rulDays)} · ${pct(i.failureProb ?? 0)} within 14 days · ${i.action?.window ?? "window to agree"}`, points: pts, tone: "warn" });
  }
  items.sort((a, b) => b.points - a.points);
  const onBattery = plant.filter((p) => !p.mains).length;
  const warm = plant.filter((p) => p.temperature != null && p.temperature >= 26).length;
  const predicted = insights.filter((x) => ["crac", "plant"].includes(x.entity?.kind)).length;
  return { id: "plant", label: "Central office power and cooling", score: Math.round(clamp(score, 0, 100)), headline: onBattery ? `${plural(onBattery, "site")} on batteries${warm ? ` · ${plural(warm, "warm hall")}` : ""}` : `All ${plant.length || 6} central offices on mains${warm ? ` · ${plural(warm, "warm hall")}` : ""} · ${plural(predicted, "plant failure")} predicted`, items: items.slice(0, 6), source: "Central office BMS (network twin) · plant trend models" };
}

/** The index: each driver's 0-100 score times its weight, added up; the band it falls in. */
export function riskIndex(drivers) {
  const list = drivers.map((d) => ({ ...d, weight: RISK_WEIGHTS[d.id] ?? 0, points: round((d.score ?? 0) * (RISK_WEIGHTS[d.id] ?? 0), 1) }));
  const score = Math.round(clamp(sum(list, (d) => d.points), 0, 100));
  const band = RISK_BANDS.find((b) => score <= b.max) ?? RISK_BANDS.at(-1);
  return { score, band: band.label, tone: band.tone, bands: RISK_BANDS, drivers: list.sort((a, b) => b.points - a.points) };
}
// ---------- the predictive maintenance pipeline ----------
/** What a break on a cable would cost: credits on the twin's circuits with no other way round it, and the repair. */
export function exposureOf(segmentId) {
  const riding = NETWORK.circuits.filter((c) => c.path.includes(segmentId));
  const unprotected = riding.filter((c) => !c.protection || c.protection.includes(segmentId));
  const seg = SEGMENT[segmentId];
  const credits = sum(unprotected, (c) => c.monthlyQar * (c.criticality === "critical" ? 0.25 : 0.1));
  return { circuits: riding.length, unprotected: unprotected.length, valueQar: Math.round(credits + (seg ? 18_000 + seg.fibres * 95 : 25_000)) };
}

/**
 * The predictive maintenance pipeline: what the trend models predict (the central offices' cooling and power, splices and
 * closures: days to the limit, the chance within 14 days, the failure cost avoided for the planned job), excavations the
 * DAS and the permits make likely to strike, and the twin's live precursors (a fibre losing light, a closure taking
 * water); with the stages from the sensors to the work orders and the fixes.
 */
export function maintenancePipeline({ insights = [], foresight = [], twin = EMPTY_TWIN, fleet = null, sensors = null, now = Date.now() } = {}) {
  const assets = (fleet?.assets ?? []).filter((a) => a.network !== false);
  const missionOf = (assetId) => assets.find((a) => a.id === assetId)?.mission ?? null;
  const twinMission = (target) => (twin.incidents ?? []).find((i) => i.target === target && i.status !== "resolved")?.missionId ?? null;
  const items = [];
  for (const i of insights) {
    const mission = missionOf(i.assetId);
    items.push({ id: i.id, kind: "wear", asset: i.asset, title: i.title, source: "IoT · trend model", entity: i.entity ?? null, daysToFailure: round(i.rulDays, 1), probability: round(i.failureProb, 3), confidence: i.confidence ?? null, health: i.health ?? null, costAvoidedQar: i.valueQar ?? null, jobCostQar: i.action?.costQar ?? null, window: i.action?.window ?? null, vendor: i.action?.vendor ?? null, recommendation: i.recommendation ?? null, evidence: i.evidence?.[0] ?? null, trend: i.trend ?? null, missionId: mission?.id ?? null, state: mission && mission.status !== "completed" ? "work order raised" : "predicted" });
  }
  for (const x of foresight.filter((p) => p.kind === "dig" && (p.probability ?? 0) >= 0.1)) {
    items.push({ id: x.id, kind: "dig", asset: x.entity?.id ?? null, title: x.title, source: "DAS · dig permits", entity: x.entity ?? null, daysToFailure: Number.isFinite(ms(x.at)) ? round(Math.max(0, (ms(x.at) - now) / DAY), 1) : null, probability: round(x.probability, 3), confidence: x.confidence ?? null, costAvoidedQar: x.impact?.valueQar ?? null, jobCostQar: null, window: null, vendor: null, recommendation: x.nba?.title ?? null, evidence: x.detail ?? null, missionId: x.acted?.missionId ?? null, state: x.acted ? "work order raised" : "predicted" });
  }
  for (const s of (twin.segments ?? []).filter((x) => x.status === "degraded")) {
    const e = exposureOf(s.id);
    const missionId = twinMission(s.id);
    items.push({ id: `twin-${s.id}`, kind: "degrade", asset: s.id, title: `${s.id} losing light${s.faultKm != null ? ` at ${s.faultKm} km` : ""}: a hard fault is likely before the next window`, source: "RFTS · OTDR trend (live)", entity: { kind: "segment", id: s.id }, daysToFailure: 1, probability: 0.7, confidence: 0.75, costAvoidedQar: e.valueQar, jobCostQar: 3_200, window: "Tonight 00:00-04:00", vendor: "Gulf FiberWorks (maintenance contract)", recommendation: "Re-splice in tonight's window and send the planned-works notices", evidence: `${plural(e.circuits, "circuit")} on the cable, ${e.unprotected} without a diverse route`, missionId, state: missionId ? "work order raised" : "predicted" });
  }
  for (const c of (twin.closures ?? []).filter((x) => x.status === "water")) {
    const e = exposureOf(c.segment);
    const missionId = twinMission(c.id);
    items.push({ id: `twin-${c.id}`, kind: "water", asset: c.id, title: `Water in splice closure ${c.id}: the wet splices fail within days`, source: "IoT closure sensor (live)", entity: { kind: "closure", id: c.id }, daysToFailure: 3, probability: 0.55, confidence: 0.7, costAvoidedQar: e.valueQar, jobCostQar: 1_600, window: "Tomorrow 07:00-10:00", vendor: "Gulf FiberWorks (maintenance contract)", recommendation: `Pump out ${c.manhole ?? "the manhole"}, reseal the closure and replace the wet splices`, evidence: `Humidity ${c.humidity ?? "–"}% on ${c.segment}; ${plural(e.circuits, "circuit")} on the cable`, missionId, state: missionId ? "work order raised" : "predicted" });
  }
  items.sort((a, b) => (a.daysToFailure ?? 99) - (b.daysToFailure ?? 99) || (b.probability ?? 0) - (a.probability ?? 0));
  const drifting = assets.filter((a) => a.state && a.state !== "ok").length + (twin.segments ?? []).filter((s) => s.status === "degraded").length + (twin.closures ?? []).filter((c) => c.status === "water").length;
  const predicted = items.filter((x) => x.daysToFailure != null && x.daysToFailure <= 14);
  const orders = items.filter((x) => x.state === "work order raised").length;
  const fixed = assets.filter((a) => a.repaired).length;
  return {
    items: items.slice(0, 14),
    stages: [
      { id: "sensors", label: "Sensors streaming", value: sensors, detail: "OTDR, DAS, closures, plant" },
      { id: "models", label: "Under trend models", value: assets.length + NETWORK.segments.length, detail: `${assets.length} plant assets and splices · ${NETWORK.segments.length} cables` },
      { id: "drifting", label: "Drifting from their baseline", value: drifting, detail: "Watch or alert" },
      { id: "predicted", label: "Predicted to fail in 14 days", value: predicted.length, detail: "Days to the limit, with a probability" },
      { id: "orders", label: "Work orders raised", value: orders, detail: "Runbooks and maintenance missions" },
      { id: "fixed", label: "Fixed before failing today", value: fixed, detail: "Repaired in a planned window" },
    ],
    costAvoidedQar: Math.round(sum(predicted, (x) => x.costAvoidedQar)),
    jobsQar: Math.round(sum(predicted, (x) => x.jobCostQar)),
    nextDays: predicted.length ? predicted[0].daysToFailure : null,
    next: predicted[0] ?? null,
  };
}
// ---------- the CTO's view ----------
const num = (n) => (n == null ? "–" : Number(n).toLocaleString("en-US"));
/** The sensors feeding the trend models: two per cable (OTDR, DAS), two per closure, three per site, the plant's own. */
const sensorCount = (fleet) => NETWORK.segments.length * 2 + NETWORK.closures.length * 2 + NETWORK.sites.length * 3 + NETWORK.cells.length * 2 + (fleet?.summary?.sensors ?? 0);

/** The open cyber and OT alerts as a risk driver, in the CTO's words (the NOC's Security tab names the tools). */
function cyberDriver(security) {
  const cyber = cyberRisk(security);
  const alerts = new Map((security?.alerts ?? []).map((a) => [a.id, a]));
  const items = cyber.items.map((i) => {
    const a = alerts.get(i.id);
    return { ...i, label: plainSecurity(i.label), detail: a ? `${a.severityLabel ?? a.severity} · ${a.statusLabel ?? a.status}${a.site?.name ? ` · ${a.site.name}` : ""}` : "" };
  });
  const s = security?.summary;
  return { id: "cyber", label: "Open cyber alerts", score: cyber.score, headline: s ? `${plural(s.cyber + s.ot, "open cyber or OT alert", "open cyber and OT alerts")} · ${num(s.waiting)} waiting for a decision · ${num(s.ncsaDue)} NCSA report${s.ncsaDue === 1 ? "" : "s"} due` : "The security view is not available", items: items.slice(0, 5), source: "The security operations centre (SOC) and the central offices' OT monitoring" };
}

/**
 * Everything the Technology & resilience tab shows, from its inputs: the twin's state, the services, tickets and permits,
 * the trend models' insights, Foresight's predictions, the fleet, the Security view and the resilience audit (or null for
 * the simple check); with the AI workforce's sections already worked out (`work`, `partners`, `decisions`, `control`:
 * technology-workforce.js) and `missionOf(id)`, a mission's summary. Pure: the tests build it from fixtures.
 */
export function buildTechnology({ now = Date.now(), twin = EMPTY_TWIN, services = [], tickets = [], permits = [], insights = [], foresight = [], fleet = null, security = null, spof = null, work = null, partners = null, decisions = null, control = null, missionOf = null } = {}) {
  const live = tickets.filter((t) => ms(t.openedAt) <= now);
  const from = now - WEEKS * WEEK;
  const rings = availabilityBy({ services, tickets: live, twin, from, to: now, key: "ring" });
  const tiers = availabilityBy({ services, tickets: live, twin, from, to: now, key: "tier" }).sort((a, b) => TIERS.indexOf(a.name) - TIERS.indexOf(b.name));
  const overall = networkAvailability({ services, tickets: live, from, to: now });
  const reliability = weeklyReliability({ tickets: live, now });
  const ages = assetAges({ tickets: live, now });
  const plant = twin.sites?.length ? plantStatus({ twin }) : (security?.plant ?? []);
  const resilience = spof ?? spofSimple({ services });
  const ranked = resilience.ranked?.length
    ? resilience.ranked.slice(0, 5).map((x) => ({ id: x.id, label: `${x.rank ? `#${x.rank} ` : ""}${x.id}${x.client ? ` · ${x.client}` : ""}`, detail: x.issue ?? (x.segment ? `shares ${x.segment}` : "single point of failure"), points: resilience.audit ? null : (x.score ?? null), tone: x.criticality === "critical" ? "bad" : "warn" }))
    : resilience.cables.slice(0, 5).map((c) => ({ id: c.segment, label: `${c.segment}: ${plural(c.services, "critical service")} on one cable`, detail: `${c.name} · ${plural(c.clients, "client")}: ${c.topClients.join(", ")}`, points: c.services, tone: c.services >= 40 ? "bad" : "warn" }));
  const audited = resilience.audit ? ` · the resilience audit ranks ${num(resilience.audit.atRisk)} of ${num(resilience.audit.circuits)} named circuits at risk (${num(resilience.audit.sameCable)} sharing a cable, ${num(resilience.audit.sameDuct)} a duct, ${num(resilience.audit.unprotected)} unprotected)` : "";
  const drivers = [
    fibreDriver({ twin, insights, tickets: live, now }),
    { id: "spof", label: "Single points of failure", score: resilience.score, headline: `${num(resilience.exposed)} of ${num(resilience.critical)} critical services ride a cable with no other way round it (${num(resilience.unprotected)} with no diverse route, ${num(resilience.shared)} with a shared cable)${audited}`, items: ranked, source: resilience.source },
    { id: "ageing", label: "Ageing cables and closures", score: ages.score, headline: `${num(ages.oldKm)} of ${num(ages.km)} route-km laid ${CABLE_AGEING_YEARS}+ years ago · ${num(ages.oldClosures)} of ${num(ages.closures.length)} closures not re-entered for ${CLOSURE_AGEING_YEARS}+ years`, items: ages.worst.slice(0, 5).map((c) => ({ id: c.id, label: `${c.id} · laid ${c.year} (${c.age} years)`, detail: `${c.name} · ${c.oldClosures} of ${c.closures} closures not re-entered for ${CLOSURE_AGEING_YEARS}+ years`, points: c.age, tone: c.age >= 14 ? "warn" : "info" })), source: "Install records · closure re-entries from the repair history" },
    diggingDriver({ permits, twin, now }),
    plantDriver({ plant, insights }),
    cyberDriver(security),
  ].map((d) => ({ ...d, mitigation: mitigationOf(d) }));
  const risk = riskIndex(drivers);
  const pipeline = maintenancePipeline({ insights, foresight, twin, fleet, sensors: sensorCount(fleet), now });
  const impactOf = (place) => (place?.segment ? impactFromServices(services, place.segment) : place?.site ? impactAtSite(services, place.site) : null);
  const fixes = fixesBeforeFailure({ items: pipeline.items, impactOf, missionOf: typeof missionOf === "function" ? missionOf : () => null });
  const totals = reliability.totals;
  const cable = decisions?.items?.find((d) => d.kind === "capacity")?.ref ?? resilience.cables?.[0]?.segment ?? null;
  const active = risk.drivers.filter((d) => d.score > 0);
  return {
    at: iso(now),
    weeks: WEEKS,
    from: iso(from),
    headline: [`Risk index ${risk.score} (${risk.band})`, `${plural(active.length, "driver")} for the AI workforce to take down`, work ? `${num(Math.round(work.totals.week.hours))} engineer-hours given back this week` : null, `${plural(fixes.items.length, "failure")} to fix before ${fixes.items.length === 1 ? "it happens" : "they happen"}`, `${overall.availabilityPct ?? "–"}% available over 12 weeks`].filter(Boolean).join(" · "),
    risk,
    work,
    partners,
    decisions,
    fixes,
    control,
    security: securityBrief(security),
    actions: quickActions({ cable }),
    availability: { overall, rings, tiers, reference: 99.9 },
    reliability,
    ages: { year: ages.year, km: ages.km, oldKm: ages.oldKm, oldCables: ages.oldCables, oldClosures: ages.oldClosures, closures: ages.closures.length, renewed: ages.renewed, meanCableAge: ages.meanCableAge, score: ages.score, worst: ages.worst },
    resilience,
    pipeline,
    twin: { cut: (twin.segments ?? []).filter((s) => s.status === "cut").length, degraded: (twin.segments ?? []).filter((s) => s.status === "degraded").length, atRisk: (twin.segments ?? []).filter((s) => s.status === "at_risk").length, wet: (twin.closures ?? []).filter((c) => c.status === "water").length, incidents: (twin.incidents ?? []).length },
    headlineFigures: { mttrH: totals.mttrH, hoursBetweenCableFaults: totals.hoursBetweenCableFaults },
  };
}

/** The resilience audit of Network planning when it is installed (a guarded import), else the simple check. */
async function resilienceSpof(services) {
  const simple = spofSimple({ services });
  const mod = await optional("./resilience.js");
  if (!mod) return simple;
  const fn = [mod.liveAudit, mod.resilienceAudit, mod.audit, mod.auditResilience, mod.rankedAudit, mod.resilience?.audit?.bind(mod.resilience)].find((x) => typeof x === "function");
  if (!fn) return simple;
  const result = await timed(() => fn(), 4000, null);
  return fromAudit(result, simple) ?? simple;
}

// ---------- the AI workforce's sections, from the live modules (each read guarded) ----------
const alarmCache = new Map();
/**
 * The engineering work the AI workforce carried (technology-workforce.js): the change calendar's requests and the
 * conflicts they had when raised, the alarm console's stream day by day (the trickle and every major incident's storm),
 * the acceptance tests (the field jobs and the OTDR module's own), the connections handed over, the reason-for-outage
 * and incident reports, the dig permits, and the missions.
 */
async function liveWork({ now, twin, missions, tickets }) {
  const [changesMod, alarmsMod, otdrMod, rfoMod] = await Promise.all(["./changes.js", "./alarm-storm.js", "./otdr.js", "./rfo.js"].map(optional));
  const since = dohaMidnight(dohaDay(now)) - 34 * DAY;
  const all = changesMod?.changeRequests ? safe(() => changesMod.changeRequests({ first: changesMod.addDays(dohaDay(now), -40), nights: 82, now }), []) : [];
  const changes = all.filter((c) => ms(c.raisedAt) >= since || ms(c.end) >= since);
  const freezes = changesMod?.freezesBetween ? safe(() => changesMod.freezesBetween(since - 7 * DAY, now + 60 * DAY), []) : [];
  const conflicts = conflictsAtRaise(changes, { detect: changesMod?.detectConflicts, freezes, from: since });
  const mis = safe(() => qnbn.incidents(), []);
  const storms = [
    ...mis.filter((m) => ms(m.openedAt) >= since && SEGMENT[m.segment]).map((m) => ({ id: m.id, at: m.openedAt, kind: "cut", target: m.segment, km: round(SEGMENT[m.segment].lengthKm * 0.45, 2) })),
    ...(twin.incidents ?? []).filter((i) => ms(i.at) >= since),
  ];
  const days = alarmDays({ now, days: 35, trickleOf: alarmsMod?.trickleOf, stormOf: alarmsMod?.stormOf, correlate: alarmsMod?.correlate, incidents: storms, cache: alarmCache });
  const jobs = safe(() => qnbn.fieldJobs(), []);
  const stored = otdrMod?.acceptanceTests ? await timed(() => otdrMod.acceptanceTests({ limit: 200 }), 3000, null) : null;
  const acceptance = [...jobs.filter((j) => /acceptance/i.test(j.type ?? "") && j.status === "done" && j.completedAt).map((j) => ({ at: j.completedAt })), ...(stored?.tests ?? []).map((t) => ({ at: t.at }))];
  const handovers = safe(() => qnbn.orders({ status: "completed", limit: 100_000 }).items, [])
    .filter((o) => o.rfsAt)
    .map((o) => ({ at: o.rfsAt }));
  const reports = tickets.filter((t) => t.status === "resolved" && t.outage && !t.excused && !t.incident && ["P1", "P2"].includes(t.priority));
  const permitsAll = safe(() => qnbn.permits(), []);
  // The reason-for-outage reports: each major incident's report as the RFO module drafts it from its records.
  const drafted = mis.filter((m) => m.rfoSentAt && (typeof rfoMod?.rfoFromRecords !== "function" || safe(() => Boolean(rfoMod.rfoFromRecords(m, { tickets: tickets.filter((t) => t.incident === m.id), jobs: jobs.filter((j) => j.incident === m.id) })), false)));
  const events = workEvents({ changes, conflicts, missions, alarmDays: days, acceptance, handovers, incidents: drafted, reports, permits: permitsAll, now });
  return engineeringWork(events, { now });
}

/** The field partners' performance (technology-workforce.js), from the field jobs, the vendors and the A2A exchanges. */
async function livePartners({ now }) {
  const [vendorsMod, meshMod] = await Promise.all(["../vendors.js", "../agent-mesh.js"].map(optional));
  const vendors = safe(() => vendorsMod.builtInVendors("telecom", now), []);
  const jobs = safe(() => qnbn.fieldJobs(), []);
  const tickets = safe(() => qnbn.tickets({ days: 40, limit: 100_000 }).items, []);
  const exchanges = safe(() => meshMod.agentMesh.exchanges({ limit: 400 }), []);
  return fieldPartners({ vendors, jobs, tickets, exchanges, now });
}

/** The decisions for the CTO (technology-workforce.js): Capacity's hot cables and Resilience's exposed circuits with their fixes. */
async function liveDecisions() {
  const [capMod, resMod] = await Promise.all(["./capacity.js", "./resilience.js"].map(optional));
  const capacity = capMod?.capacityOverview && capMod?.liveCapacity ? safe(() => capMod.capacityOverview(capMod.liveCapacity()).hot, []) : [];
  const resilience = [];
  const audit = resMod?.liveAudit ? safe(() => resMod.liveAudit(), null) : null;
  const rank = { critical: 0, high: 1, standard: 2 };
  const rows = (audit?.rows ?? []).filter((r) => r.severity > 0).sort((a, b) => (rank[a.criticality] ?? 3) - (rank[b.criticality] ?? 3) || (a.rank ?? 1e9) - (b.rank ?? 1e9));
  for (const row of rows.slice(0, 8)) {
    if (resilience.length >= 3 || typeof resMod?.liveFix !== "function") break;
    const fix = safe(() => resMod.liveFix(row), null);
    if (fix?.found && fix.recommended?.capex?.totalQar > 0) resilience.push({ row, fix });
  }
  return ctoDecisions({ capacity, resilience });
}

const CORE_KEYS = ["concierge", "frontoffice", "transport", "operations", "finance", "hr", "it"];
/** The controls on the AI workforce (technology-workforce.js): Access management's profiles and requests, the guardrails. */
async function liveControl({ now }) {
  const [accessMod, guardMod, personasMod, telecomMod] = await Promise.all(["../agent-access.js", "../guardrails.js", "../personas.js", "../industry-telecom.js"].map(optional));
  const specialists = telecomMod?.TELECOM?.specialists ?? [];
  const view = safe(() => accessMod.agentAccess.view(), null);
  const AGENTS = personasMod?.AGENTS ?? {};
  const team = (view?.agents ?? [])
    .filter((a) => CORE_KEYS.includes(a.key) || specialists.some((sp) => sp.name === a.name && a.custom))
    .map((a) => ({ key: a.key, name: a.name, title: a.title, ops: a.ops, autonomy: a.autonomy, portrait: CORE_KEYS.includes(a.key) ? `/agents/${a.key}.webp` : (AGENTS[a.key]?.portrait ?? specialists.find((sp) => sp.name === a.name)?.portrait ?? null) }));
  const g = safe(() => guardMod.guardrails.view(), null);
  return workforceControl({ agents: team, requests: safe(() => accessMod.agentAccess.requests(), []), events: safe(() => accessMod.agentAccess.events(), []), ledger: g?.ledger ?? [], policies: g?.policies ?? [], halted: g?.halted ?? null, now });
}

/** A mission in a few words (for a fix already in hand): its title, where it stands and how far it got. */
function missionSummary(workflowsMod, personasMod) {
  return (id) => {
    const w = safe(() => workflowsMod.workflows.get(id), null);
    if (!w) return null;
    const steps = w.steps ?? [];
    const lead = personasMod?.AGENTS?.[w.lead];
    return { id: w.id, title: w.title || w.label || w.data?.scenario?.name || w.id, status: w.status, statusText: w.statusText ?? null, lead: lead ? { key: lead.key, name: lead.name, title: lead.title } : null, done: steps.filter((s) => s.status === "done").length, total: steps.length, updatedAt: w.updatedAt ?? null };
  };
}

let cache = null;
/** The last CTO view worked out (for the playbooks' quick figures), or null. */
export const cachedTechnology = () => cache?.value ?? null;
/** The CTO's view now, from the live modules (cached for a few seconds: every console asks at once after a change). */
export async function technologyView({ now = Date.now(), fresh = false } = {}) {
  if (!fresh && cache && Math.abs(now - cache.at) < 5000) return cache.value;
  const twin = safe(() => twinState(), EMPTY_TWIN);
  const services = safe(() => qnbn.services({ limit: 100_000 }).items, []);
  const tickets = safe(() => qnbn.tickets({ days: 90, limit: 100_000 }).items, []);
  const permits = safe(() => qnbn.permits({ state: "active" }), []);
  const fleetMod = await optional("../fleet.js");
  const fleetView = safe(() => fleetMod.fleet.view(), null);
  const insights = safe(() => fleetMod.fleet.insights().filter((i) => i.network), []);
  const foresightMod = await optional("../foresight.js");
  const predictions = await timed(() => foresightMod?.foresight.predictions(), 4000, null);
  const security = await timed(() => securityView({ now }), 4000, null);
  const spof = await resilienceSpof(services);
  const [workflowsMod, personasMod] = await Promise.all(["../workflows.js", "../personas.js"].map(optional));
  const missions = safe(() => workflowsMod.workflows.list(), []);
  const [work, partners, decisions, control] = await Promise.all([timed(() => liveWork({ now, twin, missions, tickets }), 8000, null), timed(() => livePartners({ now }), 4000, null), timed(() => liveDecisions(), 8000, null), timed(() => liveControl({ now }), 4000, null)]);
  const value = buildTechnology({ now, twin, services, tickets, permits, insights, foresight: predictions?.items ?? [], fleet: fleetView, security, spof, work, partners, decisions, control, missionOf: missionSummary(workflowsMod, personasMod) });
  cache = { at: now, value };
  return value;
}

// ---------- the CTO's brief, printable ----------
const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const dohaWhen = (v) => (Number.isFinite(ms(v)) ? new Date(ms(v)).toLocaleString("en-GB", { weekday: "short", day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "Asia/Qatar" }) : "–");
const fixed = (v, d = 1) => (v == null || !Number.isFinite(Number(v)) ? "–" : Number(v).toFixed(d));
const width = (v) => `${clamp(Number(v) || 0, 0, 100).toFixed(1)}%`;
const TONE_CHIP = { ok: "ok", info: "info", warn: "warn", bad: "bad" };
/** Availability's tone against QNBN's 99.9% reference. */
const availabilityTone = (p) => (p == null ? "" : p >= 99.95 ? "ok" : p >= 99.9 ? "info" : p >= 99.8 ? "warn" : "bad");
const shortQar = (n) => (n == null ? "–" : Math.abs(n) >= 1_000_000 ? `QAR ${(n / 1_000_000).toFixed(2)}M` : Math.abs(n) >= 10_000 ? `QAR ${Math.round(n / 1000)}k` : qar(n));

/**
 * The CTO's technology and resilience brief as a standalone page (A4, printable to PDF from the browser): the risk index
 * and who in the AI workforce takes each driver down, the engineering work the agents carried, the field partners, the
 * decisions waiting for the CTO, the fixes before failure, the controls on the agents, security in brief, then
 * availability by ring and tier and the twelve weeks of MTTR and MTBF. Pure: from `technologyView()`.
 */
export function technologyBriefHtml(t) {
  const risk = t.risk;
  const totals = t.reliability.totals;
  const overall = t.availability.overall;
  const chip = (text, tone = "") => `<span class="chip ${TONE_CHIP[tone] ?? ""}">${esc(text)}</span>`;
  const table = (head, rows, empty) => (rows.length ? `<table><thead><tr>${head.map((h) => `<th${h.startsWith(">") ? ' class="r"' : ""}>${esc(h.replace(/^>/, ""))}</th>`).join("")}</tr></thead><tbody>${rows.map((r) => `<tr>${r.join("")}</tr>`).join("")}</tbody></table>` : `<p class="empty">${esc(empty)}</p>`);
  const td = (html, right = false) => `<td${right ? ' class="r"' : ""}>${html}</td>`;
  const kpi = (label, value, note, tone = "") => `<div class="kpi ${tone}"><span>${esc(label)}</span><strong>${esc(value)}</strong><small>${esc(note)}</small></div>`;
  const trend = (v) => (v == null || !Number.isFinite(v) || v === 0 ? "flat on the 8 weeks before" : `${v > 0 ? "+" : ""}${v}% on the 8 weeks before`);
  const bands = risk.bands.map((b, i) => `<i class="band ${b.tone ?? ""}" style="width:${width(((b.max - (i ? risk.bands[i - 1].max : -1)) / 101) * 100)}" title="${esc(b.label)}"><em>${esc(b.label)}</em></i>`).join("");
  const drivers = risk.drivers.map((d) =>
    [
      td(`<b>${esc(d.label)}</b><br><small>${esc(d.headline)}</small>`),
      td(`<span class="meter"><i class="${d.score >= 70 ? "bad" : d.score >= 40 ? "warn" : "ok"}" style="width:${width(d.score)}"></i></span>`),
      td(`<b>${esc(d.score)}</b>`, true),
      td(`<b>+${esc(fixed(d.points, 1))}</b>`, true),
      td(d.mitigation ? `${d.mitigation.story.map((s) => `<b>${esc(s.name)}</b> ${esc(s.does)}`).join(" → ")}${d.mitigation.quiet ? " <small>(nothing to do now)</small>" : ""}` : "–"),
    ],
  );
  const w = t.work;
  const workRows = (w?.rows ?? []).map((r) => [td(`<b>${esc(r.label)}</b><br><small>${esc(r.agents.map((a) => a.name).join(", "))}${r.partners.length ? ` · with ${esc(r.partners.join(", "))}` : ""}</small>`), td(esc(r.week.figures.map((f) => `${num(f.value)} ${f.label}`).join(" · ")) + (r.week.noiseRemovedPct != null ? ` · ${esc(fixed(r.week.noiseRemovedPct, 1))}% noise removed` : "")), td(esc(r.month.figures.map((f) => `${num(f.value)} ${f.label}`).join(" · ")) + (r.month.noiseRemovedPct != null ? ` · ${esc(fixed(r.month.noiseRemovedPct, 1))}% noise removed` : "")), td(`${esc(fixed(r.week.hours, 0))} h`, true), td(`${esc(fixed(r.month.hours, 0))} h`, true)]);
  const p = t.partners;
  const partnerRows = (p?.rows ?? []).map((r) => [td(`<b>${esc(r.name)}</b><br><small>${esc(r.role)}${r.a2a ? " · over A2A" : ""}</small>`), td(esc(num(r.month.jobs)), true), td(r.month.onTimePct == null ? "–" : chip(`${fixed(r.month.onTimePct, 1)}%`, r.month.onTimePct >= 90 ? "ok" : r.month.onTimePct >= 75 ? "warn" : "bad"), true), td(r.month.avgToSiteMin == null ? "–" : `${esc(r.month.avgToSiteMin)} min <small>(contract ${esc(r.contractMin)})</small>`, true), td(r.month.repairH == null ? "–" : `${esc(fixed(r.month.repairH, 1))} h`, true), td(esc(num(r.open)), true), td(esc(shortQar(r.month.spendQar)), true)]);
  const decisionRows = (t.decisions?.items ?? []).map((d) => [td(`<b>${esc(d.title)}</b><br><small>${esc(d.action)}${d.why ? ` · ${esc(d.why)}` : ""}</small>`), td(esc(shortQar(d.capexQar)), true), td(esc(shortQar(d.revenueAtRiskQar)), true), td(d.paybackMonths == null ? "–" : `${esc(d.paybackMonths)} months`, true), td(`<small>${esc(d.case.slice(-1)[0] ?? "")}</small>`)]);
  const fixRows = (t.fixes?.items ?? []).map((x) => [td(`<b>${esc(x.title)}</b><br><small>${esc([x.asset, x.window, x.vendor].filter(Boolean).join(" · "))}</small>`), td(x.daysToFailure == null ? "–" : x.daysToFailure < 1 ? "&lt; 1 day" : `${esc(fixed(x.daysToFailure, 1))} days`, true), td(x.impact ? `${esc(plural(x.impact.clients, "client"))}, ${esc(plural(x.impact.services, "service"))}${x.impact.monthlyQar ? ` · ${esc(shortQar(x.impact.monthlyQar))} a month` : ""}` : "–"), td(x.costAvoidedQar ? esc(shortQar(x.costAvoidedQar)) : "–", true), td(chip(x.state, x.state === "predicted" ? "warn" : "ok"))]);
  const c = t.control;
  const controlRows = (c?.agents ?? []).map((a) => [td(`<b>${esc(a.name)}</b><br><small>${esc(a.title)}</small>`), td(esc(a.alone.slice(0, 3).join("; "))), td(esc([...a.person.slice(0, 2), ...a.never].join("; ") || "–"))]);
  const s = t.security;
  const security = s ? `<p class="lead">${esc(s.headline)}.</p>${table(["Severity", "Threat", "What the SOC did"], s.top.map((a) => [td(chip(a.severityLabel ?? a.severity, a.severity === "high" || a.severity === "critical" ? "bad" : a.severity === "medium" ? "warn" : "info")), td(esc(a.title)), td(`<small>${esc(a.outcome)}</small>`)]), "No threat dealt with in the last 24 hours.")}` : `<p class="empty">The security view was not available when this brief was made.</p>`;
  const rings = t.availability.rings.slice(0, 8).map((r) => [td(`<b>${esc(r.label ?? r.name)}</b>`), td(esc(num(r.services)), true), td(chip(`${fixed(r.availabilityPct, 3)}%`, availabilityTone(r.availabilityPct)), true), td(esc(r.faults), true), td(r.mttrH == null ? "–" : `${fixed(r.mttrH, 1)} h`, true), td(r.status && r.status !== "ok" ? chip(r.status === "at_risk" ? "Digging near" : r.status === "cut" ? "Cut" : "Degrading", r.status === "cut" ? "bad" : "warn") : chip("OK", "ok"))]);
  const tiers = t.availability.tiers.map((r) => [td(`<b>${esc(r.label ?? r.name)}</b>`), td(chip(`${fixed(r.availabilityPct, 3)}%`, availabilityTone(r.availabilityPct)), true), td(esc(r.faults), true), td(r.mttrH == null ? "–" : `${fixed(r.mttrH, 1)} h`, true)]);
  const maxFaults = Math.max(1, ...t.reliability.weeks.map((x) => x.fibreFaults ?? 0));
  const weeks = t.reliability.weeks.map((x) => [td(esc(x.label)), td(`<span class="spark"><i style="width:${width(((x.fibreFaults ?? 0) / maxFaults) * 100)}"></i></span> ${esc(x.fibreFaults ?? 0)}`), td(x.mttrH == null ? "–" : `${fixed(x.mttrH, 1)} h`, true), td(x.mtbfH == null ? "–" : `${fixed(x.mtbfH / 24, 1)} days`, true)]);
  const decisionsWaiting = t.decisions?.items?.length ?? 0;
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Technology and resilience brief · ${esc(dohaWhen(t.at))} · QNBN</title>
<style>
:root{--navy:#0b1730;--ink:#0f172a;--ink2:#334155;--ink3:#64748b;--line:#e2e8f0;--accent:#0e7490;--bad:#b91c1c;--warn:#b45309;--ok:#047857;--info:#1d4ed8}
*{box-sizing:border-box}body{margin:0;background:#eef2f7;color:var(--ink);font:13px/1.5 "Segoe UI",Arial,sans-serif}
.page{max-width:1080px;margin:24px auto;background:#fff;border-radius:14px;box-shadow:0 18px 40px -24px rgb(15 23 42/.45);overflow:hidden}
header{display:flex;align-items:center;justify-content:space-between;gap:20px;padding:20px 28px;background:linear-gradient(110deg,#fff 55%,#e0f2fe);border-bottom:4px solid var(--accent)}
header img{height:42px}header .org{color:var(--ink3);font-size:12px;letter-spacing:.08em;text-transform:uppercase}
header .doc{text-align:right}header .doc b{display:block;font-size:19px;letter-spacing:.04em;color:var(--navy)}header .doc span{color:var(--ink2)}
.hero{display:grid;grid-template-columns:auto 1fr;gap:26px;align-items:center;padding:22px 28px 12px}
.score{display:grid;place-items:center;width:132px;height:132px;border-radius:50%;background:conic-gradient(var(--tone) ${width(risk.score)},#e2e8f0 0);position:relative}
.score::after{content:"";position:absolute;inset:12px;border-radius:50%;background:#fff}
.score div{position:relative;z-index:1;text-align:center}.score strong{display:block;font-size:38px;line-height:1;color:var(--navy)}.score span{font-size:11px;letter-spacing:.1em;text-transform:uppercase;color:var(--ink2)}
.hero h1{margin:0 0 6px;font-size:22px;line-height:1.25;color:var(--navy)}.hero p{margin:0 0 10px;color:var(--ink2);font-size:14px;max-width:80ch}
.bands{display:flex;height:22px;border-radius:6px;overflow:hidden;position:relative;max-width:560px}
.band{display:flex;align-items:center;justify-content:center;font-style:normal;font-size:10px;color:#fff;letter-spacing:.04em}.band em{font-style:normal}
.band.ok{background:#10b981}.band.info{background:#3b82f6}.band.warn{background:#f59e0b}.band.bad{background:#e11d48}.band:last-child{background:#9f1239}
.marker{position:relative;max-width:560px;height:12px}.marker i{position:absolute;top:0;left:${width(((risk.score + 0.5) / 101) * 100)};width:0;height:0;border-left:7px solid transparent;border-right:7px solid transparent;border-bottom:10px solid var(--navy);transform:translateX(-7px)}
.kpis{display:grid;grid-template-columns:repeat(6,1fr);gap:10px;padding:4px 28px 16px}
.kpi{border:1px solid var(--line);border-radius:10px;padding:10px 12px}.kpi span{display:block;color:var(--ink3);font-size:10.5px;text-transform:uppercase;letter-spacing:.07em}.kpi strong{font-size:20px}.kpi small{display:block;color:var(--ink3);font-size:11px}
.kpi.bad strong{color:var(--bad)}.kpi.warn strong{color:var(--warn)}.kpi.ok strong{color:var(--ok)}
section{padding:6px 28px 14px}h2{margin:10px 0 8px;font-size:13px;letter-spacing:.08em;text-transform:uppercase;color:var(--accent)}
table{width:100%;border-collapse:collapse}th{padding:6px 8px;border-bottom:1.5px solid var(--line);color:var(--ink3);font-size:10.5px;text-align:left;text-transform:uppercase;letter-spacing:.06em}td{padding:7px 8px;border-bottom:1px solid #f1f5f9;vertical-align:top}
th.r,td.r{text-align:right;white-space:nowrap}td small{color:var(--ink3)}td ul{margin:0;padding-left:16px;color:var(--ink2)}
.meter,.spark{display:inline-block;width:90px;height:7px;border-radius:99px;background:#e2e8f0;overflow:hidden;vertical-align:middle}.spark{width:70px;height:6px;margin-right:6px}
.meter i,.spark i{display:block;height:100%;border-radius:99px;background:var(--accent)}.meter i.ok{background:#10b981}.meter i.warn{background:#f59e0b}.meter i.bad{background:#e11d48}
.chip{display:inline-block;padding:1px 8px;border-radius:999px;background:#f1f5f9;color:var(--ink2);font-size:11px;font-weight:600;white-space:nowrap}.chip.bad{background:#fef2f2;color:var(--bad)}.chip.warn{background:#fff7e6;color:var(--warn)}.chip.ok{background:#ecfdf3;color:var(--ok)}.chip.info{background:#eef4ff;color:var(--info)}
.cols{display:grid;grid-template-columns:1fr 1fr;gap:18px}
.facts{display:grid;grid-template-columns:repeat(4,1fr);gap:10px;margin-bottom:8px}.facts div{border:1px solid var(--line);border-radius:10px;padding:8px 10px}.facts b{display:block;font-size:18px;color:var(--navy)}.facts span{color:var(--ink3);font-size:11.5px}
.lead{margin:0 0 8px;color:var(--ink2)}.empty{margin:0;color:var(--ink3)}
footer{display:flex;justify-content:space-between;gap:12px;padding:12px 28px 18px;color:var(--ink3);font-size:11.5px;border-top:1px solid var(--line)}
.bar{position:sticky;top:0;z-index:2;display:flex;justify-content:flex-end;gap:8px;max-width:1080px;margin:0 auto;padding:12px 0 0}.bar button{border:0;border-radius:8px;padding:8px 16px;background:var(--navy);color:#fff;font:600 13px "Segoe UI",Arial,sans-serif;cursor:pointer}
@media print{@page{size:A4;margin:12mm}body{background:#fff;-webkit-print-color-adjust:exact;print-color-adjust:exact}.bar{display:none}.page{margin:0;max-width:none;box-shadow:none;border-radius:0}tr,.kpi,.facts div{break-inside:avoid}h2{break-after:avoid}}
@media (max-width:820px){.kpis{grid-template-columns:repeat(2,1fr)}.cols,.hero{grid-template-columns:1fr}.facts{grid-template-columns:repeat(2,1fr)}}
</style></head>
<body>
<div class="bar"><button type="button" onclick="window.print()">Print or save as PDF</button></div>
<main class="page" style="--tone:${{ ok: "#10b981", info: "#3b82f6", warn: "#f59e0b", bad: "#e11d48" }[risk.tone] ?? "#0e7490"}">
<header><div><img src="/brand/qnbn-wordmark.png" alt="QNBN · Qatar National Broadband Network"><div class="org">Technology &amp; network operations · for the CTO</div></div><div class="doc"><b>TECHNOLOGY &amp; RESILIENCE BRIEF</b><span>${esc(dohaWhen(t.at))} · the 12 weeks from ${esc(shortDate(ms(t.from)))}</span></div></header>
<div class="hero"><div class="score" role="img" aria-label="Network risk index ${esc(risk.score)} of 100, ${esc(risk.band)}"><div><strong>${esc(risk.score)}</strong><span>${esc(risk.band)}</span></div></div><div>
<h1>Network risk index ${esc(risk.score)} of 100 · ${esc(risk.band)}</h1>
<p>${esc(t.headline)}.</p>
<div class="bands">${bands}</div><div class="marker"><i></i></div></div></div>
<div class="kpis">${kpi("Availability · 12 weeks", `${fixed(overall.availabilityPct, 3)}%`, `cable faults alone ${fixed(overall.fibreAvailabilityPct, 3)}%`, availabilityTone(overall.availabilityPct))}${kpi("MTTR · time to restore", `${fixed(totals.mttrH, 1)} h`, trend(totals.mttrTrendPct), totals.mttrTrendPct > 0 ? "warn" : "ok")}${kpi("MTBF · per cable", `${fixed(totals.mtbfDays, 1)} days`, trend(totals.mtbfTrendPct), totals.mtbfTrendPct < 0 ? "warn" : "ok")}${kpi("Hours given back", w ? `${fixed(w.totals.week.hours, 0)} h` : "–", w ? `this week · ${fixed(w.totals.month.hours, 0)} h this month` : "not available")}${kpi("Fixed before failing", num(t.fixes?.items?.length ?? 0), `${num(t.fixes?.totals?.inHand ?? 0)} in hand · ${shortQar(t.fixes?.totals?.avoidedQar ?? 0)} avoided`, "ok")}${kpi("Decisions for the CTO", num(decisionsWaiting), decisionsWaiting ? `${shortQar(t.decisions.totals.capexQar)} of capex` : "nothing waiting", decisionsWaiting ? "warn" : "ok")}</div>
<section><h2>Network risk, and what the AI workforce is doing about it</h2>${table(["Driver", "Score · 0–100", ">", ">Points", "Who takes it down"], drivers, "No driver.")}<p class="empty" style="margin-top:6px">Each driver is scored 0–100 and weighted; the index is the sum of the points. Bands: ${risk.bands.map((b) => `${esc(b.label)} ≤ ${esc(b.max)}`).join(" · ")}. Single points of failure: ${esc(t.resilience?.source ?? "–")}.</p></section>
<section><h2>Engineering work the AI workforce carries</h2>${w ? `${table(["Work", "This week", "This month", ">Hours · week", ">Hours · month"], workRows, "No work recorded.")}<p class="empty" style="margin-top:6px">${esc(`${fixed(w.totals.week.hours, 0)} engineer-hours given back this week, ${fixed(w.totals.month.hours, 0)} this month (about ${fixed(w.totals.month.engineers, 1)} engineers' month). ${w.basis.join(" ")}`)}</p>` : `<p class="empty">The engineering work was not available when this brief was made.</p>`}</section>
<section><h2>Field partners, managed by the AI workforce · this month</h2>${p ? `${table(["Partner", ">Jobs", ">On time", ">Time to site", ">Repair time", ">Open now", ">Spend"], partnerRows, "No field jobs this month.")}<p class="empty" style="margin-top:6px">${esc(`Karim dispatches the crews and Ziad books the work and raises the work orders; ${p.totals.a2aWeek} A2A exchanges with the partners' agents this week. ${p.basis}`)}</p>` : `<p class="empty">The field partners were not available when this brief was made.</p>`}</section>
<section><h2>Decisions for the CTO</h2>${table(["Decision", ">Capex", ">Revenue at risk", ">Payback", "Business case (Amira)"], decisionRows, "No decision is waiting.")}</section>
<section><h2>Fixes before they fail</h2>${table(["Prediction", ">To the limit", "Client impact avoided", ">Cost avoided", "State"], fixRows, "No failure predicted in the next 14 days.")}</section>
<section><h2>Control of the AI workforce</h2>${c ? `<div class="facts"><div><b>${esc(num(c.week.approvals))}</b><span>approvals given this week${c.week.people.length ? ` (${esc(c.week.people.join(", "))})` : ""}</span></div><div><b>${esc(num(c.week.holds))}</b><span>held for a person</span></div><div><b>${esc(num(c.week.stops))}</b><span>stopped by policy</span></div><div><b>${esc(num(c.audit.week))}</b><span>entries in the audit trail${c.paused ? ` · autonomy paused by ${esc(c.paused.by)}` : ""}</span></div></div>${table(["Agent", "May do alone", "Needs a person"], controlRows, "No agent profiles.")}` : `<p class="empty">The controls were not available when this brief was made.</p>`}</section>
<section><h2>Security, in brief</h2>${security}</section>
<section class="cols"><div><h2>Availability by ring · worst first</h2>${table(["Ring", ">Services", ">Availability", ">Faults", ">MTTR", "Now"], rings, "No ring data.")}</div><div><h2>By cable tier</h2>${table(["Tier", ">Availability", ">Faults", ">MTTR"], tiers, "No tier data.")}<h2>Twelve weeks</h2>${table(["Week of", "Cable faults", ">MTTR", ">MTBF"], weeks, "No weeks yet.")}</div></section>
<footer><span>From the live console: the network twin, QNBN's trouble tickets, field jobs and service records, dig permits, the change calendar, the plant's trend models and the security operations centre · ${esc(dohaWhen(t.at))} (Doha)</span><span>QNBN · Qatar National Broadband Network · NOC 24/7</span></footer>
</main>
</body></html>`;
}
