// QNBN's Remote Fibre Test System (RFTS) and its OTDR, on the network twin. Every cable carries monitored dark fibres
// tested by the remote test unit (RTU) in the site it starts from; this module draws what that OTDR sees, physically:
// the optical length (route length plus the cable's helix and duct slack, plus the slack loops coiled in each splice
// closure's manhole), the launch connector and its dead zone, a fusion splice at every closure, Rayleigh backscatter
// sloping at the fibre's attenuation (with noise that grows as the signal nears the noise floor), the far-end
// connector's reflection, and the faults the twin simulates: a break (a Fresnel reflection, then the noise floor), a
// degrading fibre (a growing loss step, larger at 1550 nm), water in a closure. It locates a break on the ground from
// the optical distance and runs the OTDR acceptance test of a new link against QNBN's rule, with the certificate.
// The plant is real (the twin's cables, closures and manholes); traces, losses and test results are demonstration data.
import { EventEmitter } from "node:events";
import { NETWORK, networkAlong, networkTwin } from "../network-twin.js";
import { readJson, writeQueue } from "../store.js";
import { mapOf } from "../visuals.js";
import { nocFile } from "./files.js";

// ---------- the plant ----------
const SITE = new Map(NETWORK.sites.map((s) => [s.id, s]));
const SEGMENT = new Map(NETWORK.segments.map((s) => [s.id, s]));
const CLOSURES = new Map();
for (const c of [...NETWORK.closures].sort((a, b) => a.km - b.km)) {
  if (!CLOSURES.has(c.segment)) CLOSURES.set(c.segment, []);
  CLOSURES.get(c.segment).push(c);
}
// Each RTU tests the cables that start at its site, one optical-switch port each.
const BY_FROM = new Map();
for (const s of [...NETWORK.segments].sort((a, b) => a.id.localeCompare(b.id))) {
  if (!BY_FROM.has(s.from)) BY_FROM.set(s.from, []);
  BY_FROM.get(s.from).push(s.id);
}
const siteName = (id) => SITE.get(id)?.name ?? id;
const rtuOf = (siteId) => `RTU-${String(siteId).replace(/^(CO|POP|SITE|DC)-/, "").replace(/^LS-/, "")}-01`;

// ---------- small helpers ----------
const round = (v, d = 2) => (Number.isFinite(v) ? Math.round(v * 10 ** d) / 10 ** d : null);
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const clip = (text, max = 60) => String(text ?? "").replace(/\s+/g, " ").trim().slice(0, max);
const fail = (message, status = 400) => Object.assign(new Error(message), { status });
const toRad = (d) => (d * Math.PI) / 180;
function metres([lat1, lon1], [lat2, lon2]) {
  const a = Math.sin(toRad(lat2 - lat1) / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(toRad(lon2 - lon1) / 2) ** 2;
  return 6371000 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}
// The twin's own seeded generator and hash: the same closures and sensor baselines it draws.
function seeded(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}
const hash = (text) => [...String(text)].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7);
// Noise that belongs to a position on the fibre (the OTDR's own sample), so a zoomed trace matches the overview.
function mix(a, b) {
  let h = (a ^ Math.imul((b + 0x9e3779b9) | 0, 0x85ebca6b)) >>> 0;
  h = Math.imul(h ^ (h >>> 16), 0x7feb352d) >>> 0;
  h = Math.imul(h ^ (h >>> 15), 0x846ca68b) >>> 0;
  return (h ^ (h >>> 16)) >>> 0;
}
const unit = (h) => (h + 0.5) / 4294967296;
// A seed from a name, well mixed (similar names get unrelated numbers).
const rng = (text) => seeded(mix(hash(text), 0x2c1b3c6d));
const gauss = (seed, i) => Math.sqrt(-2 * Math.log(unit(mix(seed, 2 * i)))) * Math.cos(2 * Math.PI * unit(mix(seed, 2 * i + 1)));

// ---------- the physics ----------
export const WAVELENGTHS = [1310, 1550];
// G.652.D single-mode fibre: group index, attenuation and the Rayleigh backscatter coefficient (dB for a 1 ns pulse).
const IOR = { 1310: 1.4677, 1550: 1.4682 };
const ATTENUATION = { 1310: [0.33, 0.35], 1550: [0.19, 0.21] };
const BACKSCATTER = { 1310: -79.4, 1550: -81.6 };
// The display scale (5·log10 of the backscattered power, so the slope reads as one-way loss): the noise floor sits at
// FLOOR dB, the backscatter after the launch at FLOOR + the dynamic range, the receiver saturates HEADROOM above that.
const FLOOR = 2;
const HEADROOM = 7;
// [pulse width ns, dynamic range at 1550 nm with the RFTS's 30-second averaging, dB]; 1310 nm has 1.5 dB less.
const PULSES = [
  [10, 20],
  [30, 24.5],
  [100, 28.5],
  [300, 32],
  [1000, 36],
  [3000, 39.5],
];
// Half a pulse's length in the fibre: c / n / 2, in km per ns.
const NS_KM = 0.0001021;
const MAX_POINTS = 800;
const DR_1310 = 1.5;
// QNBN's acceptance rule (qnbn-facts.js) and the per-event limits of its acceptance specification.
export const ACCEPTANCE_RULE = {
  perConnectorDb: 0.3,
  perKmDb: 0.7,
  spliceMaxDb: 0.1,
  connectorMaxDb: 0.5,
  returnLossMinDb: 35,
  text: "Link loss under 0.3 dB per connector plus 0.7 dB/km at 1310 and 1550 nm, in both directions; every splice at most 0.10 dB and every connector at most 0.5 dB (bidirectional average); return loss of every reflective event at least 35 dB.",
};

/** The pulse an OTDR picks for a fibre: long enough for the distance range and for the loss (the end 6 dB above the noise). */
function pulseFor(lossDb, rangeKm, wavelength) {
  const byRange = rangeKm <= 2 ? 10 : rangeKm <= 5 ? 30 : rangeKm <= 20 ? 100 : rangeKm <= 40 ? 300 : rangeKm <= 100 ? 1000 : 3000;
  const dr = (p) => p[1] - (wavelength === 1310 ? DR_1310 : 0);
  const byLoss = PULSES.find((p) => dr(p) >= lossDb + 6) ?? PULSES.at(-1);
  const pick = PULSES.find((p) => p[0] >= Math.max(byRange, byLoss[0])) ?? PULSES.at(-1);
  return { ns: pick[0], dr: pick[1] };
}
const standardRange = (km) => [2, 5, 10, 20, 40, 60, 80, 100, 120, 160].find((r) => r >= km * 1.25) ?? 160;
const pulseText = (ns) => (ns >= 1000 ? `${ns / 1000} µs` : `${ns} ns`);

// ---------- one cable's fibre, as built ----------
const MODELS = new Map();
const MONITORED = { trunk: 4, "long-haul": 2, metro: 2, access: 1 };

/** The physical model of a cable's monitored fibre: slack, loops, splices, connectors, attenuation, its RTU. */
function modelOf(segmentId) {
  const key = String(segmentId ?? "").trim().toUpperCase();
  if (MODELS.has(key)) return MODELS.get(key);
  const s = SEGMENT.get(key);
  if (!s) return null;
  const rand = rng(`${s.id}:rfts`);
  // Helix and duct slack: the fibre is 1.5-2.5% longer than the route; the as-built records know it to about ±0.08%.
  const slack = 0.015 + rand() * 0.01;
  const slackRecord = slack + (rand() - 0.5) * 0.0016;
  const grade = rand();
  const grade1310 = clamp(grade + (rand() - 0.5) * 0.3, 0, 1);
  let loops = 0;
  const closures = (CLOSURES.get(s.id) ?? []).map((c) => {
    const r = rng(`${c.id}:splice`);
    // 15-30 m of slack coiled in the manhole (the records round it to 5 m); the splice sits in the middle of the loop.
    const loopKm = (15 + r() * 15) / 1000;
    const loopRecordKm = Math.max(15, Math.round((loopKm * 1000) / 5) * 5) / 1000;
    const loss = 0.02 + 0.075 * r() ** 1.6;
    const mismatch = (r() - 0.5) * 0.05;
    const optKm = c.km * (1 + slack) + loops + loopKm / 2;
    loops += loopKm;
    return { id: c.id, km: c.km, manhole: c.manhole, lat: c.lat, lon: c.lon, loopKm, loopRecordKm, optKm, loss: { 1310: Math.min(0.1, loss * (0.9 + 0.18 * r())), 1550: loss }, mismatch: { 1310: mismatch * 0.8, 1550: mismatch } };
  });
  const connector = () => {
    const loss = 0.18 + rand() * 0.16;
    return { loss: { 1310: loss, 1550: Math.max(0.12, loss - 0.015 + rand() * 0.03) }, refl: -(48 + rand() * 7) };
  };
  const launch = connector();
  const far = connector();
  const opticalKm = s.lengthKm * (1 + slack) + loops;
  const count = MONITORED[s.tier] ?? 1;
  const ports = BY_FROM.get(s.from) ?? [s.id];
  // The twin's own loss sensor starts here (network-twin.js load): the live value is read against it.
  const sensorBase = round(0.21 + seeded(hash(`${s.id}:otdr`))() * 0.05, 3);
  const year = 2013 + (hash(s.id) % 11);
  const model = {
    id: s.id,
    segment: s,
    lengthKm: s.lengthKm,
    slack,
    slackRecord,
    closures,
    loopsKm: loops,
    launch,
    far,
    opticalKm,
    alpha: { 1310: ATTENUATION[1310][0] + 0.02 * grade1310, 1550: ATTENUATION[1550][0] + 0.02 * grade },
    sensorBase,
    rtu: { id: rtuOf(s.from), site: s.from, siteName: siteName(s.from), port: ports.indexOf(s.id) + 1, ports: ports.length },
    fibres: Array.from({ length: count }, (_, i) => s.fibres - count + 1 + i),
    referenceAt: `${year}-${String(1 + (hash(`${s.id}:m`) % 12)).padStart(2, "0")}-${String(1 + (hash(`${s.id}:d`) % 27)).padStart(2, "0")}T10:30:00+03:00`,
    displayKm: round(opticalKm * 1.06 + 0.25, 3),
    rangeKm: standardRange(opticalKm),
  };
  MODELS.set(key, model);
  return model;
}

/** Optical km from the cable's `from` end of a point `km` along its route. */
function opticalFromA(m, km) {
  let loops = 0;
  for (const c of m.closures) {
    if (c.km < km - 1e-9) loops += c.loopKm;
    else if (Math.abs(c.km - km) <= 1e-9) loops += c.loopKm / 2;
  }
  return km * (1 + m.slack) + loops;
}

/**
 * Route km from one end of an optical distance measured from that end, read the way the RFTS does: minus the slack
 * loops recorded before it, divided by the recorded slack factor (a point inside a loop is in that closure's manhole).
 */
