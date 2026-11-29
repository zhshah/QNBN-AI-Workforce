// North Field Alpha in metres: x east, z south, y up, sea level at 0 and the seabed at -60 (the North Field's depth).
// Everything that more than one part of the scene needs to agree on lives here: the jackets, the deck levels, where the
// equipment stands, the vessels, the distant platforms, each asset's zone (pick box and highlight) and anchor.

export const SEABED = -60;
export const EL = { jacketTop: 20, cellar: 24, main: 32, upper: 40, roof: 46 };

// A jacket: legs at the top of the jacket (lx, lz from its centre), battered out towards the seabed by bx / bz per metre.
export const MP = {
  cx: 0,
  cz: 0,
  top: EL.jacketTop,
  legs: [-33, -11, 11, 33].flatMap((lx) => [-18, 18].map((lz) => ({ lx, lz, bx: Math.abs(lx) > 20 ? 0.125 : 0, bz: 0.125 }))),
  levels: [-58, -36, -16, 4, 20],
  radius: 1.05,
};
export const WHP = {
  cx: 124,
  cz: 12,
  top: EL.jacketTop,
  legs: [-9, 9].flatMap((lx) => [-7, 7].map((lz) => ({ lx, lz, bx: 0.1, bz: 0.1 }))),
  levels: [-58, -30, -6, 20],
  radius: 0.8,
};
/** A leg's centre [x, z] at height y. */
export function legXZ(j, leg, y) {
  const d = j.top - y;
  return [j.cx + leg.lx + Math.sign(leg.lx) * leg.bx * d, j.cz + leg.lz + Math.sign(leg.lz) * leg.bz * d];
}

// The central platform's topsides.
export const DECKS = {
  cellar: { x: [-40, 40], z: [-22, 22], y: EL.cellar },
  main: { x: [-44, 44], z: [-25, 25], y: EL.main },
  upper: { x: [-26, 44], z: [-25, 25], y: EL.upper },
};
export const LQ = { x: [-44, -27], z: [-20, 20], y: EL.main, floors: 5, storey: 3.3 };
export const LQ_ROOF = LQ.y + LQ.floors * LQ.storey;
export const HELIDECK = { c: [-52, LQ_ROOF + 3.2, -4], r: 11.6 };
export const DERRICK = { c: [8, EL.roof, 0], base: 12, top: 3.6, h: 45 };
export const CRANES = [
  { id: "NFA-CR-1", at: [-17, EL.main, 22.6], pedestal: 11, boom: 42, yaw: -2.02, luff: 0.62, active: true },
  { id: "NFA-CR-2", at: [30, EL.main, -23.6], pedestal: 11, boom: 42, yaw: -2.2, luff: 1.05, active: false },
];
const rad = Math.PI / 180;
export const FLARE = (() => {
  const base = [44.5, EL.upper + 1, -24.5];
  const az = 58 * rad;
  const el = 40 * rad;
  const len = 82;
  const dir = [Math.sin(az) * Math.cos(el), Math.sin(el), -Math.cos(az) * Math.cos(el)];
  return { base, dir, len, tip: base.map((v, i) => v + dir[i] * len) };
})();
// Turbine exhaust stacks (heat shimmer while the machine runs).
export const STACKS = [
  { id: "NFA-GTG-1", at: [-13, 45.6, -15.5], top: 57.5, r: 1.25 },
  { id: "NFA-GTG-2", at: [-13, 45.6, -6], top: 57.5, r: 1.25 },
  { id: "NFA-K-110", at: [22.5, 46.6, -18], top: 59.5, r: 1.45 },
  { id: "NFA-K-120", at: [22.5, 46.6, -7], top: 59.5, r: 1.45 },
];
// Process equipment on the main deck.
export const V100 = { c: [31, 35.3, -16.5], r: 2.1, len: 15 };
export const V101 = { c: [29, 34.4, 4.5], r: 1.5, len: 10 };
export const SCRUBBER = { c: [19.5, EL.main, -6.5], r: 1.25, h: 8.5 };
export const KO_DRUM = { c: [37.5, EL.cellar + 2.4, -9], r: 1.8, len: 11 };
export const FW_CAISSON = { c: [-20.5, 21.2], top: EL.cellar, bottom: -24, r: 0.55 };
export const PW_CAISSON = { c: [26, 20.8], top: EL.cellar, bottom: -10, r: 0.45 };
export const BRIDGE = { from: [44, EL.main, 12], to: [WHP.cx - 14, EL.main, 12], width: 4.2, height: 5 };
// The well bay under the derrick and its conductors down to the seabed.
export const CONDUCTORS = [];
for (let i = 0; i < 3; i++) for (let j = 0; j < 4; j++) CONDUCTORS.push([4.4 + i * 2.6, -4 + j * 2.6]);
export const WHP_TREES = [];
for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) WHP_TREES.push([WHP.cx - 3.4 + i * 3.4, WHP.cz - 3.4 + j * 3.4]);

