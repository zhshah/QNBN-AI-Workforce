// The order journey and programmes (server/noc/order-journey.js, orders-routes.js, orders-views.js, programmes.js,
// programmes-routes.js): the R5 supply clock in QNBN's working days (Sunday to Thursday), the free days owed for late
// supply, the journey of a fixture order (gates, blockers, prediction, next owner), chasing a blocker through an injected
// messenger (no A2A, no email), moving an order on, and programmes that come out the same every time. The network twin
// is a fixture where it matters and is never simulated or reset; nothing reaches Azure or the AI model; state files go to
// a scratch folder next to this file.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

for (const [key, value] of Object.entries({ ACS_ENDPOINT: "https://acs.example.invalid", VOICELIVE_ENDPOINT: "https://ai.example.invalid", EMBEDDING_ENDPOINT: "https://ai.example.invalid", SEARCH_ENDPOINT: "https://search.example.invalid", CHAT_DEPLOYMENT: "" })) process.env[key] ??= value;
process.env.CHAT_DEPLOYMENT = "";
const SCRATCH = path.join(import.meta.dirname, `.noc-orders-${process.pid}`);
fs.mkdirSync(SCRATCH, { recursive: true });
process.env.NOC_DATA_DIR = SCRATCH;
process.env.QNBN_FILE = path.join(SCRATCH, "qnbn.json");
const cleanUp = () => fs.rmSync(SCRATCH, { recursive: true, force: true });
process.on("exit", cleanUp);
after(cleanUp);

const { NETWORK } = await import("../server/network-twin.js");
const { addWorkingDays, DAY, dohaMidnight, H, supplyCompensationDays } = await import("../server/qnbn-data.js");
const { qnbn } = await import("../server/qnbn.js");
const J = await import("../server/noc/order-journey.js");
const P = await import("../server/noc/programmes.js");
const { twinSnapshot } = await import("../server/noc/connection.js");
const { routes: orderRoutes, service } = await import("../server/noc/orders-routes.js");
const { routes: programmeRoutes } = await import("../server/noc/programmes-routes.js");
const { views } = await import("../server/noc/orders-views.js");
const { nocFile } = await import("../server/noc/files.js");
await qnbn.load();
await J.orderJourney.load();

const SUN = dohaMidnight("2026-11-01") + 8 * H; // Sunday 1 November 2026, 08:00 in Doha
const fixtureTwin = () => twinSnapshot({ states: () => ({ segments: Object.fromEntries(NETWORK.segments.map((s) => [s.id, { lit: Math.round(s.fibres * 0.5), status: "ok", faultKm: null, lossDbPerKm: 0.21 }])) }) });
const STAGES = [
  ["Received", SUN],
  ["Feasibility", SUN + 2 * H],
  ["Quoted", SUN + 4 * H],
  ["Approved", addWorkingDays(SUN, 1)],
  ["Survey", addWorkingDays(SUN, 2)],
  ["Splicing", addWorkingDays(SUN, 3)],
];
/** A ready-for-service order West Bay CO → Msheireb CO, at Splicing, ordered on a Sunday. */
const fixture = (over = {}) => ({
  id: "SO-26-9001",
  title: "Ooredoo: 1 × End to End Point to Point, West Bay CO ↔ Msheireb CO",
  client: "ACC-OOREDOO",
  product: "P2P-2",
  connections: 1,
  aEnd: "CO-WB",
  bEnd: "CO-MS",
  status: "open",
  stage: "Splicing",
  rfsBuilding: true,
  atRisk: false,
  orderedAt: SUN,
  committedAt: addWorkingDays(SUN, 10),
  mrc: 8500,
  nrc: 2290,
  stages: STAGES.map(([stage, at]) => ({ stage, at })),
  ...over,
});
const route = (list, method, p) => list.find((r) => r.method === method && r.path === p);

