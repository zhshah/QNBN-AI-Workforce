// Builds server/network-geo.js: Qatar's land, so the network twin's synthetic 5G sites and coverage cells always land on
// land. The coastline is OpenStreetMap's (© OpenStreetMap contributors, ODbL); the land border with Saudi Arabia, where
// there is no coastline, is Natural Earth's (public domain). Run when the coast should be refreshed:
// `node scripts/build-qatar-geo.mjs` (needs the internet; nothing else).
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

const OUT = path.join(import.meta.dirname, "..", "server", "network-geo.js");
const OVERPASS = ["https://overpass.private.coffee/api/interpreter", "https://overpass-api.de/api/interpreter", "https://overpass.kumi.systems/api/interpreter"];
const NATURAL_EARTH = "https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_10m_admin_0_countries.geojson";
const DOHA_PORT = [51.55, 25.29];
const km = ([x1, y1], [x2, y2]) => Math.hypot((x1 - x2) * 111.32 * Math.cos((25 * Math.PI) / 180), (y1 - y2) * 110.574);

async function overpass(query) {
  for (const url of OVERPASS) {
    try {
      const res = await fetch(url, { method: "POST", headers: { "User-Agent": "AlThuraya-LiveOps/1.0 (land mask builder)", Accept: "application/json", "Content-Type": "application/x-www-form-urlencoded" }, body: `data=${encodeURIComponent(query)}`, signal: AbortSignal.timeout(300_000) });
      if (res.ok) return await res.json();
      console.warn(`${url}: HTTP ${res.status}`);
    } catch (error) {
      console.warn(`${url}: ${error.message}`);
    }
  }
  throw new Error("No Overpass endpoint answered");
}

/** Douglas-Peucker on an open line (degrees). */
function simplifyLine(points, eps) {
  const keep = new Uint8Array(points.length);
  keep[0] = keep[points.length - 1] = 1;
  const stack = [[0, points.length - 1]];
  while (stack.length) {
    const [s, e] = stack.pop();
    const [a, b] = [points[s], points[e]];
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const len = Math.hypot(dx, dy);
    let max = 0;
    let idx = -1;
    for (let i = s + 1; i < e; i++) {
      const [x, y] = points[i];
      const d = len ? Math.abs(dy * x - dx * y + b[0] * a[1] - b[1] * a[0]) / len : Math.hypot(x - a[0], y - a[1]);
      if (d > max) [max, idx] = [d, i];
    }
    if (max > eps && idx > 0) {
      keep[idx] = 1;
      stack.push([s, idx], [idx, e]);
    }
  }
  return points.filter((_, i) => keep[i]);
}
/** A closed ring, split at its farthest point so both halves keep their shape. */
function simplifyRing(ring, eps) {
  const far = ring.reduce((best, p, i) => (km(p, ring[0]) > km(ring[best], ring[0]) ? i : best), 0);
  return [...simplifyLine(ring.slice(0, far + 1), eps).slice(0, -1), ...simplifyLine(ring.slice(far), eps)];
}
const areaKm2 = (r) => Math.abs(r.reduce((s, [x1, y1], i) => { const [x2, y2] = r[(i + 1) % r.length]; return s + x1 * y2 - x2 * y1; }, 0) / 2) * 111.32 * 110.574 * Math.cos((25 * Math.PI) / 180);

// 1. The coastline ways, joined end to end (by node) into chains; closed chains are islands. COASTLINE_JSON and
// NATURAL_EARTH_JSON may point at saved copies of the two downloads (an Overpass `out geom` answer and the GeoJSON).
const local = (name) => (process.env[name] ? JSON.parse(readFileSync(process.env[name], "utf8")) : null);
const coast = local("COASTLINE_JSON") ?? (await overpass("[out:json][timeout:240];way[\"natural\"=\"coastline\"](24.40,50.70,26.25,51.75);out geom;"));
const ways = coast.elements.map((w) => ({ id: w.id, nodes: w.nodes, pts: w.geometry.map((g) => [g.lon, g.lat]) }));
const byStart = new Map(ways.map((w) => [w.nodes[0], w]));
const used = new Set();
const chains = [];
for (const w of ways) {
  if (used.has(w.id)) continue;
  let start = w;
  const seen = new Set([w.id]);
  for (;;) {
    const prev = ways.find((x) => !seen.has(x.id) && x.nodes.at(-1) === start.nodes[0]);
    if (!prev || used.has(prev.id)) break;
    seen.add(prev.id);
    start = prev;
  }
  let pts = [];
  for (let cur = start; cur && !used.has(cur.id); cur = byStart.get(cur.nodes.at(-1))) {
    used.add(cur.id);
    pts = pts.length ? pts.concat(cur.pts.slice(1)) : cur.pts.slice();
  }
  chains.push({ pts, closed: pts.length > 3 && pts[0][0] === pts.at(-1)[0] && pts[0][1] === pts.at(-1)[1] });
}
const main = chains.find((c) => c.pts.some((p) => km(p, DOHA_PORT) < 3));
if (!main) throw new Error("The mainland coast was not found");

