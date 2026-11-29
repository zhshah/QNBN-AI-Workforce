// The facility layer of the live hotel in 3D: the energy yard (generator, diesel, substation), the central cooling plant,
// water tanks, scenic lifts, the solar car park with EV chargers, kitchen cold rooms, pool plant and air handling, and
// on top of it the AI: data streams from every sensor into the digital-twin brain, prediction beacons and an inspection drone.
import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { useFrame } from "@react-three/fiber";
import { Html, Line, RoundedBox, useCursor } from "@react-three/drei";
import * as THREE from "three";
import { FLOORS, TOWER, TOWER_TOP } from "./model.js";
import { AI_CORE, ASSET_SHORT, ASSET_STATUS, CARPARK, floorY, headline, LABEL_SHIFT, LIFT_CORE, PLACES, PLANT, SERVICE_ROAD, SEVERITY, YARD } from "./facilityModel.js";

const GOLD = "#d9b45b";
const labelClick = (action) => (e) => {
  e.stopPropagation();
  action();
};
const bright = (hex, k) => new THREE.Color(hex).multiplyScalar(k);
const statusColor = (status) => (ASSET_STATUS[status] ?? ASSET_STATUS.ok).color;

function Pickable({ select, children, ...props }) {
  const [hot, setHot] = useState(false);
  useCursor(hot);
  return (
    <group
      {...props}
      onPointerOver={(e) => {
        e.stopPropagation();
        setHot(true);
      }}
      onPointerOut={() => setHot(false)}
      onClick={(e) => {
        e.stopPropagation();
        select();
      }}
    >
      {children}
    </group>
  );
}

/** A pulsing ring on the ground round an asset that needs attention. */
function StatusRing({ status, radius = 1, y = 0.05 }) {
  const ref = useRef();
  const color = useMemo(() => bright(statusColor(status), 1.6), [status]);
  useFrame(({ clock }) => {
    if (!ref.current) return;
    const k = (clock.elapsedTime * (status === "alert" ? 1.1 : 0.6)) % 1;
    ref.current.scale.setScalar(1 + k * 0.6);
    ref.current.material.opacity = (1 - k) * 0.85;
  });
  if (!["alert", "watch", "opportunity"].includes(status)) return null;
  return (
    <mesh ref={ref} rotation-x={-Math.PI / 2} position-y={y}>
      <ringGeometry args={[radius, radius + 0.08, 48]} />
      <meshBasicMaterial color={color} transparent toneMapped={false} depthWrite={false} />
    </mesh>
  );
}

/** A vertical tank whose liquid level follows the sensor. */
function Tank({ radius, height, fill, liquid, status }) {
  const inner = useRef();
  const level = useRef(fill);
  const body = height - 0.12;
  useFrame((_, dt) => {
    level.current += (fill - level.current) * Math.min(1, dt * 1.2);
    const k = Math.max(0.02, level.current);
    inner.current.scale.y = k;
    inner.current.position.y = 0.06 + (body * k) / 2;
  });
  return (
    <group>
      <mesh ref={inner} position-y={height / 2}>
        <cylinderGeometry args={[radius * 0.93, radius * 0.93, body, 40]} />
        <meshStandardMaterial color={liquid} emissive={liquid} emissiveIntensity={0.45} roughness={0.2} />
      </mesh>
      <mesh position-y={height / 2} castShadow renderOrder={2}>
        <cylinderGeometry args={[radius, radius, height, 40, 1, true]} />
        <meshPhysicalMaterial color="#e8f1fb" transparent opacity={0.28} roughness={0.05} metalness={0.1} clearcoat={1} side={THREE.DoubleSide} depthWrite={false} />
      </mesh>
      {[0, 0.25, 0.5, 0.75, 1].map((k) => (
        <mesh key={k} position-y={0.02 + k * (height - 0.04)} rotation-x={Math.PI / 2}>
          <torusGeometry args={[radius + 0.01, k === 0 || k === 1 ? 0.045 : 0.012, 6, 40]} />
          <meshStandardMaterial color={k === 0 || k === 1 ? GOLD : "#ffffff"} metalness={0.8} roughness={0.25} />
        </mesh>
      ))}
      <StatusRing status={status} radius={radius + 0.25} />
    </group>
  );
}

function EnergyYard({ assets, select }) {
  const diesel = assets.diesel;
  const fill = diesel?.fill ?? 0.4;
  const led = useRef();
  useFrame(({ clock }) => {
    if (led.current) led.current.material.opacity = 0.55 + Math.sin(clock.elapsedTime * 3) * 0.45;
  });
  return (
    <group>
      <RoundedBox args={[8, 0.06, 5]} radius={0.03} position={[YARD.x, 0.03, YARD.z]} receiveShadow>
        <meshStandardMaterial color="#d3d9e1" roughness={1} />
      </RoundedBox>
      {[
        [YARD.x - 2, YARD.z - 0.6 + 1.25, 2.6, 0.06],
        [YARD.x - 2, YARD.z - 0.6 - 1.25, 2.6, 0.06],
        [YARD.x - 2 - 1.27, YARD.z - 0.6, 0.06, 2.56],
        [YARD.x - 2 + 1.27, YARD.z - 0.6, 0.06, 2.56],
      ].map(([x, z, w, d]) => (
        <mesh key={`${x}${z}`} position={[x, 0.18, z]} receiveShadow>
          <boxGeometry args={[w, 0.3, d]} />
          <meshStandardMaterial color="#c4ccd6" roughness={0.9} />
        </mesh>
      ))}
      <Pickable select={() => select("diesel")} position={[YARD.x - 2, 0.06, YARD.z - 0.6]}>
        <Tank radius={0.8} height={2.3} fill={fill} liquid={fill < 0.5 ? "#ffad33" : "#3ad68f"} status={diesel?.status} />
      </Pickable>
      <Pickable select={() => select("generator")} position={[YARD.x + 0.8, 0.06, YARD.z - 0.8]}>
        <RoundedBox args={[2.3, 1.15, 1.25]} radius={0.08} position-y={0.6} castShadow receiveShadow>
          <meshStandardMaterial color="#e3e9f0" roughness={0.4} metalness={0.3} />
        </RoundedBox>
        {[-0.7, -0.35, 0, 0.35, 0.7].map((x) => (
          <mesh key={x} position={[x, 0.62, 0.63]}>
            <boxGeometry args={[0.22, 0.7, 0.02]} />
            <meshStandardMaterial color="#5d6a7b" roughness={0.6} />
          </mesh>
        ))}
        <mesh position={[0.75, 1.5, -0.3]} castShadow>
          <cylinderGeometry args={[0.09, 0.09, 0.75, 12]} />
          <meshStandardMaterial color="#8c97a6" metalness={0.8} roughness={0.3} />
        </mesh>
        <mesh ref={led} position={[-0.95, 1.05, 0.64]}>
          <sphereGeometry args={[0.06, 12, 8]} />
          <meshBasicMaterial color={bright("#3ef0a0", 2.2)} toneMapped={false} transparent />
        </mesh>
        <StatusRing status={assets.generator?.status} radius={1.5} />
      </Pickable>
      <Pickable select={() => select("energy")} position={[YARD.x + 2.8, 0.06, YARD.z - 1]}>
        <RoundedBox args={[1.5, 1.0, 1.1]} radius={0.06} position-y={0.5} castShadow receiveShadow>
          <meshStandardMaterial color="#cfd8e3" roughness={0.5} metalness={0.2} />
        </RoundedBox>
        <mesh position={[0, 0.82, 0.56]}>
          <boxGeometry args={[1.5, 0.08, 0.02]} />
          <meshStandardMaterial color="#f2c230" roughness={0.6} />
        </mesh>
        <mesh position={[0.3, 0.45, 0.56]}>
          <planeGeometry args={[0.5, 0.32]} />
          <meshBasicMaterial color={bright("#39d7ff", 1.4)} toneMapped={false} />
        </mesh>
        {[-0.45, 0, 0.45].map((x) => (
          <mesh key={x} position={[x, 1.18, -0.2]}>
            <cylinderGeometry args={[0.06, 0.08, 0.36, 10]} />
            <meshStandardMaterial color="#a8724a" roughness={0.5} />
          </mesh>
        ))}
        <StatusRing status={assets.energy?.status} radius={1.05} />
      </Pickable>
    </group>
  );
}

