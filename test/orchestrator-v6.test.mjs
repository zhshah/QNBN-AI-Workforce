// The AI Orchestrator, V6: plans write Dynamics 365 records (opportunities, work orders, cases, tasks, notes, accounts)
// with a person's approval above a threshold, hand whole pieces of work to the AI workforce's playbooks, learn QNBN's
// service lines, and an orchestrated run is saved as a reusable, versioned process (its workstreams side by side when
// the engine runs them). Nothing here reaches Azure, Dynamics 365 or the model, no mission is really started (the engine
// is stubbed) and every store goes to a temporary folder.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

for (const [key, value] of Object.entries({ ACS_ENDPOINT: "https://acs.example.invalid", VOICELIVE_ENDPOINT: "https://ai.example.invalid", EMBEDDING_ENDPOINT: "https://ai.example.invalid", SEARCH_ENDPOINT: "https://search.example.invalid", CHAT_DEPLOYMENT: "" })) process.env[key] ??= value;
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "orchestrator-v6-"));
const file = (name) => path.join(scratch, name);
Object.assign(process.env, {
  NOC_DATA_DIR: scratch,
  QNBN_FILE: file("qnbn.json"),
  QNBN_INVENTORY_FILE: file("inventory.json"),
  FORESIGHT_FILE: file("foresight.json"),
  BTWIN_FILE: file("btwin.json"),
  ACCESS_FILE: file("access.json"),
  GUARDRAILS_FILE: file("guardrails.json"),
  HUMAN_LOOP_FILE: file("human-loop.json"),
  SIGNAL_HUB_FILE: file("signal-hub.json"),
  TMF_FILE: file("tmf.json"),
  LEADS_FILE: file("leads.json"),
  COPILOT_FILE: file("copilot.json"),
  ORCHESTRATOR_FILE: file("orchestrator.json"),
  D365_OUTBOX_FILE: file("outbox.json"),
  D365_RECORDS_FILE: file("records.json"),
  D365_SERVICE_URL: "",
  D365_SALES_URL: "",
  D365_READ_URL: "",
  D365_FLAVOUR: "",
});
process.on("exit", () => fs.rmSync(scratch, { recursive: true, force: true }));

const { industry } = await import("../server/industry.js");
const telecom = industry.pack("telecom");
const realActive = industry.active;
industry.active = () => telecom;
const { checkScenario, designer } = await import("../server/designer.js");
const { access } = await import("../server/access.js");
const { workflows } = await import("../server/workflows.js");
const O = await import("../server/orchestrator.js");
const { cleanPlan, compile, engineKnows, evaluate, fillArgs, orchestrator, playbooks, scenarioFromPlan, slotProblems, streamsOf, systemPrompt, workforceLoaded } = O;

const person = (permissions) => ({ kind: "signed-in", id: `test-${permissions.join("-")}`, name: "Test Person", upn: "test@example.invalid", user: null, permissions });
access.effective = (identity) => ({ roles: [], permissions: new Set(identity.permissions ?? []), all: false, approvalLimit: null });
access.check = (identity, permission) => (permission === null || identity.permissions?.includes(permission) ? { ok: true } : { ok: false, reason: "missing", message: `missing ${permission}` });
const me = person(["missions.start", "calls.place", "messages.send", "missions.approve", "designer.processes", "view.operations"]);
const plan = (steps, extra = {}) => cleanPlan({ title: "12 new 5G tower links in Lusail for Ooredoo", summary: "Feasibility, permits, crews, the opportunity and weekly updates", lead_agent: "frontoffice", customer: "Ooredoo", steps, ...extra });
const opportunity = (value, extra = {}) => ({ type: "d365record", agent: "frontoffice", title: "Put the opportunity in Dynamics 365", d365_record: { op: "create", table: "opportunity", fields: { name: "12 5G tower links in Lusail", client: "Ooredoo", value, close_date: "January" } }, capture: ["Opportunity"], ...extra });
const feasibility = { type: "data", agent: "operations", title: "Check the feasibility", question: "Which of the 12 Lusail tower sites are within 350 m of the Lusail ring, and how many spare fibres are there?", capture: ["Feasibility"] };

