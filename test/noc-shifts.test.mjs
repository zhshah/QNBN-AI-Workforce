// The NOC's shifts and on-call (server/noc/shifts.js, server/noc/shifts-routes.js): the default rota is the shift
// handover's four crews and duty managers on the same rotation, shifts start at 07:00 and 19:00 in the organisation's
// time zone (summer time too), an administrator's rota is checked and saved, a swap changes one shift, and the shift's
// workload splits the alerts' work between people and AI agents. Nothing here touches the real data folder.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const DIR = fs.mkdtempSync(path.join(os.tmpdir(), "noc-shifts-"));
for (const [key, value] of Object.entries({ ACS_ENDPOINT: "https://acs.example.invalid", VOICELIVE_ENDPOINT: "https://ai.example.invalid", EMBEDDING_ENDPOINT: "https://ai.example.invalid", SEARCH_ENDPOINT: "https://search.example.invalid", CHAT_DEPLOYMENT: "" })) process.env[key] ??= value;
delete process.env.SQL_SERVER;
delete process.env.SQL_DATABASE;
Object.assign(process.env, {
  NOC_DATA_DIR: DIR,
  NOC_SHIFTS_FILE: path.join(DIR, "noc-shifts.json"),
  NOC_ALERTS_FILE: path.join(DIR, "noc-alerts.json"),
  NOC_ESCALATION_FILE: path.join(DIR, "noc-escalation.json"),
  SETTINGS_FILE: path.join(DIR, "settings.json"),
  AUDIT_LOG_FILE: path.join(DIR, "audit-log.jsonl"),
  PLATFORM_EVENTS_FILE: path.join(DIR, "platform-events.json"),
  QNBN_FILE: path.join(DIR, "qnbn.json"),
  ACCESS_FILE: path.join(DIR, "access.json"),
});
process.on("exit", () => fs.rmSync(DIR, { recursive: true, force: true }));

const { config } = await import("../server/config.js");
const HO = await import("../server/noc/handover.js");
const { shifts, zoneTime, addDays } = await import("../server/noc/shifts.js");
const { workload } = await import("../server/noc/shifts-routes.js");

const MIN = 60_000;
const H = 60 * MIN;
const at = (text) => Date.parse(`${text}:00+03:00`);
const iso = (ms) => new Date(ms).toISOString();
// Wednesday 25 November 2026, 10:00 in Doha.
const NOW = at("2026-11-25T10:00");

test("noc shifts: the default rota is the shift handover's four crews and duty managers, on the same rotation", async () => {
  await shifts.load();
  await shifts.reset();
  const v = shifts.view({ now: NOW });
  assert.equal(v.source, "default");
  assert.equal(v.timeZone, "Asia/Qatar");
  assert.deepEqual(v.pattern, { dayStart: "07:00", nightStart: "19:00", rotation: ["A", "B", "C", "D"], anchorDate: HO.ROTA_ANCHOR });
  assert.deepEqual(v.crews.map((c) => c.id), HO.DUTY_MANAGERS.map((m) => m.crew));
  for (const [i, crew] of v.crews.entries()) {
    const dm = crew.members.filter((m) => m.role === "duty-manager");
    assert.equal(dm.length, 1, `${crew.name} has one duty NOC manager`);
    assert.equal(dm[0].name, HO.DUTY_MANAGERS[i].name);
    assert.ok(crew.members.some((m) => m.role === "engineer" && m.onCall), `${crew.name} has an on-call engineer`);
  }
  assert.equal(v.schedule.length, 14);
  assert.equal(v.schedule[0].date, "2026-11-25");
  for (const d of v.schedule) {
    const ho = HO.crewsOn(d.date);
    assert.equal(d.day, ho.day.crew, `${d.date} day`);
    assert.equal(d.night, ho.night.crew, `${d.date} night`);
  }
  // The handover's own idea of the shift under way matches.
  assert.equal(v.now.crew.id, HO.shiftAt(NOW).manager.crew);
  assert.equal(v.now.dutyManager.name, HO.shiftAt(NOW).manager.name);
});

