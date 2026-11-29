// Admin › AI control center over HTTP (server/routes/ai-control.js, server/ai-azure.js): the Global Administrator's alone,
// usage by part, model, agent, person, channel, day and hour over a period (and as CSV that a spreadsheet never runs as a
// formula), the latest calls, the parts of the app, the playground, a model's test, Azure's list prices, the AI resources
// and their deployments, what Azure billed, the overview, the two Monitoring checks and the AI events on the event bus.
// A real Express app on a local port with the app's guards; Azure (Resource Manager, Cost Management, the price list and
// the models) is a stub, nothing reaches the internet, and every file is the test's own (removed at the end).
import { after, before, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import fs from "node:fs";
import path from "node:path";

const DIR = path.join(import.meta.dirname, `.ai-routes-${process.pid}`);
fs.mkdirSync(DIR, { recursive: true });
process.on("exit", () => fs.rmSync(DIR, { recursive: true, force: true }));
const file = (name) => path.join(DIR, `${name}.json`);
for (const key of ["PUBLIC_HOSTNAME", "ACCESS_REQUIRE_SIGN_IN", "AUTH_SIGN_IN", "AZURE_TENANT_ID", "DOCINTEL_ENDPOINT"]) delete process.env[key];
Object.assign(process.env, {
  ACS_ENDPOINT: "https://acs.example.invalid",
  VOICELIVE_ENDPOINT: "https://ai-main.cognitiveservices.azure.com",
  EMBEDDING_ENDPOINT: "https://ai-main.cognitiveservices.azure.com",
  SEARCH_ENDPOINT: "https://srch-main.search.windows.net",
  CHAT_ENDPOINT: "https://ai-main.cognitiveservices.azure.com",
  CHAT_DEPLOYMENT: "gpt-5.6-luna",
  SETTINGS_FILE: file("settings"),
  AI_USAGE_FILE: file("ai-usage"),
  ACCESS_FILE: file("access"),
  DIRECTORY_FILE: file("directory"),
  DIRECTORY_SNAPSHOT_FILE: file("snapshot"),
  HUMAN_LOOP_FILE: file("human-loop"),
  SYSTEM_HEALTH_FILE: file("health"),
  PLATFORM_EVENTS_FILE: file("events"),
});
// Someone of the organisation with no role: the console may view the app as them.
const VIEWER = "dddddddd-0000-4000-8000-000000000001";
fs.writeFileSync(process.env.DIRECTORY_SNAPSHOT_FILE, JSON.stringify({ version: 1, source: "snapshot", syncedAt: "2026-11-01T00:00:00.000Z", users: [{ id: VIEWER, displayName: "Nadia Saleh", userPrincipalName: "nadia@contoso.test", mail: "nadia@contoso.test", jobTitle: null, department: null, accountEnabled: true, userType: "Member" }], groups: [] }));

// ---- Azure, stubbed: Resource Manager, the price list and the models; the local app is reached for real ----
const realFetch = globalThis.fetch;
const sent = [];
const json = (body, status = 200, headers = {}) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });
let armReply = () => json({ error: { code: "NotFound", message: "not in the test" } }, 404);
let pricesReply = () => json({ Items: [], NextPageLink: null });
const queued = new Map();
const reply = (deployment, ...responses) => queued.set(deployment, [...(queued.get(deployment) ?? []), ...responses]);
const completion = ({ prompt = 20, completion: out = 5, model = "gpt-4.1-mini-2025-04-14", content = "OK", finish = "stop" } = {}) =>
  json({ model, choices: [{ finish_reason: finish, message: { role: "assistant", content } }], usage: { prompt_tokens: prompt, completion_tokens: out, prompt_tokens_details: { cached_tokens: 0 }, completion_tokens_details: { reasoning_tokens: 0 } } }, 200, { "x-ratelimit-remaining-tokens": "49000", "x-ratelimit-remaining-requests": "99", "x-ratelimit-limit-tokens": "50000" });
globalThis.fetch = async (url, init = {}) => {
  const u = String(url);
  if (u.startsWith("http://127.0.0.1:")) return realFetch(url, init);
  const body = init.body ? JSON.parse(init.body) : null;
  const host = new URL(u).host;
  sent.push({ url: u, host, method: init.method ?? "GET", body, auth: init.headers?.Authorization ?? null });
  if (host === "management.azure.com") return armReply(u, init.method ?? "GET", body);
  if (host === "prices.azure.com") return pricesReply(u);
  if (/\.(cognitiveservices|openai)\.azure\.com$/.test(host)) {
    const next = queued.get(body?.model)?.shift();
    return typeof next === "function" ? next() : (next ?? completion());
  }
  throw new TypeError("fetch failed");
};

const { credential } = await import("../server/azure.js");
credential.getToken = async () => ({ token: "app-token", expiresOnTimestamp: Date.now() + 3_600_000 });
const express = (await import("express")).default;
const { createApp } = await import("../server/routing.js");
const { access, authorize, authorizeRead, readRuleFor, ruleFor } = await import("../server/access.js");
const { directory } = await import("../server/directory.js");
const { people } = await import("../server/entra-people.js");
const { settings } = await import("../server/settings.js");
const { aiControl, WORKLOAD_GROUPS, WORKLOADS } = await import("../server/ai-control.js");
const { aiUsage, dayOf } = await import("../server/ai-usage.js");
const { AGENTS } = await import("../server/personas.js");
const { forgetLookups, MESSAGES, probe } = await import("../server/ai-azure.js");
const { CHECKS } = await import("../server/system-health.js");
const { platformEvents } = await import("../server/platform-events.js");
const { wirePlatformEvents } = await import("../server/platform-events-wiring.js");
const routes = await import("../server/routes/ai-control.js");
people.token = async () => {
  throw new Error("no Microsoft Graph in the tests");
};
await directory.load();
await access.load();

