// Keys and secrets set in the app, kept in Azure Key Vault (server/secrets.js, server/routes/secrets.js): a value set
// here is a new version in the vault (Key Vault REST with the app's identity), read back as the app starts and every five
// minutes, wins over the deployment's environment variable, and reaches `config` and the services that use it; removing
// it puts a disabled version (never a delete) and the deployment's applies again. Values never appear in an answer, a
// broadcast or the audit log; the routes are the Global Administrator's alone; "Check access" reads and writes a probe
// secret only. Key Vault is a stand-in (fetch replaced): nothing reaches Azure, and every file is temporary.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

for (const [key, value] of Object.entries({ ACS_ENDPOINT: "https://acs.example.invalid", VOICELIVE_ENDPOINT: "https://ai.example.invalid", EMBEDDING_ENDPOINT: "https://ai.example.invalid", SEARCH_ENDPOINT: "https://search.example.invalid", CHAT_DEPLOYMENT: "" })) process.env[key] ??= value;
for (const key of ["SQL_SERVER", "SQL_DATABASE", "KEY_VAULT_URL", "INFOBIP_API_KEY", "INFOBIP_WEBHOOK_TOKEN", "SMS_MC_API_KEY", "TEAMS_BOT_SECRET", "MESH_KEY", "AGENT365_SECRETS", "AGENT365_AGENTS", "AGENT365_TENANT_ID", "PUBLIC_HOSTNAME", "AZURE_CLIENT_ID", "INFOBIP_BASE_URL"]) delete process.env[key];
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), "secrets-test-"));
const file = (name) => path.join(DIR, `${name}.json`);
Object.assign(process.env, {
  SETTINGS_FILE: file("settings"),
  ACCESS_FILE: file("access"),
  AGENT_ACCESS_FILE: file("agent-access"),
  DIRECTORY_FILE: file("directory"),
  DIRECTORY_SNAPSHOT_FILE: file("snapshot"),
  INDUSTRY_FILE: file("industry"),
  PLATFORM_FILE: file("platform"),
  INTEGRATIONS_FILE: file("integrations"),
  GUARDRAILS_FILE: file("guardrails"),
  PLATFORM_EVENTS_FILE: file("events"),
  PLATFORM_ACTIONS_FILE: file("actions"),
  WEBHOOKS_FILE: file("webhooks"),
  WEBHOOKS_SECRETS_FILE: file("webhook-secrets"),
  AUDIT_LOG_FILE: path.join(DIR, "audit-log.jsonl"),
  AUDIT_LOG_STORE: "file",
});
// The deployment sets two keys itself: a value set in the app must win over them.
const DEPLOYED_TOKEN = "deployment-token-0b7e19";
const DEPLOYED_BOT = "deployment-bot-secret-55f1";
Object.assign(process.env, { INFOBIP_WEBHOOK_TOKEN: DEPLOYED_TOKEN, TEAMS_BOT_SECRET: DEPLOYED_BOT });
process.on("exit", () => fs.rmSync(DIR, { recursive: true, force: true }));

const { settings } = await import("../server/settings.js");
const { config, onCommunications } = await import("../server/config.js");
const { secrets, secretSource, secretValue, probe, PROBE_SECRET } = await import("../server/secrets.js");
const { variablesPresent } = await import("../server/connections.js");
const { auditLog } = await import("../server/audit-log.js");
const { readRuleFor, ruleFor } = await import("../server/access.js");
const routes = await import("../server/routes/secrets.js");
await settings.load();
after(() => secrets.stop());

const ADMIN = { kind: "presenter", id: "presenter", name: "Aisha Al-Thani" };
const VAULT = "https://kv-workforce-test.vault.azure.net";
const OTHER_VAULT = "https://kv-workforce-other.vault.azure.net";
// Every value the test sets: none may show up in an answer, a broadcast or the audit log.
const VALUES = { apiKey: "ib-app-key-9f2d61", token: "app-token-77c1aa", token2: "app-token-second-31be", mc: "mc-app-key-4410cd", bot: "app-bot-secret-e7a2", mesh: "mesh-app-key-0c3f", agent365: "bp-client-secret-61d0", connection: "conn-app-secret-82ab", legacy: "legacy-webhook-secret-5a7e", expired: "expired-webhook-secret-27d4", unrelated: "someone-elses-password-123" };
const AGENT365 = JSON.stringify({ "11111111-2222-4333-8444-555555555555": VALUES.agent365 });

