// The CTO's view and the NOC's security panel (server/noc/technology.js, technology-workforce.js, technology-views.js,
// technology-playbooks.js, server/noc/security.js): the network risk index and its drivers on fixtures built from
// NETWORK with who in the AI workforce takes each down, the MTTR and MTBF maths, availability by ring and tier, the single
// points of failure, the plant's age, the predictive maintenance pipeline and the fixes before failure, the engineering
// work the agents carry and the hours it gives back, the field partners, the decisions for the CTO, the controls on the
// agents, security in brief, the security alerts' determinism per four-hour window and their lifecycle, the AI views'
// shape and the CTO's playbooks (every scenario checked by the Designer). Nothing here reaches Azure or the model, the
// twin is never simulated, and the few files written go to a scratch folder next to this test (removed at exit).
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

for (const [key, value] of Object.entries({ ACS_ENDPOINT: "https://acs.example.invalid", VOICELIVE_ENDPOINT: "https://ai.example.invalid", EMBEDDING_ENDPOINT: "https://ai.example.invalid", SEARCH_ENDPOINT: "https://search.example.invalid", CHAT_DEPLOYMENT: "" })) process.env[key] ??= value;
const SCRATCH = path.join(import.meta.dirname, `.scratch-noc-technology-${process.pid}`);
fs.mkdirSync(SCRATCH, { recursive: true });
process.env.NOC_DATA_DIR = SCRATCH;
process.env.QNBN_FILE = path.join(SCRATCH, "qnbn.json");
process.env.FORESIGHT_FILE = path.join(SCRATCH, "foresight.json");
process.env.GUARDRAILS_FILE = path.join(SCRATCH, "guardrails.json");
process.on("exit", () => fs.rmSync(SCRATCH, { recursive: true, force: true }));

const { NETWORK } = await import("../server/network-twin.js");
const { nocFile } = await import("../server/noc/files.js");
const T = await import("../server/noc/technology.js");
const W = await import("../server/noc/technology-workforce.js");
const S = await import("../server/noc/security.js");
const { controlsAnswer, decisionsAnswer, partnersAnswer, technologyAnswer, views, workAnswer } = await import("../server/noc/technology-views.js");
const { securityAnswer } = await import("../server/noc/security-views.js");
const { playbooks, topRisks, windowAfter } = await import("../server/noc/technology-playbooks.js");
const { AGENTS, CONTACTS } = await import("../server/personas.js");
const { TELECOM } = await import("../server/industry-telecom.js");
const { checkScenario } = await import("../server/designer.js");
const { agentMesh } = await import("../server/agent-mesh.js");

const MIN = 60_000;
const H = 3_600_000;
const DAY = 86_400_000;
// The demonstration: a Wednesday morning in Doha.
const NOW = Date.parse("2026-11-25T10:30:00+03:00");
const iso = (t) => new Date(t).toISOString();
const round = (v, d = 0) => Math.round(v * 10 ** d) / 10 ** d;
const PLANT = new Set(["co", "pop", "landing", "dc"]);

/** The twin's state as twinState() returns it, from NETWORK, with the faults asked for. */
function twinFixture({ cut = [], degraded = [], atRisk = [], water = [], battery = [], hot = {} } = {}) {
  const faulty = new Set([...cut, ...degraded, ...atRisk]);
  return {
    segments: NETWORK.segments.map((s) => ({ id: s.id, name: s.name, tier: s.tier, lengthKm: s.lengthKm, status: cut.includes(s.id) ? "cut" : degraded.includes(s.id) ? "degraded" : atRisk.includes(s.id) ? "at_risk" : "ok", faultKm: faulty.has(s.id) ? 2.1 : null, lossDbPerKm: degraded.includes(s.id) ? 0.41 : 0.22, das: atRisk.includes(s.id) ? 78 : 12 })),
    sites: NETWORK.sites.filter((s) => PLANT.has(s.kind)).map((s) => ({ id: s.id, name: s.name, status: battery.includes(s.id) ? "battery" : "ok", since: battery.includes(s.id) ? iso(NOW - 20 * MIN) : null, temperature: hot[s.id] ?? 23.4, battery: battery.includes(s.id) ? 82 : 100, mains: !battery.includes(s.id), generator: battery.includes(s.id) ? "failed" : "standby", load: 55 })),
    closures: NETWORK.closures.map((c) => ({ ...c, status: water.includes(c.id) ? "water" : "ok", humidity: water.includes(c.id) ? 91 : c.humidity })),
    incidents: [],
  };
}
const permit = (fields) => ({ id: "DP-T-1", authority: "Ashghal", holder: "Ashghal · lane works", project: "Lane works on the Lusail Expressway", segment: "LUS-WB-02", km: 2.3, distanceM: 5, risk: 0.9, startsAt: iso(NOW - 3 * DAY), endsAt: iso(NOW + 9 * DAY), ...fields });
const SPLICE = { id: "pm-spl-wbms-01", assetId: "spl-wbms-01", asset: "Splices in SC-WBMS-01 · WB-MS-01 km 2.12", title: "A splice in SC-WBMS-01 on WB-MS-01 is drifting", rulDays: 7.5, failureProb: 0.42, confidence: 0.81, health: 38, valueQar: 68_800, recommendation: "Re-splice the two fibres and re-dress the tray in SC-WBMS-01", evidence: ["Splice loss 0.31 dB against a healthy 0.05 dB and a limit of 0.5 dB"], action: { costQar: 3200, window: "Tonight 00:00-04:00", vendor: "Gulf FiberWorks (maintenance contract)" }, entity: { kind: "closure", id: "SC-WBMS-01" }, network: true };
const CRAC = { id: "pm-crac-wb-2", assetId: "crac-wb-2", asset: "CRAC-2 · West Bay CO hall", title: "CRAC-2 compressor bearing is wearing (West Bay CO)", rulDays: 5.5, failureProb: 0.61, confidence: 0.84, health: 31, valueQar: 90_200, recommendation: "Replace the compressor bearings tonight 01:00-04:00 with CRAC-4 on duty", evidence: ["Compressor vibration 4.2 mm/s against a healthy 1.9 mm/s and a limit of 6 mm/s"], action: { costQar: 5800, window: "Tonight 01:00-04:00", vendor: "Gulf MEP Services (maintenance contract)" }, entity: { kind: "crac", id: "CRAC-2" }, network: true };

test("risk index: the weights add up to 1, a calm network is low and each fault moves its own driver", () => {
  assert.equal(round(Object.values(T.RISK_WEIGHTS).reduce((a, b) => a + b, 0), 6), 1);
  const calm = T.buildTechnology({ now: NOW, twin: twinFixture() });
  const ids = calm.risk.drivers.map((d) => d.id).sort();
  assert.deepEqual(ids, ["ageing", "cyber", "digging", "fibre", "plant", "spof"]);
  for (const id of ["fibre", "digging", "plant", "cyber", "spof"]) assert.equal(calm.risk.drivers.find((d) => d.id === id).score, 0, `${id} is quiet on a calm network`);
  assert.ok(calm.risk.score <= 5 && calm.risk.band === "Low", `calm: ${calm.risk.score}`);

  const closure = NETWORK.closures.find((c) => c.segment === "LUS-KH-01").id;
  const security = S.securityItems({ now: NOW });
  const twin = twinFixture({ cut: ["LUS-WB-02"], degraded: ["WB-MS-01"], atRisk: ["RY-WB-01"], water: [closure], battery: ["CO-KH"], hot: { "CO-MS": 28.6 } });
  const hot = T.buildTechnology({ now: NOW, twin, permits: [permit()], insights: [SPLICE, CRAC], security });
  const d = (id) => hot.risk.drivers.find((x) => x.id === id);
  assert.ok(d("fibre").score >= 40 + 28 + 18, `fibre ${d("fibre").score}`);
  assert.ok(["LUS-WB-02", "WB-MS-01", closure, "SC-WBMS-01"].every((id) => d("fibre").items.some((i) => i.id === id)), "the fibre driver names the cut, the degrading cable, the wet closure and the drifting splice");
  assert.ok(d("digging").items.some((i) => i.id === "DP-T-1") && d("digging").items.some((i) => i.id === "RY-WB-01"), "the digging driver names the permit and the excavator the DAS hears");
  assert.ok(d("plant").items[0].id === "CO-KH" && d("plant").items.some((i) => i.id === "CO-MS") && d("plant").items.some((i) => i.id === "crac-wb-2"), "the plant driver names the central office on batteries, the hot hall and the predicted CRAC failure");
  assert.equal(d("cyber").score, S.cyberRisk(security).score);
  assert.ok(d("cyber").score > 0, "there is always an alert waiting for a decision");
  assert.equal(hot.risk.score, Math.round(hot.risk.drivers.reduce((s, x) => s + x.points, 0)));
  for (const x of hot.risk.drivers) assert.equal(x.points, round(x.score * T.RISK_WEIGHTS[x.id], 1));
  assert.ok(hot.risk.score >= calm.risk.score + 30, `stressed ${hot.risk.score} vs calm ${calm.risk.score}`);
  assert.deepEqual(hot.risk.drivers.map((x) => x.points), [...hot.risk.drivers.map((x) => x.points)].sort((a, b) => b - a), "drivers ranked by what they add");

  const all = (score) => T.riskIndex(Object.keys(T.RISK_WEIGHTS).map((id) => ({ id, label: id, score, items: [] })));
  assert.equal(all(0).score, 0);
  assert.equal(all(0).band, "Low");
  assert.equal(all(100).score, 100);
  assert.equal(all(100).band, "Severe");
  assert.equal(all(50).band, "Elevated");
});

