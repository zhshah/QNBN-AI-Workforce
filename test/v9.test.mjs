// V9 unit tests: the 3D Digital Twin's street level and QNBN's records in Dynamics 365. The district's field (street
// cabinets, small cells, energy, the drone and the crews) follows the weather, the time and the network's state; the CRM
// opens QNBN's records in the QNBN Network Operations app by their QNBN IDs. Nothing here reaches Azure.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

for (const [key, value] of Object.entries({ ACS_ENDPOINT: "https://acs.example.invalid", VOICELIVE_ENDPOINT: "https://ai.example.invalid", EMBEDDING_ENDPOINT: "https://ai.example.invalid", SEARCH_ENDPOINT: "https://search.example.invalid", CHAT_DEPLOYMENT: "" })) process.env[key] ??= value;
const TMP = path.join(os.tmpdir(), `v9-${process.pid}`);
process.env.QNBN_FILE = `${TMP}-qnbn.json`;
process.env.BTWIN_FILE = `${TMP}-btwin.json`;
after(() => Promise.all([rm(process.env.QNBN_FILE, { force: true }), rm(process.env.BTWIN_FILE, { force: true })]));

const { fieldView, sunAt, CABINETS, CELLS } = await import("../server/btwin-field.js");
const { businessTwin, TRUNKS } = await import("../server/business-twin.js");
const { config } = await import("../server/config.js");
const { qnbnDynamics, D365_KINDS } = await import("../server/qnbn-dynamics.js");

// Noon and late evening in Doha (UTC+3) on an October day.
const NOON = Date.UTC(2026, 9, 29, 9, 0);
const NIGHT = Date.UTC(2026, 9, 29, 20, 30);
const trunks = TRUNKS.map((t) => ({ ...t, status: "ok", lengthKm: 2.4, das: 12, lossDbPerKm: 0.21 }));
const ctx = (over = {}) => ({
  now: NOON,
  weather: { temperatureC: 33, humidity: 50, phrase: "Sunny", source: "azure-maps" },
  plant: { mainsOn: true, gens: "standby", batteryPct: 100, outage: null },
  energy: { totalKw: 220, itKw: 160, todayKwh: 1800, costTodayQar: 234, co2TodayKg: 792 },
  history: [],
  segments: Object.fromEntries(trunks.map((t) => [t.id, { status: "ok" }])),
  trunks,
  closures: [],
  incidents: [],
  permits: [],
  people: [],
  buildings: [],
  deccLoad: () => 0.8,
  ...over,
});

test("The sun over Doha: none at night, close to full at noon", () => {
  assert.equal(sunAt(Date.UTC(2026, 9, 29, 21, 0)), 0);
  assert.equal(sunAt(NIGHT), 0);
  assert.ok(sunAt(NOON) > 0.9);
});

test("The district's field: every cabinet and small cell, the energy and the sensors, the same at the same moment", () => {
  const f = fieldView(ctx());
  assert.equal(f.cabinets.length, CABINETS.length);
  assert.equal(f.cells.length, CELLS.length);
  for (const c of f.cabinets) {
    assert.ok(c.tempC > 30 && c.tempC < 60, `${c.id} ${c.tempC} °C`);
    assert.equal(c.history.tempC.length, 31);
    assert.ok(c.portsUsed <= c.ports);
  }
  assert.equal(f.sensors.total, f.sensors.byType.reduce((a, x) => a + x.count, 0));
  assert.deepEqual(fieldView(ctx()), f, "repeatable");
});

test("Energy balance on mains: the grid gives what the site and the vans need beyond the sun", () => {
  const e = fieldView(ctx()).energy;
  assert.ok(e.solarKw > 0, "the sun is up");
  assert.ok(Math.abs(e.gridKw - (e.siteKw + e.ev.kw - e.solarKw)) < 0.3, `${e.gridKw} vs ${e.siteKw} + ${e.ev.kw} - ${e.solarKw}`);
  assert.ok(e.flows.some((x) => x.id === "grid-exchange") && e.flows.some((x) => x.id === "roof-exchange"));
  const night = fieldView(ctx({ now: NIGHT })).energy;
  assert.equal(night.solarKw, 0);
  assert.ok(night.ev.charging >= night.ev.atDepot * 0.5 || night.ev.charging === 4, "vans charge overnight");
});

test("Mains lost with the generator running: no grid, the generators carry the site", () => {
  const e = fieldView(ctx({ plant: { mainsOn: false, gens: "running", batteryPct: 96, outage: null } })).energy;
  assert.equal(e.gridKw, 0);
  assert.equal(e.substation.state, "down");
  assert.ok(e.generatorKw > 0);
  assert.ok(e.flows.some((x) => x.id === "gens-exchange"));
});

