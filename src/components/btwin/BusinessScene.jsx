// QNBN's business in 3D: West Bay with the client towers and MWC Doha's venue, the trunks under the streets, and the
// West Bay core exchange opened up floor by floor (the meet-me room, the equipment hall, the NOC where people and AI
// agents work, the plant on the roof). In daylight with the light theme and at night with the dark theme, in every lens.
// Everything is drawn from the twin's live data (server/business-twin.js).
import { createContext, useContext, useEffect, useMemo, useRef, useState } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import { Environment, Html, Lightformer, Line, OrbitControls, RoundedBox, useCursor } from "@react-three/drei";
import { Bloom, EffectComposer, SMAA, ToneMapping, Vignette } from "@react-three/postprocessing";
import { ToneMappingMode } from "postprocessing";
import * as THREE from "three";
import Avatar, { agentLook } from "../Avatar.jsx";
import { agentDisplay } from "../agentIdentity.js";
import { prism, rect, signTexture, styleMaterials } from "./architecture.js";
import { BUILDING_TOP, ClientBuilding, ContextCity, useOwnedGeometry } from "./City.jsx";
import { Cabinets, crewSpot, Crews, Crowd, Depot, Drone, EnergyFlows, ExchangeRoof, FieldVan, PATROL_MS, SensorField, SmallCells, Substation, Traffic } from "./Field.jsx";
import { BOARD, BUILDINGS, CABINET_SPOTS, CARPORT, CELL_SPOTS, closureSpots, DEPOT, DUCT_DEPTH, EXCHANGE, faultT, floorY, heatColor, HOME, MEP_ROAD, pathCurve, ROADS, SEA_X, STATE, STATIONS, stationPosition, SUBSTATION, TRUNK_PATHS, trunkCurve } from "./layout.js";

const GOLD = "#e3b664";
const CYAN = "#46d7ff";
const stop = (action) => (e) => {
  e.stopPropagation();
  action();
};

/** The city's two lights: night (the dark theme) and day (the light theme). `scan` is the X-ray lens in that light. */
const LOOKS = {
  night: {
    day: false,
    sky: "#050b17",
    fogFar: 200,
    ambient: 0.42,
    hemisphere: ["#7d9bdc", "#050b17", 0.55],
    sun: { color: "#a9c1ff", intensity: 0.95 },
    exchangeGlow: 18,
    board: "#0c1a30",
    block: "#13243f",
    road: "#1b2a44",
    lane: { color: "#ffd38a", opacity: 0.75 },
    sea: { color: "#06263f", emissive: "#0a5f8f", glow: 0.32 },
    sand: { color: "#c9b98f", emissive: "#6f5b2a", glow: 0.25 },
    palm: { trunk: "#5b4630", crown: "#1f6b4c", glow: 0.4 },
    spireGlow: 0.9,
    domeGlow: 0.55,
    hotelCrown: { color: "#22385d", glow: 0.35 },
    venue: { color: "#182d4c", emissive: "#2a4f86", glow: 0.35, plaza: "#21406b" },
    canopy: { base: 0.25, load: 1.4 },
    depot: { color: "#1d3355", emissive: "#2a5aa0", glow: 0.25, roof: 0.6 },
    trunkOk: "#3fc6ff",
    slab: "#16294a",
    floor: { color: "#1c3560", emissive: "#1d4e8f", glow: 0.25 },
    shellEdge: "#7fdcff",
    roofPlant: "#3a4d6b",
    generator: "#2d4466",
    feeder: "#3c5068",
    scan: { board: 0.28, block: 0.22, glow: 1.6, toneMapped: false, trunk: "#3fc6ff", body: null, duct: "#3fc6ff", street: 0.25, pulse: "#c8f3ff", closure: "#d9e6f7", closureGlow: "#7fb6ff", closureIntensity: 0.5, health: { ok: STATE.ok, watch: STATE.watch, down: STATE.down } },
  },
  day: {
    day: true,
    sky: "#e8eef6",
    fogFar: 260,
    ambient: 0.2,
    hemisphere: ["#ffffff", "#aebdd0", 0.4],
    sun: { color: "#fff4e2", intensity: 1.75 },
    exchangeGlow: 0,
    board: "#b9c4d1",
    block: "#eef2f7",
    road: "#4f5a6b",
    lane: { color: "#f8fafc", opacity: 0.85 },
    sea: { color: "#7fc3e6", emissive: "#2f9bd6", glow: 0.12 },
    sand: { color: "#ebdfc3", emissive: "#000000", glow: 0 },
    palm: { trunk: "#8b6b4a", crown: "#4f9f73", glow: 0 },
    spireGlow: 0.3,
    domeGlow: 0.25,
    hotelCrown: { color: "#d3dce8", glow: 0.06 },
    venue: { color: "#e6ebf2", emissive: "#000000", glow: 0, plaza: "#cbd9ea" },
    canopy: { base: 0.12, load: 0.6 },
    depot: { color: "#e2e8f0", emissive: "#000000", glow: 0, roof: 0.18 },
    trunkOk: "#0284c7",
    slab: "#cbd5e1",
    floor: { color: "#e9eef5", emissive: "#000000", glow: 0 },
    shellEdge: "#0ea5e9",
    roofPlant: "#b6c2d1",
    generator: "#cfd8e3",
    feeder: "#c3ccd8",
    // By day the ducts are lit from within (a dark body, so the sun can't wash them out), the traffic white light running along them.
    scan: { board: 0.2, block: 0.12, glow: 1, toneMapped: true, trunk: "#0369a1", body: "#0b1b2e", duct: "#38bdf8", street: 0.3, pulse: "#ffffff", closure: "#1e3a5f", closureGlow: "#0ea5e9", closureIntensity: 0.35, health: { ok: "#059669", watch: "#d97706", down: "#dc2626" } },
  },
};
const Look = createContext(LOOKS.night);
const useLook = () => useContext(Look);

// ---------- the environment ----------

/** Daylight reflections for the glass towers and the domes: drawn once from local light shapes (no downloads). */
function DaylightStudio() {
  return (
    <Environment resolution={256} frames={1}>
      <color attach="background" args={["#dfe7f2"]} />
      <Lightformer form="rect" intensity={1.3} color="#ffffff" position={[0, 12, 0]} rotation-x={Math.PI / 2} scale={[30, 30, 1]} />
      <Lightformer form="rect" intensity={0.9} color="#fff3dc" position={[18, 6, 10]} rotation-y={-Math.PI / 3} scale={[16, 6, 1]} />
      <Lightformer form="rect" intensity={0.5} color="#cfe3ff" position={[-18, 5, -6]} rotation-y={Math.PI / 3} scale={[14, 5, 1]} />
    </Environment>
  );
}

