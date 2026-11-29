import { useEffect, useMemo, useRef } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import * as THREE from "three";
import { ENV, GLSL_NOISE, GLSL_UNIFORMS, MOON_DIR, SUN_DIR } from "./env.js";
import { MAX_BOX, MAX_LAMPS, MAX_LEGS, seaGeometry, seaMaterial, skyMaterial } from "./ocean.js";
import { C, Kit, rng } from "./kit.js";
import { CONDUCTORS, DERRICK, EL, FAR, FW_CAISSON, HELIDECK, LQ, LQ_ROOF, MP, PSV, PW_CAISSON, RISER, SEABED, TRUNKLINE, WHP, legXZ } from "./layout.js";
import { LAMP } from "./parts.js";

// The world round the platform: the sky, the sea (above and below), the seabed with PL-07 on it, the light (sun or
// moon, sky light, the reflections' environment) and, under the sea, light shafts and marine snow.

const _dir = new THREE.Vector3();
const lerp = THREE.MathUtils.lerp;
// Sodium floodlights that light the platform at night: [x, y, z, candela].
const FLOODS = [
  [-6, 36.5, 30, 2600],
  [30, 36.5, 30, 2600],
  [12, 47, 4, 2200],
  [-14, 36.5, -31, 2000],
  [0, 21, 25, 1800],
  [WHP.cx, EL.main + 6, WHP.cz + 13, 1500],
];

export function SkyDome() {
  const mat = useMemo(() => skyMaterial(), []);
  const ref = useRef();
  useFrame(({ camera }) => ref.current?.position.copy(camera.position));
  useEffect(() => () => mat.dispose(), [mat]);
  return (
    <mesh ref={ref} material={mat} renderOrder={-10} frustumCulled={false}>
      <sphereGeometry args={[10000, 48, 24]} />
    </mesh>
  );
}

/** Where the sea foams: legs, risers, caissons and conductors at the waterline, the supply vessel, the far platforms. */
function foamPoints() {
  const out = [];
  for (const leg of MP.legs) out.push([...legXZ(MP, leg, 0), 1.15, 1]);
  for (const leg of WHP.legs) out.push([...legXZ(WHP, leg, 0), 0.9, 1]);
  out.push([RISER[2][0], RISER[2][2], 0.55, 0.8]);
  out.push([FW_CAISSON.c[0], FW_CAISSON.c[1], 0.6, 0.7], [-24.5, 21.4, 0.55, 0.7], [PW_CAISSON.c[0], PW_CAISSON.c[1], 0.5, 0.7]);
  out.push([7, 0, 4.2, 0.55], [WHP.cx, WHP.cz, 3.8, 0.5], [0, 22.8, 4.2, 0.45], [0, -22.8, 4.2, 0.45], [WHP.cx, WHP.cz + 11.8, 3.2, 0.4]);
  for (const lz of [-18, 18]) {
    const [x, z] = legXZ(MP, MP.legs.find((l) => l.lx === 33 && l.lz === lz), 0);
    out.push([x + 1.9, z + Math.sign(lz) * 1.2, 0.35, 0.6]);
  }
  const [px, , pz] = PSV.at;
  const h = PSV.heading;
  for (const [t, r, s] of [[34, 4.5, 0.75], [10, 6.5, 0.45], [-20, 6.5, 0.45], [-40, 7.5, 1.0], [-46, 6, 0.9]]) out.push([px + Math.cos(h) * t, pz - Math.sin(h) * t, r, s]);
  for (const f of FAR)
    for (const [lx, lz] of [[-14, -12], [14, -12], [14, 12], [-14, 12]]) {
      const c = Math.cos(f.rot);
      const s = Math.sin(f.rot);
      out.push([f.at[0] + lx * c + lz * s, f.at[2] - lx * s + lz * c, 1.1, 1]);
    }
  return out.slice(0, MAX_LEGS);
}

