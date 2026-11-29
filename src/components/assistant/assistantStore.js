import { useEffect, useState, useSyncExternalStore } from "react";
import { api, assistantChat } from "../../api.js";

/**
 * Ask {brand}: the conversation, shared by the side panel, the top bar's button and Hotel today's section. It is kept for
 * the browser tab (sessionStorage, the last 12 questions); one question runs at a time and Stop cancels it. The last few
 * answers go back with each question, so a follow-up ("and the week before?") keeps its context.
 */
const KEY = "assistant.v1";
const MAX_TURNS = 12;
const CONTEXT_TURNS = 5;
const MAX_QUESTION = 500;

function load() {
  try {
    const saved = JSON.parse(sessionStorage.getItem(KEY) ?? "null");
    if (!Array.isArray(saved?.turns)) return [];
    // A question still running when the page went away has no answer.
    return saved.turns.slice(-MAX_TURNS).map((t) => (t.status === "running" ? { ...t, status: "stopped", phase: null } : t));
  } catch {
    return [];
  }
}

let state = { open: false, turns: load(), focus: 0 };
let controller = null;
const listeners = new Set();

/** Saves the conversation; when the tab's storage is full, the oldest questions are left out. */
function save() {
  for (let keep = state.turns.length; keep >= 0; keep--) {
    try {
      sessionStorage.setItem(KEY, JSON.stringify({ turns: state.turns.slice(state.turns.length - keep) }));
      return;
    } catch {
      // too big: try with one question fewer
    }
  }
}

function set(change, persist = false) {
  state = { ...state, ...change };
  if (persist) save();
  for (const listener of listeners) listener();
}

function patch(id, change, persist = false) {
  set({ turns: state.turns.map((t) => (t.id === id ? { ...t, ...(typeof change === "function" ? change(t) : change) } : t)) }, persist);
}

const upsert = (steps, step) => (steps.some((s) => s.index === step.index) ? steps.map((s) => (s.index === step.index ? step : s)) : [...steps, step]);

/** What the assistant said before, as context for the next question (its markers are removed by the server). */
const historyOf = (turns) =>
  turns
    .filter((t) => t.status === "done" && t.result)
    .slice(-CONTEXT_TURNS)
    .flatMap((t) => [
      { role: "user", content: t.question },
      { role: "assistant", content: t.result.answer, sources: t.result.citations.filter((c) => c.cited).slice(0, 6).map((c) => `${c.source} — ${c.title}`) },
    ]);

export const assistant = {
  get: () => state,
  subscribe(listener) {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
  /** Opens the panel (its question box takes the focus), and asks `question` when one is given. */
  open(question) {
    set({ open: true, focus: state.focus + 1 });
    if (question) assistant.ask(question);
  },
  close() {
    if (state.open) set({ open: false });
  },
  toggle() {
    if (state.open) assistant.close();
    else assistant.open();
  },
  get running() {
    return state.turns.some((t) => t.status === "running");
  },
  async ask(text) {
    const question = String(text ?? "")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, MAX_QUESTION);
    if (question.length < 2 || assistant.running) return;
    const history = historyOf(state.turns);
    const id = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
    const turn = { id, question, status: "running", phase: "planning", steps: [], result: null, error: null, startedAt: new Date().toISOString() };
    set({ open: true, turns: [...state.turns, turn].slice(-MAX_TURNS) });
    const mine = new AbortController();
    controller = mine;
    try {
      const result = await assistantChat(
        { question, history },
        {
          signal: mine.signal,
          onEvent: (event) => {
            if (event.type === "phase") patch(id, { phase: event.phase });
            else if (event.type === "step") patch(id, (t) => ({ steps: upsert(t.steps, event.step) }));
          },
        },
      );
      patch(id, { status: "done", phase: null, result, steps: result.steps }, true);
    } catch (error) {
      const stopped = mine.signal.aborted;
      patch(id, { status: stopped ? "stopped" : "error", phase: null, error: stopped ? null : error.message }, true);
    } finally {
      if (controller === mine) controller = null;
    }
  },
  stop() {
    controller?.abort();
  },
  /** A new conversation: the current one is forgotten (and a running question stopped). */
  clear() {
    controller?.abort();
    set({ turns: [] }, true);
  },
};

export const useAssistant = () => useSyncExternalStore(assistant.subscribe, assistant.get);

// Which sources are connected here: read once a minute at most, shared by every component that shows them.
let status = { at: 0, value: null, work: null };
export function useAssistantStatus() {
  const [value, setValue] = useState(status.value);
  useEffect(() => {
    let live = true;
    if (!status.work || Date.now() - status.at > 60_000) {
      const entry = { at: Date.now(), value: status.value, work: null };
      entry.work = api.assistant().then(
        (v) => (entry.value = v),
        () => entry.value,
      );
      status = entry;
    }
    status.work.then((v) => live && v && setValue(v));
    return () => {
      live = false;
    };
  }, []);
  return value;
}
