// Admin › Agents: the organisation's profile of each agent, per edition, is the last layer on the agents (over the hotel's
// defaults, the Agent Studio's saved profiles and the edition's recast). A removed profile gives the agent back what the
// layers below say; a save keeps only what differs. Every file is a temporary one.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

for (const [key, value] of Object.entries({ ACS_ENDPOINT: "https://acs.example.invalid", VOICELIVE_ENDPOINT: "https://ai.example.invalid", EMBEDDING_ENDPOINT: "https://ai.example.invalid", SEARCH_ENDPOINT: "https://search.example.invalid", CHAT_DEPLOYMENT: "" })) process.env[key] ??= value;
const SETTINGS_FILE = path.join(os.tmpdir(), `agent-profiles-${process.pid}.json`);
const INDUSTRY_FILE = path.join(os.tmpdir(), `agent-profiles-industry-${process.pid}.json`);
Object.assign(process.env, { SETTINGS_FILE, INDUSTRY_FILE });
process.on("exit", () => {
  fs.rmSync(SETTINGS_FILE, { force: true });
  fs.rmSync(INDUSTRY_FILE, { force: true });
});

const { AGENTS } = await import("../server/personas.js");
const { settings } = await import("../server/settings.js");
const { applyAgentProfiles, baseOf, profileOf, resetAgentProfile, saveAgentProfile } = await import("../server/agent-profiles.js");
await settings.load();
const admin = { name: "Admin" };

test("an edition's profile renames and re-instructs an agent in that edition only, and goes away cleanly", async () => {
  // The telecom edition's recast (industry.js) as the layer below.
  Object.assign(AGENTS.concierge, { name: "Noor", title: "Service Desk Agent", persona: null });
  const hotelVoice = AGENTS.concierge.voice;
  await saveAgentProfile("telecom", "concierge", { name: "Aya", title: "Service Desk Agent", persona: "Confirm the circuit ID first.", voice: "en-GB-SoniaNeural", skills: ["phone_call", "email"], autonomy: { mode: "suggest", spendLimitQar: 0 }, memory: false }, admin);
  assert.deepEqual(profileOf("telecom", "concierge"), { ref: "telecom:concierge", name: "Aya", title: "", department: "", summary: "", persona: "Confirm the circuit ID first.", voice: "en-GB-SoniaNeural", skills: ["phone_call", "email"], languages: [], autonomy: "suggest", spendLimitQar: "", memory: "off" }, "what equals the edition's own (the title, the spend limit) isn't kept");
  applyAgentProfiles("hospitality");
  assert.equal(AGENTS.concierge.name, "Noor", "another edition's profile doesn't apply");
  applyAgentProfiles("telecom");
  assert.equal(AGENTS.concierge.name, "Aya");
  assert.equal(AGENTS.concierge.persona, "Confirm the circuit ID first.");
  assert.deepEqual(AGENTS.concierge.skills, ["phone_call", "email"]);
  assert.deepEqual(AGENTS.concierge.autonomy, { mode: "suggest", spendLimitQar: 0 });
  assert.equal(AGENTS.concierge.memory, false);
  assert.equal(baseOf("concierge").name, "Noor", "what an empty field falls back to");
  // Applying again changes nothing; a lower layer that rewrote a field wins for the next application's base.
  applyAgentProfiles("telecom");
  assert.equal(baseOf("concierge").name, "Noor");
  AGENTS.concierge.title = "Client Care Agent";
  applyAgentProfiles("telecom");
  assert.equal(AGENTS.concierge.title, "Client Care Agent", "the profile has no title of its own");
  // Removed: everything the profile set is back as the layers below had it.
  await resetAgentProfile("telecom", "concierge", admin);
  applyAgentProfiles("telecom");
  assert.equal(AGENTS.concierge.name, "Noor");
  assert.equal(AGENTS.concierge.persona, null);
  assert.equal(AGENTS.concierge.voice, hotelVoice);
  assert.equal(AGENTS.concierge.skills, undefined);
  assert.equal(AGENTS.concierge.autonomy, undefined);
  assert.equal(AGENTS.concierge.memory, undefined);
  assert.equal(profileOf("telecom", "concierge"), null);
});

test("a save of exactly the edition's own agent keeps no profile; bad voices and references are refused", async () => {
  const base = baseOf("finance");
  await saveAgentProfile("telecom", "finance", { name: base.name, title: base.title, department: base.department, summary: base.summary, voice: base.voice, skills: ["approvals", "email", "phone_call", "analytics"], languages: [] }, admin);
  assert.equal(profileOf("telecom", "finance"), null, "the built-in skills are the agent's own too");
  await assert.rejects(settings.save("agents.profiles", { profiles: [{ ref: "telecom:finance", voice: "Sonia, please" }] }), /Voice: an Azure AI Speech voice/);
  await assert.rejects(settings.save("agents.profiles", { profiles: [{ ref: "finance" }] }), /edition and the agent's key/);
  await assert.rejects(settings.save("agents.profiles", { profiles: [{ ref: "telecom:finance", name: "A" }, { ref: "telecom:finance", name: "B" }] }), /appears twice/);
  await assert.rejects(saveAgentProfile("telecom", "nobody", { name: "X" }, admin), /Agent not found/);
});

test("Admin › Agents lists the running edition's agents with what an empty field falls back to, and the voices to choose from", async () => {
  const { default: register } = await import("../server/routes/agent-profiles.js");
  let handler;
  register({ get: (route, fn) => { if (route === "/api/admin/agent-profiles") handler = fn; } });
  let body;
  handler({}, { set() { return this; }, json(value) { body = value; } });
  const concierge = body.agents.find((a) => a.key === "concierge");
  assert.equal(concierge.base.name, baseOf("concierge").name);
  assert.ok(body.voices.length > 1 && body.voices.every((v) => typeof v.value === "string" && typeof v.label === "string"));
  assert.ok(body.voices.some((v) => v.value === "en-GB-SoniaNeural" && /Sonia/.test(v.label)));
  assert.ok(body.skills.some((s) => s.value === "phone_call") && body.autonomyModes.some((m) => m.value === "suggest"));
});
