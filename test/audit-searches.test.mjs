// Saved searches of Audit & logs (server/audit-searches.js, server/routes/audit-searches.js): a person keeps a view of the
// log under a name, for themselves or shared with everyone who reads the log; the checks, the caps, who may change or
// delete one, the file they are kept in and the audit entries, and over HTTP with the app's own guards. And the page's
// search helpers (src/components/audit/auditSearch.js): the API's query, the chips of the filters in use, the quick
// searches, the filters another page stages and what a summary's row narrows the log to. Every file is the test's own.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomBytes } from "node:crypto";

const DIR = path.join(os.tmpdir(), `audit-searches-${randomBytes(4).toString("hex")}`);
fs.mkdirSync(DIR, { recursive: true });
process.on("exit", () => fs.rmSync(DIR, { recursive: true, force: true }));
const file = (name) => path.join(DIR, name);
for (const key of ["PUBLIC_HOSTNAME", "ACCESS_REQUIRE_SIGN_IN", "AUTH_SIGN_IN", "AZURE_TENANT_ID", "SQL_SERVER", "SQL_DATABASE"]) delete process.env[key];
Object.assign(process.env, {
  AUDIT_SEARCHES_FILE: file("audit-searches.json"),
  AUDIT_LOG_FILE: file("audit-log.jsonl"),
  SETTINGS_FILE: file("settings.json"),
  ACCESS_FILE: file("access.json"),
  DIRECTORY_FILE: file("directory.json"),
  DIRECTORY_SNAPSHOT_FILE: file("snapshot.json"),
});
for (const [key, value] of Object.entries({ ACS_ENDPOINT: "https://acs.example.invalid", VOICELIVE_ENDPOINT: "https://ai.example.invalid", EMBEDDING_ENDPOINT: "https://ai.example.invalid", SEARCH_ENDPOINT: "https://search.example.invalid", CHAT_DEPLOYMENT: "" })) process.env[key] ??= value;

// Two auditors and someone of the organisation with no role (the console views the app as each of them).
const AUDITOR = "aaaaaaaa-0000-4000-8000-000000000001";
const COLLEAGUE = "aaaaaaaa-0000-4000-8000-000000000002";
const NOBODY = "aaaaaaaa-0000-4000-8000-000000000003";
const user = (id, displayName, upn) => ({ id, displayName, userPrincipalName: upn, mail: upn, jobTitle: null, department: null, accountEnabled: true, userType: "Member" });
fs.writeFileSync(process.env.DIRECTORY_SNAPSHOT_FILE, JSON.stringify({ version: 1, source: "snapshot", syncedAt: "2026-11-01T00:00:00.000Z", users: [user(AUDITOR, "Layla Haddad", "layla@contoso.test"), user(COLLEAGUE, "Omar Saleh", "omar@contoso.test"), user(NOBODY, "Nadia Karim", "nadia@contoso.test")], groups: [] }));

const { auditLog, auditContext } = await import("../server/audit-log.js");
const { settle } = await import("../server/store.js");
const { AuditSearches, MAX_PER_PERSON, MAX_SHARED, SEARCH_ID } = await import("../server/audit-searches.js");
const express = (await import("express")).default;
const { createApp } = await import("../server/routing.js");
const { access, authorize, authorizeRead, readRuleFor, ruleFor } = await import("../server/access.js");
const { directory } = await import("../server/directory.js");
const { people } = await import("../server/entra-people.js");
const routes = await import("../server/routes/audit-searches.js");
const { ADVANCED_KEYS, EMPTY_FILTERS, QUICK_SEARCHES, advancedCount, chipsOf, describeSearch, drillFilters, filtersActive, filtersFromStage, knownSection, normalizeFilters, paramsOf, quickFilters, quickMatch, sameFilters, summaryLimit, withoutChip } = await import("../src/components/audit/auditSearch.js");
people.token = async () => {
  throw new Error("no Microsoft Graph in the tests");
};
await directory.load();
await access.load();
for (const id of [AUDITOR, COLLEAGUE]) await access.assign({ principalType: "user", principalId: id, roleId: "auditor" }, { kind: "system", name: "Test set-up", upn: null });

const mariam = { kind: "signed-in", id: "u-mariam", name: "Mariam Noor", upn: "mariam@example.com" };
const omar = { kind: "signed-in", id: "u-omar", name: "Omar Haddad", upn: "omar@example.com" };
const admin = { kind: "signed-in", id: "u-admin", name: "Sara Ali", upn: "sara@example.com" };
const FILTER_KEYS = Object.keys(EMPTY_FILTERS);
const DAY = 86_400_000;

// ---------- the store ----------

