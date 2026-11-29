// The Integration Hub's review: every door is true to the running edition (no hotel tools, words or connectors in QNBN's),
// the Hub's model gives each door its parties, figures and controls, and the new MCP tools refuse what they cannot do.
// Nothing here reaches Azure: the AI paths (ask, request_work, the A2A desk) are not called.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

for (const [key, value] of Object.entries({ ACS_ENDPOINT: "https://acs.example.invalid", VOICELIVE_ENDPOINT: "https://ai.example.invalid", EMBEDDING_ENDPOINT: "https://ai.example.invalid", SEARCH_ENDPOINT: "https://search.example.invalid", CHAT_DEPLOYMENT: "" })) process.env[key] ??= value;
delete process.env.D365_READ_URL;
// The calls these tests make are recorded in temporary stores, never the app's own.
process.env.COPILOT_FILE = path.join(os.tmpdir(), `copilot-hub-test-${process.pid}.json`);
process.env.TMF_FILE = path.join(os.tmpdir(), `tmf-hub-test-${process.pid}.json`);
process.env.SIGNAL_HUB_FILE = path.join(os.tmpdir(), `signal-hub-test-${process.pid}.json`);
process.env.QNBN_FILE = path.join(os.tmpdir(), `qnbn-hub-test-${process.pid}.json`);
process.on("exit", () => {
  for (const f of [process.env.COPILOT_FILE, process.env.TMF_FILE, process.env.SIGNAL_HUB_FILE, process.env.QNBN_FILE]) fs.rmSync(f, { force: true });
});

const { AGENTS } = await import("../server/personas.js");
const { industry } = await import("../server/industry.js");
const { TELECOM } = await import("../server/industry-telecom.js");
const { access } = await import("../server/access.js");
const { copilot } = await import("../server/copilot.js");
const { signalHub } = await import("../server/signal-hub.js");
const { qnbn } = await import("../server/qnbn.js");
const { integrationHub } = await import("../server/integration-hub.js");
const { config } = await import("../server/config.js");

// A person with exactly the permissions they are given.
access.check = (identity, permission) => (permission === null || identity.permissions?.includes(permission) ? { ok: true } : { ok: false, reason: "missing", message: `missing ${permission}` });

/** Runs `fn` in an edition, with the telecom pack's specialists known as an installed pack would make them. */
async function inEdition(edition, fn) {
  const added = [];
  for (const sp of TELECOM.specialists)
    if (!AGENTS[sp.ref]) {
      AGENTS[sp.ref] = { key: sp.ref, name: sp.name, title: sp.title, custom: true };
      added.push(sp.ref);
    }
  industry.active = () => industry.pack(edition);
  try {
    return await fn();
  } finally {
    delete industry.active;
    for (const k of added) delete AGENTS[k];
  }
}

const HOTEL_ONLY = ["hotel_status", "rooms_available", "room_rates", "change_room_rate", "find_booking", "building_status", "start_mission", "ask_agent"];
const BOTH = ["list_agents", "ask", "request_work", "confirm_plan", "list_processes", "run_process", "foresight", "mission_status", "pending_approvals"];
const HOTEL_WORDS = /\b(hotel|room|rooms|guest|guests|booking|bookings|check-out)\b/i;
const person = { kind: "person", id: "hub-test", client: "m365", scope: "act", identity: { kind: "person", id: "hub-test", name: "Hub Tester", upn: "hub.tester@example.invalid", permissions: ["view.operations", "missions.start"] } };
const rpc = async (method, params = {}, who = person) => (await copilot.mcp({ jsonrpc: "2.0", id: 1, method, params }, who)).body;
const toolNames = async (who = person) => (await rpc("tools/list", {}, who)).result.tools.map((t) => t.name);

