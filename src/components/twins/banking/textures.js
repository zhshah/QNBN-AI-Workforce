// Every texture of the ATM twin, drawn on canvases at run time (no downloads): the bank's emblem and wordmark, brushed
// steel, the polished stone floor, the fluted navy wall, the screen's live UI, banknotes, the bank card and labels.
import * as THREE from "three";

export const BRAND = {
  navy: "#0c192d",
  navy2: "#13294a",
  navy3: "#1d3a63",
  accent: "#23426b",
  accent2: "#3d6192",
  gold: "#a8864a",
  goldLight: "#e9cf8f",
  goldDeep: "#6f5428",
  ivory: "#f5efe2",
};
export const SERIF = '"Cormorant Garamond", "Palatino Linotype", "Book Antiqua", Palatino, Georgia, serif';
export const SANS = '"Segoe UI", "Helvetica Neue", Arial, sans-serif';
export const ARABIC = '"Segoe UI", "Sakkal Majalla", Tahoma, Arial, sans-serif';

// Banknotes of the fifth series (2020): violet 500, brown 200, green-teal 100, pink-red 50 (sizes in metres).
export const NOTES = {
  500: { color: "#6b4a9b", deep: "#3e2a63", light: "#b9a2dc", size: [0.17, 0.074] },
  200: { color: "#9a5a32", deep: "#5c3219", light: "#e2b48c", size: [0.161, 0.073] },
  100: { color: "#2c8a6c", deep: "#14523f", light: "#9fd6c1", size: [0.158, 0.072] },
  50: { color: "#c24d6b", deep: "#7a2238", light: "#f1a9bb", size: [0.152, 0.071] },
};

let seed = 1;
const rand = () => {
  seed = (seed * 16807) % 2147483647;
  return (seed - 1) / 2147483646;
};
const reseed = (s) => {
  seed = Math.max(1, Math.floor(s) % 2147483646);
};

function make(w, h) {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  return [c, c.getContext("2d")];
}

function texture(c, { srgb = true, repeat = null, aniso = 8, flipY = true } = {}) {
  const t = new THREE.CanvasTexture(c);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = aniso;
  t.flipY = flipY;
  if (repeat) {
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(repeat[0], repeat[1]);
  }
  return t;
}

function roundRect(g, x, y, w, h, r) {
  const rr = Math.min(r, w / 2, h / 2);
  g.beginPath();
  g.moveTo(x + rr, y);
  g.arcTo(x + w, y, x + w, y + h, rr);
  g.arcTo(x + w, y + h, x, y + h, rr);
  g.arcTo(x, y + h, x, y, rr);
  g.arcTo(x, y, x + w, y, rr);
  g.closePath();
}

function spaced(g, px) {
  if ("letterSpacing" in g) g.letterSpacing = `${px}px`;
}

export function goldGradient(g, x0, y0, x1, y1) {
  const gr = g.createLinearGradient(x0, y0, x1, y1);
  gr.addColorStop(0, "#f6e2a8");
  gr.addColorStop(0.35, "#d8b46a");
  gr.addColorStop(0.62, "#a8864a");
  gr.addColorStop(1, "#e4c47f");
  return gr;
}

/** The four-pointed star of the emblem (long vertical and horizontal rays, short diagonals). */
function star(g, cx, cy, r, inner = 0.16) {
  g.beginPath();
  const pts = 16;
  for (let i = 0; i < pts; i++) {
    const a = (i / pts) * Math.PI * 2 - Math.PI / 2;
    const k = i % 4 === 0 ? 1 : i % 4 === 2 ? 0.42 : inner;
    const x = cx + Math.cos(a) * r * k;
    const y = cy + Math.sin(a) * r * k;
    if (i === 0) g.moveTo(x, y);
    else g.lineTo(x, y);
  }
  g.closePath();
  g.fill();
}

/**
 * The bank's emblem: an arched gateway over two sweeping waves and the guiding star, after the Al Thuraya mark. `x, y` its
 * top-left corner, `s` its height (it is about 1.15 s wide), `fill` a colour or gradient.
 */
