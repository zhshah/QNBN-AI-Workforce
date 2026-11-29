// Record triggers: a designed process that starts by itself for each record of a Dynamics 365 list that matches its
// conditions (a vendor's insurance expiring within 30 days, an agreement whose renewal notice is due, an invoice 45 days
// overdue). An armed scenario's list is read on its schedule; each matching record starts one run, once (the records
// already started are remembered), at most `max` per look. The first look after arming only takes note of what already
// matches, so arming never floods anyone; "Look now" in the designer starts the current matches on request. When
// Dynamics 365 cannot be read nothing starts (the app's stand-in records are not the business's) and it looks again soon.
//
// Another module can arm a watch of its own (attach): the order intake (server/order-intake.js) watches the list new
// orders come from with its own conditions, schedule and start, for the process it chose. While it does, that process's
// own record trigger stays quiet (one watch per process, so a record never starts twice), and the designer's "Look now"
// and "Forget" act on the intake's watch.
//
// A process set to start "when a booking arrives from Dynamics 365" (trigger "d365") starts here too. Where the edition's
// customers have bookings, the booking import (server/dynamics.js) says when one is created or changed in Dynamics 365
// and server/index.js hands it to bookingArrived(): each such process starts once for that booking (or that change to
// it), for its guest. Where they have none (Telecommunications), the Dynamics 365 list that plays the booking's part
// (D365_TRIGGER_LISTS in server/designer.js: the service orders) is watched every few minutes like a record trigger
// without conditions: each new record ("created"), or each new change to a record already there ("changed"), starts one
// run about it, the first look only noting what is there. A process the order intake has taken over is left to it, and
// nothing starts a process twice for the same record, or the same change to it: what started is kept (DESIGNER_WATCH_FILE).
import path from "node:path";
import { createHash } from "node:crypto";
import { readJson, writeQueue } from "./store.js";
import { d365ListOf, designer } from "./designer.js";
import { designerData } from "./designer-data.js";
import { industry } from "./industry.js";
import { crm } from "./crm.js";

// DESIGNER_WATCH_FILE: a different file for what the watches noted and started (the tests use a temporary one).
const FILE = process.env.DESIGNER_WATCH_FILE || path.join(import.meta.dirname, "..", "data", "designer-watch.json");
const write = writeQueue(FILE, "designer-watch");
const TICK_MS = 60_000;
// After a look that could not read Dynamics 365, the next one comes within this many minutes.
const RETRY_MINUTES = 15;
// A record whose run could not start is tried again on the next looks, then left (with the reason) after this many.
const MAX_FAILURES = 3;
const MAX_SEEN = 2_000;
// How often the list that plays the bookings' part is read (minutes), and how many of its records start a run per look.
const D365_EVERY = 5;
const D365_MAX = 10;
const fingerprint = (record) => createHash("sha1").update(JSON.stringify({ source: record?.source, filters: record?.filters })).digest("hex").slice(0, 12);
// A booking's details as Dynamics 365 changes them: a change to any of them is a new change of the booking.
const bookingPrint = (g) => createHash("sha1").update(JSON.stringify({ booking: g.booking ?? null, name: [g.title, g.firstName, g.lastName], email: g.email ?? null, phone: g.phone ?? null, language: g.language ?? null, nationality: g.nationality ?? null })).digest("hex").slice(0, 10);
// A record's values as Dynamics 365 has them: a change to any of them is a new change of the record.
const valuesPrint = (values) => createHash("sha1").update(JSON.stringify(values ?? null)).digest("hex").slice(0, 10);
// What a booking trigger's starts are kept under (its event: a new booking or a change to one).
const bookingsOf = (kind) => ({ source: `bookings:${kind}`, filters: [] });
const eventOf = (s) => (s.trigger?.d365?.event === "changed" ? "changed" : "created");

class DesignerWatch {
  #state = { scenarios: {} };
  #loaded = null;
  #timer = null;
  #start = null;
  #busy = new Set();
  // Watches other modules arm: key → a function giving the watch as it is now, or null while it is off.
  #attached = new Map();
  // The mission engine a "d365" trigger's runs start in (server/workflows.js; the tests put their own in), and how the
  // list that plays the bookings' part is read (designerData.matches; the tests' own).
  #engine = null;
  #read = null;

