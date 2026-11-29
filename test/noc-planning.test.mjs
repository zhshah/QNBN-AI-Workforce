// Network planning (server/noc/capacity.js, resilience.js, rollout.js and planning-routes.js): the fibre utilisation and
// exhaustion maths on fixtures, the shared-route (SRLG) detection on a fixture network (the same cable on both paths, two
// cables in one duct, a shared central office, no protection at all), the what-if of a shared element cut (worked out on
// the model: the live network twin is never touched), proposed fixes that share nothing with the main path, and the
// rollout totals. Nothing here reaches Azure or the AI model; state files go to a scratch folder next to this file.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

for (const [key, value] of Object.entries({ ACS_ENDPOINT: "https://acs.example.invalid", VOICELIVE_ENDPOINT: "https://ai.example.invalid", EMBEDDING_ENDPOINT: "https://ai.example.invalid", SEARCH_ENDPOINT: "https://search.example.invalid", CHAT_DEPLOYMENT: "" })) process.env[key] ??= value;
process.env.CHAT_DEPLOYMENT = "";
const SCRATCH = path.join(import.meta.dirname, `.noc-planning-${process.pid}`);
fs.mkdirSync(SCRATCH, { recursive: true });
process.env.NOC_DATA_DIR = SCRATCH;
process.env.QNBN_FILE = path.join(SCRATCH, "qnbn.json");
const cleanUp = () => fs.rmSync(SCRATCH, { recursive: true, force: true });
process.on("exit", cleanUp);
after(cleanUp);

const TWIN_FILE = path.join(import.meta.dirname, "..", "data", "network-twin.json");
const { NETWORK, networkTwin } = await import("../server/network-twin.js");
const { CLIENTS } = await import("../server/qnbn-data.js");
const { qnbn } = await import("../server/qnbn.js");
const Cap = await import("../server/noc/capacity.js");
const Res = await import("../server/noc/resilience.js");
const Ro = await import("../server/noc/rollout.js");
const { routes: capacityRoutes } = await import("../server/noc/capacity-routes.js");
const { routes: resilienceRoutes } = await import("../server/noc/resilience-routes.js");
const { routes: rolloutRoutes } = await import("../server/noc/rollout-routes.js");
const { routes: planningRoutes, pipelineNeedingBuild } = await import("../server/noc/planning-routes.js");
const { views: capacityViews } = await import("../server/noc/capacity-views.js");
const { views: resilienceViews } = await import("../server/noc/resilience-views.js");
const { views: rolloutViews } = await import("../server/noc/rollout-views.js");
await qnbn.load();

const DAY = 86_400_000;
const MONTH = 30.44 * DAY;
const sum = (list, f = (x) => x) => list.reduce((s, x) => s + (Number(f(x)) || 0), 0);
const route = (list, method, p) => list.find((r) => r.method === method && r.path === p);
const mtimeOf = (file) => (fs.existsSync(file) ? fs.statSync(file).mtimeMs : null);
const extraOf = (option) => option.newBuild.map(({ id, from, to, points }) => ({ id, from, to, points }));
const MUTATORS = ["simulate", "restore", "reset"];
/** Runs `fn` with the twin's only writing methods replaced by traps; returns what was attempted. */
async function withTwinTrapped(fn) {
  const attempted = [];
  for (const m of MUTATORS) networkTwin[m] = () => (attempted.push(m), Promise.reject(new Error(`networkTwin.${m} must not be called`)));
  try {
    await fn();
  } finally {
    for (const m of MUTATORS) delete networkTwin[m];
  }
  return attempted;
}

// ---------- capacity: the fibre maths ----------
test("fibre budget: committed is lit plus reserved, 4% held for repairs (in pairs), spare is what is left", () => {
  assert.equal(Cap.heldFor(288), 12);
  assert.equal(Cap.heldFor(96), 4);
  assert.equal(Cap.heldFor(24), 2);
  assert.deepEqual(Cap.fibreBudget({ total: 288, lit: 200, reserved: 40 }), { total: 288, lit: 200, reserved: 40, held: 12, committed: 240, spare: 36, short: 0, utilisation: 0.8333 });
  const over = Cap.fibreBudget({ total: 48, lit: 40, reserved: 10 });
  assert.equal(over.held, 2);
  assert.equal(over.spare, 0);
  assert.equal(over.short, 4);
  assert.ok(over.utilisation > 1);
  // Cabinet rings share fibres: two per ring of 16 (R-05) or 24 (R-06); point-to-point two per connection, P2P-1F one.
  assert.equal(Cap.fibresFor("C2C-2", 40), 6);
  assert.equal(Cap.fibresFor("C2NSE", 24), 2);
  assert.equal(Cap.fibresFor("P2P-2", 3), 6);
  assert.equal(Cap.fibresFor("P2P-1F"), 1);
  assert.equal(Cap.fibresFor("GPON", 10), 0);
});

test("months to exhaustion: the room left over the monthly net adds; 0 when the orders already fill it; null when not growing", () => {
  assert.equal(Cap.monthsToExhaustion({ total: 288, held: 12, committed: 240, monthlyNetAdds: 4 }), 9);
  assert.equal(Cap.monthsToExhaustion({ total: 288, held: 12, committed: 240, monthlyNetAdds: 7 }), 5.1);
  assert.equal(Cap.monthsToExhaustion({ total: 288, held: 12, committed: 276, monthlyNetAdds: 4 }), 0);
  assert.equal(Cap.monthsToExhaustion({ total: 288, held: 12, committed: 290, monthlyNetAdds: 4 }), 0);
  assert.equal(Cap.monthsToExhaustion({ total: 288, held: 12, committed: 240, monthlyNetAdds: 0 }), null);
  assert.equal(Cap.monthsToExhaustion({ total: 288, held: 12, committed: 240, monthlyNetAdds: -2 }), null);
});