// ---------- a Key Vault stand-in: versions, disabled versions, paging with :443 links, refusals ----------
const vaults = new Map();
const calls = [];
const scopes = [];
let mode = {};
let clock = 1_800_000_000;
let versions = 0;

const vaultOf = (host) => {
  if (!vaults.has(host)) vaults.set(host, new Map());
  return vaults.get(host);
};
function putVersion(host, name, { value, enabled = true, tags = {}, contentType = null, exp = null }) {
  const store = vaultOf(host);
  const entry = store.get(name.toLowerCase()) ?? { name, versions: [] };
  entry.versions.push({ value, enabled, tags, contentType, exp, updated: ++clock, id: `v${++versions}` });
  store.set(name.toLowerCase(), entry);
  return entry;
}
const bundle = (host, entry, v = entry.versions.at(-1)) => ({ value: v.value, id: `https://${host}/secrets/${entry.name}/${v.id}`, contentType: v.contentType, attributes: { enabled: v.enabled, created: entry.versions[0].updated, updated: v.updated, recoveryLevel: "Recoverable+Purgeable", ...(v.exp ? { exp: v.exp } : {}) }, tags: v.tags });
const listItem = (host, entry) => {
  const { value, ...rest } = bundle(host, entry);
  return { ...rest, id: `https://${host}/secrets/${entry.name}` };
};
const answer = (status, body) => ({ ok: status >= 200 && status < 300, status, text: async () => JSON.stringify(body) });
const forbidden = (inner, message) => answer(403, { error: { code: "Forbidden", message, innererror: { code: inner } } });

probe.token = async (scope) => (scopes.push(scope), "kv-token-for-tests");
probe.fetch = async (url, init = {}) => {
  const u = new URL(url);
  const method = init.method ?? "GET";
  calls.push({ method, host: u.host, path: u.pathname, query: Object.fromEntries(u.searchParams), auth: init.headers?.Authorization ?? null, body: init.body ? JSON.parse(init.body) : null });
  if (mode.down) throw Object.assign(new TypeError("fetch failed"), { cause: { code: "ENOTFOUND", message: `getaddrinfo ENOTFOUND ${u.host}` } });
  if (u.searchParams.get("api-version") !== "7.4") return answer(400, { error: { code: "BadParameter", message: "The api-version is missing or not supported" } });
  if (mode.firewall) return forbidden("ForbiddenByFirewall", "Client address is not authorized and caller is not a trusted service. Client address: 203.0.113.9");
  const store = vaultOf(u.host);
  const parts = u.pathname.split("/").filter(Boolean).map(decodeURIComponent);
  if (method === "GET" && parts.length === 1 && parts[0] === "secrets") {
    if (mode.readForbidden) return forbidden("ForbiddenByRbac", "Caller is not authorized to perform action on resource. Action: 'Microsoft.KeyVault/vaults/secrets/readMetadata/action'");
    const size = Math.min(Number(u.searchParams.get("maxresults") || 25), 2);
    const start = Number(u.searchParams.get("$skiptoken") || 0);
    const all = [...store.values()].sort((a, b) => a.name.localeCompare(b.name));
    const more = start + size < all.length;
    const nextLink = !more ? null : mode.evilNext ? `https://evil.example.com/secrets?api-version=7.4&$skiptoken=${start + size}` : `https://${u.hostname}:443/secrets?api-version=7.4&$skiptoken=${start + size}&maxresults=${size}`;
    return answer(200, { value: all.slice(start, start + size).map((e) => listItem(u.host, e)), nextLink });
  }
  if (parts[0] !== "secrets" || parts.length !== 2) return answer(405, { error: { code: "MethodNotAllowed", message: "Not here" } });
  const entry = store.get(parts[1].toLowerCase());
  if (method === "GET") {
    if (!entry) return answer(404, { error: { code: "SecretNotFound", message: `A secret with (name/id) ${parts[1]} was not found in this key vault.` } });
    if (!entry.versions.at(-1).enabled) return forbidden("SecretDisabled", "Operation get is not allowed on a disabled secret.");
    return answer(200, bundle(u.host, entry));
  }
  if (method === "PUT") {
    if (mode.writeForbidden) return forbidden("ForbiddenByRbac", "Caller is not authorized to perform action on resource. Action: 'Microsoft.KeyVault/vaults/secrets/setSecret/action'");
    const body = JSON.parse(init.body);
    return answer(200, bundle(u.host, putVersion(u.host, parts[1], { value: body.value, enabled: body.attributes?.enabled !== false, tags: body.tags ?? {}, contentType: body.contentType ?? null })));
  }
  return answer(405, { error: { code: "MethodNotAllowed", message: `${method} is not used here` } });
};

