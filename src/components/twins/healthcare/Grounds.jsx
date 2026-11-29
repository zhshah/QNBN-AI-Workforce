// The grounds of the campus, a crafted miniature on its plinth: lawns and paving, the reflecting pools along the garden
// front, date palms and flowering shrubs, the main road and the ambulance forecourt, and the car park under white
// shade sails as everywhere in Doha.
import { useMemo } from "react";
import { RoundedBox } from "@react-three/drei";
import * as THREE from "three";
import { Batch, GEO, MAT, makeBins } from "./kit.jsx";
import { PARK, PLINTH, POD, ROAD_Z } from "./layout.js";

const LAWN = "#8fbd72";
const PAVING = "#e2d8c8";
const ASPHALT = "#5d6671";

/** A road as a ribbon along a curve. */
export function ribbon(curve, width, y = 0.03, samples = 90) {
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
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  g.setIndex(indices);
  g.computeVertexNormals();
  return g;
}

const v3 = (pts) => pts.map(([x, z]) => new THREE.Vector3(x, 0, z));
export const ACCESS_ROAD = new THREE.CatmullRomCurve3(v3([[-82, 58], [-82, 40], [-80, 26], [-74, 16]]));
export const SERVICE_ROAD = new THREE.CatmullRomCurve3(v3([[118, 58], [118, 30], [112, 8], [100, -4], [84, -16]]));

// Date palms: where they stand (x, z, height).
const PALMS = [
  ...[-120, -106, -92, -70, -56, -42, -28, -14, 14, 28, 42, 70, 84, 98].map((x, i) => [x, 45.6, 8.5 + (i % 3) * 0.9]),
  [-66, -18, 9.2],
  [-74, -6, 10.2],
  [-92, 6, 9],
  [-96, 22, 8.4],
  [-64, 30, 9.6],
  [50, 34, 9],
  [-110, -30, 10],
  [-100, -44, 9],
  [-60, -40, 9.4],
  [-30, -30, 9],
  [0, -32, 10],
  [30, -30, 8.6],
];

// Rounded shade trees (ghaf and neem) and flowering shrubs.
const TREES = [
  [-118, 30], [-112, 16], [-104, -8], [-118, -20], [-84, -34], [-46, -26], [-16, -40], [16, -44], [44, -24], [104, 44], [110, 22],
  [-24, 40], [24, 40], [-36, 40], [-90, -48], [40, -46], [50, 24], [-104, 34], [-96, 46],
];