test("capacity model on fixture records: reservations, growth over 90 days, exhaustion, the hot list and the upgrade economics", () => {
  const NOW = Date.UTC(2026, 2, 1, 6);
  const ago = (days) => new Date(NOW - days * DAY).toISOString();
  const hot = "WB-MS-01";
  const small = NETWORK.segments.find((s) => s.fibres <= 96 && s.id !== hot);
  const cut = NETWORK.segments.find((s) => s.tier === "metro" && s.id !== hot && s.id !== small.id);
  const lit = (s) => (s.id === hot ? 200 : s.id === small.id ? s.fibres - Cap.heldFor(s.fibres) - 2 : s.id === cut.id ? 0 : 10);
  const order = (id, connections, path, extra = {}) => ({ id, client: "ACC-TEST", clientName: "Fixture client", product: "P2P-2", connections, title: `${connections} links`, stage: "Design", committedAt: ago(-45), quoteQar: 100_000, mrc: 5_000, nrc: 40_000, rfsBuilding: true, path, ...extra });
  const service = (id, activated, ceased = null) => ({ id, client: "ACC-TEST", product: "P2P-2", connections: 1, path: [hot], mrc: 3_000, activatedOn: ago(activated), ceasedOn: ceased === null ? null : ago(ceased) });
  const input = {
    now: NOW,
    segments: NETWORK.segments.map((s) => ({ id: s.id, lit: lit(s), status: s.id === cut.id ? "cut" : "ok", faultKm: s.id === cut.id ? 1.2 : null })),
    demand: [order("ORD-T1", 10, [hot], { quoteQar: 120_000 }), order("ORD-T2", 10, [hot, hot], { quoteQar: 80_000, rfsBuilding: false }), order("ORD-T3", 2, [small.id])],
    services: [...Array.from({ length: 50 }, (_, i) => service(`SVC-OLD-${i}`, 400)), ...Array.from({ length: 10 }, (_, i) => service(`SVC-NEW-${i}`, 30)), service("SVC-GONE", 400, 10)],
  };
  const model = Cap.capacityModel(input, { plans: [] });
  assert.equal(model.cables.length, NETWORK.segments.length);

  const c = model.cables.find((x) => x.id === hot);
  assert.deepEqual({ ...c.fibres }, { total: 288, lit: 200, reserved: 40, held: 12, committed: 240, spare: 36, short: 0, utilisation: 0.8333, reservedOrders: 40, reservedPlans: 0 });
  assert.deepEqual(c.orders.map((o) => o.id).sort(), ["ORD-T1", "ORD-T2"], "an order listing a cable twice reserves it once");
  // 20 fibres added and 2 released over the quarter on 120 in service: 15% a quarter of 200 lit is 10 a month; 36 spare last 3.6 months.
  assert.deepEqual([c.growth.added90, c.growth.ceased90, c.growth.services, c.growth.quarterPct, c.growth.monthlyNetAdds], [20, 2, 60, 15, 10]);
  assert.equal(c.exhaustion.months, 3.6);
  assert.ok(Math.abs(Date.parse(c.exhaustion.at) - (NOW + 3.6 * MONTH)) < 1_000);
  assert.equal(c.hot, true);
  assert.equal(c.severity, "high");
  assert.ok(c.reasons.some((r) => r.includes("83% of its 288 fibres committed")));
  assert.ok(c.reasons.some((r) => r.includes("Runs out in about 4 months")));
  assert.equal(c.revenue.perFibreMonthQar, 1_500);
  assert.equal(c.revenue.pipelineQar, 200_000);

  const s = model.cables.find((x) => x.id === small.id);
  assert.deepEqual([s.fibres.short, s.fibres.spare, s.exhaustion.months, s.severity, s.hot], [2, 0, 0, "critical", true]);
  assert.ok(s.reasons[0].startsWith("Over-committed"));
  const k = model.cables.find((x) => x.id === cut.id);
  assert.equal(k.status, "cut");
  assert.equal(k.fibres.lit, Cap.designLit(cut), "a cut cable keeps its allocation while it is dark");
  assert.ok(k.reasons.some((r) => r.startsWith("Cut now")));
  assert.equal(k.hot, false);

  // The totals are weighted by fibre-km; the first to run out is the over-committed cable.
  const fibreKm = sum(model.cables, (x) => x.fibres.total * x.lengthKm);
  assert.equal(model.totals.utilisation, Math.round((sum(model.cables, (x) => x.fibres.committed * x.lengthKm) / fibreKm) * 1e4) / 1e4);
  assert.equal(model.totals.short, model.cables.filter((x) => x.fibres.short > 0).length);
  assert.equal(model.totals.firstExhaustion.id, small.id);
  assert.equal(model.totals.exhaustingIn12, 2);

  // Relief: both ways; the new fibres sell only once the cable is full, at its own rate and growth.
  const [blow, duct] = Cap.upgradeOptions(c, { now: NOW, fallbackRate: model.rate });
  assert.deepEqual([blow.id, duct.id], ["blow", "duct"]);
  assert.equal([blow, duct].filter((o) => o.recommended).length, 1);
  if (blow.feasible) assert.equal(blow.recommended, true);
  assert.ok(duct.capex.totalQar > blow.capex.totalQar, "a new duct costs more than blowing a cable into a spare one");
  assert.deepEqual({ ...blow.after, label: undefined }, { total: 576, held: 24, spare: 312, utilisation: 0.4167, months: 31.2, label: undefined });
  assert.equal(blow.economics.firstYearQar, 1_500 * 10 * 78, "a year of sales: 10, 20 ... 120 fibres at QAR 1,500 a fibre-month");
  assert.equal(blow.economics.startNow, false);
  assert.ok(Date.parse(blow.economics.startBy) < Date.parse(c.exhaustion.at), "start the blow before the cable fills");
  assert.ok(Number.isInteger(blow.economics.paybackMonths) && blow.economics.paybackMonths >= 1);
  for (const o of [blow, duct]) assert.equal(o.capex.totalQar, sum(o.capex.lines, (l) => l.qar));
  // The note says what the cable's runway is: already full on its orders, or about a month left.
  const fullNow = Cap.reliefEconomics({ ...c, exhaustion: { ...c.exhaustion, months: 0 } }, 250_000, 1.8, { now: NOW });
  assert.match(fullNow.note, /^Full on its orders/);
  assert.equal(fullNow.startNow, true);
  assert.match(Cap.reliefEconomics({ ...c, exhaustion: { ...c.exhaustion, months: 1.2 } }, 250_000, 1.8, { now: NOW }).note, /^Full in about 1 month at 10 fibres a month/);
  assert.match(Cap.reliefEconomics(s, 250_000, 1.8, { now: NOW }).note, /need 2 fibres more than it has/);
});

