import { useCallback, useEffect, useRef, useState } from "react";
import { apiRequest } from "../../api.js";
import { accessHeaders, reportDenied, sessionEnded } from "../access/accessStore.js";
import { compact, count, fullDateOf, hhmmOf, isoToZoned, zonedToIso } from "../audit/auditApi.js";

/**
 * Reports (server/routes/reports.js): the catalog, a report for a period, its CSV, emailing it, and the schedules that
 * email it on a timetable. Reading needs view.audit; emailing and schedules are the Global Administrators'. Who did what
 * reads the audit log's grouped counts and entries (/api/audit…). Amounts come in USD and show in the organisation's
 * currency.
 */

const qs = (params = {}) =>
  new URLSearchParams(
    Object.entries(params)
      .filter(([, v]) => v !== undefined && v !== null && v !== "" && !(Array.isArray(v) && !v.length))
      .map(([k, v]) => [k, Array.isArray(v) ? v.join(",") : String(v)]),
  ).toString();
const enc = encodeURIComponent;
const json = (method, body) => ({ method, body: JSON.stringify(body ?? {}) });

export const reportsApi = {
  /** { categories, reports: [{ id, title, category, description, icon, locked?, lockedReason?, scheduled }], periods, canManage } */
  catalog: () => apiRequest("/api/reports"),
  /** The report document for a period ({ period, from?, to? }). */
  run: (id, query) => apiRequest(`/api/reports/${enc(id)}?${qs(query)}`),
  exportUrl: (id, query, table = null) => `/api/reports/${enc(id)}/export?${qs({ ...query, table })}`,
  /** { sent: [{ to, ok, detail }] } */
  send: (id, body) => apiRequest(`/api/reports/${enc(id)}/send`, json("POST", body)),
  /** { schedules, history, scheduler: { running, reason } } */
  schedules: () => apiRequest("/api/reports/schedules"),
  createSchedule: (body) => apiRequest("/api/reports/schedules", json("POST", body)),
  updateSchedule: (id, body) => apiRequest(`/api/reports/schedules/${enc(id)}`, json("PUT", body)),
  deleteSchedule: (id) => apiRequest(`/api/reports/schedules/${enc(id)}`, { method: "DELETE" }),
  runSchedule: (id) => apiRequest(`/api/reports/schedules/${enc(id)}/run`, json("POST", {})),
  /** { people: [{ ref, kind, name, role, account, email: boolean, department? }] } */
  findPeople: (q) => apiRequest(`/api/human-loop/people/search?${qs({ q })}`),
  /** { by, total, rows: [{ key, label, count, failures, denied, first, last, kind?, name?, upn? }], more, store, degraded? } */
  aggregate: (params) => apiRequest(`/api/audit/aggregate?${qs(params)}`),
  /** { items, next, store, pending?, degraded? } */
  entries: (params) => apiRequest(`/api/audit?${qs(params)}`),
  auditExportUrl: (params) => `/api/audit/export?${qs(params)}`,
};

/**
 * Downloads a CSV with this console's headers (so View as applies, as it does to every other request) and says why when
 * the server refuses; resolves with the file's name.
 */
export async function download(url, fallback = "report.csv") {
  const response = await fetch(url, { headers: accessHeaders() });
  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    if (response.status === 401 && body.signedOut) sessionEnded();
    if (response.status === 403 && body.denied) reportDenied(body);
    throw Object.assign(new Error(body.error ?? `The export failed (HTTP ${response.status})`), { status: response.status });
  }
  const blob = await response.blob();
  const name = /filename="([^"]+)"/.exec(response.headers.get("Content-Disposition") ?? "")?.[1] ?? fallback;
  const href = URL.createObjectURL(blob);
  const link = Object.assign(document.createElement("a"), { href, download: name });
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(href), 15_000);
  return name;
}

// ---------- periods ----------

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

/** Short names for the period switch (the catalog's own labels are used for periods this list does not know). */
export const PERIOD_LABELS = { "24h": "24 hours", "7d": "7 days", "30d": "30 days", month: "This month", "last-month": "Last month", "90d": "90 days", custom: "From – to" };
export const PERIOD_WORDS = { "24h": "the last 24 hours", "7d": "the last 7 days", "30d": "the last 30 days", month: "this month so far", "last-month": "last month", "90d": "the last 90 days", custom: "the chosen dates" };
export const DEFAULT_PERIODS = ["24h", "7d", "30d", "month", "last-month", "90d"].map((id) => ({ id, label: PERIOD_LABELS[id] }));
export const DEFAULT_PERIOD = { id: "7d", from: "", to: "" };

