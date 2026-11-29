// Human in the loop (server/human-loop.js): items that wait for a person open a case, the ladder alerts its people on its
// channels step by step, a person takes it (Teams, the app, a reply to the alert email), and the case closes when its
// source moves on. Every channel is a stub: nothing here reaches Teams, Exchange, a phone or Azure.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

for (const [key, value] of Object.entries({ ACS_ENDPOINT: "https://acs.example.invalid", VOICELIVE_ENDPOINT: "https://ai.example.invalid", EMBEDDING_ENDPOINT: "https://ai.example.invalid", SEARCH_ENDPOINT: "https://search.example.invalid", CHAT_DEPLOYMENT: "" })) process.env[key] ??= value;
delete process.env.D365_READ_URL;
process.env.HUMAN_LOOP_FILE = path.join(os.tmpdir(), `human-loop-test-${process.pid}.json`);
process.env.HUMAN_LOOP_ALERTS = "on";
process.on("exit", () => fs.rmSync(process.env.HUMAN_LOOP_FILE, { force: true }));

const { AGENTS, CONTACTS } = await import("../server/personas.js");
const { config } = await import("../server/config.js");
const { industry } = await import("../server/industry.js");
const { TELECOM } = await import("../server/industry-telecom.js");
const { access } = await import("../server/access.js");
const { agentAccess } = await import("../server/agent-access.js");
const { workflows } = await import("../server/workflows.js");
const { mailer } = await import("../server/mailer.js");
const { sms } = await import("../server/sms.js");
const { teams } = await import("../server/teams.js");
const { inbox } = await import("../server/inbox.js");
const { humanLoop, personOf } = await import("../server/human-loop.js");

// The telecom edition with its people known, as an installed pack makes them.
industry.active = () => industry.pack("telecom");
for (const sp of TELECOM.specialists) AGENTS[sp.ref] ??= { key: sp.ref, name: sp.name, title: sp.title, custom: true };
for (const c of TELECOM.contacts) CONTACTS[c.key] ??= { ...c, phone: "+97455572293" };
Object.assign(CONTACTS.c_account_manager, { email: "noor@qnbn.example", realEmail: null, phone: "+97455572293" });

// People with exactly the permissions they are given; the audit trail is not written.
access.check = (identity, permission) => (permission === null || identity.permissions?.includes(permission) ? { ok: true } : { ok: false, reason: "missing", message: `missing ${permission}` });
access.audit = () => null;
const operator = { kind: "user", id: "u-op", name: "Fatima Operator", upn: "fatima@example.invalid", permissions: ["view.operations", "missions.start"] };
const viewer = { kind: "user", id: "u-view", name: "Vera Viewer", upn: "vera@example.invalid", permissions: [] };
const admin = { kind: "user", id: "u-admin", name: "Adam Admin", upn: "adam@example.invalid", permissions: ["view.operations", "missions.start", "humanloop.manage"] };

// The channels, recorded.
const sent = { teams: [], email: [], sms: [], cards: 0 };
Object.defineProperty(teams, "enabled", { get: () => true, configurable: true });
teams.teamsPeople = () => [];
teams.cardContext = () => ({ product: "QNBN AI Workforce", organisation: "QNBN", brand: "QNBN", logo: null, photo: () => null, url: (p) => p });
teams.sendCardTo = async (person, content, summary) => {
  sent.teams.push({ person, content, summary });
  return { ok: true, copy: { aad: "a", name: person.name, conversationId: "c", serviceUrl: "https://smba.trafficmanager.net/x", activityId: `act-${sent.teams.length}` } };
};
teams.updateCopies = async () => (sent.cards += 1);
teams.offerApprovalTo = async () => ({ ok: true });
Object.defineProperty(mailer, "ready", { get: () => true, configurable: true });
mailer.send = async (spec) => {
  sent.email.push(spec);
  return { id: `M-${sent.email.length}`, status: "sent", deliveredTo: spec.to.realEmail || "demo.inbox@example.invalid" };
};
sms.send = async (spec) => {
  sent.sms.push(spec);
  return { id: `S-${sent.sms.length}`, status: "sent" };
};

