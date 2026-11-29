import { C, Kit, lattice, rails, rectRails, stair, stairTower, vessel, drum, rng, SQUARE, TRIANGLE, V3 } from "./kit.js";
import { BRIDGE, CONDUCTORS, DECKS, DERRICK, EL, FLARE, FW_CAISSON, HELIDECK, KO_DRUM, LQ, LQ_ROOF, MP, PW_CAISSON, RISER, SCRUBBER, SEABED, STACKS, V100, V101, WHP, WHP_TREES, legXZ } from "./layout.js";
import { LAMP, SPHERE, TORUS, HALF, module, hvac, container, basket, pipeRack, quad, jacket, boatLanding } from "./parts.js";

// North Field Alpha's central platform (production, drilling and quarters) and, across the bridge, the NFA-07 wellhead
// platform. One Kit for everything static; the cranes, the helideck markings, the quarters' windows, the flame and the
// lights are added by the components.

/** A deck: plate, perimeter girders, beams underneath, handrails and floodlights along its edge. */
function deck(kit, lamps, [x0, x1], [z0, z1], y, { girder = 2.2, color = C.grey, rail = true, lights = 7.5, skip = () => false } = {}) {
  const w = x1 - x0;
  const d = z1 - z0;
  const cx = (x0 + x1) / 2;
  const cz = (z0 + z1) / 2;
  kit.box("deck", [cx, y - 0.15, cz], [w, 0.3, d], C.grey);
  const gy = y - 0.3 - girder / 2;
  kit.box("paint", [cx, gy, z0 + 0.3], [w, girder, 0.6], color);
  kit.box("paint", [cx, gy, z1 - 0.3], [w, girder, 0.6], color);
  kit.box("paint", [x0 + 0.3, gy, cz], [0.6, girder, d - 1.2], color);
  kit.box("paint", [x1 - 0.3, gy, cz], [0.6, girder, d - 1.2], color);
  for (let x = x0 + 5.5; x < x1 - 1; x += 5.5) kit.box("paint", [x, y - 0.95, cz], [0.38, 1.3, d - 1.2], color);
  for (let z = z0 + 6; z < z1 - 1; z += 6) kit.box("paint", [cx, y - 0.75, z], [w - 1.2, 0.9, 0.3], color);
  if (rail) rectRails(kit, "paint", [x0 + 0.15, x1 - 0.15], [z0 + 0.15, z1 - 0.15], y, C.yellow);
  if (lights) {
    for (let x = x0 + 2; x < x1 - 1; x += lights) for (const z of [z0 - 0.35, z1 + 0.35]) if (!skip(x, z)) lamps.push([x, y - 1.1, z, LAMP.sodium]);
    for (let z = z0 + 3; z < z1 - 2; z += lights) for (const x of [x0 - 0.35, x1 + 0.35]) if (!skip(x, z)) lamps.push([x, y - 1.1, z, LAMP.sodium]);
  }
}

/** X-braced bays between two columns (a frame line), as I-section bars. */
function frameX(kit, a, b, y0, y1, w = 0.42, color = C.grey) {
  kit.bar("paint", [a[0], y0, a[1]], [b[0], y1, b[1]], w, w, color);
  kit.bar("paint", [b[0], y0, b[1]], [a[0], y1, a[1]], w, w, color);
}

/** The jacket and everything on it under the decks: conductors, the PL-07 riser and pig launcher, caissons, fenders. */
function substructure(kit, lamps, R) {
  jacket(kit, MP, { brace: 0.46, horiz: 0.38, R });
  for (const leg of MP.legs) {
    const [x, z] = legXZ(MP, leg, EL.jacketTop);
    kit.tube("paint", [x, EL.jacketTop, z], [x, (leg.lx < -20 ? EL.main : EL.upper) - 0.3, z], 0.95, C.yellow, 16);
    kit.tube("paint", [x, EL.jacketTop - 0.4, z], [x, EL.jacketTop + 1.2, z], 1.18, C.yellow, 16);
    if (Math.abs(leg.lx) > 20) {
      const o = [Math.sign(leg.lx) * 1.25, Math.sign(leg.lz) * 1.25];
      const p0 = legXZ(MP, leg, -5);
      const p1 = legXZ(MP, leg, 7);
      kit.tube("jacket", [p0[0] + o[0], -5, p0[1] + o[1]], [p1[0] + o[0], 7, p1[1] + o[1]], 0.36, C.jacket, 10);
    }
  }
  // conductors in the well bay under the derrick, with their guide frames
  for (const [x, z] of CONDUCTORS) kit.tube("jacket", [x, SEABED - 1, z], [x, EL.cellar + 0.6, z], 0.38, C.jacket, 10);
  for (const y of MP.levels.slice(1)) {
    for (const z of [-5.4, 5.4]) kit.tube("jacket", [-11, y, z], [11, y, z], 0.24, C.jacket, 8);
    for (const x of [3.1, 5.7, 8.3, 10.9]) kit.tube("jacket", [x, y, -5.4], [x, y, 5.4], 0.2, C.jacket, 8);
  }
  // PL-07: the export riser down the south-west leg, clamped at every level, and its pig launcher on the cellar deck
  const sw = MP.legs.find((l) => l.lx === -33 && l.lz === 18);
  for (let i = 0; i < RISER.length - 1; i++) kit.tube("jacket", RISER[i], RISER[i + 1], 0.5, C.jacket, 14);
  for (const p of RISER.slice(1)) {
    const [lx, lz] = legXZ(MP, sw, p[1]);
    kit.bar("jacket", p, [lx, p[1], lz], 0.55, 0.7, C.jacket);
    kit.tube("jacket", [p[0], p[1] - 0.5, p[2]], [p[0], p[1] + 0.5, p[2]], 0.68, C.jacket, 14);
  }
  const top = RISER[0];
  kit.tube("paint", top, [top[0], EL.cellar + 1.4, top[2]], 0.5, C.yellow, 14);
  kit.tube("paint", [top[0], EL.cellar + 1.4, top[2]], [top[0] - 0.2, EL.cellar + 1.4, 15.5], 0.5, C.yellow, 14);
  vessel(kit, "paint", [-36, EL.cellar + 1.4, 15.5], "x", 7, 0.72, C.yellow, 16);
  kit.tube("dark", [-39.7, EL.cellar + 1.4, 15.5], [-39.9, EL.cellar + 1.4, 15.5], 0.95, C.dark, 18, false);
  for (const x of [-37.5, -34.5]) kit.shape("paint", TORUS, [x, EL.cellar + 2.6, 15.5], [Math.PI / 2, 0, 0], [0.42, 0.42, 0.42], C.red);
  // infield risers on the east legs, from the wellhead platform
  for (const lz of [-18, 18]) {
    const leg = MP.legs.find((l) => l.lx === 33 && l.lz === lz);
    const pts = [EL.cellar, 0, -30, -57].map((y) => {
      const [x, z] = legXZ(MP, leg, y);
      return [x + 1.9, y, z + Math.sign(lz) * 1.2];
    });
    for (let i = 0; i < pts.length - 1; i++) kit.tube("jacket", pts[i], pts[i + 1], 0.3, C.jacket, 10);
    const end = pts.at(-1);
    kit.tube("jacket", end, [end[0] + 4, SEABED + 0.35, end[2]], 0.3, C.jacket, 10);
    kit.tube("jacket", [end[0] + 4, SEABED + 0.35, end[2]], [WHP.cx - 20, SEABED + 0.35, WHP.cz + Math.sign(lz) * 9], 0.3, C.concrete, 10);
  }
  // caissons: the fire water pump's, the seawater lift and the produced water
  kit.tube("jacket", [FW_CAISSON.c[0], FW_CAISSON.bottom, FW_CAISSON.c[1]], [FW_CAISSON.c[0], FW_CAISSON.top, FW_CAISSON.c[1]], FW_CAISSON.r, C.jacket, 14);
  kit.tube("jacket", [FW_CAISSON.c[0], FW_CAISSON.bottom - 2, FW_CAISSON.c[1]], [FW_CAISSON.c[0], FW_CAISSON.bottom + 0.4, FW_CAISSON.c[1]], 0.75, C.jacket, 14);
  kit.tube("jacket", [-24.5, -20, 21.4], [-24.5, EL.cellar, 21.4], 0.5, C.jacket, 14);
  kit.tube("jacket", [PW_CAISSON.c[0], PW_CAISSON.bottom, PW_CAISSON.c[1]], [PW_CAISSON.c[0], PW_CAISSON.top, PW_CAISSON.c[1]], PW_CAISSON.r, C.jacket, 12);
  for (const y of [4, -16]) for (const [x, z] of [FW_CAISSON.c, [-24.5, 21.4], PW_CAISSON.c]) if (y > -12 || x < 0) kit.bar("jacket", [x, y, z], [x, y, 18 + (20 - y) * 0.125], 0.4, 0.4, C.jacket);
  boatLanding(kit, lamps, 0, 20.4, 1);
  boatLanding(kit, lamps, 0, -20.4, -1);
  for (let x = -33; x <= 33; x += 11) for (const z of [-21, 21]) lamps.push([x, EL.cellar - 2.6, z, LAMP.sodium]);
}

