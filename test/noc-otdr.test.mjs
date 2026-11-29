// QNBN's fibre monitoring (server/noc/otdr.js): the OTDR trace's physics at 1310 and 1550 nm (slope, splices at the
// closures, the launch and end reflections, a break's Fresnel reflection and the noise floor, noise growing with
// distance), a degrading fibre and a closure taking water, locating a break on the ground, the acceptance test's rules
// with its re-splice task, store and certificate, the routes and the AI views. Every fault comes from a fixture of the
// twin's view built from NETWORK: nothing here touches the live twin, the real data folder or the AI model.
import { test } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const DIR = fs.mkdtempSync(path.join(os.tmpdir(), "noc-otdr-"));
for (const [key, value] of Object.entries({ ACS_ENDPOINT: "https://acs.example.invalid", VOICELIVE_ENDPOINT: "https://ai.example.invalid", EMBEDDING_ENDPOINT: "https://ai.example.invalid", SEARCH_ENDPOINT: "https://search.example.invalid", CHAT_DEPLOYMENT: "" })) process.env[key] ??= value;
process.env.QNBN_FILE = path.join(DIR, "qnbn.json");
process.env.NOC_DATA_DIR = DIR;
process.on("exit", () => fs.rmSync(DIR, { recursive: true, force: true }));

const DATA = path.join(import.meta.dirname, "..", "data");
const mtimeOf = (file) => (fs.existsSync(file) ? fs.statSync(file).mtimeMs : null);
const LIVE_TWIN_FILE = path.join(DATA, "network-twin.json");
const LIVE_OTDR_FILE = path.join(DATA, "noc-otdr.json");
const liveTwinMtime = mtimeOf(LIVE_TWIN_FILE);
const liveOtdrMtime = mtimeOf(LIVE_OTDR_FILE);

const { NETWORK, networkAlong } = await import("../server/network-twin.js");
const { qnbn } = await import("../server/qnbn.js");
await qnbn.load();
const O = await import("../server/noc/otdr.js");
const { views } = await import("../server/noc/otdr-views.js");
const otdrRoutes = await import("../server/noc/otdr-routes.js");

const MIN = 60_000;
const NOW = Date.parse("2026-11-23T10:00:00Z");
const SEGMENT = Object.fromEntries(NETWORK.segments.map((s) => [s.id, s]));
const closuresOf = (id) => NETWORK.closures.filter((c) => c.segment === id).sort((a, b) => a.km - b.km);
const toRad = (d) => (d * Math.PI) / 180;
const metres = ([a, b], [c, d]) => 6371000 * 2 * Math.asin(Math.sqrt(Math.sin(toRad(c - a) / 2) ** 2 + Math.cos(toRad(a)) * Math.cos(toRad(c)) * Math.sin(toRad(d - b) / 2) ** 2));
const mean = (list) => list.reduce((sum, v) => sum + v, 0) / list.length;
const median = (list) => [...list].sort((a, b) => a - b)[Math.floor(list.length / 2)];
const std = (list) => Math.sqrt(mean(list.map((v) => (v - mean(list)) ** 2)));
/** Half a pulse's length in the fibre, km (the width over which an event's step spreads). */
const pulseKm = (tr) => tr.acquisition.pulseNs * 0.0001021;

/**
 * The twin's view as the RFTS reads it (never the live twin): every cable's state and fault km, the closures' state,
 * the incidents and the live loss sensors. `since` is when the fault started (a degradation and water grow with time).
 */
function fixture({ cut = null, degrade = null, dig = null, water = null, at = null, since = NOW - 20 * MIN, sensors = {} } = {}) {
  const target = cut ?? degrade ?? dig;
  const status = (id) => (id === cut ? "cut" : id === degrade ? "degraded" : id === dig ? "at_risk" : "ok");
  const incidents = [];
  const iso = new Date(since).toISOString();
  if (cut) incidents.push({ id: "NI-TCUT01", at: iso, status: "active", kind: "cut", target: cut, km: at, title: `Fibre cut on ${cut} at ${at} km` });
  if (degrade) incidents.push({ id: "NI-TDEG01", at: iso, status: "active", kind: "degrade", target: degrade, km: at, title: `Fibre degrading on ${degrade}` });
  if (dig) incidents.push({ id: "NI-TDIG01", at: iso, status: "active", kind: "dig", target: dig, km: at, title: `Excavation near ${dig}` });
  if (water) incidents.push({ id: "NI-TWAT01", at: iso, status: "active", kind: "water", target: water, title: `Water in ${water}` });
  return {
    segments: NETWORK.segments.map((s) => ({ id: s.id, from: s.from, to: s.to, status: status(s.id), faultKm: s.id === target ? at : null })),
    closures: NETWORK.closures.map((c) => ({ ...c, status: c.id === water ? "water" : "ok", humidity: c.id === water ? 91 : c.humidity })),
    incidents,
    live: { sensors },
  };
}
const QUIET = fixture();

/**
 * The backscatter's slope (dB/km) between the events: a regression pooled over each stretch between two events (its
 * own intercept, the splice losses do not count), clear of each event's step (a pulse width after a splice, eight
 * after a reflection, which decays) and well above the noise floor.
 */
function slopeOf(points, events, w, floorDb) {
  const marks = [...events].sort((a, b) => a.km - b.km);
  let sxy = 0;
  let sxx = 0;
  for (let i = 0; i + 1 < marks.length; i++) {
    const lo = marks[i].km + (marks[i].reflectanceDb != null ? 8 : 1.2) * w + 0.001;
    const hi = marks[i + 1].km - 0.002;
    const piece = points.filter(([x, y]) => x > lo && x < hi && y > floorDb + 8);
    if (piece.length < 8) continue;
    const mx = mean(piece.map((p) => p[0]));
    const my = mean(piece.map((p) => p[1]));
    for (const [x, y] of piece) {
      sxy += (x - mx) * (y - my);
      sxx += (x - mx) ** 2;
    }
  }
  return sxy / sxx;
}
/**
 * The noise of a trace by stretch of fibre: the live acquisition minus the as-built reference at the same distances
 * (the same events, so only the noise is left), clear of the events, as the standard deviation in each window.
 */
