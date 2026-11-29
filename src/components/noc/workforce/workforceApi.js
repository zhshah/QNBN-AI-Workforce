// The AI workforce's API (server/noc/workforce-routes.js): the day's roll-up, the missions about a piece of work, the
// playbooks it can be handed and the hand-over itself. An approval decided inline goes to its mission (the mission's
// own Approve and Reject), or to the agent's request when the mission waits on more than one.
import { api } from "../../../api.js";
import { nocApi } from "../nocApi.js";

/** A list that also answers as `{ missions }` or `{ playbooks }`, whichever way a screen reads it. */
const listOf = (items, key) => {
  const list = Array.isArray(items) ? [...items] : [];
  Object.defineProperty(list, key, { value: list, enumerable: false });
  return list;
};

/** The AI workforce today (Doha day): { at, totals, value, byAgent, byService, cast, notable }; `area`, `service`, `agent` narrow it. */
export const today = (params = {}) => nocApi.get("workforce/today", params);

/** The missions about a piece of work, newest first (MissionCards). kind "mission" with a mission id returns that one. */
export const missions = (kind, id, params = {}) => nocApi.get("workforce/missions", { kind, id, ...params }).then((r) => listOf(r.missions, "missions"));

/** The key a piece of work goes by in a batch's answer: "capacity:WB-MS-01". */
export const contextKey = (kind, id = "") => `${String(kind ?? "").trim()}:${String(id ?? "").trim()}`;
/** The key of a context given as { kind, id } or "kind:id" (the id keeps any later colon). */
export const contextKeyOf = (c) => {
  if (c && typeof c === "object") return contextKey(c.kind, c.id);
  const text = String(c ?? "");
  const at = text.indexOf(":");
  return at < 0 ? contextKey(text, "") : contextKey(text.slice(0, at), text.slice(at + 1));
};
// A comma or percent sign inside a kind or an id travels escaped, so the list splits on the commas between them.
const escapePart = (s) => s.replace(/%/g, "%25").replace(/,/g, "%2C");
const BATCH = 50;

/**
 * The missions about many pieces of work at once, in one request per 50: contexts are { kind, id } or "kind:id".
 * Resolves to { byContext: { "kind:id": [MissionCard] } }, with an entry (maybe empty) for every context asked.
 */
export async function missionsBatch(contexts, params = {}) {
  const keys = [...new Set((contexts ?? []).map(contextKeyOf).filter((k) => !k.startsWith(":")))];
  const byContext = {};
  for (let i = 0; i < keys.length; i += BATCH) {
    const chunk = keys.slice(i, i + BATCH).map((k) => {
      const at = k.indexOf(":");
      return `${escapePart(k.slice(0, at))}:${escapePart(k.slice(at + 1))}`;
    });
    const r = await nocApi.get("workforce/missions", { contexts: chunk.join(","), ...params });
    Object.assign(byContext, r.byContext ?? {});
  }
  return { byContext };
}

/** The playbooks the workforce can be handed: [{ id, label, describe, service, area, agents, cast }]. */
export const playbooks = (params = {}) => nocApi.get("workforce/playbooks", params).then((r) => listOf(r.playbooks, "playbooks"));

/** Hands work to the AI workforce: starts the playbook as a mission. Resolves to { missionId, title, context }. */
export const start = (playbook, args = {}) => nocApi.post("workforce/start", { playbook, args });

/**
 * Decides what a mission waits for: action "approve" or "reject" (a person's task: done, or can't do it). A waiting
 * entry with via "request" is decided on its own request (requestId).
 */
export function decide(missionId, action, comment = "", { requestId = null, via = "mission" } = {}) {
  if (via === "request" && requestId) return api.decideAgentRequest(requestId, action === "approve", comment || null);
  return api.workflowAction(missionId, action, comment || undefined);
}

export const workforceApi = { today, missions, missionsBatch, contextKey, contextKeyOf, playbooks, start, decide };
export default workforceApi;
