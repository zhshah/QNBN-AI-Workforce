// The processes that start by themselves and the processes' versions: schedules in the organisation's time zone
// (server/designer-schedule.js), platform events (server/designer-events.js), Dynamics 365 bookings and, where there are
// none, the records that play their part (server/designer-watch.js), and every save kept as a version with its routes
// (server/routes/designer-versions.js). The engine, the readers and the clock are the test's own: nothing reaches Azure
// or Dynamics 365, and every file is temporary.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

for (const [key, value] of Object.entries({ ACS_ENDPOINT: "https://acs.example.invalid", VOICELIVE_ENDPOINT: "https://ai.example.invalid", EMBEDDING_ENDPOINT: "https://ai.example.invalid", SEARCH_ENDPOINT: "https://search.example.invalid" })) process.env[key] ??= value;
process.env.CHAT_DEPLOYMENT = "";
for (const key of ["D365_READ_URL", "SQL_SERVER", "SQL_DATABASE"]) delete process.env[key];
const SCRATCH = fs.mkdtempSync(path.join(os.tmpdir(), "designer-triggers-"));
const scratch = (name) => path.join(SCRATCH, name);
Object.assign(process.env, {
  NOC_DATA_DIR: SCRATCH,
  ...Object.fromEntries(
    ["QNBN", "QNBN_INVENTORY", "D365_RECORDS", "D365_OUTBOX", "FORESIGHT", "GUARDRAILS", "HUMAN_LOOP", "ACCESS", "AGENT_ACCESS", "SETTINGS", "COPILOT", "BTWIN", "LEADS", "ORCHESTRATOR", "SIGNAL_HUB", "TMF", "PLATFORM_EVENTS", "PLATFORM_ACTIONS", "AGENT_WORK", "DESIGNER_CACHE", "DESIGNER_VERSIONS", "DESIGNER_WATCH", "DESIGNER_SCHEDULE", "INTEGRATIONS", "INDUSTRY", "PLATFORM", "TEAMS"].map((k) => [`${k}_FILE`, scratch(`${k.toLowerCase()}.json`)]),
  ),
});
process.on("exit", () => fs.rmSync(SCRATCH, { recursive: true, force: true }));

const { AGENTS, CONTACTS } = await import("../server/personas.js");
const { config } = await import("../server/config.js");
const { industry } = await import("../server/industry.js");
const { TELECOM } = await import("../server/industry-telecom.js");
const { checkScenario, designer } = await import("../server/designer.js");
const { designerSchedule } = await import("../server/designer-schedule.js");
const { designerEvents } = await import("../server/designer-events.js");
const { designerWatch } = await import("../server/designer-watch.js");
const { platformEvents } = await import("../server/platform-events.js");
const { crm } = await import("../server/crm.js");
const { default: registerVersions } = await import("../server/routes/designer-versions.js");
const express = (await import("express")).default;

config.hotel.timeZone = "Asia/Qatar";
industry.active = () => industry.pack("telecom");
for (const sp of TELECOM.specialists) AGENTS[`x_${sp.ref}`] ??= { key: `x_${sp.ref}`, name: sp.name, title: sp.title, custom: true };
for (const c of TELECOM.contacts) CONTACTS[c.key] ??= { ...c };
async function inEdition(id, fn) {
  industry.active = () => industry.pack(id);
  try {
    return await fn();
  } finally {
    industry.active = () => industry.pack("telecom");
  }
}

// The processes the starters see (the Designer's own list stands in for Azure SQL).
let saved = [];
designer.scenarios = () => saved;
let scenarioNo = 0;
const proc = (extra = {}) => checkScenario({ name: `Starts by itself ${++scenarioNo}`, leadAgent: "operations", subject: { type: "none" }, steps: [{ id: "s1", type: "end", status: "completed" }], ...extra }, `SC-8${String(scenarioNo).padStart(5, "0")}`).scenario;
const at = (iso) => Date.parse(iso);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(fn, what, timeout = 3000) {
  const end = Date.now() + timeout;
  for (;;) {
    const v = fn();
    if (v) return v;
    if (Date.now() > end) throw new Error(`Timed out waiting for ${what}`);
    await sleep(5);
  }
}

// ---------- schedules ----------

