// Schedules: a designed process set to start "At a time" (trigger "clock") starts by itself when its schedule says, in
// the organisation's time zone (Admin › Organisation): at a time of day, or every so many minutes from midnight, on the
// days chosen (none: every day). The schedules are looked at every 30 seconds and each switched-on one starts once per
// slot, the way the Designer's Run starts a process (by "Schedule", so the lead agent's job rules apply), about the
// guest or record saved with it.
//
// As the record triggers do (server/designer-watch.js), only the running edition's processes start, only once their
// schedule is switched on, and switching one on (or changing it) never starts a slot already past: the next one is the
// first. The last slot each process started is kept (DESIGNER_SCHEDULE_FILE) before its run starts, so a restart never
// runs a slot twice; after the app was stopped through several slots only the latest of them runs (at most one missed
// slot is caught up). A slot whose run could not start (its lead agent's hours, a record no longer there) is noted with
// the reason and not tried again: the next slot is.
import path from "node:path";
import { createHash } from "node:crypto";
import { config } from "./config.js";
import { readJson, writeQueue } from "./store.js";
import { designer } from "./designer.js";
import { industry } from "./industry.js";

// DESIGNER_SCHEDULE_FILE: a different file for the slots the schedules started (the tests use a temporary one).
const FILE = process.env.DESIGNER_SCHEDULE_FILE || path.join(import.meta.dirname, "..", "data", "designer-schedule.json");
const write = writeQueue(FILE, "designer-schedule");
const TICK_MS = 30_000;
const KEEP_RUNS = 10;
const DAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
// Who a scheduled run is started by (the lead agent's job rules decide whether it takes the job).
export const SCHEDULE_OPERATOR = { name: "Schedule", roles: [] };

const clip = (text, max) => String(text ?? "").replace(/\s+/g, " ").trim().slice(0, max);
const pad = (n) => String(n).padStart(2, "0");
const hhmm = (minutes) => `${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}`;
const print = (t) => createHash("sha1").update(JSON.stringify({ at: t?.at ?? null, every: t?.every ?? null, days: t?.days ?? [] })).digest("hex").slice(0, 12);

