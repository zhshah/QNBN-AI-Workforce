import { AsyncLocalStorage } from "node:async_hooks";
import { EventEmitter } from "node:events";
import { config } from "./config.js";
import { settings } from "./settings.js";
import { aiUsage, dayOf } from "./ai-usage.js";

/**
 * Admin › AI control center: how the platform uses AI, set in the app by a Global Administrator instead of in code.
 *
 * Every AI call names the part of the app it is for (its workload: Ask, the AI Orchestrator, agent jobs, …), found from
 * the module that made it. Each workload has a policy: on or off, its model (the default text model or another
 * deployment), the output token limit, the reasoning effort or temperature, a daily token cap and whether it is
 * essential (it keeps working when AI is paused or the budget is spent). Around them: the deployments beside the default
 * text model, the prices that turn tokens into money, the monthly budget and what happens at it, the controls (pause,
 * what the meter keeps) and the Voice Live tuning.
 *
 * server/azure.js asks `prepare()` before every chat or embeddings call (the model, the parameters, or a refusal) and
 * the meter (server/ai-usage.js) keeps what each call used. The voice sessions (server/voice-agent.js, standin.js) ask
 * `checkVoice()` and record their sessions themselves. `withAi()` names the agent, person and mission a call works for.
 */

export const AREA = "AI control center";
const AI_URL = /^https:\/\/[a-z0-9][a-z0-9-]{0,62}\.(cognitiveservices\.azure\.com|openai\.azure\.com|services\.ai\.azure\.com)\/?$/i;
const DEPLOYMENT = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const MODEL_ID = /^[a-z0-9][a-z0-9-]{0,39}$/;
const MODEL_REF = /^$|^[a-z0-9][a-z0-9-]{0,39}$/;
const BUILT_IN = new Set(["default", "embeddings", "voice"]);
// GPT-5 and later, and the o-series, reason before they answer: they take a reasoning effort and no temperature.
const REASONING = /^(gpt-?[5-9]|o\d)/i;
const trimSlash = (url) => String(url ?? "").trim().replace(/\/+$/, "");
const hostOf = (url) => {
  try {
    return new URL(url).host;
  } catch {
    return null;
  }
};

export const WORKLOAD_GROUPS = [
  { id: "conversations", label: "Conversations" },
  { id: "agents", label: "Agents & automation" },
  { id: "insights", label: "Insights & reports" },
  { id: "knowledge", label: "Knowledge" },
  { id: "voice", label: "Voice (Voice Live)" },
  { id: "platform", label: "Administration" },
];

const W = (id, group, label, kind, files, description, essential = false) => ({ id, group, label, kind, files, description, essential });

