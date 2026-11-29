// West Bay at street level, live: the street fibre cabinets with their IoT packs, the operators' 5G small cells,
// Kahramaa's substation, the depot's solar carport and chargers, QNBN's crews at work, the route-patrol drone, the
// traffic and MWC Doha's crowd. With the IoT & predictive lens, each sensor shows its reading and the energy flows show.
import { useEffect, useMemo, useRef, useState } from "react";
import { useFrame } from "@react-three/fiber";
import { Html, Line, useCursor } from "@react-three/drei";
import * as THREE from "three";
import { plainMaterial, solarTexture } from "./architecture.js";
import { BUILDINGS, CABINET_SPOTS, CARPORT, CELL_SPOTS, closureSpots, DEPOT, EXCHANGE, faultT, floorY, pathCurve, ROADS, STATE, SUBSTATION, trunkCurve } from "./layout.js";

const stop = (action) => (e) => {
  e.stopPropagation();
  action();
};
const TONE = { ok: STATE.ok, watch: STATE.watch, alarm: STATE.down, down: STATE.down, diverse: STATE.rerouted };
export const PATROL_MS = 18 * 60_000;
const num = (n, d = 0) => (n == null ? "—" : Number(n).toLocaleString("en-US", { maximumFractionDigits: d, minimumFractionDigits: d }));
const inert = () => null;
const hover = (set) => ({ onPointerOver: (e) => (e.stopPropagation(), set(true)), onPointerOut: () => set(false) });

/** A tag above something in the scene: a compact chip, the detail on hover or selection. */
function Tag({ y, tone = "ok", kind = "iot", selected, open, title, children, detail, onClick, z = 34 }) {
  return (
    <Html position={[0, y, 0]} center zIndexRange={[z, 0]}>
      <button type="button" className={`bt-iot is-${kind} tone-${tone}${selected ? " is-selected" : ""}${open ? "" : " is-compact"}`} onClick={onClick ? stop(onClick) : undefined} title={title}>
        <i aria-hidden="true" />
        <b>{children}</b>
        {open && detail && <small>{detail}</small>}
      </button>
    </Html>
  );
}

// ---------- vehicles and people ----------

/** A QNBN field van: white with the teal stripe, its beacon flashing at work. */
export function FieldVan({ position, rotation = 0, beacon = false, look }) {
  const light = useRef();
  useFrame(({ clock }) => {
    if (light.current) light.current.material.emissiveIntensity = beacon ? (Math.sin(clock.elapsedTime * 9) > 0 ? 3 : 0.2) : 0;
  });
  const body = plainMaterial(look.day ? "#f7f9fc" : "#c3cddb", { day: look.day, metal: 0.25, rough: 0.4 });
  const stripe = plainMaterial("#0d9488", { day: look.day, rough: 0.5, glow: "#14b8a6", glowIntensity: look.day ? 0 : 0.7 });
  const glass = plainMaterial("#1c3354", { day: look.day, metal: 0.6, rough: 0.15 });
  const tyre = plainMaterial("#1f2937", { day: look.day, rough: 0.9, metal: 0 });
  return (
    <group position={position} rotation-y={rotation}>
      <mesh position={[-0.08, 0.25, 0]} material={body} castShadow>
        <boxGeometry args={[0.78, 0.4, 0.46]} />
      </mesh>
      <mesh position={[0.4, 0.19, 0]} material={body} castShadow>
        <boxGeometry args={[0.26, 0.28, 0.44]} />
      </mesh>
      <mesh position={[0.48, 0.27, 0]} material={glass}>
        <boxGeometry args={[0.12, 0.11, 0.42]} />
      </mesh>
      {[0.234, -0.234].map((zz) => (
        <mesh key={zz} position={[-0.06, 0.22, zz]} material={stripe}>
          <boxGeometry args={[0.72, 0.07, 0.006]} />
        </mesh>
      ))}
      {[
        [0.32, 0.2],
        [0.32, -0.2],
        [-0.3, 0.2],
        [-0.3, -0.2],
      ].map(([xx, zz]) => (
        <mesh key={`${xx}:${zz}`} position={[xx, 0.07, zz]} rotation-x={Math.PI / 2} material={tyre}>
          <cylinderGeometry args={[0.07, 0.07, 0.06, 10]} />
        </mesh>
      ))}
      <mesh ref={light} position={[0.05, 0.48, 0]}>
        <boxGeometry args={[0.16, 0.05, 0.14]} />
        <meshStandardMaterial color="#ffb02e" emissive="#ffb02e" emissiveIntensity={0} toneMapped={false} />
      </mesh>
    </group>
  );
}

/** A field engineer in hi-vis and a hard hat, turning to the work. */
function Worker({ position, look, phase = 0 }) {
  const ref = useRef();
  useFrame(({ clock }) => {
    if (ref.current) ref.current.rotation.y = Math.sin(clock.elapsedTime * 0.8 + phase) * 0.9;
  });
  return (
    <group ref={ref} position={position}>
      <mesh position={[0, 0.27, 0]} material={plainMaterial("#f97316", { day: look.day, rough: 0.7, glow: "#fb923c", glowIntensity: look.day ? 0.05 : 0.55 })} castShadow>
        <capsuleGeometry args={[0.085, 0.24, 4, 8]} />
      </mesh>
      <mesh position={[0, 0.52, 0]} material={plainMaterial("#c8a27c", { day: look.day, rough: 0.8 })}>
        <sphereGeometry args={[0.068, 10, 10]} />
      </mesh>
      <mesh position={[0, 0.565, 0]} material={plainMaterial("#facc15", { day: look.day, rough: 0.5 })}>
        <sphereGeometry args={[0.078, 10, 6, 0, Math.PI * 2, 0, Math.PI / 2]} />
      </mesh>
    </group>
  );
}

