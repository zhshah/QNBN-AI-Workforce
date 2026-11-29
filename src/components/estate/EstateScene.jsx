// The Live architecture map in 3D: the Azure region as a platform, Microsoft's SaaS clouds beside it, every resource as
// a node coloured by its live state and every connection carrying packets at the rate it is really used.
import { useEffect, useMemo, useRef, useState } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import { Html, Line, OrbitControls, RoundedBox, useCursor } from "@react-three/drei";
import { Bloom, EffectComposer, SMAA, Vignette } from "@react-three/postprocessing";
import * as THREE from "three";
import { AI_NODES, compact, HEALTH, iconOf, latencyColor, packetsFor, PLACES, PLATFORM, STATE, ZONE_TILES } from "./layout.js";

const AZURE = "#0078d4";
const GOLD = "#c7a35a";

const heightOf = (zone) => (ZONE_TILES[zone]?.y ?? 0) + 0.18;
const posOf = (node) => {
  const [x, z] = PLACES[node.id] ?? [0, 0];
  return [x, heightOf(node.zone), z];
};

function Platform() {
  return (
    <group>
      <RoundedBox args={[PLATFORM.w, 0.5, PLATFORM.d]} radius={0.22} smoothness={4} position={[PLATFORM.x, -0.3, PLATFORM.z]} receiveShadow>
        <meshStandardMaterial color="#f7f9fc" metalness={0.05} roughness={0.55} />
      </RoundedBox>
      <mesh rotation-x={-Math.PI / 2} position={[PLATFORM.x, -0.04, PLATFORM.z]}>
        <planeGeometry args={[PLATFORM.w - 0.6, PLATFORM.d - 0.6, 44, 36]} />
        <meshBasicMaterial color={AZURE} wireframe transparent opacity={0.06} />
      </mesh>
      {/* the Azure region's blue rim */}
      <mesh position={[PLATFORM.x, -0.5, PLATFORM.z]}>
        <boxGeometry args={[PLATFORM.w + 0.24, 0.07, PLATFORM.d + 0.24]} />
        <meshStandardMaterial color={AZURE} metalness={0.3} roughness={0.35} emissive="#0a4a8a" emissiveIntensity={0.35} />
      </mesh>
      <Html position={[PLATFORM.x + 4, -0.2, PLATFORM.z + PLATFORM.d / 2 + 0.2]} center zIndexRange={[5, 0]} style={{ pointerEvents: "none" }}>
        <div className="est-region">Microsoft Azure · Sweden Central &amp; UAE North</div>
      </Html>
    </group>
  );
}

function ZoneTile({ id, tile }) {
  const floating = tile.y > 0.5;
  const ref = useRef();
  useFrame(({ clock }) => {
    if (floating && ref.current) ref.current.position.y = tile.y - 0.12 + Math.sin(clock.elapsedTime * 0.6 + tile.x) * 0.05;
  });
  return (
    <group ref={ref} position={[tile.x, tile.y - 0.12, tile.z]}>
      <RoundedBox args={[tile.w, floating ? 0.36 : 0.14, tile.d]} radius={floating ? 0.16 : 0.06} smoothness={3} position={[0, floating ? 0 : 0.03, 0]} receiveShadow castShadow={floating}>
        <meshStandardMaterial color={tile.tint} metalness={0.05} roughness={0.7} transparent opacity={id === "edge" ? 0.75 : 0.96} />
      </RoundedBox>
      {/* the zone's brand colour along its front edge */}
      <mesh position={[0, floating ? 0.02 : 0.05, tile.d / 2 - 0.02]}>
        <boxGeometry args={[tile.w - 0.3, floating ? 0.37 : 0.15, 0.06]} />
        <meshStandardMaterial color={tile.accent} roughness={0.4} />
      </mesh>
      {floating && <CloudPuffs w={tile.w} d={tile.d} seed={tile.x + tile.z} />}
      {/* zones in the front row carry their name on their own front edge, so it never sits over the zone behind */}
      <Html position={tile.front ? [-tile.w / 2 + 0.25, floating ? 0.02 : 0.08, tile.d / 2 + 0.06] : [-tile.w / 2 + 0.1, 2.4, -tile.d / 2 - 0.45]} zIndexRange={[6, 0]} style={{ pointerEvents: "none", transform: tile.front ? "translateY(-50%)" : undefined }}>
        <div className={`est-zone est-zone-${id}`} style={{ "--zone": tile.accent }}>
          {tile.label}
        </div>
      </Html>
    </group>
  );
}

