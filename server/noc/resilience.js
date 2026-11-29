// The shared-route (SRLG) audit for QNBN's network planning manager and CTO. For every circuit, where its main path and
// its protection path share risk: the same cable on both, two cables in the same duct (within 100 m of each other for
// 300 m or more), the same central office or POP in the middle of both, the same landing station; and the circuits with
// no protection at all. Each is scored (criticality × severity of the shared risk × monthly value) and ranked. For each
// shared element, a what-if (that element cut: the circuits down, the clients and the service credits at stake, worked
// out on the network model and QNBN's records, never on the live twin) and a proposed fix: a diverse route that avoids
// the shared elements, any new lead-in to build with its cost, and the availability gained. QNBN's own words for the
// standard: diverse routing is "a second path sharing no duct or chamber with the first".
import { chatJson } from "../azure.js";
import { config } from "../config.js";
import { onLand } from "../network-geo.js";
import { NETWORK, networkRoute, networkTwin } from "../network-twin.js";
import { qnbn } from "../qnbn.js";
import { DAY, serviceCredit, SLA, SLA_PROFILES } from "../qnbn-data.js";
import { settings } from "../settings.js";
import { mapOf } from "../visuals.js";
import { frame } from "../visuals-network.js";
import { BUILD, cableLines, clamp, corridors, ductCost, lengthOf, liveCapacity, round, sample, sharedRun, toKm, withOverheads } from "./capacity.js";

const table = (list) => Object.assign(Object.create(null), Object.fromEntries(list.map((x) => [x.id, x])));
const sum = (list, f = (x) => x) => list.reduce((s, x, i) => s + (Number(f(x, i)) || 0), 0);
const uniq = (list) => [...new Set(list)];
const clip = (text, max) => String(text ?? "").replace(/\s+/g, " ").trim().slice(0, max);
const plural = (n, word, many = `${word}s`) => `${Number(n).toLocaleString("en-US")} ${n === 1 ? word : many}`;
const qar = (n) => `QAR ${Math.round(n).toLocaleString("en-US")}`;
const fail = (status, message) => Object.assign(new Error(message), { status });
const MIN_YEAR = 525_600;
const HOURS_YEAR = 8_760;
/** Expected outage for a sentence: "73 minutes", "4.2 minutes", "8 seconds". */
const outageText = (min) => {
  if (min >= 1) {
    const v = round(min, min >= 10 ? 0 : 1);
    return `${v.toLocaleString("en-US")} minute${v === 1 ? "" : "s"}`;
  }
  const s = Math.max(1, Math.round(min * 60));
  return `${s} second${s === 1 ? "" : "s"}`;
};
export const WEIGHT = Object.freeze({ critical: 3, high: 2, standard: 1 });
const KIND_LABEL = { co: "central office", pop: "POP", landing: "landing station", dc: "data centre", venue: "customer site" };

// ---------- the network, indexed ----------
const indexCache = new WeakMap();
/** Lookups over a network (the live NETWORK, or a test's fixture with the same shape). */
export function networkIndex(net = NETWORK) {
  let idx = indexCache.get(net);
  if (idx) return idx;
  const bySite = new Map();
  for (const s of net.segments) for (const end of [s.from, s.to]) bySite.set(end, [...(bySite.get(end) ?? []), s.id]);
  idx = { net, live: net === NETWORK, SITE: table(net.sites), SEGMENT: table(net.segments), CIRCUIT: table(net.circuits ?? []), bySite, routeKm: sum(net.segments, (s) => s.lengthKm) };
  indexCache.set(net, idx);
  return idx;
}

/** A path's polyline from `start`, each cable turned the way the path runs. */
export function pathPoints(ids, start, idx) {
  let here = start;
  const out = [];
  for (const id of ids) {
    const s = idx.SEGMENT[id];
    if (!s) continue;
    const forward = s.from === here;
    const pts = forward ? s.points : [...s.points].reverse();
    out.push(...(out.length ? pts.slice(1) : pts));
    here = forward ? s.to : s.from;
  }
  return out;
}

/**
 * The shortest way between two sites (by length) avoiding some cables and passing through none of `avoidSites`. On the
 * live network it is the twin's own router (networkRoute) with those sites' cables as the down set; on a test network,
 * the same rules here (never through a customer's access cable that does not end at either end).
 */
export function routeOn(idx, from, to, avoid = new Set(), avoidSites = new Set()) {
  if (!idx.SITE[from] || !idx.SITE[to]) return null;
  if (from === to) return { segments: [], km: 0, points: [[idx.SITE[from].lat, idx.SITE[from].lon]] };
  const down = new Set(avoid);
  for (const site of avoidSites) if (site !== from && site !== to) for (const id of idx.bySite.get(site) ?? []) down.add(id);
  if (idx.live) return networkRoute(from, to, down);
  const dist = new Map([[from, 0]]);
  const prev = new Map();
  const open = new Set([from]);
  while (open.size) {
    let here = null;
    for (const n of open) if (here === null || dist.get(n) < dist.get(here)) here = n;
    open.delete(here);
    if (here === to) break;
    for (const s of idx.net.segments) {
      if (down.has(s.id) || (s.from !== here && s.to !== here)) continue;
      if (s.tier === "access" && s.to !== from && s.to !== to) continue;
      const next = s.from === here ? s.to : s.from;
      const d = dist.get(here) + s.lengthKm;
      if (d < (dist.get(next) ?? Infinity)) {
        dist.set(next, d);
        prev.set(next, { site: here, segment: s.id });
        open.add(next);
      }
    }
  }
  if (!prev.has(to)) return null;
  const legs = [];
  for (let at = to; at !== from; at = prev.get(at).site) legs.unshift(prev.get(at).segment);
  return { segments: legs, km: round(dist.get(to), 1), points: pathPoints(legs, from, idx) };
}

/** The sites a path passes, in order, from the cables it lists (null when a cable is unknown; ok false when they do not join up). */
export function chainOf(ids, idx) {
  const segs = (ids ?? []).map((id) => idx.SEGMENT[id]);
  if (!segs.length || segs.some((s) => !s)) return null;
  let start = segs[0].from;
  if (segs.length > 1) start = segs[1].from === segs[0].to || segs[1].to === segs[0].to ? segs[0].from : segs[0].to;
  const sites = [start];
  let here = start;
  for (const s of segs) {
    const next = s.from === here ? s.to : s.to === here ? s.from : null;
    if (!next) return { sites, ok: false, ends: [sites[0], sites.at(-1)] };
    sites.push(next);
    here = next;
  }
  return { sites, ok: true, ends: [sites[0], sites.at(-1)] };
}

