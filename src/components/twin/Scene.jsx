// The live hotel in 3D: the tower with every room, the lobby, the departments where the AI agents work, the airport road
// with arriving guests, and the missions passing between agents. Everything here is drawn from the app's live data.
import { useEffect, useMemo, useRef, useState } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import { Environment, Html, Lightformer, Line, OrbitControls, RoundedBox, useCursor } from "@react-three/drei";
import { Bloom, EffectComposer, N8AO, SMAA, ToneMapping, Vignette } from "@react-three/postprocessing";
import { ToneMappingMode } from "postprocessing";
import * as THREE from "three";
import Avatar, { agentLook } from "../Avatar.jsx";
import { useBranding } from "../../branding.jsx";
import { BUILDINGS, FLOORS, ROOM_STATUS, stationsOf, TOWER, TOWER_TOP, windowPlace } from "./model.js";
import { heatColor, roomHeat } from "./facilityModel.js";
import FacilityLayer from "./Facility3D.jsx";

export const TONE = { blue: "#4f8bdc", green: "#2fb87c", teal: "#1fa8a0", orange: "#f0892b", violet: "#8a6cf0", pink: "#e2639b", cyan: "#1fb3d6", slate: "#7b8798", amber: "#e3a92f" };
// Agent Studio agents all carry the concierge's "blue": on the campus they get a colour no built-in agent uses.
export const agentTone = (agent) => TONE[agent?.custom ? "amber" : agent?.tone] ?? TONE.slate;
export const HOME = { target: [0, 1.2, 0], offset: [34, 30, 34], zoom: 31 };
const GOLD = "#d9b45b";
const NAVY = "#14305a";
// Labels live in their own DOM layer above the canvas: a click on one must not also reach the scene as a click on nothing.
const labelClick = (action) => (e) => {
  e.stopPropagation();
  action();
};

// Airport road into the porte-cochère, and the road on to the city (decor traffic).
export const ROAD_IN = new THREE.CatmullRomCurve3([new THREE.Vector3(-23, 0, 11.5), new THREE.Vector3(-15, 0, 10.6), new THREE.Vector3(-8.6, 0, 7.2), new THREE.Vector3(-5.6, 0, 3.6), new THREE.Vector3(-3.4, 0, 2.4)]);
const ROAD_OUT = new THREE.CatmullRomCurve3([new THREE.Vector3(-3.4, 0, 2.4), new THREE.Vector3(-0.6, 0, 2.6), new THREE.Vector3(3.2, 0, 4.4), new THREE.Vector3(6.6, 0, 8.6), new THREE.Vector3(9.4, 0, 14.8)]);
export const AIRPORT = [-18.6, 0, 14.2];
export const MAST = [TOWER.x + 1.6, TOWER_TOP + 1.6, TOWER.z - 0.6];