/** Yellow walkway lines and laydown boxes painted on a deck. */
function markings(kit, y, rects, lines) {
  const t = 0.14;
  for (const [x0, x1, z0, z1] of rects) {
    kit.box("paint", [(x0 + x1) / 2, y + 0.012, z0], [x1 - x0, 0.03, t], C.yellow);
    kit.box("paint", [(x0 + x1) / 2, y + 0.012, z1], [x1 - x0, 0.03, t], C.yellow);
    kit.box("paint", [x0, y + 0.012, (z0 + z1) / 2], [t, 0.03, z1 - z0], C.yellow);
    kit.box("paint", [x1, y + 0.012, (z0 + z1) / 2], [t, 0.03, z1 - z0], C.yellow);
  }
  for (const [x0, x1, z] of lines) for (const dz of [-0.6, 0.6]) kit.box("paint", [(x0 + x1) / 2, y + 0.012, z + dz], [x1 - x0, 0.03, t], C.yellow);
}

/** The topsides' frame: deck legs, three decks, deck trusses and the upper deck's columns. */
function frame(kit, lamps) {
  deck(kit, lamps, DECKS.cellar.x, DECKS.cellar.z, EL.cellar, { color: C.yellow });
  deck(kit, lamps, DECKS.main.x, DECKS.main.z, EL.main, { color: C.offwhite, skip: (x) => x < LQ.x[1] });
  deck(kit, lamps, DECKS.upper.x, DECKS.upper.z, EL.upper, { color: C.offwhite, lights: 6.5 });
  markings(kit, EL.upper, [[-25.5, -6.5, 3.5, 24], [-5.5, 7.5, 9.5, 22.5], [17, 30, 1.5, 11.5]], [[-25, 43, 0.6], [16, 43, 22.8], [-25, 16, -23.2]]);
  markings(kit, EL.main, [[-12, -7, 16, 23]], [[-26, 43, 22.6], [-26, 43, -22.8], [44 - 6, 44 - 2, 12]]);
  markings(kit, EL.cellar, [], [[-38, 38, 0]]);
  // deck trusses between the cellar and main decks
  const xs = [-33, -11, 11, 33];
  for (const z of [-18, 18]) for (let i = 0; i < 3; i++) frameX(kit, [xs[i], z], [xs[i + 1], z], EL.cellar, EL.main - 2.4, 0.5, C.yellow);
  for (const x of [-33, 33]) frameX(kit, [x, -18], [x, 18], EL.cellar, EL.main - 2.4, 0.5, C.yellow);
  // the upper deck's columns and the braced bays on its open faces
  const cols = [-26, -15, -4, 7, 18, 29, 43.6];
  for (const x of cols) for (const z of [-24.6, 0, 24.6]) kit.box("paint", [x, (EL.main + EL.upper) / 2 - 0.2, z], [0.55, EL.upper - EL.main - 0.4, 0.55], C.offwhite);
  for (const [a, b] of [[7, 18], [18, 29], [29, 43.6]]) frameX(kit, [a, 24.6], [b, 24.6], EL.main, EL.upper - 2.3, 0.4, C.offwhite);
  for (const [a, b] of [[29, 43.6]]) frameX(kit, [a, -24.6], [b, -24.6], EL.main, EL.upper - 2.3, 0.4, C.offwhite);
  // stairs: cellar to main, main to upper (south and north faces)
  stair(kit, "paint", [-2, EL.cellar, 20.4], [4.6, EL.main, 20.4], 1.1);
  stair(kit, "paint", [36, EL.cellar, -20.4], [29.4, EL.main, -20.4], 1.1);
  stairTower(kit, "paint", 15.4, 23.2, EL.main, EL.upper, -1, -1);
  stair(kit, "paint", [-24, EL.main, -23.4], [-17.4, EL.upper, -23.4], 1.1);
  stair(kit, "paint", [123, EL.cellar, 19.6], [116.6, EL.main, 19.6], 1.0);
}

