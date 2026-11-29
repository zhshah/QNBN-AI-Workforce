import { randomBytes } from "node:crypto";
import { EventEmitter } from "node:events";
import path from "node:path";
import { readJson, writeQueue } from "./store.js";

/**
 * The platform's actions: everything the platform can do, defined once (server/actions/*.js) with its inputs, outputs,
 * the person's permission it needs (Access management), the agent operation that governs it when an AI agent does it
 * (server/agent-access.js, tightened by the guardrails) and its risk. Designed processes run them (Designer › "Run a
 * platform action" and "AI agent job"), the AI agents use them as tools, the AI Orchestrator plans with them, the
 * assistant reads with them and Microsoft 365 Copilot calls them over MCP. Every run is checked, logged and published
 * as an event (server/platform-events-wiring.js); the result is always plain data, never an exception, so a model or a
 * process can say what happened: { ok, status, summary, data, link }.
 *
 * Statuses: done · invalid (the inputs) · forbidden (the person's role) · blocked (the agent's permissions or a
 * guardrail) · needs_approval (the agent must ask a person first) · unavailable (not in this edition, or not set up) ·
 * failed (it ran and did not succeed).
 */

const LOG_FILE = process.env.PLATFORM_ACTIONS_FILE || path.join(import.meta.dirname, "..", "data", "platform-actions.json");
const KEEP = 300;
const ID = /^[a-z][a-z0-9-]*(\.[a-z0-9-]+){1,2}$/;
const MAX_DATA = 24_000;

export const RISKS = {
  read: "Reads information",
  write: "Changes records",
  send: "Sends to people or outside systems",
  money: "Commits money",
};
export const INPUT_TYPES = ["text", "longtext", "number", "integer", "boolean", "email", "phone", "date", "datetime", "enum", "list", "json"];
const LIMITS = { text: 500, longtext: 8_000, email: 254, phone: 32, date: 10, datetime: 40, enum: 120 };
const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,}$/;
const PHONE = /^\+?[0-9][0-9 ()-]{5,24}$/;

const clip = (value, max) => String(value ?? "").replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "").trim().slice(0, max);
const fail = (status, summary, extra = {}) => ({ ok: false, status, summary: clip(summary, 400), data: null, link: null, ...extra });

// Access management, the agents' permissions and the industry, loaded once the module graph has settled: this module is
// imported by the engine and the agents, which those modules' own imports may reach.
let deps = null;
const depsReady = Promise.all([import("./access.js"), import("./agent-access.js"), import("./industry.js")]).then(([a, aa, ind]) => {
  deps = { access: a.access, checkRole: a.checkRole, agentAccess: aa.agentAccess, OPERATION: aa.OPERATION, industry: ind.industry };
  return deps;
});
const currentEdition = () => {
  try {
    return deps?.industry.active()?.id ?? null;
  } catch {
    return null;
  }
};

const ACTIONS = new Map();

function checkInputDef(input, actionId) {
  const key = String(input?.key ?? "");
  if (!/^[a-zA-Z][a-zA-Z0-9_]{0,39}$/.test(key)) throw new Error(`${actionId}: input “${key}” needs a key of letters, digits or _`);
  const type = INPUT_TYPES.includes(input.type) ? input.type : "text";
  const options = type === "enum" ? (Array.isArray(input.options) ? input.options : []).map((o) => (typeof o === "object" ? { value: String(o.value), label: String(o.label ?? o.value) } : { value: String(o), label: String(o) })) : null;
  if (type === "enum" && !options.length) throw new Error(`${actionId}: input “${key}” is a choice with no options`);
  return {
    key,
    label: clip(input.label ?? key, 80),
    type,
    required: Boolean(input.required),
    help: clip(input.help, 300),
    ...(options ? { options } : {}),
    ...(input.max ? { max: Number(input.max) } : {}),
    ...(input.min !== undefined ? { min: Number(input.min) } : {}),
    ...(input.placeholder ? { placeholder: clip(input.placeholder, 120) } : {}),
    ...(input.default !== undefined ? { default: input.default } : {}),
  };
}

/**
 * Defines an action. `def`: { id: "module.verb", module, title, description, inputs: [{ key, label, type, required,
 * help, options, max, min, default }], outputs: [{ key, label, type }], risk: read|write|send|money, permission: the
 * person's permission (null: any role), agentOp: the agent operation (null: none), editions: [ids] (null: every one),
 * amountFrom: an input key holding an amount in QAR, timeoutMs, run: async (input, ctx) => ({ summary, data, link }) }.
 */
