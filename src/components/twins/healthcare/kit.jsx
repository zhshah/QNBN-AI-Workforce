// Shared pieces of the hospital twin: the palette, shared geometries and materials, static instancing (one draw call for
// many boxes), generated canvas textures, and the status colours.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";

export const STATUS = { ok: "#2ee6a8", warn: "#ffb020", alarm: "#ff3b5c" };
export const TEAL = "#0d9488";
export const hdr = (hex, k = 1) => new THREE.Color(hex).multiplyScalar(k);
export const statusOf = (a) => a?.status ?? "ok";

// Shared geometries: unit shapes scaled per instance.
export const GEO = {
  box: new THREE.BoxGeometry(1, 1, 1),
  rbox: new RoundedBoxGeometry(1, 1, 1, 3, 0.14),
  rboxSoft: new RoundedBoxGeometry(1, 1, 1, 4, 0.3),
  cyl: new THREE.CylinderGeometry(0.5, 0.5, 1, 24),
  cylLow: new THREE.CylinderGeometry(0.5, 0.5, 1, 10),
  sphere: new THREE.SphereGeometry(0.5, 20, 14),
  sphereLow: new THREE.SphereGeometry(0.5, 12, 8),
  plane: new THREE.PlaneGeometry(1, 1),
  disc: new THREE.CircleGeometry(0.5, 40),
  ring: new THREE.RingGeometry(0.88, 1, 56),
};

// Shared materials. White base colours so instance colours set the tint.
export const MAT = {
  paint: new THREE.MeshStandardMaterial({ color: "#ffffff", roughness: 0.62, metalness: 0.02 }),
  satin: new THREE.MeshStandardMaterial({ color: "#ffffff", roughness: 0.36, metalness: 0.04 }),
  steel: new THREE.MeshStandardMaterial({ color: "#ffffff", roughness: 0.26, metalness: 0.86 }),
  floor: new THREE.MeshStandardMaterial({ color: "#ffffff", roughness: 0.42, metalness: 0.0 }),
  glass: new THREE.MeshPhysicalMaterial({ color: "#d4ecfa", roughness: 0.04, metalness: 0.1, transparent: true, opacity: 0.2, depthWrite: false, envMapIntensity: 1.4, side: THREE.DoubleSide }),
  glassTint: new THREE.MeshPhysicalMaterial({ color: "#7fb4d6", roughness: 0.06, metalness: 0.25, transparent: true, opacity: 0.55, depthWrite: false, envMapIntensity: 1.6 }),
  glow: new THREE.MeshBasicMaterial({ color: "#ffffff", toneMapped: false }),
  glowSoft: new THREE.MeshBasicMaterial({ color: "#ffffff", toneMapped: false, transparent: true, opacity: 0.55, depthWrite: false }),
  dark: new THREE.MeshStandardMaterial({ color: "#ffffff", roughness: 0.45, metalness: 0.2 }),
};

const _o = new THREE.Object3D();
const _c = new THREE.Color();

/** Writes `items` ({ p, s, r, c }) into an instanced mesh: position, scale (number or [x, y, z]), rotation, colour. */
export function writeInstances(mesh, items) {
  items.forEach((it, i) => {
    _o.position.set(it.p[0], it.p[1], it.p[2]);
    if (it.r) _o.rotation.set(it.r[0], it.r[1], it.r[2]);
    else _o.rotation.set(0, 0, 0);
    if (typeof it.s === "number") _o.scale.setScalar(it.s);
    else if (it.s) _o.scale.set(it.s[0], it.s[1], it.s[2]);
    else _o.scale.setScalar(1);
    _o.updateMatrix();
    mesh.setMatrixAt(i, _o.matrix);
    if (it.c != null) mesh.setColorAt(i, it.c instanceof THREE.Color ? it.c : _c.set(it.c));
  });
  mesh.count = items.length;
  mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  mesh.computeBoundingSphere();
  mesh.computeBoundingBox();
}

/** Many static copies of one geometry in one draw call (`ref` reaches the instanced mesh). */
export function Batch({ items, geometry = GEO.box, material = MAT.paint, cast = false, receive = true, ref: outer, ...props }) {
  const ref = useRef();
  useLayoutEffect(() => {
    if (ref.current && items.length) writeInstances(ref.current, items);
  }, [items]);
  const setRef = useCallback(
    (el) => {
      ref.current = el;
      if (typeof outer === "function") outer(el);
      else if (outer) outer.current = el;
    },
    [outer],
  );
  if (!items.length) return null;
  return <instancedMesh ref={setRef} args={[geometry, material, items.length]} castShadow={cast} receiveShadow={receive} {...props} />;
}

