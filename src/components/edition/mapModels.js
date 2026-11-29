import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";

// Real 3D models on the Live Operations map (Azure Maps WebGL layer, drawn by three.js in the map's own GL context):
// offshore platforms with their jacket, decks, derrick, helideck and a burning flare; LNG carriers with their spherical
// tanks; storage tanks; LNG trains; refineries and gas plants; onshore well pads with nodding pumpjacks; ATM kiosks with
// a lit screen; bank branches, the Cash Centre, data centres and the head office tower; hospitals with a rooftop helipad.
// Each stands on its site, grows as the camera pulls back (so the network still reads over all of Qatar) and shows its
// live state: a ring at its foot, and a beam of light while an alarm is on it.

// Which model a site kind gets in each edition (the same kind can mean something else in another edition), and how many
// pixels tall it stays at least on screen.
const MODELS = {
  oilgas: { platform: "rig", carrier: "carrier", storage: "tank", lng: "train", processing: "plant", wells: "wellpad" },
  banking: { atm: "atm", recycler: "recycler", branch: "branch", cashcentre: "vault", datacentre: "datacentre", hq: "tower" },
  healthcare: { hospital: "hospital", satellite: "clinic" },
};
export const modelOf = (edition, kind) => MODELS[edition]?.[kind] ?? null;
const SHOW = {
  rig: { px: 54, minZoom: 0, maxScale: 520 },
  carrier: { px: 20, minZoom: 9, maxScale: 60 },
  tank: { px: 22, minZoom: 9.5, maxScale: 25 },
  train: { px: 24, minZoom: 9.5, maxScale: 10 },
  plant: { px: 40, minZoom: 9, maxScale: 14 },
  wellpad: { px: 24, minZoom: 8.5, maxScale: 100 },
  atm: { px: 34, minZoom: 10.6, maxScale: 230 },
  recycler: { px: 34, minZoom: 10.6, maxScale: 230 },
  branch: { px: 30, minZoom: 10.2, maxScale: 22 },
  vault: { px: 20, minZoom: 10, maxScale: 12 },
  datacentre: { px: 18, minZoom: 10, maxScale: 12 },
  tower: { px: 30, minZoom: 9, maxScale: 8 },
  hospital: { px: 46, minZoom: 9, maxScale: 30 },
  clinic: { px: 32, minZoom: 10, maxScale: 26 },
};
// Models that keep the heading they were drawn with (an ATM faces the street, LNG trains run side by side).
const UPRIGHT = new Set(["atm", "recycler", "train"]);
const STATUS_COLOR = { ok: 0x2ee6a8, critical: 0xff3b5c, major: 0xff7a1a, minor: 0xffb020, warning: 0xffd166, restored: 0x3dff9a };
const ROT_X = new THREE.Matrix4().makeRotationAxis(new THREE.Vector3(1, 0, 0), Math.PI / 2);

const mat = (color, extra = {}) => new THREE.MeshStandardMaterial({ color, roughness: 0.55, metalness: 0.25, ...extra });
const glow = (color, opacity = 1) => new THREE.MeshBasicMaterial({ color, transparent: opacity < 1, opacity, toneMapped: false });

/** Box geometry placed at [x, y, z] (its centre), optionally turned about y. */
function box(w, h, d, x, y, z, ry = 0) {
  const g = new THREE.BoxGeometry(w, h, d);
  if (ry) g.rotateY(ry);
  g.translate(x, y, z);
  return g;
}
/** A cylinder (a leg, a brace, a boom) from point a to point b. */
function beam(a, b, r, sides = 6) {
  const va = new THREE.Vector3(...a);
  const vb = new THREE.Vector3(...b);
  const len = va.distanceTo(vb);
  const g = new THREE.CylinderGeometry(r, r, len, sides, 1, true);
  g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), vb.clone().sub(va).normalize()));
  g.translate((va.x + vb.x) / 2, (va.y + vb.y) / 2, (va.z + vb.z) / 2);
  return g;
}
const merged = (list) => mergeGeometries(list.map((g) => (g.index ? g.toNonIndexed() : g)), false);

// ---------------- the models (metres, y up, x east, z south; standing at y = 0) ----------------

