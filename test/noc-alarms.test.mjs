// The NOC's alarm storm and its correlation (server/noc/alarm-storm.js) on fixtures of the network twin: the raw alarms
// every system sends for each kind of incident (RFTS, the operators' NMS over A2A, protection switches, the 5G RAN,
// the DAS, the closures' IoT sensors, the CO's BMS and power), the trickle of a normal day, the root-cause groups by
// topology with their compression, the console's view, the route and the AI view. Every incident is a fixture built
// from NETWORK: nothing here touches the live twin, the real data folder or the AI model.
import { test } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const DIR = fs.mkdtempSync(path.join(os.tmpdir(), "noc-alarms-"));
for (const [key, value] of Object.entries({ ACS_ENDPOINT: "https://acs.example.invalid", VOICELIVE_ENDPOINT: "https://ai.example.invalid", EMBEDDING_ENDPOINT: "https://ai.example.invalid", SEARCH_ENDPOINT: "https://search.example.invalid", CHAT_DEPLOYMENT: "" })) process.env[key] ??= value;
process.env.QNBN_FILE = path.join(DIR, "qnbn.json");
process.env.NOC_DATA_DIR = DIR;
process.on("exit", () => fs.rmSync(DIR, { recursive: true, force: true }));

const LIVE_TWIN_FILE = path.join(import.meta.dirname, "..", "data", "network-twin.json");
const liveTwinMtime = fs.existsSync(LIVE_TWIN_FILE) ? fs.statSync(LIVE_TWIN_FILE).mtimeMs : null;

const { NETWORK } = await import("../server/network-twin.js");
const A = await import("../server/noc/alarm-storm.js");
const { rftsOf } = await import("../server/noc/otdr.js");
const { views } = await import("../server/noc/alarms-views.js");
const alarmRoutes = await import("../server/noc/alarms-routes.js");

const MIN = 60_000;
const H = 3_600_000;
const AT = Date.parse("2026-11-23T09:24:00Z");
const SEGMENT = Object.fromEntries(NETWORK.segments.map((s) => [s.id, s]));
const closuresOf = (id) => NETWORK.closures.filter((c) => c.segment === id).sort((a, b) => a.km - b.km);
const round1 = (v) => Math.round(v * 10) / 10;
const sum = (o) => Object.values(o).reduce((s, n) => s + n, 0);
const before = (list, now) => list.filter((a) => Date.parse(a.at) <= now);

/** Each circuit's state with these cables cut, the way the twin works it out: up, on its protection path, or down. */
function circuitsWith(down) {
  return NETWORK.circuits.map((c) => {
    if (!c.path.some((s) => down.has(s))) return { ...c, status: "up" };
    return { ...c, status: c.protection && !c.protection.some((s) => down.has(s)) ? "rerouted" : "down" };
  });
}

/** An incident as the twin raises it (only the fields the storm and the console read). */
function incident({ id, kind, target, km = null, at = AT, status = "active", resolvedAt = null }) {
  const mine = kind === "cut" ? circuitsWith(new Set([target])).filter((c) => c.path.includes(target)) : [];
  const title = { cut: `Fibre cut on ${target} at ${km} km`, degrade: `Fibre degrading on ${target} at ${km} km`, dig: `Excavation next to ${target} at ${km} km`, water: `Water ingress in ${target}`, power: `Mains and generator failure at ${target}` }[kind];
  return {
    id,
    at: new Date(at).toISOString(),
    status,
    kind,
    target,
    km,
    title,
    impact: { down: mine.filter((c) => c.status === "down").map((c) => c.id), rerouted: mine.filter((c) => c.status === "rerouted").map((c) => c.id), clients: [...new Set(mine.map((c) => c.client))] },
    missionId: `M-${id}`,
    runbook: `runbook-${kind}`,
    resolvedAt: resolvedAt ? new Date(resolvedAt).toISOString() : null,
  };
}

