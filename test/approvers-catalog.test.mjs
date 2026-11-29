// Access management › Approvers: the catalogue of the kinds of approval (what arrives, from where, how the approvers are
// told), the kind each producer's requests are routed as, lists saved before the new kinds still working (the new kinds
// follow the kind they used to go to), the counts, the routing map of every approval and decision in the platform, and
// the billing dispute and central office access decisions going to their designated approvers. Nothing reaches Azure;
// every store is a temporary file.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

for (const [key, value] of Object.entries({ ACS_ENDPOINT: "https://acs.example.invalid", VOICELIVE_ENDPOINT: "https://ai.example.invalid", EMBEDDING_ENDPOINT: "https://ai.example.invalid", SEARCH_ENDPOINT: "https://search.example.invalid", CHAT_DEPLOYMENT: "" })) process.env[key] ??= value;
for (const key of ["SQL_SERVER", "SQL_DATABASE"]) delete process.env[key];
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), "approvers-catalog-"));
const file = (name) => path.join(DIR, name);
Object.assign(process.env, {
  APPROVERS_FILE: file("approvers.json"),
  DIRECTORY_FILE: file("directory.json"),
  DIRECTORY_SNAPSHOT_FILE: file("snapshot.json"),
  QNBN_FILE: file("qnbn.json"),
  AUDIT_LOG_FILE: file("audit-log.jsonl"),
  SETTINGS_FILE: file("settings.json"),
  ACCESS_FILE: file("access.json"),
  AGENT_ACCESS_FILE: file("agent-access.json"),
  INDUSTRY_FILE: file("industry.json"),
});
after(() => fs.rmSync(DIR, { recursive: true, force: true }));

const ALICE = "6f1c2a3b-4d5e-4f60-8a7b-9c0d1e2f3a4b";
const BOB = "1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d";
const CAROL = "2b3c4d5e-6f70-4b8c-9d0e-1f2a3b4c5d6e";
const DAN = "3c4d5e6f-7081-4c9d-8e1f-2a3b4c5d6e7f";
const user = (id, name, upn, jobTitle) => ({ id, displayName: name, userPrincipalName: upn, mail: upn, jobTitle, department: null, accountEnabled: true, userType: "Member" });
fs.writeFileSync(
  process.env.DIRECTORY_SNAPSHOT_FILE,
  JSON.stringify({ version: 1, syncedAt: "2026-11-01T00:00:00.000Z", users: [user(ALICE, "Alice Approver", "alice@example.com", "Finance Manager"), user(BOB, "Bob Builder", "bob@example.com", "Commercial Manager"), user(CAROL, "Carol Chen", "carol@example.com", "Duty NOC Manager"), user(DAN, "Dan Duty", "dan@example.com", "Service Desk Lead")], groups: [] }),
);
// A list saved by an earlier version: only the five kinds there were.
fs.writeFileSync(process.env.APPROVERS_FILE, JSON.stringify({ version: 1, types: { purchases: { people: [{ id: ALICE, name: "Alice Approver", note: "Finance" }] }, other: { people: [{ id: BOB, name: "Bob Builder", note: null }] }, discounts: { people: [{ id: CAROL, name: "Carol Chen", note: null }] } }, updatedAt: "2026-11-02T08:00:00.000Z", updatedBy: "Someone" }));

const { directory } = await import("../server/directory.js");
await directory.load();
const { APPROVAL_GROUPS, APPROVAL_TYPES, CHANNELS, ROUTING, SOURCES, approvers, countApprovals, typeOf, typeOfDecision, typeOfRequest, useMissions } = await import("../server/approvers.js");
await approvers.load({});

const person = (id, name, upn) => ({ kind: "signed-in", id, name, upn });
const alice = person(ALICE, "Alice Approver", "alice@example.com");
const bob = person(BOB, "Bob Builder", "bob@example.com");
const carol = person(CAROL, "Carol Chen", "carol@example.com");
const dan = person(DAN, "Dan Duty", "dan@example.com");
const OLD_KINDS = ["rates", "discounts", "purchases", "compensation", "other"];

