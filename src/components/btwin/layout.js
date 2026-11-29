// Where everything sits in the business twin's 3D scene (about 20 m to a unit; x to the east, z to the south, so north is
// at the top of the screen). The exchange is near the middle of West Bay; the trunks leave it under the streets for the
// edges of the board, where labels say where they go. Data comes from the server by id; this file only places it.
import * as THREE from "three";

export const BOARD = { w: 66, d: 50 };
export const HOME = { target: [0, 0, 1], offset: [44, 40, 44], zoom: 15 };
export const SEA_X = 23.5;

/** The exchange: a three-storey cutaway building; floor heights in units. */
export const EXCHANGE = { x: -4, z: 1, w: 9.2, d: 7, floor: 1.75, explode: 2.6 };

export const BUILDINGS = {
  "B-DECC": { x: 11.5, z: 11.5, w: 13, d: 6.6, h: 2.6, shape: "venue" },
  "B-OOREDOO": { x: 8.5, z: -8.5, r: 1.8, h: 10.2, shape: "cylinder" },
  "B-QE": { x: 2.5, z: -14, w: 3.4, d: 3.4, h: 8.6, shape: "tower" },
  "B-QIIB": { x: 14.5, z: -13.5, w: 3, d: 3, h: 7.6, shape: "tapered" },
  "B-DUKHAN": { x: 18.8, z: -6.5, w: 2.8, d: 2.8, h: 6.3, shape: "tower" },
  "B-TOTAL": { x: 17.8, z: 2.6, w: 3, d: 2.6, h: 6.9, shape: "tower" },
  "B-AKH": { x: -12.5, z: -13.5, w: 3.8, d: 2.6, h: 6.6, shape: "hotel" },
  "B-BEIN": { x: -4.8, z: -14.5, w: 3.2, d: 3.2, h: 5.3, shape: "media" },
  "B-CRA": { x: -20, z: -6.5, w: 4.2, d: 3, h: 4.4, shape: "gov" },
  "B-MOI": { x: -17, z: 3, w: 6, d: 4, h: 5.4, shape: "gov" },
  "B-MOFA": { x: -9.5, z: 12.5, w: 5, d: 3.4, h: 4.4, shape: "gov" },
  "B-DIWAN": { x: -19, z: 14, w: 5.4, d: 4.2, h: 2.4, shape: "palace" },
};

/** The trunks' routes on the board: from the exchange (or the board's edge) along the streets, in [x, z]. */
export const TRUNK_PATHS = {
  "WB-MS-01": [[-4, 1], [3, 3.5], [11, 6.2], [16.5, 10], [18.2, 17], [18.6, 24.5]],
  "LUS-WB-02": [[-4, 1], [-3.2, -6], [-1.4, -14], [-0.6, -24.5]],
  "RY-WB-01": [[-4, 1], [-11, 3.4], [-21, 6.5], [-32.5, 7]],
  "WB-KAT-01": [[-4, 1], [-8.4, -5], [-15, -13], [-22, -24.5]],
  "WB-PRL-01": [[-4, 1], [2.6, -2.6], [10.5, -4.8], [16, -14], [21.5, -24.5]],
  "WB-DECC-01": [[-4, 1], [2.4, 5.6], [7, 9.4], [10.4, 11.2]],
  "MS-DECC-01": [[14.2, 24.5], [14, 19], [12.6, 14.2], [11.8, 12]],
};

export const DEPOT = { x: 1.8, z: 13.4 };
/** The road Gulf MEP Services' van takes from the Industrial Area (west) to the exchange's loading bay. */
export const MEP_ROAD = [[-32, 9.5], [-12, 9.5], [-2, 9.5], [-0.2, 5.6]];
export const DUCT_DEPTH = -0.55;

// The roads of the district: West Bay's grid and the Corniche along the sea.
export const ROADS = [
  [[-32.5, 9.5], [6, 9.5], [16, 7.4], [21, 4], [21.6, -6], [21, -24.5]],
  [[6, 24.5], [6, -24.5]],
  [[-32.5, -3.4], [21.4, -3.4]],
  [[-11, 24.5], [-11, -24.5]],
  [[-32.5, -10.6], [21.3, -10.6]],
  [[-32.5, 17.4], [20, 17.4]],
];

const curves = new Map();
/** A smooth curve through a route of [x, z] points at height `y` (cached by key). */
export function pathCurve(key, points, y = DUCT_DEPTH) {
  const k = `${key}:${y}`;
  if (!curves.has(k)) curves.set(k, new THREE.CatmullRomCurve3(points.map(([x, z]) => new THREE.Vector3(x, y, z)), false, "centripetal", 0.4));
  return curves.get(k);
}

/** A trunk's curve at duct depth (or at `y`). */
export const trunkCurve = (id, y = DUCT_DEPTH) => pathCurve(id, TRUNK_PATHS[id] ?? [[0, 0], [1, 1]], y);

/** Where along a trunk a fault at `km` sits (the board shows the first kilometres; far faults sit near the edge). */
export const faultT = (km, lengthKm) => Math.min(0.9, 0.22 + (Math.max(0, km) / Math.max(0.5, lengthKm)) * 0.7);