/** An offshore platform: a four-legged jacket out of the sea, three decks of modules, a derrick, a helideck, a crane and a flare boom. */
function rig() {
  const yellow = [];
  const grey = [];
  const white = [];
  const red = [];
  const dark = [];
  const green = [];
  const lit = [];
  // The jacket: battered legs from below the water to the cellar deck, braced in X at three levels.
  const legs = [
    [-16, -12],
    [16, -12],
    [16, 12],
    [-16, 12],
  ];
  for (const [x, z] of legs) yellow.push(beam([x * 1.25, -4, z * 1.25], [x, 22, z], 1.6, 10));
  for (const [y0, y1] of [
    [0, 8],
    [8, 15],
    [15, 22],
  ]) {
    for (let i = 0; i < 4; i++) {
      const [ax, az] = legs[i];
      const [bx, bz] = legs[(i + 1) % 4];
      const f0 = 1 + 0.25 * ((22 - y0) / 26);
      const f1 = 1 + 0.25 * ((22 - y1) / 26);
      yellow.push(beam([ax * f0, y0, az * f0], [bx * f1, y1, bz * f1], 0.45));
      yellow.push(beam([bx * f0, y0, bz * f0], [ax * f1, y1, az * f1], 0.45));
    }
  }
  // Decks and modules.
  grey.push(box(46, 1.6, 34, 0, 23, 0));
  grey.push(box(46, 1.2, 34, 0, 31, 0));
  white.push(box(20, 7, 14, -10, 27, -6));
  white.push(box(14, 6, 12, 12, 27, 8));
  dark.push(box(10, 6, 9, 13, 27, -9));
  white.push(box(18, 8, 16, -11, 36, 6));
  grey.push(box(12, 5, 10, 10, 34.5, -8));
  // Living quarters with lit window bands, and the gas turbine exhausts.
  white.push(box(14, 13, 12, 14, 38.5, 8));
  for (let k = 0; k < 4; k++) lit.push(box(14.2, 0.8, 12.2, 14, 34 + k * 3, 8));
  dark.push(box(2.4, 9, 2.4, 2, 36, -12), box(2.4, 9, 2.4, 6, 36, -12));
  // The derrick: four corner posts tapering to the crown, with cross bars.
  const base = 5;
  const top = 1.2;
  const y0 = 32;
  const y1 = 78;
  for (const [sx, sz] of [
    [-1, -1],
    [1, -1],
    [1, 1],
    [-1, 1],
  ])
    white.push(beam([-6 + sx * base, y0, -2 + sz * base], [-6 + sx * top, y1, -2 + sz * top], 0.35, 5));
  for (let k = 1; k < 8; k++) {
    const y = y0 + ((y1 - y0) * k) / 8;
    const h = base + (top - base) * (k / 8);
    for (const [ax, az, bx, bz] of [
      [-1, -1, 1, -1],
      [1, -1, 1, 1],
      [1, 1, -1, 1],
      [-1, 1, -1, -1],
    ])
      white.push(beam([-6 + ax * h, y, -2 + az * h], [-6 + bx * h, y, -2 + bz * h], 0.22, 4));
  }
  red.push(box(4, 2.4, 4, -6, y1 + 1, -2));
  // The helideck, cantilevered off a corner: dark green with a white H.
  const deck = new THREE.CylinderGeometry(11, 11, 0.8, 8);
  deck.translate(27, 45.5, 13);
  green.push(deck);
  yellow.push(beam([20, 32, 6], [25, 45, 11], 0.5), beam([20, 32, 18], [25, 45, 15], 0.5));
  const ring = new THREE.TorusGeometry(6.2, 0.35, 4, 24);
  ring.rotateX(Math.PI / 2);
  ring.translate(27, 46, 13);
  yellow.push(ring);
  white.push(box(1.1, 0.3, 6.5, 25.6, 46.1, 13), box(1.1, 0.3, 6.5, 28.4, 46.1, 13), box(3.9, 0.3, 1.1, 27, 46.1, 13));
  // A pedestal crane and its lattice boom.
  yellow.push(beam([-20, 32, -14], [-20, 42, -14], 1.2, 10), beam([-20, 42, -14], [-40, 58, -26], 0.7, 4));
  // The flare boom, angled out over the sea from the far corner.
  red.push(beam([-22, 31, 14], [-58, 58, 34], 0.8, 4));
  const parts = [
    [yellow, mat(0xf2b705, { metalness: 0.35, roughness: 0.5 })],
    [grey, mat(0x8d97a3, { metalness: 0.5 })],
    [white, mat(0xe9edf2, { roughness: 0.45 })],
    [red, mat(0xd33a2c)],
    [dark, mat(0x39424e, { metalness: 0.6 })],
    [green, mat(0x1f6a46, { roughness: 0.8 })],
    [lit, glow(0xffd58a)],
  ];
  const group = new THREE.Group();
  for (const [list, m] of parts) if (list.length) group.add(new THREE.Mesh(merged(list), m));
  // The flame: a bright core and a soft glow, flickering.
  const flame = new THREE.Mesh(new THREE.ConeGeometry(2.6, 11, 10), glow(0xffb347));
  flame.position.set(-59, 64, 35);
  flame.rotation.z = 0.5;
  group.add(flame);
  group.userData.flame = flame;
  group.userData.glow = { at: [-59, 64, 35], size: 46, color: 0xff8a2a };
  group.userData.height = 80;
  return group;
}

