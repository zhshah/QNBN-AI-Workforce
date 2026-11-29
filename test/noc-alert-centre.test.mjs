// The NOC's Alert centre (server/noc/alert-centre.js): alerts deduplicated by their fingerprint, their lifecycle
// (acknowledge, assign, resolve with a code, reopen, comment, suppress, bulk), their SLA targets and breaches, the
// platform events they publish, the counts and summary, the NOC agent's rules triage with the network twin's impact, the
// bridges from the twin, the runbook alarms and platform health, and what is kept on disk. Nothing here sends a message,
// reaches Azure or touches the real data folder.
import { test } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const DIR = fs.mkdtempSync(path.join(os.tmpdir(), "noc-alert-centre-"));
for (const [key, value] of Object.entries({ ACS_ENDPOINT: "https://acs.example.invalid", VOICELIVE_ENDPOINT: "https://ai.example.invalid", EMBEDDING_ENDPOINT: "https://ai.example.invalid", SEARCH_ENDPOINT: "https://search.example.invalid", CHAT_DEPLOYMENT: "" })) process.env[key] ??= value;
delete process.env.SQL_SERVER;
delete process.env.SQL_DATABASE;
Object.assign(process.env, {
  NOC_DATA_DIR: DIR,
  NOC_ALERTS_FILE: path.join(DIR, "noc-alerts.json"),
  NOC_ESCALATION_FILE: path.join(DIR, "noc-escalation.json"),
  NOC_SHIFTS_FILE: path.join(DIR, "noc-shifts.json"),
  NOC_SOURCES_FILE: path.join(DIR, "noc-sources.json"),
  SETTINGS_FILE: path.join(DIR, "settings.json"),
  AUDIT_LOG_FILE: path.join(DIR, "audit-log.jsonl"),
  PLATFORM_EVENTS_FILE: path.join(DIR, "platform-events.json"),
  QNBN_FILE: path.join(DIR, "qnbn.json"),
  ACCESS_FILE: path.join(DIR, "access.json"),
  // Deliveries are stubs: the policies' notifications "go out" here as in the hosted app.
  NOC_ALERT_NOTIFY: "on",
});
process.on("exit", () => fs.rmSync(DIR, { recursive: true, force: true }));

const DATA = path.join(import.meta.dirname, "..", "data");
const LIVE = ["noc-alerts.json", "noc-escalation.json", "noc-shifts.json"].map((f) => path.join(DATA, f));
const mtimes = () => LIVE.map((f) => (fs.existsSync(f) ? fs.statSync(f).mtimeMs : null));
const liveBefore = mtimes();

const { config } = await import("../server/config.js");
const { settings } = await import("../server/settings.js");
const { platformEvents } = await import("../server/platform-events.js");
const { alertCentre, enrichResource } = await import("../server/noc/alert-centre.js");
const { alertEscalation } = await import("../server/noc/alert-escalation.js");
const { shifts } = await import("../server/noc/shifts.js");
const { connectBridges, TWIN_SEVERITY } = await import("../server/noc/alert-bridges.js");
const { triageAlert } = await import("../server/noc/alert-centre-playbooks.js");
const { NETWORK } = await import("../server/network-twin.js");
config.chat.deployment = "";

// Nothing starts by itself (escalations and triage are run by the tests) and nothing is delivered.
alertCentre.options.background = false;
const sent = [];
alertEscalation.senders = Object.fromEntries(["email", "sms", "whatsapp", "teams", "call"].map((c) => [c, async (to) => (sent.push({ channel: c, to: to.label }), { ok: true, detail: "stub" })]));

const MIN = 60_000;
const T0 = Date.parse("2026-11-25T10:00:00+03:00");
const PERSON = { kind: "person", id: "11111111-2222-3333-4444-555555555555", name: "Hamad Saleh", upn: "hamad.saleh@example.com" };
const SRC = { id: "SRC-ABC123", kind: "prometheus", name: "Prometheus (production)" };
const raise = (fields = {}, now = T0) => alertCentre.raise({ title: "Link down on OLT-LUS-03 port 1/1/4", severity: "critical", source: SRC, resource: { name: "OLT-LUS-03", site: "Lusail CO", segment: "LUS-WB-02" }, check: "OLTPortDown", ...fields }, { now });
const kinds = (a) => a.timeline.map((t) => t.kind);

