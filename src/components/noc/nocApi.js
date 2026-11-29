import { accessHeaders, reportDenied } from "../access/accessStore.js";

/**
 * Requests to the NOC features' routes (/api/noc/...), with the console's access headers: a refusal by Access management
 * is shown by every console, as with src/api.js.
 */
async function request(path, options = {}) {
  const { headers, ...rest } = options;
  const response = await fetch(path, { ...rest, headers: { "Content-Type": "application/json", ...accessHeaders(), ...headers } });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    if (response.status === 403 && body.denied) reportDenied(body);
    throw Object.assign(new Error(body.error ?? `Request failed (HTTP ${response.status})`), { status: response.status, denied: Boolean(body.denied), body });
  }
  return body;
}

const query = (params = {}) => {
  const q = new URLSearchParams(Object.entries(params).filter(([, v]) => v !== undefined && v !== null && v !== "" && v !== false)).toString();
  return q ? `?${q}` : "";
};

export const nocApi = {
  /** GET /api/noc/<path>?<params> */
  get: (path, params) => request(`/api/noc/${path.replace(/^\/+/, "")}${query(params)}`),
  /** POST /api/noc/<path> with a JSON body */
  post: (path, body = {}) => request(`/api/noc/${path.replace(/^\/+/, "")}`, { method: "POST", body: JSON.stringify(body) }),
  /** A document the server renders (a report to open or print in a new tab): its address. */
  href: (path, params) => `/api/noc/${path.replace(/^\/+/, "")}${query(params)}`,
};
