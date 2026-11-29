import { C, Kit, lattice, rails, rectRails, rng, SQUARE, TRIANGLE, drum } from "./kit.js";
import { EL } from "./layout.js";
import { LAMP, module, container, jacket, boatLanding, hvac } from "./parts.js";

// The pedestal cranes (in three parts so they can slew and luff) and the smaller platforms out in the field.

/** A pedestal crane in local coordinates: `base` (pedestal), `house` (slews; origin on the slewing ring), `boom` (luffs;
 * origin at the boom foot, the boom along +x), with where the boom foot sits on the house and the A-frame's peak. */
export function buildCrane({ pedestal = 11, boom = 42 } = {}) {
  const base = new Kit();
  const house = new Kit();
  const arm = new Kit();
  base.tube("paint", [0, 0, 0], [0, pedestal, 0], 1.35, C.yellow, 20);
  base.tube("paint", [0, pedestal - 0.5, 0], [0, pedestal, 0], 1.75, C.dark, 24);
  base.tube("deck", [0, pedestal - 2.6, 0], [0, pedestal - 2.4, 0], 2.6, C.steel, 24);
  const ring = [];
  for (let i = 0; i <= 16; i++) ring.push([Math.cos((i / 16) * Math.PI * 2) * 2.5, Math.sin((i / 16) * Math.PI * 2) * 2.5]);
  rails(base, "paint", ring, pedestal - 2.4, C.yellow);
  base.tube("paint", [1.4, 0, 0.2], [1.4, pedestal - 2.4, 0.2], 0.04, C.yellow, 4);
  // machinery house, cab, counterweight and A-frame (the boom points along +x)
  house.box("paint", [-1.6, 1.9, 0], [6.4, 3.4, 3.8], C.yellow);
  house.box("paint", [-4.4, 1.3, 0], [1.2, 2.4, 3.6], C.dark);
  house.box("paint", [1.9, 1.5, 2.7], [2.3, 2.6, 1.7], C.white);
  house.box("glass", [3.06, 1.85, 2.7], [0.08, 1.4, 1.5], C.dark);
  house.box("glass", [1.9, 1.85, 3.56], [2.0, 1.2, 0.08], C.dark);
  for (const z of [-1.4, 1.4]) {
    house.bar("paint", [-3.6, 3.6, z], [-2.2, 8.4, z * 0.4], 0.3, 0.3, C.yellow);
    house.bar("paint", [0.4, 3.6, z], [-2.2, 8.4, z * 0.4], 0.3, 0.3, C.yellow);
  }
  house.box("paint", [-2.2, 8.5, 0], [0.6, 0.5, 1.6], C.yellow);
  house.box("paint", [1.6, 0.9, 0], [1.4, 1.8, 2.6], C.yellow);
  lattice(arm, "paint", { a: [0, 0, 0], b: [boom, 0, 0], up: [0, 1, 0], section: SQUARE, w0: 2.3, w1: 0.9, h0: 2.0, h1: 0.9, panels: 14, rc: 0.13, rb: 0.05, color: C.yellow, seg: 6 });
  arm.box("paint", [boom + 0.6, 0, 0], [1.4, 1.4, 1.0], C.red);
  arm.tube("dark", [boom + 0.9, 0, -0.55], [boom + 0.9, 0, 0.55], 0.6, C.dark, 14);
  arm.box("paint", [boom * 0.92, 0, 0], [boom * 0.08 + 0.2, 1.1, 1.1], C.white);
  return { base: base.build(), house: house.build(), boom: arm.build(), foot: [1.9, 1.7, 0], peak: [-2.2, 8.7, 0], length: boom + 0.9 };
}

/**
 * A smaller North Field platform (wellheads, a small quarters block with its helideck, a crane and a flare boom), in
 * local coordinates; drawn three times far out in the field (NFA-03, NFB-11, NFC-02).
 */
