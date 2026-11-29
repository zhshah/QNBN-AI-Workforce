import { randomBytes } from "node:crypto";
import path from "node:path";
import { auditLog } from "../audit-log.js";
import { config } from "../config.js";
import { readJson, writeQueue } from "../store.js";
import { missingPermission, permissionLabel, reportOf } from "./catalog.js";
import { cleanRecipients, MAX_RECIPIENTS, sendReport } from "./engine.js";
import { bad, clip, logOnce, plural } from "./kit.js";
import { PERIODS, partsOf, zonedTime, zoneOf } from "./periods.js";

/**
 * Scheduled reports (Global Administrators): a report emailed daily, weekly or monthly at a time of the organisation's
 * day, over a period up to then. Kept in REPORTS_FILE (default data/reports.json) with the latest deliveries. The
 * scheduler checks every minute on the hosted app (or with REPORTS_SCHEDULER=on) and sends each due slot once, across
 * restarts: a slot is due when it is later than the schedule's last run and its last change.
 */

const FILE = process.env.REPORTS_FILE || path.join(import.meta.dirname, "..", "..", "data", "reports.json");
export const MAX_SCHEDULES = 50;
export const HISTORY_KEPT = 100;
const HISTORY_SHOWN = 50;
const TICK_MS = 60_000;
export const FREQUENCIES = ["daily", "weekly", "monthly"];
export const SCHEDULE_PERIODS = ["24h", "7d", "30d", "month", "last-month"];
const AT = /^([01]\d|2[0-3]):([0-5]\d)$/;
const ID = /^RS-[0-9A-F]{6}$/;
const WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
const SCHEDULER = { kind: "system", name: "Report scheduler" };
const PERIOD_LABEL = Object.fromEntries(PERIODS.map((p) => [p.id, p.label]));
const iso = (ms) => new Date(ms).toISOString();
const notFound = () => bad("There is no such scheduled report", 404);
const whole = (value) => (typeof value === "number" ? value : typeof value === "string" && /^\s*\d{1,2}\s*$/.test(value) ? Number(value) : Number.NaN);
const ordinal = (d) => `${d}${[11, 12, 13].includes(d % 100) ? "th" : ({ 1: "st", 2: "nd", 3: "rd" }[d % 10] ?? "th")}`;
const recipientName = (r) => (r.kind === "person" ? r.name : r.email);
const recipientKey = (r) => (r.kind === "person" ? r.ref : `email:${r.email.toLowerCase()}`);

/** When a schedule sends, in words: "Every Monday at 08:00". */
export function whenWords(s) {
  if (s.frequency === "weekly") return `Every ${WEEKDAYS[s.weekday - 1]} at ${s.at}`;
  if (s.frequency === "monthly") return `On the ${ordinal(s.day)} of every month at ${s.at}`;
  return `Every day at ${s.at}`;
}

const clockParts = (at) => at.split(":").map(Number);

/** The latest time a schedule was due, at or before `now`, in the organisation's time zone. */
export function slotBefore(s, now, timeZone = zoneOf()) {
  const [h, m] = clockParts(s.at);
  const p = partsOf(now, timeZone);
  const on = (day, monthOffset = 0) => zonedTime(p.year, p.month + monthOffset, day, h, m, timeZone);
  if (s.frequency === "weekly") {
    const back = (p.weekday - s.weekday + 7) % 7;
    const t = on(p.day - back);
    return t <= now ? t : on(p.day - back - 7);
  }
  if (s.frequency === "monthly") {
    const t = on(s.day);
    return t <= now ? t : on(s.day, -1);
  }
  const t = on(p.day);
  return t <= now ? t : on(p.day - 1);
}

