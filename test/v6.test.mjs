// V6 unit tests: the 3D Digital Twin of the business (its plant physics, the MWC demand and the what-if sandbox),
// Foresight's forecasting model and its backtest, Azure Maps' offline fallbacks, the TM Forum Open APIs with their signed
// events, the Integration Hub, and the AI tools that read Foresight and rehearse on the twin. Nothing here reaches Azure
// or the model: the settings below only let the server modules load, and every file is a temporary one.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

for (const [key, value] of Object.entries({ ACS_ENDPOINT: "https://acs.example.invalid", VOICELIVE_ENDPOINT: "https://ai.example.invalid", EMBEDDING_ENDPOINT: "https://ai.example.invalid", SEARCH_ENDPOINT: "https://search.example.invalid", CHAT_DEPLOYMENT: "" })) process.env[key] ??= value;
const FILES = { QNBN_FILE: "qnbn", BTWIN_FILE: "btwin", FORESIGHT_FILE: "foresight", TMF_FILE: "tmf" };
for (const [key, name] of Object.entries(FILES)) process.env[key] = path.join(os.tmpdir(), `${name}-v6-${process.pid}.json`);
process.on("exit", () => {
  for (const key of Object.keys(FILES)) fs.rmSync(process.env[key], { force: true });
});

const { climate, estimateRoute, haversineKm } = await import("../server/maps-services.js");
const { calibrateStrikes, deccDemand, freshPlant, HALL, plantStep, showDayOf, strikeChance, businessTwin } = await import("../server/business-twin.js");
const { anomaliesOf, dailyForecast, foresight, smoothDaily } = await import("../server/foresight.js");
const { callbackProblem, privateAddress, publicLookup, tmf, TMF_APIS } = await import("../server/tmf.js");
const { access } = await import("../server/access.js");
const { industry } = await import("../server/industry.js");
const { qnbn } = await import("../server/qnbn.js");
const { runReadTool } = await import("../server/assistant.js");
const { integrationHub } = await import("../server/integration-hub.js");

// Access management is stubbed: a person has exactly the permissions given, and nothing is audited to a file.
const person = (permissions) => ({ kind: "signed-in", id: `test-${permissions.join("-")}`, name: "Test Person", upn: "test@example.invalid", user: null, permissions });
access.effective = (identity) => ({ roles: [], permissions: new Set(identity.permissions ?? []), all: false, approvalLimit: null });
access.check = (identity, permission) => (permission === null || identity.permissions?.includes(permission) ? { ok: true } : { ok: false, reason: "missing", message: `missing ${permission}` });
access.audit = () => null;

const telecom = async (fn) => {
  industry.active = () => industry.pack("telecom");
  try {
    return await fn();
  } finally {
    delete industry.active;
  }
};
await telecom(async () => {
  await qnbn.load();
  await businessTwin.load();
  await foresight.load();
  await tmf.load();
});
tmf.start();

const doha = (iso) => Date.parse(`${iso}+03:00`);

// ---------- Azure Maps: the offline fallbacks ----------

test("maps: Doha's climate is warm on a July afternoon and cool before a January dawn; a drive is about 1.35 times the straight line", () => {
  const july = climate(doha("2026-07-15T14:00:00"));
  const january = climate(doha("2026-01-15T05:00:00"));
  assert.equal(july.source, "climatology");
  assert.ok(july.temperatureC >= 36 && july.temperatureC <= 48, `July afternoon ${july.temperatureC} °C`);
  assert.ok(january.temperatureC >= 8 && january.temperatureC <= 20, `January dawn ${january.temperatureC} °C`);
  assert.ok(july.temperatureC - january.temperatureC > 15);
  const westBay = [25.323, 51.526];
  const alKhor = [25.68, 51.497];
  assert.equal(haversineKm(westBay, westBay), 0);
  const straight = haversineKm(westBay, alKhor);
  assert.ok(straight > 38 && straight < 42, `West Bay to Al Khor ${straight} km`);
  const r = estimateRoute(westBay, alKhor);
  assert.equal(r.source, "estimate");
  assert.ok(Math.abs(r.km - straight * 1.35) < 0.2);
  assert.ok(r.minutes >= 30 && r.minutes <= 60, `${r.minutes} minutes`);
});

