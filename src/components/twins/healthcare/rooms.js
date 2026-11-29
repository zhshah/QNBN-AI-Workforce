// What is in the clinical rooms (static, built once): furniture and equipment as instanced boxes, the beds, the monitors,
// the device screens, the fridges, and the people at work. Rooms run from the room line (layout BACK) to the cut face.
import * as THREE from "three";
import { hdr, makeBins } from "./kit.jsx";
import { BACK, ICU_BAYS, WARD_ROOMS, fy, top } from "./layout.js";
import { SCRUB } from "./People.jsx";

const L0 = fy(0);
const L2 = fy(2);
const L3 = fy(3);
const WOOD = "#c9a27a";

/** Every fridge (assets among them): the centre of its footprint and the way its door faces (ry 0: the garden). */
export const FRIDGES = [
  { id: "BB-01", level: 2, x: 33.55, z: 4.6, ry: Math.PI / 2, kind: "blood" },
  { id: "BB-02", level: 2, x: 33.55, z: 5.6, ry: Math.PI / 2, kind: "blood" },
  { id: "FZ-01", level: 2, x: 33.55, z: 6.6, ry: Math.PI / 2, kind: "freezer" },
  { id: "VF-05", level: 3, x: -20.6, kind: "vaccine" },
  { id: "PH-03", level: 3, x: -19.6, kind: "medicine" },
  { id: "PH-01", level: 3, x: -1.5, kind: "medicine" },
  { id: "VF-01", level: 3, x: 8.4, kind: "vaccine" },
  { id: "VF-06", level: 3, x: 9.6, kind: "vaccine" },
  { id: "VF-02", level: 3, x: 16.0, kind: "vaccine" },
  { id: "VF-04", level: 3, x: 26.0, kind: "vaccine" },
  { id: "WF-4B", level: 4, x: 3.2, kind: "medicine", short: true },
].map((f) => ({ ry: 0, z: (f.level <= 2 ? BACK.pod : BACK.twr) + 0.43, ...f }));

const FW = 0.82;
const FD = 0.74;
const fh = (f) => (f.short ? 1.55 : 1.95);
/** A point in a fridge's own frame (x across, z out of the door) in the world. */
function fridgePoint(f, lx, ly, lz) {
  const c = Math.cos(f.ry);
  const s = Math.sin(f.ry);
  return [f.x + lx * c + lz * s, fy(f.level) + ly, f.z - lx * s + lz * c];
}
export const fridgeGlowItem = (f) => ({ p: fridgePoint(f, 0, fh(f) / 2 + 0.02, -FD / 2 + 0.07), s: [0.7, fh(f) - 0.26, 0.01], r: [0, f.ry, 0], c: hdr("#e6f4ff", 1.2) });

function fridgeBins(b) {
  for (const f of FRIDGES) {
    const h = fh(f);
    const r = [0, f.ry, 0];
    const put = (fn, [lx, ly, lz], s, c) => fn(fridgePoint(f, lx, ly, lz), s, c, r);
    const body = f.kind === "freezer" ? "#eef3f8" : "#f4f6f8";
    put(b.satin, [-FW / 2 + 0.03, h / 2, 0], [0.06, h, FD], body);
    put(b.satin, [FW / 2 - 0.03, h / 2, 0], [0.06, h, FD], body);
    put(b.satin, [0, h - 0.09, 0], [FW, 0.18, FD], body);
    put(b.satin, [0, 0.08, 0], [FW, 0.16, FD], "#d9dfe5");
    put(b.satin, [0, h / 2, -FD / 2 + 0.03], [FW, h, 0.06], body);
    put(b.glass, [0, h / 2 + 0.02, FD / 2 - 0.01], [FW - 0.04, h - 0.2, 0.02]);
    put(b.steel, [FW / 2 - 0.1, h / 2 + 0.05, FD / 2 + 0.02], [0.03, 0.5, 0.03], "#c9d1d9");
    put(b.glow, [-0.14, h - 0.09, FD / 2 + 0.002], [0.22, 0.08, 0.01], hdr("#58ffb0", 1.2));
    const shelves = f.short ? 3 : 4;
    for (let k = 0; k < shelves; k++) {
      const sy = 0.3 + k * ((h - 0.5) / shelves);
      put(b.steel, [0, sy, 0.05], [FW - 0.14, 0.02, FD - 0.16], "#dfe6ec");
      for (let j = 0; j < 4; j++) {
        const color = f.kind === "blood" ? (j % 2 ? "#a3172b" : "#c22035") : f.kind === "freezer" ? "#f2d27a" : ["#4f8fd6", "#f2f5f8", "#e2a33c", "#7cc4a0"][(j + k) % 4];
        put(b.paint, [-0.25 + j * 0.165, sy + 0.08, 0.08], [0.12, f.kind === "blood" ? 0.15 : 0.12, 0.2], color);
      }
    }
  }
}