test("the catalogue: every kind says what arrives, with examples, where it comes from, how approvers are told and its group", () => {
  const ids = APPROVAL_TYPES.map((t) => t.id);
  for (const key of OLD_KINDS) assert.ok(ids.includes(key), `${key} is still a kind (saved lists keep working)`);
  for (const key of ["orders", "credits", "access-requests", "processes", "autonomy"]) assert.ok(ids.includes(key), `${key} is a kind`);
  assert.equal(new Set(ids).size, ids.length);
  for (const t of APPROVAL_TYPES) {
    assert.equal(t.id, t.key);
    assert.ok(APPROVAL_GROUPS.includes(t.group), `${t.id}: group`);
    assert.ok(t.label && t.detail && t.limitNote, `${t.id}: label, detail and limit note`);
    assert.match(t.what, /\.$/, `${t.id}: what arrives, one sentence`);
    assert.ok(t.examples.telecom.length >= 2 && t.examples.telecom.length <= 3, `${t.id}: 2-3 telecom examples`);
    assert.ok(t.examples.telecom.every((e) => !/QNBN|Qatar National Broadband|\bdemo\b/i.test(e)), `${t.id}: examples in the organisation's visible words`);
    assert.ok(t.sources.length && t.sources.every((s) => SOURCES[s]), `${t.id}: known sources`);
    assert.ok(t.channels.includes("app") && t.channels.every((c) => CHANNELS[c]), `${t.id}: known channels, the app always`);
    // A kind falls back at most one step, to a kind that falls back nowhere.
    if (t.fallback) assert.ok(APPROVAL_TYPES.some((x) => x.id === t.fallback && !x.fallback), `${t.id}: falls back to a kind of its own`);
  }
  for (const g of APPROVAL_GROUPS) assert.ok(APPROVAL_TYPES.some((t) => t.group === g), `${g} has kinds`);
});

