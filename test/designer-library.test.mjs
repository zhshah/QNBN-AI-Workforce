// QNBN's process library (server/designer-library-qnbn.js) in the Designer's gallery, the AI co-designer without the AI
// model (a multi-agent draft from plain words, by rules) and "Hire an agent for this process" (server/studio.js). Every
// library template passes the designer's own validation. The AI's drafts are tested with the model stubbed (designerModel):
// what it returns is repaired, sent back once, or drafted by rules, and always passes. Nothing here reaches Azure, the AI
// model or Dynamics 365, and nothing is written to data/.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

for (const [key, value] of Object.entries({ ACS_ENDPOINT: "https://acs.example.invalid", VOICELIVE_ENDPOINT: "https://ai.example.invalid", EMBEDDING_ENDPOINT: "https://ai.example.invalid", SEARCH_ENDPOINT: "https://search.example.invalid", CHAT_DEPLOYMENT: "" })) process.env[key] ??= value;
delete process.env.D365_READ_URL;
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "designer-library-"));
process.env.NOC_DATA_DIR = scratch;
process.env.QNBN_FILE = path.join(scratch, "qnbn.json");
process.on("exit", () => fs.rmSync(scratch, { recursive: true, force: true }));

const { AGENTS, CONTACTS } = await import("../server/personas.js");
const { checkScenario, VOICES } = await import("../server/designer.js");
const { industry } = await import("../server/industry.js");
const { TELECOM } = await import("../server/industry-telecom.js");
const { SKILLS } = await import("../server/skills.js");
const { LIBRARY_GROUPS, LIBRARY_KEYS, qnbnLibrary } = await import("../server/designer-library-qnbn.js");
const { agentKeyOf, downgrade, engineGaps, templatesFor } = await import("../server/designer-templates.js");
const { assistScenario, designerModel, draftProcess, renumber, repairDraft, reviewScenario, ruleDraft, simulateScenario } = await import("../server/designer-ai.js");
const { draftHire, NEW_AGENT } = await import("../server/studio.js");

const NEW_TYPES = ["parallel", "wait", "subprocess", "d365record"];
const SPECIALISTS = TELECOM.specialists.map((sp) => sp.ref);
const BRIEF = "When Ooredoo orders 12 tower links, plan them, get permits from Ashghal, book Gulf FiberWorks, keep Ooredoo updated weekly and log everything in Dynamics 365";

/**
 * Runs `fn` in an edition with the telecom pack's people known by their pack keys, and its specialists as an installed
 * pack would make them: by their refs (`refs`), as x_<ref> agents (`installed`), or not at all (`none`).
 */
async function inEdition(edition, fn, { specialists = "refs" } = {}) {
  const added = { agents: [], contacts: [] };
  for (const sp of TELECOM.specialists) {
    const key = specialists === "installed" ? `x_${sp.ref}` : specialists === "refs" ? sp.ref : null;
    if (key && !AGENTS[key]) {
      AGENTS[key] = { key, name: sp.name, title: sp.title, custom: true, industry: "telecom", voice: sp.voice };
      added.agents.push(key);
    }
  }
  for (const c of TELECOM.contacts)
    if (!CONTACTS[c.key]) {
      CONTACTS[c.key] = { key: c.key, name: c.name, role: c.role, organisation: c.organisation };
      added.contacts.push(c.key);
    }
  industry.active = () => industry.pack(edition);
  try {
    return await fn();
  } finally {
    delete industry.active;
    for (const k of added.agents) delete AGENTS[k];
    for (const k of added.contacts) delete CONTACTS[k];
  }
}
const typesOf = (scenario) => new Set(scenario.steps.map((s) => s.type));
const unsupported = (scenario) => NEW_TYPES.filter((t) => typesOf(scenario).has(t) && engineGaps().has(t));

test("the library: one multi-agent process per QNBN service and situation, grouped by service with its value", () => {
  const library = qnbnLibrary();
  assert.equal(library.length, 14);
  assert.deepEqual(library.map((t) => t.key).sort(), [...LIBRARY_KEYS].sort());
  const situations = library.map((t) => t.situation);
  for (const s of ["New government site", "Operator 5G tower batch", "Enterprise P2P link", "Private campus network", "Colocation access", "FTTH building connection", "International capacity (GBI)", "Fibre cut", "Planned works", "Quarterly service review", "Renewal at risk", "Billing dispute", "Third-party damage claim", "New joiner's access to a central office"]) assert.ok(situations.includes(s), `${s} is in the library`);
  // Every service line of QNBN has its process, and the gallery lists them in the groups' order.
  for (const id of ["ugn", "operators", "enterprise", "private", "colocation", "ftth", "international"]) assert.ok(library.some((t) => t.group.id === id), `${id} has a process`);
  const order = LIBRARY_GROUPS.map((g) => g.id);
  assert.ok(library.every((t, i) => i === 0 || order.indexOf(library[i - 1].group.id) <= order.indexOf(t.group.id)), "grouped by service, in order");
  for (const t of library) {
    assert.ok(t.value.text.length > 10 && /\d|sooner|same|minute|day|week|hour/i.test(t.value.text), `${t.key} says what it saves`);
    assert.ok(t.involved.agents.length >= 2, `${t.key} is multi-agent`);
    assert.ok(t.involved.people.length + t.involved.partners.length + t.involved.customers.length >= 2, `${t.key} works with people, partners or clients`);
    assert.ok(t.tags.length > 0 && t.complexity >= 1 && t.complexity <= 5);
    assert.equal(t.scenario.industry, "telecom");
    assert.ok(t.scenario.steps.length <= 30);
  }
});