test("schedules: switched on, each slot starts once in the organisation's time zone; a restart never runs one twice and catches up one missed slot at most", async () => {
  const s = proc({ trigger: { type: "clock", at: "08:00", days: ["sun", "mon", "tue", "wed", "thu"], armed: true } });
  const other = proc({ industry: "hospitality", trigger: { type: "clock", at: "08:00", armed: true } });
  saved = [s, other];
  const started = [];
  const start = async (scenario, slot) => (started.push(`${scenario.id} ${slot.key}`), { id: `WF-S${started.length}` });
  // Thursday 26 November 2026, 07:00 in Doha: switched on, Wednesday's slot (already past) never starts.
  assert.deepEqual(await designerSchedule.check({ now: at("2026-11-26T04:00:00Z"), start }), []);
  assert.deepEqual(await designerSchedule.check({ now: at("2026-11-26T05:00:20Z"), start }), [{ scenarioId: s.id, slot: "2026-11-26T08:00", missionId: "WF-S1" }], "08:00 in Doha, and only this edition's");
  assert.deepEqual(await designerSchedule.check({ now: at("2026-11-26T05:00:50Z"), start }), [], "once per slot");
  assert.equal(designerSchedule.status(s, { now: at("2026-11-26T05:01:00Z") }).next, "2026-11-29T08:00", "Friday and Saturday are not its days");

  // The app restarts on Monday at 10:00 (a new copy reading the same file): Sunday's slot was missed, Monday's runs.
  const { designerSchedule: restarted } = await import("../server/designer-schedule.js?restart=1");
  assert.deepEqual((await restarted.check({ now: at("2026-11-30T07:00:00Z"), start })).map((o) => o.slot), ["2026-11-30T08:00"]);
  assert.equal(restarted.status(s, { now: at("2026-11-30T07:00:00Z") }).runs[0].missed, 1);
  // A slot noted is never run again, even when its run could not start (the next slot is the next try).
  const { designerSchedule: again } = await import("../server/designer-schedule.js?restart=2");
  assert.deepEqual(await again.check({ now: at("2026-11-30T07:05:00Z"), start }), [], "a restart never runs a slot twice");
  const held = async () => {
    throw new Error("Yousef takes new jobs from 09:00");
  };
  assert.deepEqual((await again.check({ now: at("2026-12-01T05:00:10Z"), start: held })).map((o) => o.error), ["Yousef takes new jobs from 09:00"]);
  assert.deepEqual(await again.check({ now: at("2026-12-01T05:02:00Z"), start }), []);
  assert.equal(again.status(s, { now: at("2026-12-01T05:02:00Z") }).error, "Yousef takes new jobs from 09:00");

  // Every 30 minutes; switched off and on again, a slot already past never starts.
  const every = proc({ trigger: { type: "clock", every: 30, armed: true } });
  saved = [every];
  started.length = 0;
  await designerSchedule.check({ now: at("2026-11-26T07:10:00Z"), start });
  await designerSchedule.check({ now: at("2026-11-26T07:30:05Z"), start });
  assert.deepEqual(started, [`${every.id} 2026-11-26T10:30`]);
  saved = [{ ...every, trigger: { ...every.trigger, armed: false } }];
  await designerSchedule.check({ now: at("2026-11-26T07:45:00Z"), start });
  saved = [every];
  await designerSchedule.check({ now: at("2026-11-26T08:40:00Z"), start });
  assert.equal(started.length, 1, "switched on again at 11:40: 11:30 is past");
  await designerSchedule.check({ now: at("2026-11-26T09:00:01Z"), start });
  assert.deepEqual(started.at(-1), `${every.id} 2026-11-26T12:00`);
});

// ---------- platform events ----------

test("event triggers: a matching event starts the process about it, at most its runs an hour, never for its own work", async () => {
  const engine = {
    started: [],
    items: new Map(),
    get(id) {
      return this.items.get(id) ?? null;
    },
    async start(type, input) {
      const w = { id: `WF-E${this.started.length + 1}`, type, status: "working", data: { scenarioId: input.scenario.id } };
      this.items.set(w.id, w);
      this.started.push(input);
      return w;
    },
  };
  platformEvents.resetForTests();
  designerEvents.resetForTests();
  designerEvents.useEngine(engine);
  designerEvents.start();
  const emails = proc({ trigger: { type: "event", events: ["email.received"], where: [{ field: "missionId", op: "is_empty" }], perHour: 2, armed: true } });
  const missions = proc({ trigger: { type: "event", events: ["mission.*"], armed: true } });
  const off = proc({ trigger: { type: "event", events: ["email.*"], armed: false } });
  saved = [emails, missions, off];
  const publish = async (type, data, meta = {}) => {
    platformEvents.publish(type, data, meta);
    await platformEvents.drain();
  };

  await publish("email.received", { from: "noc@ooredoo.qa", subject: "Link down", missionId: null }, { summary: "Email from Ooredoo NOC: “Link down”" });
  await until(() => engine.started.length === 1, "the first start");
  const [first] = engine.started;
  assert.deepEqual([first.scenario.id, first.trigger, first.record.source, first.record.values.subject, first.record.event.type, first.record.name], [emails.id, "event", "event", "Link down", "email.received", "Email from Ooredoo NOC: “Link down”"]);
  await publish("email.received", { subject: "Re: an open mission", missionId: "WF-1" });
  await publish("email.received", { subject: "Its own reply", missionId: null }, { correlationId: "WF-E1" });
  await publish("mission.completed", { processId: missions.id, status: "completed" });
  assert.equal(engine.started.length, 1, "a condition that does not hold, its own running mission's event, and its own mission's end start nothing");
  assert.match(designerEvents.status(emails).recent[0].skipped, /its own running missions/);
  assert.match(designerEvents.status(missions).recent[0].skipped, /a mission of the same process/);
  await publish("mission.completed", { processId: "SC-000999", status: "completed" });
  assert.deepEqual(engine.started.at(-1).scenario.id, missions.id, "another process's mission starts it");

  await publish("email.received", { subject: "Second", missionId: null });
  await publish("email.received", { subject: "Third", missionId: null });
  assert.equal(engine.started.filter((i) => i.scenario.id === emails.id).length, 2, "at most 2 an hour");
  assert.match(designerEvents.status(emails).recent[0].skipped, /2 times in the last hour/);
  const later = await designerEvents.handle({ id: "EV-later", type: "email.received", data: { subject: "An hour later", missionId: null } }, { now: Date.now() + 3_600_001 });
  assert.deepEqual(later.map((o) => o.scenarioId), [emails.id], "an hour later it starts again");
});

