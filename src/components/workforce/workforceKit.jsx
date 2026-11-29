// Shared pieces of the AI workforce pages: the live loader, RACI letters, plain-language durations and small lists.
import { useCallback, useEffect, useRef, useState } from "react";

// Live data reloads at most this often while missions, conversations or access change.
const RELOAD_MS = 2500;

/**
 * Loads `load()` at once (and again at once when `key` changes, e.g. another agent), and again whenever `trigger`
 * changes, throttled: the last good answer stays while a later read fails, and only one read runs at a time.
 */
export function useLiveData(load, trigger, key = "") {
  const [state, setState] = useState({ data: null, error: null });
  const loadRef = useRef(load);
  loadRef.current = load;
  const busy = useRef(false);
  const again = useRef(false);
  const timer = useRef(null);
  const alive = useRef(true);
  const refresh = useCallback(async () => {
    if (busy.current) {
      again.current = true;
      return;
    }
    busy.current = true;
    try {
      const data = await loadRef.current();
      if (alive.current) setState({ data, error: null });
    } catch (error) {
      if (alive.current) setState((s) => ({ ...s, error: error.message }));
    } finally {
      busy.current = false;
      if (again.current && alive.current) {
        again.current = false;
        refresh();
      }
    }
  }, []);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      clearTimeout(timer.current);
      timer.current = null;
    };
  }, []);
  useEffect(() => {
    refresh();
  }, [key, refresh]);
  const seen = useRef(trigger);
  useEffect(() => {
    if (seen.current === trigger) return;
    seen.current = trigger;
    if (timer.current) return;
    timer.current = setTimeout(() => {
      timer.current = null;
      refresh();
    }, RELOAD_MS);
  }, [trigger, refresh]);
  return { ...state, refresh };
}

export const RACI_TEXT = { R: "Responsible: does the work", A: "Accountable: approves or owns the outcome", C: "Consulted: asked for an answer at a defined step", I: "Informed: told what happened" };

/** A RACI letter as a small badge. */
export function RACI({ letter }) {
  return (
    <abbr className={`wk-raci-letter is-${letter}`} title={RACI_TEXT[letter]}>
      {letter}
    </abbr>
  );
}

/** "49 s", "2 min", "1 h 5 min". */
export function durationText(sec) {
  if (sec == null) return "";
  if (sec < 60) return `${Math.round(sec)} s`;
  const min = Math.round(sec / 60);
  return min < 60 ? `${min} min` : `${Math.floor(min / 60)} h${min % 60 ? ` ${min % 60} min` : ""}`;
}

/** "4 h 10 min", "25 min". */
export function minutesText(minutes) {
  const m = Math.round(minutes ?? 0);
  if (m < 60) return `${m} min`;
  return `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ""}`;
}

/** Rows of [label, count]: the counts that are zero stay, faded, so the five sources always read the same way. */
export function SourceList({ rows }) {
  return (
    <span className="wk-sources">
      {rows.map(([label, count]) => (
        <span key={label} className={count ? undefined : "is-zero"}>
          <b>{count.toLocaleString("en-US")}</b> {label}
        </span>
      ))}
    </span>
  );
}

/** "Around the clock" or "08:00–20:00 hotel time". */
export const hoursText = (hours) => (hours ? `${hours.from}–${hours.to} hotel time` : "Around the clock");
