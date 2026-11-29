// Where everything is on Al Thuraya Medical Centre's campus, in metres: x along the hospital's long front, z towards the
// garden (the camera side, where the facade is cut away), y up. The podium (levels 0-2) holds the emergency department,
// imaging, the theatres and critical care; the tower (levels 3-6) the pharmacy, vaccines and wards; the helipad is on top.

export const SLAB = 0.4;
export const POD = { x0: -44, x1: 44, z0: -10, z1: 10 };
export const TWR = { x0: -30, x1: 30, z0: -10, z1: 4 };
export const LV = [
  { y: 0.15, h: 5.2 },
  { y: 5.35, h: 5.2 },
  { y: 10.55, h: 4.8 },
  { y: 15.35, h: 4.2 },
  { y: 19.55, h: 4.2 },
  { y: 23.75, h: 4.2 },
  { y: 27.95, h: 4.2 },
];
export const POD_ROOF = 15.35;
export const TWR_ROOF = 32.15;
export const fy = (level) => LV[level].y;
export const top = (level) => LV[level].y + LV[level].h - SLAB;
/** The room line: rooms run from here to the cut face (8 m on the podium, 5 m in the tower); support space is behind. */
export const BACK = { pod: 2.0, twr: -1.0 };
export const front = (level) => (level <= 2 ? POD.z1 : TWR.z1);
export const back = (level) => (level <= 2 ? BACK.pod : BACK.twr);

// Departments, their floor finish and the colour that marks them on the cut face and in the labels.
export const DEPTS = [
  { id: "ed", level: 0, x0: -44, x1: -4, name: "Emergency", color: "#e5484d", floor: "#e8d9c2" },
  { id: "imaging", level: 0, x0: -4, x1: 44, name: "Imaging", color: "#7c5cff", floor: "#dcd8ea" },
  { id: "ot", level: 1, x0: -44, x1: 10, name: "Operating theatres", color: "#0d9488", floor: "#b3ddd3" },
  { id: "othub", level: 1, x0: 10, x1: 14, name: "Theatre hub", color: "#0d9488", floor: "#cbe2dc" },
  { id: "cssd", level: 1, x0: 14, x1: 30, name: "Sterile services", color: "#2f7bd8", floor: "#d1ddeb" },
  { id: "cath", level: 1, x0: 30, x1: 44, name: "Cath lab", color: "#db2777", floor: "#dcdfee" },
  { id: "icu", level: 2, x0: -44, x1: -2, name: "Intensive care", color: "#2563eb", floor: "#c9daef" },
  { id: "dialysis", level: 2, x0: -2, x1: 20, name: "Dialysis", color: "#f59e0b", floor: "#ebd9bd" },
  { id: "lab", level: 2, x0: 20, x1: 44, name: "Laboratory & blood bank", color: "#be123c", floor: "#e1e5ea" },
  { id: "pharmacy", level: 3, x0: -30, x1: 4, name: "Pharmacy", color: "#16a34a", floor: "#d2e6cf" },
  { id: "vaccines", level: 3, x0: 4, x1: 30, name: "Vaccines & children's clinic", color: "#0ea5e9", floor: "#cfe4f2" },
  { id: "ward4b", level: 4, x0: -30, x1: 30, name: "Ward 4B", color: "#d97706", floor: "#dcc29e" },
  { id: "ward5a", level: 5, x0: -30, x1: 30, name: "Ward 5A", color: "#c026d3", floor: "#e0c9ae" },
  { id: "ward6a", level: 6, x0: -30, x1: 30, name: "Ward 6A", color: "#ea580c", floor: "#dbbf9b" },
];
export const deptOf = (id) => DEPTS.find((d) => d.id === id);

// The floor labels: level, the headline and what is on it.
export const FLOORS = [
  { level: 6, tag: "L6", title: "Ward 6A", sub: "Medical ward · 10 rooms" },
  { level: 5, tag: "L5", title: "Ward 5A", sub: "Women's health" },
  { level: 4, tag: "L4", title: "Ward 4B", sub: "Surgical ward" },
  { level: 3, tag: "L3", title: "Pharmacy & vaccines", sub: "Cold room CR-01 · vaccine fridges" },
  { level: 2, tag: "L2", title: "Intensive care", sub: "ICU · dialysis · lab & blood bank" },
  { level: 1, tag: "L1", title: "Operating theatres", sub: "6 ultraclean theatres · CSSD · cath lab" },
  { level: 0, tag: "L0", title: "Emergency & imaging", sub: "Resus · CT · MRI · X-ray" },
];

// The six theatres on level 1, 9 m wide and 8 m deep; the table is 3.8 m in from the cut face.
export const THEATRES = [1, 2, 3, 4, 5, 6].map((n) => {
  const x0 = -44 + (n - 1) * 9;
  return { n, id: `OT-${n}`, x0, x1: x0 + 9, cx: x0 + 4.5, tz: 6.2 };
});
export const CANOPY = { w: 3.4, d: 3.2, y: 3.0 };
/** Sterile Services: the pass-through sterilisers sit in the wall between the clean side (front) and the wash room. */
export const STER_Z = 4.0;

// The ICU's bays on level 2, 6 m each (bay 7 is the negative-pressure isolation room).
export const ICU_BAYS = [0, 1, 2, 3, 4, 5, 6].map((i) => ({ i, cx: -41 + i * 6, x0: -44 + i * 6, x1: -38 + i * 6 }));

// Ward rooms on levels 4-6: 6 m each from the tower's left end; the nurse station is the room at x 0.
export const WARD_ROOMS = Array.from({ length: 10 }, (_, i) => ({ i, x0: -30 + i * 6, cx: -27 + i * 6 })).filter((r) => r.i !== 5);