// ---------- how often things fail (from QNBN's own record of major incidents) ----------
export const resilienceSettings = settings.define({
  id: "process.resilience",
  title: "Resilience audit",
  area: "Processes",
  description: "How the shared-route audit rates how often a cable is cut and how long a repair takes: from QNBN's major incidents over a recent window, within bounds, and the planning figures it falls back on when that window holds no record. Every circuit's expected outage, the what-ifs and the fixes' gains follow.",
  editions: ["telecom"],
  read: "admin",
  fields: [
    { key: "windowDays", label: "Major incidents read", help: "How far back the audit reads QNBN's major incidents for the cut rate and the repair time.", type: "number", integer: true, min: 30, max: 365, unit: "days", default: 90 },
    { key: "mttrHours", label: "Repair time without a record", help: "The repair time of a cable cut when no major incident in the window says otherwise.", type: "number", min: 0.5, max: 96, step: 0.5, unit: "hours", default: 8 },
    { key: "cutsPer100Km", label: "Cut rate without a record", help: "Cable cuts per 100 km a year when no major incident in the window says otherwise.", type: "number", min: 0.1, max: 20, step: 0.1, unit: "a year per 100 km", default: 1.6 },
    { key: "cutsMin", label: "Lowest cut rate", help: "The cut rate read from the incidents is never below this.", type: "number", min: 0.1, max: 20, step: 0.1, unit: "a year per 100 km", default: 0.8 },
    { key: "cutsMax", label: "Highest cut rate", help: "The cut rate read from the incidents is never above this.", type: "number", min: 0.1, max: 50, step: 0.1, unit: "a year per 100 km", default: 6 },
  ],
  validate: (v) => (v.cutsMin < v.cutsMax ? [] : [`Lowest cut rate: below the highest (${v.cutsMax})`]),
});
/**
 * Cable cuts per 100 km a year and the median repair time, from QNBN's major incidents over the window read (90 days as
 * published; at least 0.8 and at most 6 cuts per 100 km a year; 1.6 and 8 hours when there is no record, as customized
 * in Admin › Processes). Cables in the city and the suburbs are cut more often than long-haul routes in open country; a
 * central office or POP is lost (power, fire, flooding) for a fraction of an hour a year.
 */
export function failureModel({ incidents = [], now = Date.now(), routeKm = networkIndex().routeKm } = {}) {
  const r = resilienceSettings.get();
  const since = now - r.windowDays * DAY;
  const recent = incidents.filter((i) => {
    const at = Date.parse(i.openedAt ?? i.at);
    return Number.isFinite(at) && at >= since && at <= now;
  });
  const hours = recent.map((i) => Number(i.durationH)).filter((h) => Number.isFinite(h) && h > 0).sort((a, b) => a - b);
  const cuts = recent.length ? clamp((recent.length * (365 / r.windowDays) * 100) / Math.max(1, routeKm), r.cutsMin, r.cutsMax) : r.cutsPer100Km;
  return {
    cutsPer100KmYear: round(cuts, 2),
    mttrHours: hours.length ? round(hours[Math.floor(hours.length / 2)], 1) : r.mttrHours,
    incidents: recent.length,
    days: r.windowDays,
    tier: { trunk: 1.25, metro: 1.25, access: 1.4, "long-haul": 0.65, new: 1.3 },
    siteHoursYear: { co: 0.3, pop: 0.6, landing: 0.5, dc: 0.25, venue: 0.4 },
    source: recent.length ? `QNBN's ${plural(recent.length, "major incident")} in the last ${r.windowDays} days over ${Math.round(routeKm).toLocaleString("en-US")} km of cable` : `QNBN planning defaults (no major incident in the last ${r.windowDays} days)`,
  };
}
/** The share of a year a cable of `km` (tier) is cut. */
export const cableOutage = (km, tier, model) => ((model.cutsPer100KmYear / 100) * (model.tier[tier] ?? 1) * km * model.mttrHours) / HOURS_YEAR;
/** The share of a year a site is lost. */
export const siteOutage = (site, model) => (model.siteHoursYear[site?.kind] ?? 0.5) / HOURS_YEAR;

// ---------- what two paths share ----------
const SITE_SEVERITY = { co: 0.5, pop: 0.55, dc: 0.45, landing: 0.7, venue: 0.5 };
export const BADGE = Object.freeze({ cable: "same-cable", duct: "same-duct", site: "same-co", landing: "same-landing", unprotected: "no-protection", record: "record-gap" });
export const BADGE_LABEL = Object.freeze({ "same-cable": "Same cable", "same-duct": "Same duct", "same-co": "Same CO/POP", "same-landing": "Same landing station", "no-protection": "No protection", "record-gap": "Record gap" });

/**
 * The risk two paths between the same two places share: cables on both; a cable of one in the same duct as a cable of
 * the other (≥ 300 m within 100 m); sites in the middle of both (the two ends excluded: every path has them); a landing
 * station on both. `a`, `b`: { segments, sites }; `extra`: planned new routes on b's side ({ id, from, to, points }).
 */
export function sharedRisks(a, b, idx, { extra = [] } = {}) {
  const ends = new Set([a.sites[0], a.sites.at(-1)]);
  const cables = a.segments.filter((id) => b.segments.includes(id));
  const mid = (sites) => sites.filter((s) => !ends.has(s));
  const bMid = new Set(mid(b.sites));
  const sites = uniq(mid(a.sites).filter((s) => bMid.has(s)));
  const landing = uniq(a.sites.filter((s) => idx.SITE[s]?.kind === "landing" && b.sites.includes(s)));
  const list = corridors(idx.net);
  const ducts = [];
  for (const p of a.segments) {
    for (const q of b.segments) {
      // A pair in the same duct, unless both are the shared cable itself (a duct next to a shared cable still matters to the fix).
      if (q === p || (cables.includes(p) && cables.includes(q))) continue;
      const c = list.find((x) => (x.a === p && x.b === q) || (x.a === q && x.b === p));
      if (c) ducts.push({ a: p, b: q, km: c.km, points: c.points, behindShared: cables.includes(p) || cables.includes(q) });
    }
    for (const e of extra) {
      const r = sharedRun(idx.SEGMENT[p], e, idx.SITE);
      if (r.km >= 0.3) ducts.push({ a: p, b: e.id, km: r.km, points: r.run?.points ?? [], behindShared: false });
    }
  }
  return { cables, sites: sites.filter((s) => idx.SITE[s]?.kind !== "landing"), landing, ducts };
}

/** The risk elements of a comparison, each with what it is, why it matters and how severe (0-1). */
function riskItems(shared, idx) {
  const out = [];
  for (const id of shared.cables) {
    const s = idx.SEGMENT[id];
    out.push({ kind: "cable", id, label: `Same cable: ${id}`, detail: `${s.name} (${s.lengthKm} km, ${s.fibres} fibres) is on both the main and the protection path: one cut takes both down.`, severity: 1, segments: [id], km: s.lengthKm, points: s.points });
  }
  for (const d of shared.ducts) out.push({ kind: "duct", id: `${d.a}+${d.b}`, label: `Same duct: ${d.a} and ${d.b}`, detail: `${d.a} and ${d.b} run within 100 m of each other for ${Math.round(d.km * 1000).toLocaleString("en-US")} m${d.behindShared ? ", next to the shared cable" : ""}: one excavator can cut both.`, severity: round(0.6 + 0.3 * Math.min(1, d.km / 2), 2), segments: [d.a, d.b], km: d.km, points: d.points });
  for (const id of shared.sites) {
    const s = idx.SITE[id];
    out.push({ kind: "site", id, label: `Same ${KIND_LABEL[s.kind] ?? "site"}: ${s.name}`, detail: `Both paths pass through ${s.name}: losing the building (power, fire, flooding) or its cable vault takes both down.`, severity: SITE_SEVERITY[s.kind] ?? 0.5, site: id, points: [[s.lat, s.lon]] });
  }
  for (const id of shared.landing) {
    const s = idx.SITE[id];
    out.push({ kind: "landing", id, label: `Same landing station: ${s.name}`, detail: `Both paths rely on ${s.name}, QNBN's only cable landing in Doha: subsea diversity (GBI's east and west segments) is GBI's to provide.`, severity: SITE_SEVERITY.landing, site: id, points: [[s.lat, s.lon]], fixable: false });
  }
  return out;
}
const combined = (risks) => round(1 - risks.filter((r) => r.severity > 0).reduce((p, r) => p * (1 - r.severity), 1), 3);

