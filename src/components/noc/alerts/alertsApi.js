import { apiRequest as request } from "../../../api.js";

/** A query string from the values that are set (arrays joined with commas). */
const qs = (params = {}) => {
  const entries = Object.entries(params)
    .map(([key, value]) => [key, Array.isArray(value) ? value.join(",") : value])
    .filter(([, value]) => value !== undefined && value !== null && value !== "" && value !== false);
  const text = new URLSearchParams(entries).toString();
  return text ? `?${text}` : "";
};
const enc = (value) => encodeURIComponent(String(value ?? ""));
const send = (method, body) => ({ method, body: JSON.stringify(body ?? {}) });

/**
 * The NOC's alert operations (/api/noc/alerts, escalation, shifts, sources, reports): alerts from every monitoring tool,
 * their escalation ladders, the crews on duty and on call, and the NOC's reports.
 */
export const alertsApi = {
  // ---- alerts ----
  list: (params) => request(`/api/noc/alerts${qs(params)}`),
  summary: () => request("/api/noc/alerts/summary"),
  get: (id) => request(`/api/noc/alerts/${enc(id)}`),
  create: (alert) => request("/api/noc/alerts", send("POST", alert)),
  acknowledge: (id, note) => request(`/api/noc/alerts/${enc(id)}/acknowledge`, send("POST", note ? { note } : {})),
  assign: (id, assignee) => request(`/api/noc/alerts/${enc(id)}/assign`, send("POST", { assignee })),
  escalate: (id, note) => request(`/api/noc/alerts/${enc(id)}/escalate`, send("POST", note ? { note } : {})),
  resolve: (id, code, note) => request(`/api/noc/alerts/${enc(id)}/resolve`, send("POST", { code, ...(note ? { note } : {}) })),
  reopen: (id, note) => request(`/api/noc/alerts/${enc(id)}/reopen`, send("POST", note ? { note } : {})),
  comment: (id, text) => request(`/api/noc/alerts/${enc(id)}/comment`, send("POST", { text })),
  triage: (id) => request(`/api/noc/alerts/${enc(id)}/triage`, send("POST", {})),
  suppress: (id, minutes, reason) => request(`/api/noc/alerts/${enc(id)}/suppress`, send("POST", { minutes, reason })),
  bulk: (ids, action, extra = {}) => request("/api/noc/alerts/bulk", send("POST", { ids, action, ...extra })),

  // ---- escalation policies ----
  escalation: () => request("/api/noc/escalation"),
  createPolicy: (policy) => request("/api/noc/escalation/policies", send("POST", policy)),
  updatePolicy: (id, policy) => request(`/api/noc/escalation/policies/${enc(id)}`, send("PUT", policy)),
  deletePolicy: (id) => request(`/api/noc/escalation/policies/${enc(id)}`, { method: "DELETE" }),
  testPolicy: (id) => request(`/api/noc/escalation/policies/${enc(id)}/test`, send("POST", {})),

  // ---- shifts and on-call ----
  shifts: () => request("/api/noc/shifts"),
  saveRota: (rota) => request("/api/noc/shifts/rota", send("PUT", rota)),
  override: (change) => request("/api/noc/shifts/override", send("POST", change)),
  workload: () => request("/api/noc/shifts/workload"),

  // ---- monitoring integrations ----
  sources: () => request("/api/noc/sources"),
  createSource: (source) => request("/api/noc/sources", send("POST", source)),
  updateSource: (id, source) => request(`/api/noc/sources/${enc(id)}`, send("PUT", source)),
  deleteSource: (id) => request(`/api/noc/sources/${enc(id)}`, { method: "DELETE" }),
  rotateSource: (id) => request(`/api/noc/sources/${enc(id)}/rotate`, send("POST", {})),
  testSource: (id, payload, store = false) => request(`/api/noc/sources/${enc(id)}/test`, send("POST", { ...(payload ? { payload } : {}), store })),

  // ---- reports ----
  reports: (range) => request(`/api/noc/reports${qs({ range })}`),
  exportHref: (range) => `/api/noc/reports/export${qs({ range })}`,
  sendReport: (range, to = ["duty-managers"]) => request("/api/noc/reports/send", send("POST", { range, to })),

  // ---- people (Microsoft Entra ID, through Human in the loop's search: needs that permission) ----
  findPeople: (q) => request(`/api/human-loop/people/search${qs({ q })}`),
};
