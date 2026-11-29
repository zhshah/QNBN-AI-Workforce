import { aiControl, WORKLOADS } from "./ai-control.js";
import { explainAi } from "./ai-azure.js";
import { aiUsage, dayOf, NUMBERS, tokensOf } from "./ai-usage.js";
import { chatOnModel } from "./azure.js";
import { config } from "./config.js";
import { settings } from "./settings.js";

/**
 * Admin › AI control center › Advisor: recommendations worked out from the AI meter's figures by fixed rules (no AI), and
 * the AI advisor's ideas from the same figures (the default text model as an Azure AI cost and governance advisor). Only
 * figures go to the model: tokens, cost, calls and how they ended by part of the app and by model, voice minutes, the
 * budget, the parts' policies, the models and the prices. Never a prompt, an answer or a person's name.
 */

const DAY_MS = 86_400_000;
const SEVERITY = { risk: 0, saving: 1, info: 2 };
const MEMO_MS = 30_000;
// When a rule speaks: enough calls to judge, and a share worth a look.
export const LIMITS = {
  truncated: { count: 5, share: 0.05 },
  throttled: { count: 10, share: 0.02 },
  errors: { count: 5, share: 0.1 },
  big: { share: 0.1, usd: 1 },
  cheaper: { share: 0.2, usd: 0.5 },
  reasoning: { share: 0.4, output: 20_000 },
  caching: { calls: 20, prompt: 2_000, share: 0.2 },
  voice: { sessions: 5, minutes: 6 },
  idle: { sessions: 5, share: 0.25 },
  forecastFromPct: 5,
};

