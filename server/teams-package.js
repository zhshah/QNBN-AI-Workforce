import { createHash } from "node:crypto";
import { crc32, deflateRawSync, deflateSync } from "node:zlib";

/**
 * The Microsoft Teams app package, made in code: manifest.json (schema 1.17) with the bot, and its two icons (a
 * 192 × 192 colour icon and a 32 × 32 white outline) drawn from the organisation's palette, zipped. No image or ZIP
 * library: a small PNG encoder and ZIP writer over node:zlib.
 */

export const MANIFEST_VERSION = "1.17";
const SCHEMA = `https://developer.microsoft.com/en-us/json-schemas/teams/v${MANIFEST_VERSION}/MicrosoftTeams.schema.json`;
// With "Also in Microsoft 365 Copilot Chat" on, the same app (and bot) is a custom engine agent too: manifest 1.20 or later.
export const COPILOT_MANIFEST_VERSION = "1.22";
const COPILOT_SCHEMA = `https://developer.microsoft.com/json-schemas/teams/v${COPILOT_MANIFEST_VERSION}/MicrosoftTeams.schema.json`;

// ---- PNG ----

function pngChunk(type, data) {
  const head = Buffer.alloc(4);
  head.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body) >>> 0);
  return Buffer.concat([head, body, crc]);
}

/** An 8-bit RGBA image (width × height × 4 bytes, rows top to bottom) as a PNG file. */
export function encodePng(width, height, rgba) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 6, 0, 0, 0], 8);
  const stride = width * 4;
  const rows = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) rgba.copy(rows, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), pngChunk("IHDR", header), pngChunk("IDAT", deflateSync(rows, { level: 9 })), pngChunk("IEND", Buffer.alloc(0))]);
}

// ---- ZIP ----

// A fixed timestamp keeps the same package byte-for-byte the same (1 January 2026, 00:00).
const DOS_TIME = 0;
const DOS_DATE = ((2026 - 1980) << 9) | (1 << 5) | 1;

/** Files ({ name, data }) as a ZIP archive: deflated where that is smaller, UTF-8 names, no directories. */
export function zipFiles(files) {
  const parts = [];
  const central = [];
  let offset = 0;
  for (const file of files) {
    const name = Buffer.from(file.name, "utf8");
    const packed = deflateRawSync(file.data, { level: 9 });
    const deflated = packed.length < file.data.length;
    const body = deflated ? packed : file.data;
    const crc = crc32(file.data) >>> 0;
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(deflated ? 8 : 0, 8);
    local.writeUInt16LE(DOS_TIME, 10);
    local.writeUInt16LE(DOS_DATE, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(body.length, 18);
    local.writeUInt32LE(file.data.length, 22);
    local.writeUInt16LE(name.length, 26);
    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50, 0);
    entry.writeUInt16LE(20, 4);
    entry.writeUInt16LE(20, 6);
    entry.writeUInt16LE(0x0800, 8);
    entry.writeUInt16LE(deflated ? 8 : 0, 10);
    entry.writeUInt16LE(DOS_TIME, 12);
    entry.writeUInt16LE(DOS_DATE, 14);
    entry.writeUInt32LE(crc, 16);
    entry.writeUInt32LE(body.length, 20);
    entry.writeUInt32LE(file.data.length, 24);
    entry.writeUInt16LE(name.length, 28);
    entry.writeUInt32LE(offset, 42);
    parts.push(local, name, body);
    central.push(entry, name);
    offset += local.length + name.length + body.length;
  }
  const size = central.reduce((n, b) => n + b.length, 0);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(size, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, ...central, end]);
}

// ---- the icons: a gate with a pointed arch over waves, and the star of the Pleiades (Al Thuraya) ----

const hexRgb = (hex, fallback) => {
  const m = /^#?([0-9a-f]{6})$/i.exec(String(hex ?? ""));
  const v = m ? m[1] : fallback;
  return [0, 2, 4].map((i) => parseInt(v.slice(i, i + 2), 16));
};

// Shapes in a 192-unit design space.
const inArch = (x, y, halfWidth, radius, base, bottom) => {
  if (y > base) return y <= bottom && Math.abs(x - 96) <= halfWidth;
  const offset = radius - halfWidth;
  return Math.hypot(x - (96 + offset), y - base) <= radius && Math.hypot(x - (96 - offset), y - base) <= radius;
};
const gate = (x, y) => inArch(x, y, 34, 62, 98, 146) && !inArch(x, y, 21, 50, 98, 147);
const waves = (x, y) => x >= 44 && x <= 148 && Math.abs(y - (154 + 3.5 * Math.sin((x - 44) / 9))) <= 4.2;
const STAR = Array.from({ length: 8 }, (_, i) => {
  const angle = (i * Math.PI) / 4 - Math.PI / 2;
  const r = i % 2 ? 5 : 20;
  return [138 + r * Math.cos(angle), 54 + r * Math.sin(angle)];
});
function inPolygon(points, x, y) {
  let inside = false;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const [xi, yi] = points[i];
    const [xj, yj] = points[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
const star = (x, y) => inPolygon(STAR, x, y);

/** Draws the layers (each { color, inside(x, y) } in design units) at `size` pixels, 4 × 4 samples per pixel. */
function draw(size, layers) {
  const rgba = Buffer.alloc(size * size * 4);
  const scale = 192 / size;
  const n = 4;
  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      let [r, g, b, a] = [0, 0, 0, 0];
      for (const layer of layers) {
        let hits = 0;
        for (let sy = 0; sy < n; sy++) for (let sx = 0; sx < n; sx++) if (layer.inside((px + (sx + 0.5) / n) * scale, (py + (sy + 0.5) / n) * scale)) hits++;
        const cover = hits / (n * n);
        if (!cover) continue;
        const out = cover + a * (1 - cover);
        [r, g, b] = [0, 1, 2].map((i) => (layer.color[i] * cover + [r, g, b][i] * a * (1 - cover)) / out);
        a = out;
      }
      rgba.set([Math.round(r), Math.round(g), Math.round(b), Math.round(a * 255)], (py * size + px) * 4);
    }
  }
  return encodePng(size, size, rgba);
}

