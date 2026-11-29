import { crc32, deflateSync } from "node:zlib";

/**
 * The picture of an agent made in the Agent Studio where an image file is needed (Teams cards show PNG and JPEG):
 * the crest the app draws for it, in the theme's colours (its hue turned a little per agent), with a gold ring, its
 * pattern and the AI spark. The browser draws the same crest as SVG, with the agent's initials on it.
 */

const SIZE = 192;
const SAMPLES = 3;
const CREST_HUES = [0, 16, -16, 32, -32];
const cache = new Map();

// The same seed as the browser (src/components/Avatar.jsx), so an agent keeps its crest on every surface.
const hash = (text) => [...text].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7);

const toLinear = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const toSrgb = (c) => (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055);

/** A hex colour as OKLCH (lightness, chroma, hue in radians). */
function oklch(hex) {
  const [r, g, b] = [1, 3, 5].map((i) => toLinear(parseInt(hex.slice(i, i + 2), 16) / 255));
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const a = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const bb = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, Math.hypot(a, bb), Math.atan2(bb, a)];
}

function rgb([L, C, h]) {
  const a = C * Math.cos(h);
  const b = C * Math.sin(h);
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s].map((c) => Math.min(1, Math.max(0, toSrgb(Math.max(0, c)))));
}

// The patterns of the SVG crest (viewBox 0-100), as distances from a point to their lines.
const PATTERNS = [
  (x, y) => Math.min(...[60, 84, 108].map((r) => Math.abs(Math.hypot(x + 2, y - 118) - r))),
  (x, y) => Math.min(Math.abs(x + y - 64), Math.abs(x + y - 100), Math.abs(x + y - 136), Math.abs(x - y - 18)) / Math.SQRT2,
  (x, y) => {
    const [dx, dy] = [x - 50, y - 50];
    const [u, v] = [dx * Math.cos(0.5) - dy * Math.sin(0.5), dx * Math.sin(0.5) + dy * Math.cos(0.5)];
    return Math.abs(Math.hypot(u / 46, v / 17) - 1) * 17;
  },
  (x, y) => Math.min(...[46, 30].map((k) => Math.abs(Math.abs(x - 50) + Math.abs(y - 50) - k))) / Math.SQRT2,
];

function png(width, height, rgba) {
  const row = width * 4 + 1;
  const raw = Buffer.alloc(row * height);
  for (let y = 0; y < height; y++) rgba.copy(raw, y * row + 1, y * width * 4, (y + 1) * width * 4);
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
    const out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length, 0);
    body.copy(out, 4);
    out.writeUInt32BE(crc32(body), body.length + 4);
    return out;
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 6, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", header), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}

/** The crest of the agent called `name` as a PNG, in the theme colours `accent` and `gold` (hex). */
export function crestPng(name, { accent, gold }) {
  const id = `${name}|${accent}|${gold}`;
  if (cache.has(id)) return cache.get(id);
  const seed = hash(name);
  const turn = (CREST_HUES[Math.floor(seed / 4) % CREST_HUES.length] * Math.PI) / 180;
  const distance = PATTERNS[seed % PATTERNS.length];
  const [, ac, ah] = oklch(accent);
  const [, gc, gh] = oklch(gold);
  const light = rgb([0.56, ac * 1.25, ah + turn]);
  const dark = rgb([0.25, ac * 0.9, ah + turn]);
  const lines = rgb([0.86, gc * 0.8, gh]);
  const ring = rgb([0.78, gc * 0.9, gh]);
  const spark = rgb([0.83, gc * 1.1, gh]);
  // linear-gradient(150deg, light 0%, dark 82%) across the square, as in the stylesheet.
  const angle = (150 * Math.PI) / 180;
  const [gx, gy] = [Math.sin(angle), -Math.cos(angle)];
  const span = 100 * (Math.abs(gx) + Math.abs(gy));
  const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
  const out = Buffer.alloc(SIZE * SIZE * 4);
  for (let py = 0; py < SIZE; py++) {
    for (let px = 0; px < SIZE; px++) {
      let [r, g, b, cover] = [0, 0, 0, 0];
      for (let sy = 0; sy < SAMPLES; sy++) {
        for (let sx = 0; sx < SAMPLES; sx++) {
          const x = ((px + (sx + 0.5) / SAMPLES) / SIZE) * 100;
          const y = ((py + (sy + 0.5) / SAMPLES) / SIZE) * 100;
          const fromCentre = Math.hypot(x - 50, y - 50);
          if (fromCentre > 50) continue;
          const t = Math.min(1, Math.max(0, (((x - 50) * gx + (y - 50) * gy) / span + 0.5) / 0.82));
          let colour = mix(light, dark, t);
          if (distance(x, y) < 0.8) colour = mix(colour, lines, 0.34);
          if (fromCentre > 48.5) colour = mix(colour, ring, 0.7);
          if (Math.sqrt(Math.abs(x - 75) / 8) + Math.sqrt(Math.abs(y - 25) / 8) <= 1) colour = spark;
          r += colour[0];
          g += colour[1];
          b += colour[2];
          cover++;
        }
      }
      if (!cover) continue;
      const i = (py * SIZE + px) * 4;
      out[i] = Math.round((r / cover) * 255);
      out[i + 1] = Math.round((g / cover) * 255);
      out[i + 2] = Math.round((b / cover) * 255);
      out[i + 3] = Math.round((cover / SAMPLES ** 2) * 255);
    }
  }
  const file = png(SIZE, SIZE, out);
  if (cache.size > 50) cache.clear();
  cache.set(id, file);
  return file;
}