const blank = () => Object.fromEntries(NUMBERS.map((k) => [k, 0]));
const plus = (into, b) => {
  for (const k of NUMBERS) into[k] = (into[k] ?? 0) + (Number(b?.[k]) || 0);
  return into;
};
const addDays = (ymd, n) => new Date(Date.parse(`${ymd}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);
const round = (value, digits = 2) => Math.round((Number(value) || 0) * 10 ** digits) / 10 ** digits;
const int = (n) => Math.round(Number(n) || 0).toLocaleString("en-US");
const usd = (v) => (v >= 100 ? `USD ${Math.round(v).toLocaleString("en-US")}` : v >= 0.01 || v <= 0 ? `USD ${Math.max(0, v).toFixed(2)}` : "less than USD 0.01");
const tok = (n) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e4 ? `${Math.round(n / 1e3)}K` : int(n));
const pct = (x) => `${x < 0.1 ? (x * 100).toFixed(1) : Math.round(x * 100)}%`;
const times = (n) => (n === 1 ? "once" : n === 2 ? "twice" : `${int(n)} times`);
const listOf = (names) => (names.length <= 1 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`);
const clip = (value, max) => String(value ?? "").replace(/[\u0000-\u001f\u007f]+/g, " ").trim().slice(0, max);

/** The price row for a model or deployment name (the longest name it starts with), as Prices matches it. */
function priceOf(prices, name) {
  const target = String(name ?? "").toLowerCase();
  if (!target) return null;
  let best = null;
  for (const p of prices ?? []) {
    const key = String(p?.model ?? "").toLowerCase();
    if (key && target.startsWith(key) && (!best || key.length > String(best.model).length)) best = p;
  }
  return best;
}
const nameOf = (m) => m?.model || m?.deployment || null;
const labelOf = (m) => (m.label && m.label !== nameOf(m) ? `${m.label} (${nameOf(m)})` : nameOf(m));
/** The text model a part uses now: its own in Models when it is on, else the default text model. */
function modelOf(f, w) {
  const text = (f.catalog ?? []).filter((m) => m.purpose === "text");
  return text.find((m) => m.id === (w.policy?.model || "default") && m.enabled) ?? text.find((m) => m.id === "default") ?? null;
}
/** What a part's tokens would cost at a price (USD). */
function costWith(p, b) {
  const cached = Math.min(b.cached ?? 0, b.input ?? 0);
  return (((b.input ?? 0) - cached) * (p.input ?? 0) + cached * (p.cachedInput || p.input || 0) + (b.output ?? 0) * (p.output ?? 0)) / 1e6;
}
const textParts = (f) => (f.workloads ?? []).filter((w) => w.kind === "text");
const usageOf = (f, id) => f.last30?.workload?.[id] ?? null;

// ---------- the figures ----------

/**
 * Everything the rules and the AI advisor read: the last 30 days and this month by part of the app and by model (never
 * by person), today's refusals, the budget, the parts' policies, the models, the prices, the notes and the Voice tuning.
 */
export function advisorFigures(now = Date.now()) {
  const today = dayOf(now);
  const month = today.slice(0, 7);
  const days = aiUsage.days(addDays(today, -29), today);
  const last30 = { totals: blank(), workload: {}, model: {} };
  for (const d of days) {
    plus(last30.totals, d.totals);
    for (const key of ["workload", "model"]) for (const [id, b] of Object.entries(d[key] ?? {})) plus((last30[key][id] ??= blank()), b);
  }
  const m = aiUsage.month(month);
  let prices = [];
  try {
    prices = settings.get("ai.prices").prices;
  } catch {
    prices = [];
  }
  return {
    today,
    month,
    last30,
    thisMonth: { totals: plus(blank(), m.totals), workload: m.workload ?? {}, model: m.model ?? {} },
    todayByWorkload: days.find((d) => d.day === today)?.workload ?? {},
    budget: aiControl.budget(now),
    workloads: WORKLOADS.map((w) => ({ id: w.id, label: w.label, group: w.group, kind: w.kind, essential: w.essential, policy: aiControl.policy(w.id) })),
    catalog: aiControl.catalog(),
    prices,
    notes: aiControl.notes(),
    blockedNow: aiControl.blockedNow(),
    voice: aiControl.voice(),
    controls: aiControl.controls(),
  };
}

// ---------- the rules: figures in, recommendations out ----------

const REFUSED = {
  off: () => "It is switched off in Workloads: people who use it are told AI is off for it.",
  paused: () => "AI is paused for every part that isn't essential (Governance).",
  budget: () => "This month's AI budget is spent and the parts that aren't essential wait (Budget).",
  "daily-cap": (w) => `It used its daily token cap (${int(w.policy?.dailyTokens)} tokens): it carries on tomorrow, or raise its cap in Workloads.`,
  "daily-total": () => "The daily token cap for every part together is reached: the parts that aren't essential carry on tomorrow (Budget).",
};
const REFUSED_TAB = { off: "workloads", paused: "governance", budget: "budget", "daily-cap": "workloads", "daily-total": "budget" };
const AT_LIMIT = {
  alert: "Everything carries on: the people in Monitoring & alerts are told.",
  economy: "The parts that aren't essential use the economy model until next month.",
  pause: "The parts that aren't essential wait until next month or a larger budget.",
};

/** Each rule: (figures) → [{ id, severity: risk|saving|info, title, detail, savingUsdMonth?, tab?, workload? }]. */
export const RULES = {
  /** Answers that ran into the output limit (finish "length"): a higher limit. */
  truncated(f) {
    const out = [];
    for (const w of textParts(f)) {
      const b = usageOf(f, w.id);
      const answers = b ? b.ok || b.calls : 0;
      if (!b || b.truncated < LIMITS.truncated.count || !answers || b.truncated / answers < LIMITS.truncated.share) continue;
      const limit = w.policy?.maxOutputTokens > 0 ? `${int(w.policy.maxOutputTokens)} tokens` : "what each feature asks for";
      const reasons = modelOf(f, w)?.kind === "reasoning" ? " Its model's reasoning counts towards the limit too." : "";
      out.push({ id: `truncated:${w.id}`, severity: "risk", tab: "workloads", workload: w.id, title: `“${w.label}” answers are cut short`, detail: `${int(b.truncated)} of its ${int(answers)} answers in the last 30 days stopped at the output limit (${pct(b.truncated / answers)}). Raise its output token limit in Workloads (now ${limit}).${reasons}` });
    }
    return out;
  },

  /** A model Azure often answers HTTP 429 for: more tokens a minute, or a fallback model. */
  throttled(f) {
    const out = [];
    const bare = textParts(f)
      .filter((w) => (usageOf(f, w.id)?.throttled ?? 0) > 0 && !w.policy?.fallback)
      .sort((a, b) => usageOf(f, b.id).throttled - usageOf(f, a.id).throttled)
      .slice(0, 3)
      .map((w) => `“${w.label}”`);
    for (const [model, b] of Object.entries(f.last30?.model ?? {})) {
      if (model === "others" || b.throttled < LIMITS.throttled.count || b.throttled / Math.max(1, b.calls) < LIMITS.throttled.share) continue;
      const none = bare.length ? ` (${listOf(bare)} ${bare.length === 1 ? "has" : "have"} none)` : "";
      out.push({ id: `throttled:${model}`, severity: "risk", tab: "models", title: `${model} is often at its rate limit`, detail: `Azure answered HTTP 429 (too many tokens a minute) ${times(b.throttled)} across its ${int(b.calls)} calls in the last 30 days. Raise the deployment's tokens per minute in the Foundry portal, or give its busiest parts a fallback model in Workloads${none}.` });
    }
    return out;
  },

  /** A part whose calls often fail. */
  errors(f) {
    const out = [];
    for (const w of f.workloads ?? []) {
      const b = usageOf(f, w.id);
      const sent = b ? b.calls - b.blocked : 0;
      if (!b || b.errors < LIMITS.errors.count || !sent || b.errors / sent < LIMITS.errors.share) continue;
      out.push({ id: `errors:${w.id}`, severity: "risk", tab: "calls", workload: w.id, title: `“${w.label}” fails often`, detail: `${pct(b.errors / sent)} of its calls failed in the last 30 days (${int(b.errors)} of ${int(sent)}). The latest errors are in Calls; a fallback model in Workloads keeps it working when its own model fails.` });
    }
    return out;
  },

  /** A large part on a model with a cheaper one in Models: what the same tokens would cost there. */
  cheaperModel(f) {
    const out = [];
    const total = f.last30?.totals?.cost ?? 0;
    for (const w of textParts(f)) {
      const b = usageOf(f, w.id);
      if (!b || b.cost < LIMITS.big.usd || (total > 0 && b.cost / total < LIMITS.big.share)) continue;
      const current = modelOf(f, w);
      if (!current || !priceOf(f.prices, nameOf(current))) continue;
      let best = null;
      for (const m of f.catalog ?? []) {
        if (m.purpose !== "text" || !m.enabled || !m.deployment || m.id === current.id) continue;
        const p = priceOf(f.prices, nameOf(m));
        if (!p) continue;
        const cost = costWith(p, b);
        if (!best || cost < best.cost) best = { m, cost };
      }
      const saving = best ? b.cost - best.cost : 0;
      if (!best || saving < LIMITS.cheaper.usd || saving / b.cost < LIMITS.cheaper.share) continue;
      out.push({ id: `cheaper:${w.id}`, severity: "saving", tab: "workloads", workload: w.id, savingUsdMonth: round(saving), title: `“${w.label}” could cost less on ${best.m.label || nameOf(best.m)}`, detail: `It cost ${usd(b.cost)} in the last 30 days on ${labelOf(current)}. The same tokens on ${labelOf(best.m)} would cost about ${usd(best.cost)}: about ${usd(saving)} a month less, if its answers are good enough for this part (try it in the Playground first).` });
    }
    return out;
  },

  /** A reasoning model's thinking is most of a part's output: a lower reasoning effort (an estimate: about half of it). */
  reasoning(f) {
    const out = [];
    for (const w of textParts(f)) {
      const current = modelOf(f, w);
      const effort = w.policy?.reasoningEffort ?? "";
      const b = usageOf(f, w.id);
      if (current?.kind !== "reasoning" || effort === "minimal" || effort === "low" || !b) continue;
      if (b.output < LIMITS.reasoning.output || b.reasoning / b.output < LIMITS.reasoning.share) continue;
      const p = priceOf(f.prices, nameOf(current));
      const saving = p ? (b.reasoning * 0.5 * (p.output ?? 0)) / 1e6 : null;
      out.push({ id: `reasoning:${w.id}`, severity: "saving", tab: "workloads", workload: w.id, ...(saving != null ? { savingUsdMonth: round(saving) } : {}), title: `“${w.label}” spends most of its output reasoning`, detail: `Reasoning was ${pct(b.reasoning / b.output)} of its output in the last 30 days (${tok(b.reasoning)} of ${tok(b.output)} tokens). A lower reasoning effort in Workloads (now ${effort || "the model's default"}) would roughly halve that${saving != null ? `: an estimated ${usd(saving)} a month` : ""}, if its answers stay good.` });
    }
    return out;
  },

  /** Large prompts that rarely come from Azure's prompt cache: one recommendation, naming the parts (the largest first). */
  caching(f) {
    const parts = [];
    for (const w of textParts(f)) {
      const b = usageOf(f, w.id);
      const prompts = b ? b.ok || b.calls : 0;
      if (!b || prompts < LIMITS.caching.calls || b.input / prompts < LIMITS.caching.prompt) continue;
      const share = b.input ? b.cached / b.input : 0;
      if (share < LIMITS.caching.share) parts.push({ w, b, prompts, share });
    }
    if (!parts.length) return [];
    parts.sort((x, y) => y.b.input - x.b.input);
    const [top] = parts;
    const p = priceOf(f.prices, nameOf(modelOf(f, top.w)));
    const cheaper = p?.cachedInput > 0 && p.input > p.cachedInput ? `about ${Math.round(p.input / p.cachedInput)} times less` : "far less";
    const how = `Azure keeps the unchanging start of a prompt (1,024 tokens or more) and bills it at ${cheaper}: stable instructions first, details that change last.`;
    if (parts.length === 1) return [{ id: `caching:${top.w.id}`, severity: "info", tab: "usage", workload: top.w.id, title: `“${top.w.label}” sends large prompts that are rarely cached`, detail: `Its prompts averaged ${tok(top.b.input / top.prompts)} tokens in the last 30 days and ${pct(top.share)} of them came from Azure's cache. ${how}` }];
    const named = parts.slice(0, 4).map((x) => `“${x.w.label}” (${tok(x.b.input / x.prompts)} tokens a prompt, ${pct(x.share)} cached)`);
    const more = parts.length > 4 ? `${named.join(", ")} and ${parts.length - 4} more` : listOf(named);
    return [{ id: "caching", severity: "info", tab: "usage", workload: top.w.id, title: `${parts.length} parts send large prompts that are rarely cached`, detail: `In the last 30 days: ${more}. ${how}` }];
  },

  /** Models whose spend is not counted: no price. */
  noPrice(f) {
    const names = new Set();
    for (const n of f.notes ?? []) {
      if (n.kind !== "no-price") continue;
      const m = (f.catalog ?? []).find((x) => x.id === n.model);
      if (m && nameOf(m)) names.add(nameOf(m));
    }
    for (const [model, b] of Object.entries(f.last30?.model ?? {})) if (model !== "others" && tokensOf(b) > 0 && !priceOf(f.prices, model)) names.add(model);
    if (!names.size) return [];
    const list = [...names].sort();
    const one = list.length === 1;
    return [{ id: "no-price", severity: "info", tab: "prices", title: one ? `${list[0]} has no price` : `${list.length} models have no price`, detail: `${listOf(list)} ${one ? "has" : "have"} no price, so ${one ? "its" : "their"} spend is not counted. Add ${one ? "it" : "them"} in Prices (Azure's list price can be looked up there).` }];
  },

  /** No budget, a budget spent, or a month heading over it. */
  budget(f) {
    const b = f.budget;
    if (!b) return [];
    if (!(b.monthlyUsd > 0)) return [{ id: "no-budget", severity: "info", tab: "budget", title: "No monthly AI budget", detail: `This month so far: ${usd(b.spentUsd ?? 0)}, heading for ${usd(b.forecastUsd ?? 0)}. Set a budget in Budget to be told as it is used and to decide what happens when it is spent.` }];
    if (b.reached) return [{ id: "budget-reached", severity: "risk", tab: "budget", title: "This month's AI budget is spent", detail: `${usd(b.spentUsd)} of the ${usd(b.monthlyUsd)} budget. ${AT_LIMIT[b.atLimit] ?? AT_LIMIT.alert}` }];
    if (b.forecastUsd > b.monthlyUsd && (b.pct ?? 0) >= LIMITS.forecastFromPct) return [{ id: "budget-forecast", severity: "risk", tab: "budget", title: "AI spend is heading over the budget", detail: `This month is heading for ${usd(b.forecastUsd)} against a budget of ${usd(b.monthlyUsd)} (${usd(b.spentUsd)} so far). Raise the budget, give the biggest parts a cheaper model, or set daily token caps in Workloads.` }];
    return [];
  },

  /** Parts refused today: switched off, paused, a daily cap or the budget. */
  refusedToday(f) {
    const now = new Map((f.blockedNow ?? []).map((x) => [x.workload, x]));
    return (f.workloads ?? [])
      .map((w) => ({ w, n: f.todayByWorkload?.[w.id]?.blocked ?? 0 }))
      .filter((x) => x.n > 0)
      .sort((a, b) => b.n - a.n)
      .slice(0, 5)
      .map(({ w, n }) => {
        const reason = now.get(w.id)?.reason;
        return { id: `refused:${w.id}`, severity: "info", tab: REFUSED_TAB[reason] ?? "workloads", workload: w.id, title: `“${w.label}” was refused ${times(n)} today`, detail: REFUSED[reason]?.(w) ?? "It may use AI again now." };
      });
  },

  /** Long voice conversations, and the avatar waiting long in silence before it closes. */
  voice(f) {
    const out = [];
    const v = f.voice ?? {};
    const part = (id) => (f.workloads ?? []).find((w) => w.id === id);
    // A session counts once, when it ends (well or not); a refusal is not one.
    const sessionsOf = (b) => (b ? (b.ok ?? 0) + (b.errors ?? 0) : 0);
    for (const id of ["voice-calls", "voice-agent-calls"]) {
      const w = part(id);
      const b = usageOf(f, id);
      const sessions = sessionsOf(b);
      if (!w || sessions < LIMITS.voice.sessions || b.minutes / sessions < LIMITS.voice.minutes) continue;
      const agentLimit = id === "voice-agent-calls" ? ` or a shorter longest agent call (now ${round((v.agentCallSeconds ?? 300) / 60, 1)} minutes)` : "";
      out.push({ id: `voice-long:${id}`, severity: "info", tab: "voice", workload: id, title: `${w.label}: ${(b.minutes / sessions).toFixed(1)} minutes on average`, detail: `${int(sessions)} conversations in the last 30 days took ${int(b.minutes)} minutes (${usd(b.cost)}). Shorter replies (Voice: the longest reply, now ${int(v.maxReplyTokens ?? 600)} tokens)${agentLimit} cut the minutes.` });
    }
    const w = part("voice-avatar");
    const b = usageOf(f, "voice-avatar");
    const sessions = sessionsOf(b);
    const wait = Number(v.avatarIdleSeconds ?? 120);
    if (w && sessions >= LIMITS.idle.sessions && b.minutes > 0 && wait > 60) {
      const idle = Math.min(b.minutes, (sessions * wait) / 60);
      if (idle / b.minutes >= LIMITS.idle.share) out.push({ id: "voice-avatar-idle", severity: "info", tab: "voice", workload: "voice-avatar", title: `${w.label}: long waits in silence before it closes`, detail: `It closes after ${int(wait)} seconds of silence: across its ${int(sessions)} sessions in the last 30 days that is up to ${int(idle)} of its ${int(b.minutes)} minutes (${pct(idle / b.minutes)}). A shorter wait in Voice ends forgotten sessions sooner.` });
    }
    return out;
  },
};

/** Every rule's recommendations, the risks first, then the savings (the largest first), then the rest. */
export function recommend(f) {
  const list = [];
  for (const [name, rule] of Object.entries(RULES)) {
    try {
      list.push(...(rule(f) ?? []));
    } catch (error) {
      console.warn(`[ai] the advisor's rule “${name}” failed:`, error.message);
    }
  }
  return list.sort((a, b) => SEVERITY[a.severity] - SEVERITY[b.severity] || (b.savingUsdMonth ?? 0) - (a.savingUsdMonth ?? 0) || a.title.localeCompare(b.title));
}

let memo = { at: 0, list: null };
settings.on("change", ({ id }) => {
  if (String(id).startsWith("ai.")) memo = { at: 0, list: null };
});

/** The recommendations now (kept half a minute: the overview counts them on every refresh; `fresh` works them out again). */
export function recommendations({ fresh = false } = {}) {
  if (fresh || !memo.list || Date.now() - memo.at > MEMO_MS) memo = { at: Date.now(), list: recommend(advisorFigures()) };
  return memo.list;
}

// ---------- the AI advisor ----------

const compact = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== 0 && v !== null && v !== undefined && v !== "" && !(Array.isArray(v) && !v.length)));
/** A bucket's figures for the AI advisor; a voice session's time is its conversation's, so it reads as one. */
const figuresOf = (b, { time = true } = {}) => {
  const voice = b.minutes > 0;
  const avg = time && b.timed ? b.ms / b.timed : null;
  return compact({ calls: b.calls, sessions: voice ? (b.ok ?? 0) + (b.errors ?? 0) : null, costUsd: round(b.cost, 4), input: b.input, cachedInput: b.cached, output: b.output, reasoning: b.reasoning, audioIn: b.audioIn, audioOut: b.audioOut, voiceMinutes: round(b.minutes, 1), errors: b.errors, throttled: b.throttled, cutShort: b.truncated, refused: b.blocked, filtered: b.filtered, avgMs: avg != null && !voice ? Math.round(avg) : null, avgConversationSeconds: avg != null && voice ? Math.round(avg / 1000) : null });
};
const used = (map) => Object.entries(map ?? {}).filter(([, b]) => b.calls > 0 || b.cost > 0).sort((a, b) => b[1].cost - a[1].cost);