test("each producer's requests are routed as the kind they are", () => {
  const custom = (extra = {}) => ({ type: "custom", data: { scenario: { name: "A designed process", ...extra } } });
  const order = { type: "custom", data: { scenario: { name: "New service order" }, record: { source: "orders", id: "SO-26-4310" } } };
  const plan = { type: "custom", data: { scenario: { name: "A plan", origin: "orchestrator", thread: "TH-0A1B2C" } } };
  const cases = [
    // The AI agents' own operation gates (server/agent-access.js through workflows.permitted and the conversation tools).
    [{ kind: "tool", op: "fee.waive", what: "waive the late check-out fee", payload: { tool: "waive_fee" } }, "discounts"],
    [{ kind: "tool", op: "charge.post", what: "post a QAR 900 charge" }, "other"],
    [{ kind: "gate", op: "po.approve", what: "approve the call-out", missionId: "WF-AAAAAA" }, "purchases"],
    [{ kind: "call", op: "call.outbound", what: "phone Gulf FiberWorks", missionId: "WF-BBBBBB" }, "autonomy"],
    [{ kind: "mission-tool", op: "whatsapp.send", payload: { tool: "send_whatsapp" } }, "autonomy"],
    // Rate changes (the rate change playbook, the showcase stories) and the stories' purchase orders say their kind.
    [{ kind: "gate", op: "rate.change", payload: { approvalType: "rates", rate: { rate: 1850 } } }, "rates"],
    [{ kind: "gate", op: "po.approve", payload: { approvalType: "purchases", requester: null } }, "purchases"],
    // Designed processes: money keeps its kind wherever it is asked; the rest are the process's approvals.
    [[{ kind: "gate", op: "bms.control", what: "approve the change window", missionId: "WF-CCCCCC" }, custom()], "processes"],
    [[{ kind: "gate", op: "fee.waive", what: "approve the credit note", missionId: "WF-CCCCCC" }, custom()], "credits"],
    [[{ kind: "gate", op: "fee.waive", what: "approve the free days on SO-26-4224", missionId: "WF-CCCCCC" }, custom()], "credits"],
    [[{ kind: "gate", op: "fee.waive", what: "grant Ooredoo a goodwill credit with the CEO's sign-off", missionId: "WF-CCCCCC" }, custom()], "compensation"],
    [[{ kind: "gate", op: "fee.waive", what: "approve a 10% volume discount on three links", missionId: "WF-CCCCCC" }, custom()], "discounts"],
    [[{ kind: "gate", op: "po.approve", what: "approve the build of 12 tower links", missionId: "WF-CCCCCC" }, custom()], "purchases"],
    [[{ kind: "gate", op: "rate.change", what: "approve the wavelength offer", missionId: "WF-CCCCCC" }, custom()], "rates"],
    // Record steps: settling a billing dispute is a credit; deciding a site visit is central office access.
    [[{ kind: "gate", op: "fee.waive", what: "settle a billing dispute BD-26-014", missionId: "WF-CCCCCC" }, custom()], "credits"],
    [[{ kind: "gate", op: "crm.write", what: "decide central office access AR-26-0012", missionId: "WF-CCCCCC" }, custom()], "access-requests"],
    // The order intake's runs (Dynamics 365, TMF622): the order's approvals, its price changes and discounts their own.
    [[{ kind: "gate", op: "po.approve", what: "approve the commercial terms of order SO-26-4310 for Ooredoo", missionId: "WF-DDDDDD" }, order], "orders"],
    [[{ kind: "gate", op: "fee.waive", what: "approve a 10% volume discount", missionId: "WF-DDDDDD" }, order], "discounts"],
    // AI Orchestrator plans: their steps' gates and approval steps.
    [{ kind: "gate", op: null, what: "run the action", payload: { thread: "TH-0A1B2C", step: 2 } }, "processes"],
    [{ kind: "gate", op: "po.approve", what: "approve the crew", payload: { thread: "TH-0A1B2C", step: 3 } }, "purchases"],
    [[{ kind: "gate", op: "handoff.start", what: "approve the plan's sign-off", missionId: "WF-EEEEEE" }, plan], "processes"],
    // The email and service desks' plans: an agent acting beyond what it may do on its own.
    [{ kind: "plan", op: "handoff.start", opLabel: "Run a plan from an email", payload: { plan: { threadId: "TH-1", version: 1 }, inboundId: "IN-1" } }, "autonomy"],
    // A person's task is not an approval.
    [{ kind: "task", op: "handoff.start", payload: { task: { assignee: "Khalid", title: "Check the closure" }, approvalType: "tasks" } }, "tasks"],
    [{ kind: "gate", op: "handoff.start", payload: { task: { assignee: "Khalid", title: "Check the closure" } } }, "tasks"],
    // Records that are approvals of their own.
    [{ source: "dispute", id: "BD-26-014" }, "credits"],
    [{ source: "access", id: "AR-26-0012" }, "access-requests"],
    // An unknown thing is "anything else".
    [{}, "other"],
  ];
  for (const [input, expected] of cases) {
    const [item, mission] = Array.isArray(input) ? input : [input, null];
    assert.equal(typeOf(item, { mission }), expected, `${JSON.stringify(item).slice(0, 120)} → ${expected}`);
  }
  // Autonomous decisions: service recovery is compensation (as it always was); the rest the agents' own decisions.
  assert.equal(typeOfDecision({ category: "Service recovery", signalId: "s1", mode: "approval" }), "compensation");
  assert.equal(typeOfDecision({ category: "Predictive maintenance", signalId: "s2", mode: "approval" }), "autonomy");
  // The plan-time checks that only know the operation keep their answers.
  assert.deepEqual(["po.approve", "po.request", "fee.waive", "rate.change"].map((op) => typeOfRequest({ op })), ["purchases", "purchases", "discounts", "rates"]);
  // Raised requests find their mission through the engine (once the routes wire it).
  useMissions((id) => (id === "WF-DDDDDD" ? order : null));
  try {
    assert.equal(typeOfRequest({ kind: "gate", op: "po.approve", missionId: "WF-DDDDDD" }), "orders");
    assert.equal(typeOfRequest({ kind: "gate", op: "po.approve", missionId: "WF-ZZZZZZ" }), "purchases");
  } finally {
    useMissions(null);
  }
});

