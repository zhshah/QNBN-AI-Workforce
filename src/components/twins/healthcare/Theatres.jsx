// Level 1: the OT suite, the star of the twin. Six ultraclean theatres, each with its table and draped patient, the scrub
// team, a twin-dome surgical light, the anaesthesia machine, and the laminar-flow canopy whose air you can see: gentle
// streams falling over the table that turn turbulent, amber or red when the theatre's pressure or air changes fall. Each
// theatre's wall panel shows its live temperature, humidity and pressure; its door sign glows "IN USE". Beside the
// theatres: the suite's medical gas panel and list board, Sterile Services (CSSD) and the cath lab.
import { useEffect, useMemo, useRef } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import * as THREE from "three";
import { Batch, FONT, GEO, MAT, STATUS, canvasTexture, gradientTexture, hdr, makeBins, readingState, rr, useCanvasTexture } from "./kit.jsx";
import { BACK, CANOPY, STER_Z, THEATRES, fy, top } from "./layout.js";
import { SCRUB } from "./People.jsx";

const L1 = fy(1);
const DRAPE = "#3d9db2";
const SPEC = { temp: [23, 25], rh: [57, 60], dp: [15, 10], ach: [20, 17], hepa: [380, 450] };
const PROCS = ["Total hip replacement", "Laparoscopic cholecystectomy", "Spinal fusion L4-L5", "Knee arthroplasty", "Caesarean section", "Thyroidectomy"];