function routeFrom(m, opt, fromB = false) {
  const list = fromB ? [...m.closures].reverse() : m.closures;
  let loops = 0;
  const kept = [];
  for (const c of list) {
    const km = fromB ? m.lengthKm - c.km : c.km;
    const start = km * (1 + m.slackRecord) + loops;
    if (opt < start) break;
    if (opt <= start + c.loopRecordKm) return { km, loopsKm: loops, loops: kept.length, inClosure: c };
    loops += c.loopRecordKm;
    kept.push(c);
  }
  return { km: clamp((opt - loops) / (1 + m.slackRecord), 0, m.lengthKm), loopsKm: loops, loops: kept.length, inClosure: null };
}

// ---------- what the twin says is wrong ----------
const liveState = () => networkTwin.view();
// A water ingress or a degrading fibre grows: 0.8 dB when it is first seen, towards 2.5 dB within the hour.
const growth = (since, now) => 0.8 + 1.7 * (1 - Math.exp(-(since ? Math.max(0, now - since) / 60_000 : 10) / 12));

/** The faults on a cable in the twin's view: its status and fault km, closures taking water, when each started, its sensor. */
function faultsOf(segmentId, state) {
  const seg = (state?.segments ?? []).find((x) => x.id === segmentId) ?? null;
  const active = (state?.incidents ?? []).filter((i) => i.status !== "resolved");
  const since = (kind, target) => {
    const i = active.find((x) => x.kind === kind && x.target === target);
    return i?.at ? Date.parse(i.at) : null;
  };
  const water = (state?.closures ?? []).filter((c) => c.segment === segmentId && c.status === "water").map((c) => ({ id: c.id, humidity: c.humidity ?? null, since: since("water", c.id) }));
  const sensor = state?.live?.sensors?.[segmentId]?.lossDbPerKm;
  return {
    status: seg?.status ?? "ok",
    faultKm: Number.isFinite(seg?.faultKm) ? seg.faultKm : null,
    water,
    sinceDegrade: since("degrade", segmentId),
    sensor: Number.isFinite(sensor) ? sensor : null,
    incident: active.find((i) => i.target === segmentId || water.some((w) => w.id === i.target)) ?? null,
  };
}

/** The fibre's attenuation now: as built, moved by the twin's live loss sensor (within the fibre's physical range). */
function alphaOf(m, wavelength, sensor = null) {
  const [lo, hi] = ATTENUATION[wavelength];
  return Number.isFinite(sensor) ? clamp(m.alpha[wavelength] + (sensor - m.sensorBase) * 0.1, lo, hi) : m.alpha[wavelength];
}

/** The events along the fibre from the `from` end (positions in optical km), with the faults; `reference` = as built. */
function physicalOf(m, f, now, reference = false) {
  const events = m.closures.map((c) => ({ type: "splice", posA: c.optKm, loss: { ...c.loss }, mismatch: { ...c.mismatch }, closure: c, fault: null, note: null }));
  let cut = null;
  if (!reference) {
    for (const w of f.water) {
      const e = events.find((x) => x.closure.id === w.id);
      if (!e) continue;
      const g = growth(w.since, now);
      e.loss = { 1310: e.loss[1310] + g * 0.6, 1550: e.loss[1550] + g };
      e.fault = "water";
      e.note = `Water ingress in ${w.id}${w.humidity ? ` (humidity ${Math.round(w.humidity)}%)` : ""}: splice loss up ${g.toFixed(2)} dB and rising`;
    }
    if (f.status === "degraded" && f.faultKm != null) {
      const g = growth(f.sinceDegrade, now);
      const near = events.find((x) => Math.abs(x.closure.km - f.faultKm) <= 0.15);
      if (near) {
        near.loss = { 1310: near.loss[1310] + g * 0.55, 1550: near.loss[1550] + g };
        near.fault = "stressed";
        near.note = `Stressed splice in ${near.closure.id}: loss up ${g.toFixed(2)} dB at 1550 nm and rising`;
      } else {
        events.push({ type: "bend", posA: opticalFromA(m, f.faultKm), loss: { 1310: g * 0.32, 1550: g }, mismatch: { 1310: 0, 1550: 0 }, closure: null, fault: "bend", note: `Macrobend or crushed duct: ${g.toFixed(2)} dB at 1550 nm, ${(g * 0.32).toFixed(2)} dB at 1310 nm` });
      }
    }
    if (f.status === "cut" && f.faultKm != null) {
      const r = rng(`${m.id}:break:${f.faultKm}`);
      cut = { posA: opticalFromA(m, f.faultKm), refl: -(13.6 + r() * 1.2), km: f.faultKm };
    }
  }
  events.sort((a, b) => a.posA - b.posA);
  return { events, cut };
}

/** The same events as the OTDR at one end sees them, at one wavelength: positions from that end, apparent losses. */
function viewFrom(m, phys, wavelength, reverse) {
  const L = m.opticalKm;
  const at = (posA) => (reverse ? L - posA : posA);
  const sign = reverse ? -1 : 1;
  const near = reverse ? m.far : m.launch;
  const far = reverse ? m.launch : m.far;
  const list = phys.events.map((e) => ({ ...e, km: at(e.posA), lossDb: e.loss[wavelength] + sign * e.mismatch[wavelength], reflectanceDb: null })).sort((a, b) => a.km - b.km);
  const cutKm = phys.cut ? at(phys.cut.posA) : null;
  return {
    launch: { type: "launch", km: 0, lossDb: near.loss[wavelength], reflectanceDb: near.refl },
    events: cutKm == null ? list : list.filter((e) => e.km < cutKm - 0.0005),
    terminal: cutKm == null ? { type: "end", km: L, lossDb: far.loss[wavelength], reflectanceDb: far.refl } : { type: "break", km: cutKm, lossDb: null, reflectanceDb: phys.cut.refl, fault: "break" },
  };
}

/**
 * The OTDR trace (≤ 800 points, [km, dB]) of a fibre: backscatter from `top` sloping at `alpha`, a step at each event
 * (spread over the pulse), reflections (height from the reflectance, clipped where the receiver saturates, decaying
 * after the pulse), Gaussian noise of the averaged acquisition added to the backscattered power, then the log scale.
 * `window` [startKm, endKm] resamples part of it at full resolution (the same noise at the same place).
 */
function synth({ launch, events, terminal, alpha, wavelength, pulse, averaging = 1, seed, rangeKm, window = null, maxPoints = MAX_POINTS }) {
  const w = Math.max(0.0005, pulse.ns * NS_KM);
  const top = FLOOR + pulse.dr - (wavelength === 1310 ? DR_1310 : 0);
  const sat = top + HEADROOM;
  const bsPulse = BACKSCATTER[wavelength] + 10 * Math.log10(pulse.ns);
  const sigma = 1 / Math.sqrt(averaging);
  const spacing = Math.max(0.00025, w / 2);
  const steps = events.filter((e) => Number.isFinite(e.lossDb));
  const level = (x) => {
    if (x < 0 || x > terminal.km) return -Infinity;
    let y = top - alpha * x;
    for (const e of steps) {
      const start = e.reflectanceDb != null ? e.km + w : e.km;
      if (x > start) y -= e.lossDb * Math.min(1, (x - start) / w);
    }
    return y;
  };
  const peaks = [launch, ...events.filter((e) => e.reflectanceDb != null), terminal]
    .filter((e) => e && e.reflectanceDb != null)
    .map((e) => {
      const first = e === launch;
      const before = first ? top : level(Math.max(0, e.km - 1e-6));
      const y = first ? sat : Math.min(sat, before + 5 * Math.log10(1 + 10 ** ((e.reflectanceDb - bsPulse) / 10)));
      return { km: e.km, width: first ? 1.2 * w : w, tau: first ? 0.3 * w : 0.45 * w, p: 10 ** ((y - FLOOR) / 5) };
    });
  const power = (x) => {
    const y = level(x);
    let p = y === -Infinity ? 0 : 10 ** ((y - FLOOR) / 5);
    for (const k of peaks) {
      if (x < k.km) continue;
      const d = x - k.km;
      p += d <= k.width ? k.p : k.p * Math.exp(-(d - k.width) / k.tau);
    }
    return p;
  };
  const sample = (x) => {
    const i = Math.round(x / spacing);
    const v = power(x) + gauss(seed, i) * sigma;
    const low = sigma * (0.22 + 0.1 * unit(mix(seed ^ 0x5bd1e995, i)));
    return Math.min(sat + 0.3, FLOOR + 5 * Math.log10(Math.max(v, low)) + 0.004 * gauss(seed ^ 0x2545f491, i));
  };
  const x0 = clamp(window ? window[0] : 0, 0, rangeKm);
  const x1 = Math.max(x0 + 0.002, clamp(window ? window[1] : rangeKm, 0, rangeKm));
  const marks = [];
  for (const e of [launch, ...events, terminal]) {
    if (!e) continue;
    const offsets = e.reflectanceDb != null ? [-spacing, 0, w * 0.5, w, w * 1.6, w * 3, w * 6] : [-spacing, 0, w * 0.5, w, w + spacing];
    for (const d of offsets) if (e.km + d >= x0 && e.km + d <= x1) marks.push(e.km + d);
  }
  const n = Math.max(120, maxPoints - marks.length - 1);
  const xs = [...Array.from({ length: n + 1 }, (_, i) => x0 + ((x1 - x0) * i) / n), ...marks].sort((a, b) => a - b);
  const points = [];
  for (const x of xs) if (!points.length || x - points.at(-1)[0] > 1e-7) points.push([x, 0]);
  return points.slice(0, maxPoints).map(([x]) => [round(x, 5), round(sample(x), 3)]);
}

// ---------- the RFTS trace of a cable ----------
const segmentOf = (id) => {
  const s = SEGMENT.get(String(id ?? "").trim().toUpperCase());
  if (!s) throw fail(`No cable ${clip(id, 30) || "(none)"} on QNBN's network`, 404);
  return s;
};
const wavelengthOf = (value) => {
  const w = Number(value ?? 1550);
  if (!WAVELENGTHS.includes(w)) throw fail("The wavelength is 1310 or 1550 nm", 400);
  return w;
};
const originOf = (s, from) => {
  const id = from ? String(from).trim().toUpperCase() : s.from;
  if (id !== s.from && id !== s.to) throw fail(`${s.id} runs between ${siteName(s.from)} and ${siteName(s.to)}: measure it from one of them`, 400);
  return id;
};
/** When the RTU last tested the cable's port: continuously while it is in fault, else on its round of the ports. */
function acquiredAt(m, faulty, now) {
  const sec = Math.floor(now / 1000);
  const cycle = faulty ? 20 : m.rtu.ports * 45 + 60;
  const offset = hash(`${m.id}:cycle`) % cycle;
  return (Math.floor((sec - offset) / cycle) * cycle + offset) * 1000;
}

