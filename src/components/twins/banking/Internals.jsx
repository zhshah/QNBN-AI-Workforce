// Inside the ATM, seen through the X-ray: the CEN IV safe, four cash cassettes (QAR 500, 200, 100, 50) whose note stacks
// follow the live levels, the pick module whose rollers spin while dispensing (red on a pick fault), the transport belts
// carrying the notes up to the presenter, the recycler's validator and deposit cassette, the reject bin, the receipt
// printer with a paper roll as big as the paper left, the PC core, the UPS (glowing on battery), the router with its
// signal, and the sensors (climate, seismic and tilt, safe door contact).
import { useEffect, useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";
import { glow, useKit } from "./kit.js";
import { ATM, CASSETTE, SAFE, SLOT } from "./layout.js";
import { NOTES, denomTexture } from "./textures.js";
import { notesInFlight, PICKS } from "./timeline.js";
import Batch, { pickBox } from "./Batch.jsx";
import { BOXES } from "./layout.js";

const alarmed = (a) => Boolean(a && (a.alarm || a.status === "alarm"));
export const valueOf = (assets, id, key, fallback) => {
  const v = assets?.[id]?.values?.[key];
  return Number.isFinite(v) ? v : fallback;
};
const STACK_MAX = 0.33;
const DYN = { dynamic: true };
const INSIDE = ["dispenser", "cassettes", "validator", "deposit-cassette", "reject-bin", "transport", "presenter", "safe", "receipt-printer", "network", "ups", "pc-core", "climate", "card-reader"];
const select = (id, onSelect) => ({
  onClick: (e) => {
    e.stopPropagation();
    onSelect?.(id);
  },
  onPointerOver: (e) => {
    e.stopPropagation();
    document.body.style.cursor = "pointer";
  },
  onPointerOut: () => {
    document.body.style.cursor = "";
  },
});

/** The path a picked note takes from cassette `i` to the presenter behind the cash shutter. */
function notePath(i) {
  const x = CASSETTE.xs[i];
  return new THREE.CatmullRomCurve3([
    new THREE.Vector3(x, 0.5, -0.25),
    new THREE.Vector3(x, 0.585, -0.25),
    new THREE.Vector3(x * 0.55, 0.64, -0.17),
    new THREE.Vector3(0.0, 0.665, -0.085),
    new THREE.Vector3(0.0, 0.8, -0.065),
    new THREE.Vector3(0.0, 0.905, -0.045),
    new THREE.Vector3(0.0, 0.935, 0.0),
    new THREE.Vector3(0.0, 0.935, 0.06),
  ]);
}

function useGeometries() {
  const g = useMemo(() => {
    const helix = new THREE.CatmullRomCurve3(Array.from({ length: 60 }, (_, i) => new THREE.Vector3(Math.cos(i * 0.9) * 0.016, i / 59, Math.sin(i * 0.9) * 0.016)));
    // Cables between the modules, merged into one mesh.
    const cablePaths = [
      [[-0.12, 1.2, -0.42], [0.05, 1.14, -0.2], [0.18, 1.16, -0.1]],
      [[-0.05, 1.2, -0.42], [0.1, 1.05, -0.3], [0.2, 0.98, -0.16]],
      [[0.0, 1.4, -0.45], [-0.05, 1.47, -0.52], [-0.14, 1.462, -0.6]],
      [[-0.19, 0.98, -0.45], [-0.15, 1.1, -0.45], [-0.12, 1.2, -0.45]],
      [[-0.2, 1.2, -0.42], [-0.22, 1.0, -0.2], [-0.2, 0.92, -0.08]],
      [[0.26, 0.6, -0.25], [0.3, 0.7, -0.3], [0.3, 0.8, -0.4], [0.1, 1.2, -0.45]],
    ].map((pts) => new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts.map((p) => new THREE.Vector3(...p))), 24, 0.0045, 6, false));
    const cables = mergeGeometries(cablePaths);
    cablePaths.forEach((c) => c.dispose());
    const shape = new THREE.Shape();
    for (let i = 0; i < 7; i++) {
      const a = (i / 7) * Math.PI * 2;
      shape.moveTo(0, 0);
      shape.absarc(0, 0, 0.034, a, a + 0.55, false);
      shape.lineTo(0, 0);
    }
    const out = {
      box: new THREE.BoxGeometry(1, 1, 1),
      rbox: new RoundedBoxGeometry(1, 1, 1, 2, 0.06),
      cyl: new THREE.CylinderGeometry(1, 1, 1, 24),
      roller: new THREE.CylinderGeometry(0.012, 0.012, 0.088, 16).rotateZ(Math.PI / 2),
      plane: new THREE.PlaneGeometry(1, 1),
      note: new THREE.PlaneGeometry(0.17, 0.074),
      spring: new THREE.TubeGeometry(helix, 120, 0.0016, 5, false),
      cables,
      fan: new THREE.ShapeGeometry(shape, 4),
      disc: new THREE.CircleGeometry(1, 24),
    };
    out.paths = CASSETTE.xs.map((_, i) => notePath(i));
    return out;
  }, []);
  useEffect(() => () => Object.values(g).forEach((x) => x?.isBufferGeometry && x.dispose()), [g]);
  return g;
}

