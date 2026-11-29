// West Bay's buildings in 3D: each client's building drawn as what it is (Ooredoo's cylindrical tower, QatarEnergy's
// setback tower, QIIB's tapering tower, Dukhan Bank's twisted tower, the ministries in stone with their colonnades and
// flags, the Emiri Diwan's domed palace, beIN's media wall and dishes) and the towers around them, by day and by night.
import { useEffect, useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";
import { chamfer, ellipse, grow, plainMaterial, prism, qatarFlag, rect, rounded, shift, signTexture, styleMaterials, turn } from "./architecture.js";

const LEDGE_DAY = "#f3f5f8";
const LEDGE_NIGHT = "#1c2a40";

/** A geometry built here (not by React Three Fiber) is freed when it is rebuilt or the building leaves the scene. */
export function useOwnedGeometry(make, deps) {
  const geometry = useMemo(make, deps);
  useEffect(() => () => geometry.dispose(), [geometry]);
  return geometry;
}

/** One part of a building: a footprint extruded from `y0` up `h`, in a facade style. */
function Part({ fp, y0 = 0, h, style, top = 1, smooth = false, rotate = 0, roof = true, look }) {
  const geometry = useOwnedGeometry(() => prism(rotate ? turn(fp, rotate) : fp, h, { y0, top, smooth, roof }), [fp, y0, h, top, smooth, rotate, roof]);
  return (
    <>
      <mesh geometry={geometry} material={styleMaterials(style, look)} castShadow={!look.xray} receiveShadow />
      {look.xray && look.day && <Outline geometry={geometry} />}
    </>
  );
}

const OUTLINE = new THREE.LineBasicMaterial({ color: "#5b6b82", transparent: true, opacity: 0.55, depthWrite: false });
const NO_HIT = () => null;

/** The X-ray by day: a see-through building keeps its edges, like an architect's glass model. */
function Outline({ geometry }) {
  const edges = useOwnedGeometry(() => new THREE.EdgesGeometry(geometry, 25), [geometry]);
  return <lineSegments geometry={edges} material={OUTLINE} raycast={NO_HIT} />;
}

/** A floor plate showing at a setback or the roof's edge: the footprint grown by `scale`. */
function Slab({ fp, scale = 1, y, h = 0.08, look, color }) {
  const geometry = useOwnedGeometry(() => prism(scale === 1 ? fp : grow(fp, scale), h, { y0: y }), [fp, scale, y, h]);
  const m = plainMaterial(look.day ? (color ?? LEDGE_DAY) : LEDGE_NIGHT, { ...look, rough: 0.7, metal: 0.1 });
  return <mesh geometry={geometry} material={[m, m]} castShadow={!look.xray} receiveShadow />;
}

function Block({ args, position, color, look, metal = 0.2, rough = 0.6, glow = null, glowIntensity = 0, rotation }) {
  return (
    <mesh position={position} rotation={rotation} material={plainMaterial(color, { ...look, metal, rough, glow, glowIntensity })} castShadow={!look.xray}>
      <boxGeometry args={args} />
    </mesh>
  );
}

/** A red aviation light that blinks at night. */
function Beacon({ position, look }) {
  const ref = useRef();
  useFrame(({ clock }) => {
    if (ref.current) ref.current.visible = look.day ? Math.sin(clock.elapsedTime * 2.2) > 0.6 : Math.sin(clock.elapsedTime * 2.2) > -0.2;
  });
  return (
    <mesh ref={ref} position={position}>
      <sphereGeometry args={[0.07, 8, 8]} />
      <meshBasicMaterial color="#ff2d3d" toneMapped={false} />
    </mesh>
  );
}

/** A mast on a roof: antennas for the radio links, and the aviation light at the top. */
function Mast({ y, h = 1, x = 0, z = 0, look }) {
  return (
    <group position={[x, y, z]}>
      <mesh position={[0, h / 2, 0]} material={plainMaterial("#c6ced9", { ...look, metal: 0.7, rough: 0.35 })}>
        <cylinderGeometry args={[0.025, 0.045, h, 6]} />
      </mesh>
      <Block args={[0.08, 0.26, 0.05]} position={[0.06, h * 0.55, 0]} color="#e7ebf0" look={look} />
      <Block args={[0.05, 0.22, 0.08]} position={[-0.05, h * 0.42, 0.04]} color="#e7ebf0" look={look} />
      <Beacon position={[0, h + 0.05, 0]} look={look} />
    </group>
  );
}

/** The plant on a roof: a penthouse and the cooling units. */
function RoofKit({ y, w, d, look, mast = true }) {
  const plant = look.day ? "#b9c3cf" : "#26334a";
  return (
    <group position={[0, y, 0]}>
      <Block args={[w * 0.45, 0.42, d * 0.4]} position={[-w * 0.12, 0.21, -d * 0.12]} color={plant} look={look} />
      <Block args={[0.32, 0.22, 0.32]} position={[w * 0.24, 0.11, d * 0.2]} color={look.day ? "#d4dbe4" : "#2b3a52"} look={look} />
      <Block args={[0.32, 0.22, 0.32]} position={[w * 0.24, 0.11, -d * 0.08]} color={look.day ? "#d4dbe4" : "#2b3a52"} look={look} />
      {mast && <Mast y={0.42} x={-w * 0.12} z={-d * 0.12} h={0.9} look={look} />}
    </group>
  );
}

/** Slim vertical fins around a footprint (a sun screen). */
function Fins({ fp, h, count, look, depth = 0.16 }) {
  const place = (m) => {
    if (!m) return;
    const o = new THREE.Object3D();
    const n = fp.length;
    for (let i = 0; i < count; i++) {
      const [x, z] = fp[Math.floor((i / count) * n)];
      o.position.set(x * 1.03, h / 2, z * 1.03);
      o.rotation.set(0, -Math.atan2(z, x), 0);
      o.updateMatrix();
      m.setMatrixAt(i, o.matrix);
    }
    m.instanceMatrix.needsUpdate = true;
  };
  return (
    <instancedMesh ref={place} args={[null, null, count]} material={plainMaterial(look.day ? "#f4f6f9" : "#22324a", { ...look, rough: 0.5, metal: 0.3 })} castShadow={!look.xray}>
      <boxGeometry args={[depth, h, 0.05]} />
    </instancedMesh>
  );
}

/** A flagpole with Qatar's flag lifting in the wind. */
function Flag({ position, h = 2.6, look }) {
  const cloth = useRef();
  useFrame(({ clock }) => {
    if (cloth.current) cloth.current.rotation.y = Math.sin(clock.elapsedTime * 1.8) * 0.12;
  });
  return (
    <group position={position}>
      <mesh position={[0, h / 2, 0]} material={plainMaterial("#dfe5ec", { ...look, metal: 0.8, rough: 0.3 })}>
        <cylinderGeometry args={[0.025, 0.035, h, 6]} />
      </mesh>
      <group ref={cloth} position={[0, h - 0.28, 0]}>
        <mesh position={[0.36, 0, 0]}>
          <planeGeometry args={[0.7, 0.28]} />
          <meshStandardMaterial key={look.xray ? "x" : "o"} map={qatarFlag()} side={THREE.DoubleSide} roughness={0.8} transparent={look.xray} opacity={look.xray ? 0.2 : 1} />
        </mesh>
      </group>
    </group>
  );
}

/** A row of columns and their entablature in front of a ministry. */
function Colonnade({ z, w, h, count, look }) {
  const stone = look.day ? "#f3ebdb" : "#2a2620";
  return (
    <group position={[0, 0, z]}>
      {Array.from({ length: count }, (_, i) => (
        <mesh key={i} position={[-w / 2 + (i + 0.5) * (w / count), h / 2, 0]} material={plainMaterial(stone, { ...look, rough: 0.8, metal: 0 })} castShadow={!look.xray}>
          <cylinderGeometry args={[0.09, 0.11, h, 10]} />
        </mesh>
      ))}
      <Block args={[w + 0.3, 0.22, 0.5]} position={[0, h + 0.11, -0.15]} color={stone} look={look} rough={0.8} metal={0} />
    </group>
  );
}

// ---------- the client buildings ----------

const F = {
  ooredooPodium: ellipse(2.3, 2.3, 48),
  ooredooShaft: ellipse(1.8, 1.8, 48),
  qePodium: rect(4.4, 4.2),
  qeShaft: chamfer(3.4, 3.4, 0.55),
  qeUpper: chamfer(2.7, 2.7, 0.45),
  qiibA: rounded(3, 3, 0.25),
  qiibB: rounded(2.55, 2.55, 0.22),
  qiibC: rounded(2.1, 2.1, 0.18),
  dukhan: rounded(2.6, 2.6, 0.32, 3),
  total: ellipse(1.55, 1.3, 44),
  hotelPodium: rect(5, 3.6),
  hotelSlab: rounded(3.8, 2, 0.5),
  bein: rect(3.2, 3.2),
  craBase: rect(4.2, 3),
  craTop: rect(3.4, 2.2),
  moiCentre: rect(3, 4),
  moiWingL: shift(rect(1.6, 3.4), -2.25, 0),
  moiWingR: shift(rect(1.6, 3.4), 2.25, 0),
  mofa: rect(5, 3.4),
  mofaTop: rect(3.8, 2.4),
  diwan: rect(5.4, 4.2),
};

function Ooredoo({ look, glow }) {
  return (
    <group>
      <Part fp={F.ooredooPodium} h={0.8} style="glass-dark" smooth look={look} />
      <Slab fp={F.ooredooPodium} scale={1.03} y={0.8} h={0.1} look={look} />
      <Part fp={F.ooredooShaft} y0={0.9} h={8.5} top={0.88} style="glass-silver" smooth look={look} />
      <mesh position={[0, 9.53, 0]}>
        <cylinderGeometry args={[1.6, 1.6, 0.26, 48, 1, true]} />
        <meshStandardMaterial key={look.xray ? "x" : "o"} color="#d6001c" emissive="#ff1f3d" emissiveIntensity={look.day ? 0.25 : 1.3} side={THREE.DoubleSide} transparent={look.xray} opacity={look.xray ? 0.2 : 1} />
      </mesh>
      <mesh position={[0, 10.81, 0]}>
        <coneGeometry args={[1.5, 2.3, 48, 1, true]} />
        <meshStandardMaterial color="#9fdcff" emissive="#46d7ff" emissiveIntensity={look.xray ? 0.2 : glow} transparent opacity={look.xray ? 0.15 : 0.55} side={THREE.DoubleSide} metalness={0.3} roughness={0.15} />
      </mesh>
      <Mast y={11.9} h={1.2} look={look} />
    </group>
  );
}

function QatarEnergy({ look }) {
  return (
    <group>
      <Part fp={F.qePodium} h={0.9} style="stone-light" look={look} />
      <Slab fp={F.qePodium} scale={1.02} y={0.9} look={look} />
      <Part fp={F.qeShaft} y0={0.98} h={6.12} style="glass-blue" look={look} />
      <Slab fp={F.qeShaft} scale={1.035} y={7.1} look={look} />
      <Part fp={F.qeUpper} y0={7.18} h={1.42} style="glass-blue" look={look} />
      <Slab fp={F.qeUpper} scale={1.04} y={8.6} look={look} />
      {[
        [-1.1, -1.1],
        [1.1, -1.1],
        [1.1, 1.1],
        [-1.1, 1.1],
      ].map(([x, z]) => (
        <Block key={`${x}:${z}`} args={[0.12, 0.9, 0.12]} position={[x, 9.13, z]} color={look.day ? "#f4f6f9" : "#22324a"} look={look} />
      ))}
      <Block args={[2.35, 0.1, 2.35]} position={[0, 9.62, 0]} color={look.day ? "#f4f6f9" : "#22324a"} look={look} />
      <RoofKit y={8.68} w={2.1} d={2.1} look={look} />
    </group>
  );
}

function Qiib({ look }) {
  return (
    <group>
      <Part fp={F.qiibA} h={3.2} style="glass-bronze" look={look} />
      <Slab fp={F.qiibA} scale={1.03} y={3.2} look={look} color="#efe4d2" />
      <Part fp={F.qiibB} y0={3.28} h={2.4} style="glass-bronze" look={look} />
      <Slab fp={F.qiibB} scale={1.03} y={5.68} look={look} color="#efe4d2" />
      <Part fp={F.qiibC} y0={5.76} h={1.7} style="glass-bronze" look={look} />
      <mesh position={[0, 7.46 + 0.65, 0]} rotation-y={Math.PI / 4} castShadow={!look.xray}>
        <coneGeometry args={[1.47, 1.3, 4]} />
        <meshStandardMaterial key={look.xray ? "x" : "o"} color={look.day ? "#e2c48e" : "#3a2c18"} emissive="#ffcf7a" emissiveIntensity={look.day ? 0.05 : 0.55} metalness={0.6} roughness={0.25} transparent={look.xray} opacity={look.xray ? 0.2 : 1} />
      </mesh>
      <Mast y={8.7} h={0.7} look={look} />
    </group>
  );
}

const TWIST = 14;
function Dukhan({ look }) {
  const h = 6.3 / TWIST;
  return (
    <group>
      {Array.from({ length: TWIST }, (_, i) => (
        <Part key={i} fp={F.dukhan} y0={i * h} h={h} rotate={i * 0.075} style="glass-teal" look={look} />
      ))}
      <Mast y={6.3} h={0.9} look={look} />
    </group>
  );
}

function Total({ look }) {
  return (
    <group>
      <Part fp={F.total} h={6.9} style="glass-silver" smooth look={look} />
      <Fins fp={F.total} h={6.9} count={26} look={look} />
      <Slab fp={F.total} scale={1.05} y={6.9} h={0.1} look={look} />
      <RoofKit y={7} w={1.7} d={1.4} look={look} />
    </group>
  );
}

function Hotel({ look }) {
  return (
    <group>
      <Part fp={F.hotelPodium} h={1} style="stone-light" look={look} />
      <mesh position={[0.95, 1.012, 1.05]} rotation-x={-Math.PI / 2}>
        <planeGeometry args={[1.8, 0.9]} />
        <meshStandardMaterial key={look.xray ? "x" : "o"} color="#38bdf8" emissive="#0ea5e9" emissiveIntensity={look.day ? 0.15 : 0.6} roughness={0.1} metalness={0.2} transparent={look.xray} opacity={look.xray ? 0.2 : 1} />
      </mesh>
      <Part fp={F.hotelSlab} y0={1} h={5.2} style="ribbon" look={look} />
      <Slab fp={F.hotelSlab} scale={1.03} y={6.2} look={look} />
      <mesh position={[0, 6.28 + 0.9, -1.55]}>
        <cylinderGeometry args={[2, 2, 1.8, 28, 1, true, -0.72, 1.44]} />
        <meshStandardMaterial key={look.xray ? "x" : "o"} color={look.day ? "#f7f9fc" : "#2a3550"} emissive="#e3b664" emissiveIntensity={look.day ? 0 : 0.6} side={THREE.DoubleSide} roughness={0.4} transparent={look.xray} opacity={look.xray ? 0.2 : 1} />
      </mesh>
    </group>
  );
}

function MediaWall({ look }) {
  const tex = useMemo(() => {
    const t = signTexture("media").clone();
    t.needsUpdate = true;
    t.wrapS = THREE.RepeatWrapping;
    return t;
  }, []);
  useEffect(() => () => tex.dispose(), [tex]);
  useFrame((_, dt) => {
    tex.offset.x = (tex.offset.x + dt * 0.04) % 1;
  });
  return (
    <mesh position={[0.1, 2.9, 1.615]}>
      <planeGeometry args={[2.6, 2.4]} />
      <meshStandardMaterial key={look.xray ? "x" : "o"} map={tex} emissiveMap={tex} emissive="#ffffff" emissiveIntensity={look.day ? 0.55 : 1.4} toneMapped={look.day} transparent={look.xray} opacity={look.xray ? 0.2 : 1} />
    </mesh>
  );
}

function Dish({ position, r, tilt, look }) {
  return (
    <group position={position} rotation={[-tilt, 0.7, 0]}>
      <mesh material={plainMaterial(look.day ? "#eef2f7" : "#33415a", { ...look, metal: 0.4, rough: 0.35 })}>
        <sphereGeometry args={[r, 20, 10, 0, Math.PI * 2, 0, Math.PI / 3.2]} />
      </mesh>
      <mesh position={[0, -r * 0.55, 0]} material={plainMaterial("#9aa6b6", { ...look, metal: 0.6, rough: 0.4 })}>
        <cylinderGeometry args={[0.03, 0.05, r * 1.1, 6]} />
      </mesh>
    </group>
  );
}

function Bein({ look }) {
  return (
    <group>
      <Part fp={F.bein} h={5.3} style="glass-dark" look={look} />
      <MediaWall look={look} />
      <Slab fp={F.bein} scale={1.03} y={5.3} look={look} />
      <Dish position={[0.7, 5.75, 0.5]} r={0.62} tilt={0.9} look={look} />
      <Dish position={[-0.8, 5.6, 0.7]} r={0.42} tilt={1} look={look} />
      <Dish position={[-0.4, 5.55, -0.8]} r={0.34} tilt={0.8} look={look} />
      <Mast y={5.38} x={1.1} z={-1.1} h={1.1} look={look} />
    </group>
  );
}

function Cra({ look }) {
  return (
    <group>
      <Part fp={F.craBase} h={3.6} style="stone" look={look} />
      <Slab fp={F.craBase} scale={1.03} y={3.6} look={look} color="#f4ead6" />
      <Part fp={F.craTop} y0={3.68} h={0.72} style="glass-blue" look={look} />
      <Flag position={[-1.7, 0, 2.05]} look={look} />
    </group>
  );
}

function Moi({ look }) {
  return (
    <group>
      <Part fp={F.moiCentre} h={5.4} style="stone" look={look} />
      <Part fp={F.moiWingL} h={4} style="stone" look={look} />
      <Part fp={F.moiWingR} h={4} style="stone" look={look} />
      <Slab fp={F.moiCentre} scale={1.03} y={5.4} look={look} color="#f4ead6" />
      <Colonnade z={2.3} w={2.8} h={2.4} count={6} look={look} />
      <Flag position={[2.7, 0, 2.6]} look={look} />
      <RoofKit y={5.48} w={2.4} d={3} look={look} mast={false} />
    </group>
  );
}

function Mofa({ look }) {
  return (
    <group>
      <Part fp={F.mofa} h={3.8} style="stone-arch" look={look} />
      <Slab fp={F.mofa} scale={1.03} y={3.8} look={look} color="#f6eedd" />
      <Part fp={F.mofaTop} y0={3.88} h={0.55} style="glass-silver" look={look} />
      <Flag position={[-2.3, 0, 2.15]} look={look} />
    </group>
  );
}

const GOLD = "#e3b664";
function Diwan({ look, domeGlow }) {
  const stone = look.day ? "#eadcc1" : "#2c261d";
  return (
    <group>
      <mesh position={[0, 0.012, 0.4]} rotation-x={-Math.PI / 2} receiveShadow>
        <planeGeometry args={[7.6, 6.6]} />
        <meshStandardMaterial key={look.xray ? "x" : "o"} color={look.day ? "#8bc48a" : "#173326"} roughness={1} transparent={look.xray} opacity={look.xray ? 0.2 : 1} />
      </mesh>
      <Part fp={F.diwan} h={1.9} style="stone-arch" look={look} />
      {[
        [-2.55, -1.95],
        [2.55, -1.95],
        [2.55, 1.95],
        [-2.55, 1.95],
      ].map(([x, z]) => (
        <group key={`${x}:${z}`} position={[x, 0, z]}>
          <Block args={[0.62, 2.6, 0.62]} position={[0, 1.3, 0]} color={stone} look={look} rough={0.85} metal={0} />
          <mesh position={[0, 2.6, 0]}>
            <sphereGeometry args={[0.3, 16, 8, 0, Math.PI * 2, 0, Math.PI / 2]} />
            <meshStandardMaterial key={look.xray ? "x" : "o"} color={GOLD} emissive={GOLD} emissiveIntensity={look.xray ? 0.05 : domeGlow * 0.6} metalness={0.8} roughness={0.25} transparent={look.xray} opacity={look.xray ? 0.2 : 1} />
          </mesh>
        </group>
      ))}
      <mesh position={[0, 2.15, 0]} castShadow={!look.xray}>
        <cylinderGeometry args={[1.15, 1.15, 0.5, 32]} />
        <meshStandardMaterial key={look.xray ? "x" : "o"} color={stone} roughness={0.85} transparent={look.xray} opacity={look.xray ? 0.2 : 1} />
      </mesh>
      <mesh position={[0, 2.4, 0]} castShadow={!look.xray}>
        <sphereGeometry args={[1.25, 32, 16, 0, Math.PI * 2, 0, Math.PI / 2]} />
        <meshStandardMaterial key={look.xray ? "x" : "o"} color={GOLD} emissive={GOLD} emissiveIntensity={look.xray ? 0.1 : domeGlow} metalness={0.8} roughness={0.25} transparent={look.xray} opacity={look.xray ? 0.2 : 1} />
      </mesh>
      <mesh position={[0, 0.12, 2.95]}>
        <cylinderGeometry args={[0.55, 0.6, 0.24, 24]} />
        <meshStandardMaterial color={look.day ? "#f1e8d6" : "#2c261d"} roughness={0.8} />
      </mesh>
      <mesh position={[0, 0.25, 2.95]} rotation-x={-Math.PI / 2}>
        <circleGeometry args={[0.48, 24]} />
        <meshStandardMaterial color="#5ec8f2" emissive="#22a7e6" emissiveIntensity={look.day ? 0.2 : 0.8} roughness={0.1} />
      </mesh>
      <Flag position={[2.2, 0, 3.1]} h={3} look={look} />
    </group>
  );
}

/** How high a client building reaches (its crown or mast included): where its tag sits. */
export const BUILDING_TOP = { "B-OOREDOO": 13.2, "B-QE": 9.7, "B-QIIB": 9.4, "B-DUKHAN": 7.2, "B-TOTAL": 7.6, "B-AKH": 8.1, "B-BEIN": 6.6, "B-CRA": 4.5, "B-MOI": 5.6, "B-MOFA": 4.5, "B-DIWAN": 3.7, "B-DECC": 3.4 };

const RECIPE = { "B-OOREDOO": Ooredoo, "B-QE": QatarEnergy, "B-QIIB": Qiib, "B-DUKHAN": Dukhan, "B-TOTAL": Total, "B-AKH": Hotel, "B-BEIN": Bein, "B-CRA": Cra, "B-MOI": Moi, "B-MOFA": Mofa, "B-DIWAN": Diwan };

/** A client building as it stands in West Bay (null for the venue, drawn by the scene with its live canopy). */
export function ClientBuilding({ id, look, glow = 0.9, domeGlow = 0.55 }) {
  const Recipe = RECIPE[id];
  return Recipe ? <Recipe look={look} glow={glow} domeGlow={domeGlow} /> : null;
}

// ---------- the towers around the clients (context, not clickable) ----------

export const CONTEXT = [
  { x: -28.5, z: -20.5, w: 3, d: 3, h: 7.4, style: "glass-blue", kind: "tower" },
  { x: -24.2, z: -14.6, w: 2.6, d: 2.4, h: 5.6, style: "glass-silver", kind: "tower" },
  { x: -28.6, z: -13.4, w: 3.2, d: 2.2, h: 3.2, style: "ribbon", kind: "block" },
  { x: -14.2, z: -21, w: 2.8, d: 2.8, h: 6.4, style: "glass-teal", kind: "tower" },
  { x: -27, z: -7, w: 3, d: 2.6, h: 3, style: "stone-light", kind: "block" },
  { x: -14.4, z: -6.2, w: 2.4, d: 2.2, h: 4.2, style: "ribbon", kind: "block" },
  { x: -28.4, z: 0.6, w: 3.4, d: 3, h: 4.4, style: "glass-dark", kind: "tower" },
  { x: -23.6, z: -0.6, w: 2.4, d: 2, h: 2.6, style: "stone", kind: "block" },
  { x: -28, z: 13.6, w: 3, d: 2.4, h: 2.2, style: "stone-light", kind: "block" },
  { x: -3.4, z: 14.2, w: 3, d: 2.4, h: 3.4, style: "ribbon", kind: "block" },
  { x: 1.6, z: -7.8, w: 2.6, d: 2.4, h: 4.6, style: "glass-teal", kind: "tower" },
  { x: -7, z: -8.4, w: 2.2, d: 2, h: 3.6, style: "stone-light", kind: "block" },
  { x: -7.6, z: -20.6, w: 3, d: 3, h: 7.8, style: "glass-dark", kind: "tower" },
  { x: 3.6, z: -20.6, w: 3, d: 2.6, h: 6.2, style: "glass-blue", kind: "tower" },
  { x: 9.6, z: -20.2, w: 3, d: 3, h: 8.4, style: "glass-silver", kind: "tower" },
  { x: 10, z: -14, w: 2.6, d: 2.4, h: 5.2, style: "glass-blue", kind: "tower" },
  { x: 15.6, z: -21, w: 2.6, d: 2.6, h: 6, style: "glass-teal", kind: "tower" },
  { x: 11, z: 0.8, w: 3, d: 2.6, h: 5.8, style: "glass-dark", kind: "tower" },
  { x: 14.2, z: -0.2, w: 2.2, d: 2, h: 3.2, style: "ribbon", kind: "block" },
  { x: 9.2, z: 21, w: 3, d: 2.6, h: 2.8, style: "ribbon", kind: "block" },
  { x: -4, z: 21.6, w: 3.4, d: 2.6, h: 2.4, style: "stone-light", kind: "block" },
  { x: -20, z: 21.6, w: 4, d: 3, h: 2, style: "stone", kind: "block" },
  { x: -27.4, z: 21, w: 3, d: 3, h: 3.4, style: "ribbon", kind: "block" },
];

function ContextBuilding({ b, look }) {
  const fp = useMemo(() => (b.kind === "tower" ? chamfer(b.w, b.d, Math.min(b.w, b.d) * 0.12) : rect(b.w, b.d)), [b]);
  const podium = useMemo(() => rect(b.w + 0.6, b.d + 0.6), [b]);
  const upper = useMemo(() => grow(fp, 0.78), [fp]);
  const tower = b.kind === "tower";
  const shaftH = tower && b.h > 5 ? b.h - 0.6 - 0.9 : tower ? b.h - 0.6 : b.h;
  return (
    <group position={[b.x, 0, b.z]}>
      {tower && <Part fp={podium} h={0.6} style="stone-light" look={look} />}
      <Part fp={fp} y0={tower ? 0.6 : 0} h={shaftH} style={b.style} look={look} />
      {tower && b.h > 5 && <Part fp={upper} y0={b.h - 0.9} h={0.9} style={b.style} look={look} />}
      <Slab fp={tower && b.h > 5 ? upper : fp} scale={1.03} y={b.h} h={0.07} look={look} />
      <RoofKit y={b.h + 0.07} w={b.w * (tower && b.h > 5 ? 0.78 : 1)} d={b.d * (tower && b.h > 5 ? 0.78 : 1)} look={look} mast={tower && b.h > 6} />
    </group>
  );
}

/** The city around the clients: towers and low blocks that are not QNBN's to manage (they take no clicks). */
export function ContextCity({ look }) {
  const inert = (g) =>
    g?.traverse((o) => {
      o.raycast = () => null;
    });
  return (
    <group ref={inert}>
      {CONTEXT.map((b) => (
        <ContextBuilding key={`${b.x}:${b.z}`} b={b} look={look} />
      ))}
    </group>
  );
}
