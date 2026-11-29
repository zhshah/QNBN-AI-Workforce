// Microsoft 365 Copilot licensed in another organisation's tenant: the MCP server accepts a person's Microsoft Entra ID
// token from every allowed organisation (its own issuer, Microsoft Entra's common keys, the app's audience), refuses the
// rest with a precise reason that never contains the token, and gives people of another organisation the roles Access
// management gives their account name (linked to their account at the first sign-in), else the default role for other
// organisations. Nothing here reaches Microsoft Entra: its signing keys are served from memory.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createSign, generateKeyPairSync } from "node:crypto";

const HOME = "d3d3d3d3-d3d3-4d3d-8d3d-d3d3d3d3d3d3";
const PARTNER = "bbbbbbbb-cccc-4ddd-8eee-ffffffffffff";
const STRANGER = "11111111-2222-4333-8444-555555555555";
const CLIENT = "dddddddd-eeee-4fff-8aaa-bbbbbbbbbbbb";
const APP_ID_URI = `api://auth-cccccccc-dddd-4eee-8fff-aaaaaaaaaaaa/${CLIENT}`;
const TOKEN_STORE = "ab3be6b7-f5df-413d-ac2d-abf1e3fd9c0b";
const OID = "aaaaaaaa-1111-4222-8333-444444444444";
const UPN = "admin@caldovapartner.onmicrosoft.com";

for (const [key, value] of Object.entries({ ACS_ENDPOINT: "https://acs.example.invalid", VOICELIVE_ENDPOINT: "https://ai.example.invalid", EMBEDDING_ENDPOINT: "https://ai.example.invalid", SEARCH_ENDPOINT: "https://search.example.invalid", CHAT_DEPLOYMENT: "" })) process.env[key] ??= value;
Object.assign(process.env, { AZURE_TENANT_ID: HOME, COPILOT_ENTRA_CLIENT_ID: CLIENT, COPILOT_ENTRA_AUDIENCES: APP_ID_URI, COPILOT_ENTRA_ALLOWED_TENANTS: `${HOME}, ${PARTNER}`, COPILOT_EXTERNAL_DEFAULT_ROLE: "Auditor / Viewer" });
for (const key of ["COPILOT_ENTRA_TENANT_ID", "COPILOT_ENTRA_SCOPE", "COPILOT_ENTRA_CLIENT_APPS", "ACCESS_REQUIRE_SIGN_IN"]) delete process.env[key];
// Roles, assignments and the calls go to temporary stores, never the app's own.
process.env.ACCESS_FILE = path.join(os.tmpdir(), `access-tenants-test-${process.pid}.json`);
process.env.COPILOT_FILE = path.join(os.tmpdir(), `copilot-tenants-test-${process.pid}.json`);
process.on("exit", () => {
  for (const f of [process.env.ACCESS_FILE, process.env.COPILOT_FILE]) fs.rmSync(f, { force: true });
});

// Microsoft Entra's signing key, served from memory at the common (multitenant) key sets only.
const signer = generateKeyPairSync("rsa", { modulusLength: 2048 });
const forger = generateKeyPairSync("rsa", { modulusLength: 2048 });
const KID = "entra-test-key";
const fetched = [];
const realFetch = globalThis.fetch;
globalThis.fetch = async (url, init) => {
  const u = String(url);
  if (!u.startsWith("https://login.microsoftonline.com/")) return realFetch(url, init);
  fetched.push(u);
  const keys = /\/common\/discovery\/(v2\.0\/)?keys$/.test(u) ? [{ ...signer.publicKey.export({ format: "jwk" }), kid: KID, use: "sig" }] : [];
  return new Response(JSON.stringify({ keys }), { status: 200, headers: { "content-type": "application/json" } });
};