test("capacity on the live records: the budget adds up on every cable, the operators' 5G reservations, the hot list's upgrades", () => {
  const live = Cap.liveCapacity();
  assert.equal(live.cables.length, NETWORK.segments.length);
  for (const c of live.cables) {
    const f = c.fibres;
    assert.equal(f.committed, f.lit + f.reserved, c.id);
    assert.equal(f.reserved, f.reservedOrders + f.reservedPlans, c.id);
    assert.equal(f.spare - f.short, f.total - f.held - f.committed, c.id);
    if (f.short) assert.equal(c.exhaustion.months, 0, c.id);
    if (c.exhaustion.months > 0) assert.ok(Math.abs(c.exhaustion.months - (f.total - f.held - f.committed) / c.growth.monthlyNetAdds) <= 0.051, c.id);
    assert.equal(c.hot, Boolean(f.short || f.utilisation >= 0.8 || (c.exhaustion.months !== null && c.exhaustion.months <= 12)), c.id);
  }
  assert.ok(live.reservations.some((r) => r.id.startsWith("RSV-OOR-")) && live.reservations.some((r) => r.id.startsWith("RSV-VFQ-")));
  for (const r of live.reservations) {
    assert.equal(r.fibres, r.sites * 2);
    assert.ok(r.path.length && r.path.every((id) => Cap.SEGMENT[id]));
  }
  assert.deepEqual(Cap.operatorPlans({ ...NETWORK }), Cap.operatorPlans(NETWORK), "the 5G plans are seeded: the same on every start");

  const ov = Cap.capacityOverview(live);
  assert.ok(ov.hot.length >= 1 && ov.hot.every((c) => c.hot));
  for (const c of ov.hot.filter((x) => x.upgrade)) {
    assert.ok(c.upgrade.capexQar > 0);
    assert.equal(c.upgrade.after.total, c.fibres.total + 288);
  }
  assert.equal(ov.totals.upgrades.count, ov.hot.filter((c) => c.upgrade).length);
  assert.equal(ov.totals.above80, live.cables.filter((c) => c.fibres.utilisation >= 0.8).length);
});

// ---------- resilience: a fixture network ----------
// Three small groups of sites in open country, far apart: (1) a hospital whose protection reuses its only lead-in, (2) a
// bank whose two paths run 55 m apart for a kilometre in the middle, (3) a shop whose paths both pass the same central
// office, and a critical circuit with no protection at all.
const FX_SITES = [
  ["FX-A", "Fixture hospital", "venue", 25.3, 51.6],
  ["FX-B", "Fixture data hall", "venue", 25.3, 51.72],
  ["FX-Y", "Fixture central office Y", "co", 25.3, 51.64],
  ["FX-M", "Fixture POP M", "pop", 25.33, 51.68],
  ["FX-C", "Fixture bank", "venue", 25.4, 51.4],
  ["FX-D", "Fixture bank data centre", "venue", 25.4, 51.52],
  ["FX-P", "Fixture POP P", "pop", 25.43, 51.44],
  ["FX-R", "Fixture POP R", "pop", 25.43, 51.48],
  ["FX-Q", "Fixture POP Q", "pop", 25.37, 51.44],
  ["FX-S", "Fixture POP S", "pop", 25.37, 51.48],
  ["FX-E", "Fixture shop", "venue", 25.2, 51.4],
  ["FX-F", "Fixture warehouse", "venue", 25.2, 51.52],
  ["FX-X", "Fixture central office X", "co", 25.2, 51.46],
  ["FX-N", "Fixture POP N", "pop", 25.23, 51.43],
  ["FX-G", "Fixture POP G", "pop", 25.17, 51.49],
].map(([id, name, kind, lat, lon]) => ({ id, name, kind, lat, lon }));
const AT = Object.fromEntries(FX_SITES.map((s) => [s.id, [s.lat, s.lon]]));
const cable = (id, from, to, tier, mid = []) => {
  const points = [AT[from], ...mid, AT[to]];
  return { id, name: `Fixture cable ${id}`, from, to, tier, fibres: 144, lengthKm: Math.round(Cap.lengthOf(points) * 100) / 100, points };
};
const FX = {
  sites: FX_SITES,
  segments: [
    cable("FX-YA-01", "FX-Y", "FX-A", "access"),
    cable("FX-YB-01", "FX-Y", "FX-B", "access"),
    cable("FX-YM-01", "FX-Y", "FX-M", "metro"),
    cable("FX-MB-01", "FX-M", "FX-B", "access"),
    cable("FX-PC-01", "FX-P", "FX-C", "access"),
    cable("FX-PR-01", "FX-P", "FX-R", "metro", [[25.4005, 51.455], [25.4005, 51.465]]),
    cable("FX-RD-01", "FX-R", "FX-D", "access"),
    cable("FX-QC-01", "FX-Q", "FX-C", "access"),
    cable("FX-QS-01", "FX-Q", "FX-S", "metro", [[25.4, 51.455], [25.4, 51.465]]),
    cable("FX-SD-01", "FX-S", "FX-D", "access"),
    cable("FX-XE-01", "FX-X", "FX-E", "access"),
    cable("FX-XF-01", "FX-X", "FX-F", "access"),
    cable("FX-NE-01", "FX-N", "FX-E", "access"),
    cable("FX-NX-01", "FX-N", "FX-X", "metro"),
    cable("FX-XG-01", "FX-X", "FX-G", "metro"),
    cable("FX-GF-01", "FX-G", "FX-F", "access"),
  ],
  circuits: [
    { id: "FX-CABLE", client: "Fixture Hospital", type: "Protected P2P", bandwidth: "10G", criticality: "critical", monthlyQar: 30_000, path: ["FX-YA-01", "FX-YB-01"], protection: ["FX-YA-01", "FX-YM-01", "FX-MB-01"] },
    { id: "FX-DUCT", client: "Fixture Bank", type: "Protected P2P", bandwidth: "10G", criticality: "high", monthlyQar: 20_000, path: ["FX-PC-01", "FX-PR-01", "FX-RD-01"], protection: ["FX-QC-01", "FX-QS-01", "FX-SD-01"] },
    { id: "FX-SITE", client: "Fixture Retail", type: "Protected P2P", bandwidth: "1G", criticality: "standard", monthlyQar: 10_000, path: ["FX-XE-01", "FX-XF-01"], protection: ["FX-NE-01", "FX-NX-01", "FX-XG-01", "FX-GF-01"] },
    { id: "FX-SINGLE", client: "Fixture Ministry", type: "P2P", bandwidth: "1G", criticality: "critical", monthlyQar: 15_000, path: ["FX-XF-01"], protection: null },
  ],
  cells: [],
  hexes: [],
  closures: [],
};
const FXI = Res.networkIndex(FX);
const FXM = Res.failureModel({ incidents: [], routeKm: FXI.routeKm });
const fxAudit = () => Res.auditAll({ idx: FXI, model: FXM });

