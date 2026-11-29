// Admin's platform settings (server/platform-config.js, server/routes/platform-config.js): each group's defaults are what
// the deployment set, saved values are in config from the start (an endpoint the deployment lacks, saved in Admin, starts
// the app), live groups apply at once while restart groups wait for the restart, what an administrator enters is checked
// before it is saved or sent anywhere with the app's identity, everyone of another organisation gets at most a read-only
// role and never full control, and a restart never cuts a call off. Every file is the test's own (removed at the end) and
// nothing reaches Azure: the checks' tokens and calls are stubs.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const DIR = path.join(import.meta.dirname, `.platform-config-${process.pid}`);
fs.mkdirSync(DIR, { recursive: true });
const FILES = Object.fromEntries(["SETTINGS", "ACCESS", "DIRECTORY", "DIRECTORY_SNAPSHOT", "INDUSTRY", "PLATFORM", "INTEGRATIONS"].map((name) => [`${name}_FILE`, path.join(DIR, `${name.toLowerCase()}.json`)]));
process.on("exit", () => fs.rmSync(DIR, { recursive: true, force: true }));

const HOME = "11111111-2222-4333-8444-555555555555";
const PARTNER = "99999999-8888-4777-8666-555555555555";
const DEPLOYMENT = {
  AZURE_TENANT_ID: HOME,
  VOICELIVE_ENDPOINT: "https://ai-voice.cognitiveservices.azure.com",
  CHAT_DEPLOYMENT: "gpt-test",
  SEARCH_ENDPOINT: "https://srch-test.search.windows.net/",
  SEARCH_INDEX: "knowledge",
  SQL_SERVER: "sql-test.database.windows.net",
  SQL_DATABASE: "designer",
  PO_APPROVAL_THRESHOLD: "300",
  FRONTIER_APPROVAL_MINUTES: "12",
  HUMAN_LOOP_ALERTS: "off",
  INBOX_READ: "on",
  LEAD_NOTIFY_EMAIL: "leads@example.com",
  COPILOT_ENTRA_CLIENT_ID: "22222222-3333-4444-8555-666666666666",
  COPILOT_ENTRA_ALLOWED_TENANTS: `${HOME},${PARTNER}`,
  COPILOT_EXTERNAL_DEFAULT_ROLE: "Global Administrator",
  // The demo's own phone, left in a customer's deployment by mistake: never used outside the product's own demo tenant.
  DEMO_GUEST_PHONE: "+97455123456",
};
// The deployment has no embeddings endpoint: an administrator saved one in Admin before this start.
for (const key of ["TRANSPORT_VENDOR_PHONE", "PUBLIC_HOSTNAME", "EMBEDDING_ENDPOINT", "CHAT_ENDPOINT", "DOCINTEL_ENDPOINT", "AZURE_MAPS_CLIENT_ID", "CONTACT_CEO_OFFICE_EMAIL", "M365_MAILBOX", "PLATFORM_RESTART"]) delete process.env[key];
// The deployment's secrets are there; Admin says so, never what they are.
const SECRET = "mesh-key-never-shown-4c1d";
Object.assign(process.env, FILES, DEPLOYMENT, { MESH_KEY: SECRET });
const SAVED_EMBEDDINGS = "https://ai-embed.openai.azure.com";
fs.writeFileSync(FILES.SETTINGS_FILE, JSON.stringify({ version: 1, groups: { "platform.embeddings": { values: { endpoint: SAVED_EMBEDDINGS } }, "platform.chat": { values: { deployment: "gpt-saved" } }, "platform.search": { values: { index: "Not An Index!" } } } }));

const { config } = await import("../server/config.js");
const atStart = { chat: { ...config.chat }, embeddings: config.embeddings.endpoint, index: config.search.index };
const { settings } = await import("../server/settings.js");
const { platform, TIME_ZONES } = await import("../server/platform-config.js");
const { appRestart } = await import("../server/platform-restart.js");
const { access, readRuleFor, ruleFor } = await import("../server/access.js");
const routes = await import("../server/routes/platform-config.js");
await settings.load();
access.audit = () => null;

const defaults = (id) => Object.fromEntries(settings.group(id).fields.map((f) => [f.key, f.default]));
const refused = async (id, values, pattern) => {
  const error = await settings.save(id, values).then(() => null, (e) => e);
  assert.ok(error, `refused: ${id} ${JSON.stringify(values)}`);
  assert.equal(error.status, 400);
  assert.match(error.message, pattern);
};