export function drawEmblem(g, x, y, s, fill) {
  g.save();
  g.translate(x, y);
  g.scale(s, s);
  g.fillStyle = fill;
  g.strokeStyle = fill;
  g.lineCap = "butt";
  g.lineJoin = "miter";
  // The gateway: an ogee arch drawn as a thick band.
  g.lineWidth = 0.062;
  g.beginPath();
  g.moveTo(0.34, 0.69);
  g.lineTo(0.34, 0.36);
  g.bezierCurveTo(0.34, 0.22, 0.47, 0.17, 0.51, 0.035);
  g.bezierCurveTo(0.55, 0.17, 0.68, 0.22, 0.68, 0.36);
  g.lineTo(0.68, 0.66);
  g.stroke();
  // The inner pier and the two outer piers.
  g.lineWidth = 0.05;
  g.beginPath();
  g.moveTo(0.555, 0.25);
  g.lineTo(0.555, 0.64);
  g.stroke();
  g.lineWidth = 0.044;
  g.beginPath();
  g.moveTo(0.245, 0.44);
  g.lineTo(0.245, 0.74);
  g.moveTo(0.78, 0.43);
  g.lineTo(0.78, 0.7);
  g.stroke();
  // Two waves sweeping under the gateway.
  const wave = (y0, lift, thick) => {
    g.beginPath();
    g.moveTo(0.02, y0 + 0.16);
    g.bezierCurveTo(0.26, y0 - lift, 0.52, y0 - lift * 0.6, 0.74, y0 + 0.02);
    g.bezierCurveTo(0.86, y0 + 0.06, 0.98, y0 + 0.02, 1.1, y0 - 0.1);
    g.bezierCurveTo(1.0, y0 + 0.06 + thick, 0.86, y0 + 0.12 + thick, 0.7, y0 + 0.08 + thick);
    g.bezierCurveTo(0.5, y0 + 0.02 + thick, 0.26, y0 + 0.02 + thick, 0.02, y0 + 0.16);
    g.closePath();
    g.fill();
  };
  wave(0.72, 0.12, 0.05);
  wave(0.84, 0.1, 0.045);
  // The star.
  star(g, 0.94, 0.2, 0.16);
  g.restore();
}

/** Brushed stainless steel: fine streaks for the roughness and bump maps (grey, linear). */
export function brushedTexture() {
  const size = 1024;
  const [c, g] = make(size, size);
  g.fillStyle = "#8a8a8a";
  g.fillRect(0, 0, size, size);
  reseed(11);
  for (let i = 0; i < 14000; i++) {
    const y = rand() * size;
    const x = rand() * size;
    const len = 60 + rand() * 520;
    const v = Math.round(138 + (rand() - 0.5) * 90);
    g.strokeStyle = `rgba(${v},${v},${v},${0.12 + rand() * 0.38})`;
    g.lineWidth = 0.4 + rand() * 1.1;
    g.beginPath();
    g.moveTo(x, y);
    g.lineTo(x + len, y + (rand() - 0.5) * 0.8);
    g.stroke();
    if (x + len > size) {
      g.beginPath();
      g.moveTo(x - size, y);
      g.lineTo(x + len - size, y);
      g.stroke();
    }
  }
  return texture(c, { srgb: false, repeat: [1, 1], aniso: 8 });
}