/** What a report is asked for: a period's ID, or "custom" with from and to as ISO instants. */
export function periodQuery(period, timeZone) {
  if (period?.id === "custom") return { period: "custom", from: zonedToIso(period.from, timeZone), to: zonedToIso(period.to, timeZone) };
  return { period: period?.id || DEFAULT_PERIOD.id };
}

/** Why a from–to can't be run (the server's limits: at most 400 days, not later than now), or null. */
export function customProblem(from, to, timeZone, now = Date.now()) {
  const a = zonedToIso(from, timeZone);
  const b = zonedToIso(to, timeZone);
  if (!a || !b) return "Choose both the start and the end.";
  const [x, y] = [Date.parse(a), Date.parse(b)];
  if (x >= y) return "The start must be before the end.";
  if (y > now + 60_000) return "The end can't be later than now.";
  if (y - x > 400 * DAY) return "A report covers at most 400 days.";
  return null;
}

/** A period as from and to (ISO) for the audit API, and whether to count by the hour or the day; months are the organisation's. */
export function rangeOf(period, timeZone, now = Date.now()) {
  const hours = { "24h": 24, "7d": 168, "30d": 720, "90d": 2160 }[period?.id];
  if (hours) return { from: new Date(now - hours * HOUR).toISOString(), to: new Date(now).toISOString(), bucket: hours <= 48 ? "hour" : "day" };
  if (period?.id === "month" || period?.id === "last-month") {
    const [y, m] = isoToZoned(new Date(now).toISOString(), timeZone).split("-").map(Number);
    const start = (year, month) => zonedToIso(`${year}-${String(month).padStart(2, "0")}-01T00:00`, timeZone);
    const thisMonth = start(y, m);
    if (period.id === "month") return { from: thisMonth, to: new Date(now).toISOString(), bucket: "day" };
    return { from: m === 1 ? start(y - 1, 12) : start(y, m - 1), to: thisMonth, bucket: "day" };
  }
  if (period?.id === "custom") {
    const from = zonedToIso(period.from, timeZone);
    const to = zonedToIso(period.to, timeZone);
    if (from && to) return { from, to, bucket: Date.parse(to) - Date.parse(from) <= 2 * DAY ? "hour" : "day" };
  }
  return rangeOf(DEFAULT_PERIOD, timeZone, now);
}

const PERIOD_KEY = "reports.period";
/** The period chosen last in this browser tab (it stays as people move from report to report). */
export function storedPeriod() {
  try {
    const p = JSON.parse(sessionStorage.getItem(PERIOD_KEY) ?? "null");
    return p && typeof p.id === "string" ? { id: p.id, from: String(p.from ?? ""), to: String(p.to ?? "") } : null;
  } catch {
    return null;
  }
}
export function storePeriod(period) {
  try {
    sessionStorage.setItem(PERIOD_KEY, JSON.stringify(period));
  } catch {
    // Private windows without storage keep it for this page only.
  }
}

/** "1 Nov 2026, 00:00" */
export const whenText = (iso, timeZone) => (iso ? `${fullDateOf(iso, timeZone)}, ${hhmmOf(iso, timeZone)}` : "");

/** "in 5 min", "in 3 h", "in 2 days" */
export function untilOf(iso, now = Date.now()) {
  const ms = Date.parse(iso ?? "") - now;
  if (!Number.isFinite(ms)) return "";
  if (ms <= 60_000) return "due now";
  const minutes = Math.round(ms / 60_000);
  if (minutes < 60) return `in ${minutes} min`;
  const hours = Math.round(minutes / 60);
  if (hours < 48) return `in ${hours} h`;
  return `in ${Math.round(hours / 24)} days`;
}

// ---------- numbers, money and units ----------

const formats = new Map();
/** A number with grouping and between `min` and `max` decimals. */
export function fixed(value, min = 0, max = min) {
  const key = `${min}|${max}`;
  let f = formats.get(key);
  if (!f) {
    f = new Intl.NumberFormat("en-US", { minimumFractionDigits: min, maximumFractionDigits: max });
    formats.set(key, f);
  }
  return f.format(value);
}

/** The currency amounts show in: Qatari riyal when the report gives a rate, else US dollars. */
export const currencyCode = (currency) => (currency?.code === "QAR" && Number(currency.qarPerUsd) > 0 ? "QAR" : "USD");
export const rateOf = (currency) => (currencyCode(currency) === "QAR" ? Number(currency.qarPerUsd) : 1);

