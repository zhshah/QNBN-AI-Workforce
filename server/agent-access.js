import { EventEmitter } from "node:events";
import path from "node:path";
import { randomBytes } from "node:crypto";
import { config } from "./config.js";
import { hotelClock } from "./clock.js";
import { AGENTS } from "./personas.js";
import { BUILT_IN_SKILLS } from "./skills.js";
import { readJson, writeQueue } from "./store.js";
import { guardrails } from "./guardrails.js";
import { agentIdentity } from "./agent-identity.js";
import { auditLog } from "./audit-log.js";

/**
 * AI agent access management: what each agent may do on its own. Every operation is Allowed, Ask a person (the agent
 * waits for a person's go-ahead) or Denied (the agent says it is not permitted and the step records "blocked by policy",
 * or "blocked by the guardrail …" when one of the organisation's guardrails refused it).
 * Money operations carry a QAR limit; above it the agent asks. The defaults reproduce what each agent does today.
 */

// AGENT_ACCESS_FILE lets the tests keep the agents' permissions and their enforcement log away from the app's own data.
const FILE = process.env.AGENT_ACCESS_FILE || path.join(import.meta.dirname, "..", "data", "agent-access.json");
const ALL = ["allow", "ask", "deny"];
const READ = ["allow", "deny"];
const MAX_EVENTS = 400;
const MAX_REQUESTS = 200;
const RANK = { allow: 0, ask: 1, deny: 2 };

// `limit`: the operation has a limit in the agent's permissions; `amount`: it is checked with an amount without one (a
// guardrail's threshold can apply to it).
export const OPERATIONS = [
  { key: "guest.read", group: "Guests & bookings", label: "Read guest profiles and bookings", description: "Look up a guest's booking, profile, preferences and stay history.", modes: READ },
  { key: "booking.change", group: "Guests & bookings", label: "Change bookings", description: "Make and change reservations, confirm arrivals and check-ins, hold or release room-nights, create bookings.", modes: ALL },
  { key: "charge.post", group: "Guests & bookings", label: "Post charges to the guest bill", description: "Add charges to a guest's folio: services, no-show and late check-out fees, transfers. The limit is per charge.", modes: ALL, limit: true },
  { key: "fee.waive", group: "Guests & bookings", label: "Waive fees", description: "Apply complimentary benefits and waive policy charges (no-show, late check-out, transfers).", modes: ALL, amount: true },
  { key: "rate.change", group: "Guests & bookings", label: "Change room rates", description: "Change the rate a room type sells at on some nights, or the rate on a guest's booking. The limit is how far up or down it may move a rate by itself; bigger changes, or a rate below the floor, go to the designated approver.", modes: ALL, limit: true, unit: "%" },
  { key: "email.send", group: "Messages and calls", label: "Send email", description: "Emails the agent sends: confirmations, purchase orders, work orders, notices.", modes: ALL },
  { key: "whatsapp.send", group: "Messages and calls", label: "Send WhatsApp", description: "WhatsApp messages the agent starts: updates, confirmations and designed steps. Replies in a chat the guest started follow the channel's AI-replies setting.", modes: ALL },
  { key: "sms.send", group: "Messages and calls", label: "Send SMS", description: "Text messages the agent starts (updates and confirmations).", modes: ALL },
  { key: "teams.send", group: "Messages and calls", label: "Send Microsoft Teams messages", description: "Messages the agent sends a colleague in their chat with the app in Microsoft Teams.", modes: ALL },
  { key: "call.outbound", group: "Messages and calls", label: "Place outbound calls", description: "Phone guests, colleagues and partners, and bring a third person into a call.", modes: ALL },
  { key: "partner.request", group: "Messages and calls", label: "Work with partners' AI agents (A2A)", description: "Send requests to partner organisations' AI agents over the Agent2Agent protocol (permits, crews, other operators, suppliers); the data-boundary guardrails apply to what is sent.", modes: ALL },
  { key: "crm.write", group: "CRM and hand-offs", label: "Create and update CRM cases", description: "Its missions as cases in Dynamics 365 Customer Service, with tasks and notes, and the requests it records on a guest.", modes: READ, amount: true },
  { key: "handoff.start", group: "CRM and hand-offs", label: "Hand work to colleagues", description: "Start missions for other agents: transfers, room faults and service requests.", modes: ALL },
  { key: "po.request", group: "Finance and procurement", label: "Raise purchase orders", description: "Draft purchase orders and order parts, fuel and services from suppliers, up to the limit.", modes: ALL, limit: true },
  { key: "po.approve", group: "Finance and procurement", label: "Approve purchase orders on its own", description: "Approve spend without a manager, up to the limit. Above it, or when it may not, the Finance Manager approves.", modes: ALL, limit: true },
  { key: "finance.read", group: "Data access", label: "See finance data", description: "Guest bills, budgets and cost centres.", modes: READ },
  { key: "hr.data", group: "Data access", label: "Use HR data", description: "The staff roster, working hours and shift records.", modes: READ },
  { key: "bms.control", group: "Facilities", label: "Control building systems", description: "Apply changes in the building management system: set points, schedules and equipment modes.", modes: ALL },
  { key: "connection.call", group: "Integrations", label: "Call connected systems' APIs", description: "Call the APIs of the organisation's other systems that Admin › Connections sets up and lets AI agents use (ticketing, billing, ERP or any HTTPS service).", modes: ALL },
];
export const OPERATION = Object.fromEntries(OPERATIONS.map((o) => [o.key, o]));

