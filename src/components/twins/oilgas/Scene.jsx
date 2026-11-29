// North Field Alpha: Al Thuraya Petroleum & LNG's offshore platform complex in the North Field, as a live 3D digital
// twin. The central platform (production, drilling, quarters) on its eight-legged jacket in 60 m of water, the bridge to
// the NFA-07 wellhead platform, the flare, the cranes, the helideck with its S-92, the supply vessel on DP, an LNG
// carrier on the horizon and the field's other platforms; under the sea the jacket, the risers and PL-07 to Ras Laffan.
// Everything is modelled in code. Live state drives it: alarms glow red on the equipment, a compressor trip stops its
// exhaust and surges the flare, a leak drifts as a gas cloud, the flare follows the flare rate, the quarters' windows
// follow the people on board.
import { useEffect, useMemo, useRef } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import * as THREE from "three";
import { ENV, makeMaterials } from "./env.js";
import { disposeAll, makeTextures } from "./textures.js";
import { seaHeight } from "./ocean.js";
import { Lights, Ocean, Seabed, SkyDome, Underwater, reflectedLamps } from "./Sea.jsx";
import { CentralPlatform, FarPlatforms, buildCentral, buildSatellite, ghostMaterial } from "./Platform.jsx";
import { Exhaust, Flame, GasCloud, Markers, Puffs, WIND } from "./Fx.jsx";
import { Helicopter, LngCarrier, SupplyVessel } from "./Traffic.jsx";
import { ProcessOverlay, SafetyOverlay } from "./Process.jsx";
import { Fish, Rov, TrunklineGlow } from "./Subsea.jsx";
import { EL, FAR, FLARE, LNG, PSV, RISER, ROV_AT, STACKS, V101, WHP, ZONES } from "./layout.js";

export const VIEWS = [
  { id: "hero", label: "Overview", position: [-100, 54, 216], target: [12, 37, -2], fov: 38 },
  { id: "topsides", label: "Process topsides", position: [112, 84, 104], target: [20, 40, -4], fov: 36 },
  { id: "helideck", label: "Helideck & quarters", position: [-136, 96, 74], target: [-44, 46, -2], fov: 36 },
  { id: "flare", label: "Flare & derrick", position: [176, 46, 78], target: [56, 70, -28], fov: 40 },
  { id: "wellhead", label: "Bridge & wellheads", position: [186, 66, 98], target: [106, 31, 10], fov: 36 },
  { id: "field", label: "North Field", position: [-250, 112, 330], target: [330, 16, -380], fov: 36 },
  { id: "subsea", label: "Subsea & PL-07", position: [-82, -41, 68], target: [-46, -52, 30], fov: 52 },
];
const SUBSEA = VIEWS.find((v) => v.id === "subsea");

const psvAt = (x, y, z) => {
  const c = Math.cos(PSV.heading);
  const s = Math.sin(PSV.heading);
  return [PSV.at[0] + x * c + z * s, y, PSV.at[2] - x * s + z * c];
};
const farAt = (f, p) => {
  const c = Math.cos(f.rot);
  const s = Math.sin(f.rot);
  return [f.at[0] + p[0] * c + p[2] * s, p[1], f.at[2] - p[0] * s + p[2] * c];
};

export const ANCHORS = {
  "NFA-V-101": [V101.c[0], V101.c[1] + 3.4, V101.c[2]],
  "NFA-K-110": [27, 48.8, -18],
  "NFA-K-120": [27, 48.8, -7],
  "NFA-GTG-1": [-16, 50.4, -15.5],
  "NFA-FL-1": [FLARE.tip[0], FLARE.tip[1] + 7, FLARE.tip[2]],
  "NFA-CR-1": [-17, 46.8, 22.6],
  "NFA-CR-2": [30, 46.8, -23.6],
  "NFA-HD": [-52, 53.6, -4],
  "NFA-LQ": [-35.5, 50.6, 12],
  "NFA-FW-1": [-20.5, 29.6, 18.2],
  "NFA-DR-1": [8, 72, 0],
  "PL-07": [RISER[1][0], 5, RISER[1][2]],
  "NFA-07-WH": [WHP.cx, EL.main + 5.6, WHP.cz],
  "NFA-03-WH": [FAR[0].at[0], 50, FAR[0].at[2]],
  "NFB-11-WH": [FAR[1].at[0], 50, FAR[1].at[2]],
  "NFC-02-WH": [FAR[2].at[0], 50, FAR[2].at[2]],
  "PSV-DBF": psvAt(28, 19, 0),
  "ROV-NFA": [ROV_AT[0], ROV_AT[1] + 2.6, ROV_AT[2]],
  "GG-26-079": [LNG.at[0], 46, LNG.at[2]],
};

export const LENSES = [
  { id: "operations", label: "Operations" },
  { id: "process", label: "Process flows" },
  { id: "safety", label: "Fire & gas safety" },
  { id: "subsea", label: "Subsea" },
  { id: "night", label: "Night" },
];