test("the library uses the whole AI workforce, the partners over A2A and the new steps where they matter", () => {
  const library = qnbnLibrary();
  const steps = library.flatMap((t) => t.scenario.steps);
  const agents = new Set(library.flatMap((t) => [t.scenario.leadAgent, ...t.scenario.steps.map((s) => s.agent)]));
  for (const key of ["concierge", "frontoffice", "transport", "operations", "finance", "hr", "it", ...SPECIALISTS]) assert.ok(agents.has(key), `${key} works in the library`);
  const partners = new Set(steps.filter((s) => s.type === "partner").map((s) => s.partner));
  for (const id of ["ashghal-permits", "gulf-fiberworks", "kahramaa-grid", "cra-reporting", "ooredoo-noc"]) assert.ok(partners.has(id), `${id} is reached over A2A`);
  assert.ok(steps.some((s) => s.to === "c_gbi_noc"), "GBI's subsea NOC is part of the international process");
  const count = (fn) => library.filter((t) => t.scenario.steps.some(fn)).length;
  assert.ok(count((s) => s.type === "parallel") >= 7, "work side by side");
  assert.ok(count((s) => s.type === "wait") >= 7, "waits for replies, times and windows");
  assert.ok(count((s) => s.sla) >= 10, "SLA timers with an escalation");
  assert.ok(count((s) => s.type === "d365record") === 14, "every process writes to Dynamics 365");
  assert.ok(count((s) => s.type === "subprocess") >= 1, "a process runs another");
  for (const t of library)
    for (const s of t.scenario.steps.filter((x) => x.type === "d365record")) {
      assert.ok(["create", "update"].includes(s.op) && ["opportunity", "workorder", "case", "task", "note", "account"].includes(s.table), `${t.key} ${s.id}`);
      if (s.op === "update") assert.ok(s.match?.field && s.match?.value, `${t.key} ${s.id} says which record to update`);
    }
  // A fibre cut's claim is the library's own claim process.
  const claim = steps.find((s) => s.type === "subprocess");
  assert.ok(library.some((t) => t.scenario.name === claim.scenario), "the sub-process is in the library");
});

test("every library template passes the designer's validation (a template using a step the engine does not check yet is skipped, with a note)", async (t) => {
  await inEdition("telecom", async () => {
    for (const template of qnbnLibrary()) {
      const missing = unsupported(template.scenario);
      await t.test(template.key, { skip: missing.length ? `uses ${missing.join(", ")}, which server/designer.js does not check yet (v6-designer adds them)` : false }, () => {
        const { scenario, warnings } = checkScenario(template.scenario, "SC-000000");
        assert.equal(scenario.industry, "telecom");
        assert.equal(scenario.steps.length, template.scenario.steps.length);
        assert.deepEqual(warnings, [], `${template.key}: every step is reached`);
        for (const s of scenario.steps.filter((x) => template.scenario.steps.find((y) => y.id === x.id)?.sla)) assert.ok(s.sla?.minutes > 0 && s.sla.escalateTo, `${template.key} ${s.id} keeps its SLA`);
      });
    }
  });
});