test("single points of failure: unprotected and shared critical services, ranked by the cable that takes most", () => {
  const services = [
    { id: "S1", status: "active", criticality: "critical", path: ["WB-MS-01"], protection: null, clientName: "MoI" },
    { id: "S2", status: "active", criticality: "critical", path: ["WB-MS-01", "MS-RY-01"], protection: ["RY-WB-01"], clientName: "MoFA" },
    { id: "S3", status: "active", criticality: "critical", path: ["IA-DC-01", "IA-RY-01"], protection: ["IA-DC-01", "WK-IA-01"], clientName: "Microsoft" },
    { id: "S4", status: "active", criticality: "high", path: ["WB-MS-01"], protection: null, clientName: "beIN" },
    { id: "S5", status: "ceased", criticality: "critical", path: ["WB-MS-01"], protection: null, clientName: "QM" },
    { id: "S6", status: "active", criticality: "critical", path: ["WB-MS-01"], protection: null, clientName: "MoI" },
  ];
  const r = T.spofSimple({ services });
  assert.deepEqual([r.critical, r.unprotected, r.shared, r.exposed], [4, 2, 1, 3]);
  assert.deepEqual(r.cables.map((c) => [c.segment, c.services, c.clients]), [["WB-MS-01", 2, 1], ["IA-DC-01", 1, 1]]);
  assert.equal(r.score, Math.round((85 * 3) / 4 + 15 * (2 / 60)));
  assert.ok(r.named.some((c) => c.id === "ASH-ITS-2" && c.issue === "no diverse route"), "the twin's ITS ring has no diverse route");
  assert.ok(r.named.some((c) => c.id === "MSFT-DF-01" && /IA-DC-01/.test(c.issue)), "the cloud region's dark fibre shares its campus feeder");
  const audit = T.fromAudit({ items: [{ circuit: "QE-RL-01", client: "QatarEnergy", issue: "no diverse route on the Ras Laffan long-haul", score: 92 }] }, r);
  assert.equal(audit.source, "Network planning › Resilience audit");
  assert.equal(audit.ranked[0].id, "QE-RL-01");
  assert.equal(audit.score, r.score, "without an audit score the simple score stays");
  assert.equal(T.fromAudit({ ranked: [{ id: "QE-RL-01" }], score: 71 }, r).score, 71);
  assert.equal(T.fromAudit({}, r), null);
  assert.equal(T.fromAudit([{ nothing: true }], r), null);
  // The resilience audit's own shape (liveAudit): every named circuit with a 0-1 severity and a rank, and the totals.
  const rows = [
    { id: "GBI-INT-01", client: "Gulf Bridge International (GBI)", criticality: "critical", monthlyQar: 140_000, endNames: ["Doha landing station", "West Bay CO"], risks: [{ kind: "unprotected", id: "unprotected", label: "No protection", severity: 1 }], severity: 1, score: 420, rank: 1, live: "up", primary: { segments: ["WB-MS-01"] } },
    { id: "HOTEL-01", client: "A hotel", criticality: "standard", monthlyQar: 9000, risks: [], severity: 0, score: 0, rank: null, live: "up" },
    { id: "MSFT-DF-01", client: "Microsoft", criticality: "critical", monthlyQar: 120_000, risks: [{ kind: "cable", id: "IA-DC-01", label: "Same cable: IA-DC-01", severity: 1 }], severity: 1, score: 360, rank: 2, live: "rerouted" },
  ];
  const real = T.fromAudit({ rows, totals: { circuits: 3, sameCable: 1, sameDuct: 0, unprotected: 1 } }, r);
  assert.equal(real.source, "Network planning › Resilience audit");
  assert.deepEqual(real.ranked.map((x) => x.id), ["GBI-INT-01", "MSFT-DF-01"], "in the audit's rank order, the clean circuit left out");
  assert.equal(real.ranked[1].segment, "IA-DC-01", "the shared cable is named");
  assert.match(real.ranked[1].issue, /Same cable: IA-DC-01 .*QAR 120k a month .*on its protection now/);
  assert.deepEqual([real.audit.circuits, real.audit.atRisk, real.audit.sameCable, real.audit.unprotected], [3, 2, 1, 1]);
  assert.equal(real.score, Math.round(0.5 * r.score + 50 * (6 / 7)), "half the services check, half the audit's criticality-weighted severity (3+3+0 of 7)");
  assert.equal(T.fromAudit({ rows: [] }, r), null);
});

test("ageing: install years are fixed and within their tier's build years; a repaired closure is renewed", () => {
  const RANGES = { trunk: [2012, 2015], "long-haul": [2013, 2018], metro: [2013, 2021], access: [2015, 2024] };
  const RINGS = { International: [2012, 2013], "Customer feeders": [2014, 2017], "Venue feeders": [2018, 2022], "Data-centre feeders": [2021, 2023] };
  for (const s of NETWORK.segments) {
    const y = T.installYear(s);
    const [lo, hi] = RINGS[s.ring] ?? RANGES[s.tier];
    assert.equal(T.installYear(s), y, `${s.id} the same every time`);
    assert.ok(y >= lo && y <= hi, `${s.id} laid ${y}, within ${lo}-${hi}`);
  }
  const ages = T.assetAges({ now: NOW });
  assert.equal(ages.year, 2026);
  assert.equal(ages.closures.length, NETWORK.closures.length);
  assert.ok(ages.oldKm > 0 && ages.oldKm < ages.km && ages.score > 0 && ages.score < 100);
  assert.equal(ages.oldCables, ages.cables.filter((c) => c.age >= T.CABLE_AGEING_YEARS).length);
  const old = ages.closures.find((c) => c.yearsSinceEntry >= T.CLOSURE_AGEING_YEARS);
  const repaired = T.assetAges({ now: NOW, tickets: [{ id: "TT-1", closure: old.id, cause: "splice", status: "resolved", openedAt: iso(NOW - 11 * DAY), restoredAt: iso(NOW - 10 * DAY) }] });
  assert.equal(repaired.closures.find((c) => c.id === old.id).yearsSinceEntry, 0);
  assert.equal(repaired.renewed, 1);
  assert.equal(repaired.oldClosures, ages.oldClosures - 1);
});

test("MTTR and MTBF: clock hours to restore and cable-hours between cable faults, week by week", () => {
  const t0 = NOW - 7 * DAY + H;
  const fault = (id, fields) => ({ id, status: "resolved", outage: true, excused: false, breach: false, service: `S-${id}`, ...fields });
  const tickets = [
    fault("T1", { cause: "excavation", segment: "LUS-WB-02", openedAt: iso(t0), restoredAt: iso(t0 + 4 * H) }),
    fault("T2", { cause: "splice", segment: "WB-MS-01", openedAt: iso(t0 + DAY), restoredAt: iso(t0 + DAY + 2 * H), breach: true }),
    // A major incident: one cable fault, two clients' tickets.
    fault("T3", { incident: "MI-26-901", cause: "excavation", segment: "RY-WB-01", openedAt: iso(t0 + 2 * DAY), restoredAt: iso(t0 + 2 * DAY + 6 * H), services: ["S-A", "S-B"] }),
    fault("T4", { incident: "MI-26-901", cause: "excavation", segment: "RY-WB-01", openedAt: iso(t0 + 2 * DAY + 5 * MIN), restoredAt: iso(t0 + 2 * DAY + 6 * H + 5 * MIN), services: ["S-C"] }),
    // The client's own fault: excused, no cable fault.
    fault("T5", { cause: "customer", segment: "WB-MS-01", openedAt: iso(t0 + 3 * DAY), restoredAt: iso(t0 + 3 * DAY + H), excused: true }),
    // The generator's day ahead: not yet.
    fault("T6", { cause: "splice", segment: "WB-MS-01", openedAt: iso(NOW + 2 * H), restoredAt: null, status: "open" }),
    // The week before.
    fault("T7", { cause: "rodent", segment: "JML-SH-01", openedAt: iso(t0 - 7 * DAY), restoredAt: iso(t0 - 7 * DAY + 10 * H) }),
  ];
  const r = T.weeklyReliability({ tickets, cables: 56, now: NOW });
  assert.equal(r.weeks.length, 12);
  const last = r.weeks.at(-1);
  assert.deepEqual([last.faults, last.fibreFaults, last.repaired], [5, 3, 4]);
  assert.equal(last.mttrH, round((4 + 2 + 6 + 6) / 4, 1));
  assert.equal(last.withinSlaPct, 75);
  assert.equal(last.mtbfH, Math.round((56 * 168) / 3));
  const before = r.weeks.at(-2);
  assert.deepEqual([before.fibreFaults, before.mttrH, before.mtbfH], [1, 10, 56 * 168]);
  assert.equal(r.weeks[0].mtbfH, null, "a week without a cable fault has no MTBF");
  assert.equal(r.totals.fibreFaults, 4);
  assert.equal(r.totals.mttrH, round((4 + 2 + 6 + 6 + 10) / 5, 1));
  assert.equal(r.totals.mtbfH, Math.round((56 * 12 * 168) / 4));
  assert.equal(r.totals.mtbfDays, round(Math.round((56 * 12 * 168) / 4) / 24, 1));
  assert.equal(r.totals.hoursBetweenCableFaults, (12 * 168) / 4);
  assert.equal(r.totals.mttrTrendPct, null, "nothing repaired in the eight weeks before: no trend");
  assert.deepEqual(Object.fromEntries(r.causes.map((c) => [c.cause, c.count])), { excavation: 3, splice: 1, customer: 1, rodent: 1 });
});

test("availability by ring and tier: outage minutes of the cable faults over the service minutes riding them", () => {
  const from = NOW - 84 * DAY;
  const services = [
    { id: "S1", status: "active", path: ["LUS-WB-02"] },
    { id: "S2", status: "active", path: ["WB-MS-01"] },
    { id: "S3", status: "active", path: ["LUS-WB-02", "LUS-KH-01"] },
    { id: "S4", status: "ceased", path: ["LUS-WB-02"] },
  ];
  const tickets = [
    { id: "T1", cause: "excavation", segment: "LUS-WB-02", openedAt: iso(from + DAY), restoredAt: iso(from + DAY + 6 * H), status: "resolved", outage: true, excused: false, services: ["S1", "S3"] },
    { id: "T2", cause: "odf", segment: "WB-MS-01", openedAt: iso(from + 2 * DAY), restoredAt: iso(from + 2 * DAY + H), status: "resolved", outage: true, excused: false, service: "S2" },
  ];
  const twin = twinFixture({ cut: ["LUS-WB-02"] });
  const rings = T.availabilityBy({ services, tickets, twin, from, to: NOW, key: "ring" });
  const north = rings.find((r) => r.name === "North ring");
  assert.equal(north.services, 2);
  assert.equal(north.availabilityPct, round(100 - (2 * 6) / (2 * 84 * 24) * 100, 3));
  assert.deepEqual([north.faults, north.mttrH, north.status], [1, 6, "cut"]);
  assert.equal(rings[0].name, "North ring", "the worst ring first");
  const core = rings.find((r) => r.name === "Doha core ring");
  assert.deepEqual([core.availabilityPct, core.faults], [100, 0], "a patch cord at the ODF is not a cable fault");
  const tiers = T.availabilityBy({ services, tickets, from, to: NOW, key: "tier" });
  const trunk = tiers.find((r) => r.name === "trunk");
  assert.equal(trunk.services, 3);
  assert.equal(trunk.availabilityPct, round(100 - 12 / (3 * 84 * 24) * 100, 3));
  const all = T.networkAvailability({ services, tickets, from, to: NOW });
  assert.equal(all.services, 3);
  assert.equal(all.availabilityPct, round(100 - 13 / (3 * 84 * 24) * 100, 3));
  assert.equal(all.fibreAvailabilityPct, round(100 - 12 / (3 * 84 * 24) * 100, 3));
});