// PL-07: the export riser down the south-west leg, then the 32-inch trunkline west along the seabed to Ras Laffan.
const sw = MP.legs.find((l) => l.lx === -33 && l.lz === 18);
export const RISER = [EL.cellar, 10, 0, -20, -40, -56].map((y) => {
  const [x, z] = legXZ(MP, sw, y);
  return [x - 2.1, y, z + 2.1];
});
export const TRUNKLINE = [
  [RISER.at(-1)[0] - 3, SEABED + 0.55, RISER.at(-1)[2] + 3],
  [-64, SEABED + 0.5, 36],
  [-120, SEABED + 0.45, 48],
  [-260, SEABED + 0.4, 78],
  [-600, SEABED + 0.4, 140],
  [-1300, SEABED + 0.4, 250],
  [-2600, SEABED + 0.4, 460],
];
export const ROV_AT = [-56, SEABED + 6.5, 37];

// Vessels and the rest of the field (the distances to the other platforms are shortened so they read on screen).
export const PSV = { at: [-50, 0, 50], heading: Math.PI + 0.04 };
export const LNG = { at: [120, 0, -3050], heading: 0.06 };
export const FAR = [
  { id: "NFA-03-WH", at: [-900, 0, 720], rot: 0.5, name: "NFA-03" },
  { id: "NFB-11-WH", at: [1300, 0, -1500], rot: -0.35, name: "NFB-11" },
  { id: "NFC-02-WH", at: [2150, 0, -420], rot: 1.1, name: "NFC-02" },
];
// Ras Laffan lies to the west-south-west: the night sky glows there.
export const RAS_LAFFAN_DIR = [-0.93, 0.37];

// Each asset's zone: where it is picked and highlighted ([centre], [size]).
export const ZONES = {
  "NFA-V-101": [[V101.c[0], V101.c[1] + 0.2, V101.c[2]], [V101.len + 1.4, 4.4, V101.r * 2 + 1.6]],
  "NFA-K-110": [[27, 43.4, -18], [15, 7.4, 8.6]],
  "NFA-K-120": [[27, 43.4, -7], [15, 7.4, 8.6]],
  "NFA-GTG-1": [[-16, 43, -15.5], [13, 7, 6.4]],
  "NFA-FL-1": [[FLARE.tip[0], FLARE.tip[1] + 6, FLARE.tip[2]], [11, 20, 11]],
  "NFA-CR-1": [[CRANES[0].at[0], 43, CRANES[0].at[2]], [8, 22, 8]],
  "NFA-CR-2": [[CRANES[1].at[0], 43, CRANES[1].at[2]], [8, 22, 8]],
  "NFA-HD": [[HELIDECK.c[0], HELIDECK.c[1] + 0.6, HELIDECK.c[2]], [24.5, 2.6, 24.5]],
  "NFA-LQ": [[(LQ.x[0] + LQ.x[1]) / 2, (LQ.y + LQ_ROOF) / 2, 0], [LQ.x[1] - LQ.x[0] + 1, LQ_ROOF - LQ.y + 1, LQ.z[1] - LQ.z[0] + 4]],
  "NFA-FW-1": [[FW_CAISSON.c[0], 21, FW_CAISSON.c[1] - 1.5], [6, 14, 6]],
  "NFA-DR-1": [[DERRICK.c[0], DERRICK.c[1] + DERRICK.h / 2, DERRICK.c[2]], [DERRICK.base + 1, DERRICK.h + 2, DERRICK.base + 1]],
  "PL-07": [[RISER[1][0], 4, RISER[1][2]], [5, 42, 5]],
  "NFA-07-WH": [[WHP.cx, EL.main + 2.6, WHP.cz], [13, 5.6, 13]],
  "NFA-03-WH": [[FAR[0].at[0], 32, FAR[0].at[2]], [44, 64, 44]],
  "NFB-11-WH": [[FAR[1].at[0], 32, FAR[1].at[2]], [44, 64, 44]],
  "NFC-02-WH": [[FAR[2].at[0], 32, FAR[2].at[2]], [44, 64, 44]],
  "PSV-DBF": [[PSV.at[0], 9, PSV.at[2]], [84, 20, 19]],
  "ROV-NFA": [ROV_AT, [5, 3.4, 5]],
  "GG-26-079": [[LNG.at[0], 22, LNG.at[2]], [300, 54, 52]],
};
