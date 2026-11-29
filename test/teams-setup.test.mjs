// Admin › Microsoft Teams: the bot set in the app (its defaults are the deployment's, a saved bot applies at once and when
// the app starts), how it signs in (the app's managed identity, another one, or an app registration whose secret stays
// in the deployment), "Check the bot" and fixing its endpoint through Azure Resource Manager, the organisation's app
// catalog through Microsoft Graph only with a permission, the Teams app package, approval cards in a team channel, the
// email when nobody can be reached in Teams, reminders, the card's details, which AI agents chat in Teams, the test card
// and the routes' permissions. Azure, Graph and Teams are local stand-ins; nothing leaves this computer and the scratch
// files are deleted at the end.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";

for (const [key, value] of Object.entries({ ACS_ENDPOINT: "https://acs.example.invalid", VOICELIVE_ENDPOINT: "https://ai.example.invalid", EMBEDDING_ENDPOINT: "https://ai.example.invalid", SEARCH_ENDPOINT: "https://search.example.invalid", CHAT_DEPLOYMENT: "" })) process.env[key] ??= value;
for (const key of ["PUBLIC_HOSTNAME", "TEAMS_BOT_SECRET", "TEAMS_BOT_RESOURCE_ID", "AZURE_CLIENT_ID", "TEAMS_BOT_NAME", "D365_READ_URL"]) delete process.env[key];
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), "teams-setup-"));
const BOT = "b0b0b0b0-0000-4000-8000-000000000002";
const TENANT = "7e7e7e7e-0000-4000-8000-000000000002";
const RESOURCE = "/subscriptions/11111111-2222-4333-8444-555555555555/resourceGroups/rg-teams/providers/Microsoft.BotService/botServices/bot-qnbn";
const file = (name) => path.join(DIR, `${name}.json`);
Object.assign(process.env, {
  SETTINGS_FILE: file("settings"),
  TEAMS_FILE: file("teams"),
  ACCESS_FILE: file("access"),
  AGENT_ACCESS_FILE: file("agent-access"),
  DIRECTORY_FILE: file("directory"),
  DIRECTORY_SNAPSHOT_FILE: file("snapshot"),
  INDUSTRY_FILE: file("industry"),
  HUMAN_LOOP_FILE: file("human-loop"),
  QNBN_FILE: file("qnbn"),
  TEAMS_TEST: "on",
  TEAMS_BOT_ID: BOT,
  TEAMS_TENANT_ID: TENANT,
});
process.on("exit", () => fs.rmSync(DIR, { recursive: true, force: true }));
// Saved before the app starts: a valid name and resource ID are applied, an app ID that is not one is not.
fs.writeFileSync(process.env.SETTINGS_FILE, JSON.stringify({ version: 1, groups: { "teams.bot": { values: { botName: "bot-qnbn-workforce", resourceId: RESOURCE, appId: "not-an-app-id" } } } }));

const user = (key, id, name, upn) => ({ key, aad: id, name, upn, entry: { id, displayName: name, userPrincipalName: upn, mail: upn, jobTitle: "Manager", department: null, accountEnabled: true, userType: "Member" } });
const MARIAM = user("mariam", "aaaaaaaa-0000-4000-8000-000000000011", "Mariam Al-Sulaiti", "mariam@contoso.test");
const HAMAD = user("hamad", "aaaaaaaa-0000-4000-8000-000000000012", "Hamad Al-Kuwari", "hamad@contoso.test");
const FATIMA = user("fatima", "aaaaaaaa-0000-4000-8000-000000000013", "Fatima Al-Mansoori", "fatima@contoso.test");
const PEOPLE = [MARIAM, HAMAD, FATIMA];
fs.writeFileSync(process.env.DIRECTORY_SNAPSHOT_FILE, JSON.stringify({ version: 1, source: "snapshot", syncedAt: "2026-11-01T00:00:00.000Z", users: PEOPLE.map((p) => p.entry), groups: [] }));

