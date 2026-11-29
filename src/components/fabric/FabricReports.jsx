import { useEffect, useMemo, useState } from "react";
import {
  Activity,
  ArrowLeft,
  BadgePercent,
  BedDouble,
  Bot,
  Brain,
  CircleCheck,
  ClipboardCheck,
  Code,
  Construction,
  Cpu,
  DoorOpen,
  Download,
  Gauge,
  Globe,
  HardHat,
  HeartPulse,
  Info,
  Landmark,
  MessagesSquare,
  Plug,
  Printer,
  Radar,
  Receipt,
  RefreshCw,
  RotateCcw,
  Scale,
  Search,
  ShieldCheck,
  Smile,
  Sparkles,
  Split,
  Sunrise,
  Target,
  Timer,
  TrendingUp,
  TriangleAlert,
  Users,
  Utensils,
  WandSparkles,
  Workflow,
  Wrench,
  X,
  Zap,
} from "lucide-react";
import { Chart } from "./charts.jsx";
import { columnLabel, Cmd, downloadCsv, ErrorNote, fmt, KqlBlock, Loading, PageTitle, periodText, Seg, when } from "./fabKit.jsx";

export const REPORT_ICON = { sunrise: Sunrise, landmark: Landmark, target: Target, bed: BedDouble, split: Split, utensils: Utensils, rotate: RotateCcw, scale: Scale, receipt: Receipt, door: DoorOpen, smile: Smile, messages: MessagesSquare, workflow: Workflow, sparkles: Sparkles, wrench: Wrench, zap: Zap, bot: Bot, brain: Brain, plug: Plug, cpu: Cpu, radar: Radar, users: Users, activity: Activity, "shield-check": ShieldCheck, "badge-percent": BadgePercent, construction: Construction, "trending-up": TrendingUp, "hard-hat": HardHat, timer: Timer, gauge: Gauge, globe: Globe, "heart-pulse": HeartPulse, "clipboard-check": ClipboardCheck };
export const PERIOD_OPTIONS = [
  { value: 7, label: "7 days", title: "The last 7 complete days" },
  { value: 30, label: "30 days", title: "The last 30 complete days" },
  { value: 90, label: "90 days", title: "The last 90 complete days (the whole record)" },
];

/** The report catalogue by audience, with a search and the reports built with AI. */
export function ReportGallery({ catalogue, mine, onOpen, onOpenSaved, onBuild, edition }) {
  const [q, setQ] = useState("");
  const fold = (s) => String(s ?? "").toLowerCase();
  const match = (r) => !q.trim() || q.trim().toLowerCase().split(/\s+/).every((t) => fold(`${r.title} ${r.audience} ${r.summary} ${r.tiles?.join(" ")}`).includes(t));
  const byId = useMemo(() => new Map((catalogue?.reports ?? []).map((r) => [r.id, r])), [catalogue]);
  const groups = (catalogue?.groups ?? []).map((g) => ({ ...g, items: g.reports.map((id) => byId.get(id)).filter((r) => r && match(r)) })).filter((g) => g.items.length);
  const total = catalogue?.reports?.length ?? 0;
  return (
    <div className="fab-page">
      <PageTitle title="Reports" icon={Landmark} sub={`${total} reports for every audience, read live from the Eventhouse. Each visual shows the KQL behind it; value figures follow the same value rules as every other screen.`}>
        <Cmd icon={WandSparkles} onClick={onBuild} primary>
          Build a report with AI
        </Cmd>
      </PageTitle>
      <div className="fab-gallery-tools">
        <label className="fab-search">
          <Search size={15} aria-hidden="true" />
          <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={edition === "telecom" ? "Find a report: SLA, tickets, orders, revenue, AI cost…" : "Find a report: revenue, NPS, housekeeping, AI cost…"} aria-label="Find a report" />
        </label>
        {mine?.length > 0 && (
          <span className="fab-muted">
            {mine.length} in My reports · {mine.slice(0, 2).map((m, i) => (
              <button key={m.id} type="button" className="fab-link" onClick={() => onOpenSaved(m.id)}>
                {m.title}
                {i < Math.min(mine.length, 2) - 1 ? "," : ""}
              </button>
            ))}
          </span>
        )}
      </div>
      {groups.map((g) => (
        <section key={g.id} className="fab-group">
          <header>
            <h3>{g.label}</h3>
            <p>{g.text}</p>
          </header>
          <div className="fab-cards">
            {g.items.map((r) => {
              const Icon = REPORT_ICON[r.icon] ?? Landmark;
              return (
                <button key={r.id} type="button" className="fab-report-card" onClick={() => onOpen(r.id)}>
                  <span className="fab-report-card-icon">
                    <Icon size={18} aria-hidden="true" />
                  </span>
                  <span className="fab-report-card-body">
                    <strong>{r.title}</strong>
                    <span className="fab-pill">{r.audience}</span>
                    <span className="fab-report-card-text">{r.summary}</span>
                    <span className="fab-report-card-foot">
                      {r.tiles.slice(0, 4).join(" · ")}
                      {r.tiles.length > 4 ? " …" : ""} · {r.visuals.length} visuals
                    </span>
                  </span>
                </button>
              );
            })}
          </div>
        </section>
      ))}
      {!groups.length && <p className="fab-muted">No report matches “{q}”. Try another word, or build one with AI.</p>}
    </div>
  );
}