const b64 = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
/** A person's access token as Microsoft Entra issues it to Microsoft 365 Copilot's token store (v2 by default). */
function token(claims = {}, { kid = KID, key = signer.privateKey, alg = "RS256" } = {}) {
  const now = Math.floor(Date.now() / 1000);
  const body = { aud: CLIENT, iss: `https://login.microsoftonline.com/${PARTNER}/v2.0`, tid: PARTNER, oid: OID, scp: "access_as_user", azp: TOKEN_STORE, name: "Caldova Admin", preferred_username: UPN, iat: now - 60, nbf: now - 60, exp: now + 3600, ...claims };
  const head = b64({ alg, typ: "JWT", kid });
  const payload = b64(body);
  return `${head}.${payload}.${createSign("RSA-SHA256").update(`${head}.${payload}`).sign(key).toString("base64url")}`;
}
const SETTINGS = { tenants: [HOME, PARTNER], audiences: [CLIENT, APP_ID_URI] };
const requestWith = (bearer) => ({ headers: { authorization: `Bearer ${bearer}` }, query: {} });

const { verifyEntraToken } = await import("../server/entra-token.js");
const { config } = await import("../server/config.js");
const { directory } = await import("../server/directory.js");
const { access } = await import("../server/access.js");
const { copilot } = await import("../server/copilot.js");
await access.load();
const admin = { kind: "presenter", id: "presenter", name: "Test Administrator", upn: null };

test("config: the allowed organisations and the default role for other organisations come from the environment", () => {
  assert.deepEqual(config.copilot.entraAllowedTenants, [HOME, PARTNER]);
  assert.equal(config.copilot.homeTenantId, HOME);
  assert.equal(config.copilot.externalDefaultRole, "Auditor / Viewer");
  assert.equal(config.tenantId, HOME, "the app's own access to Azure stays in its own tenant");
});

test("a person of an allowed organisation: v2 and v1 tokens pass, checked with Microsoft Entra's common keys", async () => {
  const v2 = await verifyEntraToken(token(), SETTINGS);
  assert.equal(v2.ok, true, JSON.stringify(v2));
  assert.deepEqual(v2.claims, { oid: OID, tid: PARTNER, upn: UPN, name: "Caldova Admin", scp: "access_as_user", client: TOKEN_STORE });
  const v1 = await verifyEntraToken(token({ iss: `https://sts.windows.net/${PARTNER}/`, aud: APP_ID_URI, upn: UPN, preferred_username: undefined, azp: undefined, appid: TOKEN_STORE }), SETTINGS);
  assert.equal(v1.ok, true, JSON.stringify(v1));
  assert.equal(v1.claims.upn, UPN);
  const home = await verifyEntraToken(token({ tid: HOME, iss: `https://login.microsoftonline.com/${HOME}/v2.0` }), SETTINGS);
  assert.equal(home.ok, true, "the app's own organisation still signs in");
  assert.ok(fetched.length >= 1);
  assert.ok(fetched.every((u) => /^https:\/\/login\.microsoftonline\.com\/common\/discovery\/(v2\.0\/)?keys$/.test(u)), `only the common key sets: ${fetched.join(", ")}`);
});

