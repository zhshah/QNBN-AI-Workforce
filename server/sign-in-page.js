/**
 * The console's sign-in page: what anyone who is not signed in sees at /, and where signing out lands (/?signed-out=1).
 * A night in the organisation's colours where light runs along bundles of fibre (a canvas). On a wide screen two columns:
 * the brand, the product's name and the sign-in card on the left, and a bento of six tiles on what the platform does, in
 * the edition's words, on the right; on a smaller screen the sign-in first and the tiles under it. Self-contained under
 * the page's nonce: no inline handlers or style attributes, and no requests beyond the same-origin fonts and icons in
 * SIGN_IN_ASSETS and the logos and agents' portraits it is given (under /brand/, /brand-assets/ or /agents/; any other
 * address is dropped).
 */

const esc = (value) => String(value ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const TENANT = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const HEX = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;
// One file directly under a folder the page may load images from.
const IMAGE = /^\/(?:brand|brand-assets|agents|ms-icons)\/[a-z0-9][a-z0-9_-]*(?:\.[a-z0-9_-]+)*\.(?:webp|png|jpe?g|svg)$/i;
// A path on this site (not //host or /\host).
const LOCAL = /^\/(?![/\\])[^\s"'<>\\]*$/;
const SIGN_IN = "/.auth/login/aad?post_login_redirect_uri=/";
// The telecom edition's theme (server/branding.js, PRESETS.telecom): what a missing or invalid colour falls back to.
const DEFAULT_COLORS = { brand: "#21102a", accent: "#542e60", accent2: "#ab206b", highlight: "#e8a33d", success: "#1d7a4b", warning: "#946200", danger: "#c4314b", canvas: "#f6f4f8" };
const FONT_FILES = { inter: "/fonts/inter-latin-wght.woff2", grotesk: "/fonts/space-grotesk-latin-wght.woff2" };
const CLOUD = [
  ["Dynamics 365", "/ms-icons/d365.svg"],
  ["Microsoft Fabric", "/ms-icons/fabric.svg"],
  ["Azure Communication Services", "/ms-icons/acs.svg"],
  ["Microsoft Foundry", "/ms-icons/foundry.svg"],
  ["Managed identity, Microsoft Entra ID", "/ms-icons/managed-identity.svg"],
];

/** The fixed files the page loads, besides the logos and portraits it is given: open these without sign-in. */
export const SIGN_IN_ASSETS = Object.freeze([...Object.values(FONT_FILES), ...CLOUD.map(([, url]) => url)]);

const SANS = `"Segoe UI Variable Text", "Segoe UI", "Inter Aurora", system-ui, -apple-system, sans-serif`;
const FONTS = {
  inter: { text: `"Inter Aurora", "Segoe UI Variable Text", "Segoe UI", system-ui, -apple-system, sans-serif`, title: `"Space Grotesk Aurora", "Inter Aurora", "Segoe UI Variable Display", "Segoe UI", system-ui, sans-serif`, preload: [FONT_FILES.inter, FONT_FILES.grotesk] },
  segoe: { text: SANS, title: `"Segoe UI Variable Display", "Segoe UI", "Inter Aurora", system-ui, sans-serif`, preload: [] },
  serif: { text: SANS, title: `Georgia, "Times New Roman", serif`, preload: [] },
};

const textOf = (value, max) => (typeof value === "string" || typeof value === "number" ? String(value) : "").replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
const imageOf = (value) => (typeof value === "string" && IMAGE.test(value) ? value : null);
const monogram = (name) => {
  const words = String(name ?? "").replace(/[^\p{L}\p{N}\s]/gu, "").split(/\s+/).filter(Boolean);
  return (words.length > 1 ? words[0][0] + words[1][0] : (words[0] ?? "").slice(0, 2)).toUpperCase() || "AI";
};

// ---------- colours: the night, the glass and text that reads on it ----------
const rgbOf = (hex) => {
  const h = hex.length === 4 ? [...hex.slice(1)].map((c) => c + c).join("") : hex.slice(1);
  return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16));
};
const hexOf = (rgb) => `#${rgb.map((v) => Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, "0")).join("")}`;
const mix = (a, b, t) => {
  const [x, y] = [rgbOf(a), rgbOf(b)];
  return hexOf(x.map((v, i) => v + (y[i] - v) * t));
};
const triplet = (hex) => rgbOf(hex).join(" ");
const luminance = (hex) => {
  const [r, g, b] = rgbOf(hex).map((v) => (v / 255 <= 0.03928 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a, b) => {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
};
/** The colour lifted toward white until it reads on the background at the ratio. */
const legible = (hex, background, ratio) => {
  for (let step = 0; step <= 25; step++) {
    const candidate = mix(hex, "#ffffff", step / 25);
    if (contrast(candidate, background) >= ratio) return candidate;
  }
  return "#ffffff";
};

function themeOf(colors) {
  const c = {};
  for (const [key, fallback] of Object.entries(DEFAULT_COLORS)) {
    const value = typeof colors?.[key] === "string" ? colors[key].trim() : "";
    c[key] = HEX.test(value) ? hexOf(rgbOf(value)) : fallback;
  }
  // The brand's colour, darkened into a night when it is not one already.
  let night = c.brand;
  for (let i = 0; i < 40 && luminance(night) > 0.011; i++) night = mix(night, "#000000", 0.12);
  const deep = mix(night, "#000000", 0.55);
  // The brightest the glass gets behind text (light passing behind it, the sheen): every text colour is checked on it.
  const glass = mix(mix(night, c.accent2, 0.3), "#ffffff", 0.1);
  const soft = mix(c.accent, "#ffffff", 0.5);
  const ok = legible(mix(c.success, "#6ee7b7", 0.6), glass, 4.8);
  const warn = legible(mix(c.warning, "#fcd34d", 0.65), glass, 4.8);
  const tones = [mix(c.accent2, "#ffffff", 0.1), c.highlight, mix(c.highlight, c.accent2, 0.45), "#22c8e5", ok, "#4ea1ff"].map((hex) => ({ rgb: triplet(hex), ink: legible(hex, glass, 4.6) }));
  return {
    c,
    night,
    deep,
    soft,
    ok,
    warn,
    tones,
    ink: legible(mix("#ffffff", c.accent, 0.04), glass, 9),
    muted: legible(mix("#ffffff", c.accent, 0.16), glass, 6.5),
    faint: legible(mix("#ffffff", c.accent, 0.3), glass, 4.8),
    eyebrow: legible(c.highlight, glass, 4.8),
    link: legible(mix(c.accent2, "#ffffff", 0.4), glass, 4.8),
    focus: legible(mix(c.highlight, "#ffffff", 0.3), glass, 4.5),
    titleEnd: legible(mix("#ffffff", c.accent2, 0.18), glass, 8),
    // The light on the canvas: the strands' colour along a bundle, their glow, the pulses and the nodes.
    fx: {
      strands: [soft, mix(c.accent2, "#ffffff", 0.25), mix(c.highlight, c.accent2, 0.4), c.highlight],
      glow: mix(c.accent2, soft, 0.35),
      pulses: [c.highlight, mix(c.accent2, "#ffffff", 0.3), mix(c.highlight, c.accent2, 0.5), "#fff8f0", soft],
      nodes: [c.highlight, mix(c.accent2, "#ffffff", 0.35), soft],
      star: "#f4f6ff",
    },
  };
}

// ---------- icons and the tiles' small pictures ----------
const ICON = {
  team: '<circle cx="9" cy="8" r="3.2"/><path d="M3.5 19.5c.7-3.3 2.9-5.2 5.5-5.2s4.8 1.9 5.5 5.2"/><circle cx="16.8" cy="9" r="2.5"/><path d="M15.6 14.2c2.5-.2 4.3 1.4 4.9 4.6"/>',
  hub: '<circle cx="12" cy="12" r="2.8"/><circle cx="5" cy="5.5" r="1.9"/><circle cx="19" cy="5.5" r="1.9"/><circle cx="12" cy="20" r="1.9"/><path d="M6.4 6.9 10 10.2M17.6 6.9 14 10.2M12 14.8v3.3"/>',
  pulse: '<path d="M3 12.5h3.6l2.2-5.5 3.6 11 2.6-6.5H21"/>',
  cube: '<path d="M12 3.2 19.6 7.6v8.8L12 20.8l-7.6-4.4V7.6L12 3.2Z"/><path d="M4.4 7.6 12 12l7.6-4.4M12 12v8.8"/>',
  shield: '<path d="M12 3.2 19 6v5.4c0 4.3-2.9 7.9-7 9.4-4.1-1.5-7-5.1-7-9.4V6l7-2.8Z"/><path d="m8.8 12 2.2 2.2 4.2-4.4"/>',
  cloud: '<path d="M7.4 18.6h9.9a4.1 4.1 0 0 0 .5-8.2 5.9 5.9 0 0 0-11.3 1.3 3.5 3.5 0 0 0 .9 6.9Z"/>',
  chat: '<path d="M4 6.6A2.6 2.6 0 0 1 6.6 4h10.8A2.6 2.6 0 0 1 20 6.6v6.8a2.6 2.6 0 0 1-2.6 2.6H10l-4.6 3.8V16A2.6 2.6 0 0 1 4 13.4V6.6Z"/><path d="M8.5 9.2h7M8.5 12.2h4.5"/>',
  chart: '<path d="M4 4.5v15h16"/><path d="m7.5 14.5 3.6-4.2 3 2.6 4.6-6.2"/>',
  flow: '<rect x="3" y="3.8" width="6.4" height="5" rx="1.6"/><rect x="14.6" y="3.8" width="6.4" height="5" rx="1.6"/><rect x="8.8" y="15.2" width="6.4" height="5" rx="1.6"/><path d="M6.2 8.8v2.4c0 .9.7 1.6 1.6 1.6h8.4c.9 0 1.6-.7 1.6-1.6V8.8M12 12.8v2.4"/>',
  check: '<path d="m6.5 12.4 3.6 3.6 7.4-7.6"/>',
  clock: '<circle cx="12" cy="12" r="8.4"/><path d="M12 7.6V12l2.9 1.9"/>',
  person: '<circle cx="12" cy="8.6" r="3.4"/><path d="M5.6 19.4c.9-3.6 3.4-5.6 6.4-5.6s5.5 2 6.4 5.6"/>',
  key: '<circle cx="8.2" cy="12" r="3.7"/><path d="M11.9 12h8.6M17.4 12v3.1M20.5 12v2.4"/>',
  audit: '<path d="M7 3.6h6.8l4.2 4.2v12.6H7Z"/><path d="M13.6 3.8v4.2h4.2M9.7 14.3l1.9 1.9 3.7-3.9"/>',
};
const icon = (name) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${ICON[name]}</svg>`;
const MS_LOGO = '<svg class="ms-logo" viewBox="0 0 21 21" aria-hidden="true" focusable="false"><rect width="10" height="10" fill="#f25022"/><rect x="11" width="10" height="10" fill="#7fba00"/><rect y="11" width="10" height="10" fill="#00a4ef"/><rect x="11" y="11" width="10" height="10" fill="#ffb900"/></svg>';

// The 3D twin tile: a small isometric district around its core exchange, or a hotel tower, linked by fibre. Drawn once.
const DISTRICT = [[1, 1.2, 1.2, 1, 2.2], [5.4, 0.8, 1, 1.2, 2.8], [2.9, 2.9, 2.2, 1.8, 4], [1, 5.3, 1.3, 1.1, 1.5], [5.4, 5, 1.2, 1.4, 2.2]];
const TOWER = [[1, 1.2, 1.2, 1, 1.6], [5.4, 0.8, 1.1, 1.1, 2], [3, 3, 1.6, 1.6, 7], [1, 5.3, 1.3, 1.1, 1.3], [5.4, 5, 1.2, 1.4, 1.8]];
function isometric(blocks) {
  const at = (x, y, z = 0) => [(x - y) * 7.4, (x + y) * 3.2 - z * 5];
  const xy = ([x, y]) => `${x.toFixed(1)} ${y.toFixed(1)}`;
  const face = (cls, points) => `<path class="${cls}" d="M${points.map(xy).join("L")}Z"/>`;
  const seen = [at(0, 0), at(8, 0), at(0, 8), at(8, 8)];
  let grid = "";
  for (let i = 0; i <= 8; i += 2) grid += `M${xy(at(i, 0))}L${xy(at(i, 8))}M${xy(at(0, i))}L${xy(at(8, i))}`;
  const faces = [...blocks]
    .sort((a, b) => a[0] + a[1] - (b[0] + b[1]))
    .map(([x, y, w, d, h]) => {
      const top = [at(x, y, h), at(x + w, y, h), at(x + w, y + d, h), at(x, y + d, h)];
      seen.push(...top);
      return face("iso-l", [at(x, y + d), at(x + w, y + d), at(x + w, y + d, h), at(x, y + d, h)]) + face("iso-r", [at(x + w, y), at(x + w, y + d), at(x + w, y + d, h), at(x + w, y, h)]) + face("iso-t", top);
    })
    .join("");
  const tops = blocks.map(([x, y, w, d, h]) => at(x + w / 2, y + d / 2, h));
  const hub = tops[2];
  const links = tops
    .filter((_, i) => i !== 2)
    .map(([x, y]) => `M${xy(hub)}Q${((hub[0] + x) / 2).toFixed(1)} ${(Math.min(hub[1], y) - 12).toFixed(1)} ${xy([x, y])}`)
    .join("");
  const dots = tops.map(([x, y]) => `<circle class="iso-dot" cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="1.7"/>`).join("");
  const xs = seen.map((p) => p[0]);
  const ys = seen.map((p) => p[1]);
  const [left, top, right, bottom] = [Math.min(...xs) - 3, Math.min(...ys) - 9, Math.max(...xs) + 3, Math.max(...ys) + 3];
  const height = 64;
  const width = Math.round(((right - left) / (bottom - top)) * height);
  return `<svg class="iso" viewBox="${left.toFixed(1)} ${top.toFixed(1)} ${(right - left).toFixed(1)} ${(bottom - top).toFixed(1)}" width="${width}" height="${height}" aria-hidden="true" focusable="false"><path class="iso-grid" d="${grid}"/>${faces}<path class="iso-link" d="${links}"/>${dots}</svg>`;
}
const ISO = { district: isometric(DISTRICT), tower: isometric(TOWER) };

const SPARKS = ["M0 15 8 13 16 14 24 8 32 10 40 5 48 7 60 3", "M0 12 10 14 20 9 30 11 40 6 50 8 60 4", "M0 9 10 8 20 10 30 7 40 8 50 5 60 6"];
// A small live chart per label: the line, the area under it (fading out) and a dot at the latest value.
const ticks = (labels) =>
  `<div class="ticks">${labels
    .map((label, i) => {
      const k = i % SPARKS.length;
      return `<span class="tick k${k}"><b>${esc(label)}</b><span class="spark"><svg viewBox="0 0 60 18" preserveAspectRatio="none" aria-hidden="true" focusable="false"><defs><linearGradient id="spark-${i}" x1="0" y1="0" x2="0" y2="1"><stop offset="0"/><stop offset="1"/></linearGradient></defs><path class="area" fill="url(#spark-${i})" d="${SPARKS[k]} 60 18 0 18Z"/><path class="line" d="${SPARKS[k]}"/></svg><i class="dot"></i></span></span>`;
    })
    .join("")}</div>`;
const chips = (labels, cls = "chips") => `<div class="${cls}">${labels.map((label) => `<span class="chip"><i></i>${esc(label)}</span>`).join("")}</div>`;
const flow = (steps, mine, person = false) => `<div class="flow">${steps.map((step, i) => `${i ? '<i class="wire"></i>' : ""}<span class="step${i === mine ? " is-mine" : ""}">${i === mine && person ? icon("person") : ""}${esc(step)}</span>`).join("")}</div>`;
const twin = (scene, labels) => `<div class="twin">${scene}${chips(labels, "twin-labels")}</div>`;
const APPROVAL = `<div class="approve"><span class="who">${icon("person")}</span><span class="what"><b>Above the limit</b><span>Approval in Teams</span></span><span class="acts"><span class="yes">${icon("check")}Approve</span><span class="no">Reject</span></span></div>`;
const CLOUD_ROW = `<div class="icons">${CLOUD.map(([name, url]) => `<span class="ico" title="${esc(name)}"><img src="${url}" alt="" width="22" height="22" decoding="async"></span>`).join("")}</div>`;

// ---------- the AI workforce and what the platform does, in the edition's words ----------
function crewOf(list) {
  return (Array.isArray(list) ? list : [])
    .filter((agent) => agent && typeof agent === "object")
    .slice(0, 100)
    .map((agent) => ({ name: textOf(agent.name, 60), title: textOf(agent.title, 80), portrait: imageOf(agent.portrait) }));
}

// "NOC Incident Agent" → "NOC incident": the job without "Agent", acronyms kept.
const roleOf = (title) =>
  title
    .replace(/\s+agent$/i, "")
    .split(" ")
    .map((word) => (/[A-Z]{2}|\d/.test(word) ? word : word.toLowerCase()))
    .join(" ");
const listOf = (items) => (items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`);

function crewLine(crew) {
  const n = crew.length;
  if (!n) return "AI agents on shift around the clock: they answer, act and hand work to each other until it is done.";
  const roles = [...new Set(crew.map((agent) => roleOf(agent.title)).filter(Boolean))].slice(0, 4);
  const more = n - roles.length;
  const named = roles.length && more > 0 ? [...roles, `${more} more`] : roles;
  return `${n} AI agent${n === 1 ? "" : "s"} on shift${named.length ? `: ${listOf(named)}` : ""}.`;
}

function faces(crew) {
  const shown = crew.slice(0, 7).map((agent) => {
    const label = esc([agent.name, agent.title].filter(Boolean).join(" · "));
    return agent.portrait ? `<span class="face" title="${label}"><img src="${esc(agent.portrait)}" alt="" width="36" height="36" decoding="async"></span>` : `<span class="face is-mono" title="${label}">${esc(monogram(agent.name || agent.title))}</span>`;
  });
  if (crew.length > 7) shown.push(`<span class="face is-more">+${crew.length - 7}</span>`);
  return `<div class="crew"><span class="faces">${shown.join("")}</span><span class="shift"><i></i>On shift</span></div>`;
}

// Each tile: its colour (a tone of the theme), its icon, a word on what kind of thing it is, its name, a sentence and a picture.
function featuresOf(edition, crew) {
  const workforce = { tone: 0, icon: "team", eyebrow: "Agents", title: "AI workforce", text: crewLine(crew), visual: faces(crew) };
  const orchestrator = { tone: 1, icon: "hub", eyebrow: "Coordination", title: "AI Orchestrator", text: "Ask for anything in plain words. It plans the work across agents, people and partners; nothing runs until a person confirms.", visual: flow(["Plan", "You confirm", "Agents deliver"], 1, true) };
  const people = { tone: 4, icon: "shield", eyebrow: "Governance", title: "Human in the loop & guardrails", text: "People approve what matters, in Teams or on a call. Rules in plain words, one switch pauses every agent, and every action is audited.", visual: APPROVAL };
  const cloud = { tone: 5, icon: "cloud", eyebrow: "Integration", title: "Connected to the Microsoft Cloud", text: "Dynamics 365, Microsoft Fabric, Teams, Azure Communication Services and Microsoft Foundry, keyless with Microsoft Entra ID.", visual: CLOUD_ROW };
  if (edition === "telecom") {
    return [
      workforce,
      orchestrator,
      { tone: 2, icon: "pulse", eyebrow: "Assurance", title: "Network operations", text: "Faults, orders and SLAs, live. Alarms become incidents, every repair runs against its SLA clock, and the agents work the runbooks.", visual: ticks(["Faults", "Orders", "SLAs"]) },
      { tone: 3, icon: "cube", eyebrow: "Simulation", title: "3D Digital Twin & Live Operations", text: "The core exchange in 3D, 72 hours ahead, and the national network on Azure Maps: simulate a fault, watch the agents restore it.", visual: twin(ISO.district, ["Core exchange in 3D", "Azure Maps, live"]) },
      people,
      cloud,
    ];
  }
  if (edition === "hospitality") {
    return [
      workforce,
      orchestrator,
      { tone: 2, icon: "chat", eyebrow: "Conversations", title: "Every channel", text: "Phone, WhatsApp, SMS, email and the lobby avatar, in English and Arabic. Every conversation is recorded, transcribed and summarised.", visual: chips(["Phone", "WhatsApp", "SMS", "Email", "Avatar"]) },
      { tone: 3, icon: "cube", eyebrow: "Prediction", title: "3D Digital Twin", text: "The hotel live in 3D: every room, agent and arriving guest, with IoT predictions that start the fix before guests notice.", visual: twin(ISO.tower, ["Every room, live", "IoT predictions"]) },
      people,
      cloud,
    ];
  }
  return [
    workforce,
    orchestrator,
    { tone: 2, icon: "chart", eyebrow: "Insight", title: "Operations, live", text: "The executive overview and the operations board, live from the records, with forecasts, anomalies and the next best action.", visual: ticks(["Overview", "Forecasts", "Anomalies"]) },
    { tone: 3, icon: "flow", eyebrow: "Automation", title: "Processes without code", text: "Describe a process in plain words or draw it, rehearse it on today's data without contacting anyone, and the agents run it.", visual: flow(["Describe", "Rehearse", "Agents run it"], 2) },
    people,
    cloud,
  ];
}

// ---------- the stylesheet (under the nonce) ----------
function stylesheet(t, font) {
  const tones = t.tones.map((tone, i) => `.t${i}{--c:${tone.rgb};--ci:${tone.ink}}`).join("");
  return `
@font-face{font-family:"Inter Aurora";font-style:normal;font-weight:100 900;font-display:swap;src:url("${FONT_FILES.inter}") format("woff2")}
@font-face{font-family:"Space Grotesk Aurora";font-style:normal;font-weight:300 700;font-display:swap;src:url("${FONT_FILES.grotesk}") format("woff2")}
:root{color-scheme:dark;--night:${t.night};--deep:${t.deep};--deep-rgb:${triplet(t.deep)};--accent-rgb:${triplet(t.c.accent)};--accent2-rgb:${triplet(t.c.accent2)};--hl-rgb:${triplet(t.c.highlight)};--soft-rgb:${triplet(t.soft)};--ok:${t.ok};--ok-rgb:${triplet(t.ok)};--warn:${t.warn};--warn-rgb:${triplet(t.warn)};--ink:${t.ink};--muted:${t.muted};--faint:${t.faint};--eyebrow:${t.eyebrow};--link:${t.link};--focus:${t.focus};--title-end:${t.titleEnd};--text:${font.text};--title:${font.title};--ease:cubic-bezier(.2,.8,.2,1);--pad-x:clamp(28px,3.2vw,72px)}
*,*::before,*::after{box-sizing:border-box}
html{background:var(--deep);-webkit-text-size-adjust:100%;text-size-adjust:100%}
body{margin:0;min-height:100vh;min-height:100dvh;overflow-x:hidden;color:var(--ink);font:400 15px/1.55 var(--text);-webkit-font-smoothing:antialiased;-moz-osx-font-smoothing:grayscale}
::selection{background:rgb(var(--accent2-rgb)/.55);color:#fff}
:focus-visible{outline:2px solid var(--focus);outline-offset:3px}

/* The night: the brand's colour, a slow aurora, the fibre light (canvas), grain, and a veil that keeps it quiet behind the words. */
.backdrop{position:fixed;inset:0;z-index:0;overflow:hidden;pointer-events:none;background:radial-gradient(130% 90% at 50% 0%,var(--night) 0%,var(--deep) 72%)}
.sky{position:absolute;inset:-18%;opacity:.8;background:radial-gradient(36% 40% at 76% 14%,rgb(var(--accent2-rgb)/.42),transparent 70%),radial-gradient(34% 42% at 18% 80%,rgb(var(--accent-rgb)/.7),transparent 72%),radial-gradient(30% 32% at 52% 48%,rgb(var(--soft-rgb)/.1),transparent 70%),radial-gradient(22% 28% at 92% 84%,rgb(var(--hl-rgb)/.15),transparent 70%),radial-gradient(26% 30% at 6% 10%,rgb(var(--accent2-rgb)/.2),transparent 70%);animation:drift 64s ease-in-out infinite alternate;will-change:transform}
.fx{position:absolute;inset:0;display:block;width:100%;height:100%}
.grain{position:absolute;inset:0;opacity:.045;background-size:128px 128px}
.vignette{position:absolute;inset:0;background:radial-gradient(120% 95% at 50% 42%,transparent 48%,rgb(0 0 0/.62) 100%),linear-gradient(180deg,rgb(var(--deep-rgb)/.62),rgb(var(--deep-rgb)/.38) 55%,rgb(var(--deep-rgb)/.5))}
@keyframes drift{0%{transform:translate3d(-2%,-1.5%,0) rotate(0deg) scale(1)}50%{transform:translate3d(2%,1.5%,0) rotate(3deg) scale(1.05)}100%{transform:translate3d(-1%,2%,0) rotate(-2deg) scale(1.02)}}

/* Phones: the sign-in, then the tiles in one column. From 760px the tiles in two columns under the sign-in, from 960px as
   a bento (a wide and a narrow tile in each row, in turn). From 1180px two columns on one screen: the sign-in on the left,
   the bento on the right. */
.page{position:relative;z-index:1;display:flex;flex-direction:column;min-height:100vh;min-height:100dvh}
.stage{flex:1;display:flex;flex-direction:column;justify-content:center;gap:44px;width:100%;max-width:1720px;margin:0 auto;padding:max(28px,env(safe-area-inset-top)) max(18px,env(safe-area-inset-right)) 36px max(18px,env(safe-area-inset-left))}
.intro{width:100%;max-width:520px;margin:0 auto;text-align:center}
.platform{width:100%;max-width:560px;margin:0 auto}

/* The sign-in: the brand, the product's name in large type, a card of glass with Sign in with Microsoft, three facts. */
.brand{display:flex;justify-content:center;margin:0 0 22px}
.plate{display:inline-flex;align-items:center;justify-content:center;padding:9px 16px;border-radius:16px;background:#fff;box-shadow:0 0 0 1px rgb(255 255 255/.5),0 0 0 6px rgb(255 255 255/.05),0 18px 36px -18px rgb(var(--accent2-rgb)/.85)}
.plate img{display:block;width:auto;height:40px;max-width:180px;object-fit:contain}
.on-dark img{display:block;width:auto;height:34px;max-width:240px;object-fit:contain;filter:drop-shadow(0 6px 18px rgb(var(--accent2-rgb)/.35))}
.monogram{display:grid;place-items:center;width:56px;height:56px;border-radius:17px;color:#fff;font:700 20px/1 var(--title);letter-spacing:.02em;background:linear-gradient(140deg,rgb(var(--accent2-rgb)),rgb(var(--accent-rgb)));box-shadow:inset 0 0 0 1px rgb(255 255 255/.22),0 16px 34px -14px rgb(var(--accent2-rgb)/.9)}
.org{margin:0 0 12px;color:var(--eyebrow);font:650 11.5px/1.45 var(--text);letter-spacing:.16em;text-transform:uppercase;text-wrap:balance;overflow-wrap:anywhere}
h1{margin:0;padding-bottom:.05em;color:var(--ink);font:650 clamp(30px,8.6vw,40px)/1.08 var(--title);letter-spacing:-.03em;text-wrap:balance;overflow-wrap:anywhere;background:linear-gradient(180deg,#fff 35%,var(--title-end));-webkit-background-clip:text;background-clip:text;-webkit-text-fill-color:transparent}
.tagline{margin:12px auto 0;max-width:34ch;color:var(--muted);font-size:16.5px;line-height:1.5;text-wrap:balance}
.signin{position:relative;isolation:isolate;margin:30px 0 0;padding:22px;border-radius:22px;text-align:left;background:linear-gradient(180deg,rgb(255 255 255/.085),rgb(255 255 255/.03) 55%,rgb(255 255 255/.02)),rgb(var(--deep-rgb)/.6);border:1px solid rgb(255 255 255/.1);box-shadow:inset 0 1px 0 rgb(255 255 255/.12),0 44px 90px -44px rgb(0 0 0/.95),0 0 120px -48px rgb(var(--accent2-rgb)/.3);-webkit-backdrop-filter:blur(22px) saturate(1.35);backdrop-filter:blur(22px) saturate(1.35);transition:border-color .45s var(--ease),box-shadow .45s var(--ease)}
.signin::before{content:"";position:absolute;inset:-1px;border-radius:inherit;padding:1px;pointer-events:none;background:linear-gradient(160deg,rgb(255 255 255/.3),rgb(255 255 255/.05) 32%,rgb(255 255 255/0) 60%,rgb(var(--accent2-rgb)/.4));-webkit-mask:linear-gradient(#000 0 0) content-box,linear-gradient(#000 0 0);-webkit-mask-composite:xor;mask:linear-gradient(#000 0 0) content-box exclude,linear-gradient(#000 0 0)}
/* Now and then a pulse of light runs along the card's top edge, as along a fibre. */
.signin::after{content:"";position:absolute;top:-1px;left:28px;right:28px;height:1px;pointer-events:none;background:linear-gradient(90deg,transparent,rgb(var(--hl-rgb)/.9) 40%,#fff 50%,transparent 60%) no-repeat;background-size:45% 100%;background-position:-80% 0;animation:fibre 7s cubic-bezier(.45,0,.2,1) 1.2s infinite}
@keyframes fibre{0%{background-position:-80% 0;opacity:0}6%,50%{opacity:1}58%,100%{background-position:180% 0;opacity:0}}
.signin:focus-within{border-color:rgb(var(--hl-rgb)/.32);box-shadow:inset 0 1px 0 rgb(255 255 255/.12),0 44px 90px -44px rgb(0 0 0/.95),0 0 120px -40px rgb(var(--accent2-rgb)/.55)}
.notices:empty{display:none}
.notice{display:flex;gap:12px;align-items:flex-start;margin:0 0 18px;padding:14px 16px 15px;border-radius:15px;background:linear-gradient(180deg,rgb(var(--ok-rgb)/.12),rgb(var(--ok-rgb)/.05));border:1px solid rgb(var(--ok-rgb)/.3)}
.notice.is-warn{background:linear-gradient(180deg,rgb(var(--warn-rgb)/.12),rgb(var(--warn-rgb)/.05));border-color:rgb(var(--warn-rgb)/.32)}
.notice-icon{display:grid;place-items:center;flex:none;width:28px;height:28px;border-radius:50%;color:var(--ok);background:rgb(var(--ok-rgb)/.16);box-shadow:inset 0 0 0 1px rgb(var(--ok-rgb)/.45)}
.notice.is-warn .notice-icon{color:var(--warn);background:rgb(var(--warn-rgb)/.16);box-shadow:inset 0 0 0 1px rgb(var(--warn-rgb)/.45)}
.notice-icon svg{width:16px;height:16px}
.notice p{margin:0;color:var(--muted);font-size:13.5px;line-height:1.5}
.notice .notice-title{margin:3px 0;color:var(--ink);font-size:14.5px;font-weight:650;line-height:1.35}
.notice a{display:inline-block;margin-top:8px;color:var(--link);font-size:13.5px;font-weight:600;text-decoration:underline;text-decoration-thickness:1px;text-underline-offset:3px}
.notice a:hover{color:#fff}
/* Sign in with Microsoft: Microsoft's white button; the brand's light glows behind it, more on hover and focus. */
.cta{position:relative;isolation:isolate}
.cta::before{content:"";position:absolute;inset:-4px;z-index:-1;border-radius:18px;background:linear-gradient(100deg,rgb(var(--hl-rgb)),rgb(var(--accent2-rgb)) 45%,rgb(var(--soft-rgb)) 80%);filter:blur(16px);opacity:.22;transition:opacity .45s var(--ease)}
.cta:hover::before,.cta:focus-within::before{opacity:.75}
.ms{position:relative;display:flex;align-items:center;justify-content:center;gap:12px;min-height:52px;padding:12px 22px;border-radius:14px;color:#1b1b1b;background:#fff;font:600 16px/1.2 "Segoe UI Variable Text","Segoe UI",var(--text);text-decoration:none;box-shadow:inset 0 -2px 0 rgb(0 0 0/.07),0 16px 32px -16px rgb(0 0 0/.85);transition:transform .25s var(--ease),box-shadow .25s var(--ease),background-color .25s}
.ms:hover{background:#f6f5f8;transform:translateY(-1px);box-shadow:inset 0 -2px 0 rgb(0 0 0/.07),0 22px 38px -16px rgb(0 0 0/.9)}
.ms:active{transform:translateY(0)}
.ms:focus-visible{outline-width:3px;outline-offset:4px}
.ms svg{flex:none;width:20px;height:20px}
.hint{margin:14px 0 0;color:var(--muted);font-size:14px;line-height:1.5;text-align:center;text-wrap:balance}
.hint b{color:var(--ink);font-weight:600}
.trust{display:grid;justify-content:center;gap:10px;margin:22px 0 0;padding:0;list-style:none;text-align:left}
.trust li{display:flex;align-items:center;gap:11px;color:var(--muted);font-size:13.5px;line-height:1.4}
.fact{display:grid;place-items:center;flex:none;width:28px;height:28px;border-radius:9px;color:var(--eyebrow);background:rgb(255 255 255/.05);box-shadow:inset 0 0 0 1px rgb(255 255 255/.1)}
.fact svg{width:16px;height:16px}

/* What the platform does: six tiles of glass, each with a small live picture of it. */
.kicker{display:flex;align-items:center;gap:14px;margin:0 0 16px;color:var(--faint);font:650 11.5px/1.4 var(--text);letter-spacing:.16em;text-transform:uppercase}
.kicker::before,.kicker::after{content:"";flex:1;height:1px;background:linear-gradient(90deg,rgb(255 255 255/0),rgb(255 255 255/.16))}
.kicker::after{background:linear-gradient(90deg,rgb(255 255 255/.16),rgb(255 255 255/0))}
.bento{display:grid;grid-template-columns:minmax(0,1fr);gap:14px}
.tile{--c:var(--accent2-rgb);--ci:var(--ink);position:relative;isolation:isolate;display:flex;flex-direction:column;min-width:0;padding:20px 20px 18px;overflow:hidden;overflow:clip;border-radius:20px;container-type:inline-size;background:linear-gradient(180deg,rgb(255 255 255/.06),rgb(255 255 255/.018) 60%),rgb(var(--deep-rgb)/.56);border:1px solid rgb(255 255 255/.085);box-shadow:inset 0 1px 0 rgb(255 255 255/.06),0 24px 48px -32px rgb(0 0 0/.9);-webkit-backdrop-filter:blur(18px) saturate(1.3);backdrop-filter:blur(18px) saturate(1.3);transition:border-color .45s var(--ease),box-shadow .45s var(--ease),translate .45s var(--ease)}
.c1{--i:1}.c2{--i:2}.c3{--i:3}.c4{--i:4}.c5{--i:5}.c6{--i:6}
/* The edge of the glass catches the light at the top, in the tile's colour toward its end. */
.tile::before{content:"";position:absolute;top:0;left:18px;right:18px;height:1px;pointer-events:none;background:linear-gradient(90deg,rgb(255 255 255/0),rgb(255 255 255/.28) 35%,rgb(var(--c)/.55) 70%,rgb(255 255 255/0))}
.tile::after{content:"";position:absolute;inset:0;z-index:2;pointer-events:none;background:linear-gradient(105deg,transparent 36%,rgb(255 255 255/.05) 44%,rgb(255 255 255/.1) 50%,rgb(255 255 255/.05) 56%,transparent 64%);translate:-101% 0}
.tile-glow{position:absolute;inset:0;z-index:-1;pointer-events:none;background:radial-gradient(340px circle at var(--mx,28%) var(--my,0%),rgb(var(--c)/.2),transparent 70%);opacity:0;transition:opacity .5s var(--ease)}
.tile:hover{translate:0 -2px;border-color:rgb(var(--c)/.42);box-shadow:inset 0 1px 0 rgb(255 255 255/.09),0 0 0 1px rgb(var(--c)/.1),0 30px 64px -34px rgb(var(--c)/.65),0 24px 48px -32px rgb(0 0 0/.9)}
.tile:hover .tile-glow{opacity:1}
.tile:hover::after{animation:shimmer 1.5s var(--ease)}
@keyframes shimmer{from{translate:-101% 0}to{translate:101% 0}}
.eyebrow{display:flex;align-items:center;gap:8px;margin:0 0 9px;color:var(--ci);font:650 11px/1.3 var(--text);letter-spacing:.13em;text-transform:uppercase}
.tile-in{display:flex;flex:1;flex-direction:column;min-width:0}
.eyebrow svg{flex:none;width:15px;height:15px}
.tile h2{margin:0;color:var(--ink);font:620 16.5px/1.3 var(--title);letter-spacing:-.012em;text-wrap:balance}
.blurb{margin:6px 0 0;color:var(--muted);font-size:14px;line-height:1.5;text-wrap:pretty}
.vis{display:flex;align-items:flex-end;min-height:44px;margin-top:auto;padding-top:16px}
.vis>*{flex:1;min-width:0}

/* The workforce: faces on shift. */
.crew{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:10px 14px}
.faces{display:flex;align-items:center;min-width:0}
.face{position:relative;display:grid;place-items:center;flex:none;width:32px;height:32px;margin-left:-8px;overflow:hidden;border-radius:50%;color:#fff;font:650 11px/1 var(--text);background:linear-gradient(140deg,rgb(var(--accent2-rgb)),rgb(var(--accent-rgb)));box-shadow:0 0 0 2px rgb(var(--deep-rgb)),0 6px 12px -6px rgb(0 0 0/.9);transition:transform .45s var(--ease)}
.face:first-child{margin-left:0}
.face img{display:block;width:100%;height:100%;object-fit:cover}
.face.is-more{color:var(--ink);background:rgb(255 255 255/.14);font-size:11.5px}
.face:nth-child(2){transition-delay:30ms}.face:nth-child(3){transition-delay:60ms}.face:nth-child(4){transition-delay:90ms}.face:nth-child(5){transition-delay:.12s}.face:nth-child(6){transition-delay:.15s}.face:nth-child(7){transition-delay:.18s}.face:nth-child(8){transition-delay:.21s}
.tile:hover .face{transform:translateY(-3px)}
.shift{display:inline-flex;align-items:center;gap:8px;padding:5px 11px 5px 9px;border-radius:999px;color:var(--ink);font:600 12px/1.2 var(--text);white-space:nowrap;background:rgb(var(--ok-rgb)/.1);box-shadow:inset 0 0 0 1px rgb(var(--ok-rgb)/.3)}
.shift i{width:7px;height:7px;border-radius:50%;background:var(--ok);animation:beat 2.4s ease-out infinite}
@keyframes beat{0%{box-shadow:0 0 0 0 rgb(var(--ok-rgb)/.6)}70%,100%{box-shadow:0 0 0 7px rgb(var(--ok-rgb)/0)}}
/* A flow of steps: a pulse runs along it to the step that is a person's, which lights up, and on. */
.flow{display:flex;align-items:center;min-width:0}
.step{position:relative;display:inline-flex;align-items:center;gap:6px;flex:none;padding:7px 11px;border-radius:999px;color:var(--ink);font:600 12px/1 var(--text);white-space:nowrap;background:rgb(255 255 255/.065);box-shadow:inset 0 0 0 1px rgb(255 255 255/.12)}
.step svg{width:13px;height:13px;color:var(--ci)}
.step.is-mine{background:rgb(var(--c)/.18);box-shadow:inset 0 0 0 1px rgb(var(--c)/.55);animation:confirm 4.8s ease 1s infinite}
.step.is-mine:last-child{animation-name:arrive}
.wire{position:relative;flex:1 1 10px;min-width:10px;height:3px;margin:0 4px;overflow:hidden;background:linear-gradient(90deg,rgb(255 255 255/.14),rgb(255 255 255/.32),rgb(255 255 255/.14)) center/100% 1px no-repeat}
.wire::after{content:"";position:absolute;inset:0 auto 0 0;width:60%;border-radius:2px;background:linear-gradient(90deg,transparent,rgb(var(--c)),#fff,transparent);translate:-100% 0}
.wire:nth-of-type(1)::after{animation:wire1 4.8s var(--ease) 1s infinite}
.wire:nth-of-type(2)::after{animation:wire2 4.8s var(--ease) 1s infinite}
@keyframes wire1{0%{translate:-100% 0}28%,100%{translate:170% 0}}
@keyframes wire2{0%,42%{translate:-100% 0}70%,100%{translate:170% 0}}
@keyframes confirm{0%,24%,48%,100%{box-shadow:inset 0 0 0 1px rgb(var(--c)/.55)}32%{box-shadow:inset 0 0 0 1px rgb(var(--c)/.95),0 0 22px -2px rgb(var(--c)/.75)}}
@keyframes arrive{0%,66%,90%,100%{box-shadow:inset 0 0 0 1px rgb(var(--c)/.55)}74%{box-shadow:inset 0 0 0 1px rgb(var(--c)/.95),0 0 22px -2px rgb(var(--c)/.75)}}
/* Live charts: each line draws in, the area under it fades out, a dot beats at the latest value. */
.ticks{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px}
.tick{display:grid;gap:7px;min-width:0;padding:9px 10px 9px;border-radius:12px;background:rgb(255 255 255/.045);box-shadow:inset 0 0 0 1px rgb(255 255 255/.08)}
.tick b{color:var(--muted);font:600 11px/1.2 var(--text);letter-spacing:.02em;overflow-wrap:anywhere}
.spark{position:relative;display:block;height:20px}
.spark svg{display:block;width:100%;height:100%;overflow:visible}
.spark stop{stop-color:var(--ci);stop-opacity:0}
.spark stop:first-child{stop-opacity:.34}
.spark .line{fill:none;stroke:var(--ci);stroke-width:1.6;stroke-linecap:round;stroke-linejoin:round;vector-effect:non-scaling-stroke}
.dot{position:absolute;right:-3px;width:6px;height:6px;border-radius:50%;background:#fff;animation:ping 2.6s ease-out 2.4s infinite}
.k0 .dot{top:calc(16.7% - 3px)}.k1 .dot{top:calc(22.2% - 3px)}.k2 .dot{top:calc(33.3% - 3px)}
@keyframes ping{0%{box-shadow:0 0 0 0 rgb(var(--c)/.75)}70%,100%{box-shadow:0 0 0 7px rgb(var(--c)/0)}}
.js .spark svg{animation:reveal 1.5s var(--ease) .7s backwards}
.js .k1 .spark svg{animation-delay:.85s}.js .k2 .spark svg{animation-delay:1s}
.js .dot{animation:pop .5s var(--ease) 2s backwards,ping 2.6s ease-out 2.4s infinite}
@keyframes reveal{from{clip-path:inset(-6px 100% -6px -6px)}to{clip-path:inset(-6px -6px -6px -6px)}}
@keyframes pop{from{opacity:0;scale:.2}}
.chips,.twin-labels{display:flex;flex-wrap:wrap;gap:6px;min-width:0}
.chip{display:inline-flex;align-items:center;gap:7px;max-width:100%;padding:6px 11px;border-radius:999px;color:var(--ink);font:600 11.5px/1.15 var(--text);background:rgb(255 255 255/.06);box-shadow:inset 0 0 0 1px rgb(255 255 255/.1)}
.chip i{flex:none;width:6px;height:6px;border-radius:50%;background:var(--ci);box-shadow:0 0 8px rgb(var(--c)/.9);opacity:.6;animation:glint 5s ease-in-out 1s infinite}
.chip:nth-child(2) i{animation-delay:1.5s}.chip:nth-child(3) i{animation-delay:2s}.chip:nth-child(4) i{animation-delay:2.5s}.chip:nth-child(5) i{animation-delay:3s}
@keyframes glint{0%,30%,100%{opacity:.6;scale:1}12%{opacity:1;scale:1.4}}
/* The digital twin: a small isometric scene, its links flowing. */
.twin{display:flex;align-items:center;gap:16px;min-width:0}
.twin-labels{flex-direction:column;align-items:flex-start}
.iso{flex:none;display:block;width:auto;height:64px;overflow:visible}
.iso-grid{fill:none;stroke:rgb(255 255 255/.12);stroke-width:.6}
.iso-t{fill:rgb(var(--c)/.55);stroke:rgb(255 255 255/.42);stroke-width:.5}
.iso-l{fill:rgb(var(--c)/.24);stroke:rgb(255 255 255/.18);stroke-width:.5}
.iso-r{fill:rgb(var(--c)/.12);stroke:rgb(255 255 255/.14);stroke-width:.5}
.iso-link{fill:none;stroke:var(--ci);stroke-width:1;stroke-linecap:round;stroke-dasharray:3 4;opacity:.85;animation:flowdash 2.6s linear infinite}
.iso-dot{fill:#fff}
.iso-dot:nth-of-type(3){animation:hub 2.6s ease-in-out infinite}
@keyframes flowdash{to{stroke-dashoffset:-14}}
@keyframes hub{50%{fill:var(--ci)}}
/* An approval waiting in Teams. */
.approve{display:flex;flex-wrap:wrap;align-items:center;gap:10px 12px;padding:10px 12px 10px 10px;border-radius:14px;background:rgb(255 255 255/.05);box-shadow:inset 0 0 0 1px rgb(255 255 255/.09)}
.who{display:grid;place-items:center;flex:none;width:30px;height:30px;border-radius:50%;color:var(--ci);background:rgb(var(--c)/.16);box-shadow:inset 0 0 0 1px rgb(var(--c)/.4)}
.who svg{width:16px;height:16px}
.what{display:grid;flex:1 1 110px;min-width:0;color:var(--faint);font-size:11.5px;line-height:1.35}
.what b{color:var(--ink);font-size:12.5px;font-weight:600}
.acts{display:flex;gap:6px;margin-left:auto}
.yes,.no{display:inline-flex;align-items:center;gap:5px;padding:6px 11px;border-radius:999px;font:650 11.5px/1 var(--text);white-space:nowrap}
.yes{color:var(--ok);background:rgb(var(--ok-rgb)/.15);box-shadow:inset 0 0 0 1px rgb(var(--ok-rgb)/.45);animation:breathe 3.6s ease-in-out 1.4s infinite}
.yes svg{width:12px;height:12px}
.no{color:var(--muted);background:rgb(255 255 255/.06);box-shadow:inset 0 0 0 1px rgb(255 255 255/.12)}
@keyframes breathe{50%{box-shadow:inset 0 0 0 1px rgb(var(--ok-rgb)/.8),0 0 16px -2px rgb(var(--ok-rgb)/.6)}}
/* The Microsoft Cloud: its services on one line, a pulse hopping along it. */
.icons{position:relative;display:flex;align-items:center;justify-content:space-between;gap:6px}
.icons::before,.icons::after{content:"";position:absolute;top:50%;left:20px;right:20px;height:1px}
.icons::before{background:linear-gradient(90deg,rgb(255 255 255/.06),rgb(255 255 255/.28),rgb(255 255 255/.06))}
.icons::after{top:calc(50% - 1px);height:3px;background:linear-gradient(90deg,transparent,rgb(var(--c)) 40%,#fff 50%,transparent 60%) no-repeat;background-size:18% 100%;background-position:-30% 0;opacity:0;animation:hop 5s var(--ease) 1.6s infinite}
@keyframes hop{0%{background-position:-30% 0;opacity:0}8%{opacity:1}60%{background-position:130% 0;opacity:1}66%,100%{background-position:130% 0;opacity:0}}
.ico{position:relative;z-index:1;display:grid;place-items:center;flex:none;width:40px;height:40px;border-radius:12px;background:linear-gradient(160deg,rgb(255 255 255/.16),rgb(255 255 255/.05)),rgb(var(--deep-rgb)/.8);box-shadow:inset 0 0 0 1px rgb(255 255 255/.14),0 8px 18px -10px rgb(0 0 0/.9);transition:transform .45s var(--ease)}
.ico img{display:block;width:22px;height:22px}
.ico:nth-child(2){transition-delay:40ms}.ico:nth-child(3){transition-delay:80ms}.ico:nth-child(4){transition-delay:.12s}.ico:nth-child(5){transition-delay:.16s}
.tile:hover .ico{transform:translateY(-3px)}
/* The pictures follow the tile's own width. */
@container (min-width:420px){
.face{width:36px;height:36px;margin-left:-9px}
.face:first-child{margin-left:0}
.iso{height:76px}
.spark{height:24px}
.ico{width:44px;height:44px;border-radius:13px}
.ico img{width:24px;height:24px}
}
@container (max-width:290px){
.step{padding:6px 8px;font-size:11px}
.wire{margin:0 2px}
.face{width:28px;height:28px;margin-left:-7px}
.face:first-child{margin-left:0}
.iso{height:54px}
.twin{gap:12px}
.ico{width:34px;height:34px;border-radius:10px}
.ico img{width:19px;height:19px}
}

.foot{position:relative;z-index:1;display:flex;flex-wrap:wrap;align-items:center;justify-content:center;gap:6px 24px;padding:14px max(20px,env(safe-area-inset-right)) max(16px,env(safe-area-inset-bottom)) max(20px,env(safe-area-inset-left));color:var(--faint);font-size:12.5px;text-align:center;border-top:1px solid rgb(255 255 255/.06);background:linear-gradient(180deg,rgb(var(--deep-rgb)/0),rgb(var(--deep-rgb)/.55))}
.foot p{margin:0}
.credit{display:inline-flex;align-items:center;gap:9px;color:var(--muted)}
.credit svg{flex:none;width:15px;height:15px}

/* Arriving: the sign-in rises, then the tiles one after another. */
.js .intro>*{animation:rise .9s var(--ease) backwards}
.js .intro>:nth-child(2){animation-delay:60ms}.js .intro>:nth-child(3){animation-delay:.12s}.js .intro>:nth-child(4){animation-delay:.18s}.js .intro>:nth-child(5){animation-delay:.24s}.js .intro>:nth-child(6){animation-delay:.3s}
.js .kicker{animation:rise .9s var(--ease) .2s backwards}
.js .tile{animation:rise .9s var(--ease) backwards;animation-delay:calc(.22s + var(--i,0) * 70ms)}
@keyframes rise{from{opacity:0;translate:0 16px}}

@media (max-width:359px){.stage{padding-inline:max(14px,env(safe-area-inset-left)) max(14px,env(safe-area-inset-right))}.signin{padding:18px}.tile{padding:18px 16px 16px}}
@media (min-width:760px){
.stage{gap:52px;padding:48px 32px 44px}
.platform{max-width:1000px}
h1{font-size:44px}
.bento{grid-template-columns:repeat(2,minmax(0,1fr));grid-auto-rows:1fr;gap:16px}
.foot{justify-content:space-between}
}
/* The bento: in each row a wide tile and a narrow one, in turn, on three tracks so every edge lines up. */
@media (min-width:960px){
.bento{grid-template-columns:11fr 2fr 11fr}
.c1{grid-area:1/1/2/3}.c2{grid-area:1/3/2/4}.c3{grid-area:2/1/3/2}.c4{grid-area:2/2/3/4}.c5{grid-area:3/1/4/3}.c6{grid-area:3/3/4/4}
/* A wide tile with room to spare: the words on the left, its picture on a panel of its own on the right. */
@container (min-width:470px){
:is(.c1,.c4,.c5) .tile-in{display:grid;grid-template-columns:minmax(0,1.2fr) minmax(0,1fr);grid-template-rows:auto auto 1fr;column-gap:22px}
:is(.c1,.c4,.c5) .vis{grid-area:1/2/4/3;display:grid;place-items:center;min-height:0;margin:0;padding:16px;border-radius:14px;background:radial-gradient(120% 90% at 50% 0%,rgb(var(--c)/.1),transparent 70%),rgb(255 255 255/.025);box-shadow:inset 0 0 0 1px rgb(255 255 255/.07)}
:is(.c1,.c4,.c5) .vis>*{flex:none;width:100%}
:is(.c1,.c4,.c5) .crew{flex-direction:column;justify-content:center;gap:14px}
:is(.c1,.c4,.c5) .faces{display:grid;grid-template-columns:repeat(4,auto);gap:8px}
:is(.c1,.c4,.c5) .face{width:38px;height:38px;margin:0}
:is(.c1,.c4,.c5) .twin{flex-direction:column;gap:12px}
:is(.c1,.c4,.c5) .twin-labels{flex-direction:row;justify-content:center}
:is(.c1,.c4,.c5) .iso{height:92px}
:is(.c1,.c4,.c5) .flow{flex-direction:column}
:is(.c1,.c4,.c5) .wire{flex:none;width:3px;height:20px;margin:4px 0;background:linear-gradient(180deg,rgb(255 255 255/.14),rgb(255 255 255/.32),rgb(255 255 255/.14)) center/1px 100% no-repeat}
:is(.c1,.c4,.c5) .wire::after{inset:0 0 auto;width:auto;height:60%;background:linear-gradient(180deg,transparent,rgb(var(--c)),#fff,transparent);translate:0 -100%}
:is(.c1,.c4,.c5) .wire:nth-of-type(1)::after{animation-name:down1}
:is(.c1,.c4,.c5) .wire:nth-of-type(2)::after{animation-name:down2}
:is(.c1,.c4,.c5) .approve{padding:12px}
:is(.c1,.c4,.c5) .what{flex-basis:80px}
}
}
@keyframes down1{0%{translate:0 -100%}28%,100%{translate:0 170%}}
@keyframes down2{0%,42%{translate:0 -100%}70%,100%{translate:0 170%}}
@media (min-width:1180px){
.stage{display:grid;grid-template-columns:minmax(0,clamp(320px,25vw,440px)) minmax(0,1fr);align-items:center;align-content:center;column-gap:clamp(40px,4.6vw,104px);row-gap:0;padding:clamp(20px,4.4vh,64px) var(--pad-x)}
.intro{max-width:none;margin:0;text-align:left}
.brand{justify-content:flex-start}
.tagline{margin-left:0}
.trust{justify-content:start}
.platform{max-width:none;margin:0}
.kicker::before{display:none}
h1{font-size:clamp(38px,3vw,48px)}
.foot{padding-inline:calc(max(0px,(100% - 1720px) / 2) + var(--pad-x))}
.vignette{background:radial-gradient(120% 95% at 50% 42%,transparent 48%,rgb(0 0 0/.62) 100%),linear-gradient(90deg,rgb(var(--deep-rgb)/.6),rgb(var(--deep-rgb)/.22) 38%,rgb(var(--deep-rgb)/.1) 62%,rgb(var(--deep-rgb)/.32))}
}
@media (min-width:1440px) and (min-height:860px){.bento{grid-template-columns:10fr 4fr 10fr}}
/* A short wide screen (a laptop): a little tighter, so it all stays on one screen. */
@media (min-width:1180px) and (max-height:880px){
.stage{padding-block:clamp(12px,2.2vh,24px)}
.brand{margin-bottom:16px}
.plate{padding:7px 14px;border-radius:14px}
.plate img{height:34px}
.org{margin-bottom:8px}
h1{font-size:clamp(36px,2.9vw,44px)}
.tagline{margin-top:10px;font-size:15.5px}
.signin{margin-top:22px;padding:18px}
.trust{margin-top:18px;gap:8px}
.fact{width:26px;height:26px}
.kicker{margin-bottom:10px}
.tile{padding:14px 18px}
.eyebrow{margin-bottom:6px}
.tile h2{font-size:16px;line-height:1.25}
.blurb{margin-top:4px;font-size:13.5px;line-height:1.45}
.vis{min-height:0;padding-top:10px}
.face{width:30px;height:30px}
.tick{gap:5px;padding:7px 9px}
.spark{height:16px}
.iso{height:50px}
.chip{padding:4px 10px}
.twin-labels{gap:5px}
.approve{padding:7px 10px 7px 8px}
.who{width:26px;height:26px}
.ico{width:36px;height:36px}
.foot{padding-block:10px}
.notice{margin-bottom:14px;padding:11px 13px 12px}
.intro:has(.notice) .brand{margin-bottom:12px}
.intro:has(.notice) .plate img{height:28px}
.intro:has(.notice) .signin{margin-top:18px}
.intro:has(.notice) .trust{margin-top:14px;gap:6px}
@container (min-width:470px){
:is(.c1,.c4,.c5) .vis{padding:12px}
:is(.c1,.c4,.c5) .iso{height:58px}
:is(.c1,.c4,.c5) .faces{gap:6px}
:is(.c1,.c4,.c5) .face{width:32px;height:32px}
:is(.c1,.c4,.c5) .crew{gap:10px}
}
}
/* Shorter still (a laptop's browser window): tighter again. */
@media (min-width:1180px) and (max-height:700px){
.stage{padding-block:12px}
.kicker{margin-bottom:8px}
.tile{padding:12px 16px}
.eyebrow{margin-bottom:5px}
.blurb{line-height:1.4}
.vis{padding-top:8px}
.tick{gap:4px;padding:6px 8px}
.spark{height:14px}
.iso{height:44px}
.chip{padding:3px 9px}
.twin-labels{gap:4px}
.approve{padding:6px 9px 6px 7px}
.who{width:24px;height:24px}
.step{padding:6px 10px}
.face{width:28px;height:28px}
.ico{width:32px;height:32px;border-radius:10px}
.ico img{width:19px;height:19px}
.foot{padding-block:8px}
}
@media (min-width:1760px) and (min-height:960px){
.signin{padding:26px}
.tile{padding:24px 24px 22px;border-radius:22px}
.eyebrow{margin-bottom:11px}
.tile h2{font-size:17.5px}
.blurb{font-size:14.5px}
.vis{min-height:52px;padding-top:20px}
}
/* A phone on its side: a tighter sign-in, so Sign in stays on the first screen. */
@media (orientation:landscape) and (max-height:520px){
.stage{padding-top:14px;gap:32px}
.brand{margin-bottom:10px}
.plate{padding:6px 12px}
.plate img{height:30px}
.on-dark img{height:26px}
.monogram{width:44px;height:44px;border-radius:14px;font-size:16px}
h1{font-size:28px}
.tagline{display:none}
.signin{margin-top:16px;padding:16px}
.notice{margin-bottom:12px;padding:10px 12px}
}
/* Very large screens at their native size (4K at 100%): everything a size up. */
@media (min-width:2400px) and (min-height:1300px){.stage,.foot{zoom:1.3}}
@media (min-width:3200px) and (min-height:1700px){.stage,.foot{zoom:1.7}}
@media (prefers-reduced-motion:reduce){
*,*::before,*::after{animation:none!important;transition:none!important}
.tile:hover{translate:none}
}
@media (forced-colors:active){
.backdrop{display:none}
.signin,.tile,.notice{border:1px solid CanvasText}
.ms{border:1px solid ButtonText}
h1{-webkit-text-fill-color:currentColor;background:none}
.signin::before,.signin::after,.tile::before,.tile::after,.tile-glow,.cta::before{display:none}
}
${tones}`;
}

// ---------- the page's script: serialised into it, it runs in the browser under the nonce ----------
// The fibre light on the canvas (still with reduced motion, paused while the tab is hidden) and the light on a tile under
// the pointer.
function client(FX) {
  const reduce = matchMedia("(prefers-reduced-motion: reduce)");
  const fine = matchMedia("(hover: hover) and (pointer: fine)");
  const whenChanged = (query, listener) => (query.addEventListener ? query.addEventListener("change", listener) : query.addListener(listener));

  const grain = document.querySelector(".grain");
  if (grain) {
    try {
      const tile = document.createElement("canvas");
      tile.width = tile.height = 128;
      const g = tile.getContext("2d");
      const noise = g.createImageData(128, 128);
      for (let i = 0; i < noise.data.length; i += 4) {
        noise.data[i] = noise.data[i + 1] = noise.data[i + 2] = (Math.random() * 256) | 0;
        noise.data[i + 3] = 255;
      }
      g.putImageData(noise, 0, 0);
      grain.style.backgroundImage = `url(${tile.toDataURL("image/png")})`;
    } catch {
      // A night without grain.
    }
  }

  const canvas = document.querySelector("canvas.fx");
  const context = canvas && canvas.getContext ? canvas.getContext("2d") : null;
  if (context) fibre(canvas, context, document.querySelector(".sky"));
  tiles();

  function fibre(canvas, ctx, sky) {
    const STEP = 4;
    // Bundles of strands through anchor points (fractions of the screen; turned on their side on a tall screen): how
    // many strands, how far apart, how they fan out at each anchor (a negative fan crosses them over), their depth for the
    // parallax, how bright, how many pulses, and where along them the nodes sit. Kept quiet: the page is read over it.
    const SHAPES = [
      { at: [[-0.08, 0.9], [0.16, 0.72], [0.4, 0.76], [0.62, 0.52], [0.84, 0.3], [1.08, 0.14]], n: 12, gap: 4.2, fan: [3, 1.2, -0.6, 0.9, 1.4, 2.8], depth: 1, width: 1, alpha: 0.4, glow: 0.056, pulses: 5, nodes: [0.14, 0.3, 0.7, 0.86] },
      { at: [[-0.08, 0.18], [0.2, 0.32], [0.46, 0.18], [0.72, 0.38], [1.08, 0.66]], n: 9, gap: 4.6, fan: [2.6, 1, 1.3, -0.7, 2.4], depth: 0.72, width: 0.85, alpha: 0.32, glow: 0.045, pulses: 4, nodes: [0.16, 0.42, 0.82] },
      { at: [[-0.08, 0.52], [0.26, 0.47], [0.52, 0.64], [0.8, 0.82], [1.08, 0.96]], n: 14, gap: 3.4, fan: [2.6, 1, 0.6, -0.9, 2.4], depth: 0.48, width: 0.7, alpha: 0.22, glow: 0.034, pulses: 3, nodes: [0.2, 0.74] },
      { at: [[0.3, -0.08], [0.34, 0.3], [0.29, 0.64], [0.34, 1.08]], n: 7, gap: 5, fan: [2.4, 0.8, -1, 2.2], depth: 0.3, width: 0.6, alpha: 0.18, glow: 0.026, pulses: 2, nodes: [] },
      { at: [[0.82, -0.08], [0.72, 0.34], [0.86, 0.7], [0.76, 1.08]], n: 7, gap: 5, fan: [2.2, -0.9, 1, 2.4], depth: 0.34, width: 0.6, alpha: 0.18, glow: 0.026, pulses: 1, nodes: [] },
    ];
    const layer = document.createElement("canvas");
    const lctx = layer.getContext("2d");
    const sprites = new Map();
    const pointer = { x: 0, y: 0, tx: 0, ty: 0 };
    let W = 1;
    let H = 1;
    let dpr = 1;
    let unit = 1;
    let raf = 0;
    let last = 0;
    let clock = 0;
    let painted = null;
    let skyAt = "";
    let bundles = [];
    let nodes = [];
    let pulses = [];
    let stars = [];
    let motes = [];

    const seeded = (seed) => () => {
      seed = (seed + 0x6d2b79f5) | 0;
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    const rgba = (hex, a) => `rgba(${parseInt(hex.slice(1, 3), 16)},${parseInt(hex.slice(3, 5), 16)},${parseInt(hex.slice(5, 7), 16)},${a})`;
    // A soft round light in a colour, drawn once and reused.
    function sprite(hex) {
      if (!sprites.has(hex)) {
        const s = document.createElement("canvas");
        s.width = s.height = 64;
        const g = s.getContext("2d");
        const light = g.createRadialGradient(32, 32, 0, 32, 32, 32);
        light.addColorStop(0, rgba(hex, 1));
        light.addColorStop(0.18, rgba(hex, 0.7));
        light.addColorStop(0.45, rgba(hex, 0.16));
        light.addColorStop(1, rgba(hex, 0));
        g.fillStyle = light;
        g.fillRect(0, 0, 64, 64);
        sprites.set(hex, s);
      }
      return sprites.get(hex);
    }
    // A smooth curve through the points, as cubic Béziers (Catmull-Rom).
    function curve(p) {
      const out = [];
      for (let i = 0; i < p.length - 1; i++) {
        const [a, b, c, d] = [p[Math.max(0, i - 1)], p[i], p[i + 1], p[Math.min(p.length - 1, i + 2)]];
        out.push([b[0], b[1], b[0] + (c[0] - a[0]) / 6, b[1] + (c[1] - a[1]) / 6, c[0] - (d[0] - b[0]) / 6, c[1] - (d[1] - b[1]) / 6, c[0], c[1]]);
      }
      return out;
    }
    // Points every STEP pixels along the curve, so the pulses run at an even speed.
    function sample(segments) {
      const raw = [];
      for (const s of segments) {
        for (let k = raw.length ? 1 : 0; k <= 24; k++) {
          const t = k / 24;
          const u = 1 - t;
          raw.push([u * u * u * s[0] + 3 * u * u * t * s[2] + 3 * u * t * t * s[4] + t * t * t * s[6], u * u * u * s[1] + 3 * u * u * t * s[3] + 3 * u * t * t * s[5] + t * t * t * s[7]]);
        }
      }
      const out = [raw[0][0], raw[0][1]];
      let carry = 0;
      for (let i = 1; i < raw.length; i++) {
        const [x0, y0] = raw[i - 1];
        const [x1, y1] = raw[i];
        const length = Math.hypot(x1 - x0, y1 - y0);
        let d = STEP - carry;
        for (; d <= length; d += STEP) out.push(x0 + ((x1 - x0) * d) / length, y0 + ((y1 - y0) * d) / length);
        carry = length - (d - STEP);
      }
      return new Float32Array(out);
    }

    function layout() {
      W = Math.max(1, window.innerWidth);
      H = Math.max(1, window.innerHeight);
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      if (W * H * dpr * dpr > 8.3e6) dpr = Math.max(0.75, Math.sqrt(8.3e6 / (W * H)));
      for (const c of [canvas, layer]) {
        c.width = Math.round(W * dpr);
        c.height = Math.round(H * dpr);
      }
      unit = Math.min(1.5, Math.max(0.7, Math.min(W, H) / 820));
      const portrait = H > W * 1.1;
      const random = seeded(2026);
      const crowd = Math.min(1.5, Math.max(0.6, Math.sqrt((W * H) / (1440 * 900))));
      // No node lights up behind the words: not under the sign-in, the tiles or their heading.
      const quiet = [...document.querySelectorAll(".intro, .kicker, .tile")].map((el) => el.getBoundingClientRect());
      nodes = [];
      pulses = [];
      bundles = SHAPES.map((shape) => {
        const anchors = shape.at.map(([x, y]) => (portrait ? [y * W, x * H] : [x * W, y * H]));
        const normals = anchors.map((_, i) => {
          const a = anchors[Math.max(0, i - 1)];
          const b = anchors[Math.min(anchors.length - 1, i + 1)];
          const length = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
          return [(a[1] - b[1]) / length, (b[0] - a[0]) / length];
        });
        const path = new Path2D();
        const strands = [];
        for (let i = 0; i < shape.n; i++) {
          const lane = i - (shape.n - 1) / 2;
          const sway = random() * 2 - 1;
          const points = anchors.map(([x, y], j) => {
            const off = (lane * shape.gap * shape.fan[j] + sway * 2.5 * Math.abs(shape.fan[j])) * unit;
            return [x + normals[j][0] * off, y + normals[j][1] * off];
          });
          const segments = curve(points);
          path.moveTo(segments[0][0], segments[0][1]);
          for (const s of segments) path.bezierCurveTo(s[2], s[3], s[4], s[5], s[6], s[7]);
          const line = sample(segments);
          strands.push({ line, length: (line.length / 2 - 1) * STEP });
        }
        const [x0, y0] = anchors[0];
        const [x1, y1] = anchors[anchors.length - 1];
        const colour = lctx.createLinearGradient(x0, y0, x1, y1);
        FX.strands.forEach((hex, i) => colour.addColorStop(i / (FX.strands.length - 1), hex));
        const bundle = { ...shape, path, strands, colour, nodes: [] };
        const middle = strands[Math.floor(shape.n / 2)];
        for (const f of shape.nodes) {
          const k = Math.floor((middle.length * f) / STEP) * 2;
          const [x, y] = [middle.line[k], middle.line[k + 1]];
          if (quiet.some((r) => x > r.left - 24 && x < r.right + 24 && y > r.top - 24 && y < r.bottom + 24)) continue;
          const node = { bundle, x, y, e: 0, color: FX.nodes[nodes.length % FX.nodes.length] };
          bundle.nodes.push(node);
          nodes.push(node);
        }
        for (let i = 0; i < Math.round(shape.pulses * crowd); i++) pulses.push(spawn({ bundle }, true));
        return bundle;
      });
      const [sx, sy] = portrait ? [W * 0.8, H * 0.05] : [W * 0.94, H * 0.07];
      stars = [[-14, 8, 1.2], [20, -6, 0.9], [32, 20, 1], [-34, -14, 0.8], [-2, -26, 0.9], [-42, 26, 0.7], [48, 2, 0.75]]
        .map(([dx, dy, k], i) => ({ x: sx + dx * 1.25 * unit, y: sy + dy * 1.25 * unit, r: 4.2 * k * unit, w: 0.6 + (i % 3) * 0.35, p: i * 1.7 }))
        .filter((s) => !quiet.some((r) => s.x > r.left - 12 && s.x < r.right + 12 && s.y > r.top - 12 && s.y < r.bottom + 12));
      motes = Array.from({ length: Math.round(14 * crowd) }, () => ({ x: Math.random() * W, y: Math.random() * H, r: 0.5 + Math.random() * 1.1, v: 5 + Math.random() * 12, a: 0.12 + Math.random() * 0.3, d: 0.2 + Math.random() * 0.7, p: Math.random() * 6.28 }));
      painted = null;
    }

    function spawn(p, anywhere) {
      const b = p.bundle;
      p.strand = b.strands[(Math.random() * b.strands.length) | 0];
      p.speed = (90 + Math.random() * 160) * (0.55 + 0.45 * b.depth) * unit;
      p.tail = (70 + Math.random() * 130) * (0.6 + 0.4 * b.depth) * unit;
      p.size = (14 + Math.random() * 14) * (0.55 + 0.45 * b.depth) * unit;
      p.alpha = 0.4 + 0.45 * b.depth;
      p.color = FX.pulses[(Math.random() * FX.pulses.length) | 0];
      // Below zero it waits before the start of its strand.
      p.s = anywhere ? Math.random() * p.strand.length : -Math.random() * 600 * unit;
      return p;
    }
    const shift = (depth) => [pointer.x * 18 * depth, pointer.y * 12 * depth];
    const place = (target, depth) => {
      const [ox, oy] = shift(depth);
      target.setTransform(dpr, 0, 0, dpr, ox * dpr, oy * dpr);
    };

    // The strands themselves, kept on their own canvas and painted again only when the parallax moves them.
    function paintStrands() {
      lctx.setTransform(1, 0, 0, 1, 0, 0);
      lctx.clearRect(0, 0, layer.width, layer.height);
      lctx.globalCompositeOperation = "lighter";
      lctx.lineCap = "round";
      for (const b of bundles) {
        place(lctx, b.depth);
        lctx.globalAlpha = b.glow;
        lctx.strokeStyle = FX.glow;
        lctx.lineWidth = 6 * unit * (0.6 + 0.4 * b.depth);
        lctx.stroke(b.path);
        lctx.globalAlpha = b.alpha;
        lctx.strokeStyle = b.colour;
        lctx.lineWidth = b.width;
        lctx.stroke(b.path);
      }
      lctx.globalAlpha = 1;
      painted = [pointer.x, pointer.y];
    }

    function update(dt) {
      clock += dt;
      const ease = Math.min(1, dt * 2.4);
      pointer.x += (pointer.tx - pointer.x) * ease;
      pointer.y += (pointer.ty - pointer.y) * ease;
      for (const p of pulses) {
        p.s += p.speed * dt;
        const { line, length } = p.strand;
        if (p.s - p.tail > length) spawn(p, false);
        else if (p.s > 0 && p.s < length) {
          const i = Math.floor(p.s / STEP) * 2;
          for (const n of p.bundle.nodes) if (n.e < 0.4 && Math.abs(n.x - line[i]) < 22 && Math.abs(n.y - line[i + 1]) < 22) n.e = 1;
        }
      }
      const decay = Math.exp(-dt * 2.2);
      for (const n of nodes) n.e *= decay;
      for (const m of motes) {
        m.y -= m.v * dt;
        m.x += Math.sin(clock * 0.4 + m.p) * 6 * dt;
        if (m.y < -12) {
          m.y = H + 12;
          m.x = Math.random() * W;
        }
      }
    }

    function draw() {
      if (!painted || Math.abs(painted[0] - pointer.x) > 0.01 || Math.abs(painted[1] - pointer.y) > 0.01) paintStrands();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.globalCompositeOperation = "source-over";
      ctx.globalAlpha = 1;
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(layer, 0, 0);
      ctx.globalCompositeOperation = "lighter";
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      const white = sprite("#ffffff");
      for (const m of motes) {
        place(ctx, m.d);
        ctx.globalAlpha = m.a * (0.6 + 0.4 * Math.sin(clock * 0.8 + m.p));
        ctx.drawImage(white, m.x - m.r * 3, m.y - m.r * 3, m.r * 6, m.r * 6);
      }
      for (const p of pulses) {
        if (p.s <= 0) continue;
        const { line, length } = p.strand;
        const head = Math.min(line.length / 2 - 1, Math.floor(p.s / STEP));
        const tail = Math.max(0, Math.floor((p.s - p.tail) / STEP));
        if (head - tail < 2) continue;
        place(ctx, p.bundle.depth);
        const fade = p.s > length ? Math.max(0, 1 - (p.s - length) / p.tail) : 1;
        const [hx, hy, tx, ty] = [line[head * 2], line[head * 2 + 1], line[tail * 2], line[tail * 2 + 1]];
        const trail = ctx.createLinearGradient(tx, ty, hx, hy);
        trail.addColorStop(0, rgba(p.color, 0));
        trail.addColorStop(1, rgba(p.color, p.alpha * fade));
        ctx.strokeStyle = trail;
        ctx.beginPath();
        ctx.moveTo(tx, ty);
        const stride = Math.max(1, Math.floor((head - tail) / 12));
        for (let i = tail + stride; i < head; i += stride) ctx.lineTo(line[i * 2], line[i * 2 + 1]);
        ctx.lineTo(hx, hy);
        ctx.globalAlpha = 0.35;
        ctx.lineWidth = 5 * unit;
        ctx.stroke();
        ctx.globalAlpha = 1;
        ctx.lineWidth = 1.5;
        ctx.stroke();
        if (p.s <= length) {
          const r = p.size;
          ctx.globalAlpha = p.alpha;
          ctx.drawImage(sprite(p.color), hx - r, hy - r, r * 2, r * 2);
          ctx.drawImage(white, hx - r * 0.3, hy - r * 0.3, r * 0.6, r * 0.6);
        }
      }
      for (const n of nodes) {
        place(ctx, n.bundle.depth);
        const halo = (10 + 26 * n.e) * unit;
        ctx.globalAlpha = 0.3 + 0.7 * n.e;
        ctx.drawImage(sprite(n.color), n.x - halo, n.y - halo, halo * 2, halo * 2);
        ctx.globalAlpha = 0.95;
        ctx.drawImage(white, n.x - 3.2 * unit, n.y - 3.2 * unit, 6.4 * unit, 6.4 * unit);
        ctx.strokeStyle = n.color;
        ctx.lineWidth = 1;
        ctx.globalAlpha = 0.5;
        ctx.beginPath();
        ctx.arc(n.x, n.y, 5 * unit, 0, Math.PI * 2);
        ctx.stroke();
        if (n.e > 0.03) {
          ctx.globalAlpha = n.e * 0.6;
          ctx.beginPath();
          ctx.arc(n.x, n.y, (6 + 30 * (1 - n.e)) * unit, 0, Math.PI * 2);
          ctx.stroke();
        }
      }
      // The Pleiades, as on the home page's masthead.
      place(ctx, 0.18);
      ctx.fillStyle = FX.star;
      for (const s of stars) {
        const a = 0.55 + 0.35 * Math.sin(clock * s.w + s.p);
        ctx.globalAlpha = a * 0.5;
        ctx.drawImage(sprite(FX.star), s.x - s.r * 2.2, s.y - s.r * 2.2, s.r * 4.4, s.r * 4.4);
        ctx.globalAlpha = a;
        const [r, q] = [s.r, s.r * 0.22];
        ctx.beginPath();
        ctx.moveTo(s.x, s.y - r);
        ctx.lineTo(s.x + q, s.y - q);
        ctx.lineTo(s.x + r, s.y);
        ctx.lineTo(s.x + q, s.y + q);
        ctx.lineTo(s.x, s.y + r);
        ctx.lineTo(s.x - q, s.y + q);
        ctx.lineTo(s.x - r, s.y);
        ctx.lineTo(s.x - q, s.y - q);
        ctx.closePath();
        ctx.fill();
      }
      ctx.globalAlpha = 1;
      if (sky) {
        const at = `${(-pointer.x * 16).toFixed(1)}px ${(-pointer.y * 10).toFixed(1)}px`;
        if (at !== skyAt) sky.style.translate = skyAt = at;
      }
    }

    function frame(now) {
      raf = requestAnimationFrame(frame);
      // About 60 frames a second, also on faster screens.
      if (now - last < 10) return;
      const dt = Math.min(0.05, Math.max(0, (now - last) / 1000));
      last = now;
      update(dt);
      draw();
    }
    function start() {
      if (raf || reduce.matches || document.hidden) return;
      last = performance.now();
      raf = requestAnimationFrame(frame);
    }
    function stop() {
      cancelAnimationFrame(raf);
      raf = 0;
    }
    // One frame, standing still: the light caught along the fibres, some nodes lit.
    function still() {
      stop();
      pointer.x = pointer.y = pointer.tx = pointer.ty = 0;
      pulses.forEach((p, i) => (p.s = p.strand.length * (0.2 + ((i * 0.37) % 0.65))));
      nodes.forEach((n, i) => (n.e = i % 2 ? 0 : 0.7));
      draw();
    }

    window.addEventListener(
      "pointermove",
      (event) => {
        if (reduce.matches || event.pointerType === "touch") return;
        pointer.tx = (event.clientX / W) * 2 - 1;
        pointer.ty = (event.clientY / H) * 2 - 1;
      },
      { passive: true },
    );
    window.addEventListener("pointerout", (event) => {
      if (!event.relatedTarget) pointer.tx = pointer.ty = 0;
    });
    document.addEventListener("visibilitychange", () => (document.hidden ? stop() : start()));
    let pending = 0;
    window.addEventListener("resize", () => {
      if (pending) return;
      pending = requestAnimationFrame(() => {
        pending = 0;
        layout();
        if (reduce.matches) still();
        else draw();
      });
    });
    whenChanged(reduce, () => (reduce.matches ? still() : start()));
    layout();
    if (reduce.matches) still();
    else {
      draw();
      start();
    }
  }

  // A tile lights where the pointer is on it.
  function tiles() {
    for (const tile of document.querySelectorAll(".tile")) {
      let box = null;
      tile.addEventListener("pointerenter", () => (box = tile.getBoundingClientRect()));
      tile.addEventListener("pointerleave", () => (box = null));
      tile.addEventListener("pointermove", (event) => {
        if (!fine.matches || reduce.matches || event.pointerType !== "mouse") return;
        if (!box) box = tile.getBoundingClientRect();
        tile.style.setProperty("--mx", `${(((event.clientX - box.left) / box.width) * 100).toFixed(1)}%`);
        tile.style.setProperty("--my", `${(((event.clientY - box.top) / box.height) * 100).toFixed(1)}%`);
      });
    }
  }
}

// ---------- the page ----------
function logoOf(logos, organisation, name) {
  const alt = organisation ? "" : esc(name);
  const onDark = imageOf(logos?.wordmarkOnDark);
  if (onDark) return `<div class="brand on-dark"><img src="${esc(onDark)}" alt="${alt}" decoding="async"></div>`;
  // A logo drawn for a light background sits on a white plate, as on the console's navigation.
  const light = imageOf(logos?.emblem) ?? imageOf(logos?.wordmark);
  if (light) return `<div class="brand"><span class="plate"><img src="${esc(light)}" alt="${alt}" decoding="async"></span></div>`;
  return `<div class="brand"><span class="monogram" aria-hidden="true">${esc(monogram(name))}</span></div>`;
}

function noticeOf(kind, logout) {
  if (kind === "signed-out") {
    return `<div class="notice"><span class="notice-icon" aria-hidden="true">${icon("check")}</span><div><p class="notice-title">You've signed out</p><p>On a shared computer, also sign out of your Microsoft account so the next person can't use your session.</p><a href="${esc(logout)}">Also sign out of your Microsoft account</a></div></div>`;
  }
  if (kind === "expired") return `<div class="notice is-warn"><span class="notice-icon" aria-hidden="true">${icon("clock")}</span><div><p class="notice-title">Your session ended</p><p>Sign in again to carry on.</p></div></div>`;
  return "";
}

function tileOf(feature, i) {
  const id = `feature-${i + 1}`;
  return `<article class="tile c${i + 1} t${feature.tone}" aria-labelledby="${id}" aria-describedby="${id}-text">
<span class="tile-glow" aria-hidden="true"></span>
<div class="tile-in">
<p class="eyebrow">${icon(feature.icon)}<span>${esc(feature.eyebrow)}</span></p>
<h2 id="${id}">${esc(feature.title)}</h2>
<p class="blurb" id="${id}-text">${esc(feature.text)}</p>
<div class="vis" aria-hidden="true">${feature.visual}</div>
</div>
</article>`;
}

/**
 * The sign-in page as a complete HTML document, for the CSP default-src 'none'; style-src 'nonce-…'; script-src
 * 'nonce-…'; img-src 'self' data:; font-src 'self'. Every text is escaped; colours must be #rgb or #rrggbb (else the
 * telecom theme's); images must be one file under /brand/, /brand-assets/, /agents/ or /ms-icons/ (else left out).
 *
 * @param {object} opts
 * @param {string} opts.nonce the CSP nonce, on every style and script
 * @param {string} [opts.product] the product's name: the heading and the title ("<product> · Sign in")
 * @param {string} [opts.organisation] the organisation's name ("Use your <organisation> work account", the copyright)
 * @param {string} [opts.shortName] its short name (the monogram when there is no logo)
 * @param {string} [opts.tagline] the line under the product's name
 * @param {string} [opts.description] the page's description (for search engines and link previews)
 * @param {{ wordmark?: string, wordmarkOnDark?: string, emblem?: string, favicon?: string }} [opts.logos]
 * @param {Record<string, string>} [opts.colors] brand, accent, accent2, highlight, success, warning, danger, canvas
 * @param {"segoe"|"inter"|"serif"} [opts.font]
 * @param {string} [opts.edition] "telecom", "hospitality" or another edition's id: what the tiles say
 * @param {{ name?: string, title?: string, portrait?: string | null }[]} [opts.agents] the AI agents, for the workforce tile
 * @param {string} [opts.signInUrl] where Sign in with Microsoft goes: a path on this site
 * @param {null | "signed-out" | "expired"} [opts.notice]
 * @param {string} [opts.tenantId] the Microsoft Entra tenant (a GUID) for "Also sign out of your Microsoft account"
 * @param {number} [opts.year] the copyright's year (this year by default)
 * @returns {string}
 */
export function signInPage(opts = {}) {
  const { nonce = "", product, organisation, shortName, tagline, description, logos, colors, font, edition, agents, signInUrl, notice, tenantId, year } = opts ?? {};
  const theme = themeOf(colors);
  const type = FONTS[font] ?? FONTS.inter;
  const name = textOf(product, 80);
  const org = textOf(organisation, 120);
  const short = textOf(shortName, 40);
  const lead = textOf(tagline, 140);
  const about = textOf(description, 300);
  const crew = crewOf(agents);
  const href = typeof signInUrl === "string" && LOCAL.test(signInUrl) ? signInUrl : SIGN_IN;
  const logout = `https://login.microsoftonline.com/${TENANT.test(String(tenantId ?? "")) ? tenantId : "common"}/oauth2/v2.0/logout`;
  const when = Number(year) >= 2000 && Number(year) <= 9999 && Number.isInteger(Number(year)) ? Number(year) : new Date().getFullYear();
  const favicon = imageOf(logos?.favicon) ?? "data:,";
  const n = esc(nonce);
  const fx = JSON.stringify(theme.fx).replace(/</g, "\\u003c");
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="robots" content="noindex, nofollow">
<meta name="color-scheme" content="dark">
<meta name="theme-color" content="${theme.deep}">
${about ? `<meta name="description" content="${esc(about)}">\n` : ""}<title>${esc(name ? `${name} · Sign in` : "Sign in")}</title>
<link rel="icon" href="${esc(favicon)}">
${type.preload.map((file) => `<link rel="preload" href="${file}" as="font" type="font/woff2" crossorigin>\n`).join("")}<script nonce="${n}">document.documentElement.classList.add("js")</script>
<style nonce="${n}">${stylesheet(theme, type)}</style>
</head>
<body>
<div class="backdrop" aria-hidden="true"><div class="sky"></div><canvas class="fx" aria-hidden="true"></canvas><div class="grain"></div><div class="vignette"></div></div>
<div class="page">
<main class="stage">
<section class="intro" aria-labelledby="sign-in-title">
${logoOf(logos, org, short || name)}
${org ? `<p class="org">${esc(org)}</p>\n` : ""}<h1 id="sign-in-title">${esc(name || "Sign in")}</h1>
${lead ? `<p class="tagline">${esc(lead)}</p>\n` : ""}<div class="signin">
<div class="notices" role="status" aria-live="polite">${noticeOf(notice, logout)}</div>
<div class="cta"><a class="ms" href="${esc(href)}">${MS_LOGO}<span>Sign in with Microsoft</span></a></div>
<p class="hint">Use your ${org ? `<b>${esc(org)}</b> ` : ""}work account</p>
</div>
<ul class="trust">
<li><span class="fact" aria-hidden="true">${icon("key")}</span><span>Microsoft Entra ID single sign-on</span></li>
<li><span class="fact" aria-hidden="true">${icon("cloud")}</span><span>Your organisation's own Azure</span></li>
<li><span class="fact" aria-hidden="true">${icon("audit")}</span><span>Every action audited</span></li>
</ul>
</section>
<section class="platform" aria-labelledby="platform-title">
<p class="kicker" id="platform-title">What the platform does</p>
<div class="bento">
${featuresOf(edition, crew).map(tileOf).join("\n")}
</div>
</section>
</main>
<footer class="foot">
${org ? `<p class="copy">© ${when} ${esc(org)}</p>\n` : ""}<p class="credit"><span>Solution developed by Zahir Hussain Shah</span>${MS_LOGO}</p>
</footer>
</div>
<script nonce="${n}">(${client.toString()})(${fx});</script>
</body>
</html>`;
}
