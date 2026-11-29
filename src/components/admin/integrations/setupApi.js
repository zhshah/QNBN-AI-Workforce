import { apiRequest } from "../../../api.js";

const BASE = "/api/integrations/setup";
const send = (method, body) => ({ method, body: JSON.stringify(body ?? {}) });
const qs = (params) => new URLSearchParams(Object.entries(params).filter(([, v]) => v !== undefined && v !== null && v !== "")).toString();

/** Admin › Integrations' guided setup of Dynamics 365 and Microsoft Fabric (server/routes/integrations-setup.js). */
export const setupApi = {
  view: () => apiRequest(BASE),
  request: (kind) => apiRequest(`${BASE}/${kind}/request`),
  // The Dynamics 365 modules: switched on or off, where each lives, its test, readiness and request.
  modules: () => apiRequest(`${BASE}/modules`),
  saveModule: (id, values) => apiRequest(`${BASE}/modules/${encodeURIComponent(id)}`, send("PUT", values)),
  testModule: (id, values) => apiRequest(`${BASE}/modules/${encodeURIComponent(id)}/test`, send("POST", values)),
  checkModule: (id) => apiRequest(`${BASE}/modules/${encodeURIComponent(id)}/check`, send("POST", {})),
  moduleRequest: (id) => apiRequest(`${BASE}/modules/${encodeURIComponent(id)}/request`),
  // Where the finance and operations apps live (one environment and legal entity for the four).
  saveHome: (home, values) => apiRequest(`${BASE}/homes/${encodeURIComponent(home)}`, send("PUT", values)),
  check: (kind, target) => apiRequest(`${BASE}/${kind}/check`, send("POST", { target })),
  confirmNonProduction: (kind, target) => apiRequest(`${BASE}/${kind}/non-production`, send("POST", { target })),
  withdrawNonProduction: (kind, target) => apiRequest(`${BASE}/${kind}/non-production?${qs({ target })}`, { method: "DELETE" }),
  prepare: (kind, target) => apiRequest(`${BASE}/${kind}/prepare`, send("POST", { target })),
  job: (kind) => apiRequest(`${BASE}/${kind}/prepare`),
  sources: () => apiRequest(`${BASE}/sources`),
  preview: (input) => apiRequest(`${BASE}/sources/preview`, send("POST", input)),
  addSource: (input) => apiRequest(`${BASE}/sources`, send("POST", input)),
  updateSource: (key, changes) => apiRequest(`${BASE}/sources/${encodeURIComponent(key)}`, send("PUT", changes)),
  removeSource: (key) => apiRequest(`${BASE}/sources/${encodeURIComponent(key)}`, { method: "DELETE" }),
  dynamicsTables: (target, q) => apiRequest(`${BASE}/dynamics/tables?${qs({ target, q })}`),
  dynamicsColumns: (target, table) => apiRequest(`${BASE}/dynamics/columns?${qs({ target, table })}`),
  fabricTables: (target) => apiRequest(`${BASE}/fabric/tables?${qs({ target })}`),
  // Finance and operations data entities and Business Central API entities ("operations" or "businesscentral").
  erpEntities: (system, q) => apiRequest(`${BASE}/erp/${system}/entities?${qs({ q })}`),
  erpColumns: (system, entity) => apiRequest(`${BASE}/erp/${system}/columns?${qs({ entity })}`),
  // A saved source's rows as the Designer reads them (its own query API).
  sourceRows: (key) => apiRequest(`/api/designer/data/query?${qs({ source: key, limit: 10, force: "1" })}`),
};
