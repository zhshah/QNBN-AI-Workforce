import { EventEmitter } from "node:events";
import path from "node:path";
import { randomBytes } from "node:crypto";
import { chatJson } from "./azure.js";
import { hotelClock } from "./clock.js";
import { config } from "./config.js";
import { industry } from "./industry.js";
import { AGENTS } from "./personas.js";
import { readJson, writeQueue } from "./store.js";

/**
 * Guardrails: the organisation's own rules for its AI workforce, written in plain words and enforced as code on every
 * agent, everywhere the platform checks what an agent may do (a plan's verdict, a mission's step, a call, an approval).
 * A policy can only tighten what roles and each agent's permissions already allow: "ask" sends the action to a person,
 * "deny" refuses it, "redact" removes data before it leaves the organisation (messages to partner agents over A2A).
 * The autonomy switch pauses every agent at once: while it is off, every action that can wait for a person does.
 * Every time a guardrail changes a verdict it is written to the ledger, with the policy and the reason. Whatever a
 * guardrail stopped, held or screened names it by name and number with its rule ("Blocked by the guardrail “…” (GR-T02):
 * …"), and before a policy is added (or switched on) `impact()` says what it would change.
 */

// GUARDRAILS_FILE lets the tests keep their policies away from the app's own data.
const FILE = process.env.GUARDRAILS_FILE || path.join(import.meta.dirname, "..", "data", "guardrails.json");
const MAX_LEDGER = 500;
const MAX_POLICIES = 60;
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const EFFECTS = ["ask", "deny", "redact"];
const RANK = { allow: 0, ask: 1, deny: 2 };
const DATA_KINDS = { phone: "Phone numbers", email: "Email addresses", customers: "Other customers' names", ids: "Record IDs (tickets, circuits, bookings)", money: "Prices and amounts" };
// What a redaction looks for, in this order: [kind, what it says instead, pattern] (other customers' names go by name).
const FINDS = [
  ["email", "email", /[^\s@<>"()]+@[^\s@<>"()]+\.[a-z]{2,}/gi],
  ["phone", "phone number", /\+?\d[\d\s().-]{7,}\d/g],
  ["ids", "record ID", /\b(?:TT|MI|SO|QN|ATH|WF|G)-[\w-]{3,}\b/g],
  ["money", "amount", /\bQAR\s?[\d,.]+\b/gi],
];
// The ledger entries where a guardrail stepped into an action (not its own changes or the autonomy switch).
const STEPPED = new Set(["gate", "plan", "screen"]);
const DAY = 86_400_000;

const newId = (prefix) => `${prefix}-${randomBytes(3).toString("hex").toUpperCase()}`;
const line = (value, max) => String(value ?? "").replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
const bad = (message, status = 400) => Object.assign(new Error(message), { status });
const qar = (n) => `QAR ${Math.round(n).toLocaleString("en-US")}`;
const minutesOf = (hhmm) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));
const nowIso = () => new Date().toISOString();