// What already sits in the vault: another application's secret (never read), a webhook's secret set earlier, one that
// expired (dates set in the portal: absent), and a Messaging Connect key removed earlier (its latest version disabled).
const HOST = new URL(VAULT).host;
putVersion(HOST, "OTHER-APP-PASSWORD", { value: VALUES.unrelated });
putVersion(HOST, "WEBHOOK-LEGACY-SECRET", { value: VALUES.legacy, tags: { "updated-by": "Hamad Al-Kuwari" } });
putVersion(HOST, "WEBHOOK-EXPIRED-SECRET", { value: VALUES.expired, exp: Math.floor(Date.now() / 1000) - 3600 });
putVersion(HOST, "SMS-MC-API-KEY", { value: "an-old-key" });
putVersion(HOST, "SMS-MC-API-KEY", { value: "removed", enabled: false, tags: { "updated-by": "Hamad Al-Kuwari", removed: "true" } });

// The routes, as server/index.js mounts them (an administrator's route answers JSON; an error with a status its own code).
const handlers = new Map();
const broadcasts = [];
const add = (method) => (p, ...h) => handlers.set(`${method} ${p}`, h);
const adminRoute = (handler) => async (req, res) => {
  try {
    res.json(await handler(req, ADMIN));
  } catch (error) {
    if (!error.status) throw error;
    res.status(error.status).json({ error: error.message });
  }
};
async function call(method, route, { params = {}, query = {}, body = null } = {}) {
  const res = { statusCode: 200, body: null, headers: {}, set: (k, v) => ((res.headers[k] = v), res), status: (code) => ((res.statusCode = code), res), json: (v) => ((res.body = v), res) };
  const list = handlers.get(`${method} ${route}`);
  assert.ok(list, `${method} ${route} is a route`);
  const run = async (i) => list[i]?.({ params, query, body }, res, () => run(i + 1));
  await run(0);
  return res;
}

const entries = [];
auditLog.on("entry", (e) => entries.push(e));
const told = [];
onCommunications((change) => told.push(change.channel));
const view = async (names) => secrets.view({ names });
const find = async (name) => (await view([name])).secrets.find((s) => s.name === name);
const noValueIn = (what, label) => {
  const text = JSON.stringify(what);
  for (const [key, value] of Object.entries(VALUES)) assert.ok(!text.includes(value), `${label}: no value (${key})`);
};

