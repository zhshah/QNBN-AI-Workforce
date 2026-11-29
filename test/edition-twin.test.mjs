// The industries' 3D digital twins, live (server/edition-twin.js): every asset of a twin's spec (server/twins/<id>.js)
// shows the live alarm on its record, and its sensors' readings climb to the value the alarm's own words give and settle
// back once it clears. The readings are the same at the same moment on every console. A twin with subjects shows one at
// a time (an ATM), and its components take the ATM's alarms by their keys. First a synthetic twin on the banking edition,
// then every real spec against its edition's records and alarms. Nothing here reaches Azure.
import { test } from "node:test";
import assert from "node:assert/strict";

for (const [key, value] of Object.entries({ ACS_ENDPOINT: "https://acs.example.invalid", VOICELIVE_ENDPOINT: "https://ai.example.invalid", EMBEDDING_ENDPOINT: "https://ai.example.invalid", SEARCH_ENDPOINT: "https://search.example.invalid", CHAT_DEPLOYMENT: "" })) process.env[key] ??= value;

const { BUILT_IN_PACKS } = await import("../server/industry-packs.js");
const { modelOf } = await import("../server/edition-kit.js");
const { liveOf } = await import("../server/edition-live.js");
const { TWIN_ERRORS, TWIN_SPECS, incidentsOf, twinEditions, twinOf } = await import("../server/edition-twin.js");

const MIN = 60_000;
const DAY = Date.parse("2026-11-09T00:00:00+03:00");
const banking = BUILT_IN_PACKS.banking;
const m = modelOf(banking);
const ID = /^[A-Za-z0-9_-]{1,40}$/;

const SYNTHETIC = {
  id: "banking",
  title: "ATM twin (test)",
  subjects: { tab: "atms", label: "ATM" },
  kpis: [{ key: "tx", label: "Transactions today", unit: "", base: 400, noise: 20, period: 600, decimals: 0, min: 0, max: 5000 }],
  assets: [
    { id: "dispenser", name: "Dispenser", tab: "atms", record: "$subject", keys: ["atm-dispenser-pick-fault"], sensors: [{ key: "retries", label: "Pick retries", unit: "/h", base: 1, noise: 0.5, period: 300, decimals: 0, min: 0, max: 50, warn: 6, alarm: 10, alarmValue: 14 }] },
    { id: "cassettes", name: "Cash cassettes", tab: "atms", record: "$subject", keys: ["atm-cash-out-forecast", "atm-low-cash-evening-peak"], sensors: [{ key: "level", label: "Cash level", unit: "%", base: 70, noise: 4, period: 900, decimals: 0, min: 0, max: 100, warn: 25, alarm: 15, alarmValue: 12 }] },
    { id: "lobby", name: "Lobby", tab: null, record: null, sensors: [{ key: "temp", label: "Temperature", unit: "°C", base: 23, noise: 0.6, period: 1200, decimals: 1, min: 10, max: 40 }] },
  ],
};
function withSynthetic(fn) {
  const own = TWIN_SPECS.banking;
  TWIN_SPECS.banking = SYNTHETIC;
  try {
    return fn();
  } finally {
    TWIN_SPECS.banking = own;
  }
}

test("edition twin: the same readings at the same moment, a history to draw, KPIs", () =>
  withSynthetic(() => {
    const at = DAY + 11 * 60 * MIN;
    const a = twinOf(banking, { now: at, subject: "ATM-WB-05" });
    const b = twinOf(banking, { now: at, subject: "ATM-WB-05" });
    assert.deepEqual(a, b, "deterministic");
    assert.equal(a.subject.id, "ATM-WB-05");
    assert.equal(a.subjects.length, m.records.find((t) => t.id === "atms").rows.length, "every ATM is a subject");
    assert.equal(a.assets.length, 3);
    for (const asset of a.assets) for (const s of asset.sensors) assert.equal(s.history.length, 24);
    assert.equal(a.assets.find((x) => x.id === "dispenser").record, "ATM-WB-05", "$subject is the ATM on screen");
    assert.equal(a.kpis[0].key, "tx");
    assert.ok(a.kpis[0].value >= 380 && a.kpis[0].value <= 420, `the KPI stays near its base (${a.kpis[0].value})`);
    const later = twinOf(banking, { now: at + 6 * MIN, subject: "ATM-WB-05" });
    assert.notDeepEqual(later.assets.find((x) => x.id === "lobby").sensors[0].history, a.assets.find((x) => x.id === "lobby").sensors[0].history, "readings move");
  }));