/** The sites a path passes from a known start (null when it does not join up). */
function walkFrom(ids, start, idx) {
  const sites = [start];
  let here = start;
  for (const id of ids) {
    const s = idx.SEGMENT[id];
    const next = s?.from === here ? s.to : s?.to === here ? s.from : null;
    if (!next) return null;
    sites.push(next);
    here = next;
  }
  return sites;
}

// ---------- availability ----------
/**
 * Expected availability of a circuit from the failure model: a single path is down whenever any of its cables or middle
 * sites is; a protected one only when both paths are down at once, or when a shared element fails (a shared cable, a
 * shared duct's stretch, a shared building). `extraKm`: new build on the protection side.
 */
export function availabilityOf({ primary, protection = null, shared = { cables: [], sites: [], landing: [], ducts: [] } }, idx, model) {
  const cableU = (id) => cableOutage(idx.SEGMENT[id].lengthKm, idx.SEGMENT[id].tier, model);
  const middle = (path) => path.sites.slice(1, -1);
  const skipCables = new Set(shared.cables);
  const skipSites = new Set([...shared.sites, ...shared.landing]);
  const pathU = (path) => sum(path.segments.filter((id) => !skipCables.has(id) && idx.SEGMENT[id]), cableU) + sum(middle(path).filter((s) => !skipSites.has(s)), (s) => siteOutage(idx.SITE[s], model)) + (path.extraKm ? cableOutage(path.extraKm, "new", model) : 0);
  let u;
  if (!protection) u = pathU(primary);
  else {
    const common = sum(shared.cables, cableU) + sum([...shared.sites, ...shared.landing], (s) => siteOutage(idx.SITE[s], model)) + sum(shared.ducts.filter((d) => !d.behindShared), (d) => cableOutage(d.km, "metro", model));
    u = common + pathU(primary) * pathU(protection);
  }
  return { unavailability: u, availabilityPct: round((1 - u) * 100, 5), outageMinYear: round(u * MIN_YEAR, 2) };
}

// ---------- the audit ----------
const name = (idx, id) => idx.SITE[id]?.name ?? id;

/**
 * One circuit's shared-route audit: both paths (the protection completed on the network where the record stops short
 * of an end), every shared element with its severity, the badges, the score (criticality × combined severity × monthly
 * value in QAR thousands) and the expected availability. Null for a circuit whose path is not on the network.
 */
export function auditCircuit(c, idx = networkIndex(), model = failureModel()) {
  const prim = chainOf(c.path, idx);
  if (!prim?.ok) return null;
  const [A, B] = prim.ends;
  const primary = { segments: [...c.path], sites: prim.sites, km: round(sum(c.path, (id) => idx.SEGMENT[id].lengthKm), 1), points: pathPoints(c.path, A, idx) };
  let protection = null;
  let gap = null;
  if (c.protection?.length) {
    let segs = [...c.protection];
    let ch = chainOf(segs, idx);
    if (ch?.ok && !(ch.ends.includes(A) && ch.ends.includes(B))) {
      const missing = [A, B].filter((x) => !ch.ends.includes(x));
      const loose = ch.ends.filter((x) => x !== A && x !== B);
      const link = missing.length === 1 && loose.length === 1 ? routeOn(idx, loose[0], missing[0], new Set(c.path)) : null;
      if (link?.segments.length) {
        gap = { from: loose[0], to: missing[0], added: link.segments, detail: `The protection path on record stops at ${name(idx, loose[0])}, ${round(link.km, 1)} km short of ${name(idx, missing[0])}: ${link.segments.join(", ")} must carry it. Correct the route record in the GIS.` };
        segs = ch.ends[1] === loose[0] ? [...segs, ...link.segments] : [...[...link.segments].reverse(), ...segs];
        ch = chainOf(segs, idx);
      } else {
        gap = { from: loose[0] ?? null, to: missing[0] ?? null, added: [], detail: "The protection path on record does not reach both ends of the circuit and cannot be completed on the network." };
        ch = null;
      }
    } else if (!ch?.ok) {
      gap = { from: null, to: null, added: [], detail: "The protection path on record does not join up: its cables are not continuous." };
      ch = null;
    }
    if (ch?.ok) {
      if (ch.sites[0] !== A) segs = [...segs].reverse();
      const sites = walkFrom(segs, A, idx) ?? (ch.sites[0] === A ? ch.sites : [...ch.sites].reverse());
      protection = { segments: segs, sites, km: round(sum(segs, (id) => idx.SEGMENT[id].lengthKm), 1), points: pathPoints(segs, A, idx), completed: Boolean(gap?.added?.length) };
    }
  }
  const shared = protection ? sharedRisks(primary, protection, idx) : { cables: [], sites: [], landing: [], ducts: [] };
  const risks = protection ? riskItems(shared, idx) : [{ kind: "unprotected", id: "unprotected", label: "No protection", detail: `A single path over ${plural(primary.segments.length, "cable")} (${primary.km} km): any cut on it takes the circuit down.`, severity: 1, segments: primary.segments, km: primary.km, points: primary.points }];
  if (gap) risks.push({ kind: "record", id: "record", label: "Protection record incomplete", detail: gap.detail, severity: 0, segments: gap.added, points: gap.added.flatMap((id) => idx.SEGMENT[id]?.points ?? []) });
  const severity = combined(risks);
  const notes = [];
  if (!protection && primary.sites.some((s) => idx.SITE[s]?.kind === "landing")) notes.push("Lands at QNBN's only cable landing station in Doha: subsea diversity (GBI's east and west segments) is GBI's to provide.");
  return {
    id: c.id,
    client: c.client,
    contact: c.contact ?? null,
    type: c.type,
    bandwidth: c.bandwidth,
    criticality: c.criticality,
    monthlyQar: c.monthlyQar,
    ends: [A, B],
    endNames: [name(idx, A), name(idx, B)],
    primary,
    protection,
    gap,
    shared,
    risks,
    badges: uniq(risks.map((r) => BADGE[r.kind])),
    severity,
    score: Math.round((WEIGHT[c.criticality] ?? 1) * severity * (c.monthlyQar / 1000)),
    availability: availabilityOf({ primary, protection, shared }, idx, model),
    notes,
  };
}

