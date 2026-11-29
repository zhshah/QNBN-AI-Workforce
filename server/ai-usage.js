import { EventEmitter } from "node:events";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { config } from "./config.js";
import { AGENTS } from "./personas.js";
import { readJson, writeQueue } from "./store.js";

/**
 * The AI meter: every AI call the platform makes (a chat model's answer, an embeddings request, a Voice Live session)
 * with the part of the app that made it (its workload), the model, the agent, the person and the mission it worked for,
 * its tokens, cost, time and how it ended. Never the prompt or the answer: only figures and short error words.
 *
 * Kept: each day in detail for DAYS_KEPT days (by workload, model, agent, person and channel), each month's totals by
 * workload and model for MONTHS_KEPT months, today by the hour, and the latest calls (Admin › AI control center › Calls).
 * Each call is also an entry in the audit log (category "ai") while Admin › Audit & logging logs every AI model call.
 * AI_USAGE_FILE: a different file (the tests use a temporary one).
 */

const FILE = process.env.AI_USAGE_FILE || path.join(import.meta.dirname, "..", "data", "ai-usage.json");
const VERSION = 1;
const DAYS_KEPT = 62;
const MONTHS_KEPT = 25;
// At most this many agents, people and channels a day; the others count together as "others".
const TOP = 300;
const SAVE_MS = 30_000;
const STATUSES = new Set(["ok", "error", "throttled", "filtered", "blocked", "timeout"]);
export const NUMBERS = ["calls", "ok", "errors", "throttled", "filtered", "blocked", "truncated", "input", "cached", "output", "reasoning", "audioIn", "audioOut", "minutes", "ms", "timed", "cost"];

const num = (v) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : 0);
const text = (v, max) => (typeof v === "string" && v.trim() ? v.replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, max) : null);
const empty = () => Object.fromEntries(NUMBERS.map((k) => [k, 0]));
const round = (v, d = 6) => Math.round(v * 10 ** d) / 10 ** d;
// Every field of a call as the latest calls give it (they are kept without their empty fields).
const CALL = Object.freeze({ workload: "other", kind: "chat", status: "ok", model: null, deployment: null, modelRef: null, endpoint: null, agent: null, user: null, userId: null, missionId: null, via: null, source: null, input: 0, cached: 0, output: 0, reasoning: 0, audioIn: 0, audioOut: 0, minutes: 0, ms: null, cost: 0, priced: true, finish: null, http: null, attempts: null, throttles: 0, fallback: false, error: null, reason: null, detail: null });

/** A day (YYYY-MM-DD) in the organisation's time zone. */
export function dayOf(ms = Date.now(), timeZone = config.hotel?.timeZone || "Asia/Qatar") {
  return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(ms));
}
const hourOf = (ms, timeZone) => Number(new Intl.DateTimeFormat("en-GB", { timeZone, hour: "2-digit", hour12: false }).format(new Date(ms))) % 24;

/** Adds one call's figures (or another bucket's) to a bucket. */
function add(bucket, e) {
  for (const k of NUMBERS) bucket[k] = round((bucket[k] ?? 0) + (e[k] ?? 0));
  return bucket;
}

/** The figures one entry adds: `count` calls (0 for figures alone), its status counted, its tokens, minutes and cost. */
function figures(e) {
  const n = e.count;
  return {
    calls: n,
    ok: e.status === "ok" ? n : 0,
    errors: e.status === "error" || e.status === "timeout" ? n : 0,
    throttled: (e.status === "throttled" ? n : 0) + num(e.throttles),
    filtered: e.status === "filtered" ? n : 0,
    blocked: e.status === "blocked" ? n : 0,
    truncated: e.finish === "length" ? 1 : 0,
    input: num(e.input),
    cached: num(e.cached),
    output: num(e.output),
    reasoning: num(e.reasoning),
    audioIn: num(e.audioIn),
    audioOut: num(e.audioOut),
    minutes: num(e.minutes),
    ms: e.ms != null && n ? num(e.ms) : 0,
    timed: e.ms != null && n ? n : 0,
    cost: num(e.cost),
  };
}