export function buildTheatreStatics() {
  const b = makeBins();
  const y = L1;
  const ceilY = top(1);
  for (const t of THEATRES) {
    const { cx, tz } = t;
    // The ultraclean zone marked on the floor under the canopy.
    for (const [dx, dz, w, d] of [
      [0, -1.6, 3.45, 0.05],
      [0, 1.6, 3.45, 0.05],
      [-1.72, 0, 0.05, 3.25],
      [1.72, 0, 0.05, 3.25],
    ])
      b.floor([cx + dx, y + 0.03, tz + dz], [w, 0.012, d], "#8fb1ac");
    // Operating table and the draped patient.
    b.paint([cx + 0.25, y + 0.04, tz], [1.0, 0.08, 0.62], "#c9d1d9");
    b.steel([cx + 0.25, y + 0.46, tz], [0.3, 0.8, 0.3], "#b9c3cd");
    b.satin([cx, y + 0.89, tz], [2.05, 0.1, 0.58], "#36414d");
    b.soft([cx + 0.12, y + 1.0, tz], [1.86, 0.2, 0.94], DRAPE);
    b.soft([cx + 0.25, y + 1.09, tz], [1.05, 0.16, 0.5], DRAPE);
    b.paint([cx - 0.72, y + 1.33, tz], [0.04, 0.62, 1.02], DRAPE);
    b.steel([cx - 0.72, y + 1.65, tz], [0.05, 0.03, 1.06], "#c3ccd5");
    b.sphere([cx - 0.99, y + 1.04, tz], [0.22, 0.2, 0.24], "#c99b77");
    b.sphere([cx - 0.99, y + 1.1, tz], [0.25, 0.12, 0.27], "#e8f0f7");
    // Back table with the instrument set, and the Mayo stand.
    b.steel([cx + 1.95, y + 0.86, tz + 1.55], [1.25, 0.04, 0.62], "#c9d1d9");
    for (const [dx, dz] of [
      [-0.58, -0.27],
      [0.58, -0.27],
      [-0.58, 0.27],
      [0.58, 0.27],
    ])
      b.steel([cx + 1.95 + dx, y + 0.43, tz + 1.55 + dz], [0.035, 0.86, 0.035], "#b0bac5");
    b.paint([cx + 1.95, y + 0.895, tz + 1.55], [1.05, 0.03, 0.5], "#2f6fae");
    for (let k = 0; k < 5; k++) b.steel([cx + 1.6 + k * 0.17, y + 0.92, tz + 1.5], [0.03, 0.02, 0.26], "#e6ebf0");
    b.steel([cx + 0.95, y + 1.18, tz + 0.74], [0.55, 0.03, 0.38], "#c9d1d9");
    b.steel([cx + 1.18, y + 0.6, tz + 0.74], [0.04, 1.16, 0.04], "#b0bac5");
    // The laminar-flow canopy: plenum, glass skirt and the supply duct to the slab.
    b.satin([cx, y + CANOPY.y + 0.17, tz], [CANOPY.w, 0.34, CANOPY.d], "#f2f5f8");
    b.glass([cx, y + CANOPY.y - 0.24, tz - CANOPY.d / 2], [CANOPY.w, 0.48, 0.03]);
    b.glass([cx, y + CANOPY.y - 0.24, tz + CANOPY.d / 2], [CANOPY.w, 0.48, 0.03]);
    b.glass([cx - CANOPY.w / 2, y + CANOPY.y - 0.24, tz], [0.03, 0.48, CANOPY.d]);
    b.glass([cx + CANOPY.w / 2, y + CANOPY.y - 0.24, tz], [0.03, 0.48, CANOPY.d]);
    const plenumY = y + CANOPY.y + 0.34;
    b.satin([cx - 0.3, (plenumY + ceilY) / 2, tz - 0.6], [1.5, ceilY - plenumY, 1.3], "#e3e9ee");
    // The surgical light's pendant from the canopy's centre, and its two arms.
    b.steel([cx + 0.1, y + CANOPY.y - 0.28, tz], [0.1, 0.56, 0.1], "#d6dde4");
    b.steel([cx - 0.12, y + 2.66, tz - 0.18], [0.5, 0.06, 0.06], "#d6dde4", [0, 0.6, -0.5]);
    b.steel([cx + 0.33, y + 2.72, tz + 0.15], [0.5, 0.06, 0.06], "#d6dde4", [0, -0.5, 0.45]);
    // Anaesthesia machine at the head end (its screen and alarm light are live), with a boom monitor.
    const ax = cx - 2.55;
    const az = 5.3;
    b.satin([ax, y + 0.56, az], [0.8, 1.02, 0.66], "#eef2f5");
    b.paint([ax, y + 1.09, az + 0.06], [0.84, 0.06, 0.66], "#cdd4db");
    b.dark([ax, y + 1.43, az - 0.12], [0.6, 0.42, 0.07], "#1d2733");
    b.glass([ax + 0.24, y + 1.24, az + 0.24], [0.16, 0.24, 0.16]);
    b.paint([ax - 0.24, y + 1.2, az + 0.24], [0.11, 0.18, 0.13], "#f2c230");
    b.paint([ax - 0.08, y + 1.2, az + 0.24], [0.11, 0.18, 0.13], "#8d5fd3");
    b.steelCyl([ax - 0.3, y + 0.5, az - 0.42], [0.16, 0.9, 0.16], "#f4f6f8");
    b.steelCyl([ax - 0.08, y + 0.5, az - 0.42], [0.16, 0.9, 0.16], "#f4f6f8");
    b.steel([ax + 0.7, (y + 2.25 + ceilY) / 2, az - 0.7], [0.14, ceilY - y - 2.25, 0.14], "#d9e0e7");
    b.satin([ax + 0.7, y + 2.05, az - 0.7], [0.55, 0.42, 0.5], "#eef2f5");
    // On the back wall: the OT control panel's frame, the PACS display, a cabinet and the sign plate over the door.
    b.dark([cx + 2.85, y + 1.65, BACK.pod + 0.035], [1.1, 0.72, 0.05], "#1b2430");
    b.dark([cx + 0.55, y + 1.98, BACK.pod + 0.035], [1.62, 0.96, 0.05], "#141b24");
    b.steel([cx - 3.65, y + 1.05, BACK.pod + 0.3], [1.3, 2.1, 0.5], "#d3dae1");
    b.dark([cx - 1.9, y + 2.62, BACK.pod + 0.035], [1.02, 0.34, 0.05], "#151b22");
  }

  // The theatre hub: the suite's staff base, gas panel and list board.
  b.dark([11.1, y + 1.6, BACK.pod + 0.035], [1.32, 0.9, 0.05], "#1b2430");
  b.dark([12.95, y + 2.0, BACK.pod + 0.035], [1.66, 1.02, 0.05], "#141b24");
  b.satin([12, y + 0.55, 6.4], [2.6, 1.1, 0.8], "#e9eef2");
  b.paint([12, y + 1.12, 6.4], [2.7, 0.05, 0.9], "#c9a27a");
  b.glow([11.6, y + 1.35, 6.25], [0.5, 0.32, 0.02], hdr("#7fd7ff", 1.3));
  b.glow([12.5, y + 1.35, 6.25], [0.5, 0.32, 0.02], hdr("#7fd7ff", 1.3));

  // Sterile Services: five sterilisers set into the back wall, two endoscope washers, packing benches and trolleys.
  STERILISERS.forEach((s) => {
    const w = s.small ? 1.2 : 1.5;
    const h = s.small ? 1.8 : 2.05;
    b.steel([s.x, y + h / 2, STER_Z - 0.15], [w, h, 1.0], s.small ? "#e9eef3" : "#cfd7df");
    b.steel([s.x - 0.12, y + h * 0.48, STER_Z + 0.36], [w * 0.62, h * 0.62, 0.02], s.small ? "#d5dce3" : "#aeb9c4");
    b.dark([s.x + w * 0.33, y + h * 0.72, STER_Z + 0.36], [0.24, 0.16, 0.02], "#18212b");
    b.dark([s.x + w * 0.33, y + h * 0.5, STER_Z + 0.36], [0.08, 0.28, 0.02], "#5b6878");
  });
  for (const x of [26.2, 27.8]) {
    b.satin([x, y + 0.98, STER_Z - 0.1], [1.3, 1.95, 0.9], "#e8edf2");
    b.dark([x - 0.1, y + 1.05, STER_Z + 0.36], [0.82, 0.95, 0.02], "#1d2a38");
    b.glow([x - 0.1, y + 1.05, STER_Z + 0.37], [0.74, 0.86, 0.01], hdr("#5cc8ff", 0.9));
    for (let k = 0; k < 3; k++) b.steel([x - 0.1, y + 0.75 + k * 0.28, STER_Z + 0.38], [0.7, 0.025, 0.02], "#e2e8ee");
    b.dark([x + 0.46, y + 1.62, STER_Z + 0.36], [0.2, 0.14, 0.02], "#18212b");
  }
  for (const [x0, x1, z] of [
    [16, 23.2, 6.6],
    [24.6, 29.2, 8.6],
  ]) {
    b.steel([(x0 + x1) / 2, y + 0.9, z], [x1 - x0, 0.05, 0.95], "#d6dde4");
    b.steel([(x0 + x1) / 2, y + 0.3, z], [x1 - x0 - 0.2, 0.04, 0.8], "#c4cdd6");
    for (const x of [x0 + 0.1, x1 - 0.1]) for (const dz of [-0.4, 0.4]) b.steel([x, y + 0.45, z + dz], [0.05, 0.9, 0.05], "#b6c0ca");
    for (let x = x0 + 0.5; x < x1 - 0.3; x += 0.75) b.paint([x, y + 0.99, z + ((x * 7) % 3) * 0.12 - 0.12], [0.48, 0.13, 0.36], (Math.round(x * 4) % 3 ? "#2f6fae" : "#3f86c8"));
  }
  for (const x of [17.6, 21.6]) {
    b.steel([x, y + 0.78, 5.3], [1.25, 1.5, 0.62], "#c9d1d9");
    for (let k = 0; k < 4; k++) b.paint([x, y + 0.35 + k * 0.34, 5.3], [1.1, 0.1, 0.5], k % 2 ? "#2f6fae" : "#4b8fd0");
  }
  // The wall the sterilisers and washers are set into, between the clean side and the wash room.
  b.slab([22, y + (top(1) - y) / 2, STER_Z - 0.62], [16, top(1) - y, 0.2], "#e8eef5");

  // The cath lab: control room behind lead glass, the table, the C-arm's stand, the lead shield.
  b.slab([37, y + 0.45, 4.2], [13.8, 0.9, 0.16], "#e5eaf1");
  b.glassTint([37, y + 0.9 + (top(1) - y - 0.9) / 2, 4.2], [13.8, top(1) - y - 0.9, 0.05]);
  b.satin([37, y + 0.4, 3.0], [6.5, 0.8, 0.8], "#e8edf2");
  b.paint([37, y + 0.82, 3.0], [6.6, 0.05, 0.9], "#c9a27a");
  for (const x of [34.6, 36.2, 37.8, 39.4]) b.glow([x, y + 1.2, 3.2], [0.62, 0.4, 0.02], hdr(x === 36.2 ? "#ffd27a" : "#8fd3ff", 1.15));
  b.steel([35.0, y + 0.45, 6.6], [0.55, 0.9, 0.45], "#c9d1d9");
  b.satin([36.7, y + 0.98, 6.6], [2.7, 0.08, 0.56], "#36414d");
  b.soft([36.8, y + 1.07, 6.6], [2.0, 0.18, 0.8], "#4b8fc9");
  b.sphere([35.62, y + 1.08, 6.6], [0.22, 0.2, 0.24], "#a0714f");
  b.steel([37.3, y + 0.15, 4.95], [0.8, 0.3, 0.8], "#dfe5eb");
  b.satin([37.3, y + 0.95, 5.0], [0.42, 1.6, 0.42], "#f1f4f7");
  b.satin([37.3, y + 1.75, 5.35], [0.36, 0.3, 0.9], "#f1f4f7");
  b.satin([37.3, y + 2.08, 6.6], [0.6, 0.16, 0.6], "#e8edf2");
  b.dark([37.3, y + 1.99, 6.6], [0.5, 0.03, 0.5], "#2a3440");
  b.satin([37.3, y + 0.2, 6.6], [0.42, 0.3, 0.42], "#e8edf2");
  b.steel([36.3, (y + 1.9 + top(1)) / 2, 7.7], [0.08, top(1) - y - 1.9, 0.08], "#d5dce3");
  b.glass([36.3, y + 1.65, 7.7], [0.9, 0.7, 0.04]);
  b.steel([39.7, (y + 2.95 + top(1)) / 2, 5.6], [0.12, top(1) - y - 2.95, 0.12], "#d5dce3");
  return b.bins;
}

