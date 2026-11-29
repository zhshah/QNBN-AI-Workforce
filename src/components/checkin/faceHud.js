// The scanner's overlay on the live camera, drawn on a canvas every frame: corner brackets that lock onto the face, a
// triangulated wireframe over its 68 landmarks and forehead, a sweeping scan line, and labelled features with readings.
import { FACE_POINTS } from "./faceMesh.js";

const sub = (a, b) => [a[0] - b[0], a[1] - b[1]];
const mid = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
const len = (a) => Math.hypot(a[0], a[1]);
const dist = (a, b) => len(sub(a, b));
const centroid = (pts) => pts.reduce((s, p) => [s[0] + p[0] / pts.length, s[1] + p[1] / pts.length], [0, 0]);
const range = (from, to) => Array.from({ length: to - from + 1 }, (_, i) => from + i);
const FOREHEAD = [
  [17, 0.12],
  [18, 0.2],
  [19, 0.26],
  [null, 0.3],
  [24, 0.26],
  [25, 0.2],
  [26, 0.12],
];

/** The 68 landmarks and seven points on the forehead above the brows, so the mesh covers the whole face. */
export function withForehead(p) {
  const top = mid(p[21], p[22]);
  const axis = sub(top, p[8]);
  const up = [axis[0] / len(axis), axis[1] / len(axis)];
  const height = len(axis);
  return [...p, ...FOREHEAD.map(([i, k]) => {
    const from = i == null ? top : p[i];
    return [from[0] + up[0] * height * k, from[1] + up[1] * height * k];
  })];
}

/** Delaunay triangles (Bowyer-Watson) of a small point set, as index triples. */
function delaunay(points) {
  const n = points.length;
  const all = [...points, [-10, -10], [10, -10], [0.5, 20]];
  let triangles = [[n, n + 1, n + 2]];
  const circle = ([a, b, c]) => {
    const [ax, ay] = all[a];
    const [bx, by] = all[b];
    const [cx, cy] = all[c];
    const d = 2 * (ax * (by - cy) + bx * (cy - ay) + cx * (ay - by));
    const ux = ((ax * ax + ay * ay) * (by - cy) + (bx * bx + by * by) * (cy - ay) + (cx * cx + cy * cy) * (ay - by)) / d;
    const uy = ((ax * ax + ay * ay) * (cx - bx) + (bx * bx + by * by) * (ax - cx) + (cx * cx + cy * cy) * (bx - ax)) / d;
    return [ux, uy, (ax - ux) ** 2 + (ay - uy) ** 2];
  };
  for (let i = 0; i < n; i++) {
    const [x, y] = all[i];
    const bad = triangles.filter((t) => {
      const [ux, uy, r2] = circle(t);
      return (x - ux) ** 2 + (y - uy) ** 2 < r2;
    });
    const edges = new Map();
    for (const [a, b, c] of bad) {
      for (const [p, q] of [[a, b], [b, c], [c, a]]) {
        const key = p < q ? `${p}-${q}` : `${q}-${p}`;
        edges.set(key, edges.has(key) ? null : [p, q]);
      }
    }
    triangles = triangles.filter((t) => !bad.includes(t));
    for (const edge of edges.values()) if (edge) triangles.push([edge[0], edge[1], i]);
  }
  return triangles.filter((t) => t.every((v) => v < n));
}

// The triangles of a generic frontal face, reused on the real landmarks (the mesh keeps its shape from frame to frame).
const TRIANGLES = delaunay(withForehead(FACE_POINTS));
const EDGES = [...new Set(TRIANGLES.flatMap(([a, b, c]) => [[a, b], [b, c], [c, a]].map(([p, q]) => (p < q ? `${p}-${q}` : `${q}-${p}`))))].map((k) => k.split("-").map(Number));
const CONTOURS = [range(0, 16), range(17, 21), range(22, 26), range(27, 30), range(31, 35), [...range(36, 41), 36], [...range(42, 47), 42], [...range(48, 59), 48], [...range(60, 67), 60]];