// ---------- the twin's physics ----------

const run = (p, minutes, { outdoorC = 38, itKw = 170, at = 0 } = {}) => {
  let last = null;
  let peak = p.hallC;
  for (let s = 0; s < minutes; s++) {
    last = plantStep(p, { outdoorC, itKw }, 60, at + s * 60_000);
    peak = Math.max(peak, p.hallC);
  }
  return { ...last, peak };
};

test("plant: three cooling units hold the hall at its set point; one tripped with the standby blocked heats it until the equipment shuts down", () => {
  const normal = freshPlant();
  const step = run(normal, 120);
  assert.ok(normal.hallC > 21 && normal.hallC < 24, `normal hall ${normal.hallC} °C`);
  assert.ok(step.marginPct > 0, "spare cooling");
  const tripped = { ...freshPlant(), cracs: { "CRAC-1": "running", "CRAC-2": "failed", "CRAC-3": "running", "CRAC-4": "standby" }, standbyBlocked: true, manualRestart: true };
  const hot = run(tripped, 120, { outdoorC: 42 });
  assert.ok(hot.peak >= HALL.shutdownC, `tripped hall peaked at ${hot.peak} °C`);
  assert.equal(tripped.outage, "thermal", "the racks shut down to protect themselves");
  assert.equal(hot.itKw, 0, "no IT load once shut down");
});

test("plant: with mains and generators down the UPS carries the IT load only: no cooling, the batteries drain; a hand-started generator restores both", () => {
  const p = { ...freshPlant(), mainsOn: false, gens: "failed", genFail: true };
  const first = plantStep(p, { outdoorC: 38, itKw: 170 }, 60, 0);
  assert.equal(first.capacityKw, 0);
  assert.equal(first.onBattery, true);
  run(p, 20);
  assert.ok(p.batteryPct < 100, `battery ${p.batteryPct}%`);
  assert.ok(p.hallC > 23, "the hall warms without cooling");
  const rescued = { ...freshPlant(), mainsOn: false, gens: "standby", genAt: 5 * 60_000 };
  run(rescued, 30);
  assert.equal(rescued.gens, "running");
  assert.ok(rescued.fuelL < freshPlant().fuelL, "the generator burns diesel");
});

test("MWC demand: the show days peak in the afternoon well above a normal day; yesterday was the build-up", () => {
  const now = doha("2026-10-29T08:00:00");
  assert.equal(showDayOf(now, now), "day 1");
  assert.equal(showDayOf(now - 86_400_000, now), "build-up");
  assert.equal(showDayOf(now + 5 * 86_400_000, now), null);
  const peak = deccDemand(doha("2026-10-29T13:00:00"), now);
  const quiet = deccDemand(doha("2026-11-05T13:00:00"), now);
  assert.ok(peak > 100 && peak < 200, `show peak ${peak} Gbps`);
  assert.ok(quiet < 10, `normal day ${quiet} Gbps`);
});

test("dig risk: a permit's score maps to a strike chance; once calibrated, each band quotes its observed rate", () => {
  calibrateStrikes(null);
  assert.ok(strikeChance(0) < strikeChance(1));
  assert.ok(strikeChance(1) <= 0.4);
  calibrateStrikes([
    { lo: 0, hi: 0.33, rate: 0.17 },
    { lo: 0.33, hi: 0.5, rate: 0.24 },
    { lo: 0.5, hi: 1.01, rate: 0.13 },
  ]);
  assert.equal(strikeChance(0.4), 0.24);
  assert.equal(strikeChance(0.9), 0.13);
  calibrateStrikes(null);
});

// ---------- Foresight's model ----------

