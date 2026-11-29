// Cases (server/cases.js): one business job across everyone it involves. Its status, time left and who it waits on are
// worked out from what each party owes; requests go out with their reference and update link, reminders and chases
// follow the rules in working hours, an overdue party reaches the owner, replies are matched by reference or by the one
// party whose number or address it is and read for done / in progress / held up and an ETA, a mission step that waited
// for the reply carries on, and a case closes once verified (or with a reason). Nothing here reaches Azure, a phone or
// a mailbox: the channels are stubs, every store is a temporary file and the model is off.
import { after, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { EventEmitter } from "node:events";

for (const [key, value] of Object.entries({ ACS_ENDPOINT: "https://acs.example.invalid", VOICELIVE_ENDPOINT: "https://ai.example.invalid", EMBEDDING_ENDPOINT: "https://ai.example.invalid", SEARCH_ENDPOINT: "https://search.example.invalid", CHAT_DEPLOYMENT: "" })) process.env[key] ??= value;
process.env.CHAT_DEPLOYMENT = "";
delete process.env.SQL_SERVER;
delete process.env.SQL_DATABASE;
delete process.env.D365_READ_URL;
const SCRATCH = fs.mkdtempSync(path.join(os.tmpdir(), "cases-"));
const scratch = (name) => path.join(SCRATCH, name);
Object.assign(process.env, {
  CASES_FILE: scratch("cases.json"),
  CASES_ARCHIVE_FILE: scratch("cases-archive.json"),
  SETTINGS_FILE: scratch("settings.json"),
  PLATFORM_EVENTS_FILE: scratch("platform-events.json"),
  AUDIT_LOG_FILE: scratch("audit.jsonl"),
  NOC_DATA_DIR: SCRATCH,
  QNBN_FILE: scratch("qnbn.json"),
  QNBN_INVENTORY_FILE: scratch("qnbn-inventory.json"),
  D365_RECORDS_FILE: scratch("d365-records.json"),
  D365_OUTBOX_FILE: scratch("d365-outbox.json"),
  FORESIGHT_FILE: scratch("foresight.json"),
  GUARDRAILS_FILE: scratch("guardrails.json"),
  HUMAN_LOOP_FILE: scratch("human-loop.json"),
  ACCESS_FILE: scratch("access.json"),
  COPILOT_FILE: scratch("copilot.json"),
  BTWIN_FILE: scratch("btwin.json"),
  LEADS_FILE: scratch("leads.json"),
  ORCHESTRATOR_FILE: scratch("orchestrator.json"),
  SIGNAL_HUB_FILE: scratch("signal-hub.json"),
  TMF_FILE: scratch("tmf.json"),
});
process.on("exit", () => fs.rmSync(SCRATCH, { recursive: true, force: true }));

const { AGENTS, CONTACTS } = await import("../server/personas.js");
const { industry } = await import("../server/industry.js");
const { TELECOM } = await import("../server/industry-telecom.js");
const { checkScenario } = await import("../server/designer.js");
const { workflows } = await import("../server/workflows.js");
const { default: custom, flowForTests } = await import("../server/playbooks/custom.js");
const { cases } = await import("../server/cases.js");
const { useChannels } = await import("../server/case-channels.js");
const { extractFields, isRef, refCodesIn } = await import("../server/case-replies.js");
const { settings } = await import("../server/settings.js");
const { platformEvents } = await import("../server/platform-events.js");
const { emailDesk } = await import("../server/email-desk.js");
const { orchestrator } = await import("../server/orchestrator.js");

// The telecom edition, its people as an installed pack makes them.
industry.active = () => industry.pack("telecom");
for (const sp of TELECOM.specialists) AGENTS[`x_${sp.ref}`] ??= { key: `x_${sp.ref}`, name: sp.name, title: sp.title, custom: true };
for (const c of TELECOM.contacts) CONTACTS[c.key] ??= { ...c };
Object.assign(CONTACTS.c_splicing_lead, { phone: "+97455572202", realEmail: "arjun@gulffiberworks.example" });

// ---- the channels, recorded ----
const sent = [];
useChannels({
  email: async (spec) => (sent.push({ channel: "email", ...spec }), { id: `M-${sent.length}`, status: "sent", deliveredTo: spec.to?.realEmail ?? "demo@example.invalid" }),
  whatsapp: async (spec) => (sent.push({ channel: "whatsapp", ...spec }), { id: `W-${sent.length}`, status: "sent", phone: spec.to }),
  sms: async (spec) => (sent.push({ channel: "sms", ...spec }), { id: `S-${sent.length}`, status: "sent", phone: spec.to }),
  a2a: async (spec) => (sent.push({ channel: "a2a", ...spec }), { reply: "Crew B dispatched to MH-114, ETA 45 minutes", state: "completed", data: null, exchange: { id: `A2A-${sent.length}` } }),
  teams: async (person, notice) => (sent.push({ channel: "teams", person, notice }), { ok: true, copy: { activityId: `T-${sent.length}` } }),
  may: () => "allow",
  person: (ref) => (ref === "user:u-2" ? { id: "u-2", upn: "noor@example.invalid", name: "Noor Al-Jaber", email: "noor@example.invalid", realEmail: "noor@example.invalid" } : null),
  owner: (owner) => (owner?.kind === "person" ? { id: owner.id, upn: owner.upn ?? null, name: owner.name, email: "owner@example.invalid", realEmail: "owner@example.invalid" } : null),
});

const me = { kind: "signed-in", id: "u-1", name: "Hamad Saleh", upn: "hamad@example.invalid" };
const H = 3_600_000;
const iso = (ms) => new Date(ms).toISOString();
const partner = { role: "partner", kind: "external", name: "Eng. Tariq Mansour", org: "Gulf FiberWorks", contact: { email: "tariq@gulffiberworks.example", whatsapp: "+97455501234", phone: "+97455501234" } };
const supplier = { role: "supplier", kind: "external", name: "Salma Haddad", org: "Doha Cables", contact: { phone: "+97455509999" } };
const commitmentOf = (c, partyName) => c.commitments.find((cm) => c.parties.find((p) => p.id === cm.partyId)?.name === partyName);
const events = (type) => platformEvents.recent({ types: [type], limit: 50 });

beforeEach(async () => {
  cases.resetForTests();
  sent.length = 0;
  platformEvents.resetForTests();
  await settings.reset("cases.rules");
});

after(() => {
  flowForTests.clear();
  flowForTests.setNow(null);
});

test("a case's status follows what it waits on: waiting, at risk, overdue; its time left and who it waits on", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-11-26T07:00:00Z") });
  let c = await cases.create({ title: "Ooredoo: 12 new 5G tower links in Lusail", kind: "service-order", priority: "high", customer: { id: "ACC-OOREDOO", name: "Ooredoo" }, dueAt: iso(Date.now() + 3 * 24 * H) }, me);
  assert.match(c.id, /^CS-[0-9A-F]{6}$/);
  assert.equal(c.status, "open", "nothing asked yet: the case's own move");
  assert.equal(c.owner.name, "Hamad Saleh");
  assert.equal(c.parties[0].role, "customer", "the customer named is a party");
  assert.deepEqual(c.verification.checks.map((x) => x.label), ["Delivered and tested", "Customer accepted", "Billing started"]);
  c = await cases.addParty(c.id, partner, me);
  const tariq = c.parties.find((p) => p.name === partner.name);
  c = await cases.request(c.id, { partyId: tariq.id, what: "Confirm the splicing crew and its arrival time for MH-114", dueAt: iso(Date.now() + 4 * H), channel: "whatsapp" }, me);
  const cm = commitmentOf(c, partner.name);
  assert.ok(isRef(cm.ref), cm.ref);
  assert.equal(cm.status, "requested");
  assert.equal(cm.request.outcome, "sent");
  assert.equal(c.status, "waiting", "every open item waits on another party");
  assert.deepEqual(c.waitingOn.map((w) => [w.name, w.overdue]), [["Gulf FiberWorks", false]]);
  assert.equal(c.sla.remainingMin, 3 * 24 * 60);
  assert.equal(c.sla.breached, false);
  const message = sent.find((m) => m.channel === "whatsapp");
  assert.match(message.text, new RegExp(`Ref ${cm.ref}`), "the request carries its reference");
  assert.match(message.text, /\/api\/public\/party\/[A-Za-z0-9_-]{43}/, "and the party's update link");
  assert.equal(c.parties.find((p) => p.id === tariq.id).link.active, 1);
  assert.equal(events("case.opened").length, 1);
  assert.equal(events("case.commitment-requested")[0].data.ref, cm.ref);

  const list = cases.list({}, me);
  assert.deepEqual(list.counts, { open: 1, waiting: 1, atRisk: 0, overdue: 0, resolved7d: 0, mine: 1 });
  assert.deepEqual(list.waitingOn, [{ org: "Gulf FiberWorks", name: "Eng. Tariq Mansour", role: "partner", open: 1, overdue: 0 }]);
  assert.equal(list.cases[0].timeline, undefined, "the board leaves the timelines out");
  assert.equal(cases.list({ status: "overdue" }, me).cases.length, 0);
  assert.equal(cases.list({ q: cm.ref }, me).cases.length, 1, "found by a commitment's reference");
  assert.equal(cases.list({ party: "fiberworks" }, me).cases.length, 1);
  assert.equal(cases.list({ owner: "me" }, { name: "Someone Else", id: "u-9" }).cases.length, 0);

  // Five hours on: past its due time and the hour's grace.
  t.mock.timers.setTime(Date.parse("2026-11-26T12:05:00Z"));
  c = cases.get(c.id);
  assert.equal(c.commitments[0].status, "overdue");
  assert.equal(c.status, "overdue");
  assert.equal(c.waitingOn[0].overdue, true);

  // A case due within the risk window (8 hours) is at risk.
  const soon = await cases.create({ title: "Fault on the MoI circuit", kind: "fault", dueAt: iso(Date.now() + 5 * H) }, me);
  assert.equal(soon.status, "at-risk");
  assert.equal(soon.sla.atRisk, true);
});