/** One KPI tile: the value, its change against the previous period (or the period's average) and a note. */
function Tile({ t, compare, days }) {
  const up = t.delta != null && t.delta > 0;
  const flat = t.delta != null && Math.abs(t.delta) < 0.0005;
  const good = t.better === "neutral" || flat ? null : t.better === "down" ? !up : up;
  const against = compare === "average" ? `vs ${days}-day average ${fmt(t.prev, t.format)}` : `vs ${fmt(t.prev, t.format)} the ${days} days before`;
  return (
    <div className={`fab-tile${t.gold ? " is-gold" : ""}`}>
      <span className="fab-tile-label">
        {t.label}
        {t.source === "value" && (
          <span className="fab-tag" title="By the value rules (server/mission-value.js): the same figures as every other screen">
            value rules
          </span>
        )}
      </span>
      <span className="fab-tile-value">{fmt(t.value, t.format)}</span>
      {t.delta != null ? (
        <span className={`fab-tile-delta${good == null ? "" : good ? " is-good" : " is-bad"}`} title={against}>
          {flat ? "=" : up ? "▲" : "▼"} {Math.abs(t.delta * 100).toFixed(1)}%<small>{compare === "average" ? ` vs ${days}-day avg` : ` vs previous ${days} days`}</small>
        </span>
      ) : (
        <span className="fab-tile-delta is-none">{t.source === "value" ? "this period" : compare === "none" ? "the whole record" : t.prev === 0 ? `none the ${days} days before` : "this period"}</span>
      )}
      {t.sub?.value != null && (
        <span className="fab-tile-sub">
          {fmt(t.sub.value, t.sub.format)} {t.sub.label}
        </span>
      )}
      {t.hint && <span className="fab-tile-hint">{t.hint}</span>}
    </div>
  );
}

/** One visual: its chart or table, the KQL behind it (or the value rule) and a CSV of its rows. */
function VisualCard({ v, fileBase, wide }) {
  const [show, setShow] = useState(false);
  const columns = (v.columns ?? []).map((c) => ({ name: c.name, label: columnLabel(c.name, v.labels) }));
  return (
    <article className={`fab-visual${wide ? " is-wide" : ""}`}>
      <header>
        <h3>{v.title}</h3>
        <div className="fab-visual-tools fab-noprint">
          {(v.kql || v.rule) && (
            <button type="button" className="fab-tool" aria-pressed={show} onClick={() => setShow((x) => !x)} title={v.kql ? "Show the KQL behind this visual" : "Show the value rule behind this visual"}>
              {v.kql ? <Code size={14} aria-hidden="true" /> : <Info size={14} aria-hidden="true" />}
              {v.kql ? "KQL" : "Rule"}
            </button>
          )}
          {v.rows?.length > 0 && (
            <button type="button" className="fab-tool" onClick={() => downloadCsv(`${fileBase}-${v.id}.csv`, columns, v.rows)} title="Download these rows as CSV">
              <Download size={14} aria-hidden="true" />
              CSV
            </button>
          )}
        </div>
      </header>
      {v.error ? (
        <ErrorNote text={v.error} />
      ) : v.rows?.length ? (
        <Chart v={v} />
      ) : (
        <p className="fab-empty">{v.empty ?? "No rows in this period."}</p>
      )}
      {v.truncated && <p className="fab-muted">The first {v.rows.length} rows.</p>}
      {show && (v.kql ? <KqlBlock kql={v.kql} label={v.ms != null ? `KQL · ${v.ms} ms` : "KQL"} /> : <p className="fab-rule">{v.rule}</p>)}
    </article>
  );
}