export function buildSatellite() {
  const kit = new Kit();
  const lamps = [];
  const R = rng(77);
  const J = { cx: 0, cz: 0, top: EL.jacketTop, legs: [-12, 12].flatMap((lx) => [-10, 10].map((lz) => ({ lx, lz, bx: 0.1, bz: 0.1 }))), levels: [-58, -30, -6, 20], radius: 0.95 };
  jacket(kit, J, { brace: 0.4, horiz: 0.34, R });
  for (const leg of J.legs) {
    const x = leg.lx;
    const z = leg.lz;
    kit.tube("paint", [x, J.top, z], [x, EL.main - 0.3, z], 0.85, C.yellow, 14);
  }
  boatLanding(kit, lamps, 0, 12.6, 1, 7);
  const deckBox = (x, z, y, color) => {
    kit.box("deck", [(x[0] + x[1]) / 2, y - 0.15, (z[0] + z[1]) / 2], [x[1] - x[0], 0.3, z[1] - z[0]], C.steel);
    kit.box("paint", [(x[0] + x[1]) / 2, y - 1.4, (z[0] + z[1]) / 2], [x[1] - x[0] - 0.2, 2.2, z[1] - z[0] - 0.2], color);
    rectRails(kit, "paint", x, z, y, C.yellow);
    for (let xx = x[0] + 2; xx < x[1]; xx += 7) for (const zz of [z[0] - 0.3, z[1] + 0.3]) lamps.push([xx, y - 1.0, zz, LAMP.sodium]);
  };
  deckBox([-15, 15], [-13, 13], EL.cellar, C.yellow);
  deckBox([-18, 18], [-15, 15], EL.main, C.offwhite);
  // quarters (three storeys) and its helideck cantilevered west
  module(kit, lamps, [-18, -6], [-12, 12], EL.main, EL.main + 10, C.white, { doors: [["e", 0.5]] });
  for (let f = 0; f < 3; f++) for (const [x, z, w, d] of [[-12, 12.05, 11, 0.1], [-12, -12.05, 11, 0.1], [-18.05, 0, 0.1, 22]]) kit.box("glass", [x, EL.main + 1.9 + f * 3.3, z], [w, 1.0, d], C.dark);
  for (const z of [-8, 0, 8]) kit.tube("paint", [-18.2, EL.main + 3, z], [-24, EL.main + 11.4, z], 0.3, C.grey, 8);
  kit.box("paint", [-21, EL.main + 11.6, 0], [3, 0.8, 18], C.grey);
  // wellheads under a workover frame, a separator, a module, containers
  for (let i = 0; i < 3; i++)
    for (let j = 0; j < 2; j++) {
      const x = 6 + i * 3;
      const z = -1 + j * 4;
      kit.tube("paint", [x, EL.main, z], [x, EL.main + 3.4, z], 0.32, C.red, 10);
      kit.tube("paint", [x, EL.main + 3.4, z], [x, EL.main + 3.8, z], 0.42, C.grey, 10);
      kit.tube("jacket", [x, -61, z], [x, EL.main, z], 0.34, C.jacket, 8);
    }
  for (const [sx, sz] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) kit.box("paint", [9 + sx * 5.5, EL.main + 4, 1 + sz * 4.5], [0.4, 8, 0.4], C.yellow);
  kit.box("paint", [9, EL.main + 8, 1], [11.4, 0.5, 9.4], C.yellow);
  drum(kit, "paint", [4, EL.main + 2.4, -10], "x", 8, 1.3, C.white, C.grey, EL.main);
  module(kit, lamps, [-4, 4], [5, 14], EL.main, EL.main + 5, C.offwhite, { louvres: [["s", 0.5, 3, 1.4]], doors: [["e", 0.5]] });
  hvac(kit, 0, EL.main + 5.2, 9);
  container(kit, 12, EL.main, 11.5, 0, C.blue);
  container(kit, 12, EL.main, -12, 0, C.orange);
  // crane, parked
  kit.tube("paint", [14, EL.main, 13], [14, EL.main + 8, 13], 1.0, C.yellow, 16);
  kit.box("paint", [13.4, EL.main + 9.4, 13], [4.6, 2.6, 2.8], C.yellow);
  lattice(kit, "paint", { a: [15, EL.main + 10, 13], b: [-10, EL.main + 22, 13.5], up: [0, 1, 0], section: SQUARE, w0: 1.8, w1: 0.8, panels: 10, rc: 0.12, rb: 0.05, color: C.yellow });
  lamps.push([-10.5, EL.main + 22.8, 13.5, LAMP.red]);
  // flare boom off the north-east corner
  const fb = [18, EL.main + 2, -15];
  const ft = [40, EL.main + 30, -35];
  lattice(kit, "paint", { a: fb, b: ft, up: [0, 1, 0], section: TRIANGLE, w0: 3, w1: 1.4, panels: 10, rc: 0.22, rb: 0.09, color: C.offwhite });
  kit.tube("paint", ft, [ft[0], ft[1] + 3, ft[2]], 0.5, C.steel, 12);
  lamps.push([ft[0] + 1, ft[1] - 0.5, ft[2], LAMP.red]);
  for (const [sx, sz] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) lamps.push([sx * 18.3, EL.main + 1.4, sz * 15.3, LAMP.strobe]);
  const helideck = { c: [-24, EL.main + 12.2, 0], r: 9.6 };
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * Math.PI * 2;
    lamps.push([helideck.c[0] + Math.cos(a) * helideck.r, helideck.c[1] + 0.25, helideck.c[2] + Math.sin(a) * helideck.r, LAMP.green]);
  }
  return { geos: kit.build(), lamps, flareTip: [ft[0], ft[1] + 3.2, ft[2]], helideck };
}
