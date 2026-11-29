// Going live: the console as a customer's own deployment. People sign in with Microsoft Entra ID and are known by their
// object ID; roles reach them directly or through a group (the directory, the sign-in's groups claim or Microsoft Graph);
// nothing is read without a role; the leaders' dashboards (Network today's CEO, CTO and planning tabs) can be renamed and
// are restricted to their own permission, data and AI answers included; changing the industry takes two steps; the
// Dynamics 365 and Fabric connections are set up in the app; the demo tools can be turned off.
// Nothing here reaches Azure: Graph and the connection tests are stubbed, every file is a temporary one.
import { test, mock } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

for (const [key, value] of Object.entries({ ACS_ENDPOINT: "https://acs.example.invalid", VOICELIVE_ENDPOINT: "https://ai.example.invalid", EMBEDDING_ENDPOINT: "https://ai.example.invalid", SEARCH_ENDPOINT: "https://search.example.invalid", CHAT_DEPLOYMENT: "" })) process.env[key] ??= value;
const tmp = (name) => path.join(os.tmpdir(), `prod-access-${process.pid}-${name}.json`);
const FILES = { ACCESS_FILE: tmp("access"), DASHBOARDS_FILE: tmp("dashboards"), PLATFORM_FILE: tmp("platform"), INTEGRATIONS_FILE: tmp("integrations"), DIRECTORY_FILE: tmp("directory"), DIRECTORY_SNAPSHOT_FILE: tmp("snapshot"), INDUSTRY_FILE: tmp("industry") };
Object.assign(process.env, FILES, { ACCESS_REQUIRE_SIGN_IN: "on", AUTH_SIGN_IN: "required", PUBLIC_HOSTNAME: "console.example.test", AZURE_CLIENT_ID: "11111111-2222-3333-4444-555555555555" });
delete process.env.DEMO_TOOLS;
process.on("exit", () => {
  for (const f of Object.values(FILES)) fs.rmSync(f, { force: true });
});

const TENANT = "d3d3d3d3-d3d3-4d3d-8d3d-d3d3d3d3d3d3";
const CEO = "aaaaaaaa-0000-4000-8000-000000000001";
const OPERATOR = "aaaaaaaa-0000-4000-8000-000000000002";
const NOBODY = "aaaaaaaa-0000-4000-8000-000000000003";
const NEWCOMER = "aaaaaaaa-0000-4000-8000-000000000004";
const LEADERSHIP = "bbbbbbbb-0000-4000-8000-000000000001";
const ENGINEERING = "bbbbbbbb-0000-4000-8000-000000000002";
const user = (id, name, upn) => ({ id, displayName: name, userPrincipalName: upn, mail: upn, jobTitle: null, department: null, accountEnabled: true, userType: "Member" });
fs.writeFileSync(
  FILES.DIRECTORY_SNAPSHOT_FILE,
  JSON.stringify({
    version: 1,
    source: "snapshot",
    syncedAt: "2026-11-01T00:00:00.000Z",
    users: [user(CEO, "Mariam Al-Kuwari", "ceo@contoso.test"), user(OPERATOR, "Omar Haddad", "noc@contoso.test"), user(NOBODY, "Nadia Saleh", "nadia@contoso.test")],
    groups: [
      { id: LEADERSHIP, displayName: "Leadership", memberIds: [CEO], kind: "Security", securityEnabled: true },
      { id: ENGINEERING, displayName: "Engineering leads", memberIds: [], kind: "Security", securityEnabled: true },
    ],
  }),
);

