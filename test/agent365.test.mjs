// Microsoft Agent 365: the MCP server's registration (scripts/agent365-mcp.mjs) declares each edition's tools exactly as
// the server lists them (Agent 365 calls only the tools it declared, by name) and keeps to Agent 365's rules for the
// server's name and description. Nothing here reaches Azure.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

for (const [key, value] of Object.entries({ ACS_ENDPOINT: "https://acs.example.invalid", VOICELIVE_ENDPOINT: "https://ai.example.invalid", EMBEDDING_ENDPOINT: "https://ai.example.invalid", SEARCH_ENDPOINT: "https://search.example.invalid", CHAT_DEPLOYMENT: "" })) process.env[key] ??= value;
delete process.env.D365_READ_URL;
process.env.COPILOT_FILE = path.join(os.tmpdir(), `copilot-a365-test-${process.pid}.json`);
process.on("exit", () => fs.rmSync(process.env.COPILOT_FILE, { force: true }));

const { industry } = await import("../server/industry.js");
const { copilot, registryName } = await import("../server/copilot.js");
const { clipText, DESCRIPTION_MAX, editionTools, registration, TOOL_DESCRIPTION_MAX } = await import("../scripts/agent365-mcp.mjs");

const person = { kind: "person", id: "a365-test", client: "agent365", scope: "act", identity: { kind: "person", id: "a365-test", name: "Agent 365 Tester" } };

/** What tools/list gives someone who may act, with `edition` running. */
async function listed(edition) {
  industry.active = () => industry.pack(edition);
  try {
    return (await copilot.mcp({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }, person)).body.result.tools;
  } finally {
    delete industry.active;
  }
}

test("Agent 365: the registration declares each edition's tools exactly as tools/list gives them", async () => {
  for (const [edition, telecom] of [["telecom", true], ["hospitality", false], ["banking", false]]) {
    const declared = await editionTools(telecom);
    const live = await listed(edition);
    assert.deepEqual(declared.map((t) => t.name), live.map((t) => t.name), `${edition}: the same tools`);
    for (const t of declared) {
      assert.ok(t.description.length >= 20 && t.description.length <= TOOL_DESCRIPTION_MAX, `${edition} ${t.name}: a description of 20 to ${TOOL_DESCRIPTION_MAX} characters`);
      assert.equal(t.description, clipText(live.find((x) => x.name === t.name).description.replace(/\s*Agents: .*$/s, ""), TOOL_DESCRIPTION_MAX), `${edition} ${t.name}: the server's own description`);
    }
  }
  const askAgent = (await editionTools(false)).find((t) => t.name === "ask_agent");
  assert.doesNotMatch(askAgent.description, /Agents: /, "ask_agent leaves out the running edition's roster");
  assert.match(askAgent.description, /remembered for two hours\.$/);
});

test("Agent 365: the server's name and description keep to Agent 365's rules", () => {
  const tools = [{ name: "ask", description: "Ask anything, answered from the systems with their sources." }];
  const scope = "api://auth-x/dddddddd-eeee-4fff-8aaa-bbbbbbbbbbbb/access_as_user";
  for (const product of ["QNBN AI Workforce", "Al Thuraya Bank AI Workforce", "Al Thuraya Oil & Gas Downstream Petrochemicals AI Workforce"]) {
    const r = registration({ product, organisation: "Org", url: "https://app.example/mcp?client=agent365", scope, tools });
    assert.match(r.serverName, /^ext_[A-Za-z0-9]{1,16}$/, `${product}: "ext_" then letters and digits, at most 20 characters`);
    assert.ok(r.description.length <= DESCRIPTION_MAX, `${product}: a description of at most ${DESCRIPTION_MAX} characters`);
    assert.deepEqual({ authType: r.authType, remoteScopes: r.remoteScopes, tools: r.tools, serverUrl: r.serverUrl }, { authType: "EntraOAuth", remoteScopes: scope, tools, serverUrl: "https://app.example/mcp?client=agent365" });
  }
  assert.equal(registration({ product: "QNBN AI Workforce", organisation: "QNBN", url: "u", scope, tools }).serverName, "ext_QNBNAIWorkforce");
  assert.equal(clipText("First sentence here. Second sentence is longer.", 30), "First sentence here.");
  assert.equal(clipText("One two three four five six", 13), "One two three");
});

test("Agent 365: each agent's name in the registry is the one scripts/agent365-register.ps1 registers", () => {
  assert.equal(registryName("QNBN AI Workforce", "Layla"), "QNBN-Layla");
  assert.equal(registryName("Al Thuraya Bank AI Workforce", "Noor"), "AlThurayaBank-Noor");
  assert.equal(registryName("al thuraya ai workforce", "Layla Al-Mansoori"), "AlThuraya-LaylaAlMansoori");
  assert.equal(registryName("AI Workforce", ""), "Workforce-Agent");
});

test("Agent 365 page: with people's Entra sign-in, the MCP server registers with EntraOAuth for the app's Application ID URI", async () => {
  const { agent365Commands } = await import("../src/components/copilot/copilot-shared.js");
  const client = "dddddddd-eeee-4fff-8aaa-bbbbbbbbbbbb";
  const view = {
    product: "QNBN AI Workforce",
    organisation: "Qatar National Broadband Network",
    endpoints: { mcp: "https://app.example/mcp" },
    tools: [{ name: "network_status" }, { name: "ask" }],
    agents: [{ identity: "QNBN-Layla" }],
    // As in production: no COPILOT_ENTRA_SCOPE, the Application ID URI in COPILOT_ENTRA_AUDIENCES.
    entra: { on: true, clientId: client, scope: null, audiences: [client, `api://${client}`, `api://auth-cccccccc-dddd-4eee-8fff-aaaaaaaaaaaa/${client}`] },
  };
  const cmd = agent365Commands(view);
  assert.equal(cmd.entra, true);
  assert.equal(cmd.setup, "a365 setup all --agent-name QNBN-Layla");
  assert.match(cmd.register, new RegExp(`--server-url https://app\\.example/mcp\\?client=agent365 --auth-type EntraOAuth --remote-scopes api://auth-cccccccc-dddd-4eee-8fff-aaaaaaaaaaaa/${client}/access_as_user$`));
  assert.match(cmd.register, /--server-name ext_QNBNAIWorkforce .*--tools network_status,ask /);
  assert.equal(cmd.script, `pwsh scripts/agent365-register.ps1 -TenantId <tenant-id> -AppUrl https://app.example -McpScope api://auth-cccccccc-dddd-4eee-8fff-aaaaaaaaaaaa/${client}/access_as_user`);
  assert.match(agent365Commands({ ...view, entra: { ...view.entra, tenant: "home-tenant" } }).script, / -TenantId home-tenant /);
  assert.match(agent365Commands({ ...view, agent365: { tenant: "agents-tenant" }, entra: { ...view.entra, tenant: "home-tenant" } }).script, / -TenantId agents-tenant /);
  const keyed = agent365Commands({ ...view, entra: { on: false, audiences: [] } });
  assert.equal(keyed.entra, false);
  assert.match(keyed.register, /--auth-type APIKey --api-key-location Header --api-key-name X-API-Key$/);
  assert.match(keyed.script, / -AppUrl https:\/\/app\.example -SkipMcp$/);
});
