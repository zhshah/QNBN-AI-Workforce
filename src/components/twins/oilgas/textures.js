import * as THREE from "three";
import { rng } from "./kit.js";

// Every texture is drawn here, in code (no downloads): the sea's ripples, wall cladding, deck grating, the helideck's
// markings, the quarters' windows, sand, signs and soft sprites for lights, smoke and gas.

const canvas = (w, h = w) => {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  return [c, c.getContext("2d")];
};
const texture = (c, { repeat = true, srgb = true, aniso = 8 } = {}) => {
  const t = new THREE.CanvasTexture(c);
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = aniso;
  t.needsUpdate = true;
  return t;
};
/** A normal map from a height field h(x, y) (size × size, tiling). */
function normalMap(size, h, strength) {
  const [c, g] = canvas(size);
  const img = g.createImageData(size, size);
  const at = (x, y) => h[((y + size) % size) * size + ((x + size) % size)];
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const dx = (at(x + 1, y) - at(x - 1, y)) * strength;
      const dy = (at(x, y + 1) - at(x, y - 1)) * strength;
      const l = Math.hypot(dx, dy, 1);
      const i = (y * size + x) * 4;
      img.data[i] = ((-dx / l) * 0.5 + 0.5) * 255;
      img.data[i + 1] = ((dy / l) * 0.5 + 0.5) * 255;
      img.data[i + 2] = ((1 / l) * 0.5 + 0.5) * 255;
      img.data[i + 3] = 255;
    }
  g.putImageData(img, 0, 0);
  return texture(c, { srgb: false });
}

/** Small ripples on the sea: a sum of tiling sine waves. */
function water(size = 256) {
  const R = rng(11);
  const waves = [];
  for (let i = 0; i < 34; i++) {
    const f = 2 + i * 0.85;
    const kx = Math.round((R() * 2 - 1) * f);
    const ky = Math.round((R() * 2 - 1) * f);
    if (!kx && !ky) continue;
    waves.push([kx, ky, 1 / Math.hypot(kx, ky) ** 1.15, R() * Math.PI * 2]);
  }
  const h = new Float32Array(size * size);
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      let s = 0;
      for (const [kx, ky, a, p] of waves) s += a * Math.sin(((kx * x + ky * y) / size) * Math.PI * 2 + p);
      h[y * size + x] = s;
    }
  return normalMap(size, h, 9);
}

/** Trapezoidal steel cladding, one rib per tile (0.6 m). */
function ribs() {
  const size = 64;
  const h = new Float32Array(size * size);
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const u = x / size;
      h[y * size + x] = u < 0.32 ? 0 : u < 0.42 ? (u - 0.32) / 0.1 : u < 0.72 ? 1 : u < 0.82 ? 1 - (u - 0.72) / 0.1 : 0;
    }
  const t = normalMap(size, h, 2.2);
  t.repeat.set(1 / 0.6, 1 / 0.6);
  return t;
}

/** Deck grating: dark bearing bars every 3 cm, cross bars every 10 cm (a 1.2 m tile). */
function grating() {
  const [c, g] = canvas(256);
  g.fillStyle = "#b9bec2";
  g.fillRect(0, 0, 256, 256);
  g.fillStyle = "#6e747a";
  for (let x = 0; x < 256; x += 6) g.fillRect(x, 0, 3, 256);
  g.fillStyle = "#8f959b";
  for (let y = 0; y < 256; y += 21) g.fillRect(0, y, 256, 2);
  const R = rng(5);
  for (let i = 0; i < 900; i++) {
    g.fillStyle = `rgba(${R() < 0.5 ? "40,30,20" : "200,200,190"},${R() * 0.12})`;
    g.fillRect(R() * 256, R() * 256, 2 + R() * 14, 2 + R() * 14);
  }
  const t = texture(c);
  t.repeat.set(1 / 1.2, 1 / 1.2);
  return t;
}

