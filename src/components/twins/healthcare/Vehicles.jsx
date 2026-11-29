// What moves on the campus: ambulances driving through the emergency bay with their lights flashing, the traffic on the
// main road, and the air ambulance landing on the rooftop helipad.
import { useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";
import { Batch, FONT, GEO, MAT, hdr, makeBins, useCanvasTexture } from "./kit.jsx";
import { BAY, HELIPAD, ROAD_Z, TWR_ROOF } from "./layout.js";

const v3 = (pts) => pts.map(([x, z]) => new THREE.Vector3(x, 0, z));
const AMB_IN = new THREE.CatmullRomCurve3(v3([[-150, 50.5], [-110, 50.5], [-90, 50], [-81.5, 44], [-80.5, 30], [-77, 20], [-68, 14.2], [-58, 12.4], [-53.2, 8.4], [-53.2, 2.4]]));
const AMB_OUT = new THREE.CatmullRomCurve3(v3([[-53.2, 2.4], [-53.2, -3.6], [-57, -8.6], [-64.5, -9.4], [-70.5, -3], [-76, 8], [-83.5, 18], [-84, 30], [-84.6, 42], [-88.5, 53.6], [-104, 54.6], [-150, 54.6]]));
const CYCLE = 46;
const ease = (t) => (t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2);
const easeOut = (t) => 1 - (1 - t) ** 3;
const easeIn = (t) => t * t * t;

const _m = new THREE.Matrix4();
const _p = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _s = new THREE.Vector3(1, 1, 1);
const _e = new THREE.Euler();
const UP = new THREE.Vector3(0, 1, 0);

/** Parts of a vehicle (local, front towards +z): [geometry, material, position, scale, colour, rotation]. */
function ambulanceParts() {
  return [
    [GEO.rbox, MAT.satin, [0, 1.62, -0.8], [2.16, 2.34, 3.9], "#f6f7f9"],
    [GEO.rbox, MAT.satin, [0, 1.18, 2.05], [2.04, 1.66, 1.9], "#f6f7f9"],
    [GEO.rbox, MAT.satin, [0, 0.78, 3.25], [1.98, 0.8, 0.85], "#f6f7f9"],
    [GEO.box, MAT.dark, [0, 1.62, 2.98], [1.84, 0.62, 0.06], "#1d2836", [-0.35, 0, 0]],
    [GEO.box, MAT.dark, [0, 1.6, 1.98], [2.07, 0.5, 1.2], "#1d2836"],
    [GEO.box, MAT.paint, [0, 1.12, -0.8], [2.2, 0.3, 3.92], "#d1202f"],
    [GEO.box, MAT.paint, [0, 0.8, -0.8], [2.19, 0.2, 3.92], "#f2c230"],
    [GEO.box, MAT.paint, [0, 0.8, 2.1], [2.08, 0.2, 2.6], "#f2c230"],
    [GEO.box, MAT.paint, [0, 2.2, -0.4], [0.5, 0.06, 0.5], "#d1202f"],
    [GEO.cylLow, MAT.dark, [-0.92, 0.42, 2.3], [0.84, 0.3, 0.84], "#22272e", [0, 0, Math.PI / 2]],
    [GEO.cylLow, MAT.dark, [0.92, 0.42, 2.3], [0.84, 0.3, 0.84], "#22272e", [0, 0, Math.PI / 2]],
    [GEO.cylLow, MAT.dark, [-0.92, 0.42, -1.9], [0.84, 0.3, 0.84], "#22272e", [0, 0, Math.PI / 2]],
    [GEO.cylLow, MAT.dark, [0.92, 0.42, -1.9], [0.84, 0.3, 0.84], "#22272e", [0, 0, Math.PI / 2]],
  ];
}
function carParts(color) {
  return [
    [GEO.rbox, MAT.satin, [0, 0.62, 0], [1.86, 0.72, 4.5], color],
    [GEO.rbox, MAT.dark, [0, 1.16, -0.25], [1.62, 0.56, 2.3], "#27384d"],
  ];
}

/** Draws `count` copies of a vehicle's parts, placed each frame by `place(i, matrix)` (false hides one). */
function Fleet({ parts, count, place, lights, flash }) {
  const refs = useRef([]);
  const lightRef = useRef();
  const locals = useMemo(
    () =>
      parts.map(([, , p, s, , r]) => {
        _e.set(...(r ?? [0, 0, 0]));
        return new THREE.Matrix4().compose(new THREE.Vector3(...p), new THREE.Quaternion().setFromEuler(_e), new THREE.Vector3(...s));
      }),
    [parts],
  );
  const lightLocals = useMemo(() => (lights ?? []).map(([p, s]) => new THREE.Matrix4().compose(new THREE.Vector3(...p), new THREE.Quaternion(), new THREE.Vector3(...s))), [lights]);
  const world = useMemo(() => new THREE.Matrix4(), []);
  const scratch = useMemo(() => new THREE.Color(), []);
  const items = useMemo(() => parts.map(([, , , , c]) => Array.from({ length: count }, () => ({ p: [0, -80, 0], c }))), [parts, count]);
  const lightItems = useMemo(() => (lights ?? []).flatMap(() => Array.from({ length: count }, () => ({ p: [0, -80, 0], c: "#ffffff" }))), [lights, count]);
  useFrame(({ clock }) => {
    const t = clock.elapsedTime;
    for (let i = 0; i < count; i++) {
      const shown = place(i, world, t);
      parts.forEach((_, k) => {
        const mesh = refs.current[k];
        if (!mesh) return;
        if (!shown) _m.makeScale(0, 0, 0);
        else _m.multiplyMatrices(world, locals[k]);
        mesh.setMatrixAt(i, _m);
      });
      const lm = lightRef.current;
      if (lm) {
        lightLocals.forEach((local, k) => {
          const j = k * count + i;
          if (!shown) _m.makeScale(0, 0, 0);
          else _m.multiplyMatrices(world, local);
          lm.setMatrixAt(j, _m);
          const [color, phase] = flash(i, k, t);
          lm.setColorAt(j, scratch.set(color).multiplyScalar(phase));
        });
      }
    }
    refs.current.forEach((m) => m && (m.instanceMatrix.needsUpdate = true));
    if (lightRef.current) {
      lightRef.current.instanceMatrix.needsUpdate = true;
      if (lightRef.current.instanceColor) lightRef.current.instanceColor.needsUpdate = true;
    }
  });
  return (
    <group>
      {parts.map(([geometry, material], k) => (
        <Batch key={k} ref={(el) => (refs.current[k] = el)} items={items[k]} geometry={geometry} material={material} cast frustumCulled={false} />
      ))}
      {lights && <Batch ref={lightRef} items={lightItems} geometry={GEO.box} material={MAT.glow} receive={false} frustumCulled={false} />}
    </group>
  );
}

function setOnCurve(world, curve, u, lift = 0) {
  const p = curve.getPointAt(THREE.MathUtils.clamp(u, 0, 1));
  const tan = curve.getTangentAt(THREE.MathUtils.clamp(u, 0.0001, 0.9999));
  _q.setFromAxisAngle(UP, Math.atan2(tan.x, tan.z));
  world.compose(_p.set(p.x, lift, p.z), _q, _s.set(1, 1, 1));
}

/** Two ambulances drive through the emergency bay in turn; a third stands by under the canopy. */
function Ambulances() {
  const parts = useMemo(ambulanceParts, []);
  const lights = useMemo(
    () => [
      [[-0.55, 2.41, 1.95], [0.7, 0.16, 0.3]],
      [[0.55, 2.41, 1.95], [0.7, 0.16, 0.3]],
      [[-0.95, 2.72, -2.6], [0.18, 0.18, 0.08]],
      [[0.95, 2.72, -2.6], [0.18, 0.18, 0.08]],
      [[-0.75, 0.92, 3.69], [0.3, 0.12, 0.03]],
      [[0.75, 0.92, 3.69], [0.3, 0.12, 0.03]],
    ],
    [],
  );
  const place = (i, world, t) => {
    if (i === 2) {
      _q.setFromAxisAngle(UP, Math.PI);
      world.compose(_p.set(-58.6, 0, 5.8), _q, _s.set(1, 1, 1));
      return true;
    }
    const c = (t + i * (CYCLE / 2) + 17) % CYCLE;
    if (c < 15) setOnCurve(world, AMB_IN, easeOut(c / 15));
    else if (c < 27) setOnCurve(world, AMB_IN, 1);
    else if (c < 42) setOnCurve(world, AMB_OUT, easeIn((c - 27) / 15) * 0.85 + ((c - 27) / 15) * 0.15);
    else return false;
    return true;
  };
  const flash = (i, k, t) => {
    if (i === 2) return [k % 2 ? "#3d7dff" : "#ff2b3d", 0.25];
    const fast = Math.floor(t * 7 + i) % 2;
    const red = k % 2 === fast;
    return [red ? "#ff2b3d" : "#3d7dff", red ? 4.2 : 3.6];
  };
  return <Fleet parts={parts} count={3} place={place} lights={lights} flash={flash} />;
}

/** Cars on the main road, both ways. */
function Traffic() {
  const colours = ["#f4f6f9", "#1b2633", "#c9ccd2", "#8a1538", "#2b4a7a", "#d8b35a"];
  const fleets = useMemo(() => colours.map((c) => carParts(c)), []);
  return (
    <group>
      {fleets.map((parts, f) => (
        <Fleet
          key={f}
          parts={parts}
          count={2}
          place={(i, world, t) => {
            const east = (f + i) % 2 === 0;
            const k = ((t * (0.032 + f * 0.004) + f * 0.17 + i * 0.5) % 1) * 290 - 145;
            _q.setFromAxisAngle(UP, east ? Math.PI / 2 : -Math.PI / 2);
            world.compose(_p.set(east ? k : -k, 0, ROAD_Z + (east ? -2.6 : 2.6)), _q, _s.set(1, 1, 1));
            return true;
          }}
        />
      ))}
    </group>
  );
}

/** The emergency bay's canopy over the drive-through, with its sign. */
function AmbulanceBay() {
  const sign = useCanvasTexture(
    1024,
    160,
    (g, w, h) => {
      g.fillStyle = "#c8102e";
      g.fillRect(0, 0, w, h);
      g.fillStyle = "#ffffff";
      g.textBaseline = "middle";
      g.font = `800 84px ${FONT}`;
      g.fillText("EMERGENCY", 150, h / 2 + 4);
      g.font = `700 76px ${FONT}`;
      g.textAlign = "right";
      g.direction = "rtl";
      g.fillText("الطوارئ", w - 40, h / 2 + 8);
      g.direction = "ltr";
      g.textAlign = "left";
      g.fillStyle = "rgba(255,255,255,0.45)";
      g.fillRect(712, 34, 3, 92);
      g.fillStyle = "#ffffff";
      g.fillRect(48, 42, 76, 76);
      g.fillStyle = "#c8102e";
      g.fillRect(76, 50, 20, 60);
      g.fillRect(56, 70, 60, 20);
    },
    [],
  );
  return (
    <group>

      <mesh position={[(BAY.x0 + BAY.x1) / 2, BAY.y + 1.45, BAY.z1 + 0.1]}>
        <planeGeometry args={[11.5, 1.8]} />
        <meshBasicMaterial map={sign} toneMapped={false} color={hdr("#ffffff", 1.4)} />
      </mesh>
      <mesh position={[(BAY.x0 + BAY.x1) / 2, BAY.y + 1.45, BAY.z1 - 0.05]}>
        <boxGeometry args={[11.9, 2.0, 0.12]} />
        <meshStandardMaterial color="#20262e" roughness={0.5} />
      </mesh>
      <mesh position={[-44.05, 4.5, 4]} rotation-y={-Math.PI / 2}>
        <planeGeometry args={[6.4, 1.0]} />
        <meshBasicMaterial map={sign} toneMapped={false} color={hdr("#ffffff", 1.4)} />
      </mesh>
    </group>
  );
}

// ---------------------------------------------------------------- the helipad and the air ambulance

function Helipad() {
  const tex = useCanvasTexture(
    1024,
    1024,
    (g, w, h) => {
      g.fillStyle = "#3a4650";
      g.fillRect(0, 0, w, h);
      g.strokeStyle = "#f4f6f8";
      g.lineWidth = 26;
      g.beginPath();
      g.arc(w / 2, h / 2, w * 0.36, 0, Math.PI * 2);
      g.stroke();
      g.strokeStyle = "#f2c230";
      g.lineWidth = 14;
      g.beginPath();
      g.arc(w / 2, h / 2, w * 0.47, 0, Math.PI * 2);
      g.stroke();
      g.fillStyle = "#ffffff";
      g.font = `800 430px ${FONT}`;
      g.textAlign = "center";
      g.textBaseline = "middle";
      g.fillText("H", w / 2, h / 2 + 20);
      g.fillStyle = "#d1202f";
      g.fillRect(w / 2 - 70, h * 0.8, 140, 30);
      g.fillRect(w / 2 - 15, h * 0.8 - 55, 30, 140);
    },
    [],
  );

  const lights = useMemo(() => Array.from({ length: 20 }, (_, k) => {
    const a = (k / 20) * Math.PI * 2;
    return { p: [HELIPAD.x + Math.cos(a) * (HELIPAD.r - 0.25), HELIPAD.y + 0.22, HELIPAD.z + Math.sin(a) * (HELIPAD.r - 0.25)], s: [0.22, 0.12, 0.22], c: hdr("#3dff8a", 2.4) };
  }), []);
  const sock = useRef();
  useFrame(({ clock }) => {
    if (sock.current) sock.current.rotation.y = -0.6 + Math.sin(clock.elapsedTime * 0.7) * 0.25;
  });
  return (
    <group>
      <mesh position={[HELIPAD.x, HELIPAD.y - 0.18, HELIPAD.z]} castShadow receiveShadow>
        <cylinderGeometry args={[HELIPAD.r, HELIPAD.r, 0.36, 48]} />
        <meshStandardMaterial color="#59646e" roughness={0.6} metalness={0.3} />
      </mesh>
      <mesh position={[HELIPAD.x, HELIPAD.y + 0.005, HELIPAD.z]} rotation-x={-Math.PI / 2} receiveShadow>
        <circleGeometry args={[HELIPAD.r - 0.05, 64]} />
        <meshStandardMaterial map={tex} roughness={0.7} />
      </mesh>
      <mesh position={[HELIPAD.x, HELIPAD.y - 0.25, HELIPAD.z]}>
        <cylinderGeometry args={[HELIPAD.r + 1.4, HELIPAD.r, 0.5, 48, 1, true]} />
        <meshStandardMaterial color="#2b3440" roughness={0.8} transparent opacity={0.55} side={THREE.DoubleSide} depthWrite={false} />
      </mesh>
      <Batch items={lights} geometry={GEO.sphereLow} material={MAT.glow} receive={false} />
      <group ref={sock} position={[HELIPAD.x + HELIPAD.r + 0.4, HELIPAD.y + 4.2, HELIPAD.z - 4]}>
        <mesh position-x={0.9} rotation-z={Math.PI / 2 - 0.25}>
          <coneGeometry args={[0.32, 1.8, 16, 1, true]} />
          <meshStandardMaterial color="#ff7a1a" roughness={0.6} side={THREE.DoubleSide} />
        </mesh>
      </group>
    </group>
  );
}

const HELI_IN = new THREE.CatmullRomCurve3([new THREE.Vector3(330, 120, -260), new THREE.Vector3(180, 90, -150), new THREE.Vector3(70, 62, -50), new THREE.Vector3(HELIPAD.x + 8, HELIPAD.y + 14, HELIPAD.z - 2), new THREE.Vector3(HELIPAD.x, HELIPAD.y + 14, HELIPAD.z)]);
const HELI_OUT = new THREE.CatmullRomCurve3([new THREE.Vector3(HELIPAD.x, HELIPAD.y + 14, HELIPAD.z), new THREE.Vector3(HELIPAD.x - 14, HELIPAD.y + 22, HELIPAD.z - 8), new THREE.Vector3(-90, 80, -110), new THREE.Vector3(-300, 130, -260)]);
const HELI_CYCLE = 80;
const PARKED_YAW = -Math.PI / 2 + 0.35;

function Helicopter() {
  const body = useRef();
  const rotor = useRef();
  const tail = useRef();
  const beacon = useRef();
  const disc = useRef();
  const yaw = useRef(PARKED_YAW);
  const spin = useRef(1);
  useFrame(({ clock }, dt) => {
    const g = body.current;
    if (!g) return;
    const c = clock.elapsedTime % HELI_CYCLE;
    let pos;
    let goalYaw = PARKED_YAW;
    let pitch = 0;
    let rpm = 1;
    // On the pad, lift off, away, (gone), back in, and down onto the pad again.
    if (c < 28) {
      pos = new THREE.Vector3(HELIPAD.x, HELIPAD.y + 0.02, HELIPAD.z);
      rpm = 0.45;
    } else if (c < 34) {
      const k = ease((c - 28) / 6);
      pos = new THREE.Vector3(HELIPAD.x, HELIPAD.y + 14 * k + 0.02, HELIPAD.z);
    } else if (c < 50) {
      const u = easeIn((c - 34) / 16);
      pos = HELI_OUT.getPointAt(u);
      const tan = HELI_OUT.getTangentAt(Math.max(0.03, u));
      goalYaw = Math.atan2(tan.x, tan.z);
      pitch = Math.min(0.2, u * 0.6);
    } else if (c < 53) {
      g.visible = false;
      return;
    } else if (c < 73) {
      const u = easeOut((c - 53) / 20);
      pos = HELI_IN.getPointAt(u);
      const tan = HELI_IN.getTangentAt(Math.min(0.97, u));
      goalYaw = c < 70 ? Math.atan2(tan.x, tan.z) : PARKED_YAW;
      pitch = (1 - u) * 0.18;
    } else {
      const k = ease((c - 73) / 7);
      pos = new THREE.Vector3(HELIPAD.x, HELIPAD.y + 14 * (1 - k) + 0.02, HELIPAD.z);
    }
    g.visible = true;
    g.position.copy(pos);
    let d = goalYaw - yaw.current;
    d = Math.atan2(Math.sin(d), Math.cos(d));
    yaw.current += d * Math.min(1, dt * 1.6);
    g.rotation.set(0, yaw.current, 0);
    g.children[0].rotation.x = pitch;
    spin.current += (rpm - spin.current) * Math.min(1, dt * 0.8);
    if (rotor.current) rotor.current.rotation.y += dt * 26 * spin.current;
    if (tail.current) tail.current.rotation.x += dt * 60 * spin.current;
    if (disc.current) disc.current.material.opacity = 0.1 * spin.current;
    if (beacon.current) beacon.current.material.color.setScalar(Math.floor(clock.elapsedTime * 2.5) % 2 ? 5 : 0.4).multiply(new THREE.Color("#ff2b3d"));
  });
  return (
    <group ref={body}>
      <group>
        <mesh position={[0, 1.45, 0.4]} scale={[1.25, 1.2, 2.5]} castShadow>
          <sphereGeometry args={[1, 28, 18]} />
          <meshStandardMaterial color="#f6f7f9" roughness={0.3} metalness={0.1} />
        </mesh>
        <mesh position={[0, 1.62, 1.85]} scale={[1.02, 0.7, 1.1]}>
          <sphereGeometry args={[1, 24, 14, 0, Math.PI * 2, 0, Math.PI / 2.2]} />
          <meshStandardMaterial color="#1d2836" roughness={0.1} metalness={0.5} />
        </mesh>
        <mesh position={[0, 1.1, 0.4]} scale={[1.27, 0.26, 2.3]}>
          <sphereGeometry args={[1, 24, 10]} />
          <meshStandardMaterial color="#d1202f" roughness={0.4} />
        </mesh>
        <mesh position={[0, 1.75, -3.6]} rotation-x={Math.PI / 2 - 0.06}>
          <cylinderGeometry args={[0.2, 0.42, 5.2, 14]} />
          <meshStandardMaterial color="#f6f7f9" roughness={0.3} />
        </mesh>
        <mesh position={[0, 2.5, -6.0]} rotation-x={-0.35}>
          <boxGeometry args={[0.12, 1.5, 0.9]} />
          <meshStandardMaterial color="#d1202f" roughness={0.4} />
        </mesh>
        <mesh position={[0, 1.85, -5.4]}>
          <boxGeometry args={[2.0, 0.08, 0.5]} />
          <meshStandardMaterial color="#f6f7f9" roughness={0.4} />
        </mesh>
        <group ref={tail} position={[0.22, 2.45, -6.05]}>
          {[0, 1].map((k) => (
            <mesh key={k} rotation-x={(k * Math.PI) / 2}>
              <boxGeometry args={[0.04, 1.3, 0.12]} />
              <meshStandardMaterial color="#2b3440" />
            </mesh>
          ))}
        </group>
        {[-0.95, 0.95].map((x) => (
          <group key={x}>
            <mesh position={[x, 0.08, 0.5]} rotation-x={Math.PI / 2}>
              <cylinderGeometry args={[0.07, 0.07, 3.6, 8]} />
              <meshStandardMaterial color="#59636f" metalness={0.6} roughness={0.35} />
            </mesh>
            {[1.4, -0.4].map((z) => (
              <mesh key={z} position={[x * 0.85, 0.5, z]} rotation-z={x > 0 ? 0.35 : -0.35}>
                <cylinderGeometry args={[0.05, 0.05, 0.85, 6]} />
                <meshStandardMaterial color="#59636f" metalness={0.6} roughness={0.35} />
              </mesh>
            ))}
          </group>
        ))}
        <mesh position={[0, 2.68, 0.2]}>
          <cylinderGeometry args={[0.26, 0.34, 0.5, 14]} />
          <meshStandardMaterial color="#d7dde3" roughness={0.4} metalness={0.4} />
        </mesh>
        <group ref={rotor} position={[0, 2.98, 0.2]}>
          {[0, 1, 2, 3].map((k) => (
            <mesh key={k} rotation-y={(k * Math.PI) / 2} position={[0, 0, 0]}>
              <boxGeometry args={[11, 0.05, 0.32]} />
              <meshStandardMaterial color="#2b3440" roughness={0.5} />
            </mesh>
          )).slice(0, 2)}
          <mesh ref={disc} rotation-x={-Math.PI / 2}>
            <circleGeometry args={[5.5, 48]} />
            <meshBasicMaterial color="#c9d3dd" transparent opacity={0.1} depthWrite={false} side={THREE.DoubleSide} />
          </mesh>
        </group>
        <mesh ref={beacon} position={[0, 2.62, -1.0]}>
          <sphereGeometry args={[0.12, 10, 8]} />
          <meshBasicMaterial color="#ff2b3d" toneMapped={false} />
        </mesh>
      </group>
    </group>
  );
}

export default function Vehicles() {
  return (
    <group>
      <AmbulanceBay />
      <Ambulances />
      <Traffic />
      <Helipad />
      <Helicopter />
    </group>
  );
}

/** The static parts of the emergency bay's canopy and of the helipad's deck (drawn with the rest of the campus). */
export function buildBayAndPad() {
  const b = makeBins();
  {
    const { x0, x1, z0, z1, y } = BAY;
    // A glass canopy on a white frame: the ambulances under it stay in sight from above.
    for (const z of [z0 + 0.3, (z0 + z1) / 2, z1 - 0.3]) b.wall([(x0 + x1) / 2, y + 0.3, z], [x1 - x0, 0.5, 0.5], "#f4f6f8");
    for (const x of [x0 + 0.3, x1 - 0.3]) b.wall([x, y + 0.3, (z0 + z1) / 2], [0.5, 0.5, z1 - z0], "#f4f6f8");
    b.glassTint([(x0 + x1) / 2, y + 0.42, (z0 + z1) / 2], [x1 - x0 - 0.6, 0.06, z1 - z0 - 0.6]);
    for (const x of [x0 + 0.6, (x0 + x1) / 2 - 2.4]) for (const z of [z0 + 0.6, z1 - 0.6]) b.wall([x, y / 2, z], [0.5, y, 0.5], "#e9edf2");
    b.paint([(x0 + x1) / 2, y + 0.3, z1 + 0.05], [x1 - x0, 0.62, 0.06], "#c8102e");
    b.floor([-49, 0.06, 3.2], [9, 0.04, 12.5], "#9aa3ad");
  }
  {
    const { x, y, z, r } = HELIPAD;
    for (let k = 0; k < 8; k++) {
      const a = (k / 8) * Math.PI * 2;
      b.steel([x + Math.cos(a) * r * 0.6, (TWR_ROOF + y) / 2, z + Math.sin(a) * r * 0.55], [0.32, y - TWR_ROOF, 0.32], "#b9c3cd");
    }
    b.steel([x, y - 0.55, z], [r * 1.6, 0.3, 0.4], "#aeb9c5");
    b.steel([x, y - 0.55, z], [0.4, 0.3, r * 1.5], "#aeb9c5");
    b.steel([x - r - 0.8, (TWR_ROOF + y) / 2, z + 3], [1.4, y - TWR_ROOF, 0.9], "#c4cdd6");
    // Windsock pole.
    b.steel([x + r + 0.4, y + 2.2, z - 4], [0.08, 4.4, 0.08], "#d6dde4");
  }
  return b.bins;
}