function noiseBy(tr, windows) {
  const w = pulseKm(tr);
  const clear = (x) => !tr.events.some((e) => Math.abs(x - e.km) < (e.reflectanceDb != null ? 8 : 1.5) * w);
  const reference = new Map(tr.baseline.map(([x, y]) => [x, y]));
  const residual = tr.points.filter(([x]) => reference.has(x) && clear(x)).map(([x, y]) => [x, y - reference.get(x)]);
  return windows.map(([lo, hi]) => {
    const values = residual.filter(([x]) => x >= lo && x < hi).map((p) => p[1]);
    assert.ok(values.length >= 20, `enough points between ${lo.toFixed(1)} and ${hi.toFixed(1)} km`);
    return std(values);
  });
}

test("the backscatter slopes at the fibre's attenuation: 0.33–0.35 dB/km at 1310 nm, 0.19–0.21 dB/km at 1550 nm", () => {
  for (const id of ["LUS-WB-02", "MS-RY-01", "KH-RW-01", "DK-AS-01"]) {
    const loss = {};
    for (const wavelength of [1310, 1550]) {
      const tr = O.traceFor(id, { wavelength, state: QUIET, now: NOW });
      const [lo, hi] = wavelength === 1310 ? [0.33, 0.35] : [0.19, 0.21];
      assert.ok(tr.attenuationDbKm >= lo && tr.attenuationDbKm <= hi, `${id} at ${wavelength} nm: ${tr.attenuationDbKm} dB/km`);
      assert.ok(tr.points.length <= 800 && tr.baseline.length <= 800, `${id}: at most 800 points`);
      assert.ok(tr.points.every(([x], i) => i === 0 || x > tr.points[i - 1][0]), `${id}: points in order of distance`);
      const w = pulseKm(tr);
      const reference = -slopeOf(tr.baseline, tr.events, w, tr.scale.floorDb);
      const live = -slopeOf(tr.points, tr.events, w, tr.scale.floorDb);
      assert.ok(Math.abs(reference - tr.attenuationDbKm) / tr.attenuationDbKm < 0.03, `${id} at ${wavelength} nm: reference slope ${reference.toFixed(4)} against ${tr.attenuationDbKm}`);
      assert.ok(Math.abs(live - tr.attenuationDbKm) / tr.attenuationDbKm < 0.05, `${id} at ${wavelength} nm: live slope ${live.toFixed(4)} against ${tr.attenuationDbKm}`);
      // The loss of an intact fibre: the attenuation over its length plus the splices, the same as the reference.
      const splices = tr.events.filter((e) => e.type === "splice").reduce((sum, e) => sum + e.lossDb, 0);
      assert.ok(Math.abs(tr.totalLossDb - (tr.attenuationDbKm * tr.opticalKm + splices)) < 0.01, `${id} at ${wavelength} nm: total loss ${tr.totalLossDb}`);
      assert.ok(Math.abs(tr.deltaDb) < 0.005, `${id}: an intact fibre matches its reference (${tr.deltaDb} dB)`);
      loss[wavelength] = tr;
    }
    assert.ok(loss[1310].totalLossDb > loss[1550].totalLossDb, `${id}: more loss at 1310 nm`);
    const ratio = loss[1310].attenuationDbKm / loss[1550].attenuationDbKm;
    assert.ok(ratio > 1.55 && ratio < 1.85, `${id}: 1310/1550 attenuation ratio ${ratio.toFixed(2)}`);
  }
});

test("the twin's live loss sensor moves the attenuation, within the fibre's physical range", () => {
  const m = O.otdrModel("MS-RY-01");
  const raised = fixture({ sensors: { "MS-RY-01": { lossDbPerKm: m.sensorBase + 0.08 } } });
  const before = O.traceFor("MS-RY-01", { state: QUIET, now: NOW });
  const after = O.traceFor("MS-RY-01", { state: raised, now: NOW });
  assert.equal(after.attenuationDbKm, Math.round(Math.min(0.21, m.alpha[1550] + 0.008) * 1e4) / 1e4);
  assert.ok(after.attenuationDbKm > before.attenuationDbKm);
  const crazy = fixture({ sensors: { "MS-RY-01": { lossDbPerKm: 5 } } });
  assert.equal(O.traceFor("MS-RY-01", { wavelength: 1310, state: crazy, now: NOW }).attenuationDbKm, 0.35, "clamped to the fibre's range");
});

test("optical length = route length × the cable's slack (1.5–2.5%) plus 15–30 m slack loops at every closure", () => {
  for (const s of NETWORK.segments) {
    const tr = O.traceFor(s.id, { state: QUIET, now: NOW });
    const n = closuresOf(s.id).length;
    assert.ok(tr.slackPct >= 1.5 && tr.slackPct <= 2.5, `${s.id}: slack ${tr.slackPct}%`);
    assert.ok(tr.loopsM >= 15 * n && tr.loopsM <= 30 * n, `${s.id}: ${tr.loopsM} m of loops for ${n} closures`);
    const expected = s.lengthKm * (1 + tr.slackPct / 100) + tr.loopsM / 1000;
    // (the slack is given to 0.01% and the loops to the metre)
    assert.ok(Math.abs(tr.opticalKm - expected) < s.lengthKm * 0.00005 + 0.0012, `${s.id}: optical ${tr.opticalKm} km, expected ${expected.toFixed(4)}`);
    assert.equal(tr.routeKm, s.lengthKm);
  }
});

