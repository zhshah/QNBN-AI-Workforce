// International connectivity through GBI (server/noc/international.js): the public-record facts and the twin's anchors,
// every circuit's path, the capacity sums and the view's determinism, the subsea fault reroute (the runbook's S2 shunt
// fault: two operators restored on S1, two cloud clients waiting), the terrestrial alternative through Abu Samra, the
// repair plan and its permit, and simulate/restore with a stub alarm and a fixture twin. The live network twin is never
// changed and nothing reaches Azure or the AI model; state files go to a scratch folder next to this file.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

for (const [key, value] of Object.entries({ ACS_ENDPOINT: "https://acs.example.invalid", VOICELIVE_ENDPOINT: "https://ai.example.invalid", EMBEDDING_ENDPOINT: "https://ai.example.invalid", SEARCH_ENDPOINT: "https://search.example.invalid", CHAT_DEPLOYMENT: "" })) process.env[key] ??= value;
process.env.CHAT_DEPLOYMENT = "";
const SCRATCH = path.join(import.meta.dirname, `.noc-international-${process.pid}`);
fs.mkdirSync(SCRATCH, { recursive: true });
process.env.NOC_DATA_DIR = SCRATCH;
process.env.QNBN_FILE = path.join(SCRATCH, "qnbn.json");
const cleanUp = () => fs.rmSync(SCRATCH, { recursive: true, force: true });
process.on("exit", cleanUp);
after(cleanUp);

const I = await import("../server/noc/international.js");
const { NETWORK } = await import("../server/network-twin.js");
const { nocFile } = await import("../server/noc/files.js");
const R = await import("../server/noc/international-routes.js");
const { views } = await import("../server/noc/international-views.js");

const { CIRCUITS, SEGMENTS } = I.INTERNATIONAL;
const H = 3_600_000;
const NOW = Date.parse("2026-11-23T07:00:00Z");
const fixtureTwin = (down = []) => ({ downSegments: () => down });
const faultOn = (segment, extra = {}) => {
  const s = SEGMENTS.find((x) => x.id === segment);
  return { id: `GF-TEST-${segment}`, segment, kind: segment === "S2" ? "shunt" : "cut", km: I.defaultFaultKm(s), lat: 26.2, lon: 53.1, at: new Date(NOW).toISOString(), ...extra };
};
const stable = (v) => {
  const { clock, ...rest } = v;
  return JSON.stringify(rest);
};