async function fresh() {
  await Promise.all([alertCentre.load(), shifts.load(), alertEscalation.load()]);
  await alertCentre.reset();
  await alertEscalation.reset();
  await shifts.reset();
  await settings.reset("noc.alerts").catch(() => {});
  platformEvents.resetForTests();
  sent.length = 0;
}

test("noc alerts: an open alert that fires again counts, it never doubles; another fingerprint is another alert", async () => {
  await fresh();
  const first = raise();
  assert.equal(first.created, true);
  assert.match(first.alert.id, /^AL-[0-9A-F]{6}$/);
  assert.equal(first.alert.status, "open");
  assert.equal(first.alert.fingerprint, "SRC-ABC123:olt-lus-03:oltportdown");
  assert.deepEqual(first.alert.resource, { name: "OLT-LUS-03", type: "olt", site: "Lusail CO", segment: "LUS-WB-02" });
  assert.deepEqual(first.alert.links, { incidentId: null, missionId: null, caseId: null, changeId: null, ticketId: null });
  assert.ok(first.alert.shift?.crew && first.alert.shift.dutyManager, "stamped with the shift");
  const again = raise({}, T0 + MIN);
  const third = raise({ description: "Still down" }, T0 + 2 * MIN);
  assert.equal(again.created, false);
  assert.equal(third.alert.id, first.alert.id);
  assert.equal(third.alert.count, 3);
  assert.equal(third.alert.lastSeenAt, new Date(T0 + 2 * MIN).toISOString());
  assert.equal(third.alert.description, "Still down");
  const full = alertCentre.get(first.alert.id);
  assert.deepEqual(kinds(full), ["raised", "repeated"], "the repeats are one timeline entry");
  assert.match(full.timeline[1].text, /3 times/);
  const other = raise({ resource: { name: "OLT-LUS-04" } }, T0 + 3 * MIN);
  assert.equal(other.created, true);
  assert.notEqual(other.alert.id, first.alert.id);
  assert.equal(alertCentre.list({}).total, 2);
  // A list carries the last three timeline entries, an alert in full all of them.
  for (let i = 0; i < 4; i++) alertCentre.comment(first.alert.id, PERSON, { text: `Note ${i}`, now: T0 + 4 * MIN });
  assert.equal(alertCentre.list({ q: first.alert.id }).alerts[0].timeline.length, 3);
  assert.equal(alertCentre.get(first.alert.id).timeline.length, 6);
});

test("noc alerts: a repeat with a higher severity raises it and moves it under the policy for that severity", async () => {
  await fresh();
  const a = raise({ severity: "warning" }).alert;
  assert.equal(a.escalation.policyId, "EP-000002");
  assert.equal(a.sla.ackMinutes, 240);
  const b = raise({ severity: "critical" }, T0 + MIN).alert;
  assert.equal(b.id, a.id);
  assert.equal(b.severity, "critical");
  assert.equal(b.escalation.policyId, "EP-000001");
  assert.equal(b.sla.ackMinutes, 15);
  assert.ok(alertCentre.get(a.id).timeline.some((t) => /Severity raised to Critical \(it was Warning\)/.test(t.text)));
});

