import test from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import { randomBytes } from "node:crypto";

process.env.AUDIT_LOG_FILE = path.join(os.tmpdir(), `audit-test-${randomBytes(4).toString("hex")}.jsonl`);
process.env.SETTINGS_FILE = path.join(os.tmpdir(), `audit-settings-${randomBytes(4).toString("hex")}.json`);
delete process.env.SQL_SERVER;
delete process.env.SQL_DATABASE;
for (const [key, value] of Object.entries({ ACS_ENDPOINT: "https://acs.example.invalid", VOICELIVE_ENDPOINT: "https://ai.example.invalid", EMBEDDING_ENDPOINT: "https://ai.example.invalid", SEARCH_ENDPOINT: "https://search.example.invalid", CHAT_DEPLOYMENT: "" })) process.env[key] ??= value;

const { auditLog, auditContext, cleanData, cleanFilters, verifyChain, GENESIS, sealOf } = await import("../server/audit-log.js");
const { auditRequests, eventEntry, browserOf } = await import("../server/audit-capture.js");
const express = (await import("express")).default;

test("entries are sealed in a chain that verification checks, and a change or a gap shows", async () => {
  auditLog.resetForTests();
  for (let i = 0; i < 5; i++) auditLog.record({ category: "admin", action: `Changed setting ${i}`, actor: { kind: "signed-in", name: "Mariam Noor", upn: "mariam@example.com", id: "u1" }, detail: `value ${i}` });
  await auditLog.flush();
  const { items } = await auditLog.query({ category: "admin", limit: 10 });
  assert.equal(items.length, 5);
  assert.equal(items[0].action, "Changed setting 4", "the newest first");
  assert.equal(items[0].actor.kind, "person");
  const result = await auditLog.verify({});
  assert.equal(result.ok, true);
  assert.ok(result.checked >= 5);

  // The raw chain, oldest first: altering one entry, or leaving one out, breaks verification.
  const chain = [];
  let prev = GENESIS;
  for (let seq = 1; seq <= 3; seq++) {
    const e = { id: `AE-${seq}`, instance: "t", seq, at: new Date(Date.UTC(2026, 0, 1, 0, seq)).toISOString(), category: "admin", action: `a${seq}`, outcome: "success", severity: "info", actorKind: "person", actorName: "X", actorUpn: null, actorId: null, target: null, detail: null, source: null, correlationId: null, method: null, path: null, status: null, durationMs: null, ip: null, userAgent: null, data: null, prev };
    e.hash = sealOf(e);
    prev = e.hash;
    chain.push(e);
  }
  assert.equal(verifyChain(chain).ok, true);
  assert.equal(verifyChain([{ ...chain[0] }, { ...chain[1], action: "changed later" }, chain[2]]).problem.kind, "altered");
  assert.equal(verifyChain([chain[0], chain[2]]).problem.kind, "missing");
});

test("secrets never reach the log, and long values are cut", () => {
  const data = cleanData({ apiKey: "abc", password: "p", nested: { clientSecret: "s", ok: "fine" }, long: "x".repeat(900) });
  assert.equal(data.apiKey, "[redacted]");
  assert.equal(data.password, "[redacted]");
  assert.equal(data.nested.clientSecret, "[redacted]");
  assert.equal(data.nested.ok, "fine");
  assert.ok(data.long.length <= 501);
});

test("filters: categories, outcome, severity from a level up, text, actor, period", async () => {
  auditLog.resetForTests();
  auditLog.record({ category: "security", action: "Refused: permission missing", outcome: "denied", actor: { kind: "signed-in", name: "Omar Haddad" } });
  auditLog.record({ category: "agent", action: "A mission completed", actor: { kind: "agent", name: "Yousef", id: "operations" }, correlationId: "WF-123ABC" });
  auditLog.record({ category: "system", action: "Server error", outcome: "failure", severity: "high" });
  await auditLog.flush();
  assert.deepEqual((await auditLog.query({ category: "security" })).items.map((e) => e.action), ["Refused: permission missing"]);
  assert.equal((await auditLog.query({ outcome: "denied,failure" })).items.length, 2);
  assert.deepEqual((await auditLog.query({ severity: "high" })).items.map((e) => e.action), ["Server error"]);
  assert.equal((await auditLog.query({ q: "completed" })).items.length, 1);
  assert.equal((await auditLog.query({ actor: "yous" })).items.length, 1);
  assert.equal((await auditLog.query({ correlationId: "WF-123ABC" })).items.length, 1);
  assert.equal((await auditLog.query({ from: new Date(Date.now() + 60_000).toISOString() })).items.length, 0);
  const f = cleanFilters({ category: "nonsense,agent", outcome: "bad", limit: "9999" });
  assert.deepEqual(f.categories, ["agent"]);
  assert.deepEqual(f.outcomes, []);
  assert.equal(f.limit, 500);
  const stats = await auditLog.stats("24h");
  assert.equal(stats.byCategory.security.denied, 1);
  assert.equal(stats.total, 3);
});