test("predictive maintenance: the trend models, the twin's live precursors and the stages, soonest first", () => {
  const twin = twinFixture({ degraded: ["WB-MS-01"] });
  const p = T.maintenancePipeline({ insights: [SPLICE, CRAC], twin, fleet: { assets: [{ id: "crac-wb-2", state: "alert", network: true, mission: { id: "W-77", status: "running" } }, { id: "spl-wbms-01", state: "watch", network: true }] }, sensors: 5000, now: NOW });
  assert.deepEqual(p.items.map((x) => x.id), ["twin-WB-MS-01", "pm-crac-wb-2", "pm-spl-wbms-01"]);
  assert.equal(p.items[1].state, "work order raised");
  assert.equal(p.items[1].missionId, "W-77");
  assert.equal(p.items[0].costAvoidedQar, T.exposureOf("WB-MS-01").valueQar);
  assert.equal(p.costAvoidedQar, Math.round(T.exposureOf("WB-MS-01").valueQar + CRAC.valueQar + SPLICE.valueQar));
  const stage = (id) => p.stages.find((s) => s.id === id).value;
  assert.deepEqual([stage("sensors"), stage("drifting"), stage("predicted"), stage("orders")], [5000, 3, 3, 1]);
  assert.equal(p.nextDays, 1);
});

