// A generic frontal face: 68 landmarks in the classic iBUG layout, in a 0..1 box, and the lines between them. The
// scanner triangulates it once and draws those triangles over the landmarks it detects in the camera.

const round = (n) => Math.round(n * 1000) / 1000;
const ring = (cx, cy, rx, ry, n, start = Math.PI) => Array.from({ length: n }, (_, k) => [round(cx + rx * Math.cos(start + (2 * Math.PI * k) / n)), round(cy + ry * Math.sin(start + (2 * Math.PI * k) / n))]);

const jaw = Array.from({ length: 17 }, (_, k) => [round(0.5 - 0.41 * Math.cos((Math.PI * k) / 16)), round(0.4 + 0.5 * Math.sin((Math.PI * k) / 16))]);
const browLeft = [[0.17, 0.315], [0.225, 0.272], [0.29, 0.258], [0.355, 0.266], [0.415, 0.29]];
const browRight = browLeft.map(([x, y]) => [round(1 - x), y]).reverse();
const noseBridge = [[0.5, 0.36], [0.5, 0.43], [0.5, 0.5], [0.5, 0.565]];
const noseBase = [[0.43, 0.6], [0.465, 0.615], [0.5, 0.625], [0.535, 0.615], [0.57, 0.6]];
const eye = (cx, side) => [[-0.075, 0], [-0.035, -0.024], [0.015, -0.024], [0.055, 0], [0.015, 0.018], [-0.035, 0.018]].map(([dx, dy]) => [round(cx + side * dx), round(0.4 + dy)]);
const eyeLeft = eye(0.335, 1);
const eyeRight = eye(0.665, -1);
const mouthOuter = ring(0.5, 0.735, 0.125, 0.05, 12);
const mouthInner = ring(0.5, 0.735, 0.075, 0.018, 8);

export const FACE_POINTS = [...jaw, ...browLeft, ...browRight, ...noseBridge, ...noseBase, ...eyeLeft, ...eyeRight, ...mouthOuter, ...mouthInner];

const chain = (from, n, closed = false) => [...Array.from({ length: n - 1 }, (_, i) => [from + i, from + i + 1]), ...(closed ? [[from + n - 1, from]] : [])];
// Indices: jaw 0-16, brows 17-26, nose bridge 27-30, nose base 31-35, eyes 36-47, mouth 48-59 (outer) and 60-67 (inner).
export const FACE_LINES = [
  ...chain(0, 17),
  ...chain(17, 5),
  ...chain(22, 5),
  ...chain(27, 4),
  ...chain(31, 5),
  ...chain(36, 6, true),
  ...chain(42, 6, true),
  ...chain(48, 12, true),
  ...chain(60, 8, true),
  [30, 33], [27, 21], [27, 22], [21, 39], [22, 42], [17, 36], [26, 45], [0, 17], [16, 26], [0, 36], [16, 45],
  [1, 36], [15, 45], [2, 31], [14, 35], [3, 48], [13, 54], [5, 48], [11, 54], [8, 57], [31, 48], [35, 54], [33, 51],
  [39, 28], [42, 28], [40, 29], [47, 29], [41, 31], [46, 35], [7, 58], [9, 56], [6, 59], [10, 55],
];

const random = (seed) => {
  let s = seed;
  return () => (s = (s * 1103515245 + 12345) % 2147483648) / 2147483648;
};

/** A deterministic "face signature" (heights 0.15..1) for the match bars; `noise` makes the passport's differ slightly. */
export function signature(count, seed, noise = 0) {
  const next = random(seed);
  const jitter = random(seed * 7 + 3);
  return Array.from({ length: count }, () => Math.min(1, Math.max(0.15, 0.18 + 0.8 * next() + (jitter() - 0.5) * noise)));
}