function Cones({ spots, look }) {
  const m = plainMaterial("#f97316", { day: look.day, rough: 0.6, glow: "#f97316", glowIntensity: look.day ? 0 : 0.4 });
  return spots.map(([x, z]) => (
    <mesh key={`${x}:${z}`} position={[x, 0.1, z]} material={m}>
      <coneGeometry args={[0.065, 0.2, 10]} />
    </mesh>
  ));
}

// ---------- the crews at work ----------

/** Where a crew works on the board: at its closure, cabinet, building, the exchange, or along its trunk. */
export function crewSpot(view, c) {
  const t = c?.target ?? {};
  if (t.kind === "closure") {
    const s = closureSpots(view?.district?.closures ?? []).find((x) => x.id === t.id);
    if (s) return [s.x, s.z];
  }
  if (t.kind === "cabinet" && CABINET_SPOTS[t.id]) return [CABINET_SPOTS[t.id][0], CABINET_SPOTS[t.id][1]];
  if (t.kind === "building" && BUILDINGS[t.id]) {
    const L = BUILDINGS[t.id];
    return [L.x + (L.w ?? L.r * 2) / 2 + 0.9, L.z + (L.d ?? L.r * 2) / 2 + 0.7];
  }
  if (t.kind === "site") return [EXCHANGE.x - EXCHANGE.w / 2 - 1.2, EXCHANGE.z + 1.4];
  const trunk = view?.district?.trunks?.find((x) => x.id === (t.kind === "trunk" ? t.id : t.segment));
  if (trunk) {
    const p = trunkCurve(trunk.id, 0).getPointAt(t.km != null ? faultT(t.km, trunk.lengthKm ?? 2) : 0.5);
    return [p.x, p.z];
  }
  return null;
}
const crewName = (name = "") => name.replace(/^QNBN /, "").replace(/ \(.*\)$/, "").replace(/ splicing crew/, "");

function Crew({ c, view, look, lens, selected, onSelect, index }) {
  const [over, setOver] = useState(false);
  const van = useRef();
  useCursor(over);
  const spot = crewSpot(view, c);
  const travelling = c.status === "travelling";
  useFrame(() => {
    if (!van.current || !travelling) return;
    const from = Date.parse(c.since);
    const to = Date.parse(c.eta ?? c.since);
    const k = to > from ? Math.min(1, Math.max(0, (Date.now() - from) / (to - from))) : 1;
    van.current.position.set(0.9 - (1 - k) * 3.4, 0, -0.55 + (1 - k) * 1.1);
  });
  if (!spot) return null;
  const onSite = c.status === "on site" || c.status === "in progress";
  const dig = c.target.kind === "closure" || c.target.kind === "trunk";
  const select = () => onSelect({ kind: "crew", id: c.id });
  const tone = c.kind === "repair" ? "down" : c.kind === "works" ? "watch" : "info";
  return (
    <group position={[spot[0], 0, spot[1]]} onClick={stop(select)} {...hover(setOver)}>
      <group ref={van} position={[0.9, 0, -0.55]}>
        <FieldVan position={[0, 0, 0]} rotation={0.5} beacon={onSite || travelling} look={look} />
      </group>
      {onSite && (
        <>
          <Worker position={[-0.28, 0, 0.32]} look={look} phase={index} />
          <Worker position={[0.36, 0, 0.42]} look={look} phase={index + 1.7} />
          {dig && (
            <>
              <mesh rotation-x={-Math.PI / 2} position={[0, 0.022, 0]}>
                <circleGeometry args={[0.22, 20]} />
                <meshStandardMaterial color="#0b0f17" roughness={1} />
              </mesh>
              <mesh position={[0.05, 0.3, -0.3]} rotation-y={Math.PI / 4} material={plainMaterial("#fb923c", { day: look.day, rough: 0.8, glow: "#fb923c", glowIntensity: look.day ? 0 : 0.35 })} castShadow>
                <coneGeometry args={[0.34, 0.6, 4]} />
              </mesh>
            </>
          )}
          <Cones
            spots={[
              [-0.62, -0.42],
              [0.62, 0.78],
              [-0.62, 0.78],
              [0.1, -0.78],
            ]}
            look={look}
          />
        </>
      )}
      <mesh rotation-x={-Math.PI / 2} position={[0, 0.03, 0]}>
        <ringGeometry args={[0.9, 0.98, 40]} />
        <meshBasicMaterial color={tone === "down" ? STATE.down : tone === "watch" ? STATE.watch : "#38bdf8"} transparent opacity={0.75} toneMapped={false} />
      </mesh>
      {(lens === "ops" || selected || over) && (
        <Tag y={1.35} kind="crew" tone={tone} selected={selected} open={selected || over} title={`${c.crew}: ${c.title} · ${c.statusText}`} detail={`${c.title} · ${c.statusText}`} onClick={select} z={38}>
          {crewName(c.crew)}
        </Tag>
      )}
    </group>
  );
}

export function Crews({ view, look, lens, selection, onSelect }) {
  const crews = view.field?.crews ?? [];
  return crews.map((c, i) => <Crew key={c.id} c={c} view={view} look={look} lens={lens} index={i} selected={selection.kind === "crew" && selection.id === c.id} onSelect={onSelect} />);
}

// ---------- street cabinets and small cells ----------