/** The district's splice closures on the board: the first on a trunk 42% along it, the second 72% (from the far end on feed B). */
export function closureSpots(closures = []) {
  const by = {};
  return closures
    .map((c) => {
      if (!TRUNK_PATHS[c.segment]) return null;
      const n = (by[c.segment] = (by[c.segment] ?? 0) + 1);
      const t = c.segment === "MS-DECC-01" ? 1 - (n === 1 ? 0.3 : 0.6) : n === 1 ? 0.42 : 0.72;
      const p = trunkCurve(c.segment).getPointAt(t);
      return { ...c, t, x: p.x, z: p.z };
    })
    .filter(Boolean);
}

// ---------- the street: cabinets, small cells, the substation and the depot's carport ----------

/** The street fibre cabinets (passive hubs with IoT packs) on the pavements: [x, z, facing]. */
export const CABINET_SPOTS = {
  "FDH-WB-01": [-14.2, 10.6, 0],
  "FDH-WB-02": [-21.5, -2.4, 0],
  "FDH-WB-03": [-8.6, -11.5, Math.PI],
  "FDH-WB-04": [7, -11.6, Math.PI / 2],
  "FDH-WB-05": [13.8, -4.3, Math.PI],
  "FDH-WB-06": [14.6, 4.6, 0.4],
};
/** The operators' 5G small cells on their poles. */
export const CELL_SPOTS = {
  "SC-WB-01": [SEA_X - 3.6, -18],
  "SC-WB-02": [SEA_X - 3.3, -9],
  "SC-WB-03": [SEA_X - 3.8, -1],
  "SC-WB-04": [SEA_X - 5.2, 7],
  "SC-WB-05": [SEA_X - 7.4, 14.5],
  "SC-WB-06": [6.6, -6],
  "SC-WB-07": [-10.4, -2.6],
  "SC-WB-08": [-1, 12.6],
};
/** Kahramaa's substation feeding the exchange (its cable runs to the exchange's corner). */
export const SUBSTATION = { x: -7.6, z: 7.3, cable: [[-7.6, 6.2], [-6.4, 5.4], [-5.6, 4.4]] };
/** The depot's carport: solar panels over the vans' bays and the chargers at its end. */
export const CARPORT = { x: DEPOT.x - 0.05, z: DEPOT.z + 1.9, w: 4.9, d: 1.95 };

/** The agents' places: the NOC floor for the network and the plant, the meet-me room, the depot, the venue, the permits desk. */
export const STATIONS = {
  operations: { at: "noc", seat: 0 },
  x_aya: { at: "noc", seat: 1 },
  x_rania: { at: "noc", seat: 2 },
  it: { at: "noc", seat: 3 },
  finance: { at: "noc", seat: 4 },
  hr: { at: "noc", seat: 5 },
  concierge: { at: "desk" },
  frontoffice: { at: "mmr" },
  transport: { at: "depot", seat: 0 },
  x_ziad: { at: "depot", seat: 1 },
  x_lina: { at: "decc" },
  x_basel: { at: "permits" },
};

/** How high a floor of the exchange sits, with the building opened by `explode` (0 closed, 1 open). */
export const floorY = (floor, explode = 0) => floor * (EXCHANGE.floor + explode * EXCHANGE.explode);

/** The board position (x, y, z) of a station: the exchange's floors move up when the building is opened. */
export function stationPosition(station, explode = 0, index = 0) {
  const e = EXCHANGE;
  switch (station?.at) {
    case "noc": {
      const a = -1 + (station.seat ?? index) * 0.4;
      return [e.x + Math.sin(a) * 2.7, floorY(2, explode) + 0.5, e.z + 1.1 - Math.cos(a) * 1.7];
    }
    case "desk":
      return [e.x + 3.5, floorY(2, explode) + 0.5, e.z + 2.6];
    case "mmr":
      return [e.x + 2.7, 0.5, e.z + 2.5];
    case "depot":
      return [DEPOT.x + 1.6 + (station.seat ?? 0) * 1.2, 0.45, DEPOT.z - 1.5];
    case "decc":
      return [BUILDINGS["B-DECC"].x - 4.6, 3, BUILDINGS["B-DECC"].z - 2.4];
    case "permits":
      return [-2.6, 0.45, -19.5];
    default:
      return [e.x, floorY(2, explode) + 0.5, e.z];
  }
}

/** The colours of states, shared by the scene and the panels. */
export const STATE = { ok: "#38d39f", watch: "#f5b942", down: "#ff5a6a", rerouted: "#5ab0ff", cut: "#ff3b4e", degraded: "#f5b942", at_risk: "#ff8a3d", water: "#4fb6ff" };

/** A rack's inlet temperature as a colour: blue at 19 °C, green at 22.5, amber at 26, orange at 29, red from 32. */
export function heatColor(c) {
  if (c == null) return "#6f86a8";
  const stops = [
    [19, [64, 140, 255]],
    [22.5, [56, 211, 159]],
    [26, [245, 196, 66]],
    [29, [255, 138, 61]],
    [32, [255, 69, 88]],
  ];
  const v = Math.max(stops[0][0], Math.min(stops.at(-1)[0], c));
  let i = 0;
  while (i < stops.length - 2 && v > stops[i + 1][0]) i++;
  const [a, ca] = stops[i];
  const [b, cb] = stops[i + 1];
  const f = (v - a) / (b - a);
  return `rgb(${ca.map((x, k) => Math.round(x + (cb[k] - x) * f)).join(",")})`;
}