/** The colour icon (192 × 192, full bleed: a gold gate and star on the brand colour) and the outline (32 × 32, white). */
export function drawIcons(palette = {}) {
  const brand = hexRgb(palette.brand, "0c192d");
  const gold = hexRgb(palette.highlight, "a8864a");
  const white = [255, 255, 255];
  return {
    color: draw(192, [
      { color: brand, inside: () => true },
      { color: gold, inside: (x, y) => gate(x, y) || waves(x, y) || star(x, y) },
    ]),
    outline: draw(32, [{ color: white, inside: (x, y) => gate(x, y) || waves(x, y) || star(x, y) }]),
  };
}

// ---- the manifest ----

/** A stable GUID from a name (UUID version 5 layout over SHA-1). */
export function guidFrom(name) {
  const h = createHash("sha1").update(name).digest();
  h[6] = (h[6] & 0x0f) | 0x50;
  h[8] = (h[8] & 0x3f) | 0x80;
  const x = h.subarray(0, 16).toString("hex");
  return `${x.slice(0, 8)}-${x.slice(8, 12)}-${x.slice(12, 16)}-${x.slice(16, 20)}-${x.slice(20, 32)}`;
}

const clip = (text, max) => {
  const flat = String(text ?? "").replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 1).trimEnd()}…` : flat;
};

export const COMMANDS = [
  { title: "help", description: "What I can do for you in Teams" },
  { title: "status", description: "The operation right now: missions, approvals, calls and the autopilot" },
  { title: "approvals", description: "Approvals waiting for you, to decide here" },
  { title: "missions", description: "Missions running and the ones that need a person" },
  { title: "value", description: "Value the AI agents created today" },
  { title: "assign", description: "assign <agent> <job>: give an AI agent a job, if your role allows it" },
];

/**
 * manifest.json for the organisation's Teams app (names, colours and descriptions from its branding and edition). With
 * `copilot`, the bot is also a custom engine agent in Microsoft 365 Copilot Chat (the same chats, cards and approvals).
 */
export function buildManifest({ appId, botId, version, host, callbackHost = "", product, organisation, shortName, edition, accentColor, copilot = false }) {
  const site = host ? `https://${host}` : "https://localhost";
  const scopes = ["personal", "team", "groupChat"];
  return {
    $schema: copilot ? COPILOT_SCHEMA : SCHEMA,
    manifestVersion: copilot ? COPILOT_MANIFEST_VERSION : MANIFEST_VERSION,
    version,
    id: appId,
    developer: { name: clip(organisation, 32), websiteUrl: `${site}/`, privacyUrl: `${site}/?page=privacy`, termsOfUseUrl: `${site}/?page=terms` },
    name: { short: clip(product, 30), full: clip(`${product} · ${organisation}`, 100) },
    description: {
      short: clip(`Approve, get alerts and chat with ${shortName}'s AI agents`, 80),
      full: clip(
        `${product} brings ${organisation}'s AI workforce into Microsoft Teams (${edition} edition). Approve or reject purchase orders, AI agents' requests and autonomous decisions on rich cards that update everywhere once someone decides; get alerts when a mission needs a person, when one completes with the value it created, when a VIP arrives, and a daily digest. Ask the AI workforce anything: answers come from Azure AI Search, Microsoft Fabric, Dynamics 365 and the live operation, with their sources. Commands: ${COMMANDS.map((c) => c.title).join(", ")}. Every decision is checked against the person's role in Access management and recorded in the audit trail.`,
        4000,
      ),
    },
    icons: { color: "color.png", outline: "outline.png" },
    accentColor,
    bots: [{ botId, scopes, supportsFiles: false, isNotificationOnly: false, commandLists: [{ scopes, commands: COMMANDS }] }],
    ...(copilot ? { copilotAgents: { customEngineAgents: [{ id: botId, type: "bot", disclaimer: { text: clip(`${product}'s AI agents answer from ${organisation}'s live operation. Every action is checked against your role in Access management, approvals go to the designated approver, and everything is audited.`, 500) } }] } } : {}),
    permissions: ["identity", "messageTeamMembers"],
    validDomains: [...new Set([host, callbackHost].filter(Boolean))],
  };
}

/** The upload-ready package: manifest.json, color.png and outline.png. */
export function buildPackage(manifest, icons) {
  return zipFiles([
    { name: "manifest.json", data: Buffer.from(JSON.stringify(manifest, null, 2), "utf8") },
    { name: "color.png", data: icons.color },
    { name: "outline.png", data: icons.outline },
  ]);
}