function ventilatorBins(b, screens, x, y, z, id) {
  b.dark([x, y + 0.06, z], [0.56, 0.08, 0.56], "#4b5866");
  b.steel([x, y + 0.55, z], [0.08, 0.95, 0.08], "#c9d1d9");
  b.satin([x, y + 1.08, z], [0.42, 0.42, 0.32], "#f1f4f7");
  b.dark([x, y + 1.42, z + 0.02], [0.44, 0.3, 0.06], "#1d2733");
  screens.push({ p: [x, y + 1.42, z + 0.056], s: [0.36, 0.22, 0.01], id, color: "#7fd7ff" });
  b.paint([x + 0.3, y + 1.0, z + 0.2], [0.4, 0.04, 0.04], "#9ad1ea", [0, 0.4, -0.5]);
}

function pumpBins(b, screens, x, y, z, id) {
  b.steel([x, y + 1.0, z], [0.03, 2.0, 0.03], "#c9d1d9");
  b.dark([x, y + 0.04, z], [0.5, 0.06, 0.5], "#4b5866");
  for (let k = 0; k < 3; k++) {
    b.satin([x + 0.12, y + 1.0 + k * 0.17, z], [0.22, 0.14, 0.18], "#f1f4f7");
    screens.push({ p: [x + 0.12, y + 1.02 + k * 0.17, z + 0.092], s: [0.12, 0.06, 0.01], id, color: "#3dff8a" });
  }
  b.glass([x - 0.1, y + 1.85, z], [0.14, 0.24, 0.06]);
  b.glass([x + 0.1, y + 1.82, z], [0.14, 0.2, 0.06]);
}