test("noc shifts: day from 07:00 and night from 19:00 in the organisation's time zone, across midnight", async () => {
  await shifts.reset();
  const day = shifts.shiftAt(at("2026-11-25T07:00"));
  assert.equal(day.slot, "day");
  assert.equal(day.startsAt, iso(at("2026-11-25T07:00")));
  assert.equal(day.endsAt, iso(at("2026-11-25T19:00")));
  assert.equal(day.window, "07:00–19:00");
  assert.equal(shifts.shiftAt(at("2026-11-25T18:59")).slot, "day");
  const night = shifts.shiftAt(at("2026-11-25T19:00"));
  assert.equal(night.slot, "night");
  assert.equal(night.date, "2026-11-25");
  assert.equal(night.endsAt, iso(at("2026-11-26T07:00")));
  // 02:00 belongs to the night shift that started the evening before.
  const late = shifts.shiftAt(at("2026-11-26T02:00"));
  assert.equal(late.slot, "night");
  assert.equal(late.date, "2026-11-25");
  assert.equal(late.crew.id, night.crew.id);
  assert.equal(shifts.shiftAt(at("2026-11-26T06:59")).date, "2026-11-25");
  const next = shifts.nextShift(at("2026-11-25T10:00"));
  assert.equal(next.slot, "night");
  assert.equal(next.startsAt, iso(at("2026-11-25T19:00")));
  // Another zone, in summer time: 07:00 in London in July is 06:00 UTC.
  const zone = config.hotel.timeZone;
  try {
    config.hotel.timeZone = "Europe/London";
    const s = shifts.shiftAt(Date.parse("2026-07-01T08:00:00Z"));
    assert.equal(s.slot, "day");
    assert.equal(s.startsAt, "2026-07-01T06:00:00.000Z");
    assert.equal(s.endsAt, "2026-07-01T18:00:00.000Z");
    assert.equal(zoneTime("2026-01-15", 7 * 60, "Europe/London"), Date.parse("2026-01-15T07:00:00Z"));
  } finally {
    config.hotel.timeZone = zone;
  }
});

test("noc shifts: who is on shift and on call, and what an alert is stamped with", async () => {
  await shifts.reset();
  const s = shifts.shiftAt(NOW);
  assert.equal(s.onCall[0].role, "duty-manager");
  assert.ok(s.onCall.some((p) => p.role === "engineer"));
  const engineers = shifts.onCallAt(NOW, "engineer");
  assert.ok(engineers.length >= 1);
  assert.ok(engineers.every((m) => m.role === "engineer" && m.onCall));
  assert.deepEqual(shifts.stampAt(NOW), { crew: s.crew.name, crewId: s.crew.id, slot: "day", dutyManager: s.dutyManager.name });
  const sum = shifts.onCallSummary(NOW);
  assert.equal(sum.crew, s.crew.name);
  assert.deepEqual(sum.engineers, s.members.filter((m) => m.onCall && m.role !== "duty-manager").map((m) => m.name));
  assert.equal(shifts.member(s.members[1].id).crew.id, s.crew.id);
  assert.equal(shifts.member("nobody-here"), null);
});

test("noc shifts: an administrator's rota is checked, saved and read back; phones are masked for the others", async () => {
  await shifts.reset();
  const crew = (id, people) => ({ id, name: `Team ${id}`, members: people });
  const p = (name, role, extra = {}) => ({ name, role, ...extra });
  await assert.rejects(
    shifts.setRota({ crews: [crew("X", [p("A", "boss")])], pattern: { dayStart: "19:00", nightStart: "07:00", rotation: ["X", "Y"], anchorDate: "2026-13-40" } }),
    (e) => e.status === 400 && /role is engineer, lead or duty-manager/.test(e.message) && /day shift starts before/.test(e.message) && /Y is not a crew/.test(e.message) && /Rotation starts on/.test(e.message),
  );
  await assert.rejects(shifts.setRota({ crews: [crew("X", [p("Sam", "engineer", { phone: "12" })])], pattern: { dayStart: "06:00", nightStart: "18:00", rotation: ["X"], anchorDate: "2026-11-01" } }), /international form/);
  const rota = {
    crews: [
      crew("R", [p("Rana Duty", "duty-manager", { id: "r-dm", upn: "rana@example.com", phone: "+974 5555 0101" }), p("Raed Eng", "engineer", { id: "r-eng", phone: "+97455550102", onCall: true })]),
      crew("S", [p("Sara Duty", "duty-manager", { id: "s-dm" }), p("Saif Eng", "engineer", { id: "s-eng", onCall: true })]),
      crew("T", [p("Tala Duty", "duty-manager", { id: "t-dm" }), p("Tariq Eng", "lead", { id: "t-lead", onCall: true })]),
    ],
    pattern: { dayStart: "06:00", nightStart: "18:00", rotation: ["R", "S", "T"], anchorDate: "2026-11-24" },
  };
  const v = await shifts.setRota(rota, { name: "Test administrator", kind: "person" }, { now: NOW });
  assert.equal(v.source, "saved");
  assert.equal(v.updatedBy, "Test administrator");
  assert.equal(v.crews[0].members[0].phone, "+97455550101", "the administrator sees the numbers in full");
  const seen = shifts.view({ now: NOW });
  assert.equal(seen.crews[0].members[0].phone, "+974 •••• 0101");
  assert.equal(seen.crews[0].members[0].hasPhone, true);
  // Three crews: two days, two nights, two days off; 24 Nov is R's first day shift.
  assert.equal(shifts.crewOn("2026-11-24", "day").crew.id, "R");
  assert.equal(shifts.crewOn("2026-11-24", "night").crew.id, "T");
  assert.equal(shifts.crewOn("2026-11-26", "day").crew.id, "S");
  assert.equal(shifts.crewOn("2026-11-26", "night").crew.id, "R");
  assert.equal(shifts.shiftAt(at("2026-11-25T06:30")).slot, "day");
  // The masked numbers come back as they were saved when the rota is saved again from the console's view.
  await shifts.setRota({ crews: seen.crews, pattern: seen.pattern }, null, { now: NOW });
  assert.equal(shifts.crews()[0].members[0].phone, "+97455550101");
  const file = JSON.parse(fs.readFileSync(process.env.NOC_SHIFTS_FILE, "utf8"));
  assert.equal(file.version, 1);
  assert.equal(file.rota.crews.length, 3);
});