/** A turbine's exhaust stack: transition, insulated silencer, a sooty rim and its obstruction light. */
function stack(kit, lamps, s) {
  const [x, y, z] = s.at;
  kit.tube("paint", [x, y, z], [x, y + 3, z], s.r * 1.3, C.grey, 18);
  kit.tube("metal", [x, y + 3, z], [x, s.top - 4, z], s.r * 1.12, C.alu, 18);
  kit.tube("paint", [x, s.top - 4, z], [x, s.top, z], s.r, C.steel, 18);
  kit.tube("dark", [x, s.top - 0.5, z], [x, s.top + 0.02, z], s.r * 1.06, C.black, 18);
  for (const a of [0, 2.1, 4.2]) kit.bar("paint", [x + Math.cos(a) * 3, y, z + Math.sin(a) * 3], [x + Math.cos(a) * s.r, y + 6, z + Math.sin(a) * s.r], 0.2, 0.2, C.grey);
  lamps.push([x + s.r + 0.3, s.top - 0.6, z, LAMP.red]);
}

/** Power generation, the switchgear, the workshop, the fire water pump and the laydown area (x -26 to -6). */
function utilities(kit, lamps) {
  module(kit, lamps, [-26, -8], [-24.4, -1.5], EL.main, EL.upper - 2.4, C.white, { louvres: [["n", 0.2], ["n", 0.75], ["w", 0.5]], doors: [["n", 0.45], ["e", 0.3]] });
  module(kit, lamps, [-26, -12.5], [3, 24.4], EL.main, EL.upper - 2.4, C.offwhite, { doors: [["s", 0.3, 3.4, 3.6], ["e", 0.6]], louvres: [["s", 0.78, 2.4, 1.2]] });
  for (const s of STACKS.filter((x) => x.id.startsWith("NFA-GTG"))) {
    const z = s.at[2];
    module(kit, lamps, [-23, -8], [z - 3.1, z + 3.1], EL.upper, 45.6, C.white, { louvres: [["e", 0.5, 2.6, 1.6]], doors: [["w", 0.5]] });
    kit.box("paint", [-19.5, 47.6, z], [5, 4, 6.4], C.grey);
    for (let k = 0; k < 6; k++) kit.box("dark", [-22.1, 46.2 + k * 0.6, z], [0.3, 0.12, 6.0], C.dark);
    stack(kit, lamps, s);
  }
  // the diesel fire water pump over its caisson, and its test line overboard
  module(kit, lamps, [-24, -17], [15.5, 20.6], EL.cellar, EL.cellar + 4.2, C.red, { louvres: [["w", 0.5, 2.4, 1.4]], doors: [["e", 0.5]], trim: C.red });
  kit.tube("paint", [FW_CAISSON.c[0], EL.cellar, FW_CAISSON.c[1]], [FW_CAISSON.c[0], EL.cellar + 3.4, FW_CAISSON.c[1]], 0.48, C.red, 12);
  kit.tube("paint", [FW_CAISSON.c[0], EL.cellar + 2.6, FW_CAISSON.c[1]], [-15.5, EL.cellar + 2.6, FW_CAISSON.c[1]], 0.2, C.red, 8);
  kit.tube("paint", [-15.5, EL.cellar + 2.6, FW_CAISSON.c[1]], [-15.5, EL.cellar + 2.6, 22.6], 0.2, C.red, 8);
  // laydown on the upper deck: containers and cargo baskets for the supply vessel
  container(kit, -22.5, EL.upper, 7.5, 0, C.blue);
  container(kit, -22.5, EL.upper, 10.4, 0, C.green);
  container(kit, -22.5, EL.upper + 2.6, 9, 0, C.orange);
  container(kit, -12.5, EL.upper, 21.5, 0.03, C.red);
  container(kit, -21, EL.upper, 21.8, -0.04, C.teal);
  basket(kit, -13, EL.upper, 14.5, 0.05, C.orange);
  basket(kit, -13.5, EL.upper, 9.5, -0.02, C.yellow);
  hvac(kit, -20, EL.upper - 2.1, -20);
}