function ribbon(curve, width, y = 0.02, samples = 120) {
  const positions = [];
  const indices = [];
  for (let i = 0; i <= samples; i++) {
    const t = i / samples;
    const p = curve.getPointAt(t);
    const tan = curve.getTangentAt(t);
    const side = new THREE.Vector3(-tan.z, 0, tan.x).normalize().multiplyScalar(width / 2);
    positions.push(p.x + side.x, y, p.z + side.z, p.x - side.x, y, p.z - side.z);
    if (i < samples) indices.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 1, i * 2 + 3, i * 2 + 2);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

function Ground({ xray }) {
  const look = useLook();
  return (
    <group>
      <RoundedBox args={[BOARD.w, 1.2, BOARD.d]} radius={0.6} smoothness={4} position={[0, -0.6, 0]} receiveShadow>
        <meshStandardMaterial key={xray ? "x" : "o"} color={look.board} roughness={0.95} metalness={0.05} transparent={xray} opacity={xray ? look.scan.board : 1} depthWrite={!xray} />
      </RoundedBox>
      {/* the blocks between the streets: a shade apart from the streets, so the grid reads by day and by night */}
      {[
        [-21.5, 1.6, 21, 9.6],
        [-2.5, 1.6, 15, 9.6],
        [-21.5, -7, 21, 6.2],
        [-2.5, -7, 15, 6.2],
        [-21.5, -17.6, 21, 13.8],
        [-2.5, -17.6, 15, 13.8],
        [13.5, -14, 13.5, 20.6],
        [-21.5, 13.4, 21, 7],
        [-2.5, 13.4, 15, 7],
        [12, 20.8, 11, 6.6],
      ].map(([x, z, w, d]) => (
        <mesh key={`${x}:${z}`} position={[x, 0.006, z]} rotation-x={-Math.PI / 2} receiveShadow>
          <planeGeometry args={[w - 1.6, d - 1.6]} />
          <meshStandardMaterial key={xray ? "x" : "o"} color={look.block} roughness={1} transparent={xray} opacity={xray ? look.scan.block : 1} depthWrite={!xray} />
        </mesh>
      ))}
    </group>
  );
}

function Sea() {
  const look = useLook();
  const mat = useRef();
  useFrame(({ clock }) => {
    if (mat.current) mat.current.emissiveIntensity = look.sea.glow * (1 + Math.sin(clock.elapsedTime * 0.7) * 0.19);
  });
  const shore = useMemo(() => pathCurve("shore", [[SEA_X - 1.4, -25], [SEA_X - 0.6, -10], [SEA_X - 2.2, 4], [SEA_X - 5.6, 14], [SEA_X - 7, 25]], 0.03), []);
  const promenade = useMemo(() => ribbon(shore, 1.1, 0.03), [shore]);
  return (
    <group>
      <mesh position={[SEA_X + 4.6, -0.18, 0]} rotation-x={-Math.PI / 2}>
        <planeGeometry args={[14, BOARD.d + 0.4]} />
        <meshStandardMaterial ref={mat} color={look.sea.color} emissive={look.sea.emissive} emissiveIntensity={look.sea.glow} roughness={0.15} metalness={look.day ? 0.15 : 0.4} />
      </mesh>
      <mesh geometry={promenade}>
        <meshStandardMaterial color={look.sand.color} emissive={look.sand.emissive} emissiveIntensity={look.sand.glow} roughness={0.9} side={THREE.DoubleSide} />
      </mesh>
      <Html position={[SEA_X + 4.2, 0.4, -20]} center zIndexRange={[10, 0]}>
        <span className="bt-place">Arabian Gulf · West Bay</span>
      </Html>
    </group>
  );
}

function Roads() {
  const look = useLook();
  const roads = useMemo(() => ROADS.map((pts, i) => ({ geometry: ribbon(pathCurve(`road${i}`, pts, 0.015), 1.3, 0.016), lights: pathCurve(`road${i}`, pts, 0.03).getSpacedPoints(46) })), []);
  return (
    <group>
      {roads.map((r, i) => (
        <group key={i}>
          <mesh geometry={r.geometry} receiveShadow>
            <meshStandardMaterial color={look.road} roughness={0.9} side={THREE.DoubleSide} />
          </mesh>
          <Line points={r.lights.map((p) => [p.x, 0.04, p.z])} color={look.lane.color} lineWidth={0.8} dashed dashSize={0.15} gapSize={0.85} transparent opacity={look.lane.opacity} />
        </group>
      ))}
    </group>
  );
}

const PALMS = Array.from({ length: 26 }, (_, i) => {
  const t = i / 25;
  const z = -23 + t * 46;
  const x = SEA_X - 2.8 - Math.max(0, (z - 2) / 22) * 4.4 + (i % 2 ? 0.45 : -0.2);
  return [x, z];
});

function Palms() {
  const look = useLook();
  const trunks = useRef();
  const crowns = useRef();
  useEffect(() => {
    const d = new THREE.Object3D();
    PALMS.forEach(([x, z], i) => {
      d.position.set(x, 0.55, z);
      d.scale.set(1, 1, 1);
      d.updateMatrix();
      trunks.current.setMatrixAt(i, d.matrix);
      d.position.set(x, 1.15, z);
      d.updateMatrix();
      crowns.current.setMatrixAt(i, d.matrix);
    });
    trunks.current.instanceMatrix.needsUpdate = true;
    crowns.current.instanceMatrix.needsUpdate = true;
  }, []);
  return (
    <group>
      <instancedMesh ref={trunks} args={[null, null, PALMS.length]}>
        <cylinderGeometry args={[0.05, 0.08, 1.1, 5]} />
        <meshStandardMaterial color={look.palm.trunk} roughness={1} />
      </instancedMesh>
      <instancedMesh ref={crowns} args={[null, null, PALMS.length]}>
        <coneGeometry args={[0.42, 0.32, 7]} />
        <meshStandardMaterial color={look.palm.crown} emissive="#0b3b29" emissiveIntensity={look.palm.glow} roughness={0.8} />
      </instancedMesh>
    </group>
  );
}

/** The camera: an isometric view that eases to what is selected; zoom, rotate and home from the toolbar. After `idleSpinMs` without a touch (0: never) it turns slowly round its target, for a big screen. */
function Rig({ focus, api, idleSpinMs = 0 }) {
  const { camera } = useThree();
  const size = useThree((s) => s.size);
  const controls = useRef();
  const touched = useRef(false);
  const lastTouch = useRef(Date.now());
  const goal = useRef({ target: new THREE.Vector3(...HOME.target), zoom: HOME.zoom, spin: 0, moving: false });
  const fitted = THREE.MathUtils.clamp(HOME.zoom * Math.min(size.width / 1700, size.height / 900), 8, 30);
  const homeTarget = (zoom) => new THREE.Vector3(...HOME.target).addScaledVector(new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 0), 190 / zoom);
  useEffect(() => {
    if (touched.current) return;
    camera.lookAt(...HOME.target);
    camera.updateMatrixWorld();
    goal.current.target.copy(homeTarget(fitted));
    goal.current.zoom = fitted;
    goal.current.moving = true;
  }, [fitted, camera]);
  useEffect(() => {
    if (!focus) return;
    touched.current = true;
    lastTouch.current = Date.now();
    const right = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 0);
    const zoom = Math.max(camera.zoom, focus.zoom ?? 0);
    goal.current.target.set(...focus.position).addScaledVector(right, (focus.shift ? 150 : 0) / zoom);
    goal.current.zoom = zoom;
    goal.current.moving = true;
  }, [focus, camera]);
  useEffect(() => {
    api.current = {
      zoom: (factor) => {
        touched.current = true;
        lastTouch.current = Date.now();
        goal.current.zoom = THREE.MathUtils.clamp(camera.zoom * factor, 8, 120);
        goal.current.moving = true;
      },
      rotate: (angle) => {
        touched.current = true;
        lastTouch.current = Date.now();
        goal.current.spin += angle;
        goal.current.moving = true;
      },
      home: () => {
        touched.current = false;
        lastTouch.current = Date.now();
        camera.position.set(HOME.target[0] + HOME.offset[0], HOME.target[1] + HOME.offset[1], HOME.target[2] + HOME.offset[2]);
        camera.lookAt(...HOME.target);
        camera.updateMatrixWorld();
        controls.current?.target.set(...HOME.target);
        goal.current.target.copy(homeTarget(fitted));
        goal.current.zoom = fitted;
        goal.current.spin = 0;
        goal.current.moving = true;
      },
    };
  }, [api, camera, fitted]);
  useFrame((_, dt) => {
    const c = controls.current;
    const g = goal.current;
    if (c && !g.moving && idleSpinMs && Date.now() - lastTouch.current > idleSpinMs) {
      const offset = camera.position.clone().sub(c.target).applyAxisAngle(new THREE.Vector3(0, 1, 0), dt * 0.035);
      camera.position.copy(c.target).add(offset);
      c.update();
      return;
    }
    if (!c || !g.moving) return;
    const k = Math.min(1, dt * 3.6);
    const before = c.target.clone();
    c.target.lerp(g.target, k);
    camera.position.add(c.target.clone().sub(before));
    if (g.spin) {
      const step = g.spin * k;
      g.spin -= step;
      const offset = camera.position.clone().sub(c.target).applyAxisAngle(new THREE.Vector3(0, 1, 0), step);
      camera.position.copy(c.target).add(offset);
      if (Math.abs(g.spin) < 0.002) g.spin = 0;
    }
    camera.zoom += (g.zoom - camera.zoom) * k;
    camera.updateProjectionMatrix();
    c.update();
    if (c.target.distanceTo(g.target) < 0.01 && Math.abs(camera.zoom - g.zoom) < 0.05 && !g.spin) g.moving = false;
  });
  return (
    <OrbitControls
      ref={controls}
      makeDefault
      target={HOME.target}
      enableDamping
      dampingFactor={0.12}
      minPolarAngle={0.35}
      maxPolarAngle={1.22}
      minZoom={8}
      maxZoom={120}
      onStart={() => {
        touched.current = true;
        lastTouch.current = Date.now();
        goal.current.moving = false;
        goal.current.zoom = camera.zoom;
        goal.current.spin = 0;
      }}
      onEnd={() => {
        lastTouch.current = Date.now();
      }}
    />
  );
}

/** The cinematic finish: glow on everything lit (windows, fibre, holograms), anti-aliasing and a soft vignette. By day, no glow: the sunlit city would haze over. */
function Finish({ quality }) {
  const { day } = useLook();
  if (day)
    return (
      <EffectComposer multisampling={0} enableNormalPass={false}>
        <ToneMapping mode={ToneMappingMode.ACES_FILMIC} />
        <SMAA />
        <Vignette offset={0.34} darkness={0.26} />
      </EffectComposer>
    );
  return (
    <EffectComposer multisampling={0} enableNormalPass={false}>
      <Bloom mipmapBlur luminanceThreshold={0.62} luminanceSmoothing={0.3} intensity={quality === "high" ? 1.15 : 0.8} radius={0.78} />
      <ToneMapping mode={ToneMappingMode.ACES_FILMIC} />
      <SMAA />
      <Vignette offset={0.3} darkness={0.55} />
    </EffectComposer>
  );
}

// ---------- the city ----------

const HEALTH_COLOR = { ok: STATE.ok, watch: STATE.watch, down: STATE.down };

