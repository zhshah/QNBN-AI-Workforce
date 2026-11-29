// Fibre capacity for QNBN's network planning manager. On every cable: the fibres in service (lit, from the network
// twin), reserved (the orders in flight routed over it and the operators' 5G plan reservations), held for repairs and
// spare; the ducts and splice closures the cable runs through; when it runs out at the rate its services grew over the
// last 90 days; and the upgrade that relieves it (a new 288-fibre cable blown into a spare sub-duct, or a new duct) with
// its capex in QAR, the revenue it keeps saleable and its payback. The geometry (shared corridors) and the build costs
// here are shared with the resilience audit (resilience.js) and the rollout plan (rollout.js). Places are real; cables,
// figures and costs are demonstration data, derived from the live records wherever they can be. The hot-list
// thresholds, the repair reserve, the growth window, the forecast horizon and the build costs are customized in Admin ›
// Processes (process.planning and process.planning.costs); the figures above are the published defaults.
import { NETWORK, networkRoute, networkTwin } from "../network-twin.js";
import { onLand } from "../network-geo.js";
import { qnbn } from "../qnbn.js";
import { DAY, hash, percentText, PRODUCTS, seeded } from "../qnbn-data.js";
import { settings } from "../settings.js";

// ---------- the network as tables ----------
const table = (list) => Object.assign(Object.create(null), Object.fromEntries(list.map((x) => [x.id, x])));
export const SITE = table(NETWORK.sites);
export const SEGMENT = table(NETWORK.segments);
export const round = (v, d = 0) => Math.round(v * 10 ** d) / 10 ** d;
export const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const sum = (list, f = (x) => x) => list.reduce((s, x, i) => s + (Number(f(x, i)) || 0), 0);
const H = 3_600_000;
const MONTH = 30.44 * DAY;
const iso = (ms) => new Date(ms).toISOString();
const siteName = (id) => SITE[id]?.name ?? id;
/** A number in [0, 1) seeded by a key, the same on every start (the first draws of the generator are skipped: they barely differ between similar keys). */
export function unit(key, draw = 0) {
  const rand = seeded(hash(key));
  rand();
  rand();
  let v = rand();
  for (let i = 0; i < draw; i++) v = rand();
  return v;
}

// ---------- geometry: a flat projection over Qatar, in km ----------
const KM_LAT = 110.574;
const KM_LON = 111.32 * Math.cos((25.3 * Math.PI) / 180);
/** A [lat, lon] point in km on a flat projection centred on Qatar (well under 1% off anywhere in the country). */
export const toKm = ([lat, lon]) => [(lon - 51.2) * KM_LON, (lat - 25.3) * KM_LAT];
export const toLatLon = ([x, y]) => [round(25.3 + y / KM_LAT, 5), round(51.2 + x / KM_LON, 5)];
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
function toLeg(p, a, b) {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const len2 = dx * dx + dy * dy;
  const t = len2 ? clamp(((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len2, 0, 1) : 0;
  return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy));
}
/** The shortest distance in km from a point to a polyline (both in km). */
export function toLine(p, line) {
  if (line.length === 1) return dist(p, line[0]);
  let d = Infinity;
  for (let i = 1; i < line.length; i++) d = Math.min(d, toLeg(p, line[i - 1], line[i]));
  return d;
}
/** The length in km of a polyline of [lat, lon] points. */
export const lengthOf = (points) => sum(points.slice(1), (p, i) => dist(toKm(points[i]), toKm(p)));
/** Points every `step` km along a polyline of [lat, lon], each with its distance along it. */
export function sample(points, step = 0.02) {
  const pts = points.map(toKm);
  const out = [{ xy: pts[0], at: 0 }];
  let at = 0;
  for (let i = 1; i < pts.length; i++) {
    const len = dist(pts[i - 1], pts[i]);
    const n = Math.max(1, Math.ceil(len / step));
    for (let k = 1; k <= n; k++) out.push({ xy: [pts[i - 1][0] + ((pts[i][0] - pts[i - 1][0]) * k) / n, pts[i - 1][1] + ((pts[i][1] - pts[i - 1][1]) * k) / n], at: at + (len * k) / n });
    at += len;
  }
  return out;
}
const boxOf = (pts, pad = 0) => [Math.min(...pts.map((p) => p[0])) - pad, Math.min(...pts.map((p) => p[1])) - pad, Math.max(...pts.map((p) => p[0])) + pad, Math.max(...pts.map((p) => p[1])) + pad];
const boxesMeet = (a, b) => a[0] <= b[2] && b[0] <= a[2] && a[1] <= b[3] && b[1] <= a[3];
const inBox = (p, b) => p[0] >= b[0] && p[0] <= b[2] && p[1] >= b[1] && p[1] <= b[3];
// A run's points for a map: every few samples and its ends.
const thin = (pts, every = 5) => pts.filter((_, i) => i % every === 0 || i === pts.length - 1);

// ---------- shared corridors: two routes in the same trench ----------
/**
 * Two routes are in the same corridor where they run within 100 m of each other for at least 300 m (one excavator, one
 * duct bank). The last 60 m into a site both routes end at is its building entry (the site itself), not a shared duct.
 */
export const CORRIDOR = Object.freeze({ withinKm: 0.1, minKm: 0.3, stepKm: 0.02, entryKm: 0.06 });

/**
 * The stretches of route `a` that run within `withinKm` of route `b` (sampled every 20 m): each with where it starts and
 * ends along `a` (km), its length and its points. `a` and `b` are cables ({ from, to, points }) or a planned route.
 */
export function corridorRuns(a, b, sites = SITE, { withinKm = CORRIDOR.withinKm, stepKm = CORRIDOR.stepKm, entryKm = CORRIDOR.entryKm } = {}) {
  if (!a?.points?.length || !b?.points?.length) return [];
  const common = [a.from, a.to]
    .filter((id) => id && (id === b.from || id === b.to))
    .map((id) => sites[id])
    .filter(Boolean)
    .map((s) => toKm([s.lat, s.lon]));
  const line = b.points.map(toKm);
  const box = boxOf(line, withinKm);
  const runs = [];
  let run = null;
  for (const s of sample(a.points, stepKm)) {
    const near = inBox(s.xy, box) && !common.some((c) => dist(s.xy, c) < entryKm) && toLine(s.xy, line) <= withinKm;
    if (near && run) {
      run.to = s.at;
      run.points.push(s.xy);
    } else if (near) run = { from: s.at, to: s.at, points: [s.xy] };
    else if (run) {
      runs.push(run);
      run = null;
    }
  }
  if (run) runs.push(run);
  return runs.map((r) => ({ fromKm: round(r.from, 2), toKm: round(r.to, 2), km: round(r.to - r.from, 2), points: thin(r.points).map(toLatLon) }));
}
/** The longest shared stretch between two routes, measured along each in turn. */
export function sharedRun(a, b, sites = SITE) {
  const ab = corridorRuns(a, b, sites);
  const ba = corridorRuns(b, a, sites);
  const best = [...ab, ...ba].sort((x, y) => y.km - x.km)[0] ?? null;
  return { km: best?.km ?? 0, totalKm: round(Math.max(sum(ab, (r) => r.km), sum(ba, (r) => r.km)), 2), run: best };
}