/** Tokens of every kind in a bucket (text and audio, in and out). */
export const tokensOf = (b) => (b ? (b.input ?? 0) + (b.output ?? 0) + (b.audioIn ?? 0) + (b.audioOut ?? 0) : 0);

function addTo(map, key, f) {
  if (!key) return;
  const k = map[key] || Object.keys(map).length < TOP ? key : "others";
  add((map[k] ??= empty()), f);
}

function emptyDay() {
  return { totals: empty(), workload: {}, model: {}, agent: {}, user: {}, via: {} };
}

/** A bucket map added into another (loading a file over what was counted before it was read). */
function merge(into, from) {
  for (const [k, b] of Object.entries(from ?? {})) if (b && typeof b === "object") add((into[k] ??= empty()), b);
}

// The audit log and the workloads' names are loaded after this module: both lead back here through their own imports (the
// audit log's database signs in with server/azure.js, which meters its calls here). A call before then waits for them.
const WORKLOAD_LABELS = new Map();
let audit = null;
const early = [];
import("./ai-control.js")
  .then(({ WORKLOADS }) => WORKLOADS?.forEach((w) => WORKLOAD_LABELS.set(w.id, w.label)))
  .catch(() => {});
import("./audit-log.js")
  .then((m) => {
    audit = m;
    for (const [e, input] of early.splice(0)) auditCall(e, input);
  })
  .catch((error) => console.error("[ai-usage] the audit log could not be loaded:", error.message));
const TROUBLE = { error: "failed", timeout: "no answer in time", throttled: "throttled", filtered: "refused by the content filter", blocked: "blocked by the AI control center" };
const whole = (n) => Math.round(n).toLocaleString("en-US");

/** One AI call in the audit log (Admin › Audit & logging › "Log every AI model call"): its figures, never the prompt or the answer. */
function auditCall(e, input) {
  if (!audit) {
    if (early.length < 200) early.push([e, input]);
    return;
  }
  try {
    if (!audit.auditSettings.value("aiCalls")) return;
    const agent = text(input.agent, 40);
    const user = text(input.user, 120);
    const model = e.model && e.deployment && e.model !== e.deployment ? `${e.model} (deployment ${e.deployment})` : (e.model ?? e.deployment);
    const detail = [
      model,
      e.kind !== "chat" ? e.kind : null,
      e.input || e.output ? (e.kind === "embeddings" ? `${whole(e.input)} tokens` : `${whole(e.input)} tokens in${e.cached ? ` (${whole(e.cached)} cached)` : ""}, ${whole(e.output)} out${e.reasoning ? ` (${whole(e.reasoning)} reasoning)` : ""}`) : null,
      e.audioIn || e.audioOut ? `audio ${whole(e.audioIn)} in, ${whole(e.audioOut)} out` : null,
      e.minutes ? `${e.minutes} min` : null,
      e.cost > 0 ? `USD ${e.cost < 0.01 ? e.cost.toPrecision(2) : e.cost.toFixed(4)}` : null,
      e.ms != null ? `${whole(e.ms)} ms` : null,
      e.fallback ? "on its fallback model" : null,
      e.status === "ok" ? null : `${TROUBLE[e.status] ?? e.status}${e.reason ? ` (${e.reason})` : ""}${e.error ? `: ${e.error.slice(0, 160)}` : ""}`,
    ];
    const data = Object.fromEntries(Object.entries({ meterId: e.id, calledAt: Math.abs(Date.parse(e.at) - Date.now()) > 60_000 ? e.at : null, workload: e.workload, kind: e.kind, status: e.status, model: e.model, deployment: e.deployment, input: e.input, cached: e.cached, output: e.output, reasoning: e.reasoning, audioIn: e.audioIn, audioOut: e.audioOut, minutes: e.minutes, ms: e.ms, costUsd: e.cost, priced: e.priced === false ? false : null, http: e.http, attempts: e.attempts, throttles: e.throttles, fallback: e.fallback || null, via: e.via, missionId: e.missionId, module: e.source, reason: e.reason }).filter(([, v]) => v !== null && v !== 0 && v !== undefined));
    audit.auditLog.record({
      category: "ai",
      action: `AI call · ${WORKLOAD_LABELS.get(e.workload) ?? e.workload}`,
      outcome: e.status === "ok" ? "success" : "failure",
      actor: agent ? { kind: "agent", name: AGENTS[agent]?.name ?? agent, id: agent } : user ? { kind: "person", name: user, id: text(input.userId, 60) } : undefined,
      target: model,
      detail: detail.filter(Boolean).join(" · "),
      source: "ai-usage",
      correlationId: e.missionId ?? undefined,
      data,
    });
  } catch (error) {
    console.error("[ai-usage] the audit log entry failed:", error.message);
  }
}