test("reminders and chases follow the rules in working hours; an overdue party reaches the owner once", async (t) => {
  // Thursday 26 November 2026, 10:00 in Doha (UTC+3); the working week is Sunday to Thursday, 08:00 to 17:00.
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-11-26T07:00:00Z") });
  let c = await cases.create({ title: "Ooredoo: 5G backhaul at Lusail Marina", kind: "fault", parties: [partner] }, me);
  const party = c.parties.find((p) => p.name === partner.name);
  c = await cases.request(c.id, { partyId: party.id, what: "Confirm the splicing crew for MH-114", dueAt: "2026-11-26T11:00:00Z", channel: "email" }, me);
  let cm = c.commitments[0];
  assert.equal(cm.nextChaseAt, "2026-11-26T10:00:00.000Z", "reminded when a quarter of the time is left (at least an hour before)");
  sent.length = 0;

  await cases.tick(Date.parse("2026-11-26T09:59:00Z"));
  assert.equal(sent.length, 0, "not before its time");
  t.mock.timers.setTime(Date.parse("2026-11-26T10:00:00Z"));
  await cases.tick();
  cm = cases.get(c.id).commitments[0];
  assert.deepEqual(cm.chases.map((x) => [x.kind, x.outcome, x.channel]), [["reminder", "sent", "email"]]);
  assert.match(sent[0].subject, new RegExp(`^Reminder · Ref ${cm.ref}`));
  assert.equal(cm.nextChaseAt, "2026-11-26T11:00:00.000Z", "then chased when it falls due");

  t.mock.timers.setTime(Date.parse("2026-11-26T11:00:00Z"));
  await cases.tick();
  cm = cases.get(c.id).commitments[0];
  assert.deepEqual(cm.chases.map((x) => x.kind), ["reminder", "chase"]);
  assert.match(sent.at(-1).subject, /^Overdue · Ref/);
  // Four hours later is 18:00 on a Thursday: the next chase waits for Sunday at 08:00 in Doha.
  assert.equal(cm.nextChaseAt, "2026-11-29T05:00:00.000Z");

  // An hour's grace after the due time it is overdue: the owner is told (email and Teams) once, and it is an event.
  t.mock.timers.setTime(Date.parse("2026-11-26T12:01:00Z"));
  sent.length = 0;
  await cases.tick();
  await cases.tick();
  const view = cases.get(c.id);
  cm = view.commitments[0];
  assert.equal(cm.status, "overdue");
  assert.equal(cm.escalatedTo.name, "Hamad Saleh");
  assert.deepEqual(cm.escalatedTo.via, ["email", "teams"]);
  assert.equal(sent.filter((m) => m.channel === "email").length, 1, "told once, not on every look");
  assert.match(sent[0].subject, /^Overdue: Gulf FiberWorks · Confirm the splicing crew/);
  const overdue = events("case.commitment-overdue");
  assert.equal(overdue.length, 1);
  assert.equal(overdue[0].data.escalatedTo, "Hamad Saleh");
  assert.equal(overdue[0].data.chases, 2);
  assert.ok(view.timeline.some((e) => e.kind === "handoff" && /Told Hamad Saleh/.test(e.text)));

  // Their answer stops the chasing; done, the case resolves itself (no mission is still at work).
  await cases.captureReply({ channel: "whatsapp", from: "+974 5550 1234", text: "Crew finished, all done" });
  const done = cases.get(c.id);
  assert.equal(done.commitments[0].status, "done");
  assert.equal(done.commitments[0].nextChaseAt, null);
  assert.equal(done.status, "resolved");
});