/** The twin's view with these incidents (never the live twin): cables, closures, sites cut off or on batteries, circuits, 5G sites. */
function twinView(incidents = []) {
  const active = incidents.filter((i) => i.status !== "resolved");
  const of = (kind) => new Map(active.filter((i) => i.kind === kind).map((i) => [i.target, i.km]));
  const [cuts, degrades, digs, water, power] = ["cut", "degrade", "dig", "water", "power"].map(of);
  const down = new Set(cuts.keys());
  const circuits = circuitsWith(down);
  const seen = new Set(["CO-WB", "CO-MS"]);
  const queue = [...seen];
  while (queue.length) {
    const here = queue.shift();
    for (const s of NETWORK.segments) {
      if (down.has(s.id) || (s.from !== here && s.to !== here)) continue;
      const next = s.from === here ? s.to : s.from;
      if (!seen.has(next)) seen.add(next) && queue.push(next);
    }
  }
  const byId = new Map(circuits.map((c) => [c.id, c]));
  return {
    sites: NETWORK.sites.map((s) => ({ ...s, status: power.has(s.id) ? "battery" : "ok", isolated: !seen.has(s.id) })),
    segments: NETWORK.segments.map((s) => ({ id: s.id, from: s.from, to: s.to, status: cuts.has(s.id) ? "cut" : degrades.has(s.id) ? "degraded" : digs.has(s.id) ? "at_risk" : "ok", faultKm: cuts.get(s.id) ?? degrades.get(s.id) ?? digs.get(s.id) ?? null })),
    closures: NETWORK.closures.map((c) => ({ ...c, status: water.has(c.id) ? "water" : "ok" })),
    circuits: circuits.map(({ id, client, type, bandwidth, criticality, status, path: p, protection }) => ({ id, client, type, bandwidth, criticality, status, path: p, protection })),
    cells: NETWORK.cells.map((x) => {
      const circuit = x.circuit ? byId.get(x.circuit) : null;
      return { ...x, status: circuit ? circuit.status : !seen.has(x.hub) ? "down" : power.has(x.hub) ? "battery" : "up" };
    }),
    incidents,
  };
}

const CUT = incident({ id: "NI-CUT001", kind: "cut", target: "LUS-WB-02", km: 7.2 });
const CUT_STATE = twinView([CUT]);

test("the alarm sources: the systems that report to QNBN's NOC", () => {
  assert.deepEqual(Object.keys(A.ALARM_SOURCES), ["rfts", "ooredoo", "vodafone", "olp", "ran", "das", "iot", "bms"]);
  assert.equal(A.ALARM_SOURCES.rfts.label, "RFTS");
  assert.equal(A.ALARM_SOURCES.ooredoo.label, "Ooredoo NMS · A2A");
  assert.equal(A.ALARM_SOURCES.vodafone.label, "Vodafone NMS · A2A");
  assert.equal(A.ALARM_SOURCES.ran.label, "5G RAN");
  assert.equal(A.ALARM_SOURCES.das.label, "DAS");
  assert.equal(A.ALARM_SOURCES.iot.label, "IoT closure");
  assert.equal(A.ALARM_SOURCES.bms.label, "CO BMS / power");
  assert.deepEqual(A.SEVERITIES, ["critical", "major", "minor", "warning", "cleared"]);
});

