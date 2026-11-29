// The West Bay district at street level, for the 3D Digital Twin: what stands around the exchange and what moves there.
// Street fibre cabinets with their IoT sensors, the operators' 5G small cells on QNBN's fibre, Kahramaa's substation, the
// solar arrays and the field fleet's chargers, the route-patrol drone, and the crews at work on QNBN's own field jobs,
// planned works and orders. Readings follow Azure Maps' weather, the time of day, MWC Doha's crowds and the network's
// state, so they change as the district does, and two looks at the same moment read the same.
import { climate } from "./maps-services.js";
import { qnbn } from "./qnbn.js";

const MIN = 60_000;
const HOUR = 3_600_000;
const DAY = 86_400_000;
const STEP_MS = 2 * MIN;
const POINTS = 31;
const TARIFF_QAR = 0.13;
const CO2_KG_PER_KWH = 0.44;
const VANS = 8;
const CHARGERS = 4;
const CHARGER_KW = 11;
const MBH_MRC_QAR = 2400;
const round = (v, d = 1) => (v == null || !Number.isFinite(v) ? null : Math.round(v * 10 ** d) / 10 ** d);
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const iso = (ms) => new Date(ms).toISOString();
const dohaHour = (ms) => ((((ms + 3 * HOUR) % DAY) + DAY) % DAY) / HOUR;
const dohaDayStart = (ms) => Math.floor((ms + 3 * HOUR) / DAY) * DAY - 3 * HOUR;
const dohaWeekday = (ms) => new Date(ms + 3 * HOUR).getUTCDay();
const hhmm = (ms) => new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Qatar", hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(ms));
const bell = (x, peak, width) => Math.exp(-(((x - peak) / width) ** 2));
const seedOf = (text) => [...String(text)].reduce((h, c) => (Math.imul(h, 31) + c.charCodeAt(0)) >>> 0, 2166136261);
const safe = (read, fallback) => {
  try {
    return read();
  } catch {
    return fallback;
  }
};

/** A smooth, repeatable wobble in [-1, 1] for one asset at one moment. */
function wave(seed, ms, periodMin = 41) {
  const t = ms / (periodMin * MIN);
  const a = ((seed % 997) / 997) * 2 * Math.PI;
  const b = ((seed % 619) / 619) * 2 * Math.PI;
  return Math.sin(t * 2 * Math.PI + a) * 0.6 + Math.sin(t * 2.71 * 2 * Math.PI + b) * 0.3 + Math.sin(t * 7.3 * 2 * Math.PI + a * 1.7) * 0.1;
}

const dayOfYear = (ms) => {
  const d = new Date(ms + 3 * HOUR);
  return Math.floor((d.getTime() - Date.UTC(d.getUTCFullYear(), 0, 0)) / DAY);
};

/** The sun over Doha: 0 at night, 1 at a clear noon (sunrise and sunset move with the season). */
export function sunAt(ms) {
  const h = dohaHour(ms);
  const length = 12.1 + 1.55 * Math.cos(((dayOfYear(ms) - 172) / 365.25) * 2 * Math.PI);
  const noon = 11.65;
  const rise = noon - length / 2;
  const set = noon + length / 2;
  if (h <= rise || h >= set) return 0;
  return Math.sin(((h - rise) / (set - rise)) * Math.PI) ** 1.2;
}

/** How much of the sun reaches the panels under today's sky (Azure Maps' phrase, else the climate's). */
export function clearness(phrase = "") {
  if (/thunder|rain|shower|storm/i.test(phrase)) return 0.35;
  if (/overcast|mostly cloudy/i.test(phrase)) return 0.6;
  if (/dust|haz|sand/i.test(phrase)) return 0.72;
  if (/partly|intermittent|cloud/i.test(phrase)) return 0.84;
  return 1;
}

/** Points every two minutes over the last hour, the newest last. */
const series = (now, read, digits = 1) => Array.from({ length: POINTS }, (_, i) => round(read(now - (POINTS - 1 - i) * STEP_MS), digits));

// ---------- the street cabinets (passive fibre hubs with battery IoT packs: door, lock, temperature, humidity, tilt) ----------