test("SRLG detection on a fixture: the same cable, a parallel corridor, a shared central office, no protection", () => {
  assert.equal(FXI.live, false);
  const { rows, totals } = fxAudit();
  const by = Object.fromEntries(rows.map((r) => [r.id, r]));

  // (1) The hospital's protection reuses its lead-in: the same cable, and so the central office behind it.
  assert.deepEqual(by["FX-CABLE"].shared.cables, ["FX-YA-01"]);
  assert.deepEqual(by["FX-CABLE"].shared.sites, ["FX-Y"]);
  assert.deepEqual(by["FX-CABLE"].shared.ducts, []);
  assert.deepEqual(by["FX-CABLE"].badges, ["same-cable", "same-co"]);
  assert.equal(by["FX-CABLE"].severity, 1);

  // (2) The bank's paths share no cable and no building, but run 55 m apart for about a kilometre: the same duct.
  const bank = by["FX-DUCT"];
  assert.deepEqual([bank.shared.cables, bank.shared.sites], [[], []]);
  assert.equal(bank.shared.ducts.length, 1);
  const d = bank.shared.ducts[0];
  assert.deepEqual([d.a, d.b].sort(), ["FX-PR-01", "FX-QS-01"]);
  assert.ok(d.km >= 0.95 && d.km <= 1.3, `parallel run ${d.km} km`);
  assert.deepEqual(bank.badges, ["same-duct"]);
  const run = Cap.sharedRun(FX.segments[5], FX.segments[8], FXI.SITE);
  assert.equal(run.km, d.km, "measured both ways, the longest stretch");
  // Moved 300 m apart, the same two cables are no longer in one duct.
  const apart = { ...FX, segments: FX.segments.map((s) => (s.id === "FX-QS-01" ? cable("FX-QS-01", "FX-Q", "FX-S", "metro", [[25.3978, 51.455], [25.3978, 51.465]]) : s)) };
  assert.deepEqual(Res.auditCircuit(FX.circuits[1], Res.networkIndex(apart), FXM).shared.ducts, []);

  // (3) The shop's paths share only the central office X in the middle (the two ends never count).
  assert.deepEqual(by["FX-SITE"].shared, { cables: [], sites: ["FX-X"], landing: [], ducts: [] });
  assert.deepEqual(by["FX-SITE"].badges, ["same-co"]);
  assert.equal(by["FX-SITE"].severity, 0.5);

  // (4) No protection at all.
  assert.equal(by["FX-SINGLE"].protection, null);
  assert.deepEqual(by["FX-SINGLE"].badges, ["no-protection"]);

  // Ranked by criticality × severity × monthly value (QAR thousands).
  assert.deepEqual(rows.map((r) => [r.id, r.rank]), [["FX-CABLE", 1], ["FX-SINGLE", 2], ["FX-DUCT", 3], ["FX-SITE", 4]]);
  assert.equal(by["FX-CABLE"].score, 90);
  assert.equal(by["FX-SINGLE"].score, 45);
  assert.equal(by["FX-SITE"].score, 5);
  assert.equal(by["FX-DUCT"].score, Math.round(2 * by["FX-DUCT"].severity * 20));
  assert.deepEqual({ circuits: totals.circuits, protected: totals.protected, withSharedRisk: totals.withSharedRisk, sameCable: totals.sameCable, sameDuct: totals.sameDuct, sameSite: totals.sameSite, unprotected: totals.unprotected, criticalUnprotected: totals.criticalUnprotected }, { circuits: 4, protected: 3, withSharedRisk: 3, sameCable: 1, sameDuct: 1, sameSite: 2, unprotected: 1, criticalUnprotected: 1 });

  // A shared element outweighs the protection: the hospital's expected outage is mostly the shared cable's.
  const shared = Res.cableOutage(FXI.SEGMENT["FX-YA-01"].lengthKm, "access", FXM) + Res.siteOutage(FXI.SITE["FX-Y"], FXM);
  assert.ok(by["FX-CABLE"].availability.unavailability >= shared);
  assert.ok(by["FX-CABLE"].availability.unavailability < shared * 1.2);
});

