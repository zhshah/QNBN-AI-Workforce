import * as THREE from "three";
import { C, rails, rng, V3 } from "./kit.js";
import { EL, SEABED, legXZ } from "./layout.js";

// The platforms, modelled in code: jackets, decks, modules, equipment, the quarters, the derrick, the flare boom, the
// bridge and the wellhead platform. Static parts go into a Kit (one merged geometry per material); lights are returned as
// a list of [x, y, z, kind] for the instanced glows.

export const LAMP = { sodium: 0, led: 1, red: 2, green: 3, strobe: 4, amber: 5 };
export const SPHERE = new THREE.SphereGeometry(1, 18, 12);
export const TORUS = new THREE.TorusGeometry(1, 0.1, 6, 20);
export const HALF = new THREE.SphereGeometry(1, 18, 8, 0, Math.PI * 2, 0, Math.PI / 2);

/** A clad module (x0..x1, z0..z1, y0..y1) with trim, corner posts, louvres and doors on its faces. */
export function module(kit, lamps, [x0, x1], [z0, z1], y0, y1, color = C.white, { louvres = [], doors = [], trim = C.grey, windows = [] } = {}) {
  const w = x1 - x0;
  const d = z1 - z0;
  const h = y1 - y0;
  const cx = (x0 + x1) / 2;
  const cz = (z0 + z1) / 2;
  kit.box("clad", [cx, y0 + h / 2, cz], [w, h, d], color);
  kit.box("paint", [cx, y1 + 0.14, cz], [w + 0.3, 0.28, d + 0.3], trim);
  for (const [x, z] of [[x0, z0], [x1, z0], [x1, z1], [x0, z1]]) kit.box("paint", [x, y0 + h / 2, z], [0.32, h, 0.32], trim);
  const face = (f, t, fw, fh, fy, key, c, depth = 0.12) => {
    const y = y0 + fy + fh / 2;
    if (f === "s") kit.box(key, [x0 + w * t, y, z1 + depth / 2], [fw, fh, depth], c);
    if (f === "n") kit.box(key, [x0 + w * t, y, z0 - depth / 2], [fw, fh, depth], c);
    if (f === "e") kit.box(key, [x1 + depth / 2, y, z0 + d * t], [depth, fh, fw], c);
    if (f === "w") kit.box(key, [x0 - depth / 2, y, z0 + d * t], [depth, fh, fw], c);
    return y;
  };
  for (const [f, t, fw = 2.4, fh = 1.6, fy = h - 2.4] of louvres) {
    face(f, t, fw, fh, fy, "dark", C.dark);
    for (let k = 0.15; k < fh; k += 0.22) face(f, t, fw, 0.05, fy + k, "paint", C.grey, 0.18);
  }
  for (const [f, t, fw = 1.0, fh = 2.1] of doors) {
    const y = face(f, t, fw, fh, 0.05, "paint", C.steel, 0.1);
    const lp = f === "s" ? [x0 + w * t, y0 + fh + 0.5, z1 + 0.3] : f === "n" ? [x0 + w * t, y0 + fh + 0.5, z0 - 0.3] : f === "e" ? [x1 + 0.3, y0 + fh + 0.5, z0 + d * t] : [x0 - 0.3, y0 + fh + 0.5, z0 + d * t];
    lamps.push([...lp, LAMP.led]);
    void y;
  }
  for (const [f, t, fw = 3, fh = 1.1, fy = h - 2.2] of windows) face(f, t, fw, fh, fy, "glass", C.dark, 0.08);
}

