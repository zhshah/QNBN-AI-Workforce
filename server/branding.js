import { EventEmitter } from "node:events";
import { createHash } from "node:crypto";
import { closeSync, existsSync, openSync, readdirSync, readSync } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { config, HOTEL_DEFAULTS } from "./config.js";
import { industry } from "./industry.js";
import { modelOf } from "./edition-kit.js";
import { AGENTS, knowOrganisationNames } from "./personas.js";
import { readJson, writeJson, writeQueue } from "./store.js";
import { compileVocabulary, setWording } from "./vocabulary.js";

/**
 * Admin → branding: the organisation's names, logos, imagery, theme, terminology, footer and agent pictures, on top of
 * defaults that follow the active industry edition, plus the home page's sections. Only what differs from the defaults
 * is stored, per edition (switching industries and back keeps each edition's look); the home page layout is shared.
 * The presenter profile and the footer's credit are fixed. The effective identity is written into config.hotel, so the
 * agents' prompts, emails and documents use it.
 */

const DATA = path.join(import.meta.dirname, "..", "data");
const FILE = path.join(DATA, "branding.json");
export const ASSET_DIR = path.join(DATA, "brand-assets");
const PUBLIC_DIRS = ["dist", "public"].map((dir) => path.join(import.meta.dirname, "..", dir));

/**
 * The gallery of faces any agent can be given (Admin › Agents' pictures, the Agent Studio): AI-generated studio portraits
 * in public/agents named face-NN.webp, so adding one is adding a file.
 */
export function faceGallery() {
  for (const dir of PUBLIC_DIRS) {
    try {
      const files = readdirSync(path.join(dir, "agents")).filter((f) => /^face-\d{2,3}\.webp$/.test(f)).sort();
      if (files.length) return files.map((f) => ({ id: f.replace(/\.webp$/, ""), url: `/agents/${f}` }));
    } catch {
      // not built yet: the next folder
    }
  }
  return [];
}
export const MAX_ASSET_BYTES = 3 * 1024 * 1024;
export const ASSET_FILE = /^[a-f0-9]{32}\.(png|jpg|webp)$/;
const ASSET_URL = /^\/brand-assets\/([a-f0-9]{32}\.(?:png|jpg|webp))$/;
const PUBLIC_IMAGE = /^\/(brand|agents)\/[a-z0-9][a-z0-9._-]{0,60}\.(webp|png|jpe?g)$/i;
const MIME = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp" };
const MAX_ASSETS = 300;
const MAX_SIDE = 8192;
const KIT = "agentic-branding-kit";

export const PRESETS = {
  althuraya: { name: "Al Thuraya", description: "Midnight navy with Qatari gold", colors: { brand: "#0c192d", accent: "#23426b", accent2: "#3d6192", highlight: "#a8864a", success: "#1d7a4b", warning: "#946200", danger: "#b42331", canvas: "#f3f4f6" }, radius: "soft", font: "serif", chrome: "dark" },
  microsoft: { name: "Microsoft", description: "Fluent blue, Segoe UI, crisp corners", colors: { brand: "#0f548c", accent: "#0f6cbd", accent2: "#2886de", highlight: "#ffb900", success: "#107c10", warning: "#bc4b09", danger: "#c50f1f", canvas: "#f5f5f5" }, radius: "sharp", font: "segoe", chrome: "dark" },
  banking: { name: "Banking", description: "Deep teal and emerald with champagne gold", colors: { brand: "#06221f", accent: "#0b5d52", accent2: "#14866f", highlight: "#b8955a", success: "#1d7a4b", warning: "#946200", danger: "#b42331", canvas: "#f2f5f4" }, radius: "soft", font: "serif", chrome: "dark" },
  healthcare: { name: "Healthcare", description: "Calm teal and green with a bright navigation", colors: { brand: "#0d3b3e", accent: "#0f7c80", accent2: "#2a9d8f", highlight: "#4f9d69", success: "#2e7d32", warning: "#9a6700", danger: "#c62828", canvas: "#f3f7f7" }, radius: "rounded", font: "inter", chrome: "light" },
  retail: { name: "Retail", description: "Berry and plum with a warm amber", colors: { brand: "#2b0f2c", accent: "#8e1a5b", accent2: "#b4367d", highlight: "#e09f3e", success: "#1d7a4b", warning: "#a15c00", danger: "#c4314b", canvas: "#f7f4f6" }, radius: "rounded", font: "inter", chrome: "dark" },
  aviation: { name: "Aviation", description: "Sky blue on slate with runway amber", colors: { brand: "#1e293b", accent: "#0369a1", accent2: "#0ea5e9", highlight: "#f2b134", success: "#15803d", warning: "#a16207", danger: "#b91c1c", canvas: "#f1f5f9" }, radius: "soft", font: "segoe", chrome: "dark" },
  telecom: { name: "Fibre", description: "Deep fibre purple and magenta with signal amber", colors: { brand: "#21102a", accent: "#542e60", accent2: "#ab206b", highlight: "#e8a33d", success: "#1d7a4b", warning: "#946200", danger: "#c4314b", canvas: "#f6f4f8" }, radius: "soft", font: "inter", chrome: "dark" },
  energy: { name: "Energy", description: "Night slate with flame orange and gas blue", colors: { brand: "#141c26", accent: "#1f4e79", accent2: "#2f6fa8", highlight: "#f08a24", success: "#1d7a4b", warning: "#946200", danger: "#c4314b", canvas: "#f3f5f8" }, radius: "soft", font: "inter", chrome: "dark" },
  power: { name: "Power grid", description: "Grid navy with electric yellow", colors: { brand: "#0b1a33", accent: "#1d4ed8", accent2: "#3b82f6", highlight: "#facc15", success: "#15803d", warning: "#a16207", danger: "#b91c1c", canvas: "#f2f5fa" }, radius: "soft", font: "segoe", chrome: "dark" },
  industrial: { name: "Industrial", description: "Steel grey with safety orange", colors: { brand: "#1f2933", accent: "#3e4c59", accent2: "#616e7c", highlight: "#f97316", success: "#1d7a4b", warning: "#a15c00", danger: "#c4314b", canvas: "#f4f5f7" }, radius: "sharp", font: "inter", chrome: "dark" },
  build: { name: "Build", description: "Concrete slate with hi-vis amber", colors: { brand: "#22262b", accent: "#44505c", accent2: "#5f6b78", highlight: "#f5b301", success: "#1d7a4b", warning: "#a15c00", danger: "#c4314b", canvas: "#f5f5f3" }, radius: "soft", font: "inter", chrome: "dark" },
  media: { name: "Media", description: "Studio black with broadcast red", colors: { brand: "#16121c", accent: "#3b2a5c", accent2: "#6b3fa0", highlight: "#e11d48", success: "#1d7a4b", warning: "#946200", danger: "#b91c1c", canvas: "#f6f5f8" }, radius: "rounded", font: "inter", chrome: "dark" },
};
const COLOR_KEYS = ["brand", "accent", "accent2", "highlight", "success", "warning", "danger", "canvas"];
const ENUMS = { radius: ["sharp", "soft", "rounded"], font: ["segoe", "inter", "serif"], chrome: ["dark", "light"], mode: ["dark", "light", "classic"] };
export const TERM_KEYS = ["customer", "customers", "booking", "bookings", "site", "room", "rooms", "stay", "checkIn", "today", "concierge"];
const SUGGESTED = { hospitality: "althuraya", banking: "banking", retail: "retail", healthcare: "healthcare", telecom: "telecom", oilgas: "energy", energy: "power", aviation: "aviation", manufacturing: "industrial", construction: "build", media: "media" };

