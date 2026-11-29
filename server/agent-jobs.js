import { EventEmitter } from "node:events";
import path from "node:path";
import { randomBytes } from "node:crypto";
import { hhmm, hotelClock, parseTime } from "./clock.js";
import { AGENTS } from "./personas.js";
import { readJson, writeQueue } from "./store.js";

/**
 * Job assignment rules for each AI agent: the sources that may give it work (the hotel's signals, guest conversations,
 * people in the console, emails, Dynamics 365), who may assign it a job by hand (roles from Access management) and the
 * hours it takes new jobs. The workflow engine checks them for every mission it starts. The defaults are how the agents
 * work without rules: every source, anyone who may start missions, around the clock.
 */

const FILE = path.join(import.meta.dirname, "..", "data", "agent-jobs.json");
const MAX_LOG = 300;
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;

export const JOB_SOURCES = [
  { key: "signals", label: "Signals and the autopilot", short: "Signals", detail: "The autopilot's signals, the AI watch on the clock, the AI's IoT predictions, monitoring alarms, and designed processes that start by themselves on a schedule or on something that happened in the platform.", triggers: ["signal", "watch", "autonomy", "iot", "alarm", "goal", "schedule", "event"] },
  { key: "conversations", label: "Guest conversations", short: "Guests", detail: "Hand-offs from phone calls, the lobby avatar, WhatsApp, SMS and email conversations.", triggers: ["conversation"] },
  { key: "operators", label: "People in the console", short: "People", detail: "Assign a job, start a mission or a designed process, run a scenario, act on a signal.", triggers: ["operator"] },
  { key: "email", label: "Emails to the hotel", short: "Email", detail: "Emails that arrive in the hotel's mailbox (the concierge answers guests' own emails).", triggers: ["email"] },
  { key: "crm", label: "Dynamics 365", short: "CRM", detail: "Bookings created or changed in Dynamics 365, and records that match a designed process's record trigger.", triggers: ["d365", "record"] },
];
const SOURCE_OF = Object.fromEntries(JOB_SOURCES.flatMap((s) => s.triggers.map((t) => [t, s.key])));

/** The source a mission's trigger belongs to ("signal" → signals, "operator" → operators…). */
export const sourceOf = (trigger) => SOURCE_OF[trigger] ?? "operators";
export const sourceLabel = (key) => JOB_SOURCES.find((s) => s.key === key)?.label ?? key;

const defaults = () => ({ assigners: null, sources: Object.fromEntries(JOB_SOURCES.map((s) => [s.key, true])), hours: null });
const bad = (message) => Object.assign(new Error(message), { status: 400 });
const nameOf = (key) => AGENTS[key]?.name ?? key;
const either = (names) => (names.length <= 1 ? names.join("") : `${names.slice(0, -1).join(", ")} or ${names.at(-1)}`);
const clean = (value, max) => String(value ?? "").replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, max);

/** Whether the hotel time (minutes after midnight) is inside a from-to window; a window past midnight wraps. */
export function inHours(hours, minutes) {
  if (!hours) return true;
  const from = parseTime(hours.from);
  const to = parseTime(hours.to);
  return from < to ? minutes >= from && minutes < to : minutes >= from || minutes < to;
}

class AgentJobs extends EventEmitter {
  #saved = {};
  #log = [];
  #roleName = (id) => id;
  #write = writeQueue(FILE, "agent jobs");

  async load() {
    const data = await readJson(FILE);
    if (data?.version !== 1) return;
    this.#saved = data.agents ?? {};
    this.#log = data.log ?? [];
  }

