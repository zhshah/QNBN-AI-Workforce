// The connection designer (Network planning → Connection designer): a new dark-fibre connection, from the route on the
// map to activation. For each end (a QNBN site, one of Qatar's landmark buildings, districts and industrial sites, or a
// point) it finds the nearest access point with spare fibres on the live network twin (a central office or POP, a splice
// closure, or a new joint on the nearest cable), the lead-in to build (straight line × 1.3 for the roads, its road
// crossings, manholes and trenchless bores) and the permits it needs (Ashghal, Kahramaa, Baladiya, the building owner,
// the zone authorities). Then the main route over the cables that are up and have spare fibres, a diverse route that
// shares no cable or site with it (with a second building entry), the loss budget against QNBN's acceptance rule with the
// optic to plan for, the bill of quantities and capex, the price at QNBN's published tariffs (the diverse route as a
// second connection) and the lead time against R5. Designs are kept as QNBN-branded proposals (data/noc-connections.json)
// and become orders in QNBN's records with one click, with Reem's delivery mission (Ashghal and Gulf FiberWorks over A2A).
// Places are real; spare fibres, framework rates and figures are demonstration data.
import { EventEmitter } from "node:events";
import { NETWORK, networkRoute, networkTwin } from "../network-twin.js";
import { onLand } from "../network-geo.js";
import { qnbn } from "../qnbn.js";
import { addWorkingDays, CLIENTS, creditBands, dohaDay, km as haversine, lateSupplyRange, percentText, PRODUCTS, round, SLA, workingWeek } from "../qnbn-data.js";
import { readJson, writeQueue } from "../store.js";
import { mapOf } from "../visuals.js";
import { frame } from "../visuals-network.js";
import { nocFile } from "./files.js";

const MAX_DESIGNS = 60;
const SEQ0 = 1000;
/** Roads are not straight: a lead-in runs about 1.3 times the straight line. */
export const ROAD_FACTOR = 1.3;
/** A lead-in this short is a drop cable through QNBN's own duct: the end is on the network (no road works). */
export const ON_NET_LEAD_KM = 0.35;
const MAX_LEAD_KM = 15;
const HDD_M = 60;
const DESIGN_MARGIN_DB = 2;
const ACCESS_KINDS = new Set(["co", "pop", "dc", "landing"]);
export const DESIGNABLE = ["P2P-2", "P2P-1F", "CO-CO", "MBH", "C2C-2", "C2NSE"];
const CABLE_COUNTS = [24, 48, 96, 144, 288];
// QNBN's acceptance rule (the tariffs' acceptance test) and typical values for the expected loss.
export const ACCEPTANCE = { connectorDb: 0.3, perKmDb: 0.7, wavelengths: [1310, 1550], text: "under 0.3 dB per connector plus 0.7 dB/km, at 1310 and 1550 nm" };
const FIBRE_DB = { 1310: 0.35, 1550: 0.22 };
const SPLICE_DB = 0.05;
const CONNECTOR_DB = 0.25;
// The optics a client lights a dark fibre with (QNBN rents the fibre; the client runs the equipment).
export const OPTICS = [
  { id: "10G-LR", name: "10GBASE-LR", nm: 1310, reachKm: 10, budgetDb: 6 },
  { id: "10G-ER", name: "10GBASE-ER", nm: 1550, reachKm: 40, budgetDb: 15 },
  { id: "10G-ZR", name: "10GBASE-ZR", nm: 1550, reachKm: 80, budgetDb: 24 },
];
// QNBN's framework rates for planned works (demonstration figures, QAR).
export const RATES = {
  survey: 4_500,
  trenchUrban: 380,
  trenchRural: 210,
  hdd: 42_000,
  openCut: 6_500,
  manhole: 8_500,
  cable: { 24: 9, 48: 12, 96: 17, 144: 22, 288: 34 },
  blowing: 4,
  closure: 3_200,
  reentry: 900,
  splice: 85,
  odfPort: 140,
  otdr: 120,
  traffic: 2_800,
  management: 0.08,
};
// Kahramaa's power and water stations: digging near them needs Kahramaa's no-objection first. [name, lat, lon, radius km]
const POWER = [
  ["Ras Abu Fontas power and water stations", 25.205, 51.615, 2.2],
  ["Umm Al Houl power station (Facility D)", 25.06, 51.6, 2],
  ["Mesaieed power station", 24.985, 51.575, 2],
  ["Ras Laffan power and water stations", 25.915, 51.585, 3],
];
// Areas with their own authority for works: [zone, name, lat, lon, radius km]
const ZONE_AREAS = [
  ["industrial", "Ras Laffan Industrial City", 25.905, 51.555, 7],
  ["industrial", "Mesaieed Industrial City", 24.99, 51.555, 5],
  ["airport", "Hamad International Airport", 25.262, 51.612, 3],
  ["port", "Hamad Port", 25.012, 51.612, 2.5],
  ["free-zone", "Ras Bufontas Free Zone", 25.219, 51.59, 1.6],
  ["free-zone", "Umm Alhoul Free Zone", 25.041, 51.595, 2],
];
export const ZONES = {
  airport: { authority: "Hamad International Airport (MATAR)", permit: "Airport works permit (landside and airside access)", days: 10 },
  port: { authority: "Mwani Qatar", permit: "Port works permit and gate passes", days: 8 },
  "free-zone": { authority: "Qatar Free Zones Authority (QFZA)", permit: "Works permit inside the free zone", days: 7 },
  industrial: { authority: "QatarEnergy (industrial city)", permit: "Industrial city work permit and site induction", days: 15 },
};

// ---------- small helpers ----------
const fail = (status, message) => Object.assign(new Error(message), { status });
const clip = (text, max) => {
  const flat = String(text ?? "").replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
};
const lower = (text) => String(text ?? "").toLowerCase().trim();
const table = (entries) => Object.assign(Object.create(null), Object.fromEntries(entries));
const qar = (n) => `QAR ${Math.round(n ?? 0).toLocaleString("en-US")}`;
const plural = (n, word, many = `${word}s`) => `${Number(n).toLocaleString("en-US")} ${n === 1 ? word : many}`;
const toRad = (d) => (d * Math.PI) / 180;
const metres = (km) => Math.round(km * 1000);
const distanceText = (km) => (km < 1 ? `${metres(km)} m` : `${round(km, 1)} km`);
const dayText = (ms) => new Date(ms).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Qatar" });

export const SITE = table(NETWORK.sites.map((s) => [s.id, s]));
export const SEGMENT = table(NETWORK.segments.map((s) => [s.id, s]));
const CLIENT = table(CLIENTS.map((c) => [c.id, c]));
const CLOSURES_ON = table(NETWORK.segments.map((s) => [s.id, NETWORK.closures.filter((c) => c.segment === s.id).sort((a, b) => a.km - b.km)]));

// ---------- geometry ----------
function polylineKm(points) {
  let sum = 0;
  for (let i = 1; i < points.length; i++) sum += haversine(points[i - 1], points[i]);
  return sum;
}
/** Each cable's length along its drawn route (the closures' and the permits' kilometres are measured the same way). */
const LENGTH = table(NETWORK.segments.map((s) => [s.id, polylineKm(s.points)]));

/** The nearest point of a polyline to `p`: its distance (km), how far along the line it is (km) and the point. */
export function nearestOn(p, points) {
  let best = null;
  let walked = 0;
  const kx = 111.32 * Math.cos(toRad(p[0]));
  const ky = 110.574;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1];
    const b = points[i];
    const leg = haversine(a, b);
    const ax = (a[1] - p[1]) * kx;
    const ay = (a[0] - p[0]) * ky;
    const dx = (b[1] - p[1]) * kx - ax;
    const dy = (b[0] - p[0]) * ky - ay;
    const len2 = dx * dx + dy * dy;
    const t = len2 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len2)) : 0;
    const d = Math.hypot(ax + dx * t, ay + dy * t);
    if (!best || d < best.km) best = { km: d, at: walked + leg * t, point: [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t] };
    walked += leg;
  }
  return best;
}

/** The nearest point of a polyline to `p` that passes `ok` (the line walked every 50 m), or null. */
function nearestClear(p, points, ok, stepKm = 0.05) {
  const exact = nearestOn(p, points);
  if (!exact || exact.km > MAX_LEAD_KM || ok(exact.point)) return exact;
  let best = null;
  let walked = 0;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1];
    const b = points[i];
    const leg = haversine(a, b);
    const n = Math.max(1, Math.ceil(leg / stepKm));
    for (let k = 0; k <= n; k++) {
      const q = [a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n];
      if (!ok(q)) continue;
      const d = haversine(p, q);
      if (!best || d < best.km) best = { km: d, at: walked + (leg * k) / n, point: q };
    }
    walked += leg;
  }
  return best;
}

function pointAt(points, at) {
  let left = Math.max(0, at);
  for (let i = 1; i < points.length; i++) {
    const leg = haversine(points[i - 1], points[i]);
    if (left <= leg || i === points.length - 1) {
      const t = leg ? Math.min(1, left / leg) : 0;
      return [points[i - 1][0] + (points[i][0] - points[i - 1][0]) * t, points[i - 1][1] + (points[i][1] - points[i - 1][1]) * t];
    }
    left -= leg;
  }
  return points.at(-1);
}

/** The part of a polyline between two distances along it, drawn from `from` to `to`. */
export function slice(points, from, to) {
  const lo = Math.min(from, to);
  const hi = Math.max(from, to);
  const inside = [];
  let walked = 0;
  for (let i = 0; i < points.length; i++) {
    if (i) walked += haversine(points[i - 1], points[i]);
    if (walked > lo + 1e-6 && walked < hi - 1e-6) inside.push(points[i]);
  }
  const out = [pointAt(points, lo), ...inside, pointAt(points, hi)];
  return from <= to ? out : out.reverse();
}

/** Lines joined end to end, without repeating the point where one ends and the next starts. */
function join(...lines) {
  const out = [];
  for (const line of lines) for (const p of line ?? []) if (!out.length || Math.abs(out.at(-1)[0] - p[0]) > 1e-7 || Math.abs(out.at(-1)[1] - p[1]) > 1e-7) out.push(p);
  return out;
}
const fivePlaces = (points) => points.map(([lat, lon]) => [round(lat, 5), round(lon, 5)]);

// ---------- the places: QNBN's sites and ~40 real buildings, districts and industrial sites ----------
// [id, name, area, kind, lat, lon, ready for service (QNBN's fibre already in the building), municipality, zone]
const PLACE_ROWS = [
  ["PL-DOHA-TOWER", "Doha Tower (Burj Doha)", "West Bay", "office tower", 25.3203, 51.5294, true, "Doha"],
  ["PL-TORNADO-TOWER", "Tornado Tower", "West Bay", "office tower", 25.3192, 51.5304, true, "Doha"],
  ["PL-ALBIDDA-TOWER", "Al Bidda Tower", "West Bay", "office tower", 25.3247, 51.5293, true, "Doha"],
  ["PL-CITY-CENTER", "City Center Doha", "West Bay", "retail and offices", 25.3256, 51.5286, true, "Doha"],
  ["PL-SHERATON", "Sheraton Grand Doha Resort", "West Bay", "hotel", 25.3178, 51.5354, false, "Doha"],
  ["PL-MOFA", "Ministry of Foreign Affairs", "Al Dafna", "government", 25.3246, 51.518, true, "Doha"],
  ["PL-AMIRI-DIWAN", "Amiri Diwan", "Doha Corniche", "government", 25.2915, 51.5345, true, "Doha"],
  ["PL-MIA", "Museum of Islamic Art", "Doha Corniche", "culture", 25.2935, 51.5395, true, "Doha"],
  ["PL-NMOQ", "National Museum of Qatar", "Doha Corniche", "culture", 25.2876, 51.5487, true, "Doha"],
  ["PL-SOUQ-WAQIF", "Souq Waqif", "Old Doha", "heritage and retail", 25.2867, 51.5333, false, "Doha"],
  ["PL-MSHEIREB-MUSEUMS", "Msheireb Museums", "Msheireb Downtown Doha", "culture", 25.2871, 51.5268, true, "Doha"],
  ["PL-BARAHAT-MSHEIREB", "Barahat Msheireb", "Msheireb Downtown Doha", "mixed use", 25.2862, 51.5236, true, "Doha"],
  ["PL-LUSAIL-MARINA", "Katara Towers, Lusail Marina", "Lusail", "hotel towers", 25.382, 51.526, false, "Al Daayen"],
  ["PL-LUSAIL-BOULEVARD", "Lusail Boulevard (Al Saad Plaza)", "Lusail", "mixed use", 25.4005, 51.512, false, "Al Daayen"],
  ["PL-LUSAIL-QEC", "Qatar Energy City", "Lusail", "offices", 25.4125, 51.5085, false, "Al Daayen"],
  ["PL-AL-KHEESA", "Al Kheesa", "Al Daayen", "residential district", 25.44, 51.465, false, "Al Daayen"],
  ["PL-PORTO-ARABIA", "Porto Arabia, The Pearl-Qatar", "The Pearl", "residential towers", 25.37, 51.5508, true, "Doha"],
  ["PL-QANAT-QUARTIER", "Qanat Quartier, The Pearl-Qatar", "The Pearl", "residential", 25.364, 51.548, false, "Doha"],
  ["PL-KATARA", "Katara Cultural Village", "Katara", "culture", 25.359, 51.5258, true, "Doha"],
  ["PL-QU", "Qatar University", "Al Tarfa", "education", 25.3754, 51.49, true, "Doha"],
  ["PL-QF-HQ", "Qatar Foundation headquarters", "Education City", "education", 25.317, 51.437, true, "Al Rayyan"],
  ["PL-QNL", "Qatar National Library", "Education City", "education", 25.3157, 51.4439, true, "Al Rayyan"],
  ["PL-QNCC", "Qatar National Convention Centre (QNCC)", "Education City", "venue", 25.3209, 51.4397, true, "Al Rayyan"],
  ["PL-SIDRA", "Sidra Medicine", "Education City", "health", 25.312, 51.4387, true, "Al Rayyan"],
  ["PL-VODAFONE-HQ", "Vodafone Qatar headquarters (QSTP)", "Qatar Science & Technology Park", "offices", 25.3262, 51.436, true, "Al Rayyan"],
  ["PL-ASPIRE-TOWER", "Aspire Tower (The Torch)", "Aspire Zone", "hotel tower", 25.2631, 51.4466, true, "Al Rayyan"],
  ["PL-VILLAGGIO", "Villaggio Mall", "Aspire Zone", "retail", 25.2601, 51.4434, false, "Al Rayyan"],
  ["PL-JBH-STADIUM", "Jassim Bin Hamad Stadium", "Al Sadd", "venue", 25.2678, 51.4838, false, "Doha"],
  ["PL-MALL-OF-QATAR", "Mall of Qatar", "Al Rayyan", "retail", 25.3245, 51.3489, false, "Al Rayyan"],
  ["PL-DFC", "Doha Festival City", "Umm Salal", "retail", 25.3602, 51.4391, false, "Umm Salal"],
  ["PL-WAKRA-HOSPITAL", "Al Wakra Hospital (HMC)", "Al Wakrah", "health", 25.184, 51.5995, true, "Al Wakrah"],
  ["PL-KHOR-HOSPITAL", "Al Khor Hospital (HMC)", "Al Khor", "health", 25.6777, 51.4975, true, "Al Khor & Al Thakhira"],
  ["PL-HIA-TERMINAL", "Hamad International Airport passenger terminal", "Hamad International Airport", "airport", 25.2609, 51.6136, true, "Doha", "airport"],
  ["PL-RAS-BUFONTAS", "Ras Bufontas Free Zone", "Ras Bufontas", "free zone", 25.219, 51.59, false, "Al Wakrah", "free-zone"],
  ["PL-RAF-POWER", "Ras Abu Fontas power and water stations", "Ras Abu Fontas", "utility", 25.205, 51.615, true, "Al Wakrah"],
  ["PL-HAMAD-PORT-CT", "Hamad Port container terminal (QTerminals)", "Hamad Port", "port", 25.016, 51.607, true, "Al Wakrah", "port"],
  ["PL-UMM-ALHOUL", "Umm Alhoul Free Zone", "Umm Alhoul", "free zone", 25.041, 51.595, false, "Al Wakrah", "free-zone"],
  ["PL-QAFCO", "QAFCO fertiliser complex", "Mesaieed Industrial City", "industrial", 24.9978, 51.5612, false, "Al Wakrah", "industrial"],
  ["PL-RL-NFE", "North Field East LNG site", "Ras Laffan Industrial City", "industrial", 25.897, 51.561, false, "Al Khor & Al Thakhira", "industrial"],
  ["PL-DC-DOHA-SOUTH", "Doha South data-centre campus, Hall C", "Doha South", "data centre", 25.2105, 51.4545, true, "Al Rayyan"],
  ["PL-INDUSTRIAL-AREA", "Industrial Area, Street 33", "Industrial Area", "industrial", 25.193, 51.442, false, "Al Rayyan"],
  ["PL-WAKRAH-SOUQ", "Al Wakrah Souq", "Al Wakrah", "heritage and retail", 25.168, 51.6045, false, "Al Wakrah"],
  ["PL-KHOR-MALL", "Al Khor Mall", "Al Khor", "retail", 25.688, 51.502, false, "Al Khor & Al Thakhira"],
];
export const PLACES = PLACE_ROWS.map(([id, name, area, kind, lat, lon, rfs, municipality, zone = null]) => ({ id, name, area, kind, lat, lon, rfs, municipality, zone }));
const PLACE = table(PLACES.map((p) => [p.id, p]));

