// The lobby: the bank's branded pod in the Mall of Qatar's concourse. A polished stone floor with real reflections, a
// fluted navy wall with the halo-lit Al Thuraya sign, travertine fins, a canopy with cove light and downlights, a
// fiddle-leaf fig in a bronze planter, and the mall glowing beyond. The lights dim for the X-ray and fall back to
// emergency lighting in a power cut.
import { useEffect, useLayoutEffect, useMemo, useRef } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import { Environment, Lightformer, MeshReflectorMaterial } from "@react-three/drei";
import * as THREE from "three";
import { RectAreaLightUniformsLib } from "three/examples/jsm/lights/RectAreaLightUniformsLib.js";
import { useKit } from "./kit.js";
import Batch from "./Batch.jsx";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { PLANT, POD } from "./layout.js";
import { ARABIC, SANS, make, texture } from "./textures.js";

let rectLib = false;

/** The studio for reflections: the mall's warm grey ambience, the ceiling glow, the pod's downlights and cove, two tall
 * softboxes for edge highlights on the steel, and the concourse in front. */
export function Studio() {
  return (
    <Environment resolution={256} frames={1} environmentIntensity={1}>
      <color attach="background" args={["#4a443d"]} />
      <Lightformer form="rect" intensity={1.4} color="#fff4e4" position={[0, 6, 0]} rotation-x={Math.PI / 2} scale={[14, 14, 1]} />
      <Lightformer form="rect" intensity={3.2} color="#fff1dc" position={[0.2, 2.6, 0.9]} rotation-x={Math.PI / 2} scale={[1.8, 0.6, 1]} />
      <Lightformer form="rect" intensity={2.6} color="#ffd9a8" position={[0.4, 2.55, -0.9]} rotation-x={Math.PI / 2} scale={[3.2, 0.14, 1]} />
      <Lightformer form="rect" intensity={2.6} color="#ffffff" position={[-3.2, 1.4, 1.4]} rotation-y={Math.PI / 2} scale={[0.9, 3, 1]} />
      <Lightformer form="rect" intensity={2} color="#fff6ea" position={[3.6, 1.5, 1.4]} rotation-y={-Math.PI / 2} scale={[0.9, 3, 1]} />
      <Lightformer form="rect" intensity={0.9} color="#efe2cf" position={[0, 1.8, 6]} rotation-y={Math.PI} scale={[26, 5, 1]} />
      <Lightformer form="rect" intensity={1} color="#1d1b19" position={[0, -2, 0]} rotation-x={-Math.PI / 2} scale={[30, 30, 1]} />
      <Lightformer form="ring" intensity={6} color="#fff3e0" position={[-0.4, 2.6, 0.7]} rotation-x={Math.PI / 2} scale={0.14} />
      <Lightformer form="ring" intensity={6} color="#fff3e0" position={[0.6, 2.6, 0.7]} rotation-x={Math.PI / 2} scale={0.14} />
    </Environment>
  );
}

function waitLineTexture() {
  const [c, g] = make(1024, 96);
  g.fillStyle = "rgba(233,207,143,0.95)";
  for (let x = 0; x < 1024; x += 36) g.fillRect(x, 6, 22, 8);
  g.font = `600 30px ${SANS}`;
  g.textAlign = "center";
  if ("letterSpacing" in g) g.letterSpacing = "6px";
  g.fillText("PLEASE WAIT HERE", 330, 70);
  if ("letterSpacing" in g) g.letterSpacing = "0px";
  g.font = `600 36px ${ARABIC}`;
  g.fillText("يرجى الانتظار هنا", 740, 72);
  return texture(c, { aniso: 8 });
}

