import * as THREE from "three";

// Procedural modelling kit: everything static is appended into one bucket per material (positions, normals, UVs in
// metres, vertex colours) and merged, so a whole platform is a handful of draw calls. Helpers build the parts offshore
// structures are made of: tubulars, beams, lattice towers and booms, handrails, stairs, vessels.

const _v = new THREE.Vector3();
const _n = new THREE.Vector3();
const _nm = new THREE.Matrix3();
const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _s = new THREE.Vector3();
const _a = new THREE.Vector3();
const _b = new THREE.Vector3();
const Y = new THREE.Vector3(0, 1, 0);

/** sRGB hex → linear [r, g, b] for vertex colours. */
export const col = (hex) => {
  const c = new THREE.Color(hex);
  return [c.r, c.g, c.b];
};
export const C = {
  yellow: col("#f2b705"),
  jacket: col("#f0b400"),
  white: col("#e9e7e0"),
  offwhite: col("#d9d6cc"),
  grey: col("#a3a8ab"),
  steel: col("#7d848a"),
  dark: col("#3b3f44"),
  black: col("#17191c"),
  red: col("#b5241b"),
  orange: col("#ff5a12"),
  blue: col("#2b5f93"),
  teal: col("#3f8f88"),
  green: col("#3d6b3f"),
  cream: col("#cfc6ae"),
  rust: col("#7a3b1c"),
  concrete: col("#8d8a80"),
  alu: col("#c9ced3"),
};

const CYL = new Map();
function cylinder(seg, open) {
  const key = `${seg}${open ? "o" : ""}`;
  if (!CYL.has(key)) CYL.set(key, new THREE.CylinderGeometry(1, 1, 1, seg, 1, open));
  return CYL.get(key);
}

