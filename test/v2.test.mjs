// V2 unit tests: the orchestrator's plans and permission verdicts, mentions, the new step types and the network twin.
// Nothing here reaches Azure: the settings below only let the server modules load, and every check is in memory.
import { test } from "node:test";
import assert from "node:assert/strict";

for (const [key, value] of Object.entries({ ACS_ENDPOINT: "https://acs.example.invalid", VOICELIVE_ENDPOINT: "https://ai.example.invalid", EMBEDDING_ENDPOINT: "https://ai.example.invalid", SEARCH_ENDPOINT: "https://search.example.invalid", CHAT_DEPLOYMENT: "" })) process.env[key] ??= value;

const { AGENTS, CONTACTS } = await import("../server/personas.js");
const { checkScenario } = await import("../server/designer.js");
const { access } = await import("../server/access.js");
const { cleanPlan, compile, evaluate, parseMentions } = await import("../server/orchestrator.js");
const { NETWORK, networkRoute, networkTwin } = await import("../server/network-twin.js");
const { TELECOM } = await import("../server/industry-telecom.js");

// A person with exactly these permissions (Access management is stubbed: no files are read or written).
const person = (permissions, limit = null) => ({ kind: "signed-in", id: `test-${permissions.join("-")}`, name: "Test Person", upn: "test@example.invalid", user: null, permissions, limit });
access.effective = (identity) => ({ roles: [], permissions: new Set(identity.permissions ?? []), all: false, approvalLimit: identity.limit ?? null });
access.check = (identity, permission) => (permission === null || identity.permissions?.includes(permission) ? { ok: true } : { ok: false, reason: "missing", message: `missing ${permission}` });

const contact = Object.keys(CONTACTS)[0];
const plan = (steps, extra = {}) => cleanPlan({ title: "Test plan", summary: "A test", lead_agent: "frontoffice", steps, ...extra });

test("mentions: the composer's tokens are read with their type and id", () => {
  const found = parseMentions("Ask @[Karim](agent:transport) to call @[Khalid Al-Marri](person:contact:c_522bab) about @[WB-MS-01](entity:segment:WB-MS-01), twice @[Karim](agent:transport).");
  assert.deepEqual(found, [
    { label: "Karim", type: "agent", id: "transport" },
    { label: "Khalid Al-Marri", type: "person", id: "contact:c_522bab" },
    { label: "WB-MS-01", type: "entity", id: "segment:WB-MS-01" },
  ]);
  assert.deepEqual(parseMentions("no mentions here, just an @ sign"), []);
});

test("plans compile to a designed scenario the engine runs: in order, approvals gate, a declined approval ends with a person", () => {
  const p = plan([
    { type: "approval", agent: "finance", title: "Approve the spend", op: "po.approve", amount: 4000, sign_off: true },
    { type: "call", agent: "frontoffice", to: contact, title: "Confirm it", goal: "Confirm the booking", outcomes: ["Yes", "No"], capture: ["Time"] },
    { type: "sms", agent: "frontoffice", to: contact, title: "Text the time", message: "See you at {Time}" },
    { type: "d365", agent: "operations", title: "Record it", message: "Booked" },
  ]);
  const s = compile(p, (key) => key);
  assert.deepEqual(
    s.steps.map((x) => x.type),
    ["approval", "call", "sms", "d365", "end", "end"],
  );
  assert.equal(s.steps[0].next, "s2");
  assert.equal(s.steps[0].otherwise, "sheld");
  assert.ok(s.steps[1].outcomes.every((o) => o.next === "s3"));
  assert.equal(s.steps[1].noAnswer, "s3");
  assert.equal(s.steps.at(-2).status, "completed");
  assert.equal(s.steps.at(-1).status, "needs_attention");
});

test("a plan's step for someone who is not a contact is refused by the engine's own validation", () => {
  const p = plan([{ type: "email", agent: "frontoffice", to: "nobody_here", title: "Email", subject: "Hi", message: "Hello" }]);
  assert.throws(() => compile(p, (key) => key), /contacts/);
});