test("forecast: a steady weekly pattern is learned; a one-day spike neither bends the forecast nor escapes the anomalies", () => {
  const week = [3, 3, 3, 3, 3, 2, 2];
  const clean = Array.from({ length: 91 }, (_, i) => week[i % 7]);
  const spiked = clean.map((v, i) => (i === 80 ? 31 : v));
  const a = smoothDaily(clean, { horizon: 14 });
  const b = smoothDaily(spiked, { horizon: 14 });
  a.forecast.slice(0, 7).forEach((f, h) => assert.ok(Math.abs(f.value - week[(91 + h) % 7]) < 0.45, `day ${h}: ${f.value} vs ${week[(91 + h) % 7]}`));
  b.forecast.forEach((f, h) => assert.ok(Math.abs(f.value - a.forecast[h].value) < 0.35, "the spike is clipped"));
  const found = anomaliesOf(spiked, b.fitted);
  assert.ok(found.some((x) => x.i === 80 && x.z >= 3), "the spike is an anomaly");
});

test("forecast: sparse counts get a count band (never below zero, wider further out) and a fitted smoothing", () => {
  const sparse = Array.from({ length: 90 }, (_, i) => [0, 1, 0, 2, 0, 0, 1, 3, 0, 1][i % 10]);
  const f = smoothDaily(sparse, { horizon: 21 });
  assert.ok([0.05, 0.1, 0.2, 0.35, 0.5].includes(f.alpha));
  assert.ok(f.dispersion >= 1);
  for (const x of f.forecast) assert.ok(x.lo >= 0 && x.hi > x.value && x.value >= 0);
  // The same weekday two weeks further out: the same level, a wider band.
  assert.ok(f.forecast[14].hi - f.forecast[14].lo > f.forecast[0].hi - f.forecast[0].lo);
  const money = smoothDaily(Array.from({ length: 30 }, (_, i) => 100_000 + (i % 7) * 5_000), { horizon: 7, counts: false });
  assert.equal(money.dispersion, null, "not counts: a band from the residuals");
  assert.ok(money.forecast.every((x) => x.value > 90_000 && x.value < 140_000));
});

test("forecasts: each series is backtested week by week against the naive last-week forecast", async () => {
  await telecom(async () => {
    const f = await foresight.forecasts();
    assert.ok(f.series.length >= 3);
    for (const s of f.series) {
      assert.equal(s.backtest.weeks.length, 6);
      assert.ok(Number.isFinite(s.backtest.mapePct) && Number.isFinite(s.backtest.naivePct));
      assert.ok(s.backtest.bandCoveragePct >= 0 && s.backtest.bandCoveragePct <= 100);
      assert.match(s.method, /Exponential smoothing/);
    }
  });
});

test("foresight: the revenue at risk at renewal is the same figure in the predictions and in client health", async () => {
  await telecom(async () => {
    const p = await foresight.predictions();
    const h = await foresight.health();
    assert.equal(p.renewalRiskQar, h.summary.revenueAtRiskQar);
  });
});

// ---------- TM Forum Open APIs ----------

const reader = person(["view.operations"]);
const operator = person(["view.operations", "missions.start", "missions.manage", "integrations.manage"]);
const call = (method, p, { identity = operator, scope = "act", body = null, query = {} } = {}) => tmf.handle({ method, path: p, query, body, identity, scope, caller: { kind: "key", label: "Test OSS" }, origin: "https://qnbn.example" });

test("tmf: the directory lists the seven APIs; lists follow TMF630 (filters, fields, paging headers)", async () => {
  await telecom(async () => {
    const d = await call("GET", "/");
    assert.equal(d.status, 200);
    assert.deepEqual(
      d.body.apis.map((a) => a.id),
      TMF_APIS.map((a) => a.id),
    );
    const page = await call("GET", "/troubleTicket/v4/troubleTicket", { identity: reader, scope: "read", query: { limit: "2", fields: "name" } });
    assert.equal(page.status, 200);
    assert.equal(page.headers["X-Result-Count"], "2");
    assert.ok(Number(page.headers["X-Total-Count"]) >= 2);
    for (const t of page.body) assert.deepEqual(Object.keys(t).sort(), ["@type", "href", "id", "name"]);
    const qiib = await call("GET", "/serviceInventory/v4/service", { identity: reader, scope: "read", query: { "relatedParty.id": "ACC-QIIB", limit: "50" } });
    assert.ok(qiib.body.length > 0);
    assert.ok(qiib.body.every((s) => s.relatedParty.some((r) => r.id === "ACC-QIIB")));
    const cable = await call("GET", "/resourceInventoryManagement/v4/resource/WB-MS-01", { identity: reader, scope: "read" });
    assert.equal(cable.body.category, "Fibre cable");
    assert.equal((await call("GET", "/nope/v4/thing")).status, 404);
    assert.equal((await call("PATCH", "/productOrderingManagement/v4/productOrder/SO-1")).status, 405);
  });
});