test("a saved search's name, log and filters are checked; anything else is left out", async () => {
  const store = new AuditSearches(file("checks.json"));
  await assert.rejects(store.create(mariam, { name: "  \t " }), (e) => e.status === 400 && /Name the search/.test(e.message));
  await assert.rejects(store.create(mariam, { name: "x".repeat(61) }), (e) => e.status === 400 && /60 characters/.test(e.message));
  await assert.rejects(store.create(mariam, { name: "A log", section: "passwords" }), (e) => e.status === 400);
  await assert.rejects(store.create(mariam, { name: "A list", filters: ["range"] }), (e) => e.status === 400);
  const { search } = await store.create(mariam, {
    name: "  Failed\tsign-ins  ",
    section: "signin",
    filters: { range: "custom", from: "2026-11-27T08:00", to: "2026-11-27T25:00", outcomes: ["failure", "exploded", "denied"], severity: "urgent", actor: `  ${"m".repeat(300)}`, actorKinds: ["person", "robot"], sources: ["secrets", "'; DROP TABLE x", "secrets", ...Array.from({ length: 20 }, (_, i) => `m${i}`)], ip: "10.1.", exact: ["actor", "bogus", "actor", "severity", "ip", "q"], password: "hunter2", nested: { a: 1 } },
  });
  assert.match(search.id, SEARCH_ID);
  assert.deepEqual([search.name, search.section, search.ownerId, search.ownerName, search.shared, search.canEdit], ["Failed sign-ins", "signin", "u-mariam", "Mariam Noor", false, true]);
  assert.deepEqual(Object.keys(search.filters), FILTER_KEYS, "the page's filter keys, and only them");
  const f = search.filters;
  assert.deepEqual([f.from, f.to], ["2026-11-27T08:00", ""], "25:00 is not a time");
  assert.deepEqual([f.outcomes, f.severity, f.actor.length, f.actorKinds, f.ip], [["failure", "denied"], "", 200, ["person"], "10.1."]);
  assert.deepEqual([f.sources.length, f.sources[0], f.sources.includes("'; DROP TABLE x")], [12, "secrets", false]);
  assert.deepEqual(f.exact, ["actor", "ip"], "exact: known fields, once each, and only those with a value");
  // Info is a severity of its own only when it is exact (that level alone); From and To count only for From – to.
  const { search: info } = await store.create(mariam, { name: "Info only", filters: { severity: "info", exact: ["severity"] } });
  assert.deepEqual([info.filters.severity, info.filters.exact], ["info", ["severity"]]);
  const { search: loose } = await store.create(mariam, { name: "Info and above", filters: { severity: "info", exact: "actor" } });
  assert.deepEqual([loose.filters.severity, loose.filters.exact], ["", []]);
  const { search: week } = await store.create(mariam, { name: "This week", filters: { range: "7d", from: "2026-11-01T00:00", to: "2026-11-02T00:00" } });
  assert.deepEqual([week.section, week.filters.range, week.filters.from, week.filters.to], ["all", "7d", "", ""]);
});

test("at most 30 saved searches a person and 100 shared, each name once a person", async () => {
  const store = new AuditSearches(file("caps.json"));
  for (let i = 1; i <= MAX_PER_PERSON; i++) await store.create(mariam, { name: `Search ${i}` });
  await assert.rejects(store.create(mariam, { name: "One more" }), (e) => e.status === 409 && /30 saved searches/.test(e.message));
  const names = new AuditSearches(file("names.json"));
  await names.create(omar, { name: "Weekly review" });
  await assert.rejects(names.create(omar, { name: "WEEKLY REVIEW" }), (e) => e.status === 409 && /already have/.test(e.message));
  await names.create(mariam, { name: "Weekly review" });

  const shared = new AuditSearches(file("shared.json"));
  const person = (n) => ({ kind: "signed-in", id: `u-${n}`, name: `Person ${n}` });
  for (let i = 0; i < MAX_SHARED; i++) await shared.create(person(Math.floor(i / 25)), { name: `Shared ${i}`, shared: true });
  await assert.rejects(shared.create(person(9), { name: "One more for everyone", shared: true }), (e) => e.status === 409 && /100 searches are shared/.test(e.message));
  const { search: own } = await shared.create(person(9), { name: "Just mine" });
  await assert.rejects(shared.update(person(9), own.id, { shared: true }), (e) => e.status === 409);
  const { mine } = await shared.list(person(0));
  await shared.update(person(0), mine[0].id, { shared: false });
  assert.equal((await shared.update(person(9), own.id, { shared: true })).search.shared, true, "once one stops being shared, another may be");
});