test("verdicts: the person's roles ∩ the agent's permissions, step by step", () => {
  const p = plan([
    { type: "call", agent: "transport", to: contact, title: "Call", goal: "Arrange it", outcomes: ["Done"] },
    { type: "email", agent: "frontoffice", to: contact, title: "Email", subject: "Hi", message: "Hello" },
    { type: "approval", agent: "finance", title: "Approve", op: "po.approve", amount: 999999, sign_off: true },
  ]);
  const ok = evaluate(p, person(["missions.start", "calls.place", "messages.send", "missions.approve"]));
  assert.equal(ok.verdict.ok, true);
  assert.deepEqual(
    ok.steps.map((s) => s.verdict.status),
    ["ok", "ok", "approval"],
  );
  // A viewer may start nothing: every step and the plan itself are blocked, with the missing permission named.
  const viewer = evaluate(p, person(["view.operations"]));
  assert.equal(viewer.verdict.ok, false);
  assert.ok(viewer.steps.every((s) => s.verdict.status === "blocked"));
  assert.match(viewer.verdict.general.join(" "), /Start missions/);
  // Someone who may message but not call: only the call is blocked.
  const partial = evaluate(p, person(["missions.start", "messages.send"]));
  assert.deepEqual(
    partial.steps.map((s) => s.verdict.status),
    ["blocked", "ok", "approval"],
  );
});

test("verdicts: an agent whose policy denies an operation blocks the step, whoever asks", () => {
  // The transport agent may not approve spend on its own (Access management › AI agents defaults).
  const p = plan([{ type: "approval", agent: "transport", title: "Approve", op: "po.approve", amount: 100, sign_off: false }]);
  const v = evaluate(p, person(["missions.start", "missions.approve"]));
  assert.equal(v.steps[0].verdict.status, "blocked");
  assert.match(v.steps[0].verdict.reasons.join(" "), /may not/);
});

test("verdicts: a just-in-time agent needs the skill for its steps, and the Agent Studio's database", () => {
  const p = plan([
    { type: "create_agent", title: "New specialist", new_agent: { ref: "nadia", name: "Nadia", title: "Permit Chaser", department: "Civil works", summary: "Chases permits", skills: ["email"] } },
    { type: "call", agent: "new:nadia", to: contact, title: "Call", goal: "Chase", outcomes: ["Done"] },
    { type: "email", agent: "new:nadia", to: contact, title: "Email", subject: "Permit", message: "Please" },
  ]);
  const v = evaluate(p, person(["missions.start", "calls.place", "messages.send", "designer.agents"]));
  assert.equal(v.steps[0].verdict.status, "blocked", "no Azure SQL in tests: the Agent Studio cannot save");
  assert.equal(v.steps[1].verdict.status, "blocked", "the call needs the phone_call skill");
  assert.match(v.steps[1].verdict.reasons.join(" "), /Phone calls/);
  assert.equal(v.steps[2].verdict.status, "ok");
});

test("new step types: sms and approval are validated like the others", () => {
  const lead = Object.keys(AGENTS)[0];
  const ok = checkScenario(
    {
      name: "Steps",
      leadAgent: lead,
      steps: [
        { id: "s1", type: "approval", agent: lead, title: "Approve", op: "po.approve", amount: "4500", next: "s2", otherwise: "s3" },
        { id: "s2", type: "sms", agent: lead, to: contact, message: "Approved", next: "s3" },
        { id: "s3", type: "end", status: "completed" },
      ],
    },
    "SC-000001",
  ).scenario;
  assert.equal(ok.steps[0].amount, 4500);
  assert.equal(ok.steps[0].signOff, true);
  assert.equal(ok.steps[0].otherwise, "s3");
  assert.throws(() => checkScenario({ name: "Bad", leadAgent: lead, steps: [{ id: "s1", type: "sms", agent: lead, to: contact, message: "" }] }, "SC-000002"), /SMS needs a text/);
  assert.throws(() => checkScenario({ name: "Bad", leadAgent: lead, steps: [{ id: "s1", type: "approval", agent: lead, title: "", op: "po.approve" }] }, "SC-000003"), /what needs approving/);
});

