// Searching the audit log (server/audit-log.js): who did it (a person, an AI agent, the platform, another organisation's
// person…), the module that recorded it, the target, the address and the action; and grouped counts of what matches, by
// person, action, target, module, address, category or the organisation's own day and hour, for the Reports area and the
// "who did what" view. The log is a temporary file here: nothing reaches Azure SQL.
import test from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import { randomBytes } from "node:crypto";

process.env.AUDIT_LOG_FILE = path.join(os.tmpdir(), `audit-agg-${randomBytes(4).toString("hex")}.jsonl`);
process.env.SETTINGS_FILE = path.join(os.tmpdir(), `audit-agg-settings-${randomBytes(4).toString("hex")}.json`);
delete process.env.SQL_SERVER;
delete process.env.SQL_DATABASE;
for (const [key, value] of Object.entries({ ACS_ENDPOINT: "https://acs.example.invalid", VOICELIVE_ENDPOINT: "https://ai.example.invalid", EMBEDDING_ENDPOINT: "https://ai.example.invalid", SEARCH_ENDPOINT: "https://search.example.invalid", CHAT_DEPLOYMENT: "" })) process.env[key] ??= value;

const { auditLog, auditContext, cleanFilters, AGGREGATE_BY, ACTOR_TYPES } = await import("../server/audit-log.js");

const mariam = { kind: "signed-in", name: "Mariam Noor", upn: "mariam@example.com", id: "u1" };
const omar = { kind: "signed-in", name: "Omar Haddad", upn: "omar@example.com", id: "u2" };
const yousef = { kind: "agent", name: "Yousef", id: "operations" };
const partner = { kind: "external", name: "Caldova Admin", upn: "admin@caldova.example" };

async function seed() {
  auditLog.resetForTests();
  const at = (req, fn) => auditContext.run({ request: req }, fn);
  auditLog.record({ category: "signin", action: "Signed in", actor: mariam, source: "sign-in" });
  auditLog.record({ category: "admin", action: "Changed Key Vault", actor: mariam, target: "Data & storage", source: "settings" });
  auditLog.record({ category: "admin", action: "Changed Microsoft Entra ID sign-in", actor: mariam, target: "Copilot & MCP sign-in", source: "settings" });
  auditLog.record({ category: "security", action: "Refused: permission missing", outcome: "denied", actor: omar, target: "/api/admin/settings", source: "access" });
  auditLog.record({ category: "security", action: "Refused: permission missing", outcome: "denied", actor: omar, target: "/api/access/assignments", source: "access" });
  auditLog.record({ category: "agent", action: "A mission completed", actor: yousef, target: "WF-123ABC", source: "workflows" });
  auditLog.record({ category: "agent", action: "Platform action failed", outcome: "failure", actor: yousef, target: "crm.update", source: "platform-actions" });
  auditLog.record({ category: "integration", action: "Called the MCP server", actor: partner, target: "request_work", source: "copilot" });
  auditLog.record({ category: "system", action: "Server error", outcome: "failure", severity: "high", source: "server" });
  await auditLog.flush();
}

test("filters: who it was, the module, the target, the address prefix and the action", async () => {
  await seed();
  const actions = async (input) => (await auditLog.query(input)).items.map((e) => e.action);
  assert.deepEqual(await actions({ actorKind: "agent" }), ["Platform action failed", "A mission completed"]);
  assert.deepEqual(await actions({ actorKind: "external,agent", category: "integration" }), ["Called the MCP server"]);
  assert.deepEqual(await actions({ source: "settings" }), ["Changed Microsoft Entra ID sign-in", "Changed Key Vault"]);
  assert.deepEqual(await actions({ target: "api/access" }), ["Refused: permission missing"]);
  assert.deepEqual(await actions({ action: "key vault" }), ["Changed Key Vault"]);
  // Unknown values are left out, never an error; a module name is a plain word.
  const f = cleanFilters({ actorKind: "person,robot", source: "settings,'; DROP TABLE x", ip: "10.1." });
  assert.deepEqual([f.actorKinds, f.sources, f.ip], [["person"], ["settings"], "10.1."]);
  assert.ok(ACTOR_TYPES.includes("external") && ACTOR_TYPES.includes("agent"));
});