const { config, applyIntegration, integrationValues } = await import("../server/config.js");
const { directory } = await import("../server/directory.js");
const { access, authorize, authorizeRead, checkRole, PERMISSION, readRuleFor, ruleFor } = await import("../server/access.js");
const { dashboards } = await import("../server/dashboards.js");
const { people } = await import("../server/entra-people.js");
const { industry } = await import("../server/industry.js");
const { platformSettings, DEMO_ROUTES } = await import("../server/platform-settings.js");
const { checkValues, integrationSettings } = await import("../server/integration-settings.js");
const { loadNoc } = await import("../server/noc/registry.js");
const { TELECOM_HANDLERS } = await import("../server/assistant-telecom.js");
await directory.load();
await access.load();
await dashboards.load();
await industry.load();
await platformSettings.load();
await integrationSettings.load();
await loadNoc();
const admin = { kind: "presenter", ...access.presenter() };
await access.assign({ principalType: "group", principalId: LEADERSHIP, roleId: "dashboard-executive" }, admin);
await access.assign({ principalType: "group", principalId: ENGINEERING, roleId: "dashboard-technology" }, admin);
await access.assign({ principalType: "user", principalId: OPERATOR, roleId: "operations-supervisor" }, admin);

/** Easy Auth's headers for a person who signed in (claims as the sign-in carried them). */
const principal = ({ upn, name, oid, groups = null }) => {
  const claims = [{ typ: "name", val: name }, { typ: "http://schemas.microsoft.com/identity/claims/objectidentifier", val: oid }, { typ: "http://schemas.microsoft.com/identity/claims/tenantid", val: TENANT }, ...(groups ?? []).map((g) => ({ typ: "groups", val: g }))];
  return { "x-ms-client-principal-name": upn, "x-ms-client-principal": Buffer.from(JSON.stringify({ auth_typ: "aad", claims })).toString("base64"), "x-ms-client-principal-idp": "aad" };
};
const request = (headers = {}, pathname = "/api/config", method = "GET") => {
  const h = Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]));
  return { method, path: pathname, headers: h, get: (name) => h[name.toLowerCase()] };
};
const response = () => ({ statusCode: 200, body: null, status(code) {
  this.statusCode = code;
  return this;
}, json(body) {
  this.body = body;
  return this;
} });
/** What the read guard does with a GET: "next" when it lets it through, else the refusal. */
async function read(headers, pathname) {
  const res = response();
  let passed = false;
  await authorizeRead(request(headers, pathname), res, () => {
    passed = true;
  });
  return passed ? "next" : { status: res.statusCode, ...res.body };
}
const ceo = principal({ upn: "ceo@contoso.test", name: "Mariam Al-Kuwari", oid: CEO });
const operator = principal({ upn: "noc@contoso.test", name: "Omar Haddad", oid: OPERATOR });
const nobody = principal({ upn: "nadia@contoso.test", name: "Nadia Saleh", oid: NOBODY });

test("a signed-in person is known by their Microsoft Entra object ID, also before the directory has them", () => {
  const known = access.identity(request(ceo));
  assert.equal(known.kind, "signed-in");
  assert.equal(known.id, CEO);
  assert.equal(known.name, "Mariam Al-Kuwari");
  const fresh = access.identity(request(principal({ upn: "new@contoso.test", name: "Newly Hired", oid: NEWCOMER })));
  assert.equal(fresh.id, NEWCOMER, "not in the directory yet: their object ID, so roles assigned to them apply at once");
  assert.equal(fresh.name, "Newly Hired");
  const me = access.me(known);
  assert.equal(me.account.kind, "person", "the account menu shows whoever signed in, not the demo's presenter");
  assert.equal(me.account.name, "Mariam Al-Kuwari");
  assert.match(me.account.photo, /^\/api\/access\/me\/photo/);
  // Signing out goes through the app (/signing-out records it in the audit log, then Microsoft Entra ID's sign-out).
  assert.equal(me.signOutUrl, "/signing-out");
  assert.equal(me.signInUrl, null);
});

