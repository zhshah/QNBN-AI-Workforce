// Programmes (Network planning → Programmes): batch builds followed site by site. Real batch orders in QNBN's records
// (Vodafone's 5G backhaul batch, the Ministry of Interior's national security sub-ring, Ashghal's radar cameras on the
// Al Shamal Road) and the operators' single-site orders grouped by client, each site with its stage, ETA and blockers
// from the order journey; and, where no batch order exists yet, the programme the designed process "Ooredoo: batch order
// for 12 new 5G tower links" runs: 12 of Ooredoo's real 5G sites in Lusail and Al Daayen, chosen from the network twin (9
// on-net, 3 near-net with about 1.8 km of new duct), scheduled from a kick-off seven working days ago so it is always in
// flight. Programme KPIs: sites ready for service, on track, at risk, late, and R5 on the on-net sites.
// Deterministic: the same day and records give the same programmes.
import { NETWORK, networkAlong } from "../network-twin.js";
import { inland } from "../network-geo.js";
import { qnbn } from "../qnbn.js";
import { addWorkingDays, addWorkingHours, CLIENTS, DAY, dohaDay, dohaMidnight, H, hash, isWorkingDay, km as haversine, round, seeded, SLA } from "../qnbn-data.js";
import { frame } from "../visuals-network.js";
import { accessPointsFor, ON_NET_LEAD_KM, twinSnapshot } from "./connection.js";
import { journeyOf } from "./order-journey.js";

const fail = (status, message) => Object.assign(new Error(message), { status });
const table = (entries) => Object.assign(Object.create(null), Object.fromEntries(entries));
const SITE = table(NETWORK.sites.map((s) => [s.id, s]));
const SEGMENT = table(NETWORK.segments.map((s) => [s.id, s]));
const CLIENT = table(CLIENTS.map((c) => [c.id, c]));
const isoOf = (t) => (Number.isFinite(t) ? new Date(t).toISOString() : null);
const ms = (iso) => (typeof iso === "number" ? iso : iso ? Date.parse(iso) : null);
const dayText = (t) => (Number.isFinite(t) ? new Date(t).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "Asia/Qatar" }) : "–");
const LUSAIL_BOULEVARD = [25.4005, 51.512];
const AREA = ["Lusail City", "Lusail Stadium", "Umm Salal Ali & Al Kheesa", "Simaisma", "Lusail → Al Khor (Al Shamal Road) (highway)"];
const OPERATOR_CORE = { "ACC-OOREDOO": "CO-WB", "ACC-VODAFONE": "CO-MS" };
const STATUS_TONE = { ready: "ok", on_track: "info", at_risk: "warn", late: "bad" };
export const DENSIFICATION_PROCESS = "Ooredoo: batch order for 12 new 5G tower links";

function workingDaysBefore(t, n) {
  let at = t;
  for (let k = 0, guard = 0; k < n && guard < 400; guard++) {
    at -= DAY;
    if (isWorkingDay(at)) k++;
  }
  return at;
}
const kickoffOf = (now) => workingDaysBefore(dohaMidnight(dohaDay(now)) + 8 * H, 7);

// ---------- the Ooredoo densification programme: 12 real 5G sites, chosen on the network ----------
/** Each candidate tower's way onto QNBN's network: the nearest access point with spare fibres and the lead-in it needs. */
function towerAccess(cell, state) {
  const ap = accessPointsFor({ type: "point", lat: cell.lat, lon: cell.lon }, state, 2, { limit: 1 })[0] ?? null;
  return ap ? { ap, leadKm: ap.leadKm, onNet: ap.leadKm <= ON_NET_LEAD_KM } : null;
}

/**
 * The 12 sites: the 4 on-net towers nearest Lusail Boulevard first (the priority sites), 5 more on-net towers, and the
 * 3 near-net towers whose new duct comes closest to 1.8 km in all. Deterministic for a given network state.
 */