/** The municipality a point is in (rough boundaries: for the Baladiya permit's name). */
export function municipalityOf(lat, lon) {
  if (lat >= 25.97) return "Al Shamal";
  if (lon < 51.3) return lat < 25.2 ? "Al Rayyan" : "Al Shahaniya";
  if (lat >= 25.58) return "Al Khor & Al Thakhira";
  if (lat >= 25.385) return lon >= 51.43 ? "Al Daayen" : "Umm Salal";
  if (lat < 25.2 && lon >= 51.47) return "Al Wakrah";
  return lon < 51.47 ? "Al Rayyan" : "Doha";
}
/** The zone with its own works authority a point is in (an industrial city, the airport, the port, a free zone), or null. */
export function zoneOf(lat, lon) {
  return ZONE_AREAS.find(([, , zl, zo, r]) => haversine([lat, lon], [zl, zo]) <= r)?.[0] ?? null;
}
const zoneName = (lat, lon) => ZONE_AREAS.find(([, , zl, zo, r]) => haversine([lat, lon], [zl, zo]) <= r)?.[1] ?? null;

/** How many homes the fibre-to-the-home cell at a point passes: the twin's measure of a built-up area. */
function homesAt(lat, lon) {
  let best = null;
  let bestKm = Infinity;
  const kx = 111.32 * Math.cos(toRad(lat));
  for (const h of NETWORK.hexes) {
    const dy = (h.lat - lat) * 110.574;
    if (Math.abs(dy) > 2) continue;
    const d = Math.hypot(dy, (h.lon - lon) * kx);
    if (d < bestKm) [best, bestKm] = [h, d];
  }
  return best && bestKm < 1.8 ? best.homes : 0;
}

/** What the designer's pickers offer: QNBN's sites, the places, the products that can be designed and the clients. */
export function placesCatalogue() {
  return {
    sites: NETWORK.sites.map((s) => ({ id: s.id, name: s.name, kind: s.kind, lat: s.lat, lon: s.lon, detail: s.detail, onNet: s.kind !== "venue" })),
    places: PLACES.map((p) => ({ ...p, detail: `${p.kind} · ${p.area}${p.rfs ? " · QNBN fibre in the building (ready for service)" : " · needs a lead-in"}${p.zone ? ` · ${ZONES[p.zone].authority}` : ""}` })),
    products: DESIGNABLE.map((code) => ({ code, name: PRODUCTS[code].name, tariff: PRODUCTS[code].tariff, fibres: PRODUCTS[code].fibres ?? 2, nrc: PRODUCTS[code].nrc, demoPrice: Boolean(PRODUCTS[code].demo), maxKm: PRODUCTS[code].maxKm ?? null, minLinks: PRODUCTS[code].minLinks ?? null })),
    clients: CLIENTS.map((c) => ({ id: c.id, name: c.name, short: c.short, sector: c.sector, sla: c.sla, education: c.education })),
    rules: {
      roadFactor: ROAD_FACTOR,
      onNetLeadM: metres(ON_NET_LEAD_KM),
      acceptance: ACCEPTANCE.text,
      r5: `R5: ${percentText(SLA.supplyTarget)} of orders within ${SLA.supplyWorkingDays} working days of a valid order to a ready-for-service building (working days ${workingWeek()})`,
      optics: OPTICS.map((o) => `${o.name}: ${o.nm} nm, ${o.reachKm} km, about ${o.budgetDb} dB`),
    },
  };
}

// ---------- the two ends ----------
const COORDS = /^\s*(-?\d{1,2}(?:\.\d+)?)\s*[,;\s]\s*(-?\d{1,3}(?:\.\d+)?)\s*$/;

function siteEnd(s) {
  return { type: "site", id: s.id, name: s.name, area: s.detail.split(" · ")[0], kind: s.kind, lat: s.lat, lon: s.lon, site: s.id, rfs: s.kind !== "venue", venue: s.kind === "venue", zone: null, municipality: municipalityOf(s.lat, s.lon), detail: s.detail };
}
function placeEnd(p) {
  return { type: "place", id: p.id, name: p.name, area: p.area, kind: p.kind, lat: p.lat, lon: p.lon, site: null, rfs: p.rfs, venue: false, zone: p.zone, municipality: p.municipality, detail: `${p.kind} · ${p.area}` };
}
function pointEnd(lat, lon, name, label) {
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) throw fail(400, `The ${label}'s coordinates must be numbers (latitude, longitude)`);
  if (lat < 24.4 || lat > 26.3 || lon < 50.7 || lon > 51.75) throw fail(400, `The ${label} (${lat}, ${lon}) is outside Qatar`);
  if (!onLand(lat, lon)) throw fail(400, `The ${label} (${round(lat, 4)}, ${round(lon, 4)}) is in the sea: move it onto land`);
  const zone = zoneOf(lat, lon);
  return { type: "point", id: `PT-${lat.toFixed(4)}-${lon.toFixed(4)}`, name: clip(name, 80) || `${lat.toFixed(4)}° N, ${lon.toFixed(4)}° E`, area: zone ? zoneName(lat, lon) : municipalityOf(lat, lon), kind: "point", lat, lon, site: null, rfs: false, venue: false, zone, municipality: municipalityOf(lat, lon), detail: "A point on the map" };
}

/** One end of a connection: a site (ID or name), a place (ID or name), "lat, lon" or { lat, lon, name }. */
export function resolveEnd(value, label = "end") {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    const ref = value.id ?? value.site ?? value.place;
    if (ref && !String(ref).startsWith("PT-")) return resolveEnd(String(ref), label);
    return pointEnd(Number(value.lat), Number(value.lon), value.name, label);
  }
  const text = clip(value, 120);
  if (!text) throw fail(400, `Choose the ${label}: a QNBN site, a building or place, or a point (latitude, longitude)`);
  const m = text.match(COORDS);
  if (m) return pointEnd(Number(m[1]), Number(m[2]), null, label);
  const point = text.match(/^PT-(-?\d+\.\d+)-(-?\d+\.\d+)$/i);
  if (point) return pointEnd(Number(point[1]), Number(point[2]), null, label);
  const q = lower(text);
  const site = SITE[text.toUpperCase()] ?? NETWORK.sites.find((s) => lower(s.name) === q);
  if (site) return siteEnd(site);
  const place = PLACE[text.toUpperCase()] ?? PLACES.find((p) => lower(p.name) === q);
  if (place) return placeEnd(place);
  const fuzzy = NETWORK.sites.find((s) => lower(s.name).includes(q)) ?? null;
  const fuzzyPlace = PLACES.find((p) => lower(p.name).includes(q)) ?? PLACES.find((p) => lower(`${p.area} ${p.kind}`).includes(q)) ?? null;
  if (fuzzyPlace && (!fuzzy || lower(fuzzyPlace.name).startsWith(q))) return placeEnd(fuzzyPlace);
  if (fuzzy) return siteEnd(fuzzy);
  if (fuzzyPlace) return placeEnd(fuzzyPlace);
  throw fail(404, `No QNBN site or place matches “${text}”: pick one from the list, or give coordinates such as 25.3203, 51.5294`);
}

// ---------- the live network: spare fibres, cables down, the OTDR's loss ----------
/**
 * What the designer needs from the network twin: each cable's lit fibres, state and live OTDR loss (dB/km at 1550 nm),
 * and the cables carrying no light. `twin` is the live twin by default; tests pass a fixture of the same shape.
 */
export function twinSnapshot(twin = networkTwin) {
  let live = {};
  try {
    live = twin.states?.({ segments: NETWORK.segments.map((s) => s.id) })?.segments ?? {};
  } catch {
    live = {};
  }
  if (!Object.keys(live).length) {
    try {
      for (const s of twin.view().segments) live[s.id] = s;
    } catch {
      live = {};
    }
  }
  const segments = {};
  for (const s of NETWORK.segments) {
    const x = live[s.id] ?? {};
    segments[s.id] = { lit: Number.isFinite(x.lit) ? x.lit : Math.round(s.fibres * 0.55), status: x.status ?? "ok", faultKm: x.faultKm ?? null, lossDbPerKm: Number.isFinite(x.lossDbPerKm) ? x.lossDbPerKm : null };
  }
  return { segments, down: new Set(Object.keys(segments).filter((id) => segments[id].status === "cut")) };
}
const spareOf = (state, id) => SEGMENT[id].fibres - (state.segments[id]?.lit ?? SEGMENT[id].fibres);

// ---------- access points and lead-ins ----------
const PENALTY = { site: 0, closure: 0.03, midspan: 0.15 };

/**
 * The places an end can join QNBN's network, nearest first: a central office or POP (its ODF), an existing splice closure
 * on a cable with enough spare fibres (re-entered), or a new joint on the nearest point of such a cable. Customer feeders
 * (access cables) are never tapped. `avoid*` keep a diverse route's second entry off the main route's cables and sites.
 */
export function accessPointsFor(end, state, need, { avoidSegments = new Set(), avoidSites = new Set(), avoidIds = new Set(), types = ["site", "closure", "midspan"], keepOff = [], keepKm = 0.3, limit = 8 } = {}) {
  const p = [end.lat, end.lon];
  const list = [];
  const kept = (q) => keepOff.every((k) => fastKm(k, q) >= keepKm);
  for (const s of NETWORK.sites) {
    if (!types.includes("site") || !ACCESS_KINDS.has(s.kind) || avoidSites.has(s.id) || avoidIds.has(s.id) || !kept([s.lat, s.lon])) continue;
    const d = haversine(p, [s.lat, s.lon]);
    if (d <= MAX_LEAD_KM) list.push({ type: "site", id: s.id, name: s.name, site: s.id, segment: null, km: null, lat: s.lat, lon: s.lon, straightKm: d, spare: null, detail: `${s.name}: lead-in to its ODF` });
  }
  for (const seg of NETWORK.segments) {
    if (seg.tier === "access" || avoidSegments.has(seg.id) || state.down.has(seg.id)) continue;
    const spare = spareOf(state, seg.id);
    if (spare < need) continue;
    const cable = `${seg.fibres}-fibre ${seg.tier} cable ${seg.id} (${seg.name}), ${spare} fibres spare`;
    // A second entry keeps clear of the main route's joints and offices: the nearest point of the cable outside them.
    const n = keepOff.length ? nearestClear(p, seg.points, kept) : nearestOn(p, seg.points);
    if (n && n.km <= MAX_LEAD_KM && types.includes("midspan")) {
      const id = `JT-${seg.id}-${Math.round(n.at * 100)}`;
      if (!avoidIds.has(id)) list.push({ type: "midspan", id, name: `New joint on ${seg.id} at ${round(n.at, 2)} km`, site: null, segment: seg.id, km: round(n.at, 3), lat: round(n.point[0], 6), lon: round(n.point[1], 6), straightKm: n.km, spare, detail: `Mid-span access: a new closure and manhole on the ${cable}` });
    }
    for (const c of CLOSURES_ON[seg.id]) {
      if (avoidIds.has(c.id) || !types.includes("closure") || !kept([c.lat, c.lon])) continue;
      const d = haversine(p, [c.lat, c.lon]);
      if (d <= MAX_LEAD_KM) list.push({ type: "closure", id: c.id, name: `Splice closure ${c.id} (${c.manhole})`, manhole: c.manhole, site: null, segment: seg.id, km: c.km, lat: c.lat, lon: c.lon, straightKm: d, spare, detail: `Existing closure ${c.id} in manhole ${c.manhole}, ${c.km} km along the ${cable}` });
    }
  }
  for (const c of list) {
    c.straightKm = round(c.straightKm, 4);
    c.leadKm = round(c.straightKm * ROAD_FACTOR, 4);
    c.score = c.leadKm + PENALTY[c.type];
  }
  return list.sort((a, b) => a.score - b.score || a.id.localeCompare(b.id)).slice(0, limit);
}

