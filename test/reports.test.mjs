// Reports (server/reports, server/routes/reports.js): the platform's own reports over a period, made from the audit log,
// the AI meter, Access management, Monitoring & alerts and the NOC's alert centre, all in one document shape; their CSV
// export, their summary by email, and scheduled reports. A real Express app on a local port with the app's guards. Every
// store is a temporary file: nothing reaches Azure SQL, Microsoft Graph or a mailbox (the sender is the test's own).
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "reports-test-"));
process.on("exit", () => fs.rmSync(scratch, { recursive: true, force: true }));
const file = (name, ext = "json") => path.join(scratch, `${name}.${ext}`);
for (const key of ["PUBLIC_HOSTNAME", "ACCESS_REQUIRE_SIGN_IN", "AUTH_SIGN_IN", "ACCESS_ADMINS", "SQL_SERVER", "SQL_DATABASE", "DIRECTORY_SNAPSHOT_FILE", "REPORTS_SCHEDULER", "COPILOT_EXTERNAL_DEFAULT_ROLE"]) delete process.env[key];
for (const [key, value] of Object.entries({ ACS_ENDPOINT: "https://acs.example.invalid", VOICELIVE_ENDPOINT: "https://ai.example.invalid", EMBEDDING_ENDPOINT: "https://ai.example.invalid", SEARCH_ENDPOINT: "https://search.example.invalid", CHAT_DEPLOYMENT: "" })) process.env[key] ??= value;
Object.assign(process.env, {
  // The organisation's own tenant (the bundled directory and its role assignments stay out), with one other organisation
  // allowed to sign in.
  AZURE_TENANT_ID: "bbbbbbbb-0000-4000-8000-000000000000",
  COPILOT_ENTRA_ALLOWED_TENANTS: "cccccccc-0000-4000-8000-000000000000",
  AUDIT_LOG_STORE: "file",
  AUDIT_LOG_FILE: file("audit-log", "jsonl"),
  AI_USAGE_FILE: file("ai-usage"),
  REPORTS_FILE: file("reports"),
  SETTINGS_FILE: file("settings"),
  ACCESS_FILE: file("access"),
  DIRECTORY_FILE: file("directory"),
  AGENT_ACCESS_FILE: file("agent-access"),
  HUMAN_LOOP_FILE: file("human-loop"),
  SYSTEM_HEALTH_FILE: file("system-health"),
  PLATFORM_EVENTS_FILE: file("events"),
  NOC_ALERTS_FILE: file("noc-alerts"),
  EMAILS_FILE: file("emails"),
});

const uid = (n) => `eeeeeeee-0000-4000-8000-${String(n).padStart(12, "0")}`;
const [READER, AUDITOR, NOROLE, FATIMA] = [1, 2, 3, 4].map(uid);
const SECURITY_TEAM = uid(10);
const user = (id, name, upn) => ({ id, displayName: name, userPrincipalName: upn, mail: upn, jobTitle: null, department: null, accountEnabled: true, userType: "Member" });
fs.writeFileSync(
  process.env.DIRECTORY_FILE,
  JSON.stringify({
    version: 1,
    source: "live",
    syncedAt: "2026-11-01T00:00:00.000Z",
    users: [user(READER, "Nadia Saleh", "nadia@contoso.test"), user(AUDITOR, "Hamad Saleh", "hamad@contoso.test"), user(NOROLE, "Omar Haddad", "omar@contoso.test"), user(FATIMA, "Fatima Rahman", "fatima@contoso.test")],
    groups: [{ id: SECURITY_TEAM, displayName: "Security team", description: null, mail: "security@contoso.test", securityEnabled: true, kind: "Security", memberIds: [FATIMA], otherMembers: 0 }],
  }),
);

const express = (await import("express")).default;
const { createApp } = await import("../server/routing.js");
const { config } = await import("../server/config.js");
const { auditLog, EXACT_FIELDS } = await import("../server/audit-log.js");
const { aiUsage } = await import("../server/ai-usage.js");
const { access, authorize, authorizeRead, readRuleFor, ruleFor } = await import("../server/access.js");
const { directory } = await import("../server/directory.js");
const { people } = await import("../server/entra-people.js");
const { settings } = await import("../server/settings.js");
const { CATEGORIES, REPORTS } = await import("../server/reports/catalog.js");
const { MAX_CUSTOM_DAYS, partsOf, periodOf, zonedTime } = await import("../server/reports/periods.js");
const { csvCell, delivery, reportCsv, runReport, sendReport } = await import("../server/reports/engine.js");
const { checkSchedule, HISTORY_KEPT, isDue, MAX_SCHEDULES, schedules, slotAfter, slotBefore, tick } = await import("../server/reports/schedules.js");
const routes = await import("../server/routes/reports.js");
people.token = async () => {
  throw new Error("no Microsoft Graph in the tests");
};
await directory.load();
await access.load();
await settings.load();

// The presenter is the Global Administrator while sign-in is off. Nadia reads reports (Audit & logs only), Hamad is an
// auditor (finance figures and operations too), Omar has no role; the Security team holds Global Administrator for two
// days, and Lina of another organisation is an auditor for a month.
const presenter = { kind: "presenter", ...access.presenter() };
const reader = { kind: "user", id: READER, name: "Nadia Saleh", upn: "nadia@contoso.test", user: directory.user(READER) };
const readerRole = await access.createRole({ name: "Report reader", permissions: ["view.audit"] }, presenter);
await access.assign({ principalType: "user", principalId: READER, roleId: readerRole.id }, presenter);
await access.assign({ principalType: "user", principalId: AUDITOR, roleId: "auditor" }, presenter);
await access.assign({ principalType: "group", principalId: SECURITY_TEAM, roleId: "global-admin", hours: 48, justification: "Incident response" }, presenter);
await access.assign({ principalType: "external", principalUpn: "lina@partner.example", principalName: "Lina Haddad", roleId: "auditor", hours: 30 * 24 }, presenter);

const app = createApp();
app.use(express.json({ limit: "64kb" }));
app.use(authorize);
app.use(authorizeRead);
routes.default(app, { broadcast: () => {} });
app.use((error, _req, res, _next) => res.status(500).json({ error: error.message }));
// The app's own startup check of every changing route against the permission table.
const coverage = access.measure(app);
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
  const raw = Buffer.from(await r.arrayBuffer());
  const text = raw.toString("utf8");
  let data = null;
  try {
    data = JSON.parse(text);
  } catch {
    data = null;
  }
  return { status: r.status, type: r.headers.get("content-type") ?? "", disposition: r.headers.get("content-disposition") ?? "", nosniff: r.headers.get("x-content-type-options"), raw, text, body: data };
};
const get = (p, options) => call("GET", p, options);
const post = (p, body, options = {}) => call("POST", p, { ...options, body });
const put = (p, body, options = {}) => call("PUT", p, { ...options, body });
const del = (p, options) => call("DELETE", p, options);

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const QATAR = "Asia/Qatar";
const iso = (ms) => new Date(ms).toISOString();
const mariam = { kind: "signed-in", name: "Mariam Noor", upn: "mariam@contoso.test", id: "u-mariam" };
const omar = { kind: "signed-in", name: "Omar Haddad", upn: "omar@contoso.test", id: NOROLE };
const yousef = { kind: "agent", name: "Yousef", id: "operations" };
const lina = { kind: "external", name: "Lina Haddad", upn: "lina@partner.example" };
const kpisOf = (doc) => Object.fromEntries(doc.kpis.map((k) => [k.id, k]));
const tableOf = (doc, id) => doc.tables.find((t) => t.id === id);
/** What Audit & logs shows for a stage: its section's category (or every one), its filters as the API reads them. */
async function opened(stage) {
  const input = { limit: 500, ...(stage.section === "all" ? {} : { category: stage.section }) };
  for (const [key, value] of Object.entries(stage.filters)) {
    if (key === "fromIso") input.from = value;
    else if (key === "toIso") input.to = value;
    else input[key] = Array.isArray(value) ? value.join(",") : value;
  }
  return (await auditLog.query(input)).items;
}

// ---------- the one document shape ----------

const UNITS = new Set(["count", "pct", "usd", "tokens", "ms", "min", "text"]);
const TONES = new Set(["ok", "warn", "bad", "neutral"]);
const TYPES = new Set(["text", "count", "number", "pct", "usd", "tokens", "ms", "min", "time", "actor", "outcome", "severity", "tone", "duration"]);
const NUMERIC = new Set(["count", "number", "pct", "usd", "tokens", "ms", "min", "duration"]);
const LEVELS = new Set(["high", "medium", "low", "info"]);
const STAGE_FILTERS = new Set(["fromIso", "toIso", "outcomes", "severity", "actor", "q", "correlationId", "actorKinds", "sources", "target", "ip", "action", "exact"]);
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