export function densificationSites(state = twinSnapshot(), cells = NETWORK.cells) {
  const candidates = cells
    .filter((c) => AREA.includes(c.cluster) && /Ooredoo/.test(c.operator))
    .map((c) => ({ cell: c, access: towerAccess(c, state) }))
    .filter((x) => x.access)
    .sort((x, y) => hash(`dens:${x.cell.id}`) - hash(`dens:${y.cell.id}`));
  const onNet = candidates.filter((x) => x.access.onNet);
  const priority = [...onNet].sort((x, y) => haversine(LUSAIL_BOULEVARD, [x.cell.lat, x.cell.lon]) - haversine(LUSAIL_BOULEVARD, [y.cell.lat, y.cell.lon]) || x.cell.id.localeCompare(y.cell.id)).slice(0, 4);
  const others = onNet.filter((x) => !priority.includes(x)).slice(0, 5);
  const near = candidates.filter((x) => !x.access.onNet && x.access.leadKm <= 1.2).slice(0, 14);
  let triple = near.slice(0, 3);
  let best = Infinity;
  for (let i = 0; i < near.length; i++) {
    for (let j = i + 1; j < near.length; j++) {
      for (let k = j + 1; k < near.length; k++) {
        const gap = Math.abs(near[i].access.leadKm + near[j].access.leadKm + near[k].access.leadKm - 1.8);
        if (gap < best - 1e-9) [best, triple] = [gap, [near[i], near[j], near[k]]];
      }
    }
  }
  return [...priority.map((x) => ({ ...x, priority: true })), ...others.map((x) => ({ ...x, priority: false })), ...triple.map((x) => ({ ...x, priority: false }))];
}

/** A site's stages on a deterministic schedule from the day it was ordered (priority sites are expedited; the pace varies a little, site by site). */
function scheduleOf(id, orderedAt, rfs, priority = false) {
  const days = rfs ? { Received: 0.25, Feasibility: 0.5, Quoted: 0.5, Approved: 1, Survey: 1.5, Splicing: 2.5, "OTDR acceptance": 1, Handover: 0.25 } : { Received: 0.25, Feasibility: 1, Quoted: 1, Approved: 1, Survey: 2, Permits: 9, "Civil works": 7, Splicing: 2, "OTDR acceptance": 1, Handover: 0.5 };
  const r = seeded(hash(`pg-pace:${id}`))();
  const pace = priority ? 0.8 + r * 0.1 : 0.9 + r * 0.3;
  let t = orderedAt;
  const stages = [];
  for (const [stage, d] of Object.entries(days)) {
    stages.push({ stage, at: t });
    t = addWorkingHours(t, d * pace * 24);
  }
  return stages;
}

/** A site as an order of its own (the shape of QNBN's order records), where its schedule has reached by `now`. */
function siteOrder({ id, client, product, aEnd, bEnd, orderedAt, rfs, targetDays, title, mrc, now, priority = false }) {
  const all = scheduleOf(id, orderedAt, rfs, priority);
  const reached = all.filter((s) => s.at <= now);
  const last = reached.at(-1) ?? all[0];
  const completed = last.stage === "Handover";
  const committedAt = addWorkingDays(orderedAt, targetDays);
  return { id, client, product, title, aEnd, bEnd, connections: 1, distanceKm: round(haversine([SITE[aEnd].lat, SITE[aEnd].lon], [SITE[bEnd].lat, SITE[bEnd].lon]), 1), mrc, status: completed ? "completed" : "open", stage: last.stage, stages: reached.map((s) => ({ stage: s.stage, at: isoOf(s.at) })), orderedAt: isoOf(orderedAt), committedAt: isoOf(committedAt), rfsAt: completed ? isoOf(last.at) : null, rfsBuilding: rfs, targetDays, atRisk: false, onTime: !completed || last.at <= committedAt };
}

const statusOf = (j) => (j.status === "completed" ? "ready" : j.risk === "late" ? "late" : j.risk === "at_risk" ? "at_risk" : "on_track");