function Chiller({ id, asset, select }) {
  const ref = useRef();
  const fan = useRef();
  const shaky = asset && ["alert", "watch"].includes(asset.status);
  const running = asset?.running !== false;
  useFrame(({ clock }, dt) => {
    if (ref.current) {
      const t = clock.elapsedTime;
      ref.current.position.x = shaky ? Math.sin(t * 61) * 0.018 : 0;
      ref.current.position.z = shaky ? Math.cos(t * 47) * 0.012 : 0;
    }
    if (fan.current && running) fan.current.rotation.y += dt * (4 + (asset?.load ?? 50) / 12);
  });
  const [x, , z] = PLACES[id];
  const led = statusColor(asset?.status ?? "ok");
  return (
    <Pickable select={() => select(id)} position={[x, 0.06, z]}>
      <group ref={ref}>
        <RoundedBox args={[1.3, 0.72, 1.0]} radius={0.06} position-y={0.4} castShadow receiveShadow>
          <meshStandardMaterial color="#edf1f6" roughness={0.38} metalness={0.25} />
        </RoundedBox>
        {[-0.22, 0.22].map((dz) => (
          <mesh key={dz} position={[0, 0.88, dz]} rotation-z={Math.PI / 2} castShadow>
            <cylinderGeometry args={[0.15, 0.15, 1.05, 16]} />
            <meshStandardMaterial color="#9aa7b7" metalness={0.75} roughness={0.28} />
          </mesh>
        ))}
        <group ref={fan} position={[0.42, 0.79, 0]}>
          {[0, 1, 2].map((i) => (
            <mesh key={i} rotation-y={(i * Math.PI * 2) / 3}>
              <boxGeometry args={[0.36, 0.015, 0.06]} />
              <meshStandardMaterial color="#59667a" />
            </mesh>
          ))}
        </group>
        <mesh position={[-0.42, 0.45, 0.51]}>
          <boxGeometry args={[0.3, 0.26, 0.02]} />
          <meshStandardMaterial color="#1d2b3f" roughness={0.4} />
        </mesh>
        <mesh position={[-0.42, 0.45, 0.525]}>
          <circleGeometry args={[0.055, 16]} />
          <meshBasicMaterial color={bright(running ? led : "#7b8798", 2)} toneMapped={false} />
        </mesh>
      </group>
      <StatusRing status={asset?.status} radius={0.95} />
    </Pickable>
  );
}

function CoolingTower({ x, z, fan, select }) {
  const blades = useRef();
  const puffs = useRef([]);
  useFrame(({ clock }, dt) => {
    if (blades.current) blades.current.rotation.y += dt * (2 + fan * 9);
    const t = clock.elapsedTime;
    puffs.current.forEach((p, i) => {
      if (!p) return;
      const k = (t * 0.22 + i / 3) % 1;
      p.position.set(Math.sin(i * 2.1 + t * 0.3) * 0.15, 1.55 + k * 1.6, Math.cos(i * 1.7) * 0.12);
      p.scale.setScalar(0.25 + k * 0.55);
      p.material.opacity = (1 - k) * 0.35 * (0.4 + fan);
    });
  });
  return (
    <Pickable select={select} position={[x, 0.06, z]}>
      <mesh position-y={0.62} castShadow receiveShadow>
        <cylinderGeometry args={[0.78, 0.95, 1.24, 28]} />
        <meshStandardMaterial color="#cdd7e2" roughness={0.6} metalness={0.15} />
      </mesh>
      <mesh position-y={1.28}>
        <cylinderGeometry args={[0.8, 0.8, 0.1, 28]} />
        <meshStandardMaterial color="#e9eef4" roughness={0.5} />
      </mesh>
      <mesh position-y={1.42}>
        <cylinderGeometry args={[0.62, 0.62, 0.26, 28, 1, true]} />
        <meshStandardMaterial color="#7f8da0" metalness={0.6} roughness={0.35} side={THREE.DoubleSide} />
      </mesh>
      <group ref={blades} position-y={1.36}>
        {[0, 1, 2, 3].map((i) => (
          <mesh key={i} rotation-y={(i * Math.PI) / 2}>
            <boxGeometry args={[1.1, 0.02, 0.14]} />
            <meshStandardMaterial color="#2c3a4e" />
          </mesh>
        ))}
      </group>
      {[0, 1, 2].map((i) => (
        <mesh key={i} ref={(el) => (puffs.current[i] = el)}>
          <sphereGeometry args={[0.5, 12, 10]} />
          <meshStandardMaterial color="#ffffff" transparent opacity={0.2} depthWrite={false} roughness={1} />
        </mesh>
      ))}
    </Pickable>
  );
}