/** Boxes the water reflects as the platform's dark silhouette. */
function reflectBoxes() {
  const b = [
    [[-44, 21.6, -25], [44, 40, 25]],
    [[-26, 40, -25], [44, 47.5, 25]],
    [[LQ.x[0], LQ.y, LQ.z[0]], [LQ.x[1], LQ_ROOF, LQ.z[1]]],
    [[HELIDECK.c[0] - HELIDECK.r, HELIDECK.c[1] - 1.2, HELIDECK.c[2] - HELIDECK.r], [HELIDECK.c[0] + HELIDECK.r, HELIDECK.c[1], HELIDECK.c[2] + HELIDECK.r]],
    [[DERRICK.c[0] - 4.5, DERRICK.c[1], -4.5], [DERRICK.c[0] + 4.5, DERRICK.c[1] + DERRICK.h, 4.5]],
    [[WHP.cx - 14, 21.6, WHP.cz - 11], [WHP.cx + 14, 33, WHP.cz + 11]],
  ];
  for (const leg of MP.legs) {
    const [x0, z0] = legXZ(MP, leg, 0);
    const [x1, z1] = legXZ(MP, leg, 22);
    b.push([[Math.min(x0, x1) - 1.1, 0, Math.min(z0, z1) - 1.1], [Math.max(x0, x1) + 1.1, 22, Math.max(z0, z1) + 1.1]]);
  }
  return b.slice(0, MAX_BOX);
}

/** Which of the platform's lights the sea reflects (a spread of them, plus the far platforms'). */
export function reflectedLamps(lamps, far) {
  const pick = lamps.filter((l) => l[3] === LAMP.sodium || l[3] === LAMP.led);
  const step = Math.max(1, Math.floor(pick.length / (MAX_LAMPS - far.length)));
  const out = [];
  for (let i = 0; i < pick.length && out.length < MAX_LAMPS - far.length; i += step) out.push(pick[i]);
  return [...out, ...far].slice(0, MAX_LAMPS);
}

export function Ocean({ tex, quality, lamps, flare, xray }) {
  const geo = useMemo(() => (quality === "high" ? seaGeometry(160, 200) : seaGeometry(110, 128)), [quality]);
  const mat = useMemo(() => seaMaterial(tex.water), [tex]);
  useEffect(() => {
    const u = mat.uniforms;
    foamPoints().forEach((p, i) => u.uLegs.value[i].set(...p));
    reflectBoxes().forEach(([a, b], i) => {
      u.uBoxMin.value[i].set(...a);
      u.uBoxMax.value[i].set(...b);
    });
  }, [mat]);
  useEffect(() => {
    const u = mat.uniforms;
    const col = { [LAMP.sodium]: [1.0, 0.55, 0.22], [LAMP.led]: [0.85, 0.9, 1.0], [LAMP.red]: [1, 0.1, 0.06] };
    lamps.forEach((l, i) => {
      u.uLamps.value[i].set(l[0], l[1], l[2], l[3] === LAMP.led ? 0.8 : 1);
      u.uLampCol.value[i].setRGB(...(col[l[3]] ?? col[LAMP.sodium]));
    });
  }, [mat, lamps]);
  useEffect(
    () => () => {
      geo.dispose();
      mat.dispose();
    },
    [geo, mat],
  );
  useFrame(({ camera }, dt) => {
    const u = mat.uniforms;
    u.uCenter.value.set(Math.round(camera.position.x / 4) * 4, Math.round(camera.position.z / 4) * 4);
    const night = 1 - ENV.uDay.value;
    u.uLampsOn.value = 0.22 + 0.78 * night;
    u.uBoxCol.value.setRGB(lerp(0.034, 0.05, night), lerp(0.03, 0.028, night), lerp(0.027, 0.016, night));
    if (flare.current) u.uFlare.value.set(flare.current.x, flare.current.y, flare.current.z, flare.current.w * (0.35 + 1.4 * night));
    u.uOpacity.value = lerp(u.uOpacity.value, xray ? 0.42 : 1, Math.min(1, dt * 3));
  });
  return <mesh geometry={geo} material={mat} frustumCulled={false} renderOrder={-1} />;
}