function siteFromJourney(j, extra) {
  const status = statusOf(j);
  return {
    ...extra,
    order: extra.order ?? null,
    stage: j.status === "completed" ? "Ready for service" : j.stage,
    gate: j.gate,
    status,
    risk: j.risk,
    eta: j.status === "completed" ? j.timeline.find((t) => t.kind === "rfs")?.at ?? j.predictedAt : j.predictedAt,
    committedAt: j.committedAt,
    lateDays: j.lateDays,
    freeDaysOwed: j.freeDaysOwed,
    blocker: j.blockers[0] ? { key: j.blockers[0].key, title: j.blockers[0].title, party: j.blockers[0].party.name, chaser: j.blockers[0].chaser.name } : null,
    owner: { kind: j.nextOwner.kind, name: j.nextOwner.name },
    rfs: j.rfsBuilding,
  };
}

function densification(now, state) {
  const kickoff = kickoffOf(now);
  const picked = densificationSites(state);
  const sites = picked.map((x, i) => {
    const c = x.cell;
    const onNet = x.access.onNet;
    const orderedAt = x.priority ? kickoff : addWorkingDays(kickoff, 2);
    const id = `PG-OOR-${String(i + 1).padStart(2, "0")}`;
    const o = siteOrder({ id, client: "ACC-OOREDOO", product: "P2P-2", aEnd: OPERATOR_CORE["ACC-OOREDOO"], bEnd: c.hub, orderedAt, rfs: onNet, targetDays: onNet ? SLA.supplyWorkingDays : 30, title: `Ooredoo 5G tower link · ${c.id} (${c.cluster})`, mrc: 8500, now, priority: x.priority });
    const j = journeyOf(o, { now });
    return siteFromJourney(j, { id, name: `${c.id} · ${c.cluster.replace(" (highway)", "")}`, cell: c.id, cluster: c.cluster, lat: c.lat, lon: c.lon, priority: x.priority, net: onNet ? "on-net" : "near-net", leadM: Math.round(x.access.leadKm * 1000), access: x.access.ap.name, accessId: x.access.ap.id, accessLat: x.access.ap.lat, accessLon: x.access.ap.lon, hub: c.hub });
  });
  const newDuct = sites.filter((s) => s.net === "near-net").reduce((sum, s) => sum + s.leadM, 0);
  return {
    id: "PG-OOR-5G-DENS",
    name: "Ooredoo 5G densification · 12 tower links in Lusail and Al Daayen",
    client: "ACC-OOREDOO",
    product: "P2P-2",
    tariff: "R-02",
    kind: "planned",
    source: `Designed process “${DENSIFICATION_PROCESS}”`,
    process: DENSIFICATION_PROCESS,
    startedAt: isoOf(kickoff),
    description: `12 E2E P2P tower links (tariff R-02) to Ooredoo's 5G sites: ${sites.filter((s) => s.net === "on-net").length} on-net, ready within ${SLA.supplyWorkingDays} working days, and ${sites.filter((s) => s.net === "near-net").length} near-net needing ${(newDuct / 1000).toFixed(1)} km of new duct in total (about 30 working days with permits). Priority: the 4 sites around Lusail Boulevard. The same offer and lead times apply to every operator (open access).`,
    area: "Lusail and Al Daayen",
    sites,
  };
}

// ---------- real batch orders and grouped site orders ----------
/** Tower sites for an operator's batch in Lusail and Al Daayen: its own and shared towers first, then towers it shares with Ooredoo. */
function towersFor(orderId, operator, count, cells = NETWORK.cells) {
  const own = (c) => (operator === "Vodafone Qatar" ? /Vodafone|Shared/.test(c.operator) : /Ooredoo|Shared/.test(c.operator));
  return cells
    .filter((c) => AREA.includes(c.cluster))
    .sort((a, b) => Number(own(b)) - Number(own(a)) || hash(`${orderId}:${a.id}`) - hash(`${orderId}:${b.id}`))
    .slice(0, count);
}