/** A rooftop air handling unit with its fans. */
export function hvac(kit, x, y, z, rot = 0) {
  kit.box("paint", [x, y + 0.8, z], [3.2, 1.6, 2], C.offwhite, rot);
  for (const dx of [-0.8, 0.8]) {
    const px = x + dx * Math.cos(rot);
    const pz = z - dx * Math.sin(rot);
    kit.tube("dark", [px, y + 1.6, pz], [px, y + 1.75, pz], 0.62, C.dark, 14, false);
  }
}
/** A shipping container or a cargo basket. */
export function container(kit, x, y, z, rot = 0, color = C.blue, len = 6.06) {
  kit.box("clad", [x, y + 1.3, z], [len, 2.59, 2.44], color, rot);
  const c = Math.cos(rot);
  const s = Math.sin(rot);
  for (const [dx, dz] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
    const lx = (dx * len) / 2 - dx * 0.1;
    const lz = dz * 1.12;
    kit.box("dark", [x + lx * c + lz * s, y + 1.3, z - lx * s + lz * c], [0.18, 2.62, 0.18], C.dark, rot);
  }
}
export function basket(kit, x, y, z, rot = 0, color = C.orange) {
  kit.box("paint", [x, y + 0.15, z], [5, 0.3, 2.2], C.dark, rot);
  const c = Math.cos(rot);
  const s = Math.sin(rot);
  for (const [lx, lz] of [[-2.5, -1.1], [2.5, -1.1], [2.5, 1.1], [-2.5, 1.1]]) kit.box("paint", [x + lx * c + lz * s, y + 0.7, z - lx * s + lz * c], [0.12, 1.1, 0.12], color, rot);
  kit.box("paint", [x + 1.1 * s, y + 1.2, z + 1.1 * c], [5, 0.12, 0.12], color, rot);
  kit.box("paint", [x - 1.1 * s, y + 1.2, z - 1.1 * c], [5, 0.12, 0.12], color, rot);
  for (let i = 0; i < 4; i++) kit.tube("metal", [x - 2 * c + i * 1.2 * c, y + 0.55, z + 2 * s - i * 1.2 * s - 0.6], [x - 2 * c + i * 1.2 * c, y + 0.55, z + 2 * s - i * 1.2 * s + 0.6], 0.22, C.alu, 10);
}
/** A pipe rack along x (x0..x1) at depth z: portal frames every 6 m and a bundle of pipes on top. */
export function pipeRack(kit, x0, x1, z, y0, y, R, n = 7, width = 3.2) {
  for (let x = x0; x <= x1 + 0.01; x += 6) {
    kit.box("paint", [x, (y0 + y) / 2, z - width / 2], [0.3, y - y0, 0.3], C.grey);
    kit.box("paint", [x, (y0 + y) / 2, z + width / 2], [0.3, y - y0, 0.3], C.grey);
    kit.box("paint", [x, y - 0.15, z], [0.35, 0.3, width + 0.3], C.grey);
  }
  let zz = z - width / 2 + 0.25;
  for (let i = 0; i < n && zz < z + width / 2; i++) {
    const r = 0.1 + R() * 0.26;
    const insulated = R() < 0.35;
    kit.tube(insulated ? "metal" : "paint", [x0 - 0.5, y + r, zz + r], [x1 + 0.5, y + r, zz + r], r, insulated ? C.alu : R() < 0.25 ? C.yellow : R() < 0.5 ? C.grey : C.offwhite, 12);
    zz += r * 2 + 0.12;
  }
}
/** A double-sided flat panel through four corners (windwalls on the derrick). */
export function quad(kit, key, p, color) {
  const g = new THREE.BufferGeometry();
  const pos = [...p[0], ...p[1], ...p[2], ...p[0], ...p[2], ...p[3]];
  g.setAttribute("position", new THREE.Float32BufferAttribute([...pos, ...p[0], ...p[2], ...p[1], ...p[0], ...p[3], ...p[2]], 3));
  const w = Math.hypot(...V3.sub(p[1], p[0]));
  const h = Math.hypot(...V3.sub(p[3], p[0]));
  const uv = [0, 0, w, 0, w, h, 0, 0, w, h, 0, h];
  g.setAttribute("uv", new THREE.Float32BufferAttribute([...uv, ...uv], 2));
  g.computeVertexNormals();
  kit.add(key, g, new THREE.Matrix4(), color);
  g.dispose();
}

