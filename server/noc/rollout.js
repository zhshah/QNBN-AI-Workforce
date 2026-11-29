// Rollout and demand for QNBN's network planning manager: where the demand is (QNBN's open sales opportunities, the
// new developments being built, the operators' 5G sites still on microwave or waiting for fibre, and the data centres),
// and the fibre rollout by municipality (Doha, Al Rayyan, Al Wakrah, Al Khor, Al Daayen, Umm Salal, Al Shamal and Al
// Shahaniya): homes and buildings passed and connected from the network twin's coverage cells and their take-up, towers
// on fibre, against the rollout targets set in line with the National Broadband Plan, with a business case per area
// (capex, homes, take-up, wholesale revenue, payback). Places are real; homes, plans and costs are demonstration data.
import { NETWORK } from "../network-twin.js";
import { qnbn } from "../qnbn.js";
import { CLIENTS, H, PRODUCTS } from "../qnbn-data.js";
import { settings } from "../settings.js";
import { mapOf } from "../visuals.js";
import { areaAt, BUILD, cableLines, round, toKm, toLine, unit, withOverheads } from "./capacity.js";

const table = (list) => Object.assign(Object.create(null), Object.fromEntries(list.map((x) => [x.id, x])));
const SITE = table(NETWORK.sites);
const CLIENT = table(CLIENTS);
const sum = (list, f = (x) => x) => list.reduce((s, x, i) => s + (Number(f(x, i)) || 0), 0);
const plural = (n, word, many = `${word}s`) => `${Number(n).toLocaleString("en-US")} ${n === 1 ? word : many}`;

// ---------- the targets ----------
const pct = (key, label, value) => ({ key, label, type: "number", min: 0, max: 100, step: 0.5, default: value });
/**
 * The rollout targets, in line with the National Broadband Plan's goal of high-speed fibre within reach of every
 * household and every mobile site in Qatar (demonstration figures for this console): homes passed in the urban
 * municipalities and the rural ones, take-up, and every 5G site on fibre, by the end of 2027 as published. Admin ›
 * Processes sets them year by year; the tracker measures against the next target year that has not passed (the last one
 * once they all have).
 */
export const rolloutSettings = settings.define({
  id: "process.rollout",
  title: "Rollout targets",
  area: "Processes",
  description: "The fibre rollout's targets, year by year: homes passed in the urban and in the rural municipalities, take-up and 5G sites on fibre. The rollout tracker, the planning summary and the report measure every municipality against the next target year that has not passed.",
  editions: ["telecom"],
  read: "role",
  fields: [
    {
      key: "targets",
      label: "Targets by year",
      help: "Each row: the share to reach by the end of that year. The developments handing over by then count in that year's households.",
      type: "list",
      unique: "year",
      min: 1,
      max: 12,
      addLabel: "Add a year",
      fields: [
        { key: "year", label: "By the end of", type: "number", integer: true, min: 2020, max: 2100, default: 2027 },
        pct("urbanPct", "Homes passed, urban (%)", 95),
        pct("ruralPct", "Homes passed, rural (%)", 85),
        pct("takeupPct", "Take-up (%)", 70),
        pct("towersPct", "5G sites on fibre (%)", 100),
      ],
      default: [{ year: 2027, urbanPct: 95, ruralPct: 85, takeupPct: 70, towersPct: 100 }],
    },
    { key: "source", label: "Where the targets come from", help: "Shown with the targets on the tracker and in the report.", type: "text", max: 300, default: "Rollout targets in line with Qatar's National Broadband Plan (demonstration figures). QNBN's network covers about 95% of Qatar's area today." },
  ],
});
/** The targets that apply now: the next target year not yet passed in Doha, else the last one. */
function targetsNow(now = Date.now()) {
  const { targets, source } = rolloutSettings.get();
  const year = Number(new Date(now + 3 * H).toISOString().slice(0, 4));
  const list = [...targets].sort((a, b) => a.year - b.year);
  const t = list.find((x) => x.year >= year) ?? list.at(-1);
  return { urban: t.urbanPct / 100, rural: t.ruralPct / 100, takeup: t.takeupPct / 100, towersOnFibre: t.towersPct / 100, year: t.year, by: `end of ${t.year}`, source };
}
/** The targets as they apply now (read when used). */
export const TARGETS = Object.freeze(Object.defineProperties({}, Object.fromEntries(["urban", "rural", "takeup", "towersOnFibre", "year", "by", "source"].map((key) => [key, { enumerable: true, get: () => targetsNow()[key] }]))));
const yearOf = (rfs) => Number(/\b(\d{4})\b/.exec(String(rfs ?? ""))?.[1] ?? Infinity);
// GPON wholesale per home connected a month (tariff), mobile backhaul per site a month (first band), a drop per home connected.
const GPON_MONTH = PRODUCTS.GPON.perHome ?? 40;
const MBH_MONTH = PRODUCTS.MBH.mrc.first[0] ?? 2400;
const DROP_QAR = 950;
// A micro-trenched lead-in to a tower (per km): narrow saw-cut trench in the road or verge, no chambers.
const TRENCH = Object.freeze({ city: 165_000, rural: 115_000 });