export class Kit {
  constructor() {
    this.buckets = new Map();
  }
  bucket(key) {
    let b = this.buckets.get(key);
    if (!b) {
      b = { p: [], n: [], u: [], c: [], i: [] };
      this.buckets.set(key, b);
    }
    return b;
  }
  /** Appends `geo` transformed by `m`, in colour `c`; its UVs are multiplied by `uv` ([su, sv]). */
  add(key, geo, m, c = C.white, uv = null) {
    const b = this.bucket(key);
    const pos = geo.attributes.position;
    const nor = geo.attributes.normal;
    const tex = geo.attributes.uv;
    const base = b.p.length / 3;
    _nm.getNormalMatrix(m);
    for (let k = 0; k < pos.count; k++) {
      _v.fromBufferAttribute(pos, k).applyMatrix4(m);
      b.p.push(_v.x, _v.y, _v.z);
      _n.fromBufferAttribute(nor, k).applyMatrix3(_nm).normalize();
      b.n.push(_n.x, _n.y, _n.z);
      if (tex) b.u.push(tex.getX(k) * (uv ? uv[0] : 1), tex.getY(k) * (uv ? uv[1] : 1));
      else b.u.push(0, 0);
      b.c.push(c[0], c[1], c[2]);
    }
    if (geo.index) for (let k = 0; k < geo.index.count; k++) b.i.push(base + geo.index.getX(k));
    else for (let k = 0; k < pos.count; k++) b.i.push(base + k);
  }
  /** A box centred at `c` of size `s`, turned `rotY` about the vertical; UVs in metres on every face. */
  box(key, c, s, color = C.white, rotY = 0) {
    const b = this.bucket(key);
    const [sx, sy, sz] = s;
    const cos = Math.cos(rotY);
    const sin = Math.sin(rotY);
    const base = b.p.length / 3;
    // +x, -x, +y, -y, +z, -z faces: normal, u axis, v axis, sizes
    const faces = [
      [[1, 0, 0], [0, 0, -1], [0, 1, 0], sz, sy],
      [[-1, 0, 0], [0, 0, 1], [0, 1, 0], sz, sy],
      [[0, 1, 0], [1, 0, 0], [0, 0, -1], sx, sz],
      [[0, -1, 0], [1, 0, 0], [0, 0, 1], sx, sz],
      [[0, 0, 1], [1, 0, 0], [0, 1, 0], sx, sy],
      [[0, 0, -1], [-1, 0, 0], [0, 1, 0], sx, sy],
    ];
    let v = 0;
    for (const [n, u, w, fu, fv] of faces) {
      const nx = n[0] * cos + n[2] * sin;
      const nz = -n[0] * sin + n[2] * cos;
      for (const [du, dv] of [[-0.5, -0.5], [0.5, -0.5], [0.5, 0.5], [-0.5, 0.5]]) {
        const lx = (n[0] * sx) / 2 + u[0] * du * (Math.abs(u[0]) ? sx : 0) + w[0] * dv * (Math.abs(w[0]) ? sx : 0);
        const ly = (n[1] * sy) / 2 + u[1] * du * (Math.abs(u[1]) ? sy : 0) + w[1] * dv * (Math.abs(w[1]) ? sy : 0);
        const lz = (n[2] * sz) / 2 + u[2] * du * (Math.abs(u[2]) ? sz : 0) + w[2] * dv * (Math.abs(w[2]) ? sz : 0);
        b.p.push(c[0] + lx * cos + lz * sin, c[1] + ly, c[2] - lx * sin + lz * cos);
        b.n.push(nx, n[1], nz);
        b.u.push((du + 0.5) * fu, (dv + 0.5) * fv);
        b.c.push(color[0], color[1], color[2]);
      }
      b.i.push(base + v, base + v + 1, base + v + 2, base + v, base + v + 2, base + v + 3);
      v += 4;
    }
  }
  /** A tube of radius `r` from point a to point b. */
  tube(key, a, b, r, color = C.white, seg = 8, open = true, r2 = r) {
    _a.set(a[0], a[1], a[2]);
    _b.set(b[0], b[1], b[2]);
    const len = _a.distanceTo(_b);
    if (len < 1e-4) return;
    _v.subVectors(_b, _a).normalize();
    _q.setFromUnitVectors(Y, _v);
    _s.set(1, len, 1);
    const geo = r2 === r ? cylinder(seg, open) : new THREE.CylinderGeometry(r2, r, 1, seg, 1, open);
    _m.compose(_a.clone().add(_b).multiplyScalar(0.5), _q, r2 === r ? _s.set(r, len, r) : _s);
    this.add(key, geo, _m, color, [Math.PI * 2 * r, len]);
  }
  /** A rectangular member (w wide, h deep) from a to b, its depth kept as vertical as it can be. */
  bar(key, a, b, w, h, color = C.white) {
    _a.set(a[0], a[1], a[2]);
    _b.set(b[0], b[1], b[2]);
    const len = _a.distanceTo(_b);
    if (len < 1e-4) return;
    const dir = _v.subVectors(_b, _a).normalize().clone();
    const ref = Math.abs(dir.y) > 0.95 ? new THREE.Vector3(1, 0, 0) : Y;
    const side = new THREE.Vector3().crossVectors(dir, ref).normalize();
    const up = new THREE.Vector3().crossVectors(side, dir).normalize();
    const basis = new THREE.Matrix4().makeBasis(dir.multiplyScalar(len), up.multiplyScalar(h), side.multiplyScalar(w));
    basis.setPosition(_a.clone().add(_b).multiplyScalar(0.5));
    this.add(key, UNIT_BOX, basis, color, [len, h]);
  }
  /** Any geometry placed at `p` (rotation as Euler [x, y, z]) and scaled. */
  shape(key, geo, p, rot = [0, 0, 0], scale = [1, 1, 1], color = C.white, uv = null) {
    _m.compose(_a.set(p[0], p[1], p[2]), _q.setFromEuler(new THREE.Euler(rot[0], rot[1], rot[2])), _s.set(scale[0], scale[1], scale[2]));
    this.add(key, geo, _m, color, uv);
  }
  build() {
    const out = {};
    for (const [key, b] of this.buckets) {
      if (!b.i.length) continue;
      const g = new THREE.BufferGeometry();
      g.setAttribute("position", new THREE.Float32BufferAttribute(b.p, 3));
      g.setAttribute("normal", new THREE.Float32BufferAttribute(b.n, 3));
      g.setAttribute("uv", new THREE.Float32BufferAttribute(b.u, 2));
      g.setAttribute("color", new THREE.Float32BufferAttribute(b.c, 3));
      g.setIndex(b.p.length / 3 > 65535 ? new THREE.Uint32BufferAttribute(b.i, 1) : new THREE.Uint16BufferAttribute(b.i, 1));
      g.computeBoundingSphere();
      out[key] = g;
    }
    return out;
  }
}
const UNIT_BOX = new THREE.BoxGeometry(1, 1, 1);

// ---------------------------------------------------------------------------------------------------------- helpers

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const mul = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
const len3 = (a) => Math.hypot(a[0], a[1], a[2]);
const norm = (a) => mul(a, 1 / (len3(a) || 1));
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const V3 = { sub, add, mul, len: len3, norm, cross, lerp: (a, b, t) => add(a, mul(sub(b, a), t)) };

