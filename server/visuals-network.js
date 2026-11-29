import { NETWORK, networkAlong, networkTwin } from "./network-twin.js";
import { qnbn } from "./qnbn.js";
import { CLIENTS } from "./qnbn-data.js";
import { impactGraph, kpiTiles, mapOf, timelineOf } from "./visuals.js";

/**
 * The Telecommunications edition's visuals, from the network twin and QNBN's records: a map framed on what the question
 * is about (a cable, a central office, a circuit, a closure, a 5G site or the whole network), its KPI tiles, what a cut
 * would take out (the impact graph) and what is happening on it over time (dig permits, planned works, incidents).
 */

const SITE = Object.fromEntries(NETWORK.sites.map((s) => [s.id, s]));
const SEGMENT = Object.fromEntries(NETWORK.segments.map((s) => [s.id, s]));
const SHORT = Object.fromEntries(CLIENTS.map((c) => [c.id, c.short]));
export const QATAR_BBOX = [50.7, 24.45, 51.72, 26.2];
const STATUS_TEXT = { ok: "Healthy", cut: "Cut", degraded: "Degrading", at_risk: "At risk", battery: "On batteries", water: "Water ingress", up: "On air", down: "Off air", rerouted: "On its diverse route" };
const LINE_TONE = { cut: "cut", degraded: "warn", at_risk: "risk" };
const KM_LAT = 110.574;
const kmLon = (lat) => 111.32 * Math.cos((lat * Math.PI) / 180);
const round = (v, d = 2) => Math.round(v * 10 ** d) / 10 ** d;
const plural = (n, word, many = `${word}s`) => `${Number(n).toLocaleString("en-US")} ${n === 1 ? word : many}`;
const qarShort = (n) => (n >= 1e6 ? `QAR ${round(n / 1e6, 1)}M` : n >= 1e4 ? `QAR ${Math.round(n / 1e3)}k` : `QAR ${Math.round(n).toLocaleString("en-US")}`);
const riskTone = (risk) => (risk >= 0.7 ? "bad" : risk >= 0.4 ? "warn" : "info");
const clientLabel = (c) => SHORT[c.id] ?? String(c.name ?? "").replace(/\s*\(.*\)$/, "");

/** A frame around [lat, lon] points: padded, never narrower than `minKm`, as [minLon, minLat, maxLon, maxLat]. */
export function frame(coords, { pad = 0.2, minKm = 5 } = {}) {
  const list = coords.filter((c) => Array.isArray(c) && Number.isFinite(c[0]) && Number.isFinite(c[1]));
  if (!list.length) return QATAR_BBOX;
  const lats = list.map((c) => c[0]);
  const lons = list.map((c) => c[1]);
  const mid = [(Math.min(...lats) + Math.max(...lats)) / 2, (Math.min(...lons) + Math.max(...lons)) / 2];
  const halfLat = Math.max(((Math.max(...lats) - Math.min(...lats)) / 2) * (1 + pad), minKm / 2 / KM_LAT);
  const halfLon = Math.max(((Math.max(...lons) - Math.min(...lons)) / 2) * (1 + pad), minKm / 2 / kmLon(mid[0]));
  return [mid[1] - halfLon, mid[0] - halfLat, mid[1] + halfLon, mid[0] + halfLat].map((v) => round(v, 4));
}

const sitePoint = (id, extra = {}) => {
  const s = SITE[id];
  return s ? { id: s.id, lat: s.lat, lon: s.lon, kind: "site", tone: "info", label: s.name, detail: s.detail, ...extra } : null;
};
const permitPoint = (p) => ({ id: p.id, lat: p.lat, lon: p.lon, kind: "permit", tone: riskTone(p.risk ?? 0.3), label: p.id, detail: [p.holder, p.project, p.distanceM != null ? `${p.distanceM} m from the cable` : null, p.risk != null ? `risk ${Math.round(p.risk * 100)}%` : null].filter(Boolean).join(" · ") });
const incidentPoint = (i) => (Number.isFinite(i.lat) && Number.isFinite(i.lon) ? { id: i.id, lat: i.lat, lon: i.lon, kind: "fault", tone: i.kind === "dig" || i.kind === "degrade" || i.kind === "water" ? "warn" : "bad", label: i.title, pulse: true } : null);

