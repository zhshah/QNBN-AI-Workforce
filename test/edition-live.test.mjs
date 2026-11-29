// Live operations (server/edition-live.js): an industry edition's monitoring and business systems raise alarms through
// every Doha day and the AI agents work them: taken in a couple of minutes, worked step by step, approved by a person when
// needed, cleared. The plan is seeded by the edition and the day, so every console and the AI see the same operation;
// while an alarm is active its record shows it, a critical or major one is a case on the SLA clock, the home page shows
// it and the AI reads it. Nothing here reaches Azure: a synthetic edition with its own alarms runs on the banking model.
import { test } from "node:test";
import assert from "node:assert/strict";

for (const [key, value] of Object.entries({ ACS_ENDPOINT: "https://acs.example.invalid", VOICELIVE_ENDPOINT: "https://ai.example.invalid", EMBEDDING_ENDPOINT: "https://ai.example.invalid", SEARCH_ENDPOINT: "https://search.example.invalid", CHAT_DEPLOYMENT: "" })) process.env[key] ??= value;

const { BUILT_IN_PACKS } = await import("../server/industry-packs.js");
const kit = await import("../server/edition-kit.js");
const { liveOf, upcomingOf } = await import("../server/edition-live.js");

const banking = BUILT_IN_PACKS.banking;
const tab = (id) => banking.model.records.find((t) => t.id === id).rows.map((r) => r.id);
const alarm = (key, severity, t, objects, extra = {}) => ({
  key,
  severity,
  source: "ATM monitoring",
  tab: t,
  objects,
  title: `{name}: ${key}`,
  detail: `What went wrong on {id}`,
  status: severity === "critical" ? "Out of service" : "At risk",
  account: "{name}",
  cause: "atm",
  agent: "operations",
  actions: ["checked the readings", "booked the engineer"],
  approval: severity === "major" ? "the duty manager approves the call-out in Teams" : null,
  resolve: "repaired and back in service",
  minutes: severity === "critical" ? [60, 150] : [15, 90],
  ...extra,
});
const ALARMS = [
  alarm("cash-out", "critical", "atms", tab("atms").slice(0, 3)),
  alarm("dispenser", "major", "atms", tab("atms").slice(3, 6)),
  alarm("payroll-late", "major", "accounts", tab("accounts").slice(0, 3), { cause: "payments" }),
  alarm("validator", "minor", "atms", tab("atms").slice(6, 9)),
  alarm("kyc-due", "minor", "accounts", tab("accounts").slice(3, 6), { cause: "compliance", agent: "finance" }),
  alarm("ups", "warning", "accounts", tab("accounts").slice(6, 9)),
];
const pack = { ...banking, id: "livetest", createdAt: "live-test", model: { ...banking.model, alarms: ALARMS } };
const m = kit.modelOf(pack);
const DAY = Date.parse("2026-11-08T00:00:00+03:00");
const at = (h, min = 0) => DAY + h * 3_600_000 + min * 60_000;
const STATES = new Set(["new", "acknowledged", "in_progress", "awaiting_approval"]);

test("live: the same edition and moment always give the same operation; another edition gets its own", () => {
  const a = liveOf(pack, m, at(11, 5));
  const b = liveOf(pack, m, at(11, 5));
  assert.deepEqual(a.active.map((x) => x.id), b.active.map((x) => x.id));
  assert.deepEqual(a.feed.map((e) => e.text), b.feed.map((e) => e.text));
  const other = liveOf({ ...pack, id: "livetest-2" }, m, at(11, 5));
  assert.notDeepEqual(other.today.map((x) => x.key + x.clock), a.today.map((x) => x.key + x.clock));
  assert.equal(liveOf(banking, kit.modelOf({ ...banking, id: "noalarms", createdAt: "x", model: { ...banking.model, alarms: [] } }), at(11)), null, "no alarms, no live operation");
});

test("live: a day raises about 60 alarms, busiest in the working day, each worked to the end", () => {
  const end = liveOf(pack, m, at(23, 59));
  assert.ok(end.counts.raisedToday >= 35 && end.counts.raisedToday <= 90, `${end.counts.raisedToday} raised in the day`);
  const byHour = Array(24).fill(0);
  for (const a of end.today) byHour[Number(a.clock.slice(0, 2))] += 1;
  assert.ok(byHour.slice(8, 18).reduce((s, n) => s + n, 0) > byHour.slice(0, 6).reduce((s, n) => s + n, 0) * 1.5, "more by day than at night");
  for (const h of [9, 12, 15, 18]) {
    const live = liveOf(pack, m, at(h, 20));
    assert.ok(live.counts.active >= 1 && live.counts.active <= 15, `${h}:20 has ${live.counts.active} active`);
    for (const a of live.active) {
      assert.ok(STATES.has(a.state), `${a.id} is ${a.state}`);
      assert.ok(Date.parse(a.openedAt) <= at(h, 20) && Date.parse(a.expectedClearAt) > at(h, 20), `${a.id} is active now`);
      assert.ok(a.steps.length >= 1 && a.steps.every((s) => /^\d\d:\d\d$/.test(s.clock)), `${a.id} says what was done and when`);
      assert.ok(!a.title.includes("{") && !a.detail.includes("{"), `${a.id}: the record is named`);
    }
    const sev = live.active.map((a) => ["critical", "major", "minor", "warning"].indexOf(a.severity));
    assert.deepEqual(sev, [...sev].sort((x, y) => x - y), "the most severe first");
  }
  const cleared = end.today.filter((a) => a.state === "cleared");
  assert.ok(cleared.length >= end.today.length * 0.8, "most of the day's alarms are cleared by the end of it");
  assert.ok(cleared.every((a) => a.steps.at(-1).text.startsWith("Cleared:")), "a cleared alarm ends with how");
});