/**
 * Which visuals take the full width: the wide ones (span 2, scorecards), plus a half-width one that would otherwise sit
 * alone in its row (before a wide visual, or last), so the grid never leaves an empty half.
 */
function widths(visuals) {
  const wide = visuals.map((v) => v.span === 2 || v.type === "scorecard");
  let open = -1;
  wide.forEach((w, i) => {
    if (w) {
      if (open >= 0) wide[open] = true;
      open = -1;
    } else open = open >= 0 ? -1 : i;
  });
  if (open >= 0) wide[open] = true;
  return wide;
}

/** "Summarize with AI": a narrative from the report's numbers only, every figure checked against them. */
export function SummaryPanel({ state, onClose, onRetry }) {
  const n = state.data;
  return (
    <section className="fab-ai" aria-live="polite">
      <header>
        <Sparkles size={16} aria-hidden="true" />
        <strong>AI summary</strong>
        <span>{n?.model ? `${n.model} · ` : ""}written from this report's numbers only</span>
        {onClose && (
          <button type="button" className="fab-icon-btn fab-noprint" onClick={onClose} aria-label="Close the AI summary">
            <X size={15} aria-hidden="true" />
          </button>
        )}
      </header>
      {state.loading && <Loading text="Reading the report's numbers and writing the summary…" />}
      {state.error && <ErrorNote text={state.error} onRetry={onRetry} />}
      {n && !n.error && (
        <>
          <p className="fab-ai-headline">{n.headline}</p>
          <div className="fab-ai-cols">
            <div>
              <h4>Highlights</h4>
              <ul>
                {n.highlights.map((h) => (
                  <li key={h}>{h}</li>
                ))}
              </ul>
            </div>
            {n.risks.length > 0 && (
              <div>
                <h4>Watch</h4>
                <ul>
                  {n.risks.map((h) => (
                    <li key={h}>{h}</li>
                  ))}
                </ul>
              </div>
            )}
            <div>
              <h4>Next steps</h4>
              <ul>
                {n.actions.map((h) => (
                  <li key={h}>{h}</li>
                ))}
              </ul>
            </div>
          </div>
          <Grounding g={n.grounding} sources={n.sources} />
        </>
      )}
      {n?.error && <ErrorNote text={n.error} />}
    </section>
  );
}

function Grounding({ g, sources }) {
  if (!g) return null;
  const missed = g.figures.filter((f) => !f.matched).map((f) => f.text);
  const all = g.total > 0 && g.matched === g.total;
  return (
    <footer className="fab-ai-foot">
      <span className={`fab-ground${all ? " is-ok" : g.total ? " is-warn" : ""}`}>
        {all ? <CircleCheck size={14} aria-hidden="true" /> : <TriangleAlert size={14} aria-hidden="true" />}
        {g.total ? (all ? `All ${g.total} figures checked against the report's data` : `${g.matched} of ${g.total} figures found in the report's data · not found: ${missed.join(", ")}`) : "No figures quoted"}
      </span>
      {sources && (
        <span className="fab-muted">
          Sources: {sources.report} · {periodText(sources.period)} · {sources.database} · {sources.queries} KQL {sources.queries === 1 ? "query" : "queries"}
          {sources.valueRules ? " + the value rules" : ""}
        </span>
      )}
    </footer>
  );
}

/**
 * A report: KPI tiles, visuals with their KQL, the period selector, print and CSV, and the AI summary. `narrative`
 * (a report built with AI) shows its summary at once; otherwise `summarize()` asks for one.
 */