/** The QNBN records' permits on a cable that are active or coming (QNBN's own register, with dates and risk). */
const permitsOn = (segment) => qnbn.permits().filter((p) => (!segment || p.segment === segment) && p.state !== "closed");

/** What a cut of these cables would take out (or takes out now), as an impact graph; null when nothing rides on them. */
export function cutImpact(cables, { label, cutNow = false } = {}) {
  const impact = qnbn.impactOf(cables);
  const riding = impact.services.down + impact.services.rerouted;
  if (!riding) return { impact, visual: null };
  const nodes = [...impact.clients]
    .sort((a, b) => b.down - a.down || b.critical - a.critical || b.mrcQar - a.mrcQar)
    .map((c) => ({ label: clientLabel(c), sub: c.sector, down: c.down, rerouted: c.rerouted, critical: c.critical, value: c.mrcQar }));
  const visual = impactGraph(cutNow ? `What the cut on ${label} takes out now` : `If ${label} is cut`, {
    center: { label, sub: cutNow ? "cut now" : "if it is cut", tone: "bad" },
    nodes,
    totals: [
      { label: "Services down", value: impact.services.down, tone: impact.services.down ? "bad" : "ok", hint: `${impact.services.critical} critical` },
      { label: "On their diverse route", value: impact.services.rerouted, tone: "warn" },
      { label: "Clients hit", value: impact.clients.length, tone: "info" },
      { label: "5G sites", value: impact.cellSites, tone: impact.cellSites ? "warn" : "ok" },
      { label: "Credits if 8 h", value: impact.creditsIfRestoredIn["8h"], format: "qar", tone: impact.creditsIfRestoredIn["8h"] ? "bad" : "ok" },
    ],
    note: `${qarShort(impact.mrcAffectedQar)} a month of charges ride on the services hit${impact.homes ? ` · ${impact.homes.toLocaleString("en-US")} homes behind them` : ""}`,
  });
  return { impact, visual };
}

/** Permits, planned works and incidents on a cable over the weeks around now, as a timeline. */
function cableTimeline(segment, { permits, works }, now = Date.now()) {
  const from = now - 10 * 86_400_000;
  const to = now + 30 * 86_400_000;
  const inRange = (start, end) => Date.parse(start) <= to && Date.parse(end ?? start) >= from;
  const items = [];
  for (const p of permits) {
    if (!inRange(p.startsAt, p.endsAt)) continue;
    items.push({ id: p.id, label: `${p.id} · ${p.holder}`, detail: [p.project, p.distanceM != null ? `${p.distanceM} m from the cable` : null, `risk ${Math.round((p.risk ?? 0) * 100)}%`].filter(Boolean).join(" · "), start: p.startsAt, end: p.endsAt, tone: riskTone(p.risk ?? 0), kind: "permit" });
  }
  for (const w of works) {
    if (!w.windowStartAt || !inRange(w.windowStartAt, w.windowEndAt)) continue;
    items.push({ id: w.id, label: `${w.id} · ${w.title}`, detail: [w.status, w.clients?.length ? `${plural(w.clients.length, "client")} notified` : null].filter(Boolean).join(" · "), start: w.windowStartAt, end: w.windowEndAt, tone: w.shortNotice ? "warn" : "ai", kind: "works" });
  }
  for (const i of networkTwin.entity(`segment:${segment}`)?.incidents ?? []) {
    const start = i.at ?? i.openedAt ?? i.createdAt;
    if (!start || !inRange(start, i.resolvedAt ?? new Date(now).toISOString())) continue;
    items.push({ id: i.id, label: i.title, detail: i.status === "resolved" ? "restored" : "open now", start, end: i.resolvedAt ?? null, tone: i.status === "resolved" ? "ok" : "bad", kind: "incident" });
  }
  return timelineOf(`On ${segment}: permits, works and incidents`, items, { now });
}

/**
 * What the impact visuals show, for the model: the same figures, so the answer never contradicts its own graph (a cable's
 * services and permits come from QNBN's records and permit register, not only the twin's key circuits).
 */