// Built-in policies, by edition: they show what guardrails do and are set well above everyday amounts so the stories
// run as rehearsed; the "suggested" ones start switched off.
const P = (id, name, text, effect, scope, when = {}, extra = {}) => ({ id, name, text, effect, scope: { ops: [], agents: [], ...scope }, when: { amountOver: null, window: null, ...when }, data: [], enabled: true, source: "pack", ...extra });
const PACKS = {
  telecom: [
    P("GR-T01", "Service credits and waivers above QAR 25,000 need a manager", "Any waiver or credit an agent applies above QAR 25,000 needs the Head of Service Assurance's approval.", "ask", { ops: ["fee.waive"] }, { amountOver: 25_000 }),
    P("GR-T02", "Agents never approve spend above QAR 100,000", "Purchase orders and spend above QAR 100,000 are never approved or raised by an AI agent: a person does it.", "deny", { ops: ["po.approve", "po.request"] }, { amountOver: 100_000 }),
    P("GR-T03", "Data boundary with partners and other operators", "Nothing an agent sends to a partner or another operator's agent may contain phone numbers, email addresses or another client's name.", "redact", { ops: ["partner.request"] }, {}, { data: ["phone", "email", "customers"] }),
    P("GR-T04", "No client calls at night without a person", "Between 22:00 and 06:00 an agent asks a person before it phones anyone, unless a person started the call.", "ask", { ops: ["call.outbound"] }, { window: { from: "22:00", to: "06:00" } }, { enabled: false, suggested: true }),
    P("GR-T05", "Rate changes above 10% are a person's decision", "An agent may not move a price by more than 10% on its own.", "ask", { ops: ["rate.change"] }, { amountOver: 10 }),
  ],
  hospitality: [
    P("GR-H01", "Waivers above QAR 5,000 need the Duty Manager", "Complimentary benefits and fee waivers worth more than QAR 5,000 need the Duty Manager's approval.", "ask", { ops: ["fee.waive"] }, { amountOver: 5_000 }),
    P("GR-H02", "Charges above QAR 10,000 need a person", "An agent never posts a single charge above QAR 10,000 to a guest's bill without a person.", "ask", { ops: ["charge.post"] }, { amountOver: 10_000 }, { enabled: false, suggested: true }),
    P("GR-H03", "Spend above QAR 50,000 always needs the Finance Manager", "Purchase orders and spend above QAR 50,000 always go to the Finance Manager, whatever an agent's own limit.", "ask", { ops: ["po.approve", "po.request"] }, { amountOver: 50_000 }),
    P("GR-H04", "Guests' personal data stays in the hotel", "Nothing an agent sends to a partner's agent may contain phone numbers, email addresses or other guests' names.", "redact", { ops: ["partner.request"] }, {}, { data: ["phone", "email", "customers"] }),
    P("GR-H05", "Rate changes above 30% need the Revenue Manager", "A room rate moved by more than 30% always goes to the Revenue Manager, whatever an agent's own limit.", "ask", { ops: ["rate.change"] }, { amountOver: 30 }),
    P("GR-H06", "Quiet hours for guest calls", "Between 23:00 and 07:00 an agent asks a person before it phones anyone.", "ask", { ops: ["call.outbound"] }, { window: { from: "23:00", to: "07:00" } }, { enabled: false, suggested: true }),
  ],
};

/** Whether `minutes` (since Doha midnight) falls in a window that may run past midnight (22:00 to 06:00). */
function inWindow(window, minutes) {
  if (!window) return true;
  const from = minutesOf(window.from);
  const to = minutesOf(window.to);
  return from <= to ? minutes >= from && minutes < to : minutes >= from || minutes < to;
}

const dohaMinutes = (ms = Date.now()) => {
  const d = new Date(ms + 3 * 3_600_000);
  return d.getUTCHours() * 60 + d.getUTCMinutes();
};

/** Whether policy `p` covers this agent doing this operation: the operations it names (any but reading, when none) and its agents. */
function covers(p, agent, op) {
  if (p.scope.ops.length ? !p.scope.ops.includes(op) : op.endsWith(".read")) return false;
  return !p.scope.agents.length || p.scope.agents.includes(agent);
}

/**
 * Whether policy `p` applies to an action ({ agent, op, amount }): its scope, an amount above its threshold and its hours
 * (`minutes` since Doha midnight; null: at any hour). `amountLater`: the amount is only known when it runs, so it may be above.
 */
function applies(p, { agent, op, amount = null, amountLater = false }, minutes = null) {
  if (!covers(p, agent, op)) return false;
  if (p.when.amountOver != null && !amountLater && !(amount != null && amount > p.when.amountOver)) return false;
  return !p.when.window || minutes == null || inWindow(p.when.window, minutes);
}

const unitText = (op, n) => (op === "rate.change" ? `${n}%` : qar(n));

/** A guardrail's verdict: its effect here, a short reason, the policy by name and number with its rule (`because`), and the policy. */
function verdictOf(p, mode, op, amount) {
  const detail = p.when.amountOver != null && amount != null ? `${unitText(op, amount)} is above ${unitText(op, p.when.amountOver)}` : null;
  const rule = String(p.text || p.name).trim().replace(/[.\s]+$/, "");
  return { mode, reason: `Guardrail “${p.name}” (${p.id})${detail ? `: ${detail}` : ""}`, because: `the guardrail “${p.name}” (${p.id}): ${rule}${detail ? ` (${detail})` : ""}`, policy: { id: p.id, name: p.name, effect: mode } };
}