test("a search is its owner's: others see it only when shared, and only a Global Administrator changes another's", async () => {
  const store = new AuditSearches(file("owners.json"));
  const { search: mine } = await store.create(mariam, { name: "Mine only" });
  const { search: team } = await store.create(mariam, { name: "For the auditors", shared: true, section: "access", filters: { q: "Global Administrator" } });
  const forOmar = await store.list(omar);
  assert.deepEqual(forOmar.mine, []);
  assert.deepEqual(
    forOmar.shared.map((s) => [s.name, s.ownerName, s.canEdit]),
    [["For the auditors", "Mariam Noor", false]],
  );
  assert.deepEqual(forOmar.limits, { perPerson: 30, shared: 100 });
  const forMariam = await store.list(mariam);
  assert.deepEqual(
    forMariam.mine.map((s) => [s.name, s.shared, s.canEdit]),
    [
      ["For the auditors", true, true],
      ["Mine only", false, true],
    ],
  );
  assert.deepEqual(forMariam.shared, [], "her own shared search is in her own list");
  // Omar changes neither: the private one is not found, the shared one is refused.
  await assert.rejects(store.update(omar, mine.id, { name: "Taken" }), (e) => e.status === 404);
  await assert.rejects(store.remove(omar, mine.id), (e) => e.status === 404);
  await assert.rejects(store.update(omar, team.id, { name: "Taken" }), (e) => e.status === 403 && /Mariam Noor/.test(e.message));
  await assert.rejects(store.remove(omar, team.id), (e) => e.status === 403);
  // A Global Administrator changes a shared one, never a private one.
  assert.equal((await store.list(admin, { admin: true })).shared[0].canEdit, true);
  await assert.rejects(store.update(admin, mine.id, { name: "Taken" }, { admin: true }), (e) => e.status === 404);
  const renamed = await store.update(admin, team.id, { name: "Privileged changes" }, { admin: true });
  assert.deepEqual([renamed.search.name, renamed.search.ownerId, renamed.search.ownerName], ["Privileged changes", "u-mariam", "Mariam Noor"]);
  // Once she stops sharing it, it is hers alone again.
  await store.update(mariam, team.id, { shared: false });
  assert.deepEqual((await store.list(omar)).shared, []);
  await assert.rejects(store.remove(admin, team.id, { admin: true }), (e) => e.status === 404);
  assert.equal((await store.remove(mariam, team.id)).deleted, team.id);
  assert.deepEqual(
    (await store.list(mariam)).mine.map((s) => s.name),
    ["Mine only"],
  );
  // Unknown or malformed IDs are not found; nobody signed in keeps nothing.
  await assert.rejects(store.update(mariam, "AS-000000", { name: "x" }), (e) => e.status === 404);
  await assert.rejects(store.remove(mariam, "../access.json"), (e) => e.status === 404);
  await assert.rejects(store.create({ kind: "anonymous", id: null, name: "Not signed in" }, { name: "Mine" }), (e) => e.status === 403);
});

test("kept in their file and read back after a restart; every change is in the audit log", async () => {
  auditLog.resetForTests();
  const kept = file("kept.json");
  const store = new AuditSearches(kept);
  const { search } = await store.create(mariam, { name: "Key Vault", filters: { sources: ["secrets"] } });
  await store.update(mariam, search.id, { shared: true });
  await store.update(mariam, search.id, { name: "Key Vault and secrets", filters: { sources: ["secrets"], outcomes: ["failure"] } });
  const changed = (await store.list(mariam)).mine[0].updatedAt;
  assert.equal((await store.update(mariam, search.id, { name: "Key Vault and secrets", shared: true })).search.updatedAt, changed, "nothing to change, nothing changed");
  const { search: brief } = await store.create(mariam, { name: "For a moment" });
  await store.remove(mariam, brief.id);
  await settle();
  const data = JSON.parse(fs.readFileSync(kept, "utf8"));
  assert.equal(data.version, 1);
  assert.deepEqual(
    data.searches.map((s) => [s.name, s.shared, s.ownerId]),
    [["Key Vault and secrets", true, "u-mariam"]],
  );
  // A restart reads them back: a search saved before `exact` matches what it contains, and an entry damaged by hand is
  // left out while the rest is kept.
  data.searches.push({ id: "AS-0A0B0C", name: "From before exact", ownerId: "u-mariam", ownerName: "Mariam Noor", shared: false, section: "security", filters: { range: "7d", actor: "omar", outcomes: ["denied"] }, createdAt: "2026-11-20T08:00:00.000Z", updatedAt: "2026-11-20T08:00:00.000Z" });
  data.searches.push({ id: "AS-ZZZ", name: "", ownerId: "u-x" });
  fs.writeFileSync(kept, JSON.stringify(data));
  const restarted = new AuditSearches(kept);
  const { mine } = await restarted.list(mariam);
  assert.deepEqual(
    mine.map((s) => [s.id, s.name, s.filters.sources, s.filters.outcomes, s.filters.exact]),
    [
      ["AS-0A0B0C", "From before exact", [], ["denied"], []],
      [search.id, "Key Vault and secrets", ["secrets"], ["failure"], []],
    ],
  );
  await auditLog.flush();
  const { items } = await auditLog.query({ source: "audit-searches" });
  assert.deepEqual(
    items.map((e) => e.action).reverse(),
    ["Saved an audit search", "Shared an audit search with auditors", "Changed an audit search", "Saved an audit search", "Deleted an audit search"],
    "nothing is recorded when nothing changes",
  );
  assert.ok(items.every((e) => e.category === "activity" && e.actor.name === "Mariam Noor" && e.target.startsWith("Saved search “")));
  assert.equal(items.find((e) => e.action === "Changed an audit search").detail, "renamed from “Key Vault” · now shows All activity · outcome failure · module secrets");
  assert.equal(items.find((e) => e.action === "Shared an audit search with auditors").data.searchId, search.id);
});