function Cabinet({ c, look, lens, selected, onSelect }) {
  const [over, setOver] = useState(false);
  const door = useRef();
  const led = useRef();
  useCursor(over);
  const open = c.door === "open";
  const tone = TONE[c.status] ?? STATE.ok;
  useFrame(({ clock }, dt) => {
    if (door.current) door.current.rotation.y += ((open ? -1.9 : 0) - door.current.rotation.y) * Math.min(1, dt * 3);
    if (led.current) led.current.visible = c.status === "ok" ? true : Math.sin(clock.elapsedTime * 5) > -0.3;
  });
  const spot = CABINET_SPOTS[c.id];
  if (!spot) return null;
  const select = () => onSelect({ kind: "cabinet", id: c.id });
  const body = plainMaterial(look.day ? "#a9b4bf" : "#2a3646", { day: look.day, metal: 0.35, rough: 0.5 });
  const show = lens === "iot" || selected || over || (lens === "ops" && (open || c.status !== "ok"));
  const expanded = selected || over || c.status !== "ok";
  return (
    <group position={[spot[0], 0, spot[1]]} rotation-y={spot[2]} onClick={stop(select)} {...hover(setOver)}>
      <mesh position={[0, 0.05, 0]} material={plainMaterial(look.day ? "#d6d9de" : "#1d2430", { day: look.day, rough: 0.9, metal: 0 })} receiveShadow>
        <boxGeometry args={[0.7, 0.1, 0.44]} />
      </mesh>
      <mesh position={[0, 0.48, 0]} material={body} castShadow>
        <boxGeometry args={[0.58, 0.76, 0.32]} />
      </mesh>
      <mesh position={[0, 0.88, 0]} material={body} castShadow>
        <boxGeometry args={[0.64, 0.04, 0.38]} />
      </mesh>
      <group ref={door} position={[-0.29, 0.48, 0.162]}>
        <mesh position={[0.29, 0, 0]} material={plainMaterial(look.day ? "#b9c3cd" : "#334256", { day: look.day, metal: 0.35, rough: 0.45 })}>
          <boxGeometry args={[0.58, 0.72, 0.02]} />
        </mesh>
      </group>
      {open && (
        <mesh position={[0, 0.48, 0.13]}>
          <boxGeometry args={[0.5, 0.62, 0.02]} />
          <meshStandardMaterial color="#0f172a" emissive="#38bdf8" emissiveIntensity={0.35} />
        </mesh>
      )}
      <mesh ref={led} position={[0.22, 0.93, 0.12]}>
        <sphereGeometry args={[0.035, 8, 8]} />
        <meshBasicMaterial color={tone} toneMapped={false} />
      </mesh>
      <mesh rotation-x={-Math.PI / 2} position={[0, 0.02, 0]}>
        <ringGeometry args={[0.46, 0.53, 32]} />
        <meshBasicMaterial color={tone} transparent opacity={0.8} toneMapped={false} />
      </mesh>
      {show && (
        <Tag y={1.25} kind="cabinet" tone={c.status === "ok" ? "ok" : c.status === "alarm" ? "down" : "watch"} selected={selected} open={expanded} title={`Street cabinet ${c.id} · ${c.street}: ${num(c.tempC, 1)} °C, ${num(c.humidity, 0)}% humidity${open ? ", door open" : ""}`} detail={`${num(c.tempC, 1)} °C · ${num(c.humidity, 0)}%${open ? " · door open" : ""}`} onClick={select}>
          {c.id}
        </Tag>
      )}
    </group>
  );
}

export function Cabinets({ list = [], look, lens, selection, onSelect }) {
  return list.map((c) => <Cabinet key={c.id} c={c} look={look} lens={lens} selected={selection.kind === "cabinet" && selection.id === c.id} onSelect={onSelect} />);
}

function SmallCell({ c, look, lens, selected, onSelect, index }) {
  const [over, setOver] = useState(false);
  const head = useRef();
  const waves = useRef();
  useCursor(over);
  const tone = c.status === "down" ? STATE.down : c.status === "watch" ? STATE.watch : c.state === "diverse" ? STATE.rerouted : "#38bdf8";
  const busy = (c.prbPct ?? 0) / 100;
  useFrame(({ clock }) => {
    const t = clock.elapsedTime;
    if (head.current) head.current.material.emissiveIntensity = c.status === "down" ? 0.05 : 0.9 + Math.sin(t * 3 + index) * 0.4 + busy * 0.6;
    waves.current?.children.forEach((r, i) => {
      const k = (((t * (0.35 + busy * 0.5) + i / 3 + index * 0.13) % 1) + 1) % 1;
      r.scale.setScalar(0.4 + k * (2.4 + busy * 1.6));
      r.material.opacity = c.status === "down" ? 0 : (1 - k) * (lens === "iot" ? 0.7 : 0.3);
    });
  });
  const spot = CELL_SPOTS[c.id];
  if (!spot) return null;
  const select = () => onSelect({ kind: "cell", id: c.id });
  const metal = plainMaterial(look.day ? "#8d9bb0" : "#4a5a73", { day: look.day, metal: 0.65, rough: 0.35 });
  return (
    <group position={[spot[0], 0, spot[1]]} onClick={stop(select)} {...hover(setOver)}>
      <mesh position={[0, 0.78, 0]} material={metal} castShadow>
        <cylinderGeometry args={[0.035, 0.055, 1.56, 8]} />
      </mesh>
      <mesh position={[0.17, 1.5, 0]} material={metal}>
        <boxGeometry args={[0.36, 0.03, 0.03]} />
      </mesh>
      <mesh position={[0.34, 1.47, 0]}>
        <boxGeometry args={[0.12, 0.04, 0.08]} />
        <meshStandardMaterial color="#fff7e0" emissive="#ffd38a" emissiveIntensity={look.day ? 0 : 1.6} toneMapped={look.day} />
      </mesh>
      <mesh position={[0, 1.68, 0]} material={plainMaterial(look.day ? "#f1f5f9" : "#cbd5e1", { day: look.day, rough: 0.4, metal: 0.1 })} castShadow>
        <cylinderGeometry args={[0.1, 0.1, 0.34, 14]} />
      </mesh>
      <mesh ref={head} position={[0, 1.87, 0]}>
        <cylinderGeometry args={[0.1, 0.1, 0.05, 14]} />
        <meshStandardMaterial color={tone} emissive={tone} emissiveIntensity={1} toneMapped={false} />
      </mesh>
      <group ref={waves} position={[0, 1.7, 0]} rotation-x={-Math.PI / 2}>
        {[0, 1, 2].map((i) => (
          <mesh key={i} raycast={inert}>
            <ringGeometry args={[0.3, 0.34, 36]} />
            <meshBasicMaterial color={tone} transparent opacity={0.4} toneMapped={false} depthWrite={false} side={THREE.DoubleSide} />
          </mesh>
        ))}
      </group>
      {(lens === "iot" || selected || over || (lens === "ops" && c.status === "down")) && (
        <Tag y={2.2} kind="cell" tone={c.status === "down" ? "down" : c.status === "watch" ? "watch" : "ok"} selected={selected} open={selected || over || c.status !== "ok"} title={`${c.operator} 5G small cell ${c.id} · ${c.site}: ${c.status === "down" ? "off the air" : `${num(c.users)} users, ${num(c.prbPct)}% of its radio`}`} detail={c.status === "down" ? "off the air" : `${num(c.users)} users · ${num(c.prbPct)}%`} onClick={select}>
          {c.id}
        </Tag>
      )}
    </group>
  );
}