/** Points along cables out of a site, a little off the cable (street cabinets), on land and at least 120 m apart. */
function cabinetsAlong(segIds, count, seedText, { fromSite = null, maxKm = 4, gapKm = 0.12 } = {}) {
  const rand = seeded(hash(seedText));
  const legs = segIds
    .map((id) => SEGMENT[id])
    .filter(Boolean)
    .map((s) => {
      const pts = fromSite && s.to === fromSite ? [...s.points].reverse() : s.points;
      return { pts, len: Math.min(maxKm, s.lengthKm) };
    });
  const total = legs.reduce((sum, l) => sum + l.len, 0);
  const out = [];
  for (let i = 0; out.length < count && i < count * 8; i++) {
    let at = ((i % count) + 0.5 + (i >= count ? rand() - 0.5 : 0)) * (total / count);
    const leg = legs.find((l) => (at -= l.len) <= 0) ?? legs.at(-1);
    const [plat, plon] = networkAlong(leg.pts, Math.max(0, leg.len + at)).point;
    const off = 0.04 + rand() * 0.05;
    const angle = rand() * 2 * Math.PI;
    const lat = plat + (off * Math.sin(angle)) / 110.574;
    const lon = plon + (off * Math.cos(angle)) / (111.32 * Math.cos((plat * Math.PI) / 180));
    if (inland(lat, lon, 30) && !out.some((q) => haversine(q, [lat, lon]) < gapKm)) out.push([round(lat, 5), round(lon, 5)]);
  }
  return out;
}

/** Splits a batch's sites into the states its order's stage implies, deterministically (most sites ahead, a few behind). */
function batchStates(j, n, split) {
  const order = Array.from({ length: n }, (_, i) => i).sort((a, b) => hash(`${j.id}:site:${a}`) - hash(`${j.id}:site:${b}`));
  const state = new Array(n);
  let at = 0;
  for (const [name, share] of split) {
    const count = name === split.at(-1)[0] ? n - at : Math.round(n * share);
    for (const i of order.slice(at, at + count)) state[i] = name;
    at += count;
  }
  return state;
}

function batchProgramme(j) {
  if (j.product === "MBH") {
    const operator = j.client === "ACC-VODAFONE" ? "Vodafone Qatar" : "Ooredoo";
    const towers = towersFor(j.id, operator, j.connections);
    const states = batchStates(j, towers.length, [["accepted", 0.72], ["testing", 0.2], ["resplice", 0.08]]);
    const sites = towers.map((c, i) => {
      const s = states[i];
      const base = siteFromJourney(j, { id: `${j.id}-${String(i + 1).padStart(2, "0")}`, name: `${c.id} · ${c.cluster.replace(" (highway)", "")}`, cell: c.id, cluster: c.cluster, lat: c.lat, lon: c.lon, net: "on-net", order: j.id, shared: !(operator === "Vodafone Qatar" ? /Vodafone|Shared/ : /Ooredoo|Shared/).test(c.operator) });
      if (s === "accepted") return { ...base, stage: "OTDR passed · ready for handover", status: base.status === "late" ? "late" : "on_track", blocker: null };
      if (s === "testing") return { ...base, stage: "OTDR acceptance · testing today" };
      return { ...base, stage: "Re-splice after the OTDR test", status: "at_risk", eta: isoOf(addWorkingDays(ms(j.predictedAt), 1)), blocker: { key: "resplice", title: "OTDR above the limit at 1550 nm: re-splice at the tower joint", party: "Gulf FiberWorks", chaser: "Ziad" } };
    });
    return { sites, area: "Lusail and Al Daayen" };
  }
  if (j.product === "C2NSE") {
    const points = cabinetsAlong(["LUS-STD-01", "LS-UMS-01", "LUS-WB-02", "LUS-KH-01"], j.connections, `c2nse:${j.id}`, { fromSite: "CO-LS", maxKm: 3 });
    const states = batchStates(j, points.length, [["civil-done", 0.55], ["civil", 0.28], ["civil-next", 0.17]]);
    const sites = points.map(([lat, lon], i) => {
      const base = siteFromJourney(j, { id: `${j.id}-${String(i + 1).padStart(2, "0")}`, name: `NSE cabinet L3-${String(i + 1).padStart(2, "0")} · Lusail`, lat, lon, net: "on-net", order: j.id });
      const s = states[i];
      return { ...base, stage: s === "civil-done" ? "Duct and cabinet base done · waiting for splicing" : s === "civil" ? "Civil works in progress" : "Civil works next", status: s === "civil-done" ? (base.status === "late" ? "late" : "on_track") : base.status, blocker: s === "civil-done" ? null : base.blocker };
    });
    return { sites, area: "Lusail" };
  }
  if (j.product === "C2C-2") {
    const points = cabinetsAlong(["LUS-KH-01"], j.connections, `c2c:${j.id}`, { fromSite: "CO-LS", maxKm: 40, gapKm: 0.07 });
    const sites = points.map(([lat, lon], i) => ({ ...siteFromJourney(j, { id: `${j.id}-${String(i + 1).padStart(3, "0")}`, name: `Radar camera cabinet AS-${String(i + 1).padStart(3, "0")} · Al Shamal Road`, lat, lon, net: "on-net", order: j.id }), stage: j.stage === "Feasibility" ? (i % 9 === 4 ? "Feasibility · needs 80 m of new duct" : "Feasibility · on the Al Shamal Road cable") : j.stage }));
    return { sites, area: "Al Shamal Road (Lusail to Al Khor)" };
  }
  return null;
}