function Building({ b, lens, selected, onSelect, decc, labels = true }) {
  const look = useLook();
  const L = BUILDINGS[b.id];
  const [hover, setHover] = useState(false);
  const ring = useRef();
  useCursor(hover);
  useFrame(({ clock }) => {
    if (ring.current) ring.current.material.emissiveIntensity = b.health === "down" ? 1.6 + Math.sin(clock.elapsedTime * 6) * 1.2 : b.health === "watch" ? 1.1 + Math.sin(clock.elapsedTime * 2.4) * 0.4 : 0.9;
  });
  if (!L) return null;
  const xray = lens === "xray";
  const opacity = xray ? 0.2 : 1;
  const foot = L.r ? L.r * 2 : Math.max(L.w, L.d);
  const top = BUILDING_TOP[b.id] ?? L.h;
  const color = HEALTH_COLOR[b.health] ?? STATE.ok;
  const select = () => onSelect({ kind: "building", id: b.id });
  return (
    <group position={[L.x, 0, L.z]} onClick={stop(select)} onPointerOver={(e) => (e.stopPropagation(), setHover(true))} onPointerOut={() => setHover(false)}>
      {L.shape === "venue" ? <Venue L={L} decc={decc} opacity={opacity} /> : <ClientBuilding id={b.id} look={{ day: look.day, xray }} glow={look.spireGlow} domeGlow={look.domeGlow} />}
      <mesh ref={ring} rotation-x={-Math.PI / 2} position={[0, 0.05, 0]}>
        <ringGeometry args={[foot * 0.68, foot * 0.68 + 0.16, 48]} />
        <meshStandardMaterial color={color} emissive={color} emissiveIntensity={1} toneMapped={false} transparent opacity={0.9} />
      </mesh>
      {(selected || hover) && (
        <mesh position={[0, top / 2, 0]}>
          <boxGeometry args={[(L.w ?? L.r * 2) + 0.5, top + 0.4, (L.d ?? L.r * 2) + 0.5]} />
          <meshBasicMaterial color={GOLD} wireframe transparent opacity={selected ? 0.55 : 0.25} />
        </mesh>
      )}
      {lens === "ops" && (labels || selected || hover) && (
        <Html position={[0, top + 0.5, 0]} center zIndexRange={[30, 0]} distanceFactor={undefined}>
          <button type="button" className={`bt-tag tone-${b.health}${selected ? " is-selected" : ""}${selected || hover ? "" : " is-compact"}`} onClick={stop(select)} title={`${b.name}: ${b.services} services`}>
            <i aria-hidden="true" />
            <b>{b.id === "B-DECC" ? "MWC Doha · DECC" : b.name}</b>
            {(selected || hover || b.id === "B-DECC") && (
              <small>
                {b.services} services{b.openTickets ? ` · ${b.openTickets} open` : ""}
              </small>
            )}
          </button>
        </Html>
      )}
    </group>
  );
}

/** MWC Doha's venue: the DECC's long halls under a wave of a canopy that glows with the venue's traffic, its sign lit. */
function Venue({ L, decc, opacity }) {
  const look = useLook();
  const canopy = useRef();
  const xray = opacity < 1;
  const halls = useOwnedGeometry(() => prism(rect(L.w, L.d), L.h), [L.w, L.d, L.h]);
  const lobby = useOwnedGeometry(() => prism(rect(3.2, 1.4), L.h * 0.8, { y0: 0 }), [L.h]);
  const util = Math.min(1.2, (decc?.utilPct ?? 20) / 100);
  useFrame(({ clock }) => {
    if (canopy.current) canopy.current.children.forEach((m, i) => (m.material.emissiveIntensity = look.canopy.base + util * look.canopy.load + Math.sin(clock.elapsedTime * 2 + i * 0.6) * 0.15 * util));
  });
  const arches = 9;
  return (
    <group>
      <mesh geometry={halls} material={styleMaterials("venue", { day: look.day, xray })} castShadow receiveShadow />
      <mesh geometry={lobby} position={[L.w / 2 - 2.4, 0, -L.d / 2 - 0.7]} material={styleMaterials("glass-blue", { day: look.day, xray })} castShadow />
      <mesh position={[-L.w / 2 + 2.3, L.h * 0.55, L.d / 2 + 0.03]}>
        <planeGeometry args={[3.4, 1.7]} />
        <meshStandardMaterial key={xray ? "x" : "o"} map={signTexture("mwc")} emissiveMap={signTexture("mwc")} emissive="#ffffff" emissiveIntensity={look.day ? 0.45 : 1.25} toneMapped={look.day} transparent={xray} opacity={xray ? 0.2 : 1} />
      </mesh>
      <group ref={canopy}>
        {Array.from({ length: arches }, (_, i) => (
          <mesh key={i} position={[-L.w / 2 + (i + 0.5) * (L.w / arches), L.h + 0.35 + Math.sin(i * 0.9) * 0.18, 0]}>
            <boxGeometry args={[L.w / arches - 0.12, 0.12, L.d + 1.4]} />
            <meshStandardMaterial color="#d8f4ff" emissive={CYAN} emissiveIntensity={0.6} transparent opacity={xray ? 0.2 : 0.9} toneMapped={false} />
          </mesh>
        ))}
      </group>
      <mesh position={[0, 0.03, L.d / 2 + 1.6]} rotation-x={-Math.PI / 2}>
        <planeGeometry args={[L.w * 0.8, 2.2]} />
        <meshStandardMaterial color={look.venue.plaza} emissive="#3b8cff" emissiveIntensity={(look.day ? 0.05 : 0.2) + util * (look.day ? 0.3 : 0.8)} transparent opacity={0.85} />
      </mesh>
    </group>
  );
}

function Van({ position, rotation = 0, beacon = false, color = "#f2f5fa" }) {
  const light = useRef();
  useFrame(({ clock }) => {
    if (light.current) light.current.material.emissiveIntensity = beacon ? (Math.sin(clock.elapsedTime * 9) > 0 ? 3 : 0.2) : 0;
  });
  return (
    <group position={position} rotation-y={rotation}>
      <mesh position={[0, 0.2, 0]} castShadow>
        <boxGeometry args={[0.95, 0.38, 0.48]} />
        <meshStandardMaterial color={color} roughness={0.5} metalness={0.2} />
      </mesh>
      <mesh position={[0.36, 0.42, 0]}>
        <boxGeometry args={[0.24, 0.12, 0.44]} />
        <meshStandardMaterial color="#1c3354" roughness={0.3} metalness={0.5} />
      </mesh>
      <mesh ref={light} position={[0.05, 0.46, 0]}>
        <boxGeometry args={[0.16, 0.06, 0.16]} />
        <meshStandardMaterial color="#ffb02e" emissive="#ffb02e" emissiveIntensity={0} toneMapped={false} />
      </mesh>
    </group>
  );
}

/** A van on its way along a road: it drives the route and waits at the end. */
function MovingVan({ route, arriveAt, departedAt }) {
  const ref = useRef();
  const curve = useMemo(() => pathCurve(`van:${route.map((p) => p.join(",")).join(";")}`, route, 0), [route]);
  useFrame(() => {
    if (!ref.current) return;
    const span = Math.max(1, (arriveAt ?? Date.now()) - (departedAt ?? Date.now() - 60_000));
    const t = Math.min(1, Math.max(0, (Date.now() - (departedAt ?? Date.now() - 60_000)) / span));
    const p = curve.getPointAt(t);
    const tan = curve.getTangentAt(Math.min(0.999, t));
    ref.current.position.set(p.x, 0, p.z);
    ref.current.rotation.y = Math.atan2(-tan.z, tan.x);
  });
  return (
    <group ref={ref}>
      <Van position={[0, 0, 0]} beacon />
    </group>
  );
}

/** An excavator by a trunk and the rings of the fibre's acoustic sensing (DAS) hearing it. */
function DigSite({ position, label, active, onSelect }) {
  const rings = useRef();
  const arm = useRef();
  useFrame(({ clock }) => {
    const t = clock.elapsedTime;
    if (arm.current) arm.current.rotation.z = -0.5 + Math.sin(t * 1.4) * 0.35;
    rings.current?.children.forEach((r, i) => {
      const k = ((t * 0.6 + i / 3) % 1 + 1) % 1;
      r.scale.setScalar(0.4 + k * 3.2);
      r.material.opacity = (1 - k) * (active ? 0.8 : 0.35);
    });
  });
  return (
    <group position={position} onClick={stop(onSelect)}>
      <group rotation-y={0.6}>
        <mesh position={[0, 0.3, 0]} castShadow>
          <boxGeometry args={[0.9, 0.36, 0.6]} />
          <meshStandardMaterial color="#f2b531" roughness={0.6} />
        </mesh>
        <mesh position={[-0.15, 0.62, 0]}>
          <boxGeometry args={[0.38, 0.3, 0.44]} />
          <meshStandardMaterial color="#e8a51c" emissive="#ffcf6b" emissiveIntensity={0.2} />
        </mesh>
        <group ref={arm} position={[0.3, 0.55, 0]}>
          <mesh position={[0.45, 0.15, 0]} rotation-z={0.5}>
            <boxGeometry args={[0.95, 0.1, 0.12]} />
            <meshStandardMaterial color="#e8a51c" />
          </mesh>
          <mesh position={[0.85, 0.08, 0]}>
            <boxGeometry args={[0.2, 0.22, 0.24]} />
            <meshStandardMaterial color="#3a3f4a" />
          </mesh>
        </group>
      </group>
      <group ref={rings} position={[0, 0.06, 0]} rotation-x={-Math.PI / 2}>
        {[0, 1, 2].map((i) => (
          <mesh key={i}>
            <ringGeometry args={[0.5, 0.56, 40]} />
            <meshBasicMaterial color={active ? "#ff8a3d" : "#f5b942"} transparent opacity={0.6} toneMapped={false} />
          </mesh>
        ))}
      </group>
      <Html position={[0, 1.4, 0]} center zIndexRange={[25, 0]}>
        <button type="button" className={`bt-chip ${active ? "tone-down" : "tone-watch"}`} onClick={stop(onSelect)}>
          {label}
        </button>
      </Html>
    </group>
  );
}

