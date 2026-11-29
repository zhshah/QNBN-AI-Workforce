import { useEffect, useState } from "react";
import { apiRequest } from "../../api.js";
import { accessHeaders } from "../access/accessStore.js";

// The health dot reads quietly: a refusal (no role yet) is not the console's to report.
const quietly = (path) => fetch(path, { headers: accessHeaders() }).then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))));

/** Monitoring & alerts (server/routes/system-health.js): the health dot, Admin's panel and the alert rules' editor. */
export const monitoringApi = {
  summary: () => quietly("/api/system-health/summary"),
  view: () => apiRequest("/api/system-health"),
  checkNow: () => apiRequest("/api/system-health/check", { method: "POST", body: "{}" }),
  acknowledge: (id, note) => apiRequest(`/api/system-health/incidents/${encodeURIComponent(id)}/acknowledge`, { method: "POST", body: JSON.stringify({ note }) }),
  test: (rule) => apiRequest("/api/system-health/test", { method: "POST", body: JSON.stringify({ rule }) }),
  find: (q) => apiRequest(`/api/system-health/recipients?q=${encodeURIComponent(q)}`),
  names: (refs) => apiRequest(`/api/system-health/recipients?refs=${encodeURIComponent(refs.join(","))}`),
};

/** How each state reads: its class and its word. */
export const STATES = {
  ok: ["is-ok", "Working"],
  degraded: ["is-warn", "Degraded"],
  down: ["is-bad", "Interrupted"],
  off: ["is-off", "Off"],
  muted: ["is-off", "Muted"],
  unknown: ["is-off", "Not checked yet"],
};

export const when = (iso) => (iso ? new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "—");
export const clock = (iso) => (iso ? new Date(iso).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" }) : "—");
/** "4 min", "2.5 h", "3 days": how long something has lasted. */
export function lasted(ms) {
  const m = Math.max(0, ms) / 60_000;
  if (m < 1) return "under a minute";
  if (m < 90) return `${Math.round(m)} min`;
  if (m < 36 * 60) return `${Math.round((m / 60) * 10) / 10} h`;
  return `${Math.round(m / 1440)} days`;
}

// The names of the people, groups, addresses and numbers rules name: shared by every rule card, fetched once each.
const known = new Map();
const listeners = new Set();
export function remember(list) {
  for (const r of list ?? []) if (r?.ref) known.set(r.ref, r);
  for (const listener of listeners) listener();
}

/** The recipients behind `refs` (name, what it is, which channels reach it), read from the server when not known yet. */
export function useRecipients(refs) {
  const [, bump] = useState(0);
  const key = [...new Set(refs)].sort().join(",");
  useEffect(() => {
    const listener = () => bump((n) => n + 1);
    listeners.add(listener);
    return () => listeners.delete(listener);
  }, []);
  useEffect(() => {
    const missing = key ? key.split(",").filter((ref) => !known.has(ref)) : [];
    if (!missing.length) return undefined;
    let stale = false;
    monitoringApi.names(missing).then(
      (r) => !stale && remember(r.recipients),
      () => {},
    );
    return () => {
      stale = true;
    };
  }, [key]);
  return (ref) => known.get(ref) ?? null;
}