test("requests: a change is user activity with its result, a refusal is security, a request carries who and where", async () => {
  auditLog.resetForTests();
  const app = express();
  const person = { kind: "signed-in", id: "u2", name: "Aisha Rahman", upn: "aisha@example.com" };
  app.use(auditRequests({ resolveIdentity: () => person, ruleFor: (method, p) => ({ label: p === "/api/things" ? "Save a thing" : null }) }));
  app.use(express.json());
  app.post("/api/things", (_req, res) => {
    // Recorded inside the request: it carries the request's person and address.
    auditLog.record({ category: "admin", action: "Saved the thing" });
    res.json({ ok: true });
  });
  app.post("/api/secret", (_req, res) => {
    res.locals.auditDenied = { reason: "missing", permission: "access.manage", permissionLabel: "Access management", action: "Change roles" };
    res.status(403).json({ error: "no" });
  });
  app.get("/api/report/export", (_req, res) => res.type("text/csv").send("a,b"));
  app.get("/api/quiet", (_req, res) => res.json({}));
  app.post("/api/public/party/:token", (_req, res) => {
    auditLog.record({ category: "case", action: "A party answered" });
    res.json({ ok: true });
  });
  const server = app.listen(0);
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    await fetch(`${base}/api/things`, { method: "POST", headers: { "content-type": "application/json", "x-forwarded-for": "203.0.113.9" }, body: "{}" });
    await fetch(`${base}/api/secret`, { method: "POST" });
    await fetch(`${base}/api/report/export?format=csv&token=abc123`);
    await fetch(`${base}/api/quiet`);
    await fetch(`${base}/api/public/party/Zm9vYmFyU2VjcmV0TGlua1Rva2VuMTIzNDU2Nzg5MDEy`, { method: "POST" });
    await new Promise((resolve) => setTimeout(resolve, 50));
    await auditLog.flush();
    const { items } = await auditLog.query({ limit: 20 });
    const byAction = Object.fromEntries(items.map((e) => [e.action, e]));
    assert.equal(byAction["Saved the thing"].actor.name, "Aisha Rahman");
    assert.equal(byAction["Saved the thing"].request.ip, "203.0.113.9");
    assert.equal(byAction["Save a thing"].category, "activity");
    assert.equal(byAction["Save a thing"].request.status, 200);
    assert.equal(byAction["Refused: permission missing"].category, "security");
    assert.equal(byAction["Refused: permission missing"].outcome, "denied");
    assert.match(byAction["Refused: permission missing"].detail, /Access management/);
    assert.equal(byAction["Exported data"].category, "data");
    assert.match(byAction["Exported data"].detail, /token=\[redacted\]/, "a token in the query never reaches the log");
    assert.ok(!items.some((e) => e.target === "/api/quiet"), "ordinary reads are not logged by default");
    // A party's update link is its own secret: the log keeps the route, never the token.
    assert.ok(!JSON.stringify(items).includes("Zm9vYmFyU2VjcmV0TGlua1Rva2VuMTIzNDU2Nzg5MDEy"), "the link's token is not in any entry");
    assert.equal(byAction["A party answered"].request.path, "/api/public/party/[link]");
  } finally {
    server.close();
  }
});

test("platform events map to categories and outcomes; the access trail's own events are skipped", () => {
  const titles = { "mission.failed": "A mission failed or was declined" };
  const failed = eventEntry({ id: "EV-1", type: "mission.failed", source: "Missions", summary: "The crew could not be reached", correlationId: "WF-1", data: { agentName: "Yousef", agent: "operations", title: "Fibre cut" } }, (t) => titles[t]);
  assert.equal(failed.category, "agent");
  assert.equal(failed.outcome, "failure");
  assert.equal(failed.actor.name, "Yousef");
  assert.equal(failed.action, "A mission failed or was declined");
  const decided = eventEntry({ id: "EV-2", type: "approval.decided", data: { decision: "approved", by: "Hamad Saleh" } });
  assert.equal(decided.category, "approval");
  assert.equal(decided.outcome, "success");
  assert.equal(decided.actor.name, "Hamad Saleh");
  assert.equal(eventEntry({ id: "EV-3", type: "access.changed", data: {} }), null);
  assert.equal(eventEntry({ id: "EV-4", type: "whatsapp.received", data: { name: "Noura", from: "+974555" } }).category, "communication");
  const opened = eventEntry({ id: "EV-5", type: "monitoring.incident-opened", data: { severity: "critical" } });
  assert.deepEqual([opened.outcome, opened.severity], ["info", "high"], "a critical monitoring incident opening is a high entry, not a success");
  const overdue = eventEntry({ id: "EV-6", type: "case.commitment-overdue", data: {} });
  assert.deepEqual([overdue.category, overdue.outcome, overdue.severity], ["case", "info", "medium"]);
  assert.equal(browserOf("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36 Edg/130.0"), "Edge on Windows");
});

test("the activity series counts days and hours on the organisation's clock", async () => {
  auditLog.resetForTests();
  auditLog.record({ category: "admin", action: "Counted" });
  await auditLog.flush();
  const days = await auditLog.stats("7d", "Asia/Qatar");
  assert.equal(days.bucket, "day");
  assert.ok(days.series.every((s) => s.at.endsWith("T21:00:00.000Z")), "a Doha day starts at 21:00 UTC");
  assert.equal(days.series.reduce((n, s) => n + s.total, 0), 1);
  assert.equal(days.series.at(-1).total, 1, "today's column");
  const hours = await auditLog.stats("24h", "Asia/Kolkata");
  assert.ok(hours.series.every((s) => s.at.endsWith(":30:00.000Z")), "India's hours start on the half hour in UTC");
});

test("an entry recorded outside a request has no request; inside a context it carries the context", () => {
  auditLog.resetForTests();
  const outside = auditLog.record({ category: "system", action: "Outside" });
  assert.ok(outside.id.startsWith("AE-"));
  auditContext.run({ ip: "198.51.100.4", userAgent: "test", method: "POST", path: "/api/x", actor: () => ({ kind: "signed-in", name: "Ctx Person" }) }, () => auditLog.record({ category: "admin", action: "Inside" }));
  const [inside] = auditLog.recent(1);
  assert.equal(inside.actor.name, "Ctx Person");
  assert.equal(inside.request.ip, "198.51.100.4");
  assert.equal(inside.request.path, "/api/x");
});