test("the network twin: unique ids, every cable between real places, and reroutes that avoid customer access cables", () => {
  const ids = [...NETWORK.sites, ...NETWORK.segments, ...NETWORK.closures, ...NETWORK.circuits].map((x) => x.id);
  assert.equal(new Set(ids).size, ids.length);
  const sites = new Set(NETWORK.sites.map((s) => s.id));
  for (const s of NETWORK.segments) assert.ok(sites.has(s.from) && sites.has(s.to), s.id);
  for (const c of NETWORK.circuits) for (const seg of [...c.path, ...(c.protection ?? [])]) assert.ok(NETWORK.segments.some((s) => s.id === seg), `${c.id} → ${seg}`);
  const detour = networkRoute("CO-WB", "CO-MS", new Set(["WB-MS-01"]));
  assert.ok(detour, "West Bay and Msheireb stay connected around a Corniche cut");
  assert.ok(!detour.segments.some((id) => NETWORK.segments.find((s) => s.id === id).tier === "access"), "never through a customer's access cable");
  assert.deepEqual(detour.segments, ["RY-WB-01", "MS-RY-01"]);
});

test("ids from people and the AI never reach inherited properties: agents, contacts, the network twin and plans", async () => {
  for (const key of ["constructor", "__proto__", "toString", "hasOwnProperty"]) {
    assert.equal(AGENTS[key], undefined, `AGENTS.${key}`);
    assert.equal(CONTACTS[key], undefined, `CONTACTS.${key}`);
    assert.equal(networkTwin.entity(`segment:${key}`), null, `segment:${key}`);
    assert.equal(networkTwin.entity(key), null, key);
  }
  await assert.rejects(networkTwin.simulate({ kind: "constructor", target: "LUS-WB-02" }), /kind must be/);
  await assert.rejects(networkTwin.simulate({ kind: "cut", target: "constructor" }), /Choose a fibre cable/);
  await assert.rejects(networkTwin.restore("constructor"), /Nothing to restore/);
  // A plan naming an agent that is a built-in property is refused like any unknown agent, by the engine's validation too.
  const bogus = plan([{ type: "task", agent: "constructor", title: "Do it", message: "Now" }], { lead_agent: "constructor" });
  assert.equal(evaluate(bogus, person(["missions.start"])).steps[0].verdict.status, "blocked");
  assert.throws(() => compile(bogus, (key) => key), /choose an agent|leads the scenario/);
});

test("retry: a plan's process waits only behind a mission a Retry can really move on", async () => {
  const { workflows } = await import("../server/workflows.js");
  const steps = [
    { id: "s1", type: "call", agent: "frontoffice", contact, outcomes: [{ key: "yes", label: "Yes", next: "s2" }] },
    { id: "s2", type: "approval", agent: "finance", op: "po.approve", next: "sdone", otherwise: "sheld" },
  ];
  const mission = (fields) => ({ id: "WF-TEST01", type: "custom", status: "needs_attention", calls: [], access: { pending: [] }, data: { scenario: { steps }, log: [], visits: [] }, ...fields });
  const call = (fields) => ({ id: "C1", purpose: "step", status: "failed", data: { stepId: "s1", visit: "s1", result: null }, ...fields });
  // A call nobody answered: Retry places it again.
  assert.equal(workflows.canRetry(mission({ calls: [call()] })), true);
  // A call whose AI voice session never started, or one a person declined to allow: Retry asks again.
  assert.equal(workflows.canRetry(mission({ calls: [call({ outcome: "not_started", data: { stepId: "s1", visit: "s1", result: { outcome: "yes" } } })] })), true);
  // An approval a restart interrupted (no call to place again), or a flow that reached its end: Retry cannot move them.
  assert.equal(workflows.canRetry(mission({ statusText: "Interrupted while waiting for a person's approval · retry" })), false);
  assert.equal(workflows.canRetry(mission({ calls: [call()], data: { scenario: { steps }, log: [{ type: "end" }], visits: [] } })), false);
  assert.equal(workflows.canRetry(mission({ calls: [call({ data: { stepId: "s1", visit: "s1", result: { outcome: "yes" } } })] })), false);
  // Held by an email reply: Retry releases it.
  assert.equal(workflows.canRetry(mission({ status: "working", hold: { at: "now" } })), true);
});