// ---------- the municipalities ----------
/** Qatar's eight municipalities with the QNBN hubs whose coverage cells fall in them, their housing and build cost per home passed. */
export const MUNICIPALITIES = Object.freeze([
  { id: "doha", name: "Doha", kind: "urban", hubs: ["CO-WB", "CO-MS", "POP-KAT", "POP-PRL", "POP-SADD", "POP-OAP", "POP-HIA", "POP-MKH", "POP-DUH", "POP-ABH"], homesPerBuilding: 7.5, infill: 0.02, capexPerHome: 1450, housing: "towers and apartments" },
  { id: "rayyan", name: "Al Rayyan", kind: "urban", hubs: ["CO-RY", "POP-QF", "POP-GHR", "POP-IA", "POP-ANK", "POP-SR1", "POP-SR2", "POP-AS"], homesPerBuilding: 1.9, infill: 0.055, capexPerHome: 2900, housing: "villas and compounds" },
  { id: "wakrah", name: "Al Wakrah", kind: "urban", hubs: ["CO-WK", "POP-WKR", "POP-BRW", "POP-MSD", "POP-HP", "POP-SLN"], homesPerBuilding: 2.3, infill: 0.06, capexPerHome: 2700, housing: "villas, compounds and Barwa City apartments" },
  { id: "daayen", name: "Al Daayen", kind: "urban", hubs: ["CO-LS", "POP-SIM"], homesPerBuilding: 6.2, infill: 0.03, capexPerHome: 1600, housing: "Lusail towers and villas" },
  { id: "ummsalal", name: "Umm Salal", kind: "urban", hubs: ["POP-UMS", "POP-UMA"], homesPerBuilding: 1.6, infill: 0.08, capexPerHome: 3200, housing: "villas and farms" },
  { id: "khor", name: "Al Khor", kind: "rural", hubs: ["CO-KH", "POP-RL", "POP-GWR"], homesPerBuilding: 1.8, infill: 0.09, capexPerHome: 3600, housing: "town villas and Ras Laffan staff housing" },
  { id: "shamal", name: "Al Shamal", kind: "rural", hubs: ["POP-RW", "POP-FWT", "POP-ZBR"], homesPerBuilding: 1.3, infill: 0.15, capexPerHome: 5600, housing: "villages and farms" },
  { id: "shahaniya", name: "Al Shahaniya", kind: "rural", hubs: ["POP-SH", "POP-JML", "POP-DK", "POP-ZKR"], homesPerBuilding: 1.2, infill: 0.2, capexPerHome: 6400, housing: "villages, farms and camps" },
]);
const BY_HUB = Object.fromEntries(MUNICIPALITIES.flatMap((m) => m.hubs.map((h) => [h, m.id])));
const MUNI = table(MUNICIPALITIES);
/** The municipality of a coverage cell or a 5G site, by the hub that serves it (Umm Bab, south of Dukhan, is Al Rayyan's). */
export const municipalityOf = ({ hub, lat, cluster = null }) => (hub === "POP-DK" && (cluster === "Umm Bab" || (cluster === null && lat < 25.3)) ? "rayyan" : (BY_HUB[hub] ?? "rayyan"));