/** Every part of the app that uses AI. `files`: the server modules whose calls are this workload's. */
export const WORKLOADS = [
  W("assistant", "conversations", "Ask (the AI assistant)", "text", ["assistant.js"], "Questions people ask in the console, Microsoft Teams and Microsoft 365 Copilot, answered with the platform's tools."),
  W("agent-chat", "conversations", "Chat with an agent", "text", ["agent-chat.js"], "Conversations with one AI agent in its own words, with its tools."),
  W("messaging", "conversations", "WhatsApp and SMS replies", "text", ["whatsapp-agent.js"], "The AI's replies to customers and partners on WhatsApp and SMS.", true),
  W("email", "conversations", "Email reading", "text", ["inbox.js"], "Reading each email that arrives: what it is about, who it is from and what to do with it.", true),
  W("teams", "conversations", "Microsoft Teams chats", "text", ["teams.js"], "Deciding which agent or flow a Teams message goes to."),
  W("orchestrator", "agents", "AI Orchestrator", "text", ["orchestrator.js"], "Planning work across agents, people and partners from a request in plain words."),
  W("agent-jobs", "agents", "Agent jobs", "text", ["agent-work.js"], "AI agents working out a job with their tools: from the Designer, the Orchestrator, Agent 360 and other agents."),
  W("cases", "agents", "Cases & parties", "text", ["cases.js", "case-replies.js"], "Reading a party's reply when the rules are unsure, and the case summary for leaders."),
  W("processes", "agents", "Designed processes", "text", ["playbooks/custom.js", "playbooks/guestRequest.js", "playbooks/transfer.js"], "The AI steps of running missions: decisions, drafts and summaries."),
  W("designer", "agents", "Designer AI", "text", ["designer-ai.js", "designer-testrun.js"], "Describing, changing and test-running a process with AI in the Designer."),
  W("decisions", "agents", "Decision Room", "text", ["decision-room.js"], "The panel of agents weighing the options of a decision."),
  W("partners", "agents", "Partner agents (A2A)", "text", ["agent-mesh.js"], "Answers to partner organisations' AI agents over A2A."),
  W("signals", "agents", "Signals and alarms", "text", ["signal-hub.js"], "Turning connected systems' signals and alarms in words into work."),
  W("guardrails", "agents", "Guardrail checks", "text", ["guardrails.js"], "Checking an action against the guardrails written in plain words."),
  W("learning", "agents", "Agent memory and lessons", "text", ["learning.js", "agent-memory.js"], "Lessons and memories the agents keep from their work."),
  W("rehearsals", "agents", "Call rehearsals", "text", ["sim-call.js"], "Calls rehearsed between AI agents and AI stand-ins, without phoning anyone."),
  W("analytics", "insights", "Ask your data", "text", ["fabric-ai.js", "insights.js"], "Questions about the organisation's data, answered with queries on Microsoft Fabric and the records."),
  W("reports", "insights", "Operations reports and briefs", "text", ["noc/board-pack.js", "noc/executive.js", "noc/handover.js", "noc/resilience.js", "noc/war-room.js", "network-twin.js", "facility.js"], "Board packs, executive briefs, shift handovers, outage reports and the twin's explanations."),
  W("call-notes", "insights", "Call notes", "text", ["voice-agent.js"], "The notes and summary written after each call."),
  W("industry", "insights", "Industry studio and writing", "text", ["industry.js", "studio.js"], "Writing an industry edition, and drafts in the studio."),
  W("knowledge", "knowledge", "Knowledge search (embeddings)", "embeddings", ["knowledge.js"], "Turning documents and questions into vectors for the knowledge search.", true),
  W("voice-calls", "voice", "Phone calls", "voice", [], "Callers and the people the agents call about their own matters: the live voice on the phone.", true),
  W("voice-agent-calls", "voice", "Agents' calls to people and partners", "voice", [], "The agents' calls to colleagues and partners inside missions, Human in the loop's escalation calls included.", true),
  W("voice-avatar", "voice", "Walk-up avatar", "voice", [], "The avatar at the lobby or the staff kiosk."),
  W("voice-standins", "voice", "Rehearsal stand-ins", "voice", ["standin.js"], "The AI stand-ins who play the other side of a rehearsed call."),
  W("playground", "platform", "AI playground", "text", [], "Prompts a Global Administrator tries on models in Admin."),
  W("advisor", "platform", "AI advisor", "text", [], "The AI advisor's ideas for using AI better, from the usage figures."),
  W("other", "platform", "Other", "text", [], "AI calls from a part of the app not listed here."),
];
const BY_ID = new Map(WORKLOADS.map((w) => [w.id, w]));
const BY_FILE = new Map(WORKLOADS.flatMap((w) => w.files.map((f) => [f, w.id])));
// Frames in these modules are the AI plumbing, not the part of the app that asked.
const PLUMBING = new Set(["azure.js", "ai-control.js", "ai-usage.js", "telemetry.js"]);

// ---------- settings ----------

const workloadOptions = WORKLOADS.map((w) => ({ value: w.id, label: w.label }));
const EFFORTS = [
  { value: "", label: "The model's default" },
  { value: "minimal", label: "Minimal" },
  { value: "low", label: "Low" },
  { value: "medium", label: "Medium" },
  { value: "high", label: "High" },
];
const TEMPERATURES = [{ value: "", label: "The model's default" }, ...["0", "0.2", "0.4", "0.6", "0.8", "1"].map((v) => ({ value: v, label: v }))];
const perMillion = (key, label, help) => ({ key, label, help, type: "number", min: 0, max: 10_000, unit: "USD per 1M tokens", default: 0 });

/**
 * The prices the meter starts with: Azure's list prices (pay as you go) for the models this deployment was built with.
 * An organisation sets its own (an Enterprise Agreement's) or adds its models' in Admin › AI control center › Prices.
 */
/** The channels an AI call comes through, as Admin › AI control center and Reports name them. */
export const CHANNELS = { console: "The console", app: "The console", designer: "Designer", orchestrator: "AI Orchestrator", assistant: "Ask (the AI assistant)", agent: "Agents", agents: "Agents", teams: "Microsoft Teams", copilot: "Microsoft 365 Copilot", "copilot-studio": "Copilot Studio", mcp: "MCP", a2a: "Partner agents (A2A)", api: "API", signal: "Signals", tmf: "TM Forum APIs", whatsapp: "WhatsApp", sms: "SMS", email: "Email", phone: "Phone calls", inbound: "Incoming calls", concierge: "Walk-up avatar", "stand-in": "Rehearsals", voice: "Voice", schedule: "Schedules", event: "Events", autopilot: "Autopilot" };