/** A cash cassette: smoked shell, frames, the denomination tag and its stack of notes (height = level). */
function Cassette({ i, level, g, kit, warn, onSelect }) {
  const value = CASSETTE.values[i];
  const n = NOTES[value];
  const x = CASSETTE.xs[i];
  const { mat } = kit;
  const tagTex = useMemo(() => denomTexture(value), [value]);
  const tagMat = useMemo(() => new THREE.MeshBasicMaterial({ map: tagTex, toneMapped: false, clippingPlanes: [kit.clip.below] }), [tagTex, kit]);
  const stackMats = useMemo(() => {
    const edge = mat.noteEdges[value];
    const face = mat.notes[value];
    return [edge, edge, face, face, edge, edge];
  }, [mat, value]);
  useEffect(
    () => () => {
      tagTex.dispose();
      tagMat.dispose();
    },
    [tagTex, tagMat],
  );
  const stack = useRef();
  const shown = useRef(level);
  useFrame((_, dt) => {
    shown.current += (level - shown.current) * Math.min(1, dt * 2.5);
    const h = STACK_MAX * Math.max(0.01, shown.current / 100);
    if (stack.current) {
      stack.current.scale.y = h;
      stack.current.position.y = CASSETTE.y0 + 0.018 + h / 2;
    }
  });
  const zc = CASSETTE.z;
  const front = zc + CASSETTE.d / 2;
  return (
    <group {...select("cassettes", onSelect)}>
      {/* Smoked polycarbonate shell; frame at the bottom and the pick end. */}
      <mesh userData={DYN} geometry={g.box} material={warn ? mat.cassetteWarn : mat.cassette} position={[x, CASSETTE.y0 + CASSETTE.h / 2, zc]} scale={[CASSETTE.w, CASSETTE.h, CASSETTE.d]} renderOrder={3} />
      <mesh geometry={g.box} material={mat.cassetteFrame} position={[x, CASSETTE.y0 + 0.008, zc]} scale={[CASSETTE.w + 0.004, 0.016, CASSETTE.d + 0.004]} />
      <mesh geometry={g.box} material={mat.cassetteFrame} position={[x, CASSETTE.y0 + CASSETTE.h - 0.014, zc]} scale={[CASSETTE.w + 0.004, 0.028, CASSETTE.d + 0.004]} />
      <mesh ref={stack} userData={DYN} geometry={g.box} material={stackMats} position={[x, CASSETTE.y0 + 0.1, zc]} rotation={[0, Math.PI / 2, 0]} scale={[n.size[0], 0.1, n.size[1]]} />
      {/* Handle with the denomination tag, and the level gauge's track on the front. */}
      <mesh geometry={g.box} material={mat.cassetteFrame} position={[x, CASSETTE.y0 + CASSETTE.h - 0.06, front + 0.01]} scale={[0.07, 0.03, 0.02]} />
      <mesh geometry={g.plane} material={tagMat} position={[x, CASSETTE.y0 + CASSETTE.h - 0.11, front + 0.003]} scale={[0.1, 0.0375, 1]} />
      <mesh geometry={g.box} material={mat.chip} position={[x + 0.043, CASSETTE.y0 + 0.2, front + 0.003]} scale={[0.012, 0.37, 0.003]} />
    </group>
  );
}