/** An operation's limit in words: "QAR 2,000", or "5%" for a rate change. */
export const limitText = (op, n) => (OPERATION[op]?.unit === "%" ? `${n}%` : `QAR ${Math.round(n).toLocaleString("en-US")}`);

export const AUTONOMY_LEVELS = {
  autonomous: { label: "Autonomous", detail: "Acts on the hotel's signals on its own, within its permissions and limits." },
  supervised: { label: "Supervised", detail: "Asks a person before it acts on a signal." },
  advisory: { label: "Advisory", detail: "Only flags signals: people decide and act." },
};

export const MODE_LABEL = { allow: "Allowed", ask: "Ask a person", deny: "Denied" };

// Every agent may message, call, record its work in the CRM and read a guest's booking: designed processes give any
// step to any agent. Money, waivers, procurement, HR data and building systems belong to the agents whose jobs use them.
// Calling another system's API through a connection asks a person first, whichever agent it is.
const COMMON = { "guest.read": "allow", "email.send": "allow", "whatsapp.send": "allow", "sms.send": "allow", "teams.send": "allow", "call.outbound": "allow", "partner.request": "allow", "crm.write": "allow", "handoff.start": "allow", "connection.call": "ask" };
const BUILT_IN = {
  concierge: { "booking.change": "allow", "charge.post": "allow", "finance.read": "allow", "rate.change": "allow" },
  frontoffice: { "booking.change": "allow", "finance.read": "allow", "rate.change": "allow" },
  transport: { "booking.change": "allow" },
  operations: { "booking.change": "allow", "bms.control": "allow" },
  finance: { "booking.change": "allow", "charge.post": "allow", "fee.waive": "allow", "po.request": "allow", "po.approve": "allow", "finance.read": "allow" },
  hr: { "hr.data": "allow" },
  it: { "bms.control": "allow" },
};

const clean = (value, max) => String(value ?? "").replace(/\s+/g, " ").trim().slice(0, max);
const newId = (prefix) => `${prefix}-${randomBytes(3).toString("hex").toUpperCase()}`;
const isBuiltIn = (key) => Object.hasOwn(BUILT_IN, key);

/**
 * What the agents' own permissions, limits and autonomy levels stopped, in the audit log. A guardrail's verdict is the
 * platform's guardrail.triggered event and a request for approval its approval.requested and approval.decided events.
 */