// ---------- the network under the streets ----------

const TRUNK_COLOR = { cut: STATE.cut, degraded: STATE.degraded, at_risk: STATE.at_risk };

function Pulses({ curve, count, speed, color, until = 1, size = 0.13, order = 0 }) {
  const ref = useRef();
  const dummy = useMemo(() => new THREE.Object3D(), []);
  const offsets = useMemo(() => Array.from({ length: count }, (_, i) => i / count), [count]);
  useFrame(({ clock }) => {
    if (!ref.current) return;
    offsets.forEach((o, i) => {
      const t = (o + clock.elapsedTime * speed) % 1;
      const visible = t <= until;
      const p = curve.getPointAt(Math.min(0.999, t));
      dummy.position.copy(p);
      dummy.scale.setScalar(visible ? 1 : 0.0001);
      dummy.updateMatrix();
      ref.current.setMatrixAt(i, dummy.matrix);
    });
    ref.current.instanceMatrix.needsUpdate = true;
  });
  return (
    <instancedMesh ref={ref} args={[null, null, count]} renderOrder={order}>
      <sphereGeometry args={[size, 8, 8]} />
      {/* drawn after the cable they run in (`order`), so they show on it */}
      <meshBasicMaterial key={order} color={color} toneMapped={false} transparent={order > 0} />
    </instancedMesh>
  );
}

function Trunk({ t, lens, selected, onSelect, edgeLabel = true }) {
  const look = useLook();
  const curve = useMemo(() => trunkCurve(t.id), [t.id]);
  const surface = useMemo(() => trunkCurve(t.id, 0.045), [t.id]);
  const big = (t.fibres ?? 96) >= 288;
  const tube = useMemo(() => new THREE.TubeGeometry(curve, 180, big ? 0.17 : 0.11, 10, false), [curve, big]);
  const hit = useMemo(() => new THREE.TubeGeometry(surface, 120, 0.45, 6, false), [surface]);
  const xray = lens === "xray";
  const status = Object.hasOwn(TRUNK_COLOR, t.status) && TRUNK_COLOR[t.status];
  const color = status || (xray ? look.scan.trunk : look.trunkOk);
  // By day the X-ray draws a continuous cable in its duct's glow, the traffic running on it as white packets.
  const sunlit = xray && look.day;
  const cutT = t.status === "cut" ? faultT(t.faultKm ?? 1, t.lengthKm ?? 2) : 1;
  const ends = TRUNK_PATHS[t.id];
  const far = t.id === "MS-DECC-01" ? ends[0] : ends.at(-1);
  const traffic = t.traffic ?? 50;
  const select = () => onSelect({ kind: "trunk", id: t.id });
  return (
    <group>
      <mesh geometry={tube} renderOrder={sunlit ? 2 : 0}>
        <meshStandardMaterial color={(xray && look.scan.body) || color} emissive={color} emissiveIntensity={xray ? look.scan.glow : 0.6} toneMapped={!xray || look.scan.toneMapped} transparent opacity={xray ? 0.95 : 0.6} depthWrite={!sunlit} />
      </mesh>
      {sunlit && (
        <mesh renderOrder={1}>
          <tubeGeometry args={[curve, 180, big ? 0.42 : 0.32, 12, false]} />
          <meshBasicMaterial color={status || look.scan.duct} transparent opacity={0.24} depthWrite={false} />
        </mesh>
      )}
      {(xray || lens === "foresight") && <Pulses curve={curve} count={Math.round(8 + traffic / 6)} speed={0.03 + traffic / 2600} color={t.status === "cut" ? "#ffd1d6" : look.scan.pulse} until={cutT} size={sunlit ? (big ? 0.12 : 0.085) : 0.13} order={sunlit ? 3 : 0} />}
      <Line points={surface.getSpacedPoints(90).map((p) => [p.x, p.y, p.z])} color={color} lineWidth={selected ? 3 : 1.4} dashed dashSize={0.5} gapSize={0.35} transparent opacity={selected ? 1 : xray ? look.scan.street : 0.55} toneMapped={false} />
      <mesh geometry={hit} onClick={stop(select)} visible={false} />
      {edgeLabel && (
        <Html position={[far[0], 0.6, far[1]]} center zIndexRange={[20, 0]}>
          <button type="button" className={`bt-edge tone-${t.status ?? "ok"}`} onClick={stop(select)}>
            <b>{t.id}</b>
            <small>→ {t.toward}</small>
          </button>
        </Html>
      )}
    </group>
  );
}

function Fault({ incident, trunk, onSelect }) {
  const beam = useRef();
  const curve = useMemo(() => trunkCurve(trunk.id), [trunk.id]);
  const p = curve.getPointAt(faultT(incident.km ?? trunk.faultKm ?? 1, trunk.lengthKm ?? 2));
  const color = incident.kind === "cut" ? STATE.cut : incident.kind === "degrade" ? STATE.degraded : STATE.at_risk;
  useFrame(({ clock }) => {
    if (beam.current) {
      beam.current.material.opacity = 0.35 + Math.abs(Math.sin(clock.elapsedTime * 3)) * 0.5;
      beam.current.scale.x = beam.current.scale.z = 1 + Math.sin(clock.elapsedTime * 3) * 0.25;
    }
  });
  if (incident.kind === "dig") return null;
  return (
    <group position={[p.x, 0, p.z]} onClick={stop(() => onSelect({ kind: "trunk", id: trunk.id }))}>
      <mesh position={[0, DUCT_DEPTH, 0]}>
        <sphereGeometry args={[0.42, 18, 18]} />
        <meshBasicMaterial color={color} toneMapped={false} />
      </mesh>
      <mesh ref={beam} position={[0, 2.2, 0]}>
        <cylinderGeometry args={[0.16, 0.5, 4.6, 16, 1, true]} />
        <meshBasicMaterial color={color} transparent opacity={0.6} side={THREE.DoubleSide} toneMapped={false} />
      </mesh>
      <Html position={[0, 4.9, 0]} center zIndexRange={[40, 0]}>
        <span className="bt-chip tone-down">
          {incident.kind === "cut" ? `Cut · ${incident.km ?? "?"} km` : incident.label ?? incident.kind}
        </span>
      </Html>
    </group>
  );
}

function Closures({ closures, lens, onSelect }) {
  const look = useLook();
  const ref = useRef();
  const spots = useMemo(() => closureSpots(closures), [closures]);

  useFrame(({ clock }) => ref.current?.children.forEach((g, i) => spots[i]?.status === "water" && g.children[0] && (g.children[0].material.emissiveIntensity = 1.2 + Math.sin(clock.elapsedTime * 5) * 1)));
  return (
    <group ref={ref}>
      {spots.map((c) => (
        <group key={c.id} position={[c.x, 0, c.z]} onClick={stop(() => onSelect({ kind: "closure", id: c.id }))}>
          <mesh position={[0, DUCT_DEPTH, 0]} visible={lens === "xray"}>
            <boxGeometry args={[0.55, 0.36, 0.36]} />
            <meshStandardMaterial color={look.scan.closure} emissive={c.status === "water" ? STATE.water : look.scan.closureGlow} emissiveIntensity={c.status === "water" ? 1.4 : look.scan.closureIntensity} toneMapped={false} />
          </mesh>
          <mesh position={[0, 0.03, 0]} rotation-x={-Math.PI / 2}>
            <circleGeometry args={[0.26, 18]} />
            <meshStandardMaterial color="#3d4c63" metalness={0.7} roughness={0.4} emissive={c.status === "water" ? STATE.water : "#000000"} emissiveIntensity={0.8} />
          </mesh>
        </group>
      ))}
    </group>
  );
}

/** Each client building's lateral: a short duct from the nearest point on a trunk to the building's footing. */
function Laterals({ buildings, lens }) {
  const look = useLook();
  const lines = useMemo(() => {
    const curves = Object.keys(TRUNK_PATHS).map((id) => ({ id, pts: trunkCurve(id).getSpacedPoints(80) }));
    return buildings
      .map((b) => {
        const L = BUILDINGS[b.id];
        if (!L || b.id === "B-DECC") return null;
        let best = null;
        for (const c of curves) for (const p of c.pts) if (!best || (p.x - L.x) ** 2 + (p.z - L.z) ** 2 < best.d) best = { d: (p.x - L.x) ** 2 + (p.z - L.z) ** 2, p };
        return { id: b.id, health: b.health, points: [[best.p.x, DUCT_DEPTH, best.p.z], [L.x, DUCT_DEPTH, L.z], [L.x, 0.05, L.z]] };
      })
      .filter(Boolean);
  }, [buildings]);
  if (lens !== "xray") return null;
  return (
    <group>
      {lines.map((l) => (
        <Line key={l.id} points={l.points} color={look.scan.health[l.health] ?? look.scan.health.ok} lineWidth={1.6} transparent opacity={0.85} toneMapped={false} />
      ))}
    </group>
  );
}