test("security: the same alerts for everyone in a four-hour window, new ones in the next, and always some to act on", () => {
  const t1 = Date.parse("2026-11-25T08:40:00+03:00");
  const t2 = Date.parse("2026-11-25T11:50:00+03:00");
  const index = S.windowIndex(t1);
  assert.equal(S.windowIndex(t2), index);
  assert.equal(S.windowStart(index), Date.parse("2026-11-25T08:00:00+03:00"));
  assert.deepEqual(S.windowAlerts(index), S.windowAlerts(index));
  const ids = new Set(S.windowAlerts(index).map((a) => a.id));
  assert.ok(S.windowAlerts(index + 1).every((a) => !ids.has(a.id)), "the next window brings new incidents");
  assert.ok(S.windowAlerts(index + 1)[0].number > S.windowAlerts(index).at(-1).number, "Sentinel numbers keep counting up");
  const seen = (v) => v.alerts.filter((a) => a.sentinel && Date.parse(a.at) <= t1 && Date.parse(a.at) > t2 - DAY).map((a) => `${a.id}|${a.title}|${a.severity}|${a.domain}`).sort();
  assert.deepEqual(seen(S.securityItems({ now: t1 })), seen(S.securityItems({ now: t2 })), "two consoles in the same window see the same incidents");
  for (let k = 0; k < 7 * 6; k++) {
    const now = t1 + k * (4 * H) / 6;
    const v = S.securityItems({ now });
    assert.ok(v.alerts.length >= 5, `${v.alerts.length} alerts at ${iso(now)}`);
    assert.ok(v.summary.waiting >= 1, `an alert waits for a decision at ${iso(now)}`);
    assert.ok(v.alerts.every((a) => Date.parse(a.at) <= now), "nothing from the future");
  }
  const v = S.securityItems({ now: t2 });
  for (const a of v.alerts) {
    assert.ok(a.id && a.title && a.product && a.rule && ["critical", "high", "medium", "low"].includes(a.severity), a.id);
    assert.ok(a.sentinel?.number > 4000, `${a.id} is a Sentinel incident`);
    assert.ok(["cyber", "ot", "physical"].includes(a.domain));
    if (a.actions.contain) assert.match(a.containAlarm, /^(CRITICAL|MAJOR|MINOR) SECURITY ALERT · SOC\/SIEM \(Microsoft Sentinel incident \d+/);
  }
  assert.ok(v.alerts.some((a) => a.kind === "brute-force" || a.kind === "impossible-travel" || a.kind === "new-admin" || a.kind === "rfts-signin"));
  const brute = S.windowAlerts(index - 30).concat(...Array.from({ length: 30 }, (_, k) => S.windowAlerts(index - k))).find((a) => a.kind === "brute-force");
  assert.match(brute.alarm, /suspicious login/i, "Contain on a brute force raises the alarm the NCSA runbook listens for");
  assert.match(brute.alarm, /jump host/i);
});

test("security: Sentinel's triage, a person's acknowledgement and containment, and the NCSA duty", () => {
  const list = Array.from({ length: 12 }, (_, k) => S.windowAlerts(S.windowIndex(NOW) - k)).flat();
  const decide = list.find((a) => a.decide && a.ncsa === "required");
  const at = Date.parse(decide.at);
  const fresh = S.alertAt(decide, at + 5 * MIN);
  assert.deepEqual([fresh.status, fresh.open, fresh.actions.contain, fresh.actions.ack, fresh.ncsa.state], ["new", true, true, true, "due"]);
  assert.ok(fresh.minutesToContain >= 1 && fresh.minutesToContain <= 3, "Sentinel automation's interim containment within minutes");
  const waiting = S.alertAt(decide, at + 2 * H);
  assert.deepEqual([waiting.status, waiting.statusLabel], ["active", "Waiting for a decision"]);
  const acked = S.alertAt(decide, at + 2 * H, { status: "acknowledged", by: "Dr. Mariam Al-Sulaiti", at: iso(at + H), ackBy: "Dr. Mariam Al-Sulaiti", ackAt: iso(at + H) });
  assert.deepEqual([acked.status, acked.open, acked.actions.ack, acked.actions.contain], ["acknowledged", true, false, true]);
  const action = { status: "contained", by: "Dr. Mariam Al-Sulaiti", at: iso(at + 50 * MIN), containAt: iso(at + 50 * MIN), missionId: "W-ABC123" };
  const running = S.alertAt(decide, at + 2 * H, action, { id: "W-ABC123", status: "working" });
  assert.deepEqual([running.status, running.open, running.decisionMin, running.ncsa.state, running.missionId], ["contained", false, 50, "reporting", "W-ABC123"]);
  const reported = S.alertAt(decide, at + 3 * H, action, { id: "W-ABC123", status: "completed", reference: "NCSA-IR-2026-0418" });
  assert.deepEqual([reported.ncsa.state, reported.ncsa.reference], ["reported", "NCSA-IR-2026-0418"]);
  const late = S.alertAt(decide, at + S.DECISION_TIMEOUT_MS + MIN);
  assert.deepEqual([late.status, late.by, late.ncsa.state], ["contained", "Daniel Okoye (SOC shift lead)", "reported"]);
  const auto = list.find((a) => !a.decide && a.triageMin);
  const before = S.alertAt(auto, Date.parse(auto.at) + (auto.triageMin - 1) * MIN);
  const after = S.alertAt(auto, Date.parse(auto.at) + (auto.triageMin + 1) * MIN);
  assert.ok(before.open && !after.open);
  assert.equal(after.status, "closed");
  assert.equal(after.outcome, auto.closeAs);
});

test("security: visitors past their slot from the access requests, and the central offices' power and cooling from the twin", () => {
  const access = [
    { id: "AR-26-9001", status: "Completed", site: "CO-WB", siteName: "West Bay CO", client: "ACC-OOREDOO", clientName: "Ooredoo", contact: "Vikram Rao", visitors: 2, purpose: "Replace a failed line card", escort: "QNBN escort and permit to work", slotStartAt: iso(NOW - 3 * H), slotEndAt: iso(NOW - 20 * MIN) },
    { id: "AR-26-9002", status: "On site", site: "CO-LS", siteName: "Lusail CO", client: "ACC-VODAFONE", clientName: "Vodafone Qatar", contact: "Sarah Collins", visitors: 3, purpose: "Install new equipment in our rack", slotStartAt: iso(NOW - H), slotEndAt: iso(NOW + 2 * H) },
  ];
  const visits = S.visitorAlerts({ access, now: NOW });
  assert.equal(visits.length, 1);
  const v = visits[0];
  assert.equal(v.id, "VIS-AR-26-9001");
  assert.equal(v.domain, "physical");
  assert.equal(Date.parse(v.at), NOW - 10 * MIN, "flagged 10 minutes after the slot ended");
  const state = S.alertAt(v, NOW);
  assert.equal(state.open, NOW < NOW - 20 * MIN + v.access.overMin * MIN);
  assert.equal(state.actions.contain, false, "a visitor is the central office team's to deal with, not the NCSA runbook's");

  const twin = twinFixture({ battery: ["CO-KH", "POP-HIA"], hot: { "CO-MS": 28.4, "CO-WB": 26.6 } });
  const view = S.securityItems({ now: NOW, access, twin });
  const plant = Object.fromEntries(view.plant.map((p) => [p.id, p]));
  assert.deepEqual([plant["CO-KH"].status, plant["CO-KH"].mains, plant["CO-KH"].generator], ["critical", false, "failed"]);
  assert.equal(plant["CO-MS"].status, "critical");
  assert.equal(plant["CO-WB"].status, "warning");
  assert.equal(plant["CO-RY"].status, "ok");
  assert.ok(plant["POP-HIA"], "a POP on batteries joins the central offices");
  assert.equal(view.plant[0].status, "critical", "the worst first");
  assert.equal(view.summary.plant, 4);
  const power = view.plantAlerts.find((a) => a.asset.id === "CO-KH");
  assert.deepEqual([power.kind, power.severity, power.actions.contain, power.actions.ack], ["power", "critical", false, true]);
  assert.deepEqual(view.visitors.onSite.map((x) => x.id), ["AR-26-9002"]);
  assert.ok(view.alerts.some((a) => a.id === "VIS-AR-26-9001"));
});

test("security service: an acknowledgement is kept in the NOC data folder; what cannot be contained is refused", async () => {
  const { qnbn } = await import("../server/qnbn.js");
  await qnbn.load();
  await S.security.load();
  const v = await S.security.view();
  assert.ok(v.alerts.length >= 5 && v.plant.length === 6);
  const target = v.alerts.find((a) => a.open && a.actions.ack);
  const { alert } = await S.security.acknowledge(target.id, { by: "Dr. Mariam Al-Sulaiti" }, { note: "Calling the SOC shift lead" });
  assert.equal(alert.status, "acknowledged");
  assert.equal(alert.action.ackBy, "Dr. Mariam Al-Sulaiti");
  const kept = JSON.parse(fs.readFileSync(nocFile("security"), "utf8"));
  assert.ok(nocFile("security").startsWith(SCRATCH));
  assert.equal(kept.actions[target.id].ackBy, "Dr. Mariam Al-Sulaiti");
  assert.equal(kept.actions[target.id].note, "Calling the SOC shift lead");
  await assert.rejects(() => S.security.acknowledge(target.id, { by: "Khalid Al-Marri" }), (e) => e.status === 409 && /already acknowledged by Dr\. Mariam Al-Sulaiti/.test(e.message));
  await assert.rejects(() => S.security.acknowledge("SEC-1", {}), (e) => e.status === 404);
  const done = v.alerts.find((a) => !a.open);
  await assert.rejects(() => S.security.contain(done.id, { by: "Dr. Mariam Al-Sulaiti" }), (e) => e.status === 409);
  await S.security.reset();
  assert.deepEqual(JSON.parse(fs.readFileSync(nocFile("security"), "utf8")).actions, {});
});

// ---------- the AI workforce's sections: fixtures ----------
const MIN_ = 60_000;
const SERVICES = [
  { id: "S1", status: "active", criticality: "critical", client: "ACC-MOI", clientName: "Ministry of Interior (MoI)", path: ["WB-MS-01"], protection: null, mrc: 10_000, aEnd: "CO-WB", bEnd: "CO-MS" },
  { id: "S2", status: "active", criticality: "high", client: "ACC-MOFA", clientName: "Ministry of Foreign Affairs (MoFA)", path: ["WB-MS-01"], protection: ["RY-WB-01"], mrc: 5_000, aEnd: "CO-WB", bEnd: "CO-RY" },
  { id: "S3", status: "active", criticality: "standard", client: "ACC-HMC", clientName: "Hamad Medical Corporation (HMC)", path: ["MS-RY-01"], protection: null, mrc: 7_000, aEnd: "CO-RY", bEnd: "CO-WB" },
  { id: "S4", status: "ceased", criticality: "critical", client: "ACC-QM", clientName: "Qatar Museums", path: ["WB-MS-01"], protection: null, mrc: 9_000, aEnd: "CO-WB", bEnd: "CO-MS" },
];
const CAPACITY_HOT = [
  { id: "KH-SIM-01", from: "CO-KH", to: "POP-SIM", fromName: "Al Khor CO", toName: "Simaisma POP", reasons: ["94% of its 144 fibres committed"], upgrade: { option: "blow", title: "Blow a new 288-fibre cable into a spare sub-duct", capexQar: 612_200, leadTime: "6-8 weeks: manhole access, cable blowing, jointing and OTDR acceptance", pipelineQar: 1_800_000, plansQar: 473_590, orders: 4, plannedSites: 3, paybackMonths: 12, enabled3yQar: 3_100_000, startBy: iso(NOW + 30 * DAY), startNow: false } },
  { id: "WB-MS-01", upgrade: null },
];
const RESILIENCE = [
  { row: { id: "GBI-INT-01", client: "Gulf Bridge International (GBI)", criticality: "critical", monthlyQar: 140_000, risks: [{ label: "No protection", severity: 1 }, { label: "Same CO: West Bay CO", severity: 0 }] }, fix: { found: true, recommended: { label: "Cable and duct diverse", capex: { totalQar: 2_614_900 }, leadTime: { label: "14-20 weeks: Ashghal road-opening permit and traffic management, civil works, then the cable" }, newBuild: [{ km: 1.25 }] }, before: { outageMinYear: 540 }, after: { outageMinYear: 2 } } },
  { row: { id: "HOTEL-01", client: "A hotel", criticality: "standard", monthlyQar: 9_000, risks: [] }, fix: { found: false } },
];
const PARTNER_VENDORS = [
  { id: "VND-GFW", name: "Gulf FiberWorks", category: "Fibre splicing & restoration", status: "Preferred", crews: ["Crew A", "Crew B"], responseMin: 60, callOut: 4_500, hourly: 950, a2a: "gulf-fiberworks", contract: { id: "VFA-22-014" }, contacts: [{ directory: "c_splicing_lead" }] },
  { id: "VND-GMS", name: "Gulf MEP Services", category: "Critical facilities (power & cooling)", status: "Preferred", crews: ["Gulf MEP Services"], responseMin: 90, callOut: 3_500, hourly: 780, a2a: null, contract: { id: "VFA-22-021" }, contacts: [{ directory: "c_mep_contractor" }] },
  { id: "VND-OSQ", name: "OptiSplice Qatar", crews: [], responseMin: 90 },
];
const job = (id, crew, kind, daysAgo, travelMin, workMin, status, region, ticket = null) => ({ id, crew, kind, ticket, type: kind === "repair" ? "Excavation repair and splicing" : "Splicing", region, dispatchedAt: NOW - daysAgo * DAY, arrivedAt: NOW - daysAgo * DAY + travelMin * MIN_, completedAt: status === "done" ? NOW - daysAgo * DAY + (travelMin + workMin) * MIN_ : null, travelMin, workMin, status });
const JOBS = [
  job("FJ-1", "Crew A", "repair", 2, 40, 300, "done", "Doha", "TT-1"),
  job("FJ-2", "Crew B", "repair", 10, 80, 180, "done", "Al Khor & Ras Laffan", "TT-2"),
  job("FJ-3", "Crew A", "order", 1, 40, 300, "on site", "Lusail & the north-east"),
  job("FJ-4", "Gulf MEP Services", "repair", 5, 70, 60, "done", "Doha", "TT-3"),
  job("FJ-5", "Crew A", "repair", 40, 30, 120, "done", "Doha", "TT-4"),
];
const JOB_TICKETS = [
  { id: "TT-1", status: "resolved", outage: true, excused: false, breach: false },
  { id: "TT-2", status: "resolved", outage: true, excused: false, breach: true },
  { id: "TT-3", status: "resolved", outage: true, excused: false, breach: false },
];
const POLICIES = [
  { id: "GR-T01", name: "Service credits and waivers above QAR 25,000 need a manager", text: "…", effect: "ask", scope: { ops: ["fee.waive"], agents: [] }, enabled: true },
  { id: "GR-T02", name: "Agents never approve spend above QAR 100,000", text: "…", effect: "deny", scope: { ops: ["po.approve", "po.request"], agents: [] }, enabled: true },
  { id: "GR-T03", name: "Data boundary with partners and other operators", text: "…", effect: "redact", scope: { ops: ["partner.request"], agents: [] }, enabled: true },
  { id: "GR-T04", name: "No client calls at night without a person", text: "…", effect: "ask", scope: { ops: ["call.outbound"], agents: [] }, enabled: false },
];
const CONTROL_AGENTS = [
  { key: "finance", name: "Amira", title: "SLA & Regulatory Agent", autonomy: "autonomous", ops: { "po.approve": { mode: "allow", limit: 25_000 }, "po.request": { mode: "allow", limit: null }, "fee.waive": { mode: "allow", limit: null }, "email.send": { mode: "allow", limit: null }, "partner.request": { mode: "allow", limit: null }, "bms.control": { mode: "deny", limit: null } } },
  { key: "x_ziad", name: "Ziad", title: "Supply Chain & Partner Agent", autonomy: "autonomous", ops: { "po.approve": { mode: "allow", limit: 25_000 }, "po.request": { mode: "deny", limit: null }, "partner.request": { mode: "allow", limit: null }, "call.outbound": { mode: "allow", limit: null } } },
  { key: "x_lina", name: "Lina", title: "Wholesale & Events Sales Agent", autonomy: "supervised", ops: { "rate.change": { mode: "ask", limit: null }, "email.send": { mode: "allow", limit: null } } },
];
const REQUESTS = [
  { id: "AR-1", status: "approved", agent: "x_ziad", agentName: "Ziad", what: "approve spend: Gulf MEP Services work order at West Bay CO", amount: 31_500, at: iso(NOW - 2 * DAY - 30 * MIN_), decidedAt: iso(NOW - 2 * DAY), decidedBy: "Dr. Mariam Al-Sulaiti" },
  { id: "AR-2", status: "declined", agent: "x_lina", agentName: "Lina", what: "discount a quote by 12%", amount: null, at: iso(NOW - DAY - 10 * MIN_), decidedAt: iso(NOW - DAY), decidedBy: "Khalid Al-Marri" },
  { id: "AR-3", status: "pending", agent: "x_ziad", agentName: "Ziad", what: "approve spend", at: iso(NOW - 5 * MIN_) },
  { id: "AR-4", status: "approved", agent: "finance", agentName: "Amira", what: "waive a credit", at: iso(NOW - 21 * DAY), decidedAt: iso(NOW - 20 * DAY), decidedBy: "Dr. Mariam Al-Sulaiti" },
  { id: "AR-5", status: "expired", agent: "finance", agentName: "Amira", what: "approve spend", at: iso(NOW - DAY - 6 * H), decidedAt: iso(NOW - DAY), decidedBy: "the app restarted" },
];
const EVENTS = [
  { outcome: "blocked", agent: "x_lina", agentName: "Lina", what: "discount a quote by 15%", at: iso(NOW - 3 * DAY) },
  { outcome: "asked", agent: "x_ziad", agentName: "Ziad", what: "approve spend", at: iso(NOW - 2 * DAY) },
  { outcome: "blocked", agent: "x_ziad", agentName: "Ziad", what: "raise a purchase order", at: iso(NOW - 12 * DAY) },
];
const LEDGER = [
  { kind: "gate", mode: "ask", at: iso(NOW - DAY), policy: { name: "Service credits and waivers above QAR 25,000 need a manager" } },
  { kind: "gate", mode: "deny", at: iso(NOW - 2 * DAY), policy: { name: "Agents never approve spend above QAR 100,000" }, what: "approve spend of QAR 240,000" },
  { kind: "screen", mode: "redact", at: iso(NOW - 3 * DAY), policy: { name: "Data boundary with partners and other operators" } },
  { kind: "halt", mode: "ask", at: iso(NOW - 4 * DAY), by: "Dr. Mariam Al-Sulaiti", policy: { name: "Autonomy paused" } },
];
const PRODUCTS = /Sentinel|Defender|Microsoft Fabric|Foundry|Entra|Agent 365|Dataverse|KQL|tokens?\b/;

/** The work events of a week and a month (see the expected figures in the test). */
function workFixture() {
  const changes = [
    { id: "CR-26-1", code: "splice", raisedAt: NOW - 2 * DAY, end: NOW + 10 * DAY, status: "Approved" },
    { id: "CR-26-2", code: "dwdm", raisedAt: NOW - 10 * DAY, end: NOW - 3 * DAY, status: "Approved" },
    { id: "CR-26-3", code: "olt", raisedAt: NOW - 40 * DAY, end: NOW - DAY, status: "Approved" },
    { id: "CR-26-4", code: "splice", raisedAt: NOW - 20 * DAY, end: NOW - 5 * DAY, status: "Cancelled" },
  ];
  const missions = [
    { id: "W-1", createdAt: iso(NOW - DAY), updatedAt: iso(NOW - DAY / 2), status: "completed", data: { context: { kind: "prediction", id: "pm-x" } } },
    { id: "W-2", createdAt: iso(NOW - 2 * DAY), status: "working", data: { scenario: { name: "Lusail fibre cut: towers, government circuits and traffic signals down" } } },
    { id: "W-3", createdAt: iso(NOW - 12 * DAY), updatedAt: iso(NOW - 11 * DAY), status: "completed", data: { scenario: { name: "Fibre degrading before it breaks (predictive repair)" } } },
  ];
  return W.workEvents({
    changes,
    conflicts: new Map([
      ["CR-26-1", 2],
      ["CR-26-2", 1],
    ]),
    missions,
    alarmDays: [
      { at: NOW - DAY, raw: 400, groups: 100, incidents: 1 },
      { at: NOW - 20 * DAY, raw: 600, groups: 150, incidents: 0 },
    ],
    acceptance: [{ at: iso(NOW - 3 * DAY) }, { at: iso(NOW - 15 * DAY) }],
    handovers: [{ at: iso(NOW - 4 * DAY) }],
    incidents: [{ rfoSentAt: iso(NOW - 6 * DAY) }, { rfoSentAt: iso(NOW - 25 * DAY) }],
    reports: [{ restoredAt: iso(NOW - 2 * DAY) }],
    permits: [
      { startsAt: iso(NOW - DAY), distanceM: 8, risk: 0.3 },
      { startsAt: iso(NOW - 10 * DAY), distanceM: 40, risk: 0.75 },
      { startsAt: iso(NOW + 3 * DAY), distanceM: 5, risk: 0.9 },
    ],
    now: NOW,
  });
}

/** The CTO's view on fixtures, with every AI workforce section (what the playbooks and the views are built from). */
function ctoFixture() {
  const security = S.securityItems({ now: NOW });
  const twin = twinFixture({ degraded: ["WB-MS-01"], atRisk: ["LUS-WB-02"], battery: ["CO-KH"] });
  return T.buildTechnology({
    now: NOW,
    twin,
    services: SERVICES,
    permits: [permit()],
    insights: [SPLICE, CRAC],
    security,
    work: W.engineeringWork(workFixture(), { now: NOW }),
    partners: W.fieldPartners({ vendors: PARTNER_VENDORS, jobs: JOBS, tickets: JOB_TICKETS, exchanges: [], now: NOW }),
    decisions: W.ctoDecisions({ capacity: CAPACITY_HOT, resilience: RESILIENCE }),
    control: W.workforceControl({ agents: CONTROL_AGENTS, requests: REQUESTS, events: EVENTS, ledger: LEDGER, policies: POLICIES, now: NOW }),
    missionOf: (id) => (id === "W-77" ? { id, title: "CRAC-2 bearing replacement", status: "working", statusText: "Ziad is booking Gulf MEP Services", lead: { key: "operations", name: "Yousef" }, done: 2, total: 6 } : null),
  });
}

test("who takes each risk down: every driver's mitigation names its agents, partners and playbook; a quiet driver has nothing to do", () => {
  for (const id of Object.keys(T.RISK_WEIGHTS)) {
    const m = W.mitigationOf({ id, score: 40 });
    assert.ok(m, `${id} has a mitigation`);
    assert.ok(m.story.length >= 2 && m.story.every((s) => s.name && s.does), `${id} tells who does what`);
    assert.deepEqual(m.playbook, { id: "cto.mitigate", args: { driver: id }, label: m.label });
    assert.deepEqual(m.context, { kind: "network-risk", id, label: m.label });
    assert.equal(m.quiet, false);
    assert.ok(m.cast.agents.every((a) => a.name && a.portrait), `${id}: the agents have faces`);
  }
  const fibre = W.mitigationOf({ id: "fibre", score: 12 });
  assert.deepEqual(fibre.story.map((s) => s.name), ["Aya", "Ziad", "Rania"]);
  assert.deepEqual(fibre.cast.partners, ["Gulf FiberWorks"]);
  assert.deepEqual(W.mitigationOf({ id: "spof", score: 1 }).story.map((s) => s.name), ["Reem", "Amira", "Lina"]);
  assert.match(W.mitigationOf({ id: "digging", score: 1 }).story[0].does, /Ashghal/);
  assert.deepEqual(W.mitigationOf({ id: "plant", score: 1 }).cast.partners, ["Gulf MEP Services", "Kahramaa"]);
  assert.equal(W.mitigationOf({ id: "cyber", score: 1 }).story[0].name, "Sam");
  assert.equal(W.mitigationOf({ id: "plant", score: 0 }).quiet, true);
  assert.equal(W.mitigationOf({ id: "unknown", score: 9 }), null);
  assert.deepEqual(W.agentOf("ziad"), { key: "x_ziad", ref: "ziad", name: "Ziad", title: "Supply Chain & Partner Agent", portrait: "/agents/ziad.webp" });
  assert.deepEqual(W.agentOf("transport"), { key: "transport", ref: "transport", name: "Karim", title: "Field Dispatch Agent", portrait: "/agents/transport.webp" });
});

test("engineering work: each kind of work this week and this month, and the engineers' hours it gives back", () => {
  const p = W.periodsAt(NOW);
  assert.equal(p.week.from, Date.parse("2026-11-19T00:00:00+03:00"), "the seven Doha days to now");
  assert.equal(p.month.from, Date.parse("2026-10-27T00:00:00+03:00"), "the thirty Doha days to now");
  const w = W.engineeringWork(workFixture(), { now: NOW });
  const row = (id) => w.rows.find((r) => r.id === id);
  const fig = (id, period) => Object.fromEntries(row(id)[period].figures.map((f) => [f.kind, f.value]));
  assert.deepEqual(w.rows.map((r) => r.id), ["predictive", "changes", "acceptance", "alarms", "reports", "permits"]);
  assert.deepEqual(fig("predictive", "week"), { raised: 2, completed: 2 }, "a splice change and a prediction mission raised; an OLT change and the mission completed");
  assert.deepEqual(fig("predictive", "month"), { raised: 4, completed: 3 }, "the cancelled change never completes; a cut runbook is not predictive");
  assert.equal(row("predictive").week.hours, 5);
  assert.deepEqual(fig("changes", "week"), { checked: 1, conflicts: 2 });
  assert.deepEqual(fig("changes", "month"), { checked: 3, conflicts: 3 });
  assert.equal(row("changes").month.hours, 2.3);
  assert.deepEqual(fig("acceptance", "week"), { run: 1, handed: 1 });
  assert.deepEqual(fig("acceptance", "month"), { run: 2, handed: 1 });
  assert.deepEqual(fig("alarms", "week"), { raw: 400, groups: 100 });
  assert.deepEqual([row("alarms").week.noiseRemovedPct, row("alarms").week.incidents, row("alarms").week.hours], [75, 1, 7.5]);
  assert.deepEqual([row("alarms").month.noiseRemovedPct, row("alarms").month.hours], [75, 18.8]);
  assert.deepEqual(fig("reports", "week"), { rfo: 1, report: 1 });
  assert.deepEqual([fig("reports", "month").rfo, row("reports").month.hours], [2, 9]);
  assert.deepEqual(fig("permits", "week"), { checked: 1, flagged: 1 }, "a permit that has not started yet is not checked yet");
  assert.deepEqual(fig("permits", "month"), { checked: 2, flagged: 2 }, "within 15 m, or high risk");
  assert.equal(w.totals.week.hours, 20.3);
  assert.equal(w.totals.month.hours, 44.1);
  assert.equal(w.totals.month.engineers, 0.2);
  assert.equal(w.weeks.length, 5);
  assert.equal(w.weeks.at(-1).hours, 20.3, "the last of the five weeks is this week");
  assert.ok(row("permits").agents.some((a) => a.name === "Basel") && row("permits").partners.includes("Ashghal"));
  assert.deepEqual(w.playbook, { id: "cto.risk-review", args: {}, label: "Run the weekly network risk review" });
  assert.ok(W.isPredictiveMission({ data: { scenario: { name: "Splice closure taking in water after rain (IoT)" } } }));
  assert.ok(!W.isPredictiveMission({ data: { scenario: { name: "Client reports a loss of service" } } }));
});

test("engineering work: conflicts as each change stood when raised, and the alarm days tied to their causes once", () => {
  const changes = [
    { id: "CR-A", raisedAt: NOW - 5 * DAY, start: NOW + 9 * DAY, notifiedAt: NOW - DAY, status: "Approved" },
    { id: "CR-B", raisedAt: NOW - 3 * DAY, start: NOW + 9 * DAY + H, notifiedAt: null, status: "Approved" },
    { id: "CR-C", raisedAt: NOW - 2 * DAY, start: NOW + 20 * DAY, status: "Approved" },
  ];
  const seen = [];
  const detect = (items, { now }) => {
    seen.push({ ids: items.map((i) => i.id), now, notified: items.map((i) => i.notifiedAt ?? null) });
    return items.length > 1 ? [{ id: "same-ring", items: items.map((i) => i.id) }] : [];
  };
  const out = W.conflictsAtRaise(changes, { detect, from: NOW - 30 * DAY });
  assert.deepEqual(Object.fromEntries(out), { "CR-A": 0, "CR-B": 1, "CR-C": 0 }, "CR-A knew of nothing else; CR-B met CR-A the same night; CR-C is alone");
  const b = seen.find((s) => s.ids[0] === "CR-B");
  assert.equal(b.now, NOW - 3 * DAY, "checked at the moment it was raised");
  assert.deepEqual(b.notified, [null, null], "CR-A's notice went out after CR-B was raised");
  assert.equal(W.conflictsAtRaise(changes, {}).size, 0, "no calendar, no conflicts");

  const calls = { trickle: 0, correlate: 0 };
  const trickleOf = (from, to) => {
    calls.trickle++;
    return Array.from({ length: Math.floor((to - from) / H) }, (_, k) => ({ id: `T${from}-${k}`, at: iso(from + k * H), topo: [`site:${k % 3}`] }));
  };
  const stormOf = (inc) => Array.from({ length: 50 }, (_, k) => ({ id: `${inc.id}-${k}`, at: iso(Date.parse(inc.at) + k * 1000), incident: inc.id }));
  const correlate = (alarms) => {
    calls.correlate++;
    const keys = new Set(alarms.map((a) => a.incident ?? a.topo[0]));
    return [...keys].map((k) => ({ id: k, incident: String(k).startsWith("MI") ? k : null }));
  };
  const cache = new Map();
  const incidents = [{ id: "MI-26-046", at: iso(NOW - 2 * DAY), kind: "cut", target: "LUS-KH-01" }];
  const days = W.alarmDays({ now: NOW, days: 3, trickleOf, stormOf, correlate, incidents, cache });
  assert.equal(days.length, 3);
  assert.equal(days[0].raw, 10, "today so far: 10 hours of trickle to 10:30");
  assert.deepEqual([days[2].raw, days[2].groups, days[2].incidents], [24 + 50, 4, 1], "the storm's fifty alarms are one root cause");
  assert.equal(cache.size, 2, "full days are kept");
  W.alarmDays({ now: NOW, days: 3, trickleOf, stormOf, correlate, incidents, cache });
  assert.equal(calls.correlate, 4, "the second time only today is worked out again");
});

test("field partners: jobs, arrival against the contract, time to site, repair time, SLA, spend and open work orders", () => {
  const p = W.fieldPartners({ vendors: PARTNER_VENDORS, jobs: JOBS, tickets: JOB_TICKETS, exchanges: [{ partner: "gulf-fiberworks", at: iso(NOW - DAY) }, { partner: "gulf-fiberworks", at: iso(NOW - 9 * DAY) }, { partner: "ashghal-permits", at: iso(NOW - DAY) }], now: NOW });
  assert.deepEqual(p.rows.map((r) => r.id), ["VND-GFW", "VND-GMS"], "partners without crews in the jobs are left out");
  const gfw = p.rows[0];
  assert.deepEqual([gfw.month.jobs, gfw.month.repairs, gfw.month.works], [3, 2, 1]);
  assert.deepEqual([gfw.month.onTimePct, gfw.month.avgToSiteMin, gfw.month.repairH, gfw.month.withinSlaPct], [50, 60, 4, 50]);
  assert.equal(gfw.month.spendQar, 4_500 + 950 * 5 + 4_500 + 950 * 3, "call-out plus the hours on site at its rates");
  assert.deepEqual([gfw.week.jobs, gfw.week.onTimePct, gfw.week.avgToSiteMin], [2, 100, 40]);
  assert.deepEqual([gfw.open, gfw.openJobs[0].id], [1, "FJ-3"]);
  assert.deepEqual(gfw.lateRegions, [{ region: "Al Khor & Ras Laffan", count: 1 }]);
  assert.equal(gfw.a2aWeek, 1, "this week's exchanges with its dispatch agent");
  assert.ok(gfw.a2a && /A2A/.test(gfw.via));
  assert.deepEqual(gfw.coordinators.map((a) => a.name), ["Karim", "Ziad"]);
  assert.deepEqual(gfw.playbook, { id: "cto.partner-review", args: { partner: "VND-GFW" }, label: "Send Gulf FiberWorks its scorecard" });
  assert.deepEqual(gfw.context, { kind: "partner", id: "VND-GFW", label: "Gulf FiberWorks's scorecard" });
  const gms = p.rows[1];
  assert.deepEqual([gms.month.jobs, gms.month.onTimePct, gms.month.avgToSiteMin, gms.month.spendQar, gms.a2a], [1, 100, 70, 3_500 + 780, false]);
  assert.deepEqual([p.totals.jobsMonth, p.totals.onTimePct, p.totals.open], [4, 66.7, 1]);
});

test("decisions for the CTO: capex upgrades and diverse routes, each with the business case Amira prepared", () => {
  const d = W.ctoDecisions({ capacity: CAPACITY_HOT, resilience: RESILIENCE });
  assert.deepEqual(d.items.map((x) => x.id), ["capacity:KH-SIM-01", "diverse:GBI-INT-01"], "a cable without an upgrade and a circuit without a fix wait for nothing");
  const [cap, div] = d.items;
  assert.deepEqual([cap.capexQar, cap.revenueAtRiskQar, cap.paybackMonths, cap.startNow], [612_200, 2_273_590, 12, false]);
  assert.match(cap.what, /new 288-fibre cable blown into a spare sub-duct of KH-SIM-01/);
  assert.ok(cap.case.length >= 3 && /4 orders and 3 planned 5G sites/.test(cap.case[1]));
  assert.deepEqual([div.capexQar, div.revenueAtRiskQar, div.paybackMonths], [2_614_900, 1_680_000, 19]);
  assert.equal(div.action, "Cable and duct diverse route");
  assert.ok(div.case.some((l) => /from 9 h to 2 min a year/.test(l)), "the outage before and after");
  assert.deepEqual(div.playbook, { id: "cto.approve-build", args: { kind: "diverse", id: "GBI-INT-01" }, label: "Approve the build" });
  assert.deepEqual(div.context, { kind: "decision", id: "diverse:GBI-INT-01", label: "Diverse route for GBI-INT-01" });
  assert.equal(d.preparedBy.name, "Amira");
  assert.deepEqual([d.totals.count, d.totals.capexQar], [2, 612_200 + 2_614_900]);
  assert.deepEqual(W.ctoDecisions({}).items, []);
});

test("fixes before they fail: where each prediction sits, the clients it would take down and the mission behind it", () => {
  assert.deepEqual(W.placeOf({ entity: { kind: "closure", id: "SC-WBMS-01" } }), { segment: "WB-MS-01", site: null });
  assert.deepEqual(W.placeOf({ entity: { kind: "segment", id: "LUS-WB-02" } }), { segment: "LUS-WB-02", site: null });
  assert.deepEqual(W.placeOf({ entity: { kind: "crac", id: "CRAC-2" }, asset: "CRAC-2 · West Bay CO hall", title: "" }), { segment: null, site: "CO-WB" });
  const cable = W.impactFromServices(SERVICES, "WB-MS-01");
  assert.deepEqual([cable.services, cable.rerouted, cable.critical, cable.clients, cable.monthlyQar], [1, 1, 1, 1, 10_000], "the protected service moves; the ceased one is gone");
  assert.deepEqual(cable.clientIds, ["ACC-MOI"]);
  const site = W.impactAtSite(SERVICES, "CO-WB");
  assert.deepEqual([site.services, site.clients, site.monthlyQar], [3, 3, 22_000]);
  assert.deepEqual(site.names, ["Ministry of Interior (MoI)", "Hamad Medical Corporation (HMC)", "Ministry of Foreign Affairs (MoFA)"], "the biggest monthly charges first");
  const twin = twinFixture({ degraded: ["WB-MS-01"] });
  const pipeline = T.maintenancePipeline({ insights: [SPLICE, CRAC], twin, fleet: { assets: [{ id: "crac-wb-2", state: "alert", network: true, mission: { id: "W-77", status: "working" } }] }, now: NOW });
  const impactOf = (place) => (place.segment ? W.impactFromServices(SERVICES, place.segment) : W.impactAtSite(SERVICES, place.site));
  const missionOf = (id) => (id === "W-77" ? { id, status: "working", title: "CRAC-2 bearing replacement" } : null);
  const f = W.fixesBeforeFailure({ items: pipeline.items, impactOf, missionOf });
  const by = Object.fromEntries(f.items.map((x) => [x.id, x]));
  assert.deepEqual([by["twin-WB-MS-01"].state, by["twin-WB-MS-01"].segment, by["twin-WB-MS-01"].impact.services], ["predicted", "WB-MS-01", 1]);
  assert.deepEqual([by["pm-crac-wb-2"].state, by["pm-crac-wb-2"].site, by["pm-crac-wb-2"].mission.title], ["in hand", "CO-WB", "CRAC-2 bearing replacement"]);
  assert.equal(by["pm-spl-wbms-01"].segment, "WB-MS-01", "a splice sits on its closure's cable");
  assert.deepEqual(by["pm-crac-wb-2"].playbook, { id: "cto.prevent", args: { prediction: "pm-crac-wb-2", label: CRAC.title }, label: "Fix it before it fails" });
  assert.deepEqual(by["pm-crac-wb-2"].context, { kind: "prediction", id: "pm-crac-wb-2", label: CRAC.title });
  assert.deepEqual([f.totals.predicted, f.totals.inHand], [3, 1]);
  assert.equal(f.totals.avoidedQar, Math.round(pipeline.items.reduce((s, x) => s + (x.costAvoidedQar ?? 0), 0)));
});

test("control of the AI workforce: what each agent may do alone and what needs a person, the week's approvals, holds and stops, and the audit trail", () => {
  const c = W.workforceControl({ agents: CONTROL_AGENTS, requests: REQUESTS, events: EVENTS, ledger: LEDGER, policies: POLICIES, now: NOW });
  const agent = (name) => c.agents.find((a) => a.name === name);
  assert.deepEqual(agent("Amira").alone, ["Approve spend up to QAR 25,000", "Raise purchase orders", "Apply service credits and waivers", "Work with partners' agents over A2A", "Email clients, partners and colleagues"]);
  assert.deepEqual(agent("Amira").person, ["Approve spend above QAR 25,000", "Service credits and waivers above QAR 25,000 need a manager"]);
  assert.deepEqual(agent("Amira").never, ["Agents never approve spend above QAR 100,000"]);
  assert.deepEqual(agent("Ziad").alone, ["Approve spend up to QAR 25,000", "Work with partners' agents over A2A", "Phone engineers, contractors and clients"]);
  assert.deepEqual([agent("Ziad").person, agent("Ziad").never, agent("Ziad").waiting], [["Approve spend above QAR 25,000"], ["Agents never approve spend above QAR 100,000"], 1]);
  assert.deepEqual([agent("Lina").level, agent("Lina").person], ["Asks a person before it acts", ["Discount a quote"]]);
  assert.ok(!agent("Ziad").person.some((x) => /night/.test(x)), "a guardrail switched off does not apply");
  assert.deepEqual(c.week, { approvals: 1, declined: 1, waiting: 1, medianMinutes: 20, people: ["Dr. Mariam Al-Sulaiti", "Khalid Al-Marri"], holds: 2, stops: 2, redacted: 1 });
  assert.equal(c.audit.week, 2 + 2 + 4, "people's decisions, the enforcement log and the guardrails' ledger this week");
  assert.match(c.audit.latest[0].text, /Khalid Al-Marri declined: Lina asked to discount a quote by 12%/);
  assert.ok(c.audit.latest.some((e) => /Stopped by policy: Lina may not discount a quote by 15%/.test(e.text)));
  assert.ok(c.audit.latest.some((e) => /Autonomy paused by Dr\. Mariam Al-Sulaiti/.test(e.text)));
  assert.equal(c.paused, null);
  assert.deepEqual(c.guardrails.map((g) => g.effect), ["A person decides", "Never an agent", "Data held back"]);
  assert.deepEqual(c.playbook, { id: "cto.control-review", args: {}, label: "Run the weekly control review" });
  assert.ok(!PRODUCTS.test(JSON.stringify(c)) && !/identit/i.test(JSON.stringify(c)), "operational words: no identity or product jargon");
  assert.deepEqual(W.workforceControl({ halted: { by: "Dr. Mariam Al-Sulaiti", at: iso(NOW) }, now: NOW }).paused, { by: "Dr. Mariam Al-Sulaiti", at: iso(NOW), reason: null });
});

test("security in brief: the threats Sam and the SOC dealt with, the time to contain and the NCSA reports, without the tools' names", () => {
  assert.equal(W.plainSecurity("Sentinel automation ended the session; Microsoft Sentinel incident; Defender for IoT is watching; Entra ID Protection marked the user"), "Automated containment ended the session; the SOC incident; OT monitoring is watching; Identity protection marked the user");
  const view = S.securityItems({ now: NOW });
  const b = W.securityBrief(view);
  assert.deepEqual([b.contained, b.closed, b.dealtWith, b.ncsaReported, b.ncsaDue, b.mttcMin], [view.summary.contained24h, view.summary.closed24h, view.summary.contained24h + view.summary.closed24h, view.summary.ncsaReported, view.summary.ncsaDue, view.summary.mttcMin]);
  assert.match(b.headline, /^Sam and the SOC dealt with \d+ threats? in 24 hours/);
  assert.ok(b.top.length <= 3 && b.top.every((a) => a.title && a.outcome));
  assert.equal(b.agent.name, "Sam");
  assert.deepEqual(b.context, { kind: "network-risk", id: "cyber", label: "Contain the open alerts" });
  assert.ok(!PRODUCTS.test(JSON.stringify(b)), "no product names");
  assert.equal(W.securityBrief(null), null);
});

test("the CTO's view: drivers with their mitigation, the fixes, the workforce's sections, quick actions; no product names on the tab or in the brief", () => {
  const t = ctoFixture();
  assert.ok(t.risk.drivers.every((d) => d.mitigation?.playbook.id === "cto.mitigate" && d.mitigation.context.id === d.id));
  assert.ok(t.risk.drivers.find((d) => d.id === "cyber").items.every((i) => !/Sentinel/.test(`${i.label} ${i.detail}`)), "the cyber driver in the CTO's words");
  assert.equal(t.risk.drivers.find((d) => d.id === "cyber").source, "The security operations centre (SOC) and the central offices' OT monitoring");
  assert.ok(t.fixes.items.length >= 3 && t.fixes.items.find((x) => x.id === "pm-crac-wb-2"));
  assert.equal(t.fixes.items.find((x) => x.id === "twin-WB-MS-01").impact.clients, 1);
  assert.deepEqual(t.actions.map((a) => a.id), ["cto.risk-review", "cto.top5-fixes", "cto.capex-case"]);
  assert.deepEqual(t.actions[2].args, { cable: "KH-SIM-01" }, "the capex case for the hottest cable waiting for a decision");
  assert.ok(t.actions.every((a) => a.label && a.describe && a.agents.length && a.context.kind));
  assert.equal(t.work.totals.week.hours, 20.3);
  assert.equal(t.partners.rows.length, 2);
  assert.equal(t.decisions.items.length, 2);
  assert.equal(t.control.week.approvals, 1);
  assert.match(t.headline, /^Risk index \d+ \(\w+\) · \d+ drivers? for the AI workforce to take down · 20 engineer-hours given back this week · \d+ failures? to fix before/);
  for (const gone of ["platform", "pillars", "governance"]) assert.equal(t[gone], undefined, `${gone} is not on the CTO's tab`);
  assert.ok(!PRODUCTS.test(JSON.stringify({ ...t, availability: null, reliability: null })), "no product or system names in what the tab shows");

  const tricky = { ...t, risk: { ...t.risk, drivers: [{ ...t.risk.drivers[0], headline: `<script>alert(1)</script> ${t.risk.drivers[0].headline}` }, ...t.risk.drivers.slice(1)] } };
  const html = T.technologyBriefHtml(tricky);
  assert.match(html, /^<!doctype html>/);
  assert.ok(html.includes(`Network risk index ${t.risk.score} of 100 · ${t.risk.band}`));
  assert.ok(!html.includes("<script>alert(1)</script>") && html.includes("&lt;script&gt;alert(1)&lt;/script&gt;"), "text is escaped");
  for (const part of ["Network risk, and what the AI workforce is doing about it", "Engineering work the AI workforce carries", "Field partners, managed by the AI workforce", "Decisions for the CTO", "Fixes before they fail", "Control of the AI workforce", "Security, in brief", "Availability by ring", "By cable tier", "Twelve weeks", "Gulf FiberWorks", "/brand/qnbn-wordmark.png", "@media print"]) assert.ok(html.includes(part), part);
  assert.ok(!PRODUCTS.test(html), "no product names in the brief");
  const bare = T.buildTechnology({ now: NOW, twin: twinFixture() });
  assert.deepEqual([bare.work, bare.partners, bare.decisions, bare.control], [null, null, null, null], "a section whose module is missing stays empty");
  assert.match(T.technologyBriefHtml(bare), /The engineering work was not available/);
});

test("views: the technology and security answers carry a reference, rows and visuals from the same figures", () => {
  const ctx = { cite: (x) => ({ id: "R1", ...x }) };
  const t = ctoFixture();
  const security = S.securityItems({ now: NOW, twin: twinFixture({ battery: ["CO-KH"] }) });
  const a = technologyAnswer(t, {}, ctx);
  assert.equal(a.output.ref.label, "QNBN NOC · Technology & resilience");
  assert.equal(a.output.riskIndex.score, t.risk.score);
  assert.equal(a.output.riskIndex.drivers.length, 6);
  assert.ok(a.output.riskIndex.drivers.every((d) => d.whoTakesItDown), "each driver says who takes it down");
  assert.ok(a.output.fixesBeforeFailure.items.some((x) => x.id === "twin-WB-MS-01") && a.output.fixesBeforeFailure.items.some((x) => x.id === "pm-crac-wb-2"));
  assert.equal(a.output.engineeringWork.hoursGivenBackThisWeek, 20.3);
  for (const type of ["kpis", "bar", "combo", "table"]) assert.ok(a.visuals.some((x) => x.type === type), `a ${type} visual`);
  assert.ok(a.rows > 0);
  const one = technologyAnswer(t, { id: "plant" }, ctx);
  assert.equal(one.output.driverDetail.id, "plant");
  assert.match(one.output.driverDetail.whoTakesItDown, /Gulf MEP Services/);
  assert.ok(one.output.driverDetail.items.some((i) => /Al Khor CO/.test(i.label)));
  const north = technologyAnswer(t, { search: "north ring" }, ctx);
  assert.ok(north.output.availability12Weeks.rings.length && north.output.availability12Weeks.rings.every((r) => /north ring/i.test(r.ring)));
  assert.ok(!PRODUCTS.test(JSON.stringify(a)), "the AI answers the CTO without product names");

  const work = workAnswer(t, { days: 7 }, ctx);
  assert.deepEqual([work.output.hoursGivenBack, work.output.work.length, work.args], [20.3, 6, "week"]);
  assert.deepEqual(workAnswer(t, { search: "alarm" }, ctx).output.work.map((x) => [x.id, x.noiseRemovedPct]), [["alarms", 75]]);
  const partners = partnersAnswer(t, { search: "gulf fiber" }, ctx);
  assert.deepEqual(partners.output.partners.map((x) => [x.partner, x.thisMonth.onTimePct]), [["Gulf FiberWorks", 50]]);
  assert.deepEqual(partners.output.coordinatedBy, ["Karim (Field Dispatch Agent)", "Ziad (Supply Chain & Partner Agent)"]);
  const decisions = decisionsAnswer(t, { cable: "kh-sim-01" }, ctx);
  assert.deepEqual(decisions.output.decisions.map((x) => [x.id, x.capexQar, x.paybackMonths]), [["capacity:KH-SIM-01", 612_200, 12]]);
  assert.match(decisions.output.decisions[0].onApproval, /Ziad .* Reem .* Basel .* Rania/);
  const controls = controlsAnswer(t, { search: "ziad" }, ctx);
  assert.deepEqual(controls.output.agents.map((x) => x.agent), ["Ziad (Supply Chain & Partner Agent)"]);
  assert.equal(controls.output.thisWeek.approvals, 1);
  assert.deepEqual(Object.keys(views), ["technology", "cto_work", "cto_partners", "cto_decisions", "cto_controls"]);
  assert.ok(Object.values(views).every((v) => typeof v.run === "function" && v.describe.length > 40));
  const none = { ...t, work: null, partners: null, decisions: null, control: null };
  for (const fn of [workAnswer, partnersAnswer, decisionsAnswer, controlsAnswer]) assert.equal(fn(none, {}, ctx).rows, 0, `${fn.name} without its section`);

  const s = securityAnswer(security, {}, ctx);
  assert.match(s.output.ref.label, /^QNBN NOC · Security/);
  assert.ok(s.output.alerts.length >= 1 && s.output.alerts.every((x) => security.alerts.find((y) => y.id === x.id)?.open));
  assert.ok(s.output.centralOffices.some((c) => c.site === "Al Khor CO" && c.status === "critical"));
  for (const type of ["kpis", "table", "timeline"]) assert.ok(s.visuals.some((x) => x.type === type), `a ${type} visual`);
  const all = securityAnswer(security, { status: "all" }, ctx);
  assert.ok(all.rows >= s.rows);
  const id = security.alerts[0].id;
  const single = securityAnswer(security, { id }, ctx);
  assert.deepEqual(single.output.alerts.map((x) => x.id), [id]);
});

// ---------- the CTO's playbooks ----------
/** Runs `fn` with the telecom pack's specialists and people known by their refs and keys, as the workforce maps them. */
async function withPack(fn) {
  const added = { agents: [], contacts: [] };
  for (const sp of TELECOM.specialists)
    if (!AGENTS[sp.ref]) {
      AGENTS[sp.ref] = { key: sp.ref, name: sp.name, title: sp.title, custom: true };
      added.agents.push(sp.ref);
    }
  for (const c of TELECOM.contacts)
    if (!CONTACTS[c.key]) {
      CONTACTS[c.key] = { key: c.key, name: c.name, role: c.role };
      added.contacts.push(c.key);
    }
  try {
    return await fn();
  } finally {
    for (const k of added.agents) delete AGENTS[k];
    for (const k of added.contacts) delete CONTACTS[k];
  }
}
const { qnbn } = await import("../server/qnbn.js");
await qnbn.load();

test("playbooks: each declares the workforce's contract (label, describe, area, agents, context, build, value)", () => {
  const ids = ["cto.mitigate", "cto.prevent", "cto.risk-review", "cto.top5-fixes", "cto.capex-case", "cto.approve-build", "cto.partner-review", "cto.control-review"];
  assert.deepEqual(Object.keys(playbooks).sort(), [...ids].sort());
  for (const [id, p] of Object.entries(playbooks)) {
    assert.ok(p.label && p.describe.length > 40, `${id} says what it does`);
    assert.equal(p.area, "cto");
    assert.ok(p.service === null || typeof p.service === "string");
    assert.ok(p.agents.length >= 3 && p.agents.every((ref) => W.agentOf(ref)), `${id}: its agents are the workforce's`);
    assert.equal(typeof p.build, "function");
    assert.equal(typeof p.value, "function");
    const ctx = p.context({ driver: "fibre", prediction: "pm-crac-wb-2", kind: "diverse", id: "GBI-INT-01", cable: "KH-SIM-01", partner: "VND-GFW" });
    assert.ok(ctx.kind && typeof ctx.id === "string" && ctx.label, `${id} has a context`);
    const value = p.value({ driver: "fibre" });
    assert.ok(value && Object.keys(value).every((k) => ["revenueProtectedQar", "revenueRecoveredQar", "creditsAvoidedQar", "daysSaved", "hoursReturned"].includes(k)), `${id}: value in the mission card's terms`);
  }
  // The tab's contexts and the playbooks' contexts are the same (that is how a panel finds its missions).
  const t = ctoFixture();
  for (const d of t.risk.drivers) assert.deepEqual(playbooks["cto.mitigate"].context(d.mitigation.playbook.args), d.mitigation.context);
  for (const x of t.fixes.items) assert.deepEqual(playbooks["cto.prevent"].context(x.playbook.args), x.context);
  for (const x of t.decisions.items) assert.deepEqual(playbooks[x.playbook.id].context(x.playbook.args), x.context);
  for (const x of t.partners.rows) assert.deepEqual(playbooks[x.playbook.id].context(x.playbook.args), x.context);
  for (const a of t.actions) assert.deepEqual(playbooks[a.id].context(a.args), a.context);
  assert.deepEqual(playbooks["cto.control-review"].context({}), t.control.context);
  assert.deepEqual(playbooks["cto.risk-review"].context({}), t.work.context);
});

test("playbooks: every mission the CTO can start is a valid Designer scenario with its cast of agents, people, partners and clients", async () => {
  const t = ctoFixture();
  const ctx = { view: t, by: "Eng. Test CTO", now: NOW };
  const runs = [
    ["cto.risk-review", {}],
    ["cto.top5-fixes", {}],
    ["cto.capex-case", { cable: "KH-SIM-01" }],
    ...Object.keys(T.RISK_WEIGHTS).map((driver) => ["cto.mitigate", { driver }]),
    ...t.decisions.items.map((d) => [d.playbook.id, d.playbook.args]),
    ...t.fixes.items.map((x) => [x.playbook.id, x.playbook.args]),
    ...t.partners.rows.map((r) => [r.playbook.id, r.playbook.args]),
    ["cto.control-review", {}],
  ];
  const built = {};
  await withPack(async () => {
    for (const [id, args] of runs) {
      const raw = await playbooks[id].build(args, ctx);
      const { scenario, warnings } = checkScenario(raw, "SC-CTO-TEST");
      assert.deepEqual(warnings, [], `${id} ${JSON.stringify(args)}: every step is reached`);
      assert.equal(scenario.trigger.type, "manual");
      assert.equal(scenario.subject.type, "none");
      assert.ok(scenario.steps.length >= 5 && scenario.steps.length <= 30, `${id}: ${scenario.steps.length} steps`);
      assert.ok(scenario.steps.some((s) => s.type === "end" && s.status === "completed"));
      for (const s of scenario.steps.filter((x) => x.type === "partner")) assert.ok(agentMesh.known(s.partner), `${id}: ${s.partner} is a partner agent`);
      built[`${id}:${JSON.stringify(args)}`] = scenario;
    }
  });
  const of = (id, args) => built[`${id}:${JSON.stringify(args)}`];
  const agents = (s) => [...new Set(s.steps.map((x) => x.agent).filter(Boolean))];
  const fibre = of("cto.mitigate", { driver: "fibre" });
  assert.deepEqual(agents(fibre).slice(0, 3), ["aya", "ziad", "operations"]);
  assert.ok(fibre.steps.some((s) => s.type === "partner" && s.partner === "gulf-fiberworks" && s.agent === "ziad"), "Ziad books Gulf FiberWorks over A2A");
  assert.ok(fibre.steps.some((s) => s.type === "approval" && s.signOff), "the duty NOC manager approves the change");
  assert.ok(fibre.steps.some((s) => s.type === "email" && s.agent === "rania" && /^c_/.test(s.to) && !["c_noc_manager", "c_account_manager"].includes(s.to)), "Rania tells a client");
  assert.match(fibre.name, /WB-MS-01/, "the degrading cable on the twin");
  assert.ok(of("cto.mitigate", { driver: "spof" }).steps.some((s) => s.type === "email" && s.agent === "lina"), "Lina offers the diverse route");
  assert.ok(of("cto.mitigate", { driver: "digging" }).steps.some((s) => s.type === "partner" && s.partner === "ashghal-permits" && s.agent === "basel"), "Basel with Ashghal's agent");
  const plant = of("cto.mitigate", { driver: "plant" });
  assert.ok(plant.steps.some((s) => s.type === "email" && s.to === "c_mep_contractor") && plant.steps.some((s) => s.partner === "kahramaa-grid"), "Gulf MEP Services and Kahramaa");
  assert.ok(plant.steps.some((s) => s.type === "approval" && s.op === "po.approve" && s.amount > 0 && !s.signOff), "Ziad's own limit decides the work order");
  const cyber = of("cto.mitigate", { driver: "cyber" });
  assert.ok(cyber.steps.some((s) => s.type === "email" && s.to === "c_soc_analyst" && s.agent === "it"), "Sam with the SOC");
  const build = of("cto.approve-build", { kind: "diverse", id: "GBI-INT-01" });
  assert.ok(build.steps.some((s) => s.type === "email" && s.to === "c_procurement" && s.agent === "ziad"), "Ziad sends procurement the purchase order");
  assert.ok(build.steps.some((s) => s.type === "partner" && s.partner === "gulf-fiberworks"), "and books the contractor");
  assert.ok(build.steps.some((s) => s.type === "task" && s.agent === "frontoffice"), "Reem plans the build");
  assert.ok(build.steps.some((s) => s.type === "partner" && s.partner === "ashghal-permits" && s.agent === "basel"), "Basel handles the permits");
  assert.ok(build.steps.some((s) => s.type === "email" && s.to === "c_gbi_noc" && s.agent === "rania"), "GBI is told");
  assert.match(build.steps[0].detail, /Approved by Eng\. Test CTO/);
  const fixArgs = (id) => t.fixes.items.find((x) => x.id === id).playbook.args;
  const crac = of("cto.prevent", fixArgs("pm-crac-wb-2"));
  assert.ok(crac.steps.some((s) => s.to === "c_mep_contractor"), "a cooling fault goes to Gulf MEP Services");
  const twinFix = of("cto.prevent", fixArgs("twin-WB-MS-01"));
  assert.ok(twinFix.steps.some((s) => s.partner === "gulf-fiberworks"), "a degrading fibre goes to Gulf FiberWorks");
  assert.match(twinFix.steps.find((s) => s.type === "approval").title, /urgent/, "a fault within two days is an urgent change");
  assert.ok(of("cto.partner-review", { partner: "VND-GFW" }).steps.some((s) => s.type === "partner" && s.partner === "gulf-fiberworks"), "the scorecard over A2A");
  assert.ok(of("cto.partner-review", { partner: "VND-GMS" }).steps.some((s) => s.type === "email" && s.to === "c_mep_contractor"), "and by email where there is no agent");
  assert.ok(of("cto.control-review", {}).steps.some((s) => s.type === "email" && s.to === "c_regulatory"));
  assert.ok(of("cto.risk-review", {}).steps.filter((s) => s.type === "partner").length === 2, "Ashghal's and Gulf FiberWorks' agents");
  for (const s of Object.values(built)) assert.ok(!PRODUCTS.test(JSON.stringify(s)), `${s.name}: plain words`);
});

test("playbooks: what cannot be built is refused in plain words; the top risks and the notice window", async () => {
  const t = ctoFixture();
  const ctx = { view: t, now: NOW };
  await assert.rejects(() => playbooks["cto.mitigate"].build({ driver: "weather" }, ctx), (e) => e.status === 400 && /Choose a risk driver/.test(e.message));
  await assert.rejects(() => playbooks["cto.prevent"].build({ prediction: "pm-gone" }, ctx), (e) => e.status === 404);
  await assert.rejects(() => playbooks["cto.approve-build"].build({ kind: "capacity", id: "WB-MS-01" }, ctx), (e) => e.status === 404 && /no longer waiting/.test(e.message));
  await assert.rejects(() => playbooks["cto.approve-build"].build({ kind: "gift" }, ctx), (e) => e.status === 400);
  await assert.rejects(() => playbooks["cto.capex-case"].build({ cable: "NO-SUCH-01" }, ctx), (e) => e.status === 404);
  await assert.rejects(() => playbooks["cto.partner-review"].build({ partner: "VND-NONE" }, ctx), (e) => e.status === 404);
  const top = topRisks(t);
  assert.ok(top.length <= 5 && top.length >= 3);
  const perDriver = top.reduce((m, x) => ((m[x.driver] = (m[x.driver] ?? 0) + 1), m), {});
  assert.ok(Object.values(perDriver).every((n) => n <= 2), "at most two per driver");
  assert.deepEqual(top.map((x) => x.rank), [...top.map((x) => x.rank)].sort((a, b) => b - a));
  const w = windowAfter(NOW);
  assert.equal(w.start, Date.parse("2026-11-28T00:00:00+03:00"), "48 hours from Wednesday 10:30 is Friday 10:30: the window after is Saturday 00:00");
  assert.equal(w.label, "Sat 28 Nov 00:00–04:00");
  assert.equal(windowAfter(NOW, 0).start, Date.parse("2026-11-26T00:00:00+03:00"), "the next window");
});