/** An LNG carrier of the Moss type: a long hull, the bridge aft and four spherical tanks. */
function carrier() {
  const hull = [];
  const red = [];
  const white = [];
  const domes = [];
  hull.push(box(270, 14, 44, 0, 7, 0));
  const bow = new THREE.CylinderGeometry(22, 22, 14, 16, 1, false, 0, Math.PI);
  bow.rotateY(-Math.PI / 2);
  bow.translate(-135, 7, 0);
  hull.push(bow);
  red.push(box(272, 4, 44.4, 0, 1, 0));
  white.push(box(22, 20, 36, 118, 24, 0), box(14, 8, 30, 118, 38, 0));
  for (const x of [-92, -40, 12, 64]) {
    const s = new THREE.SphereGeometry(19, 20, 12, 0, Math.PI * 2, 0, Math.PI / 2);
    s.translate(x, 14, 0);
    domes.push(s);
  }
  const group = new THREE.Group();
  group.add(new THREE.Mesh(merged(hull), mat(0x1d2a3a, { metalness: 0.4 })));
  group.add(new THREE.Mesh(merged(red), mat(0xa1271f)));
  group.add(new THREE.Mesh(merged(white), mat(0xf1f3f5)));
  group.add(new THREE.Mesh(merged(domes), mat(0xf4efe4, { roughness: 0.35, metalness: 0.1 })));
  group.userData.height = 45;
  group.userData.size = 290;
  return group;
}

/** A full-containment storage tank with its domed roof. */
function tank() {
  const wall = new THREE.CylinderGeometry(42, 42, 40, 40);
  wall.translate(0, 20, 0);
  const roof = new THREE.SphereGeometry(44, 40, 10, 0, Math.PI * 2, 0, 0.42);
  roof.translate(0, 23, 0);
  const group = new THREE.Group();
  group.add(new THREE.Mesh(merged([wall, roof]), mat(0xf2f4f7, { roughness: 0.4 })));
  const band = new THREE.CylinderGeometry(42.4, 42.4, 1.6, 40, 1, true);
  band.translate(0, 34, 0);
  group.add(new THREE.Mesh(band, mat(0x2f6fbf)));
  group.userData.height = 50;
  group.userData.size = 90;
  return group;
}

/** An ATM kiosk: the bank's navy body, a gold lit topper and a glowing screen (a recycler has a teal topper). */
function atm(recycler = false) {
  const group = new THREE.Group();
  group.add(new THREE.Mesh(merged([box(1.1, 1.9, 0.85, 0, 0.95, 0), box(1.2, 0.08, 0.95, 0, 0.04, 0)]), mat(0x0b2346, { metalness: 0.55, roughness: 0.35 })));
  group.add(new THREE.Mesh(box(1.12, 0.36, 0.87, 0, 2.08, 0), glow(recycler ? 0x2ee6c8 : 0xf5c451)));
  group.add(new THREE.Mesh(box(0.7, 0.5, 0.03, 0, 1.38, -0.44), glow(0x8fd3ff)));
  group.add(new THREE.Mesh(merged([box(0.5, 0.06, 0.25, 0, 1.0, -0.5), box(0.36, 0.05, 0.04, 0, 0.78, -0.44)]), mat(0x9aa7b6, { metalness: 0.8, roughness: 0.25 })));
  group.userData.height = 2.3;
  return group;
}

/** A bank branch: a glass pavilion under a gold canopy with a lit sign. */
function branch() {
  const group = new THREE.Group();
  group.add(new THREE.Mesh(box(24, 7, 16, 0, 3.5, 0), mat(0x6fb3e8, { transparent: true, opacity: 0.55, roughness: 0.08, metalness: 0.6 })));
  group.add(new THREE.Mesh(box(28, 1, 20, 0, 7.5, 0), mat(0xc9a24d, { metalness: 0.7, roughness: 0.3 })));
  group.add(new THREE.Mesh(box(14, 1.6, 0.4, 0, 9, -9.8), glow(0xffe08a)));
  group.userData.height = 10;
  group.userData.size = 28;
  return group;
}

/** A hospital: a white tower over a podium, glass bands and a rooftop helipad. */
function hospital(small = false) {
  const s = small ? 0.55 : 1;
  const group = new THREE.Group();
  const white = [box(70 * s, 14 * s, 50 * s, 0, 7 * s, 0), box(40 * s, 46 * s, 30 * s, -6 * s, 37 * s, 0)];
  group.add(new THREE.Mesh(merged(white), mat(0xf4f7fa, { roughness: 0.5 })));
  const bands = [];
  for (let k = 0; k < 6; k++) bands.push(box(40.4 * s, 2 * s, 30.4 * s, -6 * s, (18 + k * 6.5) * s, 0));
  group.add(new THREE.Mesh(merged(bands), mat(0x5aa9e6, { roughness: 0.1, metalness: 0.6 })));
  const pad = new THREE.CylinderGeometry(11 * s, 11 * s, 1 * s, 24);
  pad.translate(-6 * s, 60.5 * s, 0);
  group.add(new THREE.Mesh(pad, mat(0x2d3640)));
  group.add(new THREE.Mesh(merged([box(1.4 * s, 0.4 * s, 9 * s, -9.6 * s, 61.2 * s, 0), box(1.4 * s, 0.4 * s, 9 * s, -2.4 * s, 61.2 * s, 0), box(6 * s, 0.4 * s, 1.4 * s, -6 * s, 61.2 * s, 0)]), glow(0xffffff)));
  group.userData.height = 62 * s;
  group.userData.size = 70 * s;
  return group;
}

