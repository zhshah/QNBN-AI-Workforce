// The NOC alert centre's escalation (server/noc/alert-escalation.js): policies matched by severity, source and order,
// levels that climb while nobody acknowledges (level 1 at once, the duty manager after 15 minutes), repeats with their
// limit, quiet hours that hold texts and calls below critical, who each kind of target reaches, the checks on a policy, a
// test that escalates nothing, and the 30-second loop driven by mock timers. Every delivery is a stub.
import { test, mock } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const DIR = fs.mkdtempSync(path.join(os.tmpdir(), "noc-alert-escalation-"));
for (const [key, value] of Object.entries({ ACS_ENDPOINT: "https://acs.example.invalid", VOICELIVE_ENDPOINT: "https://ai.example.invalid", EMBEDDING_ENDPOINT: "https://ai.example.invalid", SEARCH_ENDPOINT: "https://search.example.invalid", CHAT_DEPLOYMENT: "" })) process.env[key] ??= value;
delete process.env.SQL_SERVER;
delete process.env.SQL_DATABASE;
Object.assign(process.env, {
  NOC_DATA_DIR: DIR,
  NOC_ALERTS_FILE: path.join(DIR, "noc-alerts.json"),
  NOC_ESCALATION_FILE: path.join(DIR, "noc-escalation.json"),
  NOC_SHIFTS_FILE: path.join(DIR, "noc-shifts.json"),
  SETTINGS_FILE: path.join(DIR, "settings.json"),
  AUDIT_LOG_FILE: path.join(DIR, "audit-log.jsonl"),
  PLATFORM_EVENTS_FILE: path.join(DIR, "platform-events.json"),
  QNBN_FILE: path.join(DIR, "qnbn.json"),
  ACCESS_FILE: path.join(DIR, "access.json"),
  // Deliveries are stubs: the policies' notifications "go out" here as in the hosted app.
  NOC_ALERT_NOTIFY: "on",
});
process.on("exit", () => fs.rmSync(DIR, { recursive: true, force: true }));

const { config } = await import("../server/config.js");
const { settings } = await import("../server/settings.js");
const { platformEvents } = await import("../server/platform-events.js");
const { alertCentre } = await import("../server/noc/alert-centre.js");
const { alertEscalation, inQuietHours, MAX_REPEATS, policyMatches } = await import("../server/noc/alert-escalation.js");
const { shifts } = await import("../server/noc/shifts.js");
config.chat.deployment = "";

alertCentre.options.background = false;
const MIN = 60_000;
// Wednesday 25 November 2026, 10:00 in Doha: a day shift.
const T0 = Date.parse("2026-11-25T10:00:00+03:00");
const ADMIN = { kind: "person", id: "admin-1", name: "Test administrator" };
const PERSON = { kind: "person", id: "p-1", name: "Hamad Saleh" };

// Every channel is a stub that records what it was asked to send.
const sent = [];
const stub = (channel) => async (to, m, ctx) => {
  sent.push({ channel, to: to.label, subject: m.subject, text: m.text, test: Boolean(ctx?.test) });
  return { ok: true, detail: `${channel} stub` };
};
alertEscalation.senders = Object.fromEntries(["email", "sms", "whatsapp", "teams", "call"].map((c) => [c, stub(c)]));

// A rota whose people the channels reach by their own fields (no directory, no contacts).
const ROTA = {
  crews: ["A", "B", "C", "D"].map((id) => ({
    id,
    name: `Crew ${id}`,
    members: [
      { id: `${id}-dm`, name: `Duty manager ${id}`, role: "duty-manager", upn: `dm.${id.toLowerCase()}@example.com`, phone: "+97455500001" },
      { id: `${id}-eng`, name: `Engineer ${id}`, role: "engineer", upn: `eng.${id.toLowerCase()}@example.com`, phone: "+97455500002", onCall: true },
      { id: `${id}-lead`, name: `Lead ${id}`, role: "lead" },
    ],
  })),
  pattern: { dayStart: "07:00", nightStart: "19:00", rotation: ["A", "B", "C", "D"], anchorDate: "2026-11-24" },
};