/** "1,234.56", or four decimals for amounts under one cent (an AI call costs fractions of a cent); `digits` fixes them. */
export function amountText(usd, currency, digits = null) {
  const v = Number(usd) * rateOf(currency);
  if (!Number.isFinite(v)) return "—";
  const d = digits ?? (v !== 0 && Math.abs(v) < 0.01 ? 4 : 2);
  return fixed(v, d, d);
}
export const moneyText = (usd, currency) => `${currencyCode(currency)} ${amountText(usd, currency)}`;

/** "450 ms", "12 s", "4 min", "2 h 14 min", "3 days 4 h" */
export function durationText(ms) {
  const v = Number(ms);
  if (!Number.isFinite(v)) return "—";
  if (v < 1000) return `${Math.round(v)} ms`;
  const s = v / 1000;
  if (s < 60) return `${fixed(s, 0, s < 10 ? 1 : 0)} s`;
  const minutes = Math.round(s / 60);
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return `${hours} h${minutes % 60 ? ` ${minutes % 60} min` : ""}`;
  const days = Math.floor(hours / 24);
  return `${days} days${hours % 24 ? ` ${hours % 24} h` : ""}`;
}

const pct = (v) => `${fixed(v, 0, Math.abs(v) < 10 && v !== 0 ? 1 : 0)}%`;

/** The column types that hold numbers (right-aligned, tabular figures). */
export const NUMERIC_TYPES = new Set(["count", "number", "pct", "usd", "tokens", "ms", "min", "duration"]);

/** A table cell's text by its column type; money without its code (the column's heading says it). `digits` keeps a column's decimals alike. */
export function cellText(value, type, currency, digits = null) {
  if (value == null || value === "") return "—";
  const v = Number(value);
  if (!Number.isFinite(v)) return String(value);
  switch (type) {
    case "count":
    case "tokens":
      return count(v);
    case "number":
      return digits != null ? fixed(v, digits, digits) : fixed(v, 0, 2);
    case "pct":
      return digits != null ? `${fixed(v, digits, digits)}%` : pct(v);
    case "usd":
      return amountText(v, currency, digits);
    case "ms":
      if (digits === "s") return `${fixed(v / 1000, 1, 1)} s`;
      return v >= 10_000 ? durationText(v) : `${count(Math.round(v))} ms`;
    case "min":
      return `${digits != null ? fixed(v, digits, digits) : fixed(v, 0, v < 10 ? 1 : 0)} min`;
    case "duration":
      return durationText(v);
    default:
      return String(value);
  }
}

/**
 * The decimals each number column needs so its figures line up: money in four when any amount is under a cent, a
 * percentage, a number or minutes in one when any has a fraction. { [columnKey]: digits }.
 */
export function columnDigits(columns, rows, currency) {
  const out = {};
  // How many decimals a value shows, at most `cap` ("12.5" → 1).
  const decimals = (v, cap) => {
    const text = fixed(Math.abs(v), 0, cap).replace(/,/g, "");
    return text.includes(".") ? text.split(".")[1].length : 0;
  };
  for (const c of columns) {
    const values = rows.map((r) => Number(r[c.key])).filter((v) => Number.isFinite(v));
    if (!values.length) continue;
    if (c.type === "usd") out[c.key] = values.some((v) => v !== 0 && Math.abs(v * rateOf(currency)) < 0.01) ? 4 : 2;
    else if (c.type === "pct" || c.type === "min") out[c.key] = Math.max(...values.map((v) => decimals(v, 1)));
    else if (c.type === "number") out[c.key] = Math.max(...values.map((v) => decimals(v, 2)));
    // Times in one unit per column: seconds when any is ten seconds or more.
    else if (c.type === "ms" && values.some((v) => v >= 10_000)) out[c.key] = "s";
  }
  return out;
}

/** A value in its unit, in full ("QAR 1,234.56", "12.5%", "1,234"). */
export function valueText(value, unit, currency) {
  if (value == null || value === "") return "—";
  if (unit === "text") return String(value);
  if (unit === "usd") return Number.isFinite(Number(value)) ? moneyText(value, currency) : String(value);
  return cellText(value, unit === "tokens" ? "tokens" : unit, currency);
}