export const DEFAULT_PRICES = [
  { model: "gpt-5.6-luna", label: "GPT-5.6 luna, Global Standard (short context)", input: 0.2, cachedInput: 0.02, output: 1.2, audioInput: 0, audioOutput: 0, source: "Azure list price, Sweden Central, November 2026" },
  { model: "gpt-realtime", label: "Voice Live API Pro: gpt-realtime with Azure standard voices", input: 4, cachedInput: 0.4, output: 16, audioInput: 32, audioOutput: 31, source: "Azure list price (Voice Live API Pro), Sweden Central, November 2026" },
  { model: "gpt-4o-transcribe", label: "GPT-4o transcribe", input: 2.5, cachedInput: 0, output: 10, audioInput: 6, audioOutput: 0, source: "Azure list price, Global, November 2026" },
  { model: "text-embedding-3-small", label: "Text embedding 3 small", input: 0.02, cachedInput: 0, output: 0, audioInput: 0, audioOutput: 0, source: "Azure list price, Global, November 2026" },
];

settings.define({
  id: "ai.workloads",
  title: "Workloads",
  area: AREA,
  tab: "workloads",
  read: "admin",
  description: "Each part of the app that uses AI: whether it may, the model it uses, how long its answers may be, how hard it reasons, a daily token cap, and whether it is essential (it keeps working when AI is paused or the budget is spent). A part without a row works with the defaults.",
  fields: [
    {
      key: "workloads",
      label: "Workloads",
      type: "list",
      unique: "workload",
      max: WORKLOADS.length,
      fields: [
        { key: "workload", label: "Part of the app", type: "select", options: workloadOptions, default: "assistant" },
        { key: "enabled", label: "AI on", type: "toggle", default: true },
        { key: "model", label: "Model", type: "text", max: 40, pattern: MODEL_REF, patternHelp: "a model of Models, or empty for the default text model", default: "" },
        { key: "fallback", label: "When its model is busy or failing", type: "text", max: 40, pattern: MODEL_REF, patternHelp: "a model of Models, or empty for none", default: "" },
        { key: "maxOutputTokens", label: "Output token limit", type: "number", integer: true, min: 0, max: 128_000, unit: "tokens", default: 0, help: "The most one answer may use (a reasoning model's thinking included). 0: what each feature asks for." },
        { key: "reasoningEffort", label: "Reasoning effort", type: "select", options: EFFORTS, default: "" },
        { key: "temperature", label: "Temperature", type: "select", options: TEMPERATURES, default: "" },
        { key: "dailyTokens", label: "Tokens a day", type: "number", integer: true, min: 0, max: 10_000_000_000, unit: "tokens", default: 0, help: "Beyond it, this part waits until tomorrow. 0: no cap." },
        { key: "essential", label: "Essential", type: "toggle", default: false },
      ],
      default: [],
    },
  ],
  validate: ({ workloads }) => {
    const ids = new Set(settings.get("ai.models").models.map((m) => m.id));
    const errors = [];
    for (const row of workloads) {
      const label = BY_ID.get(row.workload)?.label ?? row.workload;
      for (const key of ["model", "fallback"]) if (row[key] && row[key] !== "default" && !ids.has(row[key])) errors.push(`${label}: there is no model “${row[key]}” in Models`);
      if (row.fallback && row.fallback === row.model) errors.push(`${label}: the model for when its own is busy must be another one`);
    }
    return errors;
  },
});

settings.define({
  id: "ai.models",
  title: "More models",
  area: AREA,
  tab: "models",
  read: "admin",
  description: "Model deployments beside the default text model, on the same AI resource or another one: give a part of the app a smaller, faster or stronger model in Workloads. The app reaches them with its own identity (Cognitive Services OpenAI User on each resource): no keys.",
  fields: [
    {
      key: "models",
      label: "Models",
      type: "list",
      unique: "id",
      max: 20,
      fields: [
        { key: "id", label: "ID", type: "text", max: 40, pattern: MODEL_ID, patternHelp: "lower-case letters, digits and dashes", required: true, default: "model-1" },
        { key: "label", label: "Name", type: "text", max: 60, default: "" },
        { key: "endpoint", label: "Azure OpenAI endpoint", type: "text", max: 120, pattern: AI_URL, patternHelp: "https://<resource>.openai.azure.com, .cognitiveservices.azure.com or .services.ai.azure.com", default: "", help: "Empty: the default text model's resource." },
        { key: "deployment", label: "Deployment name", type: "text", max: 64, pattern: DEPLOYMENT, patternHelp: "a deployment name such as gpt-4.1-mini", required: true, default: "gpt-4.1-mini" },
        { key: "model", label: "Model", type: "text", max: 64, default: "", help: "The model it runs (for its price), e.g. gpt-4.1-mini. Empty: as Azure answers." },
        { key: "kind", label: "Kind", type: "select", options: [{ value: "auto", label: "From its name" }, { value: "reasoning", label: "Reasoning (GPT-5 family, o-series)" }, { value: "standard", label: "Standard (GPT-4.1, GPT-4o)" }], default: "auto" },
        { key: "enabled", label: "On", type: "toggle", default: true },
      ],
      default: [],
    },
  ],
  validate: ({ models }) => models.filter((m) => BUILT_IN.has(m.id)).map((m) => `“${m.id}” is the name of a built-in model: choose another ID`),
});