/** The drilling package: support module, drill floor and substructure, the derrick, the doghouse and the pipe deck. */
function drilling(kit, lamps) {
  module(kit, lamps, [-6, 16], [-24.4, -8.5], EL.main, EL.upper - 2.4, C.offwhite, { louvres: [["n", 0.3], ["n", 0.7]], doors: [["w", 0.5]] });
  module(kit, lamps, [-5, 17], [-24.4, -9], EL.upper, EL.roof, C.white, { louvres: [["n", 0.25, 3, 2], ["n", 0.65, 3, 2]], doors: [["e", 0.6]] });
  hvac(kit, 0, EL.roof + 0.3, -19);
  hvac(kit, 9, EL.roof + 0.3, -14);
  const [dx, dy, dz] = DERRICK.c;
  const half = 7.5;
  const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([sx, sz]) => [dx + sx * half, dz + sz * half]);
  for (const [x, z] of corners) kit.box("paint", [x, (EL.upper + dy) / 2, z], [0.7, dy - EL.upper, 0.7], C.white);
  for (let i = 0; i < 4; i++) frameX(kit, corners[i], corners[(i + 1) % 4], EL.upper, dy - 0.5, 0.36, C.white);
  kit.box("deck", [dx, dy - 0.25, dz], [15.6, 0.5, 15.6], C.steel);
  rectRails(kit, "paint", [dx - 7.7, dx + 7.7], [dz - 7.7, dz + 7.7], dy, C.yellow);
  lattice(kit, "paint", { a: [dx, dy, dz], b: [dx, dy + DERRICK.h, dz], up: [0, 0, -1], section: SQUARE, w0: DERRICK.base, w1: DERRICK.top, panels: 11, rc: 0.36, rb: 0.13, color: C.white, x: true });
  const at = (t, sx, sz) => {
    const w = (DERRICK.base + (DERRICK.top - DERRICK.base) * t) / 2;
    return [dx + sx * w, dy + DERRICK.h * t, dz + sz * w];
  };
  const t1 = 0.27;
  quad(kit, "clad", [at(0, -1, -1), at(0, 1, -1), at(t1, 1, -1), at(t1, -1, -1)], C.white);
  quad(kit, "clad", [at(0, 1, -1), at(0, 1, 1), at(t1, 1, 1), at(t1, 1, -1)], C.white);
  quad(kit, "clad", [at(0, -1, 1), at(0, -1, -1), at(t1, -1, -1), at(t1, -1, 1)], C.white);
  // red and white bands on the top of the derrick (aviation)
  for (const t of [0.86, 0.95]) for (const [sx, sz] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) kit.tube("paint", at(t - 0.03, sx, sz), at(t + 0.03, sx, sz), 0.42, C.red, 8);
  const crown = dy + DERRICK.h;
  kit.box("paint", [dx, crown + 1.1, dz], [4.6, 2.2, 4.6], C.yellow);
  for (let k = -2; k <= 2; k++) kit.tube("dark", [dx + k * 0.42 - 0.1, crown + 2.4, dz], [dx + k * 0.42 + 0.1, crown + 2.4, dz], 0.85, C.dark, 16);
  kit.box("paint", [dx, crown + 3.4, dz], [1.0, 0.8, 1.0], C.red);
  kit.box("deck", [dx, dy + 26.5, dz + 3.6], [5.2, 0.25, 2.4], C.steel);
  const tb = dy + 23;
  for (const [ox, oz] of [[-0.5, -0.3], [0.5, -0.3], [-0.5, 0.3], [0.5, 0.3]]) kit.tube("dark", [dx + ox, crown, dz + oz], [dx + ox * 0.6, tb + 1.7, dz + oz], 0.035, C.dark, 4);
  kit.box("paint", [dx, tb, dz], [1.7, 3.4, 1.1], C.yellow);
  kit.box("paint", [dx, tb - 3.7, dz], [1.9, 3.6, 1.7], C.orange);
  for (const ox of [-0.7, 0.7]) kit.tube("paint", [dx + ox, dy + 2, dz - 1.6], [dx + ox, crown - 1, dz - 1.6], 0.14, C.grey, 6);
  kit.tube("metal", [dx, dy, dz], [dx, tb - 5.5, dz], 0.11, C.alu, 8);
  module(kit, lamps, [dx + 3.4, dx + 7.6], [dz + 3.2, dz + 7.6], dy, dy + 3.2, C.blue, { windows: [["s", 0.5, 2.8, 1.0, 1.7], ["w", 0.5, 2.8, 1.0, 1.7]], trim: C.white });
  // the V-door ramp up from the pipe deck, and drill pipe in its racks
  kit.bar("paint", [dx - 2.5, EL.upper + 0.5, dz + 22], [dx - 2.5, dy - 0.3, dz + 7.8], 1.8, 0.4, C.yellow);
  for (const [z0, z1] of [[10.2, 14.4], [16.4, 21.6]]) {
    for (const x of [-5, 1, 7]) for (const z of [z0 - 0.3, z1 + 0.3]) kit.box("paint", [x, EL.upper + 1.2, z], [0.25, 2.4, 0.25], C.orange);
    for (let layer = 0; layer < 3; layer++) for (let z = z0; z <= z1; z += 0.27) kit.tube("metal", [-5.5, EL.upper + 0.5 + layer * 0.25, z + (layer % 2) * 0.13], [6.8, EL.upper + 0.5 + layer * 0.25, z + (layer % 2) * 0.13], 0.12, layer === 2 ? C.steel : C.alu, 6);
  }
  for (const [sx, sz] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) lamps.push([...at(1, sx * 1.12, sz * 1.12), LAMP.red]);
  for (const [sx, sz] of [[-1, 1], [1, -1]]) lamps.push([...at(0.52, sx * 1.1, sz * 1.1), LAMP.red]);
  for (const [sx, sz] of [[-1, -1], [1, 1], [1, -1], [-1, 1]]) lamps.push([...at(0.12, sx * 0.9, sz * 0.9), LAMP.led]);
}