/** What the overlay measures on a face (in its own pixels): pose, interocular distance and feature sizes in estimated mm. */
export function measure(points) {
  const p = points;
  const eyeR = centroid(range(36, 41).map((i) => p[i]));
  const eyeL = centroid(range(42, 47).map((i) => p[i]));
  // An adult face is about 136 mm across the cheekbones: a scale for the readings (an estimate, not a measurement).
  const mm = 136 / Math.max(1, dist(p[1], p[15]));
  const jawMid = mid(p[0], p[16]);
  const eyes = mid(eyeR, eyeL);
  const half = Math.max(1, dist(p[0], p[16]) / 2);
  const roll = (Math.atan2(eyeL[1] - eyeR[1], eyeL[0] - eyeR[0]) * 180) / Math.PI;
  const yaw = (Math.asin(Math.max(-1, Math.min(1, (p[30][0] - jawMid[0]) / half))) * 180) / Math.PI;
  const pitch = ((dist(p[30], eyes) / Math.max(1, dist(p[8], eyes)) - 0.42) * 120);
  return {
    iod: dist(eyeR, eyeL) * mm,
    eyeR: dist(p[36], p[39]) * mm,
    eyeL: dist(p[42], p[45]) * mm,
    nose: dist(p[27], p[33]) * mm,
    mouth: dist(p[48], p[54]) * mm,
    jaw: dist(p[4], p[12]) * mm,
    yaw,
    pitch,
    roll,
  };
}

const FEATURES = [
  { key: "eyeR", label: "R. EYE", points: range(36, 41), at: 0.18 },
  { key: "eyeL", label: "L. EYE", points: range(42, 47), at: 0.28 },
  { key: "nose", label: "NOSE BRIDGE", points: [27, 28, 29], at: 0.4 },
  { key: "mouth", label: "MOUTH", points: range(48, 59), at: 0.52 },
  { key: "jaw", label: "JAWLINE", points: [5, 6, 7], at: 0.64 },
];

function brackets(ctx, box, size, color, width) {
  const { x, y, w, h } = box;
  const c = Math.min(w, h) * size;
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.beginPath();
  for (const [px, py, dx, dy] of [[x, y, 1, 1], [x + w, y, -1, 1], [x, y + h, 1, -1], [x + w, y + h, -1, -1]]) {
    ctx.moveTo(px, py + dy * c);
    ctx.lineTo(px, py);
    ctx.lineTo(px + dx * c, py);
  }
  ctx.stroke();
}

function glowLine(ctx, draw, color, width, alpha) {
  ctx.globalAlpha = alpha * 0.28;
  ctx.lineWidth = width * 4;
  ctx.strokeStyle = color;
  draw();
  ctx.globalAlpha = alpha;
  ctx.lineWidth = width;
  draw();
  ctx.globalAlpha = 1;
}

/**
 * Draws one frame. `view` maps the camera's pixels to the screen (cover + mirror); `face` = { points, score } in camera
 * pixels (smoothed) or null; `hud` = { phase, scan 0..1, lock 0..1, matched, t (s), reduced, colors, mm }.
 */