const corridorCache = new WeakMap();
/**
 * Every pair of cables that share a corridor for at least `minKm` (300 m by default): [{ a, b, km, totalKm, points }].
 * The network's routes do not move, so it is worked out once per network.
 */
export function corridors(net = NETWORK, { minKm = CORRIDOR.minKm } = {}) {
  let list = corridorCache.get(net);
  if (!list) {
    const sites = table(net.sites);
    const boxes = net.segments.map((s) => boxOf(s.points.map(toKm), CORRIDOR.withinKm));
    list = [];
    for (let i = 0; i < net.segments.length; i++) {
      for (let j = i + 1; j < net.segments.length; j++) {
        if (!boxesMeet(boxes[i], boxes[j])) continue;
        const r = sharedRun(net.segments[i], net.segments[j], sites);
        if (r.km >= 0.1) list.push({ a: net.segments[i].id, b: net.segments[j].id, km: r.km, totalKm: r.totalKm, points: r.run?.points ?? [] });
      }
    }
    corridorCache.set(net, list);
  }
  return list.filter((c) => c.km >= minKm);
}
/** The shared corridor of two cables (≥ 300 m), or null. */
export const corridorOf = (a, b, net = NETWORK) => corridors(net).find((c) => (c.a === a && c.b === b) || (c.a === b && c.b === a)) ?? null;

// ---------- where a route runs: city, suburbs or open country (for civil-works costs) ----------
const areaCache = new Map();
/** Urban, suburban or rural at a point, from the homes in the fibre-coverage cell around it. */
export function areaAt([lat, lon], net = NETWORK) {
  const key = `${round(lat, 3)},${round(lon, 3)}`;
  if (net === NETWORK && areaCache.has(key)) return areaCache.get(key);
  const p = toKm([lat, lon]);
  let homes = 0;
  let best = Infinity;
  for (const h of net.hexes ?? []) {
    const d = dist(p, toKm([h.lat, h.lon]));
    if (d < best) [best, homes] = [d, h.homes];
  }
  const area = best > 2 ? "rural" : homes >= 1500 ? "urban" : homes >= 150 ? "suburban" : "rural";
  if (net === NETWORK) areaCache.set(key, area);
  return area;
}
/** A route's length by area (km of city, suburbs and open country), sampled every 500 m. */
export function areasAlong(points, net = NETWORK) {
  const out = { urban: 0, suburban: 0, rural: 0 };
  const samples = sample(points, 0.5);
  for (let i = 1; i < samples.length; i++) out[areaAt(toLatLon(samples[i].xy), net)] += samples[i].at - samples[i - 1].at;
  return { urban: round(out.urban, 2), suburban: round(out.suburban, 2), rural: round(out.rural, 2) };
}
/** Whether a planned route stays on land (sampled every 250 m). */
export const onLandAlong = (points) => sample(points, 0.25).every((s) => onLand(...toLatLon(s.xy)));