// ---------- the routes ----------

test("every route needs view.audit, as reading the log does (never left to Global Administrators by default)", () => {
  assert.equal(readRuleFor("/api/audit/searches").permission, "view.audit");
  for (const [method, p] of [
    ["POST", "/api/audit/searches"],
    ["PUT", "/api/audit/searches/AS-ABC123"],
    ["DELETE", "/api/audit/searches/AS-ABC123"],
    // The startup check names every route parameter "sample".
    ["PUT", "/api/audit/searches/sample"],
    ["DELETE", "/api/audit/searches/sample"],
  ]) {
    const rule = ruleFor(method, p, { body: {} });
    assert.equal(rule.permission, "view.audit", `${method} ${p}`);
    assert.equal(rule.unmapped, undefined, `${method} ${p}`);
  }
  assert.equal(ruleFor("POST", "/api/audit/searches/AS-ABC123/run", { body: {} }).unmapped, true, "nothing else is opened");
});

const app = createApp();
app.use(express.json({ limit: "16kb" }));
app.use(authorize);
app.use(authorizeRead);
// As server/index.js answers a route's refusal: its status and reason.
const errorRoute = (handler) => async (req, res) => {
  try {
    res.json(await handler(req));
  } catch (error) {
    if (!error.status) throw error;
    res.status(error.status).json({ error: error.message });
  }
};
routes.default(app, { errorRoute });
app.use((error, _req, res, _next) => res.status(500).json({ error: error.message }));
let base = "";
let server;
before(async () => {
  server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => {
  server.closeAllConnections?.();
  server.close();
});
const call = async (method, p, { body, as = null } = {}) => {
  const r = await fetch(`${base}${p}`, { method, headers: { ...(body ? { "content-type": "application/json" } : {}), ...(as ? { "x-view-as": as } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, cache: r.headers.get("cache-control"), body: await r.json().catch(() => null) };
};

test("over HTTP with the app's guards: auditors keep and share searches, a Global Administrator tidies the shared ones", async () => {
  const saved = await call("POST", "/api/audit/searches", { as: AUDITOR, body: { name: "Failed sign-ins this week", section: "signin", filters: { range: "7d", outcomes: ["failure", "denied"] } } });
  assert.equal(saved.status, 200, saved.body?.error);
  assert.deepEqual([saved.body.search.ownerId, saved.body.search.ownerName, saved.body.mine.length], [AUDITOR, "Layla Haddad", 1]);
  const team = await call("POST", "/api/audit/searches", { as: AUDITOR, body: { name: "Key Vault", shared: true, filters: { sources: ["secrets"] } } });
  assert.equal(team.status, 200);
  // Omar, another auditor, sees the shared one only, and may not change it.
  const forOmar = await call("GET", "/api/audit/searches", { as: COLLEAGUE });
  assert.deepEqual([forOmar.status, forOmar.cache, forOmar.body.mine], [200, "no-store", []]);
  assert.deepEqual(
    forOmar.body.shared.map((s) => [s.name, s.ownerName, s.canEdit]),
    [["Key Vault", "Layla Haddad", false]],
  );
  assert.equal((await call("PUT", `/api/audit/searches/${team.body.search.id}`, { as: COLLEAGUE, body: { name: "Mine now" } })).status, 403);
  assert.equal((await call("DELETE", `/api/audit/searches/${saved.body.search.id}`, { as: COLLEAGUE })).status, 404);
  // The Global Administrator (the presenter while sign-in is off) renames the shared one.
  const tidied = await call("PUT", `/api/audit/searches/${team.body.search.id}`, { body: { name: "Key Vault and secrets" } });
  assert.deepEqual([tidied.status, tidied.body.search.name, tidied.body.search.ownerName], [200, "Key Vault and secrets", "Layla Haddad"]);
  // Someone without view.audit reads and saves nothing.
  assert.equal((await call("GET", "/api/audit/searches", { as: NOBODY })).status, 403);
  assert.equal((await call("POST", "/api/audit/searches", { as: NOBODY, body: { name: "Mine" } })).status, 403);
  // A malformed ID is not found; checks come back as plain reasons.
  assert.equal((await call("DELETE", "/api/audit/searches/not-an-id", { as: AUDITOR })).status, 404);
  const unnamed = await call("POST", "/api/audit/searches", { as: AUDITOR, body: { name: "" } });
  assert.deepEqual([unnamed.status, unnamed.body.error], [400, "Name the search"]);
  const gone = await call("DELETE", `/api/audit/searches/${saved.body.search.id}`, { as: AUDITOR });
  assert.deepEqual([gone.status, gone.body.deleted, gone.body.mine.map((s) => s.name)], [200, saved.body.search.id, ["Key Vault and secrets"]]);
});

// ---------- the page's search helpers ----------

test("the log's query carries the newer filters; an object from before them still works", () => {
  const now = Date.parse("2026-11-27T12:00:00.000Z");
  const p = paramsOf({ ...EMPTY_FILTERS, range: "24h", outcomes: ["failure"], actorKinds: ["agent", "external"], sources: ["secrets"], target: " Key Vault ", ip: "10.1.", action: "Export " }, "data", "Asia/Qatar", now);
  assert.deepEqual(p, { category: "data", outcome: ["failure"], severity: null, from: "2026-11-26T12:00:00.000Z", to: null, actor: null, q: null, correlationId: null, actorKind: ["agent", "external"], source: ["secrets"], target: "Key Vault", ip: "10.1.", action: "Export", exact: [] });
  // Exact: only the fields that have a value, in the server's order.
  assert.deepEqual(paramsOf({ ...EMPTY_FILTERS, action: "Exported the audit log", severity: "info", exact: ["severity", "ip", "action", "action"] }, "all", "Asia/Qatar").exact, ["action", "severity"]);
  // A From – to period is the organisation's wall time (Asia/Qatar is UTC+3).
  const custom = paramsOf({ ...EMPTY_FILTERS, range: "custom", from: "2026-11-27T00:00", to: "2026-11-28T00:00" }, "all", "Asia/Qatar");
  assert.deepEqual([custom.category, custom.from, custom.to], [null, "2026-11-26T21:00:00.000Z", "2026-11-27T21:00:00.000Z"]);
  const before = { range: "any", from: "", to: "", outcomes: [], severity: "", actor: "mariam", q: "", correlationId: "" };
  assert.deepEqual([paramsOf(before, "all", "Asia/Qatar").actor, paramsOf(before, "all", "Asia/Qatar").actorKind, paramsOf(before, "all", "Asia/Qatar").exact], ["mariam", [], []]);
  assert.deepEqual([filtersActive(before), filtersActive(EMPTY_FILTERS), filtersActive({ ...EMPTY_FILTERS, sources: ["access"] }), filtersActive({ ...EMPTY_FILTERS, ip: "   " }), filtersActive({ ...EMPTY_FILTERS, exact: ["actor"] })], [true, false, true, false, false]);
  assert.equal(advancedCount({ ...EMPTY_FILTERS, actorKinds: ["agent", "person"], ip: "10.", q: "vault", outcomes: ["failure"], exact: ["ip"] }), 3, "the Advanced panel's own filters only, exact or not");
  assert.deepEqual(ADVANCED_KEYS, ["actorKinds", "sources", "action", "target", "ip", "correlationId"]);
  // Anything else is made a filter object the page knows; texts as long as the server reads them.
  assert.deepEqual(normalizeFilters({ range: "forever", outcomes: "failure", actorKinds: ["agent", "agent2"], sources: [" access ", "access", 3], ip: "\u0000 10.1." }), { ...EMPTY_FILTERS, actorKinds: ["agent"], sources: ["access"], ip: "10.1." });
  const long = normalizeFilters({ actor: "a".repeat(400), action: "b".repeat(400), target: "c".repeat(400), severity: "info", exact: "target,nope,severity,ip" });
  assert.deepEqual([long.actor.length, long.action.length, long.target.length, long.severity, long.exact], [200, 200, 300, "info", ["target", "severity"]]);
  assert.equal(normalizeFilters({ severity: "info" }).severity, "", "Info and above is every entry: no filter");
  assert.equal(sameFilters({ ...EMPTY_FILTERS, sources: ["b", "a"] }, { ...EMPTY_FILTERS, sources: ["a", "b"] }), true);
  assert.equal(sameFilters({ ...EMPTY_FILTERS, range: "7d" }, EMPTY_FILTERS), false);
  assert.equal(sameFilters({ ...EMPTY_FILTERS, range: "7d", from: "2026-11-01T00:00" }, { ...EMPTY_FILTERS, range: "7d" }), true, "From and To count for From – to only");
  assert.equal(sameFilters({ ...EMPTY_FILTERS, action: "Signed in", exact: ["action"] }, { ...EMPTY_FILTERS, action: "Signed in" }), false, "is and contains differ");
  assert.equal(sameFilters({ ...EMPTY_FILTERS, exact: ["action"] }, EMPTY_FILTERS), true, "exact means nothing without a value");
});

test("the chips of the filters in use, removing one, and a view in words", () => {
  const f = { ...EMPTY_FILTERS, range: "custom", from: "2026-11-27T08:00", to: "2026-11-27T18:30", outcomes: ["failure", "denied"], severity: "high", actorKinds: ["external"], sources: ["secrets"], ip: "10.1.", correlationId: "WF-123ABC" };
  const chips = chipsOf(f, { kind: (k) => ({ external: "Outside the organisation" })[k] ?? k });
  assert.deepEqual(
    chips.map((c) => c.label),
    ["27 Nov, 08:00 – 27 Nov, 18:30", "Outcome: Failure", "Outcome: Refused", "Severity: High and above", "Who is: Outside the organisation", "Module: secrets", "Address: 10.1.*", "Reference: WF-123ABC"],
  );
  assert.deepEqual(withoutChip(f, chips[1]).outcomes, ["denied"]);
  assert.deepEqual([withoutChip(f, chips[0]).range, withoutChip(f, chips[0]).from], ["any", "2026-11-27T08:00"], "From – to comes back as it was");
  assert.equal(withoutChip(f, chips.at(-1)).correlationId, "");
  assert.deepEqual(withoutChip(f, chips[5]).sources, []);
  assert.deepEqual(chipsOf(EMPTY_FILTERS), []);
  assert.deepEqual(
    chipsOf({ ...EMPTY_FILTERS, range: "custom", from: "2026-11-27T08:00" }).map((c) => c.label),
    ["From 27 Nov, 08:00"],
  );
  const words = { section: (s) => ({ signin: "Sign-ins & sessions", all: "All activity" })[s] };
  assert.equal(describeSearch("signin", { ...EMPTY_FILTERS, range: "7d", outcomes: ["failure"], actor: "omar" }, words), "Sign-ins & sessions · Last 7 days · Outcome: Failure · Who: omar");
  assert.equal(describeSearch("all", EMPTY_FILTERS, words), "All activity · every entry");
  // An exact filter reads "is “…”" (an address without its asterisk, a severity without "and above"); removing its chip
  // ends the exact match too.
  const exact = { ...EMPTY_FILTERS, severity: "medium", actor: "omar@example.com", action: "Exported the audit log", target: "Data & storage", ip: "10.1.2.3", exact: ["severity", "actor", "action", "target", "ip"] };
  const said = chipsOf(exact);
  assert.deepEqual(
    said.map((c) => c.label),
    ["Severity: Medium", "Person or agent is “omar@example.com”", "Action is “Exported the audit log”", "Target is “Data & storage”", "Address is “10.1.2.3”"],
  );
  assert.ok(said.every((c) => c.exact));
  assert.deepEqual([said[1].prefix, said[1].text], ["Person or agent is", "“omar@example.com”"]);
  assert.deepEqual(chipsOf({ ...EMPTY_FILTERS, severity: "info", exact: ["severity"] }).map((c) => c.label), ["Severity: Info"]);
  const less = withoutChip(exact, said[2]);
  assert.deepEqual([less.action, less.exact], ["", ["severity", "actor", "target", "ip"]]);
  assert.deepEqual(withoutChip(exact, said[0]).exact, ["actor", "action", "target", "ip"]);
});

test("quick searches: one click on top of the period, highlighted while the filters still match", () => {
  assert.equal(new Set(QUICK_SEARCHES.map((q) => q.id)).size, 9);
  const week = { ...EMPTY_FILTERS, range: "7d", actor: "mariam", sources: ["access"] };
  const failed = QUICK_SEARCHES.find((q) => q.id === "failed-sign-ins");
  const applied = quickFilters(failed, week);
  assert.deepEqual(applied, { ...EMPTY_FILTERS, range: "7d", outcomes: ["failure", "denied"] }, "the period stays, the rest is the quick search's");
  assert.equal(quickMatch("signin", applied)?.id, "failed-sign-ins");
  assert.equal(quickMatch("signin", { ...applied, range: "30d" })?.id, "failed-sign-ins", "whatever the period");
  assert.equal(quickMatch("signin", { ...applied, actor: "omar" }), null, "no longer once narrowed further");
  assert.equal(quickMatch("all", applied), null, "nor in another log");
  assert.equal(quickMatch("admin", EMPTY_FILTERS)?.id, "settings");
  assert.equal(quickMatch("all", { ...EMPTY_FILTERS, sources: ["secrets"] })?.id, "secrets", "Key Vault's own module");
  assert.equal(quickMatch("data", { ...EMPTY_FILTERS, action: "Export" })?.id, "exports");
  assert.equal(quickMatch("all", { ...EMPTY_FILTERS, actorKinds: ["external"] })?.id, "external");
  // An exact match is not the quick search's "and above" or "contains".
  assert.equal(quickMatch("all", { ...EMPTY_FILTERS, severity: "high", exact: ["severity"] }), null);
  assert.equal(quickMatch("data", { ...EMPTY_FILTERS, action: "Export", exact: ["action"] }), null);
  assert.equal(quickMatch("all", { ...EMPTY_FILTERS, severity: "high", exact: ["actor"] })?.id, "high", "an exact field without a value changes nothing");
});

test("filters another page stages: the times become the organisation's own From – to, to the minute", () => {
  const f = filtersFromStage({ fromIso: "2026-11-26T21:00:00.000Z", toIso: "2026-11-27T20:59:30.500Z", outcomes: ["denied", "nope"], actorKinds: ["agent"], sources: ["access"], actor: "omar@example.com", target: "Data & storage", unknown: "x" }, "Asia/Qatar");
  assert.deepEqual(f, { ...EMPTY_FILTERS, range: "custom", from: "2026-11-27T00:00", to: "2026-11-28T00:00", outcomes: ["denied"], actorKinds: ["agent"], sources: ["access"], actor: "omar@example.com", target: "Data & storage" });
  assert.deepEqual(filtersFromStage({ fromIso: "2026-11-27T09:15:59.000Z" }, "Asia/Qatar"), { ...EMPTY_FILTERS, range: "custom", from: "2026-11-27T12:15", to: "" });
  assert.deepEqual(filtersFromStage({ q: "vault", fromIso: "yesterday" }, "Asia/Qatar"), { ...EMPTY_FILTERS, q: "vault" });
  assert.deepEqual(filtersFromStage(null, "Asia/Qatar"), EMPTY_FILTERS);
  // A report's row stages exact matches: they come through (only known fields that have a value).
  assert.deepEqual(filtersFromStage({ actor: "Omar Haddad", severity: "info", target: "", exact: ["actor", "severity", "target", "category"] }, "Asia/Qatar"), { ...EMPTY_FILTERS, actor: "Omar Haddad", severity: "info", exact: ["actor", "severity"] });
  assert.deepEqual([knownSection("all", []), knownSection("signin", ["signin"]), knownSection("reports", ["signin"])], [true, true, false]);
});

test("a summary's row narrows the log to exactly its entries; hours only over a short period", () => {
  const filters = { ...EMPTY_FILTERS, range: "7d", outcomes: ["failure"] };
  const mariamRow = { key: "person|Mariam Noor|mariam@example.com", kind: "person", name: "Mariam Noor", upn: "mariam@example.com" };
  assert.deepEqual(drillFilters(filters, "actor", mariamRow), { ...filters, actor: "mariam@example.com", actorKinds: ["person"], exact: ["actor"] });
  assert.deepEqual(drillFilters(filters, "actor", { key: "agent|Yousef|", kind: "agent", name: "Yousef", upn: null }).actor, "Yousef");
  // A preview as a colleague is recorded under the previewer's account with another name: then the name tells them apart.
  const preview = { key: "person|Mariam Noor (viewing as Omar Haddad)|mariam@example.com", kind: "person", name: "Mariam Noor (viewing as Omar Haddad)", upn: "mariam@example.com" };
  assert.equal(drillFilters(filters, "actor", mariamRow, "Asia/Qatar", [mariamRow, preview]).actor, "Mariam Noor");
  assert.equal(drillFilters(filters, "actor", preview, "Asia/Qatar", [mariamRow, preview]).actor, "Mariam Noor (viewing as Omar Haddad)");
  assert.deepEqual(drillFilters(filters, "action", { key: "Exported the audit log" }), { ...filters, action: "Exported the audit log", exact: ["action"] });
  assert.equal(drillFilters(filters, "target", { key: "x".repeat(400) }).target.length, 300, "as much as the server reads");
  assert.deepEqual(drillFilters(filters, "source", { key: "secrets" }).sources, ["secrets"]);
  assert.deepEqual(drillFilters(filters, "ip", { key: "10.1.2.3" }), { ...filters, ip: "10.1.2.3", exact: ["ip"] });
  assert.deepEqual(drillFilters(filters, "outcome", { key: "denied" }).outcomes, ["denied"]);
  assert.deepEqual(drillFilters({ ...filters, severity: "low" }, "severity", { key: "high" }), { ...filters, severity: "high", exact: ["severity"] });
  assert.deepEqual(drillFilters(filters, "severity", { key: "info" }), { ...filters, severity: "info", exact: ["severity"] }, "Info alone, too");
  // A second drill keeps the first one's exact match.
  assert.deepEqual(drillFilters({ ...filters, action: "Signed in", exact: ["action"] }, "ip", { key: "10.1.2.3" }).exact, ["action", "ip"]);
  const hour = drillFilters(filters, "hour", { key: "2026-11-27T05:00:00.000Z" }, "Asia/Qatar");
  assert.deepEqual([hour.range, hour.from, hour.to, hour.outcomes], ["custom", "2026-11-27T08:00", "2026-11-27T09:00", ["failure"]]);
  const day = drillFilters(filters, "day", { key: "2026-11-26T21:00:00.000Z" }, "Asia/Qatar");
  assert.deepEqual([day.from, day.to], ["2026-11-27T00:00", "2026-11-28T00:00"]);
  const now = Date.parse("2026-11-27T12:00:00.000Z");
  assert.match(summaryLimit("hour", { from: null }, now), /14 days/);
  assert.match(summaryLimit("hour", { from: new Date(now - 30 * DAY).toISOString() }, now), /14 days/);
  assert.equal(summaryLimit("hour", { from: new Date(now - 7 * DAY).toISOString() }, now), null);
  assert.equal(summaryLimit("day", { from: null }, now), null);
});

test("on the file store, every summary row's drill opens exactly as many entries as the row counts", async () => {
  auditLog.resetForTests();
  const at = (ip, fn) => auditContext.run({ ip }, fn);
  const mariamNoor = { kind: "signed-in", name: "Mariam Noor", upn: "mariam@example.com", id: "u1" };
  const preview = { kind: "view-as", name: "Omar Haddad", presenter: { name: "Mariam Noor", upn: "mariam@example.com", id: "u1" }, signedInAs: "mariam@example.com" };
  const omarHaddad = { kind: "signed-in", name: "Omar Haddad", upn: "omar@example.com", id: "u2" };
  const yousef = { kind: "agent", name: "Yousef", id: "operations" };
  // Values that contain one another, so a "contains" or "starts with" match would count more than the row.
  at("10.1.2.3", () => auditLog.record({ category: "signin", action: "Signed in", actor: mariamNoor, source: "sign-in" }));
  at("10.1.2.30", () => auditLog.record({ category: "signin", action: "Signed in again", actor: omarHaddad, source: "sign-in" }));
  at("10.1.2.3", () => auditLog.record({ category: "admin", action: "Changed Key Vault", actor: mariamNoor, target: "Data & storage", source: "settings" }));
  at("10.1.2.3", () => auditLog.record({ category: "admin", action: "Changed Key Vault", actor: preview, target: "Data & storage backups", source: "settings" }));
  at("10.1.2.30", () => auditLog.record({ category: "security", action: "Refused: permission missing", outcome: "denied", actor: omarHaddad, target: "/api/admin/settings", source: "access" }));
  auditLog.record({ category: "agent", action: "Platform action failed", outcome: "failure", actor: yousef, target: "x".repeat(400), source: "platform-actions" });
  auditLog.record({ category: "system", action: "Server error", outcome: "failure", severity: "high", source: "server" });
  auditLog.record({ category: "system", action: "Audit entries not recorded", outcome: "failure", severity: "critical", source: "audit-log" });
  await auditLog.flush();
  const zone = "Asia/Qatar";
  let checked = 0;
  for (const by of ["actor", "action", "target", "ip", "source", "outcome", "severity", "day", "hour"]) {
    const params = paramsOf(EMPTY_FILTERS, "all", zone);
    const { rows } = await auditLog.aggregate(params, by, { timeZone: zone, top: 100 });
    for (const row of rows.filter((r) => r.count > 0)) {
      const drilled = drillFilters(EMPTY_FILTERS, by, row, zone, rows);
      const { items } = await auditLog.query({ ...paramsOf(drilled, "all", zone), limit: 500 });
      assert.equal(items.length, row.count, `${by} “${String(row.label ?? row.key).slice(0, 40)}”: ${row.count} in the summary, ${items.length} shown`);
      checked += 1;
    }
  }
  assert.ok(checked >= 30, `${checked} rows checked`);
  // Without exact, the address that starts with 10.1.2.3 would have shown 10.1.2.30's entries too.
  assert.equal((await auditLog.query({ ip: "10.1.2.3" })).items.length, 5);
  assert.equal((await auditLog.query({ ip: "10.1.2.3", exact: "ip" })).items.length, 3);
});