test("refused with a precise reason, and never the token in it", async () => {
  const now = Math.floor(Date.now() / 1000);
  const cases = [
    ["another organisation", token({ tid: STRANGER, iss: `https://login.microsoftonline.com/${STRANGER}/v2.0` }), new RegExp(STRANGER)],
    ["wrong issuer", token({ iss: `https://login.microsoftonline.com/${HOME}/v2.0` }), /iss https:\/\/login\.microsoftonline\.com\/d3d3d3d3/],
    ["wrong issuer", token({ tid: HOME, iss: `https://sts.windows.net/${PARTNER}/` }), /for tenant d3d3d3d3/],
    ["wrong audience", token({ aud: "api://another-app" }), /aud api:\/\/another-app; accepted/],
    ["expired", token({ exp: now - 3600 }), /min ago/],
    ["not valid yet", token({ nbf: now + 3600 }), /nbf/],
    ["bad signature", token({}, { key: forger.privateKey }), null],
    ["unknown signing key", token({}, { kid: "not-a-microsoft-key" }), /kid not-a-microsoft-key/],
    ["unexpected algorithm", token({}, { alg: "none" }), /alg none/],
    ["not a person's token (an application's own token)", token({ scp: undefined, roles: ["Data.Read"] }), null],
    ["no organisation in the token", token({ tid: "contoso.com" }), /tid contoso\.com/],
  ];
  for (const [reason, bearer, detail] of cases) {
    const verdict = await verifyEntraToken(bearer, SETTINGS);
    assert.equal(verdict.ok, false, reason);
    assert.equal(verdict.reason, reason);
    if (detail) assert.match(verdict.detail, detail, reason);
    assert.ok(!JSON.stringify(verdict).includes(bearer.split(".")[2]), `${reason}: the token's signature is never repeated`);
    assert.ok(!JSON.stringify(verdict).includes(bearer.split(".")[1]), `${reason}: nor its claims as sent`);
  }
  // Without COPILOT_ENTRA_ALLOWED_TENANTS only the app's own organisation is allowed.
  assert.equal((await verifyEntraToken(token(), { ...SETTINGS, tenants: [HOME] })).reason, "another organisation");
  assert.equal((await verifyEntraToken(token(), { ...SETTINGS, tenants: [] })).reason, "Microsoft Entra ID sign-in is not set up");
  assert.equal((await copilot.principal(requestWith(token({ tid: STRANGER, iss: `https://login.microsoftonline.com/${STRANGER}/v2.0` })))), null, "a refused token is no caller: the client signs in again");
});

test("a partner's person is known by organisation and object ID, never matched to someone of this directory by name", async () => {
  const byUpn = directory.byUpn;
  // Someone of this organisation's directory with the same account name: never the partner's person.
  directory.byUpn = (upn) => (String(upn).toLowerCase() === UPN ? { id: "99999999-8888-4777-8666-555555555555", displayName: "Someone here", userPrincipalName: UPN } : byUpn.call(directory, upn));
  try {
    const p = await copilot.principal(requestWith(token()));
    assert.equal(p.kind, "person");
    assert.equal(p.client, "m365");
    assert.equal(p.id, `person:${PARTNER}:${OID}`);
    assert.equal(p.identity.id, `ext:${PARTNER}:${OID}`);
    assert.equal(p.identity.user, null);
    assert.equal(p.identity.name, "Caldova Admin");
    assert.deepEqual(p.identity.external, { tenantId: PARTNER, objectId: OID, organisation: "caldovapartner.onmicrosoft.com" });
    // No role of their own: the default for other organisations.
    const eff = access.effective(p.identity);
    assert.deepEqual(eff.roles.map((r) => [r.role.id, r.via]), [["auditor", "Default for other organisations"]]);
    assert.equal(access.check(p.identity, "view.operations").ok, true);
    assert.equal(access.check(p.identity, "missions.start").ok, false);
    // Someone of the app's own organisation is looked up in the directory, and never gets the default for others.
    const own = await copilot.principal(requestWith(token({ tid: HOME, iss: `https://login.microsoftonline.com/${HOME}/v2.0`, oid: "cccccccc-1111-4222-8333-444444444444", preferred_username: "nobody@demo.example" })));
    assert.equal(own.identity.external, undefined);
    assert.equal(own.identity.id, "cccccccc-1111-4222-8333-444444444444");
    assert.deepEqual(access.effective(own.identity).roles, []);
  } finally {
    directory.byUpn = byUpn;
  }
});