/** Whether a circuit's paths are up with these cables down (the twin's own rule: the protection carries it while none of its cables is down). */
export function statusUnder(row, down) {
  if (!row.primary.segments.some((id) => down.has(id))) return "up";
  return row.protection && !row.protection.segments.some((id) => down.has(id)) ? "rerouted" : "down";
}

/** The audit of every circuit, ranked: score first, then criticality and value. Totals for the page and the AI. */
export function auditAll({ idx = networkIndex(), model = failureModel(), down = [] } = {}) {
  const now = new Set(down);
  const rows = (idx.net.circuits ?? [])
    .map((c) => auditCircuit(c, idx, model))
    .filter(Boolean)
    .map((r) => ({ ...r, live: statusUnder(r, now) }))
    .sort((a, b) => b.score - a.score || (WEIGHT[b.criticality] ?? 0) - (WEIGHT[a.criticality] ?? 0) || b.monthlyQar - a.monthlyQar);
  let rank = 0;
  for (const r of rows) r.rank = r.severity > 0 ? ++rank : null;
  const has = (kind) => rows.filter((r) => r.risks.some((x) => x.kind === kind));
  const atRisk = rows.filter((r) => r.severity > 0);
  const sharedRows = rows.filter((r) => r.protection && r.risks.some((x) => ["cable", "duct", "site", "landing"].includes(x.kind)));
  return {
    rows,
    model,
    totals: {
      circuits: rows.length,
      protected: rows.filter((r) => r.protection).length,
      withSharedRisk: sharedRows.length,
      sameCable: has("cable").length,
      sameDuct: has("duct").length,
      sameSite: has("site").length,
      sameLanding: has("landing").length,
      unprotected: has("unprotected").length,
      criticalUnprotected: rows.filter((r) => r.criticality === "critical" && !r.protection).length,
      recordGaps: has("record").length,
      clean: rows.filter((r) => r.severity === 0).length,
      exposureMonthlyQar: sum(atRisk, (r) => r.monthlyQar),
      criticalExposureMonthlyQar: sum(atRisk.filter((r) => r.criticality === "critical"), (r) => r.monthlyQar),
      outageMinYear: round(sum(rows, (r) => r.availability.outageMinYear), 1),
    },
  };
}

// ---------- what if the shared element is cut ----------
const PROFILE = { critical: "Critical", high: "Enhanced", standard: "Standard" };
/** Service credits on circuits restored `hours` after the fault (each circuit's own repair time by its SLA profile). */
export const creditsAt = (circuits, hours) => sum(circuits, (c) => serviceCredit(c.monthlyQar, hours - (SLA_PROFILES[PROFILE[c.criticality]]?.frtHours ?? 24)).amount);

/** The cables an element takes down: itself, both cables in a shared duct, every cable at a lost building, or the most exposed cable of an unprotected path. */
export function cablesDownFor(risk, idx, model = failureModel()) {
  if (!risk) return [];
  if (risk.kind === "cable") return [risk.id];
  if (risk.kind === "duct") return risk.segments.filter((id) => idx.SEGMENT[id]);
  if (risk.kind === "site" || risk.kind === "landing") return idx.bySite.get(risk.id) ?? [];
  if (risk.kind === "unprotected") return [...risk.segments].sort((a, b) => cableOutage(idx.SEGMENT[b].lengthKm, idx.SEGMENT[b].tier, model) - cableOutage(idx.SEGMENT[a].lengthKm, idx.SEGMENT[a].tier, model)).slice(0, 1);
  return [];
}

/**
 * What a cut of one of a circuit's shared elements would take down: every circuit on the network model whose main path is
 * hit (down, or on its protection when none of its protection is hit), the clients, the service credits at 4, 8, 12
 * and 24 hours, and, from QNBN's records (`impactOf`), every fibre service, 5G site and home behind them. Pure: the live
 * twin is never touched. `element`: a risk id (a cable, "A+B" for a duct, a site); default the most severe.
 */
export function whatIf(circuitId, element = null, { idx = networkIndex(), model = failureModel(), rows = null, impactOf = null } = {}) {
  const all = rows ?? auditAll({ idx, model }).rows;
  const row = all.find((r) => r.id === circuitId);
  if (!row) return null;
  const candidates = row.risks.filter((r) => r.kind !== "record");
  let risk = element ? candidates.find((r) => r.id === element) : [...candidates].sort((a, b) => b.severity - a.severity)[0];
  if (!risk && element && idx.SEGMENT[element]) risk = { kind: "cable", id: element, label: `${element} cut`, detail: idx.SEGMENT[element].name, severity: 0, segments: [element] };
  if (!risk && element && idx.SITE[element]) risk = { kind: "site", id: element, label: `${idx.SITE[element].name} lost`, detail: idx.SITE[element].detail, severity: 0, site: element };
  if (!risk) return { circuit: row.id, element: null, down: [], circuits: { down: [], rerouted: [] }, clients: [], creditsQar: { "4h": 0, "8h": 0, "12h": 0, "24h": 0 }, records: null, untouched: true, headline: `${row.id} shares nothing with its protection: no single cut takes it down.` };
  const down = cablesDownFor(risk, idx, model);
  const set = new Set(down);
  const hit = all.filter((r) => statusUnder(r, set) !== "up").map((r) => ({ id: r.id, client: r.client, criticality: r.criticality, monthlyQar: r.monthlyQar, type: r.type, status: statusUnder(r, set) }));
  const dn = hit.filter((r) => r.status === "down");
  const clients = uniq(hit.map((r) => r.client))
    .map((client) => {
      const mine = hit.filter((r) => r.client === client);
      const off = mine.filter((r) => r.status === "down");
      return { client, down: off.length, rerouted: mine.length - off.length, critical: off.filter((r) => r.criticality === "critical").length, monthlyQar: sum(off, (r) => r.monthlyQar) };
    })
    .sort((a, b) => b.critical - a.critical || b.down - a.down || b.monthlyQar - a.monthlyQar);
  const records = impactOf ? impactOf(down) : null;
  const what = risk.kind === "site" || risk.kind === "landing" ? `${idx.SITE[risk.id]?.name ?? risk.id} is lost` : risk.kind === "duct" ? `the shared duct of ${risk.segments.join(" and ")} is dug through` : `${down.join(", ")} is cut`;
  return {
    circuit: row.id,
    element: { kind: risk.kind, id: risk.id, label: risk.label, detail: risk.detail },
    down,
    downNames: down.map((id) => idx.SEGMENT[id]?.name ?? id),
    circuits: { down: dn, rerouted: hit.filter((r) => r.status === "rerouted") },
    self: hit.find((r) => r.id === row.id)?.status ?? "up",
    clients,
    monthlyQarDown: sum(dn, (r) => r.monthlyQar),
    creditsQar: { "4h": creditsAt(dn, 4), "8h": creditsAt(dn, 8), "12h": creditsAt(dn, 12), "24h": creditsAt(dn, 24) },
    records: records ? { servicesDown: records.services.down, servicesRerouted: records.services.rerouted, criticalServices: records.services.critical, clients: records.clients.length, topClients: records.clients.slice(0, 8), mrcAffectedQar: records.mrcAffectedQar, creditsQar: records.creditsIfRestoredIn, cellSites: records.cellSites, homes: records.homes } : null,
    untouched: true,
    headline: `If ${what}: ${plural(dn.length, "circuit")} down${hit.length > dn.length ? `, ${hit.length - dn.length} on their protection` : ""}, ${plural(clients.filter((x) => x.down).length, "client")} without service${dn.length ? `, ${qar(creditsAt(dn, 8))} in credits if it takes 8 hours` : ""}.`,
  };
}

