// The service yard beside the hospital: the medical gas compound with the oxygen VIE tank (its level gauge is live),
// its frosted vaporisers and the cylinder reserve; the medical air plant (MA-1 and MA-2 with their receivers and dryer);
// the energy centre with its chillers and standby generators; and MRI-1's chiller CH-MRI-1 beside the imaging wing.
import { useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";
import { Batch, FONT, GEO, MAT, STATUS, hdr, makeBins, useCanvasTexture } from "./kit.jsx";
import { YARD } from "./layout.js";

const [OX, , OZ] = YARD.o2;
const [AX, , AZ] = YARD.air;
const [EX, , EZ] = YARD.energy;
const [CX, , CZ] = YARD.chiller;
export const TANK = { r: 1.65, y0: 1.6, h: 9.4 };

export function buildYard() {
  const b = makeBins();
  // Medical gas compound: pad, fence, the VIE tank's legs and domes, vaporisers, the cylinder manifold shelter.
  b.slab([OX + 3, 0.1, OZ + 1], [20, 0.2, 18], "#aab2bb");
  for (let x = OX - 7; x <= OX + 13; x += 2.5) for (const z of [OZ - 8, OZ + 10]) b.steel([x, 1.2, z], [0.08, 2.4, 0.08], "#9aa6b2");
  for (let z = OZ - 8; z <= OZ + 10; z += 2.5) for (const x of [OX - 7, OX + 13]) b.steel([x, 1.2, z], [0.08, 2.4, 0.08], "#9aa6b2");
  b.glass([OX + 3, 1.2, OZ - 8], [20, 2.4, 0.04]);
  b.glass([OX + 3, 1.2, OZ + 10], [20, 2.4, 0.04]);
  b.glass([OX - 7, 1.2, OZ + 1], [0.04, 2.4, 18]);
  b.glass([OX + 13, 1.2, OZ + 1], [0.04, 2.4, 18]);
  for (const [dx, dz] of [
    [-1, -1],
    [1, -1],
    [-1, 1],
    [1, 1],
  ])
    b.steel([OX + dx * 1.05, TANK.y0 / 2 + 0.1, OZ + dz * 1.05], [0.28, TANK.y0, 0.28], "#b9c3cd");
  for (const vz of [OZ - 3.2, OZ + 1.8]) {
    for (let k = 0; k < 4; k++) {
      const vx = OX + 6 + (k % 2) * 1.5;
      const z = vz + Math.floor(k / 2) * 1.5;
      b.steel([vx, 3.4, z], [0.95, 6.4, 0.12], "#e6eef3");
      b.steel([vx, 3.4, z], [0.12, 6.4, 0.95], "#e6eef3");
      b.satin([vx, 0.65, z], [1.1, 0.9, 1.1], "#f7fbfd");
    }
    b.steel([OX + 6.75, 6.75, vz + 0.75], [2.0, 0.18, 2.0], "#c9d1d9");
  }
  b.steelCyl([OX + 3, 0.6, OZ - 0.6], [0.24, 1.0, 0.24], "#d6dde4");
  b.steel([OX + 3.5, 0.45, OZ - 0.6], [5.0, 0.16, 0.16], "#d6dde4");
  // The cylinder reserve manifold (2 × 12) under its shelter.
  b.wall([OX - 3.5, 2.6, OZ + 7.2], [6, 0.2, 3.2], "#eef1f4");
  for (const x of [OX - 6.3, OX - 0.7]) b.steel([x, 1.25, OZ + 7.2], [0.14, 2.5, 0.14], "#b9c3cd");
  // Pipes from the compound to the building, along the ground and up the end wall.
  b.steel([(OX - 6 + 44.6) / 2, 0.5, OZ - 6.4], [OX - 6 - 44.6, 0.18, 0.18], "#f4f6f8");
  b.steel([44.62, 2.6, OZ - 6.4], [0.18, 4.2, 0.18], "#f4f6f8");

  // The medical air plant: a shelter over MA-1 and MA-2, their receivers and the desiccant dryer.
  b.slab([AX, 0.1, AZ], [16, 0.2, 12], "#aab2bb");
  // An open slatted roof, so the compressors read from above.
  for (let k = 0; k < 10; k++) b.paint([AX - 7 + k * 1.55, 4.6, AZ], [0.55, 0.22, 12], "#eef1f4");
  for (const z of [AZ - 5.9, AZ + 5.9]) b.wall([AX, 4.45, z], [16, 0.36, 0.3], "#eef1f4");
  b.paint([AX, 4.82, AZ + 6.0], [16, 0.25, 0.06], "#0d9488");
  for (const x of [AX - 7.6, AX, AX + 7.6]) for (const z of [AZ - 5.6, AZ + 5.6]) b.steel([x, 2.3, z], [0.24, 4.6, 0.24], "#c4cdd6");
  for (const [x, label] of [
    [AX - 4.2, "MA-1"],
    [AX + 0.4, "MA-2"],
  ]) {
    b.satin([x, 0.95, AZ - 0.6], [3.2, 1.5, 1.6], "#3f6d9a");
    b.steelCyl([x - 0.6, 1.2, AZ + 0.4], [0.6, 1.2, 0.6], "#cfd7df");
    b.dark([x + 1.1, 1.3, AZ + 0.21], [0.6, 0.5, 0.02], "#1d2733");
    void label;
  }
  for (const z of [AZ - 3.4, AZ + 2.4]) b.steelCyl([AX + 5.2, 1.85, z], [1.4, 3.3, 1.4], "#eef2f5");
  for (const x of [AX - 4.6, AX - 3.8]) b.steelCyl([x, 1.3, AZ + 3.6], [0.55, 2.4, 0.55], "#dfe5eb");
  b.steel([AX + 0.5, 2.9, AZ + 1.2], [10, 0.14, 0.14], "#9fd1ff");

  // The energy centre: a plant hall with chillers on the roof, generators and the diesel tank.
  b.wall([EX, 3.6, EZ], [40, 7.2, 22], "#e6eaee");
  for (let y = 1.2; y < 7; y += 0.6) b.dark([EX, y, EZ + 11.02], [36, 0.24, 0.04], "#8d99a6");
  b.paint([EX, 6.9, EZ + 11.05], [40, 0.35, 0.06], "#0d9488");
  for (let k = 0; k < 4; k++) {
    const x = EX - 15 + k * 10;
    b.satin([x, 8.4, EZ - 1], [7.2, 2.4, 3.2], "#e3e8ee");
    b.dark([x, 8.4, EZ + 0.62], [6.6, 1.6, 0.04], "#7d8a99");
  }
  for (let k = 0; k < 3; k++) {
    const x = EX - 14 + k * 14;
    b.satin([x, 1.5, EZ + 17.5], [11, 3.0, 2.6], "#4a5a6c");
    b.dark([x - 3, 1.5, EZ + 18.82], [3.6, 2.2, 0.04], "#2b3440");
    b.steelCyl([x + 4.2, 4.6, EZ + 17.5], [0.6, 3.6, 0.6], "#9aa6b2");
  }
  b.steelCyl([EX + 21, 1.6, EZ + 12], [2.8, 8, 2.8], "#e9edf2");

  // MRI-1's chiller CH-MRI-1, beside the imaging wing.
  b.slab([CX, 0.1, CZ], [3.4, 0.2, 6.4], "#aab2bb");
  b.satin([CX, 1.25, CZ], [2.4, 2.1, 5.2], "#e9eef3");
  for (let z = CZ - 2.4; z <= CZ + 2.4; z += 0.3) b.dark([CX + 1.21, 1.1, z], [0.02, 1.5, 0.12], "#9aa6b2");
  b.steel([(CX + 44.6) / 2 - 0.5, 1.6, CZ - 1.4], [CX - 44.6 - 1, 0.16, 0.16], "#2f6fd6");
  b.steel([(CX + 44.6) / 2 - 0.5, 1.9, CZ - 1.9], [CX - 44.6 - 1, 0.16, 0.16], "#d43c3c");
  // An oxygen tanker filling the VIE tank (it comes every 5 days), parked at the compound gate.
  b.satin([OX + 4, 1.5, OZ + 12.6], [2.5, 2.4, 2.4], "#f4f6f8");
  b.dark([OX + 4, 2.1, OZ + 13.83], [2.2, 0.8, 0.04], "#1d2836");
  b.steelCyl([OX - 1.6, 1.85, OZ + 12.6], [2.3, 8.4, 2.3], "#e9eef3", [0, 0, Math.PI / 2]);
  b.cyl([OX - 1.6, 1.85, OZ + 12.6], [2.36, 0.5, 2.36], "#1a5d9a", [0, 0, Math.PI / 2]);
  for (const x of [OX + 4.2, OX + 0.4, OX - 3.6, OX - 4.8]) for (const z of [OZ + 11.4, OZ + 13.8]) b.dark([x, 0.45, z], [0.9, 0.9, 0.35], "#22272e");
  b.steel([OX + 1.7, 0.9, OZ + 9.6], [0.12, 0.12, 4.6], "#2b3440");
  return b.bins;
}

const fanGeo = new THREE.CylinderGeometry(0.62, 0.62, 0.08, 20);

/** The yard's moving and live parts: the O2 tank's level and line, fans that run (or stop in alarm). */
export default function Yard({ assets }) {
  const level = useRef();
  const glowRef = useRef();
  const fans = useRef([]);
  const chillerFans = useRef([]);
  const o2 = assets?.["GAS-O2-VIE"];
  const mri = assets?.["MRI-1"];
  const fill = THREE.MathUtils.clamp((o2?.values?.level ?? 58) / 100, 0.02, 1);
  const label = useCanvasTexture(
    512,
    128,
    (g, w, h) => {
      g.fillStyle = "#1a5d9a";
      g.fillRect(0, 0, w, h);
      g.fillStyle = "#ffffff";
      g.font = `800 58px ${FONT}`;
      g.textBaseline = "middle";
      g.fillText("OXYGEN O₂", 24, h / 2 + 3);
      g.font = `700 50px ${FONT}`;
      g.textAlign = "right";
      g.direction = "rtl";
      g.fillText("أكسجين", w - 18, h / 2 + 6);
    },
    [],
  );
  const cylinders = useMemo(() => {
    const out = [];
    const shoulders = [];
    for (let k = 0; k < 24; k++) {
      const x = OX - 6.0 + (k % 12) * 0.46;
      const z = OZ + 6.6 + Math.floor(k / 12) * 1.0;
      out.push({ p: [x, 0.95, z], s: [0.26, 1.5, 0.26], c: "#22272e" });
      shoulders.push({ p: [x, 1.72, z], s: [0.27, 0.22, 0.27], c: "#f4f6f8" });
    }
    return { out, shoulders };
  }, []);
  useFrame(({ clock }, dt) => {
    const t = clock.elapsedTime;
    if (level.current) {
      level.current.scale.y += (fill * 7.2 - level.current.scale.y) * Math.min(1, dt * 1.5);
      level.current.position.y = TANK.y0 + 1.1 + level.current.scale.y / 2;
    }
    if (glowRef.current) {
      const st = o2?.status ?? "ok";
      glowRef.current.color.set(st === "alarm" ? STATUS.alarm : st === "warn" ? STATUS.warn : fill < 0.3 ? STATUS.warn : "#38f0a8").multiplyScalar(st === "ok" ? 1.6 : 1.4 + (Math.sin(t * 6) + 1) * 1.1);
    }
    fans.current.forEach((f, i) => f && (f.rotation.y += dt * (7 + (i % 3))));
    const stopped = mri?.status === "alarm";
    chillerFans.current.forEach((f) => f && (f.rotation.y += dt * (stopped ? 0 : 8)));
  });
  return (
    <group>
      {/* The VIE tank: vessel, domes, the level gauge and its label. */}
      <mesh position={[OX, TANK.y0 + TANK.h / 2, OZ]} castShadow receiveShadow>
        <cylinderGeometry args={[TANK.r, TANK.r, TANK.h, 40]} />
        <meshStandardMaterial color="#f5f7f9" roughness={0.28} metalness={0.12} />
      </mesh>
      {[TANK.y0 + TANK.h, TANK.y0].map((y, k) => (
        <mesh key={y} position={[OX, y, OZ]} scale={[TANK.r, 0.75, TANK.r]} rotation-x={k ? Math.PI : 0} castShadow>
          <sphereGeometry args={[1, 32, 12, 0, Math.PI * 2, 0, Math.PI / 2]} />
          <meshStandardMaterial color="#f5f7f9" roughness={0.28} metalness={0.12} />
        </mesh>
      ))}
      <mesh position={[OX + 0.62, TANK.y0 + 1.1 + 3.6, OZ + TANK.r - 0.02]}>
        <boxGeometry args={[0.5, 7.5, 0.1]} />
        <meshStandardMaterial color="#1c2733" roughness={0.4} />
      </mesh>
      {Array.from({ length: 9 }, (_, k) => (
        <mesh key={k} position={[OX + 0.95, TANK.y0 + 1.1 + k * 0.9, OZ + TANK.r + 0.01]}>
          <boxGeometry args={[0.18, 0.04, 0.04]} />
          <meshStandardMaterial color="#9aa6b2" />
        </mesh>
      ))}
      <mesh ref={level} position={[OX + 0.62, TANK.y0 + 1.1 + 2, OZ + TANK.r + 0.05]} scale={[1, 4, 1]}>
        <boxGeometry args={[0.34, 1, 0.04]} />
        <meshBasicMaterial ref={glowRef} toneMapped={false} />
      </mesh>
      {[TANK.y0 + 0.5, TANK.y0 + TANK.h - 0.5].map((y) => (
        <mesh key={y} position={[OX, y, OZ]}>
          <cylinderGeometry args={[TANK.r + 0.03, TANK.r + 0.03, 0.4, 40]} />
          <meshStandardMaterial color="#0d9488" roughness={0.4} />
        </mesh>
      ))}
      <mesh position={[OX - 0.55, TANK.y0 + 5.6, OZ + TANK.r + 0.03]}>
        <planeGeometry args={[2.0, 0.5]} />
        <meshBasicMaterial map={label} toneMapped={false} color={hdr("#ffffff", 1.1)} />
      </mesh>
      <Batch items={cylinders.out} geometry={GEO.cylLow} material={MAT.satin} cast />
      <Batch items={cylinders.shoulders} geometry={GEO.sphereLow} material={MAT.satin} />
      {/* Fans on the energy centre's chillers and on CH-MRI-1. */}
      {Array.from({ length: 12 }, (_, k) => (
        <mesh key={k} ref={(el) => (fans.current[k] = el)} geometry={fanGeo} position={[EX - 17.4 + Math.floor(k / 3) * 10 + (k % 3) * 2.4, 9.65, EZ - 1]}>
          <meshStandardMaterial color="#3a4655" roughness={0.6} />
        </mesh>
      ))}
      {[-1.6, 0, 1.6].map((dz, k) => (
        <group key={dz} position={[CX, 2.36, CZ + dz]}>
          <mesh geometry={GEO.cyl} scale={[1.3, 0.12, 1.3]}>
            <meshStandardMaterial color="#2b3440" roughness={0.6} />
          </mesh>
          <group ref={(el) => (chillerFans.current[k] = el)} position-y={0.08}>
            {[0, 1, 2].map((j) => (
              <mesh key={j} rotation-y={(j * Math.PI * 2) / 3} geometry={GEO.box} scale={[1.1, 0.02, 0.18]}>
                <meshStandardMaterial color="#9aa6b2" />
              </mesh>
            ))}
          </group>
        </group>
      ))}
      <mesh position={[CX + 1.23, 1.85, CZ + 1.4]} rotation-y={Math.PI / 2}>
        <planeGeometry args={[0.36, 0.22]} />
        <meshBasicMaterial color={hdr(mri?.status === "alarm" ? STATUS.alarm : STATUS.ok, 1.8)} toneMapped={false} />
      </mesh>
    </group>
  );
}