/**
 * A cable's live OTDR trace from one end (`from`: its `from` site by default) at 1310 or 1550 nm, with the as-built
 * reference trace, the events (launch, a splice at every closure, bends, a break, the end), the losses and the fault.
 * `state` is the twin's view (default: live); `startKm`/`endKm` zoom on part of it at full resolution.
 */
export function traceFor(segmentId, { wavelength = 1550, from = null, state = liveState(), now = Date.now(), startKm = null, endKm = null } = {}) {
  const s = segmentOf(segmentId);
  const m = modelOf(s.id);
  const lambda = wavelengthOf(wavelength);
  const origin = originOf(s, from);
  const reverse = origin !== s.from;
  const f = faultsOf(s.id, state);
  const live = viewFrom(m, physicalOf(m, f, now), lambda, reverse);
  const ref = viewFrom(m, physicalOf(m, f, now, true), lambda, reverse);
  const alpha = alphaOf(m, lambda, f.sensor);
  const refLoss = m.alpha[lambda] * m.opticalKm + ref.events.reduce((sum, e) => sum + e.lossDb, 0);
  const pulse = pulseFor(refLoss, m.rangeKm, lambda);
  const faulty = f.status === "cut" || f.status === "degraded" || f.water.length > 0;
  const at = acquiredAt(m, faulty, now);
  const window = Number.isFinite(Number(startKm)) && Number.isFinite(Number(endKm)) && startKm !== null && endKm !== null && Number(endKm) > Number(startKm) ? [Number(startKm), Number(endKm)] : null;
  const seed = hash(`${s.id}:${origin}:${lambda}:${at}`);
  const points = synth({ ...live, alpha, wavelength: lambda, pulse, averaging: 1, seed, rangeKm: m.displayKm, window });
  const baseline = synth({ ...ref, alpha: m.alpha[lambda], wavelength: lambda, pulse, averaging: 6, seed: hash(`${s.id}:${origin}:${lambda}:reference`), rangeKm: m.displayKm, window });
  const routeOf = (km) => round(routeFrom(m, km, reverse).km, 3);
  const cableOf = (routeKm) => round(reverse ? m.lengthKm - routeKm : routeKm, 3);
  const refBy = new Map(ref.events.map((e) => [e.closure?.id ?? `${e.type}:${round(e.km, 3)}`, e]));
  const nearestClosure = (cableKm) => [...m.closures].sort((a, b) => Math.abs(a.km - cableKm) - Math.abs(b.km - cableKm))[0] ?? null;
  const w = Math.max(0.0005, pulse.ns * NS_KM);
  const events = [
    { ...live.launch, routeKm: 0, cableKm: reverse ? m.lengthKm : 0, closureId: null, manhole: null, note: `ODF at ${siteName(origin)} · ${m.rtu.id} port ${m.rtu.port} · dead zone ${Math.round(Math.max(3, 2.3 * w * 1000))} m` },
    ...live.events.map((e) => {
      const r = refBy.get(e.closure?.id ?? "");
      const routeKm = e.closure ? round(reverse ? m.lengthKm - e.closure.km : e.closure.km, 3) : routeOf(e.km);
      return { type: e.type, km: e.km, lossDb: e.lossDb, reflectanceDb: null, routeKm, cableKm: cableOf(routeKm), closureId: e.closure?.id ?? null, manhole: e.closure?.manhole ?? null, note: e.note ?? (e.lossDb < 0 ? "Gainer: the fibres either side backscatter differently (read the bidirectional average)" : null), fault: e.fault ?? null, baselineLossDb: r ? r.lossDb : 0 };
    }),
    live.terminal.type === "end"
      ? { ...live.terminal, lossDb: null, routeKm: m.lengthKm, cableKm: reverse ? 0 : m.lengthKm, closureId: null, manhole: null, note: `Far-end connector at the ODF in ${siteName(reverse ? s.from : s.to)}: end of fibre` }
      : (() => {
          const routeKm = routeOf(live.terminal.km);
          const near = nearestClosure(cableOf(routeKm));
          return { ...live.terminal, routeKm, cableKm: cableOf(routeKm), closureId: near?.id ?? null, manhole: near?.manhole ?? null, note: `Fibre break: Fresnel reflection ${live.terminal.reflectanceDb.toFixed(1)} dB, no light beyond (the reference reaches ${m.opticalKm.toFixed(3)} km)` };
        })(),
  ].map((e, n) => ({
    n,
    km: round(e.km, 4),
    routeKm: e.routeKm,
    cableKm: e.cableKm,
    type: e.type,
    lossDb: round(e.lossDb, 3),
    reflectanceDb: round(e.reflectanceDb, 1),
    closureId: e.closureId ?? null,
    manhole: e.manhole ?? null,
    note: e.note ?? null,
    fault: e.fault ?? null,
    baselineLossDb: e.baselineLossDb != null ? round(e.baselineLossDb, 3) : null,
    deltaDb: e.baselineLossDb != null && e.lossDb != null ? round(e.lossDb - e.baselineLossDb, 3) : null,
  }));
  const end = live.terminal.km;
  const totalLossDb = alpha * end + live.events.reduce((sum, e) => sum + e.lossDb, 0);
  const fault = events.find((e) => e.fault) ?? null;
  return {
    segmentId: s.id,
    name: s.name,
    tier: s.tier,
    fibres: s.fibres,
    from: origin,
    fromName: siteName(origin),
    to: reverse ? s.from : s.to,
    toName: siteName(reverse ? s.from : s.to),
    wavelength: lambda,
    status: f.status === "ok" && f.water.length ? "water" : f.status,
    opticalKm: round(m.opticalKm, 4),
    routeKm: s.lengthKm,
    slackPct: round(m.slack * 100, 2),
    loopsM: Math.round(m.loopsKm * 1000),
    attenuationDbKm: round(alpha, 4),
    totalLossDb: round(totalLossDb, 3),
    linkLossDb: live.terminal.type === "end" ? round(totalLossDb + live.launch.lossDb + live.terminal.lossDb, 3) : null,
    referenceLossDb: round(refLoss, 3),
    deltaDb: live.terminal.type === "end" ? round(totalLossDb - refLoss, 3) : null,
    points,
    baseline,
    events,
    fault,
    watch: f.status === "at_risk" && f.faultKm != null ? { cableKm: f.faultKm, km: round(reverse ? m.opticalKm - opticalFromA(m, f.faultKm) : opticalFromA(m, f.faultKm), 4), note: `DAS: excavation at route km ${(reverse ? s.lengthKm - f.faultKm : f.faultKm).toFixed(2)}, no optical change yet` } : null,
    summary: traceSummary({ s, origin, lambda, events, fault, totalLossDb, m, status: f.status }),
    acquisition: { at: new Date(at).toISOString(), mode: faulty ? "fault (continuous)" : "routine", rtu: m.rtu.id, rtuSite: m.rtu.siteName, port: m.rtu.port, fibre: `F${m.fibres.at(-1)}`, fibres: m.fibres.map((n) => `F${n}`), pulseNs: pulse.ns, pulse: pulseText(pulse.ns), rangeKm: m.rangeKm, averagingS: 30, ior: IOR[lambda], sampleM: round(Math.max(0.25, w * 500), 2), deadZones: { eventM: round(Math.max(0.8, 1.2 * w * 1000), 1), attenuationM: round(Math.max(3, 2.3 * w * 1000), 1) }, dynamicRangeDb: round(pulse.dr - (lambda === 1310 ? DR_1310 : 0), 1) },
    reference: { at: m.referenceAt, label: "As-built reference (acceptance)", averagingS: 180 },
    window: { startKm: round(window ? window[0] : 0, 4), endKm: round(window ? window[1] : m.displayKm, 4), fullKm: m.displayKm },
    scale: { floorDb: FLOOR, topDb: round(FLOOR + pulse.dr - (lambda === 1310 ? DR_1310 : 0), 2), saturationDb: round(FLOOR + pulse.dr - (lambda === 1310 ? DR_1310 : 0) + HEADROOM, 2) },
  };
}

function traceSummary({ s, origin, lambda, events, fault, totalLossDb, m, status }) {
  const fromName = siteName(origin);
  if (fault?.type === "break") return `Break at ${fault.km.toFixed(3)} km from ${fromName} (route km ${fault.routeKm.toFixed(2)}${fault.manhole ? `, near ${fault.manhole}` : ""}): Fresnel reflection ${fault.reflectanceDb} dB, no light beyond.`;
  if (fault?.type === "bend") return `Loss step of ${fault.lossDb.toFixed(2)} dB at ${fault.km.toFixed(3)} km from ${fromName} (route km ${fault.routeKm.toFixed(2)}) at ${lambda} nm: macrobend or a crushed duct, still growing.`;
  if (fault) return `Splice loss at ${fault.closureId} (${fault.manhole}) up ${fault.deltaDb.toFixed(2)} dB at ${lambda} nm: ${fault.fault === "water" ? "water in the closure" : "a stressed splice"}, still growing.`;
  const splices = events.filter((e) => e.type === "splice");
  const largest = splices.reduce((max, e) => Math.max(max, e.lossDb ?? 0), 0);
  return `${status === "at_risk" ? "No optical change yet (DAS alert on the route). " : "Normal. "}${totalLossDb.toFixed(2)} dB over ${m.opticalKm.toFixed(3)} km at ${lambda} nm; ${splices.length} splice${splices.length === 1 ? "" : "s"}${splices.length ? ` (largest ${largest.toFixed(2)} dB)` : ""} as on the reference; end reflection at the ODF in ${siteName(origin === s.from ? s.to : s.from)}.`;
}

// ---------- locating a break on the ground ----------

/**
 * Where a break (or a degradation, or a closure taking water) is on the ground: the optical distance the OTDR measures
 * from `from` (and from the other end), mapped back to the route with the as-built records (minus the slack loops before
 * it, divided by the slack factor), placed along the cable, with its accuracy (±(0.5% of the distance + 15 m), tighter
 * from both ends), the nearest closure and manhole, dig permits nearby and the likely cause. Null when the cable is sound.
 */