/** Polished dark stone floor in 0.9 m tiles (4 × 4 in the texture): the colour and a roughness map (joints are matt). */
export function floorTextures() {
  const size = 2048;
  const tiles = 4;
  const cell = size / tiles;
  const [c, g] = make(size, size);
  const [rc, rg] = make(512, 512);
  reseed(29);
  for (let ty = 0; ty < tiles; ty++) {
    for (let tx = 0; tx < tiles; tx++) {
      const x0 = tx * cell;
      const y0 = ty * cell;
      const shade = 34 + rand() * 10;
      const base = g.createLinearGradient(x0, y0, x0 + cell, y0 + cell);
      base.addColorStop(0, `rgb(${shade + 2},${shade},${shade - 2})`);
      base.addColorStop(1, `rgb(${shade - 4},${shade - 5},${shade - 6})`);
      g.fillStyle = base;
      g.fillRect(x0, y0, cell, cell);
      // Cloudy mottling.
      for (let i = 0; i < 70; i++) {
        const r = 20 + rand() * 90;
        const gx = x0 + rand() * cell;
        const gy = y0 + rand() * cell;
        const v = rand() > 0.5 ? 255 : 0;
        const gr = g.createRadialGradient(gx, gy, 0, gx, gy, r);
        gr.addColorStop(0, `rgba(${v},${v},${v},${0.035 + rand() * 0.03})`);
        gr.addColorStop(1, `rgba(${v},${v},${v},0)`);
        g.fillStyle = gr;
        g.fillRect(gx - r, gy - r, r * 2, r * 2);
      }
      // Veins: wandering lines, some fine and bright, some soft and wide.
      g.save();
      g.beginPath();
      g.rect(x0, y0, cell, cell);
      g.clip();
      const veins = 3 + Math.floor(rand() * 4);
      const angle = rand() * Math.PI;
      for (let v = 0; v < veins; v++) {
        let px = x0 + rand() * cell;
        let py = y0 + rand() * cell;
        let a = angle + (rand() - 0.5) * 0.9;
        const wide = rand() > 0.55;
        g.strokeStyle = wide ? `rgba(205,198,186,${0.05 + rand() * 0.06})` : `rgba(226,220,208,${0.18 + rand() * 0.3})`;
        g.lineWidth = wide ? 5 + rand() * 9 : 0.7 + rand() * 1.6;
        g.filter = wide ? "blur(3px)" : "blur(0.4px)";
        g.beginPath();
        g.moveTo(px, py);
        const steps = 40 + Math.floor(rand() * 40);
        for (let s = 0; s < steps; s++) {
          a += (rand() - 0.5) * 0.5;
          px += Math.cos(a) * 14;
          py += Math.sin(a) * 14;
          g.lineTo(px, py);
          if (rand() > 0.93) {
            g.moveTo(px, py);
          }
        }
        g.stroke();
      }
      g.filter = "none";
      g.restore();
    }
  }
  // Joints.
  g.fillStyle = "rgba(8,8,9,0.9)";
  for (let i = 0; i <= tiles; i++) {
    g.fillRect(i * cell - 1.5, 0, 3, size);
    g.fillRect(0, i * cell - 1.5, size, 3);
  }
  // Roughness: polished stone, matt joints.
  rg.fillStyle = "rgb(70,70,70)";
  rg.fillRect(0, 0, 512, 512);
  const rcell = 512 / tiles;
  rg.fillStyle = "rgb(255,255,255)";
  for (let i = 0; i <= tiles; i++) {
    rg.fillRect(i * rcell - 1, 0, 2, 512);
    rg.fillRect(0, i * rcell - 1, 512, 2);
  }
  return { map: texture(c, { repeat: [1, 1], aniso: 16 }), roughness: texture(rc, { srgb: false, repeat: [1, 1], aniso: 8 }) };
}

/** The denomination tag on a cassette's handle: "QAR 500" on the note's colour. */
export function denomTexture(value) {
  const n = NOTES[value];
  const [c, g] = make(256, 96);
  roundRect(g, 4, 4, 248, 88, 14);
  g.fillStyle = n.color;
  g.fill();
  g.strokeStyle = "rgba(255,255,255,0.7)";
  g.lineWidth = 3;
  g.stroke();
  g.fillStyle = "#ffffff";
  g.font = `700 30px ${SANS}`;
  g.fillText("QAR", 20, 60);
  g.font = `800 52px ${SANS}`;
  g.textAlign = "right";
  g.fillText(String(value), 236, 68);
  return texture(c, { aniso: 4 });
}

/** The emblem alone, gold on transparent (the safe door's inlay). */
export function emblemTexture() {
  const [c, g] = make(512, 448);
  drawEmblem(g, 6, 8, 400, goldGradient(g, 0, 0, 0, 448));
  return texture(c, { aniso: 8 });
}

/** A printed receipt: the bank's name, a few lines of figures. */
export function receiptTexture() {
  const [c, g] = make(128, 256);
  g.fillStyle = "#f7f5ef";
  g.fillRect(0, 0, 128, 256);
  g.fillStyle = "#2a2f38";
  g.font = `700 13px ${SANS}`;
  g.textAlign = "center";
  g.fillText("AL THURAYA", 64, 22);
  g.font = `500 9px ${SANS}`;
  g.fillText("CASH WITHDRAWAL", 64, 38);
  g.textAlign = "left";
  g.fillStyle = "rgba(40,46,56,0.75)";
  for (let i = 0; i < 9; i++) {
    g.fillRect(12, 56 + i * 18, 40 + ((i * 37) % 50), 4);
    g.fillRect(92, 56 + i * 18, 24, 4);
  }
  g.font = `700 14px ${SANS}`;
  g.fillStyle = "#2a2f38";
  g.fillText("QAR 1,000.00", 14, 240);
  return texture(c, { aniso: 4 });
}

