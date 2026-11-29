import { useCallback, useEffect, useRef, useState } from "react";
import { apiRequest, useLive } from "../../api.js";
import { zonedFormat as format } from "./auditSearch.js";

// The filters and the time zone's conversions are plain functions of their own (auditSearch.js), shared from here too.
export { EMPTY_FILTERS, ENTRY_RANGES, SEVERITY_FILTERS, filtersActive, isoToZoned, paramsOf, zonedToIso } from "./auditSearch.js";

/**
 * Audit & logs (server/routes/audit-log.js, every read needs view.audit): the catalog of categories, a page of entries
 * with filters (newest first, a cursor for the next page), grouped counts of what matches, the counts of a period, where
 * the log is kept, the integrity check, the CSV export, and each person's saved searches
 * (server/routes/audit-searches.js). The server says "audit.updated" (no content) at most every 3 s when the log grows.
 */

const qs = (params = {}) =>
  new URLSearchParams(
    Object.entries(params)
      .filter(([, v]) => v !== undefined && v !== null && v !== "" && !(Array.isArray(v) && !v.length))
      .map(([k, v]) => [k, Array.isArray(v) ? v.join(",") : String(v)]),
  ).toString();

export const auditApi = {
  /** { area, categories: [{ id, label, description }], outcomes, severities } */
  catalog: () => apiRequest("/api/audit/catalog"),
  /** { items, next, store: "sql"|"file", pending?, degraded? } */
  entries: (params) => apiRequest(`/api/audit?${qs(params)}`),
  /** What matches, grouped `by` (actor, action, target, source, ip, outcome, severity, day, hour…): { by, total, rows, more, store, degraded? } */
  aggregate: (params) => apiRequest(`/api/audit/aggregate?${qs(params)}`),
  /** { mine, shared, limits: { perPerson, shared } }: each { id, name, ownerId, ownerName, shared, section, filters, createdAt, updatedAt, canEdit } */
  searches: () => apiRequest("/api/audit/searches"),
  /** Saves a view of the log: { name, shared, section, filters } → { search, mine, shared, limits } */
  saveSearch: (search) => apiRequest("/api/audit/searches", { method: "POST", body: JSON.stringify(search) }),
  /** Renames, shares or stops sharing, or changes the view of a saved search → { search, mine, shared, limits } */
  changeSearch: (id, patch) => apiRequest(`/api/audit/searches/${encodeURIComponent(id)}`, { method: "PUT", body: JSON.stringify(patch) }),
  /** → { deleted, mine, shared, limits } */
  deleteSearch: (id) => apiRequest(`/api/audit/searches/${encodeURIComponent(id)}`, { method: "DELETE" }),
  /** { range, from, bucket, total, byCategory, series: [{ at, total, bad }], denied, failures, topActors } */
  stats: (range = "24h") => apiRequest(`/api/audit/stats?${qs({ range })}`),
  /** { store, file, table, sql, instance, chain, pending, written, error, retentionDays, settings, lastPurge, lastVerify, total, oldest } */
  status: () => apiRequest("/api/audit/status"),
  /** { ok, checked, capped, from, to, chains: [{ instance, entries, first, last, ok, problem }], verifiedAt } */
  verify: ({ from = null, to = null } = {}) => apiRequest("/api/audit/verify", { method: "POST", body: JSON.stringify({ from, to }) }),
  /** A CSV of everything that matches (the export is itself recorded in the log). */
  exportUrl: (params) => `/api/audit/export?${qs(params)}`,
};

// ---------- periods ----------

const HOUR = 3_600_000;

/** The overview's periods (GET /api/audit/stats?range=). */
export const STATS_RANGES = [
  { id: "1h", label: "1 h", text: "the last hour", ms: HOUR },
  { id: "24h", label: "24 h", text: "the last 24 hours", ms: 24 * HOUR },
  { id: "7d", label: "7 days", text: "the last 7 days", ms: 7 * 24 * HOUR },
  { id: "30d", label: "30 days", text: "the last 30 days", ms: 30 * 24 * HOUR },
  { id: "90d", label: "90 days", text: "the last 90 days", ms: 90 * 24 * HOUR },
];

// ---------- time in the organisation's time zone ----------

const at = (iso) => (iso instanceof Date ? iso : new Date(iso));
const valid = (iso) => iso != null && iso !== "" && Number.isFinite(at(iso).getTime());

