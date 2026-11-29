import { useEffect, useRef } from "react";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { OrbitControls } from "@react-three/drei";
import { Bloom, EffectComposer, N8AO, SMAA, ToneMapping, Vignette } from "@react-three/postprocessing";
import { ToneMappingMode } from "postprocessing";
import * as THREE from "three";

// The canvas every industry's 3D digital twin is drawn in (offshore platform, hospital, ATM): a perspective camera that
// flies between the twin's views, orbit controls, and the same cinematic finish as the hotel twin. A twin's scene brings
// its own world (sky, sea, studio, lights); the canvas never adds lights.

const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);

/**
 * The camera: flies to `view` ({ position, target, fov }) whenever it changes; the person can orbit, pan and zoom freely
 * in between. After `idleSpinMs` without a touch it turns slowly round the target (the booth's attract mode).
 */
export function CameraRig({ view, limits = {}, idleSpinMs = 45_000 }) {
  const { camera } = useThree();
  const controls = useRef();
  const flight = useRef(null);
  const touched = useRef(Date.now());
  useEffect(() => {
    if (!view) return;
    const c = controls.current;
    flight.current = {
      from: { position: camera.position.clone(), target: c ? c.target.clone() : new THREE.Vector3(...view.target), fov: camera.fov },
      to: { position: new THREE.Vector3(...view.position), target: new THREE.Vector3(...view.target), fov: view.fov ?? camera.fov },
      t: 0,
      seconds: view.seconds ?? 2.2,
    };
  }, [view, camera]);
  useFrame((_, dt) => {
    const c = controls.current;
    const f = flight.current;
    if (f && c) {
      f.t = Math.min(1, f.t + dt / f.seconds);
      const k = ease(f.t);
      camera.position.lerpVectors(f.from.position, f.to.position, k);
      c.target.lerpVectors(f.from.target, f.to.target, k);
      if (f.from.fov !== f.to.fov) {
        camera.fov = f.from.fov + (f.to.fov - f.from.fov) * k;
        camera.updateProjectionMatrix();
      }
      c.update();
      if (f.t >= 1) flight.current = null;
      return;
    }
    if (c && idleSpinMs && Date.now() - touched.current > idleSpinMs) {
      const offset = camera.position.clone().sub(c.target).applyAxisAngle(new THREE.Vector3(0, 1, 0), dt * 0.035);
      camera.position.copy(c.target).add(offset);
      c.update();
    }
  });
  return (
    <OrbitControls
      ref={controls}
      makeDefault
      enableDamping
      dampingFactor={0.08}
      minDistance={limits.minDistance ?? 4}
      maxDistance={limits.maxDistance ?? 900}
      minPolarAngle={limits.minPolarAngle ?? 0.05}
      maxPolarAngle={limits.maxPolarAngle ?? Math.PI / 2 - 0.02}
      onStart={() => {
        touched.current = Date.now();
        flight.current = null;
      }}
      onEnd={() => {
        touched.current = Date.now();
      }}
    />
  );
}

/** Cinematic finish: ambient occlusion (high quality), glow on lights and flames, ACES tone mapping, SMAA and a vignette. */
export function Finish({ quality = "high", bloom = 0.85, threshold = 1.0 }) {
  return (
    <EffectComposer multisampling={0} enableNormalPass={false}>
      {quality === "high" ? <N8AO halfRes aoRadius={2.4} distanceFalloff={0.8} intensity={1.6} color="#0b1626" /> : <></>}
      <Bloom mipmapBlur luminanceThreshold={threshold} luminanceSmoothing={0.3} intensity={bloom} radius={0.7} />
      <ToneMapping mode={ToneMappingMode.ACES_FILMIC} />
      <SMAA />
      <Vignette offset={0.3} darkness={0.42} />
    </EffectComposer>
  );
}

/** Calls `onDrawn` once a few frames have rendered (screenshots and the loading veil wait for it). */
function Drawn({ onDrawn }) {
  const frames = useRef(0);
  useFrame(() => {
    frames.current += 1;
    if (frames.current === 8) onDrawn?.();
  });
  return null;
}

/**
 * The canvas: `view` is where the camera flies, `quality` "high" (shadows, ambient occlusion, sharper) or "low".
 * `camera` sets the first frame ({ position, fov, near, far }); `limits` bound the orbit controls; `finish` tunes bloom.
 */
export default function TwinCanvas({ view, quality = "high", camera, limits, finish, onDrawn, className, idleSpinMs, children }) {
  const first = camera ?? view ?? { position: [80, 60, 80], fov: 40 };
  return (
    <Canvas
      className={className}
      shadows={quality === "high"}
      dpr={quality === "high" ? [1, 1.75] : [1, 1.2]}
      gl={{ antialias: false, powerPreference: "high-performance", logarithmicDepthBuffer: true }}
      camera={{ position: first.position, fov: first.fov ?? 40, near: first.near ?? 0.3, far: first.far ?? 12_000 }}
    >
      <CameraRig view={view} limits={limits} idleSpinMs={idleSpinMs} />
      {children}
      <Finish quality={quality} {...finish} />
      <Drawn onDrawn={onDrawn} />
    </Canvas>
  );
}