function CentralPlant({ assets, select }) {
  const fan = assets.towers?.fan ?? 0.7;
  return (
    <group>
      <RoundedBox args={[6.6, 0.06, 6.2]} radius={0.03} position={[PLANT.x, 0.03, PLANT.z]} receiveShadow>
        <meshStandardMaterial color="#d8dee6" roughness={1} />
      </RoundedBox>
      {[
        ["#3d82d6", 0.55, 0.55],
        ["#d9823f", 0.85, 0.2],
      ].map(([color, y, dz]) => (
        <group key={color}>
          <mesh position={[PLANT.x, y, PLANT.z + dz]} rotation-z={Math.PI / 2}>
            <cylinderGeometry args={[0.07, 0.07, 5.2, 12]} />
            <meshStandardMaterial color={color} metalness={0.4} roughness={0.35} />
          </mesh>
          {[-1.2, 1.2].map((dx) => (
            <mesh key={dx} position={[PLANT.x + dx, y, PLANT.z + dz - 1.0]} rotation-x={Math.PI / 2}>
              <cylinderGeometry args={[0.07, 0.07, 2.0, 12]} />
              <meshStandardMaterial color={color} metalness={0.4} roughness={0.35} />
            </mesh>
          ))}
        </group>
      ))}
      {["chiller-1", "chiller-2", "chiller-3"].map((id) => (
        <Chiller key={id} id={id} asset={assets[id]} select={select} />
      ))}
      <CoolingTower x={PLANT.x - 1.2} z={PLANT.z - 1.7} fan={fan} select={() => select("towers")} />
      <CoolingTower x={PLANT.x + 1.2} z={PLANT.z - 1.7} fan={fan} select={() => select("towers")} />
    </group>
  );
}

/** Glass scenic lift core on the tower's corner; the cars travel to the floors the lift controller reports. */
function LiftCore({ cars, status, select }) {
  const height = TOWER_TOP - TOWER.podiumH + 0.25;
  const refs = useRef([]);
  const offsets = [
    [-0.2, -0.2],
    [0.2, -0.2],
    [-0.2, 0.2],
    [0.2, 0.2],
  ];
  useFrame((_, dt) => {
    refs.current.forEach((car, i) => {
      if (!car) return;
      const goal = floorY(cars?.[i]?.floor ?? 0);
      const dy = goal - car.position.y;
      car.position.y += Math.sign(dy) * Math.min(Math.abs(dy), dt * 1.4);
    });
  });
  const s = LIFT_CORE.size;
  return (
    <Pickable select={select} position={[LIFT_CORE.x, 0, LIFT_CORE.z]}>
      <mesh position-y={TOWER.podiumH + height / 2} renderOrder={2}>
        <boxGeometry args={[s, height, s]} />
        <meshPhysicalMaterial color="#cfe8ff" transparent opacity={0.2} roughness={0.04} metalness={0.2} clearcoat={1} depthWrite={false} />
      </mesh>
      {[
        [-s / 2, -s / 2],
        [s / 2, -s / 2],
        [-s / 2, s / 2],
        [s / 2, s / 2],
      ].map(([x, z]) => (
        <mesh key={`${x}${z}`} position={[x, TOWER.podiumH + height / 2, z]}>
          <boxGeometry args={[0.05, height, 0.05]} />
          <meshStandardMaterial color={GOLD} metalness={0.9} roughness={0.25} />
        </mesh>
      ))}
      <mesh position-y={TOWER.podiumH + height + 0.05}>
        <boxGeometry args={[s + 0.08, 0.1, s + 0.08]} />
        <meshStandardMaterial color={GOLD} metalness={0.9} roughness={0.25} />
      </mesh>
      {offsets.map(([x, z], i) => (
        <mesh key={i} ref={(el) => (refs.current[i] = el)} position={[x, floorY(0), z]}>
          <boxGeometry args={[0.3, 0.3, 0.3]} />
          <meshStandardMaterial color="#fff2c9" emissive={i === 2 && ["watch", "alert"].includes(status) ? "#ff8a2b" : "#ffc24a"} emissiveIntensity={1.6} toneMapped={false} />
        </mesh>
      ))}
    </Pickable>
  );
}

/** Wi-Fi coverage per floor: a glowing band round the tower; the congested floor pulses. */
function WifiBands({ bad, select }) {
  const mesh = useRef();
  const count = FLOORS.length * 4;
  const i8 = FLOORS.indexOf(8);
  const colors = useMemo(() => FLOORS.flatMap((f) => Array.from({ length: 4 }, () => bright(f === 8 && bad ? "#ff3b5c" : "#2fd38a", f === 8 && bad ? 2 : 1.1))), [bad]);
  useLayoutEffect(() => {
    const el = mesh.current;
    const dummy = new THREE.Object3D();
    const w = TOWER.w + 0.22;
    const d = TOWER.d + 0.22;
    FLOORS.forEach((f, i) => {
      const y = floorY(f) - TOWER.floorH / 2 + 0.03;
      const bars = [
        [TOWER.x, y, TOWER.z + d / 2, w, 0.035, 0.035],
        [TOWER.x, y, TOWER.z - d / 2, w, 0.035, 0.035],
        [TOWER.x - w / 2, y, TOWER.z, 0.035, 0.035, d],
        [TOWER.x + w / 2, y, TOWER.z, 0.035, 0.035, d],
      ];
      bars.forEach(([x, yy, z, sx, sy, sz], j) => {
        dummy.position.set(x, yy, z);
        dummy.scale.set(sx, sy, sz);
        dummy.updateMatrix();
        el.setMatrixAt(i * 4 + j, dummy.matrix);
        el.setColorAt(i * 4 + j, colors[i * 4 + j]);
      });
    });
    el.instanceMatrix.needsUpdate = true;
    el.instanceColor.needsUpdate = true;
    el.material.needsUpdate = true;
    el.computeBoundingSphere();
  }, [colors]);
  const scratch = useMemo(() => new THREE.Color(), []);
  useFrame(({ clock }) => {
    const el = mesh.current;
    if (!bad || !el?.instanceColor) return;
    const k = 0.35 + (Math.sin(clock.elapsedTime * 5) + 1) * 0.5;
    for (let j = 0; j < 4; j++) el.setColorAt(i8 * 4 + j, scratch.copy(colors[i8 * 4 + j]).multiplyScalar(k));
    el.instanceColor.needsUpdate = true;
  });
  return (
    <instancedMesh
      ref={mesh}
      args={[null, null, count]}
      onClick={(e) => {
        e.stopPropagation();
        select();
      }}
    >
      <boxGeometry args={[1, 1, 1]} />
      <meshBasicMaterial toneMapped={false} transparent opacity={0.85} />
    </instancedMesh>
  );
}

