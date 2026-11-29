// Al Thuraya Medical Centre as a live 3D digital twin: the hospital campus as a crafted miniature, the building cut open
// like a doll's house so every department reads at a glance, the six ultraclean theatres as the star (live air, panels and
// lights), ambulances and the air ambulance arriving, staff and patients moving, and each asset lit by its live state.
import { useEffect, useMemo, useRef } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import { Environment, Html, Lightformer } from "@react-three/drei";
import * as THREE from "three";
import Building, { buildArchitecture, buildRoofPlant } from "./Building.jsx";
import Theatres, { L1_FIGURES, buildTheatreStatics } from "./Theatres.jsx";
import Clinical from "./Clinical.jsx";
import Grounds, { buildCarPark, buildGround } from "./Grounds.jsx";
import Vehicles, { buildBayAndPad } from "./Vehicles.jsx";
import Yard, { buildYard } from "./Yard.jsx";
import People, { SCRUB, route } from "./People.jsx";
import Lenses, { AssetHalos, AssetHits } from "./Lenses.jsx";
import { CLINICAL_FIGURES, buildRooms } from "./rooms.js";
import { Batch, Batches, GEO, MAT, mergeBins } from "./kit.jsx";
import { ANCHOR_OF, DEPTS, FLOORS, POD, TWR, fy, front, top } from "./layout.js";

export const VIEWS = [
  { id: "hero", label: "Overview", position: [62, 55, 113], target: [8, 13, 3], fov: 38 },
  { id: "ot", label: "OT suite", position: [-9, 15.2, 54], target: [-17, 7.7, 5.5], fov: 36 },
  { id: "theatre", label: "Theatre 3 · live air", position: [-18.9, 8.3, 16.8], target: [-21.4, 7.05, 5.6], fov: 34 },
  { id: "emergency", label: "Emergency department", position: [-54, 10.5, 40], target: [-35, 2.8, 5.5], fov: 38 },
  { id: "imaging", label: "Imaging · MRI & CT", position: [35, 7.6, 33.5], target: [26, 2.7, 5.5], fov: 38 },
  { id: "wards", label: "ICU, wards & pharmacy", position: [-14, 27, 59.4], target: [-2, 21, 3], fov: 38 },
  { id: "plant", label: "Medical gases & plant", position: [108, 21, 20], target: [70, 4.5, -8], fov: 40 },
];
export const ANCHORS = ANCHOR_OF;
export const LENSES = [
  { id: "operations", label: "Operations" },
  { id: "theatres", label: "Theatres" },
  { id: "critical", label: "Critical care" },
  { id: "engineering", label: "Engineering" },
  { id: "infection", label: "Infection control" },
];
export const CAMERA = { position: VIEWS[0].position, fov: 38, near: 0.3, far: 12000 };
export const LIMITS = { minDistance: 6, maxDistance: 520, minPolarAngle: 0.12, maxPolarAngle: 1.5 };
export const FINISH = { bloom: 0.7, threshold: 1.2 };
export const FOCUS = { scale: 0.26 };

// ---------------------------------------------------------------- light and air