/** The seabed: sand with ripples and caustics, rock dump round the jacket, PL-07 in its concrete coating. */
export function Seabed({ mats }) {
  const ground = useMemo(() => {
    const g = new THREE.PlaneGeometry(3200, 3200, 80, 80);
    g.rotateX(-Math.PI / 2);
    const p = g.attributes.position;
    const uv = g.attributes.uv;
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i) - 600;
      const z = p.getZ(i) + 300;
      p.setXYZ(i, x, SEABED + Math.sin(x * 0.013) * 0.7 + Math.cos(z * 0.017 + x * 0.004) * 0.6 + Math.sin(x * 0.07 + z * 0.05) * 0.15, z);
      uv.setXY(i, uv.getX(i) * 3200, uv.getY(i) * 3200);
    }
    g.computeVertexNormals();
    return g;
  }, []);
  const parts = useMemo(() => {
    const kit = new Kit();
    const R = rng(5);
    for (let i = 0; i < TRUNKLINE.length - 1; i++) kit.tube("paint", TRUNKLINE[i], TRUNKLINE[i + 1], 0.56, C.concrete, 16);
    for (let i = 0; i < 2; i++) {
      const a = TRUNKLINE[i];
      const b = TRUNKLINE[i + 1];
      const L = Math.hypot(b[0] - a[0], b[2] - a[2]);
      for (let s = 6; s < L; s += 12.2) {
        const t = s / L;
        const p = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
        const d = [(b[0] - a[0]) / L, 0, (b[2] - a[2]) / L];
        kit.tube("dark", [p[0] - d[0] * 0.35, p[1], p[2] - d[2] * 0.35], [p[0] + d[0] * 0.35, p[1], p[2] + d[2] * 0.35], 0.6, C.dark, 16);
      }
    }
    // the riser's bend down at the jacket and the rock dump round the leg bases and over the line
    kit.tube("jacket", RISER.at(-1), TRUNKLINE[0], 0.5, C.jacket, 14);
    const rock = new THREE.DodecahedronGeometry(1, 0);
    const scatter = (cx, cz, n, spread, size) => {
      for (let i = 0; i < n; i++) {
        const a = R() * Math.PI * 2;
        const r = Math.sqrt(R()) * spread;
        const s = size * (0.4 + R());
        kit.shape("dark", rock, [cx + Math.cos(a) * r, SEABED + s * 0.25, cz + Math.sin(a) * r], [R() * 3, R() * 3, R() * 3], [s, s * 0.6, s * 1.1], R() < 0.5 ? C.concrete : C.steel);
      }
    };
    for (const leg of MP.legs) scatter(...legXZ(MP, leg, SEABED), 14, 4.5, 0.7);
    for (const leg of WHP.legs) scatter(...legXZ(WHP, leg, SEABED), 9, 3.5, 0.6);
    for (let i = 0; i < 2; i++) scatter(TRUNKLINE[i][0], TRUNKLINE[i][2], 26, 6, 0.5);
    for (const [x, z] of CONDUCTORS.slice(0, 4)) scatter(x, z, 4, 2, 0.4);
    kit.box("paint", [TRUNKLINE[1][0] + 8, SEABED + 0.25, TRUNKLINE[1][2] + 2], [6, 0.5, 3], C.concrete, 0.2);
    kit.box("paint", [TRUNKLINE[1][0] + 15, SEABED + 0.25, TRUNKLINE[1][2] + 3.5], [6, 0.5, 3], C.concrete, 0.25);
    rock.dispose();
    return kit.build();
  }, []);
  useEffect(
    () => () => {
      ground.dispose();
      Object.values(parts).forEach((g) => g.dispose());
    },
    [ground, parts],
  );
  return (
    <group>
      <mesh geometry={ground} material={mats.seabed} />
      {Object.entries(parts).map(([k, g]) => (
        <mesh key={k} geometry={g} material={mats[k]} />
      ))}
    </group>
  );
}