function auditEnforcement(e) {
  if (e.guardrail || e.requestId) return;
  const kind = { blocked: ["security", "denied", `Refused by its permissions: ${e.opLabel}`], held: ["security", "info", `Left to a person by its autonomy level: ${e.opLabel}`], asked: ["approval", "info", `Asked a person first: ${e.opLabel}`] }[e.outcome];
  if (!kind) return;
  const [category, outcome, action] = kind;
  auditLog.record({ category, action, outcome, actor: { kind: "agent", name: e.agentName, id: e.agent }, target: e.what, detail: [e.amount != null && OPERATION[e.op] ? limitText(e.op, e.amount) : null, e.tool ? `tool ${e.tool}` : null, e.practice ? "a practice run" : null, "Access management › AI agents"].filter(Boolean).join(" · "), source: "agent-access", correlationId: e.missionId ?? e.conversationId ?? undefined, data: { enforcementId: e.id, op: e.op, outcome: e.outcome, amount: e.amount, tool: e.tool, practice: e.practice || null } });
}

// A new agent starts as its Agent Studio profile says: its channels follow its skills, its autonomy its spending mode.
// Microsoft Teams messages go with the email skill (written messages to colleagues).
const CHANNEL_SKILLS = { "call.outbound": "phone_call", "email.send": "email", "teams.send": "email", "whatsapp.send": "whatsapp", "sms.send": "sms" };
const LEVEL_OF_MODE = { auto: "autonomous", approve: "supervised", suggest: "advisory" };

/** What an agent may do by default: its job today (built-in agents), or what its Agent Studio profile says (new agents). */
export function defaultsFor(key, agent = AGENTS[key]) {
  const ops = Object.fromEntries(OPERATIONS.map((o) => [o.key, { mode: "deny", limit: null }]));
  for (const [op, mode] of Object.entries(COMMON)) ops[op].mode = mode;
  if (isBuiltIn(key)) {
    for (const [op, mode] of Object.entries(BUILT_IN[key])) ops[op].mode = mode;
    // Today the Finance agent approves purchase orders up to the hotel's approval threshold by itself.
    if (key === "finance") ops["po.approve"].limit = config.finance.approvalThreshold;
    // The guest-facing agents may move a rate by up to 5% on their own.
    if (ops["rate.change"].mode === "allow") ops["rate.change"].limit = 5;
    return { ops, autonomy: "autonomous" };
  }
  const skills = new Set(agent?.skills ?? []);
  const mode = Object.hasOwn(LEVEL_OF_MODE, agent?.autonomy?.mode) ? agent.autonomy.mode : "approve";
  for (const [op, skill] of Object.entries(CHANNEL_SKILLS)) if (!skills.has(skill)) ops[op].mode = "deny";
  if (skills.has("bookings")) ops["booking.change"].mode = mode === "suggest" ? "ask" : "allow";
  if (skills.has("bookings")) ops["rate.change"].mode = "ask";
  if (skills.has("analytics")) ops["finance.read"].mode = "allow";
  if (skills.has("iot")) ops["bms.control"].mode = "ask";
  if (skills.has("approvals")) ops["po.approve"] = mode === "auto" ? { mode: "allow", limit: Math.min(1_000_000, Math.max(0, Math.round(Number(agent?.autonomy?.spendLimitQar) || 0))) } : { mode: "ask", limit: null };
  return { ops, autonomy: LEVEL_OF_MODE[mode] };
}

/** The access a new agent would start with, from its Agent Studio profile (shown before the agent is created). */
export function startingAccess(profile) {
  const { ops, autonomy } = defaultsFor(null, { skills: Array.isArray(profile?.skills) ? profile.skills : [], autonomy: profile?.autonomy });
  const list = (mode) => OPERATIONS.filter((o) => ops[o.key].mode === mode).map((o) => ({ key: o.key, label: o.label, limit: ops[o.key].limit }));
  return { autonomy: { key: autonomy, ...AUTONOMY_LEVELS[autonomy] }, allow: list("allow"), ask: list("ask"), deny: list("deny") };
}