test("what-if on the fixture: the element cut, the circuits down or on protection, the clients and the credits", () => {
  const { rows } = fxAudit();
  const opts = { idx: FXI, model: FXM, rows };
  const cut = Res.whatIf("FX-CABLE", "FX-YA-01", opts);
  assert.deepEqual(cut.down, ["FX-YA-01"]);
  assert.deepEqual(cut.circuits.down.map((c) => c.id), ["FX-CABLE"]);
  assert.equal(cut.self, "down", "both paths ride on the cable");
  assert.deepEqual(cut.clients.map((c) => [c.client, c.down, c.critical]), [["Fixture Hospital", 1, 1]]);
  assert.ok(cut.creditsQar["4h"] <= cut.creditsQar["8h"] && cut.creditsQar["8h"] <= cut.creditsQar["24h"]);
  assert.ok(cut.creditsQar["24h"] > 0);
  assert.equal(cut.untouched, true);

  const duct = Res.whatIf("FX-DUCT", null, opts);
  assert.equal(duct.element.kind, "duct");
  assert.deepEqual([...duct.down].sort(), ["FX-PR-01", "FX-QS-01"]);
  assert.deepEqual(duct.circuits.down.map((c) => c.id), ["FX-DUCT"]);

  const co = Res.whatIf("FX-SITE", "FX-X", opts);
  assert.equal(co.element.kind, "site");
  assert.deepEqual([...co.down].sort(), ["FX-NX-01", "FX-XE-01", "FX-XF-01", "FX-XG-01"]);
  assert.deepEqual(co.circuits.down.map((c) => c.id).sort(), ["FX-SINGLE", "FX-SITE"]);
  assert.equal(co.clients.length, 2);

  // A cable only the main path uses: the protection carries the circuit.
  const main = Res.whatIf("FX-DUCT", "FX-PC-01", opts);
  assert.equal(main.self, "rerouted");
  assert.deepEqual(main.circuits.down, []);
  assert.deepEqual(main.circuits.rerouted.map((c) => c.id), ["FX-DUCT"]);
});

test("the proposed fix on the fixture: a diverse route that shares nothing with the main path, costed, with the outage it saves", () => {
  for (const row of fxAudit().rows) {
    const fix = Res.proposeFix(row, { idx: FXI, model: FXM });
    assert.equal(fix.found, true, row.id);
    const pick = fix.recommended;
    assert.equal(pick.tier, "A", `${row.id}: fully diverse`);
    assert.equal(fix.sharesNothing, true, row.id);
    const residual = Res.sharedRisks(row.primary, { segments: pick.segments, sites: pick.sites }, FXI, { extra: extraOf(pick) });
    assert.deepEqual(residual, { cables: [], sites: [], landing: [], ducts: [] }, row.id);
    assert.ok(!pick.segments.some((id) => row.primary.segments.includes(id)), row.id);
    assert.deepEqual([pick.sites[0], pick.sites.at(-1)], row.ends, `${row.id}: the same two ends`);
    assert.ok(pick.after.outageMinYear < row.availability.outageMinYear && pick.gainMinYear > 0, row.id);
    assert.ok(pick.capex.totalQar > 0 && pick.capex.totalQar === sum(pick.capex.lines, (l) => l.qar), row.id);
    for (const o of fix.options) assert.ok(!o.segments.some((id) => row.primary.segments.includes(id)), `${row.id} ${o.tier}`);
  }
  const rows = Object.fromEntries(fxAudit().rows.map((r) => [r.id, r]));
  // The hospital's only lead-in is the shared cable: the fix builds a new one from the hospital.
  const hospital = Res.proposeFix(rows["FX-CABLE"], { idx: FXI, model: FXM }).recommended;
  assert.ok(hospital.newBuild.some((b) => b.from === "FX-A" || b.to === "FX-A"));
  assert.ok(hospital.newBuild.every((b) => b.km > 0 && b.points.length >= 2));
  // The single-homed circuit gets a protection path on existing cables, away from central office X's main-path cable.
  const single = Res.proposeFix(rows["FX-SINGLE"], { idx: FXI, model: FXM }).recommended;
  assert.deepEqual(single.segments, ["FX-XG-01", "FX-GF-01"]);
  assert.deepEqual(single.newBuild, []);
});

// ---------- resilience on the live network ----------
test("the live audit: Hamad General Hospital's circuit has MS-HMC-01 on both paths; the recommended fix shares nothing with its main path", () => {
  const a = Res.liveAudit();
  const row = a.rows.find((r) => r.id === "HMC-HGH-01");
  assert.ok(row.primary.segments.includes("MS-HMC-01") && row.protection.segments.includes("MS-HMC-01"));
  assert.ok(row.shared.cables.includes("MS-HMC-01"));
  assert.ok(row.badges.includes("same-cable"));
  assert.ok(row.rank >= 1);
  const ranked = a.rows.filter((r) => r.rank);
  assert.ok(ranked.every((r, i) => i === 0 || ranked[i - 1].score >= r.score), "ranked by score");
  assert.equal(a.totals.criticalUnprotected, a.rows.filter((r) => r.criticality === "critical" && !r.protection).length);
  assert.ok(a.totals.criticalUnprotected >= 1 && a.totals.withSharedRisk >= 1);

  const fix = Res.liveFix(row);
  const pick = fix.recommended;
  assert.equal(pick.tier, "A");
  assert.equal(fix.sharesNothing, true);
  const residual = Res.sharedRisks(row.primary, { segments: pick.segments, sites: pick.sites }, Res.networkIndex(), { extra: extraOf(pick) });
  assert.deepEqual([residual.cables, residual.sites, residual.ducts, residual.landing], [[], [], [], []]);
  assert.ok(!pick.segments.some((id) => row.primary.segments.includes(id)));
  assert.ok(pick.after.outageMinYear < row.availability.outageMinYear);
});

