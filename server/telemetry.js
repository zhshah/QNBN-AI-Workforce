import { EventEmitter } from "node:events";
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { monitorEventLoopDelay, performance } from "node:perf_hooks";

/**
 * Live telemetry of every integration the app uses: calls, latency, errors and AI tokens per service, measured in the
 * app itself (a global fetch hook plus timers around the SDK calls), and the container's own CPU, memory and event loop.
 * The Live architecture view shows it; "tokens today" survives a restart (data/telemetry.json).
 */

const FILE = path.join(import.meta.dirname, "..", "data", "telemetry.json");
const WINDOW_MS = 15 * 60_000;
const MINUTE = 60_000;
const SERIES = 15;
const MAX_EVENTS = 4000;
const TIME_ZONE = "Asia/Qatar";
const dayOf = (ms = Date.now()) => new Intl.DateTimeFormat("en-CA", { timeZone: TIME_ZONE }).format(new Date(ms));
const hourOf = (ms = Date.now()) => Number(new Intl.DateTimeFormat("en-GB", { timeZone: TIME_ZONE, hour: "2-digit", hour12: false }).format(new Date(ms))) % 24;

let hostMap = {};
/** Which service a URL belongs to (null: not tracked). */
export function classify(url) {
  let u;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  const host = u.hostname.toLowerCase();
  const p = u.pathname.toLowerCase();
  if (hostMap[host]) return hostMap[host];
  if (/\.(openai\.azure\.com|cognitiveservices\.azure\.com|services\.ai\.azure\.com)$/.test(host)) {
    if (p.includes("/embeddings")) return "embeddings";
    if (p.includes("/chat/completions") || p.includes("/responses")) return "openai";
    if (p.includes("/documentintelligence") || p.includes("/formrecognizer")) return "docintel";
    if (p.includes("/tts/") || p.includes("/speechtotext") || p.includes("/cognitiveservices/v1")) return "speech";
    if (p.includes("/images/")) return "openai";
    return "foundry";
  }
  if (host.endsWith(".communication.azure.com")) {
    if (p.startsWith("/sms")) return "acs-sms";
    if (p.startsWith("/messages")) return "acs-whatsapp";
    if (p.startsWith("/emails")) return "acs-email";
    return "acs-calls";
  }
  if (host === "graph.microsoft.com") return "m365";
  if (host.endsWith(".dynamics.com")) return "d365";
  if (host.endsWith(".kusto.fabric.microsoft.com") || host.endsWith(".kusto.windows.net")) return p.includes("/ingest") ? "fabric-ingest" : "fabric-query";
  if (host.endsWith(".search.windows.net")) return "search";
  if (host === "atlas.microsoft.com" || host.endsWith(".atlas.microsoft.com")) return "maps";
  if (host === "login.microsoftonline.com" || host.endsWith(".login.microsoftonline.com")) return "entra";
  if (host === "management.azure.com") return "arm";
  if (host.endsWith(".queue.core.windows.net")) return "queues";
  // Microsoft Teams' Bot Connector (the bot's cards and messages) and Infobip (SMS and WhatsApp): Monitoring & alerts
  // judges them by these calls.
  if (host === "smba.trafficmanager.net" || /\.botframework\.(com|us)$/.test(host) || /\.teams\.microsoft\.(com|us)$/.test(host)) return "teams";
  if (host.endsWith(".infobip.com")) return p.startsWith("/whatsapp") ? "infobip-whatsapp" : p.startsWith("/sms") ? "infobip-sms" : "infobip";
  return null;
}

/** Statuses that are part of normal work for a service (a lookup that finds nothing, a permission probe). */
const NORMAL = { d365: new Set([404, 412]), "d365-sales": new Set([404, 412]), "d365-service": new Set([404, 412]), "d365-cc": new Set([404, 412]), m365: new Set([400, 403]), "acs-whatsapp": new Set([400]), search: new Set([404]) };

function readCgroup(file) {
  try {
    return fs.readFileSync(file, "utf8").trim();
  } catch {
    return null;
  }
}

/** The container's CPU and memory limits (cgroup v2, then v1), or the machine's when not limited. */
function limits() {
  const cpuMax = readCgroup("/sys/fs/cgroup/cpu.max");
  let cpus = os.availableParallelism?.() ?? os.cpus().length;
  if (cpuMax && !cpuMax.startsWith("max")) {
    const [quota, period] = cpuMax.split(/\s+/).map(Number);
    if (quota > 0 && period > 0) cpus = quota / period;
  } else {
    const quota = Number(readCgroup("/sys/fs/cgroup/cpu/cpu.cfs_quota_us"));
    const period = Number(readCgroup("/sys/fs/cgroup/cpu/cpu.cfs_period_us"));
    if (quota > 0 && period > 0) cpus = quota / period;
  }
  const memMax = readCgroup("/sys/fs/cgroup/memory.max") ?? readCgroup("/sys/fs/cgroup/memory/memory.limit_in_bytes");
  const memory = memMax && /^\d+$/.test(memMax) && Number(memMax) < os.totalmem() * 4 ? Number(memMax) : os.totalmem();
  return { cpus, memory, container: Boolean(cpuMax || memMax) };
}