/** Soft cloud puffs under a floating SaaS island: Microsoft's own clouds beside the Azure region. */
function CloudPuffs({ w, d, seed }) {
  const puffs = useMemo(() => {
    const out = [];
    for (let i = 0; i < 9; i++) {
      const a = (i / 9) * Math.PI * 2 + seed;
      out.push({ p: [Math.cos(a) * w * 0.38, -0.55 - (i % 3) * 0.08, Math.sin(a) * d * 0.36], r: 0.7 + ((i * 37) % 10) / 22 });
    }
    return out;
  }, [w, d, seed]);
  return (
    <group>
      {puffs.map((x, i) => (
        <mesh key={i} position={x.p}>
          <sphereGeometry args={[x.r, 18, 14]} />
          <meshStandardMaterial color="#ffffff" transparent opacity={0.6} roughness={1} depthWrite={false} />
        </mesh>
      ))}
    </group>
  );
}

const keyStat = (node, live) => {
  if (!live) return "";
  if (node.id === "app") return `${live.stats?.[0]?.[1] ?? ""}`;
  if (node.id === "voicelive") return `${live.stats?.[0]?.[1] ?? 0} open · ${compact(live.tokens)} tok`;
  if (node.id === "openai" || node.id === "embeddings") return `${compact(live.tokens)} tokens today`;
  if (node.id === "fabric") return `${live.stats?.[1]?.[1] ?? "…"} rows/min`;
  if (live.note && live.state !== "ok") return STATE[live.state]?.label ?? "";
  if (live.perMinute) return `${live.perMinute}/min`;
  return STATE[live.state]?.label ?? "";
};

/** What a resource looks like in the chosen lens: its colour, the line under its name, and whether it steps back. */
function viewOf(node, live, lens) {
  const state = live?.state ?? "idle";
  if (lens === "health") {
    const azure = live?.azure ?? [];
    const firing = azure.reduce((sum, r) => sum + (r.firing ?? 0), 0);
    const worst = azure.find((r) => r.health === "Unavailable") ?? azure.find((r) => r.health === "Degraded") ?? azure.find((r) => r.health === "Available");
    if (firing) return { color: HEALTH.Unavailable.color, stat: `${firing} alert${firing === 1 ? "" : "s"} firing`, cls: "down" };
    if (worst?.health) return { color: HEALTH[worst.health]?.color ?? HEALTH.Unknown.color, stat: `${HEALTH[worst.health]?.label ?? worst.health}${worst.rules ? ` · ${worst.rules} rule${worst.rules === 1 ? "" : "s"}` : ""}`, cls: worst.health === "Available" ? "ok" : worst.health === "Degraded" ? "degraded" : "down" };
    if (azure.length) return { color: azure.every((r) => r.running !== false) ? HEALTH.Available.color : HEALTH.Degraded.color, stat: azure[0].state ?? "Provisioned", cls: "ok" };
    return { color: STATE[state]?.color, stat: STATE[state]?.label ?? "", cls: state, dim: node.kind === "people" };
  }
  if (lens === "performance") {
    if (node.kind === "people") return { color: STATE.idle.color, stat: "", cls: "idle", dim: true };
    if (node.id === "app") {
      const cpu = live?.stats?.find(([k]) => /cpu/i.test(k))?.[1];
      return { color: latencyColor(live?.p95), stat: cpu ? `CPU ${cpu}` : "Runtime", cls: "ok" };
    }
    return live?.p95 != null ? { color: latencyColor(live.p95), stat: `p95 ${Math.round(live.p95)} ms`, cls: live.p95 <= 400 ? "ok" : live.p95 <= 1500 ? "degraded" : "down" } : { color: STATE.idle.color, stat: "no calls yet", cls: "idle" };
  }
  if (lens === "ai") {
    if (!AI_NODES.has(node.id) && node.id !== "app") return { color: STATE.idle.color, stat: "", cls: "idle", dim: true };
    return { color: "#7f5bd6", stat: node.id === "app" ? `${(live?.agents ?? []).length} agents` : live?.tokens ? `${compact(live.tokens)} tokens today` : keyStat(node, live), cls: "ai" };
  }
  return { color: STATE[state]?.color ?? "#8a8886", stat: keyStat(node, live), cls: state };
}