/** Where an end joins the network: a site end is its own access point; a building or point takes the best candidate. */
export function accessPointOf(end, state, need, options = {}) {
  if (end.type === "site") return { type: "site", id: end.site, name: end.name, site: end.site, segment: null, km: null, lat: end.lat, lon: end.lon, straightKm: 0, leadKm: 0, spare: null, detail: `${end.name}: the connection starts at its ODF` };
  return accessPointsFor(end, state, need, { ...options, limit: 1 })[0] ?? null;
}

const cableFor = (need) => CABLE_COUNTS.find((n) => n >= Math.max(24, need * 2)) ?? 288;

/**
 * The lead-in from an end to its access point: its route (straight line × 1.3), and for a new one the trench, the road
 * crossings (one a street every 350 m in a built-up area, every 900 m outside), the trenchless bores under expressways,
 * the manholes (every 200 m in town, 400 m outside, plus the building entry) and the cable.
 */
export function leadInBuild(end, ap, { existing = false, second = false, need = 2 } = {}) {
  if (end.type === "site" || !ap || (ap.type === "site" && ap.straightKm === 0)) return null;
  const routeKm = round(ap.straightKm * ROAD_FACTOR, 3);
  const m = metres(routeKm);
  const urban = !end.zone && homesAt(end.lat, end.lon) >= 400;
  const tapTier = ap.segment ? SEGMENT[ap.segment].tier : "site";
  const base = { existing, second, tap: ap.type, tapTier, straightM: metres(ap.straightKm), routeKm, metres: m, urban, basis: `${metres(ap.straightKm).toLocaleString("en-US")} m in a straight line × ${ROAD_FACTOR} along the roads = ${m.toLocaleString("en-US")} m` };
  if (existing) return { ...base, drop: false, crossings: 0, hdd: 0, openCut: 0, hddM: 0, manholes: 0, trenchM: 0, joints: Math.floor(routeKm / 2), cableFibres: null, note: "QNBN's lead-in is already in the building: spare fibres, no civil works" };
  // Within 350 m of QNBN's network the drop cable is pulled through QNBN's own duct: no road works.
  if (routeKm <= ON_NET_LEAD_KM && !second) return { ...base, drop: true, crossings: 0, hdd: 0, openCut: 0, hddM: 0, manholes: 0, trenchM: 0, joints: 0, cableFibres: cableFor(need), note: `Drop cable through QNBN's existing duct (${m} m): no road works` };
  const crossings = Math.max(1, Math.round(m / (urban ? 350 : 900)));
  const hdd = Math.min(crossings, (["trunk", "long-haul"].includes(tapTier) ? 1 : 0) + Math.floor(m / 1500));
  const manholes = Math.ceil(m / (urban ? 200 : 400)) + 1;
  return {
    ...base,
    drop: false,
    crossings,
    hdd,
    openCut: crossings - hdd,
    hddM: hdd * HDD_M,
    manholes,
    trenchM: Math.max(0, m - hdd * HDD_M),
    joints: Math.floor(routeKm / 2),
    cableFibres: cableFor(need),
    note: second ? "Second building entry (dual entry) from the other side of the building, in its own duct" : `New lead-in: ${plural(crossings, "road crossing")}${hdd ? ` (${hdd} trenchless under ${hdd === 1 ? "an expressway" : "expressways"})` : ""}, ${plural(manholes, "manhole")}`,
  };
}

// ---------- permits ----------
export const PERMIT_TYPES = {
  ashghal: { authority: "Public Works Authority (Ashghal)", name: "Road opening permit (ROP)", days: 10, partner: "ashghal-permits", feeQar: 1_500 },
  kahramaa: { authority: "Kahramaa", name: "No-objection certificate near power cables", days: 10, partner: "kahramaa-grid", feeQar: 750 },
  baladiya: { authority: "Ministry of Municipality (Baladiya)", name: "Excavation permit for footway and verge works", days: 7, partner: null, feeQar: 600 },
  wayleave: { authority: "Building owner", name: "Wayleave: building entry, riser and termination room", days: 5, partner: null, feeQar: 0 },
  venue: { authority: "Venue owner", name: "Venue access and in-building works approval", days: 5, partner: null, feeQar: 0 },
  zone: { authority: null, name: null, days: 0, partner: null, feeQar: 1_200 },
};
const permit = (key, why, end, extra = {}) => ({ key, ...PERMIT_TYPES[key], why, end: end.name, handledBy: "Basel · Permits & Third-Party Damage Agent", ...extra });

/** The power station whose corridor a point is in, or null. */
const powerNear = (lat, lon) => POWER.map(([name, pl, po, r]) => ({ name, km: haversine([lat, lon], [pl, po]), r })).find((x) => x.km <= x.r) ?? null;

/** The permits a lead-in needs before its civil works start (QNBN's Basel applies for them, in parallel). */
export function permitsFor(end, build, ap = null) {
  if (end.type === "site") return end.venue ? [permit("venue", `New fibres inside ${end.name} from its QNBN feeder`, end)] : [];
  if (!build || build.existing) return [];
  if (build.drop) return [permit("wayleave", `The building entry, riser and termination room at ${end.name} (the drop runs in QNBN's duct)`, end), ...(end.zone ? [permit("zone", `${end.name} is inside ${end.area}: works there need its own permit`, end, { authority: ZONES[end.zone].authority, name: ZONES[end.zone].permit, days: ZONES[end.zone].days })] : [])];
  const list = [permit("ashghal", `${build.metres.toLocaleString("en-US")} m of new duct in the road reserve, ${plural(build.crossings, "road crossing")}`, end)];
  const power = powerNear(end.lat, end.lon) ?? (ap ? powerNear(ap.lat, ap.lon) : null);
  if (power || build.hdd) list.push(permit("kahramaa", power ? `The lead-in runs within ${round(power.km, 1)} km of the ${power.name}` : `${plural(build.hdd, "trenchless crossing")} under an expressway, where Kahramaa's 66 and 132 kV cables run in the road reserve`, end));
  if (build.urban && build.trenchM > 0) list.push(permit("baladiya", `${build.trenchM.toLocaleString("en-US")} m of trench in the footways and verges (Municipality of ${end.municipality})`, end));
  list.push(permit("wayleave", build.second ? `A second building entry for the diverse route (dual entry) at ${end.name}` : `The new entry, riser and termination room at ${end.name}`, end));
  if (end.zone) list.push(permit("zone", `${end.name} is inside ${end.area}: works there need its own permit`, end, { authority: ZONES[end.zone].authority, name: ZONES[end.zone].permit, days: ZONES[end.zone].days }));
  return list;
}
// ---------- routes ----------
/** From a tap on a cable, the two ways onto the network: along the cable to the site at either end. */
function legsOf(ap) {
  if (ap.type === "site") return [{ site: ap.site, km: 0, segment: null, portion: null, points: [] }];
  const seg = SEGMENT[ap.segment];
  const total = LENGTH[seg.id];
  const at = Math.max(0, Math.min(total, ap.km));
  return [
    { site: seg.from, km: at, segment: seg.id, portion: { segment: seg.id, from: at, to: 0 }, points: slice(seg.points, at, 0) },
    { site: seg.to, km: total - at, segment: seg.id, portion: { segment: seg.id, from: at, to: total }, points: slice(seg.points, at, total) },
  ];
}

function sitesAlong(start, segments) {
  const out = [start];
  let here = start;
  for (const id of segments) {
    const s = SEGMENT[id];
    here = s.from === here ? s.to : s.from;
    out.push(here);
  }
  return out;
}

/**
 * The shortest fibre path between two access points over the cables that are up (and not in `avoid`): along each tap's
 * cable to a site, then QNBN's router between the sites, or straight along the cable when both ends tap the same one.
 */
export function planRoute(apA, apB, state, { avoid = new Set() } = {}) {
  const down = new Set([...state.down, ...avoid]);
  const options = [];
  if (apA.segment && apA.segment === apB.segment && !down.has(apA.segment)) {
    const id = apA.segment;
    options.push({ segments: [id], sites: [], portions: [{ segment: id, from: apA.km, to: apB.km }], points: slice(SEGMENT[id].points, apA.km, apB.km) });
  }
  for (const la of legsOf(apA)) {
    for (const lb of legsOf(apB)) {
      if ((la.segment && down.has(la.segment)) || (lb.segment && down.has(lb.segment))) continue;
      if (la.segment && la.segment === lb.segment) continue;
      const mid = la.site === lb.site ? { segments: [], points: [[SITE[la.site].lat, SITE[la.site].lon]] } : networkRoute(la.site, lb.site, down);
      if (!mid) continue;
      if ((la.segment && mid.segments.includes(la.segment)) || (lb.segment && mid.segments.includes(lb.segment))) continue;
      options.push({
        segments: [la.segment, ...mid.segments, lb.segment].filter(Boolean),
        sites: sitesAlong(la.site, mid.segments),
        portions: [la.portion, ...mid.segments.map((id) => ({ segment: id, from: 0, to: LENGTH[id] })), lb.portion].filter(Boolean),
        points: join(la.points, mid.points, [...lb.points].reverse()),
      });
    }
  }
  for (const o of options) o.km = round(o.portions.reduce((sum, p) => sum + Math.abs(p.to - p.from), 0), 2);
  options.sort((x, y) => x.km - y.km || x.segments.length - y.segments.length);
  return options[0] ?? null;
}

/**
 * A route that has the spare fibres: it goes around cables without enough of them when that costs at most a third more;
 * otherwise it keeps the shortest route and an overlay cable is blown into the spare duct of each such cable.
 */
function routeFor(apA, apB, state, need, avoid = new Set()) {
  const low = new Set(NETWORK.segments.filter((s) => spareOf(state, s.id) < need).map((s) => s.id));
  const free = planRoute(apA, apB, state, { avoid });
  const fit = low.size ? planRoute(apA, apB, state, { avoid: new Set([...avoid, ...low]) }) : free;
  const route = fit && (!free || fit.km <= free.km * 1.35 + 0.5) ? fit : free;
  if (!route) return null;
  const overlays = route.portions.filter((p) => low.has(p.segment)).map((p) => ({ segment: p.segment, name: SEGMENT[p.segment].name, km: round(Math.abs(p.to - p.from), 2), spare: spareOf(state, p.segment), need, fibres: cableFor(need) }));
  return { ...route, overlays, capacityRouted: Boolean(fit && free && route === fit && fit.km > free.km + 0.05), shortestKm: free?.km ?? null };
}

function cablesOf(route, state) {
  return route.portions.map((p) => {
    const s = SEGMENT[p.segment];
    const st = state.segments[s.id];
    return { id: s.id, name: s.name, tier: s.tier, ring: s.ring, fibres: s.fibres, lit: st.lit, spare: spareOf(state, s.id), km: round(Math.abs(p.to - p.from), 2), lossDbPerKm: st.lossDbPerKm, status: st.status, faultKm: st.faultKm };
  });
}

/** What the main and diverse routes have in common: cables, and sites other than the connection's own ends. */
export function sharedRisk(main, diverse, endSites = new Set()) {
  const cables = main.segments.filter((id) => diverse.segments.includes(id));
  const sites = [...new Set(main.sites.filter((s) => diverse.sites.includes(s) && !endSites.has(s)))];
  return { cables, sites, none: !cables.length && !sites.length };
}

const fastKm = (a, b) => Math.hypot((a[0] - b[0]) * 110.574, (a[1] - b[1]) * 111.32 * Math.cos(toRad((a[0] + b[0]) / 2)));
function sampled(points, stepKm = 0.2) {
  const out = [];
  for (let i = 1; i < points.length; i++) {
    const n = Math.max(1, Math.ceil(haversine(points[i - 1], points[i]) / stepKm));
    for (let k = 0; k < n; k++) out.push([points[i - 1][0] + ((points[i][0] - points[i - 1][0]) * k) / n, points[i - 1][1] + ((points[i][1] - points[i - 1][1]) * k) / n]);
  }
  if (points.length) out.push(points.at(-1));
  return out;
}
/** How close the two routes ever come (km), away from the two ends where they must meet. */
function separationKm(lineA, lineB, ends) {
  const away = (p) => ends.every((e) => fastKm(p, [e.lat, e.lon]) > 0.4);
  const A = sampled(lineA).filter(away);
  const B = sampled(lineB).filter(away);
  if (!A.length || !B.length) return null;
  let best = Infinity;
  for (const p of A) for (const q of B) best = Math.min(best, fastKm(p, q));
  return round(best, 2);
}

function singleCableReason(ends, state) {
  for (const e of ends) {
    if (e.type !== "site") continue;
    const cables = NETWORK.segments.filter((s) => (s.from === e.site || s.to === e.site) && !state.down.has(s.id));
    if (cables.length <= 1) return `${e.name} is reached by ${cables.length ? `a single cable (${cables[0].id})` : "no cable that is up"}: a diverse route needs a second cable into the site (a project)`;
  }
  return null;
}