function assertStage(stage, where) {
  assert.match(stage.section, /^[a-z][\w:-]{0,60}$/i, where);
  assert.match(stage.filters.fromIso, ISO, where);
  assert.match(stage.filters.toIso, ISO, where);
  for (const key of Object.keys(stage.filters)) assert.ok(STAGE_FILTERS.has(key), `${where}: ${key}`);
  // Whole values only for filters that are set, each once.
  const exact = stage.filters.exact ?? [];
  assert.ok(Array.isArray(exact) && new Set(exact).size === exact.length, where);
  for (const field of exact) assert.ok(EXACT_FIELDS.includes(field) && stage.filters[field] != null, `${where}: exact ${field}`);
}

function assertShape(doc, id) {
  assert.equal(doc.id, id);
  for (const key of ["title", "category", "description", "summary", "generatedAt", "timeZone"]) assert.equal(typeof doc[key], "string", `${id}.${key}`);
  assert.ok(CATEGORIES.some((c) => c.id === doc.category), id);
  assert.ok(["sql", "file"].includes(doc.store));
  assert.ok(doc.degraded === null || typeof doc.degraded === "string");
  assert.ok(doc.note === null || typeof doc.note === "string");
  assert.deepEqual(Object.keys(doc.currency).sort(), ["code", "qarPerUsd"]);
  for (const key of ["from", "to"]) {
    assert.match(doc.period[key], ISO);
    assert.match(doc.period.previous[key], ISO);
  }
  assert.ok(["hour", "day"].includes(doc.period.bucket));
  assert.ok(doc.summary.length > 20, `${id}: ${doc.summary}`);
  assert.ok(doc.kpis.length && doc.tables.length, id);
  for (const k of doc.kpis) {
    const where = `${id}.${k.id}`;
    assert.equal(typeof k.label, "string", where);
    assert.ok(k.value === null || Number.isFinite(k.value), where);
    assert.ok(k.previous === null || Number.isFinite(k.previous), where);
    assert.ok(UNITS.has(k.unit) && TONES.has(k.tone), where);
    if (k.unit === "text") assert.equal(typeof k.text, "string", where);
  }
  for (const c of doc.charts) {
    assert.ok(["timeline", "bars"].includes(c.kind) && UNITS.has(c.unit), `${id}.${c.id}`);
    if (c.kind === "timeline") assert.ok(["hour", "day"].includes(c.bucket), `${id}.${c.id}`);
    const keys = c.series.map((s) => s.key).sort();
    for (const p of c.points) {
      assert.equal(typeof p.label, "string", `${id}.${c.id}`);
      assert.deepEqual(Object.keys(p.values).sort(), keys, `${id}.${c.id}`);
      assert.ok(Object.values(p.values).every(Number.isFinite), `${id}.${c.id}`);
      if (c.kind === "timeline") assert.match(p.at, ISO);
    }
  }
  assert.equal(new Set(doc.tables.map((t) => t.id)).size, doc.tables.length, `${id}: table IDs`);
  for (const t of doc.tables) {
    const where = `${id}.${t.id}`;
    assert.ok(t.rows.length <= 25, where);
    assert.equal(typeof t.title, "string", where);
    for (const c of t.columns) assert.ok(TYPES.has(c.type), `${where}.${c.key}`);
    for (const row of t.rows) {
      for (const c of t.columns) {
        const v = row[c.key];
        if (v == null) continue;
        if (NUMERIC.has(c.type)) assert.ok(Number.isFinite(v), `${where}.${c.key}: ${v}`);
        if (c.type === "time") assert.match(v, ISO, `${where}.${c.key}`);
        if (c.type === "actor") assert.equal(typeof v.name, "string", `${where}.${c.key}`);
        if (c.type === "tone") assert.ok(TONES.has(v) && typeof row[`${c.key}Text`] === "string", `${where}.${c.key}`);
      }
      if (row._drill) assertStage(row._drill, where);
    }
    if (t.drill) assertStage(t.drill, where);
  }
  for (const f of doc.findings) {
    assert.ok(LEVELS.has(f.level) && typeof f.title === "string" && typeof f.detail === "string", `${id}: ${f.title}`);
    if (f.drill) assertStage(f.drill, `${id}: ${f.title}`);
    if (f.go) assert.ok(typeof f.go.view === "string" && typeof f.go.label === "string", `${id}: ${f.title}`);
  }
  for (const l of doc.links) assert.ok(typeof l.label === "string" && typeof l.view === "string", id);
}

/** The platform's week: something in every category, two days ago, and a little AI. */
async function seedEverything(t, now = Date.now()) {
  auditLog.resetForTests();
  aiUsage.resetForTests();
  t.mock.timers.enable({ apis: ["Date"], now: now - 2 * DAY });
  auditLog.record({ category: "signin", action: "Signed in", actor: mariam, source: "sign-in", request: { ip: "10.1.0.5" } });
  auditLog.record({ category: "admin", action: "Changed Key Vault", actor: mariam, target: "Data & storage", detail: "vault: kv-a → kv-b", source: "settings" });
  auditLog.record({ category: "access", action: "Assigned Global Administrator", actor: mariam, target: "Omar Haddad", source: "access", severity: "high" });
  auditLog.record({ category: "security", action: "Refused: permission missing", outcome: "denied", actor: omar, target: "/api/admin/settings", source: "api", request: { ip: "10.9.0.1" } });
  auditLog.record({ category: "agent", action: "A mission completed", actor: yousef, target: "WF-123ABC", source: "workflows" });
  auditLog.record({ category: "agent", action: "Platform action failed", outcome: "failure", actor: yousef, target: "crm.update", detail: "Dynamics 365 refused it", source: "platform-actions" });
  auditLog.record({ category: "approval", action: "An AI agent asks for approval", actor: yousef, target: "Purchase order PO-1", source: "events" });
  auditLog.record({ category: "approval", action: "Approved an AI agent's request in Microsoft Teams", actor: mariam, target: "Yousef · Raise a purchase order", source: "access" });
  auditLog.record({ category: "approval", action: "An approval request expired: Refund", outcome: "failure", actor: { kind: "system", name: "The platform" }, source: "agent-access" });
  auditLog.record({ category: "communication", action: "Sent an email", actor: yousef, target: "Hamad <hamad@contoso.test>", source: "mailer" });
  auditLog.record({ category: "communication", action: "A WhatsApp message arrived", actor: { kind: "external", name: "+974 5555 0000" }, source: "whatsapp" });
  auditLog.record({ category: "communication", action: "A message was not delivered", outcome: "failure", actor: yousef, source: "events" });
  auditLog.record({ category: "integration", action: "Dynamics 365 refused a change: case", outcome: "failure", actor: { kind: "system", name: "Dynamics 365 sync" }, target: "Dynamics 365", source: "dynamics" });
  auditLog.record({ category: "integration", action: "Called the MCP server", actor: lina, target: "request_work", source: "copilot" });
  auditLog.record({ category: "system", action: "Server error", outcome: "failure", severity: "high", target: "GET /api/x", source: "server" });
  auditLog.record({ category: "data", action: "Exported the audit log", actor: mariam, target: "12 entries", source: "audit-log", severity: "medium" });
  auditLog.record({ category: "data", action: "Downloaded a file", actor: mariam, target: "/api/recordings/x.wav", source: "api" });
  t.mock.timers.reset();
  aiUsage.record({ at: iso(now - 2 * DAY), workload: "assistant", model: "gpt-5.6-luna-2026-07-09", agent: "operations", user: "Mariam Noor", via: "teams", input: 3000, output: 800, cost: 0.004, ms: 1500 });
  aiUsage.record({ at: iso(now - HOUR), workload: "orchestrator", model: "custom-model-x", via: "console", input: 1000, output: 100, priced: false, status: "error", ms: 300 });
  await auditLog.flush();
}

// ---------- periods ----------

