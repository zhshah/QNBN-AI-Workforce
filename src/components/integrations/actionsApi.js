import { apiRequest } from "../../api.js";

/**
 * Integration Hub › Actions: the platform's action catalog for this edition with whether the person may run each one, a
 * run as the person (“Try it”) and the recent runs (server/routes/platform-actions.js).
 */

const qs = (params = {}) => new URLSearchParams(Object.entries(params).filter(([, v]) => v !== undefined && v !== null && v !== "")).toString();

export const actionsApi = {
  /** { edition, runPermission: { key, label }, actions: [describe() + permissionLabel, permissionArea, agentOpLabel, agentOpGroup, youMay, why] } */
  list: () => apiRequest("/api/platform-actions"),
  /** { ok, status, summary, data, link, errors? }: always answered, whatever the outcome. */
  run: (id, { input = {}, agent = null, practice = false } = {}) => apiRequest(`/api/platform-actions/${encodeURIComponent(id)}/run`, { method: "POST", body: JSON.stringify({ input, agent, practice }) }),
  /** { runs: [{ id, at, action, title, module, risk, via, actor, agent, agentName, missionId, practice, ok, status, summary, ms }] } */
  log: ({ action = null, missionId = null, agent = null, limit = 150 } = {}) => apiRequest(`/api/platform-actions/log?${qs({ action, missionId, agent, limit })}`),
};

export const RISKS = {
  read: { label: "Reads", tone: "is-info", detail: "Reads information" },
  write: { label: "Changes records", tone: "is-warn", detail: "Changes records" },
  send: { label: "Sends", tone: "is-ai", detail: "Sends to people or outside systems" },
  money: { label: "Commits money", tone: "is-bad", detail: "Commits money" },
};

export const STATUSES = {
  done: { label: "Done", tone: "is-ok" },
  invalid: { label: "Check the inputs", tone: "is-warn" },
  forbidden: { label: "Not allowed", tone: "is-bad" },
  blocked: { label: "Blocked for the agent", tone: "is-bad" },
  needs_approval: { label: "Needs a person's approval", tone: "is-warn" },
  unavailable: { label: "Unavailable", tone: "is-muted" },
  failed: { label: "Failed", tone: "is-bad" },
};

export const VIAS = {
  console: "Integration Hub (Try it)",
  designer: "A designed process",
  agent: "An AI agent",
  orchestrator: "AI Orchestrator",
  assistant: "Ask assistant",
  mcp: "Microsoft 365 Copilot",
  api: "The API",
};

export const EDITIONS = { telecom: "Telecommunications", hospitality: "Hospitality", banking: "Banking", retail: "Retail", healthcare: "Healthcare" };

/** A time of day as the console shows it (Doha). */
export const clockOf = (iso) => (iso ? new Date(iso).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", second: "2-digit", timeZone: "Asia/Qatar" }) : "");

/** "just now", "4 min ago", "3 h ago", or the date. */
export function sinceOf(iso) {
  if (!iso) return "";
  const minutes = Math.round((Date.now() - Date.parse(iso)) / 60_000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  return hours < 24 ? `${hours} h ago` : new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "Asia/Qatar" });
}

/** An input's starting value in the “Try it” form. */
export function startOf(spec) {
  const d = spec.default;
  if (spec.type === "boolean") return d === true;
  if (d === undefined || d === null) return "";
  if (spec.type === "list") return Array.isArray(d) ? d.join("\n") : String(d);
  if (spec.type === "json") return typeof d === "string" ? d : JSON.stringify(d, null, 2);
  return String(d);
}

/** The form's values as the run's input: empty ones left out (the action's defaults apply), the rest as typed. */
export function inputOf(specs, values) {
  const input = {};
  for (const spec of specs) {
    const v = values[spec.key];
    if (spec.type === "boolean") input[spec.key] = v === true;
    else if (spec.type === "list") {
      const items = String(v ?? "")
        .split(/\r?\n/)
        .map((x) => x.trim())
        .filter(Boolean);
      if (items.length) input[spec.key] = items;
    } else if (String(v ?? "").trim() !== "") input[spec.key] = v;
  }
  return input;
}