// ---------- the planning rules and what building costs (QAR, demonstration rates for Qatar), as customized ----------
const PLANNING_FIELDS = [
  { key: "amberPct", label: "Hot from", help: "A cable with this share of its fibres committed (lit, and reserved by orders and the operators' plans) goes on the hot list.", type: "number", min: 1, max: 100, unit: "% committed", default: 80 },
  { key: "redPct", label: "Urgent from", help: "From this share committed a hot cable is urgent (high severity) and shows red.", type: "number", min: 1, max: 100, unit: "% committed", default: 90 },
  { key: "hotMonths", label: "Hot when it runs out within", help: "A cable that runs out within this many months at its own growth goes on the hot list.", type: "number", integer: true, min: 1, max: 60, unit: "months", default: 12 },
  { key: "highMonths", label: "Urgent when it runs out within", help: "A hot cable that runs out within this many months is urgent.", type: "number", integer: true, min: 1, max: 60, unit: "months", default: 6 },
  { key: "reservePct", label: "Repair reserve", help: "The share of every cable held back for repairs and emergency restoration and never sold (at least a pair, in pairs).", type: "number", min: 0, max: 25, step: 0.5, unit: "%", default: 4 },
  { key: "growthDays", label: "Growth measured over", help: "Each cable's lit fibres grow as its services did over this many days, net of ceases.", type: "number", integer: true, min: 30, max: 365, unit: "days", default: 90 },
  { key: "forecastMonths", label: "Forecast horizon", help: "How far ahead the forecast runs and a relief's new fibres are counted as earning.", type: "number", integer: true, min: 12, max: 120, unit: "months", default: 36 },
];
export const planningSettings = settings.define({
  id: "process.planning",
  title: "Capacity planning",
  area: "Processes",
  description: "When a cable goes on the hot list and when it is urgent, the fibres held back for repairs, the window its growth is measured over and how far the forecast looks ahead. The capacity planner, the planning summary and report and the agents' planning work follow them.",
  editions: ["telecom"],
  read: "role",
  fields: PLANNING_FIELDS,
  validate(v) {
    const errors = [];
    if (v.amberPct >= v.redPct) errors.push(`Hot from: below the urgent share (${v.redPct}%)`);
    if (v.highMonths > v.hotMonths) errors.push(`Urgent when it runs out within: at most the hot window (${v.hotMonths} months)`);
    if (v.forecastMonths < v.hotMonths) errors.push(`Forecast horizon: at least the hot window (${v.hotMonths} months)`);
    return errors;
  },
});
const rate = (key, label, help, unit, value) => ({ key, label, help, type: "number", min: 0, max: 10_000_000, unit, default: value });
const COST_FIELDS = [
  rate("cable48", "48-fibre cable", "Blown loose-tube microcable, supplied.", "QAR a km", 6_200),
  rate("cable96", "96-fibre cable", "Blown loose-tube microcable, supplied.", "QAR a km", 9_800),
  rate("cable144", "144-fibre cable", "Blown loose-tube microcable, supplied.", "QAR a km", 13_200),
  rate("cable288", "288-fibre cable", "Blown loose-tube microcable, supplied.", "QAR a km", 21_500),
  rate("blowingPerKm", "Cable blowing", "Blowing a cable into a sub-duct.", "QAR a km", 8_800),
  rate("closureQar", "Joint closure", "A joint closure with its trays, installed in an existing manhole.", "QAR", 6_400),
  rate("splicePerFibre", "Fusion splice", "One fusion splice at a joint.", "QAR a fibre", 48),
  rate("odfPerFibre", "ODF termination", "ODF port, pigtail and termination at each end.", "QAR a fibre", 85),
  rate("otdrPerFibre", "OTDR acceptance", "Bidirectional OTDR at 1310 and 1550 nm, at each end.", "QAR a fibre", 36),
  rate("ductUrban", "New duct in the city", "A new duct route: 2 × 110 mm ducts with sub-ducts, a chamber every 250 m, reinstatement and traffic management.", "QAR a km", 540_000),
  rate("ductSuburban", "New duct in the suburbs", "The same new duct route in the suburbs.", "QAR a km", 365_000),
  rate("ductRural", "New duct in open country", "The same new duct route in open country.", "QAR a km", 215_000),
  { key: "designPct", label: "Survey, design, wayleaves and project management", help: "Added to every build's works.", type: "number", min: 0, max: 50, step: 0.5, unit: "%", default: 7 },
  { key: "contingencyPct", label: "Contingency", help: "Added to every build's works.", type: "number", min: 0, max: 50, step: 0.5, unit: "%", default: 10 },
];
export const costSettings = settings.define({
  id: "process.planning.costs",
  title: "Build costs",
  area: "Processes",
  description: "The framework rates network planning prices a build with: new cables and their blowing, jointing, termination and acceptance test, a new duct by the area it crosses, and the overheads on top. The capacity upgrades, the resilience fixes and the rollout's feeders are all priced with them.",
  editions: ["telecom"],
  read: "admin",
  fields: COST_FIELDS,
});
const planningOf = (v) => Object.freeze({ amber: v.amberPct / 100, red: v.redPct / 100, hotMonths: v.hotMonths, highMonths: v.highMonths, reserve: v.reservePct / 100, growthDays: v.growthDays, forecastMonths: v.forecastMonths, view: Object.freeze({ ...v }) });
const costsOf = (v) =>
  Object.freeze({
    cablePerKm: Object.freeze({ 48: v.cable48, 96: v.cable96, 144: v.cable144, 288: v.cable288 }),
    blowingPerKm: v.blowingPerKm,
    closureQar: v.closureQar,
    splicePerFibre: v.splicePerFibre,
    odfPerFibre: v.odfPerFibre,
    otdrPerFibre: v.otdrPerFibre,
    civilPerKm: Object.freeze({ urban: v.ductUrban, suburban: v.ductSuburban, rural: v.ductRural }),
    design: v.designPct / 100,
    contingency: v.contingencyPct / 100,
  });
const PUBLISHED_COSTS = costsOf(Object.fromEntries(COST_FIELDS.map((f) => [f.key, f.default])));
let planningNow = null;
let costsNow = null;
/** The planning rules as saved now: shares (amber, red, reserve), months and days. */
export const planning = () => (planningNow ??= planningOf(planningSettings.get()));
const costs = () => (costsNow ??= costsOf(costSettings.get()));
settings.on("change", ({ id }) => {
  if (id === "process.planning") planningNow = null;
  if (id === "process.planning.costs") costsNow = null;
  if (id === "process.planning" || id === "process.planning.costs") cache = null;
});
/** What building costs, read when a build is priced; provisioning a fibre pair on existing cables follows the tariff (set-up R-02, patching at each patch point). */
export const BUILD = Object.freeze(Object.defineProperties({ setupQar: 2_100, patchQar: 190 }, Object.fromEntries(Object.keys(PUBLISHED_COSTS).map((key) => [key, { enumerable: true, get: () => costs()[key] }]))));
const AREA_LABEL = { urban: "city streets", suburban: "suburbs", rural: "open country" };

/** Supplying, blowing, jointing, terminating and testing a new cable of `fibres` over `km`, with design and contingency. */
export const cableCost = (km, fibres = 288, joints = Math.max(1, Math.round(km / 3.5))) => withOverheads(cableLines(km, fibres, joints));
/** The same, before design and contingency (at the rates as customized, or the `rates` given). */
export function cableLines(km, fibres = 288, joints = Math.max(1, Math.round(km / 3.5)), rates = BUILD) {
  const per = rates.cablePerKm[fibres] ?? rates.cablePerKm[288];
  return [
    { label: `${fibres}-fibre cable, ${round(km, 1)} km`, qar: km * per },
    { label: `Cable blowing, ${round(km, 1)} km`, qar: km * rates.blowingPerKm },
    { label: `${joints} joint closure${joints === 1 ? "" : "s"}, ${(joints * fibres).toLocaleString("en-US")} splices`, qar: joints * (rates.closureQar + fibres * rates.splicePerFibre) },
    { label: `ODF terminations at both ends (${fibres * 2} ports)`, qar: 2 * fibres * rates.odfPerFibre },
    { label: "OTDR acceptance at 1310 and 1550 nm", qar: 2 * fibres * rates.otdrPerFibre },
  ];
}
/** A blown 288-fibre cable per km installed, on a 25 km route with its joints, ends and overheads. */
const installedPerKm = (rates) => (sum(cableLines(25, 288, 7, rates), (l) => l.qar) * (1 + rates.design + rates.contingency)) / 25;
/** A new duct route along `points` (cost by the km of city, suburbs and open country it crosses). */
export function ductCost(points, net = NETWORK, km = null) {
  const areas = areasAlong(points, net);
  const measured = areas.urban + areas.suburban + areas.rural || 1;
  const scale = km ? km / measured : 1;
  const lines = Object.entries(areas)
    .filter(([, v]) => v > 0)
    .map(([area, v]) => ({ label: `New duct in ${AREA_LABEL[area]}, ${round(v * scale, 1)} km`, qar: v * scale * BUILD.civilPerKm[area], area, km: round(v * scale, 2) }));
  return { lines, areas: Object.fromEntries(Object.entries(areas).map(([k, v]) => [k, round(v * scale, 2)])), qar: sum(lines, (l) => l.qar) };
}
/** Lines with design and contingency added, rounded to QAR 100. */
export function withOverheads(lines) {
  const base = sum(lines, (l) => l.qar);
  const all = [...lines, { label: `Survey, design, wayleaves and project management (${percentText(BUILD.design)})`, qar: base * BUILD.design }, { label: `Contingency (${percentText(BUILD.contingency)})`, qar: base * BUILD.contingency }].map((l) => ({ ...l, qar: Math.round(l.qar / 100) * 100 }));
  return { lines: all, totalQar: sum(all, (l) => l.qar) };
}

