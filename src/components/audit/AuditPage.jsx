import { useEffect, useState } from "react";
import { Activity, LayoutDashboard, RefreshCw, ScrollText, Settings2 } from "lucide-react";
import { useAccess } from "../access/accessStore.js";
import { EMPTY_FILTERS, auditApi, compact, count, useAuditLive, useAuditQuery } from "./auditApi.js";
import { filtersFromStage, knownSection } from "./auditSearch.js";
import { takeStagedAuditFilters } from "./auditStage.js";
import { CATEGORY_LOOK, Notice, categoryIcon } from "./auditKit.jsx";
import AuditOverview from "./AuditOverview.jsx";
import AuditLog from "./AuditLog.jsx";
import "./audit.css";

/** The keyboard in the section list (a vertical tablist): the arrow keys, Home and End move; Enter or Space opens. */
function moveFocus(event) {
  const tabs = [...event.currentTarget.querySelectorAll('[role="tab"]')];
  const i = tabs.indexOf(document.activeElement);
  if (i < 0) return;
  const next = { ArrowDown: i + 1, ArrowUp: i - 1, Home: 0, End: tabs.length - 1 }[event.key];
  if (next == null) return;
  event.preventDefault();
  tabs[(next + tabs.length) % tabs.length].focus();
}

/** Where the log is kept, in a few words (the section list's foot). */
function storeLine(s) {
  if (!s) return ["muted", "Reading where the log is kept…"];
  if (s.store === "sql") return s.sql?.connected && !s.error ? ["ok", "Azure SQL Database · connected"] : s.sql?.connected ? ["warn", "Azure SQL Database · not taking entries"] : ["bad", "Azure SQL Database · not reachable"];
  return ["warn", `Local file · ${s.file ?? "audit-log.jsonl"}`];
}

/**
 * Audit & logs: every log of the platform, kept in Azure SQL Database and sealed (server/audit-log.js), read by auditors
 * and Global Administrators (view.audit). `section` is "overview", "all" or a category's ID; the filters, and whether the
 * log shows its entries or their summary, stay as people move between the kinds of log, and a figure on the overview
 * opens its entries with the filters that match it. Another page (a report's row, Who did what) may stage a section and
 * filters for the page to open with (auditStage.js).
 */
export default function AuditPage({ section, onSection, config, onNavigate, onOpenWorkflow }) {
  const { me } = useAccess();
  const admin = Boolean(me?.all);
  const timeZone = config?.timeZone || "Asia/Qatar";
  const catalog = useAuditQuery(() => auditApi.catalog(), []);
  const day = useAuditQuery(() => auditApi.stats("24h"), []);
  const status = useAuditQuery(() => auditApi.status(), []);
  const saved = useAuditQuery(() => auditApi.searches(), []);
  useAuditLive(
    () => {
      day.reload();
      status.reload();
    },
    { minMs: 15_000 },
  );
  const [filters, setFilters] = useState(EMPTY_FILTERS);
  const [view, setView] = useState({ mode: "entries", by: "actor" });
  // Taken once as the page opens (the log itself waits for the catalog, so it opens with them).
  useEffect(() => {
    const stage = takeStagedAuditFilters();
    if (!stage) return;
    setFilters(filtersFromStage(stage.filters, timeZone));
    setView((v) => ({ ...v, mode: "entries" }));
    onSection(knownSection(stage.section, Object.keys(CATEGORY_LOOK)) ? stage.section : "all");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const categories = catalog.data?.categories ?? [];
  const current = section === "all" || categories.some((c) => c.id === section) ? section : "overview";
  const open = (id, next = null) => {
    if (next) setFilters(next);
    onSection(id);
  };

  if (!catalog.data) {
    return (
      <div className="aud aud-loading">
        {catalog.error ? (
          <Notice
            tone="bad"
            title="Audit & logs could not be opened."
            action={
              <button type="button" className="btn-secondary aud-btn" onClick={catalog.reload}>
                <RefreshCw size={14} aria-hidden="true" /> Try again
              </button>
            }
          >
            {catalog.error.message}
          </Notice>
        ) : (
          <span className="aud-loading-text">Loading Audit & logs…</span>
        )}
      </div>
    );
  }

  const counts = day.data?.byCategory ?? null;
  const [tone, line] = storeLine(status.data);
  const tab = (id, Icon, label, n, description = null) => (
    <button
      key={id}
      id={`aud-tab-${id}`}
      type="button"
      role="tab"
      aria-selected={current === id}
      aria-controls="aud-panel"
      tabIndex={current === id ? 0 : -1}
      className={current === id ? "is-active" : undefined}
      onClick={() => onSection(id)}
      title={description ?? undefined}
    >
      <Icon size={16} aria-hidden="true" />
      <span className="aud-tab-label">{label}</span>
      {n != null && (
        <>
          <span className={`aud-tab-count${n ? "" : " is-zero"}`} aria-hidden="true">
            {compact(n)}
          </span>
          <span className="aud-sr">, {count(n)} in the last 24 hours</span>
        </>
      )}
    </button>
  );
  return (
    <div className="aud">
      <nav className="aud-nav" aria-label="Audit & logs">
        <div className="aud-nav-head">
          <span className="aud-nav-icon">
            <ScrollText size={18} aria-hidden="true" />
          </span>
          <span>
            <strong>Audit & logs</strong>
            <small>Azure SQL · tamper-evident</small>
          </span>
        </div>
        <div className="aud-tabs" role="tablist" aria-orientation="vertical" aria-label="Audit & logs sections" onKeyDown={moveFocus}>
          {tab("overview", LayoutDashboard, "Overview", null)}
          {tab("all", Activity, "All activity", day.data?.total ?? null, "Every entry of every kind")}
          <div className="aud-tabs-sep" aria-hidden="true">
            <span>Logs by type</span>
            <small>24 h</small>
          </div>
          {categories.map((c) => tab(c.id, categoryIcon(c.id), c.label, counts ? (counts[c.id]?.total ?? 0) : null, c.description))}
        </div>
        <div className="aud-nav-foot">
          <span className={`aud-nav-store is-${tone}`} title={status.data?.store === "sql" ? `${status.data.table ?? "dbo.AuditLog"} · ${status.data.sql?.server ?? ""}` : undefined}>
            <i aria-hidden="true" />
            {line}
          </span>
          {admin && (
            <button type="button" className="link-button aud-nav-admin" onClick={() => onNavigate("admin", "area:audit-logging")}>
              <Settings2 size={13} aria-hidden="true" />
              <span>Retention and what is logged: Admin › Audit & logging</span>
            </button>
          )}
        </div>
      </nav>
      <section className="aud-main" id="aud-panel" role="tabpanel" aria-labelledby={`aud-tab-${current}`}>
        {current === "overview" ? (
          <AuditOverview status={status} day={day} timeZone={timeZone} categories={categories} admin={admin} onOpen={open} onNavigate={onNavigate} />
        ) : (
          <AuditLog
            key={current}
            section={current}
            meta={categories.find((c) => c.id === current) ?? null}
            categories={categories}
            filters={filters}
            setFilters={setFilters}
            timeZone={timeZone}
            onOpen={open}
            onOpenWorkflow={onOpenWorkflow}
            mode={view.mode}
            onMode={(mode) => setView((v) => ({ ...v, mode }))}
            groupBy={view.by}
            onGroupBy={(by) => setView((v) => ({ ...v, by }))}
            saved={saved}
            kinds={catalog.data?.actorTypes}
          />
        )}
      </section>
    </div>
  );
}
