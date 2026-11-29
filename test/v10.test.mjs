// V10 unit tests: the AI Orchestrator commands the work. A plan splits into workstreams that run side by side (one
// mission each, led by its own agent; a workstream can wait for another's step and gets what it captured); people get
// tasks at the same level as agents (the work waits for their Done); agents check the connected systems mid-run; and
// the loop-closure check reads what the missions really did. QNBN's products follow its CRA-approved tariffs.
// Nothing here reaches Azure or the model: every check is in memory.
import { test } from "node:test";
import assert from "node:assert/strict";

for (const [key, value] of Object.entries({ ACS_ENDPOINT: "https://acs.example.invalid", VOICELIVE_ENDPOINT: "https://ai.example.invalid", EMBEDDING_ENDPOINT: "https://ai.example.invalid", SEARCH_ENDPOINT: "https://search.example.invalid", CHAT_DEPLOYMENT: "" })) process.env[key] ??= value;

const { quote, PRODUCTS } = await import("../server/qnbn-data.js");
const { checkScenario } = await import("../server/designer.js");
const { access } = await import("../server/access.js");
const { approvers, typeOfRequest } = await import("../server/approvers.js");
const { workflows } = await import("../server/workflows.js");
const { capturedIn, cleanPlan, compile, evaluate, labelsBefore, loopOf, resolveNames, slotProblems, streamsOf } = await import("../server/orchestrator.js");
const { AGENTS, CONTACTS } = await import("../server/personas.js");
const { directory } = await import("../server/directory.js");
const { verdictOf } = await import("../server/playbooks/custom.js");
const { QNBN_FACTS } = await import("../server/qnbn-facts.js");

const person = (permissions) => ({ kind: "signed-in", id: `test-${permissions.join("-")}`, name: "Test Person", upn: "test@example.invalid", user: null, permissions });
access.effective = (identity) => ({ roles: [], permissions: new Set(identity.permissions ?? []), all: false, approvalLimit: null });
access.check = (identity, permission) => (permission === null || identity.permissions?.includes(permission) ? { ok: true } : { ok: false, reason: "missing", message: `missing ${permission}` });
const EVERYTHING = ["missions.start", "calls.place", "messages.send", "missions.approve", "designer.processes"];
const me = person(EVERYTHING);

const plan = (steps, extra = {}) => cleanPlan({ title: "Chiller failure in the ballroom", summary: "A test", lead_agent: "operations", steps, ...extra });

test("tariffs: P2P-1F is R-03 (one fibre to a CO/PoP, up to 5 km): QAR 4,100 under 1.8 km, 6,800 to 5 km, set-up 2,100", () => {
  assert.equal(PRODUCTS["P2P-1F"].demo, undefined, "a published tariff, not the demonstration list");
  const near = quote({ product: "P2P-1F", distanceKm: 1.2 });
  assert.equal(near.mrc, 4100);
  assert.equal(near.band, "< 1.8 km");
  assert.equal(near.nrc, 2100 + 2 * 190, "set-up plus two patch points");
  assert.equal(quote({ product: "P2P-1F", distanceKm: 3.4 }).mrc, 6800);
  const far = quote({ product: "P2P-1F", distanceKm: 7 });
  assert.ok(far.beyondLimit && !far.projectAnalysis);
  assert.match(far.notes.join(" "), /up to 5 km.*P2P-2/);
});

test("tariffs: C2NSE is R-06 (sub-ring links priced by length in metres, at least 500 links, 5 years); C2C needs 100 links", () => {
  assert.equal(quote({ product: "C2NSE", distanceKm: 0.08 }).mrc, 330);
  const mid = quote({ product: "C2NSE", distanceKm: 0.35, connections: 24 });
  assert.equal(mid.band, "100 to < 500 m");
  assert.equal(mid.mrc, 24 * 990);
  assert.equal(mid.minimumTermMonths, 60);
  assert.equal(mid.minimumLinks, 500);
  assert.equal(quote({ product: "C2NSE", distanceKm: 0.75 }).mrc, 1320);
  assert.ok(quote({ product: "C2NSE", distanceKm: 1.4 }).beyondLimit);
  const c2c = quote({ product: "C2C-2", connections: 120 });
  assert.equal(c2c.minimumLinks, 100);
  assert.equal(c2c.minimumTermMonths, 3);
  // P2P-2 (R-02) is unchanged: 12 km is in the 10-20 km band.
  assert.equal(quote({ product: "P2P-2", distanceKm: 12, connections: 3 }).mrc, 42_300 + 2 * 13_700);
  assert.match(QNBN_FACTS, /R-06/);
  assert.match(QNBN_FACTS, /TT Web portal/);
});