// Text fields: [maximum length, empty means the default (true) or empty is allowed (false)].
const TEXT = {
  identity: { productName: [60, true], organizationName: [90, true], shortName: [40, true], tagline: [100, false], description: [240, true] },
  footer: { text: [400, true] },
};
const IMAGES = { logos: ["wordmark", "wordmarkOnDark", "emblem", "favicon"], imagery: ["lobby", "watermark"] };

const DEFAULT_LOGOS = { wordmark: "/brand/wordmark.webp", wordmarkOnDark: "/brand/wordmark-light.webp", emblem: "/brand/emblem.webp", favicon: "/brand/favicon.png" };
// The solution's author, shown as the account at the top right (display only). The photo is built into the image only.
export const PRESENTER = { name: "Zahir Hussain Shah", title: "Global Administrator", photo: "/private/presenter.jpg" };
const DEFAULT_FOOTER = {
  text: "**{productName}** · Enterprise multi-agent operations platform · Powered by Microsoft Cloud & AI",
  microsoftLogo: true,
};
// Hotel today's sections in their default order (src/components/dashboard/homeLayout.js draws them with these ids).
const HOME_SECTIONS = {
  overview: ["hero", "cloud", "forecast", "history", "mix", "tokens", "vip", "missions", "autonomy", "dynamics", "case", "ask"],
  board: ["kpis", "team", "arrivals", "rooms", "waitlist", "rates", "clock"],
};
const DEFAULT_HOME = Object.fromEntries(Object.entries(HOME_SECTIONS).map(([page, ids]) => [page, ids.map((id) => ({ id, visible: true }))]));
const isDefaultHome = (home) => JSON.stringify(home) === JSON.stringify(DEFAULT_HOME);