export function SmallCells({ list = [], look, lens, selection, onSelect }) {
  return list.map((c, i) => <SmallCell key={c.id} c={c} index={i} look={look} lens={lens} selected={selection.kind === "cell" && selection.id === c.id} onSelect={onSelect} />);
}

// ---------- energy: the substation, the depot's carport and chargers, the exchange's roof ----------

export function Substation({ e, look, lens, selected, onSelect }) {
  const [over, setOver] = useState(false);
  const units = useRef();
  useCursor(over);
  const on = e?.substation?.state !== "down";
  useFrame(({ clock }) => units.current?.children.forEach((m, i) => m.material && (m.material.emissiveIntensity = on ? 0.18 + Math.sin(clock.elapsedTime * 4 + i) * 0.08 + (look.day ? 0 : 0.25) : 0)));
  const select = () => onSelect({ kind: "energy", id: "SS-WB-11" });
  const steel = plainMaterial(look.day ? "#9aa7b8" : "#3a4a62", { day: look.day, metal: 0.6, rough: 0.4 });
  const fence = plainMaterial(look.day ? "#b8c2ce" : "#46566e", { day: look.day, metal: 0.7, rough: 0.4 });
  return (
    <group position={[SUBSTATION.x, 0, SUBSTATION.z]} onClick={stop(select)} {...hover(setOver)}>
      <mesh position={[0, 0.03, 0]} material={plainMaterial(look.day ? "#d3d7dd" : "#1b222e", { day: look.day, rough: 0.95, metal: 0 })} receiveShadow>
        <boxGeometry args={[3.1, 0.06, 2.2]} />
      </mesh>
      {[
        [0, -1.08, 3.1, 0.02],
        [0, 1.08, 3.1, 0.02],
        [-1.54, 0, 0.02, 2.2],
        [1.54, 0, 0.02, 2.2],
      ].map(([x, z, w, d]) => (
        <mesh key={`${x}:${z}`} position={[x, 0.3, z]} material={fence}>
          <boxGeometry args={[w, 0.5, d]} />
        </mesh>
      ))}
      <group ref={units}>
        {[-0.75, 0.35].map((x) => (
          <mesh key={x} position={[x, 0.42, 0.25]} castShadow>
            <boxGeometry args={[0.72, 0.72, 0.56]} />
            <meshStandardMaterial color={look.day ? "#8a96a8" : "#33435c"} metalness={0.5} roughness={0.45} emissive="#38bdf8" emissiveIntensity={0.2} />
          </mesh>
        ))}
      </group>
      {[-0.75, 0.35].map((x) =>
        [-0.18, 0, 0.18].map((dx) => (
          <mesh key={`${x}:${dx}`} position={[x + dx, 0.9, 0.25]} material={plainMaterial("#c08457", { day: look.day, rough: 0.5 })}>
            <cylinderGeometry args={[0.03, 0.04, 0.24, 8]} />
          </mesh>
        )),
      )}
      <mesh position={[0.95, 0.42, -0.58]} material={steel} castShadow>
        <boxGeometry args={[0.95, 0.8, 0.6]} />
      </mesh>
      <mesh position={[0.95, 0.45, -0.275]}>
        <planeGeometry args={[0.2, 0.18]} />
        <meshBasicMaterial color="#facc15" />
      </mesh>
      {(lens === "iot" || selected || over) && (
        <Tag y={1.5} kind="energy" tone={on ? "ok" : "down"} selected={selected} open title="Kahramaa's substation feeding West Bay CO" detail={on ? `${num(e?.gridKw)} kW · ${num(e?.substation?.kv, 2)} kV` : "mains lost"} onClick={select}>
          Kahramaa SS-WB-11
        </Tag>
      )}
    </group>
  );
}

/** A clone of the panels' texture repeated `n` times across (its own copy is freed when it leaves the scene). */
function usePanels(n) {
  const t = useMemo(() => {
    const c = solarTexture().clone();
    c.needsUpdate = true;
    c.wrapS = THREE.RepeatWrapping;
    c.repeat.set(n, 1);
    return c;
  }, [n]);
  useEffect(() => () => t.dispose(), [t]);
  return t;
}