test("workstreams: steps group by stream in order; one waits for another's step; its mission ids are the stream's own", () => {
  const p = plan([
    { type: "call", agent: "operations", stream: "Fix it", to: "duty_engineer", title: "Get the engineer", goal: "Get the duty engineer to the ballroom", capture: ["Engineer ETA"] },
    { type: "email", agent: "concierge", stream: "Tell the guests", after: 1, to: "front_office_manager", title: "Brief the front office", subject: "Ballroom", message: "The engineer arrives at {Engineer ETA}" },
    { type: "d365", agent: "operations", stream: "Fix it", title: "Log it on the case", message: "Engineer ETA {Engineer ETA}" },
  ]);
  assert.equal(p.steps[1].stream, "Tell the guests");
  assert.equal(p.steps[1].after, 1);
  const streams = streamsOf(p);
  assert.deepEqual(
    streams.map((s) => [s.label, s.steps.map((x) => x.n), s.lead, s.after]),
    [
      ["Fix it", [1, 3], "operations", null],
      ["Tell the guests", [2], "concierge", 1],
    ],
  );
  assert.equal(streams[0].local.get(3), "s2", "plan step 3 is the second step of its workstream's mission");
  const v = evaluate(p, me);
  assert.ok(v.verdict.ok, JSON.stringify(v.verdict));
  assert.equal(v.streams.length, 2);
  // Each workstream compiles on its own; one can read a label another captures (handed over when it starts).
  const second = compile({ ...v, lead: "concierge", steps: streams[1].steps }, (k) => k, (k) => k, { knownLabels: ["Engineer ETA"], stream: "Tell the guests" });
  assert.equal(second.steps[0].type, "email");
  assert.match(second.name, /Tell the guests/);
  // Without workstreams the plan is one line of work, as before.
  assert.equal(streamsOf(plan([{ type: "task", agent: "operations", title: "Check" }])).length, 1);
});

test("workstreams that wait for each other, or for their own step, or that are too many are refused before anything runs", () => {
  const loop = plan([
    { type: "task", agent: "operations", stream: "A", after: 2, title: "One" },
    { type: "task", agent: "concierge", stream: "B", after: 1, title: "Two" },
  ]);
  const v = evaluate(loop, me);
  assert.equal(v.verdict.ok, false);
  assert.match(v.verdict.general.join(" "), /wait for each other/);
  const own = evaluate(plan([{ type: "task", agent: "operations", stream: "A", after: 2, title: "One" }, { type: "task", agent: "operations", stream: "A", title: "Two" }]), me);
  assert.match(own.verdict.general.join(" "), /its own step/);
  const tooMany = evaluate(plan(["A", "B", "C", "D", "E"].map((s) => ({ type: "task", agent: "operations", stream: s, title: s }))), me);
  assert.match(tooMany.verdict.general.join(" "), /At most 4 workstreams/);
});