test("the network twin: a cut takes unprotected circuits down and moves protected ones to their diverse route", async () => {
  await networkTwin.reset();
  const incident = await networkTwin.simulate({ kind: "cut", target: "LUS-WB-02", at: 2.37 });
  try {
    assert.equal(incident.km, 2.37);
    assert.ok(incident.reroute?.segments.includes("LUS-RY-01"));
    const status = Object.fromEntries(networkTwin.impact().circuits.map((c) => [c.id, c.status]));
    assert.equal(status["OOR-5G-LUS"], "rerouted");
    assert.equal(status["VFQ-LUS-06"], "down");
    assert.equal(status["ASH-ITS-2"], "down");
    assert.ok(networkTwin.impact().creditsAtRiskQar > 0);
    assert.ok(networkTwin.kpis().availability < 100);
    await assert.rejects(networkTwin.simulate({ kind: "cut", target: "LUS-WB-02" }), /already active/);
  } finally {
    await networkTwin.reset();
  }
  assert.equal(networkTwin.impact().down, 0);
});

test("all of Qatar: 5G sites and fibre coverage on land, nationwide rings, and what a cut does to them", async () => {
  const { onLand } = await import("../server/network-geo.js");
  assert.ok(NETWORK.cells.length > 300 && NETWORK.hexes.length > 1500, "towns and highways covered");
  assert.ok(NETWORK.cells.every((c) => onLand(c.lat, c.lon)), "no 5G site in the sea");
  assert.ok(NETWORK.hexes.every((h) => onLand(h.lat, h.lon)), "no coverage cell in the sea");
  assert.equal(onLand(25.31, 51.56), false, "Doha bay is sea");
  assert.equal(onLand(25.371, 51.552), true, "The Pearl is land");
  const ids = NETWORK.cells.map((c) => c.id);
  assert.equal(new Set(ids).size, ids.length);
  assert.ok(NETWORK.cells.every((c) => NETWORK.sites.some((s) => s.id === c.hub)), "every 5G site has a real hub");
  assert.equal(NETWORK.cells.filter((c) => c.circuit === "VFQ-LUS-06").length, 6);
  assert.equal(NETWORK.cells.filter((c) => c.circuit === "OOR-5G-LUS").length, 14);
  await networkTwin.load();
  await networkTwin.reset();
  try {
    await networkTwin.simulate({ kind: "cut", target: "LUS-WB-02", at: 2.37 });
    const impact = networkTwin.impact();
    assert.equal(impact.cells.down, 6, "Vodafone's Lusail sites lose their backhaul");
    assert.equal(impact.cells.rerouted, 14, "Ooredoo's move to the diverse route");
    assert.ok(impact.homesAffected > 0, "homes along the cut trunk lose service");
    assert.equal(networkTwin.kpis().cellsOnAir, NETWORK.cells.length - 6);
    assert.equal(networkTwin.entity("cell:" + NETWORK.cells.find((c) => c.circuit === "VFQ-LUS-06").id).status, "down");
    await networkTwin.reset();
    // The national ring keeps Al Khor and Al Bayt Stadium on air when the Al Shamal Road trunk is cut.
    await networkTwin.simulate({ kind: "cut", target: "LUS-KH-01", at: 9 });
    const status = Object.fromEntries(networkTwin.impact().circuits.map((c) => [c.id, c.status]));
    assert.equal(status["SC-ABS-01"], "rerouted");
    assert.equal(status["QE-RL-01"], "down");
    assert.ok(NETWORK.cells.filter((c) => c.hub === "CO-KH").every((c) => networkTwin.entity(`cell:${c.id}`).status === "up"), "Al Khor's 5G sites stay on air");
    await networkTwin.reset();
    // A central office on batteries: its 5G sites are on air, on batteries.
    await networkTwin.simulate({ kind: "power", target: "CO-RY" });
    assert.ok(networkTwin.impact().cells.battery >= NETWORK.cells.filter((c) => c.hub === "CO-RY" && !c.circuit).length);
  } finally {
    await networkTwin.reset();
  }
});

test("the telecom edition: every process passes the designer's validation with the edition's specialists", () => {
  for (const sp of TELECOM.specialists) AGENTS[sp.ref] ??= { key: sp.ref, name: sp.name, title: sp.title, custom: true };
  for (const c of TELECOM.contacts) CONTACTS[c.key] ??= { key: c.key, name: c.name, role: c.role };
  try {
    for (const p of TELECOM.processes) assert.doesNotThrow(() => checkScenario(p, "SC-000000"), p.name);
    assert.ok(TELECOM.processes.length >= 49);
    assert.equal(TELECOM.specialists.length, 5);
  } finally {
    for (const sp of TELECOM.specialists) delete AGENTS[sp.ref];
    for (const c of TELECOM.contacts) delete CONTACTS[c.key];
  }
});