test("periods: rolling ones, calendar months in the organisation's time zone, custom bounds, and the previous period", () => {
  // 28 Nov 2026 00:30 UTC: 03:30 in Qatar.
  const now = Date.parse("2026-11-28T00:30:00.000Z");
  const day = periodOf({ period: "24h" }, now, QATAR);
  assert.deepEqual([day.from, day.to, day.bucket, day.previous.from, day.previous.to, day.previous.label], ["2026-11-27T00:30:00.000Z", "2026-11-28T00:30:00.000Z", "hour", "2026-11-26T00:30:00.000Z", "2026-11-27T00:30:00.000Z", "the 24 hours before"]);
  const week = periodOf({ period: "7d" }, now, QATAR);
  assert.deepEqual([Date.parse(week.to) - Date.parse(week.from), week.bucket, week.previous.to, week.label], [7 * DAY, "day", week.from, "Last 7 days"]);
  assert.equal(periodOf({}, now, QATAR).id, "7d", "a week unless said otherwise");
  assert.equal(Date.parse(periodOf({ period: "90d" }, now, QATAR).to) - Date.parse(periodOf({ period: "90d" }, now, QATAR).from), 90 * DAY);

  // This month so far, from Qatar's 1 November (21:00 UTC on 31 October); its previous period is as long, just before.
  const month = periodOf({ period: "month" }, now, QATAR);
  assert.deepEqual([month.from, month.to, month.label], ["2026-10-31T21:00:00.000Z", "2026-11-28T00:30:00.000Z", "This month (November 2026)"]);
  assert.equal(month.previous.to, month.from);
  assert.equal(Date.parse(month.previous.to) - Date.parse(month.previous.from), Date.parse(month.to) - Date.parse(month.from));
  // 22:30 UTC on 30 November is already 1 December in Qatar; on New Year's Day last month is December.
  assert.equal(periodOf({ period: "month" }, Date.parse("2026-11-30T22:30:00.000Z"), QATAR).from, "2026-11-30T21:00:00.000Z");
  const december = periodOf({ period: "last-month" }, Date.parse("2027-01-01T00:00:00.000Z"), QATAR);
  assert.deepEqual([december.from, december.to, december.label, december.previous.from], ["2026-11-30T21:00:00.000Z", "2026-12-31T21:00:00.000Z", "Last month (December 2026)", "2026-10-30T21:00:00.000Z"]);

  // Custom: it ends now at the latest, lasts at most 400 days, and starts before it ends.
  const custom = periodOf({ period: "custom", from: "2026-11-01T05:00:00.000Z", to: "2026-12-31T00:00:00.000Z" }, now, QATAR);
  assert.deepEqual([custom.from, custom.to, custom.previous.to], ["2026-11-01T05:00:00.000Z", "2026-11-28T00:30:00.000Z", "2026-11-01T05:00:00.000Z"]);
  assert.equal(custom.label, "1 Nov 2026, 08:00 to 28 Nov 2026, 03:30");
  assert.equal(periodOf({ period: "custom", from: "2025-10-24T00:30:00.000Z", to: "2026-11-28T00:30:00.000Z" }, now, QATAR).id, "custom", "400 days is allowed");
  assert.equal(MAX_CUSTOM_DAYS, 400);
  for (const [input, message] of [
    [{ period: "custom", from: "2025-10-23T00:00:00.000Z", to: "2026-11-28T00:00:00.000Z" }, /at most 400 days/],
    [{ period: "custom", from: "2026-11-02T00:00:00.000Z", to: "2026-11-01T00:00:00.000Z" }, /after the start/],
    [{ period: "custom", from: "2026-12-01T00:00:00.000Z", to: "2026-12-02T00:00:00.000Z" }, /start before now/],
    [{ period: "custom", from: "yesterday", to: "today" }, /dates and times/],
    [{ period: "forever" }, /Choose a period/],
  ])
    assert.throws(() => periodOf(input, now, QATAR), (e) => e.status === 400 && message.test(e.message), JSON.stringify(input));
});

// ---------- the catalog and who may run what ----------

test("the catalog: four categories, fourteen reports; one a person may not run is locked with the permission it needs", async () => {
  const mine = (await get("/api/reports")).body;
  assert.deepEqual(
    mine.categories.map((c) => [c.id, c.label]),
    [
      ["security", "Security & access"],
      ["ai", "AI workforce"],
      ["operations", "Operations"],
      ["compliance", "Compliance"],
    ],
  );
  assert.deepEqual(
    mine.reports.map((r) => r.id),
    ["security", "access", "admin-changes", "people", "agents", "ai-usage", "ai-cost", "approvals", "communications", "integrations", "system-health", "noc", "data-access", "compliance"],
  );
  assert.ok(mine.reports.every((r) => !r.locked && /^[A-Z][A-Za-z0-9]+$/.test(r.icon) && r.description && r.sources.length && r.scheduled === 0));
  assert.deepEqual(
    mine.periods.map((p) => p.id),
    ["24h", "7d", "30d", "month", "last-month", "90d", "custom"],
  );
  assert.deepEqual([mine.canManage, mine.timeZone], [true, QATAR]);

  // Nadia reads reports without finance figures or the operations pages: AI cost and the NOC say what they need.
  const hers = (await get("/api/reports", { as: READER })).body;
  assert.equal(hers.canManage, false);
  assert.deepEqual(
    hers.reports.filter((r) => r.locked).map((r) => [r.id, r.lockedReason]),
    [
      ["ai-cost", "Needs the “Finance figures” permission"],
      ["noc", "Needs the “Dashboards and operations” permission"],
    ],
  );
  const refused = await get("/api/reports/ai-cost?period=7d", { as: READER });
  assert.equal(refused.status, 403);
  assert.deepEqual([refused.body.error, refused.body.permission, refused.body.permissionLabel], ["AI cost & budget needs the “Finance figures” permission", "view.finance", "Finance figures"]);
  // An auditor may run every report, and still neither emails nor schedules them; no role, no reports.
  const his = (await get("/api/reports", { as: AUDITOR })).body;
  assert.deepEqual([his.reports.filter((r) => r.locked).length, his.canManage], [0, false]);
  assert.equal((await get("/api/reports", { as: NOROLE })).status, 403);
  assert.ok(REPORTS.every((r) => r.id !== "schedules"));
});

test("the rules: reads need Audit & logs; schedules and emailing a Global Administrator; every changing route has its rule", () => {
  for (const p of ["/api/reports", "/api/reports/security", "/api/reports/ai-cost/export"]) assert.equal(readRuleFor(p).permission, "view.audit", p);
  for (const p of ["/api/reports/schedules", "/api/reports/schedules/RS-ABCDEF"]) assert.equal(readRuleFor(p).permission, "*", p);
  for (const [method, p] of [
    ["POST", "/api/reports/security/send"],
    ["POST", "/api/reports/schedules"],
    ["PUT", "/api/reports/schedules/RS-ABCDEF"],
    ["DELETE", "/api/reports/schedules/RS-ABCDEF"],
    ["POST", "/api/reports/schedules/RS-ABCDEF/run"],
  ]) {
    const rule = ruleFor(method, p, { body: {} });
    assert.deepEqual([rule.permission, Boolean(rule.unmapped)], ["*", false], `${method} ${p}`);
  }
  // As the app checks at its start: no changing route of the Reports area falls back to "unmapped".
  assert.deepEqual(coverage.unmapped, []);
  for (const route of ["POST /api/reports/:id/send", "POST /api/reports/schedules", "PUT /api/reports/schedules/:scheduleId", "DELETE /api/reports/schedules/:scheduleId", "POST /api/reports/schedules/:scheduleId/run"]) assert.ok(coverage.globalAdmin.includes(route), route);
});

// ---------- every report ----------

test("every report runs on the file store and returns the one document shape", async (t) => {
  await seedEverything(t);
  const docs = {};
  for (const r of REPORTS) {
    const doc = await runReport(r.id, { period: "7d" }, { identity: presenter });
    assertShape(doc, r.id);
    assert.equal(doc.degraded, null, `${r.id}: ${doc.degraded}`);
    assert.deepEqual([doc.title, doc.category, doc.store, doc.timeZone], [r.title, r.category, "file", QATAR]);
    assert.deepEqual(doc.generatedBy, { name: presenter.name, upn: presenter.upn ?? null });
    docs[r.id] = doc;
  }
  // What each found in the week.
  const sec = kpisOf(docs.security);
  assert.deepEqual([sec.signins.value, sec.refused.value, sec.high.value, sec.external.value], [1, 1, 2, 1]);
  const ppl = tableOf(docs.people, "by-person").rows.find((r) => r.actor.name === "Mariam Noor");
  assert.deepEqual([ppl.count, ppl.changes, ppl.denied, ppl._drill.filters.actor, ppl._drill.filters.actorKinds, ppl._drill.filters.exact], [6, 2, 0, "mariam@contoso.test", ["person"], ["actor"]]);
  assert.ok(tableOf(docs.people, "by-person").rows.some((r) => r.actor.name === "Lina Haddad"), "another organisation's person at work");
  assert.ok(!tableOf(docs.people, "by-person").rows.some((r) => r.actor.name === "+974 5555 0000"), "not someone who only wrote in");
  const agents = kpisOf(docs.agents);
  assert.deepEqual([agents.actions.value, agents.failures.value, agents.success.value, agents.asked.value], [2, 1, 50, 1]);
  const approvals = kpisOf(docs.approvals);
  assert.deepEqual([approvals.requests.value, approvals.approved.value, approvals.declined.value, approvals.expired.value], [1, 1, 0, 1]);
  assert.deepEqual(
    tableOf(docs.approvals, "by-channel").rows.map(({ _drill, ...row }) => [row, _drill.section, _drill.filters.q]),
    [[{ way: "Microsoft Teams", decisions: 1, approved: 1, declined: 0 }, "approval", "in Microsoft Teams"]],
  );
  const comms = kpisOf(docs.communications);
  assert.deepEqual([comms.messages.value, comms.failures.value, comms.email.value, comms.whatsapp.value], [3, 1, 1, 1]);
  assert.ok(tableOf(docs.communications, "latest-failures").columns.every((c) => !["target", "detail"].includes(c.key)), "never what a message said");
  assert.deepEqual(
    tableOf(docs.integrations, "by-system").rows.map((r) => [r.system, r.count, r.failures]),
    [
      ["Dynamics 365", 1, 1],
      ["request_work", 1, 0],
    ],
  );
  assert.deepEqual([kpisOf(docs["data-access"]).exports.value, kpisOf(docs["data-access"]).downloads.value], [1, 1]);
  assert.ok(docs["data-access"].findings.some((f) => f.title === "The audit log was exported 1 time"));
  assert.equal(kpisOf(docs["system-health"]).failures.value, 1);
  assert.deepEqual([kpisOf(docs["ai-usage"]).calls.value, kpisOf(docs["ai-usage"]).errors.value], [2, 1]);
  assert.deepEqual(
    tableOf(docs["ai-cost"], "unpriced").rows.map((r) => r.model),
    ["custom-model-x"],
  );
  const comp = kpisOf(docs.compliance);
  assert.deepEqual([comp.store.text, comp.integrity.text, comp["sign-in"].text], ["A local file", "Not verified in 90 days", "Not required"]);
  assert.ok(docs.compliance.findings.some((f) => f.title === "The audit log's integrity was not verified in the last 30 days"));
});

