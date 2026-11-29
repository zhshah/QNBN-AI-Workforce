import { useEffect, useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";
import { ENV, GLSL_UNIFORMS } from "./env.js";
import { rng } from "./kit.js";
import { DECKS, EL, FLARE, HELIDECK, KO_DRUM, LQ, PW_CAISSON, RISER, STACKS, TRUNKLINE, V100, V101, WHP, WHP_TREES } from "./layout.js";

// The lenses' overlays. Process: the pipework glowing by what it carries (gas yellow, condensate amber, produced water
// blue, relief to the flare red) with pulses flowing along it, and the separators' levels. Safety: gas, flame and H2S
// detectors pinging, the muster stations and lifeboats, the escape routes, the fire water ring main.

const FLOW_VERT = /* glsl */ `
varying vec2 vUv;
varying vec3 vN;
varying vec3 vW;
#include <common>
#include <logdepthbuf_pars_vertex>
void main() {
  vUv = uv;
  vec4 w = modelMatrix * vec4(position, 1.0);
  vW = w.xyz;
  vN = normalize(mat3(modelMatrix) * normal);
  gl_Position = projectionMatrix * viewMatrix * w;
  #include <logdepthbuf_vertex>
}`;
const FLOW_FRAG = /* glsl */ `
uniform vec3 uColor;
uniform float uLen;
uniform float uSpeed;
uniform float uSpacing;
uniform float uOn;
uniform float uBoost;
varying vec2 vUv;
varying vec3 vN;
varying vec3 vW;
${GLSL_UNIFORMS}
#include <common>
#include <logdepthbuf_pars_fragment>
void main() {
  #include <logdepthbuf_fragment>
  float s = vUv.x * uLen;
  float p = fract((s - uTime * uSpeed) / uSpacing);
  float pulse = smoothstep(0.0, 0.06, p) * smoothstep(0.4, 0.06, p);
  float f = 1.0 - abs(dot(normalize(vN), normalize(cameraPosition - vW)));
  float a = (0.28 + pulse * 2.6 * uBoost + pow(f, 2.0) * 0.6) * uOn;
  gl_FragColor = vec4(uColor * a, 1.0);
}`;

export const FLUID = { gas: "#ffd23f", condensate: "#ff9a1f", water: "#3fa9ff", flare: "#ff4a2a", fuel: "#fff0a0", route: "#2bff88", firewater: "#ff2f3f" };

/** A glowing pipe along a polyline, pulses flowing at `speed` m/s. */
function Flow({ points, radius = 0.32, color, speed = 6, spacing = 9, on = 1, boost = 1 }) {
  const { geo, mat } = useMemo(() => {
    const path = new THREE.CurvePath();
    for (let i = 0; i < points.length - 1; i++) path.add(new THREE.LineCurve3(new THREE.Vector3(...points[i]), new THREE.Vector3(...points[i + 1])));
    const len = path.getLength();
    const g = new THREE.TubeGeometry(path, Math.max(8, Math.round(len / 1.2)), radius, 8, false);
    const m = new THREE.ShaderMaterial({
      vertexShader: FLOW_VERT,
      fragmentShader: FLOW_FRAG,
      uniforms: { ...ENV, uColor: { value: new THREE.Color(color) }, uLen: { value: len }, uSpeed: { value: speed }, uSpacing: { value: spacing }, uOn: { value: on }, uBoost: { value: boost } },
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    return { geo: g, mat: m };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [points, radius, color]);
  useEffect(
    () => () => {
      geo.dispose();
      mat.dispose();
    },
    [geo, mat],
  );
  mat.uniforms.uSpeed.value = speed;
  mat.uniforms.uOn.value = on;
  mat.uniforms.uBoost.value = boost;
  return <mesh geometry={geo} material={mat} renderOrder={8} frustumCulled={false} />;
}

const v100 = (dx, dy = 0) => [V100.c[0] + dx, V100.c[1] + dy, V100.c[2]];
const v101 = (dx, dy = 0) => [V101.c[0] + dx, V101.c[1] + dy, V101.c[2]];
const riserDown = [...RISER];
const tipUp = [FLARE.tip[0], FLARE.tip[1] + 4.6, FLARE.tip[2]];
export const PROCESS_LINES = [
  { fluid: "gas", r: 0.42, pts: [[WHP.cx, EL.main + 1.4, WHP.cz], [WHP.cx - 12, EL.main + 1.4, WHP.cz], [WHP.cx - 16, EL.main - 1.2, 12.6], [46, EL.main - 1.2, 12.6], [41, 33.4, 14.5], [34, 33.4, 14.5], [34, 37.6, 9.3], [37, 37.6, -1.6], v100(6.5, 2.3)] },
  { fluid: "gas", r: 0.36, pts: [v100(-6.5, 2.3), [20.5, 37.6, -14], [19.5, 41.8, -6.5], [24, 44, -11.5], [27, 44, -18]] },
  { fluid: "gas", r: 0.3, pts: [[24, 44, -11.5], [27, 44, -7]] },
  { fluid: "gas", r: 0.46, pts: [[33, 44, -18], [38, 47.9, -18], [42, 47.9, -3], [43.4, 40, 0], [43.4, 27, 17], [38, 26.2, 19.4], [-30, 26.2, 19.4], [RISER[0][0], 25.4, 19.6], ...riserDown, TRUNKLINE[0], TRUNKLINE[1], TRUNKLINE[2], TRUNKLINE[3]] },
  { fluid: "gas", r: 0.3, pts: [[WHP_TREES[8][0], EL.main + 1.2, WHP_TREES[8][1]], [WHP.cx - 12, EL.main + 1.0, WHP.cz + 2.4], [WHP.cx - 16, EL.main - 1.9, 11.2], [46, EL.main - 1.9, 11.2], [36, 33.5, 6], v101(5.4, 0.9)] },
  { fluid: "gas", r: 0.26, pts: [v101(-5.4, 1.2), [21, 37.6, 2], [20.5, 37.6, -12]] },
  { fluid: "condensate", r: 0.3, pts: [v100(-4, -1.9), [23, 33.1, -10], [22.5, 33.2, 12.6], [22.5, 27.2, 18], [20, 26.9, 18.8], [-30, 26.9, 18.8], [RISER[0][0] + 0.4, 25.8, 19.8]] },
  { fluid: "condensate", r: 0.24, pts: [v101(-3, -1.3), [24, 33.2, 12.6]] },
  { fluid: "water", r: 0.26, pts: [v100(5, -1.9), [37.5, 33.2, -2], [37.5, 34.5, 4.5], [33, 30, 12], [PW_CAISSON.c[0], 26, PW_CAISSON.c[1]], [PW_CAISSON.c[0], PW_CAISSON.bottom, PW_CAISSON.c[1]]] },
  { fluid: "water", r: 0.22, pts: [v101(2, -1.3), [36, 33.3, 4.5], [37.5, 34.5, 4.5]] },
  { fluid: "flare", r: 0.36, pts: [v100(0, 2.6), [36, 38.2, -14], [KO_DRUM.c[0], KO_DRUM.c[1] + KO_DRUM.r + 0.4, KO_DRUM.c[2] + 2]] },
  { fluid: "flare", r: 0.3, pts: [[26, 47, -20], [35, 47, -23.4], [KO_DRUM.c[0], KO_DRUM.c[1] + KO_DRUM.r + 0.4, KO_DRUM.c[2] - 2]] },
  { fluid: "flare", r: 0.44, pts: [[KO_DRUM.c[0], KO_DRUM.c[1] + 1, KO_DRUM.c[2] - KO_DRUM.len / 2], [43, 28.4, -23], [FLARE.base[0], FLARE.base[1] + 0.3, FLARE.base[2]], [FLARE.tip[0], FLARE.tip[1] + 0.3, FLARE.tip[2]], tipUp] },
  { fluid: "fuel", r: 0.18, pts: [[21, 44, -12], [-8, 43, -12], [-13, STACKS[0].at[1], STACKS[0].at[2]]] },
  { fluid: "fuel", r: 0.18, pts: [[-8, 43, -12], [-13, STACKS[1].at[1], STACKS[1].at[2]]] },
];

/** Inside a separator in the process lens: its liquid level (water under condensate), red when it is too high. */
function Level({ v, level, alarm }) {
  const ref = useRef();
  const mat = useMemo(() => new THREE.MeshBasicMaterial({ color: "#ff9a1f", transparent: true, opacity: 0.55, depthWrite: false, blending: THREE.AdditiveBlending }), []);
  const water = useMemo(() => new THREE.MeshBasicMaterial({ color: "#3fa9ff", transparent: true, opacity: 0.55, depthWrite: false, blending: THREE.AdditiveBlending }), []);
  useEffect(
    () => () => {
      mat.dispose();
      water.dispose();
    },
    [mat, water],
  );
  useFrame(({ clock }) => {
    const l = THREE.MathUtils.clamp(level / 100, 0.05, 0.98);
    if (ref.current) {
      ref.current.scale.y = l;
      ref.current.position.y = -v.r + l * v.r;
    }
    mat.color.set(alarm ? (Math.sin(clock.elapsedTime * 6) > 0 ? "#ff2a3c" : "#ff9a1f") : "#ff9a1f");
  });
  return (
    <group position={v.c}>
      <mesh ref={ref} material={mat} scale={[1, 0.5, 1]}>
        <boxGeometry args={[v.len * 0.94, v.r * 2, v.r * 1.5]} />
      </mesh>
      <mesh material={water} position={[0, -v.r * 0.72, 0]}>
        <boxGeometry args={[v.len * 0.9, v.r * 0.5, v.r * 1.3]} />
      </mesh>
    </group>
  );
}

export function ProcessOverlay({ on, assets, flaring }) {
  const sep = assets?.["NFA-V-101"];
  const comp = assets?.["NFA-K-110"];
  return (
    <group visible={on > 0.01}>
      {PROCESS_LINES.map((l, i) => {
        const tripped = comp?.status === "alarm" && l.fluid === "gas" && i >= 1 && i <= 3;
        const surge = l.fluid === "flare" && flaring;
        return <Flow key={i} points={l.pts} radius={l.r} color={FLUID[l.fluid]} speed={tripped ? 0.4 : surge ? 22 : l.fluid === "water" ? 3 : l.fluid === "flare" ? 2.5 : 7} spacing={l.fluid === "flare" ? 7 : 10} on={on} boost={surge ? 2.2 : 1} />;
      })}
      <Level v={V101} level={sep?.values?.level ?? 48} alarm={sep?.status === "alarm"} />
      <Level v={V100} level={52} alarm={false} />
    </group>
  );
}

const BEACON_VERT = /* glsl */ `
attribute vec4 aB;
attribute vec3 aCol;
varying vec2 vUv;
varying vec3 vCol;
varying float vPh;
uniform float uSize;
${GLSL_UNIFORMS}
#include <common>
#include <logdepthbuf_pars_vertex>
void main() {
  vec4 mv = modelViewMatrix * vec4(aB.xyz, 1.0);
  float s = max(uSize, -mv.z * 0.009);
  mv.xy += (uv - 0.5) * s * 2.0;
  vUv = uv;
  vCol = aCol;
  vPh = aB.w;
  gl_Position = projectionMatrix * mv;
  #include <logdepthbuf_vertex>
}`;
const BEACON_FRAG = /* glsl */ `
uniform float uOn;
varying vec2 vUv;
varying vec3 vCol;
varying float vPh;
${GLSL_UNIFORMS}
#include <common>
#include <logdepthbuf_pars_fragment>
void main() {
  #include <logdepthbuf_fragment>
  float d = length(vUv - 0.5) * 2.0;
  float t = fract(uTime * 0.6 + vPh);
  float ring = smoothstep(0.1, 0.0, abs(d - t)) * (1.0 - t);
  float core = smoothstep(0.32, 0.12, d);
  gl_FragColor = vec4(vCol * (core * 4.5 + ring * 2.6) * uOn, 1.0);
}`;

/** Points that ping (detectors): one draw call. */
function Beacons({ items, on, size = 1.2 }) {
  const { geo, mat } = useMemo(() => {
    const base = new THREE.PlaneGeometry(1, 1);
    const g = new THREE.InstancedBufferGeometry();
    g.index = base.index;
    g.attributes.position = base.attributes.position;
    g.attributes.uv = base.attributes.uv;
    const b = new Float32Array(items.length * 4);
    const c = new Float32Array(items.length * 3);
    const col = new THREE.Color();
    items.forEach((it, i) => {
      b.set([it.p[0], it.p[1], it.p[2], it.phase ?? i * 0.137], i * 4);
      col.set(it.color);
      c.set([col.r, col.g, col.b], i * 3);
    });
    g.setAttribute("aB", new THREE.InstancedBufferAttribute(b, 4));
    g.setAttribute("aCol", new THREE.InstancedBufferAttribute(c, 3));
    g.instanceCount = items.length;
    const m = new THREE.ShaderMaterial({ vertexShader: BEACON_VERT, fragmentShader: BEACON_FRAG, uniforms: { ...ENV, uOn: { value: 1 }, uSize: { value: size } }, transparent: true, depthWrite: false, depthTest: false, blending: THREE.AdditiveBlending });
    return { geo: g, mat: m };
  }, [items, size]);
  useEffect(
    () => () => {
      geo.dispose();
      mat.dispose();
    },
    [geo, mat],
  );
  mat.uniforms.uOn.value = on;
  return <mesh geometry={geo} material={mat} frustumCulled={false} renderOrder={9} />;
}

/** The fire and gas system's detectors on the decks: gas (yellow), flame (orange), H2S (violet), smoke in the quarters. */
function detectors() {
  const R = rng(91);
  const out = [];
  const add = (p, kind) => out.push({ p, color: { gas: "#ffe14a", flame: "#ff7a1a", h2s: "#c084ff", smoke: "#e8f4ff" }[kind], phase: R(), kind });
  for (let x = 18; x <= 42; x += 6) for (const z of [-22, -10, 2, 14, 22]) add([x + R() * 2, EL.main + 3.2, z], R() < 0.78 ? "gas" : "flame");
  for (let x = 21; x <= 33; x += 4) for (const z of [-22.5, -13.5, -11.5, -2.5]) add([x, EL.upper + 5.2, z], R() < 0.65 ? "gas" : "flame");
  for (const z of [-19, -12.5, -9.5, -3]) add([-15, EL.upper + 4.8, z], "gas");
  for (const [x, z] of WHP_TREES) if (R() < 0.75) add([x + 1.2, EL.main + 3.8, z], R() < 0.7 ? "gas" : "h2s");
  for (const dx of [-4, 0, 4]) add([V101.c[0] + dx, V101.c[1] + 2.6, V101.c[2] + 2.2], "h2s");
  for (const x of [-6, 4, 14]) add([x, EL.roof + 1.5, 6], "flame");
  for (let i = 0; i < 6; i++) add([LQ.x[0] + 2 + i * 2.6, LQ.y + 3 + (i % 5) * 3.3, LQ.z[1] + 0.6], "smoke");
  for (const x of [-30, -10, 10, 30]) add([x, EL.cellar + 3, 0], "gas");
  return out;
}

const MUSTER = [
  { p: [-24.6, EL.main, 0], main: true },
  { p: [-40.5, EL.main, 23.4] },
  { p: [-32.5, EL.main, 23.4] },
  { p: [-40.5, EL.main, -23.4] },
  { p: [-32.5, EL.main, -23.4] },
];
const ROUTES = [
  [[WHP.cx - 2, EL.main + 0.3, WHP.cz], [WHP.cx - 16, EL.main + 0.3, 12], [44, EL.main + 0.3, 12], [40, EL.main + 0.3, 22.6], [-24.6, EL.main + 0.3, 22.6], [-24.6, EL.main + 0.3, 1]],
  [[40, EL.main + 0.3, 12], [40, EL.main + 0.3, -22.8], [-24.6, EL.main + 0.3, -22.8], [-24.6, EL.main + 0.3, -1]],
  [[30, EL.upper + 0.3, 20], [16.6, EL.upper + 0.3, 21.5], [12, EL.main + 0.3, 22.6]],
  [[-24.6, EL.main + 0.3, 22.6], [-40.5, EL.main + 0.3, 22.6]],
  [[-24.6, EL.main + 0.3, -22.8], [-40.5, EL.main + 0.3, -22.8]],
];
const RING_MAIN = [[DECKS.cellar.x[0] + 1, EL.cellar + 0.6, DECKS.cellar.z[0] + 1], [DECKS.cellar.x[1] - 1, EL.cellar + 0.6, DECKS.cellar.z[0] + 1], [DECKS.cellar.x[1] - 1, EL.cellar + 0.6, DECKS.cellar.z[1] - 1], [DECKS.cellar.x[0] + 1, EL.cellar + 0.6, DECKS.cellar.z[1] - 1], [DECKS.cellar.x[0] + 1, EL.cellar + 0.6, DECKS.cellar.z[0] + 1]];

/** A green light column over a muster point. */
function MusterBeam({ p, main, on }) {
  const mat = useMemo(
    () =>
      new THREE.ShaderMaterial({
        uniforms: { ...ENV, uOn: { value: 1 } },
        vertexShader: /* glsl */ `varying vec2 vUv;
          #include <common>
          #include <logdepthbuf_pars_vertex>
          void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          #include <logdepthbuf_vertex>
          }`,
        fragmentShader: /* glsl */ `uniform float uOn; varying vec2 vUv; ${GLSL_UNIFORMS}
          #include <common>
          #include <logdepthbuf_pars_fragment>
          void main() {
          #include <logdepthbuf_fragment>
          float a = pow(1.0 - vUv.y, 1.6) * (0.6 + 0.4 * sin(uTime * 3.0 - vUv.y * 10.0)) * uOn;
          gl_FragColor = vec4(vec3(0.15, 1.0, 0.5) * a * 2.2, 1.0); }`,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
      }),
    [],
  );
  useEffect(() => () => mat.dispose(), [mat]);
  mat.uniforms.uOn.value = on;
  const h = main ? 22 : 12;
  return (
    <mesh material={mat} position={[p[0], p[1] + h / 2, p[2]]} renderOrder={9}>
      <cylinderGeometry args={[main ? 1.6 : 1.1, main ? 2.2 : 1.5, h, 20, 1, true]} />
    </mesh>
  );
}

export function SafetyOverlay({ on }) {
  const items = useMemo(() => detectors(), []);
  const boats = useMemo(() => MUSTER.slice(1).map((m) => ({ p: [m.p[0], EL.main + 1.4, m.p[2] + Math.sign(m.p[2]) * 3.8], color: "#ff7a1a", phase: 0.3 })), []);
  return (
    <group visible={on > 0.01}>
      <Beacons items={items} on={on} />
      <Beacons items={boats} on={on} size={2.8} />
      {MUSTER.map((m, i) => (
        <MusterBeam key={i} p={m.p} main={m.main} on={on} />
      ))}
      {ROUTES.map((r, i) => (
        <Flow key={i} points={r} radius={0.3} color={FLUID.route} speed={4} spacing={4} on={on} boost={1.4} />
      ))}
      <Flow points={RING_MAIN} radius={0.2} color={FLUID.firewater} speed={2} spacing={14} on={on * 0.8} />
      <Beacons items={[{ p: [HELIDECK.c[0], HELIDECK.c[1] + 1, HELIDECK.c[2]], color: "#2bff88", phase: 0 }]} on={on} size={6} />
    </group>
  );
}