// The sources, controlled here.
const emails = new Map();
const requests = new Map();
const missions = new Map();
const updates = [];
inbox.list = () => [...emails.values()];
inbox.get = (id) => emails.get(id) ?? null;
inbox.update = async (id, patch) => {
  updates.push({ id, patch });
  emails.set(id, { ...emails.get(id), ...patch });
  return emails.get(id);
};
agentAccess.get = (id) => requests.get(id) ?? null;
agentAccess.pending = () => [...requests.values()].filter((r) => r.status === "pending");
workflows.list = () => [...missions.values()];
workflows.get = (id) => missions.get(id) ?? null;

await humanLoop.load();
humanLoop.start();

const settle = (ms = 1300) => new Promise((resolve) => setTimeout(resolve, ms));
const caseOf = (type, id) => humanLoop.view().cases.find((c) => c.source.type === type && c.source.id === id);
const email = (id, minutesAgo = 0, extra = {}) => ({ id, status: "needs_person", statusText: "The sender reports a disconnection: a person should act", subject: `Fault ${id}`, from: { name: "Ali Al-Hajri", address: "ali@moi.example" }, receivedAt: new Date(Date.now() - minutesAgo * 60_000).toISOString(), triage: { intent: "change_request", summary: "A disconnection on a government circuit" }, agent: "concierge", ...extra });

test("people: a contact is reached by email and phone, and by Teams only through a directory account", () => {
  const noor = personOf("contact:c_account_manager");
  assert.equal(noor.name, "Noor Al-Jaber");
  assert.equal(noor.phone, "+97455572293");
  assert.equal(noor.contactKey, "c_account_manager");
  assert.equal(noor.identity, null);
  assert.equal(personOf("contact:nobody"), null);
  assert.equal(personOf("something-else"), null);
});