// What the checks reach, recorded: each call answered by the first route whose pattern its URL matches.
const calls = [];
let answers = [];
routes.probe.token = async (scope) => `token-for ${scope}`;
routes.probe.fetch = async (url, init) => {
  calls.push({ url, method: init.method, auth: init.headers.Authorization ?? null });
  const [, status, body] = answers.find(([pattern]) => pattern.test(url)) ?? [null, 500, { error: { message: "no stub" } }];
  return { ok: status >= 200 && status < 300, status, text: async () => JSON.stringify(body) };
};

test("each group defaults to the deployment's values; saved ones are in config from the start, damaged ones never", () => {
  assert.deepEqual(atStart.chat, { endpoint: DEPLOYMENT.VOICELIVE_ENDPOINT, deployment: "gpt-saved" }, "the text model's endpoint is the Voice Live resource's when the deployment names none");
  // The deployment set no embeddings endpoint: the one saved in Admin started the app, and stays saved (it is not the default).
  assert.equal(atStart.embeddings, SAVED_EMBEDDINGS);
  assert.equal(defaults("platform.embeddings").endpoint, "");
  assert.deepEqual(settings.view({ admin: true }).groups.find((g) => g.id === "platform.embeddings").changed, ["endpoint"]);
  assert.equal(atStart.index, "knowledge", "a damaged index name never reaches config");
  assert.equal(config.search.endpoint, "https://srch-test.search.windows.net");
  assert.deepEqual([config.finance.approvalThreshold, config.organisation.approvalMinutes, config.organisation.humanLoopAlerts, config.email.inbox.read, config.leads.notify], [300, 12, false, true, "leads@example.com"]);
  assert.equal(config.copilot.externalDefaultRole, "Global Administrator");
  assert.deepEqual([config.demoGuestPhone, config.transport.vendorPhone], ["", ""], "the demo's phone is ignored in another organisation's tenant");
  assert.deepEqual(defaults("platform.signin").allowedTenants, [HOME, PARTNER]);
  assert.deepEqual(defaults("platform.sql"), { server: DEPLOYMENT.SQL_SERVER, database: DEPLOYMENT.SQL_DATABASE });
  assert.ok(settings.view({ admin: false }).groups.every((g) => !g.id.startsWith("platform.")), "only a Global Administrator reads them");
  assert.deepEqual(platform.pendingRestart(), [], "what the app started with waits for nothing");
});

test("a live group reaches config the moment it is saved; a restart group waits for the restart and says what waits", async () => {
  await settings.save("platform.chat", { endpoint: "https://ai-other.openai.azure.com/", deployment: "gpt-5" });
  assert.deepEqual(config.chat, { endpoint: "https://ai-other.openai.azure.com", deployment: "gpt-5" });
  await settings.save("platform.policies", { timeZone: "Asia/Riyadh", approvalThreshold: 1000, approvalMinutes: 5 });
  assert.deepEqual([config.hotel.timeZone, config.finance.approvalThreshold, config.organisation.approvalMinutes], ["Asia/Riyadh", 1000, 5]);
  await settings.save("platform.notifications", { humanLoopAlerts: true, ceoOfficeEmail: "ceo.office@contoso.com" });
  assert.deepEqual([config.organisation.humanLoopAlerts, config.organisation.ceoOfficeEmail], [true, "ceo.office@contoso.com"]);

  await settings.save("platform.search", { index: "knowledge-v2" });
  assert.equal(config.search.index, "knowledge", "the index is set up as the app starts");
  assert.deepEqual(platform.pendingRestart(), [{ id: "platform.search", title: "Azure AI Search", area: "AI control center", changes: [{ label: "Index name", from: "knowledge", to: "knowledge-v2" }] }]);
  await settings.reset("platform.search");
  assert.deepEqual(platform.pendingRestart(), []);
  await settings.reset("platform.policies");
  assert.equal(config.hotel.timeZone, "Asia/Qatar");
});