export const CABINETS = [
  { id: "FDH-WB-01", street: "Diplomatic Street", near: ["B-MOFA", "B-DIWAN"], trunk: "RY-WB-01", ports: 288, sun: 0.75 },
  { id: "FDH-WB-02", street: "Al Funduq Street", near: ["B-MOI", "B-CRA"], trunk: "RY-WB-01", ports: 288, sun: 0.6 },
  { id: "FDH-WB-03", street: "Omar Al Mukhtar Street", near: ["B-AKH", "B-BEIN"], trunk: "WB-KAT-01", ports: 432, sun: 0.9 },
  { id: "FDH-WB-04", street: "Majlis Al Taawon Street", near: ["B-QE", "B-QIIB"], trunk: "LUS-WB-02", ports: 432, sun: 0.85 },
  { id: "FDH-WB-05", street: "West Bay Corniche", near: ["B-OOREDOO", "B-DUKHAN"], trunk: "WB-PRL-01", ports: 432, sun: 1, seal: true },
  { id: "FDH-WB-06", street: "Conference Centre Street", near: ["B-DECC", "B-TOTAL"], trunk: "WB-MS-01", ports: 576, sun: 0.8 },
];
// The Corniche cabinet's door seal lets the sea air in: humidity climbs from 04:00 each day (reset by the day's dry spell).
const SEAL = { from: 58, perHour: 2.1, cap: 94, watch: 66, warning: 82, fog: 88 };
const sealHours = (ms) => ((((ms - (dohaDayStart(ms) + 4 * HOUR)) % DAY) + DAY) % DAY) / HOUR;

function cabinetReading(c, ms, w) {
  const s = seedOf(c.id);
  const outdoor = w.outdoorAt(ms);
  const sun = sunAt(ms) * w.clear;
  const tempC = outdoor + 1.2 + c.sun * sun * 10.5 + wave(s, ms) * 0.6;
  let humidity = clamp(w.humidityAt(ms) * 0.72 + 6 + wave(s + 3, ms, 63) * 2.5 - Math.max(0, tempC - outdoor) * 0.9, 12, 96);
  if (c.seal) humidity = Math.max(humidity, Math.min(SEAL.cap, SEAL.from + SEAL.perHour * sealHours(ms)));
  return { tempC, humidity };
}

function cabinets(now, w, crews, buildings) {
  return CABINETS.map((c) => {
    const s = seedOf(c.id);
    const r = cabinetReading(c, now, w);
    const visit = crews.find((x) => x.target.kind === "cabinet" && x.target.id === c.id && x.status === "on site");
    const served = buildings.filter((b) => c.near.includes(b.id));
    const humidity = round(r.humidity, 1);
    const status = c.seal && humidity >= SEAL.warning ? "alarm" : humidity >= SEAL.watch || r.tempC >= 58 ? "watch" : "ok";
    return {
      id: c.id,
      street: c.street,
      trunk: c.trunk,
      serves: served.map((b) => ({ id: b.id, name: b.name, services: b.services })),
      services: served.reduce((a, b) => a + (b.services ?? 0), 0),
      ports: c.ports,
      portsUsed: Math.round(c.ports * (0.55 + (s % 30) / 100)),
      tempC: round(r.tempC, 1),
      humidity,
      door: visit ? "open" : "closed",
      doorBy: visit ? `${visit.crew} · e-key` : null,
      lock: visit ? "unlocked by e-key" : "armed",
      tilt: "level",
      packBatteryPct: 72 + (s % 25),
      status,
      history: { tempC: series(now, (ms) => cabinetReading(c, ms, w).tempC), humidity: series(now, (ms) => cabinetReading(c, ms, w).humidity) },
    };
  });
}

// ---------- the operators' 5G small cells (fronthaul and backhaul on QNBN's fibre) ----------

export const CELLS = [
  { id: "SC-WB-01", operator: "Ooredoo", site: "Corniche north, towards The Pearl", backhaul: "WB-PRL-01", capacity: 420 },
  { id: "SC-WB-02", operator: "Vodafone", site: "Corniche promenade", backhaul: "WB-PRL-01", capacity: 380 },
  { id: "SC-WB-03", operator: "Ooredoo", site: "Corniche · Sheraton Park", backhaul: "WB-MS-01", capacity: 420 },
  { id: "SC-WB-04", operator: "Vodafone", site: "DECC east entrance", backhaul: "WB-MS-01", capacity: 380, decc: true },
  { id: "SC-WB-05", operator: "Ooredoo", site: "DECC south plaza", backhaul: "MS-DECC-01", capacity: 420, decc: true },
  { id: "SC-WB-06", operator: "Ooredoo", site: "Ooredoo Tower plaza", backhaul: "WB-PRL-01", capacity: 420 },
  { id: "SC-WB-07", operator: "Vodafone", site: "Diplomatic Area", backhaul: "WB-KAT-01", capacity: 380 },
  { id: "SC-WB-08", operator: "Ooredoo", site: "Conference Centre Street", backhaul: "WB-DECC-01", capacity: 420, decc: true },
];
/** West Bay's working day and its Corniche evenings, as a share of a small cell's busy hour. */
const districtProfile = (h) => clamp(0.12 + 0.42 * bell(h, 9, 1.5) + 0.55 * bell(h, 13, 2.2) + 0.7 * bell(h, 20, 2.4), 0.08, 0.92);