function useGradient(stops) {
  const tex = useMemo(() => {
    const c = document.createElement("canvas");
    c.width = 4;
    c.height = 256;
    const g = c.getContext("2d");
    const grad = g.createLinearGradient(0, 0, 0, 256);
    for (const [at, color] of stops) grad.addColorStop(at, color);
    g.fillStyle = grad;
    g.fillRect(0, 0, 4, 256);
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    return t;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => () => tex.dispose(), [tex]);
  return tex;
}

/** The sky behind the miniature, the haze it sits in, and the light: a warm Doha afternoon, or dusk for engineering. */
function Atmosphere({ dark, quality }) {
  const day = useGradient([
    [0, "#6f9fd1"],
    [0.5, "#bfd4e6"],
    [1, "#ece4d8"],
  ]);
  const night = useGradient([
    [0, "#050c18"],
    [0.6, "#0c1a2e"],
    [1, "#172a44"],
  ]);
  const sun = useRef();
  const { scene } = useThree();
  useEffect(() => {
    if (sun.current) {
      sun.current.target.position.set(4, 0, -2);
      scene.add(sun.current.target);
    }
    const target = sun.current?.target;
    return () => target && scene.remove(target);
  }, [scene]);
  const hi = quality !== "low";
  return (
    <>
      <primitive attach="background" object={dark ? night : day} />
      <fog attach="fog" args={[dark ? "#0b1626" : "#e6e1d8", dark ? 150 : 420, dark ? 600 : 1500]} />
      <hemisphereLight args={[dark ? "#7f9fe0" : "#ffffff", dark ? "#0b1626" : "#b9c4cf", dark ? 0.22 : 0.42]} />
      <ambientLight intensity={dark ? 0.05 : 0.1} />
      <directionalLight
        ref={sun}
        position={[-146, 196, 168]}
        intensity={dark ? 0.38 : 1.75}
        color={dark ? "#9db7f2" : "#ffeed6"}
        castShadow={hi}
        shadow-mapSize={hi ? [4096, 4096] : [1024, 1024]}
        shadow-camera-left={-150}
        shadow-camera-right={150}
        shadow-camera-top={115}
        shadow-camera-bottom={-115}
        shadow-camera-near={20}
        shadow-camera-far={620}
        shadow-bias={-0.00035}
        shadow-normalBias={0.045}
      />
      <directionalLight position={[220, 70, 90]} intensity={dark ? 0.08 : 0.28} color={dark ? "#4f7bd6" : "#dbe7ff"} />
      <Environment resolution={256} frames={1} environmentIntensity={dark ? 0.2 : 0.62}>
        <color attach="background" args={["#dfe7f2"]} />
        <Lightformer form="rect" intensity={2.2} color="#ffffff" position={[0, 12, 0]} rotation-x={Math.PI / 2} scale={[30, 30, 1]} />
        <Lightformer form="rect" intensity={1.4} color="#fff3dc" position={[-18, 6, 10]} rotation-y={Math.PI / 3} scale={[16, 6, 1]} />
        <Lightformer form="rect" intensity={0.9} color="#cfe3ff" position={[18, 5, -6]} rotation-y={-Math.PI / 3} scale={[14, 5, 1]} />
        <Lightformer form="ring" intensity={1.6} color="#ffd98a" position={[6, 4, 16]} scale={4} />
      </Environment>
    </>
  );
}

// ---------------------------------------------------------------- floor labels

const FLOOR_COLOR = Object.fromEntries(FLOORS.map((f) => [f.level, DEPTS.find((d) => d.level === f.level)?.color ?? "#0d9488"]));

function FloorTags({ lens }) {
  const focus = { theatres: [1], critical: [0, 2], infection: [1, 2] }[lens];
  return FLOORS.map((f) => {
    // On the right ends of the podium and the tower, clear of the emergency bay on the left.
    const x1 = f.level <= 2 ? POD.x1 : TWR.x1;
    const dim = focus && !focus.includes(f.level);
    return (
      <Html key={f.level} position={[x1 + 1.1, fy(f.level) + (top(f.level) - fy(f.level)) * 0.55, front(f.level) - 0.3]} zIndexRange={[25, 0]} style={{ pointerEvents: "none", opacity: dim ? 0.4 : 1, transition: "opacity 0.6s", transform: "translate(0, -50%)" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 0, borderRadius: 7, overflow: "hidden", background: "rgb(8 16 32 / 0.8)", boxShadow: "0 6px 16px -8px rgb(0 0 0 / 0.7)", border: "1px solid rgb(255 255 255 / 0.14)", font: '600 11px/1 "Segoe UI", system-ui, sans-serif', color: "#eaf3ff", whiteSpace: "nowrap" }}>
          <span style={{ padding: "4px 6px", background: FLOOR_COLOR[f.level], color: "#ffffff", fontWeight: 800 }}>{f.tag}</span>
          <span style={{ padding: "4px 8px" }}>{f.title}</span>
        </div>
      </Html>
    );
  });
}

// ---------------------------------------------------------------- life: walkers and beds on the move

const PORTERED = [
  { curve: route([[-40, 8.6], [-24, 8.9], [-15, 8.5], [-15, 9.2], [-24, 9.4], [-40, 9.2]], fy(0)), speed: 0.9, phase: 0.1 },
  { curve: route([[-27, 3.25], [-2, 3.25], [25, 3.25], [25, 3.75], [-2, 3.75], [-27, 3.75]], fy(4)), speed: 0.8, phase: 0.55 },
];
const BED_LEAD = 1.55;

function MovingBeds() {
  const refs = useRef([]);
  const lengths = useMemo(() => PORTERED.map((p) => p.curve.getLength()), []);
  const parts = useMemo(
    () => [
      [GEO.box, MAT.dark, [0, 0.12, 0], [0.74, 0.16, 1.7], "#59636f"],
      [GEO.box, MAT.satin, [0, 0.42, 0], [0.92, 0.22, 2.0], "#dfe6ee"],
      [GEO.rbox, MAT.paint, [0, 0.6, 0], [0.88, 0.14, 1.94], "#f7f9fb"],
      [GEO.rboxSoft, MAT.paint, [0, 0.7, -0.25], [0.88, 0.18, 1.3], "#bcd8ef"],
      [GEO.sphere, MAT.satin, [0, 0.8, 0.7], [0.23, 0.21, 0.25], "#c99b77"],
    ],
    [],
  );
  const locals = useMemo(() => parts.map(([, , p, s]) => new THREE.Matrix4().compose(new THREE.Vector3(...p), new THREE.Quaternion(), new THREE.Vector3(...s))), [parts]);
  const items = useMemo(() => parts.map(([, , , , c]) => PORTERED.map(() => ({ p: [0, -50, 0], c }))), [parts]);
  const w = useMemo(() => new THREE.Matrix4(), []);
  const m = useMemo(() => new THREE.Matrix4(), []);
  const q = useMemo(() => new THREE.Quaternion(), []);
  const up = useMemo(() => new THREE.Vector3(0, 1, 0), []);
  const one = useMemo(() => new THREE.Vector3(1, 1, 1), []);
  useFrame(({ clock }) => {
    const t = clock.elapsedTime;
    PORTERED.forEach((pr, i) => {
      const u = (pr.phase + (t * pr.speed + BED_LEAD) / lengths[i]) % 1;
      const p = pr.curve.getPointAt(u);
      const tan = pr.curve.getTangentAt(u);
      q.setFromAxisAngle(up, Math.atan2(tan.x, tan.z));
      w.compose(p, q, one);
      parts.forEach((_, k) => {
        const mesh = refs.current[k];
        if (!mesh) return;
        m.multiplyMatrices(w, locals[k]);
        mesh.setMatrixAt(i, m);
      });
    });
    refs.current.forEach((r) => r && (r.instanceMatrix.needsUpdate = true));
  });
  return parts.map(([geometry, material], k) => <Batch key={k} ref={(el) => (refs.current[k] = el)} items={items[k]} geometry={geometry} material={material} cast frustumCulled={false} />);
}

const WALKERS = [
  // The garden promenade and the central walk.
  { curve: route([[-40, 11.6], [0, 11.5], [44, 11.7], [44, 12.9], [0, 12.9], [-40, 12.8]]), speed: 1.2, body: SCRUB.sand, legs: "#2b3647" },
  { curve: route([[-40, 11.6], [0, 11.5], [44, 11.7], [44, 12.9], [0, 12.9], [-40, 12.8]]), speed: 1.1, phase: 0.35, body: SCRUB.white, legs: "#2b3647" },
  { curve: route([[-40, 11.6], [0, 11.5], [44, 11.7], [44, 12.9], [0, 12.9], [-40, 12.8]]), speed: 1.0, phase: 0.62, body: SCRUB.black, legs: "#2b3647" },
  { curve: route([[0.4, 14], [0.4, 44], [1.6, 44], [1.6, 14]]), speed: 1.15, phase: 0.2, body: SCRUB.rose, legs: "#2b3647" },
  { curve: route([[0.4, 14], [0.4, 44], [1.6, 44], [1.6, 14]]), speed: 1.05, phase: 0.7, body: SCRUB.white, legs: "#8794a6" },
  { curve: route([[60, 30], [52, 18], [46, 13], [50, 14], [58, 22], [64, 33]]), speed: 1.1, phase: 0.4, body: SCRUB.grey, legs: "#2b3647" },
  // Inside: nurses on the wards, the ICU, emergency, imaging, CSSD and dialysis.
  ...[5, 6].map((level, i) => ({ curve: route([[-28, 3.1], [28, 3.1], [28, 3.5], [-28, 3.5]], fy(level)), speed: 0.9, phase: i * 0.4, body: level === 5 ? SCRUB.rose : SCRUB.navy, cap: "#1d1a18" })),
  { curve: route([[-42, 8.0], [-6, 8.0], [-6, 8.4], [-42, 8.4]], fy(2)), speed: 0.85, phase: 0.3, body: SCRUB.blue, cap: "#2f6fd6" },
  { curve: route([[-2, 8.7], [22, 8.7], [22, 9.2], [-2, 9.2]], fy(0)), speed: 0.9, phase: 0.6, body: SCRUB.navy },
  { curve: route([[15, 7.6], [29, 7.6], [29, 8.0], [15, 8.0]], fy(1)), speed: 0.7, phase: 0.2, body: SCRUB.blue, cap: "#2f6fd6" },
  { curve: route([[-1, 8.3], [19, 8.3], [19, 8.7], [-1, 8.7]], fy(2)), speed: 0.75, phase: 0.5, body: SCRUB.teal, cap: "#14958c" },
  { curve: route([[-61, 12], [-50, 12.5], [-46, 9], [-50, 7], [-58, 8]]), speed: 0.9, phase: 0.1, body: SCRUB.paramedic },
  // The porters wheeling patients (their beds run just ahead).
  ...PORTERED.map((p) => ({ curve: p.curve, speed: p.speed, phase: p.phase, body: SCRUB.porter, cap: "#1d1a18" })),
];

export default function Scene({ assets, selected, onSelect, lens = "operations", quality = "high", kpis }) {
  // HTML labels attach to the element that receives pointer events, known only once the canvas is created.
  const connected = useThree((s) => s.events.connected);
  const dark = lens === "engineering";
  const figures = useMemo(() => [...L1_FIGURES, ...CLINICAL_FIGURES], []);
  // Everything static on the campus, merged by look: one instanced draw call per look for the whole hospital.
  const rooms = useMemo(buildRooms, []);
  const park = useMemo(buildCarPark, []);
  const statics = useMemo(() => mergeBins([buildGround(), park.bins, buildArchitecture(), buildRoofPlant(), buildTheatreStatics(), rooms.bins, buildBayAndPad(), buildYard()]), [rooms, park]);
  return (
    <>
      <Atmosphere dark={dark} quality={quality} />
      <group>
        <Batches bins={statics} shadows={quality !== "low"} />
        <Grounds quality={quality} dark={dark} park={park} />
        <Building assets={assets} lens={lens} />
        <Theatres assets={assets} lens={lens} quality={quality} />
        <Clinical assets={assets} kpis={kpis} rooms={rooms} />
        <Vehicles />
        <Yard assets={assets} />
        <People figures={figures} walkers={quality === "low" ? WALKERS.slice(0, 8) : WALKERS} />
        <MovingBeds />
        <AssetHalos assets={assets} selected={selected} lens={lens} />
        <AssetHits onSelect={onSelect} />
        {connected && <FloorTags lens={lens} />}
        {connected && <Lenses lens={lens} assets={assets} dark={dark} />}
      </group>
    </>
  );
}
