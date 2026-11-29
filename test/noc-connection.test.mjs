// The connection designer (server/noc/connection.js, connection-routes.js, connection-views.js): the nearest access point
// with spare fibres and the lead-in to build, a diverse route that shares no cable with the main one, the loss budget
// against QNBN's acceptance rule, the price against the published tariffs, the lead time against R5, designs kept as
// proposals and turned into orders, and the QNBN proposal. The network twin is a fixture (never simulated or reset);
// nothing reaches Azure, the AI model, A2A or email, and state files go to a scratch folder next to this file.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

for (const [key, value] of Object.entries({ ACS_ENDPOINT: "https://acs.example.invalid", VOICELIVE_ENDPOINT: "https://ai.example.invalid", EMBEDDING_ENDPOINT: "https://ai.example.invalid", SEARCH_ENDPOINT: "https://search.example.invalid", CHAT_DEPLOYMENT: "" })) process.env[key] ??= value;
process.env.CHAT_DEPLOYMENT = "";
const SCRATCH = path.join(import.meta.dirname, `.noc-connection-${process.pid}`);
fs.mkdirSync(SCRATCH, { recursive: true });
process.env.NOC_DATA_DIR = SCRATCH;
process.env.QNBN_FILE = path.join(SCRATCH, "qnbn.json");
const cleanUp = () => fs.rmSync(SCRATCH, { recursive: true, force: true });
process.on("exit", cleanUp);
after(cleanUp);

const { NETWORK } = await import("../server/network-twin.js");
const { addWorkingDays, km: haversine, PRODUCTS, SLA } = await import("../server/qnbn-data.js");
const { qnbn } = await import("../server/qnbn.js");
const C = await import("../server/noc/connection.js");
const { routes, service } = await import("../server/noc/connection-routes.js");
const { views } = await import("../server/noc/connection-views.js");
const { nocFile } = await import("../server/noc/files.js");
await qnbn.load();
await C.connections.load();

const NOW = Date.parse("2026-11-22T06:00:00Z"); // Sunday 09:00 in Doha
const ACCESS = new Set(["co", "pop", "dc", "landing"]);
/** A fixed twin: every cable half lit, 0.21 dB/km at 1550 nm, nothing cut (with overrides per cable). */
const fixture = (over = {}) => C.twinSnapshot({ states: () => ({ segments: Object.fromEntries(NETWORK.segments.map((s) => [s.id, { lit: Math.round(s.fibres * 0.5), status: "ok", faultKm: null, lossDbPerKm: 0.21, ...(over[s.id] ?? {}) }])) }) });
const design = (input, over = {}) => C.designConnection(input, { twin: fixture(over), now: NOW, works: [] });
const route = (method, p) => routes.find((r) => r.method === method && r.path === p);
const close = (a, b, eps = 0.011) => Math.abs(a - b) <= eps;

test("an end resolves from a site, a place, a name or coordinates; the places are real and on land", () => {
  assert.ok(C.PLACES.length >= 40);
  for (const p of C.PLACES) assert.ok(p.lat > 24.4 && p.lat < 26.3 && p.lon > 50.7 && p.lon < 51.75, p.id);
  assert.equal(C.resolveEnd("CO-WB").type, "site");
  assert.equal(C.resolveEnd("West Bay CO").site, "CO-WB");
  assert.equal(C.resolveEnd("PL-DOHA-TOWER").type, "place");
  assert.equal(C.resolveEnd("Sidra Medicine").id, "PL-SIDRA");
  const pt = C.resolveEnd("25.3203, 51.5294");
  assert.equal(pt.type, "point");
  assert.equal(C.resolveEnd({ lat: 25.3203, lon: 51.5294, name: "Client HQ" }).name, "Client HQ");
  assert.throws(() => C.resolveEnd("Atlantis"), (e) => e.status === 404);
  assert.throws(() => C.resolveEnd("25.4, 51.9"), (e) => e.status === 400);
  const cat = C.placesCatalogue();
  assert.equal(cat.sites.length, NETWORK.sites.length);
  assert.ok(cat.products.some((p) => p.code === "P2P-2" && p.tariff === "R-02"));
});