test("people's tasks: a contact or a colleague gets the task, the work waits for their Done, and the flow accepts it", () => {
  const p = plan([
    { type: "human", agent: "operations", to: "duty_engineer", title: "Confirm the chiller restarted", message: "Check the supply temperature", due_minutes: 45, capture: ["Site report"] },
    { type: "human", agent: "operations", assignee: "me", title: "Sign off the overtime" },
    { type: "data", agent: "operations", question: "How warm is the ballroom now and is the chiller running?", capture: ["Ballroom now"] },
    { type: "email", agent: "concierge", to: "front_office_manager", title: "Tell the front office", subject: "Ballroom", message: "{Site report} · {Ballroom now}" },
  ]);
  assert.equal(p.steps[0].dueMinutes, 45);
  assert.equal(p.steps[0].capture, "Site report");
  assert.equal(p.steps[1].assignee, "me");
  assert.equal(p.steps[2].question.length > 8, true);
  const v = evaluate(p, me);
  assert.ok(v.verdict.ok, JSON.stringify(v.steps.map((s) => s.verdict)));
  assert.deepEqual(v.steps[1].assigneePerson, { id: me.id, upn: me.upn, name: me.name });
  assert.match(v.steps[0].verdict.reasons.join(" "), /marked done/);
  const scenario = compile(v, (k) => k);
  const [task, mine, data] = scenario.steps;
  assert.equal(task.type, "human");
  assert.equal(task.to, "duty_engineer");
  assert.equal(task.otherwise, "sundone", "a task nobody could do goes to a person");
  assert.equal(mine.assignee.name, "Test Person");
  assert.equal(data.type, "data");
  assert.equal(data.capture, "Ballroom now");
  assert.ok(scenario.steps.some((s) => s.id === "sundone" && s.status === "needs_attention"));
  // Nobody to do it, or the guest: refused.
  const none = evaluate(plan([{ type: "human", agent: "operations", title: "Do it" }]), me);
  assert.equal(none.steps[0].verdict.status, "blocked");
  assert.throws(() => checkScenario({ name: "x", leadAgent: "operations", steps: [{ id: "s1", type: "human", agent: "operations", title: "Do it" }] }, "SC-1"), /who does the task/);
  assert.throws(() => checkScenario({ name: "x", leadAgent: "operations", steps: [{ id: "s1", type: "data", agent: "operations", question: "?" }] }, "SC-1"), /question/);
});

test("captured values are used only where they are known: in their own workstream, or the one it waits for (and upstream)", () => {
  const field = { type: "human", agent: "transport", stream: "Field", to: "duty_engineer", title: "Go on site", capture: ["Repair ETA"] };
  const comms = { type: "email", agent: "concierge", stream: "Comms", to: "front_office_manager", title: "Tell them", subject: "ETA", message: "The engineer arrives by {Repair ETA}" };
  // Client communications use the engineer's ETA but start at once: refused (the message would go out without it).
  assert.match(slotProblems(plan([field, comms])).join(" "), /Step 2 uses \{Repair ETA\} before it is captured/);
  // Waiting for the step that captures it: fine, and that label is handed over when the workstream starts.
  const waits = plan([field, { ...comms, after: 1 }]);
  assert.deepEqual(slotProblems(waits), []);
  assert.deepEqual([...labelsBefore(waits, 2).values()], ["Repair ETA"]);
  const handed = compile(evaluate(waits, me), (k) => k, (k) => k, { knownLabels: [...labelsBefore(waits, 2).values()], stream: "Comms" });
  assert.deepEqual(handed.known, ["Repair ETA"]);
  // Waiting for a step before the one that captures it: still refused.
  const tooEarly = plan([{ type: "task", agent: "transport", stream: "Field", title: "Dispatch" }, { ...field }, { ...comms, after: 1 }]);
  assert.match(slotProblems(tooEarly).join(" "), /Step 3 uses \{Repair ETA\} before it is captured/);
  // Upstream of upstream: C waits for B, which waited for A's answer.
  const chain = plan([
    { type: "data", agent: "operations", stream: "A", question: "Which clients ride the cable?", capture: ["Affected"] },
    { type: "task", agent: "transport", stream: "B", after: 1, title: "Plan the crews" },
    { type: "email", agent: "concierge", stream: "C", after: 2, to: "front_office_manager", title: "Tell them", subject: "Impact", message: "Affected: {Affected}" },
  ]);
  assert.deepEqual(slotProblems(chain), []);
  // An approval reading its amount from a workstream it does not wait for, and a label nobody captures: refused.
  const amount = plan([
    { type: "call", agent: "transport", stream: "Supplier", to: "transport_vendor", title: "Get a quote", goal: "Quote", capture: ["Quote"] },
    { type: "approval", agent: "finance", stream: "Money", title: "Approve the car", op: "po.approve", amount_from: "Quote" },
  ]);
  assert.match(slotProblems(amount).join(" "), /amount_from “Quote” must be captured before it/);
  assert.match(slotProblems(plan([{ type: "email", agent: "concierge", to: "front_office_manager", title: "Hi", subject: "Hi", message: "Ref {Booking ref} for {recipient} at {time}" }])).join(" "), /\{Booking ref\}, which no step captures/);
  // One line of work, as before: an earlier step's capture is known to the steps after it.
  assert.deepEqual(slotProblems(plan([{ ...field, stream: null }, { ...comms, stream: null }])), []);
});

