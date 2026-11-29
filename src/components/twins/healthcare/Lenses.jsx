// The lenses: what each one adds to the twin. Theatres: the OT suite open, the others behind frosted glass, a sensor badge
// over each theatre. Critical: the emergency department and the ICU, and the patient's path between them. Engineering: the
// plant at dusk, medical gases and chilled water flowing, the oxygen level. Infection: the theatres' pressure cascade (air
// flowing out of a healthy theatre, into one that has lost its pressure), the isolation room and hand hygiene.
import { useEffect, useMemo, useRef, useState } from "react";
import { useFrame } from "@react-three/fiber";
import { Html, Line } from "@react-three/drei";
import * as THREE from "three";
import { Batch, GEO, MAT, STATUS, hdr, readingState } from "./kit.jsx";
import { BACK, DEPTS, EQUIP, ICU_BAYS, LV, POD, SLAB, THEATRES, TWR, YARD, fy, top } from "./layout.js";

const OPEN = {
  operations: null,
  theatres: new Set(["ot", "othub", "cssd", "cath"]),
  critical: new Set(["ed", "icu"]),
  engineering: null,
  infection: new Set(["ot", "othub", "icu"]),
};

/** Frosted glass over the departments a lens is not about (fades in and out). */
export function GhostFacade({ lens, dark }) {
  const mats = useRef([]);
  const open = OPEN[lens];
  const base = useMemo(() => {
    const c = document.createElement("canvas");
    c.width = 128;
    c.height = 128;
    const g = c.getContext("2d");
    g.fillStyle = "rgba(255,255,255,0.78)";
    g.fillRect(0, 0, 128, 128);
    g.fillStyle = "rgba(255,255,255,1)";
    g.fillRect(0, 0, 5, 128);
    g.fillRect(0, 38, 128, 4);
    const t = new THREE.CanvasTexture(c);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    return t;
  }, []);
  const textures = useMemo(() => DEPTS.map((d) => Object.assign(base.clone(), { repeat: new THREE.Vector2((d.x1 - d.x0) / 2.4, 1) })), [base]);
  useEffect(() => () => [base, ...textures].forEach((t) => t.dispose()), [base, textures]);
  useFrame((_, dt) => {
    DEPTS.forEach((d, i) => {
      const m = mats.current[i];
      if (!m) return;
      const goal = open && !open.has(d.id) ? 0.8 : 0;
      m.opacity += (goal - m.opacity) * Math.min(1, dt * 3);
      m.visible = m.opacity > 0.01;
    });
  });
  return DEPTS.map((d, i) => {
    const z = (d.level <= 2 ? POD.z1 : TWR.z1) + 0.06;
    const y = fy(d.level);
    const h = LV[d.level].h - SLAB;
    return (
      <mesh key={d.id} position={[(d.x0 + d.x1) / 2, y + h / 2, z]} renderOrder={6}>
        <planeGeometry args={[d.x1 - d.x0, h]} />
        <meshStandardMaterial ref={(el) => (mats.current[i] = el)} map={textures[i]} color={dark ? "#1d3350" : "#dce9f3"} roughness={0.2} metalness={0.1} transparent opacity={0} depthWrite={false} visible={false} />
      </mesh>
    );
  });
}

const tag = (color) => ({
  display: "flex",
  alignItems: "center",
  gap: 6,
  padding: "4px 9px",
  borderRadius: 999,
  border: `1px solid ${color}88`,
  background: "rgb(8 16 32 / 0.84)",
  color: "#eaf3ff",
  font: '600 11px/1.25 "Segoe UI", system-ui, sans-serif',
  whiteSpace: "nowrap",
  boxShadow: "0 6px 18px -8px rgb(0 0 0 / 0.7)",
  pointerEvents: "none",
});
const val = (s) => ({ color: s === "alarm" ? "#ff6b84" : s === "warn" ? "#ffc35a" : "#7dffcf", fontWeight: 700 });