test("A cut backhaul takes a small cell off the air; the DECC's cells move to their other feed", () => {
  const segments = { ...ctx().segments, "WB-KAT-01": { status: "cut" }, "MS-DECC-01": { status: "cut" } };
  const cells = fieldView(ctx({ segments })).cells;
  const street = cells.find((c) => c.backhaul === "WB-KAT-01");
  assert.equal(street.state, "down");
  assert.equal(street.users, 0);
  const decc = cells.find((c) => c.backhaul === "MS-DECC-01");
  assert.equal(decc.state, "diverse");
  assert.ok(decc.users > 0);
});

test("The AI on the sensors: the Corniche cabinet's failing seal by midday, with a job for the agents", () => {
  const f = fieldView(ctx());
  const seal = f.insights.find((i) => i.id === "AI-FDH-WB-05-SEAL");
  assert.ok(seal, "the seal insight is raised");
  assert.equal(seal.asset.id, "FDH-WB-05");
  assert.match(seal.nba.request, /FDH-WB-05/);
  assert.ok(f.insights.some((i) => i.id === "AI-MWC-FRONTHAUL"), "MWC Doha's crowds load the DECC's cells");
});

test("The patrol drone flies a district trunk by day and docks at night", () => {
  const day = fieldView(ctx()).drone;
  assert.equal(day.state, "patrol");
  assert.ok(TRUNKS.some((t) => t.id === day.route));
  assert.equal(fieldView(ctx({ now: NIGHT })).drone.state, "docked");
  const cut = fieldView(ctx({ incidents: [{ kind: "cut", target: "WB-MS-01", km: 1.2 }] })).drone;
  assert.equal(cut.state, "survey");
  assert.equal(cut.route, "WB-MS-01");
});

test("The business twin's view carries the field, its sensors counted once", async () => {
  await businessTwin.load();
  const v = businessTwin.view();
  assert.ok(v.field, "the field is in the view");
  assert.equal(v.exchange.sensors, v.field.sensors.total);
  assert.equal(v.field.cabinets.length, CABINETS.length);
  for (const c of v.field.crews) assert.ok(["repair", "works", "install", "survey"].includes(c.kind) && c.statusText);
});

test("Dynamics 365: QNBN's app and lists, and a record opened by its QNBN ID", async () => {
  const saved = config.dynamics.service;
  const read = qnbnDynamics.read;
  try {
    config.dynamics.service = "https://qnbn.crm4.dynamics.com";
    const plain = qnbnDynamics.links();
    assert.equal(plain.app, "https://qnbn.crm4.dynamics.com/main.aspx");
    assert.equal(plain.org.host, "qnbn.crm4.dynamics.com");
    const links = qnbnDynamics.links({ id: "APP-1", name: "QNBN Network Operations", views: { "QNBN · Clients": "VIEW-1" } });
    assert.equal(links.app, "https://qnbn.crm4.dynamics.com/main.aspx?appid=APP-1");
    assert.match(links.lists.clients, /appid=APP-1&pagetype=entitylist&etn=account&viewid=VIEW-1/);
    assert.match(links.lists.services, /etn=qnbn_fibreservice$/);
    const asked = [];
    qnbnDynamics.read = async (p) => {
      asked.push(p);
      if (p.startsWith("appmodules")) return { value: [{ appmoduleid: "APP-1", name: "QNBN Network Operations" }] };
      if (p.startsWith("savedqueries")) return { value: [] };
      if (p.startsWith("accounts")) return { value: [{ accountid: "11111111-2222-3333-4444-555555555555" }] };
      return { value: [] };
    };
    const url = await qnbnDynamics.recordUrl("client", "ACC-QIIB");
    assert.equal(url, "https://qnbn.crm4.dynamics.com/main.aspx?appid=APP-1&pagetype=entityrecord&etn=account&id=11111111-2222-3333-4444-555555555555");
    assert.ok(asked.some((p) => p.includes("qnbn_clientid eq 'ACC-QIIB'")));
    assert.equal(await qnbnDynamics.recordUrl("order", "SO-26-4999"), null, "not in Dynamics 365");
    assert.equal(await qnbnDynamics.recordUrl("client", "ACC' or 1 eq 1"), null, "IDs are checked before any query");
    assert.equal(await qnbnDynamics.recordUrl("constructor", "ACC-QIIB"), null);
    assert.equal(qnbnDynamics.listOf("dispute"), "billing");
    assert.ok(D365_KINDS.includes("ticket") && D365_KINDS.includes("work"));
  } finally {
    config.dynamics.service = saved;
    qnbnDynamics.read = read;
  }
});