function impactFacts(impact) {
  return {
    servicesDown: impact.services.down,
    servicesOnDiverseRoute: impact.services.rerouted,
    criticalServices: impact.services.critical,
    clientsHit: impact.clients.length,
    topClients: impact.clients.slice(0, 8).map((c) => ({ name: c.name, down: c.down, rerouted: c.rerouted, critical: c.critical })),
    fiveGSites: impact.cellSites,
    homes: impact.homes,
    monthlyChargesAffectedQar: impact.mrcAffectedQar,
    creditsIfRestoredInQar: impact.creditsIfRestoredIn,
  };
}
const permitFacts = (p) => ({ id: p.id, holder: p.holder, works: p.project, state: p.state, starts: p.startsAt, ends: p.endsAt, metresFromCable: p.distanceM ?? null, riskPct: Math.round((p.risk ?? 0) * 100) });

function cableVisuals(e) {
  const s = SEGMENT[e.id];
  const now = Date.now();
  const permits = permitsOn(e.id);
  const works = qnbn.works({ segment: e.id, limit: 20 }).items;
  const highest = permits.reduce((m, p) => Math.max(m, p.risk ?? 0), 0);
  const { impact, visual: impactVisual } = cutImpact([e.id], { label: e.id, cutNow: e.status === "cut" });
  const riding = impact.services.down + impact.services.rerouted;
  const das = e.sensors?.das;
  const loss = e.sensors?.lossDbPerKm;
  const open = (e.incidents ?? []).filter((i) => i.status !== "resolved");
  const fault = e.faultKm != null ? networkAlong(s.points, e.faultKm).point : null;
  const reroutes = open.filter((i) => i.reroute?.points?.length > 1).map((i) => ({ id: `${i.id}-reroute`, points: i.reroute.points, tone: "reroute", dashed: true, label: "Diverse route" }));
  const tiles = kpiTiles(`${e.id} · ${s.name}`, [
    { label: "Status", value: `${STATUS_TEXT[e.status] ?? e.status}${e.faultKm != null ? ` at ${e.faultKm} km` : ""}`, tone: e.status === "ok" ? "ok" : e.status === "cut" ? "bad" : "warn", hint: `${s.fibres}-fibre ${s.tier} · ${s.lengthKm} km` },
    { label: "Services on it", value: riding, tone: "info", hint: `${impact.services.critical} critical · ${plural(impact.clients.length, "client")}` },
    { label: e.status === "cut" ? "Services down" : "Down if cut", value: impact.services.down, tone: impact.services.down ? "bad" : "ok", hint: `${impact.services.rerouted} move to a diverse route` },
    { label: "Dig permits on the route", value: permits.length, tone: highest >= 0.7 ? "bad" : permits.length ? "warn" : "ok", hint: permits.length ? `highest risk ${Math.round(highest * 100)}%` : "none active or coming" },
    das != null ? { label: "DAS vibration", value: das, format: "num1", tone: das > 40 ? "bad" : das > 25 ? "warn" : "ok", hint: "alarm above 40" } : null,
    loss != null ? { label: "Fibre loss", value: loss, format: "num2", unit: "dB/km", tone: loss > 0.3 ? "bad" : loss > 0.26 ? "warn" : "ok", hint: "healthy up to 0.25" } : null,
  ]);
  const points = [
    sitePoint(s.from),
    sitePoint(s.to),
    ...(e.closures ?? []).slice(0, 14).map((c) => {
      const at = networkAlong(s.points, c.km).point;
      return { id: c.id, lat: at[0], lon: at[1], kind: "closure", tone: c.status === "water" ? "water" : "muted", label: c.id, detail: `${c.manhole} · ${c.km} km${c.status === "water" ? " · water ingress" : ""}` };
    }),
    ...permits.slice(0, 12).map(permitPoint),
    fault ? { id: `${e.id}-fault`, lat: fault[0], lon: fault[1], kind: "fault", tone: e.status === "cut" ? "bad" : "warn", label: `${STATUS_TEXT[e.status]} at ${e.faultKm} km`, pulse: true } : null,
    ...open.filter((i) => i.kind === "dig").map(incidentPoint),
  ].filter(Boolean);
  const map = mapOf(`${e.id} on the network`, {
    bbox: frame([...s.points, ...permits.map((p) => [p.lat, p.lon]), ...reroutes.flatMap((r) => r.points)], { minKm: 4 }),
    lines: [{ id: e.id, points: s.points, tone: LINE_TONE[e.status] ?? "focus", label: e.id }, ...reroutes],
    points,
    rings: permits.filter((p) => (p.risk ?? 0) >= 0.4).map((p) => ({ lat: p.lat, lon: p.lon, km: 0.35, tone: riskTone(p.risk) })),
    legend: [{ tone: LINE_TONE[e.status] ?? "focus", label: e.id }, permits.length ? { tone: "warn", label: "Dig permit", kind: "permit" } : null, e.closures?.length ? { tone: "muted", label: "Splice closure", kind: "closure" } : null, fault ? { tone: "bad", label: "Fault", kind: "fault" } : null, reroutes.length ? { tone: "reroute", label: "Diverse route" } : null].filter(Boolean),
    open: `segment:${e.id}`,
    caption: `${s.name} · ${s.from} → ${s.to}`,
  });
  const facts = {
    source: "QNBN's service records and dig permit register: the figures this cable's tiles, map and impact graph show",
    servicesOnIt: riding,
    [e.status === "cut" ? "cutNow" : "ifCut"]: impactFacts(impact),
    digPermits: permits.slice(0, 8).map(permitFacts),
    plannedWorks: works.slice(0, 6).map((w) => ({ id: w.id, title: w.title, status: w.status, starts: w.windowStartAt, ends: w.windowEndAt, shortNotice: Boolean(w.shortNotice) })),
  };
  return { visuals: [tiles, map, impactVisual, cableTimeline(e.id, { permits, works }, now)].filter(Boolean), facts };
}