// ---------- the exchange ----------

const CAGE_COLORS = ["#e2335f", "#e60000", "#00a4ef", "#34a853", "#7a5cff", "#c9a227"];
const RACK = { w: 0.42, h: 1.05, d: 0.62 };

function Shell({ w, d, h, opacity }) {
  const look = useLook();
  const edges = useMemo(() => new THREE.EdgesGeometry(new THREE.BoxGeometry(w, h, d)), [w, h, d]);
  return (
    <group position={[0, h / 2, 0]}>
      <mesh>
        <boxGeometry args={[w, h, d]} />
        <meshPhysicalMaterial color="#7fc8ff" transparent opacity={opacity} roughness={0.08} metalness={0.1} transmission={0.2} depthWrite={false} side={THREE.DoubleSide} />
      </mesh>
      <lineSegments geometry={edges}>
        <lineBasicMaterial color={look.shellEdge} transparent opacity={look.day ? 0.7 : 0.55} />
      </lineSegments>
    </group>
  );
}

function Plate({ w, d, onClick }) {
  const look = useLook();
  return (
    <group onClick={onClick}>
      <mesh position={[0, 0.05, 0]} receiveShadow>
        <boxGeometry args={[w, 0.1, d]} />
        <meshStandardMaterial color={look.slab} roughness={0.6} metalness={look.day ? 0.1 : 0.3} />
      </mesh>
      <mesh position={[0, 0.105, 0]} rotation-x={-Math.PI / 2}>
        <planeGeometry args={[w - 0.2, d - 0.2]} />
        <meshStandardMaterial color={look.floor.color} emissive={look.floor.emissive} emissiveIntensity={look.floor.glow} roughness={0.8} />
      </mesh>
    </group>
  );
}

/** The equipment hall's racks, instanced: coloured by inlet temperature (plant and foresight lenses) or by state. */
function Racks({ racks, lens, hallShift = 0, onSelect, selectedId }) {
  const body = useRef();
  const leds = useRef();
  const list = useMemo(() => racks.filter((r) => !(r.row === "D" && r.index >= 6)), [racks]);
  const positions = useMemo(
    () =>
      list.map((r) => {
        const row = "ABCD".indexOf(r.row);
        return [(r.index - 3.5) * 0.92, RACK.h / 2 + 0.1, -2.1 + row * 1.25];
      }),
    [list],
  );
  useEffect(() => {
    if (!body.current) return;
    const d = new THREE.Object3D();
    const c = new THREE.Color();
    list.forEach((r, i) => {
      d.position.set(...positions[i]);
      d.updateMatrix();
      body.current.setMatrixAt(i, d.matrix);
      d.position.set(positions[i][0], RACK.h + 0.14, positions[i][2] + RACK.d / 2 - 0.02);
      d.updateMatrix();
      leds.current.setMatrixAt(i, d.matrix);
      const heat = lens === "plant" || lens === "foresight";
      const status = r.status === "critical" ? STATE.down : r.status === "alarm" || r.status === "warning" ? STATE.watch : null;
      body.current.setColorAt(i, c.set(heat && r.inletC != null ? heatColor(r.inletC + hallShift) : status ?? (r.kind === "odf" ? "#3a4f73" : "#22395e")));
      leds.current.setColorAt(i, c.set(status ?? (heat && r.inletC != null ? heatColor(r.inletC + hallShift) : r.kind === "odf" ? "#9fb6d6" : "#4fe0ff")));
    });
    body.current.instanceMatrix.needsUpdate = true;
    leds.current.instanceMatrix.needsUpdate = true;
    if (body.current.instanceColor) body.current.instanceColor.needsUpdate = true;
    if (leds.current.instanceColor) leds.current.instanceColor.needsUpdate = true;
  }, [list, positions, lens, hallShift]);
  const sel = list.findIndex((r) => r.id === selectedId);
  return (
    <group>
      <instancedMesh ref={body} args={[null, null, list.length]} castShadow onClick={(e) => (e.stopPropagation(), onSelect({ kind: "rack", id: list[e.instanceId]?.id }))}>
        <boxGeometry args={[RACK.w, RACK.h, RACK.d]} />
        <meshStandardMaterial roughness={0.45} metalness={0.4} />
      </instancedMesh>
      <instancedMesh ref={leds} args={[null, null, list.length]}>
        <boxGeometry args={[RACK.w * 0.8, 0.05, 0.04]} />
        <meshBasicMaterial toneMapped={false} />
      </instancedMesh>
      {sel >= 0 && (
        <mesh position={positions[sel]}>
          <boxGeometry args={[RACK.w + 0.12, RACK.h + 0.12, RACK.d + 0.12]} />
          <meshBasicMaterial color={GOLD} wireframe />
        </mesh>
      )}
    </group>
  );
}

function Crac({ c, x, z, onSelect, labels }) {
  const fan = useRef();
  useFrame((_, dt) => {
    if (fan.current && c.state === "running") fan.current.rotation.y += dt * 9;
  });
  const color = c.state === "failed" ? STATE.down : c.state === "standby" ? "#5b6f92" : "#9ad8ff";
  return (
    <group position={[x, 0, z]} onClick={stop(() => onSelect({ kind: "crac", id: c.id }))}>
      <mesh position={[0, 0.75, 0]} castShadow>
        <boxGeometry args={[0.62, 1.3, 1.15]} />
        <meshStandardMaterial color="#cbd6e6" roughness={0.5} metalness={0.3} emissive={color} emissiveIntensity={c.state === "failed" ? 0.9 : 0.15} />
      </mesh>
      <mesh ref={fan} position={[0, 1.42, 0]}>
        <cylinderGeometry args={[0.24, 0.24, 0.05, 6]} />
        <meshStandardMaterial color={color} emissive={color} emissiveIntensity={1.1} toneMapped={false} />
      </mesh>
      {labels && (
        <Html position={[0, 1.95, 0]} center zIndexRange={[30, 0]}>
          <button type="button" className={`bt-chip ${c.state === "failed" ? "tone-down" : c.state === "standby" ? "tone-muted" : "tone-ok"}`} onClick={stop(() => onSelect({ kind: "crac", id: c.id }))}>
            {c.id} · {c.state}
          </button>
        </Html>
      )}
    </group>
  );
}

function Cages({ cages, frames, onSelect, labels }) {
  const spots = cages.map((c, i) => ({ ...c, x: -3 + (i % 3) * 1.65, z: -1.6 + Math.floor(i / 3) * 1.55, color: CAGE_COLORS[i % CAGE_COLORS.length] }));
  const frameAt = [[2.6, -2.3], [3.35, -2.3]];
  return (
    <group>
      {spots.map((c) => (
        <group key={c.id} position={[c.x, 0, c.z]} onClick={stop(() => onSelect({ kind: "cage", id: c.id }))}>
          <mesh position={[0, 0.62, 0]}>
            <boxGeometry args={[1.3, 1.1, 1.15]} />
            <meshStandardMaterial color={c.color} emissive={c.color} emissiveIntensity={0.35} transparent opacity={0.22} depthWrite={false} />
          </mesh>
          <lineSegments position={[0, 0.62, 0]}>
            <edgesGeometry args={[new THREE.BoxGeometry(1.3, 1.1, 1.15)]} />
            <lineBasicMaterial color={c.color} />
          </lineSegments>
          {Array.from({ length: Math.min(3, c.racks) }, (_, k) => (
            <mesh key={k} position={[-0.35 + k * 0.35, 0.5, 0]}>
              <boxGeometry args={[0.26, 0.8, 0.5]} />
              <meshStandardMaterial color="#1d2c48" emissive={c.color} emissiveIntensity={0.25} />
            </mesh>
          ))}
          {labels && (
            <Html position={[0, 1.45, 0]} center zIndexRange={[30, 0]}>
              <button type="button" className="bt-chip tone-cage" style={{ "--cage": c.color }} onClick={stop(() => onSelect({ kind: "cage", id: c.id }))}>
                {c.short} · {c.crossConnects + c.coreLinks} links
              </button>
            </Html>
          )}
        </group>
      ))}
      {frames.map((f, i) => (
        <group key={f.id} position={[frameAt[i][0], 0, frameAt[i][1]]} onClick={stop(() => onSelect({ kind: "rack", id: f.id }))}>
          <mesh position={[0, 0.65, 0]}>
            <boxGeometry args={[0.5, 1.2, 0.6]} />
            <meshStandardMaterial color="#3a4f73" emissive={f.utilPct > 92 ? STATE.watch : "#6fb7ff"} emissiveIntensity={0.45} />
          </mesh>
          {labels && i === 0 && (
            <Html position={[0.35, 1.5, 0]} center zIndexRange={[30, 0]}>
              <span className={`bt-chip ${f.utilPct > 92 ? "tone-watch" : "tone-ok"}`}>Meet-me frames {Math.round((frames.reduce((s, x) => s + x.used, 0) / frames.reduce((s, x) => s + x.ports, 0)) * 100)}%</span>
            </Html>
          )}
        </group>
      ))}
      {spots.map((c, i) => {
        const [fx, fz] = frameAt[i % 2];
        const pts = new THREE.CatmullRomCurve3([new THREE.Vector3(c.x, 1.2, c.z), new THREE.Vector3((c.x + fx) / 2, 1.75, (c.z + fz) / 2), new THREE.Vector3(fx, 1.25, fz)]).getPoints(20);
        return <Line key={`x${c.id}`} points={pts} color={c.color} lineWidth={1.4} transparent opacity={0.85} toneMapped={false} />;
      })}
    </group>
  );
}