test("tmf: a read-only key cannot change anything; changes need the person's permission too", async () => {
  await telecom(async () => {
    const order = { relatedParty: [{ id: "ACC-QIIB", role: "customer" }], productOrderItem: [{ quantity: 1, productOffering: { id: "P2P-2" }, product: { place: [{ id: "CO-WB", role: "A-end" }, { id: "DECC", role: "B-end" }] } }] };
    const readOnly = await call("POST", "/productOrderingManagement/v4/productOrder", { scope: "read", body: order });
    assert.equal(readOnly.status, 403);
    assert.match(readOnly.body.message, /may only read/);
    const noRole = await call("POST", "/productOrderingManagement/v4/productOrder", { identity: reader, body: order });
    assert.equal(noRole.status, 403);
    const qualified = await call("POST", "/serviceQualificationManagement/v4/checkServiceQualification", { identity: reader, scope: "read", body: { serviceQualificationItem: [{ service: { serviceSpecification: { id: "P2P-2" }, place: [{ id: "CO-WB" }, { id: "DECC" }] } }] } });
    assert.equal(qualified.status, 201, "a qualification only reads");
    assert.equal(qualified.body.qualificationResult, "qualified");
  });
});

test("tmf: an order placed through TMF622 is a QNBN order, and its event reaches the listener signed", async () => {
  await telecom(async () => {
    const r = await call("POST", "/productOrderingManagement/v4/productOrder", { body: { description: "Test link", relatedParty: [{ id: "ACC-QIIB", role: "customer" }], productOrderItem: [{ quantity: 2, productOffering: { id: "P2P-2" }, product: { place: [{ id: "CO-WB", role: "A-end" }, { id: "DECC", role: "B-end" }] } }] } });
    assert.equal(r.status, 201);
    assert.match(r.headers.Location, /\/tmf-api\/productOrderingManagement\/v4\/productOrder\/SO-/);
    assert.equal(r.body.productOrderItem[0].quantity, 2);
    assert.ok(qnbn.order(r.body.id), "the order is in QNBN's records");
    await new Promise((resolve) => setTimeout(resolve, 50));
    const receipt = tmf.view().receipts.find((x) => x.title?.startsWith(r.body.id));
    assert.ok(receipt, "the sandbox listener received the event");
    assert.equal(receipt.eventType, "ProductOrderCreateEvent");
    assert.equal(receipt.verified, true);
  });
});