/** The diverse route: a second access point on other cables for each building (dual entry), a route that avoids the main one. */
function diverseDesign(a, b, main, access, state, need) {
  const mainSegs = new Set(main.segments);
  const endSites = new Set([a, b].filter((e) => e.type === "site").map((e) => e.site));
  const mainSites = new Set(main.sites.filter((s) => !endSites.has(s)));
  const mainLine = lineOf(main, a, b, access.a, access.b);
  // A second entry next to a central office or joint of the main route shares its manholes: keep 250 m away from them.
  const keepOff = [...[...mainSites].map((s) => [SITE[s].lat, SITE[s].lon]), ...[access.a, access.b].filter((ap) => !(ap.type === "site" && endSites.has(ap.site))).map((ap) => [ap.lat, ap.lon])];
  const attempt = (avoidSegments, avoidSites) => {
    // The nearest few second entries at each end, every pair tried: the fewest shared cables and sites wins, then the widest apart, then the shortest.
    const options = (end, ap) => (end.type === "site" ? [ap] : accessPointsFor(end, state, need, { avoidSegments, avoidSites, avoidIds: new Set([ap.id]), keepOff, limit: 10 }).filter((c) => !keepOff.some((p) => fastKm(p, [c.lat, c.lon]) < 0.25)).slice(0, 6));
    const as = options(a, access.a);
    const bs = options(b, access.b);
    if (!as.length || !bs.length) return { feasible: false, reason: `No second access point with ${need} spare fibres on another cable within ${MAX_LEAD_KM} km of ${(!as.length ? a : b).name}` };
    let found = null;
    for (const dA of as) {
      for (const dB of bs) {
        const route = routeFor(dA, dB, state, need, avoidSegments);
        if (!route) continue;
        const shared = sharedRisk(main, route, endSites);
        const separation = separationKm(mainLine, lineOf(route, a, b, dA, dB), [a, b]);
        const score = (shared.cables.length + shared.sites.length) * 1000 + (separation != null && separation < 0.05 ? 400 : separation != null && separation < 0.25 ? 60 : 0) + route.km + 3 * ((dA.leadKm ?? 0) + (dB.leadKm ?? 0));
        if (!found || score < found.score) found = { feasible: true, access: { a: dA, b: dB }, route, shared, separation, score };
      }
    }
    return found ?? { feasible: false, reason: null };
  };
  let best = attempt(mainSegs, mainSites);
  if (best.feasible && best.shared.sites.length) {
    // Two routes through the same central office are one fire or power failure from losing both: enter and route around it.
    const around = new Set(best.shared.sites);
    const segs = new Set([...mainSegs, ...NETWORK.segments.filter((s) => around.has(s.from) || around.has(s.to)).map((s) => s.id)]);
    const retry = attempt(segs, new Set([...mainSites, ...around]));
    if (retry.feasible && retry.shared.cables.length + retry.shared.sites.length < best.shared.cables.length + best.shared.sites.length) best = retry;
  }
  if (!best.feasible) return { feasible: false, reason: best.reason ?? singleCableReason([a, b], state) ?? "No route over the cables that are up avoids every cable of the main route" };
  return best;
}

// ---------- the loss budget ----------
/**
 * The expected loss of a fibre path at 1310 and 1550 nm (the twin's live OTDR attenuation on QNBN's cables, typical values
 * for new lead-ins, 0.05 dB a splice, 0.25 dB a connector) against QNBN's acceptance rule, with the optic to plan for.
 */
export function lossBudget(route, leads, ends, state) {
  const endSites = new Set(ends.filter((e) => e.type === "site").map((e) => e.site));
  let fibreKm = 0;
  let db1550 = 0;
  let db1310 = 0;
  let splices = 0;
  const parts = [];
  for (const p of route.portions) {
    const len = Math.abs(p.to - p.from);
    const live = state.segments[p.segment]?.lossDbPerKm;
    const a1550 = Number.isFinite(live) ? live : FIBRE_DB[1550];
    const lo = Math.min(p.from, p.to);
    const hi = Math.max(p.from, p.to);
    const joints = CLOSURES_ON[p.segment].filter((c) => c.km > lo + 0.01 && c.km < hi - 0.01).length;
    fibreKm += len;
    db1550 += len * a1550;
    db1310 += len * (a1550 + 0.13);
    splices += joints;
    parts.push({ segment: p.segment, km: round(len, 2), dbPerKm1550: round(a1550, 3), live: Number.isFinite(live), joints, status: state.segments[p.segment]?.status ?? "ok" });
  }
  for (const l of leads.filter(Boolean)) {
    const joints = (l.tap === "site" ? 0 : 1) + l.joints;
    fibreKm += l.routeKm;
    db1550 += l.routeKm * FIBRE_DB[1550];
    db1310 += l.routeKm * FIBRE_DB[1310];
    splices += joints;
    parts.push({ segment: null, lead: true, existing: l.existing, km: l.routeKm, dbPerKm1550: FIBRE_DB[1550], live: false, joints, status: "ok" });
  }
  const intermediate = route.sites.filter((s) => !endSites.has(s));
  const connectors = 2 + 2 * intermediate.length;
  splices += 2 + 2 * intermediate.length;
  const km = round(fibreKm, 2);
  const limit = ACCEPTANCE.connectorDb * connectors + ACCEPTANCE.perKmDb * fibreKm;
  const at = (nm, fibreDb) => {
    const expected = fibreDb + splices * SPLICE_DB + connectors * CONNECTOR_DB;
    return { nm, fibreDb: round(fibreDb, 2), spliceDb: round(splices * SPLICE_DB, 2), connectorDb: round(connectors * CONNECTOR_DB, 2), expectedDb: round(expected, 2), limitDb: round(limit, 2), marginDb: round(limit - expected, 2), pass: expected < limit };
  };
  const wavelengths = [at(1310, db1310), at(1550, db1550)];
  const lossAt = (nm) => wavelengths.find((w) => w.nm === nm).expectedDb;
  const alternatives = OPTICS.map((o) => {
    const lossDb = lossAt(o.nm);
    const fits = o.reachKm >= fibreKm && o.budgetDb >= lossDb + DESIGN_MARGIN_DB;
    return { ...o, lossDb, headroomDb: round(o.budgetDb - lossDb, 2), fits, reason: o.reachKm < fibreKm ? `reach ${o.reachKm} km is shorter than ${km} km` : fits ? `${round(o.budgetDb - lossDb, 1)} dB of headroom` : `${lossDb} dB + ${DESIGN_MARGIN_DB} dB margin exceeds its ${o.budgetDb} dB budget` };
  });
  const pick = alternatives.find((o) => o.fits);
  const optic = pick
    ? { ...pick, why: `${pick.name} (${pick.nm} nm, up to ${pick.reachKm} km, about ${pick.budgetDb} dB): ${pick.lossDb} dB expected leaves ${pick.headroomDb} dB, more than the ${DESIGN_MARGIN_DB} dB design margin for ageing and repairs` }
    : { id: "DWDM", name: "Amplified DWDM or coherent optics", nm: 1550, reachKm: null, budgetDb: null, lossDb: lossAt(1550), headroomDb: null, fits: false, why: `${km} km and ${lossAt(1550)} dB at 1550 nm are beyond a 10G ZR optic (80 km, about 24 dB): the client plans amplified DWDM or coherent optics` };
  const w1550 = wavelengths[1];
  return {
    km,
    connectors,
    splices,
    intermediateSites: intermediate,
    rule: ACCEPTANCE.text,
    wavelengths,
    optic,
    alternatives,
    designMarginDb: DESIGN_MARGIN_DB,
    parts,
    degraded: parts.filter((x) => x.segment && x.status === "degraded").map((x) => ({ segment: x.segment, dbPerKm: x.dbPerKm1550 })),
    pass: wavelengths.every((w) => w.pass),
    basis: `Acceptance limit: ${connectors} connectors × ${ACCEPTANCE.connectorDb} dB + ${km} km × ${ACCEPTANCE.perKmDb} dB/km = ${round(limit, 2)} dB at each wavelength. Expected at 1550 nm: ${w1550.fibreDb} dB of fibre (the live OTDR attenuation of each cable, ${FIBRE_DB[1550]} dB/km on new lead-ins) + ${splices} splices × ${SPLICE_DB} dB + ${connectors} connectors × ${CONNECTOR_DB} dB = ${w1550.expectedDb} dB.`,
  };
}
// ---------- the bill of quantities and capex ----------
/** The works one route needs (its new lead-ins, overlays, joints, ports and tests), with the crew-days they take. */
function quantities({ need, leads, route, ends }) {
  const endSites = new Set(ends.filter((e) => e.type === "site").map((e) => e.site));
  const intermediate = route.sites.filter((s) => !endSites.has(s)).length;
  const q = { cable: {}, overlay: {}, ductKm: 0, trenchUrbanM: 0, trenchRuralM: 0, hdd: 0, openCut: 0, manholes: 0, newClosures: 0, reentries: 0, splices: 0, odfPorts: need * 2 * (1 + intermediate), testedFibres: need, surveys: 0, urbanCivilDays: 0 };
  let civils = 0;
  let civilDuration = 0;
  let cabling = 0;
  for (const l of leads.filter(Boolean)) {
    if (l.existing) {
      if (l.tap !== "site") q.splices += need;
      if (l.tap === "closure") q.reentries += 1;
      continue;
    }
    if (l.drop) {
      q.cable[l.cableFibres] = (q.cable[l.cableFibres] ?? 0) + l.routeKm;
      q.drops = (q.drops ?? 0) + 1;
      if (l.tap === "midspan") q.newClosures += 1;
      if (l.tap === "closure") q.reentries += 1;
      q.splices += need * ((l.tap === "site" ? 0 : 1) + 1);
      cabling += Math.max(0.5, l.routeKm / 1.5);
      continue;
    }
    q.cable[l.cableFibres] = (q.cable[l.cableFibres] ?? 0) + l.routeKm;
    q.ductKm += l.routeKm;
    q[l.urban ? "trenchUrbanM" : "trenchRuralM"] += l.trenchM;
    q.hdd += l.hdd;
    q.openCut += l.openCut;
    q.manholes += l.manholes;
    q.newClosures += (l.tap === "midspan" ? 1 : 0) + l.joints;
    if (l.tap === "closure") q.reentries += 1;
    q.splices += need * ((l.tap === "site" ? 0 : 1) + l.joints + 1);
    q.surveys += 1;
    const days = l.trenchM / (l.urban ? 120 : 200) + l.manholes * 0.5 + l.hdd * 1.5 + l.openCut * 0.5;
    const crews = l.urban ? 2 : 1;
    civils += days;
    civilDuration = Math.max(civilDuration, days / crews);
    if (l.urban) q.urbanCivilDays += days / crews;
    cabling += l.routeKm / 1.5;
  }
  for (const o of route.overlays ?? []) {
    q.overlay[o.fibres] = (q.overlay[o.fibres] ?? 0) + o.km;
    q.splices += need * 2;
    cabling += o.km / 3;
  }
  const splicing = Math.max(0.5, q.splices / 96);
  const testing = Math.max(0.5, need / 48);
  q.labour = { survey: q.surveys || 0.5, civils: round(civils, 1), cabling: round(cabling, 1), splicing: round(splicing, 1), testing: round(testing, 1) };
  q.labour.total = round(Object.values(q.labour).reduce((s, v) => s + v, 0), 1);
  q.durations = { civil: civilDuration, cabling, splicing, testing };
  return q;
}

/** The capex of a route's works at QNBN's framework rates (demonstration figures), line by line with its basis. */
function capexOf(q, permits) {
  const lines = [];
  const add = (key, label, amount, basis) => amount > 0 && lines.push({ key, label, qar: Math.round(amount), basis });
  const cableKm = (map) => Object.entries(map).filter(([, k]) => k > 0);
  add("survey", "Joint survey and detailed design", q.surveys * RATES.survey, `${q.surveys} × ${qar(RATES.survey)}`);
  add("trench", "Trench, 2 × 50 mm HDPE ducts and reinstatement", q.trenchUrbanM * RATES.trenchUrban + q.trenchRuralM * RATES.trenchRural, [q.trenchUrbanM ? `${q.trenchUrbanM.toLocaleString("en-US")} m in town × ${qar(RATES.trenchUrban)}` : null, q.trenchRuralM ? `${q.trenchRuralM.toLocaleString("en-US")} m outside × ${qar(RATES.trenchRural)}` : null].filter(Boolean).join(" + "));
  add("hdd", "Trenchless crossings (HDD, about 60 m each)", q.hdd * RATES.hdd, `${q.hdd} × ${qar(RATES.hdd)}`);
  add("crossings", "Open-cut street crossings with traffic management", q.openCut * RATES.openCut, `${q.openCut} × ${qar(RATES.openCut)}`);
  add("manholes", "Manholes and joint boxes", q.manholes * RATES.manhole, `${q.manholes} × ${qar(RATES.manhole)}`);
  add("cable", "Fibre cable for the lead-ins, supplied and blown", cableKm(q.cable).reduce((s, [f, k]) => s + k * 1000 * (RATES.cable[f] + RATES.blowing), 0), cableKm(q.cable).map(([f, k]) => `${round(k, 2)} km of ${f}-fibre × ${qar((RATES.cable[f] + RATES.blowing) * 1000)}/km`).join(" + "));
  add("overlay", "Overlay cable in the spare duct of full cables", cableKm(q.overlay).reduce((s, [f, k]) => s + k * 1000 * (RATES.cable[f] + RATES.blowing), 0), cableKm(q.overlay).map(([f, k]) => `${round(k, 2)} km of ${f}-fibre`).join(" + "));
  add("closures", "Splice closures: new and re-entered", q.newClosures * RATES.closure + q.reentries * RATES.reentry, `${q.newClosures} new × ${qar(RATES.closure)} + ${q.reentries} re-entries × ${qar(RATES.reentry)}`);
  add("splicing", "Fusion splicing", q.splices * RATES.splice, `${q.splices} splices × ${qar(RATES.splice)}`);
  add("odf", "ODF ports and patching", q.odfPorts * RATES.odfPort, `${q.odfPorts} ports × ${qar(RATES.odfPort)}`);
  add("otdr", "Bidirectional OTDR acceptance at 1310 and 1550 nm", q.testedFibres * RATES.otdr, `${q.testedFibres} fibres × ${qar(RATES.otdr)}`);
  add("traffic", "Traffic management on public roads", Math.ceil(q.urbanCivilDays) * RATES.traffic, `${Math.ceil(q.urbanCivilDays)} days × ${qar(RATES.traffic)}`);
  add("permits", "Permit and NOC fees", permits.reduce((s, p) => s + (p.feeQar ?? 0), 0), permits.filter((p) => p.feeQar).map((p) => `${p.authority} ${qar(p.feeQar)}`).join(" + "));
  const works = lines.reduce((s, l) => s + l.qar, 0);
  add("management", "Project management and contingency", works * RATES.management, `${Math.round(RATES.management * 100)}% of ${qar(works)}`);
  return { lines, totalQar: lines.reduce((s, l) => s + l.qar, 0) };
}