function PowerRoom({ power, onSelect }) {
  const on = power.mainsOn || power.gens === "running";
  return (
    <group position={[2.9, 0, 1.5]} onClick={stop(() => onSelect({ kind: "plant", id: "power" }))}>
      {[0, 1].map((i) => (
        <mesh key={`ups${i}`} position={[-0.7 + i * 0.7, 0.6, 0]}>
          <boxGeometry args={[0.55, 1.1, 0.7]} />
          <meshStandardMaterial color="#2a3c5c" emissive={power.mainsOn ? "#4fe0a0" : "#ffb02e"} emissiveIntensity={0.35} />
        </mesh>
      ))}
      {[0, 1, 2].map((i) => (
        <mesh key={`bat${i}`} position={[0.9, 0.3 + i * 0.32, 0]}>
          <boxGeometry args={[0.6, 0.26, 0.7]} />
          <meshStandardMaterial color="#1e2a40" emissive={power.batteryPct < 100 && !on ? "#ff5a6a" : "#38d39f"} emissiveIntensity={power.batteryPct / 140} />
        </mesh>
      ))}
    </group>
  );
}

function Yard({ power, onSelect }) {
  const look = useLook();
  const smoke = useRef();
  const running = power.gens === "running" || power.genTest;
  useFrame(({ clock }) => {
    smoke.current?.children.forEach((s, i) => {
      const k = ((clock.elapsedTime * 0.5 + i / 5) % 1 + 1) % 1;
      s.position.y = 1.4 + k * 2.2;
      s.material.opacity = running ? (1 - k) * 0.45 : 0;
      s.scale.setScalar(0.3 + k * 0.9);
    });
  });
  const fill = Math.max(0.02, Math.min(1, (power.fuelPct ?? 50) / 100));
  return (
    <group position={[EXCHANGE.x + EXCHANGE.w / 2 + 2.2, 0, EXCHANGE.z - 1.6]}>
      {["G1", "G2"].map((g, i) => (
        <group key={g} position={[0, 0, i * 1.6]} onClick={stop(() => onSelect({ kind: "plant", id: "power" }))}>
          <mesh position={[0, 0.5, 0]} castShadow>
            <boxGeometry args={[1.5, 1, 1.1]} />
            <meshStandardMaterial color={look.generator} emissive={power.gens === "failed" ? STATE.down : running ? "#ffb02e" : "#3e5f8f"} emissiveIntensity={power.gens === "failed" ? 0.8 : running ? 0.6 : look.day ? 0.05 : 0.2} />
          </mesh>
          <mesh position={[0.5, 1.2, 0.3]}>
            <cylinderGeometry args={[0.07, 0.07, 0.6, 8]} />
            <meshStandardMaterial color="#5b6577" />
          </mesh>
        </group>
      ))}
      <group ref={smoke} position={[0.5, 0, 0.3]}>
        {Array.from({ length: 5 }, (_, i) => (
          <mesh key={i}>
            <sphereGeometry args={[0.25, 8, 8]} />
            <meshStandardMaterial color="#9aa8bd" transparent opacity={0} depthWrite={false} />
          </mesh>
        ))}
      </group>
      <group position={[0, 0, 3.7]} onClick={stop(() => onSelect({ kind: "plant", id: "fuel" }))}>
        <mesh position={[0, 0.55, 0]} rotation-z={Math.PI / 2}>
          <cylinderGeometry args={[0.5, 0.5, 1.8, 24, 1, true]} />
          <meshStandardMaterial color="#c2ccda" transparent opacity={0.3} side={THREE.DoubleSide} depthWrite={false} />
        </mesh>
        <mesh position={[0, 0.05 + fill * 0.5, 0]}>
          <boxGeometry args={[1.7, fill, 0.6]} />
          <meshStandardMaterial color={fill < 0.33 ? "#ff8a3d" : "#e0b33a"} emissive={fill < 0.33 ? "#ff8a3d" : "#e0b33a"} emissiveIntensity={0.5} />
        </mesh>
      </group>
      <group position={[-0.1, 0, -1.7]} onClick={stop(() => onSelect({ kind: "plant", id: "power" }))}>
        <mesh position={[0, 0.45, 0]}>
          <boxGeometry args={[1, 0.9, 0.8]} />
          <meshStandardMaterial color={look.feeder} emissive={power.mainsOn ? "#46d7ff" : "#ff5a6a"} emissiveIntensity={power.mainsOn ? (look.day ? 0.2 : 0.5) : 1.1} />
        </mesh>
      </group>
    </group>
  );
}

function Noc({ live, onSelect }) {
  const arc = useMemo(() => new THREE.TorusGeometry(2.4, 0.16, 8, 40, Math.PI * 0.85), []);
  return (
    <group onClick={stop(() => onSelect({ kind: "site", id: "CO-WB" }))}>
      <mesh geometry={arc} position={[0, 0.45, 1.3]} rotation={[Math.PI / 2, 0, Math.PI * 1.075]}>
        <meshStandardMaterial color="#2a426a" emissive="#4fbaff" emissiveIntensity={0.4} />
      </mesh>
      <mesh position={[0, 1.05, -2.9]}>
        <boxGeometry args={[6.6, 1.5, 0.08]} />
        <meshStandardMaterial color="#061226" emissive="#0f3d74" emissiveIntensity={0.8} />
      </mesh>
      <Html transform position={[0, 1.05, -2.84]} scale={0.24} zIndexRange={[15, 0]} pointerEvents="none">
        <div className="bt-wall">
          <div>
            <small>Network</small>
            <b>{live?.availability ?? "99.98"}%</b>
          </div>
          <div>
            <small>Hall</small>
            <b>{live?.hallC ?? "--"} °C</b>
          </div>
          <div>
            <small>MWC Doha</small>
            <b>{live?.decc ?? "--"} Gbps</b>
          </div>
          <div>
            <small>PUE</small>
            <b>{live?.pue ?? "--"}</b>
          </div>
        </div>
      </Html>
    </group>
  );
}

function RoofPlant({ cracsRunning }) {
  const look = useLook();
  const fans = useRef();
  useFrame((_, dt) => fans.current?.children.forEach((f) => (f.rotation.y += dt * (2 + cracsRunning * 2.2))));
  return (
    <group>
      {[-2.6, 0, 2.6].map((x) => (
        <mesh key={x} position={[x, 0.45, -1.2]}>
          <boxGeometry args={[2.1, 0.8, 1.6]} />
          <meshStandardMaterial color={look.roofPlant} roughness={0.6} metalness={look.day ? 0.2 : 0.4} />
        </mesh>
      ))}
      <group ref={fans}>
        {[-2.6, 0, 2.6].map((x) => (
          <mesh key={x} position={[x, 0.88, -1.2]}>
            <cylinderGeometry args={[0.5, 0.5, 0.05, 6]} />
            <meshStandardMaterial color="#7fd3ff" emissive="#46d7ff" emissiveIntensity={0.7} toneMapped={false} />
          </mesh>
        ))}
      </group>
    </group>
  );
}

/** West Bay CO: three floors and the roof, opened (`explode`) when it is selected or the plant lens is on. */
function Exchange({ ex, site, lens, open, selection, onSelect, hallShift, live, drone }) {
  const look = useLook();
  const floors = useRef([]);
  const k = useRef(0);
  useFrame((_, dt) => {
    k.current += ((open ? 1 : 0) - k.current) * Math.min(1, dt * 3);
    floors.current.forEach((g, i) => g && (g.position.y = floorY(i, k.current)));
  });
  const e = EXCHANGE;
  const labels = open || lens === "plant";
  const frames = ex.racks.filter((r) => r.row === "D" && r.index >= 6);
  const running = ex.cracs.filter((c) => c.state === "running").length;
  const shell = lens === "xray" ? 0.05 : 0.11;
  const pick = (kind, id) => () => onSelect({ kind, id });
  return (
    <group position={[e.x, 0, e.z]}>
      <group ref={(g) => (floors.current[0] = g)}>
        <Plate w={e.w} d={e.d} onClick={stop(pick("site", site.id))} />
        <Cages cages={ex.cages} frames={frames} onSelect={onSelect} labels={labels} />
        <PowerRoom power={ex.power} onSelect={onSelect} />
        <Shell w={e.w} d={e.d} h={e.floor} opacity={shell} />
      </group>
      <group ref={(g) => (floors.current[1] = g)}>
        <Plate w={e.w} d={e.d} onClick={stop(pick("plant", "hall"))} />
        <Racks racks={ex.racks} lens={lens} hallShift={hallShift} onSelect={onSelect} selectedId={selection.kind === "rack" ? selection.id : null} />
        {ex.cracs.map((c, i) => (
          <Crac key={c.id} c={c} x={i < 2 ? -e.w / 2 + 0.5 : e.w / 2 - 0.5} z={i % 2 === 0 ? -1.4 : 1.2} onSelect={onSelect} labels={labels} />
        ))}
        <Shell w={e.w} d={e.d} h={e.floor} opacity={shell} />
      </group>
      <group ref={(g) => (floors.current[2] = g)}>
        <Plate w={e.w} d={e.d} onClick={stop(pick("site", site.id))} />
        <Noc live={live} onSelect={onSelect} />
        <Shell w={e.w} d={e.d} h={e.floor} opacity={shell} />
      </group>
      <group ref={(g) => (floors.current[3] = g)}>
        <Plate w={e.w} d={e.d} onClick={stop(pick("plant", "cooling"))} />
        <RoofPlant cracsRunning={running} />
        <ExchangeRoof drone={drone} look={{ day: look.day, xray: lens === "xray" }} />
        <mesh position={[3.6, 1.6, 2.6]}>
          <cylinderGeometry args={[0.05, 0.08, 3, 6]} />
          <meshStandardMaterial color="#b9c6d8" metalness={0.7} />
        </mesh>
        <Html position={[0, 3.3, 0]} center zIndexRange={[35, 0]}>
          <button type="button" className={`bt-tag tone-${ex.power.outage ? "down" : ex.hall.tempC >= 27 || ex.alarms ? "watch" : "ok"} is-site${selection.kind === "site" ? " is-selected" : ""}`} onClick={stop(pick("site", site.id))}>
            <i aria-hidden="true" />
            <b>{site.short} · core exchange</b>
            <small>
              {live?.hallC ?? ex.hall.tempC} °C hall · PUE {ex.energy.pue}
            </small>
          </button>
        </Html>
      </group>
    </group>
  );
}