test("MCP: each edition's tools and instructions, and QNBN's have nothing of the hotel's", async () => {
  await inEdition("telecom", async () => {
    const tools = (await rpc("tools/list")).result.tools;
    const names = tools.map((t) => t.name);
    for (const n of HOTEL_ONLY) assert.ok(!names.includes(n), `QNBN's MCP server has no ${n}`);
    for (const n of [...BOTH, "network_status", "check_feasibility", "twin_what_if"]) assert.ok(names.includes(n), `QNBN's MCP server has ${n}`);
    for (const t of tools) assert.doesNotMatch(`${t.title} ${t.description}`, HOTEL_WORDS, `${t.name} is in QNBN's words`);
    const init = (await rpc("initialize", { protocolVersion: "2025-06-18", clientInfo: { name: "hub-test" } })).result;
    assert.match(init.instructions, /QNBN/);
    assert.doesNotMatch(init.instructions, HOTEL_WORDS);
  });
  await inEdition("hospitality", async () => {
    const names = await toolNames();
    for (const n of [...HOTEL_ONLY, ...BOTH]) assert.ok(names.includes(n), `the hotel's MCP server has ${n}`);
    assert.ok(!names.includes("network_status") && !names.includes("check_feasibility"));
  });
});

test("MCP: a read-only caller sees no tool that acts; run_process and confirm_plan refuse what they cannot do", async () => {
  await inEdition("telecom", async () => {
    const reader = { ...person, id: "hub-reader", scope: "read" };
    const read = await toolNames(reader);
    assert.ok(read.includes("ask") && read.includes("list_processes"));
    for (const n of ["request_work", "confirm_plan", "run_process"]) assert.ok(!read.includes(n), `a read-only key does not see ${n}`);

    const call = async (name, args) => (await rpc("tools/call", { name, arguments: args })).result;
    const missing = await call("run_process", { process: "zzqx-none" });
    assert.equal(missing.isError, true);
    assert.match(missing.content[0].text, /No process/);
    const thread = await call("confirm_plan", { thread: "not-a-thread", version: 1 });
    assert.equal(thread.isError, true);
    assert.match(thread.content[0].text, /TH-/);
    const listed = await call("list_processes", {});
    assert.equal(listed.isError, false);
    assert.ok(Array.isArray(listed.structuredContent.processes));

    // Without Start missions, a person may read but not run.
    const viewer = { ...person, id: "hub-viewer", identity: { ...person.identity, id: "hub-viewer", permissions: ["view.operations"] } };
    const refused = (await rpc("tools/call", { name: "run_process", arguments: { process: "zzqx-none" } }, viewer)).result;
    assert.equal(refused.isError, true);
    assert.match(refused.content[0].text, /missing missions\.start/);
  });
});

test("A2A: the agent card speaks each edition's language", async () => {
  await inEdition("telecom", () => {
    const card = copilot.agentCard();
    assert.match(card.description, /service desk/);
    assert.match(card.description, /\/tmf-api/);
    // The organisation's name is the installed edition's branding (the default configuration here is the hotel's).
    assert.doesNotMatch(card.description.replaceAll(config.hotel.name, "the organisation"), HOTEL_WORDS);
    for (const s of card.skills) for (const e of s.examples) assert.doesNotMatch(e, HOTEL_WORDS, `${s.name}: ${e}`);
    assert.match(card.securitySchemes.connectorKey.description, /Integration Hub/);
  });
  await inEdition("hospitality", () => {
    assert.match(copilot.agentCard().description, /rate/);
  });
});

test("Webhooks: QNBN's connectors are its own, and the ServiceNow sample names a circuit QNBN runs", async () => {
  await inEdition("telecom", () => {
    const v = signalHub.view();
    assert.deepEqual(
      v.connectors.map((c) => c.key),
      ["nms", "itsm", "words"],
    );
    const itsm = v.connectors.find((c) => c.key === "itsm");
    assert.ok(itsm.sample.service && qnbn.service(itsm.sample.service), "the incident is on a real circuit");
    for (const c of v.connectors) assert.doesNotMatch(`${c.name} ${c.signal} ${c.outcome}`, HOTEL_WORDS, `${c.key} is in QNBN's words`);
  });
  await inEdition("hospitality", () => {
    const keys = signalHub.view().connectors.map((c) => c.key);
    assert.ok(keys.includes("fieldservice") && keys.includes("pms") && !keys.includes("nms"));
  });
});

