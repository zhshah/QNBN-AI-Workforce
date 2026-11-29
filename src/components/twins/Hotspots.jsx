import { Html } from "@react-three/drei";
import { useThree } from "@react-three/fiber";

// A twin's assets as hotspots in 3D: a dot where each one is (its anchor), coloured by its live state; an asset in alarm
// shows its name and pulses; the selected one shows its name. Clicking one selects it.
export default function Hotspots({ anchors, assets, spec, selected, onSelect, show = "all" }) {
  // Labels attach to the element that receives pointer events, known only once the canvas is created (see twin/Scene.jsx).
  const connected = useThree((s) => s.events.connected);
  if (!connected || !anchors || !spec) return null;
  const names = Object.fromEntries((spec.assets ?? []).map((a) => [a.id, a.short ?? a.name]));
  return Object.entries(anchors).map(([id, at]) => {
    if (!names[id]) return null;
    const a = assets?.[id];
    const state = a?.status ?? "ok";
    const loud = state !== "ok" || selected === id;
    if (show === "alerts" && !loud) return null;
    return (
      <Html key={id} position={at} center zIndexRange={[30, 0]} style={{ pointerEvents: "none" }}>
        <button type="button" className={`tw-spot is-${state}${selected === id ? " is-selected" : ""}${loud ? " is-loud" : ""}`} style={{ pointerEvents: "auto" }} onClick={() => onSelect?.(id)} title={names[id]}>
          <i aria-hidden="true" />
          {loud && <span>{names[id]}</span>}
        </button>
      </Html>
    );
  });
}
