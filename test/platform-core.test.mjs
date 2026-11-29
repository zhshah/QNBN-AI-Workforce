// The platform's event bus (server/platform-events.js) and action registry (server/platform-actions.js): events are
// filtered, delivered in order after the publisher moves on, never loop or flood, and keep no secrets; actions check
// their inputs, the person's role and the agent's permissions (with the guardrails), time out, and are logged. Nothing
// here reaches Azure; every file is temporary.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

for (const [key, value] of Object.entries({ ACS_ENDPOINT: "https://acs.example.invalid", VOICELIVE_ENDPOINT: "https://ai.example.invalid", EMBEDDING_ENDPOINT: "https://ai.example.invalid", SEARCH_ENDPOINT: "https://search.example.invalid", CHAT_DEPLOYMENT: "" })) process.env[key] ??= value;
const tmp = (name) => path.join(os.tmpdir(), `platform-core-${process.pid}-${name}.json`);
const FILES = { PLATFORM_EVENTS_FILE: tmp("events"), PLATFORM_ACTIONS_FILE: tmp("actions"), AGENT_ACCESS_FILE: tmp("agent-access"), ACCESS_FILE: tmp("access"), SETTINGS_FILE: tmp("settings"), GUARDRAILS_FILE: tmp("guardrails") };
Object.assign(process.env, FILES);
process.on("exit", () => {
  for (const f of Object.values(FILES)) fs.rmSync(f, { force: true });
});

const { platformEvents, defineEvent, matches, checkFilter, sanitize, valueAt } = await import("../server/platform-events.js");
const { defineAction, runAction, checkInput, toolSchema, toolName, actionOfTool, listActions, actionLog, actionsReady, resetActionsForTests } = await import("../server/platform-actions.js");
const { access } = await import("../server/access.js");
const { agentAccess } = await import("../server/agent-access.js");
await actionsReady;

const tick = () => new Promise((resolve) => setImmediate(resolve));

test("events: a filter by type pattern and conditions on the data; secrets never kept", async () => {
  platformEvents.resetForTests();
  defineEvent({ type: "mission.finished", module: "Missions", title: "A mission finished", fields: [{ key: "status", label: "Status" }] });
  const e = platformEvents.publish("mission.finished", { status: "failed", amount: 1200, apiKey: "abc", nested: { token: "x", ok: 1 } }, { correlationId: "WF-1", summary: "Mission WF-1 failed", subject: { kind: "mission", id: "WF-1" } });
  assert.equal(e.type, "mission.finished");
  assert.equal(e.data.apiKey, undefined, "no secret-looking keys");
  assert.deepEqual(e.data.nested, { ok: 1 });
  assert.ok(matches(e, { types: ["mission.*"] }));
  assert.ok(matches(e, { types: ["*"], where: [{ field: "status", op: "equals", value: "FAILED" }] }), "a field without data. reads data, case-insensitively");
  assert.ok(matches(e, { types: ["mission.finished"], where: [{ field: "data.amount", op: "greater", value: "1000" }, { field: "subject.id", op: "in", value: "WF-1, WF-2" }] }));
  assert.ok(!matches(e, { types: ["alarm.*"] }));
  assert.ok(!matches(e, { types: ["mission.finished"], where: [{ field: "status", op: "equals", value: "done" }] }));
  assert.equal(valueAt(e, "correlationId"), "WF-1");
  assert.equal(platformEvents.recent({ correlationId: "WF-1" }).length, 1);
  assert.deepEqual(sanitize({ password: "p", list: Array.from({ length: 80 }, (_, i) => i) }).list.length, 50);
  assert.throws(() => checkFilter({ types: [], where: [{ field: "", op: "nope" }] }), /Choose at least one event type/);
  assert.deepEqual(checkFilter({ types: ["mission.*"], where: [{ field: "status", op: "equals", value: "failed" }] }).types, ["mission.*"]);
});

test("events: subscribers get them later, in order, and a subscriber that publishes can't loop", async () => {
  platformEvents.resetForTests();
  const seen = [];
  platformEvents.subscribe((event) => seen.push(event.data.n), { types: ["test.order"], name: "order" });
  for (let n = 1; n <= 5; n++) platformEvents.publish("test.order", { n });
  assert.deepEqual(seen, [], "the publisher never waits for a subscriber");
  await platformEvents.drain();
  assert.deepEqual(seen, [1, 2, 3, 4, 5]);

  let handled = 0;
  platformEvents.subscribe((event) => {
    handled += 1;
    platformEvents.publish("test.loop", { from: event.id });
  }, { types: ["test.loop"], name: "loop" });
  platformEvents.publish("test.loop", {});
  for (let i = 0; i < 20; i++) {
    await platformEvents.drain();
    await tick();
  }
  assert.ok(handled <= 6, `a loop stops (handled ${handled})`);
  assert.ok(platformEvents.catalog().find((t) => t.type === "test.loop").dropped >= 1);
  const chain = platformEvents.recent({ types: ["test.loop"] });
  assert.ok(chain.every((e) => e.depth <= 4));
  assert.ok(chain.some((e) => e.causationId), "an event published while handling another names its cause");
});