/** A collector for static boxes and shapes, grouped by look; `Batches` draws each group as one instanced mesh. */
export function makeBins() {
  const bins = {};
  const add = (key) => (p, s, c, r) => {
    (bins[key] ??= []).push({ p, s, c, r });
  };
  return {
    bins,
    wall: add("wall"), // exterior walls and structure: cast shadows
    slab: add("slab"), // slabs, partitions and floors: lit, no shadow cast (the dollhouse stays bright inside)
    floor: add("floor"),
    paint: add("paint"), // furniture and equipment bodies
    satin: add("satin"),
    rbox: add("rbox"),
    soft: add("soft"),
    steel: add("steel"),
    steelCyl: add("steelCyl"),
    cyl: add("cyl"),
    sphere: add("sphere"),
    dark: add("dark"),
    glass: add("glass"),
    glassTint: add("glassTint"),
    glow: add("glow"),
    glowCyl: add("glowCyl"),
  };
}

/** Several collectors' boxes merged by look (so each look is one draw call for the whole campus). */
export function mergeBins(list) {
  const out = {};
  for (const bins of list) for (const [key, items] of Object.entries(bins)) (out[key] ??= []).push(...items);
  return out;
}

const LOOK = {
  wall: [GEO.box, MAT.paint, true],
  slab: [GEO.box, MAT.paint, false],
  floor: [GEO.box, MAT.floor, false],
  paint: [GEO.box, MAT.paint, true],
  satin: [GEO.box, MAT.satin, true],
  rbox: [GEO.rbox, MAT.satin, true],
  soft: [GEO.rboxSoft, MAT.paint, true],
  steel: [GEO.box, MAT.steel, true],
  steelCyl: [GEO.cyl, MAT.steel, true],
  cyl: [GEO.cyl, MAT.paint, true],
  sphere: [GEO.sphere, MAT.satin, true],
  dark: [GEO.box, MAT.dark, true],
  glass: [GEO.box, MAT.glass, false],
  glassTint: [GEO.box, MAT.glassTint, false],
  glow: [GEO.box, MAT.glow, false],
  glowCyl: [GEO.cyl, MAT.glow, false],
};

export function Batches({ bins, shadows = true }) {
  return Object.entries(bins).map(([key, items]) => {
    const [geometry, material, cast] = LOOK[key];
    const lit = !["glass", "glassTint", "glow", "glowCyl"].includes(key);
    return <Batch key={key} items={items} geometry={geometry} material={material} cast={cast && shadows} receive={lit} />;
  });
}

/** A texture drawn on a canvas (signs, screens, panels); `draw(g, w, h)` paints it. */
export function canvasTexture(w, h, draw, { repeat = false } = {}) {
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const g = canvas.getContext("2d");
  draw(g, w, h);
  const t = new THREE.CanvasTexture(canvas);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

/** A generated texture that lives as long as the component (disposed after). */
export function useCanvasTexture(w, h, draw, deps = [], options) {
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const t = useMemo(() => canvasTexture(w, h, draw, options), deps);
  useEffect(() => () => t.dispose(), [t]);
  return t;
}

export const FONT = '"Segoe UI", "Segoe UI Variable", system-ui, Arial, sans-serif';

/** A soft vertical gradient (alpha map for light beams and glows). */
export function gradientTexture(stops) {
  return canvasTexture(4, 128, (g, w, h) => {
    const grad = g.createLinearGradient(0, h, 0, 0);
    for (const [at, color] of stops) grad.addColorStop(at, color);
    g.fillStyle = grad;
    g.fillRect(0, 0, w, h);
  });
}

/** A radial glow sprite texture. */
export function glowTexture(inner = "rgba(255,255,255,1)", outer = "rgba(255,255,255,0)") {
  return canvasTexture(128, 128, (g, w, h) => {
    const grad = g.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2);
    grad.addColorStop(0, inner);
    grad.addColorStop(0.35, inner.replace(/[\d.]+\)$/, "0.45)"));
    grad.addColorStop(1, outer);
    g.fillStyle = grad;
    g.fillRect(0, 0, w, h);
  });
}

/** Rounded rectangle path on a canvas. */
export function rr(g, x, y, w, h, r) {
  g.beginPath();
  g.roundRect(x, y, w, h, r);
}

/** The status colour a reading has against its spec-like thresholds { warn, alarm }. */
export function readingState(v, warn, alarm) {
  if (v == null || (warn == null && alarm == null)) return "ok";
  const high = (alarm ?? Infinity) >= (warn ?? -Infinity);
  if (alarm != null && (high ? v >= alarm : v <= alarm)) return "alarm";
  if (warn != null && (high ? v >= warn : v <= warn)) return "warn";
  return "ok";
}

/** Eases a value towards a target each frame (for lens fades). */
export function approach(current, target, dt, rate = 3) {
  return current + (target - current) * Math.min(1, dt * rate);
}