function checkLimit(value, op) {
  if (value === null || value === undefined || value === "") return null;
  const n = Number(value);
  if (OPERATION[op]?.unit === "%") {
    if (!Number.isFinite(n) || n < 0 || n > 100) throw Object.assign(new Error(`${OPERATION[op].label}: a limit is a whole percentage from 0 to 100, or empty for no limit`), { status: 400 });
    return Math.round(n);
  }
  if (!Number.isFinite(n) || n < 0 || n > 10_000_000) throw Object.assign(new Error("A limit is a whole amount in QAR from 0 to 10,000,000, or empty for no limit"), { status: 400 });
  return Math.round(n);
}

class AgentAccess extends EventEmitter {
  #overrides = {};
  #requests = [];
  #events = [];
  #waiters = new Map();
  #write = writeQueue(FILE, "agent-access");

  async load() {
    const data = await readJson(FILE);
    if (data?.version !== 1) return;
    this.#overrides = data.agents ?? {};
    this.#requests = data.requests ?? [];
    this.#events = data.events ?? [];
    // A step waiting in the engine when the app stopped cannot resume: its mission goes to a person.
    const expired = this.#requests.filter((r) => r.status === "pending" && r.kind === "gate");
    for (const r of expired) Object.assign(r, { status: "expired", decidedAt: new Date().toISOString(), decidedBy: "the app restarted" });
    if (expired.length) {
      await this.#save();
      for (const r of expired) {
        // Not an approval.decided event (nobody decided): the audit log says it stopped waiting, and why.
        auditLog.record({ category: "approval", action: `An approval request expired: ${r.opLabel ?? r.op}`, outcome: "failure", actor: { kind: "system", name: "The platform" }, target: r.what, detail: `${r.id} · ${r.agentName ?? r.agent} asked; the app restarted before anyone decided, so its mission goes to a person`, source: "agent-access", correlationId: r.missionId ?? undefined, data: { requestId: r.id, agent: r.agent, op: r.op } });
        this.emit("expired", r);
      }
    }
  }