test("noc alerts: acknowledge, assign, resolve with a code, reopen, comment and suppress, with their checks", async () => {
  await fresh();
  const { alert } = raise();
  const acked = alertCentre.acknowledge(alert.id, PERSON, { note: "On it", now: T0 + 4 * MIN });
  assert.equal(acked.status, "acknowledged");
  assert.deepEqual(acked.acknowledgedBy, { name: "Hamad Saleh", kind: "person", id: PERSON.id });
  assert.equal(acked.escalation.stopped, true);
  assert.equal(acked.escalation.nextAt, null);
  assert.equal(alertCentre.acknowledge(alert.id, PERSON).acknowledgedAt, acked.acknowledgedAt, "a second press changes nothing");
  const engineer = shifts.shiftAt(T0).members.find((m) => m.role === "engineer");
  const assigned = await alertCentre.assign(alert.id, { kind: "person", id: engineer.id }, PERSON);
  assert.deepEqual(assigned.assignee, { kind: "person", id: engineer.id, name: engineer.name, upn: engineer.upn ?? null });
  const mine = await alertCentre.assign(alert.id, { kind: "person", id: "me" }, PERSON);
  assert.equal(mine.assignee.name, "Hamad Saleh");
  await assert.rejects(alertCentre.assign(alert.id, { kind: "person", id: "nobody-at-all" }, PERSON), (e) => e.status === 400);
  await assert.rejects(alertCentre.assign(alert.id, { kind: "robot", id: "x" }, PERSON), (e) => e.status === 400);
  assert.throws(() => alertCentre.resolve(alert.id, PERSON, { code: "whatever" }), (e) => e.status === 400);
  const resolved = alertCentre.resolve(alert.id, PERSON, { code: "false-positive", note: "Port flapped during a card swap", now: T0 + 30 * MIN });
  assert.equal(resolved.status, "resolved");
  assert.deepEqual(resolved.resolution, { code: "false-positive", note: "Port flapped during a card swap" });
  assert.equal(resolved.resolvedBy.kind, "person");
  assert.throws(() => alertCentre.resolve(alert.id, PERSON, { code: "fixed" }), (e) => e.status === 409);
  assert.throws(() => alertCentre.acknowledge(alert.id, PERSON), (e) => e.status === 409);
  const reopened = alertCentre.reopen(alert.id, PERSON, { note: "Back again", now: T0 + 40 * MIN });
  assert.equal(reopened.status, "open");
  assert.equal(reopened.acknowledgedAt, null);
  assert.equal(reopened.resolution, null);
  assert.equal(reopened.escalation.stopped, false);
  assert.equal(reopened.sla.ackDueAt, new Date(T0 + 55 * MIN).toISOString(), "the targets start again");
  assert.throws(() => alertCentre.reopen(alert.id, PERSON), (e) => e.status === 409);
  assert.throws(() => alertCentre.comment(alert.id, PERSON, { text: "  " }), (e) => e.status === 400);
  assert.throws(() => alertCentre.suppress(alert.id, PERSON, { minutes: 2, reason: "x" }), (e) => e.status === 400);
  assert.throws(() => alertCentre.suppress(alert.id, PERSON, { minutes: 60, reason: "" }), (e) => e.status === 400);
  const quiet = alertCentre.suppress(alert.id, PERSON, { minutes: 60, reason: "Maintenance window PW-2310", now: T0 + 41 * MIN });
  assert.equal(quiet.status, "suppressed");
  assert.equal(quiet.suppressReason, "Maintenance window PW-2310");
  assert.equal(raise({}, T0 + 42 * MIN).alert.count, 2, "repeats are counted while suppressed");
  assert.throws(() => alertCentre.get("AL-000000") ?? alertCentre.acknowledge("AL-000000", PERSON), (e) => e.status === 404);
  // The suppression ends by itself: open again, its escalation from the start.
  await alertCentre.escalateDue(T0 + 102 * MIN, { ids: [alert.id] });
  const after = alertCentre.get(alert.id);
  assert.equal(after.status, "open");
  assert.equal(after.escalation.level, 1, "level 1 is told as soon as it is open again");
  assert.deepEqual([...new Set(kinds(after))].sort(), ["acknowledged", "assigned", "comment", "notified", "raised", "reopened", "repeated", "resolved", "suppressed"].sort());
});