test("Access management: a person of another organisation added by account name; their first sign-in links it to their account", async () => {
  const a = await access.assign({ principalType: "external", principalUpn: "Admin@CaldovaPartner.onmicrosoft.com", principalName: "", tenantId: PARTNER, roleId: "operations-supervisor", justification: "MWC Doha demo" }, admin);
  assert.equal(a.principalType, "external");
  assert.equal(a.principalId, `upn:${UPN}`);
  assert.equal(a.principalUpn, UPN);
  assert.equal(a.tenantId, PARTNER);
  assert.equal(a.objectId, null);
  const refused = [
    [{ principalUpn: "not-an-account" }, /Account name/],
    [{ tenantId: STRANGER }, /Organisation: one of the tenants allowed/],
    [{ tenantId: HOME }, /Organisation: one of the tenants allowed/],
    [{ roleId: "no-such-role" }, /Choose a role/],
  ];
  for (const [change, message] of refused) await assert.rejects(access.assign({ principalType: "external", principalUpn: UPN, tenantId: PARTNER, roleId: "auditor", ...change }, admin), message);
  await assert.rejects(access.assign({ principalType: "external", principalUpn: UPN, tenantId: PARTNER, roleId: "operations-supervisor" }, admin), (e) => e.status === 409);
  // Their first sign-in: the assignment is theirs (not the default), and now follows their account.
  const p = await copilot.principal(requestWith(token()));
  assert.deepEqual(access.effective(p.identity).roles.map((r) => [r.role.id, r.via]), [["operations-supervisor", "Direct"]]);
  assert.equal(access.check(p.identity, "missions.start").ok, true);
  const linked = access.view().assignments.find((x) => x.id === a.id);
  assert.equal(linked.objectId, OID);
  assert.equal(linked.linked, true);
  assert.equal(linked.external, true);
  assert.equal(linked.principalName, "Caldova Admin", "named from their sign-in when no name was typed");
  assert.ok(access.view().audit.some((e) => e.action === "Linked to a Microsoft Entra account at first sign-in"));
  // Someone else who later gets the same account name in that organisation: not them, so only the default role.
  const successor = await copilot.principal(requestWith(token({ oid: "bbbbbbbb-1111-4222-8333-444444444444" })));
  assert.deepEqual(access.effective(successor.identity).roles.map((r) => r.role.id), ["auditor"]);
  // People of other organisations are not "no longer in the directory": they are listed as such in the access review.
  const view = access.view();
  assert.ok(!view.risks.some((r) => /no longer in the directory/.test(r.title)));
  assert.ok(view.risks.some((r) => /people of other organisations/.test(r.title)));
  assert.deepEqual(view.external.tenants, [PARTNER]);
  assert.equal(view.external.defaultRole.name, "Auditor / Viewer");
  // Someone of this organisation's directory is assigned in Users, never by account name.
  const byUpn = directory.byUpn;
  directory.byUpn = (upn) => (String(upn).toLowerCase() === "colleague@demo.example" ? { id: "77777777-8888-4777-8666-555555555555", displayName: "A colleague", userPrincipalName: upn } : byUpn.call(directory, upn));
  try {
    await assert.rejects(access.assign({ principalType: "external", principalUpn: "colleague@demo.example", roleId: "auditor" }, admin), /is in your organisation's directory/);
  } finally {
    directory.byUpn = byUpn;
  }
  await access.unassign(a.id, admin);
  assert.deepEqual(access.effective(p.identity).roles.map((r) => r.role.id), ["auditor"], "back to the default once removed");
});

test("the default role for other organisations: a read-only role by ID or name, else none; never one that changes anything", () => {
  const before = config.copilot.externalDefaultRole;
  try {
    for (const [value, id] of [["auditor", "auditor"], ["AUDITOR / VIEWER", "auditor"], ["finance-approver", null], ["global-admin", null], ["Global Administrator", null], ["no such role", null], [null, null]]) {
      config.copilot.externalDefaultRole = value;
      assert.equal(access.externalDefaultRole()?.id ?? null, id, String(value));
    }
    // Even set to Global Administrator: everyone of another organisation gets nothing by default.
    config.copilot.externalDefaultRole = "global-admin";
    const someone = { kind: "signed-in", id: `ext:${PARTNER}:eeeeeeee-1111-4222-8333-444444444444`, name: "Demo presenter", upn: "presenter@caldovapartner.onmicrosoft.com", user: null, external: { tenantId: PARTNER, objectId: "eeeeeeee-1111-4222-8333-444444444444", organisation: "caldovapartner.onmicrosoft.com" } };
    const eff = access.effective(someone);
    assert.deepEqual([eff.all, eff.roles.length, eff.permissions.size], [false, 0, 0]);
    assert.equal(access.check(someone, "missions.start").ok, false);
    assert.equal(access.check(someone, "*").ok, false);
    assert.ok(!access.view().risks.some((r) => r.level === "high"), "nothing to flag: it never applies");
    // Never someone of this organisation's own directory, even with the same account name.
    assert.deepEqual(access.effective({ kind: "signed-in", id: "cccccccc-1111-4222-8333-444444444444", name: "Own person", upn: "presenter@caldovapartner.onmicrosoft.com", user: null }).roles, []);
  } finally {
    config.copilot.externalDefaultRole = before;
  }
});

test("Global Administrator is never given to a person of another organisation; the console keeps its own", async () => {
  await assert.rejects(access.assign({ principalType: "external", principalUpn: "ops@caldovapartner.onmicrosoft.com", tenantId: PARTNER, roleId: "global-admin", justification: "MWC Doha demo" }, admin), (e) => e.status === 400 && /your own organisation's people only/.test(e.message));
  assert.ok(!access.view().assignments.some((a) => a.principalType === "external" && a.roleId === "global-admin"));
  // Access management is a setting: no custom role can hold it, so only the Global Administrator count is in question.
  await assert.rejects(access.createRole({ name: "Access keepers", permissions: ["access.manage"] }, admin), /Global Administrator's alone/);
  const own = access.view().assignments.find((a) => a.roleId === "global-admin" && a.principalType === "user");
  assert.ok(own, "the first run made the presenter Global Administrator");
  // The last Global Administrator stays (the console belongs to this organisation's own people). With sign-in off the
  // demo's presenter would lose Access management first; a live deployment (sign-in on) names the real reason.
  await assert.rejects(access.unassign(own.id, admin), /lock .* out of Access management/);
  const signIn = config.access.requireSignIn;
  config.access.requireSignIn = true;
  try {
    await assert.rejects(access.unassign(own.id, admin), /At least one Global Administrator assignment has to stay/);
  } finally {
    config.access.requireSignIn = signIn;
  }
});

test("an older assignment of Global Administrator to someone of another organisation ends as the app starts", async () => {
  // What the assignments above saved has reached the file first.
  await new Promise((resolve) => setTimeout(resolve, 100));
  const data = JSON.parse(fs.readFileSync(process.env.ACCESS_FILE, "utf8"));
  const yesterday = new Date(Date.now() - 86_400_000).toISOString();
  const legacy = { id: "RA-LEGACY1", principalType: "external", principalId: `upn:${UPN}`, principalName: "Caldova Admin", principalUpn: UPN, tenantId: PARTNER, objectId: OID, roleId: "global-admin", scope: "organisation", startsAt: yesterday, expiresAt: null, justification: "An earlier demo", assignedBy: { name: "Test Administrator", upn: null }, assignedAt: yesterday };
  fs.writeFileSync(process.env.ACCESS_FILE, JSON.stringify({ ...data, assignments: [...data.assignments, legacy] }));
  await access.load();
  assert.ok(!access.view().assignments.some((a) => a.id === legacy.id), "removed as the app starts");
  assert.ok(access.view().audit.some((e) => e.action === "Removed Global Administrator" && /another organisation/.test(e.target)));
  const p = await copilot.principal(requestWith(token()));
  const eff = access.effective(p.identity);
  assert.deepEqual([eff.all, eff.roles.map((r) => r.role.id)], [false, ["auditor"]], "the default for other organisations only");
});

test("MCP: planning needs no confirmation in Copilot (read-only hint), starting the work does", async () => {
  const p = await copilot.principal(requestWith(token()));
  const tools = (await copilot.mcp({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }, p)).body.result.tools;
  const hint = (name) => tools.find((t) => t.name === name)?.annotations.readOnlyHint;
  assert.equal(hint("request_work"), true, "request_work only plans");
  assert.equal(hint("confirm_plan"), false, "confirm_plan starts the work: Copilot asks the person");
  assert.equal(hint("list_agents"), true);
  const init = (await copilot.mcp({ jsonrpc: "2.0", id: 2, method: "initialize", params: { protocolVersion: "2025-06-18", clientInfo: { name: "copilot-test" } } }, p)).body.result;
  assert.match(init.instructions, /only when they say go ahead call confirm_plan/);
  assert.match(init.instructions, /Never answer the Orchestrator's questions for the person/);
});

test("the AI Orchestrator plans requests from Microsoft 365 Copilot at once, and asks questions only in the console", async () => {
  const { systemPrompt } = await import("../server/orchestrator.js");
  const person = { kind: "signed-in", id: `ext:${PARTNER}:${OID}`, name: "Caldova Admin", upn: UPN, user: null, external: { tenantId: PARTNER, objectId: OID, organisation: "caldovapartner.onmicrosoft.com" } };
  const thread = (origin) => ({ id: "TH-ABCDEF", title: "Fix Chiller 2", messages: [{ role: "user", text: "Fix the Chiller 2 bearing warning" }], mentions: [], brief: null, ...(origin ? { origin } : {}) });
  const remote = systemPrompt(thread({ kind: "mcp", from: { kind: "app", name: "Microsoft 365 Copilot" } }), person);
  assert.match(remote, /talks to you through Microsoft 365 Copilot/);
  assert.match(remote, /don't ask questions/);
  assert.match(remote, /assumptions you state in the plan/);
  assert.match(remote, /say go ahead/);
  assert.doesNotMatch(remote, /at most 3 short numbered questions/);
  const console_ = systemPrompt(thread(null), person);
  assert.match(console_, /talks to you in the .* console/);
  assert.match(console_, /at most 3 short numbered questions/);
});

test("MCP: a partner's person reads with the default role, may not act, and each call shows their organisation", async () => {
  const p = await copilot.principal(requestWith(token({ oid: "dddddddd-1111-4222-8333-444444444444", name: "Caldova Analyst", preferred_username: "analyst@caldovapartner.onmicrosoft.com" })));
  const read = (await copilot.mcp({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "list_agents", arguments: {} } }, p)).body.result;
  assert.equal(read.isError, false, JSON.stringify(read).slice(0, 300));
  const act = (await copilot.mcp({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "confirm_plan", arguments: { thread: "TH-ABCDEF", version: 1 } } }, p)).body.result;
  assert.equal(act.isError, true);
  assert.match(act.content[0].text, /Start missions|permission/i);
  assert.match(act.content[0].text, /Do not call confirm_plan or request_work again for this: tell the person/, "a refusal stops Copilot from trying again");
  const [last, before] = copilot.view().calls;
  for (const row of [last, before]) {
    assert.equal(row.as, "Caldova Analyst");
    assert.equal(row.org, "caldovapartner.onmicrosoft.com");
    assert.equal(row.signedIn, true);
    assert.match(row.client, /Microsoft 365 Copilot · Entra ID sign-in/);
  }
  const e = copilot.view().entra;
  assert.deepEqual(e.external, { tenants: [PARTNER], defaultRole: "Auditor / Viewer" });
});

test("sign-in metadata (RFC 9728) names every allowed organisation's authority, the app's own first", () => {
  assert.deepEqual(copilot.protectedResource().authorization_servers, [`https://login.microsoftonline.com/${HOME}/v2.0`, `https://login.microsoftonline.com/${PARTNER}/v2.0`]);
});