/** Every room's contents: { bins, monitors, screens, beds }. */
export function buildRooms() {
  const b = makeBins();
  const monitors = [];
  const screens = [];
  const beds = [];

  // Level 0, emergency: ambulance arrival, triage, three resus bays, CT-2, a cubicle.
  beds.push({ p: [-41.4, L0, 6.6], ry: Math.PI / 2, kind: "trolley", blanket: "#f2d27a" });
  b.satin([-35, L0 + 0.5, 8.6], [2.4, 1.0, 0.75], "#eef1f4");
  b.paint([-35, L0 + 1.02, 8.6], [2.5, 0.05, 0.85], WOOD);
  screens.push({ p: [-35.4, L0 + 1.3, 8.45], s: [0.46, 0.3, 0.02], color: "#7fd7ff" });
  for (const x of [-36.6, -33.4]) {
    b.paint([x, L0 + 0.48, 6.4], [0.55, 0.06, 0.55], "#2f8f87");
    b.paint([x, L0 + 0.76, 6.15], [0.55, 0.5, 0.06], "#2f8f87");
    b.steel([x, L0 + 0.22, 6.4], [0.5, 0.44, 0.5], "#b6c0ca");
  }
  [-29.5, -24.5, -19.5].forEach((cx, i) => {
    beds.push({ p: [cx, L0, 6.0], ry: 0, kind: "trolley", blanket: ["#cfe3f5", "#f0dcc3", "#bfe3dc"][i] });
    b.steel([cx + 1.05, (L0 + 2.2 + top(0)) / 2, 4.2], [0.16, top(0) - L0 - 2.2, 0.16], "#d6dde4");
    b.satin([cx + 1.05, L0 + 1.55, 4.2], [0.42, 1.3, 0.42], "#eef2f6");
    monitors.push({ p: [cx + 1.05, L0 + 2.05, 4.46], ry: 0 });
    b.satin([cx, L0 + 2.75, 5.9], [0.62, 0.14, 0.62], "#f2f5f8");
    b.glow([cx, L0 + 2.67, 5.9], [0.5, 0.02, 0.5], hdr("#fff4e0", 2.2));
    b.steel([cx, (L0 + 2.82 + top(0)) / 2, 5.9], [0.06, top(0) - L0 - 2.82, 0.06], "#d6dde4");
    if (i < 2) {
      b.soft([cx + 2.5, L0 + 1.2, 5.6], [0.08, 2.0, 3.4], "#a9d6d2");
      b.steel([cx + 2.5, top(0) - 0.15, 5.8], [0.04, 0.04, 4.2], "#c9d1d9");
    }
  });
  // Ventilator V-ED-02 in resus bay 1 and defibrillator DF-ED-03 on the crash cart in bay 2.
  ventilatorBins(b, screens, -31.2, L0, 5.1, "V-ED-02");
  b.paint([-22.65, L0 + 0.52, 4.9], [0.62, 0.96, 0.5], "#d23b3b");
  for (let k = 0; k < 4; k++) b.steel([-22.65, L0 + 0.2 + k * 0.22, 5.16], [0.54, 0.02, 0.02], "#f1d3d3");
  b.paint([-22.65, L0 + 1.12, 4.9], [0.42, 0.22, 0.32], "#f2c230");
  screens.push({ p: [-22.65, L0 + 1.15, 5.065], s: [0.2, 0.13, 0.01], color: "#46ff8a" });
  // CT-2: the table runs out of the gantry towards the garden.
  for (const x of [-13, 12.5]) {
    b.satin([x, L0 + 0.06, 4.8], [1.9, 0.12, 0.9], "#e3e8ed");
    b.steel([x, L0 + 0.42, 6.3], [0.55, 0.84, 1.0], "#dfe5eb");
    b.satin([x, L0 + 0.9, 6.2], [0.52, 0.07, 2.7], "#36414d");
    b.soft([x, L0 + 1.02, 6.7], [0.5, 0.16, 1.4], x < 0 ? "#cfe3f5" : "#bfe3dc");
    b.sphere([x, L0 + 1.03, 5.75], [0.22, 0.2, 0.24], x < 0 ? "#a0714f" : "#7a5236");
  }
  beds.push({ p: [-6.6, L0, 5.4], ry: 0, kind: "trolley", blanket: "#e9eef3" });
  b.soft([-6.6, L0 + 1.2, 7.6], [2.2, 2.0, 0.08], "#c9b2d9");

  // Level 0, imaging: X-ray, mammography, CT-1, the control room and the two MRI rooms.
  b.satin([-0.5, L0 + 0.42, 6.0], [2.2, 0.78, 0.78], "#eef2f5");
  b.satin([-0.5, L0 + 0.85, 6.0], [2.35, 0.07, 0.82], "#36414d");
  b.soft([-0.4, L0 + 0.97, 6.0], [1.6, 0.15, 0.48], "#cfe3f5");
  b.sphere([-1.42, L0 + 0.98, 6.0], [0.22, 0.2, 0.24], "#e0b48f");
  b.steel([-0.5, top(0) - 0.06, 5.6], [3.6, 0.06, 0.08], "#c9d1d9");
  b.steel([-0.5, top(0) - 0.06, 6.4], [3.6, 0.06, 0.08], "#c9d1d9");
  b.satin([-0.6, (L0 + 2.0 + top(0)) / 2, 6.0], [0.22, top(0) - L0 - 2.0, 0.22], "#e8edf2");
  b.satin([-0.6, L0 + 1.85, 6.0], [0.5, 0.32, 0.4], "#f1f4f7");
  b.dark([-0.6, L0 + 1.62, 6.0], [0.26, 0.16, 0.26], "#3b4652");
  b.satin([1.7, L0 + 1.1, BACK.pod + 0.45], [0.3, 2.2, 0.25], "#e8edf2");
  b.satin([1.7, L0 + 1.35, BACK.pod + 0.68], [0.55, 0.55, 0.12], "#d7dee5");
  b.satin([5.5, L0 + 0.98, 4.3], [0.38, 1.95, 0.42], "#eef2f5");
  b.satin([5.5, L0 + 1.78, 4.7], [0.34, 0.36, 0.44], "#f4f6f8");
  b.dark([5.5, L0 + 1.06, 4.72], [0.34, 0.07, 0.4], "#3b4652");
  b.glass([5.5, L0 + 1.24, 4.74], [0.32, 0.02, 0.36]);
  for (const [x, ry] of [
    [18.1, Math.PI / 2],
    [22.9, -Math.PI / 2],
  ]) {
    b.satin([x, L0 + 0.38, 5.8], [0.8, 0.76, 2.6], "#eef1f4");
    b.paint([x, L0 + 0.78, 5.8], [0.9, 0.04, 2.7], WOOD);
    for (const dz of [-0.7, 0.0, 0.7]) screens.push({ p: [x + (ry > 0 ? -0.18 : 0.18), L0 + 1.06, 5.8 + dz], s: [0.02, 0.32, 0.55], color: dz ? "#8fd3ff" : "#cfe6ff" });
  }
  // The MRI rooms: copper RF shielding, the tables into the bores, the quench pipe of MRI-1.
  for (const [x0, x1, mx] of [
    [24, 34, 29],
    [34, 44, 39],
  ]) {
    b.steel([(x0 + x1) / 2, (L0 + top(0)) / 2, BACK.pod + 0.14], [x1 - x0 - 0.3, top(0) - L0, 0.04], "#c98552");
    b.steel([x0 + 0.13, (L0 + top(0)) / 2, 6.0], [0.04, top(0) - L0, 7.9], "#c98552");
    b.steel([x1 - 0.13, (L0 + top(0)) / 2, 6.0], [0.04, top(0) - L0, 7.9], "#c98552");
    b.satin([mx, L0 + 0.12, 4.8], [2.0, 0.24, 1.7], "#e3e8ed");
    b.steel([mx, L0 + 0.42, 6.8], [0.62, 0.84, 1.6], "#e8edf2");
    b.satin([mx, L0 + 0.92, 6.0], [0.56, 0.07, 3.0], "#36414d");
    b.soft([mx, L0 + 1.03, 6.5], [0.52, 0.16, 1.5], "#e9eef3");
    b.satin([mx - 0.02, L0 + 2.42, 4.35], [0.36, 0.38, 0.36], "#e7ecf1");
    b.steelCyl([mx - 0.1, L0 + 2.75, 4.35], [0.28, 0.4, 0.28], "#c9d1d9");
  }
  b.steelCyl([39.5, (L0 + 2.6 + top(0)) / 2, 3.8], [0.3, top(0) - L0 - 2.6, 0.3], "#c9d1d9");

  // Level 2, intensive care: seven bays with pendants, monitors, ventilators and pumps; the central station.
  ICU_BAYS.forEach((bay) => {
    const { cx, i } = bay;
    beds.push({ p: [cx, L2, 5.95], ry: 0, kind: "icu", blanket: ["#cfe3f5", "#e9eef3", "#bfe3dc", "#f0dcc3"][i % 4] });
    b.steel([cx + 1.2, (L2 + 1.0 + top(2)) / 2, 4.3], [0.34, top(2) - L2 - 1.0, 0.34], "#e3e9ef");
    b.satin([cx + 1.2, L2 + 1.1, 4.3], [0.62, 0.08, 0.5], "#cdd6df");
    monitors.push({ p: [cx + 1.2, L2 + 1.78, 4.58], ry: 0 });
    ventilatorBins(b, screens, cx - 1.55, L2, 5.3, i === 0 ? "V-ICU-01" : i === 5 ? "V-ICU-06" : null);
    pumpBins(b, screens, cx + 1.45, L2, 5.7, i === 3 ? "IP-ICU-14" : null);
    b.steel([cx - 2.75, top(2) - 0.12, 5.6], [0.04, 0.04, 3.6], "#c9d1d9");
    b.soft([cx - 2.75, L2 + 1.25, 4.6], [0.07, 2.1, 1.6], "#b9d8ef");
  });
  b.glass([-5, L2 + (top(2) - L2) / 2, 9.4], [5.8, top(2) - L2, 0.06]);
  b.steel([-5, L2 + 2.25, 9.4], [5.8, 0.06, 0.1], "#c9d1d9");
  b.glow([-3.0, L2 + 2.45, 9.43], [0.5, 0.16, 0.02], hdr("#3dff8a", 1.6));
  b.satin([-23, L2 + 0.55, 8.9], [3.8, 1.1, 0.7], "#eef2f5");
  b.paint([-23, L2 + 1.12, 8.95], [3.9, 0.05, 0.85], WOOD);
  for (const dx of [-1.1, 0, 1.1]) screens.push({ p: [-23 + dx, L2 + 1.42, 8.75], s: [0.5, 0.32, 0.02], color: dx ? "#7fd7ff" : "#3dff8a" });

  // Level 2, dialysis: six reclining chairs, each with its machine (HD-07 is the fourth).
  [1.0, 4.3, 7.6, 10.9, 14.2, 17.5].forEach((x, i) => {
    b.satin([x, L2 + 0.28, 6.3], [0.78, 0.5, 0.86], "#e6ebf0");
    b.paint([x, L2 + 0.58, 6.3], [0.74, 0.14, 0.84], "#178f86");
    b.paint([x, L2 + 0.98, 5.88], [0.74, 0.86, 0.16], "#178f86", [-0.42, 0, 0]);
    b.paint([x, L2 + 0.5, 6.95], [0.7, 0.12, 0.52], "#178f86", [0.3, 0, 0]);
    const mx = x - 0.95;
    b.satin([mx, L2 + 0.66, 6.0], [0.5, 1.3, 0.5], "#f1f4f7");
    b.paint([mx, L2 + 1.0, 6.26], [0.04, 0.32, 0.03], "#d43c3c");
    b.paint([mx + 0.08, L2 + 1.0, 6.26], [0.04, 0.32, 0.03], "#2f6fd6");
    screens.push({ p: [mx, L2 + 1.42, 6.26], s: [0.38, 0.26, 0.02], id: i === 3 ? "HD-07" : null, color: "#5fe0b0" });
  });

  // Level 2, the laboratory and, behind its wall, the blood bank.
  for (const z of [5.3, 8.0]) {
    b.satin([26.5, L2 + 0.45, z], [10.5, 0.9, 1.4], "#f1f4f7");
    b.dark([26.5, L2 + 0.92, z], [10.6, 0.04, 1.5], "#3b4652");
    [22.3, 24.9, 27.5, 30.1].forEach((x, k) => {
      b.satin([x, L2 + 1.25, z - 0.1], [1.15, 0.62, 0.7], k % 2 ? "#e8edf2" : "#f6f8fa");
      screens.push({ p: [x + 0.35, L2 + 1.35, z + 0.255], s: [0.26, 0.18, 0.02], color: "#8fd3ff" });
      for (let j = 0; j < 5; j++) b.paint([x - 0.38 + j * 0.06, L2 + 1.02, z + 0.38], [0.03, 0.12, 0.03], ["#c22035", "#7d3fc2", "#f2c230", "#2f6fd6", "#c22035"][j]);
    });
  }
  b.satin([26.5, L2 + 0.6, BACK.pod + 0.5], [12, 1.2, 0.85], "#eef2f5");
  b.glass([26.5, L2 + 1.45, BACK.pod + 0.5], [12, 0.5, 0.86]);
  b.satin([39.6, L2 + 0.45, 7.4], [5.6, 0.9, 1.2], "#f1f4f7");
  b.dark([39.6, L2 + 0.92, 7.4], [5.7, 0.04, 1.3], "#3b4652");
  b.satin([38.6, L2 + 1.15, 7.3], [0.9, 0.42, 0.6], "#e8edf2");
  b.steelCyl([40.6, L2 + 1.12, 7.3], [0.5, 0.36, 0.5], "#d6dde4");
  b.satin([42.4, L2 + 1.1, 7.3], [0.7, 0.3, 0.5], "#f4d9de");

  // Level 3, the pharmacy: the walk-in cold room CR-01, the dispensing robot, the bench and the outpatient counter.
  const crz = 0.4;
  b.satin([-25.5, L3 + 1.35, crz], [3.4, 2.7, 2.6], "#f6f8fa");
  for (const dx of [-0.85, 0.85]) b.dark([-25.5 + dx, L3 + 1.35, crz + 1.305], [0.02, 2.66, 0.01], "#c6cfd8");
  b.satin([-26.3, L3 + 1.08, crz + 1.32], [1.05, 2.12, 0.05], "#e4e9ee");
  b.glow([-26.3, L3 + 1.55, crz + 1.35], [0.32, 0.5, 0.01], hdr("#cfe9ff", 1.3));
  b.steel([-25.88, L3 + 1.1, crz + 1.36], [0.04, 0.42, 0.05], "#b9c3cd");
  b.satin([-25.0, L3 + 2.95, crz - 0.3], [1.5, 0.5, 0.9], "#dfe5ec");
  b.dark([-25.0, L3 + 3.21, crz - 0.3], [0.9, 0.02, 0.6], "#4b5866");
  b.satin([-15.5, L3 + 0.15, 0.05], [5.8, 0.3, 1.8], "#e6ebf0");
  b.glassTint([-15.5, L3 + 1.55, 0.05], [5.7, 2.5, 1.7]);
  for (let row = 0; row < 7; row++)
    for (let col = 0; col < 24; col++) {
      const c = ["#e9eef3", "#4f8fd6", "#e2a33c", "#7cc4a0", "#d65f7a", "#f4f6f8"][(row * 7 + col * 3) % 6];
      b.paint([-18.1 + col * 0.225, L3 + 0.55 + row * 0.3, -0.55], [0.17, 0.16, 0.22], c);
    }
  b.satin([-15.5, L3 + 0.45, 2.9], [5.2, 0.9, 1.0], "#f1f4f7");
  b.paint([-15.5, L3 + 0.92, 2.9], [5.3, 0.05, 1.1], WOOD);
  for (const x of [-16.6, -14.2]) screens.push({ p: [x, L3 + 1.2, 2.6], s: [0.5, 0.32, 0.02], color: "#8fd3ff" });
  b.satin([-1, L3 + 0.52, 1.0], [9, 1.05, 0.7], "#f1f4f7");
  b.paint([-1, L3 + 1.06, 1.0], [9.1, 0.05, 0.8], WOOD);
  b.glass([-1, L3 + 1.6, 0.75], [9, 1.0, 0.03]);
  for (const x of [-4, -1, 2]) screens.push({ p: [x, L3 + 1.3, 1.15], s: [0.4, 0.26, 0.02], color: "#8fd3ff" });
  for (let x = -5.2; x < 3.4; x += 0.8)
    for (const z of [2.5, 3.3]) {
      b.paint([x, L3 + 0.45, z], [0.5, 0.06, 0.5], "#1f8a8a");
      b.paint([x, L3 + 0.72, z + 0.24], [0.5, 0.5, 0.06], "#1f8a8a");
      b.steel([x, L3 + 0.22, z], [0.06, 0.44, 0.06], "#9aa6b2");
    }
  for (let k = 0; k < 4; k++) b.paint([-4.2, L3 + 0.45 + k * 0.42, BACK.twr + 0.25], [4.6, 0.04, 0.4], "#e9eef3");
  screens.push({ p: [3.82, L3 + 2.3, 2.3], s: [0.04, 0.55, 0.9], color: "#3dff8a" });

  // Level 3, the paediatric, vaccination and family medicine clinics.
  for (const [x, z] of [
    [6.4, 1.6],
    [22.6, 1.9],
  ]) {
    b.satin([x, L3 + 0.38, z], [0.75, 0.76, 1.9], "#eef1f4");
    b.soft([x, L3 + 0.82, z], [0.72, 0.14, 1.86], "#b9e0f2");
  }
  for (let k = 0; k < 9; k++) b.paint([7.4 + (k % 3) * 0.7, L3 + 0.02, 2.2 + Math.floor(k / 3) * 0.7], [0.68, 0.03, 0.68], ["#f2c230", "#4fb0e8", "#e5484d", "#7cc4a0"][k % 4]);
  for (const [x, z, c] of [
    [7.8, 2.6, "#e5484d"],
    [8.7, 3.1, "#4fb0e8"],
    [8.2, 3.4, "#f2c230"],
  ])
    b.sphere([x, L3 + 0.18, z], 0.32, c);
  for (const x of [14.4, 17.6]) {
    b.paint([x, L3 + 0.45, 2.2], [0.6, 0.08, 0.6], "#e9a87c");
    b.paint([x, L3 + 0.78, 1.95], [0.6, 0.6, 0.08], "#e9a87c");
  }
  b.satin([26.5, L3 + 0.4, 2.4], [1.6, 0.8, 0.8], "#f1f4f7");
  b.paint([26.5, L3 + 0.82, 2.4], [1.7, 0.04, 0.9], WOOD);
  screens.push({ p: [26.5, L3 + 1.06, 2.15], s: [0.5, 0.32, 0.02], color: "#8fd3ff" });

  // Levels 4-6, the wards: a bed per room with its cabinet, chair, wardrobe and bed-head light; a nurse station.
  for (const level of [4, 5, 6]) {
    const y = fy(level);
    for (const r of WARD_ROOMS) {
      const bx = r.cx - 0.7;
      beds.push({ p: [bx, y, 0.25], ry: 0, kind: "ward", ward: level, room: r.i });
      b.paint([r.cx + 0.35, y + 0.42, -0.58], [0.48, 0.84, 0.45], WOOD);
      b.satin([bx, y + 1.45, BACK.twr + 0.05], [1.6, 0.3, 0.08], "#e8edf2");
      b.glow([bx, y + 1.29, BACK.twr + 0.09], [1.3, 0.025, 0.02], hdr("#ffd9a0", 1.8));
      b.paint([r.cx + 2.35, y + 1.1, -0.68], [1.1, 2.2, 0.6], level === 5 ? "#e7d3dc" : "#e9e1d4");
      b.paint([r.cx + 1.55, y + 0.24, 2.6], [0.7, 0.3, 0.7], level === 5 ? "#c46a8a" : "#1f8a8a");
      b.paint([r.cx + 1.55, y + 0.62, 2.88], [0.7, 0.62, 0.14], level === 5 ? "#c46a8a" : "#1f8a8a");
      b.paint([bx, y + 0.86, 1.65], [0.8, 0.04, 0.42], "#e9e1d4");
      b.steel([bx + 0.36, y + 0.43, 1.65], [0.04, 0.86, 0.04], "#b9c3cd");
      if (level === 5 && r.i % 3 === 0) {
        b.satin([r.cx - 2.2, y + 0.5, 2.2], [0.5, 0.25, 0.8], "#f4f6f8");
        b.glass([r.cx - 2.2, y + 0.78, 2.2], [0.5, 0.3, 0.8]);
        b.steel([r.cx - 2.2, y + 0.3, 2.2], [0.06, 0.6, 0.06], "#c9d1d9");
      }
    }
    b.satin([3, y + 0.55, 2.2], [4.4, 1.1, 0.8], "#eef2f5");
    b.paint([3, y + 1.12, 2.25], [4.5, 0.05, 0.95], WOOD);
    for (const dx of [-1.3, 0, 1.3]) screens.push({ p: [3 + dx, y + 1.4, 2.05], s: [0.46, 0.3, 0.02], color: "#8fd3ff" });
    b.steel([1.2, y + 0.5, -0.4], [0.6, 1.0, 0.45], "#d6dde4");
  }
  fridgeBins(b);
  return { bins: b.bins, monitors, screens, beds };
}

