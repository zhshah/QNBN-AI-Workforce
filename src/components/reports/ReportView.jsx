import { useMemo, useState } from "react";
import { ArrowDown, ArrowUp, ArrowUpRight, CalendarClock, CircleCheck, Download, Info, LoaderCircle, Lock, Mail, Minus, Printer, RefreshCw } from "lucide-react";
import { agoOf, zoneName } from "../audit/auditApi.js";
import { Notice } from "../audit/auditKit.jsx";
import EmailDialog from "./EmailDialog.jsx";
import PeriodPicker from "./PeriodPicker.jsx";
import ReportChart from "./ReportChart.jsx";
import ReportTable from "./ReportTable.jsx";
import { LEVELS, LevelChip, ReportSkeleton, reportIcon } from "./reportKit.jsx";
import { PERIOD_WORDS, deltaOf, deltaText, download, kpiParts, lockedWords, periodQuery, reportsApi, useReport, valueText, whenText } from "./reportsApi.js";

/** How many KPI tiles a row holds: whole rows where the count allows, wide and narrower. */
function kpiColumns(n) {
  const wide = n <= 6 ? n : n <= 8 ? 4 : 5;
  const narrow = n <= 5 ? n : n === 10 ? 5 : n === 6 || n === 9 ? 3 : 4;
  return { "--cols": Math.max(1, wide), "--cols-md": Math.max(1, narrow) };
}

const DIRECTION = { up: "Up", down: "Down" };

/** One figure: its value in its unit, the change against the previous period (coloured by the report's tone) and a hint. */
function Kpi({ kpi, currency }) {
  const parts = kpiParts(kpi, currency);
  const delta = deltaOf(kpi);
  const tone = kpi.tone ?? "neutral";
  const Arrow = delta?.dir === "up" ? ArrowUp : delta?.dir === "down" ? ArrowDown : Minus;
  const before = kpi.previous != null && kpi.unit !== "text" ? valueText(kpi.previous, kpi.unit, currency) : null;
  // "was" reads like the figure above it (19.4M, was 20.5M).
  const was = kpi.previous != null && kpi.unit !== "text" ? (({ prefix, main, suffix }) => [prefix, `${main}${suffix === "%" ? "%" : suffix ? ` ${suffix}` : ""}`].filter(Boolean).join(" "))(kpiParts({ ...kpi, value: kpi.previous, text: null }, currency)) : null;
  const words = delta ? (delta.dir === "flat" ? `No change from the previous period (${before})` : `${DIRECTION[delta.dir]} ${deltaText(delta, kpi, currency)} from ${before} in the previous period`) : null;
  const wordy = parts.text && String(parts.main).length > 8;
  return (
    <div className={`rep-kpi is-${tone}${wordy ? " is-text" : ""}`}>
      <span className="rep-kpi-label">{kpi.label}</span>
      <span className="rep-kpi-value" title={parts.exact ?? undefined}>
        {parts.prefix && <small>{parts.prefix}</small>}
        <strong>{parts.main}</strong>
        {parts.suffix && <small className={parts.suffix === "%" ? "is-tight" : undefined}>{parts.suffix}</small>}
      </span>
      {delta && (
        <span className="rep-kpi-delta">
          <span className={`rep-delta is-${tone}`} title={words}>
            <Arrow size={12} strokeWidth={2.4} aria-hidden="true" />
            <span aria-hidden="true">{deltaText(delta, kpi, currency)}</span>
            <span className="rep-sr">{words}</span>
          </span>
          {delta.dir !== "flat" && (
            <span className="rep-kpi-was" aria-hidden="true">
              was {was}
            </span>
          )}
        </span>
      )}
      {kpi.hint && <span className="rep-kpi-hint">{kpi.hint}</span>}
    </div>
  );
}