test("rules: administrators set the ladder; a step needs its person and a channel", async () => {
  await assert.rejects(humanLoop.updateRule(admin, "email", { people: { owner: "contact:c_account_manager", backup: "contact:c_noc_manager", manager: null }, steps: [{ after: 0, to: "manager", channels: ["email"] }] }), /choose the manager first/);
  await assert.rejects(humanLoop.updateRule(admin, "email", { people: { owner: "contact:c_account_manager" }, steps: [{ after: 0, to: "owner", channels: [] }] }), /at least one channel/);
  await assert.rejects(humanLoop.updateRule(admin, "email", { people: { owner: "contact:c_ooredoo" } }), /colleague from the directory or one of the organisation's own people/);
  await assert.rejects(humanLoop.updateRule(admin, "nothing", {}), /Unknown kind/);
  const view = await humanLoop.updateRule(admin, "email", {
    enabled: true,
    people: { owner: "contact:c_account_manager", backup: "contact:c_noc_manager", manager: null },
    steps: [
      { after: 0, to: "owner", channels: ["teams", "email"] },
      { after: 5, to: "backup", channels: ["email", "sms", "call"] },
    ],
    repeat: 0,
    remind: 0,
  });
  const rule = view.rules.find((r) => r.kind === "email");
  assert.equal(rule.custom, true);
  assert.equal(rule.people.owner.name, "Noor Al-Jaber");
  assert.equal(rule.people.backup.name, "Mariam Al-Sulaiti");
  assert.equal(rule.steps.length, 2);
  assert.ok(humanLoop.covers("email"), "the ladder sends Teams cards, so Teams' own broadcast stays quiet");
});

test("an email that waits for a person: opened, alerted step by step, taken by replying, resolved", async () => {
  const m = email("IN-test001");
  emails.set(m.id, m);
  inbox.emit("message", m);
  await settle();
  let c = caseOf("inbound", m.id);
  assert.ok(c, "a case opened for the email");
  assert.equal(c.kind, "email");
  assert.equal(c.canHandOver, true);
  // Step 1: Noor has no directory account (no Teams), so the email reaches her.
  const teamsTry = c.attempts.find((a) => a.channel === "teams");
  assert.equal(teamsTry.ok, false);
  assert.match(teamsTry.detail, /no Microsoft Entra ID account/);
  const emailTry = c.attempts.find((a) => a.channel === "email");
  assert.equal(emailTry.ok, true);
  assert.match(sent.email.at(-1).subject, new RegExp(`^\\[${c.id}\\] Needs a person`));
  assert.equal(c.level, 1);
  assert.match(c.next, /Mariam Al-Sulaiti in [45] min/);

  // Escalate now: step 2 to the backup by email and SMS; the call needs the hosted app.
  await assert.rejects(humanLoop.act(c.id, "escalate", viewer), /missing missions.start/);
  await humanLoop.act(c.id, "escalate", operator);
  c = caseOf("inbound", m.id);
  const step2 = c.attempts.filter((a) => a.level === 1);
  assert.deepEqual(step2.map((a) => [a.channel, a.ok]), [["email", true], ["sms", true], ["call", false]]);
  assert.match(step2.find((a) => a.channel === "call").detail, /^Phone calls need the app's public address and Communication Services \(Admin › Communications\)$/);
  assert.equal(sent.sms.at(-1).to, "+97455572293");
  assert.match(sent.sms.at(-1).text, new RegExp(c.id));

  // A reply to the alert, from the address it went to: Noor took it.
  const reply = await humanLoop.reply({ subject: `RE: [${c.id}] Needs a person: ${c.title}`, own: "On it, calling them now", from: { address: "demo.inbox@example.invalid" } });
  assert.equal(reply.route, "human-loop");
  c = caseOf("inbound", m.id);
  assert.equal(c.status, "taken");
  assert.equal(c.takenVia, "email");
  assert.match(c.takenBy, /Noor Al-Jaber|Mariam Al-Sulaiti/);
  assert.equal(c.takenNote, "On it, calling them now");
  assert.equal(await humanLoop.reply({ subject: "Unrelated", from: { address: "x@y.z" } }), null);
  // Someone else cannot take it now.
  await assert.rejects(humanLoop.act(c.id, "take", operator), /already took it/);

  // Resolved by a person: the email is marked handled too.
  await humanLoop.act(c.id, "done", operator);
  c = caseOf("inbound", m.id);
  assert.equal(c.status, "resolved");
  assert.equal(updates.at(-1).id, m.id);
  assert.equal(updates.at(-1).patch.status, "resolved");
  await assert.rejects(humanLoop.act(c.id, "take", operator), /Already resolved/);
});

test("an email the agents later answered closes its case; one waiting for an approval opens none", async () => {
  const m = email("IN-test002");
  emails.set(m.id, m);
  inbox.emit("message", m);
  await settle();
  assert.equal(caseOf("inbound", m.id).status, "waiting");
  const answered = { ...m, status: "replied", statusText: "Answered by the service desk" };
  emails.set(m.id, answered);
  inbox.emit("message", answered);
  await settle(100);
  assert.equal(caseOf("inbound", m.id).status, "resolved");
  assert.equal(caseOf("inbound", m.id).resolution, "Answered by the service desk");

  requests.set("AR-AAAAAA", { id: "AR-AAAAAA", status: "pending", kind: "plan", agent: "concierge", agentName: "Layla", op: "handoff.start", opLabel: "Run a plan from an email", what: "MoI by email", at: new Date().toISOString(), practice: false });
  const waitingPlan = email("IN-test003", 0, { desk: { decision: "waiting", requestId: "AR-AAAAAA" } });
  emails.set(waitingPlan.id, waitingPlan);
  inbox.emit("message", waitingPlan);
  await settle(100);
  assert.equal(caseOf("inbound", waitingPlan.id), undefined, "the approval's ladder covers it");
  const unrelated = email("IN-test004", 0, { triage: { intent: "other", summary: "A newsletter" } });
  emails.set(unrelated.id, unrelated);
  inbox.emit("message", unrelated);
  await settle(100);
  assert.equal(caseOf("inbound", unrelated.id), undefined, "newsletters and unrelated mail page nobody");
});

test("approvals and missions: a case each, closed when decided or moved on; practice work never pages anyone", async () => {
  const r = requests.get("AR-AAAAAA");
  agentAccess.emit("request", r);
  await settle();
  let c = caseOf("request", r.id);
  assert.ok(c);
  assert.equal(c.kind, "approval");
  assert.equal(c.canHandOver, false);
  requests.set(r.id, { ...r, status: "approved", decidedBy: "Mariam Al-Sulaiti", via: "teams" });
  agentAccess.emit("decided", requests.get(r.id));
  await settle(100);
  c = caseOf("request", r.id);
  assert.equal(c.status, "resolved");
  assert.equal(c.resolution, "Approved by Mariam Al-Sulaiti in Microsoft Teams");

  const practice = { id: "AR-BBBBBB", status: "pending", practice: true, agent: "operations", agentName: "Yousef", opLabel: "Spend", what: "a part", at: new Date().toISOString() };
  requests.set(practice.id, practice);
  agentAccess.emit("request", practice);
  await settle(100);
  assert.equal(caseOf("request", practice.id), undefined);

  const w = { id: "WF-AAAAAA", status: "needs_attention", statusText: "Stopped: the duty engineer did not answer", title: "Fibre cut at Lusail", lead: "operations", data: {}, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() };
  missions.set(w.id, w);
  workflows.emit("workflow", w);
  await settle();
  c = caseOf("mission", w.id);
  assert.ok(c);
  assert.equal(c.kind, "mission");
  const moved = { ...w, status: "working", statusText: "Retried by a person" };
  missions.set(w.id, moved);
  workflows.emit("workflow", moved);
  await settle(100);
  assert.equal(caseOf("mission", w.id).status, "resolved");

  const autopilot = { ...w, id: "WF-BBBBBB", data: { autopilot: true }, status: "needs_attention" };
  missions.set(autopilot.id, autopilot);
  workflows.emit("workflow", autopilot);
  await settle(100);
  assert.equal(caseOf("mission", autopilot.id), undefined, "practice missions page nobody");
});

test("an item that already waited before the ladder saw it is queued without paging anyone, until someone escalates it", async () => {
  const old = email("IN-test005", 180);
  emails.set(old.id, old);
  // The sources are checked on every tick (a new email brings one on at once).
  const fresh = email("IN-test005b");
  emails.set(fresh.id, fresh);
  inbox.emit("message", fresh);
  await settle();
  let c = caseOf("inbound", old.id);
  assert.ok(c, "the backlog item has a case");
  assert.equal(c.attempts.length, 0, "nobody was paged for it");
  assert.equal(c.nextAt, null);
  assert.match(c.next, /Not escalated: it was already waiting/);
  await humanLoop.act(c.id, "escalate", operator);
  c = caseOf("inbound", old.id);
  assert.ok(c.attempts.some((a) => a.channel === "email" && a.ok), "escalated now: step 1 went out");
  assert.equal(c.level, 1);
});
test("Teams buttons act as the person who pressed them, and the card shows the outcome", async () => {
  const m = email("IN-test006");
  emails.set(m.id, m);
  inbox.emit("message", m);
  await settle();
  const c = caseOf("inbound", m.id);
  const refused = await humanLoop.teamsAction("take", { case: c.id }, viewer, "teams-id");
  assert.equal(refused.type, "AdaptiveCard");
  assert.match(JSON.stringify(refused), /missing view.operations/);
  const card = await humanLoop.teamsAction("take", { case: c.id }, operator, "teams-id");
  assert.equal(caseOf("inbound", m.id).status, "taken");
  assert.equal(caseOf("inbound", m.id).takenVia, "teams");
  const text = JSON.stringify(card);
  assert.match(text, /Taken by Fatima Operator/);
  assert.match(text, /hl_agents/, "an email can still be handed to the agents");
  assert.doesNotMatch(text, /hl_take/, "nobody else takes it");
  const gone = await humanLoop.teamsAction("take", { case: "HL-000000" }, operator, null);
  assert.match(JSON.stringify(gone), /no longer in the app/);
});

test("with paging off (Admin › Organisation), the alert is recorded as not sent", async () => {
  config.organisation.humanLoopAlerts = false;
  try {
    const before = sent.email.length + sent.teams.length;
    const m = email("IN-test007");
    emails.set(m.id, m);
    inbox.emit("message", m);
    await settle();
    const c = caseOf("inbound", m.id);
    assert.equal(sent.email.length + sent.teams.length, before);
    assert.ok(c.attempts.length && c.attempts.every((a) => a.ok === false && /paging people is off/.test(a.detail)));
    assert.equal(humanLoop.view().alerts.on, false);
  } finally {
    config.organisation.humanLoopAlerts = true;
  }
});

test("the hotel edition's defaults: its duty manager, every kind on, the ladder in four steps", () => {
  industry.active = () => industry.pack("hospitality");
  try {
    const r = humanLoop.rule("mission");
    assert.equal(r.custom, false);
    assert.equal(r.enabled, true);
    assert.equal(r.steps.length, 4);
    assert.equal(r.people.manager, CONTACTS.duty_manager ? "contact:duty_manager" : null);
    assert.equal(humanLoop.rule("approval").people.owner, "approver");
  } finally {
    industry.active = () => industry.pack("telecom");
  }
});

test("people: a colleague's phone comes from their own contact (their address and their name), never a shared mailbox's", async () => {
  const { directory } = await import("../server/directory.js");
  const { designer } = await import("../server/designer.js");
  const sysadmin = { id: "u-sysadmin", displayName: "System Administrator", userPrincipalName: "sysadmin@example.invalid", mail: "sysadmin@example.invalid", jobTitle: "IT administrator", department: "IT", accountEnabled: true };
  const users = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(directory), "users");
  const keep = { user: directory.user, byUpn: directory.byUpn, view: designer.view, saveContact: designer.saveContact };
  const saves = [];
  Object.defineProperty(directory, "users", { get: () => [sysadmin], configurable: true });
  directory.user = (id) => (id === sysadmin.id ? sysadmin : null);
  directory.byUpn = (upn) => (upn === sysadmin.userPrincipalName ? sysadmin : null);
  designer.view = () => ({ contacts: Object.values(CONTACTS).map((c) => ({ key: c.key, name: c.name, role: c.role ?? "Role", organisation: c.organisation ?? "", department: c.department ?? "", phone: c.phone ?? "", email: c.email ?? "", deliverTo: c.realEmail ?? "" })) });
  designer.saveContact = async (key, input) => {
    saves.push({ key, input });
    const row = { ...input, key: key ?? "c_sysadm" };
    CONTACTS[row.key] = { ...CONTACTS[row.key], ...row, realEmail: input.deliverTo || null };
    return row;
  };
  try {
    // Another person's contact shares the mailbox (a demo directory does): it is not the colleague's phone.
    CONTACTS.c_shared = { key: "c_shared", name: "Rajesh Menon", role: "Duty Engineer", email: "sysadmin@example.invalid", phone: "+97455500001" };
    const before = personOf(`user:${sysadmin.id}`);
    assert.equal(before.phone, null);
    assert.equal(before.contactKey, null);

    await assert.rejects(humanLoop.setPhone(admin, `user:${sysadmin.id}`, "not a number"), /international format/);
    await assert.rejects(humanLoop.setPhone(admin, "user:nobody", "+97455512345"), /may name/);
    const view = await humanLoop.setPhone(admin, `user:${sysadmin.id}`, "+974 5551 2345");
    assert.equal(saves.at(-1).key, null, "a colleague with no contact of their own gets one");
    assert.deepEqual([saves.at(-1).input.name, saves.at(-1).input.email, saves.at(-1).input.phone, saves.at(-1).input.answer], ["System Administrator", "sysadmin@example.invalid", "+97455512345", "phone"]);
    const after = personOf(`user:${sysadmin.id}`);
    assert.equal(after.phone, "+97455512345");
    assert.equal(after.contactKey, "c_sysadm");
    const listed = view.people.find((p) => p.ref === `user:${sysadmin.id}`);
    assert.equal(listed.call, true);
    assert.equal(listed.phoneHint, "+974 •••• 2345", "the screen shows the number masked");

    // A contact's own number is changed on its entry.
    await humanLoop.setPhone(admin, "contact:c_noc_manager", "+97455500002");
    assert.equal(saves.at(-1).key, "c_noc_manager");
    assert.equal(personOf("contact:c_noc_manager").phone, "+97455500002");
  } finally {
    Object.defineProperty(directory, "users", users);
    delete directory.users;
    Object.assign(directory, { user: keep.user, byUpn: keep.byUpn });
    Object.assign(designer, { view: keep.view, saveContact: keep.saveContact });
    delete CONTACTS.c_shared;
    delete CONTACTS.c_sysadm;
  }
});