/** Every programme: the densification plan, the real batch orders and the operators' single-site 5G orders grouped. */
export function buildProgrammes({ now = Date.now(), state = null, orders = null, services = null } = {}) {
  const snap = state ?? twinSnapshot();
  const open = orders ?? qnbn.orders({ status: "open", limit: 1000 }).items;
  const cellOf = new Map((services ?? qnbn.services({ status: "pending", product: "MBH", limit: 5000 }).items).map((s) => [s.id, s.cell ?? null]));
  const list = [densification(now, snap)];
  for (const o of open.filter((x) => (x.connections ?? 1) >= 20 && ["MBH", "C2NSE", "C2C-2"].includes(x.product)).sort((a, b) => a.id.localeCompare(b.id))) {
    const j = journeyOf(o, { now });
    const built = batchProgramme(j);
    if (!built?.sites.length) continue;
    list.push({ id: `PG-${o.id}`, name: o.title, client: o.client, product: o.product, tariff: null, kind: "batch order", source: `Order ${o.id}`, order: o.id, startedAt: o.orderedAt, description: `${o.connections} ${o.product === "MBH" ? "5G cell sites" : "street cabinets"} under one order: ${j.riskText}. The order is at ${j.stage}; committed ${dayText(ms(o.committedAt))}.`, ...built });
  }
  for (const client of ["ACC-OOREDOO", "ACC-VODAFONE"]) {
    const mine = open.filter((x) => x.client === client && x.product === "MBH" && (x.connections ?? 1) === 1).sort((a, b) => a.id.localeCompare(b.id));
    if (!mine.length) continue;
    const sites = mine
      .map((o) => {
        const cell = NETWORK.cells.find((c) => c.id === cellOf.get(o.service)) ?? null;
        const j = journeyOf(o, { now });
        const at = cell ?? SITE[o.bEnd];
        return at ? siteFromJourney(j, { id: o.id, name: cell ? `${cell.id} · ${cell.cluster.replace(" (highway)", "")}` : o.title, cell: cell?.id ?? null, cluster: cell?.cluster ?? null, lat: at.lat, lon: at.lon, net: o.rfsBuilding ? "on-net" : "near-net", order: o.id }) : null;
      })
      .filter(Boolean);
    list.push({ id: `PG-${client === "ACC-OOREDOO" ? "OOR" : "VFQ"}-SITES`, name: `${CLIENT[client].short} · 5G site orders in flight`, client, product: "MBH", tariff: "Wholesale reference offer", kind: "site orders", source: `${mine.length} open order${mine.length === 1 ? "" : "s"}`, startedAt: mine.map((o) => o.orderedAt).sort()[0], description: `${CLIENT[client].name}'s single-site mobile backhaul orders across Qatar, followed together.`, area: "Across Qatar", sites });
  }
  return list.map((p) => withKpis(p, now));
}