// ---------- the new developments (real places; homes and plots not yet passed) ----------
export const DEVELOPMENTS = Object.freeze([
  { id: "DEV-LUS-FOX", name: "Lusail · Fox Hills", municipality: "daayen", lat: 25.4285, lon: 51.4935, homes: 3600, buildings: 210, status: "Under construction", rfs: "Q3 2027", kind: "Residential" },
  { id: "DEV-LUS-ERK", name: "Lusail · Al Erkyah", municipality: "daayen", lat: 25.405, lon: 51.523, homes: 1800, buildings: 46, status: "Phase 2 under construction", rfs: "Q2 2027", kind: "Mixed use" },
  { id: "DEV-LUS-MAR", name: "Lusail · Marina District", municipality: "daayen", lat: 25.392, lon: 51.527, homes: 2400, buildings: 38, status: "Towers handing over", rfs: "Q1 2027", kind: "Mixed use" },
  { id: "DEV-LUS-WTF", name: "Lusail · Waterfront Residential", municipality: "daayen", lat: 25.381, lon: 51.522, homes: 1500, buildings: 64, status: "Under construction", rfs: "Q4 2027", kind: "Residential" },
  { id: "DEV-LUS-KHR", name: "Lusail · Al Kharayej", municipality: "daayen", lat: 25.447, lon: 51.502, homes: 2200, buildings: 120, status: "Planned", rfs: "2028", kind: "Residential" },
  { id: "DEV-SIM", name: "Simaisma Project", municipality: "daayen", lat: 25.585, lon: 51.488, homes: 1900, buildings: 340, status: "Planned", rfs: "2028", kind: "Tourism and residential" },
  { id: "DEV-MINA", name: "Old Doha Port · Mina District", municipality: "doha", lat: 25.2955, lon: 51.5445, homes: 640, buildings: 42, status: "Handing over", rfs: "Q1 2027", kind: "Mixed use" },
  { id: "DEV-WKR-S", name: "Al Wakrah · southern housing", municipality: "wakrah", lat: 25.147, lon: 51.585, homes: 2600, buildings: 1100, status: "Under construction", rfs: "Q4 2027", kind: "Residential (villas)" },
  { id: "DEV-RBF", name: "Ras Bufontas Free Zone", municipality: "wakrah", lat: 25.214, lon: 51.598, homes: 0, buildings: 85, status: "Plots handing over", rfs: "Q2 2027", kind: "Free zone", enterprise: 34 },
  { id: "DEV-UAH", name: "Umm Alhoul Free Zone", municipality: "wakrah", lat: 25.048, lon: 51.585, homes: 0, buildings: 60, status: "Phase 2 plots", rfs: "Q3 2027", kind: "Free zone", enterprise: 22 },
  { id: "DEV-EDU-N", name: "Education City · north campus", municipality: "rayyan", lat: 25.322, lon: 51.428, homes: 420, buildings: 36, status: "Under construction", rfs: "Q3 2027", kind: "Education and staff housing", enterprise: 8 },
  { id: "DEV-MUA-N", name: "Al Rayyan · Muaither North", municipality: "rayyan", lat: 25.305, lon: 51.37, homes: 1900, buildings: 980, status: "Under construction", rfs: "Q2 2027", kind: "Residential (villas)" },
  { id: "DEV-KHEESA", name: "Umm Salal · Al Kheesa villas", municipality: "ummsalal", lat: 25.448, lon: 51.418, homes: 1400, buildings: 870, status: "Under construction", rfs: "Q3 2027", kind: "Residential (villas)" },
  { id: "DEV-KHOR-N", name: "Al Khor · north housing", municipality: "khor", lat: 25.695, lon: 51.478, homes: 1100, buildings: 600, status: "Planned", rfs: "2028", kind: "Residential" },
  { id: "DEV-SHAMAL", name: "Madinat ash Shamal · expansion", municipality: "shamal", lat: 26.118, lon: 51.218, homes: 700, buildings: 520, status: "Planned", rfs: "2028", kind: "Residential" },
  { id: "DEV-DUKHAN", name: "Dukhan · new staff housing", municipality: "shahaniya", lat: 25.428, lon: 50.795, homes: 650, buildings: 410, status: "Under construction", rfs: "Q4 2027", kind: "Residential" },
  { id: "DEV-SHAH", name: "Al Shahaniya · farms and villages", municipality: "shahaniya", lat: 25.395, lon: 51.205, homes: 480, buildings: 400, status: "Planned", rfs: "2028", kind: "Rural homes" },
]);
// The data centres and their demand for new feeders (fibres).
export const DATA_CENTRES = Object.freeze([
  { id: "DC-DS", name: "Doha South data-centre campus · new halls", lat: SITE["DC-DS"].lat, lon: SITE["DC-DS"].lon, fibres: 576, status: "Hall 3 fit-out", existing: true },
  { id: "DC-QSTP", name: "QSTP data centre · phase 2", lat: SITE["DC-QSTP"].lat, lon: SITE["DC-QSTP"].lon, fibres: 288, status: "Design", existing: true },
  { id: "DCP-RBF", name: "Ras Bufontas · data-centre plot", lat: 25.209, lon: 51.606, fibres: 576, status: "Plot allocated", existing: false },
  { id: "DCP-UAH", name: "Umm Alhoul · edge data-centre plot", lat: 25.041, lon: 51.592, fibres: 288, status: "Planned", existing: false },
]);