/** Light travertine for the pod's fins and the mall wall: horizontal bands and pores, in 1.2 m panels. */
export function stoneTexture() {
  const size = 1024;
  const [c, g] = make(size, size);
  g.fillStyle = "#cdbfa6";
  g.fillRect(0, 0, size, size);
  reseed(53);
  for (let i = 0; i < 260; i++) {
    const y = rand() * size;
    const h = 2 + rand() * 18;
    const tone = rand() > 0.5 ? `rgba(240,230,212,${0.12 + rand() * 0.2})` : `rgba(150,128,98,${0.08 + rand() * 0.14})`;
    g.fillStyle = tone;
    g.filter = `blur(${1 + rand() * 3}px)`;
    g.fillRect(-20, y, size + 40, h);
  }
  g.filter = "none";
  for (let i = 0; i < 2400; i++) {
    const x = rand() * size;
    const y = rand() * size;
    g.fillStyle = `rgba(110,92,70,${0.12 + rand() * 0.3})`;
    g.beginPath();
    g.ellipse(x, y, 1 + rand() * 4, 0.6 + rand() * 1.4, 0, 0, Math.PI * 2);
    g.fill();
  }
  // Panel joints (2 panels across, 2 down).
  g.fillStyle = "rgba(90,76,58,0.55)";
  g.fillRect(size / 2 - 1, 0, 2, size);
  g.fillRect(0, size / 2 - 1, size, 2);
  g.fillRect(0, 0, 2, size);
  g.fillRect(0, 0, size, 2);
  return texture(c, { repeat: [1, 1], aniso: 8 });
}

/** The fluted wall behind the ATMs: a normal map of rounded vertical flutes (one flute per texture repeat). */
export function fluteNormal() {
  const w = 128;
  const h = 4;
  const [c, g] = make(w, h);
  const img = g.createImageData(w, h);
  for (let x = 0; x < w; x++) {
    const t = x / (w - 1);
    let nx;
    if (t < 0.06 || t > 0.94) nx = t < 0.5 ? -0.75 : 0.75;
    else {
      const u = (t - 0.5) / 0.44;
      nx = Math.max(-0.85, Math.min(0.85, u * 0.85));
    }
    const nz = Math.sqrt(1 - nx * nx);
    for (let y = 0; y < h; y++) {
      const i = (y * w + x) * 4;
      img.data[i] = Math.round((nx * 0.5 + 0.5) * 255);
      img.data[i + 1] = 128;
      img.data[i + 2] = Math.round((nz * 0.5 + 0.5) * 255);
      img.data[i + 3] = 255;
    }
  }
  g.putImageData(img, 0, 0);
  const t = texture(c, { srgb: false, repeat: [1, 1], aniso: 4 });
  return t;
}

/** The wordmark lock-up for the pod's wall (gold letters on transparent) and its soft halo for the backlight. */
export function wallSignTextures() {
  const W = 2048;
  const H = 512;
  const draw = (g, fill, sub) => {
    drawEmblem(g, 70, 70, 360, fill);
    g.fillStyle = fill;
    g.textBaseline = "alphabetic";
    g.font = `600 190px ${SERIF}`;
    spaced(g, 20);
    g.fillText("AL THURAYA", 540, 282);
    const wide = g.measureText("AL THURAYA").width;
    g.fillRect(546, 334, wide - 30, 5);
    g.font = `500 56px ${SANS}`;
    spaced(g, 24);
    g.fillStyle = sub;
    g.fillText("PRIVATE BANK", 550, 432);
    g.font = `600 80px ${ARABIC}`;
    spaced(g, 0);
    g.textAlign = "right";
    g.fillStyle = fill;
    g.fillText("بنك الثريا الخاص", 540 + wide - 24, 446);
    g.textAlign = "left";
  };
  const [c, g] = make(W, H);
  draw(g, goldGradient(g, 0, 60, 0, 460), "#e8d4a6");
  const [hc, hg] = make(W / 4, H / 4);
  hg.filter = "blur(10px)";
  hg.scale(0.25, 0.25);
  draw(hg, "#ffffff", "#ffffff");
  return { letters: texture(c, { aniso: 8 }), halo: texture(hc, { aniso: 1 }) };
}

