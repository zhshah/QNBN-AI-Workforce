// An edition's live map: its value chain on Azure Maps (server/editions/map/<id>.js) with its live operation on it
// (server/edition-live.js). A site turns red or amber while an alarm is active on its record. When the alarm's agent sends
// someone (an engineer, a crew, a cash van), a vehicle leaves the nearest depot, reaches the site while the work goes on,
// and drives back once the alarm clears. The site then shows green for a few minutes.
// The geography is resolved once per edition (QNBN's road segments are joined into paths). The live state is worked out
// for the moment asked, so every console and every screen at the booth sees the same map at the same moment.
import { createHash } from "node:crypto";
import { EDITION_MAPS } from "./editions/index.js";
import { NETWORK } from "./network-twin.js";
import { LAND } from "./network-geo.js";
import { modelOf } from "./edition-kit.js";
import { liveOf } from "./edition-live.js";

const MIN = 60_000;
const HOUR = 60 * MIN;
// How long a site shows green after its alarm cleared.
const RESTORED_MS = 12 * MIN;
// Average speeds (km/h, door to door) and the minutes to get going.
const SPEED = { van: 38, helicopter: 210 };
const READY_MS = 4 * MIN;
// An alarm needs hands on site when its agent sends someone: these words in its actions say so (an engineer, a crew, a
// contractor or a driver; someone sent to fit, swap or check something; a cash van's run).
const HANDS = /\b(dispatch(ed|es|ing)?|engineers?|technicians?|crews?|fitters?|riggers?|inspectors?|electricians?|divers?|contractors?|drivers?|couriers?|mechanics?|biomed(ical)?|ground (handlers?|handling|services?)|on[ -]site|field (team|service|engineer)|call-?out|sent (\S+ ){1,4}to (fit|fix|replace|swap|repair|check|inspect|clean|collect|deliver|load|test|reset|install|survey)|(second|extra|emergency|cash) run|replenish(ed|ment)?)\b/i;
const SEVERE = new Set(["critical", "major", "minor"]);
const SEGMENTS = new Map(NETWORK.segments.map((s) => [s.id, s]));
// Qatar's coastline for the schematic (the map drawn without Azure Maps): the land's rings, thinned to a few hundred points.
const COAST = LAND.map((flat) => {
  const n = flat.length / 2;
  const step = Math.max(1, Math.ceil(n / 360));
  const ring = [];
  for (let i = 0; i < n; i += step) ring.push([flat[2 * i], flat[2 * i + 1]]);
  return ring;
}).filter((ring) => ring.length >= 3);

const round = (v, d = 5) => Math.round(v * 10 ** d) / 10 ** d;
const iso = (ms) => new Date(ms).toISOString();
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

/** Kilometres between two [lon, lat] points. */
function km([lon1, lat1], [lon2, lat2]) {
  const rad = Math.PI / 180;
  const a = Math.sin(((lat2 - lat1) * rad) / 2) ** 2 + Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(((lon2 - lon1) * rad) / 2) ** 2;
  return 12_742 * Math.asin(Math.sqrt(a));
}

/** QNBN road segments joined in order ("-ID" runs one backwards) as [lon, lat] points: a road the traffic follows. */
function joined(via) {
  const out = [];
  for (const ref of via) {
    const seg = SEGMENTS.get(String(ref).replace(/^-/, ""));
    if (!seg) continue;
    let points = seg.points.map(([lat, lon]) => [lon, lat]);
    if (String(ref).startsWith("-")) points = points.reverse();
    if (out.length && km(out.at(-1), points[0]) < 0.05) points = points.slice(1);
    out.push(...points);
  }
  return out;
}

/** A gentle arc from one place to another (the way a dispatched vehicle goes), as [lon, lat] points. */
function arc(from, to, seed) {
  const [x1, y1] = from;
  const [x2, y2] = to;
  const side = createHash("sha256").update(seed).digest()[0] % 2 ? 1 : -1;
  const bend = 0.14 * side;
  const cx = (x1 + x2) / 2 - (y2 - y1) * bend;
  const cy = (y1 + y2) / 2 + (x2 - x1) * bend;
  const points = [];
  for (let i = 0; i <= 16; i++) {
    const t = i / 16;
    const u = 1 - t;
    points.push([round(u * u * x1 + 2 * u * t * cx + t * t * x2), round(u * u * y1 + 2 * u * t * cy + t * t * y2)]);
  }
  return points;
}