export function defineAction(def) {
  if (!ID.test(String(def?.id))) throw new Error(`Action id “${def?.id}”: lower-case module.verb`);
  if (typeof def.run !== "function") throw new Error(`${def.id}: no run function`);
  if (!Object.hasOwn(RISKS, def.risk)) throw new Error(`${def.id}: risk must be ${Object.keys(RISKS).join(", ")}`);
  const action = Object.freeze({
    id: def.id,
    module: clip(def.module, 60) || def.id.split(".")[0],
    title: clip(def.title, 120) || def.id,
    description: clip(def.description, 900),
    inputs: Object.freeze((def.inputs ?? []).map((i) => checkInputDef(i, def.id))),
    outputs: Object.freeze((def.outputs ?? []).map((o) => ({ key: clip(o.key, 60), label: clip(o.label ?? o.key, 80), type: clip(o.type ?? "text", 20) }))),
    risk: def.risk,
    permission: def.permission ?? null,
    agentOp: def.agentOp ?? null,
    editions: Array.isArray(def.editions) && def.editions.length ? Object.freeze([...def.editions]) : null,
    amountFrom: def.amountFrom ?? null,
    timeoutMs: Math.min(Math.max(Number(def.timeoutMs) || 60_000, 1_000), 300_000),
    run: def.run,
  });
  ACTIONS.set(action.id, action);
  return action;
}

export const getAction = (id) => ACTIONS.get(id) ?? null;

/** An action as the console, the Designer and the API show it (without its code). */
export function describe(action) {
  const { run, ...rest } = action;
  return { ...rest, riskLabel: RISKS[action.risk] };
}

/** Whether an action is offered in this edition. */
const inEdition = (action, edition = currentEdition()) => !action.editions || !edition || action.editions.includes(edition);

/**
 * The actions on offer: in this edition (or `edition`), that the person may run (`identity`), that the agent is not
 * denied (`agent`), of some risks (`risks`) or some ids (`ids`).
 */
export function listActions({ identity = null, agent = null, risks = null, ids = null, edition = undefined } = {}) {
  const ed = edition === undefined ? currentEdition() : edition;
  return [...ACTIONS.values()]
    .filter((a) => inEdition(a, ed))
    .filter((a) => !risks?.length || risks.includes(a.risk))
    .filter((a) => !ids || ids.includes(a.id))
    .filter((a) => !identity || personMay(identity, a).ok)
    .filter((a) => !agent || !a.agentOp || !deps || deps.agentAccess.decide(agent, a.agentOp).mode !== "deny")
    .sort((a, b) => a.module.localeCompare(b.module) || a.title.localeCompare(b.title));
}

function personMay(identity, action, amount = null) {
  if (!deps) return { ok: false, message: "The platform is still starting" };
  return action.permission === null ? deps.checkRole(identity) : deps.access.check(identity, action.permission, { amount });
}

// ---- the inputs ----

function coerce(spec, raw) {
  if (raw === undefined || raw === null || raw === "") return { value: undefined };
  switch (spec.type) {
    case "number":
    case "integer": {
      const n = typeof raw === "number" ? raw : Number(String(raw).replace(/[, ]/g, ""));
      if (!Number.isFinite(n)) return { error: "a number" };
      const v = spec.type === "integer" ? Math.round(n) : n;
      if (spec.min !== undefined && v < spec.min) return { error: `at least ${spec.min}` };
      if (spec.max !== undefined && v > spec.max) return { error: `at most ${spec.max}` };
      return { value: v };
    }
    case "boolean": {
      if (typeof raw === "boolean") return { value: raw };
      const t = String(raw).trim().toLowerCase();
      if (["true", "yes", "1", "on"].includes(t)) return { value: true };
      if (["false", "no", "0", "off"].includes(t)) return { value: false };
      return { error: "yes or no" };
    }
    case "list": {
      const items = Array.isArray(raw) ? raw : String(raw).split(/[,\n;]/);
      const list = items.map((item) => clip(typeof item === "object" ? JSON.stringify(item) : item, 300)).filter(Boolean).slice(0, spec.max ?? 50);
      return list.length ? { value: list } : { value: undefined };
    }
    case "json": {
      let value = raw;
      if (typeof raw === "string") {
        try {
          value = JSON.parse(raw);
        } catch {
          return { error: "JSON" };
        }
      }
      if (value === null || typeof value !== "object") return { error: "a JSON object or list" };
      return JSON.stringify(value).length > (spec.max ?? 20_000) ? { error: `JSON of at most ${spec.max ?? 20_000} characters` } : { value };
    }
    case "enum": {
      const t = clip(raw, LIMITS.enum);
      const found = spec.options.find((o) => o.value.toLowerCase() === t.toLowerCase() || o.label.toLowerCase() === t.toLowerCase());
      return found ? { value: found.value } : { error: `one of ${spec.options.map((o) => o.value).join(", ")}` };
    }
    default: {
      const max = spec.max ?? LIMITS[spec.type] ?? 500;
      const value = spec.type === "longtext" ? String(raw).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "").trim().slice(0, max) : clip(raw, max);
      if (!value) return { value: undefined };
      if (spec.type === "email" && !EMAIL.test(value)) return { error: "an email address" };
      if (spec.type === "phone" && !PHONE.test(value)) return { error: "a phone number" };
      if (spec.type === "date" && !/^\d{4}-\d{2}-\d{2}$/.test(value)) return { error: "a date (YYYY-MM-DD)" };
      if (spec.type === "datetime" && !Number.isFinite(Date.parse(value))) return { error: "a date and time" };
      return { value };
    }
  }
}