function cellUsers(c, ms, w, state) {
  if (state === "down") return 0;
  const s = seedOf(c.id);
  const h = dohaHour(ms);
  const crowd = c.decc ? districtProfile(h) * 0.55 + w.deccLoad(ms) * 0.78 : districtProfile(h);
  return Math.max(0, c.capacity * crowd * (1 + wave(s, ms, 29) * 0.07) * (state === "diverse" ? 0.92 : 1));
}

function cells(now, w, segments) {
  return CELLS.map((c) => {
    const seg = segments[c.backhaul] ?? {};
    const cut = seg.status === "cut";
    const state = cut ? (c.decc ? "diverse" : "down") : ["degraded", "at_risk"].includes(seg.status) ? "watch" : "ok";
    const users = cellUsers(c, now, w, state);
    const prb = clamp((users / c.capacity) * 100, state === "down" ? 0 : 3, 99);
    const status = state === "down" ? "down" : prb >= 90 || state === "watch" ? "watch" : "ok";
    return {
      id: c.id,
      operator: c.operator,
      site: c.site,
      backhaul: c.backhaul,
      decc: Boolean(c.decc),
      state,
      status,
      users: Math.round(users),
      capacity: c.capacity,
      prbPct: round(prb, 0),
      throughputGbps: round(users * 0.0042, 2),
      powerW: state === "down" ? 0 : Math.round(160 + prb * 2.6),
      tempC: round(w.outdoorAt(now) + (state === "down" ? 1 : 6.5) + prb * 0.05 + sunAt(now) * w.clear * 4, 1),
      note: state === "down" ? `Backhaul ${c.backhaul} is cut: the cell is off the air` : state === "diverse" ? `Backhaul ${c.backhaul} is cut: traffic moved to the DECC's other feed` : state === "watch" ? `Backhaul ${c.backhaul} is ${String(seg.status).replace("_", " ")}` : prb >= 90 ? "Congested: the radio is at its limit" : null,
      history: { users: series(now, (ms) => cellUsers(c, ms, w, state), 0) },
    };
  });
}

// ---------- energy: Kahramaa's substation, the solar arrays, the batteries, the generators and the fleet's chargers ----------

export const PV = [
  { id: "PV-CO-ROOF", name: "West Bay CO roof", kwp: 64, soiling: 0.88 },
  { id: "PV-DEPOT", name: "Field depot carport", kwp: 48, soiling: 0.97 },
];
const pvKw = (a, ms, w, soiling = a.soiling) => {
  const irr = sunAt(ms) * w.clear;
  if (!irr) return 0;
  const panelC = w.outdoorAt(ms) + 22 * irr;
  return Math.max(0, a.kwp * irr * soiling * (1 - 0.0038 * (panelC - 25)) * 0.92);
};
const chargeShare = (h) => (h >= 17 || h < 6 ? 0.85 : 0.6);