test("a reflective launch connector with its dead zone, a fusion splice at every closure, the far-end connector's reflection", () => {
  for (const s of NETWORK.segments) {
    const a = O.traceFor(s.id, { wavelength: 1550, state: QUIET, now: NOW });
    const b = O.traceFor(s.id, { wavelength: 1550, from: s.to, state: QUIET, now: NOW });
    const closures = closuresOf(s.id);
    // Launch at 0 km: reflective, about 0.3 dB, with its dead zone; the end: the far ODF's connector reflection.
    const [launch] = a.events;
    assert.equal(launch.type, "launch");
    assert.equal(launch.km, 0);
    assert.ok(launch.reflectanceDb <= -45 && launch.reflectanceDb >= -56, `${s.id}: launch reflectance ${launch.reflectanceDb}`);
    assert.ok(launch.lossDb >= 0.12 && launch.lossDb <= 0.36, `${s.id}: launch loss ${launch.lossDb}`);
    assert.ok(a.acquisition.deadZones.eventM > 0 && a.acquisition.deadZones.attenuationM > a.acquisition.deadZones.eventM);
    const end = a.events.at(-1);
    assert.equal(end.type, "end");
    assert.ok(Math.abs(end.km - a.opticalKm) < 0.001, `${s.id}: the end at ${end.km} of ${a.opticalKm} km`);
    assert.ok(end.reflectanceDb <= -45, `${s.id}: end reflectance ${end.reflectanceDb}`);
    // One fusion splice per closure, in order, non-reflective, at the closure's route km.
    const splices = a.events.filter((e) => e.type === "splice");
    assert.deepEqual(splices.map((e) => e.closureId), closures.map((c) => c.id), `${s.id}: a splice at every closure`);
    assert.deepEqual(splices.map((e) => e.manhole), closures.map((c) => c.manhole));
    assert.ok(splices.every((e) => e.reflectanceDb === null), `${s.id}: fusion splices do not reflect`);
    splices.forEach((e, i) => assert.equal(e.routeKm, closures[i].km));
    assert.ok(splices.every((e, i) => e.km > (i ? splices[i - 1].km : 0) && e.km < a.opticalKm));
    // Seen from the other end: the same splices, mirrored; the bidirectional average is the true 0.02–0.10 dB.
    const fromB = new Map(b.events.filter((e) => e.type === "splice").map((e) => [e.closureId, e]));
    for (const e of splices) {
      const other = fromB.get(e.closureId);
      assert.ok(Math.abs(other.km - (a.opticalKm - e.km)) < 0.0005, `${s.id} ${e.closureId}: ${other.km} from B, ${e.km} from A`);
      const average = (e.lossDb + other.lossDb) / 2;
      assert.ok(average >= 0.02 - 0.0006 && average <= 0.1 + 0.0006, `${s.id} ${e.closureId}: bidirectional splice loss ${average.toFixed(3)} dB`);
    }
    assert.equal(b.from, s.to);
    assert.equal(b.opticalKm, a.opticalKm);
    // The trace shows them: the launch reflection rises above the backscatter; past the end, the noise floor.
    const w = pulseKm(a);
    const peak = Math.max(...a.points.filter(([x]) => x <= w * 1.2).map((p) => p[1]));
    assert.ok(peak > a.scale.topDb + 2, `${s.id}: launch reflection ${peak} above the backscatter ${a.scale.topDb}`);
    const beyond = a.points.filter(([x]) => x > end.km + 30 * w).map((p) => p[1]);
    if (beyond.length > 10) assert.ok(median(beyond) < a.scale.floorDb + 1.5, `${s.id}: noise floor beyond the end`);
  }
});

test("a fibre break: a Fresnel reflection of about −14 dB, then the trace falls to the noise floor", () => {
  const state = fixture({ cut: "LUS-WB-02", at: 7.2 });
  for (const wavelength of [1310, 1550]) {
    const tr = O.traceFor("LUS-WB-02", { wavelength, state, now: NOW });
    assert.equal(tr.status, "cut");
    const brk = tr.events.at(-1);
    assert.equal(brk.type, "break");
    assert.equal(tr.fault.type, "break");
    assert.ok(brk.reflectanceDb >= -15 && brk.reflectanceDb <= -13, `Fresnel reflection ${brk.reflectanceDb} dB`);
    assert.ok(Math.abs(brk.cableKm - 7.2) <= 0.05, `the break maps to route km ${brk.cableKm}`);
    assert.ok(tr.events.filter((e) => e.type === "splice").every((e) => e.km < brk.km), "no splice is seen beyond the break");
    assert.equal(tr.linkLossDb, null);
    assert.match(tr.summary, /^Break at /);
    const w = pulseKm(tr);
    const before = median(tr.points.filter(([x]) => x > brk.km - 0.3 && x < brk.km - 0.05).map((p) => p[1]));
    const peak = Math.max(...tr.points.filter(([x]) => x >= brk.km - 0.001 && x <= brk.km + 2 * w).map((p) => p[1]));
    assert.ok(before > tr.scale.floorDb + 15, `backscatter before the break ${before}`);
    // A strong reflection: far above the backscatter, or clipped where the receiver saturates.
    assert.ok(peak > before + 10 || (peak > before + 5 && peak >= tr.scale.saturationDb - 0.3), `a strong reflection at the break: ${peak} over ${before} (saturation ${tr.scale.saturationDb})`);
    const after = tr.points.filter(([x]) => x > brk.km + 30 * w).map((p) => p[1]);
    assert.ok(after.length > 50);
    assert.ok(median(after) < tr.scale.floorDb + 1, `noise floor after the break (median ${median(after)})`);
    assert.ok(Math.max(...after) < tr.scale.floorDb + 4.5 && Math.min(...after) > tr.scale.floorDb - 4.5, "nothing but noise beyond the break");
    // The as-built reference still runs to the far end.
    const refEnd = tr.baseline.filter(([x]) => x > tr.opticalKm - 0.6 && x < tr.opticalKm - 0.1).map((p) => p[1]);
    assert.ok(refEnd.length && Math.min(...refEnd) > tr.scale.floorDb + 10, "the reference reaches the far end");
  }
  // From the other end the break is at the rest of the fibre's length.
  const a = O.traceFor("LUS-WB-02", { state, now: NOW });
  const b = O.traceFor("LUS-WB-02", { from: "CO-WB", state, now: NOW });
  assert.ok(Math.abs(a.fault.km + b.fault.km - a.opticalKm) < 0.001);
});

