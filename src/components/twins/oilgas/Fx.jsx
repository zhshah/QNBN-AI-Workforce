import { useEffect, useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import { Line } from "@react-three/drei";
import * as THREE from "three";
import { ENV, GLSL_NOISE, GLSL_UNIFORMS } from "./env.js";
import { rng } from "./kit.js";
import { ghostMaterial } from "./Platform.jsx";

// What burns, drifts and warns: the flare's flame (bigger with the flare rate, a surge with smoke when the plant blows
// down), heat shimmer over the running turbines, gas clouds on a leak, and each asset's alarm (a pulsing red volume, a
// red light on the equipment) or selection (cyan brackets).

export const WIND = new THREE.Vector3(0.62, 0, 0.78).normalize();

const FLAME_VERT = /* glsl */ `
uniform vec3 uBase;
uniform float uLen;
uniform float uWidth;
uniform vec3 uWind;
varying vec2 vUv;
${GLSL_UNIFORMS}
#include <common>
#include <logdepthbuf_pars_vertex>
void main() {
  float v = uv.y;
  float u = uv.x - 0.5;
  vec3 axis = vec3(0.0, v * uLen, 0.0) + uWind * pow(v, 1.5) * uLen;
  axis.x += sin(uTime * 6.0 + v * 5.0) * 0.05 * uLen * v;
  axis.z += cos(uTime * 4.7 + v * 4.0) * 0.05 * uLen * v;
  vec3 p = uBase + axis;
  vec3 tang = normalize(vec3(0.0, 1.0, 0.0) + uWind * 1.5 * pow(max(v, 0.02), 0.5));
  vec3 toCam = normalize(cameraPosition - p);
  vec3 side = normalize(cross(tang, toCam) + vec3(1e-4, 0.0, 0.0));
  float w = uWidth * (0.32 + 0.9 * sin(3.14159 * pow(v, 0.55)));
  p += side * u * w;
  vUv = uv;
  gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
  #include <logdepthbuf_vertex>
}`;
const FLAME_FRAG = /* glsl */ `
uniform float uIntensity;
uniform float uSeed;
varying vec2 vUv;
${GLSL_UNIFORMS}
#include <common>
#include <logdepthbuf_pars_fragment>
${GLSL_NOISE}
void main() {
  #include <logdepthbuf_fragment>
  float t = uTime + uSeed;
  float n = ogFbm(vec2(vUv.x * 3.4 + uSeed, vUv.y * 2.6 - t * 2.4));
  float n2 = ogNoise(vec2(vUv.x * 8.0 + 3.0, vUv.y * 7.0 - t * 4.2));
  float r = abs(vUv.x - 0.5) * 2.0;
  float body = smoothstep(1.0, 0.2, r + (n - 0.5) * 1.0 + vUv.y * 0.3);
  float top = smoothstep(1.0, 0.5, vUv.y + (n2 - 0.5) * 0.4 + (n - 0.5) * 0.3);
  float a = body * top * smoothstep(0.0, 0.05, vUv.y);
  float heat = clamp(1.3 - vUv.y * 1.25 - r * 0.7 + (n - 0.5) * 0.6, 0.0, 1.0);
  vec3 col = mix(vec3(0.75, 0.09, 0.012), vec3(1.0, 0.36, 0.04), smoothstep(0.05, 0.45, heat));
  col = mix(col, vec3(1.0, 0.72, 0.3), smoothstep(0.55, 0.95, heat));
  float night = 1.0 - uDay;
  gl_FragColor = vec4(col * uIntensity * (1.4 + heat * (2.4 + 2.0 * night)), clamp(a * (0.85 + 0.15 * heat), 0.0, 1.0));
}`;

/** A flare's flame: a turbulent cylindrical billboard, its halo, optionally a light on the platform. */
export function Flame({ base, length = 14, width = 6, intensity = 1, wind = 0.5, tex, light = false, seed = 0, out = null }) {
  const mat = useMemo(
    () =>
      new THREE.ShaderMaterial({
        vertexShader: FLAME_VERT,
        fragmentShader: FLAME_FRAG,
        uniforms: { ...ENV, uBase: { value: new THREE.Vector3(...base) }, uLen: { value: length }, uWidth: { value: width }, uWind: { value: new THREE.Vector3() }, uIntensity: { value: intensity }, uSeed: { value: seed } },
        transparent: true,
        depthWrite: false,
        blending: THREE.NormalBlending,
        side: THREE.DoubleSide,
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );
  const geo = useMemo(() => new THREE.PlaneGeometry(1, 1, 6, 28), []);
  const halo = useRef();
  const lamp = useRef();
  const cur = useRef({ len: length, width });
  useEffect(
    () => () => {
      mat.dispose();
      geo.dispose();
    },
    [mat, geo],
  );
  useFrame(({ clock }, dt) => {
    const c = cur.current;
    const k = Math.min(1, dt * 1.6);
    c.len += (length - c.len) * k;
    c.width += (width - c.width) * k;
    const u = mat.uniforms;
    u.uBase.value.set(...base);
    u.uLen.value = c.len;
    u.uWidth.value = c.width;
    u.uWind.value.copy(WIND).multiplyScalar(wind);
    u.uIntensity.value = intensity;
    const night = 1 - ENV.uDay.value;
    const flick = 0.85 + 0.1 * Math.sin(clock.elapsedTime * 13 + seed) + 0.05 * Math.sin(clock.elapsedTime * 31 + seed);
    const mid = [base[0] + WIND.x * wind * c.len * 0.35, base[1] + c.len * 0.42, base[2] + WIND.z * wind * c.len * 0.35];
    if (halo.current) {
      halo.current.position.set(...mid);
      const s = c.len * (1.6 + 3.0 * night);
      halo.current.scale.set(s, s, 1);
      halo.current.material.color.setRGB(1.0, 0.42, 0.12).multiplyScalar((0.18 + 1.5 * night) * flick * intensity);
    }
    if (lamp.current) {
      lamp.current.position.set(...mid);
      lamp.current.intensity = (1500 + 14000 * night) * (c.len / 14) ** 1.5 * flick * intensity;
    }
    if (out) out.current = { x: mid[0], y: mid[1], z: mid[2], w: (c.len / 14) * intensity };
  });
  return (
    <group>
      <mesh geometry={geo} material={mat} frustumCulled={false} renderOrder={4} />
      <sprite ref={halo} renderOrder={4}>
        <spriteMaterial map={tex.glow} blending={THREE.AdditiveBlending} depthWrite={false} transparent />
      </sprite>
      {light && <pointLight ref={lamp} color="#ff8a3d" distance={0} decay={2} />}
    </group>
  );
}

const PUFF_VERT = /* glsl */ `
attribute vec4 aSeed;
uniform vec3 uOrigin;
uniform vec3 uRise;
uniform vec3 uDrift;
uniform float uLife;
uniform float uSpread;
uniform vec2 uSize;
varying vec2 vUv;
varying float vA;
${GLSL_UNIFORMS}
#include <common>
#include <logdepthbuf_pars_vertex>
void main() {
  float age = fract(uTime / uLife + aSeed.w);
  vec3 off = (aSeed.xyz - 0.5) * 2.0 * uSpread * (0.35 + age);
  vec3 p = uOrigin + uRise * age + uDrift * age + off;
  p.x += sin(uTime * 0.6 + aSeed.x * 20.0) * 0.8 * age;
  p.z += cos(uTime * 0.5 + aSeed.z * 20.0) * 0.8 * age;
  float s = mix(uSize.x, uSize.y, age);
  vec4 mv = viewMatrix * vec4(p, 1.0);
  float a = aSeed.w * 6.28 + uTime * 0.15 * (aSeed.x - 0.5);
  vec2 c = uv - 0.5;
  mv.xy += vec2(c.x * cos(a) - c.y * sin(a), c.x * sin(a) + c.y * cos(a)) * s;
  vUv = uv;
  vA = sin(3.14159 * age) * smoothstep(0.0, 0.12, age);
  gl_Position = projectionMatrix * mv;
  #include <logdepthbuf_vertex>
}`;
const PUFF_FRAG = /* glsl */ `
uniform sampler2D uTex;
uniform vec3 uColor;
uniform float uAlpha;
varying vec2 vUv;
varying float vA;
#include <common>
#include <logdepthbuf_pars_fragment>
void main() {
  #include <logdepthbuf_fragment>
  float t = texture2D(uTex, vUv).r;
  gl_FragColor = vec4(uColor, t * vA * uAlpha);
}`;

/** A continuous stream of soft puffs (smoke, gas, exhaust vapour) from `origin`, rising and drifting. */
export function Puffs({ origin, rise = [0, 10, 0], drift = [8, 0, 10], life = 8, spread = 2, size = [2, 8], color = "#888", alpha = 0.4, count = 30, tex, additive = false, visible = true }) {
  const { geo, mat } = useMemo(() => {
    const base = new THREE.PlaneGeometry(1, 1);
    const g = new THREE.InstancedBufferGeometry();
    g.index = base.index;
    g.attributes.position = base.attributes.position;
    g.attributes.uv = base.attributes.uv;
    const R = rng(Math.round(origin[0] * 13 + origin[2] * 7) >>> 0);
    const a = new Float32Array(count * 4);
    for (let i = 0; i < count; i++) a.set([R(), R(), R(), i / count], i * 4);
    g.setAttribute("aSeed", new THREE.InstancedBufferAttribute(a, 4));
    g.instanceCount = count;
    const m = new THREE.ShaderMaterial({
      vertexShader: PUFF_VERT,
      fragmentShader: PUFF_FRAG,
      uniforms: { ...ENV, uTex: { value: tex.puff }, uOrigin: { value: new THREE.Vector3() }, uRise: { value: new THREE.Vector3() }, uDrift: { value: new THREE.Vector3() }, uLife: { value: life }, uSpread: { value: spread }, uSize: { value: new THREE.Vector2() }, uColor: { value: new THREE.Color(color) }, uAlpha: { value: alpha } },
      transparent: true,
      depthWrite: false,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
    });
    return { geo: g, mat: m };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [count, tex, additive]);
  useEffect(
    () => () => {
      geo.dispose();
      mat.dispose();
    },
    [geo, mat],
  );
  const u = mat.uniforms;
  u.uOrigin.value.set(...origin);
  u.uRise.value.set(...rise);
  u.uDrift.value.set(...drift);
  u.uLife.value = life;
  u.uSpread.value = spread;
  u.uSize.value.set(...size);
  u.uColor.value.set(color);
  u.uAlpha.value = alpha;
  return <mesh geometry={geo} material={mat} frustumCulled={false} visible={visible} renderOrder={5} />;
}

/** Heat shimmer and a breath of vapour over a running turbine's stack; nothing when it has tripped. */
export function Exhaust({ top, r, running, tex, day = 1 }) {
  const k = THREE.MathUtils.clamp(running, 0, 1) * day;
  return (
    <group visible={k > 0.02}>
      <Puffs origin={[top[0], top[1] + 0.6, top[2]]} rise={[0, 16, 0]} drift={[WIND.x * 9, 0, WIND.z * 9]} life={3.2} spread={r * 0.5} size={[r * 1.6, r * 4.5]} color="#fff2e0" alpha={0.028 * k} count={18} tex={tex} />
      <Puffs origin={[top[0], top[1] + 0.2, top[2]]} rise={[0, 7, 0]} drift={[WIND.x * 4, 0, WIND.z * 4]} life={1.4} spread={r * 0.35} size={[r * 1.4, r * 2.4]} color="#ffd9a8" alpha={0.035 * k} count={10} tex={tex} additive />
    </group>
  );
}

/** A gas cloud: methane pale yellow-green, H2S violet; drifting downwind from the leak. */
export function GasCloud({ at, h2s = false, strength = 1, wind = 0.6, tex }) {
  return (
    <group>
      <Puffs origin={at} rise={[0, h2s ? -1.5 : 3.5, 0]} drift={[WIND.x * 26 * wind, 0, WIND.z * 26 * wind]} life={14} spread={3.2} size={[3, 15]} color={h2s ? "#b98cff" : "#d9f27a"} alpha={0.2 * strength} count={42} tex={tex} />
      <Puffs origin={at} rise={[0, 1.2, 0]} drift={[WIND.x * 8, 0, WIND.z * 8]} life={6} spread={1.6} size={[1.5, 6]} color={h2s ? "#d2b8ff" : "#f2ffb0"} alpha={0.16 * strength} count={18} tex={tex} additive />
    </group>
  );
}

const corners = (s) => {
  const [hx, hy, hz] = s.map((v) => v / 2);
  const pts = [];
  const k = 0.24;
  for (const sx of [-1, 1])
    for (const sy of [-1, 1])
      for (const sz of [-1, 1]) {
        const c = [sx * hx, sy * hy, sz * hz];
        pts.push(c, [c[0] - sx * hx * 2 * k, c[1], c[2]], c, [c[0], c[1] - sy * hy * 2 * k, c[2]], c, [c[0], c[1], c[2] - sz * hz * 2 * k]);
      }
  return pts;
};
const edges = (s) => {
  const g = new THREE.EdgesGeometry(new THREE.BoxGeometry(...s));
  const p = g.attributes.position;
  const out = [];
  for (let i = 0; i < p.count; i++) out.push([p.getX(i), p.getY(i), p.getZ(i)]);
  g.dispose();
  return out;
};

/** One asset's marker: a pulsing red (alarm) or amber (warning) volume, or cyan brackets when it is selected. */
function Marker({ zone, tone }) {
  const [c, s] = zone;
  const color = tone === "alarm" ? "#ff2a3c" : tone === "warn" ? "#ffb020" : "#38e1ff";
  const shell = useMemo(() => ghostMaterial(color, 0.05, 0.6), [color]);
  const pts = useMemo(() => (tone === "select" ? corners(s) : edges(s.map((v) => v + 0.6))), [tone, s]);
  const line = useRef();
  useEffect(() => () => shell.dispose(), [shell]);
  useFrame(({ clock }) => {
    const t = clock.elapsedTime;
    const p = tone === "select" ? 0.75 + 0.25 * Math.sin(t * 3) : 0.5 + 0.5 * Math.sin(t * 5.5);
    shell.uniforms.uFill.value = (tone === "select" ? 0.02 : 0.07) * p;
    shell.uniforms.uRim.value = (tone === "select" ? 0.25 : 0.9) * p;
    if (line.current?.material) line.current.material.opacity = 0.45 + 0.55 * p;
  });
  return (
    <group position={c}>
      <mesh material={shell} renderOrder={6}>
        <boxGeometry args={s.map((v) => v + 0.6)} />
      </mesh>
      <Line ref={line} points={pts} segments color={color} lineWidth={tone === "select" ? 2.6 : 1.8} transparent depthTest={false} renderOrder={7} />
    </group>
  );
}

/** Markers on every asset in alarm or warning and on the selected one, and red lights pulsing on the alarmed equipment. */
export function Markers({ zones, assets, selected }) {
  const list = Object.entries(zones)
    .map(([id, z]) => ({ id, z, tone: assets?.[id]?.status === "alarm" ? "alarm" : assets?.[id]?.status === "warn" ? "warn" : null }))
    .filter((m) => m.tone);
  const lights = [useRef(), useRef()];
  const hot = list.filter((m) => m.tone === "alarm").slice(0, 2);
  useFrame(({ clock }) => {
    lights.forEach((l, i) => {
      if (!l.current) return;
      const m = hot[i];
      if (!m) {
        l.current.intensity = 0;
        return;
      }
      const big = Math.max(...m.z[1]);
      l.current.position.set(m.z[0][0], m.z[0][1] + m.z[1][1] * 0.6 + 2, m.z[0][2]);
      l.current.distance = Math.max(30, big * 3.5);
      l.current.intensity = (big > 100 ? 0 : 1) * (2600 + big * 120) * (0.35 + 0.65 * (0.5 + 0.5 * Math.sin(clock.elapsedTime * 5.5)));
    });
  });
  return (
    <group>
      {list.map((m) => (
        <Marker key={`${m.id}-${m.tone}`} zone={m.z} tone={m.tone} />
      ))}
      {selected && zones[selected] && <Marker key={`sel-${selected}`} zone={zones[selected]} tone="select" />}
      {lights.map((l, i) => (
        <pointLight key={i} ref={l} color="#ff2a2a" intensity={0} decay={2} />
      ))}
    </group>
  );
}