test("without a vault: each key is the deployment's or missing, changes are refused, and nothing reaches Key Vault", async () => {
  assert.equal(secretSource("INFOBIP_WEBHOOK_TOKEN"), "deployment");
  assert.equal(secretValue("INFOBIP_WEBHOOK_TOKEN"), DEPLOYED_TOKEN);
  assert.equal(secretSource("INFOBIP_API_KEY"), "missing");
  assert.equal(secretValue("INFOBIP_API_KEY"), "");
  const v = await view();
  assert.deepEqual(v.vault, { url: null, name: null, configured: false, ok: null, error: null, checkedAt: null });
  for (const name of ["INFOBIP_API_KEY", "INFOBIP_WEBHOOK_TOKEN", "SMS_MC_API_KEY", "TEAMS_BOT_SECRET", "MESH_KEY", "AGENT365_SECRETS"]) assert.ok(v.secrets.some((s) => s.name === name), name);
  const token = v.secrets.find((s) => s.name === "INFOBIP_WEBHOOK_TOKEN");
  assert.deepEqual(Object.keys(token).sort(), ["area", "inDeployment", "label", "name", "purpose", "removedAt", "removedBy", "source", "updatedAt", "updatedBy", "used"]);
  assert.deepEqual([token.source, token.inDeployment, token.area], ["deployment", true, "Communications"]);
  await assert.rejects(secrets.set("INFOBIP_API_KEY", "a-value", ADMIN), (e) => e.status === 409 && /Admin › Data & storage › Key Vault/.test(e.message));
  await assert.rejects(secrets.remove("INFOBIP_API_KEY", ADMIN), (e) => e.status === 409);
  assert.equal(calls.length, 0);
});

test("the vault's URL: Key Vault's own hosts only (the app's token goes there)", async () => {
  for (const url of ["https://evil.example.com", "http://kv-workforce-test.vault.azure.net", "https://kv-workforce-test.vault.azure.net.evil.com", "https://kv--double.vault.azure.net", "https://1kv.vault.azure.net"]) {
    await assert.rejects(settings.save("secrets.vault", { url }), (e) => e.status === 400, url);
  }
  await assert.rejects(secrets.check("https://evil.example.com", ADMIN), (e) => e.status === 400);
  await settings.save("secrets.vault", { url: `${VAULT}/` }, ADMIN);
  assert.equal(secrets.vaultUrl(), VAULT, "kept without its trailing slash");
  assert.equal(settings.group("secrets.vault").area, "Data & storage");
  assert.equal(settings.group("secrets.vault").tab, "card");
});

test("read as the app starts: the app's keys only, page by page, with the app's identity; a removed key is absent", async () => {
  await secrets.refresh();
  assert.ok(calls.every((c) => c.host === HOST && c.auth === "Bearer kv-token-for-tests" && c.query["api-version"] === "7.4"), "the vault's own host, the app's token, api-version 7.4");
  assert.ok(scopes.every((s) => s === "https://vault.azure.net/.default"));
  assert.ok(calls.filter((c) => c.method === "GET" && c.path === "/secrets").length >= 2, "the next pages are followed (Key Vault's links carry :443)");
  const reads = calls.filter((c) => c.method === "GET" && c.path !== "/secrets").map((c) => c.path);
  assert.deepEqual(reads, ["/secrets/WEBHOOK-LEGACY-SECRET"], "another application's secret, an expired one and the disabled key are never read");
  assert.equal(secretSource("WEBHOOK_LEGACY_SECRET"), "app");
  assert.equal(secretValue("WEBHOOK_LEGACY_SECRET"), VALUES.legacy);
  assert.equal(secretSource("WEBHOOK_EXPIRED_SECRET"), "missing");
  const mc = await find("SMS_MC_API_KEY");
  assert.deepEqual([mc.source, mc.removedBy, Boolean(mc.removedAt)], ["missing", "Hamad Al-Kuwari", true]);
  const legacy = await find("WEBHOOK_LEGACY_SECRET");
  assert.deepEqual([legacy.source, legacy.area, legacy.used, legacy.updatedBy], ["app", "Outbound webhooks", false, "Hamad Al-Kuwari"], "a webhook's key nothing names any more is still shown");
  const v = await view();
  assert.equal(v.vault.ok, true);
  assert.equal(v.vault.name, "kv-workforce-test");
  noValueIn(v, "the view");
});