/** Separation, compression and export: V-100, the NFA-V-101 test separator, the compressors, coolers, the flare drum. */
function processArea(kit, equip, lamps, R) {
  drum(equip, "metal", V100.c, "x", V100.len, V100.r, C.alu, C.grey, EL.main);
  drum(equip, "paint", V101.c, "x", V101.len, V101.r, C.white, C.grey, EL.main);
  for (const v of [V100, V101]) {
    kit.box("deck", [v.c[0], v.c[1] + v.r + 0.75, v.c[2]], [v.len * 0.6, 0.15, 1.7], C.steel);
    rectRails(kit, "paint", [v.c[0] - v.len * 0.3, v.c[0] + v.len * 0.3], [v.c[2] - 0.85, v.c[2] + 0.85], v.c[1] + v.r + 0.8, C.yellow);
    kit.tube("paint", [v.c[0] - v.len * 0.3 - 0.4, EL.main, v.c[2] + 1.1], [v.c[0] - v.len * 0.3 - 0.4, v.c[1] + v.r + 0.8, v.c[2] + 1.1], 0.05, C.yellow, 4);
  }
  vessel(equip, "paint", [SCRUBBER.c[0], EL.main + SCRUBBER.h / 2 + 0.8, SCRUBBER.c[2]], "y", SCRUBBER.h, SCRUBBER.r, C.white);
  kit.tube("paint", [SCRUBBER.c[0], EL.main, SCRUBBER.c[2]], [SCRUBBER.c[0], EL.main + 1.2, SCRUBBER.c[2]], SCRUBBER.r * 0.8, C.grey, 14);
  // the glycol contactor: a tall column with platforms
  vessel(equip, "metal", [40.5, EL.main + 11.8, 18.5], "y", 21, 1.15, C.alu);
  for (const y of [EL.main + 8, EL.main + 16, EL.main + 22.2]) {
    kit.tube("deck", [40.5, y - 0.12, 18.5], [40.5, y + 0.12, 18.5], 2.2, C.steel, 20);
    kit.tube("paint", [40.5, y + 1.0, 18.5], [40.5, y + 1.1, 18.5], 2.15, C.yellow, 20, true);
    lamps.push([42.7, y + 1.4, 18.5, LAMP.sodium]);
  }
  kit.tube("paint", [42.2, EL.main, 17.2], [42.2, EL.main + 22.2, 17.2], 0.05, C.yellow, 4);
  // condensate pumps, hydrocyclones and the inlet manifold
  for (const x of [21.5, 24.5]) {
    equip.box("paint", [x, EL.main + 0.5, 12.6], [2.2, 1.0, 1.2], C.blue);
    equip.tube("paint", [x - 0.7, EL.main + 1.05, 12.6], [x + 0.9, EL.main + 1.05, 12.6], 0.45, C.blue, 12);
  }
  for (let k = 0; k < 3; k++) equip.tube("paint", [37.5, EL.main + 0.8 + k * 1.05, 2.2], [37.5, EL.main + 0.8 + k * 1.05, 6.8], 0.42, C.teal, 12, false);
  kit.tube("paint", [33, EL.main + 1.4, 14.5], [43, EL.main + 1.4, 14.5], 0.42, C.yellow, 12);
  for (const x of [34.5, 37, 39.5, 42]) {
    kit.tube("paint", [x, EL.main, 14.5], [x, EL.main + 1.4, 14.5], 0.3, C.yellow, 10);
    kit.shape("paint", TORUS, [x, EL.main + 2.4, 14.5], [Math.PI / 2, 0, 0], [0.38, 0.38, 0.38], C.red);
    kit.tube("paint", [x, EL.main + 1.4, 14.5], [x, EL.main + 2.4, 14.5], 0.05, C.grey, 4);
  }
  pipeRack(kit, 17, 43, -1.6, EL.main, EL.main + 4.8, R, 8);
  pipeRack(kit, 17, 43, 9.3, EL.main, EL.main + 4.8, R, 6);
  pipeRack(kit, -38, 38, 19, EL.cellar, EL.cellar + 3.6, R, 7, 2.6);
  // export compressors K-110 and K-120: acoustic enclosures, air filter houses, exhaust stacks
  for (const s of STACKS.filter((x) => x.id.startsWith("NFA-K"))) {
    const z = s.at[2];
    module(equip, lamps, [20, 34], [z - 4.3, z + 4.3], EL.upper, 46.6, C.white, { louvres: [["s", 0.55, 4, 2], ["n", 0.55, 4, 2], ["e", 0.5, 3, 2]], doors: [["w", 0.3]] });
    kit.box("paint", [31.4, 48.8, z], [5, 4.2, 8.2], C.grey);
    for (let k = 0; k < 6; k++) kit.box("dark", [34, 47.3 + k * 0.62, z], [0.3, 0.12, 7.8], C.dark);
    stack(kit, lamps, s);
  }
  // export gas coolers: a fin-fan bank on its frame
  for (const x of [36.6, 43.4]) for (const z of [-24, -12, 0]) kit.box("paint", [x, 43.3, z], [0.5, 6.6, 0.5], C.grey);
  equip.box("paint", [40, 47.2, -12], [8.4, 1.5, 25], C.grey);
  for (let z = -21; z <= -3; z += 6)
    for (const x of [38, 42]) {
      kit.tube("dark", [x, 47.9, z], [x, 48.5, z], 1.75, C.dark, 20, false);
      kit.tube("paint", [x, 48.45, z], [x, 48.6, z], 1.85, C.grey, 20, false);
      kit.box("dark", [x, 48.3, z], [3.2, 0.06, 0.12], C.dark, z * 0.3);
    }
  drum(equip, "paint", KO_DRUM.c, "z", KO_DRUM.len, KO_DRUM.r, C.grey, C.grey, EL.cellar);
  kit.tube("paint", [PW_CAISSON.c[0], EL.cellar, PW_CAISSON.c[1]], [PW_CAISSON.c[0], EL.cellar + 2, PW_CAISSON.c[1]], 0.5, C.teal, 10);
  vessel(equip, "paint", [30, EL.cellar + 2.2, 12], "y", 3, 1.1, C.teal);
  equip.box("paint", [16, EL.cellar + 1.2, -14], [6, 2.4, 3], C.blue);
  for (let k = 0; k < 4; k++) lamps.push([18 + k * 7, EL.upper + 2.6, 24.4, k % 2 ? LAMP.led : LAMP.sodium]);
}

/** A totally enclosed lifeboat hanging from its davits outboard of the deck edge (side ±1 = south / north). */
function lifeboat(kit, lamps, x, side) {
  const z = side * 27.2;
  const y = EL.main + 1.2;
  kit.shape("paint", SPHERE, [x, y, z], [0, 0, 0], [4.3, 1.2, 1.55], C.orange);
  kit.shape("paint", HALF, [x, y + 0.3, z], [0, 0, 0], [3.95, 1.5, 1.42], C.orange);
  kit.box("paint", [x + 1.4, y + 1.85, z], [1.5, 0.55, 1.0], C.orange);
  kit.box("paint", [x, y - 0.05, z], [8.4, 0.16, 3.02], C.white);
  kit.box("glass", [x + 1.4, y + 1.9, z], [1.55, 0.3, 1.05], C.dark);
  for (const dx of [-3.0, 3.0]) {
    kit.bar("paint", [x + dx, EL.main, z - side * 2.6], [x + dx, y + 4.4, z - side * 1.2], 0.36, 0.36, C.orange);
    kit.bar("paint", [x + dx, y + 4.4, z - side * 1.2], [x + dx, y + 4.1, z + side * 0.2], 0.3, 0.3, C.orange);
    kit.tube("dark", [x + dx, y + 4.0, z + side * 0.1], [x + dx * 0.95, y + 1.6, z], 0.03, C.dark, 4);
  }
  lamps.push([x, y + 4.9, z - side * 1.4, LAMP.led]);
}