// ---------- the fix: a diverse route ----------
const LEAD_WEEKS = { urban: [26, 34], suburban: [20, 26], rural: [14, 20] };
const LEAD_FIBRES = { venue: 96, pop: 144, co: 144, dc: 288, landing: 288 };
const kmBetween = (a, b) => {
  const p = toKm([a.lat, a.lon]);
  const q = toKm([b.lat, b.lon]);
  return Math.hypot(p[0] - q[0], p[1] - q[1]);
};
/**
 * A new lead-in between two sites, drawn as a road would run it: along a street then a crossing one (either way round),
 * or on a parallel street 400 m to either side; the shortest that stays on land and keeps out of the main path's ducts
 * (no 300 m within 100 m of any of its cables). Null when none does.
 */
export function leadIn(a, b, avoid, idx) {
  const A = [a.lat, a.lon];
  const B = [b.lat, b.lon];
  const pa = toKm(A);
  const pb = toKm(B);
  const len = Math.hypot(pb[0] - pa[0], pb[1] - pa[1]) || 1;
  const nx = -(pb[1] - pa[1]) / len;
  const ny = (pb[0] - pa[0]) / len;
  const shift = (p, d) => toLatLonKm([p[0] + nx * d, p[1] + ny * d]);
  const variants = [
    [A, [a.lat, b.lon], B],
    [A, [b.lat, a.lon], B],
    [A, shift(pa, 0.4), shift(pb, 0.4), B],
    [A, shift(pa, -0.4), shift(pb, -0.4), B],
  ];
  const scored = variants
    .map((points) => {
      const seg = { id: `NEW-${a.id}-${b.id}`, from: a.id, to: b.id, points };
      const worst = Math.max(0, ...avoid.filter((id) => idx.SEGMENT[id]).map((id) => sharedRun(idx.SEGMENT[id], seg, idx.SITE).km));
      return { points, km: round(lengthOf(points), 2), worst, land: idx.live ? landShare(points) : 1 };
    })
    .filter((v) => v.worst < 0.3 && v.land >= 0.75);
  scored.sort((x, y) => x.km - y.km || x.worst - y.worst);
  return scored[0] ?? null;
}
/** The share of a planned route on land (sampled every 250 m; the first and last 300 m, at the sites themselves, are not counted: coastal sites sit on reclaimed land). */
function landShare(points) {
  const samples = sample(points, 0.25);
  const total = samples.at(-1)?.at ?? 0;
  const inner = samples.filter((s) => s.at > 0.3 && s.at < total - 0.3);
  if (!inner.length) return 1;
  return inner.filter((s) => onLand(...toLatLonKm(s.xy))).length / inner.length;
}
const KM_LAT = 110.574;
const KM_LON = 111.32 * Math.cos((25.3 * Math.PI) / 180);
const toLatLonKm = ([x, y]) => [round(25.3 + y / KM_LAT, 5), round(51.2 + x / KM_LON, 5)];

/** A cost line as a part of the lead-in: "Lead-in: new duct in …", acronyms (ODF, OTDR) kept as they are. */
const leadLine = (label) => `Lead-in: ${/^[A-Z][a-z]/.test(label) ? label.charAt(0).toLowerCase() + label.slice(1) : label}`;
/** The cost of an option: the new lead-in (duct by area, cable, jointing) and a fibre pair provisioned on the existing cables. */
function optionCost(lead, segments, sites, endKind, idx) {
  const lines = [];
  let weeks = null;
  if (lead) {
    const duct = ductCost(lead.points, idx.net, lead.km);
    const fibres = LEAD_FIBRES[endKind] ?? 144;
    lines.push(...duct.lines.map(({ label, qar: q }) => ({ label: leadLine(label), qar: q })), ...cableLines(lead.km, fibres, Math.max(1, Math.round(lead.km / 1.5))).map((l) => ({ ...l, label: leadLine(l.label) })));
    const main = Object.entries(duct.areas).sort((x, y) => y[1] - x[1])[0]?.[0] ?? "urban";
    weeks = LEAD_WEEKS[main];
  }
  const joints = sum(segments, (id) => (idx.net.closures ?? []).filter((c) => c.segment === id).length);
  if (segments.length) {
    lines.push({ label: `Fibre pair on ${plural(segments.length, "existing cable")} (${round(sum(segments, (id) => idx.SEGMENT[id]?.lengthKm ?? 0), 1)} km): splicing at ${plural(joints, "joint")}`, qar: joints * 2 * BUILD.splicePerFibre });
    lines.push({ label: `Set-up and patching at ${plural(sites.length, "site")}`, qar: BUILD.setupQar + sites.length * 2 * BUILD.patchQar });
  }
  lines.push({ label: "OTDR acceptance of the new path at 1310 and 1550 nm", qar: 4 * BUILD.otdrPerFibre });
  const capex = withOverheads(lines);
  return { capex, leadTime: weeks ? { weeks, label: `${weeks[0]}-${weeks[1]} weeks: survey, Ashghal road-opening permit, civil works, cable, splicing and OTDR acceptance` } : { weeks: [2, 3], label: `${SLA.supplyWorkingDays} working days: a fibre pair on existing cables, patching and the OTDR acceptance test (R5)` } };
}

const TIERS = Object.freeze({
  A: { label: "Fully diverse", detail: "shares no cable, duct or building with the main path" },
  B: { label: "Cable and duct diverse", detail: "shares no cable or duct; passes through a central office or POP the main path also uses (separate cable vaults and ODFs)" },
  C: { label: "Cable diverse", detail: "shares no cable; still runs close to the main path in places" },
});
const tierOf = (r) => (r.cables.length ? null : r.ducts.length ? "C" : r.sites.length ? "B" : "A");
/** Every subset of a short list, the largest first. */
function subsets(list) {
  const out = [];
  for (let mask = (1 << list.length) - 1; mask >= 0; mask--) out.push(list.filter((_, i) => mask & (1 << i)));
  return out.sort((x, y) => y.length - x.length);
}

/**
 * The proposed fix for a circuit: a diverse route on the network, on existing cables or with one new lead-in at either
 * end to one of the six nearest sites within 15 km (or straight to the far end), away from the main path's cables and
 * ducts and from as many of its middle sites as the network allows. Every option is verified against the main path
 * (sharedRisks), costed and given its availability. The options: the cheapest fully diverse one; when there is none, the
 * cable-and-duct-diverse one through the fewest shared buildings; a cheaper interim one when it exists; a cable-diverse
 * one only when nothing better does. The recommendation is the most diverse option, unless it costs over QAR 10 million
 * while an interim one costs under a quarter of it.
 */
