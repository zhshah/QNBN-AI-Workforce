// The monitoring tools the NOC takes alerts from, in the order the console lists them. Each adapter: { kind, label, vendor,
// severityMap, howTo, samplePayload, normalize(payload, ctx) → normalized alerts } (./common.js says what they hold).
import { alertOf, severityOf } from "./common.js";
import azureMonitor from "./azure-monitor.js";
import prometheus from "./prometheus.js";
import grafana from "./grafana.js";
import zabbix from "./zabbix.js";
import solarwinds from "./solarwinds.js";
import nagios from "./nagios.js";
import splunk from "./splunk.js";
import servicenow from "./servicenow.js";
import datadog from "./datadog.js";
import generic from "./generic.js";

export const ADAPTER_LIST = [azureMonitor, prometheus, grafana, zabbix, solarwinds, nagios, splunk, servicenow, datadog, generic];
export const ADAPTERS = Object.assign(Object.create(null), Object.fromEntries(ADAPTER_LIST.map((a) => [a.kind, a])));
export const MAX_PER_CALL = 100;

/**
 * A payload in a tool's own format as normalized alerts, with the integration's settings: `severityMap` (its words over
 * the adapter's), `defaults` ({ severity, tags, service } for what the payload lacks) and `fieldPaths` (generic only).
 */
export function normalizeWith(kind, payload, { severityMap = {}, defaults = {}, fieldPaths = {} } = {}) {
  const adapter = ADAPTERS[kind];
  if (!adapter) throw Object.assign(new Error(`Unknown kind of monitoring tool “${String(kind).slice(0, 40)}”`), { status: 400 });
  if (payload === null || payload === undefined || typeof payload !== "object") throw Object.assign(new Error("Send the alert as JSON"), { status: 400 });
  const map = { ...(adapter.severityMap ?? {}), ...(severityMap ?? {}) };
  const fallback = defaults?.severity || adapter.defaultSeverity || "warning";
  const ctx = { severity: (value) => severityOf(value, { map, fallback }), fieldPaths: fieldPaths ?? {} };
  const list = adapter.normalize(payload, ctx) ?? [];
  const defaultTags = Array.isArray(defaults?.tags) ? defaults.tags : [];
  return list.slice(0, MAX_PER_CALL).map((raw) => {
    const a = alertOf(raw);
    return { ...a, service: a.service ?? (defaults?.service || null), tags: [...new Set([...a.tags, ...defaultTags.map((t) => String(t).toLowerCase())])].slice(0, 12) };
  });
}