/** The ATM's lit topper: the emblem and the wordmark on navy (used as colour and emissive map). */
export function topperTexture() {
  const W = 1024;
  const H = 256;
  const [c, g] = make(W, H);
  const bg = g.createLinearGradient(0, 0, 0, H);
  bg.addColorStop(0, "#132a4b");
  bg.addColorStop(1, "#0a1628");
  g.fillStyle = bg;
  g.fillRect(0, 0, W, H);
  const sheen = g.createRadialGradient(W * 0.5, H * 0.3, 10, W * 0.5, H * 0.3, W * 0.55);
  sheen.addColorStop(0, "rgba(61,97,146,0.35)");
  sheen.addColorStop(1, "rgba(61,97,146,0)");
  g.fillStyle = sheen;
  g.fillRect(0, 0, W, H);
  const gold = goldGradient(g, 0, 40, 0, 220);
  drawEmblem(g, 70, 44, 160, gold);
  g.fillStyle = gold;
  g.font = `600 84px ${SERIF}`;
  spaced(g, 8);
  g.fillText("AL THURAYA", 282, 136);
  const wide = g.measureText("AL THURAYA").width;
  g.fillRect(286, 158, wide - 12, 3);
  g.font = `600 27px ${SANS}`;
  spaced(g, 14);
  g.fillStyle = "#efe3c4";
  g.fillText("PRIVATE BANK", 288, 206);
  g.font = `600 44px ${ARABIC}`;
  spaced(g, 0);
  g.textAlign = "right";
  g.fillStyle = gold;
  g.fillText("الثريا", 282 + wide - 8, 212);
  g.textAlign = "left";
  return texture(c, { aniso: 8 });
}

/** One banknote face (stylised, after the fifth series' colours): numeral, guilloche, watermark window. */
export function noteTexture(value) {
  const n = NOTES[value];
  const W = 512;
  const H = 232;
  const [c, g] = make(W, H);
  const bg = g.createLinearGradient(0, 0, W, H);
  bg.addColorStop(0, n.light);
  bg.addColorStop(0.45, n.color);
  bg.addColorStop(1, n.deep);
  g.fillStyle = bg;
  g.fillRect(0, 0, W, H);
  g.strokeStyle = "rgba(255,255,255,0.18)";
  g.lineWidth = 1;
  for (let k = 0; k < 18; k++) {
    g.beginPath();
    for (let x = 0; x <= W; x += 6) {
      const y = H / 2 + Math.sin(x / 26 + k * 0.7) * (40 + k * 3) * Math.cos(x / 140 + k);
      if (x === 0) g.moveTo(x, y);
      else g.lineTo(x, y);
    }
    g.stroke();
  }
  // Watermark window and the security thread.
  g.fillStyle = "rgba(255,250,240,0.55)";
  g.beginPath();
  g.ellipse(90, H / 2, 54, 70, 0, 0, Math.PI * 2);
  g.fill();
  g.fillStyle = "rgba(230,200,120,0.85)";
  g.fillRect(170, 0, 7, H);
  g.fillStyle = "rgba(255,255,255,0.92)";
  g.font = `700 92px ${SANS}`;
  g.textAlign = "right";
  g.fillText(String(value), W - 24, H - 34);
  g.font = `600 20px ${SANS}`;
  g.fillText("QATAR CENTRAL BANK", W - 24, 40);
  g.font = `600 26px ${ARABIC}`;
  g.fillText("مصرف قطر المركزي", W - 24, 76);
  g.textAlign = "left";
  g.font = `700 34px ${SANS}`;
  g.fillStyle = "rgba(255,255,255,0.75)";
  g.fillText(String(value), 196, 52);
  g.strokeStyle = "rgba(255,255,255,0.5)";
  g.lineWidth = 3;
  g.strokeRect(6, 6, W - 12, H - 12);
  return texture(c, { aniso: 8 });
}

/** The side of a stack of notes: many fine paper edges. */
export function stackEdgeTexture(value) {
  const n = NOTES[value];
  const [c, g] = make(64, 256);
  reseed(value);
  for (let y = 0; y < 256; y += 2) {
    const v = rand();
    g.fillStyle = v > 0.5 ? "#efe9dc" : v > 0.2 ? n.light : n.color;
    g.fillRect(0, y, 64, 2);
  }
  return texture(c, { repeat: [1, 6], aniso: 4 });
}