// ---------- Dynamics 365 ----------

test("Dynamics 365 trigger where there are no bookings: each new service order starts one run about it, each change one more, never twice", async () => {
  const engine = {
    started: [],
    async start(type, input) {
      this.started.push(input);
      return { id: `WF-D${this.started.length}` };
    },
  };
  designerWatch.useEngine(engine);
  const order = (id, stage) => ({ id, name: `${id} · Fibre link`, recipient: "client:ACC-OOREDOO", entity: "qnbn_serviceorder", link: null, values: { name: id, title: "Fibre link", client: "Ooredoo", stage, status: "Open" } });
  let rows = [order("SO-1", "Design"), order("SO-2", "Build")];
  let live = true;
  designerWatch.useReader(async (source) => {
    assert.equal(source, "orders");
    return { rows: rows.map((r) => ({ ...r, source })), total: rows.length, system: "Dynamics 365", live, fallback: false, note: live ? null : "Dynamics 365 is not connected", text: "Service orders" };
  });
  const created = proc({ trigger: { type: "d365", d365: { event: "created" } } });
  const changed = proc({ trigger: { type: "d365", d365: { event: "changed" } } });
  saved = [created, changed];
  try {
    await designerWatch.tick();
    assert.equal(engine.started.length, 0, "the first look only notes what is there");
    rows = [order("SO-1", "Build"), order("SO-2", "Build"), order("SO-3", "Design")];
    await designerWatch.check(created);
    await designerWatch.check(changed);
    assert.deepEqual(
      engine.started.map((i) => [i.scenario.id, i.record.id, i.record.values.stage, i.trigger]),
      [
        [created.id, "SO-3", "Design", "d365"],
        [changed.id, "SO-1", "Build", "d365"],
      ],
      "a new order starts the one, a change the other (a new order is not a change)",
    );
    await designerWatch.check(created);
    await designerWatch.check(changed);
    assert.equal(engine.started.length, 2, "never twice for the same record or change");
    rows = [order("SO-1", "Build"), order("SO-2", "Build"), order("SO-3", "Build")];
    await designerWatch.check(changed);
    assert.equal(engine.started.at(-1).record.id, "SO-3", "the new order's first change");
    live = false;
    rows.push(order("SO-4", "Design"));
    await designerWatch.check(created);
    assert.equal(engine.started.length, 3, "nothing starts on records not read from Dynamics 365");
    live = true;
    await designerWatch.check(created);
    assert.equal(engine.started.at(-1).record.id, "SO-4");
    assert.equal(designerWatch.status(created).watching, true);
  } finally {
    designerWatch.useReader(null);
  }
});

