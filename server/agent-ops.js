import { config } from "./config.js";
import { crm, hotelToday } from "./crm.js";
import { PLAYBOOKS, workflows } from "./workflows.js";
import { mailer } from "./mailer.js";
import { inbox } from "./inbox.js";
import { whatsapp } from "./whatsapp.js";
import { sms } from "./sms.js";
import { autonomy } from "./autonomy.js";
import { AGENTS } from "./personas.js";
import { CATEGORIES, missionValue, RATES, valueLedger, valueLines } from "./value.js";
import { onValueModelChange } from "./mission-value.js";
import { fabric } from "./fabric.js";
import { HOTEL_UTC_OFFSET_H } from "./fabric-schema.js";

/**
 * Agent operations: what each AI agent did in a period (the missions it led or helped with, its steps, calls, emails,
 * messages and decisions) and the value it created, with filters. Read-only and computed from the app's in-memory
 * lists; the last 30 days per agent come from Microsoft Fabric when it is configured.
 */

export const PERIODS = [1, 3, 7, 30];
export const STATUS_GROUPS = { running: "Running", attention: "Needs a person", completed: "Completed", rejected: "Rejected", cancelled: "Cancelled" };
export const TRIGGERS = { signal: "Signal", alarm: "Monitoring alarm", conversation: "Conversation", email: "Email", operator: "Operator", iot: "IoT prediction", watch: "AI watch", goal: "Goal (autonomous)", other: "Other" };
const TRIGGER_NAMES = { autonomy: "AI policy", d365: "Dynamics 365", record: "Dynamics 365 record" };
const MAX_OPERATIONS = 300;
const FINAL = new Set(["completed", "rejected", "cancelled"]);
const ATTENTION = new Set(["needs_attention", "failed", "awaiting_approval", "vendor_declined"]);
const PLACED = new Set(["done", "failed"]);
const ACTED = new Set(["done", "running", "waiting", "failed"]);
const CHATS = new Set(["whatsapp", "sms", "email"]);

