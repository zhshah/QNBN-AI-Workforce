import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";
import { EventEmitter } from "node:events";
import path from "node:path";
import { readJson, writeQueue } from "./store.js";

/**
 * The platform's event bus: every module's notable moments (a mission finished, an alarm was raised, an approval was
 * decided, an email arrived…) as one kind of event. Designed processes start on them (Designer › "When something
 * happens"), outside systems subscribe to them (Integration Hub › Outbound webhooks) and a mission's story can be read
 * across modules by its correlation ID. Modules keep their own emitters: server/platform-events-wiring.js publishes
 * from them, and each event type is defined once in the catalog with the fields it carries.
 *
 * Publishing never throws into the module that publishes, and never waits for a subscriber: subscribers run later, one
 * at a time each, and an event published while a subscriber handles another counts one level deeper (at most
 * MAX_DEPTH), so a process that reacts to its own events can't loop for ever. A type that floods (more than PER_MINUTE
 * a minute) is held back until the minute passes; what was dropped is counted in the catalog.
 */

const FILE = process.env.PLATFORM_EVENTS_FILE || path.join(import.meta.dirname, "..", "data", "platform-events.json");
const KEEP = 1_000;
const MAX_DEPTH = 4;
const PER_MINUTE = 240;
const SAVE_MS = 5_000;
const TYPE = /^[a-z][a-z0-9-]*(\.[a-z0-9-]+){1,3}$/;
// Never kept or forwarded: anything that looks like a secret.
const SECRET_KEY = /secret|password|passwd|token|apikey|api_key|authorization|signature|cookie|credential/i;
const FIELD_TYPES = new Set(["text", "number", "boolean", "date", "list", "object"]);
export const OPERATORS = ["equals", "not_equals", "contains", "not_contains", "greater", "less", "is_empty", "not_empty", "in"];
const ENVELOPE_KEYS = new Set(["id", "type", "occurredAt", "source", "subject", "actor", "correlationId", "causationId", "summary", "data"]);

const clip = (value, max) => String(value ?? "").replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "").slice(0, max);

/** A value made safe to keep and forward: strings clipped, at most 50 items, 60 keys and 5 levels, no secrets. */
export function sanitize(value, depth = 0) {
  if (value === null || value === undefined) return null;
  if (typeof value === "string") return clip(value, 2_000);
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "boolean") return value;
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value.toISOString();
  if (Buffer.isBuffer(value) || ArrayBuffer.isView(value)) return "[binary]";
  if (typeof value !== "object" || depth >= 5) return typeof value === "object" ? "[…]" : null;
  if (Array.isArray(value)) return value.slice(0, 50).map((item) => sanitize(item, depth + 1));
  const out = {};
  for (const [key, item] of Object.entries(value).slice(0, 60)) {
    if (SECRET_KEY.test(key) || typeof item === "function") continue;
    out[clip(key, 80)] = sanitize(item, depth + 1);
  }
  return out;
}

/** A value inside an event by its path ("data.status", "subject.id"); a path that names no envelope field reads data. */
export function valueAt(event, field) {
  const parts = String(field ?? "").split(".").filter(Boolean);
  if (!parts.length) return undefined;
  let node = ENVELOPE_KEYS.has(parts[0]) ? event : event?.data;
  for (const part of parts) {
    if (node === null || node === undefined) return undefined;
    node = Array.isArray(node) && /^\d+$/.test(part) ? node[Number(part)] : node[part];
  }
  return node;
}

const typeMatches = (pattern, type) => pattern === "*" || pattern === type || (pattern.endsWith(".*") && type.startsWith(pattern.slice(0, -1)));
const text = (value) => (value === null || value === undefined ? "" : typeof value === "object" ? JSON.stringify(value) : String(value)).trim().toLowerCase();

/** Whether one condition holds: the same operators as the Designer's condition step, plus "in" (a comma-separated list). */
export function conditionHolds(actual, op, expected) {
  const a = text(actual);
  const e = text(expected);
  switch (op) {
    case "equals":
      return a === e;
    case "not_equals":
      return a !== e;
    case "contains":
      return Array.isArray(actual) ? actual.some((item) => text(item) === e) : a.includes(e);
    case "not_contains":
      return Array.isArray(actual) ? !actual.some((item) => text(item) === e) : !a.includes(e);
    case "greater":
    case "less": {
      const x = Number(actual);
      const y = Number(expected);
      if (Number.isFinite(x) && Number.isFinite(y)) return op === "greater" ? x > y : x < y;
      const dx = Date.parse(actual);
      const dy = Date.parse(expected);
      return Number.isFinite(dx) && Number.isFinite(dy) ? (op === "greater" ? dx > dy : dx < dy) : false;
    }
    case "is_empty":
      return a === "" || a === "[]" || a === "{}";
    case "not_empty":
      return !(a === "" || a === "[]" || a === "{}");
    case "in":
      return e.split(",").map((item) => item.trim()).filter(Boolean).includes(a);
    default:
      return false;
  }
}