// ---------- the fibre maths ----------
// Mass-network products share fibres: a ring of street cabinets runs on two fibres (R-05 rings of about 16 cabinets,
// R-06 national security sub-rings of about 24), so their trunk use is two fibres per ring, not per link.
export const RING_SIZE = Object.freeze({ "C2C-2": 16, C2NSE: 24 });
/** The fibres an order or a service takes on each cable of its route. */
export function fibresFor(product, connections = 1) {
  const n = Math.max(1, Math.round(Number(connections) || 1));
  if (RING_SIZE[product]) return 2 * Math.ceil(n / RING_SIZE[product]);
  return (PRODUCTS[product]?.fibres ?? 0) * n;
}
/** The fibres held back on a cable for repairs and emergency restoration: the repair reserve (4% as published), at least a pair, in pairs. */
export const heldFor = (fibres) => Math.max(2, 2 * Math.ceil((fibres * planning().reserve) / 2));
/** A cable's fibre budget: committed is lit plus reserved; utilisation is committed over the cable's fibres; spare what is left after the repair reserve. */
export function fibreBudget({ total, lit, reserved = 0, held = heldFor(total) }) {
  const committed = lit + reserved;
  const left = total - committed - held;
  return { total, lit, reserved, held, committed, spare: Math.max(0, left), short: Math.max(0, -left), utilisation: total ? round(committed / total, 4) : 0 };
}
/** Months until a cable can take no more (0: already full on its orders; null: not growing). */
export function monthsToExhaustion({ total, held, committed, monthlyNetAdds }) {
  const room = total - held - committed;
  if (room <= 0) return 0;
  if (!(monthlyNetAdds > 0)) return null;
  return round(room / monthlyNetAdds, 1);
}
/** The fibres the twin shows lit on a cable when it carries light (also its allocation while a cut has it dark). */
export const designLit = (s) => Math.round(s.fibres * (0.4 + (hash(s.id) % 30) / 100));

// ---------- the operators' 5G plans: fibres they have reserved for the sites they will add ----------
export const OPERATORS = Object.freeze([
  { code: "OOR", name: "Ooredoo", client: "ACC-OOREDOO", core: "CO-WB" },
  { code: "VFQ", name: "Vodafone Qatar", client: "ACC-VODAFONE", core: "CO-MS" },
]);
const planCache = new WeakMap();
/**
 * Each operator's 5G densification plan for the next 12 months, per hub: 12-28% more sites than it has around the hub
 * today (seeded by the hub, the same every day), two fibres reserved per planned site on every cable from the
 * operator's core central office to the hub. Reservations are held for six months, then released unless ordered.
 */
export function operatorPlans(net = NETWORK, route = networkRoute) {
  let list = planCache.get(net);
  if (list) return list;
  list = [];
  const sites = table(net.sites);
  for (const op of OPERATORS) {
    const hubs = new Map();
    for (const c of net.cells ?? []) {
      if (!/5G/.test(c.tech) || !(c.operator === op.name || /Shared/.test(c.operator ?? ""))) continue;
      hubs.set(c.hub, (hubs.get(c.hub) ?? 0) + 1);
    }
    for (const [hub, count] of [...hubs].sort(([a], [b]) => a.localeCompare(b))) {
      if (hub === op.core || count < 4) continue;
      const planned = Math.round(count * (0.12 + unit(`5g-plan:${op.code}:${hub}`) * 0.16));
      if (planned < 2) continue;
      const r = route(op.core, hub, new Set());
      if (!r?.segments?.length) continue;
      const name = sites[hub]?.name ?? hub;
      list.push({ id: `RSV-${op.code}-${hub.replace(/^(CO|POP|DC|LS|SITE)-/, "")}`, operator: op.name, client: op.client, core: op.core, hub, hubName: name, cellsToday: count, sites: planned, fibres: planned * 2, path: r.segments, purpose: `5G densification: ${planned} new sites around ${name}` });
    }
  }
  planCache.set(net, list);
  return list;
}
/** Until when the operators' reservations are held: the end of the second quarter from now. */
function heldUntil(now) {
  const d = new Date(now + 3 * H);
  const q = Math.floor(d.getUTCMonth() / 3);
  return Date.UTC(d.getUTCFullYear(), (q + 3) * 3, 1) - 3 * H - 1;
}

// ---------- reading the live records ----------
/**
 * What the capacity model needs, from the live twin and QNBN's records: each cable's lit fibres and state, the orders in
 * flight with their routes (an order's route is its service's path, or the route its feasibility found), and the
 * services with their routes and dates (for the growth over the last 90 days).
 */
export function liveCapacityInput({ twin = networkTwin, records = qnbn, now = Date.now() } = {}) {
  const ids = NETWORK.segments.map((s) => s.id);
  const state = typeof twin.states === "function" ? twin.states({ segments: ids }).segments : Object.fromEntries(twin.view().segments.map((s) => [s.id, s]));
  const segments = ids.map((id) => ({ id, lit: state[id]?.lit ?? null, status: state[id]?.status ?? "ok", faultKm: state[id]?.faultKm ?? null }));
  const pending = new Map(records.services({ status: "pending", limit: 100_000 }).items.map((s) => [s.id, s]));
  const demand = records.orders({ status: "open", limit: 100_000 }).items.map((o) => {
    const s = pending.get(o.service);
    const path = s?.path?.length ? s.path : (o.feasibility?.route?.segments ?? o.newService?.path ?? []);
    return { id: o.id, service: o.service, client: o.client, clientName: o.clientName ?? o.client, product: o.product, connections: o.connections ?? 1, title: o.title, stage: o.stage, orderedAt: o.orderedAt, committedAt: o.committedAt, quoteQar: o.quoteQar ?? 0, mrc: o.mrc ?? 0, nrc: o.nrc ?? 0, rfsBuilding: Boolean(o.rfsBuilding), atRisk: Boolean(o.atRisk), aEnd: o.aEnd, bEnd: o.bEnd, path };
  });
  const keep = (s) => ({ id: s.id, client: s.client, product: s.product, connections: s.connections ?? 1, path: s.path ?? [], mrc: s.mrc ?? 0, activatedOn: s.activatedOn ?? null, ceasedOn: s.ceasedOn ?? null });
  const services = [...records.services({ status: "active", limit: 100_000 }).items, ...records.services({ status: "ceased", limit: 100_000 }).items].map(keep);
  return { now, segments, demand, services };
}

