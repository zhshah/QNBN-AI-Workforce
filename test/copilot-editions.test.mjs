// Microsoft 365 Copilot and the console's industry editions: the agent package is the same in every edition and declares
// every edition's tools, so it keeps working after the console switches; workforce_status says what runs now and reads
// any other edition's figures without switching; one edition's own tools answer from their own systems whichever edition
// runs, and change nothing outside it. Nothing here reaches Azure: the AI paths (ask, request_work, ask_agent) are not run.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

for (const [key, value] of Object.entries({ ACS_ENDPOINT: "https://acs.example.invalid", VOICELIVE_ENDPOINT: "https://ai.example.invalid", EMBEDDING_ENDPOINT: "https://ai.example.invalid", SEARCH_ENDPOINT: "https://search.example.invalid", CHAT_DEPLOYMENT: "" })) process.env[key] ??= value;
delete process.env.D365_READ_URL;
process.env.COPILOT_FILE = path.join(os.tmpdir(), `copilot-editions-test-${process.pid}.json`);
process.env.QNBN_FILE = path.join(os.tmpdir(), `qnbn-editions-test-${process.pid}.json`);
process.on("exit", () => {
  for (const f of [process.env.COPILOT_FILE, process.env.QNBN_FILE]) fs.rmSync(f, { force: true });
});

const { industry } = await import("../server/industry.js");
const { access } = await import("../server/access.js");
const { copilot, editionNamed } = await import("../server/copilot.js");
const { ROOM_TYPE_NAMES } = await import("../server/rates.js");

access.check = (identity, permission) => (permission === null || identity.permissions?.includes(permission) ? { ok: true } : { ok: false, reason: "missing", message: `missing ${permission}` });
const person = { kind: "person", id: "editions-test", client: "m365", scope: "act", identity: { kind: "person", id: "editions-test", name: "Editions Tester", upn: "editions.tester@example.invalid", permissions: ["view.operations", "missions.start"] } };
const rpc = async (method, params = {}) => (await copilot.mcp({ jsonrpc: "2.0", id: 1, method, params }, person)).body;
const call = async (name, args = {}) => (await rpc("tools/call", { name, arguments: args })).result;
const text = (r) => r.content[0].text;

async function inEdition(edition, fn) {
  industry.active = () => industry.pack(edition);
  try {
    return await fn();
  } finally {
    delete industry.active;
  }
}

test("a package from another edition keeps working: every edition's tool is answered, from its own systems", async () => {
  await inEdition("telecom", async () => {
    // The hotel's read tools still read the hotel, and say so.
    const rates = await call("room_rates", {});
    assert.equal(rates.isError, false, text(rates));
    assert.match(text(rates), /Hospitality edition\), read from its own systems \(the console runs the Telecommunications edition now/);
    // A change for the hotel waits for its edition.
    const change = await call("change_room_rate", { room_type: ROOM_TYPE_NAMES[0], new_rate: 2000 });
    assert.equal(change.isError, true);
    assert.match(text(change), /only while that edition runs/);
    // ask_agent is answered in QNBN's edition too (here refused for a name nobody has, before any AI runs).
    const agent = await call("ask_agent", { agent: "zzqx-nobody", message: "hello" });
    assert.match(text(agent), /Which agent\?/);
    // An old package's status tool gives what runs now first, then the hotel's own figures.
    const status = await call("hotel_status", {});
    assert.equal(status.isError, false, text(status));
    assert.match(text(status), /^Running now: the Telecommunications edition/);
    assert.match(text(status), /rooms sold/);
    assert.equal(status.structuredContent.edition.id, "telecom");
  });
  await inEdition("hospitality", async () => {
    const network = await call("network_status", {});
    assert.equal(network.isError, false, text(network));
    assert.match(text(network), /Telecommunications edition\), read from its own systems/);
  });
  // A tool no edition has is refused, and the Integration Hub shows the call.
  const unknown = await rpc("tools/call", { name: "zzqx_tool", arguments: {} });
  assert.equal(unknown.error.code, -32602);
  assert.match(copilot.view().calls[0].summary, /Unknown tool: zzqx_tool/);
});

