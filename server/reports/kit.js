import { ACTOR_TYPES, auditLog, CATEGORIES, EXACT_FIELDS } from "../audit-log.js";
import { clockOf, DAY, dayLabel, HOUR, partsOf } from "./periods.js";

/**
 * What every report is made of: a run (its period, its sources read safely, and why any could not be read), and the
 * figures, charts, tables and findings in the one shape the Reports page renders. Rows that stand for audit entries
 * carry a stage for Audit & logs (`_drill`), so a person, an action, an address or a target opens the matching entries.
 */

export const MAX_ROWS = 25;
const KINDS = new Set(ACTOR_TYPES);
const EXACT = new Set(EXACT_FIELDS);
export const CATEGORY_LABEL = Object.fromEntries(CATEGORIES.map((c) => [c.id, c.label]));
// What people do on the platform itself: the log's categories without messages in and out and cases' parties (people
// outside who write in or reply are "external" there, not people of another organisation using the platform).
export const PLATFORM_CATEGORIES = CATEGORIES.map((c) => c.id)
  .filter((id) => id !== "communication" && id !== "case")
  .join(",");

export const bad = (message, status = 400, extra = {}) => Object.assign(new Error(message), { status, ...extra });
export const clip = (value, max) =>
  String(value ?? "")
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
export const capital = (text) => `${String(text).charAt(0).toUpperCase()}${String(text).slice(1)}`;
const iso = (ms) => new Date(ms).toISOString();

/** A whole number as people read it ("1,234"); "–" when it is not known. */
export const n = (value) => (value == null || !Number.isFinite(Number(value)) ? "–" : Math.round(Number(value)).toLocaleString("en-US"));
export const plural = (count, word, many = `${word}s`) => `${n(count)} ${count === 1 ? word : many}`;
/** A share in percent, to one decimal (null without a whole). */
export const pct = (part, whole) => (whole ? Math.round((1000 * (part ?? 0)) / whole) / 10 : null);
export const round = (value, digits = 2) => Math.round((Number(value) || 0) * 10 ** digits) / 10 ** digits;
export const sum = (list, pick = (x) => x) => list.reduce((total, x) => total + (Number(pick(x)) || 0), 0);

/** An amount kept in US dollars, in the currency the AI control center's budget uses: "QAR 1,234.50", "USD 0.0042". */
export function money(usd, currency = { code: "USD", qarPerUsd: 1 }) {
  if (usd == null || !Number.isFinite(Number(usd))) return "–";
  const amount = currency?.code === "QAR" ? Number(usd) * (Number(currency.qarPerUsd) || 3.64) : Number(usd);
  const digits = amount !== 0 && Math.abs(amount) < 0.01 ? { maximumSignificantDigits: 2 } : { minimumFractionDigits: 2, maximumFractionDigits: 2 };
  return `${currency?.code === "QAR" ? "QAR" : "USD"} ${amount.toLocaleString("en-US", digits)}`;
}

/** Tokens, short: 950, 12.4K, 3.1M. */
export function tokens(value) {
  const v = Number(value) || 0;
  if (v >= 1e6) return `${round(v / 1e6, 1)}M`;
  if (v >= 1e4) return `${round(v / 1e3, 1)}K`;
  return n(v);
}

// A failing source is written to the container's log once per report and reason, not on every run.
const logged = new Set();
export function logOnce(key, message) {
  if (logged.has(key)) return;
  if (logged.size >= 500) logged.clear();
  logged.add(key);
  console.error(message);
}

/** One report being made: its period, the organisation's time zone, and what could not be read. */
export class Run {
  problems = [];
  notes = [];

  constructor({ report, period, now, timeZone }) {
    this.report = report;
    this.period = period;
    this.now = now;
    this.timeZone = timeZone;
  }

  /** Something could not be read: the report shows what is known, and why the rest is missing. */
  degrade(reason) {
    if (reason && !this.problems.includes(reason)) this.problems.push(reason);
  }

  note(text) {
    if (text && !this.notes.includes(text)) this.notes.push(text);
  }

  /** A source's value, or `fallback` when it fails (the reason goes to `degraded`, and to the log once). */
  async safe(what, read, fallback = null) {
    try {
      return await read();
    } catch (error) {
      const message = clip(error?.message ?? error, 200) || "an error";
      this.degrade(`${capital(what)} could not be read: ${message}`);
      logOnce(`${this.report.id}|${what}|${message}`, `[reports] ${this.report.title}: ${what} could not be read: ${message}`);
      return fallback;
    }
  }

