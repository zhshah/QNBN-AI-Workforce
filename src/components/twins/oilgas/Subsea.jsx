import { useEffect, useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import { Line } from "@react-three/drei";
import * as THREE from "three";
import { ENV } from "./env.js";
import { PSV, RISER, ROV_AT, TRUNKLINE, MP, legXZ } from "./layout.js";
import { rng } from "./kit.js";

// Under the North Field: the work-class ROV inspecting PL-07's riser (its lights, its tether up to the supply vessel),
// a school of fish round the jacket, and in the subsea lens the trunkline glowing towards Ras Laffan.

const _v = new THREE.Vector3();

export function Rov({ alarm }) {
  const group = useRef();
  const lamp = useRef();
  const beams = useRef([]);
  const [tetherPts, setPts] = useMemo(() => {
    const pts = Array.from({ length: 24 }, () => new THREE.Vector3());
    return [pts, (from, to) => {
      for (let i = 0; i < pts.length; i++) {
        const t = i / (pts.length - 1);
        pts[i].lerpVectors(from, to, t);
        pts[i].x += Math.sin(t * Math.PI) * 9;
        pts[i].y -= Math.sin(t * Math.PI) * 4;
      }
    }];
  }, []);
  const line = useRef();
  const look = useMemo(
    () => ({
      yellow: new THREE.MeshStandardMaterial({ color: "#f5b800", roughness: 0.5 }),
      black: new THREE.MeshStandardMaterial({ color: "#18191b", roughness: 0.6, metalness: 0.4 }),
      grey: new THREE.MeshStandardMaterial({ color: "#8d949b", roughness: 0.4, metalness: 0.6 }),
      lens: new THREE.MeshBasicMaterial({ color: new THREE.Color(6, 6.4, 5.6) }),
      beam: new THREE.ShaderMaterial({
        uniforms: { uK: { value: 1 } },
        vertexShader: /* glsl */ `varying vec2 vUv; varying vec3 vN; varying vec3 vV;
          #include <common>
          #include <logdepthbuf_pars_vertex>
          void main() { vUv = uv; vec4 w = modelMatrix * vec4(position, 1.0); vN = normalize(mat3(modelMatrix) * normal); vV = cameraPosition - w.xyz; gl_Position = projectionMatrix * viewMatrix * w;
          #include <logdepthbuf_vertex>
          }`,
        fragmentShader: /* glsl */ `uniform float uK; varying vec2 vUv; varying vec3 vN; varying vec3 vV;
          #include <common>
          #include <logdepthbuf_pars_fragment>
          void main() {
          #include <logdepthbuf_fragment>
          float facing = abs(dot(normalize(vN), normalize(vV)));
          float a = pow(vUv.y, 2.4) * facing * 0.2 * uK;
          gl_FragColor = vec4(vec3(0.6, 0.9, 0.85) * a, 1.0); }`,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
      }),
    }),
    [],
  );
  useEffect(() => () => Object.values(look).forEach((m) => m.dispose()), [look]);
  const target = useMemo(() => new THREE.Object3D(), []);
  useFrame(({ clock }) => {
    const t = clock.elapsedTime;
    if (!group.current) return;
    group.current.position.set(ROV_AT[0] + Math.sin(t * 0.09) * 2.4, ROV_AT[1] + Math.sin(t * 0.21) * 0.4, ROV_AT[2] + Math.cos(t * 0.07) * 1.6);
    _v.set(RISER.at(-1)[0], ROV_AT[1] - 3, RISER.at(-1)[2]);
    group.current.lookAt(_v);
    group.current.rotateY(-Math.PI / 2);
    const flick = alarm ? (Math.sin(t * 9) > 0 ? 1 : 0.15) : 1;
    if (lamp.current) lamp.current.intensity = 900 * flick * (ENV.uUnder.value > 0.5 ? 1 : 0.3);
    look.lens.color.setRGB(6 * flick, 6.4 * flick, 5.6 * flick);
    look.beam.uniforms.uK.value = flick;
    if (line.current?.geometry) {
      const from = new THREE.Vector3(...group.current.position.toArray()).add(new THREE.Vector3(0, 1.2, 0));
      const to = new THREE.Vector3(PSV.at[0] - 20, -1, PSV.at[2] - 8.5);
      setPts(from, to);
      line.current.geometry.setPositions(tetherPts.flatMap((p) => [p.x, p.y, p.z]));
    }
  });
  useEffect(() => {
    if (lamp.current) lamp.current.target = target;
  }, [target]);
  return (
    <>
      <group ref={group}>
        <mesh material={look.yellow} position={[0, 0.75, 0]}>
          <boxGeometry args={[3.0, 0.75, 1.9]} />
        </mesh>
        <mesh material={look.black} position={[0, 0, 0]}>
          <boxGeometry args={[3.1, 0.8, 1.95]} />
        </mesh>
        {[[-1.2, 0.95], [1.2, 0.95], [-1.2, -0.95], [1.2, -0.95]].map(([x, z], i) => (
          <mesh key={i} material={look.grey} position={[x, -0.1, z]} rotation={[0, 0, Math.PI / 2]}>
            <cylinderGeometry args={[0.26, 0.26, 0.55, 12, 1, true]} />
          </mesh>
        ))}
        {[-0.5, 0.5].map((z) => (
          <mesh key={z} material={look.grey} position={[1.9, -0.25, z]} rotation={[0, 0, -0.5]}>
            <boxGeometry args={[1.2, 0.14, 0.14]} />
          </mesh>
        ))}
        {[-0.6, 0.6].map((z, i) => (
          <group key={z} position={[1.6, 0.35, z]}>
            <mesh material={look.lens}>
              <sphereGeometry args={[0.13, 10, 8]} />
            </mesh>
            <mesh ref={(m) => (beams.current[i] = m)} material={look.beam} position={[4.6, -1.2, 0]} rotation={[0, 0, Math.PI / 2 + 0.25]}>
              <coneGeometry args={[2.4, 9, 20, 1, true]} />
            </mesh>
          </group>
        ))}
        <spotLight ref={lamp} position={[1.7, 0.3, 0]} angle={0.55} penumbra={0.6} distance={40} decay={2} color="#dff6ff" />
        <primitive object={target} position={[8, -2.4, 0]} />
      </group>
      <Line ref={line} points={tetherPts.map((p) => p.toArray())} color="#f5c400" lineWidth={1.4} />
    </>
  );
}

/** A school of fish circling a leg in mid water. */
export function Fish({ quality }) {
  const n = quality === "high" ? 90 : 40;
  const ref = useRef();
  const seeds = useMemo(() => {
    const R = rng(4);
    return Array.from({ length: n }, () => [R(), R(), R()]);
  }, [n]);
  const [cx, cz] = legXZ(MP, MP.legs.find((l) => l.lx === -11 && l.lz === 18), -24);
  const dummy = useMemo(() => new THREE.Object3D(), []);
  const mat = useMemo(() => new THREE.MeshStandardMaterial({ color: "#9fb3b8", roughness: 0.3, metalness: 0.7 }), []);
  const geo = useMemo(() => {
    const g = new THREE.ConeGeometry(0.14, 0.6, 5);
    g.rotateZ(-Math.PI / 2);
    return g;
  }, []);
  useEffect(
    () => () => {
      mat.dispose();
      geo.dispose();
    },
    [mat, geo],
  );
  useFrame(({ clock }) => {
    if (!ref.current) return;
    const t = clock.elapsedTime;
    seeds.forEach(([a, b, c], i) => {
      const th = t * (0.22 + a * 0.05) + a * Math.PI * 2;
      const r = 7 + b * 5;
      dummy.position.set(cx + Math.cos(th) * r, -24 + (c - 0.5) * 7 + Math.sin(t * 0.7 + i) * 0.3, cz + Math.sin(th) * r);
      dummy.rotation.set(0, -th - Math.PI / 2 + Math.sin(t * 6 + i) * 0.1, 0);
      dummy.updateMatrix();
      ref.current.setMatrixAt(i, dummy.matrix);
    });
    ref.current.instanceMatrix.needsUpdate = true;
  });
  return <instancedMesh ref={ref} args={[geo, mat, n]} frustumCulled={false} />;
}

/** PL-07 glowing in the subsea lens, the corrosion probe CP-0716 marked; red when the line is in alarm. */
export function TrunklineGlow({ on, alarm }) {
  const ring = useRef();
  const ringMat = useMemo(() => new THREE.MeshBasicMaterial({ color: "#ff3b3b", transparent: true, opacity: 0.8, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide }), []);
  useEffect(() => () => ringMat.dispose(), [ringMat]);
  const probe = TRUNKLINE[1];
  useFrame(({ clock }) => {
    const t = clock.elapsedTime;
    if (ring.current) {
      const k = (t * 0.6) % 1;
      ring.current.scale.setScalar(1 + k * 4);
      ringMat.opacity = (1 - k) * (alarm ? 0.9 : 0.35) * Math.max(on, alarm ? 0.6 : 0);
      ringMat.color.set(alarm ? "#ff2a3c" : "#ffd23f");
    }
  });
  return (
    <mesh ref={ring} material={ringMat} position={[probe[0], probe[1] + 0.2, probe[2]]} rotation={[-Math.PI / 2, 0, 0]} renderOrder={9}>
      <ringGeometry args={[1.2, 1.5, 40]} />
    </mesh>
  );
}
