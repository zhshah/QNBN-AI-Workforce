// Connections (server/connections.js): the organisation's other systems' APIs, set up in Admin › Connections. A call
// stays on the connection's own host and under its address, follows no redirect, never reaches this machine, link-local
// or metadata addresses (nor private ones unless the connection allows them), uses only its methods and paths, signs in
// from the deployment's environment variables and reads at most 200 KB. The calls go to a local HTTP server; names are
// resolved by a stub; nothing reaches Azure or the internet, and every file is temporary.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";

for (const [key, value] of Object.entries({ ACS_ENDPOINT: "https://acs.example.invalid", VOICELIVE_ENDPOINT: "https://ai.example.invalid", EMBEDDING_ENDPOINT: "https://ai.example.invalid", SEARCH_ENDPOINT: "https://search.example.invalid", CHAT_DEPLOYMENT: "" })) process.env[key] ??= value;
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "connections-"));
const file = (name) => path.join(scratch, `${name}.json`);
Object.assign(process.env, { SETTINGS_FILE: file("settings"), PLATFORM_EVENTS_FILE: file("events"), PLATFORM_ACTIONS_FILE: file("actions"), AGENT_ACCESS_FILE: file("agent-access"), ACCESS_FILE: file("access"), GUARDRAILS_FILE: file("guardrails"), DIRECTORY_FILE: file("directory"), DIRECTORY_SNAPSHOT_FILE: file("snapshot"), INDUSTRY_FILE: file("industry"), PLATFORM_FILE: file("platform"), INTEGRATIONS_FILE: file("integrations") });
process.on("exit", () => fs.rmSync(scratch, { recursive: true, force: true }));

const { settings } = await import("../server/settings.js");
const { addressVerdict, callConnection, connectionProblems, connectionsForTests, connectionsView, MAX_RESPONSE_BYTES, testConnection, variablesPresent } = await import("../server/connections.js");
await import("../server/actions/connections.js");
const { runAction, actionsReady } = await import("../server/platform-actions.js");
const { agentAccess } = await import("../server/agent-access.js");
const { readRuleFor, ruleFor } = await import("../server/access.js");
await import("../server/routes/connections.js");
await actionsReady;

// The local system: echoes what it was sent, answers a redirect and a large body.
const seen = [];
const server = http.createServer((req, res) => {
  let body = "";
  req.on("data", (c) => (body += c));
  req.on("end", () => {
    seen.push({ method: req.method, url: req.url, headers: req.headers, body });
    if (req.url.startsWith("/api/redirect")) return res.writeHead(302, { Location: "http://169.254.169.254/latest/meta-data" }).end();
    if (req.url.startsWith("/api/large")) return res.writeHead(200, { "Content-Type": "text/plain" }).end("x".repeat(300 * 1024));
    if (req.url.startsWith("/api/missing")) return res.writeHead(404, { "Content-Type": "application/json" }).end(JSON.stringify({ error: "No such ticket" }));
    if (req.url.startsWith("/api/forbidden")) return res.writeHead(403, { "Content-Type": "text/plain" }).end("Forbidden");
    res.writeHead(200, { "Content-Type": "application/json", "X-Request-Id": "req-1", "Set-Cookie": "session=secret" }).end(JSON.stringify({ method: req.method, url: req.url, auth: req.headers.authorization ?? null, key: req.headers["x-api-key"] ?? null, tenant: req.headers["x-tenant"] ?? null, body }));
  });
});
let base = "";
before(async () => {
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://localhost:${server.address().port}/api`;
});
after(() => server.close());

const connection = (fields) => ({ ...Object.fromEntries(settings.group("connections").fields[0].fields.map((f) => [f.key, structuredClone(f.default)])), ...fields });
const save = (list) => settings.save("connections", { connections: list });