test("noc alerts: the source resolves what it clears; one that fires again soon reopens, later it is a new alert", async () => {
  await fresh();
  const { alert } = raise();
  const done = alertCentre.resolveByFingerprint(alert.fingerprint, { by: { kind: "source", name: SRC.name, id: SRC.id }, now: T0 + 5 * MIN });
  assert.equal(done.status, "resolved");
  assert.deepEqual(done.resolution, { code: "auto-cleared", note: null });
  assert.equal(done.resolvedBy.kind, "source");
  assert.equal(alertCentre.resolveByFingerprint(alert.fingerprint), null, "nothing open to resolve");
  const back = raise({}, T0 + 8 * MIN);
  assert.equal(back.reopened, true);
  assert.equal(back.alert.id, alert.id);
  assert.equal(back.alert.status, "open");
  assert.match(alertCentre.get(alert.id).timeline.at(-1).text, /Fired again 3 minutes after it was resolved: reopened/);
  alertCentre.resolveByFingerprint(alert.fingerprint, { now: T0 + 10 * MIN });
  const later = raise({}, T0 + 25 * MIN);
  assert.equal(later.created, true);
  assert.notEqual(later.alert.id, alert.id);
  // Resolved alerts close after the setting's hours; closed ones never reopen by themselves.
  await alertCentre.escalateDue(T0 + 25 * MIN + 24 * 60 * MIN);
  assert.equal(alertCentre.get(alert.id).status, "closed");
  assert.ok(alertCentre.get(alert.id).closedAt);
});

test("noc alerts: SLA targets come from the policy or the settings, and a miss is flagged", async () => {
  await fresh();
  await settings.save("noc.alerts", { sla: [{ severity: "minor", ackMinutes: 45, resolveMinutes: 600 }] });
  const minor = raise({ severity: "minor", resource: { name: "OLT-LUS-05" } }).alert;
  assert.equal(minor.sla.ackDueAt, new Date(T0 + 45 * MIN).toISOString());
  assert.equal(minor.sla.resolveDueAt, new Date(T0 + 600 * MIN).toISOString());
  const { policy } = await alertEscalation.create({ name: "Lusail fibre", order: 10, match: { severities: ["critical"], sources: ["prometheus"] }, ackMinutes: 5, resolveMinutes: 60, levels: [{ name: "On-call", afterMinutes: 0, notify: [{ kind: "oncall", ref: "engineer" }], channels: ["email"] }] });
  const critical = raise().alert;
  assert.equal(critical.escalation.policyId, policy.id);
  assert.equal(critical.sla.ackDueAt, new Date(T0 + 5 * MIN).toISOString());
  assert.equal(critical.sla.ackBreached, false);
  assert.equal(alertCentre.view(alertCentre.raw(critical.id), { now: T0 + 6 * MIN }).sla.ackBreached, true, "the view knows at once");
  await alertCentre.escalateDue(T0 + 61 * MIN);
  const after = alertCentre.get(critical.id);
  assert.equal(after.sla.ackBreached, true);
  assert.equal(after.sla.resolveBreached, true);
  assert.ok(after.timeline.some((t) => t.text === "Not acknowledged within the 5-minute target"));
  assert.ok(after.timeline.some((t) => t.text === "Not resolved within the 60-minute target"));
  assert.equal(alertCentre.counts(null, T0 + 61 * MIN).breached, 2);
  // Acknowledged in time is not a breach.
  const ok = raise({ resource: { name: "OLT-LUS-09" } }, T0).alert;
  alertCentre.acknowledge(ok.id, PERSON, { now: T0 + 2 * MIN });
  assert.equal(alertCentre.view(alertCentre.raw(ok.id), { now: T0 + 30 * MIN }).sla.ackBreached, false);
});