test("a fibre cut: every system that sees it sends its own alarms in the first minutes", () => {
  const storm = A.stormOf(CUT, CUT_STATE);
  assert.ok(storm.length >= 80 && storm.length <= 300, `${storm.length} alarms`);
  assert.deepEqual(A.stormOf(CUT, CUT_STATE), storm, "the same storm for every console");
  assert.equal(new Set(storm.map((a) => a.id)).size, storm.length, "unique IDs");
  assert.ok(storm.every((a, i) => i === 0 || a.at >= storm[i - 1].at), "in the order they arrive");
  assert.ok(storm.every((a) => Date.parse(a.at) >= AT - 5 * MIN && Date.parse(a.at) <= AT + 3 * MIN), "within the first minutes");
  assert.ok(storm.every((a) => a.incident === CUT.id && A.SEVERITIES.includes(a.severity) && A.ALARM_SOURCES[a.source]));
  // The DAS heard the excavator before the fibre broke.
  const das = storm.filter((a) => a.source === "das");
  assert.ok(das.length >= 2 && das.every((a) => Date.parse(a.at) < AT));
  // The RFTS: a break on every monitored fibre at the same optical distance, then its cable-cut verdict.
  const rf = rftsOf("LUS-WB-02", 7.2);
  const breaks = storm.filter((a) => a.kind === "break");
  assert.equal(breaks.length, rf.fibres.length);
  assert.deepEqual(breaks.map((a) => a.object.split(" · ")[1]).sort(), [...rf.fibres].sort());
  assert.ok(breaks.every((a) => a.source === "rfts" && a.severity === "critical" && a.text.includes(`${rf.faultOpticalKm.toFixed(3)} km`)));
  assert.equal(storm.filter((a) => a.kind === "cable-cut").length, 1);
  // Every circuit of the operators (over A2A) and every protected circuit riding the cable raises alarms.
  const riding = NETWORK.circuits.filter((c) => c.path.includes("LUS-WB-02"));
  const status = new Map(CUT_STATE.circuits.map((c) => [c.id, c.status]));
  for (const c of riding.filter((x) => /^(Ooredoo|Vodafone)/.test(x.client) || status.get(x.id) === "rerouted")) assert.ok(storm.some((a) => a.circuit === c.id), `${c.id} (${c.client})`);
  // Ooredoo's 14 × 10G 5G backhaul is protected: LOS on every port at both ends, an APS switch per port, no outage.
  const oor = storm.filter((a) => a.circuit === "OOR-5G-LUS");
  assert.equal(new Set(oor.filter((a) => a.kind === "los").map((a) => a.object)).size, 14 * 2);
  assert.equal(oor.filter((a) => a.kind === "aps").length, 14);
  assert.ok(oor.filter((a) => a.kind === "los" && a.severity !== "cleared").every((a) => a.source === "ooredoo" && a.severity === "major"));
  assert.ok(!oor.some((a) => a.kind === "service"));
  // Vodafone's 6 × 10G is not: LOS critical on every port, service down, and its 5G sites go off air.
  const vfq = storm.filter((a) => a.circuit === "VFQ-LUS-06");
  assert.equal(new Set(vfq.filter((a) => a.kind === "los").map((a) => a.object)).size, 6 * 2);
  assert.ok(vfq.filter((a) => a.kind === "los" && a.severity !== "cleared").every((a) => a.source === "vodafone" && a.severity === "critical"));
  assert.equal(vfq.filter((a) => a.kind === "service").length, 1);
  const vfqCells = NETWORK.cells.filter((c) => c.circuit === "VFQ-LUS-06");
  assert.equal(storm.filter((a) => a.kind === "ng-down" && vfqCells.some((c) => c.id === a.cell)).length, vfqCells.length);
  assert.equal(storm.filter((a) => a.kind === "cell-down" && vfqCells.some((c) => c.id === a.cell)).length, vfqCells.length * 3);
  // Ooredoo's 5G sites stay on air on the protection path: a transport warning each.
  const oorCells = NETWORK.cells.filter((c) => c.circuit === "OOR-5G-LUS");
  assert.equal(storm.filter((a) => a.kind === "transport" && a.source === "ran").length, oorCells.length);
  // The other protected circuits: QNBN's optical line protection switches them.
  for (const c of riding.filter((x) => !/^(Ooredoo|Vodafone)/.test(x.client) && status.get(x.id) === "rerouted")) {
    assert.deepEqual(storm.filter((a) => a.circuit === c.id).map((a) => `${a.source}:${a.kind}`).sort(), ["olp:aps", "olp:olp-los"]);
  }
  // A torn fibre flaps: some ports clear and raise again.
  assert.ok(storm.some((a) => a.severity === "cleared" && /flapping/.test(a.text)));
  for (const source of ["rfts", "das", "ooredoo", "vodafone", "olp", "ran"]) assert.ok(storm.some((a) => a.source === source), source);
});

