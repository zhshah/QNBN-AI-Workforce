import { addRules } from "../access.js";
import { brainstorm, recommendations } from "../ai-advisor.js";
import { azureCost, defaultRegion, discoverModels, explainAi, lookupPrices, REGION, testModel, testVoice } from "../ai-azure.js";
import { aiControl, CHANNELS, WORKLOAD_GROUPS, WORKLOADS } from "../ai-control.js";
import { aiUsage, dayOf, NUMBERS, tokensOf } from "../ai-usage.js";
import { chatOnModel } from "../azure.js";
import { config } from "../config.js";
import { valueModel } from "../mission-value.js";
import { AGENTS } from "../personas.js";
import { settings } from "../settings.js";
import { telemetry } from "../telemetry.js";

/**
 * Admin › AI control center over HTTP, the Global Administrator's alone (reads and writes): the overview, usage by part of
 * the app, model, agent, person, channel, day or hour over a period (and as a CSV file), the latest calls, the parts of the
 * app and the models with their state and what Azure has, a model's and Voice Live's test, Azure's list prices, what Azure
 * billed, the playground and the advisor. The settings themselves are saved with the settings API (Admin › settings).
 * Every console hears "ai.updated", at most every 5 seconds, while the meter counts calls.
 */

addRules({
  changing: [["POST", /^\/api\/ai\//, "*", "AI control center (Global Administrators only)"]],
  reads: [[/^\/api\/ai(\/|$)/, "*", "AI control center: AI usage, cost and settings (Global Administrators only)"]],
});

const DAY_MS = 86_400_000;
// The meter keeps each day in detail this long (server/ai-usage.js), and months by part and model.
const KEPT_DAYS = 62;
const BROADCAST_MS = 5_000;
const PLAYGROUND_TIMEOUT_MS = 90_000;
export const PERIODS = { today: "Today", "7d": "Last 7 days", "30d": "Last 30 days", month: "This month", "last-month": "Last month", "90d": "Last 90 days", "12m": "Last 12 months" };
export const BY = ["workload", "model", "agent", "user", "via", "day", "hour"];
const STATUSES = new Set(["ok", "error", "throttled", "filtered", "blocked", "timeout"]);
const EFFORTS = new Set(["", "minimal", "low", "medium", "high"]);
const QUERY = /^[A-Za-z0-9][A-Za-z0-9 ._-]{1,63}$/;
const DIMENSION = { agent: "agent", user: "person", via: "channel" };
const LABEL_OF = new Map(WORKLOADS.map((w) => [w.id, w.label]));
const GROUP_OF = new Map(WORKLOADS.map((w) => [w.id, w.group]));
const KIND_OF = new Map(WORKLOADS.map((w) => [w.id, w.kind]));
const GROUP_LABEL = new Map(WORKLOAD_GROUPS.map((g) => [g.id, g.label]));
const VOICE = WORKLOADS.filter((w) => w.kind === "voice").map((w) => w.id);
// A voice session's call is the whole conversation: these figures of it are in its detail's totals.
const SESSION_FIGURES = ["input", "cached", "output", "audioIn", "audioOut", "minutes", "cost"];

const bad = (message, status = 400) => Object.assign(new Error(message), { status });
const clip = (value, max) => String(value ?? "").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]+/g, " ").trim().slice(0, max);
const round = (value, digits = 6) => Math.round((Number(value) || 0) * 10 ** digits) / 10 ** digits;
const blank = () => Object.fromEntries(NUMBERS.map((k) => [k, 0]));
const plus = (into, b) => {
  for (const k of NUMBERS) into[k] = round((into[k] ?? 0) + (Number(b?.[k]) || 0));
  return into;
};
const minus = (a, b) => Object.fromEntries(NUMBERS.map((k) => [k, Math.max(0, round((a?.[k] ?? 0) - (b?.[k] ?? 0)))]));
const something = (b) => NUMBERS.some((k) => b[k] > 0);
const addDays = (ymd, n) => new Date(Date.parse(`${ymd}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);
const addMonths = (ym, n) => {
  const [y, m] = ym.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1 + n, 1)).toISOString().slice(0, 7);
};
const avgMs = (b) => (b?.timed ? Math.round(b.ms / b.timed) : null);
/** How long an AI call took on average (ms), by part of the app: a voice session's time is its conversation's, left out. */
function latencyOf(byWorkload) {
  let ms = 0;
  let timed = 0;
  for (const [id, b] of Object.entries(byWorkload ?? {})) {
    if (VOICE.includes(id)) continue;
    ms += Number(b?.ms) || 0;
    timed += Number(b?.timed) || 0;
  }
  return timed ? Math.round(ms / timed) : null;
}
const dayLabel = (day) => new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(`${day}T00:00:00Z`));
const monthLabel = (ym) => new Intl.DateTimeFormat("en-GB", { month: "short", year: "numeric", timeZone: "UTC" }).format(new Date(`${ym}-01T00:00:00Z`));
const capital = (text) => String(text).charAt(0).toUpperCase() + String(text).slice(1);
const percentile = (sorted, q) => (sorted.length ? sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(q * sorted.length) - 1))] : null);
function param(req, name, max = 80) {
  const value = req.query?.[name];
  const text = Array.isArray(value) ? value[0] : value;
  return typeof text === "string" ? text.trim().slice(0, max) : "";
}

/** Amounts are sent in US dollars; the console shows them in the currency chosen in Budget. */
export function currency() {
  let code = "QAR";
  let qarPerUsd = 3.64;
  try {
    code = settings.get("ai.budget").currency === "USD" ? "USD" : "QAR";
  } catch {
    code = "QAR";
  }
  try {
    qarPerUsd = Number(valueModel().qarPerUsd) || 3.64;
  } catch {
    qarPerUsd = 3.64;
  }
  return { code, qarPerUsd };
}

/** The start of the organisation's day (its time zone) that a moment falls in, as a time. */
function startOfDay(now = Date.now()) {
  const zone = config.hotel?.timeZone || "Asia/Qatar";
  const midnight = Date.parse(`${dayOf(now)}T00:00:00Z`);
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: zone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" }).formatToParts(new Date(midnight)).map((p) => [p.type, p.value]));
  const offset = Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day), Number(parts.hour), Number(parts.minute), Number(parts.second)) - midnight;
  return midnight - offset;
}

/** What the overview reads beside the meter (the tests replace them). */
export const sources = {
  /** Monitoring & alerts' latest state of its AI checks: read, not checked again. */
  async health() {
    const { systemHealth } = await import("../system-health.js");
    return systemHealth.groupChecks("ai");
  },
  /** Voice Live sessions open now. */
  voiceOpen: () => telemetry.snapshot().services?.voicelive?.open ?? 0,
  /** What the missions the AI workforce completed in a month are worth (QAR), by the rules of Admin › AI value & ROI. */
  async missionValue(month) {
    const [{ workflows }, { missionValue }] = await Promise.all([import("../workflows.js"), import("../mission-value.js")]);
    let qar = 0;
    let missions = 0;
    for (const w of workflows.list()) {
      if (w.status !== "completed" || !w.updatedAt || dayOf(Date.parse(w.updatedAt)).slice(0, 7) !== month) continue;
      missions++;
      for (const item of missionValue(w)) if (item.category !== "aicost") qar += Number(item.amount) || 0;
    }
    return { qar: Math.round(qar), missions };
  },
};

/** This month's value of the AI workforce's work against its AI spend (QAR); null when it can't be worked out. */
async function valueOf(month, aiCostUsd, cur) {
  try {
    const v = await sources.missionValue(month);
    if (!v || !Number.isFinite(v.qar)) return null;
    const aiCostQar = round(aiCostUsd * cur.qarPerUsd, 2);
    return { monthQar: v.qar, aiCostQar, multiple: aiCostQar > 0 ? round(v.qar / aiCostQar, 1) : null, missions: v.missions ?? null, basis: "The missions the AI workforce completed this month, valued by the rules of Admin › AI value & ROI" };
  } catch (error) {
    console.warn("[ai] this month's value could not be worked out:", error.message);
    return null;
  }
}

// ---------- the overview ----------

/** Spend, budget, health, models, voice, controls and what needs a look, at a glance. */
export async function overview(now = Date.now()) {
  const cur = currency();
  const today = dayOf(now);
  const month = today.slice(0, 7);
  const t = aiUsage.day(today);
  const times = aiUsage
    .recent({ limit: 5_000, since: new Date(startOfDay(now)).toISOString() })
    .filter((c) => c.ms != null && c.kind !== "voice")
    .map((c) => c.ms)
    .sort((a, b) => a - b);
  const m = aiUsage.month(month);
  const week = new Map(aiUsage.days(addDays(today, -6), today).map((d) => [d.day, d]));
  // A voice session counts once, when it ends (well or not); a refusal is not a session.
  const voice = VOICE.reduce((sum, id) => plus(sum, aiUsage.day(today, id)), blank());
  const [health, value] = await Promise.all([sources.health().catch(() => []), valueOf(month, m.totals.cost ?? 0, cur)]);
  let open = 0;
  try {
    open = Number(sources.voiceOpen()) || 0;
  } catch {
    open = 0;
  }
  const controls = aiControl.controls();
  return {
    at: new Date(now).toISOString(),
    currency: cur,
    budget: aiControl.budget(now),
    today: { calls: t.calls, tokens: tokensOf(t), input: t.input, cached: t.cached, output: t.output, reasoning: t.reasoning, audioIn: t.audioIn, audioOut: t.audioOut, minutes: round(t.minutes, 3), cost: round(t.cost), errors: t.errors, throttled: t.throttled, blocked: t.blocked, truncated: t.truncated, filtered: t.filtered, avgMs: latencyOf(week.get(today)?.workload), p50: percentile(times, 0.5), p95: percentile(times, 0.95) },
    month: { calls: m.totals.calls ?? 0, tokens: tokensOf(m.totals), cost: round(m.totals.cost) },
    last7: Array.from({ length: 7 }, (_, i) => {
      const day = addDays(today, i - 6);
      const d = week.get(day)?.totals;
      return { day, cost: round(d?.cost ?? 0), tokens: tokensOf(d), calls: d?.calls ?? 0 };
    }),
    top: Object.entries(m.workload ?? {})
      .map(([id, b]) => ({ workload: id, label: LABEL_OF.get(id) ?? id, group: GROUP_OF.get(id) ?? "platform", cost: round(b.cost), tokens: tokensOf(b), calls: b.calls, share: m.totals.cost > 0 ? round(b.cost / m.totals.cost, 4) : 0 }))
      .sort((a, b) => b.cost - a.cost || b.calls - a.calls)
      .slice(0, 6),
    health: (Array.isArray(health) ? health : []).map((c) => ({ id: c.id, label: c.label, state: c.state, detail: c.detail, latencyMs: c.latencyMs ?? null, since: c.since ?? null })),
    models: aiControl.catalog(),
    voice: { sessionsToday: voice.ok + voice.errors, minutesToday: round(voice.minutes, 1), costToday: round(voice.cost), open },
    controls: { pauseAll: Boolean(controls.pauseAll), pauseNote: controls.pauseNote ?? "" },
    blocked: aiControl.blockedNow(),
    notes: aiControl.notes(),
    recommendations: recommendations().length,
    value,
  };
}

// ---------- usage over a period ----------

/** A period in the organisation's days (both ends included): { id, label, from, to }. */
export function periodOf(id, now = Date.now()) {
  if (!Object.hasOwn(PERIODS, id)) throw bad(`Choose a period: ${Object.keys(PERIODS).join(", ")}`);
  const today = dayOf(now);
  const month = today.slice(0, 7);
  const from = { today, "7d": addDays(today, -6), "30d": addDays(today, -29), month: `${month}-01`, "last-month": `${addMonths(month, -1)}-01`, "90d": addDays(today, -89), "12m": `${addMonths(month, -11)}-01` }[id];
  return { id, label: PERIODS[id], from, to: id === "last-month" ? addDays(`${month}-01`, -1) : today };
}

function dayKeys(from, to) {
  const keys = [];
  for (let day = from; day <= to && keys.length < 400; day = addDays(day, 1)) keys.push(day);
  return keys;
}

function monthKeys(from, to) {
  const keys = [];
  for (let month = from.slice(0, 7); month <= to.slice(0, 7) && keys.length < 30; month = addMonths(month, 1)) keys.push(month);
  return keys;
}

function labelFor(by, key) {
  if (by === "workload") return LABEL_OF.get(key) ?? key;
  if (by === "agent") return key === "others" ? "Other agents" : (AGENTS[key]?.name ?? key);
  if (by === "user") return key === "others" ? "Other people" : key;
  if (by === "via") return key === "others" ? "Other channels" : (CHANNELS[key] ?? capital(key));
  return key;
}

/** The row for calls that name no agent, person or channel. */
function nobody(by) {
  if (by === "agent") return "No agent (people's own requests and the platform)";
  if (by === "via") return "Not recorded";
  return aiControl.controls().perPerson === false ? "Not counted per person (Governance)" : "Nobody signed in (the agents and the platform)";
}

function rowOf(key, label, bucket, extra = {}, latency = undefined) {
  const b = plus(blank(), bucket);
  return { key, label, ...extra, ...b, tokens: tokensOf(b), avgMs: latency === undefined ? avgMs(b) : latency, share: 0 };
}

/** One kind of bucket (by workload, model, agent, person or channel) added up over days or months. */
function merged(list, by) {
  const out = {};
  for (const x of list) for (const [key, b] of Object.entries(x[by] ?? {})) plus((out[key] ??= blank()), b);
  return Object.entries(out);
}

function groupsOf(map) {
  const groups = {};
  for (const [id, b] of Object.entries(map ?? {})) {
    const group = GROUP_OF.get(id) ?? "platform";
    groups[group] = round((groups[group] ?? 0) + (Number(b?.cost) || 0));
  }
  return groups;
}

/**
 * Usage over a period by part of the app, model, agent, person, channel, day (a month for the last 12 months) or hour
 * (today): { currency, period, by, rows, totals, series, note }. Rows by cost (time rows in order), each with its share of
 * the period's cost; the series is the cost per day (per month, per hour) by group of parts.
 */
export function usage({ period = "month", by = "workload" } = {}, now = Date.now()) {
  if (!BY.includes(by)) throw bad(`Break it down by ${BY.join(", ")}`);
  let p = periodOf(period, now);
  const notes = [];
  if (by === "hour" && p.id !== "today") {
    notes.push("By the hour: today only");
    p = periodOf("today", now);
  }
  const today = dayOf(now);
  const firstKept = addDays(today, -KEPT_DAYS);
  const from = p.from < firstKept ? firstKept : p.from;
  const yearly = p.id === "12m";
  const days = aiUsage.days(p.from, p.to);
  const byDay = new Map(days.map((d) => [d.day, d]));
  const months = yearly ? aiUsage.months(p.from.slice(0, 7), p.to.slice(0, 7)) : [];
  const byMonth = new Map(months.map((m) => [m.month, m]));
  const source = yearly ? months : days;
  const totals = source.reduce((sum, x) => plus(sum, x.totals), blank());
  let rows;
  if (by === "hour") {
    rows = aiUsage.hours().map((h) => ({ key: h.hour, label: `${String(h.hour).padStart(2, "0")}:00`, ...blank(), calls: h.calls, cost: round(h.cost), tokens: h.tokens, avgMs: null, share: 0 }));
  } else if (by === "day") {
    // A day's (a month's) average time is its AI calls', without the voice sessions' conversations.
    const row = (key, label, x) => rowOf(key, label, x?.totals, {}, latencyOf(x?.workload));
    rows = yearly ? monthKeys(p.from, p.to).map((key) => row(key, monthLabel(key), byMonth.get(key))) : dayKeys(from, p.to).map((key) => row(key, dayLabel(key), byDay.get(key)));
  } else {
    const fromMonths = yearly && (by === "workload" || by === "model");
    rows = merged(fromMonths ? months : days, by).map(([key, b]) => rowOf(key, labelFor(by, key), b, by === "workload" ? { group: GROUP_OF.get(key) ?? "platform", kind: KIND_OF.get(key) ?? "text" } : by === "model" ? { priced: Boolean(aiControl.price(key)) } : {}));
    if (DIMENSION[by]) {
      // Calls that name no agent (person, channel) count too, and so does what is older than the days kept in detail.
      const kept = days.reduce((sum, d) => plus(sum, d.totals), blank());
      const none = minus(kept, rows.reduce((sum, r) => plus(sum, r), blank()));
      if (something(none)) rows.push(rowOf("", nobody(by), none));
      const older = yearly ? minus(totals, kept) : blank();
      if (something(older)) rows.push(rowOf("(older)", `Older than ${KEPT_DAYS} days (kept by part and model only)`, older));
    }
    rows.sort((a, b) => b.cost - a.cost || b.calls - a.calls || String(a.label).localeCompare(String(b.label)));
  }
  for (const r of rows) r.share = totals.cost > 0 ? round(r.cost / totals.cost, 4) : 0;
  if (!yearly && p.from < firstKept) notes.push(`Days older than ${KEPT_DAYS} are kept as month totals by part and model only (see Last 12 months): this shows ${dayLabel(firstKept)} to ${dayLabel(p.to)}`);
  if (yearly && DIMENSION[by]) notes.push(`By ${DIMENSION[by]}: only the last ${KEPT_DAYS} days are kept in detail; older usage is one row`);
  const point = (key, x) => ({ key, cost: round(x?.totals?.cost ?? 0), tokens: tokensOf(x?.totals), calls: x?.totals?.calls ?? 0, groups: groupsOf(x?.workload) });
  const series = yearly ? monthKeys(p.from, p.to).map((key) => point(key, byMonth.get(key))) : p.id === "today" ? aiUsage.hours().map((h) => ({ key: h.hour, cost: round(h.cost), tokens: h.tokens, calls: h.calls, groups: {} })) : dayKeys(from, p.to).map((key) => point(key, byDay.get(key)));
  return { currency: currency(), period: p, by, rows, totals: { ...totals, tokens: tokensOf(totals), avgMs: latencyOf(Object.fromEntries(merged(source, "workload"))) }, series, note: notes.join(" · ") || null };
}

const CSV_NUMBERS = [
  ["calls", "Calls"],
  ["ok", "Answered"],
  ["errors", "Failed"],
  ["throttled", "Throttled (HTTP 429)"],
  ["filtered", "Filtered"],
  ["blocked", "Refused"],
  ["truncated", "Cut short"],
  ["input", "Input tokens"],
  ["cached", "Cached input tokens"],
  ["output", "Output tokens"],
  ["reasoning", "Reasoning tokens"],
  ["audioIn", "Audio input tokens"],
  ["audioOut", "Audio output tokens"],
  ["tokens", "Tokens"],
  ["minutes", "Voice minutes"],
  ["cost", "Cost (USD)"],
  ["sharePct", "Share of cost (%)"],
  ["avgMs", "Average time (ms)"],
];

/** A cell as a spreadsheet reads it: numbers plain; text quoted when it must be, and never run as a formula. */
function csvCell(value) {
  if (typeof value === "number") return Number.isFinite(value) ? String(value) : "";
  let text = String(value ?? "");
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/** The usage of a period as CSV: a header line, then one line per row. */
export function usageCsv(u) {
  const first = { workload: "Part of the app", model: "Model", agent: "Agent", user: "Person", via: "Channel", day: u.period.id === "12m" ? "Month" : "Day", hour: "Hour" }[u.by];
  const group = u.by === "workload";
  const header = [first, "Key", ...(group ? ["Group"] : []), ...CSV_NUMBERS.map(([, label]) => label)];
  const lines = u.rows.map((r) => [r.label, r.key, ...(group ? [GROUP_LABEL.get(r.group) ?? r.group ?? ""] : []), ...CSV_NUMBERS.map(([k]) => (k === "sharePct" ? round(r.share * 100, 2) : (r[k] ?? "")))]);
  return [header, ...lines].map((cells) => cells.map(csvCell).join(",")).join("\r\n");
}

// ---------- calls, workloads and models ----------

/** A call as Calls shows it: a voice session's call carries the whole conversation's figures (its detail's totals). */
function callView(c) {
  const totals = c.kind === "voice" && c.detail?.totals && typeof c.detail.totals === "object" ? c.detail.totals : null;
  const session = totals ? Object.fromEntries(SESSION_FIGURES.filter((k) => Number.isFinite(totals[k])).map((k) => [k, totals[k]])) : {};
  return { ...c, ...session, label: LABEL_OF.get(c.workload) ?? c.workload, agentName: c.agent ? (AGENTS[c.agent]?.name ?? c.agent) : null };
}

function calls(req) {
  const status = param(req, "status", 20);
  if (status && !STATUSES.has(status)) throw bad(`Choose a status: ${[...STATUSES].join(", ")}`);
  const limit = Math.min(1000, Math.max(1, Math.round(Number(param(req, "limit", 6)) || 200)));
  const list = aiUsage.recent({ limit, workload: param(req, "workload", 40) || null, status: status || null, model: param(req, "model", 80) || null, agent: param(req, "agent", 40) || null, missionId: param(req, "missionId", 40) || null });
  return { currency: currency(), calls: list.map(callView) };
}

const workloadsView = () => ({ currency: currency(), groups: WORKLOAD_GROUPS, workloads: aiControl.workloads().map((w) => ({ ...w, blocked: aiControl.refusal(w.id) })), models: aiControl.catalog(), notes: aiControl.notes() });

/** A model's state from its calls of the last 15 minutes (else Monitoring's check of the built-in ones). */
function modelState(m, recent, checks) {
  if (!m.deployment) return { state: "unknown", detail: "No deployment set" };
  if (!m.enabled) return { state: "unknown", detail: "Switched off" };
  const mine = recent.filter((c) => c.kind !== "voice" && ["ok", "error", "throttled", "timeout"].includes(c.status) && (c.modelRef ? c.modelRef === m.id : c.deployment === m.deployment && c.endpoint === m.host));
  if (mine.length) {
    const failed = (c) => c.status === "error" || c.status === "timeout";
    const last = mine.slice(0, 3);
    const throttled = mine.reduce((n, c) => n + (c.throttles || (c.status === "throttled" ? 1 : 0)), 0);
    if (last.length >= 2 && last.every(failed)) return { state: "down", detail: `The last calls failed${last[0].error ? `: ${clip(last[0].error, 160)}` : ""}` };
    if (throttled >= 5) return { state: "degraded", detail: `Throttled ${throttled} times in the last 15 minutes (HTTP 429)` };
    const errors = mine.filter(failed).length;
    if (errors >= 3 && errors / mine.length >= 0.25) return { state: "degraded", detail: `${errors} of ${mine.length} calls failed in the last 15 minutes` };
    const timed = mine.filter((c) => c.ms != null);
    return { state: "ok", detail: `${mine.length} call${mine.length === 1 ? "" : "s"} in the last 15 minutes${timed.length ? ` · ${Math.round(timed.reduce((s, c) => s + c.ms, 0) / timed.length)} ms on average` : ""}` };
  }
  const check = checks.get(m.id === "default" ? "chat" : m.id === "embeddings" ? "embeddings" : "");
  if (check && ["ok", "degraded", "down"].includes(check.state)) return { state: check.state, detail: check.detail };
  return { state: "unknown", detail: "No calls in the last 15 minutes" };
}

async function modelsView({ refresh = false } = {}) {
  const [checks, discovered] = await Promise.all([sources.health().catch(() => []), discoverModels({ refresh })]);
  const byId = new Map((Array.isArray(checks) ? checks : []).map((c) => [c.id, c]));
  const recent = aiUsage.recent({ limit: 2_000, since: new Date(Date.now() - 15 * 60_000).toISOString() });
  const v = config.voiceLive ?? {};
  return {
    catalog: aiControl.catalog().map((m) => ({ ...m, ...modelState(m, recent, byId) })),
    services: {
      search: { endpoint: config.search?.endpoint ?? "", index: config.search?.index ?? "" },
      docIntel: { endpoint: config.docIntel?.endpoint ?? "", apiVersion: config.docIntel?.apiVersion ?? "" },
      voice: { endpoint: v.endpoint ?? "", model: v.model ?? "", apiVersion: v.apiVersion ?? "", transcribeModel: v.transcribeModel ?? "", voice: v.voiceArabic ?? "" },
    },
    discovered,
  };
}

// ---------- the playground ----------

function temperatureOf(value) {
  if (value === "" || value == null) return "";
  const t = Number(value);
  if (!Number.isFinite(t) || t < 0 || t > 2) throw bad("The temperature is a number from 0 to 2");
  return String(t);
}

/**
 * One prompt on up to three models side by side, each with the same output limit, reasoning effort (reasoning models) and
 * temperature (standard models), metered as the AI playground. A model that fails has its error in words.
 */
export async function playground(body = {}) {
  const prompt = clip(body.prompt, 8_000);
  if (!prompt) throw bad("Write a prompt first");
  const system = clip(body.system, 4_000);
  const ids = [...new Set((Array.isArray(body.models) ? body.models : []).map((m) => clip(m, 40)).filter(Boolean))];
  if (!ids.length) throw bad("Choose a model to try (up to three)");
  if (ids.length > 3) throw bad("Up to three models at once");
  const catalog = aiControl.catalog();
  for (const id of ids) {
    const m = catalog.find((x) => x.id === id);
    if (!m) throw bad(`There is no model “${id}” in Models`);
    if (m.purpose !== "text") throw bad(`“${m.label}” is not a text model`);
    if (!m.deployment) throw bad(`“${m.label}” has no deployment yet (Models)`);
    if (!m.enabled) throw bad(`“${m.label}” is switched off in Models`);
  }
  const maxTokens = body.maxTokens == null || body.maxTokens === "" ? 2_000 : Math.round(Number(body.maxTokens));
  if (!Number.isFinite(maxTokens) || maxTokens < 16 || maxTokens > 32_000) throw bad("The output limit is from 16 to 32,000 tokens");
  const reasoningEffort = body.reasoningEffort == null ? "" : String(body.reasoningEffort);
  if (!EFFORTS.has(reasoningEffort)) throw bad("The reasoning effort is minimal, low, medium or high (or empty for the model's default)");
  const temperature = temperatureOf(body.temperature);
  const messages = [...(system ? [{ role: "system", content: system }] : []), { role: "user", content: prompt }];
  const results = await Promise.all(
    ids.map(async (ref) => {
      const m = catalog.find((x) => x.id === ref);
      try {
        const r = await chatOnModel(ref, messages, { maxTokens, timeoutMs: PLAYGROUND_TIMEOUT_MS, workload: "playground", reasoningEffort, temperature });
        return { ref, label: m.label, ok: true, ...r, error: null };
      } catch (error) {
        return { ref, label: m.label, ok: false, text: "", model: m.model ?? m.deployment, finish: null, input: 0, cached: 0, output: 0, reasoning: 0, ms: null, cost: 0, priced: true, error: explainAi(error, { timeoutMs: PLAYGROUND_TIMEOUT_MS }) };
      }
    }),
  );
  return { currency: currency(), results };
}

// ---------- the routes ----------

/** A JSON route never kept by a browser; an error with a status goes back as { error }. */
const route = (handler) => async (req, res) => {
  try {
    const body = await handler(req);
    res.set("Cache-Control", "no-store").json(body);
  } catch (error) {
    if (!error.status) throw error;
    res.status(error.status).json({ error: error.message });
  }
};

export default function register(app, { broadcast = () => {} } = {}) {
  // Every console's AI figures follow the meter: at most every 5 seconds, however many calls it counts.
  let last = 0;
  let timer = null;
  aiUsage.on("record", () => {
    if (timer) return;
    timer = setTimeout(
      () => {
        timer = null;
        last = Date.now();
        broadcast({ type: "ai.updated" });
      },
      Math.max(0, last + BROADCAST_MS - Date.now()),
    );
    timer.unref?.();
  });

  app.get("/api/ai/overview", route(() => overview()));
  app.get("/api/ai/usage", route((req) => usage({ period: param(req, "period", 20) || "month", by: param(req, "by", 20) || "workload" })));
  app.get("/api/ai/usage.csv", (req, res) => {
    let u;
    try {
      u = usage({ period: param(req, "period", 20) || "month", by: param(req, "by", 20) || "workload" });
    } catch (error) {
      return res.status(error.status ?? 500).json({ error: error.message });
    }
    const name = `ai-usage-${u.period.id}-by-${u.by}-${dayOf()}.csv`;
    return res.set({ "Cache-Control": "no-store", "Content-Disposition": `attachment; filename="${name}"` }).type("text/csv").send(`\uFEFF${usageCsv(u)}`);
  });
  app.get("/api/ai/calls", route((req) => calls(req)));
  app.get("/api/ai/workloads", route(() => workloadsView()));
  app.get("/api/ai/models", route((req) => modelsView({ refresh: param(req, "refresh", 2) === "1" })));
  // { ref } or { endpoint, deployment, kind }: never an error, a verdict ({ ok, detail }).
  app.post("/api/ai/models/test", route((req) => testModel(req.body ?? {})));
  app.post("/api/ai/voice/test", route(() => testVoice()));
  app.get(
    "/api/ai/prices/lookup",
    route(async (req) => {
      const q = param(req, "q", 64);
      if (!QUERY.test(q)) throw bad("Enter a model's name, such as gpt-5.6-luna (letters, digits, spaces, dots and dashes)");
      const asked = param(req, "region", 40).toLowerCase();
      if (asked && !REGION.test(asked)) throw bad("Enter an Azure region's name, such as swedencentral");
      return lookupPrices({ q, region: asked || (await defaultRegion()), refresh: param(req, "refresh", 2) === "1" });
    }),
  );
  app.get("/api/ai/azure-cost", route((req) => azureCost({ refresh: param(req, "refresh", 2) === "1" })));
  app.post("/api/ai/playground", route((req) => playground(req.body ?? {})));
  app.get("/api/ai/advisor", route(() => ({ currency: currency(), recommendations: recommendations({ fresh: true }) })));
  app.post("/api/ai/advisor/brainstorm", route((req) => brainstorm({ question: typeof req.body?.question === "string" ? req.body.question : "" })));
}