// ---------- the static picture: where the cables are ----------
let geo = null;
function geometry() {
  if (geo) return geo;
  const lines = NETWORK.segments.map((s) => ({ id: s.id, line: s.points.map(toKm) }));
  const nearestCable = (lat, lon) => {
    const p = toKm([lat, lon]);
    let best = { id: null, km: Infinity };
    for (const l of lines) {
      const d = toLine(p, l.line);
      if (d < best.km) best = { id: l.id, km: d };
    }
    return { id: best.id, km: round(best.km, 2) };
  };
  const qnbnSites = NETWORK.sites.filter((s) => s.kind === "co" || s.kind === "pop");
  const nearestSite = (lat, lon) => {
    const p = toKm([lat, lon]);
    return qnbnSites.map((s) => ({ s, d: Math.hypot(...toKm([s.lat, s.lon]).map((v, i) => v - p[i])) })).sort((a, b) => a.d - b.d)[0];
  };
  const cells = NETWORK.cells.map((c) => ({ ...c, municipality: municipalityOf(c), cable: nearestCable(c.lat, c.lon) }));
  geo = { nearestCable, nearestSite, cells };
  return geo;
}

/** A feeder from the nearest cable: its length (road factor 1.3, at least 300 m), area and capex. */
function feederOf(lat, lon, fibres = 96) {
  const { nearestCable, nearestSite } = geometry();
  const cable = nearestCable(lat, lon);
  const site = nearestSite(lat, lon);
  const km = round(Math.max(0.3, cable.km * 1.3), 2);
  const area = areaAt([lat, lon]);
  const capex = withOverheads([{ label: `Feeder duct, ${km} km`, qar: km * BUILD.civilPerKm[area] }, ...cableLines(km, fibres, Math.max(1, Math.round(km / 1.5)))]);
  return { cable: cable.id, cableKm: cable.km, km, area, site: site?.s.id ?? null, siteName: site?.s.name ?? null, siteKm: round(site?.d ?? 0, 1), capexQar: capex.totalQar };
}

// ---------- the model ----------
/**
 * Rollout and demand. `input`: the live records (pending services, open opportunities) or a test's fixture. Every
 * figure is derived from the network twin's coverage cells and 5G sites; nothing is written.
 */