test("set: a new version in Key Vault, read back through secretValue, winning over the deployment's, in config at once", async () => {
  told.length = 0;
  const before = calls.length;
  const out = await secrets.set("INFOBIP_WEBHOOK_TOKEN", `  ${VALUES.token}  `, ADMIN);
  const put = calls.slice(before).find((c) => c.method === "PUT");
  assert.equal(put.path, "/secrets/INFOBIP-WEBHOOK-TOKEN", "the variable's name with - for _");
  assert.deepEqual([put.body.value, put.body.attributes.enabled, put.body.contentType, put.body.tags["updated-by"]], [VALUES.token, true, "text/plain", ADMIN.name], "trimmed, enabled, who set it");
  assert.deepEqual([out.secret.source, out.secret.inDeployment, out.secret.updatedBy], ["app", true, ADMIN.name]);
  noValueIn(out, "the answer");
  assert.equal(secretValue("INFOBIP_WEBHOOK_TOKEN"), VALUES.token, "the app's value wins over the deployment's");
  assert.equal(secretSource("INFOBIP_WEBHOOK_TOKEN"), "app");
  assert.equal(config.infobip.webhookToken, VALUES.token, "config has it");
  await secrets.set("INFOBIP_API_KEY", VALUES.apiKey, ADMIN);
  await secrets.set("SMS_MC_API_KEY", VALUES.mc, ADMIN);
  assert.deepEqual([config.infobip.apiKey, config.sms.messagingConnect.apiKey], [VALUES.apiKey, VALUES.mc]);
  assert.deepEqual([...new Set(told)].sort(), ["infobip", "sms"], "the channels that hold a client follow");
  assert.equal((await find("SMS_MC_API_KEY")).removedAt, null, "set again after it was removed");
  // As after a restart: read back from the vault.
  await secrets.refresh();
  assert.equal(secretValue("INFOBIP_WEBHOOK_TOKEN"), VALUES.token);
  assert.equal(secretValue("INFOBIP_API_KEY"), VALUES.apiKey);
  // Replacing it: another version, used at once.
  await secrets.set("INFOBIP_WEBHOOK_TOKEN", VALUES.token2, ADMIN);
  assert.equal(config.infobip.webhookToken, VALUES.token2);
  assert.equal(vaultOf(HOST).get("infobip-webhook-token").versions.length, 2);
});

test("remove: a disabled version, never a delete; the deployment's value applies again", async () => {
  const before = calls.length;
  const out = await secrets.remove("INFOBIP_WEBHOOK_TOKEN", ADMIN);
  const put = calls.slice(before).find((c) => c.method === "PUT");
  assert.deepEqual([put.path, put.body.attributes.enabled, put.body.value], ["/secrets/INFOBIP-WEBHOOK-TOKEN", false, "removed"]);
  assert.deepEqual([out.secret.source, out.secret.removedBy], ["deployment", ADMIN.name]);
  assert.equal(secretValue("INFOBIP_WEBHOOK_TOKEN"), DEPLOYED_TOKEN);
  assert.equal(config.infobip.webhookToken, DEPLOYED_TOKEN, "back to the deployment's in config");
  await secrets.refresh();
  assert.equal(secretSource("INFOBIP_WEBHOOK_TOKEN"), "deployment", "a disabled version is absent when the vault is read again");
  await assert.rejects(secrets.remove("INFOBIP_WEBHOOK_TOKEN", ADMIN), (e) => e.status === 409 && /not set in the app/.test(e.message));
  // The same name can be set again (a delete's soft-delete would have kept it from being used).
  await secrets.set("INFOBIP_WEBHOOK_TOKEN", VALUES.token, ADMIN);
  assert.equal(secretSource("INFOBIP_WEBHOOK_TOKEN"), "app");
  // Removed with no deployment value behind it: missing.
  await secrets.set("MESH_KEY", VALUES.mesh, ADMIN);
  assert.equal(secretValue("MESH_KEY"), VALUES.mesh);
  await secrets.remove("MESH_KEY", ADMIN);
  assert.deepEqual([secretSource("MESH_KEY"), secretValue("MESH_KEY")], ["missing", ""]);
  assert.ok(calls.every((c) => c.method !== "DELETE"), "never a DELETE");
});

