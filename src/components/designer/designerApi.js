// The Designer's newer routes, called here so the shared client API (src/api.js) stays as it is: the safe test run and
// the processes' results (server/designer-v6-routes.js), "Hire an agent for this process" (server/studio.js), the
// platform's actions, events and skills a process is built from, an agent's tools, a process's saved versions and where
// its trigger stands. A route that is not mounted yet answers 404: callers show a calm "not available yet" state
// (`missing` is set).
import { accessHeaders, reportDenied } from "../access/accessStore.js";

// `quiet`: a refusal is the caller's to handle (a read the Designer only uses when it may), not reported to the person.
async function request(path, options = {}) {
  const { headers, quiet = false, ...rest } = options;
  let response;
  try {
    response = await fetch(path, { ...rest, headers: { "Content-Type": "application/json", ...accessHeaders(), ...headers } });
  } catch (error) {
    throw Object.assign(new Error("The console could not reach the server"), { cause: error, offline: true });
  }
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    if (response.status === 403 && body.denied && !quiet) reportDenied(body);
    // Not mounted (an older server answers Express's own 404 page, with no JSON error), as opposed to a route that
    // answers "not found" for this id (e.g. a process with no figures yet).
    const missing = [404, 405, 501].includes(response.status) && !body.error;
    const notFound = response.status === 404 && Boolean(body.error);
    throw Object.assign(new Error(body.error ?? (missing ? "Not available on this server yet" : `Request failed (HTTP ${response.status})`)), { status: response.status, errors: body.errors ?? null, missing, notFound, denied: Boolean(body.denied) });
  }
  return body;
}

export const designerApi = {
  /** A test run of a process (saved or not): the simulated timeline, who acts, what would be sent or written, problems. */
  testRun: (scenario, { recordId = null, guestId = null } = {}) => request("/api/designer/testrun", { method: "POST", body: JSON.stringify({ scenario, ...(recordId ? { recordId } : {}), ...(guestId ? { guestId } : {}) }) }),
  /** Every process's results, or one process's (runs, completion, average time, slowest steps, hours returned, value). */
  analytics: (id = null) => request(id ? `/api/designer/analytics/${encodeURIComponent(id)}` : "/api/designer/analytics"),
  /** A new specialist agent and the process it runs, drafted together from one description (neither is saved). */
  hireDraft: (description) => request("/api/designer/agents/hire", { method: "POST", body: JSON.stringify({ description }) }),
  /** Everything the platform can do, as actions a step runs or an agent uses as a tool (inputs, outputs, risk, agent permission). */
  platformActions: () =>
    request("/api/platform-actions", { quiet: true }).catch((error) =>
      // The same catalogue as the skills' editor reads it, where the platform's own list is not mounted.
      error.missing ? request("/api/skills/actions", { quiet: true }) : Promise.reject(error),
    ),
  /** The kinds of event a process can start on, by module, with the fields each carries and how often it happened. */
  eventCatalog: () => request("/api/platform-events/catalog", { quiet: true }),
  /** The skills an agent can be given (built-in and custom), with the tools each one grants. */
  skills: () => request("/api/skills", { quiet: true }),
  /** The tools one agent works with when no tool is named (its skills' actions and the platform's open reads). */
  agentTools: (key) => request(`/api/agents/${encodeURIComponent(key)}/tools`, { quiet: true }),
  /** The AI agents' permissions (Access management › AI agents), read only by someone who may see them. */
  agentPermissions: () => request("/api/access", { quiet: true }),
  /** A saved process's versions, newest first. */
  versions: (id) => request(`/api/designer/scenarios/${encodeURIComponent(id)}/versions`),
  /** A saved version with its whole definition. */
  version: (id, version) => request(`/api/designer/scenarios/${encodeURIComponent(id)}/versions/${encodeURIComponent(version)}`),
  /** Makes a saved version the current one again. */
  restoreVersion: (id, version) => request(`/api/designer/scenarios/${encodeURIComponent(id)}/versions/${encodeURIComponent(version)}/restore`, { method: "POST" }),
  /** Where a saved process's trigger stands: switched on, its schedule's next start, its event trigger's last starts. */
  triggerStatus: (id) => request(`/api/designer/scenarios/${encodeURIComponent(id)}/trigger`, { quiet: true }),
};