const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const clean = (value) => String(value).replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim();
const plural = (word) => (/(s|x|z|ch|sh)$/.test(word) ? `${word}es` : /[^aeiou]y$/.test(word) ? `${word.slice(0, -1)}ies` : `${word}s`);
const escapeHtml = (value) => String(value ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const badRequest = (message, errors = [message]) => Object.assign(new Error(message), { status: 400, errors });
export const publicFile = (url) => PUBLIC_DIRS.some((dir) => existsSync(path.join(dir, url)));
const sha = (buffer) => createHash("sha256").update(buffer).digest("hex").slice(0, 32);
// Without the photo file (a build without it), the profile shows initials.
const presenterView = () => ({ ...PRESENTER, photo: publicFile(PRESENTER.photo) ? PRESENTER.photo : "" });

/** The theme a preset stands for. `mode`: the Aurora look (light, the default, or dark) or the classic one in the preset's colours. */
export const themeOf = (id, mode = "light") => ({ preset: id, mode, colors: { ...PRESETS[id].colors }, radius: PRESETS[id].radius, font: PRESETS[id].font, chrome: PRESETS[id].chrome });

// Admin's sections, by the part of the branding each one sets.
const BRANDING_PARTS = { identity: "Brand identity", logos: "Logos & imagery", imagery: "Logos & imagery", theme: "Theme & colors", terms: "Terminology", footer: "Footer", agents: "Agents' pictures", homePage: "Home page" };

/** What a branding change did, for the audit trail, between two views: ["Brand identity (tagline)", "Theme & colors (colors, preset)"]. */
export function brandingChanges(before, after) {
  const parts = new Map();
  for (const [key, label] of Object.entries(BRANDING_PARTS)) {
    const was = before?.[key] ?? {};
    const now = after?.[key] ?? {};
    const fields = [...new Set([...Object.keys(was), ...Object.keys(now)])].filter((f) => JSON.stringify(was[f]) !== JSON.stringify(now[f]));
    if (fields.length) parts.set(label, [...(parts.get(label) ?? []), ...fields]);
  }
  return [...parts].map(([label, fields]) => `${label} (${fields.join(", ")})`);
}

/** The preset that suits an industry (generated packs by their name). */
export function suggestedPreset(pack) {
  if (Object.hasOwn(SUGGESTED, pack.id)) return SUGGESTED[pack.id];
  const name = `${pack.id} ${pack.name}`.toLowerCase();
  if (/air|aviation|flight|airport/.test(name)) return "aviation";
  if (/bank|financ|insur|invest/.test(name)) return "banking";
  if (/health|clinic|hospital|pharma|medic/.test(name)) return "healthcare";
  if (/retail|shop|store|fashion|grocer|commerce/.test(name)) return "retail";
  if (/telecom|fibre|fiber|broadband|network|carrier/.test(name)) return "telecom";
  if (/oil|gas|lng|petrol/.test(name)) return "energy";
  if (/power|electric|utility|grid|solar/.test(name)) return "power";
  if (/manufactur|petrochem|chemical|factory|steel|alumin|fertili/.test(name)) return "industrial";
  if (/construct|infrastruct|real estate|property|engineering/.test(name)) return "build";
  if (/media|broadcast|tv|radio|news|film|entertain|stream/.test(name)) return "media";
  return "microsoft";
}

/** What an edition looks like before any Admin change: its industry pack's names and terms, the suggested theme. */
function defaultsFor(pack) {
  const hotel = pack.id === "hospitality";
  const shortName = hotel ? HOTEL_DEFAULTS.brand : pack.brand.short;
  const terms = { ...industry.pack("hospitality").terms, ...pack.terms };
  return {
    identity: {
      productName: `${shortName} AI Workforce`,
      organizationName: hotel ? HOTEL_DEFAULTS.name : pack.brand.name,
      shortName,
      tagline: (hotel ? HOTEL_DEFAULTS.tagline : pack.brand.tagline) ?? "",
      description: (hotel ? HOTEL_DEFAULTS.description : pack.brand.description) || HOTEL_DEFAULTS.description,
    },
    // Another industry's edition has no wordmark of its own unless its pack brings its logos (QNBN does): otherwise its
    // name is set in type next to the group's emblem.
    logos: hotel ? { ...DEFAULT_LOGOS } : { ...DEFAULT_LOGOS, wordmark: "", wordmarkOnDark: "", ...pack.brand?.logos },
    imagery: { lobby: "/brand/lobby.webp", watermark: (!hotel && pack.brand?.watermark) || "" },
    theme: themeOf(suggestedPreset(pack)),
    footer: { ...DEFAULT_FOOTER },
    terms: { ...terms, rooms: pack.terms?.rooms ?? plural(terms.room), concierge: pack.terms?.concierge ?? (hotel ? "concierge" : "assistant") },
    agents: {},
  };
}

/** Only the values that differ from the defaults (undefined when nothing does). */
function diff(value, base) {
  if (isObject(value)) {
    const out = {};
    for (const [key, v] of Object.entries(value)) {
      const d = diff(v, isObject(base) ? base[key] : undefined);
      if (d !== undefined) out[key] = d;
    }
    return Object.keys(out).length ? out : undefined;
  }
  return value === base ? undefined : value;
}

function merge(base, over) {
  if (!isObject(base) || !isObject(over)) return over === undefined ? structuredClone(base) : structuredClone(over);
  const out = structuredClone(base);
  for (const [key, value] of Object.entries(over)) out[key] = isObject(value) && isObject(base[key]) ? merge(base[key], value) : structuredClone(value);
  return out;
}

/**
 * Admin → Home page: each page's sections in order with whether they show. Unknown or repeated sections are refused;
 * sections the request leaves out show, where they sit by default (after the section before them, so the clock stays
 * last). Null when nothing would show (the page needs one section).
 */
function homePageOf(input, fail) {
  if (!isObject(input)) return fail("homePage must be an object with the overview and board sections");
  for (const page of Object.keys(input)) if (!Object.hasOwn(HOME_SECTIONS, page)) fail(`homePage.${page.slice(0, 40)}: no such page`);
  const out = {};
  for (const [page, ids] of Object.entries(HOME_SECTIONS)) {
    const list = input[page] ?? [];
    const rows = [];
    if (!Array.isArray(list) || list.length > 40) fail(`homePage.${page} must list the page's sections`);
    else
      for (const entry of list) {
        if (!isObject(entry)) fail(`homePage.${page}: each section is { id, visible }`);
        else if (typeof entry.id !== "string" || !ids.includes(entry.id)) fail(`homePage.${page}: no section called ${String(entry.id).slice(0, 40)}`);
        else if (rows.some((row) => row.id === entry.id)) fail(`homePage.${page}: ${entry.id} is listed twice`);
        else if (typeof entry.visible !== "boolean") fail(`homePage.${page}.${entry.id}.visible must be true or false`);
        else rows.push({ id: entry.id, visible: entry.visible });
      }
    for (const id of ids) {
      if (rows.some((row) => row.id === id)) continue;
      const before = ids.slice(0, ids.indexOf(id));
      rows.splice(rows.findLastIndex((row) => before.includes(row.id)) + 1, 0, { id, visible: true });
    }
    out[page] = rows;
  }
  if (Object.values(out).some((rows) => rows.some((row) => row.visible))) return out;
  fail("Show at least one section on the home page");
  return null;
}

/** The file type from the first bytes (never from the name or the declared type): PNG, JPEG or WebP only. */
function sniff(buffer) {
  if (buffer.length < 32) return null;
  if (buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "png";
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return "jpg";
  if (buffer.toString("latin1", 0, 4) === "RIFF" && buffer.toString("latin1", 8, 12) === "WEBP") return "webp";
  return null;
}

/** Width and height from the image header (null when the header is not a valid one). */
function imageSize(buffer, kind) {
  try {
    if (kind === "png") return buffer.toString("latin1", 12, 16) === "IHDR" ? { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) } : null;
    if (kind === "jpg") {
      for (let i = 2; i + 9 < buffer.length; ) {
        if (buffer[i] !== 0xff) return null;
        const marker = buffer[i + 1];
        if (marker === 0xff) {
          i += 1;
          continue;
        }
        if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) {
          i += 2;
          continue;
        }
        if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) return { height: buffer.readUInt16BE(i + 5), width: buffer.readUInt16BE(i + 7) };
        i += 2 + buffer.readUInt16BE(i + 2);
      }
      return null;
    }
    const chunk = buffer.toString("latin1", 12, 16);
    if (chunk === "VP8X") return { width: 1 + buffer.readUIntLE(24, 3), height: 1 + buffer.readUIntLE(27, 3) };
    if (chunk === "VP8L" && buffer[20] === 0x2f) return { width: 1 + (((buffer[22] & 0x3f) << 8) | buffer[21]), height: 1 + (((buffer[24] & 0x0f) << 10) | (buffer[23] << 2) | ((buffer[22] & 0xc0) >> 6)) };
    if (chunk === "VP8 " && buffer[23] === 0x9d && buffer[24] === 0x01 && buffer[25] === 0x2a) return { width: buffer.readUInt16LE(26) & 0x3fff, height: buffer.readUInt16LE(28) & 0x3fff };
  } catch {
    return null;
  }
  return null;
}