export const CAMERA = { position: [-300, 120, 560], fov: 38, near: 0.3, far: 12000 };
export const LIMITS = { minDistance: 6, maxDistance: 2600, minPolarAngle: 0.08, maxPolarAngle: Math.PI / 2 + 0.08 };
export const FINISH = { bloom: 0.9, threshold: 1.0 };

const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);
const DAY = { operations: 1, process: 0.55, safety: 0.85, subsea: 1, night: 0 };
const XRAY = { process: 1, safety: 0.42 };

/** The subsea lens takes the camera under the sea (and back to where it was when the lens is left). */
function Dive({ active }) {
  const camera = useThree((s) => s.camera);
  const controls = useThree((s) => s.controls);
  const saved = useRef(null);
  const flight = useRef(null);
  useEffect(() => {
    if (!controls) return;
    const here = { p: camera.position.clone(), t: controls.target.clone() };
    if (active) {
      saved.current = here;
      flight.current = { from: here, to: { p: new THREE.Vector3(...SUBSEA.position), t: new THREE.Vector3(...SUBSEA.target) }, k: 0 };
    } else if (saved.current) {
      flight.current = { from: here, to: saved.current, k: 0 };
      saved.current = null;
    }
  }, [active, controls, camera]);
  useFrame((_, dt) => {
    const f = flight.current;
    if (!f || !controls) return;
    f.k = Math.min(1, f.k + dt / 3.4);
    const e = ease(f.k);
    camera.position.lerpVectors(f.from.p, f.to.p, e);
    controls.target.lerpVectors(f.from.t, f.to.t, e);
    controls.update();
    if (f.k >= 1) flight.current = null;
  });
  return null;
}