function SolarCarPark({ solar, ev, select }) {
  const panels = useRef([]);
  const rings = useRef([]);
  const kw = solar?.metrics?.[0]?.value ?? 0;
  const inUse = ev?.inUse ?? 2;
  useFrame(({ clock }) => {
    const t = clock.elapsedTime;
    panels.current.forEach((p, i) => {
      if (p) p.material.emissiveIntensity = 0.06 + (kw / 185) * (0.22 + Math.sin(t * 1.4 + i) * 0.06);
    });
    rings.current.forEach((r, i) => {
      if (!r) return;
      const on = i < inUse;
      r.scale.setScalar(on ? 1 + ((t * 0.8 + i * 0.2) % 1) * 0.35 : 1);
      r.material.opacity = on ? 0.9 - ((t * 0.8 + i * 0.2) % 1) * 0.6 : 0.35;
    });
  });
  const { x, z, w, d } = CARPARK;
  return (
    <group>
      <RoundedBox args={[w, 0.05, d]} radius={0.03} position={[x, 0.03, z]} receiveShadow>
        <meshStandardMaterial color="#626e7f" roughness={0.95} />
      </RoundedBox>
      {Array.from({ length: 7 }, (_, i) => (
        <mesh key={i} position={[x - w / 2 + 0.4 + i * 0.86, 0.065, z - 0.1]}>
          <boxGeometry args={[0.04, 0.01, 1.6]} />
          <meshBasicMaterial color="#eef2f7" />
        </mesh>
      ))}
      <Pickable select={() => select("solar")}>
        {[-1.25, 1.15].map((dz, row) => (
          <group key={dz} position={[x, 0, z + dz]}>
            {[-2.3, 0, 2.3].map((dx) => (
              <mesh key={dx} position={[dx, 0.62, 0]} castShadow>
                <cylinderGeometry args={[0.045, 0.045, 1.24, 8]} />
                <meshStandardMaterial color="#c9d3e0" metalness={0.6} roughness={0.3} />
              </mesh>
            ))}
            <mesh ref={(el) => (panels.current[row] = el)} position-y={1.28} rotation-x={-0.22} castShadow receiveShadow>
              <boxGeometry args={[5.5, 0.06, 1.75]} />
              <meshPhysicalMaterial color="#163b78" emissive="#2a64d8" emissiveIntensity={0.1} metalness={0.65} roughness={0.16} clearcoat={1} clearcoatRoughness={0.05} />
            </mesh>
            <mesh position-y={1.32} rotation-x={-0.22}>
              <boxGeometry args={[5.56, 0.01, 0.03]} />
              <meshStandardMaterial color="#e6edf5" />
            </mesh>
          </group>
        ))}
        {[
          [x - 1.7, z - 1.25, "#f4f6f9"],
          [x + 0.6, z - 1.25, "#1b2633"],
          [x - 0.6, z + 1.15, "#c9a24f"],
          [x + 1.8, z + 1.15, "#7d8a9c"],
        ].map(([cx, cz, color]) => (
          <group key={`${cx}${cz}`} position={[cx, 0.05, cz]}>
            <RoundedBox args={[0.62, 0.26, 1.15]} radius={0.08} position-y={0.22}>
              <meshStandardMaterial color={color} metalness={0.4} roughness={0.3} />
            </RoundedBox>
            <RoundedBox args={[0.52, 0.2, 0.6]} radius={0.06} position={[0, 0.4, -0.05]}>
              <meshStandardMaterial color="#2b3c52" metalness={0.5} roughness={0.15} />
            </RoundedBox>
          </group>
        ))}
      </Pickable>
      <Pickable select={() => select("ev")}>
        {Array.from({ length: 6 }, (_, i) => (
          <group key={i} position={[x - 2.5 + i, 0.05, z + d / 2 - 0.3]}>
            <RoundedBox args={[0.2, 0.62, 0.14]} radius={0.03} position-y={0.31} castShadow>
              <meshStandardMaterial color="#ffffff" roughness={0.4} />
            </RoundedBox>
            <mesh ref={(el) => (rings.current[i] = el)} position={[0, 0.45, 0.075]}>
              <torusGeometry args={[0.06, 0.016, 8, 24]} />
              <meshBasicMaterial color={bright(i < inUse ? "#3ef0a0" : "#39d7ff", 2)} toneMapped={false} transparent />
            </mesh>
          </group>
        ))}
      </Pickable>
    </group>
  );
}

