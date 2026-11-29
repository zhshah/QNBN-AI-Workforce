// The facility layer of the live hotel: where each plant asset sits on the campus, how its status is shown, and helpers
// for the IoT and energy views. The readings themselves come from /api/facility (and its 5-second ticks).
import { FACE, FLOORS, TOWER, TOWER_TOP } from "./model.js";

export const LENSES = [
  { id: "operations", label: "Operations", hint: "Rooms, AI agents, guests and missions" },
  { id: "iot", label: "IoT & AI", hint: "Live sensors and the AI's predictions" },
  { id: "energy", label: "Energy", hint: "Where the power goes, and the sun's share" },
];

export const ASSET_STATUS = {
  alert: { label: "Act now", color: "#ff3b5c", tone: "bad" },
  watch: { label: "Watch", color: "#ffa53d", tone: "warn" },
  opportunity: { label: "AI opportunity", color: "#2fd3e6", tone: "info" },
  scheduled: { label: "Fix scheduled", color: "#7d8cff", tone: "info" },
  ok: { label: "Healthy", color: "#2fd38a", tone: "ok" },
};

export const SEVERITY = { high: { label: "High", tone: "bad", color: "#ff3b5c" }, medium: { label: "Medium", tone: "warn", color: "#ffa53d" }, low: { label: "Opportunity", tone: "info", color: "#2fd3e6" } };
export const INSIGHT_STATE = { open: ["Open", "warn"], in_progress: ["Agents on it", "live"], scheduled: ["Scheduled", "info"], resolved: ["Resolved", "ok"] };

// The energy yard and the plant sit where the default view sees them over the low buildings (not behind the tower).
export const YARD = { x: -17.2, z: -8.6 };
export const PLANT = { x: 12.2, z: -7.4 };
export const CARPARK = { x: 12.4, z: 9.7, w: 6, d: 5.2 };
export const LIFT_CORE = { x: TOWER.x + TOWER.w / 2 + 0.5, z: TOWER.z + TOWER.d / 2 + 0.5, size: 0.9 };
export const AI_CORE = [3.4, 11.4, -3.6];
export const floorY = (floor) => (floor < FLOORS[0] ? TOWER.podiumH + 0.16 : TOWER.podiumH + (floor - FLOORS[0]) * TOWER.floorH + TOWER.floorH / 2);

/** Where each asset is drawn and where its label, data stream and beacon start. */
export const PLACES = {
  generator: [YARD.x + 0.8, 1.5, YARD.z - 0.8],
  diesel: [YARD.x - 2, 2.7, YARD.z - 0.6],
  energy: [YARD.x + 2.8, 1.3, YARD.z - 1],
  "chiller-1": [PLANT.x - 1.6, 1.0, PLANT.z + 1.6],
  "chiller-2": [PLANT.x, 1.0, PLANT.z + 1.6],
  "chiller-3": [PLANT.x + 1.6, 1.0, PLANT.z + 1.6],
  towers: [PLANT.x, 2.0, PLANT.z - 1.6],
  "water-roof": [TOWER.x - 1.5, TOWER_TOP + 1.3, TOWER.z + 0.3],
  "water-reserve": [2.8, 2.1, -10.6],
  lifts: [LIFT_CORE.x, TOWER_TOP - 1.2, LIFT_CORE.z],
  wifi: [TOWER.x - TOWER.w / 2 - 0.2, floorY(8), TOWER.z + TOWER.d / 2 + 0.2],
  solar: [CARPARK.x, 1.7, CARPARK.z],
  ev: [CARPARK.x - 1.8, 0.8, CARPARK.z + CARPARK.d / 2 - 0.2],
  pool: [-4.6, 0.9, 9.2],
  kitchen: [2.75, 1.3, -4.4],
  air: [-5.6, 2.0, -1.3],
  fire: [1.0, 1.9, -6.6],
};

export const ASSET_SHORT = {
  generator: "Generator",
  diesel: "Diesel",
  "chiller-1": "Chiller 1",
  "chiller-2": "Chiller 2",
  "chiller-3": "Chiller 3",
  towers: "Cooling towers",
  "water-roof": "Roof tank",
  "water-reserve": "Water reserve",
  lifts: "Lifts",
  wifi: "Wi-Fi",
  solar: "Solar",
  energy: "Substation",
  ev: "EV chargers",
  pool: "Pool plant",
  kitchen: "Cold rooms",
  air: "Air quality",
  fire: "Fire safety",
};