export function ReportView({ state, days, onDays, onBack, backLabel = "All reports", summarize, narrative, actions, periodFixed }) {
  const report = state.data;
  const [ai, setAi] = useState({ open: Boolean(narrative), loading: false, data: narrative ?? null, error: null });
  const key = `${report?.id}|${days}`;
  useEffect(() => {
    setAi({ open: Boolean(narrative), loading: false, data: narrative ?? null, error: null });
  }, [key, narrative]);
  const ask = (fresh) => {
    setAi({ open: true, loading: true, data: null, error: null });
    summarize(fresh).then(
      (data) => setAi({ open: true, loading: false, data, error: null }),
      (error) => setAi({ open: true, loading: false, data: null, error: error.message }),
    );
  };
  if (!report) {
    return (
      <div className="fab-page">
        {onBack && (
          <button type="button" className="fab-back fab-noprint" onClick={onBack}>
            <ArrowLeft size={15} aria-hidden="true" /> {backLabel}
          </button>
        )}
        {state.error ? <ErrorNote text={state.error} onRetry={() => state.reload?.()} /> : <Loading text="Running the report's queries on the Eventhouse…" />}
      </div>
    );
  }
  const Icon = REPORT_ICON[report.icon] ?? Landmark;
  const fileBase = `${report.id}-${report.period.days}d-${report.period.to}`;
  const wide = widths(report.visuals);
  return (
    <div className="fab-page fab-report">
      {onBack && (
        <button type="button" className="fab-back fab-noprint" onClick={onBack}>
          <ArrowLeft size={15} aria-hidden="true" /> {backLabel}
        </button>
      )}
      <header className="fab-report-head">
        <span className="fab-report-icon">
          <Icon size={20} aria-hidden="true" />
        </span>
        <div className="fab-report-title">
          <h2>{report.title}</h2>
          <p>
            <span className="fab-pill">{report.audience}</span> {report.summary}
          </p>
        </div>
      </header>
      <div className="fab-report-bar fab-noprint" role="toolbar" aria-label="Report commands">
        {periodFixed ? <span className="fab-muted">{report.period.days} days (chosen when the report was built)</span> : <Seg value={days} options={PERIOD_OPTIONS} onChange={onDays} label="Period" />}
        {state.reload && (
          <Cmd icon={RefreshCw} onClick={state.reload} busy={state.loading} title="Run the queries again on the Eventhouse">
            Refresh
          </Cmd>
        )}
        {summarize && (
          <Cmd icon={Sparkles} onClick={() => ask(ai.data != null)} busy={ai.loading} primary title="A short narrative from this report's numbers, every figure checked against them">
            {ai.data ? "Summarize again" : "Summarize with AI"}
          </Cmd>
        )}
        <Cmd icon={Printer} onClick={() => window.print()} title="Print the report, or save it as PDF">
          Print
        </Cmd>
        {actions}
      </div>
      <p className="fab-report-meta">
        <strong>{periodText(report.period)}</strong> · {report.compare === "average" ? "yesterday against the period's daily average" : report.compare === "none" ? "the whole 90-day record (nothing before it to compare)" : `compared with the ${report.period.days} days before`} · {report.database} · read {when(report.at)} in {(report.ms / 1000).toFixed(1)} s
        {state.loading ? " · refreshing…" : ""}
      </p>
      {ai.open && <SummaryPanel state={ai} onClose={narrative ? null : () => setAi((s) => ({ ...s, open: false }))} onRetry={() => ask(true)} />}
      {report.kpis.error && <ErrorNote text={`The tiles' query failed: ${report.kpis.error}`} />}
      <section className="fab-tiles" aria-label="Key figures">
        {report.kpis.tiles.map((t) => (
          <Tile key={t.key} t={t} compare={report.compare} days={report.period.days} />
        ))}
      </section>
      {report.kpis.kql && (
        <details className="fab-kpi-kql fab-noprint">
          <summary>The KQL behind the tiles</summary>
          <KqlBlock kql={report.kpis.kql} />
        </details>
      )}
      <div className="fab-visuals">
        {report.visuals.map((v, i) => (
          <VisualCard key={v.id} v={v} fileBase={fileBase} wide={wide[i]} />
        ))}
      </div>
      {report.value && !report.value.error && <p className="fab-rule">Value figures: {report.value.note ?? report.value.source} (the value rules in server/mission-value.js, the same as Hotel today and Operations center).</p>}
      <p className="fab-print-foot">
        {report.title} · {periodText(report.period)} · Microsoft Fabric Eventhouse {report.database}
        {report.workspace ? ` · ${report.workspace}` : ""} · printed {when(new Date().toISOString())}
      </p>
    </div>
  );
}