/** The customer's bank card: navy and gold, chip and contactless mark. */
export function cardTexture() {
  const W = 512;
  const H = 324;
  const [c, g] = make(W, H);
  const bg = g.createLinearGradient(0, 0, W, H);
  bg.addColorStop(0, "#1b355c");
  bg.addColorStop(0.55, "#0c192d");
  bg.addColorStop(1, "#060c17");
  g.fillStyle = bg;
  g.fillRect(0, 0, W, H);
  const gold = goldGradient(g, 0, 0, W, H);
  g.strokeStyle = "rgba(233,207,143,0.18)";
  for (let i = 0; i < 9; i++) {
    g.beginPath();
    g.arc(W * 1.05, H * 1.2, 120 + i * 26, Math.PI, Math.PI * 1.5);
    g.stroke();
  }
  drawEmblem(g, 26, 22, 64, gold);
  g.fillStyle = gold;
  g.font = `600 34px ${SERIF}`;
  spaced(g, 4);
  g.fillText("AL THURAYA", 112, 66);
  spaced(g, 0);
  // Chip.
  roundRect(g, 46, 120, 74, 56, 9);
  g.fillStyle = gold;
  g.fill();
  g.strokeStyle = "rgba(90,66,28,0.8)";
  g.lineWidth = 2;
  g.beginPath();
  g.moveTo(46, 148);
  g.lineTo(120, 148);
  g.moveTo(83, 120);
  g.lineTo(83, 176);
  g.moveTo(66, 120);
  g.lineTo(66, 176);
  g.moveTo(100, 120);
  g.lineTo(100, 176);
  g.stroke();
  g.fillStyle = "#d9dee6";
  g.font = `500 30px ${SANS}`;
  spaced(g, 3);
  g.fillText("4721  ••••  ••••  4821", 46, 236);
  g.font = `500 18px ${SANS}`;
  g.fillText("PRIVATE · INFINITE", 46, 290);
  return texture(c, { aniso: 8 });
}

/** A leaf of the fiddle-leaf fig in the planter (colour with alpha; the plane is cut to the leaf by alphaTest). */
export function leafTexture() {
  const W = 256;
  const H = 384;
  const [c, g] = make(W, H);
  const outline = () => {
    g.beginPath();
    g.moveTo(W / 2, H - 6);
    g.bezierCurveTo(W * 0.3, H * 0.86, W * 0.08, H * 0.62, W * 0.06, H * 0.38);
    g.bezierCurveTo(W * 0.04, H * 0.14, W * 0.3, H * 0.02, W * 0.5, H * 0.03);
    g.bezierCurveTo(W * 0.72, H * 0.02, W * 0.96, H * 0.14, W * 0.94, H * 0.38);
    g.bezierCurveTo(W * 0.92, H * 0.62, W * 0.7, H * 0.86, W / 2, H - 6);
    g.closePath();
  };
  outline();
  const gr = g.createLinearGradient(0, 0, W, H);
  gr.addColorStop(0, "#3f7a32");
  gr.addColorStop(0.5, "#24561f");
  gr.addColorStop(1, "#173d16");
  g.fillStyle = gr;
  g.fill();
  g.save();
  outline();
  g.clip();
  g.strokeStyle = "rgba(190,214,140,0.65)";
  g.lineWidth = 5;
  g.beginPath();
  g.moveTo(W / 2, H);
  g.quadraticCurveTo(W * 0.52, H * 0.5, W * 0.5, H * 0.04);
  g.stroke();
  g.lineWidth = 2;
  g.strokeStyle = "rgba(170,200,120,0.4)";
  for (let i = 0; i < 9; i++) {
    const y = H * (0.86 - i * 0.09);
    g.beginPath();
    g.moveTo(W / 2, y);
    g.quadraticCurveTo(W * 0.28, y - 20, W * 0.04, y - 52);
    g.moveTo(W / 2, y);
    g.quadraticCurveTo(W * 0.72, y - 20, W * 0.96, y - 52);
    g.stroke();
  }
  g.restore();
  return texture(c, { aniso: 4 });
}