/** Whether an event matches a filter: { types: ["workflow.*", …], where: [{ field, op, value }, …] } (every condition). */
export function matches(event, { types = ["*"], where = [] } = {}) {
  if (!event?.type) return false;
  if (!(types?.length ? types : ["*"]).some((pattern) => typeMatches(pattern, event.type))) return false;
  return (where ?? []).every((c) => conditionHolds(valueAt(event, c.field), c.op, c.value));
}

/** A filter as given (a Designer trigger, a webhook): checked, with every problem listed. */
export function checkFilter(input = {}) {
  const errors = [];
  const types = [...new Set((Array.isArray(input.types) ? input.types : [input.types]).map((t) => clip(t, 80).trim()).filter(Boolean))].slice(0, 20);
  for (const t of types) if (t !== "*" && !TYPE.test(t.endsWith(".*") ? `${t.slice(0, -2)}.x` : t)) errors.push(`“${clip(t, 40)}” is not an event type (module.event, or module.* for all of a module's)`);
  if (!types.length) errors.push("Choose at least one event type");
  const where = (Array.isArray(input.where) ? input.where : []).slice(0, 10).map((c) => ({ field: clip(c?.field, 120).trim(), op: OPERATORS.includes(c?.op) ? c.op : null, value: clip(c?.value, 300) }));
  where.forEach((c, i) => {
    if (!/^[A-Za-z0-9_.-]{1,120}$/.test(c.field)) errors.push(`Condition ${i + 1}: choose the field it checks`);
    if (!c.op) errors.push(`Condition ${i + 1}: choose how it compares (${OPERATORS.join(", ")})`);
  });
  if (errors.length) throw Object.assign(new Error(errors.join(" · ")), { status: 400, errors });
  return { types, where };
}

class PlatformEvents extends EventEmitter {
  #types = new Map();
  #history = [];
  #subscribers = new Set();
  #stats = new Map();
  #scope = new AsyncLocalStorage();
  #write = writeQueue(FILE, "platform-events");
  #saveTimer = null;
  #warned = new Set();

  constructor() {
    super();
    this.setMaxListeners(0);
  }