function energy(now, w, ctx, crewsOut) {
  const p = ctx.plant;
  const e = ctx.energy;
  const siteAt = (ms) => {
    if (Math.abs(ms - now) < STEP_MS) return e.totalKw ?? 0;
    const points = ctx.history ?? [];
    let best = null;
    for (const x of points) if (!best || Math.abs(x.t - ms) < Math.abs(best.t - ms)) best = x;
    return best?.itKw && best?.pue ? best.itKw * best.pue : (e.totalKw ?? 0);
  };
  const atDepot = Math.max(0, VANS - crewsOut);
  const evAt = (ms) => Math.min(CHARGERS, Math.round(atDepot * chargeShare(dohaHour(ms)))) * CHARGER_KW * (1 + wave(77, ms, 23) * 0.03);
  const roofAt = (ms) => pvKw(PV[0], ms, w);
  const depotAt = (ms) => pvKw(PV[1], ms, w);
  const mainsOn = p.mainsOn !== false;
  const gensOn = p.gens === "running";
  const gridAt = (ms) => (mainsOn ? Math.max(0, siteAt(ms) + evAt(ms) - roofAt(ms) - depotAt(ms)) : 0);
  const site = siteAt(now);
  const ev = evAt(now);
  const roof = roofAt(now);
  const depot = depotAt(now);
  const grid = gridAt(now);
  const generatorKw = !mainsOn && gensOn ? Math.max(0, site - roof) : 0;
  const batteryKw = !mainsOn && !gensOn && !p.outage ? (e.itKw ?? 0) : 0;
  // Solar today: the two arrays from midnight to now, ten minutes at a time.
  let solarKwh = 0;
  for (let t = dohaDayStart(now); t < now; t += 10 * MIN) solarKwh += ((roofAt(t) + depotAt(t)) * 10) / 60;
  const lostKwhPerDay = (() => {
    let kwh = 0;
    const start = dohaDayStart(now);
    for (let t = start; t < start + DAY; t += 15 * MIN) kwh += ((pvKw(PV[0], t, w, 1) - pvKw(PV[0], t, w)) * 15) / 60;
    return kwh;
  })();
  const s = seedOf("SS-WB-11");
  return {
    substation: { id: "SS-WB-11", name: "Kahramaa substation · West Bay", feeder: "11 kV ring · two incomers", state: mainsOn ? "ok" : "down", kw: round(grid, 1), kv: mainsOn ? round(11.02 + wave(s, now, 17) * 0.05, 2) : 0, hz: mainsOn ? round(50 + wave(s + 1, now, 11) * 0.02, 2) : 0, pf: round(0.95 + wave(s + 2, now, 31) * 0.01, 2), incomers: [{ id: "INC-A", state: mainsOn ? "closed" : "open" }, { id: "INC-B", state: mainsOn ? "closed" : "open" }] },
    solar: PV.map((a) => ({ id: a.id, name: a.name, kwp: a.kwp, kw: round(a.id === "PV-CO-ROOF" ? roof : depot, 1), soilingPct: Math.round((1 - a.soiling) * 100) })),
    solarKw: round(roof + depot, 1),
    irradianceWm2: Math.round(sunAt(now) * w.clear * 980),
    siteKw: round(site, 1),
    gridKw: round(grid, 1),
    generatorKw: round(generatorKw, 1),
    batteryKw: round(batteryKw, 1),
    batteryPct: round(p.batteryPct ?? 100, 0),
    mainsOn,
    gens: p.gens ?? "standby",
    ev: { vans: VANS, atDepot, chargers: CHARGERS, charging: Math.min(CHARGERS, Math.round(atDepot * chargeShare(dohaHour(now)))), kw: round(ev, 1), solarKw: round(Math.min(depot, ev), 1) },
    solarSharePct: site + ev > 0 ? round(((roof + depot) / (site + ev)) * 100, 1) : 0,
    today: { solarKwh: Math.round(solarKwh), co2AvoidedKg: Math.round(solarKwh * CO2_KG_PER_KWH), savedQar: Math.round(solarKwh * TARIFF_QAR), siteKwh: e.todayKwh ?? null, costQar: e.costTodayQar ?? null, co2Kg: e.co2TodayKg ?? null },
    soiling: { array: PV[0].id, lostKwhPerDay: Math.round(lostKwhPerDay), lostQarPerYear: Math.round(lostKwhPerDay * TARIFF_QAR * 365), co2KgPerYear: Math.round(lostKwhPerDay * CO2_KG_PER_KWH * 365) },
    flows: [
      { id: "grid-exchange", from: "substation", to: "exchange", kw: round(Math.max(0, grid - Math.max(0, ev - depot)), 1) },
      { id: "roof-exchange", from: "pv-roof", to: "exchange", kw: round(roof, 1) },
      { id: "depot-ev", from: "pv-depot", to: "ev", kw: round(Math.min(depot, ev), 1) },
      { id: "grid-ev", from: "substation", to: "ev", kw: round(mainsOn ? Math.max(0, ev - depot) : 0, 1) },
      { id: "gens-exchange", from: "generators", to: "exchange", kw: round(generatorKw, 1) },
      { id: "battery-exchange", from: "battery", to: "exchange", kw: round(batteryKw, 1) },
    ].filter((f) => f.kw > 0),
    history: { siteKw: series(now, siteAt), solarKw: series(now, (ms) => roofAt(ms) + depotAt(ms)), gridKw: series(now, gridAt), evKw: series(now, evAt) },
  };
}