test("correlation: the whole storm is one root cause on the cut cable, with its compression and its reasoning", () => {
  const now = AT + 10 * MIN;
  const storm = before(A.stormOf(CUT, CUT_STATE), now);
  const v = A.alarmView({ minutes: 60, state: CUT_STATE, now });
  const [g] = v.groups;
  assert.equal(g.incident.id, CUT.id, "the active incident comes first");
  assert.equal(g.key, "segment:LUS-WB-02");
  assert.equal(g.type, "cable");
  assert.equal(g.status, "active");
  assert.equal(g.severity, "critical");
  assert.equal(g.count, storm.length);
  assert.equal(g.compression, `${storm.length} alarms → 1 incident`);
  assert.equal(g.noiseRemovedPct, round1(((storm.length - 1) / storm.length) * 100));
  assert.ok(g.noiseRemovedPct >= 99);
  assert.equal(g.confidence, 0.98);
  assert.equal(g.title, CUT.title);
  assert.match(g.reasoning, /^All \d+ alarms share LUS-WB-02: \d+ RFTS breaks .* one fibre cut\.$/);
  assert.match(g.reasoning, /Ooredoo and Vodafone over A2A/);
  assert.deepEqual(new Set(g.sources.map((s) => s.label)), new Set(["RFTS", "Ooredoo NMS · A2A", "Vodafone NMS · A2A", "Protection (APS)", "5G RAN", "DAS", ...(storm.some((a) => a.source === "iot") ? ["IoT closure"] : [])]));
  assert.equal(g.sources.reduce((n, s) => n + s.count, 0), g.count);
  assert.equal(sum(g.bySeverity), g.count);
  assert.ok(Date.parse(g.firstAt) < AT && Date.parse(g.lastAt) <= now);
  assert.deepEqual(g.incident, { id: CUT.id, kind: "cut", title: CUT.title, status: "active", at: CUT.at, missionId: CUT.missionId, runbook: CUT.runbook, target: "LUS-WB-02" });
  assert.ok(g.circuits >= 5 && g.cells >= 6 && g.sample.length === 3 && g.sample[0].severity === "critical");
  // The raw stream: every alarm in exactly one group, the incident's in its group, the trickle elsewhere.
  const ids = new Set(v.groups.map((x) => x.id));
  assert.equal(v.raw.length, Math.min(300, v.stats.raw));
  assert.ok(v.raw.every((a, i) => i === 0 || a.at <= v.raw[i - 1].at), "newest first");
  assert.ok(v.raw.every((a) => ids.has(a.group) && !("topo" in a) && !("evidence" in a)));
  assert.ok(v.raw.filter((a) => a.incident === CUT.id).every((a) => a.group === g.id));
  assert.ok(v.raw.filter((a) => a.incident !== CUT.id).every((a) => a.group !== g.id), "the normal day's alarms are not the cut");
  // The figures.
  const trickle = A.trickleOf(now - 60 * MIN, now, CUT_STATE);
  assert.equal(v.stats.raw, storm.length + trickle.length);
  assert.equal(v.stats.groups, v.groups.length);
  assert.equal(v.stats.noiseRemovedPct, round1(((v.stats.raw - v.groups.length) / v.stats.raw) * 100));
  assert.equal(v.stats.incidents, 1);
  assert.equal(v.stats.activeIncidents, 1);
  assert.equal(sum(v.stats.bySource), v.stats.raw);
  assert.equal(sum(v.stats.bySeverity), v.stats.raw);
  assert.equal(v.stats.active, v.raw.filter((a) => a.state === "active").length);
  assert.equal(v.minutes, 60);
  assert.equal(v.at, new Date(now).toISOString());
});

test("the storm arrives over the first minutes after the incident", () => {
  const counts = [AT + 2_000, AT + 20_000, AT + 60_000, AT + 10 * MIN].map((now) => A.alarmView({ minutes: 60, state: CUT_STATE, now }).raw.filter((a) => a.incident === CUT.id).length);
  assert.ok(counts[0] >= 3, "the DAS warnings were already there");
  assert.ok(counts[0] < counts[1] && counts[1] < counts[2] && counts[2] <= counts[3], `alarms so far: ${counts.join(" → ")}`);
  assert.equal(counts[3], A.stormOf(CUT, CUT_STATE).length);
});

