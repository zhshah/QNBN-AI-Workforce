// The clinical floors drawn: the emergency department and imaging (level 0), intensive care, dialysis, the laboratory
// and the blood bank (level 2), the pharmacy and vaccines (level 3) and the wards (levels 4-6). MRI magnets with their cold
// heads, CT gantries with lit bores, ICU monitors with live ECG traces, fridges that glow amber when they warm. What is in
// each room is in rooms.js.
import { useEffect, useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";
import { Batch, FONT, GEO, MAT, STATUS, canvasTexture, hdr } from "./kit.jsx";
import { fy } from "./layout.js";
import { FRIDGES, fridgeGlowItem } from "./rooms.js";

const L0 = fy(0);
const L3 = fy(3);

const magnetGeo = (() => {
  const pts = [
    [0.36, -0.86],
    [0.36, 0.86],
    [0.44, 0.93],
    [0.97, 0.93],
    [1.07, 0.84],
    [1.11, 0.0],
    [1.07, -0.84],
    [0.97, -0.93],
    [0.44, -0.93],
    [0.36, -0.86],
  ].map(([r, y]) => new THREE.Vector2(r, y));
  return new THREE.LatheGeometry(pts, 64).rotateX(Math.PI / 2);
})();
const gantryGeo = (() => {
  const s = new THREE.Shape();
  const w = 1.05;
  const r = 0.55;
  s.moveTo(-w + r, -w);
  s.lineTo(w - r, -w);
  s.quadraticCurveTo(w, -w, w, -w + r);
  s.lineTo(w, w - r);
  s.quadraticCurveTo(w, w, w - r, w);
  s.lineTo(-w + r, w);
  s.quadraticCurveTo(-w, w, -w, w - r);
  s.lineTo(-w, -w + r);
  s.quadraticCurveTo(-w, -w, -w + r, -w);
  const hole = new THREE.Path();
  hole.absarc(0, 0.06, 0.4, 0, Math.PI * 2, true);
  s.holes.push(hole);
  return new THREE.ExtrudeGeometry(s, { depth: 0.78, bevelEnabled: true, bevelSize: 0.05, bevelThickness: 0.05, bevelSegments: 3, curveSegments: 40 }).translate(0, 0, -0.39);
})();
const torusGeo = new THREE.TorusGeometry(1, 0.05, 8, 64);

/** Hospital beds (instanced): `beds` are { p, ry, occupied, blanket, kind }. */
function Beds({ beds }) {
  const parts = useMemo(() => {
    const out = { frame: [], base: [], mattress: [], board: [], pillow: [], blanket: [], head: [], rail: [] };
    const v = new THREE.Vector3();
    const put = (bin, b, [x, y, z], s, c) => {
      v.set(x, y, z).applyAxisAngle(THREE.Object3D.DEFAULT_UP, b.ry ?? 0);
      out[bin].push({ p: [b.p[0] + v.x, b.p[1] + v.y, b.p[2] + v.z], s, r: [0, b.ry ?? 0, 0], c });
    };
    beds.forEach((b, i) => {
      const icu = b.kind === "icu";
      const trolley = b.kind === "trolley";
      const len = trolley ? 1.95 : 2.1;
      const colour = b.blanket ?? ["#bcd8ef", "#e9eef3", "#a8d5cf", "#f0dcc3"][i % 4];
      put("base", b, [0, 0.1, 0], [0.78, 0.14, len - 0.3], "#59636f");
      put("frame", b, [0, trolley ? 0.5 : 0.4, 0], [0.96, trolley ? 0.12 : 0.28, len], icu ? "#dfe6ee" : "#e4e8ec");
      put("mattress", b, [0, trolley ? 0.64 : 0.61, 0], [0.9, 0.15, len - 0.08], "#f7f9fb");
      if (!trolley) put("board", b, [0, 0.78, -len / 2 - 0.02], [0.98, 0.52, 0.06], icu ? "#b9c7d6" : "#d7c2a5");
      if (!trolley) put("board", b, [0, 0.66, len / 2 + 0.02], [0.98, 0.3, 0.05], icu ? "#b9c7d6" : "#d7c2a5");
      if (icu || trolley) for (const sx of [-0.49, 0.49]) put("rail", b, [sx, trolley ? 0.8 : 0.78, 0.1], [0.03, 0.12, len * 0.6], "#c9d3dd");
      const k = b.occupied !== false ? 1 : 0.0001;
      put("pillow", b, [0, trolley ? 0.76 : 0.74, -len / 2 + 0.3], [0.62, 0.12, 0.36], "#ffffff");
      put("blanket", b, [0, (trolley ? 0.76 : 0.73) + 0.02, 0.28], [0.92 * k, 0.17 * k, 1.38 * k], colour);
      put("blanket", b, [0, (trolley ? 0.8 : 0.78) + 0.03, -0.05], [0.5 * k, 0.17 * k, 0.95 * k], colour);
      put("head", b, [0, trolley ? 0.86 : 0.84, -len / 2 + 0.33], [0.23 * k, 0.21 * k, 0.25 * k], ["#c99b77", "#a0714f", "#e0b48f", "#7a5236", "#f1c9a5"][i % 5]);
    });
    return out;
  }, [beds]);
  return (
    <group>
      <Batch items={parts.base} material={MAT.dark} cast />
      <Batch items={parts.frame} material={MAT.satin} cast />
      <Batch items={parts.mattress} geometry={GEO.rbox} material={MAT.paint} cast />
      <Batch items={parts.board} geometry={GEO.rbox} material={MAT.satin} cast />
      <Batch items={parts.rail} material={MAT.steel} />
      <Batch items={parts.pillow} geometry={GEO.rboxSoft} material={MAT.paint} />
      <Batch items={parts.blanket} geometry={GEO.rboxSoft} material={MAT.paint} cast />
      <Batch items={parts.head} geometry={GEO.sphere} material={MAT.satin} cast />
    </group>
  );
}

/** The fridges' lit interiors: cool white when in range, amber and pulsing when the asset warms. */
function FridgeGlows({ assets }) {
  const ref = useRef();
  const items = useMemo(() => FRIDGES.map(fridgeGlowItem), []);
  const scratch = useMemo(() => new THREE.Color(), []);
  useFrame(({ clock }) => {
    const mesh = ref.current;
    if (!mesh?.instanceColor) return;
    const t = clock.elapsedTime;
    FRIDGES.forEach((f, i) => {
      const st = assets?.[f.id]?.status ?? "ok";
      if (st === "ok") scratch.set(f.kind === "freezer" ? "#cfe6ff" : f.kind === "blood" ? "#ffe9ec" : "#d4ecff").multiplyScalar(1.6);
      else scratch.set(st === "alarm" ? "#ff8c00" : "#ffb020").multiplyScalar(1.15 + (Math.sin(t * (st === "alarm" ? 5 : 3)) + 1) * 0.55);
      mesh.setColorAt(i, scratch);
    });
    mesh.instanceColor.needsUpdate = true;
  });
  return <Batch ref={ref} items={items} geometry={GEO.box} material={MAT.glow} receive={false} />;
}

function useEcg() {
  const traces = useMemo(() => {
    const draw = (g, w, h) => {
      g.fillStyle = "#03080d";
      g.fillRect(0, 0, w, h);
      g.strokeStyle = "rgba(60,90,110,0.35)";
      g.lineWidth = 1;
      for (let x = 0; x < w; x += 32) {
        g.beginPath();
        g.moveTo(x, 0);
        g.lineTo(x, h);
        g.stroke();
      }
      const beat = w / 4;
      const line = (color, y0, amp, shape, width) => {
        g.strokeStyle = color;
        g.lineWidth = width;
        g.shadowColor = color;
        g.shadowBlur = 6;
        g.beginPath();
        for (let x = 0; x <= w; x++) g.lineTo(x, y0 - amp * shape((x % beat) / beat));
        g.stroke();
        g.shadowBlur = 0;
      };
      const ecg = (p) => (p > 0.3 && p < 0.34 ? (p - 0.3) * 6 : p >= 0.34 && p < 0.37 ? 0.24 - (p - 0.34) * 40 : p >= 0.37 && p < 0.4 ? -0.96 + (p - 0.37) * 32 : p > 0.55 && p < 0.7 ? Math.sin(((p - 0.55) / 0.15) * Math.PI) * 0.18 : p > 0.12 && p < 0.2 ? Math.sin(((p - 0.12) / 0.08) * Math.PI) * 0.08 : 0);
      line("#3dff8a", h * 0.36, h * 0.3, ecg, 3);
      line("#3fd8ff", h * 0.72, h * 0.12, (p) => Math.max(0, Math.sin((p + 0.15) * Math.PI * 2)) ** 1.6 - 0.2, 2.5);
      line("#ffd84a", h * 0.92, h * 0.05, (p) => Math.sin(p * Math.PI * 2 * 0.5), 2);
    };
    const a = canvasTexture(512, 128, draw, { repeat: true });
    const b = a.clone();
    b.offset.x = 0.37;
    return [a, b];
  }, []);
  const numbers = useMemo(
    () =>
      canvasTexture(128, 128, (g, w) => {
        g.fillStyle = "#03080d";
        g.fillRect(0, 0, w, w);
        g.font = `700 44px ${FONT}`;
        g.fillStyle = "#3dff8a";
        g.fillText("78", 12, 46);
        g.fillStyle = "#3fd8ff";
        g.font = `700 34px ${FONT}`;
        g.fillText("98%", 12, 86);
        g.fillStyle = "#ff8aa0";
        g.font = `700 22px ${FONT}`;
        g.fillText("121/76", 12, 118);
      }),
    [],
  );
  useEffect(() => () => [...traces, numbers].forEach((t) => t.dispose()), [traces, numbers]);
  useFrame((_, dt) => {
    traces[0].offset.x += dt * 0.26;
    traces[1].offset.x += dt * 0.31;
  });
  return { traces, numbers };
}

/** Patient monitors: a frame, the scrolling traces and the numbers. `list` holds { p, ry }. */
function Monitors({ list }) {
  const { traces, numbers } = useEcg();
  const mats = useMemo(() => [...traces.map((t) => new THREE.MeshBasicMaterial({ map: t, toneMapped: false, color: hdr("#ffffff", 1.35) })), new THREE.MeshBasicMaterial({ map: numbers, toneMapped: false, color: hdr("#ffffff", 1.25) })], [traces, numbers]);
  useEffect(() => () => mats.forEach((m) => m.dispose()), [mats]);
  const parts = useMemo(() => {
    const frame = [];
    const a = [];
    const b = [];
    const n = [];
    const v = new THREE.Vector3();
    list.forEach((m, i) => {
      const at = (dx, dz) => {
        v.set(dx, 0, dz).applyAxisAngle(THREE.Object3D.DEFAULT_UP, m.ry ?? 0);
        return [m.p[0] + v.x, m.p[1], m.p[2] + v.z];
      };
      frame.push({ p: at(0, -0.03), s: [0.62, 0.4, 0.05], r: [0, m.ry ?? 0, 0], c: "#1c2530" });
      (i % 2 ? b : a).push({ p: at(-0.07, 0.0), s: [0.42, 0.32, 1], r: [0, m.ry ?? 0, 0] });
      n.push({ p: at(0.215, 0.0), s: [0.14, 0.32, 1], r: [0, m.ry ?? 0, 0] });
    });
    return { frame, a, b, n };
  }, [list]);
  return (
    <group>
      <Batch items={parts.frame} material={MAT.dark} />
      <Batch items={parts.a} geometry={GEO.plane} material={mats[0]} receive={false} />
      <Batch items={parts.b} geometry={GEO.plane} material={mats[1]} receive={false} />
      <Batch items={parts.n} geometry={GEO.plane} material={mats[2]} receive={false} />
    </group>
  );
}

/** Device screens; those of live assets go red and pulse in alarm. */
function DeviceScreens({ assets, screens }) {
  const ref = useRef();
  const items = useMemo(() => screens.map((s) => ({ p: s.p, s: s.s, r: [0, s.ry ?? 0, 0], c: hdr(s.color ?? "#5fe0b0", 1.2) })), [screens]);
  const scratch = useMemo(() => new THREE.Color(), []);
  useFrame(({ clock }) => {
    const mesh = ref.current;
    if (!mesh?.instanceColor) return;
    screens.forEach((s, i) => {
      const st = s.id ? (assets?.[s.id]?.status ?? "ok") : "ok";
      if (st === "ok") scratch.set(s.color ?? "#5fe0b0").multiplyScalar(1.2);
      else scratch.set(st === "alarm" ? STATUS.alarm : STATUS.warn).multiplyScalar(1.3 + (Math.sin(clock.elapsedTime * 6 + i) + 1) * 1.1);
      mesh.setColorAt(i, scratch);
    });
    mesh.instanceColor.needsUpdate = true;
  });
  return <Batch ref={ref} items={items} geometry={GEO.box} material={MAT.glow} receive={false} />;
}

const flakeTex = {};
function flakeTexture(bad) {
  const key = bad ? "bad" : "ok";
  if (flakeTex[key]) return flakeTex[key];
  flakeTex[key] = canvasTexture(128, 128, (g, w, h) => {
    g.fillStyle = bad ? "#ff3b5c" : "#1fb8e6";
    g.beginPath();
    g.arc(w / 2, h / 2, 58, 0, Math.PI * 2);
    g.fill();
    g.strokeStyle = "#ffffff";
    g.lineWidth = 7;
    g.lineCap = "round";
    for (let i = 0; i < 3; i++) {
      const a = (i * Math.PI) / 3;
      const dx = Math.cos(a) * 34;
      const dy = Math.sin(a) * 34;
      g.beginPath();
      g.moveTo(w / 2 - dx, h / 2 - dy);
      g.lineTo(w / 2 + dx, h / 2 + dy);
      g.stroke();
      for (const s of [-1, 1]) {
        const bx = w / 2 + s * dx * 0.62;
        const by = h / 2 + s * dy * 0.62;
        const n = a + Math.PI / 2;
        g.beginPath();
        g.moveTo(bx + s * Math.cos(a) * 10 + Math.cos(n) * 10, by + s * Math.sin(a) * 10 + Math.sin(n) * 10);
        g.lineTo(bx, by);
        g.lineTo(bx + s * Math.cos(a) * 10 - Math.cos(n) * 10, by + s * Math.sin(a) * 10 - Math.sin(n) * 10);
        g.stroke();
      }
    }
  });
  return flakeTex[key];
}

/** An MRI magnet: the shell, a light ring round the bore, and its cold head with the icon that turns red in alarm. */
function Magnet({ x, z, asset }) {
  const ring = useRef();
  const icon = useRef();
  const st = asset?.status ?? "ok";
  useFrame(({ clock }) => {
    const t = clock.elapsedTime;
    if (ring.current) ring.current.color.set(st === "alarm" ? STATUS.alarm : st === "warn" ? STATUS.warn : "#3ff0d8").multiplyScalar(st === "ok" ? 2 : 1.6 + (Math.sin(t * 6) + 1) * 1.2);
    if (icon.current) icon.current.scale.setScalar(st === "ok" ? 0.62 : 0.8 + Math.sin(t * 6) * 0.1);
  });
  const cy = L0 + 1.14;
  return (
    <group>
      <mesh geometry={magnetGeo} position={[x, cy, z]} castShadow receiveShadow>
        <meshStandardMaterial color="#f5f7f9" roughness={0.3} metalness={0.05} side={THREE.DoubleSide} />
      </mesh>
      <mesh geometry={torusGeo} position={[x, cy, z + 0.935]} scale={[0.47, 0.47, 0.6]}>
        <meshBasicMaterial ref={ring} toneMapped={false} />
      </mesh>
      <mesh geometry={GEO.cyl} position={[x, cy, z + 0.94]} rotation-x={Math.PI / 2} scale={[0.93, 0.02, 0.93]}>
        <meshStandardMaterial color="#123f4a" roughness={0.4} />
      </mesh>
      <sprite ref={icon} position={[x - 0.1, L0 + 3.0, z - 0.45]} scale={0.62}>
        <spriteMaterial map={flakeTexture(st !== "ok")} toneMapped={false} color={hdr("#ffffff", st === "ok" ? 1.1 : 1.8)} />
      </sprite>
    </group>
  );
}

/** A CT gantry with its lit bore. */
function Gantry({ x, z, asset }) {
  const ring = useRef();
  const st = asset?.status ?? "ok";
  useFrame(({ clock }) => {
    if (ring.current) ring.current.color.set(st === "alarm" ? STATUS.alarm : st === "warn" ? STATUS.warn : "#58b8ff").multiplyScalar(st === "ok" ? 1.9 : 1.6 + (Math.sin(clock.elapsedTime * 6) + 1) * 1.2);
  });
  const cy = L0 + 1.17;
  return (
    <group>
      <mesh geometry={gantryGeo} position={[x, cy, z]} castShadow receiveShadow>
        <meshStandardMaterial color="#f4f6f8" roughness={0.32} />
      </mesh>
      <mesh geometry={torusGeo} position={[x, cy + 0.06, z + 0.45]} scale={[0.5, 0.5, 0.6]}>
        <meshBasicMaterial ref={ring} toneMapped={false} />
      </mesh>
    </group>
  );
}

/** The pharmacy's dispensing robot: its picker runs along the shelves. */
function PharmacyRobot() {
  const carriage = useRef();
  const head = useRef();
  useFrame(({ clock }) => {
    const t = clock.elapsedTime;
    const k = (Math.sin(t * 0.6) + Math.sin(t * 1.3) * 0.4) / 1.4;
    if (carriage.current) carriage.current.position.x = -15.5 + k * 2.2;
    if (head.current) head.current.position.y = L3 + 1.25 + Math.sin(t * 1.1 + 1) * 0.55;
  });
  return (
    <group ref={carriage} position={[-15.5, 0, 0.3]}>
      <mesh position={[0, L3 + 1.25, 0]} geometry={GEO.box} scale={[0.08, 2.1, 0.08]} material={MAT.steel} />
      <mesh ref={head} position={[0, L3 + 1.25, 0.05]} geometry={GEO.box} scale={[0.26, 0.2, 0.3]}>
        <meshStandardMaterial color="#1fb3a6" roughness={0.35} />
      </mesh>
    </group>
  );
}

/** The rooms' live parts; their static contents (`rooms.bins`) are drawn with the rest of the campus by the scene. */
export default function Clinical({ assets, kpis, rooms }) {
  const { monitors, screens, beds } = rooms;
  const occupancy = kpis?.occupancy ?? 88;
  const shownBeds = useMemo(() => {
    const ward = beds.filter((b) => b.kind === "ward");
    const occupied = Math.round((ward.length * THREE.MathUtils.clamp(occupancy, 0, 100)) / 100);
    const order = ward.map((b, i) => ({ b, k: (i * 7919) % ward.length })).sort((a, c) => a.k - c.k);
    const empty = new Set(order.slice(occupied).map((o) => o.b));
    return beds.map((b) => (empty.has(b) ? { ...b, occupied: false } : b));
  }, [beds, occupancy]);
  return (
    <group>
      <Beds beds={shownBeds} />
      <Monitors list={monitors} />
      <DeviceScreens assets={assets} screens={screens} />
      <FridgeGlows assets={assets} />
      <Magnet x={29} z={4.8} asset={assets?.["MRI-2"]} />
      <Magnet x={39} z={4.8} asset={assets?.["MRI-1"]} />
      <Gantry x={-13} z={4.8} asset={assets?.["CT-2"]} />
      <Gantry x={12.5} z={4.8} asset={assets?.["CT-1"]} />
      <PharmacyRobot />
    </group>
  );
}