test("every option proposed on the live network honours its tier: never a shared cable; no duct unless cable-diverse only; no building when fully diverse", () => {
  Res.resilienceOverview();
  const a = Res.liveAudit();
  const idx = Res.networkIndex();
  let checked = 0;
  for (const row of a.rows.filter((r) => r.severity > 0)) {
    const fix = Res.liveFix(row);
    if (!fix?.found) continue;
    assert.equal(fix.options.filter((o) => o.recommended).length, 1, row.id);
    for (const o of fix.options) {
      const r = Res.sharedRisks(row.primary, { segments: o.segments, sites: o.sites }, idx, { extra: extraOf(o) });
      assert.deepEqual(r.cables, [], `${row.id} ${o.tier}: no shared cable`);
      assert.ok(!o.segments.some((id) => row.primary.segments.includes(id)), `${row.id} ${o.tier}: off the main path`);
      if (o.tier !== "C") assert.deepEqual(r.ducts, [], `${row.id} ${o.tier}: no shared duct`);
      if (o.tier === "A") assert.deepEqual(r.sites, [], `${row.id}: no shared building`);
      assert.deepEqual([o.sites[0], o.sites.at(-1)], row.ends, `${row.id} ${o.tier}: the same two ends`);
      checked++;
    }
  }
  assert.ok(checked >= 10, `${checked} options checked`);
});

test("what-if and fix on the live records never touch the network twin: no simulate, restore or reset; no cable state or file change", async () => {
  const before = { down: [...networkTwin.downSegments()], mtime: mtimeOf(TWIN_FILE) };
  const whatif = route(resilienceRoutes, "POST", "/api/noc/resilience/:circuitId/whatif");
  const fixRoute = route(resilienceRoutes, "POST", "/api/noc/resilience/:circuitId/fix");
  const detailRoute = route(resilienceRoutes, "GET", "/api/noc/resilience/:circuitId");
  let w;
  let fixed;
  let detail;
  const attempted = await withTwinTrapped(async () => {
    w = await whatif.handler({ params: { circuitId: "HMC-HGH-01" }, body: { element: "MS-HMC-01" } });
    detail = await detailRoute.handler({ params: { circuitId: "hmc-hgh-01" } });
    fixed = await fixRoute.handler({ params: { circuitId: "HMC-HGH-01" }, body: {} });
    for (const r of Res.liveAudit().rows.filter((x) => x.severity > 0).slice(0, 6)) Res.whatIf(r.id, null, { model: Res.liveAudit().model, rows: Res.liveAudit().rows, impactOf: (down) => qnbn.impactOf(down) });
  });
  assert.deepEqual(attempted, []);
  assert.deepEqual(networkTwin.downSegments(), before.down);
  assert.equal(mtimeOf(TWIN_FILE), before.mtime);

  assert.deepEqual(w.down, ["MS-HMC-01"]);
  assert.equal(w.self, "down", "the hospital's two paths both ride on MS-HMC-01");
  assert.ok(w.circuits.down.some((c) => c.id === "HMC-HGH-01"));
  assert.ok(w.clients.some((c) => /Hamad Medical/.test(c.client) && c.critical >= 1));
  assert.ok(w.records && w.records.servicesDown >= 0);
  assert.equal(w.untouched, true);
  assert.deepEqual(w.downLines.map((l) => l.id), ["MS-HMC-01"]);
  assert.equal(detail.id, "HMC-HGH-01");
  assert.ok(detail.whatIf && detail.fix && detail.map);
  assert.equal(fixed.note.source, "rules", "without the AI model, the design note is the rules-based one");
  assert.match(fixed.note.headline, /HMC-HGH-01/);
  assert.ok(fixed.note.steps.length >= 3);
  assert.match(fixed.note.summary, /shares cable MS-HMC-01 and Msheireb CO between its main and protection paths/);
  assert.match(fixed.note.summary, /expected outage from [\d.,]+ (minute|second)s? to [\d.,]+ (minute|second)s? a year/);
  const lines = fixed.fix.recommended.capex.lines.map((l) => l.label);
  assert.ok(lines.includes("Lead-in: OTDR acceptance at 1310 and 1550 nm") && lines.some((l) => l.startsWith("Lead-in: ODF terminations")), "acronyms kept in the lead-in's lines");
  assert.ok(lines.some((l) => l.startsWith("Lead-in: new duct in")));
});