const SHAFT_VERT = /* glsl */ `
attribute vec4 aShaft;
varying vec2 vUv;
varying float vPhase;
${GLSL_UNIFORMS}
#include <common>
#include <logdepthbuf_pars_vertex>
void main() {
  vec2 c = cameraPosition.xz;
  vec2 base = c + mod(aShaft.xy - c + 60.0, 120.0) - 60.0;
  vec3 lean = normalize(vec3(-uSunDir.x * 0.32, -1.0, -uSunDir.z * 0.32));
  vec3 b = vec3(base.x, 0.0, base.y);
  vec3 toCam = normalize(vec3(cameraPosition.x - b.x, 0.0, cameraPosition.z - b.z) + vec3(1e-4));
  vec3 right = normalize(cross(lean, toCam));
  float w = aShaft.z * (1.0 + uv.y * 0.9);
  vec3 p = b + lean * (uv.y * 80.0) + right * (uv.x - 0.5) * w;
  vUv = uv;
  vPhase = aShaft.w;
  gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
  #include <logdepthbuf_vertex>
}`;
const SHAFT_FRAG = /* glsl */ `
varying vec2 vUv;
varying float vPhase;
${GLSL_UNIFORMS}
#include <common>
#include <logdepthbuf_pars_fragment>
${GLSL_NOISE}
void main() {
  #include <logdepthbuf_fragment>
  float edge = pow(sin(3.14159 * vUv.x), 2.0);
  float fall = pow(1.0 - vUv.y, 1.6);
  float flick = 0.55 + 0.45 * ogNoise(vec2(vUv.x * 3.0 + vPhase, uTime * 0.25 + vPhase));
  float a = edge * fall * flick * uUnder * (0.15 + 0.85 * uDay);
  gl_FragColor = vec4(vec3(0.45, 0.85, 0.8) * a * 0.32, 1.0);
}`;
const SNOW_VERT = /* glsl */ `
attribute vec3 aSeed;
varying float vA;
${GLSL_UNIFORMS}
#include <common>
#include <logdepthbuf_pars_vertex>
void main() {
  vec3 c = cameraPosition;
  vec3 s = position + vec3(sin(uTime * 0.2 + aSeed.x) * 0.6, -uTime * 0.12 * aSeed.y, cos(uTime * 0.17 + aSeed.z) * 0.6);
  vec3 p = c + mod(s - c + 25.0, 50.0) - 25.0;
  p.y = min(p.y, -0.6);
  vec4 mv = viewMatrix * vec4(p, 1.0);
  gl_PointSize = clamp(90.0 * aSeed.y / -mv.z, 1.0, 6.0);
  vA = uUnder * smoothstep(40.0, 4.0, -mv.z);
  gl_Position = projectionMatrix * mv;
  #include <logdepthbuf_vertex>
}`;
const SNOW_FRAG = /* glsl */ `
varying float vA;
#include <common>
#include <logdepthbuf_pars_fragment>
void main() {
  #include <logdepthbuf_fragment>
  float d = length(gl_PointCoord - 0.5);
  float a = smoothstep(0.5, 0.1, d) * vA;
  gl_FragColor = vec4(vec3(0.6, 0.78, 0.72) * a * 0.55, 1.0);
}`;