test("noise grows with distance: the far end of a long fibre is noisier than its start, the noise floor noisiest", () => {
  const tr = O.traceFor("DK-AS-01", { wavelength: 1310, state: QUIET, now: NOW });
  const L = tr.opticalKm;
  const w = pulseKm(tr);
  const part = L / 8;
  const [first, , , , , sixth, seventh, last] = noiseBy(tr, Array.from({ length: 8 }, (_, i) => [i * part, Math.min((i + 1) * part, L - 8 * w)]));
  assert.ok(last > sixth && sixth > first && seventh > first, `noise by eighths of the fibre: ${first.toFixed(4)} … ${sixth.toFixed(4)}, ${seventh.toFixed(4)}, ${last.toFixed(4)} dB`);
  assert.ok(last > 3 * first, `the last ${part.toFixed(1)} km: ${last.toFixed(4)} dB against ${first.toFixed(4)} dB at the start`);
  const floor = std(tr.points.filter(([x]) => x > L + 30 * w).map((p) => p[1]));
  assert.ok(floor > 20 * last, `the noise floor: ${floor.toFixed(3)} dB`);
  // The pulse leaves the end of the fibre above the noise (6 dB to spare).
  assert.ok(tr.totalLossDb > 20 && tr.acquisition.dynamicRangeDb >= tr.totalLossDb + 6, `the pulse has the range: ${tr.acquisition.pulse}, ${tr.acquisition.dynamicRangeDb} dB for ${tr.totalLossDb} dB`);
  // A zoomed trace is the same acquisition: the same noise at the same place.
  const zoom = O.traceFor("DK-AS-01", { wavelength: 1310, state: QUIET, now: NOW, startKm: 30, endKm: 31 });
  assert.equal(zoom.window.startKm, 30);
  assert.ok(zoom.points.every(([x]) => x >= 30 && x <= 31));
  const level = (pts) => median(pts.filter(([x]) => x > 30.2 && x < 30.8).map((p) => p[1]));
  assert.ok(Math.abs(level(zoom.points) - level(tr.points)) < 0.05);
});

test("a degrading fibre: a loss step that grows (0.8 dB towards 2.5 dB), larger at 1550 than at 1310 nm", () => {
  const closures = closuresOf("LUS-KH-01");
  const km = Math.round(((closures[2].km + closures[3].km) / 2) * 100) / 100;
  const early = fixture({ degrade: "LUS-KH-01", at: km, since: NOW - 2 * MIN });
  const late = fixture({ degrade: "LUS-KH-01", at: km, since: NOW - 60 * MIN });
  const bend = (state, wavelength) => O.traceFor("LUS-KH-01", { wavelength, state, now: NOW }).events.find((e) => e.type === "bend");
  const e1550 = bend(early, 1550);
  const l1550 = bend(late, 1550);
  const l1310 = bend(late, 1310);
  assert.ok(e1550 && l1550 && l1310, "a bend event on the trace");
  assert.ok(e1550.lossDb >= 0.8 && l1550.lossDb <= 2.5, `${e1550.lossDb} then ${l1550.lossDb} dB`);
  assert.ok(l1550.lossDb > e1550.lossDb + 0.5, "still growing");
  assert.ok(Math.abs(l1310.lossDb - 0.32 * l1550.lossDb) < 0.003, `bend loss at 1310 nm ${l1310.lossDb} against ${l1550.lossDb} at 1550`);
  assert.ok(Math.abs(l1550.cableKm - km) <= 0.05, `at route km ${l1550.cableKm}`);
  const tr = O.traceFor("LUS-KH-01", { state: late, now: NOW });
  assert.equal(tr.status, "degraded");
  assert.ok(tr.deltaDb > 0.8, `the fibre has lost ${tr.deltaDb} dB against its reference`);
  const loc = O.locateBreak("LUS-KH-01", { state: late, now: NOW });
  assert.equal(loc.kind, "degradation");
  assert.ok(Math.abs(loc.cableKm - km) <= 0.05);
  assert.ok(loc.lossRatio1550to1310 > 2.8 && loc.lossRatio1550to1310 < 3.4, `ratio ${loc.lossRatio1550to1310}`);
  assert.match(loc.likelyCause, /macrobend/i);
  // Next to a closure it is the splice in it that is stressed, and the locator puts it in that closure.
  const at = fixture({ degrade: "LUS-KH-01", at: Math.round((closures[4].km + 0.06) * 1000) / 1000, since: NOW - 30 * MIN });
  const spliced = O.traceFor("LUS-KH-01", { state: at, now: NOW }).events.find((e) => e.closureId === closures[4].id);
  assert.equal(spliced.fault, "stressed");
  assert.ok(spliced.deltaDb >= 0.8);
  const near = O.locateBreak("LUS-KH-01", { state: at, now: NOW });
  assert.equal(near.cableKm, closures[4].km);
  assert.equal(near.nearest.closureId, closures[4].id);
  assert.equal(near.nearest.distanceM, 0);
  assert.match(near.likelyCause, /Stressed splice/);
});

