// Real buildings for the business twin: facades with floors, mullions and lit windows drawn once on canvases, and
// footprints extruded into towers with UVs in world units, so the windows line up on every face and floors continue from
// a podium to the tower above it. No downloads: every texture and shape is made here.
import * as THREE from "three";

/** A floor and a window bay, in board units (about 20 m a unit, so floors are drawn taller than life to stay readable). */
export const FLOOR = 0.36;
export const BAY = 0.42;
const TILE = 8;
const CELL = 32;

let seed = 1;
const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
const shadeHex = (hex, k) => {
  const c = new THREE.Color(hex).multiplyScalar(k);
  return `#${c.getHexString()}`;
};

/** The styles of facade: glass curtain walls in four tints, stone with punched or arched windows, white ribbon windows, an exhibition hall. */
export const STYLES = {
  "glass-blue": { kind: "glass", spandrel: "#dde5ee", top: "#a9c8e8", bottom: "#3f6c9e", mullion: "#eef3f8", roof: "#cfd7e1", dark: "#0f1d33" },
  "glass-teal": { kind: "glass", spandrel: "#d9e7e8", top: "#9fd6d2", bottom: "#2c6f78", mullion: "#edf6f6", roof: "#ccd8db", dark: "#0c1f26" },
  "glass-silver": { kind: "glass", spandrel: "#f1f4f8", top: "#d2dde8", bottom: "#71849a", mullion: "#fbfcfe", roof: "#d5dbe3", dark: "#141d2b" },
  "glass-bronze": { kind: "glass", spandrel: "#efe5d6", top: "#e3c49b", bottom: "#6e4c2e", mullion: "#f7efe3", roof: "#d8d0c4", dark: "#1e1610" },
  "glass-dark": { kind: "glass", spandrel: "#c5cdd8", top: "#7f93ad", bottom: "#1f2c40", mullion: "#d7dde6", roof: "#bcc5d1", dark: "#0a111c" },
  stone: { kind: "stone", wall: "#e6d6b8", window: "#3f5a78", trim: "#f1e6cf", roof: "#ddd2bf", dark: "#17130e" },
  "stone-arch": { kind: "arch", wall: "#e9dbbf", window: "#36506e", trim: "#f5ecda", roof: "#ded4c2", dark: "#18140f" },
  "stone-light": { kind: "stone", wall: "#f0ece4", window: "#4c6684", trim: "#fbf8f2", roof: "#e3e0da", dark: "#16161a" },
  ribbon: { kind: "ribbon", wall: "#f3f5f8", window: "#5d7896", trim: "#d9dfe7", roof: "#d7dde5", dark: "#121a26" },
  venue: { kind: "venue", wall: "#eef2f7", window: "#7d9bc0", trim: "#ffffff", roof: "#e2e8f0", dark: "#101a2b" },
};

function drawGlass(g, s) {
  g.fillStyle = s.spandrel;
  g.fillRect(0, 0, TILE * CELL, TILE * CELL);
  for (let f = 0; f < TILE; f++) {
    const y = f * CELL + 7;
    for (let b = 0; b < TILE; b++) {
      const x = b * CELL + 1;
      const k = 0.88 + rand() * 0.24;
      const grad = g.createLinearGradient(0, y, 0, y + CELL - 8);
      grad.addColorStop(0, shadeHex(s.top, k));
      grad.addColorStop(1, shadeHex(s.bottom, k));
      g.fillStyle = grad;
      g.fillRect(x, y, CELL - 2, CELL - 8);
      g.fillStyle = s.mullion;
      g.fillRect(x + CELL / 2 - 1, y, 1, CELL - 8);
      if (rand() > 0.8) {
        g.fillStyle = "rgba(244, 247, 250, 0.38)";
        g.fillRect(x, y, CELL - 2, 4 + rand() * 10);
      }
    }
  }
  const sheen = g.createLinearGradient(0, 0, TILE * CELL, TILE * CELL);
  sheen.addColorStop(0, "rgba(255,255,255,0.12)");
  sheen.addColorStop(0.55, "rgba(255,255,255,0)");
  sheen.addColorStop(1, "rgba(255,255,255,0.06)");
  g.fillStyle = sheen;
  g.fillRect(0, 0, TILE * CELL, TILE * CELL);
}