  /** `startRun(scenario, record)` starts one run (a mission) for a record. */
  async start(startRun) {
    this.#start = startRun;
    await this.#load();
    if (this.#timer) return;
    this.#timer = setInterval(() => this.tick().catch((error) => console.error("[designer-watch]", error.message)), TICK_MS);
    this.#timer.unref?.();
  }

  /** The tests: the engine a "d365" trigger's runs start in ({ start(type, input) }), or null for server/workflows.js. */
  useEngine(engine) {
    this.#engine = engine ?? null;
  }

  /** The tests: how a list is read for a "d365" trigger (source → { rows, live, fallback, … }), or null for Dynamics 365. */
  useReader(read) {
    this.#read = read ?? null;
  }

  /** What the watches noted and started, read once (a look before the start reads it too, and keeps what it did). */
  #load() {
    this.#loaded ??= readJson(FILE).then((saved) => {
      if (saved?.scenarios) this.#state = { ...saved, scenarios: { ...saved.scenarios, ...this.#state.scenarios } };
    });
    return this.#loaded;
  }

  /**
   * Arms another module's watch (the order intake): `watch()` gives it as it is now, or null while it is off: { name,
   * label (who armed it, for the designer), scenario (the process it starts; it takes over that process's own record
   * trigger), record: { source, filters, every, max }, start(scenario, record) (the run; or { skipped: why } for a record
   * it takes care of itself, with failed: true when that is because it could not start yet), paused (why it can't look
   * now), liveOnly (nothing starts unless the records were read from their system), read(source, filters)
   * (designerData.matches by default) and onLook(result) }.
   */
  attach(key, watch) {
    this.#attached.set(key, watch);
  }

  #attachedNow(key) {
    let w = null;
    try {
      w = this.#attached.get(key)?.() ?? null;
    } catch (error) {
      console.error(`[designer-watch] ${key}:`, error.message);
    }
    return w ? { maxFailures: MAX_FAILURES, ...w, key, record: { ...w.record, armed: true } } : null;
  }

  /** The processes an attached watch has taken over now, by scenario id. */
  #claims() {
    const out = new Map();
    for (const key of this.#attached.keys()) {
      const w = this.#attachedNow(key);
      if (w?.scenario?.id) out.set(w.scenario.id, w);
    }
    return out;
  }

  /** The running edition's scenarios with a record trigger (armed or not), but for those an attached watch has taken over. */
  #watched(claims = this.#claims()) {
    const edition = industry.active().id;
    return designer.scenarios().filter((s) => s.trigger?.type === "record" && (!s.industry || s.industry === edition) && !claims.has(s.id));
  }

  /** The running edition's scenarios with an armed record trigger. */
  armed() {
    return this.#watched().filter((s) => s.trigger.record?.armed);
  }

  /** A scenario's own record trigger, as a watch. */
  #ofScenario(s) {
    return { key: s.id, name: s.name, scenario: s, record: s.trigger.record, start: null, maxFailures: MAX_FAILURES };
  }

  /** The running edition's processes that start when a booking (or the record that plays its part) arrives from Dynamics 365, but for those an attached watch has taken over. */
  #d365Scenarios(claims = this.#claims()) {
    const edition = industry.active().id;
    return designer.scenarios().filter((s) => s.trigger?.type === "d365" && (!s.industry || s.industry === edition) && !claims.has(s.id));
  }

  /** A "d365" trigger in an edition without bookings, as a watch of the list that plays their part; null where there are bookings. */
  #ofD365(s, list = d365ListOf(industry.active().id)) {
    if (!list) return null;
    const event = eventOf(s);
    const record = { source: `d365:${event}:${list.source}`, filters: [], every: D365_EVERY, max: D365_MAX, armed: true };
    let all = [];
    return {
      key: s.id,
      name: s.name,
      scenario: s,
      record,
      // Only records read from Dynamics 365 start a run (never the app's stand-ins while it can't be read).
      liveOnly: true,
      maxFailures: MAX_FAILURES,
      read: async () => {
        const result = await (this.#read ?? ((source) => designerData.matches(source, [], { force: true })))(list.source);
        all = result.rows ?? [];
        const text = `${event === "created" ? "New" : "Changed"} ${list.noun}s in Dynamics 365`;
        if (event === "created" || result.fallback || !result.live) return { ...result, text };
        // A change: a record already known whose values are not the ones last noted (one row per change).
        const known = this.#entry(s.id, record).known ?? {};
        const rows = all.filter((r) => known[r.id] && known[r.id] !== valuesPrint(r.values)).map((r) => ({ ...r, id: `${r.id}@${valuesPrint(r.values)}`, recordId: r.id }));
        return { ...result, rows, total: rows.length, text };
      },
      // What a change watch knows afterwards: a new record and a change that started (or was left) are noted; a change
      // that could not start yet, or did not fit in this look, comes back on the next one.
      onLook: async ({ seen, baseline }) => {
        if (event !== "changed") return;
        const e = this.#entry(s.id, record);
        const known = e.known ?? {};
        const next = {};
        for (const r of all) {
          const mark = valuesPrint(r.values);
          next[r.id] = baseline || !known[r.id] || seen.has(`${r.id}@${mark}`) ? mark : known[r.id];
        }
        e.known = next;
        await write(JSON.stringify(this.#state));
      },
      start: (scenario, row) => this.#startD365(scenario, row),
    };
  }

  /** One run about a record of the list that plays the bookings' part, through the mission engine (its job rules apply). */
  async #startD365(scenario, row) {
    const engine = this.#engine ?? (await import("./workflows.js")).workflows;
    const { recordId, ...record } = row;
    return engine.start("custom", { scenario, record: { ...record, id: recordId ?? row.id }, trigger: "d365" });
  }

  /**
   * A booking created or changed in Dynamics 365, as the booking import says (server/dynamics.js, "booking": { guestId,
   * event }): each of the running edition's processes set to start "when a booking arrives from Dynamics 365" on that
   * event starts once for it, for its guest, through the mission engine (the lead agent's job rules apply there). The
   * same booking, or the same change to it, never starts a process twice. An edition whose customers have no bookings
   * starts nothing here (it watches its own list). Returns [{ scenarioId, missionId | skipped | error }].
   */
  async bookingArrived({ guestId = null, event = "created" } = {}) {
    if (industry.active().bookingWatch === false) return [];
    const guest = crm.get(String(guestId ?? ""));
    if (!guest) return [];
    await this.#load();
    const kind = event === "changed" ? "changed" : "created";
    const recordId = kind === "created" ? guest.id : `${guest.id}@${bookingPrint(guest)}`;
    const out = [];
    for (const s of this.#d365Scenarios().filter((x) => eventOf(x) === kind)) {
      const e = this.#entry(s.id, bookingsOf(kind));
      if (e.seen.includes(recordId)) {
        out.push({ scenarioId: s.id, skipped: "already started for this booking" });
        continue;
      }
      // Noted before the run starts: told again about the same booking, it never starts twice.
      e.seen = [...e.seen, recordId].slice(-MAX_SEEN);
      const at = new Date().toISOString();
      let entry;
      try {
        const engine = this.#engine ?? (await import("./workflows.js")).workflows;
        const w = await engine.start("custom", { scenario: s, guest, trigger: "d365" });
        entry = { at, recordId, record: guest.fullName, missionId: w?.id ?? null };
        console.log(`[designer-watch] booking ${kind} for ${guest.id} started “${s.name}”${w?.id ? ` -> ${w.id}` : ""}`);
      } catch (error) {
        entry = { at, recordId, record: guest.fullName, missionId: null, error: String(error.message).slice(0, 160) };
        console.error(`[designer-watch] “${s.name}” could not start for the booking of ${guest.id}: ${error.message}`);
      }
      Object.assign(e, { armed: true, lastAt: at, triedAt: at, error: null, system: "Dynamics 365", query: kind === "created" ? "Bookings created in Dynamics 365" : "Bookings changed in Dynamics 365", started: [entry, ...e.started].slice(0, 25) });
      out.push({ scenarioId: s.id, ...(entry.missionId ? { missionId: entry.missionId } : entry.error ? { error: entry.error } : {}) });
    }
    if (out.length) await write(JSON.stringify(this.#state));
    return out;
  }

  #entry(key, record) {
    const print = fingerprint(record);
    let e = this.#state.scenarios[key];
    // New conditions: the list is a different one, so what was seen no longer counts (and arming starts afresh).
    if (!e || e.print !== print) e = this.#state.scenarios[key] = { print, seen: [], failed: {}, armed: false, lastAt: null, triedAt: null, error: null, lastMatched: null, started: [], query: null, system: null };
    e.failed ??= {};
    return e;
  }

  /** When an entry's next automatic look is due (sooner after a look that could not read Dynamics 365). */
  #dueAt(record, e) {
    const at = e.triedAt ?? e.lastAt;
    if (!at) return Date.now();
    return Date.parse(at) + (e.error ? Math.min(RETRY_MINUTES, record.every) : record.every) * 60_000;
  }

  /** Disarmed: the next arming takes note of what matches then, before anything starts. */
  #disarm(key) {
    const e = this.#state.scenarios[key];
    if (!e?.armed) return false;
    e.armed = false;
    return true;
  }

  async tick() {
    await this.#load();
    let changed = false;
    const claims = this.#claims();
    const due = [];
    for (const s of this.#watched(claims)) {
      if (s.trigger.record?.armed) due.push(this.#ofScenario(s));
      else changed = this.#disarm(s.id) || changed;
    }
    for (const key of this.#attached.keys()) {
      const w = this.#attachedNow(key);
      if (!w) changed = this.#disarm(key) || changed;
      else if (!w.paused) due.push(w);
    }
    for (const s of this.#d365Scenarios(claims)) {
      const w = this.#ofD365(s);
      if (w) due.push(w);
    }
    for (const w of due) {
      const e = this.#entry(w.key, w.record);
      if (!e.armed) await this.#look(w, { baseline: true }).catch((error) => console.error(`[designer-watch] ${w.name}:`, error.message));
      else if (Date.now() >= this.#dueAt(w.record, e)) await this.#look(w).catch((error) => console.error(`[designer-watch] ${w.name}:`, error.message));
    }
    if (changed) await write(JSON.stringify(this.#state));
  }

  /**
   * Looks at a scenario's list now and starts a run for each new matching record (up to its max). `baseline`: the first
   * look after arming, which only notes what matches. `manual`: the designer's "Look now", which also starts records that
   * matched when it was armed; `start` starts those runs as the person who asked (their job rules apply). A process an
   * attached watch has taken over is looked at by that watch, with its own start.
   */
  async check(s, { manual = false, baseline = false, start = null } = {}) {
    const claim = s?.id ? this.#claims().get(s.id) : null;
    if (claim) return this.look(claim.key, { manual });
    // A "d365" trigger looks at the list that plays the bookings' part (bookings themselves start it as they arrive); the
    // first look only notes what is there, as "Look now" before it would start every record of the list.
    if (s?.trigger?.type === "d365") {
      const w = this.#ofD365(s);
      if (!w) return { matched: null, waiting: 0, started: [], baseline: false, note: "It starts as bookings arrive from Dynamics 365: there is nothing to look at" };
      await this.#load();
      return this.#look(w, { manual, baseline: baseline || !this.#entry(w.key, w.record).armed });
    }
    if (s?.trigger?.type !== "record") throw Object.assign(new Error("This scenario has no record trigger"), { status: 400 });
    return this.#look(this.#ofScenario(s), { manual, baseline, start });
  }

  /** An attached watch's look now; until it has taken note of what already matches, that is all it does. */
  async look(key, { manual = true } = {}) {
    const w = this.#attachedNow(key);
    if (!w) throw Object.assign(new Error("This watch is switched off"), { status: 409 });
    if (w.paused) return { paused: w.paused, matched: null, waiting: 0, started: [], baseline: false };
    await this.#load();
    return this.#look(w, { manual, baseline: !this.#entry(w.key, w.record).armed });
  }

  async #look(w, { manual = false, baseline = false, start = null } = {}) {
    if (this.#busy.has(w.key)) return { busy: true, matched: null, waiting: 0, started: [], baseline: false };
    this.#busy.add(w.key);
    try {
      await this.#load();
      const q = w.record;
      const e = this.#entry(w.key, q);
      const now = new Date().toISOString();
      const result = await (w.read ? w.read(q.source, q.filters) : designerData.matches(q.source, q.filters, { force: true }));
      // Dynamics 365 is connected but could not be read, or a watch that takes only records read from their system got the
      // app's stand-ins: no record starts a run, and nothing is noted as seen.
      const unread = result.fallback ? (result.note ?? "Dynamics 365 could not be read") : w.liveOnly && !result.live ? (result.note ?? "The records were not read from Dynamics 365") : null;
      if (unread) {
        Object.assign(e, { triedAt: now, error: unread });
        await write(JSON.stringify(this.#state));
        return { matched: null, waiting: 0, started: [], baseline: false, system: result.system, query: result.text, error: unread };
      }
      const seen = new Set(e.seen);
      // Records that could not start before go after the others, so one that keeps failing never holds up the rest.
      const fresh = baseline ? [] : result.rows.filter((r) => !seen.has(r.id)).sort((a, b) => (e.failed[a.id] ?? 0) - (e.failed[b.id] ?? 0));
      const started = [];
      let tried = 0;
      for (const r of fresh) {
        if (tried >= q.max) break;
        try {
          const run = await (start ?? w.start ?? this.#start)(w.scenario, r);
          seen.add(r.id);
          delete e.failed[r.id];
          // A record the watch's own start takes care of (one it already has, or will try again itself) is noted, and does
          // not count towards the max.
          if (run?.skipped) started.push({ at: now, recordId: r.id, record: r.name, missionId: null, [run.failed ? "error" : "skipped"]: String(run.skipped).slice(0, 160) });
          else {
            tried++;
            started.push({ at: now, recordId: r.id, record: r.name, missionId: run?.id ?? null });
          }
        } catch (error) {
          tried++;
          const tries = (e.failed[r.id] ?? 0) + 1;
          const reason = String(error.message).slice(0, 160);
          const last = tries >= w.maxFailures;
          started.push({ at: now, recordId: r.id, record: r.name, missionId: null, error: last ? `${reason} (not tried again)` : reason });
          // A job rule that holds it (the lead agent's hours) clears by itself: it is tried on the next looks, then left.
          if (last) {
            seen.add(r.id);
            delete e.failed[r.id];
          } else e.failed[r.id] = tries;
        }
      }
      if (baseline) for (const r of result.rows) seen.add(r.id);
      e.seen = [...seen].slice(-MAX_SEEN);
      Object.assign(e, { lastAt: now, triedAt: now, error: null, lastMatched: result.total, query: result.text, system: result.system, started: [...started, ...e.started].slice(0, 25), ...(baseline || (!manual && q.armed) ? { armed: true } : {}) });
      await write(JSON.stringify(this.#state));
      await Promise.resolve(w.onLook?.({ ...result, seen, baseline })).catch((err) => console.error(`[designer-watch] ${w.name}:`, err.message));
      const waiting = result.rows.filter((r) => !seen.has(r.id)).length;
      return { matched: result.total, waiting, started, baseline, system: result.system, query: result.text };
    } finally {
      this.#busy.delete(w.key);
    }
  }

  /**
   * Where a scenario's record trigger stands: last look, next look, matches, records started, why the last look failed.
   * A process an attached watch has taken over shows that watch, and who armed it (`claimedBy`).
   */
  status(s) {
    const claim = s?.id ? this.#claims().get(s.id) : null;
    if (claim) return { ...this.#statusOf(claim), paused: claim.paused ?? null, claimedBy: claim.label ?? claim.name };
    if (s?.trigger?.type === "d365") {
      const w = this.#ofD365(s);
      return w ? this.#statusOf(w) : this.#bookingStatus(s);
    }
    if (s?.trigger?.type !== "record") return null;
    return this.#statusOf(this.#ofScenario(s));
  }

  /** Where an attached watch stands (as a record trigger does, with why it is paused), or null while it is off. */
  statusOf(key) {
    const w = this.#attachedNow(key);
    return w ? { ...this.#statusOf(w), paused: w.paused ?? null } : null;
  }

  /** Where a booking trigger stands: it starts as bookings arrive (where the edition has them), with the last ones it started. */
  #bookingStatus(s) {
    const kind = eventOf(s);
    const e = this.#state.scenarios[s.id];
    const fresh = Boolean(e && e.print === fingerprint(bookingsOf(kind)));
    const on = industry.active().bookingWatch !== false;
    return { armed: on, every: null, lastAt: fresh ? e.lastAt : null, nextAt: null, watching: on, lastMatched: null, seen: fresh ? e.seen.length : 0, started: fresh ? e.started.slice(0, 8) : [], query: kind === "created" ? "Bookings created in Dynamics 365" : "Bookings changed in Dynamics 365", system: "Dynamics 365", error: null };
  }

  #statusOf(w) {
    const e = this.#state.scenarios[w.key];
    const fresh = e && e.print === fingerprint(w.record);
    const armed = Boolean(w.record.armed) && !w.paused;
    return {
      armed,
      every: w.record.every,
      lastAt: fresh ? e.lastAt : null,
      nextAt: armed ? new Date(fresh && e.armed ? Math.max(Date.now(), this.#dueAt(w.record, e)) : Date.now() + TICK_MS).toISOString() : null,
      watching: Boolean(armed && fresh && e.armed),
      lastMatched: fresh ? e.lastMatched : null,
      seen: fresh ? e.seen.length : 0,
      started: fresh ? e.started.slice(0, 8) : [],
      query: fresh ? e.query : null,
      system: fresh ? e.system : null,
      error: fresh ? (e.error ?? null) : null,
    };
  }

  /** Forgets which records a scenario (or an attached watch, by its key) already started for: they can start again. */
  async reset(id) {
    await this.#load();
    delete this.#state.scenarios[this.#claims().get(id)?.key ?? id];
    await write(JSON.stringify(this.#state));
  }
}

export const designerWatch = new DesignerWatch();