after(() => {
  industry.active = realActive;
});

test("record steps: cleaned as written, the record's number kept for later steps; the hotel edition plans none", () => {
  const p = plan([feasibility, opportunity("QAR 1,250,000"), { type: "d365record", agent: "frontoffice", title: "Weekly update to Ooredoo", d365_record: { op: "create", table: "Task", fields: { subject: "Weekly update to Ooredoo on {Opportunity}", due: "in 7 days", client: "Ooredoo" } } }]);
  assert.deepEqual(p.steps[1].d365, { op: "create", table: "opportunity", fields: { name: "12 5G tower links in Lusail", client: "Ooredoo", value: "QAR 1,250,000", close_date: "January" }, match: null, id: null, regarding: null });
  assert.equal(p.steps[1].capture, "Opportunity");
  assert.equal(p.steps[2].d365.table, "task", "a table written another way is the same table");
  assert.equal(p.steps[2].capture, "Task", "the default label");
  assert.deepEqual(slotProblems(p), [], "{Opportunity} is captured before the task uses it");
  const late = plan([{ type: "d365record", agent: "frontoffice", title: "Task", d365_record: { op: "create", table: "task", fields: { subject: "Chase {Opportunity}", client: "Ooredoo" } } }, opportunity(40000)]);
  assert.match(slotProblems(late)[0], /Step 1 uses \{Opportunity\} before it is captured/);
  industry.active = () => ({ ...telecom, id: "hospitality" });
  try {
    const hotel = cleanPlan({ title: "x", steps: [opportunity(1000), { type: "run_playbook", title: "y", playbook: "planning.upgrade" }] });
    assert.deepEqual(hotel.steps.map((s) => s.type), ["task", "task"]);
  } finally {
    industry.active = () => telecom;
  }
});

test("a write above its threshold needs a person's approval first: the verdict says so and the mission asks before writing", () => {
  const p = evaluate(plan([feasibility, opportunity("QAR 1,250,000"), opportunity(40000, { title: "A survey opportunity" })]), me);
  const [, big, small] = p.steps;
  assert.equal(big.verdict.status, "approval");
  assert.deepEqual(big.gate, { amount: 1_250_000, amountFrom: null, over: 500_000, reason: "Opportunities over QAR 500,000 need a person's approval" });
  assert.ok(big.verdict.reasons.some((r) => /^A person approves it first \(QAR 1,250,000\)/.test(r)), big.verdict.reasons.join(" | "));
  assert.ok(big.verdict.reasons.some((r) => /^Creates the opportunity “12 5G tower links in Lusail” for Ooredoo, QAR 1,250,000 in Dynamics 365 \(kept in the app: Dynamics 365 is not connected\)$/.test(r)), big.verdict.reasons.join(" | "));
  assert.equal(small.verdict.status, "ok");
  assert.equal(small.gate, undefined);
  assert.ok(p.verdict.ok);
  assert.equal(p.verdict.approvals, 1);
  const flow = compile(p, (k) => k);
  const ids = flow.steps.map((s) => `${s.id}:${s.type}`);
  if (engineKnows("d365record")) {
    // The engine asks a person at the write itself (approvalFor): not approved, the mission goes to a person.
    assert.deepEqual(ids, ["s1:data", "s2:d365record", "s3:d365record", "sdone:end", "sunwritten:end"]);
    const write = flow.steps[1];
    assert.deepEqual([write.table, write.op, write.capture, write.next, write.otherwise], ["opportunity", "create", "Opportunity", "s3", "sunwritten"]);
    assert.deepEqual(write.fields, { name: "12 5G tower links in Lusail", client: "Ooredoo", value: "QAR 1,250,000", close_date: "January" });
    assert.ok(!flow.steps[2].otherwise, "a small write goes on whatever happens");
    assert.equal(flow.steps[0].next, "s2");
  } else {
    // An engine without record steps yet: the write is recorded on the mission's case, in words, with no gate.
    assert.deepEqual(ids, ["s1:data", "s2:d365", "s3:d365", "sdone:end"]);
    assert.match(flow.steps[1].detail, /^Create the opportunity “12 5G tower links in Lusail” for Ooredoo, QAR 1,250,000$/);
  }
  // A figure only known during the work: a person always approves, with the amount read from it.
  const later = evaluate(plan([{ ...feasibility, capture: ["Quote"] }, opportunity("{Quote}")]), me);
  assert.deepEqual([later.steps[1].verdict.status, later.steps[1].gate.amountFrom], ["approval", "Quote"]);
  // Field names the way the model wrote them become Dynamics 365 column names; a note on a record captured earlier is about it.
  const spaced = plan([opportunity(40000), { type: "d365record", agent: "frontoffice", title: "Note it", d365_record: { op: "create", table: "note", regarding: "{Opportunity}", fields: { "note text": "Agreed with Ooredoo", "next-step": "Survey" } } }, { type: "d365record", agent: "frontoffice", title: "Move it on", d365_record: { op: "update", table: "opportunity", id: "{Opportunity}", fields: { stage: "Propose" } } }]);
  assert.deepEqual(spaced.steps[1].d365.fields, { note_text: "Agreed with Ooredoo", next_step: "Survey" });
  if (engineKnows("d365record")) {
    const [, note, update] = compile(evaluate(spaced, me), (k) => k).steps;
    assert.deepEqual(note.regarding, { table: "opportunity", id: "{Opportunity}" });
    assert.equal(note.fields.regarding, undefined);
    assert.deepEqual(update.match, { field: "id", value: "{Opportunity}" });
  }
});