test("water in a closure: its splice loss steps up and grows; the locator puts it in that closure's manhole", () => {
  const closure = closuresOf("MS-RY-01")[1];
  const state = fixture({ water: closure.id, since: NOW - 15 * MIN });
  const tr = O.traceFor("MS-RY-01", { state, now: NOW });
  assert.equal(tr.status, "water");
  const e = tr.events.find((x) => x.closureId === closure.id);
  assert.equal(e.fault, "water");
  assert.ok(e.deltaDb >= 0.8 && e.deltaDb <= 2.5, `splice loss up ${e.deltaDb} dB`);
  assert.match(e.note, /Water ingress/);
  const t1310 = O.traceFor("MS-RY-01", { wavelength: 1310, state, now: NOW }).events.find((x) => x.closureId === closure.id);
  assert.ok(t1310.deltaDb < e.deltaDb, "smaller at 1310 nm");
  const loc = O.locateBreak("MS-RY-01", { state, now: NOW });
  assert.equal(loc.kind, "water");
  assert.equal(loc.cableKm, closure.km);
  assert.equal(loc.nearest.closureId, closure.id);
  assert.equal(loc.nearest.manhole, closure.manhole);
  assert.match(loc.likelyCause, /Water ingress/);
  // An excavator heard by the DAS changes nothing optical: no fault to locate, the trace is on watch.
  const dig = fixture({ dig: "LUS-WB-02", at: 5 });
  assert.equal(O.locateBreak("LUS-WB-02", { state: dig, now: NOW }), null);
  const watched = O.traceFor("LUS-WB-02", { state: dig, now: NOW });
  assert.equal(watched.fault, null);
  assert.ok(watched.watch && Math.abs(watched.watch.cableKm - 5) < 1e-9);
});

test("locating a break: optical km → route km within 50 m and within ±(0.5% of the distance + 15 m), tighter from both ends", () => {
  const cases = [
    ["LUS-WB-02", 7.2],
    ["LUS-WB-02", 2.31],
    ["WB-MS-01", 1.1],
    ["RY-QF-01", 2.05],
    ["MS-RY-01", closuresOf("MS-RY-01")[1].km],
    ["LUS-KH-01", 17.44],
    ["RY-SH-01", 11.9],
    ["SH-DK-01", 30.25],
    ["DK-AS-01", 51.37],
  ];
  for (const [id, km] of cases) {
    const s = SEGMENT[id];
    const state = fixture({ cut: id, at: km });
    const loc = O.locateBreak(id, { state, now: NOW });
    assert.equal(loc.kind, "break");
    assert.equal(loc.from, s.from);
    const errorM = Math.abs(loc.routeKm - km) * 1000;
    assert.equal(loc.accuracyM, Math.round(5 * loc.opticalKm + 15), `${id}: accuracy ±(0.5% + 15 m) of ${loc.opticalKm} km`);
    assert.ok(errorM <= loc.accuracyM, `${id} at ${km}: ${errorM.toFixed(1)} m off, ±${loc.accuracyM} m`);
    if (s.lengthKm <= 25) assert.ok(errorM <= 50, `${id} at ${km}: ${errorM.toFixed(1)} m off the true break`);
    // The point on the ground, on the cable's route.
    assert.ok(metres(loc.point, networkAlong(s.points, km).point) <= Math.max(50, loc.accuracyM), `${id}: the pin is on the break`);
    // From both ends: the same break, more precisely.
    const both = loc.fromBothEnds;
    assert.ok(both.accuracyM <= Math.min(both.fromA.accuracyM, both.fromB.accuracyM));
    assert.ok(Math.abs(both.fromA.opticalKm + both.fromB.opticalKm - O.otdrModel(id).opticalKm) < 0.001, `${id}: A and B distances add up to the fibre`);
    assert.ok(Math.abs(both.fromA.opticalKm - O.otdrOpticalKm(O.otdrModel(id), km)) < 1e-4, `${id}: the optical distance of route km ${km}`);
    assert.ok(Math.abs(both.cableKm - km) * 1000 <= Math.max(both.accuracyM, s.lengthKm <= 25 ? 50 : 0), `${id}: both ends ${both.cableKm}`);
    // Measured from the far end, the same place.
    const fromB = O.locateBreak(id, { from: s.to, state, now: NOW });
    assert.equal(fromB.from, s.to);
    assert.ok(Math.abs(fromB.routeKm - (s.lengthKm - km)) * 1000 <= fromB.accuracyM, `${id}: from ${s.to} ${fromB.routeKm} km`);
    assert.ok(Math.abs(fromB.opticalKm - both.fromB.opticalKm) < 1e-9);
    // The nearest closure, the slack loops before the break, the mapping in words.
    const closures = closuresOf(id);
    const nearest = [...closures].sort((x, y) => Math.abs(x.km - both.cableKm) - Math.abs(y.km - both.cableKm))[0];
    assert.equal(loc.nearest.closureId, nearest.id);
    assert.equal(loc.nearest.manhole, nearest.manhole);
    assert.equal(loc.nearest.distanceM, Math.round(Math.abs(nearest.km - both.cableKm) * 1000));
    assert.ok(loc.mapping.loops <= closures.filter((c) => c.km <= km + 0.03).length);
    assert.ok(Math.abs(Number(loc.mapping.text.match(/^\d+\.\d+/)[0]) - loc.opticalKm) < 0.0011, loc.mapping.text);
    // The trace shows the break where the locator says.
    assert.ok(Math.abs(O.traceFor(id, { state, now: NOW }).fault.km - loc.opticalKm) < 0.001);
    assert.ok(loc.likelyCause.length > 20);
  }
});