test("the gallery: the library first by service, the classic templates after, the pack's keys mapped to this team's", async () => {
  await inEdition(
    "telecom",
    () => {
      const list = templatesFor("telecom");
      assert.equal(list.length, 18, "14 library processes and 4 classic templates");
      assert.ok(list.slice(0, 14).every((t) => t.library) && list.slice(14).every((t) => !t.library && t.group.id === "data"));
      for (const t of list) {
        assert.ok(t.group?.id && t.group.name, `${t.key} has a group`);
        assert.ok(t.value, `${t.key} has a value line`);
        assert.equal(t.steps, t.scenario.steps.length);
        const agents = [t.scenario.leadAgent, ...t.scenario.steps.map((s) => s.agent).filter(Boolean)];
        assert.ok(agents.every((k) => AGENTS[k]), `${t.key}: every agent is in the team (${agents.filter((k) => !AGENTS[k])})`);
        assert.ok(!agents.some((k) => SPECIALISTS.includes(k)), `${t.key}: specialists by their installed keys`);
        assert.deepEqual(t.standIns, []);
        if (!unsupported(t.scenario).length) checkScenario(t.scenario, "SC-000000");
      }
      assert.equal(agentKeyOf("basel"), "x_basel");
      assert.equal(agentKeyOf("operations"), "operations");
    },
    { specialists: "installed" },
  );
  // Without the pack's specialists, the closest of the seven stands in (and the gallery says so).
  await inEdition(
    "telecom",
    () => {
      const cut = templatesFor("telecom").find((t) => t.key === "fibre-cut");
      assert.deepEqual(cut.standIns.sort(), ["aya", "basel", "rania"]);
      assert.equal(cut.scenario.steps.find((s) => s.type === "data").agent, "operations");
      if (!unsupported(cut.scenario).length) checkScenario(cut.scenario, "SC-000000");
    },
    { specialists: "none" },
  );
  // The hotel's gallery is the hotel's own.
  await inEdition("hospitality", () => assert.ok(templatesFor("hospitality").every((t) => !t.library)));
});

test("a template the engine cannot run yet is simplified, never broken: branches one after the other, waits and records as tasks", () =>
  inEdition("telecom", () => {
    const towers = templatesFor("telecom").find((t) => t.key === "operator-towers").scenario;
    const { scenario, simplified } = downgrade(towers, new Set(NEW_TYPES));
    assert.deepEqual(simplified.sort(), ["d365record", "parallel", "wait"]);
    assert.ok(scenario.steps.every((s) => !NEW_TYPES.includes(s.type)));
    assert.equal(scenario.steps.length, towers.steps.length);
    const byId = Object.fromEntries(scenario.steps.map((s) => [s.id, s]));
    assert.equal(byId.s3.next, "s4", "the parallel step leads into its first branch");
    assert.equal(byId.s4.next, "s5", "the first branch goes on to the second");
    assert.equal(byId.s5.next, "s6", "the last branch goes where the join went");
    assert.ok(!JSON.stringify(scenario).includes('"join"'));
    checkScenario(scenario, "SC-000000");
    assert.deepEqual(downgrade(towers, new Set()).simplified, []);
  }));

test("AI co-designer without the AI: the brief's sentence becomes a multi-agent draft with partners, side-by-side work, weekly updates and Dynamics 365", () =>
  inEdition(
    "telecom",
    async () => {
      const { scenario, warnings } = await draftProcess(BRIEF);
      assert.match(warnings[0], /without the AI model/);
      assert.equal(scenario.name, "Ooredoo: 12 tower links from order to live");
      assert.equal(scenario.industry, "telecom");
      const steps = scenario.steps;
      const find = (fn) => steps.find(fn);
      assert.equal(find((s) => s.type === "data").agent, "x_aya", "Aya plans the towers");
      assert.equal(find((s) => s.partner === "ashghal-permits").agent, "x_basel", "Basel gets Ashghal's permits");
      assert.equal(find((s) => s.partner === "gulf-fiberworks").agent, "x_ziad", "Ziad books Gulf FiberWorks");
      assert.ok(find((s) => s.partner === "ooredoo-noc"), "Ooredoo's NOC agrees the cut-over over A2A");
      assert.ok(find((s) => s.type === "approval"), "a person approves the build");
      assert.ok(steps.filter((s) => s.type === "email" && s.to === "c_ooredoo").length >= 3, "Ooredoo hears the plan, every week and the end");
      assert.ok(find((s) => s.type === "human" && s.to === "c_duty_engineer"), "the field engineer runs the acceptance test");
      if (!engineGaps().size) {
        const parallel = find((s) => s.type === "parallel");
        assert.deepEqual(parallel.branches.map((id) => steps.find((s) => s.id === id).partner).sort(), ["ashghal-permits", "gulf-fiberworks"], "permits and crews side by side");
        const wait = find((s) => s.type === "wait");
        assert.equal(wait.minutes, 10080, "a week between updates");
        assert.ok(find((s) => s.type === "decide" && s.routes.some((r) => r.next === wait.id)), "the updates loop until all are live");
        const records = steps.filter((s) => s.type === "d365record");
        assert.deepEqual(records.map((s) => s.op), ["create", "update"], "logged in Dynamics 365 from start to end");
        assert.equal(records[0].fields.client, "ACC-OOREDOO");
        assert.ok(find((s) => s.sla?.escalateTo === "c_ashghal_engineer"), "a late permit is escalated");
      }
      const agents = new Set(steps.map((s) => s.agent).filter(Boolean));
      assert.ok(agents.size >= 4, "multi-agent");
      assert.deepEqual(steps.map((s) => s.id), steps.map((_, i) => `s${i + 1}`), "steps numbered in order");
      checkScenario(scenario, "SC-000000");
    },
    { specialists: "installed" },
  ));