test("every write above its threshold is approved at the write; a record step that cannot be written is blocked in plain words", () => {
  // An approval earlier in the workstream does not stand in for it: the engine asks at the write itself.
  const before = evaluate(plan([feasibility, { type: "approval", agent: "finance", title: "Approve the 12 links", op: "po.approve", amount: 1_300_000, sign_off: true }, opportunity("QAR 1,250,000")]), me);
  assert.deepEqual([before.steps[2].verdict.status, before.steps[2].gate?.amount], ["approval", 1_250_000]);
  const blocked = evaluate(
    plan([
      { type: "d365record", agent: "frontoffice", title: "No table", d365_record: { op: "create", table: "spaceship", fields: { name: "x" } } },
      { type: "d365record", agent: "frontoffice", title: "No name", d365_record: { op: "create", table: "opportunity", fields: { value: 1000 } } },
      { type: "d365record", agent: "frontoffice", title: "Which one?", d365_record: { op: "update", table: "case", fields: { priority: "P1" } } },
      { type: "d365record", agent: "frontoffice", title: "A note on nothing", d365_record: { op: "create", table: "note", fields: { text: "Agreed" } } },
    ]),
    me,
  );
  assert.deepEqual(
    blocked.steps.map((s) => [s.verdict.status, s.verdict.reasons[0]]),
    [
      ["blocked", "Say which Dynamics 365 record: an opportunity, a work order, a case, a task, a note or an account"],
      ["blocked", "An opportunity needs a name (what QNBN sells)"],
      ["blocked", "Say which case to update"],
      ["blocked", "A note goes on a record: say which (a client, a case, an opportunity or a work order)"],
    ],
  );
  // Writing records is the agent's own permission too (Create and update CRM cases).
  const nobody = evaluate(plan([opportunity(40000)]), person(["view.operations"]));
  assert.equal(nobody.steps[0].verdict.status, "blocked");
});