test("a booking from Dynamics 365 starts each process set for it once, for its guest; the same booking or change never twice", async () => {
  const engine = {
    started: [],
    async start(type, input) {
      this.started.push(input);
      return { id: `WF-B${this.started.length}` };
    },
  };
  designerWatch.useEngine(engine);
  const guest = { id: "G7001", fullName: "Kenji Tanaka", firstName: "Kenji", lastName: "Tanaka", booking: { confirmation: "CGD-70001", status: "Reserved", checkIn: "2026-12-01", checkOut: "2026-12-04" } };
  const get = crm.get;
  crm.get = (id) => (id === guest.id ? guest : get.call(crm, id));
  try {
    await inEdition("hospitality", async () => {
      const welcome = proc({ leadAgent: "concierge", trigger: { type: "d365", d365: { event: "created" } } });
      const changes = proc({ leadAgent: "concierge", trigger: { type: "d365", d365: { event: "changed" } } });
      assert.equal(welcome.subject.type, "guest");
      saved = [welcome, changes];
      assert.deepEqual(await designerWatch.bookingArrived({ guestId: guest.id, event: "created" }), [{ scenarioId: welcome.id, missionId: "WF-B1" }]);
      assert.deepEqual([engine.started[0].guest.id, engine.started[0].trigger], [guest.id, "d365"]);
      assert.deepEqual(await designerWatch.bookingArrived({ guestId: guest.id, event: "created" }), [{ scenarioId: welcome.id, skipped: "already started for this booking" }]);
      assert.deepEqual((await designerWatch.bookingArrived({ guestId: guest.id, event: "changed" })).map((o) => o.missionId), ["WF-B2"]);
      assert.deepEqual((await designerWatch.bookingArrived({ guestId: guest.id, event: "changed" })).map((o) => o.skipped), ["already started for this booking"], "the same change told twice");
      guest.booking.checkOut = "2026-12-05";
      assert.deepEqual((await designerWatch.bookingArrived({ guestId: guest.id, event: "changed" })).map((o) => o.missionId), ["WF-B3"], "a new change");
      assert.equal(designerWatch.status(welcome).started[0].missionId, "WF-B1");
    });
    // Telecommunications has no bookings: one imported there starts nothing (its service orders do).
    saved = [proc({ trigger: { type: "d365", d365: { event: "created" } } })];
    assert.deepEqual(await designerWatch.bookingArrived({ guestId: guest.id, event: "created" }), []);
  } finally {
    crm.get = get;
  }
});

// ---------- versions ----------

const errorRoute = (handler) => async (req, res) => {
  try {
    res.json(await handler(req));
  } catch (error) {
    res.status(error.status ?? 500).json({ error: error.message });
  }
};

test("versions: every save keeps one (the last 25) with who saved it, and an earlier one is restored as a new version", async () => {
  const definition = (name) => ({ name, leadAgent: "operations", trigger: { type: "manual" }, subject: { type: "none" }, steps: [{ id: "s1", type: "task", agent: "operations", title: name, next: "" }] });
  const { scenario } = await designer.saveScenario(null, definition("Version 1"), { by: { name: "Mariam Al-Sulaiti" } });
  for (let n = 2; n <= 27; n++) await designer.saveScenario(scenario.id, definition(`Version ${n}`), { by: { name: "Hamad Saleh" } });
  const kept = await designer.versions(scenario.id);
  assert.equal(kept.length, 25);
  assert.deepEqual([kept[0].version, kept.at(-1).version, kept[0].savedBy, kept[0].definition.name], [27, 3, "Hamad Saleh", "Version 27"]);
  assert.equal(JSON.parse(fs.readFileSync(process.env.DESIGNER_VERSIONS_FILE, "utf8")).scenarios[scenario.id].length, 25, "kept in the local file without Azure SQL");

  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => ((req.identity = { kind: "user", name: "Mariam Al-Sulaiti", upn: "mariam@example.invalid" }), next()));
  registerVersions(app, { errorRoute, adminRoute: errorRoute, broadcast: () => {} });
  const server = app.listen(0);
  const base = `http://127.0.0.1:${server.address().port}/api/designer/scenarios/${scenario.id}`;
  try {
    const list = await (await fetch(`${base}/versions`)).json();
    assert.equal(list.length, 25);
    assert.deepEqual(list[0], { version: 27, savedAt: kept[0].savedAt, savedBy: "Hamad Saleh", name: "Version 27", steps: 1, trigger: { type: "manual", at: null }, current: true });
    const five = await (await fetch(`${base}/versions/5`)).json();
    assert.deepEqual([five.version, five.savedBy, five.definition.name], [5, "Hamad Saleh", "Version 5"]);
    assert.equal((await fetch(`${base}/versions/1`)).status, 404, "older ones are not kept");
    const restored = await (await fetch(`${base}/versions/5/restore`, { method: "POST" })).json();
    assert.deepEqual([restored.restored, restored.scenario.version, restored.scenario.name], [5, 28, "Version 5"]);
    assert.equal((await designer.versions(scenario.id))[0].savedBy, "Mariam Al-Sulaiti", "the person who restored it saved the new version");
    const trigger = await (await fetch(`${base}/trigger`)).json();
    assert.deepEqual(trigger, { type: "manual", text: "When someone runs it", armed: null, schedule: null, events: null, watch: null });
  } finally {
    server.close();
  }
});