function SmallPlant({ assets, select }) {
  const fans = useRef([]);
  const beacon = useRef();
  useFrame(({ clock }, dt) => {
    fans.current.forEach((f) => f && (f.rotation.y += dt * 6));
    if (beacon.current) beacon.current.material.opacity = 0.35 + (Math.sin(clock.elapsedTime * 2.2) + 1) * 0.3;
  });
  const roof = assets["water-roof"];
  const reserve = assets["water-reserve"];
  const [rx, , rz] = PLACES["water-roof"];
  return (
    <group>
      {/* Kitchen cold rooms beside the podium */}
      <Pickable select={() => select("kitchen")} position={[PLACES.kitchen[0], 0, PLACES.kitchen[2]]}>
        <RoundedBox args={[1.6, 1.1, 1.4]} radius={0.06} position-y={0.55} castShadow receiveShadow>
          <meshStandardMaterial color="#f5f7fa" roughness={0.5} />
        </RoundedBox>
        <mesh position={[0.35, 0.45, 0.71]}>
          <boxGeometry args={[0.5, 0.8, 0.02]} />
          <meshStandardMaterial color="#9cc8ee" roughness={0.3} metalness={0.3} />
        </mesh>
        {[-0.4, 0.4].map((x, i) => (
          <group key={x} position={[x, 1.2, 0]}>
            <mesh>
              <boxGeometry args={[0.55, 0.2, 0.55]} />
              <meshStandardMaterial color="#b9c4d1" metalness={0.4} roughness={0.4} />
            </mesh>
            <group ref={(el) => (fans.current[i] = el)} position-y={0.11}>
              <mesh>
                <boxGeometry args={[0.42, 0.01, 0.06]} />
                <meshStandardMaterial color="#3a475a" />
              </mesh>
              <mesh rotation-y={Math.PI / 2}>
                <boxGeometry args={[0.42, 0.01, 0.06]} />
                <meshStandardMaterial color="#3a475a" />
              </mesh>
            </group>
          </group>
        ))}
        <StatusRing status={assets.kitchen?.status} radius={1.1} />
      </Pickable>
      {/* Air handling for the ballroom, on the podium roof */}
      <Pickable select={() => select("air")} position={[PLACES.air[0], TOWER.podiumH, PLACES.air[2]]}>
        <RoundedBox args={[1.4, 0.45, 0.95]} radius={0.05} position-y={0.23} castShadow>
          <meshStandardMaterial color="#dfe6ee" roughness={0.45} metalness={0.3} />
        </RoundedBox>
        {[-0.35, 0.35].map((x, i) => (
          <group key={x} ref={(el) => (fans.current[2 + i] = el)} position={[x, 0.47, 0]}>
            <mesh>
              <boxGeometry args={[0.5, 0.01, 0.07]} />
              <meshStandardMaterial color="#3a475a" />
            </mesh>
            <mesh rotation-y={Math.PI / 2}>
              <boxGeometry args={[0.5, 0.01, 0.07]} />
              <meshStandardMaterial color="#3a475a" />
            </mesh>
          </group>
        ))}
        <StatusRing status={assets.air?.status} radius={0.85} y={0.02} />
      </Pickable>
      {/* Fire and life-safety panel */}
      <Pickable select={() => select("fire")} position={[PLACES.fire[0], TOWER.podiumH, PLACES.fire[2]]}>
        <RoundedBox args={[0.5, 0.62, 0.32]} radius={0.04} position-y={0.31} castShadow>
          <meshStandardMaterial color="#c8242f" roughness={0.45} />
        </RoundedBox>
        <mesh ref={beacon} position-y={0.72}>
          <sphereGeometry args={[0.09, 14, 10]} />
          <meshBasicMaterial color={bright("#3ef0a0", 2)} toneMapped={false} transparent />
        </mesh>
      </Pickable>
      {/* Pool plant room and its sensor buoy */}
      <Pickable select={() => select("pool")} position={[PLACES.pool[0], 0, PLACES.pool[2]]}>
        <RoundedBox args={[1.0, 0.62, 0.8]} radius={0.05} position-y={0.31} castShadow>
          <meshStandardMaterial color="#f3f6fa" roughness={0.5} />
        </RoundedBox>
        <mesh position={[3.3, 0.15, -0.4]}>
          <sphereGeometry args={[0.09, 14, 10]} />
          <meshBasicMaterial color={bright("#39d7ff", 2.2)} toneMapped={false} />
        </mesh>
      </Pickable>
      {/* Water: the reserve tank in the plant yard and the roof tank on the crown */}
      <Pickable select={() => select("water-reserve")} position={[PLACES["water-reserve"][0], 0.02, PLACES["water-reserve"][2]]}>
        <Tank radius={1.1} height={1.8} fill={reserve?.fill ?? 0.75} liquid="#2e9bff" status={reserve?.status} />
      </Pickable>
      <Pickable select={() => select("water-roof")} position={[rx, TOWER_TOP + 0.58, rz]}>
        <Tank radius={0.42} height={0.78} fill={roof?.fill ?? 0.7} liquid="#2e9bff" status={roof?.status} />
      </Pickable>
    </group>
  );
}

/** The leak the AI suspects on riser R2: a drop on the tower's side at floor 14. */
function LeakMarker({ select }) {
  const ref = useRef();
  useFrame(({ clock }) => {
    if (!ref.current) return;
    const k = (clock.elapsedTime * 0.9) % 1;
    ref.current.children[1].scale.setScalar(1 + k * 2.2);
    ref.current.children[1].material.opacity = (1 - k) * 0.9;
  });
  return (
    <group ref={ref} position={[TOWER.x + TOWER.w / 2 + 0.14, floorY(14), TOWER.z - TOWER.d / 2 + 0.35]} onClick={(e) => (e.stopPropagation(), select())}>
      <mesh>
        <sphereGeometry args={[0.13, 16, 12]} />
        <meshBasicMaterial color={bright("#39a7ff", 2.4)} toneMapped={false} />
      </mesh>
      <mesh rotation-y={Math.PI / 2}>
        <ringGeometry args={[0.16, 0.2, 32]} />
        <meshBasicMaterial color={bright("#39a7ff", 2)} toneMapped={false} transparent side={THREE.DoubleSide} depthWrite={false} />
      </mesh>
    </group>
  );
}

/** The digital twin's brain: every sensor streams into it and every prediction comes out of it. */
function AICore({ busy, select, label }) {
  const shell = useRef();
  const heart = useRef();
  const ringA = useRef();
  const ringB = useRef();
  const group = useRef();
  useFrame(({ clock }, dt) => {
    const t = clock.elapsedTime;
    if (group.current) group.current.position.y = AI_CORE[1] + Math.sin(t * 0.9) * 0.18;
    if (shell.current) {
      shell.current.rotation.y += dt * 0.35;
      shell.current.rotation.x += dt * 0.12;
    }
    if (heart.current) heart.current.scale.setScalar(1 + Math.sin(t * (busy ? 7 : 2.4)) * (busy ? 0.12 : 0.06));
    if (ringA.current) ringA.current.rotation.z += dt * 0.8;
    if (ringB.current) ringB.current.rotation.x += dt * 0.6;
  });
  return (
    <group>
      <Line points={[[AI_CORE[0], 0.1, AI_CORE[2]], AI_CORE]} color="#39d7ff" lineWidth={1} dashed dashSize={0.25} gapSize={0.25} transparent opacity={0.35} />
      <group
        ref={group}
        position={AI_CORE}
        onClick={(e) => {
          e.stopPropagation();
          select();
        }}
      >
        <mesh ref={shell}>
          <icosahedronGeometry args={[1.05, 1]} />
          <meshBasicMaterial color={bright("#39d7ff", 1.8)} wireframe toneMapped={false} transparent opacity={0.6} />
        </mesh>
        <mesh ref={heart}>
          <icosahedronGeometry args={[0.5, 3]} />
          <meshBasicMaterial color={bright(busy ? "#b48cff" : "#6fe3ff", 2.6)} toneMapped={false} />
        </mesh>
        <mesh ref={ringA} rotation-x={Math.PI / 2.4}>
          <torusGeometry args={[1.5, 0.022, 8, 80]} />
          <meshBasicMaterial color={bright(GOLD, 2)} toneMapped={false} />
        </mesh>
        <mesh ref={ringB} rotation-y={Math.PI / 3}>
          <torusGeometry args={[1.32, 0.016, 8, 80]} />
          <meshBasicMaterial color={bright("#39d7ff", 1.8)} toneMapped={false} />
        </mesh>
        {label && (
          <Html position={[0, 1.95, 0]} center zIndexRange={[13, 0]}>
            <button type="button" className={`twin-core${busy ? " is-busy" : ""}`} onClick={labelClick(select)}>
              <b>AI · twin brain</b>
              <small>{label}</small>
            </button>
          </Html>
        )}
      </group>
    </group>
  );
}