function withKpis(p, now) {
  const count = (status) => p.sites.filter((s) => s.status === status).length;
  const onNet = p.sites.filter((s) => s.net === "on-net");
  const delivered = onNet.filter((s) => s.status === "ready");
  const onTime = (s) => (s.status === "ready" ? ms(s.eta) <= ms(s.committedAt) : s.status !== "late");
  const next = p.sites.filter((s) => s.status !== "ready" && s.eta).sort((a, b) => ms(a.eta) - ms(b.eta))[0] ?? null;
  const kpis = {
    sites: p.sites.length,
    ready: count("ready"),
    onTrack: count("on_track"),
    atRisk: count("at_risk"),
    late: count("late"),
    onNet: onNet.length,
    nearNet: p.sites.filter((s) => s.net === "near-net").length,
    newDuctM: p.sites.filter((s) => s.net === "near-net").reduce((sum, s) => sum + (s.leadM ?? 0), 0),
    freeDaysOwed: p.sites.reduce((sum, s) => sum + (s.freeDaysOwed ?? 0), 0),
    r5: { delivered: delivered.length, onTime: delivered.filter(onTime).length, compliance: delivered.length ? round(delivered.filter(onTime).length / delivered.length, 3) : null, projected: onNet.length ? round(onNet.filter(onTime).length / onNet.length, 3) : null, target: SLA.supplyTarget },
    progress: p.sites.length ? round(count("ready") / p.sites.length, 3) : 0,
    lastEta: isoOf(Math.max(...p.sites.map((s) => ms(s.eta) ?? 0))),
    nextMilestone: next ? `${next.name}: ${next.stage}, ready ${dayText(ms(next.eta))}` : "Every site is ready for service",
  };
  return { ...p, kpis, map: programmeMap(p) };
}

function programmeMap(p) {
  const points = p.sites.map((s) => ({ id: s.id, lat: s.lat, lon: s.lon, kind: "cell", tone: STATUS_TONE[s.status] ?? "info", label: s.name, detail: `${s.stage}${s.eta ? ` · ready ${dayText(ms(s.eta))}` : ""}${s.blocker ? ` · ${s.blocker.title}` : ""}` }));
  const lines = p.sites.filter((s) => s.accessLat != null && s.net === "near-net").map((s) => ({ id: `lead-${s.id}`, points: [[s.lat, s.lon], [s.accessLat, s.accessLon]], tone: "ai", dashed: true, label: `${s.leadM} m new duct` }));
  const coords = points.map((x) => [x.lat, x.lon]);
  return {
    type: "map",
    title: p.name,
    bbox: frame(coords, { pad: 0.25, minKm: 4 }),
    lines,
    points,
    rings: [],
    legend: [
      { tone: "ok", label: "Ready for service", kind: "cell" },
      { tone: "info", label: "On track", kind: "cell" },
      { tone: "warn", label: "At risk", kind: "cell" },
      { tone: "bad", label: "Late", kind: "cell" },
      ...(lines.length ? [{ tone: "ai", label: "New duct (near-net)" }] : []),
    ],
    caption: `${p.sites.length} sites · ${p.sites.filter((s) => s.status === "ready").length} ready for service · ${p.sites.filter((s) => s.status === "at_risk" || s.status === "late").length} at risk or late`,
  };
}

const summary = ({ sites, map, ...p }) => ({ ...p, siteCount: sites.length });

/** The programmes as cards (no site lists). */
export function programmes(options = {}) {
  return { at: new Date(options.now ?? Date.now()).toISOString(), programmes: buildProgrammes(options).map(summary) };
}

/** One programme with its sites and map. */
export function programme(id, options = {}) {
  const p = buildProgrammes(options).find((x) => x.id === String(id ?? "").trim().toUpperCase());
  if (!p) throw fail(404, `No programme ${String(id ?? "").slice(0, 30)}`);
  return p;
}