  /** Grouped counts of the audit entries that match in the period (or the previous one, or a `range`); null when the log can't be read. */
  audit(filters, by, { top = MAX_ROWS, previous = false, range = null } = {}) {
    const r = range ?? (previous ? this.period.previous : this.period);
    return this.safe("the audit log", async () => {
      const result = await auditLog.aggregate({ ...filters, from: r.from, to: r.to }, by, { top, timeZone: this.timeZone });
      if (result.degraded) this.degrade(`The audit log could not be read in full (${clip(result.degraded, 160)}): its figures are what this instance of the app recorded lately`);
      return result;
    });
  }

  /** How many entries match, with their failures and refusals: { total, failures, denied }, or null. */
  async totals(filters, { previous = false } = {}) {
    const r = await this.audit(filters, "outcome", { top: 10, previous });
    if (!r) return null;
    const of = (outcome) => r.rows.find((x) => x.key === outcome)?.count ?? 0;
    return { total: r.total, failures: of("failure"), denied: of("denied") };
  }

  /** Counts per hour (24 hours) or per day of the period, every slot in time order. */
  timeline(filters) {
    return this.audit(filters, this.period.bucket, { top: 2_000 });
  }

  /**
   * Counts per hour over the whole period, read in parts (an hour grouping stops at 2,000 slots), for the organisation's
   * hour of the day: the rows that have entries; null when the log can't be read.
   */
  async hours(filters) {
    const from = Date.parse(this.period.from);
    const to = Date.parse(this.period.to);
    const parts = [];
    for (let start = from; start < to; start += 1_900 * HOUR) parts.push({ from: iso(start), to: iso(Math.min(to, start + 1_900 * HOUR)) });
    const results = await Promise.all(parts.map((range) => this.audit(filters, "hour", { top: 2_000, range })));
    if (results.some((r) => !r)) return null;
    return results.flatMap((r) => r.rows.filter((row) => row.count > 0));
  }

  /** The newest entries in the period that match (at most 500). */
  entries(filters, limit = MAX_ROWS) {
    return this.safe(
      "the audit log",
      async () => {
        const result = await auditLog.query({ ...filters, from: this.period.from, to: this.period.to, limit });
        if (result.degraded) this.degrade(`The audit log could not be read in full (${clip(result.degraded, 160)}): its entries are what this instance of the app recorded lately`);
        return result.items;
      },
      [],
    );
  }

  /**
   * A stage for Audit & logs: a section ("all" or a category) and its filters, within the period. `exact` lists the
   * filters that are one whole value (a row's actor, action, target, address or severity), so the drill opens exactly
   * the row's entries; the others are words the entries contain.
   */
  drill(section, filters = {}, range = this.period) {
    const set = Object.fromEntries(Object.entries(filters).filter(([key, v]) => key !== "exact" && v != null && v !== "" && !(Array.isArray(v) && !v.length)));
    const exact = [...new Set([filters.exact ?? []].flat())].filter((field) => EXACT.has(field) && set[field] != null);
    return { section: section || "all", filters: { fromIso: range.from, toIso: range.to, ...set, ...(exact.length ? { exact } : {}) } };
  }

  /** A stage for one person's, agent's or service's own entries: their account (else their name) matched whole. */
  actorDrill(section, actor, filters = {}) {
    return this.drill(section, { ...filters, actor: actor?.upn || actor?.name, actorKinds: KINDS.has(actor?.kind) ? [actor.kind] : [], exact: ["actor", ...[filters.exact ?? []].flat()] });
  }

  /** From a moment (a year back when it is not known) until now: the range for something's whole history. */
  since(value) {
    const t = Date.parse(value ?? "");
    return { from: iso(Number.isFinite(t) && t < this.now ? t : this.now - 365 * DAY), to: iso(this.now) };
  }

  /** Whether a moment is out of office hours in the organisation's time zone: before 07:00 or from 19:00. */
  outOfHours(at) {
    const hour = partsOf(typeof at === "number" ? at : Date.parse(at), this.timeZone).hour;
    return hour < 7 || hour >= 19;
  }
}

// ---------- the document's parts ----------

export function kpi(id, label, value, { unit = "count", previous = null, tone = "neutral", text = null, hint = null } = {}) {
  return { id, label, value: Number.isFinite(value) ? value : null, unit, ...(text != null ? { text } : {}), previous: Number.isFinite(previous) ? previous : null, tone, ...(hint ? { hint } : {}) };
}

/** Trouble counted: none is fine, some is a warning, `badAt` or more is bad. */
export const troubleTone = (value, badAt = 20) => (value == null ? "neutral" : value === 0 ? "ok" : value >= badAt ? "bad" : "warn");

export const col = (key, label, type = "text") => ({ key, label, type });