/** An uploaded image, checked: PNG, JPEG or WebP by its bytes, at most 3 MB and of a sensible size in pixels. */
function checkImage(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) throw badRequest("Choose a PNG, JPEG or WebP image");
  if (buffer.length > MAX_ASSET_BYTES) throw Object.assign(new Error("Images can be up to 3 MB"), { status: 413 });
  const kind = sniff(buffer);
  if (!kind) throw badRequest("Only PNG, JPEG or WebP images can be used (SVG and other files are refused)");
  const size = imageSize(buffer, kind);
  if (!size || !size.width || !size.height) throw badRequest("The image could not be read: export it again as PNG, JPEG or WebP");
  if (size.width > MAX_SIDE || size.height > MAX_SIDE || size.width * size.height > 40_000_000) throw badRequest(`Images can be up to ${MAX_SIDE} pixels a side`);
  return { kind, ...size };
}

/** The file behind one of this app's image addresses (an upload or a built-in /brand file), or null. */
function imageFile(url) {
  const asset = ASSET_URL.exec(url ?? "");
  if (asset) return path.join(ASSET_DIR, asset[1]);
  if (!PUBLIC_IMAGE.test(url ?? "") || url.includes("..")) return null;
  return PUBLIC_DIRS.map((dir) => path.join(dir, url)).find((file) => existsSync(file)) ?? null;
}

const shapes = new Map();
/** Whether an emblem is a logo that carries the name (QNBN's, about 3:2) rather than a crest beside it (the hotel's, about 4:3). */
function isWideLogo(url) {
  if (!url) return false;
  if (!shapes.has(url)) {
    let wide = false;
    try {
      const file = imageFile(url);
      if (file) {
        const handle = openSync(file, "r");
        const head = Buffer.alloc(65_536);
        const read = readSync(handle, head, 0, head.length, 0);
        closeSync(handle);
        const buffer = head.subarray(0, read);
        const kind = sniff(buffer);
        const size = kind && imageSize(buffer, kind);
        wide = Boolean(size?.width && size.width >= size.height * 1.4);
      }
    } catch {
      wide = false;
    }
    shapes.set(url, wide);
  }
  return shapes.get(url);
}