export function locateBreak(segmentId, { from = null, state = liveState(), now = Date.now() } = {}) {
  const s = segmentOf(segmentId);
  const m = modelOf(s.id);
  const origin = originOf(s, from);
  const f = faultsOf(s.id, state);
  let kind;
  let cableKm;
  let closure = null;
  if (f.status === "cut" && f.faultKm != null) [kind, cableKm] = ["break", f.faultKm];
  else if (f.status === "degraded" && f.faultKm != null) {
    // A stressed splice shows at its closure (the trace's step is there); a bend or a crushed duct where it is.
    closure = m.closures.find((c) => Math.abs(c.km - f.faultKm) <= 0.15) ?? null;
    [kind, cableKm] = ["degradation", closure ? closure.km : f.faultKm];
  } else if (f.water.length) {
    closure = m.closures.find((c) => c.id === f.water[0].id) ?? null;
    if (!closure) return null;
    [kind, cableKm] = ["water", closure.km];
  } else return null;
  // The OTDR reads the optical distance to within a metre or two (the traces show the same figure); what limits the
  // location on the ground is how well the as-built records know the slack, which the accuracy band allows for.
  const dA = closure ? closure.optKm : opticalFromA(m, cableKm);
  const dB = m.opticalKm - dA;
  const readA = routeFrom(m, dA);
  const readB = routeFrom(m, dB, true);
  const kmA = readA.km;
  const kmB = m.lengthKm - readB.km;
  const accA = 0.005 * dA * 1000 + 15;
  const accB = 0.005 * dB * 1000 + 15;
  const wA = 1 / accA ** 2;
  const wB = 1 / accB ** 2;
  const kmBoth = (kmA * wA + kmB * wB) / (wA + wB);
  const accBoth = 1 / Math.sqrt(wA + wB);
  const fromA = origin === s.from;
  const read = fromA ? readA : readB;
  const single = { opticalKm: fromA ? dA : dB, routeKm: read.km, cableKm: fromA ? kmA : kmB, accuracyM: fromA ? accA : accB };
  const point = networkAlong(s.points, single.cableKm).point.map((v) => round(v, 6));
  const pointBoth = networkAlong(s.points, kmBoth).point.map((v) => round(v, 6));
  const near = [...m.closures].sort((a, b) => Math.abs(a.km - kmBoth) - Math.abs(b.km - kmBoth))[0] ?? null;
  const nearest = near ? { closureId: near.id, manhole: near.manhole, distanceM: Math.round(Math.abs(near.km - kmBoth) * 1000), cableKm: near.km, side: near.km <= kmBoth ? `towards ${siteName(s.to)}` : `towards ${siteName(s.from)}`, lat: near.lat, lon: near.lon } : null;
  const permitsNearby = NETWORK.permits
    .filter((p) => p.segment === s.id)
    .map((p) => ({ id: p.id, holder: p.holder, distanceM: Math.round(metres([p.lat, p.lon], pointBoth)), alongM: Math.round(Math.abs(p.km - kmBoth) * 1000), cableKm: p.km, lat: p.lat, lon: p.lon }))
    .filter((p) => p.alongM <= 1500)
    .sort((a, b) => a.alongM - b.alongM);
  const fault = traceFor(s.id, { wavelength: 1550, from: origin, state, now, startKm: Math.max(0, single.opticalKm - 0.05), endKm: single.opticalKm + 0.05 }).fault;
  const fault1310 = kind === "break" ? null : traceFor(s.id, { wavelength: 1310, from: origin, state, now, startKm: Math.max(0, single.opticalKm - 0.05), endKm: single.opticalKm + 0.05 }).fault;
  const ratio = fault && fault1310 && fault1310.deltaDb > 0 ? round(fault.deltaDb / fault1310.deltaDb, 1) : null;
  return {
    segmentId: s.id,
    name: s.name,
    kind,
    status: f.status === "ok" && f.water.length ? "water" : f.status,
    from: origin,
    fromName: siteName(origin),
    to: fromA ? s.to : s.from,
    toName: siteName(fromA ? s.to : s.from),
    opticalKm: round(single.opticalKm, 4),
    routeKm: round(single.routeKm, 3),
    cableKm: round(single.cableKm, 3),
    point,
    accuracyM: Math.round(single.accuracyM),
    mapping: {
      slackPct: round(m.slackRecord * 100, 2),
      loops: read.loops,
      loopsM: Math.round(read.loopsKm * 1000),
      inClosure: read.inClosure ? read.inClosure.id : null,
      text: read.inClosure ? `${single.opticalKm.toFixed(3)} km of fibre ends inside the slack loop of ${read.inClosure.id} (${read.inClosure.manhole})` : `${single.opticalKm.toFixed(3)} km of fibre − ${read.loops} slack loop${read.loops === 1 ? "" : "s"} (${Math.round(read.loopsKm * 1000)} m) = ${(single.opticalKm - read.loopsKm).toFixed(3)} km ÷ ${(1 + m.slackRecord).toFixed(4)} (helix and duct slack) = ${single.routeKm.toFixed(3)} km of route`,
    },
    nearest,
    fromBothEnds: {
      fromA: { site: s.from, siteName: siteName(s.from), opticalKm: round(dA, 4), routeKm: round(kmA, 3), accuracyM: Math.round(accA) },
      fromB: { site: s.to, siteName: siteName(s.to), opticalKm: round(dB, 4), routeKm: round(readB.km, 3), accuracyM: Math.round(accB) },
      routeKm: round(fromA ? kmBoth : m.lengthKm - kmBoth, 3),
      cableKm: round(kmBoth, 3),
      point: pointBoth,
      accuracyM: Math.round(accBoth),
    },
    permitsNearby,
    lossDb: fault?.deltaDb ?? null,
    lossRatio1550to1310: ratio,
    reflectanceDb: kind === "break" ? (fault?.reflectanceDb ?? null) : null,
    likelyCause: causeOf({ kind, s, closure, nearest, permitsNearby, ratio, f }),
    incident: f.incident ? { id: f.incident.id, title: f.incident.title, at: f.incident.at, missionId: f.incident.missionId ?? null } : null,
    at: new Date(now).toISOString(),
  };
}

function causeOf({ kind, s, closure, nearest, permitsNearby, ratio, f }) {
  if (kind === "water") {
    const humidity = f.water[0]?.humidity;
    return `Water ingress in splice closure ${closure.id} (${closure.manhole})${humidity ? `, humidity ${Math.round(humidity)}%` : ""}: a failed seal after rain; re-enter, dry and reseal before the fibres fail`;
  }
  if (kind === "degradation") {
    if (nearest && nearest.distanceM <= 150) return `Stressed splice or a fibre trapped in closure ${nearest.closureId} (${nearest.manhole}): the loss is rising at the closure`;
    return `Crushed duct or a macrobend${ratio ? `: the loss at 1550 nm is ${ratio}× the loss at 1310 nm, the signature of a bend` : ""}; near ${nearest?.manhole ?? "the route"}`;
  }
  const close = permitsNearby.find((p) => p.distanceM <= 600);
  if (close) return `Third-party excavation: ${close.holder} (permit ${close.id}) is working ${close.distanceM} m from the break`;
  if (nearest && nearest.distanceM <= 30) return `Break at closure ${nearest.closureId} (${nearest.manhole}): damage in the manhole or to the closure itself`;
  if (permitsNearby.length) return `Excavation likely: permit ${permitsNearby[0].id} (${permitsNearby[0].holder}) is ${permitsNearby[0].distanceM} m away; check for digging outside the permit area`;
  return `Unpermitted excavation or civil works on ${s.id}: no dig permit on file within 1.5 km of the break`;
}

/** The locator on a map: the cable, the break with its accuracy rings, the nearest manhole and the permits nearby. */
export function locatorMap(loc) {
  if (!loc) return null;
  const s = SEGMENT.get(loc.segmentId);
  const both = loc.fromBothEnds;
  const [lat, lon] = both.point;
  const coords = [both.point, loc.point, loc.nearest ? [loc.nearest.lat, loc.nearest.lon] : null, ...loc.permitsNearby.slice(0, 3).map((p) => [p.lat, p.lon])].filter(Boolean);
  const lats = coords.map((c) => c[0]);
  const lons = coords.map((c) => c[1]);
  const mid = [(Math.min(...lats) + Math.max(...lats)) / 2, (Math.min(...lons) + Math.max(...lons)) / 2];
  const halfLat = Math.max(((Math.max(...lats) - Math.min(...lats)) / 2) * 1.35, 1.6 / 110.574);
  const halfLon = Math.max(((Math.max(...lons) - Math.min(...lons)) / 2) * 1.35, 1.6 / (111.32 * Math.cos(toRad(mid[0]))));
  const label = { break: "Break", degradation: "Loss rising", water: "Water ingress" }[loc.kind];
  const tone = loc.kind === "break" ? "cut" : loc.kind === "water" ? "water" : "warn";
  return mapOf(`${label} on ${s.id} · ±${both.accuracyM} m`, {
    bbox: [mid[1] - halfLon, mid[0] - halfLat, mid[1] + halfLon, mid[0] + halfLat],
    lines: [{ id: s.id, points: s.points, tone, label: s.id, dashed: loc.kind === "break" }],
    points: [
      ...[s.from, s.to].map((id) => SITE.get(id)).filter(Boolean).map((x) => ({ id: x.id, lat: x.lat, lon: x.lon, kind: "site", tone: "info", label: x.name })),
      ...(loc.nearest ? [{ id: loc.nearest.closureId, lat: loc.nearest.lat, lon: loc.nearest.lon, kind: "closure", tone: "warn", label: loc.nearest.manhole, detail: `${loc.nearest.closureId} · ${loc.nearest.distanceM} m from the fault` }] : []),
      ...loc.permitsNearby.slice(0, 4).map((p) => ({ id: p.id, lat: p.lat, lon: p.lon, kind: "permit", tone: "risk", label: p.id, detail: `${p.holder} · ${p.distanceM} m from the fault` })),
      { id: `${s.id}-fault`, lat, lon, kind: "fault", tone: loc.kind === "break" ? "bad" : "warn", label: `${label} ±${both.accuracyM} m`, detail: loc.likelyCause, pulse: true },
    ],
    rings: [
      { lat: loc.point[0], lon: loc.point[1], km: loc.accuracyM / 1000, tone: "warn" },
      { lat, lon, km: both.accuracyM / 1000, tone: loc.kind === "break" ? "bad" : "warn" },
    ],
    legend: [
      { tone, label: `${s.id} · ${s.fibres}-fibre ${s.tier}` },
      { tone: loc.kind === "break" ? "bad" : "warn", label: `${label} ±${both.accuracyM} m (both ends)`, kind: "fault" },
      ...(loc.permitsNearby.length ? [{ tone: "risk", label: "Dig permits", kind: "permit" }] : []),
    ],
    open: `segment:${s.id}`,
    caption: `OTDR ${loc.opticalKm.toFixed(3)} km from ${loc.fromName} → route km ${loc.routeKm.toFixed(3)}${loc.nearest ? ` · ${loc.nearest.manhole} ${loc.nearest.distanceM} m away` : ""}`,
  });
}

// ---------- every monitored cable ----------
const MONITOR_RANK = { break: 0, degraded: 1, water: 2, watch: 3, ok: 4 };
const TIER_RANK = { trunk: 0, "long-haul": 1, metro: 2, access: 3 };
const deltaText = (d) => (Math.abs(d) < 0.005 ? "±0.00" : `${d > 0 ? "+" : "−"}${Math.abs(d).toFixed(2)}`);