function ResourceNode({ node, live, selected, onSelect, labels, lens }) {
  const ref = useRef();
  const halo = useRef();
  const [hover, setHover] = useState(false);
  useCursor(hover);
  const state = live?.state ?? "idle";
  const view = viewOf(node, live, lens);
  const color = view.color ?? "#8a8886";
  const people = node.kind === "people";
  const core = node.id === "app";
  const zone = ZONE_TILES[node.zone];
  const [x, y, z] = posOf(node);
  useFrame(({ clock }) => {
    const t = clock.elapsedTime;
    if (halo.current) {
      const alarm = view.cls === "down";
      const pulse = alarm ? 0.55 + 0.45 * Math.abs(Math.sin(t * 3.2)) : view.cls === "degraded" ? 0.4 + 0.25 * Math.abs(Math.sin(t * 1.6)) : 0.28 + (live?.perMinute && lens === "traffic" ? 0.18 * Math.abs(Math.sin(t * 2.2 + x)) : 0);
      halo.current.material.opacity = view.dim ? 0.08 : pulse;
      const s = 1 + (alarm ? 0.18 * Math.abs(Math.sin(t * 3.2)) : 0);
      halo.current.scale.set(s, s, s);
    }
    if (ref.current) ref.current.position.y = y + (selected ? 0.12 + Math.sin(t * 2) * 0.04 : 0);
  });
  const click = (e) => {
    e.stopPropagation();
    onSelect(node.id);
  };
  const showStat = lens !== "traffic" || selected || hover || core || ["degraded", "down"].includes(state) || Boolean(live?.perMinute) || ["voicelive", "openai", "fabric"].includes(node.id);
  const w = core ? 3.4 : people ? 2.6 : 2.3;
  const d = core ? 3.4 : 1.5;
  const h = core ? 1.3 : people ? 0.32 : 0.55;
  const icon = iconOf(node.id);
  // Labels keep the same size relative to the map whatever the canvas height.
  const labelScale = useThree((s) => Math.min(1.6, Math.max(1, s.size.height / 580)));
  return (
    <group ref={ref} position={[x, y, z]}>
      <RoundedBox args={[w, h, d]} radius={core ? 0.3 : 0.12} smoothness={3} position={[0, h / 2, 0]} castShadow receiveShadow onClick={click} onPointerOver={(e) => (e.stopPropagation(), setHover(true))} onPointerOut={() => setHover(false)}>
        <meshStandardMaterial color={people ? "#f3f2f1" : "#ffffff"} metalness={0.08} roughness={0.32} emissive={selected || hover ? "#cfe4fb" : "#000000"} emissiveIntensity={selected || hover ? 0.5 : 0} transparent={view.dim} opacity={view.dim ? 0.45 : 1} />
      </RoundedBox>
      {/* the top panel in the zone's colour and the status strip on the front face */}
      <mesh position={[0, h + 0.012, 0]} rotation-x={-Math.PI / 2}>
        <planeGeometry args={[w - 0.34, d - 0.34]} />
        <meshStandardMaterial color={zone?.accent ?? AZURE} metalness={0.1} roughness={0.45} transparent opacity={view.dim ? 0.18 : 0.5} />
      </mesh>
      <mesh position={[0, h * (core ? 0.78 : 0.55), d / 2 + 0.012]}>
        <planeGeometry args={[w - 0.5, core ? 0.12 : 0.09]} />
        <meshBasicMaterial color={color} toneMapped={false} transparent opacity={state === "off" || view.dim ? 0.35 : 1} />
      </mesh>
      {!people &&
        [-1, 0, 1].map((i) => (
          <mesh key={i} position={[w / 2 - 0.35 - (i + 1) * 0.16, h * 0.28, d / 2 + 0.012]}>
            <circleGeometry args={[0.035, 12]} />
            <meshBasicMaterial color={i === 1 && live?.perMinute ? "#50e6ff" : color} toneMapped={false} />
          </mesh>
        ))}
      {core && (
        <mesh position={[0, h + 0.03, 0]} rotation-x={-Math.PI / 2}>
          <ringGeometry args={[1.05, 1.2, 64]} />
          <meshBasicMaterial color={color} toneMapped={false} transparent opacity={0.9} />
        </mesh>
      )}
      <mesh ref={halo} position={[0, 0.02, 0]} rotation-x={-Math.PI / 2}>
        <ringGeometry args={[Math.max(w, d) * 0.62, Math.max(w, d) * 0.7, 48]} />
        <meshBasicMaterial color={color} transparent opacity={0.3} toneMapped={false} depthWrite={false} />
      </mesh>
      {core && <AgentOrbs agents={live?.agents ?? []} />}
      {labels && (
        <Html position={[0, h + (core ? 1.5 : 0.62), 0]} center distanceFactor={15 * labelScale} zIndexRange={[12, 0]}>
          <button type="button" className={`est-label est-${view.cls}${selected ? " is-selected" : ""}${view.dim ? " is-dim" : ""}`} style={{ "--state": color }} onClick={(e) => (e.stopPropagation(), onSelect(node.id))}>
            {icon && <img src={icon} alt="" />}
            <span className="est-label-text">
              <strong>{node.short ?? node.label}</strong>
              {showStat && view.stat && <span>{view.stat}</span>}
            </span>
          </button>
        </Html>
      )}
    </group>
  );
}