// ---------- the model ----------
const DUCTS = Object.freeze({
  trunk: { ducts: 4, sub: 3, label: "4 × 110 mm ducts, 3 × 40 mm sub-ducts each" },
  metro: { ducts: 3, sub: 3, label: "3 × 110 mm ducts, 3 × 40 mm sub-ducts each" },
  "long-haul": { ducts: 2, sub: 3, label: "2 × 110 mm ducts, 3 × 40 mm sub-ducts each" },
  access: { ducts: 2, sub: 2, label: "2 × 110 mm ducts, 2 × 40 mm sub-ducts each" },
});
const LEGACY = ["QNBN first-build cable, 96 fibres (2012)", "UGN feeder cable, 144 fibres (2014)", "Sub-duct leased to Ooredoo", "Sub-duct leased to Vodafone Qatar", "Ashghal ITS cable (wayleave)", "Kahramaa SCADA cable (wayleave)", "48-fibre overlay pulled for the 2022 tournament"];
const LEGACY_MAX = { trunk: 5, metro: 3, "long-haul": 2, access: 1 };

/** The duct route a cable runs in: sub-ducts taken (this cable, older cables and leases, cables sharing a stretch), one kept empty for an emergency overlay, the rest free. */
function ductsOf(s, net, budget) {
  const cfg = DUCTS[s.tier] ?? DUCTS.metro;
  const total = cfg.ducts * cfg.sub;
  const legacyCount = Math.min(Math.floor(unit(`duct:${s.id}`) * ((LEGACY_MAX[s.tier] ?? 2) + 1)), total - 2);
  const legacy = [];
  for (let i = 0; legacy.length < legacyCount && i < 24; i++) {
    const item = LEGACY[Math.floor(unit(`duct:${s.id}`, i + 1) * LEGACY.length)];
    if (!legacy.includes(item)) legacy.push(item);
  }
  const shared = corridors(net)
    .filter((c) => c.a === s.id || c.b === s.id)
    .map((c) => ({ id: c.a === s.id ? c.b : c.a, km: c.km }))
    .sort((a, b) => b.km - a.km);
  const occupied = Math.min(total - 1, 1 + legacy.length + shared.length);
  const free = Math.max(0, total - occupied - 1);
  const fibresInRoute = s.fibres + sum(shared, (x) => SEGMENTOF(net)[x.id]?.fibres ?? 0);
  return {
    config: cfg.label,
    ducts: cfg.ducts,
    subducts: total,
    occupied,
    repair: 1,
    free,
    fill: round(occupied / total, 3),
    cables: [{ id: s.id, label: `${s.id} · ${s.fibres} fibres, ${Math.round(budget.utilisation * 100)}% committed`, kind: "this" }, ...legacy.map((label) => ({ id: null, label, kind: "legacy" })), ...shared.map((x) => ({ id: x.id, label: `${x.id} · shares ${Math.round(x.km * 1000).toLocaleString("en-US")} m of this route`, kind: "shared", km: x.km }))],
    fibresInRoute,
    note: free ? `${free} free sub-duct${free === 1 ? "" : "s"}: a new cable can be blown in without civil works.` : "No free sub-duct: relief needs a new duct (one sub-duct stays empty for an emergency overlay).",
  };
}
const segmentTables = new WeakMap();
function SEGMENTOF(net) {
  let t = segmentTables.get(net);
  if (!t) segmentTables.set(net, (t = table(net.segments)));
  return t;
}

/** The splice closures along a cable: splices used (lit fibres spliced through, branch splices to buildings and cabinets) and what the reserved fibres will add. */
function closuresOf(s, net, budget) {
  const capacity = Math.round(s.fibres * 1.5);
  const trays = Math.ceil(capacity / 12);
  return (net.closures ?? [])
    .filter((c) => c.segment === s.id)
    .map((c) => {
      const r = unit(`trays:${c.id}`);
      const branch = Math.round(s.fibres * (0.04 + r * r * 0.55));
      const used = Math.min(capacity, budget.lit + branch);
      const after = Math.min(capacity, used + budget.reserved);
      return { id: c.id, manhole: c.manhole, km: c.km, lat: c.lat, lon: c.lon, model: `Dome closure, ${trays} trays of 12 splices`, splices: capacity, used, branch, after, trays, traysUsed: Math.ceil(used / 12), traysAfter: Math.ceil(after / 12), fill: round(used / capacity, 3), fillAfter: round(after / capacity, 3), full: after / capacity >= 0.9 };
    });
}

/** The month-by-month picture over the forecast horizon: committed fibres growing at the cable's rate, lit fibres as the orders land, against what can be sold. */
function forecastOf(budget, orders, plans, monthly, now, horizon = planning().forecastMonths) {
  const sellable = budget.total - budget.held;
  const months = [];
  for (let m = 0; m <= horizon; m++) {
    const at = now + m * MONTH;
    const landed = sum(orders.filter((o) => Date.parse(o.committedAt) <= at), (o) => o.fibres) + sum(plans, (p) => p.fibres) * Math.min(1, m / 12);
    months.push({ m, month: new Date(at + 3 * H).toISOString().slice(0, 7), committed: Math.round(budget.committed + monthly * m), lit: Math.round(Math.min(budget.committed, budget.lit + landed) + monthly * m), sellable });
  }
  return { sellable, total: budget.total, months };
}

const severityOf = (c, r = planning()) => (c.fibres.short > 0 || c.exhaustion.months === 0 ? "critical" : c.fibres.utilisation >= r.red || (c.exhaustion.months !== null && c.exhaustion.months <= r.highMonths) ? "high" : "medium");
const horizonText = (months) => (months % 12 ? `${months} months` : `${months / 12} year${months === 12 ? "" : "s"}`);
const monthsLabel = (m, horizon = planning().forecastMonths) => (m === null ? "Not growing" : m === 0 ? "Full on its orders" : m > horizon ? `Beyond ${horizonText(horizon)}` : m < 1 ? "Within a month" : `${Math.round(m)} month${Math.round(m) === 1 ? "" : "s"}`);

/**
 * The capacity of every cable: fibre budget, orders and plans on it, growth, months to exhaustion, hot or not and why.
 * `input` is the live records (liveCapacityInput) or a test's fixture; nothing is written anywhere.
 */