const own = (object, key) => typeof key === "string" && Object.hasOwn(object, key);
const fail = (message) => Object.assign(new Error(message), { status: 400 });
const addDays = (ymd, days) => new Date(Date.parse(`${ymd}T12:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
const clip = (text, max) => {
  if (text == null || text === "") return null;
  const value = String(text);
  return value.length > max ? `${value.slice(0, max - 1)}…` : value;
};
const round1 = (n) => Math.round(n * 10) / 10;
const zeroValue = () => Object.fromEntries(Object.keys(CATEGORIES).map((k) => [k, 0]));
const later = (a, b) => (!a || (b && b > a) ? b : a);

function param(query, name) {
  const value = Array.isArray(query[name]) ? query[name][0] : query[name];
  return typeof value === "string" ? value.trim() : "";
}

/** The request's filters, checked against the known agents, periods, mission types, status groups and triggers. */
export function parseFilters(query = {}) {
  const agent = param(query, "agent") || "all";
  if (agent !== "all" && !own(AGENTS, agent)) throw fail("Unknown agent");
  const days = param(query, "days") ? Number(param(query, "days")) : 1;
  if (!PERIODS.includes(days)) throw fail(`days must be one of ${PERIODS.join(", ")}`);
  const type = param(query, "type");
  if (type && !own(PLAYBOOKS, type)) throw fail("Unknown mission type");
  const status = param(query, "status");
  if (status && !own(STATUS_GROUPS, status)) throw fail("Unknown status");
  const trigger = param(query, "trigger");
  if (trigger && !own(TRIGGERS, trigger)) throw fail("Unknown trigger");
  return { agent, days, type, status, trigger, q: param(query, "q").toLowerCase().slice(0, 80) };
}

const statusGroup = (w) => (FINAL.has(w.status) ? w.status : ATTENTION.has(w.status) ? "attention" : "running");

function triggerOf(w) {
  if (own(TRIGGERS, w.trigger) && w.trigger !== "other") return w.trigger;
  return w.type === "facility_maintenance" ? "iot" : "other";
}

/** The lead first, then every agent that acted in a step or placed a call. */
function agentsOf(w) {
  const keys = [w.lead];
  for (const s of w.steps) if (ACTED.has(s.status) && own(AGENTS, s.actor)) keys.push(s.actor);
  for (const c of w.calls) if (c.status !== "cancelled" && own(AGENTS, c.agent)) keys.push(c.agent);
  return [...new Set(keys)];
}

function callView(c, autopilot) {
  const conversation = c.conversationId ? crm.getConversation(c.conversationId) : null;
  return {
    id: c.id,
    step: c.step,
    agent: c.agent,
    contact: c.contactName ?? c.contact,
    role: conversation?.counterpartRole ?? null,
    title: c.title ?? null,
    status: c.status,
    mode: c.mode ?? null,
    outcome: c.outcome ?? conversation?.outcome ?? null,
    simulated: conversation ? conversation.transport === "simulated" : autopilot,
    durationSec: conversation?.connectedAt ? Math.max(0, Math.round(conversation.durationSec ?? 0)) : 0,
    conversationId: c.conversationId ?? null,
    threeWay: c.conference?.name ?? null,
    headline: clip(conversation?.aiNotes?.headline ?? conversation?.summary, 160),
  };
}

const stepView = (s) => ({ key: s.key, actor: s.actor, title: s.title, status: s.status, detail: clip(s.detail, 220), clock: s.at ? (s.clock ?? null) : null, at: s.at ?? null, emailId: s.emailId ?? null, inboundId: s.inboundId ?? null });
const emailView = (e) => ({ id: e.id, channel: "email", kind: e.kind ?? null, agent: e.agentKey ?? null, to: e.to?.name ?? null, toRole: e.to?.role ?? null, subject: clip(e.subject, 120), status: e.status, clock: e.clock ?? null, at: e.createdAt });
// An email that arrived in the hotel's mailbox and what the agents did with it.
const inboundView = (m) => ({ id: m.id, channel: "inbound", agent: m.agent ?? null, from: m.actingAs?.type === "partner" ? (m.actingAs.organisation ?? m.actingAs.name) : (m.actingAs?.name ?? m.from?.name ?? null), fromRole: m.actingAs?.role ?? null, subject: clip(m.subject, 120), intent: m.triage?.intent ?? null, status: m.status, statusText: clip(m.statusText, 200), clock: m.clock ?? null, at: m.receivedAt });
const messageView = (m, channel) => ({ id: m.id, channel, agent: m.agentKey ?? null, to: m.name ?? null, text: clip(m.text, 140), status: m.status, clock: m.clock ?? null, at: m.createdAt });
const decisionView = (d) => ({ id: d.id, kind: d.kind, source: d.source, title: d.title, detail: clip(d.recommendation, 200), reason: clip(d.reason, 260), mode: d.mode, status: d.status, confidence: d.confidence ?? null, estimateQar: d.valueQar ?? null, agent: d.agent, clock: d.clock ?? null });

/** The conversation a mission was handed over on, and the mission that call belonged to (a hand-off chain). */
function sourceView(w) {
  const c = w.sourceConversationId ? crm.getConversation(w.sourceConversationId) : null;
  if (!c) return null;
  const parent = c.workflowId ? workflows.get(c.workflowId) : null;
  return { conversationId: c.id, channel: c.channel, agent: c.agentKey ?? null, counterpart: c.counterpart ?? c.guestName ?? null, simulated: c.transport === "simulated", missionId: parent?.id ?? null, missionTitle: parent?.title ?? null };
}

/** The value ledger's items for a completed mission, less the AI cost of its calls (QAR, whole numbers). */
function valueOf(w, calls) {
  const items = missionValue(w).map((i) => ({ category: i.category, label: i.label, amount: Math.round(i.amount) }));
  const minutes = calls.reduce((sum, c) => sum + c.durationSec, 0) / 60;
  const cost = Math.round(minutes * RATES.aiCostPerCallMinute);
  if (cost) items.push({ category: "aicost", label: `AI calls · ${round1(minutes)} min`, amount: -cost });
  const byCategory = zeroValue();
  for (const item of items) byCategory[item.category] += item.amount;
  return { total: items.reduce((sum, i) => sum + i.amount, 0), booked: w.status === "completed", byCategory, items };
}

function endedAt(w) {
  if (!FINAL.has(w.status)) return null;
  const times = [...w.steps.map((s) => s.at), ...w.calls.map((c) => c.endedAt)].filter(Boolean);
  return times.length ? times.reduce(later) : w.updatedAt;
}

/** The mission's operations in Dynamics 365: its case, tasks, notes, booking updates and logged calls and emails. */
function crmOf(w) {
  const v = w.crm;
  if (!v?.case) return null;
  const ops = v.ops.map((op) => ({ key: op.key, kind: op.kind, entity: op.entity ?? null, step: op.step ?? null, actor: op.actor ?? null, title: op.title, detail: clip(op.detail, 220), state: op.state, number: op.number ?? null, url: op.url ?? null, clock: op.clock ?? null, at: op.at ?? null, closed: Boolean(op.closed), error: op.error ?? null, person: op.person?.name ?? null, role: op.person?.role ?? null, department: op.department ?? null, due: op.dueClock ?? null, secondary: Boolean(op.secondary), practice: Boolean(op.practice) }));
  return { system: v.system, mode: v.mode, legacy: Boolean(v.legacy), case: v.case, ops };
}

function describe(w, links, hotelDay) {
  const autopilot = Boolean(w.data?.autopilot);
  const calls = w.calls.filter((c) => c.status !== "cancelled").map((c) => callView(c, autopilot));
  const ended = endedAt(w);
  const decision = links.decisions.get(w.id);
  const trigger = triggerOf(w);
  return {
    id: w.id,
    type: w.type,
    label: w.label,
    title: w.title,
    lead: w.lead,
    agents: agentsOf(w),
    trigger,
    triggerName: TRIGGER_NAMES[w.trigger] ?? TRIGGERS[trigger],
    autopilot,
    signal: decision?.kind === "autopilot" ? decision.title : null,
    guest: w.guestName ? { id: w.guestId ?? null, name: w.guestName } : null,
    status: w.status,
    statusText: w.statusText,
    group: statusGroup(w),
    createdAt: w.createdAt,
    updatedAt: w.updatedAt,
    day: hotelDay(w.createdAt),
    clock: w.clock ?? null,
    endedAt: ended,
    durationSec: ended ? Math.max(0, Math.round((Date.parse(ended) - Date.parse(w.createdAt)) / 1000)) : null,
    value: valueOf(w, calls),
    steps: w.steps.map(stepView),
    calls,
    emails: (links.emails.get(w.id) ?? []).map(emailView),
    messages: links.messages.get(w.id) ?? [],
    inbound: (links.inbound.get(w.id) ?? []).map(inboundView),
    sourceEmail: links.started.has(w.id) ? inboundView(links.started.get(w.id)) : null,
    decision: decision ? decisionView(decision) : null,
    source: sourceView(w),
    crm: crmOf(w),
  };
}

const searchText = (op) =>
  [op.id, op.title, op.label, op.guest?.name, op.statusText, op.decision?.title, op.decision?.detail, op.crm?.case?.number, op.crm?.case?.bookingRef, op.crm?.case?.departmentName, ...op.agents.map((k) => AGENTS[k]?.name), ...op.calls.map((c) => c.contact), ...op.steps.map((s) => `${s.title} ${s.detail ?? ""}`), ...op.inbound.map((m) => `${m.subject} ${m.from ?? ""}`)]
    .filter(Boolean)
    .join("\n")
    .toLowerCase();

/** Whether an operation passes the filters; `skip` leaves one facet out (for the counts beside each option). */
function matches(op, f, text, skip = null) {
  if (skip !== "type" && f.type && op.type !== f.type) return false;
  if (skip !== "status" && f.status && op.group !== f.status) return false;
  if (skip !== "trigger" && f.trigger && op.trigger !== f.trigger) return false;
  if (skip !== "agent" && f.agent !== "all" && !op.agents.includes(f.agent)) return false;
  return !f.q || text.get(op).includes(f.q);
}

/** Emails, WhatsApp and SMS by mission, decisions by mission, emails received by mission, and the agents' activity that belongs to no mission. */
function collect(inPeriod) {
  const emails = new Map();
  const messages = new Map();
  const decisions = new Map();
  const inbound = new Map();
  const started = new Map();
  const outside = { conversations: [], emails: [], messages: [], decisions: [] };
  const push = (map, key, value) => (map.get(key) ?? map.set(key, []).get(key)).push(value);
  for (const e of mailer.list()) {
    if (e.workflowId) push(emails, e.workflowId, e);
    else if (e.agentKey && inPeriod(e.createdAt)) outside.emails.push(e);
  }
  for (const m of inbox.list()) {
    if (m.workflowId) push(inbound, m.workflowId, m);
    if (m.startedMissionId) started.set(m.startedMissionId, m);
  }
  for (const [channel, list] of [["whatsapp", whatsapp.list()], ["sms", sms.list()]]) {
    for (const m of list) {
      if (m.direction !== "out" || !m.agentKey || m.handset) continue;
      if (m.workflowId) push(messages, m.workflowId, messageView(m, channel));
      else if (inPeriod(m.createdAt)) outside.messages.push({ agent: m.agentKey, channel });
    }
  }
  for (const d of autonomy.decisions()) {
    // An email's decision belongs to the mission's emails received (below), not to what started the mission.
    if (d.missionId && d.kind !== "email") {
      if (!decisions.has(d.missionId)) decisions.set(d.missionId, d);
    } else if (!d.missionId && d.mode !== "shadow" && d.agent && inPeriod(d.at)) outside.decisions.push(d);
  }
  for (const c of crm.listConversations()) {
    if (!c.workflowId && c.agentKey && c.connectedAt && inPeriod(c.startedAt)) outside.conversations.push(c);
  }
  return { emails, messages, decisions, inbound, started, outside };
}

function emptyTally() {
  return {
    missions: { total: 0, led: 0, assisted: 0, completed: 0, running: 0, attention: 0 },
    steps: 0,
    calls: { count: 0, minutes: 0, voice: 0, voiceMinutes: 0, simulated: 0, simulatedMinutes: 0 },
    conversations: { count: 0, minutes: 0 },
    emails: { count: 0, outside: 0 },
    messages: { count: 0, whatsapp: 0, sms: 0, outside: 0 },
    decisions: { count: 0, outside: 0 },
    value: { total: 0, byCategory: zeroValue(), assisted: 0 },
    lastAt: null,
  };
}

/**
 * One agent's work across the operations (`key` null: the whole workforce, where "assisted" counts hand-offs between
 * agents). A mission's value goes to its lead; agents who acted in it get it as assisted value. Activity outside
 * missions (guest conversations, chat replies, emails and decisions of their own) counts when `outside` is given.
 */
function tally(ops, key, outside) {
  const t = emptyTally();
  const mine = (agent) => (key === null ? true : agent === key);
  for (const op of ops) {
    if (key !== null && !op.agents.includes(key)) continue;
    const lead = key === null || op.lead === key;
    t.missions.total += 1;
    if (lead) {
      t.missions.led += 1;
      if (["completed", "running", "attention"].includes(op.group)) t.missions[op.group] += 1;
      t.value.total += op.value.total;
      for (const [k, v] of Object.entries(op.value.byCategory)) t.value.byCategory[k] += v;
    } else {
      t.missions.assisted += 1;
      if (op.value.booked) t.value.assisted += op.value.total;
    }
    if (key === null) t.missions.assisted += op.agents.length - 1;
    t.steps += op.steps.filter((s) => s.status === "done" && (key === null ? own(AGENTS, s.actor) : s.actor === key)).length;
    for (const c of op.calls) {
      if (!PLACED.has(c.status) || !mine(c.agent)) continue;
      const minutes = c.durationSec / 60;
      Object.assign(t.calls, { count: t.calls.count + 1, minutes: t.calls.minutes + minutes });
      if (c.simulated) Object.assign(t.calls, { simulated: t.calls.simulated + 1, simulatedMinutes: t.calls.simulatedMinutes + minutes });
      else Object.assign(t.calls, { voice: t.calls.voice + 1, voiceMinutes: t.calls.voiceMinutes + minutes });
    }
    t.emails.count += op.emails.filter((e) => mine(e.agent)).length;
    for (const m of op.messages) if (mine(m.agent)) t.messages[m.channel] += 1;
    if (op.decision && mine(op.decision.agent)) t.decisions.count += 1;
    t.decisions.count += op.inbound.filter((m) => mine(m.agent)).length;
    t.lastAt = later(t.lastAt, op.updatedAt);
  }
  if (outside) {
    for (const c of outside.conversations) {
      if (!mine(c.agentKey)) continue;
      t.conversations.count += 1;
      if (!CHATS.has(c.channel)) t.conversations.minutes += (c.durationSec ?? 0) / 60;
      t.lastAt = later(t.lastAt, c.endedAt ?? c.startedAt);
    }
    t.emails.outside = outside.emails.filter((e) => mine(e.agentKey)).length;
    for (const m of outside.messages) {
      if (!mine(m.agent)) continue;
      t.messages[m.channel] += 1;
      t.messages.outside += 1;
    }
    t.decisions.outside = outside.decisions.filter((d) => mine(d.agent)).length;
    t.emails.count += t.emails.outside;
    t.decisions.count += t.decisions.outside;
  }
  t.messages.count = t.messages.whatsapp + t.messages.sms;
  for (const k of ["minutes", "voiceMinutes", "simulatedMinutes"]) t.calls[k] = round1(t.calls[k]);
  t.conversations.minutes = round1(t.conversations.minutes);
  return t;
}

function facet(ops, f, text, name, keyOf, labels) {
  const counts = new Map();
  for (const op of ops) if (matches(op, f, text, name)) counts.set(keyOf(op), (counts.get(keyOf(op)) ?? 0) + 1);
  return Object.entries(labels).map(([id, label]) => ({ id, label, count: counts.get(id) ?? 0 }));
}

/** GET /api/agent-ops: the agents' summaries, the operations that match the filters (newest first) and their totals; `view=summary` gives the agents' summaries only. */
export function agentOps(query) {
  const f = parseFilters(query);
  const today = hotelToday();
  const from = addDays(today, 1 - f.days);
  const dayFormat = new Intl.DateTimeFormat("en-CA", { timeZone: config.hotel.timeZone });
  const hotelDay = (iso) => {
    const at = Date.parse(iso ?? "");
    return Number.isFinite(at) ? dayFormat.format(at) : "";
  };
  const inPeriod = (iso) => hotelDay(iso) >= from;

  const links = collect(inPeriod);
  const ops = workflows
    .list()
    .filter((w) => inPeriod(w.createdAt))
    .map((w) => describe(w, links, hotelDay));
  const text = new Map(ops.map((op) => [op, searchText(op)]));
  const matching = ops.filter((op) => matches(op, f, text, "agent"));
  const selected = matching.filter((op) => f.agent === "all" || op.agents.includes(f.agent));
  // Activity outside missions belongs to the agent too, as long as no mission filter narrows the view.
  const scoped = Boolean(f.type || f.status || f.trigger || f.q);
  const outside = scoped ? null : links.outside;
  const agents = Object.values(AGENTS).map((a) => ({ key: a.key, name: a.name, title: a.title, department: a.department ?? null, summary: a.summary ?? null, ...tally(matching, a.key, outside) }));
  if (param(query, "view") === "summary") return { at: new Date().toISOString(), today, from, filters: f, agents };

  return {
    at: new Date().toISOString(),
    today,
    from,
    filters: f,
    scoped,
    options: {
      days: PERIODS,
      types: facet(ops, f, text, "type", (op) => op.type, Object.fromEntries(Object.values(PLAYBOOKS).map((p) => [p.type, p.label]))),
      statuses: facet(ops, f, text, "status", (op) => op.group, STATUS_GROUPS),
      triggers: facet(ops, f, text, "trigger", (op) => op.trigger, TRIGGERS),
    },
    agents,
    totals: tally(matching, f.agent === "all" ? null : f.agent, outside),
    total: selected.length,
    truncated: selected.length > MAX_OPERATIONS,
    operations: selected.slice(0, MAX_OPERATIONS),
    rates: { aiCostPerCallMinute: RATES.aiCostPerCallMinute, staffRatePerHour: RATES.staffRatePerHour },
    categories: CATEGORIES,
  };
}

// ---- the last 30 days per agent, from the Eventhouse ----

const HISTORY_DAYS = 30;
const HISTORY_TTL_MS = 10 * 60_000;
const HISTORY_RETRY_MS = 60_000;

/** Missions each agent led (by type and guest tier, for the value), helped with and per day, plus the warnings it acted on. */
export const HISTORY_KQL = [
  "let today = HotelDayStart();",
  `let since = today - ${HISTORY_DAYS}d;`,
  "let m = HotelMissions() | where Timestamp >= since and Timestamp < today;",
  "union",
  '  (m | summarize Led = count(), Completed = countif(Status == "completed"), StaffMinutes = sumif(StaffMinutes, Status == "completed") by Agent = Lead),',
  '  (m | where Status == "completed" | summarize n = count() by Agent = Lead, Key = strcat(Type, "|completed|", GuestTier) | summarize Types = make_bag(bag_pack(Key, n)) by Agent),',
  `  (m | summarize n = count() by Agent = Lead, Day = format_datetime(Timestamp + ${HOTEL_UTC_OFFSET_H}h, "yyyy-MM-dd") | summarize Days = make_bag(bag_pack(Day, n)) by Agent),`,
  "  (m | mv-expand Helper = Agents to typeof(string) | where Helper != Lead | summarize Assisted = count() by Agent = Helper),",
  '  (HotelDetections() | where Timestamp >= since and Timestamp < today and State in ("resolved", "scheduled") and isnotempty(Agent) | summarize n = count(), v = sum(ValueQar) by Agent, Key = strcat(Category, "|", DetectionId) | summarize Warnings = make_bag(bag_pack(Key, bag_pack("n", n, "v", v))) by Agent)',
  "| summarize Led = sum(Led), Completed = sum(Completed), StaffMinutes = sum(StaffMinutes), Assisted = sum(Assisted), Types = make_bag(Types), Warnings = make_bag(Warnings), Days = make_bag(Days) by Agent",
  "| where isnotempty(Agent)",
].join("\n");

const bag = (value) => {
  if (value && typeof value === "object") return value;
  try {
    return value ? JSON.parse(value) : {};
  } catch {
    return {};
  }
};

/** One agent's 30 days, valued by the value ledger's rules (the missions it led and the warnings it acted on). */
export function historyRow(row, anchor, adr) {
  const counts = {};
  for (const [key, n] of Object.entries(bag(row.Types))) counts[`mission|${key}`] = { n: Number(n) || 0, v: 0 };
  for (const [key, x] of Object.entries(bag(row.Warnings))) counts[`warning|${key}`] = { n: Number(x?.n) || 0, v: Number(x?.v) || 0 };
  const byCategory = zeroValue();
  // The missions' value before AI cost: the 30 days do not have each agent's call minutes.
  for (const c of valueLines(counts, { adr }).categories) if (c.key !== "aicost") byCategory[c.key] = c.subtotal;
  const days = bag(row.Days);
  return {
    led: Number(row.Led ?? 0),
    completed: Number(row.Completed ?? 0),
    assisted: Number(row.Assisted ?? 0),
    valueQar: Object.values(byCategory).reduce((sum, v) => sum + v, 0),
    byCategory,
    series: Array.from({ length: HISTORY_DAYS }, (_, i) => Number(days[addDays(anchor, i - HISTORY_DAYS)] ?? 0)),
  };
}

class AgentHistory {
  #cache = null;
  #loading = null;

  /** The cached 30 days; a stale or missing answer starts a read in the background and says "loading" meanwhile. */
  get() {
    if (!fabric.enabled) return null;
    const anchor = hotelToday();
    const cached = this.#cache?.anchor === anchor ? this.#cache : null;
    if (cached && Date.now() < cached.until) return cached.value;
    this.#loading ??= this.#load(anchor).finally(() => (this.#loading = null));
    return cached?.value ?? { status: "loading", source: "fabric", days: HISTORY_DAYS };
  }

  async #load(anchor) {
    const started = Date.now();
    try {
      const rows = await fabric.query(HISTORY_KQL, { timeoutMs: 20_000 });
      const { adr } = (await valueLedger.history()).basis;
      const agents = Object.fromEntries(rows.filter((r) => r.Agent).map((r) => [r.Agent, historyRow(r, anchor, adr)]));
      const value = { status: "ok", source: "fabric", database: fabric.database, days: HISTORY_DAYS, from: addDays(anchor, -HISTORY_DAYS), to: addDays(anchor, -1), queryMs: Date.now() - started, agents, at: new Date().toISOString() };
      this.#cache = { anchor, until: Date.now() + HISTORY_TTL_MS, value };
    } catch (error) {
      const previous = this.#cache?.anchor === anchor && this.#cache.value.status === "ok" ? this.#cache.value : null;
      const value = previous ? { ...previous, stale: true } : { status: "error", source: "fabric", days: HISTORY_DAYS, note: `Microsoft Fabric could not be read: ${clip(error.message, 140)}` };
      this.#cache = { anchor, until: Date.now() + HISTORY_RETRY_MS, value };
    }
  }

  /** The history is valued again on the next read (Admin › AI value & ROI changed). */
  forget() {
    if (this.#cache) this.#cache = { ...this.#cache, until: 0 };
  }
}

export const agentHistory = new AgentHistory();
onValueModelChange(() => agentHistory.forget());