/** Whether the camera is close to a point (with a little hysteresis): badges show their detail only up close. */
function useNear(point, distance = 70) {
  const [near, setNear] = useState(false);
  const at = useMemo(() => new THREE.Vector3(...point), [point]);
  useFrame(({ camera }) => {
    const d = camera.position.distanceTo(at);
    if (!near && d < distance * 0.92) setNear(true);
    else if (near && d > distance * 1.08) setNear(false);
  });
  return near;
}
const OT_CENTRE = [-17, 7.5, 6];

/** Over each theatre: its live pressure and air changes, temperature and humidity (staggered so they never collide). */
function TheatreBadges({ assets }) {
  const near = useNear(OT_CENTRE);
  return THEATRES.map((t, i) => {
    const a = assets?.[t.id];
    const v = a?.values ?? {};
    const st = a?.status ?? "ok";
    const up = i % 2 === 0;
    const dp = <span style={val(readingState(v.dp, 15, 10))}>{v.dp != null ? `${v.dp >= 0 ? "+" : ""}${Math.round(v.dp)} Pa` : "–"}</span>;
    return (
      <Html key={t.id} position={[t.cx + (up ? -2.2 : 2.2), up ? top(1) - 0.3 : fy(1) + 0.5, 9.8]} center zIndexRange={[20, 0]} style={{ pointerEvents: "none" }}>
        {near ? (
          <div style={{ ...tag(st === "ok" ? "#2ee6a8" : STATUS[st]), flexDirection: "column", alignItems: "flex-start", gap: 1, borderRadius: 9, padding: "3px 8px" }}>
            <span>
              <b>T{t.n}</b> {dp} <span style={val(readingState(v.ach, 20, 17))}>{v.ach != null ? Math.round(v.ach) : "–"}/h</span>
            </span>
            <span style={{ opacity: 0.9 }}>
              <span style={val(readingState(v.temp, 23, 25))}>{v.temp != null ? Number(v.temp).toFixed(1) : "–"}°</span> · <span style={val(readingState(v.rh, 57, 60))}>{v.rh != null ? Math.round(v.rh) : "–"}%</span>
            </span>
          </div>
        ) : (
          <div style={{ ...tag(st === "ok" ? "#2ee6a8" : STATUS[st]), padding: "2px 7px", gap: 4 }}>
            <b>T{t.n}</b>
            {dp}
          </div>
        )}
      </Html>
    );
  });
}

/** A path drawn as a dashed line of light with sparks running along it. */
function Flow({ points, color, speed = 0.25, sparks = 3, width = 3.6, size = 0.5 }) {
  const curve = useMemo(() => new THREE.CatmullRomCurve3(points.map((p) => new THREE.Vector3(...p)), false, "catmullrom", 0.1), [points]);
  const line = useRef();
  const ref = useRef();
  const pts = useMemo(() => curve.getPoints(Math.max(24, points.length * 12)), [curve, points.length]);
  const items = useMemo(() => Array.from({ length: sparks }, () => ({ p: [0, -100, 0], s: size, c: hdr(color, 3) })), [sparks, size, color]);
  const _o = useMemo(() => new THREE.Object3D(), []);
  useFrame(({ clock }) => {
    if (line.current?.material) line.current.material.dashOffset = -clock.elapsedTime * speed * 12;
    const mesh = ref.current;
    if (!mesh) return;
    for (let i = 0; i < sparks; i++) {
      const k = (clock.elapsedTime * speed + i / sparks) % 1;
      _o.position.copy(curve.getPointAt(k));
      _o.scale.setScalar(size * (0.7 + Math.sin(k * Math.PI) * 0.6));
      _o.updateMatrix();
      mesh.setMatrixAt(i, _o.matrix);
    }
    mesh.instanceMatrix.needsUpdate = true;
  });
  return (
    <group>
      <Line ref={line} points={pts} color={color} lineWidth={width} dashed dashSize={1.4} gapSize={0.6} toneMapped={false} />
      <Batch ref={ref} items={items} geometry={GEO.sphereLow} material={MAT.glow} receive={false} frustumCulled={false} />
    </group>
  );
}