/** A KPI's value in parts for its tile: a small prefix (the currency), the figure and a small suffix (%, min, ms). */
export function kpiParts(kpi, currency) {
  const { value, unit } = kpi;
  const exactOf = () => (value != null && Number.isFinite(Number(value)) && unit !== "text" ? valueText(Number(value), unit, currency) : null);
  // A report words some figures itself ("200+", "Not set").
  if (kpi.text != null && kpi.text !== "") return { main: String(kpi.text), exact: exactOf(), text: true };
  if (unit === "text" || (value != null && !Number.isFinite(Number(value)))) return { main: String(value ?? "—"), exact: null, text: true };
  if (value == null) return { main: "—", exact: null };
  const v = Number(value);
  const exact = valueText(v, unit, currency);
  switch (unit) {
    case "usd":
      return { prefix: currencyCode(currency), main: amountText(v, currency), exact };
    case "pct":
      return { main: fixed(v, 0, Math.abs(v) < 10 && v !== 0 ? 1 : 0), suffix: "%", exact };
    case "min":
      return { main: v >= 100_000 ? compact(v) : fixed(v, 0, v < 10 ? 1 : 0), suffix: "min", exact };
    case "ms":
      return v >= 10_000 ? { main: durationText(v), exact } : { main: count(Math.round(v)), suffix: "ms", exact };
    case "tokens":
    case "count":
    default:
      return { main: Math.abs(v) >= 1_000_000 ? compact(v) : count(v), exact };
  }
}

/** The change against the previous period: "up" or "down" with the percentage (null when there was nothing before). */
export function deltaOf(kpi) {
  if (kpi.unit === "text" || kpi.value == null || kpi.previous == null) return null;
  const [v, p] = [Number(kpi.value), Number(kpi.previous)];
  if (!Number.isFinite(v) || !Number.isFinite(p)) return null;
  const diff = v - p;
  if (Math.abs(diff) < 1e-9) return { dir: "flat", diff: 0, pct: 0 };
  return { dir: diff > 0 ? "up" : "down", diff, pct: p !== 0 ? (diff / Math.abs(p)) * 100 : null };
}

/** "31%", "2.5 pts" (a percentage's change is in points), or the difference itself when there was nothing before. */
export function deltaText(delta, kpi, currency) {
  if (!delta) return "";
  if (delta.dir === "flat") return "No change";
  if (kpi.unit === "pct") return `${fixed(Math.abs(delta.diff), 0, 1)} pts`;
  if (delta.pct == null) return valueText(Math.abs(delta.diff), kpi.unit, currency);
  const p = Math.abs(delta.pct);
  if (p >= 1000) return ">999%";
  if (p < 0.1) return "<0.1%";
  return `${fixed(p, 0, p < 10 ? 1 : 0)}%`;
}

/** Axis ticks: a short number ("1.2K", "0.25"). */
export function axisText(v) {
  if (Math.abs(v) >= 1000) return compact(v);
  return fixed(v, 0, Math.abs(v) < 10 && v % 1 ? 2 : 0);
}

/** Round ticks from 0 to above the largest value; whole numbers for counts. */
export function ticksFor(max, whole = true, steps = 4) {
  if (!(max > 0)) return { top: whole ? 4 : 1, ticks: whole ? [0, 1, 2, 3, 4] : [0, 0.25, 0.5, 0.75, 1] };
  const raw = max / steps;
  const power = 10 ** Math.floor(Math.log10(raw));
  const multipliers = whole && power < 10 ? [1, 2, 5, 10] : [1, 2, 2.5, 5, 10];
  let step = multipliers.map((m) => m * power).find((s) => s >= raw) ?? raw;
  if (whole) step = Math.max(1, Math.round(step));
  const top = Math.ceil(max / step - 1e-9) * step;
  const ticks = [];
  for (let i = 0; i * step <= top + step * 1e-6; i++) ticks.push(Math.round(i * step * 1e6) / 1e6);
  return { top, ticks };
}

// ---------- schedules ----------

export const WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
export const FREQUENCIES = [
  { value: "daily", label: "Daily" },
  { value: "weekly", label: "Weekly" },
  { value: "monthly", label: "Monthly" },
];
export const SCHEDULE_PERIODS = [
  { id: "24h", label: "The last 24 hours" },
  { id: "7d", label: "The last 7 days" },
  { id: "30d", label: "The last 30 days" },
  { id: "month", label: "This month so far" },
  { id: "last-month", label: "Last month" },
];
/** The period that fits a timetable: a day for daily, a week for weekly, the month before for monthly. */
export const NATURAL_PERIOD = { daily: "24h", weekly: "7d", monthly: "last-month" };
export const schedulePeriodLabel = (id) => SCHEDULE_PERIODS.find((p) => p.id === id)?.label ?? id;

export const ordinal = (n) => {
  const v = Number(n);
  const teen = v % 100 >= 11 && v % 100 <= 13;
  return `${v}${teen ? "th" : ({ 1: "st", 2: "nd", 3: "rd" }[v % 10] ?? "th")}`;
};