function siteVisuals(e) {
  const v = e.sensors ?? {};
  const down = e.cables.filter((c) => c.status === "cut").length;
  const tiles = kpiTiles(e.name, [
    { label: "Status", value: STATUS_TEXT[e.status] ?? e.status, tone: e.status === "ok" ? "ok" : "bad", hint: e.detail },
    v.battery != null ? { label: "Battery", value: v.battery, format: "pct", tone: v.battery < 50 ? "bad" : v.battery < 90 ? "warn" : "ok", hint: v.mains ? "on mains" : "mains failed" } : null,
    v.temperature != null ? { label: "Equipment room", value: v.temperature, format: "num1", unit: "°C", tone: v.temperature > 28 ? "bad" : v.temperature > 26 ? "warn" : "ok" } : null,
    v.load != null ? { label: "Power load", value: v.load, format: "pct", tone: "info" } : null,
    { label: "Cables", value: e.cables.length, tone: down ? "bad" : "ok", hint: down ? `${down} cut` : "all lit" },
    v.generator ? { label: "Generator", value: v.generator, tone: v.generator === "failed" ? "bad" : "ok" } : null,
  ]);
  const cables = e.cables.map((c) => SEGMENT[c.id]).filter(Boolean);
  const map = mapOf(`${e.name} and its cables`, {
    bbox: frame([[e.lat, e.lon], ...cables.flatMap((c) => c.points)], { minKm: 6 }),
    lines: e.cables.map((c) => ({ id: c.id, points: SEGMENT[c.id]?.points ?? [], tone: LINE_TONE[c.status] ?? "focus", label: c.id })),
    points: [{ id: e.id, lat: e.lat, lon: e.lon, kind: "site", tone: e.status === "ok" ? "focus" : "bad", label: e.name, detail: e.detail, pulse: e.status !== "ok" }, ...cables.map((c) => sitePoint(c.from === e.id ? c.to : c.from))].filter(Boolean),
    legend: [{ tone: "focus", label: "Its cables" }, { tone: "info", label: "Central office or POP", kind: "site" }],
    open: `site:${e.id}`,
    caption: e.detail,
  });
  const { impact, visual: impactVisual } = cutImpact(
    e.cables.map((c) => c.id),
    { label: e.id },
  );
  if (impactVisual) Object.assign(impactVisual, { title: `If ${e.name} went dark`, center: { ...impactVisual.center, sub: "if it went dark" } });
  const facts = { source: "QNBN's service records: what the impact graph shows if this site went dark (every cable at it down)", ifItWentDark: impactFacts(impact) };
  return { visuals: [tiles, map, impactVisual].filter(Boolean), facts };
}