test("AI co-designer without the AI: an outage, a quote, a dispute and a hotel request each get the right shape", () =>
  inEdition(
    "telecom",
    async () => {
      const cut = (await draftProcess("A fibre cut takes down the Ministry of Interior's circuits: send a Gulf FiberWorks crew, tell the ministry, notify the CRA, test the repair and log it in Dynamics 365.")).scenario;
      assert.equal(cut.leadAgent, "operations");
      assert.ok(cut.steps.some((s) => s.partner === "cra-reporting") && cut.steps.some((s) => s.to === "c_moi"));
      assert.ok(cut.steps.some((s) => s.type === "human" && /restored/i.test(s.title)));
      if (!engineGaps().size) assert.equal(cut.steps.find((s) => s.partner === "gulf-fiberworks").sla.minutes, 30);
      const quote = (await draftProcess("Dukhan Bank wants a quote for a point-to-point link: price it from the tariff, email the quote, wait for their reply, then book the splicing and test it.")).scenario;
      const at = (fn) => quote.steps.findIndex(fn);
      assert.ok(at((s) => s.type === "email" && s.to === "c_dukhan") < at((s) => s.partner === "gulf-fiberworks"), "the quote goes before anyone is booked");
      assert.ok(quote.steps.some((s) => s.type === "call" && s.contact === "c_dukhan"), "a follow-up call when the bank is quiet");
      const dispute = (await draftProcess("Vodafone Qatar disputes an invoice: check the charges, approve a credit note if they are right, and tell them.")).scenario;
      assert.equal(dispute.leadAgent, "finance");
      assert.equal(dispute.steps.find((s) => s.type === "approval").op, "fee.waive");
      await assert.rejects(() => draftProcess("Too short"), /Describe the process/);
      const hotel = await inEdition("hospitality", () => ruleDraft("When a VIP guest arrives, book a limousine from the airport, tell the duty manager, and email the guest the driver's details."));
      assert.equal(hotel.scenario.subject.type, "guest");
      assert.ok(hotel.scenario.steps.some((s) => s.partner === "karwa-limousine"));
    },
    { specialists: "installed" },
  ));

test("AI co-designer without the AI: the agents the words name keep their jobs, and a partner is not taken for the client", () =>
  inEdition(
    "telecom",
    async () => {
      // Karim books the crew and Layla tells the hospital (Karim's call to the field engineer is not the client's message).
      const cut = (await draftProcess("When a fibre cut takes down links to Hamad Medical Corporation, Karim calls Khalid Al-Marri, the duty field engineer, to go to the site. If he cannot be there within an hour, Karim calls Arjun Nair at Gulf FiberWorks to send a splicing crew. Layla calls Thomas George at Hamad Medical Corporation with the estimated fix time, Amira emails Dana Al-Khater at the CRA if the outage lasts more than four hours, and a Dynamics 365 task records the incident.")).scenario;
      assert.equal(cut.steps.find((s) => s.partner === "gulf-fiberworks").agent, "transport");
      assert.ok(cut.steps.filter((s) => s.type === "email" && s.to === "c_hmc").every((s) => s.agent === "concierge"));
      // Ashghal issues the permits here: it is a partner over A2A, not the client of the planned works; Yousef plans them.
      const works = (await draftProcess("Before planned works on a fibre route, Yousef plans the change window, then at the same time gets the dig permit from Ashghal and books a Gulf FiberWorks crew. The duty NOC manager approves the window, and Yousef updates the case in Dynamics 365 when the work is done.")).scenario;
      assert.ok(!/ashghal/i.test(works.name), works.name);
      assert.ok(!works.steps.some((s) => s.to === "c_ashghal_engineer" || s.to === "c_pwa"));
      assert.equal(works.steps.find((s) => s.type === "data").agent, "operations");
      assert.ok(works.steps.some((s) => s.partner === "ashghal-permits"));
      // ...unless the work is theirs.
      const theirs = (await draftProcess("Ashghal orders 3 new links to its traffic control centre: plan them, book the splicing and log it in Dynamics 365.")).scenario;
      assert.ok(/ashghal/i.test(theirs.name), theirs.name);
    },
    { specialists: "installed" },
  ));