const pct = (sorted, q) => (sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))] : null);
const round = (v, d = 0) => (v == null ? null : Math.round(v * 10 ** d) / 10 ** d);
// Busy background work (queue polls every second, data file saves, token refreshes) stays out of the activity feed.
const QUIET = new Set(["queues", "files", "entra"]);
const FEED = 80;
/** A short, data-free label for a request: method and the last path segments, ids and quoted values elided. */
export function opLabel(method, url) {
  try {
    const u = new URL(url);
    const parts = u.pathname
      .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, "…")
      .replace(/'[^']*'/g, "'…'")
      .split("/")
      .filter(Boolean);
    return `${method} /${parts.slice(-2).join("/")}`.slice(0, 80);
  } catch {
    return method;
  }
}

class Telemetry extends EventEmitter {
  #services = new Map();
  #gauges = new Map();
  #feed = [];
  #today = { day: dayOf(), services: {}, tokensByHour: Array(24).fill(0) };
  #history = [];
  #loop = monitorEventLoopDelay({ resolution: 20 });
  #cpu = { usage: process.cpuUsage(), at: performance.now(), pct: 0 };
  #limits = limits();
  #loopResetAt = 0;
  #dirty = false;
  #writing = Promise.resolve();
  startedAt = new Date().toISOString();

