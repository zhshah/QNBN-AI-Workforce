import { useEffect, useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";
import { C, Kit, rails, vessel } from "./kit.js";
import { HELIDECK, LNG, PSV } from "./layout.js";
import { LAMP, container, SPHERE } from "./parts.js";
import { Glows } from "./Platform.jsx";
import { sign } from "./textures.js";
import { patch } from "./env.js";

// What moves round the platform: the supply vessel holding station on DP under the crane, the S-92 flying its loop and
// landing on the helideck, and an LNG carrier on the horizon.

/** A hull outline (plan), bow at +x, extruded from y0 to y1. */
function hull(kit, key, L, B, y0, y1, color, bowStart = 0.55) {
  const s = new THREE.Shape();
  const h = L / 2;
  s.moveTo(-h, -B / 2 + 0.6);
  s.lineTo(-h + 1.2, -B / 2);
  s.lineTo(h * bowStart, -B / 2);
  s.bezierCurveTo(h * 0.86, -B / 2, h * 0.98, -B * 0.22, h, 0);
  s.bezierCurveTo(h * 0.98, B * 0.22, h * 0.86, B / 2, h * bowStart, B / 2);
  s.lineTo(-h + 1.2, B / 2);
  s.lineTo(-h, B / 2 - 0.6);
  s.closePath();
  const g = new THREE.ExtrudeGeometry(s, { depth: y1 - y0, bevelEnabled: false, curveSegments: 10 });
  g.rotateX(Math.PI / 2);
  g.translate(0, y1, 0);
  kit.add(key, g, new THREE.Matrix4(), color);
  g.dispose();
}

function buildPsv() {
  const kit = new Kit();
  const lamps = [];
  hull(kit, "paint", 84, 18, -5.5, 0.4, C.rust);
  hull(kit, "paint", 84, 18, 0.4, 4.6, [0.62, 0.08, 0.03]);
  kit.box("deck", [-12, 3.4, 0], [60, 0.3, 16.6], C.dark);
  for (const z of [-8.75, 8.75]) {
    kit.box("paint", [-12, 5.2, z], [60, 1.3, 0.35], [0.62, 0.08, 0.03]);
    for (let x = -41; x <= 17; x += 3.2) kit.box("paint", [x, 6.4, z * 0.97], [0.3, 3.2, 0.3], C.yellow);
    kit.box("paint", [-12, 7.9, z * 0.97], [60, 0.3, 0.3], C.yellow);
  }
  // superstructure forward: three white decks, the wrap-round bridge, funnels and the mast
  kit.box("clad", [27, 6.6, 0], [18, 4.4, 16.4], C.white);
  kit.box("clad", [28, 10.6, 0], [15, 3.6, 15], C.white);
  kit.box("clad", [29, 14.2, 0], [12, 3.4, 15.6], C.white);
  kit.box("glass", [29.1, 14.6, 0], [12.2, 1.4, 15.7], C.dark);
  for (const y of [6.9, 10.9]) for (const z of [-8.25, 8.25]) for (let x = 20; x <= 34; x += 2.2) kit.box("glass", [x, y, z * (y > 8 ? 0.91 : 1)], [1.2, 0.9, 0.1], C.dark);
  for (const y of [6.9, 10.9]) kit.box("glass", [y > 8 ? 35.55 : 36.05, y, 0], [0.1, 0.9, 11], C.dark);
  kit.box("paint", [29, 16.05, 0], [12.6, 0.3, 16.2], C.offwhite);
  for (const z of [-5.2, 5.2]) vessel(kit, "paint", [21, 12.6, z], "y", 6, 0.9, C.white, 12);
  kit.tube("paint", [31, 16.2, 0], [31, 26, 0], 0.25, C.white, 8);
  kit.box("paint", [31, 22.5, 0], [0.2, 0.2, 5], C.white);
  kit.box("paint", [31.5, 19.4, 0], [3.4, 0.25, 0.6], C.dark);
  kit.box("paint", [38, 4.9, 0], [8, 1.0, 12], C.white);
  // cargo deck: containers, a pipe bundle, the tote tanks
  container(kit, -30, 3.55, -4.2, 0, C.blue);
  container(kit, -30, 3.55, -1.5, 0, C.orange);
  container(kit, -22.5, 3.55, 4.5, 0, C.green);
  container(kit, -12, 3.55, -4.5, 0, C.red);
  container(kit, -12, 6.15, -4.5, 0, C.yellow);
  container(kit, 2, 3.55, 3.8, 0, C.teal);
  for (let i = 0; i < 9; i++) kit.tube("paint", [-38, 3.9 + (i % 3) * 0.42, 1.2 + Math.floor(i / 3) * 0.42], [-16, 3.9 + (i % 3) * 0.42, 1.2 + Math.floor(i / 3) * 0.42], 0.2, C.grey, 8);
  for (let i = 0; i < 4; i++) kit.box("paint", [6 + i * 2.2, 4.6, -5], [1.6, 2.2, 1.6], C.alu);
  kit.box("paint", [-41.6, 4.4, 0], [1.2, 1.6, 6], C.dark);
  for (const z of [-2, 2]) kit.tube("paint", [-40.5, 3.5, z], [-40.5, 5.2, z], 0.25, C.yellow, 8);
  rails(kit, "paint", [[19, -7.8], [36, -7.8], [36, 7.8], [19, 7.8]], 8.8, C.white);
  lamps.push([18, 9, -6, LAMP.led], [18, 9, 6, LAMP.led], [18, 12.4, 0, LAMP.led], [31, 26.2, 0, LAMP.led], [31, 24.2, 0, LAMP.red], [31, 21.8, 0, LAMP.led], [31, 19.6, 0, LAMP.red]);
  lamps.push([34, 14.6, -8.2, LAMP.red], [34, 14.6, 8.2, LAMP.green], [-41, 6, 0, LAMP.led], [-20, 8.3, -8.6, LAMP.sodium], [-20, 8.3, 8.6, LAMP.sodium]);
  return { geos: kit.build(), lamps };
}

function buildLng() {
  const kit = new Kit();
  const lamps = [];
  hull(kit, "paint", 290, 48, -11, 1, [0.45, 0.07, 0.05], 0.7);
  hull(kit, "paint", 290, 48, 1, 15, [0.05, 0.08, 0.13], 0.7);
  kit.box("paint", [5, 15.2, 0], [235, 0.5, 44], C.grey);
  kit.box("paint", [8, 17, 0], [200, 3.4, 12], C.offwhite);
  for (let i = 0; i < 4; i++) {
    const x = 90 - i * 46;
    kit.shape("paint", SPHERE, [x, 16, 0], [0, 0, 0], [21, 21, 21], C.cream);
    kit.tube("paint", [x, 16, 0], [x, 17.6, 0], 21.3, [0.6, 0.55, 0.45], 40, true);
    kit.box("paint", [x, 37.6, 0], [4, 2.4, 4], C.white);
  }
  kit.box("clad", [-122, 30, 0], [22, 30, 36], C.white);
  kit.box("glass", [-110.9, 41, 0], [0.4, 2.2, 34], C.dark);
  kit.box("paint", [-122, 45.5, 0], [24, 1, 40], C.white);
  kit.tube("paint", [-136, 30, 0], [-136, 52, 0], 4.2, C.dark, 14);
  kit.box("paint", [-136, 48, 0], [6, 6, 9], [0.5, 0.1, 0.06]);
  kit.tube("paint", [-118, 46, 0], [-118, 60, 0], 0.5, C.white, 6);
  lamps.push([-118, 60.5, 0, LAMP.led], [136, 22, 0, LAMP.led], [-120, 46.5, -20, LAMP.red], [-120, 46.5, 20, LAMP.green]);
  for (let x = -100; x <= 110; x += 21) lamps.push([x, 22, 0, LAMP.sodium]);
  return { geos: kit.build(), lamps };
}

/** A body that floats: heaves, rolls and pitches gently on the swell. */
function useFloat(ref, base, heading, roll = 0.025, seed = 0) {
  useFrame(({ clock }) => {
    if (!ref.current) return;
    const t = clock.elapsedTime + seed;
    ref.current.position.set(base[0], base[1] + Math.sin(t * 0.55) * 0.35 + Math.sin(t * 0.9) * 0.12, base[2]);
    ref.current.rotation.set(Math.sin(t * 0.47) * roll, heading, Math.sin(t * 0.61) * roll * 0.5);
  });
}

export function SupplyVessel({ mats, tex, ghost }) {
  const model = useMemo(() => buildPsv(), []);
  const name = useMemo(() => {
    const t = sign("DHOW BAY FALCON", { w: 1024, h: 128, bg: null, fg: "#ffffff", font: "bold 96px Segoe UI, Arial, sans-serif" });
    return { t, m: patch(new THREE.MeshStandardMaterial({ map: t, transparent: true, roughness: 0.6, side: THREE.DoubleSide }), {}) };
  }, []);
  useEffect(
    () => () => {
      Object.values(model.geos).forEach((g) => g.dispose());
      name.t.dispose();
      name.m.dispose();
    },
    [model, name],
  );
  const ref = useRef();
  useFloat(ref, PSV.at, PSV.heading, 0.03, 1.3);
  return (
    <group ref={ref}>
      {Object.entries(model.geos).map(([k, g]) => (
        <mesh key={k} geometry={g} material={ghost ?? mats[k] ?? mats.paint} castShadow receiveShadow />
      ))}
      {!ghost && (
        <>
          <mesh material={name.m} position={[30, 2.6, 9.05]}>
            <planeGeometry args={[16, 2]} />
          </mesh>
          <mesh material={name.m} position={[30, 2.6, -9.05]} rotation={[0, Math.PI, 0]}>
            <planeGeometry args={[16, 2]} />
          </mesh>
        </>
      )}
      <Glows lamps={model.lamps} tex={tex} />
    </group>
  );
}

export function LngCarrier({ mats, tex }) {
  const model = useMemo(() => buildLng(), []);
  useEffect(() => () => Object.values(model.geos).forEach((g) => g.dispose()), [model]);
  const ref = useRef();
  useFloat(ref, LNG.at, LNG.heading, 0.008, 4.2);
  return (
    <group ref={ref}>
      {Object.entries(model.geos).map(([k, g]) => (
        <mesh key={k} geometry={g} material={mats[k] ?? mats.paint} />
      ))}
      <Glows lamps={model.lamps} tex={tex} scale={2.5} />
    </group>
  );
}

// The S-92's day: a loop round the field, the approach from the south-west, a landing, a turnround, the departure.
const KEYS = [
  [0, -700, 170, 300],
  [13, -260, 165, 640],
  [26, 330, 165, 540],
  [38, 640, 160, 40],
  [50, 380, 150, -470],
  [62, -280, 140, -520],
  [72, -660, 125, -170],
  [82, -470, 100, 130],
  [92, -190, 72, 75],
  [100, -96, 58.5, 14],
  [106, HELIDECK.c[0], HELIDECK.c[1] + 4.5, HELIDECK.c[2]],
  [110, HELIDECK.c[0], HELIDECK.c[1] + 2.15, HELIDECK.c[2]],
  [128, HELIDECK.c[0], HELIDECK.c[1] + 2.15, HELIDECK.c[2]],
  [133, HELIDECK.c[0] - 2, HELIDECK.c[1] + 9, HELIDECK.c[2] - 2],
  [140, -110, 80, -50],
  [149, -330, 125, -20],
  [160, -640, 165, 170],
  [168, -700, 170, 300],
];
const CYCLE = 168;
const cr = (p0, p1, p2, p3, t) => {
  const t2 = t * t;
  const t3 = t2 * t;
  return 0.5 * (2 * p1 + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 + (-p0 + 3 * p1 - 3 * p2 + p3) * t3);
};
function flight(time, hold) {
  if (hold) {
    const a = time * 0.06;
    return [Math.cos(a) * 520 - 40, 170, Math.sin(a) * 520];
  }
  const t = ((time % CYCLE) + CYCLE) % CYCLE;
  let i = KEYS.findIndex((k, j) => j < KEYS.length - 1 && t >= k[0] && t < KEYS[j + 1][0]);
  if (i < 0) i = 0;
  const k = (j) => KEYS[Math.max(0, Math.min(KEYS.length - 1, j))];
  const a = k(i);
  const b = k(i + 1);
  const u = (t - a[0]) / (b[0] - a[0]);
  const parked = a[1] === b[1] && a[2] === b[2] && a[3] === b[3];
  if (parked) return [a[1], a[2], a[3]];
  const s = u * u * (3 - 2 * u) * 0.35 + u * 0.65;
  return [1, 2, 3].map((c) => cr(k(i - 1)[c], a[c], b[c], k(i + 2)[c], s));
}

export function Helicopter({ hold, tex }) {
  const body = useRef();
  const rotor = useRef();
  const tail = useRef();
  const disc = useRef();
  const st = useRef({ yaw: 0, bank: 0, prev: null });
  const look = useMemo(() => ({ white: new THREE.MeshStandardMaterial({ color: "#eef0f2", roughness: 0.35, metalness: 0.2 }), band: new THREE.MeshStandardMaterial({ color: "#e0541b", roughness: 0.45 }), dark: new THREE.MeshStandardMaterial({ color: "#14181d", roughness: 0.2, metalness: 0.6 }), grey: new THREE.MeshStandardMaterial({ color: "#6f7780", roughness: 0.5 }), blur: new THREE.MeshBasicMaterial({ color: "#20262c", transparent: true, opacity: 0.16, depthWrite: false, side: THREE.DoubleSide }) }), []);
  useEffect(() => () => Object.values(look).forEach((m) => m.dispose()), [look]);
  const lamps = useMemo(() => [[0, 2.6, 0, LAMP.red], [0, -1.5, 0, LAMP.red], [1.2, -0.2, 1.6, LAMP.green], [1.2, -0.2, -1.6, LAMP.red], [-11.4, 1.6, 0, LAMP.led], [5.6, -1.2, 0, LAMP.led]], []);
  useFrame(({ clock }, dt) => {
    const t = clock.elapsedTime + 98;
    const p = flight(t, hold);
    const q = flight(t + 0.5, hold);
    const s = st.current;
    const vx = q[0] - p[0];
    const vz = q[2] - p[2];
    const speed = Math.hypot(vx, vz) / 0.5;
    if (speed > 3) {
      const yaw = Math.atan2(-vz, vx);
      let d = yaw - s.yaw;
      d = Math.atan2(Math.sin(d), Math.cos(d));
      s.yaw += d * Math.min(1, dt * 1.8);
      s.bank += (THREE.MathUtils.clamp(-d * 2.2, -0.45, 0.45) - s.bank) * Math.min(1, dt * 2);
    } else s.bank *= 0.95;
    const onDeck = speed < 0.4 && Math.abs(p[1] - (HELIDECK.c[1] + 2.15)) < 0.3;
    if (body.current) {
      body.current.position.set(...p);
      body.current.rotation.set(s.bank, s.yaw, -THREE.MathUtils.clamp(speed / 160, 0, 0.14), "YXZ");
    }
    const spin = onDeck ? 14 : 30;
    if (rotor.current) rotor.current.rotation.y += dt * spin;
    if (tail.current) tail.current.rotation.z += dt * spin * 4;
    if (disc.current) disc.current.material.opacity = onDeck ? 0.08 : 0.16;
  });
  return (
    <group ref={body}>
      <mesh material={look.white} scale={[4.6, 1.55, 1.45]} position={[0.6, 0.2, 0]} castShadow>
        <sphereGeometry args={[1, 24, 14]} />
      </mesh>
      <mesh material={look.band} scale={[4.2, 0.34, 1.47]} position={[0.5, -0.45, 0]}>
        <sphereGeometry args={[1, 24, 8]} />
      </mesh>
      <mesh material={look.dark} scale={[1.3, 0.7, 1.2]} position={[3.9, 0.55, 0]}>
        <sphereGeometry args={[1, 16, 10]} />
      </mesh>
      <mesh material={look.dark} position={[0.6, 0.45, 0]} scale={[2.8, 0.5, 1.47]}>
        <boxGeometry args={[1, 1, 1]} />
      </mesh>
      <mesh material={look.white} position={[-6.6, 0.75, 0]} rotation={[0, 0, Math.PI / 2 + 0.06]}>
        <cylinderGeometry args={[0.38, 0.85, 8.2, 12]} />
      </mesh>
      <mesh material={look.white} position={[-10.6, 1.9, 0]} rotation={[0, 0, -0.35]}>
        <boxGeometry args={[1.5, 2.8, 0.22]} />
      </mesh>
      <mesh material={look.white} position={[-9.6, 0.9, 0]}>
        <boxGeometry args={[1.1, 0.12, 3.4]} />
      </mesh>
      {[-1, 1].map((sd) => (
        <mesh key={sd} material={look.grey} position={[0.2, -1.05, sd * 1.5]} scale={[1.8, 0.45, 0.42]}>
          <sphereGeometry args={[1, 12, 8]} />
        </mesh>
      ))}
      {[-1, 1].map((sd) => (
        <mesh key={`w${sd}`} material={look.dark} position={[0.2, -1.62, sd * 1.5]}>
          <cylinderGeometry args={[0.32, 0.32, 0.25, 10]} />
        </mesh>
      ))}
      <mesh material={look.grey} position={[0.4, 1.95, 0]}>
        <cylinderGeometry args={[0.35, 0.5, 0.8, 10]} />
      </mesh>
      <group ref={rotor} position={[0.4, 2.45, 0]}>
        {[0, 1, 2, 3].map((i) => (
          <mesh key={i} material={look.dark} rotation={[0, (i * Math.PI) / 2, 0]} position={[Math.cos((i * Math.PI) / 2) * 4.3, 0, -Math.sin((i * Math.PI) / 2) * 4.3]}>
            <boxGeometry args={[8.4, 0.08, 0.52]} />
          </mesh>
        ))}
        <mesh ref={disc} material={look.blur} rotation={[-Math.PI / 2, 0, 0]}>
          <circleGeometry args={[8.6, 40]} />
        </mesh>
      </group>
      <group ref={tail} position={[-11.0, 2.4, 0.3]}>
        {[0, 1].map((i) => (
          <mesh key={i} material={look.dark} rotation={[0, 0, (i * Math.PI) / 2]}>
            <boxGeometry args={[2.9, 0.18, 0.06]} />
          </mesh>
        ))}
      </group>
      <Glows lamps={lamps} tex={tex} scale={0.8} />
    </group>
  );
}