test("edition twin: an ATM alarm lights its component, the reading climbs to the alarm's value and settles back", () =>
  withSynthetic(() => {
    const end = DAY + 24 * 60 * MIN - MIN;
    const day = liveOf(banking, m, end).today;
    const pick = day.find((x) => x.key === "atm-dispenser-pick-fault" && Date.parse(x.clearedAt ?? x.expectedClearAt) - Date.parse(x.openedAt) > 12 * MIN && Date.parse(x.clearedAt ?? x.expectedClearAt) < end - 10 * MIN);
    assert.ok(pick, "a dispenser fault during the day");
    const t0 = Date.parse(pick.openedAt);
    const twin = twinOf(banking, { now: t0 + 5 * MIN, subject: pick.object });
    const dispenser = twin.assets.find((x) => x.id === "dispenser");
    assert.equal(dispenser.status, SEVERITYOF(pick.severity));
    assert.equal(dispenser.alarm.id, pick.id);
    assert.equal(dispenser.sensors[0].value, 14, "at the alarm's value once it has risen");
    assert.equal(dispenser.sensors[0].state, "alarm");
    assert.ok(twin.alarms.some((x) => x.id === pick.id && x.assetId === "dispenser"));
    assert.equal(twin.assets.find((x) => x.id === "cassettes").alarm?.id === pick.id, false, "another key's component is not lit by it");
    const first = twinOf(banking, { now: t0 + 20_000, subject: pick.object }).assets.find((x) => x.id === "dispenser").sensors[0].value;
    assert.ok(first < 14, `it climbs (${first} at 20 s)`);
    const cleared = Date.parse(pick.clearedAt);
    const after = twinOf(banking, { now: cleared + 10 * MIN, subject: pick.object }).assets.find((x) => x.id === "dispenser");
    assert.equal(after.alarm, null);
    assert.ok(after.sensors[0].value < 6, `settled back (${after.sensors[0].value})`);
    // With no subject asked, the twin opens on an ATM with a severe live alarm when there is one.
    const auto = twinOf(banking, { now: t0 + 5 * MIN });
    const severe = auto.subjects.filter((s) => s.status === "alarm").map((s) => s.id);
    if (severe.length) assert.ok(severe.includes(auto.subject.id));
  }));
const SEVERITYOF = (s) => (s === "critical" || s === "major" ? "alarm" : "warn");

test("edition twin: an edition without a twin, or without the kit, has none", () => {
  assert.equal(twinOf({ id: "telecom", name: "Telecommunications" }), null);
  assert.equal(twinOf({ id: "hospitality", name: "Hospitality" }), null);
  assert.equal(twinOf(BUILT_IN_PACKS.energy), null);
});

// A real alarm, as networkAlarms.raise keeps it (the Showcase's NFA-07 gas release, sent by the monitoring connector).
const realAlarm = (edition, text, at, extra = {}) => ({ id: `AL-${edition}-${at}`, at: new Date(at).toISOString(), clock: "10:00", edition, channel: "signal", channelLabel: "Signal hub", from: "Fire & gas system", text, severity: "critical", severityLabel: "Critical", scenarioName: "Gas release on a wellhead", agent: "operations", missionId: "WF-T1", status: "started", statusText: "started", ...extra });
const mission = (status, at, log = []) => ({ id: "WF-T1", status, statusText: status === "completed" ? "Wells back on line, permit closed" : status === "awaiting_approval" ? "Waiting for a person: the OIM approves the restart" : "Working", createdAt: new Date(at + 2000).toISOString(), updatedAt: new Date(at + 30 * MIN).toISOString(), data: { log } });

