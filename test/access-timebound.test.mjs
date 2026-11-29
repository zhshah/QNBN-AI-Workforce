// Time-bound role assignments (Access management): an assignment may start later (scheduled) and end by itself; a role
// applies only inside its window, the last active Global Administrator can't be ended or shortened, PATCH extends,
// shortens or ends one, and the sweeper records each scheduled start and each end by itself once, reminds before the end
// and emails the people concerned. Every file is a temporary one and the clock is mocked.
import { mock, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

for (const [key, value] of Object.entries({ ACS_ENDPOINT: "https://acs.example.invalid", VOICELIVE_ENDPOINT: "https://ai.example.invalid", EMBEDDING_ENDPOINT: "https://ai.example.invalid", SEARCH_ENDPOINT: "https://search.example.invalid", CHAT_DEPLOYMENT: "" })) process.env[key] ??= value;
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "access-timebound-"));
const id = (n) => `eeeeeeee-0000-4000-8000-${String(n).padStart(12, "0")}`;
const [ADMIN, MARIAM, HAMAD, FATIMA, OMAR] = [1, 2, 3, 4, 5].map(id);
const SHIFT = id(10);
Object.assign(process.env, {
  AZURE_TENANT_ID: "bbbbbbbb-0000-4000-8000-000000000000",
  ACCESS_REQUIRE_SIGN_IN: "on",
  ACCESS_ADMINS: "aisha@contoso.test",
  ACCESS_FILE: path.join(scratch, "access.json"),
  DIRECTORY_FILE: path.join(scratch, "directory.json"),
  SETTINGS_FILE: path.join(scratch, "settings.json"),
  AUDIT_LOG_STORE: "file",
  AUDIT_LOG_FILE: path.join(scratch, "audit-log.jsonl"),
});
for (const key of ["DIRECTORY_SNAPSHOT_FILE", "SQL_SERVER", "SQL_DATABASE"]) delete process.env[key];
process.on("exit", () => fs.rmSync(scratch, { recursive: true, force: true }));

const user = (uid, name, upn) => ({ id: uid, displayName: name, userPrincipalName: upn, mail: upn, jobTitle: null, department: null, accountEnabled: true, userType: "Member" });
fs.writeFileSync(
  process.env.DIRECTORY_FILE,
  JSON.stringify({
    version: 1,
    source: "live",
    syncedAt: "2026-11-01T00:00:00.000Z",
    users: [user(ADMIN, "Aisha Al-Thani", "aisha@contoso.test"), user(MARIAM, "Mariam Noor", "mariam@contoso.test"), user(HAMAD, "Hamad Saleh", "hamad@contoso.test"), user(FATIMA, "Fatima Rahman", "fatima@contoso.test"), user(OMAR, "Omar Haddad", "omar@contoso.test")],
    groups: [{ id: SHIFT, displayName: "NOC Shift A", description: null, mail: "noc-shift-a@contoso.test", securityEnabled: true, kind: "Security", memberIds: [OMAR], otherMembers: 0 }],
  }),
);

const { directory } = await import("../server/directory.js");
const { access, ruleFor } = await import("../server/access.js");
const { settings } = await import("../server/settings.js");
const routes = await import("../server/routes/access-assignments.js");
await directory.load();
await access.load();
await settings.load();

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
// 28 Nov 2026 12:00 UTC: 15:00 in the organisation's time zone (Asia/Qatar).
const T0 = Date.parse("2026-11-28T12:00:00.000Z");
const at = (ms) => new Date(ms).toISOString();
const person = (uid) => {
  const u = directory.user(uid);
  return { kind: "signed-in", id: uid, oid: uid, upn: u.userPrincipalName, name: u.displayName, user: u };
};
const admin = person(ADMIN);
const roleIds = (uid) => access.effective(person(uid)).roles.map((r) => r.role.id).sort();
const viewOf = (assignmentId) => access.view().assignments.find((a) => a.id === assignmentId);
const lastAudit = () => access.view().audit[0];

// The deployment's first administrator (ACCESS_ADMINS) makes herself Global Administrator, permanently, the day before
// the tests' clock (T0): on the real clock it would start in the tests' future once today is past T0.
mock.timers.enable({ apis: ["Date"], now: T0 - DAY });
let adminGa = await access.assign({ principalType: "user", principalId: ADMIN, roleId: "global-admin", justification: "IT lead" }, admin);
mock.timers.reset();