test("the locator names the dig permit next to the break, maps it, and says nothing for a sound cable", () => {
  const state = fixture({ cut: "LUS-WB-02", at: 7.2 });
  const loc = O.locateBreak("LUS-WB-02", { state, now: NOW });
  const expected = NETWORK.permits.filter((p) => p.segment === "LUS-WB-02" && Math.abs(p.km - loc.fromBothEnds.cableKm) <= 1.5).map((p) => p.id);
  assert.deepEqual(loc.permitsNearby.map((p) => p.id), expected);
  assert.ok(expected.includes("DP-26-4644"));
  assert.ok(loc.permitsNearby[0].distanceM < 600);
  assert.match(loc.likelyCause, /Third-party excavation: .*DP-26-4644/);
  assert.equal(loc.incident.id, "NI-TCUT01");
  assert.ok(loc.reflectanceDb <= -13 && loc.reflectanceDb >= -15);
  const map = O.locatorMap(loc);
  assert.equal(map.type, "map");
  assert.ok(map.points.some((p) => p.kind === "fault") && map.points.some((p) => p.kind === "permit") && map.points.some((p) => p.kind === "closure"));
  assert.equal(map.rings.length, 2);
  assert.equal(O.locatorMap(null), null);
  assert.equal(O.locateBreak("LUS-WB-02", { state: QUIET, now: NOW }), null);
  assert.equal(O.locateBreak("KH-RW-01", { state, now: NOW }), null, "only the cut cable has a break");
});

test("bad requests: an unknown cable, a wavelength other than 1310/1550, an end that is not on the cable", () => {
  assert.throws(() => O.traceFor("NO-SUCH-01", { state: QUIET }), (e) => e.status === 404);
  assert.throws(() => O.traceFor("LUS-WB-02", { wavelength: 1625, state: QUIET }), (e) => e.status === 400);
  assert.throws(() => O.traceFor("LUS-WB-02", { from: "CO-KH", state: QUIET }), (e) => e.status === 400);
  assert.throws(() => O.locateBreak("NO-SUCH-01", { state: QUIET }), (e) => e.status === 404);
  // Lower case and the name of the other end work.
  assert.equal(O.traceFor("lus-wb-02", { from: "co-wb", state: QUIET, now: NOW }).from, "CO-WB");
});

test("the cables view: every cable the RFTS tests, the faults first, with the RTUs", () => {
  const state = fixture({ cut: "LUS-WB-02", at: 7.2 });
  const v = O.cablesView({ state, now: NOW });
  assert.equal(v.cables.length, NETWORK.segments.length);
  assert.equal(v.cables[0].id, "LUS-WB-02");
  assert.equal(v.cables[0].monitor, "break");
  assert.match(v.cables[0].lastTest.result, /^Break at \d+\.\d{3} km$/);
  assert.equal(v.summary.breaks, 1);
  assert.equal(v.summary.cables, NETWORK.segments.length);
  assert.equal(v.summary.monitoredFibres, v.cables.reduce((sum, c) => sum + c.monitoredFibres.length, 0));
  assert.ok(v.rtus.length >= 1 && v.rtus.some((r) => r.faults === 1));
  const quiet = O.cablesView({ state: QUIET, now: NOW });
  assert.ok(quiet.cables.every((c) => c.monitor === "ok" && /^Normal · ±0\.00 dB vs reference$/.test(c.lastTest.result)));
  const water = O.cablesView({ state: fixture({ water: closuresOf("MS-RY-01")[1].id }), now: NOW });
  assert.equal(water.cables[0].id, "MS-RY-01");
  assert.equal(water.cables[0].monitor, "water");
  // The figures the alarm storm quotes.
  const rf = O.rftsOf("LUS-WB-02", 7.2);
  assert.equal(rf.fibres.length, 4);
  assert.ok(Math.abs(rf.faultOpticalKm - O.locateBreak("LUS-WB-02", { state, now: NOW }).opticalKm) < 0.001);
});

// ---------- the acceptance test ----------
const LINK = ["MS-RY-01", "RY-QF-01"];
const firsts = [];

test("acceptance: both directions at 1310 and 1550 nm against QNBN's rule (0.3 dB per connector + 0.7 dB/km)", async () => {
  assert.deepEqual({ ...O.ACCEPTANCE_RULE, text: undefined }, { perConnectorDb: 0.3, perKmDb: 0.7, spliceMaxDb: 0.1, connectorMaxDb: 0.5, returnLossMinDb: 35, text: undefined });
  for (let i = 1; i <= 10; i++) firsts.push(await O.acceptanceTest({ orderId: `SO-26-T${String(i).padStart(3, "0")}`, segments: LINK, label: `Test link ${i}`, now: NOW + i * 1000 }));
  for (const t of firsts) {
    assert.match(t.id, /^AT-26-\d{4}$/);
    assert.equal(t.attempt, 1);
    assert.equal(t.link.a, "CO-MS");
    assert.equal(t.link.b, "POP-QF");
    assert.equal(t.link.connectors, 2);
    assert.equal(t.fibres.length, 2);
    assert.deepEqual(t.method.directions, ["A→B", "B→A"]);
    assert.deepEqual(t.method.wavelengths, [1310, 1550]);
    for (const f of t.fibres) {
      // Two ODF connectors, the splices at every closure of both cables and the splice tray at Al Rayyan.
      assert.equal(f.events.filter((e) => e.type === "connector").length, 2);
      const closureIds = f.events.filter((e) => e.closureId).map((e) => e.closureId);
      assert.deepEqual(closureIds, [...closuresOf("MS-RY-01"), ...closuresOf("RY-QF-01")].map((c) => c.id));
      for (const lambda of [1310, 1550]) {
        const x = f.totals[lambda];
        assert.ok(Math.abs(x.limitDb - (0.3 * 2 + 0.7 * t.link.opticalKm)) < 0.002, `limit ${x.limitDb}`);
        assert.equal(x.pass, x.ab < x.limitDb && x.ba < x.limitDb);
        assert.ok(Math.abs(x.avg - (x.ab + x.ba) / 2) < 0.002);
        const [lo, hi] = lambda === 1310 ? [0.33, 0.35] : [0.19, 0.21];
        assert.ok(x.alphaDbKm >= lo - 0.001 && x.alphaDbKm <= hi + 0.001);
      }
      for (const e of f.events) {
        const limit = e.type === "splice" ? 0.1 : 0.5;
        assert.equal(e.limitDb, limit);
        const lossOk = [1310, 1550].every((lambda) => e.loss[lambda].avg <= limit + 1e-9);
        const reflOk = !e.reflectance || (e.reflectance.ab <= -35 && e.reflectance.ba <= -35);
        assert.equal(e.pass, lossOk && reflOk, `${t.id} event ${e.n}`);
        if (e.type === "splice") assert.equal(e.reflectance, null);
      }
      assert.equal(f.pass, f.events.every((e) => e.pass) && f.totals[1310].pass && f.totals[1550].pass);
    }
    assert.equal(t.result, t.fibres.every((f) => f.pass) ? "pass" : "fail");
    assert.equal(t.traces.length, 4, "two fibres × two wavelengths");
    for (const tr of t.traces) {
      assert.ok(tr.ab.length > 100 && tr.ab.length <= 420 && tr.ba.length > 100);
      assert.equal(tr.markers.length, t.fibres[tr.fibre - 1].events.length);
      assert.equal(tr.leads.length, 2);
    }
  }
  assert.equal(new Set(firsts.map((t) => t.id)).size, firsts.length, "every test has its own ID");
});