  #save() {
    return this.#write(JSON.stringify({ version: 1, agents: this.#overrides, requests: this.#requests, events: this.#events }, null, 1));
  }

  /** An agent's effective profile: its defaults with the changes people made. */
  profile(key) {
    if (!AGENTS[key]) return null;
    const base = defaultsFor(key);
    const saved = this.#overrides[key] ?? {};
    const ops = {};
    for (const o of OPERATIONS) ops[o.key] = { ...base.ops[o.key], ...(saved.ops?.[o.key] ?? {}) };
    return { ops, autonomy: saved.autonomy ?? base.autonomy, defaults: base, updatedAt: saved.updatedAt ?? null, updatedBy: saved.updatedBy ?? null };
  }

  /** What the agent's own permissions say about one operation: allow, ask or deny, with the reason in words. */
  #own(key, op, amount) {
    const p = this.profile(key);
    const entry = p?.ops[op];
    if (!entry) return { mode: "allow", reason: null, limit: null };
    if (entry.mode === "deny") return { mode: "deny", reason: `“${OPERATION[op].label}” is set to Denied`, limit: entry.limit };
    if (entry.mode === "allow" && entry.limit != null && amount != null && amount > entry.limit) {
      return { mode: OPERATION[op].modes.includes("ask") ? "ask" : "deny", reason: `${limitText(op, amount)} is above its ${limitText(op, entry.limit)} limit`, limit: entry.limit };
    }
    return { mode: entry.mode, reason: entry.mode === "ask" ? `“${OPERATION[op].label}” needs a person's approval` : null, limit: entry.limit };
  }

  /** What the agent's own permissions say, before any guardrail (what a new guardrail would change is weighed against it). */
  own(key, op, amount = null) {
    return this.#own(key, op, amount);
  }

  /**
   * What the policy says about one operation: the agent's own permissions, tightened by the organisation's guardrails
   * (server/guardrails.js), never loosened. An agent whose Microsoft Entra agent identity the organisation's IT has
   * blocked (server/agent-identity.js) may do nothing at all. `context` (a mission and what it does) marks a real action:
   * a guardrail that changed its verdict is written to the guardrails' ledger. A guardrail's verdict names it: `guardrail`
   * ({ id, name, effect }) and `because` (“the guardrail “…” (GR-…): its rule”, for the words a person reads).
   */
  decide(key, op, { amount = null, context = null } = {}) {
    const held = agentIdentity.blocked(key);
    if (held) return { mode: "deny", reason: held.reason, limit: null, identity: true };
    const own = this.#own(key, op, amount);
    if (own.mode === "deny" || !AGENTS[key]) return own;
    const g = guardrails.check(key, op, { amount, canAsk: OPERATION[op]?.modes.includes("ask") ?? true });
    if (!g || RANK[g.mode] <= RANK[own.mode]) return own;
    if (context) guardrails.note({ kind: context.kind ?? "gate", agent: key, op, amount, mode: g.mode, policy: g.policy, reason: g.reason, what: context.what ?? null, missionId: context.missionId ?? null, threadId: context.threadId ?? null, by: context.by ?? null });
    return { ...own, mode: g.mode, reason: g.reason, because: g.because, guardrail: g.policy };
  }

  allows(key, op, options) {
    return this.decide(key, op, options).mode === "allow";
  }

  /** Whether the agent may act on a signal by itself: "act", "ask" (supervised) or "flag" (advisory). */
  autonomy(key) {
    const level = this.profile(key)?.autonomy ?? "autonomous";
    return { level, act: level === "autonomous" ? "act" : level === "supervised" ? "ask" : "flag" };
  }

  // ---- changes from Access management (validated; the caller writes the audit entry) ----

  async setPermissions(key, input, by) {
    if (!AGENTS[key]) throw Object.assign(new Error("Agent not found"), { status: 404 });
    const current = this.profile(key);
    const changes = [];
    const saved = structuredClone(this.#overrides[key] ?? {});
    saved.ops ??= {};
    for (const [op, value] of Object.entries(input?.ops ?? {})) {
      const meta = OPERATION[op];
      if (!meta) throw Object.assign(new Error(`Unknown operation ${clean(op, 40)}`), { status: 400 });
      const mode = value?.mode ?? current.ops[op].mode;
      if (!meta.modes.includes(mode)) throw Object.assign(new Error(`${meta.label}: choose ${meta.modes.map((m) => MODE_LABEL[m]).join(" or ")}`), { status: 400 });
      const limit = meta.limit ? ("limit" in (value ?? {}) ? checkLimit(value.limit, op) : current.ops[op].limit) : null;
      const before = current.ops[op];
      if (before.mode === mode && before.limit === limit) continue;
      changes.push({ op, from: before, to: { mode, limit } });
      const base = current.defaults.ops[op];
      if (base.mode === mode && base.limit === limit) delete saved.ops[op];
      else saved.ops[op] = { mode, limit };
    }
    if (input?.autonomy !== undefined) {
      if (!Object.hasOwn(AUTONOMY_LEVELS, input.autonomy)) throw Object.assign(new Error("Autonomy level must be autonomous, supervised or advisory"), { status: 400 });
      if (input.autonomy !== current.autonomy) {
        changes.push({ op: "autonomy", from: current.autonomy, to: input.autonomy });
        if (input.autonomy === current.defaults.autonomy) delete saved.autonomy;
        else saved.autonomy = input.autonomy;
      }
    }
    if (!changes.length) return { profile: this.profile(key), changes };
    if (!Object.keys(saved.ops).length) delete saved.ops;
    this.#overrides[key] = { ...saved, updatedAt: new Date().toISOString(), updatedBy: by };
    if (!saved.ops && !saved.autonomy) delete this.#overrides[key];
    await this.#save();
    this.emit("change");
    return { profile: this.profile(key), changes };
  }

  async reset(key) {
    if (!AGENTS[key]) throw Object.assign(new Error("Agent not found"), { status: 404 });
    const had = Boolean(this.#overrides[key]);
    delete this.#overrides[key];
    if (had) {
      await this.#save();
      this.emit("change");
    }
    return { profile: this.profile(key), changed: had };
  }

  /** A deleted agent's changed permissions go with it: a later agent given the same key starts from its defaults. */
  async forget(key) {
    if (!Object.hasOwn(this.#overrides, key)) return;
    delete this.#overrides[key];
    await this.#save();
    this.emit("change");
  }

  // ---- the enforcement log: operations the policy blocked or sent to a person (`guardrail`: the guardrail that did) ----

  log({ agent, op, outcome, what, amount = null, missionId = null, conversationId = null, tool = null, requestId = null, practice = false, guardrail = null }) {
    const event = { id: newId("AE"), at: new Date().toISOString(), clock: hotelClock.hhmm(), agent, agentName: AGENTS[agent]?.name ?? agent, op, opLabel: OPERATION[op]?.label ?? (op === "autonomy" ? "Act on its own" : op), outcome, what: clean(what, 200), amount, missionId, conversationId, tool, requestId, practice, ...(guardrail ? { guardrail } : {}) };
    this.#events = [event, ...this.#events].slice(0, MAX_EVENTS);
    this.#save();
    auditEnforcement(event);
    this.emit("change");
    return event;
  }

  events() {
    return [...this.#events];
  }

  // ---- "Ask a person": approval requests ----

  /**
   * Opens a request for a person's decision. Kinds: "gate" (a mission step waits in the engine), "tool" (a conversation
   * tool runs once approved), "mission-tool" (a mission call's tool runs once approved) and "call" (a queued call).
   * `guardrail` ({ id, name, effect }): the guardrail that sent it to a person, named on its cards and linked to.
   */
  async request({ kind, agent, op, opLabel = null, what, detail = null, amount = null, missionId = null, callId = null, conversationId = null, payload = null, practice = false, guardrail = null }) {
    const existing = this.#requests.find((r) => r.status === "pending" && r.kind === kind && r.missionId === missionId && r.callId === callId && r.op === op && kind === "call");
    if (existing) return existing;
    const r = { id: newId("AR"), at: new Date().toISOString(), clock: hotelClock.hhmm(), kind, agent, agentName: AGENTS[agent]?.name ?? agent, op, opLabel: opLabel ?? OPERATION[op]?.label ?? op, what: clean(what, 200), detail: detail ? clean(detail, 300) : null, amount, missionId, callId, conversationId, payload, practice, ...(guardrail ? { guardrail } : {}), status: "pending", decidedAt: null, decidedBy: null };
    this.#requests = [r, ...this.#requests].slice(0, MAX_REQUESTS);
    this.log({ agent, op, outcome: "asked", what, amount, missionId, conversationId, tool: payload?.tool ?? null, requestId: r.id, practice, guardrail });
    await this.#save();
    this.emit("request", r);
    return r;
  }

  get(id) {
    return this.#requests.find((r) => r.id === id) ?? null;
  }

  pending(filter = {}) {
    return this.#requests.filter((r) => r.status === "pending" && Object.entries(filter).every(([k, v]) => r[k] === v));
  }

  requests() {
    return [...this.#requests];
  }

  /** Waits for a person's decision on a "gate" request: true when approved. */
  wait(id) {
    return new Promise((resolve) => this.#waiters.set(id, resolve));
  }

  /** A person's decision; `via` says where they made it ("teams", "app"), when known; `who` ({ id, upn }) is that person. */
  async decideRequest(id, approve, by, { via = null, comment = null, who = null } = {}) {
    const r = this.get(id);
    if (!r) throw Object.assign(new Error("Request not found"), { status: 404 });
    if (r.status !== "pending") throw Object.assign(new Error(`This request was already ${r.status}`), { status: 409 });
    if (r.kind === "gate" && !this.#waiters.has(id)) {
      Object.assign(r, { status: "expired", decidedAt: new Date().toISOString(), decidedBy: "no longer waiting" });
      await this.#save();
      this.emit("decided", r);
      throw Object.assign(new Error("This step is no longer waiting: retry the mission"), { status: 409 });
    }
    Object.assign(r, { status: approve ? "approved" : "declined", decidedAt: new Date().toISOString(), decidedClock: hotelClock.hhmm(), decidedBy: by, via, comment: clean(comment, 300) || null, decider: who?.id || who?.upn ? { id: who.id ?? null, upn: who.upn ?? null } : null });
    this.log({ agent: r.agent, op: r.op, outcome: approve ? "approved" : "declined", what: `${r.what} · ${approve ? "approved" : "declined"} by ${by}`, amount: r.amount, missionId: r.missionId, conversationId: r.conversationId, tool: r.payload?.tool ?? null, requestId: r.id, practice: r.practice });
    await this.#save();
    const resolve = this.#waiters.get(id);
    this.#waiters.delete(id);
    resolve?.(approve);
    this.emit("decided", r);
    this.emit("change");
    return r;
  }

  /** A mission that was cancelled or retried no longer waits: its open requests are declined. */
  async dropFor(missionId, reason) {
    for (const r of this.pending({ missionId })) await this.decideRequest(r.id, false, reason).catch(() => {});
  }

  /** A "gate" request nobody decided in time: it stops waiting (expired, every card copy says so) and its step moves on. */
  async withdraw(id, reason) {
    const r = this.get(id);
    if (r?.status !== "pending") return null;
    Object.assign(r, { status: "expired", decidedAt: new Date().toISOString(), decidedClock: hotelClock.hhmm(), decidedBy: reason });
    this.log({ agent: r.agent, op: r.op, outcome: "expired", what: `${r.what} · ${reason}`, amount: r.amount, missionId: r.missionId, requestId: r.id, practice: r.practice });
    await this.#save();
    const resolve = this.#waiters.get(id);
    this.#waiters.delete(id);
    resolve?.(false);
    this.emit("decided", r);
    this.emit("change");
    return r;
  }

  /** Records what a deferred action did once it ran. */
  async settle(id, result) {
    const r = this.get(id);
    if (!r) return;
    r.result = clean(result, 200);
    await this.#save();
    this.emit("change");
  }

  /** Every agent (the seven built-in ones and those made in the Agent Studio, as they appear) with its profile. */
  view() {
    const events = this.#events;
    return {
      operations: OPERATIONS,
      autonomyLevels: Object.entries(AUTONOMY_LEVELS).map(([key, v]) => ({ key, ...v })),
      agents: Object.keys(AGENTS).map((key) => {
        const a = AGENTS[key];
        const p = this.profile(key);
        const changed = OPERATIONS.filter((o) => p.ops[o.key].mode !== p.defaults.ops[o.key].mode || p.ops[o.key].limit !== p.defaults.ops[o.key].limit).map((o) => o.key);
        return {
          key,
          name: a.name,
          title: a.title,
          department: a.department ?? "",
          summary: a.summary ?? "",
          tone: a.tone ?? "blue",
          custom: Boolean(a.custom),
          origin: a.origin ?? null,
          industry: a.industry ?? null,
          builtIn: isBuiltIn(key),
          skills: a.skills ?? BUILT_IN_SKILLS[key] ?? [],
          studioAutonomy: a.autonomy?.mode ?? null,
          ops: p.ops,
          defaults: p.defaults.ops,
          autonomy: p.autonomy,
          changed: p.autonomy !== p.defaults.autonomy ? [...changed, "autonomy"] : changed,
          updatedAt: p.updatedAt,
          updatedBy: p.updatedBy,
          blockedToday: events.filter((e) => e.agent === key && e.outcome === "blocked" && Date.now() - Date.parse(e.at) < 86_400_000).length,
          pending: this.pending({ agent: key }).length,
        };
      }),
      requests: this.#requests.slice(0, 60),
      events: events.slice(0, 120),
    };
  }
}

export const agentAccess = new AgentAccess();