export const STERILISERS = [
  { id: "ST-01", x: 15.6 },
  { id: "ST-03", x: 17.6 },
  { id: "ST-05", x: 19.6 },
  { id: "ST-07", x: 21.6 },
  { id: "ST-10", x: 23.7, small: true },
];

/** The scrub teams and the staff of level 1. */
export const L1_FIGURES = (() => {
  const y = L1;
  const out = [];
  for (const t of THEATRES) {
    const { cx, tz } = t;
    out.push({ p: [cx + 0.2, y, tz - 0.74], ry: 0, body: SCRUB.gown, cap: "#2f7fb0", pose: "lean", theatre: t.n });
    out.push({ p: [cx + 0.6, y, tz + 0.76], ry: Math.PI, body: SCRUB.gown, cap: "#2f7fb0", pose: "lean", theatre: t.n });
    out.push({ p: [cx + 1.5, y, tz + 1.05], ry: -2.2, body: SCRUB.teal, cap: "#14958c", theatre: t.n });
    out.push({ p: [cx - 1.85, y, tz - 0.42], ry: 1.13, body: SCRUB.blue, cap: "#2f6fd6", theatre: t.n });
  }
  out.push({ p: [11.4, y, 7.3], ry: Math.PI, body: SCRUB.blue, cap: "#2f6fd6" });
  out.push({ p: [16.8, y, 5.95], ry: 0, body: SCRUB.blue, cap: "#2f6fd6", pose: "lean" });
  out.push({ p: [21.4, y, 5.95], ry: 0.2, body: SCRUB.blue, cap: "#2f6fd6", pose: "lean" });
  out.push({ p: [26.4, y, 9.25], ry: Math.PI, body: SCRUB.navy, cap: "#2f6fd6", pose: "lean" });
  out.push({ p: [19.6, y, 4.95], ry: Math.PI, body: SCRUB.blue, cap: "#2f6fd6" });
  out.push({ p: [37.0, y, 7.45], ry: Math.PI, body: SCRUB.lead, cap: "#2f6fd6", pose: "lean" });
  out.push({ p: [36.1, y, 5.75], ry: 0.3, body: SCRUB.lead, cap: "#2f6fd6" });
  out.push({ p: [38.7, y, 7.6], ry: -2.6, body: SCRUB.blue, cap: "#2f6fd6" });
  out.push({ p: [35.4, y, 2.3], ry: 0, body: SCRUB.navy, pose: "sit" });
  out.push({ p: [38.4, y, 2.3], ry: 0, body: SCRUB.blue, pose: "sit" });
  return out;
})();

// ---------------------------------------------------------------- the air

const AIR_VERT = /* glsl */ `
  #include <common>
  #include <logdepthbuf_pars_vertex>
  attribute float aT;
  attribute vec4 aSeed;
  uniform float uTime;
  uniform vec3 uCenter[6];
  uniform float uTurb[6];
  uniform float uOn[6];
  uniform vec3 uTint[6];
  uniform vec2 uHalf;
  uniform float uFall;
  uniform float uTable;
  uniform float uScale;
  uniform float uSize;
  varying float vAlpha;
  varying vec3 vColor;
  void main() {
    int i = int(aT + 0.5);
    vec3 c = uCenter[i];
    float k = uTurb[i];
    float speed = mix(0.45, 0.62, aSeed.w) * (1.0 + 0.5 * k);
    float ph = fract(aSeed.z + uTime * speed / uFall);
    float y = -ph * uFall;
    vec2 xz = (aSeed.xy * 2.0 - 1.0) * uHalf;
    // Laminar: straight down, washing outwards near the floor.
    float wash = smoothstep(0.72, 1.0, ph);
    xz *= 1.0 + wash * 0.6;
    // Turbulent: eddies that grow as the air falls, lifting and spilling past the canopy.
    float tt = uTime * (1.1 + aSeed.w * 1.3);
    vec2 eddy = vec2(sin(tt + aSeed.x * 6.283 + ph * 9.0), cos(tt * 1.17 + aSeed.y * 6.283 + ph * 7.0));
    xz += eddy * k * (0.3 + ph * 1.6);
    y += sin(tt * 1.6 + aSeed.x * 11.0) * k * 0.55 * ph;
    float hide = 1.0;
    if (k < 0.5 && abs(xz.x) < 1.0 && abs(xz.y) < 0.42 && y < -uTable) hide = 0.0;
    vec3 pos = c + vec3(xz.x, y, xz.y);
    vec4 mv = modelViewMatrix * vec4(pos, 1.0);
    gl_Position = projectionMatrix * mv;
    float px = uSize * uScale / max(0.1, -mv.z);
    gl_PointSize = clamp(px * (1.9 + k * 0.6), 1.6, 26.0);
    float small = clamp(px / 1.4, 0.3, 1.0);
    vAlpha = smoothstep(0.0, 0.08, ph) * (1.0 - smoothstep(0.8, 1.0, ph)) * uOn[i] * hide * mix(0.5, 0.8, aSeed.w) * small;
    vColor = uTint[i];
    #include <logdepthbuf_vertex>
  }
`;
const AIR_FRAG = /* glsl */ `
  #include <common>
  #include <logdepthbuf_pars_fragment>
  varying float vAlpha;
  varying vec3 vColor;
  void main() {
    #include <logdepthbuf_fragment>
    vec2 p = gl_PointCoord * 2.0 - 1.0;
    float d = p.x * p.x * 10.0 + p.y * p.y * 0.85;
    float a = (1.0 - smoothstep(0.15, 1.0, d)) * vAlpha;
    if (a < 0.004) discard;
    gl_FragColor = vec4(vColor, a);
  }
`;

const CALM = new THREE.Color(0.78, 1.18, 1.5);
const WARN = new THREE.Color(2.0, 1.15, 0.25);
const RED = new THREE.Color(2.4, 0.42, 0.36);