function circuitVisuals(e) {
  const path = (e.path ?? []).map((id) => SEGMENT[id]).filter(Boolean);
  const protection = (e.protection ?? []).map((id) => SEGMENT[id]).filter(Boolean);
  const tiles = kpiTiles(`${e.id} · ${e.client}`, [
    { label: "Status", value: STATUS_TEXT[e.status] ?? e.status, tone: e.status === "up" ? "ok" : e.status === "rerouted" ? "warn" : "bad" },
    { label: "Bandwidth", value: e.bandwidth, tone: "info", hint: e.type },
    { label: "Criticality", value: e.criticality, tone: e.criticality === "critical" ? "warn" : "info" },
    { label: "Primary path", value: path.length, unit: path.length === 1 ? "cable" : "cables", tone: "info" },
    { label: "Diverse route", value: protection.length ? "Yes" : "None", tone: protection.length ? "ok" : "warn", hint: protection.length ? protection.map((s) => s.id).join(", ") : "a cut on its path takes it down" },
  ]);
  const ends = [...new Set(path.flatMap((s) => [s.from, s.to]))];
  const map = mapOf(`${e.id}: its path${protection.length ? " and diverse route" : ""}`, {
    bbox: frame([...path, ...protection].flatMap((s) => s.points), { minKm: 5 }),
    lines: [...path.map((s) => ({ id: s.id, points: s.points, tone: e.hit?.includes(s.id) ? "cut" : "focus", label: s.id })), ...protection.map((s) => ({ id: s.id, points: s.points, tone: "reroute", dashed: true, label: s.id }))],
    points: ends.map((id) => sitePoint(id)).filter(Boolean),
    legend: [{ tone: "focus", label: "Primary path" }, protection.length ? { tone: "reroute", label: "Diverse route" } : null].filter(Boolean),
    open: `circuit:${e.id}`,
  });
  return [tiles, map].filter(Boolean);
}

function closureVisuals(e) {
  const s = SEGMENT[e.segment];
  const tiles = kpiTiles(e.name, [
    { label: "Status", value: STATUS_TEXT[e.status] ?? e.status, tone: e.status === "ok" ? "ok" : "bad" },
    e.humidity != null ? { label: "Humidity inside", value: e.humidity, format: "pct", tone: e.humidity > 80 ? "bad" : e.humidity > 60 ? "warn" : "ok", hint: "sealed below 60%" } : null,
    e.temperature != null ? { label: "Temperature", value: e.temperature, format: "num1", unit: "°C", tone: "info" } : null,
    { label: "On cable", value: e.segment, tone: "info", hint: `${e.km} km along it` },
  ]);
  const map = s
    ? mapOf(`${e.id} on ${e.segment}`, {
        bbox: frame([[e.lat, e.lon], ...s.points], { minKm: 3 }),
        lines: [{ id: s.id, points: s.points, tone: "focus", label: s.id }],
        points: [{ id: e.id, lat: e.lat, lon: e.lon, kind: "closure", tone: e.status === "water" ? "water" : "focus", label: e.id, detail: e.detail, pulse: e.status !== "ok" }, sitePoint(s.from), sitePoint(s.to)].filter(Boolean),
        legend: [{ tone: "focus", label: e.segment }, { tone: "water", label: "Splice closure", kind: "closure" }],
        open: `closure:${e.id}`,
      })
    : null;
  return [tiles, map].filter(Boolean);
}

function cellVisuals(e) {
  const hub = SITE[e.hub];
  const tiles = kpiTiles(e.name, [
    { label: "Status", value: STATUS_TEXT[e.status] ?? e.status, tone: e.status === "up" ? "ok" : e.status === "down" ? "bad" : "warn" },
    { label: "Users now", value: e.users, tone: "info" },
    { label: "Load", value: e.loadPercent, format: "pct", tone: e.loadPercent > 85 ? "warn" : "ok" },
    { label: "Power", value: e.power, tone: /batter/i.test(e.power) ? "warn" : "ok" },
  ]);
  const map = mapOf(`${e.id} and its backhaul`, {
    bbox: frame([[e.lat, e.lon], hub ? [hub.lat, hub.lon] : null].filter(Boolean), { minKm: 4 }),
    points: [{ id: e.id, lat: e.lat, lon: e.lon, kind: "cell", tone: e.status === "up" ? "focus" : "bad", label: e.id, detail: e.detail, pulse: e.status !== "up" }, hub ? sitePoint(hub.id) : null].filter(Boolean),
    legend: [{ tone: "focus", label: "5G site", kind: "cell" }],
    open: `cell:${e.id}`,
  });
  return [tiles, map].filter(Boolean);
}