test("edition twin: a real alarm lands on the asset it names, first, with its mission's progress and log", () => {
  if (!TWIN_SPECS.oilgas) return;
  const oilgas = BUILT_IN_PACKS.oilgas;
  const at = DAY + 10 * 60 * MIN;
  const alarm = realAlarm("oilgas", "critical alarm on NFA-07-WH: Gas detection confirmed by GD-0712 and GD-0714 at 24% LEL on the NFA-07 wellhead deck; ESD-2 initiated", at);
  const log = [{ type: "call", title: "Call the OIM", agentName: "Yousef", contactName: "Khalid Al-Kuwari", label: "Agreed", at: new Date(at + 3 * MIN).toISOString() }, { type: "approval", title: "The OIM approves the restart", result: "approved", at: new Date(at + 9 * MIN).toISOString() }];
  const missions = { running: mission("awaiting_approval", at, log), done: mission("completed", at, log), gone: mission("cancelled", at) };
  const run = (w, now = at + 12 * MIN) => twinOf(oilgas, { now, incidents: incidentsOf(oilgas, [alarm], () => w, now) });

  const live = run(missions.running);
  const wellhead = live.assets.find((a) => a.record === "NFA-07-WH");
  assert.ok(wellhead, "the twin has the NFA-07 wellheads");
  assert.equal(wellhead.status, "alarm");
  assert.equal(wellhead.alarm.real, true);
  assert.equal(wellhead.alarm.missionId, "WF-T1");
  assert.equal(wellhead.alarm.state, "awaiting_approval");
  assert.match(wellhead.alarm.stateText, /OIM approves/);
  assert.equal(live.alarms[0].id, alarm.id, "the real alarm comes first");
  assert.equal(live.counts.real, 1);
  assert.ok(live.feed.some((e) => e.real && /called Khalid/.test(e.text)), "the mission's call is in the feed");
  assert.ok(live.feed.some((e) => e.real && e.kind === "approved"), "and its approval");
  const gas = wellhead.sensors.find((s) => s.unit === "% LEL");
  assert.equal(gas.value, 24, "the gas detector reads the 24% LEL the alarm reported");
  assert.equal(gas.state, "alarm");
  assert.equal(wellhead.sensors.find((s) => s.key === "h2s").state, "ok", "a gas release that says nothing of H2S leaves the H2S reading alone");

  const joined = { ...alarm, id: `${alarm.id}-2`, at: new Date(at + 5 * MIN).toISOString(), status: "joined" };
  const twice = twinOf(oilgas, { now: at + 12 * MIN, incidents: incidentsOf(oilgas, [joined, alarm], () => missions.running, at + 12 * MIN) });
  assert.equal(twice.feed.filter((e) => /called Khalid/.test(e.text)).length, 1, "an alarm that joined the running mission does not repeat its log");

  const done = run(missions.done, at + 31 * MIN).assets.find((a) => a.record === "NFA-07-WH");
  assert.equal(done.alarm?.real ?? false, false, "a finished mission clears it");
  assert.ok(done.restored?.real, "and the asset says it was restored");
  assert.match(done.restored.text, /Wells back on line/);
  assert.equal(run(missions.done, at + 45 * MIN).assets.find((a) => a.record === "NFA-07-WH").restored?.real ?? false, false, "for a few minutes only");

  assert.equal(run(missions.gone).counts.real, 0, "a cancelled mission (the Showcase reset) takes it off");
  assert.equal(incidentsOf(oilgas, [alarm], () => null, at + 5 * MIN).length, 0, "and so does a mission that is gone (a demo reset deletes them)");
  assert.equal(incidentsOf(oilgas, [alarm], () => missions.running, at + 12 * MIN, new Date(at + MIN).toISOString()).length, 0, "an alarm from before the Showcase's last reset is the previous visitor's");
  assert.equal(incidentsOf(oilgas, [alarm], () => missions.running, at + 12 * MIN, new Date(at - MIN).toISOString()).length, 1, "one raised after it shows");
  const unhandled = { ...alarm, missionId: null, status: "no_runbook" };
  assert.equal(twinOf(oilgas, { now: at + 10 * MIN, incidents: incidentsOf(oilgas, [unhandled], () => null, at + 10 * MIN) }).counts.real, 1, "an alarm no runbook took shows");
  assert.equal(incidentsOf(oilgas, [unhandled], () => null, at + 25 * MIN).length, 0, "for 20 minutes");
  assert.equal(twinOf(oilgas, { now: at + 4 * 60 * MIN, incidents: incidentsOf(oilgas, [alarm], () => missions.running, at + 4 * 60 * MIN) }).counts.real, 0, "after 3 hours it is no longer shown");
  assert.equal(incidentsOf(oilgas, [{ ...alarm, edition: "banking" }], () => missions.running, at + MIN).length, 0, "another edition's alarm is not this twin's");
  assert.equal(incidentsOf(oilgas, [{ ...alarm, text: "critical alarm on Somewhere else: smoke" }], () => missions.running, at + MIN).length, 0, "nor one on a record it does not have");
});