test("playbooks: the AI workforce's playbooks are planned with run_playbook, checked, and the planner learns them and QNBN's service lines", async () => {
  await workforceLoaded();
  const { registerPlaybooks } = await import("../server/noc/registry.js");
  registerPlaybooks(
    {
      "test.links": {
        label: "Build the tower links",
        describe: "Reem designs the links and Karim books the crews",
        service: "operators",
        area: "services",
        agents: ["frontoffice", "transport"],
        context: (args) => ({ kind: "test", id: String(args?.site ?? ""), label: `Tower links at ${args?.site}` }),
        build: async (args) => ({ name: "Tower links", description: "Test", leadAgent: "frontoffice", trigger: { type: "manual" }, subject: { type: "none" }, steps: [{ id: "s1", type: "task", agent: "frontoffice", title: `Design the links at ${args?.site}`, detail: "", next: "s2" }, { id: "s2", type: "end", status: "completed", summary: "Designed" }] }),
      },
    },
    "test",
  );
  const listed = playbooks().find((p) => p.id === "test.links");
  assert.ok(listed, "the playbook is listed");
  assert.deepEqual(listed.args, ["site"], "the args it reads, from its own code");
  const p = evaluate(plan([{ type: "run_playbook", title: "Hand the build to the AI workforce", playbook: "test.links", args: { site: "Lusail", "bad key": "x" } }]), me);
  const [s] = p.steps;
  assert.deepEqual(s.args, { site: "Lusail" });
  assert.equal(s.verdict.status, "ok", s.verdict.reasons.join(" | "));
  assert.equal(s.verdict.reasons[0], "Runs “Build the tower links” as its own mission: Reem designs the links and Karim books the crews");
  assert.equal(s.playbookView.label, "Build the tower links");
  const without = evaluate(plan([{ type: "run_playbook", title: "x", playbook: "test.links", args: {} }]), me);
  assert.equal(without.steps[0].verdict.reasons[0], "Say what “Build the tower links” works on: args with site");
  const unknown = evaluate(plan([{ type: "run_playbook", title: "x", playbook: "test.nothing", args: { site: "Lusail" } }]), me);
  assert.match(unknown.steps[0].verdict.reasons[0], /^There is no playbook test\.nothing/);
  // A playbook runs as its own mission beside the plan: no step of the plan's mission.
  assert.equal(compile(p, (k) => k), null);
  assert.deepEqual(fillArgs({ order: "{Order}", site: "Lusail", n: 3 }, { order: "SO-26-4224" }), { order: "SO-26-4224", site: "Lusail", n: 3 });
  assert.deepEqual(fillArgs({ order: "{Order}" }, {}), { order: "{Order}" }, "nothing captured: as written");

  const prompt = systemPrompt({ id: "TH-ABCDEF", title: "Ooredoo", messages: [{ role: "user", text: "Ooredoo needs 12 new 5G tower links in Lusail by January" }], mentions: [], brief: null }, me);
  assert.match(prompt, /AI WORKFORCE PLAYBOOKS/);
  assert.match(prompt, /- test\.links · Build the tower links: Reem designs the links and Karim books the crews \[operators\] · args: site/);
  assert.match(prompt, /QNBN'S SERVICE LINES/);
  assert.match(prompt, /- operators · Operators' wholesale and 5G backhaul/);
  assert.match(prompt, /Ashghal/);
  assert.match(prompt, /Dynamics 365 records \(d365record/);
  assert.match(prompt, /A person approves opportunities over QAR 500,000 and work orders over QAR 150,000/);
  assert.match(prompt, /Ooredoo needs 12 new 5G tower links in Lusail by January/);
});

/** The mission engine, stubbed: missions are kept here, never started for real or written to the app's data. */
function stubEngine() {
  const missions = new Map();
  const started = [];
  const real = { start: workflows.start, get: workflows.get };
  workflows.start = async (type, input) => {
    const w = { id: `WF-T${String(started.length + 1).padStart(4, "0")}`, type, title: input?.scenario?.name ?? type, lead: input?.scenario?.leadAgent ?? null, status: "working", statusText: "Working", steps: [], calls: [], data: { scenario: input?.scenario, log: [], visits: [] }, createdAt: new Date().toISOString() };
    started.push({ type, input, id: w.id });
    missions.set(w.id, w);
    return w;
  };
  workflows.get = (id) => missions.get(id) ?? null;
  return { started, missions, restore: () => Object.assign(workflows, real) };
}

test("confirming a plan with a playbook starts it as the AI workforce's mission, as the person who confirmed", async (t) => {
  await workforceLoaded();
  if (!playbooks().some((p) => p.id === "test.links")) return t.skip("the AI workforce's playbooks are not in this copy");
  const engine = stubEngine();
  try {
    const thread = orchestrator.create(me);
    thread.plan = { ...evaluate(plan([{ type: "task", agent: "frontoffice", stream: "Design", title: "Brief the design team", message: "12 links in Lusail" }, { type: "run_playbook", stream: "Build", title: "Hand the build to the AI workforce", playbook: "test.links", args: { site: "Lusail" } }]), me), version: 1 };
    thread.status = "proposed";
    const done = await orchestrator.confirm(thread.id, me, { version: 1 });
    const ex = done.execution;
    const play = ex.missions.find((m) => m.playbook === "test.links");
    assert.ok(play, JSON.stringify(ex.missions));
    assert.equal(play.kind, "process");
    assert.equal(play.n, 2, "on its own plan step");
    const run = engine.started.find((x) => x.input?.scenario?.name === "Tower links");
    assert.ok(run, "the playbook's own scenario was started");
    assert.equal(run.input.scenario.steps[0].title, "Design the links at Lusail");
    assert.ok(ex.missions.some((m) => m.kind === "stream" && m.title === "Design"), "the plan's own workstream runs beside it");
  } finally {
    engine.restore();
  }
});

test("save as a process: the whole plan, checked, saved as a new process and then as its next version, with who saved it when", async () => {
  const kept = new Map();
  const real = { saveScenario: designer.saveScenario, scenario: designer.scenario };
  designer.saveScenario = async (id, input) => {
    const existing = id ? kept.get(id) : null;
    const { scenario, warnings } = checkScenario(input, id ?? `SC-${String(kept.size + 1).padStart(6, "A")}`);
    const saved = { ...scenario, version: (existing?.version ?? 0) + 1 };
    kept.set(saved.id, saved);
    return { scenario: saved, warnings };
  };
  designer.scenario = (id) => kept.get(id) ?? null;
  try {
    const steps = [
      { ...feasibility, stream: "Design" },
      { type: "task", agent: "frontoffice", stream: "Design", title: "Design the 12 links", message: "{Feasibility}" },
      { type: "partner", agent: "transport", stream: "Permits and crews", title: "Ask Gulf FiberWorks for two crews", partner_agent: "gulf-fiberworks", message: "Two splicing crews for 12 tower links in Lusail in January", capture: "Crews" },
      opportunity(40000, { stream: "Commercial", after: 3, title: "Open the opportunity" }),
    ];
    const p = evaluate(plan(steps), me);
    assert.ok(p.verdict.ok, JSON.stringify(p.verdict));
    assert.deepEqual(streamsOf(p).map((st) => [st.label, st.after]), [["Design", null], ["Permits and crews", null], ["Commercial", 3]]);
    const whole = scenarioFromPlan(p);
    assert.equal(whole.streams, 3);
    const byId = new Map(whole.steps.map((s) => [s.id, s]));
    if (whole.parallel) {
      const [side] = whole.steps;
      assert.equal(side.type, "parallel");
      assert.deepEqual(side.branches, ["sa1", "sb1"], "the workstreams that start at once, side by side");
      assert.equal(byId.get("sa2").next, "join");
      assert.equal(byId.get("sb1").next, "join");
      assert.equal(side.next, "sc1", "the one that waited follows the join");
    } else {
      // One after another, in the order they can start.
      assert.deepEqual(whole.steps.slice(0, 4).map((s) => [s.id, s.next]), [["sa1", "sa2"], ["sa2", "sb1"], ["sb1", "sc1"], ["sc1", "sdone"]]);
    }
    assert.ok(byId.get("sc1"), "the commercial workstream is in it");

    const thread = orchestrator.create(me);
    thread.plan = { ...p, version: 3 };
    thread.status = "done";
    const first = await orchestrator.saveAsProcess(thread.id, me, { name: "5G tower links for an operator" });
    assert.equal(first.version.version, 1);
    assert.equal(first.scenario.name, "5G tower links for an operator");
    assert.equal(first.scenario.industry, "telecom", "one of the edition's runbooks");
    assert.match(first.scenario.description, /Version 1, saved by Test Person from the AI Orchestrator on \d{4}-\d{2}-\d{2} \d{2}:\d{2}\.$/);
    assert.deepEqual([first.version.streams, first.version.parallel, first.version.planVersion], [3, whole.parallel, 3]);
    const second = await orchestrator.saveAsProcess(thread.id, me);
    assert.equal(second.scenario.id, first.scenario.id, "the same process");
    assert.equal(second.version.version, 2, "its next version");
    assert.equal(second.scenario.name, "5G tower links for an operator", "keeps its name");
    const copy = await orchestrator.saveAsProcess(thread.id, me, { asNew: true, name: "Tower links, Al Wakrah" });
    assert.notEqual(copy.scenario.id, first.scenario.id);
    assert.equal(copy.version.version, 1);
    const saved = orchestrator.get(thread.id, me).saved;
    assert.deepEqual(saved.map((x) => [x.name, x.version, x.by.name]), [["5G tower links for an operator", 1, "Test Person"], ["5G tower links for an operator", 2, "Test Person"], ["Tower links, Al Wakrah", 1, "Test Person"]]);
    assert.ok(saved.every((x) => x.at && x.clock));
    assert.match(orchestrator.get(thread.id, me).messages.at(-1).text, /^Saved as the process \*\*Tower links, Al Wakrah\*\*, version \*\*1\*\*/);
    // A plan whose steps use something before it is captured is not saved.
    const broken = orchestrator.create(me);
    broken.plan = { ...cleanPlan({ title: "Broken", steps: [{ type: "email", agent: "frontoffice", to: "client:ACC-OOREDOO", title: "Tell them", subject: "x", message: "{Nothing}" }] }), version: 1 };
    await assert.rejects(orchestrator.saveAsProcess(broken.id, me), /can't be saved as a process yet: Step 1 uses \{Nothing\}/);
  } finally {
    Object.assign(designer, real);
  }
});

test("the mission's Dynamics 365 view lists each record a step wrote as that record; the case's sync never writes it again", async () => {
  const { crmPlan } = await import("../server/crm-ops.js");
  const w = {
    id: "WF-TEST01",
    type: "custom",
    lead: "frontoffice",
    status: "working",
    data: { scenario: { name: "Test" }, log: [] },
    steps: [
      { key: "s1", status: "done", actor: "frontoffice", title: "Put the opportunity in Dynamics 365", detail: "Opportunity “12 5G tower links in Lusail” created for Ooredoo, QAR 1,250,000", d365Url: "https://example.invalid/main.aspx?id=1", d365Id: "OP-26-000001", record: { table: "opportunity", op: "create", id: "OP-26-000001" } },
      { key: "s2", status: "done", actor: "frontoffice", title: "Weekly update to Ooredoo", detail: "Task created · waiting to sync", sync: "waiting", record: { table: "task", op: "create", id: null } },
      { key: "s3", status: "running", actor: "frontoffice", title: "Raise the work order", record: { table: "workorder", op: "create", id: null } },
    ],
    calls: [],
    emails: [],
  };
  const ops = crmPlan(w).ops.filter((op) => op.kind === "record");
  assert.deepEqual(
    ops.map((op) => [op.key, op.entity, op.title, op.external]),
    [
      ["record:s1", "opportunity", "Opportunity OP-26-000001 created: Put the opportunity in Dynamics 365", { id: "OP-26-000001", url: "https://example.invalid/main.aspx?id=1" }],
      ["record:s2", "task", "Task created: Weekly update to Ooredoo", { id: null, url: null }],
    ],
  );
  assert.equal(ops[1].doing, "Writing the task in Dynamics 365 (waiting to sync)");
});