/** The living quarters (the facade itself is drawn with its windows), its roof and mast, the helideck's structure. */
function quarters(kit, lamps) {
  const [x0, x1] = LQ.x;
  const [z0, z1] = LQ.z;
  const cx = (x0 + x1) / 2;
  for (let f = 0; f <= LQ.floors; f++) {
    const y = LQ.y + f * LQ.storey;
    kit.box("paint", [cx, y, z0 - 0.1], [x1 - x0 + 0.5, 0.28, 0.3], C.grey);
    kit.box("paint", [cx, y, z1 + 0.1], [x1 - x0 + 0.5, 0.28, 0.3], C.grey);
    kit.box("paint", [x0 - 0.1, y, 0], [0.3, 0.28, z1 - z0 + 0.5], C.grey);
    kit.box("paint", [x1 + 0.1, y, 0], [0.3, 0.28, z1 - z0 + 0.5], C.grey);
  }
  for (const [x, z] of [[x0, z0], [x1, z0], [x1, z1], [x0, z1]]) kit.box("paint", [x, (LQ.y + LQ_ROOF) / 2, z], [0.5, LQ_ROOF - LQ.y, 0.5], C.offwhite);
  kit.box("paint", [cx, LQ_ROOF + 0.2, 0], [x1 - x0 + 0.6, 0.4, z1 - z0 + 0.6], C.offwhite);
  rectRails(kit, "paint", [x0, x1], [z0, z1], LQ_ROOF + 0.4, C.yellow);
  hvac(kit, -31, LQ_ROOF + 0.4, 11);
  hvac(kit, -36, LQ_ROOF + 0.4, 15);
  kit.box("clad", [-32, LQ_ROOF + 1.8, -16.5], [6, 2.8, 4], C.white);
  lattice(kit, "paint", { a: [-29.5, LQ_ROOF + 0.4, 17.5], b: [-29.5, LQ_ROOF + 17, 17.5], up: [0, 0, 1], section: SQUARE, w0: 1.5, w1: 0.6, panels: 8, rc: 0.08, rb: 0.035, color: C.white });
  kit.tube("paint", [-29.5, LQ_ROOF + 17, 17.5], [-29.5, LQ_ROOF + 21.5, 17.5], 0.05, C.white, 4);
  kit.shape("paint", HALF, [-28.6, LQ_ROOF + 11.5, 17.5], [0, 0, -Math.PI / 2], [0.9, 0.35, 0.9], C.white);
  kit.shape("paint", HALF, [-30.4, LQ_ROOF + 8.5, 17.5], [0, 0, Math.PI / 2], [0.7, 0.3, 0.7], C.white);
  lamps.push([-29.5, LQ_ROOF + 21.8, 17.5, LAMP.red]);
  // the helideck: columns off the roof, struts from the west wall, radial beams and the edge beam
  const [hx, hy, hz] = HELIDECK.c;
  for (const z of [-12, -4, 4]) kit.tube("paint", [-42.6, LQ_ROOF + 0.4, z], [-42.6, hy - 0.9, z], 0.35, C.grey, 10);
  for (const z of [-12, -4, 4]) kit.tube("paint", [x0 - 0.3, LQ.y + 7.5, z], [hx - 7, hy - 1.0, z], 0.34, C.grey, 10);
  kit.tube("paint", [x0 - 0.3, LQ.y + 7.5, -12], [x0 - 0.3, LQ.y + 7.5, 4], 0.3, C.grey, 8);
  for (let i = 0; i < 8; i++) {
    const a = Math.PI / 8 + (i * Math.PI) / 4;
    const b = a + Math.PI / 4;
    kit.bar("paint", [hx, hy - 0.75, hz], [hx + Math.cos(a) * (HELIDECK.r - 0.3), hy - 0.75, hz + Math.sin(a) * (HELIDECK.r - 0.3)], 0.4, 1.0, C.grey);
    kit.bar("paint", [hx + Math.cos(a) * HELIDECK.r, hy - 0.4, hz + Math.sin(a) * HELIDECK.r], [hx + Math.cos(b) * HELIDECK.r, hy - 0.4, hz + Math.sin(b) * HELIDECK.r], 0.35, 0.7, C.grey);
    if (i % 2 === 0) kit.box("paint", [hx + Math.cos(a) * (HELIDECK.r + 1.4), hy + 0.1, hz + Math.sin(a) * (HELIDECK.r + 1.4)], [0.7, 0.6, 0.7], C.red);
  }
  stair(kit, "paint", [-30.5, LQ_ROOF + 0.4, -12.5], [-36.2, hy - 0.1, -12.5], 1.1);
  kit.tube("paint", [hx + 8.5, hy, hz - 8.5], [hx + 8.5, hy + 5.4, hz - 8.5], 0.06, C.white, 6);
  for (const s of [1, -1]) for (const x of [-40.5, -32.5]) lifeboat(kit, lamps, x, s);
  for (const s of [1, -1]) for (let i = 0; i < 5; i++) kit.tube("paint", [-26 + i * 1.6, EL.main + 1.4, s * 24.2], [-26 + i * 1.6, EL.main + 2.8, s * 24.2], 0.36, C.white, 12, false);
  for (const z of [z0 - 0.4, z1 + 0.4]) for (const x of [x0 + 1.5, x1 - 1.5]) for (let f = 1; f < LQ.floors; f += 2) lamps.push([x, LQ.y + f * LQ.storey + 2.6, z, LAMP.led]);
}

/** The flare boom: a triangular lattice out from the upper deck's north-east corner, the flare line and the tip. */
function flareBoom(kit, lamps) {
  const { base, tip } = FLARE;
  lattice(kit, "paint", { a: base, b: tip, up: [0, 1, 0], section: TRIANGLE, w0: 4.8, w1: 2.0, panels: 18, rc: 0.3, rb: 0.12, color: C.offwhite });
  kit.tube("metal", V3.add(base, [0, 0.3, 0]), V3.add(tip, [0, 0.3, 0]), 0.42, C.alu, 12);
  kit.tube("paint", V3.add(tip, [0, -0.5, 0]), V3.add(tip, [0, 4.4, 0]), 0.62, C.steel, 16);
  kit.tube("dark", V3.add(tip, [0, 3.4, 0]), V3.add(tip, [0, 4.8, 0]), 0.95, C.black, 18);
  kit.box("deck", V3.add(tip, [0, -1.5, 0]), [4.6, 0.2, 4.6], C.steel);
  rectRails(kit, "paint", [tip[0] - 2.3, tip[0] + 2.3], [tip[2] - 2.3, tip[2] + 2.3], tip[1] - 1.4, C.yellow);
  for (const t of [0.8, 0.9]) {
    const p = V3.lerp(base, tip, t);
    kit.tube("paint", V3.add(p, V3.mul(FLARE.dir, -1.6)), V3.add(p, V3.mul(FLARE.dir, 1.6)), 1.4 - t * 0.6, C.red, 10, true);
  }
  kit.bar("paint", [43.6, EL.upper, -18], base, 0.5, 0.5, C.offwhite);
  lamps.push([...V3.add(tip, [1.8, -1.0, 1.8]), LAMP.red]);
  lamps.push([...V3.add(V3.lerp(base, tip, 0.5), [0, 2.4, 0]), LAMP.red]);
}