/** "14:32:05" */
export const clockOf = (iso, timeZone) => (valid(iso) ? format(timeZone, { hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" }).format(at(iso)) : "");
/** "14:32" */
export const hhmmOf = (iso, timeZone) => (valid(iso) ? format(timeZone, { hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(at(iso)) : "");
/** "Thu 27 Nov" */
export const dayOf = (iso, timeZone) => (valid(iso) ? format(timeZone, { weekday: "short", day: "numeric", month: "short" }).format(at(iso)) : "");
/** "27 Nov 2026" */
export const fullDateOf = (iso, timeZone) => (valid(iso) ? format(timeZone, { day: "numeric", month: "short", year: "numeric" }).format(at(iso)) : "");
/** "27 Nov, 14:32" */
export const shortOf = (iso, timeZone) => (valid(iso) ? format(timeZone, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(at(iso)) : "");
/** "Thu 27 Nov 2026, 14:32:05" */
export const stampOf = (iso, timeZone) => (valid(iso) ? format(timeZone, { weekday: "short", day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" }).format(at(iso)) : "");
const dayKey = (iso, timeZone) => format(timeZone, { year: "numeric", month: "2-digit", day: "2-digit" }).format(at(iso));

/** "Today", "Yesterday" or "Thu 27 Nov". */
export function relativeDay(iso, timeZone, now = Date.now()) {
  if (!valid(iso)) return "";
  const key = dayKey(iso, timeZone);
  if (key === dayKey(now, timeZone)) return "Today";
  if (key === dayKey(now - 24 * HOUR, timeZone)) return "Yesterday";
  return dayOf(iso, timeZone);
}

/** The zone's short name ("GMT+3"). */
export function zoneName(timeZone) {
  try {
    return format(timeZone, { timeZoneName: "short" }).formatToParts(new Date()).find((p) => p.type === "timeZoneName")?.value ?? timeZone;
  } catch {
    return timeZone;
  }
}

/** "just now", "4 min ago", "3 h ago", "2 days ago". */
export function agoOf(iso, now = Date.now()) {
  if (!valid(iso)) return "";
  const minutes = Math.round((now - at(iso).getTime()) / 60_000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 48) return `${hours} h ago`;
  return `${Math.round(hours / 24)} days ago`;
}

// ---------- numbers and words ----------

export const count = (n) => (Number(n) || 0).toLocaleString("en-US");
export const plural = (n, one, many = `${one}s`) => `${count(n)} ${Number(n) === 1 ? one : many}`;

/** "1.2K" */
export function compact(n) {
  const v = Number(n) || 0;
  if (Math.abs(v) < 1000) return String(Math.round(v));
  if (Math.abs(v) < 1_000_000) return `${(v / 1000).toFixed(v < 10_000 ? 1 : 0).replace(/\.0$/, "")}K`;
  return `${(v / 1_000_000).toFixed(1).replace(/\.0$/, "")}M`;
}

/** "Edge on Windows" from a user agent (as the server words it): enough to recognise a browser. */
export function browserOf(ua = "") {
  const text = String(ua ?? "");
  if (!text) return "";
  const browser = /Edg\//.test(text) ? "Edge" : /OPR\//.test(text) ? "Opera" : /Chrome\//.test(text) ? "Chrome" : /Firefox\//.test(text) ? "Firefox" : /Safari\//.test(text) ? "Safari" : /Teams\//i.test(text) ? "Microsoft Teams" : "A client";
  const system = /Windows/.test(text) ? "Windows" : /iPhone|iPad/.test(text) ? "iOS" : /Android/.test(text) ? "Android" : /Mac OS X/.test(text) ? "macOS" : /Linux/.test(text) ? "Linux" : null;
  return system ? `${browser} on ${system}` : browser;
}

const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** A person's Microsoft Entra ID photo, when the entry names them by their object ID. */
export const photoOf = (actor) => (actor?.kind === "person" && GUID.test(String(actor.id ?? "")) ? `/api/people/${String(actor.id).toLowerCase()}/photo` : null);

/** Copies text (the Clipboard API, or a hidden field where it is not available); true when it worked. */
export async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const area = Object.assign(document.createElement("textarea"), { value: text });
    area.setAttribute("readonly", "");
    area.style.cssText = "position:fixed;top:0;left:0;opacity:0";
    document.body.append(area);
    area.select();
    let ok = false;
    try {
      ok = document.execCommand("copy");
    } catch {
      ok = false;
    }
    area.remove();
    return ok;
  }
}

// ---------- data ----------

/** A call to the server with its state; the last data stays while it reads again. */
export function useAuditQuery(load, deps = []) {
  const [state, setState] = useState({ data: null, error: null, loading: true });
  const loader = useRef(load);
  loader.current = load;
  const seq = useRef(0);
  const reload = useCallback(() => {
    const n = ++seq.current;
    setState((s) => (s.loading ? s : { ...s, loading: true }));
    return Promise.resolve()
      .then(() => loader.current())
      .then(
        (data) => {
          if (n === seq.current) setState({ data, error: null, loading: false });
        },
        (error) => {
          if (n === seq.current) setState((s) => ({ ...s, error, loading: false }));
        },
      );
  }, []);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => void reload(), deps);
  return { ...state, reload };
}

/**
 * Calls `handler` when the log grows ("audit.updated") or the live connection comes back, at most every `minMs`
 * (a later call waits for its turn); nothing while `enabled` is false.
 */
export function useAuditLive(handler, { minMs = 3_000, enabled = true } = {}) {
  const ref = useRef(handler);
  ref.current = handler;
  const on = useRef(enabled);
  on.current = enabled;
  const last = useRef(0);
  const timer = useRef(null);
  const fire = useCallback(() => {
    if (!on.current) return;
    const wait = minMs - (Date.now() - last.current);
    if (wait <= 0) {
      last.current = Date.now();
      ref.current();
      return;
    }
    if (timer.current) return;
    timer.current = setTimeout(() => {
      timer.current = null;
      last.current = Date.now();
      if (on.current) ref.current();
    }, wait);
  }, [minMs]);
  useLive("audit.updated", fire);
  useLive("resync", fire);
  useEffect(() => () => clearTimeout(timer.current), []);
}