async function fresh() {
  await Promise.all([alertCentre.load(), alertEscalation.load(), shifts.load()]);
  await alertCentre.reset();
  await alertEscalation.reset();
  await shifts.setRota(ROTA, ADMIN);
  platformEvents.resetForTests();
  sent.length = 0;
}
const raise = (fields = {}, now = T0) => alertCentre.raise({ title: "Link down on OLT-LUS-03 port 1/1/4", severity: "critical", source: { id: "SRC-ABC123", kind: "prometheus", name: "Prometheus" }, resource: { name: "OLT-LUS-03", site: "Lusail CO" }, check: "OLTPortDown", ...fields }, { now }).alert;
const notified = (id) => alertCentre.get(id).timeline.filter((t) => t.kind === "notified");

test("noc escalation: the built-in policies take critical and major alerts and the rest; the first enabled by order wins", async () => {
  await fresh();
  const list = alertEscalation.list();
  assert.deepEqual(list.map((p) => p.id), ["EP-000001", "EP-000002"]);
  assert.deepEqual(list[0].levels.map((l) => [l.name, l.afterMinutes]), [["On-call NOC engineer", 0], ["Duty NOC manager", 15], ["NOC management", 30]]);
  assert.deepEqual(list[1].levels.map((l) => l.name), ["On-call NOC engineer"]);
  assert.equal(list[0].autoTriage, true);
  const alert = (severity, kind = "prometheus") => ({ severity, source: { id: "SRC-1", kind }, tags: [], service: null });
  assert.equal(alertEscalation.match(alert("critical")).id, "EP-000001");
  assert.equal(alertEscalation.match(alert("major")).id, "EP-000001");
  assert.equal(alertEscalation.match(alert("minor")).id, "EP-000002");
  const { policy } = await alertEscalation.create({ name: "Zabbix power", order: 10, match: { sources: ["zabbix"], tags: ["power"] }, levels: [{ name: "Facilities", notify: [{ kind: "email", ref: "facilities@example.com" }], channels: ["email"] }] }, ADMIN);
  assert.equal(alertEscalation.match({ ...alert("minor", "zabbix"), tags: ["power"] }).id, policy.id);
  assert.equal(alertEscalation.match({ ...alert("minor", "zabbix"), tags: ["cooling"] }).id, "EP-000002");
  await alertEscalation.update(policy.id, { ...policy, enabled: false }, ADMIN);
  assert.equal(alertEscalation.match({ ...alert("minor", "zabbix"), tags: ["power"] }).id, "EP-000002", "a switched-off policy matches nothing");
  assert.equal(policyMatches({ services: ["FTTH Lusail"] }, { service: "ftth lusail" }), true);
  assert.equal(policyMatches({ severities: ["critical"] }, { severity: "major" }), false);
});