test("what an administrator enters is checked: the app's tokens go to Azure's own hosts only, in the forms Admin takes", async () => {
  await refused("platform.chat", { endpoint: "https://evil.example.com" }, /Azure OpenAI endpoint/);
  await refused("platform.search", { endpoint: "https://srch.search.windows.net.evil.example" }, /search\.windows\.net/);
  await refused("platform.search", { index: "Upper Case" }, /Index name/);
  await refused("platform.sql", { server: "sql.example.com" }, /database\.windows\.net/);
  await refused("platform.sql", { database: "" }, /go together/);
  await refused("platform.maps", { clientId: "not-a-guid" }, /GUID/);
  await refused("platform.signin", { allowedTenants: ["contoso.com"] }, /tenant IDs/);
  await refused("platform.notifications", { leadNotify: "someone" }, /email address/);
  // The days are worked out on UTC+3: only zones on UTC+3 all year are offered.
  assert.ok(TIME_ZONES.includes("Asia/Qatar") && !TIME_ZONES.includes("Europe/London") && !TIME_ZONES.includes("Asia/Dubai"));
  await refused("platform.policies", { timeZone: "Europe/London" }, /Time zone/);
  // A check refuses the same before anything is sent.
  calls.length = 0;
  const error = await routes.runCheck({ group: "platform.chat", values: { endpoint: "https://attacker.example.net" } }).then(() => null, (e) => e);
  assert.equal(error?.status, 400);
  assert.equal(calls.length, 0, "nothing was sent");
});

