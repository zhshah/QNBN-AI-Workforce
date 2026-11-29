// Customizing the platform in the app: the settings framework (server/settings.js) that every Admin customization area
// is built on, the pages and tabs an administrator shows (server/customize/navigation.js), the pages each custom role
// sees, and least privilege: every setting is the Global Administrator's alone. Every file is a temporary one.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

for (const [key, value] of Object.entries({ ACS_ENDPOINT: "https://acs.example.invalid", VOICELIVE_ENDPOINT: "https://ai.example.invalid", EMBEDDING_ENDPOINT: "https://ai.example.invalid", SEARCH_ENDPOINT: "https://search.example.invalid", CHAT_DEPLOYMENT: "" })) process.env[key] ??= value;
const tmp = (name) => path.join(os.tmpdir(), `customize-${process.pid}-${name}.json`);
const FILES = { SETTINGS_FILE: tmp("settings"), ACCESS_FILE: tmp("access"), DASHBOARDS_FILE: tmp("dashboards"), DIRECTORY_FILE: tmp("directory"), DIRECTORY_SNAPSHOT_FILE: tmp("snapshot"), INDUSTRY_FILE: tmp("industry"), PLATFORM_FILE: tmp("platform") };
Object.assign(process.env, FILES);
process.on("exit", () => {
  for (const f of Object.values(FILES)) fs.rmSync(f, { force: true });
});

const PLANNER = "cccccccc-0000-4000-8000-000000000001";
const TWO_ROLES = "cccccccc-0000-4000-8000-000000000002";
const user = (id, name, upn) => ({ id, displayName: name, userPrincipalName: upn, mail: upn, jobTitle: null, department: null, accountEnabled: true, userType: "Member" });
fs.writeFileSync(FILES.DIRECTORY_SNAPSHOT_FILE, JSON.stringify({ version: 1, source: "snapshot", syncedAt: "2026-11-01T00:00:00.000Z", users: [user(PLANNER, "Hamad Planner", "planner@contoso.test"), user(TWO_ROLES, "Sara Two", "sara@contoso.test")], groups: [] }));

const { settings, fill, savedValuesSync, SETTINGS_FILE } = await import("../server/settings.js");
const { PAGES, TABS, navigation, hiddenTabs } = await import("../server/customize/navigation.js");
const { directory } = await import("../server/directory.js");
const { access, ADMIN_ONLY, BUILT_IN_ROLES, PERMISSIONS, ruleFor } = await import("../server/access.js");
await directory.load();
await access.load();
await settings.load();
const admin = { kind: "presenter", ...access.presenter() };
const person = (id) => ({ kind: "signed-in", id, name: directory.user(id).displayName, upn: directory.user(id).userPrincipalName, user: directory.user(id) });

const sample = settings.define({
  id: "test.sample",
  title: "Sample",
  area: "Tests",
  fields: [
    { key: "rate", label: "Rate", type: "number", min: 0, max: 500, unit: "QAR", default: 90 },
    { key: "count", label: "Count", type: "number", integer: true, min: 1, default: 3 },
    { key: "name", label: "Name", type: "text", max: 20, default: "Concierge" },
    { key: "on", label: "On", type: "toggle", default: true },
    { key: "mode", label: "Mode", type: "select", options: [{ value: "a", label: "Alpha" }, "b"], default: "a" },
    { key: "words", label: "Words", type: "tags", default: [] },
    { key: "bands", label: "Bands", type: "list", unique: "name", fields: [{ key: "name", label: "Band", type: "text", max: 30, default: "" }, { key: "hours", label: "Hours", type: "number", min: 0, default: 24 }], default: [{ name: "P1", hours: 4 }] },
    { key: "greeting", label: "Greeting", type: "template", placeholders: ["name", "site"], default: "Hello {{name}}, welcome to {{site}}." },
  ],
});

test("a settings group: the code's defaults until a Global Administrator saves, and only what differs is kept", async () => {
  assert.equal(sample.value("rate"), 90);
  const changed = new Promise((resolve) => settings.once("change", resolve));
  const { group, changes } = await settings.save("test.sample", { rate: "120", bands: [{ name: "P1", hours: 4 }, { name: "P2", hours: 8 }], greeting: "Dear {{name}}" }, { name: "Admin" });
  assert.equal(group.values.rate, 120, "a number typed as text is read as a number");
  assert.deepEqual(group.changed.sort(), ["bands", "greeting", "rate"]);
  assert.ok(changes.some((c) => c === "Rate: 90 QAR → 120 QAR"), changes.join(" | "));
  assert.equal((await changed).id, "test.sample", "every console is told");
  const saved = JSON.parse(fs.readFileSync(SETTINGS_FILE, "utf8"));
  assert.deepEqual(Object.keys(saved.groups["test.sample"].values).sort(), ["bands", "greeting", "rate"], "the defaults are not written");
  assert.equal(savedValuesSync("test.sample").rate, 120, "read straight from the file before the app starts");
  assert.equal(sample.value("name"), "Concierge");
  // Unchanged values keep what was saved; a save without changes tells nobody.
  const { changes: none } = await settings.save("test.sample", { rate: 120 });
  assert.deepEqual(none, []);
  const reset = await settings.reset("test.sample");
  assert.equal(reset.changed, true);
  assert.equal(sample.value("rate"), 90);
  assert.deepEqual(savedValuesSync("test.sample"), {});
});