/** The field depot: the depot building, the solar carport over the vans' bays and the chargers that fill them. */
export function Depot({ e, look, lens, selected, onSelect }) {
  const [over, setOver] = useState(false);
  useCursor(over);
  const panels = usePanels(4);
  const ev = e?.ev ?? { atDepot: 4, charging: 2, chargers: 4 };
  const parked = Math.min(8, ev.atDepot ?? 4);
  const select = () => onSelect({ kind: "energy", id: "EV" });
  const post = plainMaterial(look.day ? "#cfd6df" : "#3a475b", { day: look.day, metal: 0.6, rough: 0.4 });
  return (
    <group onClick={stop(select)} {...hover(setOver)}>
      <group position={[DEPOT.x, 0, DEPOT.z]}>
        <mesh position={[0, 0.55, 0]} material={plainMaterial(look.day ? "#e6ebf1" : "#1d3355", { day: look.day, rough: 0.7, metal: 0.1, glow: look.day ? null : "#2a5aa0", glowIntensity: look.day ? 0 : 0.25 })} castShadow>
          <boxGeometry args={[2.6, 1.1, 1.8]} />
        </mesh>
        <mesh position={[0, 1.13, 0]}>
          <boxGeometry args={[2.8, 0.06, 2]} />
          <meshStandardMaterial color={look.day ? "#0d9488" : "#14b8a6"} emissive="#14b8a6" emissiveIntensity={look.day ? 0.05 : 0.6} />
        </mesh>
        <mesh position={[0, 0.85, 0.905]}>
          <planeGeometry args={[1.6, 0.26]} />
          <meshStandardMaterial color="#0d9488" emissive="#14b8a6" emissiveIntensity={look.day ? 0.1 : 0.9} />
        </mesh>
      </group>
      <group position={[CARPORT.x, 0, CARPORT.z]}>
        {[-1, 0, 1].flatMap((sx) => [-1, 1].map((sz) => [sx * (CARPORT.w / 2 - 0.1), sz * (CARPORT.d / 2 - 0.1)])).map(([x, z]) => (
          <mesh key={`${x}:${z}`} position={[x, 0.55, z]} material={post}>
            <boxGeometry args={[0.07, 1.1, 0.07]} />
          </mesh>
        ))}
        <mesh position={[0, 1.13, 0]} rotation-x={-Math.PI / 2 + 0.12} castShadow receiveShadow>
          <planeGeometry args={[CARPORT.w, CARPORT.d]} />
          <meshStandardMaterial map={panels} metalness={0.55} roughness={0.25} side={THREE.DoubleSide} emissive="#1e3a8a" emissiveIntensity={look.day ? 0 : 0.15} />
        </mesh>
        {Array.from({ length: parked }, (_, i) => (
          <FieldVan key={i} position={[-CARPORT.w / 2 + 0.62 + (i % 4) * 1.2, 0, i < 4 ? -0.46 : 0.5]} rotation={Math.PI / 2} look={look} />
        ))}
        {Array.from({ length: ev.chargers ?? 4 }, (_, i) => (
          <group key={`c${i}`} position={[-CARPORT.w / 2 + 0.62 + i * 1.2 + 0.36, 0, -CARPORT.d / 2 - 0.16]}>
            <mesh position={[0, 0.26, 0]} material={plainMaterial(look.day ? "#f8fafc" : "#cbd5e1", { day: look.day, rough: 0.4, metal: 0.2 })} castShadow>
              <boxGeometry args={[0.14, 0.52, 0.1]} />
            </mesh>
            <mesh position={[0, 0.4, 0.052]}>
              <planeGeometry args={[0.1, 0.12]} />
              <meshBasicMaterial color={i < (ev.charging ?? 0) ? "#34d399" : "#94a3b8"} toneMapped={false} />
            </mesh>
          </group>
        ))}
      </group>
      {(lens === "iot" || selected || over) && (
        <group position={[CARPORT.x, 0, CARPORT.z]}>
          <Tag y={1.9} kind="energy" tone="ok" selected={selected} open title="The depot's solar carport and the fleet's chargers" detail={`${num(e?.solar?.find((s) => s.id === "PV-DEPOT")?.kw)} kW solar · ${ev.charging} van${ev.charging === 1 ? "" : "s"} charging`} onClick={select}>
            Depot · solar & chargers
          </Tag>
        </group>
      )}
    </group>
  );
}

/** The exchange's roof: its solar array and the patrol drone's dock (drawn in the roof's own frame). */
export function ExchangeRoof({ drone, look }) {
  const panels = usePanels(5);
  const docked = !drone || drone.state === "docked";
  const lid = useRef();
  useFrame((_, dt) => {
    if (lid.current) lid.current.rotation.x += ((docked ? 0 : -1.2) - lid.current.rotation.x) * Math.min(1, dt * 2);
  });
  const legs = plainMaterial(look.day ? "#aab4c2" : "#3a475b", { day: look.day, metal: 0.6, rough: 0.4 });
  return (
    <group>
      {[0.5, 1.35, 2.2].map((z) => (
        <group key={z} position={[0.45, 0, z]}>
          <mesh position={[0, 0.34, 0]} rotation-x={-Math.PI / 2 + 0.32} castShadow>
            <planeGeometry args={[5.6, 0.6]} />
            <meshStandardMaterial map={panels} metalness={0.55} roughness={0.25} side={THREE.DoubleSide} emissive="#1e3a8a" emissiveIntensity={look.day ? 0 : 0.12} />
          </mesh>
          {[-2.5, 0, 2.5].map((x) => (
            <mesh key={x} position={[x, 0.2, 0.18]} material={legs}>
              <boxGeometry args={[0.04, 0.24, 0.04]} />
            </mesh>
          ))}
        </group>
      ))}
      <group position={[-3.6, 0.1, 1.6]}>
        <mesh position={[0, 0.14, 0]} material={plainMaterial(look.day ? "#e2e8f0" : "#2a3850", { day: look.day, metal: 0.3, rough: 0.5 })} castShadow>
          <boxGeometry args={[0.72, 0.28, 0.72]} />
        </mesh>
        <group ref={lid} position={[0, 0.29, -0.36]}>
          <mesh position={[0, 0, 0.36]} material={plainMaterial(look.day ? "#cbd5e1" : "#334155", { day: look.day, metal: 0.3, rough: 0.5 })}>
            <boxGeometry args={[0.74, 0.03, 0.74]} />
          </mesh>
        </group>
        <mesh position={[0, 0.3, 0]} rotation-x={-Math.PI / 2}>
          <ringGeometry args={[0.18, 0.24, 24]} />
          <meshBasicMaterial color={docked ? "#34d399" : "#38bdf8"} toneMapped={false} />
        </mesh>
      </group>
    </group>
  );
}

