import { useCallback, useEffect, useRef, useState } from "react";
import { Activity, ChevronDown, Clock, Download, FunnelX, Gauge, Inbox, LoaderCircle, RefreshCw, Search, SlidersHorizontal, UserRound } from "lucide-react";
import { ENTRY_RANGES, SEVERITY_FILTERS, auditApi, clockOf, isoToZoned, plural, relativeDay, stampOf, useAuditLive, zoneName } from "./auditApi.js";
import { EMPTY_FILTERS, TEXT_FILTERS, advancedCount, chipsOf, drillFilters, exactOf, filtersActive, normalizeFilters, paramsOf, quickFilters, sameFilters, severityOnly, withoutChip, withoutExact } from "./auditSearch.js";
import { ActorMark, CategoryChip, Head, Notice, OUTCOMES, OUTCOME_ORDER, OutcomeBadge, Segmented, SeverityMark, actorKindLabel, categoryIcon } from "./auditKit.jsx";
import AuditDrawer from "./AuditDrawer.jsx";
import AuditSaved from "./AuditSaved.jsx";
import AuditSummary from "./AuditSummary.jsx";
import { AdvancedFilters, FiltersInUse, QuickSearches } from "./AuditSearchBar.jsx";

const PAGE = 100;
const LIVE_KEY = "audit.live";
// Whether the Advanced filters panel is open: kept for the browser tab's session.
const ADVANCED_KEY = "aud.advanced";
const HOUR = 3_600_000;
const TEXT_KEYS = Object.keys(TEXT_FILTERS);
const MODES = [
  { value: "entries", label: "Entries" },
  { value: "summary", label: "Summary" },
];

const textOf = (f) => Object.fromEntries(TEXT_KEYS.map((k) => [k, f[k] ?? ""]));
const sameText = (a, b) => TEXT_KEYS.every((k) => (a[k] ?? "") === (b[k] ?? ""));

/** Under a name: the account, else what they are (an AI agent, the system…), else where the request came from. */
function whoLine(e) {
  const kind = actorKindLabel(e.actor?.kind);
  return e.actor?.upn || (kind !== e.actor?.name ? kind : (e.request?.ip ?? ""));
}

function liveStored() {
  try {
    return localStorage.getItem(LIVE_KEY) === "1";
  } catch {
    return false;
  }
}

function advancedStored() {
  try {
    return sessionStorage.getItem(ADVANCED_KEY) === "1";
  } catch {
    return false;
  }
}

/** Rows standing in while the first page is read. */
function SkeletonRows({ columns }) {
  return Array.from({ length: 7 }, (_, i) => (
    <tr key={i} className="aud-skel-row" aria-hidden="true">
      {Array.from({ length: columns }, (__, j) => (
        <td key={j}>
          <span className="aud-skel" />
        </td>
      ))}
    </tr>
  ));
}

/**
 * One kind of log (a category) or all of them, newest first: filters (time, outcome, severity, who, text, and the
 * Advanced filters: the type of actor, the module, the action, the target, the address and the reference), quick
 * searches and saved searches, the CSV export of what matches, Live (new entries come in as they are recorded), an
 * entry's every detail in a drawer, and the Summary: what matches in groups, each opening its entries.
 */