// 2. The land border from Natural Earth: the run of Qatar's ring south of the peninsula, inland between the Gulf of Salwa
// and Khor Al Udeid; its neighbours in the ring are where the border meets the coast.
const ne = local("NATURAL_EARTH_JSON") ?? (await (await fetch(NATURAL_EARTH, { signal: AbortSignal.timeout(300_000) })).json());
const qatar = ne.features.find((f) => f.properties.ADM0_A3 === "QAT");
const neRing = (qatar.geometry.type === "Polygon" ? qatar.geometry.coordinates : qatar.geometry.coordinates.sort((a, b) => b[0].length - a[0].length)[0])[0];
const run = neRing.map((p, i) => (p[1] < 24.66 && p[0] > 50.85 && p[0] < 51.2 ? i : -1)).filter((i) => i >= 0);
if (!run.length || run.at(-1) - run[0] !== run.length - 1) throw new Error("Natural Earth's land border was not where it was expected");
const east = neRing[run[0] - 1];
const west = neRing[run.at(-1) + 1];
const inland = run.map((i) => neRing[i]);
const nearest = (target, from, to) => {
  let best = -1;
  for (let i = from; i < to; i++) if (best < 0 || km(main.pts[i], target) < km(main.pts[best], target)) best = i;
  return best;
};
const half = Math.floor(main.pts.length / 2);
const iEast = nearest(east, 0, half);
const iWest = nearest(west, half, main.pts.length);
console.log(`coast meets the border ${km(main.pts[iEast], east).toFixed(2)} km and ${km(main.pts[iWest], west).toFixed(2)} km from Natural Earth's ends`);
const mainland = [...main.pts.slice(iEast, iWest + 1), ...inland.slice().reverse(), main.pts[iEast]];

// 3. The islands near the coast (The Pearl, Lusail's islands, Al Safliya), not Bahrain's.
const islands = chains.filter((c) => c.closed).map((c) => ({ r: c.pts, a: areaKm2(c.pts), cx: c.pts.reduce((s, p) => s + p[0], 0) / c.pts.length, cy: c.pts.reduce((s, p) => s + p[1], 0) / c.pts.length })).filter((x) => x.a > 0.6 && x.cx > 51 && x.cy > 24.8 && x.cy < 26.2);

// 4. Simplified (about 60 m on the mainland, 40 m on the islands), 4 decimals, one flat list per ring.
const rings = [simplifyRing(mainland, 0.0006), ...islands.sort((a, b) => b.a - a.a).map((x) => simplifyRing(x.r, 0.0004))].map((r) => {
  const flat = [];
  for (const [x, y] of r) {
    const X = Math.round(x * 1e4) / 1e4;
    const Y = Math.round(y * 1e4) / 1e4;
    if (flat.length && flat.at(-2) === X && flat.at(-1) === Y) continue;
    flat.push(X, Y);
  }
  return flat;
});
console.log(`mainland ${Math.round(areaKm2(mainland))} km², ${islands.length} islands, ${rings.reduce((s, r) => s + r.length / 2, 0)} points`);

const source = `// Qatar's land, for placing the network twin's synthetic sites, 5G cells and coverage cells on land (never in the sea).
// The mainland and the islands near the coast (The Pearl, Lusail's islands, Al Safliya), from the OpenStreetMap coastline
// (© OpenStreetMap contributors, ODbL), joined, simplified to about 60 m and closed along the land border with Saudi
// Arabia from Natural Earth (public domain). Each ring is a flat [lon, lat, lon, lat, ...] list.
// Generated by scripts/build-qatar-geo.mjs; regenerate rather than edit by hand.
export const LAND = [
${rings.map((r) => `  [${r.join(",")}]`).join(",\n")},
];

const BOXES = LAND.map((r) => {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (let i = 0; i < r.length; i += 2) {
    minX = Math.min(minX, r[i]);
    maxX = Math.max(maxX, r[i]);
    minY = Math.min(minY, r[i + 1]);
    maxY = Math.max(maxY, r[i + 1]);
  }
  return [minX, minY, maxX, maxY];
});

function inRing(r, x, y) {
  let inside = false;
  for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) {
    const xi = r[i], yi = r[i + 1], xj = r[j], yj = r[j + 1];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** Whether a point is on Qatar's land (mainland or a near-shore island). */
export function onLand(lat, lon) {
  return LAND.some((r, i) => {
    const [minX, minY, maxX, maxY] = BOXES[i];
    return lon >= minX && lon <= maxX && lat >= minY && lat <= maxY && inRing(r, lon, lat);
  });
}

/** Whether a point is on land with a margin: the four points \`metres\` away are on land too (keeps things off the beach). */
export function inland(lat, lon, metres = 300) {
  const d = metres / 111_000;
  const e = d / Math.cos((lat * Math.PI) / 180);
  return onLand(lat, lon) && onLand(lat + d, lon) && onLand(lat - d, lon) && onLand(lat, lon + e) && onLand(lat, lon - e);
}
`;
writeFileSync(OUT, source.replace(/\n/g, "\r\n"));
console.log(`→ ${OUT}`);