/** Critical care: the patient's path from the ambulance bay through resus and CT to the ICU, and the air ambulance's. */
function CriticalFlows() {
  const y0 = fy(0) + 0.35;
  const y2 = fy(2) + 0.35;
  return (
    <group>
      <Flow color="#ff5a6e" points={[[-53, 1, 3], [-47, 1, 4], [-41.5, y0, 7.6], [-34, y0, 9.0], [-24.5, y0, 8.4], [-16, y0, 8.6], [-13, y0, 7.6]]} />
      <Flow color="#ffb020" points={[[-13, y0, 8.4], [-8, 3, 11.5], [-12, 8, 12.5], [-20, 12.6, 11.2], [-23, y2, 8.2], [-29, y2, 7.6]]} speed={0.2} />
      <Flow color="#38e1ff" points={[[12, 35, -3], [6, 30, 4.5], [-6, 22, 8], [-14, 15, 10.5], [-17, y2, 8]]} speed={0.18} />
    </group>
  );
}

/** Engineering: oxygen from the VIE tank to the theatres and the ICU, chilled water to imaging, the oxygen level. */
function EngineeringFlows({ assets }) {
  const o2 = assets?.["GAS-O2-VIE"];
  const line = o2?.values?.line;
  const lv = o2?.values?.level;
  const st = o2?.status ?? "ok";
  const [ox, , oz] = YARD.o2;
  return (
    <group>
      <Flow color={st === "ok" ? "#7dffcf" : STATUS[st]} points={[[ox - 2, 1.2, oz - 2.4], [52, 1.2, -6.4], [45, 1.2, -6.4], [44.6, 6.2, -6.4], [44.6, 6.2, 1.6], [10, 6.4, 1.6], [-20, 6.4, 1.6], [-40, 6.4, 1.6]]} speed={0.12} sparks={6} />
      <Flow color={st === "ok" ? "#7dffcf" : STATUS[st]} points={[[44.6, 6.2, -6.4], [44.6, 11.2, -6.4], [44.6, 11.2, 1.6], [0, 11.4, 1.6], [-40, 11.4, 1.6]]} speed={0.12} sparks={5} />
      <Flow color="#4fb4ff" points={[[YARD.energy[0] - 18, 8, YARD.energy[2] + 6], [60, 1.4, -18], [YARD.chiller[0], 1.6, YARD.chiller[2] - 1.6], [44.6, 1.6, YARD.chiller[2] - 1.6], [39, 1.6, 2.2], [29, 1.6, 2.2], [12.5, 1.6, 2.2]]} speed={0.1} sparks={5} />
      <Flow color="#ffd23a" points={[[YARD.energy[0] - 14, 3, YARD.energy[2] + 17.5], [50, 1, -20], [30, 1, -12], [0, 1, -12], [0, POD_TOP, -9]]} speed={0.14} sparks={4} />
      <Html position={[ox, 14.6, oz]} center zIndexRange={[20, 0]} style={{ pointerEvents: "none" }}>
        <div style={tag(st === "ok" ? "#2ee6a8" : STATUS[st])}>
          <b>O₂ VIE</b>
          <span style={val(readingState(lv, 30, 20))}>{lv != null ? Math.round(lv) : "–"}% full</span>
          <span style={val(readingState(line, 3.8, 3.6))}>{line != null ? Number(line).toFixed(1) : "–"} bar</span>
        </div>
      </Html>
    </group>
  );
}
const POD_TOP = fy(2) + 2;

const arrowGeo = (() => {
  const s = new THREE.Shape();
  s.moveTo(0, 0.5);
  s.lineTo(0.42, 0);
  s.lineTo(0.2, 0);
  s.lineTo(0.2, -0.5);
  s.lineTo(-0.2, -0.5);
  s.lineTo(-0.2, 0);
  s.lineTo(-0.42, 0);
  s.closePath();
  return new THREE.ShapeGeometry(s).rotateX(-Math.PI / 2);
})();