/** A tall burning flare stack at [x, z]: the stack, its red and white bands, and the flame (the layer flickers it). */
function flareStack(group, x, z, h, r = 1.1) {
  const bands = [[], []];
  for (let k = 0; k < 6; k++) bands[k % 2].push(beam([x, (h * k) / 6, z], [x, (h * (k + 1)) / 6, z], r, 8));
  group.add(new THREE.Mesh(merged(bands[0]), mat(0xc8372d)), new THREE.Mesh(merged(bands[1]), mat(0xeef1f4)));
  const flame = new THREE.Mesh(new THREE.ConeGeometry(r * 2.4, r * 9, 10), glow(0xffb347));
  flame.position.set(x, h + r * 4.5, z);
  group.add(flame);
  group.userData.flame = flame;
  group.userData.glow = { at: [x, h + r * 5, z], size: r * 34, color: 0xff8a2a };
}

/** A column (a tower of a process plant) with platforms every few metres. */
function column(white, steel, x, z, r, h) {
  const c = new THREE.CylinderGeometry(r, r, h, 16);
  c.translate(x, h / 2, z);
  white.push(c);
  const cap = new THREE.SphereGeometry(r, 16, 6, 0, Math.PI * 2, 0, Math.PI / 2);
  cap.translate(x, h, z);
  white.push(cap);
  for (let y = 9; y < h - 2; y += 9) {
    const p = new THREE.TorusGeometry(r + 0.7, 0.28, 4, 18);
    p.rotateX(Math.PI / 2);
    p.translate(x, y, z);
    steel.push(p);
  }
}

/** A pipe rack along x from x0 to x1 at z, two levels high, with its bents every 15 m. */
function pipeRack(steel, x0, x1, z, w, h) {
  for (let x = x0; x <= x1; x += 15) steel.push(beam([x, 0, z - w / 2], [x, h, z - w / 2], 0.45, 4), beam([x, 0, z + w / 2], [x, h, z + w / 2], 0.45, 4));
  steel.push(box(x1 - x0 + 4, 0.7, w + 1, (x0 + x1) / 2, h * 0.55, z), box(x1 - x0 + 4, 0.7, w + 1, (x0 + x1) / 2, h, z));
}

/** An LNG train: the main cryogenic heat exchanger, the fractionation columns, the pipe rack under its air coolers, the refrigerant compressor house with its gas turbines' stacks, and the drums. */
function train() {
  const steel = [];
  const white = [];
  const fans = [];
  const house = [];
  const stacks = [];
  pipeRack(steel, -90, 90, 0, 16, 16);
  const coolers = box(186, 2.4, 19, 0, 18.4, 0);
  for (let x = -84; x <= 84; x += 12)
    for (const z of [-4.6, 4.6]) {
      const f = new THREE.CylinderGeometry(3.5, 3.5, 0.5, 14);
      f.translate(x, 19.8, z);
      fans.push(f);
    }
  column(white, steel, -52, -27, 4.2, 54);
  column(white, steel, -30, -27, 2.7, 44);
  column(white, steel, -18, -27, 2.3, 38);
  column(white, steel, -7, -27, 2, 31);
  house.push(box(46, 15, 21, 50, 7.5, -28), box(11, 11, 17, 22, 17.5, -28));
  for (const x of [60, 71]) {
    const s = new THREE.CylinderGeometry(2.2, 2.5, 28, 14);
    s.translate(x, 29, -28);
    stacks.push(s);
  }
  for (const x of [-45, -15, 15, 45]) {
    const d = new THREE.CylinderGeometry(3, 3, 16, 16);
    d.rotateZ(Math.PI / 2);
    d.translate(x, 4.2, 25);
    white.push(d);
  }
  const group = new THREE.Group();
  group.add(new THREE.Mesh(merged(steel), mat(0x7d8894, { metalness: 0.55 })));
  group.add(new THREE.Mesh(coolers, mat(0x55636f, { metalness: 0.45 })));
  group.add(new THREE.Mesh(merged(fans), mat(0x232b33, { metalness: 0.6 })));
  group.add(new THREE.Mesh(merged(white), mat(0xeef1f4, { roughness: 0.4 })));
  group.add(new THREE.Mesh(merged(house), mat(0xcfd8e3, { roughness: 0.6 })));
  group.add(new THREE.Mesh(box(46.4, 1.6, 21.4, 50, 12.4, -28), mat(0x2f6fbf)));
  group.add(new THREE.Mesh(merged(stacks), mat(0x3a424c, { metalness: 0.6 })));
  group.userData.height = 58;
  group.userData.size = 190;
  return group;
}