/** A soft round glow (for LEDs, downlights and halos). */
export function glowTexture() {
  const [c, g] = make(128, 128);
  const gr = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  gr.addColorStop(0, "rgba(255,255,255,1)");
  gr.addColorStop(0.25, "rgba(255,255,255,0.55)");
  gr.addColorStop(1, "rgba(255,255,255,0)");
  g.fillStyle = gr;
  g.fillRect(0, 0, 128, 128);
  return texture(c, { aniso: 1 });
}

/** The far side of the mall: blurred shop fronts and bokeh, emissive. */
export function mallTexture() {
  const W = 2048;
  const H = 512;
  const [c, g] = make(W, H);
  const bg = g.createLinearGradient(0, 0, 0, H);
  bg.addColorStop(0, "#0b0c10");
  bg.addColorStop(0.6, "#17161a");
  bg.addColorStop(1, "#0d0d10");
  g.fillStyle = bg;
  g.fillRect(0, 0, W, H);
  reseed(91);
  const tones = ["#f3d39a", "#ffe9c7", "#c7dcff", "#f6c27a", "#fff3dc", "#e9b8a0"];
  g.filter = "blur(14px)";
  let x = 0;
  while (x < W) {
    const w = 120 + rand() * 260;
    const tone = tones[Math.floor(rand() * tones.length)];
    g.globalAlpha = 0.25 + rand() * 0.35;
    g.fillStyle = tone;
    g.fillRect(x + 12, H * 0.42, w - 24, H * 0.42);
    g.globalAlpha = 0.5 + rand() * 0.4;
    g.fillRect(x + 20, H * 0.3, w - 40, 22);
    x += w;
  }
  g.filter = "blur(6px)";
  for (let i = 0; i < 90; i++) {
    g.globalAlpha = 0.25 + rand() * 0.5;
    g.fillStyle = tones[Math.floor(rand() * tones.length)];
    g.beginPath();
    g.arc(rand() * W, H * (0.08 + rand() * 0.25), 6 + rand() * 16, 0, Math.PI * 2);
    g.fill();
  }
  g.filter = "none";
  g.globalAlpha = 1;
  return texture(c, { aniso: 1, repeat: [1, 1] });
}

/** The engraved plaque on the safe door: the ATM's name, location and id. */
export function plaqueTexture(info) {
  const W = 1024;
  const H = 256;
  const [c, g] = make(W, H);
  const bg = g.createLinearGradient(0, 0, W, H);
  bg.addColorStop(0, "#d9dde2");
  bg.addColorStop(0.5, "#b7bcc3");
  bg.addColorStop(1, "#d0d4da");
  g.fillStyle = bg;
  g.fillRect(0, 0, W, H);
  reseed(5);
  for (let i = 0; i < 900; i++) {
    const v = Math.round(170 + rand() * 70);
    g.strokeStyle = `rgba(${v},${v},${v},0.3)`;
    g.beginPath();
    const y = rand() * H;
    g.moveTo(0, y);
    g.lineTo(W, y + (rand() - 0.5));
    g.stroke();
  }
  g.fillStyle = "#1b2433";
  const name = (info?.name ?? "ATM").toUpperCase();
  let size = 64;
  do {
    g.font = `600 ${size}px ${SANS}`;
    size -= 2;
  } while (size > 36 && g.measureText(name).width > W - 80);
  g.fillText(clip(g, name, W - 80), 40, 96);
  g.font = `400 38px ${SANS}`;
  g.fillStyle = "#2c3647";
  g.fillText(clip(g, info?.location ?? "", W - 80), 40, 156);
  g.font = `500 30px ${SANS}`;
  g.fillStyle = "#3f4a5c";
  g.fillText(clip(g, [info?.id, info?.model].filter(Boolean).join("  ·  "), W - 80), 40, 214);
  return texture(c, { aniso: 8 });
}

function clip(g, text, max) {
  let t = String(text ?? "");
  if (g.measureText(t).width <= max) return t;
  while (t.length > 3 && g.measureText(`${t}…`).width > max) t = t.slice(0, -1);
  return `${t}…`;
}