/**
 * Validates a branding document (all of it or some sections) on top of `base`. Text is cleaned and length-checked,
 * colours must be hex, choices must be known and images must be this app's own. `lenient` drops what is not valid
 * instead of refusing it (stored data read back at start-up).
 */
function sanitize(input, base, defaults, { lenient = false } = {}) {
  const errors = [];
  const fail = (message) => void errors.push(message);
  const out = structuredClone(base);
  const src = isObject(input) ? input : {};

  const image = (value, label) => {
    if (value === "" || value === null) return "";
    const url = typeof value === "string" ? value.trim() : "";
    const asset = ASSET_URL.exec(url);
    if (asset) return existsSync(path.join(ASSET_DIR, asset[1])) ? url : fail(`${label}: that image is not uploaded on this server`);
    if (PUBLIC_IMAGE.test(url) && !url.includes("..") && publicFile(url)) return url;
    return fail(`${label}: images must be uploaded in Admin (PNG, JPEG or WebP)`);
  };

  for (const [section, fields] of Object.entries(TEXT)) {
    if (!isObject(src[section])) continue;
    for (const [key, [max, required]] of Object.entries(fields)) {
      if (!(key in src[section])) continue;
      const value = src[section][key];
      if (typeof value !== "string") {
        fail(`${section}.${key} must be text`);
        continue;
      }
      const text = clean(value);
      if (text.length > max) fail(`${section}.${key} can be up to ${max} characters`);
      else out[section][key] = text || (required ? defaults[section][key] : "");
    }
  }

  for (const [section, keys] of Object.entries(IMAGES)) {
    if (!isObject(src[section])) continue;
    for (const key of keys) {
      if (!(key in src[section])) continue;
      const url = image(src[section][key], `${section}.${key}`);
      if (url !== undefined) out[section][key] = url;
    }
  }

  if ("homePage" in src) {
    const home = homePageOf(src.homePage, fail);
    if (home) out.homePage = home;
  }
  // The footer's credit and the Microsoft logo are the product's own marks: fixed, whatever a request or a file says.
  out.footer.microsoftLogo = true;

  if (isObject(src.theme)) {
    const t = src.theme;
    // A preset on its own brings its whole theme; fields sent with it adjust that theme.
    if ("preset" in t) {
      if (t.preset === "custom") out.theme.preset = "custom";
      else if (typeof t.preset === "string" && Object.hasOwn(PRESETS, t.preset)) out.theme = isObject(t.colors) ? { ...out.theme, preset: t.preset } : themeOf(t.preset, out.theme.mode ?? "light");
      else fail(`theme.preset must be one of ${[...Object.keys(PRESETS), "custom"].join(", ")}`);
    }
    if (isObject(t.colors))
      for (const key of COLOR_KEYS) {
        if (!(key in t.colors)) continue;
        const value = typeof t.colors[key] === "string" ? t.colors[key].trim().toLowerCase() : "";
        if (/^#[0-9a-f]{6}$/.test(value)) out.theme.colors[key] = value;
        else if (/^#[0-9a-f]{3}$/.test(value)) out.theme.colors[key] = `#${[...value.slice(1)].map((c) => c + c).join("")}`;
        else fail(`theme.colors.${key} must be a hex colour such as #0c192d`);
      }
    for (const [key, choices] of Object.entries(ENUMS)) if (key in t) choices.includes(t[key]) ? (out.theme[key] = t[key]) : fail(`theme.${key} must be one of ${choices.join(", ")}`);
  }

  if (isObject(src.terms))
    for (const key of TERM_KEYS) {
      if (!(key in src.terms)) continue;
      const value = src.terms[key];
      if (typeof value !== "string") fail(`terms.${key} must be text`);
      else if (clean(value).length > 30) fail(`terms.${key} can be up to 30 characters`);
      else out.terms[key] = clean(value) || defaults.terms[key];
    }

  if (isObject(src.agents)) {
    const entries = Object.entries(src.agents);
    if (entries.length > 40) fail("agents: up to 40 pictures");
    else
      for (const [key, value] of entries) {
        if (!/^[a-z][a-z0-9_]{1,39}$/.test(key)) {
          fail(`agents.${key}: no such agent`);
          continue;
        }
        // A deleted Agent Studio agent's picture is dropped, so it never blocks saving the rest.
        if (!Object.hasOwn(AGENTS, key)) {
          delete out.agents[key];
          continue;
        }
        if (!isObject(value) || !("photo" in value)) continue;
        const url = image(value.photo, `agents.${key}.photo`);
        if (url === "") delete out.agents[key];
        else if (url !== undefined) out.agents[key] = { photo: url };
      }
  }

  if (errors.length && !lenient) throw badRequest(errors[0], errors);
  return out;
}

class Branding extends EventEmitter {
  #stored = { version: 1, editions: {}, homePage: null, formerNames: [], updatedAt: null };
  #write = writeQueue(FILE, "branding");
  #uploads = [];

  async load() {
    const data = await readJson(FILE);
    if (data?.version === 1) {
      const known = new Set(industry.packs().map((p) => p.id));
      const editions = {};
      // Stored values are checked again: a hand-edited file, or one whose images are gone, falls back to the defaults.
      // A presenter profile saved by an earlier version is ignored (it is fixed now); the home page is never an edition's.
      for (const [id, overrides] of Object.entries(isObject(data.editions) ? data.editions : {})) {
        if (!known.has(id)) continue;
        const defaults = defaultsFor(industry.pack(id));
        const look = sanitize(overrides, defaults, defaults, { lenient: true });
        delete look.homePage;
        editions[id] = diff(look, defaults) ?? {};
      }
      const homePage = homePageOf(data.homePage ?? DEFAULT_HOME, () => {});
      this.#stored = { version: 1, editions, homePage: homePage && !isDefaultHome(homePage) ? homePage : null, formerNames: (Array.isArray(data.formerNames) ? data.formerNames : []).filter((n) => typeof n === "string").slice(-20), updatedAt: data.updatedAt ?? null };
    }
    // Another industry's edition brings its own names, terms and suggested theme.
    industry.on("applied", () => {
      this.#apply();
      this.emit("change");
    });
    this.#apply();
  }

  #defaults() {
    return defaultsFor(industry.active());
  }

  /** What the app looks like now (public: no secrets in it), with the vocabulary every screen, message and prompt speaks. */
  view() {
    const pack = industry.active();
    const defaults = defaultsFor(pack);
    const effective = merge(defaults, this.#stored.editions[pack.id] ?? {});
    effective.footer.microsoftLogo = true;
    return { edition: { id: pack.id, name: pack.name, icon: pack.icon, suggestedPreset: suggestedPreset(pack), kit: Boolean(modelOf(pack)) }, ...effective, presenter: presenterView(), homePage: structuredClone(this.#stored.homePage ?? DEFAULT_HOME), vocab: compileVocabulary(pack, effective.terms, defaults.terms), updatedAt: this.#stored.updatedAt };
  }

  /** The Admin page: the current branding, the edition's defaults, what is overridden and the theme presets. */
  adminView() {
    return {
      branding: this.view(),
      defaults: { ...this.#defaults(), homePage: structuredClone(DEFAULT_HOME) },
      overrides: { ...(this.#stored.editions[industry.active().id] ?? {}), ...(this.#stored.homePage && { homePage: this.#stored.homePage }) },
      presets: Object.entries(PRESETS).map(([id, p]) => ({ id, ...p })),
      suggestions: Object.fromEntries(industry.packs().map((p) => [p.id, suggestedPreset(p)])),
      limits: { maxAssetBytes: MAX_ASSET_BYTES, types: ["image/png", "image/jpeg", "image/webp"], termKeys: TERM_KEYS },
    };
  }

  /** Effective values used by the server: organisation names in prompts, emails and documents, terms, email colours and logo. */
  #apply() {
    const b = this.view();
    Object.assign(config.hotel, {
      name: b.identity.organizationName,
      brand: b.identity.shortName,
      tagline: b.identity.tagline,
      description: b.identity.description,
      product: b.identity.productName,
      terms: b.terms,
      vocab: b.vocab,
      palette: { brand: b.theme.colors.brand, accent: b.theme.colors.accent, highlight: b.theme.colors.highlight },
      emailLogo: emailLogoOf(b.logos.wordmark),
    });
    setWording(b.vocab);
    knowOrganisationNames([HOTEL_DEFAULTS.name, ...this.#stored.formerNames]);
  }

  async #commit() {
    this.#stored.updatedAt = new Date().toISOString();
    await this.#write(JSON.stringify(this.#stored, null, 2));
    this.#apply();
    this.emit("change");
    return this.view();
  }

  /** Saves the Admin page (any of its sections): validated, and stored as what differs from the edition's defaults. */
  async save(input) {
    if (!isObject(input)) throw badRequest("Send the branding as a JSON object");
    const pack = industry.active();
    const defaults = defaultsFor(pack);
    // Presenter fields and a footer credit in the input are not read: both are fixed.
    const next = sanitize(input, this.view(), defaults);
    const { presenter, homePage, edition, updatedAt, vocab, ...rest } = next;
    this.#stored.editions[pack.id] = diff(rest, defaults) ?? {};
    this.#stored.homePage = isDefaultHome(homePage) ? null : homePage;
    // Contacts saved under a name the organisation had stay its own staff after the next rename.
    const name = next.identity.organizationName;
    if (name !== defaults.identity.organizationName && !this.#stored.formerNames.includes(name)) this.#stored.formerNames = [...this.#stored.formerNames, name].slice(-20);
    return this.#commit();
  }

  /** Whether a save changes nothing but the home page's sections (Access management lets some roles do only that). */
  changesOnlyHome(input) {
    if (!isObject(input)) return false;
    const stable = (value) => JSON.stringify(value, (_k, x) => (isObject(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => a.localeCompare(b))) : x));
    const rest = ({ presenter, homePage, edition, updatedAt, vocab, ...others }) => stable(others);
    try {
      const now = this.view();
      return rest(sanitize(input, now, defaultsFor(industry.active()))) === rest(now);
    } catch {
      return false;
    }
  }

  /** Back to the edition's defaults (the home page's layout too, unless it is kept). */
  async reset({ keepHomePage = false } = {}) {
    delete this.#stored.editions[industry.active().id];
    if (!keepHomePage) this.#stored.homePage = null;
    return this.#commit();
  }

  /** One agent's picture in this edition: an upload, a built-in portrait or one of the gallery's faces; "" for its own. */
  async setAgentPhoto(key, photo) {
    if (!Object.hasOwn(AGENTS, key)) throw badRequest("No such agent");
    if (typeof photo !== "string") throw badRequest("photo must be an image address, or empty for the agent's own portrait");
    const now = this.view();
    return this.save({ ...now, agents: { ...now.agents, [key]: { photo: photo.trim() } } });
  }

  /** Stores an uploaded image under its content hash and returns its address. */
  async saveAsset(buffer) {
    const now = Date.now();
    this.#uploads = this.#uploads.filter((at) => now - at < 600_000);
    if (this.#uploads.length >= 60) throw Object.assign(new Error("Too many uploads: try again in a few minutes"), { status: 429 });
    const { kind, width, height } = checkImage(buffer);
    const name = `${sha(buffer)}.${kind}`;
    const file = path.join(ASSET_DIR, name);
    if (!existsSync(file)) {
      await fs.mkdir(ASSET_DIR, { recursive: true });
      if ((await fs.readdir(ASSET_DIR)).length >= MAX_ASSETS) throw Object.assign(new Error("The image library is full: reset unused branding first"), { status: 507 });
      await writeJson(file, buffer);
    }
    this.#uploads.push(now);
    return { url: `/brand-assets/${name}`, type: MIME[kind], bytes: buffer.length, width, height };
  }

  /** The current branding with its uploaded images inside, to move a look to another copy of the app. */
  async exportKit() {
    const { edition, updatedAt, presenter, vocab, ...branding } = this.view();
    const urls = new Set(JSON.stringify(branding).match(/\/brand-assets\/[a-f0-9]{32}\.(?:png|jpg|webp)/g) ?? []);
    const assets = {};
    for (const url of urls) assets[url.slice(14)] = (await fs.readFile(path.join(ASSET_DIR, url.slice(14)))).toString("base64");
    return { kind: KIT, version: 1, exportedAt: new Date().toISOString(), edition: edition.id, branding, assets };
  }

  /** A kit exported by exportKit: its images are checked like uploads (type, size, content hash), then it is saved. */
  async importKit(kit) {
    if (!isObject(kit) || kit.kind !== KIT || kit.version !== 1 || !isObject(kit.branding)) throw badRequest("This is not a branding export from this app");
    const entries = Object.entries(isObject(kit.assets) ? kit.assets : {});
    if (entries.length > 24) throw badRequest("A branding export can carry up to 24 images");
    const files = entries.map(([name, data]) => {
      if (!ASSET_FILE.test(name) || typeof data !== "string" || !/^[A-Za-z0-9+/]+={0,2}$/.test(data)) throw badRequest(`Image ${String(name).slice(0, 60)} is not valid`);
      const buffer = Buffer.from(data, "base64");
      const { kind } = checkImage(buffer);
      if (`${sha(buffer)}.${kind}` !== name) throw badRequest(`Image ${name} does not match its content`);
      return { name, buffer };
    });
    await fs.mkdir(ASSET_DIR, { recursive: true });
    for (const { name, buffer } of files) if (!existsSync(path.join(ASSET_DIR, name))) await writeJson(path.join(ASSET_DIR, name), buffer);
    return this.save(kit.branding);
  }

  /** index.html with the organisation's title, icon and splash screen (no flash of the default brand on load). */
  page(html) {
    const b = this.view();
    const { organizationName: org, productName, tagline, shortName } = b.identity;
    const { emblem, wordmark } = b.logos;
    const favicon = b.logos.favicon || DEFAULT_LOGOS.favicon;
    const type = MIME[favicon.split(".").pop().toLowerCase()] ?? "image/png";
    const c = b.theme.colors;
    const mode = ["dark", "light", "classic"].includes(b.theme.mode) ? b.theme.mode : "light";
    // A wide emblem is the logo itself (QNBN's, on its plate): the splash shows it once, still, instead of turning a
    // mark above a wordmark.
    const logoOnly = isWideLogo(emblem);
    const splashWordmark = logoOnly ? emblem : mode === "dark" ? b.logos.wordmarkOnDark || wordmark : wordmark;
    const preload = (href, fallback) => (tag) => (href === fallback ? tag : href ? `<link rel="preload" as="image" href="${escapeHtml(href)}" />` : "");
    return html
      // Both Aurora looks have a coloured (dark) navigation; the classic look keeps the preset's choice.
      .replace(/<html lang="en">/, () => `<html lang="en" data-theme="${mode}" data-chrome="${mode === "classic" ? b.theme.chrome : "dark"}">`)
      .replace(/<title>[^<]*<\/title>/, () => `<title>${escapeHtml(org)} · ${escapeHtml(productName)}</title>`)
      .replace(/<meta name="theme-color"[^>]*>/, () => `<meta name="theme-color" content="${mode === "dark" ? "#060a13" : mode === "light" ? "#f6f8fb" : c.brand}" />`)
      .replace(/<link rel="icon"[^>]*>/, () => `<link rel="icon" type="${type}" href="${escapeHtml(favicon)}" />`)
      .replace(/<link rel="apple-touch-icon"[^>]*>/, (tag) => (favicon === DEFAULT_LOGOS.favicon ? tag : `<link rel="apple-touch-icon" href="${escapeHtml(favicon)}" />`))
      .replace(/<link rel="preload" as="image" href="\/brand\/emblem\.webp"[^>]*>/, preload(emblem, DEFAULT_LOGOS.emblem))
      .replace(/<link rel="preload" as="image" href="\/brand\/wordmark\.webp"[^>]*>/, preload(logoOnly ? "" : splashWordmark, DEFAULT_LOGOS.wordmark))
      .replace(/(<div id="splash"[^>]*aria-label=")[^"]*/, (_, start) => `${start}Loading ${escapeHtml(org)}`)
      .replace(/<div class="sp-stage">[\s\S]*?<\/div>/, (stage) => (logoOnly ? "" : stage))
      .replace(/<img class="sp-emblem"[^>]*>/, (tag) => (emblem === DEFAULT_LOGOS.emblem ? tag : emblem ? `<img class="sp-emblem" src="${escapeHtml(emblem)}" alt="" />` : ""))
      .replace(/<img class="sp-wordmark"[^>]*>/, (tag) => (splashWordmark === DEFAULT_LOGOS.wordmark ? tag.replace(/alt="[^"]*"/, `alt="${escapeHtml(org)}"`) : splashWordmark ? `<img class="sp-wordmark${logoOnly ? " is-logo" : ""}" src="${escapeHtml(splashWordmark)}" alt="${escapeHtml(org)}" />` : `<p class="sp-name">${escapeHtml(shortName)}</p>`))
      .replace(/(<p class="sp-tagline">)[^<]*/, (_, start) => `${start}${escapeHtml(tagline)}`)
      .replace(/(<p class="sp-foot">)[^<]*/, (_, start) => `${start}${escapeHtml(productName)} · AI agents on Microsoft Azure`)
      .replace("</head>", () => `${splashStyle(c, mode, b.theme.font)}</head>`);
  }
}

/** The splash in the theme's colours, and the organisation's name in type when it has no wordmark image. */
function splashStyle({ brand, highlight }, mode = "light", font = "serif") {
  // A logo shown on its own (a wide emblem) sits a little smaller than a wordmark; a sans theme's tagline is upright sans.
  const logo = `#splash .sp-wordmark.is-logo{width:clamp(210px,34vh,320px)}`;
  const sans = font === "serif" ? "" : `#splash .sp-tagline{font:500 clamp(14px,2vh,17px)/1.35 "Segoe UI Variable Text","Segoe UI",system-ui,sans-serif;letter-spacing:.01em}`;
  if (mode === "dark") {
    return `<style>html{background:#060a13}#splash{background:radial-gradient(900px 520px at 82% -10%,rgb(91 140 255 / .26),transparent 60%),radial-gradient(760px 520px at 8% 110%,rgb(46 230 197 / .12),transparent 60%),#060a13}#splash .sp-name{margin:0;font:600 clamp(26px,4.6vh,40px)/1.1 "Segoe UI Variable Display","Segoe UI",system-ui,sans-serif;letter-spacing:.14em;text-transform:uppercase;color:#e9eef8;animation:sp-rise .9s .3s ease-out both}#splash .sp-tagline{color:#a9b6cf}#splash .sp-foot{color:#6f7d97}#splash .sp-progress{background:rgb(148 170 214 / .16)}#splash .sp-progress i{background:linear-gradient(90deg,transparent,#22d3ee,#a78bfa,transparent)}${logo}${sans}@media (prefers-reduced-motion:reduce){#splash .sp-name{animation:none}}</style>`;
  }
  const name = `#splash .sp-name{margin:0;font:600 clamp(26px,4.6vh,40px)/1.1 Georgia,"Times New Roman",serif;letter-spacing:.12em;text-transform:uppercase;color:${brand};animation:sp-rise .9s .3s ease-out both}@media (prefers-reduced-motion:reduce){#splash .sp-name{animation:none}}`;
  if (highlight === PRESETS.althuraya.colors.highlight) return `<style>${name}${logo}${sans}</style>`;
  return `<style>${name}${logo}${sans}#splash .sp-tagline{color:color-mix(in srgb,${highlight} 80%,#000)}#splash .sp-progress{background:color-mix(in srgb,${highlight} 14%,#fff)}#splash .sp-progress i{background:linear-gradient(90deg,transparent,${highlight},transparent)}</style>`;
}

/** The logo emails carry: the default PNG (undefined), an uploaded or built-in PNG or JPEG, or none (null: the name in type). */
function emailLogoOf(wordmark) {
  if (wordmark === DEFAULT_LOGOS.wordmark) return undefined;
  const file = /\.(png|jpe?g)$/i.test(wordmark ?? "") ? imageFile(wordmark) : null;
  if (!file) return null;
  return { file, contentType: /\.png$/i.test(file) ? "image/png" : "image/jpeg" };
}

export const branding = new Branding();