// ---------- rollout ----------
test("rollout totals: every home of the coverage cells in one municipality, connected never above passed, every tower counted once", () => {
  const m = Ro.rolloutModel({});
  assert.deepEqual(m.municipalities.map((x) => x.name).sort(), ["Al Daayen", "Al Khor", "Al Rayyan", "Al Shahaniya", "Al Shamal", "Al Wakrah", "Doha", "Umm Salal"]);
  const homes = sum(NETWORK.hexes, (h) => h.homes);
  assert.equal(sum(m.municipalities, (x) => x.passed), homes);
  assert.equal(m.national.passed, homes);
  assert.equal(m.national.connected, sum(m.municipalities, (x) => x.connected));
  assert.equal(m.national.households, sum(m.municipalities, (x) => x.households));
  assert.equal(m.national.towers.total, NETWORK.cells.length);
  assert.equal(m.national.gapHomes, sum(m.municipalities, (x) => x.gapHomes));
  assert.equal(m.national.behind, m.municipalities.filter((x) => x.status === "behind").length);
  assert.equal(m.national.target, Math.round((sum(m.municipalities, (x) => x.target * x.households) / m.national.households) * 1e4) / 1e4);
  for (const x of m.municipalities) {
    assert.ok(x.connected <= x.passed && x.passed <= x.households, x.name);
    assert.equal(x.towers.fibre + x.towers.awaiting + x.towers.microwave, x.towers.total, x.name);
    assert.equal(x.coverage, Math.round((x.passed / x.households) * 1e4) / 1e4, x.name);
    assert.equal(x.target, x.kind === "urban" ? Ro.TARGETS.urban : Ro.TARGETS.rural, x.name);
    assert.equal(x.gapHomes, Math.max(0, Math.ceil(x.target * x.households - x.passed)), x.name);
    assert.equal(x.status === "met", x.gapHomes === 0, x.name);
    assert.ok(x.buildings.connected <= x.buildings.passed && x.buildings.passed <= x.buildings.total, x.name);
    assert.ok(Math.abs(x.case.capexQar - sum(x.case.lines, (l) => l.qar)) <= 1, `${x.name}: the case adds up`);
    if (x.case.revenueQar > 0) assert.equal(x.case.paybackYears, Math.round((x.case.capexQar / x.case.revenueQar) * 10) / 10, x.name);
  }
  // Demand in real places.
  const names = m.demand.developments.map((d) => d.name).join(" | ");
  for (const place of [/Lusail/, /Simaisma/, /Ras Bufontas/, /Umm Alhoul/, /Mina District/, /Al Wakrah/, /Education City/]) assert.match(names, place);
  const ids = new Set(Ro.MUNICIPALITIES.map((x) => x.id));
  assert.ok(m.demand.developments.every((d) => ids.has(d.municipality) && d.feeder.km >= 0.3 && d.feeder.capexQar > 0));
  assert.equal(m.demand.totals.homes, sum(Ro.DEVELOPMENTS, (d) => d.homes));
  assert.equal(m.national.households2027 - m.national.households, sum(Ro.DEVELOPMENTS.filter((d) => /2027/.test(d.rfs)), (d) => d.homes));
  assert.ok(m.demand.dataCentres.every((d) => d.existing || d.feeder));
});

test("rollout from the records: a backhaul order in flight moves a tower off microwave; open opportunities are demand, won ones are not", () => {
  const base = Ro.rolloutModel({});
  const tower = base.demand.towers.find((t) => t.state === "microwave");
  assert.ok(tower, "a tower on microwave");
  const client = CLIENTS[0];
  const next = Ro.rolloutModel({
    pending: [{ id: "SVC-T", product: "MBH", cell: tower.id }],
    opportunities: [
      { id: "OP-T-1", client: client.id, title: "Fixture opportunity", product: "P2P-2", connections: 2, value: 250_000, stage: "Propose", probability: 0.6, closeAt: "2027-01-01T00:00:00Z" },
      { id: "OP-T-2", client: client.id, title: "Already won", product: "P2P-2", connections: 1, value: 90_000, stage: "Won", probability: 1, closeAt: "2026-01-01T00:00:00Z" },
    ],
  });
  assert.equal(next.national.towers.awaiting, base.national.towers.awaiting + 1);
  assert.equal(next.national.towers.microwave, base.national.towers.microwave - 1);
  assert.equal(next.demand.towers.find((t) => t.id === tower.id).state, "awaiting");
  assert.deepEqual(next.demand.opportunities.map((o) => o.id), ["OP-T-1"]);
  assert.deepEqual([next.demand.totals.pipelineQar, next.demand.totals.weightedQar], [250_000, 150_000]);
  assert.equal(next.demand.opportunities[0].clientName, client.name);
  const map = Ro.demandMap(next);
  assert.ok(map.points.some((p) => p.id === "OP-T-1") && map.points.some((p) => p.id === "DEV-MINA"));
});

// ---------- the routes, the summary and the AI views ----------
test("routes: paths and permissions, one cable's detail, and the 404s", async () => {
  for (const [list, method, p] of [
    [capacityRoutes, "GET", "/api/noc/capacity"],
    [capacityRoutes, "GET", "/api/noc/capacity/:segmentId"],
    [resilienceRoutes, "GET", "/api/noc/resilience"],
    [resilienceRoutes, "GET", "/api/noc/resilience/:circuitId"],
    [resilienceRoutes, "POST", "/api/noc/resilience/:circuitId/whatif"],
    [resilienceRoutes, "POST", "/api/noc/resilience/:circuitId/fix"],
    [rolloutRoutes, "GET", "/api/noc/rollout"],
    [planningRoutes, "GET", "/api/noc/planning/summary"],
    [planningRoutes, "GET", "/api/noc/planning/report"],
  ]) {
    const r = route(list, method, p);
    assert.ok(r && typeof r.handler === "function" && r.label, `${method} ${p}`);
    if (method === "POST") assert.equal(r.permission, "view.operations", `${method} ${p}`);
  }
  const one = route(capacityRoutes, "GET", "/api/noc/capacity/:segmentId");
  const d = one.handler({ params: { segmentId: "wb-ms-01" } });
  assert.equal(d.id, "WB-MS-01");
  assert.equal(d.forecast.months.length, 37);
  assert.equal(d.ducts.occupied + d.ducts.repair + d.ducts.free, d.ducts.subducts);
  assert.ok(d.closures.every((x) => x.used <= x.splices && x.after >= x.used));
  assert.equal(d.upgrades.filter((u) => u.recommended).length, 1);
  const notFound = (e) => e.status === 404;
  assert.throws(() => one.handler({ params: { segmentId: "NO-SUCH-99" } }), notFound);
  assert.throws(() => route(resilienceRoutes, "GET", "/api/noc/resilience/:circuitId").handler({ params: { circuitId: "NO-SUCH-1" } }), notFound);
  assert.throws(() => route(resilienceRoutes, "POST", "/api/noc/resilience/:circuitId/whatif").handler({ params: { circuitId: "NO-SUCH-1" }, body: {} }), notFound);
  await assert.rejects(() => route(resilienceRoutes, "POST", "/api/noc/resilience/:circuitId/fix").handler({ params: { circuitId: "NO-SUCH-1" }, body: {} }), notFound);
  const ro = await route(rolloutRoutes, "GET", "/api/noc/rollout").handler({});
  assert.equal(ro.municipalities.length, 8);
  assert.ok(ro.map && Array.isArray(ro.map.points) && ro.map.points.length > 0);
});