// ---------- a Bot Connector stand-in ----------
const requests = [];
const server = http.createServer((req, res) => {
  let raw = "";
  req.on("data", (chunk) => (raw += chunk));
  req.on("end", () => {
    const body = raw ? JSON.parse(raw) : null;
    const route = decodeURIComponent(new URL(req.url, "http://stub").pathname);
    const n = requests.push({ method: req.method, route, body });
    const send = (data) => {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify(data));
    };
    const member = /\/members\/29:(.+)$/.exec(route);
    if (req.method === "GET" && member) return send({ id: `29:${member[1]}`, userPrincipalName: PEOPLE.find((x) => x.aad === member[1])?.upn });
    if (req.method === "GET" && /^\/v3\/teams\/.+\/conversations$/.test(route)) return send({ conversations: [{ id: TEAM.id, name: null }, { id: APPROVALS_CHANNEL, name: "Approvals" }] });
    if (req.method === "POST" && route === "/v3/conversations") return send({ id: `${body.channelData?.channel?.id};messageid=${n}`, activityId: `act-${n}` });
    send({ id: `act-${n}` });
  });
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
after(() => server.close());
const STUB = `http://127.0.0.1:${server.address().port}`;
const TEAM = { id: "19:general-ops@thread.tacv2", name: "Network Operations", aadGroupId: "99999999-0000-4000-8000-000000000002" };
const APPROVALS_CHANNEL = "19:approvals-ops@thread.tacv2";

const { config } = await import("../server/config.js");
const { settings } = await import("../server/settings.js");
const { directory } = await import("../server/directory.js");
const { access, readRuleFor, ruleFor } = await import("../server/access.js");
const { agentAccess } = await import("../server/agent-access.js");
const { teams, approvalMail } = await import("../server/teams.js");
const { approvalCard } = await import("../server/teams-cards.js");
const T = await import("../server/teams-setup.js");
const { applyTeamsSettings, deployedBot } = await import("../server/teams-settings.js");
const { setupView } = await import("../server/routes/teams-setup.js");
await directory.load();
await access.load();
await settings.load();
await agentAccess.load();
await teams.load();
const admin = { kind: "presenter", ...access.presenter() };
await access.assign({ principalType: "user", principalId: MARIAM.aad, roleId: "general-manager" }, admin);
await access.assign({ principalType: "user", principalId: HAMAD.aad, roleId: "operations-supervisor" }, admin);
await access.assign({ principalType: "user", principalId: FATIMA.aad, roleId: "auditor" }, admin);
await teams.updateSettings({ digest: false });
teams.start();

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
let seq = 0;
const personal = (p, extra) => ({ channelId: "msteams", serviceUrl: STUB, from: { id: `29:${p.aad}`, aadObjectId: p.aad, name: p.name }, recipient: { id: `28:${BOT}`, name: "bot" }, conversation: { id: `a:${p.aad}`, conversationType: "personal", tenantId: TENANT }, channelData: { tenant: { id: TENANT } }, ...extra });
const inChannel = (p, extra) => ({ channelId: "msteams", serviceUrl: STUB, from: { id: `29:${p.aad}`, aadObjectId: p.aad, name: p.name }, recipient: { id: `28:${BOT}`, name: "bot" }, conversation: { id: `${APPROVALS_CHANNEL};messageid=1`, conversationType: "channel", tenantId: TENANT }, channelData: { tenant: { id: TENANT }, team: TEAM, channel: { id: APPROVALS_CHANNEL } }, ...extra });
const message = (p, text) => personal(p, { type: "message", id: `m-${++seq}`, text });
const press = (activity, verb, data, replyToId = null) => ({ ...activity, type: "invoke", name: "adaptiveCard/action", id: `i-${++seq}`, replyToId, value: { action: { type: "Action.Execute", verb, data } } });
const WORDS = new Set(["text", "title", "value", "placeholder", "label"]);
const cardSays = (node) => (Array.isArray(node) ? node.flatMap(cardSays) : node && typeof node === "object" ? Object.entries(node).flatMap(([key, value]) => (typeof value === "string" ? (WORDS.has(key) ? [value] : []) : cardSays(value))) : []);
const activityOf = (r) => (r.route === "/v3/conversations" ? r.body.activity : r.body);
async function sent(from, test, what = "a message") {
  for (let waited = 0; waited < 6000; waited += 15) {
    const found = requests.slice(from).find((r) => r.method !== "GET" && activityOf(r)?.type === "message" && test(r));
    if (found) return found;
    await sleep(15);
  }
  throw new Error(`The bot sent no ${what}`);
}
const toChat = (p) => (r) => r.method === "POST" && r.route === `/v3/conversations/a:${p.aad}/activities`;
const toChannel = (r) => r.method === "POST" && r.route === "/v3/conversations" && r.body.channelData?.channel?.id === APPROVALS_CHANNEL;
async function ask(p, text) {
  const from = requests.length;
  const activity = message(p, text);
  await teams.receive(activity);
  const r = await sent(from, (x) => toChat(p)(x) && x.body.replyToId === activity.id, `answer to “${text}”`);
  return { summary: r.body.summary, card: cardSays(r.body.attachments[0].content) };
}
async function install(p) {
  const from = requests.length;
  await teams.receive(personal(p, { type: "installationUpdate", id: `u-${++seq}`, action: "add" }));
  return sent(from, toChat(p), "welcome");
}
async function request(amount, what) {
  return agentAccess.request({ kind: "tool", agent: "concierge", op: "fee.waive", what, amount });
}
const reset = async (...ids) => {
  for (const id of ids) await settings.reset(id);
};

// ---------- the bot ----------

test("the bot: the deployment's values are the defaults, a saved bot applies at once and when the app starts", async () => {
  const group = settings.view({ admin: true }).groups.find((g) => g.id === "teams.bot");
  assert.equal(group.area, "Microsoft Teams");
  assert.deepEqual(Object.fromEntries(group.fields.map((f) => [f.key, f.default])), { appId: BOT, auth: "managed-identity", tenantId: TENANT, botName: "bot-althuraya-workforce", resourceId: "" });
  assert.deepEqual(deployedBot(), { appId: BOT, auth: "managed-identity", tenantId: TENANT, botName: "bot-althuraya-workforce", resourceId: "" });
  assert.equal(config.teams.botName, "bot-qnbn-workforce", "saved before the app started: applied as it starts");
  assert.equal(config.teams.resourceId, RESOURCE);
  assert.equal(config.teams.botId, BOT, "a saved app ID that is not one is not applied");
  assert.equal(settings.view({ admin: false }).groups.some((g) => g.area === "Microsoft Teams"), false, "only a Global Administrator reads them");

  const appIdBefore = teams.appId;
  const other = "c0c0c0c0-0000-4000-8000-000000000003";
  await settings.save("teams.bot", { appId: other.toUpperCase() }, { name: "Admin" });
  assert.equal(config.teams.botId, other, "applied at once, as the app reads it");
  assert.ok(teams.enabled);
  assert.notEqual(teams.appId, appIdBefore, "another bot is another Teams app");
  assert.equal((await teams.authenticate("Bearer x.y.z", {})).ok, true, "test mode");
  await assert.rejects(settings.save("teams.bot", { appId: "bot-1" }), /Bot app ID: a GUID/);
  await assert.rejects(settings.save("teams.bot", { resourceId: "/subscriptions/x/bots/y" }), /Azure Bot resource ID/);
  await assert.rejects(settings.save("teams.bot", { auth: "app-registration", appId: "" }), /An app registration needs the bot app ID/);
  await settings.reset("teams.bot");
  assert.equal(config.teams.botId, BOT, "back to the deployment's");
  assert.equal(config.teams.botName, "bot-althuraya-workforce");

  const copy = { teams: { botId: BOT, tenantId: TENANT, botName: "x", test: false } };
  applyTeamsSettings(copy);
  assert.equal(copy.teams.auth, "managed-identity", "a saved bot is applied to whichever config asks");
});

test("how the bot signs in: the app's identity as before, another managed identity, or an app registration with the deployment's secret", async () => {
  const saved = { ...config.teams };
  const real = { ...T.probe };
  const asked = [];
  T.probe.token = async (scope) => (asked.push(scope), "app-token");
  T.probe.credential = (kind, options) => ({ getToken: async (scope) => (asked.push(`${kind}:${options.clientId}:${options.tenantId ?? ""}:${options.secret ? "secret" : ""}:${scope}`), { token: `${kind}-token`, expiresOnTimestamp: Date.now() + 3_600_000 }) });
  try {
    assert.equal(T.botSignIn().kind, "app");
    assert.equal(await T.botToken(), "app-token");
    process.env.AZURE_CLIENT_ID = "dddddddd-0000-4000-8000-000000000004";
    assert.equal(T.botSignIn().kind, "identity", "a bot app ID that is not the app's own identity: another managed identity");
    assert.equal(await T.botToken(), "identity-token");
    config.teams.auth = "app-registration";
    assert.deepEqual([T.botSignIn().kind, T.botSignIn().secret], ["secret", false]);
    await assert.rejects(T.botToken(), /TEAMS_BOT_SECRET is not in the deployment/);
    process.env.TEAMS_BOT_SECRET = "a-secret";
    assert.equal(await T.botToken(), "secret-token");
    assert.equal(await T.botToken(), "secret-token", "kept until it is about to expire");
    assert.deepEqual(asked, ["https://api.botframework.com/.default", `identity:${BOT}:::https://api.botframework.com/.default`, `secret:${BOT}:${TENANT}:secret:https://api.botframework.com/.default`]);
    const view = setupView({ id: MARIAM.aad, upn: MARIAM.upn, name: MARIAM.name });
    assert.deepEqual(view.bot.signIn.secret, { name: "TEAMS_BOT_SECRET", present: true, source: "deployment" }, "the secret is only ever present or missing, and where from");
    assert.ok(!JSON.stringify(view).includes("a-secret"));
  } finally {
    Object.assign(config.teams, saved);
    Object.assign(T.probe, real);
    delete process.env.AZURE_CLIENT_ID;
    delete process.env.TEAMS_BOT_SECRET;
  }
});

/** Azure Resource Manager, Resource Graph and Microsoft Graph stand-ins: { url, method, body } of every call. */
function azure(routes) {
  const calls = [];
  T.probe.fetch = async (url, init = {}) => {
    calls.push({ url: String(url), method: init.method ?? "GET", body: init.body ? JSON.parse(init.body) : null });
    const hit = routes.find(([test]) => test(String(url), init.method ?? "GET"));
    const [status, body] = hit ? hit[1](String(url), init) : [404, { error: { message: "Not found" } }];
    return { ok: status >= 200 && status < 300, status, text: async () => JSON.stringify(body), json: async () => body };
  };
  return calls;
}
const jwt = (claims) => `x.${Buffer.from(JSON.stringify(claims)).toString("base64url")}.y`;

test("Check the bot: its token and the Azure Bot read with the app's identity; a wrong endpoint is fixed when the identity may, else the exact command", async () => {
  const real = { ...T.probe };
  const host = config.publicHost;
  config.publicHost = "console.example.test";
  config.teams.test = false;
  config.hosted = true;
  T.probe.token = async (scope) => (scope.includes("botframework") ? jwt({ appid: BOT, tid: TENANT }) : "arm-token");
  const bot = { name: "bot-qnbn", sku: { name: "F0" }, properties: { displayName: "QNBN AI Workforce", endpoint: "https://old.example.test/api/teams/messages", msaAppId: BOT, msaAppType: "UserAssignedMSI", msaAppTenantId: TENANT, msaAppMSIResourceId: "/subscriptions/x/resourceGroups/rg/providers/Microsoft.ManagedIdentity/userAssignedIdentities/id", configuredChannels: ["msteams"], enabledChannels: ["msteams"], provisioningState: "Succeeded", luisAppIds: [], allSettings: null } };
  await settings.save("teams.bot", { resourceId: RESOURCE });
  let mayWrite = false;
  const calls = azure([
    [(u, m) => u.startsWith(`https://management.azure.com${RESOURCE}?`) && m === "GET", () => [200, bot]],
    [(u, m) => u.startsWith(`https://management.azure.com${RESOURCE}?`) && m === "PATCH", (_u, init) => (mayWrite ? [200, { ...bot, properties: { ...bot.properties, ...JSON.parse(init.body).properties } }] : [403, { error: { message: "AuthorizationFailed" } }])],
    [(u) => u.includes("/channels/MsTeamsChannel?"), () => [200, { properties: { properties: { isEnabled: true } } }]],
    [(u) => u.includes("/providers/Microsoft.Authorization/permissions?"), () => [200, { value: [{ actions: mayWrite ? ["Microsoft.BotService/*"] : ["*/read"], notActions: [] }] }]],
  ]);
  try {
    const check = await T.checkBot();
    const step = (key) => check.steps.find((s) => s.key === key);
    assert.equal(step("token").ok, true, step("token").detail);
    assert.equal(step("resource").detail, "bot-qnbn · F0");
    assert.equal(step("botEndpoint").ok, false);
    assert.match(step("botEndpoint").detail, /not to this app \(https:\/\/console\.example\.test\/api\/teams\/messages\)/);
    assert.deepEqual([step("botApp").ok, step("botType").ok, step("botTenant").ok, step("teams").ok], [true, true, true, true]);
    assert.equal(check.fix.can, false);
    assert.equal(check.fix.command, `az bot update --subscription 11111111-2222-4333-8444-555555555555 --resource-group rg-teams --name bot-qnbn --endpoint "https://console.example.test/api/teams/messages"`);
    await assert.rejects(T.fixEndpoint(), (error) => error.status === 409 && /may not change the bot/.test(error.message) && error.command === check.fix.command);

    mayWrite = true;
    assert.equal((await T.checkBot()).fix.can, true);
    const fixed = await T.fixEndpoint();
    assert.deepEqual(fixed, { changed: true, endpoint: "https://console.example.test/api/teams/messages", was: "https://old.example.test/api/teams/messages" });
    const patch = calls.findLast((c) => c.method === "PATCH");
    assert.equal(patch.body.properties.endpoint, "https://console.example.test/api/teams/messages");
    assert.equal(patch.body.properties.msaAppType, "UserAssignedMSI", "the rest of the bot is sent as it was");
    assert.ok(!("provisioningState" in patch.body.properties) && !("allSettings" in patch.body.properties), "never what Azure fills in itself, or nothing");
    assert.ok(calls.every((c) => c.method === "GET" || c.method === "PATCH"));

    bot.properties.msaAppType = "SingleTenant";
    const wrongType = await T.checkBot();
    assert.match(wrongType.steps.find((s) => s.key === "botType").detail, /Single tenant: the bot here signs in as the app's managed identity/);
  } finally {
    Object.assign(T.probe, real);
    config.publicHost = host;
    config.teams.test = true;
    config.hosted = false;
    await settings.reset("teams.bot");
  }
});

test("Check the bot: without its resource ID, Resource Graph finds it by its app ID; a bot the identity may not read says so", async () => {
  const real = { ...T.probe };
  T.probe.token = async () => "arm-token";
  const calls = azure([
    [(u, m) => u.includes("Microsoft.ResourceGraph/resources") && m === "POST", () => [200, { data: [{ id: RESOURCE, name: "bot-qnbn", resourceGroup: "rg-teams", subscriptionId: "11111111-2222-4333-8444-555555555555" }] }]],
    [(u) => u.startsWith(`https://management.azure.com${RESOURCE}?`), () => [403, { error: { message: "AuthorizationFailed" } }]],
  ]);
  try {
    await settings.save("teams.bot", { resourceId: "" });
    const found = await T.checkBot();
    assert.deepEqual(found.found.map((b) => b.id), [RESOURCE]);
    assert.match(calls[0].body.query, new RegExp(`'${BOT}'`), "found by the bot's own app ID");
    await settings.save("teams.bot", { resourceId: RESOURCE });
    const denied = await T.checkBot();
    assert.equal(denied.ok, false);
    assert.match(denied.steps.find((s) => s.key === "resource").detail, /may not read the bot \(HTTP 403\): give it Reader/);
  } finally {
    Object.assign(T.probe, real);
    await settings.reset("teams.bot");
  }
});

test("the organisation's app catalog is read from Microsoft Graph only with a permission the app's identity already has", async () => {
  const real = { ...T.probe };
  let roles = ["User.Read.All"];
  T.probe.token = async () => jwt({ roles });
  const calls = azure([[(u) => u.startsWith("https://graph.microsoft.com/v1.0/appCatalogs/teamsApps?"), () => [200, { value: [{ externalId: teams.appId, distributionMethod: "organization", displayName: "Al Thuraya AI Workforce", appDefinitions: [{ version: "1.0.1", publishingState: "published" }] }] }]]]);
  try {
    const app = { appId: teams.appId, name: "Al Thuraya AI Workforce", version: "1.0.2" };
    const none = await T.catalogCheck(app);
    assert.equal(none.state, "not-permitted");
    assert.match(none.how.join(" "), /Teams apps › Manage apps.*AppCatalog\.Read\.All/s);
    assert.equal(calls.length, 0, "without the permission it does not ask");
    roles = ["AppCatalog.Read.All"];
    const older = await T.catalogCheck(app);
    assert.equal(older.state, "older");
    assert.match(older.detail, /1\.0\.1 is in the organisation's app catalog \(published\): upload version 1\.0\.2/);
    assert.match(decodeURIComponent(calls[0].url), new RegExp(`externalId eq '${teams.appId}'`));
  } finally {
    Object.assign(T.probe, real);
  }
});

test("the Teams app: the branding's package until an administrator changes it, then a new version with the crest and their words", async () => {
  const before = teams.appPackage();
  assert.equal(teams.appPackage().manifest.version, before.manifest.version, "the same package, the same version");
  assert.equal(before.manifest.bots[0].botId, BOT);
  await settings.save("teams.app", { icon: "crest", shortDescription: "Approvals and alerts from QNBN's AI workforce", privacyUrl: "https://contoso.example/privacy" });
  const after = teams.appPackage();
  assert.notEqual(after.manifest.version, before.manifest.version);
  assert.notDeepEqual(after.icons.color, before.icons.color);
  assert.deepEqual([after.manifest.description.short, after.manifest.developer.privacyUrl, after.manifest.developer.termsOfUseUrl], ["Approvals and alerts from QNBN's AI workforce", "https://contoso.example/privacy", before.manifest.developer.termsOfUseUrl]);
  assert.deepEqual([...after.icons.outline.subarray(1, 4)].map((c) => String.fromCharCode(c)).join(""), "PNG");
  await assert.rejects(settings.save("teams.app", { termsUrl: "http://contoso.example/terms" }), /Terms of use: an https:\/\/ address/);
  await settings.reset("teams.app");
  assert.deepEqual(teams.appPackage().manifest.description, before.manifest.description);
});

// ---------- approvals ----------

test("nobody who may decide has the app in Teams: it waits in the app, or the approvers are emailed a link to decide there", async () => {
  const mails = [];
  const real = { ...approvalMail };
  approvalMail.allowed = () => true;
  approvalMail.send = async (m) => (mails.push(m), { status: "queued" });
  try {
    await request(300, "waive the late check-out fee for room 2105");
    await sleep(150);
    assert.equal(mails.length, 0, "by default it waits in the app");
    await settings.save("teams.approvals", { unreachable: "email" });
    const r = await request(250, "waive the parking fee for room 1203");
    for (let i = 0; i < 100 && mails.length < 2; i++) await sleep(20);
    assert.deepEqual(mails.map((m) => m.to.name).sort(), ["Hamad Al-Kuwari", "Mariam Al-Sulaiti"], "the people whose role may approve it");
    const m = mails.find((x) => x.to.name === "Mariam Al-Sulaiti");
    assert.equal(m.subject, "Waiting for your approval: Waive fees · QAR 250");
    assert.equal(m.heading, "An AI agent asks a person");
    assert.equal(m.blocks[0].text, "Mariam, this waits for your decision. Microsoft Teams could not reach you, so it comes by email.");
    assert.match(m.blocks.at(-1).text, /^Open it in Al Thuraya AI Workforce to approve or reject it: http:\/\/localhost:\d+\/\?view=access&section=agents$/);
    assert.ok(m.blocks.some((b) => b.type === "facts"));
    const logged = () => teams.view().log.some((e) => e.kind === "approval.emailed" && e.text.includes("Mariam Al-Sulaiti") && e.text.includes(r.opLabel));
  } finally {
    Object.assign(approvalMail, real);
    await reset("teams.approvals");
  }
});

test("approval cards in a team channel: everyone there sees it, only those whose role allows it decide, and every copy shows the outcome", async () => {
  for (const p of PEOPLE) await install(p);
  await teams.receive({ type: "installationUpdate", id: `t-${++seq}`, action: "add", channelId: "msteams", serviceUrl: STUB, from: { id: `29:${MARIAM.aad}`, aadObjectId: MARIAM.aad, name: MARIAM.name }, recipient: { id: `28:${BOT}` }, conversation: { id: TEAM.id, conversationType: "channel", tenantId: TENANT }, channelData: { tenant: { id: TENANT }, team: TEAM, channel: { id: TEAM.id } } });
  const { channels } = await teams.channelsOf(TEAM.aadGroupId);
  assert.deepEqual(channels.map((c) => c.name), ["General", "Approvals"]);
  await assert.rejects(settings.save("teams.approvals", { deliver: "channel" }), /Team: the team the approval cards go to/);
  await settings.save("teams.approvals", { deliver: "channel", team: TEAM.aadGroupId, channel: APPROVALS_CHANNEL });
  assert.deepEqual(teams.approvalChannel(), { ok: true, team: teams.approvalChannel().team, channelId: APPROVALS_CHANNEL, name: "Network Operations › Approvals" });
  try {
    let from = requests.length;
    const r = await request(400, "waive the minibar charge for room 1507");
    const post = await sent(from, toChannel, "channel card");
    assert.equal(post.body.activity.summary, "An AI agent asks a person: Waive fees · QAR 400");
    assert.ok(cardSays(post.body.activity.attachments[0].content).includes("Approve"), "the buttons show to everyone in the channel");
    await sleep(100);
    assert.equal(requests.slice(from).filter((x) => toChat(MARIAM)(x) || toChat(HAMAD)(x)).length, 0, "nobody's own chat with “a team channel”");
    const activityId = `act-${requests.indexOf(post) + 1}`;

    const refused = await teams.receive(press(inChannel(FATIMA, {}), "approve", { ref: `request:${r.id}` }, activityId));
    assert.match(cardSays(refused.body.value).join(" "), /You can't approve this one: Fatima Al-Mansoori doesn't have the “Approve and reject” permission/);
    assert.equal(agentAccess.get(r.id).status, "pending", "a refusal changes nothing");

    from = requests.length;
    const decided = await teams.receive(press(inChannel(MARIAM, {}), "approve", { ref: `request:${r.id}`, comment: "Fine" }, activityId));
    assert.ok(cardSays(decided.body.value).some((t) => /Approved by Mariam Al-Sulaiti/.test(t)));
    assert.equal(agentAccess.get(r.id).status, "approved");
    const update = await sent(from, (x) => x.method === "PUT" && x.route === `/v3/conversations/${APPROVALS_CHANNEL};messageid=${requests.indexOf(post) + 1}/activities/${activityId}`, "the channel card's update");
    assert.equal(update.body.summary, "Approved: Waive fees · QAR 400", "the card pressed in a channel updates for everyone");

    await settings.save("teams.approvals", { deliver: "both" });
    from = requests.length;
    await request(350, "waive the spa fee for room 1203");
    await sent(from, toChannel, "channel card");
    await sent(from, toChat(MARIAM), "Mariam's card");
  } finally {
    await reset("teams.approvals");
  }
});

test("reminders: a new copy of a card still waiting, to whoever got it, as many times as set", async () => {
  await settings.save("teams.approvals", { remindAfter: 30, reminders: 1 });
  try {
    let from = requests.length;
    await request(150, "waive the late check-out fee for room 909");
    await sent(from, toChat(MARIAM), "approval card");
    assert.equal(await teams.remindApprovals(Date.now() + 10 * 60_000), 0, "not yet");
    from = requests.length;
    assert.ok((await teams.remindApprovals(Date.now() + 31 * 60_000)) >= 1);
    const reminder = await sent(from, (x) => toChat(MARIAM)(x) && x.body.summary.startsWith("Reminder · ") && x.body.summary.endsWith("QAR 150"), "reminder");
    assert.equal(reminder.body.summary, "Reminder · An AI agent asks a person: Waive fees · QAR 150");
    assert.ok(cardSays(reminder.body.attachments[0].content).includes("Reminder: still waiting for a decision after 31 minutes"));
    assert.equal(await teams.remindApprovals(Date.now() + 120 * 60_000), 0, "once, as set");
  } finally {
    await reset("teams.approvals");
  }
});

test("the card shows the details an administrator chose", async () => {
  const CTX = { product: "QNBN AI Workforce", organisation: "QNBN", brand: "QNBN", logo: null, photo: () => null, url: (p) => p };
  const model = { ref: "mission:WF-1A2B3C", kind: "mission", missionId: "WF-1A2B3C", kicker: "Purchase order approval", title: "PO-1 · QAR 650", agent: { key: "finance", name: "Amira", title: "Finance Agent" }, ask: "Asks you to approve", facts: [["Amount", "QAR 650"]], checks: [{ ok: true, label: "Budget", detail: "OK" }], why: "Contracted rate", risks: ["New partner"], valueAtStake: "QAR 6,000", status: "pending", links: { app: "/?mission=WF-1A2B3C" } };
  const all = cardSays(approvalCard(CTX, model, { canDecide: true }));
  const some = cardSays(approvalCard(CTX, model, { canDecide: true, show: ["facts", "links"] }));
  for (const words of ["Amount", "Approve", "Open the mission"]) assert.ok(some.includes(words), words);
  for (const words of ["Checks", "**Why:** Contracted rate", "Add a comment (optional)", "**Amira** · Finance Agent"]) assert.ok(all.includes(words) && !some.includes(words), words);
  await assert.rejects(settings.save("teams.approvals", { details: ["facts", "photos"] }), /The card shows: photos not among the choices/);
});

// ---------- the AI agents, the test card ----------

test("which AI agents people chat with in Teams: an agent not chosen says so, and with the agents off the welcome says nothing about them", async () => {
  await settings.save("teams.agents", { who: "chosen", agents: ["frontoffice"] });
  try {
    const layla = await ask(HAMAD, "Layla");
    assert.equal(layla.summary, "Layla doesn't chat in Teams here");
    const roster = await ask(HAMAD, "who's on duty?");
    assert.match(roster.summary, /^Who's on duty: \d of 1 AI agents$/);
    const refused = await teams.receive(press(personal(HAMAD, {}), "agent", { agent: "concierge" }));
    assert.equal(cardSays(refused.body.value)[1], "Layla doesn't chat in Teams here");
    await assert.rejects(settings.save("teams.agents", { agents: [] }), /Which agents: choose at least one/);
    await settings.save("teams.agents", { enabled: false });
    assert.equal((await ask(HAMAD, "who's on duty?")).summary, "The AI agents don't chat in Teams here");
    const help = await ask(HAMAD, "help");
    assert.ok(help.card.includes("I bring the AI workforce to Teams: decide approvals right here, get alerts when a mission needs a person or completes, a VIP arrival brief, a daily digest, and answers to your questions."));
    assert.ok(!help.card.some((t) => t.startsWith("Talk to an AI agent")) && !help.card.includes("Who's on duty"));
  } finally {
    await reset("teams.agents");
  }
});

test("Send me a test card: to the Global Administrator's own chat with the bot, or how to start one", async () => {
  const from = requests.length;
  const ok = await teams.sendTestCardTo({ id: MARIAM.aad, upn: MARIAM.upn, name: MARIAM.name });
  assert.equal(ok.sent, true);
  const card = await sent(from, toChat(MARIAM), "test card");
  assert.equal(card.body.summary, "Microsoft Teams is connected");
  const none = await teams.sendTestCardTo({ id: "eeeeeeee-0000-4000-8000-000000000005", upn: "nobody@contoso.test", name: "Nobody" });
  assert.deepEqual([none.sent, none.noChat], [false, true]);
  assert.match(none.detail, /You have no chat with the bot in Teams yet/);
  assert.equal(none.link, `https://teams.microsoft.com/l/chat/0/0?users=28:${BOT}&message=help`);
});

test("the routes are the Global Administrator's alone, and the status shows no secret", () => {
  assert.equal(readRuleFor("/api/teams-setup").permission, "integrations.manage");
  assert.equal(readRuleFor("/api/teams-setup/icons/color.png").permission, "integrations.manage");
  assert.equal(ruleFor("POST", "/api/teams-setup/check").permission, "integrations.manage");
  assert.equal(ruleFor("POST", "/api/teams-setup/test-card").permission, "integrations.manage");
  assert.equal(ruleFor("POST", "/api/teams-setup/endpoint").permission, "*");
  const manager = { kind: "teams", id: MARIAM.aad, name: MARIAM.name, upn: MARIAM.upn, user: directory.user(MARIAM.aad) };
  assert.equal(access.check(manager, "integrations.manage").ok, false, "a General Manager may not");
  assert.equal(access.check(admin, "*").ok, true);
  const view = setupView(manager);
  assert.equal(view.me.hasChat, true);
  assert.deepEqual(view.agents.map((a) => a.key).slice(0, 2), ["concierge", "frontoffice"]);
  assert.equal(view.approvals.deliver, "personal");
  assert.equal(view.bot.signIn.secret, null);
});