/**
 * One entity's visuals (a cable, site, circuit, closure or 5G site) and the figures they show beyond the twin's own data;
 * nothing for an id the twin does not know.
 */
export function entityBrief(id) {
  const e = networkTwin.entity(id);
  if (!e) return { visuals: [], facts: null };
  if (e.type === "segment") return cableVisuals(e);
  if (e.type === "site") return siteVisuals(e);
  // A circuit carries its product in `type` (Protected P2P…): it is known by its path.
  if (Array.isArray(e.path)) return { visuals: circuitVisuals(e), facts: null };
  if (e.type === "closure") return { visuals: closureVisuals(e), facts: null };
  if (e.type === "cell") return { visuals: cellVisuals(e), facts: null };
  return { visuals: [], facts: null };
}
export const entityVisuals = (id) => entityBrief(id).visuals;

/** The whole network now: its KPIs, a map of Qatar with what is wrong and the digging to watch, and those permits for the model. */
export function networkBrief() {
  const k = networkTwin.kpis();
  const twin = networkTwin.impact();
  const summary = networkTwin.summary();
  const problems = summary.problems.filter((p) => SEGMENT[p.id]);
  const risky = permitsOn()
    .filter((p) => p.state === "active" && (p.risk ?? 0) >= 0.6)
    .sort((a, b) => (b.risk ?? 0) - (a.risk ?? 0));
  const open = summary.incidents.filter((i) => i.status !== "resolved");
  const view = networkTwin.view();
  const tiles = kpiTiles("QNBN's network now", [
    { label: "Availability", value: k.availability, format: "pct", tone: k.availability >= 99.99 ? "ok" : k.availability >= 99 ? "warn" : "bad", hint: `${k.circuits} key circuits` },
    { label: "Open incidents", value: k.openIncidents, tone: k.openIncidents ? "bad" : "ok", hint: k.openIncidents ? open.map((i) => i.target).slice(0, 3).join(", ") : "all quiet" },
    { label: "Circuits down", value: k.down, tone: k.down ? "bad" : "ok", hint: `${k.rerouted} on their diverse route` },
    { label: "5G sites on air", value: k.cellsOnAir, of: k.cells, tone: k.cellsOnAir < k.cells ? "warn" : "ok" },
    { label: "Credits at risk", value: twin.creditsAtRiskQar, format: "qar", tone: twin.creditsAtRiskQar ? "bad" : "ok" },
    { label: "Dig permits to watch", value: risky.length, tone: risky.length ? "warn" : "ok", hint: "active, risk 60% or more" },
  ]);
  const map = mapOf(problems.length ? "Qatar: what is wrong now" : "Qatar: all cables lit", {
    bbox: QATAR_BBOX,
    lines: [
      ...problems.map((p) => ({ id: p.id, points: SEGMENT[p.id].points, tone: LINE_TONE[p.status] ?? "focus", label: p.id })),
      ...view.reroutes.map((r) => ({ id: `${r.incident}-reroute`, points: r.points, tone: "reroute", dashed: true, label: "Diverse route" })),
    ],
    points: [
      ...open.map((i) => view.incidents.find((x) => x.id === i.id)).filter(Boolean).map(incidentPoint).filter(Boolean),
      ...summary.problems.filter((p) => SITE[p.id]).map((p) => sitePoint(p.id, { tone: "bad", pulse: true, detail: `${STATUS_TEXT[p.status] ?? p.status}${p.battery != null ? ` · battery ${p.battery}%` : ""}` })),
      ...risky.slice(0, 12).map(permitPoint),
    ].filter(Boolean),
    legend: [problems.length ? { tone: "cut", label: "Cut or degrading" } : { tone: "focus", label: "Fibre cables" }, open.length ? { tone: "bad", label: "Incident", kind: "fault" } : null, risky.length ? { tone: "warn", label: "Risky dig permit", kind: "permit" } : null].filter(Boolean),
    open: "network",
    caption: `${k.routeKm.toLocaleString("en-US")} route km · ${k.cables} cables · ${k.sites} central offices and POPs · ${k.sensors.toLocaleString("en-US")} live sensors`,
  });
  return { visuals: [tiles, map].filter(Boolean), facts: { source: "QNBN's dig permit register: the digging to watch on the map and its tile", digPermitsToWatch: risky.slice(0, 12).map(permitFacts) } };
}
export const networkVisuals = () => networkBrief().visuals;