test("lists saved before the new kinds load as they were, and the new kinds follow the kind they used to go to", async () => {
  const view = approvers.view();
  assert.deepEqual(
    view.types.filter((t) => t.people.length).map((t) => [t.key, t.people.map((p) => p.name)]),
    [
      ["discounts", ["Carol Chen"]],
      ["purchases", ["Alice Approver"]],
      ["other", ["Bob Builder"]],
    ],
  );
  assert.equal(view.updatedBy, "Someone");
  // The kinds the agents' own actions, processes and orders used to be "anything else"; credits and goodwill, discounts.
  assert.deepEqual(approvers.route("autonomy").people.map((p) => p.name), ["Bob Builder"]);
  assert.deepEqual(approvers.route("autonomy").follows, { type: "other", label: "Anything else" });
  assert.deepEqual(approvers.route("processes").people.map((p) => p.name), ["Bob Builder"]);
  assert.deepEqual(approvers.route("credits").people.map((p) => p.name), ["Carol Chen"]);
  assert.deepEqual(approvers.route("compensation").people.map((p) => p.name), ["Carol Chen"]);
  // Central office access never had approvers: the roles decide, as before.
  assert.equal(approvers.route("access-requests").nominated, false);
  const refused = approvers.mayDecide(dan, { type: "autonomy" });
  assert.equal(refused.ok, false);
  assert.match(refused.message, /^Agent actions and autonomous decisions are approved by Bob Builder: the people nominated for Anything else in Access management › Approvers\.$/);
  assert.match(approvers.mayDecide(dan, { type: "other" }).message, /^Anything else is approved by Bob Builder: the people nominated in Access management › Approvers\.$/);
  assert.equal(approvers.mayDecide(bob, { type: "orders" }).ok, true);
  // Separation of duties holds for a kind that follows another.
  assert.equal(approvers.mayDecide(bob, { type: "processes", requester: { id: BOB } }).reason, "requester");
  // A list of its own wins: the new kinds save like the old ones, and unknown kinds are refused.
  const { changes } = await approvers.update({ types: { autonomy: [{ id: DAN, note: "Duty" }], orders: [{ id: CAROL }] } }, "Test administrator");
  assert.deepEqual(
    changes.map((c) => [c.type, c.from, c.to]),
    [
      ["autonomy", "nobody (follows Anything else)", "Dan Duty (Duty)"],
      ["orders", "nobody (follows Anything else)", "Carol Chen"],
    ],
  );
  assert.deepEqual(approvers.route("autonomy").people.map((p) => p.name), ["Dan Duty"]);
  assert.equal(approvers.route("autonomy").follows, null);
  assert.equal(approvers.mayDecide(bob, { type: "autonomy" }).ok, false);
  await assert.rejects(() => approvers.update({ types: { compensations: [] } }, "Test administrator"), (e) => e.status === 400 && /Unknown kind of approval: compensations/.test(e.message));
  const saved = JSON.parse(fs.readFileSync(process.env.APPROVERS_FILE, "utf8"));
  assert.deepEqual(Object.keys(saved.types).sort(), ["autonomy", "discounts", "orders", "other", "purchases"]);
  // Back to following "anything else".
  await approvers.update({ types: { autonomy: [], orders: [] } }, "Test administrator");
  assert.deepEqual(approvers.route("orders").people.map((p) => p.name), ["Bob Builder"]);
});