/** Sensor data flowing from every asset into the AI core; the colour is the asset's health. */
function DataStreams({ assets, target = AI_CORE, speed = 0.32, perStream = 3, size = 0.07 }) {
  const curves = useMemo(
    () =>
      assets.map((a) => {
        const from = new THREE.Vector3(...PLACES[a.id]);
        const to = new THREE.Vector3(...target);
        const mid = from.clone().lerp(to, 0.5);
        mid.y += 2.5 + from.distanceTo(to) * 0.12;
        return { id: a.id, curve: new THREE.QuadraticBezierCurve3(from, mid, to), color: bright(statusColor(a.status), 2.4), line: statusColor(a.status) };
      }),
    [assets.map((a) => `${a.id}:${a.status}`).join(), target.join()],
  );
  const mesh = useRef();
  const count = curves.length * perStream;
  const dummy = useMemo(() => new THREE.Object3D(), []);
  const colored = useRef(null);
  useFrame(({ clock }) => {
    const el = mesh.current;
    if (!el) return;
    const t = clock.elapsedTime;
    curves.forEach((c, i) => {
      for (let j = 0; j < perStream; j++) {
        const k = (t * speed + j / perStream + i * 0.137) % 1;
        dummy.position.copy(c.curve.getPoint(k));
        dummy.scale.setScalar(0.6 + Math.sin(k * Math.PI) * 0.6);
        dummy.updateMatrix();
        el.setMatrixAt(i * perStream + j, dummy.matrix);
        if (colored.current !== curves) el.setColorAt(i * perStream + j, c.color);
      }
    });
    el.instanceMatrix.needsUpdate = true;
    if (colored.current !== curves && el.instanceColor) {
      el.instanceColor.needsUpdate = true;
      el.material.needsUpdate = true;
      colored.current = curves;
    }
  });
  return (
    <group>
      {curves.map((c) => (
        <Line key={c.id} points={c.curve.getPoints(32)} color={c.line} lineWidth={1.1} transparent opacity={0.28} />
      ))}
      <instancedMesh key={count} ref={mesh} args={[null, null, count]} frustumCulled={false}>
        <sphereGeometry args={[size, 10, 8]} />
        <meshBasicMaterial toneMapped={false} />
      </instancedMesh>
    </group>
  );
}

/** A prediction beacon over an asset: a column of light in the severity's colour. */
function Beacon({ insight, selected, select }) {
  const top = useRef();
  const [x, y, z] = PLACES[insight.assetId] ?? [0, 0, 0];
  const color = insight.state === "open" ? SEVERITY[insight.severity].color : insight.state === "in_progress" ? "#7d8cff" : "#2fd38a";
  useFrame(({ clock }, dt) => {
    if (!top.current) return;
    top.current.rotation.y += dt * 1.6;
    top.current.position.y = y + 3.3 + Math.sin(clock.elapsedTime * 2) * 0.12;
  });
  return (
    <group
      onClick={(e) => {
        e.stopPropagation();
        select();
      }}
    >
      <mesh position={[x, y + 1.6, z]}>
        <cylinderGeometry args={[selected ? 0.07 : 0.045, 0.045, 3.2, 8, 1, true]} />
        <meshBasicMaterial color={bright(color, 2.2)} toneMapped={false} transparent opacity={0.75} depthWrite={false} />
      </mesh>
      <mesh ref={top} position={[x, y + 3.3, z]}>
        <octahedronGeometry args={[selected ? 0.3 : 0.22, 0]} />
        <meshBasicMaterial color={bright(color, 2.6)} toneMapped={false} />
      </mesh>
    </group>
  );
}

/** The AI inspection drone: circles the campus, and flies to whatever asset or prediction is selected and scans it. */
function Drone({ target, label }) {
  const group = useRef();
  const rotors = useRef([]);
  const cone = useRef();
  const pos = useRef(new THREE.Vector3(10, 8, 6));
  const angle = useRef(0);
  const goal = useMemo(() => new THREE.Vector3(), []);
  useFrame(({ clock }, dt) => {
    const t = clock.elapsedTime;
    if (target) goal.set(target[0], target[1] + 2.6, target[2]);
    else {
      angle.current += dt * 0.16;
      goal.set(Math.cos(angle.current) * 15, 7.4 + Math.sin(t * 0.7) * 0.4, -1 + Math.sin(angle.current) * 10.5);
    }
    const before = pos.current.clone();
    pos.current.lerp(goal, Math.min(1, dt * (target ? 1.1 : 2)));
    if (group.current) {
      group.current.position.copy(pos.current);
      group.current.position.y += Math.sin(t * 3) * 0.06;
      const v = pos.current.clone().sub(before);
      if (v.lengthSq() > 1e-6) group.current.rotation.y = Math.atan2(v.x, v.z);
      group.current.rotation.z = THREE.MathUtils.clamp(-v.x * 3, -0.25, 0.25);
    }
    rotors.current.forEach((r) => r && (r.rotation.y += dt * 40));
    if (cone.current) {
      cone.current.visible = Boolean(target);
      cone.current.material.opacity = 0.1 + (Math.sin(t * 6) + 1) * 0.05;
    }
  });
  return (
    <group ref={group}>
      <RoundedBox args={[0.46, 0.12, 0.46]} radius={0.05}>
        <meshStandardMaterial color="#1c2a40" metalness={0.6} roughness={0.3} />
      </RoundedBox>
      {[
        [0.32, 0.32],
        [-0.32, 0.32],
        [0.32, -0.32],
        [-0.32, -0.32],
      ].map(([x, z], i) => (
        <group key={i} position={[x, 0.06, z]}>
          <mesh>
            <cylinderGeometry args={[0.025, 0.025, 0.08, 6]} />
            <meshStandardMaterial color="#1c2a40" />
          </mesh>
          <mesh ref={(el) => (rotors.current[i] = el)} position-y={0.05}>
            <boxGeometry args={[0.36, 0.008, 0.05]} />
            <meshStandardMaterial color="#c9d3e0" transparent opacity={0.7} />
          </mesh>
        </group>
      ))}
      <mesh position-y={-0.07}>
        <sphereGeometry args={[0.05, 12, 8]} />
        <meshBasicMaterial color={bright("#39d7ff", 2.6)} toneMapped={false} />
      </mesh>
      <mesh ref={cone} position-y={-1.25} visible={false}>
        <coneGeometry args={[0.95, 2.4, 32, 1, true]} />
        <meshBasicMaterial color={bright("#39d7ff", 1.6)} toneMapped={false} transparent opacity={0.15} side={THREE.DoubleSide} depthWrite={false} blending={THREE.AdditiveBlending} />
      </mesh>
      {label && (
        <Html position={[0, 0.55, 0]} center zIndexRange={[13, 0]} style={{ pointerEvents: "none" }}>
          <span className="twin-drone">{label}</span>
        </Html>
      )}
    </group>
  );
}

