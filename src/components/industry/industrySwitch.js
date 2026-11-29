import { useSyncExternalStore } from "react";
import { applyIndustryStream } from "../../api.js";
import { brandingStore } from "../../branding.jsx";

/**
 * The industry switch every console can start (Industry studio, Admin → Industry, the industry picker): it asks first
 * (the edition's name, typed in full: step two after a Global Administrator allowed changes in Admin › Industry), then
 * streams the server's progress into a checklist, ticking one part at a time, and shows what changed. One at a time.
 */
// In the order the server finishes them, so the checklist ticks from the top.
export const SWITCH_STEPS = ["practice", "workflows", "knowledge", "agents", "branding", "terminology", "menus", "prompts"];
// The checklist ticks at a reading pace even when the server is done with several parts at once.
const TICK_MS = 340;
const SUMMARY_AFTER_MS = 700;

let state = { phase: "idle", target: null, from: null, steps: {}, summary: null, error: null };
const listeners = new Set();
const set = (patch) => {
  state = { ...state, ...patch };
  for (const listener of listeners) listener();
};
let queue = [];
let timer = null;
let result = null;
// Whoever started the switch learns how it ended: done, failed or cancelled at the confirmation.
let settle = null;
const finish = (outcome) => {
  const done = settle;
  settle = null;
  done?.(outcome);
};

function drain() {
  timer = null;
  const next = queue.shift();
  if (next) {
    set({ steps: { ...state.steps, [next.step]: { status: "done", detail: next.detail } } });
    timer = setTimeout(drain, TICK_MS);
    return;
  }
  if (result) {
    timer = setTimeout(() => {
      set({ phase: "done", summary: result });
      finish("done");
    }, SUMMARY_AFTER_MS);
  }
}

const tick = () => {
  if (!timer) drain();
};

export const industrySwitch = {
  get: () => state,
  subscribe(listener) {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
  /**
   * Asks to switch to `target` ({ id, name, organisation, icon }): the overlay asks for the edition's name first. Resolves
   * with "done", "error" or "cancelled" once the switch has ended.
   */
  start(target) {
    if (state.phase === "running") return Promise.resolve("busy");
    const edition = brandingStore.get()?.edition;
    finish("cancelled");
    set({ phase: "confirm", target, from: edition ? { id: edition.id, name: edition.name, icon: edition.icon } : null, steps: {}, summary: null, error: null });
    return new Promise((resolve) => {
      settle = resolve;
    });
  },
  /** The person typed the edition's name: the switch runs (the server checks the name and that changes are allowed). */
  async confirm(typed) {
    if (state.phase !== "confirm") return;
    const { target } = state;
    clearTimeout(timer);
    timer = null;
    queue = [];
    result = null;
    set({ phase: "running", steps: {}, summary: null, error: null });
    try {
      const done = await applyIndustryStream(target.id, {
        confirm: typed,
        onEvent: (event) => {
          if (event.type !== "step") return;
          queue.push(event);
          tick();
        },
      });
      result = done.summary;
      tick();
    } catch (error) {
      clearTimeout(timer);
      timer = null;
      queue = [];
      set({ phase: "error", error: error.message });
      finish("error");
    }
  },
  close() {
    if (state.phase === "running") return;
    if (state.phase === "confirm") finish("cancelled");
    set({ phase: "idle", target: null, summary: null, error: null, steps: {} });
  },
};

export const useIndustrySwitch = () => useSyncExternalStore(industrySwitch.subscribe, industrySwitch.get);
