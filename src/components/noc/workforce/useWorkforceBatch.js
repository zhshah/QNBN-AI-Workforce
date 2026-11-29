// The missions the AI workforce runs about many pieces of work at once (a screen with a card for each), in one request
// per 50: loaded once, then again when one of them moves on or work is handed over; a slow poll covers a missed event.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { contextKey, contextKeyOf, missionsBatch } from "./workforceApi.js";
import { FINAL, useWorkforceLive } from "./workforceKit.jsx";

const WIDE = new Set(["agent", "service", "area"]);

/**
 * useWorkforceBatch(contexts, { limit }) → { byContext, loading, error, reload, missionsOf(kind, id) }. `contexts` are
 * [{ kind, id }] or ["kind:id"]; a new array with the same contexts does not load again. `byContext` is keyed
 * "kind:id" (contextKey), each a list of MissionCards, newest first.
 */
export function useWorkforceBatch(contexts, { limit = 6 } = {}) {
  const sig = [...new Set((contexts ?? []).map(contextKeyOf).filter((k) => !k.startsWith(":")))].join("\n");
  const wanted = useMemo(
    () =>
      sig
        ? sig.split("\n").map((k) => {
            const at = k.indexOf(":");
            return { kind: k.slice(0, at), id: k.slice(at + 1) };
          })
        : [],
    [sig],
  );
  const [state, setState] = useState({ byContext: {}, loading: Boolean(sig), error: null });
  const seq = useRef(0);
  const ids = useRef(new Set());

  const reload = useCallback(async () => {
    if (!wanted.length) {
      setState({ byContext: {}, loading: false, error: null });
      return {};
    }
    const mine = ++seq.current;
    try {
      const { byContext } = await missionsBatch(wanted, { limit });
      if (mine !== seq.current) return byContext;
      ids.current = new Set(Object.values(byContext).flatMap((list) => list.map((m) => m.id)));
      setState({ byContext, loading: false, error: null });
      return byContext;
    } catch (error) {
      if (mine === seq.current) setState((s) => ({ ...s, loading: false, error: error.message }));
      return null;
    }
  }, [wanted, limit]);

  useEffect(() => {
    setState((s) => ({ ...s, loading: Boolean(wanted.length), error: null }));
    reload();
  }, [reload, wanted]);

  // A change to one of the missions shown, or to a mission about one of the pieces of work.
  const concerns = useCallback(
    (w) => {
      if (!w || ids.current.has(w.id)) return true;
      const c = w.data?.context;
      return wanted.some((x) => (x.kind === "mission" ? x.id === w.id : WIDE.has(x.kind) || Boolean(c && c.kind === x.kind && (!x.id || String(c.id) === x.id))));
    },
    [wanted],
  );
  useWorkforceLive(reload, concerns);

  const live = Object.values(state.byContext).some((list) => list.some((m) => !FINAL.has(m.status)));
  useEffect(() => {
    if (!live) return undefined;
    const t = setInterval(reload, 20_000);
    return () => clearInterval(t);
  }, [live, reload]);

  const missionsOf = useCallback((kind, id = "") => state.byContext[contextKey(kind, id)] ?? [], [state.byContext]);
  return { byContext: state.byContext, loading: state.loading, error: state.error, reload, missionsOf };
}

export default useWorkforceBatch;