test("tmf: hub listeners are https and public only; the sandbox registers once and is removed with DELETE", async () => {
  assert.match(await callbackProblem("http://example.com/hook"), /https/);
  assert.match(await callbackProblem("https://127.0.0.1/hook"), /public/);
  assert.match(await callbackProblem("https://169.254.169.254/latest"), /public/);
  assert.match(await callbackProblem("https://[::1]/hook"), /public/);
  assert.match(await callbackProblem("https://localhost/hook"), /public/);
  assert.match(await callbackProblem("https://intranet/hook"), /public/);
  assert.match(await callbackProblem("https://user:secret@93.184.216.34/hook"), /user name or password/);
  assert.match(await callbackProblem("https://93.184.216.34:9000/hook"), /port/);
  assert.equal(await callbackProblem("https://93.184.216.34/hook"), null);
  // IPv4 inside IPv6 (mapped, NAT64, 6to4) is judged by the IPv4 address it carries.
  for (const host of ["[::ffff:127.0.0.1]", "[::ffff:169.254.169.254]:8443", "[::ffff:a9fe:a9fe]", "[64:ff9b::a00:1]", "[2002:c0a8:0101::1]", "[::127.0.0.1]", "[fd00::1]", "[fe80::1]"]) assert.match(await callbackProblem(`https://${host}/x`), /public/, host);
  assert.equal(await callbackProblem("https://[::ffff:93.184.216.34]/x"), null);
  assert.equal(await callbackProblem("https://[2606:2800:220:1:248:1893:25c8:1946]/x"), null);
  for (const a of ["10.1.2.3", "192.0.2.10", "198.51.100.7", "203.0.113.9", "::ffff:7f00:1", "::", "not-an-ip"]) assert.equal(privateAddress(a), true, a);
  assert.equal(privateAddress("8.8.8.8"), false);
  // A delivery connects only to the addresses it checked: a name that resolves to a private address is refused.
  const refused = await new Promise((resolve) => publicLookup("localhost", {}, (error) => resolve(error)));
  assert.equal(refused?.code, "EPRIVATEADDRESS");
  await telecom(async () => {
    const body = { callback: "urn:al-thuraya:sandbox-listener", query: "eventType=TroubleTicketCreateEvent" };
    const first = await call("POST", "/troubleTicket/v4/hub", { body });
    assert.equal(first.status, 201);
    assert.ok(first.body.secret, "the secret is given once");
    const again = await call("POST", "/troubleTicket/v4/hub", { body });
    assert.equal(again.status, 200);
    assert.equal(again.body.secret, undefined);
    assert.equal((await call("DELETE", `/troubleTicket/v4/hub/${first.body.id}`)).status, 204);
    assert.equal((await call("POST", "/troubleTicket/v4/hub", { identity: reader, body })).status, 403);
  });
});

test("tmf: outside the Telecommunications edition the APIs say so", async () => {
  industry.active = () => industry.pack("hospitality");
  try {
    assert.equal((await call("GET", "/troubleTicket/v4/troubleTicket")).status, 409);
  } finally {
    delete industry.active;
  }
});

test("tmf: an alarm keeps the severity and the fields its NMS declared, in the response and in the event", async () => {
  await telecom(async () => {
    let emitted = null;
    const { networkAlarms } = await import("../server/network-alarms.js");
    const listen = (a) => (emitted = a);
    networkAlarms.on("alarm", listen);
    try {
      const r = await call("POST", "/alarmManagement/v4/alarm", { body: { perceivedSeverity: "minor", specificProblem: "Major counter deviation on port 1/1/9", probableCause: "thresholdCrossed", externalAlarmId: "NMS-123", alarmType: "qualityOfServiceAlarm", alarmedObject: { id: "CO-LUS" }, sourceSystemId: "Nokia NSP" } });
      assert.equal(r.status, 201);
      assert.equal(r.body.perceivedSeverity, "minor", "not the word 'Major' in its text");
      assert.equal(r.body.externalAlarmId, "NMS-123");
      assert.equal(r.body.alarmType, "qualityOfServiceAlarm");
      assert.equal(r.body.probableCause, "thresholdCrossed");
      assert.equal(r.body.specificProblem, "Major counter deviation on port 1/1/9");
      assert.equal(emitted.severity, "minor");
      assert.equal(emitted.meta.externalAlarmId, "NMS-123", "the event is built with the NMS's fields");
    } finally {
      networkAlarms.off("alarm", listen);
    }
  });
});