test("noc escalation: level 1 at once, the duty manager after 15 minutes, management after 30; acknowledging stops it", async () => {
  await fresh();
  const a = raise();
  assert.equal(await alertCentre.escalateDue(T0), 1);
  let v = alertCentre.get(a.id);
  assert.equal(v.status, "open");
  assert.equal(v.escalation.level, 1);
  assert.equal(v.escalation.levelName, "On-call NOC engineer");
  assert.equal(v.escalation.nextAt, new Date(T0 + 15 * MIN).toISOString());
  const engineer = shifts.shiftAt(T0).members.find((m) => m.role === "engineer");
  assert.deepEqual(sent.map((s) => `${s.channel}:${s.to}`).sort(), [`email:${engineer.name}`, `sms:${engineer.name}`].sort());
  const lines = notified(a.id).map((t) => t.text);
  assert.ok(lines.includes(`Notified ${engineer.name} by email · email stub`));
  assert.ok(lines.includes(`Notified ${engineer.name} by SMS · sms stub`));
  assert.ok(lines.includes(`Could not notify ${engineer.name} by Microsoft Teams: Not in Microsoft Entra ID, so Teams cannot reach them`), "a channel that can't reach someone says so");
  assert.ok(notified(a.id).every((t) => t.byKind === "system" && t.level === 1));
  assert.equal(await alertCentre.escalateDue(T0 + 10 * MIN), 0, "nothing is due yet");
  sent.length = 0;
  assert.equal(await alertCentre.escalateDue(T0 + 15 * MIN), 1);
  v = alertCentre.get(a.id);
  assert.equal(v.status, "escalated");
  assert.equal(v.escalation.level, 2);
  const dm = shifts.shiftAt(T0).dutyManager.name;
  assert.deepEqual([...new Set(sent.map((s) => s.to))], [dm]);
  assert.deepEqual(sent.map((s) => s.channel).sort(), ["call", "email", "sms"]);
  assert.match(sent.find((s) => s.channel === "sms").text, /Level 2, Duty NOC manager/);
  assert.ok(v.timeline.some((t) => t.kind === "escalated" && /Escalated to level 2 · Duty NOC manager: not acknowledged after 15 minutes/.test(t.text)));
  const escalated = platformEvents.recent({ types: ["alert.escalated"], correlationId: a.id });
  assert.equal(escalated.length, 1);
  assert.equal(escalated[0].data.level, 2);
  assert.equal(escalated[0].data.delivered, 3);
  // Level 3 names an Access management role nobody holds here: said, not silently skipped.
  sent.length = 0;
  await alertCentre.escalateDue(T0 + 30 * MIN);
  v = alertCentre.get(a.id);
  assert.equal(v.escalation.level, 3);
  assert.ok(v.timeline.some((t) => t.kind === "notified" && /Could not notify Operations supervisors/.test(t.text)));
  alertCentre.acknowledge(a.id, PERSON, { now: T0 + 31 * MIN });
  sent.length = 0;
  assert.equal(await alertCentre.escalateDue(T0 + 90 * MIN), 0);
  assert.equal(sent.length, 0, "an acknowledged alert is not escalated");
  assert.equal(alertCentre.get(a.id).escalation.stopped, true);
});

test("noc escalation: a level repeats every N minutes (at most 12 times); quiet hours hold texts and calls below critical", async () => {
  await fresh();
  const { policy } = await alertEscalation.create(
    { name: "Repeating", order: 1, match: { severities: ["major", "critical"] }, quietHours: { from: "09:00", to: "11:00" }, levels: [{ name: "Engineer", afterMinutes: 0, notify: [{ kind: "oncall", ref: "engineer" }], channels: ["email", "sms"], repeatMinutes: 5 }] },
    ADMIN,
  );
  assert.equal(inQuietHours(policy.quietHours, T0), true);
  const major = raise({ severity: "major" });
  await alertCentre.escalateDue(T0);
  assert.deepEqual(sent.map((s) => s.channel), ["email"], "the SMS is held at 10:00 for a major alert");
  assert.ok(notified(major.id).some((t) => t.held && /Held: quiet hours 09:00–11:00/.test(t.text)));
  sent.length = 0;
  const critical = raise({ severity: "critical", resource: { name: "OLT-LUS-04" } });
  await alertCentre.escalateDue(T0, { ids: [critical.id] });
  assert.deepEqual(sent.map((s) => s.channel).sort(), ["email", "sms"], "critical alerts are never held");
  // The repeats: every 5 minutes, MAX_REPEATS times, then no more.
  let fired = 0;
  for (let i = 1; i <= MAX_REPEATS + 3; i++) fired += await alertCentre.escalateDue(T0 + i * 5 * MIN, { ids: [critical.id] });
  assert.equal(fired, MAX_REPEATS);
  const v = alertCentre.get(critical.id);
  assert.equal(v.escalation.nextAt, null);
  assert.ok(v.timeline.some((t) => t.text.startsWith(`Reminder to level 1 · Engineer (${MAX_REPEATS} of ${MAX_REPEATS})`)));
});