test("live: the feed tells each step, newest first, never ahead of the clock", () => {
  const now = at(14, 30);
  const { feed } = liveOf(pack, m, now);
  assert.ok(feed.length >= 20 && feed.length <= 40);
  for (let i = 1; i < feed.length; i++) assert.ok(Date.parse(feed[i - 1].at) >= Date.parse(feed[i].at), "newest first");
  assert.ok(feed.every((e) => Date.parse(e.at) <= now), "nothing from the future");
  const kinds = new Set(feed.map((e) => e.kind));
  for (const k of ["raised", "taken", "action", "cleared"]) assert.ok(kinds.has(k), `the feed shows ${k}`);
  const whole = liveOf(pack, m, at(23, 59)).today;
  assert.ok(whole.some((a) => a.steps.some((s) => s.text.startsWith("Asked a person"))), "approvals are asked for during the day");
});

test("live: a critical or major alarm is a case on the SLA clock, the incident and the pulse follow the most severe", () => {
  for (const h of [10, 13, 16, 20]) {
    const now = at(h, 10);
    const live = liveOf(pack, m, now);
    const o = kit.overview(pack, now);
    const severe = live.active.filter((a) => a.severity === "critical" || a.severity === "major");
    assert.equal(live.queue.length, severe.length, "one case per severe alarm");
    for (const c of live.queue) {
      assert.ok(o.queue.items.some((x) => x.id === c.id), `${c.id} is in the work queue`);
      assert.equal(c.priority, live.active.find((a) => a.id === c.alarmId).severity === "critical" ? "P1" : "P2");
      assert.ok(Date.parse(c.dueAt) > Date.parse(c.openedAt), "on the SLA clock");
    }
    assert.equal(o.queue.open, m.queue.items.length + severe.length, "the model's cases and the live ones");
    if (severe.length) {
      assert.equal(o.incident.id, severe[0].id, "the incident is the most severe live alarm");
      assert.equal(o.incident.live, true);
    } else assert.equal(o.incident?.id, m.incident?.id, "with nothing severe, the model's incident");
    assert.equal(o.live.counts.active, live.counts.active);
    assert.match(o.ask.questions[0], /failing right now/);
    const pulse = kit.pulse(pack, now);
    assert.equal(pulse.alarms, live.counts.active);
    assert.equal(pulse.open, o.queue.open);
    const b = kit.board(pack, now);
    assert.equal(b.live.counts.active, live.counts.active);
  }
});

test("live: a record with an active alarm shows it until it clears; today's alarms are a records tab", () => {
  const now = at(12, 40);
  const live = liveOf(pack, m, now);
  assert.ok(live.active.length, "something is active at 12:40");
  for (const a of live.active) {
    const page = kit.records(pack, a.tab, { now });
    const row = page.rows.find((r) => r.id === a.object);
    const shown = live.onRecord.get(`${a.tab}:${a.object}`);
    assert.equal(row.status, shown.status, `${a.object} shows the alarm's status`);
    assert.match(row.alarm, new RegExp(shown.id));
  }
  const quiet = kit.records(pack, "atms", { now }).rows.filter((r) => !live.onRecord.has(`atms:${r.id}`));
  assert.ok(quiet.every((r) => !r.alarm), "the others are as they were");
  const tabs = kit.recordTabs(pack);
  assert.ok(tabs.some((t) => t.id === "alarms"), "Alarms today is a tab");
  const today = kit.records(pack, "alarms", { now });
  assert.equal(today.rows.length, live.counts.raisedToday);
  assert.deepEqual(today.columns.map((c) => c[0]), ["clock", "severity", "object", "title", "owner", "state"]);
  const one = kit.record(pack, "alarms", today.rows[0].id, { now });
  assert.ok(one.row.timeline && one.row.detail, "an alarm opens with its timeline");
});

test("live: the AI reads the alarms (query_records), and Foresight's early warnings are the next hours' alarms", () => {
  const now = at(15, 5);
  const tool = kit.recordsTool(pack);
  assert.ok(tool.function.parameters.properties.view.enum.includes("alarms"));
  assert.match(tool.function.description, /alarms \(what the monitoring systems raised/);
  const ctx = { cite: (x) => x.label, data: (v) => v };
  const helpers = { table: (title, rows) => ({ title, rows }), kpiTiles: () => null, barsOf: () => null, donutOf: () => null, now };
  const out = kit.queryRecords(pack, { view: "alarms" }, ctx, helpers);
  const live = liveOf(pack, m, now);
  assert.equal(out.output.counts.active, live.counts.active);
  assert.equal(out.output.active.length, live.active.length);
  assert.ok(out.output.latest.length >= 1);
  const overview = kit.queryRecords(pack, { view: "overview" }, ctx, helpers);
  assert.equal(overview.output.alarms.active, live.counts.active);
  const soon = upcomingOf(pack, m, now, 8);
  assert.ok(soon.length >= 3, `${soon.length} alarms forecast in the next 8 hours`);
  for (const x of soon) {
    assert.ok(Date.parse(x.dueAt) > now + 10 * 60_000 && Date.parse(x.dueAt) <= now + 8 * 3_600_000, "in the window");
    assert.notEqual(x.severity, "warning");
    assert.ok(x.probability >= 0.6 && x.probability <= 0.95);
  }
  const later = liveOf(pack, m, Date.parse(soon[0].dueAt) + 60_000);
  assert.ok(later.today.some((a) => a.id === soon[0].id), "the forecast comes true");
});