test("a normal day: a believable trickle of minor and warning alarms, the same on every console, never empty", () => {
  const quiet = twinView([]);
  const T0 = Date.parse("2026-11-22T21:00:00Z");
  let flapping = 0;
  let sources = new Set();
  for (let h = 0; h < 24; h++) {
    const now = T0 + h * H + 17 * MIN;
    const v = A.alarmView({ minutes: 60, state: quiet, now });
    assert.deepEqual(A.alarmView({ minutes: 60, state: quiet, now }), v, "deterministic");
    assert.ok(v.raw.length >= 3 && v.raw.length <= 60, `hour ${h}: ${v.raw.length} alarms`);
    assert.ok(v.raw.every((a) => ["minor", "warning", "cleared"].includes(a.severity) && a.incident === null));
    assert.ok(v.groups.every((g) => !g.incident && g.compression.endsWith("→ 1 condition")));
    assert.ok(v.groups.length <= v.raw.length);
    assert.equal(v.stats.activeIncidents, 0);
    assert.deepEqual(v.raw.map((a) => a.id).sort(), A.trickleOf(now - 60 * MIN, now, quiet).map((a) => a.id).sort());
    if (v.groups.some((g) => /^NG link flapping on CELL-/.test(g.title))) flapping++;
    for (const a of v.raw) sources.add(a.source);
  }
  assert.ok(flapping >= 8, `a flapping 5G site in ${flapping} of 24 hours`);
  assert.deepEqual([...sources].sort(), ["bms", "das", "iot", "ran", "rfts"]);
  // A flapping 5G site is the operator's radio, not the fibre: one group per site, its reasoning says so.
  const now = T0 + 17 * MIN;
  const flap = A.alarmView({ minutes: 24 * 60, state: quiet, now }).groups.find((g) => /flapping/.test(g.title));
  assert.match(flap.reasoning, /not QNBN's fibre; told to .* over A2A/);
  assert.ok(flap.count >= 8 && flap.sources.length === 1 && flap.sources[0].source === "ran");
});

test("the trickle leaves out the plant in fault: its storm speaks for it", () => {
  const power = incident({ id: "NI-PWR001", kind: "power", target: "CO-RY" });
  const state = twinView([CUT, power]);
  const day = A.trickleOf(AT, AT + 24 * H, state);
  assert.ok(day.length > 200);
  assert.ok(!day.some((a) => a.segment === "LUS-WB-02"));
  assert.ok(!day.some((a) => a.site === "CO-RY"));
  assert.ok(day.every((a) => a.incident === null));
});

test("each kind of incident has its own storm and its own root cause", () => {
  const water = closuresOf("MS-RY-01")[1];
  const cases = [
    { inc: incident({ id: "NI-DEG001", kind: "degrade", target: "LUS-KH-01", km: 14 }), now: AT + 70 * MIN, sources: ["rfts", "olp"], reasoning: /one degrading fibre, not \d+ faults/, confidence: 0.93 },
    { inc: incident({ id: "NI-DIG001", kind: "dig", target: "LUS-WB-02", km: 5 }), now: AT + 10 * MIN, sources: ["das", "rfts"], reasoning: /DAS detections .* one excavator/, confidence: 0.9 },
    { inc: incident({ id: "NI-WAT001", kind: "water", target: water.id }), now: AT + 40 * MIN, sources: ["iot", "rfts"], reasoning: /one closure taking water/, confidence: 0.91 },
    { inc: incident({ id: "NI-PWR001", kind: "power", target: "CO-RY" }), now: AT + 20 * MIN, sources: ["bms", "rfts", "ooredoo", "vodafone", "ran"], reasoning: /one power incident/, confidence: 0.96 },
  ];
  for (const { inc, now, sources, reasoning, confidence } of cases) {
    const state = twinView([inc]);
    const storm = A.stormOf(inc, state);
    assert.ok(storm.length >= 8, `${inc.kind}: ${storm.length} alarms`);
    assert.equal(before(storm, now).length, storm.length, `${inc.kind}: all arrived by then`);
    for (const source of sources) assert.ok(storm.some((a) => a.source === source), `${inc.kind}: ${source}`);
    const v = A.alarmView({ minutes: 120, state, now });
    const [g] = v.groups;
    assert.equal(g.incident?.id, inc.id, `${inc.kind}: the incident's group first`);
    assert.equal(g.count, storm.length, `${inc.kind}: every alarm of the storm in one group`);
    assert.equal(g.compression, `${storm.length} alarms → 1 incident`);
    assert.match(g.reasoning, reasoning);
    assert.equal(g.confidence, confidence);
    assert.equal(g.status, "active");
    assert.equal(v.groups.filter((x) => x.incident).length, 1);
  }
  // A degrading fibre: the RFTS raises each monitored fibre at 0.5, 1.5 and 2.2 dB as the loss grows.
  const deg = A.stormOf(cases[0].inc, twinView([cases[0].inc]));
  const rf = rftsOf("LUS-KH-01", 14);
  assert.equal(deg.filter((a) => a.source === "rfts" && a.kind === "loss").length, rf.fibres.length * 3);
  for (const f of rf.fibres) assert.deepEqual(deg.filter((a) => a.object === `LUS-KH-01 · ${f}`).map((a) => a.severity), ["minor", "major", "critical"]);
  // Water: humidity, then the water sensor, then the RFTS loss step at the same closure.
  const wet = A.stormOf(cases[2].inc, twinView([cases[2].inc]));
  assert.deepEqual(wet.filter((a) => a.source === "iot").map((a) => a.kind).slice(0, 3), ["humidity", "humidity", "water"]);
  assert.ok(wet.filter((a) => a.source === "rfts").every((a) => a.text.includes(water.id)));
  // Power: mains, the ATS, the generator's three failed starts, the batteries running down.
  const pwr = A.stormOf(cases[3].inc, twinView([cases[3].inc]));
  assert.equal(pwr[0].kind, "mains");
  assert.equal(pwr.filter((a) => a.kind === "generator").length, 3);
  assert.deepEqual(pwr.filter((a) => a.kind === "battery").map((a) => a.text.match(/at (\d+)%/)[1]), ["96", "94", "91", "88"]);
  assert.ok(pwr.every((a) => a.site === "CO-RY"));
});

test("two incidents at once stay two root causes, with every alarm in its own incident's group", () => {
  const power = incident({ id: "NI-PWR002", kind: "power", target: "CO-KH", at: AT + 2 * MIN });
  const state = twinView([CUT, power]);
  const v = A.alarmView({ minutes: 60, state, now: AT + 25 * MIN });
  const groups = v.groups.filter((g) => g.incident);
  assert.deepEqual(groups.map((g) => g.incident.id).sort(), [CUT.id, power.id].sort());
  assert.ok(groups.every((g) => g.status === "active"));
  const byId = new Map(v.groups.map((g) => [g.id, g]));
  for (const a of v.raw) {
    const g = byId.get(a.group);
    assert.equal(g.incident?.id ?? null, a.incident, `${a.id} (${a.text.slice(0, 40)})`);
  }
  assert.equal(groups.find((g) => g.incident.id === power.id).count, A.stormOf(power, state).length);
  assert.equal(groups.find((g) => g.incident.id === CUT.id).count, A.stormOf(CUT, state).length);
  assert.equal(v.stats.activeIncidents, 2);
});

test("a repaired cut: its alarms clear and its root cause is cleared, then it leaves the console", () => {
  const resolved = { ...CUT, status: "resolved", resolvedAt: new Date(AT + 30 * MIN).toISOString() };
  const after = twinView([resolved]);
  const v = A.alarmView({ minutes: 60, state: after, now: AT + 35 * MIN });
  const g = v.groups.find((x) => x.incident?.id === CUT.id);
  assert.equal(g.status, "cleared");
  assert.equal(g.severity, "cleared");
  assert.equal(g.incident.status, "resolved");
  const mine = v.raw.filter((a) => a.incident === CUT.id);
  assert.ok(mine.every((a) => a.state === "cleared" && a.group === g.id));
  const clears = mine.filter((a) => a.id.endsWith("-C"));
  assert.ok(clears.length > 50 && clears.every((a) => a.severity === "cleared" && a.text.startsWith("Cleared · ")));
  assert.ok(clears.every((a) => Date.parse(a.at) > AT + 30 * MIN));
  assert.equal(v.stats.activeIncidents, 0);
  assert.ok(v.groups.indexOf(g) > v.groups.findIndex((x) => x.status === "active") || !v.groups.some((x) => x.status === "active"), "active groups first");
  const later = A.alarmView({ minutes: 60, state: after, now: AT + 3 * H });
  assert.ok(!later.groups.some((x) => x.incident?.id === CUT.id) && !later.raw.some((a) => a.incident === CUT.id));
});

test("a big storm: the console keeps the latest 300 raw alarms and counts them all", () => {
  const more = [["WB-MS-01", 2.1], ["MS-RY-01", 4.4], ["RY-SH-01", 9.5], ["RY-WB-01", 6.2], ["MS-HIA-01", 3.3], ["LUS-KH-01", 11.8]];
  const cuts = [CUT, ...more.map(([target, km], i) => incident({ id: `NI-CUT00${i + 2}`, kind: "cut", target, km, at: AT + i * 20_000 }))];
  const state = twinView(cuts);
  const now = AT + 10 * MIN;
  const v = A.alarmView({ minutes: 60, state, now });
  assert.ok(v.stats.raw > 300, `${v.stats.raw} alarms`);
  assert.equal(v.raw.length, 300);
  const all = [...cuts.flatMap((i) => before(A.stormOf(i, state), now)), ...A.trickleOf(now - 60 * MIN, now, state)].sort((a, b) => Date.parse(b.at) - Date.parse(a.at) || a.id.localeCompare(b.id));
  assert.equal(v.stats.raw, all.length);
  assert.deepEqual(v.raw.map((a) => a.id), all.slice(0, 300).map((a) => a.id));
  assert.equal(v.groups.filter((g) => g.incident).length, cuts.length);
  assert.ok(v.stats.noiseRemovedPct > 90);
});

test("correlate: alarms that share a cable or a site become one group; an alarm on its own is its own", () => {
  assert.deepEqual(A.correlate([]), []);
  const at = new Date(AT).toISOString();
  const alarm = (id, topo, evidence = false, source = "rfts") => ({ id, at, severity: "minor", source, sourceLabel: A.ALARM_SOURCES[source].label, object: id, text: id, incident: null, topo, evidence, kind: "drift", state: "active" });
  const groups = A.correlate([alarm("a1", ["segment:X"], true), alarm("a2", ["segment:X", "segment:Y"], false, "ooredoo"), alarm("a3", ["segment:Y"], false, "ooredoo"), alarm("a4", [])]);
  assert.equal(groups.length, 3);
  const x = groups.find((g) => g.key === "segment:X");
  assert.deepEqual(x.alarmIds.sort(), ["a1", "a2"], "the cable with direct evidence takes the shared alarm");
  assert.equal(x.count, 2);
  assert.equal(x.noiseRemovedPct, 50);
  assert.deepEqual(groups.find((g) => g.key === "segment:Y").alarmIds, ["a3"]);
  assert.deepEqual(groups.find((g) => g.key === "alarm:a4").alarmIds, ["a4"]);
});

// ---------- the route, the service and the AI view ----------
const ctx = { cite: (ref) => ({ id: "S1", ...ref }), data: (value, max = 160) => String(value ?? "").slice(0, max) };

test("route and service: GET /api/noc/alarms; the stream is derived, nothing kept on disk", async () => {
  assert.equal(alarmRoutes.routes.length, 1);
  const [route] = alarmRoutes.routes;
  assert.equal(route.method, "GET");
  assert.equal(route.path, "/api/noc/alarms");
  assert.ok(route.label.length > 10 && !route.permission);
  const v = await route.handler({ query: { minutes: "30" }, params: {} });
  assert.equal(v.minutes, 30);
  assert.ok(Array.isArray(v.raw) && Array.isArray(v.groups) && typeof v.stats.raw === "number");
  assert.equal(alarmRoutes.service, A.alarmService);
  assert.equal(A.alarmService.name, "alarms");
  for (const fn of ["load", "start", "reset"]) assert.equal(typeof A.alarmService[fn], "function");
  assert.ok(A.alarmService.events instanceof EventEmitter);
  await A.alarmService.load();
  assert.deepEqual(fs.readdirSync(DIR).filter((f) => f.startsWith("noc-alarms")), [], "no state file");
});

test("AI view: alarms (the storm, the root causes with their reasoning, the sources)", async () => {
  const out = await views.alarms.run({}, ctx);
  assert.equal(out.output.ref.label, "QNBN NOC · alarm console");
  assert.match(out.output.ref.title, /alarms in the last 60 minutes → \d+ root causes? \(\d+(\.\d)?% noise removed\)/);
  assert.ok(Array.isArray(out.output.rootCauses) && out.output.rootCauses.length <= 12);
  assert.ok(out.output.latest.length <= 15);
  assert.deepEqual(Object.keys(out.output.stats.bySource), Object.values(A.ALARM_SOURCES).map((s) => s.label));
  assert.ok(out.visuals.length >= 1 && out.visuals[0].type === "kpis");
  for (const g of out.output.rootCauses) assert.ok(g.title && g.compression && g.reasoning && typeof g.confidence === "number");
  const day = await views.alarms.run({ days: 1, status: "active" }, ctx);
  assert.ok(day.output.window.startsWith("1440 minutes"));
  assert.ok(day.output.rootCauses.every((g) => g.status === "active"));
});

test("nothing touched the live twin", () => {
  assert.equal(fs.existsSync(LIVE_TWIN_FILE) ? fs.statSync(LIVE_TWIN_FILE).mtimeMs : null, liveTwinMtime);
});