test("the nearest access point has the spare fibres, and the lead-in is the straight line × 1.3 with its works and permits", () => {
  const twin = fixture();
  const end = C.resolveEnd("PL-LUSAIL-BOULEVARD");
  const list = C.accessPointsFor(end, twin, 2, { limit: 500 });
  const ap = C.accessPointOf(end, twin, 2);
  assert.equal(ap.id, list[0].id);
  for (let i = 1; i < list.length; i++) assert.ok(list[i - 1].score <= list[i].score);
  // Nothing is nearer: no central office or POP, and no cable with 2 spare fibres (a new joint costs 150 m more).
  for (const s of NETWORK.sites.filter((x) => ACCESS.has(x.kind))) assert.ok(haversine([end.lat, end.lon], [s.lat, s.lon]) * C.ROAD_FACTOR >= ap.score - 1e-3, s.id);
  for (const seg of NETWORK.segments.filter((s) => s.tier !== "access")) assert.ok(C.nearestOn([end.lat, end.lon], seg.points).km * C.ROAD_FACTOR + 0.15 >= ap.score - 1e-3, seg.id);
  // A cable with no spare fibres is never tapped.
  if (ap.segment) {
    const full = fixture({ [ap.segment]: { lit: C.SEGMENT[ap.segment].fibres } });
    const other = C.accessPointOf(end, full, 2);
    assert.notEqual(other.segment, ap.segment);
    assert.ok(other.score >= ap.score);
  }
  const lead = C.leadInBuild(end, ap, { need: 2 });
  assert.equal(lead.existing, false);
  assert.ok(close(lead.routeKm, ap.straightKm * C.ROAD_FACTOR, 0.001));
  assert.equal(lead.metres, Math.round(lead.routeKm * 1000));
  assert.ok(lead.crossings >= 1);
  assert.equal(lead.openCut + lead.hdd, lead.crossings);
  assert.equal(lead.manholes, Math.ceil(lead.metres / (lead.urban ? 200 : 400)) + 1);
  assert.equal(lead.trenchM, Math.max(0, lead.metres - lead.hdd * 60));
  const permits = C.permitsFor(end, lead, ap);
  assert.ok(permits.some((p) => p.key === "ashghal" && /Road opening permit/.test(p.name)));
  assert.ok(permits.some((p) => p.key === "wayleave"));
  // A building with QNBN fibre already in it: an existing lead-in, no works and no permits.
  const tower = C.resolveEnd("PL-DOHA-TOWER");
  const existing = C.leadInBuild(tower, C.accessPointOf(tower, twin, 2, { types: ["site", "closure"] }), { existing: true });
  assert.equal(existing.existing, true);
  assert.equal(existing.trenchM, 0);
  assert.deepEqual(C.permitsFor(tower, existing), []);
  // Within 350 m of the network the drop runs in QNBN's own duct: no road works.
  const drop = C.leadInBuild(end, { ...ap, straightKm: 0.2 }, { need: 2 });
  assert.equal(drop.drop, true);
  assert.equal(drop.crossings, 0);
  assert.ok(C.permitsFor(end, drop, ap).every((p) => p.key !== "ashghal"));
});

