import { apiRequest } from "../../api.js";

/** AI agent jobs (server/routes/agent-work.js): give an agent a goal, follow it, and the tools it works with. */
const base = (key) => `/api/agents/${encodeURIComponent(key)}`;

export const agentWorkApi = {
  tools: (key) => apiRequest(`${base(key)}/tools`),
  jobs: (key) => apiRequest(`${base(key)}/jobs`),
  job: (key, jobId) => apiRequest(`${base(key)}/jobs/${encodeURIComponent(jobId)}`),
  give: (key, body) => apiRequest(`${base(key)}/jobs`, { method: "POST", body: JSON.stringify(body) }),
  skills: () => apiRequest("/api/skills"),
};

/** How each risk reads on a tool's badge. */
export const RISK = { read: "Reads", write: "Changes records", send: "Sends", money: "Commits money" };