class AiUsage extends EventEmitter {
  #data = { version: VERSION, days: {}, months: {}, hours: { day: null, rows: [] }, recent: [], marks: {} };
  #write = writeQueue(FILE, "ai-usage");
  #dirty = false;
  #timer = null;
  #prunedOn = null;
  #options = { recentMax: 1000, keepCalls: true, perPerson: true, timeZone: null };

  constructor() {
    super();
    this.setMaxListeners(0);
  }

  get #zone() {
    return this.#options.timeZone || config.hotel?.timeZone || "Asia/Qatar";
  }

  /** What the meter keeps (Admin › AI control center › Controls): { recentMax, keepCalls, perPerson, timeZone }. */
  configure(options = {}) {
    for (const k of ["recentMax", "keepCalls", "perPerson", "timeZone"]) if (options[k] !== undefined) this.#options[k] = options[k];
    if (!this.#options.keepCalls) this.#data.recent = [];
    else this.#data.recent = this.#data.recent.slice(-this.#options.recentMax);
    if (!this.#options.perPerson) {
      for (const d of Object.values(this.#data.days)) d.user = {};
      for (const r of this.#data.recent) r.user = r.userId = null;
    }
    this.#changed();
  }

  /** Reads the file and adds what it holds to what was counted before it was read. */
  async load() {
    const saved = await readJson(FILE).catch(() => null);
    if (!saved || saved.version !== VERSION) return;
    const d = this.#data;
    for (const [day, v] of Object.entries(saved.days ?? {})) {
      const into = (d.days[day] ??= emptyDay());
      add(into.totals, v.totals ?? {});
      for (const k of ["workload", "model", "agent", "user", "via"]) merge(into[k], v[k]);
    }
    for (const [month, v] of Object.entries(saved.months ?? {})) {
      const into = (d.months[month] ??= { totals: empty(), workload: {}, model: {} });
      add(into.totals, v.totals ?? {});
      for (const k of ["workload", "model"]) merge(into[k], v[k]);
    }
    if (saved.hours?.day && Array.isArray(saved.hours.rows)) {
      if (d.hours.day === saved.hours.day) saved.hours.rows.forEach((r, i) => d.hours.rows[i] && add(d.hours.rows[i], r));
      else if (!d.hours.day || saved.hours.day > d.hours.day) d.hours = saved.hours;
    }
    const ids = new Set(d.recent.map((r) => r.id));
    d.recent = [...(Array.isArray(saved.recent) ? saved.recent.filter((r) => r && !ids.has(r.id)) : []), ...d.recent].slice(-this.#options.recentMax);
    Object.assign(d.marks, saved.marks ?? {});
    this.#prune();
  }

  /**
   * One AI call: { workload, kind (chat|embeddings|voice|test), status (ok|error|throttled|filtered|blocked|timeout),
   * model, deployment, modelRef, endpoint, agent, user, userId, missionId, via, source (the module, for "other"),
   * input, cached, output, reasoning,
   * audioIn, audioOut, minutes, ms, cost, priced, finish, http, attempts, throttles, fallback, error, reason, detail,
   * count (calls it adds: 1, or 0 for figures alone), log (into the latest calls: true) }. Returns the entry kept.
   */
  record(input = {}) {
    const at = Number.isFinite(Date.parse(input.at)) ? Date.parse(input.at) : Date.now();
    const perPerson = this.#options.perPerson;
    const e = {
      id: `AI-${randomUUID().slice(0, 12)}`,
      at: new Date(at).toISOString(),
      workload: text(input.workload, 40) ?? "other",
      kind: text(input.kind, 20) ?? "chat",
      status: STATUSES.has(input.status) ? input.status : "ok",
      model: text(input.model, 80),
      deployment: text(input.deployment, 80),
      modelRef: text(input.modelRef, 40),
      endpoint: text(input.endpoint, 120),
      agent: text(input.agent, 40),
      user: perPerson ? text(input.user, 120) : null,
      userId: perPerson ? text(input.userId, 60) : null,
      missionId: text(input.missionId, 40),
      via: text(input.via, 40),
      source: text(input.source, 80),
      input: num(input.input),
      cached: num(input.cached),
      output: num(input.output),
      reasoning: num(input.reasoning),
      audioIn: num(input.audioIn),
      audioOut: num(input.audioOut),
      minutes: round(num(input.minutes), 3),
      ms: input.ms == null ? null : Math.round(num(input.ms)),
      cost: round(num(input.cost), 8),
      priced: input.priced !== false,
      finish: text(input.finish, 30),
      http: Number.isInteger(input.http) ? input.http : null,
      attempts: Number.isInteger(input.attempts) ? input.attempts : null,
      throttles: num(input.throttles),
      fallback: input.fallback === true,
      error: text(input.error, 240),
      reason: text(input.reason, 40),
      detail: input.detail && typeof input.detail === "object" ? JSON.parse(JSON.stringify(input.detail)) : null,
      count: Number.isFinite(input.count) && input.count >= 0 ? Math.round(input.count) : 1,
    };
    const f = figures(e);
    const zone = this.#zone;
    const day = dayOf(at, zone);
    const month = day.slice(0, 7);
    const d = (this.#data.days[day] ??= emptyDay());
    add(d.totals, f);
    addTo(d.workload, e.workload, f);
    addTo(d.model, e.model ?? e.deployment, f);
    addTo(d.agent, e.agent, f);
    addTo(d.user, e.user, f);
    addTo(d.via, e.via, f);
    const m = (this.#data.months[month] ??= { totals: empty(), workload: {}, model: {} });
    add(m.totals, f);
    addTo(m.workload, e.workload, f);
    addTo(m.model, e.model ?? e.deployment, f);
    if (day === dayOf(Date.now(), zone)) {
      if (this.#data.hours.day !== day) this.#data.hours = { day, rows: Array.from({ length: 24 }, () => ({ calls: 0, tokens: 0, cost: 0 })) };
      const row = this.#data.hours.rows[hourOf(at, zone)];
      row.calls += f.calls;
      row.tokens += tokensOf(f);
      row.cost = round(row.cost + f.cost);
    }
    if (input.log !== false && this.#options.keepCalls && e.count > 0) {
      // Kept without its empty fields (the file stays small): a missing field reads as nothing, zero or false.
      const kept = Object.fromEntries(Object.entries(e).filter(([k, v]) => k !== "count" && v !== null && v !== 0 && v !== false && v !== ""));
      kept.priced = e.priced;
      this.#data.recent.push(kept);
      if (this.#data.recent.length > this.#options.recentMax) this.#data.recent.splice(0, this.#data.recent.length - this.#options.recentMax);
    }
    if (this.#prunedOn !== day) this.#prune();
    this.#changed();
    if (e.count > 0) auditCall(e, input);
    this.emit("record", e);
    return e;
  }

  // ---- reading ----

  /** Today's (or a day's) bucket for a workload, or for everything. */
  day(day = dayOf(Date.now(), this.#zone), workload = null) {
    const d = this.#data.days[day];
    if (!d) return empty();
    return { ...empty(), ...(workload ? d.workload[workload] : d.totals) };
  }

  /** Tokens used today (text and audio): by one workload, or by every workload together. */
  tokensToday(workload = null) {
    return tokensOf(this.day(undefined, workload));
  }

  /** A month's (YYYY-MM) totals, by workload and by model. */
  month(month = dayOf(Date.now(), this.#zone).slice(0, 7)) {
    const m = this.#data.months[month];
    return structuredClone(m ?? { totals: empty(), workload: {}, model: {} });
  }

  /**
   * The days between two dates (YYYY-MM-DD, both included) that are kept in detail, oldest first:
   * [{ day, totals, workload, model, agent, user, via }]. Days with nothing counted are left out.
   */
  days(from, to) {
    return Object.keys(this.#data.days)
      .filter((day) => day >= from && day <= to)
      .sort()
      .map((day) => ({ day, ...structuredClone(this.#data.days[day]) }));
  }

  /** The months between two months (YYYY-MM, both included), oldest first: [{ month, totals, workload, model }]. */
  months(from, to) {
    return Object.keys(this.#data.months)
      .filter((month) => month >= from && month <= to)
      .sort()
      .map((month) => ({ month, ...structuredClone(this.#data.months[month]) }));
  }

  /** Today by the hour: [{ hour, calls, tokens, cost }] (24 rows). */
  hours() {
    const today = dayOf(Date.now(), this.#zone);
    const rows = this.#data.hours.day === today ? this.#data.hours.rows : [];
    return Array.from({ length: 24 }, (_, hour) => ({ hour, calls: 0, tokens: 0, cost: 0, ...(rows[hour] ?? {}) }));
  }

  /** The latest calls, newest first: filtered by workload, status, model, agent or mission; since an ISO time. */
  recent({ limit = 100, workload = null, status = null, model = null, agent = null, missionId = null, since = null } = {}) {
    const out = [];
    for (let i = this.#data.recent.length - 1; i >= 0 && out.length < limit; i--) {
      const r = this.#data.recent[i];
      if (since && r.at < since) break;
      if ((workload && r.workload !== workload) || (status && r.status !== status) || (model && r.model !== model && r.deployment !== model) || (agent && r.agent !== agent) || (missionId && r.missionId !== missionId)) continue;
      out.push({ ...CALL, ...structuredClone(r) });
    }
    return out;
  }

  /** True the first time a key is marked (a budget threshold this month): kept with the figures. */
  mark(key) {
    if (this.#data.marks[key]) return false;
    this.#data.marks[key] = new Date().toISOString();
    this.#changed();
    return true;
  }

  /** Writes what is waiting now (the tests; a restart). */
  flush() {
    clearTimeout(this.#timer);
    this.#timer = null;
    if (!this.#dirty) return Promise.resolve();
    this.#dirty = false;
    return this.#write(JSON.stringify(this.#data));
  }

  /** Forgets everything (the tests). */
  resetForTests() {
    clearTimeout(this.#timer);
    this.#timer = null;
    this.#dirty = false;
    this.#data = { version: VERSION, days: {}, months: {}, hours: { day: null, rows: [] }, recent: [], marks: {} };
  }

  #prune() {
    const zone = this.#zone;
    this.#prunedOn = dayOf(Date.now(), zone);
    const oldestDay = dayOf(Date.now() - DAYS_KEPT * 86_400_000, zone);
    for (const day of Object.keys(this.#data.days)) if (day < oldestDay) delete this.#data.days[day];
    const now = new Date();
    const oldestMonth = dayOf(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - MONTHS_KEPT, 15), zone).slice(0, 7);
    for (const month of Object.keys(this.#data.months)) if (month < oldestMonth) delete this.#data.months[month];
    for (const key of Object.keys(this.#data.marks)) if (key.slice(0, 7) < oldestMonth) delete this.#data.marks[key];
  }

  #changed() {
    this.#dirty = true;
    if (this.#timer) return;
    this.#timer = setTimeout(() => {
      this.#timer = null;
      this.flush();
    }, SAVE_MS);
    this.#timer.unref?.();
  }
}

export const aiUsage = new AiUsage();