const broadcasts = [];
const app = createApp();
app.use(express.json({ limit: "16kb" }));
app.use(authorize);
app.use(authorizeRead);
routes.default(app, { broadcast: (m) => broadcasts.push(m) });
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
  const r = await realFetch(`${base}${p}`, { method, headers: { ...(body ? { "content-type": "application/json" } : {}), ...(as ? { "x-view-as": as } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const text = await r.text();
  let data = null;
  try {
    data = JSON.parse(text);
  } catch {
    data = null;
  }
  return { status: r.status, type: r.headers.get("content-type") ?? "", disposition: r.headers.get("content-disposition") ?? "", text, body: data };
};
const get = (p, options) => call("GET", p, options);
const post = (p, body, options = {}) => call("POST", p, { ...options, body });

const DAY = 86_400_000;
const ago = (days) => new Date(Date.now() - days * DAY).toISOString();
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const save = (id, values) => settings.save(id, values);

beforeEach(async () => {
  sent.length = 0;
  queued.clear();
  aiUsage.resetForTests();
  forgetLookups();
  armReply = () => json({ error: { code: "NotFound", message: "not in the test" } }, 404);
  pricesReply = () => json({ Items: [], NextPageLink: null });
  for (const id of ["ai.workloads", "ai.models", "ai.budget", "ai.controls", "ai.prices"]) await settings.reset(id);
});

test("every console hears that the figures changed, at most once in 5 seconds", async () => {
  broadcasts.length = 0;
  aiUsage.record({ workload: "assistant", cost: 0.001 });
  await sleep(30);
  for (let i = 0; i < 20; i++) aiUsage.record({ workload: "assistant", cost: 0.001 });
  await sleep(60);
  assert.deepEqual(broadcasts, [{ type: "ai.updated" }]);
});

test("the AI control center is the Global Administrator's alone: reads and changes", async () => {
  for (const p of ["/api/ai", "/api/ai/overview", "/api/ai/usage", "/api/ai/usage.csv", "/api/ai/calls", "/api/ai/models", "/api/ai/prices/lookup", "/api/ai/azure-cost", "/api/ai/advisor"]) assert.equal(readRuleFor(p).permission, "*", p);
  for (const p of ["/api/ai/playground", "/api/ai/models/test", "/api/ai/voice/test", "/api/ai/advisor/brainstorm"]) assert.equal(ruleFor("POST", p, { body: {} }).permission, "*", p);
  const read = await get("/api/ai/overview", { as: VIEWER });
  assert.equal(read.status, 403);
  assert.match(read.body.error, /^Nadia Saleh .*doesn't have/);
  assert.equal((await get("/api/ai/usage.csv", { as: VIEWER })).status, 403);
  const change = await post("/api/ai/playground", { prompt: "hi", models: ["default"] }, { as: VIEWER });
  assert.equal(change.status, 403);
  assert.equal(sent.length, 0, "nothing reached a model");
  routes.sources.health = async () => [];
  routes.sources.missionValue = async () => null;
  assert.equal((await get("/api/ai/overview")).status, 200, "the presenter is a Global Administrator");
});

/** A month of usage, oldest first as the meter counts it: seventy days ago (kept as month totals only), forty, three, and today. */
function seed() {
  aiUsage.record({ at: ago(70), workload: "reports", kind: "chat", model: "gpt-5.6-luna-2026-07-09", agent: "operations", input: 9000, output: 2000, cost: 0.01, ms: 4000 });
  aiUsage.record({ at: ago(40), workload: "reports", kind: "chat", model: "gpt-5.6-luna-2026-07-09", agent: "operations", input: 5000, output: 1000, cost: 0.004, ms: 3000 });
  aiUsage.record({ at: ago(3), workload: "assistant", kind: "chat", model: "gpt-5.6-luna-2026-07-09", user: "Aisha Al-Thani", userId: "u-1", via: "console", input: 1000, cached: 200, output: 500, cost: 0.001, ms: 1200, finish: "stop" });
  aiUsage.record({ at: ago(3), workload: "orchestrator", kind: "chat", model: "gpt-4.1-mini", agent: "operations", via: "orchestrator", missionId: "WF-AB12CD", input: 2000, output: 300, cost: 0.002, ms: 800 });
  aiUsage.record({ at: new Date().toISOString(), workload: "assistant", kind: "chat", model: "gpt-5.6-luna-2026-07-09", user: "Aisha Al-Thani", via: "teams", input: 3000, output: 900, cost: 0.003, ms: 2000, finish: "length" });
}

/** A Voice Live session as server/standin.js meters it: figures every 5 minutes, then the session's one call with its totals. */
function voiceSession(workload, { minutes = [3, 1.5], cost = [0.1, 0.1], status = "ok" } = {}) {
  const call = { workload, kind: "voice", model: "gpt-realtime-1.5", deployment: "gpt-realtime-1.5", modelRef: "voice", via: "phone" };
  aiUsage.record({ ...call, minutes: minutes[0], cost: cost[0], audioIn: 2000, audioOut: 1500, count: 0, log: false });
  return aiUsage.record({ ...call, status, minutes: minutes[1], cost: cost[1], audioIn: 1000, audioOut: 500, ms: (minutes[0] + minutes[1]) * 60_000, detail: { responses: 9, channel: "phone", totals: { input: 400, cached: 100, cachedAudio: 0, output: 300, audioIn: 3000, audioOut: 2000, minutes: minutes[0] + minutes[1], cost: cost[0] + cost[1] } } });
}

test("usage over a period by part of the app, model and day: totals, shares and the series by group", async () => {
  seed();
  const parts = (await get("/api/ai/usage?period=7d&by=workload")).body;
  assert.deepEqual([parts.period.id, parts.period.label, parts.by], ["7d", "Last 7 days", "workload"]);
  assert.deepEqual(
    parts.rows.map((r) => [r.key, r.label, r.group, r.calls, r.cost, r.share]),
    [
      ["assistant", "Ask (the AI assistant)", "conversations", 2, 0.004, 0.6667],
      ["orchestrator", "AI Orchestrator", "agents", 1, 0.002, 0.3333],
    ],
  );
  const ask = parts.rows[0];
  assert.deepEqual([ask.tokens, ask.input, ask.cached, ask.output, ask.truncated, ask.avgMs], [5400, 4000, 200, 1400, 1, 1600]);
  assert.deepEqual([parts.totals.calls, parts.totals.cost, parts.totals.tokens], [3, 0.006, 7700]);
  assert.equal(parts.series.length, 7, "a point for each day, oldest first, zeros filled");
  assert.equal(parts.series[0].key, dayOf(Date.now() - 6 * DAY));
  const busy = parts.series.find((s) => s.key === dayOf(Date.now() - 3 * DAY));
  assert.deepEqual([busy.calls, busy.cost, busy.groups], [2, 0.003, { conversations: 0.001, agents: 0.002 }]);
  assert.deepEqual(parts.currency, { code: "QAR", qarPerUsd: 3.64 });

  const models = (await get("/api/ai/usage?period=7d&by=model")).body;
  assert.deepEqual(models.rows.map((r) => [r.key, r.cost, r.priced]), [["gpt-5.6-luna-2026-07-09", 0.004, true], ["gpt-4.1-mini", 0.002, false]]);
  const days = (await get("/api/ai/usage?period=7d&by=day")).body;
  assert.deepEqual(days.rows.map((r) => r.key), parts.series.map((s) => s.key), "day rows in time order");
  assert.equal(days.rows.at(-1).cost, 0.003);

  // Further back: 30 days leave out the 40-day-old report; 90 days include it and say what is kept day by day.
  assert.equal((await get("/api/ai/usage?period=30d&by=workload")).body.totals.cost, 0.006);
  const quarter = (await get("/api/ai/usage?period=90d&by=workload")).body;
  assert.equal(quarter.totals.cost, 0.01);
  assert.match(quarter.note, /Days older than 62 are kept as month totals by part and model only/);
  const year = (await get("/api/ai/usage?period=12m&by=workload")).body;
  assert.equal(year.rows.find((r) => r.key === "reports").cost, 0.014, "months keep what the days no longer do");
  assert.equal(year.series.length, 12);
  assert.match(year.series.at(-1).key, /^\d{4}-\d{2}$/);
  const today = (await get("/api/ai/usage?period=today&by=hour")).body;
  assert.equal(today.rows.length, 24);
  assert.equal(today.rows.reduce((n, r) => n + r.calls, 0), 1);
  // A voice session's time is how long the conversation lasted: never in a day's average time of a call.
  voiceSession("voice-calls");
  const withVoice = (await get("/api/ai/usage?period=today&by=day")).body;
  assert.deepEqual([withVoice.rows.length, withVoice.rows[0].avgMs, withVoice.totals.avgMs], [1, 2000, 2000]);
  assert.equal((await get("/api/ai/usage?period=today&by=workload")).body.rows.find((r) => r.key === "voice-calls").avgMs, 270_000, "a voice part's own average is its conversations' length");
  assert.equal((await get("/api/ai/usage?period=week")).status, 400);
  assert.equal((await get("/api/ai/usage?by=colour")).status, 400);
});

test("by agent, person and channel: their names, the calls that name none, and what is older than the days kept", async () => {
  seed();
  const agents = (await get("/api/ai/usage?period=30d&by=agent")).body;
  assert.deepEqual(agents.rows.map((r) => [r.key, r.label, r.cost]), [["", "No agent (people's own requests and the platform)", 0.004], ["operations", AGENTS.operations?.name ?? "operations", 0.002]]);
  assert.equal(agents.rows.reduce((n, r) => n + r.share, 0).toFixed(2), "1.00", "the rows add up to the period");
  const year = (await get("/api/ai/usage?period=12m&by=agent")).body;
  assert.deepEqual(year.rows.find((r) => r.key === "(older)")?.cost, 0.01);
  assert.match(year.note, /By agent: only the last 62 days are kept in detail/);
  const channels = (await get("/api/ai/usage?period=7d&by=via")).body;
  assert.deepEqual(channels.rows.map((r) => r.label).sort(), ["AI Orchestrator", "Microsoft Teams", "The console"]);
});

test("the CSV: a header line, plain numbers, and no cell a spreadsheet would run as a formula", async () => {
  seed();
  aiUsage.record({ workload: "assistant", user: "=HYPERLINK(\"http://x\")", cost: 0.5 });
  aiUsage.record({ workload: "assistant", user: "@evil, Inc", cost: 0.25 });
  const r = await get("/api/ai/usage.csv?period=7d&by=user");
  assert.equal(r.status, 200);
  assert.match(r.type, /^text\/csv/);
  assert.match(r.disposition, /attachment; filename="ai-usage-7d-by-user-\d{4}-\d{2}-\d{2}\.csv"/);
  const lines = r.text.replace(/^\uFEFF/, "").split("\r\n");
  assert.equal(lines[0], "Person,Key,Calls,Answered,Failed,Throttled (HTTP 429),Filtered,Refused,Cut short,Input tokens,Cached input tokens,Output tokens,Reasoning tokens,Audio input tokens,Audio output tokens,Tokens,Voice minutes,Cost (USD),Share of cost (%),Average time (ms)");
  assert.equal(lines[1], `"'=HYPERLINK(""http://x"")","'=HYPERLINK(""http://x"")",1,1,0,0,0,0,0,0,0,0,0,0,0,0,0,0.5,66.14,`);
  assert.ok(lines.includes(`"'@evil, Inc","'@evil, Inc",1,1,0,0,0,0,0,0,0,0,0,0,0,0,0,0.25,33.07,`));
  const parts = (await get("/api/ai/usage.csv?period=7d&by=workload")).text.replace(/^\uFEFF/, "").split("\r\n");
  assert.match(parts[0], /^Part of the app,Key,Group,Calls,/);
  assert.match(parts[1], /^Ask \(the AI assistant\),assistant,Conversations,4,/);
  assert.equal((await get("/api/ai/usage.csv?period=never")).status, 400);
});

test("the latest calls, filtered, with each part's and agent's name; a voice call carries its whole conversation", async () => {
  seed();
  aiUsage.record({ workload: "assistant", status: "error", http: 500, error: "HTTP 500", model: "gpt-5.6-luna" });
  const asks = (await get("/api/ai/calls?workload=assistant&limit=10")).body.calls;
  assert.deepEqual(asks.map((c) => [c.workload, c.label, c.status]), [["assistant", "Ask (the AI assistant)", "error"], ["assistant", "Ask (the AI assistant)", "ok"], ["assistant", "Ask (the AI assistant)", "ok"]]);
  assert.equal((await get("/api/ai/calls?status=error")).body.calls.length, 1);
  const [job] = (await get("/api/ai/calls?agent=operations&limit=1")).body.calls;
  assert.deepEqual([job.workload, job.agentName, job.missionId], ["orchestrator", AGENTS.operations?.name ?? "operations", "WF-AB12CD"]);
  assert.equal((await get("/api/ai/calls?missionId=WF-AB12CD")).body.calls[0].workload, "orchestrator");
  assert.equal((await get("/api/ai/calls?status=lost")).status, 400);
  voiceSession("voice-calls");
  const [voice] = (await get("/api/ai/calls?workload=voice-calls")).body.calls;
  assert.deepEqual([voice.label, voice.minutes, voice.cost, voice.audioIn, voice.audioOut, voice.input, voice.output], ["Phone calls", 4.5, 0.2, 3000, 2000, 400, 300], "the session's totals, not its last five minutes");
  assert.equal(voice.detail.totals.minutes, 4.5);
});

test("the parts of the app: groups, policies, today's and the month's figures, and why a part waits", async () => {
  await save("ai.workloads", { workloads: [{ workload: "reports", enabled: false }] });
  aiUsage.record({ workload: "analytics", cost: 0.02, input: 100 });
  const view = (await get("/api/ai/workloads")).body;
  assert.deepEqual(view.groups, WORKLOAD_GROUPS);
  assert.equal(view.workloads.length, WORKLOADS.length);
  const reports = view.workloads.find((w) => w.id === "reports");
  assert.deepEqual([reports.policy.enabled, reports.blocked.reason], [false, "off"]);
  const analytics = view.workloads.find((w) => w.id === "analytics");
  assert.deepEqual([analytics.today.calls, analytics.month.cost, analytics.blocked], [1, 0.02, null]);
  assert.ok(view.models.some((m) => m.id === "default") && Array.isArray(view.notes));
});

test("the playground: one prompt on two models side by side; the one that fails says why in words", async () => {
  await save("ai.models", { models: [{ id: "mini", label: "Mini", deployment: "gpt-4.1-mini", model: "gpt-4.1-mini", kind: "standard", endpoint: "", enabled: true }] });
  reply("gpt-5.6-luna", json({ error: { code: "PermissionDenied", message: "denied" } }, 401));
  reply("gpt-4.1-mini", completion({ content: "Paris", prompt: 30, completion: 2 }));
  const r = await post("/api/ai/playground", { prompt: "Capital of France?", system: "Answer in one word.", models: ["default", "mini"], reasoningEffort: "low", temperature: "0.2", maxTokens: 300 });
  assert.equal(r.status, 200);
  const [luna, mini] = r.body.results;
  assert.deepEqual([luna.ref, luna.ok, mini.ref, mini.ok, mini.text, mini.input, mini.output], ["default", false, "mini", true, "Paris", 30, 2]);
  assert.match(luna.error, /refuses the app's identity \(HTTP 401\): give it Cognitive Services OpenAI User/);
  const bodies = Object.fromEntries(sent.filter((s) => s.body?.model).map((s) => [s.body.model, s.body]));
  assert.deepEqual([bodies["gpt-5.6-luna"].reasoning_effort, bodies["gpt-5.6-luna"].temperature], ["low", undefined], "reasoning effort for the reasoning model");
  assert.deepEqual([bodies["gpt-4.1-mini"].temperature, bodies["gpt-4.1-mini"].reasoning_effort, bodies["gpt-4.1-mini"].max_completion_tokens], [0.2, undefined, 300], "temperature for the standard one");
  assert.deepEqual(bodies["gpt-4.1-mini"].messages.map((m) => m.role), ["system", "user"]);
  assert.equal(aiUsage.day(undefined, "playground").calls, 2, "metered as the playground");
  assert.equal((await post("/api/ai/playground", { prompt: "hi", models: ["a", "b", "c", "d"] })).status, 400);
  assert.match((await post("/api/ai/playground", { prompt: "hi", models: ["nowhere"] })).body.error, /no model “nowhere”/);
  assert.equal((await post("/api/ai/playground", { models: ["mini"] })).status, 400);
});

test("a model's test: a reasoning model asked with minimal effort, its headroom, and an address that isn't Azure's never reached", async () => {
  await save("ai.models", { models: [{ id: "mini", label: "Mini", deployment: "gpt-4.1-mini", model: "gpt-4.1-mini", kind: "standard", endpoint: "", enabled: false }] });
  reply("gpt-5.6-luna", completion({ model: "gpt-5.6-luna-2026-07-09", content: "OK" }));
  const luna = (await post("/api/ai/models/test", { ref: "default" })).body;
  assert.deepEqual([luna.ok, luna.model, luna.text, luna.headroom.tokens], [true, "gpt-5.6-luna-2026-07-09", "OK", 49000]);
  assert.match(luna.detail, /^gpt-5\.6-luna-2026-07-09 answered in \d+ ms: “OK”$/);
  assert.deepEqual([sent.at(-1).body.reasoning_effort, sent.at(-1).body.max_completion_tokens], ["minimal", 400]);
  // A model that is switched off is tested before it is switched on.
  assert.equal((await post("/api/ai/models/test", { ref: "mini" })).body.ok, true);
  reply("gpt-5.6-luna", json({ error: { message: "The API deployment for this resource does not exist." } }, 404));
  assert.match((await post("/api/ai/models/test", { endpoint: "https://ai-other.openai.azure.com", deployment: "gpt-5.6-luna" })).body.detail, /no deployment of that name on the resource/);
  sent.length = 0;
  const evil = (await post("/api/ai/models/test", { endpoint: "https://ai.evil.example.com", deployment: "gpt-5" })).body;
  assert.deepEqual([evil.ok, sent.length], [false, 0]);
  assert.match(evil.detail, /Enter the AI resource's endpoint/);
  assert.match((await post("/api/ai/models/test", { endpoint: "https://ai-other.openai.azure.com", deployment: "../x" })).body.detail, /deployment's name/);
  assert.match((await post("/api/ai/models/test", { ref: "nowhere" })).body.detail, /no model “nowhere”/);
  // Voice Live's test (server/voice-test.js) opens a real session: a stub here.
  const asked = [];
  probe.voice = async (options) => (asked.push(options), { ok: true, ms: 420.4, model: "gpt-realtime-1.5", detail: "Voice Live answered with gpt-realtime-1.5 in 420 ms" });
  assert.deepEqual((await post("/api/ai/voice/test", {})).body, { ok: true, ms: 420, model: "gpt-realtime-1.5", detail: "Voice Live answered with gpt-realtime-1.5 in 420 ms" });
  assert.deepEqual(asked, [{ timeoutMs: 15_000 }]);
  probe.voice = async () => {
    throw Object.assign(new Error("The operation was aborted due to timeout"), { name: "TimeoutError" });
  };
  assert.deepEqual((await post("/api/ai/voice/test", {})).body, { ok: false, ms: null, model: "gpt-realtime-1.5", detail: "No answer in 15 seconds" });
});

// Azure's price list as it answers: abbreviated meter names, some per 1M tokens, some per 1K.
const meter = (meterName, unitOfMeasure, retailPrice, extra = {}) => ({ meterId: `m-${meterName}`, skuId: `s-${meterName}`, meterName, productName: extra.productName ?? "Azure OpenAI", skuName: meterName.replace(/ Tokens$/, ""), unitOfMeasure, retailPrice, unitPrice: retailPrice, armRegionName: "swedencentral", serviceName: extra.serviceName ?? "Foundry Models", type: "Consumption", currencyCode: "USD", tierMinimumUnits: 0 });
const LUNA = [meter("5.6 luna ShortCo Inp Std Gl 1M Tokens", "1M", 0.2), meter("5.6 luna ShortCo Cd Inp Std Gl 1M Tokens", "1M", 0.02), meter("5.6 luna ShortCo Opt Std Gl 1M Tokens", "1M", 1.2), meter("5.6 luna LongCo Inp Std Gl 1M Tokens", "1M", 0.4), meter("5.6 luna ShortCo Opt PP DZ 1M Tokens", "1M", 2.64), meter("5.6 luna ShortCo Cd Wr Std DZ 1M Tokens", "1M", 0.28), meter("5.6 luna ShortCo Inp Std DZ 1M Tokens", "1M", 0.22)];
const REALTIME = [meter("gpt rt 1.5 txt inp Gl 1M Tokens", "1M", 4), meter("gpt rt 1.5 txt cd inp Gl 1M Tokens", "1M", 0.4), meter("gpt rt 1.5 aud inp Dz 1M Tokens", "1M", 35.2), meter("gpt rt 1.5 aud opt Gl 1M Tokens", "1M", 64), meter("gpt rt 1.5 aud cd inp Gl 1M Tokens", "1M", 0.4), meter("gpt rt 1.5 img inp Gl 1M Tokens", "1M", 5)];
const EMBEDDINGS = [meter("text-embedding-3-small-glbl Tokens", "1K", 0.00002), meter("text-embedding-3-small-regional Tokens", "1K", 0.000022)];
const VOICE = [meter("Voice Live API Pro - LLM Audio Input Tokens", "1K", 0.032, { serviceName: "Foundry Tools", productName: "Azure Speech" }), meter("Voice Live API Pro - LLM Text Output Tokens", "1K", 0.016, { serviceName: "Foundry Tools", productName: "Azure Speech" })];
const PRICE_PAGES = { "5.6 luna": LUNA, "rt 1.5": REALTIME, "text-embedding-3-small": EMBEDDINGS, "Voice Live": VOICE };
function priceList(url) {
  const u = new URL(url);
  const filter = u.searchParams.get("$filter");
  const text = /contains\(meterName, '((?:[^']|'')*)'\)/.exec(filter)?.[1]?.replace(/''/g, "'");
  const all = PRICE_PAGES[text] ?? [];
  // Two items a page: the next page's address as Azure gives it.
  const skip = Number(u.searchParams.get("$skip") ?? 0);
  const next = skip + 2 < all.length ? `https://prices.azure.com:443/api/retail/prices?$filter=${encodeURIComponent(filter)}&$skip=${skip + 2}` : null;
  return json({ BillingCurrency: "USD", Items: all.slice(skip, skip + 2), NextPageLink: next, Count: Math.min(2, all.length - skip) });
}

test("Azure's list prices: every form of the name looked for, each meter classified, per million tokens", async () => {
  pricesReply = priceList;
  const luna = (await get("/api/ai/prices/lookup?q=gpt-5.6-luna&region=swedencentral")).body;
  assert.deepEqual([luna.ok, luna.region, luna.q, luna.items.length], [true, "swedencentral", "gpt-5.6-luna", LUNA.length], "all four pages of “5.6 luna” followed");
  const at = (items, name) => items.find((i) => i.meterName.startsWith(name));
  const kind = (i) => [i.type, i.deployment, i.perMillionUsd];
  assert.deepEqual(kind(at(luna.items, "5.6 luna ShortCo Inp Std Gl")), ["input", "global", 0.2]);
  assert.deepEqual(kind(at(luna.items, "5.6 luna ShortCo Cd Inp Std Gl")), ["cached", "global", 0.02]);
  assert.deepEqual(kind(at(luna.items, "5.6 luna ShortCo Opt Std Gl")), ["output", "global", 1.2]);
  assert.deepEqual(kind(at(luna.items, "5.6 luna ShortCo Inp Std DZ")), ["input", "datazone", 0.22]);
  assert.deepEqual([at(luna.items, "5.6 luna LongCo").type, at(luna.items, "5.6 luna LongCo").context], ["input", "long"]);
  assert.equal(at(luna.items, "5.6 luna ShortCo Opt PP").type, "other", "provisioned");
  assert.equal(at(luna.items, "5.6 luna ShortCo Cd Wr").type, "other", "a cache write");
  assert.deepEqual(luna.items.slice(0, 3).map((i) => i.type), ["input", "cached", "output"], "global first, input, cached, output");
  const filters = sent.filter((s) => s.host === "prices.azure.com").map((s) => new URL(s.url).searchParams.get("$filter"));
  assert.ok(filters.every((f) => f.startsWith("armRegionName eq 'swedencentral' and (serviceName eq 'Foundry Models' or serviceName eq 'Foundry Tools') and contains(meterName, '")));
  assert.ok(["5.6 luna", "5.6-luna", "56luna"].every((text) => filters.some((f) => f.includes(`'${text}'`))));
  assert.ok(sent.every((s) => !s.auth), "the price list is public: no token goes there");

  const rt = (await get("/api/ai/prices/lookup?q=gpt-realtime-1.5&region=swedencentral")).body.items;
  assert.deepEqual(kind(at(rt, "gpt rt 1.5 txt inp")), ["input", "global", 4]);
  assert.deepEqual(kind(at(rt, "gpt rt 1.5 txt cd inp")), ["cached", "global", 0.4]);
  assert.deepEqual(kind(at(rt, "gpt rt 1.5 aud inp Dz")), ["audio-input", "datazone", 35.2]);
  assert.deepEqual(kind(at(rt, "gpt rt 1.5 aud opt")), ["audio-output", "global", 64]);
  assert.equal(at(rt, "gpt rt 1.5 aud cd inp").type, "other");
  assert.equal(at(rt, "gpt rt 1.5 img").type, "other");
  const emb = (await get("/api/ai/prices/lookup?q=text-embedding-3-small&region=swedencentral")).body.items;
  assert.deepEqual(kind(at(emb, "text-embedding-3-small-glbl")), ["input", "global", 0.02]);
  assert.deepEqual(kind(at(emb, "text-embedding-3-small-regional")), ["input", "regional", 0.022]);
  const voice = (await get("/api/ai/prices/lookup?q=voice%20live&region=swedencentral")).body.items;
  assert.deepEqual(kind(at(voice, "Voice Live API Pro - LLM Audio Input")), ["audio-input", "other", 32]);
  assert.deepEqual(kind(at(voice, "Voice Live API Pro - LLM Text Output")), ["output", "other", 16]);

  assert.equal((await get("/api/ai/prices/lookup?q=x'or'1&region=swedencentral")).status, 400);
  assert.equal((await get("/api/ai/prices/lookup?q=gpt-5&region=Sweden%20Central")).status, 400);
  pricesReply = () => {
    throw new TypeError("fetch failed");
  };
  const blocked = (await get("/api/ai/prices/lookup?q=gpt-4.1-mini&region=swedencentral")).body;
  assert.deepEqual([blocked.ok, blocked.error, blocked.items], [false, MESSAGES.pricesUnreachable, []]);
});

// Azure Resource Manager as the app's identity sees it: two AI resources and the deployment's search service.
const SUB = "11111111-2222-4333-8444-555555555555";
const RG = `/subscriptions/${SUB}/resourceGroups/rg-ai`;
const MAIN = `${RG}/providers/Microsoft.CognitiveServices/accounts/ai-main`;
const OTHER = `${RG}/providers/Microsoft.CognitiveServices/accounts/ai-other`;
const SEARCH = `${RG}/providers/Microsoft.Search/searchServices/srch-main`;
const deployment = (name, model, sku, capacity) => ({ name, sku: { name: sku, capacity }, properties: { model: { format: "OpenAI", name: model, version: "2026-07-09" }, provisioningState: "Succeeded", raiPolicyName: "Microsoft.DefaultV2" } });
const SUB2 = "22222222-3333-4444-8555-666666666666";
const ELSEWHERE = `/subscriptions/${SUB2}/resourceGroups/rg-labs/providers/Microsoft.CognitiveServices/accounts/ai-labs`;
function azure(url, method, body, { graph = 200, cost = "ok", second = false } = {}) {
  const u = new URL(url);
  if (u.pathname === "/providers/Microsoft.ResourceGraph/resources") {
    if (graph !== 200) return json({ error: { code: "AuthorizationFailed", message: "The client does not have authorization" } }, graph);
    if (/searchservices/.test(body.query)) return json({ data: [{ id: SEARCH, name: "srch-main" }] });
    const labs = second ? [{ id: ELSEWHERE, name: "ai-labs", location: "swedencentral", kind: "AIServices", sku: "S0", endpoint: "https://ai-labs.cognitiveservices.azure.com/", endpoints: {} }] : [];
    return json({ data: [{ id: OTHER, name: "ai-other", location: "eastus2", kind: "OpenAI", sku: "S0", endpoint: "https://ai-other.openai.azure.com/", endpoints: {} }, { id: MAIN, name: "ai-main", location: "qatarcentral", kind: "AIServices", sku: "S0", endpoint: "https://ai-main.cognitiveservices.azure.com/", endpoints: { "OpenAI Language Model Instance API": "https://ai-main.openai.azure.com/" } }, ...labs] });
  }
  if (u.pathname === `/subscriptions/${SUB2}/resourceGroups/rg-labs/providers/Microsoft.CostManagement/query`) return json({ error: { code: "429", message: "Too many requests" } }, 429);
  if (u.pathname === `${MAIN}/deployments`) return json({ value: [deployment("gpt-5.6-luna", "gpt-5.6-luna", "GlobalStandard", 250), deployment("gpt-4.1-mini", "gpt-4.1-mini", "Standard", 50), deployment("gpt-4.1", "gpt-4.1", "ProvisionedManaged", 15)] });
  if (u.pathname === `${OTHER}/deployments`) return json({ error: { code: "AuthorizationFailed", message: "denied" } }, 403);
  if (u.pathname === `${RG}/providers/Microsoft.CostManagement/query`) {
    if (cost === "denied") return json({ error: { code: "RBACAccessDenied", message: "The client does not have authorization to perform action" } }, 403);
    if (body.dataset.aggregation.totalCost.name === "Cost") return json({ error: { code: "BadRequest", message: "Invalid query definition: aggregation column 'Cost' is not valid for this billing account, use 'PreTaxCost'" } }, 400);
    return json({ properties: { nextLink: null, columns: [{ name: "PreTaxCost", type: "Number" }, { name: "UsageDate", type: "Number" }, { name: "ResourceId", type: "String" }, { name: "Meter", type: "String" }, { name: "Currency", type: "String" }], rows: [[1.5, 20261101, MAIN.toLowerCase(), "5.6 luna ShortCo Opt Std Gl", "USD"], [0.75, 20261101, MAIN.toLowerCase(), "5.6 luna ShortCo Inp Std Gl", "USD"], [2, 20261102, MAIN.toLowerCase(), "5.6 luna ShortCo Opt Std Gl", "USD"], [0.25, 20261102, SEARCH.toLowerCase(), "Standard S1 Unit", "USD"]] } });
  }
  return json({ error: { code: "NotFound", message: "not in the test" } }, 404);
}

test("the AI resources and their deployments, its models first; a resource it may not read says what to grant", async () => {
  await save("ai.models", { models: [{ id: "mini", label: "Mini", deployment: "gpt-4.1-mini", model: "gpt-4.1-mini", kind: "standard", endpoint: "", enabled: true }] });
  routes.sources.health = async () => [{ id: "chat", label: "Chat model", state: "ok", detail: "Idle: answers", latencyMs: 120, since: null }];
  armReply = (url, method, body) => azure(url, method, body);
  const view = (await get("/api/ai/models?refresh=1")).body;
  const { discovered } = view;
  assert.equal(discovered.ok, true);
  assert.deepEqual(discovered.accounts.map((a) => [a.name, a.location, a.inCatalog]), [["ai-main", "qatarcentral", true], ["ai-other", "eastus2", false]], "the resource the models are on first");
  const [main, other] = discovered.accounts;
  assert.deepEqual(main.deployments.map((d) => [d.name, d.model, d.sku, d.capacity, d.tokensPerMinute, d.raiPolicy, d.state, d.inCatalog]), [
    ["gpt-4.1-mini", "gpt-4.1-mini", "Standard", 50, 50_000, "Microsoft.DefaultV2", "Succeeded", true],
    ["gpt-5.6-luna", "gpt-5.6-luna", "GlobalStandard", 250, 250_000, "Microsoft.DefaultV2", "Succeeded", true],
    ["gpt-4.1", "gpt-4.1", "ProvisionedManaged", 15, null, "Microsoft.DefaultV2", "Succeeded", false],
  ]);
  assert.match(other.error, /may not read its deployments: give it Reader on the resource/);
  assert.ok(sent.filter((s) => s.host === "management.azure.com").every((s) => s.auth === "Bearer app-token"), "with the app's own identity");
  assert.deepEqual(view.catalog.find((m) => m.id === "default").state, "ok", "the default text model: Monitoring's chat check while it is idle");
  assert.deepEqual([view.catalog.find((m) => m.id === "mini").state, view.services.search.endpoint, view.services.voice.model], ["unknown", "https://srch-main.search.windows.net", "gpt-realtime-1.5"]);
  // The price list's region: the default text model's resource's.
  pricesReply = priceList;
  assert.equal((await get("/api/ai/prices/lookup?q=gpt-5.6-luna")).body.region, "qatarcentral");

  armReply = (url, method, body) => azure(url, method, body, { graph: 403 });
  forgetLookups();
  const denied = (await get("/api/ai/models?refresh=1")).body.discovered;
  assert.deepEqual([denied.ok, denied.error, denied.accounts], [false, MESSAGES.readerDenied, []]);
  assert.equal(MESSAGES.readerDenied, "The app's identity may not read the AI resources: give it Reader on their resource group (Access control (IAM))");
});

test("what Azure billed this month: by resource, meter and day in the billing currency; denied says which role", async () => {
  armReply = (url, method, body) => azure(url, method, body);
  const cost = (await get("/api/ai/azure-cost?refresh=1")).body;
  assert.equal(cost.ok, true);
  assert.deepEqual([cost.currency, cost.total], ["USD", 4.5]);
  assert.deepEqual(cost.byResource.map((r) => [r.name, r.cost]), [["ai-main", 4.25], ["srch-main", 0.25]]);
  assert.deepEqual(cost.byMeter[0], { meter: "5.6 luna ShortCo Opt Std Gl", cost: 3.5 });
  assert.deepEqual(cost.daily, [{ day: "2026-11-01", cost: 2.25 }, { day: "2026-11-02", cost: 2.25 }]);
  assert.match(cost.note, /several hours/);
  const queries = sent.filter((s) => s.url.includes("CostManagement/query"));
  assert.deepEqual(queries.map((q) => q.body.dataset.aggregation.totalCost.name), ["Cost", "PreTaxCost"], "PreTaxCost when the billing account says so");
  assert.deepEqual([queries[1].body.type, queries[1].body.timeframe, queries[1].body.dataset.granularity], ["ActualCost", "MonthToDate", "Daily"]);
  assert.deepEqual(queries[1].body.dataset.filter.dimensions.values.sort(), [MAIN, OTHER, SEARCH].map((id) => id.toLowerCase()).sort(), "the AI resources and the search service");
  assert.ok(queries[0].url.startsWith(`https://management.azure.com${RG}/providers/Microsoft.CostManagement/query?api-version=2023-11-01`), "asked at the resource group: Cost Management Reader there is enough");

  armReply = (url, method, body) => azure(url, method, body, { cost: "denied" });
  forgetLookups();
  const denied = (await get("/api/ai/azure-cost?refresh=1")).body;
  assert.deepEqual([denied.ok, denied.error, denied.total], [false, "Give the app's identity Cost Management Reader on the AI resources' resource group to see what Azure billed", 0]);

  // A resource group Azure is too busy to answer for: the others' figures, said to be partial, kept a minute only.
  armReply = (url, method, body) => azure(url, method, body, { second: true });
  forgetLookups();
  const partial = (await get("/api/ai/azure-cost")).body;
  assert.deepEqual([partial.ok, partial.partial, partial.total], [true, true, 4.5]);
  assert.match(partial.note, /1 of 2 resource groups could not be read: Azure is busy right now \(HTTP 429\)/);
});

test("the overview: today with its latencies, the month, seven days, the top parts, health, voice, value and what needs a look", async () => {
  seed();
  voiceSession("voice-calls");
  aiUsage.record({ workload: "voice-avatar", kind: "voice", status: "blocked", reason: "off", error: "AI is switched off for “Walk-up avatar”" });
  routes.sources.health = async () => [{ id: "chat", label: "Chat model", state: "ok", detail: "3 calls in the last 5 minutes", latencyMs: 900, since: "2026-11-27T05:00:00.000Z", at: null }];
  routes.sources.voiceOpen = () => 2;
  routes.sources.missionValue = async () => ({ qar: 1000, missions: 4 });
  const o = (await get("/api/ai/overview")).body;
  assert.deepEqual([o.today.calls, o.today.blocked, o.today.truncated, o.today.cost, o.today.minutes], [3, 1, 1, 0.203, 4.5]);
  assert.deepEqual([o.today.p50, o.today.p95, o.today.avgMs], [2000, 2000, 2000], "the AI calls' time: a conversation's length is not a latency");
  assert.deepEqual(o.last7.map((d) => d.day), Array.from({ length: 7 }, (_, i) => dayOf(Date.now() - (6 - i) * DAY)));
  assert.equal(o.last7[3].cost, 0.003);
  assert.equal(o.top[0].workload, "voice-calls");
  assert.ok(o.top.every((t) => t.label && t.group && t.share >= 0 && t.share <= 1));
  assert.deepEqual(o.health, [{ id: "chat", label: "Chat model", state: "ok", detail: "3 calls in the last 5 minutes", latencyMs: 900, since: "2026-11-27T05:00:00.000Z" }]);
  assert.deepEqual(o.voice, { sessionsToday: 1, minutesToday: 4.5, costToday: 0.2, open: 2 });
  assert.equal(o.value.monthQar, 1000);
  assert.equal(o.value.aiCostQar, Math.round(o.month.cost * 3.64 * 100) / 100);
  assert.equal(o.value.multiple, Math.round((1000 / o.value.aiCostQar) * 10) / 10);
  assert.equal(typeof o.recommendations, "number");
  assert.deepEqual([o.controls.pauseAll, o.budget.state, o.currency.code], [false, "none", "QAR"]);
  assert.ok(Array.isArray(o.models) && Array.isArray(o.blocked) && Array.isArray(o.notes));
  routes.sources.missionValue = async () => {
    throw new Error("no missions here");
  };
  assert.equal((await get("/api/ai/overview")).body.value, null, "no value when it can't be worked out");
  const advice = (await get("/api/ai/advisor")).body;
  assert.ok(advice.recommendations.some((r) => r.id === "no-budget" && r.severity === "info" && r.tab === "budget"));
});

test("Monitoring: AI spend against the budget, and the parts that wait", async () => {
  const ctx = { now: Date.now(), t: { services: {} } };
  aiUsage.record({ workload: "assistant", cost: 0.5 });
  assert.deepEqual(CHECKS["ai-spend"](), { state: "ok", detail: "No monthly budget set · USD 0.50 so far this month", latencyMs: null });
  await save("ai.budget", { monthlyUsd: 1_000_000 });
  assert.match(CHECKS["ai-spend"]().detail, /^USD 0\.50 of USD 1,000,000 this month \(0%\) · heading for USD /);
  assert.equal(CHECKS["ai-spend"]().state, "ok");
  await save("ai.budget", { monthlyUsd: 0.6 });
  assert.deepEqual([CHECKS["ai-spend"]().state, /USD 0\.50 of USD 0\.60 this month \(83%\), heading for/.test(CHECKS["ai-spend"]().detail)], ["degraded", true], "past the 80% threshold");
  aiUsage.record({ workload: "assistant", cost: 0.2 });
  assert.deepEqual([CHECKS["ai-spend"]().state, CHECKS["ai-spend"]().detail], ["degraded", "The month's AI budget is spent: USD 0.70 of USD 0.60 this month (117%) · everything carries on"]);
  await save("ai.budget", { atLimit: "pause" });
  assert.deepEqual([CHECKS["ai-spend"]().state, CHECKS["ai-spend"]().detail], ["down", "The month's AI budget is spent: USD 0.70 of USD 0.60 this month (117%) · the parts that aren't essential wait until next month"]);
  await settings.reset("ai.budget");

  assert.deepEqual(CHECKS["ai-limits"](ctx), { state: "ok", detail: "Every part may use AI", latencyMs: null });
  await save("ai.workloads", { workloads: [{ workload: "designer", enabled: false }, { workload: "reports", dailyTokens: 100 }] });
  assert.equal(CHECKS["ai-limits"](ctx).detail, "Every part may use AI · 1 part switched off in Workloads", "switched off is a setting, not a limit");
  aiUsage.record({ workload: "reports", input: 150 });
  assert.deepEqual([CHECKS["ai-limits"](ctx).state, CHECKS["ai-limits"](ctx).detail], ["degraded", "1 part waits: Operations reports and briefs (its daily token cap is used)"]);
  await settings.reset("ai.workloads");
  for (let i = 0; i < 5; i++) aiUsage.record({ workload: "orchestrator", status: "throttled", http: 429 });
  assert.deepEqual([CHECKS["ai-limits"](ctx).state, CHECKS["ai-limits"](ctx).detail], ["degraded", "AI calls were throttled 5 times in the last 15 minutes (HTTP 429)"]);
  await save("ai.controls", { pauseAll: true, pauseNote: "Quarter-end review" });
  assert.deepEqual(CHECKS["ai-limits"](ctx), { state: "down", detail: "AI is paused for every part that isn't essential: Quarter-end review", latencyMs: null });
});

test("a budget threshold and a part refused are events on the bus, for processes and outbound webhooks", async () => {
  platformEvents.resetForTests?.();
  const wiring = await wirePlatformEvents({ modules: { aiControl }, load: false, started: false });
  try {
    await save("ai.budget", { monthlyUsd: 1, thresholds: ["50", "100"] });
    aiUsage.record({ workload: "assistant", cost: 0.6 });
    const [threshold] = platformEvents.recent({ types: ["ai.budget-threshold"] });
    assert.deepEqual([threshold.data.threshold, threshold.data.monthlyUsd, threshold.data.month, threshold.data.atLimit, threshold.source], [50, 1, dayOf().slice(0, 7), "alert", "AI control center"]);
    assert.match(threshold.summary, /^AI spend reached 50% of this month's budget: USD 0\.60 of USD 1\.00/);
    await save("ai.workloads", { workloads: [{ workload: "voice-avatar", enabled: false }] });
    assert.ok(aiControl.checkVoice("voice-avatar"));
    const [limit] = platformEvents.recent({ types: ["ai.limit-reached"] });
    assert.deepEqual([limit.data.workload, limit.data.label, limit.data.reason], ["voice-avatar", "Walk-up avatar", "off"]);
    assert.match(limit.data.message, /switched off for “Walk-up avatar”/);
  } finally {
    wiring.stop();
  }
});