/**
 * The figures the AI advisor reads, compact: this month and the last 30 days by part of the app and by model, the budget,
 * the parts' policies, the models, the prices, the Voice tuning and the rules' findings. No person, no agent, no prompt.
 */
export function promptFigures(f, findings = recommend(f)) {
  const label = (id) => (f.workloads ?? []).find((w) => w.id === id)?.label ?? id;
  const period = (p) => ({ totals: figuresOf(p.totals ?? blank(), { time: false }), byPart: used(p.workload).map(([id, b]) => ({ part: label(id), ...figuresOf(b) })), byModel: used(p.model).map(([model, b]) => ({ model, ...figuresOf(b) })) });
  const active = new Set([...Object.keys(f.last30?.workload ?? {}), ...Object.keys(f.thisMonth?.workload ?? {})]);
  const b = f.budget ?? {};
  const v = f.voice ?? {};
  return {
    platform: config.hotel?.product ?? null,
    today: f.today,
    thisMonth: { month: f.month, ...period(f.thisMonth ?? {}) },
    last30Days: period(f.last30 ?? {}),
    budget: compact({ monthlyUsd: b.monthlyUsd, spentUsd: round(b.spentUsd, 4), forecastUsd: round(b.forecastUsd, 4), pctSpent: b.pct == null ? null : round(b.pct, 1), state: b.state, whenSpent: b.atLimit, alertAtPct: b.thresholds, economyModel: b.economyModel, dailyCapAllParts: b.dailyTokens, usedToday: b.usedToday }),
    policies: (f.workloads ?? [])
      .filter((w) => active.has(w.id) || w.policy?.enabled === false || w.policy?.model || w.policy?.dailyTokens || w.policy?.maxOutputTokens)
      .map((w) => compact({ part: w.label, kind: w.kind, essential: Boolean(w.policy?.essential), aiOn: w.policy?.enabled !== false, model: w.policy?.model || "default", fallbackModel: w.policy?.fallback, outputTokenLimit: w.policy?.maxOutputTokens, reasoningEffort: w.policy?.reasoningEffort || "the model's default", temperature: w.policy?.temperature, dailyTokenCap: w.policy?.dailyTokens })),
    models: (f.catalog ?? []).map((m) => compact({ id: m.id, name: m.label, deployment: m.deployment, model: m.model, kind: m.kind, purpose: m.purpose, on: Boolean(m.enabled) })),
    pricesUsdPerMillion: (f.prices ?? []).map((p) => compact({ model: p.model, input: p.input, cachedInput: p.cachedInput, output: p.output, audioInput: p.audioInput, audioOutput: p.audioOutput })),
    voiceTuning: compact({ longestReplyTokens: v.maxReplyTokens, temperature: v.temperature, endOfTurn: v.turnDetection, longestAgentCallSeconds: v.agentCallSeconds, longestThreeWayCallSeconds: v.conferenceSeconds, avatarClosesAfterSilenceSeconds: v.avatarIdleSeconds }),
    pausedExceptEssential: Boolean(f.controls?.pauseAll),
    refusedNow: (f.blockedNow ?? []).map((x) => ({ part: x.label, reason: x.reason })),
    findings: findings.map((r) => r.title),
  };
}