test("figures carry the previous period's, for the change: the security overview over 24 hours", async (t) => {
  auditLog.resetForTests();
  const now = Date.now();
  t.mock.timers.enable({ apis: ["Date"], now: now - 30 * HOUR });
  for (let i = 0; i < 3; i++) auditLog.record({ category: "security", action: "Refused: permission missing", outcome: "denied", actor: omar, target: "/api/admin", source: "api", request: { ip: "10.9.0.1" } });
  auditLog.record({ category: "signin", action: "Signed in", actor: mariam, source: "sign-in" });
  auditLog.record({ category: "signin", action: "Signed in", actor: omar, source: "sign-in" });
  t.mock.timers.setTime(now - 2 * HOUR);
  for (let i = 0; i < 25; i++) auditLog.record({ category: "security", action: "Refused: not signed in", outcome: "denied", actor: { kind: "anonymous", name: "Not signed in" }, target: "/api/x", source: "api", request: { ip: "203.0.113.7" } });
  auditLog.record({ category: "signin", action: "Signed in", actor: mariam, source: "sign-in" });
  auditLog.record({ category: "system", action: "The audit log's integrity check found a problem", outcome: "failure", severity: "critical", source: "audit-log" });
  t.mock.timers.reset();
  await auditLog.flush();

  const doc = await runReport("security", { period: "24h" }, { identity: presenter, now });
  const k = kpisOf(doc);
  assert.deepEqual([k.signins.value, k.signins.previous], [1, 2]);
  assert.deepEqual([k.refused.value, k.refused.previous, k.refused.tone, k.refused.hint], [25, 3, "warn", "From 1 address"]);
  assert.deepEqual([k.high.value, k.high.previous, k.high.tone, k.high.hint], [1, 0, "bad", "1 critical"]);
  const addresses = tableOf(doc, "addresses");
  assert.deepEqual(
    addresses.rows.map((r) => [r.ip, r.count]),
    [["203.0.113.7", 25]],
  );
  assert.deepEqual(addresses.rows[0]._drill, { section: "security", filters: { fromIso: doc.period.from, toIso: doc.period.to, ip: "203.0.113.7", outcomes: ["denied"], exact: ["ip"] } });
  const titles = doc.findings.map((f) => f.title);
  for (const title of ["1 critical event", "25 refused requests from 203.0.113.7", "Refused requests more than doubled"]) assert.ok(titles.includes(title), title);
  assert.deepEqual(doc.findings.find((f) => f.title === "1 critical event").drill.filters.severity, "critical");
  const chart = doc.charts.find((c) => c.id === "security-activity");
  assert.equal(chart.bucket, "hour");
  assert.ok(chart.points.length >= 24 && chart.points.length <= 25, `${chart.points.length} hours`);
  assert.equal(
    chart.points.reduce((n, p) => n + p.values.refused, 0),
    25,
  );
  assert.match(doc.summary, /^1 sign-in and 0 failed sign-ins over the last 24 hours; 25 requests refused from 1 address\. 1 high or critical event/);
});

test("administration changes made out of hours are counted, listed and raised as a finding", async (t) => {
  auditLog.resetForTests();
  const now = Date.now();
  const p = partsOf(now - 2 * DAY, QATAR);
  t.mock.timers.enable({ apis: ["Date"], now: zonedTime(p.year, p.month, p.day, 22, 30, QATAR) });
  auditLog.record({ category: "admin", action: "Changed Microsoft Entra ID sign-in", actor: mariam, target: "Copilot & MCP sign-in", source: "settings" });
  t.mock.timers.setTime(zonedTime(p.year, p.month, p.day, 10, 0, QATAR));
  auditLog.record({ category: "admin", action: "Changed the branding", actor: omar, target: "Brand & look", source: "settings" });
  auditLog.record({ category: "admin", action: "Changed Key Vault", outcome: "failure", actor: omar, target: "Data & storage", source: "settings" });
  t.mock.timers.reset();
  await auditLog.flush();

  const doc = await runReport("admin-changes", { period: "7d" }, { identity: presenter, now });
  const k = kpisOf(doc);
  assert.deepEqual([k.changes.value, k.people.value, k.areas.value, k.failures.value, k["out-of-hours"].value, k["out-of-hours"].tone], [3, 2, 3, 1, 1, "warn"]);
  assert.deepEqual(
    tableOf(doc, "out-of-hours").rows.map((r) => r.action),
    ["Changed Microsoft Entra ID sign-in"],
  );
  const late = doc.findings.find((f) => /out of hours/.test(f.title));
  assert.equal(late.title, "1 change made out of hours");
  assert.match(late.detail, /^Before 07:00 or after 19:00 \(Asia\/Qatar\): the latest by Mariam Noor at .+ \(Changed Microsoft Entra ID sign-in\)\.$/);
  const byPerson = tableOf(doc, "by-person");
  assert.deepEqual(
    byPerson.rows.map((r) => [r.actor.name, r.count, r.failures]),
    [
      ["Omar Haddad", 2, 1],
      ["Mariam Noor", 1, 0],
    ],
  );
  assert.deepEqual(byPerson.rows[0]._drill, { section: "admin", filters: { fromIso: doc.period.from, toIso: doc.period.to, actor: "omar@contoso.test", actorKinds: ["person"], exact: ["actor"] } });
  assert.deepEqual(tableOf(doc, "by-area").rows.find((r) => r.area === "Data & storage")._drill.filters, { fromIso: doc.period.from, toIso: doc.period.to, target: "Data & storage", exact: ["target"] });
});

test("a row's drill opens exactly its own entries in Audit & logs, never a name, action or address that only contains it", async (t) => {
  auditLog.resetForTests();
  const ali = { kind: "signed-in", name: "Ali", upn: "ali@contoso.test", id: "u-ali" };
  const mohammed = { kind: "signed-in", name: "Mohammed Ali", upn: "mohammed.ali@contoso.test", id: "u-mohammed" };
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() - DAY });
  for (const [actor, action, times] of [
    [ali, "Changed Key Vault", 2],
    [ali, "Changed Key Vault access policy", 1],
    [mohammed, "Changed Key Vault access policy", 3],
  ])
    for (let i = 0; i < times; i++) auditLog.record({ category: "admin", action, actor, target: "Data & storage", source: "settings" });
  // Ali's work on a case is his; someone outside who only wrote in is not one of the platform's people.
  auditLog.record({ category: "case", action: "Made an update link for Caldova", actor: ali, target: "HL-1A2B3C · Fibre to the tower", source: "cases" });
  auditLog.record({ category: "communication", action: "A WhatsApp message arrived", actor: { kind: "external", name: "Ali" }, source: "whatsapp" });
  auditLog.record({ category: "agent", action: "A mission completed", actor: yousef, target: "WF-1A2B3C", source: "workflows" });
  auditLog.record({ category: "agent", action: "A mission completed late", actor: yousef, target: "WF-4D5E6F", source: "workflows" });
  auditLog.record({ category: "security", action: "Refused: permission missing", outcome: "denied", actor: omar, target: "/api/admin", source: "api", request: { ip: "10.9.0.1" } });
  for (let i = 0; i < 2; i++) auditLog.record({ category: "security", action: "Refused: permission missing", outcome: "denied", actor: omar, target: "/api/admin", source: "api", request: { ip: "10.9.0.10" } });
  t.mock.timers.reset();
  await auditLog.flush();
  const check = async (rows, what) => {
    assert.ok(rows.length, what);
    for (const row of rows) assert.equal((await opened(row._drill)).length, row.count, `${what}: ${JSON.stringify(row._drill.filters)}`);
  };

  const ppl = await runReport("people", { period: "7d" }, { identity: presenter });
  const byPerson = tableOf(ppl, "by-person").rows;
  assert.deepEqual(
    byPerson.map((r) => [r.actor.name, r.count]),
    [
      ["Ali", 4],
      ["Mohammed Ali", 3],
      ["Omar Haddad", 3],
    ],
  );
  await check(byPerson, "People activity › By person");
  const actions = tableOf(ppl, "top-actions").rows;
  assert.deepEqual(
    actions.map((r) => [r.action, r.count]),
    [
      ["Changed Key Vault access policy", 4],
      ["Refused: permission missing", 3],
      ["Changed Key Vault", 2],
      ["Made an update link for Caldova", 1],
    ],
  );
  await check(actions, "People activity › Top actions");
  // Matched as words, Ali's account is also inside Mohammed Ali's.
  const { exact, ...words } = byPerson[0]._drill.filters;
  assert.deepEqual(exact, ["actor"]);
  assert.equal((await opened({ ...byPerson[0]._drill, filters: words })).length, 7);
  await check(tableOf(await runReport("agents", { period: "7d" }, { identity: presenter }), "top-actions").rows, "AI agents activity › Top actions");
  const addresses = tableOf(await runReport("security", { period: "7d" }, { identity: presenter }), "addresses").rows;
  assert.deepEqual(
    addresses.map((r) => [r.ip, r.count]),
    [
      ["10.9.0.10", 2],
      ["10.9.0.1", 1],
    ],
  );
  await check(addresses, "Security overview › Addresses");
});