/** A jacket: battered legs with pile sleeves and node cans, horizontal frames, X-braces on every face, plan bracing, anodes. */
export function jacket(kit, j, { brace = 0.42, horiz = 0.36, R = rng(9) } = {}) {
  const P = (leg, y) => {
    const [x, z] = legXZ(j, leg, y);
    return [x, y, z];
  };
  const xs = [...new Set(j.legs.map((l) => l.lx))].sort((a, b) => a - b);
  const zs = [...new Set(j.legs.map((l) => l.lz))].sort((a, b) => a - b);
  const L = (lx, lz) => j.legs.find((l) => l.lx === lx && l.lz === lz);
  for (const leg of j.legs) {
    kit.tube("jacket", P(leg, SEABED - 2), P(leg, j.top), j.radius, C.jacket, 18);
    kit.tube("jacket", P(leg, SEABED - 1.5), P(leg, SEABED + 7), j.radius + 0.6, C.jacket, 16);
    for (const y of j.levels) kit.tube("jacket", P(leg, y - 1.5), P(leg, y + 1.5), j.radius + 0.12, C.jacket, 18);
  }
  const faces = [];
  for (const lz of zs) for (let i = 0; i < xs.length - 1; i++) faces.push([L(xs[i], lz), L(xs[i + 1], lz)]);
  for (const lx of xs) for (let k = 0; k < zs.length - 1; k++) faces.push([L(lx, zs[k]), L(lx, zs[k + 1])]);
  for (const y of j.levels) for (const [a, b] of faces) kit.tube("jacket", P(a, y), P(b, y), horiz, C.jacket, 10);
  for (let li = 0; li < j.levels.length - 1; li++) {
    const y0 = j.levels[li];
    const y1 = j.levels[li + 1];
    for (const [a, b] of faces) {
      const d1 = [P(a, y0), P(b, y1)];
      const d2 = [P(b, y0), P(a, y1)];
      kit.tube("jacket", ...d1, brace, C.jacket, 10);
      kit.tube("jacket", ...d2, brace, C.jacket, 10);
      if (y1 < -2) {
        for (const [p, q] of [d1, d2]) {
          for (const t of [0.22, 0.72]) {
            const c = V3.lerp(p, q, t + R() * 0.06);
            const along = V3.norm(V3.sub(q, p));
            const off = V3.mul(V3.norm(V3.cross(along, [0, 1, 0])), brace + 0.3);
            kit.bar("dark", V3.add(V3.sub(c, V3.mul(along, 1.2)), off), V3.add(V3.add(c, V3.mul(along, 1.2)), off), 0.3, 0.3, C.alu);
          }
        }
      }
    }
  }
  for (const y of j.levels.slice(0, -1)) for (let i = 0; i < xs.length - 1; i++) kit.tube("jacket", P(L(xs[i], zs[0]), y), P(L(xs[i + 1], zs[zs.length - 1]), y), horiz * 0.8, C.jacket, 8);
  return { P, L, xs, zs };
}

/** A boat landing on a jacket face (z, facing out = ±1) with fender tubes, a landing and its light. */
export function boatLanding(kit, lamps, cx, z, out, width = 9) {
  const zo = z + out * 2.4;
  for (const dx of [-width / 2, -width / 6, width / 6, width / 2]) kit.tube("jacket", [cx + dx, -4.5, zo], [cx + dx, 7, zo], 0.34, C.jacket, 10);
  for (const y of [-2.5, 1.5, 5.2]) kit.tube("jacket", [cx - width / 2, y, zo], [cx + width / 2, y, zo], 0.26, C.jacket, 8);
  for (const dx of [-width / 2, width / 2]) for (const y of [-2.5, 5.2]) kit.tube("jacket", [cx + dx, y, z], [cx + dx, y, zo], 0.26, C.jacket, 8);
  kit.box("deck", [cx, 7, z + out * 1.3], [width, 0.22, 2.6], C.dark);
  rails(kit, "paint", [[cx - width / 2, z + out * 2.5], [cx + width / 2, z + out * 2.5]], 7.1, C.yellow);
  kit.tube("paint", [cx + width / 2 - 0.6, 7.1, z + out * 0.4], [cx + width / 2 - 0.6, EL.cellar, z + out * 0.4], 0.05, C.yellow, 4);
  lamps.push([cx, 9.6, z + out * 2.6, LAMP.sodium]);
}