test("saving: an address on https (http only for localhost), secrets only as CONNECTION_ variables, no secret in a default header", async () => {
  await assert.rejects(save([connection({ id: "billing", name: "Billing", baseUrl: "http://billing.example.com" })]), /must start with https:\/\/ \(http:\/\/ only for localhost\)/);
  await assert.rejects(save([connection({ id: "billing", name: "Billing", baseUrl: "https://billing.example.com", auth: "bearer", secretVar: "ACS_KEY" })]), /CONNECTION_/);
  await assert.rejects(save([connection({ id: "billing", name: "Billing", baseUrl: "https://billing.example.com", headers: ["X-Api-Key: abc"] })]), /looks like a secret/);
  await assert.rejects(save([connection({ id: "billing", name: "Billing", baseUrl: "https://user:pw@billing.example.com" })]), /user name or password/);
  await assert.rejects(save([connection({ id: "billing", name: "Billing", baseUrl: "https://billing.example.com", auth: "client-credentials", tenantId: "contoso.onmicrosoft.com", clientId: "not-a-guid", secretVar: "CONNECTION_BILLING", scope: "api://billing/.default" })]), /client ID is a GUID/);
  assert.deepEqual(connectionProblems(connection({ id: "billing", name: "Billing", baseUrl: "https://billing.example.com/v2", auth: "api-key", headerName: "X-Api-Key", secretVar: "CONNECTION_BILLING_KEY", paths: ["/tickets"] })), []);
});

test("a call: under the connection's address, signed in from the environment, safe headers only, JSON read", async () => {
  process.env.CONNECTION_TICKETS_KEY = "key-123";
  await save([connection({ id: "tickets", name: "Ticketing", baseUrl: base, auth: "api-key", headerName: "X-Api-Key", secretVar: "CONNECTION_TICKETS_KEY", headers: ["X-Tenant: qnbn"], methods: ["GET", "POST"], paths: ["/tickets"] })]);
  const out = await callConnection("tickets", { path: "/tickets/42", query: { status: "open" } });
  assert.deepEqual([out.status, out.ok, out.json.url, out.json.key, out.json.tenant], [200, true, "/api/tickets/42?status=open", "key-123", "qnbn"]);
  assert.equal(seen.at(-1).headers["user-agent"], "AI-Workforce-Connections/1.0", "APIs that refuse a request without a User-Agent get one");
  assert.equal(out.headers["x-request-id"], "req-1");
  assert.equal(out.headers["set-cookie"], undefined, "the answer's cookies are never passed on");
  const posted = await callConnection("tickets", { method: "POST", path: "/tickets", body: { title: "Fibre cut" } });
  assert.equal(JSON.parse(posted.json.body).title, "Fibre cut");
  assert.match(seen.at(-1).headers["content-type"], /application\/json/);
  // The view shows whether the secret is set, never its value.
  const view = connectionsView().connections.find((c) => c.id === "tickets");
  assert.deepEqual(view.secrets, [{ name: "CONNECTION_TICKETS_KEY", present: true, source: "deployment" }]);
  assert.ok(!JSON.stringify(connectionsView()).includes("key-123"));
  delete process.env.CONNECTION_TICKETS_KEY;
  await assert.rejects(callConnection("tickets", { path: "/tickets/1" }), (e) => e.status === 503 && /CONNECTION_TICKETS_KEY/.test(e.message));
});

test("bearer, basic, the app's own identity and an app registration each sign in their way", async () => {
  Object.assign(process.env, { CONNECTION_B_TOKEN: "tok-b", CONNECTION_PASSWORD: "pw", CONNECTION_CLIENT_SECRET: "s3cret" });
  connectionsForTests.useTokens(async (scope) => `mi-${scope}`);
  const asked = [];
  connectionsForTests.useCredentials((tenant, client, secret) => ({ getToken: async (scope) => (asked.push([tenant, client, secret, scope]), { token: "cc-token" }) }));
  await save([
    connection({ id: "bearer", name: "Bearer", baseUrl: base, auth: "bearer", secretVar: "CONNECTION_B_TOKEN" }),
    connection({ id: "basic", name: "Basic", baseUrl: base, auth: "basic", userName: "svc", secretVar: "CONNECTION_PASSWORD" }),
    connection({ id: "mi", name: "Managed", baseUrl: base, auth: "managed-identity", scope: "api://erp/.default" }),
    connection({ id: "cc", name: "Client", baseUrl: base, auth: "client-credentials", tenantId: "contoso.onmicrosoft.com", clientId: "11111111-2222-4333-8444-555555555555", secretVar: "CONNECTION_CLIENT_SECRET", scope: "api://erp/.default" }),
  ]);
  assert.equal((await callConnection("bearer", { path: "/x" })).json.auth, "Bearer tok-b");
  assert.equal((await callConnection("basic", { path: "/x" })).json.auth, `Basic ${Buffer.from("svc:pw").toString("base64")}`);
  assert.equal((await callConnection("mi", { path: "/x" })).json.auth, "Bearer mi-api://erp/.default");
  assert.equal((await callConnection("cc", { path: "/x" })).json.auth, "Bearer cc-token");
  assert.deepEqual(asked[0], ["contoso.onmicrosoft.com", "11111111-2222-4333-8444-555555555555", "s3cret", "api://erp/.default"]);
  connectionsForTests.useTokens(null);
  connectionsForTests.useCredentials(null);
});