  #save() {
    return this.#write(JSON.stringify({ version: 1, agents: this.#saved, log: this.#log }, null, 1));
  }

  /** Names roles in messages (Access management owns them; this module may not import it). */
  useRoleNames(fn) {
    this.#roleName = fn;
  }

  /** An agent's rules: what people changed, over the defaults. */
  rules(key) {
    const base = defaults();
    const saved = this.#saved[key] ?? {};
    const rules = { assigners: saved.assigners ?? base.assigners, sources: { ...base.sources, ...(saved.sources ?? {}) }, hours: saved.hours ?? base.hours };
    const changed = [...JOB_SOURCES.filter((s) => !rules.sources[s.key]).map((s) => s.key), rules.assigners && "assigners", rules.hours && "hours"].filter(Boolean);
    return { ...rules, changed, updatedAt: saved.updatedAt ?? null, updatedBy: saved.updatedBy ?? null };
  }

  /** Whether the agent takes a new job from this kind of start right now (its sources and its hours). */
  accepts(key, trigger, { minutes = hotelClock.minutes() } = {}) {
    const r = this.rules(key);
    const source = sourceOf(trigger);
    if (!r.sources[source]) return { ok: false, kind: "source", source, reason: `${nameOf(key)} doesn't take jobs from ${sourceLabel(source).toLowerCase()} (its job rules in Agent 360)` };
    if (!inHours(r.hours, minutes)) return { ok: false, kind: "hours", source, reason: `${nameOf(key)} takes new jobs from ${r.hours.from} to ${r.hours.to} hotel time and it is ${hhmm(minutes)} (its job rules in Agent 360)` };
    return { ok: true, source };
  }

  /** Whether a person ({ name, roles: [{ id, name }] }) may assign this agent a job by hand. */
  mayAssign(key, by) {
    const r = this.rules(key);
    if (!r.assigners) return { ok: true };
    const theirs = by?.roles ?? [];
    if (theirs.some((role) => r.assigners.includes(role.id))) return { ok: true };
    return { ok: false, kind: "role", reason: `Only ${either(r.assigners.map((id) => this.#roleName(id)))} may assign jobs to ${nameOf(key)}; ${by?.name ?? "this person"} has ${theirs.length ? either(theirs.map((x) => x.name)) : "no role"} (job rules in Agent 360)` };
  }

  /** The engine's check for a new mission: its source and the hour, and who assigned it when a person did. */
  check(key, { trigger, by = null }) {
    const verdict = this.accepts(key, trigger);
    if (!verdict.ok || !by) return verdict;
    const allowed = this.mayAssign(key, by);
    return allowed.ok ? verdict : { ...allowed, source: verdict.source };
  }

  /**
   * Changes an agent's rules (validated). `roles` maps each role id to { name, canStart } (Access management);
   * returns the rules and the list of changes for the audit trail.
   */
  async setRules(key, input, by, { roles }) {
    if (!AGENTS[key]) throw Object.assign(new Error("Agent not found"), { status: 404 });
    const current = this.rules(key);
    const next = { assigners: current.assigners, sources: { ...current.sources }, hours: current.hours };
    if (input?.sources !== undefined) {
      if (!input.sources || typeof input.sources !== "object") throw bad("Sources: say which sources may give the agent work");
      for (const [source, on] of Object.entries(input.sources)) {
        if (!JOB_SOURCES.some((s) => s.key === source)) throw bad(`Unknown source ${clean(source, 30)}`);
        if (typeof on !== "boolean") throw bad(`${sourceLabel(source)}: on or off`);
        next.sources[source] = on;
      }
    }
    if (input?.assigners !== undefined) {
      if (input.assigners === null) next.assigners = null;
      else {
        if (!Array.isArray(input.assigners) || !input.assigners.length) throw bad("Who may assign jobs: anyone who may start missions, or at least one role");
        const ids = [...new Set(input.assigners.map(String))];
        const unknown = ids.filter((id) => !roles.has(id));
        if (unknown.length) throw bad(`Unknown role ${clean(unknown[0], 40)}`);
        const idle = ids.filter((id) => !roles.get(id).canStart);
        if (idle.length) throw bad(`${roles.get(idle[0]).name} cannot start missions: give the role “Start missions and scenarios” first`);
        next.assigners = ids;
      }
    }
    if (input?.hours !== undefined) {
      if (input.hours === null) next.hours = null;
      else {
        const from = String(input.hours?.from ?? "");
        const to = String(input.hours?.to ?? "");
        if (!HHMM.test(from) || !HHMM.test(to)) throw bad("Hours: from and to as HH:MM, hotel time");
        if (from === to) throw bad("Hours: from and to must differ (choose Around the clock for all day)");
        next.hours = { from, to };
      }
    }
    if (!Object.values(next.sources).some(Boolean)) throw bad("Leave at least one source on: an agent no source may give work to never works");
    const changes = [];
    for (const s of JOB_SOURCES) if (next.sources[s.key] !== current.sources[s.key]) changes.push({ what: s.label, from: current.sources[s.key] ? "takes jobs" : "no jobs", to: next.sources[s.key] ? "takes jobs" : "no jobs" });
    const assignersText = (ids) => (ids ? ids.map((id) => roles.get(id)?.name ?? id).join(", ") : "anyone who may start missions");
    if (JSON.stringify(next.assigners) !== JSON.stringify(current.assigners)) changes.push({ what: "Who may assign jobs", from: assignersText(current.assigners), to: assignersText(next.assigners) });
    const hoursText = (h) => (h ? `${h.from} to ${h.to}` : "around the clock");
    if (JSON.stringify(next.hours) !== JSON.stringify(current.hours)) changes.push({ what: "Hours it takes new jobs", from: hoursText(current.hours), to: hoursText(next.hours) });
    if (!changes.length) return { rules: this.rules(key), changes };
    const base = defaults();
    const saved = {};
    const sources = Object.fromEntries(Object.entries(next.sources).filter(([s, on]) => on !== base.sources[s]));
    if (Object.keys(sources).length) saved.sources = sources;
    if (next.assigners) saved.assigners = next.assigners;
    if (next.hours) saved.hours = next.hours;
    if (Object.keys(saved).length) this.#saved[key] = { ...saved, updatedAt: new Date().toISOString(), updatedBy: by };
    else delete this.#saved[key];
    await this.#save();
    this.emit("change");
    return { rules: this.rules(key), changes };
  }

  async reset(key) {
    if (!AGENTS[key]) throw Object.assign(new Error("Agent not found"), { status: 404 });
    const had = Boolean(this.#saved[key]);
    delete this.#saved[key];
    if (had) {
      await this.#save();
      this.emit("change");
    }
    return { rules: this.rules(key), changed: had };
  }

  /** A deleted agent's job rules go with it: a later agent given the same key starts from the defaults. */
  async forget(key) {
    if (!Object.hasOwn(this.#saved, key)) return;
    delete this.#saved[key];
    await this.#save();
    this.emit("change");
  }

  /** A job the rules refused (a person's assignment, a start from the console) or held (an automatic start left to a person). */
  log({ agent, trigger, outcome, what, by = null, reason }) {
    const entry = { id: `JR-${randomBytes(3).toString("hex").toUpperCase()}`, at: new Date().toISOString(), clock: hotelClock.hhmm(), agent, agentName: nameOf(agent), source: sourceOf(trigger), outcome, what: clean(what, 160), by: by ? clean(by, 80) : null, reason: clean(reason, 300) };
    this.#log = [entry, ...this.#log].slice(0, MAX_LOG);
    this.#save();
    this.emit("change");
    return entry;
  }

  events(key = null) {
    return key ? this.#log.filter((e) => e.agent === key) : [...this.#log];
  }

  /** Every agent's rules (the operating model shows who may give each agent work). */
  view() {
    return { sources: JOB_SOURCES.map(({ triggers, ...s }) => s), agents: Object.fromEntries(Object.keys(AGENTS).map((key) => [key, this.rules(key)])) };
  }
}

export const agentJobs = new AgentJobs();