test("acceptance: a new order's first test may fail on one splice → a re-splice task; the re-test passes", async () => {
  const failed = firsts.filter((t) => t.result === "fail");
  const passed = firsts.filter((t) => t.result === "pass");
  assert.ok(failed.length >= 2 && passed.length >= 1, `${failed.length} failed, ${passed.length} passed first time`);
  for (const t of passed) {
    assert.equal(t.task, null);
    assert.deepEqual(t.failures, []);
  }
  for (const t of failed) {
    assert.equal(t.failures.length, 1, "one splice over the limit");
    const [bad] = t.failures;
    assert.equal(bad.type, "splice");
    assert.ok(bad.closureId, "in a closure in a manhole");
    assert.ok(bad.lossDb > 0.1 && bad.lossDb1310 > 0.1, `${bad.lossDb} dB at 1550 nm, ${bad.lossDb1310} at 1310`);
    assert.ok(Math.abs(bad.excessDb - (Math.max(bad.lossDb, bad.lossDb1310) - 0.1)) < 0.002);
    assert.match(t.task.id, /^RS-26-\d{4}$/);
    assert.equal(t.task.status, "open");
    assert.equal(t.task.closureId, bad.closureId);
    assert.equal(t.task.excessDb, bad.excessDb);
    assert.equal(t.task.orderId, t.orderId);
    assert.match(t.task.text, new RegExp(`^Re-splice fibre ${bad.fibre} in ${bad.closureId}`));
    assert.equal(t.signatures.find((s) => s.role === "Accepted by").signed, false);
  }
  const t = failed[0];
  const again = await O.acceptanceTest({ orderId: t.orderId, segments: LINK, now: NOW + 3_600_000, by: "Arjun Nair" });
  assert.equal(again.attempt, 2);
  assert.equal(again.result, "pass");
  assert.equal(again.afterTask, t.task.id);
  assert.equal(again.task, null);
  const fixedEvent = again.fibres[t.failures[0].fibre - 1].events[t.failures[0].n - 1];
  assert.equal(fixedEvent.closureId, t.failures[0].closureId);
  assert.ok(fixedEvent.loss[1550].avg <= 0.1 && fixedEvent.pass);
  assert.match(fixedEvent.note, new RegExp(`Re-spliced \\(task ${t.task.id}\\)`));
  assert.equal(O.acceptanceById(t.id).task.status, "done", "the re-test closes the task");
  assert.ok(again.signatures.every((s) => s.signed));
  // A test without an order is a one-off measurement: it never invents a failure.
  const adhoc = await O.acceptanceTest({ segments: ["WB-MS-01"], label: "Spare fibres West Bay ↔ Msheireb", now: NOW });
  assert.equal(adhoc.result, "pass");
  assert.equal(adhoc.orderId, null);
  // More connectors (a patch at the junction and one in the building): a larger allowance.
  const patched = await O.acceptanceTest({ segments: LINK, connectors: 4, label: "Patched link", now: NOW });
  assert.equal(patched.link.connectors, 4);
  assert.equal(patched.fibres[0].events.filter((e) => e.type === "connector").length, 4);
  assert.ok(Math.abs(patched.fibres[0].totals[1550].limitDb - (0.3 * 4 + 0.7 * patched.link.opticalKm)) < 0.002);
  // The order's tests, newest first, with the latest in full; the open tasks.
  const list = await O.acceptanceTests({ order: t.orderId });
  assert.deepEqual(list.tests.map((x) => x.id), [again.id, t.id]);
  assert.equal(list.latest.id, again.id);
  assert.equal(list.latest.traces.length, 4);
  assert.ok(list.tasks.every((x) => x.status === "open" && x.orderId === t.orderId));
  const all = await O.acceptanceTests();
  assert.ok(all.tasks.length === failed.length - 1, "the other failed orders still have their task open");
  assert.equal((await O.acceptanceFor(t.orderId)).id, again.id);
  assert.equal((await O.acceptanceFor(t.id)).id, t.id);
  assert.equal(await O.acceptanceFor("SO-NONE"), null);
});