test("refused: other hosts, absolute addresses, traversal and encoded tricks, paths outside the allowed ones, methods not allowed", async () => {
  await save([connection({ id: "tickets", name: "Ticketing", baseUrl: base, methods: ["GET"], paths: ["/tickets"] })]);
  const count = seen.length;
  for (const p of ["https://evil.example/tickets", "//evil.example/tickets", "/tickets/../admin", "/tickets/%2e%2e/admin", "/tickets/%2F..%2Fadmin", "/tickets\\..\\admin", "/tickets/a b"]) {
    await assert.rejects(callConnection("tickets", { path: p }), (e) => e.status === 400, p);
  }
  await assert.rejects(callConnection("tickets", { path: "/admin/users" }), (e) => e.status === 403 && /allows only \/tickets/.test(e.message));
  await assert.rejects(callConnection("tickets", { path: "/ticketsx" }), (e) => e.status === 403, "a prefix is a whole path part");
  await assert.rejects(callConnection("tickets", { method: "DELETE", path: "/tickets/1" }), (e) => e.status === 403 && /allows GET only/.test(e.message));
  await assert.rejects(callConnection("tickets", { path: "/tickets/1", headers: { Authorization: "Bearer stolen" } }), (e) => e.status === 403);
  assert.equal(seen.length, count, "nothing reached the system");
});

test("redirects are not followed, the answer is cut at 200 KB, a failure says what the system answered", async () => {
  await save([connection({ id: "api", name: "API", baseUrl: base })]);
  const count = seen.length;
  const moved = await callConnection("api", { path: "/redirect" });
  assert.deepEqual([moved.status, moved.ok, moved.redirected], [302, false, "http://169.254.169.254/latest/meta-data"]);
  assert.equal(seen.length, count + 1, "one request: the redirect was not followed");
  const large = await callConnection("api", { path: "/large" });
  assert.deepEqual([large.bytes, large.clipped], [MAX_RESPONSE_BYTES, true]);
  const missing = await runAction("connection.call", { connection: "api", path: "/missing/7" }, { via: "api" });
  assert.equal(missing.status, "failed");
  assert.match(missing.summary, /HTTP 404 for GET \/api\/missing\/7: \{"error":"No such ticket"\}/);
});

test("addresses: this machine, link-local and metadata always refused; private ones only when the connection allows them", async () => {
  for (const ip of ["127.0.0.1", "127.8.8.8", "::1", "0.0.0.0", "169.254.169.254", "fe80::1", "168.63.129.16", "::ffff:127.0.0.1", "::ffff:7f00:1", "64:ff9b::a9fe:a9fe", "2002:7f00:1::", "224.0.0.1"]) assert.ok(addressVerdict(ip, { privateAllowed: true }), ip);
  for (const ip of ["10.0.0.5", "172.20.1.1", "192.168.1.10", "100.64.0.1", "fd00::5", "::ffff:10.1.2.3"]) {
    assert.ok(addressVerdict(ip), `${ip} refused by default`);
    assert.equal(addressVerdict(ip, { privateAllowed: true }), null, `${ip} allowed for a private connection`);
  }
  assert.equal(addressVerdict("20.50.1.2"), null);
  assert.equal(addressVerdict("2603:1030::5"), null);
  assert.equal(addressVerdict("127.0.0.1", { loopbackAllowed: true }), null, "a localhost connection reaches this machine");

  // A name that points at a refused address is refused before anything is sent, whatever the name.
  const resolved = [];
  connectionsForTests.useResolver(async (host) => (resolved.push(host), host === "internal.example.test" ? [{ address: "10.1.2.3", family: 4 }] : [{ address: "169.254.169.254", family: 4 }]));
  await save([connection({ id: "meta", name: "Sneaky", baseUrl: "https://sneaky.example.test" }), connection({ id: "internal", name: "Internal", baseUrl: "https://internal.example.test" }), connection({ id: "literal", name: "Literal", baseUrl: "https://169.254.169.254" })]);
  await assert.rejects(callConnection("meta", { path: "/" }), (e) => e.status === 403 && /link-local/.test(e.message));
  await assert.rejects(callConnection("internal", { path: "/" }), (e) => e.status === 403 && /private network/.test(e.message));
  await assert.rejects(callConnection("literal", { path: "/" }), (e) => e.status === 403 && /link-local/.test(e.message));
  assert.deepEqual(resolved, ["sneaky.example.test", "internal.example.test"]);
  const tried = await testConnection("meta");
  assert.deepEqual([tried.ok, tried.refused], [false, true]);
  connectionsForTests.useResolver(null);
});