/** The helideck: dark green, a yellow perimeter line, the yellow touchdown circle, a white H, the landing net, markings. */
function helideck() {
  const S = 1024;
  const [c, g] = canvas(S);
  const m = S / 23.2;
  const cx = S / 2;
  const oct = (r) => {
    g.beginPath();
    for (let i = 0; i < 8; i++) {
      const a = Math.PI / 8 + (i * Math.PI) / 4;
      g[i ? "lineTo" : "moveTo"](cx + Math.cos(a) * r, cx + Math.sin(a) * r);
    }
    g.closePath();
  };
  g.fillStyle = "#24402b";
  g.fillRect(0, 0, S, S);
  const R = rng(3);
  for (let i = 0; i < 2600; i++) {
    g.fillStyle = `rgba(${R() < 0.5 ? "10,20,12" : "90,120,96"},${R() * 0.08})`;
    g.beginPath();
    g.arc(R() * S, R() * S, 1 + R() * 9, 0, Math.PI * 2);
    g.fill();
  }
  // perimeter line
  oct(11.2 * m);
  g.lineWidth = 0.42 * m;
  g.strokeStyle = "#f4c21b";
  g.stroke();
  // landing net (rope grid) under the circle
  g.save();
  g.beginPath();
  g.arc(cx, cx, 6.6 * m, 0, Math.PI * 2);
  g.clip();
  g.strokeStyle = "rgba(15,22,16,0.75)";
  g.lineWidth = 3;
  for (let k = -7; k <= 7; k += 0.5) {
    g.beginPath();
    g.moveTo(cx + k * m, 0);
    g.lineTo(cx + k * m, S);
    g.moveTo(0, cx + k * m);
    g.lineTo(S, cx + k * m);
    g.stroke();
  }
  g.restore();
  g.beginPath();
  g.arc(cx, cx, 6.6 * m, 0, Math.PI * 2);
  g.strokeStyle = "rgba(15,22,16,0.8)";
  g.lineWidth = 5;
  g.stroke();
  // touchdown / positioning circle: yellow, 1 m wide
  g.beginPath();
  g.arc(cx, cx, 5.75 * m, 0, Math.PI * 2);
  g.lineWidth = 1.0 * m;
  g.strokeStyle = "#f4c21b";
  g.stroke();
  // the H, white, 4 m by 3 m
  g.fillStyle = "#f2f2ee";
  const hw = 3 * m;
  const hh = 4 * m;
  const bar = 0.75 * m;
  g.fillRect(cx - hw / 2, cx - hh / 2, bar, hh);
  g.fillRect(cx + hw / 2 - bar, cx - hh / 2, bar, hh);
  g.fillRect(cx - hw / 2, cx - bar / 2, hw, bar);
  // name, maximum mass and D-value
  g.font = `bold ${1.5 * m}px Segoe UI, Arial, sans-serif`;
  g.textAlign = "center";
  g.textBaseline = "middle";
  g.fillText("NFA", cx, cx - 8.4 * m);
  g.font = `bold ${1.1 * m}px Segoe UI, Arial, sans-serif`;
  g.fillText("12.8t", cx - 7.6 * m, cx + 0.2 * m);
  g.fillText("D 20.9", cx + 7.6 * m, cx + 0.2 * m);
  // obstacle-free sector chevron
  g.save();
  g.translate(cx, cx + 9.6 * m);
  g.fillStyle = "#111";
  g.beginPath();
  g.moveTo(-1.6 * m, 0.9 * m);
  g.lineTo(0, -0.5 * m);
  g.lineTo(1.6 * m, 0.9 * m);
  g.lineTo(1.0 * m, 0.9 * m);
  g.lineTo(0, 0.05 * m);
  g.lineTo(-1.0 * m, 0.9 * m);
  g.fill();
  g.restore();
  return texture(c, { repeat: false });
}