  async load() {
    const data = await readJson(FILE);
    if (data?.version !== 1 || !Array.isArray(data.events)) return;
    // Events published while the app started stay, newest first, ahead of the kept ones.
    const seen = new Set(this.#history.map((e) => e.id));
    this.#history = [...this.#history, ...data.events.filter((e) => !seen.has(e.id))].slice(0, KEEP);
  }

  /**
   * Defines an event type for the catalog: { type: "module.event", module, title, description, fields: [{ key, label,
   * type }], sample }. `fields` describe `data` (what triggers and webhooks filter on); `sample` is an example `data`.
   */
  define({ type, module, title, description = "", fields = [], sample = null }) {
    if (!TYPE.test(String(type))) throw new Error(`Event type “${type}”: lower-case module.event (letters, digits, hyphens)`);
    const def = {
      type,
      module: clip(module, 60) || "Platform",
      title: clip(title, 120) || type,
      description: clip(description, 600),
      fields: (Array.isArray(fields) ? fields : []).slice(0, 40).map((f) => ({ key: clip(f?.key, 80), label: clip(f?.label ?? f?.key, 80), type: FIELD_TYPES.has(f?.type) ? f.type : "text" })).filter((f) => f.key),
      sample: sample ? sanitize(sample) : null,
      defined: true,
    };
    this.#types.set(type, def);
    return def;
  }

  /** Every event type: defined ones and any published without a definition, with how many and when last. */
  catalog() {
    return [...this.#types.values()]
      .map((def) => ({ ...def, ...this.#statsOf(def.type) }))
      .sort((a, b) => a.module.localeCompare(b.module) || a.title.localeCompare(b.title));
  }

  type(type) {
    return this.#types.get(type) ?? null;
  }

  #statsOf(type) {
    const s = this.#stats.get(type);
    return { count: s?.count ?? 0, last: s?.last ?? null, dropped: s?.dropped ?? 0 };
  }

  /**
   * Publishes an event; returns its envelope, or null when it was held back (a loop or a flood). `meta`: { source,
   * subject: { kind, id, name }, actor: { kind, name, id }, correlationId (a mission's ID ties its events together),
   * summary (one line a person reads) }. Never throws.
   */
  publish(type, data = {}, meta = {}) {
    try {
      if (!TYPE.test(String(type))) return this.#warn(`bad-type:${type}`, `[events] “${clip(type, 60)}” is not an event type: not published`);
      const scope = this.#scope.getStore();
      const depth = scope ? scope.depth + 1 : 0;
      const stats = this.#stats.get(type) ?? { count: 0, last: null, dropped: 0, minute: 0, inMinute: 0 };
      this.#stats.set(type, stats);
      if (depth > MAX_DEPTH) {
        stats.dropped += 1;
        return this.#warn(`loop:${type}`, `[events] ${type} held back: published ${depth} events deep (a loop between subscribers)`);
      }
      const minute = Math.floor(Date.now() / 60_000);
      if (stats.minute !== minute) Object.assign(stats, { minute, inMinute: 0 });
      if (++stats.inMinute > PER_MINUTE) {
        stats.dropped += 1;
        return this.#warn(`flood:${type}:${minute}`, `[events] ${type} held back: more than ${PER_MINUTE} in a minute`);
      }
      const def = this.#types.get(type) ?? this.define({ type, module: meta.source ?? type.split(".")[0], title: type });
      const event = {
        id: `EV-${randomUUID()}`,
        type,
        version: 1,
        occurredAt: new Date().toISOString(),
        source: clip(meta.source ?? def.module, 60),
        subject: meta.subject ? sanitize({ kind: meta.subject.kind ?? null, id: meta.subject.id ?? null, name: meta.subject.name ?? null }) : null,
        actor: meta.actor ? sanitize({ kind: meta.actor.kind ?? null, name: meta.actor.name ?? null, id: meta.actor.id ?? null }) : null,
        correlationId: clip(meta.correlationId ?? scope?.correlationId ?? "", 120) || null,
        causationId: scope?.id ?? null,
        depth,
        summary: clip(meta.summary ?? def.title, 240),
        data: sanitize(data ?? {}),
      };
      Object.assign(stats, { count: stats.count + 1, last: event.occurredAt });
      this.#history.unshift(event);
      if (this.#history.length > KEEP) this.#history.length = KEEP;
      this.#scheduleSave();
      for (const sub of this.#subscribers) if (matches(event, sub.filter)) this.#deliver(sub, event);
      try {
        this.emit("event", event);
      } catch (error) {
        console.error("[events] a listener failed:", error.message);
      }
      return event;
    } catch (error) {
      console.error(`[events] ${clip(type, 60)} not published:`, error.message);
      return null;
    }
  }

  // Each subscriber gets its events one at a time, in order, after the publisher has moved on.
  #deliver(sub, event) {
    sub.queue = sub.queue.then(
      () =>
        new Promise((resolve) => {
          setImmediate(() =>
            this.#scope.run({ depth: event.depth, id: event.id, correlationId: event.correlationId }, async () => {
              try {
                await sub.handler(event);
              } catch (error) {
                this.#warn(`sub:${sub.name}:${Math.floor(Date.now() / 60_000)}`, `[events] ${sub.name} could not handle ${event.type}: ${error.message}`);
              }
              resolve();
            }),
          );
        }),
    );
  }

  /** Calls `handler(event)` for every event matching `filter` ({ types, where }); returns the function that stops it. */
  subscribe(handler, { types = ["*"], where = [], name = "a subscriber" } = {}) {
    const sub = { handler, filter: { types, where }, name: clip(name, 80), queue: Promise.resolve() };
    this.#subscribers.add(sub);
    return () => this.#subscribers.delete(sub);
  }

  /** Waits until every subscriber has handled what was published so far (the tests, and a restart). */
  async drain() {
    for (let i = 0; i < 5; i++) await Promise.all([...this.#subscribers].map((s) => s.queue));
  }

  /** The newest events first: of some types, of one mission (correlationId), since a time, at most `limit`. */
  recent({ types = null, correlationId = null, since = null, limit = 100 } = {}) {
    const from = since ? Date.parse(since) : null;
    const out = [];
    for (const event of this.#history) {
      if (from && Date.parse(event.occurredAt) <= from) break;
      if (types?.length && !types.some((pattern) => typeMatches(pattern, event.type))) continue;
      if (correlationId && event.correlationId !== correlationId) continue;
      out.push(event);
      if (out.length >= Math.min(Math.max(1, limit), KEEP)) break;
    }
    return out;
  }

  get(id) {
    return this.#history.find((e) => e.id === id) ?? null;
  }

  #scheduleSave() {
    if (this.#saveTimer) return;
    this.#saveTimer = setTimeout(() => {
      this.#saveTimer = null;
      this.#write(JSON.stringify({ version: 1, events: this.#history }));
    }, SAVE_MS);
    this.#saveTimer.unref?.();
  }

  #warn(key, message) {
    if (!this.#warned.has(key)) {
      this.#warned.add(key);
      if (this.#warned.size > 500) this.#warned.clear();
      console.warn(message);
    }
    return null;
  }

  /** The tests: no history, no subscribers, no counts (the types stay defined). */
  resetForTests() {
    this.#history = [];
    this.#subscribers.clear();
    this.#stats.clear();
  }
}

export const platformEvents = new PlatformEvents();
export const defineEvent = (def) => platformEvents.define(def);
export const publish = (type, data, meta) => platformEvents.publish(type, data, meta);