/** Pictograms and words printed on the fascia's dispense band: deposit, cash and receipt (transparent). */
export function dispenseBandTexture() {
  const W = 1024;
  const H = 220;
  const [c, g] = make(W, H);
  g.fillStyle = "rgba(233,207,143,0.95)";
  g.strokeStyle = "rgba(233,207,143,0.95)";
  g.lineWidth = 3;
  g.font = `600 22px ${SANS}`;
  spaced(g, 3);
  g.textAlign = "center";
  // Deposit (left), cash (centre), receipt (right): positions follow the slots on the band.
  const label = (x, text) => g.fillText(text, x, 190);
  label(203, "DEPOSIT");
  label(512, "CASH");
  label(852, "RECEIPT");
  return texture(c, { aniso: 8 });
}

/** The legends of the PIN pad's 16 keys (4 × 4), transparent between keys. */
export function keypadTexture() {
  const S = 512;
  const [c, g] = make(S, S);
  const cell = S / 4;
  const keys = [
    ["1", "2", "3", "CANCEL"],
    ["4", "5", "6", "CLEAR"],
    ["7", "8", "9", "ENTER"],
    ["", "0", "", ""],
  ];
  g.textAlign = "center";
  g.textBaseline = "middle";
  for (let r = 0; r < 4; r++) {
    for (let k = 0; k < 4; k++) {
      const t = keys[r][k];
      if (!t) continue;
      const x = k * cell + cell / 2;
      const y = r * cell + cell / 2;
      if (t.length > 1) {
        g.fillStyle = "rgba(255,255,255,0.95)";
        g.font = `700 21px ${SANS}`;
        g.fillText(t, x, y + 2);
      } else {
        g.fillStyle = "rgba(24,28,34,0.92)";
        g.font = `600 64px ${SANS}`;
        g.fillText(t, x, y + 4);
        if (t === "5") {
          g.beginPath();
          g.arc(x, y + 42, 4, 0, Math.PI * 2);
          g.fill();
        }
      }
    }
  }
  return texture(c, { aniso: 8 });
}

/** The contactless mark on the NFC pad (white waves on transparent). */
export function contactlessTexture() {
  const S = 256;
  const [c, g] = make(S, S);
  g.strokeStyle = "rgba(255,255,255,0.96)";
  g.lineCap = "round";
  for (let i = 0; i < 4; i++) {
    g.lineWidth = 11;
    g.beginPath();
    g.arc(70, 128, 26 + i * 30, -Math.PI / 4.2, Math.PI / 4.2);
    g.stroke();
  }
  return texture(c, { aniso: 4 });
}

/**
 * A label for the lenses (canvas, redrawn when its text changes): a dark glass panel with a coloured edge, a small title
 * and a value line. Returns { texture, draw(lines) }.
 */
export function labelCanvas(width = 512, height = 160) {
  const [c, g] = make(width, height);
  const t = texture(c, { aniso: 4 });
  let last = "";
  const draw = ({ title = "", value = "", sub = "", tone = "#5fd4ff" }) => {
    const key = `${title}|${value}|${sub}|${tone}`;
    if (key === last) return;
    last = key;
    g.clearRect(0, 0, width, height);
    roundRect(g, 4, 4, width - 8, height - 8, 18);
    g.fillStyle = "rgba(6,14,26,0.82)";
    g.fill();
    g.lineWidth = 2;
    g.strokeStyle = `${tone}`;
    g.globalAlpha = 0.65;
    g.stroke();
    g.globalAlpha = 1;
    g.fillStyle = tone;
    roundRect(g, 4, 4, 10, height - 8, 5);
    g.fill();
    g.textBaseline = "alphabetic";
    g.fillStyle = "rgba(200,214,232,0.95)";
    g.font = `600 ${Math.round(height * 0.17)}px ${SANS}`;
    spaced(g, 2);
    g.fillText(clip(g, title.toUpperCase(), width - 50), 30, height * 0.3);
    spaced(g, 0);
    g.fillStyle = "#ffffff";
    g.font = `600 ${Math.round(height * 0.28)}px ${SANS}`;
    g.fillText(clip(g, value, width - 50), 30, height * (sub ? 0.64 : 0.74));
    if (sub) {
      g.fillStyle = "rgba(200,214,232,0.9)";
      g.font = `500 ${Math.round(height * 0.15)}px ${SANS}`;
      g.fillText(clip(g, sub, width - 50), 30, height * 0.88);
    }
    t.needsUpdate = true;
  };
  return { texture: t, draw };
}

export { roundRect, spaced, make, texture, clip, rand, reseed };