test("events: a type that floods is held back for the rest of the minute", () => {
  platformEvents.resetForTests();
  let published = 0;
  for (let i = 0; i < 300; i++) if (platformEvents.publish("test.flood", { i })) published += 1;
  assert.equal(published, 240);
  assert.equal(platformEvents.catalog().find((t) => t.type === "test.flood").dropped, 60);
  assert.equal(platformEvents.publish("Not A Type", {}), null, "a bad type is refused, never thrown");
});

test("actions: inputs are checked and coerced; each action is a model tool", () => {
  resetActionsForTests();
  const a = defineAction({
    id: "test.send",
    module: "Tests",
    title: "Send a note",
    risk: "send",
    agentOp: "email.send",
    inputs: [
      { key: "to", label: "To", type: "email", required: true },
      { key: "copies", label: "Copies", type: "integer", min: 1, max: 3, default: 1 },
      { key: "urgent", label: "Urgent", type: "boolean" },
      { key: "kind", label: "Kind", type: "enum", options: ["note", "memo"] },
      { key: "tags", label: "Tags", type: "list" },
    ],
    run: async () => ({ summary: "sent" }),
  });
  assert.deepEqual(checkInput(a, { to: "a@b.example", copies: "2", urgent: "yes", kind: "MEMO", tags: "x, y", extra: 1 }).input, { to: "a@b.example", copies: 2, urgent: true, kind: "memo", tags: ["x", "y"] });
  assert.deepEqual(checkInput(a, { copies: 9, urgent: "maybe" }).errors, ["To: required", "Copies: at most 3", "Urgent: yes or no"]);
  const tool = toolSchema(a);
  assert.equal(tool.function.name, "test__send");
  assert.deepEqual(tool.function.parameters.required, ["to"]);
  assert.deepEqual(tool.function.parameters.properties.kind.enum, ["note", "memo"]);
  assert.equal(actionOfTool(toolName("test.send")).id, "test.send");
  assert.throws(() => defineAction({ id: "Bad Id", risk: "read", run: () => {} }), /module\.verb/);
  assert.throws(() => defineAction({ id: "test.x", risk: "nope", run: () => {} }), /risk/);
});

test("actions: the person's role, the agent's permissions and a timeout; every run is logged", async () => {
  resetActionsForTests();
  let ran = 0;
  defineAction({ id: "test.read", title: "Read it", risk: "read", permission: "view.fabric", run: async () => ({ summary: "read", data: { rows: [1, 2] } }) });
  defineAction({ id: "test.hr", title: "Read the roster", risk: "read", agentOp: "hr.data", run: async () => ({ summary: "roster" }) });
  defineAction({ id: "test.mail", title: "Email someone", risk: "send", agentOp: "email.send", inputs: [{ key: "subject", label: "Subject", required: true }], run: async () => ((ran += 1), { summary: "emailed" }) });
  defineAction({ id: "test.slow", title: "Wait for ever", risk: "read", timeoutMs: 1_000, run: () => new Promise(() => {}) });
  defineAction({ id: "test.boom", title: "Break", risk: "write", run: async () => { throw new Error("the record is locked"); } });

  // People with exactly the permissions they are given.
  access.effective = (identity) => ({ roles: [], all: false, permissions: new Set(identity.permissions ?? []), approvalLimit: null });
  const viewer = { kind: "signed-in", id: "u1", name: "Vera Viewer", permissions: ["view.operations"] };
  const analyst = { kind: "signed-in", id: "u2", name: "Ana Analyst", permissions: ["view.fabric"] };

  const forbidden = await runAction("test.read", {}, { identity: viewer, via: "console" });
  assert.equal(forbidden.status, "forbidden");
  const ok = await runAction("test.read", {}, { identity: analyst, via: "console" });
  assert.deepEqual([ok.ok, ok.status, ok.data], [true, "done", { rows: [1, 2] }]);
  assert.deepEqual(listActions({ identity: viewer, edition: null }).map((x) => x.id).includes("test.read"), false);

  const blocked = await runAction("test.hr", {}, { agent: "concierge", via: "agent" });
  assert.equal(blocked.status, "blocked", "the concierge may not use HR data");
  assert.ok(!listActions({ agent: "concierge", edition: null }).some((x) => x.id === "test.hr"));

  await agentAccess.setPermissions("concierge", { ops: { "email.send": { mode: "ask" } } }, "test");
  const held = await runAction("test.mail", { subject: "Hello" }, { agent: "concierge", via: "agent" });
  assert.deepEqual([held.status, ran], ["needs_approval", 0]);
  const gated = await runAction("test.mail", { subject: "Hello" }, { agent: "concierge", via: "designer", gated: true, missionId: "WF-9" });
  assert.deepEqual([gated.status, ran], ["done", 1], "the engine's own gate already asked");
  await agentAccess.reset("concierge");

  const invalid = await runAction("test.mail", {}, { agent: "concierge" });
  assert.equal(invalid.status, "invalid");
  assert.equal((await runAction("test.nothing", {})).status, "invalid");
  assert.equal((await runAction("test.slow", {})).status, "failed");
  const broke = await runAction("test.boom", {});
  assert.match(broke.summary, /the record is locked/);

  const log = actionLog.recent({ limit: 20 });
  assert.ok(log.length >= 8);
  assert.equal(log.find((e) => e.missionId === "WF-9").status, "done");
});
