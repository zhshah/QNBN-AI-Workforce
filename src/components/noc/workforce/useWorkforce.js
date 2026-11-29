// The missions the AI workforce runs about a piece of work, live: loaded once, then again when a mission moves on
// (workflow.updated) or work is handed over (noc.workforce.updated); a slow poll covers a missed event while one runs.
import { useCallback, useEffect, useRef, useState } from "react";
import { missions as loadMissions, start as startPlaybook } from "./workforceApi.js";
import { FINAL, useWorkforceLive } from "./workforceKit.jsx";

/**
 * useWorkforce({ kind, id, limit }) → { missions, loading, error, start(playbookId, args), reload }. `kind` "mission"
 * with a mission id follows that one mission.
 */
export function useWorkforce({ kind = null, id = null, limit = 6 } = {}) {
  const [state, setState] = useState({ missions: [], loading: true, error: null });
  const seq = useRef(0);
  const ids = useRef(new Set());
  const ready = Boolean(kind);
  const reload = useCallback(async () => {
    if (!ready) {
      setState({ missions: [], loading: false, error: null });
      return [];
    }
    const mine = ++seq.current;
    try {
      const list = await loadMissions(kind, id ?? "", { limit });
      if (mine !== seq.current) return list;
      ids.current = new Set(list.map((m) => m.id));
      setState({ missions: list, loading: false, error: null });
      return list;
    } catch (error) {
      if (mine === seq.current) setState((s) => ({ ...s, loading: false, error: error.message }));
      return null;
    }
  }, [ready, kind, id, limit]);

  useEffect(() => {
    setState((s) => ({ ...s, loading: true, error: null }));
    reload();
  }, [reload]);

  // A change to one of these missions, or to a mission about the same work.
  const concerns = useCallback(
    (w) => {
      if (!w) return true;
      if (ids.current.has(w.id)) return true;
      if (kind === "mission") return w.id === id;
      const c = w.data?.context;
      return Boolean(c && c.kind === kind && (!id || String(c.id) === String(id)));
    },
    [kind, id],
  );
  useWorkforceLive(reload, concerns);

  const live = state.missions.some((m) => !FINAL.has(m.status));
  useEffect(() => {
    if (!live) return undefined;
    const t = setInterval(reload, 20_000);
    return () => clearInterval(t);
  }, [live, reload]);

  const start = useCallback(
    async (playbook, args = {}) => {
      const out = await startPlaybook(playbook, args);
      await reload();
      return out;
    },
    [reload],
  );
  return { missions: state.missions, loading: state.loading, error: state.error, start, reload };
}

export default useWorkforce;