settings.define({
  id: "ai.budget",
  title: "Budget and limits",
  area: AREA,
  tab: "budget",
  read: "admin",
  description: "The month's AI budget, who is told as it is used (Monitoring & alerts: the services “AI spend and budget” and “AI limits and pauses”) and what happens when it is spent; a daily token cap for every part together.",
  fields: [
    { key: "monthlyUsd", label: "Monthly AI budget", type: "number", min: 0, max: 10_000_000, unit: "USD", default: 0, help: "Estimated from the tokens and the prices. 0: no budget." },
    { key: "thresholds", label: "Tell at", type: "tags", options: ["50", "75", "80", "90", "100"].map((v) => ({ value: v, label: `${v}%` })), default: ["80", "100"] },
    { key: "atLimit", label: "When it is spent", type: "select", options: [{ value: "alert", label: "Tell only: everything carries on" }, { value: "economy", label: "Parts that aren't essential use the economy model" }, { value: "pause", label: "Parts that aren't essential wait until next month" }], default: "alert" },
    { key: "economyModel", label: "Economy model", type: "text", max: 40, pattern: MODEL_REF, patternHelp: "a model of Models", default: "" },
    { key: "dailyTokens", label: "Tokens a day, every part together", type: "number", integer: true, min: 0, max: 100_000_000_000, unit: "tokens", default: 0, help: "Beyond it, the parts that aren't essential wait until tomorrow. 0: no cap." },
    { key: "currency", label: "Show amounts in", type: "select", options: [{ value: "QAR", label: "Qatari riyals (QAR)" }, { value: "USD", label: "US dollars (USD)" }], default: "QAR" },
  ],
  validate: ({ atLimit, economyModel }) => {
    if (atLimit !== "economy") return [];
    if (!economyModel) return ["Choose the economy model the parts that aren't essential switch to"];
    return settings.get("ai.models").models.some((m) => m.id === economyModel) ? [] : [`There is no model “${economyModel}” in Models`];
  },
});

settings.define({
  id: "ai.prices",
  title: "Prices",
  area: AREA,
  tab: "prices",
  read: "admin",
  description: "What each model costs per million tokens, to estimate the spend of every part of the app. A model is matched by its name's start (gpt-realtime prices gpt-realtime-1.5). Azure's list prices to start with: set the organisation's own.",
  fields: [
    {
      key: "prices",
      label: "Prices",
      type: "list",
      unique: "model",
      max: 40,
      fields: [
        { key: "model", label: "Model", type: "text", max: 64, required: true, default: "gpt-4.1-mini" },
        { key: "label", label: "Name", type: "text", max: 80, default: "" },
        perMillion("input", "Input", "Text in (prompts)."),
        perMillion("cachedInput", "Cached input", "Input Azure served from its cache."),
        perMillion("output", "Output", "Text out (a reasoning model's thinking included)."),
        perMillion("audioInput", "Audio input", "Voice Live: what callers say."),
        perMillion("audioOutput", "Audio output", "Voice Live: what the agents say."),
        { key: "source", label: "Source", type: "text", max: 160, default: "" },
      ],
      default: DEFAULT_PRICES,
    },
  ],
});

settings.define({
  id: "ai.controls",
  title: "Controls and data",
  area: AREA,
  tab: "governance",
  read: "admin",
  description: "Pause AI everywhere but the essential parts at once, and what the AI meter keeps. The meter never keeps a prompt or an answer: only figures (tokens, cost, time, how a call ended) and who and what it was for.",
  fields: [
    { key: "pauseAll", label: "Pause AI for every part that isn't essential", type: "toggle", default: false },
    { key: "pauseNote", label: "Why, in a few words", type: "text", max: 200, default: "", help: "Shown to people whose request waits." },
    { key: "keepCalls", label: "Keep the latest AI calls", type: "toggle", default: true, help: "Calls: when, which part, model, tokens, cost, time and how it ended. Off: totals only." },
    { key: "recentCalls", label: "AI calls kept", type: "number", integer: true, min: 100, max: 5000, unit: "calls", default: 1000 },
    { key: "perPerson", label: "Count usage per person", type: "toggle", default: true, help: "Off: usage is counted per part, model and agent only." },
    { key: "advisor", label: "The AI advisor may read the usage figures", type: "toggle", default: true, help: "Ideas from the default text model, from figures only (no prompts, answers or names of people)." },
  ],
});