/** The next time a schedule is due, after `now`. */
export function slotAfter(s, now, timeZone = zoneOf()) {
  const [h, m] = clockParts(s.at);
  const p = partsOf(now, timeZone);
  const on = (day, monthOffset = 0) => zonedTime(p.year, p.month + monthOffset, day, h, m, timeZone);
  if (s.frequency === "weekly") {
    const ahead = (s.weekday - p.weekday + 7) % 7;
    const t = on(p.day + ahead);
    return t > now ? t : on(p.day + ahead + 7);
  }
  if (s.frequency === "monthly") {
    const t = on(s.day);
    return t > now ? t : on(s.day, 1);
  }
  const t = on(p.day);
  return t > now ? t : on(p.day + 1);
}

/** Whether a schedule's latest slot has not been sent yet: it is later than its last run and its last change. */
export function isDue(s, now, timeZone = zoneOf()) {
  if (!s.enabled) return false;
  const since = Math.max(Date.parse(s.lastRunAt ?? "") || 0, Date.parse(s.updatedAt ?? s.createdAt ?? "") || 0);
  return slotBefore(s, now, timeZone) > since;
}

/** A schedule as sent (a new one, or a change merged over `base`): every field checked; unknown fields are ignored. */
export function checkSchedule(input, base = {}) {
  const x = input && typeof input === "object" && !Array.isArray(input) ? input : {};
  const pick = (key) => (x[key] !== undefined ? x[key] : base[key]);
  const errors = [];
  const report = reportOf(pick("reportId"));
  if (!report) errors.push("Report: choose one of the reports");
  const name = clip(pick("name"), 80) || report?.title || "";
  const frequency = String(pick("frequency") ?? "");
  if (!FREQUENCIES.includes(frequency)) errors.push("Frequency: daily, weekly or monthly");
  const at = String(pick("at") ?? "").trim();
  if (!AT.test(at)) errors.push("Time: HH:mm, from 00:00 to 23:59");
  let weekday = null;
  let day = null;
  if (frequency === "weekly") {
    weekday = whole(pick("weekday"));
    if (!Number.isInteger(weekday) || weekday < 1 || weekday > 7) errors.push("Day of the week: 1 (Monday) to 7 (Sunday)");
  }
  if (frequency === "monthly") {
    day = whole(pick("day"));
    if (!Number.isInteger(day) || day < 1 || day > 28) errors.push("Day of the month: 1 to 28");
  }
  const period = String(pick("period") ?? "");
  if (!SCHEDULE_PERIODS.includes(period)) errors.push(`Period: ${SCHEDULE_PERIODS.map((p) => PERIOD_LABEL[p]).join(", ")}`);
  let recipients = [];
  try {
    recipients = cleanRecipients(pick("recipients"));
  } catch (error) {
    errors.push(...(error.errors ?? [error.message]));
  }
  const enabled = pick("enabled") ?? true;
  if (typeof enabled !== "boolean") errors.push("On: true or false");
  if (errors.length) throw Object.assign(bad(errors.join(" · ")), { errors });
  return { reportId: report.id, name, frequency, at, weekday, day, period, recipients, enabled };
}

const describe = (s) => [reportOf(s.reportId)?.title ?? s.reportId, whenWords(s), PERIOD_LABEL[s.period] ?? s.period, plural(s.recipients.length, "recipient"), s.enabled ? null : "paused"].filter(Boolean).join(" · ");

/** What a change did to a schedule, in words. */
function changesOf(a, b) {
  const out = [];
  if (a.reportId !== b.reportId) out.push(`report: ${reportOf(a.reportId)?.title ?? a.reportId} → ${reportOf(b.reportId)?.title ?? b.reportId}`);
  if (a.name !== b.name) out.push(`name: “${a.name}” → “${b.name}”`);
  if (whenWords(a) !== whenWords(b)) out.push(`when: ${whenWords(a)} → ${whenWords(b)}`);
  if (a.period !== b.period) out.push(`period: ${PERIOD_LABEL[a.period] ?? a.period} → ${PERIOD_LABEL[b.period] ?? b.period}`);
  const before = new Set(a.recipients.map(recipientKey));
  const after = new Set(b.recipients.map(recipientKey));
  const added = b.recipients.filter((r) => !before.has(recipientKey(r))).map(recipientName);
  const removed = a.recipients.filter((r) => !after.has(recipientKey(r))).map(recipientName);
  if (added.length) out.push(`added ${added.join(", ")}`);
  if (removed.length) out.push(`removed ${removed.join(", ")}`);
  if (a.enabled !== b.enabled) out.push(b.enabled ? "resumed" : "paused");
  return out;
}