test("the routing map covers every kind of approval, and the decisions no list routes, each with who decides", () => {
  const routed = new Set(ROUTING.map((r) => r.type));
  for (const t of APPROVAL_TYPES) assert.ok(routed.has(t.id), `${t.id} is on the routing map`);
  for (const id of ["plan-confirm", "decision-room", "noc-change", "escalation", "task", "lesson", "dispute", "access", "order", "desk-plan", "autonomy", "agent-op", "plan", "process"]) assert.ok(ROUTING.some((r) => r.id === id), `${id} is on the routing map`);
  for (const r of ROUTING) {
    assert.ok(r.kind && r.told.length && r.told.every((c) => CHANNELS[c]), `${r.id}: what it is and how people are told`);
    if (!r.type || r.type === "tasks") assert.ok(r.decides, `${r.id}: who decides when no list does`);
  }
  const roles = [
    { id: "global-admin", name: "Global Administrator", limit: null, holders: 1 },
    { id: "finance-approver", name: "Finance Approver", limit: 10_000, holders: 0 },
  ];
  const telecom = approvers.catalog({ edition: { id: "telecom", name: "Telecommunications" }, roles, channels: { teams: { on: true, detail: "A card" }, email: { on: false } }, counts: { purchases: { pending: 2, last30d: 9, decided30d: 7 } }, own: { purchases: "On their own: Ziad up to QAR 25,000." } });
  const ids = telecom.routing.map((r) => r.id);
  assert.ok(ids.includes("access") && ids.includes("dispute") && ids.includes("noc-change") && !ids.includes("rate-chat"), "the telecom edition's rows only");
  const hotel = approvers.catalog({ edition: { id: "hospitality", name: "Hospitality" }, roles });
  assert.ok(hotel.routing.some((r) => r.id === "rate-chat") && !hotel.routing.some((r) => r.id === "access"), "the hotel's rows only");
  assert.equal(hotel.types.find((t) => t.id === "access-requests").inEdition, false);
  // A kind with its people, one that follows another, one the roles decide.
  const kind = (id) => telecom.types.find((t) => t.id === id);
  assert.deepEqual(
    kind("purchases").approvers.map((p) => [p.name, p.title, p.active, p.note]),
    [["Alice Approver", "Finance Manager", true, "Finance"]],
  );
  assert.deepEqual(kind("purchases").counts, { pending: 2, last30d: 9, decided30d: 7 });
  assert.equal(kind("purchases").own, "On their own: Ziad up to QAR 25,000.");
  assert.deepEqual(kind("processes").follows, { id: "other", label: "Anything else", approvers: [{ id: BOB, name: "Bob Builder", upn: "bob@example.com", note: null }] });
  assert.match(kind("processes").fallback.text, /^Nobody nominated: the approvers for Anything else decide; with nobody there either, anyone whose role may approve it decides/);
  assert.equal(kind("access-requests").follows, null);
  assert.deepEqual(kind("access-requests").fallback.roles, roles);
  assert.match(kind("access-requests").fallback.text, /Global Administrator \(no limit\), Finance Approver \(up to QAR 10,000\)/);
  assert.deepEqual(kind("other").followers.map((f) => f.id), ["orders", "processes", "autonomy"]);
  assert.ok(kind("credits").sources.some((s) => s.id === "disputes") && !hotel.types.find((t) => t.id === "credits").sources.some((s) => s.id === "disputes"));
  assert.deepEqual(kind("credits").channels.map((c) => [c.id, c.on]), [["app", true], ["teams", true], ["email", false]]);
  assert.match(kind("credits").examples[0], /SLA service credits/);
  assert.equal(telecom.routing.find((r) => r.id === "purchase").decides, "Alice Approver");
  assert.equal(telecom.routing.find((r) => r.id === "process").decides, "As for Anything else: Bob Builder");
  assert.equal(telecom.routing.find((r) => r.id === "access").decides, "Anyone whose role may approve it, within their approval limit");
  assert.equal(telecom.routing.find((r) => r.id === "task").typeLabel, "Not an approval");
  assert.equal(telecom.routing.find((r) => r.id === "decision-room").type, null);
});