test("tmf: inherited names are no product, client, ticket or order", async () => {
  await telecom(async () => {
    for (const p of ["/productCatalogManagement/v4/productOffering/constructor", "/troubleTicket/v4/troubleTicket/constructor", "/productOrderingManagement/v4/productOrder/__proto__", "/serviceInventory/v4/service/toString"]) assert.equal((await call("GET", p)).status, 404, p);
    assert.equal((await call("PATCH", "/troubleTicket/v4/troubleTicket/constructor", { body: { status: "resolved" } })).status, 404);
    const order = (party, product) => ({ relatedParty: [{ id: party, role: "customer" }], productOrderItem: [{ productOffering: { id: product }, product: { place: [{ id: "CO-WB", role: "A-end" }, { id: "DECC", role: "B-end" }] } }] });
    assert.equal((await call("POST", "/productOrderingManagement/v4/productOrder", { body: order("ACC-QIIB", "constructor") })).status, 400);
    assert.equal((await call("POST", "/productOrderingManagement/v4/productOrder", { body: order("constructor", "P2P-2") })).status, 400);
    assert.equal((await call("POST", "/productOrderingManagement/v4/productOrder", { body: order("QIIB", "P2P-2") })).status, 201, "a client's exact short name");
    const q = await call("POST", "/serviceQualificationManagement/v4/checkServiceQualification", { body: { serviceQualificationItem: [{ service: { serviceSpecification: { id: "__proto__" }, place: [{ id: "CO-WB" }, { id: "DECC" }] } }] } });
    assert.equal(q.body.serviceQualificationItem[0].eligibilityUnavailabilityReason[0].code, "unknownProduct");
    assert.equal(qnbn.feasibility({ from: "constructor", to: "DECC" }).error?.startsWith("Unknown place"), true);
  });
});

test("tmf: malformed requests are told what is wrong (400), never a server error", async () => {
  await telecom(async () => {
    assert.equal((await call("GET", "/troubleTicket/v4/troubleTicket/%E0%A4%A")).status, 400);
    assert.equal((await call("POST", "/troubleTicket/v4/troubleTicket", { body: null })).status, 400);
    assert.equal((await call("POST", "/troubleTicket/v4/troubleTicket", { body: { name: { x: 1 }, relatedEntity: [null, "x"] } })).status, 400);
    assert.equal((await call("POST", "/productOrderingManagement/v4/productOrder", { body: { relatedParty: [null] } })).status, 400);
    assert.equal((await call("POST", "/productOrderingManagement/v4/productOrder", { body: { relatedParty: [{ id: "ACC-QIIB" }], productOrderItem: [null] } })).status, 400);
    assert.equal((await call("POST", "/alarmManagement/v4/alarm", { body: [] })).status, 400);
    assert.equal((await call("POST", "/troubleTicket/v4/hub", { body: { callback: { url: "https://x" } } })).status, 400);
    const q = await call("POST", "/serviceQualificationManagement/v4/checkServiceQualification", { body: { serviceQualificationItem: [null, { service: { serviceCharacteristic: "two", place: [null, { id: "CO-WB" }, { id: "DECC" }] } }] } });
    assert.equal(q.status, 201);
    assert.equal(q.body.serviceQualificationItem[0].qualificationResult, "unqualified");
    assert.equal(q.body.serviceQualificationItem[1].qualificationResult, "qualified");
    await assert.rejects(tmf.tryCall(operator, { method: "GET", path: "//[" }), (e) => e.status === 400);
    await assert.rejects(tmf.tryCall(operator, { method: "GET", path: "/tmf-api//evil.example/x" }), (e) => e.status === 400);
  });
});

test("forecast: the change compares windows of the same length, and a rate's week is its average", () => {
  const flat = Array.from({ length: 30 }, () => 80);
  const short = dailyForecast({ id: "occupancy", label: "Occupancy", unit: "%", first: 20_000, counts: flat, horizon: 21, count: false, average: true });
  assert.equal(short.changePct, 0, "three weeks ahead against the last three");
  assert.equal(short.changeWeeks, 3);
  assert.equal(short.last7, 80, "an average, not 560");
  assert.equal(short.aggregate, "mean");
  const counts = dailyForecast({ id: "tickets", label: "Tickets", unit: "tickets", first: 20_000, counts: Array.from({ length: 90 }, () => 3), horizon: 30 });
  assert.equal(counts.last7, 21);
  assert.equal(counts.changeWeeks, 4);
});

// ---------- the AI tools and the Integration Hub ----------