test("a scheduled assignment applies only from its start until its end; the next one may follow it back to back", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: T0 });
  const night = await access.assign({ principalType: "user", principalId: MARIAM, roleId: "operations-supervisor", startsAt: at(T0 + 7 * HOUR), expiresAt: at(T0 + 19 * HOUR), justification: "Night shift cover" }, admin);
  assert.equal(night.scheduled, true);
  assert.equal(night.startsAt, at(T0 + 7 * HOUR));
  assert.equal(lastAudit().action, "Assigned Operations Supervisor");
  assert.equal(lastAudit().detail, "time-bound from 28 Nov 22:00 until 29 Nov 10:00 · scheduled · “Night shift cover”");
  // The same role again in that window is refused; the night after, starting as it ends, is not.
  await assert.rejects(access.assign({ principalType: "user", principalId: MARIAM, roleId: "operations-supervisor", startsAt: at(T0 + 10 * HOUR), hours: 4 }, admin), (e) => e.status === 409 && e.message === "Mariam Noor already has Operations Supervisor from 28 Nov 22:00 until 29 Nov 10:00");
  const next = await access.assign({ principalType: "user", principalId: MARIAM, roleId: "operations-supervisor", startsAt: at(T0 + 19 * HOUR), hours: 12, justification: "The next night" }, admin);
  assert.equal(next.expiresAt, at(T0 + 31 * HOUR), "hours count from its start");

  assert.equal(viewOf(night.id).status, "scheduled");
  assert.equal(viewOf(night.id).active, false);
  assert.deepEqual(roleIds(MARIAM), [], "a scheduled assignment gives nothing yet");
  assert.equal(access.check(person(MARIAM), "missions.start").ok, false);
  assert.equal(access.view().roles.find((r) => r.id === "operations-supervisor").assignments, 0, "nor counts as held");

  t.mock.timers.setTime(T0 + 7 * HOUR);
  assert.equal(viewOf(night.id).status, "time-bound");
  assert.equal(viewOf(night.id).active, true);
  assert.deepEqual(roleIds(MARIAM), ["operations-supervisor"]);
  assert.equal(access.check(person(MARIAM), "missions.start").ok, true);
  assert.deepEqual(access.me(person(MARIAM)).roles.map((r) => [r.id, r.expiresAt]), [["operations-supervisor", at(T0 + 19 * HOUR)]]);

  t.mock.timers.setTime(T0 + 19 * HOUR);
  assert.equal(viewOf(night.id).status, "expired");
  assert.equal(viewOf(next.id).status, "time-bound");
  assert.deepEqual(roleIds(MARIAM), ["operations-supervisor"], "the next night took over on the dot");

  t.mock.timers.setTime(T0 + 31 * HOUR);
  assert.equal(viewOf(next.id).status, "expired");
  assert.deepEqual(roleIds(MARIAM), []);
  assert.equal(access.me(person(MARIAM)).noAccess, true, "no role left: the console says so");
});

test("a start is now or later within a year; an end comes after the start, at most 365 days after it", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: T0 });
  const base = { principalType: "user", principalId: FATIMA, roleId: "auditor", justification: "Audit" };
  const refused = [
    [{ startsAt: at(T0 - HOUR) }, /: Starts: now or a later date and time$/],
    [{ startsAt: at(T0 + 366 * DAY) }, /: Starts: within the next 365 days$/],
    [{ startsAt: "tomorrow" }, /: Starts: a date and time$/],
    [{ startsAt: at(T0 + DAY), expiresAt: at(T0 + DAY - HOUR) }, /: Active until: after it starts$/],
    [{ expiresAt: at(T0 - HOUR) }, /: Active until: a time in the future$/],
    [{ expiresAt: "soon" }, /: Active until: a date and time$/],
    [{ startsAt: at(T0 + DAY), expiresAt: at(T0 + 367 * DAY) }, /: Active until: at most 365 days after it starts$/],
    [{ hours: 0 }, /: Active for: 1 hour to 365 days$/],
    [{ hours: 9000 }, /: Active for: 1 hour to 365 days$/],
  ];
  for (const [change, message] of refused) await assert.rejects(access.assign({ ...base, ...change }, admin), message, JSON.stringify(change));
  // A start a moment ago, or less than a minute away, is now: not a scheduled assignment.
  const now = await access.assign({ ...base, startsAt: at(T0 - 2 * MINUTE), hours: 8 }, admin);
  assert.equal(now.startsAt, at(T0));
  assert.equal(now.scheduled, undefined);
  assert.equal(now.expiresAt, at(T0 + 8 * HOUR));
  assert.equal(viewOf(now.id).status, "time-bound");
  // A permanent assignment can start later too.
  const later = await access.assign({ ...base, roleId: "agent-designer", startsAt: at(T0 + DAY) }, admin);
  assert.equal(later.expiresAt, null);
  assert.equal(viewOf(later.id).status, "scheduled");
  assert.equal(lastAudit().detail, "permanent, from 29 Nov 15:00 · scheduled · “Audit”");
  assert.deepEqual(roleIds(FATIMA), ["auditor"]);
});