test("orders that need new build: civil works still ahead (not past splicing) or a cable on the route over-committed", () => {
  const model = { cables: [{ id: "SHORT-01", fibres: { short: 2, spare: 0 } }, { id: "FULL-01", fibres: { short: 0, spare: 0 } }, { id: "ROOM-01", fibres: { short: 0, spare: 40 } }] };
  const order = (id, stage, rfsBuilding, path, quoteQar) => ({ id, client: "ACC-TEST", clientName: "Fixture", title: id, product: "P2P-2", stage, committedAt: "2027-01-01T00:00:00Z", quoteQar, rfsBuilding, path });
  const demand = [
    order("ORD-SURVEY", "Survey", false, ["ROOM-01"], 300_000),
    order("ORD-CIVIL", "Civil works", false, ["FULL-01"], 200_000),
    order("ORD-SPLICING", "Splicing", false, ["ROOM-01"], 900_000),
    order("ORD-SHORT", "OTDR acceptance", true, ["ROOM-01", "SHORT-01"], 100_000),
    order("ORD-READY", "Quoted", true, ["ROOM-01"], 50_000),
  ];
  const p = pipelineNeedingBuild({ demand }, model);
  assert.deepEqual(p.orders.map((o) => [o.id, o.reasons]), [["ORD-SURVEY", ["civil"]], ["ORD-CIVIL", ["civil"]], ["ORD-SHORT", ["capacity"]]]);
  assert.deepEqual(p.orders.find((o) => o.id === "ORD-SHORT").cables, ["SHORT-01"]);
  assert.deepEqual(p.orders.find((o) => o.id === "ORD-CIVIL").fullCables, ["FULL-01"]);
  assert.deepEqual([p.count, p.needsBuildQar, p.civil.count, p.capacity.count, p.totalOrders, p.totalPipelineQar], [3, 600_000, 2, 1, 5, 1_550_000]);
});

test("Planning & growth summary: the same figures as the three pages, and the orders that need new build", async () => {
  const s = await route(planningRoutes, "GET", "/api/noc/planning/summary").handler({});
  const cap = Cap.capacityOverview();
  const res = Res.resilienceOverview();
  const ro = Ro.liveRollout();
  assert.equal(s.capacity.utilisation, cap.totals.utilisation);
  assert.equal(s.capacity.above80, cap.totals.above80);
  assert.equal(s.capacity.top.length, Math.min(5, cap.hot.length));
  assert.deepEqual(s.capacity.tiers.map((t) => t.tier), ["trunk", "metro", "long-haul", "access"]);
  assert.equal(sum(s.capacity.tiers, (t) => t.cables), NETWORK.segments.length);
  assert.equal(s.resilience.withSharedRisk, res.totals.withSharedRisk);
  assert.equal(s.resilience.criticalUnprotected, res.totals.criticalUnprotected);
  assert.ok(s.resilience.top.length >= 1 && s.resilience.top.every((c) => c.badges.length));
  assert.equal(s.rollout.passed, ro.national.passed);
  assert.equal(s.rollout.municipalities.length, 8);
  assert.ok(s.pipeline.orders.every((o) => o.reasons.length && o.reasons.every((r) => ["civil", "capacity"].includes(r))));
  assert.ok(s.pipeline.count <= s.pipeline.totalOrders && s.pipeline.needsBuildQar <= s.pipeline.totalPipelineQar);
  assert.match(s.headline, /of QNBN's fibre committed/);
  const html = await route(planningRoutes, "GET", "/api/noc/planning/report").handler({});
  assert.match(html, /^<!doctype html>/i);
  assert.match(html, /QNBN network planning report/);
});

test("the AI views: capacity, resilience and rollout answer from the same functions, with references and visuals", async () => {
  const cites = [];
  const ctx = { cite: (ref) => (cites.push(ref), `[${cites.length}]`), data: (text) => text };
  for (const [name, view] of Object.entries({ ...capacityViews, ...resilienceViews, ...rolloutViews })) {
    assert.match(view.describe, new RegExp(`^${name}: `));
    const out = await view.run({}, ctx);
    assert.ok(out.output.ref, `${name} cites`);
    assert.ok(out.visuals.length >= 2 && out.visuals.every((v) => v && v.type), `${name} visuals`);
    assert.ok(Number.isInteger(out.rows), `${name} rows`);
  }
  const cable = await capacityViews.capacity.run({ cable: "WB-MS-01" }, ctx);
  assert.equal(cable.output.cable.id, "WB-MS-01");
  assert.equal(cable.output.upgrades.length, 2);
  assert.ok((await capacityViews.capacity.run({ cable: "NO-SUCH-99" }, ctx)).error);
  const hmc = await resilienceViews.resilience.run({ id: "HMC-HGH-01" }, ctx);
  assert.ok(hmc.output.sharedRisk.some((r) => r.kind === "cable" && r.label.includes("MS-HMC-01")));
  assert.equal(hmc.output.whatIf.liveNetworkTouched, false);
  assert.ok(hmc.output.fix.capexQar > 0 && hmc.output.fix.stillShared.length === 0);
  assert.ok((await resilienceViews.resilience.run({ id: "NO-SUCH-1" }, ctx)).error);
  const wk = await rolloutViews.rollout.run({ search: "Al Wakrah" }, ctx);
  assert.equal(wk.output.municipality.name, "Al Wakrah");
  assert.ok((await rolloutViews.rollout.run({ search: "Atlantis" }, ctx)).error);
});