test("noc shifts: a swap changes one shift, with the reason; the rota's own crew puts it back", async () => {
  await shifts.reset();
  const date = addDays("2026-11-25", 1);
  const planned = shifts.crewOn(date, "night").crew.id;
  const other = ["A", "B", "C", "D"].find((c) => c !== planned);
  await assert.rejects(shifts.override({ date: "2026-02-30x", slot: "noon", crewId: "Z", reason: "" }, null, { now: NOW }), (e) => e.status === 400 && /Date/.test(e.message) && /Shift: day or night/.test(e.message) && /Crew/.test(e.message) && /Reason/.test(e.message));
  const v = await shifts.override({ date, slot: "night", crewId: other, reason: "Crew sick leave" }, { name: "Duty manager" }, { now: NOW });
  const row = v.schedule.find((d) => d.date === date);
  assert.equal(row.night, other);
  assert.equal(row.overridden, true);
  assert.equal(row.overrides.night.reason, "Crew sick leave");
  assert.equal(shifts.shiftAt(at(`${date}T21:00`)).crew.id, other);
  assert.equal(shifts.shiftAt(at(`${date}T21:00`)).overridden, true);
  const back = await shifts.override({ date, slot: "night", crewId: planned, reason: "Back on the rota" }, null, { now: NOW });
  assert.equal(back.schedule.find((d) => d.date === date).night, planned);
  assert.equal(back.schedule.find((d) => d.date === date).overridden, undefined);
});

test("noc shifts: this shift's workload splits the alerts' work between people and AI agents", async () => {
  await shifts.reset();
  const s = shifts.shiftAt(NOW);
  const engineer = s.members.find((m) => m.role === "engineer");
  const inShift = iso(NOW - 30 * MIN);
  const before = iso(Date.parse(s.startsAt) - H);
  const alerts = [
    { id: "AL-000001", status: "acknowledged", assignee: { kind: "person", id: engineer.id, name: engineer.name }, acknowledgedAt: inShift, acknowledgedBy: { kind: "person", id: engineer.id, name: engineer.name }, agent: { triage: "done", by: "Yousef", at: inShift, missionId: "WF-000001" } },
    { id: "AL-000002", status: "resolved", resolvedAt: inShift, resolvedBy: { kind: "agent", id: "operations", name: "Yousef" }, agent: { triage: "done", by: "Yousef", at: inShift } },
    { id: "AL-000003", status: "resolved", resolvedAt: before, resolvedBy: { kind: "person", name: "Someone earlier" } },
    { id: "AL-000004", status: "resolved", resolvedAt: inShift, resolvedBy: { kind: "source", name: "Prometheus" } },
  ];
  const w = workload({ now: NOW, alerts });
  assert.equal(w.shift.crew.id, s.crew.id);
  const me = w.people.find((p) => p.id === engineer.id);
  assert.deepEqual({ open: me.open, acknowledged: me.acknowledged, resolved: me.resolved }, { open: 1, acknowledged: 1, resolved: 0 });
  const yousef = w.agents.find((a) => a.name === "Yousef");
  assert.deepEqual({ triaged: yousef.triaged, resolved: yousef.resolved, missions: yousef.missions }, { triaged: 2, resolved: 1, missions: 1 });
  assert.deepEqual(w.split, { byPeople: 25, byAgents: 75, actions: { people: 1, agents: 3, total: 4 } });
  assert.ok(!w.people.some((p) => p.name === "Someone earlier"), "work before the shift is not this shift's");
});
