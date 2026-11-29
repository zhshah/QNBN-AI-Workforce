// Microsoft Entra Agent ID (server/agent-identity.js): an agent registered in Microsoft Agent 365 acts only while the
// organisation's Microsoft Entra issues its agent identity a token. IT disabling it (or blocking it with Conditional
// Access, or deleting it) blocks the agent everywhere: its permissions, plans, its tools and its own words; enabling it
// brings it back. A check that fails for another reason never blocks an agent. Entra is a fake here: nothing leaves.
import { test } from "node:test";
import assert from "node:assert/strict";

for (const [key, value] of Object.entries({ ACS_ENDPOINT: "https://acs.example.invalid", VOICELIVE_ENDPOINT: "https://ai.example.invalid", EMBEDDING_ENDPOINT: "https://ai.example.invalid", SEARCH_ENDPOINT: "https://search.example.invalid", CHAT_DEPLOYMENT: "" })) process.env[key] ??= value;

const { agentIdentity, classify, registryName, settingsFrom } = await import("../server/agent-identity.js");
const { agentAccess } = await import("../server/agent-access.js");
const { access } = await import("../server/access.js");
const { cleanPlan, evaluate } = await import("../server/orchestrator.js");
const { agentChat, runAgentTool } = await import("../server/agent-chat.js");
const { AGENTS } = await import("../server/personas.js");
const { config } = await import("../server/config.js");

access.effective = (identity) => ({ roles: [], permissions: new Set(identity.permissions ?? []), all: false, approvalLimit: null });
access.check = (identity, permission) => (permission === null || identity.permissions?.includes(permission) ? { ok: true } : { ok: false, reason: "missing", message: `missing ${permission}` });
const me = { kind: "signed-in", id: "test-entra", name: "Test Person", upn: "test@example.invalid", user: null, permissions: ["missions.start", "calls.place", "messages.send", "missions.approve", "view.operations"] };

const TENANT = "bbbbbbbb-cccc-4ddd-8eee-ffffffffffff";
// Registered under the running edition's registry names ("AlThuraya-Karim" here, "QNBN-Karim" in QNBN's edition).
const KARIM = { key: "transport", name: registryName(config.hotel.product, AGENTS.transport.name), blueprint: "31313131-3232-4333-8434-353535353535", identity: "41414141-4242-4343-8444-454545454545" };
const LAYLA = { key: "concierge", name: registryName(config.hotel.product, AGENTS.concierge.name), blueprint: "51515151-5252-4353-8454-555555555555", identity: "61616161-6262-4363-8464-656565656565" };
const settings = (agents = [KARIM, LAYLA], secrets = { [KARIM.blueprint]: "s-karim", [LAYLA.blueprint]: "s-layla" }) => ({ tenantId: TENANT, agents: { agents }, secrets });

/** A fake token endpoint: `refuse(form)` returns Entra's error body for a request it refuses, else a token is issued. */
function fakeEntra(refuse = () => null) {
  const calls = [];
  const fetch = async (url, options) => {
    const form = Object.fromEntries(new URLSearchParams(options.body));
    calls.push({ url, form });
    const error = refuse(form);
    return { ok: !error, status: error ? 400 : 200, json: async () => error ?? { token_type: "Bearer", access_token: `token-for-${form.client_id}` } };
  };
  return { fetch, calls };
}
const disabled = (appId, name) => ({ error: "unauthorized_client", error_codes: [7000112], error_description: `AADSTS7000112: Application '${appId}'(${name}) is disabled. Trace ID: x` });

test("Entra Agent ID: Entra's refusals are read as IT blocking the agent, or as a fault of the check that never blocks it", () => {
  assert.deepEqual(classify(400, disabled(KARIM.identity, "QNBN-Karim Identity"), KARIM, "blueprint"), { state: "blocked", why: "disabled", target: "identity" });
  assert.deepEqual(classify(400, disabled(KARIM.blueprint, "QNBN-Karim Blueprint"), KARIM, "blueprint"), { state: "blocked", why: "disabled", target: "blueprint" });
  assert.equal(classify(400, { error_codes: [53003], error_description: "AADSTS53003: Access has been blocked by Conditional Access policies." }, KARIM, "identity").why, "conditional access");
  assert.equal(classify(400, { error_codes: [700016], error_description: `AADSTS700016: Application with identifier '${KARIM.identity}' was not found in the directory` }, KARIM, "identity").why, "deleted");
  const secret = classify(401, { error_codes: [7000215], error_description: "AADSTS7000215: Invalid client secret provided. The app is disabled? no" }, KARIM, "blueprint");
  assert.equal(secret.state, "unknown", "a wrong secret is the check's fault, whatever the text says");
  assert.equal(classify(503, {}, KARIM, "blueprint").state, "unknown");
  const s = settingsFrom({ tenantId: TENANT.toUpperCase(), agents: { agents: [KARIM, { key: "x", name: "Bad", blueprint: "nope", identity: "nope" }] }, secrets: { [KARIM.blueprint.toUpperCase()]: "s" } });
  assert.equal(s.tenant, TENANT);
  assert.deepEqual(s.agents.map((a) => a.key), ["transport"], "an entry without GUIDs is left out");
  assert.equal(s.secrets.get(KARIM.blueprint), "s");
});