/**
 * A lattice (derrick, crane boom, flare boom, bridge): `section` is the cross-section's corners on a unit square (-1..1),
 * scaled from w0 at a to w1 at b; chords along the corners, frames at every panel and a zig-zag (or X) on every face.
 */
export function lattice(kit, key, { a, b, up = [0, 1, 0], section, w0, w1 = w0, h0 = w0, h1 = w1, panels, rc, rb, color, x = false, faces = null, seg = 6 }) {
  const axis = norm(sub(b, a));
  const L = len3(sub(b, a));
  let side = cross(axis, up);
  if (len3(side) < 1e-3) side = cross(axis, [1, 0, 0]);
  side = norm(side);
  const up2 = norm(cross(side, axis));
  const at = (t, k) => {
    const w = w0 + (w1 - w0) * t;
    const h = h0 + (h1 - h0) * t;
    const [sx, sy] = section[k];
    return add(add(add(a, mul(axis, t * L)), mul(side, (sx * w) / 2)), mul(up2, (sy * h) / 2));
  };
  const n = section.length;
  for (let k = 0; k < n; k++) kit.tube(key, at(0, k), at(1, k), rc, color, seg);
  for (let i = 0; i <= panels; i++) {
    const t = i / panels;
    for (let k = 0; k < n; k++) kit.tube(key, at(t, k), at(t, (k + 1) % n), rb, color, 5);
  }
  for (let i = 0; i < panels; i++) {
    const t0 = i / panels;
    const t1 = (i + 1) / panels;
    for (let k = 0; k < n; k++) {
      if (faces && !faces[k]) continue;
      const k2 = (k + 1) % n;
      if (x || i % 2 === 0) kit.tube(key, at(t0, k), at(t1, k2), rb, color, 5);
      if (x || i % 2 === 1) kit.tube(key, at(t0, k2), at(t1, k), rb, color, 5);
    }
  }
  return { at, axis, side, up: up2, L };
}
export const SQUARE = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
export const TRIANGLE = [[-1, -0.8], [1, -0.8], [0, 0.95]];

/** Handrails along a polyline at deck height y (posts every 1.6 m, top and knee rails). */
export function rails(kit, key, pts, y, color = C.yellow, closed = false) {
  const list = closed ? [...pts, pts[0]] : pts;
  for (let i = 0; i < list.length - 1; i++) {
    const [x0, z0] = list[i];
    const [x1, z1] = list[i + 1];
    const L = Math.hypot(x1 - x0, z1 - z0);
    const n = Math.max(1, Math.round(L / 1.6));
    for (let k = 0; k <= n; k++) {
      if (k === n && i < list.length - 2) continue;
      const t = k / n;
      const x = x0 + (x1 - x0) * t;
      const z = z0 + (z1 - z0) * t;
      kit.box(key, [x, y + 0.55, z], [0.06, 1.1, 0.06], color);
    }
    kit.bar(key, [x0, y + 1.1, z0], [x1, y + 1.1, z1], 0.06, 0.06, color);
    kit.bar(key, [x0, y + 0.55, z0], [x1, y + 0.55, z1], 0.045, 0.045, color);
    kit.bar(key, [x0, y + 0.08, z0], [x1, y + 0.08, z1], 0.02, 0.15, color);
  }
}
/** Rails round a rectangle [x0, x1] × [z0, z1], leaving `gaps` ([[x or z, along, from, to]]) open. */
export function rectRails(kit, key, x, z, y, color = C.yellow) {
  rails(kit, key, [[x[0], z[0]], [x[1], z[0]], [x[1], z[1]], [x[0], z[1]]], y, color, true);
}