test("counts: what waits now and the last 30 days, per kind, from the requests, the audit log and the other records", () => {
  const now = Date.parse("2026-11-27T12:00:00.000Z");
  const ago = (days) => new Date(now - days * 86_400_000).toISOString();
  const c = countApprovals(
    {
      requests: [
        { id: "AR-000001", status: "pending", at: ago(0.1), op: "po.approve" },
        { id: "AR-000002", status: "approved", at: ago(2), decidedAt: ago(1.9), op: "fee.waive", what: "waive a fee" },
        { id: "AR-000003", status: "declined", at: ago(40), decidedAt: ago(39), op: "po.request" },
        { id: "AR-000004", status: "pending", at: ago(0.2), op: "po.approve", practice: true },
        { id: "AR-000005", status: "pending", at: ago(0.2), op: "handoff.start", payload: { task: { title: "A task" } } },
        { id: "AR-000006", status: "expired", at: ago(3), decidedAt: ago(2), op: "rate.change" },
      ],
      audit: [
        // Older than the store keeps: counted once, by request; one the store has is not counted again.
        { at: ago(20), data: { type: "approval.requested", requestId: "AR-0000A1", op: "call.outbound", kind: "call" } },
        { at: ago(19), data: { type: "approval.decided", requestId: "AR-0000A1", op: "call.outbound", kind: "call", decision: "approved" } },
        { at: ago(2), data: { type: "approval.requested", requestId: "AR-000002", op: "fee.waive" } },
        { at: ago(5), data: { type: "humanloop.case-opened", caseId: "HL-1" } },
      ],
      decisions: [
        { id: "AD-1", signalId: "s1", mode: "approval", status: "waiting_approval", day: "2026-11-27", at: ago(0.1), category: "Predictive maintenance" },
        { id: "AD-2", signalId: "s2", mode: "approval", status: "acting", approvedBy: "Bob", day: "2026-11-25", at: ago(2), decidedAt: ago(1.9), category: "Service recovery" },
        { id: "AD-3", signalId: "s3", mode: "auto", status: "acting", day: "2026-11-27", at: ago(0.1), category: "Revenue" },
      ],
      purchases: [{ mission: { id: "WF-1", type: "transfer", createdAt: ago(1), data: { po: { approval: { at: ago(0.9) } } } }, waiting: false }],
      access: [
        { id: "AR-26-0001", status: "Requested", requestedAt: ago(0.5), decidedAt: null },
        { id: "AR-26-0002", status: "Approved", requestedAt: ago(3), decidedAt: ago(2.5) },
      ],
      disputes: [{ id: "BD-26-001", open: false, noticeAt: ago(10), resolvedAt: ago(1) }],
    },
    { now, today: "2026-11-27" },
  );
  assert.deepEqual(c.purchases, { pending: 1, last30d: 2, decided30d: 1 }, "the pending request and the mission's purchase order; the 40-day-old one is out");
  assert.deepEqual(c.discounts, { pending: 0, last30d: 1, decided30d: 1 }, "AR-000002 once, though the audit log has it too");
  assert.deepEqual(c.autonomy, { pending: 1, last30d: 2, decided30d: 1 }, "the waiting decision and the older call from the audit log");
  assert.deepEqual(c.compensation, { pending: 0, last30d: 1, decided30d: 1 });
  assert.deepEqual(c.rates, { pending: 0, last30d: 1, decided30d: 0 }, "an expired request was asked, not decided");
  assert.deepEqual(c["access-requests"], { pending: 1, last30d: 2, decided30d: 1 });
  assert.deepEqual(c.credits, { pending: 0, last30d: 1, decided30d: 1 });
  assert.ok(!("tasks" in c), "tasks are not approvals");
});