test("chasing stops at the most the rules allow; working hours can be switched off", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-11-27T07:00:00Z") });
  await settings.save("cases.rules", { workingHoursOnly: false, maxChases: 2, chaseEveryHours: 1, reminderPct: 0 });
  let c = await cases.create({ title: "Spare OLT line card", kind: "request", parties: [supplier] }, me);
  c = await cases.request(c.id, { partyId: c.parties[0].id, what: "Deliver the OLT line card to the Lusail CO", dueAt: "2026-11-27T08:00:00Z", channel: "sms" }, me);
  assert.equal(c.commitments[0].nextChaseAt, "2026-11-27T08:00:00.000Z", "a Friday: no working hours to wait for, no reminder");
  for (const at of ["2026-11-27T08:00:00Z", "2026-11-27T09:00:00Z", "2026-11-27T10:00:00Z", "2026-11-27T11:00:00Z"]) {
    t.mock.timers.setTime(Date.parse(at));
    await cases.tick();
  }
  const cm = cases.get(c.id).commitments[0];
  assert.deepEqual(cm.chases.map((x) => x.at), ["2026-11-27T08:00:00.000Z", "2026-11-27T09:00:00.000Z"]);
  assert.equal(cm.nextChaseAt, null, "then only the owner follows up");
});

test("replies are matched by their reference, else by the one party whose number or address it is", async () => {
  let c = await cases.create({ title: "Lusail ring maintenance", kind: "change", parties: [partner, supplier, { ...supplier, name: "Team mailbox A", org: "Shared Services", contact: { phone: "+97455500000" } }, { ...supplier, name: "Team mailbox B", org: "Other Services", contact: { phone: "+97455500000" } }] }, me);
  const ids = Object.fromEntries(c.parties.map((p) => [p.name, p.id]));
  const ask = async (name, what, channel) => (c = await cases.request(c.id, { partyId: ids[name], what, channel, dueAt: iso(Date.now() + 8 * H) }, me));
  await ask(partner.name, "Book a splicing crew for Sunday night", "whatsapp");
  await ask(supplier.name, "Confirm the delivery of 2 km of 96-core cable", "sms");
  await ask("Team mailbox A", "Confirm the change window", "sms");
  await ask("Team mailbox B", "Confirm the access escort", "sms");
  const cable = commitmentOf(c, supplier.name);

  // By its reference, from anywhere, in any case.
  let r = await cases.captureReply({ channel: "email", from: "someone@elsewhere.example", subject: `RE: Ref ${cable.ref}: Confirm the delivery`, text: "Truck leaves the yard tomorrow morning, ETA 10:30." });
  assert.deepEqual([r.matched, r.commitmentId, r.how, r.status], [true, cable.id, "reference", "in-progress"]);
  let view = cases.get(c.id);
  assert.equal(commitmentOf(view, supplier.name).status, "in-progress");
  assert.ok(commitmentOf(view, supplier.name).reply.fields.eta, "the ETA is read");
  assert.equal(commitmentOf(view, supplier.name).reply.via, "email");
  const replied = events("case.reply-received");
  assert.equal(replied.length, 1);
  assert.equal(replied[0].data.ref, cable.ref);
  // A code quoted alone, in lower case, is still its code.
  r = await cases.captureReply({ channel: "sms", from: "+97400000000", text: `${cable.ref.toLowerCase()} delivered` });
  assert.equal(r.matched, true);
  assert.equal(commitmentOf(cases.get(c.id), supplier.name).status, "done");

  // By the sender: the one party whose number it is, their newest open commitment, when it reads as an answer.
  r = await cases.captureReply({ channel: "whatsapp", from: "0097455501234", text: "Crew B booked, on site Sunday 01:00" });
  assert.deepEqual([r.matched, r.how, r.status], [true, "sender", "in-progress"]);
  // New business from that number is not taken for an answer.
  r = await cases.captureReply({ channel: "whatsapp", from: "+97455501234", text: "Could you quote us a new 10G link to Lusail?" });
  assert.equal(r.matched, false);
  // A number two parties share says nothing about who wrote: their reference is needed.
  r = await cases.captureReply({ channel: "sms", from: "+97455500000", text: "Done" });
  assert.equal(r.matched, false);
  assert.equal(cases.matchReply({ channel: "sms", from: "+97455500000", text: `Ref ${commitmentOf(view, "Team mailbox B").ref} done` })?.how, "reference");
  // Nothing open from an unknown sender.
  assert.equal(cases.matchReply({ channel: "email", from: "nobody@example.invalid", subject: "Hello", text: "Done" }), null);
});

