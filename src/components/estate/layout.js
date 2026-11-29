// Where every resource sits on the Live architecture map (x, z on the cloud platform; y is height).
// Azure is the big platform in the middle; Fabric, Dynamics 365 and Microsoft 365 float beside it as their own SaaS
// clouds; people and devices stand outside on the left.

export const ZONE_TILES = {
  edge: { x: -18.2, z: 0, w: 4.6, d: 17, y: -0.6, label: "People & devices", tint: "#e9edf3", accent: "#605e5c" },
  comms: { x: -9.6, z: 0, w: 5.6, d: 16.4, y: 0, label: "Communications", tint: "#dcebfa", accent: "#0078d4" },
  core: { x: -2.2, z: 0, w: 7.6, d: 16.4, y: 0, label: "Container Apps", tint: "#d6ecfb", accent: "#0f6cbd" },
  ai: { x: 5.4, z: -3.9, w: 6, d: 8.6, y: 0, label: "Microsoft Foundry", tint: "#ebe3fb", accent: "#7f5bd6" },
  data: { x: 5.4, z: 4.6, w: 6, d: 6.8, y: 0, label: "Azure data", tint: "#dff3f1", accent: "#038387", front: true },
  fabric: { x: 13.6, z: -5.2, w: 5, d: 4.6, y: 1.1, label: "Microsoft Fabric", tint: "#dcf2e6", accent: "#117865" },
  d365: { x: 13.6, z: 0.6, w: 5, d: 6, y: 1.1, label: "Dynamics 365", tint: "#e3e6fb", accent: "#2e3d9e", front: true },
  m365: { x: 13.6, z: 6.2, w: 5, d: 4, y: 1.1, label: "Microsoft 365", tint: "#fbe8dd", accent: "#d83b01", front: true },
};

// The official Microsoft icon of each resource (public/ms-icons, from the Azure, Fabric and Dynamics 365 icon sets).
export const ICONS = {
  "acs-calls": "acs",
  "acs-messaging": "acs",
  "acs-email": "acs",
  eventgrid: "event-grid",
  app: "container-apps",
  identity: "managed-identity",
  files: "storage",
  acr: "acr",
  logs: "log-analytics",
  voicelive: "speech",
  openai: "openai",
  search: "ai-search",
  embeddings: "openai",
  docintel: "document-intelligence",
  sql: "sql",
  fabric: "kql-database",
  "d365-service": "d365-customer-service",
  "d365-sales": "d365-sales",
  "d365-cc": "d365-contact-center",
};
export const iconOf = (id) => (ICONS[id] ? `/ms-icons/${ICONS[id]}.svg` : null);

// Map views, like the Live hotel's lenses: what colours the resources and what their labels say.
export const LENSES = [
  { id: "traffic", label: "Live traffic", hint: "Calls per minute between the resources" },
  { id: "health", label: "Health & alerts", hint: "Azure Resource Health, provisioning state and Azure Monitor alerts" },
  { id: "performance", label: "Performance", hint: "p95 latency of every integration, measured on each call" },
  { id: "ai", label: "AI", hint: "Where the AI runs and the tokens it used today" },
];
export const AI_NODES = new Set(["voicelive", "openai", "embeddings", "search", "docintel"]);

// The Azure region platform the Azure zones stand on.
export const PLATFORM = { x: -2.1, z: 0, w: 22.6, d: 18.2 };

export const PLACES = {
  guests: [-18.2, -5.6],
  kiosk: [-18.2, -1.9],
  consoles: [-18.2, 1.9],
  partners: [-18.2, 5.6],
  "acs-calls": [-9.6, -5.4],
  "acs-messaging": [-9.6, -1.8],
  "acs-email": [-9.6, 1.8],
  eventgrid: [-9.6, 5.4],
  app: [-2.2, 0],
  identity: [-4.6, -5.6],
  files: [0.2, -5.6],
  acr: [-4.6, 5.6],
  logs: [0.2, 5.6],
  voicelive: [3.9, -6.4],
  openai: [6.9, -6.4],
  search: [3.9, -3.6],
  embeddings: [6.9, -3.6],
  docintel: [5.4, -1.1],
  sql: [5.4, 4.6],
  fabric: [13.6, -5.2],
  "d365-service": [13.6, -1.0],
  "d365-sales": [12.2, 2.0],
  "d365-cc": [15.0, 2.0],
  m365: [13.6, 6.2],
};

export const placeOf = (id, zones) => {
  const [x, z] = PLACES[id] ?? [0, 0];
  const tile = zones?.[id];
  return [x, (tile ?? 0) + 0.25, z];
};

export const STATE = {
  ok: { label: "Healthy", color: "#13a10e", hex: 0x13a10e },
  idle: { label: "Idle", color: "#8a8886", hex: 0x8a8886 },
  standby: { label: "Standby", color: "#a19f9d", hex: 0xa19f9d },
  degraded: { label: "Degraded", color: "#f7630c", hex: 0xf7630c },
  down: { label: "Break", color: "#d13438", hex: 0xd13438 },
  off: { label: "Not configured", color: "#c8c6c4", hex: 0xc8c6c4 },
};

// Azure Resource Health in the map's colours.
export const HEALTH = {
  Available: { label: "Available", color: "#13a10e" },
  Degraded: { label: "Degraded", color: "#f7630c" },
  Unavailable: { label: "Unavailable", color: "#d13438" },
  Unknown: { label: "Not reported", color: "#8a8886" },
};

/** p95 latency in the map's colours: green within target, amber slow, red far over. */
export const latencyColor = (ms) => (ms == null ? "#c8c6c4" : ms <= 400 ? "#13a10e" : ms <= 1500 ? "#f7630c" : "#d13438");

export const KIND = {
  azure: "Azure",
  fabric: "Microsoft Fabric",
  d365: "Dynamics 365",
  m365: "Microsoft 365",
  people: "Outside the cloud",
};

/** Packets per edge from traffic: a gentle trickle at low rates, more and faster packets when busy. */
export function packetsFor(perMinute) {
  if (!perMinute) return { count: 0, speed: 0 };
  const count = Math.min(6, 1 + Math.round(Math.log2(1 + perMinute)));
  const speed = 0.18 + Math.min(0.5, Math.log10(1 + perMinute) * 0.22);
  return { count, speed };
}

export const compact = (n) => {
  if (n == null || Number.isNaN(n)) return "—";
  const v = Number(n);
  if (Math.abs(v) >= 1e6) return `${(v / 1e6).toFixed(v >= 1e7 ? 0 : 1)}M`;
  if (Math.abs(v) >= 1e4) return `${Math.round(v / 1e3)}K`;
  if (Math.abs(v) >= 1e3) return `${(v / 1e3).toFixed(1)}K`;
  return String(Math.round(v * 10) / 10);
};
