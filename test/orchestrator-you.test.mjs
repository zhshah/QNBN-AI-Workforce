// The AI Orchestrator's "Acting as" card in words (src/components/orchestrator/youWords.js): the signed-in person's roles
// as they hold them (directly, through a group, just in time) and what plans may do on their behalf. Pure: no browser.
import { test } from "node:test";
import assert from "node:assert/strict";
import { planPowers, roleLines } from "../src/components/orchestrator/youWords.js";

test("roles in plain words: every permission, through a group, directly and through groups, until when", () => {
  const lines = roleLines(
    [
      { id: "global-admin", name: "Global Administrator", colour: "gold", via: "Direct", expiresAt: null },
      { id: "auditor", name: "Auditor / Viewer", colour: "slate", via: "Group · All Company", expiresAt: null },
      { id: "finance-approver", name: "Finance Approver", colour: "green", via: "Direct", expiresAt: null },
      { id: "finance-approver", name: "Finance Approver", colour: "green", via: "Group · Finance", expiresAt: null },
      { id: "front-office-manager", name: "Front Office Manager", colour: "steel", via: "Direct", expiresAt: "2026-11-27T15:00:00.000Z" },
      { id: "auditor-ext", name: "Auditor / Viewer (partners)", colour: "slate", via: "Default for other organisations", expiresAt: null },
    ],
    { timeZone: "Asia/Qatar" },
  );
  assert.deepEqual(
    lines.map((l) => l.text),
    ["Global Administrator: every permission", "Auditor / Viewer, through the All Company group", "Finance Approver, directly and through the Finance group", "Front Office Manager, until 27 Nov, 18:00", "Auditor / Viewer (partners), the default for people of other organisations"],
  );
  assert.equal(roleLines([{ id: "global-admin", name: "Global Administrator", via: "Group · IT Admins" }])[0].text, "Global Administrator, through the IT Admins group: every permission");
});

test("what plans may do on the person's behalf: on or off, and the approval limit in words", () => {
  const on = (me) => Object.fromEntries(planPowers(me).map((p) => [p.key, p.on ? p.label : false]));
  assert.deepEqual(on({ all: true, permissions: [], approvalLimit: null }), { "missions.start": "Start work", "calls.place": "Place calls", "messages.send": "Send messages", "missions.approve": "Approve without a limit", "designer.agents": "Create agents", "designer.processes": "Save processes" });
  assert.deepEqual(on({ all: false, permissions: ["view.operations", "missions.approve"], approvalLimit: 10_000 }), { "missions.start": false, "calls.place": false, "messages.send": false, "missions.approve": "Approve up to QAR 10,000", "designer.agents": false, "designer.processes": false });
  assert.equal(planPowers({ all: false, permissions: ["view.operations"], approvalLimit: 0 }).find((p) => p.key === "missions.approve").label, "Approve", "no approval without the permission, whatever the limit");
});