test("noc alerts: raised, acknowledged, assigned, escalated, suppressed, resolved and reopened are platform events", async () => {
  await fresh();
  const { alert } = raise();
  await alertCentre.assign(alert.id, { kind: "agent", id: "operations" }, PERSON);
  await alertCentre.escalate(alert.id, PERSON, { note: "Needs the duty manager", now: T0 + MIN });
  alertCentre.acknowledge(alert.id, PERSON, { now: T0 + 2 * MIN });
  alertCentre.suppress(alert.id, PERSON, { minutes: 30, reason: "Maintenance" });
  alertCentre.resolve(alert.id, PERSON, { code: "fixed", now: T0 + 3 * MIN });
  alertCentre.reopen(alert.id, PERSON);
  const events = platformEvents.recent({ types: ["alert.*"], correlationId: alert.id }).reverse();
  assert.deepEqual(events.map((e) => e.type), ["alert.raised", "alert.assigned", "alert.escalated", "alert.acknowledged", "alert.suppressed", "alert.resolved", "alert.reopened"]);
  const raised = events[0];
  assert.equal(raised.data.alertId, alert.id);
  assert.equal(raised.data.severity, "critical");
  assert.equal(raised.data.source, SRC.name);
  assert.equal(raised.data.resource, "OLT-LUS-03");
  assert.equal(raised.data.policy, "Critical and major alerts");
  assert.equal(raised.subject.id, alert.id);
  assert.equal(events[2].data.level, 1);
  assert.equal(events[2].data.manual, true);
  assert.equal(events[3].data.by, "Hamad Saleh");
  assert.equal(events[3].data.byKind, "person");
  assert.equal(events[5].data.code, "fixed");
  assert.equal(events[5].data.minutes, 3);
  for (const type of ["alert.raised", "alert.acknowledged", "alert.escalated", "alert.resolved"]) {
    const def = platformEvents.type(type);
    assert.ok(def?.defined && def.sample && def.fields.some((f) => f.key === "alertId"), `${type} is in the catalog with fields and a sample`);
  }
});

test("noc alerts: the list filters, the counts, the summary and an alert raised by hand", async () => {
  await fresh();
  const a = raise().alert;
  const b = raise({ severity: "minor", resource: { name: "CO-WK" }, title: "Rectifier on battery", check: "rect" }).alert;
  const c = raise({ severity: "warning", resource: { name: "WB-MS-01" }, title: "Loss rising", check: "loss" }).alert;
  await alertCentre.assign(a.id, { kind: "person", id: "me" }, PERSON);
  alertCentre.acknowledge(b.id, PERSON);
  alertCentre.resolve(c.id, PERSON, { code: "fixed", now: T0 + MIN });
  assert.deepEqual(enrichResource({ name: "co-wk" }), { name: "co-wk", type: "site", site: "Al Wakrah CO", segment: null });
  assert.equal(alertCentre.get(c.id).resource.type, "segment");
  const me = { id: PERSON.id, upn: PERSON.upn, name: PERSON.name };
  const counts = alertCentre.counts(me, T0 + 2 * MIN);
  assert.deepEqual({ open: counts.open, acknowledged: counts.acknowledged, active: counts.active, resolved24h: counts.resolved24h, critical: counts.critical, mine: counts.mine }, { open: 1, acknowledged: 1, active: 2, resolved24h: 1, critical: 1, mine: 1 });
  assert.deepEqual(alertCentre.list({ status: "open,acknowledged" }).alerts.map((x) => x.id), [a.id, b.id], "the most severe first");
  assert.deepEqual(alertCentre.list({ severity: "warning" }).alerts.map((x) => x.id), [c.id]);
  assert.deepEqual(alertCentre.list({ assignee: "me" }, me).alerts.map((x) => x.id), [a.id]);
  assert.deepEqual(alertCentre.list({ q: "rectifier" }).alerts.map((x) => x.id), [b.id]);
  assert.deepEqual(alertCentre.list({ source: "prometheus", status: "active" }).alerts.map((x) => x.id).sort(), [a.id, b.id].sort());
  assert.equal(alertCentre.list({ limit: 1 }).alerts.length, 1);
  const sum = alertCentre.summary(me, { now: T0 + 2 * MIN });
  assert.deepEqual(sum.bySeverity.map((s) => s.open), [1, 0, 1, 0, 0]);
  assert.equal(sum.bySource[0].id, SRC.id);
  assert.equal(sum.trend.length, 24);
  assert.equal(sum.today.raised, 3);
  assert.equal(sum.today.resolved, 1);
  assert.ok(sum.onCall.crew && sum.onCall.dutyManager);
  assert.throws(() => alertCentre.createManual({ title: "x", severity: "critical" }, PERSON), (e) => e.status === 400);
  assert.throws(() => alertCentre.createManual({ title: "Generator test", severity: "huge" }, PERSON), (e) => e.status === 400);
  assert.throws(() => alertCentre.createManual({ title: "Generator test", severity: "minor", resource: { type: "spaceship" } }, PERSON), (e) => e.status === 400);
  const manual = alertCentre.createManual({ title: "Generator on test run", severity: "minor", resource: { name: "CO-RY" }, tags: ["Power"] }, PERSON, { now: T0 }).alert;
  assert.equal(manual.source.id, "manual");
  assert.deepEqual(manual.tags, ["power"]);
  assert.equal(manual.timeline[0].byKind, "person");
  assert.equal(manual.timeline[0].by, "Hamad Saleh");
  // Bulk: what can be done is done, the rest is said.
  const bulk = await alertCentre.bulk({ ids: [a.id, manual.id, "AL-FFFFFF"], action: "acknowledge" }, PERSON);
  assert.deepEqual(bulk.alerts.map((x) => x.status), ["acknowledged", "acknowledged"]);
  assert.deepEqual(bulk.errors.map((e) => e.id), ["AL-FFFFFF"]);
  await assert.rejects(alertCentre.bulk({ ids: [a.id], action: "resolve" }, PERSON), (e) => e.status === 400);
});

