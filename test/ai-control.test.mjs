// Admin › AI control center's core: every AI call is the part of the app that made it (found from the calling module),
// may be refused (switched off, paused, a daily cap, the budget), runs on its model with its parameters (a parameter
// the model refuses is left out and remembered; a busy model hands over to the fallback) and is metered: tokens, cost
// from the prices, time, how it ended, the agent, person and mission. Azure OpenAI is a stub; files are temporary.
import { after, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const DIR = fs.mkdtempSync(path.join(os.tmpdir(), "ai-control-"));
for (const [key, value] of Object.entries({ ACS_ENDPOINT: "https://acs.example.invalid", VOICELIVE_ENDPOINT: "https://ai-main.cognitiveservices.azure.com", EMBEDDING_ENDPOINT: "https://ai-emb.openai.azure.com", SEARCH_ENDPOINT: "https://search.example.invalid" })) process.env[key] ??= value;
Object.assign(process.env, { CHAT_DEPLOYMENT: "gpt-5.6-luna", CHAT_ENDPOINT: "https://ai-main.cognitiveservices.azure.com", SETTINGS_FILE: path.join(DIR, "settings.json"), AI_USAGE_FILE: path.join(DIR, "ai-usage.json") });
process.on("exit", () => fs.rmSync(DIR, { recursive: true, force: true }));

// Azure OpenAI: each request is answered by the next reply queued for its deployment (or a plain answer).
const requests = [];
const queued = new Map();
const reply = (deployment, ...responses) => queued.set(deployment, [...(queued.get(deployment) ?? []), ...responses]);
const completion = ({ prompt = 100, cached = 0, completion = 50, reasoning = 0, finish = "stop", model = "gpt-5.6-luna-2026-07-09", content = '{"ok":true}' } = {}) =>
  Response.json({ model, choices: [{ finish_reason: finish, message: { role: "assistant", content } }], usage: { prompt_tokens: prompt, completion_tokens: completion, prompt_tokens_details: { cached_tokens: cached }, completion_tokens_details: { reasoning_tokens: reasoning } } }, { headers: { "x-ratelimit-remaining-tokens": "149000", "x-ratelimit-remaining-requests": "990" } });
globalThis.fetch = async (url, init = {}) => {
  const body = JSON.parse(init.body ?? "{}");
  requests.push({ url: String(url), body });
  const list = queued.get(body.model) ?? [];
  const next = list.shift();
  if (typeof next === "function") return next();
  if (next) return next;
  if (String(url).endsWith("/embeddings")) return Response.json({ model: "text-embedding-3-small", data: body.input.map((_, index) => ({ index, embedding: [0.1, 0.2] })), usage: { prompt_tokens: 12, total_tokens: 12 } });
  return completion();
};

const { credential, chatJson, chatText, embed, refusedParam } = await import("../server/azure.js");
credential.getToken = async () => ({ token: "test", expiresOnTimestamp: Date.now() + 3_600_000 });
const { settings } = await import("../server/settings.js");
const { aiControl, AiBlockedError, sourceOf, withAi, WORKLOADS } = await import("../server/ai-control.js");
const { aiUsage } = await import("../server/ai-usage.js");

const save = (id, values) => settings.save(id, values);
beforeEach(async () => {
  requests.length = 0;
  queued.clear();
  aiUsage.resetForTests();
  for (const id of ["ai.workloads", "ai.models", "ai.budget", "ai.controls", "ai.prices"]) await settings.reset(id);
});
after(() => aiUsage.flush());

test("a call is the part of the app whose module made it: Windows and Linux stacks, the plumbing skipped", () => {
  const win = "Error\n    at chatJson (file:///C:/repo/server/azure.js:91:22)\n    at plan (file:///C:/repo/server/insights.js:148:20)";
  assert.deepEqual(sourceOf(win), { file: "insights.js", workload: "analytics" });
  const linux = "Error\n    at chatJson (file:///app/server/azure.js:91:22)\n    at async build (file:///app/server/noc/board-pack.js:439:15)";
  assert.deepEqual(sourceOf(linux), { file: "noc/board-pack.js", workload: "reports" });
  assert.deepEqual(sourceOf("Error\n    at x (file:///app/server/azure.js:1:1)\n    at y (file:///app/server/brand-new.js:2:2)"), { file: "brand-new.js", workload: null });
  // Every module that calls the models has its part of the app.
  const files = WORKLOADS.flatMap((w) => w.files);
  for (const file of ["assistant.js", "orchestrator.js", "agent-work.js", "playbooks/custom.js", "whatsapp-agent.js", "inbox.js", "knowledge.js", "voice-agent.js", "sim-call.js"]) assert.ok(files.includes(file), file);
});

test("a call is metered: tokens, the cost from the prices, the model, time, how it ended, and who it worked for", async () => {
  reply("gpt-5.6-luna", completion({ prompt: 1000, cached: 200, completion: 500, reasoning: 120 }));
  await withAi({ agent: "operations", missionId: "WF-1", user: "Aisha" }, () => chatJson([{ role: "user", content: "hi" }], { workload: "processes", maxTokens: 900 }));
  const [call] = aiUsage.recent({ limit: 5 });
  assert.equal(call.workload, "processes");
  assert.deepEqual([call.status, call.model, call.input, call.cached, call.output, call.reasoning, call.agent, call.missionId, call.user, call.finish], ["ok", "gpt-5.6-luna-2026-07-09", 1000, 200, 500, 120, "operations", "WF-1", "Aisha", "stop"]);
  // (800 × 0.20 + 200 × 0.02 + 500 × 1.20) per million
  assert.equal(Math.round(call.cost * 1e9), 764_000);
  assert.equal(requests[0].body.max_completion_tokens, 900);
  assert.equal(aiUsage.day(undefined, "processes").calls, 1);
  assert.equal(aiUsage.tokensToday("processes"), 1500);
  assert.equal(aiControl.catalog()[0].headroom.tokens, 149000, "the deployment's rate-limit headroom is kept");
  // A call from a module that isn't a part of the app's (a test) is "other".
  await chatText([{ role: "user", content: "hi" }]);
  assert.equal(aiUsage.recent({ limit: 1 })[0].workload, "other");
});

test("refused before anything is sent: switched off, paused (not the essential parts), a daily cap; each refusal is metered and told once", async () => {
  const told = [];
  const listener = (e) => told.push(e);
  aiControl.events.on("limit", listener);
  await save("ai.workloads", { workloads: [{ workload: "reports", enabled: false }, { workload: "assistant", dailyTokens: 100 }] });
  await assert.rejects(chatJson([], { workload: "reports" }), (e) => e instanceof AiBlockedError && e.reason === "off" && /switched off for “Operations reports and briefs”/.test(e.message));
  await assert.rejects(chatJson([], { workload: "reports" }), AiBlockedError);
  assert.equal(requests.length, 0);
  assert.equal(aiUsage.day(undefined, "reports").blocked, 2);
  assert.equal(told.filter((e) => e.workload === "reports").length, 1, "told once a day");

  await chatJson([], { workload: "assistant" });
  await assert.rejects(chatJson([], { workload: "assistant" }), (e) => e.reason === "daily-cap");

  await save("ai.controls", { pauseAll: true, pauseNote: "Quarter-end review" });
  await assert.rejects(chatJson([], { workload: "orchestrator" }), (e) => e.reason === "paused" && /Quarter-end review/.test(e.message));
  await chatJson([], { workload: "messaging" });
  assert.equal(aiUsage.day(undefined, "messaging").ok, 1, "WhatsApp and SMS replies are essential: they carry on");
  aiControl.events.off("limit", listener);
});

test("each part's model and parameters: the output limit, reasoning effort only for reasoning models, temperature only for standard ones", async () => {
  await save("ai.models", { models: [{ id: "mini", label: "Mini", deployment: "gpt-4.1-mini", model: "gpt-4.1-mini", kind: "auto", endpoint: "", enabled: true }] });
  await save("ai.workloads", { workloads: [{ workload: "analytics", model: "mini", temperature: "0.2", reasoningEffort: "low", maxOutputTokens: 2000 }, { workload: "orchestrator", reasoningEffort: "high", temperature: "0.4" }] });
  await chatJson([], { workload: "analytics", maxTokens: 8000 });
  await chatJson([], { workload: "orchestrator", maxTokens: 6000 });
  const [mini, luna] = requests.map((r) => r.body);
  assert.deepEqual([mini.model, mini.max_completion_tokens, mini.temperature, mini.reasoning_effort], ["gpt-4.1-mini", 2000, 0.2, undefined]);
  assert.deepEqual([luna.model, luna.max_completion_tokens, luna.temperature, luna.reasoning_effort], ["gpt-5.6-luna", 6000, undefined, "high"]);
  assert.equal(requests[0].url, "https://ai-main.cognitiveservices.azure.com/openai/v1/chat/completions", "a model without an endpoint of its own is on the default model's resource");
  await assert.rejects(save("ai.workloads", { workloads: [{ workload: "analytics", model: "nowhere" }] }), /no model “nowhere”/);
  await assert.rejects(save("ai.models", { models: [{ id: "default", deployment: "x" }] }), /built-in/);
});

test("a parameter the model refuses is left out, the request tried again, and not sent to that deployment again", async () => {
  assert.equal(refusedParam(JSON.stringify({ error: { code: "unsupported_value", param: "temperature", message: "Unsupported value: 'temperature' does not support 0.4 with this model." } })), "temperature");
  assert.equal(refusedParam(JSON.stringify({ error: { code: "content_filter", message: "filtered" } })), null);
  await save("ai.models", { models: [{ id: "std", deployment: "gpt-4o", model: "gpt-4o", kind: "standard", endpoint: "", enabled: true }] });
  await save("ai.workloads", { workloads: [{ workload: "decisions", model: "std", temperature: "0.4" }] });
  reply("gpt-4o", Response.json({ error: { code: "unsupported_value", param: "temperature", message: "Unsupported value: 'temperature'" } }, { status: 400 }));
  await chatJson([], { workload: "decisions" });
  await chatJson([], { workload: "decisions" });
  assert.deepEqual(requests.map((r) => r.body.temperature), [0.4, undefined, undefined]);
  assert.deepEqual(aiControl.catalog().find((m) => m.id === "std").unsupported, ["temperature"]);
  assert.ok(aiControl.notes().some((n) => n.kind === "unsupported" && n.param === "temperature"));
});

test("a busy model hands over to the part's fallback; both calls are metered", async () => {
  await save("ai.models", { models: [{ id: "spare", deployment: "gpt-4.1", model: "gpt-4.1", kind: "standard", endpoint: "https://ai-spare.openai.azure.com", enabled: true }] });
  await save("ai.workloads", { workloads: [{ workload: "agent-jobs", fallback: "spare" }] });
  const busy = () => new Response("{}", { status: 429, headers: { "retry-after-ms": "1" } });
  reply("gpt-5.6-luna", busy, busy, busy);
  reply("gpt-4.1", completion({ model: "gpt-4.1-2025-04-14" }));
  const out = await chatJson([], { workload: "agent-jobs" });
  assert.deepEqual(out, { ok: true });
  assert.equal(requests.at(-1).url, "https://ai-spare.openai.azure.com/openai/v1/chat/completions");
  const [ok, throttled] = aiUsage.recent({ limit: 2 });
  assert.deepEqual([ok.status, ok.fallback, ok.modelRef, throttled.status, throttled.throttles], ["ok", true, "spare", "throttled", 3]);
});

test("the budget: thresholds told once a month, then the parts that aren't essential pause or switch to the economy model", async () => {
  const told = [];
  const listener = (e) => told.push(e.threshold);
  aiControl.events.on("threshold", listener);
  await save("ai.models", { models: [{ id: "eco", deployment: "gpt-4.1-nano", model: "gpt-4.1-nano", kind: "standard", endpoint: "", enabled: true }] });
  await save("ai.budget", { monthlyUsd: 1, thresholds: ["50", "100"], atLimit: "economy", economyModel: "eco" });
  aiUsage.record({ workload: "reports", cost: 0.6 });
  aiUsage.record({ workload: "reports", cost: 0.1 });
  assert.deepEqual(told, [50]);
  aiUsage.record({ workload: "reports", cost: 0.5 });
  assert.deepEqual(told, [50, 100]);
  assert.equal(aiControl.budget().state, "reached");
  await chatJson([], { workload: "orchestrator" });
  await chatJson([], { workload: "messaging" });
  assert.deepEqual(requests.map((r) => r.body.model), ["gpt-4.1-nano", "gpt-5.6-luna"], "the economy model for the parts that aren't essential");
  await save("ai.budget", { atLimit: "pause" });
  await assert.rejects(chatJson([], { workload: "orchestrator" }), (e) => e.reason === "budget");
  await assert.rejects(save("ai.budget", { atLimit: "economy", economyModel: "" }), /economy model/);
  aiControl.events.off("threshold", listener);
});

test("the playground runs a prompt on a chosen model, or one not added yet, with its own effort and temperature", async () => {
  const { chatOnModel } = await import("../server/azure.js");
  await save("ai.models", { models: [{ id: "mini", deployment: "gpt-4.1-mini", model: "gpt-4.1-mini", kind: "standard", endpoint: "", enabled: true }] });
  reply("gpt-4.1-mini", completion({ model: "gpt-4.1-mini-2025-04-14", content: "Paris", prompt: 20, completion: 3 }));
  const out = await chatOnModel("mini", [{ role: "user", content: "Capital of France?" }], { temperature: "0.2", reasoningEffort: "high" });
  assert.deepEqual([out.text, out.input, out.output, out.priced], ["Paris", 20, 3, false]);
  assert.deepEqual([requests[0].body.temperature, requests[0].body.reasoning_effort], [0.2, undefined]);
  await chatOnModel({ endpoint: "https://ai-other.openai.azure.com", deployment: "gpt-5.6-luna" }, [{ role: "user", content: "hi" }], { reasoningEffort: "low" });
  assert.deepEqual([requests[1].url, requests[1].body.reasoning_effort], ["https://ai-other.openai.azure.com/openai/v1/chat/completions", "low"]);
  assert.equal(aiUsage.day(undefined, "playground").calls, 2);
  await assert.rejects(chatOnModel("nowhere", []), /no model “nowhere”/);
});

test("embeddings are metered as the knowledge search; the meter keeps days, people only when allowed, and what it saved", async () => {
  await embed(["a question"], { workload: "knowledge" });
  const today = aiUsage.day(undefined, "knowledge");
  assert.deepEqual([today.calls, today.input], [1, 12]);
  assert.equal(aiUsage.recent({ workload: "knowledge" }).length, 0, "searches are counted, not listed one by one");
  await withAi({ user: "Hamad" }, () => chatJson([], { workload: "assistant" }));
  const day = aiUsage.days("2000-01-01", "2999-12-31").at(-1);
  assert.ok(day.user.Hamad && day.workload.assistant && day.model["gpt-5.6-luna-2026-07-09"]);
  await save("ai.controls", { perPerson: false });
  await withAi({ user: "Mariam" }, () => chatJson([], { workload: "assistant" }));
  assert.equal(aiUsage.recent({ limit: 1 })[0].user, null);
  assert.equal(aiUsage.days("2000-01-01", "2999-12-31").at(-1).user.Mariam, undefined);
  await aiUsage.flush();
  const saved = JSON.parse(fs.readFileSync(process.env.AI_USAGE_FILE, "utf8"));
  assert.ok(Object.values(saved.days).some((d) => d.workload.knowledge?.input === 12));
  assert.ok(!JSON.stringify(saved).includes('"hi"'), "never a prompt or an answer");
});