/** A refinery or gas plant: distillation columns, Horton spheres on their legs, a fired heater with its stacks, floating-roof tanks and a burning flare. */
function plant() {
  const steel = [];
  const white = [];
  const spheres = [];
  const dark = [];
  const heater = [];
  column(white, steel, -34, -30, 3.8, 64);
  column(white, steel, -20, -30, 3, 50);
  column(white, steel, -8, -30, 2.4, 36);
  column(white, steel, 3, -30, 2.2, 28);
  pipeRack(steel, -60, 60, -12, 10, 12);
  for (const x of [-42, -20, 2]) {
    const s = new THREE.SphereGeometry(9, 22, 14);
    s.translate(x, 12, 20);
    spheres.push(s);
    for (let k = 0; k < 6; k++) {
      const a = (k / 6) * Math.PI * 2;
      steel.push(beam([x + Math.cos(a) * 8.2, 0, 20 + Math.sin(a) * 8.2], [x + Math.cos(a) * 8.6, 11, 20 + Math.sin(a) * 8.6], 0.5, 5));
    }
  }
  heater.push(box(26, 17, 13, 40, 8.5, -30));
  for (const x of [34, 46]) dark.push(beam([x, 17, -30], [x, 50, -30], 1.7, 10));
  for (const x of [34, 64]) {
    const t = new THREE.CylinderGeometry(15, 15, 15, 32);
    t.translate(x, 7.5, 24);
    white.push(t);
  }
  const group = new THREE.Group();
  group.add(new THREE.Mesh(merged(steel), mat(0x7d8894, { metalness: 0.55 })));
  group.add(new THREE.Mesh(merged(white), mat(0xeef1f4, { roughness: 0.4 })));
  group.add(new THREE.Mesh(merged(spheres), mat(0xf4f1ea, { roughness: 0.3, metalness: 0.15 })));
  group.add(new THREE.Mesh(merged(heater), mat(0xa9b2bc, { metalness: 0.4 })));
  group.add(new THREE.Mesh(merged(dark), mat(0x3a424c, { metalness: 0.6 })));
  flareStack(group, -74, 2, 80, 1.3);
  group.userData.height = 86;
  group.userData.size = 170;
  return group;
}

/** A pumpjack (a nodding donkey) at [x, z]: its walking beam, named "nod", rocks about the top of the Samson post. */
function pumpjack(x0, z0, ry) {
  const g = new THREE.Group();
  g.position.set(x0, 0, z0);
  g.rotation.y = ry;
  g.add(new THREE.Mesh(merged([box(11, 0.6, 2.4, 0, 0.3, 0), box(1.8, 1.8, 1.5, -3.8, 1.5, 0)]), mat(0x4a5360, { metalness: 0.5 })));
  g.add(new THREE.Mesh(merged([beam([-1.3, 0.6, -1.1], [0, 6.4, 0], 0.2, 5), beam([-1.3, 0.6, 1.1], [0, 6.4, 0], 0.2, 5), beam([1.5, 0.6, 0], [0, 6.4, 0], 0.2, 5)]), mat(0x3f4a57, { metalness: 0.5 })));
  const nod = new THREE.Group();
  nod.name = "nod";
  nod.position.set(0, 6.6, 0);
  nod.add(new THREE.Mesh(merged([box(10, 0.75, 0.65, 0.7, 0, 0), box(0.9, 3.2, 1.1, 5.9, -0.9, 0), box(2, 2.4, 1.5, -4.2, -1.4, 0)]), mat(0xf2a33a, { metalness: 0.3 })));
  nod.add(new THREE.Mesh(box(0.1, 4.6, 0.1, 6.3, -4.6, 0), mat(0x1f2328)));
  g.add(nod);
  g.add(new THREE.Mesh(merged([box(0.55, 1.5, 0.55, 6.3, 0.75, 0), box(1.2, 0.38, 0.38, 6.3, 1.2, 0)]), mat(0xc0392b)));
  return g;
}