/** Permits near the cables on a map of where they are, coloured by risk. */
export function permitsMap(permits, title = "Dig permits near QNBN's cables") {
  const list = permits.filter((p) => Number.isFinite(p.lat) && Number.isFinite(p.lon));
  if (!list.length) return null;
  const cables = [...new Set(list.map((p) => p.segment ?? p.cable))].map((id) => SEGMENT[id]).filter(Boolean);
  return mapOf(title, {
    bbox: frame(list.map((p) => [p.lat, p.lon]), { minKm: 12, pad: 0.35 }),
    lines: cables.map((s) => ({ id: s.id, points: s.points, tone: "focus", label: s.id })),
    points: list.slice(0, 20).map(permitPoint),
    rings: list.filter((p) => (p.risk ?? 0) >= 0.4).map((p) => ({ lat: p.lat, lon: p.lon, km: 0.35, tone: riskTone(p.risk) })),
    legend: [{ tone: "bad", label: "High risk", kind: "permit" }, { tone: "warn", label: "Medium", kind: "permit" }, { tone: "info", label: "Low", kind: "permit" }, { tone: "focus", label: "Cable near it" }],
    open: "network",
  });
}

/** Cables down (or a what-if set) on a map with the impact graph. */
export function cablesMap(cables, title) {
  const list = cables.map((id) => SEGMENT[id]).filter(Boolean);
  if (!list.length) return null;
  return mapOf(title ?? `${list.map((s) => s.id).join(", ")} on the network`, {
    bbox: frame(list.flatMap((s) => s.points), { minKm: 6 }),
    lines: list.map((s) => ({ id: s.id, points: s.points, tone: "cut", label: s.id })),
    points: [...new Set(list.flatMap((s) => [s.from, s.to]))].map((id) => sitePoint(id)).filter(Boolean),
    legend: [{ tone: "cut", label: "The cables in question" }],
    open: list.length === 1 ? `segment:${list[0].id}` : "network",
  });
}

/** Planned works over the coming weeks: a timeline, and where they are. */
export function worksVisuals(items, now = Date.now()) {
  const timeline = timelineOf(
    "Planned works",
    items.filter((w) => w.windowStartAt).map((w) => ({ id: w.id, label: `${w.id} · ${w.title}`, detail: [w.status, w.segment ?? w.site, w.clients?.length ? `${plural(w.clients.length, "client")}` : null, w.shortNotice ? "short notice" : null].filter(Boolean).join(" · "), start: w.windowStartAt, end: w.windowEndAt, tone: w.shortNotice ? "warn" : w.status === "Overran" ? "bad" : "ai", kind: "works" })),
    { now },
  );
  const cables = [...new Set(items.map((w) => w.segment).filter((id) => SEGMENT[id]))].map((id) => SEGMENT[id]);
  const map = cables.length
    ? mapOf("Where the works are", {
        bbox: frame(cables.flatMap((s) => s.points), { minKm: 8 }),
        lines: cables.map((s) => ({ id: s.id, points: s.points, tone: items.some((w) => w.segment === s.id && w.shortNotice) ? "warn" : "ai", label: s.id })),
        legend: [{ tone: "ai", label: "Cable with planned works" }, items.some((w) => w.shortNotice) ? { tone: "warn", label: "Short notice" } : null].filter(Boolean),
        open: "network",
      })
    : null;
  return [timeline, map].filter(Boolean);
}

/** Qatar and the network under every map: coverage cells (the land), the cables and the places, compact. */
export function basemap() {
  const view = networkTwin.view();
  return {
    bbox: QATAR_BBOX,
    hexes: NETWORK.hexes.map((h) => [round(h.lat, 3), round(h.lon, 3), h.homes]),
    cables: view.segments.map((s) => ({ id: s.id, tier: s.tier, status: s.status, points: s.points.map(([lat, lon]) => [round(lat, 4), round(lon, 4)]) })),
    sites: NETWORK.sites.map((s) => ({ id: s.id, name: s.name, kind: s.kind, lat: s.lat, lon: s.lon })),
  };
}