test("every value is checked: ranges, whole numbers, choices, unique rows and the placeholders a template may use", async () => {
  const refuse = async (values, pattern) => {
    const error = await settings.save("test.sample", values).then(() => null, (e) => e);
    assert.ok(error, `refused: ${JSON.stringify(values)}`);
    assert.equal(error.status, 400);
    assert.match(error.message, pattern);
  };
  await refuse({ rate: 900 }, /Rate: at most 500 QAR/);
  await refuse({ rate: "" }, /Rate: a number/);
  await refuse({ count: 2.5 }, /Count: a whole number/);
  await refuse({ mode: "c" }, /Mode: one of a, b/);
  await refuse({ on: "yes" }, /On: on or off/);
  await refuse({ bands: [{ name: "P1", hours: 1 }, { name: "p1", hours: 2 }] }, /Bands: “p1” appears twice/);
  await refuse({ bands: [{ name: "P1", hours: -1 }] }, /Bands row 1: Hours: at least 0/);
  await refuse({ greeting: "Hi {{guest}} at {{site}}" }, /unknown placeholder \{\{guest\}\} \(it can use \{\{name\}\}, \{\{site\}\}\)/);
  await refuse({ colour: "red" }, /Unknown settings: colour/);
  assert.equal(sample.value("rate"), 90, "nothing of a refused save is kept");
  // Text is one line without control characters, and trimmed to its limit.
  const { group } = await settings.save("test.sample", { name: "  Front\ndesk\u0007 agent with a very long name  " });
  assert.equal(group.values.name, "Front desk agent wit");
  await settings.reset("test.sample");
});

test("a hidden group or field is kept and applied but never offered in Admin; Admin's save and reset leave it alone", async () => {
  const booth = settings.define({ id: "test.booth", title: "Booth", area: "Tests", hidden: true, fields: [{ key: "on", label: "On", type: "toggle", default: false }] });
  const mixed = settings.define({ id: "test.mixed", title: "Mixed", area: "Tests", fields: [{ key: "shown", label: "Shown", type: "text", default: "a" }, { key: "secret", label: "Secret", type: "text", default: "", hidden: true }] });
  const ids = settings.view({ admin: true }).groups.map((g) => g.id);
  assert.ok(!ids.includes("test.booth") && ids.includes("test.mixed"), "a hidden group is left out of Admin");
  await settings.save("test.booth", { on: true });
  assert.equal(booth.value("on"), true, "a hidden group still applies its saved values");
  await settings.save("test.mixed", { secret: "events@example.com" });
  const shown = settings.view({ admin: true }).groups.find((g) => g.id === "test.mixed");
  assert.deepEqual(shown.fields.map((f) => f.key), ["shown"]);
  assert.deepEqual(Object.keys(shown.values), ["shown"], "a hidden field's value never reaches the console");
  assert.deepEqual(shown.changed, []);
  await settings.save("test.mixed", { shown: "b" });
  assert.equal(mixed.value("secret"), "events@example.com", "saving what Admin shows keeps it");
  await settings.reset("test.mixed");
  assert.deepEqual([mixed.value("shown"), mixed.value("secret")], ["a", "events@example.com"], "resetting what Admin shows keeps it");
});

test("templates are filled with the feature's values; for email every value is escaped", () => {
  const escape = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  assert.equal(fill("Hello {{name}} at {{site.name}}{{missing}}.", { name: "<b>Ali</b>", site: { name: "West Bay" } }, escape), "Hello &lt;b&gt;Ali&lt;/b&gt; at West Bay.");
  assert.equal(fill("{{ name }}!", { name: "Ali" }), "Ali!");
});