test("noc alerts: the NOC agent's triage works out the impact from the network twin and gives it to the on-call engineer", async () => {
  await fresh();
  const cable = NETWORK.segments.find((s) => s.id === "LUS-WB-02");
  const { alert } = raise();
  assert.equal(alert.agent.triage, "pending");
  const after = await triageAlert(alert.id, { auto: true, mission: false, runbook: false, now: T0 });
  assert.equal(after.agent.triage, "done");
  assert.equal(after.agent.by, "Yousef");
  assert.equal(after.agent.source, "rules");
  const riding = NETWORK.circuits.filter((c) => c.path.includes(cable.id));
  assert.equal(after.agent.impact.circuits, riding.length);
  assert.equal(after.agent.impact.critical, riding.filter((c) => c.criticality === "critical").length);
  assert.match(after.agent.summary, /Critical alert on OLT-LUS-03/);
  assert.match(after.agent.summary, new RegExp(`${riding.length} circuits`));
  assert.ok(after.agent.recommendation);
  const engineer = shifts.onCallAt(Date.now()).find((m) => m.role === "engineer");
  assert.equal(after.assignee.id, engineer.id, "the built-in policy gives it to the on-call engineer");
  assert.equal(after.assignee.kind, "person");
  const agentEntry = after.timeline.find((t) => t.kind === "agent");
  assert.equal(agentEntry.byKind, "agent");
  assert.match(agentEntry.text, /^Yousef triaged it/);
  // An alert on a resource the twin doesn't know: said plainly.
  const unknown = raise({ resource: { name: "srv-billing-07" }, severity: "info", title: "Disk 81% full", check: "disk" }).alert;
  const told = await triageAlert(unknown.id, { mission: false, runbook: false });
  assert.match(told.agent.summary, /is not on the network twin/);
  assert.equal(told.agent.impact.circuits, 0);
});