test("the R5 clock counts QNBN's working days, Sunday to Thursday", () => {
  const o = fixture();
  assert.equal(o.committedAt, SUN + 14 * DAY);
  const c = J.supplyClock(o, SUN + 7 * DAY);
  assert.equal(c.regime, "R5");
  assert.equal(c.label, "R5 · 10 working days");
  assert.equal(c.targetDays, 10);
  assert.equal(c.elapsedDays, 5);
  assert.equal(c.leftDays, 5);
  assert.equal(c.lateDays, 0);
  assert.equal(c.share, 0.5);
  // Thursday 08:00 to Sunday 08:00 is one working day: Friday and Saturday do not count.
  const thu = SUN + 4 * DAY;
  assert.equal(J.supplyClock(fixture({ orderedAt: thu, committedAt: addWorkingDays(thu, 10) }), thu + 3 * DAY).elapsedDays, 1);
  // Two working days after the committed date (Monday and Tuesday): two days late.
  const late = J.supplyClock(o, addWorkingDays(o.committedAt, 2));
  assert.equal(late.lateDays, 2);
  assert.equal(late.elapsedDays, 12);
  // A building that is not ready runs to its committed date instead.
  const project = J.supplyClock(fixture({ rfsBuilding: false, stage: "Permits", committedAt: addWorkingDays(SUN, 30) }), SUN + 7 * DAY);
  assert.equal(project.regime, "committed");
  assert.equal(project.targetDays, 30);
  assert.equal(project.leftDays, 25);
});

test("late supply earns 5 to 30 free days, by working days late", () => {
  assert.deepEqual([0, 1, 2, 3, 4, 5, 6, 12].map(supplyCompensationDays), [0, 5, 10, 15, 20, 25, 30, 30]);
  // At the acceptance test two working days after the committed date, with the client's room not ready.
  const o = fixture({ stage: "OTDR acceptance", stages: [...STAGES.map(([stage, at]) => ({ stage, at })), { stage: "OTDR acceptance", at: addWorkingDays(SUN, 9) }] });
  const now = addWorkingDays(o.committedAt, 2) + 2 * H;
  const j = J.journeyOf(o, { now });
  assert.equal(j.risk, "late");
  assert.ok(j.lateDays >= 2);
  assert.equal(j.freeDaysOwed, supplyCompensationDays(j.lateDays));
  assert.ok(j.freeDaysOwed >= 10);
  assert.equal(j.freeDaysValueQar, Math.round((8500 / 30) * j.freeDaysOwed));
  assert.match(j.riskText, /late/);
  assert.equal(j.gate, "otdr");
  const ready = j.blockers.find((b) => b.key === "ready");
  assert.ok(ready);
  assert.equal(ready.party.kind, "client");
  assert.equal(ready.chaser.name, "Reem");
  assert.equal(j.nextOwner.kind, "client");
  // A chase the client answered takes a working day off what the blocker costs.
  const chased = J.journeyOf(o, { now, chases: [{ id: "CH-TEST01", orderId: o.id, blocker: "ready", status: "answered", at: new Date(now - H).toISOString(), by: "Test", to: "Ooredoo", reply: "The room is ready on Wednesday" }] });
  const after = chased.blockers.find((b) => b.key === "ready");
  assert.equal(after.delayDays, Math.max(0, ready.delayDays - 1));
  assert.equal(after.chased.status, "answered");
  assert.ok(chased.timeline.some((t) => t.kind === "chase"));
});