/** Every cable the RFTS tests (faults first): its state, length, live loss, monitored fibres and its last test. */
export function cablesView({ state = liveState(), now = Date.now() } = {}) {
  const segState = new Map((state?.segments ?? []).map((x) => [x.id, x]));
  const cables = NETWORK.segments.map((s) => {
    const m = modelOf(s.id);
    const f = faultsOf(s.id, state);
    const live = viewFrom(m, physicalOf(m, f, now), 1550, false);
    const ref = viewFrom(m, physicalOf(m, f, now, true), 1550, false);
    const alpha = alphaOf(m, 1550, f.sensor);
    const lossDb = alpha * live.terminal.km + live.events.reduce((sum, e) => sum + e.lossDb, 0);
    const refDb = m.alpha[1550] * m.opticalKm + ref.events.reduce((sum, e) => sum + e.lossDb, 0);
    const monitor = f.status === "cut" ? "break" : f.status === "degraded" ? "degraded" : f.water.length ? "water" : f.status === "at_risk" ? "watch" : "ok";
    const faulty = ["break", "degraded", "water"].includes(monitor);
    const fault = live.terminal.type === "break" ? live.terminal : live.events.find((e) => e.fault);
    const result =
      monitor === "break"
        ? `Break at ${live.terminal.km.toFixed(3)} km`
        : fault
          ? `${fault.type === "bend" ? "Loss step" : "Splice loss"} +${(fault.type === "bend" ? fault.lossDb : fault.lossDb - (ref.events.find((x) => x.closure?.id === fault.closure?.id)?.lossDb ?? 0)).toFixed(2)} dB at ${fault.km.toFixed(3)} km`
          : monitor === "watch"
            ? "No optical change (DAS alert)"
            : `Normal · ${deltaText(lossDb - refDb)} dB vs reference`;
    const st = segState.get(s.id);
    return {
      id: s.id,
      name: s.name,
      from: s.from,
      fromName: siteName(s.from),
      to: s.to,
      toName: siteName(s.to),
      tier: s.tier,
      ring: s.ring,
      fibres: s.fibres,
      lengthKm: s.lengthKm,
      opticalKm: round(m.opticalKm, 3),
      closures: m.closures.length,
      status: f.status,
      monitor,
      faultKm: f.faultKm,
      water: f.water.map((w) => w.id),
      liveDbPerKm: f.sensor,
      attenuationDbKm: round(alpha, 4),
      circuits: st?.circuits ?? null,
      critical: st?.critical ?? null,
      rtu: m.rtu.id,
      port: m.rtu.port,
      monitoredFibres: m.fibres.map((n) => `F${n}`),
      incident: f.incident ? { id: f.incident.id, title: f.incident.title, kind: f.incident.kind } : null,
      lastTest: { at: new Date(acquiredAt(m, faulty, now)).toISOString(), wavelength: 1550, lossDb: round(lossDb, 3), referenceDb: round(refDb, 3), deltaDb: round(lossDb - refDb, 3), result },
    };
  });
  cables.sort((a, b) => MONITOR_RANK[a.monitor] - MONITOR_RANK[b.monitor] || TIER_RANK[a.tier] - TIER_RANK[b.tier] || a.id.localeCompare(b.id));
  const rtus = [...BY_FROM.entries()].map(([site, ids]) => ({ id: rtuOf(site), site, siteName: siteName(site), ports: ids.length, cycleS: ids.length * 45 + 60, faults: cables.filter((c) => ids.includes(c.id) && ["break", "degraded", "water"].includes(c.monitor)).length }));
  const count = (k) => cables.filter((c) => c.monitor === k).length;
  return {
    at: new Date(now).toISOString(),
    summary: { cables: cables.length, rtus: rtus.length, monitoredFibres: cables.reduce((sum, c) => sum + c.monitoredFibres.length, 0), fibreKm: Math.round(cables.reduce((sum, c) => sum + c.opticalKm * c.monitoredFibres.length, 0)), routeKm: Math.round(cables.reduce((sum, c) => sum + c.lengthKm, 0)), breaks: count("break"), degraded: count("degraded"), water: count("water"), watch: count("watch"), ok: count("ok") },
    rtus,
    cables,
  };
}

/** The RFTS figures the alarm storm quotes: a cable's RTU, monitored fibres and the optical distance of a route km. */
export function rftsOf(segmentId, cableKm = null) {
  const m = modelOf(segmentId);
  if (!m) return null;
  return { rtu: m.rtu.id, rtuSite: m.rtu.site, port: m.rtu.port, fibres: m.fibres.map((n) => `F${n}`), opticalKm: round(m.opticalKm, 3), faultOpticalKm: cableKm == null ? null : round(opticalFromA(m, cableKm), 3) };
}

// ---------- the OTDR acceptance test of a new link ----------
const LEAD_KM = 1;
const otdrEvents = new EventEmitter();
const fresh = () => ({ version: 1, seq: 412, taskSeq: 86, tests: [], tasks: [] });
let store = fresh();
let loaded = false;
let write = null;
let started = false;
let pending = null;
const save = () => {
  write ??= writeQueue(nocFile("otdr"), "noc-otdr");
  return write(JSON.stringify(store));
};
const yy = (now) => String(new Date(now + 3 * 3_600_000).getUTCFullYear() % 100).padStart(2, "0");
const changed = () => {
  if (pending) return;
  pending = setTimeout(() => {
    pending = null;
    otdrEvents.emit("change");
  }, 400);
  pending.unref?.();
};

/** The acceptance tests and re-splice tasks kept so far (data/noc-otdr.json). */
export async function load() {
  const data = await readJson(nocFile("otdr"));
  store = data?.version === 1 ? { ...fresh(), ...data, tests: Array.isArray(data.tests) ? data.tests : [], tasks: Array.isArray(data.tasks) ? data.tasks : [] } : fresh();
  loaded = true;
}
const ready = async () => {
  if (!loaded) await load();
};
/** Follows the twin: a cut, a degrading fibre or a repair changes what the RFTS sees, so the consoles reload. */
export function start() {
  if (started) return;
  started = true;
  networkTwin.on("incident", changed);
}
/** The demo reset: no acceptance tests, no re-splice tasks. */
export async function reset() {
  store = fresh();
  loaded = true;
  await save();
  otdrEvents.emit("change");
}
export const otdrService = { name: "otdr", load, start, reset, events: otdrEvents };

/** A link from its cables in order: where it starts and ends, each cable's direction, and where the connectors are. */
function linkOf(ids, connectors) {
  if (!ids.length) throw fail("Give the cables (segment IDs) of the link to test, in order from the A end", 400);
  if (ids.length > 12) throw fail("An acceptance test covers a link of at most 12 cables", 400);
  const segs = ids.map(segmentOf);
  let here = segs[0].from;
  if (segs.length > 1) here = [segs[0].from, segs[0].to].find((x) => x !== segs[1].from && x !== segs[1].to) ?? segs[0].from;
  const a = here;
  const sections = segs.map((s) => {
    if (s.from !== here && s.to !== here) throw fail(`The cables do not join up: ${s.id} does not reach ${siteName(here)}`, 400);
    const reversed = s.to === here;
    const sec = { segment: s.id, name: s.name, reversed, from: here, to: reversed ? s.from : s.to, routeKm: s.lengthKm, opticalKm: round(modelOf(s.id).opticalKm, 4) };
    here = sec.to;
    return sec;
  });
  const total = clamp(Math.round(Number(connectors) || 2), 2, 12);
  return { a, aName: siteName(a), b: here, bName: siteName(here), sections, segments: segs.map((s) => s.id), connectors: total, patches: Math.min(total - 2, sections.length - 1), routeKm: round(sections.reduce((sum, x) => sum + x.routeKm, 0), 2) };
}

/** One fibre's events along the link from the ODF at A (optical km), with their true losses and directional mismatch. */
function linkEvents(link, rand) {
  const list = [];
  const conn = (kmA, label, site) => {
    const loss = 0.14 + rand() * 0.22;
    const m = (rand() - 0.5) * 0.06;
    const refl = -(49 + rand() * 7);
    list.push({ type: "connector", kmA, label, site, loss: { 1310: loss, 1550: Math.max(0.1, loss - 0.02 + rand() * 0.04) }, mismatch: { 1310: m, 1550: m }, refl: { ab: refl, ba: refl + (rand() - 0.5) } });
  };
  const splice = (kmA, fields) => {
    const base = 0.015 + 0.07 * rand() ** 1.7;
    const m = (rand() - 0.5) * 0.06;
    list.push({ type: "splice", kmA, ...fields, loss: { 1310: Math.min(0.095, base * (0.9 + 0.2 * rand())), 1550: base }, mismatch: { 1310: m * 0.8, 1550: m }, refl: null });
  };
  let pos = 0;
  conn(0, `ODF at ${siteName(link.a)}`, link.a);
  link.sections.forEach((sec, i) => {
    if (i > 0) {
      pos += 0.015;
      if (i <= link.patches) conn(pos, `Patch at the ODF in ${siteName(sec.from)}`, sec.from);
      else splice(pos, { label: `ODF splice tray in ${siteName(sec.from)}`, site: sec.from });
      pos += 0.015;
    }
    const m = modelOf(sec.segment);
    const closures = sec.reversed ? [...m.closures].reverse() : m.closures;
    for (const c of closures) splice(pos + (sec.reversed ? m.opticalKm - c.optKm : c.optKm), { label: `${c.id} (${c.manhole})`, closureId: c.id, manhole: c.manhole, segment: sec.segment, cableKm: c.km });
    pos += m.opticalKm;
  });
  const extra = link.connectors - 2 - link.patches;
  for (let k = extra; k >= 1; k--) conn(pos - 0.025 * k, `Patch panel in the building at ${siteName(link.b)}`, link.b);
  conn(pos, `ODF at ${siteName(link.b)}`, link.b);
  return { events: list.sort((x, y) => x.kmA - y.kmA), opticalKm: pos };
}