/** A fiddle-leaf fig: trunk, branches and big glossy leaves (instanced), in a bronze planter with white pebbles. */
function Plant({ quality }) {
  const kit = useKit();
  const parts = useMemo(() => {
    const rnd = (() => {
      let s = 17;
      return () => {
        s = (s * 16807) % 2147483647;
        return (s - 1) / 2147483646;
      };
    })();
    const trunkCurve = new THREE.CatmullRomCurve3([new THREE.Vector3(0, 0.5, 0), new THREE.Vector3(0.02, 0.9, 0.01), new THREE.Vector3(-0.03, 1.3, 0.02), new THREE.Vector3(0.01, 1.78, 0)]);
    const branches = [
      [new THREE.Vector3(-0.02, 1.15, 0.02), new THREE.Vector3(-0.2, 1.38, 0.06), new THREE.Vector3(-0.33, 1.62, 0.04)],
      [new THREE.Vector3(0.0, 1.25, 0.0), new THREE.Vector3(0.18, 1.45, -0.05), new THREE.Vector3(0.3, 1.66, -0.08)],
      [new THREE.Vector3(-0.01, 1.42, 0.02), new THREE.Vector3(0.05, 1.6, 0.18), new THREE.Vector3(0.12, 1.82, 0.25)],
      [new THREE.Vector3(0.0, 1.05, 0.0), new THREE.Vector3(0.12, 1.2, 0.14), new THREE.Vector3(0.2, 1.36, 0.22)],
    ].map((p) => new THREE.CatmullRomCurve3(p));
    const tubes = [new THREE.TubeGeometry(trunkCurve, 24, 0.022, 8, false), ...branches.map((c) => new THREE.TubeGeometry(c, 12, 0.011, 6, false))];
    const trunk = mergeGeometries(tubes);
    tubes.forEach((t) => t.dispose());
    // A leaf: a plane bent along its length and folded along the midrib.
    const leaf = new THREE.PlaneGeometry(0.22, 0.32, 4, 8);
    const p = leaf.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i);
      const y = p.getY(i) + 0.16;
      p.setXYZ(i, x, y, -Math.abs(x) * 0.35 + -0.55 * (y - 0.12) * (y - 0.12) + 0.01);
    }
    leaf.computeVertexNormals();
    // Leaves along the upper trunk and the branches, facing out and up.
    const count = quality === "high" ? 64 : 34;
    const curves = [trunkCurve, ...branches];
    const mats = [];
    const colors = [];
    const o = new THREE.Object3D();
    for (let i = 0; i < count; i++) {
      const curve = curves[i % curves.length];
      const t = curve === trunkCurve ? 0.5 + rnd() * 0.5 : 0.35 + rnd() * 0.65;
      const at = curve.getPointAt(Math.min(1, t));
      const yaw = rnd() * Math.PI * 2;
      o.position.copy(at);
      o.rotation.set(0, 0, 0);
      o.rotateY(yaw);
      o.rotateX(-0.5 - rnd() * 0.7);
      o.rotateZ((rnd() - 0.5) * 0.6);
      const s = 0.7 + rnd() * 0.55;
      o.scale.set(s, s, s);
      o.updateMatrix();
      mats.push(o.matrix.clone());
      colors.push(new THREE.Color().setHSL(0.27 + rnd() * 0.05, 0.45 + rnd() * 0.2, 0.75 + rnd() * 0.3));
    }
    const planter = new THREE.LatheGeometry(
      [new THREE.Vector2(0.0, 0), new THREE.Vector2(0.19, 0), new THREE.Vector2(0.205, 0.02), new THREE.Vector2(0.232, 0.52), new THREE.Vector2(0.245, 0.545), new THREE.Vector2(0.238, 0.556), new THREE.Vector2(0.215, 0.552), new THREE.Vector2(0.21, 0.53)],
      64,
    );
    const pebble = new THREE.IcosahedronGeometry(0.018, 1);
    const pebbles = [];
    for (let i = 0; i < 70; i++) {
      const a = rnd() * Math.PI * 2;
      const r = Math.sqrt(rnd()) * 0.19;
      o.position.set(Math.cos(a) * r, 0.528, Math.sin(a) * r);
      o.rotation.set(rnd() * 3, rnd() * 3, rnd() * 3);
      const s = 0.6 + rnd() * 0.7;
      o.scale.set(s, s * 0.6, s);
      o.updateMatrix();
      pebbles.push(o.matrix.clone());
    }
    return { trunk, leaf, mats, colors, planter, pebble, pebbles, soil: new THREE.CircleGeometry(0.212, 40) };
  }, [quality]);
  useEffect(
    () => () => {
      parts.trunk.dispose();
      parts.leaf.dispose();
      parts.planter.dispose();
      parts.pebble.dispose();
      parts.soil.dispose();
    },
    [parts],
  );
  const leaves = useRef();
  const stones = useRef();
  useLayoutEffect(() => {
    parts.mats.forEach((m, i) => {
      leaves.current.setMatrixAt(i, m);
      leaves.current.setColorAt(i, parts.colors[i]);
    });
    leaves.current.instanceMatrix.needsUpdate = true;
    if (leaves.current.instanceColor) leaves.current.instanceColor.needsUpdate = true;
    parts.pebbles.forEach((m, i) => stones.current.setMatrixAt(i, m));
    stones.current.instanceMatrix.needsUpdate = true;
  }, [parts]);
  // A breath of air from the mall's ventilation.
  const sway = useRef();
  useFrame(({ clock }) => {
    if (sway.current) sway.current.rotation.z = Math.sin(clock.elapsedTime * 0.6) * 0.006;
  });
  return (
    <group position={PLANT}>
      <mesh geometry={parts.planter} material={kit.mat.planter} castShadow receiveShadow />
      <mesh geometry={parts.soil} material={kit.mat.soil} rotation-x={-Math.PI / 2} position-y={0.522} />
      <instancedMesh ref={stones} args={[parts.pebble, kit.mat.pebbles, parts.pebbles.length]} receiveShadow />
      <group ref={sway}>
        <mesh geometry={parts.trunk} material={kit.mat.bark} castShadow />
        <instancedMesh ref={leaves} args={[parts.leaf, kit.mat.leaf, parts.mats.length]} castShadow receiveShadow />
      </group>
    </group>
  );
}