/** Every asset's zone as one invisible mesh: a click selects the asset under the pointer. */
function Picker({ onSelect }) {
  const { geo, ids, mat } = useMemo(() => {
    const ids = Object.keys(ZONES);
    const pos = [];
    const idx = [];
    ids.forEach((id) => {
      const [c, s] = ZONES[id];
      const b = new THREE.BoxGeometry(...s);
      b.translate(...c);
      const base = pos.length / 3;
      pos.push(...b.attributes.position.array);
      for (const i of b.index.array) idx.push(base + i);
      b.dispose();
    });
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    g.setIndex(idx);
    g.computeBoundingSphere();
    return { geo: g, ids, mat: new THREE.MeshBasicMaterial({ visible: false }) };
  }, []);
  useEffect(
    () => () => {
      geo.dispose();
      mat.dispose();
      document.body.style.cursor = "";
    },
    [geo, mat],
  );
  return (
    <mesh
      geometry={geo}
      material={mat}
      onClick={(e) => {
        e.stopPropagation();
        const id = ids[Math.floor((e.faceIndex ?? 0) / 12)];
        if (id) onSelect?.(id);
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

export default function Scene({ assets, selected, onSelect, lens = "operations", quality = "high", kpis }) {
  const tex = useMemo(() => makeTextures(), []);
  const mats = useMemo(() => makeMaterials(tex), [tex]);
  const ghosts = useMemo(() => ({ structure: ghostMaterial("#4fc3ff", 0.018, 0.3), equip: ghostMaterial("#8fe6ff", 0.08, 0.85) }), []);
  const central = useMemo(() => buildCentral(), []);
  const satellite = useMemo(() => buildSatellite(), []);
  useEffect(
    () => () => {
      disposeAll(tex);
      Object.values(mats).forEach((m) => m.dispose());
      Object.values(ghosts).forEach((m) => m.dispose());
      for (const g of [...Object.values(central.geos), ...Object.values(central.equip)]) g.dispose();
    },
    [tex, mats, ghosts, central],
  );
  const dayTarget = DAY[lens] ?? 1;
  useMemo(() => {
    ENV.uDay.value = dayTarget;
    ENV.uXray.value = XRAY[lens] ?? 0;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const flare = useRef(null);
  useFrame(({ camera, clock }, dt) => {
    ENV.uTime.value = clock.elapsedTime;
    ENV.uDay.value += (dayTarget - ENV.uDay.value) * Math.min(1, dt * 1.3);
    ENV.uXray.value += ((XRAY[lens] ?? 0) - ENV.uXray.value) * Math.min(1, dt * 2);
    ENV.uUnder.value = camera.position.y < seaHeight(camera.position.x, camera.position.z, clock.elapsedTime) - 0.2 ? 1 : 0;
  });

  const st = (id) => assets?.[id]?.status ?? "ok";
  const hot = (id) => st(id) === "alarm";
  const val = (id, key, d) => assets?.[id]?.values?.[key] ?? d;
  const xray = lens === "process";
  const wind = THREE.MathUtils.clamp((kpis?.wind ?? 14) / 24, 0.2, 1.1);
  const surge = hot("NFA-FL-1") || hot("NFA-K-110") || hot("NFA-K-120");
  const rate = Math.max(val("NFA-FL-1", "rate", kpis?.flare ?? 1.6), surge ? 30 : 0);
  const flameLen = 12 + 5.2 * Math.sqrt(Math.max(0.2, rate));
  const tip = [FLARE.tip[0], FLARE.tip[1] + 4.7, FLARE.tip[2]];
  const running = {
    "NFA-GTG-1": hot("NFA-GTG-1") ? 0 : THREE.MathUtils.clamp(val("NFA-GTG-1", "load", 15.5) / 15.5, 0.3, 1.2),
    "NFA-GTG-2": 1,
    "NFA-K-110": hot("NFA-K-110") ? 0 : THREE.MathUtils.clamp(val("NFA-K-110", "speed", 9850) / 9850, 0, 1.2),
    "NFA-K-120": hot("NFA-K-120") ? 0 : THREE.MathUtils.clamp(val("NFA-K-120", "speed", 9800) / 9800, 0, 1.2),
  };
  const safety = lens === "safety" ? 1 : 0;
  const gasBoost = safety ? 1.8 : 1;
  const lamps = useMemo(() => {
    const far = FAR.map((f) => [...farAt(f, satellite.flareTip), 0]);
    const psv = [psvAt(18, 9, -6), psvAt(18, 12.4, 0)].map((p) => [...p, 1]);
    return reflectedLamps(central.lamps, [...far, ...psv, [LNG.at[0] - 120, 46, LNG.at[2], 1]]);
  }, [central, satellite]);

  return (
    <group>
      <SkyDome />
      <Lights quality={quality} />
      <Ocean tex={tex} quality={quality} lamps={lamps} flare={flare} xray={lens === "subsea" || xray} />
      <Seabed mats={mats} />
      <Underwater quality={quality} />

      <CentralPlatform model={central} tex={tex} mats={mats} ghost={xray ? ghosts.structure : null} ghostEquip={xray ? ghosts.equip : null} quality={quality} assets={assets} kpis={kpis} />
      <FarPlatforms model={satellite} tex={tex} mats={mats} ghost={xray ? ghosts.structure : null} />
      <SupplyVessel mats={mats} tex={tex} ghost={xray ? ghosts.structure : null} />
      <LngCarrier mats={mats} tex={tex} />
      <Helicopter hold={hot("NFA-HD")} tex={tex} />
      <Rov alarm={hot("ROV-NFA")} />
      <Fish quality={quality} />

      <Flame base={tip} length={flameLen} width={flameLen * 0.42} intensity={surge ? 1.25 : 1} wind={wind} tex={tex} light out={flare} seed={1.7} />
      {surge && <FlareSmoke tip={tip} len={flameLen} tex={tex} wind={wind} />}
      {FAR.map((f, i) => {
        const blow = hot(f.id);
        const ft = farAt(f, satellite.flareTip);
        return <Flame key={f.id} base={ft} length={blow ? 26 : 8} width={blow ? 11 : 3.6} intensity={1} wind={wind} tex={tex} seed={i * 3.1} />;
      })}
      {STACKS.map((s) => (
        <Exhaust key={s.id} top={[s.at[0], s.top, s.at[2]]} r={s.r} running={running[s.id] ?? 1} tex={tex} day={dayTarget * (xray ? 0 : 1)} />
      ))}

      {hot("NFA-K-110") && <GasCloud at={[24, 44.5, -18]} strength={gasBoost} wind={wind} tex={tex} />}
      {hot("NFA-K-120") && <GasCloud at={[24, 44.5, -7]} strength={gasBoost} wind={wind} tex={tex} />}
      {hot("NFA-07-WH") && <GasCloud at={[WHP.cx + 2, EL.main + 2.5, WHP.cz + 2]} h2s strength={gasBoost} wind={wind} tex={tex} />}
      {hot("NFA-V-101") && safety > 0 && <GasCloud at={[V101.c[0], V101.c[1] + 1, V101.c[2] + 1.5]} h2s strength={0.8} wind={wind} tex={tex} />}
      {FAR.map((f) => hot(f.id) && <GasCloud key={f.id} at={[f.at[0] + 6, EL.main + 3, f.at[2]]} strength={gasBoost * 1.6} wind={wind} tex={tex} />)}

      <ProcessOverlay on={xray ? 1 : 0} assets={assets} flaring={surge} />
      <SafetyOverlay on={safety} />
      <TrunklineGlow on={lens === "subsea" ? 1 : 0} alarm={hot("PL-07")} />
      <Markers zones={ZONES} assets={assets} selected={selected} />
      <Picker onSelect={onSelect} />
      <Dive active={lens === "subsea"} />
    </group>
  );
}

/** Black smoke off the flare tip while the plant blows down to it. */
function FlareSmoke({ tip, len, tex, wind }) {
  return <Puffs origin={[tip[0], tip[1] + len * 0.75, tip[2]]} rise={[0, 34, 0]} drift={[WIND.x * 70 * wind, 0, WIND.z * 70 * wind]} life={9} spread={3} size={[6, 30]} color="#2a2522" alpha={0.5} count={34} tex={tex} />;
}