/** The AI agents orbiting the runtime that hosts them; busy agents glow gold. */
function AgentOrbs({ agents }) {
  const group = useRef();
  useFrame((_, dt) => {
    if (group.current) group.current.rotation.y += dt * 0.35;
  });
  const n = Math.max(agents.length, 1);
  return (
    <group ref={group} position={[0, 1.9, 0]}>
      {agents.map((a, i) => {
        const angle = (i / n) * Math.PI * 2;
        return (
          <mesh key={a.key} position={[Math.cos(angle) * 1.9, Math.sin(angle * 2) * 0.12, Math.sin(angle) * 1.9]}>
            <sphereGeometry args={[a.busy ? 0.26 : 0.2, 24, 18]} />
            <meshStandardMaterial color={a.busy ? GOLD : "#a6c8ef"} emissive={a.busy ? "#b8862e" : "#2b6cb0"} emissiveIntensity={a.busy ? 1.2 : 0.25} toneMapped={!a.busy} />
          </mesh>
        );
      })}
      <mesh rotation-x={Math.PI / 2}>
        <torusGeometry args={[1.9, 0.015, 8, 96]} />
        <meshBasicMaterial color={AZURE} transparent opacity={0.35} />
      </mesh>
    </group>
  );
}

function curveOf(a, b) {
  const start = new THREE.Vector3(a[0], a[1] + 0.35, a[2]);
  const end = new THREE.Vector3(b[0], b[1] + 0.35, b[2]);
  const mid = start.clone().lerp(end, 0.5);
  mid.y += 0.9 + start.distanceTo(end) * 0.12;
  return new THREE.QuadraticBezierCurve3(start, mid, end);
}

function Connection({ edge, from, to, live, highlight }) {
  const curve = useMemo(() => curveOf(posOf(from), posOf(to)), [from, to]);
  const points = useMemo(() => curve.getPoints(40), [curve]);
  const state = live?.state ?? "ok";
  const { count, speed } = packetsFor(live?.perMinute ?? 0);
  const packets = useRef([]);
  useFrame(({ clock }) => {
    const t = clock.elapsedTime;
    packets.current.forEach((mesh, i) => {
      if (!mesh) return;
      const forward = !edge.two || i % 2 === 0;
      const u = (t * speed + i / Math.max(count, 1)) % 1;
      mesh.position.copy(curve.getPointAt(forward ? u : 1 - u));
    });
  });
  const color = state === "down" ? "#d13438" : state === "degraded" ? "#f7630c" : highlight ? "#ffb900" : AZURE;
  return (
    <group>
      <Line points={points} color={color} lineWidth={highlight ? 2.6 : state === "down" ? 2 : 1.3} transparent opacity={highlight ? 0.95 : state === "down" ? 0.9 : 0.5} dashed={state === "down"} dashSize={0.3} gapSize={0.2} />
      {state !== "down" &&
        Array.from({ length: count }, (_, i) => (
          <mesh key={i} ref={(m) => (packets.current[i] = m)}>
            <sphereGeometry args={[0.1, 12, 10]} />
            <meshBasicMaterial color={highlight ? "#ffb900" : state === "degraded" ? "#f7630c" : "#00b7f4"} toneMapped={false} />
          </mesh>
        ))}
    </group>
  );
}

export const HOME = { position: [3.2, 25, 25], target: [3.2, 0, -1.6] };