test("GBI's public record: the GBI Cable System's length, landings and milestones, anchored in the network twin", () => {
  assert.equal(I.GBI_FACTS.lengthKm, 5270);
  assert.equal(I.GBI_FACTS.rfs, "February 2012");
  assert.equal(I.GBI_FACTS.landings, 9);
  assert.match(I.GBI_FACTS.group, /QNBN Group/);
  assert.ok(I.GBI_FACTS.milestones.some((m) => m.date === "2026-11-09" && /North Express Route/.test(m.text)));
  assert.ok(I.GBI_SOURCES.length >= 5 && I.GBI_SOURCES.every((s) => /^https:\/\//.test(s.url) && s.facts));
  const v = I.view({ twin: fixtureTwin(), now: NOW });
  const places = v.nodes.filter((n) => n.kind === "landing").map((n) => n.place);
  assert.deepEqual(places.sort(), ["Al Daayen", "Al Faw", "Al Hidd", "Al Khobar", "Al Seeb", "Bushehr", "Fujairah", "Kuwait City", "Mumbai"]);
  // The GBI Cable System's segments are drawn to its published length.
  const gbics = SEGMENTS.filter((s) => s.system === "GBICS").reduce((x, s) => x + s.lengthKm, 0);
  assert.ok(Math.abs(gbics - 5270) <= 10, `GBICS segments total ${gbics} km`);
  // The twin's landing station and the segments the model leans on exist.
  assert.ok(NETWORK.sites.some((s) => s.id === "LS-GBI"));
  const twinIds = new Set(NETWORK.segments.map((s) => s.id));
  for (const s of SEGMENTS.filter((x) => x.twin)) for (const id of s.twin) assert.ok(twinIds.has(id), `${s.id} leans on ${id}`);
  const gbiInt = NETWORK.circuits.find((c) => c.id === "GBI-INT-01");
  assert.deepEqual(SEGMENTS.find((s) => s.id === "T1").twin, gbiInt.path.slice(1));
  assert.deepEqual(SEGMENTS.find((s) => s.id === "QB").twin, [gbiInt.path[0]]);
  // Every coordinate drawn is a real latitude and longitude, and the chart's sea closes.
  for (const s of SEGMENTS) for (const [lat, lon] of s.points) assert.ok(lat > 10 && lat < 40 && lon > 10 && lon < 75, `${s.id} ${lat},${lon}`);
  assert.ok(I.GULF_MAP.sea.length > 40 && I.GULF_MAP.islands.some((x) => x.name === "Bahrain"));
});

test("every circuit's path and protection walk end to end, and capacity adds up on every segment", () => {
  assert.equal(new Set(CIRCUITS.map((c) => c.id)).size, CIRCUITS.length);
  for (const c of CIRCUITS) {
    assert.equal(I.walk(c.path, c.from)?.at(-1), c.to, `${c.id} path`);
    if (c.protection) {
      assert.equal(I.walk(c.protection, c.from)?.at(-1), c.to, `${c.id} protection`);
      assert.notDeepEqual(c.protection, c.path, `${c.id} protection differs from its path`);
    } else assert.ok(["restorable", "bgp", "none"].includes(c.mode), `${c.id} mode ${c.mode}`);
    assert.ok(c.monthlyQar > 0 && c.gbps > 0);
  }
  const v = I.view({ twin: fixtureTwin(), now: NOW });
  for (const s of v.segments) {
    assert.ok(s.litTbps <= s.designTbps, `${s.id} lit within design`);
    assert.ok(s.usedTbps <= s.litTbps + 1e-9, `${s.id} used within lit`);
    assert.ok(s.spareGbps >= 0, `${s.id} spare`);
    assert.ok(Math.abs(s.litTbps * 1000 - s.usedTbps * 1000 - s.spareGbps) <= 10, `${s.id} lit = used + spare`);
    assert.equal(s.status, "ok");
  }
  const t = v.totals;
  assert.equal(t.circuits, CIRCUITS.length);
  assert.equal(t.itemisedMonthlyQar, CIRCUITS.reduce((x, c) => x + c.monthlyQar, 0));
  assert.equal(t.monthlyQar, t.itemisedMonthlyQar + t.carriersMonthlyQar);
  assert.equal(t.annualQar, t.monthlyQar * 12);
  assert.deepEqual(t.exit.segments, ["S1", "S2", "S3", "T1"]);
  assert.equal(t.exit.litTbps, 8.2);
  assert.equal(t.hottest.id, "S1");
  assert.ok(t.hottest.utilisation > 0.9 && t.hottest.utilisation < 0.95);
  assert.equal(t.byType.reduce((x, g) => x + g.circuits, 0), CIRCUITS.length);
});

test("the international view is deterministic for a moment and a twin", () => {
  const a = I.view({ twin: fixtureTwin(), now: NOW });
  const b = I.view({ twin: fixtureTwin(), now: NOW });
  assert.equal(stable(a), stable(b));
  assert.equal(a.fault, null);
  assert.equal(a.runbook, I.GBI_RUNBOOK);
  assert.ok(a.scenarios.every((s) => SEGMENTS.find((x) => x.id === s.segment)?.kind === "subsea"));
  assert.equal(a.scenarios.find((s) => s.default)?.segment, "S2");
  const sum = I.summary({ twin: fixtureTwin(), now: NOW });
  assert.equal(sum.monthlyQar, a.totals.monthlyQar);
  assert.equal(sum.exit.litTbps, a.totals.exit.litTbps);
});

test("a shunt fault on the Gulf Ring north (the runbook's S2): 200G restored on S1 for the operators, the cloud clients wait", () => {
  const { outcome, down } = I.analyse(faultOn("S2"));
  assert.deepEqual(down, ["S2"]);
  const how = (id) => outcome.get(id);
  // The national operators come first: Ooredoo's and Vodafone Qatar's wavelengths move onto S1's spare capacity.
  for (const id of ["GBI-WAV-1001", "GBI-WAV-1004"]) {
    assert.equal(how(id).how, "restored", id);
    assert.ok(how(id).path.includes("S1") && !how(id).path.includes("S2"), id);
    assert.ok(how(id).afterMin >= 20 && how(id).afterMin <= 30, id);
  }
  // S1 has no room left for the two cloud wavelengths: they wait for the repair.
  for (const id of ["GBI-WAV-1007", "GBI-WAV-1010"]) {
    assert.equal(how(id).status, "down", id);
    assert.equal(how(id).how, "repair", id);
    assert.equal(how(id).reason, "No spare capacity on S1", id);
  }
  assert.equal(how("GBI-IPT-1002").how, "bgp");
  assert.equal(how("GBI-WAV-1018").how, "protection");
  assert.equal(how("GBI-IPLC-1021").how, "protection");
  // Circuits whose protection ran on S2 are up but unprotected.
  assert.equal(how("GBI-WAV-1003").how, "unprotected");
  // The same fault always gives the same answer.
  const again = I.analyse(faultOn("S2"));
  assert.deepEqual([...again.outcome], [...outcome]);
  const restored = CIRCUITS.filter((c) => how(c.id)?.how === "restored").reduce((x, c) => x + c.gbps, 0);
  assert.equal(restored, 200);
});

test("the north trunk's circuits fall back on the terrestrial route through Abu Samra, and wait when the twin has it cut", () => {
  const onS3 = CIRCUITS.filter((c) => c.path.includes("S3") && c.mode === "restorable");
  assert.ok(onS3.length >= 3);
  const free = I.analyse(faultOn("S3"));
  for (const c of onS3) assert.equal(free.outcome.get(c.id).status, "rerouted", c.id);
  assert.ok(onS3.some((c) => free.outcome.get(c.id).path.includes("T1")), "some go over T1");
  // The twin's west long-haul (part of GBI-INT-01) is cut: T1 is down too.
  const cut = I.analyse(faultOn("S3"), { down: ["T1"] });
  assert.ok(onS3.some((c) => cut.outcome.get(c.id).status === "down"), "some now wait");
  for (const c of onS3) if (cut.outcome.get(c.id).path) assert.ok(!cut.outcome.get(c.id).path.includes("T1"), c.id);
  const v = I.view({ twin: fixtureTwin(["DK-AS-01"]), now: NOW });
  assert.equal(v.terrestrial.up, false);
  assert.deepEqual(v.terrestrial.cut, ["DK-AS-01"]);
  assert.equal(v.segments.find((s) => s.id === "T1").status, "down");
  assert.equal(v.circuits.find((c) => c.id === "GBI-IPLC-1022").status, "rerouted", "the Government Network's IPLC switches to its subsea protection");
  const backhaul = I.view({ twin: fixtureTwin(["LS-MS-01"]), now: NOW });
  assert.equal(backhaul.backhaul.up, false);
  assert.equal(backhaul.segments.find((s) => s.id === "QB").status, "down");
});

test("the repair: the cable ship from Jebel Ali, the permit for the waters the fault is in, and the ETA", () => {
  const f = { ...faultOn("S2"), lat: 25.9, lon: 52.3 };
  const plan = I.repairPlan(f);
  assert.deepEqual(I.repairPlan(f), plan);
  assert.equal(plan.depot.name, I.DEPOT.name);
  assert.equal(plan.ship.name, "CS Etisalat");
  assert.equal(plan.permit.waters, "shelf");
  assert.equal(plan.permit.country, "Qatar");
  assert.equal(plan.permit.leadH, 15);
  assert.match(plan.permit.via, /QNBN Group/);
  assert.ok(Date.parse(plan.sailsAt) > NOW && Date.parse(plan.onSiteAt) >= Date.parse(plan.sailsAt) && Date.parse(plan.restoredAt) > Date.parse(plan.onSiteAt));
  assert.ok(Date.parse(plan.onSiteAt) >= Date.parse(plan.permit.readyAt), "no work before the permit");
  assert.ok(plan.etaDays >= 3 && plan.etaDays <= 12, `ETA ${plan.etaDays} days`);
  // Deep water east of Hormuz takes the deep-water ship; the high seas need no permit.
  const deep = I.repairPlan({ ...faultOn("S13"), lat: 21.5, lon: 66 });
  assert.equal(deep.ship.name, "CS Niwa");
  assert.equal(deep.permit.waters, "high");
  assert.equal(deep.permit.leadH, 0);
  assert.equal(I.watersAt([25.33, 51.62]).waters, "territorial");
  assert.equal(I.watersAt([25.33, 51.62]).country, "Qatar");
  assert.equal(I.watersAt([20.5, 66]).waters, "high");
  // GBI's credits (demonstration terms): nothing in the first 4 hours, 5% a started day after, at most half.
  assert.equal(I.creditFor(100_000, 3), 0);
  assert.equal(I.creditFor(100_000, 30), 10_000);
  assert.equal(I.creditFor(100_000, 24 * 30), 50_000);
});

test("simulate a subsea fault: the alarm for GBI's runbook, the reroute on the chart, the clients told; restore ends it", async () => {
  await I.load();
  await I.reset();
  const raised = [];
  const raise = async (alarm) => {
    raised.push(alarm);
    return { id: "AL-TEST", missionId: "WF-TEST-1", scenarioName: I.GBI_RUNBOOK, statusText: `Started “${I.GBI_RUNBOOK}”` };
  };
  const twin = fixtureTwin();
  await assert.rejects(I.simulate({ segment: "QB" }, { raise, twin, now: NOW }), (e) => e.status === 400);
  await assert.rejects(I.simulate({ segment: "S2", kind: "storm" }, { raise, twin, now: NOW }), (e) => e.status === 400);
  await assert.rejects(I.restore({}, { twin, now: NOW }), (e) => e.status === 404);
  const v = await I.simulate({ segment: "S2", by: "Test operator" }, { raise, twin, now: NOW });
  assert.equal(raised.length, 1);
  assert.match(raised[0].text, /^CRITICAL ALARM · GBI subsea segment S2 /);
  assert.match(raised[0].text, /shunt fault 140 km from Al Daayen/);
  assert.match(raised[0].text, /4 x 100G wavelengths down: two operators and two cloud clients/);
  assert.match(raised[0].text, /200G restorable on S1 within 30 minutes/);
  assert.equal(raised[0].from, "Test operator");
  const f = v.fault;
  assert.match(f.id, /^GF-261123-S2$/);
  assert.equal(f.missionId, "WF-TEST-1");
  assert.equal(f.runbook, I.GBI_RUNBOOK);
  assert.equal(f.kind, "shunt");
  assert.equal(f.km, 140);
  assert.equal(f.impact.capacityLostTbps, 3.2);
  assert.equal(f.impact.gbps.restored, 200);
  assert.equal(f.impact.gbps.waiting, 200);
  assert.equal(f.impact.circuits.waiting, 2);
  assert.ok(f.impact.creditsAtRiskQar > 0);
  assert.ok(f.reroutes.some((r) => r.how === "restored" && r.segments.includes("S1") && r.points.length > 2));
  assert.deepEqual(f.notifications.map((n) => n.client).sort(), ["Google", "Microsoft", "Ooredoo", "QIIB", "Telecom Egypt", "Vodafone Qatar"]);
  assert.ok(f.timeline.length >= 7 && f.timeline.every((s, i) => i === 0 || s.at >= f.timeline[0].at));
  assert.equal(v.segments.find((s) => s.id === "S2").status, "fault");
  assert.equal(v.segments.find((s) => s.id === "S1").status, "rerouting");
  assert.ok(v.segments.find((s) => s.id === "S1").utilisationAfter > v.segments.find((s) => s.id === "S1").utilisation);
  // The fault is kept in the feature's own file, never in the twin's.
  const file = JSON.parse(fs.readFileSync(nocFile("international"), "utf8"));
  assert.equal(path.dirname(nocFile("international")), SCRATCH);
  assert.equal(file.fault.id, f.id);
  assert.equal(I.activeFault().id, f.id);
  await assert.rejects(I.simulate({ segment: "S1" }, { raise, twin, now: NOW }), (e) => e.status === 409);
  const later = I.view({ twin, now: NOW + 2 * H });
  assert.ok(later.fault.timeline.filter((s) => s.done).length > v.fault.timeline.filter((s) => s.done).length);
  const done = await I.restore({ by: "Test operator" }, { twin, now: NOW + 3 * H });
  assert.equal(done.fault, null);
  assert.equal(done.history[0].id, f.id);
  assert.equal(done.history[0].status, "resolved");
  assert.equal(done.history[0].durationH, 3);
  assert.ok(done.segments.every((s) => s.status === "ok"));
  // A second drill the same day gets its own ID; an alarm that cannot be raised leaves the fault worked without a mission.
  const second = await I.simulate({ segment: "S2" }, { raise: async () => Promise.reject(new Error("no runbook")), twin, now: NOW + 4 * H });
  assert.equal(second.fault.id, "GF-261123-S2-2");
  assert.equal(second.fault.missionId, null);
  assert.match(second.fault.runbookStatus, /^No runbook started: no runbook/);
  await I.restore({}, { twin, now: NOW + 5 * H });
  await I.reset();
  assert.equal(I.view({ twin, now: NOW }).history.length, 0);
});

test("the routes and the AI view", async () => {
  assert.equal(R.service.name, "international");
  assert.equal(typeof R.service.load, "function");
  const route = (method, p) => R.routes.find((r) => r.method === method && r.path === p);
  assert.ok(route("GET", "/api/noc/international"));
  assert.equal(route("POST", "/api/noc/international/simulate").permission, "missions.start");
  assert.equal(route("POST", "/api/noc/international/restore").permission, "missions.manage");
  assert.ok(R.routes.every((r) => r.label && typeof r.handler === "function"));
  const cites = [];
  const ctx = { cite: (ref) => (cites.push(ref), { ...ref, n: cites.length }) };
  const out = await views.international.run({ id: "S1" }, ctx);
  assert.match(views.international.describe, /^international: /);
  assert.equal(cites.length, 1);
  assert.match(cites[0].title, /^S1 · Gulf Ring south/);
  assert.ok(out.rows > 0);
  assert.ok(out.visuals.some((x) => x.type === "map") && out.visuals.some((x) => x.type === "table"));
});