test("Entra Agent ID: IT disables Karim's identity and Karim is blocked everywhere; enabled again, Karim is back", async () => {
  const events = [];
  const onChange = (e) => events.push(e);
  agentIdentity.on("change", onChange);
  let karimOff = true;
  const entra = fakeEntra((form) => (karimOff && (form.fmi_path === KARIM.identity || form.client_id === KARIM.identity) ? disabled(KARIM.identity, "QNBN-Karim Identity") : null));
  agentIdentity.configure(settings());
  agentIdentity.useFetch(entra.fetch);
  try {
    const view = await agentIdentity.check({ force: true });
    assert.deepEqual(view.counts, { registered: 2, active: 1, blocked: 1, unknown: 0 });
    // Each check is the documented exchange: the blueprint asks for the agent identity, then the identity for its token.
    const layla = entra.calls.filter((c) => c.form.client_id === LAYLA.blueprint || c.form.client_id === LAYLA.identity);
    assert.deepEqual(layla.map((c) => c.form.grant_type), ["client_credentials", "client_credentials"]);
    assert.equal(layla[0].form.fmi_path, LAYLA.identity);
    assert.equal(layla[0].form.scope, "api://AzureADTokenExchange/.default");
    assert.equal(layla[1].form.client_assertion, `token-for-${LAYLA.blueprint}`);
    assert.ok(entra.calls.every((c) => c.url === `https://login.microsoftonline.com/${TENANT}/oauth2/v2.0/token`));

    const held = agentIdentity.blocked("transport");
    assert.match(held.reason, new RegExp(`^blocked by IT in Microsoft Entra Agent ID \\(${KARIM.name} Identity is disabled in Microsoft Entra\\)`));
    assert.equal(agentIdentity.blocked("concierge"), null);
    assert.equal(agentIdentity.status("transport").state, "blocked");
    assert.equal(agentIdentity.status("hr").state, "unregistered");

    // Every operation Karim would do is denied; Layla is untouched.
    const call = agentAccess.decide("transport", "call.outbound");
    assert.equal(call.mode, "deny");
    assert.equal(call.identity, true);
    assert.notEqual(agentAccess.decide("concierge", "call.outbound").identity, true);
    // A plan step for Karim is blocked, even one that needs no permission (a task).
    const p = cleanPlan({ title: "Car for the airport", summary: "A test", lead_agent: "transport", steps: [{ type: "task", agent: "transport", title: "Book the car" }] });
    const v = evaluate(p, me);
    assert.equal(v.steps[0].verdict.status, "blocked");
    assert.match(v.steps[0].verdict.reasons.join(" "), new RegExp(`${AGENTS.transport.name} may not: blocked by IT`));
    // Karim's tools (Copilot's ask_agent) and Karim in a chat say so, without asking the model.
    const tool = await runAgentTool("rooms_available", {}, { agent: "transport", identity: me, channel: "Test" });
    assert.equal(tool.output.notPermitted, true);
    assert.match(tool.output.error, new RegExp(`blocked by IT in Microsoft Entra Agent ID \\(${KARIM.name} Identity is disabled`));
    const chat = await agentChat.handle({ key: "entra-test", text: `${AGENTS.transport.name.split(" ")[0]}, can you book a car to the airport?`, identity: me });
    assert.equal(chat.agent, "transport");
    assert.match(chat.text, /your IT has blocked me in Microsoft Entra Agent ID/);

    // IT enables the identity again: the next check lets Karim act.
    karimOff = false;
    await agentIdentity.check({ force: true });
    assert.equal(agentIdentity.blocked("transport"), null);
    assert.notEqual(agentAccess.decide("transport", "call.outbound").identity, true);
    assert.deepEqual(
      events.filter((e) => e.key === "transport").map((e) => [e.from, e.to]),
      [
        [null, "blocked"],
        ["blocked", "active"],
      ],
    );
    // The change says what IT did (it goes to the audit log and the console log).
    assert.equal(events.find((e) => e.key === "transport" && e.to === "blocked").detail, `${KARIM.name} Identity is disabled in Microsoft Entra`);
  } finally {
    agentIdentity.off("change", onChange);
  }
});

test("Entra Agent ID: only while the agent carries the registry name it was registered with, and never blocked by a failed check", async () => {
  // Registered as QNBN's Karim while another edition runs: nothing is asked, nothing is blocked, Karim shows unregistered.
  const entra = fakeEntra(() => disabled(KARIM.identity, "QNBN-Karim Identity"));
  agentIdentity.configure(settings([{ ...KARIM, name: "QNBN-Karim" }]));
  agentIdentity.useFetch(entra.fetch);
  assert.equal(agentIdentity.enabled, true);
  assert.equal(agentIdentity.applies, false);
  await agentIdentity.check({ force: true });
  assert.equal(entra.calls.length, 0);
  assert.equal(agentIdentity.blocked("transport"), null);
  assert.equal(agentIdentity.status("transport").state, "unregistered");
  assert.equal(agentIdentity.view().registered, 1);

  // Entra out of reach, or a missing secret: unknown, shown, and the agent keeps working.
  agentIdentity.configure(settings([KARIM, LAYLA], { [LAYLA.blueprint]: "s-layla" }));
  agentIdentity.useFetch(async () => {
    throw new Error("getaddrinfo ENOTFOUND login.microsoftonline.com");
  });
  await agentIdentity.check({ force: true });
  assert.equal(agentIdentity.status("concierge").state, "unknown");
  assert.match(agentIdentity.status("concierge").detail, /could not be reached/);
  assert.equal(agentIdentity.status("transport").state, "unknown");
  assert.match(agentIdentity.status("transport").detail, new RegExp(`No client secret for ${KARIM.name} Blueprint`));
  assert.equal(agentIdentity.blocked("transport"), null);
  assert.notEqual(agentAccess.decide("transport", "call.outbound").identity, true);

  // Not configured (the default): off, nothing blocked.
  agentIdentity.configure({});
  assert.equal(agentIdentity.enabled, false);
  assert.equal(agentIdentity.view().agents.length, 0);
});