export function proposeFix(row, { idx = networkIndex(), model = failureModel(), spareOf = null } = {}) {
  if (!row) return null;
  const fixable = row.risks.filter((r) => r.severity > 0 && r.fixable !== false);
  const before = row.availability;
  if (!fixable.length) {
    const landing = row.risks.find((r) => r.kind === "landing");
    return { needed: false, found: false, summary: landing ? `Nothing QNBN can build removes the shared landing station: ${landing.detail}` : row.gap ? "No build needed: the paths share nothing once the route record is corrected." : "No action needed: the two paths share no cable, duct or building.", record: row.gap?.detail ?? null, before, options: [] };
  }
  const [A, B] = row.ends;
  const main = new Set(row.primary.segments);
  const mids = row.primary.sites.slice(1, -1).slice(0, 5);
  const inDuct = corridors(idx.net)
    .filter((c) => main.has(c.a) || main.has(c.b))
    .flatMap((c) => [c.a, c.b])
    .filter((id) => !main.has(id));
  const leads = new Map();
  const leadFor = (end, cand) => {
    const key = `${end}>${cand}`;
    if (!leads.has(key)) leads.set(key, leadIn(idx.SITE[end], idx.SITE[cand], row.primary.segments, idx));
    return leads.get(key);
  };
  // Lead-ins go to QNBN's own central offices and POPs (a customer's campus is never a transit site), or straight to the far end.
  const near = (end, other, avoidSites) =>
    Object.values(idx.SITE)
      .filter((s) => (["co", "pop"].includes(s.kind) || s.id === other) && s.id !== end && !avoidSites.has(s.id))
      .map((s) => ({ s, d: kmBetween(idx.SITE[end], s) }))
      .filter((x) => x.d <= 15)
      .sort((x, y) => x.d - y.d)
      .slice(0, 6)
      .map((x) => x.s.id);
  const seen = new Set();
  const found = [];
  const consider = (lead, end, cand, rest) => {
    let segments;
    let sites;
    let points;
    if (!lead) {
      segments = rest.segments;
      sites = walkFrom(segments, A, idx);
      points = rest.points;
    } else if (end === A) {
      segments = rest.segments;
      const tail = cand === B ? [B] : walkFrom(segments, cand, idx);
      sites = tail ? (cand === B ? [A, B] : [A, ...tail]) : null;
      points = [...lead.points, ...(rest.points ?? []).slice(1)];
    } else {
      segments = [...rest.segments].reverse();
      const head = cand === A ? [A] : walkFrom(segments, A, idx);
      sites = head ? (cand === A ? [A, B] : [...head, B]) : null;
      points = [...(cand === A ? [[idx.SITE[A].lat, idx.SITE[A].lon]] : pathPoints(segments, A, idx)), ...[...lead.points].reverse().slice(1)];
    }
    if (!sites) return;
    const key = `${segments.join(",")}|${lead ? `${end}>${cand}` : ""}`;
    if (seen.has(key)) return;
    seen.add(key);
    const extra = lead ? [{ id: `NEW-${end}-${cand}`, from: end, to: cand, points: lead.points }] : [];
    const residual = sharedRisks(row.primary, { segments, sites }, idx, { extra });
    const tier = tierOf(residual);
    if (!tier) return;
    const endKind = lead ? idx.SITE[end].kind : null;
    const { capex, leadTime } = optionCost(lead, segments, sites, endKind, idx);
    const newBuild = lead ? [{ id: extra[0].id, from: end, to: cand, fromName: name(idx, end), toName: name(idx, cand), km: lead.km, points: lead.points, fibres: LEAD_FIBRES[endKind] ?? 144, kind: "lead-in" }] : [];
    const after = availabilityOf({ primary: row.primary, protection: { segments, sites, extraKm: lead?.km ?? 0 }, shared: residual }, idx, model);
    found.push({ tier, label: TIERS[tier].label, tierDetail: TIERS[tier].detail, segments, names: segments.map((id) => idx.SEGMENT[id]?.name ?? id), sites, siteNames: sites.map((s) => name(idx, s)), km: round(sum(segments, (id) => idx.SEGMENT[id]?.lengthKm ?? 0) + (lead?.km ?? 0), 1), points, newBuild, capex, leadTime, residual: riskItems(residual, idx).map(({ kind, id, label }) => ({ kind, id, label })), sharedSites: residual.sites.length, after, gainMinYear: round(before.outageMinYear - after.outageMinYear, 2) });
  };
  const search = (avoid, avoidSites) => {
    const direct = routeOn(idx, A, B, avoid, avoidSites);
    if (direct) consider(null, null, null, direct);
    for (const [end, other] of [
      [A, B],
      [B, A],
    ]) {
      for (const cand of near(end, other, avoidSites)) {
        const lead = leadFor(end, cand);
        if (!lead) continue;
        const rest = cand === other ? { segments: [], km: 0, points: [[idx.SITE[other].lat, idx.SITE[other].lon]] } : routeOn(idx, cand, other, avoid, new Set([...avoidSites, end]));
        if (rest) consider(lead, end, cand, rest);
      }
    }
  };
  // Away from the main path's cables and ducts, and from all its middle sites, then from fewer of them.
  const avoid = new Set([...main, ...inDuct]);
  for (const list of subsets(mids)) search(avoid, new Set(list));
  if (!found.some((o) => o.tier !== "C")) search(new Set(main), new Set());
  const byCost = (x, y) => x.capex.totalQar - y.capex.totalQar || x.km - y.km;
  const full = found.filter((o) => o.tier === "A").sort(byCost)[0] ?? null;
  const bs = found.filter((o) => o.tier === "B");
  const cheapB = [...bs].sort(byCost)[0] ?? null;
  const safeB = [...bs].sort((x, y) => x.sharedSites - y.sharedSites || byCost(x, y))[0] ?? null;
  const cable = !full && !bs.length ? (found.filter((o) => o.tier === "C").sort(byCost)[0] ?? null) : null;
  // Full diversity is the standard; over QAR 10 million, an option under a quarter of its cost (the fewest shared buildings first) is recommended instead.
  const affordable = full && full.capex.totalQar > 10_000_000 ? [safeB, cheapB].find((o) => o && o.capex.totalQar < full.capex.totalQar * 0.25) : null;
  const pick = affordable ?? full ?? safeB ?? cable;
  const options = uniq([pick, full, safeB, cheapB && cheapB.capex.totalQar < pick?.capex.totalQar ? cheapB : null, cable].filter(Boolean));
  if (!options.length) return { needed: true, found: false, summary: "No diverse route within reach of the network: a new route of more than 15 km is a project for the network design team.", before, options: [] };
  for (const o of options) {
    o.recommended = o === pick;
    o.role = o === pick ? "recommended" : o === full ? "full" : "interim";
  }
  const tight = spareOf ? pick.segments.map((id) => ({ id, spare: spareOf(id) })).filter((x) => x.spare !== null && x.spare < 2) : [];
  const build = pick.newBuild[0];
  const via = pick.segments.join(", ");
  return {
    needed: true,
    found: true,
    recommended: pick,
    options,
    before,
    after: pick.after,
    gainMinYear: pick.gainMinYear,
    sharesNothing: !pick.residual.length,
    capacity: tight.map((x) => ({ ...x, note: `${x.id} has ${x.spare} spare fibres: relieve it first (Capacity)` })),
    summary: `${pick.label}: ${build ? `a new ${build.km} km lead-in from ${build.fromName} to ${build.toName}${via ? `, then ${via}` : ""}` : `on existing cables ${via}`}. ${qar(pick.capex.totalQar)}, ${pick.leadTime.label.split(":")[0]}; expected outage from ${outageText(before.outageMinYear)} to ${outageText(pick.after.outageMinYear)} a year.`,
  };
}