/** How unsettled a theatre's air is (0 laminar, 1 fully turbulent), from its pressure and air changes. */
function turbulenceOf(a) {
  if (!a) return 0;
  const v = a.values ?? {};
  const dp = v.dp ?? 23;
  const ach = v.ach ?? 25;
  const byDp = THREE.MathUtils.clamp((16 - dp) / (16 - 4), 0, 1);
  const byAch = THREE.MathUtils.clamp((21 - ach) / (21 - 14), 0, 1);
  const k = Math.max(byDp, byAch);
  return a.status === "alarm" ? Math.max(0.8, k) : a.status === "warn" ? Math.max(0.45, k) : k;
}

function Airflow({ assets, lens, quality }) {
  const per = quality === "low" ? 2 : 6;
  const { size, viewport } = useThree();
  const geometry = useMemo(() => {
    // Particles fall in columns under the canopy's diffuser (7 × 6 per theatre), so laminar air reads as curtains.
    const cols = [];
    for (let i = 0; i < 7; i++) for (let j = 0; j < 6; j++) cols.push([(i + 0.5) / 7, (j + 0.5) / 6]);
    const n = 6 * cols.length * per;
    const g = new THREE.BufferGeometry();
    const t = new Float32Array(n);
    const seed = new Float32Array(n * 4);
    let k = 0;
    for (let th = 0; th < 6; th++)
      for (const [cx, cz] of cols)
        for (let p = 0; p < per; p++) {
          t[k] = th;
          seed[k * 4] = cx + (Math.random() - 0.5) * 0.02;
          seed[k * 4 + 1] = cz + (Math.random() - 0.5) * 0.02;
          seed[k * 4 + 2] = (p + Math.random() * 0.6) / per;
          seed[k * 4 + 3] = Math.random();
          k++;
        }
    g.setAttribute("position", new THREE.BufferAttribute(new Float32Array(n * 3), 3));
    g.setAttribute("aT", new THREE.BufferAttribute(t, 1));
    g.setAttribute("aSeed", new THREE.BufferAttribute(seed, 4));
    return g;
  }, [per]);
  useEffect(() => () => geometry.dispose(), [geometry]);
  const material = useMemo(
    () =>
      new THREE.ShaderMaterial({
        vertexShader: AIR_VERT,
        fragmentShader: AIR_FRAG,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        uniforms: {
          uTime: { value: 0 },
          uCenter: { value: THEATRES.map((t) => new THREE.Vector3(t.cx, L1 + CANOPY.y - 0.02, t.tz)) },
          uTurb: { value: [0, 0, 0, 0, 0, 0] },
          uOn: { value: [1, 1, 1, 1, 1, 1] },
          uTint: { value: THEATRES.map(() => CALM.clone()) },
          uHalf: { value: new THREE.Vector2(CANOPY.w / 2 - 0.12, CANOPY.d / 2 - 0.12) },
          uFall: { value: CANOPY.y - 0.08 },
          uTable: { value: CANOPY.y - 1.12 },
          uScale: { value: 600 },
          uSize: { value: 0.05 },
        },
      }),
    [],
  );
  useEffect(() => () => material.dispose(), [material]);
  const goal = useMemo(() => new THREE.Color(), []);
  useFrame(({ clock, camera }, dt) => {
    const u = material.uniforms;
    u.uTime.value = clock.elapsedTime;
    u.uScale.value = (size.height * viewport.dpr) / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2));
    const on = lens === "theatres" || lens === "infection" ? 1.15 : lens === "operations" ? 0.8 : 0.55;
    THEATRES.forEach((t, i) => {
      const a = assets?.[t.id];
      const k = turbulenceOf(a);
      u.uTurb.value[i] += (k - u.uTurb.value[i]) * Math.min(1, dt * 1.5);
      u.uOn.value[i] += (on * (1 + k * 0.3) - u.uOn.value[i]) * Math.min(1, dt * 2);
      goal.copy(a?.status === "alarm" ? RED : a?.status === "warn" || k > 0.3 ? WARN : CALM);
      u.uTint.value[i].lerp(goal, Math.min(1, dt * 2));
    });
  });
  return <points geometry={geometry} material={material} frustumCulled={false} renderOrder={5} />;
}

// ---------------------------------------------------------------- canopy glow and surgical lights

const domeGeo = new THREE.SphereGeometry(0.38, 28, 10, 0, Math.PI * 2, 0, Math.PI / 2);
const rimGeo = new THREE.TorusGeometry(0.37, 0.025, 8, 40);
const coneGeo = new THREE.CylinderGeometry(0.3, 0.62, 1, 28, 1, true).translate(0, -0.5, 0);