// ---------- the route-patrol drone (docked on the exchange's roof) ----------

export const PATROL_MS = 18 * MIN;

function drone(now, ctx) {
  const cut = ctx.incidents.find((i) => i.kind === "cut" || i.kind === "dig");
  const active = ctx.permits.filter((p) => p.state === "active");
  const base = { id: "DR-01", name: "Route-patrol drone", dock: "West Bay CO roof", altitudeM: 0, speedKph: 0, camera: "Visual and thermal" };
  if (cut) {
    return { ...base, state: "survey", route: cut.target, km: cut.km ?? null, progress: null, battery: Math.round(88 - ((now / MIN) % 30)), altitudeM: 45, speedKph: 0, task: `Surveying the ${cut.kind === "dig" ? "excavation" : "cut"} on ${cut.target}${cut.km != null ? ` at km ${cut.km}` : ""} for the crew and the claim`, detections: [{ text: `${cut.kind === "dig" ? "Excavator working over the duct" : "Exposed duct and a damaged cable"} on ${cut.target}`, confidence: 0.94 }] };
  }
  if (sunAt(now) < 0.04) return { ...base, state: "docked", route: null, progress: null, battery: 100, task: "Docked and charging: the patrols fly in daylight", detections: [] };
  const order = [...new Set([...active.map((p) => p.segment), ...ctx.trunks.map((t) => t.id)])];
  const slot = Math.floor(now / PATROL_MS);
  const route = order[slot % order.length];
  const progress = (now % PATROL_MS) / PATROL_MS;
  const seen = active.filter((p) => p.segment === route);
  return {
    ...base,
    state: "patrol",
    route,
    progress: round(progress, 3),
    battery: Math.round(96 - progress * 38),
    altitudeM: 60,
    speedKph: 36,
    task: `Patrolling ${route}${seen.length ? `: ${seen.length} permitted dig${seen.length === 1 ? "" : "s"} on the route` : ""}`,
    detections: seen.map((p) => ({ text: `${p.holder} works at km ${p.km ?? "?"} (permit ${p.id}): inside the permitted corridor`, confidence: 0.91 })),
  };
}

// ---------- the crews at work: QNBN's field jobs, planned works and orders in the district ----------

const FIELD_STAGES = new Set(["Survey", "Civil works", "Splicing", "OTDR acceptance"]);
const CLOSURE_WORKS = /closure/i;
const EXCHANGE_WORKS = /ODF|central office power/i;