/** Infection control: the pressure cascade as arrows on the floor, the isolation room, hand hygiene stations. */
function InfectionLayer({ assets }) {
  const near = useNear(OT_CENTRE);
  const ref = useRef();
  const arrows = useMemo(() => {
    const list = [];
    THEATRES.forEach((t, i) => {
      for (const [dx, dz, a] of [
        [-1.9, -1.6, 0],
        [-2.6, 0, Math.PI / 2],
        [2.6, 0, -Math.PI / 2],
        [1.2, 2.4, Math.PI],
      ])
        list.push({ theatre: i, x: t.cx + dx, z: t.tz + dz, a, y: fy(1) + 0.06 });
    });
    for (const [dx, dz, a] of [
      [0, 2.6, 0],
      [-2.2, 0.4, -Math.PI / 2],
      [2.2, 0.4, Math.PI / 2],
    ])
      list.push({ theatre: -1, x: ICU_BAYS[6].cx + dx, z: 6.2 + dz, a, y: fy(2) + 0.06 });
    return list;
  }, []);
  const items = useMemo(() => arrows.map((a) => ({ p: [a.x, a.y, a.z], s: 1, c: hdr("#2ee6a8", 2) })), [arrows]);
  const _o = useMemo(() => new THREE.Object3D(), []);
  const _c = useMemo(() => new THREE.Color(), []);
  useFrame(({ clock }) => {
    const mesh = ref.current;
    if (!mesh) return;
    const t = clock.elapsedTime;
    arrows.forEach((ar, i) => {
      const a = ar.theatre >= 0 ? assets?.[THEATRES[ar.theatre].id] : null;
      const dp = ar.theatre >= 0 ? (a?.values?.dp ?? 23) : -8;
      const reverse = ar.theatre >= 0 && dp < 10;
      const dir = ar.a + (reverse ? Math.PI : 0);
      const k = (t * 0.8 + i * 0.13) % 1;
      const d = (k - 0.5) * 1.1;
      _o.position.set(ar.x + Math.sin(dir) * d * -1, ar.y, ar.z + Math.cos(dir) * d * -1);
      _o.rotation.set(0, dir, 0);
      _o.scale.setScalar(0.9);
      _o.updateMatrix();
      mesh.setMatrixAt(i, _o.matrix);
      const color = ar.theatre < 0 ? "#38e1ff" : reverse ? STATUS.alarm : dp < 15 ? STATUS.warn : "#2ee6a8";
      mesh.setColorAt(i, _c.set(color).multiplyScalar(2.2 * Math.sin(k * Math.PI)));
    });
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  });
  const stations = useMemo(() => {
    const list = THEATRES.map((t) => ({ p: [t.cx - 3.0, fy(1) + 1.2, BACK.pod + 0.09] }));
    ICU_BAYS.forEach((b) => list.push({ p: [b.cx + 2.6, fy(2) + 1.2, 8.0] }));
    return list;
  }, []);
  const dispensers = useMemo(() => stations.map((s) => ({ p: s.p, s: [0.16, 0.28, 0.1], c: "#f4f6f8" })), [stations]);
  const rings = useMemo(() => stations.map((s) => ({ p: [s.p[0], s.p[1] - 1.12, s.p[2] + 0.5], r: [-Math.PI / 2, 0, 0], s: 0.45, c: hdr("#38e1ff", 2.2) })), [stations]);
  return (
    <group>
      <Batch ref={ref} items={items} geometry={arrowGeo} material={MAT.glowSoft} receive={false} frustumCulled={false} />
      <Batch items={dispensers} geometry={GEO.box} material={MAT.satin} />
      <Batch items={rings} geometry={GEO.ring} material={MAT.glow} receive={false} />
      {THEATRES.map((t, i) => {
        const dp = assets?.[t.id]?.values?.dp;
        const s = readingState(dp, 15, 10);
        const up = i % 2 === 0;
        return (
          <Html key={t.id} position={[t.cx + (up ? -2.2 : 2.2), up ? top(1) - 0.3 : fy(1) + 0.5, 9.8]} center zIndexRange={[20, 0]} style={{ pointerEvents: "none" }}>
            <div style={{ ...tag(s === "ok" ? "#2ee6a8" : STATUS[s]), padding: near ? "4px 9px" : "2px 7px", gap: 4 }}>
              <b>T{t.n}</b>
              <span style={val(s)}>{dp != null ? `${dp >= 0 ? "+" : ""}${Math.round(dp)} Pa` : "–"}</span>
              {near && <span>{s === "alarm" ? "⇣ air in" : "⇡ air out"}</span>}
            </div>
          </Html>
        );
      })}
      {near && (
        <Html position={[THEATRES[0].x0 + 0.6, top(1) - 0.2, 9.8]} zIndexRange={[20, 0]} style={{ pointerEvents: "none", transform: "translate(0, -100%)" }}>
          <div style={tag("#38e1ff")}>
            <b>Pressure cascade</b>
            <span>theatre ⇢ corridor ⇢ outside</span>
          </div>
        </Html>
      )}
      <Html position={[ICU_BAYS[6].cx, top(2) - 0.3, 9.8]} center zIndexRange={[20, 0]} style={{ pointerEvents: "none" }}>
        <div style={tag("#38e1ff")}>
          <b>Isolation</b>
          <span style={{ color: "#7fe8ff", fontWeight: 700 }}>−8 Pa</span>
          <span>⇣ in</span>
        </div>
      </Html>
      <Html position={[-26, top(2) - 0.3, 9.8]} center zIndexRange={[20, 0]} style={{ pointerEvents: "none" }}>
        <div style={tag("#38e1ff")}>
          <b>Hand hygiene</b>
          <span style={{ color: "#7dffcf", fontWeight: 700 }}>94%</span>
          <span>ICU today</span>
        </div>
      </Html>
    </group>
  );
}

