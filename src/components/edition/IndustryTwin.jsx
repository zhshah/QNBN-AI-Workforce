import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import * as atlas from "azure-maps-control";
import "azure-maps-control/dist/atlas.min.css";
import { Activity, Bot, Box, CircleAlert, CircleCheck, ExternalLink, Hourglass, LocateFixed, MapPin, Navigation, Play, Radar, Route, Satellite, Siren, Sparkles, Square, Truck, UserCheck, X } from "lucide-react";
import { api } from "../../api.js";
import { INDUSTRY_MAP_DISPLAY } from "../displays/defaults.js";
import { useDisplay, useOnStart, useRemembered } from "../displays/useDisplay.js";
import { circle, clockOf, icons, measure, moverAt, QATAR, RESPONDER, routeColor, STATUS_COLOR, tripAt, vehicleOf, VEHICLE_COLOR, VEHICLE_LABEL } from "./industry-map.js";
import { createModelLayer, modelOf } from "./mapModels.js";
import "../network/network.css";
import "./industry-twin.css";

// Live Operations for an edition built on the edition kit: its whole value chain on Azure Maps (satellite Qatar, in 3D),
// with what moves along it and the live operation on it (server/edition-map.js). A site turns red or amber while an alarm
// is active on its record; a responder drives (or flies) out from the nearest depot when the agent sends someone; the site
// shows green once the alarm cleared. The tour flies through every industry's map in turn, for the booth's big screen.

const MAP_STYLES = [
  ["satellite", "Satellite"],
  ["satellite_road_labels", "Hybrid"],
  ["night", "Night"],
  ["grayscale_dark", "Dark"],
];
// Light pillars: [height m, radius m over all of Qatar, over a town, close in].
const BEAM = [2400, 620, 170, 34];
const HOT_BEAM = [3400, 700, 190, 38];
// What the map draws for each of Admin › Displays' layers (the sites and their alarms are always drawn).
const LAYER_PARTS = {
  zones: ["zoneFill", "zoneLine"],
  routes: ["routeGlow", "routes", "routesDash"],
  flow: ["flow"],
  vehicles: ["moverAlarm", "movers"],
  responders: ["trips", "responderGlow", "responders"],
  beams: ["beamsWide", "beamsMid", "beamsSlim"],
  labels: ["labelsMajor", "labelsMinor"],
};
const SEVERITY_TONE = { critical: "is-bad", major: "is-warn", minor: "is-info", warning: "is-muted" };
const STATE_TONE = { new: "is-bad", acknowledged: "is-info", in_progress: "is-info", awaiting_approval: "is-warn" };
const TRIP_TEXT = { preparing: "getting ready", en_route: "on the way", on_site: "on site", returning: "on the way back" };
const FEED_ICON = { raised: Siren, taken: UserCheck, action: Bot, approval: Hourglass, approved: CircleCheck, cleared: CircleCheck };
// The site kinds whose 3D digital twin an edition has (Live Operations › 3D twin): the platform, the hospital, an ATM.
const TWIN_KINDS = { oilgas: ["platform"], healthcare: ["hospital"], banking: ["atm", "recycler"] };
const satellite = (style) => style.startsWith("satellite");
const byZoom = (stops) => ["interpolate", ["linear"], ["zoom"], ...stops.flat()];
// One value or another by a feature's property, growing with the zoom (zoom must lead the expression in MapLibre).
const byZoomIf = (cond, stops) => ["interpolate", ["linear"], ["zoom"], ...stops.flatMap(([z, yes, no]) => [z, ["case", cond, yes, no]])];
const zoomed = (prop, stops) => ["interpolate", ["linear"], ["zoom"], ...stops.flatMap(([z, f]) => [z, ["*", ["get", prop], f]])];
const count = (n) => Math.round(n ?? 0).toLocaleString("en-US");
const siteColor = (site, kinds, status) => (status?.state === "alarm" ? STATUS_COLOR[status.severity] : status?.state === "restored" ? STATUS_COLOR.restored : (kinds[site.kind]?.color ?? "#ffffff"));

// ---------------- the map: Azure Maps, keyless ----------------