test("the journey of a fixture order: gates, prediction, next owner and timeline", () => {
  const o = fixture();
  const now = addWorkingDays(SUN, 3) + 4 * H;
  const j = J.journeyOf(o, { now });
  assert.deepEqual(j.flow, ["Received", "Feasibility", "Quoted", "Approved", "Survey", "Splicing", "OTDR acceptance", "Handover"]);
  assert.deepEqual(j.gates.map((g) => g.key), ["feasibility", "survey", "permits", "civil", "cabling", "splicing", "otdr", "handover", "billing"]);
  const gate = Object.fromEntries(j.gates.map((g) => [g.key, g]));
  assert.equal(gate.feasibility.status, "done");
  assert.equal(gate.survey.status, "done");
  assert.equal(gate.permits.status, "skipped");
  assert.equal(gate.civil.status, "skipped");
  assert.ok(["current", "blocked"].includes(gate.splicing.status));
  assert.equal(gate.otdr.status, "pending");
  assert.equal(gate.billing.status, "pending");
  assert.ok(gate.feasibility.checklist.every((c) => c.done));
  assert.ok(gate.otdr.checklist.every((c) => !c.done));
  assert.equal(gate.splicing.owner.name, "Gulf FiberWorks");
  assert.equal(j.gate, "splicing");
  assert.equal(j.clock.regime, "R5");
  assert.ok(Date.parse(j.predictedAt) > now);
  assert.ok(Date.parse(gate.otdr.predictedAt) <= Date.parse(gate.handover.predictedAt));
  if (j.blockers.length) assert.equal(j.risk, j.lateDays > 0 ? "late" : "at_risk");
  else assert.equal(j.risk, j.slackDays < 0.5 ? "at_risk" : "on_track");
  const times = j.timeline.map((t) => (typeof t.at === "number" ? t.at : Date.parse(t.at)));
  assert.deepEqual(times, [...times].sort((a, b) => a - b));
  assert.ok(j.timeline.some((t) => t.kind === "due") && j.timeline.some((t) => t.kind === "forecast"));
  assert.deepEqual(J.journeyOf(o, { now }), j);
  // A building that needs civil works goes through permits, where Ashghal's review is the blocker Basel chases over A2A.
  const build = fixture({ id: "SO-26-9002", rfsBuilding: false, stage: "Permits", committedAt: addWorkingDays(SUN, 30), stages: [...STAGES.slice(0, 5).map(([stage, at]) => ({ stage, at })), { stage: "Permits", at: addWorkingDays(SUN, 3) }] });
  const jb = J.journeyOf(build, { now });
  assert.equal(jb.gate, "permits");
  const permit = jb.blockers.find((b) => b.key === "permit");
  assert.ok(permit);
  const plan = J.chasePlan(jb, permit);
  assert.equal(plan.channel, "a2a");
  assert.equal(plan.partner, "ashghal-permits");
  assert.equal(plan.agent, "Basel");
  assert.ok(plan.text.includes(build.id));
  const room = J.chasePlan(J.journeyOf(fixture({ stage: "OTDR acceptance" }), { now: addWorkingDays(SUN, 12) }), { key: "ready", title: "Client not ready", party: { kind: "client", name: "Ooredoo", contact: null }, chaser: J.WHO.reem, channel: "email" });
  assert.equal(room.channel, "email");
  assert.equal(room.contact, J.WHO.noor.contact);
});

test("the board counts every open order once, the most urgent first", () => {
  const board = J.orderJourney.board();
  const k = board.kpis;
  assert.equal(k.open, board.orders.length);
  assert.equal(k.onTrack + k.atRisk + k.late, k.open);
  assert.equal(Object.values(k.byGate).reduce((s, n) => s + n, 0), k.open);
  const rank = { late: 0, at_risk: 1, on_track: 2 };
  for (let i = 1; i < board.orders.length; i++) assert.ok(rank[board.orders[i - 1].risk] <= rank[board.orders[i].risk]);
  assert.equal(k.freeDaysOwed, board.orders.reduce((s, o) => s + o.freeDaysOwed, 0));
  for (const o of board.orders) assert.equal(o.freeDaysOwed, supplyCompensationDays(o.lateDays));
  assert.equal(board.gates.length, J.GATES.length);
});

test("chasing a blocker: the right agent messages the right party, logged, and degrades when nobody answers", async () => {
  const board = J.orderJourney.board();
  const row = board.orders.find((o) => o.blockers.length);
  assert.ok(row, "an open order with a blocker");
  const sent = [];
  const out = await J.orderJourney.chase(row.id, { by: "Test Manager", send: async (plan) => (sent.push(plan), { status: "answered", reply: "Confirmed for Tuesday, ref T-1", ref: "X-1" }) });
  assert.equal(sent.length, 1);
  assert.equal(sent[0].orderId, row.id);
  assert.equal(out.chase.status, "answered");
  assert.equal(out.chase.by, "Test Manager");
  assert.equal(out.chase.agent, sent[0].agent);
  assert.match(out.chase.id, /^CH-[0-9A-F]{6}$/);
  assert.equal(J.orderJourney.chases()[0].id, out.chase.id);
  const b = out.journey.blockers.find((x) => x.key === out.chase.blocker);
  assert.equal(b.chased.status, "answered");
  assert.equal(b.chased.reply, "Confirmed for Tuesday, ref T-1");
  assert.ok(nocFile("order-journey").startsWith(SCRATCH));
  assert.ok(fs.existsSync(nocFile("order-journey")));
  const failed = await J.orderJourney.chase(row.id, { send: async () => Promise.reject(new Error("partner offline")) });
  assert.equal(failed.chase.status, "recorded");
  assert.match(failed.chase.detail, /partner offline/);
  const clear = board.orders.find((o) => !o.blockers.length);
  if (clear) await assert.rejects(J.orderJourney.chase(clear.id, { send: async () => ({ status: "sent" }) }), (e) => e.status === 409);
  await assert.rejects(J.orderJourney.chase("SO-99-0001", { send: async () => ({ status: "sent" }) }), (e) => e.status === 404);
});