/** Onshore wells and gathering: a compact gravel pad with two big pumpjacks, a separator, two tanks and a small flare. */
function wellpad() {
  const group = new THREE.Group();
  group.add(new THREE.Mesh(box(46, 0.4, 32, 0, 0.2, 0), mat(0xcdb48a, { roughness: 0.95, metalness: 0 })));
  const jacks = [pumpjack(-11, -6, 0.3), pumpjack(5, 8, -0.4)];
  for (const j of jacks) j.scale.setScalar(1.5);
  group.add(...jacks);
  const sep = new THREE.CylinderGeometry(1.4, 1.4, 9, 14);
  sep.rotateZ(Math.PI / 2);
  sep.translate(10, 2, -9);
  const tanks = [sep];
  for (const z of [-1, 8]) {
    const t = new THREE.CylinderGeometry(3.2, 3.2, 5.5, 20);
    t.translate(18, 2.95, z);
    tanks.push(t);
  }
  group.add(new THREE.Mesh(merged(tanks), mat(0xe8e4da, { roughness: 0.5 })));
  flareStack(group, -19, 11, 16, 0.5);
  group.userData.height = 18;
  group.userData.size = 46;
  return group;
}

/** The Cash Centre: a fortified vault building with a gold band behind its perimeter wall, the loading bay and the cash-in-transit vans. */
function vault() {
  const group = new THREE.Group();
  group.add(new THREE.Mesh(merged([box(104, 3.4, 1.2, 0, 1.7, -29), box(104, 3.4, 1.2, 0, 1.7, 29), box(1.2, 3.4, 58, -52, 1.7, 0), box(1.2, 3.4, 58, 52, 1.7, 0)]), mat(0xd9d2c3, { roughness: 0.9, metalness: 0 })));
  group.add(new THREE.Mesh(merged([box(64, 12, 34, 0, 6, 6), box(32, 0.8, 13, 0, 6.6, -18)]), mat(0xbdb6a8, { roughness: 0.85, metalness: 0.05 })));
  group.add(new THREE.Mesh(box(64.4, 1.5, 34.4, 0, 10.6, 6), mat(0xc9a24d, { metalness: 0.75, roughness: 0.3 })));
  group.add(new THREE.Mesh(merged([-10, 0, 10].map((x) => box(6.6, 2.9, 2.5, x, 1.6, -18))), mat(0xf4f6f8, { roughness: 0.4 })));
  group.add(new THREE.Mesh(merged([-10, 0, 10].map((x) => box(6.7, 0.5, 2.6, x, 1.9, -18))), mat(0x123a75)));
  group.add(new THREE.Mesh(merged([box(8, 2.4, 6, -18, 13.2, 10), box(8, 2.4, 6, 18, 13.2, 10)]), mat(0x8d97a3, { metalness: 0.5 })));
  group.add(new THREE.Mesh(merged([[-51, -28], [51, -28], [-51, 28], [51, 28]].map(([x, z]) => box(1.6, 0.8, 1.6, x, 4, z))), glow(0xfff2c0)));
  group.userData.height = 15;
  group.userData.size = 104;
  return group;
}

/** A data centre: a long dark hall with glowing bands, chillers on the roof and generator containers in the yard. */
function datacentre() {
  const group = new THREE.Group();
  group.add(new THREE.Mesh(box(86, 12, 34, 0, 6, 0), mat(0x2c3440, { metalness: 0.45, roughness: 0.4 })));
  group.add(new THREE.Mesh(merged([box(86.4, 0.6, 34.4, 0, 4, 0), box(86.4, 0.6, 34.4, 0, 8.4, 0)]), glow(0x38bdf8)));
  const chillers = [];
  const fans = [];
  for (let x = -36; x <= 36; x += 12)
    for (const z of [-8, 8]) {
      chillers.push(box(8, 2.4, 6, x, 13.2, z));
      const f = new THREE.CylinderGeometry(1.7, 1.7, 0.3, 12);
      f.translate(x, 14.5, z);
      fans.push(f);
    }
  group.add(new THREE.Mesh(merged(chillers), mat(0x9aa3ad, { metalness: 0.5 })));
  group.add(new THREE.Mesh(merged(fans), mat(0x1c232b)));
  group.add(new THREE.Mesh(merged([-30, -18, -6, 6, 18, 30].map((x) => box(10, 3, 3.2, x, 1.5, 25))), mat(0xe5e7ea, { roughness: 0.5 })));
  group.userData.height = 15;
  group.userData.size = 92;
  return group;
}