test("roles assigned to a group reach its members: through the directory, the sign-in's groups claim or Microsoft Graph", async () => {
  assert.ok(access.effective(access.identity(request(ceo))).permissions.has("dashboard.executive"), "a member of Leadership in the directory");
  const claimed = access.identity(request(principal({ upn: "new@contoso.test", name: "Newly Hired", oid: NEWCOMER, groups: [LEADERSHIP.toUpperCase()] })));
  const eff = access.effective(claimed);
  assert.ok(eff.permissions.has("dashboard.executive"), "the sign-in carried the group");
  assert.match(eff.roles[0].via, /^Group · Leadership$/);
  assert.equal(access.effective(access.identity(request(operator))).permissions.has("dashboard.executive"), false, "Operations Supervisor has no leader's dashboard");

  // Microsoft Graph, read with the app's identity, has the last word: nested groups included, and a removal counts.
  people.clear();
  const calls = [];
  people.token = async () => "app-token";
  people.fetch = async (url) => {
    calls.push(url);
    // Graph's shape: every membership typed; a directory role (or administrative unit) is no group and doesn't count.
    if (url.includes(`/users/${NEWCOMER}/transitiveMemberOf`)) return Response.json({ value: [{ "@odata.type": "#microsoft.graph.directoryRole", id: LEADERSHIP }, { "@odata.type": "#microsoft.graph.group", id: ENGINEERING }] });
    if (url.includes(`/users/${NEWCOMER}?`)) return Response.json({ id: NEWCOMER, displayName: "Newly Hired", jobTitle: "Chief Technology Officer" });
    if (url.includes(`/users/${NEWCOMER}/photos/240x240/$value`)) return new Response(Buffer.from([0xff, 0xd8, 0xff, 0xe0]), { headers: { "content-type": "image/jpeg" } });
    return new Response(null, { status: 404 });
  };
  try {
    await people.ensure(claimed);
    assert.ok(calls.every((u) => u.startsWith("https://graph.microsoft.com/v1.0/users/")));
    const live = access.effective(claimed);
    assert.ok(live.permissions.has("dashboard.technology"), "Graph says Engineering leads");
    assert.equal(live.permissions.has("dashboard.executive"), false, "and no longer Leadership: the claim from the sign-in is older");
    assert.equal(access.me(access.identity(request(principal({ upn: "new@contoso.test", name: "Newly Hired", oid: NEWCOMER })))).account.title, "Chief Technology Officer");
    const photo = await people.photo(NEWCOMER);
    assert.equal(photo.contentType, "image/jpeg");
    assert.equal(await people.photo(NOBODY), null, "no photo: initials");

    // Graph refuses the app's identity (no grant yet): it stops asking for a while and roles fall back to the rest.
    people.clear();
    calls.length = 0;
    people.fetch = async (url) => {
      calls.push(url);
      return Response.json({ error: { code: "Authorization_RequestDenied" } }, { status: 403 });
    };
    assert.equal(await people.refreshGroups(NEWCOMER), null);
    assert.ok(people.status().denied, "the refusal is reported");
    assert.equal(await people.photo(NEWCOMER), null);
    assert.equal(calls.length, 1, "no more calls while refused");
    assert.ok(access.effective(claimed).permissions.has("dashboard.executive"), "back to the groups claim");
  } finally {
    people.clear();
  }
});

test("no role, no data: every API read needs a role; one's own access, photo and the console's look stay open", async () => {
  const someone = access.identity(request(nobody));
  assert.equal(checkRole(someone).ok, false);
  assert.equal(access.me(someone).noAccess, true, "the console says so instead of opening");
  const refused = await read(nobody, "/api/config");
  assert.equal(refused.status, 403);
  assert.equal(refused.reason, "norole");
  assert.equal(await read(nobody, "/api/access/me"), "next");
  assert.equal(await read(nobody, "/api/access/me/photo"), "next");
  assert.equal(await read(nobody, "/api/branding"), "next");
  assert.equal(await read({}, "/api/config").then((r) => r.reason), "signin", "nobody signed in");
  assert.equal(await read(operator, "/api/config"), "next");
  assert.equal(access.me(access.identity(request(operator))).noAccess, false);
});