test("noc alerts: bridges: twin incidents open and resolve alerts, runbook alarms raise them, platform health only when switched on", async () => {
  await fresh();
  const twin = new EventEmitter();
  const alarms = new EventEmitter();
  const health = new EventEmitter();
  const records = { incidents: () => [{ id: "MI-26-41", twinId: "NI-ABC123", title: "Fibre cut on LUS-WB-02" }] };
  const stop = connectBridges({ networkTwin: twin, networkAlarms: alarms, systemHealth: health, records });
  try {
    const incident = { id: "NI-ABC123", kind: "cut", target: "LUS-WB-02", title: "Fibre cut on LUS-WB-02 at 12.4 km", km: 12.4, status: "active", alarm: "CRITICAL ALARM · RFTS/OTDR: LOS on trunk LUS-WB-02" };
    twin.emit("incident", { type: "opened", incident });
    let a = alertCentre.list({ source: "network-twin" }).alerts[0];
    assert.equal(a.severity, TWIN_SEVERITY.cut);
    assert.equal(a.fingerprint, "network-twin:LUS-WB-02:cut");
    assert.deepEqual(a.resource, { name: "LUS-WB-02", type: "segment", site: "Lusail CO", segment: "LUS-WB-02" });
    assert.equal(a.links.incidentId, "MI-26-41");
    twin.emit("incident", { type: "updated", incident: { ...incident, missionId: "WF-1A2B3C", runbook: "Fibre cut: restore the trunk" } });
    a = alertCentre.get(a.id);
    assert.equal(a.links.missionId, "WF-1A2B3C");
    assert.match(a.timeline.at(-1).text, /mission WF-1A2B3C/);
    const detail = await alertCentre.detail(a.id);
    assert.deepEqual(detail.incident, { id: "MI-26-41", title: "Fibre cut on LUS-WB-02", status: "open" });
    // The twin's own alarm is its incident's alert; any other runbook alarm raises one.
    alarms.emit("alarm", { id: "ALM-000001", channel: "twin", text: incident.alarm, severity: "critical" });
    alarms.emit("alarm", { id: "ALM-000002", channel: "tmf", text: "MAJOR ALARM · equipment failure: OLT card 4 · CO-LS", severity: "major", from: "NMS", channelLabel: "the TMF642 alarm API", meta: { alarmedObject: "CO-LS", probableCause: "equipmentFailure", sourceSystemId: "Nokia NSP" }, missionId: "WF-9F9F9F", scenarioName: "OLT card failure", status: "started" });
    alarms.emit("alarm", { id: "ALM-000003", channel: "tmf", text: "MAJOR ALARM · equipment failure: OLT card 4 · CO-LS", severity: "major", meta: { alarmedObject: "CO-LS", probableCause: "equipmentFailure", sourceSystemId: "Nokia NSP" } });
    const tmf = alertCentre.list({ source: "tmf642" }).alerts;
    assert.equal(tmf.length, 1, "the same TMF642 alarm twice is one alert");
    assert.equal(tmf[0].count, 2);
    assert.equal(tmf[0].source.name, "TMF642 · Nokia NSP");
    assert.equal(tmf[0].resource.site, "Lusail CO");
    assert.equal(tmf[0].links.missionId, "WF-9F9F9F");
    assert.equal(tmf[0].title, "equipment failure: OLT card 4 · CO-LS");
    assert.equal(alertCentre.list({ source: "network-alarms" }).total, 1, "the twin's own alarm raised nothing more");
    // Repaired on the twin: resolved by the source.
    twin.emit("incident", { type: "resolved", incident: { ...incident, status: "resolved" } });
    a = alertCentre.get(a.id);
    assert.equal(a.status, "resolved");
    assert.equal(a.resolvedBy.kind, "source");
    assert.equal(a.resolution.code, "fixed");
    // Platform health: off by default, on when an administrator says so.
    const down = { id: "SH-1", check: "sql", service: "Azure SQL Database", group: "data", severity: "critical", detail: "No answer in 25 seconds" };
    health.emit("incident", { incident: down, kind: "open" });
    assert.equal(alertCentre.list({ source: "platform" }).total, 0);
    await settings.save("noc.alerts", { bridgePlatform: true });
    health.emit("incident", { incident: down, kind: "open" });
    assert.equal(alertCentre.list({ source: "platform", status: "active" }).total, 1);
    health.emit("incident", { incident: { ...down, recoveryDetail: "Answering again" }, kind: "recovery" });
    assert.equal(alertCentre.list({ source: "platform", status: "active" }).total, 0);
    // Switched off in Admin: the twin raises nothing.
    await settings.save("noc.alerts", { bridgeTwin: false });
    twin.emit("incident", { type: "opened", incident: { ...incident, id: "NI-DEF456", kind: "dig" } });
    assert.equal(alertCentre.list({ source: "network-twin", status: "active" }).total, 0);
  } finally {
    stop();
  }
});

test("noc alerts: kept on disk; the real data folder is untouched", async () => {
  await fresh();
  const { alert } = raise();
  await alertCentre.flush();
  const file = JSON.parse(fs.readFileSync(process.env.NOC_ALERTS_FILE, "utf8"));
  assert.equal(file.version, 1);
  assert.equal(file.alerts[0].id, alert.id);
  assert.equal(file.alerts[0].fingerprint, alert.fingerprint);
  assert.deepEqual(mtimes(), liveBefore);
});