/** One palm frond: a drooping, tapering leaf with a fold along its rib (local +x outwards). */
const frondGeo = (() => {
  const seg = 14;
  const pos = [];
  const idx = [];
  for (let i = 0; i <= seg; i++) {
    const t = i / seg;
    const x = t * 3.4;
    const y = Math.sin(t * Math.PI * 0.9) * 0.9 - t * t * 1.6;
    const w = Math.sin(Math.min(1, t * 1.25) * Math.PI) * 0.42 + 0.03;
    pos.push(x, y - 0.06, -w, x, y + 0.05, 0, x, y - 0.06, w);
    if (i < seg) {
      const a = i * 3;
      idx.push(a, a + 3, a + 1, a + 1, a + 3, a + 4, a + 1, a + 4, a + 2, a + 2, a + 4, a + 5);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
})();
const trunkGeo = new THREE.CylinderGeometry(0.2, 0.3, 1, 9, 6).translate(0, 0.5, 0);
const crownGeo = new THREE.IcosahedronGeometry(1, 1);
const frondMat = new THREE.MeshStandardMaterial({ color: "#ffffff", roughness: 0.75, side: THREE.DoubleSide });
const trunkMat = new THREE.MeshStandardMaterial({ color: "#ffffff", roughness: 0.95 });
const leafMat = new THREE.MeshStandardMaterial({ color: "#ffffff", roughness: 0.9, flatShading: true });

function Palms({ low }) {
  const { trunks, fronds, dates } = useMemo(() => {
    const trunks = [];
    const fronds = [];
    const dates = [];
    PALMS.forEach(([x, z, h], i) => {
      const lean = ((i * 37) % 7) / 7 - 0.5;
      trunks.push({ p: [x, 0, z], s: [1, h, 1], r: [lean * 0.06, 0, lean * 0.05], c: i % 2 ? "#9a8264" : "#8a7458" });
      const n = low ? 9 : 13;
      for (let k = 0; k < n; k++) {
        const yaw = (k / n) * Math.PI * 2 + i;
        const pitch = (k % 3) * 0.12 - 0.05;
        const s = 0.85 + ((k * 13 + i) % 5) * 0.06;
        fronds.push({ p: [x + lean * 0.4, h - 0.1, z], s: [s, s, s], r: [0, yaw, pitch], c: ["#4f8f4a", "#5c9c50", "#467f44", "#6aa65a"][(k + i) % 4] });
      }
      for (let k = 0; k < 3; k++) {
        const a = (k / 3) * Math.PI * 2 + i * 0.7;
        dates.push({ p: [x + Math.cos(a) * 0.45, h - 0.75, z + Math.sin(a) * 0.45], s: [0.42, 0.62, 0.42], c: "#c98a2b" });
      }
    });
    return { trunks, fronds, dates };
  }, [low]);
  return (
    <group>
      <Batch items={trunks} geometry={trunkGeo} material={trunkMat} cast />
      <Batch items={fronds} geometry={frondGeo} material={frondMat} cast />
      <Batch items={dates} geometry={GEO.sphereLow} material={leafMat} />
    </group>
  );
}

function Trees() {
  const { trunks, crowns } = useMemo(() => {
    const trunks = [];
    const crowns = [];
    TREES.forEach(([x, z], i) => {
      const s = 2.4 + (i % 4) * 0.45;
      trunks.push({ p: [x, 0, z], s: [1.2, 2.6, 1.2], c: "#8a7458" });
      crowns.push({ p: [x, 2.6 + s * 0.7, z], s: [s, s * 0.78, s], r: [0, i, 0], c: ["#6aa86a", "#5f9d62", "#78b273", "#5a9658"][i % 4] });
    });
    return { trunks, crowns };
  }, []);
  return (
    <group>
      <Batch items={trunks} geometry={trunkGeo} material={trunkMat} cast />
      <Batch items={crowns} geometry={crownGeo} material={leafMat} cast />
    </group>
  );
}

/** A shade sail: a twisted square of fabric between four posts (two high corners, two low). */
const sailGeo = (() => {
  const n = 10;
  const g = new THREE.PlaneGeometry(1, 1, n, n).rotateX(-Math.PI / 2);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const u = p.getX(i) + 0.5;
    const v = p.getZ(i) + 0.5;
    const corner = (1 - u) * (1 - v) * 1 + u * v * 1 + u * (1 - v) * -1 + (1 - u) * v * -1;
    const sag = Math.sin(u * Math.PI) * Math.sin(v * Math.PI);
    p.setY(i, corner * 0.6 - sag * 0.25);
  }
  g.computeVertexNormals();
  return g;
})();
const sailMat = new THREE.MeshStandardMaterial({ color: "#ffffff", roughness: 0.85, side: THREE.DoubleSide });

/** The car park: asphalt, bay lines and sail posts (static boxes), the sails and the parked cars. */
export function buildCarPark() {
  const b = makeBins();
  const sails = [];
  const cars = [];
  const cabins = [];
  const { x0, x1, z0, z1 } = PARK;
  b.floor([(x0 + x1) / 2, 0.03, (z0 + z1) / 2], [x1 - x0, 0.03, z1 - z0], ASPHALT);
  const rows = [
    [z0 + 4, 1],
    [z0 + 9.6, -1],
    [z1 - 9.6, 1],
    [z1 - 4, -1],
  ];
  const palette = ["#f4f6f9", "#1b2633", "#c9ccd2", "#7d8a9c", "#f4f6f9", "#8a1538", "#d8b35a", "#2b4a7a", "#e9ecef", "#3c4450"];
  rows.forEach(([z, dir], r) => {
    for (let k = 0; k < 20; k++) {
      const x = x0 + 2.4 + k * 2.75;
      b.glow([x - 1.375, 0.05, z], [0.08, 0.01, 4.6], new THREE.Color("#e9edf2"));
      if ((k * 7 + r * 3) % 10 < 7) {
        const c = palette[(k * 3 + r * 5) % palette.length];
        cars.push({ p: [x, 0.62, z + dir * 0.1], s: [1.85, 0.72, 4.4], c });
        cabins.push({ p: [x, 1.18, z - dir * 0.15], s: [1.62, 0.56, 2.3], c: "#27384d" });
      }
    }
  });
  // Sails over each pair of rows, on white posts.
  for (const zc of [z0 + 6.8, z1 - 6.8]) {
    for (let k = 0; k < 7; k++) {
      const x = x0 + 4.4 + k * 7.9;
      sails.push({ p: [x, 4.0, zc], s: [7.6, 1, 10.4], r: [0, k % 2 ? Math.PI / 2 : 0, 0], c: k % 3 === 1 ? "#d9efec" : "#ffffff" });
      for (const [dx, dz, h] of [
        [-3.8, -5.2, 4.6],
        [3.8, 5.2, 4.6],
        [-3.8, 5.2, 3.5],
        [3.8, -5.2, 3.5],
      ])
        b.paint([x + dx, h / 2, zc + dz], [0.16, h, 0.16], "#e9edf2");
    }
  }
  return { bins: b.bins, sails, cars, cabins };
}

function CarPark({ park, low }) {
  const { sails, cars, cabins } = park;
  return (
    <group>
      <Batch items={sails} geometry={sailGeo} material={sailMat} cast={!low} />
      <Batch items={cars} geometry={GEO.rbox} material={MAT.satin} cast={!low} />
      <Batch items={cabins} geometry={GEO.rbox} material={MAT.dark} />
    </group>
  );
}

export function buildGround() {
  const b = makeBins();
  // The garden front: the promenade along the cut face, lawns, the central walk and two reflecting pools' rims.
  b.floor([0, 0.02, 12.2], [POD.x1 - POD.x0 + 8, 0.04, 4.4], PAVING);
  b.floor([-26, 0.025, 29.6], [44, 0.05, 28.8], LAWN);
  b.floor([28, 0.025, 29.6], [44, 0.05, 28.8], LAWN);
  b.floor([1, 0.03, 29.6], [8, 0.06, 32], PAVING);
  for (const x of [-21.5, 23.5]) {
    for (const dz of [-3.1, 3.1]) b.slab([x, 0.15, 24.8 + dz], [26.8, 0.3, 0.6], "#f2efe9");
    for (const dx of [-13.1, 13.1]) b.slab([x + dx, 0.15, 24.8], [0.6, 0.3, 5.6], "#f2efe9");
  }
  // Paths round the lawns and benches along the promenade.
  b.floor([-26, 0.03, 44.2], [44, 0.06, 2.4], PAVING);
  b.floor([28, 0.03, 44.2], [44, 0.06, 2.4], PAVING);
  for (let x = -38; x <= 40; x += 13) {
    b.paint([x, 0.42, 13.6], [2.0, 0.08, 0.55], "#c9a27a");
    b.paint([x, 0.21, 13.6], [1.8, 0.4, 0.45], "#8a96a5");
  }
  // Flowering bougainvillea and clipped hedges along the promenade and the pools.
  for (let x = -42; x <= 44; x += 4.3) {
    const pink = Math.round(x) % 3 === 0;
    b.sphere([x, 0.45, 15.1], [1.9, 0.9, 1.1], pink ? "#c55a9a" : "#5f9d62");
  }
  for (const x of [-21.5, 23.5]) for (const dz of [-4.4, 4.4]) b.soft([x, 0.4, 24.8 + dz], [26, 0.75, 0.9], "#5c9858");
  // The main road, its pavements and the median; the forecourts of the emergency bay and the yard.
  b.floor([(PLINTH.x0 + PLINTH.x1) / 2, 0.02, ROAD_Z], [PLINTH.x1 - PLINTH.x0, 0.04, 11], ASPHALT);
  b.floor([(PLINTH.x0 + PLINTH.x1) / 2, 0.05, ROAD_Z - 6.2], [PLINTH.x1 - PLINTH.x0, 0.1, 1.6], PAVING);
  b.floor([(PLINTH.x0 + PLINTH.x1) / 2, 0.05, ROAD_Z + 6.2], [PLINTH.x1 - PLINTH.x0, 0.1, 1.6], PAVING);
  for (let x = PLINTH.x0 + 3; x < PLINTH.x1 - 2; x += 7) b.glow([x, 0.05, ROAD_Z], [3.2, 0.01, 0.16], new THREE.Color("#f3f5f8"));
  b.floor([-66, 0.025, 1], [44, 0.05, 30], ASPHALT);
  for (const [x, z, w, d] of [
    [-53.2, 6.5, 0.16, 6],
    [-58.6, 6.5, 0.16, 6],
  ])
    b.glow([x, 0.06, z], [w, 0.01, d], new THREE.Color("#ffd23a"));
  b.floor([80, 0.025, -22], [64, 0.05, 50], "#a7aeb6");
  // Lawns elsewhere on the plinth: the left garden, behind the hospital and round the yard.
  b.floor([-108, 0.025, 4], [44, 0.05, 92], LAWN);
  b.floor([-36, 0.025, -38], [128, 0.05, 44], LAWN);
  b.floor([118, 0.025, -30], [12, 0.05, 60], LAWN);
  return b.bins;
}

/** Doha's West Bay on the horizon, hazy in the distance (it shows behind the building in the lower views). */
function Skyline({ dark }) {
  const items = useMemo(() => {
    const out = [];
    let seed = 7;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    for (let k = 0; k < 34; k++) {
      const x = -760 + k * 46 + (rnd() - 0.5) * 30;
      const z = -760 - rnd() * 240;
      const h = 40 + rnd() * (Math.abs(x) < 300 ? 120 : 60);
      const w = 22 + rnd() * 26;
      out.push({ p: [x, h / 2 - 4, z], s: [w, h, w * (0.7 + rnd() * 0.6)], r: [0, rnd() * 0.6, 0], c: dark ? "#16263c" : ["#c9d6e2", "#bccbd9", "#d3dde6"][k % 3] });
      if (k % 6 === 2) out.push({ p: [x, h + 14, z], s: [w * 0.35, 36, w * 0.35], c: dark ? "#1b2f49" : "#c3d1de" });
    }
    return out;
  }, [dark]);
  return <Batch items={items} geometry={GEO.box} material={MAT.satin} receive={false} />;
}

export default function Grounds({ quality, dark, park }) {
  const low = quality === "low";
  const access = useMemo(() => ribbon(ACCESS_ROAD, 10), []);
  const service = useMemo(() => ribbon(SERVICE_ROAD, 8), []);
  return (
    <group>
      <RoundedBox args={[PLINTH.x1 - PLINTH.x0, 4, PLINTH.z1 - PLINTH.z0]} radius={1.6} smoothness={3} position={[(PLINTH.x0 + PLINTH.x1) / 2, -2, (PLINTH.z0 + PLINTH.z1) / 2]} receiveShadow>
        <meshStandardMaterial color={dark ? "#4a5a6e" : "#e4e7ea"} roughness={0.9} />
      </RoundedBox>
      <mesh rotation-x={-Math.PI / 2} position={[0, -4.05, 0]} receiveShadow>
        <planeGeometry args={[6000, 6000]} />
        <meshStandardMaterial color={dark ? "#0c1727" : "#ddd8cf"} roughness={1} />
      </mesh>
      <mesh geometry={access} receiveShadow>
        <meshStandardMaterial color={ASPHALT} roughness={0.95} />
      </mesh>
      <mesh geometry={service} receiveShadow>
        <meshStandardMaterial color={ASPHALT} roughness={0.95} />
      </mesh>
      {[-21.5, 23.5].map((x) => (
        <mesh key={x} position={[x, 0.2, 24.8]} receiveShadow>
          <boxGeometry args={[25.6, 0.06, 5.6]} />
          <meshPhysicalMaterial color="#1d7d98" roughness={0.06} metalness={0} clearcoat={1} clearcoatRoughness={0.04} envMapIntensity={0.9} emissive="#0d5d75" emissiveIntensity={0.45} />
        </mesh>
      ))}
      <Palms low={low} />
      <Trees />
      <CarPark park={park} low={low} />
      <Skyline dark={dark} />
    </group>
  );
}