export function rolloutModel({ pending = [], opportunities = [] } = {}) {
  const { cells } = geometry();
  const t = targetsNow();
  const awaiting = new Set(pending.filter((s) => s.product === "MBH" && s.cell).map((s) => s.cell));
  const towerState = (c) => (c.circuit || c.cable.km < 1.5 ? (awaiting.has(c.id) ? "awaiting" : "fibre") : awaiting.has(c.id) ? "awaiting" : "microwave");
  const devs = DEVELOPMENTS.map((d) => {
    const feeder = feederOf(d.lat, d.lon, d.homes > 2000 ? 288 : 96);
    return { ...d, municipalityName: MUNI[d.municipality].name, feeder };
  });
  const rows = MUNICIPALITIES.map((m) => {
    const hexes = NETWORK.hexes.filter((h) => municipalityOf(h) === m.id);
    const passed = sum(hexes, (h) => h.homes);
    const connected = Math.round(sum(hexes, (h) => (h.homes * h.takeup) / 100));
    const myDevs = devs.filter((d) => d.municipality === m.id);
    const devHomes = sum(myDevs, (d) => d.homes);
    const devHomes2027 = sum(myDevs.filter((d) => yearOf(d.rfs) <= t.year), (d) => d.homes);
    // Today's households: those passed and the ones not yet passed between them (farms, camps, scattered villas). The
    // developments are tomorrow's: the picture at the target year adds the homes handed over by then (the keys keep
    // "2027", the year as published).
    const infill = Math.round((passed * m.infill) / (1 - m.infill));
    const households = passed + infill;
    const households2027 = households + devHomes2027;
    const coverage = households ? round(passed / households, 4) : 0;
    const coverage2027 = households2027 ? round(passed / households2027, 4) : 0;
    const takeup = passed ? round(connected / passed, 4) : 0;
    const target = t[m.kind];
    const gapHomes = Math.max(0, Math.ceil(target * households - passed));
    const toPass2027 = Math.max(0, Math.ceil(target * households2027 - passed));
    const myCells = cells.filter((c) => c.municipality === m.id);
    const towers = { total: myCells.length, fibre: myCells.filter((c) => towerState(c) === "fibre").length, awaiting: myCells.filter((c) => towerState(c) === "awaiting").length, microwave: myCells.filter((c) => towerState(c) === "microwave").length };
    // The business case: pass every home not yet passed (the infill and the developments) and connect them at today's
    // take-up; link the free zones' enterprises; bring the towers on microwave onto fibre with micro-trenched lead-ins.
    const homes = infill + devHomes;
    const linked = Math.round(homes * takeup);
    const feederQar = sum(myDevs, (d) => d.feeder.capexQar);
    const homesCapex = homes * m.capexPerHome + linked * DROP_QAR + feederQar;
    const homesRevenue = linked * GPON_MONTH * 12;
    const enterprise = sum(myDevs, (d) => d.enterprise ?? 0);
    const enterpriseRevenue = enterprise * (PRODUCTS["P2P-2"].mrc.first[0] ?? 8500) * 12;
    const microwave = myCells.filter((c) => towerState(c) === "microwave");
    const towerCapex = sum(microwave, (c) => {
      const km = Math.max(0.3, c.cable.km * 1.3);
      return withOverheads([{ label: "Micro-trenched lead-in", qar: km * (areaAt([c.lat, c.lon]) === "rural" ? TRENCH.rural : TRENCH.city) }, ...cableLines(km, 48, 1)]).totalQar;
    });
    const towerRevenue = sum(microwave, (c) => (/Shared/.test(c.operator) ? 2 : 1) * MBH_MONTH * 12);
    const capexQar = Math.round(homesCapex + towerCapex);
    const revenueQar = homesRevenue + enterpriseRevenue + towerRevenue;
    const years = (capex, revenue) => (revenue > 0 ? round(capex / revenue, 1) : null);
    const payback = years(capexQar, revenueQar);
    const verdict = payback === null ? "No revenue" : payback <= 7 ? "Commercial" : payback <= 12 ? "Long payback" : m.kind === "rural" ? "Needs the rural programme" : "Phase it with the developments";
    return {
      id: m.id,
      name: m.name,
      kind: m.kind,
      housing: m.housing,
      target,
      households,
      households2027,
      passed,
      connected,
      unpassed: infill,
      infill,
      developmentHomes: devHomes,
      developmentHomes2027: devHomes2027,
      developments: myDevs.length,
      buildings: { total: Math.round(households / m.homesPerBuilding), passed: Math.round(passed / m.homesPerBuilding), connected: Math.round(connected / m.homesPerBuilding), developments: sum(myDevs, (d) => d.buildings) },
      coverage,
      coverage2027,
      takeup,
      gapHomes,
      toPass2027,
      status: gapHomes === 0 ? "met" : target - coverage <= 0.02 ? "on-track" : "behind",
      towers,
      case: {
        homes,
        capexQar,
        lines: [
          { label: `Pass ${homes.toLocaleString("en-US")} homes at QAR ${m.capexPerHome.toLocaleString("en-US")} each (${m.housing})`, qar: homes * m.capexPerHome },
          { label: `Drops for ${linked.toLocaleString("en-US")} homes connected at ${Math.round(takeup * 100)}% take-up`, qar: linked * DROP_QAR },
          ...(feederQar ? [{ label: `Feeders to ${plural(myDevs.length, "development")}`, qar: feederQar }] : []),
          ...(towerCapex ? [{ label: `Micro-trenched lead-ins to ${plural(microwave.length, "tower")} on microwave`, qar: towerCapex }] : []),
        ],
        takeupPct: round(takeup * 100, 1),
        revenueQar,
        revenue: { homesQar: homesRevenue, enterpriseQar: enterpriseRevenue, towersQar: towerRevenue },
        parts: {
          homes: { homes, connected: linked, capexQar: Math.round(homesCapex), revenueQar: homesRevenue + enterpriseRevenue, paybackYears: years(homesCapex, homesRevenue + enterpriseRevenue) },
          towers: { towers: microwave.length, capexQar: Math.round(towerCapex), revenueQar: towerRevenue, paybackYears: years(towerCapex, towerRevenue) },
        },
        paybackYears: payback,
        verdict,
      },
    };
  });
  const sumOf = (key) => sum(rows, (r) => r[key]);
  const households = sumOf("households");
  const households2027 = sumOf("households2027");
  const target = households ? round(sum(rows, (r) => r.target * r.households) / households, 4) : 0;
  const towers = { total: sum(rows, (r) => r.towers.total), fibre: sum(rows, (r) => r.towers.fibre), awaiting: sum(rows, (r) => r.towers.awaiting), microwave: sum(rows, (r) => r.towers.microwave) };
  const open = opportunities.filter((o) => !["Won", "Lost"].includes(o.stage));
  const opps = open.map((o, i) => {
    const client = CLIENT[o.client];
    const site = SITE[client?.sites?.find((s) => SITE[s]) ?? ""] ?? SITE["CO-WB"];
    const a = unit(`opp:${o.id}`) * 2 * Math.PI;
    const r = 0.4 + unit(`opp:${o.id}`, 1) * 0.9;
    return { id: o.id, client: o.client, clientName: client?.name ?? o.client, title: o.title, product: o.product, connections: o.connections, stage: o.stage, probability: o.probability, valueQar: o.value ?? 0, weightedQar: Math.round((o.value ?? 0) * (o.probability ?? 0)), closeAt: o.closeAt, site: site.id, siteName: site.name, lat: round(site.lat + (r * Math.sin(a)) / 110.574, 5), lon: round(site.lon + (r * Math.cos(a)) / 100.6, 5), order: i };
  });
  const noFibre = cells
    .filter((c) => towerState(c) !== "fibre")
    .map((c) => ({ id: c.id, operator: c.operator, tech: c.tech, cluster: c.cluster, hub: c.hub, hubName: SITE[c.hub]?.name ?? c.hub, municipality: c.municipality, lat: c.lat, lon: c.lon, state: towerState(c), cableKm: c.cable.km, cable: c.cable.id }))
    .sort((a, b) => (a.state === b.state ? b.cableKm - a.cableKm : a.state === "awaiting" ? -1 : 1));
  const dcs = DATA_CENTRES.map((d) => ({ ...d, feeder: d.existing ? null : feederOf(d.lat, d.lon, 288) }));
  const national = {
    households,
    households2027,
    passed: sumOf("passed"),
    connected: sumOf("connected"),
    unpassed: sumOf("unpassed"),
    developmentHomes: sumOf("developmentHomes"),
    buildings: { total: sum(rows, (r) => r.buildings.total), passed: sum(rows, (r) => r.buildings.passed), connected: sum(rows, (r) => r.buildings.connected), developments: sum(rows, (r) => r.buildings.developments) },
    coverage: households ? round(sumOf("passed") / households, 4) : 0,
    coverage2027: households2027 ? round(sumOf("passed") / households2027, 4) : 0,
    takeup: sumOf("passed") ? round(sumOf("connected") / sumOf("passed"), 4) : 0,
    target,
    gapHomes: sum(rows, (r) => r.gapHomes),
    toPass2027: sum(rows, (r) => r.toPass2027),
    behind: rows.filter((r) => r.status === "behind").length,
    met: rows.filter((r) => r.status === "met").length,
    towers,
    capexQar: sum(rows, (r) => r.case.capexQar),
    revenueQar: sum(rows, (r) => r.case.revenueQar),
  };
  return {
    at: new Date().toISOString(),
    targets: t,
    national,
    municipalities: rows,
    demand: {
      developments: devs,
      opportunities: opps,
      towers: noFibre,
      dataCentres: dcs,
      totals: { developments: devs.length, homes: sum(devs, (d) => d.homes), buildings: sum(devs, (d) => d.buildings), opportunities: opps.length, pipelineQar: sum(opps, (o) => o.valueQar), weightedQar: sum(opps, (o) => o.weightedQar), towersOnMicrowave: towers.microwave, towersAwaiting: towers.awaiting, dataCentreFibres: sum(dcs, (d) => d.fibres) },
    },
    assumptions: [
      "Homes passed: the network twin's fibre-coverage cells (1.5 km hexagons) and the homes each passes; connected: each cell's take-up.",
      `Today's households: those passed and the infill not yet passed (farms, camps, scattered villas, estimated per municipality). The new developments are added at end-${t.year} when they hand over by then.`,
      `Business case: pass every home not yet passed at the municipality's cost per home, a drop for each home connected (QAR ${DROP_QAR}), today's take-up, GPON wholesale at QAR ${GPON_MONTH} a home a month, enterprise links in the free zones at the R-02 first band, and QAR ${MBH_MONTH.toLocaleString("en-US")} a month per operator for a tower brought off microwave with a micro-trenched lead-in.`,
      "A tower is on microwave when no QNBN cable runs within 1.5 km of it and no named backhaul circuit carries it; awaiting fibre when its backhaul order is in flight.",
    ],
  };
}