function systemPrompt() {
  const product = config.hotel?.product || "the AI workforce platform";
  return [
    `You are an Azure AI cost and governance advisor for ${product}, a platform whose AI agents use Azure OpenAI models and Azure AI Voice Live.`,
    "A Global Administrator manages its AI in Admin › AI control center: Workloads (each part's model, fallback model, output token limit, reasoning effort, temperature, daily token cap and whether it is essential), Models, Budget (the monthly budget, its alerts, what happens when it is spent, the economy model and a daily cap for every part together), Prices, Voice (Voice Live tuning) and Governance (pausing AI, what the meter keeps).",
    "Give at most 8 numbered ideas, the most valuable first. Each idea is one or two sentences: the change to make and where, and its expected effect worked out only from the figures given (US dollars a month, tokens, calls or a share).",
    "Use only the figures given: never invent figures, models or prices. When the figures are too few to judge, say so.",
    "Be concise. Plain text: no tables, no headings, no links. British English.",
  ].join("\n");
}

/**
 * The AI advisor's ideas from the usage figures (Admin › AI control center › Advisor), metered as the AI advisor:
 * { text, input, output, cost }. Refused (403) while Governance does not let it read the figures.
 */
export async function brainstorm({ question = "" } = {}, now = Date.now()) {
  if (aiControl.controls().advisor === false) throw Object.assign(new Error("The AI advisor may not read the usage figures: a Global Administrator allows it in Admin › AI control center › Governance"), { status: 403 });
  const asked = clip(question, 500);
  const f = advisorFigures(now);
  const messages = [
    { role: "system", content: systemPrompt() },
    { role: "user", content: `${asked ? `The administrator asks: ${asked}` : "How can we spend less on AI and use it better?"}\n\nThe figures (JSON; amounts in US dollars):\n${JSON.stringify(promptFigures(f))}` },
  ];
  const seen = [];
  const listen = (e) => e.workload === "advisor" && seen.push(e);
  aiUsage.on("record", listen);
  // Its own part's model and settings (Workloads › AI advisor); a reasoning model thinks briefly unless told otherwise,
  // or it can spend every output token thinking and write nothing down.
  const policy = aiControl.policy("advisor");
  const maxTokens = policy.maxOutputTokens || 8_000;
  const target = policy.model && aiControl.model(policy.model) ? policy.model : "default";
  let text;
  try {
    text = (await chatOnModel(target, messages, { workload: "advisor", maxTokens, timeoutMs: 90_000, reasoningEffort: policy.reasoningEffort || "low", temperature: policy.temperature })).text;
  } catch (error) {
    throw error.status ? error : Object.assign(new Error(`The AI advisor could not answer: ${explainAi(error, { timeoutMs: 90_000 })}`), { status: 502 });
  } finally {
    aiUsage.off("record", listen);
  }
  if (!String(text ?? "").trim()) throw Object.assign(new Error(`The AI advisor came back without an answer (it used its ${maxTokens.toLocaleString("en-US")} output tokens thinking): ask a narrower question, or give it a larger output limit in Workloads › AI advisor`), { status: 502 });
  const call = seen.findLast((e) => e.status === "ok");
  if (call) return { text, input: call.input, output: call.output, cost: call.cost };
  // The meter told nothing (it should): an estimate, about four characters a token.
  const input = Math.ceil(JSON.stringify(messages).length / 4);
  const output = Math.ceil(String(text).length / 4);
  const model = aiControl.model("default");
  return { text, input, output, cost: aiControl.costOf({ model: model?.model ?? model?.deployment, deployment: model?.deployment, input, output }).cost };
}