const newRun = () => ({ deadline: Date.now() + 30_000, steps: [], sources: [], outputs: [], visuals: new Map(), visualList: [], placeVisuals: true, emit: () => {} });
const tool = (name, args = {}) => ({ id: name, function: { name, arguments: JSON.stringify(args) } });

test("ai tools: foresight answers with its tiles, the money at stake and the next 72 hours, each fact cited", async () => {
  await telecom(async () => {
    const r = newRun();
    const out = JSON.parse(await runReadTool(tool("foresight"), r));
    assert.ok(out.predictions.length > 0);
    assert.ok(out.predictions.every((p) => Number.isInteger(p.ref)));
    const types = r.visualList.map((v) => v.visual.type);
    assert.ok(types.includes("kpis") && types.includes("bar"), types.join(","));
    const forecast = newRun();
    await runReadTool(tool("foresight", { focus: "forecasts" }), forecast);
    const lines = forecast.visualList.filter((v) => v.visual.type === "line");
    assert.ok(lines.length >= 2);
    assert.ok(lines.every((v) => v.visual.rows.length <= 60));
  });
});

test("ai tools: twin_simulate rehearses on the twin, compares every option and recommends one; nothing real changes", async () => {
  await telecom(async () => {
    const before = businessTwin.view().exchange.cracs.map((c) => c.state).join(",");
    const r = newRun();
    const out = JSON.parse(await runReadTool(tool("twin_simulate", { scenario: "cooling" }), r));
    assert.ok(out.options.length >= 2);
    assert.equal(out.options.filter((o) => o.recommended).length, 1);
    assert.ok(out.ifNobodyActs.totalQar > 0);
    const types = r.visualList.map((v) => v.visual.type);
    assert.ok(types.includes("kpis") && types.includes("bar") && types.includes("line"), types.join(","));
    assert.equal(businessTwin.view().exchange.cracs.map((c) => c.state).join(","), before, "the live plant is untouched");
  });
});

test("ai tools: twin_simulate on a site the twin does not model says so as an answer, not a failed read; targets match in any case", async () => {
  await telecom(async () => {
    // Asked to rehearse Al Rayyan's power loss: the twin models West Bay only (production, “power · CO-RY”).
    const r = newRun();
    const out = JSON.parse(await runReadTool(tool("twin_simulate", { scenario: "power", target: "CO-RY" }), r));
    const [step] = r.steps;
    assert.equal(step.status, "done", "not shown as a system that could not be read");
    assert.equal(step.error, null);
    assert.equal(step.kind, "btwin");
    assert.match(step.label, /No twin for CO-RY/);
    assert.equal(out.modelled, false);
    assert.equal(out.rehearsedFor, "CO-WB");
    assert.match(out.note, /network_status and facility_status/);
    assert.equal(r.visualList.length, 0, "no figures for a site that was not rehearsed");
    // A unit of West Bay's hall in other letters is that unit, rehearsed as usual.
    const lower = newRun();
    const crac = JSON.parse(await runReadTool(tool("twin_simulate", { scenario: "cooling", target: "crac-1" }), lower));
    assert.equal(lower.steps[0].status, "done");
    assert.equal(lower.steps[0].label, "Rehearsed it on the 3D Digital Twin");
    assert.ok(crac.options.length >= 2);
    assert.match(lower.steps[0].args, /CRAC-1/);
  });
});

test("integration hub: the Microsoft Cloud underneath, and the doors with the TM Forum APIs in Telecommunications", async () => {
  await telecom(async () => {
    const h = integrationHub();
    assert.equal(h.totals.systems, h.systems.length);
    const ids = new Set(h.systems.map((s) => s.id));
    for (const id of ["openai", "d365", "fabric", "sql", "search"]) assert.ok(ids.has(id), id);
    assert.deepEqual(
      h.doors.map((d) => d.id),
      ["mcp", "a2a", "tmf", "webhooks"],
    );
    assert.equal(h.tmf.apis.length, 7);
    assert.ok(h.standards.tmf.apis === 7);
  });
  const hotel = integrationHub();
  assert.equal(hotel.tmf.enabled, false);
  assert.ok(!hotel.doors.some((d) => d.id === "tmf"));
});