// The estate's footprint (world units) and the direction the camera looks from; the side panel covers ~400 px on the right.
const SCENE = { cx: -1.4, width: 38.5, depth: 19 };
const VIEW_DIR = new THREE.Vector3(0, 25, 26.6).normalize();
const SIDE_PX = 400;

function fitView(camera, size) {
  const half = Math.tan((camera.fov * Math.PI) / 360);
  const aspect = size.width / size.height;
  const free = Math.max(0.5, (size.width - SIDE_PX) / size.width);
  const byWidth = SCENE.width / (2 * half * aspect * free);
  const byHeight = (SCENE.depth * 0.95) / (2 * half * 0.8);
  // Perspective makes the platform's front edge wider than its middle: leave room for it.
  const distance = Math.max(byWidth, byHeight) * 1.12;
  const visibleWidth = 2 * distance * half * aspect;
  const target = new THREE.Vector3(SCENE.cx + (visibleWidth * (1 - free)) / 2, 0, -1.1);
  return { target, position: target.clone().add(VIEW_DIR.clone().multiplyScalar(distance)) };
}

function Rig({ api }) {
  const controls = useRef();
  const touched = useRef(false);
  const camera = useThree((s) => s.camera);
  const size = useThree((s) => s.size);
  const apply = () => {
    const { target, position } = fitView(camera, size);
    camera.position.copy(position);
    controls.current?.target.copy(target);
    camera.lookAt(target);
    controls.current?.update();
  };
  useEffect(() => {
    if (!touched.current) apply();
    // apply reads the latest size and camera
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [size.width, size.height]);
  api.current = {
    home: () => {
      touched.current = false;
      apply();
    },
    zoom: (f) => {
      touched.current = true;
      camera.position.lerp(controls.current?.target ?? new THREE.Vector3(), 1 - 1 / f);
      controls.current?.update();
    },
  };
  return <OrbitControls ref={controls} makeDefault target={HOME.target} enableDamping dampingFactor={0.1} minPolarAngle={0.35} maxPolarAngle={1.25} minDistance={12} maxDistance={90} onStart={() => (touched.current = true)} />;
}

export default function EstateScene({ topology, live, selected, onSelect, quality, labels, api, lens = "traffic" }) {
  const connected = useThree((s) => s.events.connected);
  const byId = useMemo(() => Object.fromEntries(topology.nodes.map((n) => [n.id, n])), [topology]);
  if (!connected) return null;
  const zones = Object.entries(ZONE_TILES).filter(([id]) => topology.nodes.some((n) => n.zone === id));
  return (
    <>
      <fog attach="fog" args={["#e9f1fb", 60, 130]} />
      <hemisphereLight args={["#ffffff", "#c9d8ec", 0.95]} />
      <ambientLight intensity={0.35} />
      <directionalLight position={[12, 26, 14]} intensity={1.6} castShadow shadow-mapSize={[2048, 2048]} shadow-camera-left={-30} shadow-camera-right={30} shadow-camera-top={20} shadow-camera-bottom={-20} shadow-bias={-0.0004} />
      <directionalLight position={[-18, 12, -10]} intensity={0.5} color="#cfe4ff" />
      <Rig api={api} />
      <group onPointerMissed={() => onSelect(null)}>
        <Platform />
        {zones.map(([id, tile]) => (
          <ZoneTile key={id} id={id} tile={tile} />
        ))}
        {topology.edges.map((e) =>
          byId[e.from] && byId[e.to] ? <Connection key={e.id} edge={e} from={byId[e.from]} to={byId[e.to]} live={lens === "traffic" || lens === "ai" ? live?.edges[e.id] : { ...live?.edges[e.id], perMinute: 0 }} highlight={selected && (e.from === selected || e.to === selected)} /> : null,
        )}
        {topology.nodes.map((n) => (
          <ResourceNode key={n.id} node={n} lens={lens} live={n.id === "app" ? { ...live?.nodes[n.id], agents: live?.agents } : live?.nodes[n.id]} selected={selected === n.id} onSelect={onSelect} labels={labels} />
        ))}
      </group>
      {quality === "high" && (
        <EffectComposer multisampling={0}>
          <Bloom mipmapBlur luminanceThreshold={0.96} luminanceSmoothing={0.1} intensity={0.35} radius={0.5} />
          <SMAA />
          <Vignette offset={0.45} darkness={0.18} />
        </EffectComposer>
      )}
    </>
  );
}