export function table({ id, title, description = null, columns, rows = [], more = false, empty = null, drill = null }) {
  return { id, title, ...(description ? { description } : {}), columns, rows: rows.slice(0, MAX_ROWS), ...(more || rows.length > MAX_ROWS ? { more: true } : {}), ...(empty ? { empty } : {}), ...(drill ? { drill } : {}) };
}

export const finding = (level, title, detail, extra = {}) => ({ level, title: clip(title, 200), detail: clip(detail, 600), ...extra });

const slotLabel = (key, bucket, timeZone) => (bucket === "hour" ? clockOf(Date.parse(key), timeZone) : dayLabel(Date.parse(key), timeZone));

/** One point per slot of the period from grouped counts by slot: `sources` is { seriesKey: aggregate }; `pick(row, seriesKey)` its value. */
export function slotPoints(run, sources, pick = (row) => row.count) {
  const maps = Object.entries(sources).map(([name, r]) => [name, new Map((r?.rows ?? []).map((row) => [row.key, row]))]);
  const keys = new Set(maps.flatMap(([, m]) => [...m.keys()]));
  return [...keys].sort().map((key) => ({ key, label: slotLabel(key, run.period.bucket, run.timeZone), at: key, values: Object.fromEntries(maps.map(([name, m]) => [name, m.has(key) ? pick(m.get(key), name) : 0])) }));
}

/** Entries, failures and refusals per slot from one grouped count by slot. */
export const outcomePoints = (run, r) => slotPoints(run, { entries: r, failures: r, denied: r }, (row, name) => (name === "entries" ? row.count : name === "failures" ? row.failures : row.denied));

export const timeline = (run, { id, title, unit = "count", series, points }) => ({ id, title, kind: "timeline", unit, bucket: run.period.bucket, series, points });

export const bars = ({ id, title, unit = "count", series = [{ key: "count", label: "Entries" }], points }) => ({ id, title, kind: "bars", unit, series, points });

/** Bars from grouped counts: the busiest first. */
export const barPoints = (rows, { label = (r) => r.label ?? r.key, values = (r) => ({ count: r.count }), max = 10 } = {}) => (rows ?? []).slice(0, max).map((r) => ({ key: String(r.key), label: String(label(r) ?? r.key), values: values(r) }));

/** Who a grouped row by actor is, as a table's actor cell. */
export const actorOfRow = (r) => ({ kind: r.kind ?? null, name: r.name ?? r.label ?? null, upn: r.upn ?? null, id: null });

/** An audit entry as a table row: time, who, what, on what, the outcome; it opens itself in Audit & logs. */
export function entryRow(run, e, section = "all", { detail = true } = {}) {
  return {
    at: e.at,
    category: CATEGORY_LABEL[e.category] ?? e.category,
    actor: e.actor,
    action: e.action,
    target: e.target ?? null,
    ...(detail ? { detail: clip(e.detail, 300) || null } : {}),
    outcome: e.outcome,
    severity: e.severity,
    source: e.source ?? null,
    _drill: run.drill(section, { q: e.id }),
  };
}

export const ENTRY_COLUMNS = [col("at", "Time", "time"), col("actor", "Who", "actor"), col("action", "Action"), col("target", "Target"), col("detail", "Detail"), col("outcome", "Outcome", "outcome")];

/** Rows of several grouped counts by the same key, merged: `extra[name]` adds each one's count as `name`. */
export function mergeRows(base, extra) {
  const maps = Object.entries(extra).map(([name, r]) => [name, new Map((r?.rows ?? []).map((row) => [row.key, row.count]))]);
  return (base?.rows ?? []).map((row) => ({ ...row, ...Object.fromEntries(maps.map(([name, m]) => [name, m.get(row.key) ?? 0])) }));
}

/** Two grouped counts of different entries as one: the same keys added up, the busiest first (slots in time order). */
export function combine(a, b, { timed = false } = {}) {
  if (!a || !b) return null;
  const groups = new Map();
  for (const row of [...a.rows, ...b.rows]) {
    const g = groups.get(row.key);
    if (!g) groups.set(row.key, { ...row });
    else {
      g.count += row.count;
      g.failures += row.failures;
      g.denied += row.denied;
      if (row.first && (!g.first || row.first < g.first)) g.first = row.first;
      if (row.last && (!g.last || row.last > g.last)) g.last = row.last;
    }
  }
  const rows = [...groups.values()].sort(timed ? (x, y) => x.key.localeCompare(y.key) : (x, y) => y.count - x.count || String(x.key).localeCompare(String(y.key)));
  return { by: a.by, total: a.total + b.total, rows, more: Boolean(a.more || b.more) };
}

/** Two totals ({ total, failures, denied }) of different entries added up; null when either could not be read. */
export const addTotals = (a, b) => (a && b ? { total: a.total + b.total, failures: a.failures + b.failures, denied: a.denied + b.denied } : null);