test("the last active Global Administrator can't be removed, ended or shortened; scheduled and ended ones don't count", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: T0 });
  // Hamad is Global Administrator from tomorrow: until then Aisha is the only active one.
  const hamad = await access.assign({ principalType: "user", principalId: HAMAD, roleId: "global-admin", startsAt: at(T0 + DAY), hours: 8, justification: "Weekend cover" }, admin);
  const lastOne = (e) => e.status === 409 && /^At least one Global Administrator assignment has to stay/.test(e.message);
  for (const change of [{ endNow: true }, { hours: 4 }, { expiresAt: at(T0 + 2 * HOUR) }]) await assert.rejects(access.updateAssignment(adminGa.id, change, admin), lastOne, JSON.stringify(change));
  await assert.rejects(access.unassign(adminGa.id, admin), lastOne);
  assert.ok(!access.view().risks.some((r) => /^No Global Administrator/.test(r.title)));

  // Mariam is one now too, for 8 hours: Aisha's may end, and then Mariam's is the last one.
  const mariam = await access.assign({ principalType: "user", principalId: MARIAM, roleId: "global-admin", hours: 8, justification: "Change window" }, admin);
  const ended = await access.updateAssignment(adminGa.id, { endNow: true, justification: "Handing over" }, admin);
  assert.equal(ended.status, "expired");
  assert.equal(lastAudit().action, "Ended Global Administrator early");
  assert.equal(lastAudit().detail, "was permanent · “Handing over”");
  for (const change of [{ endNow: true }, { expiresAt: at(T0 + 2 * HOUR) }]) await assert.rejects(access.updateAssignment(mariam.id, change, admin), lastOne, JSON.stringify(change));
  await assert.rejects(access.unassign(mariam.id, admin), lastOne);
  // The access review says when nobody will be one any more (Hamad starts only after Mariam's ends); more time is fine.
  const risk = access.view().risks.find((r) => /^No Global Administrator after/.test(r.title));
  assert.equal(risk?.level, "high");
  assert.equal(risk.title, "No Global Administrator after 28 Nov 23:00");
  const longer = await access.updateAssignment(mariam.id, { extendHours: 4, justification: "Overrun" }, admin);
  assert.equal(longer.expiresAt, at(T0 + 12 * HOUR));
  assert.equal(lastAudit().action, "Extended Global Administrator");
  assert.equal(lastAudit().detail, "until 29 Nov 03:00 (was 28 Nov 23:00) · “Overrun”");

  // A scheduled assignment can be cancelled, and an ended one removed, whoever is left.
  const cancelled = await access.updateAssignment(hamad.id, { endNow: true }, admin);
  assert.equal(cancelled.status, "expired");
  assert.equal(lastAudit().action, "Cancelled Global Administrator before it started");
  await access.unassign(hamad.id, admin);
  await access.unassign(adminGa.id, admin);
  assert.equal(lastAudit().detail, "it had ended");
  // Aisha again, permanently: Mariam's may end now.
  adminGa = await access.assign({ principalType: "user", principalId: ADMIN, roleId: "global-admin", justification: "IT lead" }, admin);
  await access.updateAssignment(mariam.id, { endNow: true }, admin);
  assert.deepEqual(roleIds(MARIAM), []);
  assert.ok(!access.view().risks.some((r) => /^No Global Administrator/.test(r.title)));
});