/** The edition's map as drawn: its views, legend, sites, routes (as paths), areas and what moves along the routes. */
const geoCache = new Map();
function geoOf(id) {
  const map = EDITION_MAPS[id];
  if (!map) return null;
  let geo = geoCache.get(id);
  if (geo?.map === map) return geo;
  const sites = (map.sites ?? []).map((s) => ({
    id: String(s.id),
    name: s.name,
    kind: s.kind,
    lat: s.lat,
    lon: s.lon,
    where: s.where,
    tab: s.tab ?? null,
    record: s.tab ? String(s.record ?? s.id) : null,
    depot: Boolean(s.depot),
    detail: s.detail ?? null,
  }));
  const routes = (map.routes ?? [])
    .map((r) => ({ id: String(r.id), name: r.name, kind: r.kind, where: r.where, flow: Boolean(r.flow), path: (r.via ? joined(r.via) : (r.path ?? [])).map(([lon, lat]) => [round(lon), round(lat)]) }))
    .filter((r) => r.path.length >= 2);
  const routeIds = new Set(routes.map((r) => r.id));
  const movers = (map.movers ?? [])
    .filter((m) => routeIds.has(m.route))
    .map((m) => ({ id: String(m.id), label: m.label, kind: m.kind, route: m.route, minutes: m.minutes, offset: m.offset ?? 0, back: Boolean(m.back), tab: m.record ? (m.tab ?? null) : null, record: m.record ? String(m.record) : null }));
  const kinds = Object.fromEntries(Object.entries(map.kinds ?? {}).map(([k, v]) => [k, { label: v.label, color: v.color, beam: Boolean(v.beam), count: sites.filter((s) => s.kind === k).length }]));
  geo = {
    map,
    views: (map.views ?? []).map((v) => ({ id: v.id, label: v.label, center: v.center, zoom: v.zoom, pitch: v.pitch ?? 0, bearing: v.bearing ?? 0 })),
    kinds,
    sites,
    routes,
    zones: (map.zones ?? []).map((z) => ({ id: String(z.id), name: z.name, kind: z.kind ?? null, color: z.color, ring: z.ring })),
    movers,
    credit: typeof map.credit === "string" ? map.credit.slice(0, 120) : null,
    byRecord: new Map(sites.filter((s) => s.tab).map((s) => [`${s.tab}:${s.record}`, s])),
    moverByRecord: new Map(movers.filter((m) => m.tab).map((m) => [`${m.tab}:${m.record}`, m])),
    depots: sites.filter((s) => s.depot),
  };
  geoCache.set(id, geo);
  return geo;
}

/** Whether an alarm template sends someone to the place (its actions say who goes). */
export const sendsSomeone = (template) => Boolean(template?.actions?.some((text) => HANDS.test(text)));
const handsCache = new Map();
function needsHands(pack, m, key) {
  const id = `${pack.id}|${pack.createdAt ?? "built-in"}|${key}`;
  if (!handsCache.has(id)) {
    if (handsCache.size > 2000) handsCache.clear();
    handsCache.set(id, sendsSomeone(m.alarms.find((a) => a.key === key)));
  }
  return handsCache.get(id);
}

/** The depot nearest a site (by straight line): where its responder comes from. */
function nearest(depots, site) {
  let best = null;
  let bestKm = Infinity;
  for (const d of depots) {
    if (d.id === site.id) continue;
    const k = km([d.lon, d.lat], [site.lon, site.lat]);
    if (k < bestKm) [best, bestKm] = [d, k];
  }
  return best ? { depot: best, km: bestKm } : null;
}

/** A responder's trip for an alarm on a site: when it leaves, arrives and (after the alarm cleared) is back. */
function tripOf(geo, site, alarm, now) {
  const from = nearest(geo.depots, site);
  if (!from) return null;
  const vehicle = site.where === "sea" ? "helicopter" : "van";
  const opened = Date.parse(alarm.openedAt);
  const clearAt = Date.parse(alarm.expectedClearAt ?? alarm.clearedAt);
  const travel = clamp((from.km / SPEED[vehicle]) * HOUR + 2 * MIN, 4 * MIN, 55 * MIN);
  const departAt = opened + READY_MS;
  // On site before the work finishes: the repair is what clears the alarm.
  const arriveAt = Math.max(departAt + 3 * MIN, Math.min(departAt + travel, clearAt - 5 * MIN));
  const path = arc([from.depot.lon, from.depot.lat], [site.lon, site.lat], alarm.id);
  const base = { id: `TRIP-${alarm.id}`, alarmId: alarm.id, severity: alarm.severity, vehicle, site: site.id, siteName: site.name, depot: from.depot.id, depotName: from.depot.name, km: Math.round(from.km * 10) / 10, path };
  if (alarm.state !== "cleared") {
    const state = now < departAt ? "preparing" : now < arriveAt ? "en_route" : "on_site";
    return { ...base, state, departAt: iso(departAt), arriveAt: iso(arriveAt), backAt: null };
  }
  const backAt = clearAt + Math.min(travel, 30 * MIN);
  return now < backAt ? { ...base, state: "returning", departAt: iso(clearAt), arriveAt: iso(backAt), backAt: iso(backAt) } : null;
}

