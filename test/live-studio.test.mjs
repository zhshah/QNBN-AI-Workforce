// The walk-up avatar edition by edition (server/live-studio.js): passport self check-in is the hotel's alone; QNBN's
// avatar is its staff's assistant, who reads the live records and hands work to the AI Orchestrator for the colleague to
// confirm; Admin › Live studio sets the mode and words. Nothing here reaches Azure or a model.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

for (const [key, value] of Object.entries({ ACS_ENDPOINT: "https://acs.example.invalid", VOICELIVE_ENDPOINT: "https://ai.example.invalid", EMBEDDING_ENDPOINT: "https://ai.example.invalid", SEARCH_ENDPOINT: "https://search.example.invalid", CHAT_DEPLOYMENT: "" })) process.env[key] ??= value;
const tmp = (name) => path.join(os.tmpdir(), `live-studio-${process.pid}-${name}.json`);
const FILES = { SETTINGS_FILE: tmp("settings"), QNBN_FILE: tmp("qnbn"), ORCHESTRATOR_FILE: tmp("orchestrator"), ACCESS_FILE: tmp("access") };
Object.assign(process.env, FILES);
process.on("exit", () => {
  for (const f of Object.values(FILES)) fs.rmSync(f, { force: true });
});

const { industry } = await import("../server/industry.js");
const { settings } = await import("../server/settings.js");
const { access } = await import("../server/access.js");
const { orchestrator } = await import("../server/orchestrator.js");
const studio = await import("../server/live-studio.js");
const { buildInstructions } = await import("../server/agent.js");
await settings.load();
await access.load();

async function as(edition, fn) {
  industry.active = () => industry.pack(edition);
  try {
    return await fn();
  } finally {
    delete industry.active;
  }
}
const colleague = { kind: "presenter", ...access.presenter(), jobTitle: "NOC Duty Manager" };

test("passport self check-in is the hotel's, and a Global Administrator can switch it off", async () => {
  assert.equal(await as("hospitality", () => studio.passportCheckIn()), true);
  assert.equal(await as("telecom", () => studio.passportCheckIn()), false);
  assert.equal(await as("banking", () => studio.passportCheckIn()), false);
  await settings.save("studio.hotel", { passport: false });
  assert.equal(await as("hospitality", () => studio.passportCheckIn()), false);
  // Without it the concierge doesn't offer a tool it hasn't got.
  const text = buildInstructions(null, "concierge", "concierge", { passport: false });
  assert.doesNotMatch(text, /start_self_check_in/);
  assert.match(buildInstructions(null, "concierge", "concierge"), /start_self_check_in/);
  await settings.reset("studio.hotel");
});

test("QNBN's avatar is its staff's assistant: who is signed in, the live records read-only, and the AI Orchestrator", async () => {
  assert.equal(await as("telecom", () => studio.staffMode()), true);
  assert.equal(await as("hospitality", () => studio.staffMode()), false);
  const names = studio.staffTools().map((t) => t.name);
  assert.deepEqual(names, ["query_network", "query_crm", "plan_with_orchestrator", "end_call"]);
  assert.ok(studio.staffTools().every((t) => t.type === "function" && t.parameters?.type === "object"), "Voice Live's flat tool shape");
  const text = await as("telecom", () => studio.staffInstructions(colleague));
  assert.match(text, new RegExp(`The person in front of you is ${colleague.name}, NOC Duty Manager`));
  assert.match(text, /roles: Global Administrator/);
  assert.match(text, /call plan_with_orchestrator/);
  // The service desk for clients' representatives instead, or answers only.
  await settings.save("studio.telecom", { mode: "clients" });
  assert.equal(await as("telecom", () => studio.staffMode()), false);
  await settings.save("studio.telecom", { mode: "staff", orchestrator: false });
  assert.deepEqual(studio.staffTools().map((t) => t.name), ["query_network", "query_crm", "end_call"]);
  assert.match(await as("telecom", () => studio.staffInstructions(colleague)), /You only answer here/);
  const refused = await studio.runStaffTool("plan_with_orchestrator", colleague, { request: "Dispatch a crew" });
  assert.equal(refused.failed, true);
  await settings.reset("studio.telecom");
});

test("work the colleague asks for becomes their own conversation with the AI Orchestrator, to confirm there", async () => {
  const before = orchestrator.list(colleague).length;
  const result = await as("telecom", () => studio.runStaffTool("plan_with_orchestrator", colleague, { request: "Plan the repair of the West Bay cable cut and tell the NOC" }));
  assert.equal(result.output.ok, true);
  assert.equal(result.ui.type, "studio.orchestrator");
  const threads = orchestrator.list(colleague);
  assert.equal(threads.length, before + 1);
  assert.equal(threads[0].id, result.ui.threadId);
  assert.match(threads[0].title, /^Avatar · Plan the repair/);
  assert.equal((await studio.runStaffTool("plan_with_orchestrator", colleague, { request: "" })).failed, true);
  assert.equal((await studio.runStaffTool("send_email", colleague, {})).failed, true, "only its own tools");
});