test("everyone of another organisation gets at most a read-only role, never full control", async () => {
  // The deployment names Global Administrator for them: it never applies, and a save of the sign-in asks for none or a read-only role.
  assert.equal(access.externalDefaultRole(), null, "Global Administrator never applies to other organisations");
  await refused("platform.signin", { scope: "access_as_user" }, /none, or a read-only role.*Global Administrator stays with your own organisation's people/);
  await refused("platform.signin", { externalDefaultRole: "global-admin" }, /read-only role/);
  await refused("platform.signin", { externalDefaultRole: "operations-supervisor" }, /Give Operations Supervisor to named people/);
  await refused("platform.signin", { externalDefaultRole: "no-such-role" }, /no role “no-such-role”/);
  await refused("platform.signin", { externalDefaultRole: "auditor", fullControlConfirmed: true }, /Unknown settings: fullControlConfirmed/);
  await settings.save("platform.signin", { externalDefaultRole: "auditor", allowedTenants: [HOME.toUpperCase(), PARTNER], scope: "access_as_user" });
  assert.deepEqual([config.copilot.externalDefaultRole, config.copilot.entraAllowedTenants, config.copilot.entraScope], ["auditor", [HOME, PARTNER], "access_as_user"]);
  assert.equal(access.externalDefaultRole()?.id, "auditor", "Access management follows at once");
  await settings.save("platform.signin", { externalDefaultRole: "" });
  assert.equal(access.externalDefaultRole(), null, "none: only people given a role by name");
  await settings.reset("platform.signin");
  assert.deepEqual([config.copilot.externalDefaultRole, access.externalDefaultRole()], ["Global Administrator", null]);
});

test("a check calls the service with the app's identity and says what to do when it does not answer", async () => {
  answers = [[/\/openai\/v1\/chat\/completions$/, 200, { model: "gpt-5-2026-01-01" }]];
  calls.length = 0;
  let result = await routes.runCheck({ group: "platform.chat", values: { deployment: "gpt-5" } });
  assert.equal(result.ok, true);
  assert.match(result.checks[0].detail, /gpt-5 on ai-other\.openai\.azure\.com answered/);
  assert.deepEqual([calls[0].url, calls[0].auth], ["https://ai-other.openai.azure.com/openai/v1/chat/completions", "Bearer token-for https://cognitiveservices.azure.com/.default"]);

  answers = [[/chat\/completions$/, 404, { error: { code: "DeploymentNotFound" } }], [/\/openai\/deployments\?/, 200, { data: [{ id: "gpt-4o", model: "gpt-4o" }] }]];
  result = await routes.runCheck({ group: "platform.chat", values: { deployment: "gpt-typo" } });
  assert.equal(result.ok, false);
  assert.match(result.checks[0].detail, /no deployment named gpt-typo: it has gpt-4o \(gpt-4o\)/);

  answers = [[/chat\/completions$/, 403, { error: { message: "Principal does not have access" } }]];
  result = await routes.runCheck({ group: "platform.chat" });
  assert.match(result.checks[0].advice, /Cognitive Services OpenAI User/);

  // An embeddings model that returns more dimensions than the index stores.
  answers = [[/\/openai\/v1\/embeddings$/, 200, { data: [{ embedding: new Array(3072).fill(0) }] }], [/\/indexes\/knowledge\?/, 200, { fields: [{ name: "contentVector", dimensions: 1536 }] }]];
  result = await routes.runCheck({ group: "platform.embeddings", values: { deployment: "text-embedding-3-large" } });
  assert.equal(result.ok, false);
  assert.match(result.checks[0].detail, /returns 3072 dimensions: the search index stores 1536/);

  // Azure SQL that does not know the app's identity yet: what to run in the database.
  routes.probe.sql = async () => {
    throw new Error("Login failed for user '<token-identified principal>'.");
  };
  result = await routes.runCheck({ group: "platform.sql" });
  assert.equal(result.ok, false);
  assert.match(result.checks[0].advice, /CREATE USER \[.+\] FROM EXTERNAL PROVIDER/);
});

test("how the settings stand: Global Administrators only, the deployment's secrets as set or not, never their values", async () => {
  const handlers = new Map();
  const add = (method) => (p, ...h) => handlers.set(`${method} ${p}`, h);
  const adminRoute = (handler) => async (req, res) => res.json(await handler(req, { name: "Test Admin" }));
  routes.default({ get: add("GET"), post: add("POST"), delete: add("DELETE") }, { adminRoute, broadcast: () => {} });
  const res = { body: null, headers: {}, set: (k, v) => ((res.headers[k] = v), res), json: (v) => ((res.body = v), res) };
  const run = async (list, i = 0) => list[i]?.({}, res, () => run(list, i + 1));
  await run(handlers.get("GET /api/admin/platform-config"));
  assert.equal(res.headers["Cache-Control"], "no-store");
  const view = res.body;
  assert.ok(!JSON.stringify(view).includes(SECRET), "no secret value in what the console reads");
  const secrets = view.deployment.find((g) => g.area === "secrets").items;
  assert.deepEqual(secrets.find((s) => s.name === "MESH_KEY"), { name: "MESH_KEY", label: "Agent Mesh key", present: true, source: "deployment" });
  // Only what an administrator needs: no test switches, no internal listening address or port.
  assert.deepEqual(view.deployment.map((g) => g.area), ["identity", "sign-in", "address", "secrets"]);
  // The console's address, and where services outside the network call the app back (Front Door's, or the same).
  assert.deepEqual(view.deployment.find((g) => g.area === "address").items.map((i) => i.name), ["PUBLIC_HOSTNAME", "CALLBACK_HOSTNAME"]);
  assert.equal(view.signin.on, true);
  assert.deepEqual(view.signin.tenants, [{ id: HOME, own: true }, { id: PARTNER, own: false }]);
  // The deployment names Global Administrator for the partner: it never applies, and Admin offers only the read-only roles.
  assert.deepEqual([view.signin.defaultRole, view.signin.configuredRole, view.signin.external], [null, "Global Administrator", 1]);
  assert.ok(view.signin.roles.some((r) => r.id === "auditor") && !view.signin.roles.some((r) => ["global-admin", "general-manager", "operations-supervisor"].includes(r.id)), "only read-only roles are offered");
  assert.deepEqual(view.ai.search, { endpoint: "srch-test.search.windows.net", index: "knowledge" });
  // The routes are a Global Administrator's alone, reading included.
  assert.equal(readRuleFor("/api/admin/platform-config").permission, "*");
  for (const [method, p] of [["POST", "/api/admin/platform-config/check"], ["POST", "/api/admin/platform-config/restart"], ["DELETE", "/api/admin/platform-config/restart"]]) assert.equal(ruleFor(method, p).permission, "*");
});

test("a restart waits for the calls in progress, can be called off, and only the hosted app restarts itself", async () => {
  appRestart.hosted = () => false;
  assert.equal(appRestart.request().restarting, false);
  const exits = [];
  let inProgress = 1;
  Object.assign(appRestart, { hosted: () => true, pollMs: 10, delayMs: 10, exit: (code) => exits.push(code) });
  appRestart.countCallsWith(() => inProgress);
  const waiting = appRestart.request({ by: "Test Admin" });
  assert.equal(waiting.waiting, true);
  assert.match(waiting.message, /as soon as the call in progress has ended/);
  assert.equal(appRestart.cancel().requested, false);
  appRestart.request({ by: "Test Admin" });
  await new Promise((resolve) => setTimeout(resolve, 60));
  assert.deepEqual(exits, [], "no restart while a call is in progress");
  inProgress = 0;
  // The poll and the delay are 10 ms each: wait for the restart, up to two seconds while the machine is busy.
  for (let waited = 0; !exits.length && waited < 2000; waited += 20) await new Promise((resolve) => setTimeout(resolve, 20));
  assert.deepEqual(exits, [0]);
});
