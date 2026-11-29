// Where everything is (metres). The ATM stands at the origin facing +z: the front of its safe door at z = 0, the floor at
// y = 0. The pod (the bank's branded niche in the mall) wraps round it; a second machine, a recycler, stands to its right.

export const ATM = {
  W: 0.7, // outer width
  D: 0.78, // depth, front of the safe door to the back panel
  H: 1.52, // top of the cabinet (the topper sits on it)
  side: 0.022, // side panel thickness
  inner: 0.328, // half width between the side panels
};

// The side silhouette (z, y), front profile from the safe door up to the privacy wings.
export const PROFILE = {
  doorTop: 0.785,
  chamferZ: 0.135,
  chamferY: 0.855,
  bandTop: 1.0,
  lipZ: 0.315,
  lipY0: 1.04,
  lipY1: 1.072,
  shelfBackZ: 0.155,
  shelfBackY: 1.118,
  upperTop: 1.2,
  wingZ: 0.255,
};

// The shelf the PIN pad sits on slopes up towards the machine by 16°.
export const SHELF_TILT = Math.atan2(PROFILE.shelfBackY - PROFILE.lipY1, PROFILE.lipZ - PROFILE.shelfBackZ);
export const SHELF_CENTRE = [0, (PROFILE.lipY1 + PROFILE.shelfBackY) / 2, (PROFILE.lipZ + PROFILE.shelfBackZ) / 2];

// The screen is tilted back by about 11° in its black glass surround.
export const SCREEN = { y0: 1.205, y1: 1.478, z0: 0.155, z1: 0.1, w: 0.4, h: 0.25 };
export const SCREEN_TILT = -Math.atan2(SCREEN.z0 - SCREEN.z1, SCREEN.y1 - SCREEN.y0);
export const SCREEN_CENTRE = [0, (SCREEN.y0 + SCREEN.y1) / 2, (SCREEN.z0 + SCREEN.z1) / 2];

// Slots and readers on the fascia.
export const SLOT = {
  card: [0.212, 1.159, PROFILE.shelfBackZ],
  contactless: [-0.212, 1.159, PROFILE.shelfBackZ],
  cash: [0, 0.935, PROFILE.chamferZ],
  deposit: [-0.198, 0.935, PROFILE.chamferZ],
  receipt: [0.218, 0.935, PROFILE.chamferZ],
  dome: [0, 1.515, 0.2],
};

export const TOPPER = { c: [0, 1.638, 0.075], s: [0.7, 0.236, 0.37] };

// The safe (lower cabinet) and the cassettes inside it.
export const SAFE = { x: 0.328, y0: 0.075, y1: 0.785, z0: -0.765, z1: 0, wall: 0.04 };
export const CASSETTE = { w: 0.118, h: 0.4, d: 0.34, y0: 0.115, z: -0.25, xs: [-0.195, -0.065, 0.065, 0.195], values: [500, 200, 100, 50] };

// The second machine (a cash recycler) beside the main ATM, and the pod.
export const NEIGHBOUR_X = 1.16;
export const POD = { x0: -1.2, x1: 2.06, back: -0.95, front: 0.66, height: 2.62, fin: 0.12, wallDepth: 0.2, canopy: 0.24 };
export const PLANT = [-2.15, 0, 0.75];

/**
 * Each asset's box ({ c: centre, s: size }): the selection frame, and what a click on the merged meshes picks.
 * Internal modules are inside the cabinet: the X-ray shows them.
 */
export const BOXES = {
  "card-reader": { c: [0.212, 1.159, 0.06], s: [0.11, 0.07, 0.25] },
  "anti-skimming": { c: [0.212, 1.159, 0.185], s: [0.13, 0.085, 0.05] },
  "pin-pad": { c: [0, 1.11, 0.235], s: [0.16, 0.07, 0.17] },
  touchscreen: { c: [0, 1.342, 0.125], s: [0.46, 0.3, 0.06] },
  contactless: { c: [-0.212, 1.159, 0.165], s: [0.1, 0.075, 0.03] },
  presenter: { c: [0, 0.935, 0.08], s: [0.26, 0.07, 0.16] },
  camera: { c: [0, 1.5, 0.2], s: [0.08, 0.05, 0.08] },
  dispenser: { c: [0, 0.59, -0.25], s: [0.56, 0.08, 0.36] },
  cassettes: { c: [0, 0.32, -0.25], s: [0.52, 0.41, 0.35] },
  validator: { c: [-0.198, 0.9, -0.05], s: [0.15, 0.08, 0.2] },
  "deposit-cassette": { c: [-0.16, 0.36, -0.6], s: [0.25, 0.42, 0.24] },
  "reject-bin": { c: [0.17, 0.66, -0.6], s: [0.22, 0.13, 0.24] },
  transport: { c: [0.02, 0.76, -0.06], s: [0.24, 0.36, 0.08] },
  safe: { c: [0, 0.43, -0.38], s: [0.7, 0.72, 0.78] },
  "receipt-printer": { c: [0.218, 0.95, -0.1], s: [0.12, 0.12, 0.3] },
  network: { c: [-0.2, 1.47, -0.6], s: [0.15, 0.07, 0.12] },
  ups: { c: [-0.19, 0.92, -0.56], s: [0.22, 0.17, 0.3] },
  "pc-core": { c: [-0.12, 1.32, -0.55], s: [0.3, 0.26, 0.3] },
  climate: { c: [-0.305, 1.12, -0.26], s: [0.04, 0.06, 0.06] },
};

export const anchorOf = (id, lift = 0.035) => {
  const b = BOXES[id];
  return [b.c[0], +(b.c[1] + b.s[1] / 2 + lift).toFixed(3), b.c[2]];
};