test("Test, switched off and AI agents: the connection's own settings; the actions ask a person by default", async () => {
  await save([connection({ id: "api", name: "API", baseUrl: base, testPath: "/health" }), connection({ id: "off", name: "Off", baseUrl: base, enabled: false }), connection({ id: "agents", name: "Agents", baseUrl: base, agents: true })]);
  const ok = await testConnection("api");
  assert.equal(ok.ok, true);
  assert.equal(seen.at(-1).url, "/api/health");
  assert.equal((await testConnection("new", connection({ id: "draft", name: "Draft", baseUrl: base }))).ok, true, "a connection being edited is tested before it is saved");
  assert.match((await testConnection("new", connection({ id: "draft", name: "Draft", baseUrl: base, testPath: "/forbidden" }))).detail, /HTTP 403: the system refused the request/, "no sign-in: not called a refused sign-in");
  await assert.rejects(callConnection("off", { path: "/" }), (e) => e.status === 503 && /switched off/.test(e.message));
  await assert.rejects(callConnection("api", { path: "/" }, { agent: "operations" }), (e) => e.status === 403 && /not open to AI agents/.test(e.message));

  const listed = await runAction("connection.list", {}, { agent: "operations", via: "agent" });
  assert.deepEqual(listed.data.connections.map((c) => c.id), ["agents"], "an agent sees only the connections open to agents");
  assert.equal((await runAction("connection.call", { connection: "agents", path: "/x" }, { agent: "operations", via: "agent" })).status, "needs_approval", "Call connected systems' APIs asks a person by default");
  const done = await runAction("connection.call", { connection: "agents", path: "/x" }, { agent: "operations", via: "designer", gated: true });
  assert.equal(done.status, "done");
  assert.equal(done.data.json.url, "/api/x");
  const refused = await runAction("connection.call", { connection: "api", path: "/x" }, { agent: "operations", via: "designer", gated: true });
  assert.equal(refused.status, "forbidden");
  const count = seen.length;
  const practice = await runAction("connection.call", { connection: "agents", method: "GET", path: "/tickets?x=1" }, { via: "designer", practice: true });
  assert.match(practice.summary, /^Would call Agents: GET \/api\/tickets\?x=1/);
  assert.equal(seen.length, count, "a practice run sends nothing");
  assert.equal(agentAccess.profile("operations").ops["connection.call"].mode, "ask");
  assert.equal((await runAction("connection.call", { connection: "nowhere" }, { via: "designer" })).status, "invalid");
  process.env.CONNECTION_TEST_PRESENT = "x";
  assert.deepEqual(variablesPresent(["CONNECTION_TEST_PRESENT", "CONNECTION_TEST_ABSENT", "ACS_ENDPOINT"]), [{ name: "CONNECTION_TEST_PRESENT", present: true, source: "deployment" }, { name: "CONNECTION_TEST_ABSENT", present: false, source: "missing" }], "only CONNECTION_ variables are answered");
  delete process.env.CONNECTION_TEST_PRESENT;
  assert.equal(ruleFor("POST", "/api/connections/api/test").permission, "*");
  assert.equal(readRuleFor("/api/connections").permission, "*");
  assert.equal(readRuleFor("/api/connections/variables").permission, "*");
});