/** The safety net round the helideck: dark rope mesh, see-through. */
function net() {
  const [c, g] = canvas(128);
  g.clearRect(0, 0, 128, 128);
  g.strokeStyle = "rgba(30,34,30,1)";
  g.lineWidth = 3;
  for (let k = 0; k <= 128; k += 16) {
    g.beginPath();
    g.moveTo(k, 0);
    g.lineTo(k, 128);
    g.moveTo(0, k);
    g.lineTo(128, k);
    g.stroke();
  }
  const t = texture(c);
  t.repeat.set(1 / 0.6, 1 / 0.6);
  return t;
}

/** The quarters' facade: white panels and window rows (64 m × 5 storeys). The emissive map holds, per window, a random
 * value in red (lit when below the share of people on board) and the glass in green. */
function facade(storeys = 5, storey = 3.3) {
  const W = 1024;
  const H = 256;
  const pxm = W / 64;
  const pym = H / (storeys * storey);
  const [c, g] = canvas(W, H);
  const [e, ge] = canvas(W, H);
  g.fillStyle = "#e7e6e0";
  g.fillRect(0, 0, W, H);
  ge.fillStyle = "#000";
  ge.fillRect(0, 0, W, H);
  g.fillStyle = "rgba(120,125,130,0.35)";
  for (let x = 0; x < 64; x += 1.2) g.fillRect(x * pxm, 0, 1, H);
  const R = rng(17);
  for (let f = 0; f < storeys; f++) {
    const y0 = H - (f + 1) * storey * pym;
    g.fillStyle = "rgba(110,115,120,0.55)";
    g.fillRect(0, y0, W, 2);
    for (let x = 0.6; x < 63; x += 1.8) {
      const wx = x * pxm;
      const wy = y0 + (storey - 1.0 - 1.25) * pym;
      const ww = 1.1 * pxm;
      const wh = 1.25 * pym;
      g.fillStyle = "#9aa3ab";
      g.fillRect(wx - 2, wy - 2, ww + 4, wh + 4);
      const sky = 18 + R() * 30;
      g.fillStyle = `rgb(${sky},${sky + 14},${sky + 30})`;
      g.fillRect(wx, wy, ww, wh);
      g.fillStyle = "rgba(255,255,255,0.25)";
      g.fillRect(wx, wy, ww, 2);
      const v = Math.floor(R() * 250);
      ge.fillStyle = `rgb(${v},255,0)`;
      ge.fillRect(wx, wy, ww, wh);
    }
  }
  const map = texture(c);
  const emissive = texture(e, { srgb: false });
  for (const t of [map, emissive]) t.repeat.set(1 / 64, 1 / (storeys * storey));
  return { map, emissive };
}

/** Sand on the seabed (colour) and its ripples (normal map). */
function sand() {
  const S = 512;
  const [c, g] = canvas(S);
  const img = g.createImageData(S, S);
  const R = rng(23);
  const h = new Float32Array(S * S);
  const waves = Array.from({ length: 9 }, (_, i) => [Math.round(6 + R() * 10), Math.round((R() * 2 - 1) * 3), 1 / (1 + i), R() * 6.28]);
  for (let y = 0; y < S; y++)
    for (let x = 0; x < S; x++) {
      let s = 0;
      for (const [kx, ky, a, p] of waves) s += a * Math.sin(((kx * x + ky * y) / S) * Math.PI * 2 + p + Math.sin((y / S) * 6.28 * 2) * 1.5);
      h[y * S + x] = s;
      const n = R();
      const i = (y * S + x) * 4;
      const l = 0.82 + s * 0.04 + n * 0.12;
      img.data[i] = 186 * l;
      img.data[i + 1] = 170 * l;
      img.data[i + 2] = 132 * l;
      img.data[i + 3] = 255;
    }
  g.putImageData(img, 0, 0);
  for (let i = 0; i < 260; i++) {
    g.fillStyle = `rgba(${R() < 0.5 ? "70,66,52" : "220,210,180"},${R() * 0.25})`;
    g.beginPath();
    g.arc(R() * S, R() * S, 1 + R() * 3, 0, Math.PI * 2);
    g.fill();
  }
  const map = texture(c);
  const normal = normalMap(S, h, 1.4);
  for (const t of [map, normal]) t.repeat.set(1 / 9, 1 / 9);
  return { map, normal };
}