const L0 = fy(0);
const L1 = fy(1);
const L2 = fy(2);
const L3 = fy(3);
const L4 = fy(4);

// Every asset of the spec: where it stands (its foot), how wide (the status ring) and how tall (the anchor sits above it).
export const EQUIP = {
  ...Object.fromEntries(THEATRES.map((t) => [t.id, { at: [t.cx, L1, t.tz], r: 2.7, h: 2.6, hit: [6.4, 3.3, 5.6] }])),
  "AN-T1": { at: [THEATRES[0].cx - 2.55, L1, 5.3], r: 0.75, h: 1.55, hit: [0.9, 1.6, 0.8] },
  "AN-T6": { at: [THEATRES[5].cx - 2.55, L1, 5.3], r: 0.75, h: 1.55, hit: [0.9, 1.6, 0.8] },
  "MGP-OT": { at: [11.1, L1, BACK.pod + 0.45], r: 0.8, h: 1.75, hit: [1.3, 1.2, 0.4], hitY: 1.6 },
  "CT-2": { at: [-13, L0, 4.8], r: 2.1, h: 2.25, hit: [2.6, 2.3, 3.4] },
  "V-ED-02": { at: [-31.2, L0, 5.1], r: 0.6, h: 1.55, hit: [0.7, 1.6, 0.7] },
  "XR-1": { at: [-0.5, L0, 6.0], r: 2.0, h: 2.4, hit: [3.2, 2.9, 2.6] },
  "CT-1": { at: [12.5, L0, 4.8], r: 2.1, h: 2.25, hit: [2.6, 2.3, 3.4] },
  "MRI-2": { at: [29, L0, 4.8], r: 2.6, h: 2.6, hit: [2.8, 2.8, 4.6] },
  "MRI-1": { at: [39, L0, 4.8], r: 2.6, h: 2.6, hit: [2.8, 2.8, 4.6] },
  "V-ICU-01": { at: [ICU_BAYS[0].cx - 1.55, L2, 5.3], r: 0.6, h: 1.55, hit: [0.7, 1.6, 0.7] },
  "IP-ICU-14": { at: [ICU_BAYS[3].cx + 1.45, L2, 5.7], r: 0.5, h: 1.75, hit: [0.6, 1.8, 0.6] },
  "V-ICU-06": { at: [ICU_BAYS[5].cx - 1.55, L2, 5.3], r: 0.6, h: 1.55, hit: [0.7, 1.6, 0.7] },
  "HD-07": { at: [9.95, L2, 6.0], r: 0.7, h: 1.6, hit: [0.8, 1.6, 0.8] },
  "BB-01": { at: [33.55, L2, 4.6], r: 0.7, h: 2.0, hit: [0.8, 2.0, 0.9] },
  "BB-02": { at: [33.55, L2, 5.6], r: 0.7, h: 2.0, hit: [0.8, 2.0, 0.9] },
  "ST-03": { at: [17.6, L1, STER_Z + 0.3], r: 0.95, h: 2.0, hit: [1.5, 2.0, 0.8] },
  "ST-07": { at: [21.6, L1, STER_Z + 0.3], r: 0.95, h: 2.0, hit: [1.5, 2.0, 0.8] },
  "CATH-1": { at: [37.3, L1, 6.6], r: 2.6, h: 2.5, hit: [4.6, 2.8, 3.2] },
  "CR-01": { at: [-25.5, L3, 0.4], r: 2.0, h: 2.75, hit: [3.4, 2.7, 2.8] },
  "PH-03": { at: [-19.6, L3, -0.5], r: 0.7, h: 2.0, hit: [0.9, 2.0, 0.8] },
  "VF-06": { at: [9.6, L3, -0.5], r: 0.7, h: 2.0, hit: [0.9, 2.0, 0.8] },
  "WF-4B": { at: [3.2, L4, -0.5], r: 0.6, h: 1.6, hit: [0.8, 1.6, 0.8] },
  "GAS-O2-VIE": { at: [64, 0, -4], r: 3.2, h: 12.8, hit: [4.2, 13, 4.2] },
  "GAS-AIR-2": { at: [89, 0, -8], r: 3.6, h: 3.9, hit: [8, 4, 6] },
};

// The hero view's direction (elevation and azimuth): an anchor inside a floor stays below the line the slab above hides.
const HERO_TAN = Math.tan((19 * Math.PI) / 180) / Math.cos((26 * Math.PI) / 180);
const levelOf = (y) => LV.findIndex((l) => Math.abs(l.y - y) < 0.01);

/** The spot just above each asset (hotspots and the camera's focus), kept in sight from the hero view. */
export const ANCHOR_OF = Object.fromEntries(
  Object.entries(EQUIP).map(([id, e]) => {
    const [x, y, z] = e.at;
    const level = levelOf(y);
    let ay = y + e.h + 0.35;
    if (level >= 0) {
      const depth = Math.max(0, front(level) - z);
      ay = Math.max(y + 0.7, Math.min(ay, top(level) - depth * HERO_TAN - 0.25));
    }
    return [id, [x, Math.round(ay * 100) / 100, z]];
  }),
);

// The campus.
export const PLINTH = { x0: -132, x1: 124, z0: -64, z1: 70 };
export const ROAD_Z = 52;
export const HELIPAD = { x: 12, y: TWR_ROOF + 2.3, z: -3, r: 10.5 };
export const BAY = { x0: -62, x1: -44.4, z0: -5, z1: 11, y: 5.0 };
export const YARD = { o2: [64, 0, -4], air: [89, 0, -8], energy: [79, 0, -38], chiller: [49.2, 0, -4.5] };
export const PARK = { x0: 56, x1: 114, z0: 15, z1: 42 };