/** The bridge to NFA-07: Warren trusses, a walkway, the infield lines underneath, lights. */
function bridge(kit, lamps) {
  const [x0, y, z] = BRIDGE.from;
  const x1 = BRIDGE.to[0];
  const w = BRIDGE.width / 2;
  const h = BRIDGE.height;
  const n = Math.round((x1 - x0) / 4.4);
  for (const s of [-1, 1]) {
    const zz = z + s * w;
    kit.tube("paint", [x0, y - 0.5, zz], [x1, y - 0.5, zz], 0.24, C.offwhite, 8);
    kit.tube("paint", [x0, y + h - 0.5, zz], [x1, y + h - 0.5, zz], 0.24, C.offwhite, 8);
    for (let i = 0; i <= n; i++) {
      const x = x0 + ((x1 - x0) * i) / n;
      kit.tube("paint", [x, y - 0.5, zz], [x, y + h - 0.5, zz], 0.12, C.offwhite, 6);
      if (i < n) {
        const xn = x0 + ((x1 - x0) * (i + 1)) / n;
        kit.tube("paint", [x, i % 2 ? y - 0.5 : y + h - 0.5, zz], [xn, i % 2 ? y + h - 0.5 : y - 0.5, zz], 0.13, C.offwhite, 6);
      }
    }
  }
  for (let i = 0; i <= n; i += 2) {
    const x = x0 + ((x1 - x0) * i) / n;
    kit.tube("paint", [x, y + h - 0.5, z - w], [x, y + h - 0.5, z + w], 0.1, C.offwhite, 6);
  }
  kit.box("deck", [(x0 + x1) / 2, y - 0.25, z], [x1 - x0, 0.25, BRIDGE.width - 0.3], C.steel);
  rails(kit, "paint", [[x0, z - w + 0.3], [x1, z - w + 0.3]], y, C.yellow);
  rails(kit, "paint", [[x0, z + w - 0.3], [x1, z + w - 0.3]], y, C.yellow);
  for (const [dz, r, c] of [[-1.3, 0.36, C.alu], [0, 0.3, C.yellow], [1.3, 0.3, C.grey]]) kit.tube(c === C.alu ? "metal" : "paint", [x0, y - 1.3, z + dz], [x1 + 2, y - 1.3, z + dz], r, c, 12);
  for (let x = x0 + 5; x < x1; x += 9) lamps.push([x, y + h - 1.0, z, LAMP.sodium]);
}

/** A Christmas tree on a wellhead: master valves, the cross with its wing valve and actuator, the swab valve, the cap. */
function tree(kit, x, y, z) {
  kit.tube("paint", [x, y, z], [x, y + 0.7, z], 0.42, C.grey, 14);
  kit.tube("paint", [x, y + 0.66, z], [x, y + 0.8, z], 0.56, C.grey, 14);
  for (const y0 of [0.8, 1.55]) {
    kit.box("paint", [x, y + y0 + 0.32, z], [0.62, 0.64, 0.62], C.red);
    kit.tube("paint", [x + 0.31, y + y0 + 0.32, z], [x + 0.78, y + y0 + 0.32, z], 0.05, C.grey, 4);
    kit.shape("paint", TORUS, [x + 0.8, y + y0 + 0.32, z], [0, Math.PI / 2, 0], [0.32, 0.32, 0.32], C.yellow);
  }
  kit.box("paint", [x, y + 2.6, z], [0.72, 0.62, 0.72], C.red);
  kit.tube("paint", [x, y + 2.6, z], [x, y + 2.6, z + 1.4], 0.16, C.grey, 8);
  kit.box("paint", [x, y + 2.6, z + 0.9], [0.52, 0.52, 0.52], C.red);
  kit.tube("paint", [x, y + 2.86, z + 0.9], [x, y + 3.55, z + 0.9], 0.24, C.yellow, 10);
  kit.box("paint", [x, y + 3.25, z], [0.56, 0.56, 0.56], C.red);
  kit.tube("paint", [x, y + 3.5, z], [x, y + 3.95, z], 0.3, C.grey, 12);
  kit.tube("paint", [x, y + 2.6, z + 1.4], [x, y + 0.4, z + 1.4], 0.14, C.grey, 8);
}

/** NFA-07: a four-legged wellhead platform with nine Christmas trees under a workover frame. */
function wellheadPlatform(kit, equip, lamps, R) {
  jacket(kit, WHP, { brace: 0.34, horiz: 0.3, R });
  for (const leg of WHP.legs) {
    const [x, z] = legXZ(WHP, leg, WHP.top);
    kit.tube("paint", [x, WHP.top, z], [x, EL.main - 0.3, z], 0.74, C.yellow, 14);
  }
  const { cx, cz } = WHP;
  deck(kit, lamps, [cx - 11, cx + 11], [cz - 9, cz + 9], EL.cellar, { color: C.yellow, lights: 7 });
  deck(kit, lamps, [cx - 14, cx + 14], [cz - 11, cz + 11], EL.main, { color: C.offwhite, lights: 7 });
  boatLanding(kit, lamps, cx, cz + 9.4, 1, 7);
  for (const [x, z] of WHP_TREES) {
    kit.tube("jacket", [x, SEABED - 1, z], [x, EL.main, z], 0.36, C.jacket, 10);
    tree(equip, x, EL.main, z);
  }
  for (const y of WHP.levels.slice(1, -1)) for (const z of [cz - 5, cz + 5]) kit.tube("jacket", [cx - 9 - 0.5, y, z], [cx + 9 + 0.5, y, z], 0.22, C.jacket, 8);
  for (const [sx, sz] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) kit.box("paint", [cx + sx * 6, EL.main + 4.2, cz + sz * 6], [0.4, 8.4, 0.4], C.yellow);
  for (const sz of [-1, 1]) kit.box("paint", [cx, EL.main + 8.4, cz + sz * 6], [12.4, 0.5, 0.4], C.yellow);
  kit.box("paint", [cx, EL.main + 8.6, cz], [0.6, 0.7, 12.4], C.yellow);
  module(kit, lamps, [cx + 8, cx + 13], [cz + 4, cz + 10], EL.main, EL.main + 3, C.white, { doors: [["w", 0.5]], louvres: [["s", 0.5, 2, 1]] });
  kit.box("paint", [cx + 10, EL.main + 1, cz - 7.5], [4.4, 2, 2.6], C.blue);
  kit.tube("paint", [cx - 6, EL.cellar + 1.2, cz + 3], [cx + 6, EL.cellar + 1.2, cz + 3], 0.4, C.yellow, 12);
  for (const [x] of WHP_TREES.slice(0, 3)) kit.tube("paint", [x, EL.cellar + 1.2, cz + 3], [x, EL.main, cz + 3], 0.16, C.grey, 8);
  kit.tube("paint", [cx - 11, EL.cellar + 1.2, cz + 3], [cx - 11, EL.main - 1.3, BRIDGE.to[2] + 1.3], 0.3, C.grey, 8);
  // its crane, parked
  kit.tube("paint", [cx - 11, EL.main, cz - 8.5], [cx - 11, EL.main + 6, cz - 8.5], 0.9, C.yellow, 16);
  kit.box("paint", [cx - 11, EL.main + 7, cz - 8.5], [3.2, 2, 2.2], C.yellow);
  lattice(kit, "paint", { a: [cx - 10, EL.main + 7.4, cz - 8.5], b: [cx + 6, EL.main + 9.6, cz - 8.5], up: [0, 1, 0], section: SQUARE, w0: 1.2, w1: 0.6, panels: 8, rc: 0.1, rb: 0.04, color: C.yellow });
  for (const [sx, sz] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) lamps.push([cx + sx * 14.3, EL.main + 1.5, cz + sz * 11.3, LAMP.strobe]);
  lamps.push([cx, EL.main + 9.2, cz, LAMP.sodium]);
}