/** The four cassettes' moving parts, instanced: pusher plates, springs and the glowing level gauges. */
function CassetteRigs({ levels, g, kit, cashLens }) {
  const { mat } = kit;
  const barMat = useMemo(() => glow("#ffffff", 1, { clippingPlanes: [kit.clip.below] }), [kit]);
  useEffect(() => () => barMat.dispose(), [barMat]);
  const refs = { pusher: useRef(), spring: useRef(), bar: useRef() };
  const shown = useRef([...levels]);
  const tmp = useMemo(() => ({ o: new THREE.Object3D(), c: new THREE.Color() }), []);
  useFrame((_, dt) => {
    const front = CASSETTE.z + CASSETTE.d / 2;
    const y0 = CASSETTE.y0 + 0.018;
    const top = CASSETTE.y0 + CASSETTE.h - 0.028;
    CASSETTE.xs.forEach((x, i) => {
      shown.current[i] += (levels[i] - shown.current[i]) * Math.min(1, dt * 2.5);
      const k = Math.max(0.01, shown.current[i] / 100);
      const h = STACK_MAX * k;
      const { o, c } = tmp;
      o.rotation.set(0, 0, 0);
      o.position.set(x, y0 + h + 0.004, CASSETTE.z);
      o.scale.set(0.098, 0.006, 0.18);
      o.updateMatrix();
      refs.pusher.current?.setMatrixAt(i, o.matrix);
      const from = y0 + h + 0.008;
      o.position.set(x, from, CASSETTE.z);
      o.scale.set(1, Math.max(0.005, top - from), 1);
      o.updateMatrix();
      refs.spring.current?.setMatrixAt(i, o.matrix);
      o.position.set(x + 0.043, CASSETTE.y0 + 0.02 + (0.36 * k) / 2, front + 0.005);
      o.scale.set(0.008, Math.max(0.002, 0.36 * k), 0.002);
      o.updateMatrix();
      refs.bar.current?.setMatrixAt(i, o.matrix);
      c.set(k < 0.15 ? "#ff3d4f" : k < 0.3 ? "#ffae3d" : "#3fe08f").multiplyScalar(cashLens ? 3.2 : 2.2);
      refs.bar.current?.setColorAt(i, c);
    });
    for (const r of Object.values(refs)) if (r.current) r.current.instanceMatrix.needsUpdate = true;
    if (refs.bar.current?.instanceColor) refs.bar.current.instanceColor.needsUpdate = true;
  });
  return (
    <group>
      <instancedMesh ref={refs.pusher} args={[g.box, mat.frameLight, 4]} frustumCulled={false} />
      <instancedMesh ref={refs.spring} args={[g.spring, mat.steelIn, 4]} frustumCulled={false} />
      <instancedMesh ref={refs.bar} args={[g.box, barMat, 4]} frustumCulled={false} />
    </group>
  );
}

/** A row of status lights as one instanced mesh: `lit` of `count` in `color`, the rest dark. */
function LightBar({ count, lit, color, at, step, size, kit, pulse = false }) {
  const mat = useMemo(() => glow("#ffffff", 1, { clippingPlanes: [kit.clip.below] }), [kit]);
  useEffect(() => () => mat.dispose(), [mat]);
  const ref = useRef();
  const tmp = useMemo(() => ({ o: new THREE.Object3D(), c: new THREE.Color() }), []);
  useEffect(() => {
    const m = ref.current;
    if (!m) return;
    for (let i = 0; i < count; i++) {
      tmp.o.position.set(at[0] + step[0] * i, at[1] + step[1] * i, at[2]);
      tmp.o.scale.set(size[0], size[1] + (size[3] ?? 0) * i, size[2]);
      tmp.o.updateMatrix();
      m.setMatrixAt(i, tmp.o.matrix);
    }
    m.instanceMatrix.needsUpdate = true;
  }, [count, at, step, size, tmp]);
  useFrame(({ clock }) => {
    const m = ref.current;
    if (!m) return;
    const k = pulse ? 2.4 + 2.4 * (0.5 + 0.5 * Math.sin(clock.elapsedTime * 5)) : 2.4;
    for (let i = 0; i < count; i++) {
      if (i < lit) tmp.c.set(color).multiplyScalar(k);
      else tmp.c.set("#15181d");
      m.setColorAt(i, tmp.c);
    }
    if (m.instanceColor) m.instanceColor.needsUpdate = true;
  });
  return <instancedMesh ref={ref} args={[undefined, mat, count]} frustumCulled={false}><boxGeometry /></instancedMesh>;
}

/** The deposit cassette's notes: a mixed stack as high as it is full. */
function DepositStack({ fill, g, mat }) {
  const ref = useRef();
  const shown = useRef(fill);
  const mats = useMemo(() => [mat.noteEdges[100], mat.noteEdges[100], mat.notes[200], mat.notes[100], mat.noteEdges[200], mat.noteEdges[200]], [mat]);
  useFrame((_, dt) => {
    shown.current += (fill - shown.current) * Math.min(1, dt * 2.5);
    const h = 0.36 * Math.max(0.01, shown.current / 100);
    if (ref.current) {
      ref.current.scale.y = h;
      ref.current.position.y = 0.133 + h / 2;
    }
  });
  return <mesh ref={ref} userData={DYN} geometry={g.box} material={mats} position={[-0.16, 0.2, -0.6]} scale={[0.17, 0.1, 0.074]} rotation={[0, Math.PI / 2, 0]} />;
}