test("hire an agent for this process: the agent and its process drafted together, then saved together", () =>
  inEdition(
    "telecom",
    async () => {
      const text = "An agent that runs FTTH building connections for Msheireb Properties end to end: finds the nearest cabinet, gets the permits from Ashghal, books Gulf FiberWorks, tells the developer and logs every milestone in Dynamics 365.";
      const hire = await draftHire(text);
      assert.equal(hire.source, "rules");
      assert.equal(hire.key, NEW_AGENT);
      const { agent, scenario } = hire;
      const taken = new Set(Object.values(AGENTS).map((a) => a.name.toLowerCase()));
      assert.ok(agent.name && !taken.has(agent.name.toLowerCase()), "a name nobody in the team has");
      assert.equal(agent.title, "FTTH Delivery Agent");
      assert.ok(agent.summary.length > 20 && agent.persona.includes(agent.name));
      assert.ok(agent.skills.length && agent.skills.every((k) => SKILLS[k]) && agent.skills.includes("d365_case") && agent.skills.includes("email"));
      assert.ok(VOICES.some((v) => v.id === agent.voice) && !Object.values(AGENTS).some((a) => a.voice === agent.voice), "a voice no agent uses");
      assert.equal(agent.autonomy.mode, "approve", "it asks before money is spent");
      assert.equal(scenario.leadAgent, NEW_AGENT);
      assert.ok(scenario.steps.filter((s) => s.agent === NEW_AGENT).length >= 3, "the new agent does the coordinating work");
      assert.ok(scenario.steps.some((s) => s.agent === "x_basel") && scenario.steps.some((s) => s.agent === "x_ziad"), "the specialists keep their work");
      // Saved together: the agent is created, its key goes into the process, and the process passes as it is saved.
      const key = "x_hired_test";
      AGENTS[key] = { key, name: agent.name, title: agent.title, custom: true };
      try {
        const swap = (k) => (k === NEW_AGENT ? key : k);
        const saved = { ...scenario, leadAgent: swap(scenario.leadAgent), steps: scenario.steps.map((s) => ({ ...s, ...(s.agent ? { agent: swap(s.agent) } : {}) })) };
        const { scenario: checked } = checkScenario(saved, "SC-000000");
        assert.equal(checked.leadAgent, key);
      } finally {
        delete AGENTS[key];
      }
      await assert.rejects(() => draftHire("An agent"), /Describe the job/);
    },
    { specialists: "installed" },
  ));

test("review and rehearsal follow side-by-side branches, waits, SLAs and Dynamics 365 records", () =>
  inEdition("telecom", async () => {
    const library = templatesFor("telecom");
    const towers = library.find((t) => t.key === "operator-towers").scenario;
    if (unsupported(towers).length) return;
    const { scenario } = checkScenario(towers, "SC-000000");
    const review = await reviewScenario(scenario, { ai: false });
    assert.ok(!review.findings.some((f) => /never runs/.test(f.title)), "branch steps are reached");
    assert.ok(review.scores.data >= 30);
    const sim = await simulateScenario(scenario, { ai: false });
    const types = sim.trace.map((t) => t.type);
    assert.ok(types.includes("parallel") && sim.trace.filter((t) => t.type === "partner").length >= 3, "both branches are walked, then Ooredoo's NOC");
    assert.ok(sim.trace.some((t) => t.type === "wait" && t.minutes === 10080), "the week's wait");
    assert.ok(sim.kpis.writes >= 3, "Dynamics 365 records counted");
    assert.equal(sim.trace.at(-1).type, "end");
    // Side by side: the two branches start at the same time.
    const [a, b] = sim.trace.filter((t) => t.type === "partner");
    assert.equal(a.start, b.start);
    // The rules' renumbering keeps every route.
    const re = renumber([{ id: "s9", type: "task", next: "s4" }, { id: "s4", type: "end" }]);
    assert.deepEqual(re.map((s) => [s.id, s.next]), [["s1", "s2"], ["s2", undefined]]);
  }));

// ---------- the AI's drafts, with the AI model stubbed (no network) ----------
/** Runs `fn(calls)` with the AI model configured and answering `answers` in turn (the last one again after that). */
async function withModel(answers, fn) {
  const { ready, chat } = designerModel;
  const calls = [];
  designerModel.ready = () => true;
  designerModel.chat = async (messages) => {
    calls.push(structuredClone(messages));
    const answer = answers[Math.min(calls.length - 1, answers.length - 1)];
    return structuredClone(typeof answer === "function" ? await answer(messages) : answer);
  };
  try {
    return await fn(calls);
  } finally {
    designerModel.ready = ready;
    designerModel.chat = chat;
  }
}
const COLOCATION = "An agent that runs QNBN's colocation access requests: checks the client's contract and the rack plan, books the escort with the central office facilities team, asks Kahramaa about power work, and keeps the client informed";
const COLOCATION_PROCESS = "When a client asks for colocation access, check the contract and the rack plan, book the escort with the central office facilities team, ask Kahramaa about power work, and keep the client informed.";
/**
 * The AI's process with the problems the running app hit: messages to "record" in a process about nothing, a lead and
 * a step agent that are not agents, a contact that does not exist and a route to a step that does not exist.
 */