/** A fibre's results: each event's loss in both directions and their average, the link loss against QNBN's rule. */
function measureFibre(link, events, opticalKm, n, fibreNumbers) {
  const fibreKm = { 1310: 0, 1550: 0 };
  for (const sec of link.sections) for (const lambda of WAVELENGTHS) fibreKm[lambda] += modelOf(sec.segment).alpha[lambda] * modelOf(sec.segment).opticalKm;
  const intra = opticalKm - link.sections.reduce((sum, x) => sum + modelOf(x.segment).opticalKm, 0);
  const rows = events.map((e, i) => {
    const loss = {};
    for (const lambda of WAVELENGTHS) {
      const ab = e.loss[lambda] + e.mismatch[lambda];
      const ba = e.loss[lambda] - e.mismatch[lambda];
      loss[lambda] = { ab: round(ab, 3), ba: round(ba, 3), avg: round((ab + ba) / 2, 3) };
    }
    const limitDb = e.type === "splice" ? ACCEPTANCE_RULE.spliceMaxDb : ACCEPTANCE_RULE.connectorMaxDb;
    const lossOk = WAVELENGTHS.every((lambda) => loss[lambda].avg <= limitDb + 1e-9);
    const reflOk = !e.refl || (-e.refl.ab >= ACCEPTANCE_RULE.returnLossMinDb && -e.refl.ba >= ACCEPTANCE_RULE.returnLossMinDb);
    return { n: i + 1, type: e.type, kmA: round(e.kmA, 4), label: e.label, site: e.site ?? null, closureId: e.closureId ?? null, manhole: e.manhole ?? null, segment: e.segment ?? null, cableKm: e.cableKm ?? null, loss, reflectance: e.refl ? { ab: round(e.refl.ab, 1), ba: round(e.refl.ba, 1) } : null, limitDb, pass: lossOk && reflOk, note: e.note ?? null };
  });
  const totals = {};
  for (const lambda of WAVELENGTHS) {
    const alphaAvg = (fibreKm[lambda] + intra * ATTENUATION[lambda][0]) / opticalKm;
    const fibreDb = alphaAvg * opticalKm;
    const ab = fibreDb + rows.reduce((sum, r) => sum + r.loss[lambda].ab, 0);
    const ba = fibreDb + rows.reduce((sum, r) => sum + r.loss[lambda].ba, 0);
    const limitDb = ACCEPTANCE_RULE.perConnectorDb * link.connectors + ACCEPTANCE_RULE.perKmDb * opticalKm;
    totals[lambda] = { ab: round(ab, 3), ba: round(ba, 3), avg: round((ab + ba) / 2, 3), fibreDb: round(fibreDb, 3), alphaDbKm: round(alphaAvg, 4), limitDb: round(limitDb, 3), marginDb: round(limitDb - Math.max(ab, ba), 3), pass: ab < limitDb && ba < limitDb };
  }
  const label = `Fibre ${n} (${link.sections.map((s, i) => `${s.segment} F${fibreNumbers[i]}`).join(" → ")})`;
  return { n, label, fibreNumbers, events: rows, totals, pass: rows.every((r) => r.pass) && WAVELENGTHS.every((lambda) => totals[lambda].pass) };
}

const publicTask = (t) => (t ? { ...t } : null);
const taskOf = (id) => store.tasks.find((t) => t.id === id) ?? null;

/**
 * Runs the OTDR acceptance test of a new link: every fibre in both directions (A→B and B→A) at 1310 and 1550 nm, with
 * launch and receive cables, against QNBN's rule (under 0.3 dB per connector plus 0.7 dB/km; splices ≤ 0.10 dB,
 * connectors ≤ 0.5 dB, return loss ≥ 35 dB). A new order's first test may fail on one splice (seeded by the order):
 * that raises a re-splice task with the closure and the excess loss, and the re-test after it passes. The test is kept
 * with an ID AT-yy-nnnn and a certificate. `order` is the order's record when the caller has it (client, fibres).
 */
export async function acceptanceTest({ orderId = null, segments = [], connectors = 2, label = null, fibres = null, by = null, order = null, now = Date.now() } = {}) {
  await ready();
  const orderKey = orderId ? clip(orderId, 40).toUpperCase() : null;
  const ids = (Array.isArray(segments) ? segments : String(segments ?? "").split(/[\s,]+/)).map((x) => (typeof x === "object" && x ? x.id : x)).map((x) => String(x ?? "").trim().toUpperCase()).filter(Boolean);
  const link = linkOf(ids, connectors);
  const count = clamp(Math.round(Number(fibres) || (order?.product === "P2P-1F" ? 1 : 2)), 1, 4);
  const previous = orderKey ? store.tests.filter((t) => t.orderId === orderKey) : [];
  const attempt = previous.length + 1;
  const key = orderKey ?? `${clip(label, 60)}:${ids.join("+")}`;
  // The fibres allocated in each cable for this order, and their events (the same on every attempt).
  const fibreSets = Array.from({ length: count }, (_, i) => {
    const rand = rng(`${key}:fibre:${i + 1}`);
    const numbers = link.sections.map((sec) => {
      const s = SEGMENT.get(sec.segment);
      return 1 + ((hash(`${key}:${sec.segment}`) % Math.max(2, s.fibres - 8)) & ~1) + i;
    });
    return { numbers, ...linkEvents(link, rand) };
  });
  // The first test of a new order fails on one splice when the seed says so; the re-splice task then fixes it.
  const pick = rng(`${key}:acceptance`);
  const failsFirst = Boolean(orderKey) && pick() < 0.6;
  const spliceOf = (set) => {
    const all = set.events.filter((e) => e.type === "splice");
    // The re-splice story is a closure in a manhole when the link has one.
    const inClosures = all.filter((e) => e.closureId);
    return inClosures.length ? inClosures : all;
  };
  const target = { fibre: Math.floor(pick() * count), index: pick() };
  const openTask = previous.map((t) => taskOf(t.task?.id)).find((t) => t && t.status === "open") ?? null;
  const done = previous.map((t) => taskOf(t.task?.id)).filter((t) => t && t.status === "done");
  let afterTask = null;
  if (failsFirst) {
    const set = fibreSets[target.fibre];
    const list = spliceOf(set);
    if (list.length) {
      const e = list[Math.min(list.length - 1, Math.floor(target.index * list.length))];
      if (attempt === 1) {
        const bad = 0.17 + pick() * 0.14;
        e.loss = { 1310: bad * (0.86 + pick() * 0.08), 1550: bad };
        e.mismatch = { 1310: e.mismatch[1310] * 0.5, 1550: e.mismatch[1550] * 0.5 };
        e.note = "Splice loss over the limit: re-splice";
      } else if (openTask || done.length) {
        const fixed = 0.03 + pick() * 0.02;
        e.loss = { 1310: fixed * 0.95, 1550: fixed };
        const task = openTask ?? done.at(-1);
        e.note = `Re-spliced (task ${task.id})`;
        afterTask = task.id;
      }
    }
  }
  if (openTask) Object.assign(openTask, { status: "done", doneAt: new Date(now).toISOString(), doneBy: by ?? openTask.lead });
  const results = fibreSets.map((set, i) => ({ ...measureFibre(link, set.events, set.opticalKm, i + 1, set.numbers), opticalKm: round(set.opticalKm, 4) }));
  const opticalKm = results[0].opticalKm;
  const failures = results.flatMap((f) => f.events.filter((e) => !e.pass).map((e) => ({ fibre: f.n, fibreLabel: f.label, n: e.n, type: e.type, label: e.label, closureId: e.closureId, manhole: e.manhole, segment: e.segment, cableKm: e.cableKm, kmA: e.kmA, lossDb: e.loss[1550].avg, lossDb1310: e.loss[1310].avg, limitDb: e.limitDb, excessDb: round(Math.max(e.loss[1310].avg, e.loss[1550].avg) - e.limitDb, 3) })));
  const linkFailures = results.flatMap((f) => WAVELENGTHS.filter((lambda) => !f.totals[lambda].pass).map((lambda) => ({ fibre: f.n, wavelength: lambda, lossDb: Math.max(f.totals[lambda].ab, f.totals[lambda].ba), limitDb: f.totals[lambda].limitDb })));
  const pass = results.every((f) => f.pass);
  const id = `AT-${yy(now)}-${String(++store.seq).padStart(4, "0")}`;
  let task = null;
  const worst = failures.filter((x) => x.type === "splice").sort((a, b) => b.excessDb - a.excessDb)[0];
  if (worst) {
    task = {
      id: `RS-${yy(now)}-${String(++store.taskSeq).padStart(4, "0")}`,
      kind: "Re-splice",
      testId: id,
      orderId: orderKey,
      fibre: worst.fibre,
      fibreLabel: worst.fibreLabel,
      closureId: worst.closureId,
      manhole: worst.manhole,
      segment: worst.segment,
      cableKm: worst.cableKm,
      kmA: worst.kmA,
      site: worst.closureId ? null : results[worst.fibre - 1].events[worst.n - 1].site,
      lossDb: worst.lossDb,
      lossDb1310: worst.lossDb1310,
      limitDb: worst.limitDb,
      excessDb: worst.excessDb,
      crew: "Gulf FiberWorks splicing crew",
      lead: "Arjun Nair",
      status: "open",
      createdAt: new Date(now).toISOString(),
      doneAt: null,
      text: `Re-splice fibre ${worst.fibre} ${worst.closureId ? `in ${worst.closureId} (${worst.manhole})` : `at the ${worst.label}`}: ${worst.lossDb.toFixed(2)} dB at 1550 nm (${worst.lossDb1310.toFixed(2)} dB at 1310 nm) against ${worst.limitDb.toFixed(2)} dB, ${worst.excessDb.toFixed(2)} dB over`,
    };
    store.tasks = [task, ...store.tasks].slice(0, 200);
  }
  const pulse = acceptancePulse(opticalKm + 2 * LEAD_KM, Math.max(...results.map((f) => f.totals[1310].ab)));
  const test = {
    id,
    orderId: orderKey,
    label: clip(label, 140) || (order?.title ? clip(order.title, 140) : `${link.aName} ↔ ${link.bName}`),
    client: order?.clientName ?? null,
    product: order?.product ?? null,
    at: new Date(now).toISOString(),
    by: clip(by, 80) || null,
    attempt,
    result: pass ? "pass" : "fail",
    link: { ...link, opticalKm },
    fibres: results.map(({ events, ...f }) => ({ ...f, alpha: Object.fromEntries(WAVELENGTHS.map((lambda) => [lambda, f.totals[lambda].alphaDbKm])), events })),
    failures,
    linkFailures,
    task: task ? { id: task.id } : null,
    afterTask,
    rule: ACCEPTANCE_RULE,
    method: { directions: ["A→B", "B→A"], wavelengths: WAVELENGTHS, launchLeadM: LEAD_KM * 1000, receiveLeadM: LEAD_KM * 1000, pulseNs: pulse.ns, pulse: pulseText(pulse.ns), averagingS: 60, ior: IOR, distances: "from the ODF at the A end (launch cable removed)" },
    instrument: { model: "OTDR, 1310/1550 nm, 38/36 dB", serial: `GFW-OTDR-${String(7 + (hash(key) % 5)).padStart(2, "0")}`, owner: "Gulf FiberWorks", calibratedUntil: "2027-03-14" },
    signatures: [
      { role: "Tested by", name: "Arjun Nair", title: "Splicing Crew Lead", organisation: "Gulf FiberWorks", signed: true },
      { role: "Witnessed by", name: "Khalid Al-Marri", title: "Duty Field Engineer", organisation: "QNBN Field Operations", signed: true },
      { role: "Accepted by", name: "Mariam Al-Sulaiti", title: "Duty NOC Manager", organisation: "QNBN Network Operations Centre", signed: pass },
    ],
  };
  store.tests = [test, ...store.tests].slice(0, 200);
  await save();
  changed();
  return acceptanceById(id, { traces: true });
}