/** What needs attention, most urgent first, each with where to act on it. */
function Findings({ findings, onDrill, onNavigate }) {
  const list = [...findings].sort((a, b) => (LEVELS[a.level]?.rank ?? 9) - (LEVELS[b.level]?.rank ?? 9));
  return (
    <section className="rep-section" aria-labelledby="rep-findings-title">
      <div className="rep-section-head">
        <h3 id="rep-findings-title">Findings</h3>
        <p>{list.length ? `${list.length} to look at, the most urgent first` : "In the period shown"}</p>
      </div>
      {list.length ? (
        <ul className="rep-findings">
          {list.map((f, i) => (
            <li key={`${f.title}-${i}`} className={`rep-finding is-${LEVELS[f.level]?.tone ?? "info"}`}>
              <LevelChip level={f.level} />
              <div className="rep-finding-text">
                <strong>{f.title}</strong>
                {f.detail && <p>{f.detail}</p>}
              </div>
              {(f.go || f.drill) && (
                <div className="rep-finding-actions rep-noprint">
                  {f.drill && (
                    <button type="button" className="btn-secondary rep-btn is-small" onClick={() => onDrill(f.drill)}>
                      <ArrowUpRight size={14} aria-hidden="true" /> Open in Audit & logs
                    </button>
                  )}
                  {f.go && (
                    <button type="button" className="btn-secondary rep-btn is-small" onClick={() => onNavigate(f.go.view, f.go.section ?? null)}>
                      {f.go.label || "Open"} <ArrowUpRight size={14} aria-hidden="true" />
                    </button>
                  )}
                </div>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p className="rep-calm">
          <CircleCheck size={15} aria-hidden="true" /> Nothing in this period needs attention.
        </p>
      )}
    </section>
  );
}

/**
 * A report: its period, what it found and its figures, charts and tables, rendered from the one document shape every
 * report has; exported as CSV, printed or saved as PDF, and (Global Administrators) emailed and scheduled. A row,
 * table or finding that maps to audit entries opens them in Audit & logs.
 */
export default function ReportView({ meta, periods, period, onPeriod, timeZone: zone, canManage, onDrill, onNavigate, onSchedule }) {
  const query = useMemo(() => periodQuery(period, zone), [period, zone]);
  const report = useReport(meta.id, query, !meta.locked);
  const [emailing, setEmailing] = useState(false);
  const [exporting, setExporting] = useState(null);
  const [exportError, setExportError] = useState(null);
  const Icon = reportIcon(meta.icon, meta.category);
  // A period that failed keeps nothing of the one before; a refresh that failed keeps what was shown.
  const doc = report.doc && (report.current || report.loading) ? report.doc : null;
  const timeZone = doc?.timeZone || zone;
  const tz = zoneName(timeZone);
  const words = doc?.period?.label || PERIOD_WORDS[period.id] || "";
  const exportCsv = async (table = null) => {
    setExporting(table ?? "all");
    setExportError(null);
    try {
      await download(reportsApi.exportUrl(meta.id, query, table), `report-${meta.id}.csv`);
    } catch (error) {
      setExportError(error);
    } finally {
      setExporting(null);
    }
  };
  const generated = doc
    ? [`Generated ${whenText(doc.generatedAt, timeZone)}`, doc.generatedBy?.name ? `by ${doc.generatedBy.name}` : null].filter(Boolean).join(" ") +
      (Date.now() - Date.parse(doc.generatedAt) > 90_000 ? ` (${agoOf(doc.generatedAt)})` : "") +
      (doc.store ? ` · ${doc.store === "sql" ? "Azure SQL Database" : "the local audit file"}` : "")
    : null;
  const busy = report.loading;
  const charts = doc?.charts ?? [];
  // Bar charts sit two to a row: an odd one out takes the whole row rather than leave half of it empty.
  const barCharts = charts.filter((c) => c.kind !== "timeline");
  const loneBars = barCharts.length % 2 ? barCharts.at(-1).id : null;
  const tables = doc?.tables ?? [];
  const kpis = doc?.kpis ?? [];

  return (
    <div className="rep-page rep-report">
      <header className="rep-head">
        <div className="rep-head-text">
          <h2>
            <Icon size={18} aria-hidden="true" />
            {meta.title}
          </h2>
          {meta.description && <p>{meta.description}</p>}
        </div>
        {!meta.locked && (
          <div className="rep-head-actions rep-noprint">
            <button type="button" className="rep-icon-btn" onClick={report.refresh} disabled={busy} aria-label="Run the report again" title="Run again">
              <RefreshCw size={15} aria-hidden="true" className={busy && doc ? "spin" : undefined} />
            </button>
            <button type="button" className="btn-secondary rep-btn" onClick={() => exportCsv(null)} disabled={!doc || exporting != null}>
              {exporting === "all" ? <LoaderCircle size={14} className="spin" aria-hidden="true" /> : <Download size={14} aria-hidden="true" />}
              Export CSV
            </button>
            <button type="button" className="btn-secondary rep-btn" onClick={() => window.print()} disabled={!doc}>
              <Printer size={14} aria-hidden="true" /> Print / Save as PDF
            </button>
            {canManage && (
              <>
                <button type="button" className="btn-secondary rep-btn" onClick={() => setEmailing(true)} disabled={!doc}>
                  <Mail size={14} aria-hidden="true" /> Email
                </button>
                <button type="button" className="btn-secondary rep-btn" onClick={() => onSchedule({ reportId: meta.id, period: period.id })}>
                  <CalendarClock size={14} aria-hidden="true" /> Schedule
                </button>
              </>
            )}
          </div>
        )}
      </header>

      {!meta.locked && (
        <div className="rep-bar rep-noprint">
          <PeriodPicker periods={periods} value={period} onChange={onPeriod} timeZone={zone} range={doc?.period ?? null} applyLabel="Run" busy={busy} />
        </div>
      )}

      <div className="rep-body" aria-busy={busy}>
        <p className="rep-sr" aria-live="polite">
          {busy ? `Running ${meta.title}…` : doc ? `${meta.title} for ${words}. ${doc.summary ?? ""}` : ""}
        </p>
        {meta.locked ? (
          <Notice tone="warn" icon={Lock} title="You can't run this report.">
            {lockedWords(meta.lockedReason)}, as well as Audit & logs. A Global Administrator can grant it in Access management.
          </Notice>
        ) : (
          <>
            {doc && (
              <div className={`rep-meta${busy ? " is-busy" : ""}`}>
                <p className="rep-meta-period">
                  <strong>{doc.period?.id === "custom" ? "Chosen dates" : words.replace(/^\w/, (c) => c.toUpperCase())}</strong>
                  <span>
                    {whenText(doc.period?.from, timeZone)} – {whenText(doc.period?.to, timeZone)} ({tz})
                  </span>
                  {doc.period?.previous?.from && (
                    <span className="rep-meta-prev" title={`${whenText(doc.period.previous.from, timeZone)} – ${whenText(doc.period.previous.to, timeZone)}`}>
                      compared with {doc.period.previous.label || `${whenText(doc.period.previous.from, timeZone)} – ${whenText(doc.period.previous.to, timeZone)}`}
                    </span>
                  )}
                </p>
                <p className="rep-meta-run">
                  {busy && <LoaderCircle size={13} className="spin" aria-hidden="true" />}
                  {busy ? "Running the report for the new period…" : generated}
                </p>
              </div>
            )}

            {(report.error || exportError || doc?.degraded || doc?.note) && (
              <div className="rep-notices">
                {report.error && (
                  <Notice
                    tone="bad"
                    title="The report could not be run."
                    action={
                      <button type="button" className="btn-secondary rep-btn" onClick={report.refresh}>
                        <RefreshCw size={14} aria-hidden="true" /> Try again
                      </button>
                    }
                  >
                    {report.error.message}
                  </Notice>
                )}
                {exportError && <Notice tone="bad" title="The CSV could not be exported.">{exportError.message}</Notice>}
                {doc?.degraded && (
                  <Notice tone="warn" title="Part of this report could not be read.">
                    {doc.degraded}
                  </Notice>
                )}
                {doc?.note && (
                  <Notice tone="info" icon={Info}>
                    {doc.note}
                  </Notice>
                )}
              </div>
            )}

            {!doc && busy && <ReportSkeleton />}

            {doc && (
              <div className={`rep-doc${busy ? " is-busy" : ""}`}>
                {doc.summary && <p className="rep-summary">{doc.summary}</p>}

                {kpis.length > 0 && (
                  <section className="rep-section" aria-label="Key figures">
                    <div className="rep-kpis" style={kpiColumns(kpis.length)}>
                      {kpis.map((k) => (
                        <Kpi key={k.id} kpi={k} currency={doc.currency} />
                      ))}
                    </div>
                  </section>
                )}

                <Findings findings={doc.findings ?? []} onDrill={onDrill} onNavigate={onNavigate} />

                {charts.length > 0 && (
                  <div className="rep-charts">
                    {charts.map((c) => (
                      <ReportChart key={c.id} chart={c} timeZone={timeZone} currency={doc.currency} wide={c.kind !== "timeline" && loneBars === c.id} />
                    ))}
                  </div>
                )}

                {tables.length > 0 && (
                  <div className="rep-tables">
                    {tables.map((t) => (
                      <ReportTable key={t.id} table={t} timeZone={timeZone} currency={doc.currency} onDrill={onDrill} onExport={() => exportCsv(t.id)} exporting={exporting === t.id} />
                    ))}
                  </div>
                )}

                {doc.links?.length > 0 && (
                  <nav className="rep-links rep-noprint" aria-label="Related pages">
                    <span>Related</span>
                    {doc.links.map((l) => (
                      <button key={`${l.view}:${l.section ?? ""}`} type="button" className="link-button" onClick={() => onNavigate(l.view, l.section ?? null)}>
                        {l.label} <ArrowUpRight size={13} aria-hidden="true" />
                      </button>
                    ))}
                  </nav>
                )}

                <p className="rep-print-foot">
                  {meta.title} · {generated} · Times are {timeZone} ({tz}).
                </p>
              </div>
            )}
          </>
        )}
      </div>
      {emailing && doc && <EmailDialog report={meta} query={query} periodLabel={doc.period?.label ? doc.period.label.replace(/^\w/, (c) => c.toLowerCase()) : null} onClose={() => setEmailing(false)} />}
    </div>
  );
}