function useIndustryMap(container, data, { style, enabled, onPick, shown = INDUSTRY_MAP_DISPLAY.layers }) {
  const [state, setState] = useState({ ready: false, error: null });
  const mapRef = useRef(null);
  const sources = useRef({});
  const layers = useRef({});
  const dataRef = useRef(data);
  dataRef.current = data;
  const pickRef = useRef(onPick);
  pickRef.current = onPick;
  const shownRef = useRef(shown);
  shownRef.current = shown;
  // The routes and responders' paths, measured once, and the server's clock (alarms and trips run on it).
  const measured = useRef({ routes: new Map(), trips: new Map() });
  // The real 3D models on the map (platforms, carriers, ATMs, hospitals): their own WebGL layer (./mapModels.js).
  const models = useRef(null);
  const clientId = data?.maps?.clientId;
  const active = Boolean(enabled && clientId && !state.error);

  useEffect(() => {
    if (!active || !container.current) return undefined;
    let map;
    let frame = 0;
    let disposed = false;
    try {
      map = new atlas.Map(container.current, {
        center: [51.25, 25.35],
        zoom: 7.6,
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
          clientId,
          getToken: (resolve, reject) => {
            api.mapsToken().then((t) => resolve(t.token), reject);
          },
        },
      });
    } catch (error) {
      setState({ ready: false, error: error.message });
      return undefined;
    }
    mapRef.current = map;
    const sprites = icons();
    const addIcons = () => {
      try {
        return Promise.all(sprites.filter(([id]) => !map.imageSprite.hasImage(id)).map(([id, svg]) => map.imageSprite.add(id, svg).catch(() => {})));
      } catch {
        return Promise.resolve();
      }
    };
    map.events.add("error", (e) => {
      const message = e?.error?.message ?? "";
      if (/401|403|token|auth/i.test(message)) setState((s) => ({ ...s, error: `Azure Maps refused the sign-in: ${message}` }));
    });
    // A new map style drops the vehicles' icons: drawn again.
    map.events.add("styledata", () => {
      if (!disposed && map.imageSprite) addIcons();
    });
    map.events.add("ready", async () => {
      // The vehicles' icons first (never waiting long: the map draws without them rather than not at all).
      await Promise.race([addIcons(), new Promise((resolve) => setTimeout(resolve, 4000))]);
      if (disposed) return;
      const S = sources.current;
      const L = layers.current;
      for (const id of ["tint", "zones", "routes", "flow", "trips", "beams", "sites", "ripples", "movers", "responders"]) {
        S[id] = new atlas.source.DataSource(`it-${id}`);
        map.sources.add(S[id]);
      }
      S.tint.add(new atlas.data.Polygon([[[49.6, 23.6], [53.6, 23.6], [53.6, 27.4], [49.6, 27.4], [49.6, 23.6]]]));
      L.tint = new atlas.layer.PolygonLayer(S.tint, "it-tint", { fillColor: "rgba(3, 9, 22, 0.42)", visible: satellite(style) });
      L.zoneFill = new atlas.layer.PolygonLayer(S.zones, "it-zone-fill", { fillColor: ["get", "c"], fillOpacity: 0.13 });
      L.zoneLine = new atlas.layer.LineLayer(S.zones, "it-zone-line", { strokeColor: ["get", "c"], strokeWidth: 1.4, strokeDashArray: [3, 2], strokeOpacity: 0.75 });
      L.routeGlow = new atlas.layer.LineLayer(S.routes, "it-route-glow", { strokeColor: ["get", "c"], strokeWidth: byZoom([[7, 5], [11, 9], [15, 16]]), blur: byZoom([[7, 3], [14, 8]]), strokeOpacity: 0.32 });
      L.routes = new atlas.layer.LineLayer(S.routes, "it-routes", { strokeColor: ["get", "c"], strokeWidth: byZoom([[7, 1.6], [11, 2.6], [15, 4]]), lineCap: "round", lineJoin: "round", filter: ["==", ["get", "where"], "land"] });
      L.routesDash = new atlas.layer.LineLayer(S.routes, "it-routes-dash", { strokeColor: ["get", "c"], strokeWidth: byZoom([[7, 1.4], [11, 2.2], [15, 3.4]]), strokeDashArray: [2, 1.6], filter: ["!=", ["get", "where"], "land"] });
      L.flow = new atlas.layer.BubbleLayer(S.flow, "it-flow", { radius: byZoom([[7, 1.5], [11, 2.8], [15, 4.2]]), color: ["get", "c"], strokeColor: "#ffffff", strokeWidth: byZoom([[7, 0.4], [12, 1.1]]), blur: 0.3, opacity: 0.95 });
      L.trips = new atlas.layer.LineLayer(S.trips, "it-trips", { strokeColor: ["get", "c"], strokeWidth: byZoom([[7, 1.6], [12, 3]]), strokeDashArray: [1, 1.5], strokeOpacity: 0.95 });
      L.beamsWide = new atlas.layer.PolygonExtrusionLayer(S.beams, "it-beams-wide", { height: zoomed("h", [[7, 5], [9.8, 2.6]]), base: 0, fillColor: ["get", "c"], fillOpacity: 0.7, filter: ["==", ["get", "wide"], 2], maxZoom: 9.8 });
      L.beamsMid = new atlas.layer.PolygonExtrusionLayer(S.beams, "it-beams-mid", { height: zoomed("h", [[9.8, 0.9], [12.6, 0.32]]), base: 0, fillColor: ["get", "c"], fillOpacity: 0.72, filter: ["==", ["get", "wide"], 1], minZoom: 9.8, maxZoom: 12.6 });
      L.beamsSlim = new atlas.layer.PolygonExtrusionLayer(S.beams, "it-beams-slim", { height: zoomed("h", [[12.6, 0.18], [15, 0.11]]), base: 0, fillColor: ["get", "c"], fillOpacity: 0.78, filter: ["==", ["get", "wide"], 0], minZoom: 12.6 });
      L.halos = new atlas.layer.BubbleLayer(S.sites, "it-halos", { radius: byZoom([[7, 6], [10, 11], [14, 20]]), color: ["get", "c"], strokeWidth: 0, blur: 0.9, opacity: ["case", ["get", "hot"], 0.9, 0.42], filter: ["!", ["get", "model"]] });
      L.sites = new atlas.layer.BubbleLayer(S.sites, "it-sites", {
        radius: byZoomIf(["get", "depot"], [
          [7, 3.4, 2.3],
          [10, 5.4, 3.9],
          [14, 8, 6.4],
        ]),
        color: ["case", ["get", "depot"], "#0b1a30", "#ffffff"],
        strokeColor: ["get", "c"],
        strokeWidth: byZoomIf(["get", "depot"], [
          [7, 2.4, 1.5],
          [12, 3.4, 2.5],
        ]),
      });
      L.ripple1 = new atlas.layer.BubbleLayer(S.ripples, "it-ripple-1", { radius: 12, color: "rgba(0,0,0,0)", strokeColor: ["get", "c"], strokeWidth: 2.4 });
      L.ripple2 = new atlas.layer.BubbleLayer(S.ripples, "it-ripple-2", { radius: 12, color: "rgba(0,0,0,0)", strokeColor: ["get", "c"], strokeWidth: 2.4 });
      L.moverAlarm = new atlas.layer.BubbleLayer(S.movers, "it-mover-alarm", { radius: byZoom([[7, 7], [12, 13]]), color: ["get", "hot"], blur: 0.7, opacity: 0.85, filter: ["!=", ["get", "hot"], ""] });
      L.movers = new atlas.layer.SymbolLayer(S.movers, "it-movers", {
        iconOptions: {
          image: ["get", "icon"],
          rotation: ["get", "heading"],
          rotationAlignment: "map",
          size: byZoomIf(["==", ["get", "v"], "plane"], [
            [7, 0.42, 0.3],
            [10, 0.6, 0.46],
            [14, 0.95, 0.78],
          ]),
          allowOverlap: true,
          ignorePlacement: true,
        },
        textOptions: { textField: ["step", ["zoom"], "", 9.6, ["get", "label"]], offset: [0, 1.5], size: 10.5, font: ["SegoeUi-SemiBold"], color: ["case", ["!=", ["get", "hot"], ""], "#ffd2d9", "#eef6ff"], haloColor: "rgba(4,10,24,0.92)", haloWidth: 1.6, optional: true },
      });
      L.responderGlow = new atlas.layer.BubbleLayer(S.responders, "it-responder-glow", { radius: byZoom([[7, 7], [12, 12]]), color: ["get", "c"], blur: 0.8, opacity: 0.75 });
      L.responders = new atlas.layer.SymbolLayer(S.responders, "it-responders", {
        iconOptions: { image: ["get", "icon"], rotation: ["get", "heading"], rotationAlignment: "map", size: byZoom([[7, 0.38], [10, 0.55], [14, 0.85]]), allowOverlap: true, ignorePlacement: true },
        textOptions: { textField: ["step", ["zoom"], "", 9.2, ["get", "label"]], offset: [0, 1.6], size: 10.5, font: ["SegoeUi-SemiBold"], color: "#ffe2c9", haloColor: "rgba(40,14,2,0.92)", haloWidth: 1.8, optional: true },
      });
      const label = { textField: ["get", "name"], offset: [0, 1.3], size: 11.5, font: ["SegoeUi-SemiBold"], color: "#eef6ff", haloColor: "rgba(4,10,24,0.92)", haloWidth: 1.8, allowOverlap: false };
      L.labelsMajor = new atlas.layer.SymbolLayer(S.sites, "it-labels-major", { iconOptions: { image: "none" }, textOptions: label, filter: ["any", ["get", "major"], ["get", "depot"]], minZoom: 8.4 });
      L.labelsMinor = new atlas.layer.SymbolLayer(S.sites, "it-labels-minor", { iconOptions: { image: "none" }, textOptions: { ...label, size: 10.5, color: "#c9dcf2" }, filter: ["all", ["!", ["get", "major"]], ["!", ["get", "depot"]], ["!", ["get", "hot"]]], minZoom: 10.6 });
      L.labelsHot = new atlas.layer.SymbolLayer(S.ripples, "it-labels-hot", { iconOptions: { image: "none" }, textOptions: { textField: ["get", "label"], offset: [0, -2.1], size: 11.5, font: ["SegoeUi-SemiBold"], color: "#ffd2d9", haloColor: "#3a0710", haloWidth: 2, allowOverlap: false }, minZoom: 8.6 });
      map.layers.add([L.tint, L.zoneFill, L.zoneLine, L.routeGlow, L.routes, L.routesDash, L.flow, L.trips, L.beamsWide, L.beamsMid, L.beamsSlim, L.halos, L.sites, L.ripple1, L.ripple2, L.moverAlarm, L.movers, L.responderGlow, L.responders, L.labelsMajor, L.labelsMinor, L.labelsHot]);
      // The 3D models stand under the alarms' ripples, the vehicles and the labels.
      try {
        models.current = createModelLayer(atlas, map);
        map.layers.add(models.current.layer, "it-ripple-1");
      } catch (error) {
        console.warn("[map] 3D models are off:", error.message);
        models.current = null;
      }
      map.controls.add([new atlas.control.ZoomControl({ style: "dark" }), new atlas.control.PitchControl({ style: "dark" }), new atlas.control.CompassControl({ style: "dark" })], { position: "bottom-left" });
      for (const [layer, type] of [
        [L.sites, "site"],
        [L.halos, "site"],
        [L.ripple1, "site"],
        [L.movers, "mover"],
        [L.responders, "trip"],
        [L.responderGlow, "trip"],
      ]) {
        map.events.add("click", layer, (e) => {
          const p = e.shapes?.[0]?.getProperties?.() ?? e.shapes?.[0]?.properties;
          if (p?.id) pickRef.current?.(`${type}:${p.id}`);
        });
        map.events.add("mouseenter", layer, () => (map.getCanvasContainer().style.cursor = "pointer"));
        map.events.add("mouseleave", layer, () => (map.getCanvasContainer().style.cursor = ""));
      }
      setState({ ready: true, error: null });

      // Live: everything that moves along its route, the responders, product flowing, alarms rippling.
      let last = 0;
      const tick = (t) => {
        frame = requestAnimationFrame(tick);
        if (t - last < 70) return;
        last = t;
        const d = dataRef.current;
        if (!d?.sites) return;
        const now = Date.now() + (d.offset ?? 0);
        const M = measured.current;
        const on = shownRef.current;
        const named = on.includes("labels");
        const movers = [];
        for (const m of on.includes("vehicles") ? d.movers : []) {
          const route = M.routes.get(m.route);
          if (!route) continue;
          const p = moverAt(m, route.m, now);
          const v = vehicleOf(m.kind);
          const hot = d.moverStatus?.[m.id];
          movers.push(new atlas.data.Feature(new atlas.data.Point(p.at), { id: m.id, icon: `v-${v}`, v, heading: p.heading, label: named ? m.label : "", hot: hot ? STATUS_COLOR[hot.severity] : "" }));
        }
        S.movers?.setShapes(movers);
        const responders = [];
        for (const trip of on.includes("responders") ? (d.trips ?? []) : []) {
          const path = M.trips.get(trip.id);
          if (!path) continue;
          const p = tripAt(trip, path, now);
          const back = trip.state === "returning";
          const v = trip.vehicle === "helicopter" ? "heli" : "van";
          responders.push(new atlas.data.Feature(new atlas.data.Point(p.at), { id: trip.id, icon: `${back ? "back" : "out"}-${v}`, heading: p.heading, c: back ? RESPONDER.back : RESPONDER.out, label: !named ? "" : back ? `↩ ${trip.depotName}` : `→ ${trip.siteName}` }));
        }
        S.responders?.setShapes(responders);
        const pulses = [];
        for (const r of on.includes("flow") ? d.routes : []) {
          if (!r.flow) continue;
          const route = M.routes.get(r.id);
          if (!route) continue;
          const km = route.m.total * 111;
          const period = Math.max(6_000, km * 900);
          const n = km > 60 ? 4 : km > 15 ? 3 : 2;
          for (let k = 0; k < n; k++) pulses.push(new atlas.data.Feature(new atlas.data.Point(moverAt({ minutes: period / 60_000, offset: k / n, back: false }, route.m, now).at), { c: route.c }));
        }
        S.flow?.setShapes(pulses);
        const zoom = map.getCamera().zoom;
        const scale = Math.max(0.6, Math.min(1.6, (zoom - 6) / 4));
        const phase = (t % 1800) / 1800;
        L.ripple1?.setOptions({ radius: (9 + 40 * phase) * scale, strokeOpacity: 1 - phase });
        L.ripple2?.setOptions({ radius: (9 + 40 * ((phase + 0.5) % 1)) * scale, strokeOpacity: 1 - ((phase + 0.5) % 1) });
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
      for (const source of Object.values(sources.current)) source.dispose();
      mapRef.current = null;
      models.current = null;
      sources.current = {};
      layers.current = {};
      setState((s) => ({ ...s, ready: false }));
    };
    // The map is built once; the edition's data, its live state and the style are applied below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [container, active]);

  // The edition's map as drawn: routes, areas, and the paths measured (a new edition in the tour replaces it all).
  useEffect(() => {
    const S = sources.current;
    if (!state.ready || !data?.routes || !S.routes) return;
    const routes = new Map();
    S.routes.setShapes(
      data.routes.map((r) => {
        const c = routeColor(r.kind);
        routes.set(r.id, { m: measure(r.path), c });
        return new atlas.data.Feature(new atlas.data.LineString(r.path), { id: r.id, name: r.name, where: r.where, c });
      }),
    );
    measured.current.routes = routes;
    S.zones.setShapes((data.zones ?? []).map((z) => new atlas.data.Feature(new atlas.data.Polygon([z.ring]), { id: z.id, name: z.name, c: z.color })));
    models.current?.setSites(data.sites, data.id);
  }, [state.ready, data?.id, data?.routes]);

  // Live: the sites' colours, the alarms rippling, the responders' paths.
  const live = data ? JSON.stringify([data.id, data.status, data.trips?.map((t) => `${t.id}:${t.state}`)]) : "";
  const modelsOn = shown.includes("models");
  useEffect(() => {
    const S = sources.current;
    const d = dataRef.current;
    if (!state.ready || !d?.sites || !S.sites) return;
    const status = d.status ?? {};
    // A site drawn as a 3D model keeps a small dot to click, without a pillar of light or a halo.
    const modelled = (x) => Boolean(modelsOn && models.current && modelOf(d.id, x.kind));
    S.sites.setShapes(
      d.sites.map((x) => {
        const st = status[x.id];
        return new atlas.data.Feature(new atlas.data.Point([x.lon, x.lat]), { id: x.id, name: x.name, kind: x.kind, depot: x.depot, major: Boolean(d.kinds[x.kind]?.beam), hot: st?.state === "alarm", model: modelled(x), c: siteColor(x, d.kinds, st) });
      }),
    );
    S.beams.setShapes(
      d.sites.flatMap((x) => {
        const st = status[x.id];
        const hot = st?.state === "alarm" && (st.severity === "critical" || st.severity === "major");
        if (modelled(x) || (!hot && !d.kinds[x.kind]?.beam)) return [];
        const [h, ...radii] = hot ? HOT_BEAM : BEAM;
        return radii.map((r, i) => new atlas.data.Feature(new atlas.data.Polygon(circle(x.lat, x.lon, r)), { h, c: siteColor(x, d.kinds, st), wide: 2 - i }));
      }),
    );
    models.current?.setStatus(status);
    S.ripples.setShapes(
      d.sites
        .filter((x) => status[x.id]?.state === "alarm" && status[x.id].severity !== "warning")
        .map((x) => new atlas.data.Feature(new atlas.data.Point([x.lon, x.lat]), { id: x.id, c: STATUS_COLOR[status[x.id].severity], label: `${x.name} · ${status[x.id].stateLabel}` })),
    );
    const trips = new Map();
    S.trips.setShapes(
      (d.trips ?? []).map((t) => {
        trips.set(t.id, measure(t.path));
        return new atlas.data.Feature(new atlas.data.LineString(t.path), { id: t.id, c: t.state === "returning" ? RESPONDER.back : RESPONDER.out });
      }),
    );
    measured.current.trips = trips;
  }, [state.ready, live, modelsOn]);

  // What the map shows (Admin › Displays): every other layer drawn or not.
  const shownKey = shown.join(",");
  useEffect(() => {
    const L = layers.current;
    if (!state.ready) return;
    for (const [id, names] of Object.entries(LAYER_PARTS)) for (const name of names) L[name]?.setOptions({ visible: shown.includes(id) });
    try {
      models.current?.layer.setOptions({ visible: shown.includes("models") });
    } catch {
      // the models' layer is not on this map
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.ready, shownKey]);

  // Style: the dark tint goes with the satellite views.
  useEffect(() => {
    const map = mapRef.current;
    if (!state.ready || !map) return;
    try {
      map.setStyle({ style });
      layers.current.tint?.setOptions({ visible: satellite(style) });
    } catch {
      // not ready yet
    }
  }, [state.ready, style]);

  const fly = useCallback((view, duration = 2400) => {
    const map = mapRef.current;
    if (!map) return;
    if (!view) map.setCamera({ bounds: QATAR, padding: { top: 80, bottom: 110, left: 300, right: 360 }, type: "fly", duration });
    else map.setCamera({ center: view.center, zoom: view.zoom, pitch: view.pitch ?? 45, bearing: view.bearing ?? 0, type: "fly", duration });
  }, []);

  return { ...state, map: mapRef, fly };
}

// ---------------- the schematic: the same map without Azure Maps ----------------

/** The schematic's frame: the edition's own places and routes with a margin, never a sliver. */
function frameOf(data) {
  const points = [...data.sites.map((s) => [s.lon, s.lat]), ...data.routes.flatMap((r) => r.path)];
  if (!points.length) return QATAR;
  let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const [x, y] of points) [x0, y0, x1, y1] = [Math.min(x0, x), Math.min(y0, y), Math.max(x1, x), Math.max(y1, y)];
  const pad = Math.max(x1 - x0, y1 - y0, 0.08) * 0.08;
  [x0, y0, x1, y1] = [x0 - pad, y0 - pad, x1 + pad, y1 + pad];
  const [w, h] = [x1 - x0, y1 - y0];
  if (h < w * 0.45) [y0, y1] = [y0 - (w * 0.45 - h) / 2, y1 + (w * 0.45 - h) / 2];
  if (w < h * 0.45) [x0, x1] = [x0 - (h * 0.45 - w) / 2, x1 + (h * 0.45 - w) / 2];
  return [x0, y0, x1, y1];
}

function Schematic({ data, selected, onPick, shown = INDUSTRY_MAP_DISPLAY.layers }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  const box = useMemo(() => frameOf(data), [data.id, data.sites, data.routes]); // eslint-disable-line react-hooks/exhaustive-deps
  const W = 1000;
  const H = Math.round((W * (box[3] - box[1])) / ((box[2] - box[0]) * Math.cos((((box[1] + box[3]) / 2) * Math.PI) / 180)));
  const x = (lon) => Math.round(((lon - box[0]) / (box[2] - box[0])) * W * 10) / 10;
  const y = (lat) => Math.round((H - ((lat - box[1]) / (box[3] - box[1])) * H) * 10) / 10;
  const line = (path) => path.map(([lon, lat]) => `${x(lon)},${y(lat)}`).join(" ");
  const routes = useMemo(() => new Map(data.routes.map((r) => [r.id, measure(r.path)])), [data.routes]);
  const t = now + (data.offset ?? 0);
  return (
    <svg className="itw-schematic" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="xMidYMid meet" role="img" aria-label={`${data.organisation}: the live map, drawn without Azure Maps`}>
      {(data.land ?? []).map((ring, i) => (
        <polygon key={i} className="itw-land" points={line(ring)} />
      ))}
      {shown.includes("zones") &&
        (data.zones ?? []).map((z) => (
          <polygon key={z.id} points={line(z.ring)} fill={z.color} fillOpacity="0.1" stroke={z.color} strokeDasharray="4 3" />
        ))}
      {shown.includes("routes") &&
        data.routes.map((r) => (
          <polyline key={r.id} points={line(r.path)} fill="none" stroke={routeColor(r.kind)} strokeWidth="2.4" strokeDasharray={r.where === "land" ? undefined : "6 5"} opacity="0.85" />
        ))}
      {shown.includes("responders") &&
        (data.trips ?? []).map((tr) => (
          <polyline key={tr.id} points={line(tr.path)} fill="none" stroke={tr.state === "returning" ? RESPONDER.back : RESPONDER.out} strokeWidth="2" strokeDasharray="3 4" />
        ))}
      {data.sites.map((s) => {
        const st = data.status?.[s.id];
        const c = siteColor(s, data.kinds, st);
        return (
          <g key={s.id} className={`itw-sch-site${selected === `site:${s.id}` ? " is-selected" : ""}`} transform={`translate(${x(s.lon)} ${y(s.lat)})`} onClick={() => onPick(`site:${s.id}`)}>
            {st?.state === "alarm" && <circle r="15" fill={c} opacity="0.28" className="itw-sch-pulse" />}
            <circle r={s.depot ? 7 : 5} fill={s.depot ? "#0b1a30" : "#ffffff"} stroke={c} strokeWidth="2.5" />
            <title>{s.name}</title>
          </g>
        );
      })}
      {shown.includes("vehicles") &&
        data.movers.map((m) => {
          const r = routes.get(m.route);
          if (!r) return null;
          const p = moverAt(m, r, t);
          return <circle key={m.id} cx={x(p.at[0])} cy={y(p.at[1])} r="3.6" fill={VEHICLE_COLOR[vehicleOf(m.kind)]} stroke="#05101f" />;
        })}
      {shown.includes("responders") &&
        (data.trips ?? []).map((tr) => {
          const p = tripAt(tr, measure(tr.path), t);
          return <circle key={`${tr.id}-v`} cx={x(p.at[0])} cy={y(p.at[1])} r="5" fill={tr.state === "returning" ? RESPONDER.back : RESPONDER.out} stroke="#ffffff" strokeWidth="1.5" />;
        })}
    </svg>
  );
}

// ---------------- panels ----------------

function Kpis({ data, shown }) {
  const c = data.counts;
  const out = c.enRoute + c.onSite;
  const items = [
    ["sites", "Sites live", count(c.sites), MapPin],
    ["active", "Active alarms", count(c.active), Siren, c.critical ? "bad" : c.active ? "warn" : "ok"],
    ["alarmed", "On the map now", count(c.alarmed), Radar, c.alarmed ? "bad" : "ok"],
    ["responders", "Responders out", count(out), Truck, out ? "warn" : "ok"],
    ["moving", "Moving now", count(c.moving), Navigation],
    ["waiting", "Waiting for a person", count(c.waiting), Hourglass, c.waiting ? "warn" : "ok"],
    ["cleared", "Cleared by agents today", `${count(c.clearedToday)} / ${count(c.raisedToday)}`, CircleCheck, "ok"],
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

function Alarms({ data, selected, onPick }) {
  const placed = data.alarms.filter((a) => a.site || a.mover);
  const elsewhere = data.alarms.length - placed.length;
  return (
    <section className="ntw-card itw-alarms">
      <h3>
        <Siren size={15} aria-hidden="true" /> Live alarms {data.alarms.length > 0 && <span className="ntw-count is-bad">{data.alarms.length}</span>}
      </h3>
      {!data.alarms.length && <p className="ntw-muted">Every system is green right now.</p>}
      <ul className="itw-list">
        {placed.slice(0, 9).map((a) => {
          const target = a.site ? `site:${a.site}` : `mover:${a.mover}`;
          return (
            <li key={a.id} className={`is-${a.severity}${selected === target ? " is-selected" : ""}`}>
              <button type="button" onClick={() => onPick(target, true)}>
                <span className={`aur-badge ${SEVERITY_TONE[a.severity]}`}>{a.severityLabel}</span>
                <span className="itw-item">
                  <b>{a.name}</b>
                  <small>{a.title}</small>
                  <small className="itw-now">
                    <span className={`aur-badge ${STATE_TONE[a.state] ?? "is-muted"}`}>{a.stateLabel}</span> {a.stateText}
                  </small>
                </span>
                <time>{a.clock}</time>
              </button>
            </li>
          );
        })}
      </ul>
      {elsewhere > 0 && <p className="ntw-muted itw-foot">{elsewhere} more on accounts, contracts and stock (not on the map).</p>}
    </section>
  );
}

function Responders({ data, selected, onPick }) {
  const trips = data.trips ?? [];
  if (!trips.length) return null;
  return (
    <section className="ntw-card itw-trips">
      <h3>
        <Truck size={15} aria-hidden="true" /> Responders <span className="ntw-count is-warn">{trips.length}</span>
      </h3>
      <ul className="itw-list">
        {trips.map((t) => (
          <li key={t.id} className={`is-trip is-${t.state}${selected === `trip:${t.id}` ? " is-selected" : ""}`}>
            <button type="button" onClick={() => onPick(`trip:${t.id}`, true)}>
              <span className="itw-trip-dot" style={{ background: t.state === "returning" ? RESPONDER.back : RESPONDER.out }} aria-hidden="true" />
              <span className="itw-item">
                <b>{t.state === "returning" ? `${t.siteName} → ${t.depotName}` : `${t.depotName} → ${t.siteName}`}</b>
                <small>
                  {t.vehicle === "helicopter" ? "Crew helicopter" : "Field crew"} · {t.km} km · {TRIP_TEXT[t.state]}
                  {t.state === "en_route" ? `, there at ${clockOf(t.arriveAt)}` : t.state === "preparing" ? `, leaves at ${clockOf(t.departAt)}` : t.state === "returning" ? `, back at ${clockOf(t.arriveAt)}` : ""}
                </small>
              </span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Feed({ data }) {
  return (
    <section className="ntw-card itw-feed">
      <h3>
        <Bot size={15} aria-hidden="true" /> Happening now
      </h3>
      <ol className="itw-feed-list">
        {data.feed.map((e, i) => {
          const Icon = FEED_ICON[e.kind] ?? Activity;
          return (
            <li key={`${e.alarmId}-${e.kind}-${e.at}-${i}`} className={`is-${e.kind} is-${e.severity}`}>
              <time dateTime={e.at}>{e.clock}</time>
              <Icon size={13} aria-hidden="true" />
              <span>{e.text}</span>
            </li>
          );
        })}
        {!data.feed.length && <li className="ntw-muted">Quiet so far today.</li>}
      </ol>
    </section>
  );
}

const value = (v, format) => {
  if (v == null || v === "") return "—";
  if (typeof v === "number") return format === "qar" ? `QAR ${Math.round(v).toLocaleString("en-US")}` : format === "pct" ? `${v}%` : format === "num1" ? v.toFixed(1) : v.toLocaleString("en-US");
  return String(v);
};

/** What is selected on the map: a site (and its record), something moving, or a responder on its way. */
function Details({ data, selected, onClose, onAsk, onOpenRecord, onOpenTwin, onFly, actions = INDUSTRY_MAP_DISPLAY.actions }) {
  const [type, id] = selected.split(/:(.*)/s);
  const site = type === "site" ? data.sites.find((s) => s.id === id) : null;
  const mover = type === "mover" ? data.movers.find((m) => m.id === id) : null;
  const trip = type === "trip" ? (data.trips ?? []).find((t) => t.id === id) : site ? (data.trips ?? []).find((t) => t.site === site.id) : null;
  const status = site ? data.status?.[site.id] : null;
  const alarm = data.alarms.find((a) => (site && a.site === site.id) || (mover && a.mover === mover.id) || (trip && a.id === trip.alarmId)) ?? null;
  const tab = site?.tab ?? mover?.tab ?? null;
  const recordId = site?.record ?? mover?.record ?? null;
  const [record, setRecord] = useState(null);
  useEffect(() => {
    setRecord(null);
    if (!tab || !recordId || !data.active) return undefined;
    let gone = false;
    api.editionRecord(tab, recordId).then(
      (r) => !gone && setRecord(r),
      () => {},
    );
    return () => {
      gone = true;
    };
  }, [tab, recordId, data.active, data.now]);
  if (!site && !mover && !trip) return null;
  const title = site?.name ?? mover?.label ?? (trip ? `${trip.depotName} → ${trip.siteName}` : "");
  const kind = site ? (data.kinds[site.kind]?.label ?? site.kind) : mover ? `${VEHICLE_LABEL[vehicleOf(mover.kind)]?.replace(/s$/, "") ?? mover.kind} · ${data.routes.find((r) => r.id === mover.route)?.name ?? ""}` : "Responder";
  const fields = record ? record.columns.filter(([k]) => k !== "id" && record.row[k] != null && record.row[k] !== "").slice(0, 6) : [];
  return (
    <section className="ntw-card ntw-details itw-details">
      <header>
        <small className="itw-kind">{kind}</small>
        <h3>{title}</h3>
        {site?.detail && <p className="ntw-muted">{site.detail}</p>}
        <button type="button" className="ntw-close" onClick={onClose} aria-label="Close">
          <X size={14} aria-hidden="true" />
        </button>
      </header>
      {status?.state === "restored" && (
        <p className="itw-restored">
          <CircleCheck size={14} aria-hidden="true" /> {status.title}
        </p>
      )}
      {alarm && (
        <div className={`itw-alarm is-${alarm.severity}`}>
          <p>
            <span className={`aur-badge ${SEVERITY_TONE[alarm.severity]}`}>{alarm.severityLabel}</span> <b>{alarm.title}</b>
          </p>
          <p className="ntw-muted">
            {alarm.id} · raised {alarm.clock} by {alarm.source}
          </p>
          <p>
            <span className={`aur-badge ${STATE_TONE[alarm.state] ?? "is-muted"}`}>{alarm.stateLabel}</span> {alarm.stateText}
          </p>
          {alarm.steps.length > 0 && (
            <ol className="itw-steps">
              {alarm.steps.map((s, i) => (
                <li key={i}>
                  <time>{s.clock}</time> {s.text}
                </li>
              ))}
            </ol>
          )}
        </div>
      )}
      {trip && (
        <p className="itw-trip-line">
          <Truck size={14} aria-hidden="true" /> {trip.vehicle === "helicopter" ? "Crew helicopter" : "Field crew"} from {trip.depotName}: {TRIP_TEXT[trip.state]}
          {trip.state === "en_route" ? `, there at ${clockOf(trip.arriveAt)}` : trip.state === "returning" ? `, back at ${clockOf(trip.arriveAt)}` : trip.state === "preparing" ? `, leaves at ${clockOf(trip.departAt)}` : ""} ({trip.km} km)
        </p>
      )}
      {fields.length > 0 && (
        <dl className="itw-fields">
          {fields.map(([k, label, format]) => (
            <div key={k}>
              <dt>{label}</dt>
              <dd>{value(record.row[k], format)}</dd>
            </div>
          ))}
        </dl>
      )}
      <div className="itw-actions">
        <button type="button" className="ntw-btn" onClick={onFly}>
          <LocateFixed size={13} aria-hidden="true" /> Fly here
        </button>
        {data.active && tab && recordId && actions.includes("record") && (
          <button type="button" className="ntw-btn" onClick={() => onOpenRecord(tab, recordId)}>
            <ExternalLink size={13} aria-hidden="true" /> Open in Dynamics 365
          </button>
        )}
        {data.active && site && TWIN_KINDS[data.id]?.includes(site.kind) && onOpenTwin && actions.includes("twin") && (
          <button type="button" className="ntw-btn" onClick={() => onOpenTwin(site)}>
            <Box size={13} aria-hidden="true" /> Open 3D digital twin
          </button>
        )}
        {data.active && actions.includes("ask") && (
          <button type="button" className="ntw-btn is-primary" onClick={() => onAsk({ title, alarm, site, mover })}>
            <Sparkles size={13} aria-hidden="true" /> Ask the AI Orchestrator
          </button>
        )}
      </div>
    </section>
  );
}

// ---------------- the page ----------------

/** Where the camera goes for a selection: close in on a site, a mover's place now, or a responder's destination. */
function placeOf(data, selected) {
  const [type, id] = selected.split(/:(.*)/s);
  if (type === "site") {
    const s = data.sites.find((x) => x.id === id);
    return s ? { center: [s.lon, s.lat], zoom: s.where === "sea" ? 11.6 : 14.2, pitch: 58, bearing: -18 } : null;
  }
  if (type === "trip") {
    const t = (data.trips ?? []).find((x) => x.id === id);
    if (!t) return null;
    const [[x1, y1], [x2, y2]] = [t.path[0], t.path.at(-1)];
    const span = Math.max(Math.abs(x2 - x1), Math.abs(y2 - y1), 0.01);
    return { center: [(x1 + x2) / 2, (y1 + y2) / 2], zoom: Math.max(8.4, Math.min(13.4, 9.6 - Math.log2(span / 0.25))), pitch: 52, bearing: -14 };
  }
  if (type === "mover") {
    const m = data.movers.find((x) => x.id === id);
    const r = m && data.routes.find((x) => x.id === m.route);
    if (!r) return null;
    const p = moverAt(m, measure(r.path), Date.now() + (data.offset ?? 0));
    return { center: p.at, zoom: 12.4, pitch: 55, bearing: -10 };
  }
  return null;
}

export default function IndustryTwin({ onNavigate, onAskOrchestrator, startTour = false, onExit = null }) {
  // The edition on screen: null is the active one; the tour shows the others without switching to them. Opened for the
  // tour from QNBN's Live Operations (startTour), nothing is shown until the tour's first edition.
  const [shown, setShown] = useState(startTour ? undefined : null);
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [selected, setSelected] = useState(null);
  // What an administrator has the map show (Admin › Displays); each person's own map style is remembered from there.
  const display = useDisplay("display.industry-map", INDUSTRY_MAP_DISPLAY);
  const mapStyles = MAP_STYLES.map(([id]) => id).filter((id) => display.styles.includes(id));
  const noMap = !mapStyles.length;
  const [style, setStyle] = useRemembered("industrymap.style", { start: mapStyles.includes(display.style) ? display.style : (mapStyles[0] ?? INDUSTRY_MAP_DISPLAY.style), code: INDUSTRY_MAP_DISPLAY.style, valid: (s) => mapStyles.includes(s) });
  const [schematic, setSchematic] = useState(display.style === "schematic");
  useOnStart(display.style, () => setSchematic(display.style === "schematic"));
  const panels = new Set(display.panels);
  const [tour, setTour] = useState(null);
  // While the tour plays on the big screen, the QR code a visitor scans to ask for a demo (a demo tool).
  const [qr, setQr] = useState(null);
  useEffect(() => {
    if (tour && !qr && display.tourQr) api.leadQr().then(setQr, () => {});
  }, [tour, qr, display.tourQr]);
  const mapBox = useRef(null);
  const shownRef = useRef(shown);
  shownRef.current = shown;
  const dataRef = useRef(data);
  dataRef.current = data;

  // The whole map, or (`live`) only what moves. A live answer for another edition than the one drawn (the tour moved
  // on, the server switched edition, an earlier load failed) is never drawn on its own: the whole map is loaded instead.
  const load = useCallback(async (id, { live = false } = {}) => {
    const asked = Date.now();
    const body = await api.editionMap(id, { live });
    if (shownRef.current !== id) return;
    if (live && dataRef.current?.id !== body.id) return load(id);
    const offset = Date.parse(body.now) - (asked + Date.now()) / 2;
    setData((cur) => (!live ? { ...body, offset } : cur?.id === body.id ? { ...cur, ...body, offset } : cur));
    setError(null);
  }, []);
  useEffect(() => {
    if (shown === undefined) return;
    setSelected(null);
    load(shown).catch((e) => setError(e.message));
  }, [shown, load]);
  const liveMs = display.refreshSeconds * 1000;
  useEffect(() => {
    const t = setInterval(() => shownRef.current !== undefined && load(shownRef.current, { live: true }).catch(() => {}), liveMs);
    return () => clearInterval(t);
  }, [load, liveMs]);

  const mapState = useIndustryMap(mapBox, data, { style, enabled: !schematic && !noMap && Boolean(data?.maps?.ready), onPick: (target) => pick(target), shown: display.layers });
  const useSchematic = schematic || noMap || !data?.maps?.ready || Boolean(mapState.error);
  const { fly } = mapState;

  // The first view once the map and the edition are there (again for each edition of the tour), or all of Qatar.
  const framed = useRef(null);
  useEffect(() => {
    if (!mapState.ready || !data?.views || framed.current === data.id) return;
    framed.current = data.id;
    fly(display.startView === "qatar" ? null : (data.views[0] ?? null), 1800);
  }, [mapState.ready, data?.id, data?.views, fly]); // eslint-disable-line react-hooks/exhaustive-deps
  useOnStart(display.startView, () => mapState.ready && data?.views && fly(display.startView === "qatar" ? null : (data.views[0] ?? null)));

  const pick = useCallback(
    (target, andFly = false) => {
      setSelected(target);
      const d = data;
      if (andFly && d && mapState.ready) {
        const where = placeOf(d, target);
        if (where) fly(where, 2200);
      }
    },
    [data, mapState.ready, fly],
  );

  // The tour: every industry's map in turn, through its views, then the next industry. Esc stops it like the button.
  const stopRef = useRef(null);
  useEffect(() => {
    if (!tour) return undefined;
    const onKey = (e) => e.key === "Escape" && stopRef.current?.();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [tour]);
  const tourMs = display.tourSeconds * 1000;
  useEffect(() => {
    if (!tour || !data || data.id !== tour.editions[tour.index]?.id) return undefined;
    const views = data.views ?? [];
    let step = 0;
    fly(views[0] ?? null, 2600);
    const t = setInterval(() => {
      step += 1;
      if (step < views.length) return fly(views[step], 3200);
      clearInterval(t);
      setTour((cur) => (cur ? { ...cur, index: (cur.index + 1) % cur.editions.length, lap: cur.lap + 1 } : cur));
    }, tourMs);
    return () => clearInterval(t);
  }, [tour?.lap, tour?.editions, data?.id, fly, tourMs]);
  useEffect(() => {
    if (tour) setShown(tour.editions[tour.index]?.id ?? null);
  }, [tour?.index, tour?.editions]);
  const startTourNow = async () => {
    try {
      const list = await api.editionMaps();
      const editions = list.editions ?? [];
      if (!editions.length) return onExit?.();
      const first = Math.max(0, editions.findIndex((e) => e.id === list.active));
      setSelected(null);
      setTour({ editions, index: first, lap: 0 });
    } catch (e) {
      setError(e.message);
    }
  };
  const stopTour = () => {
    setTour(null);
    if (onExit) onExit();
    else setShown(null);
  };
  stopRef.current = stopTour;
  // Opened for the tour: straight into it.
  useEffect(() => {
    if (startTour) startTourNow();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const ask = ({ title, alarm, site }) => {
    const text = alarm ? `${title}: ${alarm.title}. ${alarm.stateText}. Make sure it is fixed today: send the right people and partners, keep the customers affected informed, and tell me when it is done.` : `What is the risk to ${title}${site ? ` (${site.id})` : ""} this week, and what should we do about it?`;
    sessionStorage.setItem("orc.prefill", JSON.stringify({ text }));
    sessionStorage.removeItem("orc.thread");
    onAskOrchestrator?.();
  };
  const openRecord = (tab, id) => onNavigate?.("guests", `${tab}:${id}`);
  const openTwin = (site) => {
    if (data?.id === "banking") sessionStorage.setItem("twin3d.subject", site.record ?? site.id);
    else sessionStorage.setItem("twin3d.focus", site.record ?? site.id);
    onNavigate?.("twin");
  };

  if (error && !data) return <div className="ntw-loading">{error}</div>;
  if (!data) return <div className="ntw-loading">Loading Live Operations…</div>;
  const touring = Boolean(tour);
  const kinds = Object.entries(data.kinds ?? {});
  const vehicles = [...new Set(data.movers.map((m) => vehicleOf(m.kind)))];
  return (
    <div className={`ntw itw${touring ? " is-touring" : ""}`} data-raw="">
      <div className="ntw-stage">
        {!useSchematic && <div ref={mapBox} className="ntw-map" />}
        {useSchematic && (
          <div className="ntw-map is-schematic">
            <Schematic data={data} selected={selected} onPick={(t) => pick(t)} shown={display.layers} />
          </div>
        )}
        <div className="ntw-top">
          <div className="ntw-title">
            <Radar size={18} aria-hidden="true" />
            <span>
              <b>{data.organisation} Live Operations</b>
              <small>
                {data.name} · live {clockOf(data.now)} {mapState.ready && !useSchematic ? "· Azure Maps 3D" : "· schematic"}
              </small>
            </span>
          </div>
          {display.kpis.length > 0 && <Kpis data={data} shown={display.kpis} />}
        </div>
        {(mapState.error || !data.maps?.ready) && !schematic && !noMap && (
          <p className="ntw-banner">
            <CircleAlert size={14} aria-hidden="true" /> {mapState.error ?? "Azure Maps is not configured here (AZURE_MAPS_CLIENT_ID)"}: showing the schematic.
          </p>
        )}
        {touring && (
          <div className="itw-caption" role="status">
            <small>
              Industry {tour.index + 1} of {tour.editions.length} · the same AI workforce, live
            </small>
            <b>{data.organisation}</b>
            <span>
              {data.name}: {count(data.counts.sites)} sites live, {count(data.counts.active)} alarms being worked by the agents, {count(data.counts.enRoute + data.counts.onSite)} responders out, {count(data.counts.clearedToday)} cleared today
            </span>
          </div>
        )}
        {touring && qr && display.tourQr && (
          <div className="itw-tour-qr">
            {/* The server draws the code from this app's own address: no visitor data in it. */}
            <div className="itw-tour-qr-code" dangerouslySetInnerHTML={{ __html: qr.svg }} />
            <span>
              <b>Want this for your business?</b>
              Scan to ask for a demo
            </span>
          </div>
        )}
        {!touring && (panels.has("alarms") || panels.has("responders")) && (
          <div className="ntw-left">
            {panels.has("alarms") && <Alarms data={data} selected={selected} onPick={pick} />}
            {panels.has("responders") && <Responders data={data} selected={selected} onPick={pick} />}
          </div>
        )}
        {!touring && (
          <div className="ntw-right">
            {!data.active && (
              <p className="ntw-banner itw-other">
                <CircleAlert size={14} aria-hidden="true" /> {data.name} is not the edition running: its live map only.
                <button type="button" className="ntw-link" onClick={() => setShown(null)}>
                  Back to mine
                </button>
              </p>
            )}
            {selected && panels.has("details") && <Details data={data} selected={selected} onClose={() => setSelected(null)} onAsk={ask} onOpenRecord={openRecord} onOpenTwin={touring ? null : openTwin} onFly={() => pick(selected, true)} actions={display.actions} />}
            {panels.has("feed") && <Feed data={data} />}
          </div>
        )}
        <div className="ntw-dock">
          <div className="ntw-dock-row">
            {!useSchematic && mapState.ready && !touring && display.flyTo && (
              <div className="ntw-chips" role="group" aria-label="Fly to">
                <LocateFixed size={13} aria-hidden="true" />
                {data.views.map((v) => (
                  <button key={v.id} type="button" onClick={() => fly(v)}>
                    {v.label}
                  </button>
                ))}
              </div>
            )}
            {!touring && display.styles.length > 1 && (
              <div className="ntw-chips" role="group" aria-label="Map style">
                <Satellite size={13} aria-hidden="true" />
                {MAP_STYLES.filter(([id]) => mapStyles.includes(id)).map(([id, label]) => (
                  <button key={id} type="button" aria-pressed={!useSchematic && style === id} disabled={!data.maps?.ready || Boolean(mapState.error)} onClick={() => (setSchematic(false), setStyle(id))}>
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
            {(touring || display.tour) && (
              <div className="ntw-chips" role="group" aria-label="Industry tour">
                <Route size={13} aria-hidden="true" />
                {touring ? (
                  <button type="button" onClick={stopTour} title="Stop the tour (Esc)">
                    <Square size={11} aria-hidden="true" /> Stop the tour
                  </button>
                ) : (
                  <button type="button" onClick={startTourNow} title="Fly through every industry's live map in turn, for the big screen">
                    <Play size={11} aria-hidden="true" /> Industry tour
                  </button>
                )}
              </div>
            )}
          </div>
        </div>
        {panels.has("legend") && (
          <div className="ntw-legend itw-legend" aria-label="Legend">
            {kinds.map(([k, v]) => (
              <span key={k}>
                <i className="is-dot" style={{ background: v.color }} /> {v.label}
              </span>
            ))}
            {display.layers.includes("vehicles") &&
              vehicles.map((v) => (
                <span key={v}>
                  <i className="is-dot" style={{ background: VEHICLE_COLOR[v] }} /> {VEHICLE_LABEL[v]}
                </span>
              ))}
            {display.layers.includes("responders") && (
              <span>
                <i className="is-dot" style={{ background: RESPONDER.out }} /> Responder
              </span>
            )}
            <span>
              <i className="is-dot" style={{ background: STATUS_COLOR.critical }} /> Alarm
            </span>
            <span>
              <i className="is-dot" style={{ background: STATUS_COLOR.restored }} /> Restored
            </span>
            {data.credit && <span className="ntw-credit">{data.credit}</span>}
          </div>
        )}
      </div>
    </div>
  );
}