export function capacityModel(input = liveCapacityInput(), { net = NETWORK, plans = null } = {}) {
  const now = input.now ?? Date.now();
  const r = planning();
  const since = now - r.growthDays * DAY;
  const state = new Map((input.segments ?? []).map((s) => [s.id, s]));
  const reservations = (plans ?? input.plans ?? operatorPlans(net)).map((p) => ({ ...p, heldUntil: iso(heldUntil(now)) }));
  const per = new Map(net.segments.map((s) => [s.id, { orders: [], plans: [], serviceFibres: 0, serviceMrc: 0, added90: 0, ceased90: 0, services: 0 }]));
  for (const d of input.demand ?? []) {
    const fibres = fibresFor(d.product, d.connections);
    if (!fibres) continue;
    for (const id of new Set(d.path ?? [])) per.get(id)?.orders.push({ ...d, fibres });
  }
  for (const p of reservations) for (const id of new Set(p.path)) per.get(id)?.plans.push(p);
  for (const s of input.services ?? []) {
    const fibres = fibresFor(s.product, s.connections);
    if (!fibres) continue;
    const on = s.activatedOn ? Date.parse(s.activatedOn) : null;
    const off = s.ceasedOn ? Date.parse(s.ceasedOn) : null;
    for (const id of new Set(s.path ?? [])) {
      const x = per.get(id);
      if (!x) continue;
      if (on && on <= now && !(off && off <= now)) {
        x.serviceFibres += fibres;
        x.serviceMrc += s.mrc;
        x.services++;
      }
      if (on && on >= since && on <= now) x.added90 += fibres;
      if (off && off >= since && off <= now) x.ceased90 += fibres;
    }
  }
  const circuitsOn = (id) => (net.circuits ?? []).filter((c) => c.path.includes(id) || c.protection?.includes(id));
  const cables = net.segments.map((s) => {
    const st = state.get(s.id) ?? {};
    const x = per.get(s.id);
    const status = st.status ?? "ok";
    const lit = status === "cut" || !Number.isFinite(st.lit) ? designLit(s) : st.lit;
    const reservedOrders = sum(x.orders, (o) => o.fibres);
    const reservedPlans = sum(x.plans, (p) => p.fibres);
    const budget = { ...fibreBudget({ total: s.fibres, lit, reserved: reservedOrders + reservedPlans }), reservedOrders, reservedPlans };
    // The cable grows as its services did over the growth window (net of ceases), applied to its lit fibres.
    const span = r.growthDays / 90;
    const quarter = x.serviceFibres ? clamp((x.added90 - x.ceased90) / x.serviceFibres, -0.05 * span, 0.25 * span) : 0;
    const monthly = round((lit * quarter) / (r.growthDays / 30), 2);
    const months = monthsToExhaustion({ ...budget, monthlyNetAdds: monthly });
    const riding = circuitsOn(s.id);
    const c = {
      id: s.id,
      name: s.name,
      from: s.from,
      to: s.to,
      fromName: siteName(s.from),
      toName: siteName(s.to),
      tier: s.tier,
      ring: s.ring,
      lengthKm: s.lengthKm,
      points: s.points,
      status,
      faultKm: st.faultKm ?? null,
      fibres: budget,
      orders: x.orders.map((o) => ({ id: o.id, client: o.client, clientName: o.clientName, product: o.product, connections: o.connections, fibres: o.fibres, stage: o.stage, committedAt: o.committedAt, quoteQar: o.quoteQar, mrc: o.mrc, nrc: o.nrc, title: o.title, rfsBuilding: o.rfsBuilding })).sort((a, b) => b.fibres - a.fibres),
      plans: x.plans.map((p) => ({ id: p.id, operator: p.operator, client: p.client, hub: p.hub, hubName: p.hubName, sites: p.sites, fibres: p.fibres, purpose: p.purpose, heldUntil: p.heldUntil })),
      growth: { quarterPct: round(quarter * 100, 1), monthlyNetAdds: monthly, added90: x.added90, ceased90: x.ceased90, services: x.services, basis: x.services ? `${x.added90} fibres added and ${x.ceased90} released by its ${x.services.toLocaleString("en-US")} services in the last ${r.growthDays} days` : "No services on record on this cable" },
      exhaustion: { months, at: months === null ? null : iso(now + months * MONTH), label: monthsLabel(months, r.forecastMonths) },
      revenue: { perFibreMonthQar: x.serviceFibres ? Math.round(x.serviceMrc / x.serviceFibres) : 0, pipelineQar: sum(x.orders, (o) => o.quoteQar || o.mrc * 12 + o.nrc), plansQar: sum(x.plans, (p) => p.sites * (12 * (PRODUCTS.MBH.mrc.first[0] ?? 2400) + PRODUCTS.MBH.nrc)) },
      circuits: { total: riding.length, critical: riding.filter((r) => r.criticality === "critical").length },
    };
    const reasons = [];
    if (budget.short) reasons.push(`Over-committed: its orders and plans need ${budget.short} more fibres than it has`);
    if (budget.utilisation >= r.amber) reasons.push(`${Math.round(budget.utilisation * 100)}% of its ${s.fibres} fibres committed`);
    if (months !== null && months > 0 && months <= r.hotMonths) reasons.push(`Runs out in about ${Math.max(1, Math.round(months))} month${Math.round(months) <= 1 ? "" : "s"} at the current order rate`);
    if (status === "cut") reasons.push(`Cut now: its ${lit} lit fibres are dark until the splice`);
    c.hot = Boolean(budget.short || budget.utilisation >= r.amber || (months !== null && months <= r.hotMonths));
    c.severity = c.hot ? severityOf(c, r) : null;
    c.reasons = reasons;
    return c;
  });
  const rates = cables.map((c) => c.revenue.perFibreMonthQar).filter((v) => v > 0).sort((a, b) => a - b);
  return { at: iso(now), now, cables, reservations, rate: rates[Math.floor(rates.length / 2)] ?? 0, totals: totalsOf(cables, r), rules: r.view };
}

