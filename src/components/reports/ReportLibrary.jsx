import { ArrowRight, CalendarClock, LibraryBig, Lock, RefreshCw } from "lucide-react";
import { plural } from "../audit/auditApi.js";
import { Notice } from "../audit/auditKit.jsx";
import { reportIcon } from "./reportKit.jsx";
import { lockedWords, sourceName } from "./reportsApi.js";

function Card({ report: r, onOpen }) {
  const Icon = reportIcon(r.icon, r.category);
  const covers = Array.isArray(r.sources) && r.sources.length ? r.sources.map(sourceName) : null;
  const body = (
    <>
      <span className="rep-lib-top">
        <Icon size={16} aria-hidden="true" />
        <strong>{r.title}</strong>
        {r.scheduled > 0 && (
          <span className="rep-tag" title={`${plural(r.scheduled, "schedule")} email this report`}>
            <CalendarClock size={12} aria-hidden="true" />
            Scheduled{r.scheduled > 1 ? ` · ${r.scheduled}` : ""}
          </span>
        )}
      </span>
      {r.description && <span className="rep-lib-desc">{r.description}</span>}
      {covers && (
        <span className="rep-lib-covers">
          <b>Covers</b>
          {[...new Set(covers)].map((c) => (
            <span key={c}>{c}</span>
          ))}
        </span>
      )}
      <span className={`rep-lib-foot${r.locked ? " is-locked" : ""}`}>
        {r.locked ? (
          <>
            <Lock size={13} aria-hidden="true" /> {lockedWords(r.lockedReason)}
          </>
        ) : (
          <>
            Open report <ArrowRight size={13} aria-hidden="true" />
          </>
        )}
      </span>
    </>
  );
  return r.locked ? (
    <div className="rep-lib-card is-locked" aria-label={`${r.title}: ${lockedWords(r.lockedReason)}`}>
      {body}
    </div>
  ) : (
    <button type="button" className="rep-lib-card" onClick={onOpen}>
      {body}
    </button>
  );
}

/**
 * The report library: every report by category, what it covers and whether a schedule emails it. A report the person's
 * roles can't run says which permission it needs instead of opening.
 */
export default function ReportLibrary({ catalog, categories, onOpen }) {
  const reports = catalog.data?.reports ?? [];
  const runnable = reports.filter((r) => !r.locked).length;
  const scheduled = reports.filter((r) => r.scheduled > 0).length;
  const groups = [...categories.map((c) => ({ ...c, reports: reports.filter((r) => r.category === c.id) })), { id: "other", label: "Other reports", reports: reports.filter((r) => !categories.some((c) => c.id === r.category)) }].filter((g) => g.reports.length);
  return (
    <div className="rep-page">
      <header className="rep-head">
        <div className="rep-head-text">
          <h2>
            <LibraryBig size={18} aria-hidden="true" />
            Report library
          </h2>
          <p>Reports on the platform itself, from its audit log, AI meter, access management and system health. Open one to choose its period, then export it as CSV, print it or save it as PDF; Global Administrators also email and schedule them.</p>
        </div>
      </header>
      <div className="rep-body" aria-busy={catalog.loading && !catalog.data}>
        {catalog.error && !catalog.data && (
          <Notice
            tone="bad"
            title="The reports could not be listed."
            action={
              <button type="button" className="btn-secondary rep-btn" onClick={catalog.reload}>
                <RefreshCw size={14} aria-hidden="true" /> Try again
              </button>
            }
          >
            {catalog.error.message}
          </Notice>
        )}
        {!catalog.data && !catalog.error && (
          <div className="rep-lib-grid" aria-hidden="true">
            {Array.from({ length: 6 }, (_, i) => (
              <span key={i} className="rep-skel is-card" />
            ))}
          </div>
        )}
        {catalog.data && (
          <>
            <p className="rep-lib-count">
              {plural(reports.length, "report")}
              {runnable < reports.length ? ` · ${runnable} you can run` : ""}
              {scheduled ? ` · ${plural(scheduled, "report")} on a schedule` : ""}
            </p>
            {groups.map((g) => (
              <section key={g.id} className="rep-lib-group" aria-labelledby={`rep-lib-${g.id}`}>
                <div className="rep-section-head">
                  <h3 id={`rep-lib-${g.id}`}>{g.label}</h3>
                  <p>{plural(g.reports.length, "report")}</p>
                </div>
                <ul className="rep-lib-grid">
                  {g.reports.map((r) => (
                    <li key={r.id}>
                      <Card report={r} onOpen={() => onOpen(r.id)} />
                    </li>
                  ))}
                </ul>
              </section>
            ))}
            {!reports.length && <p className="rep-empty-line">No reports are available.</p>}
          </>
        )}
      </div>
    </div>
  );
}