/** An active alarm as the map's panel shows it. */
const alarmOf = (a, place) => ({
  id: a.id,
  severity: a.severity,
  severityLabel: a.severityLabel,
  source: a.source,
  tab: a.tab,
  object: a.object,
  name: a.name,
  title: a.title,
  detail: a.detail,
  state: a.state,
  stateLabel: a.stateLabel,
  stateText: a.stateText,
  agentName: a.agentName,
  approval: a.approval,
  steps: a.steps.slice(-4),
  clock: a.clock,
  openedAt: a.openedAt,
  expectedClearAt: a.expectedClearAt,
  site: place?.site ?? null,
  mover: place?.mover ?? null,
});

/**
 * The edition's live map at `now`: null when it has no map (or no model). `live: true` leaves out what does not change
 * (views, legend, sites' places, routes, areas, movers), for the screens that already have it.
 */
export function mapOf(pack, { now = Date.now(), live: liveOnly = false } = {}) {
  const m = modelOf(pack);
  const geo = m && geoOf(pack.id);
  if (!geo) return null;
  const live = liveOf(pack, m, now);
  const status = {};
  const moverStatus = {};
  const trips = [];
  const alarms = [];
  for (const a of live?.active ?? []) {
    const key = `${a.tab}:${a.object}`;
    const site = geo.byRecord.get(key);
    const mover = geo.moverByRecord.get(key);
    alarms.push(alarmOf(a, { site: site?.id, mover: mover?.id }));
    if (site && !status[site.id]) {
      status[site.id] = { state: "alarm", severity: a.severity, alarmId: a.id, title: a.title, stateLabel: a.stateLabel };
      if (SEVERE.has(a.severity) && needsHands(pack, m, a.key)) {
        const trip = tripOf(geo, site, a, now);
        if (trip) trips.push(trip);
      }
    }
    if (mover && !moverStatus[mover.id]) moverStatus[mover.id] = { severity: a.severity, alarmId: a.id, title: a.title, stateLabel: a.stateLabel };
  }
  // Put right in the last few minutes: green for a while, and the responder on the way back.
  for (const a of live?.today ?? []) {
    if (a.state !== "cleared") continue;
    const site = geo.byRecord.get(`${a.tab}:${a.object}`);
    if (!site || status[site.id]) continue;
    const cleared = Date.parse(a.clearedAt);
    if (now - cleared > Math.max(RESTORED_MS, 40 * MIN)) continue;
    if (now - cleared <= RESTORED_MS) status[site.id] = { state: "restored", severity: a.severity, alarmId: a.id, title: a.stateText, clearedAt: a.clearedAt };
    if (SEVERE.has(a.severity) && needsHands(pack, m, a.key)) {
      const trip = tripOf(geo, site, a, now);
      if (trip) trips.push(trip);
    }
  }
  const onMap = alarms.filter((a) => a.site || a.mover).length;
  const counts = {
    sites: geo.sites.length,
    alarmed: Object.values(status).filter((s) => s.state === "alarm").length,
    restored: Object.values(status).filter((s) => s.state === "restored").length,
    moving: geo.movers.length + trips.filter((t) => t.state === "en_route" || t.state === "returning").length,
    enRoute: trips.filter((t) => t.state === "en_route" || t.state === "preparing").length,
    onSite: trips.filter((t) => t.state === "on_site").length,
    returning: trips.filter((t) => t.state === "returning").length,
    routes: geo.routes.length,
    onMap,
    ...(live?.counts ?? { active: 0, critical: 0, major: 0, minor: 0, warning: 0, waiting: 0, raisedToday: 0, clearedToday: 0 }),
  };
  const body = { id: pack.id, now: iso(now), status, moverStatus, trips, alarms, feed: (live?.feed ?? []).slice(0, 14), counts };
  if (liveOnly) return body;
  return {
    ...body,
    name: pack.name,
    organisation: pack.brand?.name ?? pack.name,
    views: geo.views,
    kinds: geo.kinds,
    sites: geo.sites,
    routes: geo.routes,
    zones: geo.zones,
    movers: geo.movers,
    credit: geo.credit,
    land: COAST,
  };
}

/** Whether an edition has a live map (its Live Operations; the hotel's 3D twin is not shown for it). */
export const hasMap = (pack) => Boolean(pack && EDITION_MAPS[pack.id] && modelOf(pack));

/** The editions that have a live map (for the booth's tour of the industries). */
export function mapEditions(packOf) {
  return Object.keys(EDITION_MAPS)
    .filter((id) => EDITION_MAPS[id])
    .map((id) => packOf(id))
    .filter((pack) => pack && modelOf(pack))
    .map((pack) => ({ id: pack.id, name: pack.name, organisation: pack.brand?.name ?? pack.name, icon: pack.icon ?? null, views: geoOf(pack.id)?.views.length ?? 0 }));
}
