// The people of the hospital, instanced: staff in blue and green scrubs, surgeons in gowns, paramedics, patients and
// visitors. Figures stand, lean over a table, sit, or walk a route with their legs swinging; all in five draw calls.
import { useLayoutEffect, useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";

export const SCRUB = { gown: "#3a9a8a", blue: "#2f6fd6", teal: "#1aa59b", navy: "#1f3b8a", green: "#2f9e6a", white: "#f1f4f7", paramedic: "#2e7d4f", lead: "#5b4b9a", porter: "#5c6b80", patient: "#a9c9e8", grey: "#8794a6", sand: "#c9b38a", rose: "#c46a8a", black: "#2a2f38" };
const SKIN = ["#c99b77", "#a0714f", "#e0b48f", "#7a5236", "#f1c9a5", "#b88660"];
const HAIR = ["#2b211b", "#3a2a1f", "#1d1a18", "#5a4030", "#2a2a2a"];

const legGeo = new THREE.BoxGeometry(0.13, 0.82, 0.15).translate(0, -0.41, 0);
const torsoGeo = new THREE.CapsuleGeometry(0.19, 0.42, 6, 14);
const headGeo = new THREE.SphereGeometry(0.115, 16, 12);
const capGeo = new THREE.SphereGeometry(0.128, 14, 8, 0, Math.PI * 2, 0, Math.PI / 2);
const mat = new THREE.MeshStandardMaterial({ color: "#ffffff", roughness: 0.62 });
const skinMat = new THREE.MeshStandardMaterial({ color: "#ffffff", roughness: 0.55 });

const _m = new THREE.Matrix4();
const _base = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _e = new THREE.Euler();
const _v = new THREE.Vector3();
const _s = new THREE.Vector3();
const _c = new THREE.Color();

/** A route as a curve (closed loops by default). */
export function route(points, y = 0, closed = true) {
  return new THREE.CatmullRomCurve3(
    points.map(([x, z]) => new THREE.Vector3(x, y, z)),
    closed,
    "catmullrom",
    0.2,
  );
}

/**
 * figures: [{ p: [x, y, z], ry, body, cap, pose: "stand" | "lean" | "sit", s, sway }]
 * walkers: [{ curve, speed (m/s), body, cap, phase, s }]
 */
export default function People({ figures = [], walkers = [], hidden = null }) {
  const legL = useRef();
  const legR = useRef();
  const torso = useRef();
  const head = useRef();
  const cap = useRef();
  const count = figures.length + walkers.length;
  const looks = useMemo(
    () =>
      [...figures, ...walkers].map((f, i) => ({
        body: new THREE.Color(f.body ?? SCRUB.blue),
        legs: new THREE.Color(f.legs ?? f.body ?? SCRUB.blue).multiplyScalar(f.legs ? 1 : 0.82),
        skin: new THREE.Color(f.skin ?? SKIN[i % SKIN.length]),
        cap: new THREE.Color(f.cap ?? HAIR[i % HAIR.length]),
        s: f.s ?? 0.94 + ((i * 37) % 9) / 100,
        phase: f.phase ?? (i * 0.137) % 1,
      })),
    [figures, walkers],
  );
  const lengths = useMemo(() => walkers.map((w) => w.curve.getLength()), [walkers]);
  const at = useRef([]);
  useLayoutEffect(() => {
    at.current = walkers.map((w, i) => w.phase ?? (i * 0.29) % 1);
    for (const [ref, key] of [
      [legL, "legs"],
      [legR, "legs"],
      [torso, "body"],
      [head, "skin"],
      [cap, "cap"],
    ]) {
      const mesh = ref.current;
      if (!mesh) continue;
      looks.forEach((l, i) => mesh.setColorAt(i, l[key]));
      mesh.instanceColor.needsUpdate = true;
    }
  }, [looks, walkers]);

  useFrame(({ clock }, dt) => {
    if (!torso.current) return;
    const t = clock.elapsedTime;
    const place = (i, x, y, z, ry, pose, swing, lean, s) => {
      _e.set(0, ry, 0);
      _q.setFromEuler(_e);
      _base.compose(_v.set(x, y, z), _q, _s.set(s, s, s));
      const sit = pose === "sit";
      const hip = sit ? 0.47 : 0.84;
      // Legs: from the hip, swinging (walking) or forward (sitting).
      for (const [ref, side, sign] of [
        [legL, -0.085, 1],
        [legR, 0.085, -1],
      ]) {
        const rx = sit ? -1.45 : swing * sign;
        _m.makeRotationX(rx).setPosition(side, hip, sit ? 0.02 : 0);
        ref.current.setMatrixAt(i, _m.premultiply(_base));
      }
      const ty = hip + (sit ? 0.38 : 0.39);
      _m.makeRotationX(lean).setPosition(0, ty, sit ? -0.04 : 0);
      _m.scale(_s.set(1, 1, 0.78));
      torso.current.setMatrixAt(i, _m.premultiply(_base));
      const hy = ty + 0.52 * Math.cos(lean);
      const hz = 0.52 * Math.sin(lean) + (sit ? -0.04 : 0);
      _m.makeTranslation(0, hy, hz).premultiply(_base);
      head.current.setMatrixAt(i, _m);
      _m.makeTranslation(0, hy + 0.035, hz - 0.005).premultiply(_base);
      cap.current.setMatrixAt(i, _m);
    };
    figures.forEach((f, i) => {
      const l = looks[i];
      const hide = hidden?.(f);
      if (hide) {
        place(i, 0, -50, 0, 0, "stand", 0, 0, 0.0001);
        return;
      }
      const sway = f.sway ?? 1;
      const lean = (f.pose === "lean" ? 0.32 : f.pose === "sit" ? -0.08 : 0) + Math.sin(t * 0.9 + l.phase * 20) * 0.035 * sway;
      const ry = (f.ry ?? 0) + Math.sin(t * 0.5 + l.phase * 11) * 0.12 * sway;
      place(i, f.p[0], f.p[1], f.p[2], ry, f.pose ?? "stand", 0, lean, l.s);
    });
    walkers.forEach((w, j) => {
      const i = figures.length + j;
      const l = looks[i];
      const u = ((w.phase ?? (j * 0.29) % 1) + (t * (w.speed ?? 1.1)) / lengths[j]) % 1;
      const p = w.curve.getPointAt(u);
      const tan = w.curve.getTangentAt(u);
      const swing = Math.sin(t * 7.5 + l.phase * 30) * 0.42;
      place(i, p.x, p.y + Math.abs(Math.sin(t * 7.5 + l.phase * 30)) * 0.025, p.z, Math.atan2(tan.x, tan.z), "stand", swing, 0.04, l.s);
    });
    for (const ref of [legL, legR, torso, head, cap]) ref.current.instanceMatrix.needsUpdate = true;
  });
  if (!count) return null;
  return (
    <group>
      <instancedMesh ref={legL} args={[legGeo, mat, count]} castShadow frustumCulled={false} />
      <instancedMesh ref={legR} args={[legGeo, mat, count]} castShadow frustumCulled={false} />
      <instancedMesh ref={torso} args={[torsoGeo, mat, count]} castShadow frustumCulled={false} />
      <instancedMesh ref={head} args={[headGeo, skinMat, count]} castShadow frustumCulled={false} />
      <instancedMesh ref={cap} args={[capGeo, mat, count]} frustumCulled={false} />
    </group>
  );
}

void _c;