const roadCurve = new THREE.CatmullRomCurve3(SERVICE_ROAD.map(([x, z]) => new THREE.Vector3(x, 0, z)));

/** The service road to the energy yard (the fuel tanker comes this way). */
export function ServiceRoad() {
  const geometry = useMemo(() => {
    const positions = [];
    const indices = [];
    const samples = 60;
    for (let i = 0; i <= samples; i++) {
      const t = i / samples;
      const p = roadCurve.getPointAt(t);
      const tan = roadCurve.getTangentAt(t);
      const side = new THREE.Vector3(-tan.z, 0, tan.x).normalize().multiplyScalar(0.55);
      positions.push(p.x + side.x, 0.014, p.z + side.z, p.x - side.x, 0.014, p.z - side.z);
      if (i < samples) indices.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 1, i * 2 + 3, i * 2 + 2);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
    g.setIndex(indices);
    g.computeVertexNormals();
    return g;
  }, []);
  return (
    <mesh geometry={geometry} receiveShadow>
      <meshStandardMaterial color="#7a8596" roughness={0.95} side={THREE.DoubleSide} />
    </mesh>
  );
}

/** The fuel tanker of the diesel order: waits at the junction once ordered, then delivers and leaves. */
function Tanker({ mission }) {
  const ref = useRef();
  const hose = useRef();
  const [tag, setTag] = useState(null);
  useFrame((_, dt) => {
    const el = ref.current;
    if (!el) return;
    let t = null;
    let next = null;
    if (mission?.completedAt) {
      const s = (Date.now() - Date.parse(mission.completedAt)) / 1000;
      if (s < 40) [t, next] = [0.1 + 0.9 * THREE.MathUtils.smoothstep(s, 0, 40), "Fuel tanker · arriving"];
      else if (s < 150) [t, next] = [1, `Delivering 6,000 L · ${Math.round(((s - 40) / 110) * 100)}%`];
      else if (s < 200) [t, next] = [1 - THREE.MathUtils.smoothstep(s, 150, 200), "Fuel tanker · delivered"];
    } else if (mission) [t, next] = [0.1, "Fuel tanker · ordered"];
    el.visible = t != null;
    if (hose.current) hose.current.visible = t === 1;
    if (next !== tag) setTag(next);
    if (t == null) return;
    const u = THREE.MathUtils.clamp(t, 0, 0.999);
    const p = roadCurve.getPointAt(u);
    const tan = roadCurve.getTangentAt(u);
    el.position.lerp(new THREE.Vector3(p.x, 0, p.z), Math.min(1, dt * 6));
    el.rotation.y = Math.atan2(tan.x, tan.z);
  });
  return (
    <group>
      <group ref={ref} visible={false} position={[SERVICE_ROAD[0][0], 0, SERVICE_ROAD[0][1]]}>
        <RoundedBox args={[0.7, 0.62, 0.62]} radius={0.06} position={[0, 0.42, 0.95]} castShadow>
          <meshStandardMaterial color="#ffffff" roughness={0.35} metalness={0.2} />
        </RoundedBox>
        <mesh position={[0, 0.6, 1.27]}>
          <boxGeometry args={[0.6, 0.24, 0.02]} />
          <meshStandardMaterial color="#26384f" roughness={0.15} metalness={0.4} />
        </mesh>
        <mesh position={[0, 0.5, -0.2]} rotation-x={Math.PI / 2} castShadow>
          <cylinderGeometry args={[0.34, 0.34, 1.7, 20]} />
          <meshStandardMaterial color="#dfe5ec" metalness={0.85} roughness={0.2} />
        </mesh>
        <mesh position={[0, 0.5, -0.2]} rotation-x={Math.PI / 2}>
          <cylinderGeometry args={[0.345, 0.345, 0.12, 20]} />
          <meshStandardMaterial color="#f0a52b" />
        </mesh>
        {[-0.36, 0.36].flatMap((x) =>
          [0.95, 0.1, -0.7].map((z) => (
            <mesh key={`${x}${z}`} position={[x, 0.14, z]} rotation-z={Math.PI / 2}>
              <cylinderGeometry args={[0.13, 0.13, 0.08, 12]} />
              <meshStandardMaterial color="#1b1f26" roughness={0.8} />
            </mesh>
          )),
        )}
        {tag && (
          <Html position={[0, 1.35, 0]} center zIndexRange={[12, 0]} style={{ pointerEvents: "none" }}>
            <span className="twin-car tone-warn">{tag}</span>
          </Html>
        )}
      </group>
      <group ref={hose} visible={false}>
        <Line points={[[SERVICE_ROAD.at(-1)[0], 0.4, SERVICE_ROAD.at(-1)[1]], [SERVICE_ROAD.at(-1)[0] - 0.4, 0.3, YARD.z], [PLACES.diesel[0] + 0.6, 0.35, PLACES.diesel[2] + 0.5]]} color="#1b1f26" lineWidth={3} />
      </group>
    </group>
  );
}

/** A member of staff walking a route (an engineer on rounds, housekeeping with a cart). */
function Walker({ route, color, label, speed = 0.06, cart = false, phase = 0, select, selected }) {
  const ref = useRef();
  const legs = useRef([]);
  const curve = useMemo(() => new THREE.CatmullRomCurve3(route.map(([x, z]) => new THREE.Vector3(x, 0, z)), true), [route.flat().join()]);
  const at = useRef(phase);
  useFrame(({ clock }, dt) => {
    at.current = (at.current + dt * speed) % 1;
    const p = curve.getPointAt(at.current);
    const tan = curve.getTangentAt(at.current);
    if (ref.current) {
      ref.current.position.set(p.x, 0, p.z);
      ref.current.rotation.y = Math.atan2(tan.x, tan.z);
    }
    const swing = Math.sin(clock.elapsedTime * 9 + phase * 10) * 0.45;
    legs.current.forEach((l, i) => l && (l.rotation.x = i ? swing : -swing));
  });
  return (
    <group
      ref={ref}
      onClick={(e) => {
        e.stopPropagation();
        select?.();
      }}
    >
      {[-0.06, 0.06].map((x, i) => (
        <mesh key={x} ref={(el) => (legs.current[i] = el)} position={[x, 0.2, 0]}>
          <boxGeometry args={[0.07, 0.36, 0.08]} />
          <meshStandardMaterial color="#2b3647" />
        </mesh>
      ))}
      <mesh position-y={0.52} castShadow>
        <capsuleGeometry args={[0.12, 0.26, 4, 10]} />
        <meshStandardMaterial color={color} roughness={0.5} />
      </mesh>
      <mesh position-y={0.82}>
        <sphereGeometry args={[0.1, 14, 10]} />
        <meshStandardMaterial color="#c99b77" roughness={0.6} />
      </mesh>
      {cart && (
        <RoundedBox args={[0.42, 0.42, 0.62]} radius={0.04} position={[0, 0.3, 0.55]} castShadow>
          <meshStandardMaterial color="#ffffff" roughness={0.5} />
        </RoundedBox>
      )}
      {label && (
        <Html position={[0, 1.2, 0]} center zIndexRange={[12, 0]}>
          <button type="button" className={`twin-person${selected ? " is-selected" : ""}`} style={{ "--tone": color }} onClick={labelClick(() => select?.())}>
            {label}
          </button>
        </Html>
      )}
    </group>
  );
}

