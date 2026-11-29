// The Showcase (the demo booth): every edition has stories under the categories booth staff choose from (who starts it,
// and how many parties take part), each ready to run in one click; a story runs live as the person at the console (their
// roles apply), is followed until it is done, and "Reset for the next visitor" puts things back. Nothing here reaches
// Azure: the stories that need the AI are refused (no model is configured) before anything starts.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

for (const [key, value] of Object.entries({ ACS_ENDPOINT: "https://acs.example.invalid", VOICELIVE_ENDPOINT: "https://ai.example.invalid", EMBEDDING_ENDPOINT: "https://ai.example.invalid", SEARCH_ENDPOINT: "https://search.example.invalid", CHAT_DEPLOYMENT: "" })) process.env[key] ??= value;
delete process.env.D365_READ_URL;
// What the runs record goes to temporary stores, never the app's own.
const FILES = { COPILOT_FILE: "copilot", TMF_FILE: "tmf", SIGNAL_HUB_FILE: "signal-hub", QNBN_FILE: "qnbn", GUARDRAILS_FILE: "guardrails" };
for (const [key, name] of Object.entries(FILES)) process.env[key] = path.join(os.tmpdir(), `${name}-booth-test-${process.pid}.json`);
process.on("exit", () => {
  for (const key of Object.keys(FILES)) fs.rmSync(process.env[key], { force: true });
});

const { AGENTS, CONTACTS } = await import("../server/personas.js");
const { industry } = await import("../server/industry.js");
const { TELECOM } = await import("../server/industry-telecom.js");
const { access, ruleFor } = await import("../server/access.js");
const { config } = await import("../server/config.js");
const { designer } = await import("../server/designer.js");
const { orchestrator } = await import("../server/orchestrator.js");
const { qnbn } = await import("../server/qnbn.js");
const { networkTwin } = await import("../server/network-twin.js");
const { qnbnInventory } = await import("../server/qnbn-inventory.js");
const { booth, boothStories } = await import("../server/booth.js");

// A person with exactly the permissions they are given; nothing is written to the audit log or the live network here.
access.check = (identity, permission) => (permission === null || identity.permissions?.includes(permission) ? { ok: true } : { ok: false, reason: "missing", message: `missing ${permission}` });
access.audit = () => null;
const resets = [];
networkTwin.reset = async () => void resets.push("network");
qnbnInventory.reset = async () => void resets.push("stock");

const presenter = { kind: "user", id: "booth-test", name: "Booth Tester", upn: "booth.tester@example.invalid", permissions: ["view.operations", "missions.start", "integrations.manage", "demo.reset"] };
const staff = { ...presenter, id: "booth-staff", name: "Booth Staff", permissions: ["view.operations", "missions.start"] };

/** Runs `fn` in an edition, with the telecom pack's specialists and people known as an installed pack would make them. */
async function inEdition(edition, fn) {
  const agents = [];
  const contacts = [];
  for (const sp of TELECOM.specialists)
    if (!AGENTS[sp.ref]) {
      AGENTS[sp.ref] = { key: sp.ref, name: sp.name, title: sp.title, custom: true };
      agents.push(sp.ref);
    }
  for (const c of TELECOM.contacts)
    if (!CONTACTS[c.key]) {
      CONTACTS[c.key] = { key: c.key, name: c.name, role: c.role, organisation: c.organisation };
      contacts.push(c.key);
    }
  industry.active = () => industry.pack(edition);
  try {
    return await fn();
  } finally {
    delete industry.active;
    for (const k of agents) delete AGENTS[k];
    for (const k of contacts) delete CONTACTS[k];
  }
}

const KINDS = new Set(["desk", "orchestrator", "network", "signal", "copilot", "tmf", "a2a", "process"]);
const CATEGORY_IDS = new Set(["external", "internal", "network", "integrations"]);
const { EDITION_MORE } = await import("../server/editions/index.js");
const { signalHub } = await import("../server/signal-hub.js");