/** The bill of quantities as rows: what the main route needs, what its diverse route adds, and both. */
function boqRows(main, diverse) {
  const rows = [];
  const row = (key, label, unit, m, d, basis) => {
    const a = round(m ?? 0, 2);
    const b = round(d ?? 0, 2);
    if (a || b) rows.push({ key, label, unit, main: a, diverse: b, total: round(a + b, 2), basis });
  };
  for (const f of CABLE_COUNTS) row(`cable-${f}`, `${f}-fibre cable (lead-ins)`, "km", main.cable[f], diverse?.cable[f], "the lead-in routes, in their new ducts");
  for (const f of CABLE_COUNTS) row(`overlay-${f}`, `${f}-fibre overlay cable`, "km", main.overlay[f], diverse?.overlay[f], "blown into the spare duct of cables without enough spare fibres");
  row("duct", "Duct, 2 × 50 mm HDPE", "km", main.ductKm, diverse?.ductKm, "one run per new lead-in");
  row("drops", "Drop cables through QNBN's existing duct", "each", main.drops, diverse?.drops, "ends within 350 m of the network: no road works");
  row("trench", "Trench and reinstatement", "m", main.trenchUrbanM + main.trenchRuralM, (diverse?.trenchUrbanM ?? 0) + (diverse?.trenchRuralM ?? 0), "the lead-in less its trenchless crossings");
  row("hdd", "Trenchless crossings (HDD)", "each", main.hdd, diverse?.hdd, "under expressways, about 60 m each");
  row("crossings", "Open-cut street crossings", "each", main.openCut, diverse?.openCut, "one every 350 m in town, 900 m outside");
  row("manholes", "Manholes and joint boxes", "each", main.manholes, diverse?.manholes, "every 200 m in town, 400 m outside, plus the building entry");
  row("closures", "New splice closures", "each", main.newClosures, diverse?.newClosures, "a new joint on the cable, and one every 2 km of lead-in");
  row("reentries", "Closure re-entries", "each", main.reentries, diverse?.reentries, "existing closures opened to tap the spare fibres");
  row("splices", "Fusion splices", "each", main.splices, diverse?.splices, "the fibres needed at each joint and termination");
  row("odf", "ODF ports", "each", main.odfPorts, diverse?.odfPorts, "both ends and each central office passed");
  row("otdr", "Fibres tested (OTDR, both directions, 1310 and 1550 nm)", "fibres", main.testedFibres, diverse?.testedFibres, "every fibre of the connection");
  row("labour", "Labour", "crew-days", main.labour.total, diverse?.labour.total, "survey, civil works, cabling, splicing and testing");
  return rows;
}

// ---------- the price at QNBN's published tariffs ----------
/** The tariff price: the radial distance between the two ends sets the band; the diverse route is a second connection. */
export function priceOf({ product, a, b, connections, client = null, diverse = false }) {
  const radialKm = haversine([a.lat, a.lon], [b.lat, b.lon]);
  const education = Boolean(client?.education);
  const main = qnbn.quote({ product, distanceKm: radialKm, connections, education });
  const both = diverse ? qnbn.quote({ product, distanceKm: radialKm, connections: connections * 2, education }) : null;
  const total = both ?? main;
  return {
    product,
    name: main.name,
    tariff: main.tariff,
    band: main.band,
    radialKm: round(radialKm, 2),
    connections,
    demoPrice: main.demoPrice,
    main,
    withDiverse: both,
    diverse: both ? { connections, mrc: both.mrc - main.mrc, nrc: both.nrc - main.nrc } : null,
    mrc: total.mrc,
    nrc: total.nrc,
    firstYear: total.firstYear,
    minimumTermMonths: main.minimumTermMonths,
    projectAnalysis: main.projectAnalysis,
    beyondLimit: main.beyondLimit,
    notes: [...new Set([...main.notes, ...(both?.notes ?? [])])],
    basis: `Tariff ${main.tariff}: the two ends are ${round(radialKm, 1)} km apart in a straight line (band ${main.band}); ${plural(connections, "connection")}${both ? `, and the diverse route as ${connections === 1 ? "a second connection" : `${connections} more connections`} at the additional-connection price` : ""}${education ? "; education discount 15%" : ""}.`,
  };
}

// ---------- the lead time ----------
function schedule(phases, now) {
  let at = 0;
  return phases.map((p) => {
    const start = at;
    at += p.days;
    return { ...p, startDay: start, start: new Date(addWorkingDays(now, start)).toISOString(), end: new Date(addWorkingDays(now, at)).toISOString() };
  });
}

/**
 * When the connection is ready for service: within R5's supply time when both ends are ready-for-service buildings or
 * QNBN sites and no cable work is needed; otherwise a project (survey, permits in parallel, civil works, cabling,
 * splicing, the acceptance test), counted in QNBN's working days (Admin › Processes).
 */
export function leadTimeOf({ ends, leads, permits, q, overlays = [], now = Date.now() }) {
  const r5Due = addWorkingDays(now, SLA.supplyWorkingDays);
  const civil = leads.some((l) => l && !l.existing && !l.drop);
  const venue = ends.some((e) => e.venue);
  const ready = ends.every((e, i) => (e.type === "site" ? !e.venue : e.rfs || Boolean(leads[i]?.drop))) && !civil && !overlays.length;
  if (ready) {
    const drops = leads.filter((l) => l?.drop);
    const phases = schedule(
      [
        { label: "Valid order and fibres reserved on the twin", days: 1, basis: "the route's spare fibres are held for this order" },
        ...(drops.length ? [{ label: "Drop cable through QNBN's duct", days: 1, basis: `${drops.map((l) => `${l.metres} m`).join(" and ")}, with the building owner's wayleave` }] : []),
        { label: "Patching and splicing at the ODFs", days: Math.max(1, Math.ceil(q.durations.splicing)), basis: `${q.splices ? `${q.splices} splices, ` : ""}${q.odfPorts} ODF ports` },
        { label: "Bidirectional OTDR acceptance", days: 1, basis: ACCEPTANCE.text },
        { label: "Handover: ready for service", days: 1, basis: "test report and fibre records to the client" },
      ],
      now,
    );
    const work = phases.reduce((s, p) => s + p.days, 0);
    return { regime: "R5", workingDays: SLA.supplyWorkingDays, workDays: work, dueAt: new Date(r5Due).toISOString(), phases, r5: { applies: true, targetDays: SLA.supplyWorkingDays, dueAt: new Date(r5Due).toISOString(), versusR5: 0 }, text: `Both ends are ready for service: committed within ${SLA.supplyWorkingDays} working days (R5, ${percentText(SLA.supplyTarget)} of orders), by ${dayText(r5Due)}; the work itself takes about ${work} working days` };
  }
  const longest = permits.reduce((best, p) => (p.days > (best?.days ?? 0) ? p : best), null);
  const phases = [{ label: "Joint survey and detailed design", days: civil ? 2 : 1, basis: civil ? "route walk, building entries and as-built checks with the client" : "site visit and fibre allocation" }];
  if (longest) phases.push({ label: "Wayleave and permits (in parallel)", days: longest.days, basis: `${permits.map((p) => `${p.authority} ${p.days} wd`).join(", ")}: the longest sets the pace` });
  if (venue && !civil) phases.push({ label: "In-building cabling from the QNBN feeder", days: 2, basis: "riser and hall cabling inside the venue" });
  if (civil) phases.push({ label: "Civil works: ducts, manholes and crossings", days: Math.max(1, Math.ceil(q.durations.civil)), basis: `${q.labour.civils} crew-days with ${q.trenchUrbanM ? "two crews" : "one crew"} per lead-in, the ends in parallel` });
  if (civil || overlays.length) phases.push({ label: overlays.length ? "Cabling and overlay cable" : "Cabling", days: Math.max(1, Math.ceil(q.durations.cabling)), basis: `${round(q.ductKm, 2)} km of lead-in${overlays.length ? ` and ${round(overlays.reduce((s, o) => s + o.km, 0), 2)} km of overlay` : ""}` });
  phases.push({ label: "Splicing", days: Math.max(1, Math.ceil(q.durations.splicing)), basis: `${q.splices} fusion splices at about 96 a crew-day` });
  phases.push({ label: "Bidirectional OTDR acceptance", days: 1, basis: ACCEPTANCE.text });
  phases.push({ label: "Handover: ready for service", days: 1, basis: "test report and fibre records to the client" });
  const timed = schedule(phases, now);
  const days = timed.reduce((s, p) => s + p.days, 0);
  const due = addWorkingDays(now, days);
  return {
    regime: "project",
    workingDays: days,
    workDays: days,
    dueAt: new Date(due).toISOString(),
    phases: timed,
    r5: { applies: false, targetDays: SLA.supplyWorkingDays, dueAt: new Date(r5Due).toISOString(), versusR5: days - SLA.supplyWorkingDays },
    text: `${civil ? "New lead-in civil works" : overlays.length ? "Overlay cable on a full cable" : "In-venue works"}: a project of about ${days} working days, ready by ${dayText(due)}; R5's ${SLA.supplyWorkingDays} working days apply once the building is ready for service (the date is agreed after the survey)`,
  };
}
// ---------- the design ----------
export function clientOf(value) {
  const q = lower(value);
  if (!q) return null;
  return CLIENT[String(value).trim().toUpperCase()] ?? CLIENTS.find((c) => lower(c.short) === q || lower(c.name) === q) ?? CLIENTS.find((c) => lower(`${c.name} ${c.short}`).includes(q)) ?? null;
}

function liveWorks() {
  try {
    const list = qnbn.permits().filter((p) => p.state !== "closed");
    if (list.length) return list;
  } catch {
    // the records are not ready: the twin's own permits stand in
  }
  return NETWORK.permits.map((p) => ({ ...p, state: "active", risk: null }));
}

/** Third-party works (dig permits) on the part of each cable a route uses. */
function worksOn(route, works) {
  const out = [];
  for (const p of works) {
    const portion = route.portions.find((x) => x.segment === p.segment);
    if (!portion || p.km < Math.min(portion.from, portion.to) - 0.5 || p.km > Math.max(portion.from, portion.to) + 0.5) continue;
    out.push({ id: p.id, holder: p.holder, project: p.project ?? null, segment: p.segment, km: p.km, lat: p.lat, lon: p.lon, risk: p.risk ?? null, state: p.state ?? "active", endsAt: typeof p.endsAt === "number" ? new Date(p.endsAt).toISOString() : (p.endsAt ?? null) });
  }
  return out.sort((x, y) => (y.risk ?? 0.5) - (x.risk ?? 0.5));
}

const lineOf = (route, a, b, apA, apB) => join(a.type === "site" ? [] : [[a.lat, a.lon], [apA.lat, apA.lon]], route.points, b.type === "site" ? [] : [[apB.lat, apB.lon], [b.lat, b.lon]]);
/** On-net (a QNBN site, a ready-for-service building, or a drop through QNBN's duct), near-net (up to 1 km of new lead-in) or off-net. */
export function netStatus(end, lead) {
  if (end.type === "site") return end.venue ? "venue" : "on-net";
  if (end.rfs || lead?.existing || lead?.drop) return "on-net";
  return (lead?.routeKm ?? Infinity) <= 1 ? "near-net" : "off-net";
}
const NET_TEXT = { "on-net": "On-net", "near-net": "Near-net", "off-net": "Off-net", venue: "On-net venue" };
const endSummary = (end, ap, lead, permits) => {
  const net = netStatus(end, lead);
  return { ...end, net, netText: NET_TEXT[net], onNet: net === "on-net", access: ap ? { ...ap, lat: round(ap.lat, 6), lon: round(ap.lon, 6) } : null, leadIn: lead, permits };
};

function routeSummary(route, state, works) {
  return {
    km: route.km,
    segments: route.segments,
    sites: route.sites,
    siteNames: route.sites.map((s) => SITE[s]?.name ?? s),
    cables: cablesOf(route, state),
    overlays: route.overlays,
    capacityRouted: route.capacityRouted,
    shortestKm: route.shortestKm,
    points: fivePlaces(route.points),
    works: worksOn(route, works),
  };
}

function designMap(d) {
  const lines = [];
  const points = [];
  const { a, b } = d.ends;
  const lead = (end, label, tone) => {
    if (end.type === "site" || !end.access) return;
    const l = end.leadIn;
    lines.push({ id: `lead-${label}`, points: [[end.lat, end.lon], [end.access.lat, end.access.lon]], tone, dashed: !l?.existing, label: l?.existing ? "Existing lead-in" : `New lead-in ${distanceText(l?.routeKm ?? 0)}` });
  };
  lines.push({ id: "main", points: d.route.points, tone: "focus", label: `Main route ${round(d.route.totalKm, 1)} km` });
  lead(a, "a", a.leadIn?.existing ? "info" : "ai");
  lead(b, "b", b.leadIn?.existing ? "info" : "ai");
  for (const o of d.route.overlays) lines.push({ id: `overlay-${o.segment}`, points: SEGMENT[o.segment].points, tone: "warn", label: `Overlay on ${o.segment}` });
  if (d.diverse?.feasible) {
    lines.push({ id: "diverse", points: d.diverse.route.points, tone: "reroute", dashed: true, label: "Diverse route" });
    for (const [key, end] of [["a", a], ["b", b]]) {
      const de = d.diverse.ends[key];
      if (end.type !== "site" && de.access) lines.push({ id: `lead-d${key}`, points: [[end.lat, end.lon], [de.access.lat, de.access.lon]], tone: "reroute", dashed: true, label: "Second entry" });
    }
  }
  points.push({ id: a.id, lat: a.lat, lon: a.lon, kind: "site", tone: "info", label: `A · ${a.name}`, detail: a.detail });
  points.push({ id: b.id, lat: b.lat, lon: b.lon, kind: "site", tone: "info", label: `B · ${b.name}`, detail: b.detail });
  const tap = (ap, tone, label) => ap && ap.type !== "site" && points.push({ id: ap.id, lat: ap.lat, lon: ap.lon, kind: "closure", tone: ap.type === "midspan" ? "warn" : tone, label, detail: ap.detail });
  tap(a.access, "info", `A access · ${a.access?.name}`);
  tap(b.access, "info", `B access · ${b.access?.name}`);
  if (d.diverse?.feasible) {
    tap(d.diverse.ends.a.access, "reroute", "A second entry");
    tap(d.diverse.ends.b.access, "reroute", "B second entry");
  }
  const endSites = new Set([a.site, b.site].filter(Boolean));
  for (const s of new Set([...d.route.sites, ...(d.diverse?.feasible ? d.diverse.route.sites : [])])) if (!endSites.has(s) && SITE[s]) points.push({ id: s, lat: SITE[s].lat, lon: SITE[s].lon, kind: "site", tone: "muted", label: SITE[s].name, detail: SITE[s].detail });
  for (const w of [...d.route.works, ...(d.diverse?.feasible ? d.diverse.route.works : [])].slice(0, 8)) points.push({ id: w.id, lat: w.lat, lon: w.lon, kind: "permit", tone: (w.risk ?? 0.5) >= 0.7 ? "bad" : "warn", label: w.id, detail: `${w.holder} · ${w.segment} at ${w.km} km` });
  for (const c of [...d.route.cables, ...(d.diverse?.feasible ? d.diverse.route.cables : [])].filter((x) => x.status === "degraded" || x.status === "at_risk")) {
    const at = pointAt(SEGMENT[c.id].points, c.faultKm ?? LENGTH[c.id] / 2);
    points.push({ id: `${c.id}-${c.status}`, lat: at[0], lon: at[1], kind: "fault", tone: c.status === "degraded" ? "warn" : "risk", label: `${c.id} ${c.status === "degraded" ? "degrading" : "at risk"}`, pulse: true });
  }
  const all = [...lines.flatMap((l) => l.points), ...points.map((p) => [p.lat, p.lon])];
  return mapOf(`${a.name} ↔ ${b.name}`, {
    bbox: frame(all, { pad: 0.3, minKm: 2.5 }),
    lines,
    points,
    legend: [
      { tone: "focus", label: "Main route" },
      ...(d.diverse?.feasible ? [{ tone: "reroute", label: "Diverse route and second entry" }] : []),
      { tone: "ai", label: "New lead-in" },
      { tone: "info", label: "Existing lead-in" },
      { tone: "warn", label: "New joint", kind: "closure" },
      ...(d.route.works.length ? [{ tone: "bad", label: "Third-party works", kind: "permit" }] : []),
    ],
    caption: d.summary,
  });
}