/** What fills a real platform's open decks: process skids, chemical tanks, pumps, drains, spools, light masts, a vent. */
function clutter(kit, equip, lamps, R) {
  const U = EL.upper;
  // glycol regeneration package on the upper deck (south-east)
  kit.box("paint", [24.5, U + 0.2, 8.5], [9, 0.4, 5.4], C.grey);
  vessel(equip, "paint", [24, U + 1.9, 8.2], "x", 6.4, 1.0, C.white);
  vessel(equip, "metal", [28, U + 3.6, 10], "y", 6.5, 0.48, C.alu);
  vessel(equip, "paint", [21.2, U + 1.6, 10.2], "y", 2.4, 0.6, C.teal);
  for (const x of [21.5, 23.5, 25.5]) kit.tube("paint", [x, U + 0.4, 6.4], [x, U + 3.2, 6.4], 0.12, C.yellow, 6);
  kit.tube("paint", [20.5, U + 3.2, 6.4], [28.5, U + 3.2, 6.4], 0.14, C.yellow, 6);
  // chemical injection tanks and their pumps
  [C.blue, C.teal, C.white, C.blue].forEach((c, i) => vessel(equip, "paint", [32.5 + i * 2.3, U + 1.9, 4.2], "y", 2.6, 0.9, c));
  kit.box("paint", [36, U + 0.5, 6.6], [8.5, 1, 1.4], C.offwhite);
  // a pig receiver from NFA-07 and spools on the deck
  vessel(equip, "paint", [36.5, U + 1.2, 14.5], "x", 6.5, 0.62, C.yellow);
  kit.tube("dark", [33.15, U + 1.2, 14.5], [33.0, U + 1.2, 14.5], 0.82, C.dark, 16);
  for (let i = 0; i < 5; i++) kit.tube("paint", [18 + R() * 8, U + 0.3, 16 + i * 1.3], [24 + R() * 6, U + 0.3, 16 + i * 1.3], 0.2 + R() * 0.12, R() < 0.5 ? C.grey : C.yellow, 8);
  pipeRack(kit, 16.5, 44, 12, U, U + 3.6, R, 6, 2.4);
  // a cold vent stack and light masts
  kit.tube("paint", [43, U, 23], [43, U + 19, 23], 0.35, C.steel, 10);
  kit.tube("dark", [43, U + 18.4, 23], [43, U + 19.1, 23], 0.42, C.black, 10);
  lamps.push([43.6, U + 18.6, 23, LAMP.red]);
  for (const [x, z] of [[30, 23.4], [17.2, 2.6], [43.2, 2.6], [-6.5, 23.6], [-25.5, 2.6]]) {
    kit.tube("paint", [x, U, z], [x, U + 9, z], 0.1, C.grey, 6);
    kit.box("paint", [x, U + 9.1, z], [1.2, 0.35, 0.5], C.dark);
    lamps.push([x, U + 8.8, z, LAMP.sodium], [x + 0.4, U + 8.8, z, LAMP.sodium]);
  }
  // tool boxes, tote tanks, gas bottle racks
  for (const [x, z, c] of [[19, 22.5, C.red], [21, 22.6, C.blue], [-10.5, 4.2, C.green], [-8, 16, C.orange], [12.5, 23, C.yellow], [41.5, 9, C.red]]) kit.box("paint", [x, U + 0.6, z], [1.6, 1.2, 1.1], c);
  for (let i = 0; i < 8; i++) kit.tube("paint", [-24.6 + i * 0.4, U, 23.6], [-24.6 + i * 0.4, U + 1.6, 23.6], 0.15, i % 3 ? C.blue : C.grey, 8);
  // mud pumps and the trees of the platform wells under the drill floor (main and cellar decks)
  for (const x of [-4, 3]) {
    equip.box("paint", [x, EL.main + 1.2, 14], [5, 2.4, 2.6], C.red);
    equip.tube("paint", [x - 2.6, EL.main + 1.5, 14], [x - 4.4, EL.main + 1.5, 14], 0.9, C.blue, 14);
  }
  for (const [x, z] of CONDUCTORS) tree(equip, x, EL.cellar + 0.6, z);
  // cellar deck: pumps, the closed drains drum, the diesel tank, the sump
  for (let i = 0; i < 6; i++) {
    const x = -28 + i * 9.5;
    equip.box("paint", [x, EL.cellar + 0.45, -16], [2.4, 0.9, 1.3], C.blue);
    equip.tube("paint", [x - 0.9, EL.cellar + 1.0, -16], [x + 1.1, EL.cellar + 1.0, -16], 0.42, C.blue, 12);
  }
  drum(equip, "paint", [-6, EL.cellar + 1.8, -9], "x", 7, 1.15, C.grey, C.grey, EL.cellar);
  kit.box("clad", [-31, EL.cellar + 1.6, -14], [7, 3.2, 3.4], C.white);
  vessel(equip, "paint", [14, EL.cellar + 1.6, 12], "y", 3, 1.3, C.grey);
}

/** The central platform and NFA-07 across the bridge: `geos` (structure), `equip` (process equipment), `lamps`. */
export function buildCentral() {
  const kit = new Kit();
  const equip = new Kit();
  const lamps = [];
  const R = rng(42);
  substructure(kit, lamps, R);
  frame(kit, lamps);
  utilities(kit, lamps);
  drilling(kit, lamps);
  processArea(kit, equip, lamps, R);
  clutter(kit, equip, lamps, R);
  quarters(kit, lamps);
  flareBoom(kit, lamps);
  bridge(kit, lamps);
  wellheadPlatform(kit, equip, lamps, R);
  return { geos: kit.build(), equip: equip.build(), lamps };
}

