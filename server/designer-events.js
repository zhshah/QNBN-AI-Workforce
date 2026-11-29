// Event triggers: a designed process set to start "When something happens" (trigger "event") starts by itself for each
// platform event (server/platform-events.js) that matches it: one of the event types it names ("email.received",
// "monitoring.*") with every condition it sets on the event's data. The run is about the event: {record.<field>} reads
// the event's data, {event} is its summary, {event.type} and {event.id} the event itself.
//
// As the other automatic starts (server/designer-watch.js), only the running edition's processes start, and only once
// their trigger is switched on; the lead agent's job rules apply. Each process starts at most `perHour` runs an hour,
// never for an event one of its own running missions published (its correlation ID is the mission's), and never for an
// action or a mission event of the same process: on top of the event bus's own depth limit, a process can't loop.
import { matches, platformEvents } from "./platform-events.js";
import { designer } from "./designer.js";
import { industry } from "./industry.js";

const HOUR = 3_600_000;
const KEEP = 10;
const FINAL = new Set(["completed", "cancelled", "rejected"]);
const clip = (text, max) => String(text ?? "").replace(/\s+/g, " ").trim().slice(0, max);

/** An event as the record a run is about: its data are the record's fields, its summary the record's name. */
export function eventRecord(event) {
  return {
    source: "event",
    id: event.id,
    name: clip(event.summary || event.type, 120),
    recipient: null,
    link: null,
    values: event.data && typeof event.data === "object" ? event.data : {},
    event: { id: event.id, type: event.type, summary: clip(event.summary, 240) || null, occurredAt: event.occurredAt ?? null, source: event.source ?? null, subject: event.subject ?? null, actor: event.actor ?? null, correlationId: event.correlationId ?? null },
  };
}

class DesignerEvents {
  #unsubscribe = null;
  // Each process's starts in the last hour (ms), and the last things that happened to its trigger.
  #starts = new Map();
  #recent = new Map();
  #warned = new Set();
  // The mission engine (server/workflows.js; the tests put their own in) and how a run starts.
  #engine = null;
  #start = null;

  /** Listens to every event, once; `startRun(scenario, event)` starts a run (the mission engine by default). */
  start(startRun = null) {
    if (startRun) this.#start = startRun;
    if (this.#unsubscribe) return;
    this.#unsubscribe = platformEvents.subscribe((event) => this.handle(event), { types: ["*"], name: "Designer: processes that start when something happens" });
  }

  stop() {
    this.#unsubscribe?.();
    this.#unsubscribe = null;
  }

  /** The tests: the engine runs start in ({ get(id), start(type, input) }), or null for server/workflows.js. */
  useEngine(engine) {
    this.#engine = engine ?? null;
  }

  /** The running edition's processes whose event trigger is switched on. */
  #armed() {
    const edition = industry.active().id;
    return designer.scenarios().filter((s) => s.trigger?.type === "event" && s.trigger.armed === true && (!s.industry || s.industry === edition));
  }

  /** Starts every switched-on process the event matches; returns what it did: [{ scenarioId, missionId | skipped | error }]. */
  async handle(event, { now = Date.now() } = {}) {
    const scenarios = this.#armed().filter((s) => matches(event, { types: s.trigger.events, where: s.trigger.where }));
    if (!scenarios.length) return [];
    const engine = this.#engine ?? (await import("./workflows.js")).workflows;
    const out = [];
    for (const s of scenarios) {
      const loop = this.#loop(event, s, engine);
      if (loop) {
        this.#note(s.id, { at: new Date(now).toISOString(), eventId: event.id, type: event.type, skipped: loop });
        out.push({ scenarioId: s.id, skipped: loop });
        continue;
      }
      const lastHour = (this.#starts.get(s.id) ?? []).filter((at) => now - at < HOUR);
      this.#starts.set(s.id, lastHour);
      const perHour = s.trigger.perHour ?? 20;
      if (lastHour.length >= perHour) {
        const skipped = `already started ${perHour} times in the last hour (its limit)`;
        this.#note(s.id, { at: new Date(now).toISOString(), eventId: event.id, type: event.type, skipped });
        const key = `${s.id}|${Math.floor(now / HOUR)}`;
        if (!this.#warned.has(key)) {
          this.#warned.add(key);
          console.warn(`[designer-events] “${s.name}” reached its limit of ${perHour} runs an hour: further events are left until the hour has passed`);
        }
        out.push({ scenarioId: s.id, skipped });
        continue;
      }
      try {
        const mission = await (this.#start ?? ((scenario, e) => engine.start("custom", { scenario, record: eventRecord(e), trigger: "event" })))(s, event);
        lastHour.push(now);
        this.#note(s.id, { at: new Date(now).toISOString(), eventId: event.id, type: event.type, missionId: mission?.id ?? null });
        out.push({ scenarioId: s.id, missionId: mission?.id ?? null });
      } catch (error) {
        const reason = clip(error.message, 200);
        this.#note(s.id, { at: new Date(now).toISOString(), eventId: event.id, type: event.type, error: reason });
        out.push({ scenarioId: s.id, error: reason });
        console.error(`[designer-events] “${s.name}” could not start for ${event.type} (${event.id}): ${reason}`);
      }
    }
    if (this.#warned.size > 500) this.#warned.clear();
    return out;
  }

  /** Why an event must not start this process (a loop), or null. */
  #loop(event, s, engine) {
    const mission = event.correlationId ? engine.get(event.correlationId) : null;
    const ours = mission?.type === "custom" && mission.data?.scenarioId === s.id;
    if (ours && !FINAL.has(mission.status)) return "published by one of its own running missions";
    // Mission events name their process (processId); an action's names it through its mission.
    if (/^(action|mission)\./.test(event.type) && (ours || event.data?.processId === s.id || event.data?.scenarioId === s.id)) return "an action or a mission of the same process";
    return null;
  }

  #note(id, entry) {
    this.#recent.set(id, [entry, ...(this.#recent.get(id) ?? [])].slice(0, KEEP));
  }

  /** Where a process's event trigger stands: switched on, its runs in the last hour and its last starts (and skips). */
  status(s, { now = Date.now() } = {}) {
    if (s?.trigger?.type !== "event") return null;
    return { armed: s.trigger.armed === true, perHour: s.trigger.perHour ?? 20, lastHour: (this.#starts.get(s.id) ?? []).filter((at) => now - at < HOUR).length, recent: (this.#recent.get(s.id) ?? []).slice(0, 5) };
  }

  /** The tests: no starts counted and nothing noted. */
  resetForTests() {
    this.#starts.clear();
    this.#recent.clear();
    this.#warned.clear();
  }
}

export const designerEvents = new DesignerEvents();