// ---------- the route-patrol drone ----------

export function Drone({ d, view, look, lens, selected, onSelect }) {
  const [over, setOver] = useState(false);
  const ref = useRef();
  const rotors = useRef();
  useCursor(over);
  const trunk = view.district.trunks.find((t) => t.id === d?.route);
  const curve = useMemo(() => (d?.route ? trunkCurve(d.route, 0) : null), [d?.route]);
  useFrame(({ clock }, dt) => {
    rotors.current?.children.forEach((r) => (r.rotation.y += dt * 40));
    if (!ref.current || !curve) return;
    if (d.state === "survey") {
      const base = curve.getPointAt(faultT(d.km ?? 1, trunk?.lengthKm ?? 2));
      const a = clock.elapsedTime * 0.6;
      ref.current.position.set(base.x + Math.cos(a) * 1.2, 2.9, base.z + Math.sin(a) * 1.2);
      ref.current.rotation.y = -a;
    } else {
      const k = (Date.now() % PATROL_MS) / PATROL_MS;
      const t = 0.04 + k * 0.92;
      const p = curve.getPointAt(t);
      const tan = curve.getTangentAt(t);
      ref.current.position.set(p.x, 4.4 + Math.sin(clock.elapsedTime * 1.3) * 0.08, p.z);
      ref.current.rotation.y = Math.atan2(-tan.z, tan.x);
    }
  });
  if (!d || d.state === "docked" || !curve) return null;
  const select = () => onSelect({ kind: "drone", id: d.id });
  const shell = plainMaterial(look.day ? "#334155" : "#cbd5e1", { day: look.day, metal: 0.4, rough: 0.35 });
  return (
    <group ref={ref} onClick={stop(select)} {...hover(setOver)}>
      <mesh material={shell} castShadow>
        <boxGeometry args={[0.36, 0.09, 0.3]} />
      </mesh>
      {[Math.PI / 4, -Math.PI / 4].map((a) => (
        <mesh key={a} rotation-y={a} material={shell}>
          <boxGeometry args={[0.78, 0.03, 0.05]} />
        </mesh>
      ))}
      <group ref={rotors}>
        {[
          [0.28, 0.28],
          [-0.28, 0.28],
          [0.28, -0.28],
          [-0.28, -0.28],
        ].map(([x, z]) => (
          <mesh key={`${x}:${z}`} position={[x, 0.05, z]}>
            <boxGeometry args={[0.3, 0.008, 0.03]} />
            <meshStandardMaterial color="#94a3b8" transparent opacity={0.7} />
          </mesh>
        ))}
      </group>
      <mesh position={[0.12, -0.08, 0]}>
        <sphereGeometry args={[0.05, 10, 10]} />
        <meshStandardMaterial color="#0f172a" metalness={0.6} roughness={0.2} />
      </mesh>
      <mesh position={[0, -2.15, 0]} raycast={inert}>
        <coneGeometry args={[1.05, 4.2, 28, 1, true]} />
        <meshBasicMaterial color={d.state === "survey" ? "#fb7185" : "#38bdf8"} transparent opacity={look.day ? 0.1 : 0.14} side={THREE.DoubleSide} depthWrite={false} toneMapped={false} />
      </mesh>
      {(lens === "ops" || lens === "iot" || selected || over) && (
        <Tag y={0.55} kind="drone" tone={d.state === "survey" ? "down" : "ok"} selected={selected} open={selected || over} title={d.task} detail={`${d.task} · battery ${d.battery}%`} onClick={select} z={42}>
          {d.id}
        </Tag>
      )}
    </group>
  );
}

// ---------- life on the streets ----------

const CAR_COLORS = ["#f8fafc", "#e2e8f0", "#94a3b8", "#1f2937", "#b91c1c", "#1d4ed8", "#f1f5f9", "#475569", "#e5e7eb"];

/** Cars on West Bay's roads, both ways, headlights on at night. */
export function Traffic({ look, count = 38 }) {
  const body = useRef();
  const cabin = useRef();
  const roads = useMemo(
    () =>
      ROADS.map((pts, i) => {
        const c = pathCurve(`road${i}`, pts, 0.015);
        return { c, len: c.getLength() };
      }),
    [],
  );
  const cars = useMemo(() => {
    let s = 11;
    const r = () => ((s = (s * 16807) % 2147483647) / 2147483647);
    return Array.from({ length: count }, (_, i) => ({ road: i % roads.length, t0: r(), speed: 0.8 + r() * 0.8, dir: i % 2 ? 1 : -1, color: CAR_COLORS[i % CAR_COLORS.length] }));
  }, [count, roads.length]);
  useEffect(() => {
    const c = new THREE.Color();
    cars.forEach((car, i) => body.current?.setColorAt(i, c.set(car.color)));
    if (body.current?.instanceColor) body.current.instanceColor.needsUpdate = true;
  }, [cars]);
  const o = useMemo(() => new THREE.Object3D(), []);
  const side = useMemo(() => new THREE.Vector3(), []);
  useFrame(({ clock }) => {
    if (!body.current || !cabin.current) return;
    cars.forEach((car, i) => {
      const r = roads[car.road];
      let t = (car.t0 + (clock.elapsedTime * car.speed * car.dir) / r.len) % 1;
      if (t < 0) t += 1;
      const p = r.c.getPointAt(t);
      const tan = r.c.getTangentAt(t);
      side.set(-tan.z, 0, tan.x).multiplyScalar(0.3 * car.dir);
      o.position.set(p.x + side.x, 0.11, p.z + side.z);
      o.rotation.set(0, Math.atan2(-tan.z, tan.x) + (car.dir < 0 ? Math.PI : 0), 0);
      o.scale.set(1, 1, 1);
      o.updateMatrix();
      body.current.setMatrixAt(i, o.matrix);
      o.position.y = 0.23;
      o.updateMatrix();
      cabin.current.setMatrixAt(i, o.matrix);
    });
    body.current.instanceMatrix.needsUpdate = true;
    cabin.current.instanceMatrix.needsUpdate = true;
  });
  return (
    <group>
      <instancedMesh ref={body} args={[null, null, count]} castShadow raycast={inert}>
        <boxGeometry args={[0.46, 0.13, 0.23]} />
        <meshStandardMaterial roughness={0.3} metalness={0.5} />
      </instancedMesh>
      <instancedMesh ref={cabin} args={[null, null, count]} raycast={inert}>
        <boxGeometry args={[0.24, 0.1, 0.21]} />
        <meshStandardMaterial color={look.day ? "#1e293b" : "#0b1220"} roughness={0.15} metalness={0.6} emissive="#ffd38a" emissiveIntensity={look.day ? 0 : 0.35} />
      </instancedMesh>
    </group>
  );
}

