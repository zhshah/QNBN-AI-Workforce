// What the 3D Digital Twin and Live Operations show until the console has read Admin › Displays (server/customize/
// displays.js): the same defaults as the settings groups, which are what the displays showed before anyone set them
// (test/displays.test.mjs keeps the two equal). Plain data, so the tests read it too.

const NETWORK_LAYERS = ["coverage", "cells", "city", "closures"];

export const NETWORK_DISPLAY = {
  layers: NETWORK_LAYERS,
  layersOn: NETWORK_LAYERS,
  layerSwitches: true,
  labels: true,
  animation: true,
  style: "satellite",
  startView: "qatar",
  styles: ["satellite", "satellite_road_labels", "night", "grayscale_dark", "road", "schematic"],
  views: ["qatar", "doha", "westbay", "lusail", "north"],
  kpis: ["routeKm", "cables", "circuits", "cells", "homes", "availability", "incidents", "down", "sensors"],
  panels: ["incidents", "impact", "details", "legend"],
  faults: ["cut:LUS-WB-02", "dig:WB-MS-01", "cut:WB-MS-01", "cut:LUS-KH-01", "cut:SH-DK-01", "water:MS-RY-01", "power:CO-RY", "degrade:KH-RL-01"],
  faultButtons: true,
  analysis: true,
  industryTour: true,
};

export const INDUSTRY_MAP_DISPLAY = {
  layers: ["zones", "routes", "flow", "vehicles", "responders", "beams", "models", "labels"],
  style: "satellite",
  startView: "first",
  flyTo: true,
  styles: ["satellite", "satellite_road_labels", "night", "grayscale_dark", "schematic"],
  kpis: ["sites", "active", "alarmed", "responders", "moving", "waiting", "cleared"],
  panels: ["alarms", "responders", "feed", "details", "legend"],
  actions: ["record", "twin", "ask"],
  tour: true,
  tourQr: true,
  tourSeconds: 8.5,
  refreshSeconds: 15,
};

export const TELECOM_TWIN_DISPLAY = {
  lenses: ["ops", "xray", "plant", "iot", "foresight"],
  lens: "ops",
  startView: "district",
  quality: "high",
  qualitySwitch: true,
  scene: ["agents", "missions", "people", "streets", "labels"],
  panels: ["kpis", "card", "strip", "tools"],
  whatIfs: ["cooling", "power", "cut", "surge", "dig"],
  idleSpin: 0,
  refreshSeconds: 4,
};

/** An industry's own 3D twin: its lenses and views are its scene's (src/components/twins/<id>/Scene.jsx). */
const editionTwin = (lenses, views) => ({
  lenses,
  lens: lenses[0],
  startView: views[0],
  views,
  quality: "high",
  qualitySwitch: true,
  hotspots: "all",
  panels: ["kpis", "assets", "alarms", "feed", "details"],
  actions: ["record", "ask"],
  realAlarm: true,
  tour: true,
  tourSeconds: 9,
  idleSpin: 45,
  refreshSeconds: 4,
});

export const EDITION_TWIN_DISPLAY = {
  oilgas: editionTwin(["operations", "process", "safety", "subsea", "night"], ["hero", "topsides", "helideck", "flare", "wellhead", "field", "subsea"]),
  healthcare: editionTwin(["operations", "theatres", "critical", "engineering", "infection"], ["hero", "ot", "theatre", "emergency", "imaging", "wards", "plant"]),
  banking: editionTwin(["operations", "inside", "security", "cash"], ["hero", "customer", "fascia", "cash", "safe", "lobby"]),
};

export const HOTEL_TWIN_DISPLAY = {
  lenses: ["operations", "iot", "energy"],
  lens: "operations",
  quality: "high",
  qualitySwitch: true,
  panels: ["kpis", "clock", "tools", "card", "journey", "lists", "hint"],
  lists: ["rooms", "agents", "missions", "arrivals"],
  scene: ["agents", "missions", "arrivals", "labels"],
  idleSpin: 0,
};

/** Every display's defaults by its settings group. */
export const DISPLAY_DEFAULTS = {
  "display.network": NETWORK_DISPLAY,
  "display.industry-map": INDUSTRY_MAP_DISPLAY,
  "display.twin-telecom": TELECOM_TWIN_DISPLAY,
  ...Object.fromEntries(Object.entries(EDITION_TWIN_DISPLAY).map(([id, d]) => [`display.twin-${id}`, d])),
  "display.twin-hotel": HOTEL_TWIN_DISPLAY,
};

/**
 * What a person's display starts with: their own last choice (`stored`, made a value by `read`) when they made it from
 * the start an administrator sets now (`from`: that start as it was then; none recorded is the code's own, `code`) and
 * it is still offered; otherwise the start.
 */
export function remembered({ stored, from, start, code, read = (raw) => raw, valid = () => true }) {
  if (stored == null || (from ?? JSON.stringify(code)) !== JSON.stringify(start)) return start;
  const value = read(stored);
  return value != null && valid(value) ? value : start;
}