/** Each asset's health as a ring and a soft column of light: always in the engineering lens, else when it needs attention. */
export function AssetHalos({ assets, selected, lens }) {
  const rings = useRef();
  const beams = useRef();
  const ids = useMemo(() => Object.keys(EQUIP), []);
  const ringItems = useMemo(() => ids.map((id) => ({ p: [EQUIP[id].at[0], EQUIP[id].at[1] + 0.05, EQUIP[id].at[2]], r: [-Math.PI / 2, 0, 0], s: EQUIP[id].r, c: "#000000" })), [ids]);
  const beamItems = useMemo(() => ids.map((id) => ({ p: [EQUIP[id].at[0], EQUIP[id].at[1], EQUIP[id].at[2]], s: [EQUIP[id].r * 0.62, EQUIP[id].h + 0.9, EQUIP[id].r * 0.62], c: "#000000" })), [ids]);
  const beamMat = useMemo(() => {
    const tex = new THREE.CanvasTexture(
      (() => {
        const c = document.createElement("canvas");
        c.width = 4;
        c.height = 128;
        const g = c.getContext("2d");
        const grad = g.createLinearGradient(0, 128, 0, 0);
        grad.addColorStop(0, "rgba(255,255,255,0.9)");
        grad.addColorStop(0.5, "rgba(255,255,255,0.25)");
        grad.addColorStop(1, "rgba(255,255,255,0)");
        g.fillStyle = grad;
        g.fillRect(0, 0, 4, 128);
        return c;
      })(),
    );
    return new THREE.MeshBasicMaterial({ color: "#ffffff", alphaMap: tex, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false, side: THREE.DoubleSide });
  }, []);
  const ringMat = useMemo(() => new THREE.MeshBasicMaterial({ color: "#ffffff", transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false }), []);
  const beamGeo = useMemo(() => new THREE.CylinderGeometry(1, 1, 1, 28, 1, true).translate(0, 0.5, 0), []);
  useEffect(() => () => [beamMat.alphaMap, beamMat, ringMat, beamGeo].forEach((x) => x?.dispose()), [beamMat, ringMat, beamGeo]);
  const _o = useMemo(() => new THREE.Object3D(), []);
  const _c = useMemo(() => new THREE.Color(), []);
  useFrame(({ clock }) => {
    const r = rings.current;
    const b = beams.current;
    if (!r || !b) return;
    const t = clock.elapsedTime;
    const eng = lens === "engineering";
    ids.forEach((id, i) => {
      const e = EQUIP[id];
      const st = assets?.[id]?.status ?? "ok";
      const sel = selected === id;
      const show = st !== "ok" || eng || sel;
      const k = (t * (st === "alarm" ? 1.2 : 0.7) + i * 0.17) % 1;
      _o.position.set(e.at[0], e.at[1] + 0.05, e.at[2]);
      _o.rotation.set(-Math.PI / 2, 0, 0);
      _o.scale.setScalar(show ? e.r * (1 + k * 0.35) : 0.0001);
      _o.updateMatrix();
      r.setMatrixAt(i, _o.matrix);
      const color = sel && st === "ok" ? "#9fe8ff" : st === "alarm" ? STATUS.alarm : st === "warn" ? STATUS.warn : STATUS.ok;
      r.setColorAt(i, _c.set(color).multiplyScalar(show ? (1 - k) * (st === "ok" && !sel ? 1.2 : 2.6) : 0));
      const pulse = st === "alarm" ? 0.55 + (Math.sin(t * 5 + i) + 1) * 0.45 : 0.7;
      // A theatre shows its state in its own air column; the other assets get a soft column of light.
      const beam = id.startsWith("OT-") ? 0 : 1;
      b.setColorAt(i, _c.set(color).multiplyScalar(beam * (st !== "ok" || sel ? pulse * 1.3 : eng ? 0.35 : 0)));
    });
    r.instanceMatrix.needsUpdate = true;
    if (r.instanceColor) r.instanceColor.needsUpdate = true;
    if (b.instanceColor) b.instanceColor.needsUpdate = true;
  });
  return (
    <group>
      <Batch ref={rings} items={ringItems} geometry={GEO.ring} material={ringMat} receive={false} frustumCulled={false} renderOrder={7} />
      <Batch ref={beams} items={beamItems} geometry={beamGeo} material={beamMat} receive={false} frustumCulled={false} renderOrder={7} />
    </group>
  );
}