test("reading a reply: done, in progress or held up, an ETA in the organisation's time zone, declining", () => {
  const now = Date.parse("2026-11-27T10:00:00Z");
  assert.deepEqual(extractFields("Crew on site, ETA 14:30", { now }), { status: "in-progress", eta: "2026-11-27T11:30:00.000Z", declined: false, sure: true });
  assert.equal(extractFields("All done, splicing completed", { now }).status, "done");
  assert.equal(extractFields("Not done yet, waiting for the permit", { now }).status, "blocked");
  assert.deepEqual(extractFields("We decline this job", { now }), { status: "blocked", eta: null, declined: true, sure: true });
  assert.equal(extractFields("No problem, there in 40 minutes", { now }).eta, "2026-11-27T10:40:00.000Z");
  assert.equal(extractFields("ok", { now }).sure, false, "nothing plain: the AI reads it (or it is taken as in progress)");
  assert.deepEqual(refCodesIn("RE: Ref K7P3QA: crew", null), ["K7P3QA"]);
  assert.deepEqual(refCodesIn("STATUS update", new Set(["K7P3QA"])), [], "a six-letter word is not a code unless it is one we gave");
});

test("a partner agent's answer over A2A is taken at once; held up or declined reaches the owner", async () => {
  let c = await cases.create({ title: "Emergency permit at Lusail", kind: "fault", parties: [{ role: "partner", kind: "agent", name: "FiberWorks Dispatch", org: "Gulf FiberWorks", contact: { a2a: "gulf-fiberworks" } }, supplier] }, me);
  c = await cases.request(c.id, { partyId: c.parties[0].id, what: "Dispatch a splicing crew to MH-114", channel: "a2a", dueAt: iso(Date.now() + 2 * H) }, me);
  const a2a = sent.find((m) => m.channel === "a2a");
  assert.equal(a2a.partner, "gulf-fiberworks");
  assert.equal(a2a.purpose, "case");
  let cm = c.commitments[0];
  assert.equal(cm.status, "in-progress", "their agent's answer, read: dispatched, with an ETA");
  assert.ok(cm.reply.fields.eta);
  c = await cases.request(c.id, { partyId: c.parties[1].id, what: "Deliver two splice closures", channel: "sms", dueAt: iso(Date.now() + 2 * H) }, me);
  sent.length = 0;
  cm = c.commitments[1];
  await cases.captureReply({ channel: "sms", from: supplier.contact.phone, text: `Ref ${cm.ref}: cannot deliver today, no stock` });
  const view = cases.get(c.id);
  assert.equal(view.commitments[1].reply.fields.status, "blocked");
  assert.equal(view.commitments[1].nextChaseAt, null, "no more chasing someone held up");
  assert.ok(sent.some((m) => m.channel === "email" && /^Held up: Doha Cables/.test(m.subject)), "the owner hears it");
});

test("a reply taken by phone is recorded by hand; taking a request back stops it", async () => {
  let c = await cases.create({ title: "Access to the Pearl CO", kind: "request", parties: [supplier] }, me);
  c = await cases.request(c.id, { partyId: c.parties[0].id, what: "Send the escort's name", channel: "call", dueAt: iso(Date.now() + 2 * H) }, me);
  assert.equal(c.commitments[0].request.outcome, "manual", "a call is made by a person");
  assert.equal(sent.length, 0);
  c = await cases.update(c.id, c.commitments[0].id, { status: "in-progress", eta: "2026-12-01T09:30", note: "Escort is Faisal" }, me);
  assert.equal(c.commitments[0].reply.via, "manual");
  assert.equal(c.commitments[0].reply.fields.eta, "2026-12-01T06:30:00.000Z", "a local time in the organisation's time zone");
  c = await cases.update(c.id, c.commitments[0].id, { status: "cancelled", note: "Not needed after all" }, me);
  assert.equal(c.commitments[0].status, "cancelled");
  await assert.rejects(cases.update(c.id, c.commitments[0].id, { status: "maybe" }, me), /Status: done, in-progress, blocked, declined or cancelled/);
});