test("noc escalation: who each kind of target reaches, and an AI agent is handed the alert to triage", async () => {
  await fresh();
  const t = await alertEscalation.targetsOf(
    [
      { kind: "oncall", ref: "engineer" },
      { kind: "duty-manager" },
      { kind: "role", ref: "lead", label: "Shift leads" },
      { kind: "email", ref: "noc-list@example.com", label: "NOC list" },
      { kind: "phone", ref: "+97444001234", label: "NOC hotline" },
      { kind: "agent", ref: "operations" },
      { kind: "agent", ref: "nobody" },
      { kind: "role", ref: "no-such-role", label: "Nobody's role" },
    ],
    { at: T0 },
  );
  const s = shifts.shiftAt(T0);
  assert.deepEqual(t.people.map((p) => p.name).sort(), s.members.map((m) => m.name).sort());
  assert.deepEqual(t.emails.map((e) => e.address), ["noc-list@example.com"]);
  assert.deepEqual(t.phones.map((p) => p.phone), ["+97444001234"]);
  assert.deepEqual(t.agents.map((a) => a.key), ["operations"]);
  assert.deepEqual(t.missing.map((m) => m.label).sort(), ["An AI agent (it triages the alert)", "Nobody's role"].sort());
  const a = raise({ severity: "minor" });
  const deliveries = await alertEscalation.deliver(alertCentre.get(a.id), { name: "Everyone", notify: [{ kind: "agent", ref: "operations" }, { kind: "email", ref: "noc-list@example.com" }], channels: ["email"] }, { now: T0 });
  assert.deepEqual(deliveries.map((d) => [d.channel, d.ok]), [["agent", true], ["email", true]]);
  assert.match(deliveries[0].to, /\(AI agent\)$/);
});

test("noc escalation: a policy is checked, a built-in one can't be deleted, and a test escalates nothing", async () => {
  await fresh();
  await assert.rejects(
    alertEscalation.create({ name: "x", match: { severities: ["huge"] }, ackMinutes: 0, levels: [{ notify: [{ kind: "email", ref: "not-an-address" }, { kind: "phone", ref: "12" }, { kind: "group", ref: "g" }], channels: ["pigeon"], repeatMinutes: 2 }, { afterMinutes: -1, notify: [] }] }, ADMIN),
    (e) =>
      e.status === 400 &&
      ["Name: 2 to 80", "Severities", "Acknowledge within", "an email address", "international form", "a group of Microsoft Entra ID", "channels are", "repeat every 5 minutes", "who is told"].every((s) => e.message.includes(s)),
  );
  await assert.rejects(alertEscalation.remove("EP-000001", ADMIN), (e) => e.status === 409);
  await assert.rejects(alertEscalation.update("EP-NOPE00", { name: "Nope" }, ADMIN), (e) => e.status === 404);
  const changed = await alertEscalation.update("EP-000002", { ...alertEscalation.get("EP-000002"), enabled: false }, ADMIN);
  assert.equal(changed.policy.enabled, false);
  assert.equal(changed.policy.builtIn, true);
  assert.equal(JSON.parse(fs.readFileSync(process.env.NOC_ESCALATION_FILE, "utf8")).policies.length, 2, "saved");
  const before = alertCentre.list({}).total;
  const { deliveries } = await alertEscalation.test("EP-000001", ADMIN, { now: T0 });
  assert.equal(alertCentre.list({}).total, before, "a test raises no alert");
  assert.ok(sent.length > 0 && sent.every((s) => s.test && /^Test · /.test(s.subject ?? s.text)));
  assert.deepEqual([...new Set(deliveries.map((d) => d.level))], [1, 2, 3]);
  const v = await alertEscalation.view();
  assert.deepEqual(v.channels.map((c) => c.id), ["email", "sms", "whatsapp", "teams", "call"]);
  assert.ok(v.channels.every((c) => typeof c.available === "boolean" && (c.available || c.why)));
  assert.deepEqual(v.notifyKinds.map((k) => k.kind), ["oncall", "duty-manager", "role", "person", "group", "email", "phone", "agent"]);
  assert.equal(v.agents[0].key, "operations");
});