/** A straight stair flight from `a` (bottom) to `b` (top), w wide, with stringers, treads and handrails. */
export function stair(kit, key, a, b, w = 1.1, color = C.yellow, tread = C.dark) {
  const d = sub(b, a);
  const run = Math.hypot(d[0], d[2]);
  const steps = Math.max(3, Math.round(d[1] / 0.2));
  const side = norm([-d[2], 0, d[0]]);
  const s = mul(side, w / 2);
  kit.bar(key, add(a, s), add(b, s), 0.06, 0.28, color);
  kit.bar(key, sub(a, s), sub(b, s), 0.06, 0.28, color);
  const f = norm([d[0], 0, d[2]]);
  for (let i = 1; i < steps; i++) {
    const p = V3.lerp(a, b, i / steps);
    const rot = Math.atan2(-f[2], f[0]);
    kit.box(key, [p[0], p[1] + 0.03, p[2]], [Math.max(0.24, run / steps + 0.04), 0.04, w], tread, rot);
  }
  for (const sg of [1, -1]) {
    const o = mul(side, (sg * w) / 2);
    kit.bar(key, add(add(a, o), [0, 1, 0]), add(add(b, o), [0, 1, 0]), 0.05, 0.05, color);
    kit.tube(key, add(a, o), add(add(a, o), [0, 1, 0]), 0.03, color, 4);
    kit.tube(key, add(b, o), add(add(b, o), [0, 1, 0]), 0.03, color, 4);
  }
}
/** A zig-zag stair tower up a wall: flights between landings from y0 to y1, running along x from x0 at depth z. */
export function stairTower(kit, key, x0, z, y0, y1, dir = 1, out = 1, color = C.yellow) {
  const n = Math.max(1, Math.round((y1 - y0) / 4));
  const rise = (y1 - y0) / n;
  for (let i = 0; i < n; i++) {
    const ya = y0 + i * rise;
    const zz = z + out * (i % 2 ? 1.25 : 2.5);
    const xa = i % 2 ? x0 + dir * 4.8 : x0;
    const xb = i % 2 ? x0 : x0 + dir * 4.8;
    stair(kit, key, [xa, ya, zz], [xb, ya + rise, zz], 1.0, color);
    kit.box(key, [xb + dir * (i % 2 ? -0.7 : 0.7), ya + rise - 0.05, z + out * 1.9], [1.4, 0.1, 2.6], C.dark);
  }
  kit.tube(key, [x0 - dir * 0.7, y0, z + out * 3.2], [x0 - dir * 0.7, y1 + 1.1, z + out * 3.2], 0.06, color, 4);
  kit.tube(key, [x0 + dir * 5.5, y0, z + out * 3.2], [x0 + dir * 5.5, y1 + 1.1, z + out * 3.2], 0.06, color, 4);
}

/** A pressure vessel: a cylinder along `axis` ("x", "y" or "z") with 2:1 elliptical heads. */
export function vessel(kit, key, c, axis, length, r, color = C.white, seg = 20) {
  const dir = axis === "x" ? [1, 0, 0] : axis === "z" ? [0, 0, 1] : [0, 1, 0];
  const half = length / 2;
  const a = sub(c, mul(dir, half));
  const b = add(c, mul(dir, half));
  kit.tube(key, a, b, r, color, seg, true);
  const head = HEAD;
  for (const [p, sgn] of [[b, 1], [a, -1]]) {
    const q = new THREE.Quaternion().setFromUnitVectors(Y, new THREE.Vector3(...mul(dir, sgn)));
    _m.compose(new THREE.Vector3(...p), q, new THREE.Vector3(r, r * 0.5, r));
    kit.add(key, head, _m, color);
  }
}
const HEAD = new THREE.SphereGeometry(1, 20, 8, 0, Math.PI * 2, 0, Math.PI / 2);

/** A horizontal vessel on two saddles with a platform and handrail on top. */
export function drum(kit, key, c, axis, length, r, color = C.white, saddle = C.grey, deckY = c[1] - r - 0.9) {
  vessel(kit, key, c, axis, length, r, color);
  const along = axis === "x" ? [1, 0, 0] : [0, 0, 1];
  const top = c[1] - r * 0.35;
  for (const t of [-0.3, 0.3]) {
    const p = add(c, mul(along, length * t));
    const h = top - deckY;
    kit.box(key, [p[0], deckY + h / 2, p[2]], axis === "x" ? [0.5, h, r * 1.7] : [r * 1.7, h, 0.5], saddle);
  }
  // nozzles and a manway on top
  for (const t of [-0.38, -0.1, 0.22, 0.4]) {
    const p = add(c, mul(along, length * t));
    kit.tube(key, [p[0], c[1] + r * 0.8, p[2]], [p[0], c[1] + r + 0.55, p[2]], 0.16 + Math.abs(t) * 0.2, C.grey, 8, false);
    kit.tube(key, [p[0], c[1] + r + 0.5, p[2]], [p[0], c[1] + r + 0.62, p[2]], 0.26 + Math.abs(t) * 0.2, C.grey, 10, false);
  }
}

/** Seeded random numbers (the same platform every time). */
export function rng(seed = 7) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