export function drawHud(ctx, view, face, hud) {
  const { width, height, map } = view;
  const safe = view.safe ?? { top: 0, bottom: height };
  const { colors, t, reduced } = hud;
  ctx.clearRect(0, 0, width, height);
  if (!face) return;
  const all = withForehead(face.points).map(([x, y]) => map(x, y));
  const xs = all.map((p) => p[0]);
  const ys = all.map((p) => p[1]);
  const left = Math.min(...xs);
  const top = Math.min(...ys);
  const box = { x: left, y: top, w: Math.max(...xs) - left, h: Math.max(...ys) - top };
  const color = hud.matched === false ? colors.warn : colors.green;
  const pad = 0.08 + (1 - hud.lock) * 0.4;
  // The frame around the face, kept clear of the top and bottom bars.
  const fx = Math.max(6, box.x - box.w * pad);
  const fy = Math.max(safe.top, box.y - box.h * pad * 0.8);
  const framed = { x: fx, y: fy, w: Math.min(width - 6, box.x + box.w * (1 + pad)) - fx, h: Math.max(40, Math.min(safe.bottom, box.y + box.h * (1 + pad * 0.8)) - fy) };

  // The lock: brackets close in on the face, with tick marks and a centre cross.
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  glowLine(ctx, () => brackets(ctx, framed, 0.2, color, 2.4), color, 2.4, 0.35 + 0.65 * hud.lock);
  const centre = all[30];
  ctx.globalAlpha = 0.55 * hud.lock;
  ctx.strokeStyle = color;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(framed.x + framed.w / 2, framed.y - 8);
  ctx.lineTo(framed.x + framed.w / 2, framed.y + 10);
  ctx.moveTo(framed.x + framed.w / 2, framed.y + framed.h - 10);
  ctx.lineTo(framed.x + framed.w / 2, framed.y + framed.h + 8);
  ctx.moveTo(framed.x - 8, framed.y + framed.h / 2);
  ctx.lineTo(framed.x + 10, framed.y + framed.h / 2);
  ctx.moveTo(framed.x + framed.w - 10, framed.y + framed.h / 2);
  ctx.lineTo(framed.x + framed.w + 8, framed.y + framed.h / 2);
  ctx.stroke();
  if (!reduced && hud.phase !== "match" && hud.phase !== "nomatch") {
    const r = Math.max(box.w, box.h) * 0.66;
    ctx.globalAlpha = 0.3 * hud.lock;
    ctx.setLineDash([3, 9]);
    ctx.beginPath();
    ctx.arc(centre[0], centre[1], r, t * 0.6, t * 0.6 + Math.PI * 1.4);
    ctx.stroke();
    ctx.setLineDash([]);
  }
  ctx.globalAlpha = 1;

  const meshOn = hud.phase !== "acquire";
  const scanY = box.y + box.h * (reduced ? 0.5 : 0.5 + 0.5 * Math.sin(t * 3.4));
  if (meshOn) {
    // Landmarks light up in order during the first part of the scan, the mesh follows them.
    const shown = hud.phase === "scan" ? Math.min(all.length, Math.round(all.length * Math.min(1, hud.scan / 0.35))) : all.length;
    const near = (y) => (hud.phase === "scan" && !reduced ? Math.max(0, 1 - Math.abs(y - scanY) / (box.h * 0.18)) : 0);
    ctx.lineWidth = 1;
    ctx.strokeStyle = color;
    for (const [a, b] of EDGES) {
      if (a >= shown || b >= shown) continue;
      ctx.globalAlpha = 0.22 + 0.55 * near((all[a][1] + all[b][1]) / 2);
      ctx.beginPath();
      ctx.moveTo(all[a][0], all[a][1]);
      ctx.lineTo(all[b][0], all[b][1]);
      ctx.stroke();
    }
    glowLine(
      ctx,
      () => {
        ctx.beginPath();
        for (const contour of CONTOURS) {
          if (contour.some((i) => i >= shown)) continue;
          contour.forEach((i, k) => (k ? ctx.lineTo(all[i][0], all[i][1]) : ctx.moveTo(all[i][0], all[i][1])));
        }
        ctx.stroke();
      },
      color,
      1.3,
      0.85,
    );
    ctx.fillStyle = colors.bright;
    for (let i = 0; i < shown; i++) {
      ctx.globalAlpha = 0.6 + 0.4 * near(all[i][1]);
      ctx.fillRect(all[i][0] - 1.5, all[i][1] - 1.5, 3, 3);
    }
    ctx.globalAlpha = 1;
  } else {
    ctx.fillStyle = color;
    ctx.globalAlpha = 0.3 * hud.lock;
    for (let i = 0; i < 68; i++) ctx.fillRect(all[i][0] - 1, all[i][1] - 1, 2, 2);
    ctx.globalAlpha = 0.9 * hud.lock;
    for (const i of [36, 39, 42, 45, 30, 48, 54, 8]) ctx.fillRect(all[i][0] - 2, all[i][1] - 2, 4, 4);
    ctx.globalAlpha = 1;
  }

  // The scan line sweeping over the face.
  if (hud.phase === "scan" && !reduced) {
    const x0 = framed.x;
    const x1 = framed.x + framed.w;
    const band = ctx.createLinearGradient(0, scanY - 26, 0, scanY + 26);
    band.addColorStop(0, "rgba(0,0,0,0)");
    band.addColorStop(0.5, colors.glow);
    band.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = band;
    ctx.fillRect(x0, scanY - 26, x1 - x0, 52);
    glowLine(
      ctx,
      () => {
        ctx.beginPath();
        ctx.moveTo(x0, scanY);
        ctx.lineTo(x1, scanY);
        ctx.stroke();
      },
      colors.bright,
      1.6,
      0.95,
    );
  }

  // Labelled features with leader lines and their readings, and the interocular distance across the eyes.
  if (meshOn && hud.mm) {
    const font = Math.round(Math.max(10, Math.min(13, box.w / 24)));
    ctx.font = `600 ${font}px "Cascadia Mono", Consolas, ui-monospace, monospace`;
    ctx.textBaseline = "middle";
    const leftSide = [];
    const rightSide = [];
    for (const f of FEATURES) {
      if (hud.phase === "scan" && hud.scan < f.at) continue;
      const anchor = centroid(f.points.map((i) => all[i]));
      (anchor[0] < box.x + box.w / 2 ? leftSide : rightSide).push({ ...f, anchor });
    }
    const place = (list, side) => {
      list.sort((a, b) => a.anchor[1] - b.anchor[1]);
      list.forEach((f, k) => {
        const text = `${f.label} ${hud.mm[f.key].toFixed(1)} mm`;
        const w = ctx.measureText(text).width;
        const x = side < 0 ? Math.max(w + 18, framed.x - 18) : Math.min(width - w - 18, framed.x + framed.w + 18);
        const y = Math.min(safe.bottom - font, Math.max(f.anchor[1], framed.y + 18 + k * (font * 3.1), safe.top + font));
        ctx.globalAlpha = 0.85;
        ctx.strokeStyle = color;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(f.anchor[0], f.anchor[1]);
        ctx.lineTo(x - side * 10, y);
        ctx.lineTo(x, y);
        ctx.stroke();
        ctx.fillStyle = color;
        ctx.fillRect(f.anchor[0] - 2.5, f.anchor[1] - 2.5, 5, 5);
        ctx.globalAlpha = 1;
        ctx.fillStyle = "rgba(1, 12, 6, 0.72)";
        ctx.fillRect(side < 0 ? x - w - 12 : x, y - font * 0.9, w + 12, font * 1.8);
        ctx.fillStyle = colors.bright;
        ctx.fillText(text, side < 0 ? x - w - 6 : x + 6, y + 0.5);
      });
    };
    place(leftSide, -1);
    place(rightSide, 1);
    if (hud.phase !== "scan" || hud.scan > 0.3) {
      const a = centroid(range(36, 41).map((i) => all[i]));
      const b = centroid(range(42, 47).map((i) => all[i]));
      const y = Math.min(a[1], b[1]) - box.h * 0.1;
      ctx.strokeStyle = colors.bright;
      ctx.globalAlpha = 0.9;
      ctx.beginPath();
      ctx.moveTo(a[0], a[1]);
      ctx.lineTo(a[0], y);
      ctx.lineTo(b[0], y);
      ctx.lineTo(b[0], b[1]);
      ctx.stroke();
      const text = `IOD ${hud.mm.iod.toFixed(1)} mm`;
      const w = ctx.measureText(text).width;
      ctx.globalAlpha = 1;
      ctx.fillStyle = "rgba(1, 12, 6, 0.72)";
      ctx.fillRect((a[0] + b[0]) / 2 - w / 2 - 6, y - font - 6, w + 12, font * 1.6);
      ctx.fillStyle = colors.bright;
      ctx.fillText(text, (a[0] + b[0]) / 2 - w / 2, y - font * 0.25 - 4);
    }
  }
}