function drawPunched(g, s, arched) {
  g.fillStyle = s.wall;
  g.fillRect(0, 0, TILE * CELL, TILE * CELL);
  for (let b = 0; b < TILE; b += 2) {
    g.fillStyle = s.trim;
    g.fillRect(b * CELL, 0, 3, TILE * CELL);
  }
  for (let f = 0; f < TILE; f++) {
    g.fillStyle = "rgba(0,0,0,0.07)";
    g.fillRect(0, f * CELL, TILE * CELL, 2);
    for (let b = 0; b < TILE; b++) {
      const x = b * CELL + 9;
      const y = f * CELL + 8;
      const w = CELL - 18;
      const h = CELL - 13;
      g.fillStyle = shadeHex(s.window, 0.9 + rand() * 0.25);
      g.beginPath();
      if (arched) {
        g.moveTo(x, y + h);
        g.lineTo(x, y + w / 2);
        g.arc(x + w / 2, y + w / 2, w / 2, Math.PI, 0);
        g.lineTo(x + w, y + h);
        g.closePath();
      } else g.rect(x, y, w, h);
      g.fill();
      g.fillStyle = "rgba(0,0,0,0.18)";
      g.fillRect(x, y, w, 2);
      g.fillStyle = s.trim;
      g.fillRect(x - 2, y + h, w + 4, 2);
    }
  }
}

function drawRibbon(g, s) {
  g.fillStyle = s.wall;
  g.fillRect(0, 0, TILE * CELL, TILE * CELL);
  for (let f = 0; f < TILE; f++) {
    const y = f * CELL + 9;
    const grad = g.createLinearGradient(0, y, 0, y + 15);
    grad.addColorStop(0, shadeHex(s.window, 1.35));
    grad.addColorStop(1, shadeHex(s.window, 0.85));
    g.fillStyle = grad;
    g.fillRect(0, y, TILE * CELL, 15);
    g.fillStyle = s.trim;
    for (let x = 0; x < TILE * CELL; x += CELL / 2) g.fillRect(x, y, 1, 15);
    g.fillStyle = "rgba(0,0,0,0.12)";
    g.fillRect(0, y + 15, TILE * CELL, 3);
  }
}

function drawVenue(g, s) {
  g.fillStyle = s.wall;
  g.fillRect(0, 0, TILE * CELL, TILE * CELL);
  for (let b = 0; b < TILE; b++) {
    const grad = g.createLinearGradient(0, 0, 0, TILE * CELL);
    grad.addColorStop(0, shadeHex(s.window, 1.25));
    grad.addColorStop(1, shadeHex(s.window, 0.75));
    g.fillStyle = grad;
    g.fillRect(b * CELL + 4, 0, CELL - 8, TILE * CELL);
    g.fillStyle = s.trim;
    for (let y = 0; y < TILE * CELL; y += CELL) g.fillRect(b * CELL + 4, y, CELL - 8, 2);
  }
}

/** The night: the same grid, dark, with office lights on here and there (more on the lower floors). */
function drawNight(g, s) {
  g.fillStyle = "#020409";
  g.fillRect(0, 0, TILE * CELL, TILE * CELL);
  const ribbon = s.kind === "ribbon";
  for (let f = 0; f < TILE; f++) {
    const busy = rand() > 0.72 ? 0.85 : 0.42;
    for (let b = 0; b < TILE; b++) {
      if (rand() > busy) continue;
      const r = rand();
      g.fillStyle = r > 0.9 ? "#8fdcff" : r > 0.55 ? "#ffe3ab" : "#f6f1e4";
      g.globalAlpha = 0.45 + rand() * 0.55;
      if (s.kind === "glass") g.fillRect(b * CELL + 2, f * CELL + 9, CELL - 4, CELL - 12);
      else if (ribbon) g.fillRect(b * CELL, f * CELL + 10, CELL, 13);
      else if (s.kind === "venue") g.fillRect(b * CELL + 5, f * CELL, CELL - 10, CELL);
      else g.fillRect(b * CELL + 10, f * CELL + 9, CELL - 20, CELL - 15);
    }
  }
  g.globalAlpha = 1;
}

