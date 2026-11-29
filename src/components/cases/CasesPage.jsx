import { useCallback, useEffect, useRef, useState } from "react";
import { ChartNoAxesCombined, Handshake, Plus, SquareKanban } from "lucide-react";
import { useAccess, visibleTabs } from "../access/accessStore.js";
import { useBranding } from "../../branding.jsx";
import { casesApi, loadTimeZone } from "./casesApi.js";
import { SETTLED, Toaster, useLiveReload } from "./casesKit.jsx";
import Board from "./Board.jsx";
import CaseRoom from "./CaseRoom.jsx";
import NewCase from "./NewCase.jsx";
import PartiesView from "./PartiesView.jsx";
import Performance from "./Performance.jsx";
import "./cases.css";

export const CASES_TABS = [
  { id: "board", label: "Board", icon: SquareKanban },
  { id: "parties", label: "Parties & commitments", icon: Handshake },
  { id: "performance", label: "Performance", icon: ChartNoAxesCombined },
];

/** The cases (all, or the person's own), reloaded live; the last good answer stays on screen while a reload fails. */
function useCasesList(mine) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(true);
  const seq = useRef(0);
  const load = useCallback(async () => {
    const n = ++seq.current;
    setLoading(true);
    try {
      const result = await casesApi.list({ owner: mine ? "me" : null, limit: 500 });
      if (n !== seq.current) return;
      setData({ cases: [], counts: {}, waitingOn: [], ...result });
      setError(null);
    } catch (e) {
      if (n === seq.current) setError(e);
    } finally {
      if (n === seq.current) setLoading(false);
    }
  }, [mine]);
  useEffect(() => {
    load();
  }, [load]);
  useLiveReload(load);
  return { data, error, loading, reload: load };
}

/**
 * Cases: every end-to-end job the AI workforce runs with customers, partners, suppliers and the organisation's people.
 * `section` is a tab ("board", "parties", "performance") or "case:<id>", one case open.
 */
export default function CasesPage({ section = "board", onSection, team, onNavigate, onOpenWorkflow }) {
  const [page, ...rest] = String(section || "board").split(":");
  const caseId = page === "case" && rest.length ? rest.join(":") : null;
  const tabs = visibleTabs("cases", CASES_TABS);
  const tab = tabs.some((t) => t.id === page) ? page : (tabs[0]?.id ?? "board");
  const lastTab = useRef(tab);
  if (!caseId) lastTab.current = tab;
  const { me } = useAccess();
  const identity = me?.identity ?? null;
  const organisation = useBranding()?.identity?.organizationName ?? null;
  const [mine, setMine] = useState(false);
  const list = useCasesList(mine);
  const [creating, setCreating] = useState(false);
  const [, setZone] = useState(null);
  useEffect(() => {
    loadTimeZone().then(setZone);
  }, []);
  const openCase = useCallback((id) => onSection?.(`case:${id}`), [onSection]);
  const owed = (list.data?.cases ?? []).filter((c) => !SETTLED.has(c.status)).reduce((n, c) => n + (c.commitments ?? []).filter((x) => x.status === "overdue").length, 0);
  const ctx = { team, me: identity, organisation, onNavigate, onOpenWorkflow };

  if (caseId) {
    return (
      <div className="cas is-room" data-raw="">
        <CaseRoom key={caseId} id={caseId} {...ctx} backLabel={tabs.find((t) => t.id === lastTab.current)?.label ?? "Cases"} onBack={() => onSection?.(lastTab.current)} onChanged={list.reload} />
        <Toaster />
      </div>
    );
  }
  return (
    <div className={`cas is-${tab}`} data-raw="">
      <header className="cas-top">
        <nav className="cas-tabs" role="tablist" aria-label="Cases">
          {tabs.map(({ id, label, icon: Icon }) => (
            <button key={id} type="button" role="tab" id={`cas-tab-${id}`} aria-selected={tab === id} aria-controls="cas-panel" onClick={() => onSection?.(id)}>
              <Icon size={15} aria-hidden="true" />
              {label}
              {id === "parties" && owed > 0 && (
                <em className="cas-tab-count" title={`${owed} overdue`}>
                  {owed}
                </em>
              )}
            </button>
          ))}
        </nav>
        <button type="button" className="btn-primary cas-new" data-perm="missions.start" onClick={() => setCreating(true)}>
          <Plus size={15} aria-hidden="true" /> New case
        </button>
      </header>
      <section id="cas-panel" className="cas-panel" role="tabpanel" aria-labelledby={`cas-tab-${tab}`}>
        {tab === "board" && <Board list={list} mine={mine} onMine={setMine} {...ctx} onOpen={openCase} onNew={() => setCreating(true)} />}
        {tab === "parties" && <PartiesView list={list} {...ctx} onOpen={openCase} />}
        {tab === "performance" && <Performance {...ctx} />}
      </section>
      {creating && (
        <NewCase
          {...ctx}
          cases={list.data?.cases ?? []}
          onClose={() => setCreating(false)}
          onCreated={(created) => {
            setCreating(false);
            list.reload();
            openCase(created.id);
          }}
        />
      )}
      <Toaster />
    </div>
  );
}