/** Light shafts from the surface and drifting marine snow, round the camera while it is under the sea. */
export function Underwater({ quality }) {
  const shafts = useMemo(() => {
    const base = new THREE.PlaneGeometry(1, 1);
    base.translate(0.5, 0.5, 0);
    const g = new THREE.InstancedBufferGeometry();
    g.index = base.index;
    g.attributes.position = base.attributes.position;
    g.attributes.uv = base.attributes.uv;
    const R = rng(8);
    const n = quality === "high" ? 26 : 12;
    const a = new Float32Array(n * 4);
    for (let i = 0; i < n; i++) a.set([R() * 120, R() * 120, 2 + R() * 7, R() * 40], i * 4);
    g.setAttribute("aShaft", new THREE.InstancedBufferAttribute(a, 4));
    g.instanceCount = n;
    const m = new THREE.ShaderMaterial({ vertexShader: SHAFT_VERT, fragmentShader: SHAFT_FRAG, uniforms: ENV, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide });
    return { g, m };
  }, [quality]);
  const snow = useMemo(() => {
    const n = quality === "high" ? 2400 : 800;
    const R = rng(12);
    const p = new Float32Array(n * 3);
    const s = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      p.set([R() * 50, -R() * 50, R() * 50], i * 3);
      s.set([R() * 6.28, 0.4 + R(), R() * 6.28], i * 3);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(p, 3));
    g.setAttribute("aSeed", new THREE.BufferAttribute(s, 3));
    const m = new THREE.ShaderMaterial({ vertexShader: SNOW_VERT, fragmentShader: SNOW_FRAG, uniforms: ENV, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
    return { g, m };
  }, [quality]);
  const group = useRef();
  useFrame(() => {
    if (group.current) group.current.visible = ENV.uUnder.value > 0.5;
  });
  useEffect(
    () => () => {
      for (const x of [shafts, snow]) {
        x.g.dispose();
        x.m.dispose();
      }
    },
    [shafts, snow],
  );
  return (
    <group ref={group} visible={false}>
      <mesh geometry={shafts.g} material={shafts.m} frustumCulled={false} renderOrder={2} />
      <points geometry={snow.g} material={snow.m} frustumCulled={false} renderOrder={2} />
    </group>
  );
}

/** Sunlight (or moonlight) with the shadows, the sky's light, and the environment for reflections, made from the sky. */
export function Lights({ quality }) {
  const sun = useRef();
  const hemi = useRef();
  const { scene, gl } = useThree();
  const env = useMemo(() => {
    const s = new THREE.Scene();
    const m = skyMaterial();
    m.uniforms.uClouds.value = 0.6;
    s.add(new THREE.Mesh(new THREE.SphereGeometry(50, 32, 16), m));
    return { scene: s, pm: new THREE.PMREMGenerator(gl), key: null, rt: null };
  }, [gl]);
  useEffect(
    () => () => {
      env.rt?.dispose();
      env.pm.dispose();
      env.scene.traverse((o) => {
        o.geometry?.dispose();
        o.material?.dispose();
      });
      scene.environment = null;
    },
    [env, scene],
  );
  useFrame(() => {
    const d = ENV.uDay.value;
    const under = ENV.uUnder.value > 0.5;
    const key = `${Math.round(d * 6)}-${under}`;
    if (key !== env.key) {
      env.key = key;
      const rt = env.pm.fromScene(env.scene, 0, 0.1, 100);
      env.rt?.dispose();
      env.rt = rt;
      scene.environment = rt.texture;
    }
    scene.environmentIntensity = under ? 0.35 : lerp(0.16, 0.72, d);
    _dir.copy(MOON_DIR).lerp(SUN_DIR, d).normalize();
    if (sun.current) {
      sun.current.position.copy(_dir).multiplyScalar(700);
      sun.current.color.setRGB(lerp(0.5, 1.0, d), lerp(0.62, 0.66, d), lerp(0.98, 0.38, d));
      sun.current.intensity = lerp(0.28, 3.5, d) * (under ? 0.6 : 1);
    }
    if (hemi.current) {
      hemi.current.color.setRGB(lerp(0.09, 0.42, d), lerp(0.12, 0.52, d), lerp(0.22, 0.74, d));
      hemi.current.groundColor.setRGB(lerp(0.015, 0.1, d), lerp(0.02, 0.12, d), lerp(0.03, 0.14, d));
      hemi.current.intensity = lerp(0.35, 0.62, d) * (under ? 1.4 : 1);
      if (under) hemi.current.color.setRGB(0.12 + 0.3 * d, 0.4 * d + 0.06, 0.42 * d + 0.07);
    }
    const night = 1 - d;
    floods.current.forEach((f) => {
      if (f) f.intensity = night * night * (under ? 0 : 1) * f.userData.power;
    });
  });
  const floods = useRef([]);
  const shadows = quality === "high";
  return (
    <>
      {FLOODS.map(([x, y, z, power], i) => (
        <pointLight key={i} ref={(l) => (floods.current[i] = l ? Object.assign(l, { userData: { power } }) : null)} position={[x, y, z]} color="#ffa04a" intensity={0} distance={0} decay={2} />
      ))}
      <directionalLight
        ref={sun}
        castShadow={shadows}
        shadow-mapSize={[2048, 2048]}
        shadow-camera-left={-175}
        shadow-camera-right={175}
        shadow-camera-top={175}
        shadow-camera-bottom={-175}
        shadow-camera-near={50}
        shadow-camera-far={1400}
        shadow-bias={-0.0004}
        shadow-normalBias={0.12}
      />
      <hemisphereLight ref={hemi} />
    </>
  );
}