const textures = new Map();
/** A style's facade texture, by day (the colour) or by night (the glow), made once. */
export function facadeTexture(style, night = false) {
  const key = `${style}:${night ? "n" : "d"}`;
  if (textures.has(key)) return textures.get(key);
  const s = STYLES[style] ?? STYLES["glass-blue"];
  const c = document.createElement("canvas");
  c.width = c.height = TILE * CELL;
  const g = c.getContext("2d");
  seed = 1 + [...key].reduce((h, ch) => h + ch.charCodeAt(0) * 7, 0);
  if (night) drawNight(g, s);
  else if (s.kind === "glass") drawGlass(g, s);
  else if (s.kind === "ribbon") drawRibbon(g, s);
  else if (s.kind === "venue") drawVenue(g, s);
  else drawPunched(g, s, s.kind === "arch");
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  textures.set(key, t);
  return t;
}

const materials = new Map();
/** A style's two materials (the walls, the roof) for the light of the moment: day, night or see-through (X-ray). */
export function styleMaterials(style, { day, xray = false }) {
  const key = `${style}:${day ? "d" : "n"}:${xray ? "x" : "o"}`;
  if (materials.has(key)) return materials.get(key);
  const s = STYLES[style] ?? STYLES["glass-blue"];
  const glass = s.kind === "glass";
  // See-through: by night the windows' glow carries the shape; by day a firmer glass keeps the facades readable.
  const see = xray ? { transparent: true, opacity: day ? 0.3 : 0.16, depthWrite: false } : {};
  const walls = day
    ? new THREE.MeshStandardMaterial({ map: facadeTexture(style), roughness: glass ? 0.22 : 0.82, metalness: glass ? 0.42 : 0.04, envMapIntensity: glass ? 1.15 : 0.6, ...see })
    : new THREE.MeshStandardMaterial({ color: s.dark, emissive: "#ffffff", emissiveMap: facadeTexture(style, true), emissiveIntensity: xray ? 0.15 : 1, roughness: 0.5, metalness: glass ? 0.4 : 0.1, ...see });
  const roof = new THREE.MeshStandardMaterial({ color: day ? s.roof : shadeHex(s.dark, 1.6), roughness: 0.9, metalness: 0.05, ...see });
  const pair = [walls, roof];
  materials.set(key, pair);
  return pair;
}

const plain = new Map();
/** A plain material shared by the buildings' details (ledges, frames, plant, dishes). */
export function plainMaterial(color, { day, xray = false, metal = 0.2, rough = 0.6, glow = null, glowIntensity = 0 } = {}) {
  const key = `${color}:${day ? "d" : "n"}:${xray ? "x" : "o"}:${metal}:${rough}:${glow}:${glowIntensity}`;
  if (plain.has(key)) return plain.get(key);
  const m = new THREE.MeshStandardMaterial({ color, metalness: metal, roughness: rough, ...(glow ? { emissive: glow, emissiveIntensity: glowIntensity } : {}), ...(xray ? { transparent: true, opacity: day ? 0.3 : 0.16, depthWrite: false } : {}) });
  plain.set(key, m);
  return m;
}

// ---------- footprints: [x, z] points around a building, in board units ----------

export const rect = (w, d) => [
  [-w / 2, -d / 2],
  [w / 2, -d / 2],
  [w / 2, d / 2],
  [-w / 2, d / 2],
];
export const chamfer = (w, d, c) => [
  [-w / 2 + c, -d / 2],
  [w / 2 - c, -d / 2],
  [w / 2, -d / 2 + c],
  [w / 2, d / 2 - c],
  [w / 2 - c, d / 2],
  [-w / 2 + c, d / 2],
  [-w / 2, d / 2 - c],
  [-w / 2, -d / 2 + c],
];
export const ellipse = (rx, rz = rx, n = 40) => Array.from({ length: n }, (_, i) => [Math.cos((i / n) * Math.PI * 2) * rx, Math.sin((i / n) * Math.PI * 2) * rz]);
/** A rectangle with rounded corners (`r` the corner radius). */
export function rounded(w, d, r, steps = 4) {
  const out = [];
  const corners = [
    [w / 2 - r, d / 2 - r, 0],
    [-w / 2 + r, d / 2 - r, Math.PI / 2],
    [-w / 2 + r, -d / 2 + r, Math.PI],
    [w / 2 - r, -d / 2 + r, (3 * Math.PI) / 2],
  ];
  for (const [cx, cz, a0] of corners) for (let i = 0; i <= steps; i++) out.push([cx + Math.cos(a0 + (i / steps) * (Math.PI / 2)) * r, cz + Math.sin(a0 + (i / steps) * (Math.PI / 2)) * r]);
  return out;
}
export const turn = (points, angle) => points.map(([x, z]) => [x * Math.cos(angle) - z * Math.sin(angle), x * Math.sin(angle) + z * Math.cos(angle)]);
export const grow = (points, k, kz = k) => points.map(([x, z]) => [x * k, z * kz]);
export const shift = (points, dx, dz) => points.map(([x, z]) => [x + dx, z + dz]);