settings.define({
  id: "ai.voice",
  title: "Voice Live tuning",
  area: AREA,
  tab: "voice",
  read: "admin",
  description: "How the agents talk on calls and at the avatar (Azure AI Voice Live): reply length, how lively they sound, how they hear the end of a turn, noise and echo, and how long a conversation may last. Applies to the next conversation.",
  fields: [
    { key: "maxReplyTokens", label: "Longest reply", type: "number", integer: true, min: 100, max: 4096, unit: "tokens", default: 600, help: "Text tokens of one spoken reply (a 40-second reply is about 120): it stops a reply that runs on." },
    { key: "temperature", label: "Liveliness (temperature)", type: "number", min: 0.6, max: 1.2, default: 0.8, help: "0.6 steady, 1.2 varied. Voice Live's default is 0.8." },
    { key: "turnDetection", label: "End of a turn", type: "select", options: [{ value: "azure_semantic_vad", label: "Semantic (English)" }, { value: "azure_semantic_vad_multilingual", label: "Semantic, multilingual" }, { value: "server_vad", label: "Silence only" }], default: "azure_semantic_vad" },
    { key: "removeFillerWords", label: "Ignore filler words (“mm”, “yeah”)", type: "toggle", default: true },
    { key: "speechMs", label: "Shortest speech that interrupts the agent", type: "number", integer: true, min: 80, max: 1500, unit: "ms", default: 240 },
    { key: "agentSilenceMs", label: "Silence that ends a turn on agents' calls", type: "number", integer: true, min: 300, max: 4000, unit: "ms", default: 1100 },
    { key: "noiseSuppression", label: "Noise suppression", type: "toggle", default: true },
    { key: "echoCancellation", label: "Echo cancellation", type: "toggle", default: true },
    { key: "agentCallSeconds", label: "Longest agent call", type: "number", integer: true, min: 60, max: 1800, unit: "seconds", default: 300 },
    { key: "conferenceSeconds", label: "Longest three-way call", type: "number", integer: true, min: 60, max: 3600, unit: "seconds", default: 480 },
    { key: "avatarIdleSeconds", label: "The avatar closes after silence of", type: "number", integer: true, min: 30, max: 900, unit: "seconds", default: 120 },
  ],
});

// ---------- who and what a call is for ----------

const context = new AsyncLocalStorage();
const CONTEXT_KEYS = ["workload", "agent", "user", "userId", "missionId", "via"];

/** Runs `fn` with the AI calls inside it working for { workload, agent, user, userId, missionId, via } (on top of the outer ones). */
export function withAi(ctx, fn) {
  const inner = Object.fromEntries(CONTEXT_KEYS.filter((k) => typeof ctx?.[k] === "string" && ctx[k]).map((k) => [k, ctx[k].slice(0, 120)]));
  return context.run({ ...(context.getStore() ?? {}), ...inner }, fn);
}

/** What the AI calls made now work for: { workload, agent, user, userId, missionId, via } (each may be missing). */
export const aiContext = () => ({ ...(context.getStore() ?? {}) });

/** Express middleware: AI calls a request causes work for the person signed in. */
export function aiRequestContext(req, _res, next) {
  const who = req.identity;
  if (!who || who.kind === "anonymous") return next();
  return withAi({ user: who.name ?? who.upn ?? null, userId: who.oid ?? who.id ?? null, via: "console" }, next);
}

/** The server module that asked for an AI call (from a stack), and its workload: { file, workload } (null when unknown). */
export function sourceOf(stack) {
  for (const line of String(stack ?? "").split("\n").slice(1)) {
    const m = /file:\/\/(\/?[^\s)]+?):\d+:\d+/.exec(line) ?? /\(([A-Za-z]:[\\/][^\s)]+?|\/[^\s)]+?):\d+:\d+\)/.exec(line);
    if (!m) continue;
    const file = decodeURIComponent(m[1]).replace(/\\/g, "/");
    const at = file.toLowerCase().lastIndexOf("/server/");
    if (at < 0) continue;
    const rel = file.slice(at + 8);
    if (PLUMBING.has(rel)) continue;
    return { file: rel, workload: BY_FILE.get(rel) ?? null };
  }
  return { file: null, workload: null };
}

// ---------- policies and models ----------

/** The default policy of a workload (what it does with no row in Workloads). */
const defaultPolicy = (w) => ({ workload: w.id, enabled: true, model: "", fallback: "", maxOutputTokens: 0, reasoningEffort: "", temperature: "", dailyTokens: 0, essential: w.essential });

/** A model's kind from its name: "reasoning" (GPT-5 and later, o-series) or "standard". */
export const kindOfName = (name) => (REASONING.test(String(name ?? "")) ? "reasoning" : "standard");