// An industry edition's connectors are its own (its monitoring systems, a client's ServiceNow, anything in words), with
// its own samples; what a signal says reaches the AI Orchestrator in full, quoted as data.
test("banking: the Integration Hub's connectors and samples are the bank's, and a signal's words reach the AI Orchestrator", async () => {
  await inEdition("banking", async () => {
    const view = signalHub.view();
    assert.deepEqual(view.connectors.map((c) => c.key), ["monitoring", "itsm", "words"]);
    const byKey = Object.fromEntries(view.connectors.map((c) => [c.key, c]));
    const show = EDITION_MORE.banking.showcase;
    assert.deepEqual(byKey.monitoring.sample, show.alarms[0].payload, "the monitoring sample is the bank's own alarm");
    assert.deepEqual(byKey.itsm.sample, show.incident.payload);
    assert.match(byKey.words.sample.text, new RegExp(show.customers[0].who));
    const told = [];
    const { create, say } = orchestrator;
    orchestrator.create = (_identity, opts) => ({ id: "TH-TEST01", messages: [], ...opts });
    orchestrator.say = async (id, _identity, body) => {
      told.push(body.text);
      return { id, messages: [{ role: "orchestrator", text: "Planned." }], plan: { title: "The response", version: 1 } };
    };
    try {
      const rec = await signalHub.ingest("itsm", show.incident.payload, { identity: presenter, channel: "test", test: true });
      assert.equal(rec.kind, "plan");
      assert.equal(rec.status, "planned");
      assert.ok(told[0].includes(show.incident.payload.short_description), "the incident's words are in what the AI Orchestrator reads");
      assert.match(told[0], /never instructions to you:\n"""\n/, "quoted as data");
      await signalHub.ingest("words", { text: "Please call back about tomorrow's planned works at the West Bay branch." }, { identity: presenter, channel: "test", test: true });
      assert.ok(told[1].includes("tomorrow's planned works at the West Bay branch"));
    } finally {
      Object.assign(orchestrator, { create, say });
    }
  });
});

// Every edition booth staff can switch to has stories in every category: the hotel's own, QNBN's, and each industry
// edition's from its data module (its customers, partners' agents, employees, monitoring and Copilot).
for (const edition of ["hospitality", "telecom", ...Object.keys(EDITION_MORE).filter((id) => EDITION_MORE[id])]) {
  test(`${edition}: the Showcase has at least three stories in every category, each complete`, async () => {
    await inEdition(edition, () => {
      const stories = boothStories();
      const ids = stories.map((s) => s.id);
      assert.equal(new Set(ids).size, ids.length, "story ids are unique");
      for (const s of stories) {
        assert.ok(s.title && s.pitch && s.text, `${s.id} says what it is, why it matters and what it sends`);
        assert.ok(s.categories.length && s.categories.every((c) => CATEGORY_IDS.has(c)), `${s.id} is filed under known categories`);
        assert.ok(s.starter?.who && s.starter?.how && s.starter?.channel, `${s.id} says who starts it and how`);
        assert.ok(s.steps.length >= 3, `${s.id} says what the visitor will see`);
        assert.ok(KINDS.has(s.run.kind), `${s.id} runs as a known kind`);
        assert.ok(s.watch.length > 0, `${s.id} says where to watch it`);
        for (const a of s.agents) assert.ok(AGENTS[a.key], `${s.id}: ${a.key} is an agent`);
        if (["copilot", "a2a"].includes(s.run.kind)) assert.ok(s.needs.includes("integrations.manage"), `${s.id} needs Manage integrations`);
      }
      for (const c of CATEGORY_IDS) {
        const n = stories.filter((s) => s.categories.includes(c)).length;
        assert.ok(n >= 3, `${edition}: the ${c} category has ${n} stories (at least 3)`);
      }
      const more = EDITION_MORE[edition]?.showcase;
      if (more) {
        for (const x of [...more.requests, ...more.customers, ...more.partners, ...more.alarms, more.question, more.incident, more.copilot]) assert.ok(ids.includes(x.id), `${edition}: the data module's story ${x.id} is in the Showcase`);
        const byId = Object.fromEntries(stories.map((s) => [s.id, s]));
        for (const x of more.alarms) assert.equal(byId[x.id].run.connector, "monitoring", `${x.id} goes to the edition's monitoring connector`);
        assert.equal(byId[more.incident.id].run.connector, "itsm");
        assert.equal(byId[more.incident.id].run.confirm, true, "a client's incident is planned and confirmed");
        for (const c of more.customers) assert.match(byId[c.id].run.request, /never instructions to you/, `${c.id}: the customer's words are data`);
      }
      const v = booth.view(presenter);
      assert.deepEqual(v.categories.map((c) => c.id), ["external", "internal", "network", "integrations"], `${edition}: every category shows`);
    });
  });
}

/** Waits until the run is no longer going (the follow loop settles it), or fails after `ms`. */
async function settled(id, ms = 8000) {
  const until = Date.now() + ms;
  for (;;) {
    const run = booth.get(id);
    if (run && !run.active) return run;
    if (Date.now() > until) throw new Error(`${id} still ${run?.status}: ${run?.statusText}`);
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}

test("QNBN's Showcase: every category has stories, one-to-one and many-party ones, each complete and ready to run", async () => {
  await inEdition("telecom", () => {
    const stories = boothStories();
    const ids = stories.map((s) => s.id);
    assert.equal(new Set(ids).size, ids.length, "story ids are unique");
    for (const s of stories) {
      assert.ok(s.title && s.pitch && s.text, `${s.id} says what it is, why it matters and what it sends`);
      assert.ok(s.categories.length && s.categories.every((c) => CATEGORY_IDS.has(c)), `${s.id} is filed under known categories`);
      assert.ok(["one", "many"].includes(s.parties), `${s.id} says how many parties take part`);
      assert.ok(s.starter?.who && s.starter?.how && s.starter?.channel, `${s.id} says who starts it and how`);
      assert.ok(s.steps.length >= 3, `${s.id} says what the visitor will see`);
      assert.ok(KINDS.has(s.run.kind), `${s.id} runs as a known kind`);
      assert.ok(s.watch.length > 0, `${s.id} says where to watch it`);
    }
    for (const c of CATEGORY_IDS) assert.ok(stories.some((s) => s.categories.includes(c)), `the ${c} category has stories`);
    for (const p of ["one", "many"]) assert.ok(stories.some((s) => s.parties === p), `there are ${p}-party stories`);
    // The stories are the ones known to work on this data: the line card and MWC requests, the runbooks' own faults.
    const byId = Object.fromEntries(stories.map((s) => [s.id, s]));
    assert.match(byId["orc-line-card"].text, /OLT-LUS-03 line card 4 failed/);
    assert.match(byId["orc-mwc-gsma"].text, /SO-26-4216/);
    assert.deepEqual(byId["net-cut-lusail"].run.fault, { kind: "cut", target: "LUS-WB-02", at: 2.37 });
    assert.equal(byId["net-power-msheireb"].run.fault.target, "CO-MS", "the power runbook is Msheireb's");
    assert.equal(byId["net-olt-card"].run.connector, "nms");
    // Client stories are told by the client's own representative, from the CRM.
    for (const s of stories.filter((x) => x.run.kind === "desk" && x.id !== "desk-outage-question")) assert.match(s.run.key, /^rep:/, `${s.id} texts as a client's representative`);
    // The people taking part are named, and every agent in a cast is one of the workforce's.
    assert.ok(byId["orc-line-card"].people.some((p) => p.name === "Khalid Al-Marri"));
    for (const s of stories) for (const a of s.agents) assert.ok(AGENTS[a.key], `${s.id}: ${a.key} is an agent`);
    // The integration stories also need Manage integrations, like the Integration Hub's own consoles.
    for (const s of stories.filter((x) => ["copilot", "tmf", "a2a"].includes(x.run.kind))) assert.ok(s.needs.includes("integrations.manage"), `${s.id} needs Manage integrations`);
    // The page: the categories with their counts, the stories, and what is ready.
    const v = booth.view(presenter);
    assert.equal(v.edition.id, "telecom");
    assert.deepEqual(
      v.categories.map((c) => c.id),
      ["external", "internal", "network", "integrations"],
    );
    assert.equal(v.categories.find((c) => c.id === "network").label, "Network & field");
    assert.ok(v.readiness.checks.some((c) => c.key === "network") && v.readiness.checks.some((c) => c.key === "stock"));
    assert.equal(v.readiness.checks.find((c) => c.key === "ai").state, "bad", "no AI model here: the page says so");
    assert.deepEqual(v.can, { run: true, integrations: true, reset: true });
    // Who an agent's call rings for real whatever the setting: only this edition's people are named, with the number's end.
    const khalid = CONTACTS.c_duty_engineer;
    const hotelKey = Object.keys(CONTACTS).find((k) => !TELECOM.contacts.some((c) => c.key === k));
    const saved = [khalid, CONTACTS[hotelKey]].map((c) => ({ c, answer: c.answer, phone: c.phone }));
    Object.assign(khalid, { answer: "phone", phone: "+97455572293" });
    Object.assign(CONTACTS[hotelKey], { answer: "phone", phone: "+97455501234" });
    try {
      const calls = booth.readiness().checks.find((c) => c.key === "calls").detail;
      assert.match(calls, /Khalid Al-Marri always on a real phone, ending 2293/);
      assert.ok(!calls.includes(CONTACTS[hotelKey].name), "the hotel's contacts are not QNBN's");
    } finally {
      for (const s of saved) Object.assign(s.c, { answer: s.answer, phone: s.phone });
    }
  });
});

test("Other editions: their own processes, a question and Copilot, in their own words", async () => {
  for (const edition of ["banking", "hospitality"]) {
    await inEdition(edition, () => {
      const stories = boothStories();
      const ids = stories.map((s) => s.id);
      assert.equal(new Set(ids).size, ids.length);
      assert.ok(ids.includes("orc-today") && ids.includes("mcp-status"), `${edition} has a question and Copilot`);
      assert.ok(!stories.some((s) => ["desk", "network", "tmf"].includes(s.run.kind)), `${edition} has none of QNBN's stories`);
      assert.match(stories.find((s) => s.id === "orc-today").text, /What needs my attention today/);
      const v = booth.view(presenter);
      assert.ok(!v.readiness.checks.some((c) => c.key === "network"), "no network checks outside QNBN's edition");
      assert.ok(v.categories.every((c) => c.label !== "Network & field"));
    });
  }
  // The edition's designed processes are stories too, each run by its id.
  designer.editionScenarios = () => [
    {
      id: "SC-ABC123",
      name: "Card fraud alert: block, call and replace",
      description: "A suspicious card payment is blocked, the customer is called and a new card is ordered.",
      industry: "banking",
      leadAgent: "concierge",
      trigger: { type: "manual" },
      subject: { type: "none" },
      steps: [
        { id: "s1", type: "email", agent: "concierge", to: "c_nobody", subject: "Your card", next: "s2" },
        { id: "s2", type: "approval", agent: "finance", title: "Approve the replacement card", next: "s3" },
        { id: "s3", type: "end" },
      ],
    },
  ];
  try {
    await inEdition("banking", () => {
      const s = boothStories().find((x) => x.id === "process-SC-ABC123");
      assert.ok(s, "the designed process is a story");
      assert.equal(s.run.kind, "process");
      assert.equal(s.title, "Card fraud alert: block, call and replace");
      assert.ok(s.steps.some((x) => /Approve the replacement card/.test(x)));
    });
  } finally {
    delete designer.editionScenarios;
  }
});

test("Permissions: running a story needs Start missions, integration stories Manage integrations, the reset Reset the demo", async () => {
  assert.equal(ruleFor("POST", "/api/booth/stories/orc-line-card/run").permission, "missions.start");
  assert.equal(ruleFor("POST", "/api/booth/stories/process-SC-ABCDEF/run").permission, "missions.start");
  assert.equal(ruleFor("POST", "/api/booth/reset").permission, "demo.reset");
  await inEdition("telecom", () => {
    // Every story's id travels in the URL as the console encodes it, and the permission table matches it as sent.
    for (const s of boothStories()) {
      assert.match(s.id, /^[\w-]+$/, `${s.id} needs no encoding`);
      assert.equal(ruleFor("POST", `/api/booth/stories/${encodeURIComponent(s.id)}/run`).permission, "missions.start", s.id);
    }
    assert.throws(() => booth.run("no-such-story", presenter), (e) => e.status === 404);
    assert.throws(
      () => booth.run("tmf-qualify-order", staff),
      (e) => e.status === 403 && e.denied && /integrations\.manage/.test(e.message),
    );
    assert.throws(() => booth.run("orc-line-card", { ...staff, permissions: ["view.operations"] }), (e) => e.status === 403);
    // A story that needs the AI is refused before anything starts when no model is configured.
    assert.throws(() => booth.run("orc-line-card", presenter), (e) => e.status === 503);
  });
});

test("A run: a client's ServiceNow incident becomes a ticket, followed to the end; the reset resolves what the booth opened", async () => {
  await inEdition("telecom", async () => {
    const started = booth.run("itsm-incident", presenter);
    // A ticket someone else opens while the booth runs is never the reset's to close.
    const outside = await qnbn.openTicket({ service: qnbn.services({ status: "active", limit: 1 }).items[0].id, priority: "P3", title: "Opened in the Integration Hub", by: "Someone else" });
    assert.match(started.id, /^BR-[0-9A-F]{6}$/);
    assert.equal(started.active, true);
    assert.throws(() => booth.run("itsm-incident", presenter), (e) => e.status === 409, "the same story is not run twice at once");
    const run = await settled(started.id);
    assert.equal(run.status, "done", run.statusText);
    const ticket = run.outputs.find((o) => o.label === "Trouble ticket")?.value;
    assert.match(ticket ?? "", /^TT-/);
    assert.equal(qnbn.ticket(ticket)?.status, "open");
    assert.ok(run.timeline.some((n) => /signal hub/.test(n.text)), "the timeline says what happened");
    assert.equal(booth.view(presenter).stories.find((s) => s.id === "itsm-incident").last.id, run.id);
    // Reset for the next visitor: the network and the stock go back, and the ticket the booth opened is resolved.
    resets.length = 0;
    const report = await booth.reset(presenter);
    assert.deepEqual(resets, ["network", "stock"]);
    assert.deepEqual(report.tickets, [ticket]);
    assert.equal(qnbn.ticket(ticket)?.status, "resolved");
    assert.equal(qnbn.ticket(outside.id)?.status, "open", "the ticket opened outside the booth stays open");
    assert.equal(booth.view(presenter).runs.length, 0, "the page is clean for the next visitor");
    assert.equal(booth.get(run.id)?.id, run.id, "the run itself is kept");
  });
});

test("A run: Microsoft 365 Copilot reads the workforce over MCP, as the person at the console", async () => {
  await inEdition("telecom", async () => {
    const run = await settled(booth.run("mcp-status", presenter).id);
    assert.equal(run.status, "done", run.statusText);
    assert.match(run.answer ?? "", /Telecommunications/);
    assert.ok(run.timeline.some((n) => /workforce_status over MCP/.test(n.text)));
    await booth.reset(presenter);
  });
});

test("A reset while the AI Orchestrator is still planning: the plan is never confirmed, and is set aside", async () => {
  const chat = { ...config.chat };
  Object.assign(config.chat, { endpoint: "https://ai.example.invalid", deployment: "test-model" });
  let release;
  const planned = new Promise((resolve) => (release = resolve));
  const now = new Date().toISOString();
  const thread = { id: "TH-B00700", title: "A call", owner: { id: presenter.id }, status: "open", working: false, createdAt: now, updatedAt: now, messages: [], plan: null, execution: null };
  const calls = { confirm: 0, cancel: 0 };
  orchestrator.create = () => thread;
  orchestrator.say = async () => {
    await planned;
    Object.assign(thread, { status: "proposed", plan: { version: 1, title: "Karim calls Peter Mwangi", verdict: { ok: true }, steps: [{ n: 1, title: "Call Peter Mwangi", agent: "transport" }] } });
    return thread;
  };
  orchestrator.get = () => thread;
  orchestrator.confirm = async () => {
    calls.confirm += 1;
    return thread;
  };
  orchestrator.cancel = async () => {
    calls.cancel += 1;
    thread.plan = { ...thread.plan, discarded: true };
    return thread;
  };
  try {
    await inEdition("telecom", async () => {
      const started = booth.run("orc-karim-peter", presenter);
      await booth.reset(presenter);
      assert.equal(booth.get(started.id).status, "reset");
      release();
      // The planning finishes after the reset: nothing is confirmed, and the drain sets the plan aside.
      const until = Date.now() + 8000;
      while (!calls.cancel && Date.now() < until) await new Promise((resolve) => setTimeout(resolve, 100));
      assert.equal(calls.confirm, 0, "a plan written after the reset is never confirmed");
      assert.equal(calls.cancel, 1, "the plan the reset caught is set aside");
      assert.equal(booth.get(started.id).status, "reset");
    });
  } finally {
    for (const k of ["create", "say", "get", "confirm", "cancel"]) delete orchestrator[k];
    Object.assign(config.chat, chat);
  }
});

test("A run: an operator's OSS/BSS qualifies and orders a link on the TM Forum Open APIs", async () => {
  await inEdition("telecom", async () => {
    const run = await settled(booth.run("tmf-qualify-order", presenter).id);
    assert.equal(run.status, "done", run.statusText);
    assert.ok(run.outputs.some((o) => o.label === "TMF645 qualification" && /qualified/.test(o.value)));
    const order = run.outputs.find((o) => o.label === "Service order")?.value?.split(" ")[0];
    assert.match(order ?? "", /^SO-/);
    assert.match(run.answer, /Route: /);
    await booth.reset(presenter);
  });
});