/**
 * Walls and a roof from a footprint, from `y0` up `h`, the top optionally scaled (`top`, a taper). UVs are in world units
 * (a bay across, a floor up, from the ground), so stacked parts continue the same floors. Groups: 0 the walls, 1 the roof.
 */
export function prism(points, h, { y0 = 0, top = 1, smooth = false, roof = true } = {}) {
  let pts = points.map(([x, z]) => new THREE.Vector2(x, z));
  const centre = pts.reduce((c, p) => c.add(p), new THREE.Vector2()).multiplyScalar(1 / pts.length);
  // Walls face out: the first edge's outward normal (cross of the edge and up) must point away from the centre.
  const e = pts[1].clone().sub(pts[0]);
  const mid = pts[0].clone().add(pts[1]).multiplyScalar(0.5).sub(centre);
  if (-e.y * mid.x + e.x * mid.y < 0) pts = pts.reverse();
  const n = pts.length;
  const lift = (p) => new THREE.Vector2(centre.x + (p.x - centre.x) * top, centre.y + (p.y - centre.y) * top);
  const faceNormal = (i) => {
    const a = pts[i];
    const b = pts[(i + 1) % n];
    return new THREE.Vector3(-(b.y - a.y), 0, b.x - a.x).normalize();
  };
  const normals = pts.map((_, i) => faceNormal(i));
  const vertexNormal = (i) => (smooth ? normals[(i - 1 + n) % n].clone().add(normals[i]).normalize() : null);
  const pos = [];
  const nor = [];
  const uv = [];
  const idx = [];
  let run = 0;
  const sx = 1 / (TILE * BAY);
  const sy = 1 / (TILE * FLOOR);
  for (let i = 0; i < n; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % n];
    const ta = lift(a);
    const tb = lift(b);
    const len = a.distanceTo(b);
    const base = pos.length / 3;
    pos.push(a.x, y0, a.y, b.x, y0, b.y, tb.x, y0 + h, tb.y, ta.x, y0 + h, ta.y);
    const na = smooth ? vertexNormal(i) : normals[i];
    const nb = smooth ? vertexNormal((i + 1) % n) : normals[i];
    for (const v of [na, nb, nb, na]) nor.push(v.x, v.y, v.z);
    uv.push(run * sx, y0 * sy, (run + len) * sx, y0 * sy, (run + len) * sx, (y0 + h) * sy, run * sx, (y0 + h) * sy);
    run += len;
    idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }
  const wallCount = idx.length;
  if (roof) {
    const ring = pts.map(lift);
    const tris = THREE.ShapeUtils.triangulateShape(ring, []);
    const base = pos.length / 3;
    for (const p of ring) {
      pos.push(p.x, y0 + h, p.y);
      nor.push(0, 1, 0);
      uv.push(p.x / 4, p.y / 4);
    }
    for (const [a, b, c] of tris) {
      const pa = ring[a];
      const pb = ring[b];
      const pc = ring[c];
      // Face up: (b - a) × (c - a) must point to +y, which in x/z is a negative signed area.
      const up = (pb.y - pa.y) * (pc.x - pa.x) - (pb.x - pa.x) * (pc.y - pa.y) > 0;
      idx.push(base + a, up ? base + b : base + c, up ? base + c : base + b);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.addGroup(0, wallCount, 0);
  if (roof) g.addGroup(wallCount, idx.length - wallCount, 1);
  g.computeBoundingSphere();
  return g;
}

let solarTex = null;
/** Photovoltaic panels: dark blue cells in silver frames. */
export function solarTexture() {
  if (solarTex) return solarTex;
  const c = document.createElement("canvas");
  c.width = 128;
  c.height = 64;
  const g = c.getContext("2d");
  g.fillStyle = "#c9d2dc";
  g.fillRect(0, 0, 128, 64);
  for (let px = 0; px < 4; px++) {
    for (let x = 0; x < 6; x++) {
      for (let y = 0; y < 10; y++) {
        const grad = g.createLinearGradient(0, y * 6, 0, y * 6 + 6);
        grad.addColorStop(0, "#2b4f86");
        grad.addColorStop(1, "#173463");
        g.fillStyle = grad;
        g.fillRect(px * 32 + 2 + x * 4.8, 2 + y * 6, 4.2, 5.4);
      }
    }
  }
  solarTex = new THREE.CanvasTexture(c);
  solarTex.colorSpace = THREE.SRGBColorSpace;
  solarTex.anisotropy = 8;
  return solarTex;
}

let flagTex = null;
/** Qatar's flag: maroon with the white band and its nine points. */
export function qatarFlag() {
  if (flagTex) return flagTex;
  const c = document.createElement("canvas");
  c.width = 132;
  c.height = 52;
  const g = c.getContext("2d");
  g.fillStyle = "#8a1538";
  g.fillRect(0, 0, 132, 52);
  g.fillStyle = "#ffffff";
  g.beginPath();
  g.moveTo(0, 0);
  g.lineTo(36, 0);
  for (let i = 0; i < 9; i++) {
    g.lineTo(48, (i + 0.5) * (52 / 9));
    g.lineTo(36, (i + 1) * (52 / 9));
  }
  g.lineTo(0, 52);
  g.closePath();
  g.fill();
  flagTex = new THREE.CanvasTexture(c);
  flagTex.colorSpace = THREE.SRGBColorSpace;
  return flagTex;
}

const signs = new Map();
/** A lit sign or media wall: a gradient with a word on it (`kind`: "mwc" for the venue, "media" for the broadcaster). */
export function signTexture(kind) {
  if (signs.has(kind)) return signs.get(kind);
  const c = document.createElement("canvas");
  c.width = 512;
  c.height = 256;
  const g = c.getContext("2d");
  if (kind === "mwc") {
    const grad = g.createLinearGradient(0, 0, 512, 0);
    grad.addColorStop(0, "#1e1b4b");
    grad.addColorStop(0.55, "#4338ca");
    grad.addColorStop(1, "#06b6d4");
    g.fillStyle = grad;
    g.fillRect(0, 0, 512, 256);
    g.fillStyle = "#ffffff";
    g.font = "800 120px 'Segoe UI', Arial, sans-serif";
    g.textBaseline = "middle";
    g.fillText("MWC", 40, 112);
    g.font = "600 56px 'Segoe UI', Arial, sans-serif";
    g.fillText("DOHA", 46, 200);
    g.fillStyle = "rgba(255,255,255,0.85)";
    for (let i = 0; i < 6; i++) g.fillRect(330 + i * 26, 60 + (i % 3) * 18, 14, 140 - (i % 3) * 36);
  } else {
    const grad = g.createLinearGradient(0, 0, 512, 256);
    grad.addColorStop(0, "#3b0764");
    grad.addColorStop(0.5, "#a21caf");
    grad.addColorStop(1, "#f97316");
    g.fillStyle = grad;
    g.fillRect(0, 0, 512, 256);
    g.globalAlpha = 0.35;
    g.fillStyle = "#ffffff";
    for (let i = 0; i < 14; i++) g.fillRect(i * 38, 150 - ((i * 37) % 90), 22, 256);
    g.globalAlpha = 1;
    g.font = "800 92px 'Segoe UI', Arial, sans-serif";
    g.fillStyle = "#ffffff";
    g.textBaseline = "middle";
    g.fillText("LIVE", 34, 76);
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  signs.set(kind, t);
  return t;
}