test("the pages and tabs an administrator can hide are exactly the console's own", () => {
  const SRC = path.join(import.meta.dirname, "..", "src");
  const block = (file, name, open = "[", close = "\n];") => {
    const text = fs.readFileSync(path.join(SRC, file), "utf8");
    const start = text.indexOf(`export const ${name} = ${open}`);
    assert.ok(start >= 0, `${name} in ${file}`);
    return text.slice(start, text.indexOf(close, start));
  };
  const ids = (file, name) => [...block(file, name).matchAll(/\bid: "([a-z0-9-]+)"/g)].map((m) => m[1]);
  const views = [...block("components/shell/nav.js", "VIEWS", "{", "\n};").matchAll(/^ {2}([a-z]+): \{ label:/gm)].map((m) => m[1]);
  assert.deepEqual(PAGES.map((p) => p.id).sort(), views.sort(), "server/customize/navigation.js PAGES = nav.js VIEWS");
  const LISTS = {
    workforce: ["components/workforce/Workforce.jsx", "WORKFORCE_TABS"],
    foresight: ["components/shell/nav.js", "FORESIGHT_TABS"],
    humanloop: ["components/shell/nav.js", "HUMANLOOP_TABS"],
    integrations: ["components/shell/nav.js", "HUB_TABS"],
    noc: ["components/noc/NocPage.jsx", "NOC_TABS"],
    cases: ["components/cases/CasesPage.jsx", "CASES_TABS"],
    operations: ["components/operations/Operations.jsx", "OPERATIONS_TABS"],
    guests: ["components/crm/Crm.jsx", "SITEMAP"],
    fabric: ["components/fabric/Fabric.jsx", "FABRIC_SITEMAP"],
    planning: ["components/noc/PlanningPage.jsx", "PLANNING_TABS"],
    platform: ["components/platform/Platform.jsx", "PLATFORM_TABS"],
  };
  assert.deepEqual(Object.keys(TABS).sort(), Object.keys(LISTS).sort());
  for (const [page, [file, name]] of Object.entries(LISTS)) assert.deepEqual(TABS[page].map(([id]) => id), ids(file, name), `${page}'s tabs (${file} ${name})`);
});

test("hidden pages and tabs reach everyone's console; Access management, Admin and About always stay", async () => {
  await settings.save("navigation", { hiddenPages: ["showcase", "decisions"], hiddenTabs: ["noc:security", "platform:m365"] }, { name: "Admin" });
  const me = access.me(admin);
  assert.ok(!me.pages.includes("showcase") && !me.pages.includes("decisions"), "hidden for Global Administrators too");
  for (const fixed of ["access", "admin", "about"]) assert.ok(me.pages.includes(fixed));
  assert.deepEqual(me.hiddenTabs, { noc: ["security"], platform: ["m365"] });
  assert.deepEqual(hiddenTabs(), me.hiddenTabs);
  // A page keeps at least one of its tabs, or the page itself is hidden.
  const all = TABS.operations.map(([id]) => `operations:${id}`);
  await assert.rejects(settings.save("navigation", { hiddenTabs: all }), /Operations center: keep at least one of its tabs/);
  await settings.save("navigation", { hiddenPages: ["operations"], hiddenTabs: all });
  await assert.rejects(settings.save("navigation", { hiddenPages: ["admin"] }), /Hidden pages: admin not among the choices/);
  await settings.reset("navigation");
  assert.deepEqual(navigation.get().hiddenPages, []);
});

test("a custom role can list the pages its people see; a role without a list opens every page its permissions open", async () => {
  const planners = await access.createRole({ name: "Planners", permissions: ["view.operations"], pages: ["planning", "dashboard", "planning"] }, admin);
  assert.deepEqual(planners.pages, ["dashboard", "planning"], "in the console's order, once each");
  await access.assign({ principalType: "user", principalId: PLANNER, roleId: planners.id }, admin);
  assert.deepEqual(access.me(person(PLANNER)).pages, ["dashboard", "planning", "access", "audit", "reports", "admin", "about"]);
  // Another role without a list: every page again.
  await access.assign({ principalType: "user", principalId: TWO_ROLES, roleId: planners.id }, admin);
  await access.assign({ principalType: "user", principalId: TWO_ROLES, roleId: "auditor" }, admin);
  assert.equal(access.me(person(TWO_ROLES)).pages.length, PAGES.length);
  // An edit that doesn't mention the pages keeps them; null opens every page; an empty or unknown list is refused.
  const renamed = await access.updateRole(planners.id, { name: "Network planners", permissions: ["view.operations", "view.fabric"] }, admin);
  assert.deepEqual(renamed.pages, ["dashboard", "planning"]);
  await assert.rejects(access.updateRole(planners.id, { name: "Network planners", permissions: ["view.operations"], pages: [] }, admin), /Pages: choose at least one/);
  await assert.rejects(access.updateRole(planners.id, { name: "Network planners", permissions: ["view.operations"], pages: ["admin"] }, admin), /Unknown pages: admin/);
  assert.equal((await access.updateRole(planners.id, { name: "Network planners", permissions: ["view.operations"], pages: null }, admin)).pages, null);
  assert.equal(access.me(person(PLANNER)).pages.length, PAGES.length);
  assert.ok(access.view().pageCatalogue.every((p) => !["access", "audit", "reports", "admin", "about"].includes(p.id)));
});

test("a custom role can narrow a page to some of its tabs; another role's tabs add to them", async () => {
  const noc = await access.createRole({ name: "NOC incidents", permissions: ["view.operations"], pages: ["noc", "planning"], tabs: ["noc:incidents", "noc:alarms"] }, admin);
  assert.deepEqual(noc.tabs, ["noc:incidents", "noc:alarms"]);
  await assert.rejects(access.createRole({ name: "Bad tabs", permissions: ["view.operations"], pages: ["noc"], tabs: ["planning:design"] }, admin), /Tabs of pages the role doesn't see: planning:design/);
  await assert.rejects(access.createRole({ name: "Bad tabs", permissions: ["view.operations"], pages: ["noc"], tabs: ["noc:nothing"] }, admin), /Unknown tabs: noc:nothing/);
  const OPS = "cccccccc-0000-4000-8000-000000000009";
  directory.include([{ id: OPS, displayName: "Omar Shift", userPrincipalName: "omar@contoso.test", accountEnabled: true, userType: "Member" }]);
  await access.assign({ principalType: "user", principalId: OPS, roleId: noc.id }, admin);
  const me = access.me(person(OPS));
  assert.deepEqual(me.hiddenTabs.noc, TABS.noc.map(([id]) => id).filter((id) => !["incidents", "alarms"].includes(id)), "only the two NOC tabs");
  assert.equal(me.hiddenTabs.planning, undefined, "a page none of whose tabs are listed shows them all");
  // An administrator hiding those two for everyone takes the NOC out of their pages altogether.
  await settings.save("navigation", { hiddenTabs: ["noc:incidents", "noc:alarms"] }, { name: "Admin" });
  assert.ok(!access.me(person(OPS)).pages.includes("noc"));
  await settings.reset("navigation");
  // Another role showing the whole NOC wins; an edit that leaves out a page drops its tabs.
  const wide = await access.createRole({ name: "NOC all", permissions: ["view.operations"], pages: ["noc"] }, admin);
  await access.assign({ principalType: "user", principalId: OPS, roleId: wide.id }, admin);
  assert.equal(access.me(person(OPS)).hiddenTabs.noc, undefined);
  const edited = await access.updateRole(noc.id, { name: "NOC incidents", permissions: ["view.operations"], pages: ["planning"] }, admin);
  assert.equal(edited.tabs, null);
});

test("least privilege: every setting is the Global Administrator's alone, whatever a role says", async () => {
  const settingsPermissions = PERMISSIONS.filter((p) => p.adminOnly).map((p) => p.key);
  for (const key of ["admin.branding", "access.manage", "access.agents", "integrations.manage", "humanloop.manage", "knowledge.manage", "autonomy.policy", "home.configure", "designer.agents"]) assert.ok(ADMIN_ONLY.has(key) && settingsPermissions.includes(key), key);
  for (const role of BUILT_IN_ROLES.filter((r) => r.id !== "global-admin")) assert.deepEqual(role.permissions.filter((p) => ADMIN_ONLY.has(p)), [], `${role.name} holds no setting`);
  await assert.rejects(access.createRole({ name: "Brand team", permissions: ["view.operations", "admin.branding"] }, admin), /Branding and Admin: settings are the Global Administrator's alone/);
  const copy = await access.createRole({ name: "Admins copy", from: "global-admin" }, admin);
  assert.deepEqual(copy.permissions.filter((p) => ADMIN_ONLY.has(p)), [], "a clone of the Global Administrator keeps none of the settings");
  assert.ok(copy.permissions.includes("missions.approve"));
  // The settings routes: Global Administrators only.
  for (const method of ["PUT", "DELETE"]) assert.equal(ruleFor(method, "/api/admin/settings/navigation").permission, "*", method);
  const gm = { kind: "signed-in", id: TWO_ROLES, name: "Sara Two", user: directory.user(TWO_ROLES) };
  await access.assign({ principalType: "user", principalId: TWO_ROLES, roleId: "general-manager" }, admin);
  const eff = access.effective(gm);
  assert.equal(eff.all, false);
  assert.deepEqual([...eff.permissions].filter((p) => ADMIN_ONLY.has(p)), [], "the General Manager runs the operation, not the settings");
  assert.equal(access.check(gm, "*").ok, false);
});