const brokenProcess = (agents = {}) => ({
  name: "Colocation access requests",
  description: "A client's request to visit its racks in a QNBN central office, from the contract check to the escorted visit.",
  leadAgent: "colocation_coordinator",
  trigger: { type: "manual" },
  subject: { type: "none" },
  steps: [
    { id: "s1", type: "data", agent: agents.s1 ?? NEW_AGENT, title: "Check the contract and the rack plan", question: "Does the client's contract cover colocation access, and which racks in the rack plan are theirs?", capture: "Rack check", next: "s2" },
    { id: "s2", type: "email", agent: agents.s2 ?? NEW_AGENT, to: "record", subject: "Your access request", message: "Dear {recipient},\n\nWe have your access request and are booking your escort.\n\n{agent}", next: "s3" },
    { id: "s3", type: "human", agent: agents.s3 ?? NEW_AGENT, to: "c_facilities_team", title: "Book the escort", message: "Please book an escort for the client's visit: {Rack check}", next: "s4" },
    { id: "s4", type: "partner", agent: agents.s4 ?? "power_desk_bot", partner: "kahramaa-grid", title: "Ask Kahramaa about power work", message: "Is any power work planned at the central office this week?", capture: "Power check", next: "s99" },
    { id: "s5", type: "email", agent: agents.s5 ?? NEW_AGENT, to: "record", subject: "Your visit is booked", message: "Dear {recipient},\n\nYour escorted visit is booked. {Power check}\n\n{agent}", next: "s6" },
    { id: "s6", type: "end", status: "completed", summary: "The client's visit is booked" },
  ],
});
const swapAgent = (p, from, to) => ({ ...p, leadAgent: p.leadAgent === from ? to : p.leadAgent, steps: p.steps.map((s) => (s.agent === from ? { ...s, agent: to } : s)) });
const stepOf = (scenario, id) => scenario.steps.find((s) => s.id === id);