test("the leaders' dashboards: restricted to their permission (data and AI answers too), renamed everywhere at once", async () => {
  assert.equal(readRuleFor("/api/noc/executive").permission, "dashboard.executive");
  assert.equal(readRuleFor("/api/noc/boardpack").permission, "dashboard.executive");
  assert.equal(readRuleFor("/api/noc/technology").permission, "dashboard.technology");
  assert.equal(readRuleFor("/api/noc/planning/summary").permission, "dashboard.planning");
  assert.equal(readRuleFor("/api/noc/planning/report").permission, "dashboard.planning", "the report opens with the planning summary");
  assert.equal(readRuleFor("/api/noc/no-such-page").permission, "*", "a path no NOC route has: refused, not open to every role");
  assert.equal(readRuleFor("/api/noc/alarms").permission, "view.operations", "the NOC's own pages: Dashboards and operations");
  assert.equal(ruleFor("POST", "/api/noc/executive/brief").permission, "dashboard.executive");

  assert.equal(await read(ceo, "/api/noc/executive"), "next");
  const denied = await read(operator, "/api/noc/executive");
  assert.equal(denied.status, 403);
  assert.equal(denied.permission, "dashboard.executive");
  assert.equal(denied.permissionLabel, "CEO dashboard");

  // Ask and the AI Orchestrator: the CEO's and the CTO's views only for those whose role opens them.
  const ask = (view, can) => TELECOM_HANDLERS.query_network({ view }, { can, cite: () => 1, data: (t) => t, remaining: () => 30_000 });
  for (const view of ["executive", "board_pack", "technology"]) {
    const refused = await ask(view, () => false);
    assert.ok(refused.error, `${view} refused`);
    assert.match(refused.error, /dashboard/);
  }

  // Renamed: the tab, its permission and its role follow; open: Dashboards and operations is enough.
  const saved = await dashboards.save({ tabs: { executive: { label: "Managing Director", restricted: true }, technology: { restricted: false } } }, admin);
  assert.equal(saved.pages[0].tabs.find((t) => t.id === "executive").label, "Managing Director");
  assert.equal(PERMISSION["dashboard.executive"].label, "Managing Director dashboard");
  assert.equal(access.role("dashboard-executive").name, "Managing Director dashboard");
  assert.equal(readRuleFor("/api/noc/technology").permission, "view.operations");
  assert.equal(await read(operator, "/api/noc/technology"), "next");
  await assert.rejects(dashboards.save({ tabs: { executive: { label: "Network operations board" } } }, admin), /same name/);
  await assert.rejects(dashboards.save({ tabs: { executive: { label: "<script>" } } }, admin), /1 to 40 letters/);
  await assert.rejects(dashboards.save({ tabs: { finance: { label: "Finance" } } }, admin), /Unknown dashboard tab/);
  await dashboards.reset(admin);
  assert.equal(access.role("dashboard-executive").name, "CEO dashboard");
  assert.equal(readRuleFor("/api/noc/technology").permission, "dashboard.technology");
});

test("changing the industry: Global Administrators only, allowed first for a while, confirmed by name, locked again after", async () => {
  assert.equal(industry.changeStatus().allowed, false, "locked by default");
  assert.equal(industry.changeStatus().enabled, false, "and turned off for the deployment by default");
  assert.equal(ruleFor("POST", "/api/industry/change").permission, "*");
  assert.equal(ruleFor("POST", "/api/industry/switching").permission, "*");
  assert.equal(ruleFor("POST", "/api/industry/apply").permission, "*");
  assert.equal(access.check(access.identity(request(operator)), "*").ok, false);
  assert.equal(access.check(admin, "*").ok, true);
  assert.equal(PERMISSION["admin.industry"], undefined, "no longer a permission a custom role can hold");

  // Turned off for the deployment, nothing can be allowed; turned on, the two steps follow.
  await assert.rejects(industry.allowChange(true, { minutes: 30, by: admin.name }), (e) => e.status === 423 && /turned off for this deployment/.test(e.message));
  const on = await industry.setSwitching(true, { by: admin.name });
  assert.deepEqual([on.enabled, on.enabledBy, on.allowed], [true, admin.name, false], "on, but still locked until allowed");
  const allowed = await industry.allowChange(true, { minutes: 30, by: admin.name });
  assert.equal(allowed.allowed, true);
  assert.ok(Math.abs(Date.parse(allowed.until) - (Date.now() + 30 * 60_000)) < 5_000);
  const telecom = industry.pack("telecom");
  assert.equal(industry.confirms(telecom, telecom.name.toUpperCase()), true);
  assert.equal(industry.confirms(telecom, "tele"), false);
  assert.equal(industry.confirms(telecom, ""), false);
  await assert.rejects(industry.allowChange(true, { minutes: 600 }), /5 to 120 minutes/);

  mock.timers.enable({ apis: ["Date"], now: Date.now() + 31 * 60_000 });
  try {
    assert.equal(industry.changeStatus().allowed, false, "it locks itself after the time allowed");
  } finally {
    mock.timers.reset();
  }
  await industry.allowChange(true, { minutes: 15, by: admin.name });
  const locked = await industry.allowChange(false, { by: admin.name, reason: "Locked after the switch to Telecommunications" });
  assert.equal(locked.allowed, false);
  assert.equal(locked.last.reason, "Locked after the switch to Telecommunications");
  assert.equal(JSON.parse(fs.readFileSync(FILES.INDUSTRY_FILE, "utf8")).change.allowed, false, "kept across restarts");

  // Turning industry changes off again closes an open window at once.
  await industry.allowChange(true, { minutes: 15, by: admin.name });
  const off = await industry.setSwitching(false, { by: admin.name });
  assert.deepEqual([off.enabled, off.allowed], [false, false]);
  assert.match(off.last.reason, /turned off for the deployment/);
  assert.equal(JSON.parse(fs.readFileSync(FILES.INDUSTRY_FILE, "utf8")).switching.enabled, false, "kept across restarts");
});