const CROWD_COLORS = ["#f8fafc", "#0f172a", "#1d4ed8", "#e2e8f0", "#7c3aed", "#0d9488", "#334155", "#f59e0b"];
const CROWD_MAX = 110;

/** MWC Doha's visitors on the DECC's plaza: more of them as the venue fills. */
export function Crowd({ mwc, look }) {
  const ref = useRef();
  const L = BUILDINGS["B-DECC"];
  const people = useMemo(() => {
    let s = 29;
    const r = () => ((s = (s * 16807) % 2147483647) / 2147483647);
    return Array.from({ length: CROWD_MAX }, (_, i) => ({ x0: (r() - 0.5) * L.w * 0.86, z0: L.d / 2 + 0.75 + r() * 2.1, ax: 0.25 + r() * 0.6, az: 0.12 + r() * 0.3, w: 0.12 + r() * 0.3, ph: r() * 6.28, color: CROWD_COLORS[i % CROWD_COLORS.length] }));
  }, [L]);
  const visible = Math.round(16 + Math.min(1.15, (mwc?.utilPct ?? 0) / 100) * 86);
  useEffect(() => {
    const c = new THREE.Color();
    people.forEach((p, i) => ref.current?.setColorAt(i, c.set(p.color)));
    if (ref.current?.instanceColor) ref.current.instanceColor.needsUpdate = true;
  }, [people]);
  const o = useMemo(() => new THREE.Object3D(), []);
  useFrame(({ clock }) => {
    if (!ref.current) return;
    const t = clock.elapsedTime;
    people.forEach((p, i) => {
      o.position.set(L.x + p.x0 + Math.sin(t * p.w + p.ph) * p.ax, 0.15, L.z + p.z0 + Math.cos(t * p.w * 0.7 + p.ph) * p.az);
      o.scale.setScalar(i < visible ? 1 : 0.0001);
      o.updateMatrix();
      ref.current.setMatrixAt(i, o.matrix);
    });
    ref.current.instanceMatrix.needsUpdate = true;
  });
  return (
    <instancedMesh ref={ref} args={[null, null, CROWD_MAX]} raycast={inert}>
      <capsuleGeometry args={[0.055, 0.17, 3, 6]} />
      <meshStandardMaterial roughness={0.7} emissive={look.day ? "#000000" : "#334155"} emissiveIntensity={look.day ? 0 : 0.4} />
    </instancedMesh>
  );
}

// ---------- the IoT & predictive lens ----------

/** Energy moving along a cable: light running at a speed and density that grow with the power. */
function Flow({ points, kw, color, y = 0.14, label, day = false }) {
  const ref = useRef();
  const curve = useMemo(() => new THREE.CatmullRomCurve3(points.map((p) => (p.length === 3 ? new THREE.Vector3(...p) : new THREE.Vector3(p[0], y, p[1]))), false, "centripetal", 0.4), [points, y]);
  const count = Math.round(Math.min(18, 4 + kw / 12));
  const speed = 0.08 + Math.min(0.25, kw / 900);
  const o = useMemo(() => new THREE.Object3D(), []);
  useFrame(({ clock }) => {
    if (!ref.current) return;
    for (let i = 0; i < count; i++) {
      const t = ((i / count + clock.elapsedTime * speed) % 1 + 1) % 1;
      o.position.copy(curve.getPointAt(t));
      o.scale.setScalar(1);
      o.updateMatrix();
      ref.current.setMatrixAt(i, o.matrix);
    }
    ref.current.instanceMatrix.needsUpdate = true;
  });
  const mid = curve.getPointAt(0.5);
  return (
    <group>
      <Line points={curve.getPoints(40)} color={color} lineWidth={day ? 2.6 : 2} transparent opacity={day ? 0.8 : 0.45} toneMapped={false} />
      <instancedMesh key={count} ref={ref} args={[null, null, count]} raycast={inert}>
        <sphereGeometry args={[0.1, 10, 10]} />
        <meshBasicMaterial color={color} toneMapped={false} />
      </instancedMesh>
      {label && (
        <Html position={[mid.x, mid.y + 0.5, mid.z]} center zIndexRange={[26, 0]} pointerEvents="none">
          <span className="bt-flow" style={{ "--c": color }}>
            {label}
          </span>
        </Html>
      )}
    </group>
  );
}