test("PATCH /api/access/assignments/:id extends, shortens, reschedules or ends an assignment for people who manage access", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: T0 });
  let patch = null;
  const adminRoute = (handler) => async (req, res) => {
    try {
      res.json(await handler(req, req.identity));
    } catch (error) {
      if (!error.status) throw error;
      res.status(error.status).json({ error: error.message });
    }
  };
  routes.default({ patch: (route, handler) => route === "/api/access/assignments/:assignmentId" && (patch = handler) }, { adminRoute });
  routes.stopSweeper();
  assert.ok(patch, "the route is registered");
  const call = async (assignmentId, body) => {
    const res = { statusCode: 200, body: null, status(code) { this.statusCode = code; return this; }, json(value) { this.body = value; return this; } };
    await patch({ params: { assignmentId }, body, identity: admin }, res);
    return res;
  };
  const rule = ruleFor("PATCH", "/api/access/assignments/RA-ABCDEF");
  assert.equal(rule.permission, "access.manage");
  assert.equal(rule.label, "Extend, shorten or end a role assignment");
  assert.equal(access.check(person(FATIMA), rule.permission).ok, false, "an auditor may not");

  const shift = await access.assign({ principalType: "user", principalId: FATIMA, roleId: "operations-supervisor", hours: 8, justification: "Cover" }, admin);
  const standing = await access.assign({ principalType: "user", principalId: OMAR, roleId: "operations-supervisor", justification: "Team lead" }, admin);
  const refused = [
    ["RA-12", { endNow: true }, 404, /^Assignment not found$/],
    ["RA-000000", { endNow: true }, 404, /^Assignment not found$/],
    [shift.id, {}, 400, /^Say what changes/],
    [shift.id, { extendHours: 2, endNow: true }, 400, /^One change at a time/],
    [shift.id, { endNow: "yes" }, 400, /^End now: true/],
    [shift.id, { extendHours: 0 }, 400, /^Extend by: 1 hour to 365 days$/],
    [shift.id, { expiresAt: at(T0 - HOUR) }, 400, /^Active until: a time in the future$/],
    [shift.id, { expiresAt: at(T0 + 400 * DAY) }, 400, /^Active until: at most 365 days from now$/],
    [shift.id, { startsAt: at(T0 + DAY) }, 409, /^It has started already/],
    [shift.id, { expiresAt: shift.expiresAt }, 400, /^Nothing changes/],
    [standing.id, { extendHours: 4 }, 400, /^It is permanent: give it an end instead$/],
  ];
  for (const [assignmentId, body, status, message] of refused) {
    const res = await call(assignmentId, body);
    assert.equal(res.statusCode, status, `${assignmentId} ${JSON.stringify(body)}`);
    assert.match(res.body.error, message);
  }

  // Four more hours after its end, with why: in the assignment's history and the audit trail.
  let res = await call(shift.id, { extendHours: 4, justification: "Incident P1 still open" });
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.expiresAt, at(T0 + 12 * HOUR));
  assert.equal(res.body.status, "time-bound");
  assert.deepEqual(res.body.history.map((h) => [h.action, h.by.name, h.justification]), [["Extended Operations Supervisor", "Aisha Al-Thani", "Incident P1 still open"]]);
  assert.deepEqual([lastAudit().action, lastAudit().target, lastAudit().detail], ["Extended Operations Supervisor", "Fatima Rahman", "until 29 Nov 03:00 (was 28 Nov 23:00) · “Incident P1 still open”"]);
  // Until an earlier time; a permanent one gets an end.
  res = await call(shift.id, { expiresAt: at(T0 + 6 * HOUR) });
  assert.equal(res.body.expiresAt, at(T0 + 6 * HOUR));
  assert.equal(lastAudit().action, "Shortened Operations Supervisor");
  res = await call(standing.id, { hours: 24 });
  assert.equal(res.body.expiresAt, at(T0 + 24 * HOUR));
  assert.equal(lastAudit().action, "Made Operations Supervisor time-bound");
  // Ended now: at once, and never reported as ended by itself.
  res = await call(shift.id, { endNow: true, justification: "Shift over" });
  assert.equal(res.body.status, "expired");
  assert.equal(res.body.endedEarly.by.name, "Aisha Al-Thani");
  assert.equal(lastAudit().action, "Ended Operations Supervisor early");
  assert.equal(access.check(person(FATIMA), "missions.start").ok, false);
  res = await call(shift.id, { extendHours: 1 });
  assert.equal(res.statusCode, 409);
  assert.match(res.body.error, /^This assignment has ended: assign the role again$/);
  const swept = await routes.sweepAssignments({ now: T0 + 7 * HOUR, send: async () => {} });
  assert.ok(!swept.some((m) => m.assignment.id === shift.id), "ended early: not ended by itself");

  // A scheduled one moves: a new start needs an end after it; hours count from the start.
  const later = await access.assign({ principalType: "user", principalId: OMAR, roleId: "finance-approver", startsAt: at(T0 + 2 * DAY), hours: 8, justification: "Month end" }, admin);
  res = await call(later.id, { startsAt: at(T0 + 3 * DAY) });
  assert.equal(res.statusCode, 400);
  assert.match(res.body.error, /^It would end before it starts/);
  res = await call(later.id, { startsAt: at(T0 + 3 * DAY), hours: 12 });
  assert.equal(res.statusCode, 200);
  assert.deepEqual([res.body.startsAt, res.body.expiresAt, res.body.status], [at(T0 + 3 * DAY), at(T0 + 3 * DAY + 12 * HOUR), "scheduled"]);
  assert.equal(lastAudit().action, "Rescheduled Finance Approver");
  assert.equal(lastAudit().detail, "from 1 Dec 15:00 until 2 Dec 03:00 (was from 30 Nov 15:00 until 30 Nov 23:00)");
});