test("edition twin: a real ATM alarm brings its ATM on screen, on the component its words name", () => {
  if (!TWIN_SPECS.banking) return;
  const at = DAY + 14 * 60 * MIN;
  const alarm = realAlarm("banking", "major alarm on ATM-HIA-03: ATM monitoring: ATM-HIA-03 at Hamad International Airport out of service with dispenser fault E-4120, pick module failure on cassette 2", at, { severity: "major", severityLabel: "Major" });
  const now = at + 5 * MIN;
  const twin = twinOf(banking, { now, incidents: incidentsOf(banking, [alarm], () => mission("working", at), now) });
  assert.equal(twin.subject.id, "ATM-HIA-03", "the ATM with the real alarm is on screen");
  assert.equal(twin.subjects.find((s) => s.id === "ATM-HIA-03").real, true);
  const lit = twin.assets.filter((a) => a.alarm?.real);
  assert.deepEqual(lit.map((a) => a.id), [TWIN_SPECS.banking.assets.find((a) => /dispenser/i.test(a.name)).id], "only the dispenser carries it");
  assert.ok(lit[0].sensors.some((s) => s.state !== "ok"), "the component its words named shows the fault in its readings");
  const other = twinOf(banking, { now, subject: "ATM-WB-01", incidents: incidentsOf(banking, [alarm], () => mission("working", at), now) });
  assert.equal(other.counts.real, 0, "another ATM on screen does not show it");
});

test("edition twin: a real alarm's readings follow its own words, within seconds, on the bad side only", () => {
  if (!TWIN_SPECS.healthcare) return;
  const healthcare = BUILT_IN_PACKS.healthcare;
  const at = DAY + 9 * 60 * MIN;
  const alarm = realAlarm("healthcare", "major alarm on PH-03: Medicine fridge PH-03 in the central pharmacy at 7.9 °C and rising (range 2-8 °C), compressor at 96% duty. Vaccines and insulin worth about QAR 64,000 inside", at, { severity: "major", severityLabel: "Major" });
  const at30 = at + 30_000;
  const fridge = twinOf(healthcare, { now: at30, incidents: incidentsOf(healthcare, [alarm], () => mission("working", at), at30) }).assets.find((a) => a.record === "PH-03");
  assert.equal(fridge.alarm?.real, true);
  const by = Object.fromEntries(fridge.sensors.map((s) => [s.unit, s]));
  assert.equal(by["°C"].value, 7.9, "the temperature the alarm reported, 30 s after it was raised");
  assert.equal(by["°C"].state, "warn");
  const pct = fridge.sensors.filter((s) => s.unit === "%");
  assert.ok(pct.some((s) => s.value === 96), "the compressor duty it reported");
  assert.ok(pct.every((s) => s.value === 96 || s.value > 50), "a low-is-bad reading (the probe battery) is not pulled up to 96%");

  // A reading below zero keeps its sign, written with a hyphen or a true minus; the hyphen of a name is not a sign.
  for (const text of ["major alarm on GAS-AIR-2: Medical air dryer: dew point at −41 °C (limit −46 °C)", "major alarm on GAS-AIR-2: Medical air dryer: dew point at -41 °C (limit -46 °C)"]) {
    const air = realAlarm("healthcare", text, at, { severity: "major", severityLabel: "Major" });
    const plant = twinOf(healthcare, { now: at30, incidents: incidentsOf(healthcare, [air], () => mission("working", at), at30) }).assets.find((a) => a.record === "GAS-AIR-2");
    assert.equal(plant.sensors.find((s) => s.key === "dew").value, -41, text);
  }
  const vac = realAlarm("healthcare", "major alarm on MGP-OT: Theatre vacuum down to -45 kPa on the area alarm panel", at, { severity: "major", severityLabel: "Major" });
  const panel = twinOf(healthcare, { now: at30, incidents: incidentsOf(healthcare, [vac], () => mission("working", at), at30) }).assets.find((a) => a.record === "MGP-OT");
  assert.equal(panel.sensors.find((s) => s.key === "vac").value, -45);
  assert.equal(panel.sensors.find((s) => s.key === "vac").state, "alarm");
});