test("access & privileges: Global Administrators and how they hold the role, time-bound, group and other organisations' assignments", async () => {
  const doc = await runReport("access", { period: "7d" }, { identity: presenter });
  const k = kpisOf(doc);
  assert.deepEqual([k["global-admins"].value, k["global-admins"].tone, k["time-bound"].value, k.groups.value, k.external.value], [2, "ok", 2, 1, 1]);
  const admins = tableOf(doc, "global-admins").rows;
  const group = admins.find((r) => r.type === "Group");
  assert.deepEqual([group.who, group.how, group.window], ["Security team", "Through the group (1 member)", "Time-bound"]);
  assert.ok(Date.parse(group.ends) > Date.now() + 47 * HOUR);
  const direct = admins.find((r) => r.type === "Person");
  assert.deepEqual([direct.how, direct.window, direct.ends], ["Directly", "Permanent", null]);
  assert.deepEqual(
    tableOf(doc, "external").rows.map((r) => [r.who, r.account, r.role, r.organisation, r.linked]),
    [["Lina Haddad", "lina@partner.example", "Auditor / Viewer", "Any allowed organisation", "Not signed in yet"]],
  );
  assert.ok(tableOf(doc, "roles").rows.some((r) => r.role === "Report reader" && r.kind === "Custom" && r.holders === 1 && r.permissions === "1 permission"));
  // The access review's risks and the assignments ending soon, each with the way to Access management.
  assert.ok(doc.findings.some((f) => /end.? within 7 days/.test(f.title)));
  assert.ok(doc.findings.every((f) => f.go?.view === "access"));
});

test("AI usage and cost from the meter's days: against the days before, by part, model, agent, person and channel; the budget", async () => {
  aiUsage.resetForTests();
  const now = Date.now();
  aiUsage.record({ at: iso(now - 2 * DAY), workload: "assistant", model: "gpt-5.6-luna-2026-07-09", agent: "operations", user: "Mariam Noor", via: "teams", input: 3000, cached: 500, output: 800, reasoning: 200, cost: 0.004, ms: 1500 });
  aiUsage.record({ at: iso(now - 2 * DAY), workload: "assistant", model: "gpt-5.6-luna-2026-07-09", user: "Mariam Noor", via: "console", input: 1000, output: 200, cost: 0.001, ms: 500, status: "throttled" });
  aiUsage.record({ at: iso(now), workload: "orchestrator", model: "custom-model-x", via: "console", input: 1000, output: 100, priced: false, status: "error", ms: 300 });
  aiUsage.record({ at: iso(now), workload: "assistant", model: "gpt-5.6-luna-2026-07-09", via: "console", input: 400, output: 100, cost: 0.002, ms: 700 });
  aiUsage.record({ at: iso(now - 10 * DAY), workload: "reports", model: "gpt-5.6-luna-2026-07-09", agent: "operations", input: 500, output: 500, cost: 0.002, ms: 900 });

  const usage = await runReport("ai-usage", { period: "7d" }, { identity: presenter, now });
  const k = kpisOf(usage);
  assert.deepEqual([k.calls.value, k.calls.previous, k.tokens.value, k.tokens.previous, k.errors.value, k.throttled.value, k["avg-ms"].value], [4, 1, 6600, 1000, 1, 1, 750]);
  assert.match(usage.note, /^The AI meter counts whole days \(Asia\/Qatar\): this covers .+ to .+\.$/);
  const parts = tableOf(usage, "by-part").rows;
  assert.deepEqual(
    parts.map((r) => [r.part, r.calls, r.tokens]),
    [
      ["Ask (the AI assistant)", 3, 5500],
      ["AI Orchestrator", 1, 1100],
    ],
  );
  assert.deepEqual([parts[0]._drill.section, parts[0]._drill.filters.action, parts[0]._drill.filters.exact], ["ai", "AI call · Ask (the AI assistant)", ["action"]]);
  assert.equal(tableOf(usage, "by-model").rows[0]._drill.filters.exact, undefined, "a model is words in the log's target (its deployment may follow)");
  assert.deepEqual(
    tableOf(usage, "by-agent").rows.map((r) => [r.agent, r.calls]),
    [
      ["Yousef", 1],
      ["No agent (people's own requests and the platform)", 3],
    ],
  );
  assert.deepEqual(
    tableOf(usage, "by-person").rows.map((r) => [r.person, r.calls]),
    [
      ["Mariam Noor", 2],
      ["Nobody signed in (the agents and the platform)", 2],
    ],
  );
  assert.deepEqual(
    tableOf(usage, "by-channel").rows.map((r) => [r.channel, r.tokens]),
    [
      ["Microsoft Teams", 3800],
      ["The console", 2800],
    ],
  );
  const perDay = usage.charts.find((c) => c.id === "calls-per-day");
  assert.equal(perDay.bucket, "day");
  assert.equal(
    perDay.points.reduce((n, p) => n + p.values.calls, 0),
    4,
  );
  // 90 days: the meter keeps 62 days in detail, so there is no previous period to compare with.
  const quarter = await runReport("ai-usage", { period: "90d" }, { identity: presenter, now });
  assert.match(quarter.note, /keeps each day in detail for 62 days/);
  assert.deepEqual([kpisOf(quarter).calls.value, kpisOf(quarter).calls.previous], [5, null]);

  await settings.save("ai.budget", { monthlyUsd: 0.001 });
  try {
    const cost = await runReport("ai-cost", { period: "7d" }, { identity: presenter, now });
    const c = kpisOf(cost);
    assert.deepEqual([c.spend.value, c.spend.previous, c["cost-per-call"].value, c.unpriced.value, c["budget-used"].tone], [0.007, 0.002, 0.00175, 1, "bad"]);
    assert.deepEqual(cost.currency, { code: "QAR", qarPerUsd: 3.64 });
    assert.deepEqual(
      tableOf(cost, "by-model").rows.map((r) => [r.model, r.cost, r.share, r.priceText]),
      [
        ["gpt-5.6-luna-2026-07-09", 0.007, 100, "Priced"],
        ["custom-model-x", 0, 0, "No price"],
      ],
    );
    assert.equal(cost.findings[0].title, "The month's AI budget is spent");
    assert.ok(cost.findings.some((f) => f.title === "1 model without a price"));
    assert.match(cost.summary, /^QAR 0\.03 spent on AI from .+, 4 calls at QAR 0\.0064 each\. This month: QAR .+ of a QAR 0\.0036 budget/);
  } finally {
    await settings.reset("ai.budget");
  }
});

test("a source that cannot be read degrades the report, never fails it", async () => {
  auditLog.aggregate = async () => {
    throw new Error("Azure SQL is not reachable (ETIMEOUT)");
  };
  try {
    const doc = await runReport("security", { period: "7d" }, { identity: presenter });
    assertShape(doc, "security");
    assert.match(doc.degraded, /^The audit log could not be read: Azure SQL is not reachable \(ETIMEOUT\)$/);
    assert.equal(kpisOf(doc).signins.value, null);
    assert.equal(typeof kpisOf(doc).risks.value, "number", "what could be read is still there");
    const http = await get("/api/reports/people?period=24h");
    assert.equal(http.status, 200);
    assert.match(http.body.degraded, /could not be read/);
  } finally {
    delete auditLog.aggregate;
  }
  access.view = () => {
    throw new Error("the directory is being synced");
  };
  try {
    const doc = await runReport("access", { period: "7d" }, { identity: presenter });
    assert.match(doc.degraded, /Access management could not be read: the directory is being synced/);
    assert.equal(kpisOf(doc)["global-admins"].value, null);
    assert.equal(typeof kpisOf(doc).changes.value, "number");
  } finally {
    delete access.view;
  }
  assert.equal(typeof access.view().risks, "object");
});

