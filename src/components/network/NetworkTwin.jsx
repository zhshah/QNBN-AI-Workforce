import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import * as atlas from "azure-maps-control";
import "azure-maps-control/dist/atlas.min.css";
import { Activity, Bot, Building2, Cable, CircleAlert, CircleCheck, Droplets, ExternalLink, Gauge, Hexagon, House, Layers, LoaderCircle, LocateFixed, MapPin, Pickaxe, Play, Radar, RadioTower, RotateCcw, Route, Satellite, Scale, Scissors, ServerCog, Sparkles, TrendingDown, X, Zap } from "lucide-react";
import { api, useLive } from "../../api.js";
import { NETWORK_DISPLAY } from "../displays/defaults.js";
import { useDisplay, useOnStart, useRemembered } from "../displays/useDisplay.js";
import { LIVEOPS_EVENT, LIVEOPS_FOCUS } from "./focus.js";
import "./network.css";

// The palette: light on a darkened satellite view of Qatar. Cables by tier, faults in warm colours, places by kind.
const TIER_COLOR = { trunk: "#2ee6ff", "long-haul": "#5b8cff", metro: "#b794ff", access: "#7ee0c3" };
const STATUS_COLOR = { cut: "#ff3b5c", degraded: "#ffb020", at_risk: "#ff7a1a" };
const TIER_WIDTH = { trunk: 4.5, "long-haul": 3.6, metro: 2.8, access: 2.2 };
const SITE_COLOR = { co: "#2ee6ff", pop: "#d6ecff", landing: "#5b8cff", dc: "#c4a7ff", venue: "#ff8fd0" };
const SITE_LABEL = { co: "Central office", pop: "POP", landing: "Landing station", dc: "Data centre", venue: "Customer site" };
// Light pillars at the places: [height m, radius m over all of Qatar, over Doha, among the city's buildings].
const BEAM = { co: [2600, 650, 170, 34], dc: [2800, 650, 170, 34], landing: [2200, 600, 150, 30], venue: [1700, 520, 140, 28], pop: [1100, 420, 110, 22] };
const CELL_COLOR = { up: "#7cf5d8", rerouted: "#ffd166", down: "#ff3b5c", battery: "#ff9f43" };
const REROUTE = "#3dffa0";
const SUBSEA = "#4f7dff";
const FAULTS = {
  cut: { label: "Cut the fibre", icon: Scissors, on: "segment" },
  dig: { label: "Excavator nearby (DAS)", icon: Pickaxe, on: "segment" },
  degrade: { label: "Fibre degrading", icon: TrendingDown, on: "segment" },
  water: { label: "Water in a closure", icon: Droplets, on: "segment" },
  power: { label: "Mains and generator fail", icon: Zap, on: "site" },
};
const PRESETS = [
  { kind: "cut", target: "LUS-WB-02", at: 2.37, label: "Lusail trunk cut", detail: "The flagship P1: towers, government circuits and traffic signals" },
  { kind: "dig", target: "WB-MS-01", at: 2.4, label: "Excavator on the Corniche", detail: "DAS hears digging 3 m from the trunk: stop it before it cuts" },
  { kind: "cut", target: "WB-MS-01", at: 2.1, label: "Corniche trunk cut", detail: "Protected circuits reroute; museums and Msheireb go down" },
  { kind: "cut", target: "LUS-KH-01", at: 9, label: "Al Shamal Road cut", detail: "Al Khor and Al Bayt Stadium move to the north and west rings" },
  { kind: "cut", target: "SH-DK-01", at: 24, label: "Dukhan route cut", detail: "QatarEnergy's field moves to the Salwa Road route" },
  { kind: "water", target: "MS-RY-01", label: "Water in a splice closure", detail: "Humidity rising after rain: reseal tonight" },
  { kind: "power", target: "CO-RY", label: "Al Rayyan CO on batteries", detail: "Mains and generator failed" },
  { kind: "degrade", target: "KH-RL-01", label: "Ras Laffan route degrading", detail: "OTDR loss rising: predictive repair" },
];
const MAP_STYLES = [
  ["satellite", "Satellite"],
  ["satellite_road_labels", "Hybrid"],
  ["night", "Night"],
  ["grayscale_dark", "Dark"],
  ["road", "Road"],
];
// Where the camera can fly: all of Qatar, Doha, the 3D skyline of West Bay, Lusail and the north.
const VIEWS = [
  ["qatar", "Qatar", null],
  ["doha", "Doha", { center: [51.49, 25.305], zoom: 11.3, pitch: 56, bearing: -22 }],
  ["westbay", "West Bay 3D", { center: [51.528, 25.321], zoom: 14.9, pitch: 64, bearing: -38 }],
  ["lusail", "Lusail 3D", { center: [51.515, 25.401], zoom: 13.6, pitch: 62, bearing: -28 }],
  ["north", "North", { center: [51.38, 25.88], zoom: 9.6, pitch: 50, bearing: -10 }],
];
const QATAR = [50.74, 24.45, 51.68, 26.2];
// Qatar's towns, written on the map in the network's own type (the base map's labels stay off on the satellite view).
const TOWNS = [
  ["DOHA", 51.53, 25.29, 7],
  ["LUSAIL", 51.5, 25.43, 9.4],
  ["AL WAKRAH", 51.6, 25.165, 8.6],
  ["AL RAYYAN", 51.4, 25.29, 8.6],
  ["AL KHOR", 51.5, 25.69, 7.6],
  ["UMM SALAL", 51.4, 25.42, 9.4],
  ["MESAIEED", 51.55, 24.99, 8.2],
  ["RAS LAFFAN", 51.54, 25.92, 7.6],
  ["MADINAT ASH SHAMAL", 51.2, 26.12, 7.6],
  ["DUKHAN", 50.8, 25.42, 7.6],
  ["AL SHAHANIYA", 51.2, 25.39, 8.2],
  ["AL ZUBARAH", 51.04, 25.975, 8.6],
  ["AL JEMAILIYA", 51.1, 25.61, 8.6],
  ["ABU SAMRA", 50.86, 24.77, 8.2],
  ["SEALINE", 51.47, 24.9, 9],
  ["AL WUKAIR", 51.52, 25.14, 9.4],
];
const LAYER_TOGGLES = [
  ["coverage", "Fibre coverage 3D", Hexagon],
  ["cells", "5G sites", RadioTower],
  ["city", "3D city", Building2],
  ["closures", "Closures & permits", MapPin],
];
const LAYER_IDS = LAYER_TOGGLES.map(([id]) => id);
const layersOf = (list) => Object.fromEntries(LAYER_IDS.map((id) => [id, list.includes(id)]));
const viewOf = (id) => VIEWS.find(([v]) => v === id)?.[2] ?? null;
const STATUS_TEXT = { ok: "Healthy", cut: "Cut", degraded: "Degrading", at_risk: "At risk", battery: "On batteries", water: "Water ingress", up: "On air", down: "Off air", rerouted: "On its diverse route" };
const lonLat = ([lat, lon]) => [lon, lat];
const round = (v, d = 1) => Math.round(v * 10 ** d) / 10 ** d;
const qar = (n) => `QAR ${Math.round(n).toLocaleString("en-US")}`;
const count = (n) => Math.round(n).toLocaleString("en-US");
const time = (iso) => (iso ? new Date(iso).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" }) : "");
// A height that grows as the camera pulls back (so all of Qatar reads in 3D) and settles as it closes in.
const zoomed = (prop, stops) => ["interpolate", ["linear"], ["zoom"], ...stops.flatMap(([z, f]) => [z, ["*", ["get", prop], f]])];

/** A circle of `metres` around a place, as a polygon ring of [lon, lat]. */
function circle(lat, lon, metres, sides = 20) {
  const dLat = metres / 110_574;
  const dLon = metres / (111_320 * Math.cos((lat * Math.PI) / 180));
  const ring = [];
  for (let i = 0; i <= sides; i++) {
    const a = (i / sides) * 2 * Math.PI;
    ring.push([lon + dLon * Math.cos(a), lat + dLat * Math.sin(a)]);
  }
  return [ring];
}

/** A pointy-top hexagon of `km` (centre to corner) around a place. */
function hexagon(lat, lon, km) {
  const dLat = km / 110.574;
  const dLon = km / (111.32 * Math.cos((lat * Math.PI) / 180));
  const ring = [];
  for (let i = 0; i <= 6; i++) {
    const a = ((30 + 60 * i) * Math.PI) / 180;
    ring.push([lon + dLon * Math.cos(a), lat + dLat * Math.sin(a)]);
  }
  return [ring];
}

/** The point at fraction t (0-1) of a path of [lon, lat] points (by vertex distance, close enough for the pulses). */
function pointAt(coords, t) {
  const lengths = [];
  let total = 0;
  for (let i = 1; i < coords.length; i++) {
    const l = Math.hypot(coords[i][0] - coords[i - 1][0], coords[i][1] - coords[i - 1][1]);
    lengths.push(l);
    total += l;
  }
  let left = t * total;
  for (let i = 1; i < coords.length; i++) {
    if (left <= lengths[i - 1]) {
      const f = lengths[i - 1] ? left / lengths[i - 1] : 0;
      return [coords[i - 1][0] + (coords[i][0] - coords[i - 1][0]) * f, coords[i - 1][1] + (coords[i][1] - coords[i - 1][1]) * f];
    }
    left -= lengths[i - 1];
  }
  return coords.at(-1);
}

// The 3D city: Doha's skyline areas from OpenStreetMap with their real heights (scripts/build-city-model.mjs), loaded the
// first time the camera comes close.
let cityLoad = null;
function loadCity() {
  cityLoad ??= fetch("/twin/qatar-city.json")
    .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`3D city: HTTP ${r.status}`))))
    .then((data) => {
      const [ox, oy] = data.origin;
      const s = data.scale;
      return data.buildings.map(([h, b, x0, y0, ...d]) => {
        let x = x0;
        let y = y0;
        const ring = [[ox + x / s, oy + y / s]];
        for (let i = 0; i < d.length; i += 2) {
          x += d[i];
          y += d[i + 1];
          ring.push([ox + x / s, oy + y / s]);
        }
        ring.push(ring[0]);
        return new atlas.data.Feature(new atlas.data.Polygon([ring]), { h, b });
      });
    })
    .catch((error) => {
      cityLoad = null;
      throw error;
    });
  return cityLoad;
}
const satellite = (style) => style.startsWith("satellite");
// Buildings in light stone on the satellite view, glass on the dark styles.
const cityColor = (style) =>
  satellite(style) || style === "road"
    ? ["interpolate", ["linear"], ["get", "h"], 0, "#b9c6d6", 40, "#dfe8f2", 120, "#f4f8fc", 250, "#ffffff"]
    : ["interpolate", ["linear"], ["get", "h"], 0, "#1d4f7a", 40, "#2b7fb8", 120, "#4cc3f0", 250, "#9fe8ff"];