test("noc escalation: escalating by hand tells the next level now; an acknowledged alert stays with its owner", async () => {
  await fresh();
  const a = raise();
  await alertCentre.escalateDue(T0);
  const up = await alertCentre.escalate(a.id, PERSON, { note: "Customer on the phone", now: T0 + 2 * MIN });
  assert.equal(up.status, "escalated");
  assert.equal(up.escalation.level, 2);
  assert.equal(up.escalation.stopped, false);
  assert.ok(up.timeline.some((t) => t.kind === "escalated" && t.text === "Escalated by Hamad Saleh to level 2 · Duty NOC manager: Customer on the phone"));
  const b = raise({ resource: { name: "OLT-LUS-07" } });
  alertCentre.acknowledge(b.id, PERSON, { now: T0 + MIN });
  const kept = await alertCentre.escalate(b.id, PERSON, { now: T0 + 3 * MIN });
  assert.equal(kept.status, "escalated");
  assert.equal(kept.escalation.stopped, true, "no automatic escalation after that");
  assert.equal(await alertCentre.escalateDue(T0 + 60 * MIN, { ids: [b.id] }), 0);
  const again = alertCentre.acknowledge(b.id, PERSON);
  assert.equal(again.status, "acknowledged");
  alertCentre.suppress(a.id, PERSON, { minutes: 30, reason: "Works" });
  await assert.rejects(alertCentre.escalate(a.id, PERSON), (e) => e.status === 409);
});

test("noc escalation: with notifying people off (a copy that is not the hosted app), nothing is sent and the alert says so", async () => {
  await fresh();
  await settings.save("noc.alerts", { notify: false });
  try {
    const a = raise();
    await alertCentre.escalateDue(T0);
    assert.equal(sent.length, 0, "nobody is paged");
    const note = notified(a.id).find((t) => t.held);
    assert.match(note.text, /^Could not notify .+: not sent: notifying people is off \(Admin › NOC & alerts › Notify people\)$/);
    assert.equal(alertCentre.get(a.id).escalation.level, 1, "the escalation still climbs, for the record");
    assert.equal((await alertEscalation.view()).notify.on, false);
    await alertEscalation.test("EP-000002", ADMIN, { now: T0 });
    assert.ok(sent.length > 0 && sent.every((s) => s.test), "a test from the console still goes out");
  } finally {
    await settings.reset("noc.alerts");
  }
});

test("noc escalation: the loop runs every 30 seconds by itself (mock timers) and stops", async (t) => {
  await fresh();
  t.mock.timers.enable({ apis: ["setInterval", "Date"], now: T0 });
  try {
    raise();
    alertEscalation.start();
    const settle = async () => {
      for (let i = 0; i < 40; i++) await new Promise((resolve) => setImmediate(resolve));
    };
    await settle();
    assert.equal(sent.length, 0, "nothing before the first turn");
    t.mock.timers.tick(30_000);
    await settle();
    assert.ok(sent.length > 0, "level 1 on the first turn");
    sent.length = 0;
    t.mock.timers.tick(14 * 60_000);
    await settle();
    assert.equal(sent.length, 0);
    t.mock.timers.tick(60_000);
    await settle();
    assert.ok(sent.some((s) => s.to === shifts.shiftAt(T0).dutyManager.name), "the duty manager at 15 minutes");
    alertEscalation.stop();
    sent.length = 0;
    t.mock.timers.tick(60 * 60_000);
    await settle();
    assert.equal(sent.length, 0, "stopped");
  } finally {
    alertEscalation.stop();
    mock.timers.reset();
  }
});