test("a diverse route shares no cable with the main route and enters the building a second way", () => {
  const d = design({ from: "PL-HIA-TERMINAL", to: "PL-DOHA-TOWER", client: "ACC-HIA", connections: 2, diverse: true });
  assert.equal(d.diverse.feasible, true);
  const shared = d.route.segments.filter((s) => d.diverse.route.segments.includes(s));
  assert.deepEqual(shared, []);
  assert.deepEqual(d.diverse.shared.cables, []);
  assert.equal(d.diverse.shared.none, true);
  for (const k of ["a", "b"]) assert.notEqual(d.diverse.ends[k].access.id, d.ends[k].access.id);
  assert.ok(d.diverse.route.totalKm > d.route.totalKm);
  assert.ok(d.map.lines.some((l) => l.id === "diverse" && l.tone === "reroute" && l.dashed));
  assert.ok(d.map.lines.some((l) => l.id === "main" && l.tone === "focus"));
  // Every design with a diverse route keeps it off the main route's cables.
  for (const [from, to] of [["CO-WB", "CO-MS"], ["PL-LUSAIL-BOULEVARD", "PL-TORNADO-TOWER"], ["PL-RL-NFE", "CO-WB"]]) {
    const x = design({ from, to, diverse: true });
    if (x.diverse.feasible) assert.deepEqual(x.route.segments.filter((s) => x.diverse.route.segments.includes(s)), [], `${from} ↔ ${to}`);
  }
  // A site reached by a single cable cannot have a diverse route without a project.
  const single = design({ from: "DC-DS", to: "DC-QSTP", diverse: true });
  assert.equal(single.diverse.feasible, false);
  assert.match(single.diverse.reason, /single cable/);
  assert.ok(single.warnings.some((w) => /No diverse route/.test(w)));
  // The shared-risk check itself: a common cable or central office is reported.
  const risk = C.sharedRisk({ segments: ["A", "B"], sites: ["CO-WB", "CO-MS", "CO-RY"] }, { segments: ["B", "C"], sites: ["CO-WB", "CO-RY"] }, new Set(["CO-WB"]));
  assert.deepEqual(risk, { cables: ["B"], sites: ["CO-RY"], none: false });
});

test("the loss budget follows QNBN's acceptance rule (0.3 dB a connector + 0.7 dB/km) and picks the optic", () => {
  const d = design({ from: "CO-WB", to: "CO-MS" });
  const loss = d.loss.main;
  for (const w of loss.wavelengths) {
    assert.ok(close(w.limitDb, 0.3 * loss.connectors + 0.7 * loss.km, 0.02), `limit at ${w.nm}`);
    assert.ok(close(w.expectedDb, w.fibreDb + loss.splices * 0.05 + loss.connectors * 0.25, 0.02), `expected at ${w.nm}`);
    assert.equal(w.pass, w.expectedDb < w.limitDb);
    assert.ok(close(w.marginDb, w.limitDb - w.expectedDb, 0.02));
  }
  const [w1310, w1550] = loss.wavelengths;
  assert.equal(w1310.nm, 1310);
  assert.ok(w1310.expectedDb > w1550.expectedDb);
  // On a cable with the fixture's 0.21 dB/km the fibre loss at 1550 nm is 0.21 × its km.
  assert.ok(close(w1550.fibreDb, 0.21 * loss.km, 0.02));
  assert.equal(loss.pass, true);
  assert.equal(loss.optic.id, "10G-LR");
  assert.ok(loss.optic.reachKm >= loss.km && loss.optic.budgetDb >= loss.optic.lossDb + 2);
  // 67 km to Ras Laffan: beyond LR and ER, a ZR optic or amplified DWDM.
  const far = design({ from: "PL-RL-NFE", to: "CO-WB" });
  assert.ok(far.loss.main.km > 60);
  assert.ok(["10G-ZR", "DWDM"].includes(far.loss.main.optic.id));
  assert.ok(far.loss.main.alternatives.find((o) => o.id === "10G-LR" && !o.fits));
  // A degrading cable on the route raises the loss.
  const seg = d.route.segments[0];
  const worse = design({ from: "CO-WB", to: "CO-MS" }, { [seg]: { lossDbPerKm: 0.6, status: "degraded" } });
  assert.ok(worse.loss.main.wavelengths[1].expectedDb > w1550.expectedDb);
});