test("a case resolved by its answers opens again when a party is asked for something new", async () => {
  let c = await cases.create({ title: "Spare splice closures for Lusail", kind: "request", parties: [supplier] }, me);
  c = await cases.request(c.id, { partyId: c.parties[0].id, what: "Deliver two splice closures", channel: "call", dueAt: iso(Date.now() + 2 * H) }, me);
  c = await cases.update(c.id, c.commitments[0].id, { status: "done", note: "Delivered" }, me);
  assert.equal(c.status, "resolved", "everything asked is done");
  c = await cases.request(c.id, { partyId: c.parties[0].id, what: "Deliver a third closure", channel: "call", dueAt: iso(Date.now() + 2 * H) }, me);
  assert.notEqual(c.status, "resolved", "a new ask reopens it");
  assert.equal(c.resolvedAt, null);
});

test("verification: a case closes once every check is done, or with a person's reason; the close is an event", async () => {
  let c = await cases.create({ title: "Fibre cut on LUS-WB-02 at km 2.4", kind: "fault" }, me);
  assert.equal(c.verification.required, true);
  await assert.rejects(cases.close(c.id, { outcome: "Restored" }, me), (error) => error.status === 409 && /Every check must be done/.test(error.message));
  for (const check of c.verification.checks) c = await cases.verify(c.id, { checkId: check.id, done: true, evidence: check.id === "VC-1" ? "OTDR clean both ways" : null }, me);
  assert.equal(c.verification.verifiedBy, "Hamad Saleh");
  assert.equal(c.verification.checks[0].evidence, "OTDR clean both ways");
  c = await cases.close(c.id, { outcome: "Restored and tested", note: "Third-party excavation" }, me);
  assert.equal(c.status, "closed");
  assert.ok(c.closedAt);
  assert.equal(c.closure.by.name, "Hamad Saleh");
  let closed = events("case.closed");
  assert.equal(closed[0].data.override, false);

  let other = await cases.create({ title: "Complaint: late order at Ras Laffan", kind: "complaint" }, me);
  await assert.rejects(cases.close(other.id, { outcome: "Answered", override: "no" }, me), /Every check must be done/);
  other = await cases.close(other.id, { outcome: "Answered", override: "The client closed it in the review" }, me);
  assert.equal(other.closure.override, "The client closed it in the review");
  closed = events("case.closed");
  const overridden = closed.find((e) => e.data.caseId === other.id);
  assert.deepEqual([overridden.data.override, overridden.data.reason, overridden.data.notDone], [true, "The client closed it in the review", "Customer told the outcome, Fix confirmed"], "the audit log hears why, through the event");
  await assert.rejects(cases.request(other.id, { partyId: "PT-000000", what: "x" }, me), /closed: reopen it first/);
  other = await cases.patch(other.id, { status: "open" }, me);
  assert.equal(other.status, "open");
  assert.equal(other.closedAt, null);
});

test("the summary for leaders: the AI's when it can, else written from the facts", async () => {
  let c = await cases.create({ title: "Vodafone: 40G for MWC Doha", kind: "service-order", parties: [partner] }, me);
  c = await cases.request(c.id, { partyId: c.parties[0].id, what: "Book two crews for the DECC", channel: "email", dueAt: iso(Date.now() + 6 * H) }, me);
  c = await cases.summarize(c.id);
  assert.equal(c.summaryBy, "facts", "the model is off in the tests");
  assert.match(c.summary, /Vodafone: 40G for MWC Doha is (waiting on others|at risk|open)/);
  assert.match(c.summary, /It waits on Gulf FiberWorks/);
});

test("performance: closed, on time, cycle time, chases and replies, by party and kind, and the trend", async () => {
  let c = await cases.create({ title: "Fault at Al Wakrah", kind: "fault", dueAt: iso(Date.now() + 48 * H), parties: [partner] }, me);
  c = await cases.request(c.id, { partyId: c.parties[0].id, what: "Check cabinet AWK-C12", channel: "whatsapp", dueAt: iso(Date.now() + 2 * H) }, me);
  await cases.captureReply({ channel: "whatsapp", from: partner.contact.whatsapp, text: `Ref ${c.commitments[0].ref} fixed, all done` });
  await cases.close(c.id, { outcome: "Fixed", override: "Verified on the call" }, me);
  const p = cases.performance({ range: "7d" });
  assert.equal(p.kpis.closed, 1);
  assert.equal(p.kpis.onTimePct, 100);
  assert.equal(p.kpis.repliesCaptured, 1);
  assert.equal(p.kpis.autoClosedPct, 0, "a person closed it");
  assert.deepEqual(p.byParty.map((r) => [r.org, r.commitments, r.onTimePct]), [["Gulf FiberWorks", 1, 100]]);
  assert.deepEqual(p.byKind.map((r) => [r.kind, r.closed]), [["fault", 1]]);
  assert.equal(p.trend.length, 7);
  assert.equal(p.trend.at(-1).opened, 1);
  assert.equal(p.trend.at(-1).closed, 1);
});

