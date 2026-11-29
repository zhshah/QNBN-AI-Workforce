// Monitoring & alerts: every service the platform depends on is checked every minute (communications, AI, data,
// business apps, Microsoft Teams, background jobs and the container itself). A service that fails a number of checks in
// a row opens an incident, which closes after a number of good checks, so a passing hiccup alerts nobody. Alert rules
// (Admin › Monitoring & alerts, Global Administrators only) say who is told about which services from which severity,
// on which channels, how often while it lasts, when to keep quiet and whether to send a daily summary; the alerts go
// out through the platform's own channels (email, Teams, SMS, WhatsApp) in the words of Admin › Messages, and every
// delivery is recorded with its incident and in the audit log. The checks are cheap: the services' own status, the app's
// telemetry of its calls, Azure's own view of the resources, and a read-only request to a service only when it is idle.
import { EventEmitter } from "node:events";
import fs from "node:fs/promises";
import path from "node:path";
import { randomBytes } from "node:crypto";
import { performance } from "node:perf_hooks";
import { config } from "./config.js";
import { auditLog } from "./audit-log.js";
import { settings } from "./settings.js";
import { readJson, writeQueue } from "./store.js";
import { telemetry } from "./telemetry.js";
import { getToken, COGNITIVE_SCOPE } from "./azure.js";
import { aiControl } from "./ai-control.js";
import { aiUsage } from "./ai-usage.js";
import { access } from "./access.js";
import { directory } from "./directory.js";
import { cloudHealth } from "./cloud-health.js";
import { AGENTS } from "./personas.js";
import { mailer } from "./mailer.js";
import { sms } from "./sms.js";
import { toE164, whatsapp } from "./whatsapp.js";
import { infobip } from "./infobip.js";
import { teams } from "./teams.js";
import { noticeCard } from "./teams-cards.js";
import { inbound } from "./inbound.js";
import { inbox } from "./inbox.js";
import { designer } from "./designer.js";
import { designerWatch } from "./designer-watch.js";
import { fabric } from "./fabric.js";
import { dynamics } from "./dynamics.js";
import { dynamicsHealth } from "./d365-health.js";
import { autopilot } from "./autopilot.js";
import { industry } from "./industry.js";
import { personOf } from "./human-loop.js";
import { defineMessages, line, paragraphs, templates } from "./message-wording.js";
import { CHANNELS, CHECK_GROUPS, CHECK_LIST, RECIPIENT, monitoringChecks, monitoringRules, ruleProblems } from "./monitoring-settings.js";