// ---------- CSV ----------

test("CSV: a title block, the key figures and every table; one table alone; no cell a spreadsheet would run", async () => {
  auditLog.resetForTests();
  auditLog.record({ category: "admin", action: '=HYPERLINK("https://evil.example","Open")', actor: { kind: "signed-in", name: "@attacker", upn: "x@contoso.test" }, target: "+cmd|' /C calc'!A0", detail: "-2+3", source: "settings" });
  auditLog.record({ category: "admin", action: "Changed Key Vault", actor: mariam, target: "Data & storage", source: "settings" });
  await auditLog.flush();
  // A period ends just before its `to`: a millisecond later, so entries recorded in the same millisecond are in it.
  const doc = await runReport("admin-changes", { period: "7d" }, { identity: presenter, now: Date.now() + 1 });
  const whole = reportCsv(doc);
  assert.match(whole.filename, /^report-admin-changes-\d{4}-\d{2}-\d{2}\.csv$/);
  assert.ok(whole.text.startsWith("\uFEFFReport,Administration changes\r\nPeriod,Last 7 days\r\n"));
  assert.ok(!/[^\r]\n/.test(whole.text), "CRLF line endings only");
  const lines = whole.text.slice(1).split("\r\n");
  for (const line of ["Time zone,Asia/Qatar", "Key figures", "Measure,Value,Previous period,Unit", "Changes,2,0,", ...doc.tables.map((t) => csvCell(t.title))]) assert.ok(lines.includes(line), line);
  assert.ok(lines.includes("Area,Changes,Failed,Last (Asia/Qatar)"));
  // Whatever a spreadsheet would run as a formula is text.
  assert.ok(whole.text.includes(`"'=HYPERLINK(""https://evil.example"",""Open"")"`));
  assert.ok(whole.text.includes("'+cmd|' /C calc'!A0"));
  assert.ok(whole.text.includes("'@attacker (x@contoso.test)"));
  assert.ok(whole.text.includes(",'-2+3,"));
  assert.deepEqual([csvCell(-5), csvCell("-5"), csvCell("a,b"), csvCell(null)], ["-5", "'-5", '"a,b"', ""]);
  // One table: its header and its rows only.
  const one = reportCsv(doc, "by-area");
  assert.match(one.filename, /^report-admin-changes-by-area-\d{4}-\d{2}-\d{2}\.csv$/);
  const rows = one.text.slice(1).split("\r\n").filter(Boolean);
  assert.equal(rows[0], "Area,Changes,Failed,Last (Asia/Qatar)");
  assert.deepEqual(rows.slice(1).map((r) => r.replace(/,\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/, "")).sort(), ["'+cmd|' /C calc'!A0,1,0", "Data & storage,1,0"]);
  assert.equal(one.rows, 2);
  assert.throws(() => reportCsv(doc, "nope"), (e) => e.status === 404);
});

// ---------- over HTTP ----------

test("over HTTP: a report runs and exports with the person's permissions; every run and export is in the audit log", async () => {
  auditLog.resetForTests();
  auditLog.record({ category: "security", action: "Refused: permission missing", outcome: "denied", actor: omar, target: "/api/admin", source: "api", request: { ip: "10.9.0.1" } });
  await auditLog.flush();
  const run = await get("/api/reports/security?period=24h", { as: READER });
  assert.equal(run.status, 200);
  assertShape(run.body, "security");
  assert.equal(run.body.generatedBy.name, "Nadia Saleh");
  const table = await get("/api/reports/security/export?period=24h&table=addresses", { as: READER });
  assert.equal(table.status, 200);
  assert.match(table.type, /^text\/csv; charset=utf-8/);
  assert.match(table.disposition, /^attachment; filename="report-security-addresses-\d{4}-\d{2}-\d{2}\.csv"$/);
  assert.equal(table.nosniff, "nosniff");
  assert.deepEqual([...table.raw.subarray(0, 3)], [0xef, 0xbb, 0xbf], "a byte order mark, for Excel");
  assert.match(table.text, /^\uFEFFAddress,Refused,First \(Asia\/Qatar\),Last \(Asia\/Qatar\)\r\n10\.9\.0\.1,1,/);
  const whole = await get("/api/reports/security/export?period=24h");
  assert.match(whole.disposition, /filename="report-security-\d{4}-\d{2}-\d{2}\.csv"/);
  for (const [p, status] of [
    ["/api/reports/nope", 404],
    ["/api/reports/security?period=forever", 400],
    ["/api/reports/security?period=custom&from=a&to=b", 400],
    ["/api/reports/security/export?table=nope", 404],
    ["/api/reports/security/export?table=%3Cx%3E", 400],
    ["/api/reports/ai-cost/export", 403],
    ["/api/reports/noc", 403],
  ]) {
    const r = await get(p, { as: READER });
    assert.equal(r.status, status, p);
    assert.equal(typeof r.body.error, "string", p);
  }
  await auditLog.flush();
  const entries = (await auditLog.query({ source: "reports" })).items;
  const ran = entries.find((e) => e.action === "Ran the Security overview report");
  assert.deepEqual([ran.category, ran.severity, ran.target, ran.detail], ["data", "info", "Reports › Security overview", "Last 24 hours"]);
  assert.match(ran.actor.name, /viewing as Nadia Saleh/);
  const exported = entries.filter((e) => e.action === "Exported the Security overview report");
  assert.equal(exported.length, 2);
  assert.ok(exported.every((e) => e.category === "data" && e.severity === "medium"));
  assert.equal(exported.find((e) => e.data?.table === "addresses").target, "Reports › Security overview › Addresses with refused requests");
});

// ---------- email ----------

test("emailing a report: recipients checked, a person reached at their directory address, the summary's blocks, audited", async () => {
  auditLog.resetForTests();
  auditLog.record({ category: "security", action: "Refused: permission missing", outcome: "denied", actor: omar, target: "/api/admin", source: "api", request: { ip: "10.9.0.1" } });
  await auditLog.flush();
  const mails = [];
  const send = async (person, mail) => {
    mails.push({ person, mail });
    return person.email.endsWith("@bounce.example") ? { ok: false, detail: "Mailbox full" } : { ok: true, detail: `Emailed ${person.email}` };
  };
  const many = Array.from({ length: 21 }, (_, i) => ({ kind: "email", email: `p${i}@contoso.test` }));
  for (const [recipients, message] of [
    [undefined, /Choose who gets the report/],
    [[], /Choose who gets the report/],
    [many, /20 recipients at most/],
    [[{ kind: "email", email: "not an address" }], /Not an email address/],
    [[{ kind: "person", ref: "robert'); DROP TABLE x", name: "x" }], /people search/],
    [[{ kind: "fax", email: "x@contoso.test" }], /a person or an email address/],
  ])
    await assert.rejects(sendReport("security", { period: "7d", recipients }, presenter, { send }), (e) => e.status === 400 && message.test(e.message), String(message));
  assert.equal(mails.length, 0);

  const result = await sendReport(
    "security",
    {
      period: "7d",
      recipients: [
        { kind: "person", ref: `user:${READER}`, name: "Nadia", email: "old-address@contoso.test" },
        { kind: "email", email: "ciso@contoso.test" },
        { kind: "email", email: "CISO@contoso.test" },
        { kind: "email", email: "ops@bounce.example" },
      ],
    },
    presenter,
    { send },
  );
  assert.deepEqual(
    result.sent.map((s) => [s.to, s.ok, s.detail]),
    [
      ["Nadia Saleh <nadia@contoso.test>", true, "Emailed nadia@contoso.test"],
      ["ciso@contoso.test", true, "Emailed ciso@contoso.test"],
      ["ops@bounce.example", false, "Mailbox full"],
    ],
  );
  const { mail } = mails[0];
  assert.deepEqual([mail.subject, mail.heading], ["Security overview · Last 7 days", "Security overview"]);
  assert.match(mail.subheading, /^Last 7 days · .+ to .+ \(Asia\/Qatar\)$/);
  assert.equal(mail.blocks[0].type, "paragraph");
  assert.equal(mail.blocks[0].text, result.doc.summary);
  const facts = mail.blocks.find((b) => b.type === "facts");
  assert.deepEqual(
    facts.rows.find(([label]) => label === "Refused requests"),
    ["Refused requests", "1 (was 0)"],
  );
  assert.ok(mail.blocks.some((b) => b.type === "list" && b.title === "Findings"));
  const top = mail.blocks.find((b) => b.type === "list" && b.title === "Addresses with refused requests");
  assert.match(top.items[0], /^10\.9\.0\.1 · Refused 1 · First .+ · Last .+$/);
  assert.equal(mail.blocks.at(-1).text, `Open the whole report: http://localhost:${config.port}/?view=reports&section=security`);
  await auditLog.flush();
  const entry = (await auditLog.query({ source: "reports", action: "Sent the Security overview report" })).items[0];
  assert.deepEqual([entry.category, entry.outcome, entry.severity, entry.detail], ["data", "failure", "medium", "Last 7 days · 2 of 3 delivered"]);
  assert.deepEqual(entry.data.recipients, ["Nadia Saleh <nadia@contoso.test>", "ciso@contoso.test", "ops@bounce.example"]);
});