/** The demand map: developments (sized by homes), opportunities, towers without fibre and data centres, over the cables. */
export function demandMap(model, { title = "Demand: developments, opportunities and towers without fibre", focus = null } = {}) {
  const devs = model.demand.developments.filter((d) => !focus || d.municipality === focus);
  const towers = model.demand.towers.filter((t) => !focus || t.municipality === focus);
  const points = [
    ...devs.map((d) => ({ id: d.id, lat: d.lat, lon: d.lon, kind: "site", tone: "ai", label: d.name, detail: `${d.homes ? `${d.homes.toLocaleString("en-US")} homes · ` : ""}${d.buildings.toLocaleString("en-US")} buildings · ${d.status} · ready ${d.rfs}` })),
    ...model.demand.dataCentres.filter((d) => !focus).map((d) => ({ id: d.id, lat: d.lat, lon: d.lon, kind: "site", tone: "ok", label: d.name, detail: `${d.fibres} fibres of new feeders · ${d.status}` })),
    ...towers.slice(0, 30).map((t) => ({ id: t.id, lat: t.lat, lon: t.lon, kind: "cell", tone: t.state === "awaiting" ? "warn" : "risk", label: t.id, detail: `${t.operator} ${t.tech} · ${t.state === "awaiting" ? "fibre order in flight" : `on microwave, ${t.cableKm} km from ${t.cable}`}` })),
    ...model.demand.opportunities.filter(() => !focus).slice(0, 20).map((o) => ({ id: o.id, lat: o.lat, lon: o.lon, kind: "permit", tone: "info", label: o.id, detail: `${o.title} · ${o.stage} · QAR ${o.valueQar.toLocaleString("en-US")}` })),
  ];
  const lats = points.map((p) => p.lat);
  const lons = points.map((p) => p.lon);
  const bbox = focus && points.length ? [Math.min(...lons) - 0.05, Math.min(...lats) - 0.04, Math.max(...lons) + 0.05, Math.max(...lats) + 0.04] : [50.7, 24.45, 51.72, 26.2];
  return mapOf(title, {
    bbox,
    points,
    rings: devs.filter((d) => d.homes >= 1000).map((d) => ({ lat: d.lat, lon: d.lon, km: round(0.4 + Math.sqrt(d.homes) / 60, 2), tone: "ai" })),
    legend: [{ tone: "ai", label: "New development", kind: "site" }, { tone: "ok", label: "Data centre", kind: "site" }, { tone: "risk", label: "Tower on microwave", kind: "cell" }, { tone: "warn", label: "Tower awaiting fibre", kind: "cell" }, { tone: "info", label: "Sales opportunity", kind: "permit" }],
    open: "network",
  });
}

// ---------- live ----------
let cache = null;
settings.on("change", ({ id }) => {
  if (id === "process.rollout" || id === "process.planning.costs") cache = null;
});
/** Rollout and demand on the live records (cached for a minute). */
export function liveRollout() {
  const now = Date.now();
  const key = `${qnbn.services({ status: "pending", limit: 1 }).total}`;
  if (cache && cache.key === key && now - cache.at < 60_000) return cache.model;
  const pending = qnbn.services({ status: "pending", limit: 100_000 }).items;
  const opportunities = CLIENTS.flatMap((c) => qnbn.client(c.id)?.opportunities ?? []);
  const model = rolloutModel({ pending, opportunities });
  cache = { key, at: now, model };
  return model;
}
