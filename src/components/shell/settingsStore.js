import { useSyncExternalStore } from "react";
import { api, liveBus } from "../../api.js";

/**
 * What administrators customized (server/settings.js, Admin): every group this person may read, with its fields,
 * defaults and values. Read once, then again whenever one changes ("settings.updated"), the server restarts or the
 * console reconnects ("resync").
 */
let state = { groups: null, list: [] };
const listeners = new Set();
let started = false;

function set(list) {
  state = { list, groups: Object.fromEntries(list.map((g) => [g.id, g])) };
  for (const listener of listeners) listener();
}

function refresh() {
  return api.settings().then((view) => set(view.groups ?? []), () => {});
}

function start() {
  if (started) return;
  started = true;
  refresh();
  liveBus.addEventListener("settings.updated", refresh);
  liveBus.addEventListener("resync", refresh);
}

export const settingsStore = {
  get: () => state,
  subscribe(listener) {
    start();
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
  refresh,
  /** After a save: the group as the server returned it, at once (whether it applies to this edition stays as it was). */
  put(group) {
    set(state.list.some((g) => g.id === group.id) ? state.list.map((g) => (g.id === group.id ? { ...g, ...group, applies: g.applies } : g)) : [...state.list, group]);
  },
};

export const useSettingsState = () => useSyncExternalStore(settingsStore.subscribe, settingsStore.get);

/** A group's values (null until read, or when this person may not read it): `const display = useSetting("display.network")`. */
export function useSetting(id) {
  return useSettingsState().groups?.[id]?.values ?? null;
}