test("integrations: Dynamics 365 and Fabric set up in the app, checked, tested with the app's identity, applied at start", async () => {
  assert.equal(checkValues("dynamics", { service: "https://contoso.crm4.dynamics.com/" }).service, "https://contoso.crm4.dynamics.com");
  assert.throws(() => checkValues("dynamics", { service: "https://contoso.example.com" }), /environment URL/);
  assert.throws(() => checkValues("dynamics", { handoffs: "contactCenter" }), /need its environment URL/);
  assert.throws(() => checkValues("fabric", { queryUri: "https://trd-1.z5.kusto.fabric.microsoft.com" }), /go together/);
  assert.throws(() => checkValues("fabric", { queryUri: "https://evil.example.com", database: "Ops" }), /query URI/);

  integrationSettings.probe.dynamics = async (url) => {
    if (url.includes("refused")) throw Object.assign(new Error("HTTP 403 Forbidden"), { status: 403 });
    return { UserId: "app-user-1" };
  };
  integrationSettings.probe.fabric = async () => [{ ok: 1 }];
  const tested = await integrationSettings.test("dynamics", { service: "https://contoso.crm.dynamics.com", sales: "https://refused.crm.dynamics.com" });
  assert.equal(tested.ok, false);
  assert.equal(tested.checks.find((c) => c.url.includes("contoso")).ok, true);
  assert.match(tested.checks.find((c) => c.url.includes("refused")).advice, /Application users.*11111111-2222-3333-4444-555555555555/);
  assert.equal((await integrationSettings.test("fabric", { queryUri: "https://trd-1.z5.kusto.fabric.microsoft.com", database: "NetworkOps" })).ok, true);

  const view = await integrationSettings.save("dynamics", { service: "https://contoso.crm4.dynamics.com", handoffs: "service" }, admin);
  assert.equal(view.dynamics.pending, true, "saved: waits for the restart");
  assert.equal(view.dynamics.fields.find((f) => f.key === "service").saved, "https://contoso.crm4.dynamics.com");
  assert.deepEqual(await integrationSettings.apply(), { restarting: false, message: "Saved. Restart the app on this computer to use the new connections." }, "a laptop copy is restarted by whoever runs it");
  // Hosted (or INTEGRATIONS_RESTART=on), applying restarts the app: never while it would end a call.
  const exits = [];
  const exit = integrationSettings.exit;
  integrationSettings.exit = (code) => exits.push(code);
  process.env.INTEGRATIONS_RESTART = "on";
  try {
    await assert.rejects(integrationSettings.apply({ busy: () => 2 }), (e) => e.status === 409 && /2 calls are in progress/.test(e.message));
    assert.equal(integrationSettings.view().restart.at, null, "no restart scheduled");
  } finally {
    delete process.env.INTEGRATIONS_RESTART;
    integrationSettings.exit = exit;
  }
  assert.deepEqual(exits, []);

  // The next start: config.js puts the saved connection in place of the deployment's.
  const script = `const { config, APPLIED_INTEGRATIONS } = await import(${JSON.stringify(pathToFileURL(path.join(import.meta.dirname, "..", "server", "config.js")).href)}); console.log(JSON.stringify({ service: config.dynamics.service, handoffs: config.dynamics.handoffs, sales: config.dynamics.sales, applied: Boolean(APPLIED_INTEGRATIONS.dynamics), fabric: APPLIED_INTEGRATIONS.fabric }));`;
  const out = JSON.parse(execFileSync(process.execPath, ["--input-type=module", "-e", script], { env: { ...process.env, D365_SERVICE_URL: "https://deployed.crm.dynamics.com", D365_SALES_URL: "https://deployed-sales.crm.dynamics.com" }, encoding: "utf8" }).trim().split("\n").at(-1));
  assert.deepEqual(out, { service: "https://contoso.crm4.dynamics.com", handoffs: "service", sales: "", applied: true, fabric: null });

  const target = { dynamics: {}, fabric: { databases: {}, databaseIds: {} } };
  applyIntegration("fabric", { queryUri: "https://trd-1.z5.kusto.fabric.microsoft.com/", database: "Ops", databaseTelecom: "NetworkOps" }, target);
  assert.equal(target.fabric.queryUri, "https://trd-1.z5.kusto.fabric.microsoft.com");
  assert.equal(target.fabric.databases.telecom, "NetworkOps");
  assert.equal(integrationValues("fabric", target).databaseTelecom, "NetworkOps");

  const back = await integrationSettings.reset("dynamics");
  assert.equal(back.dynamics.savedAt, null);
  assert.equal(config.access.requireSignIn, true);
});