/** The head office: a West Bay tower of blue glass with lit floors and a gold crown, on its podium. */
function tower() {
  const group = new THREE.Group();
  group.add(new THREE.Mesh(box(56, 12, 44, 0, 6, 0), mat(0xe8e3d8, { roughness: 0.7 })));
  const shaft = new THREE.CylinderGeometry(15, 18, 150, 8);
  shaft.translate(0, 87, 0);
  group.add(new THREE.Mesh(shaft, mat(0x3f7fb5, { metalness: 0.75, roughness: 0.12 })));
  const floors = [];
  for (let y = 18; y < 160; y += 6) {
    const r = 18 - (3 * (y - 12)) / 150 + 0.12;
    const f = new THREE.CylinderGeometry(r, r, 0.5, 8, 1, true);
    f.translate(0, y, 0);
    floors.push(f);
  }
  group.add(new THREE.Mesh(merged(floors), glow(0xffe2a8, 0.55)));
  const crown = new THREE.CylinderGeometry(3, 15, 24, 8);
  crown.translate(0, 174, 0);
  group.add(new THREE.Mesh(merged([crown, beam([0, 186, 0], [0, 204, 0], 0.6, 6)]), mat(0xc9a24d, { metalness: 0.8, roughness: 0.25 })));
  const light = new THREE.SphereGeometry(1.2, 10, 8);
  light.translate(0, 205, 0);
  group.add(new THREE.Mesh(light, glow(0xff3b3b)));
  group.userData.height = 205;
  group.userData.size = 56;
  return group;
}

const BUILD = {
  rig,
  carrier,
  tank,
  train,
  plant,
  wellpad,
  atm: () => atm(false),
  recycler: () => atm(true),
  branch,
  vault,
  datacentre,
  tower,
  hospital: () => hospital(false),
  clinic: () => hospital(true),
};