// ---------- the live audit (the network twin's model and QNBN's records; nothing is written) ----------
let cache = null;
const fixCache = { key: null, at: 0, map: new Map() };
// The failure rates, the build costs and the R5 lead time are Admin › Processes': a change reworks the audit and the fixes.
settings.on("change", ({ id }) => {
  if (!["process.resilience", "process.planning.costs", "process.sla"].includes(id)) return;
  cache = null;
  fixCache.key = null;
});
/** The audit on the live network: failure rates from QNBN's incidents, live status from the cables down now (cached 30 s). */
export function liveAudit() {
  const now = Date.now();
  const down = networkTwin.downSegments?.() ?? [];
  const key = down.join(",");
  if (cache && cache.key === key && now - cache.at < 30_000) return cache.audit;
  const model = failureModel({ incidents: qnbn.incidents(), now });
  const audit = auditAll({ model, down });
  cache = { key, at: now, audit };
  return audit;
}
function spareLookup() {
  try {
    const spare = new Map(liveCapacity().cables.map((c) => [c.id, c.fibres.spare]));
    return (id) => spare.get(id) ?? null;
  } catch {
    return null;
  }
}
/** The proposed fix on the live network (the routes do not move: kept for ten minutes, or until the failure rates change). */
export function liveFix(row) {
  const audit = liveAudit();
  const key = `${audit.model.cutsPer100KmYear}|${audit.model.mttrHours}`;
  if (fixCache.key !== key || Date.now() - fixCache.at > 600_000) Object.assign(fixCache, { key, at: Date.now(), map: new Map() });
  if (!fixCache.map.has(row.id)) fixCache.map.set(row.id, proposeFix(row, { model: audit.model, spareOf: spareLookup() }));
  return fixCache.map.get(row.id);
}
const recordsImpact = (down) => qnbn.impactOf(down);

const fixSummary = (fix) =>
  fix?.found && fix.recommended
    ? { tier: fix.recommended.tier, label: fix.recommended.label, capexQar: fix.recommended.capex.totalQar, newBuildKm: round(sum(fix.recommended.newBuild, (b) => b.km), 2), builds: fix.recommended.newBuild.map((b) => b.id), leadTime: fix.recommended.leadTime.label, gainMinYear: fix.gainMinYear, afterPct: fix.after.availabilityPct, sharesNothing: fix.sharesNothing, summary: fix.summary }
    : fix
      ? { tier: null, label: fix.needed ? "No route within reach" : "No build needed", capexQar: 0, summary: fix.summary }
      : null;
const modelSummary = (m) => ({ cutsPer100KmYear: m.cutsPer100KmYear, mttrHours: m.mttrHours, incidents: m.incidents, source: m.source });
/** A circuit as the ranked list shows it. */
export const rowSummary = (r, fix = null) => ({ id: r.id, client: r.client, type: r.type, bandwidth: r.bandwidth, criticality: r.criticality, monthlyQar: r.monthlyQar, ends: r.ends, endNames: r.endNames, badges: r.badges, risks: r.risks.map(({ kind, id, label, severity }) => ({ kind, id, label, severity })), severity: r.severity, score: r.score, rank: r.rank, live: r.live, protected: Boolean(r.protection), availability: r.availability, fix: fixSummary(fix) });

/** The resilience page: totals and every circuit ranked, each with its recommended fix. */
export function resilienceOverview() {
  const a = liveAudit();
  const rows = a.rows.map((r) => rowSummary(r, r.severity > 0 ? liveFix(r) : null));
  const fixes = rows.filter((r) => r.fix?.capexQar);
  // Circuits whose fixes need the same new lead-in share it: it is built (and counted) once.
  const builds = new Map();
  for (const r of fixes) {
    const key = r.fix.builds?.length ? r.fix.builds.join("+") : `circuit:${r.id}`;
    builds.set(key, Math.max(builds.get(key) ?? 0, r.fix.capexQar));
  }
  return {
    at: new Date().toISOString(),
    model: modelSummary(a.model),
    totals: { ...a.totals, fixCapexQar: sum([...builds.values()]), fixBuilds: builds.size, fixGainMinYear: round(sum(fixes, (r) => r.fix.gainMinYear ?? 0), 1) },
    circuits: rows,
    badges: BADGE_LABEL,
  };
}

// The map of one circuit: both paths, what they share, the proposed route and its new build.
const SITE_POINT = (idx, id, extra = {}) => (idx.SITE[id] ? { id, lat: idx.SITE[id].lat, lon: idx.SITE[id].lon, kind: "site", tone: "info", label: idx.SITE[id].name, ...extra } : null);
export function circuitMap(row, fix, idx = networkIndex()) {
  const lines = [{ id: "main", points: row.primary.points, tone: "focus", label: `Main path · ${row.primary.km} km` }];
  if (row.protection) lines.push({ id: "protection", points: row.protection.points, tone: "ai", label: `Protection · ${row.protection.km} km`, dashed: true });
  for (const r of row.risks.filter((x) => x.kind === "cable" || x.kind === "duct")) lines.push({ id: r.id, points: r.points, tone: "cut", label: r.kind === "cable" ? `Shared: ${r.id}` : `Same duct · ${Math.round(r.km * 1000)} m` });
  const pick = fix?.recommended;
  if (pick) {
    lines.push({ id: "fix", points: pick.points, tone: "reroute", label: `Proposed · ${pick.label.toLowerCase()}` });
    for (const b of pick.newBuild) lines.push({ id: b.id, points: b.points, tone: "warn", label: `New lead-in · ${b.km} km`, dashed: true });
  }
  const points = [
    ...row.ends.map((id) => SITE_POINT(idx, id, { tone: "info" })),
    ...row.risks.filter((x) => x.kind === "site" || x.kind === "landing").map((x) => SITE_POINT(idx, x.id, { kind: "fault", tone: "bad", label: `Shared: ${idx.SITE[x.id]?.name}` })),
    ...(pick?.newBuild ?? []).map((b) => SITE_POINT(idx, b.to, { tone: "ok" })),
  ].filter(Boolean);
  const coords = [...lines.flatMap((l) => l.points), ...points.map((p) => [p.lat, p.lon])];
  return mapOf(`${row.id} · ${row.client}`, {
    bbox: frame(coords, { minKm: 4, pad: 0.25 }),
    lines,
    points,
    legend: [{ tone: "focus", label: "Main path" }, { tone: "ai", label: "Protection" }, { tone: "cut", label: "Shared" }, ...(pick ? [{ tone: "reroute", label: "Proposed route" }, ...(pick.newBuild.length ? [{ tone: "warn", label: "New build" }] : [])] : [])],
    open: `circuit:${row.id}`,
    caption: pick ? fix.summary : row.risks[0]?.detail,
  });
}