function crews(now, ctx) {
  const trunkIds = new Set(ctx.trunks.map((t) => t.id));
  const out = [];
  for (const j of safe(() => qnbn.jobs({ days: 2 }), [])) {
    if (!trunkIds.has(j.segment)) continue;
    const sent = Date.parse(j.dispatchedAt);
    if (!(sent <= now)) continue;
    const arrive = j.arrivedAt ? Date.parse(j.arrivedAt) : sent + (j.travelMin ?? 40) * MIN;
    const done = j.completedAt ? Date.parse(j.completedAt) : null;
    if (done && done <= now) continue;
    const t = j.ticket ? safe(() => qnbn.ticket(j.ticket), null) : null;
    const onClosure = t?.closure && ctx.closureIds.includes(t.closure);
    out.push({
      id: j.id,
      kind: j.kind === "order" ? "install" : "repair",
      title: j.type,
      crew: j.crew,
      contractor: j.contractor,
      status: now < arrive ? "travelling" : "on site",
      since: iso(now < arrive ? sent : arrive),
      eta: now < arrive ? iso(arrive) : null,
      target: onClosure ? { kind: "closure", id: t.closure, segment: j.segment } : { kind: "trunk", id: j.segment, km: t?.otdrKm ?? null },
      ref: t ? { type: "ticket", id: t.id, title: t.title, client: t.clientName ?? null, priority: t.priority, due: t.frtDueAt ?? null } : j.order ? { type: "order", id: j.order } : null,
      rank: 0,
    });
  }
  for (const wk of safe(() => qnbn.works({ limit: 200 }).items, [])) {
    if (!trunkIds.has(wk.segment) || wk.cancelledAt) continue;
    const start = Date.parse(wk.windowStartAt);
    const end = Date.parse(wk.windowEndAt);
    if (!(start - 3 * HOUR <= now && now <= end)) continue;
    const closure = ctx.closureIds.find((id) => ctx.closureSegment[id] === wk.segment);
    const target = EXCHANGE_WORKS.test(wk.type) ? { kind: "site", id: "CO-WB" } : CLOSURE_WORKS.test(wk.type) && closure ? { kind: "closure", id: closure, segment: wk.segment } : { kind: "trunk", id: wk.segment, km: null };
    out.push({ id: wk.id, kind: "works", title: wk.type, crew: wk.crew, contractor: wk.crew, status: now < start ? "preparing" : "in progress", since: iso(Math.min(now, start)), eta: now < start ? iso(start) : null, window: { start: wk.windowStartAt, end: wk.windowEndAt }, target, ref: { type: "work", id: wk.id, title: wk.title, client: wk.clientNames?.slice(0, 3).join(", ") ?? null, services: wk.servicesAffected ?? null }, rank: 1 });
  }
  const h = dohaHour(now);
  const weekday = dohaWeekday(now);
  const working = weekday !== 5 && weekday !== 6 && h >= 7 && h < 17;
  const installs = safe(() => qnbn.orders({ status: "open", limit: 1000 }).items, [])
    .filter((o) => FIELD_STAGES.has(o.stage) && ctx.buildingOf(o.client))
    .sort((a, b) => Date.parse(a.committedAt) - Date.parse(b.committedAt))
    .slice(0, 2);
  for (const [i, o] of installs.entries()) {
    const b = ctx.buildingOf(o.client);
    const cabinet = CABINETS.find((c) => c.near.includes(b.id));
    const atCabinet = o.stage === "Splicing" && cabinet;
    const next = new Date(dohaDayStart(now) + (h >= 17 ? DAY : 0) + 7.5 * HOUR);
    const team = o.stage === "Civil works" ? "Al Waab Civil Contracting" : i === 0 ? "QNBN field team 3 (West Bay)" : "QNBN field team 4 (Corniche)";
    out.push({
      id: `JOB-${o.id}`,
      kind: o.stage === "Survey" ? "survey" : "install",
      title: `${o.stage}${atCabinet ? ` at ${cabinet.id}` : ""} for ${o.clientName ?? o.client}`,
      crew: team,
      contractor: o.stage === "Civil works" ? "Al Waab Civil Contracting" : "QNBN",
      status: working ? "on site" : "scheduled",
      since: iso(working ? dohaDayStart(now) + 7.5 * HOUR : now),
      eta: working ? null : next.toISOString(),
      target: atCabinet ? { kind: "cabinet", id: cabinet.id, building: b.id } : { kind: "building", id: b.id },
      ref: { type: "order", id: o.id, title: o.title, client: o.clientName ?? null, stage: o.stage, committedAt: o.committedAt, atRisk: Boolean(o.atRisk) },
      rank: 2,
    });
  }
  const seen = new Map();
  return out
    .sort((a, b) => a.rank - b.rank || (a.status === "on site" || a.status === "in progress" ? -1 : 1) - (b.status === "on site" || b.status === "in progress" ? -1 : 1))
    .slice(0, 6)
    .map(({ rank, ...c }) => {
      // One team can run two jobs at once with two vans: the second shows as its own van.
      const n = (seen.get(c.crew) ?? 0) + 1;
      seen.set(c.crew, n);
      const crew = n > 1 ? c.crew.replace(/( \(|$)/, ` · van ${n}$1`) : c.crew;
      return { ...c, crew, statusText: c.status === "travelling" ? `On the way · arriving ${hhmm(Date.parse(c.eta))}` : c.status === "preparing" ? `Preparing · window from ${hhmm(Date.parse(c.eta))}` : c.status === "scheduled" ? `Next visit ${hhmm(Date.parse(c.eta))}` : `${c.status === "in progress" ? "In progress" : "On site"} since ${hhmm(Date.parse(c.since))}` };
    });
}

// ---------- the AI on the sensors ----------

function insights(now, cabs, cellList, power, ctx) {
  const out = [];
  const seal = cabs.find((c) => c.id === "FDH-WB-05");
  if (seal && seal.humidity >= SEAL.watch) {
    const hours = Math.max(0, (SEAL.fog - seal.humidity) / SEAL.perHour);
    const names = seal.serves.map((b) => b.name).join(" and ");
    out.push({
      id: "AI-FDH-WB-05-SEAL",
      asset: { kind: "cabinet", id: seal.id },
      kind: "risk",
      severity: seal.humidity >= SEAL.warning ? "warning" : "watch",
      title: `Door seal failing on ${seal.id}: humidity ${seal.humidity}% and rising`,
      detail: `Up ${SEAL.perHour} points an hour since 04:00 while the street air is drier: sea air is getting past the door seal on the Corniche. ${hours >= 1 ? `In about ${Math.round(hours)} h` : "Within the hour"} condensation reaches the splitters, the first step to the faults that would take ${seal.services} services at ${names} down.`,
      confidence: 0.86,
      valueQar: Math.round(seal.services * 140),
      valueLabel: "SLA credits avoided",
      nba: { title: "Reseal it tonight", request: `Dispatch a crew to reseal street cabinet ${seal.id} on the ${seal.street} tonight: its humidity is ${seal.humidity}% and rising ${SEAL.perHour} points an hour, and it serves ${seal.services} services at ${names}. Check the splitters for condensation and log the work order.` },
    });
  }
  const decc = cellList.filter((c) => c.decc && c.status !== "down");
  const busiest = decc.reduce((m, c) => (!m || c.prbPct > m.prbPct ? c : m), null);
  if (busiest) {
    const peak = ctx.nextPeak;
    const now90 = busiest.prbPct >= 85;
    out.push({
      id: "AI-MWC-FRONTHAUL",
      asset: { kind: "cell", id: busiest.id },
      kind: "opportunity",
      severity: now90 ? "warning" : "info",
      title: now90 ? `${busiest.id} at ${busiest.prbPct}% of its radio capacity: MWC Doha's crowds` : `MWC Doha will push the DECC's small cells past 90%${peak ? ` at ${hhmm(peak)}` : ""}`,
      detail: `${busiest.operator}'s small cells at the DECC ride QNBN's fibre. A second 10G fronthaul for the show days lets ${busiest.operator} add a carrier without a new dig: QNBN's backhaul has the headroom, and every visitor stays connected.`,
      confidence: 0.81,
      valueQar: MBH_MRC_QAR * 3,
      valueLabel: "new revenue (three months)",
      nba: { title: `Offer ${busiest.operator} a second fronthaul`, request: `Prepare an offer to ${busiest.operator} for a temporary second 10G fronthaul at the DECC for MWC Doha week (QAR ${MBH_MRC_QAR.toLocaleString("en-US")} a month): small cell ${busiest.id} is at ${busiest.prbPct}% of its radio capacity. Check the feasibility on WB-DECC-01 and MS-DECC-01 and draft the email to their account manager.` },
    });
  }
  if (power.soiling.lostKwhPerDay > 0) {
    out.push({
      id: "AI-PV-SOILING",
      asset: { kind: "energy", id: "PV-CO-ROOF" },
      kind: "opportunity",
      severity: "info",
      title: `Dust on the roof array: ${PV[0].id} gives ${Math.round((1 - PV[0].soiling) * 100)}% less than its clear-sky model`,
      detail: `The shamal's dust settled on the West Bay CO roof panels. Cleaning them restores about ${power.soiling.lostKwhPerDay} kWh a day: QAR ${power.soiling.lostQarPerYear.toLocaleString("en-US")} and ${Math.round(power.soiling.co2KgPerYear / 1000)} t of CO₂ a year.`,
      confidence: 0.9,
      valueQar: power.soiling.lostQarPerYear,
      valueLabel: "a year",
      nba: { title: "Book the panel cleaning", request: `Book Gulf MEP Services to clean the solar panels on the West Bay central office roof this week, early in the morning before the sun is high: the array is ${Math.round((1 - PV[0].soiling) * 100)}% below its clear-sky model and cleaning restores about ${power.soiling.lostKwhPerDay} kWh a day.` },
    });
  }
  return out;
}

/**
 * The district's field for the 3D Digital Twin. `ctx` carries the twin's own state: the weather now, the plant and its
 * energy, the last 24 hours, the network's segments, incidents and dig permits, the client buildings and MWC Doha's load.
 */
export function fieldView(ctx) {
  const now = ctx.now ?? Date.now();
  const weather = ctx.weather ?? climate(now);
  const bias = weather.source === "azure-maps" && weather.temperatureC != null ? weather.temperatureC - climate(now).temperatureC : 0;
  const rhBias = weather.source === "azure-maps" && weather.humidity != null ? weather.humidity - climate(now).humidity : 0;
  const fade = (ms) => Math.exp(-Math.abs(now - ms) / (6 * HOUR));
  const w = {
    clear: clearness(weather.phrase),
    outdoorAt: (ms) => climate(ms).temperatureC + bias * fade(ms),
    humidityAt: (ms) => clamp(climate(ms).humidity + rhBias * fade(ms), 5, 100),
    deccLoad: (ms) => clamp(ctx.deccLoad?.(ms) ?? 0.15, 0, 1.2),
  };
  const closureIds = (ctx.closures ?? []).map((c) => c.id);
  const closureSegment = Object.fromEntries((ctx.closures ?? []).map((c) => [c.id, c.segment]));
  const byClient = new Map();
  for (const b of ctx.buildings ?? []) for (const c of b.clients ?? []) if (!byClient.has(c)) byClient.set(c, b);
  const crewList = crews(now, { trunks: ctx.trunks ?? [], closureIds, closureSegment, buildingOf: (id) => byClient.get(id) ?? null });
  const cabs = cabinets(now, w, crewList, ctx.buildings ?? []);
  const cellList = cells(now, w, ctx.segments ?? {});
  const out = crewList.filter((c) => c.status !== "scheduled").length + ((ctx.people ?? []).some((p) => p.where === "field") ? 1 : 0);
  const power = energy(now, w, ctx, Math.min(VANS, out));
  const air = { temperatureC: round(weather.temperatureC, 1), humidity: weather.humidity ?? null, windKph: weather.windKph ?? null, gustKph: weather.gustKph ?? null, visibilityKm: weather.visibilityKm ?? null, phrase: weather.phrase ?? "", source: weather.source ?? "climatology", irradianceWm2: power.irradianceWm2 };
  const ai = insights(now, cabs, cellList, power, { nextPeak: ctx.nextPeak ?? null });
  const das = (ctx.trunks ?? []).reduce((a, t) => a + Math.round((t.lengthKm ?? 2) * 100), 0);
  const closures = ctx.closures ?? [];
  const services = (ctx.buildings ?? []).reduce((a, b) => a + (b.services ?? 0), 0);
  const down = (ctx.buildings ?? []).reduce((a, b) => a + (b.down ?? 0), 0);
  const byType = [
    { type: "exchange", label: "Exchange plant and racks", count: ctx.exchangeSensors ?? 0, alarms: ctx.plantAlarms ?? 0 },
    { type: "fibre", label: "Fibre: DAS channels and OTDR", count: das + (ctx.trunks ?? []).length, alarms: (ctx.trunks ?? []).filter((t) => t.status && t.status !== "ok").length },
    { type: "closure", label: "Manholes and splice closures", count: closures.length * 3, alarms: closures.filter((c) => c.status === "water").length },
    { type: "cabinet", label: "Street cabinets", count: cabs.length * 5, alarms: cabs.filter((c) => c.status !== "ok").length },
    { type: "cell", label: "5G small cells", count: cellList.length * 6, alarms: cellList.filter((c) => c.status !== "ok").length },
    { type: "energy", label: "Energy meters", count: 9, alarms: power.mainsOn ? 0 : 1 },
    { type: "cpe", label: "Client premises (ONTs)", count: services, alarms: down },
    { type: "weather", label: "Weather station", count: 5, alarms: 0 },
    { type: "fleet", label: "Fleet and drone telematics", count: VANS + 1, alarms: 0 },
  ];
  return {
    at: iso(now),
    cabinets: cabs,
    cells: cellList,
    energy: power,
    drone: drone(now, { incidents: ctx.incidents ?? [], permits: ctx.permits ?? [], trunks: ctx.trunks ?? [] }),
    crews: crewList,
    weather: air,
    sensors: { total: byType.reduce((a, x) => a + x.count, 0), alarms: byType.reduce((a, x) => a + x.alarms, 0), byType },
    insights: ai,
    summary: { crewsOut: out, sensors: byType.reduce((a, x) => a + x.count, 0), alarms: byType.reduce((a, x) => a + x.alarms, 0) },
  };
}