// SYSTEM_HEALTH_FILE: another file for the checks' states, the incidents and the deliveries (the tests use a temporary one).
const FILE = process.env.SYSTEM_HEALTH_FILE || path.join(import.meta.dirname, "..", "data", "system-health.json");
const MINUTE = 60_000;
const MAX_INCIDENTS = 200;
const MAX_DELIVERIES = 300;
const MAX_ALERTS = 60;
const MAX_PER_CHANNEL = 25;
const CHECK_TIMEOUT_MS = 25_000;
// Test alerts are few: five in ten minutes, whoever sends them.
const TESTS = { max: 5, windowMs: 10 * MINUTE };
const GROUP = Object.fromEntries(CHECK_GROUPS.map((g) => [g.id, g]));
const CHANNEL_LABEL = Object.fromEntries(CHANNELS.map((c) => [c.value, c.label]));
const RANK = { unknown: 0, off: 0, muted: 0, ok: 1, degraded: 2, down: 3 };
const SENT = new Set(["sent", "delivered", "queued"]);
const EMAIL = /^[^\s@<>()",;:]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$/;
const NOBODY = {
  email: "Nobody this rule names has an email address",
  teams: "Nobody this rule names has a Microsoft Entra ID account Teams can reach",
  sms: "Nobody this rule names has a mobile number",
  whatsapp: "Nobody this rule names has a mobile number",
};

const iso = (ms = Date.now()) => new Date(ms).toISOString();
const clip = (value, max) => String(value ?? "").replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
const bad = (message, status = 400) => Object.assign(new Error(message), { status });
const newId = () => `SI-${randomBytes(3).toString("hex").toUpperCase()}`;
const plural = (n, word, many = `${word}s`) => `${n} ${n === 1 ? word : many}`;
const ms = (v) => (v == null ? null : v >= 1000 ? `${(v / 1000).toFixed(1)} s` : `${Math.round(v)} ms`);
const usd = (v) => `USD ${v >= 100 ? Math.round(v).toLocaleString("en-US") : (Number(v) || 0).toFixed(2)}`;
// Alerts reach people from the hosted app only (as texts and calls do): a copy on a laptop records them without sending,
// unless SYSTEM_HEALTH_ALERTS=on. SYSTEM_HEALTH_ALERTS=off keeps a hosted copy quiet too. A test alert always goes.
const alertsOn = () => (process.env.SYSTEM_HEALTH_ALERTS === "on" ? true : process.env.SYSTEM_HEALTH_ALERTS === "off" ? false : config.hosted);
const base = () => (config.publicHost ? `https://${config.publicHost}` : `http://localhost:${config.port}`);
const link = () => `${base()}/?view=admin&section=${encodeURIComponent("area:monitoring-alerts")}`;

// ---------- time, in the organisation's time zone ----------

const zone = () => config.hotel.timeZone || "Asia/Qatar";
const clockOf = (at) => new Intl.DateTimeFormat("en-GB", { timeZone: zone(), hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(at));
const whenOf = (at) => new Intl.DateTimeFormat("en-GB", { timeZone: zone(), day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(at));
const dayOf = (at) => new Intl.DateTimeFormat("en-CA", { timeZone: zone() }).format(new Date(at));
const toMinutes = (hhmm) => {
  const [h, m] = String(hhmm).split(":").map(Number);
  return h * 60 + m;
};
const minuteOfDay = (at) => toMinutes(clockOf(at));

/** How long something lasted, in words. */
export function duration(span) {
  const m = Math.max(0, span) / MINUTE;
  if (m < 1.5) return "a minute";
  if (m < 90) return `${Math.round(m)} minutes`;
  if (m < 36 * 60) return `${Math.round((m / 60) * 10) / 10} hours`;
  return `${Math.round(m / 1440)} days`;
}

/** Whether a rule keeps quiet now: between its quiet hours (an interruption still alerts). */
export function quiet(rule, now = Date.now()) {
  if (!rule.quietFrom || !rule.quietTo || rule.quietFrom === rule.quietTo) return false;
  const t = minuteOfDay(now);
  const from = toMinutes(rule.quietFrom);
  const to = toMinutes(rule.quietTo);
  return from < to ? t >= from && t < to : t >= from || t < to;
}

/** Whether a rule is about this incident: its service or group (or every service), from its severity up. */
export function covers(rule, incident) {
  const services = new Set(rule.services);
  const about = services.has("all") || services.has(`group:${incident.group}`) || services.has(incident.check);
  return about && (rule.severity === "warning" || incident.severity === "critical");
}

// ---------- what the alerts say (Admin › Messages) ----------

const SHARED_VARS = {
  organisation: ["The organisation's name", "QNBN"],
  product: ["The product's name", "QNBN AI Workforce"],
  link: ["The link to Admin › Monitoring & alerts", "https://workforce.example.com/?view=admin&section=area%3Amonitoring-alerts"],
};
const ALERT_VARS = {
  service: ["The service", "Dynamics 365"],
  group: ["Its group", "Business apps"],
  state: ["interrupted, degraded or working again", "interrupted"],
  severity: ["Critical or Warning", "Critical"],
  detail: ["What the check sees", "Dynamics 365 Customer Service does not answer (the connection times out)"],
  since: ["When it started (the clock)", "14:05"],
  duration: ["How long it lasted, or has lasted so far", "12 minutes"],
  id: ["The incident's reference", "SI-1A2B3C"],
  ...SHARED_VARS,
};
const TEST_VARS = { rule: ["The rule's name", "Critical interruptions"], ...SHARED_VARS };
const SUMMARY_VARS = {
  overall: ["All services working, or how many incidents are open", "1 incident open"],
  opened: ["Incidents opened in the last 24 hours", "3"],
  recovered: ["Incidents recovered in the last 24 hours", "2"],
  open: ["Incidents still open", "1"],
  day: ["The day and time of the summary", "27 Nov 08:00"],
  ...SHARED_VARS,
};

export const monitoringMessages = defineMessages({
  id: "messages.monitoring",
  title: "Monitoring alerts",
  description: "The alerts Monitoring & alerts sends when a service of the platform is interrupted, degraded or working again, its test alerts and the daily summary: by email, in Microsoft Teams, by SMS and on WhatsApp.",
  fields: [
    ...templates(ALERT_VARS, [
      { key: "subject", label: "Alert: email subject", max: 200, required: true, default: "[{{severity}}] {{service}} is {{state}} · {{product}}" },
      { key: "reminderSubject", label: "Reminder: email subject", max: 200, required: true, default: "[{{severity}}] Still {{state}}: {{service}} · {{product}}" },
      { key: "body", label: "Alert: email", required: true, default: "{{service}} ({{group}}) has been {{state}} since {{since}}.\nWhat the check sees: {{detail}}\nMonitoring & alerts shows every service, and acknowledging the incident there stops the reminders: {{link}}" },
      { key: "text", label: "Alert: SMS and WhatsApp", max: 400, required: true, default: "{{product}}: {{service}} is {{state}} since {{since}} ({{severity}}). {{detail}} {{link}}" },
      { key: "teams", label: "Alert: Teams notification", max: 200, required: true, default: "{{severity}}: {{service}} is {{state}}" },
      { key: "recoverySubject", label: "Recovery: email subject", max: 200, required: true, default: "[Recovered] {{service}} is working again · {{product}}" },
      { key: "recoveryBody", label: "Recovery: email", required: true, default: "{{service}} ({{group}}) is working again after {{duration}}.\nWhat the check sees now: {{detail}}" },
      { key: "recoveryText", label: "Recovery: SMS and WhatsApp", max: 400, required: true, default: "{{product}}: {{service}} is working again after {{duration}}." },
    ]),
    ...templates(TEST_VARS, [
      { key: "testSubject", label: "Test alert: email subject", max: 200, required: true, default: "Test alert from {{product}}" },
      { key: "testBody", label: "Test alert: email and Teams", required: true, default: "This is a test of the alert rule “{{rule}}”: it shows that its alerts reach you. Nothing is interrupted." },
      { key: "testText", label: "Test alert: SMS and WhatsApp", max: 400, required: true, default: '{{product}}: a test of the alert rule "{{rule}}". Nothing is interrupted.' },
    ]),
    ...templates(SUMMARY_VARS, [
      { key: "summarySubject", label: "Daily summary: email subject", max: 200, required: true, default: "{{product}} daily health summary: {{overall}}" },
      { key: "summaryBody", label: "Daily summary: email and Teams", required: true, default: "In the last 24 hours {{opened}} incidents opened and {{recovered}} recovered; {{open}} still open.\nMonitoring & alerts: {{link}}" },
      { key: "summaryText", label: "Daily summary: SMS and WhatsApp", max: 400, required: true, default: "{{product}} health: {{overall}}. In 24 hours {{opened}} incidents opened and {{recovered}} recovered. {{link}}" },
    ]),
  ],
});

// ---------- the checks ----------

const result = (state, detail, latencyMs = null) => ({ state, detail, latencyMs });
const ok = (detail, latencyMs) => result("ok", detail, latencyMs);
const off = (detail) => result("off", detail);
const degraded = (detail, latencyMs) => result("degraded", detail, latencyMs);
const down = (detail, latencyMs) => result("down", detail, latencyMs);

/** A service's calls in the app's telemetry: the last five minutes, its latency (p95) and its last failure. */
function traffic(ctx, keys) {
  const list = keys.map((k) => ctx.t.services[k]).filter(Boolean);
  let calls = 0;
  let errors = 0;
  for (const s of list) {
    for (const b of s.series.slice(-5)) {
      calls += b.calls;
      errors += b.errors;
    }
  }
  const lastError = list.map((s) => s.lastError).filter(Boolean).sort((a, b) => String(b.at).localeCompare(String(a.at)))[0] ?? null;
  const p95 = list.map((s) => s.p95).filter((v) => v != null);
  return {
    calls,
    errors,
    rate: calls ? errors / calls : 0,
    down: list.some((s) => s.state === "down"),
    throttled: list.reduce((n, s) => n + (s.throttled15m ?? 0), 0),
    p95: p95.length ? Math.max(...p95) : null,
    lastError,
    recent: list.some((s) => s.lastAt && ctx.now - Date.parse(s.lastAt) < 15 * MINUTE),
    open: list.reduce((n, s) => n + (s.open ?? 0), 0),
  };
}

/** What the calls say: down when the last ones failed, degraded when too many of them did (null: nothing wrong). */
function judge(tr, s) {
  const why = tr.lastError ? `: ${clip(tr.lastError.message, 140)}` : "";
  if (tr.down && tr.errors >= 2) return down(`The last calls failed${why}`, tr.p95);
  if (tr.errors >= 3 && tr.rate * 100 >= s.errorRatePct) return degraded(`${tr.errors} of ${tr.calls} calls failed in the last 5 minutes${why}`, tr.p95);
  if (tr.throttled >= 5) return degraded(`Throttled ${tr.throttled} times in the last 15 minutes (HTTP 429)`, tr.p95);
  return null;
}

/** What Azure says about the resources behind a node of the Live architecture (null: nothing wrong, or not read). */
function azureVerdict(nodeId, { stopped = true } = {}) {
  const resources = cloudHealth.forNode(nodeId);
  const unavailable = resources.find((r) => r.health?.state === "Unavailable");
  if (unavailable) return down(`Azure Resource Health: ${unavailable.name} is unavailable${unavailable.health.summary ? ` (${clip(unavailable.health.summary, 140)})` : ""}`);
  const halted = stopped ? resources.find((r) => r.state && !r.state.ok && /paused|stopped|suspended|disabled|failed/i.test(r.state.label)) : null;
  if (halted) return down(`${halted.name} is ${halted.state.label.toLowerCase()} in Azure`);
  const weak = resources.find((r) => r.health?.state === "Degraded");
  if (weak) return degraded(`Azure Resource Health: ${weak.name} is degraded${weak.health.summary ? ` (${clip(weak.health.summary, 140)})` : ""}`);
  const firing = resources.flatMap((r) => r.alerts.firing.map((a) => ({ r, a }))).find(({ a }) => a.severity === "Sev0" || a.severity === "Sev1");
  if (firing) return degraded(`Azure Monitor alert firing on ${firing.r.name}: ${firing.a.name}`);
  return null;
}

/**
 * A service the agents call: judged by those calls and by Azure; an idle one (no call in five minutes) is asked with a
 * read-only request, at most every few minutes. Azure's word that it is down counts only while its calls fail too.
 */
async function service(ctx, id, { keys, node = null, probe = null, stopped = true }) {
  const tr = traffic(ctx, keys);
  const azure = node ? azureVerdict(node, { stopped }) : null;
  const working = tr.calls > 0 && tr.errors === 0;
  if (azure?.state === "down" && !working) return { ...azure, latencyMs: tr.p95 };
  const verdict = judge(tr, ctx.s);
  if (verdict) return verdict;
  if (azure) return degraded(azure.detail, tr.p95);
  if (!tr.calls && probe) {
    const answer = await ctx.probe(id, probe);
    if (answer) return answer;
  }
  return ok(tr.calls ? `${plural(tr.calls, "call")} in the last 5 minutes${tr.p95 != null ? ` · p95 ${ms(tr.p95)}` : ""}` : tr.recent ? "No calls in the last 5 minutes" : "No calls in the last 15 minutes", tr.p95);
}

/** A read-only request to a service with the app's identity: does it answer, and accept the identity? */
async function httpProbe(what, url, scope = COGNITIVE_SCOPE) {
  const What = what.charAt(0).toUpperCase() + what.slice(1);
  let token;
  try {
    token = await getToken(scope);
  } catch (error) {
    return down(`The app could not sign in to Azure for ${what}: ${clip(error.message, 140)}`);
  }
  const started = performance.now();
  let response;
  try {
    response = await fetch(url, { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(15_000) });
  } catch (error) {
    const cause = error?.cause?.code ?? error?.name ?? null;
    return down(`${What} does not answer${cause ? ` (${cause})` : `: ${clip(error.message, 120)}`}`, Math.round(performance.now() - started));
  }
  await response.text().catch(() => "");
  const took = Math.round(performance.now() - started);
  if (response.status === 401 || response.status === 403) return degraded(`${What} refuses the app's identity (HTTP ${response.status})`, took);
  if (response.status === 429) return degraded(`${What} is throttling the app (HTTP 429)`, took);
  if (response.status >= 500) return down(`${What} answers HTTP ${response.status}`, took);
  return ok(`Idle: asked at ${clockOf(Date.now())}, answers in ${ms(took)}`, took);
}

/** The app's data folder takes a write (a tiny file, removed at once). */
async function probeDataFolder() {
  const file = path.join(path.dirname(FILE), `.health-probe-${process.pid}`);
  const started = performance.now();
  try {
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, iso());
    await fs.rm(file, { force: true });
  } catch (error) {
    return down(`The app cannot save its data: ${clip(error.code ?? error.message, 140)}`);
  }
  const took = Math.round(performance.now() - started);
  return took > 5000 ? degraded(`Saving is slow: ${ms(took)} for a small file`, took) : ok(`Writable (${ms(took)})`, took);
}

async function probeSearch() {
  try {
    const { documentCount } = await import("./knowledge.js");
    const started = performance.now();
    const n = await documentCount();
    const took = Math.round(performance.now() - started);
    return n > 0 ? ok(`Idle: ${plural(n, "document")} in the index ${config.search.index}`, took) : degraded(`The index ${config.search.index} has no documents: answers come without knowledge`, took);
  } catch (error) {
    const status = error?.statusCode ?? error?.status;
    return status === 401 || status === 403 ? degraded(`Azure AI Search refuses the app's identity (HTTP ${status})`) : down(`Azure AI Search does not answer: ${clip(error.message, 140)}`);
  }
}

const switchedOff = "Switched off (Admin › Communications)";
// Why a part of the app waits for AI (Admin › AI control center), in the AI limits check's words.
const AI_WAIT = { paused: "paused", budget: "this month's AI budget is spent", "daily-cap": "its daily token cap is used", "daily-total": "the daily cap for every part is used" };

/** Every check by its ID (server/monitoring-settings.js lists them): (ctx) → { state, detail, latencyMs }. */
export const CHECKS = {
  // ---- Communications ----
  async calls(ctx) {
    if (!config.acs.callerId) return off("No phone number yet: the agents' calls are AI rehearsals");
    if (!config.hosted) return off("Calls need the app's public address (PUBLIC_HOSTNAME)");
    const r = await service(ctx, "calls", { keys: ["acs-calls"], node: "acs-calls" });
    if (r.state !== "ok") return r;
    const line = inbound.status;
    if (line.enabled && line.error) return degraded(`Incoming calls are not answered: ${clip(line.error, 160)}`, r.latencyMs);
    return { ...r, detail: `Calls from ${config.acs.callerId}${line.enabled ? (line.listening ? ", incoming calls answered" : ", the incoming-calls line is starting") : ""} · ${r.detail}` };
  },
  async sms(ctx) {
    if (config.sms.enabled === false) return off(switchedOff);
    const mc = config.sms.messagingConnect ?? {};
    const lines = [config.sms.from && "ACS", infobip.smsAvailable && "Infobip", mc.from && mc.apiKey && "Messaging Connect"].filter(Boolean);
    if (!lines.length) return off("No number to text from yet");
    if (!config.hosted) return off("Texts need the app's public address (PUBLIC_HOSTNAME)");
    const r = await service(ctx, "sms", { keys: ["acs-sms", "infobip-sms"], node: "acs-messaging" });
    if (r.state !== "ok") return r;
    if (config.sms.eventsQueue && sms.status.error) return degraded(`Incoming texts and delivery reports are not received: ${clip(sms.status.error, 160)}`, r.latencyMs);
    return { ...r, detail: `Through ${lines.join(" and ")} · ${r.detail}` };
  },
  async whatsapp(ctx) {
    if (config.whatsapp.enabled === false) return off(switchedOff);
    const line = whatsapp.provider;
    if (!line) return off(config.whatsapp.number ? `Not connected yet: the first WhatsApp message to ${config.whatsapp.number} connects it` : "No WhatsApp line yet");
    if (!config.hosted) return off("Messages need the app's public address (PUBLIC_HOSTNAME)");
    const r = await service(ctx, "whatsapp", { keys: line === "infobip" ? ["infobip-whatsapp"] : ["acs-whatsapp"], node: line === "infobip" ? null : "acs-messaging" });
    if (r.state !== "ok") return r;
    if (line === "acs" && config.whatsapp.eventsQueue && whatsapp.status.error) return degraded(`Incoming messages are not received: ${clip(whatsapp.status.error, 160)}`, r.latencyMs);
    return { ...r, detail: `Through ${line === "infobip" ? "Infobip" : "Azure Communication Services"} · ${r.detail}` };
  },
  async email(ctx) {
    if (config.email.enabled === false) return off(switchedOff);
    if (!mailer.ready) return off("No sender or mailbox yet");
    const mailbox = config.email.mailbox;
    const exchange = mailer.exchange();
    const emails = mailer.list();
    const queued = emails.filter((e) => e.status === "queued");
    const oldest = queued.reduce((first, e) => (!first || Date.parse(e.queuedAt ?? e.createdAt) < Date.parse(first.queuedAt ?? first.createdAt) ? e : first), null);
    const waited = oldest ? (ctx.now - Date.parse(oldest.queuedAt ?? oldest.createdAt)) / MINUTE : 0;
    const failed = emails.filter((e) => e.status === "failed" && ctx.now - Date.parse(e.createdAt) < 15 * MINUTE).length;
    const waiting = queued.length ? `: ${plural(queued.length, "email waits", "emails wait")} in the outbox` : "";
    if (mailbox && exchange.state === "denied") return down(`Exchange Online does not let the app send from ${mailbox}${waiting}`);
    if (mailbox && exchange.state === "checking" && process.uptime() > 600) return degraded(`Still checking that Exchange Online lets the app send from ${mailbox}`);
    const r = await service(ctx, "email", { keys: mailbox ? [] : ["acs-email"], node: mailbox ? null : "acs-email" });
    if (r.state !== "ok") return r;
    const limited = queued.some((e) => /limit reached/i.test(e.reason ?? ""));
    if (waited >= 60 && !limited) return down(`${plural(queued.length, "email has", "emails have")} waited up to ${Math.round(waited)} minutes in the outbox${oldest?.reason ? `: ${clip(oldest.reason, 120)}` : ""}`);
    if (waited >= 15) return degraded(`${plural(queued.length, "email waits", "emails wait")} in the outbox, the oldest for ${Math.round(waited)} minutes${limited ? ": the sending limit is reached" : ""}`);
    if (failed >= 3) return degraded(`${plural(failed, "email")} could not be sent in the last 15 minutes`);
    return ok(`From ${mailbox ? `${mailbox} (Exchange Online)` : `${config.email.sender} (ACS Email)`}${queued.length ? ` · ${queued.length} in the outbox` : ""}`, r.latencyMs);
  },
  // ---- AI ----
  async voicelive(ctx) {
    const r = await service(ctx, "voicelive", { keys: ["voicelive"], node: "voicelive", probe: () => httpProbe("Voice Live's AI resource", `${config.voiceLive.endpoint}/openai/v1/models`) });
    const open = traffic(ctx, ["voicelive"]).open;
    return r.state === "ok" && open ? { ...r, detail: `${plural(open, "session")} open · ${r.detail}` } : r;
  },
  async chat(ctx) {
    if (!config.chat.deployment) return off("No chat model deployment is set (CHAT_DEPLOYMENT)");
    return service(ctx, "chat", { keys: ["openai"], node: "openai", probe: () => httpProbe("the chat model's AI resource", `${config.chat.endpoint}/openai/v1/models`) });
  },
  async embeddings(ctx) {
    if (!config.embeddings.deployment) return off("No embeddings deployment is set");
    return service(ctx, "embeddings", { keys: ["embeddings"], node: "embeddings", probe: () => httpProbe("the embeddings' AI resource", `${config.embeddings.endpoint}/openai/v1/models`) });
  },
  search: (ctx) => service(ctx, "search", { keys: ["search"], node: "search", probe: probeSearch }),
  async docintel(ctx) {
    if (!config.docIntel.endpoint) return off("Not set up");
    return service(ctx, "docintel", { keys: ["docintel"], node: "docintel", probe: () => httpProbe("Document Intelligence", `${config.docIntel.endpoint}/documentintelligence/documentModels/prebuilt-idDocument?api-version=${config.docIntel.apiVersion}`) });
  },
  // Admin › AI control center: this month's spend against the budget, and the parts of the app that wait.
  "ai-spend"() {
    const b = aiControl.budget();
    if (b.state === "none") return ok(`No monthly budget set · ${usd(b.spentUsd)} so far this month`);
    const spent = `${usd(b.spentUsd)} of ${usd(b.monthlyUsd)} this month (${Math.round(b.pct)}%)`;
    if (b.state === "reached") {
      const then = { pause: "the parts that aren't essential wait until next month", economy: "the parts that aren't essential use the economy model" }[b.atLimit] ?? "everything carries on";
      return b.atLimit === "pause" ? down(`The month's AI budget is spent: ${spent} · ${then}`) : degraded(`The month's AI budget is spent: ${spent} · ${then}`);
    }
    if (b.state === "warning") return degraded(`${spent}, heading for ${usd(b.forecastUsd)}`);
    return ok(`${spent} · heading for ${usd(b.forecastUsd)}`);
  },
  "ai-limits"(ctx) {
    const c = aiControl.controls();
    if (c.pauseAll) return down(`AI is paused for every part that isn't essential${c.pauseNote ? `: ${clip(c.pauseNote, 160)}` : ""}`);
    // A part switched off in Workloads is a setting, not a limit: it is named, not alerted on.
    const blocked = aiControl.blockedNow();
    const waiting = blocked.filter((x) => x.reason !== "off");
    if (waiting.length) return degraded(`${plural(waiting.length, "part waits", "parts wait")}: ${waiting.slice(0, 3).map((x) => `${x.label} (${AI_WAIT[x.reason] ?? x.reason})`).join(" · ")}${waiting.length > 3 ? " · …" : ""}`);
    const since = iso(ctx.now - 15 * MINUTE);
    const metered = aiUsage.recent({ limit: 5_000, since }).reduce((n, x) => n + (x.throttles || (x.status === "throttled" ? 1 : 0)), 0);
    const throttled = Math.max(metered, traffic(ctx, ["openai", "embeddings"]).throttled);
    if (throttled >= 5) return degraded(`AI calls were throttled ${throttled} times in the last 15 minutes (HTTP 429)`);
    const disabled = blocked.length;
    return ok(`Every part may use AI${disabled ? ` · ${plural(disabled, "part")} switched off in Workloads` : ""}`);
  },
  // ---- Data ----
  async sql(ctx) {
    if (!designer.configured) return off("Not set up: the Designer keeps its data in the app");
    const st = designer.status;
    if (st.source === "sql") {
      const tr = traffic(ctx, ["sql"]);
      // A serverless database pauses when idle and wakes on the next request: paused is not an interruption.
      const verdict = judge(tr, ctx.s) ?? azureVerdict("sql", { stopped: false });
      return verdict ? { ...verdict, latencyMs: tr.p95 } : ok(`Connected to ${st.database ?? config.designer.sqlDatabase}${tr.calls ? ` · ${plural(tr.calls, "request")} in 5 minutes` : ""}`, tr.p95);
    }
    if (st.connecting) return process.uptime() < 300 ? ok("Connecting to Azure SQL…") : degraded("Still connecting to Azure SQL");
    return down(`Not connected${st.error ? `: ${clip(st.error, 160)}` : ""} (the Designer works from its saved copy)`);
  },
  async storage(ctx) {
    const azure = azureVerdict("files");
    if (azure?.state === "down") return azure;
    const probe = await ctx.probe("storage", probeDataFolder);
    if (probe.state !== "ok") return probe;
    const tr = traffic(ctx, ["files"]);
    if (tr.errors) return degraded(`${plural(tr.errors, "save")} failed in the last 5 minutes${tr.lastError ? `: ${clip(tr.lastError.message, 140)}` : ""}`, tr.p95);
    if (azure) return degraded(azure.detail, probe.latencyMs);
    return ok(`${probe.detail}${tr.calls ? ` · ${plural(tr.calls, "save")} in 5 minutes` : ""}`, probe.latencyMs);
  },
  async fabric(ctx) {
    if (!fabric.enabled) return off("Not set up (Admin › Integrations)");
    return service(ctx, "fabric", { keys: ["fabric-query"], node: "fabric" });
  },
  // ---- Business apps ----
  async dynamics(ctx) {
    if (!dynamics.enabled) return off("Not set up (Admin › Integrations)");
    const health = dynamicsHealth.view();
    if (health.state === "reconnecting") {
      const away = health.environments.filter((e) => e.state === "reconnecting").map((e) => e.roles).join(", ");
      return down(`${away || "Dynamics 365"} does not answer${health.reason ? ` (${health.reason})` : ""}${health.waiting ? `: ${plural(health.waiting, "change waits", "changes wait")} to sync` : ""}`);
    }
    const tr = traffic(ctx, ["d365", "d365-sales", "d365-service", "d365-cc"]);
    const verdict = judge(tr, ctx.s);
    if (verdict) return verdict;
    const environments = Object.values(dynamics.status?.()?.environments ?? {}).filter(Boolean);
    const failing = environments.filter((e) => e.ok === false);
    if (failing.length) return degraded(failing.map((e) => `${e.label ?? "Dynamics 365"}: ${clip(e.error ?? "not answering", 120)}`).join(" · "), tr.p95);
    const n = environments.length || health.environments.length;
    return ok(`${plural(n, "environment")} connected${tr.calls ? ` · ${plural(tr.calls, "request")} in 5 minutes` : ""}`, tr.p95);
  },
  graph: (ctx) => service(ctx, "graph", { keys: ["m365"] }),
  // ---- Microsoft Teams ----
  async teams(ctx) {
    if (!teams.enabled) return off(config.teams.botId ? "Teams needs the app's public address (PUBLIC_HOSTNAME)" : "Not set up");
    const r = await service(ctx, "teams", { keys: ["teams"] });
    if (r.state !== "ok") return r;
    const people = teams.teamsPeople().length;
    return { ...r, detail: `${plural(people, "person has", "people have")} the app · ${r.detail}` };
  },
  // ---- Background jobs ----
  autopilot: () => (autopilot.enabled ? ok("On: the agents act on the day's signals") : off("Off (a customer's deployment runs without it)")),
  inbox(ctx) {
    const st = inbox.status();
    if (!st.reading) return off(st.mailbox ? "Reading the mailbox is off (Admin › Organisation)" : "No mailbox to read");
    if (st.state === "error") return down(`The mailbox could not be read: ${clip(st.it ?? st.text, 160)}`);
    if (st.state === "waiting") return degraded(`Exchange Online has not allowed the app to read ${st.mailbox} yet`);
    if (st.state === "checking") return process.uptime() < 600 ? ok(st.text) : degraded("Still checking the mailbox");
    const last = st.checkedAt ? (ctx.now - Date.parse(st.checkedAt)) / MINUTE : null;
    if (last != null && last > 10) return degraded(`The mailbox was last read ${Math.round(last)} minutes ago (every minute normally)`);
    return ok(`Read ${st.checkedAt ? `at ${clockOf(st.checkedAt)}` : "every minute"} · ${plural(st.today ?? 0, "email")} today`);
  },
  "designer-watch"(ctx) {
    const armed = designerWatch.armed();
    if (!armed.length) return off("No record trigger is armed");
    const looks = armed.map((s) => ({ s, st: designerWatch.status(s) }));
    const failing = looks.filter((x) => x.st?.error);
    if (failing.length) return degraded(`${failing.length} of ${plural(armed.length, "record trigger")} could not read their list: ${clip(failing[0].st.error, 140)}`);
    const late = looks.filter((x) => x.st?.lastAt && ctx.now - Date.parse(x.st.lastAt) > ((x.s.trigger.record.every ?? 60) * 3 + 5) * MINUTE);
    if (late.length) return degraded(`${plural(late.length, "record trigger has", "record triggers have")} not looked at their list for longer than three times their schedule`);
    return ok(`${plural(armed.length, "record trigger")} armed`);
  },
  async handover(ctx) {
    if (industry.active().id !== "telecom") return off("The telecom edition's shift handover");
    const { shiftHandover, slotAt } = await import("./noc/handover.js");
    const slot = slotAt(ctx.now);
    const late = ctx.now - slot.at;
    const list = shiftHandover.list();
    if (!list.some((h) => h.slot?.key === slot.key) && late > 20 * MINUTE && late < 6 * 60 * MINUTE) return degraded(`The ${clockOf(slot.at)} handover was not written`);
    const latest = list[0];
    const failed = latest?.delivery ? Object.entries(latest.delivery).filter(([, status]) => status === "failed" || status === "not-sent").map(([channel]) => (channel === "teams" ? "Teams" : channel)) : [];
    if (failed.length && ctx.now - Date.parse(latest.createdAt) < 12 * 60 * MINUTE) return degraded(`The ${clockOf(latest.createdAt)} handover was not delivered by ${failed.join(" or ")}`);
    return ok(latest ? `Last handover at ${whenOf(latest.createdAt)}` : "No handover written yet");
  },
  "directory-sync"(ctx) {
    const st = directory.status();
    if (!st.autoSync) return off("The hourly sync needs the app's public address (PUBLIC_HOSTNAME)");
    if (st.lastAttempt && !st.lastAttempt.ok) return degraded(clip(st.lastAttempt.message, 220));
    if (st.autoSync.nextAt && ctx.now - Date.parse(st.autoSync.nextAt) > 15 * MINUTE) return degraded("The hourly sync is overdue");
    return ok(st.syncedAt ? `Synced ${whenOf(st.syncedAt)} · ${plural(st.users, "user")}, ${plural(st.groups, "group")}` : "Waiting for the first sync");
  },
  "fabric-stream"(ctx) {
    if (!fabric.enabled) return off("Not set up (Admin › Integrations)");
    const st = fabric.stats;
    if (st.lastErrorAt && ctx.now - Date.parse(st.lastErrorAt) < 5 * MINUTE && (!st.lastAt || st.lastErrorAt > st.lastAt)) return down(`Streaming to Microsoft Fabric fails: ${clip(st.lastError, 160)}`);
    if (st.queued > 5000) return degraded(`${st.queued} rows wait to be streamed`);
    return ok(`${plural(st.today?.rows ?? 0, "row")} streamed today${st.lastAt ? ` · last at ${clockOf(st.lastAt)}` : ""}`, st.lastMs ?? null);
  },
  // ---- Platform ----
  cpu(ctx) {
    const p = ctx.t.process;
    const value = p.cpuOfLimitPct ?? 0;
    const text = `${value}% of ${p.cpus} vCPU`;
    return value >= ctx.s.cpuPct ? degraded(text) : ok(text);
  },
  memory(ctx) {
    const p = ctx.t.process;
    const value = p.memoryPct ?? 0;
    const text = `${p.rssMb} MB of ${p.memoryLimitMb} MB (${value}%)`;
    return value >= 98 ? down(text) : value >= ctx.s.memoryPct ? degraded(text) : ok(text);
  },
  "event-loop"(ctx) {
    const p = ctx.t.process;
    const value = p.loopP99Ms ?? 0;
    const text = `p99 ${value} ms · mean ${Number.isFinite(p.loopDelayMs) ? p.loopDelayMs : 0} ms`;
    return value >= ctx.s.loopMs * 10 ? down(text) : value >= ctx.s.loopMs ? degraded(text) : ok(text);
  },
  restarts(ctx) {
    const starts = ctx.starts.map((at) => Date.parse(at)).filter(Number.isFinite);
    const hour = starts.filter((t) => ctx.now - t < 60 * MINUTE).length;
    const day = Math.max(0, starts.filter((t) => ctx.now - t < 24 * 60 * MINUTE).length - 1);
    const azure = cloudHealth.resource("app")?.metrics?.values?.RestartCount?.day ?? null;
    if (hour >= 3) return degraded(`Started ${hour} times in the last hour: the container may be crashing`);
    if (azure != null && azure >= 5) return degraded(`Azure counted ${azure} container restarts in 24 hours`);
    return ok(`Up since ${whenOf(telemetry.startedAt)} · ${plural(day, "restart")} in 24 hours${azure != null ? ` (Azure: ${azure})` : ""}`);
  },
  azure() {
    const s = cloudHealth.summary();
    if (!s.watching) return off("Not watched (Azure resources watched, below)");
    if (!s.resources) return s.discovery?.error ? degraded(`Azure could not be read: ${clip(s.discovery.error, 160)}`) : off(s.discovery?.at ? "No Azure resource of this deployment was found" : "Not read yet");
    if (s.unavailable.length) return down(`${s.unavailable.map((r) => r.name).join(", ")}: unavailable (Azure Resource Health)`);
    if (s.degraded.length) return degraded(s.degraded.map((r) => `${r.name} (${r.summary ?? "degraded"})`).join(", "));
    const severe = s.firing.filter((a) => a.severity === "Sev0" || a.severity === "Sev1");
    if (severe.length) return degraded(`Azure Monitor alert firing: ${severe.map((a) => `${a.name} on ${a.targetName}`).join(", ")}`);
    if (s.error) return degraded(`Azure could not be read: ${clip(s.error, 160)}`);
    return ok(`${plural(s.resources, "resource")}${s.groups.length ? ` in ${plural(s.groups.length, "resource group")}` : ""} · ${s.health.Available} of ${s.healthCovered} available (Azure Resource Health)`);
  },
};

const blank = () => ({ version: 1, lastRunAt: null, checks: {}, incidents: [], deliveries: [], starts: [], summaries: {} });

/** A test alert's rule, as sent from the console (it may not be saved yet): only who, how and its name matter. */
function testRuleFrom(input) {
  const r = input && typeof input === "object" && !Array.isArray(input) ? input : {};
  const recipients = Array.isArray(r.recipients) ? [...new Set(r.recipients.map((x) => String(x).trim()))].filter((x) => RECIPIENT.test(x)) : [];
  const channels = Array.isArray(r.channels) ? [...new Set(r.channels.map(String))].filter((c) => CHANNEL_LABEL[c]) : [];
  if (!recipients.length) throw bad("Choose who the rule alerts first");
  if (recipients.length > 30) throw bad("A rule alerts 30 recipients at most");
  if (!channels.length) throw bad("Choose at least one channel first");
  return { name: clip(r.name, 60) || "Unnamed rule", recipients, channels };
}

class SystemHealth extends EventEmitter {
  #data = blank();
  #write = writeQueue(FILE, "system-health");
  #loaded = false;
  #ready = Promise.resolve();
  #started = false;
  #timer = null;
  #running = null;
  #probes = new Map();
  #tests = [];
  #manualAt = 0;
  #admins = { at: 0, list: [] };
  #signature = "";

  /** How each channel sends one alert to one recipient: { ok, detail, ref } (a test replaces them). */
  senders = {
    email: async (to, m) => {
      if (config.email.enabled === false) return { ok: false, detail: "Email is switched off (Admin › Communications)" };
      if (!mailer.ready) return { ok: false, detail: "No sender or mailbox is set up" };
      const e = await mailer.send({ agentKey: AGENTS.it ? "it" : null, to: { key: null, name: to.name, role: to.role ?? null, email: to.address, realEmail: to.address }, kind: "system-alert", subject: m.subject, heading: m.heading, subheading: m.subheading, blocks: m.blocks });
      const sent = ["sent", "queued"].includes(e?.status);
      return { ok: sent, detail: sent ? `Emailed ${e.deliveredTo ?? to.address}${e.status === "queued" ? " (in the outbox)" : ""}` : (e?.reason ?? `Not sent (${e?.status ?? "no record"})`), ref: e?.id ?? null };
    },
    teams: async (to, m) => {
      if (!teams.enabled) return { ok: false, detail: "Microsoft Teams is not set up (Admin › Microsoft Teams)" };
      const r = await teams.sendCardTo(to.identity, noticeCard(teams.cardContext(), m.card), m.teamsSummary);
      return r.ok ? { ok: true, detail: "A card in their chat with the app", ref: r.copy?.activityId ?? null } : { ok: false, detail: r.reason ?? "Teams did not accept the card" };
    },
    sms: (to, m) => this.#text(sms, to, m),
    whatsapp: (to, m) => this.#text(whatsapp, to, m),
  };

  async #text(channel, to, m) {
    const r = await channel.send({ to: to.phone, text: m.text, kind: "system-alert", author: "system", name: to.name, role: to.role ?? null });
    const sent = SENT.has(r?.status);
    return { ok: sent, detail: sent ? `Sent to ${to.phone}` : (r?.reason ?? `Not sent (${r?.status ?? "no record"})`), ref: r?.id ?? null };
  }

  /** Reads the checks' states and the incidents; records this start (the restarts check counts them). */
  async load() {
    if (this.#loaded) return;
    this.#loaded = true;
    const data = await readJson(FILE).catch(() => null);
    if (data?.version === 1) this.#data = { ...blank(), ...data, checks: data.checks ?? {}, incidents: data.incidents ?? [], deliveries: data.deliveries ?? [], starts: data.starts ?? [], summaries: data.summaries ?? {} };
    const weekAgo = Date.now() - 7 * 24 * 60 * MINUTE;
    this.#data.starts = [...this.#data.starts.filter((at) => Date.parse(at) > weekAgo && at !== telemetry.startedAt), telemetry.startedAt].slice(-100);
    this.#save();
  }

  /** The checks run every minute (Admin sets how often), the first a minute after the app starts. */
  start({ delayMs = 60_000 } = {}) {
    if (this.#started) return;
    this.#started = true;
    this.#ready = this.load().catch((error) => console.error("[monitoring] could not read its file:", error.message));
    settings.on("change", ({ id }) => {
      if (String(id).startsWith("monitoring.")) this.#changed(true);
    });
    const loop = async () => {
      await this.run().catch((error) => console.error("[monitoring] the checks failed:", error.message));
      this.#timer = setTimeout(loop, monitoringChecks.value("intervalSeconds") * 1000);
      this.#timer.unref?.();
    };
    this.#timer = setTimeout(loop, delayMs);
    this.#timer.unref?.();
  }

  #save() {
    return this.#write(JSON.stringify(this.#data));
  }

  /** Saves, and tells every console when the summary or an incident changed (or `always`). */
  #changed(always = false) {
    this.#save();
    const summary = this.summary();
    const signature = JSON.stringify([summary, this.#data.incidents.slice(0, 20).map((i) => [i.id, i.status, i.severity, Boolean(i.acknowledged)])]);
    if (always || signature !== this.#signature) {
      this.#signature = signature;
      this.emit("change", summary);
    }
  }

  async #probe(id, fn, ctx) {
    const last = this.#probes.get(id);
    if (last && !ctx.force && ctx.now - last.at < ctx.s.probeMinutes * MINUTE) return last.result;
    const answer = await fn().catch((error) => down(clip(error.message, 200)));
    this.#probes.set(id, { at: ctx.now, result: answer });
    return answer;
  }

  /** Runs every check now, opens and closes incidents, and sends what the rules say. */
  run({ force = false } = {}) {
    this.#running ??= (async () => {
      await this.#ready;
      const now = Date.now();
      const ctx = { now, force, s: monitoringChecks.get(), t: telemetry.snapshot(), starts: this.#data.starts };
      ctx.probe = (id, fn) => this.#probe(id, fn, ctx);
      const results = {};
      await Promise.all(
        CHECK_LIST.map(async (c) => {
          let timer;
          try {
            const timeout = new Promise((_, reject) => (timer = setTimeout(() => reject(new Error("no answer in 25 seconds")), CHECK_TIMEOUT_MS)));
            results[c.id] = await Promise.race([Promise.resolve(CHECKS[c.id](ctx)), timeout]);
          } catch (error) {
            results[c.id] = degraded(`The check itself failed: ${clip(error.message, 160)}`);
          } finally {
            clearTimeout(timer);
          }
        }),
      );
      await this.#observe(results, now);
    })().finally(() => (this.#running = null));
    return this.#running;
  }

  /** "Check now" in Admin: every check at once, idle services asked again (at most every half minute). */
  async checkNow() {
    const force = Date.now() - this.#manualAt > 30_000;
    if (force) this.#manualAt = Date.now();
    await this.run({ force });
    return this.view();
  }

  /** Takes check results ({ id: { state, detail, latencyMs } }) as if the checks had just run (the tests feed it). */
  async observe(results, now = Date.now()) {
    await this.#ready;
    return this.#observe(results, now);
  }

  async #observe(results, now) {
    const events = this.#apply(results, now);
    for (const event of events) this.emit("incident", event);
    this.#data.lastRunAt = iso(now);
    for (const { incident, kind } of events) await this.#notify(incident, kind, now);
    await this.tick(now);
    this.#changed();
    return events.map(({ incident, kind }) => ({ id: incident.id, check: incident.check, kind, severity: incident.severity }));
  }

  #open(check = null) {
    return this.#data.incidents.filter((i) => i.status === "open" && (!check || i.check === check));
  }

  /** Each check's new state: a bad streak opens an incident (critical when it is down that long), a good one closes it. */
  #apply(results, now) {
    const s = monitoringChecks.get();
    const muted = new Set(s.muted);
    const events = [];
    for (const def of CHECK_LIST) {
      const r = results[def.id];
      if (!r) continue;
      const state = RANK[r.state] != null ? r.state : "degraded";
      const st = (this.#data.checks[def.id] ??= { state: "unknown", since: iso(now), bad: 0, good: 0, down: 0, badSince: null });
      if (state !== st.state) Object.assign(st, { state, since: iso(now) });
      Object.assign(st, { detail: clip(r.detail, 300), at: iso(now), latencyMs: Number.isFinite(r.latencyMs) ? Math.round(r.latencyMs) : null });
      const isBad = state === "down" || state === "degraded";
      if (isBad) Object.assign(st, { badSince: st.bad ? st.badSince : iso(now), bad: st.bad + 1, good: 0, down: state === "down" ? st.down + 1 : 0 });
      else Object.assign(st, { badSince: null, bad: 0, good: st.good + 1, down: 0 });
      let incident = this.#open(def.id)[0] ?? null;
      if (muted.has(def.id)) {
        // Not watched any more: its incident closes without telling anyone.
        if (incident) {
          Object.assign(incident, { status: "muted", state, closedAt: iso(now) });
          auditLog.record({ category: "system", action: `Closed an incident: ${incident.service}`, outcome: "info", actor: { kind: "system", name: "Monitoring & alerts" }, target: incident.service, detail: `${incident.id} · its check is muted (Admin › Monitoring & alerts), so it closed without telling anyone`, source: "system-health", data: { incidentId: incident.id, check: def.id } });
        }
        continue;
      }
      if (!incident && st.bad >= s.failuresToOpen) {
        incident = { id: newId(), check: def.id, group: def.group, service: def.label, severity: st.down >= s.failuresToOpen ? "critical" : "warning", status: "open", state, detail: st.detail, firstDetail: st.detail, since: st.badSince ?? iso(now), openedAt: iso(now), lastCheckAt: iso(now), escalatedAt: null, recoveredAt: null, closedAt: null, acknowledged: null, notified: {}, alerts: [] };
        this.#data.incidents.unshift(incident);
        events.push({ incident, kind: "open" });
        console.warn(`[monitoring] ${incident.id} ${def.label} ${incident.severity === "critical" ? "interrupted" : "degraded"}: ${st.detail}`);
        continue;
      }
      if (!incident) continue;
      Object.assign(incident, { state, lastCheckAt: iso(now), ...(isBad ? { detail: st.detail } : {}) });
      if (incident.severity === "warning" && st.down >= s.failuresToOpen) {
        Object.assign(incident, { severity: "critical", escalatedAt: iso(now) });
        events.push({ incident, kind: "escalate" });
      } else if (st.good >= s.successesToClose) {
        Object.assign(incident, { status: "recovered", recoveredAt: iso(now), closedAt: iso(now), recoveryDetail: st.detail });
        events.push({ incident, kind: "recovery" });
        console.log(`[monitoring] ${incident.id} ${def.label} working again after ${duration(now - Date.parse(incident.since))}`);
      }
    }
    // The newest incidents are kept; an open one always.
    if (this.#data.incidents.length > MAX_INCIDENTS) {
      const open = this.#data.incidents.filter((i) => i.status === "open");
      this.#data.incidents = [...open, ...this.#data.incidents.filter((i) => i.status !== "open").slice(0, Math.max(0, MAX_INCIDENTS - open.length))].sort((a, b) => b.openedAt.localeCompare(a.openedAt));
    }
    return events;
  }

  #rulesFor(incident) {
    return monitoringRules.get().rules.filter((r) => r.enabled && covers(r, incident));
  }

  /** Tells the rules' people about an incident (`only`: one rule), keeping quiet hours unless it is an interruption. */
  async #notify(incident, kind, now, only = null) {
    for (const rule of this.#rulesFor(incident)) {
      if (only && rule.name !== only) continue;
      const mark = incident.notified[rule.name];
      if (kind === "recovery" && (!rule.recovery || !mark)) continue;
      if (incident.severity !== "critical" && quiet(rule, now)) continue;
      await this.#deliver(rule, this.#message(incident, kind, now), { incident, kind, now });
      incident.notified[rule.name] = { first: mark?.first ?? iso(now), last: iso(now), count: (mark?.count ?? 0) + 1 };
    }
  }

  /**
   * What is due now: reminders for incidents nobody acknowledged (each rule's repeat), alerts held by quiet hours or for
   * rules added since an incident opened, and the daily summaries.
   */
  async tick(now = Date.now()) {
    for (const incident of this.#open()) {
      if (incident.acknowledged) continue;
      for (const rule of this.#rulesFor(incident)) {
        if (incident.severity !== "critical" && quiet(rule, now)) continue;
        const mark = incident.notified[rule.name];
        if (!mark) await this.#notify(incident, "open", now, rule.name);
        else if (rule.repeatMinutes > 0 && now - Date.parse(mark.last) >= rule.repeatMinutes * MINUTE) await this.#notify(incident, "repeat", now, rule.name);
      }
    }
    await this.#summaries(now);
  }

  async #summaries(now) {
    const rules = monitoringRules.get().rules.filter((r) => r.enabled && r.dailySummary);
    if (!rules.length || minuteOfDay(now) < toMinutes(monitoringChecks.value("summaryTime"))) return;
    const day = dayOf(now);
    for (const rule of rules) {
      if (this.#data.summaries[rule.name] === day || quiet(rule, now)) continue;
      this.#data.summaries[rule.name] = day;
      await this.#deliver(rule, this.#summaryMessage(now), { kind: "summary", now });
    }
  }

  /** Sends one message to a rule's people on its channels, and records each delivery (with its incident, if any). */
  async #deliver(rule, message, { incident = null, kind, now = Date.now(), test = false }) {
    const targets = this.#targets(rule.recipients);
    const results = [];
    for (const channel of rule.channels) {
      const list = this.#reach(channel, targets).slice(0, MAX_PER_CHANNEL);
      if (!list.length) {
        results.push({ channel, to: null, ok: false, detail: NOBODY[channel] ?? "Nobody to reach" });
        continue;
      }
      const sent = await Promise.all(
        list.map(async (to) => {
          if (!test && !alertsOn()) return { channel, to: to.label, ok: false, detail: "Not sent: alerts need the app's public address (PUBLIC_HOSTNAME) or SYSTEM_HEALTH_ALERTS=on" };
          try {
            const r = await this.senders[channel](to, message);
            return { channel, to: to.label, ok: Boolean(r?.ok), detail: clip(r?.detail, 200), ref: r?.ref ?? null };
          } catch (error) {
            return { channel, to: to.label, ok: false, detail: clip(error.message, 200) };
          }
        }),
      );
      results.push(...sent);
    }
    for (const ref of targets.missing) results.push({ channel: null, to: ref, ok: false, detail: "No longer in Microsoft Entra ID or the organisation's contacts" });
    const records = results.map((r) => ({ at: iso(now), incident: incident?.id ?? null, service: incident?.service ?? null, rule: rule.name, kind, ...r }));
    if (incident) incident.alerts = [...incident.alerts, ...records].slice(-MAX_ALERTS);
    this.#data.deliveries = [...records.reverse(), ...this.#data.deliveries].slice(0, MAX_DELIVERIES);
    const delivered = results.filter((r) => r.ok).length;
    console.log(`[monitoring] ${kind}${incident ? ` ${incident.id} ${incident.service}` : ""} · ${rule.name}: ${delivered} of ${results.length} delivered`);
    // A test is in the audit log as its person's own action (testRule); every other delivery is the monitoring's. A copy
    // that sends no alerts (no public address) says so once per delivery, as information.
    if (!test) {
      const off = !alertsOn();
      const missed = results.filter((r) => !r.ok).map((r) => `${r.channel ? CHANNEL_LABEL[r.channel] ?? r.channel : "no channel"}${r.to ? ` to ${r.to}` : ""}: ${r.detail ?? "not delivered"}`);
      const what = { open: "an incident alert", escalate: "an escalation alert", repeat: "a reminder", recovery: "a recovery notice", summary: "the daily summary" }[kind] ?? `a ${kind} alert`;
      auditLog.record({ category: "system", action: `${off ? "Did not send" : delivered ? "Sent" : "Could not send"} ${what}${incident ? `: ${incident.service}` : ""}${off ? " (this copy sends no alerts)" : ""}`, outcome: off ? "info" : missed.length ? "failure" : "success", severity: off ? "info" : incident ? (incident.severity === "critical" ? "high" : "medium") : missed.length ? "low" : "info", actor: { kind: "system", name: "Monitoring & alerts" }, target: `the rule “${rule.name}”`, detail: [incident ? `${incident.id} (${incident.severity})` : null, `${delivered} of ${results.length} delivered`, missed.length ? `not delivered: ${missed.slice(0, 6).join("; ")}` : null].filter(Boolean).join(" · "), source: "system-health", data: { incidentId: incident?.id ?? null, rule: rule.name, kind, delivered, total: results.length, channels: rule.channels } });
    }
    return results;
  }

  /** The Global Administrators Access management names now: their accounts, or their groups' members. */
  #adminList() {
    if (Date.now() - this.#admins.at < 30_000) return this.#admins.list;
    const out = [];
    let assignments = [];
    try {
      assignments = access.view().assignments;
    } catch {
      return out;
    }
    for (const a of assignments.filter((x) => x.roleId === "global-admin" && x.active)) {
      if (a.principalType === "group") {
        for (const id of directory.group(a.principalId)?.memberIds ?? []) out.push(personOf(`user:${id}`));
        continue;
      }
      const p = a.principalType === "user" ? personOf(`user:${a.principalId}`) : null;
      if (p) out.push(p);
      else if (a.principalUpn && EMAIL.test(a.principalUpn)) out.push({ ref: `account:${a.principalUpn}`, kind: "user", name: a.principalName ?? a.principalUpn, role: "Global Administrator", email: a.principalUpn, realEmail: a.principalUpn, phone: null, identity: null });
    }
    this.#admins = { at: Date.now(), list: out.filter(Boolean) };
    return this.#admins.list;
  }

  /** Who a rule's recipients are: people (with their email, Teams account and phone), addresses and numbers. */
  #targets(refs) {
    const people = new Map();
    const emails = new Map();
    const phones = new Map();
    const missing = [];
    const add = (p, viaGroupMail = false) => {
      if (!p) return;
      const key = p.identity?.id ? `id:${p.identity.id}` : p.email ? `mail:${String(p.email).toLowerCase()}` : `ref:${p.ref}`;
      const known = people.get(key);
      if (known) known.viaGroupMail &&= viaGroupMail;
      else people.set(key, { ...p, viaGroupMail });
    };
    for (const ref of refs) {
      const [kind, ...rest] = String(ref).split(":");
      const value = rest.join(":");
      if (ref === "admins") for (const p of this.#adminList()) add(p);
      else if (kind === "user" || kind === "contact") {
        const p = personOf(ref);
        if (p) add(p);
        else missing.push(ref);
      } else if (kind === "group") {
        const g = directory.group(value) ?? directory.groups.find((x) => x.id.toLowerCase() === value.toLowerCase());
        if (!g) {
          missing.push(ref);
          continue;
        }
        // A mail-enabled group gets one email at its own address; its members get the other channels.
        if (g.mail) emails.set(g.mail.toLowerCase(), { name: g.displayName, address: g.mail, label: `${g.displayName} <${g.mail}>` });
        for (const id of g.memberIds.slice(0, 100)) add(personOf(`user:${id}`), Boolean(g.mail));
      } else if (kind === "email") emails.set(value.toLowerCase(), { name: value, address: value, label: value });
      else if (kind === "phone") {
        const number = toE164(value);
        if (number) phones.set(number, { name: number, phone: number, label: number });
      }
    }
    return { people: [...people.values()], emails: [...emails.values()], phones: [...phones.values()], missing };
  }

  /** The recipients one channel reaches, once each. */
  #reach(channel, t) {
    if (channel === "email") {
      const list = new Map(t.emails.map((e) => [e.address.toLowerCase(), e]));
      for (const p of t.people) {
        const address = p.realEmail || p.email;
        if (address && !p.viaGroupMail && !list.has(address.toLowerCase())) list.set(address.toLowerCase(), { name: p.name, role: p.role, address, label: `${p.name} <${address}>` });
      }
      return [...list.values()];
    }
    if (channel === "teams") return t.people.filter((p) => p.identity).map((p) => ({ name: p.name, identity: { id: p.identity.id, upn: p.identity.upn, name: p.name }, label: p.name }));
    const list = new Map(t.phones.map((x) => [x.phone, x]));
    for (const p of t.people) if (p.phone && !list.has(p.phone)) list.set(p.phone, { name: p.name, role: p.role, phone: p.phone, label: `${p.name} (${p.phone})` });
    return [...list.values()];
  }

  #vars(incident, now) {
    const recovered = incident.status === "recovered";
    return {
      service: incident.service,
      group: GROUP[incident.group]?.label ?? incident.group,
      state: recovered ? "working again" : incident.severity === "critical" ? "interrupted" : "degraded",
      severity: incident.severity === "critical" ? "Critical" : "Warning",
      detail: recovered ? (incident.recoveryDetail ?? "") : (incident.detail ?? ""),
      since: clockOf(incident.since),
      duration: duration((recovered ? Date.parse(incident.recoveredAt) : now) - Date.parse(incident.since)),
      id: incident.id,
      organisation: config.hotel.name,
      product: config.hotel.product,
      link: link(),
    };
  }

  /** An incident's alert (open, reminder, escalation) or recovery, for every channel. */
  #message(incident, kind, now) {
    const t = monitoringMessages.get();
    const v = this.#vars(incident, now);
    const recovery = kind === "recovery";
    const facts = [
      ["Service", `${v.service} (${v.group})`],
      ["State", recovery ? "Working again" : `${v.severity}: ${v.state}`],
      [recovery ? "Lasted" : "Since", recovery ? v.duration : `${whenOf(incident.since)} (${v.duration})`],
      ["Incident", incident.id],
      incident.acknowledged && !recovery ? ["Acknowledged", `${incident.acknowledged.by}, ${whenOf(incident.acknowledged.at)}`] : null,
    ].filter(Boolean);
    const subject = line(recovery ? t.recoverySubject : kind === "repeat" ? t.reminderSubject : t.subject, v);
    return {
      subject,
      heading: recovery ? `${v.service} is working again` : `${v.service} is ${v.state}`,
      subheading: recovery ? `${v.group} · after ${v.duration}` : `${v.severity} · ${v.group} · since ${v.since}`,
      blocks: [...paragraphs(recovery ? t.recoveryBody : t.body, v), { type: "facts", rows: facts }],
      text: line(recovery ? t.recoveryText : t.text, v),
      teamsSummary: recovery ? subject : line(t.teams, v),
      card: {
        kicker: "Monitoring & alerts",
        title: recovery ? `${v.service} is working again` : `${v.service} is ${v.state}`,
        subtitle: v.group,
        status: recovery ? "Recovered" : kind === "repeat" ? `Still ${v.state}` : v.severity,
        tone: recovery ? "Good" : incident.severity === "critical" ? "Attention" : "Warning",
        line: v.detail || null,
        facts,
        links: [["Open Monitoring & alerts", v.link]],
        footer: `${incident.id} · ${v.product}`,
      },
    };
  }

  #testMessage(rule) {
    const t = monitoringMessages.get();
    const v = { rule: rule.name, organisation: config.hotel.name, product: config.hotel.product, link: link() };
    const body = paragraphs(t.testBody, v);
    return {
      subject: line(t.testSubject, v),
      heading: "A test alert",
      subheading: `Monitoring & alerts · ${rule.name}`,
      blocks: [...body, { type: "facts", rows: [["Rule", rule.name], ["Channels", rule.channels.map((c) => CHANNEL_LABEL[c]).join(", ")]] }],
      text: line(t.testText, v),
      teamsSummary: line(t.testSubject, v),
      card: { kicker: "Monitoring & alerts", title: "A test alert", subtitle: rule.name, status: "Test", tone: "Accent", line: body.map((b) => b.text).join(" "), facts: [["Rule", rule.name]], links: [["Open Monitoring & alerts", v.link]], footer: v.product },
    };
  }

  #summaryMessage(now) {
    const t = monitoringMessages.get();
    const dayAgo = now - 24 * 60 * MINUTE;
    const open = this.#open();
    const opened = this.#data.incidents.filter((i) => Date.parse(i.openedAt) >= dayAgo);
    const recovered = this.#data.incidents.filter((i) => i.recoveredAt && Date.parse(i.recoveredAt) >= dayAgo);
    const v = { overall: open.length ? `${plural(open.length, "incident")} open` : "all services working", opened: String(opened.length), recovered: String(recovered.length), open: String(open.length), day: whenOf(now), organisation: config.hotel.name, product: config.hotel.product, link: link() };
    const item = (i) => `${i.service}: ${i.status === "open" ? `${i.severity === "critical" ? "interrupted" : "degraded"} since ${whenOf(i.since)}` : `${i.status === "recovered" ? "recovered" : "closed"} after ${duration(Date.parse(i.closedAt ?? i.recoveredAt) - Date.parse(i.since))}`}`;
    const body = paragraphs(t.summaryBody, v);
    return {
      subject: line(t.summarySubject, v),
      heading: "Daily health summary",
      subheading: `${v.product} · ${v.day}`,
      blocks: [...body, open.length ? { type: "list", title: "Open now", items: open.map(item) } : null, opened.length ? { type: "list", title: "The last 24 hours", items: opened.slice(0, 20).map(item) } : null].filter(Boolean),
      text: line(t.summaryText, v),
      teamsSummary: line(t.summarySubject, v),
      card: { kicker: "Monitoring & alerts", title: "Daily health summary", subtitle: v.day, status: open.length ? `${open.length} open` : "All working", tone: open.length ? "Warning" : "Good", line: body.map((b) => b.text).join(" "), bullets: [...open, ...opened.filter((i) => i.status !== "open")].slice(0, 8).map(item), links: [["Open Monitoring & alerts", v.link]], footer: v.product },
    };
  }

  // ---------- what people do ----------

  /** A person acknowledges an open incident: its reminders stop (its recovery is still told). */
  async acknowledge(id, identity, note = "") {
    const incident = this.#data.incidents.find((i) => i.id === String(id ?? "").toUpperCase());
    if (!incident) throw bad("No such incident", 404);
    if (incident.status !== "open") throw bad("This incident is closed already", 409);
    if (!incident.acknowledged) {
      incident.acknowledged = { by: identity?.name ?? "Someone", at: iso(), note: clip(note, 300) || null };
      access.audit(identity, { category: "settings", action: `Acknowledged an incident: ${incident.service}`, target: "Monitoring & alerts", detail: `${incident.id}${incident.acknowledged.note ? ` · ${incident.acknowledged.note}` : ""}` });
      this.#changed(true);
    }
    return this.#incidentView(incident);
  }

  /** A test alert through a rule (as saved or as being edited): each channel's result for each recipient. */
  async testRule(input, identity = null) {
    const rule = testRuleFrom(input);
    const now = Date.now();
    this.#tests = this.#tests.filter((at) => now - at < TESTS.windowMs);
    if (this.#tests.length >= TESTS.max) {
      const minutes = Math.max(1, Math.ceil((this.#tests[0] + TESTS.windowMs - now) / MINUTE));
      throw bad(`${TESTS.max} test alerts in ten minutes: try again in ${plural(minutes, "minute")}`, 429);
    }
    this.#tests.push(now);
    const results = await this.#deliver(rule, this.#testMessage(rule), { kind: "test", now, test: true });
    this.#save();
    access.audit(identity ?? { kind: "system", name: "Admin" }, { category: "settings", action: `Sent a test alert (${rule.name})`, target: "Monitoring & alerts", detail: `${results.filter((r) => r.ok).length} of ${results.length} delivered · ${rule.channels.map((c) => CHANNEL_LABEL[c]).join(", ")}` });
    return { rule: rule.name, results };
  }

  // ---------- who a rule names, as the console shows them ----------

  #withApp() {
    if (!teams.enabled) return () => false;
    const people = teams.teamsPeople();
    return (identity) => Boolean(identity) && people.some((p) => (p.id && p.id === identity.id) || (p.upn && identity.upn && p.upn.toLowerCase() === identity.upn.toLowerCase()));
  }

  /** One recipient: its name, what it is, and which channels reach it. */
  recipient(ref, hasApp = this.#withApp()) {
    const [kind, ...rest] = String(ref).split(":");
    const value = rest.join(":");
    if (ref === "admins") {
      const list = this.#adminList();
      return { ref, kind: "admins", name: "Global Administrators", detail: `${plural(list.length, "person", "people")} in Access management, at the time of the alert`, email: list.some((p) => p.email), teams: list.some((p) => hasApp(p.identity)), phone: list.some((p) => p.phone) };
    }
    if (kind === "user" || kind === "contact") {
      const p = personOf(ref);
      if (!p) return { ref, kind, name: "No longer in the directory", detail: value, missing: true };
      return { ref, kind, name: p.name, detail: [p.role, p.identity?.upn ?? p.email].filter(Boolean).join(" · ") || (kind === "contact" ? "The organisation's own people" : ""), email: Boolean(p.email), teams: hasApp(p.identity), phone: Boolean(p.phone) };
    }
    if (kind === "group") {
      const g = directory.group(value);
      if (!g) return { ref, kind, name: "No longer in the directory", detail: value, missing: true };
      const members = g.memberIds.slice(0, 200).map((id) => personOf(`user:${id}`)).filter(Boolean);
      return { ref, kind, name: g.displayName, detail: [`${g.kind ?? "Group"} group`, plural(g.memberIds.length, "member"), g.mail].filter(Boolean).join(" · "), email: Boolean(g.mail) || members.some((p) => p.email), teams: members.some((p) => hasApp(p.identity)), phone: members.some((p) => p.phone) };
    }
    if (kind === "email") return { ref, kind, name: value, detail: "Email address or distribution list", email: true, teams: false, phone: false };
    if (kind === "phone") return { ref, kind, name: value, detail: "Mobile number: SMS and WhatsApp", email: false, teams: false, phone: true };
    return { ref, kind, name: ref, detail: "Not a recipient this rule can reach", missing: true };
  }

  recipients(refs) {
    const hasApp = this.#withApp();
    return { recipients: [...new Set(refs.map((r) => String(r).trim()).filter((r) => RECIPIENT.test(r)))].slice(0, 60).map((ref) => this.recipient(ref, hasApp)) };
  }

  /** Who can be named, found by typing: people of Microsoft Entra ID (and the organisation's contacts), its groups, an address or a number. */
  async findRecipients(text) {
    const query = clip(text, 80);
    const typed = [];
    if (EMAIL.test(query)) typed.push({ ref: `email:${query.toLowerCase()}`, kind: "email", name: query.toLowerCase(), detail: "Email address or distribution list", email: true });
    const number = /^\+?[\d\s().-]{7,20}$/.test(query) ? toE164(query) : null;
    if (number && /^\+[1-9]\d{6,14}$/.test(number)) typed.push({ ref: `phone:${number}`, kind: "phone", name: number, detail: "Mobile number: SMS and WhatsApp", phone: true });
    if (query.length < 2 || typed.length) return { query, people: [], groups: [], typed, graph: "idle" };
    const { findPeople } = await import("./routes/people-search.js");
    const found = await findPeople(query);
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    const groups = directory.groups
      .filter((g) => words.every((w) => [g.displayName, g.mail, g.description].filter(Boolean).join(" ").toLowerCase().includes(w)))
      .slice(0, 8)
      .map((g) => ({ ref: `group:${g.id}`, kind: "group", name: g.displayName, detail: [`${g.kind ?? "Group"} group`, plural(g.memberIds.length, "member"), g.mail].filter(Boolean).join(" · "), email: Boolean(g.mail) || g.memberIds.length > 0, teams: g.memberIds.length > 0 }));
    const people = found.people.map((p) => ({ ref: p.ref, kind: p.kind, name: p.name, detail: [p.role, p.department, p.account].filter(Boolean).join(" · ") || (p.kind === "contact" ? "The organisation's own people" : ""), email: Boolean(p.email), teams: Boolean(p.teams), phone: Boolean(p.phone) }));
    return { query, people, groups, typed, graph: found.graph };
  }

  /** Whether each channel can send an alert now. */
  #channels() {
    const people = teams.enabled ? teams.teamsPeople().length : 0;
    const textsFrom = config.sms.from || (infobip.smsAvailable ? `Infobip (${infobip.smsSender})` : null);
    return [
      { key: "email", label: CHANNEL_LABEL.email, ready: config.email.enabled !== false && mailer.ready, detail: config.email.enabled === false ? "Switched off (Admin › Communications)" : mailer.ready ? `From ${config.email.mailbox || config.email.sender}` : "No sender or mailbox is set up" },
      { key: "teams", label: CHANNEL_LABEL.teams, ready: teams.enabled, detail: teams.enabled ? `${plural(people, "person has", "people have")} the app: only they get cards` : "Not set up (Admin › Microsoft Teams)" },
      { key: "sms", label: CHANNEL_LABEL.sms, ready: config.sms.enabled !== false && config.hosted && Boolean(textsFrom), detail: config.sms.enabled === false ? "Switched off (Admin › Communications)" : !textsFrom ? "No number to text from" : config.hosted ? `From ${textsFrom}` : "Texts need the app's public address (PUBLIC_HOSTNAME)" },
      { key: "whatsapp", label: CHANNEL_LABEL.whatsapp, ready: Boolean(whatsapp.provider) && config.hosted, detail: !whatsapp.provider ? "No WhatsApp line is connected" : config.hosted ? "Delivered inside WhatsApp's 24-hour window, or with an approved template" : "Messages need the app's public address (PUBLIC_HOSTNAME)" },
    ];
  }

  // ---------- the views ----------

  /** For the top bar's health dot (anyone with a role): the overall state and how many incidents are open. */
  summary() {
    const open = this.#open();
    const critical = open.filter((i) => i.severity === "critical").length;
    const warning = open.length - critical;
    const state = !this.#data.lastRunAt ? "unknown" : critical ? "down" : warning ? "degraded" : "ok";
    const label = state === "unknown" ? "Not checked yet" : !open.length ? "All services working" : [critical && `${critical} interrupted`, warning && `${warning} degraded`].filter(Boolean).join(" · ");
    return { state, label, open: open.length, critical, warning, at: this.#data.lastRunAt, services: open.slice(0, 6).map((i) => ({ id: i.id, service: i.service, severity: i.severity, since: i.since, acknowledged: Boolean(i.acknowledged) })) };
  }

  #incidentView(i) {
    const end = i.closedAt ?? i.recoveredAt;
    return {
      id: i.id,
      check: i.check,
      group: i.group,
      groupLabel: GROUP[i.group]?.label ?? i.group,
      service: i.service,
      severity: i.severity,
      status: i.status,
      state: i.state,
      detail: i.detail,
      firstDetail: i.firstDetail,
      recoveryDetail: i.recoveryDetail ?? null,
      since: i.since,
      openedAt: i.openedAt,
      escalatedAt: i.escalatedAt,
      recoveredAt: i.recoveredAt,
      closedAt: i.closedAt,
      lastsMs: (end ? Date.parse(end) : Date.now()) - Date.parse(i.since),
      acknowledged: i.acknowledged,
      rules: Object.keys(i.notified ?? {}),
      alerts: i.alerts.slice(-20).reverse(),
    };
  }

  incident(id) {
    const i = this.#data.incidents.find((x) => x.id === id);
    return i ? this.#incidentView(i) : null;
  }

  /** A check as the last run left it, with its open incident. */
  #checkView(c, muted) {
    const st = this.#data.checks[c.id] ?? null;
    const incident = this.#open(c.id)[0] ?? null;
    return { id: c.id, label: c.label, state: muted.has(c.id) ? "muted" : (st?.state ?? "unknown"), detail: st?.detail ?? "Not checked yet", since: st?.since ?? null, at: st?.at ?? null, latencyMs: st?.latencyMs ?? null, failures: st?.bad ?? 0, muted: muted.has(c.id), incident: incident ? { id: incident.id, severity: incident.severity, acknowledged: Boolean(incident.acknowledged) } : null };
  }

  /** One group's checks as the last run left them (Admin › AI control center shows the AI group's), without checking again. */
  groupChecks(groupId) {
    const muted = new Set(monitoringChecks.value("muted"));
    return CHECK_LIST.filter((c) => c.group === groupId).map((c) => this.#checkView(c, muted));
  }

  /** Admin › Monitoring & alerts: every check by group, the incidents, the rules with their people, the deliveries and Azure. */
  view() {
    const s = monitoringChecks.get();
    const muted = new Set(s.muted);
    const hasApp = this.#withApp();
    const groups = CHECK_GROUPS.map((g) => {
      const checks = CHECK_LIST.filter((c) => c.group === g.id).map((c) => this.#checkView(c, muted));
      const state = checks.reduce((w, c) => (RANK[c.state] > RANK[w] ? c.state : w), "unknown");
      return { ...g, state, checks };
    });
    const incidents = this.#data.incidents;
    return {
      at: this.#data.lastRunAt,
      startedAt: telemetry.startedAt,
      hosted: config.hosted,
      alerts: { on: alertsOn(), note: alertsOn() ? null : "Alerts are recorded, not sent: they need the app's public address (PUBLIC_HOSTNAME) or SYSTEM_HEALTH_ALERTS=on. Test alerts go out." },
      summary: this.summary(),
      groups,
      incidents: { open: incidents.filter((i) => i.status === "open").map((i) => this.#incidentView(i)), recent: incidents.filter((i) => i.status !== "open").slice(0, 30).map((i) => this.#incidentView(i)) },
      deliveries: this.#data.deliveries.slice(0, 40),
      rules: monitoringRules.get().rules.map((r) => ({ ...r, recipients: r.recipients.map((ref) => this.recipient(ref, hasApp)), problems: ruleProblems(r) })),
      channels: this.#channels(),
      azure: cloudHealth.monitoring(),
      settings: { failuresToOpen: s.failuresToOpen, successesToClose: s.successesToClose, intervalSeconds: s.intervalSeconds, probeMinutes: s.probeMinutes, summaryTime: s.summaryTime, timeZone: zone() },
    };
  }
}

export const systemHealth = new SystemHealth();