test("the price is QNBN's published tariff by radial distance band, the diverse route a second connection", () => {
  const p2p = PRODUCTS["P2P-2"];
  const band = (km) => {
    const i = p2p.bands.findIndex((b) => km < b);
    return i === -1 ? p2p.bands.length - 1 : i;
  };
  const one = design({ from: "PL-HIA-TERMINAL", to: "PL-DOHA-TOWER", client: "ACC-HIA", connections: 1 });
  const i = band(one.price.radialKm);
  assert.equal(one.price.tariff, "R-02");
  assert.equal(one.price.mrc, p2p.mrc.first[i]);
  assert.deepEqual(one.price.main, qnbn.quote({ product: "P2P-2", distanceKm: haversine([one.ends.a.lat, one.ends.a.lon], [one.ends.b.lat, one.ends.b.lon]), connections: 1 }));
  assert.ok(one.price.main.lines.some((l) => /Set-up/.test(l.label) && l.unit === 2100));
  const both = design({ from: "PL-HIA-TERMINAL", to: "PL-DOHA-TOWER", client: "ACC-HIA", connections: 1, diverse: true });
  assert.equal(both.price.mrc, p2p.mrc.first[i] + p2p.mrc.multi[i]);
  assert.equal(both.price.diverse.mrc, p2p.mrc.multi[i]);
  assert.equal(both.price.nrc, one.price.nrc * 2);
  // Education clients get 15% off the monthly charge.
  const edu = design({ from: "PL-QU", to: "PL-QF-HQ", client: "ACC-QF" });
  const full = design({ from: "PL-QU", to: "PL-QF-HQ", client: "ACC-OOREDOO" });
  assert.equal(edu.price.mrc, full.price.mrc - Math.round(full.price.mrc * SLA.educationDiscount));
  // Over 30 km QNBN needs a project analysis: the quote says so.
  const far = design({ from: "PL-RL-NFE", to: "CO-WB" });
  assert.equal(far.price.projectAnalysis, true);
  assert.ok(far.warnings.some((w) => /project analysis/i.test(w)));
});

test("the lead time is R5 for ready-for-service ends and a project when a lead-in must be built", () => {
  const r5 = design({ from: "CO-WB", to: "CO-MS" });
  assert.equal(r5.leadTime.main.regime, "R5");
  assert.equal(r5.leadTime.main.workingDays, 10);
  assert.equal(Date.parse(r5.leadTime.main.dueAt), addWorkingDays(NOW, 10));
  assert.ok(r5.summary.includes("R5"));
  const project = design({ from: "PL-LUSAIL-BOULEVARD", to: "CO-WB" });
  const lt = project.leadTime.main;
  assert.equal(lt.regime, "project");
  assert.equal(lt.workingDays, lt.phases.reduce((s, p) => s + p.days, 0));
  assert.ok(lt.workingDays > 10);
  assert.ok(lt.phases.some((p) => /permits/i.test(p.label) && p.days >= 10));
  assert.ok(lt.phases.some((p) => /Civil works/.test(p.label)));
  assert.equal(Date.parse(lt.dueAt), addWorkingDays(NOW, lt.workingDays));
  assert.equal(lt.r5.versusR5, lt.workingDays - 10);
  // The bill of quantities and capex follow the lead-in.
  const rows = Object.fromEntries(project.boq.rows.map((r) => [r.key, r]));
  const lead = project.ends.a.leadIn;
  assert.equal(rows.manholes.main, lead.manholes);
  assert.equal(rows.trench.main, lead.trenchM);
  assert.ok(rows.splices.main > 0 && rows.odf.main > 0 && rows.labour.main > 0);
  assert.equal(project.capex.main.totalQar, project.capex.main.lines.reduce((s, l) => s + l.qar, 0));
  assert.ok(project.capex.main.lines.some((l) => l.key === "trench" && l.qar > 0));
  assert.equal(r5.capex.main.lines.some((l) => l.key === "trench"), false);
});

