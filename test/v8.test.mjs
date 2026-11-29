// V8 unit tests: the Telecommunications home page's live tiles. Without Microsoft Fabric, QNBN's own records stand in for
// the 30-day and 24-hour history with the same shape the Fabric queries return; without Dynamics 365, the CRM tile says
// so instead of failing. Nothing here reaches Azure: every check is in memory.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

for (const [key, value] of Object.entries({ ACS_ENDPOINT: "https://acs.example.invalid", VOICELIVE_ENDPOINT: "https://ai.example.invalid", EMBEDDING_ENDPOINT: "https://ai.example.invalid", SEARCH_ENDPOINT: "https://search.example.invalid", CHAT_DEPLOYMENT: "" })) process.env[key] ??= value;
const QNBN_FILE = path.join(os.tmpdir(), `qnbn-v8-${process.pid}.json`);
process.env.QNBN_FILE = QNBN_FILE;
after(() => rm(QNBN_FILE, { force: true }));

const { qnbn } = await import("../server/qnbn.js");
const { dohaDay } = await import("../server/qnbn-data.js");
const { networkHistory, NETWORK_DAYS_KQL, NETWORK_HOURS_KQL } = await import("../server/executive-network.js");
const { networkCrm } = await import("../server/network-crm.js");

const HOUR = 3_600_000;

test("QNBN's daily history: 30 Doha days ending yesterday, each day's faults split by priority", () => {
  const days = qnbn.daily({ days: 30 });
  assert.equal(days.length, 30);
  assert.equal(days.at(-1).date, dohaDay(Date.now() - 24 * HOUR));
  for (let i = 1; i < days.length; i++) assert.ok(days[i].date > days[i - 1].date, "one row per date, in order");
  for (const d of days) {
    assert.equal(d.faults, d.p1 + d.p2 + d.p3 + d.p4);
    assert.ok(d.availabilityPct >= 0 && d.availabilityPct <= 100);
    assert.ok(d.withinSlaPct == null || (d.withinSlaPct >= 0 && d.withinSlaPct <= 100));
    assert.ok(d.repaired >= 0 && d.delivered >= 0 && d.creditsQar >= 0 && d.majors >= 0);
  }
  assert.ok(days.some((d) => d.faults > 0), "the generated history has faults");
});

test("QNBN's hourly history: 24 consecutive hours ending with the current one", () => {
  const hours = qnbn.hourly({ hours: 24 });
  assert.equal(hours.length, 24);
  const last = Date.parse(hours.at(-1).at);
  assert.ok(last <= Date.now() && Date.now() - last < HOUR, "the last row is the hour now");
  for (let i = 1; i < hours.length; i++) assert.equal(Date.parse(hours[i].at) - Date.parse(hours[i - 1].at), HOUR);
  for (const h of hours) assert.ok(h.outages <= h.faults, "an outage is a fault");
});

test("Network history without Microsoft Fabric: QNBN's records stand in, in the Fabric charts' shape", async () => {
  qnbn.daily({ days: 1 });
  const view = await networkHistory.get();
  assert.equal(view.source, "model");
  assert.match(view.note, /not configured/);
  assert.equal(view.days.length, 30);
  assert.equal(view.hours.length, 24);
  assert.equal(view.from, view.days[0].date);
  assert.equal(view.to, view.days.at(-1).date);
  assert.equal(view.totals.faults, view.days.reduce((s, d) => s + d.faults, 0));
  assert.equal(view.totals.alarms24h, view.hours.reduce((s, h) => s + h.alarms, 0));
  assert.ok(view.averages.availabilityPct > 90 && view.averages.availabilityPct <= 100);
  for (const h of view.hours) assert.ok(typeof h.lossDb === "number" && h.alarms >= 0 && h.cut >= 0);
  assert.equal(await networkHistory.get(), view, "the view is cached");
});

test("Network history KQL: fixed text over the Net*() functions; a cut cable is counted, not averaged into the loss", () => {
  for (const kql of [NETWORK_DAYS_KQL, NETWORK_HOURS_KQL]) assert.doesNotMatch(kql, /undefined|NaN|\$\{/);
  assert.match(NETWORK_DAYS_KQL, /NetTickets\(\)/);
  assert.match(NETWORK_DAYS_KQL, /range Day from/);
  assert.match(NETWORK_HOURS_KQL, /avgif\(DeltaDb, State != "break"\)/);
  assert.match(NETWORK_HOURS_KQL, /dcountif\(Segment, State == "break"\)/);
});

test("Dynamics 365 not configured: the home page's CRM tile says so, without failing", async () => {
  const crm = await networkCrm();
  assert.equal(crm.readable, false);
  assert.equal(crm.connected, false);
  assert.equal(crm.counts, null);
  assert.equal(crm.sync.configured, false);
});