/** The pod: back wall, fins, canopy, sign, light strips; and the floor, mall, lights. `dim` 0…1 (X-ray), `emergency`. */
export default function Lobby({ quality = "high", dim = 0, emergency = false }) {
  const kit = useKit();
  const { mat, tex } = kit;
  if (!rectLib) {
    RectAreaLightUniformsLib.init();
    rectLib = true;
  }
  const waitTex = useMemo(() => waitLineTexture(), []);
  const waitMat = useMemo(() => new THREE.MeshBasicMaterial({ map: waitTex, transparent: true, opacity: 0.8, color: new THREE.Color("#ffffff").multiplyScalar(0.6), polygonOffset: true, polygonOffsetFactor: -4, depthWrite: false }), [waitTex]);
  useEffect(
    () => () => {
      waitTex.dispose();
      waitMat.dispose();
    },
    [waitTex, waitMat],
  );
  const W = POD.x1 - POD.x0;
  const cx = (POD.x0 + POD.x1) / 2;
  const depth = POD.front - POD.back;
  const cz = (POD.back + POD.front) / 2;
  const wallFront = POD.back + POD.wallDepth / 2;
  const box = useMemo(() => new THREE.BoxGeometry(1, 1, 1), []);
  const plane = useMemo(() => new THREE.PlaneGeometry(1, 1), []);
  const disc = useMemo(() => new THREE.CylinderGeometry(0.055, 0.055, 0.01, 32), []);
  const column = useMemo(() => new THREE.CylinderGeometry(0.38, 0.38, 7, 48, 1, true), []);
  const mall = useMemo(() => new THREE.CylinderGeometry(14, 14, 9, 64, 1, true), []);
  useEffect(
    () => () => {
      [box, plane, disc, column, mall].forEach((g) => g.dispose());
    },
    [box, plane, disc, column, mall],
  );

  useEffect(() => {
    tex.flute.repeat.set(W / 0.055, 1);
  }, [tex, W]);

  const scene = useThree((s) => s.scene);
  const key = useRef();
  const fill = useRef();
  const wash = useRef();
  const hemi = useRef();
  const strip = useRef();
  const halo = useRef();
  const lights = useRef({ k: 1 });
  useFrame((_, dt) => {
    const target = (emergency ? 0.12 : 1) * (1 - 0.62 * dim);
    const env = (emergency ? 0.34 : 1) * (1 - 0.35 * dim);
    scene.environmentIntensity += (env - scene.environmentIntensity) * Math.min(1, dt * 3);
    const l = lights.current;
    l.k += (target - l.k) * Math.min(1, dt * 3);
    if (key.current) key.current.intensity = 34 * l.k;
    if (fill.current) fill.current.intensity = 16 * l.k;
    if (wash.current) wash.current.intensity = 14 * (emergency ? 0.05 : 1) * (1 - 0.5 * dim);
    if (hemi.current) hemi.current.intensity = 0.55 * (emergency ? 0.25 : 1) * (1 - 0.4 * dim);
    mat.warm.color.set("#ffd9a8").multiplyScalar(5 * (emergency ? 0.02 : 1) * (1 - 0.45 * dim));
    mat.downlight.color.set("#fff1dc").multiplyScalar(7 * (emergency ? 0.04 : 1) * (1 - 0.3 * dim));
    mat.signHalo.color.set("#ffd9a0").multiplyScalar(0.7 * (emergency ? 0 : 1) * (1 - 0.5 * dim));
    mat.mall.color.setScalar(0.55 * (emergency ? 0.35 : 1) * (1 - 0.45 * dim));
  });
  useLayoutEffect(() => {
    if (key.current) key.current.target.position.set(0.05, 1.22, 0.1);
    if (fill.current) fill.current.target.position.set(1.16, 1.0, 0.1);
    key.current?.target.updateMatrixWorld();
    fill.current?.target.updateMatrixWorld();
  }, []);

  return (
    <group>
      <color attach="background" args={["#0b0b0d"]} />
      <fog attach="fog" args={["#0b0b0d", 10, 30]} />
      <hemisphereLight ref={hemi} args={["#f3e6d0", "#141418", 0.32]} />
      <spotLight
        ref={key}
        position={[-0.55, POD.height - 0.04, 1.45]}
        angle={0.62}
        penumbra={0.9}
        intensity={26}
        decay={2}
        color="#ffe9cf"
        castShadow={quality === "high"}
        shadow-mapSize={[2048, 2048]}
        shadow-bias={-0.0002}
        shadow-normalBias={0.012}
        shadow-camera-near={0.4}
        shadow-camera-far={6}
      >
        <object3D attach="target" />
      </spotLight>
      <spotLight ref={fill} position={[1.35, POD.height - 0.04, 1.3]} angle={0.55} penumbra={1} intensity={12} decay={2} color="#ffe9cf">
        <object3D attach="target" />
      </spotLight>
      <rectAreaLight ref={wash} position={[cx, POD.height - 0.03, POD.back + POD.wallDepth / 2 + 0.38]} rotation={[-Math.PI / 2 + 0.62, 0, 0]} width={W - 0.3} height={0.2} intensity={14} color="#ffd6a0" />

      {/* Floor: polished stone with reflections (high quality), a glossy floor otherwise. */}
      <mesh rotation-x={-Math.PI / 2} receiveShadow>
        <planeGeometry args={[60, 60]} />
        {quality === "high" ? (
          <MeshReflectorMaterial
            map={tex.floor.map}
            roughnessMap={tex.floor.roughness}
            roughness={0.32}
            metalness={0.05}
            color="#ffffff"
            blur={[300, 90]}
            resolution={1024}
            mixBlur={0.85}
            mixStrength={9}
            mixContrast={1}
            mirror={0.8}
            depthScale={0.6}
            minDepthThreshold={0.35}
            maxDepthThreshold={1.2}
          />
        ) : (
          <meshStandardMaterial map={tex.floor.map} roughnessMap={tex.floor.roughness} roughness={0.22} metalness={0.05} />
        )}
      </mesh>
      {/* The queue line in front of the ATM. */}
      <mesh geometry={plane} material={waitMat} rotation-x={-Math.PI / 2} position={[0, 0.002, 1.32]} scale={[1.1, 0.103, 1]} />

      <Batch>
      {/* The pod: back wall (navy flutes on its front, travertine elsewhere), fins, canopy. */}
      <mesh geometry={box} material={mat.stone} position={[cx, POD.height / 2, POD.back]} scale={[W, POD.height, POD.wallDepth]} receiveShadow castShadow />
      <mesh geometry={plane} material={mat.navyWall} position={[cx, POD.height / 2, wallFront + 0.001]} scale={[W, POD.height, 1]} receiveShadow />
      {[POD.x0 - POD.fin / 2, POD.x1 + POD.fin / 2].map((x) => (
        <group key={x}>
          <mesh geometry={box} material={mat.stone} position={[x, POD.height / 2, cz]} scale={[POD.fin, POD.height, depth + POD.wallDepth]} receiveShadow castShadow />
          <mesh geometry={box} material={mat.brass} position={[x, POD.height / 2, POD.front + POD.wallDepth / 2 + 0.002]} scale={[POD.fin + 0.004, POD.height, 0.008]} />
        </group>
      ))}
      <mesh geometry={box} material={mat.canopy} position={[cx, POD.height + POD.canopy / 2, cz]} scale={[W + POD.fin * 2 + 0.04, POD.canopy, depth + POD.wallDepth + 0.04]} castShadow />
      <mesh geometry={plane} material={mat.soffit} rotation-x={Math.PI / 2} position={[cx, POD.height - 0.001, cz + 0.05]} scale={[W, depth, 1]} />
      {/* Brass edge and the light strip along the canopy's front. */}
      <mesh geometry={box} material={mat.brass} position={[cx, POD.height + POD.canopy - 0.012, POD.front + POD.wallDepth / 2 + 0.024]} scale={[W + POD.fin * 2 + 0.06, 0.024, 0.012]} />
      <mesh ref={strip} geometry={box} material={mat.warm} position={[cx, POD.height - 0.004, POD.front + 0.04]} scale={[W - 0.1, 0.006, 0.02]} />
      {/* Cove: a hidden strip lighting the fluted wall from above. */}
      <mesh geometry={box} material={mat.warm} position={[cx, POD.height - 0.006, wallFront + 0.045]} scale={[W - 0.06, 0.008, 0.03]} />
      <mesh geometry={box} material={mat.canopy} position={[cx, POD.height - 0.05, wallFront + 0.09]} scale={[W, 0.1, 0.012]} />
      {/* Downlights. */}
      {[-0.5, 0.42, 1.34].map((x) => (
        <mesh key={x} geometry={disc} material={mat.downlight} position={[x, POD.height - 0.004, 0.75]} />
      ))}
      {/* The sign: brushed gold letters, halo-lit from behind. */}
      <mesh ref={halo} userData={{ dynamic: true }} geometry={plane} material={mat.signHalo} position={[cx + 0.012, 2.108, wallFront + 0.004]} scale={[2.26, 0.6, 1]} />
      <mesh geometry={plane} material={mat.signLetters} position={[cx, 2.12, wallFront + 0.03]} scale={[2.2, 0.55, 1]} />
      <mesh geometry={plane} material={mat.signLetters} position={[cx, 1.9, POD.back - POD.wallDepth / 2 - 0.01]} rotation-y={Math.PI} scale={[2.2, 0.55, 1]} />

      {/* The concourse beyond: columns and the shops' glow. */}
      {[
        [-4.6, -2.8],
        [5.6, -3.4],
        [-6.5, 4.5],
        [7.2, 3.8],
      ].map(([x, z]) => (
        <mesh key={`${x}${z}`} geometry={column} material={mat.stone} position={[x, 3.5, z]} />
      ))}
      <mesh geometry={mall} material={mat.mall} position={[0.4, 4.2, 0]} />
      </Batch>
      <Plant quality={quality} />
    </group>
  );
}