/** A soft round glow (the flare's halo, the alarm beacons), drawn once. */
function glowTexture() {
  const c = document.createElement("canvas");
  c.width = c.height = 128;
  const g = c.getContext("2d");
  const r = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  r.addColorStop(0, "rgba(255,255,255,1)");
  r.addColorStop(0.25, "rgba(255,255,255,0.55)");
  r.addColorStop(1, "rgba(255,255,255,0)");
  g.fillStyle = r;
  g.fillRect(0, 0, 128, 128);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/**
 * The map's model layer. `setSites(sites)` places a model on every site whose kind has one; `setStatus(status)` (site id →
 * { state, severity }) colours the rings and lights the beams of the sites in alarm. Returns null when the browser
 * cannot draw them (no WebGL 2).
 */
export function createModelLayer(atlas, map) {
  const scene = new THREE.Scene();
  const camera = new THREE.Camera();
  const hemi = new THREE.HemisphereLight(0xe6f0ff, 0x1d2836, 1.7);
  const sun = new THREE.DirectionalLight(0xfff1dc, 2.4);
  sun.position.set(-0.5, 1, -0.35);
  scene.add(hemi, sun, sun.target);
  const ringGeometry = new THREE.RingGeometry(0.9, 1, 64);
  ringGeometry.rotateX(-Math.PI / 2);
  const beamGeometry = new THREE.CylinderGeometry(0.06, 0.06, 1, 12, 1, true);
  beamGeometry.translate(0, 0.5, 0);
  const halo = glowTexture();
  const templates = {};
  let renderer = null;
  let instances = [];
  let sites = [];
  let edition = null;
  let status = {};
  const point = (lon, lat) => atlas.data.MercatorPoint.fromPosition([lon, lat, 0]);

  const place = () => {
    for (const inst of instances) scene.remove(inst.group);
    instances = [];
    for (const s of sites) {
      const type = modelOf(edition, s.kind);
      if (!type) continue;
      templates[type] ??= BUILD[type]();
      const model = templates[type].clone();
      const group = new THREE.Group();
      group.add(model);
      // The heading of a ship or a platform: seeded by the site, so it stays the same.
      let h = 0;
      for (const ch of String(s.id)) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
      model.rotation.y = UPRIGHT.has(type) ? 0 : ((h % 360) * Math.PI) / 180;
      const height = templates[type].userData.height;
      const size = templates[type].userData.size ?? height;
      // A quiet footprint ring when all is well; only an alarm's ring pulses out. A carrier's runs along half its length.
      const ringR = size * (type === "carrier" ? 0.5 : 0.62);
      const ring = new THREE.Mesh(ringGeometry, new THREE.MeshBasicMaterial({ color: STATUS_COLOR.ok, transparent: true, opacity: 0.4, depthWrite: false, toneMapped: false }));
      ring.scale.setScalar(ringR);
      ring.position.y = type === "rig" ? 0.5 : 0.15;
      group.add(ring);
      const shaft = new THREE.Mesh(beamGeometry, new THREE.MeshBasicMaterial({ color: STATUS_COLOR.critical, transparent: true, opacity: 0.4, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false }));
      shaft.scale.set(size * 0.35, height * 4, size * 0.35);
      shaft.visible = false;
      group.add(shaft);
      let flame = null;
      let flare = null;
      if (templates[type].userData.flame) {
        flame = model.children.find((c) => c.geometry?.type === "ConeGeometry") ?? null;
        const g = templates[type].userData.glow;
        flare = new THREE.Sprite(new THREE.SpriteMaterial({ map: halo, color: g.color, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false }));
        flare.scale.setScalar(g.size);
        flare.position.set(...g.at);
        model.add(flare);
      }
      group.traverse((o) => (o.frustumCulled = false));
      scene.add(group);
      const nods = [];
      model.traverse((o) => o.name === "nod" && nods.push(o));
      instances.push({ id: s.id, type, group, ring, ringR, shaft, flame, flare, flareSize: templates[type].userData.glow?.size ?? 0, nods, height, size, merc: point(s.lon, s.lat), phase: (h % 1000) / 1000 });
    }
    paint();
  };
  const paint = () => {
    for (const inst of instances) {
      const st = status[inst.id];
      const color = st?.state === "alarm" ? STATUS_COLOR[st.severity] ?? STATUS_COLOR.major : st?.state === "restored" ? STATUS_COLOR.restored : STATUS_COLOR.ok;
      inst.ring.material.color.setHex(color);
      inst.shaft.visible = st?.state === "alarm";
      inst.shaft.material.color.setHex(color);
      inst.alarm = st?.state === "alarm";
    }
  };

  const layerRenderer = {
    renderingMode: "3d",
    onAdd(_map, gl) {
      if (typeof WebGL2RenderingContext === "undefined" || !(gl instanceof WebGL2RenderingContext)) return;
      renderer = new THREE.WebGLRenderer({ canvas: map.getCanvas(), context: gl, antialias: true });
      renderer.autoClear = false;
    },
    render(_gl, matrix) {
      if (!renderer || !instances.length) return;
      const cam = map.getCamera();
      const [lon0, lat0] = cam.center;
      const m0 = point(lon0, lat0);
      const s = atlas.data.MercatorPoint.meterInMercatorUnits(lat0);
      camera.projectionMatrix = new THREE.Matrix4().fromArray(matrix).multiply(new THREE.Matrix4().makeTranslation(m0[0], m0[1], m0[2]).scale(new THREE.Vector3(s, -s, s)).multiply(ROT_X));
      // Metres a screen pixel spans here (measured on the map, so it holds for any tile size).
      const [p0, p1] = map.positionsToPixels([
        [lon0, lat0],
        [lon0 + 0.01, lat0],
      ]);
      const mpp = (0.01 * 111_320 * Math.cos((lat0 * Math.PI) / 180)) / Math.max(1e-6, Math.hypot(p1[0] - p0[0], p1[1] - p0[1]));
      const t = performance.now() / 1000;
      for (const inst of instances) {
        const show = SHOW[inst.type];
        inst.group.visible = cam.zoom >= show.minZoom;
        if (!inst.group.visible) continue;
        inst.group.position.set((inst.merc[0] - m0[0]) / s, 0, (inst.merc[1] - m0[1]) / s);
        inst.group.scale.setScalar(THREE.MathUtils.clamp((show.px * mpp) / inst.height, 1, show.maxScale));
        // A flare burns harder while its site is in alarm (the blowdown after a shutdown); a pumpjack stops.
        const surge = inst.alarm ? 1.7 : 1;
        if (inst.flame) inst.flame.scale.set(surge, surge * (0.85 + 0.3 * Math.abs(Math.sin(t * 7 + inst.phase * 9))), surge);
        if (inst.flare) {
          inst.flare.material.opacity = 0.75 + 0.25 * Math.sin(t * 5 + inst.phase * 7);
          inst.flare.scale.setScalar(inst.flareSize * (inst.alarm ? 1.6 : 1));
        }
        for (let i = 0; i < inst.nods.length; i++) if (!inst.alarm) inst.nods[i].rotation.z = 0.24 * Math.sin(t * 1.5 + inst.phase * 6 + i * 1.9);
        const pulse = (t * 0.6 + inst.phase) % 1;
        if (inst.alarm) {
          inst.ring.scale.setScalar(inst.ringR * (1 + pulse * 1.3));
          inst.ring.material.opacity = 0.95 * (1 - pulse);
          inst.shaft.material.opacity = 0.28 + 0.2 * Math.sin(t * 4);
        } else {
          inst.ring.scale.setScalar(inst.ringR);
          inst.ring.material.opacity = 0.4;
        }
      }
      renderer.resetState();
      renderer.render(scene, camera);
      map.triggerRepaint();
    },
    onRemove() {
      for (const tpl of Object.values(templates)) tpl.traverse((o) => (o.geometry?.dispose(), o.material?.dispose?.()));
      ringGeometry.dispose();
      beamGeometry.dispose();
      halo.dispose();
      renderer?.dispose();
      renderer = null;
    },
  };
  const layer = new atlas.layer.WebGLLayer("it-models", { renderer: layerRenderer });
  return {
    layer,
    setSites(list, editionId) {
      sites = list ?? [];
      edition = editionId ?? null;
      place();
    },
    setStatus(next) {
      status = next ?? {};
      paint();
    },
  };
}