function LightsAndCanopies({ assets }) {
  const strips = useRef();
  const diffusers = useRef();
  const coneTex = useMemo(() => gradientTexture([[0, "rgba(255,255,255,0)"], [0.75, "rgba(255,255,255,0.55)"], [1, "rgba(255,255,255,1)"]]), []);
  const poolTex = useMemo(() => canvasTexture(128, 128, (g, w, h) => {
    const grad = g.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2);
    grad.addColorStop(0, "rgba(255,255,255,1)");
    grad.addColorStop(0.45, "rgba(255,255,255,0.45)");
    grad.addColorStop(1, "rgba(255,255,255,0)");
    g.fillStyle = grad;
    g.fillRect(0, 0, w, h);
  }), []);
  const gridTex = useMemo(
    () =>
      canvasTexture(256, 256, (g, w, h) => {
        g.fillStyle = "#cfe6f2";
        g.fillRect(0, 0, w, h);
        g.fillStyle = "#ffffff";
        for (let y = 6; y < h; y += 12) for (let x = 6; x < w; x += 12) g.fillRect(x - 3, y - 3, 6, 6);
        g.strokeStyle = "#9fb8c6";
        g.lineWidth = 6;
        g.strokeRect(3, 3, w - 6, h - 6);
      }),
    [],
  );
  useEffect(() => () => [coneTex, poolTex, gridTex].forEach((t) => t.dispose()), [coneTex, poolTex, gridTex]);
  const domes = useMemo(
    () =>
      THEATRES.flatMap((t) => [
        { p: [t.cx - 0.42, L1 + 2.18, t.tz - 0.42], r: [0.25, 0, 0.2] },
        { p: [t.cx + 0.62, L1 + 2.3, t.tz + 0.36], r: [-0.22, 0, -0.18] },
      ]),
    [],
  );
  const domeItems = useMemo(() => domes.map((d) => ({ ...d, c: "#f3f6f9" })), [domes]);
  const rimItems = useMemo(() => domes.map((d) => ({ p: d.p, r: [Math.PI / 2 + d.r[0], 0, d.r[2]], c: hdr("#fff3dc", 3.2) })), [domes]);
  const coneItems = useMemo(() => domes.map((d) => ({ p: [d.p[0], d.p[1] - 0.02, d.p[2]], s: [1, 1.12, 1], r: d.r, c: hdr("#fff1d6", 0.5) })), [domes]);
  const poolItems = useMemo(() => THEATRES.map((t) => ({ p: [t.cx + 0.12, L1 + 1.115, t.tz], r: [-Math.PI / 2, 0, 0], s: [1.9, 1.15, 1], c: hdr("#fff6e6", 1.15) })), []);
  const diffuserItems = useMemo(() => THEATRES.map((t) => ({ p: [t.cx, L1 + CANOPY.y - 0.005, t.tz], r: [Math.PI / 2, 0, 0], s: [CANOPY.w - 0.1, CANOPY.d - 0.1, 1], c: hdr("#e8f7ff", 1.5) })), []);
  // A line of light round each canopy: the theatre's air at a glance.
  const stripItems = useMemo(
    () =>
      THEATRES.flatMap((t) => {
        const y = L1 + CANOPY.y + 0.36;
        const w = CANOPY.w + 0.04;
        const d = CANOPY.d + 0.04;
        return [
          { p: [t.cx, y, t.tz + d / 2], s: [w, 0.05, 0.05] },
          { p: [t.cx, y, t.tz - d / 2], s: [w, 0.05, 0.05] },
          { p: [t.cx - w / 2, y, t.tz], s: [0.05, 0.05, d] },
          { p: [t.cx + w / 2, y, t.tz], s: [0.05, 0.05, d] },
        ];
      }).map((s) => ({ ...s, c: hdr(STATUS.ok, 1.6) })),
    [],
  );
  const scratch = useMemo(() => new THREE.Color(), []);
  const columns = useRef();
  const columnItems = useMemo(() => THEATRES.map((t) => ({ p: [t.cx, L1 + CANOPY.y - 0.01, t.tz], s: [CANOPY.w - 0.06, CANOPY.y - 0.95, CANOPY.d - 0.06], r: [0, Math.PI / 4, 0], c: "#000000" })), []);
  const columnTex = useMemo(() => gradientTexture([[0, "rgba(255,255,255,0)"], [0.55, "rgba(255,255,255,0.35)"], [1, "rgba(255,255,255,1)"]]), []);
  const columnMat = useMemo(() => new THREE.MeshBasicMaterial({ color: "#ffffff", alphaMap: columnTex, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false, side: THREE.DoubleSide }), [columnTex]);
  useEffect(() => () => (columnTex.dispose(), columnMat.dispose()), [columnTex, columnMat]);
  useFrame(({ clock }) => {
    const mesh = strips.current;
    if (!mesh?.instanceColor) return;
    const t = clock.elapsedTime;
    THEATRES.forEach((th, i) => {
      const a = assets?.[th.id];
      const st = a?.status ?? "ok";
      const pulse = st === "ok" ? 1 : 0.55 + (Math.sin(t * (st === "alarm" ? 6 : 3.5)) + 1) * 0.6;
      scratch.set(st === "alarm" ? STATUS.alarm : st === "warn" ? STATUS.warn : "#4fe3ff").multiplyScalar((st === "ok" ? 1.5 : 2.2) * pulse);
      for (let k = 0; k < 4; k++) mesh.setColorAt(i * 4 + k, scratch);
      if (columns.current?.instanceColor) {
        const flicker = st === "ok" ? 1 : 0.6 + Math.abs(Math.sin(t * 9.0 + i)) * 0.7;
        scratch.set(st === "alarm" ? "#ff4a3a" : st === "warn" ? "#ffad33" : "#5fd8ff").multiplyScalar((st === "ok" ? 0.11 : 0.36) * flicker);
        columns.current.setColorAt(i, scratch);
      }
    });
    mesh.instanceColor.needsUpdate = true;
    if (columns.current?.instanceColor) columns.current.instanceColor.needsUpdate = true;
    if (diffusers.current?.instanceColor) {
      THEATRES.forEach((th, i) => {
        const st = assets?.[th.id]?.status ?? "ok";
        scratch.set(st === "alarm" ? "#ffd0c8" : st === "warn" ? "#ffe7c0" : "#e8f7ff").multiplyScalar(1.5);
        diffusers.current.setColorAt(i, scratch);
      });
      diffusers.current.instanceColor.needsUpdate = true;
    }
  });
  const coneMat = useMemo(() => new THREE.MeshBasicMaterial({ color: "#ffffff", alphaMap: coneTex, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false, side: THREE.DoubleSide, opacity: 0.3 }), [coneTex]);
  const poolMat = useMemo(() => new THREE.MeshBasicMaterial({ color: "#ffffff", alphaMap: poolTex, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false }), [poolTex]);
  const gridMat = useMemo(() => new THREE.MeshBasicMaterial({ color: "#ffffff", map: gridTex, toneMapped: false }), [gridTex]);
  useEffect(() => () => [coneMat, poolMat, gridMat].forEach((m) => m.dispose()), [coneMat, poolMat, gridMat]);
  return (
    <group>
      <Batch items={domeItems} geometry={domeGeo} material={MAT.satin} cast />
      <Batch items={rimItems} geometry={rimGeo} material={MAT.glow} receive={false} />
      <Batch items={coneItems} geometry={coneGeo} material={coneMat} receive={false} renderOrder={4} />
      <Batch items={poolItems} geometry={GEO.plane} material={poolMat} receive={false} renderOrder={4} />
      <Batch ref={diffusers} items={diffuserItems} geometry={GEO.plane} material={gridMat} receive={false} />
      <Batch ref={strips} items={stripItems} geometry={GEO.box} material={MAT.glow} receive={false} />
      <Batch ref={columns} items={columnItems} geometry={columnGeo} material={columnMat} receive={false} renderOrder={4} />
    </group>
  );
}

const columnGeo = new THREE.CylinderGeometry(Math.SQRT1_2, Math.SQRT1_2, 1, 4, 1, true).translate(0, -0.5, 0);

// ---------------------------------------------------------------- screens, panels and signs