function totalsOf(cables, r = planning()) {
  const fibreKm = sum(cables, (c) => c.fibres.total * c.lengthKm);
  const committedFibreKm = sum(cables, (c) => c.fibres.committed * c.lengthKm);
  const litFibreKm = sum(cables, (c) => c.fibres.lit * c.lengthKm);
  const exhausting = cables.filter((c) => c.exhaustion.months !== null).sort((a, b) => a.exhaustion.months - b.exhaustion.months);
  const first = exhausting[0] ?? null;
  return {
    cables: cables.length,
    fibres: sum(cables, (c) => c.fibres.total),
    fibreKm: Math.round(fibreKm),
    litFibreKm: Math.round(litFibreKm),
    committedFibreKm: Math.round(committedFibreKm),
    spareFibreKm: Math.round(sum(cables, (c) => c.fibres.spare * c.lengthKm)),
    utilisation: fibreKm ? round(committedFibreKm / fibreKm, 4) : 0,
    litShare: fibreKm ? round(litFibreKm / fibreKm, 4) : 0,
    above80: cables.filter((c) => c.fibres.utilisation >= r.amber).length,
    above90: cables.filter((c) => c.fibres.utilisation >= r.red).length,
    short: cables.filter((c) => c.fibres.short > 0).length,
    hot: cables.filter((c) => c.hot).length,
    exhaustingIn12: exhausting.filter((c) => c.exhaustion.months <= r.hotMonths).length,
    firstExhaustion: first ? { id: first.id, name: first.name, months: first.exhaustion.months, at: first.exhaustion.at, label: first.exhaustion.label } : null,
    reservedOrders: sum(cables, (c) => c.fibres.reservedOrders),
    reservedPlans: sum(cables, (c) => c.fibres.reservedPlans),
  };
}

// ---------- relieving a cable ----------
const LEAD = { urban: [26, 34], suburban: [20, 26], rural: [14, 20] };
/**
 * What relief earns: the new fibres sell once the existing cable is full (now, if its orders already overfill it), at the
 * cable's own revenue per fibre-month and its own growth. `enabled3yQar`: what they earn within the forecast horizon
 * from now (36 months as published); `firstYearQar`: in their first year on sale; payback: months of sales to repay the
 * capex; `startBy`: the last date to start the build so it is ready (lead time plus a month) before the cable fills.
 */
export function reliefEconomics(c, capexQar, leadMonths, { now = Date.now(), fallbackRate = 0 } = {}) {
  const rate = c.revenue.perFibreMonthQar || fallbackRate;
  const growth = Math.max(0, c.growth.monthlyNetAdds);
  const short = c.fibres.short;
  const fills = c.exhaustion.months;
  const sold = (j) => Math.min(288, short + growth * j);
  const pipeline = { pipelineQar: Math.round(c.revenue.pipelineQar), plansQar: Math.round(c.revenue.plansQar), orders: c.orders.length, plannedSites: sum(c.plans, (p) => p.sites) };
  if (fills === null && !short) return { ...pipeline, ratePerFibreMonthQar: rate, enabled3yQar: 0, firstYearQar: 0, paybackMonths: null, firstSaleAt: null, startBy: null, needed: false, note: "Not growing: nothing beyond its capacity to sell yet." };
  const start = Math.max(leadMonths, fills ?? 0);
  const horizon = planning().forecastMonths;
  let enabled = 0;
  for (let m = Math.ceil(start); m <= horizon; m++) enabled += sold(m - (fills ?? 0)) * rate;
  let firstYear = 0;
  for (let j = 1; j <= 12; j++) firstYear += sold(j) * rate;
  let paid = 0;
  let payback = null;
  for (let j = 1; j <= 120 && rate > 0; j++) {
    paid += sold(j) * rate;
    if (paid >= capexQar) {
      payback = j;
      break;
    }
  }
  const startIn = Math.max(0, (fills ?? 0) - leadMonths - 1);
  const runway = Math.max(1, Math.round(fills ?? 0));
  const note = short ? `Its orders already need ${short} fibres more than it has.` : fills === 0 ? "Full on its orders: every fibre that can be sold is taken." : `Full in about ${runway} month${runway === 1 ? "" : "s"} at ${round(growth, 1)} fibres a month.`;
  return { ...pipeline, ratePerFibreMonthQar: rate, enabled3yQar: Math.round(enabled), firstYearQar: Math.round(firstYear), paybackMonths: payback, firstSaleAt: iso(now + start * MONTH), startBy: iso(now + startIn * MONTH), startNow: startIn <= 0, needed: true, note };
}

/**
 * Relief for a cable, both ways: a new 288-fibre cable blown into a free sub-duct of its route (only where one is free),
 * or a new duct route with the cable. Each with capex lines, lead time, what the cable looks like after, what the new
 * fibres earn (reliefEconomics), the pipeline riding on the route, and when to start.
 */
export function upgradeOptions(c, { net = NETWORK, ducts = null, now = Date.now(), fallbackRate = 0 } = {}) {
  const s = SEGMENTOF(net)[c.id];
  if (!s) return [];
  const d = ducts ?? ductsOf(s, net, c.fibres);
  const joints = Math.max(1, (net.closures ?? []).filter((x) => x.segment === c.id).length);
  const after = () => {
    const total = c.fibres.total + 288;
    const held = heldFor(total);
    const months = monthsToExhaustion({ total, held, committed: c.fibres.committed, monthlyNetAdds: c.growth.monthlyNetAdds });
    return { total, held, spare: Math.max(0, total - held - c.fibres.committed), utilisation: round(c.fibres.committed / total, 4), months, label: monthsLabel(months) };
  };
  const blow = cableCost(c.lengthKm, 288, joints);
  const duct = ductCost(s.points, net, c.lengthKm);
  const build = withOverheads([...duct.lines.map(({ label, qar }) => ({ label, qar })), ...cableLines(c.lengthKm, 288, joints)]);
  const main = Object.entries(duct.areas).sort((a, b) => b[1] - a[1])[0]?.[0] ?? "urban";
  const lead = (weeks) => (weeks[1] * 7) / 30.44;
  const options = [
    {
      id: "blow",
      title: "Blow a new 288-fibre cable into a spare sub-duct",
      detail: d.free ? `Uses one of the ${d.free} free sub-ducts of ${c.id}'s route (${d.config}): no trench, the existing manholes and ${joints} joint closure position${joints === 1 ? "" : "s"}.` : `${c.id}'s route has no free sub-duct (${d.occupied} of ${d.subducts} taken, one kept for an emergency overlay).`,
      feasible: d.free > 0,
      fibresAdded: 288,
      km: c.lengthKm,
      capex: blow,
      leadTime: { weeks: [6, 8], label: "6-8 weeks: manhole access, cable blowing, jointing and OTDR acceptance" },
      after: after(),
      economics: reliefEconomics(c, blow.totalQar, lead([6, 8]), { now, fallbackRate }),
    },
    {
      id: "duct",
      title: "Build a new duct route and cable",
      detail: `A new 2 × 110 mm duct along the ${c.lengthKm} km route (${Object.entries(duct.areas)
        .filter(([, v]) => v > 0)
        .map(([k, v]) => `${round(v, 1)} km of ${AREA_LABEL[k]}`)
        .join(", ")}) with a 288-fibre cable: room for more cables later.`,
      feasible: true,
      fibresAdded: 288,
      km: c.lengthKm,
      capex: build,
      leadTime: { weeks: LEAD[main], label: `${LEAD[main][0]}-${LEAD[main][1]} weeks: ${main === "rural" ? "the Ashghal permit" : "Ashghal road-opening permit and traffic management"}, civil works, then the cable` },
      after: after(),
      economics: reliefEconomics(c, build.totalQar, lead(LEAD[main]), { now, fallbackRate }),
    },
  ];
  const pick = options.find((o) => o.id === "blow" && o.feasible) ?? options[1];
  for (const o of options) o.recommended = o === pick;
  return options;
}