test("nothing is recorded, sent or written before the store is loaded (other modules' tests)", async () => {
  cases.resetForTests({ loaded: false });
  assert.equal(cases.matchReply({ channel: "sms", from: "+97455501234", text: "done" }), null);
  assert.deepEqual(await cases.captureReply({ channel: "sms", from: "+97455501234", text: "done" }), { matched: false });
  assert.equal(await cases.fromPlan({ thread: { id: "TH-000001" }, plan: { title: "x", steps: [] } }), null);
  assert.throws(() => cases.list(), /not available/);
});

// ---- a mission's step asks a party, and their reply resumes the step that waits for it ----

class Engine extends EventEmitter {
  items = new Map();
  sent = [];
  get(id) {
    return this.items.get(id) ?? null;
  }
  list() {
    return [...this.items.values()];
  }
  async create(playbook, spec) {
    const now = new Date().toISOString();
    const w = { id: `WF-${String(this.items.size + 1).padStart(6, "A")}`, type: playbook.type, label: playbook.label, lead: spec.lead ?? playbook.lead, title: "", status: "working", statusText: "Starting", guestId: null, guestName: spec.guestName ?? null, trigger: spec.trigger ?? "operator", clock: "12:10", data: spec.data, steps: [], calls: [], emails: [], createdAt: now, updatedAt: now };
    w.title = playbook.title(w);
    this.items.set(w.id, w);
    Promise.resolve().then(() => playbook.onRelease(this, this.get(w.id)));
    return w;
  }
  async update(id, mutate) {
    const current = this.items.get(id);
    if (!current) return null;
    const next = structuredClone(current);
    if (mutate(next) === false) return null;
    if (["completed", "cancelled", "rejected"].includes(current.status)) Object.assign(next, { status: current.status, statusText: current.statusText });
    this.items.set(id, next);
    await Promise.resolve();
    this.emit("workflow", next);
    return next;
  }
  step(w, key, patch) {
    const s = w.steps.find((x) => x.key === key);
    if (s) Object.assign(s, patch, { at: new Date().toISOString(), clock: "12:10" });
  }
  addCall(w, call) {
    w.calls.push({ id: `C-${w.calls.length + 1}`, ...call });
    return w.calls.at(-1);
  }
  cancelCalls() {}
  async permitted() {
    return { ok: true };
  }
  async email(id, spec) {
    this.sent.push({ channel: "email", mission: id, to: spec.to?.name, subject: spec.subject });
    return { id: `EM-${this.sent.length}`, status: "sent", to: spec.to, deliveredTo: spec.to?.realEmail ?? "inbox@example.invalid" };
  }
  async whatsapp(id, spec) {
    this.sent.push({ channel: "whatsapp", mission: id, to: spec.name, text: spec.text });
    return { id: `WA-${this.sent.length}`, status: "sent", phone: spec.to };
  }
  async sms(id, spec) {
    this.sent.push({ channel: "sms", mission: id, to: spec.name, text: spec.text });
    return { id: `SM-${this.sent.length}`, status: "sent", phone: spec.to };
  }
  pause() {
    return Promise.resolve();
  }
}
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(fn, what, timeout = 4000) {
  const end = Date.now() + timeout;
  for (;;) {
    const v = fn();
    if (v) return v;
    if (Date.now() > end) throw new Error(`Timed out waiting for ${what}`);
    await sleep(5);
  }
}
let scenarioNo = 0;
const process_ = (steps) => checkScenario({ name: `Crew for MH-114 ${++scenarioNo}`, leadAgent: "operations", trigger: { type: "manual" }, subject: { type: "none" }, steps }, `SC-CASE0${scenarioNo}`).scenario;

test("a designed step that asks a party records a commitment on the mission's case; their reply resumes the wait", async () => {
  const engine = new Engine();
  const scenario = process_([
    { id: "s1", type: "email", agent: "transport", to: "c_splicing_lead", subject: "Crew for MH-114", message: "Please confirm a splicing crew and its arrival time for MH-114.", next: "s2" },
    { id: "s2", type: "wait", for: "reply", from: "s1", timeoutMinutes: 90, capture: "Crew answer", next: "s3" },
    { id: "s3", type: "end", summary: "Crew confirmed: {Crew answer}" },
  ]);
  const w = await custom.create(engine, { scenario, trigger: "operator" });
  await until(() => engine.get(w.id)?.steps.find((s) => s.key === "s2")?.status === "waiting", "the wait");
  const found = cases.find({ mission: w.id });
  assert.ok(found, "the mission's case was opened");
  assert.equal(found.origin.kind, "mission");
  let c = cases.get(found.id);
  const cm = c.commitments[0];
  assert.equal(c.parties.find((p) => p.id === cm.partyId).org, "Gulf FiberWorks");
  assert.deepEqual(cm.step, { missionId: w.id, stepIndex: 0, key: "s1", stepId: "s1" });
  assert.equal(cm.what, "Crew for MH-114");
  assert.equal(cm.request.to, "arjun@gulffiberworks.example");
  assert.equal(Math.round((Date.parse(cm.dueAt) - Date.parse(cm.requestedAt)) / 60_000), 90, "due when the wait gives up");

  const r = await cases.captureReply({ channel: "email", from: "arjun@gulffiberworks.example", subject: `RE: Crew for MH-114 · Ref ${cm.ref}`, text: "Crew B confirmed, on site at 23:30." });
  assert.equal(r.resumed, true);
  const done = await until(() => (engine.get(w.id).status === "completed" ? engine.get(w.id) : null), "the mission to carry on");
  assert.match(done.steps.find((s) => s.key === "s2").detail, /replied by email: “Crew B confirmed, on site at 23:30\.”/);
  assert.match(done.statusText, /Crew confirmed: Crew B confirmed/);
  c = cases.get(found.id);
  assert.equal(c.commitments[0].status, "in-progress");
  assert.ok(c.timeline.some((e) => e.kind === "mission" && /carried on/.test(e.text)));
});