test("demo tools: on by default, off for a customer's deployment (DEMO_TOOLS=off or Admin › Platform)", async () => {
  assert.equal(platformSettings.demoTools(), true);
  assert.ok(DEMO_ROUTES.some((p) => p.test("/api/network/simulate")) && DEMO_ROUTES.some((p) => p.test("/api/booth/reset")));
  assert.equal(DEMO_ROUTES.some((p) => p.test("/api/demo/reset")), false, "a production system has no demo reset at all");
  assert.equal(ruleFor("POST", "/api/demo/reset").permission, "*", "no route and no permission: nobody but a Global Administrator could even be checked");
  assert.equal(DEMO_ROUTES.some((p) => p.test("/api/network/analyze")), false, "the AI's analysis is not a demo tool");
  assert.ok(DEMO_ROUTES.some((p) => p.test("/api/inbox/test")), "test emails are refused while the demo tools are off, whatever INBOX_TEST says");
  const { view, changed } = await platformSettings.save({ demoTools: false }, admin);
  assert.equal(changed, true);
  assert.equal(view.demoTools, false);
  assert.equal(view.demoToolsSource, "admin");
  assert.equal(ruleFor("PUT", "/api/admin/platform").permission, "*", "Global Administrators only");
  await assert.rejects(platformSettings.save({ demoTools: "no" }, admin), /true or false/);
  await platformSettings.save({ demoTools: true }, admin);
});

test("coverage: routes kept for the Global Administrator on purpose aren't reported as gaps; a route with no rule is", async () => {
  const { default: express } = await import("express");
  const app = express();
  const done = (_req, res) => res.end();
  app.post("/api/industry/change", done);
  app.put("/api/admin/platform", done);
  app.put("/api/integrations/settings/:kind", done);
  app.post("/api/integrations/settings/:kind/test", done);
  app.post("/api/nothing-maps-this", done);
  const warn = mock.method(console, "warn", () => {});
  try {
    const coverage = access.measure(app);
    assert.deepEqual(coverage.unmapped, ["POST /api/nothing-maps-this"]);
    assert.deepEqual(coverage.globalAdmin, ["POST /api/industry/change", "PUT /api/admin/platform"]);
    assert.equal(coverage.mapped, 4, "the connections' routes are the Integrations permission's");
    assert.match(String(warn.mock.calls[0]?.arguments[0]), /1 changing route\(s\) without a permission.*nothing-maps-this/);
  } finally {
    warn.mock.restore();
  }
});

