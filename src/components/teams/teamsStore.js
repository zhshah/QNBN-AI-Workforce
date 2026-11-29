import { useSyncExternalStore } from "react";
import { api } from "../../api.js";

// What the Microsoft Teams integration knows (GET /api/teams): the bot, who has the app, settings, approvals sent to
// Teams and the activity log. One copy for the whole page; the server's "teams.updated" event reloads it.
let state = { view: null, error: null };
const listeners = new Set();
let inflight = null;
let again = false;
let stale = false;

function set(patch) {
  state = { ...state, ...patch };
  for (const listener of listeners) listener();
}

export const teamsStore = {
  get: () => state,
  subscribe(listener) {
    listeners.add(listener);
    if ((!state.view || stale) && !inflight) teamsStore.refresh();
    return () => listeners.delete(listener);
  },
  /**
   * Reloads the view (a reload asked for while one runs follows it, so the last change is never missed). With nothing on
   * screen that shows Teams, it only notes that the view is out of date: the next page or badge that needs it reloads it.
   */
  refresh() {
    if (!listeners.size) {
      stale = true;
      return Promise.resolve();
    }
    if (inflight) {
      again = true;
      return inflight;
    }
    stale = false;
    inflight = api
      .teams()
      .then(
        (view) => set({ view, error: null }),
        (error) => set({ error: error.message }),
      )
      .finally(() => {
        inflight = null;
        if (again) {
          again = false;
          teamsStore.refresh();
        }
      });
    return inflight;
  },
};

export const useTeams = () => useSyncExternalStore(teamsStore.subscribe, teamsStore.get);

/** Teams' record of one approval: "mission:WF-…", "request:AR-…" or "decision:AD-…". */
export const teamsApproval = (view, key) => view?.approvals?.find((a) => a.key === key) ?? null;

/** The latest approval Teams handled for a mission (its purchase order, or an agent's request on it). */
export const missionApproval = (view, missionId) => view?.approvals?.find((a) => a.missionId === missionId) ?? null;