test("the sweeper records each scheduled start and each end by itself once, reminds before the end and emails the people concerned", async (t) => {
  // A month on: everything the other tests left has ended more than a day ago, so it is only marked.
  const T1 = T0 + 30 * DAY;
  const before = access.view().audit.length;
  assert.deepEqual(await routes.sweepAssignments({ now: T1 - MINUTE, send: async () => assert.fail("nothing to tell") }), []);
  assert.equal(access.view().audit.length, before);

  t.mock.timers.enable({ apis: ["Date"], now: T1 });
  await settings.save("access.timebound", { notifyAssigner: true, remindBefore: "1h" }, admin);
  const hamad = await access.assign({ principalType: "user", principalId: HAMAD, roleId: "operations-supervisor", startsAt: at(T1 + HOUR), hours: 4, justification: "Night shift cover" }, admin);
  const shift = await access.assign({ principalType: "group", principalId: SHIFT, roleId: "auditor", hours: 2, justification: "Audit week" }, admin);
  const name = (m) => `${m.kind}:${m.assignment.id === hamad.id ? "hamad" : m.assignment.id === shift.id ? "shift" : m.assignment.id}`;
  let mails = [];
  const send = async (to, notice, m) => void mails.push({ about: name(m), to: to.address, subject: notice.subject, text: notice.blocks.map((b) => b.text ?? "").join(" ") });
  const sweep = async (ms) => (await routes.sweepAssignments({ now: ms, send })).map(name);
  const audited = (action) => access.view().audit.filter((e) => e.action === action && e.at >= at(T1)).map((e) => e.target);

  // The group's two hours start at once: its mailbox is told, not the one who assigned it a moment ago; nothing more is
  // recorded (the assignment itself is).
  assert.deepEqual(await sweep(T1 + 30_000), ["started:shift"]);
  assert.deepEqual(mails.map((m) => [m.to, m.subject]), [["noc-shift-a@contoso.test", "NOC Shift A's Auditor / Viewer access has started"]]);
  assert.match(mails[0].text, /^Dear colleagues, The members of NOC Shift A have the Auditor \/ Viewer role in .+ from now until 28 Dec 17:00 GMT\+3\. It ends by itself then/);
  assert.deepEqual(audited("Access started"), []);

  // Hamad's scheduled start: recorded by the system and told to him and to Aisha; the group is reminded an hour before.
  mails = [];
  assert.deepEqual(await sweep(T1 + HOUR + 30_000), ["started:hamad", "ending:shift"]);
  const started = access.view().audit.find((e) => e.action === "Access started" && e.at >= at(T1));
  assert.deepEqual([started.target, started.actor.kind, started.actor.name], ["Hamad Saleh · Operations Supervisor", "system", "Access management"]);
  assert.equal(started.detail, "Operations Supervisor · from 28 Dec 16:00 GMT+3 until 28 Dec 20:00 GMT+3 · assigned by Aisha Al-Thani · “Night shift cover”");
  assert.deepEqual(mails.map((m) => [m.about, m.to, m.subject]), [
    ["started:hamad", "hamad@contoso.test", "Your Operations Supervisor access has started"],
    ["started:hamad", "aisha@contoso.test", "Hamad Saleh's Operations Supervisor access has started"],
    ["ending:shift", "noc-shift-a@contoso.test", "NOC Shift A's Auditor / Viewer access ends 28 Dec 17:00 GMT+3"],
    ["ending:shift", "aisha@contoso.test", "NOC Shift A's Auditor / Viewer access ends 28 Dec 17:00 GMT+3"],
  ]);
  assert.match(mails[2].text, /ends at 28 Dec 17:00 GMT\+3, in about 1 hour/);
  assert.deepEqual(await sweep(T1 + HOUR + 90_000), [], "each moment once");

  // The group's access ends by itself: recorded and told.
  mails = [];
  assert.deepEqual(await sweep(T1 + 2 * HOUR + 30_000), ["ended:shift"]);
  assert.deepEqual(audited("Access ended automatically"), ["NOC Shift A (group) · Auditor / Viewer"]);
  assert.deepEqual(mails.map((m) => m.subject), ["NOC Shift A's Auditor / Viewer access has ended", "NOC Shift A's Auditor / Viewer access has ended"]);

  // Hamad is reminded an hour before his end; extended, he is reminded again before the new end.
  assert.deepEqual(await sweep(T1 + 4 * HOUR + 30_000), ["ending:hamad"]);
  t.mock.timers.setTime(T1 + 4 * HOUR + MINUTE);
  await access.updateAssignment(hamad.id, { extendHours: 1, justification: "Overrun" }, admin);
  assert.deepEqual(await sweep(T1 + 4 * HOUR + 90_000), []);
  assert.deepEqual(await sweep(T1 + 5 * HOUR + 30_000), ["ending:hamad"]);
  mails = [];
  assert.deepEqual(await sweep(T1 + 6 * HOUR + 30_000), ["ended:hamad"]);
  assert.deepEqual(mails.map((m) => [m.to, m.subject]), [
    ["hamad@contoso.test", "Your Operations Supervisor access has ended"],
    ["aisha@contoso.test", "Hamad Saleh's Operations Supervisor access has ended"],
  ]);
  t.mock.timers.setTime(T1 + 6 * HOUR);
  assert.deepEqual(roleIds(HAMAD), [], "the role lapsed with its end, whatever the sweeper does");
  assert.deepEqual(await sweep(T1 + 6 * HOUR + 90_000), []);

  // While the app was stopped: an end 20 minutes ago is still recorded but nobody is emailed about it (nor about its
  // start); one more than a day ago is only marked.
  t.mock.timers.setTime(T1 + 10 * HOUR);
  const missed = await access.assign({ principalType: "user", principalId: OMAR, roleId: "agent-designer", hours: 1, justification: "Review" }, admin);
  mails = [];
  const late = await routes.sweepAssignments({ now: T1 + 11 * HOUR + 20 * MINUTE, send });
  assert.deepEqual(late.map((m) => [m.kind, m.assignment.id, m.late]), [["ended", missed.id, true]]);
  assert.deepEqual(mails, []);
  assert.equal(audited("Access ended automatically").length, 3);
  t.mock.timers.setTime(T1 + 12 * HOUR);
  const old = await access.assign({ principalType: "user", principalId: OMAR, roleId: "finance-approver", hours: 1, justification: "Review" }, admin);
  assert.ok(!(await routes.sweepAssignments({ now: T1 + 40 * HOUR, send })).some((m) => m.assignment.id === old.id && m.kind === "ended"));
  assert.equal(audited("Access ended automatically").length, 3);
});