/** The organisation's wall time at an instant: { date: "YYYY-MM-DD", minutes after midnight, day: "mon"… }. */
export function localTime(ms, timeZone = config.hotel.timeZone) {
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(new Date(ms));
  const get = (type) => Number(parts.find((p) => p.type === type)?.value);
  const date = `${get("year")}-${pad(get("month"))}-${pad(get("day"))}`;
  return { date, minutes: get("hour") * 60 + get("minute"), day: dayOf(date) };
}
const dayOf = (date) => DAYS[new Date(`${date}T12:00:00Z`).getUTCDay()];
const shiftDate = (date, days) => new Date(Date.parse(`${date}T12:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
const runsOn = (t, date) => !t.days?.length || t.days.includes(dayOf(date));
/** A schedule's slots in a day, in minutes after midnight. */
const slotsOf = (t) => (t.at ? [Number(t.at.slice(0, 2)) * 60 + Number(t.at.slice(3, 5))] : Array.from({ length: Math.ceil(1440 / t.every) }, (_, i) => i * t.every));
const slot = (date, minutes) => ({ key: `${date}T${hhmm(minutes)}`, date, minutes });

/** The latest slot at or before `ms` in the organisation's time zone, or null when the schedule has none in the past week. */
export function lastSlot(t, ms, timeZone = config.hotel.timeZone) {
  if (!t?.at && !t?.every) return null;
  const now = localTime(ms, timeZone);
  for (let back = 0; back <= 7; back++) {
    const date = shiftDate(now.date, -back);
    if (!runsOn(t, date)) continue;
    const past = slotsOf(t).filter((m) => back > 0 || m <= now.minutes);
    if (past.length) return slot(date, past.at(-1));
  }
  return null;
}

/** The next slot after `ms`, or null. */
export function nextSlot(t, ms, timeZone = config.hotel.timeZone) {
  if (!t?.at && !t?.every) return null;
  const now = localTime(ms, timeZone);
  for (let ahead = 0; ahead <= 7; ahead++) {
    const date = shiftDate(now.date, ahead);
    if (!runsOn(t, date)) continue;
    const later = slotsOf(t).filter((m) => ahead > 0 || m > now.minutes);
    if (later.length) return slot(date, later[0]);
  }
  return null;
}

/**
 * A scheduled run, started as the Designer's Run starts one (server/index.js, POST /api/designer/scenarios/:id/run): about
 * the guest or the record saved with the process, by "Schedule".
 */
async function startScheduled(scenario) {
  const [{ workflows }, { crm }, { designerData }] = await Promise.all([import("./workflows.js"), import("./crm.js"), import("./designer-data.js")]);
  const guest = scenario.subject?.type === "guest" ? crm.get(scenario.subject.guestId ?? "") : null;
  if (scenario.subject?.type === "guest" && !guest) throw Object.assign(new Error("The guest it is about is no longer in the booking system"), { status: 404 });
  let record = null;
  if (scenario.subject?.type === "record") {
    record = scenario.subject.recordId ? await designerData.record(scenario.subject.source, scenario.subject.recordId) : null;
    if (!record) throw Object.assign(new Error(`${scenario.subject.recordId ?? "The record"} is no longer in ${scenario.subject.source}`), { status: 404 });
  }
  return workflows.asOperator(SCHEDULE_OPERATOR, () => workflows.start("custom", { scenario, guest, record, trigger: "schedule" }));
}

class DesignerSchedule {
  #state = { version: 1, scenarios: {} };
  #loaded = null;
  #timer = null;
  #start = startScheduled;
  #busy = false;

  /** Looks at the schedules every 30 seconds; `startRun(scenario, slot)` starts one run (the Designer's Run by default). */
  async start(startRun = null) {
    if (startRun) this.#start = startRun;
    await this.#load();
    if (this.#timer) return;
    this.#timer = setInterval(() => this.check().catch((error) => console.error("[designer-schedule]", error.message)), TICK_MS);
    this.#timer.unref?.();
  }

  stop() {
    clearInterval(this.#timer);
    this.#timer = null;
  }

  #load() {
    this.#loaded ??= readJson(FILE).then((saved) => {
      if (saved?.version === 1 && saved.scenarios && typeof saved.scenarios === "object") this.#state = { version: 1, scenarios: { ...saved.scenarios, ...this.#state.scenarios } };
    });
    return this.#loaded;
  }

  /** The running edition's processes with a schedule (switched on or not). */
  #scheduled() {
    const edition = industry.active().id;
    return designer.scenarios().filter((s) => s.trigger?.type === "clock" && (!s.industry || s.industry === edition));
  }

  /**
   * Starts each switched-on schedule whose slot has come (`now`: the clock to go by, in ms; `start`: the run, for the
   * tests). Returns what it started: [{ scenarioId, slot, missionId } or { scenarioId, slot, error }].
   */
  async check({ now = Date.now(), start = null } = {}) {
    if (this.#busy) return [];
    this.#busy = true;
    try {
      await this.#load();
      const timeZone = config.hotel.timeZone;
      const out = [];
      let changed = false;
      for (const s of this.#scheduled()) {
        const t = s.trigger;
        let e = this.#state.scenarios[s.id];
        if (!t.armed || (!t.at && !t.every)) {
          // Switched off: the next time it is switched on starts from its next slot.
          if (e?.armed) {
            e.armed = false;
            changed = true;
          }
          continue;
        }
        const due = lastSlot(t, now, timeZone);
        if (!e || !e.armed || e.print !== print(t)) {
          // Switched on, or its schedule changed: a slot already past never starts; the next one is the first.
          e = this.#state.scenarios[s.id] = { print: print(t), armed: true, armedAt: new Date(now).toISOString(), lastSlot: due?.key ?? null, lastAt: e?.lastAt ?? null, missionId: e?.missionId ?? null, error: null, runs: e?.runs ?? [] };
          changed = true;
          continue;
        }
        if (!due || due.key === e.lastSlot || (e.lastSlot && due.key < e.lastSlot)) continue;
        // Slots between the last one started and this one were missed while the app was stopped: only this one runs.
        const missed = e.lastSlot ? countBetween(t, e.lastSlot, due.key) : 0;
        // The slot is noted as started before the run starts: a restart in between never runs it twice.
        Object.assign(e, { lastSlot: due.key, lastAt: new Date(now).toISOString() });
        await write(JSON.stringify(this.#state));
        const run = { slot: due.key, at: new Date(now).toISOString(), ...(missed ? { missed } : {}) };
        try {
          const mission = await (start ?? this.#start)(s, due);
          Object.assign(e, { missionId: mission?.id ?? null, error: null });
          run.missionId = mission?.id ?? null;
          out.push({ scenarioId: s.id, slot: due.key, missionId: run.missionId });
          console.log(`[designer-schedule] ${due.key} (${timeZone}) started “${s.name}”${run.missionId ? ` -> ${run.missionId}` : ""}${missed ? ` (${missed} earlier slot${missed === 1 ? "" : "s"} missed while the app was stopped)` : ""}`);
        } catch (error) {
          e.error = clip(error.message, 200);
          run.error = e.error;
          out.push({ scenarioId: s.id, slot: due.key, error: e.error });
          console.error(`[designer-schedule] “${s.name}” could not start for ${due.key}: ${e.error}`);
        }
        e.runs = [run, ...(e.runs ?? [])].slice(0, KEEP_RUNS);
        changed = true;
      }
      if (changed) await write(JSON.stringify(this.#state));
      return out;
    } finally {
      this.#busy = false;
    }
  }

  /** Where a process's schedule stands: switched on, its next slot, the last ones it started and why one could not. */
  status(s, { now = Date.now() } = {}) {
    if (s?.trigger?.type !== "clock") return null;
    const e = this.#state.scenarios[s.id];
    const fresh = Boolean(e && e.print === print(s.trigger));
    const armed = s.trigger.armed === true;
    return {
      armed,
      timeZone: config.hotel.timeZone,
      next: armed ? (nextSlot(s.trigger, now)?.key ?? null) : null,
      lastSlot: fresh ? e.lastSlot : null,
      lastAt: fresh ? e.lastAt : null,
      missionId: fresh ? e.missionId : null,
      error: fresh ? e.error : null,
      runs: fresh ? (e.runs ?? []).slice(0, 5) : [],
    };
  }
}

/** How many of a schedule's slots lie strictly between two slot keys ("2026-11-27T08:00"), counting at most a week. */
function countBetween(t, from, to) {
  let n = 0;
  for (let date = from.slice(0, 10), i = 0; date <= to.slice(0, 10) && i < 8; date = shiftDate(date, 1), i++) {
    if (!runsOn(t, date)) continue;
    for (const m of slotsOf(t)) {
      const key = `${date}T${hhmm(m)}`;
      if (key > from && key < to) n++;
    }
  }
  return n;
}

export const designerSchedule = new DesignerSchedule();