test("edition twin: a live alarm moves only the readings its key is tied to, at its own value", () => {
  if (!TWIN_SPECS.oilgas) return;
  const oilgas = BUILT_IN_PACKS.oilgas;
  const om = modelOf(oilgas);
  const want = { "flowline-corrosion": { loss: 0.42 }, "gas-detector-drift": { gas: 4 }, "h2s-test-separator": { h2s: 7 }, "wellhead-gas-esd2": { gas: 26 } };
  const seen = new Set();
  for (let d = 0; d < 21 && seen.size < Object.keys(want).length; d++) {
    const end = DAY + d * 24 * 60 * MIN + 24 * 60 * MIN - MIN;
    for (const a of liveOf(oilgas, om, end).today.filter((x) => want[x.key] && /^NF[ABC]-\d\d-WH$/.test(x.object) && !seen.has(x.key))) {
      const t = Date.parse(a.openedAt) + 5 * MIN;
      if (t > Date.parse(a.clearedAt ?? a.expectedClearAt)) continue;
      const twin = twinOf(oilgas, { now: t });
      const asset = twin.assets.find((x) => x.record === a.object);
      if (!asset || twin.alarms.filter((x) => x.assetId === asset.id).length !== 1) continue;
      seen.add(a.key);
      for (const s of asset.sensors) {
        if (want[a.key][s.key] != null) assert.equal(s.value, want[a.key][s.key], `${a.key} on ${a.object}: ${s.key} at the alarm's value`);
        else if (["gas", "h2s", "loss"].includes(s.key)) assert.equal(s.state, "ok", `${a.key} on ${a.object}: ${s.key} stays normal`);
      }
    }
  }
  assert.ok(seen.size >= 2, `the wellheads' alarms seen over three weeks: ${[...seen].join(", ")}`);
});

test("edition twins: the Showcase's alarms on a twin's assets can be raised for real", () => {
  const expect = { oilgas: [["alarm-nfa07-gas-release", "NFA-07-WH", null]], healthcare: [["hc-alarm-mri-helium", "MRI-1", null], ["hc-alarm-pharmacy-fridge", "PH-03", null]], banking: [["alarm-airport-atm-down", null, "ATM-HIA-03"]] };
  for (const id of twinEditions()) {
    const pack = BUILT_IN_PACKS[id];
    const twin = twinOf(pack, { now: DAY + 10 * 60 * MIN });
    const stories = new Set((modelOf(pack).showcase?.alarms ?? []).map((a) => a.id));
    for (const r of twin.raises) {
      assert.ok(stories.has(r.story), `${id}: ${r.story} is a Showcase story`);
      assert.ok(twin.assets.some((a) => a.id === r.assetId), `${id}: ${r.story} is on an asset`);
    }
    for (const [story, record, subject] of expect[id] ?? []) {
      const r = twin.raises.find((x) => x.story === story);
      assert.ok(r, `${id}: ${story} can be raised`);
      assert.equal(r.subject, subject);
      if (record) assert.equal(TWIN_SPECS[id].assets.find((a) => a.id === r.assetId).record, record);
      else assert.match(TWIN_SPECS[id].assets.find((a) => a.id === r.assetId).name, /dispenser/i, `${id}: on the dispenser`);
    }
  }
});