test("confirming an AI Orchestrator plan opens its case; the plan's asks are asked when their mission step runs", async () => {
  const { access } = await import("../server/access.js");
  const { cleanPlan, evaluate } = await import("../server/orchestrator.js");
  const real = { effective: access.effective, check: access.check, start: workflows.start, get: workflows.get };
  access.effective = () => ({ roles: [], permissions: new Set(["missions.start", "messages.send", "calls.place", "missions.approve", "view.operations", "designer.processes"]), all: false, approvalLimit: null });
  access.check = () => ({ ok: true });
  const missions = new Map();
  workflows.start = async (type, input) => {
    const w = { id: `WF-${String(missions.size + 1).padStart(6, "B")}`, type, title: input?.scenario?.name ?? type, lead: input?.scenario?.leadAgent ?? null, status: "working", statusText: "Working", steps: [{ key: "s1" }, { key: "s2" }], calls: [], data: { scenario: input?.scenario, log: [], visits: [] }, createdAt: new Date().toISOString() };
    missions.set(w.id, w);
    return w;
  };
  workflows.get = (id) => missions.get(id) ?? null;
  try {
    const plan = cleanPlan({
      title: "12 new 5G tower links in Lusail",
      summary: "Crews and site access for Ooredoo's 12 new tower links",
      lead_agent: "frontoffice",
      customer: "Ooredoo",
      steps: [
        { type: "partner", agent: "transport", title: "Ask Gulf FiberWorks for two splicing crews", partner_agent: "gulf-fiberworks", message: "Two splicing crews for 12 tower links in Lusail in January: please confirm.", capture: "Crews" },
        { type: "email", agent: "frontoffice", to: "c_splicing_lead", subject: "Site survey for the Lusail towers", message: "Please confirm the survey dates for the 12 towers." },
      ],
    });
    const thread = orchestrator.create(me);
    thread.plan = { ...evaluate(plan, me), version: 1 };
    thread.status = "proposed";
    const done = await orchestrator.confirm(thread.id, me, { version: 1 });
    assert.match(done.execution.caseId, /^CS-/);
    let c = cases.get(done.execution.caseId);
    const mission = done.execution.missions[0].id;
    assert.equal(c.title, "Ooredoo: 12 new 5G tower links in Lusail");
    assert.equal(c.kind, "service-order");
    assert.deepEqual(c.customer, { id: "ACC-OOREDOO", name: "Ooredoo" });
    assert.deepEqual(c.origin, { kind: "orchestrator", ref: thread.id, label: "AI Orchestrator plan “12 new 5G tower links in Lusail”" });
    assert.equal(c.owner.name, "Hamad Saleh");
    assert.deepEqual(c.links.threads, [thread.id]);
    assert.deepEqual(c.links.missions, [mission]);
    assert.deepEqual(c.parties.map((p) => [p.role, p.org]).sort(), [["customer", "Ooredoo"], ["partner", "Gulf FiberWorks"], ["partner", "Gulf FiberWorks"]].sort());
    assert.deepEqual(c.commitments.map((cm) => [cm.channel, cm.request.outcome, cm.source.stepId, cm.source.missionId]), [["a2a", "pending", "s1", mission], ["email", "pending", "s2", mission]]);
    assert.equal(c.commitments[0].what, "Two splicing crews");
    assert.equal(c.status, "open", "nothing asked yet: the work is the case's own");
    assert.equal(events("case.commitment-requested").length, 0, "nothing requested before its step runs");

    // The mission's partner step runs: the plan's own commitment is asked now (no second one).
    const w = missions.get(mission);
    c = await cases.missionAsked(null, w, { step: { id: "s1", agent: "transport" }, key: "s1", kind: "partner", channel: "a2a", partner: "gulf-fiberworks", text: "Two splicing crews for 12 tower links in Lusail in January: please confirm." });
    assert.equal(c.commitments.length, 2);
    assert.equal(c.commitments[0].request.outcome, "sent");
    assert.deepEqual(c.commitments[0].step, { missionId: mission, stepIndex: 0, key: "s1", stepId: "s1" });
    assert.equal(events("case.commitment-requested").length, 1);
    assert.equal(c.status, "waiting");
  } finally {
    Object.assign(access, { effective: real.effective, check: real.check });
    Object.assign(workflows, { start: real.start, get: real.get });
  }
});