// ---------------- the map: Azure Maps, keyless ----------------

function useAzureMap(container, net, { onPick, style, enabled, layersOn, labels = true, animation = true, startView = null }) {
  const [state, setState] = useState({ ready: false, error: null, city: "idle" });
  const mapRef = useRef(null);
  const sources = useRef({});
  const layers = useRef({});
  const netRef = useRef(net);
  netRef.current = net;
  const pickRef = useRef(onPick);
  pickRef.current = onPick;
  const onRef = useRef(layersOn);
  onRef.current = layersOn;
  const showRef = useRef({ animation, startView });
  showRef.current = { animation, startView };
  const home = useRef(null);
  // An error (Azure Maps unreachable or refusing the token) keeps the schematic until the page is opened again.
  const active = Boolean(enabled && net?.maps?.clientId && !state.error);

  useEffect(() => {
    if (!active || !container.current) return undefined;
    let map;
    let frame = 0;
    let disposed = false;
    try {
      map = new atlas.Map(container.current, {
        center: [net.center.lon, net.center.lat],
        zoom: net.center.zoom,
        pitch: 45,
        bearing: -12,
        style,
        antialias: true,
        language: "en-US",
        view: "Auto",
        showFeedbackLink: false,
        renderWorldCopies: false,
        authOptions: {
          authType: atlas.AuthenticationType.anonymous,
          clientId: net.maps.clientId,
          getToken: (resolve, reject) => {
            api.mapsToken().then((t) => resolve(t.token), reject);
          },
        },
      });
    } catch (error) {
      setState((s) => ({ ...s, ready: false, error: error.message }));
      return undefined;
    }
    mapRef.current = map;
    map.events.add("error", (e) => {
      const message = e?.error?.message ?? "";
      if (/401|403|token|auth/i.test(message)) setState((s) => ({ ...s, error: `Azure Maps refused the sign-in: ${message}` }));
    });
    map.events.add("ready", () => {
      if (disposed) return;
      const s = (id) => {
        const source = new atlas.source.DataSource(id);
        map.sources.add(source);
        sources.current[id] = source;
        return source;
      };
      const tint = s("tint");
      const heat = s("heat");
      const coverage = s("coverage");
      const city = s("city");
      const subsea = s("subsea");
      const cables = s("cables");
      const routes = s("routes");
      const pulses = s("pulses");
      const cells = s("cells");
      const closures = s("closures");
      const permits = s("permits");
      const beams = s("beams");
      const sites = s("sites");
      const incidents = s("incidents");
      const towns = s("towns");
      towns.setShapes(TOWNS.map(([name, lon, lat, z]) => new atlas.data.Feature(new atlas.data.Point([lon, lat]), { name, z })));
      tint.add(new atlas.data.Polygon([[[49.6, 23.6], [53.2, 23.6], [53.2, 27.2], [49.6, 27.2], [49.6, 23.6]]]));
      const status = (fallback) => ["case", ["==", ["get", "status"], "cut"], STATUS_COLOR.cut, ["==", ["get", "status"], "degraded"], STATUS_COLOR.degraded, ["==", ["get", "status"], "at_risk"], STATUS_COLOR.at_risk, fallback];
      const tierColor = ["match", ["get", "tier"], "trunk", TIER_COLOR.trunk, "long-haul", TIER_COLOR["long-haul"], "metro", TIER_COLOR.metro, TIER_COLOR.access];
      const tierWidth = ["match", ["get", "tier"], "trunk", TIER_WIDTH.trunk, "long-haul", TIER_WIDTH["long-haul"], "metro", TIER_WIDTH.metro, TIER_WIDTH.access];
      const byZoom = (stops) => ["interpolate", ["linear"], ["zoom"], ...stops.flat()];
      const on = onRef.current;
      const L = layers.current;
      L.tint = new atlas.layer.PolygonLayer(tint, "tint", { fillColor: "rgba(3, 9, 22, 0.46)", visible: satellite(style) });
      L.heat = new atlas.layer.HeatMapLayer(heat, "heat", { weight: ["get", "weight"], radius: byZoom([[7, 18], [11, 46]]), intensity: 1.1, opacity: 0.7 });
      // Fibre to the home: a column per hexagon, as tall as the homes it passes, coloured by take-up; red where cut off.
      // Rural cells stay low and faint (the land shows through); where people live they rise over the towns.
      const coverageColor = (ramp) => ["case", ["==", ["get", "flag"], 1], "#ff3b5c", ["==", ["get", "flag"], 2], "#ff9f43", ramp];
      L.coverageRural = new atlas.layer.PolygonExtrusionLayer(coverage, "coverage-rural", { height: zoomed("h", [[7, 1.6], [10.6, 0.6]]), base: 0, fillColor: coverageColor("#0d6f8c"), fillOpacity: 0.26, filter: ["<", ["get", "homes"], 60], maxZoom: 10.8, visible: on.coverage });
      L.coverage = new atlas.layer.PolygonExtrusionLayer(coverage, "coverage", {
        height: zoomed("h", [[7, 9], [9, 4.8], [10.8, 2]]),
        base: 0,
        fillColor: coverageColor(["interpolate", ["linear"], ["get", "takeup"], 35, "#1e5bd8", 55, "#0fa3c4", 75, "#2ee6ff", 92, "#e0fcff"]),
        fillOpacity: 0.8,
        filter: [">=", ["get", "homes"], 60],
        maxZoom: 10.8,
        visible: on.coverage,
      });
      L.city = new atlas.layer.PolygonExtrusionLayer(city, "city", { height: ["get", "h"], base: ["get", "b"], fillColor: cityColor(style), fillOpacity: 0.92, minZoom: 11.4, visible: on.city });
      L.subsea = new atlas.layer.LineLayer(subsea, "subsea", { strokeColor: SUBSEA, strokeWidth: byZoom([[7, 1.6], [12, 3]]), strokeDashArray: [2, 2], strokeOpacity: 0.85 });
      L.glow = new atlas.layer.LineLayer(cables, "cable-glow", { strokeColor: status(tierColor), strokeWidth: byZoom([[7, ["*", tierWidth, 2]], [10, ["*", tierWidth, 2.6]], [14, ["*", tierWidth, 3.6]]]), blur: byZoom([[7, 3], [14, 8]]), strokeOpacity: 0.45 });
      L.cables = new atlas.layer.LineLayer(cables, "cables", { strokeColor: status(tierColor), strokeWidth: byZoom([[7, ["*", tierWidth, 0.7]], [10, ["*", tierWidth, 0.85]], [14, ["*", tierWidth, 1.15]]]), lineCap: "round", lineJoin: "round" });
      L.selected = new atlas.layer.LineLayer(cables, "cable-selected", { strokeColor: "rgba(255,255,255,0.65)", strokeWidth: byZoom([[7, ["+", tierWidth, 5]], [14, ["+", tierWidth, 10]]]), blur: 3, filter: ["==", ["get", "id"], ""] });
      L.routeGlow = new atlas.layer.LineLayer(routes, "reroute-glow", { strokeColor: REROUTE, strokeWidth: byZoom([[7, 6], [14, 14]]), blur: 6, strokeOpacity: 0.45 });
      L.routes = new atlas.layer.LineLayer(routes, "reroutes", { strokeColor: REROUTE, strokeWidth: byZoom([[7, 2.4], [14, 5]]), strokeDashArray: [0, 4, 3], lineCap: "round" });
      L.pulses = new atlas.layer.BubbleLayer(pulses, "pulses", { radius: byZoom([[7, 1.6], [11, 3.2], [15, 4.6]]), color: ["get", "c"], strokeColor: "#ffffff", strokeWidth: byZoom([[7, 0.4], [12, 1.2]]), blur: 0.35, opacity: 0.95 });
      L.cellAlarm = new atlas.layer.BubbleLayer(cells, "cell-alarm", { radius: 8, color: ["match", ["get", "status"], "battery", "rgba(255,159,67,0.35)", "rgba(255,59,92,0.35)"], strokeWidth: 0, blur: 0.8, filter: ["in", ["get", "status"], ["literal", ["down", "battery"]]], visible: on.cells });
      L.cells = new atlas.layer.BubbleLayer(cells, "cells", {
        radius: byZoom([[7, 1.5], [9, 2.4], [12, 4], [15, 6.5]]),
        color: ["match", ["get", "status"], "down", CELL_COLOR.down, "rerouted", CELL_COLOR.rerouted, "battery", CELL_COLOR.battery, CELL_COLOR.up],
        strokeColor: "rgba(255,255,255,0.8)",
        strokeWidth: byZoom([[8, 0], [11, 1]]),
        opacity: 0.95,
        visible: on.cells,
      });
      L.closures = new atlas.layer.BubbleLayer(closures, "closures", { radius: ["case", ["==", ["get", "status"], "water"], 6, 3], color: ["case", ["==", ["get", "status"], "water"], "#3aa0ff", "#9fb3cc"], strokeColor: "#0a1424", strokeWidth: 1, minZoom: 11, visible: on.closures });
      L.permits = new atlas.layer.BubbleLayer(permits, "permits", { radius: 6, color: "rgba(255,176,32,0.22)", strokeColor: "#ffb020", strokeWidth: 2, minZoom: 9.5, visible: on.closures });
      // The places as pillars of light: needles over all of Qatar, beacons over Doha, slim towers among the city's buildings.
      L.beamsWide = new atlas.layer.PolygonExtrusionLayer(beams, "beams-wide", { height: zoomed("h", [[7, 6], [9.8, 3]]), base: 0, fillColor: ["get", "c"], fillOpacity: 0.7, filter: ["==", ["get", "wide"], 2], maxZoom: 9.8 });
      L.beamsMid = new atlas.layer.PolygonExtrusionLayer(beams, "beams-mid", { height: zoomed("h", [[9.8, 1], [12.6, 0.35]]), base: 0, fillColor: ["get", "c"], fillOpacity: 0.72, filter: ["==", ["get", "wide"], 1], minZoom: 9.8, maxZoom: 12.6 });
      L.beamsSlim = new atlas.layer.PolygonExtrusionLayer(beams, "beams-slim", { height: zoomed("h", [[12.6, 0.2], [15, 0.12]]), base: 0, fillColor: ["get", "c"], fillOpacity: 0.78, filter: ["==", ["get", "wide"], 0], minZoom: 12.6 });
      L.halos = new atlas.layer.BubbleLayer(sites, "site-halos", { radius: byZoom([[7, 7], [10, 13], [14, 22]]), color: ["get", "c"], strokeWidth: 0, blur: 0.9, opacity: 0.5 });
      L.sites = new atlas.layer.BubbleLayer(sites, "sites", { radius: byZoom([[7, 2.6], [10, 4.4], [14, 7]]), color: "#ffffff", strokeColor: ["get", "c"], strokeWidth: byZoom([[7, 1.6], [12, 2.6]]) });
      const label = { textField: ["get", "name"], offset: [0, 1.3], size: 12, font: ["SegoeUi-SemiBold"], color: "#eef6ff", haloColor: "rgba(4,10,24,0.92)", haloWidth: 1.8, allowOverlap: false };
      const town = (id, filter, minZoom, size) => new atlas.layer.SymbolLayer(towns, id, { iconOptions: { image: "none" }, textOptions: { textField: ["get", "name"], size, font: ["SegoeUi-SemiBold"], color: "rgba(226,238,255,0.86)", haloColor: "rgba(2,8,20,0.85)", haloWidth: 1.6, allowOverlap: false }, filter, minZoom, maxZoom: 13.5 });
      L.townsMajor = town("towns-major", ["<=", ["get", "z"], 7.6], 6.5, 13);
      L.townsMid = town("towns-mid", ["all", [">", ["get", "z"], 7.6], ["<=", ["get", "z"], 8.6]], 8.1, 11.5);
      L.townsMinor = town("towns-minor", [">", ["get", "z"], 8.6], 9.1, 11);
      L.labelsMajor = new atlas.layer.SymbolLayer(sites, "site-labels", { iconOptions: { image: "none" }, textOptions: label, filter: ["!=", ["get", "kind"], "pop"], minZoom: 8.9 });
      L.labelsMinor = new atlas.layer.SymbolLayer(sites, "pop-labels", { iconOptions: { image: "none" }, textOptions: { ...label, size: 11, color: "#c9dcf2" }, filter: ["==", ["get", "kind"], "pop"], minZoom: 10.4 });
      L.ripple1 = new atlas.layer.BubbleLayer(incidents, "ripple-1", { radius: 12, color: "rgba(0,0,0,0)", strokeColor: STATUS_COLOR.cut, strokeWidth: 2.5 });
      L.ripple2 = new atlas.layer.BubbleLayer(incidents, "ripple-2", { radius: 12, color: "rgba(0,0,0,0)", strokeColor: STATUS_COLOR.cut, strokeWidth: 2.5 });
      L.incidents = new atlas.layer.BubbleLayer(incidents, "incidents", { radius: byZoom([[7, 5], [12, 8]]), color: STATUS_COLOR.cut, strokeColor: "#ffffff", strokeWidth: 2 });
      L.incidentLabels = new atlas.layer.SymbolLayer(incidents, "incident-labels", { iconOptions: { image: "none" }, textOptions: { textField: ["get", "label"], offset: [0, -2.2], size: 12, font: ["SegoeUi-SemiBold"], color: "#ffd2d9", haloColor: "#3a0710", haloWidth: 2, allowOverlap: true } });
      map.layers.add([L.tint, L.heat, L.coverageRural, L.coverage, L.city, L.subsea, L.selected, L.glow, L.cables, L.routeGlow, L.routes, L.pulses, L.cellAlarm, L.cells, L.closures, L.permits, L.beamsWide, L.beamsMid, L.beamsSlim, L.halos, L.sites, L.townsMajor, L.townsMid, L.townsMinor, L.labelsMajor, L.labelsMinor, L.ripple1, L.ripple2, L.incidents, L.incidentLabels]);
      map.controls.add([new atlas.control.ZoomControl({ style: "dark" }), new atlas.control.PitchControl({ style: "dark" }), new atlas.control.CompassControl({ style: "dark" })], { position: "bottom-left" });
      // All of Qatar in view, tilted, clear of the panels; closer once tilted (the far side shrinks). Kept as "home".
      map.setCamera({ bounds: QATAR, padding: { top: 70, bottom: 100, left: 290, right: 60 } });
      map.setCamera({ zoom: map.getCamera().zoom + 0.3, pitch: 50, bearing: -14 });
      const cam = map.getCamera();
      home.current = { center: cam.center, zoom: cam.zoom, pitch: 50, bearing: -14 };
      // Where an administrator has the camera start (Admin › Displays), if not all of Qatar.
      if (viewOf(showRef.current.startView)) map.setCamera(viewOf(showRef.current.startView));
      for (const [layer, type] of [
        [L.cables, "segment"],
        [L.glow, "segment"],
        [L.sites, "site"],
        [L.halos, "site"],
        [L.cells, "cell"],
        [L.closures, "closure"],
        [L.incidents, "incident"],
      ]) {
        map.events.add("click", layer, (e) => {
          const p = e.shapes?.[0]?.getProperties?.() ?? e.shapes?.[0]?.properties;
          if (p?.id) pickRef.current?.(type === "incident" ? p.target : `${type}:${p.id}`);
        });
        map.events.add("mouseenter", layer, () => (map.getCanvasContainer().style.cursor = "pointer"));
        map.events.add("mouseleave", layer, () => (map.getCanvasContainer().style.cursor = ""));
      }
      // The 3D city comes in when the camera first gets close (and the layer is on).
      const maybeCity = () => {
        if (!onRef.current.city || map.getCamera().zoom < 11 || sources.current.city?.getShapes().length) return;
        setState((st) => (st.city === "loading" ? st : { ...st, city: "loading" }));
        loadCity().then(
          (features) => {
            if (disposed) return;
            sources.current.city.setShapes(features);
            setState((st) => ({ ...st, city: "ready" }));
          },
          () => !disposed && setState((st) => ({ ...st, city: "error" })),
        );
      };
      map.events.add("moveend", maybeCity);
      setState((st) => ({ ...st, ready: true, error: null }));
      // Live: traffic pulses along every lit cable, incidents rippling, 5G alarms breathing, the reroute marching.
      let last = 0;
      let dash = 0;
      let still = false;
      const DASHES = [
        [0, 4, 3],
        [0.5, 4, 2.5],
        [1, 4, 2],
        [1.5, 4, 1.5],
        [2, 4, 1],
        [2.5, 4, 0.5],
        [3, 4, 0],
        [0, 0.5, 3, 3.5],
        [0, 1, 3, 3],
        [0, 1.5, 3, 2.5],
        [0, 2, 3, 2],
        [0, 2.5, 3, 1.5],
        [0, 3, 3, 1],
        [0, 3.5, 3, 0.5],
      ];
      const tick = (now) => {
        frame = requestAnimationFrame(tick);
        if (now - last < 50) return;
        last = now;
        const n = netRef.current;
        if (!n) return;
        // A still map (Admin › Displays): no pulses, the incidents and 5G alarms as plain rings, the reroutes dashed.
        if (!showRef.current.animation) {
          if (still) return;
          still = true;
          sources.current.pulses?.setShapes([]);
          layers.current.ripple1?.setOptions({ radius: 16, strokeOpacity: 0.9 });
          layers.current.ripple2?.setOptions({ radius: 28, strokeOpacity: 0.4 });
          layers.current.cellAlarm?.setOptions({ radius: 8 });
          layers.current.routes?.setOptions({ strokeDashArray: DASHES[0] });
          return;
        }
        still = false;
        const t = (now / 9000) % 1;
        const points = [];
        for (const seg of n.segments) {
          if (seg.status === "cut") continue;
          const coords = seg.points.map(lonLat);
          const speed = seg.tier === "trunk" ? 1.6 : seg.tier === "long-haul" ? 0.45 : 1.1;
          const c = TIER_COLOR[seg.tier] ?? "#ffffff";
          for (const k of seg.tier === "long-haul" ? [0, 0.33, 0.66] : [0, 0.5]) points.push(new atlas.data.Feature(new atlas.data.Point(pointAt(coords, (t * speed + k + (seg.lengthKm % 1)) % 1)), { c }));
        }
        sources.current.pulses?.setShapes(points);
        const zoom = map.getCamera().zoom;
        const scale = Math.max(0.6, Math.min(1.6, (zoom - 6) / 4));
        const phase = (now % 1800) / 1800;
        layers.current.ripple1?.setOptions({ radius: (10 + 46 * phase) * scale, strokeOpacity: 1 - phase });
        layers.current.ripple2?.setOptions({ radius: (10 + 46 * ((phase + 0.5) % 1)) * scale, strokeOpacity: 1 - ((phase + 0.5) % 1) });
        layers.current.cellAlarm?.setOptions({ radius: (5 + 6 * (0.5 + 0.5 * Math.sin(now / 260))) * scale });
        dash = (dash + 1) % DASHES.length;
        layers.current.routes?.setOptions({ strokeDashArray: DASHES[dash] });
      };
      frame = requestAnimationFrame(tick);
    });
    return () => {
      disposed = true;
      cancelAnimationFrame(frame);
      try {
        map.dispose();
      } catch {
        // already gone
      }
      // Applying a style leaves the SDK with copies of our sources, so dispose() detaches its copies only: ours may still
      // have an update queued for the next frame, which would land on the removed map.
      for (const source of Object.values(sources.current)) source.dispose();
      mapRef.current = null;
      sources.current = {};
      layers.current = {};
      setState((s) => ({ ...s, ready: false }));
    };
    // The map is built once per account (and again after the schematic); data and style changes are applied below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [container, active]);

  // Data → the map's sources (when what is drawn changes, not on every sensor tick).
  const drawn = net
    ? JSON.stringify([
        net.segments.map((s) => s.status),
        net.sites.map((s) => `${s.status}${s.isolated ? "!" : ""}`),
        net.closures.filter((c) => c.status !== "ok").map((c) => c.id),
        net.incidents.map((i) => `${i.id}:${i.status}`),
        net.reroutes.length,
        net.heat.length,
        net.cells?.map((c) => c.status[0]).join(""),
        net.coverage?.cells.map((h) => h[4]).join(""),
      ])
    : "";
  useEffect(() => {
    const S = sources.current;
    const net = netRef.current;
    if (!state.ready || !net || !S.cables) return;
    const placeColor = (x) => (x.status === "battery" ? CELL_COLOR.battery : x.isolated ? STATUS_COLOR.cut : (SITE_COLOR[x.kind] ?? "#ffffff"));
    S.cables.setShapes(net.segments.map((seg) => new atlas.data.Feature(new atlas.data.LineString(seg.points.map(lonLat)), { id: seg.id, name: seg.name, tier: seg.tier, status: seg.status })));
    S.subsea.setShapes(net.subsea.map((c) => new atlas.data.Feature(new atlas.data.LineString(c.points.map(lonLat)), { id: c.id, name: c.name })));
    S.sites.setShapes(net.sites.map((x) => new atlas.data.Feature(new atlas.data.Point([x.lon, x.lat]), { id: x.id, name: x.name, kind: x.kind, status: x.status, c: placeColor(x) })));
    S.beams.setShapes(
      net.sites.flatMap((x) => {
        const [h, ...radii] = BEAM[x.kind] ?? BEAM.pop;
        const props = { id: x.id, h, c: placeColor(x) };
        return radii.map((r, i) => new atlas.data.Feature(new atlas.data.Polygon(circle(x.lat, x.lon, r)), { ...props, wide: 2 - i }));
      }),
    );
    S.cells.setShapes((net.cells ?? []).map((c) => new atlas.data.Feature(new atlas.data.Point([c.lon, c.lat]), { id: c.id, status: c.status, operator: c.operator })));
    const r = (net.coverage?.radiusKm ?? 1.5) * 0.93;
    S.coverage.setShapes((net.coverage?.cells ?? []).map(([lat, lon, homes, takeup, flag]) => new atlas.data.Feature(new atlas.data.Polygon(hexagon(lat, lon, r)), { h: 60 + Math.sqrt(homes) * 42, homes, takeup, flag })));
    S.closures.setShapes(net.closures.map((c) => new atlas.data.Feature(new atlas.data.Point([c.lon, c.lat]), { id: c.id, status: c.status })));
    S.permits.setShapes(net.permits.map((p) => new atlas.data.Feature(new atlas.data.Point([p.lon, p.lat]), { id: p.id })));
    S.heat.setShapes(net.heat.map((h) => new atlas.data.Feature(new atlas.data.Point([h.lon, h.lat]), { weight: h.weight })));
    S.routes.setShapes(net.reroutes.map((x) => new atlas.data.Feature(new atlas.data.LineString(x.points.map(lonLat)), { id: x.incident })));
    S.incidents.setShapes(
      net.incidents
        .filter((i) => i.status !== "resolved")
        .map((i) => new atlas.data.Feature(new atlas.data.Point([i.lon, i.lat]), { id: i.id, target: i.kind === "power" ? `site:${i.target}` : i.kind === "water" ? `closure:${i.target}` : `segment:${i.target}`, label: i.kind === "cut" ? `✂ ${i.target} · ${i.km} km` : i.label })),
    );
  }, [state.ready, drawn]);

  // Style: the dark tint and the buildings' colours follow it.
  useEffect(() => {
    const map = mapRef.current;
    const L = layers.current;
    if (!state.ready || !map) return;
    try {
      map.setStyle({ style });
      L.tint?.setOptions({ visible: satellite(style) });
      L.city?.setOptions({ fillColor: cityColor(style) });
    } catch {
      // not ready yet
    }
  }, [state.ready, style]);

  // Layers switched on and off.
  useEffect(() => {
    const L = layers.current;
    if (!state.ready) return;
    L.coverage?.setOptions({ visible: layersOn.coverage });
    L.coverageRural?.setOptions({ visible: layersOn.coverage });
    L.cells?.setOptions({ visible: layersOn.cells });
    L.cellAlarm?.setOptions({ visible: layersOn.cells });
    L.city?.setOptions({ visible: layersOn.city });
    L.closures?.setOptions({ visible: layersOn.closures });
    L.permits?.setOptions({ visible: layersOn.closures });
  }, [state.ready, layersOn.coverage, layersOn.cells, layersOn.city, layersOn.closures]);

  // The towns' and sites' names (Admin › Displays).
  useEffect(() => {
    const L = layers.current;
    if (!state.ready) return;
    for (const layer of [L.townsMajor, L.townsMid, L.townsMinor, L.labelsMajor, L.labelsMinor]) layer?.setOptions({ visible: labels });
  }, [state.ready, labels]);

  /** Flies to one of the views (null: all of Qatar, as it first opened). */
  const fly = useCallback((view) => {
    const map = mapRef.current;
    if (!map) return;
    map.setCamera({ ...(view ?? home.current ?? { center: [51.2, 25.32], zoom: 8.2, pitch: 50, bearing: -14 }), type: "fly", duration: view ? 2200 : 1800 });
  }, []);
  // An administrator moved where the camera starts: there.
  useOnStart(startView, () => fly(viewOf(startView)));

  return { ...state, map: mapRef, fly };
}

/** The selected cable is outlined. */
function useSelection(mapState, selected) {
  useEffect(() => {
    const map = mapState.map.current;
    if (!mapState.ready || !map) return;
    const id = selected?.startsWith("segment:") ? selected.slice(8) : "";
    try {
      map.layers.getLayerById("cable-selected")?.setOptions({ filter: ["==", ["get", "id"], id] });
    } catch {
      // layer not there yet
    }
  }, [mapState.ready, mapState.map, selected]);
}

/** Where the camera goes for an entity ("segment:LUS-WB-02", "site:CO-WB", "closure:…", "cell:…", "circuit:…"): its centre and a zoom that frames it. */
function placeOf(net, id) {
  const [type, key] = String(id).includes(":") ? String(id).split(/:(.*)/s) : ["", id];
  let points = [];
  if (type === "segment") points = net.segments.find((s) => s.id === key)?.points ?? [];
  else if (type === "circuit") points = (net.circuits.find((c) => c.id === key)?.path ?? []).flatMap((sid) => net.segments.find((s) => s.id === sid)?.points ?? []);
  else {
    const one = (type === "site" ? net.sites : type === "closure" ? net.closures : type === "cell" ? net.cells : []).find((x) => x.id === key);
    if (one) return { center: [one.lon, one.lat], zoom: type === "site" ? 13.2 : 14.6 };
  }
  if (!points.length) return null;
  const lats = points.map((p) => p[0]);
  const lons = points.map((p) => p[1]);
  const km = Math.max((Math.max(...lats) - Math.min(...lats)) * 110.6, (Math.max(...lons) - Math.min(...lons)) * 100.6, 1);
  return { center: [(Math.min(...lons) + Math.max(...lons)) / 2, (Math.min(...lats) + Math.max(...lats)) / 2], zoom: Math.max(8.6, Math.min(14.2, 13.4 - Math.log2(km / 2.5))) };
}

// ---------------- the schematic: the same twin without Azure Maps ----------------

function Schematic({ net, selected, onPick }) {
  const box = useMemo(() => {
    const pts = net.sites.map((s) => [s.lon, s.lat]);
    const lons = pts.map((p) => p[0]);
    const lats = pts.map((p) => p[1]);
    return { minX: Math.min(...lons) - 0.08, maxX: Math.max(...lons) + 0.08, minY: Math.min(...lats) - 0.06, maxY: Math.max(...lats) + 0.06 };
  }, [net.sites]);
  const W = 1000;
  const H = Math.round((W * (box.maxY - box.minY)) / ((box.maxX - box.minX) * Math.cos((25.3 * Math.PI) / 180)));
  const xy = ([lat, lon]) => [((lon - box.minX) / (box.maxX - box.minX)) * W, ((box.maxY - lat) / (box.maxY - box.minY)) * H];
  const path = (points) => points.map((p, i) => `${i ? "L" : "M"}${xy(p).map((v) => v.toFixed(1)).join(",")}`).join(" ");
  return (
    <svg className="ntw-schematic" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="xMidYMid meet" role="img" aria-label="Schematic of the QNBN fibre network">
      {net.subsea.map((c) => (
        <path key={c.id} d={path(c.points)} className="ntw-sch-subsea" />
      ))}
      {net.reroutes.map((r) => (
        <path key={r.incident} d={path(r.points)} className="ntw-sch-reroute" />
      ))}
      {net.segments.map((s) => (
        <path key={s.id} d={path(s.points)} className={`ntw-sch-cable is-${s.tier} is-${s.status}${selected === `segment:${s.id}` ? " is-selected" : ""}`} onClick={() => onPick(`segment:${s.id}`)}>
          <title>{`${s.id} · ${s.name}`}</title>
        </path>
      ))}
      {net.incidents
        .filter((i) => i.status !== "resolved")
        .map((i) => {
          const [x, y] = xy([i.lat, i.lon]);
          return <circle key={i.id} cx={x} cy={y} r="12" className="ntw-sch-incident" />;
        })}
      {net.sites.map((s) => {
        const [x, y] = xy([s.lat, s.lon]);
        return (
          <g key={s.id} className={`ntw-sch-site is-${s.kind} is-${s.status}`} onClick={() => onPick(`site:${s.id}`)}>
            <circle cx={x} cy={y} r={s.kind === "co" ? 7 : 5} />
            <text x={x + 9} y={y + 4}>
              {s.name}
            </text>
          </g>
        );
      })}
    </svg>
  );
}

// ---------------- panels ----------------

function Kpis({ net, shown }) {
  const k = net.kpis;
  const items = [
    ["routeKm", "Route km", count(k.routeKm), Cable],
    ["cables", "Cables", k.cables, Activity],
    ["circuits", "Circuits", k.circuits, ServerCog],
    ["cells", "5G sites on air", k.cells ? `${k.cellsOnAir}/${k.cells}` : "—", RadioTower, k.cells && k.cellsOnAir < k.cells ? "bad" : "ok"],
    ["homes", "Homes passed", k.homesPassed ? `${Math.round(k.homesPassed / 1000)}k` : "—", House],
    ["availability", "Availability", `${k.availability}%`, Gauge, k.availability < 100 ? "warn" : "ok"],
    ["incidents", "Open incidents", k.openIncidents, CircleAlert, k.openIncidents ? "bad" : "ok"],
    ["down", "Down / rerouted", `${k.down} / ${k.rerouted}`, Radar, k.down ? "bad" : k.rerouted ? "warn" : "ok"],
    ["sensors", "Live sensors", count(k.sensors), Sparkles],
  ].filter(([id]) => shown.includes(id));
  return (
    <div className="ntw-kpis">
      {items.map(([id, label, value, Icon, tone]) => (
        <div key={id} className={`ntw-kpi${tone ? ` is-${tone}` : ""}`}>
          <Icon size={15} aria-hidden="true" />
          <span>
            <b>{value}</b>
            <small>{label}</small>
          </span>
        </div>
      ))}
    </div>
  );
}

const DECISION_STATE = { convening: "deliberating", deliberating: "deliberating", ready: "ready", decided: "decided", failed: "stopped" };

function Incidents({ net, onPick, onOpenWorkflow, onRestore, busy, decisions = {}, onOpenDecision, canSimulate = true }) {
  const open = net.incidents.filter((i) => i.status !== "resolved");
  return (
    <section className="ntw-card">
      <h3>
        <CircleAlert size={15} aria-hidden="true" /> Incidents {open.length > 0 && <span className="ntw-count is-bad">{open.length}</span>}
      </h3>
      {!net.incidents.length && <p className="ntw-muted">{canSimulate ? "All quiet. Simulate a fault to watch the agents work." : "All quiet."}</p>}
      <ul className="ntw-incidents">
        {net.incidents.slice(0, 8).map((i) => (
          <li key={i.id} className={`is-${i.status}`}>
            <button type="button" className="ntw-inc-main" onClick={() => onPick(i.kind === "power" ? `site:${i.target}` : i.kind === "water" ? `closure:${i.target}` : `segment:${i.target}`)}>
              <b>{i.title}</b>
              <small>
                {i.clock} · {i.status === "resolved" ? `restored ${i.resolvedClock ?? ""}` : (i.runbook ?? i.label)}
              </small>
            </button>
            <span className="ntw-inc-actions">
              {i.missionId && (
                <button type="button" className="ntw-link" onClick={() => onOpenWorkflow(i.missionId)} title={i.runbookStatus ?? "Open the mission"}>
                  {i.missionId} <ExternalLink size={11} aria-hidden="true" />
                </button>
              )}
              {decisions[i.id] && onOpenDecision && (
                <button type="button" className={`ntw-link ntw-decision is-${decisions[i.id].status}`} onClick={() => onOpenDecision(decisions[i.id].id)} title="The agents prepared the decision on how to restore it: evidence, costed options and their recommendation">
                  <Scale size={11} aria-hidden="true" /> Decision {DECISION_STATE[decisions[i.id].status] ?? decisions[i.id].status}
                </button>
              )}
              {i.status !== "resolved" && (
                <button type="button" className="ntw-link" disabled={busy} onClick={() => onRestore(i.target)}>
                  <RotateCcw size={11} aria-hidden="true" /> Restore
                </button>
              )}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Simulate({ net, presets, onSimulate, busy, onReset }) {
  return (
    <section className="ntw-card">
      <h3>
        <Zap size={15} aria-hidden="true" /> Simulate a fault
      </h3>
      <div className="ntw-presets">
        {presets.map((p) => {
          const F = FAULTS[p.kind];
          const active = net.incidents.some((i) => i.status !== "resolved" && i.kind === p.kind && (i.target === p.target || (p.kind === "water" && net.closures.find((c) => c.id === i.target)?.segment === p.target)));
          return (
            <button key={`${p.kind}-${p.target}`} type="button" disabled={busy || active} onClick={() => onSimulate(p)} title={p.detail}>
              <F.icon size={14} aria-hidden="true" />
              <span>
                <b>{p.label}</b>
                <small>{active ? "Active now" : p.detail}</small>
              </span>
            </button>
          );
        })}
      </div>
      <button type="button" className="ntw-link ntw-reset" disabled={busy} onClick={onReset}>
        <RotateCcw size={12} aria-hidden="true" /> Back to normal
      </button>
    </section>
  );
}

function Sensors({ entity, live }) {
  const v = live?.sensors?.[entity.id];
  if (!v) return null;
  const rows =
    entity.type === "segment"
      ? [
          ["OTDR loss", `${v.lossDbPerKm} dB/km`, v.lossDbPerKm > 0.3 ? "warn" : "ok"],
          ["DAS vibration", `${round(v.das)} dB`, v.das > 40 ? "bad" : "ok"],
          ["Traffic", `${v.traffic}%`, "ok"],
        ]
      : [
          ["Mains", v.mains ? "On" : "Failed", v.mains ? "ok" : "bad"],
          ["Generator", v.generator, v.generator === "failed" ? "bad" : "ok"],
          ["Batteries", `${round(v.battery)}%`, v.battery < 60 ? "bad" : v.battery < 95 ? "warn" : "ok"],
          ["Room temperature", `${round(v.temperature)} °C`, v.temperature > 28 ? "warn" : "ok"],
        ];
  return (
    <div className="ntw-sensors">
      {rows.map(([label, value, tone]) => (
        <span key={label} className={`is-${tone}`}>
          <small>{label}</small>
          <b>{value}</b>
        </span>
      ))}
    </div>
  );
}

function Analysis({ result, busy, onRun, onAsk }) {
  return (
    <div className="ntw-ai">
      <div className="ntw-ai-head">
        <Bot size={15} aria-hidden="true" />
        <b>Aya's analysis</b>
        <span>AI · grounded in the twin</span>
        <button type="button" className="ntw-btn" disabled={busy} onClick={onRun}>
          {busy ? <LoaderCircle size={13} className="spin" aria-hidden="true" /> : <Sparkles size={13} aria-hidden="true" />} {result ? "Again" : "Analyse"}
        </button>
      </div>
      {result && (
        <div className={`ntw-ai-body is-${result.risk}`}>
          <p className="ntw-ai-headline">
            <span className={`ntw-risk is-${result.risk}`}>{result.risk}</span> {result.headline}
          </p>
          <p>{result.summary}</p>
          <dl>
            <dt>Likely cause</dt>
            <dd>{result.cause}</dd>
            <dt>Impact</dt>
            <dd>{result.impact}</dd>
            {result.watch && (
              <>
                <dt>Watch</dt>
                <dd>{result.watch}</dd>
              </>
            )}
          </dl>
          {result.actions?.length > 0 && (
            <ol className="ntw-actions-list">
              {result.actions.map((a, i) => (
                <li key={i}>
                  <b>{a.who}</b> {a.what}
                </li>
              ))}
            </ol>
          )}
          <p className="ntw-muted">
            {result.source === "ai" ? `${result.model} · confidence ${Math.round((result.confidence ?? 0) * 100)}%` : "Rule-based (the AI model was not reachable)"}
          </p>
        </div>
      )}
      <button type="button" className="ntw-ask" onClick={onAsk}>
        <Sparkles size={14} aria-hidden="true" /> Ask the AI Orchestrator to act on this
      </button>
    </div>
  );
}

function Details({ entityId, net, onClose, onSimulate, onRestore, onAsk, onOpenWorkflow, busy, faultButtons = true, ai = true }) {
  const [entity, setEntity] = useState(null);
  const [analysis, setAnalysis] = useState(null);
  const [thinking, setThinking] = useState(false);
  const [at, setAt] = useState(null);
  useEffect(() => {
    setAnalysis(null);
    setAt(null);
    api.networkEntity(entityId).then(setEntity, () => setEntity(null));
  }, [entityId, net?.incidents]);
  if (!entity) return null;
  const isSegment = entity.type === "segment";
  const isCell = entity.type === "cell";
  const faults = !faultButtons ? [] : Object.entries(FAULTS).filter(([kind, f]) => (isSegment ? f.on === "segment" : entity.type === "site" && kind === "power" && ["co", "pop", "landing", "dc"].includes(entity.kind)) || (entity.type === "closure" && kind === "water"));
  const broken = entity.status && !["ok", "up"].includes(entity.status);
  const run = async () => {
    setThinking(true);
    try {
      setAnalysis(await api.networkAnalyze(entityId));
    } catch (e) {
      setAnalysis({ risk: "medium", headline: "Analysis unavailable", summary: e.message, cause: "", impact: "", actions: [] });
    } finally {
      setThinking(false);
    }
  };
  return (
    <section className="ntw-card ntw-details" aria-label={entity.name}>
      <header>
        <span className="ntw-kind">{isSegment ? `${entity.detail}` : isCell ? `5G site · ${entity.operator}` : entity.type === "site" ? SITE_LABEL[entity.kind] : entity.type === "closure" ? "Splice closure" : "Circuit"}</span>
        <h3>{isSegment ? `${entity.id} · ${entity.name}` : entity.name}</h3>
        <button type="button" className="ntw-close" onClick={onClose} aria-label="Close">
          <X size={15} aria-hidden="true" />
        </button>
        <span className={`ntw-status is-${entity.status ?? "ok"}`}>
          {broken ? <CircleAlert size={13} aria-hidden="true" /> : <CircleCheck size={13} aria-hidden="true" />} {STATUS_TEXT[entity.status] ?? entity.status ?? "Healthy"}
          {entity.faultKm != null ? ` at ${entity.faultKm} km` : ""}
        </span>
      </header>
      {isSegment && (
        <p className="ntw-muted">
          {entity.from} → {entity.to}
        </p>
      )}
      {entity.type === "site" && <p className="ntw-muted">{entity.detail}</p>}
      {isCell && (
        <>
          <p className="ntw-muted">{entity.detail}</p>
          <div className="ntw-sensors">
            {[
              ["Technology", entity.tech, "ok"],
              ["Users now", count(entity.users), entity.users ? "ok" : "bad"],
              ["Load", `${entity.loadPercent}%`, entity.loadPercent > 80 ? "warn" : entity.status === "down" ? "bad" : "ok"],
              ["Power", entity.power, entity.status === "battery" ? "warn" : "ok"],
            ].map(([label, value, tone]) => (
              <span key={label} className={`is-${tone}`}>
                <small>{label}</small>
                <b>{value}</b>
              </span>
            ))}
          </div>
          {entity.circuit && (
            <p className="ntw-muted">
              <Cable size={12} aria-hidden="true" /> Backhaul circuit <b>{entity.circuit}</b>
            </p>
          )}
        </>
      )}
      {entity.type === "closure" && (
        <p className="ntw-muted">
          {entity.detail} · humidity <b>{entity.humidity}%</b>
        </p>
      )}
      <Sensors entity={entity} live={net.live} />
      {isSegment && entity.circuits?.length > 0 && (
        <div className="ntw-list">
          <small>Circuits on this cable ({entity.circuits.length})</small>
          <ul>
            {entity.circuits.map((c) => (
              <li key={c.id} className={`is-${c.status}`}>
                <span className={`ntw-dot is-${c.status}`} aria-hidden="true" />
                <b>{c.client}</b>
                <small>
                  {c.type} · {c.role}
                  {c.criticality === "critical" ? " · critical" : ""}
                </small>
                <em>{c.status === "rerouted" ? "on diverse route" : c.status}</em>
              </li>
            ))}
          </ul>
        </div>
      )}
      {entity.type === "site" && entity.cables?.length > 0 && (
        <div className="ntw-list">
          <small>Cables ({entity.cables.length})</small>
          <ul>
            {entity.cables.map((c) => (
              <li key={c.id} className={`is-${c.status}`}>
                <span className={`ntw-dot is-${c.status}`} aria-hidden="true" />
                <b>{c.id}</b>
                <small>{c.name}</small>
              </li>
            ))}
          </ul>
        </div>
      )}
      {isSegment && entity.permits?.length > 0 && (
        <p className="ntw-permit">
          <MapPin size={13} aria-hidden="true" /> Dig permit {entity.permits.map((p) => `${p.id} (${p.holder}, ${p.km} km)`).join(" · ")}
        </p>
      )}
      {entity.incidents?.filter((i) => i.missionId).slice(0, 2).map((i) => (
        <button key={i.id} type="button" className="ntw-mission" onClick={() => onOpenWorkflow(i.missionId)}>
          <span className="ntw-dot is-live" aria-hidden="true" /> {i.runbook ?? "Runbook"} · {i.missionId} <ExternalLink size={11} aria-hidden="true" />
        </button>
      ))}
      {!isCell && (
        <div className="ntw-sim">
          {broken ? (
            <button type="button" className="ntw-btn is-ok" disabled={busy} onClick={() => onRestore(entity.id)}>
              <RotateCcw size={13} aria-hidden="true" /> Restore (repair done)
            </button>
          ) : (
            faults.map(([kind, f]) => (
              <button
                key={kind}
                type="button"
                className="ntw-btn is-fault"
                disabled={busy}
                onClick={() => onSimulate({ kind, target: entity.type === "closure" ? `closure:${entity.id}` : entity.id, at: kind === "water" ? null : isSegment ? Number(at ?? round(entity.closures?.[0]?.km ?? 1.5, 2)) : null })}
              >
                <f.icon size={13} aria-hidden="true" /> {f.label}
              </button>
            ))
          )}
          {isSegment && !broken && faults.length > 0 && (
            <label className="ntw-at">
              at
              <input type="number" min="0.1" step="0.1" max={entity.closures?.length ? undefined : 100} value={at ?? ""} placeholder={String(round(entity.closures?.[0]?.km ?? 1.5, 2))} onChange={(e) => setAt(e.target.value)} />
              km
            </label>
          )}
        </div>
      )}
      {ai && <Analysis result={analysis} busy={thinking} onRun={run} onAsk={() => onAsk(entity)} />}
    </section>
  );
}

function Impact({ net }) {
  const i = net.impact;
  const cellsOff = (i.cells?.down ?? 0) + (i.cells?.battery ?? 0);
  if (!i.down && !i.rerouted && !cellsOff && !i.homesAffected) return null;
  return (
    <section className="ntw-card ntw-impact">
      <h3>
        <Radar size={15} aria-hidden="true" /> Impact now
      </h3>
      <div className="ntw-impact-figs">
        <span className="is-bad">
          <b>{i.down}</b>
          <small>circuits down</small>
        </span>
        <span className="is-warn">
          <b>{i.rerouted}</b>
          <small>on diverse route</small>
        </span>
        <span className="is-gold">
          <b>{qar(i.creditsAtRiskQar)}</b>
          <small>credits at risk</small>
        </span>
        <span className={i.cells?.down ? "is-bad" : "is-warn"}>
          <b>{i.cells?.down ?? 0}</b>
          <small>5G sites off air{i.cells?.battery ? ` · ${i.cells.battery} on batteries` : ""}</small>
        </span>
        <span className={i.homesAffected ? "is-bad" : "is-ok"}>
          <b>{count(i.homesAffected ?? 0)}</b>
          <small>homes without fibre</small>
        </span>
      </div>
      <ul className="ntw-clients">
        {i.clients.slice(0, 8).map((c) => (
          <li key={c.client} className={c.critical ? "is-critical" : undefined}>
            <b>{c.client}</b>
            <small>
              {c.down ? `${c.down} down` : ""}
              {c.down && c.rerouted ? " · " : ""}
              {c.rerouted ? `${c.rerouted} rerouted` : ""}
            </small>
          </li>
        ))}
      </ul>
    </section>
  );
}

// ---------------- the page ----------------

/** QNBN Live Operations: the national fibre and 5G network across Qatar, live in 3D; faults simulated, their impact and the agents' response. */
export default function NetworkTwin({ onOpenWorkflow, onAskOrchestrator, onOpenDecision, onIndustryTour = null }) {
  const [net, setNet] = useState(null);
  const [error, setError] = useState(null);
  const [selected, setSelected] = useState(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState(null);
  // The Decision Room's sessions, by the incident they are about (a major cut convenes the room by itself).
  const [decisions, setDecisions] = useState({});
  const loadDecisions = useCallback(
    () =>
      api.decisions().then(
        (d) => setDecisions(Object.fromEntries((d.sessions ?? []).filter((s) => s.twinId).map((s) => [s.twinId, s]))),
        () => {},
      ),
    [],
  );
  useEffect(() => {
    loadDecisions();
  }, [loadDecisions]);
  useLive("agentic.updated", useCallback((e) => e?.part === "decisions" && loadDecisions(), [loadDecisions]));
  // What an administrator has the page show (Admin › Displays); people's own style and layers are remembered from there.
  const display = useDisplay("display.network", NETWORK_DISPLAY);
  const mapStyles = MAP_STYLES.map(([id]) => id).filter((id) => display.styles.includes(id));
  const noMap = !mapStyles.length;
  const [style, setStyle] = useRemembered("liveops.style", { start: mapStyles.includes(display.style) ? display.style : (mapStyles[0] ?? NETWORK_DISPLAY.style), code: NETWORK_DISPLAY.style, valid: (s) => mapStyles.includes(s) });
  const [layersOn, setLayersOn] = useRemembered("liveops.layers", {
    start: layersOf(display.layersOn),
    code: layersOf(NETWORK_DISPLAY.layersOn),
    read: (raw) => ({ ...layersOf(display.layersOn), ...JSON.parse(raw) }),
    write: JSON.stringify,
    remember: display.layerSwitches,
  });
  const shownLayers = Object.fromEntries(LAYER_IDS.map((id) => [id, display.layers.includes(id) && Boolean(layersOn[id])]));
  const [schematic, setSchematic] = useState(display.style === "schematic");
  useOnStart(display.style, () => setSchematic(display.style === "schematic"));
  const panels = new Set(display.panels);
  const presets = PRESETS.filter((p) => display.faults.includes(`${p.kind}:${p.target}`));
  const mapBox = useRef(null);

  const load = useCallback(() => api.network().then(setNet, (e) => setError(e.message)), []);
  useEffect(() => {
    load();
  }, [load]);
  useLive("network.updated", useCallback(() => load(), [load]));
  useLive(
    "network.tick",
    useCallback((event) => setNet((n) => (n ? { ...n, live: event.live } : n)), []),
  );

  const mapState = useAzureMap(mapBox, net, { onPick: setSelected, style, enabled: !schematic && !noMap && Boolean(net?.maps?.ready), layersOn: shownLayers, labels: display.labels, animation: display.animation, startView: display.startView });
  useSelection(mapState, selected);
  const useSchematic = schematic || noMap || !net?.maps?.ready || Boolean(mapState.error);
  // Another page or the Ask panel hands over what to look at (a map in an answer): select it, then fly there. Read once
  // when the page opens, and told while it is open (focusLiveOps in ./focus.js).
  const focus = useRef(sessionStorage.getItem(LIVEOPS_FOCUS));
  const [focusTick, setFocusTick] = useState(0);
  useEffect(() => {
    const take = (id) => {
      sessionStorage.removeItem(LIVEOPS_FOCUS);
      focus.current = id;
      if (id && id !== "network") setSelected(id);
      setFocusTick((n) => n + 1);
    };
    take(focus.current);
    const told = (e) => take(e.detail);
    window.addEventListener(LIVEOPS_EVENT, told);
    return () => window.removeEventListener(LIVEOPS_EVENT, told);
  }, []);
  useEffect(() => {
    const id = focus.current;
    const map = mapState.map.current;
    if (!id || !net || !mapState.ready || !map) return;
    focus.current = null;
    const where = placeOf(net, id);
    if (where) map.setCamera({ ...where, pitch: 58, bearing: -18, type: "fly", duration: 2400 });
  }, [net, mapState.ready, mapState.map, focusTick]);

  const act = async (fn, after) => {
    setBusy(true);
    setNotice(null);
    try {
      const result = await fn();
      after?.(result);
      await load();
    } catch (e) {
      setNotice({ tone: "bad", text: e.message });
    } finally {
      setBusy(false);
    }
  };
  const simulate = (fault) =>
    act(
      () => api.networkSimulate(fault),
      (incident) => {
        setSelected(fault.kind === "power" ? `site:${fault.target}` : fault.kind === "water" ? `closure:${incident.target}` : `segment:${fault.target}`);
        setNotice({ tone: incident.missionId ? "ok" : "warn", text: `${incident.title}. ${incident.runbookStatus ?? "The alarm was raised."}`, missionId: incident.missionId });
        if (fault.kind !== "power" && mapState.map.current) mapState.map.current.setCamera({ center: [incident.lon, incident.lat], zoom: 12.2, pitch: 60, bearing: -20, type: "fly", duration: 2200 });
      },
    );
  const restore = (target) => act(() => api.networkRestore(target), () => setNotice({ tone: "ok", text: `${target} restored: circuits back on their primary path.` }));
  const reset = () => act(() => api.networkReset(), () => setSelected(null));
  const ask = (entity) => {
    const token = ["segment", "site", "closure", "cell"].includes(entity.type) ? `${entity.type}:${entity.id}` : `circuit:${entity.id}`;
    const label = entity.type === "site" ? entity.name : entity.id;
    const broken = entity.status && !["ok", "up"].includes(entity.status);
    sessionStorage.setItem("orc.prefill", JSON.stringify({ label, mention: { type: "entity", id: token, label }, text: broken ? `@${label} is ${STATUS_TEXT[entity.status]?.toLowerCase() ?? entity.status}. Get it fixed: dispatch the field team and partners, tell every affected client, and keep me posted.` : `What is the risk to @${label} this week, and what should we do about it?` }));
    sessionStorage.removeItem("orc.thread");
    onAskOrchestrator?.();
  };

  if (error) return <div className="ntw-loading">{error}</div>;
  if (!net) return <div className="ntw-loading">Loading Live Operations…</div>;
  return (
    // The twin speaks telecom already: the edition's vocabulary engine leaves it alone (data-raw).
    <div className="ntw" data-raw="">
      <div className="ntw-stage">
        {!useSchematic && <div ref={mapBox} className="ntw-map" />}
        {useSchematic && (
          <div className="ntw-map is-schematic">
            <Schematic net={net} selected={selected} onPick={setSelected} />
          </div>
        )}
        <div className="ntw-top">
          <div className="ntw-title">
            <Radar size={18} aria-hidden="true" />
            <span>
              <b>QNBN Live Operations</b>
              <small>
                All of Qatar · live {time(net.live?.at)} {mapState.ready && !useSchematic ? "· Azure Maps 3D" : "· schematic"}
              </small>
            </span>
          </div>
          {display.kpis.length > 0 && <Kpis net={net} shown={display.kpis} />}
        </div>
        {(mapState.error || !net.maps?.ready) && !schematic && !noMap && (
          <p className="ntw-banner">
            <CircleAlert size={14} aria-hidden="true" /> {mapState.error ?? "Azure Maps is not configured here (AZURE_MAPS_CLIENT_ID)"}: showing the schematic.
          </p>
        )}
        {!net.enabled && (
          <p className="ntw-banner">
            <CircleAlert size={14} aria-hidden="true" /> Live Operations runs in the Telecommunications edition: switch to it to simulate faults.
          </p>
        )}
        {(presets.length > 0 || panels.has("incidents")) && (
          <div className="ntw-left">
            {presets.length > 0 && <Simulate net={net} presets={presets} onSimulate={simulate} busy={busy || !net.enabled} onReset={reset} />}
            {panels.has("incidents") && <Incidents net={net} onPick={setSelected} onOpenWorkflow={onOpenWorkflow} onRestore={restore} busy={busy} decisions={decisions} onOpenDecision={onOpenDecision} canSimulate={presets.length > 0} />}
          </div>
        )}
        <div className="ntw-right">
          {notice && (
            <div className={`ntw-notice is-${notice.tone}`} role="status">
              <span>{notice.text}</span>
              {notice.missionId && (
                <button type="button" className="ntw-link" onClick={() => onOpenWorkflow(notice.missionId)}>
                  Watch {notice.missionId} <ExternalLink size={11} aria-hidden="true" />
                </button>
              )}
              <button type="button" className="ntw-close" onClick={() => setNotice(null)} aria-label="Dismiss">
                <X size={13} aria-hidden="true" />
              </button>
            </div>
          )}
          {selected && panels.has("details") && <Details entityId={selected} net={net} onClose={() => setSelected(null)} onSimulate={simulate} onRestore={restore} onAsk={ask} onOpenWorkflow={onOpenWorkflow} busy={busy || !net.enabled} faultButtons={display.faultButtons} ai={display.analysis} />}
          {panels.has("impact") && <Impact net={net} />}
        </div>
        <div className="ntw-dock">
          <div className="ntw-dock-row">
            {!useSchematic && mapState.ready && display.views.length > 0 && (
              <div className="ntw-chips" role="group" aria-label="Fly to">
                <LocateFixed size={13} aria-hidden="true" />
                {VIEWS.filter(([id]) => display.views.includes(id)).map(([id, label, view]) => (
                  <button key={id} type="button" onClick={() => mapState.fly(view)}>
                    {label}
                  </button>
                ))}
              </div>
            )}
            {display.styles.length > 1 && (
              <div className="ntw-chips" role="group" aria-label="Map style">
                <Satellite size={13} aria-hidden="true" />
                {MAP_STYLES.filter(([id]) => mapStyles.includes(id)).map(([id, label]) => (
                  <button key={id} type="button" aria-pressed={!useSchematic && style === id} disabled={!net.maps?.ready || Boolean(mapState.error)} onClick={() => (setSchematic(false), setStyle(id))}>
                    {label}
                  </button>
                ))}
                {display.styles.includes("schematic") && (
                  <button type="button" aria-pressed={useSchematic} onClick={() => setSchematic((v) => !v)}>
                    Schematic
                  </button>
                )}
              </div>
            )}
            {onIndustryTour && display.industryTour && (
              <div className="ntw-chips" role="group" aria-label="Industry tour">
                <Route size={13} aria-hidden="true" />
                <button type="button" onClick={onIndustryTour} title="Fly through every industry edition's live map in turn (no edition switch), for the big screen">
                  <Play size={11} aria-hidden="true" /> Industry tour
                </button>
              </div>
            )}
          </div>
          {!useSchematic && mapState.ready && display.layerSwitches && display.layers.length > 0 && (
            <div className="ntw-chips" role="group" aria-label="Layers">
              <Layers size={13} aria-hidden="true" />
              {LAYER_TOGGLES.filter(([id]) => display.layers.includes(id)).map(([id, label, Icon]) => (
                <button key={id} type="button" aria-pressed={layersOn[id]} onClick={() => setLayersOn((v) => ({ ...v, [id]: !v[id] }))}>
                  <Icon size={12} aria-hidden="true" /> {label}
                  {id === "city" && mapState.city === "loading" && <LoaderCircle size={11} className="spin" aria-hidden="true" />}
                </button>
              ))}
            </div>
          )}
        </div>
        {panels.has("legend") && (
          <div className="ntw-legend" aria-label="Legend">
            {[
              ["Trunk", TIER_COLOR.trunk],
              ["Long-haul", TIER_COLOR["long-haul"]],
              ["Metro", TIER_COLOR.metro],
              ["Access", TIER_COLOR.access],
              ["Subsea", SUBSEA],
              ["Cut", STATUS_COLOR.cut],
              ["Reroute", REROUTE],
            ].map(([label, color]) => (
              <span key={label}>
                <i style={{ background: color }} /> {label}
              </span>
            ))}
            {display.layers.includes("cells") && (
              <span>
                <i className="is-dot" style={{ background: CELL_COLOR.up }} /> 5G site
              </span>
            )}
            {display.layers.includes("coverage") && (
              <span>
                <i className="is-ramp" /> Fibre take-up
              </span>
            )}
            {mapState.city === "ready" && <span className="ntw-credit">3D city © OpenStreetMap</span>}
          </div>
        )}
      </div>
    </div>
  );
}