/** A soft round glow (lights) and a cloudy puff (smoke, gas, spray). */
function glow() {
  const [c, g] = canvas(128);
  const r = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  r.addColorStop(0, "rgba(255,255,255,1)");
  r.addColorStop(0.08, "rgba(255,255,255,0.85)");
  r.addColorStop(0.25, "rgba(255,255,255,0.28)");
  r.addColorStop(0.55, "rgba(255,255,255,0.07)");
  r.addColorStop(1, "rgba(255,255,255,0)");
  g.fillStyle = r;
  g.fillRect(0, 0, 128, 128);
  return texture(c, { repeat: false, srgb: false });
}
function puff() {
  const [c, g] = canvas(128);
  const R = rng(31);
  for (let i = 0; i < 26; i++) {
    const x = 64 + (R() - 0.5) * 50;
    const y = 64 + (R() - 0.5) * 50;
    const rr = 18 + R() * 30;
    const grad = g.createRadialGradient(x, y, 0, x, y, rr);
    grad.addColorStop(0, `rgba(255,255,255,${0.16 + R() * 0.12})`);
    grad.addColorStop(1, "rgba(255,255,255,0)");
    g.fillStyle = grad;
    g.fillRect(0, 0, 128, 128);
  }
  const mask = g.createRadialGradient(64, 64, 20, 64, 64, 64);
  mask.addColorStop(0, "rgba(0,0,0,0)");
  mask.addColorStop(1, "rgba(0,0,0,1)");
  g.globalCompositeOperation = "destination-out";
  g.fillStyle = mask;
  g.fillRect(0, 0, 128, 128);
  return texture(c, { repeat: false, srgb: false });
}

/** A painted sign: lines of text on a background (platform names, the operator's name, the vessel's name). */
export function sign(lines, { w = 1024, h = 256, bg = "#ffffff", fg = "#13325c", font = "bold 150px Segoe UI, Arial, sans-serif", logo = false } = {}) {
  const [c, g] = canvas(w, h);
  if (bg) {
    g.fillStyle = bg;
    g.fillRect(0, 0, w, h);
  } else g.clearRect(0, 0, w, h);
  g.fillStyle = fg;
  g.textAlign = "center";
  g.textBaseline = "middle";
  const list = Array.isArray(lines) ? lines : [lines];
  let x = w / 2;
  if (logo) {
    // the operator's mark: a star over a flame
    const s = h * 0.36;
    const lx = h * 0.55;
    g.save();
    g.translate(lx, h / 2);
    g.fillStyle = "#c8102e";
    g.beginPath();
    for (let i = 0; i < 16; i++) {
      const a = (i * Math.PI) / 8 - Math.PI / 2;
      const r = i % 2 ? s * 0.45 : s;
      g.lineTo(Math.cos(a) * r, Math.sin(a) * r);
    }
    g.closePath();
    g.fill();
    g.restore();
    x = w / 2 + h * 0.4;
    g.fillStyle = fg;
  }
  list.forEach((line, i) => {
    g.font = typeof font === "string" ? font : font[i];
    g.fillText(line, x, (h * (i + 0.5)) / list.length);
  });
  return texture(c, { repeat: false });
}

export function makeTextures() {
  const s = sand();
  const f = facade();
  return {
    water: water(),
    ribs: ribs(),
    grating: grating(),
    helideck: helideck(),
    net: net(),
    facade: f.map,
    facadeLit: f.emissive,
    sand: s.map,
    sandNormal: s.normal,
    glow: glow(),
    puff: puff(),
  };
}
export const disposeAll = (obj) => Object.values(obj).forEach((t) => t?.dispose?.());