export default function AuditLog({ section, meta, categories, filters, setFilters, timeZone, onOpen, onOpenWorkflow, mode = "entries", onMode, groupBy = "actor", onGroupBy, saved, kinds }) {
  const all = section === "all";
  const Icon = all ? Activity : categoryIcon(section);
  const title = all ? "All activity" : (meta?.label ?? section);
  const labelOf = useCallback((id) => categories.find((c) => c.id === id)?.label ?? id, [categories]);
  const summary = mode === "summary";

  // The text fields: typed now, applied a moment later; a change from elsewhere (Show related) fills them in.
  const [draft, setDraft] = useState(() => textOf(filters));
  const applied = useRef(textOf(filters));
  useEffect(() => {
    const now = textOf(filters);
    if (sameText(now, applied.current)) return;
    applied.current = now;
    setDraft(now);
  }, [filters]);
  useEffect(() => {
    if (sameText(draft, textOf(filters))) return undefined;
    const timer = setTimeout(() => {
      applied.current = draft;
      // What was typed into contains again (a summary's or a report's exact match ends where someone types).
      setFilters((f) => ({ ...f, ...draft, exact: withoutExact(f, ...TEXT_KEYS.filter((k) => (draft[k] ?? "") !== (f[k] ?? ""))) }));
    }, 450);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draft]);

  const [page, setPage] = useState({ items: [], next: null, store: null, degraded: null, pending: 0 });
  const [phase, setPhase] = useState({ loading: true, more: false, error: null });
  const [fresh, setFresh] = useState(() => new Set());
  const [stale, setStale] = useState(false);
  const [live, setLive] = useState(liveStored);
  const [selected, setSelected] = useState(null);
  const [advanced, setAdvanced] = useState(advancedStored);
  // The summary is read again when this changes (Read again).
  const [version, setVersion] = useState(0);
  const pageRef = useRef(page);
  pageRef.current = page;
  const base = useRef(null);
  const seq = useRef(0);
  // The list's generation (a new list for new filters, or read again) and whether a new list is on its way: Live never
  // merges into a list that is being replaced, and Load more never adds to a list that was replaced meanwhile.
  const gen = useRef(0);
  const replacing = useRef(false);
  const wrapRef = useRef(null);
  const focusEntry = useRef(null);
  // The text search: the keyboard's place once the filters in use are gone (their row goes with them).
  const searchRef = useRef(null);
  const filterKey = JSON.stringify(filters);

  /** The first page; `merge` keeps what is shown (Live, new entries) and adds what is new on top. */
  const load = useCallback(
    async (merge = false) => {
      const n = ++seq.current;
      const keep = merge && !replacing.current && pageRef.current.items.length > 0;
      const params = paramsOf(filters, section, timeZone);
      if (!keep) {
        replacing.current = true;
        setPhase((p) => ({ ...p, loading: true, error: null }));
      }
      setStale(false);
      try {
        const res = await auditApi.entries({ ...params, limit: PAGE });
        if (n !== seq.current) return;
        const prev = pageRef.current;
        const view = { store: res.store ?? null, degraded: res.degraded ?? null, pending: res.pending ?? 0 };
        const known = new Set(prev.items.map((e) => e.id));
        if (keep && res.items.some((e) => known.has(e.id))) {
          const added = res.items.filter((e) => !known.has(e.id));
          setPage({ ...prev, ...view, items: [...added, ...prev.items] });
          if (added.length) setFresh(new Set(added.map((e) => e.id)));
        } else {
          gen.current += 1;
          base.current = params;
          setPage({ ...view, items: res.items, next: res.next ?? null });
          if (keep && res.items.length) setFresh(new Set(res.items.filter((e) => !known.has(e.id)).map((e) => e.id)));
        }
        replacing.current = false;
        setPhase({ loading: false, more: false, error: null });
      } catch (error) {
        if (n !== seq.current) return;
        replacing.current = false;
        setPhase((p) => ({ ...p, loading: false, more: false, error }));
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [filterKey, section, timeZone],
  );
  // The entries are read while they are shown (the Summary reads its own groups), and again when they are back.
  useEffect(() => {
    if (!summary) load(false);
  }, [load, summary]);
  // Live: new entries come in. Otherwise a quiet look at the newest entry that matches says whether there is anything new.
  const peek = async () => {
    try {
      const res = await auditApi.entries({ ...paramsOf(filters, section, timeZone), limit: 1 });
      const newest = res.items[0]?.id;
      if (newest && !pageRef.current.items.some((e) => e.id === newest)) setStale(true);
    } catch {
      // the next change looks again
    }
  };
  useAuditLive(() => (live ? load(true) : !stale && !phase.loading && peek()), { minMs: 3_000, enabled: !summary });
  useEffect(() => {
    if (!fresh.size) return undefined;
    const timer = setTimeout(() => setFresh(new Set()), 2600);
    return () => clearTimeout(timer);
  }, [fresh]);

  const more = async () => {
    if (!page.next || phase.more || !base.current) return;
    const g = gen.current;
    setPhase((p) => ({ ...p, more: true }));
    try {
      const res = await auditApi.entries({ ...base.current, before: page.next, limit: PAGE });
      if (g !== gen.current) return;
      const prev = pageRef.current;
      const known = new Set(prev.items.map((e) => e.id));
      const added = res.items.filter((e) => !known.has(e.id));
      focusEntry.current = added[0]?.id ?? null;
      setPage({ ...prev, items: [...prev.items, ...added], next: res.next ?? null });
      setPhase((p) => ({ ...p, more: false }));
    } catch (error) {
      if (g === gen.current) setPhase((p) => ({ ...p, more: false, error }));
    }
  };
  // After Load more, the keyboard goes on from the first entry it added.
  useEffect(() => {
    const id = focusEntry.current;
    if (!id) return;
    focusEntry.current = null;
    const button = [...(wrapRef.current?.querySelectorAll("tr[data-entry]") ?? [])].find((row) => row.dataset.entry === id)?.querySelector(".aud-open");
    button?.focus({ preventScroll: true });
  }, [page.items]);

  const toggleLive = () => {
    const next = !live;
    setLive(next);
    try {
      localStorage.setItem(LIVE_KEY, next ? "1" : "0");
    } catch {
      // private browsing: on for this page only
    }
    if (next) {
      if (summary) setVersion((v) => v + 1);
      else load(true);
    }
  };
  const readAgain = () => (summary ? setVersion((v) => v + 1) : load(false));
  const showNew = () => {
    load(true);
    wrapRef.current?.scrollTo({ top: 0, behavior: "smooth" });
  };
  const toggleAdvanced = () => {
    const next = !advanced;
    setAdvanced(next);
    try {
      sessionStorage.setItem(ADVANCED_KEY, next ? "1" : "0");
    } catch {
      // private browsing: for this page only
    }
  };

  const setRange = (range) =>
    setFilters((f) => {
      if (range !== "custom") return { ...f, range };
      const now = Date.now();
      return { ...f, range, from: f.from || isoToZoned(new Date(now - 24 * HOUR).toISOString(), timeZone), to: f.to || isoToZoned(new Date(now).toISOString(), timeZone) };
    });
  const toggleOutcome = (o) => setFilters((f) => ({ ...f, outcomes: f.outcomes.includes(o) ? f.outcomes.filter((x) => x !== o) : OUTCOME_ORDER.filter((x) => x === o || f.outcomes.includes(x)) }));
  const clear = () => {
    applied.current = textOf(EMPTY_FILTERS);
    setDraft(textOf(EMPTY_FILTERS));
    setFilters(EMPTY_FILTERS);
  };
  const clearAll = () => {
    clear();
    requestAnimationFrame(() => searchRef.current?.focus());
  };
  const removeChip = (chip) => {
    const rest = withoutChip(filters, chip);
    setFilters((f) => withoutChip(f, chip));
    if (!chipsOf(rest).some((c) => c.field !== "range")) requestAnimationFrame(() => searchRef.current?.focus());
  };
  // A quick search keeps the period in use; selected again, it is cleared and the period stays.
  const applyQuick = (quick, on) => (on ? setFilters((f) => ({ ...EMPTY_FILTERS, range: f.range, from: f.from, to: f.to })) : onOpen(quick.section, quickFilters(quick, filters)));
  const applySaved = (s) => onOpen(s.section, normalizeFilters(s.filters));
  // A summary's row: the log narrowed to exactly its entries, as entries (`rows`: the summary's groups).
  const drill = (row, rows = []) => {
    setFilters((f) => drillFilters(f, groupBy, row, timeZone, rows));
    onMode?.("entries");
  };
  const exact = exactOf(filters);
  // An exact severity (that level alone) is a choice of its own while it lasts; another choice reads "and above" again.
  const exactSeverity = exact.includes("severity") && filters.severity !== "critical" ? filters.severity : null;
  const exactTitle = (field) => (exact.includes(field) ? "Matches this value exactly (from a summary or a report); type to search within it again" : undefined);
  const active = filtersActive(filters) || !sameText(draft, EMPTY_FILTERS);
  const chips = chipsOf(filters, { kind: actorKindLabel });
  const savedSearches = [...(saved?.data?.mine ?? []), ...(saved?.data?.shared ?? [])];
  const activeSaved = savedSearches.find((s) => s.section === section && sameFilters(s.filters, filters)) ?? null;
  const words = { section: (id) => (id === "all" ? "All activity" : labelOf(id)), kind: actorKindLabel };
  const nAdvanced = advancedCount(filters);

  const items = page.items;
  const index = selected ? items.findIndex((e) => e.id === selected.id) : -1;
  const exportHref = auditApi.exportUrl(paramsOf(filters, section, timeZone));
  const columns = all ? 7 : 6;
  const zone = zoneName(timeZone);

  return (
    <div className="aud-page aud-log">
      <Head
        icon={Icon}
        title={title}
        actions={
          <>
            <button type="button" className={`aud-live${live ? " is-on" : ""}`} aria-pressed={live} onClick={toggleLive} title={live ? "New entries come in as they are recorded" : "Show new entries as they are recorded"}>
              <i aria-hidden="true" />
              Live
            </button>
            <button type="button" className="aud-icon-btn" onClick={readAgain} aria-label="Read the log again" title="Read again">
              <RefreshCw size={15} aria-hidden="true" className={!summary && phase.loading && page.items.length ? "spin" : undefined} />
            </button>
            <a className="btn-secondary aud-btn" href={exportHref} download title="Every entry that matches the filters, as a CSV file (the export is recorded in the log)">
              <Download size={14} aria-hidden="true" /> Export CSV
            </a>
          </>
        }
      >
        {all ? "Every entry of every kind, newest first: who did what, to what, when, from where and with what result." : meta?.description}
      </Head>

      <div className="aud-search" role="search" aria-label={`Search ${title}`}>
        <div className="aud-filterbar">
          <label className="aud-field aud-field-select">
            <Clock size={14} aria-hidden="true" />
            <span className="aud-sr">Time</span>
            <select value={filters.range} onChange={(e) => setRange(e.target.value)}>
              {ENTRY_RANGES.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.label}
                </option>
              ))}
            </select>
          </label>
          {filters.range === "custom" && (
            <span className="aud-dates">
              <label className="aud-field aud-field-date">
                <span className="aud-field-label">From</span>
                <input type="datetime-local" value={filters.from} max={filters.to || undefined} onChange={(e) => setFilters((f) => ({ ...f, from: e.target.value }))} />
              </label>
              <label className="aud-field aud-field-date">
                <span className="aud-field-label">To</span>
                <input type="datetime-local" value={filters.to} min={filters.from || undefined} onChange={(e) => setFilters((f) => ({ ...f, to: e.target.value }))} />
              </label>
              <small className="aud-zone" title={timeZone}>
                {zone}
              </small>
            </span>
          )}
          <span className="aud-chips" role="group" aria-label="Outcome">
            {OUTCOME_ORDER.map((o) => {
              const on = filters.outcomes.includes(o);
              const { label, tone, icon: OutcomeIcon } = OUTCOMES[o];
              return (
                <button key={o} type="button" className={`aud-chip is-${tone}${on ? " is-on" : ""}`} aria-pressed={on} onClick={() => toggleOutcome(o)}>
                  <OutcomeIcon size={13} aria-hidden="true" />
                  {label}
                </button>
              );
            })}
          </span>
          <label className="aud-field aud-field-select">
            <Gauge size={14} aria-hidden="true" />
            <span className="aud-sr">Severity</span>
            <select value={exactSeverity ? `=${exactSeverity}` : filters.severity} onChange={(e) => !e.target.value.startsWith("=") && setFilters((f) => ({ ...f, severity: e.target.value, exact: withoutExact(f, "severity") }))}>
              {SEVERITY_FILTERS.map((s) => (
                <option key={s.value} value={s.value}>
                  {s.label}
                </option>
              ))}
              {exactSeverity && <option value={`=${exactSeverity}`}>{severityOnly(exactSeverity)}</option>}
            </select>
          </label>
          <label className="aud-field aud-field-text aud-field-who" title={exactTitle("actor")}>
            <UserRound size={14} aria-hidden="true" />
            <span className="aud-sr">Who (a name or an account)</span>
            <input type="search" value={draft.actor} placeholder="Who" onChange={(e) => setDraft((d) => ({ ...d, actor: e.target.value }))} />
          </label>
          <span className="aud-filterbar-line">
            <label className="aud-field aud-field-text aud-field-q">
              <Search size={14} aria-hidden="true" />
              <span className="aud-sr">Search the entries</span>
              <input ref={searchRef} type="search" value={draft.q} placeholder="Search action, target, detail, path, ID" onChange={(e) => setDraft((d) => ({ ...d, q: e.target.value }))} />
            </label>
            <span className="aud-filterbar-tools">
              <button type="button" className={`aud-tool${advanced ? " is-open" : ""}${nAdvanced ? " is-set" : ""}`} aria-expanded={advanced} aria-controls={advanced ? "aud-advanced" : undefined} onClick={toggleAdvanced}>
                <SlidersHorizontal size={14} aria-hidden="true" />
                Advanced filters
                {nAdvanced > 0 && (
                  <span className="aud-tool-count">
                    {nAdvanced}
                    <span className="aud-sr"> in use</span>
                  </span>
                )}
                <ChevronDown size={14} aria-hidden="true" className="aud-tool-chev" />
              </button>
              {saved && <AuditSaved section={section} filters={filters} saved={saved} active={activeSaved} words={words} onApply={applySaved} />}
              {onMode && (
                <span className="aud-mode">
                  <Segmented label="Show the log as" value={mode} options={MODES} onChange={onMode} />
                </span>
              )}
            </span>
          </span>
        </div>
        {advanced && <AdvancedFilters id="aud-advanced" section={section} filters={filters} setFilters={setFilters} draft={draft} setDraft={setDraft} timeZone={timeZone} kinds={kinds} exactTitle={exactTitle} />}
        <QuickSearches section={section} filters={filters} onApply={applyQuick} />
        <FiltersInUse chips={chips.some((c) => c.field !== "range") ? chips : []} name={activeSaved?.name ?? null} onRemove={removeChip} onClear={clearAll} />
      </div>

      {!summary && (page.degraded || page.pending > 0 || stale || phase.error) && (
        <div className="aud-notices">
          {page.degraded && <Notice tone="warn" title="Azure SQL Database can't be read right now.">Showing the entries this instance recorded lately; the rest show again once the database is back ({page.degraded}).</Notice>}
          {page.pending > 0 && !page.degraded && <Notice tone="info">{plural(page.pending, "entry", "entries")} recorded here {page.pending === 1 ? "is" : "are"} on the way to the database and shown first.</Notice>}
          {phase.error && (
            <Notice
              tone="bad"
              action={
                <button type="button" className="btn-secondary aud-btn" onClick={() => load(false)}>
                  <RefreshCw size={14} aria-hidden="true" /> Try again
                </button>
              }
            >
              The log could not be read: {phase.error.message}
            </Notice>
          )}
          {stale && !live && (
            <button type="button" className="aud-stale" onClick={showNew}>
              <i aria-hidden="true" /> New entries were recorded · Show them
            </button>
          )}
        </div>
      )}

      {summary && <AuditSummary section={section} title={title} filters={filters} timeZone={timeZone} by={groupBy} onBy={onGroupBy} onDrill={drill} onFilters={setFilters} version={version} live={live} />}

      {!summary && (
      <div className={`aud-table-wrap${all ? " is-all" : ""}`} ref={wrapRef} aria-busy={phase.loading}>
        <table className="aud-table">
          <caption className="aud-sr">
            {title}, newest first. Times are {timeZone} ({zone}).
          </caption>
          <thead>
            <tr>
              <th scope="col" className="aud-col-time">
                Time
              </th>
              {all && (
                <th scope="col" className="aud-col-cat">
                  Category
                </th>
              )}
              <th scope="col" className="aud-col-who">
                Who
              </th>
              <th scope="col" className="aud-col-action">
                Action
              </th>
              <th scope="col" className="aud-col-target">
                Target
              </th>
              <th scope="col" className="aud-col-outcome">
                Outcome
              </th>
              <th scope="col" className="aud-col-source">
                Source
              </th>
            </tr>
          </thead>
          <tbody>
            {phase.loading && !items.length && !phase.error && <SkeletonRows columns={columns} />}
            {items.map((e) => (
              <tr key={e.id} data-entry={e.id} className={[selected?.id === e.id && "is-selected", fresh.has(e.id) && "is-new"].filter(Boolean).join(" ") || undefined} onClick={() => setSelected(e)}>
                <td className="aud-col-time">
                  <time dateTime={e.at} title={`${stampOf(e.at, timeZone)} (${zone})`}>
                    <b>{clockOf(e.at, timeZone)}</b>
                    <small>{relativeDay(e.at, timeZone)}</small>
                  </time>
                </td>
                {all && (
                  <td className="aud-col-cat">
                    <CategoryChip id={e.category} label={labelOf(e.category)} />
                  </td>
                )}
                <td className="aud-col-who">
                  <span className="aud-who">
                    <ActorMark actor={e.actor} size={28} />
                    <span>
                      <strong title={e.actor?.name ?? ""}>{e.actor?.name ?? "—"}</strong>
                      <small title={e.actor?.upn ?? ""}>{whoLine(e)}</small>
                    </span>
                  </span>
                </td>
                <td className="aud-col-action">
                  <button
                    type="button"
                    className="aud-open"
                    aria-haspopup="dialog"
                    title={e.action}
                    onClick={(event) => {
                      event.stopPropagation();
                      setSelected(e);
                    }}
                  >
                    {e.action}
                  </button>
                  {(e.target || e.detail) && (
                    <small className="aud-sub">
                      {e.target && (
                        <span className="aud-sub-target">
                          {e.target}
                          {e.detail ? " · " : ""}
                        </span>
                      )}
                      {e.detail}
                    </small>
                  )}
                </td>
                <td className="aud-col-target">{e.target ? <span title={e.target}>{e.target}</span> : <span className="aud-muted">—</span>}</td>
                <td className="aud-col-outcome">
                  <OutcomeBadge outcome={e.outcome} />
                  <SeverityMark severity={e.severity} />
                </td>
                <td className="aud-col-source">
                  <span title={e.source ?? ""}>{e.source ?? "—"}</span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {!phase.loading && !phase.error && !items.length && (
          <div className="aud-empty">
            <span className="aud-empty-icon">
              <Inbox size={20} aria-hidden="true" />
            </span>
            {active ? (
              <>
                <strong>No entries match these filters</strong>
                <p>Widen the time, or clear the filters to read every entry{all ? "" : ` of ${title}`}.</p>
                <button type="button" className="btn-secondary aud-btn" onClick={clearAll}>
                  <FunnelX size={14} aria-hidden="true" /> Clear all filters
                </button>
              </>
            ) : (
              <>
                <strong>Nothing recorded here yet</strong>
                <p>{all ? "Entries show here as soon as anything happens on the platform." : meta?.description}</p>
              </>
            )}
          </div>
        )}
        {items.length > 0 && (
          <div className="aud-table-foot">
            <span>
              {plural(items.length, "entry", "entries")}
              {active ? " match" : ""} · newest first{page.next ? "" : " · all shown"}
            </span>
            {page.next && (
              <button type="button" className="btn-secondary aud-btn" onClick={more} disabled={phase.more}>
                {phase.more && <LoaderCircle size={14} className="spin" aria-hidden="true" />}
                Load more
              </button>
            )}
          </div>
        )}
        <span className="aud-sr" aria-live="polite">
          {phase.loading ? "" : phase.error ? "The log could not be read." : items.length ? `${plural(items.length, "entry", "entries")}${active ? " match" : ""}${page.next ? ", more to load" : ""}.` : "No entries."}
        </span>
      </div>
      )}

      {selected && (
        <AuditDrawer
          entry={selected}
          timeZone={timeZone}
          categoryLabel={labelOf(selected.category)}
          onClose={() => {
            const id = selected.id;
            setSelected(null);
            // Back to the row of the entry last shown (Newer and Older may have moved on from the one opened).
            requestAnimationFrame(() => {
              const row = [...(wrapRef.current?.querySelectorAll("tr[data-entry]") ?? [])].find((r) => r.dataset.entry === id);
              row?.scrollIntoView({ block: "nearest" });
              row?.querySelector(".aud-open")?.focus({ preventScroll: true });
            });
          }}
          onNewer={index > 0 ? () => setSelected(items[index - 1]) : null}
          onOlder={index >= 0 && index < items.length - 1 ? () => setSelected(items[index + 1]) : null}
          onRelated={(correlationId) => {
            setSelected(null);
            onOpen("all", { ...EMPTY_FILTERS, correlationId });
          }}
          onOpenWorkflow={onOpenWorkflow}
        />
      )}
    </div>
  );
}