function panelDraw(g, w, h, t, a) {
  const v = a?.values ?? {};
  const st = a?.status ?? "ok";
  g.fillStyle = "#06121b";
  g.fillRect(0, 0, w, h);
  const edge = st === "alarm" ? STATUS.alarm : st === "warn" ? STATUS.warn : "#1fd1c1";
  g.strokeStyle = edge;
  g.lineWidth = 6;
  rr(g, 4, 4, w - 8, h - 8, 18);
  g.stroke();
  g.fillStyle = "#e9f6ff";
  g.font = `700 40px ${FONT}`;
  g.textBaseline = "alphabetic";
  g.textAlign = "left";
  g.fillText(`THEATRE ${t.n}`, 26, 58);
  const label = st === "alarm" ? (v.dp != null && v.dp < 10 ? "PRESSURE LOW" : "AIR ALARM") : st === "warn" ? (v.rh != null && v.rh >= 57 ? "HUMIDITY HIGH" : "AIR CHECK") : "ULTRACLEAN";
  g.font = `700 26px ${FONT}`;
  const pw = g.measureText(label).width + 34;
  g.fillStyle = edge;
  rr(g, w - pw - 22, 24, pw, 42, 21);
  g.fill();
  g.fillStyle = "#04121a";
  g.fillText(label, w - pw - 5, 54);
  const tiles = [
    ["TEMP", v.temp != null ? v.temp.toFixed(1) : "–", "°C", readingState(v.temp, ...SPEC.temp)],
    ["HUMIDITY", v.rh != null ? Math.round(v.rh) : "–", "%", readingState(v.rh, ...SPEC.rh)],
    ["PRESSURE", v.dp != null ? `${v.dp >= 0 ? "+" : ""}${Math.round(v.dp)}` : "–", "Pa", readingState(v.dp, ...SPEC.dp)],
  ];
  tiles.forEach(([name, value, unit, s], i) => {
    const x = 22 + i * 162;
    g.fillStyle = s === "alarm" ? "rgba(255,59,92,0.22)" : s === "warn" ? "rgba(255,176,32,0.2)" : "rgba(31,209,193,0.1)";
    rr(g, x, 86, 150, 132, 14);
    g.fill();
    g.fillStyle = "#8fb3c7";
    g.font = `600 20px ${FONT}`;
    g.fillText(name, x + 14, 116);
    g.fillStyle = s === "alarm" ? "#ff6b84" : s === "warn" ? "#ffc35a" : "#ffffff";
    g.font = `700 54px ${FONT}`;
    g.fillText(String(value), x + 12, 178);
    g.fillStyle = "#8fb3c7";
    g.font = `600 22px ${FONT}`;
    g.fillText(unit, x + 14, 206);
  });
  g.fillStyle = "#8fb3c7";
  g.font = `600 24px ${FONT}`;
  const ach = readingState(v.ach, ...SPEC.ach);
  const hepa = readingState(v.hepa, ...SPEC.hepa);
  g.fillText("AIR CHANGES", 26, 262);
  g.fillText("HEPA ΔP", 278, 262);
  g.font = `700 34px ${FONT}`;
  g.fillStyle = ach === "ok" ? "#ffffff" : ach === "warn" ? "#ffc35a" : "#ff6b84";
  g.fillText(`${v.ach != null ? Math.round(v.ach) : "–"} /h`, 26, 300);
  g.fillStyle = hepa === "ok" ? "#ffffff" : hepa === "warn" ? "#ffc35a" : "#ff6b84";
  g.fillText(`${v.hepa != null ? Math.round(v.hepa) : "–"} Pa`, 278, 300);
}

/** The OT control panel on a theatre's wall: live temperature, humidity and pressure. */
function OTPanel({ t, a }) {
  const canvas = useMemo(() => Object.assign(document.createElement("canvas"), { width: 512, height: 320 }), []);
  const texture = useMemo(() => {
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 8;
    return tex;
  }, [canvas]);
  useEffect(() => () => texture.dispose(), [texture]);
  const v = a?.values ?? {};
  const key = `${a?.status}|${v.temp}|${Math.round(v.rh ?? 0)}|${Math.round(v.dp ?? 0)}|${Math.round(v.ach ?? 0)}|${Math.round(v.hepa ?? 0)}`;
  useEffect(() => {
    panelDraw(canvas.getContext("2d"), 512, 320, t, a);
    texture.needsUpdate = true;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, texture]);
  return (
    <mesh position={[t.cx + 2.85, L1 + 1.65, BACK.pod + 0.065]}>
      <planeGeometry args={[1.02, 0.64]} />
      <meshBasicMaterial map={texture} toneMapped={false} color={hdr("#ffffff", 1.25)} />
    </mesh>
  );
}

const SIGNS = {};
function signTexture(kind) {
  if (SIGNS[kind]) return SIGNS[kind];
  const [text, color] = kind === "hold" ? ["ON HOLD", "#ffb020"] : kind === "air" ? ["AIR ALARM", "#ff3b5c"] : ["IN USE", "#ff3048"];
  SIGNS[kind] = canvasTexture(256, 84, (g, w, h) => {
    g.fillStyle = "#0b0f14";
    g.fillRect(0, 0, w, h);
    g.shadowColor = color;
    g.shadowBlur = 18;
    g.fillStyle = color;
    g.font = `800 46px ${FONT}`;
    g.textAlign = "center";
    g.textBaseline = "middle";
    g.fillText(text, w / 2, h / 2 + 3);
  });
  return SIGNS[kind];
}

function TheatreSign({ t, kind }) {
  const mat = useRef();
  useFrame(({ clock }) => {
    if (!mat.current) return;
    const k = kind === "use" ? 2.1 : 1.6 + (Math.sin(clock.elapsedTime * 5) + 1) * 0.9;
    mat.current.color.setScalar(k);
  });
  return (
    <mesh position={[t.cx - 1.9, L1 + 2.62, BACK.pod + 0.066]}>
      <planeGeometry args={[0.94, 0.3]} />
      <meshBasicMaterial ref={mat} map={signTexture(kind)} toneMapped={false} />
    </mesh>
  );
}

/** One image on every theatre's wall display, and one on the cath lab's monitor bank. */
function useScanTexture() {
  return useCanvasTexture(
    256,
    160,
    (g, w, h) => {
      g.fillStyle = "#05080c";
      g.fillRect(0, 0, w, h);
      for (const [cx, cy, r] of [
        [70, 82, 52],
        [186, 82, 52],
      ]) {
        const grad = g.createRadialGradient(cx, cy, 4, cx, cy, r);
        grad.addColorStop(0, "#cfd6dc");
        grad.addColorStop(0.55, "#7d8790");
        grad.addColorStop(1, "#11161b");
        g.fillStyle = grad;
        g.beginPath();
        g.ellipse(cx, cy, r * 0.82, r, 0, 0, Math.PI * 2);
        g.fill();
        g.fillStyle = "#f2f5f7";
        g.beginPath();
        g.ellipse(cx, cy + 10, 10, 16, 0, 0, Math.PI * 2);
        g.fill();
      }
      g.fillStyle = "#38e1ff";
      g.font = `600 13px ${FONT}`;
      g.fillText("PACS · CT pre-op", 8, 16);
    },
    [],
  );
}