/** The inputs checked against the action's: { input } or { errors: ["Subject: required", …] }. Unknown keys are dropped. */
export function checkInput(action, raw = {}) {
  const input = {};
  const errors = [];
  const given = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  for (const spec of action.inputs) {
    const { value, error } = coerce(spec, given[spec.key] ?? spec.default);
    if (error) errors.push(`${spec.label}: ${error}`);
    else if (value === undefined && spec.required) errors.push(`${spec.label}: required`);
    else if (value !== undefined) input[spec.key] = value;
  }
  return errors.length ? { errors } : { input };
}

// ---- the AI models' tools ----

const SCHEMA = {
  text: () => ({ type: "string" }),
  longtext: () => ({ type: "string" }),
  email: () => ({ type: "string", description: "an email address" }),
  phone: () => ({ type: "string", description: "a phone number in international format" }),
  date: () => ({ type: "string", description: "YYYY-MM-DD" }),
  datetime: () => ({ type: "string", description: "ISO 8601 date and time" }),
  number: () => ({ type: "number" }),
  integer: () => ({ type: "integer" }),
  boolean: () => ({ type: "boolean" }),
  enum: (spec) => ({ type: "string", enum: spec.options.map((o) => o.value) }),
  list: () => ({ type: "array", items: { type: "string" } }),
  json: () => ({ type: "object", additionalProperties: true }),
};

/** An action's tool name for a model ("crm.find" → "crm__find"), and back. */
export const toolName = (id) => id.replace(/\./g, "__").replace(/-/g, "_");
export const actionOfTool = (name) => [...ACTIONS.values()].find((a) => toolName(a.id) === name) ?? null;

/** An action as an OpenAI function tool. */
export function toolSchema(action) {
  const properties = {};
  for (const spec of action.inputs) {
    const base = SCHEMA[spec.type](spec);
    const description = [spec.label, spec.help, base.description].filter(Boolean).join(". ");
    properties[spec.key] = { ...base, description: clip(description, 300) };
  }
  return {
    type: "function",
    function: {
      name: toolName(action.id),
      description: clip(`${action.title}. ${action.description}${action.risk === "read" ? "" : ` (${RISKS[action.risk].toLowerCase()})`}`, 1_000),
      parameters: { type: "object", properties, required: action.inputs.filter((i) => i.required).map((i) => i.key), additionalProperties: false },
    },
  };
}

// ---- running ----

class ActionLog extends EventEmitter {
  #entries = [];
  #write = writeQueue(LOG_FILE, "platform-actions");
  #timer = null;

  async load() {
    const data = await readJson(LOG_FILE);
    if (data?.version === 1 && Array.isArray(data.runs)) this.#entries = data.runs.slice(0, KEEP);
  }

  add(entry) {
    this.#entries.unshift(entry);
    if (this.#entries.length > KEEP) this.#entries.length = KEEP;
    if (!this.#timer) {
      this.#timer = setTimeout(() => {
        this.#timer = null;
        this.#write(JSON.stringify({ version: 1, runs: this.#entries }));
      }, 3_000);
      this.#timer.unref?.();
    }
    try {
      this.emit("run", entry);
    } catch (error) {
      console.error("[actions] a listener failed:", error.message);
    }
  }

  recent({ action = null, missionId = null, agent = null, limit = 100 } = {}) {
    return this.#entries.filter((e) => (!action || e.action === action) && (!missionId || e.missionId === missionId) && (!agent || e.agent === agent)).slice(0, Math.min(Math.max(1, limit), KEEP));
  }

  resetForTests() {
    this.#entries = [];
  }
}

export const actionLog = new ActionLog();

const actorOf = (identity) => (identity ? { kind: identity.kind ?? null, name: identity.name ?? null, upn: identity.upn ?? null } : null);
const dataOf = (value) => {
  if (value === undefined) return null;
  const json = JSON.stringify(value ?? null);
  if (json.length <= MAX_DATA) return JSON.parse(json);
  return { truncated: true, preview: json.slice(0, MAX_DATA) };
};

