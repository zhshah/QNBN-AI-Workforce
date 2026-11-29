import { useEffect, useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";
import { ENV, GLSL_UNIFORMS, patch } from "./env.js";
import { buildCentral } from "./central.js";
import { buildCrane, buildSatellite } from "./satellite.js";
import { CRANES, EL, FAR, HELIDECK, LQ, LQ_ROOF, WHP } from "./layout.js";
import { LAMP } from "./parts.js";
import { sign } from "./textures.js";

// The platforms on screen: the merged structure (normal or ghosted for the process lens), the quarters' lit windows,
// the helideck, the signs, the two working cranes, the far platforms, and every light as a glow.

/** X-ray: a see-through blueprint look with bright rims and slow scan lines (the process lens). */
export function ghostMaterial(color = "#4fc3ff", fill = 0.035, rim = 0.42) {
  return new THREE.ShaderMaterial({
    uniforms: { ...ENV, uColor: { value: new THREE.Color(color) }, uFill: { value: fill }, uRim: { value: rim } },
    vertexShader: /* glsl */ `
      varying vec3 vN;
      varying vec3 vW;
      #include <common>
      #include <logdepthbuf_pars_vertex>
      void main() {
        vec4 w = vec4(position, 1.0);
        #ifdef USE_INSTANCING
          w = instanceMatrix * w;
        #endif
        w = modelMatrix * w;
        vW = w.xyz;
        vN = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * viewMatrix * w;
        #include <logdepthbuf_vertex>
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      uniform float uFill;
      uniform float uRim;
      varying vec3 vN;
      varying vec3 vW;
      ${GLSL_UNIFORMS}
      #include <common>
      #include <logdepthbuf_pars_fragment>
      void main() {
        #include <logdepthbuf_fragment>
        vec3 v = normalize(cameraPosition - vW);
        float f = 1.0 - abs(dot(normalize(vN), v));
        float scan = 0.75 + 0.25 * sin(vW.y * 1.6 - uTime * 2.2);
        float a = (uFill + uRim * pow(f, 2.2)) * scan;
        gl_FragColor = vec4(uColor * a, 1.0);
      }`,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
}

const GLOW_VERT = /* glsl */ `
attribute vec4 aLamp;
varying vec3 vCol;
varying vec2 vUv;
varying float vI;
uniform float uScale;
${GLSL_UNIFORMS}
#include <common>
#include <logdepthbuf_pars_vertex>
void main() {
  float kind = aLamp.w;
  float night = 1.0 - uDay;
  vec3 col = vec3(1.0, 0.52, 0.16);
  float size = 0.62;
  float inten = 0.16 + 2.3 * night;
  if (kind > 0.5 && kind < 1.5) { col = vec3(0.85, 0.92, 1.0); size = 0.5; inten = 0.1 + 2.0 * night; }
  if (kind > 1.5 && kind < 2.5) { col = vec3(1.0, 0.06, 0.03); size = 0.85; inten = (0.9 + 2.4 * night) * (0.75 + 0.25 * sin(uTime * 2.0 + aLamp.x)); }
  if (kind > 2.5 && kind < 3.5) { col = vec3(0.2, 1.0, 0.35); size = 0.38; inten = 0.35 + 2.2 * night; }
  if (kind > 3.5 && kind < 4.5) { float ph = mod(uTime + aLamp.x * 0.13, 4.0); col = vec3(1.0); size = 0.9; inten = (step(ph, 0.25) + step(0.5, ph) * step(ph, 1.25)) * (1.2 + 3.5 * night); }
  if (kind > 4.5) { col = vec3(1.0, 0.7, 0.3); size = 0.45; inten = 0.2 + 1.6 * night; }
  if (uUnder > 0.5) inten *= 0.2;
  inten *= 1.0 - 0.85 * uXray;
  vec4 mv = modelViewMatrix * vec4(aLamp.xyz, 1.0);
  float s = max(size * (0.5 + 0.9 * night) * uScale, -mv.z * 0.0026);
  mv.xy += (uv - 0.5) * s * 2.0;
  vCol = col;
  vUv = uv;
  vI = inten;
  gl_Position = projectionMatrix * mv;
  #include <logdepthbuf_vertex>
}`;
const GLOW_FRAG = /* glsl */ `
uniform sampler2D uTex;
varying vec3 vCol;
varying vec2 vUv;
varying float vI;
#include <common>
#include <logdepthbuf_pars_fragment>
void main() {
  #include <logdepthbuf_fragment>
  float g = texture2D(uTex, vUv).r;
  float core = smoothstep(0.82, 1.0, g);
  gl_FragColor = vec4(vCol * vI * (g * 0.5 + core * 2.4), 1.0);
}`;

/** Lights as glows (sodium, LED, red obstruction, green helideck, white nav-aid strobes): one draw call per set. */
export function Glows({ lamps, tex, scale = 1 }) {
  const { geo, mat } = useMemo(() => {
    const base = new THREE.PlaneGeometry(1, 1);
    const g = new THREE.InstancedBufferGeometry();
    g.index = base.index;
    g.attributes.position = base.attributes.position;
    g.attributes.uv = base.attributes.uv;
    const a = new Float32Array(Math.max(1, lamps.length) * 4);
    lamps.forEach((l, i) => a.set([l[0], l[1], l[2], l[3]], i * 4));
    g.setAttribute("aLamp", new THREE.InstancedBufferAttribute(a, 4));
    g.instanceCount = lamps.length;
    const m = new THREE.ShaderMaterial({ vertexShader: GLOW_VERT, fragmentShader: GLOW_FRAG, uniforms: { ...ENV, uTex: { value: tex.glow }, uScale: { value: scale } }, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
    return { geo: g, mat: m };
  }, [lamps, tex, scale]);
  useEffect(
    () => () => {
      geo.dispose();
      mat.dispose();
    },
    [geo, mat],
  );
  return <mesh geometry={geo} material={mat} frustumCulled={false} renderOrder={3} />;
}

/** Merged meshes, normal or ghosted. */
function Parts({ geos, mats, ghost, shadows }) {
  return Object.entries(geos).map(([k, g]) => <mesh key={k} geometry={g} material={ghost ?? mats[k] ?? mats.paint} castShadow={shadows && !ghost} receiveShadow={shadows && !ghost} />);
}

/** The quarters' four walls of windows (lit by how many are on board), its sign, the helideck and its net. */
function Quarters({ tex, mats, ghost, pob }) {
  const facade = useMemo(() => {
    const [x0, x1] = LQ.x;
    const [z0, z1] = LQ.z;
    const H = LQ_ROOF - LQ.y;
    const walls = [
      [[x0, z1], [x1, z1], [0, 0, 1], 0],
      [[x1, z1], [x1, z0], [1, 0, 0], 18],
      [[x1, z0], [x0, z0], [0, 0, -1], 24],
      [[x0, z0], [x0, z1], [-1, 0, 0], 2],
    ];
    const pos = [];
    const nor = [];
    const uv = [];
    for (const [[ax, az], [bx, bz], n, off] of walls) {
      const L = Math.hypot(bx - ax, bz - az);
      const o = [n[0] * 0.02, n[2] * 0.02];
      const q = [[ax, LQ.y, az, off, 0], [bx, LQ.y, bz, off + L, 0], [bx, LQ.y + H, bz, off + L, H], [ax, LQ.y, az, off, 0], [bx, LQ.y + H, bz, off + L, H], [ax, LQ.y + H, az, off, H]];
      for (const [x, y, z, u, v] of q) {
        pos.push(x + o[0], y, z + o[1]);
        nor.push(...n);
        uv.push(u, v);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3));
    g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
    const m = patch(new THREE.MeshStandardMaterial({ map: tex.facade, emissiveMap: tex.facadeLit, emissive: new THREE.Color(1.0, 0.56, 0.22), emissiveIntensity: 1, roughness: 0.42, metalness: 0.15 }), { weather: 0.4, windows: true });
    return { g, m };
  }, [tex]);
  const deck = useMemo(() => {
    const g = new THREE.CircleGeometry(HELIDECK.r, 8, -Math.PI / 8);
    g.rotateX(-Math.PI / 2);
    const m = patch(new THREE.MeshStandardMaterial({ map: tex.helideck, roughness: 0.82, metalness: 0.05 }), { weather: 0.3 });
    const ring = new THREE.RingGeometry(HELIDECK.r, HELIDECK.r + 1.6, 8, 1, -Math.PI / 8);
    ring.rotateX(-Math.PI / 2);
    const p = ring.attributes.position;
    const uv = ring.attributes.uv;
    for (let i = 0; i < p.count; i++) {
      const r = Math.hypot(p.getX(i), p.getZ(i));
      p.setY(i, -(r - HELIDECK.r) * 0.22);
      uv.setXY(i, p.getX(i), p.getZ(i));
    }
    ring.computeVertexNormals();
    const net = new THREE.MeshStandardMaterial({ map: tex.net, color: "#3a3f3a", transparent: true, alphaTest: 0.3, side: THREE.DoubleSide, roughness: 0.9 });
    return { g, m, ring, net };
  }, [tex]);
  const signs = useMemo(() => {
    const op = sign(["AL THURAYA", "PETROLEUM & LNG"], { w: 1024, h: 256, logo: true, font: ["bold 112px Segoe UI, Arial, sans-serif", "600 64px Segoe UI, Arial, sans-serif"] });
    const name = sign("NORTH FIELD ALPHA", { w: 2048, h: 160, bg: null, fg: "#101418", font: "bold 128px Segoe UI, Arial, sans-serif" });
    const whp = sign("NFA-07", { w: 512, h: 160, bg: null, fg: "#101418", font: "bold 130px Segoe UI, Arial, sans-serif" });
    const mk = (t) => patch(new THREE.MeshStandardMaterial({ map: t, transparent: true, roughness: 0.6, metalness: 0.1, side: THREE.DoubleSide }), {});
    return { op: mk(op), name: mk(name), whp: mk(whp), tex: [op, name, whp] };
  }, []);
  useFrame(() => {
    ENV.uLit.value = THREE.MathUtils.clamp(pob / 140, 0.15, 0.98);
    facade.m.emissiveIntensity = THREE.MathUtils.lerp(2.6, 0.35, ENV.uDay.value);
  });
  useEffect(
    () => () => {
      facade.g.dispose();
      facade.m.dispose();
      deck.g.dispose();
      deck.m.dispose();
      deck.ring.dispose();
      deck.net.dispose();
      for (const k of ["op", "name", "whp"]) signs[k].dispose();
      signs.tex.forEach((t) => t.dispose());
    },
    [facade, deck, signs],
  );
  const cx = (LQ.x[0] + LQ.x[1]) / 2;
  return (
    <group>
      <mesh geometry={facade.g} material={ghost ?? facade.m} castShadow={!ghost} receiveShadow={!ghost} />
      <group position={HELIDECK.c}>
        <mesh geometry={deck.g} material={ghost ?? deck.m} position={[0, 0.06, 0]} receiveShadow rotation={[0, Math.PI / 4 + Math.PI / 8 - Math.PI / 8, 0]} />
        {!ghost && <mesh geometry={deck.ring} material={deck.net} />}
      </group>
      {!ghost && (
        <>
          <mesh material={signs.op} position={[cx, LQ_ROOF + 2.1, LQ.z[1] + 0.25]}>
            <planeGeometry args={[13.5, 3.4]} />
          </mesh>
          <mesh material={signs.op} position={[cx, LQ_ROOF + 2.1, LQ.z[0] - 0.25]} rotation={[0, Math.PI, 0]}>
            <planeGeometry args={[13.5, 3.4]} />
          </mesh>
          <mesh material={signs.name} position={[2, EL.cellar - 1.4, 22.05]}>
            <planeGeometry args={[34, 2.65]} />
          </mesh>
          <mesh material={signs.whp} position={[WHP.cx + 11.06, EL.cellar - 1.4, WHP.cz]} rotation={[0, Math.PI / 2, 0]}>
            <planeGeometry args={[7, 2.2]} />
          </mesh>
          <mesh material={signs.whp} position={[WHP.cx, EL.cellar - 1.4, WHP.cz - 9.06]} rotation={[0, Math.PI, 0]}>
            <planeGeometry args={[7, 2.2]} />
          </mesh>
        </>
      )}
    </group>
  );
}

/** A pedestal crane that works: CR-1 lifts from the supply vessel; frozen where it stopped when it trips. */
function Crane({ spec, model, mats, ghost, stopped, load }) {
  const house = useRef();
  const boom = useRef();
  const line = useRef();
  const hook = useRef();
  const ropes = useRef();
  const state = useRef({ yaw: spec.yaw, luff: spec.luff, drop: 18, t: 0 });
  const tip = useMemo(() => new THREE.Vector3(), []);
  useFrame((_, dt) => {
    const s = state.current;
    if (spec.active && !stopped) {
      s.t += dt;
      s.yaw = spec.yaw + Math.sin(s.t * 0.045) * 0.18;
      s.luff = spec.luff + Math.sin(s.t * 0.031) * 0.06;
      s.drop = 55.5 + 8 * (0.5 + 0.5 * Math.sin(s.t * 0.08));
    } else if (!spec.active) s.drop = 4;
    if (house.current) house.current.rotation.y = s.yaw;
    if (boom.current) boom.current.rotation.z = s.luff;
    const L = model.length;
    const hx = model.foot[0] + Math.cos(s.luff) * L;
    const hy = model.foot[1] + Math.sin(s.luff) * L;
    tip.set(Math.cos(s.yaw) * hx, spec.pedestal + hy, -Math.sin(s.yaw) * hx);
    if (line.current) {
      line.current.position.set(tip.x, tip.y - s.drop / 2, tip.z);
      line.current.scale.set(1, s.drop, 1);
    }
    if (hook.current) hook.current.position.set(tip.x, tip.y - s.drop, tip.z);
    if (ropes.current) {
      const px = model.peak[0];
      const py = model.peak[1];
      const dx = hx - px;
      const dy = hy - py;
      const len = Math.hypot(dx, dy);
      ropes.current.position.set((hx + px) / 2, (hy + py) / 2, 0);
      ropes.current.rotation.set(0, 0, Math.atan2(dy, dx));
      ropes.current.scale.set(len, 1, 1);
    }
  });
  return (
    <group position={spec.at}>
      <Parts geos={model.base} mats={mats} ghost={ghost} shadows />
      <group ref={house} position={[0, spec.pedestal, 0]}>
        <Parts geos={model.house} mats={mats} ghost={ghost} shadows />
        <group ref={boom} position={model.foot}>
          <Parts geos={model.boom} mats={mats} ghost={ghost} shadows />
        </group>
        <mesh ref={ropes} material={mats.rope}>
          <boxGeometry args={[1, 0.06, 0.5]} />
        </mesh>
      </group>
      <mesh ref={line} material={mats.rope}>
        <cylinderGeometry args={[0.035, 0.035, 1, 4]} />
      </mesh>
      <group ref={hook}>
        <mesh material={mats.hook} position={[0, -0.6, 0]} castShadow>
          <boxGeometry args={[0.9, 1.2, 0.5]} />
        </mesh>
        {load && (
          <group position={[0, -1.4, 0]}>
            <mesh material={mats.rope} position={[0, -1.2, 0]}>
              <coneGeometry args={[1.9, 2.4, 4, 1, true]} />
            </mesh>
            <mesh material={mats.cargo} position={[0, -3.7, 0]} castShadow>
              <boxGeometry args={[6.06, 2.59, 2.44]} />
            </mesh>
          </group>
        )}
      </group>
    </group>
  );
}

/** The windsock on the helideck, streaming downwind and filling with the wind. */
function Windsock({ wind }) {
  const ref = useRef();
  useFrame(({ clock }) => {
    if (!ref.current) return;
    const fill = THREE.MathUtils.clamp(wind / 20, 0.15, 1);
    ref.current.rotation.set(0, -0.92 + Math.sin(clock.elapsedTime * 1.3) * 0.08, -(1 - fill) * 1.2 + Math.sin(clock.elapsedTime * 3.1) * 0.05);
  });
  const [hx, hy, hz] = HELIDECK.c;
  return (
    <group ref={ref} position={[hx + 8.5, hy + 5.3, hz - 8.5]}>
      {[0, 1, 2, 3, 4].map((i) => (
        <mesh key={i} position={[0.35 + i * 0.72, 0, 0]} rotation={[0, 0, -Math.PI / 2]}>
          <cylinderGeometry args={[0.42 - i * 0.05, 0.47 - i * 0.05, 0.72, 10, 1, true]} />
          <meshStandardMaterial color={i % 2 ? "#f4f4f0" : "#ff5a1f"} side={THREE.DoubleSide} roughness={0.8} />
        </mesh>
      ))}
    </group>
  );
}

export function CentralPlatform({ model, tex, mats, ghost, ghostEquip, quality, assets, kpis }) {
  const cranes = useMemo(() => buildCrane({ pedestal: 11, boom: 42 }), []);
  useEffect(
    () => () => {
      for (const g of ["base", "house", "boom"].flatMap((k) => Object.values(cranes[k]))) g.dispose();
    },
    [model, cranes],
  );
  const lamps = useMemo(() => {
    const list = [...model.lamps];
    const [hx, hy, hz] = HELIDECK.c;
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * Math.PI * 2;
      list.push([hx + Math.cos(a) * (HELIDECK.r + 0.15), hy + 0.3, hz + Math.sin(a) * (HELIDECK.r + 0.15), LAMP.green]);
    }
    for (const c of CRANES) list.push([c.at[0], c.at[1] + c.pedestal + 9.2, c.at[2], LAMP.red]);
    return list;
  }, [model]);
  const shadows = quality === "high";
  const pob = kpis?.pob ?? assets?.["NFA-LQ"]?.values?.pob ?? 96;
  const wind = kpis?.wind ?? 14;
  return (
    <group>
      <Parts geos={model.geos} mats={mats} ghost={ghost} shadows={shadows} />
      <Parts geos={model.equip} mats={mats} ghost={ghostEquip} shadows={shadows} />
      <Quarters tex={tex} mats={mats} ghost={ghost} pob={pob} />
      {CRANES.map((c) => (
        <Crane key={c.id} spec={c} model={cranes} mats={mats} ghost={ghost} stopped={assets?.[c.id]?.status === "alarm"} load={c.active} />
      ))}
      <Windsock wind={wind} />
      <Glows lamps={lamps} tex={tex} />
    </group>
  );
}

/** NFA-03, NFB-11 and NFC-02 out in the field: the same smaller platform, three times. */
export function FarPlatforms({ model, tex, mats, ghost }) {
  const matrices = useMemo(
    () =>
      FAR.map((f) => {
        const m = new THREE.Matrix4();
        m.compose(new THREE.Vector3(...f.at), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, f.rot, 0)), new THREE.Vector3(1, 1, 1));
        return m;
      }),
    [],
  );
  const lamps = useMemo(() => {
    const v = new THREE.Vector3();
    return matrices.flatMap((m) => model.lamps.map((l) => [...v.set(l[0], l[1], l[2]).applyMatrix4(m).toArray(), l[3]]));
  }, [model, matrices]);
  const heli = useMemo(() => {
    const g = new THREE.CircleGeometry(model.helideck.r, 8, -Math.PI / 8);
    g.rotateX(-Math.PI / 2);
    g.translate(...model.helideck.c);
    const m = patch(new THREE.MeshStandardMaterial({ map: tex.helideck, roughness: 0.85 }), {});
    return { g, m };
  }, [model, tex]);
  useEffect(
    () => () => {
      Object.values(model.geos).forEach((g) => g.dispose());
      heli.g.dispose();
      heli.m.dispose();
    },
    [model, heli],
  );
  const setup = (mesh) => {
    if (!mesh) return;
    matrices.forEach((m, i) => mesh.setMatrixAt(i, m));
    mesh.instanceMatrix.needsUpdate = true;
    mesh.computeBoundingSphere();
  };
  return (
    <group>
      {Object.entries(model.geos).map(([k, g]) => (
        <instancedMesh key={k} ref={setup} args={[g, ghost ?? mats[k] ?? mats.paint, FAR.length]} frustumCulled={false} />
      ))}
      <instancedMesh ref={setup} args={[heli.g, ghost ?? heli.m, FAR.length]} frustumCulled={false} />
      <Glows lamps={lamps} tex={tex} scale={1.6} />
    </group>
  );
}
export { buildCentral, buildSatellite };