test("notices skip people without an address and groups without a mailbox, and never go twice to the same address", () => {
  const values = { notifyPerson: true, notifyAssigner: true };
  const a = { id: "RA-ABCDEF", principalType: "user", principalId: MARIAM, principalName: "Mariam Noor", principalUpn: "mariam@contoso.test", roleName: "NOC Duty Manager", startsAt: at(T0), expiresAt: at(T0 + HOUR), scheduled: true, assignedBy: { name: "Mariam Noor", upn: "MARIAM@contoso.test" } };
  assert.deepEqual(routes.recipientsOf(a, values, "started").map((r) => r.address), ["mariam@contoso.test"], "once, even when she assigned it herself");
  assert.deepEqual(routes.recipientsOf({ ...a, principalType: "group", principalId: id(99), principalName: "No mailbox" }, values, "ended").map((r) => r.address), ["MARIAM@contoso.test"]);
  assert.deepEqual(routes.recipientsOf({ ...a, assignedBy: { name: "Presenter", upn: null } }, { notifyPerson: false, notifyAssigner: true }, "ended"), []);
  assert.deepEqual(routes.recipientsOf({ ...a, scheduled: false }, { notifyPerson: false, notifyAssigner: true }, "started"), [], "an immediate start: the one who assigned it knows");
  const notice = routes.noticeOf("started", a, { name: "Mariam Noor", address: "mariam@contoso.test", self: true }, T0);
  assert.equal(notice.subject, "Your NOC Duty Manager access has started");
  assert.match(notice.blocks[1].text, /ask a Global Administrator to extend it in Access management\.$/, "she can't ask herself");
});