function WallDisplays() {
  const tex = useScanTexture();
  const items = useMemo(() => THEATRES.map((t) => ({ p: [t.cx + 0.55, L1 + 1.98, BACK.pod + 0.066], s: [1.5, 0.86, 1] })), []);
  const mat = useMemo(() => new THREE.MeshBasicMaterial({ map: tex, toneMapped: false, color: hdr("#ffffff", 1.1) }), [tex]);
  useEffect(() => () => mat.dispose(), [mat]);
  return <Batch items={items} geometry={GEO.plane} material={mat} receive={false} />;
}

/** The anaesthesia machines' screens; AN-T1 and AN-T6 are live records (a failed leak test turns them red). */
function AnaesthesiaScreens({ assets }) {
  const ref = useRef();
  const items = useMemo(() => THEATRES.map((t) => ({ p: [t.cx - 2.55, L1 + 1.43, 5.3 - 0.08], s: [0.52, 0.34, 0.01], c: hdr("#5fe0b0", 1.2) })), []);
  const scratch = useMemo(() => new THREE.Color(), []);
  useFrame(({ clock }) => {
    const mesh = ref.current;
    if (!mesh?.instanceColor) return;
    THEATRES.forEach((t, i) => {
      const a = assets?.[`AN-T${t.n}`];
      const bad = a && a.status !== "ok";
      const k = bad ? 1.2 + (Math.sin(clock.elapsedTime * 6) + 1) * 1.1 : 1.15;
      scratch.set(bad ? (a.status === "alarm" ? STATUS.alarm : STATUS.warn) : "#5fe0b0").multiplyScalar(k);
      mesh.setColorAt(i, scratch);
    });
    mesh.instanceColor.needsUpdate = true;
  });
  return <Batch ref={ref} items={items} geometry={GEO.box} material={MAT.glow} receive={false} />;
}

/** The suite's medical gas panel (MGP-OT): oxygen, medical and surgical air, vacuum. */
function GasPanel({ a }) {
  const canvas = useMemo(() => Object.assign(document.createElement("canvas"), { width: 512, height: 340 }), []);
  const texture = useMemo(() => Object.assign(new THREE.CanvasTexture(canvas), { colorSpace: THREE.SRGBColorSpace, anisotropy: 8 }), [canvas]);
  useEffect(() => () => texture.dispose(), [texture]);
  const v = a?.values ?? {};
  const key = `${a?.status}|${v.o2}|${v.air}|${v.sair}|${v.vac}`;
  useEffect(() => {
    const g = canvas.getContext("2d");
    const w = 512;
    const h = 340;
    g.fillStyle = "#eef1f4";
    g.fillRect(0, 0, w, h);
    g.fillStyle = "#123f4a";
    g.fillRect(0, 0, w, 54);
    g.fillStyle = "#ffffff";
    g.font = `700 26px ${FONT}`;
    g.textBaseline = "middle";
    g.fillText("MEDICAL GASES · THEATRES 1-6", 18, 28);
    const gauges = [
      ["O2", v.o2, "bar", 0, 6, [3.8, 3.6], "#ffffff", "#1d6fd6"],
      ["AIR", v.air, "bar", 0, 6, [3.7, 3.5], "#1b1b1b", "#f4f4f4"],
      ["SURG AIR", v.sair, "bar", 0, 10, [6.5, 6.2], "#1b1b1b", "#f4f4f4"],
      ["VAC", v.vac, "kPa", -100, 0, [-52, -47], "#f2c230", "#1b1b1b"],
    ];
    gauges.forEach(([name, val, unit, lo, hi, [warn, alarm], band, ink], i) => {
      const cx = 66 + i * 126;
      const cy = 170;
      const s = readingState(val, warn, alarm);
      g.fillStyle = "#ffffff";
      g.beginPath();
      g.arc(cx, cy, 52, 0, Math.PI * 2);
      g.fill();
      g.lineWidth = 7;
      g.strokeStyle = band;
      g.beginPath();
      g.arc(cx, cy, 52, 0, Math.PI * 2);
      g.stroke();
      g.strokeStyle = "#2b3440";
      g.lineWidth = 2;
      g.beginPath();
      g.arc(cx, cy, 44, Math.PI * 0.75, Math.PI * 2.25);
      g.stroke();
      const k = THREE.MathUtils.clamp(((val ?? lo) - lo) / (hi - lo), 0, 1);
      const ang = Math.PI * 0.75 + k * Math.PI * 1.5;
      g.strokeStyle = s === "ok" ? "#d23b3b" : "#ff3b5c";
      g.lineWidth = 4;
      g.beginPath();
      g.moveTo(cx, cy);
      g.lineTo(cx + Math.cos(ang) * 40, cy + Math.sin(ang) * 40);
      g.stroke();
      g.fillStyle = ink === "#f4f4f4" ? "#1b1b1b" : ink;
      g.font = `700 20px ${FONT}`;
      g.textAlign = "center";
      g.fillStyle = "#24303c";
      g.fillText(name, cx, 96);
      g.font = `700 22px ${FONT}`;
      g.fillText(`${val ?? "–"} ${unit}`, cx, 250);
      g.fillStyle = s === "alarm" ? "#ff3b5c" : s === "warn" ? "#ffb020" : "#22c55e";
      g.beginPath();
      g.arc(cx, 292, 13, 0, Math.PI * 2);
      g.fill();
      g.textAlign = "left";
    });
    texture.needsUpdate = true;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, texture]);
  return (
    <mesh position={[11.1, L1 + 1.6, BACK.pod + 0.066]}>
      <planeGeometry args={[1.22, 0.81]} />
      <meshBasicMaterial map={texture} toneMapped={false} color={hdr("#ffffff", 1.05)} />
    </mesh>
  );
}