test("a reply that quotes a case's reference is recorded on the case, never planned as new work by the email desk", async () => {
  let c = await cases.create({ title: "Ashghal permit for Lusail Marina", kind: "change", parties: [partner] }, me);
  c = await cases.request(c.id, { partyId: c.parties[0].id, what: "Issue the road-opening permit", channel: "email", dueAt: iso(Date.now() + 24 * H) }, me);
  const ref = c.commitments[0].ref;
  const create = orchestrator.create;
  const planned = [];
  orchestrator.create = (...args) => (planned.push(args), create.apply(orchestrator, args));
  try {
    const outcome = await emailDesk.handle({
      record: { id: "IN-0001", receivedAt: new Date().toISOString() },
      msg: { subject: `Re: Ref ${ref}: Issue the road-opening permit`, own: "Permit issued: EP-26-0042.", text: "Permit issued: EP-26-0042.", from: { name: "Permits desk", address: "permits@ashghal.example" }, attachments: [] },
      t: { intent: "confirmation", summary: "The permit was issued", intentLabel: "Confirmation" },
      reply: async () => null,
      recent: () => 0,
    });
    assert.equal(planned.length, 0, "the AI Orchestrator was not asked to plan anything");
    assert.equal(outcome.route, "case");
    assert.equal(outcome.caseId, c.id);
    assert.match(outcome.statusText, new RegExp(`answered Ref ${ref} \\(done\\): recorded on case ${c.id}`));
    assert.equal(cases.get(c.id).commitments[0].status, "done");
    assert.equal(cases.get(c.id).commitments[0].inbound[0], "IN-0001");
    // What the inbox calls first (a shared-file request): an email that answers no case is left to the desk as before.
    assert.equal(await emailDesk.caseReply({ id: "IN-0002", receivedAt: new Date().toISOString() }, { subject: "New links for our Lusail towers", own: "Please quote 4 more tower links.", text: "Please quote 4 more tower links.", from: { name: "Procurement", address: "buy@ooredoo.example" }, attachments: [] }), null);
  } finally {
    orchestrator.create = create;
  }
});

test("a WhatsApp answer to a case is recorded there and thanked on WhatsApp, never a new chat with the concierge", async () => {
  const { whatsappConcierge } = await import("../server/whatsapp-agent.js");
  const { whatsapp } = await import("../server/whatsapp.js");
  const { config } = await import("../server/config.js");
  const own = Object.hasOwn(whatsapp, "send");
  const realSend = whatsapp.send;
  const back = [];
  whatsapp.send = async (spec) => (back.push(spec), { id: `WB-${back.length}`, status: "sent", phone: spec.to });
  try {
    let c = await cases.create({ title: "Fibre cut on LUS-WB-02 at km 2.4", kind: "fault", parties: [partner] }, me);
    c = await cases.request(c.id, { partyId: c.parties[0].id, what: "Send a splicing crew to LUS-WB-02", channel: "whatsapp", dueAt: iso(Date.now() + 4 * H) }, me);
    const ref = c.commitments[0].ref;
    const r = await whatsappConcierge.handle({ id: "wa-in-1", phone: "+97455501234", name: "Tariq", text: "Crew B on the way, ETA 45 minutes", createdAt: new Date().toISOString() });
    assert.equal(r.conversationId, null, "no chat with the concierge");
    assert.equal(r.caseReply.caseId, c.id);
    assert.equal(r.caseReply.how, "sender", "matched by the party's own number");
    assert.deepEqual(back.map((m) => [m.to, m.kind, m.text]), [["+97455501234", "case", `Thank you, Tariq: your update on Ref ${ref} is recorded. ${config.hotel.name}`]]);
    assert.equal(r.sent.id, "WB-1");
    assert.equal(cases.get(c.id).commitments[0].status, "in-progress");

    // Left empty in Admin › Messages, no thanks goes back.
    await settings.save("messages.cases", { thanksText: "" });
    const again = await whatsappConcierge.handle({ id: "wa-in-2", phone: "+97455501234", name: "Tariq", text: `Ref ${ref}: done, the splice is tested`, createdAt: new Date().toISOString() });
    assert.equal(again.caseReply.status, "done");
    assert.equal(again.text, null);
    assert.equal(back.length, 1);
  } finally {
    if (own) whatsapp.send = realSend;
    else delete whatsapp.send;
    await settings.reset("messages.cases");
  }
});
test("the routes' permissions: reading follows the operations, asking and chasing sends messages, changing manages missions", async () => {
  await import("../server/routes/cases.js");
  const { readRuleFor, ruleFor } = await import("../server/access.js");
  const cm = "/api/cases/CS-7F3A92/commitments/CM-1B2C3D";
  for (const [method, p, permission] of [
    ["POST", "/api/cases", "missions.start"],
    ["PATCH", "/api/cases/CS-7F3A92", "missions.manage"],
    ["POST", "/api/cases/CS-7F3A92/parties", "missions.start"],
    ["POST", "/api/cases/CS-7F3A92/commitments", "messages.send"],
    ["POST", `${cm}/chase`, "messages.send"],
    ["POST", `${cm}/update`, "missions.manage"],
    ["POST", "/api/cases/CS-7F3A92/notes", "view.operations"],
    ["POST", "/api/cases/CS-7F3A92/verify", "missions.manage"],
    ["POST", "/api/cases/CS-7F3A92/close", "missions.manage"],
    ["POST", "/api/cases/CS-7F3A92/summary", "view.operations"],
    ["POST", "/api/cases/CS-7F3A92/parties/PT-4D5E6F/link", "messages.send"],
    ["DELETE", "/api/cases/CS-7F3A92/parties/PT-4D5E6F/link", "messages.send"],
    ["POST", `/api/public/party/${"A".repeat(43)}`, null],
  ]) {
    const rule = ruleFor(method, p, { body: {} });
    assert.equal(rule.permission, permission, `${method} ${p}`);
    assert.ok(!rule.unmapped, `${method} ${p}`);
  }
  for (const p of ["/api/cases", "/api/cases/performance", "/api/cases/CS-7F3A92"]) assert.equal(readRuleFor(p).permission, "view.operations", p);
});