function ribbon(curve, width, samples = 80) {
  const positions = [];
  const indices = [];
  for (let i = 0; i <= samples; i++) {
    const t = i / samples;
    const p = curve.getPointAt(t);
    const tan = curve.getTangentAt(t);
    const side = new THREE.Vector3(-tan.z, 0, tan.x).normalize().multiplyScalar(width / 2);
    positions.push(p.x + side.x, 0.012, p.z + side.z, p.x - side.x, 0.012, p.z - side.z);
    if (i < samples) indices.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 1, i * 2 + 3, i * 2 + 2);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

function Road({ curve }) {
  const geometry = useMemo(() => ribbon(curve, 1.7), [curve]);
  const dashes = useMemo(() => curve.getSpacedPoints(80).map((p) => [p.x, 0.03, p.z]), [curve]);
  return (
    <group>
      <mesh geometry={geometry} receiveShadow>
        <meshStandardMaterial color="#5f6b7c" roughness={0.95} side={THREE.DoubleSide} />
      </mesh>
      <Line points={dashes} color="#f3f5f8" lineWidth={1.4} dashed dashSize={0.45} gapSize={0.4} />
    </group>
  );
}

function Ground({ dark = false }) {
  return (
    <group>
      <RoundedBox args={[46, 1, 31]} radius={0.5} smoothness={4} position={[0, -0.5, 0]} receiveShadow>
        <meshStandardMaterial color={dark ? "#2a3c56" : "#eef2f7"} roughness={1} />
      </RoundedBox>
      {/* Lawns and the beach on West Bay */}
      {[
        [-10.6, -9.6, 4, 4.4],
        [-1, 8.6, 9, 4.2],
        [-16, 0.4, 5, 4],
      ].map(([x, z, w, d]) => (
        <RoundedBox key={`${x}${z}`} args={[w, 0.06, d]} radius={0.03} position={[x, 0.03, z]} receiveShadow>
          <meshStandardMaterial color={dark ? "#2b4a48" : "#d6ead2"} roughness={1} />
        </RoundedBox>
      ))}
      <RoundedBox args={[3.2, 0.05, 30]} radius={0.02} position={[17.6, 0.02, 0]} receiveShadow>
        <meshStandardMaterial color="#f2e4c4" roughness={1} />
      </RoundedBox>
      <Water />
      <Pool />
    </group>
  );
}

function Pool() {
  return (
    <group position={[-0.6, 0, 8.8]}>
      <RoundedBox args={[6, 0.08, 2.9]} radius={0.04} position={[0, 0.06, 0]} receiveShadow>
        <meshStandardMaterial color="#ffffff" roughness={0.7} />
      </RoundedBox>
      <RoundedBox args={[4.6, 0.06, 1.7]} radius={0.3} position={[0, 0.09, 0]}>
        <meshStandardMaterial color="#3cc3e8" emissive="#4fd6ff" emissiveIntensity={0.18} roughness={0.15} />
      </RoundedBox>
      {[-2.4, -0.8, 0.8, 2.4].map((x) => (
        <group key={x} position={[x, 0, 1.25]}>
          <mesh position-y={0.4}>
            <cylinderGeometry args={[0.025, 0.025, 0.8, 6]} />
            <meshStandardMaterial color="#c9d3e0" />
          </mesh>
          <mesh position-y={0.82} castShadow>
            <coneGeometry args={[0.42, 0.22, 8]} />
            <meshStandardMaterial color={x < 0 ? "#ffffff" : GOLD} roughness={0.6} />
          </mesh>
        </group>
      ))}
    </group>
  );
}

function Water() {
  const material = useRef();
  useFrame(({ clock }) => {
    if (material.current) material.current.emissiveIntensity = 0.12 + Math.sin(clock.elapsedTime * 0.8) * 0.05;
  });
  return (
    <group>
      <RoundedBox args={[3.6, 0.3, 30.6]} radius={0.12} position={[21, -0.08, 0]}>
        <meshStandardMaterial ref={material} color="#5fb8e2" emissive="#6fd0ff" emissiveIntensity={0.12} roughness={0.25} metalness={0.1} />
      </RoundedBox>
      <Html position={[20.8, 0.4, -12.6]} center zIndexRange={[10, 0]}>
        <span className="twin-place">West Bay · Arabian Gulf</span>
      </Html>
    </group>
  );
}

const TREES = [
  [-8.4, 1.6], [-6.8, 0.9], [0.8, 3.4], [2.2, 1.6], [-11.2, 8], [-13.6, 8.8], [-15.8, 9.4], [4.6, 6.6], [5.8, 9.8],
  [16.6, -11], [16.6, -7], [16.6, -3], [16.6, 1], [16.6, 5], [16.6, 9], [-12.2, -11.8], [-10, -10.6], [8.6, -11.8], [16, 12.6], [7.6, 12.4],
];

function Trees() {
  const trunks = useRef();
  const crowns = useRef();
  useEffect(() => {
    const dummy = new THREE.Object3D();
    TREES.forEach(([x, z], i) => {
      dummy.position.set(x, 0.4, z);
      dummy.scale.set(1, 1, 1);
      dummy.rotation.set(0, 0, 0);
      dummy.updateMatrix();
      trunks.current.setMatrixAt(i, dummy.matrix);
      dummy.position.set(x, 1.0, z);
      dummy.rotation.set(0, i, 0);
      dummy.scale.setScalar(0.9 + (i % 3) * 0.12);
      dummy.updateMatrix();
      crowns.current.setMatrixAt(i, dummy.matrix);
    });
    trunks.current.instanceMatrix.needsUpdate = true;
    crowns.current.instanceMatrix.needsUpdate = true;
  }, []);
  return (
    <group>
      <instancedMesh ref={trunks} args={[null, null, TREES.length]} castShadow>
        <cylinderGeometry args={[0.07, 0.1, 0.8, 6]} />
        <meshStandardMaterial color="#b88a5d" roughness={1} />
      </instancedMesh>
      <instancedMesh ref={crowns} args={[null, null, TREES.length]} castShadow>
        <icosahedronGeometry args={[0.46, 0]} />
        <meshStandardMaterial color="#62b97f" roughness={0.9} flatShading />
      </instancedMesh>
    </group>
  );
}

/** One window per room, coloured by its live status (or, in the energy view, by how much cooling it uses); issues and overdue check-outs pulse. */
function Windows({ rooms, selectedKey, onSelect, heat }) {
  const mesh = useRef();
  const compiled = useRef(false);
  const [hover, setHover] = useState(null);
  useCursor(hover != null);
  const colors = useMemo(() => rooms.map((r) => new THREE.Color(heat != null ? heatColor(roomHeat(r, heat)) : ROOM_STATUS[r.status].color)), [rooms, heat]);
  const pulsing = useMemo(() => (heat != null ? [] : rooms.flatMap((r, i) => (["issue", "overdue"].includes(r.status) ? [i] : []))), [rooms, heat]);
  useEffect(() => {
    const dummy = new THREE.Object3D();
    rooms.forEach((r, i) => {
      const { position, face, width } = windowPlace(r.floor, r.slot);
      dummy.position.set(...position);
      dummy.scale.set(face === "front" ? width : 0.05, TOWER.floorH * 0.62, face === "front" ? 0.05 : width);
      dummy.updateMatrix();
      mesh.current.setMatrixAt(i, dummy.matrix);
      mesh.current.setColorAt(i, colors[i]);
    });
    mesh.current.instanceMatrix.needsUpdate = true;
    mesh.current.instanceColor.needsUpdate = true;
    // The material must be compiled with instance colours once they exist.
    if (!compiled.current) {
      mesh.current.material.needsUpdate = true;
      compiled.current = true;
    }
    mesh.current.computeBoundingSphere();
  }, [rooms, colors]);
  const white = useMemo(() => new THREE.Color("#ffffff"), []);
  const scratch = useMemo(() => new THREE.Color(), []);
  useFrame(({ clock }) => {
    if (!pulsing.length || !mesh.current.instanceColor) return;
    const k = (Math.sin(clock.elapsedTime * 5) + 1) / 2;
    for (const i of pulsing) mesh.current.setColorAt(i, scratch.copy(colors[i]).lerp(white, k * 0.55));
    mesh.current.instanceColor.needsUpdate = true;
  });
  const hovered = hover != null ? rooms[hover] : null;
  const selected = rooms.find((r) => r.key === selectedKey);
  return (
    <group>
      <instancedMesh
        ref={mesh}
        args={[null, null, rooms.length]}
        onPointerMove={(e) => {
          e.stopPropagation();
          setHover(e.instanceId);
        }}
        onPointerOut={() => setHover(null)}
        onClick={(e) => {
          e.stopPropagation();
          onSelect({ kind: "room", id: rooms[e.instanceId].key });
        }}
      >
        <boxGeometry args={[1, 1, 1]} />
        <meshBasicMaterial toneMapped={false} />
      </instancedMesh>
      {selected && <RoomMarker room={selected} />}
      {selected && (
        <Html position={windowPlace(selected.floor, selected.slot).position} center zIndexRange={[11, 0]} style={{ pointerEvents: "none" }}>
          <span className="twin-pin">Room {selected.number}</span>
        </Html>
      )}
      {hovered && hovered !== selected && (
        <Html position={windowPlace(hovered.floor, hovered.slot).position} center zIndexRange={[11, 0]} style={{ pointerEvents: "none" }}>
          <span className="twin-tip">
            <b>Room {hovered.number}</b> {heat != null ? `${hovered.status === "vacant" ? "Vacant · set back to 26 °C" : "Occupied"} · cooling ${Math.round(roomHeat(hovered, heat) * 100)}%` : ROOM_STATUS[hovered.status].label}
          </span>
        </Html>
      )}
    </group>
  );
}

function RoomMarker({ room }) {
  const { position, face, width } = windowPlace(room.floor, room.slot);
  const ref = useRef();
  useFrame(({ clock }) => {
    if (ref.current) ref.current.material.opacity = 0.6 + Math.sin(clock.elapsedTime * 4) * 0.35;
  });
  // Just behind the window and wider than it, so it reads as a glowing frame on the facade.
  const back = face === "front" ? [0, 0, 0.012] : [0.012, 0, 0];
  return (
    <mesh ref={ref} position={[position[0] - back[0], position[1], position[2] - back[2]]} scale={face === "front" ? [width + 0.24, TOWER.floorH * 1.05, 0.03] : [0.03, TOWER.floorH * 1.05, width + 0.24]}>
      <boxGeometry args={[1, 1, 1]} />
      <meshBasicMaterial color="#ffffff" transparent opacity={0.8} toneMapped={false} />
    </mesh>
  );
}

function Tower({ rooms, selectedKey, onSelect, commsLive, heat }) {
  const height = FLOORS.length * TOWER.floorH;
  const sign = useBranding().identity.shortName.toUpperCase();
  const slabs = useRef();
  useEffect(() => {
    const dummy = new THREE.Object3D();
    for (let i = 0; i <= FLOORS.length; i++) {
      dummy.position.set(TOWER.x, TOWER.podiumH + i * TOWER.floorH, TOWER.z);
      dummy.updateMatrix();
      slabs.current.setMatrixAt(i, dummy.matrix);
    }
    slabs.current.instanceMatrix.needsUpdate = true;
  }, []);
  const [hot, setHot] = useState(false);
  useCursor(hot);
  return (
    <group>
      {/* Podium: the lobby, restaurants and ballroom */}
      <RoundedBox args={[8.8, TOWER.podiumH, 7.4]} radius={0.12} position={[-3, TOWER.podiumH / 2, -3.7]} castShadow receiveShadow>
        <meshStandardMaterial color="#f7f8fb" roughness={0.5} />
      </RoundedBox>
      <mesh position={[-3, 0.62, 0.005]}>
        <boxGeometry args={[8.2, 0.95, 0.04]} />
        <meshPhysicalMaterial color="#9fc3e8" roughness={0.05} metalness={0.4} clearcoat={1} envMapIntensity={1.4} transparent opacity={0.88} />
      </mesh>
      <mesh position={[-3, 1.18, 0.03]}>
        <boxGeometry args={[8.4, 0.08, 0.06]} />
        <meshStandardMaterial color={GOLD} metalness={0.9} roughness={0.22} />
      </mesh>
      {/* Porte-cochère over the drive */}
      <RoundedBox args={[5, 0.16, 2.2]} radius={0.06} position={[-3.4, 1.15, 2.4]} castShadow>
        <meshStandardMaterial color="#ffffff" roughness={0.5} />
      </RoundedBox>
      {[
        [-5.6, 1.5],
        [-1.2, 1.5],
        [-5.6, 3.3],
        [-1.2, 3.3],
      ].map(([x, z]) => (
        <mesh key={`${x}${z}`} position={[x, 0.55, z]} castShadow>
          <cylinderGeometry args={[0.07, 0.07, 1.1, 10]} />
          <meshStandardMaterial color={GOLD} metalness={0.9} roughness={0.22} />
        </mesh>
      ))}
      {/* The tower */}
      <mesh
        position={[TOWER.x, TOWER.podiumH + height / 2, TOWER.z]}
        castShadow
        onPointerOver={(e) => {
          e.stopPropagation();
          setHot(true);
        }}
        onPointerOut={() => setHot(false)}
        onClick={(e) => {
          e.stopPropagation();
          onSelect({ kind: "hotel" });
        }}
      >
        <boxGeometry args={[TOWER.w, height, TOWER.d]} />
        <meshPhysicalMaterial color="#1b375e" roughness={0.14} metalness={0.55} clearcoat={1} clearcoatRoughness={0.08} envMapIntensity={1.25} />
      </mesh>
      <instancedMesh ref={slabs} args={[null, null, FLOORS.length + 1]} castShadow>
        <boxGeometry args={[TOWER.w + 0.14, 0.05, TOWER.d + 0.14]} />
        <meshStandardMaterial color="#ffffff" roughness={0.5} />
      </instancedMesh>
      {[
        [TOWER.x - TOWER.w / 2, TOWER.z + TOWER.d / 2],
        [TOWER.x + TOWER.w / 2, TOWER.z + TOWER.d / 2],
        [TOWER.x + TOWER.w / 2, TOWER.z - TOWER.d / 2],
      ].map(([x, z]) => (
        <mesh key={`${x}${z}`} position={[x, TOWER.podiumH + height / 2, z]}>
          <boxGeometry args={[0.12, height + 0.1, 0.12]} />
          <meshStandardMaterial color={GOLD} metalness={0.9} roughness={0.22} />
        </mesh>
      ))}
      <RoundedBox args={[TOWER.w * 0.8, 0.55, TOWER.d * 0.8]} radius={0.1} position={[TOWER.x, TOWER_TOP + 0.3, TOWER.z]} castShadow>
        <meshStandardMaterial color={NAVY} roughness={0.4} />
      </RoundedBox>
      <mesh position={[TOWER.x, TOWER_TOP + 0.3, TOWER.z]}>
        <boxGeometry args={[TOWER.w * 0.8 + 0.04, 0.1, TOWER.d * 0.8 + 0.04]} />
        <meshStandardMaterial color={GOLD} metalness={0.9} roughness={0.2} />
      </mesh>
      <Html position={[TOWER.x, TOWER_TOP + 1.25, TOWER.z + TOWER.d / 2]} center zIndexRange={[10, 0]}>
        <button type="button" className="twin-crown" onClick={labelClick(() => onSelect({ kind: "hotel" }))}>
          ✦ {sign}
        </button>
      </Html>
      <Windows rooms={rooms} selectedKey={selectedKey} onSelect={onSelect} heat={heat} />
      <Mast live={commsLive} onSelect={onSelect} />
    </group>
  );
}

/** Azure Communication Services on the roof: rings pulse while calls and messages are moving. */
function Mast({ live, onSelect }) {
  const rings = useRef([]);
  const [hot, setHot] = useState(false);
  useCursor(hot);
  useFrame(({ clock }) => {
    rings.current.forEach((ring, i) => {
      if (!ring) return;
      const k = (clock.elapsedTime * (live ? 0.9 : 0.25) + i / 3) % 1;
      ring.scale.setScalar(0.4 + k * (live ? 2.6 : 1.2));
      ring.material.opacity = (1 - k) * (live ? 0.8 : 0.25);
    });
  });
  const [x, y, z] = MAST;
  return (
    <group
      onPointerOver={(e) => {
        e.stopPropagation();
        setHot(true);
      }}
      onPointerOut={() => setHot(false)}
      onClick={(e) => {
        e.stopPropagation();
        onSelect({ kind: "mast" });
      }}
    >
      <mesh position={[x, y - 0.9, z]}>
        <cylinderGeometry args={[0.04, 0.08, 1.8, 8]} />
        <meshStandardMaterial color="#c9d3e0" metalness={0.5} roughness={0.4} />
      </mesh>
      <mesh position={[x, y, z]}>
        <sphereGeometry args={[0.13, 16, 12]} />
        <meshBasicMaterial color={live ? "#ff5f6d" : "#9fb7d6"} toneMapped={false} />
      </mesh>
      {[0, 1, 2].map((i) => (
        <mesh key={i} ref={(el) => (rings.current[i] = el)} position={[x, y, z]}>
          <torusGeometry args={[0.5, 0.025, 8, 40]} />
          <meshBasicMaterial color={live ? "#ff8a95" : "#9fb7d6"} transparent toneMapped={false} />
        </mesh>
      ))}
    </group>
  );
}

function Building({ b, agent, selected, busy, onSelect, signs }) {
  const [hot, setHot] = useState(false);
  useCursor(hot);
  const tone = TONE[agent?.tone] ?? TONE.slate;
  const lights = useRef([]);
  useFrame(({ clock }) => {
    if (b.key !== "it") return;
    lights.current.forEach((l, i) => {
      if (l) l.material.color.set(Math.sin(clock.elapsedTime * (3 + i) + i) > 0 ? "#3ef0a0" : "#145c45");
    });
  });
  return (
    <group
      position={[b.x, 0, b.z]}
      onPointerOver={(e) => {
        e.stopPropagation();
        setHot(true);
      }}
      onPointerOut={() => setHot(false)}
      onClick={(e) => {
        e.stopPropagation();
        onSelect({ kind: "building", id: b.key });
      }}
    >
      <RoundedBox args={[b.w, b.h, b.d]} radius={0.1} position={[0, b.h / 2, 0]} castShadow receiveShadow>
        <meshStandardMaterial color={hot || selected ? "#ffffff" : "#f4f6fa"} roughness={0.55} emissive={selected ? tone : "#000000"} emissiveIntensity={selected ? 0.12 : 0} />
      </RoundedBox>
      <mesh position={[0, b.h + 0.04, 0]}>
        <boxGeometry args={[b.w * 0.94, 0.08, b.d * 0.94]} />
        <meshStandardMaterial color={tone} roughness={0.5} emissive={tone} emissiveIntensity={busy ? 0.45 : 0.08} />
      </mesh>
      <mesh position={[0, b.h * 0.55, b.d / 2 + 0.01]}>
        <boxGeometry args={[b.w * 0.75, b.h * 0.3, 0.02]} />
        <meshStandardMaterial color="#a8c6e8" roughness={0.2} metalness={0.2} />
      </mesh>
      {b.key === "it" &&
        [0, 1, 2, 3].map((i) => (
          <mesh key={i} ref={(el) => (lights.current[i] = el)} position={[-0.75 + i * 0.5, b.h * 0.55, b.d / 2 + 0.03]}>
            <boxGeometry args={[0.12, 0.12, 0.02]} />
            <meshBasicMaterial color="#3ef0a0" toneMapped={false} />
          </mesh>
        ))}
      {b.key === "garage" &&
        [-0.8, 0.8].map((x) => (
          <group key={x} position={[x, 0, b.d / 2 + 1.1]} rotation-y={Math.PI}>
            <CarBody color="#16181d" long />
          </group>
        ))}
      {signs && (
        <Html position={[0, b.h + 1.5, 0]} center zIndexRange={[10, 0]}>
          <button type="button" className={`twin-sign${selected ? " is-selected" : ""}`} style={{ "--tone": tone }} onClick={labelClick(() => onSelect({ kind: "building", id: b.key }))}>
            {b.label}
          </button>
        </Html>
      )}
    </group>
  );
}

function Kiosk() {
  const screen = useRef();
  useFrame(({ clock }) => {
    if (screen.current) screen.current.material.emissiveIntensity = 0.6 + Math.sin(clock.elapsedTime * 1.6) * 0.15;
  });
  return (
    <group position={[-7.1, 0, 0.5]}>
      <RoundedBox args={[0.9, 1.3, 0.12]} radius={0.04} position={[0, 0.7, 0]} castShadow>
        <meshStandardMaterial color={NAVY} roughness={0.4} />
      </RoundedBox>
      <mesh ref={screen} position={[0, 0.74, 0.065]}>
        <planeGeometry args={[0.76, 1.1]} />
        <meshStandardMaterial color="#1d3f72" emissive="#4f8bdc" emissiveIntensity={0.6} />
      </mesh>
    </group>
  );
}

function AgentFigure({ agent, station, state, selected, onSelect, phase, label = true }) {
  const tone = agentTone(agent);
  const body = useRef();
  const ring = useRef();
  const [hot, setHot] = useState(false);
  useCursor(hot);
  const active = state.state !== "idle";
  useFrame(({ clock }) => {
    const t = clock.elapsedTime;
    if (body.current) body.current.position.y = 0.06 + Math.sin(t * 2 + phase) * 0.05;
    if (ring.current) {
      const k = (t * (active ? 1.1 : 0.35) + phase) % 1;
      ring.current.scale.setScalar(1 + k * (active ? 1.4 : 0.35));
      ring.current.material.opacity = (1 - k) * (active ? 0.75 : 0.3);
    }
  });
  const select = (e) => {
    e?.stopPropagation?.();
    onSelect({ kind: "agent", id: agent.key });
  };
  return (
    <group
      position={[station.x, 0, station.z]}
      onPointerOver={(e) => {
        e.stopPropagation();
        setHot(true);
      }}
      onPointerOut={() => setHot(false)}
      onClick={select}
    >
      <mesh rotation-x={-Math.PI / 2} position-y={0.03}>
        <circleGeometry args={[0.62, 40]} />
        <meshBasicMaterial color={tone} transparent opacity={selected ? 0.55 : 0.32} toneMapped={false} />
      </mesh>
      <mesh ref={ring} rotation-x={-Math.PI / 2} position-y={0.04}>
        <ringGeometry args={[0.58, 0.66, 48]} />
        <meshBasicMaterial color={tone} transparent toneMapped={false} />
      </mesh>
      <group ref={body}>
        <mesh position-y={0.5} castShadow>
          <capsuleGeometry args={[0.2, 0.46, 6, 16]} />
          <meshStandardMaterial color={tone} emissive={tone} emissiveIntensity={active ? 0.7 : 0.35} roughness={0.35} transparent opacity={0.94} />
        </mesh>
        <mesh position-y={1.06}>
          <sphereGeometry args={[0.18, 24, 16]} />
          <meshStandardMaterial color="#ffffff" emissive={tone} emissiveIntensity={active ? 0.45 : 0.2} roughness={0.3} />
        </mesh>
      </group>
      {label && (
        <Html position={[0, 1.5, 0]} center zIndexRange={[12, 0]}>
          <button type="button" className={`twin-agent is-${state.state}${selected ? " is-selected" : ""}`} style={{ "--tone": tone }} onClick={select}>
            <span className="twin-agent-face">
              <Avatar look={agentLook(agent)} talking={state.state === "call"} />
            </span>
            <span className="twin-agent-text">
              <b>{agent.name}</b>
              <small>{state.state === "call" ? "On a call" : state.state === "working" ? "Working" : agent.title.replace(/ Agent$/, "")}</small>
            </span>
          </button>
        </Html>
      )}
    </group>
  );
}

function CarBody({ color, long = false }) {
  const length = long ? 1.7 : 1.35;
  return (
    <group>
      <RoundedBox args={[0.72, 0.3, length]} radius={0.1} position-y={0.28}>
        <meshStandardMaterial color={color} roughness={0.35} metalness={0.3} />
      </RoundedBox>
      <RoundedBox args={[0.62, 0.24, length * 0.55]} radius={0.08} position={[0, 0.5, -0.05]}>
        <meshStandardMaterial color="#26384f" roughness={0.15} metalness={0.4} />
      </RoundedBox>
      {[
        [-0.36, length * 0.32],
        [0.36, length * 0.32],
        [-0.36, -length * 0.32],
        [0.36, -length * 0.32],
      ].map(([x, z]) => (
        <mesh key={`${x}${z}`} position={[x, 0.14, z]} rotation-z={Math.PI / 2}>
          <cylinderGeometry args={[0.13, 0.13, 0.08, 12]} />
          <meshStandardMaterial color="#1b1f26" roughness={0.8} />
        </mesh>
      ))}
    </group>
  );
}

/** A car on the airport road. It eases to where the data puts it (or loops, for traffic and chauffeurs). */
function Car({ curve, t = 0, loop = 0, color, label, tone = "info", selected, onSelect }) {
  const ref = useRef();
  const at = useRef(loop ? Math.random() : t);
  const [hot, setHot] = useState(false);
  useCursor(hot && Boolean(onSelect));
  useFrame((_, dt) => {
    if (loop) at.current = (at.current + dt * loop) % 1;
    else at.current += (t - at.current) * Math.min(1, dt * 1.2);
    const u = Math.min(0.999, Math.max(0, at.current));
    const p = curve.getPointAt(u);
    const tangent = curve.getTangentAt(u);
    ref.current.position.set(p.x, 0, p.z);
    ref.current.rotation.y = Math.atan2(tangent.x, tangent.z);
  });
  return (
    <group
      ref={ref}
      onPointerOver={(e) => {
        e.stopPropagation();
        setHot(true);
      }}
      onPointerOut={() => setHot(false)}
      onClick={(e) => {
        if (!onSelect) return;
        e.stopPropagation();
        onSelect();
      }}
    >
      <CarBody color={color} long={tone === "limo"} />
      {label && (
        <Html position={[0, 1.15, 0]} center zIndexRange={[12, 0]}>
          <button type="button" className={`twin-car tone-${tone}${selected ? " is-selected" : ""}`} onClick={labelClick(() => onSelect?.())}>
            {label}
          </button>
        </Html>
      )}
    </group>
  );
}

function Airport({ flights, onSelect, label = true }) {
  const [hot, setHot] = useState(false);
  useCursor(hot);
  return (
    <group
      position={AIRPORT}
      onPointerOver={(e) => {
        e.stopPropagation();
        setHot(true);
      }}
      onPointerOut={() => setHot(false)}
      onClick={(e) => {
        e.stopPropagation();
        onSelect({ kind: "airport" });
      }}
    >
      <RoundedBox args={[3.6, 0.5, 1.6]} radius={0.12} position={[0, 0.25, 0]} castShadow>
        <meshStandardMaterial color="#ffffff" roughness={0.5} />
      </RoundedBox>
      <group position={[0.2, 1.05, 0]} rotation-y={0.5}>
        <mesh rotation-z={Math.PI / 2} castShadow>
          <cylinderGeometry args={[0.16, 0.12, 2, 12]} />
          <meshStandardMaterial color="#f7f9fc" roughness={0.4} />
        </mesh>
        <mesh>
          <boxGeometry args={[0.5, 0.04, 2]} />
          <meshStandardMaterial color="#8a1538" roughness={0.5} />
        </mesh>
        <mesh position={[-0.9, 0.22, 0]}>
          <boxGeometry args={[0.3, 0.4, 0.04]} />
          <meshStandardMaterial color="#8a1538" roughness={0.5} />
        </mesh>
      </group>
      {label && (
        <Html position={[0, 1.9, 0]} center zIndexRange={[10, 0]}>
          <button type="button" className="twin-sign" style={{ "--tone": "#8a1538" }} onClick={labelClick(() => onSelect({ kind: "airport" }))}>
            Hamad International · {flights} inbound
          </button>
        </Html>
      )}
    </group>
  );
}

/** A mission's hand-off: an arc between two posts with a spark travelling along it. */
function Arc({ from, to, color, speed = 0.45, phase = 0 }) {
  const curve = useMemo(() => {
    const a = new THREE.Vector3(...from);
    const b = new THREE.Vector3(...to);
    const mid = a.clone().lerp(b, 0.5);
    mid.y += Math.max(1.6, a.distanceTo(b) * 0.32);
    return new THREE.QuadraticBezierCurve3(a, mid, b);
  }, [from.join(), to.join()]);
  const points = useMemo(() => curve.getPoints(48), [curve]);
  const spark = useRef();
  const line = useRef();
  useFrame(({ clock }) => {
    const k = (clock.elapsedTime * speed + phase) % 1;
    spark.current?.position.copy(curve.getPoint(k));
    if (line.current?.material) line.current.material.dashOffset = -clock.elapsedTime * 0.9;
  });
  return (
    <group>
      <Line ref={line} points={points} color={color} lineWidth={2.2} dashed dashSize={0.3} gapSize={0.2} transparent opacity={0.9} />
      <mesh ref={spark}>
        <sphereGeometry args={[0.13, 16, 12]} />
        <meshBasicMaterial color={color} toneMapped={false} />
      </mesh>
    </group>
  );
}

/** Smoothly re-centres the view on what was selected (clear of the side card and bottom panels); the toolbar's zoom, rotate and home act through `api`. After `idleSpinMs` without a touch (0: never) it turns slowly round its target, for a big screen. */
function Rig({ focus, api, idleSpinMs = 0 }) {
  const { camera } = useThree();
  const size = useThree((s) => s.size);
  const controls = useRef();
  const touched = useRef(false);
  const lastTouch = useRef(Date.now());
  const goal = useRef({ target: new THREE.Vector3(...HOME.target), zoom: HOME.zoom, spin: 0, moving: false });
  // The whole campus fits a full-HD view at about zoom 29; smaller screens zoom out to keep all of it in sight.
  const fitted = THREE.MathUtils.clamp(HOME.zoom * Math.min(size.width / 1980, size.height / 980), 15, 40);
  const homeTarget = (zoom) => new THREE.Vector3(...HOME.target).addScaledVector(new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 0), 110 / zoom);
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
    const up = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 1);
    const zoom = Math.max(camera.zoom, focus.zoom ?? 0);
    goal.current.target.set(...focus.position).addScaledVector(right, (focus.shift ? 190 : 0) / zoom).addScaledVector(up, (focus.shift ? -70 : 0) / zoom);
    goal.current.zoom = zoom;
    goal.current.moving = true;
  }, [focus, camera]);
  useEffect(() => {
    api.current = {
      zoom: (factor) => {
        touched.current = true;
        lastTouch.current = Date.now();
        goal.current.zoom = THREE.MathUtils.clamp(camera.zoom * factor, 14, 110);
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
    const k = Math.min(1, dt * 4);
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
      minPolarAngle={0.55}
      maxPolarAngle={1.2}
      minZoom={14}
      maxZoom={110}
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

/** Studio lighting for reflections (glass, gold, solar panels): drawn once from local light shapes, no downloads. */
function Studio() {
  return (
    <Environment resolution={256} frames={1}>
      <color attach="background" args={["#dfe7f2"]} />
      <Lightformer form="rect" intensity={2.2} color="#ffffff" position={[0, 12, 0]} rotation-x={Math.PI / 2} scale={[30, 30, 1]} />
      <Lightformer form="rect" intensity={1.4} color="#fff3dc" position={[18, 6, 10]} rotation-y={-Math.PI / 3} scale={[16, 6, 1]} />
      <Lightformer form="rect" intensity={0.9} color="#cfe3ff" position={[-18, 5, -6]} rotation-y={Math.PI / 3} scale={[14, 5, 1]} />
      <Lightformer form="ring" intensity={1.6} color="#ffd98a" position={[6, 4, 16]} scale={4} />
    </Environment>
  );
}

/** Cinematic finish: anti-aliasing, glow on lights and holograms, soft contact shadows and a gentle vignette. */
function Finish({ ao }) {
  return (
    <EffectComposer multisampling={0} enableNormalPass={false}>
      {ao ? <N8AO halfRes aoRadius={1.2} distanceFalloff={0.6} intensity={2.2} color="#1b2a44" /> : <></>}
      <Bloom mipmapBlur luminanceThreshold={1.4} luminanceSmoothing={0.25} intensity={0.9} radius={0.72} />
      <ToneMapping mode={ToneMappingMode.ACES_FILMIC} />
      <SMAA />
      <Vignette offset={0.32} darkness={0.4} />
    </EffectComposer>
  );
}

/** `show` (Admin › Displays): what the scene shows of its agents, missions, guests' cars and names (all when absent). */
export default function Scene({ team, rooms, states, relays, arrivals, limos, selection, focus, onSelect, commsLive, flights, api, lens = "operations", facility, workflows = [], quality = "high", hour = 12, show = null, idleSpinMs = 0 }) {
  // HTML labels attach to the element that receives the pointer events, which is only known once the canvas is created.
  // Labels mounted before that are moved to a new root, and React then fails to unmount the old one when the tab closes.
  const connected = useThree((s) => s.events.connected);
  if (!connected) return null;
  const shows = (part) => !show || show.has(part);
  const labels = shows("labels");
  const stations = stationsOf(team);
  const agents = team.agents;
  const agentOfBuilding = Object.fromEntries(BUILDINGS.map((b) => [b.key, agents.find((a) => a.key === b.agent)]));
  const post = (key) => [stations[key]?.x ?? 0, 1.1, stations[key]?.z ?? 0];
  const ops = lens === "operations";
  const dark = !ops;
  const sky = dark ? "#0a1322" : "#e8eef6";
  const facilityAgents = new Set(["operations", "it", "finance"]);
  return (
    <>
      <color attach="background" args={[sky]} />
      <fog attach="fog" args={[sky, 80, 160]} />
      <ambientLight intensity={dark ? 0.32 : 0.45} />
      <hemisphereLight args={[dark ? "#a9c4ff" : "#ffffff", dark ? "#0a1322" : "#c8d4e4", dark ? 0.55 : 0.6]} />
      <directionalLight position={[16, 30, 10]} intensity={dark ? 1.0 : 1.8} color={dark ? "#cfe0ff" : "#fff6e8"} castShadow shadow-mapSize={quality === "high" ? [2048, 2048] : [1024, 1024]} shadow-camera-left={-28} shadow-camera-right={28} shadow-camera-top={22} shadow-camera-bottom={-22} shadow-bias={-0.0006} shadow-normalBias={0.02} />
      <Studio />
      <Rig focus={focus} api={api} idleSpinMs={idleSpinMs} />
      <group onPointerMissed={() => onSelect({ kind: "hotel" })}>
        <Ground dark={dark} />
        <Road curve={ROAD_IN} />
        <Road curve={ROAD_OUT} />
        <Trees />
        <Tower rooms={rooms} selectedKey={selection.kind === "room" ? selection.id : null} onSelect={onSelect} commsLive={commsLive} heat={lens === "energy" ? hour : null} />
        <Kiosk />
        <Airport flights={flights} onSelect={onSelect} label={ops && labels} />
        {BUILDINGS.map((b) => (
          <Building key={b.key} b={b} agent={agentOfBuilding[b.key]} busy={states[b.agent]?.state !== "idle"} selected={selection.kind === "building" && selection.id === b.key} onSelect={onSelect} signs={ops && labels} />
        ))}
        {shows("agents") &&
          agents.map((agent, i) => (
            <AgentFigure
              key={agent.key}
              agent={agent}
              station={stations[agent.key]}
              state={states[agent.key]}
              phase={i * 0.37}
              selected={selection.kind === "agent" && selection.id === agent.key}
              onSelect={onSelect}
              label={labels && (ops || (lens === "iot" && (facilityAgents.has(agent.key) || states[agent.key]?.state !== "idle")))}
            />
          ))}
        {relays.flatMap(({ id, chain, target, tone }, m) => [
          ...chain.slice(1).map((key, i) => <Arc key={`${id}-${i}`} from={post(chain[i])} to={post(key)} color={TONE[tone] ?? TONE.blue} phase={m * 0.21 + i * 0.3} />),
          ...(target ? [<Arc key={`${id}-target`} from={post(chain.at(-1))} to={target} color={TONE[tone] ?? TONE.blue} phase={m * 0.17} speed={0.6} />] : []),
        ])}
        {shows("arrivals") &&
          arrivals.map((a) => (
            <Car
              key={a.guestId}
              curve={ROAD_IN}
              t={a.t}
              color={a.status === "overdue" ? "#c0392b" : a.status === "late_hold" ? "#d89a1c" : "#2f6fb8"}
              label={ops && labels ? `${a.name.replace(/^(Mr|Mrs|Ms|Dr)\.? /, "")} · ${a.status === "overdue" ? "overdue" : a.status === "late_hold" ? "held" : a.minutesLeft != null && a.minutesLeft > 90 ? `ETA ${a.eta}` : a.minutesLeft != null && a.minutesLeft > 0 ? `${a.minutesLeft} min` : "due"}` : null}
              tone={a.status === "overdue" ? "bad" : a.status === "late_hold" ? "warn" : "info"}
              selected={selection.kind === "arrival" && selection.id === a.guestId}
              onSelect={() => onSelect({ kind: "arrival", id: a.guestId })}
            />
          ))}
        {shows("arrivals") &&
          limos.map((w, i) => (
            <Car key={w.id} curve={ROAD_IN} loop={0.035 + i * 0.01} color="#111318" tone="limo" label={ops && labels ? `Chauffeur · ${w.guestName ?? "transfer"}` : null} selected={selection.kind === "mission" && selection.id === w.id} onSelect={() => onSelect({ kind: "mission", id: w.id })} />
          ))}
        <Car curve={ROAD_OUT} loop={0.05} color="#f4f6f9" />
        <Car curve={ROAD_OUT} loop={0.04} color="#d8b35a" />
        <FacilityLayer facility={facility} lens={lens} selection={selection} onSelect={onSelect} team={team} workflows={workflows} />
      </group>
      {quality === "high" && <Finish ao />}
    </>
  );
}