test("acceptance: kept in NOC_DATA_DIR (noc-otdr.json) across a reload, with a QNBN-branded certificate", async () => {
  const file = path.join(DIR, "noc-otdr.json");
  assert.ok(fs.existsSync(file));
  const kept = JSON.parse(fs.readFileSync(file, "utf8"));
  assert.equal(kept.version, 1);
  assert.ok(kept.tests.length >= firsts.length + 3);
  await O.load();
  const failed = firsts.find((t) => t.result === "fail");
  assert.equal(O.acceptanceById(failed.id).id, failed.id);
  const html = await O.certificateHtml(failed.id);
  assert.match(html, /^<!doctype html>/i);
  for (const text of [failed.id, "OTDR Acceptance Test Certificate", "NOT ACCEPTED · FAIL", failed.task.id, "Re-splice required", "Arjun Nair", "Khalid Al-Marri", "Mariam Al-Sulaiti", "Msheireb", "/brand/qnbn-logo.png"]) assert.ok(html.includes(text), `the certificate shows ${text}`);
  assert.ok((html.match(/<svg /g) ?? []).length >= 4, "the traces as inline SVG");
  const passed = (await O.acceptanceTests({ order: failed.orderId })).tests[0];
  const ok = await O.certificateHtml(passed.id);
  assert.ok(ok.includes("ACCEPTED · PASS") && !ok.includes("NOT ACCEPTED"));
  assert.throws(() => O.acceptanceById("AT-26-9999"), (e) => e.status === 404);
  await assert.rejects(O.acceptanceTest({ segments: [] }), (e) => e.status === 400);
  await assert.rejects(O.acceptanceTest({ segments: ["MS-RY-01", "KH-RW-01"] }), (e) => e.status === 400 && /do not join up/.test(e.message));
  await assert.rejects(O.acceptanceTest({ segments: ["NO-SUCH-01"] }), (e) => e.status === 404);
});

// ---------- the routes and the AI views ----------
const ctx = { cite: (ref) => ({ id: "S1", ...ref }), data: (value, max = 160) => String(value ?? "").slice(0, max) };

test("routes: the RFTS, the locator, the acceptance tests and their certificate; the service for noc-otdr.json", async () => {
  const byKey = new Map(otdrRoutes.routes.map((r) => [`${r.method} ${r.path}`, r]));
  for (const key of ["GET /api/noc/otdr/cables", "GET /api/noc/otdr/acceptance", "POST /api/noc/otdr/acceptance", "GET /api/noc/otdr/acceptance/:testId", "GET /api/noc/otdr/acceptance/:testId/certificate", "GET /api/noc/otdr/:segmentId/locate", "GET /api/noc/otdr/:segmentId"]) {
    assert.ok(byKey.has(key), key);
    assert.ok(byKey.get(key).label?.length > 10 && typeof byKey.get(key).handler === "function");
  }
  assert.equal(byKey.get("POST /api/noc/otdr/acceptance").permission, "missions.manage");
  assert.equal(byKey.get("GET /api/noc/otdr/acceptance/:testId/certificate").html, true);
  assert.equal(otdrRoutes.service, O.otdrService);
  assert.equal(otdrRoutes.service.name, "otdr");
  for (const fn of ["load", "start", "reset"]) assert.equal(typeof otdrRoutes.service[fn], "function");
  assert.ok(otdrRoutes.service.events instanceof EventEmitter);
  // An order's acceptance test from its service's route (the order's own cables).
  const order = qnbn.order("SO-26-4257");
  const path0 = qnbn.service(order.service).path;
  const run = await byKey.get("POST /api/noc/otdr/acceptance").handler({ body: { orderId: order.id }, query: {}, params: {} }, { by: "Test" });
  assert.deepEqual(run.link.segments, path0);
  assert.equal(run.orderId, order.id);
  assert.equal(run.by, "Test");
  const got = await byKey.get("GET /api/noc/otdr/acceptance/:testId").handler({ params: { testId: run.id }, query: {} });
  assert.equal(got.id, run.id);
  assert.ok(Array.isArray(got.traces));
  const html = await byKey.get("GET /api/noc/otdr/acceptance/:testId/certificate").handler({ params: { testId: run.id }, query: {} });
  assert.ok(html.includes(run.id));
});

test("AI views: otdr (a cable's trace, events and any fault's location; all cables without one) and acceptance", async () => {
  const one = await views.otdr.run({ cable: "LUS-WB-02" }, ctx);
  assert.equal(one.output.cable.id, "LUS-WB-02");
  assert.equal(one.output.events.length, closuresOf("LUS-WB-02").length + 2);
  assert.ok(one.output.trace1550.attenuationDbKm < one.output.trace1310.attenuationDbKm);
  assert.ok("location" in one.output && one.output.ref.label.includes("LUS-WB-02"));
  assert.ok(one.visuals.some((v) => v.type === "kpis") && one.visuals.some((v) => v.type === "table"));
  assert.equal(one.rows, one.output.events.length);
  const byName = await views.otdr.run({ cable: "Lusail" }, ctx);
  assert.ok(byName.output.cable.id.startsWith("LUS"));
  const all = await views.otdr.run({}, ctx);
  assert.equal(all.output.summary.cables, NETWORK.segments.length);
  assert.equal(all.rows, NETWORK.segments.length);
  assert.match((await views.otdr.run({ cable: "NO-SUCH-99" }, ctx)).error, /No cable/);
  const failed = firsts.find((t) => t.result === "fail");
  const a = await views.acceptance.run({ id: failed.id }, ctx);
  assert.equal(a.output.test.id, failed.id);
  assert.equal(a.output.test.result, "fail");
  assert.equal(a.output.totals.length, 4);
  assert.equal(a.output.failures.length, 1);
  assert.equal(a.output.task.id, failed.task.id);
  const byOrder = await views.acceptance.run({ id: failed.orderId }, ctx);
  assert.equal(byOrder.output.test.result, "pass", "an order's latest test: the re-test");
  const latest = await views.acceptance.run({}, ctx);
  assert.ok(latest.output.tests.length >= 10 && latest.output.rule.includes("0.7 dB/km"));
  assert.match((await views.acceptance.run({ id: "AT-26-9999" }, ctx)).error, /No OTDR acceptance test/);
});

test("nothing touched the live twin or the real data folder", () => {
  assert.equal(mtimeOf(LIVE_TWIN_FILE), liveTwinMtime);
  assert.equal(mtimeOf(LIVE_OTDR_FILE), liveOtdrMtime);
});