/** The service road from the airport road round to the energy yard (the fuel tanker uses it). */
export const SERVICE_ROAD = [
  [-19.4, 11.05],
  [-20.4, 7.4],
  [-20.8, 1.5],
  [-20.6, -3.2],
  [-19.6, -6.2],
  [-18.4, -7.0],
];

/** The headline reading of an asset, formatted (its first metric, or a summary for a few assets). */
export const headline = (asset) => {
  const by = Object.fromEntries((asset?.metrics ?? []).map((m) => [m.key, m]));
  if (asset?.id === "generator") return asset.status === "ok" ? "Standby · ready" : "Check";
  if (asset?.id === "fire") return `${fmt(by.detectors?.value ?? 0)} online`;
  if (asset?.id === "lifts") return `${asset.cars?.length ?? 4} cars · ${fmt(by.wait?.value ?? 0)} s wait`;
  if (asset?.id === "wifi") return `${fmt(by.clients?.value ?? 0)} devices`;
  const m = asset?.metrics?.[0];
  return m ? `${fmt(m.value, m.digits)}${m.unit && !m.unit.startsWith("of") ? (m.unit === "%" ? "%" : ` ${m.unit}`) : ""}` : "";
};

/** Screen offsets (px) for labels of assets that sit close together in the default view. */
export const LABEL_SHIFT = { "chiller-1": [-64, 4], "chiller-2": [0, -24], "chiller-3": [64, 14], generator: [-46, -4], energy: [40, 10], ev: [-20, 12] };
export const fmt = (value, digits = 0) => Number(value).toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits });
export const qar = (n) => `QAR ${Math.round(n).toLocaleString("en-US")}`;

/** Folds a telemetry tick into the snapshot, extending every sparkline by the new reading. */
export function mergeFacility(prev, tick) {
  if (!prev) return null;
  const old = new Map(prev.assets.map((a) => [a.id, new Map(a.metrics.map((m) => [m.key, m.history ?? []]))]));
  return {
    ...tick,
    assets: tick.assets.map((a) => ({ ...a, metrics: a.metrics.map((m) => ({ ...m, history: [...(old.get(a.id)?.get(m.key) ?? []), m.value].slice(-60) })) })),
  };
}

/** SVG path of a sparkline in a w x h box. */
export function sparkPath(values, w, h, pad = 2) {
  if (!values?.length) return "";
  const lo = Math.min(...values);
  const hi = Math.max(...values);
  const span = hi - lo || Math.abs(hi) * 0.05 || 1;
  const step = values.length > 1 ? (w - pad * 2) / (values.length - 1) : 0;
  return values.map((v, i) => `${i ? "L" : "M"}${(pad + i * step).toFixed(1)},${(h - pad - ((v - lo) / span) * (h - pad * 2)).toFixed(1)}`).join(" ");
}

/** Heat of a room for the energy view, 0 (cool, set back) to 1 (hot): occupied rooms, upper floors and the sunny west face run warmer. */
export function roomHeat(room, hour) {
  const occupied = room.status !== "vacant";
  const sun = room.slot >= FACE ? Math.max(0, Math.sin(((hour - 9) / 10) * Math.PI)) : Math.max(0, Math.sin(((hour - 6) / 10) * Math.PI)) * 0.6;
  const noise = ((room.floor * 7 + room.slot * 13) % 10) / 100;
  return Math.min(1, Math.max(0, (occupied ? 0.42 : 0.04) + ((room.floor - FLOORS[0]) / (FLOORS.length - 1)) * 0.22 + sun * 0.28 + noise));
}

const RAMP = ["#2453c7", "#1fb3d6", "#2fd38a", "#ffd23f", "#ff8a2b", "#ff3b5c"];
/** Colour of a heat value on the energy ramp (blue to red). */
export function heatColor(k) {
  const x = Math.min(0.999, Math.max(0, k)) * (RAMP.length - 1);
  const i = Math.floor(x);
  const a = RAMP[i];
  const b = RAMP[i + 1];
  const mix = (p, q) => Math.round(parseInt(p, 16) + (parseInt(q, 16) - parseInt(p, 16)) * (x - i));
  return `#${[1, 3, 5].map((o) => mix(a.slice(o, o + 2), b.slice(o, o + 2)).toString(16).padStart(2, "0")).join("")}`;
}
export const HEAT_RAMP = RAMP;
