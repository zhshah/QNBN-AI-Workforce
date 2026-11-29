import { useSyncExternalStore } from "react";
import { api, liveBus } from "../../api.js";

/**
 * Settings every console follows, as an administrator set them: the home page's dashboards (their names and who sees
 * each, Admin › Dashboards) and the platform's switches (the demo tools, Admin › Platform). Read once, then kept current
 * by the server's pushes ("dashboards.updated", "platform.updated").
 */
let state = { dashboards: null, platform: null };
const listeners = new Set();
let started = false;

function set(patch) {
  state = { ...state, ...patch };
  for (const listener of listeners) listener();
}

function refresh() {
  api.dashboards().then((dashboards) => set({ dashboards }), () => {});
  api.platform().then((platform) => set({ platform }), () => {});
}

function start() {
  if (started) return;
  started = true;
  refresh();
  liveBus.addEventListener("dashboards.updated", (e) => (e.detail?.dashboards ? set({ dashboards: e.detail.dashboards }) : refresh()));
  liveBus.addEventListener("platform.updated", (e) => (e.detail?.platform ? set({ platform: e.detail.platform }) : refresh()));
  // A server restart (new settings applied) or a reconnect: read them again.
  liveBus.addEventListener("resync", refresh);
}

export const consoleSettings = {
  get: () => state,
  subscribe(listener) {
    start();
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
  refresh,
  set,
};

export const useConsoleSettings = () => useSyncExternalStore(consoleSettings.subscribe, consoleSettings.get);

/** Whether the demo tools are on (Admin › Platform): on until the server says otherwise. */
export const demoToolsOn = (s = state) => s.platform?.demoTools !== false;

/** Whether this deployment may change its industry at all (Admin › Industry): off until the server says it may. */
export const industryChangesOn = (s = state) => s.platform?.industryChanges === true;

/** A dashboard tab as an administrator set it (its name, the line under it and the permission that opens it), or null. */
export const dashboardTab = (id, s = state) => s.dashboards?.pages?.flatMap((p) => p.tabs).find((t) => t.id === id) ?? null;