/** One circuit, everything: both paths, the shared elements, the what-if for the most severe one, the proposed fix and the map. */
export function circuitDetail(id) {
  const a = liveAudit();
  const key = String(id ?? "").trim().toUpperCase();
  const row = a.rows.find((r) => r.id === key);
  if (!row) return null;
  const fix = row.severity > 0 ? liveFix(row) : proposeFix(row, { model: a.model });
  return { ...row, fix, whatIf: row.severity > 0 ? whatIf(row.id, null, { model: a.model, rows: a.rows, impactOf: recordsImpact }) : null, model: modelSummary(a.model), map: circuitMap(row, fix) };
}

/** POST what-if on the live records: the element cut (default the most severe), its impact and the cables down for the map. */
export function liveWhatIf(id, element = null) {
  const a = liveAudit();
  const key = String(id ?? "").trim().toUpperCase();
  if (!a.rows.some((r) => r.id === key)) throw fail(404, `No circuit ${clip(id, 30)} on the network`);
  const out = whatIf(key, element ? String(element).trim() : null, { model: a.model, rows: a.rows, impactOf: recordsImpact });
  const idx = networkIndex();
  return { ...out, downLines: out.down.map((s) => ({ id: s, points: idx.SEGMENT[s]?.points ?? [] })) };
}

// ---------- the design note for a fix (AI when the model is configured, rules otherwise; the same shape) ----------
const andList = (list) => (list.length > 1 ? `${list.slice(0, -1).join(", ")} and ${list.at(-1)}` : (list[0] ?? ""));
/** What a circuit's two paths share, in words, with the IDs and names as they are written ("cable MS-HMC-01 and Msheireb CO"). */
function sharedWords(row) {
  const what = (r) => r.label.replace(/^[^:]+:\s*/, "");
  return row.risks
    .filter((r) => r.severity > 0 && r.kind !== "unprotected")
    .map((r) => (r.kind === "cable" ? `cable ${what(r)}` : r.kind === "duct" ? `a duct (${what(r)}, ${Math.round(r.km * 1000).toLocaleString("en-US")} m)` : r.kind === "landing" ? `the landing station (${what(r)})` : what(r)));
}
function rulesNote(row, fix) {
  const pick = fix?.recommended;
  const shared = sharedWords(row);
  if (!pick) return { headline: fix?.needed ? `${row.id}: no diverse route within reach` : `${row.id}: no build needed`, summary: fix?.summary ?? "", steps: row.gap ? [{ who: "Network records", what: row.gap.detail }] : [], risks: [] };
  const build = pick.newBuild[0];
  const steps = [];
  if (build) {
    steps.push({ who: "Network design", what: `Survey the ${build.km} km lead-in from ${build.fromName} to ${build.toName} and confirm a building entry separate from the existing one` });
    steps.push({ who: "Basel · permits and wayleaves", what: `Apply to Ashghal for the road-opening permit and the wayleaves along the lead-in` });
    steps.push({ who: "Ziad · partners (Gulf FiberWorks)", what: `Civil works: 2 × 110 mm duct and a ${build.fibres}-fibre cable, chambers every 250 m` });
  }
  steps.push({ who: "Karim · field dispatch", what: "Splice the fibre pair along the new path and run the acceptance test: bidirectional OTDR at 1310 and 1550 nm, under 0.3 dB per connector plus 0.7 dB/km" });
  steps.push({ who: "Reem · service delivery", what: `Move ${row.id}'s protection to the new path in the 00:00-05:00 maintenance window, with 10 working days' notice to ${row.client}` });
  steps.push({ who: "Rania · client communications", what: `Confirm the new diverse route and the date to ${row.client}` });
  if (row.gap) steps.push({ who: "Network records", what: row.gap.detail });
  return {
    headline: `${row.id}: ${pick.label.toLowerCase()} route for ${qar(pick.capex.totalQar)}`,
    summary: `${row.client}'s ${row.type} (${row.criticality}, ${qar(row.monthlyQar)} a month) ${row.protection ? (shared.length ? `shares ${andList(shared)} between its main and protection paths` : "has diverse paths") : `has no protection: one cut on its ${plural(row.primary.segments.length, "cable")} (${row.primary.km} km) takes it down`}. ${fix.summary}`,
    steps,
    risks: [...pick.residual.map((r) => `Still shared: ${r.label}`), ...(fix.capacity ?? []).map((c) => c.note)],
  };
}
/** The fix with its design note: what to build, in what order, by whom, and what risk remains. */
export async function fixWithNote(id) {
  const detail = circuitDetail(id);
  if (!detail) throw fail(404, `No circuit ${clip(id, 30)} on the network`);
  const fallback = rulesNote(detail, detail.fix);
  const base = { circuit: detail.id, fix: detail.fix, before: detail.availability, map: detail.map };
  if (!config.chat?.endpoint || !config.chat?.deployment || !detail.fix?.recommended) return { ...base, note: { ...fallback, source: "rules" } };
  try {
    const facts = { circuit: rowSummary(detail), risks: detail.risks.map(({ kind, label, detail: d }) => ({ kind, label, detail: d })), fix: { ...detail.fix.recommended, points: undefined, newBuild: detail.fix.recommended.newBuild.map(({ points, ...b }) => b) }, before: detail.availability, after: detail.fix.after, capacity: detail.fix.capacity };
    const r = await chatJson(
      [
        { role: "system", content: "You are Aya, the network twin and AIOps agent of Qatar National Broadband Network (QNBN), writing a short design note for the network planning manager about ONE circuit whose main and protection paths share risk. Use ONLY the JSON facts. QNBN's standard: a diverse route shares no duct or chamber with the main path. Return JSON only: {\"headline\": \"max 14 words\", \"summary\": \"2-3 sentences with the figures\", \"steps\": [{\"who\": \"a team or agent (Network design, Basel permits, Ziad partners, Karim field dispatch, Reem service delivery, Rania client communications)\", \"what\": \"one concrete action\"}] (3-6), \"risks\": [\"what remains shared or could delay it\"] (0-3)}. Never invent cables, sites, costs or dates." },
        { role: "user", content: JSON.stringify(facts).slice(0, 12_000) },
      ],
      { maxTokens: 900, timeoutMs: 25_000 },
    );
    const steps = (Array.isArray(r.steps) ? r.steps : []).slice(0, 6).map((s) => ({ who: clip(s?.who, 60), what: clip(s?.what, 220) })).filter((s) => s.what);
    return { ...base, note: { headline: clip(r.headline, 140) || fallback.headline, summary: clip(r.summary, 700) || fallback.summary, steps: steps.length ? steps : fallback.steps, risks: (Array.isArray(r.risks) ? r.risks : []).slice(0, 3).map((x) => clip(x, 200)).filter(Boolean), source: "ai", model: config.chat.deployment } };
  } catch (error) {
    console.warn("[noc] resilience design note fell back to rules:", error.message);
    return { ...base, note: { ...fallback, source: "rules" } };
  }
}