test("values: text, trimmed, 1 to 8,000 characters, the Agent 365 secrets as JSON; errors never repeat a value; only the app's keys", async () => {
  await assert.rejects(secrets.set("INFOBIP_API_KEY", "   ", ADMIN), (e) => e.status === 400 && /Enter the value/.test(e.message));
  await assert.rejects(secrets.set("INFOBIP_API_KEY", 42, ADMIN), (e) => e.status === 400);
  await assert.rejects(secrets.set("INFOBIP_API_KEY", "x".repeat(8001), ADMIN), (e) => e.status === 400 && /8,000/.test(e.message));
  await secrets.set("INFOBIP_API_KEY", "y".repeat(8000), ADMIN);
  await secrets.set("INFOBIP_API_KEY", VALUES.apiKey, ADMIN);
  const notJson = "not-json-but-a-secret-3c9a";
  await assert.rejects(secrets.set("AGENT365_SECRETS", notJson, ADMIN), (e) => e.status === 400 && /JSON/.test(e.message) && !e.message.includes(notJson));
  await assert.rejects(secrets.set("AGENT365_SECRETS", JSON.stringify({ "not-a-guid": notJson }), ADMIN), (e) => e.status === 400 && !e.message.includes(notJson));
  const before = calls.length;
  await secrets.set("AGENT365_SECRETS", AGENT365, ADMIN);
  assert.equal(calls.slice(before).find((c) => c.method === "PUT").body.contentType, "application/json");
  assert.deepEqual(config.agent365.secrets, JSON.parse(AGENT365), "config has the identities' secrets");
  await secrets.set("AGENT365_SECRETS", `base64:${Buffer.from(AGENT365).toString("base64")}`, ADMIN);
  assert.deepEqual(config.agent365.secrets, JSON.parse(AGENT365), "the deployment's base64: form too");
  for (const name of ["NOT_A_KEY", "AZURE_CLIENT_SECRET", "connection_lower", "CONNECTION_", "../SECRETS"]) await assert.rejects(secrets.set(name, "v", ADMIN), (e) => e.status === 404, name);
  // A connection's secret, set before the connection names it, and what Admin › Connections then shows.
  await secrets.set("CONNECTION_NEW_KEY", VALUES.connection, ADMIN);
  assert.deepEqual(variablesPresent(["CONNECTION_NEW_KEY", "CONNECTION_NOT_SET"]), [{ name: "CONNECTION_NEW_KEY", present: true, source: "app" }, { name: "CONNECTION_NOT_SET", present: false, source: "missing" }]);
  assert.equal((await find("CONNECTION_NEW_KEY")).area, "Connections");
});