/** The pulse for an acceptance test: short for resolution, long enough for the link's loss with 8 dB to spare. */
function acceptancePulse(totalKm, lossDb) {
  const byRange = totalKm <= 5 ? 10 : totalKm <= 12 ? 30 : totalKm <= 25 ? 100 : totalKm <= 50 ? 300 : 1000;
  const byLoss = PULSES.find((p) => p[1] - DR_1310 >= lossDb + 8) ?? PULSES.at(-1);
  const pick = PULSES.find((p) => p[0] >= Math.max(byRange, byLoss[0])) ?? PULSES.at(-1);
  return { ns: pick[0], dr: pick[1] };
}

/** A test's traces: per fibre and wavelength, A→B and B→A (mirrored onto A's distances) with the event markers. */
function testTraces(test, maxPoints = 420) {
  const L = test.link.opticalKm;
  const total = L + 2 * LEAD_KM;
  const out = [];
  for (const f of test.fibres) {
    for (const lambda of WAVELENGTHS) {
      const pulse = acceptancePulse(total, f.totals[1310].ab);
      const [ab, ba] = ["ab", "ba"].map((dir) => {
        const reverse = dir === "ba";
        const events = f.events.map((e) => ({ type: e.type, km: LEAD_KM + (reverse ? L - e.kmA : e.kmA), lossDb: e.loss[lambda][dir], reflectanceDb: e.reflectance ? e.reflectance[dir] : null })).sort((x, y) => x.km - y.km);
        const points = synth({ launch: { type: "launch", km: 0, lossDb: null, reflectanceDb: -45 }, events, terminal: { type: "end", km: total, lossDb: null, reflectanceDb: -46 }, alpha: f.alpha[lambda], wavelength: lambda, pulse, averaging: 2, seed: hash(`${test.id}:${f.n}:${lambda}:${dir}`), rangeKm: round(total * 1.04 + 0.2, 4), maxPoints });
        return reverse ? points.map(([x, y]) => [round(total - x, 5), y]).filter(([x]) => x >= 0).reverse() : points;
      });
      out.push({ fibre: f.n, label: f.label, wavelength: lambda, ab, ba, totalKm: round(total, 4), leads: [{ from: 0, to: LEAD_KM, label: "Launch cable" }, { from: round(LEAD_KM + L, 4), to: round(total, 4), label: "Receive cable" }], markers: f.events.map((e) => ({ n: e.n, x: round(LEAD_KM + e.kmA, 4), type: e.type, pass: e.pass, label: e.closureId ?? e.label })), pulseNs: pulse.ns });
    }
  }
  return out;
}

/** One acceptance test (its task with the task's current state), with its traces when asked. */
export function acceptanceById(id, { traces = false } = {}) {
  const test = store.tests.find((t) => t.id === String(id ?? "").trim().toUpperCase());
  if (!test) throw fail(`No acceptance test ${clip(id, 30)}`, 404);
  return { ...test, task: test.task ? publicTask(taskOf(test.task.id)) : null, certificateUrl: `/api/noc/otdr/acceptance/${test.id}/certificate`, ...(traces ? { traces: testTraces(test) } : {}) };
}

const testSummary = (t) => ({
  id: t.id,
  orderId: t.orderId,
  label: t.label,
  client: t.client,
  at: t.at,
  by: t.by,
  attempt: t.attempt,
  result: t.result,
  link: `${t.link.aName} ↔ ${t.link.bName}`,
  segments: t.link.segments,
  opticalKm: t.link.opticalKm,
  fibres: t.fibres.length,
  marginDb: round(Math.min(...t.fibres.flatMap((f) => WAVELENGTHS.map((lambda) => f.totals[lambda].marginDb))), 2),
  failures: t.failures.length,
  task: t.task ? publicTask(taskOf(t.task.id)) : null,
  certificateUrl: `/api/noc/otdr/acceptance/${t.id}/certificate`,
});

/** The acceptance tests, newest first (an order's only, with its latest test in full), and the re-splice tasks open. */
export async function acceptanceTests({ order = null, limit = 30 } = {}) {
  await ready();
  const key = order ? clip(order, 40).toUpperCase() : null;
  const list = key ? store.tests.filter((t) => t.orderId === key) : store.tests;
  return {
    tests: list.slice(0, limit).map(testSummary),
    latest: key && list.length ? acceptanceById(list[0].id, { traces: true }) : null,
    tasks: store.tasks.filter((t) => t.status === "open" && (!key || t.orderId === key)).map(publicTask),
    rule: ACCEPTANCE_RULE,
  };
}

/** The latest acceptance test for an order (or a test by its ID), for the AI. */
export async function acceptanceFor(idOrOrder) {
  await ready();
  const key = String(idOrOrder ?? "").trim().toUpperCase();
  if (!key) return null;
  const test = store.tests.find((t) => t.id === key) ?? store.tests.find((t) => t.orderId === key);
  return test ? acceptanceById(test.id) : null;
}