class ReportSchedules {
  #write = writeQueue(FILE, "reports");
  #lock = Promise.resolve();
  #timer = null;
  #state = null;

  /** One change at a time: each reads the file, changes it and has written it before the next starts. */
  #exclusive(fn) {
    const result = this.#lock.then(fn);
    this.#lock = result.catch(() => {});
    return result;
  }

  async #read() {
    let data;
    try {
      data = await readJson(FILE);
    } catch (error) {
      throw bad(`The scheduled reports could not be read: ${error.message}`, 503);
    }
    if (data?.version !== 1) return { version: 1, schedules: [], history: [] };
    return { version: 1, schedules: Array.isArray(data.schedules) ? data.schedules.filter((s) => s && ID.test(s.id)) : [], history: Array.isArray(data.history) ? data.history.slice(0, HISTORY_KEPT) : [] };
  }

  #save(data) {
    return this.#write(JSON.stringify(data, null, 1));
  }

  #view(s, now) {
    return { ...s, reportTitle: reportOf(s.reportId)?.title ?? s.reportId, when: whenWords(s), periodLabel: PERIOD_LABEL[s.period] ?? s.period, nextRunAt: s.enabled ? iso(slotAfter(s, now)) : null };
  }

  /** Every schedule, the latest deliveries and whether the scheduler runs here. */
  async view(now = Date.now()) {
    const data = await this.#read();
    return { schedules: data.schedules.map((s) => this.#view(s, now)), history: data.history.slice(0, HISTORY_SHOWN), scheduler: this.status(), limits: { schedules: MAX_SCHEDULES, recipients: MAX_RECIPIENTS } };
  }

  /** How many schedules on, by report. */
  async counts() {
    const data = await this.#read();
    const out = new Map();
    for (const s of data.schedules) if (s.enabled) out.set(s.reportId, (out.get(s.reportId) ?? 0) + 1);
    return out;
  }

  async create(input, identity, { now = Date.now() } = {}) {
    const clean = checkSchedule(input);
    const report = reportOf(clean.reportId);
    const missing = missingPermission(report, identity);
    if (missing) throw bad(`A schedule for a report you can't run is refused: ${report.title} needs the “${permissionLabel(missing)}” permission`, 403);
    return this.#exclusive(async () => {
      const data = await this.#read();
      if (data.schedules.length >= MAX_SCHEDULES) throw bad(`At most ${MAX_SCHEDULES} scheduled reports: delete one first`);
      let id;
      do id = `RS-${randomBytes(3).toString("hex").toUpperCase()}`;
      while (data.schedules.some((s) => s.id === id));
      const at = iso(now);
      const s = { id, ...clean, createdBy: { name: identity?.name ?? null, upn: identity?.upn ?? null }, createdAt: at, updatedAt: at, lastRunAt: null, lastResult: null, nextRunAt: clean.enabled ? iso(slotAfter(clean, now)) : null };
      data.schedules.push(s);
      await this.#save(data);
      auditLog.record({ category: "admin", action: `Scheduled the ${report.title} report`, actor: identity ?? undefined, target: `Reports › Scheduled reports › ${s.name}`, detail: describe(s), source: "reports", severity: "medium", data: { scheduleId: s.id, reportId: s.reportId, recipients: s.recipients.map(recipientName) } });
      return this.#view(s, now);
    });
  }

  async update(id, input, identity, { now = Date.now() } = {}) {
    if (!ID.test(String(id ?? ""))) throw notFound();
    return this.#exclusive(async () => {
      const data = await this.#read();
      const s = data.schedules.find((x) => x.id === id);
      if (!s) throw notFound();
      const clean = checkSchedule(input, s);
      const report = reportOf(clean.reportId);
      const missing = missingPermission(report, identity);
      if (missing) throw bad(`A schedule for a report you can't run is refused: ${report.title} needs the “${permissionLabel(missing)}” permission`, 403);
      const changes = changesOf(s, clean);
      Object.assign(s, clean, { updatedAt: iso(now), updatedBy: { name: identity?.name ?? null, upn: identity?.upn ?? null }, nextRunAt: clean.enabled ? iso(slotAfter(clean, now)) : null });
      await this.#save(data);
      const action = changes.length === 1 && ["paused", "resumed"].includes(changes[0]) ? `${changes[0] === "paused" ? "Paused" : "Resumed"} the scheduled report “${s.name}”` : `Changed the scheduled report “${s.name}”`;
      auditLog.record({ category: "admin", action, actor: identity ?? undefined, target: `Reports › Scheduled reports › ${s.name}`, detail: changes.join(" · ") || "Saved without changes", source: "reports", severity: "medium", data: { scheduleId: s.id, reportId: s.reportId } });
      return this.#view(s, now);
    });
  }

  async remove(id, identity) {
    if (!ID.test(String(id ?? ""))) throw notFound();
    return this.#exclusive(async () => {
      const data = await this.#read();
      const s = data.schedules.find((x) => x.id === id);
      if (!s) throw notFound();
      data.schedules = data.schedules.filter((x) => x.id !== id);
      await this.#save(data);
      auditLog.record({ category: "admin", action: `Deleted the scheduled report “${s.name}”`, actor: identity ?? undefined, target: `Reports › Scheduled reports › ${s.name}`, detail: describe(s), source: "reports", severity: "medium", data: { scheduleId: s.id, reportId: s.reportId } });
      return { deleted: id };
    });
  }

  /** Sends a schedule's report now, as the person who asks (it does not move its next slot). */
  async runNow(id, identity, { now = Date.now(), send = null } = {}) {
    if (!ID.test(String(id ?? ""))) throw notFound();
    const s = (await this.#read()).schedules.find((x) => x.id === id);
    if (!s) throw notFound();
    const report = reportOf(s.reportId);
    const missing = report ? missingPermission(report, identity) : null;
    if (missing) throw bad(`${report.title} needs the “${permissionLabel(missing)}” permission`, 403, { denied: true, permission: missing, permissionLabel: permissionLabel(missing) });
    return this.#deliver(s, { trigger: "manual", identity, now, send });
  }

  /** The schedules due at `now`, each sent once (the scheduler calls it every minute; the tests call it directly). */
  async tick(now = Date.now(), { send = null } = {}) {
    const zone = zoneOf();
    const due = await this.#exclusive(async () => {
      const data = await this.#read();
      const list = data.schedules.filter((s) => isDue(s, now, zone));
      if (!list.length) return [];
      // Claimed before anything is sent: another tick, another instance of the app or a restart won't send the slot again.
      for (const s of list) s.lastRunAt = iso(now);
      await this.#save(data);
      return list.map((s) => structuredClone(s));
    });
    const results = [];
    for (const s of due) {
      try {
        results.push(await this.#deliver(s, { trigger: "schedule", identity: null, now, send }));
      } catch (error) {
        logOnce(`deliver|${s.id}|${error.message}`, `[reports] the scheduled report ${s.id} could not be sent: ${error.message}`);
      }
    }
    return results;
  }

  async #deliver(s, { trigger, identity, now, send }) {
    const report = reportOf(s.reportId);
    let result;
    try {
      if (!report) throw new Error("This report no longer exists");
      const { sent, doc } = await sendReport(report.id, { period: s.period, recipients: s.recipients }, identity, { now, send, by: identity ? null : { name: SCHEDULER.name, upn: null }, record: false });
      const delivered = sent.filter((x) => x.ok).length;
      const failed = sent.filter((x) => !x.ok);
      result = { ok: sent.length > 0 && !failed.length, delivered, total: sent.length, detail: failed.length ? failed.slice(0, 3).map((x) => `${x.to}: ${x.detail ?? "not sent"}`).join(" · ") : `Emailed ${plural(delivered, "recipient")}`, sent, periodLabel: doc.period.label };
    } catch (error) {
      result = { ok: false, delivered: 0, total: s.recipients.length, detail: clip(error.message, 300), sent: [], periodLabel: PERIOD_LABEL[s.period] ?? s.period };
    }
    const at = iso(now);
    const by = identity ? identity.name : SCHEDULER.name;
    const delivery = { id: `RD-${randomBytes(4).toString("hex").toUpperCase()}`, scheduleId: s.id, reportId: s.reportId, reportTitle: report?.title ?? s.reportId, name: s.name, trigger, at, period: s.period, periodLabel: result.periodLabel, ok: result.ok, delivered: result.delivered, total: result.total, detail: result.detail, by, to: result.sent.map((x) => ({ to: x.to, ok: x.ok, detail: x.detail })) };
    const schedule = await this.#exclusive(async () => {
      const data = await this.#read();
      const current = data.schedules.find((x) => x.id === s.id);
      if (current) Object.assign(current, { lastRunAt: at, lastResult: { ok: result.ok, delivered: result.delivered, total: result.total, detail: result.detail }, nextRunAt: current.enabled ? iso(slotAfter(current, now)) : null });
      data.history = [delivery, ...data.history].slice(0, HISTORY_KEPT);
      await this.#save(data);
      return current ?? null;
    });
    auditLog.record({
      category: "data",
      action: trigger === "manual" ? `Sent the scheduled report “${s.name}” now` : `Sent the scheduled report “${s.name}”`,
      outcome: result.ok ? "success" : "failure",
      severity: "medium",
      actor: identity ?? SCHEDULER,
      target: `Reports › ${report?.title ?? s.reportId}`,
      detail: `${result.periodLabel} · ${result.delivered} of ${result.total} delivered${result.ok ? "" : `: ${result.detail}`}`,
      source: "reports",
      data: { scheduleId: s.id, reportId: s.reportId, period: s.period, trigger, recipients: result.sent.map((x) => x.to) },
    });
    return { delivery, schedule: schedule ? this.#view(schedule, now) : null };
  }

  /** Starts checking every minute where scheduled reports go out: the hosted app, or REPORTS_SCHEDULER=on (never in the tests). */
  start() {
    if (this.#state) return this.#state;
    const mode = String(process.env.REPORTS_SCHEDULER ?? "")
      .trim()
      .toLowerCase();
    if (process.env.NODE_TEST_CONTEXT) this.#state = { running: false, reason: "Not running while the tests run" };
    else if (mode === "off") this.#state = { running: false, reason: "Switched off on this copy of the app (REPORTS_SCHEDULER=off)" };
    else if (!config.hosted && mode !== "on") this.#state = { running: false, reason: "Scheduled reports go out from the hosted app (PUBLIC_HOSTNAME), or with REPORTS_SCHEDULER=on: this copy keeps them without sending" };
    else {
      this.#timer = setInterval(() => this.tick().catch((error) => logOnce(`tick|${error.message}`, `[reports] the scheduler could not run: ${error.message}`)), TICK_MS);
      this.#timer.unref?.();
      this.#state = { running: true, reason: "Checks every minute and sends what is due" };
    }
    return this.#state;
  }

  stop() {
    clearInterval(this.#timer);
    this.#timer = null;
    this.#state = null;
  }

  status() {
    return this.#state ?? { running: false, reason: "Not started yet" };
  }
}

export const schedules = new ReportSchedules();

/** Sends the scheduled reports due at `now` (the scheduler's minute; the tests call it with their own times). */
export const tick = (now = Date.now(), options = {}) => schedules.tick(now, options);