/** Guardrails by name and number, after "the guardrail": “Data boundary” (GR-T03), or “A” (GR-1) and “B” (GR-2). */
export function named(policies) {
  const names = (policies ?? []).filter((p) => p?.name).map((p) => `“${p.name}”${p.id ? ` (${p.id})` : ""}`);
  if (!names.length) return "the guardrails";
  return `the guardrail${names.length === 1 ? "" : "s"} ${names.length === 1 ? names[0] : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`}`;
}

/** A verdict in words that stand on their own: the guardrail by name and number with its rule, else the verdict's reason. */
export const explain = (v) => (v?.because ? `${v.because[0].toUpperCase()}${v.because.slice(1)}` : (v?.reason ?? null));

/** What a guardrail did to an action: "Blocked by the guardrail “…” (GR-T02): its rule", "Sent to a person by …". */
export function outcomeOf(v) {
  if (!v?.because) return v?.reason ?? null;
  if ((v.guardrail ?? v.policy)?.id === "HALT") return explain(v);
  return `${v.mode === "deny" ? "Blocked by" : v.mode === "redact" ? "Screened by" : "Sent to a person by"} ${v.because}`;
}

/** The error an API answers with when a guardrail refused an action: it names the policy, and carries it ({ id, name, effect }). */
export function guardrailError(v, status = 403) {
  return Object.assign(new Error(outcomeOf(v)), { status, guardrail: v.guardrail ?? v.policy ?? null });
}

/** The kinds of data a redaction looks for that a text carries (other customers' names are found by name, not here). */
export const dataIn = (text) => FINDS.filter(([, , pattern]) => String(text ?? "").match(pattern)).map(([kind]) => kind);

/** A policy as a person or the AI wrote it, checked: known operations, agents and data kinds; sensible numbers. */
export function checkPolicy(input, opKeys) {
  const errors = [];
  const effect = EFFECTS.includes(input?.effect) ? input.effect : null;
  if (!effect) errors.push("Choose what the guardrail does: ask a person, deny or redact");
  const ops = [...new Set((Array.isArray(input?.scope?.ops) ? input.scope.ops : []).map((x) => line(x, 40)))];
  const unknown = ops.filter((op) => !opKeys.includes(op));
  if (unknown.length) errors.push(`Unknown operation${unknown.length > 1 ? "s" : ""}: ${unknown.join(", ")}`);
  const agents = [...new Set((Array.isArray(input?.scope?.agents) ? input.scope.agents : []).map((x) => line(x, 30)))].filter((k) => AGENTS[k]);
  const amount = input?.when?.amountOver === null || input?.when?.amountOver === undefined || input?.when?.amountOver === "" ? null : Number(input.when.amountOver);
  if (amount !== null && !(Number.isFinite(amount) && amount >= 0 && amount <= 1e9)) errors.push("The amount must be a number");
  let window = null;
  if (input?.when?.window?.from || input?.when?.window?.to) {
    window = { from: line(input.when.window.from, 5), to: line(input.when.window.to, 5) };
    if (!HHMM.test(window.from) || !HHMM.test(window.to)) errors.push("Hours must be HH:MM (Doha time)");
  }
  const data = effect === "redact" ? [...new Set((Array.isArray(input?.data) ? input.data : []).filter((k) => DATA_KINDS[k]))] : [];
  if (effect === "redact" && !data.length) errors.push("Say which data is removed (phone numbers, emails, other customers' names, record IDs, amounts)");
  const name = line(input?.name, 90);
  if (!name) errors.push("Give the guardrail a short name");
  if (errors.length) throw Object.assign(bad(errors.join(" · ")), { errors });
  return { name, text: line(input?.text, 400) || name, effect, scope: { ops, agents }, when: { amountOver: amount, window }, data, enabled: input?.enabled !== false };
}

class Guardrails extends EventEmitter {
  #policies = [];
  #ledger = [];
  #halted = null;
  #write = writeQueue(FILE, "guardrails");
  #edition = null;
  #recent = new Map();

  async load() {
    const data = await readJson(FILE);
    if (data?.version === 1) {
      this.#policies = data.policies ?? [];
      this.#ledger = data.ledger ?? [];
      this.#halted = data.halted ?? null;
    }
    this.#seed();
    industry.on?.("change", () => this.#seed());
  }

  #save() {
    return this.#write(JSON.stringify({ version: 1, policies: this.#policies, ledger: this.#ledger.slice(0, MAX_LEDGER), halted: this.#halted }, null, 1));
  }

  /** The active edition's built-in policies are added once (a person's changes to them are kept). */
  #seed() {
    const edition = industry.active().id;
    this.#edition = edition;
    const pack = PACKS[edition] ?? [];
    let added = 0;
    for (const p of pack) {
      if (this.#policies.some((x) => x.id === p.id)) continue;
      this.#policies.push({ ...structuredClone(p), edition, createdBy: "Built in", createdAt: nowIso(), updatedAt: null, hits: 0, lastHitAt: null });
      added++;
    }
    if (added) this.#save();
  }

  get halted() {
    return this.#halted;
  }

  /** The policies that apply in the active edition (built-in ones belong to their edition; a person's apply everywhere unless scoped). */
  #active() {
    const edition = industry.active().id;
    return this.#policies.filter((p) => !p.edition || p.edition === edition);
  }

  /**
   * The guardrails' verdict on one operation (null when none applies): `canAsk` says whether the operation can wait for
   * a person. Pure: the ledger is written by `note()` where the action really happens.
   */
  check(agent, op, { amount = null, canAsk = true, at = Date.now() } = {}) {
    if (this.#halted && canAsk) {
      const reason = `Autonomy is paused (by ${this.#halted.by} at ${this.#halted.clock}): every action waits for a person`;
      return { mode: "ask", reason, because: `${reason[0].toLowerCase()}${reason.slice(1)}`, policy: { id: "HALT", name: "Autonomy paused", effect: "ask" } };
    }
    let worst = null;
    const minutes = dohaMinutes(at);
    for (const p of this.#active()) {
      if (!p.enabled || p.effect === "redact" || !applies(p, { agent, op, amount }, minutes)) continue;
      const mode = p.effect === "ask" && !canAsk ? "deny" : p.effect;
      if (!worst || RANK[mode] > RANK[worst.mode]) worst = verdictOf(p, mode, op, amount);
    }
    return worst;
  }

  /** Writes a guardrail's effect on a real action to the ledger (repeats of the same one within a minute are counted once). */
  note({ kind = "gate", agent = null, op = null, amount = null, mode, policy, reason = null, what = null, missionId = null, threadId = null, by = null, detail = null }) {
    const key = `${kind}|${policy?.id}|${agent}|${op}|${missionId}|${threadId}|${what}`;
    if (Date.now() - (this.#recent.get(key) ?? 0) < 60_000) return;
    this.#recent.set(key, Date.now());
    if (this.#recent.size > 500) for (const [k, t] of this.#recent) if (Date.now() - t > 60_000) this.#recent.delete(k);
    const entry = { id: newId("GL"), at: nowIso(), clock: hotelClock.hhmm(), edition: industry.active().id, kind, agent, agentName: agent ? (AGENTS[agent]?.name ?? agent) : null, op, amount, mode, policy: policy ?? null, reason: line(reason, 300) || null, what: line(what, 200) || null, missionId, threadId, by, detail: detail ?? null };
    this.#ledger.unshift(entry);
    this.#ledger.length = Math.min(this.#ledger.length, MAX_LEDGER);
    const p = this.#policies.find((x) => x.id === policy?.id);
    if (p) Object.assign(p, { hits: (p.hits ?? 0) + 1, lastHitAt: entry.at });
    this.#save();
    this.emit("change", { type: "ledger", entry });
    return entry;
  }

  /**
   * Data that may not leave the organisation, removed from a message to a partner's agent: the redact policies that
   * apply (`customers`: the names of customers other than `keep`). Returns the text as sent and what was removed.
   */
  screen(text, { op = "partner.request", agent = null, keep = [], customers = [] } = {}) {
    let out = String(text ?? "");
    const removed = [];
    const kinds = new Set();
    const policies = this.#redactors(op, agent);
    for (const p of policies) for (const k of p.data) kinds.add(k);
    const swap = (pattern, label, kind) => {
      out = out.replace(pattern, (match) => {
        removed.push({ kind, text: match.length > 40 ? `${match.slice(0, 37)}…` : match });
        return `[${label} removed]`;
      });
    };
    for (const [kind, label, pattern] of FINDS) if (kinds.has(kind)) swap(pattern, label, kind);
    if (kinds.has("customers")) {
      const keepSet = new Set(keep.map((k) => String(k).toLowerCase()));
      for (const name of [...new Set(customers)].filter((n) => n && n.length > 3 && !keepSet.has(n.toLowerCase())).sort((a, b) => b.length - a.length)) {
        const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        swap(new RegExp(`\\b${escaped}\\b`, "gi"), "another customer", "customers");
      }
    }
    return { text: out, removed, policies: this.redactedBy(removed, { op, agent }) };
  }

  /** The redact guardrails that screen what this agent sends (`op`): by name and number, for the plan and the step that sends. */
  screeners(agent = null, op = "partner.request") {
    return this.#redactors(op, agent).map((p) => ({ id: p.id, name: p.name, effect: "redact" }));
  }

  /** The redact guardrails that removed these items (screen()'s `removed`) from what an agent sent. */
  redactedBy(removed, { op = "partner.request", agent = null } = {}) {
    const kinds = new Set((removed ?? []).map((r) => r.kind));
    return this.#redactors(op, agent)
      .filter((p) => p.data.some((k) => kinds.has(k)))
      .map((p) => ({ id: p.id, name: p.name, effect: "redact" }));
  }

  #redactors(op, agent) {
    return this.#active().filter((p) => p.enabled && p.effect === "redact" && (!p.scope.ops.length || p.scope.ops.includes(op)) && (!p.scope.agents.length || p.scope.agents.includes(agent)));
  }

  // ---------- the autonomy switch ----------

  halt({ by, reason = "" }) {
    if (this.#halted) return this.#halted;
    this.#halted = { by: line(by, 80) || "a person", reason: line(reason, 200) || null, at: nowIso(), clock: hotelClock.hhmm() };
    this.note({ kind: "halt", mode: "ask", policy: { id: "HALT", name: "Autonomy paused" }, reason: this.#halted.reason ?? "Every agent waits for a person", by: this.#halted.by });
    this.#save();
    this.emit("change", { type: "halt", halted: this.#halted });
    console.log(`[guardrails] autonomy paused by ${this.#halted.by}`);
    return this.#halted;
  }

  resume({ by }) {
    if (!this.#halted) return null;
    const was = this.#halted;
    this.#halted = null;
    this.note({ kind: "resume", mode: "allow", policy: { id: "HALT", name: "Autonomy resumed" }, reason: `Paused since ${was.clock}`, by: line(by, 80) || "a person" });
    this.#save();
    this.emit("change", { type: "resume" });
    console.log(`[guardrails] autonomy resumed by ${by}`);
    return was;
  }

  // ---------- managing the policies ----------

  list() {
    return this.#active();
  }

  add(input, { by, opKeys, source = "person" }) {
    if (this.#policies.length >= MAX_POLICIES) throw bad(`At most ${MAX_POLICIES} guardrails`);
    const p = { id: newId("GR"), ...checkPolicy(input, opKeys), edition: input?.allEditions ? null : industry.active().id, source: source === "ai" ? "ai" : "person", createdBy: line(by, 80), createdAt: nowIso(), updatedAt: null, hits: 0, lastHitAt: null };
    this.#policies.push(p);
    this.note({ kind: "policy", mode: p.effect, policy: { id: p.id, name: p.name, effect: p.effect }, reason: "Added", by: p.createdBy });
    this.#save();
    this.emit("change", { type: "policy" });
    return p;
  }

  update(id, input, { by, opKeys }) {
    const p = this.#policies.find((x) => x.id === id);
    if (!p) throw bad("No such guardrail", 404);
    Object.assign(p, checkPolicy({ ...p, ...input, scope: { ...p.scope, ...(input?.scope ?? {}) }, when: { ...p.when, ...(input?.when ?? {}) } }, opKeys), { updatedAt: nowIso(), updatedBy: line(by, 80) });
    this.note({ kind: "policy", mode: p.effect, policy: { id: p.id, name: p.name, effect: p.effect }, reason: input?.enabled === false ? "Switched off" : input?.enabled === true ? "Switched on" : "Changed", by: p.updatedBy });
    this.#save();
    this.emit("change", { type: "policy" });
    return p;
  }

  remove(id, { by }) {
    const p = this.#policies.find((x) => x.id === id);
    if (!p) throw bad("No such guardrail", 404);
    if (p.source === "pack") throw bad("A built-in guardrail can be switched off, not deleted", 409);
    this.#policies = this.#policies.filter((x) => x.id !== id);
    this.note({ kind: "policy", mode: p.effect, policy: { id: p.id, name: p.name, effect: p.effect }, reason: "Deleted", by: line(by, 80) });
    this.#save();
    this.emit("change", { type: "policy" });
  }

  /**
   * A guardrail drafted by the AI from plain words, for a person to review before it is saved (never saved here). The
   * draft passes the same checks as a hand-made one.
   */
  async draft(text, { operations }) {
    const request = line(text, 500);
    if (request.length < 8) throw bad("Describe the rule in a sentence");
    const ops = operations.map((o) => `${o.key}: ${o.label}${o.limit ? (o.unit === "%" ? " (amount = percent)" : " (amount = QAR)") : ""}`).join("\n");
    const agents = Object.values(AGENTS).map((a) => `${a.key}: ${a.name}, ${a.title}`).join("\n");
    const reply = await chatJson(
      [
        {
          role: "system",
          content: `You turn an organisation's rule for its AI agents into a structured guardrail for ${config.hotel.name}. A guardrail only tightens: "ask" = the agent waits for a person's approval, "deny" = the agent may not, "redact" = data is removed from messages sent to partners' agents.
Operations (scope.ops; empty = any action):
${ops}
Agents (scope.agents; empty = every agent):
${agents}
Data kinds for redact: ${Object.entries(DATA_KINDS).map(([k, v]) => `${k} (${v})`).join(", ")}.
Return JSON only: {"name": "short name, max 80 chars", "text": "the rule in one plain sentence", "effect": "ask"|"deny"|"redact", "scope": {"ops": [...], "agents": [...]}, "when": {"amountOver": number|null, "window": {"from": "HH:MM", "to": "HH:MM"}|null}, "data": [...], "explanation": "one sentence on how it will be enforced", "unsupported": "anything in the rule this guardrail cannot enforce, or empty"}`,
        },
        { role: "user", content: request },
      ],
      { maxTokens: 1500, timeoutMs: 40_000 },
    ).catch((error) => {
      throw Object.assign(new Error(`The AI could not draft it: ${String(error.message).slice(0, 160)}`), { status: 502 });
    });
    const policy = checkPolicy(reply, operations.map((o) => o.key));
    return { policy, explanation: line(reply?.explanation, 300) || null, unsupported: line(reply?.unsupported, 300) || null };
  }

  /** What would happen if this agent did this now: the agent's own permission, then each guardrail (named when one decides). */
  test({ agent, op, amount = null, at = null }, base) {
    const when = at && Number.isFinite(Date.parse(at)) ? Date.parse(at) : Date.now();
    const g = this.check(agent, op, { amount, canAsk: base.canAsk, at: when });
    const final = g && RANK[g.mode] > RANK[base.mode] ? g : null;
    return { agent, agentName: AGENTS[agent]?.name ?? agent, op, amount, base: { mode: base.mode, reason: base.reason }, guardrail: g, final: { mode: final?.mode ?? base.mode, reason: final ? outcomeOf(final) : base.reason, by: final ? "guardrail" : "agent permission", guardrail: final?.policy ?? null } };
  }

  /**
   * What a guardrail changes, said before it is added or switched on: the agents and operations whose verdict it tightens
   * (an agent whose own permissions already deny it, or ask a person as it would, is not changed), the steps of the
   * designed processes and of the missions running now it would step into, and how often it stepped in over the last
   * `days` (its ledger) or, for a draft or one that is off, would have (the actions recorded lately, replayed).
   * `input`: a draft, or { id } for one in force. `facts`, gathered by server/routes/guardrails-impact.js: the operations,
   * the agents ({ key, name, title }), own(agent, op, amount) (the agent's own permission: allow, ask or deny), the
   * processes' and running missions' actions ({ agent, op, amount, amountLater, signOff, step, n, title }) and the
   * actions recorded lately ({ at, agent, op, amount, mode, what, missionId, threadId; screen and kinds: a message to a
   * partner's agent and the data it carried }).
   */
  impact(input, { operations, agents, own, processes = [], missions = [], recent = [], days = 7, now = Date.now() }) {
    const saved = input?.id ? this.#active().find((x) => x.id === input.id) : null;
    if (input?.id && !saved) throw bad("No such guardrail", 404);
    const p = saved ?? { id: null, ...checkPolicy({ ...input, name: line(input?.name, 90) || "New guardrail" }, operations.map((o) => o.key)) };
    const label = Object.fromEntries(operations.map((o) => [o.key, o.label]));
    const canAsk = (op) => operations.find((o) => o.key === op)?.modes?.includes("ask") ?? true;
    // An amount condition only ever meets the operations checked with an amount (spend, charges, waivers, rates, records).
    const priced = (op) => Boolean(operations.find((o) => o.key === op && (o.limit || o.amount)));
    const nameOf = (key) => agents.find((a) => a.key === key)?.name ?? key ?? null;
    const list = (xs) => (xs.length > 1 ? `${xs.slice(0, -1).join(", ")} and ${xs.at(-1)}` : (xs[0] ?? ""));
    const count = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
    const redact = p.effect === "redact";
    // A redaction screens what agents send to partners' agents; ask and deny cover the operations named (any but reading).
    const covered = redact ? ["partner.request"].filter((op) => !p.scope.ops.length || p.scope.ops.includes(op)) : p.scope.ops.length ? p.scope.ops : operations.map((o) => o.key).filter((op) => !op.endsWith(".read"));
    const ops = p.when.amountOver != null && !redact ? covered.filter(priced) : covered;
    // What it does to an action: a deny on a step a person signs off leaves the decision to that person.
    const modeOf = (a) => (redact ? "redact" : p.effect === "ask" && !canAsk(a.op) ? "deny" : p.effect === "deny" && a.signOff ? "ask" : p.effect);
    const tightens = (a, before) => (redact ? before !== "deny" : RANK[modeOf(a)] > RANK[before]);
    // An amount only known when it runs is weighed against the agent's own limit just above the guardrail's threshold.
    const changes = (a) => applies(p, a) && tightens(a, own(a.agent, a.op, a.amountLater && p.when.amountOver != null ? p.when.amountOver + 0.01 : (a.amount ?? null)));
    const reach = (p.scope.agents.length ? agents.filter((a) => p.scope.agents.includes(a.key)) : agents).map((a) => ({ ...a, ops: ops.filter((op) => changes({ agent: a.key, op, amountLater: true })) }));
    const touched = reach.filter((a) => a.ops.length);
    const opKeys = ops.filter((op) => touched.some((a) => a.ops.includes(op)));
    const steps = (actions) => actions.filter(changes).map((a) => ({ step: a.step ?? null, n: a.n ?? null, title: a.title ?? label[a.op] ?? a.op, agent: a.agent, agentName: nameOf(a.agent), op: a.op, opLabel: label[a.op] ?? a.op, amount: a.amount ?? null, mode: modeOf(a) }));
    const affected = processes.map((x) => ({ id: x.id, name: x.name, steps: steps(x.actions ?? []) })).filter((x) => x.steps.length);
    const running = missions.map((m) => ({ id: m.id, title: m.title, status: m.status, statusText: m.statusText ?? null, lead: m.lead ?? null, leadName: nameOf(m.lead), steps: steps(m.actions ?? []) })).filter((m) => m.steps.length);

    const since = now - days * DAY;
    const hits = saved?.enabled
      ? this.#ledger.filter((e) => e.policy?.id === p.id && STEPPED.has(e.kind) && Date.parse(e.at) >= since)
      : recent
          .filter((a) => label[a.op] && Date.parse(a.at) >= since && (redact ? a.screen && covers(p, a.agent, a.op) && (a.kinds ?? []).some((k) => p.data.includes(k)) : !a.screen && applies(p, a, dohaMinutes(Date.parse(a.at))) && tightens(a, a.mode ?? "allow")))
          .map((a) => ({ ...a, mode: modeOf(a) }));
    const history = {
      basis: saved?.enabled ? "ledger" : "replay",
      days,
      times: hits.length,
      examples: hits.slice(0, 5).map((e) => ({ at: e.at, agentName: e.agentName ?? nameOf(e.agent), op: e.op ?? null, opLabel: label[e.op] ?? e.op ?? null, what: e.what ?? null, mode: e.mode, missionId: e.missionId ?? null, threadId: e.threadId ?? null })),
    };

    const notes = [];
    const same = p.scope.agents.length ? reach.filter((a) => !a.ops.length).map((a) => a.name) : [];
    if (same.length) notes.push(`Nothing changes for ${list(same)}: their own permissions already ${redact ? "keep them from sending to partners' agents" : "deny it or ask a person"}`);
    const unscreened = redact ? p.scope.ops.filter((op) => op !== "partner.request") : [];
    if (unscreened.length) notes.push(`A redaction screens what agents send to partners' agents (A2A): ${list(unscreened.map((op) => label[op] ?? op))} ${unscreened.length === 1 ? "is" : "are"} not screened`);
    const refused = p.effect === "ask" ? opKeys.filter((op) => !canAsk(op)) : [];
    if (refused.length) notes.push(`${list(refused.map((op) => label[op] ?? op))} cannot wait for a person: ${refused.length === 1 ? "it is" : "they are"} denied instead`);
    const unpriced = p.when.amountOver != null && !redact ? p.scope.ops.filter((op) => !priced(op)) : [];
    if (unpriced.length) notes.push(`${list(unpriced.map((op) => label[op] ?? op))} ${unpriced.length === 1 ? "carries" : "carry"} no amount: “above ${unitText(p.scope.ops.includes("rate.change") ? "rate.change" : null, p.when.amountOver)}” never applies to ${unpriced.length === 1 ? "it" : "them"}`);

    const said = `${saved?.enabled ? "stepped in" : redact ? "would have screened" : "would have stepped in"} ${count(hits.length, redact && !saved?.enabled ? "message" : "time")} in the last ${days} days`;
    const lead = !saved ? "This policy will impact" : saved.enabled ? "This policy impacts" : "Switched on, this policy would impact";
    const parts = [count(touched.length, "agent"), count(opKeys.length, "operation"), count(affected.length, "process", "processes"), ...(running.length ? [`${count(running.length, "mission")} running now`] : []), said];
    const summary = touched.length ? `${lead}: ${parts.join(" · ")}` : `${saved?.enabled ? "This policy changes" : "This policy would change"} nothing for now: ${redact ? "no agent it covers sends to partners' agents" : "the agents it covers already ask a person for this, or may not do it"} · ${said}`;
    return {
      policy: { id: p.id, name: p.name, effect: p.effect, saved: Boolean(saved), enabled: saved ? saved.enabled !== false : true },
      agents: touched.map((a) => ({ key: a.key, name: a.name, title: a.title ?? "", ops: a.ops })),
      operations: opKeys.map((key) => ({ key, label: label[key] ?? key })),
      processes: affected,
      missions: running,
      history,
      notes,
      summary,
    };
  }

  view() {
    const today = new Date(Date.now() + 3 * 3_600_000).toISOString().slice(0, 10);
    const edition = industry.active().id;
    const ledger = this.#ledger.filter((e) => !e.edition || e.edition === edition);
    const todays = ledger.filter((e) => new Date(Date.parse(e.at) + 3 * 3_600_000).toISOString().slice(0, 10) === today);
    return {
      edition: industry.active().id,
      halted: this.#halted,
      policies: this.#active(),
      dataKinds: DATA_KINDS,
      ledger: ledger.slice(0, 150),
      stats: { policies: this.#active().filter((p) => p.enabled).length, today: todays.length, asked: todays.filter((e) => e.mode === "ask" && e.kind !== "halt").length, denied: todays.filter((e) => e.mode === "deny").length, redacted: todays.filter((e) => e.mode === "redact").length },
    };
  }
}

export const guardrails = new Guardrails();