test("a colleague given a task must hold the role that marks tasks done, like a named approver", () => {
  const colleague = { id: "u-fatima", userPrincipalName: "fatima@example.invalid", displayName: "Fatima Test", accountEnabled: true };
  directory.users.push(colleague);
  const realCheck = access.check;
  try {
    const p = plan([{ type: "human", agent: "operations", assignee: "fatima@example.invalid", title: "Confirm the budget" }]);
    const without = evaluate(p, me);
    assert.equal(without.steps[0].verdict.status, "blocked");
    assert.match(without.steps[0].verdict.reasons.join(" "), /Fatima Test can't mark tasks done/);
    access.check = (identity, permission, opts) => (identity.upn === "fatima@example.invalid" && permission === "missions.start" ? { ok: true } : realCheck(identity, permission, opts));
    const able = evaluate(p, me);
    assert.equal(able.steps[0].verdict.status, "ok", JSON.stringify(able.steps[0].verdict));
    assert.deepEqual(able.steps[0].assigneePerson, { id: "u-fatima", upn: "fatima@example.invalid", name: "Fatima Test" });
  } finally {
    access.check = realCheck;
    directory.users.splice(directory.users.indexOf(colleague), 1);
  }
});

test("a verification check has its own route for a FAIL, to a person, so nothing after it claims the work is done", () => {
  const p = plan([
    { type: "data", agent: "operations", question: "Is the ballroom back to 21 °C and the chiller running?", capture: ["Check"], verify: true },
    { type: "email", agent: "concierge", to: "front_office_manager", title: "Tell the front office", subject: "Ballroom", message: "Fixed: {Check}" },
  ]);
  assert.equal(p.steps[0].verify, true);
  const scenario = compile(evaluate(p, me), (k) => k);
  assert.equal(scenario.steps[0].verify, true);
  assert.equal(scenario.steps[0].otherwise, "sunverified");
  assert.ok(scenario.steps.some((s) => s.id === "sunverified" && s.status === "needs_attention"));
  // A plain read has no failure route.
  const read = compile(evaluate(plan([{ type: "data", agent: "operations", question: "How many rooms are vacant tonight?" }]), me), (k) => k);
  assert.equal(read.steps[0].verify, undefined);
  assert.ok(!read.steps.some((s) => s.id === "sunverified"));
});

test("a verification's verdict is the first verdict word of its answer; an unclear one closes the loop only when a person confirmed the work", () => {
  assert.equal(verdictOf("PASS — loss 3.66 dB against a 3.50 dB baseline, no failure"), "pass");
  assert.equal(verdictOf("**FAILED**: the alarm is still live"), "fail");
  assert.equal(verdictOf("Verdict: PASS. Within tolerance"), "pass");
  assert.equal(verdictOf("UNCLEAR — Fabric has no reading since the repair"), "unclear");
  assert.equal(verdictOf("The loss is back to normal"), "unclear");
  const steps = [
    { id: "s1", type: "human", agent: "transport", to: "duty_engineer" },
    { id: "s2", type: "data", agent: "operations", question: "Is it fixed?", capture: "Check", verify: true },
    { id: "s3", type: "email", agent: "concierge", to: "front_office_manager" },
  ];
  const mission = (withPerson) => ({
    id: "WF-TEST02",
    lead: "operations",
    status: "completed",
    statusText: "Done",
    data: { scenario: { steps }, visits: steps.filter((s) => withPerson || s.id !== "s1").map((s) => ({ key: s.id, stepId: s.id })), log: [] },
    steps: steps.filter((s) => withPerson || s.id !== "s1").map((s) => ({ key: s.id, title: s.id, status: "done", detail: s.id === "s2" ? "UNCLEAR — no reading since the repair" : "ok", actor: s.agent, assignee: s.id === "s1" ? "Khalid Al-Marri" : undefined, verdict: s.id === "s2" ? "unclear" : undefined })),
  });
  const real = workflows.get;
  try {
    workflows.get = () => mission(true);
    const confirmed = loopOf({ missions: [{ id: "WF-TEST02" }], notes: [] });
    assert.equal(confirmed.items.find((i) => i.key === "checked").state, "ok");
    assert.match(confirmed.items.find((i) => i.key === "checked").evidence, /Khalid Al-Marri confirmed it themselves/);
    workflows.get = () => mission(false);
    const alone = loopOf({ missions: [{ id: "WF-TEST02" }], notes: [] });
    assert.equal(alone.items.find((i) => i.key === "checked").state, "open");
    assert.equal(alone.closed, false);
  } finally {
    workflows.get = real;
  }
});

test("agents and people written by name are the ones meant; a person given a task who is a contact gets it as a contact", () => {
  const agent = AGENTS.transport;
  const p = plan([
    { type: "human", agent: agent.name, assignee: CONTACTS.duty_engineer.name, title: "Fix the chiller" },
    { type: "email", agent: agent.title, to: CONTACTS.front_office_manager.name, title: "Tell them", subject: "Chiller", message: "Fixed" },
  ]);
  resolveNames(p, me);
  assert.equal(p.steps[0].agent, "transport");
  assert.equal(p.steps[0].to, "duty_engineer");
  assert.equal(p.steps[0].assignee, null);
  assert.equal(p.steps[1].agent, "transport");
  assert.equal(p.steps[1].to, "front_office_manager");
  const v = evaluate(p, me);
  assert.ok(v.verdict.ok, JSON.stringify(v.steps.map((s) => s.verdict)));
});

test("people's tasks are not approvals: anyone whose role runs missions may mark them done; the named person gets the card", () => {
  const r = { op: "handoff.start", payload: { task: { assignee: "Rajesh Menon", title: "Confirm" }, approvalType: "tasks", nominee: { id: "u-1", upn: "rajesh@example.invalid", name: "Rajesh Menon" } } };
  assert.equal(typeOfRequest(r), "tasks");
  assert.deepEqual(approvers.mayDecide({ id: "someone", upn: "x@example.invalid", name: "A supervisor" }, { type: "tasks", nominee: r.payload.nominee }), { ok: true });
  assert.equal(approvers.route("tasks", { nominee: r.payload.nominee }).people[0].name, "Rajesh Menon");
});

test("loop closure: read from what the missions did; a client told, the work done, the record and a check make it closed", () => {
  const steps = [
    { id: "s1", type: "call", agent: "operations", contact: "duty_engineer" },
    { id: "s2", type: "data", agent: "operations", question: "Is it fixed?", capture: "Check" },
    { id: "s3", type: "d365", agent: "operations", title: "Case" },
    { id: "s4", type: "email", agent: "concierge", to: "front_office_manager" },
  ];
  const mission = (status, stepStatus = "done") => ({
    id: "WF-TEST01",
    lead: "operations",
    status,
    statusText: status === "completed" ? "Done" : "Not approved",
    data: { scenario: { steps }, visits: steps.map((s) => ({ key: s.id, stepId: s.id })), log: [{ type: "call", outcome: "agreed", answers: { "Engineer ETA": "20 minutes" } }, { type: "data", answers: { Check: "Running at 7 °C" } }] },
    steps: steps.map((s) => ({ key: s.id, title: s.id, status: s.id === "s3" ? stepStatus : "done", detail: "ok", actor: s.agent, clock: "10:00" })),
  });
  const real = workflows.get;
  try {
    workflows.get = () => mission("completed");
    const closed = loopOf({ missions: [{ id: "WF-TEST01" }], notes: [] });
    assert.equal(closed.closed, true, JSON.stringify(closed.items));
    assert.equal(closed.items.find((i) => i.key === "approvals").state, "na", "no approval in the work: nothing to close there");
    assert.deepEqual(capturedIn(mission("completed")), { "Engineer ETA": "20 minutes", Check: "Running at 7 °C" });
    workflows.get = () => mission("needs_attention", "failed");
    const open = loopOf({ missions: [{ id: "WF-TEST01" }], notes: [] });
    assert.equal(open.closed, false);
    assert.equal(open.items.find((i) => i.key === "records").state, "open");
    assert.match(open.items.find((i) => i.key === "open").evidence, /WF-TEST01/);
  } finally {
    workflows.get = real;
  }
});