test("advancing an order moves it to its next stage in QNBN's records", async () => {
  const board = J.orderJourney.board();
  const row = board.orders.find((o) => !["OTDR acceptance", "Handover"].includes(o.stage));
  const before = J.orderJourney.journey(row.id);
  const next = await J.orderJourney.advance(row.id, { by: "Test Manager" });
  assert.equal(next.stage, before.flow[before.stageIndex + 1]);
  assert.equal(qnbn.order(row.id).stage, next.stage);
  await assert.rejects(J.orderJourney.advance(row.id, { stage: "Nowhere" }), (e) => e.status === 400);
});

test("programmes come out the same every time, the densification plan with 12 real 5G sites", () => {
  const now = Date.parse("2026-11-22T06:00:00Z");
  const twin = fixtureTwin();
  const a = P.buildProgrammes({ now, state: twin, orders: [], services: [] });
  const b = P.buildProgrammes({ now, state: twin, orders: [], services: [] });
  assert.deepEqual(a, b);
  const p = a.find((x) => x.id === "PG-OOR-5G-DENS");
  assert.ok(p);
  assert.equal(p.sites.length, 12);
  assert.equal(p.sites.filter((s) => s.priority).length, 4);
  const cells = new Set(NETWORK.cells.map((c) => c.id));
  for (const s of p.sites) {
    assert.ok(cells.has(s.cell), s.cell);
    assert.ok(s.stage && Number.isFinite(Date.parse(s.eta)) && ["ready", "on_track", "at_risk", "late"].includes(s.status), s.id);
    if (s.net === "near-net") assert.ok(s.leadM > 0);
  }
  const k = p.kpis;
  assert.equal(k.ready + k.onTrack + k.atRisk + k.late, k.sites);
  assert.equal(k.onNet + k.nearNet, k.sites);
  assert.equal(k.newDuctM, p.sites.filter((s) => s.net === "near-net").reduce((s, x) => s + x.leadM, 0));
  assert.equal(p.map.points.length, 12);
  // With QNBN's records the real batch orders join it, and the cards have no site lists.
  const cards = P.programmes();
  assert.equal(cards.programmes[0].id, "PG-OOR-5G-DENS");
  assert.ok(cards.programmes.every((x) => !x.sites && x.siteCount >= 1));
  assert.equal(P.programme("pg-oor-5g-dens").sites.length, 12);
  assert.throws(() => P.programme("PG-NOPE"), (e) => e.status === 404);
});

test("the routes and the AI views", async () => {
  for (const [method, p, permission] of [["GET", "/api/noc/orders/journey"], ["GET", "/api/noc/orders/:orderId/journey"], ["POST", "/api/noc/orders/:orderId/chase", "messages.send"], ["POST", "/api/noc/orders/:orderId/advance", "missions.manage"]]) {
    const r = route(orderRoutes, method, p);
    assert.ok(r, `${method} ${p}`);
    if (permission) assert.equal(r.permission, permission);
  }
  assert.ok(route(programmeRoutes, "GET", "/api/noc/programmes") && route(programmeRoutes, "GET", "/api/noc/programmes/:id"));
  assert.equal(service.name, "orders");
  assert.throws(() => route(orderRoutes, "GET", "/api/noc/orders/:orderId/journey").handler({ params: { orderId: "nonsense" } }), (e) => e.status === 404);
  const cites = [];
  const ctx = { cite: (x) => (cites.push(x), `[${cites.length}]`), data: (t, n) => String(t).slice(0, n) };
  const id = J.orderJourney.board().orders[0].id;
  const one = await views.order_journey.run({ id }, ctx);
  assert.equal(one.output.id, id);
  assert.ok(one.output.ref && one.output.gates.length === J.GATES.length);
  const list = await views.order_journey.run({ status: "all" }, ctx);
  assert.equal(list.output.of, list.output.open);
  assert.ok(list.visuals.length >= 2);
  const progs = await views.programmes.run({ search: "densification" }, ctx);
  assert.equal(progs.output.id, "PG-OOR-5G-DENS");
  assert.ok(progs.visuals.some((v) => v.type === "map"));
  assert.ok((await views.order_journey.run({ id: "SO-99-0001" }, ctx)).error);
});