// ---------- scheduled reports ----------

const weeklySecurity = { reportId: "security", name: "Weekly security", frequency: "weekly", at: "08:00", weekday: 1, period: "7d", recipients: [{ kind: "email", email: "ciso@contoso.test" }] };

test("scheduled reports: every field checked, at most 50, and a report its creator can't run refused", async () => {
  fs.rmSync(process.env.REPORTS_FILE, { force: true });
  assert.deepEqual(checkSchedule(weeklySecurity), { ...weeklySecurity, day: null, enabled: true });
  for (const [patch, message] of [
    [{ reportId: "schedules" }, /Report: choose one/],
    [{ frequency: "hourly" }, /Frequency/],
    [{ at: "24:00" }, /Time: HH:mm/],
    [{ at: "8:00" }, /Time: HH:mm/],
    [{ weekday: 0 }, /Day of the week/],
    [{ weekday: 8 }, /Day of the week/],
    [{ weekday: true }, /Day of the week/],
    [{ frequency: "monthly", day: 29 }, /Day of the month: 1 to 28/],
    [{ frequency: "monthly" }, /Day of the month/],
    [{ period: "90d" }, /Period/],
    [{ period: "custom" }, /Period/],
    [{ recipients: [] }, /Choose who gets the report/],
    [{ recipients: Array.from({ length: 21 }, (_, i) => ({ kind: "email", email: `p${i}@contoso.test` })) }, /20 recipients at most/],
    [{ recipients: [{ kind: "email", email: "nobody" }] }, /Not an email address/],
    [{ enabled: "yes" }, /On: true or false/],
  ])
    assert.throws(() => checkSchedule({ ...weeklySecurity, ...patch }), (e) => e.status === 400 && message.test(e.message) && e.errors.length >= 1, JSON.stringify(patch));
  const named = checkSchedule({ ...weeklySecurity, name: "", frequency: "monthly", day: "15", extra: "left out" });
  assert.deepEqual([named.name, named.weekday, named.day, "extra" in named], ["Security overview", null, 15, false]);

  await assert.rejects(schedules.create({ ...weeklySecurity, reportId: "ai-cost" }, reader), (e) => e.status === 403 && /Finance figures/.test(e.message));
  await schedules.create({ ...weeklySecurity, name: "Schedule 1" }, presenter);
  await schedules.create({ ...weeklySecurity, name: "Schedule 2" }, presenter);
  // Forty-eight more, as the file would hold them: the fifty-first is refused.
  const store = JSON.parse(fs.readFileSync(process.env.REPORTS_FILE, "utf8"));
  for (let i = 3; i <= MAX_SCHEDULES; i++) store.schedules.push({ ...store.schedules[0], id: `RS-${i.toString(16).toUpperCase().padStart(6, "0")}`, name: `Schedule ${i}` });
  fs.writeFileSync(process.env.REPORTS_FILE, JSON.stringify(store));
  await assert.rejects(schedules.create(weeklySecurity, presenter), (e) => e.status === 400 && /At most 50 scheduled reports/.test(e.message));
  const view = await schedules.view();
  assert.equal(view.schedules.length, MAX_SCHEDULES);
  const s = view.schedules[0];
  assert.deepEqual(Object.keys(s).sort(), ["at", "createdAt", "createdBy", "day", "enabled", "frequency", "id", "lastResult", "lastRunAt", "name", "nextRunAt", "period", "periodLabel", "recipients", "reportId", "reportTitle", "updatedAt", "weekday", "when"]);
  assert.match(s.id, /^RS-[0-9A-F]{6}$/);
  assert.deepEqual([s.when, s.periodLabel, s.reportTitle, s.createdBy.name], ["Every Monday at 08:00", "Last 7 days", "Security overview", presenter.name]);
  assert.deepEqual(view.scheduler, { running: false, reason: "Not running while the tests run" });
  fs.rmSync(process.env.REPORTS_FILE, { force: true });
});

test("due slots in the organisation's time zone: daily, weekly and monthly; each slot sent once, missed ones once", async () => {
  const at = (s) => Date.parse(s);
  // Saturday 28 November 2026, 09:00 in Qatar (06:00 UTC).
  const now = at("2026-11-28T06:00:00.000Z");
  const daily = { frequency: "daily", at: "08:00" };
  const weekly = { frequency: "weekly", at: "08:00", weekday: 1 };
  const monthly = { frequency: "monthly", at: "08:00", day: 1 };
  assert.deepEqual([iso(slotBefore(daily, now, QATAR)), iso(slotAfter(daily, now, QATAR))], ["2026-11-28T05:00:00.000Z", "2026-11-29T05:00:00.000Z"]);
  assert.deepEqual([iso(slotBefore(weekly, now, QATAR)), iso(slotAfter(weekly, now, QATAR))], ["2026-11-23T05:00:00.000Z", "2026-11-30T05:00:00.000Z"]);
  assert.deepEqual([iso(slotBefore(monthly, now, QATAR)), iso(slotAfter(monthly, now, QATAR))], ["2026-11-01T05:00:00.000Z", "2026-12-01T05:00:00.000Z"]);
  assert.equal(iso(slotBefore(daily, at("2026-11-28T04:59:00.000Z"), QATAR)), "2026-11-27T05:00:00.000Z", "before the day's time: yesterday's");
  assert.equal(iso(slotBefore(monthly, at("2027-01-01T04:00:00.000Z"), QATAR)), "2026-12-01T05:00:00.000Z", "across the year's end");
  assert.equal(iso(slotBefore({ frequency: "daily", at: "01:00" }, at("2026-11-27T23:00:00.000Z"), QATAR)), "2026-11-27T22:00:00.000Z", "01:00 in Qatar is the evening before in UTC");
  const s = { ...daily, enabled: true, createdAt: "2026-11-27T10:00:00.000Z", updatedAt: "2026-11-27T10:00:00.000Z", lastRunAt: null };
  assert.equal(isDue(s, now, QATAR), true);
  assert.equal(isDue({ ...s, lastRunAt: "2026-11-28T05:00:30.000Z" }, now, QATAR), false, "sent");
  assert.equal(isDue({ ...s, updatedAt: "2026-11-28T05:30:00.000Z" }, now, QATAR), false, "changed after its slot: the next one");
  assert.equal(isDue({ ...s, enabled: false }, now, QATAR), false, "paused");

  const sent = [];
  const send = async (person, mail) => {
    sent.push({ to: person.email, subject: mail.subject });
    return { ok: true, detail: `Emailed ${person.email}` };
  };
  const ticks = async (times) => {
    const out = [];
    for (const time of times) out.push((await tick(at(time), { send })).length);
    return out;
  };
  // Daily at 08:00: sent once however often the scheduler checks; three days missed are one delivery, not three.
  fs.rmSync(process.env.REPORTS_FILE, { force: true });
  const day = await schedules.create({ reportId: "people", name: "Daily people", frequency: "daily", at: "08:00", period: "24h", recipients: [{ kind: "email", email: "ops@contoso.test" }] }, presenter, { now: at("2026-11-28T04:00:00.000Z") });
  assert.equal(day.nextRunAt, "2026-11-28T05:00:00.000Z");
  assert.deepEqual(await ticks(["2026-11-28T04:59:00.000Z", "2026-11-28T05:00:30.000Z", "2026-11-28T05:01:30.000Z", "2026-11-28T09:00:00.000Z"]), [0, 1, 0, 0]);
  const stored = JSON.parse(fs.readFileSync(process.env.REPORTS_FILE, "utf8"));
  assert.equal(stored.schedules[0].lastRunAt, "2026-11-28T05:00:30.000Z", "in the file: after a restart the slot is known to be sent");
  assert.deepEqual(stored.schedules[0].lastResult, { ok: true, delivered: 1, total: 1, detail: "Emailed 1 recipient" });
  assert.deepEqual(await ticks(["2026-12-01T06:00:00.000Z", "2026-12-01T06:01:00.000Z"]), [1, 0]);
  assert.deepEqual(sent[0], { to: "ops@contoso.test", subject: "People activity · Last 24 hours" });
  // Paused, then resumed after its time: the day's slot is not sent late; the next one is.
  await schedules.update(day.id, { enabled: false }, presenter, { now: at("2026-12-01T07:00:00.000Z") });
  assert.deepEqual(await ticks(["2026-12-02T06:00:00.000Z"]), [0]);
  const resumed = await schedules.update(day.id, { enabled: true }, presenter, { now: at("2026-12-02T06:00:00.000Z") });
  assert.equal(resumed.nextRunAt, "2026-12-03T05:00:00.000Z");
  assert.deepEqual(await ticks(["2026-12-02T06:01:00.000Z", "2026-12-03T05:00:00.000Z"]), [0, 1]);

  // Weekly on Monday at 08:00, made on a Saturday.
  fs.rmSync(process.env.REPORTS_FILE, { force: true });
  const week = await schedules.create(weeklySecurity, presenter, { now });
  assert.equal(week.nextRunAt, "2026-11-30T05:00:00.000Z");
  assert.deepEqual(await ticks(["2026-11-29T06:00:00.000Z", "2026-11-30T05:10:00.000Z", "2026-12-06T05:10:00.000Z", "2026-12-07T05:00:00.000Z"]), [0, 1, 0, 1]);
  // Monthly on the 1st at 08:00, over last month: December's report covers November.
  fs.rmSync(process.env.REPORTS_FILE, { force: true });
  sent.length = 0;
  await schedules.create({ reportId: "compliance", name: "Monthly compliance", frequency: "monthly", day: 1, at: "08:00", period: "last-month", recipients: [{ kind: "email", email: "dpo@contoso.test" }] }, presenter, { now });
  assert.deepEqual(await ticks(["2026-12-01T04:59:00.000Z", "2026-12-01T05:00:00.000Z", "2026-12-15T05:00:00.000Z", "2027-01-01T05:00:00.000Z"]), [0, 1, 0, 1]);
  assert.deepEqual(
    sent.map((x) => x.subject),
    ["Compliance summary · Last month (November 2026)", "Compliance summary · Last month (December 2026)"],
  );
  fs.rmSync(process.env.REPORTS_FILE, { force: true });
});