/** Energy flows for the energy view: from the solar canopy, the grid and the cooling plant into the tower. */
function EnergyFlows({ facility }) {
  const e = facility.energy;
  const into = [TOWER.x + 1, 4, TOWER.z + 1];
  const flows = useMemo(
    () => [
      { id: "solar", status: "ok", weight: e.solarKw },
      { id: "energy", status: "opportunity", weight: e.gridKw },
      { id: "chiller-2", status: "scheduled", weight: e.chillerKw },
    ],
    [Math.round(e.solarKw / 20), Math.round(e.gridKw / 50), Math.round(e.chillerKw / 50)],
  );
  return <DataStreams assets={flows} target={into} speed={0.22} perStream={6} size={0.1} />;
}

export const WALKERS = [
  { key: "duty_engineer", short: "duty engineer", color: "#ff8a2b", route: [[6.2, -5.9], [9.4, -5.0], [11.6, -4.6], [13.6, -4.7], [12.2, -5.0], [9.2, -5.6]], speed: 0.035 },
  { key: "housekeeping_supervisor", short: "housekeeping", color: "#8a6cf0", route: [[-6.4, 0.6], [-3.6, 0.7], [-1.0, 0.75], [1.2, 0.4], [-1.0, 0.55], [-3.8, 0.5]], speed: 0.03, cart: true },
  { key: "it_oncall", short: "IT on-call", color: "#1fb3d6", route: [[11.0, 0.4], [9.0, 0.8], [6.6, 0.4], [4.4, -1.2], [6.6, -0.2], [9.2, 0.2]], speed: 0.03 },
];

/** Everything the facility layer draws; what is labelled depends on the lens. */
export default function FacilityLayer({ facility, lens, selection, onSelect, team, workflows }) {
  const assets = useMemo(() => Object.fromEntries((facility?.assets ?? []).map((a) => [a.id, a])), [facility]);
  const select = (id) => onSelect({ kind: "asset", id });
  const iot = lens === "iot";
  const insights = facility?.insights ?? [];
  const dieselMission = insights.find((i) => i.id === "diesel-autonomy")?.mission ?? null;
  const leakOpen = insights.some((i) => i.id === "riser-leak" && i.state === "open");
  const wifiBad = assets.wifi && ["alert", "watch"].includes(assets.wifi.status);
  const selectedAsset = selection.kind === "asset" ? selection.id : selection.kind === "insight" ? insights.find((i) => i.id === selection.id)?.assetId : null;
  const scanning = selectedAsset && PLACES[selectedAsset] ? PLACES[selectedAsset] : null;
  const busy = workflows.some((w) => w.type === "facility_maintenance" && !["completed", "cancelled", "rejected"].includes(w.status));
  const contacts = Object.fromEntries((team?.contacts ?? []).map((c) => [c.key, c]));
  return (
    <group>
      <ServiceRoad />
      <EnergyYard assets={assets} select={select} />
      <CentralPlant assets={assets} select={select} />
      <SmallPlant assets={assets} select={select} />
      <SolarCarPark solar={assets.solar} ev={assets.ev} select={select} />
      <LiftCore cars={assets.lifts?.cars} status={assets.lifts?.status} select={() => select("lifts")} />
      <Tanker mission={dieselMission} />
      {WALKERS.map((w, i) => (
        <Walker
          key={w.key}
          route={w.route}
          color={w.color}
          speed={w.speed}
          cart={w.cart}
          phase={i * 0.31}
          label={lens !== "energy" && contacts[w.key] ? `${contacts[w.key].name.split(" ")[0]} · ${w.short}` : null}
          selected={selection.kind === "person" && selection.id === w.key}
          select={() => onSelect({ kind: "person", id: w.key })}
        />
      ))}
      <AICore busy={busy} select={() => onSelect({ kind: "ai" })} label={iot ? `${(facility?.sensors ?? 0).toLocaleString("en-US")} sensors · ${Math.round((facility?.readingsPerMinute ?? 0) / 1000)}K readings/min` : null} />
      <Drone target={iot || lens === "operations" ? scanning : null} label={iot && scanning ? `AI drone · scanning ${ASSET_SHORT[selectedAsset] ?? ""}` : null} />
      {iot && facility && (
        <>
          <WifiBands bad={wifiBad} select={() => select("wifi")} />
          <DataStreams assets={facility.assets} />
          {leakOpen && <LeakMarker select={() => onSelect({ kind: "insight", id: "riser-leak" })} />}
          {insights
            .filter((i) => i.state !== "resolved" && PLACES[i.assetId])
            .map((i) => (
              <Beacon key={i.id} insight={i} selected={selection.kind === "insight" && selection.id === i.id} select={() => onSelect({ kind: "insight", id: i.id })} />
            ))}
          {facility.assets.map((a) => (
            <Html key={a.id} position={PLACES[a.id]} center zIndexRange={[12, 0]}>
              <button
                type="button"
                className={`twin-asset is-${a.status}${selectedAsset === a.id ? " is-selected" : ""}`}
                style={{ "--tone": statusColor(a.status), ...(LABEL_SHIFT[a.id] ? { transform: `translate(${LABEL_SHIFT[a.id][0]}px, ${LABEL_SHIFT[a.id][1]}px)` } : {}) }}
                onClick={labelClick(() => select(a.id))}
              >
                <i />
                <b>{ASSET_SHORT[a.id]}</b>
                <span>{headline(a)}</span>
              </button>
            </Html>
          ))}
        </>
      )}
      {lens === "energy" && facility && <EnergyFlows facility={facility} />}
    </group>
  );
}