test("routing: a path in another case or with a trailing slash reaches no handler, so the guards always judge the path served", async () => {
  const { createApp, createRouter } = await import("../server/routing.js");
  const app = createApp();
  app.use(authorize);
  app.use(authorizeRead);
  const router = createRouter();
  router.get("/api/noc/executive", (_req, res) => res.json({ brief: "the CEO's brief" }));
  router.get("/api/integrations/settings", (_req, res) => res.json({ connections: "the organisation's connections" }));
  app.use(router);
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  const get = async (who, p) => {
    const r = await fetch(`http://127.0.0.1:${server.address().port}${p}`, { headers: who });
    return { status: r.status, text: await r.text() };
  };
  try {
    assert.equal((await get(ceo, "/api/noc/executive")).status, 200, "the exact path, for the permission it needs");
    for (const p of ["/API/noc/executive", "/api/NOC/Executive", "/api/noc/executive/", "/Api/integrations/settings", "/api/integrations/settings/"]) {
      for (const [who, name] of [[operator, "an Operations Supervisor"], [nobody, "someone with no role"]]) {
        const r = await get(who, p);
        assert.ok([403, 404].includes(r.status), `${name} on ${p}: ${r.status}`);
        assert.doesNotMatch(r.text, /brief|connections/, `${name} on ${p}`);
      }
    }
  } finally {
    server.close();
  }
});

test("Easy Auth's headers count only with sign-in in front, and an account name given to a new account brings no roles", () => {
  // A new account (another object ID) that took the CEO's old account name: none of her roles.
  const heir = access.identity(request(principal({ upn: "ceo@contoso.test", name: "Someone New", oid: NEWCOMER })));
  assert.equal(heir.id, NEWCOMER);
  assert.deepEqual(access.effective(heir).roles, []);
  // No Container Apps authentication in front (AUTH_SIGN_IN empty): nothing strips forged headers, so they count for nothing.
  const signIn = config.access.signIn;
  config.access.signIn = "";
  try {
    assert.equal(access.identity(request(ceo)).kind, "anonymous");
  } finally {
    config.access.signIn = signIn;
  }
  assert.equal(access.identity(request(ceo)).kind, "signed-in");
});

test("a custom role saved with a permission that no longer exists loads without it, and it can still be edited", () => {
  const file = tmp("retired");
  const role = { id: "CR-0A1B2C", name: "Industry editors", description: "", colour: "navy", permissions: ["view.operations", "admin.industry"], approvalLimit: null, builtIn: false, createdAt: "2026-11-01T00:00:00.000Z", createdBy: "Test", updatedAt: null };
  fs.writeFileSync(file, JSON.stringify({ version: 1, roles: [role], assignments: [], audit: [] }));
  const script = `const { access } = await import(${JSON.stringify(pathToFileURL(path.join(import.meta.dirname, "..", "server", "access.js")).href)}); await access.load(); const loaded = [...access.role("CR-0A1B2C").permissions]; const edited = await access.updateRole("CR-0A1B2C", { name: "Industry editors", permissions: ["view.operations", "view.fabric"] }, { name: "Test" }); console.log(JSON.stringify({ loaded, edited: edited.permissions })); process.exit(0);`;
  try {
    const out = JSON.parse(execFileSync(process.execPath, ["--input-type=module", "-e", script], { env: { ...process.env, ACCESS_FILE: file }, encoding: "utf8" }).trim().split("\n").at(-1));
    assert.deepEqual(out, { loaded: ["view.operations"], edited: ["view.operations", "view.fabric"] });
  } finally {
    fs.rmSync(file, { force: true });
  }
});