test("the routes: answers, broadcasts and audit entries carry no value; Global Administrators only", async () => {
  routes.default({ get: add("GET"), post: add("POST"), put: add("PUT"), delete: add("DELETE") }, { adminRoute, broadcast: (message) => broadcasts.push(message) });
  await secrets.refresh();
  broadcasts.length = 0;
  entries.length = 0;
  const read = await call("GET", "/api/secrets", { query: { names: "CONNECTION_NEW_KEY,lower_case,CONNECTION_LATER" } });
  assert.equal(read.headers["Cache-Control"], "no-store");
  assert.deepEqual(Object.keys(read.body.vault).sort(), ["checkedAt", "configured", "error", "name", "ok", "url"]);
  assert.deepEqual([read.body.vault.url, read.body.vault.configured, read.body.vault.ok], [VAULT, true, true]);
  assert.ok(read.body.secrets.some((s) => s.name === "CONNECTION_LATER" && s.source === "missing"), "a name asked for is answered");
  assert.ok(!read.body.secrets.some((s) => s.name === "lower_case"));
  noValueIn(read.body, "GET /api/secrets");

  const set = await call("PUT", "/api/secrets/:name", { params: { name: "TEAMS_BOT_SECRET" }, body: { value: VALUES.bot } });
  assert.equal(set.statusCode, 200);
  assert.deepEqual([set.body.secret.name, set.body.secret.source], ["TEAMS_BOT_SECRET", "app"]);
  assert.equal(secretValue("TEAMS_BOT_SECRET"), VALUES.bot, "the app's wins over the deployment's");
  noValueIn(set.body, "PUT /api/secrets");
  const removed = await call("DELETE", "/api/secrets/:name", { params: { name: "TEAMS_BOT_SECRET" } });
  assert.deepEqual([removed.body.secret.source, secretValue("TEAMS_BOT_SECRET")], ["deployment", DEPLOYED_BOT]);
  const refused = await call("PUT", "/api/secrets/:name", { params: { name: "INFOBIP_API_KEY" }, body: { value: "" } });
  assert.equal(refused.statusCode, 400);
  assert.deepEqual(broadcasts.slice(0, 2), [{ type: "secrets.updated" }, { type: "secrets.updated" }], "every console is told, without values");
  noValueIn(broadcasts, "the broadcasts");

  const actions = entries.filter((e) => e.source === "secrets").map((e) => [e.action, e.category, e.severity, e.target]);
  assert.deepEqual(actions, [
    ["Set the Microsoft Teams bot secret in Key Vault", "admin", "high", "TEAMS_BOT_SECRET"],
    ["Removed the Microsoft Teams bot secret from Key Vault", "admin", "high", "TEAMS_BOT_SECRET"],
  ]);
  const all = fs.existsSync(process.env.AUDIT_LOG_FILE) ? fs.readFileSync(process.env.AUDIT_LOG_FILE, "utf8") : "";
  noValueIn([entries, auditLog.recent(200), all], "the audit log");

  assert.equal(readRuleFor("/api/secrets").permission, "*");
  for (const [method, p] of [["PUT", "/api/secrets/INFOBIP_API_KEY"], ["DELETE", "/api/secrets/INFOBIP_API_KEY"], ["POST", "/api/secrets/check"]]) assert.equal(ruleFor(method, p).permission, "*", `${method} ${p}`);
});

test("the audit log words each change: set, replaced, removed, a refusal", async () => {
  entries.length = 0;
  await secrets.set("SMS_MC_API_KEY", VALUES.mc, ADMIN);
  mode = { writeForbidden: true };
  await assert.rejects(secrets.set("SMS_MC_API_KEY", VALUES.mc, ADMIN), (e) => e.status === 502 && /Key Vault Secrets Officer/.test(e.message) && !e.message.includes(VALUES.mc));
  mode = {};
  await secrets.remove("SMS_MC_API_KEY", ADMIN);
  const mine = entries.filter((e) => e.source === "secrets");
  assert.deepEqual(
    mine.map((e) => [e.action, e.outcome, e.severity]),
    [
      ["Replaced the Messaging Connect API key in Key Vault", "success", "medium"],
      ["Could not set the Messaging Connect API key in Key Vault", "failure", "medium"],
      ["Removed the Messaging Connect API key from Key Vault", "success", "medium"],
    ],
  );
  assert.equal(mine[0].actorName, ADMIN.name);
  noValueIn(mine, "the entries");
});

test("check access: lists and writes the probe secret only, with plain words when refused", async () => {
  const before = calls.length;
  const ok = await call("POST", "/api/secrets/check", { body: {} });
  assert.deepEqual([ok.body.ok, ok.body.read, ok.body.write, ok.body.error], [true, true, true, null]);
  const made = calls.slice(before);
  assert.deepEqual(made.map((c) => `${c.method} ${c.path}`), ["GET /secrets", `PUT /secrets/${PROBE_SECRET}`], "a list and the probe secret: nothing else");
  assert.ok(!Number.isNaN(Date.parse(made[1].body.value)), "the probe holds the time");
  mode = { writeForbidden: true };
  const readOnly = await secrets.check(null, ADMIN);
  assert.deepEqual([readOnly.ok, readOnly.read, readOnly.write], [false, true, false]);
  assert.match(readOnly.error, /Key Vault Secrets Officer/);
  mode = { firewall: true };
  assert.match((await secrets.check(VAULT, ADMIN)).error, /firewall/i);
  mode = { down: true };
  assert.match((await secrets.check(VAULT, ADMIN)).error, /Nothing answers at kv-workforce-test\.vault\.azure\.net/);
  mode = {};
  // A vault entered but not saved yet is checked as entered.
  const other = await secrets.check(OTHER_VAULT, ADMIN);
  assert.deepEqual([other.ok, other.name], [true, "kv-workforce-other"]);
  assert.ok(calls.every((c) => c.method !== "DELETE"));
  assert.ok(entries.some((e) => e.action === "Checked the app's access to Key Vault" && e.outcome === "failure"));
});