// ---------- people, agents, missions and the future ----------

/** An AI agent at its station: a hologram with its face and role on a chip (always when working, on hover otherwise). */
function AgentFigure({ agent, station, index, open, state, selected, onSelect, showLabel }) {
  const ref = useRef();
  const k = useRef(0);
  const [hover, setHover] = useState(false);
  useCursor(hover);
  useFrame(({ clock }, dt) => {
    k.current += ((open ? 1 : 0) - k.current) * Math.min(1, dt * 3);
    const [x, y, z] = stationPosition(station, station?.at === "noc" || station?.at === "desk" ? k.current : 0, index);
    if (ref.current) ref.current.position.set(x, y + Math.sin(clock.elapsedTime * 1.6 + index) * 0.05, z);
  });
  const busy = state?.state && state.state !== "idle";
  const d = agentDisplay(agent);
  const select = () => onSelect({ kind: "agent", id: agent.key });
  return (
    <group ref={ref} onClick={stop(select)} onPointerOver={(e) => (e.stopPropagation(), setHover(true))} onPointerOut={() => setHover(false)}>
      <mesh position={[0, 0.25, 0]}>
        <capsuleGeometry args={[0.16, 0.36, 6, 12]} />
        <meshStandardMaterial color="#9fe9ff" emissive={busy ? "#46d7ff" : "#2c8fd0"} emissiveIntensity={busy ? 1.6 : 0.7} transparent opacity={0.55} toneMapped={false} />
      </mesh>
      <mesh position={[0, -0.12, 0]} rotation-x={-Math.PI / 2}>
        <ringGeometry args={[0.22, 0.3, 24]} />
        <meshBasicMaterial color={busy ? "#46d7ff" : "#3b7fc4"} transparent opacity={0.8} toneMapped={false} />
      </mesh>
      {(showLabel || busy || hover || selected) && (
        <Html position={[0, 0.85, 0]} center zIndexRange={[45, 0]}>
          <button type="button" className={`bt-agent${busy ? " is-busy" : ""}${selected ? " is-selected" : ""}`} onClick={stop(select)} title={busy ? state.task : d.title}>
            <Avatar look={agentLook(agent)} />
            <span>
              <b>{d.name}</b>
              {busy && <small>{state.task}</small>}
            </span>
          </button>
        </Html>
      )}
    </group>
  );
}

/** A person: their figure where they work (or on the road, or at a fault) with a chip saying what they are doing. */
function PersonFigure({ p, position, onSelect, label }) {
  if (!position) return null;
  return (
    <group position={position} onClick={stop(() => onSelect({ kind: "person", id: p.key }))}>
      <mesh position={[0, 0.3, 0]} castShadow>
        <capsuleGeometry args={[0.13, 0.34, 6, 10]} />
        <meshStandardMaterial color="#f0f3f8" roughness={0.6} emissive="#ffffff" emissiveIntensity={0.08} />
      </mesh>
      <mesh position={[0, 0.66, 0]}>
        <sphereGeometry args={[0.11, 12, 12]} />
        <meshStandardMaterial color="#c8a27c" roughness={0.7} />
      </mesh>
      {label && (
        <Html position={[0, 1.1, 0]} center zIndexRange={[40, 0]}>
          <button type="button" className="bt-person" onClick={stop(() => onSelect({ kind: "person", id: p.key }))} title={p.doing}>
            <b>{p.name.split(" ")[0]}</b>
            <small>{p.doing}</small>
          </button>
        </Html>
      )}
    </group>
  );
}

/** A mission passing between an agent and what it is working on: an arc with a light running along it. */
function Arc({ from, to, color, phase = 0 }) {
  const dot = useRef();
  const curve = useMemo(() => {
    const a = new THREE.Vector3(...from);
    const b = new THREE.Vector3(...to);
    const mid = a.clone().lerp(b, 0.5);
    mid.y += 2.4 + a.distanceTo(b) * 0.18;
    return new THREE.QuadraticBezierCurve3(a, mid, b);
  }, [from, to]);
  const points = useMemo(() => curve.getPoints(40), [curve]);
  useFrame(({ clock }) => {
    if (dot.current) dot.current.position.copy(curve.getPoint((clock.elapsedTime * 0.45 + phase) % 1));
  });
  return (
    <group>
      <Line points={points} color={color} lineWidth={1.6} transparent opacity={0.7} toneMapped={false} />
      <mesh ref={dot}>
        <sphereGeometry args={[0.16, 12, 12]} />
        <meshBasicMaterial color={color} toneMapped={false} />
      </mesh>
    </group>
  );
}

/** A predicted event at the moment the time machine shows: a pulsing marker where it will happen. */
function Ghost({ position, label, severity }) {
  const ref = useRef();
  useFrame(({ clock }) => {
    if (!ref.current) return;
    const k = (clock.elapsedTime * 0.8) % 1;
    ref.current.scale.setScalar(0.8 + k * 1.6);
    ref.current.material.opacity = (1 - k) * 0.7;
  });
  const color = severity === "critical" ? STATE.down : severity === "warning" ? STATE.at_risk : STATE.watch;
  return (
    <group position={position}>
      <mesh ref={ref}>
        <sphereGeometry args={[0.9, 20, 20]} />
        <meshBasicMaterial color={color} transparent opacity={0.6} depthWrite={false} toneMapped={false} />
      </mesh>
      <Html position={[0, 1.6, 0]} center zIndexRange={[50, 0]}>
        <span className={`bt-chip tone-${severity === "watch" ? "watch" : "down"} is-ghost`}>{label}</span>
      </Html>
    </group>
  );
}

/** Where on the board an entity of the twin is (for arcs, ghosts and the camera). */
export function entityPosition(view, ref) {
  if (!ref) return null;
  const e = EXCHANGE;
  if (ref.kind === "building" && BUILDINGS[ref.id]) {
    const L = BUILDINGS[ref.id];
    return [L.x, (BUILDING_TOP[ref.id] ?? L.h) + 1, L.z];
  }
  if (ref.kind === "trunk" && TRUNK_PATHS[ref.id]) {
    const t = view?.district?.trunks?.find((x) => x.id === ref.id);
    const p = trunkCurve(ref.id, 0.3).getPointAt(t?.faultKm != null ? faultT(t.faultKm, t.lengthKm ?? 2) : 0.55);
    return [p.x, 0.6, p.z];
  }
  if (["plant", "crac", "rack", "cage", "site"].includes(ref.kind)) return [e.x, ref.kind === "plant" ? 6 : 2.4, e.z];
  if (ref.kind === "closure") {
    const c = closureSpots(view?.district?.closures ?? []).find((x) => x.id === ref.id);
    if (c) return [c.x, 0.6, c.z];
  }
  if (ref.kind === "cabinet" && CABINET_SPOTS[ref.id]) return [CABINET_SPOTS[ref.id][0], 0.8, CABINET_SPOTS[ref.id][1]];
  if (ref.kind === "cell" && CELL_SPOTS[ref.id]) return [CELL_SPOTS[ref.id][0], 1.4, CELL_SPOTS[ref.id][1]];
  if (ref.kind === "energy") {
    if (ref.id === "SS-WB-11") return [SUBSTATION.x, 0.8, SUBSTATION.z];
    if (ref.id === "PV-CO-ROOF") return [e.x, floorY(3, 0) + 0.6, e.z + 1.4];
    return [CARPORT.x, 1, CARPORT.z];
  }
  if (ref.kind === "crew") {
    const c = view?.field?.crews?.find((x) => x.id === ref.id);
    const s = c ? crewSpot(view, c) : null;
    if (s) return [s[0], 0.6, s[1]];
  }
  if (ref.kind === "drone") {
    const d = view?.field?.drone;
    if (d?.route && TRUNK_PATHS[d.route]) {
      const t = view.district.trunks.find((x) => x.id === d.route);
      const p = trunkCurve(d.route, 0).getPointAt(d.state === "survey" ? faultT(d.km ?? 1, t?.lengthKm ?? 2) : 0.04 + ((Date.now() % PATROL_MS) / PATROL_MS) * 0.92);
      return [p.x, 3.4, p.z];
    }
    return [e.x - 3.6, floorY(3, 0) + 0.6, e.z + 1.6];
  }
  return [e.x, 3, e.z];
}