test("the stubbed AI's draft really has the problems the running app hit", () =>
  inEdition(
    "telecom",
    () => {
      assert.throws(
        () => checkScenario(swapAgent(brokenProcess(), NEW_AGENT, "concierge"), "SC-000000"),
        (error) => {
          const all = error.errors.join(" | ");
          for (const re of [/Step 2: the recipient is the record's contact, so set "About" to a record/, /Choose the agent who leads the scenario/, /Step 3: choose who does the task from your contacts/, /Step 4: choose an agent/, /Step 4: Then goes to a step that no longer exists/]) assert.match(all, re);
          return true;
        },
      );
    },
    { specialists: "installed" },
  ));

test("hire an agent with the AI: its draft is repaired before it is checked, so a valid agent and process come back", () =>
  inEdition(
    "telecom",
    async () => {
      const agent = { name: "Nadia", title: "Colocation Access Agent", department: "Central Offices", summary: "Runs clients' access to QNBN's central offices.", persona: "You are Nadia, QNBN's Colocation Access Agent.", skills: ["email", "d365_case", "not_a_skill"], voice: "not-a-voice", autonomy: { mode: "approve", spendLimitQar: 0 }, languages: ["English", "Arabic"] };
      const hire = await withModel([{ agent, process: brokenProcess({ s4: "aya_specialist" }) }], async (calls) => {
        const out = await draftHire(COLOCATION);
        assert.equal(calls.length, 1, "repaired without asking the AI again");
        return out;
      });
      assert.equal(hire.source, "ai");
      const { scenario } = hire;
      assert.deepEqual([scenario.subject.type, scenario.subject.source, scenario.subject.recordId], ["record", "clients", null], "about the client the messages go to");
      assert.equal(scenario.leadAgent, NEW_AGENT, "the new agent leads");
      assert.equal(stepOf(scenario, "s2").to, "record");
      assert.equal(stepOf(scenario, "s3").to, "c_co_facilities", "the facilities team is the Central Office Facilities Manager");
      assert.equal(stepOf(scenario, "s4").agent, "x_aya", "the specialist the AI named");
      assert.equal(stepOf(scenario, "s4").next, "s5", "the route to nowhere goes on");
      assert.match(hire.warnings[0], /^The AI's draft was adjusted to pass the checks/);
      // The agent: the AI's, cleaned (known skills, a free voice).
      assert.equal(hire.agent.name, "Nadia");
      assert.deepEqual(hire.agent.skills, ["email", "d365_case"]);
      assert.ok(VOICES.some((v) => v.id === hire.agent.voice));
      // Saved together: the agent is created, its key goes into the process, and the process passes as it is saved.
      const key = "x_hired_test";
      AGENTS[key] = { key, name: hire.agent.name, title: hire.agent.title, custom: true };
      try {
        const { scenario: checked } = checkScenario(swapAgent(scenario, NEW_AGENT, key), "SC-000000");
        assert.equal(checked.leadAgent, key);
      } finally {
        delete AGENTS[key];
      }
      // The AI's agent without what it does or its skills: filled from the words, so it can be created.
      const bare = await withModel([{ agent: { name: "Nadia" }, process: brokenProcess() }], () => draftHire(COLOCATION));
      assert.equal(bare.source, "ai");
      assert.equal(bare.agent.title, "Colocation Access Agent");
      assert.ok(bare.agent.summary.length > 20 && bare.agent.skills.length && bare.agent.persona.includes("Nadia"));
      assert.equal(stepOf(bare.scenario, "s4").agent, NEW_AGENT, "an agent that does not exist: the new agent does it");
    },
    { specialists: "installed" },
  ));

test("the AI co-designer: its draft and its changes are repaired before they are checked", () =>
  inEdition(
    "telecom",
    async () => {
      const draft = await withModel([brokenProcess({ s1: "aya", s2: "Layla", s3: "frontoffice", s5: "concierge" })], () => draftProcess(COLOCATION_PROCESS));
      const { scenario } = checkScenario(draft.scenario, "SC-000000");
      assert.equal(scenario.name, "Colocation access requests", "the AI's draft, not the rules'");
      assert.equal(scenario.leadAgent, "concierge", "the agent most of its steps have leads");
      assert.equal(stepOf(scenario, "s1").agent, "x_aya");
      assert.equal(stepOf(scenario, "s2").agent, "concierge", "Layla is the concierge");
      assert.equal(stepOf(scenario, "s4").agent, "concierge", "an agent that does not exist: the lead does it");
      assert.equal(stepOf(scenario, "s4").next, "s5");
      assert.equal(scenario.subject.type, "record");
      assert.match(draft.warnings[0], /^The AI's draft was adjusted/);
      assert.ok(!draft.warnings.some((w) => /by rules/.test(w)));

      // A change: the process keeps its id and version, and the change passes the checks.
      const colocation = templatesFor("telecom").find((t) => t.key === "colocation-access").scenario;
      if (unsupported(colocation).length) return;
      const open = { ...checkScenario(colocation, "SC-123456").scenario, version: 3 };
      const changed = await withModel([{ scenario: brokenProcess({ s1: "aya", s2: "Layla", s3: "frontoffice", s5: "concierge" }), changes: ["Kahramaa is asked about power work before the visit"] }], () => assistScenario({ scenario: open, instruction: "Ask Kahramaa about power work before the visit" }));
      assert.equal(changed.scenario.id, "SC-123456");
      assert.equal(changed.scenario.version, 3);
      checkScenario(changed.scenario, "SC-123456");
      assert.deepEqual(changed.changes, ["Kahramaa is asked about power work before the visit"]);
      assert.match(changed.warnings[0], /^The AI's draft was adjusted/);
      assert.ok(changed.diff.changed.length + changed.diff.added.length > 0);
    },
    { specialists: "installed" },
  ));

test("the AI's draft that cannot be repaired goes back to it once with the problems, then the rules draft it", () =>
  inEdition(
    "telecom",
    async () => {
      // Its first answer has no steps, its second is the broken one: the problems go back once, and the second is repaired.
      const second = await withModel([{ name: "Nothing yet", steps: [] }, brokenProcess({ s1: "aya" })], async (calls) => {
        const out = await draftProcess(COLOCATION_PROCESS);
        assert.equal(calls.length, 2);
        assert.match(calls[1].at(-1).content, /^Fix these problems .*Add at least one step/);
        return out;
      });
      assert.equal(second.scenario.name, "Colocation access requests");
      checkScenario(second.scenario, "SC-000000");

      // It never answers with a process that can be made valid: drafted by rules, and said.
      const fallback = await withModel([{ name: "Nothing yet", steps: [] }], async (calls) => {
        const out = await draftProcess(COLOCATION_PROCESS);
        assert.equal(calls.length, 2, "asked again once, no more");
        return out;
      });
      assert.match(fallback.warnings[0], /The AI's draft needed too many fixes/);
      checkScenario(fallback.scenario, "SC-000000");
      const hire = await withModel([{ agent: { name: "Nadia" }, process: { steps: [] } }], () => draftHire(COLOCATION));
      assert.equal(hire.source, "rules");
      assert.match(hire.warnings[0], /The AI's draft needed too many fixes/);
      checkScenario(swapAgent(hire.scenario, NEW_AGENT, "concierge"), "SC-000000");
      // A change that never passes is refused with a clear reason (the process being changed is left as it is).
      const open = { ...ruleDraft(COLOCATION_PROCESS).scenario, id: "SC-123456" };
      await assert.rejects(
        () => withModel([{ scenario: { steps: [] }, changes: [] }], () => assistScenario({ scenario: open, instruction: "Ask Kahramaa first" })),
        (error) => error.status === 422 && /did not make a valid process/.test(error.message),
      );
      // The model fails (bad JSON, a time-out): drafted by rules, and said.
      const down = await withModel([() => Promise.reject(new Error("The model's answer was not JSON"))], () => draftProcess(COLOCATION_PROCESS));
      assert.match(down.warnings[0], /could not draft it just now/);
      const hireDown = await withModel([() => Promise.reject(new Error("timeout"))], () => draftHire(COLOCATION));
      assert.equal(hireDown.source, "rules");
    },
    { specialists: "installed" },
  ));

test("repairing a draft: branches that never join, a join on the main path, waits, records, partners and SLAs made whole", (t) => {
  // Until the engine checks side-by-side work, waits and Dynamics 365 records, drafts using them are simplified instead.
  if (["parallel", "wait", "d365record"].some((type) => engineGaps().has(type))) return t.skip("the engine does not check the newer steps yet");
  return inEdition(
    "telecom",
    () => {
      const messy = {
        name: "Tower links",
        leadAgent: "frontoffice",
        trigger: { type: "clock", at: "25:00" },
        subject: { type: "none" },
        steps: [
          { id: "s1", type: "parallel", agent: "frontoffice", title: "Permits and power at once", branches: ["s2", "s3", "s404"], next: "" },
          { id: "s2", type: "partner", agent: "Basel", partner: "Ashghal", title: "Get the permits", message: "Which permits can you issue for the tower links?", capture: "Permits", next: "s4" },
          { id: "s3", type: "call", agent: "ziad", contact: "c_kahramaa", title: "Check power works", goal: "Ask about power works near the towers", outcomes: [{ label: "Clear", next: "s4" }], noAnswer: "s4" },
          { id: "s4", type: "wait", agent: "frontoffice", title: "Wait for the answers", for: "reply", from: "s77", timeoutMinutes: 99999, next: "s5", timeout: "s5" },
          { id: "s5", type: "d365record", title: "Log it", op: "update", table: "Opportunity", fields: { "Estimated value": "{Permits}", stepname: "Permits" }, next: "join" },
          { id: "s6", type: "email", agent: "frontoffice", to: "Ooredoo", subject: "Your tower links", message: "Your links are on track.", next: "s7", sla: { minutes: 999999, escalateTo: "the duty manager" } },
          { id: "s7", type: "end", status: "completed", summary: "Done" },
        ],
      };
      assert.throws(() => checkScenario(messy, "SC-000000"));
      const { scenario, fixes } = repairDraft(messy, { text: "Plan Ooredoo's tower links: permits from Ashghal and a power check with Kahramaa at the same time, then log it." });
      const { scenario: checked } = checkScenario(scenario, "SC-000000");
      assert.ok(fixes.length >= 6, fixes.join("; "));
      assert.equal(checked.trigger.type, "manual", "no valid time of day");
      const par = stepOf(checked, "s1");
      assert.deepEqual(par.branches, ["s2", "s3"]);
      assert.equal(par.next, "s4", "it carries on where its branches met");
      assert.deepEqual([stepOf(checked, "s2").next, stepOf(checked, "s3").next], ["join", "join"]);
      assert.deepEqual([stepOf(checked, "s2").partner, stepOf(checked, "s2").agent], ["ashghal-permits", "x_basel"]);
      assert.deepEqual([stepOf(checked, "s3").type, stepOf(checked, "s3").partner], ["partner", "kahramaa-grid"], "Kahramaa is asked through its agent");
      assert.deepEqual([stepOf(checked, "s4").from, stepOf(checked, "s4").timeoutMinutes], ["s3", 10080]);
      const record = stepOf(checked, "s5");
      assert.deepEqual([record.table, record.op, record.next], ["opportunity", "create", "s6"]);
      assert.ok("Estimated_value" in record.fields);
      const email = stepOf(checked, "s6");
      assert.equal(email.to, "c_ooredoo");
      assert.deepEqual([email.sla.minutes, email.sla.escalateTo], [10080, "c_noc_manager"]);
      // Nothing to repair: the draft comes back as it was.
      const fine = repairDraft(scenario, { text: "" });
      assert.deepEqual(fine.fixes, []);
    },
    { specialists: "installed" },
  );
});
