// Builds the 3D city of Live Operations (public/twin/qatar-city.json): the buildings of Doha's skyline areas from
// OpenStreetMap (© OpenStreetMap contributors, ODbL), with the height each building has there (`height`, else its
// floors x 3.5 m, else a default for its kind). Small untagged buildings are left out to keep the file light.
// Run when the city should be refreshed: `node scripts/build-city-model.mjs` (needs the internet; nothing else).
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";

const OUT = path.join(import.meta.dirname, "..", "public", "twin", "qatar-city.json");
const ENDPOINTS = ["https://overpass.private.coffee/api/interpreter", "https://overpass-api.de/api/interpreter", "https://overpass.kumi.systems/api/interpreter"];
// [name, south, west, north, east]
const AREAS = [
  ["West Bay and Al Dafna", 25.315, 51.505, 25.385, 51.545],
  ["Lusail", 25.37, 51.47, 25.45, 51.56],
  ["Msheireb and the Corniche", 25.275, 51.5, 25.31, 51.55],
  ["The Pearl", 25.36, 51.535, 25.385, 51.56],
  ["Aspire Zone", 25.255, 51.435, 25.272, 51.455],
  ["Education City", 25.3, 51.425, 25.325, 51.45],
];
const ORIGIN = [51.4, 25.2];
const SCALE = 1e5; // 1e-5 degree, about 1 m
const DEFAULT_HEIGHT = { tower: 80, office: 24, hotel: 30, apartments: 24, commercial: 14, retail: 12, stadium: 45, mosque: 14, university: 14, school: 9, hospital: 18, industrial: 10, warehouse: 9, house: 7, residential: 9, villa: 7 };

const metres = (value) => {
  const n = Number.parseFloat(String(value ?? "").replace(",", "."));
  return Number.isFinite(n) && n > 0 && n < 900 ? n : null;
};
function heightOf(tags) {
  const levels = metres(tags["building:levels"]);
  const h = metres(tags.height) ?? (levels ? levels * 3.5 + 2 : null);
  return { h: h ?? DEFAULT_HEIGHT[tags.building] ?? DEFAULT_HEIGHT[tags["building:part"]] ?? 10, tagged: h !== null, min: metres(tags.min_height) ?? (metres(tags["building:min_level"]) ? metres(tags["building:min_level"]) * 3.5 : 0) };
}
function areaM2(points) {
  const kx = 111_320 * Math.cos((25.3 * Math.PI) / 180);
  const ky = 110_574;
  const [x0, y0] = points[0];
  let s = 0;
  for (let i = 0; i < points.length; i++) {
    const [x1, y1] = points[i];
    const [x2, y2] = points[(i + 1) % points.length];
    s += (x1 - x0) * kx * ((y2 - y0) * ky) - (x2 - x0) * kx * ((y1 - y0) * ky);
  }
  return Math.abs(s / 2);
}

async function overpass(query) {
  for (const url of ENDPOINTS) {
    try {
      const res = await fetch(url, { method: "POST", headers: { "User-Agent": "AlThuraya-LiveOps/1.0 (city model builder)", Accept: "application/json", "Content-Type": "application/x-www-form-urlencoded" }, body: `data=${encodeURIComponent(query)}`, signal: AbortSignal.timeout(240_000) });
      if (res.ok) return await res.json();
      console.warn(`${url}: HTTP ${res.status}`);
    } catch (error) {
      console.warn(`${url}: ${error.message}`);
    }
  }
  throw new Error("No Overpass endpoint answered");
}

const seen = new Set();
const buildings = [];
let skipped = 0;
for (const [name, s, w, n, e] of AREAS) {
  const box = `${s},${w},${n},${e}`;
  const data = await overpass(`[out:json][timeout:200];(way["building"](${box});way["building:part"]["height"](${box}););out tags geom;`);
  let kept = 0;
  for (const el of data.elements ?? []) {
    if (seen.has(el.id) || !el.geometry?.length) continue;
    seen.add(el.id);
    const pts = el.geometry.map((g) => [g.lon, g.lat]);
    if (pts.length > 3 && pts[0][0] === pts.at(-1)[0] && pts[0][1] === pts.at(-1)[1]) pts.pop();
    if (pts.length < 3) continue;
    const { h, tagged, min } = heightOf(el.tags ?? {});
    const part = Boolean(el.tags?.["building:part"]);
    // Untagged small buildings (houses, sheds) add weight and no skyline.
    if (!tagged && !part && areaM2(pts) < 350) {
      skipped++;
      continue;
    }
    const q = pts.map(([x, y]) => [Math.round((x - ORIGIN[0]) * SCALE), Math.round((y - ORIGIN[1]) * SCALE)]);
    const flat = [Math.round(h), Math.round(min), q[0][0], q[0][1]];
    for (let i = 1; i < q.length; i++) flat.push(q[i][0] - q[i - 1][0], q[i][1] - q[i - 1][1]);
    buildings.push(flat);
    kept++;
  }
  console.log(`${name}: ${kept} buildings`);
}
buildings.sort((a, b) => a[0] - b[0]);
mkdirSync(path.dirname(OUT), { recursive: true });
const out = { version: 1, attribution: "© OpenStreetMap contributors (ODbL)", generated: new Date().toISOString().slice(0, 10), areas: AREAS.map(([name]) => name), origin: ORIGIN, scale: SCALE, format: "[height m, base m, x0, y0, dx1, dy1, ...] in 1/scale degrees from origin", buildings };
writeFileSync(OUT, JSON.stringify(out));
console.log(`${buildings.length} buildings (${skipped} small untagged left out), tallest ${buildings.at(-1)?.[0]} m → ${OUT}`);