/** Invisible boxes round each asset's equipment: click one to select it. */
export function AssetHits({ onSelect }) {
  const ids = useMemo(() => Object.keys(EQUIP), []);
  const items = useMemo(() => ids.map((id) => {
    const e = EQUIP[id];
    return { p: [e.at[0], e.at[1] + (e.hitY ?? e.hit[1] / 2), e.at[2]], s: e.hit };
  }), [ids]);
  const mat = useMemo(() => new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false, transparent: true, opacity: 0 }), []);
  useEffect(() => () => mat.dispose(), [mat]);
  return (
    <Batch
      items={items}
      geometry={GEO.box}
      material={mat}
      receive={false}
      onClick={(e) => {
        e.stopPropagation();
        if (e.instanceId != null) onSelect?.(ids[e.instanceId]);
      }}
      onPointerOver={(e) => {
        e.stopPropagation();
        document.body.style.cursor = "pointer";
      }}
      onPointerOut={() => {
        document.body.style.cursor = "";
      }}
    />
  );
}

export default function Lenses({ lens, assets, dark }) {
  return (
    <group>
      <GhostFacade lens={lens} dark={dark} />
      {lens === "theatres" && <TheatreBadges assets={assets} />}
      {lens === "critical" && <CriticalFlows />}
      {lens === "engineering" && <EngineeringFlows assets={assets} />}
      {lens === "infection" && <InfectionLayer assets={assets} />}
    </group>
  );
}
