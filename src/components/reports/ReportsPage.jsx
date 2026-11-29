import { Fragment, useCallback, useState } from "react";
import { CalendarClock, Clock, FileChartColumn, LibraryBig, Lock, UserRoundSearch } from "lucide-react";
import { useAccess } from "../access/accessStore.js";
import { useAuditQuery, zoneName } from "../audit/auditApi.js";
import { stageAuditFilters } from "../audit/auditStage.js";
import ReportLibrary from "./ReportLibrary.jsx";
import ReportView from "./ReportView.jsx";
import Schedules from "./Schedules.jsx";
import WhoDidWhat from "./WhoDidWhat.jsx";
import { ReportSkeleton, reportIcon } from "./reportKit.jsx";
import { DEFAULT_PERIOD, DEFAULT_PERIODS, lockedWords, reportsApi, storePeriod, storedPeriod } from "./reportsApi.js";
import "../audit/audit.css";
import "./reports.css";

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

const FALLBACK_CATEGORIES = [
  { id: "security", label: "Security & access" },
  { id: "ai", label: "AI workforce" },
  { id: "operations", label: "Operations" },
  { id: "compliance", label: "Compliance" },
];

/**
 * Reports: the platform's own reports (server/routes/reports.js) from its audit log, AI meter, access management and
 * system health, for people with Audit & logs (view.audit). `section` is "library", "who" (Who did what), "schedules"
 * (Global Administrators) or a report's ID; anything else opens the library. The period chosen stays as people move
 * from report to report, and whatever maps to audit entries opens them in Audit & logs.
 */
export default function ReportsPage({ section, onSection, config, onNavigate }) {
  const { me } = useAccess();
  const timeZone = config?.timeZone || "Asia/Qatar";
  const catalog = useAuditQuery(() => reportsApi.catalog(), []);
  const data = catalog.data;
  const reports = data?.reports ?? [];
  const categories = data?.categories?.length ? data.categories : FALLBACK_CATEGORIES;
  const periods = data?.periods?.length ? data.periods : DEFAULT_PERIODS;
  const canManage = Boolean(data?.canManage ?? me?.all);
  const [period, setPeriodState] = useState(() => storedPeriod() ?? DEFAULT_PERIOD);
  const [prefill, setPrefill] = useState(null);
  const known = period.id === "custom" || periods.some((p) => p.id === period.id);
  const shownPeriod = known ? period : DEFAULT_PERIOD;
  const setPeriod = useCallback((p) => {
    setPeriodState(p);
    storePeriod(p);
  }, []);
  const drill = useCallback(
    (stage) => {
      if (!stage) return;
      stageAuditFilters(stage);
      onNavigate("audit", stage.section || "all");
    },
    [onNavigate],
  );
  const schedule = useCallback(
    (next) => {
      setPrefill(next);
      onSection("schedules");
    },
    [onSection],
  );
  const clearPrefill = useCallback(() => setPrefill(null), []);

  const meta = reports.find((r) => r.id === section) ?? null;
  const fixed = section === "library" || section === "who" || section === "schedules";
  // A report's own link (an email's) waits for the catalog instead of flashing the library.
  const waiting = !data && !catalog.error && !fixed && /^[a-z][\w:-]{0,60}$/i.test(String(section ?? ""));
  const current = section === "who" || (section === "schedules" && canManage) || meta ? section : waiting ? null : "library";
  const tab = (id, Icon, label, { locked = null, title = null } = {}) => (
    <button
      key={id}
      id={`rep-tab-${id}`}
      type="button"
      role="tab"
      aria-selected={current === id}
      aria-controls="rep-panel"
      tabIndex={current === id ? 0 : -1}
      className={[current === id && "is-active", locked && "is-locked"].filter(Boolean).join(" ") || undefined}
      onClick={() => onSection(id)}
      title={title ?? undefined}
    >
      <Icon size={16} aria-hidden="true" />
      <span className="rep-tab-label">{label}</span>
      {locked && (
        <>
          <Lock size={12} className="rep-tab-lock" aria-hidden="true" />
          <span className="rep-sr">, {locked}</span>
        </>
      )}
    </button>
  );
  const grouped = [...categories.map((c) => ({ ...c, reports: reports.filter((r) => r.category === c.id) })), { id: "other", label: "Other reports", reports: reports.filter((r) => !categories.some((c) => c.id === r.category)) }].filter((g) => g.reports.length);

  return (
    <div className="rep">
      <nav className="rep-nav" aria-label="Reports">
        <div className="rep-nav-head">
          <FileChartColumn size={18} aria-hidden="true" />
          <span>
            <strong>Reports</strong>
            <small>Audit log · AI meter</small>
          </span>
        </div>
        <div className="rep-tabs" role="tablist" aria-orientation="vertical" aria-label="Reports sections" onKeyDown={moveFocus}>
          {tab("library", LibraryBig, "Report library")}
          {tab("who", UserRoundSearch, "Who did what")}
          {canManage && tab("schedules", CalendarClock, "Scheduled reports")}
          {grouped.map((g) => (
            <Fragment key={g.id}>
              <span className="rep-tabs-sep" aria-hidden="true">
                {g.label}
              </span>
              {g.reports.map((r) => tab(r.id, reportIcon(r.icon, r.category), r.title, { locked: r.locked ? lockedWords(r.lockedReason) : null, title: r.locked ? lockedWords(r.lockedReason) : r.description }))}
            </Fragment>
          ))}
          {!data && !catalog.error && (
            <span className="rep-tabs-loading" aria-hidden="true">
              {Array.from({ length: 6 }, (_, i) => (
                <span key={i} className="rep-skel" />
              ))}
            </span>
          )}
        </div>
        <div className="rep-nav-foot">
          <span>
            <Clock size={13} aria-hidden="true" /> Times in {timeZone} ({zoneName(timeZone)})
          </span>
          {!canManage && <span>Emailing and scheduling reports: Global Administrators</span>}
        </div>
      </nav>
      <section className="rep-main" id="rep-panel" role="tabpanel" aria-labelledby={current ? `rep-tab-${current}` : undefined} aria-label={current ? undefined : "Reports"}>
        {waiting && (
          <div className="rep-page" aria-busy="true">
            <div className="rep-body">
              <ReportSkeleton />
            </div>
          </div>
        )}
        {current === "library" && <ReportLibrary catalog={catalog} categories={categories} onOpen={onSection} />}
        {current === "who" && <WhoDidWhat periods={periods} period={shownPeriod} onPeriod={setPeriod} timeZone={timeZone} onDrill={drill} />}
        {current === "schedules" && <Schedules reports={reports} categories={categories} timeZone={timeZone} prefill={prefill} onPrefillUsed={clearPrefill} onOpenReport={onSection} />}
        {meta && <ReportView key={meta.id} meta={meta} periods={periods} period={shownPeriod} onPeriod={setPeriod} timeZone={timeZone} canManage={canManage} onDrill={drill} onNavigate={onNavigate} onSchedule={schedule} />}
      </section>
    </div>
  );
}
