// Admin › AI control center › Advisor (server/ai-advisor.js): each rule speaks only when the figures say so, with the
// numbers that made it speak, and the list puts the risks first and the largest savings next. The AI advisor reads figures
// only (never a person, an agent, a mission or a prompt), is metered as itself, and is refused while Governance does not
// let it read them. Azure OpenAI is a stub; every file is the test's own (removed at the end).
import { beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const DIR = path.join(import.meta.dirname, `.ai-advisor-${process.pid}`);
fs.mkdirSync(DIR, { recursive: true });
process.on("exit", () => fs.rmSync(DIR, { recursive: true, force: true }));
for (const [key, value] of Object.entries({ ACS_ENDPOINT: "https://acs.example.invalid", VOICELIVE_ENDPOINT: "https://ai-main.cognitiveservices.azure.com", EMBEDDING_ENDPOINT: "https://ai-main.cognitiveservices.azure.com", SEARCH_ENDPOINT: "https://search.example.invalid" })) process.env[key] ??= value;
Object.assign(process.env, { CHAT_ENDPOINT: "https://ai-main.cognitiveservices.azure.com", CHAT_DEPLOYMENT: "gpt-5.6-luna", SETTINGS_FILE: path.join(DIR, "settings.json"), AI_USAGE_FILE: path.join(DIR, "ai-usage.json") });

// Azure OpenAI: every request kept, answered by `answer`.
const requests = [];
const completion = ({ content = "1. Give Ask (the AI assistant) the Mini model: about USD 16 a month less.", prompt = 1500, out = 300 } = {}) =>
  Response.json({ model: "gpt-5.6-luna-2026-07-09", choices: [{ finish_reason: "stop", message: { role: "assistant", content } }], usage: { prompt_tokens: prompt, completion_tokens: out, prompt_tokens_details: { cached_tokens: 0 }, completion_tokens_details: { reasoning_tokens: 120 } } });
let answer = () => completion();
globalThis.fetch = async (url, init = {}) => {
  requests.push({ url: String(url), raw: String(init.body ?? ""), body: init.body ? JSON.parse(init.body) : null });
  return answer();
};

const { credential } = await import("../server/azure.js");
credential.getToken = async () => ({ token: "test", expiresOnTimestamp: Date.now() + 3_600_000 });
const { settings } = await import("../server/settings.js");
const { WORKLOADS } = await import("../server/ai-control.js");
const { aiUsage, NUMBERS } = await import("../server/ai-usage.js");
const { advisorFigures, brainstorm, promptFigures, recommend, RULES } = await import("../server/ai-advisor.js");

beforeEach(async () => {
  requests.length = 0;
  answer = () => completion();
  aiUsage.resetForTests();
  for (const id of ["ai.workloads", "ai.models", "ai.budget", "ai.controls", "ai.prices"]) await settings.reset(id);
});

// ---- crafted figures: the last 30 days by part of the app and by model, as advisorFigures() gives them ----
const bucket = (over = {}) => ({ ...Object.fromEntries(NUMBERS.map((k) => [k, 0])), ...over });
const part = (id, policy = {}) => {
  const w = WORKLOADS.find((x) => x.id === id);
  return { id, label: w.label, group: w.group, kind: w.kind, essential: w.essential, policy: { workload: id, enabled: true, model: "", fallback: "", maxOutputTokens: 0, reasoningEffort: "", temperature: "", dailyTokens: 0, essential: w.essential, ...policy } };
};
const CATALOG = [
  { id: "default", label: "Default text model", deployment: "gpt-5.6-luna", model: null, kind: "reasoning", enabled: true, purpose: "text" },
  { id: "embeddings", label: "Embeddings model", deployment: "text-embedding-3-small", model: "text-embedding-3-small", kind: "embeddings", enabled: true, purpose: "embeddings" },
  { id: "mini", label: "Mini", deployment: "gpt-4.1-mini", model: "gpt-4.1-mini", kind: "standard", enabled: true, purpose: "text" },
];
const PRICES = [
  { model: "gpt-5.6-luna", input: 1.25, cachedInput: 0.125, output: 10, audioInput: 0, audioOutput: 0 },
  { model: "gpt-4.1-mini", input: 0.4, cachedInput: 0.1, output: 1.6, audioInput: 0, audioOutput: 0 },
  { model: "text-embedding-3-small", input: 0.02, cachedInput: 0, output: 0, audioInput: 0, audioOutput: 0 },
];
function figures({ workload = {}, model = {}, policies = {}, ...over } = {}) {
  const byWorkload = Object.fromEntries(Object.entries(workload).map(([id, b]) => [id, bucket(b)]));
  const totals = bucket();
  for (const b of Object.values(byWorkload)) for (const k of NUMBERS) totals[k] += b[k];
  return {
    today: "2026-11-27",
    month: "2026-11",
    last30: { totals, workload: byWorkload, model: Object.fromEntries(Object.entries(model).map(([name, b]) => [name, bucket(b)])) },
    thisMonth: { totals, workload: byWorkload, model: {} },
    todayByWorkload: {},
    budget: { month: "2026-11", monthlyUsd: 500, spentUsd: 100, forecastUsd: 120, pct: 20, state: "ok", reached: false, atLimit: "alert", thresholds: [80, 100] },
    workloads: WORKLOADS.map((w) => part(w.id, policies[w.id])),
    catalog: CATALOG,
    prices: PRICES,
    notes: [],
    blockedNow: [],
    voice: { maxReplyTokens: 600, agentCallSeconds: 300, avatarIdleSeconds: 120 },
    controls: { advisor: true, pauseAll: false },
    ...over,
  };
}

test("answers cut short at the output limit: raise that part's limit", () => {
  const f = figures({ workload: { assistant: { calls: 100, ok: 100, truncated: 8 }, orchestrator: { calls: 100, ok: 100, truncated: 3 } }, policies: { assistant: { maxOutputTokens: 4000 } } });
  const list = RULES.truncated(f);
  assert.equal(list.length, 1, "three in a hundred is not worth a look");
  assert.deepEqual(list[0], { id: "truncated:assistant", severity: "risk", tab: "workloads", workload: "assistant", title: "“Ask (the AI assistant)” answers are cut short", detail: "8 of its 100 answers in the last 30 days stopped at the output limit (8.0%). Raise its output token limit in Workloads (now 4,000 tokens). Its model's reasoning counts towards the limit too." });
});

test("a model often at its rate limit: more tokens a minute, or a fallback for the parts without one", () => {
  const f = figures({ workload: { assistant: { calls: 400, ok: 388, throttled: 12 }, analytics: { calls: 100, ok: 97, throttled: 3 } }, model: { "gpt-5.6-luna-2026-07-09": { calls: 500, throttled: 15 }, "gpt-4.1-mini": { calls: 1000, throttled: 10 } }, policies: { analytics: { fallback: "mini" } } });
  const list = RULES.throttled(f);
  assert.deepEqual(list.map((r) => [r.id, r.severity, r.tab]), [["throttled:gpt-5.6-luna-2026-07-09", "risk", "models"]], "1% of calls is not often");
  assert.equal(list[0].detail, "Azure answered HTTP 429 (too many tokens a minute) 15 times across its 500 calls in the last 30 days. Raise the deployment's tokens per minute in the Foundry portal, or give its busiest parts a fallback model in Workloads (“Ask (the AI assistant)” has none).");
});

test("a part whose calls often fail", () => {
  const f = figures({ workload: { orchestrator: { calls: 42, blocked: 2, errors: 8 }, assistant: { calls: 200, errors: 6 } } });
  const list = RULES.errors(f);
  assert.deepEqual(list.map((r) => [r.id, r.severity, r.tab, r.workload]), [["errors:orchestrator", "risk", "calls", "orchestrator"]]);
  assert.equal(list[0].detail, "20% of its calls failed in the last 30 days (8 of 40). The latest errors are in Calls; a fallback model in Workloads keeps it working when its own model fails.", "refusals are not failures");
});

test("a large part on an expensive model, with a cheaper one in Models: what the same tokens would cost there", () => {
  const f = figures({ workload: { assistant: { calls: 1000, ok: 1000, input: 4_000_000, output: 1_500_000, cost: 20 }, orchestrator: { calls: 50, ok: 50, input: 100_000, output: 50_000, cost: 0.6 } } });
  const list = RULES.cheaperModel(f);
  assert.deepEqual(list.map((r) => [r.id, r.severity, r.savingUsdMonth, r.tab, r.workload]), [["cheaper:assistant", "saving", 16, "workloads", "assistant"]], "a small part is left alone");
  assert.equal(list[0].title, "“Ask (the AI assistant)” could cost less on Mini");
  assert.equal(list[0].detail, "It cost USD 20.00 in the last 30 days on Default text model (gpt-5.6-luna). The same tokens on Mini (gpt-4.1-mini) would cost about USD 4.00: about USD 16.00 a month less, if its answers are good enough for this part (try it in the Playground first).");
  assert.deepEqual(RULES.cheaperModel({ ...f, prices: PRICES.filter((p) => p.model !== "gpt-4.1-mini") }), [], "no price, no estimate");
  assert.deepEqual(RULES.cheaperModel(figures({ workload: { assistant: { calls: 1000, input: 4_000_000, output: 1_500_000, cost: 4 } }, policies: { assistant: { model: "mini" } } })), [], "already on the cheapest");
});

test("reasoning is most of a part's output: a lower reasoning effort, with an estimate", () => {
  const f = figures({ workload: { orchestrator: { calls: 100, ok: 100, output: 100_000, reasoning: 60_000, cost: 1 } } });
  const [r] = RULES.reasoning(f);
  assert.deepEqual([r.id, r.severity, r.savingUsdMonth, r.tab], ["reasoning:orchestrator", "saving", 0.3, "workloads"]);
  assert.equal(r.detail, "Reasoning was 60% of its output in the last 30 days (60K of 100K tokens). A lower reasoning effort in Workloads (now the model's default) would roughly halve that: an estimated USD 0.30 a month, if its answers stay good.");
  assert.deepEqual(RULES.reasoning({ ...f, workloads: f.workloads.map((w) => (w.id === "orchestrator" ? part("orchestrator", { reasoningEffort: "low" }) : w)) }), [], "already low");
  assert.deepEqual(RULES.reasoning({ ...f, workloads: f.workloads.map((w) => (w.id === "orchestrator" ? part("orchestrator", { model: "mini" }) : w)) }), [], "a standard model does not reason");
});

test("large prompts rarely served from Azure's prompt cache", () => {
  const f = figures({ workload: { analytics: { calls: 50, ok: 50, input: 250_000, cached: 10_000, output: 5_000 } } });
  const [r] = RULES.caching(f);
  assert.deepEqual([r.id, r.severity, r.tab, r.workload], ["caching:analytics", "info", "usage", "analytics"]);
  assert.equal(r.detail, "Its prompts averaged 5,000 tokens in the last 30 days and 4.0% of them came from Azure's cache. Azure keeps the unchanging start of a prompt (1,024 tokens or more) and bills it at about 10 times less: stable instructions first, details that change last.");
  assert.deepEqual(RULES.caching(figures({ workload: { analytics: { calls: 50, ok: 50, input: 250_000, cached: 100_000 } } })), [], "40% from the cache is fine");
  const several = RULES.caching(figures({ workload: { analytics: { calls: 50, ok: 50, input: 250_000, cached: 10_000 }, orchestrator: { calls: 40, ok: 40, input: 400_000, cached: 0 } } }));
  assert.deepEqual(several.map((r) => [r.id, r.workload, r.title]), [["caching", "orchestrator", "2 parts send large prompts that are rarely cached"]], "one recommendation for them all, the largest first");
  assert.match(several[0].detail, /^In the last 30 days: “AI Orchestrator” \(10K tokens a prompt, 0\.0% cached\) and “Ask your data” \(5,000 tokens a prompt, 4\.0% cached\)\. Azure keeps/);
});

test("models without a price: in Models and in the usage", () => {
  const f = figures({ notes: [{ kind: "no-price", model: "mini", text: "“Mini” (gpt-4.1-mini) has no price" }], model: { "gpt-realtime-mini-2025-10-06": { calls: 5, audioIn: 1000 }, "gpt-5.6-luna-2026-07-09": { calls: 5, input: 100 } }, prices: PRICES.filter((p) => p.model !== "gpt-4.1-mini") });
  assert.deepEqual(RULES.noPrice(f), [{ id: "no-price", severity: "info", tab: "prices", title: "2 models have no price", detail: "gpt-4.1-mini and gpt-realtime-mini-2025-10-06 have no price, so their spend is not counted. Add them in Prices (Azure's list price can be looked up there)." }]);
  assert.equal(RULES.noPrice(figures({ notes: [{ kind: "no-price", model: "mini" }] }))[0].title, "gpt-4.1-mini has no price");
  assert.deepEqual(RULES.noPrice(figures({ model: { "gpt-5.6-luna-2026-07-09": { input: 100 } } })), []);
});

test("the budget: none set, spent, or a month heading over it (not on the first days' guess)", () => {
  const budget = (b) => RULES.budget(figures({ budget: { thresholds: [80, 100], atLimit: "alert", reached: false, ...b } }));
  assert.deepEqual(budget({ monthlyUsd: 0, spentUsd: 12.5, forecastUsd: 40, state: "none" }), [{ id: "no-budget", severity: "info", tab: "budget", title: "No monthly AI budget", detail: "This month so far: USD 12.50, heading for USD 40.00. Set a budget in Budget to be told as it is used and to decide what happens when it is spent." }]);
  const [spent] = budget({ monthlyUsd: 100, spentUsd: 104, forecastUsd: 140, pct: 104, reached: true, atLimit: "pause" });
  assert.deepEqual([spent.id, spent.severity, spent.detail], ["budget-reached", "risk", "USD 104 of the USD 100 budget. The parts that aren't essential wait until next month or a larger budget."]);
  const [heading] = budget({ monthlyUsd: 100, spentUsd: 60, forecastUsd: 130, pct: 60 });
  assert.deepEqual([heading.id, heading.severity, heading.detail], ["budget-forecast", "risk", "This month is heading for USD 130 against a budget of USD 100 (USD 60.00 so far). Raise the budget, give the biggest parts a cheaper model, or set daily token caps in Workloads."]);
  assert.deepEqual(budget({ monthlyUsd: 100, spentUsd: 2, forecastUsd: 180, pct: 2 }), [], "too early in the month to say");
  assert.deepEqual(budget({ monthlyUsd: 100, spentUsd: 10, forecastUsd: 50, pct: 10 }), []);
});

test("parts refused today: why, and where to change it", () => {
  const f = figures({ todayByWorkload: { reports: bucket({ calls: 4, blocked: 4 }), designer: bucket({ calls: 1, blocked: 1 }), assistant: bucket({ calls: 9, ok: 9 }) }, blockedNow: [{ workload: "reports", label: "Operations reports and briefs", reason: "daily-cap", message: "…" }], policies: { reports: { dailyTokens: 200_000 } } });
  assert.deepEqual(RULES.refusedToday(f), [
    { id: "refused:reports", severity: "info", tab: "workloads", workload: "reports", title: "“Operations reports and briefs” was refused 4 times today", detail: "It used its daily token cap (200,000 tokens): it carries on tomorrow, or raise its cap in Workloads." },
    { id: "refused:designer", severity: "info", tab: "workloads", workload: "designer", title: "“Designer AI” was refused once today", detail: "It may use AI again now." },
  ]);
  const paused = RULES.refusedToday(figures({ todayByWorkload: { orchestrator: bucket({ blocked: 2 }) }, blockedNow: [{ workload: "orchestrator", reason: "paused" }] }));
  assert.deepEqual([paused[0].tab, paused[0].detail], ["governance", "AI is paused for every part that isn't essential (Governance)."]);
});

test("voice: long conversations, and the avatar waiting long in silence; a refusal is not a session", () => {
  const f = figures({ workload: { "voice-calls": { calls: 11, ok: 9, errors: 1, blocked: 1, minutes: 80, cost: 6.4 }, "voice-agent-calls": { calls: 20, ok: 20, minutes: 40 }, "voice-avatar": { calls: 10, ok: 10, minutes: 30, cost: 1.2 } } });
  assert.deepEqual(RULES.voice(f), [
    { id: "voice-long:voice-calls", severity: "info", tab: "voice", workload: "voice-calls", title: "Phone calls: 8.0 minutes on average", detail: "10 conversations in the last 30 days took 80 minutes (USD 6.40). Shorter replies (Voice: the longest reply, now 600 tokens) cut the minutes." },
    { id: "voice-avatar-idle", severity: "info", tab: "voice", workload: "voice-avatar", title: "Walk-up avatar: long waits in silence before it closes", detail: "It closes after 120 seconds of silence: across its 10 sessions in the last 30 days that is up to 20 of its 30 minutes (67%). A shorter wait in Voice ends forgotten sessions sooner." },
  ]);
  assert.deepEqual(RULES.voice({ ...f, voice: { ...f.voice, avatarIdleSeconds: 45 } }).map((r) => r.id), ["voice-long:voice-calls"], "a short wait is fine");
});

test("the list: risks first, then the largest savings, then the rest", () => {
  const f = figures({ workload: { assistant: { calls: 1000, ok: 1000, truncated: 80, input: 4_000_000, output: 1_500_000, cost: 20 }, orchestrator: { calls: 100, ok: 100, output: 100_000, reasoning: 60_000, cost: 1 } }, budget: { monthlyUsd: 0, spentUsd: 21, forecastUsd: 30, state: "none" } });
  const list = recommend(f);
  assert.deepEqual(list.slice(0, 3).map((r) => r.id), ["truncated:assistant", "cheaper:assistant", "reasoning:orchestrator"]);
  assert.deepEqual(list.slice(3).map((r) => r.severity), list.slice(3).map(() => "info"));
  assert.ok(list.some((r) => r.id === "no-budget") && list.some((r) => r.id === "caching:assistant"));
  for (const r of list) assert.ok(r.title && r.detail && ["risk", "saving", "info"].includes(r.severity), r.id);
});

test("the figures come from the meter by part and model only: never by person or agent", () => {
  aiUsage.record({ workload: "assistant", user: "Aisha Al-Thani", userId: "aaaaaaaa-0000-4000-8000-000000000009", agent: "x_aya", input: 5000, output: 800, cost: 0.002 });
  const f = advisorFigures();
  assert.deepEqual(Object.keys(f.last30).sort(), ["model", "totals", "workload"]);
  assert.equal(f.last30.workload.assistant.calls, 1);
  assert.ok(recommend(f).some((r) => r.id === "no-budget"));
  const text = JSON.stringify(promptFigures(f));
  for (const secret of ["Aisha", "aaaaaaaa-0000-4000-8000-000000000009", "x_aya"]) assert.ok(!text.includes(secret), secret);
});

test("the AI advisor: refused while Governance does not allow it, nothing sent", async () => {
  await settings.save("ai.controls", { advisor: false });
  await assert.rejects(brainstorm({ question: "Where can we save?" }), (e) => e.status === 403 && /may not read the usage figures/.test(e.message) && /Governance/.test(e.message));
  assert.equal(requests.length, 0);
});

test("the AI advisor reads the figures only: no person, agent, mission or prompt; metered as itself", async () => {
  aiUsage.record({ workload: "assistant", user: "Aisha Al-Thani", userId: "aaaaaaaa-0000-4000-8000-000000000009", agent: "x_aya", via: "teams", missionId: "WF-ABC123", input: 5000, output: 800, cost: 0.002, ms: 1500, error: "Tell Aisha the invoice is late" });
  aiUsage.record({ workload: "voice-calls", kind: "voice", user: "Hamad Saleh", agent: "concierge", via: "phone", minutes: 3, cost: 0.1, ms: 180_000, detail: { totals: { minutes: 3 } } });
  const out = await brainstorm({ question: "Where can we save?" });
  assert.equal(requests.length, 1);
  const [system, user] = requests[0].body.messages;
  assert.match(system.content, /Azure AI cost and governance advisor/);
  assert.match(system.content, /never invent figures/);
  assert.match(user.content, /^The administrator asks: Where can we save\?/);
  assert.match(user.content, /"part":"Ask \(the AI assistant\)"/);
  assert.match(user.content, /"part":"Phone calls","calls":1,"sessions":1,"costUsd":0\.1,"voiceMinutes":3,"avgConversationSeconds":180/);
  for (const secret of ["Aisha", "Hamad", "aaaaaaaa-0000-4000-8000-000000000009", "x_aya", "concierge", "WF-ABC123", "invoice"]) assert.ok(!requests[0].raw.includes(secret), `${secret} never goes to the model`);
  assert.doesNotMatch(user.content, /"(user|userId|agent|missionId|via)":/, "no person, agent, mission or channel in the figures");
  // What it used: the meter's own record of the call.
  assert.deepEqual([out.text, out.input, out.output], ["1. Give Ask (the AI assistant) the Mini model: about USD 16 a month less.", 1500, 300]);
  assert.equal(Math.round(out.cost * 1e9), 660_000, "(1,500 × 0.20 + 300 × 1.20) per million");
  assert.equal(aiUsage.day(undefined, "advisor").calls, 1);
});

test("the AI advisor's failures in words: a refusal keeps its own, Azure's become plain", async () => {
  await settings.save("ai.workloads", { workloads: [{ workload: "advisor", enabled: false }] });
  await assert.rejects(brainstorm(), (e) => e.status === 503 && /switched off for “AI advisor”/.test(e.message));
  await settings.reset("ai.workloads");
  answer = () => Response.json({ error: { code: "PermissionDenied", message: "denied" } }, { status: 403 });
  await assert.rejects(brainstorm(), (e) => e.status === 502 && e.message === "The AI advisor could not answer: The resource refuses the app's identity (HTTP 403): give it Cognitive Services OpenAI User on the resource (Access control (IAM))");
});

test("the AI advisor thinks briefly by default and says so when a reasoning model writes nothing down", async () => {
  await brainstorm({ question: "Where can we save?" });
  assert.deepEqual([requests[0].body.reasoning_effort, requests[0].body.max_completion_tokens], ["low", 8000]);
  answer = () => completion({ content: "", out: 8000 });
  await assert.rejects(brainstorm(), (e) => e.status === 502 && /came back without an answer/.test(e.message) && /Workloads › AI advisor/.test(e.message));
  await settings.save("ai.workloads", { workloads: [{ workload: "advisor", reasoningEffort: "medium", maxOutputTokens: 12000 }] });
  answer = () => completion();
  await brainstorm();
  assert.deepEqual([requests.at(-1).body.reasoning_effort, requests.at(-1).body.max_completion_tokens], ["medium", 12000], "its own part's settings win");
});
