import { useCallback, useEffect, useRef, useState } from "react";
import { useSetting } from "../shell/settingsStore.js";
import { remembered } from "./defaults.js";

/**
 * A display's settings as an administrator set them (Admin › Displays) over its defaults (./defaults.js), which stand in
 * until the console has read them. The same object while nothing in it changes, so effects can follow its values.
 */
export function useDisplay(id, defaults) {
  const values = useSetting(id);
  const key = values ? JSON.stringify(values) : "";
  const cache = useRef(null);
  if (cache.current?.key !== key || cache.current.defaults !== defaults) cache.current = { key, defaults, value: values ? { ...defaults, ...values } : defaults };
  return cache.current.value;
}

/** Runs `apply` whenever `start` (anything JSON) changes while the display is open: an administrator moved it, or it was read. */
export function useOnStart(start, apply) {
  const key = JSON.stringify(start);
  const seen = useRef(key);
  useEffect(() => {
    if (seen.current === key) return;
    seen.current = key;
    apply();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
}

/**
 * A choice each person makes on a display (its map style, its layers, its rendering), remembered in this browser under
 * `key` as before, from the start an administrator set (`code`: the code's own start). When the administrator moves the
 * start, everyone begins from it again; with `remember` off everyone stays on it. `read` and `write` turn the stored text
 * into the value and back; `valid` says whether a value is still offered.
 */
export function useRemembered(key, { start, code, valid = () => true, read = (raw) => raw, write = String, remember = true }) {
  const options = useRef(null);
  options.current = { start, code, valid, read, write, remember };
  const recall = () => {
    const o = options.current;
    if (!o.remember) return o.start;
    try {
      return remembered({ stored: localStorage.getItem(key), from: localStorage.getItem(`${key}.from`), start: o.start, code: o.code, read: o.read, valid: o.valid });
    } catch {
      return o.start;
    }
  };
  const [value, setValue] = useState(recall);
  useOnStart([start, remember], () => setValue(recall()));
  const set = useCallback(
    (next) =>
      setValue((current) => {
        const value = typeof next === "function" ? next(current) : next;
        const o = options.current;
        if (o.remember) {
          try {
            localStorage.setItem(key, o.write(value));
            localStorage.setItem(`${key}.from`, JSON.stringify(o.start));
          } catch {
            // private browsing: the choice lasts for this visit
          }
        }
        return value;
      }),
    [key],
  );
  return [valid(value) ? value : start, set];
}