test("a vault that cannot be read keeps what was read; another vault's values never stay; links elsewhere are not followed", async () => {
  await secrets.set("INFOBIP_API_KEY", VALUES.apiKey, ADMIN);
  mode = { down: true };
  await secrets.refresh();
  let v = await view();
  assert.deepEqual([v.vault.ok, /Nothing answers/.test(v.vault.error)], [false, true]);
  assert.equal(secretValue("INFOBIP_API_KEY"), VALUES.apiKey, "a passing failure keeps the values");
  mode = {};
  await settings.save("secrets.vault", { url: OTHER_VAULT }, ADMIN);
  await secrets.refresh();
  v = await view();
  assert.deepEqual([v.vault.url, v.vault.ok], [OTHER_VAULT, true]);
  assert.deepEqual([secretSource("INFOBIP_API_KEY"), secretValue("INFOBIP_API_KEY")], ["missing", ""], "the old vault's values are gone");
  assert.deepEqual([secretSource("INFOBIP_WEBHOOK_TOKEN"), config.infobip.webhookToken], ["deployment", DEPLOYED_TOKEN]);
  // Back to the first vault, whose pages point somewhere else: never followed with the app's token.
  mode = { evilNext: true };
  await settings.save("secrets.vault", { url: VAULT }, ADMIN);
  await secrets.refresh();
  assert.ok(calls.every((c) => c.host !== "evil.example.com"));
  mode = {};
  await secrets.refresh();
  assert.equal(secretValue("INFOBIP_API_KEY"), VALUES.apiKey);
  // No vault any more: the deployment's keys only.
  await settings.save("secrets.vault", { url: "" }, ADMIN);
  await secrets.refresh();
  assert.deepEqual([secretSource("INFOBIP_API_KEY"), (await view()).vault.configured], ["missing", false]);
});

test("another vault, or none, saved in Admin is read at once: its keys apply without waiting for the next read", async () => {
  // As the hosted app runs (server/routes/secrets.js starts it): nothing here asks for a read.
  const read = () =>
    new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("the vault was not read again")), 3000);
      secrets.once("change", () => (clearTimeout(timer), resolve()));
    });
  secrets.start();
  try {
    let next = read();
    await settings.save("secrets.vault", { url: VAULT }, ADMIN);
    await next;
    assert.deepEqual([secretSource("INFOBIP_API_KEY"), config.infobip.apiKey], ["app", VALUES.apiKey], "connected: its keys apply");
    next = read();
    await settings.save("secrets.vault", { url: OTHER_VAULT }, ADMIN);
    await next;
    assert.deepEqual([secretSource("INFOBIP_API_KEY"), config.infobip.apiKey], ["missing", ""], "another vault: the first one's keys stop at once");
    await assert.rejects(secrets.remove("INFOBIP_API_KEY", ADMIN), (e) => e.status === 409, "nothing to remove in the other vault");
    assert.equal(vaultOf(new URL(OTHER_VAULT).host).has("infobip-api-key"), false, "nothing written to the other vault");
    next = read();
    await settings.save("secrets.vault", { url: VAULT }, ADMIN);
    await next;
    assert.equal(secretValue("INFOBIP_API_KEY"), VALUES.apiKey);
    next = read();
    await settings.save("secrets.vault", { url: "" }, ADMIN);
    await next;
    assert.deepEqual([secretSource("INFOBIP_API_KEY"), config.infobip.apiKey, (await view()).vault.configured], ["missing", "", false], "disconnected: its keys stop at once");
  } finally {
    secrets.stop();
  }
});