/** `show` (Admin › Displays): what the scene shows of its agents, missions, people, street life and names (all when absent). */
export default function BusinessScene({ view, lens, selection, focus, onSelect, api, team, states, relays, open, quality, moment, ghosts = [], day = false, show = null, idleSpinMs = 0 }) {
  // Labels attach to the canvas's event source, known only once the canvas exists (see the hotel twin's Scene).
  const connected = useThree((s) => s.events.connected);
  if (!connected || !view?.district) return null;
  const shows = (part) => !show || show.has(part);
  const labels = shows("labels");
  const xray = lens === "xray";
  const live = { hallC: view.exchange.hall.tempC, decc: view.mwc?.gbps, pue: view.exchange.energy.pue, availability: view.business?.services ? (100 - (view.business.down / view.business.services) * 100).toFixed(2) : null };
  const hallShift = moment?.hallC != null ? moment.hallC - view.exchange.hall.tempC : 0;
  const decc = moment ? { ...view.mwc, utilPct: moment.deccUtilPct, gbps: moment.deccGbps } : view.mwc;
  const power = moment ? { ...view.exchange.power, fuelPct: moment.fuelPct } : view.exchange.power;
  const trunks = view.district.trunks ?? [];
  const incidents = view.incidents ?? [];
  const digs = [
    ...incidents.filter((i) => i.kind === "dig").map((i) => ({ id: i.id, segment: i.target, km: i.km, label: `Excavator · ${i.target}`, active: true })),
    ...(view.district.permits ?? []).filter((p) => p.state !== "closed" && !incidents.some((i) => i.kind === "dig" && i.target === p.segment)).slice(0, 3).map((p) => ({ id: p.id, segment: p.segment, km: p.km ?? 1, label: `${p.id} · ${String(p.holder ?? "").split(" · ")[0]}`, active: false })),
  ];
  const fieldPeople = view.people.filter((p) => p.where === "field");
  const cut = incidents.find((i) => i.kind === "cut" || i.kind === "dig");
  const cutTrunk = cut ? trunks.find((t) => t.id === cut.target) : null;
  const cutAt = cutTrunk ? trunkCurve(cutTrunk.id, 0).getPointAt(faultT(cut.km ?? 1, cutTrunk.lengthKm ?? 2)) : null;
  const personAt = (p, i) => {
    if (p.where === "noc") return [EXCHANGE.x + 0.4, floorY(2, open ? 1 : 0) + 0.12, EXCHANGE.z + 2.2];
    if (p.where === "plant") return [EXCHANGE.x + EXCHANGE.w / 2 + 1.1, 0, EXCHANGE.z + 1.4];
    if (p.where === "depot") return [DEPOT.x - 1.9 - i * 0.5, 0, DEPOT.z + 0.2];
    if (p.where === "decc") return [BUILDINGS["B-DECC"].x - 2.5, 0, BUILDINGS["B-DECC"].z + 4.3];
    if (p.where === "field" && cutAt) return [cutAt.x + 0.9 + fieldPeople.indexOf(p) * 0.5, 0, cutAt.z + 0.7];
    return null;
  };
  const mep = view.people.find((p) => p.key === "c_mep_contractor" && p.where === "road");
  const mepResponse = (view.responses ?? []).find((r) => r.status === "running" && r.people?.includes("c_mep_contractor"));
  const teamByKey = Object.fromEntries((team?.agents ?? []).map((a) => [a.key, a]));
  const stationed = Object.keys(STATIONS).filter((k) => teamByKey[k]);
  const look = day ? LOOKS.day : LOOKS.night;
  const field = view.field ?? null;
  const street = { day: look.day, xray };
  const busyStreets = lens === "ops" || lens === "iot" || lens === "foresight";
  return (
    <Look.Provider value={look}>
      <color attach="background" args={[look.sky]} />
      <fog attach="fog" args={[look.sky, 95, look.fogFar]} />
      <ambientLight intensity={look.ambient} />
      <hemisphereLight args={look.hemisphere} />
      <directionalLight position={[-18, 34, 14]} intensity={look.sun.intensity} color={look.sun.color} castShadow shadow-mapSize={quality === "high" ? [2048, 2048] : [1024, 1024]} shadow-camera-left={-36} shadow-camera-right={36} shadow-camera-top={28} shadow-camera-bottom={-28} shadow-bias={-0.0006} />
      {look.exchangeGlow > 0 && <pointLight position={[EXCHANGE.x, 6, EXCHANGE.z]} intensity={look.exchangeGlow} distance={22} color="#46d7ff" />}
      {day && <DaylightStudio />}
      <Rig focus={focus} api={api} idleSpinMs={idleSpinMs} />
      <group onPointerMissed={() => onSelect({ kind: "site", id: view.site.id })}>
        <Ground xray={xray} />
        <Sea />
        <Roads />
        <Palms />
        {busyStreets && shows("streets") && <Traffic look={street} />}
        {busyStreets && shows("streets") && <Crowd mwc={decc} look={street} />}
        <SmallCells list={field?.cells} look={street} lens={lens} selection={selection} onSelect={onSelect} />
        <Cabinets list={field?.cabinets} look={street} lens={lens} selection={selection} onSelect={onSelect} />
        <Substation e={field?.energy} look={street} lens={lens} selected={selection.kind === "energy" && selection.id === "SS-WB-11"} onSelect={onSelect} />
        {view.district.buildings.map((b) => (
          <Building key={b.id} b={b} lens={lens} selected={selection.kind === "building" && selection.id === b.id} onSelect={onSelect} decc={b.id === "B-DECC" ? decc : null} labels={labels} />
        ))}
        <ContextCity look={street} />
        <Depot e={field?.energy} look={street} lens={lens} selected={selection.kind === "energy" && (selection.id === "EV" || selection.id === "PV-DEPOT")} onSelect={onSelect} />
        {field && <Crews view={view} look={street} lens={lens} selection={selection} onSelect={onSelect} />}
        {field?.drone && <Drone d={field.drone} view={view} look={street} lens={lens} selected={selection.kind === "drone"} onSelect={onSelect} />}
        {lens === "iot" && <SensorField view={view} look={street} onSelect={onSelect} />}
        {lens === "iot" && <EnergyFlows e={field?.energy} look={street} />}
        {fieldPeople.length > 0 && cutAt && <FieldVan position={[cutAt.x - 0.6, 0, cutAt.z - 0.8]} rotation={0.4} beacon look={street} />}
        {mep && mepResponse && <MovingVan route={MEP_ROAD} departedAt={Date.parse(mepResponse.at)} arriveAt={Date.parse(mepResponse.arriveAt ?? mepResponse.at)} />}
        {trunks.map((t) => (
          <Trunk key={t.id} t={t} lens={lens} selected={selection.kind === "trunk" && selection.id === t.id} onSelect={onSelect} edgeLabel={labels} />
        ))}
        <Laterals buildings={view.district.buildings} lens={lens} />
        <Closures closures={view.district.closures ?? []} lens={lens} onSelect={onSelect} />
        {incidents
          .filter((i) => trunks.some((t) => t.id === i.target))
          .map((i) => (
            <Fault key={i.id} incident={i} trunk={trunks.find((t) => t.id === i.target)} onSelect={onSelect} />
          ))}
        {digs.map((d) => {
          const t = trunks.find((x) => x.id === d.segment);
          if (!t) return null;
          const p = trunkCurve(d.segment, 0).getPointAt(faultT(d.km ?? 1, t.lengthKm ?? 2));
          return <DigSite key={d.id} position={[p.x + 0.9, 0, p.z + 0.4]} label={d.label} active={d.active} onSelect={() => onSelect({ kind: "trunk", id: d.segment })} />;
        })}
        <Exchange ex={view.exchange} site={view.site} lens={lens} open={open} selection={selection} onSelect={onSelect} hallShift={hallShift} live={live} drone={field?.drone} />
        <Yard power={power} onSelect={onSelect} />
        {shows("agents") &&
          stationed.map((key, i) => (
            <AgentFigure key={key} agent={teamByKey[key]} station={STATIONS[key]} index={i} open={open} state={states?.[key]} selected={selection.kind === "agent" && selection.id === key} onSelect={onSelect} showLabel={labels && lens === "ops" && !open && ["operations", "x_lina", "transport"].includes(key)} />
          ))}
        {shows("people") &&
          view.people.map((p, i) => (
            <PersonFigure key={p.key} p={p} position={personAt(p, i)} onSelect={onSelect} label={labels && (lens === "ops" || p.where === "field" || p.where === "road")} />
          ))}
        {relays.map((r, i) => (
          <Arc key={r.id} from={r.from} to={r.to} color={r.color} phase={i * 0.23} />
        ))}
        {ghosts.map((g) => (
          <Ghost key={g.id} position={g.position} label={g.label} severity={g.severity} />
        ))}
      </group>
      {quality !== "fast" && <Finish quality={quality} />}
    </Look.Provider>
  );
}