// ---------- the acceptance certificate ----------
const esc = (t) => String(t ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const dohaTime = (iso) => new Date(iso).toLocaleString("en-GB", { timeZone: "Asia/Qatar", day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
const dohaDate = (iso) => new Date(iso).toLocaleDateString("en-GB", { timeZone: "Asia/Qatar", day: "numeric", month: "long", year: "numeric" });
const fx = (v, d = 2) => (v == null ? "–" : Number(v).toFixed(d));
function niceStep(span, target) {
  const raw = span / Math.max(1, target);
  const pow = 10 ** Math.floor(Math.log10(raw));
  return ([1, 2, 5, 10].find((k) => k * pow >= raw) ?? 10) * pow;
}

/** A trace chart as inline SVG (for the certificate): A→B and B→A, the leads shaded, the events marked. */
function svgTrace(tr, { width = 740, height = 220 } = {}) {
  const pad = { l: 46, r: 14, t: 18, b: 30 };
  const xMax = tr.totalKm * 1.02;
  const ys = [...tr.ab, ...tr.ba].map((p) => p[1]).filter((y) => y > FLOOR - 4);
  const yMin = Math.max(FLOOR - 3, Math.floor(Math.min(...ys)) - 1);
  const yMax = Math.ceil(Math.max(...ys)) + 1;
  const X = (x) => pad.l + (x / xMax) * (width - pad.l - pad.r);
  const Y = (y) => pad.t + (1 - (clamp(y, yMin, yMax) - yMin) / (yMax - yMin)) * (height - pad.t - pad.b);
  const path = (pts) => pts.filter(([x]) => x <= xMax).map(([x, y], i) => `${i ? "L" : "M"}${X(x).toFixed(1)},${Y(y).toFixed(1)}`).join("");
  const xs = niceStep(xMax, 8);
  const ysStep = niceStep(yMax - yMin, 5);
  const grid = [];
  for (let x = 0; x <= xMax + 1e-9; x += xs) grid.push(`<line x1="${X(x).toFixed(1)}" y1="${pad.t}" x2="${X(x).toFixed(1)}" y2="${height - pad.b}" class="g"/><text x="${X(x).toFixed(1)}" y="${height - pad.b + 14}" text-anchor="middle">${x.toFixed(xs < 1 ? 1 : 0)}</text>`);
  for (let y = Math.ceil(yMin / ysStep) * ysStep; y <= yMax + 1e-9; y += ysStep) grid.push(`<line x1="${pad.l}" y1="${Y(y).toFixed(1)}" x2="${width - pad.r}" y2="${Y(y).toFixed(1)}" class="g"/><text x="${pad.l - 6}" y="${(Y(y) + 3.5).toFixed(1)}" text-anchor="end">${y.toFixed(0)}</text>`);
  const leads = tr.leads.map((l, i) => {
    const first = i === 0 && l.from <= 0;
    return `<rect x="${X(l.from).toFixed(1)}" y="${pad.t}" width="${(X(l.to) - X(l.from)).toFixed(1)}" height="${height - pad.t - pad.b}" class="lead"/><text x="${(first ? X(l.from) + 3 : X(l.to) - 3).toFixed(1)}" y="${pad.t + 9}" text-anchor="${first ? "start" : "end"}" class="lt">${esc(l.label)}</text>`;
  });
  const marks = tr.markers.map((m) => `<line x1="${X(m.x).toFixed(1)}" y1="${pad.t + 14}" x2="${X(m.x).toFixed(1)}" y2="${height - pad.b}" class="m${m.pass ? "" : " bad"}"/><text x="${X(m.x).toFixed(1)}" y="${pad.t + 24}" text-anchor="middle" class="mn${m.pass ? "" : " bad"}">${m.n}</text>`);
  return `<svg viewBox="0 0 ${width} ${height}" role="img" aria-label="${esc(`Fibre ${tr.fibre} at ${tr.wavelength} nm`)}" class="trace">${leads.join("")}${grid.join("")}${marks.join("")}<path d="${path(tr.ab)}" class="ab"/><path d="${path(tr.ba)}" class="ba"/><text x="${pad.l}" y="11" class="cap">${tr.wavelength} nm · pulse ${esc(pulseText(tr.pulseNs))} · dB</text><text x="${width - pad.r}" y="${height - 4}" text-anchor="end" class="cap">km from the OTDR</text></svg>`;
}

/** The QNBN-branded acceptance certificate: a complete page, printable to PDF from the browser. */
export async function certificateHtml(id) {
  await ready();
  const t = acceptanceById(id, { traces: true });
  const pass = t.result === "pass";
  const task = t.task;
  const after = t.afterTask ? taskOf(t.afterTask) : null;
  const rows = (f) =>
    f.events
      .map((e) => `<tr class="${e.pass ? "" : "bad"}"><td>${e.n}</td><td class="num">${fx(e.kmA, 3)}</td><td>${e.type === "splice" ? "Fusion splice" : "Connector"}</td><td>${esc(e.label)}${e.note ? `<div class="note">${esc(e.note)}</div>` : ""}</td><td class="num">${fx(e.loss[1310].ab, 3)} / ${fx(e.loss[1310].ba, 3)}</td><td class="num"><b>${fx(e.loss[1310].avg, 3)}</b></td><td class="num">${fx(e.loss[1550].ab, 3)} / ${fx(e.loss[1550].ba, 3)}</td><td class="num"><b>${fx(e.loss[1550].avg, 3)}</b></td><td class="num">${e.reflectance ? `${fx(e.reflectance.ab, 1)}` : "–"}</td><td class="num">≤ ${fx(e.limitDb, 2)}</td><td>${e.pass ? '<span class="ok">Pass</span>' : '<span class="ko">Fail</span>'}</td></tr>`)
      .join("");
  const totals = t.fibres
    .flatMap((f) => WAVELENGTHS.map((lambda) => ({ f, lambda, x: f.totals[lambda] })))
    .map(({ f, lambda, x }) => `<tr class="${x.pass ? "" : "bad"}"><td>Fibre ${f.n}</td><td>${lambda} nm</td><td class="num">${fx(x.ab, 3)}</td><td class="num">${fx(x.ba, 3)}</td><td class="num"><b>${fx(x.avg, 3)}</b></td><td class="num">${fx(x.alphaDbKm, 3)}</td><td class="num">${fx(x.limitDb, 2)}</td><td class="num">${fx(x.marginDb, 2)}</td><td>${x.pass ? '<span class="ok">Pass</span>' : '<span class="ko">Fail</span>'}</td></tr>`)
    .join("");
  const traces = t.fibres
    .map((f) => `<section class="fibre"><h3>${esc(f.label)} <span class="${f.pass ? "ok" : "ko"}">${f.pass ? "Pass" : "Fail"}</span></h3><div class="charts">${t.traces.filter((tr) => tr.fibre === f.n).map((tr) => `<figure>${svgTrace(tr)}<figcaption><i class="kab"></i> A→B from ${esc(t.link.aName)} <i class="kba"></i> B→A from ${esc(t.link.bName)} (mirrored)</figcaption></figure>`).join("")}</div><table><thead><tr><th>#</th><th>km from A</th><th>Event</th><th>Where</th><th>1310 A→B / B→A</th><th>1310 avg</th><th>1550 A→B / B→A</th><th>1550 avg</th><th>Refl. dB</th><th>Limit dB</th><th>Result</th></tr></thead><tbody>${rows(f)}</tbody></table></section>`)
    .join("");
  const route = t.link.sections.map((s) => `${esc(s.segment)} (${esc(s.name)}, ${fx(s.routeKm, 1)} km)`).join(" → ");
  const signatures = t.signatures
    .map((s) => `<div class="sig"><div class="sig-line">${s.signed ? `<span class="script">${esc(s.name)}</span>` : '<span class="unsigned">Not accepted: re-splice required</span>'}</div><b>${esc(s.role)}</b><span>${esc(s.name)} · ${esc(s.title)}</span><span>${esc(s.organisation)}</span><span>${s.signed ? esc(dohaTime(t.at)) : ""}</span></div>`)
    .join("");
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>${esc(t.id)} · OTDR acceptance certificate · QNBN</title><meta name="viewport" content="width=device-width, initial-scale=1">
<style>
:root{--ink:#22172f;--ink2:#4d4360;--muted:#7b7189;--line:#e6e0ee;--purple:#5b2a86;--magenta:#b0185f;--orange:#f08a24;--ok:#0f7b4a;--bad:#c81e3a}
*{box-sizing:border-box}body{margin:0;background:#f3f0f7;color:var(--ink);font:13px/1.45 "Segoe UI",system-ui,-apple-system,sans-serif}
.page{max-width:1000px;margin:24px auto;background:#fff;border-radius:14px;box-shadow:0 20px 50px -30px #2a1645;overflow:hidden}
.band{height:6px;background:linear-gradient(90deg,#4e2a5a,#7a2a8c 25%,#b0185f 50%,#ef5257 68%,#f08a24 84%,#f8c12c)}
header{display:flex;align-items:center;gap:22px;padding:26px 34px 18px;border-bottom:1px solid var(--line)}header img{height:58px}
.title h1{margin:0;font-size:22px;letter-spacing:-.01em}.title p{margin:3px 0 0;color:var(--muted)}
.stamp{margin-left:auto;text-align:right}.stamp b{display:block;font:700 15px/1.2 ui-monospace,Consolas,monospace}.verdict{display:inline-block;margin-top:8px;padding:6px 16px;border-radius:999px;font-weight:800;letter-spacing:.12em;font-size:14px}
.verdict.pass{background:#e7f6ee;color:var(--ok);border:2px solid #9ad7b6}.verdict.fail{background:#fdecee;color:var(--bad);border:2px solid #f3a9b4}
main{padding:20px 34px 30px}h2{margin:22px 0 10px;font-size:14px;letter-spacing:.08em;text-transform:uppercase;color:var(--purple)}h3{margin:18px 0 8px;font-size:14px}
dl{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:6px 28px;margin:0}dl div{display:grid;grid-template-columns:150px 1fr;gap:10px;padding:5px 0;border-bottom:1px dashed var(--line)}dt{color:var(--muted)}dd{margin:0;font-weight:600}
table{width:100%;border-collapse:collapse;font-size:12px}th{text-align:left;color:var(--muted);font-weight:600;font-size:10.5px;letter-spacing:.06em;text-transform:uppercase;padding:6px 8px;border-bottom:2px solid var(--line)}td{padding:6px 8px;border-bottom:1px solid var(--line);vertical-align:top}td.num{text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap}tr.bad td{background:#fff4f5}
.note{color:var(--bad);font-size:11px}.ok{color:var(--ok);font-weight:700}.ko{color:var(--bad);font-weight:700}
.rule{padding:10px 14px;border-left:4px solid var(--purple);background:#f7f3fb;border-radius:0 8px 8px 0;color:var(--ink2)}
.alert{margin:16px 0;padding:14px 16px;border:1px solid #f3a9b4;background:#fff5f6;border-radius:10px}.alert b{color:var(--bad)}.done{border-color:#9ad7b6;background:#f2fbf6}.done b{color:var(--ok)}
.charts{display:grid;grid-template-columns:1fr;gap:10px}figure{margin:0;padding:8px 10px;border:1px solid var(--line);border-radius:10px}figcaption{color:var(--muted);font-size:11px;display:flex;gap:8px;align-items:center}figcaption i{display:inline-block;width:18px;height:3px;border-radius:2px}.kab{background:var(--purple)}.kba{background:var(--orange)}
svg.trace{width:100%;height:auto;display:block;font:10px "Segoe UI",system-ui,sans-serif;fill:var(--muted)}svg .g{stroke:#ece7f2;stroke-width:1}svg .ab{fill:none;stroke:var(--purple);stroke-width:1.3}svg .ba{fill:none;stroke:var(--orange);stroke-width:1.1;opacity:.9}svg .lead{fill:#f6f2fa}svg .lt{fill:#9a8fae;font-size:9.5px}svg .m{stroke:#c9bfd8;stroke-dasharray:2 3}svg .m.bad{stroke:var(--bad);stroke-dasharray:none}svg .mn{fill:var(--ink2);font-weight:700;font-size:9.5px}svg .mn.bad{fill:var(--bad)}svg .cap{fill:var(--muted)}
.sigs{display:grid;grid-template-columns:repeat(3,1fr);gap:22px;margin-top:10px}.sig{display:grid;gap:2px;font-size:12px}.sig span{color:var(--muted)}.sig-line{height:46px;border-bottom:1.5px solid var(--ink);display:flex;align-items:flex-end;padding-bottom:4px}
.script{font:italic 22px "Segoe Script","Brush Script MT",cursive;color:#2d2a7a}.unsigned{color:var(--bad);font-weight:700;font-size:12px}
footer{display:flex;justify-content:space-between;gap:16px;padding:14px 34px;border-top:1px solid var(--line);color:var(--muted);font-size:11px}
.print{position:fixed;right:22px;bottom:22px;padding:10px 18px;border:0;border-radius:999px;background:var(--purple);color:#fff;font-weight:700;cursor:pointer;box-shadow:0 10px 24px -10px #5b2a86}
@media print{body{background:#fff}.page{margin:0;max-width:none;box-shadow:none;border-radius:0}.print{display:none}section.fibre,figure,table,.alert,.sigs{break-inside:avoid}@page{size:A4;margin:12mm}}
</style></head><body>
<div class="page"><div class="band"></div>
<header><img src="/brand/qnbn-logo.png" alt="QNBN"><div class="title"><h1>OTDR Acceptance Test Certificate</h1><p>Qatar National Broadband Network · Field Operations · passive fibre acceptance</p></div><div class="stamp"><b>${esc(t.id)}</b><span>${esc(dohaDate(t.at))}</span><br><span class="verdict ${pass ? "pass" : "fail"}">${pass ? "ACCEPTED · PASS" : "NOT ACCEPTED · FAIL"}</span></div></header>
<main>
<dl>
<div><dt>Link</dt><dd>${esc(t.link.aName)} ↔ ${esc(t.link.bName)}</dd></div>
<div><dt>Order</dt><dd>${esc(t.orderId ?? "—")}${t.client ? ` · ${esc(t.client)}` : ""}</dd></div>
<div><dt>Description</dt><dd>${esc(t.label)}</dd></div>
<div><dt>Tested</dt><dd>${esc(dohaTime(t.at))} (Doha) · attempt ${t.attempt}</dd></div>
<div><dt>Route</dt><dd>${route}</dd></div>
<div><dt>Fibre length</dt><dd>${fx(t.link.opticalKm, 3)} km optical · ${fx(t.link.routeKm, 2)} km route</dd></div>
<div><dt>Fibres tested</dt><dd>${t.fibres.length} · ${t.link.connectors} connectors · ${t.fibres[0].events.filter((e) => e.type === "splice").length} splices each</dd></div>
<div><dt>Method</dt><dd>Bidirectional OTDR at 1310 and 1550 nm · ${esc(t.method.pulse)} · ${t.method.averagingS} s averaging · ${t.method.launchLeadM} m launch and receive cables · IOR ${t.method.ior[1310]} / ${t.method.ior[1550]}</dd></div>
<div><dt>Instrument</dt><dd>${esc(t.instrument.model)} · S/N ${esc(t.instrument.serial)} · calibrated until ${esc(dohaDate(t.instrument.calibratedUntil))}</dd></div>
<div><dt>Distances</dt><dd>${esc(t.method.distances)}</dd></div>
</dl>
<h2>Acceptance rule</h2><p class="rule">${esc(t.rule.text)}</p>
${!pass && task ? `<div class="alert"><b>Re-splice required · ${esc(task.id)}</b><br>${esc(task.text)}. ${esc(task.crew)} (lead ${esc(task.lead)}) to re-enter the closure, re-splice and re-test.${task.segment ? ` Cable ${esc(task.segment)} at route km ${fx(task.cableKm, 2)}.` : ""}</div>` : ""}
${after ? `<div class="alert done"><b>Re-test after re-splice · ${esc(after.id)}</b><br>${esc(after.text)}; re-spliced ${after.doneAt ? esc(dohaTime(after.doneAt)) : ""} by ${esc(after.doneBy ?? after.lead)}. All events now within limits.</div>` : ""}
<h2>Link loss</h2>
<table><thead><tr><th>Fibre</th><th>Wavelength</th><th>A→B dB</th><th>B→A dB</th><th>Average dB</th><th>dB/km</th><th>Limit dB</th><th>Margin dB</th><th>Result</th></tr></thead><tbody>${totals}</tbody></table>
<h2>Traces and events</h2>${traces}
<h2>Signatures</h2><div class="sigs">${signatures}</div>
</main>
<footer><span>QNBN · Qatar National Broadband Network · Doha, Qatar</span><span>Generated by the QNBN AI Workforce console · Reem, service delivery agent · ${esc(t.id)}</span></footer>
</div><button class="print" type="button" onclick="window.print()">Print / save as PDF</button></body></html>`;
}

export { modelOf as otdrModel, opticalFromA as otdrOpticalKm, ready as otdrReady };