/** The staff, patients and visitors of the clinical floors. */
export const CLINICAL_FIGURES = (() => {
  const out = [];
  const add = (x, y, z, ry, body, extra = {}) => out.push({ p: [x, y, z], ry, body, ...extra });
  // Emergency.
  add(-42.6, L0, 7.5, Math.PI / 2, SCRUB.paramedic, { cap: "#1d1a18" });
  add(-40.2, L0, 7.6, -Math.PI / 2, SCRUB.paramedic, { cap: "#2b211b" });
  add(-41.0, L0, 5.6, 0.3, SCRUB.navy);
  add(-35.2, L0, 9.3, Math.PI, SCRUB.navy, { pose: "sit" });
  add(-36.6, L0, 6.4, 0, SCRUB.sand, { pose: "sit", legs: "#2b3647" });
  add(-33.4, L0, 6.4, 0, SCRUB.rose, { pose: "sit", legs: "#2b3647" });
  [-29.5, -24.5, -19.5].forEach((cx, i) => {
    add(cx - 0.85, L0, 6.5, Math.PI / 2, SCRUB.white, { pose: i === 0 ? "lean" : "stand", legs: "#3a4656" });
    add(cx + 0.85, L0, 5.7, -Math.PI / 2, i === 1 ? SCRUB.green : SCRUB.navy, { pose: "lean" });
  });
  add(-24.4, L0, 8.1, Math.PI, SCRUB.blue);
  add(-11.6, L0, 7.1, -Math.PI / 2, SCRUB.navy);
  add(-5.4, L0, 6.2, -Math.PI / 2, SCRUB.white, { legs: "#3a4656" });
  // Imaging.
  add(-2.4, L0, 7.4, 0.9, SCRUB.navy);
  add(5.5, L0, 5.15, Math.PI, SCRUB.patient);
  add(6.7, L0, 5.5, -1.6, SCRUB.navy);
  add(14.1, L0, 7.1, -Math.PI / 2, SCRUB.navy);
  add(18.7, L0, 5.6, -Math.PI / 2, SCRUB.navy, { pose: "sit" });
  add(22.3, L0, 6.1, Math.PI / 2, SCRUB.teal, { pose: "sit" });
  add(30.6, L0, 7.5, -2.4, SCRUB.navy);
  add(40.5, L0, 7.4, -2.3, SCRUB.teal);
  // Intensive care.
  ICU_BAYS.forEach((bay) => {
    if (bay.i % 2 === 0) add(bay.cx + 0.8, L2, 7.2, -2.2, bay.i % 4 ? SCRUB.blue : SCRUB.navy);
  });
  add(-23.6, L2, 9.55, Math.PI, SCRUB.navy, { pose: "sit" });
  add(-22.2, L2, 9.55, Math.PI, SCRUB.blue, { pose: "sit" });
  add(-5.6, L2, 7.4, -2.0, SCRUB.green, { cap: "#2f9e6a" });
  // Dialysis: patients reclined, a nurse.
  [1.0, 4.3, 7.6, 10.9, 14.2, 17.5].forEach((x, i) => add(x, L2 + 0.12, 6.3, 0, [SCRUB.grey, SCRUB.sand, SCRUB.rose, SCRUB.patient, SCRUB.black, SCRUB.grey][i], { pose: "sit", legs: "#2b3647" }));
  add(9.0, L2, 7.6, -2.6, SCRUB.navy);
  // Laboratory and blood bank.
  add(23.6, L2, 6.35, Math.PI, SCRUB.white, { legs: "#3a4656", pose: "lean" });
  add(28.8, L2, 7.05, 0, SCRUB.white, { legs: "#3a4656", pose: "lean" });
  add(35.0, L2, 5.4, -Math.PI / 2, SCRUB.white, { legs: "#3a4656" });
  add(39.8, L2, 6.55, 0, SCRUB.white, { legs: "#3a4656", pose: "lean" });
  // Pharmacy.
  add(-16.6, L3, 3.55, Math.PI, SCRUB.white, { legs: "#3a4656", pose: "lean" });
  add(-14.2, L3, 3.55, Math.PI, SCRUB.green, { pose: "lean" });
  add(-23.4, L3, 2.5, -0.4, SCRUB.white, { legs: "#3a4656" });
  for (const x of [-4, -1, 2]) add(x, L3, 0.25, 0, SCRUB.white, { legs: "#3a4656" });
  [-4.4, -2.8, -0.4, 1.2, 2.0].forEach((x, i) => add(x, L3, i % 2 ? 2.45 : 3.25, Math.PI, [SCRUB.sand, SCRUB.rose, SCRUB.black, SCRUB.grey, SCRUB.white][i], { pose: "sit", legs: "#2b3647" }));
  add(-2.2, L3, 1.75, Math.PI, SCRUB.grey, { legs: "#2b3647" });
  // Clinics: a child and a parent, a vaccination, a consultation.
  add(8.2, L3, 3.0, 0.6, "#f2c230", { s: 0.6, legs: "#3b6fd6" });
  add(9.4, L3, 3.6, -2.6, SCRUB.rose, { legs: "#2b3647" });
  add(6.9, L3, 2.7, -1.2, SCRUB.teal);
  add(14.4, L3, 2.2, Math.PI, SCRUB.sand, { pose: "sit", legs: "#2b3647" });
  add(15.2, L3, 3.0, -2.4, SCRUB.navy);
  add(26.5, L3, 1.75, 0, SCRUB.white, { pose: "sit", legs: "#3a4656" });
  add(26.5, L3, 3.15, Math.PI, SCRUB.grey, { pose: "sit", legs: "#2b3647" });
  // Wards: nurses at the stations, visitors in the chairs.
  for (const level of [4, 5, 6]) {
    const y = fy(level);
    add(2.4, y, 2.95, Math.PI, SCRUB.navy, { pose: "sit" });
    add(3.8, y, 1.2, 0.2, level === 5 ? SCRUB.rose : SCRUB.blue);
    WARD_ROOMS.forEach((r) => {
      if ((r.i + level) % 3 === 0) add(r.cx + 1.55, y, 2.62, Math.PI, [SCRUB.sand, SCRUB.black, SCRUB.grey, SCRUB.rose][(r.i + level) % 4], { pose: "sit", legs: "#2b3647" });
    });
  }
  return out;
})();

void THREE;