// Every real twin's spec: its assets, sensors and KPIs well formed, bound to records and alarm keys its edition has.
test("edition twins: every spec loads", () => assert.deepEqual(TWIN_ERRORS, []));
for (const id of twinEditions()) {
  test(`${id}: the twin's spec matches its edition`, () => {
    const spec = TWIN_SPECS[id];
    const model = modelOf(BUILT_IN_PACKS[id]);
    const tabs = Object.fromEntries(model.records.map((t) => [t.id, new Set(t.rows.map((r) => r.id))]));
    const keys = new Set(model.alarms.map((a) => a.key));
    assert.equal(spec.id, id);
    assert.ok(spec.title && spec.title.length <= 60, "title");
    assert.ok(spec.assets.length >= 10 && spec.assets.length <= 40, `${spec.assets.length} assets`);
    assert.ok((spec.kpis ?? []).length >= 3 && spec.kpis.length <= 8, "3 to 8 KPIs");
    const ids = new Set();
    for (const a of spec.assets) {
      assert.match(a.id, ID, `asset id ${a.id}`);
      assert.ok(!ids.has(a.id), `${a.id} is unique`);
      ids.add(a.id);
      assert.ok(a.name && a.name.length <= 60, `${a.id}: name`);
      if (a.tab) assert.ok(tabs[a.tab], `${a.id}: tab ${a.tab}`);
      if (a.record && a.record !== "$subject") assert.ok(tabs[a.tab]?.has(a.record), `${a.id}: record ${a.record} is in ${a.tab}`);
      if (a.record === "$subject") assert.equal(a.tab, spec.subjects?.tab, `${a.id}: $subject needs the subjects' tab`);
      for (const k of a.keys ?? []) assert.ok(keys.has(k), `${a.id}: alarm key ${k} exists`);
      assert.ok((a.sensors ?? []).length >= 1 && a.sensors.length <= 8, `${a.id}: 1 to 8 sensors`);
      for (const s of a.sensors) {
        assert.ok(s.key && s.label && typeof s.base === "number", `${a.id}.${s.key}: key, label, base`);
        if (s.min != null && s.max != null) assert.ok(s.base >= s.min && s.base <= s.max, `${a.id}.${s.key}: base within min and max`);
        assert.ok(s.alarmValue == null || s.alarmValues == null, `${a.id}.${s.key}: alarmValue or alarmValues, not both`);
        // An alarm moves the reading away from normal towards its thresholds (how far is the alarm's to say).
        const values = [...(s.alarmValue != null ? [["any alarm", s.alarmValue]] : []), ...Object.entries(s.alarmValues ?? {})];
        for (const [key, v] of values) {
          if (key !== "any alarm") assert.ok(keys.has(key) && (!a.keys?.length || a.keys.includes(key)), `${a.id}.${s.key}: alarm key ${key} exists and is the asset's`);
          if (s.warn == null && s.alarm == null) continue;
          const high = (s.alarm ?? Infinity) >= (s.warn ?? s.alarm);
          assert.ok(high ? v > s.base : v < s.base, `${a.id}.${s.key}: ${key} moves the reading towards the thresholds`);
          if (s.min != null && s.max != null) assert.ok(v >= s.min && v <= s.max, `${a.id}.${s.key}: ${key}'s value within min and max`);
        }
        if (s.warn != null) {
          const high = (s.alarm ?? Infinity) >= s.warn;
          assert.ok(high ? s.base + (s.noise ?? 0) < s.warn : s.base - (s.noise ?? 0) > s.warn, `${a.id}.${s.key}: normal readings stay inside the warning threshold`);
        }
      }
    }
    // The live operation reaches the twin: over a day some alarms land on its assets.
    let lit = 0;
    for (let at = DAY; at < DAY + 24 * 60 * MIN; at += 30 * MIN) lit += twinOf(BUILT_IN_PACKS[id], { now: at }).alarms.length;
    assert.ok(lit > 0, "the edition's live alarms light the twin during the day");
  });
}