test("Integration Hub: the doors, their parties and figures, and the shared controls, per edition", async () => {
  await inEdition("telecom", () => {
    const h = integrationHub();
    assert.deepEqual(
      h.doors.map((d) => d.id),
      ["mcp", "a2a", "tmf", "webhooks"],
    );
    for (const d of h.doors) {
      assert.ok(d.endpoint, `${d.id} has an endpoint`);
      assert.ok(d.can.length > 0 && d.parties.length > 0, `${d.id} says who comes in and what they can do`);
      assert.equal(d.figures.length, 3);
      assert.ok(["live", "open"].includes(d.state));
    }
    assert.ok(h.doors.find((d) => d.id === "mcp").can.some((c) => c.name === "request_work" && c.act), "Copilot can ask for work");
    assert.ok(
      h.doors.find((d) => d.id === "a2a").parties.some((p) => p.kind === "partner" && p.hosted),
      "the demo partner agents are labelled as hosted here",
    );
    assert.ok(h.doors.find((d) => d.id === "tmf").can.some((c) => /TMF621/.test(c.title)));
    assert.ok(h.governance.some((g) => g.id === "signed"));
    assert.match(h.samples.a2a, /Ooredoo/);
    const circuit = h.samples.a2a.match(/circuit (\S+)/)?.[1];
    assert.ok(circuit && qnbn.service(circuit)?.client === "ACC-OOREDOO", "the partner agent's sample names one of Ooredoo's own circuits");
    // value-proposition.js reads these.
    assert.equal(typeof h.standards.mcp.tools, "number");
    assert.equal(typeof h.standards.a2a.partners, "number");
    assert.equal(typeof h.totals.callsToday, "number");
    assert.ok(h.records.some((r) => r.id === "d365"));
  });
  await inEdition("hospitality", () => {
    const h = integrationHub();
    assert.deepEqual(
      h.doors.map((d) => d.id),
      ["mcp", "a2a", "webhooks"],
    );
    assert.ok(!h.governance.some((g) => g.id === "signed"));
    assert.equal(h.tmf.enabled, false);
    assert.doesNotMatch(h.samples.a2a, /Ooredoo/);
  });
});

test("A2A desk: a partner's agent is identified by its organisation, and stays off the client's contact list", async () => {
  await inEdition("telecom", async () => {
    const serviceDesk = await import("../server/service-desk.js");
    let bound = null;
    const ctx = {
      guestId: null,
      channel: "a2a",
      caller: "a2a:key:ctx",
      bindGuest: async (id) => {
        bound = id;
      },
    };
    const r = await serviceDesk.identifyTool(ctx, { organisation: "Ooredoo" });
    assert.equal(r.output.found, true);
    assert.equal(r.output.name, "Ooredoo's AI agent");
    assert.equal(r.output.registered, false, "an agent is not a registered contact: nothing on the account");
    assert.ok(bound?.startsWith("rep:x-"));
    // On any other channel a person's name is still needed.
    const chat = await serviceDesk.identifyTool({ ...ctx, channel: "whatsapp" }, { organisation: "Ooredoo" });
    assert.equal(chat.output.found, false);
  });
});

test("Webhooks: a connector with its own action keeps what it did (a ServiceNow incident opens a ticket on the circuit)", async () => {
  await inEdition("telecom", async () => {
    const itsm = signalHub.view().connectors.find((c) => c.key === "itsm");
    const rec = await signalHub.ingest("itsm", itsm.sample, { identity: person.identity, test: true });
    assert.equal(rec.kind, "ticket");
    assert.equal(rec.status, "acted", rec.summary);
    assert.match(rec.record ?? "", /^TT-/);
    assert.equal(qnbn.ticket(rec.record)?.service, itsm.sample.service, "the ticket is on the incident's circuit");
  });
});