/** "Every day at 07:00", "Every Monday at 08:00", "On the 1st of every month at 08:00" */
export function frequencyText(s) {
  if (s?.frequency === "weekly") return `Every ${WEEKDAYS[(Number(s.weekday) || 1) - 1]} at ${s.at}`;
  if (s?.frequency === "monthly") return `On the ${ordinal(Number(s.day) || 1)} of every month at ${s.at}`;
  return `Every day at ${s?.at ?? "—"}`;
}

export const MAX_RECIPIENTS = 20;
export const EMAIL = /^[^\s@<>()[\],;:"]+@[^\s@<>()[\],;:"]+\.[a-z]{2,}$/i;
/** A person found in the directory, with the address that reaches them when the search gives one. */
export function personRecipient(p) {
  const address = [p.email, p.account].find((v) => typeof v === "string" && EMAIL.test(v)) ?? null;
  return { kind: "person", ref: p.ref, name: p.name, email: address };
}
export const recipientKey = (r) => (r.kind === "person" ? `p:${r.ref}` : `e:${String(r.email ?? "").toLowerCase()}`);

// ---------- what a report covers ----------

const SOURCE_NAMES = {
  audit: "Audit log",
  "audit-log": "Audit log",
  ai: "AI meter",
  "ai-usage": "AI meter",
  "ai-control": "AI control center",
  budget: "AI budget",
  access: "Access management",
  "system-health": "System health",
  health: "System health",
  noc: "NOC alerts",
  "noc-alerts": "NOC alerts",
  integrations: "Integrations",
  approvals: "Approvals",
  "human-loop": "Human in the loop",
  reports: "Reports",
};
/** A source's name: the catalog words most of them itself ("Audit log: sign-ins"); a bare module name is named here. */
export const sourceName = (s) => (/[\s:]/.test(String(s)) ? String(s) : (SOURCE_NAMES[s] ?? String(s).replace(/[-_.]+/g, " ").replace(/^\w/, (c) => c.toUpperCase())));

/** The permission a locked report needs, in words (the catalog says "Needs the “…” permission"; a bare permission name is worded here). */
export const lockedWords = (reason) => (!reason ? "Needs a permission your roles don't give" : /^needs\b|permission|[.:]/i.test(reason) ? reason : `Needs the “${reason}” permission`);

// ---------- running a report ----------

const FRESH_MS = 5 * 60_000;
const cache = new Map();
/** Reports run in the last five minutes, by report and period: going back to one shows it again without running it (Refresh runs it). */
const reportCache = {
  get(key) {
    const hit = cache.get(key);
    return hit && Date.now() - hit.at < FRESH_MS ? hit.doc : null;
  },
  set(key, doc) {
    cache.delete(key);
    cache.set(key, { doc, at: Date.now() });
    if (cache.size > 40) cache.delete(cache.keys().next().value);
  },
};

/**
 * A report for a period: from the cache when it was run a moment ago, else from the server. A new period waits a
 * moment before it runs (the arrow keys step through the periods), and the last answer wins.
 */
export function useReport(id, query, enabled = true) {
  const key = `${id}?${qs(query)}`;
  const queryRef = useRef(query);
  queryRef.current = query;
  const [state, setState] = useState(() => {
    const doc = enabled ? reportCache.get(key) : null;
    return { docKey: doc ? key : null, doc, loading: Boolean(enabled && !doc), error: null };
  });
  const seq = useRef(0);
  const first = useRef(true);
  const run = useCallback(
    (force = false) => {
      const n = ++seq.current;
      const hit = force ? null : reportCache.get(key);
      if (hit) {
        setState({ docKey: key, doc: hit, loading: false, error: null });
        return undefined;
      }
      setState((s) => ({ ...s, loading: true, error: null }));
      const go = () =>
        reportsApi.run(id, queryRef.current).then(
          (doc) => {
            if (n !== seq.current) return;
            reportCache.set(key, doc);
            setState({ docKey: key, doc, loading: false, error: null });
          },
          (error) => {
            if (n === seq.current) setState((s) => ({ ...s, loading: false, error }));
          },
        );
      if (force || first.current) {
        first.current = false;
        go();
        return undefined;
      }
      const timer = setTimeout(go, 320);
      return () => clearTimeout(timer);
    },
    [id, key],
  );
  useEffect(() => (enabled ? run(false) : undefined), [run, enabled]);
  const current = state.docKey === key;
  return { doc: state.doc?.id === id ? state.doc : null, current, loading: enabled && (state.loading || (!current && !state.error)), error: state.error, refresh: () => run(true) };
}