/**
 * Designs a connection: `from` and `to` (a site, a place or a point), `product`, `connections`, `client` and `diverse`.
 * Pure: `twin` (a snapshot of the network twin), `now` and `works` (the dig permits) can be given; nothing is saved.
 */
export function designConnection(input = {}, { twin = null, now = Date.now(), works = null } = {}) {
  const state = twin ?? twinSnapshot();
  const product = DESIGNABLE.includes(input.product) ? input.product : "P2P-2";
  const connections = Math.max(1, Math.min(48, Math.round(Number(input.connections) || 1)));
  const need = (PRODUCTS[product].fibres ?? 2) * connections;
  const client = input.client ? clientOf(input.client) : null;
  if (input.client && !client) throw fail(404, `No QNBN client matches “${clip(input.client, 40)}”`);
  const a = resolveEnd(input.from, "A-end");
  const b = resolveEnd(input.to, "B-end");
  if (a.id === b.id || haversine([a.lat, a.lon], [b.lat, b.lon]) < 0.02) throw fail(400, "The A-end and the B-end are the same place: choose two different ends");
  const wantDiverse = input.diverse === true || input.diverse === "true" || input.diverse === 1;
  const ends = [a, b];
  const permitsDug = works ?? liveWorks();

  const apOf = (end) => accessPointOf(end, state, need, end.rfs ? { types: ["site", "closure"] } : {}) ?? accessPointOf(end, state, need);
  const apA = apOf(a);
  const apB = apOf(b);
  if (!apA || !apB) throw fail(422, `No access point with ${need} spare fibres within ${MAX_LEAD_KM} km of ${(!apA ? a : b).name}`);
  const leadA = leadInBuild(a, apA, { existing: a.rfs, need });
  const leadB = leadInBuild(b, apB, { existing: b.rfs, need });
  const main = routeFor(apA, apB, state, need);
  if (!main) throw fail(409, `No route over the cables that are up joins ${a.name} and ${b.name}${state.down.size ? ` (${[...state.down].join(", ")} cut)` : ""}`);
  const mainPermits = [...permitsFor(a, leadA, apA), ...permitsFor(b, leadB, apB)];
  const mainLoss = lossBudget(main, [leadA, leadB], ends, state);
  const qMain = quantities({ need, leads: [leadA, leadB], route: main, ends });
  const capexMain = capexOf(qMain, mainPermits);
  const leadMain = leadTimeOf({ ends, leads: [leadA, leadB], permits: mainPermits, q: qMain, overlays: main.overlays, now });

  let diverse = null;
  if (wantDiverse) {
    const dd = diverseDesign(a, b, main, { a: apA, b: apB }, state, need);
    if (!dd.feasible) diverse = { requested: true, feasible: false, reason: dd.reason };
    else {
      const dLeadA = leadInBuild(a, dd.access.a, { second: true, need });
      const dLeadB = leadInBuild(b, dd.access.b, { second: true, need });
      const dPermits = [...(a.type === "site" ? [] : permitsFor(a, dLeadA, dd.access.a)), ...(b.type === "site" ? [] : permitsFor(b, dLeadB, dd.access.b))];
      const qD = quantities({ need, leads: [dLeadA, dLeadB], route: dd.route, ends });
      const separation = dd.separation ?? null;
      const close = separation != null && separation < 0.05;
      const sharedNames = [...dd.shared.cables, ...dd.shared.sites.map((s) => SITE[s]?.name ?? s)];
      const none = dd.shared.none && !close;
      diverse = {
        requested: true,
        feasible: true,
        ends: { a: { access: a.type === "site" ? null : dd.access.a, leadIn: dLeadA, permits: dPermits.filter((p) => p.end === a.name) }, b: { access: b.type === "site" ? null : dd.access.b, leadIn: dLeadB, permits: dPermits.filter((p) => p.end === b.name) } },
        route: { ...routeSummary(dd.route, state, permitsDug), totalKm: round(dd.route.km + (dLeadA?.routeKm ?? 0) + (dLeadB?.routeKm ?? 0), 2) },
        shared: { ...dd.shared, none, close, separationKm: separation, text: none ? `No shared cable or central office${separation != null ? `; the two routes are never closer than ${distanceText(separation)} apart away from the ends` : ""}${a.type !== "site" || b.type !== "site" ? ", with a second building entry in its own duct" : ""}` : sharedNames.length ? `Not fully diverse: both routes use ${sharedNames.join(", ")}` : `Not fully diverse: the two routes come within ${distanceText(separation)} of each other away from the ends (a shared trench or street)` },
        loss: lossBudget(dd.route, [dLeadA, dLeadB], ends, state),
        quantities: qD,
        capex: capexOf(qD, dPermits),
        leadTime: leadTimeOf({ ends, leads: [dLeadA, dLeadB], permits: dPermits, q: qD, overlays: dd.route.overlays, now }),
        permits: dPermits,
      };
    }
  }

  const price = priceOf({ product, a, b, connections, client, diverse: Boolean(diverse?.feasible) });
  const capexTotal = capexMain.totalQar + (diverse?.feasible ? diverse.capex.totalQar : 0);
  const overall = diverse?.feasible && diverse.leadTime.workingDays > leadMain.workingDays ? diverse.leadTime : leadMain;
  const near = (end, not = null) => NETWORK.sites.filter((s) => ACCESS_KINDS.has(s.kind) && s.id !== not).sort((x, y) => haversine([end.lat, end.lon], [x.lat, x.lon]) - haversine([end.lat, end.lon], [y.lat, y.lon]))[0].id;
  const otherEnd = (ap, not) => (ap.segment ? [SEGMENT[ap.segment].from, SEGMENT[ap.segment].to].find((s) => s !== not && ACCESS_KINDS.has(SITE[s].kind)) : null);
  let siteA = a.type === "site" ? a.site : (main.sites[0] ?? near(a));
  let siteB = b.type === "site" ? b.site : (main.sites.at(-1) ?? near(b));
  // QNBN's order records join two sites: a building reached through the other end's site is recorded at its own nearest one.
  if (siteA === siteB && a.type !== "site") siteA = otherEnd(apA, siteB) ?? near(a, siteB);
  else if (siteA === siteB && b.type !== "site") siteB = otherEnd(apB, siteA) ?? near(b, siteA);

  const warnings = [];
  const isCoPop = (e) => e.type === "site" && ["co", "pop"].includes(e.kind);
  if (product === "P2P-1F" && !isCoPop(a) && !isCoPop(b)) warnings.push("P2P-1F (tariff R-03) runs from the client's site to a QNBN CO/PoP where the client is collocated: make one end a central office or POP, or choose P2P-2.");
  if (product === "CO-CO" && !(a.type === "site" && ACCESS_KINDS.has(a.kind) && b.type === "site" && ACCESS_KINDS.has(b.kind))) warnings.push("A CO-CO link joins two of QNBN's own sites (central offices, POPs or data centres): for a client's building choose P2P-2.");
  if (wantDiverse && diverse && !diverse.feasible) warnings.push(`No diverse route: ${diverse.reason}.`);
  if (diverse?.feasible && !diverse.shared.none) warnings.push(diverse.shared.text);
  if (diverse?.feasible) {
    for (const [end, k] of [[a, "a"], [b, "b"]]) {
      const l = diverse.ends[k].leadIn;
      if (l && !l.existing && l.metres > 3000) warnings.push(`The second building entry at ${end.name} needs ${distanceText(l.routeKm)} of new duct to ${diverse.ends[k].access?.name ?? "the nearest other cable"}: the diverse route is a civil-works project of its own (${diverse.leadTime.workingDays} working days).`);
    }
  }
  for (const w of [mainLoss, diverse?.loss].filter(Boolean)) for (const x of w.wavelengths.filter((y) => !y.pass)) warnings.push(`At ${x.nm} nm the expected loss (${x.expectedDb} dB) exceeds QNBN's acceptance limit (${x.limitDb} dB): repair the degrading cable or route around it before the test.`);
  if (main.overlays.length) warnings.push(`${main.overlays.map((o) => `${o.segment} has ${o.spare} spare fibres for ${o.need} needed`).join("; ")}: an overlay cable goes into its spare duct.`);
  warnings.push(...price.notes.filter((n) => /project analysis|not offered|batches|demonstration/i.test(n)));

  const d = {
    version: 1,
    client: client ? { id: client.id, name: client.name, short: client.short, sector: client.sector, education: client.education, contact: client.contact } : null,
    product,
    productName: PRODUCTS[product].name,
    tariff: PRODUCTS[product].tariff,
    connections,
    fibres: need,
    diverseRequested: wantDiverse,
    ends: { a: { ...endSummary(a, apA, leadA, mainPermits.filter((p) => p.end === a.name)), orderSite: siteA }, b: { ...endSummary(b, apB, leadB, mainPermits.filter((p) => p.end === b.name)), orderSite: siteB } },
    route: { ...routeSummary(main, state, permitsDug), totalKm: round(main.km + (leadA?.routeKm ?? 0) + (leadB?.routeKm ?? 0), 2) },
    diverse,
    loss: { main: mainLoss, diverse: diverse?.feasible ? diverse.loss : null },
    boq: { rows: boqRows(qMain, diverse?.feasible ? diverse.quantities : null), main: qMain, diverse: diverse?.feasible ? diverse.quantities : null },
    capex: { main: capexMain, diverse: diverse?.feasible ? diverse.capex : null, totalQar: capexTotal, paybackMonths: price.mrc > 0 ? round(capexTotal / price.mrc, 1) : null },
    price,
    leadTime: { main: leadMain, diverse: diverse?.feasible ? diverse.leadTime : null, overall },
    permits: [...mainPermits, ...(diverse?.feasible ? diverse.permits : [])],
    warnings: [...new Set(warnings)],
    designedAt: new Date(now).toISOString(),
  };
  const leadText = (l) => (l.regime === "R5" ? `R5, ready in ${SLA.supplyWorkingDays} working days` : `${l.workingDays} working days (project)`);
  d.summary = `${a.name} ↔ ${b.name}: ${round(d.route.totalKm, 1)} km${diverse?.feasible ? ` with a diverse route of ${round(diverse.route.totalKm, 1)} km` : ""} · ${qar(price.mrc)} a month · ${leadText(leadMain)}${overall !== leadMain ? ` (the diverse route ${overall.workingDays} working days)` : ""}`;
  d.map = designMap(d);
  return d;
}
// ---------- the proposal: a QNBN-branded quote to open, print or save as PDF ----------
const esc = (text) => String(text ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const num = (n, d = 0) => Number(n ?? 0).toLocaleString("en-US", { maximumFractionDigits: d });

/** The design on a map, as inline SVG: Qatar's land from the coverage cells, QNBN's cables, the routes and the ends. */
function proposalSvg(d) {
  const LAT0 = 25.3;
  const LON0 = 51.2;
  const KX = 111.32 * Math.cos(toRad(LAT0));
  const KY = 110.574;
  const proj = (lat, lon) => [(lon - LON0) * KX, (LAT0 - lat) * KY];
  const [minLon, minLat, maxLon, maxLat] = d.map.bbox;
  const [x0, y1] = proj(minLat, minLon);
  const [x1, y0] = proj(maxLat, maxLon);
  const box = { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
  const aspect = 2.2;
  if (box.w / box.h < aspect) {
    const w = box.h * aspect;
    box.x -= (w - box.w) / 2;
    box.w = w;
  } else {
    const h = box.w / aspect;
    box.y -= (h - box.h) / 2;
    box.h = h;
  }
  const u = box.w / 980;
  const inBox = (lat, lon, pad = 2) => {
    const [x, y] = proj(lat, lon);
    return x > box.x - pad && x < box.x + box.w + pad && y > box.y - pad && y < box.y + box.h + pad;
  };
  const path = (pts) => pts.map(([lat, lon], i) => `${i ? "L" : "M"}${proj(lat, lon).map((v) => v.toFixed(3)).join(",")}`).join("");
  const r = 1.5 * 0.96;
  const land = NETWORK.hexes
    .filter((h) => inBox(h.lat, h.lon, 2.5))
    .map((h) => {
      const [cx, cy] = proj(h.lat, h.lon);
      let s = "";
      for (let i = 0; i < 6; i++) {
        const a = ((-90 + 60 * i) * Math.PI) / 180;
        s += `${i ? "L" : "M"}${(cx + r * Math.cos(a)).toFixed(2)},${(cy + r * Math.sin(a)).toFixed(2)}`;
      }
      return `${s}Z`;
    })
    .join("");
  const cables = NETWORK.segments.filter((s) => s.points.some(([la, lo]) => inBox(la, lo, 6))).map((s) => `<path d="${path(s.points)}" class="cable"/>`).join("");
  const lines = d.map.lines.map((l) => `<path d="${path(l.points)}" class="ln ln-${esc(l.tone)}${l.dashed ? " dash" : ""}"/>`).join("");
  const marks = d.map.points
    .map((p) => {
      const [x, y] = proj(p.lat, p.lon);
      const big = p.kind === "site" && p.tone !== "muted";
      const shape = p.kind === "permit" ? `<rect x="${(x - 3.6 * u).toFixed(3)}" y="${(y - 3.6 * u).toFixed(3)}" width="${(7.2 * u).toFixed(3)}" height="${(7.2 * u).toFixed(3)}" transform="rotate(45 ${x.toFixed(3)} ${y.toFixed(3)})" class="pt pt-${esc(p.tone)}"/>` : `<circle cx="${x.toFixed(3)}" cy="${y.toFixed(3)}" r="${((big ? 5 : p.kind === "closure" ? 3.2 : 3.6) * u).toFixed(3)}" class="pt pt-${esc(p.tone)}"/>`;
      const label = big || p.kind === "permit" ? `<text x="${(x + 8 * u).toFixed(3)}" y="${(y + 4 * u).toFixed(3)}" font-size="${(12 * u).toFixed(3)}" style="stroke-width:${(3.2 * u).toFixed(3)}">${esc(clip(p.label, 46))}</text>` : "";
      return shape + label;
    })
    .join("");
  return `<svg class="map" viewBox="${box.x.toFixed(3)} ${box.y.toFixed(3)} ${box.w.toFixed(3)} ${box.h.toFixed(3)}" role="img" aria-label="${esc(d.map.title)}" preserveAspectRatio="xMidYMid meet"><rect x="${box.x}" y="${box.y}" width="${box.w}" height="${box.h}" class="sea"/><path d="${land}" class="land"/>${cables}${lines}${marks}</svg>`;
}

const PROPOSAL_CSS = `
:root{--ink:#0f172a;--ink2:#334155;--ink3:#64748b;--line:#e2e8f0;--brand:#0b2a5b;--accent:#0b5cad;--teal:#0d9488;--warn:#b45309;--ok:#047857;--bad:#b91c1c}
*{box-sizing:border-box}body{margin:0;background:#eef2f7;color:var(--ink);font:13px/1.5 "Segoe UI",system-ui,sans-serif}
.toolbar{position:sticky;top:0;z-index:2;display:flex;justify-content:flex-end;gap:8px;padding:10px 24px;background:rgb(238 242 247 / .92);backdrop-filter:blur(6px)}
.toolbar button{border:0;border-radius:8px;padding:8px 14px;background:var(--accent);color:#fff;font:600 13px "Segoe UI",sans-serif;cursor:pointer}
.sheet{max-width:1080px;margin:0 auto 32px;padding:0 0 28px;background:#fff;box-shadow:0 10px 40px -20px rgb(15 23 42 / .35)}
.band{display:flex;align-items:center;gap:24px;padding:26px 36px;border-bottom:4px solid var(--accent);background:linear-gradient(120deg,#fff 0%,#f4f8fd 100%)}
.band img{height:46px}.band .eyebrow{color:var(--accent);font:700 11px/1 "Segoe UI",sans-serif;letter-spacing:.16em;text-transform:uppercase}
.band h1{margin:6px 0 4px;font:650 24px/1.2 "Segoe UI",sans-serif}.band p{margin:0;color:var(--ink3)}
section{padding:18px 36px 4px}h2{margin:0 0 10px;color:var(--brand);font:650 15px/1.3 "Segoe UI",sans-serif;border-bottom:1px solid var(--line);padding-bottom:6px}
.parties{display:grid;grid-template-columns:repeat(3,1fr);gap:16px}.parties div{border:1px solid var(--line);border-radius:10px;padding:10px 12px}.parties b{display:block;color:var(--ink3);font-size:10.5px;letter-spacing:.08em;text-transform:uppercase}
.kpis{display:grid;grid-template-columns:repeat(6,1fr);gap:10px}.kpi{border:1px solid var(--line);border-radius:10px;padding:10px 12px;background:#f8fafc}.kpi span{display:block;color:var(--ink3);font-size:10.5px;letter-spacing:.06em;text-transform:uppercase}.kpi strong{display:block;margin-top:4px;font:650 17px/1.2 "Segoe UI",sans-serif}.kpi small{color:var(--ink3)}
.map{display:block;width:100%;height:auto;border:1px solid var(--line);border-radius:12px;background:#dbe7f3}
.sea{fill:#dce8f5}.land{fill:#f6f3ea;stroke:#e7e1d1;stroke-width:.6px;vector-effect:non-scaling-stroke}.cable{fill:none;stroke:#94a3b8;stroke-width:1.1px;opacity:.75;vector-effect:non-scaling-stroke}
.ln{fill:none;stroke-width:4px;stroke-linecap:round;stroke-linejoin:round;vector-effect:non-scaling-stroke}.ln.dash{stroke-dasharray:9 6;stroke-width:3px}
.ln-focus{stroke:#0b5cad}.ln-reroute{stroke:#059669}.ln-ai{stroke:#7c3aed}.ln-ok{stroke:#0d9488}.ln-warn{stroke:#d97706}
.pt{stroke:#fff;stroke-width:1.5px;vector-effect:non-scaling-stroke}.pt-info{fill:#0f172a}.pt-ok{fill:#0d9488}.pt-warn{fill:#d97706}.pt-reroute{fill:#059669}.pt-muted{fill:#64748b}.pt-bad{fill:#dc2626}.pt-risk{fill:#ea580c}
svg text{fill:#0f172a;font-family:"Segoe UI",sans-serif;font-weight:600;paint-order:stroke;stroke:#fff}
.legend{display:flex;flex-wrap:wrap;gap:14px;margin:8px 0 0;padding:0;list-style:none;color:var(--ink2);font-size:12px}.legend i{display:inline-block;width:18px;height:4px;margin-right:6px;vertical-align:middle;border-radius:2px}
table{width:100%;border-collapse:collapse;font-size:12.5px}th{padding:7px 8px;border-bottom:1px solid var(--line);color:var(--ink3);font-size:10.5px;letter-spacing:.06em;text-align:left;text-transform:uppercase}td{padding:7px 8px;border-bottom:1px solid #f1f5f9;vertical-align:top}td.n,th.n{text-align:right;white-space:nowrap;font-variant-numeric:tabular-nums}tr.total td{border-top:2px solid var(--ink);font-weight:700}
.two{display:grid;grid-template-columns:1fr 1fr;gap:22px}.note{color:var(--ink3);font-size:12px}.pill{display:inline-block;padding:1px 8px;border-radius:999px;background:#eef2ff;color:#3730a3;font-size:11px;font-weight:650}.pill.ok{background:#ecfdf5;color:var(--ok)}.pill.warn{background:#fffbeb;color:var(--warn)}
ul.terms{margin:0;padding-left:18px;color:var(--ink2)}ul.terms li{margin:3px 0}
footer{margin:20px 36px 0;padding-top:12px;border-top:1px solid var(--line);color:var(--ink3);font-size:11.5px;display:flex;justify-content:space-between;gap:16px}
@media print{body{background:#fff}.toolbar{display:none}.sheet{box-shadow:none;margin:0;max-width:none}section{break-inside:avoid}@page{size:A4;margin:12mm}}
@media (max-width:820px){.kpis{grid-template-columns:repeat(2,1fr)}.two,.parties{grid-template-columns:1fr}}
`;

/** The design as a QNBN proposal and quotation: complete, standalone and printable. */
export function proposalHtml(d, { now = Date.now() } = {}) {
  const { a, b } = d.ends;
  const p = d.price;
  const issued = d.at ?? d.designedAt ?? new Date(now).toISOString();
  const validTo = addWorkingDays(Date.parse(issued), 22);
  const lead = d.leadTime.overall;
  const quoteRows = (q, label) =>
    q.lines
      .map((l) => `<tr><td>${esc(label ? `${label}: ` : "")}${esc(l.label)}</td><td class="n">${num(l.qty)}</td><td class="n">${esc(qar(l.unit))}</td><td class="n">${l.monthly ? esc(qar(l.unit * l.qty)) : ""}</td><td class="n">${l.monthly ? "" : esc(qar(l.unit * l.qty))}</td></tr>`)
      .join("");
  const diverseLines = p.withDiverse ? `<tr><td colspan="5" class="note">The main and diverse routes together: the diverse route is priced as ${p.connections === 1 ? "a second connection" : `${p.connections} more connections`} on the same tariff, ordered with the first (main route alone: ${esc(qar(p.main.mrc))} a month, ${esc(qar(p.main.nrc))} set-up).</td></tr>` : "";
  const endRow = (end, label) => {
    const l = end.leadIn;
    return `<tr><td><b>${label}</b><br>${esc(end.name)}<br><span class="note">${esc(end.detail)}</span></td><td><span class="pill ${end.onNet ? "ok" : "warn"}">${esc(end.netText)}</span><br>${end.access && end.type !== "site" ? esc(end.access.name) : "QNBN site"}</td><td>${l ? `${esc(l.note)}<br><span class="note">${esc(l.basis)}</span>` : "At the site's ODF"}</td></tr>`;
  };
  const cableRows = d.route.cables.map((c) => `<tr><td>${esc(c.id)}</td><td>${esc(c.name)}</td><td>${esc(c.tier)}</td><td class="n">${num(c.km, 2)} km</td><td class="n">${c.fibres}</td></tr>`).join("");
  const works = d.boq.rows.filter((r) => r.key !== "labour").map((r) => `<tr><td>${esc(r.label)}</td><td class="n">${num(r.main, 2)}</td><td class="n">${d.diverse?.feasible ? num(r.diverse, 2) : "–"}</td><td>${esc(r.unit)}</td></tr>`).join("");
  const phases = lead.phases.map((x) => `<tr><td>${esc(x.label)}</td><td class="n">${x.days}</td><td>${esc(dayText(Date.parse(x.start)))}</td><td>${esc(dayText(Date.parse(x.end)))}</td></tr>`).join("");
  const permits = d.permits.length ? d.permits.map((x) => `<tr><td>${esc(x.authority)}</td><td>${esc(x.name)}</td><td>${esc(x.why)}</td><td class="n">${x.days}</td></tr>`).join("") : `<tr><td colspan="4" class="note">No permits: both ends are on QNBN's network and no civil works are needed.</td></tr>`;
  const loss = d.loss.main;
  const lossRows = loss.wavelengths.map((w) => `<tr><td>${w.nm} nm</td><td class="n">${w.expectedDb} dB</td><td class="n">${w.limitDb} dB</td><td class="n">${w.marginDb} dB</td></tr>`).join("");
  const minTerm = p.minimumTermMonths >= 12 ? `${p.minimumTermMonths / 12} years` : `${p.minimumTermMonths} months`;
  const credits = creditBands();
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>QNBN proposal ${esc(d.id ?? "")} · ${esc(a.name)} ↔ ${esc(b.name)}</title><link rel="icon" href="/brand/qnbn-favicon.png"><style>${PROPOSAL_CSS}</style></head><body>
<div class="toolbar"><button type="button" onclick="window.print()">Print or save as PDF</button></div>
<main class="sheet">
<header class="band"><img src="/brand/qnbn-wordmark.png" alt="Qatar National Broadband Network"><div><span class="eyebrow">Proposal and quotation · ${esc(p.tariff)}</span><h1>${esc(a.name)} ↔ ${esc(b.name)}</h1><p>${esc(d.id ?? "Draft")} · issued ${esc(dayText(Date.parse(issued)))} · valid until ${esc(dayText(validTo))}</p></div></header>
<section class="parties"><div><b>Prepared for</b>${esc(d.client?.name ?? "A QNBN client")}<br><span class="note">${esc(d.client?.sector ?? "")}</span></div><div><b>Service</b>${num(d.connections)} × ${esc(d.productName)}<br><span class="note">${d.fibres} fibres · ${d.diverse?.feasible ? "with a diverse route" : "single route"}</span></div><div><b>Prepared by</b>QNBN Network Planning · Reem, Service Delivery<br><span class="note">${esc(d.by ? `for ${d.by}` : "Key Account Manager: Noor Al-Jaber")}</span></div></section>
<section class="kpis"><div class="kpi"><span>Monthly charge</span><strong>${esc(qar(p.mrc))}</strong><small>${esc(p.band ?? "")}</small></div><div class="kpi"><span>Set-up</span><strong>${esc(qar(p.nrc))}</strong><small>one-off</small></div><div class="kpi"><span>First year</span><strong>${esc(qar(p.firstYear))}</strong><small>minimum term ${esc(minTerm)}</small></div><div class="kpi"><span>Ready for service</span><strong>${esc(dayText(Date.parse(lead.dueAt)))}</strong><small>${lead.regime === "R5" ? `R5 · ${SLA.supplyWorkingDays} working days` : `${lead.workingDays} working days`}</small></div><div class="kpi"><span>Route</span><strong>${num(d.route.totalKm, 1)} km</strong><small>${num(p.radialKm, 1)} km radial</small></div><div class="kpi"><span>Diverse route</span><strong>${d.diverse?.feasible ? `${num(d.diverse.route.totalKm, 1)} km` : "–"}</strong><small>${d.diverse?.feasible ? (d.diverse.shared.none ? "shares no cable or site" : "partly shared") : d.diverseRequested ? "not available" : "not requested"}</small></div></section>
<section><h2>The route</h2>${proposalSvg(d)}<ul class="legend">${d.map.legend.map((l) => `<li><i style="background:${{ focus: "#0b5cad", reroute: "#059669", ai: "#7c3aed", ok: "#0d9488", warn: "#d97706", bad: "#dc2626" }[l.tone] ?? "#64748b"}"></i>${esc(l.label)}</li>`).join("")}</ul></section>
<section class="two"><div><h2>Ends and building entries</h2><table><thead><tr><th>End</th><th>Network</th><th>Lead-in</th></tr></thead><tbody>${endRow(a, "A-end")}${endRow(b, "B-end")}</tbody></table></div><div><h2>Cables on the main route</h2><table><thead><tr><th>Cable</th><th>Route</th><th>Tier</th><th class="n">Length</th><th class="n">Fibres</th></tr></thead><tbody>${cableRows}</tbody></table><p class="note">${d.route.siteNames.length ? `Through ${esc(d.route.siteNames.join(", "))}.` : "Along a single cable."} ${d.diverse?.feasible ? esc(d.diverse.shared.text) : ""}</p></div></section>
<section><h2>Price at QNBN's published tariff</h2><table><thead><tr><th>Item</th><th class="n">Qty</th><th class="n">Unit</th><th class="n">Monthly</th><th class="n">One-off</th></tr></thead><tbody>${diverseLines}${quoteRows(p.withDiverse ?? p.main, "")}<tr class="total"><td>Total</td><td></td><td></td><td class="n">${esc(qar(p.mrc))}</td><td class="n">${esc(qar(p.nrc))}</td></tr></tbody></table><p class="note">${esc(p.basis)} ${esc(p.notes.join(" "))}</p></section>
<section class="two"><div><h2>Works QNBN carries out</h2><table><thead><tr><th>Item</th><th class="n">Main</th><th class="n">Diverse</th><th>Unit</th></tr></thead><tbody>${works}</tbody></table><p class="note">Civil works beyond the ordinary set-up are confirmed after the joint survey.</p></div><div><h2>Lead time</h2><table><thead><tr><th>Phase</th><th class="n">Working days</th><th>From</th><th>To</th></tr></thead><tbody>${phases}</tbody></table><p class="note">${esc(lead.text)}.</p></div></section>
<section class="two"><div><h2>Permits and wayleaves</h2><table><thead><tr><th>Authority</th><th>Permit</th><th>Why</th><th class="n">Working days</th></tr></thead><tbody>${permits}</tbody></table></div><div><h2>Acceptance test and optics</h2><table><thead><tr><th>Wavelength</th><th class="n">Expected</th><th class="n">QNBN limit</th><th class="n">Margin</th></tr></thead><tbody>${lossRows}</tbody></table><p class="note">${esc(loss.basis)} Optic to plan for: ${esc(loss.optic.why)}.</p></div></section>
<section><h2>Terms</h2><ul class="terms">
<li>Prices from QNBN's CRA-approved tariff ${esc(p.tariff)}: the monthly charge follows the radial distance band between the two ends; set-up is per connection (ordinary provisioning); patching QAR ${SLA.patchingQar} per patch point (patch cable up to 10 m).</li>
<li>Minimum term ${esc(minTerm)}; disconnection is charged at ${Math.round(SLA.disconnectionShare * 100)}% of the set-up; a change of location is a new set-up. Clients run their own active equipment.</li>
<li>Supply (QoS R5): ${percentText(SLA.supplyTarget)} of orders within ${SLA.supplyWorkingDays} working days of a valid order to a ready-for-service building; otherwise the date agreed after the survey. Late supply earns ${lateSupplyRange()} days free of charge.</li>
<li>Fault repair (R6): ${percentText(SLA.frtTarget)} within ${SLA.frtWorkingHours} working hours and ${percentText(SLA.frtTarget2)} within ${SLA.frtWorkingHours2}; service credits of ${credits.shares} of the connection's monthly charge when the repair is up to ${credits.hours} hours late.</li>
<li>Acceptance: a bidirectional OTDR test at 1310 and 1550 nm, ${esc(ACCEPTANCE.text)}; the report is signed at handover.</li>
<li>Excluded from the SLA: scheduled maintenance (notified at least 2 business days ahead; QNBN's own standard is 10 working days), the client's network, force majeure, wayleaves refused, third-party equipment and fibre diversions requested by government agencies or private developers.</li>
<li>Working days are ${esc(workingWeek())}, public holidays excluded. Billing disputes within 30 days of the invoice. This proposal is valid until ${esc(dayText(validTo))}.</li>
</ul></section>
<footer><span>Qatar National Broadband Network · 24/7 service desk 800 7626 · info@qnbn.qa</span><span>${esc(d.id ?? "Draft")} · route and spare fibres from QNBN's network twin; framework works figures are demonstration data</span></footer>
</main></body></html>`;
}
// ---------- the order and its delivery mission ----------
export const DELIVERY_PROCESS = "New dark-fibre order: route, permits, splicing and a quote in one pass (A2A)";

/**
 * The designed delivery process told this order's facts (the Designer's copy is written about one example order): the
 * same steps, agents and partner agents, with this route, these cables, this price and this client. Null when the process
 * no longer has its steps (someone changed it in the Designer).
 */
export function tailorDelivery(base, d, order, contact = null) {
  const s = structuredClone(base);
  const steps = s.steps ?? [];
  const task = steps.find((x) => x.type === "task");
  const ashghal = steps.find((x) => x.type === "partner" && x.partner === "ashghal-permits");
  const crew = steps.find((x) => x.type === "partner" && x.partner === "gulf-fiberworks");
  const approval = steps.find((x) => x.type === "approval");
  const email = steps.find((x) => x.type === "email");
  const record = steps.find((x) => x.type === "d365");
  if (!task || !ashghal || !crew || !email || !record) return null;
  const { a, b } = d.ends;
  const short = d.client?.short ?? "The client";
  const route = `${a.name} to ${b.name}`;
  const cables = d.route.cables.map((c) => c.id).join(", ") || "QNBN's cables";
  const newLeads = [a, b].filter((e) => e.leadIn && !e.leadIn.existing && !e.leadIn.drop);
  const leadText = newLeads.length ? `, and ${newLeads.map((e) => `${num(e.leadIn.metres)} m of new lead-in duct at ${e.name}`).join(" and ")}` : "";
  const joints = d.boq.rows.find((r) => r.key === "splices")?.total ?? d.fibres * 2;
  const ashghalCap = ashghal.capture || "Ashghal reply";
  const crewCap = crew.capture || "Splicing slot";
  const discount = d.connections >= 3 && approval ? Math.round(d.price.firstYear * 0.1) : 0;
  s.name = `New dark-fibre order ${order.id}: route, permits, splicing and a quote in one pass (A2A)`;
  s.description = `${short} orders ${d.connections} × ${d.product} from ${route}. Reem checks the route, asks Ashghal's permits agent about digging on it and Gulf FiberWorks' dispatch agent for the splicing slot${discount ? ", a person approves the volume discount" : ""}, and the client gets the quote with real dates.`;
  task.title = "Feasibility and the route";
  task.detail = `${d.connections} × ${d.product} (${d.fibres} fibres) from ${route}: ${round(d.route.totalKm, 1)} km over ${cables}${d.diverse?.feasible ? `, with a diverse route of ${round(d.diverse.route.totalKm, 1)} km that ${d.diverse.shared.none ? "shares no cable or site" : "is partly shared"}` : ""}. Tariff ${d.tariff}, ${qar(d.price.mrc)} a month (${d.price.band}). Design ${d.id}, order ${order.id}.`;
  ashghal.message = `QNBN plans new fibre connections on the route from ${route} (cables ${cables})${leadText}. Which excavation permits are active or planned on that route in the next six weeks, and is any road closure planned?`;
  crew.message = `New order ${order.id}: ${d.connections} ${d.product} connection${d.connections === 1 ? "" : "s"} on the ${route} route, about ${round(d.route.totalKm, 1)} km. What is your earliest slot for splicing and the bidirectional OTDR acceptance test, and your price for ${num(joints)} fibre joints?`;
  if (approval && discount) {
    approval.title = `Approve a 10% volume discount on ${d.connections} connections`;
    approval.amount = discount;
    approval.detail = `${d.connections} connections ordered together: 10% off the first year (about ${qar(discount)}).`;
  } else if (approval) {
    // One or two connections earn no volume discount: the approval and its "not approved" end are left out.
    for (const x of steps) if (x.next === approval.id) x.next = approval.next;
    const otherwise = approval.otherwise;
    const used = (id) => steps.some((y) => y !== approval && (y.next === id || y.otherwise === id));
    s.steps = steps.filter((x) => x !== approval && !(otherwise && x.id === otherwise && !used(otherwise)));
  }
  if (contact) email.to = contact;
  email.subject = `Your quote for order ${order.id}: ${d.connections} × ${d.product}, ${route}`;
  email.message = `Dear {recipient},\n\nThank you for your request. ${d.connections} × ${d.productName} from ${route} ${d.connections === 1 ? "is" : "are"} feasible: ${round(d.route.totalKm, 1)} km on QNBN's network${d.diverse?.feasible ? `, with a diverse route that ${d.diverse.shared.none ? "shares no cable or central office with the main route" : "is partly shared with the main route"}` : ""}.\n\nPrice (CRA-approved tariff ${d.tariff}): ${qar(d.price.mrc)} a month and ${qar(d.price.nrc)} set-up.\nLead time: ${d.leadTime.overall.text}.\n\nDigging on the route: {${ashghalCap}}\nSplicing and acceptance test: {${crewCap}}\n\n${discount ? `With a 10% volume discount on the first year (about ${qar(discount)}). ` : ""}Your order ${order.id} is registered; your account manager will confirm the dates.\n\n{agent}, QNBN`;
  record.title = `Quote sent to ${short}: ${d.connections} × ${d.product}, ${route} (${order.id})`;
  record.detail = `Ashghal: {${ashghalCap}}\nGulf FiberWorks: {${crewCap}}\nDesign ${d.id} · order ${order.id} · ${qar(d.price.mrc)} a month`;
  for (const x of s.steps) if (x.type === "end" && x.status === "completed") x.summary = `Quote for ${order.id} sent with permits and splicing checked`;
  return s;
}

/**
 * Starts Reem's delivery mission for a new order, as the person who ordered it; a mission that cannot start is reported.
 * The mission is tagged with the order's context (kind "order"), so the order's AI workforce panels show it.
 */
async function startDelivery(d, order, ctx) {
  try {
    const [{ designer }, { workflows }, { CONTACTS }] = await Promise.all([import("../designer.js"), import("../workflows.js"), import("../personas.js")]);
    const base = designer.editionScenarios().find((x) => x.name === DELIVERY_PROCESS);
    if (!base) return { started: false, statusText: `The process “${DELIVERY_PROCESS}” is not installed in this edition: follow the order in the Order journey` };
    const contact = d.client?.contact && CONTACTS[d.client.contact] ? d.client.contact : CONTACTS.c_account_manager ? "c_account_manager" : null;
    const scenario = tailorDelivery(base, d, order, contact);
    if (!scenario) return { started: false, statusText: "The delivery process was changed in the Designer: start it from there" };
    const run = () => workflows.start("custom", { scenario, guest: null, trigger: "operator" });
    const w = ctx?.asOperator ? await ctx.asOperator(run) : await run();
    if (w?.id) {
      try {
        const { deliveryContext } = await import("./planning-playbooks.js");
        await workflows.update(w.id, (x) => void (x.data.context = { ...deliveryContext(d, order), args: { order: order.id }, by: ctx?.by ?? null, at: new Date().toISOString() }));
      } catch (error) {
        console.warn(`[connection] ${order.id}: the delivery mission could not be tagged with its order: ${error.message}`);
      }
    }
    return { started: true, missionId: w?.id ?? null, statusText: `Reem started “${scenario.name}” (mission ${w?.id})` };
  } catch (error) {
    return { started: false, statusText: `The delivery mission did not start: ${clip(error.message, 200)}` };
  }
}

// ---------- the designs kept ----------
export const designSummary = (d) => ({
  id: d.id,
  at: d.at,
  by: d.by,
  source: d.source,
  status: d.status,
  client: d.client?.short ?? null,
  clientName: d.client?.name ?? null,
  product: d.product,
  connections: d.connections,
  a: d.ends.a.name,
  b: d.ends.b.name,
  km: d.route.totalKm,
  diverse: Boolean(d.diverse?.feasible),
  sharedNone: d.diverse?.feasible ? d.diverse.shared.none : null,
  mrc: d.price.mrc,
  nrc: d.price.nrc,
  capexQar: d.capex.totalQar,
  leadTime: { regime: d.leadTime.overall.regime, workingDays: d.leadTime.overall.workingDays, dueAt: d.leadTime.overall.dueAt },
  orderId: d.orderId,
  missionId: d.missionId,
  summary: d.summary,
});

class ConnectionService {
  events = new EventEmitter();
  #state = { version: 1, seq: SEQ0, designs: [] };
  #write = null;

  #save() {
    this.#write ??= writeQueue(nocFile("connections"), "noc-connections");
    return this.#write(JSON.stringify(this.#state));
  }

  async load() {
    const data = await readJson(nocFile("connections"));
    if (data?.version === 1 && Array.isArray(data.designs)) this.#state = { version: 1, seq: Number.isFinite(data.seq) ? data.seq : SEQ0, designs: data.designs.slice(0, MAX_DESIGNS) };
  }

  start() {}

  async reset() {
    this.#state = { version: 1, seq: SEQ0, designs: [] };
    await this.#save();
    this.events.emit("change", { type: "reset" });
  }

  list({ limit = 30 } = {}) {
    return this.#state.designs.slice(0, limit).map(designSummary);
  }

  get(id) {
    return this.#state.designs.find((d) => d.id === id) ?? null;
  }

  /** The design an order was created from, if any. */
  byOrder(orderId) {
    return this.#state.designs.find((d) => d.orderId === orderId) ?? null;
  }

  /** Designs a connection and keeps it as a proposal (DS-yy-nnnn). */
  async create(input, { by = null, source = "Connection designer", twin = null, now = Date.now() } = {}) {
    const d = designConnection(input, { twin, now });
    d.id = `DS-${dohaDay(now).slice(2, 4)}-${++this.#state.seq}`;
    Object.assign(d, { at: new Date(now).toISOString(), by, source, status: "draft", orderId: null, orderedAt: null, orderedBy: null, missionId: null, missionText: null });
    this.#state.designs = [d, ...this.#state.designs].slice(0, MAX_DESIGNS);
    await this.#save();
    this.events.emit("change", { type: "created", id: d.id });
    return d;
  }

  /**
   * Turns a design into an order in QNBN's records (feasibility, the tariff quote and the supply date there), then starts
   * Reem's delivery mission as the person ordering (`asOperator`), unless `startDelivery` is false.
   */
  async order(id, { by = null, asOperator = null, startDelivery: start = true } = {}) {
    const d = this.get(id);
    if (!d) throw fail(404, `No design ${clip(id, 20)}`);
    if (d.orderId) throw fail(409, `${d.id} is already order ${d.orderId}`);
    if (!d.client) throw fail(400, "Choose the client in the design before ordering it");
    const title = clip(`${d.client.short}: ${d.connections} × ${d.productName.split(" (")[0]}, ${d.ends.a.name} ↔ ${d.ends.b.name}`, 200);
    const order = await qnbn.createOrder({ client: d.client.id, product: d.product, from: d.ends.a.orderSite, to: d.ends.b.orderSite, connections: d.connections, title, by, channel: "Connection designer", design: d.id, distanceKm: d.price.radialKm, rfsBuilding: d.leadTime.overall.regime === "R5", targetDays: d.leadTime.overall.workingDays });
    Object.assign(d, { status: "ordered", orderId: order.id, orderedAt: new Date().toISOString(), orderedBy: by });
    const mission = start ? await startDelivery(d, order, { asOperator, by }) : { started: false, missionId: null, statusText: "No delivery mission was started" };
    Object.assign(d, { missionId: mission.missionId ?? null, missionText: mission.statusText });
    await this.#save();
    this.events.emit("change", { type: "ordered", id: d.id, orderId: order.id });
    return { design: d, order, mission };
  }
}

export const connections = new ConnectionService();