test("the deliveries' history is capped, and every schedule change and delivery is in the audit log", async () => {
  fs.rmSync(process.env.REPORTS_FILE, { force: true });
  auditLog.resetForTests();
  const send = async (person) => ({ ok: true, detail: `Emailed ${person.email}` });
  const made = await schedules.create({ reportId: "data-access", name: "Exports", frequency: "daily", at: "07:30", period: "24h", recipients: [{ kind: "email", email: "dpo@contoso.test" }] }, presenter);
  await schedules.update(made.id, { at: "09:00", recipients: [{ kind: "email", email: "dpo@contoso.test" }, { kind: "person", ref: `user:${AUDITOR}`, name: "Hamad Saleh" }] }, presenter);
  await schedules.update(made.id, { enabled: false }, presenter);
  // A history already full, as the file keeps it: each new delivery goes first and the oldest drops off.
  const store = JSON.parse(fs.readFileSync(process.env.REPORTS_FILE, "utf8"));
  store.history = Array.from({ length: HISTORY_KEPT }, (_, i) => ({ id: `RD-OLD${String(i).padStart(4, "0")}`, scheduleId: made.id, reportId: "data-access", trigger: "schedule", at: iso(Date.now() - (i + 1) * DAY), ok: true, delivered: 1, total: 1 }));
  fs.writeFileSync(process.env.REPORTS_FILE, JSON.stringify(store));
  for (let i = 0; i < 3; i++) await schedules.runNow(made.id, presenter, { send });
  const stored = JSON.parse(fs.readFileSync(process.env.REPORTS_FILE, "utf8"));
  assert.equal(stored.history.length, HISTORY_KEPT);
  assert.deepEqual(
    stored.history.slice(0, 4).map((h) => h.trigger),
    ["manual", "manual", "manual", "schedule"],
  );
  assert.equal(stored.history.at(-1).id, "RD-OLD0096", "the three oldest dropped off");
  const view = await schedules.view();
  assert.equal(view.history.length, 50, "the latest 50 are shown");
  assert.deepEqual([view.history[0].trigger, view.history[0].delivered, view.history[0].total, view.history[0].by], ["manual", 2, 2, presenter.name]);
  assert.deepEqual(
    view.history[0].to.map((x) => x.to),
    ["dpo@contoso.test", "Hamad Saleh <hamad@contoso.test>"],
  );
  // The scheduler's own delivery is the Report scheduler's.
  await schedules.update(made.id, { enabled: true }, presenter);
  const next = slotAfter({ frequency: "daily", at: "09:00" }, Date.now(), QATAR);
  assert.equal((await schedules.tick(next + 60_000, { send })).length, 1);
  await schedules.remove(made.id, presenter);
  await assert.rejects(schedules.remove(made.id, presenter), (e) => e.status === 404);

  await auditLog.flush();
  const entries = (await auditLog.query({ source: "reports", limit: 500 })).items;
  const one = (action) => entries.find((e) => e.action === action);
  assert.deepEqual([one("Scheduled the Data access & exports report").category, one("Scheduled the Data access & exports report").detail], ["admin", "Data access & exports · Every day at 07:30 · Last 24 hours · 1 recipient"]);
  assert.equal(one("Changed the scheduled report “Exports”").detail, "when: Every day at 07:30 → Every day at 09:00 · added Hamad Saleh");
  for (const action of ["Paused the scheduled report “Exports”", "Resumed the scheduled report “Exports”", "Deleted the scheduled report “Exports”"]) assert.equal(one(action)?.category, "admin", action);
  assert.ok(entries.filter((e) => e.category === "admin").every((e) => e.actor.name === presenter.name && e.severity === "medium"));
  assert.equal(entries.filter((e) => e.action === "Sent the scheduled report “Exports” now").length, 3);
  const auto = one("Sent the scheduled report “Exports”");
  assert.deepEqual([auto.category, auto.outcome, auto.actor.kind, auto.actor.name, auto.target], ["data", "success", "system", "Report scheduler", "Reports › Data access & exports"]);
  fs.rmSync(process.env.REPORTS_FILE, { force: true });
});

test("schedules over HTTP: Global Administrators only; create, pause, send now, email and delete", async () => {
  fs.rmSync(process.env.REPORTS_FILE, { force: true });
  delivery.send = async (person) => ({ ok: true, detail: `Emailed ${person.email}` });
  try {
    assert.equal((await get("/api/reports/schedules", { as: AUDITOR })).status, 403);
    assert.equal((await post("/api/reports/schedules", weeklySecurity, { as: AUDITOR })).status, 403);
    assert.equal((await post("/api/reports/security/send", { period: "7d", recipients: weeklySecurity.recipients }, { as: AUDITOR })).status, 403);
    const invalid = await post("/api/reports/schedules", { reportId: "security", frequency: "weekly", at: "8am" });
    assert.equal(invalid.status, 400);
    assert.ok(invalid.body.errors.length >= 3, invalid.body.error);
    const made = await post("/api/reports/schedules", weeklySecurity);
    assert.equal(made.status, 200);
    assert.equal(made.body.when, "Every Monday at 08:00");
    const list = (await get("/api/reports/schedules")).body;
    assert.deepEqual([list.schedules.length, list.history.length, list.scheduler.running], [1, 0, false]);
    assert.equal((await get("/api/reports")).body.reports.find((r) => r.id === "security").scheduled, 1);
    const paused = await put(`/api/reports/schedules/${made.body.id}`, { enabled: false });
    assert.deepEqual([paused.status, paused.body.enabled, paused.body.nextRunAt], [200, false, null]);
    assert.equal((await get("/api/reports")).body.reports.find((r) => r.id === "security").scheduled, 0, "a paused schedule sends nothing");
    const ran = await post(`/api/reports/schedules/${made.body.id}/run`, {});
    assert.deepEqual([ran.status, ran.body.delivery.ok, ran.body.delivery.trigger, ran.body.schedule.lastResult.delivered], [200, true, "manual", 1]);
    const mailed = await post("/api/reports/security/send", { period: "24h", recipients: [{ kind: "email", email: "ciso@contoso.test" }] });
    assert.deepEqual(mailed.body, { sent: [{ to: "ciso@contoso.test", ok: true, detail: "Emailed ciso@contoso.test" }] });
    assert.equal((await post("/api/reports/security/send", { period: "24h", recipients: [] })).status, 400);
    assert.equal((await put("/api/reports/schedules/RS-000000", { enabled: true })).status, 404);
    assert.equal((await del("/api/reports/schedules/not-an-id")).status, 404);
    assert.deepEqual((await del(`/api/reports/schedules/${made.body.id}`)).body, { deleted: made.body.id });
    assert.equal((await get("/api/reports/schedules")).body.schedules.length, 0);
  } finally {
    delivery.send = null;
    fs.rmSync(process.env.REPORTS_FILE, { force: true });
  }
});

test("NOC alerts: the alert centre's own ranges, and the closest one for a calendar month", async () => {
  const week = await runReport("noc", { period: "7d" }, { identity: presenter });
  assert.deepEqual([week.note, kpisOf(week).raised.value, week.charts[0].bucket], [null, 0, "day"]);
  assert.deepEqual(week.links, [{ label: "NOC › Reports", view: "noc", section: "reports" }]);
  assert.equal((await runReport("noc", { period: "24h" }, { identity: presenter })).charts[0].bucket, "hour");
  const month = await runReport("noc", { period: "last-month" }, { identity: presenter });
  assert.match(month.note, /^The NOC's reports cover 24 hours, 7, 30 or 90 days: this shows the 30 days to .+, the closest to last month \(.+\)\.$/);
});