test("designs are kept as DS-yy-nnnn proposals, open as a QNBN proposal and become an order", async () => {
  const d = await C.connections.create({ from: "PL-HIA-TERMINAL", to: "PL-DOHA-TOWER", client: "ACC-HIA", connections: 2, diverse: true }, { by: "Test Planner", twin: fixture(), now: NOW });
  assert.match(d.id, /^DS-26-\d{4}$/);
  assert.equal(C.connections.get(d.id).id, d.id);
  assert.equal(C.connections.list()[0].id, d.id);
  await new Promise((r) => setTimeout(r, 50));
  assert.ok(fs.existsSync(nocFile("connections")));
  assert.ok(nocFile("connections").startsWith(SCRATCH));
  const html = C.proposalHtml(d, { now: NOW });
  assert.match(html, /^<!doctype html>/i);
  for (const s of [d.id, "QNBN", "<svg", "@media print", "R-02", "Hamad International Airport", d.price.mrc.toLocaleString("en-US")]) assert.ok(html.includes(s), s);
  const out = await C.connections.order(d.id, { by: "Test Planner", startDelivery: false });
  assert.match(out.order.id, /^SO-\d{2}-\d+$/);
  assert.equal(out.order.client, "ACC-HIA");
  assert.equal(out.design.orderId, out.order.id);
  assert.equal(C.connections.byOrder(out.order.id).id, d.id);
  assert.equal(out.mission.started, false);
  assert.ok(qnbn.order(out.order.id));
  await assert.rejects(C.connections.order(d.id), (e) => e.status === 409);
  const draft = await C.connections.create({ from: "CO-WB", to: "CO-MS" }, { twin: fixture(), now: NOW });
  await assert.rejects(C.connections.order(draft.id, { startDelivery: false }), (e) => e.status === 400);
});

test("the delivery process is told this design's facts", () => {
  const d = design({ from: "PL-HIA-TERMINAL", to: "PL-DOHA-TOWER", client: "ACC-HIA" });
  d.id = "DS-26-0001";
  const base = { name: C.DELIVERY_PROCESS, steps: [{ id: "s1", type: "task", next: "s2" }, { id: "s2", type: "partner", partner: "ashghal-permits", capture: "Ashghal", next: "s3" }, { id: "s3", type: "partner", partner: "gulf-fiberworks", capture: "Slot", next: "s4" }, { id: "s4", type: "approval", next: "s5", otherwise: "s7" }, { id: "s5", type: "email", next: "s6" }, { id: "s6", type: "d365", next: "s8" }, { id: "s7", type: "end", status: "cancelled" }, { id: "s8", type: "end", status: "completed" }] };
  const s = C.tailorDelivery(base, d, { id: "SO-26-9999" }, "c_account_manager");
  assert.match(s.name, /SO-26-9999/);
  assert.equal(s.steps.some((x) => x.type === "approval"), false);
  assert.equal(s.steps.find((x) => x.id === "s3").next, "s5");
  assert.ok(s.steps.find((x) => x.type === "partner" && x.partner === "ashghal-permits").message.includes(d.route.cables[0].id));
  assert.equal(s.steps.find((x) => x.type === "email").to, "c_account_manager");
  assert.equal(C.tailorDelivery({ steps: [] }, d, { id: "SO-26-9999" }), null);
});

test("the routes and the AI view", async () => {
  for (const [method, p, permission] of [["GET", "/api/noc/connection/places"], ["GET", "/api/noc/connection/designs"], ["POST", "/api/noc/connection/design", "view.operations"], ["GET", "/api/noc/connection/:id"], ["GET", "/api/noc/connection/:id/quote"], ["POST", "/api/noc/connection/:id/order", "missions.start"]]) {
    const r = route(method, p);
    assert.ok(r, `${method} ${p}`);
    if (permission) assert.equal(r.permission, permission);
  }
  assert.equal(route("GET", "/api/noc/connection/:id/quote").html, true);
  assert.equal(service.name, "connection");
  assert.throws(() => route("GET", "/api/noc/connection/:id").handler({ params: { id: "DS-26-0000" } }), (e) => e.status === 404);
  const places = route("GET", "/api/noc/connection/places").handler({ query: {} });
  assert.ok(places.places.length >= 40 && places.clients.length > 10);
  const cites = [];
  const ctx = { cite: (x) => (cites.push(x), `[${cites.length}]`), data: (t, n) => String(t).slice(0, n) };
  const v = await views.connection_design.run({ from: "CO-WB", to: "CO-MS", client: "Ooredoo" }, ctx);
  assert.ok(v.output.ref);
  assert.ok(v.visuals.some((x) => x.type === "map"));
  assert.ok(typeof views.connection_design.describe === "string");
  const missing = await views.connection_design.run({}, ctx);
  assert.ok(missing.output?.error || missing.error);
});