test("grouped counts: who did what, by action, by module, with failures and refusals; the busiest first", async () => {
  await seed();
  const byActor = await auditLog.aggregate({}, "actor");
  assert.equal(byActor.total, 9);
  const first = byActor.rows[0];
  assert.deepEqual([first.label, first.kind, first.count], ["Mariam Noor", "person", 3]);
  const om = byActor.rows.find((r) => r.name === "Omar Haddad");
  assert.deepEqual([om.count, om.denied, om.upn], [2, 2, "omar@example.com"]);
  assert.equal(byActor.rows.find((r) => r.name === "Yousef").failures, 1);
  const byAction = await auditLog.aggregate({ category: "security" }, "action");
  assert.deepEqual(byAction.rows.map((r) => [r.key, r.count]), [["Refused: permission missing", 2]]);
  const byCategory = await auditLog.aggregate({}, "category");
  assert.equal(byCategory.rows.find((r) => r.key === "admin").label, "Administration");
  const bySource = await auditLog.aggregate({ outcome: "failure" }, "source");
  assert.deepEqual(bySource.rows.map((r) => r.key).sort(), ["platform-actions", "server"]);
  const top1 = await auditLog.aggregate({}, "actor", { top: 1 });
  assert.deepEqual([top1.rows.length, top1.more], [1, true]);
  await assert.rejects(auditLog.aggregate({}, "password"), (e) => e.status === 400);
  assert.ok(AGGREGATE_BY.includes("day") && AGGREGATE_BY.includes("ip"));
});

test("grouped by the organisation's own day: every day of the period, the empty ones too", async () => {
  await seed();
  const now = Date.now();
  const from = new Date(now - 3 * 86_400_000).toISOString();
  const days = await auditLog.aggregate({ from }, "day", { timeZone: "Asia/Qatar" });
  assert.ok(days.rows.length >= 3 && days.rows.length <= 5, `${days.rows.length} days`);
  assert.equal(days.rows.reduce((n, r) => n + r.count, 0), 9);
  assert.ok(days.rows.slice(0, -1).every((r) => r.count === 0), "the earlier days are there, empty");
  // A Qatar day starts at 21:00 UTC the day before.
  assert.ok(days.rows.every((r) => r.key.endsWith("T21:00:00.000Z")));
  const keys = days.rows.map((r) => r.key);
  assert.deepEqual(keys, [...keys].sort(), "in time order");
});

test("exact filters: a summary row opens exactly its own entries, and the export names every filter it used", async () => {
  await seed();
  const refused = (ip) => auditLog.record({ category: "security", action: "Refused: not signed in", outcome: "denied", target: "/api/noc", source: "api", request: { method: "GET", path: "/api/noc", status: 401, ip } });
  refused("10.1.2.3");
  refused("10.1.2.30");
  auditLog.record({ category: "admin", action: "Changed Key Vault access", actor: mariam, target: "Data & storage", source: "settings", severity: "high" });
  await auditLog.flush();
  const count = async (input) => (await auditLog.query(input)).items.length;
  assert.equal(await count({ ip: "10.1.2.3" }), 2, "an address starts with what is typed");
  assert.equal(await count({ ip: "10.1.2.3", exact: "ip" }), 1);
  assert.equal(await count({ action: "Changed Key Vault" }), 2);
  assert.equal(await count({ action: "changed key vault", exact: "action" }), 1, "the whole value, case aside");
  assert.equal(await count({ actor: "Mariam", exact: "actor" }), 0);
  assert.equal(await count({ actor: "MARIAM@example.com", exact: "actor" }), 4);
  assert.equal(await count({ severity: "medium" }), 6, "medium and above: the four refusals and the two high");
  assert.equal(await count({ severity: "medium", exact: "severity" }), 4, "medium alone");
  // Each group's count is what its row opens.
  for (const by of ["actor", "action", "target", "ip", "severity"]) {
    for (const row of (await auditLog.aggregate({}, by)).rows) {
      const value = by === "actor" ? (row.upn ?? row.name) : row.key;
      assert.equal(await count({ [by]: value, exact: by, ...(by === "actor" ? { actorKind: row.kind } : {}) }), row.count, `${by} ${value}`);
    }
  }
  // Unknown fields are left out; a long target or action is matched whole.
  assert.deepEqual(cleanFilters({ exact: "ip,password,ip,target" }).exact, ["ip", "target"]);
  assert.equal(cleanFilters({ target: "x".repeat(400) }).target.length, 300);
  const { describeFilters } = await import("../server/routes/audit-log.js");
  const words = describeFilters(cleanFilters({ category: "security", outcome: "denied", severity: "high", actorKind: "external", source: "api", ip: "10.1.2.3", exact: "ip", action: "Refused", correlationId: "WF-123ABC" }));
  for (const part of ["security", "outcome denied", "severity high and above", "who: external", "module api", "address is “10.1.2.3”", "action contains “Refused”", "reference WF-123ABC"]) assert.ok(words.includes(part), `${part} in ${words}`);
});