test("workforce_status: what runs now, and any edition's figures without switching", async () => {
  await inEdition("telecom", async () => {
    const now = await call("workforce_status", {});
    assert.equal(now.isError, false, text(now));
    assert.match(text(now), /^Running now: the Telecommunications edition, for Qatar National Broadband Network/);
    assert.equal(now.structuredContent.edition.running, true);
    assert.ok(now.structuredContent.figures.fibreServices > 0);
    assert.ok(now.structuredContent.editions.some((e) => e.id === "banking" && !e.running));

    const bank = await call("workforce_status", { industry: "the bank" });
    assert.equal(bank.isError, false, text(bank));
    assert.deepEqual([bank.structuredContent.edition.id, bank.structuredContent.edition.running], ["banking", false]);
    assert.ok(bank.structuredContent.figures.headline.length >= 1);
    assert.match(text(bank), /Banking edition, read from its own systems; the console runs the Telecommunications edition now/);
    assert.ok(bank.structuredContent.agents.some((a) => a.title === "Virtual Banker"), "the bank's own agents");

    const hotel = await call("workforce_status", { industry: "hotel" });
    assert.equal(hotel.structuredContent.edition.id, "hospitality");
    assert.equal(hotel.structuredContent.figures.ratesTonight.length, ROOM_TYPE_NAMES.length);

    const none = await call("workforce_status", { industry: "zzqx" });
    assert.equal(none.isError, true);
    assert.match(text(none), /Telecommunications/);
  });
  const named = (words) => editionNamed(words)?.id ?? null;
  assert.equal(named("oil and gas"), "oilgas");
  assert.equal(named("QNBN"), "telecom");
  assert.equal(named("Energy (Electricity)"), "energy");
  assert.equal(named("Aviation - Airlines"), "aviation");
  assert.equal(named("Manufacturing & Petrochemicals"), "manufacturing");
  assert.equal(named("Construction & Infrastructure"), "construction");
  assert.equal(named("Al Thuraya Media Network"), "media");
  assert.equal(named(""), null);
});

test("tools/list keeps each edition's own tools, with what runs now first; the instructions name the live edition", async () => {
  await inEdition("telecom", async () => {
    const names = (await rpc("tools/list")).result.tools.map((t) => t.name);
    assert.equal(names[0], "workforce_status");
    assert.ok(!names.includes("room_rates"), "QNBN's list stays QNBN's own");
    const init = (await rpc("initialize", { protocolVersion: "2025-06-18", clientInfo: { name: "editions-test" } })).result;
    assert.match(init.instructions, /^Running now: the Telecommunications edition/);
    assert.match(init.instructions, /workforce_status/);
  });
  await inEdition("banking", async () => {
    const init = (await rpc("initialize", { protocolVersion: "2025-06-18", clientInfo: { name: "editions-test" } })).result;
    assert.match(init.instructions, /^Running now: the Banking edition/);
    assert.doesNotMatch(init.instructions, /hotel_status/);
  });
});

test("the Copilot package is the same in every edition, names none and declares every edition's tools", async () => {
  const bank = await inEdition("banking", () => copilot.agentPackage({ ref: "abcdefgh12345678" }));
  const qnbn = await inEdition("telecom", () => copilot.agentPackage({ ref: "abcdefgh12345678" }));
  for (const p of [bank, qnbn]) {
    assert.equal(p.files.agent.name, "AI Workforce");
    assert.match(p.fileName, /^ai-workforce-copilot-agent-1\.0\.\d+\.zip$/);
    assert.doesNotMatch(JSON.stringify([p.files.agent, p.files.manifest]), /Al Thuraya Private Bank|Qatar National Broadband Network|Virtual Banker/, "no edition's organisation or agents");
    const names = p.files.plugin.functions.map((f) => f.name);
    for (const n of ["workforce_status", "network_status", "room_rates", "hotel_status", "ask_agent", "ask", "request_work", "confirm_plan"]) assert.ok(names.includes(n), `declares ${n}`);
    assert.deepEqual(p.files.plugin.runtimes[0].run_for_functions, names);
    assert.doesNotMatch(p.files.plugin.functions.find((f) => f.name === "ask_agent").description, /Agents: /, "no roster");
    assert.match(p.files.plugin.functions.find((f) => f.name === "room_rates").description, /^Hospitality edition/);
    assert.equal(p.files.plugin.runtimes[0].spec.mcp_tool_description.tools.find((t) => t.name === "ask_agent").inputSchema.properties.agent.enum, undefined, "agents by name, whichever edition");
  }
  assert.equal(bank.files.agent.instructions, qnbn.files.agent.instructions);
  assert.deepEqual(bank.files.plugin.functions.map((f) => f.name).sort(), qnbn.files.plugin.functions.map((f) => f.name).sort());
  assert.equal(bank.files.manifest.id, qnbn.files.manifest.id, "an update of the same app");
  assert.equal(bank.version, qnbn.version, "switching the edition changes nothing in the package");
});