const ROOF_Y = floorY(3, 0) + 0.4;
// Each flow's colour by night and (deeper, to hold on light ground) by day.
const FLOW_PATHS = {
  "grid-exchange": { color: "#38bdf8", day: "#0284c7", points: [[SUBSTATION.x, SUBSTATION.z - 0.9], ...SUBSTATION.cable] },
  "roof-exchange": { color: "#facc15", day: "#ca8a04", points: [[EXCHANGE.x + 0.6, ROOF_Y, EXCHANGE.z + 2.4], [EXCHANGE.x + 2.4, ROOF_Y * 0.6, EXCHANGE.z + 3.8], [EXCHANGE.x + 2.8, 0.3, EXCHANGE.z + 3.9]] },
  "depot-ev": { color: "#facc15", day: "#ca8a04", points: [[CARPORT.x, 1.2, CARPORT.z], [CARPORT.x - 0.6, 0.6, CARPORT.z - CARPORT.d / 2 - 0.1], [CARPORT.x - 1.6, 0.4, CARPORT.z - CARPORT.d / 2 - 0.2]] },
  "grid-ev": { color: "#38bdf8", day: "#0284c7", points: [[SUBSTATION.x + 1.3, SUBSTATION.z + 0.6], [-3.2, 10.6], [DEPOT.x - 1.6, DEPOT.z + 0.9]] },
  "gens-exchange": { color: "#fb923c", day: "#ea580c", points: [[EXCHANGE.x + EXCHANGE.w / 2 + 2.2, EXCHANGE.z - 0.8], [EXCHANGE.x + EXCHANGE.w / 2 + 0.9, EXCHANGE.z - 0.4], [EXCHANGE.x + EXCHANGE.w / 2 - 0.3, EXCHANGE.z - 0.2]] },
};
const FLOW_LABEL = { "grid-exchange": "Grid", "roof-exchange": "Solar", "depot-ev": "Solar → vans", "grid-ev": "Grid → vans", "gens-exchange": "Generators" };

export function EnergyFlows({ e, look = { day: false } }) {
  return (e?.flows ?? []).filter((f) => FLOW_PATHS[f.id]).map((f) => <Flow key={f.id} points={FLOW_PATHS[f.id].points} kw={f.kw} color={look.day ? FLOW_PATHS[f.id].day : FLOW_PATHS[f.id].color} day={look.day} label={f.id === "gens-exchange" ? `${FLOW_LABEL[f.id]} ${num(f.kw)} kW` : null} />);
}

// The sensors' states by night and by day (deeper shades that hold on light ground).
const SENSE = {
  night: { ok: "#34d399", watch: STATE.watch, risk: STATE.at_risk, down: STATE.down, water: STATE.water, stick: "#a5b4fc" },
  day: { ok: "#059669", watch: "#d97706", risk: "#ea580c", down: "#dc2626", water: "#0284c7", stick: "#4f46e5" },
};

/** The fibre's own sensors and the clients' premises: DAS listening points along the trunks, the closures' water sensors and each building's ONTs. */
export function SensorField({ view, look = { day: false }, onSelect }) {
  const tint = look.day ? SENSE.day : SENSE.night;
  const dots = useRef();
  const spots = useMemo(() => {
    const out = [];
    for (const t of view.district.trunks) {
      const curve = trunkCurve(t.id, 0.06);
      for (let k = 0.08; k < 0.96; k += 0.07) {
        const p = curve.getPointAt(k);
        out.push({ x: p.x, z: p.z, das: t.das ?? 12, cut: t.status === "cut" && k >= faultT(t.faultKm ?? 1, t.lengthKm ?? 2) - 0.04 && k <= faultT(t.faultKm ?? 1, t.lengthKm ?? 2) + 0.04 });
      }
    }
    return out;
  }, [view.district.trunks]);
  const o = useMemo(() => new THREE.Object3D(), []);
  const c = useMemo(() => new THREE.Color(), []);
  useFrame(({ clock }) => {
    if (!dots.current) return;
    spots.forEach((s, i) => {
      const pulse = 1 + Math.sin(clock.elapsedTime * 3 + i * 0.7) * 0.25;
      o.position.set(s.x, 0.08, s.z);
      o.scale.setScalar(s.cut ? 1.8 * pulse : pulse);
      o.updateMatrix();
      dots.current.setMatrixAt(i, o.matrix);
      dots.current.setColorAt(i, c.set(s.cut ? tint.down : s.das > 30 ? tint.risk : s.das > 22 ? tint.watch : tint.ok));
    });
    dots.current.instanceMatrix.needsUpdate = true;
    if (dots.current.instanceColor) dots.current.instanceColor.needsUpdate = true;
  });
  const closures = useMemo(() => closureSpots(view.district.closures ?? []), [view.district.closures]);
  return (
    <group>
      <instancedMesh key={spots.length} ref={dots} args={[null, null, spots.length]} raycast={inert}>
        <sphereGeometry args={[look.day ? 0.13 : 0.09, 8, 8]} />
        <meshBasicMaterial toneMapped={false} />
      </instancedMesh>
      {closures.map((cl) => (
        <group key={cl.id} position={[cl.x, 0, cl.z]}>
          <mesh position={[0, 0.3, 0]} raycast={inert}>
            <cylinderGeometry args={[0.04, 0.04, 0.6, 6]} />
            <meshBasicMaterial color={cl.status === "water" ? tint.water : tint.stick} toneMapped={false} />
          </mesh>
          {cl.status === "water" && (
            <Tag y={0.85} kind="closure" tone="watch" open title={`Splice closure ${cl.id}: taking in water`} detail={`${num(cl.humidity, 0)}% humidity`} onClick={() => onSelect({ kind: "closure", id: cl.id })} z={22}>
              {cl.id}
            </Tag>
          )}
        </group>
      ))}
      {view.district.buildings.map((b) => {
        const L = BUILDINGS[b.id];
        if (!L) return null;
        const r = (L.r ? L.r * 2 : Math.max(L.w, L.d)) * 0.68 + 0.3;
        const ok = (b.down ?? 0) === 0;
        return (
          <mesh key={b.id} position={[L.x + r * 0.7, 0.18, L.z + r * 0.7]} raycast={inert}>
            <octahedronGeometry args={[0.16]} />
            <meshBasicMaterial color={ok ? tint.ok : tint.down} toneMapped={false} />
          </mesh>
        );
      })}
    </group>
  );
}