  constructor() {
    super();
    this.#loop.enable();
    const sampleCpu = () => {
      const now = performance.now();
      const usage = process.cpuUsage(this.#cpu.usage);
      const wallUs = (now - this.#cpu.at) * 1000;
      this.#cpu = { usage: process.cpuUsage(), at: now, pct: wallUs > 0 ? ((usage.user + usage.system) / wallUs) * 100 : 0 };
    };
    setInterval(sampleCpu, 5000).unref();
    setInterval(() => this.#persist(), MINUTE).unref();
  }

  /** Learns the hosts of this app's own resources (e.g. the chat and embeddings endpoints may share a domain suffix). */
  mapHosts(map) {
    hostMap = { ...hostMap, ...map };
  }

  async load() {
    try {
      const data = JSON.parse(await fsp.readFile(FILE, "utf8"));
      if (data?.version !== 1) return;
      this.#history = (data.history ?? []).slice(-90);
      if (data.today?.day === dayOf()) this.#today = { tokensByHour: Array(24).fill(0), ...data.today };
      else if (data.today?.day) this.#roll(data.today);
    } catch {
      // first run, or an unreadable file: start counting from now
    }
  }

  #roll(previous) {
    const totals = Object.values(previous.services ?? {}).reduce((sum, s) => ({ calls: sum.calls + (s.calls ?? 0), errors: sum.errors + (s.errors ?? 0), tokens: sum.tokens + (s.tokensIn ?? 0) + (s.tokensOut ?? 0) }), { calls: 0, errors: 0, tokens: 0 });
    this.#history = [...this.#history.filter((h) => h.day !== previous.day), { day: previous.day, ...totals, services: previous.services }].slice(-90);
  }

  #dayRecord(service) {
    const day = dayOf();
    if (this.#today.day !== day) {
      this.#roll(this.#today);
      this.#today = { day, services: {}, tokensByHour: Array(24).fill(0) };
    }
    return (this.#today.services[service] ??= { calls: 0, errors: 0, tokensIn: 0, tokensOut: 0, audioIn: 0, audioOut: 0, ms: 0 });
  }

  #entry(service) {
    let s = this.#services.get(service);
    if (!s) {
      s = { events: [], lastAt: null, lastOkAt: null, lastError: null, open: 0 };
      this.#services.set(service, s);
    }
    return s;
  }

  /** One call to a service: ok, how long it took (ms), the HTTP status and what failed. */
  record(service, { ok = true, ms = null, status = null, op = null, error = null, count = 1 } = {}) {
    const normal = status != null && NORMAL[service]?.has(status);
    const failed = !ok && !normal;
    const throttled = status === 429;
    const s = this.#entry(service);
    const at = Date.now();
    s.events.push({ at, ms: ms == null ? null : Math.round(ms), ok: !failed, throttled, n: count });
    if (s.events.length > MAX_EVENTS) s.events.splice(0, s.events.length - MAX_EVENTS);
    s.lastAt = new Date(at).toISOString();
    if (failed) s.lastError = { at: s.lastAt, status, op, message: String(error ?? (status ? `HTTP ${status}` : "failed")).slice(0, 200) };
    else s.lastOkAt = s.lastAt;
    const day = this.#dayRecord(service);
    day.calls += count;
    if (failed) day.errors += 1;
    if (ms != null) day.ms += ms;
    this.#dirty = true;
    if (!QUIET.has(service) || failed) {
      this.#feed.push({ at: s.lastAt, service, op, ok: !failed, ms: ms == null ? null : Math.round(ms), status, n: count });
      if (this.#feed.length > FEED) this.#feed.shift();
    }
    if (failed) this.emit("failure", { service, ...s.lastError });
    this.emit("call", { service, op, ok: !failed, status, ms: ms == null ? null : Math.round(ms), error: failed ? s.lastError.message : null, count });
  }

  /** Counts work a service did without a timed request (messages read from a queue, rows streamed). */
  count(service, count = 1) {
    if (count > 0) this.record(service, { ok: true, count });
  }

  /** AI tokens used by one model call (chat usage or Voice Live response.done usage). */
  tokens(service, usage) {
    if (!usage) return;
    const input = Number(usage.input_tokens ?? usage.prompt_tokens ?? 0) || 0;
    const output = Number(usage.output_tokens ?? usage.completion_tokens ?? 0) || 0;
    const audioIn = Number(usage.input_token_details?.audio_tokens ?? 0) || 0;
    const audioOut = Number(usage.output_token_details?.audio_tokens ?? 0) || 0;
    if (!input && !output) return;
    const day = this.#dayRecord(service);
    day.tokensIn += input;
    day.tokensOut += output;
    day.audioIn += audioIn;
    day.audioOut += audioOut;
    this.#today.tokensByHour[hourOf()] += input + output;
    this.#dirty = true;
  }

  /** A live value (open Voice Live sessions, connected consoles…). */
  gauge(key, value) {
    this.#gauges.set(key, value);
  }

  /** Sessions of a service that are open right now (e.g. Voice Live): +1 when one opens, -1 when it closes. */
  open(service, delta) {
    const s = this.#entry(service);
    s.open = Math.max(0, s.open + delta);
  }

  /** Times an SDK call (no fetch to hook): records success or failure and passes the result or error through. */
  async time(service, op, fn) {
    const started = performance.now();
    try {
      const result = await fn();
      this.record(service, { ok: true, ms: performance.now() - started, op });
      return result;
    } catch (error) {
      const status = error?.statusCode ?? error?.status ?? null;
      this.record(service, { ok: false, ms: performance.now() - started, op, status: typeof status === "number" ? status : null, error: error?.message ?? error });
      throw error;
    }
  }

  #state(s, now) {
    const recent = s.events.filter((e) => now - e.at < 5 * MINUTE);
    if (!recent.length) {
      if (s.lastError && now - Date.parse(s.lastError.at) < 5 * MINUTE) return "down";
      return s.open > 0 ? "ok" : "idle";
    }
    const last3 = recent.slice(-3);
    if (last3.length >= 2 && last3.every((e) => !e.ok)) return "down";
    if (recent.some((e) => !e.ok || e.throttled)) return "degraded";
    return "ok";
  }

  /** Everything the Live architecture view shows, per service and for the whole app. */
  snapshot() {
    const now = Date.now();
    const services = {};
    this.#dayRecord("_");
    for (const [key, s] of this.#services) {
      s.events = s.events.filter((e) => now - e.at < WINDOW_MS);
      const lastMinute = s.events.filter((e) => now - e.at < MINUTE);
      const times = s.events.filter((e) => e.ms != null).map((e) => e.ms).sort((a, b) => a - b);
      const errors = s.events.filter((e) => !e.ok).length;
      const calls = s.events.reduce((sum, e) => sum + e.n, 0);
      const series = Array.from({ length: SERIES }, (_, i) => {
        const from = now - (SERIES - i) * MINUTE;
        const bucket = s.events.filter((e) => e.at >= from && e.at < from + MINUTE);
        return { calls: bucket.reduce((sum, e) => sum + e.n, 0), errors: bucket.filter((e) => !e.ok).length };
      });
      const day = this.#today.services[key] ?? {};
      services[key] = {
        state: this.#state(s, now),
        open: s.open,
        perMinute: lastMinute.reduce((sum, e) => sum + e.n, 0),
        calls15m: calls,
        errors15m: errors,
        errorRate: calls ? round(errors / calls, 3) : 0,
        throttled15m: s.events.filter((e) => e.throttled).length,
        p50: pct(times, 0.5),
        p95: pct(times, 0.95),
        lastAt: s.lastAt,
        lastOkAt: s.lastOkAt,
        lastError: s.lastError,
        series,
        today: { calls: day.calls ?? 0, errors: day.errors ?? 0, tokensIn: day.tokensIn ?? 0, tokensOut: day.tokensOut ?? 0, audioIn: day.audioIn ?? 0, audioOut: day.audioOut ?? 0 },
      };
    }
    for (const [key, day] of Object.entries(this.#today.services)) {
      if (services[key] || key === "_") continue;
      services[key] = { state: "idle", open: 0, perMinute: 0, calls15m: 0, errors15m: 0, errorRate: 0, throttled15m: 0, p50: null, p95: null, lastAt: null, lastOkAt: null, lastError: null, series: Array.from({ length: SERIES }, () => ({ calls: 0, errors: 0 })), today: { calls: day.calls, errors: day.errors, tokensIn: day.tokensIn, tokensOut: day.tokensOut, audioIn: day.audioIn ?? 0, audioOut: day.audioOut ?? 0 } };
    }
    const mem = process.memoryUsage();
    const loopP99 = this.#loop.percentile(99) / 1e6;
    const loopMean = this.#loop.mean / 1e6;
    if (now - this.#loopResetAt > MINUTE) {
      this.#loop.reset();
      this.#loopResetAt = now;
    }
    const tokens = Object.entries(this.#today.services).reduce((sum, [, d]) => sum + (d.tokensIn ?? 0) + (d.tokensOut ?? 0), 0);
    return {
      at: new Date(now).toISOString(),
      day: this.#today.day,
      services,
      gauges: Object.fromEntries(this.#gauges),
      totals: {
        tokensToday: tokens,
        tokensByHour: this.#today.tokensByHour,
        callsToday: Object.values(this.#today.services).reduce((sum, d) => sum + (d.calls ?? 0), 0),
        errorsToday: Object.values(this.#today.services).reduce((sum, d) => sum + (d.errors ?? 0), 0),
      },
      history: this.#history.slice(-30).map(({ services: _s, ...h }) => h),
      feed: this.#feed.slice(-40).reverse(),
      process: {
        cpuPct: round(this.#cpu.pct, 1),
        cpuOfLimitPct: round(this.#cpu.pct / this.#limits.cpus, 1),
        cpus: round(this.#limits.cpus, 2),
        rssMb: Math.round(mem.rss / 1048576),
        heapMb: Math.round(mem.heapUsed / 1048576),
        memoryLimitMb: Math.round(this.#limits.memory / 1048576),
        memoryPct: round((mem.rss / this.#limits.memory) * 100, 1),
        loopDelayMs: round(loopMean, 1),
        loopP99Ms: round(loopP99, 1),
        uptimeSec: Math.round(process.uptime()),
        container: this.#limits.container,
        node: process.version,
        startedAt: this.startedAt,
      },
    };
  }

  /** Today's totals per service (AI tokens, calls), e.g. for the value ledger's AI cost. */
  today() {
    this.#dayRecord("_");
    return structuredClone(this.#today);
  }

  history() {
    return structuredClone(this.#history);
  }

  #persist() {
    if (!this.#dirty) return;
    this.#dirty = false;
    const text = JSON.stringify({ version: 1, savedAt: new Date().toISOString(), today: this.#today, history: this.#history });
    this.#writing = this.#writing
      .then(async () => {
        await fsp.mkdir(path.dirname(FILE), { recursive: true });
        const temp = `${FILE}.${process.pid}.tmp`;
        await fsp.writeFile(temp, text);
        await fsp.rename(temp, FILE);
      })
      .catch((error) => console.error("[telemetry] could not save:", error.message));
  }
}

export const telemetry = new Telemetry();

// Every outgoing HTTPS call to a tracked service is timed; the response passes through untouched.
const originalFetch = globalThis.fetch;
if (originalFetch && !originalFetch.__telemetry) {
  const tracked = async function fetch(input, init) {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input?.url;
    const service = url ? classify(url) : null;
    if (!service) return originalFetch(input, init);
    const started = performance.now();
    try {
      const response = await originalFetch(input, init);
      telemetry.record(service, { ok: response.ok, status: response.status, ms: performance.now() - started, op: opLabel((init?.method ?? "GET").toUpperCase(), url) });
      return response;
    } catch (error) {
      const cause = error?.cause?.code ?? error?.cause?.message ?? error?.name;
      telemetry.record(service, { ok: false, ms: performance.now() - started, op: opLabel((init?.method ?? "GET").toUpperCase(), url), error: `${error?.message ?? error}${cause ? ` (${cause})` : ""}` });
      throw error;
    }
  };
  tracked.__telemetry = true;
  globalThis.fetch = tracked;
}