test("billing dispute credit notes and central office visits go to their designated approvers, never the person who asked", async () => {
  const { qnbn } = await import("../server/qnbn.js");
  await qnbn.load();
  try {
    // Credits follow "discounts, waivers and refunds" (Carol) while nobody is nominated for them.
    const [a, b] = qnbn.disputes({ open: true }).items.filter((x) => !x.live);
    await assert.rejects(
      () => qnbn.updateDispute(a.id, { action: "resolve", outcome: "Credit note issued", by: "Alice Approver", identity: alice }),
      (e) => e.status === 403 && e.denied === true && /^Credits and credit notes are approved by Carol Chen: the people nominated for Discounts, waivers and refunds/.test(e.message),
    );
    assert.equal(qnbn.dispute(a.id).open, true, "nothing was settled");
    // Moving a dispute on is not a decision: anyone whose role allows it.
    assert.equal((await qnbn.updateDispute(a.id, { action: "investigate", by: "Alice Approver", identity: alice })).status, "Under investigation");
    const settled = await qnbn.updateDispute(a.id, { action: "resolve", outcome: "Credit note issued", by: "Carol Chen", identity: carol });
    assert.ok(settled.creditNote);
    // Without a person (an agent's record step, whose own request was approved): the dispute settles.
    assert.ok((await qnbn.updateDispute(b.id, { action: "resolve", outcome: "Charges confirmed", by: "Amira (AI agent)" })).resolvedAt);
    // Nobody nominated for central office access: the roles decide, but never the colleague who asked for the visit.
    const visit = await qnbn.requestAccess({ client: "Ooredoo", site: "CO-WB", by: "Dan Duty", requester: dan });
    assert.equal(visit.requester, undefined, "who asked is not in what the views show");
    await assert.rejects(() => qnbn.decideAccess(visit.id, { decision: "Approved", by: "Dan Duty", identity: dan }), (e) => e.status === 403 && e.reason === "requester");
    assert.equal((await qnbn.decideAccess(visit.id, { decision: "Approved", by: "Bob Builder", identity: bob })).status, "Approved");
    // Nominated: only they decide.
    await approvers.update({ types: { "access-requests": [{ id: CAROL, note: "Facilities" }] } }, "Test administrator");
    const next = await qnbn.requestAccess({ client: "Ooredoo", site: "CO-WB", by: "Dan Duty", requester: dan });
    await assert.rejects(() => qnbn.decideAccess(next.id, { decision: "Rejected", reason: "Too short notice", by: "Bob Builder", identity: bob }), (e) => e.status === 403 && /^Central office access is approved by Carol Chen/.test(e.message));
    assert.equal((await qnbn.decideAccess(next.id, { decision: "Rejected", reason: "Too short notice", by: "Carol Chen", identity: carol })).status, "Rejected");
  } finally {
    await approvers.update({ types: { "access-requests": [] } }, "Test administrator");
    await qnbn.reset();
  }
});

test("the catalogue's route: read with Access and audit, live from the platform", async () => {
  const { readRuleFor } = await import("../server/access.js");
  const routes = await import("../server/routes/approvers-catalog.js");
  assert.equal(readRuleFor("/api/approvers/catalog").permission, "view.access");
  let handler = null;
  routes.default({ get: (route, fn) => route === "/api/approvers/catalog" && (handler = fn) });
  assert.ok(handler, "GET /api/approvers/catalog is registered");
  let sent = null;
  const res = { headers: {}, set(name, value) { this.headers[name] = value; return this; }, json(body) { sent = body; return this; } };
  await handler({}, res);
  assert.equal(res.headers["Cache-Control"], "no-store");
  assert.equal(sent.types.length, APPROVAL_TYPES.length);
  assert.ok(sent.routing.length >= 15);
  assert.ok(sent.types.every((t) => t.counts && typeof t.counts.pending === "number" && t.fallback && Array.isArray(t.examples)));
  assert.ok(sent.types.find((t) => t.id === "purchases").fallback.roles.some((r) => r.id === "global-admin" && r.limit === null), "the roles that may approve, with their limits");
  assert.equal(typeof sent.summary.waiting, "number");
  assert.ok(sent.channels.app.on === true && "teams" in sent.channels && "email" in sent.channels);
});