/** One cable with everything the planner opens it for: its duct route, its splice closures, the forecast and the upgrade options. */
export function cableDetail(model, id, { net = NETWORK } = {}) {
  const c = model.cables.find((x) => x.id === String(id ?? "").trim().toUpperCase());
  if (!c) return null;
  const s = SEGMENTOF(net)[c.id];
  const ducts = ductsOf(s, net, c.fibres);
  const closures = closuresOf(s, net, c.fibres);
  return {
    ...c,
    ducts,
    closures,
    closuresFull: closures.filter((x) => x.full).length,
    forecast: forecastOf(c.fibres, c.orders, c.plans, c.growth.monthlyNetAdds, model.now),
    upgrades: upgradeOptions(c, { net, ducts, now: model.now, fallbackRate: model.rate }),
    circuitsList: (net.circuits ?? []).filter((x) => x.path.includes(c.id) || x.protection?.includes(c.id)).map((x) => ({ id: x.id, client: x.client, type: x.type, criticality: x.criticality, role: x.path.includes(c.id) ? "main path" : "protection" })),
  };
}

/** What a list or a map needs of a cable. */
export const cableSummary = (c) => ({ id: c.id, name: c.name, from: c.from, to: c.to, fromName: c.fromName, toName: c.toName, tier: c.tier, ring: c.ring, lengthKm: c.lengthKm, status: c.status, points: c.points, fibres: c.fibres, exhaustion: c.exhaustion, growth: { monthlyNetAdds: c.growth.monthlyNetAdds, quarterPct: c.growth.quarterPct }, hot: c.hot, severity: c.severity, reasons: c.reasons, orders: c.orders.length, plans: c.plans.length, circuits: c.circuits, revenue: c.revenue });
const SEVERITY_RANK = { critical: 3, high: 2, medium: 1 };
/** Hot cables first by how bad, then the fullest. */
export const byPressure = (a, b) => (SEVERITY_RANK[b.severity] ?? 0) - (SEVERITY_RANK[a.severity] ?? 0) || b.fibres.utilisation - a.fibres.utilisation;

/** The assumptions behind the figures, in words, with the rules and rates as saved now. */
export function capacityAssumptions() {
  const r = planning();
  const c = costs();
  const qarText = (n) => Math.round(n).toLocaleString("en-US");
  // QNBN's published estimate for a blown 288-fibre cable installed, moved by the rates as customized.
  const cable = Math.round((45_000 * (installedPerKm(c) / installedPerKm(PUBLISHED_COSTS))) / 1_000) * 1_000;
  return [
    "Lit fibres are the network twin's; an order reserves its fibres on every cable of its route from feasibility until handover.",
    "Cabinet rings (R-05) take two fibres per ring of 16 cabinets and national security sub-rings (R-06) two per ring of 24; every other product two fibres per connection (P2P-1F one).",
    "Operators reserve two fibres per planned 5G site on every cable from their core central office to the hub, held for six months.",
    `${r.view.reservePct}% of every cable (at least a pair) is held for repairs and emergency restoration and is never sold.`,
    `Growth: each cable's lit fibres grow as its services did over the last ${r.growthDays} days, net of ceases.`,
    "Relief earns only once the existing cable is full: the new fibres sell at the cable's own revenue per fibre-month and growth; payback counts months of those sales.",
    `Costs are QNBN demonstration rates: QAR ${qarText(c.civilPerKm.urban)} per km of new duct in the city, ${qarText(c.civilPerKm.suburban)} in the suburbs and ${qarText(c.civilPerKm.rural)} in open country; a blown 288-fibre cable about QAR ${qarText(cable)} per km installed.`,
  ];
}

/** The capacity page: network figures, the hot list with each cable's recommended upgrade, every cable for the map. */
export function capacityOverview(model = liveCapacity(), { net = NETWORK } = {}) {
  const hot = model.cables
    .filter((c) => c.hot)
    .sort(byPressure)
    .map((c) => {
      const pick = upgradeOptions(c, { net, now: model.now, fallbackRate: model.rate }).find((o) => o.recommended);
      return { ...cableSummary(c), upgrade: pick ? { option: pick.id, title: pick.title, capexQar: pick.capex.totalQar, leadTime: pick.leadTime.label, after: pick.after, ...pick.economics } : null };
    });
  const upgrades = hot.filter((c) => c.upgrade);
  return {
    at: model.at,
    totals: { ...model.totals, upgrades: { count: upgrades.length, capexQar: sum(upgrades, (c) => c.upgrade.capexQar), enabled3yQar: sum(upgrades, (c) => c.upgrade.enabled3yQar), startNow: upgrades.filter((c) => c.upgrade.startNow).length, pipelineQar: sum(upgrades, (c) => c.upgrade.pipelineQar) } },
    hot,
    cables: model.cables.map(cableSummary),
    reservations: model.reservations.map(({ path, ...r }) => ({ ...r, cables: path })),
    assumptions: capacityAssumptions(),
    rules: model.rules ?? planning().view,
  };
}

// ---------- the live model, read at most every 15 seconds (sooner when a cable is cut or an order arrives) ----------
let cache = null;
const liveKey = () => `${networkTwin.downSegments?.().join(",") ?? ""}|${qnbn.orders({ status: "open", limit: 1 }).total}`;
/** The capacity model on the live records (cached briefly; nothing is written). */
export function liveCapacity() {
  const now = Date.now();
  const key = liveKey();
  if (cache && cache.key === key && now - cache.at < 15_000) return cache.model;
  const model = capacityModel(liveCapacityInput({ now }));
  cache = { key, at: now, model };
  return model;
}
export const siteLabel = siteName;