export default function Internals({ assets, live, flags, onSelect, lens }) {
  const kit = useKit();
  const { mat, clip } = kit;
  const g = useGeometries();
  const leds = useMemo(() => {
    const inside = { clippingPlanes: [clip.below] };
    return {
      green: glow("#2fe08a", 3, inside),
      cyan: glow("#56d8ff", 3.2, inside),
      red: glow("#ff3344", 4, inside),
      amber: glow("#ffae3d", 3.4, inside),
      ups: glow("#2fe08a", 2.4, inside),
      rollerHot: new THREE.MeshStandardMaterial({ color: "#ff2a3a", emissive: "#ff1f33", emissiveIntensity: 2.6, roughness: 0.5, ...inside }),
      optic: glow("#56d8ff", 2.6, inside),
      routerLed: glow("#2fe08a", 4, inside),
      service: glow("#2fe08a", 3, inside),
      door: glow("#2fe08a", 3, inside),
      paperLow: glow("#ffae3d", 2.2, { ...inside, transparent: true, opacity: 0, depthWrite: false }),
      upsHalo: glow("#ffb02e", 2.2, { ...inside, transparent: true, opacity: 0, depthWrite: false }),
      netHalo: new THREE.SpriteMaterial({ map: kit.tex.glow, color: new THREE.Color("#ff3344").multiplyScalar(2.5), transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false, ...inside }),
      cassetteWarn: (() => {
        const m = mat.cassette.clone();
        m.color.set("#5a4220");
        m.emissive = new THREE.Color("#ff9a1f");
        m.emissiveIntensity = 0.3;
        m.opacity = 0.4;
        return m;
      })(),
    };
  }, [kit]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => Object.values(leds).forEach((m) => m.dispose()), [leds]);
  const mats = useMemo(() => ({ ...mat, cassetteWarn: leds.cassetteWarn }), [mat, leds]);

  const on = (id) => alarmed(assets?.[id]);
  const v = (id, key, fb) => valueOf(assets, id, key, fb);
  const levels = [v("cassettes", "qar500", 58), v("cassettes", "qar200", 64), v("cassettes", "qar100", 61), v("cassettes", "qar50", 70)];
  const paper = v("receipt-printer", "paper", 64);
  const depositFill = v("deposit-cassette", "fill", 41);
  const charge = v("ups", "charge", 100);
  const cashLens = lens === "cash";
  const kitWithWarn = useMemo(() => ({ ...kit, mat: mats }), [kit, mats]);

  const rollers = useRef();
  const transportRollers = useRef();
  const flying = useRef([]);
  const presenter = useRef();
  const fanRef = useRef();
  const roll = useRef();
  const scatter = useRef();
  const state = useRef({ angle: 0, roll: paper });
  const tmp = useMemo(() => ({ o: new THREE.Object3D(), m: new THREE.Matrix4(), X: new THREE.Vector3(1, 0, 0), Y: new THREE.Vector3(), Z: new THREE.Vector3() }), []);

  // Pick rollers: two per cassette over its pick end; transport rollers along the belt path.
  const rollerAt = useMemo(() => CASSETTE.xs.flatMap((x) => [[x, 0.575, -0.135], [x, 0.575, -0.365]]), []);
  const transportAt = useMemo(() => [[0, 0.665, -0.085], [0, 0.79, -0.066], [0, 0.905, -0.046]], []);

  useFrame(({ clock }, dt) => {
    const s = live?.current;
    if (!s) return;
    const time = clock.elapsedTime;
    const pulse = (hz) => 0.5 + 0.5 * Math.sin(time * Math.PI * 2 * hz);
    const st = state.current;
    const spinning = on("dispenser") ? 0.15 * Math.sin(time * 9) : s.picking;
    st.angle += dt * 22 * spinning;
    const r = rollers.current;
    if (r) {
      rollerAt.forEach((p, i) => {
        tmp.o.position.set(...p);
        tmp.o.rotation.set(st.angle * (i % 2 ? -1 : 1), 0, 0);
        tmp.o.updateMatrix();
        r.setMatrixAt(i, tmp.o.matrix);
      });
      r.instanceMatrix.needsUpdate = true;
    }
    const tr = transportRollers.current;
    if (tr) {
      transportAt.forEach((p, i) => {
        tmp.o.rotation.set(st.angle, 0, 0);
        tmp.o.position.set(p[0] - 0.05, p[1], p[2]);
        tmp.o.scale.set(0.4, 1, 1);
        tmp.o.updateMatrix();
        tr.setMatrixAt(i * 2, tmp.o.matrix);
        tmp.o.position.set(p[0] + 0.05, p[1], p[2]);
        tmp.o.updateMatrix();
        tr.setMatrixAt(i * 2 + 1, tmp.o.matrix);
      });
      tmp.o.scale.set(1, 1, 1);
      tr.instanceMatrix.needsUpdate = true;
    }
    // Notes in flight along the belts.
    const flight = notesInFlight(s.t);
    flight.forEach((f, i) => {
      const m = flying.current[i];
      if (!m) return;
      m.visible = Boolean(f) && s.phase === "counting";
      if (!m.visible) return;
      const path = g.paths[f.cassette];
      const p = path.getPointAt(f.k);
      tmp.Y.copy(path.getTangentAt(f.k));
      tmp.Y.addScaledVector(tmp.X, -tmp.Y.dot(tmp.X)).normalize();
      tmp.Z.crossVectors(tmp.X, tmp.Y).normalize();
      tmp.m.makeBasis(tmp.X, tmp.Y, tmp.Z);
      m.quaternion.setFromRotationMatrix(tmp.m);
      m.position.copy(p);
    });
    // The bundle forming in the presenter.
    if (presenter.current) {
      const n = s.presenterCount;
      presenter.current.visible = n > 0;
      const h = Math.max(0.0008, n * 0.0011);
      presenter.current.scale.y = h;
      presenter.current.position.y = 0.926 + h / 2;
    }
    if (fanRef.current) fanRef.current.rotation.z += dt * (flags.dark ? 6 : 14);
    st.roll += (paper - st.roll) * Math.min(1, dt * 2);
    if (roll.current) {
      const rad = 0.014 + 0.044 * Math.max(0.02, st.roll / 100);
      roll.current.scale.set(rad, 0.082, rad);
    }
    const ups = on("ups");
    leds.ups.color.set(ups ? "#ffb02e" : "#2fe08a").multiplyScalar(ups ? 2.5 + 3 * pulse(0.8) : 2.2);
    leds.upsHalo.opacity = ups ? 0.18 + 0.3 * pulse(0.8) : 0;
    const net = on("network");
    leds.netHalo.opacity = net ? 0.35 + 0.6 * (Math.sin(time * 12) > 0 ? 1 : 0.15) : 0;
    leds.routerLed.color.set(net ? "#ff3344" : "#2fe08a").multiplyScalar(net ? 5 * (Math.sin(time * 12) > 0 ? 1 : 0.1) : 4 * (Math.sin(time * 25) > 0.6 ? 0.4 : 1));
    leds.service.color.set(on("pc-core") ? "#ffae3d" : "#2fe08a").multiplyScalar(on("pc-core") ? 2 + 3 * pulse(1) : 3);
    leds.door.color.set(on("safe") ? "#ff3344" : "#2fe08a").multiplyScalar(on("safe") ? 3 + 3 * pulse(1.5) : 3);
    leds.optic.color.set(on("validator") ? "#ffae3d" : "#56d8ff").multiplyScalar(on("validator") ? 1.6 + 1.2 * pulse(0.7) : 2.6);
    leds.paperLow.opacity = on("receipt-printer") ? 0.2 + 0.35 * pulse(0.9) : 0;
    leds.cassetteWarn.emissiveIntensity = 0.12 + 0.3 * pulse(0.6);
    if (scatter.current) scatter.current.visible = on("validator");
  });

  // Signal bars on the router (4G backup): as many lit as the signal is good.
  const lte = v("network", "lte", -71);
  const barsLit = on("network") ? 0 : lte > -75 ? 4 : lte > -90 ? 3 : lte > -105 ? 2 : 1;
  const sx = SAFE.x;
  const pcb = mat.pcb;

  const pick = (point) => {
    const id = pickBox(point, BOXES, INSIDE);
    if (id) onSelect?.(id);
  };

  return (
    <Batch onPick={pick}>
      {/* The safe: thick walls in X-ray, its floor and roof. */}
      <group {...select("safe", onSelect)}>
        <mesh geometry={g.box} material={mat.ghostSafe} position={[0, (SAFE.y0 + SAFE.y1) / 2, (SAFE.z0 - 0.045) / 2]} scale={[sx * 2 - 0.004, SAFE.y1 - SAFE.y0 - 0.004, -SAFE.z0 - 0.05]} renderOrder={2} />
        <mesh geometry={g.box} material={mat.steelIn} position={[0, SAFE.y1 - 0.012, -0.4]} scale={[sx * 2 - 0.01, 0.02, 0.7]} />
        <mesh geometry={g.box} material={mat.steelIn} position={[0, 0.097, -0.4]} scale={[sx * 2 - 0.01, 0.02, 0.7]} />
        {/* The door's contact sensor. */}
        <mesh geometry={g.box} material={mat.chip} position={[0.3, 0.6, -0.06]} scale={[0.03, 0.04, 0.02]} />
        <mesh geometry={g.box} material={leds.door} position={[0.3, 0.6, -0.049]} scale={[0.006, 0.006, 0.003]} />
        {/* Seismic and tilt sensor on the safe's roof. */}
        <mesh geometry={g.rbox} material={mat.battery} position={[0.2, SAFE.y1 - 0.04, -0.62]} scale={[0.07, 0.03, 0.05]} />
        <mesh geometry={g.box} material={leds.cyan} position={[0.2, SAFE.y1 - 0.04, -0.594]} scale={[0.01, 0.004, 0.002]} />
      </group>

      {CASSETTE.xs.map((_, i) => (
        <Cassette key={i} i={i} level={levels[i]} g={g} kit={kitWithWarn} warn={on("cassettes")} onSelect={onSelect} />
      ))}
      <CassetteRigs levels={levels} g={g} kit={kit} cashLens={cashLens} />

      {/* Pick module: plate, rollers (red on a pick fault), motor and its board. */}
      <group {...select("dispenser", onSelect)}>
        <mesh geometry={g.box} material={mat.frame} position={[0, 0.552, -0.25]} scale={[0.56, 0.01, 0.37]} />
        <mesh geometry={g.box} material={mat.frame} position={[-0.285, 0.59, -0.25]} scale={[0.012, 0.08, 0.37]} />
        <mesh geometry={g.box} material={mat.frame} position={[0.285, 0.59, -0.25]} scale={[0.012, 0.08, 0.37]} />
        <instancedMesh key={on("dispenser") ? "hot" : "ok"} ref={rollers} args={[g.roller, on("dispenser") ? leds.rollerHot : mat.rubberIn, rollerAt.length]} />
        <mesh geometry={g.cyl} material={mat.steelIn} position={[0.26, 0.6, -0.42]} rotation={[0, 0, Math.PI / 2]} scale={[0.024, 0.06, 0.024]} />
        <mesh geometry={g.box} material={pcb} position={[-0.25, 0.6, -0.43]} scale={[0.08, 0.05, 0.004]} />
        <mesh userData={DYN} geometry={g.box} material={on("dispenser") ? leds.red : leds.green} position={[-0.25, 0.61, -0.427]} scale={[0.008, 0.008, 0.003]} />
      </group>

      {/* Transport: belts up to the presenter, rollers, notes in flight. */}
      <group {...select("transport", onSelect)}>
        {[-0.05, 0.05].map((x) => (
          <group key={x}>
            <mesh geometry={g.box} material={mat.belt} position={[x, 0.785, -0.068]} scale={[0.014, 0.25, 0.004]} rotation={[0.16, 0, 0]} />
            <mesh geometry={g.box} material={mat.belt} position={[x, 0.645, -0.17]} scale={[0.014, 0.004, 0.19]} rotation={[-0.35, 0, 0]} />
          </group>
        ))}
        <instancedMesh ref={transportRollers} args={[g.roller, mat.rubberIn, 6]} />
        {PICKS.map((p, i) => (
          <mesh key={i} ref={(m) => (flying.current[i] = m)} userData={DYN} geometry={g.note} material={mat.notes[CASSETTE.values[p.cassette]]} visible={false} />
        ))}
      </group>
      {/* The presenter behind the shutter, with the bundle forming in it. */}
      <group {...select("presenter", onSelect)}>
        <mesh geometry={g.box} material={mat.frame} position={[0, 0.915, 0.025]} scale={[0.23, 0.008, 0.16]} />
        <mesh geometry={g.box} material={mat.frame} position={[-0.118, 0.94, 0.025]} scale={[0.006, 0.05, 0.16]} />
        <mesh geometry={g.box} material={mat.frame} position={[0.118, 0.94, 0.025]} scale={[0.006, 0.05, 0.16]} />
        <mesh ref={presenter} userData={DYN} geometry={g.box} material={[mat.noteEdges[500], mat.noteEdges[500], mat.notes[500], mat.notes[500], mat.noteEdges[500], mat.noteEdges[500]]} position={[0, 0.93, 0.05]} scale={[0.17, 0.004, 0.074]} visible={false} />
      </group>

      {/* Recycler: the validator behind the deposit slot (its optics turn amber when dusty) and the deposit cassette. */}
      <group {...select("validator", onSelect)}>
        <mesh geometry={g.rbox} material={mat.frame} position={[SLOT.deposit[0], 0.905, -0.04]} scale={[0.14, 0.07, 0.2]} />
        <mesh geometry={g.box} material={leds.optic} position={[SLOT.deposit[0], 0.9415, -0.04]} scale={[0.11, 0.003, 0.012]} />
        <mesh geometry={g.box} material={pcb} position={[SLOT.deposit[0] - 0.072, 0.905, -0.04]} scale={[0.004, 0.06, 0.16]} />
        <group ref={scatter} visible={false} userData={DYN}>
          {[0, 1, 2, 3, 4, 5].map((i) => (
            <mesh key={i} geometry={g.box} material={leds.amber} position={[SLOT.deposit[0] - 0.045 + i * 0.018, 0.947 + (i % 2) * 0.006, -0.04 + ((i * 7) % 5) * 0.006]} scale={[0.003, 0.003, 0.003]} />
          ))}
        </group>
        <mesh geometry={g.box} material={mat.belt} position={[SLOT.deposit[0], 0.84, -0.12]} scale={[0.012, 0.12, 0.004]} />
      </group>
      <group {...select("deposit-cassette", onSelect)}>
        <mesh userData={DYN} geometry={g.box} material={on("deposit-cassette") ? leds.cassetteWarn : mat.cassette} position={[-0.16, 0.325, -0.6]} scale={[0.25, 0.42, 0.24]} renderOrder={3} />
        <mesh geometry={g.box} material={mat.cassetteFrame} position={[-0.16, 0.123, -0.6]} scale={[0.254, 0.016, 0.244]} />
        <mesh geometry={g.box} material={mat.cassetteFrame} position={[-0.16, 0.522, -0.6]} scale={[0.254, 0.026, 0.244]} />
        <DepositStack fill={depositFill} g={g} mat={mat} />
      </group>

      {/* Reject bin: a few notes lying loose. */}
      <group {...select("reject-bin", onSelect)}>
        <mesh geometry={g.box} material={mat.cassette} position={[0.17, 0.66, -0.6]} scale={[0.22, 0.12, 0.24]} renderOrder={3} />
        <mesh geometry={g.box} material={mat.cassetteFrame} position={[0.17, 0.603, -0.6]} scale={[0.224, 0.008, 0.244]} />
        {[0, 1, 2].map((i) => (
          <mesh key={i} geometry={g.note} material={mat.notes[[200, 100, 500, 50, 200][i]]} position={[0.15 + (i % 2) * 0.03, 0.61 + i * 0.003, -0.6 + (i - 2) * 0.02]} rotation={[-Math.PI / 2, 0, 0.3 * (i - 2)]} scale={0.9} />
        ))}
      </group>

      {/* Receipt printer and its paper roll (its radius follows the paper left). */}
      <group {...select("receipt-printer", onSelect)}>
        <mesh geometry={g.rbox} material={mat.frame} position={[SLOT.receipt[0], 0.95, 0.06]} scale={[0.1, 0.05, 0.09]} />
        <mesh geometry={g.box} material={pcb} position={[SLOT.receipt[0], 0.977, 0.06]} scale={[0.09, 0.004, 0.08]} />
        <mesh ref={roll} userData={DYN} geometry={g.cyl} material={mat.paperIn} position={[SLOT.receipt[0], 0.99, -0.085]} rotation={[0, 0, Math.PI / 2]} scale={[0.05, 0.082, 0.05]} />
        <mesh geometry={g.cyl} material={mat.frameLight} position={[SLOT.receipt[0], 0.99, -0.085]} rotation={[0, 0, Math.PI / 2]} scale={[0.012, 0.086, 0.012]} />
        <mesh geometry={g.box} material={mat.paperIn} position={[SLOT.receipt[0], 0.975, -0.012]} scale={[0.078, 0.001, 0.13]} rotation={[0.25, 0, 0]} />
        <mesh geometry={g.box} material={mat.frame} position={[SLOT.receipt[0], 0.928, -0.085]} scale={[0.1, 0.008, 0.13]} />
        <mesh geometry={g.box} material={leds.paperLow} position={[SLOT.receipt[0], 0.99, -0.085]} scale={[0.1, 0.075, 0.075]} />
      </group>

      {/* Card reader module behind the bezel (an open frame: the card shows inside it), and the EPP's body. */}
      <group {...select("card-reader", onSelect)}>
        <mesh geometry={g.box} material={mat.frame} position={[SLOT.card[0] - 0.045, SLOT.card[1], 0.03]} scale={[0.006, 0.04, 0.25]} />
        <mesh geometry={g.box} material={mat.frame} position={[SLOT.card[0] + 0.045, SLOT.card[1], 0.03]} scale={[0.006, 0.04, 0.25]} />
        <mesh geometry={g.box} material={pcb} position={[SLOT.card[0], SLOT.card[1] + 0.024, 0.03]} scale={[0.096, 0.004, 0.24]} />
        <mesh geometry={g.box} material={mat.chip} position={[SLOT.card[0] + 0.01, SLOT.card[1] + 0.028, 0.0]} scale={[0.03, 0.004, 0.03]} />
        <mesh geometry={g.box} material={mat.frame} position={[SLOT.card[0], SLOT.card[1] - 0.022, 0.03]} scale={[0.096, 0.004, 0.25]} />
      </group>
      <mesh geometry={g.box} material={mat.frame} position={[0, 1.035, 0.22]} scale={[0.11, 0.03, 0.1]} rotation={[0.28, 0, 0]} />

      {/* PC core with its fan, board and service light. */}
      <group {...select("pc-core", onSelect)}>
        <mesh geometry={g.rbox} material={mat.frame} position={[-0.12, 1.32, -0.55]} scale={[0.28, 0.24, 0.26]} />
        <mesh geometry={g.box} material={pcb} position={[0.022, 1.32, -0.55]} scale={[0.004, 0.2, 0.22]} />
        {[
          [1.37, -0.6],
          [1.3, -0.5],
          [1.26, -0.6],
        ].map(([y, z], i) => (
          <mesh key={i} geometry={g.box} material={mat.chip} position={[0.026, y, z]} scale={[0.004, 0.035, 0.035]} />
        ))}
        <mesh geometry={g.disc} material={mat.chip} position={[-0.12, 1.32, -0.4185]} scale={0.04} />
        <mesh ref={fanRef} userData={DYN} geometry={g.fan} material={mat.frame} position={[-0.12, 1.32, -0.417]} />
        <mesh geometry={g.box} material={leds.service} position={[-0.235, 1.42, -0.418]} scale={[0.012, 0.006, 0.002]} />
        <mesh geometry={g.box} material={leds.green} position={[-0.215, 1.42, -0.418]} scale={[0.006, 0.006, 0.002]} />
      </group>
      <mesh geometry={g.cables} material={mat.cable} />

      {/* UPS: battery pack with its charge lights, glowing amber on battery. */}
      <group {...select("ups", onSelect)}>
        <mesh geometry={g.rbox} material={mat.battery} position={[-0.19, 0.9, -0.56]} scale={[0.2, 0.15, 0.28]} />
        <LightBar count={4} lit={Math.ceil(charge / 25)} color={on("ups") ? "#ffb02e" : "#2fe08a"} pulse={on("ups")} at={[-0.25, 0.93, -0.418]} step={[0.022, 0]} size={[0.016, 0.008, 0.003]} kit={kit} />
        <mesh geometry={g.box} material={leds.upsHalo} position={[-0.19, 0.9, -0.56]} scale={[0.23, 0.18, 0.31]} />
      </group>

      {/* Router with two antennas, its link light and the 4G signal bars. */}
      <group {...select("network", onSelect)}>
        <mesh geometry={g.rbox} material={mat.battery} position={[-0.2, 1.4575, -0.6]} scale={[0.13, 0.035, 0.1]} />
        <mesh geometry={g.box} material={mat.chip} position={[-0.25, 1.492, -0.64]} rotation={[0, 0, 0.25]} scale={[0.008, 0.042, 0.012]} />
        <mesh geometry={g.box} material={mat.chip} position={[-0.15, 1.492, -0.64]} rotation={[0, 0, -0.25]} scale={[0.008, 0.042, 0.012]} />
        <mesh geometry={g.box} material={leds.routerLed} position={[-0.245, 1.4585, -0.5495]} scale={[0.022, 0.006, 0.002]} />
        <LightBar count={4} lit={barsLit} color={on("network") ? "#ff3344" : "#3fe08f"} at={[-0.205, 1.4505, -0.5495]} step={[0.009, 0.0025]} size={[0.006, 0.005, 0.002, 0.005]} kit={kit} />
        <sprite position={[-0.21, 1.46, -0.53]} scale={[0.16, 0.16, 1]} material={leds.netHalo} />
      </group>

      {/* Climate sensor on the cabinet's inner wall. */}
      <group {...select("climate", onSelect)}>
        <mesh geometry={g.cyl} material={mat.battery} position={[-ATM.inner + 0.012, 1.12, -0.26]} rotation={[0, 0, Math.PI / 2]} scale={[0.02, 0.012, 0.02]} />
        <mesh geometry={g.box} material={leds.cyan} position={[-ATM.inner + 0.0185, 1.125, -0.26]} scale={[0.002, 0.004, 0.004]} />
      </group>
    </Batch>
  );
}
