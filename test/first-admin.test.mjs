// A customer's own deployment: the demo tenant's bundled people and roles stay out, and the administrators the deployment
// names (ACCESS_ADMINS) act as Global Administrators only while nobody is assigned the role, so the organisation can set
// its own roles up and is never locked out. Every file is a temporary one.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

for (const [key, value] of Object.entries({ ACS_ENDPOINT: "https://acs.example.invalid", VOICELIVE_ENDPOINT: "https://ai.example.invalid", EMBEDDING_ENDPOINT: "https://ai.example.invalid", SEARCH_ENDPOINT: "https://search.example.invalid", CHAT_DEPLOYMENT: "" })) process.env[key] ??= value;
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "first-admin-"));
const FIRST = "aaaaaaaa-0000-4000-8000-000000000001";
const OTHER = "aaaaaaaa-0000-4000-8000-000000000002";
Object.assign(process.env, {
  AZURE_TENANT_ID: "bbbbbbbb-0000-4000-8000-000000000000",
  ACCESS_REQUIRE_SIGN_IN: "on",
  ACCESS_ADMINS: "First.Admin@Contoso.test, not-an-account",
  ACCESS_FILE: path.join(scratch, "access.json"),
  DIRECTORY_FILE: path.join(scratch, "directory.json"),
  SETTINGS_FILE: path.join(scratch, "settings.json"),
});
delete process.env.DIRECTORY_SNAPSHOT_FILE;
process.on("exit", () => fs.rmSync(scratch, { recursive: true, force: true }));

const user = (id, name, upn) => ({ id, displayName: name, userPrincipalName: upn, mail: upn, jobTitle: null, department: null, accountEnabled: true, userType: "Member" });
fs.writeFileSync(process.env.DIRECTORY_FILE, JSON.stringify({ version: 1, source: "live", syncedAt: "2026-11-01T00:00:00.000Z", users: [user(FIRST, "First Admin", "first.admin@contoso.test"), user(OTHER, "Someone Else", "someone@contoso.test")], groups: [] }));

const { config } = await import("../server/config.js");
const { isDemoTenant } = await import("../server/demo-tenant.js");
const { directory } = await import("../server/directory.js");
const { access } = await import("../server/access.js");
await directory.load();
await access.load();
const signedIn = (id, upn) => ({ kind: "signed-in", id, oid: id, upn, name: upn, user: directory.user(id) });

test("another tenant starts without the demo's directory snapshot and roles", () => {
  assert.equal(isDemoTenant(), false);
  assert.equal(isDemoTenant("D3D3D3D3-D3D3-4D3D-8D3D-D3D3D3D3D3D3"), true);
  assert.equal(isDemoTenant(""), true, "no tenant configured: the tests and a laptop copy count as the demo");
  assert.deepEqual(config.access.admins, ["first.admin@contoso.test"], "only account names and object IDs count");
  assert.deepEqual(directory.users.map((u) => u.userPrincipalName), ["first.admin@contoso.test", "someone@contoso.test"], "its own directory, not the bundled one");
  assert.equal(access.hasGlobalAdmin(), false, "no presenter and no demo staff were given roles");
});

test("the named first administrator acts as Global Administrator until someone is assigned the role", async () => {
  const first = signedIn(FIRST, "first.admin@contoso.test");
  const other = signedIn(OTHER, "someone@contoso.test");
  const eff = access.effective(first);
  assert.equal(eff.all, true);
  assert.match(eff.roles[0].via, /ACCESS_ADMINS/);
  assert.equal(access.effective(other).all, false, "nobody else");
  assert.equal(access.effective({ ...first, kind: "view-as" }).all, false, "never through a preview");
  assert.ok(access.view().risks.some((r) => r.title === "No Global Administrator is assigned"));

  // They assign the role (to someone else here): from then on, only assignments count.
  await access.assign({ principalType: "user", principalId: OTHER, roleId: "global-admin", justification: "IT lead" }, first);
  assert.equal(access.hasGlobalAdmin(), true);
  assert.equal(access.effective(other).all, true);
  assert.equal(access.effective(first).all, false, "the stand-in ends once a Global Administrator is assigned");
});