/**
 * Runs an action. `ctx`: { identity: the person it runs for (their role is checked), agent: the AI agent doing it (its
 * permissions and the guardrails are checked), gated: the caller already checked the agent (the workflow engine's own
 * gate), missionId, jobId (the agent job it is a tool call of), step, via: designer|agent|orchestrator|assistant|mcp|console|api,
 * practice }. Never throws.
 */
export async function runAction(id, rawInput = {}, ctx = {}) {
  const started = Date.now();
  const action = ACTIONS.get(id);
  const { identity = null, agent = null, gated = false, missionId = null, jobId = null, step = null, via = "api", practice = false } = ctx;
  const record = (result, input = null) => {
    actionLog.add({ id: `PA-${randomBytes(4).toString("hex").toUpperCase()}`, at: new Date().toISOString(), action: id, title: action?.title ?? id, module: action?.module ?? null, risk: action?.risk ?? null, via, actor: actorOf(identity), agent, missionId, jobId, step, practice, ok: result.ok, status: result.status, summary: result.summary, input: input ? dataOf(input) : null, ms: Date.now() - started });
    return result;
  };
  if (!action) return record(fail("invalid", `There is no action “${clip(id, 60)}”`));
  const d = await depsReady;
  if (!inEdition(action)) return record(fail("unavailable", `${action.title} is not available in this edition`));
  const checked = checkInput(action, rawInput);
  if (checked.errors) return record(fail("invalid", `${action.title}: ${checked.errors.join(" · ")}`, { errors: checked.errors }));
  const input = checked.input;
  const amount = action.amountFrom && Number.isFinite(Number(input[action.amountFrom])) ? Number(input[action.amountFrom]) : null;
  if (identity) {
    const verdict = personMay(identity, action, amount);
    if (!verdict.ok) return record(fail("forbidden", verdict.message ?? `${identity.name ?? "This person"} may not ${action.title.toLowerCase()}`), input);
  }
  if (agent) {
    if (!d.agentAccess.profile(agent)) return record(fail("invalid", `There is no AI agent “${clip(agent, 40)}”`), input);
    if (action.agentOp && !gated) {
      const what = `${action.title.toLowerCase()}${input.title || input.subject ? `: “${clip(input.title ?? input.subject, 80)}”` : ""}`;
      const verdict = d.agentAccess.decide(agent, action.agentOp, { amount, context: { kind: "action", what, missionId } });
      if (verdict.mode === "deny") {
        d.agentAccess.log({ agent, op: action.agentOp, outcome: "blocked", what, amount, missionId, tool: action.id, practice, guardrail: verdict.guardrail ?? null });
        return record(fail("blocked", `Blocked: ${verdict.because ?? verdict.reason ?? "not permitted"}`, { guardrail: verdict.guardrail ?? null }), input);
      }
      if (verdict.mode === "ask") return record(fail("needs_approval", `Needs a person's approval: ${verdict.because ?? verdict.reason ?? d.OPERATION[action.agentOp]?.label ?? action.title}`, { guardrail: verdict.guardrail ?? null, op: action.agentOp, amount }), input);
    }
  }
  let result;
  try {
    let timer;
    const timeout = new Promise((_, reject) => {
      timer = setTimeout(() => reject(Object.assign(new Error(`${action.title} took longer than ${Math.round(action.timeoutMs / 1000)} s`), { status: 504 })), action.timeoutMs);
      timer.unref?.();
    });
    const out = await Promise.race([action.run(input, { identity, agent, missionId, step, via, practice, amount, edition: currentEdition() }), timeout]).finally(() => clearTimeout(timer));
    result = { ok: true, status: "done", summary: clip(out?.summary ?? `${action.title}: done`, 400), data: dataOf(out?.data), link: out?.link ? clip(out.link, 500) : null };
  } catch (error) {
    // An action that needs a person first (a Dynamics 365 write above its approval threshold) says so with needsApproval.
    const status = error?.needsApproval ? "needs_approval" : error?.status === 503 || error?.unavailable ? "unavailable" : error?.status === 400 ? "invalid" : error?.status === 403 ? "forbidden" : "failed";
    result = fail(status, `${action.title}: ${error?.message ?? "it did not succeed"}`);
  }
  // What a person did by hand (not inside a mission, where the mission's own log keeps it) goes in the audit trail.
  if (identity && action.risk !== "read" && !missionId) {
    try {
      d.access.audit(identity, { category: "action", action: `${result.ok ? "Ran" : "Tried"} the platform action “${action.title}”`, target: action.module, detail: result.summary });
    } catch {
      // The audit trail never stops an action that already ran.
    }
  }
  return record(result, input);
}

/** The tests: no actions defined (they define their own). */
export function resetActionsForTests() {
  ACTIONS.clear();
  actionLog.resetForTests();
}
export { depsReady as actionsReady };