// What Azure told us a deployment does not take (a 400 for temperature, say): left out from then on.
const unsupported = new Map();
// What each deployment's last answer said of its rate limits (x-ratelimit-remaining-*).
const headroom = new Map();
const keyOf = (model) => `${trimSlash(model.endpoint).toLowerCase()}|${String(model.deployment).toLowerCase()}`;

export class AiBlockedError extends Error {
  constructor(message, { workload, reason }) {
    super(message);
    this.name = "AiBlockedError";
    this.status = 503;
    this.aiBlocked = true;
    this.workload = workload;
    this.reason = reason;
  }
}

const events = new EventEmitter();
events.setMaxListeners(0);

function rows(id, key) {
  try {
    return settings.get(id)[key];
  } catch {
    return [];
  }
}

const values = (id) => {
  try {
    return settings.get(id);
  } catch {
    return {};
  }
};

export const aiControl = {
  events,

  workload(id) {
    return BY_ID.get(id) ?? null;
  },

  /** A workload's policy: its row in Workloads over its defaults. */
  policy(id) {
    const w = BY_ID.get(id) ?? BY_ID.get("other");
    const row = rows("ai.workloads", "workloads").find((r) => r.workload === w.id);
    return { ...defaultPolicy(w), ...(row ?? {}) };
  },

  /** Every workload with its policy and today's and this month's figures. */
  workloads() {
    const month = aiUsage.month();
    return WORKLOADS.map((w) => ({ ...w, defaults: defaultPolicy(w), policy: this.policy(w.id), today: aiUsage.day(undefined, w.id), month: month.workload[w.id] ?? null }));
  },

  /** The models a workload may use: the default text model, the embeddings model and the deployments in Models. */
  catalog() {
    const chat = config.chat ?? {};
    const embeddings = config.embeddings ?? {};
    const list = [
      { id: "default", label: "Default text model", endpoint: trimSlash(chat.endpoint), deployment: chat.deployment ?? "", model: null, kind: kindOfName(chat.deployment), builtIn: true, enabled: Boolean(chat.deployment), purpose: "text" },
      { id: "embeddings", label: "Embeddings model", endpoint: trimSlash(embeddings.endpoint), deployment: embeddings.deployment ?? "", model: embeddings.deployment ?? null, kind: "embeddings", builtIn: true, enabled: Boolean(embeddings.deployment), purpose: "embeddings" },
      ...rows("ai.models", "models").map((m) => ({ id: m.id, label: m.label || m.deployment, endpoint: trimSlash(m.endpoint || chat.endpoint), deployment: m.deployment, model: m.model || null, kind: m.kind === "auto" ? kindOfName(m.model || m.deployment) : m.kind, builtIn: false, enabled: m.enabled, purpose: "text", ownEndpoint: Boolean(m.endpoint) })),
    ];
    return list.map((m) => ({ ...m, host: hostOf(m.endpoint), unsupported: [...(unsupported.get(keyOf(m)) ?? [])], headroom: headroom.get(keyOf(m)) ?? null }));
  },

  /** A text model by its reference (empty or "default": the default text model); null when it is missing or off. */
  model(ref) {
    const list = this.catalog();
    const m = list.find((x) => x.id === (ref || "default"));
    if (!m || m.purpose !== "text" || !m.enabled) return ref && ref !== "default" ? null : (list[0] ?? null);
    return m;
  },

  // ---- prices ----

  /** The price row for a model or deployment name (the longest name it starts with), or null. */
  price(name) {
    const target = String(name ?? "").toLowerCase();
    if (!target) return null;
    let best = null;
    for (const p of rows("ai.prices", "prices")) {
      const key = String(p.model ?? "").toLowerCase();
      if (key && target.startsWith(key) && (!best || key.length > best.model.length)) best = p;
    }
    return best;
  },

  /**
   * What tokens cost in US dollars: { model, deployment, input, cached, output, audioIn, audioOut } (input: text in,
   * cached included; output: text out). { cost, priced, price } (priced false: no price for the model).
   */
  costOf({ model = null, deployment = null, input = 0, cached = 0, output = 0, audioIn = 0, audioOut = 0 } = {}) {
    const p = this.price(model) ?? this.price(deployment);
    if (!p) return { cost: 0, priced: false, price: null };
    const fromCache = Math.min(cached, input);
    const cost = ((input - fromCache) * p.input + fromCache * (p.cachedInput || p.input) + output * p.output + audioIn * p.audioInput + audioOut * p.audioOutput) / 1e6;
    return { cost: Math.max(0, cost), priced: true, price: p.model };
  },

  // ---- budget and limits ----

  /** The month's budget and spend: { month, monthlyUsd, spentUsd, forecastUsd, pct, state, reached, atLimit, economyModel, thresholds, dailyTokens, usedToday, currency }. */
  budget(now = Date.now()) {
    const b = values("ai.budget");
    const today = dayOf(now);
    const month = today.slice(0, 7);
    const spent = aiUsage.month(month).totals.cost;
    const [y, m] = month.split("-").map(Number);
    const days = new Date(Date.UTC(y, m, 0)).getUTCDate();
    const hour = Number(new Intl.DateTimeFormat("en-GB", { timeZone: config.hotel?.timeZone || "Asia/Qatar", hour: "2-digit", hour12: false }).format(new Date(now))) % 24;
    const elapsed = (Number(today.slice(8, 10)) - 1 + (hour + 0.5) / 24) / days;
    const forecast = elapsed > 0 ? spent / elapsed : spent;
    const monthly = Number(b.monthlyUsd) || 0;
    const pct = monthly > 0 ? (spent / monthly) * 100 : null;
    const thresholds = (b.thresholds ?? []).map(Number).filter(Number.isFinite).sort((x, z) => x - z);
    const warnAt = thresholds.find((t) => t < 100) ?? 80;
    const state = monthly <= 0 ? "none" : pct >= 100 ? "reached" : pct >= warnAt || forecast > monthly ? "warning" : "ok";
    return { month, monthlyUsd: monthly, spentUsd: spent, forecastUsd: forecast, pct, state, reached: monthly > 0 && spent >= monthly, atLimit: b.atLimit ?? "alert", economyModel: b.economyModel ?? "", thresholds, dailyTokens: Number(b.dailyTokens) || 0, usedToday: aiUsage.tokensToday(), currency: b.currency ?? "QAR" };
  },

  /** The parts that wait now, and why: [{ workload, label, reason, message }]. */
  blockedNow() {
    return WORKLOADS.map((w) => ({ w, why: this.refusal(w.id) })).filter((x) => x.why).map(({ w, why }) => ({ workload: w.id, label: w.label, reason: why.reason, message: why.message }));
  },

  /** Why a workload may not use AI now ({ reason, message }), or null when it may. */
  refusal(id) {
    const w = BY_ID.get(id) ?? BY_ID.get("other");
    const p = this.policy(w.id);
    const c = values("ai.controls");
    if (!p.enabled) return { reason: "off", message: `AI is switched off for “${w.label}” by an administrator (Admin › AI control center › Workloads)` };
    if (c.pauseAll && !p.essential) return { reason: "paused", message: `AI is paused for everything but the essential parts${c.pauseNote ? `: ${c.pauseNote}` : ""} (Admin › AI control center)` };
    const b = this.budget();
    if (b.reached && b.atLimit === "pause" && !p.essential) return { reason: "budget", message: `This month's AI budget (USD ${Math.round(b.monthlyUsd).toLocaleString("en-US")}) is spent: “${w.label}” waits until next month or a larger budget (Admin › AI control center › Budget)` };
    if (p.dailyTokens > 0 && aiUsage.tokensToday(w.id) >= p.dailyTokens) return { reason: "daily-cap", message: `“${w.label}” used its ${p.dailyTokens.toLocaleString("en-US")} AI tokens for today: it carries on tomorrow (Admin › AI control center › Workloads)` };
    if (b.dailyTokens > 0 && !p.essential && b.usedToday >= b.dailyTokens) return { reason: "daily-total", message: `The platform used its ${b.dailyTokens.toLocaleString("en-US")} AI tokens for today: the parts that aren't essential carry on tomorrow (Admin › AI control center › Budget)` };
    return null;
  },

  /** A refusal recorded (and told once a day per part and reason): the error to throw. */
  refuse(workload, why, ctx = {}, kind = "chat") {
    aiUsage.record({ workload, kind, status: "blocked", reason: why.reason, error: why.message, agent: ctx.agent, user: ctx.user, userId: ctx.userId, missionId: ctx.missionId, via: ctx.via });
    if (aiUsage.mark(`${dayOf()}:limit:${workload}:${why.reason}`)) events.emit("limit", { workload, label: BY_ID.get(workload)?.label ?? workload, reason: why.reason, message: why.message, at: new Date().toISOString() });
    return new AiBlockedError(why.message, { workload, reason: why.reason });
  },

  /**
   * Before a chat or embeddings call (server/azure.js): which workload it is (`workload`, else the module in `stack`,
   * else the context's, else "other"), whether it may run (throws AiBlockedError, recorded), the model and the
   * parameters. Returns a plan: { workload, source, ctx, kind, policy, model, fallback, economy, params }.
   */
  prepare({ workload = null, stack = null, kind = "chat", maxTokens = 1000 } = {}) {
    const ctx = aiContext();
    const src = sourceOf(stack);
    const id = BY_ID.has(workload) ? workload : (src.workload ?? (BY_ID.has(ctx.workload) ? ctx.workload : "other"));
    const why = this.refusal(id);
    if (why) throw this.refuse(id, why, ctx, kind);
    const policy = this.policy(id);
    const source = id === "other" ? src.file : null;
    if (kind === "embeddings") {
      const e = this.catalog().find((m) => m.id === "embeddings");
      return { workload: id, source, ctx, kind, policy, model: e, fallback: null, economy: false, params: {} };
    }
    const b = this.budget();
    const economy = b.reached && b.atLimit === "economy" && !policy.essential && Boolean(b.economyModel);
    const model = (economy ? this.model(b.economyModel) : null) ?? this.model(policy.model) ?? this.model("default");
    const fallback = policy.fallback ? this.model(policy.fallback) : null;
    return { workload: id, source, ctx, kind, policy, model, fallback: fallback && fallback.id !== model.id ? fallback : null, economy, params: this.params(policy, model, maxTokens) };
  },

  /** The request's parameters for a model: the output limit, and the reasoning effort or temperature it takes. */
  params(policy, model, maxTokens) {
    const p = { max_completion_tokens: policy.maxOutputTokens > 0 ? policy.maxOutputTokens : maxTokens };
    if (policy.reasoningEffort && model.kind !== "standard") p.reasoning_effort = policy.reasoningEffort;
    if (policy.temperature !== "" && model.kind !== "reasoning") p.temperature = Number(policy.temperature);
    for (const name of unsupported.get(keyOf(model)) ?? []) delete p[name];
    return p;
  },

  /** Azure refused a parameter of a deployment's: it is left out of its requests from now on. */
  unsupported(model, param) {
    const key = keyOf(model);
    if (!unsupported.has(key)) unsupported.set(key, new Set());
    unsupported.get(key).add(param);
  },

  /** What a deployment's answer said of its rate limits. */
  observe(model, headers) {
    const get = (name) => {
      const v = headers?.get?.(name);
      return v == null || v === "" || !Number.isFinite(Number(v)) ? null : Number(v);
    };
    const tokens = get("x-ratelimit-remaining-tokens");
    const requests = get("x-ratelimit-remaining-requests");
    if (tokens == null && requests == null) return;
    headroom.set(keyOf(model), { tokens, requests, limitTokens: get("x-ratelimit-limit-tokens"), limitRequests: get("x-ratelimit-limit-requests"), at: new Date().toISOString() });
  },

  /** A Voice Live session may start for a workload: null, or the error to report (recorded). */
  checkVoice(workload) {
    const why = this.refusal(workload);
    return why ? this.refuse(workload, why, aiContext(), "voice") : null;
  },

  /** The Voice Live tuning (Admin › AI control center › Voice). */
  voice() {
    return values("ai.voice");
  },

  /** The controls and what the meter keeps. */
  controls() {
    return values("ai.controls");
  },

  /** What needs an administrator's look: models without a price, parameters a deployment refused, references to missing models. */
  notes() {
    const out = [];
    const catalog = this.catalog();
    const ids = new Set(catalog.map((m) => m.id));
    for (const m of catalog) {
      if (!m.enabled || !m.deployment) continue;
      if (!this.price(m.model) && !this.price(m.deployment)) out.push({ kind: "no-price", model: m.id, text: `“${m.label}” (${m.deployment}) has no price: its spend is not counted (Prices)` });
      for (const p of m.unsupported) out.push({ kind: "unsupported", model: m.id, param: p, text: `${m.deployment} does not take “${p}”: it is left out of its requests` });
    }
    for (const w of WORKLOADS) {
      const p = this.policy(w.id);
      for (const key of ["model", "fallback"]) if (p[key] && !ids.has(p[key])) out.push({ kind: "missing-model", workload: w.id, text: `“${w.label}” uses “${p[key]}”, which is not in Models: it uses the default text model` });
    }
    return out;
  },
};

// The meter keeps what the controls say; a budget threshold crossed is told once a month.
function configureMeter() {
  const c = values("ai.controls");
  aiUsage.configure({ recentMax: c.recentCalls ?? 1000, keepCalls: c.keepCalls !== false, perPerson: c.perPerson !== false });
}
configureMeter();
settings.on("change", ({ id }) => {
  if (id === "ai.controls") configureMeter();
  if (id === "ai.budget") checkThresholds();
});
let checking = false;
function checkThresholds() {
  if (checking) return;
  checking = true;
  try {
    const b = aiControl.budget();
    if (!(b.monthlyUsd > 0)) return;
    for (const t of b.thresholds) if (b.pct >= t && aiUsage.mark(`${b.month}:budget:${t}`)) events.emit("threshold", { threshold: t, pct: b.pct, spentUsd: b.spentUsd, monthlyUsd: b.monthlyUsd, forecastUsd: b.forecastUsd, month: b.month, atLimit: b.atLimit, at: new Date().toISOString() });
  } finally {
    checking = false;
  }
}
aiUsage.on("record", (e) => e.cost > 0 && checkThresholds());