/** The theatre list board in the hub: each theatre's case and its state. */
function ListBoard({ assets }) {
  const canvas = useMemo(() => Object.assign(document.createElement("canvas"), { width: 512, height: 312 }), []);
  const texture = useMemo(() => Object.assign(new THREE.CanvasTexture(canvas), { colorSpace: THREE.SRGBColorSpace, anisotropy: 8 }), [canvas]);
  useEffect(() => () => texture.dispose(), [texture]);
  const states = THEATRES.map((t) => {
    const air = assets?.[t.id]?.status ?? "ok";
    const an = assets?.[`AN-T${t.n}`]?.status ?? "ok";
    return an !== "ok" ? "hold" : air;
  });
  const key = states.join("|");
  useEffect(() => {
    const g = canvas.getContext("2d");
    g.fillStyle = "#07121a";
    g.fillRect(0, 0, 512, 312);
    g.fillStyle = "#1fd1c1";
    g.font = `700 24px ${FONT}`;
    g.textBaseline = "middle";
    g.fillText("THEATRE LIST · TODAY", 18, 26);
    THEATRES.forEach((t, i) => {
      const y = 70 + i * 40;
      const s = states[i];
      g.fillStyle = "#ffffff";
      g.font = `700 21px ${FONT}`;
      g.fillText(`T${t.n}`, 18, y);
      g.fillStyle = "#b9cbd8";
      g.font = `500 20px ${FONT}`;
      g.fillText(PROCS[i], 62, y);
      const [label, color] = s === "hold" ? ["ON HOLD", "#ffb020"] : s === "alarm" ? ["AIR ALARM", "#ff3b5c"] : s === "warn" ? ["AIR CHECK", "#ffb020"] : ["IN USE", "#2ee6a8"];
      g.fillStyle = color;
      rr(g, 384, y - 15, 112, 30, 15);
      g.fill();
      g.fillStyle = "#06121b";
      g.font = `700 16px ${FONT}`;
      g.textAlign = "center";
      g.fillText(label, 440, y + 1);
      g.textAlign = "left";
    });
    texture.needsUpdate = true;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, texture]);
  return (
    <mesh position={[12.95, L1 + 2.0, BACK.pod + 0.066]}>
      <planeGeometry args={[1.56, 0.95]} />
      <meshBasicMaterial map={texture} toneMapped={false} color={hdr("#ffffff", 1.15)} />
    </mesh>
  );
}

/** The sterilisers' status lights: ST-03 and ST-07 are live records (a failed Bowie-Dick test turns them red). */
function SteriliserLights({ assets }) {
  const ref = useRef();
  const items = useMemo(() => STERILISERS.map((s) => ({ p: [s.x - 0.12, L1 + (s.small ? 1.62 : 1.86), STER_Z + 0.375], s: [0.62, 0.06, 0.02], c: hdr(STATUS.ok, 1.6) })), []);
  const scratch = useMemo(() => new THREE.Color(), []);
  useFrame(({ clock }) => {
    const mesh = ref.current;
    if (!mesh?.instanceColor) return;
    STERILISERS.forEach((s, i) => {
      const st = assets?.[s.id]?.status ?? "ok";
      const k = st === "ok" ? 1.7 : 1.2 + (Math.sin(clock.elapsedTime * 6 + i) + 1) * 1.3;
      scratch.set(st === "alarm" ? STATUS.alarm : st === "warn" ? STATUS.warn : STATUS.ok).multiplyScalar(k);
      mesh.setColorAt(i, scratch);
    });
    mesh.instanceColor.needsUpdate = true;
  });
  return <Batch ref={ref} items={items} geometry={GEO.box} material={MAT.glow} receive={false} />;
}

const carmGeo = new THREE.TorusGeometry(0.92, 0.1, 12, 64, Math.PI * 1.25);

function CathLab() {
  const tex = useCanvasTexture(
    512,
    256,
    (g, w, h) => {
      g.fillStyle = "#04070a";
      g.fillRect(0, 0, w, h);
      const tile = (x, y, tw, th, draw) => {
        g.save();
        g.translate(x, y);
        g.fillStyle = "#0b1117";
        g.fillRect(2, 2, tw - 4, th - 4);
        draw(tw, th);
        g.restore();
      };
      const angio = (tw, th) => {
        const grad = g.createRadialGradient(tw / 2, th / 2, 4, tw / 2, th / 2, tw / 1.6);
        grad.addColorStop(0, "#9aa3ab");
        grad.addColorStop(1, "#1a1f25");
        g.fillStyle = grad;
        g.fillRect(4, 4, tw - 8, th - 8);
        g.strokeStyle = "#11161b";
        g.lineWidth = 4;
        g.beginPath();
        g.moveTo(tw * 0.5, 10);
        g.bezierCurveTo(tw * 0.3, th * 0.4, tw * 0.7, th * 0.5, tw * 0.45, th - 10);
        g.moveTo(tw * 0.42, th * 0.35);
        g.bezierCurveTo(tw * 0.62, th * 0.42, tw * 0.75, th * 0.6, tw * 0.85, th * 0.8);
        g.stroke();
      };
      tile(0, 0, 170, 128, angio);
      tile(170, 0, 170, 128, angio);
      tile(340, 0, 172, 128, (tw, th) => {
        g.strokeStyle = "#39ff88";
        g.lineWidth = 2;
        g.beginPath();
        for (let x = 6; x < tw - 6; x++) {
          const ph = (x % 42) / 42;
          const yv = ph > 0.42 && ph < 0.47 ? -26 : ph > 0.47 && ph < 0.5 ? 14 : Math.sin(ph * 6.28) * 2;
          g.lineTo(x, th / 2 + yv);
        }
        g.stroke();
      });
      tile(0, 128, 256, 128, angio);
      tile(256, 128, 256, 128, (tw, th) => {
        g.fillStyle = "#39ff88";
        g.font = `700 34px ${FONT}`;
        g.fillText("HR 72", 18, 46);
        g.fillStyle = "#ff5a7a";
        g.fillText("ABP 118/76", 18, 92);
        void tw;
        void th;
      });
    },
    [],
  );
  return (
    <group>
      <mesh geometry={carmGeo} position={[37.3, L1 + 1.08, 6.6]} rotation={[0, Math.PI / 2, -Math.PI * 0.625]} castShadow>
        <meshStandardMaterial color="#f1f4f7" roughness={0.35} />
      </mesh>
      <group position={[39.7, L1 + 2.5, 5.6]} rotation-y={-0.7}>
        <mesh>
          <boxGeometry args={[2.1, 1.12, 0.08]} />
          <meshStandardMaterial color="#1a222c" roughness={0.4} />
        </mesh>
        <mesh position-z={0.045}>
          <planeGeometry args={[2.0, 1.0]} />
          <meshBasicMaterial map={tex} toneMapped={false} color={hdr("#ffffff", 1.2)} />
        </mesh>
      </group>
    </group>
  );
}

export default function Theatres({ assets, lens, quality }) {
  return (
    <group>
      <LightsAndCanopies assets={assets} />
      <Airflow assets={assets} lens={lens} quality={quality} />
      <WallDisplays />
      <AnaesthesiaScreens assets={assets} />
      <SteriliserLights assets={assets} />
      {THEATRES.map((t) => {
        const an = assets?.[`AN-T${t.n}`];
        const air = assets?.[t.id];
        return (
          <group key={t.id}>
            <OTPanel t={t} a={air} />
            <TheatreSign t={t} kind={an && an.status !== "ok" ? "hold" : air?.status === "alarm" ? "air" : "use"} />
          </group>
        );
      })}
      <GasPanel a={assets?.["MGP-OT"]} />
      <ListBoard assets={assets} />
      <CathLab />
    </group>
  );
}
