import { useEffect, useMemo, useRef, useState } from "react";
import { Activity, Braces, Database, Download, Gauge, LayoutDashboard, LayoutGrid, Layers, Play, Radio, RefreshCw, ScrollText, SquareFunction, SquareTerminal, Table2, TableProperties, Waves } from "lucide-react";
import { api } from "../../api.js";
import { autoVisual, Chart, DataTable, XYChart } from "./charts.jsx";
import { ago, clock, Cmd, compact, downloadCsv, ErrorNote, fmt, KqlBlock, Loading, PageTitle, Seg, useFab, words } from "./fabKit.jsx";
import { sampleQueries } from "./samples.js";

// The tables by what they hold (anything new lands in "Other").
const TABLE_GROUPS = [
  { label: "Guests and revenue", tables: ["Bookings", "FolioPostings", "GuestFeedback", "CheckIns", "DailyKpis"] },
  { label: "Operations and people", tables: ["Housekeeping", "Workforce", "Procurement"] },
  { label: "AI agents", tables: ["Missions", "MissionEvents", "Conversations", "Messages", "Decisions", "ValueEvents", "AiUsage", "IntegrationEvents"] },
  { label: "Building (IoT)", tables: ["Telemetry", "PlantState", "Detections", "FleetHealth", "Assets"] },
];

/** The editor's text survives a switch of tabs (and a table's "Query in the KQL editor" sets it). */
export const editor = { kql: null, result: null, error: null, ran: null };

const spark = (points) => points.map((p) => ({ Minute: p.at, Rows: p.rows }));

/** The workspace: its items, every table with its rows and last ingestion, and the rows arriving per minute. */
export function Workspace({ ws, links, onTable, onSection }) {
  const data = ws.data;
  const totals = data?.totals;
  const items = [
    { name: data?.database ?? "HotelOps", type: "Eventhouse", icon: Database, text: `The hotel's real-time store: ${totals ? `${totals.tables} tables, ${compact(totals.rows)} rows` : "tables and history"}`, href: links?.eventhouse },
    { name: data?.database ?? "HotelOps", type: "KQL database", icon: Layers, text: "Tables, the Hotel…() timeline functions and streaming ingestion", href: links?.database, go: "explore" },
    { name: "Hotel operations · live", type: "Real-Time Dashboard", icon: LayoutDashboard, text: "Live tiles over the same KQL, in the Fabric portal", href: links?.dashboard },
    { name: "Hotel analytics", type: "KQL queryset", icon: ScrollText, text: "Saved KQL; the KQL editor here runs the same read-only queries", href: links?.queryset, go: "query" },
    { name: "Agentic hotel reports", type: "Reports (this app)", icon: LayoutGrid, text: "22 reports by audience, AI summaries and reports built with AI", go: "reports" },
  ];
  return (
    <div className="fab-page">
      <PageTitle title={data?.workspace?.name ?? "Workspace"} icon={LayoutGrid} sub="Microsoft Fabric workspace · Real-Time Intelligence. Every booking, folio posting, mission, conversation and sensor reading the agents touch streams into the Eventhouse.">
        <Cmd icon={RefreshCw} onClick={ws.reload} busy={ws.loading} title="Read the workspace again">
          Refresh
        </Cmd>
      </PageTitle>
      {ws.error && !data && <ErrorNote text={ws.error} onRetry={ws.reload} />}
      {!data && !ws.error && <Loading />}
      {data && (
        <>
          <section className="fab-tiles" aria-label="Workspace figures">
            <Stat label="Tables" value={fmt(totals.tables, "int")} sub={`${data.functions.length} timeline functions`} />
            <Stat label="Rows in the Eventhouse" value={compact(totals.rows)} sub={`${compact(totals.history)} history · ${compact(totals.live)} live`} />
            <Stat label="Live rows in the last hour" value={fmt(totals.lastHour, "int")} sub="streamed as things happen" />
            <Stat label="Live rows per minute now" value={fmt(Math.round(data.nowPerMinute ?? 0), "int")} sub="last 5 minutes" />
            <Stat label="Streamed by this app today" value={fmt(data.stream?.today?.rows ?? 0, "int")} sub={data.stream?.lastAt ? `last batch ${ago(data.stream.lastAt)}` : "no batch yet"} />
            <Stat label="OneLake availability" value={data.oneLake?.known ? (data.oneLake.tables ? `${data.oneLake.tables} tables` : "Off") : "–"} sub={data.oneLake?.known ? "Delta in OneLake for Power BI" : "policy not readable here"} />
          </section>
          <div className="fab-two">
            <section className="fab-panel">
              <header className="fab-panel-head">Items in this workspace</header>
              <table className="fab-table fab-items">
                <thead>
                  <tr>
                    <th>Name</th>
                    <th>Type</th>
                    <th className="fab-hide-narrow">Description</th>
                    <th aria-label="Open" />
                  </tr>
                </thead>
                <tbody>
                  {items.map((i) => (
                    <tr key={i.type}>
                      <td>
                        <span className="fab-item-name">
                          <i.icon size={16} aria-hidden="true" />
                          {i.go ? (
                            <button type="button" className="fab-link" onClick={() => onSection(i.go)}>
                              {i.name}
                            </button>
                          ) : (
                            i.name
                          )}
                        </span>
                      </td>
                      <td>{i.type}</td>
                      <td className="fab-hide-narrow fab-muted">{i.text}</td>
                      <td className="is-num">
                        {i.href && (
                          <a className="fab-link" href={i.href} target="_blank" rel="noreferrer" title={`Open ${i.type} in the Fabric portal`}>
                            Open
                          </a>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
            <section className="fab-panel">
              <header className="fab-panel-head">
                Live rows arriving per minute <span>last 30 minutes · all tables</span>
              </header>
              <XYChart v={{ id: "rpm", title: "Rows per minute", type: "column", x: "Minute", y: ["Rows"], format: "int" }} rows={spark(data.perMinute ?? [])} kind="column" height={170} />
              <p className="fab-panel-foot">
                {data.capacity ? `Capacity ${[data.capacity.sku, data.capacity.region, data.capacity.state].filter(Boolean).join(" · ")} · ` : ""}database {data.database}
              </p>
            </section>
          </div>
          <section className="fab-panel">
            <header className="fab-panel-head">
              Tables <span>{data.stale ? "last good read · " : ""}rows counted {ago(data.at)}</span>
            </header>
            <table className="fab-table fab-tables">
              <thead>
                <tr>
                  <th>Table</th>
                  <th className="fab-hide-narrow">What it holds</th>
                  <th className="is-num">Rows</th>
                  <th className="is-num">Live</th>
                  <th className="is-num">Live, last hour</th>
                  <th>Last ingestion</th>
                  <th className="fab-hide-narrow">Function</th>
                </tr>
              </thead>
              <tbody>
                {data.tables.map((t) => (
                  <tr key={t.name}>
                    <td>
                      <button type="button" className="fab-link fab-table-name" onClick={() => onTable(t.name)}>
                        <Table2 size={14} aria-hidden="true" />
                        {t.name}
                      </button>
                    </td>
                    <td className="fab-hide-narrow fab-muted fab-clip">{t.doc}</td>
                    <td className="is-num">{fmt(t.rows, "int")}</td>
                    <td className="is-num">{fmt(t.live, "int")}</td>
                    <td className="is-num">{fmt(t.lastHour, "int")}</td>
                    <td>{t.lastIngest ? ago(t.lastIngest) : "–"}</td>
                    <td className="fab-hide-narrow">{t.fn ? <code>{t.fn}()</code> : "–"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        </>
      )}
    </div>
  );
}

function Stat({ label, value, sub }) {
  return (
    <div className="fab-tile">
      <span className="fab-tile-label">{label}</span>
      <span className="fab-tile-value">{value}</span>
      {sub && <span className="fab-tile-hint">{sub}</span>}
    </div>
  );
}

/** The data explorer: the tables by subject, then one table's columns, sample rows, rows per day and KQL. */
export function Explore({ table, onTable, onQuery }) {
  const list = useFab("tables", () => api.fabricTables(), { keep: true });
  const names = list.data?.tables.map((t) => t.name) ?? [];
  const current = names.includes(table) ? table : (names.find((n) => n === "FolioPostings") ?? names[0]);
  const detail = useFab(`table:${current}`, () => (current ? api.fabricTable(current) : Promise.resolve(null)), { skip: !current });
  const [tab, setTab] = useState("data");
  const byName = new Map((list.data?.tables ?? []).map((t) => [t.name, t]));
  const grouped = TABLE_GROUPS.map((g) => ({ ...g, tables: g.tables.filter((n) => byName.has(n)) })).filter((g) => g.tables.length);
  const other = names.filter((n) => !TABLE_GROUPS.some((g) => g.tables.includes(n)));
  if (other.length) grouped.push({ label: "Other", tables: other });
  const d = detail.data;
  const t = byName.get(current);
  return (
    <div className="fab-page fab-explore">
      <PageTitle title="Explore data" icon={Database} sub={`The KQL database ${list.data?.database ?? ""}: every table the agents write, each with a timeline function (history up to yesterday + today's live rows).`} />
      {list.error && !list.data && <ErrorNote text={list.error} onRetry={list.reload} />}
      {!list.data && !list.error && <Loading />}
      {list.data && (
        <div className="fab-explore-body">
          <nav className="fab-tree" aria-label="Tables">
            {grouped.map((g) => (
              <div key={g.label} className="fab-tree-group">
                <span className="fab-tree-title">{g.label}</span>
                {g.tables.map((n) => (
                  <button key={n} type="button" className="fab-tree-item" aria-current={n === current ? "true" : undefined} onClick={() => onTable(n)}>
                    <Table2 size={14} aria-hidden="true" />
                    <span>{n}</span>
                    <small>{compact(byName.get(n).rows)}</small>
                  </button>
                ))}
              </div>
            ))}
            <div className="fab-tree-group">
              <span className="fab-tree-title">Functions</span>
              {list.data.functions.map((f) => (
                <button key={f.name} type="button" className="fab-tree-item" onClick={() => onTable(f.table)} title={f.doc}>
                  <SquareFunction size={14} aria-hidden="true" />
                  <span>{f.name}()</span>
                </button>
              ))}
            </div>
          </nav>
          <section className="fab-panel fab-explore-main">
            {t && (
              <header className="fab-explore-head">
                <div>
                  <h3>
                    <Table2 size={17} aria-hidden="true" /> {t.name}
                    {t.fn && <code>{t.fn}()</code>}
                  </h3>
                  <p>{t.doc}</p>
                  <p className="fab-muted">
                    {fmt(t.rows, "int")} rows · {fmt(t.history, "int")} history · {fmt(t.live, "int")} live · last ingestion {t.lastIngest ? ago(t.lastIngest) : "–"}
                  </p>
                </div>
                <Cmd icon={SquareTerminal} onClick={() => onQuery(`${t.fn ? `${t.fn}()` : t.name}\n| where ${t.time ?? "Timestamp"} > ago(1d)\n| take 100`)} title="Open a query on this table in the KQL editor">
                  Query in the KQL editor
                </Cmd>
              </header>
            )}
            <Seg
              value={tab}
              onChange={setTab}
              label="Table view"
              size="sm"
              options={[
                { value: "data", label: "Data preview" },
                { value: "schema", label: `Schema (${t?.columns.length ?? 0})` },
                { value: "daily", label: "Rows per day" },
                { value: "kql", label: "KQL" },
              ]}
            />
            {detail.error && <ErrorNote text={detail.error} onRetry={detail.reload} />}
            {!d && !detail.error && <Loading text={`Reading ${current}…`} />}
            {d && tab === "data" && (d.rows.length ? <DataTable v={{}} columns={d.columns} rows={d.rows} limit={25} dense /> : <p className="fab-empty">No rows yet.</p>)}
            {d && tab === "schema" && (
              <table className="fab-table">
                <thead>
                  <tr>
                    <th>Column</th>
                    <th>Type</th>
                    <th>In the Eventhouse</th>
                  </tr>
                </thead>
                <tbody>
                  {d.columns.map((c) => (
                    <tr key={c.name}>
                      <td>
                        <code>{c.name}</code>
                      </td>
                      <td>{c.type}</td>
                      <td>{c.present ? "Yes" : "Added by the next setup"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            {d && tab === "daily" && (d.daily.length ? <XYChart v={{ id: "daily", title: "Rows per day", type: "column", x: "Day", y: ["Rows"], format: "int" }} rows={d.daily} kind="column" height={200} /> : <p className="fab-empty">No rows in the last 30 days.</p>)}
            {d && tab === "kql" && (
              <>
                <KqlBlock kql={d.kql.sample} label="Data preview" />
                <KqlBlock kql={d.kql.daily} label="Rows per day" />
              </>
            )}
          </section>
        </div>
      )}
    </div>
  );
}

/** The KQL editor: read-only queries (checked on the server), the first 2,000 rows, a table and a chart. */
export function QueryEditor({ functions, edition }) {
  const samples = sampleQueries(edition);
  const [kql, setKql] = useState(editor.kql ?? samples[0].kql);
  const [state, setState] = useState({ running: false, result: editor.result, error: editor.error, ran: editor.ran });
  const [view, setView] = useState("table");
  const area = useRef(null);
  useEffect(() => {
    editor.kql = kql;
  }, [kql]);
  const run = async () => {
    if (!kql.trim() || state.running) return;
    setState((s) => ({ ...s, running: true, error: null }));
    try {
      const result = await api.fabricQuery(kql);
      Object.assign(editor, { result, error: null, ran: kql });
      setState({ running: false, result, error: null, ran: kql });
    } catch (error) {
      const text = error.status === 400 ? `Not run: ${error.message}` : error.message;
      Object.assign(editor, { result: null, error: text, ran: kql });
      setState({ running: false, result: null, error: text, ran: kql });
    }
  };
  const insert = (text) => {
    const el = area.current;
    if (!el) return setKql((k) => `${k}${text}`);
    const { selectionStart: a, selectionEnd: b } = el;
    const next = `${kql.slice(0, a)}${text}${kql.slice(b)}`;
    setKql(next);
    requestAnimationFrame(() => {
      el.focus();
      el.selectionStart = el.selectionEnd = a + text.length;
    });
  };
  const result = state.result;
  const chart = useMemo(() => autoVisual(result), [result]);
  const columns = (result?.columns ?? []).map((c) => ({ name: c.name, label: c.name }));
  return (
    <div className="fab-page fab-query">
      <PageTitle title="KQL queryset" icon={SquareTerminal} sub="Ask the Eventhouse anything in Kusto Query Language. Read-only: control commands, plugins, other databases and settings are refused; at most 2,000 rows and 30 seconds." />
      <div className="fab-query-body">
        <aside className="fab-tree" aria-label="Starter queries and functions">
          <div className="fab-tree-group">
            <span className="fab-tree-title">Starter queries</span>
            {samples.map((s) => (
              <button key={s.id} type="button" className="fab-tree-item" onClick={() => setKql(s.kql)} aria-current={kql === s.kql ? "true" : undefined}>
                <ScrollText size={14} aria-hidden="true" />
                <span>{s.label}</span>
              </button>
            ))}
          </div>
          <div className="fab-tree-group">
            <span className="fab-tree-title">Functions · click to insert</span>
            {(functions ?? []).map((f) => (
              <button key={f} type="button" className="fab-tree-item" onClick={() => insert(`${f}()`)}>
                <SquareFunction size={14} aria-hidden="true" />
                <span>{f}()</span>
              </button>
            ))}
          </div>
        </aside>
        <section className="fab-panel fab-editor">
          <div className="fab-editor-bar">
            <Cmd icon={Play} onClick={run} busy={state.running} primary title="Run (Ctrl+Enter)">
              Run
            </Cmd>
            <span className="fab-muted">Ctrl+Enter · read-only · max 2,000 rows</span>
          </div>
          <textarea
            ref={area}
            className="fab-code"
            value={kql}
            onChange={(e) => setKql(e.target.value)}
            onKeyDown={(e) => {
              if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
                e.preventDefault();
                run();
              }
            }}
            spellCheck={false}
            aria-label="KQL query"
            rows={8}
          />
          {state.error && <ErrorNote text={state.error} />}
          {result && (
            <div className="fab-result">
              <div className="fab-result-bar">
                <strong>
                  {fmt(result.rows.length, "int")} {result.rows.length === 1 ? "row" : "rows"}
                  {result.truncated ? ` (the first ${fmt(result.maxRows, "int")})` : ""}
                </strong>
                <span className="fab-muted">
                  {result.ms} ms · {result.database}
                </span>
                <Seg
                  value={chart ? view : "table"}
                  onChange={setView}
                  label="Result view"
                  size="sm"
                  options={[
                    { value: "table", label: "Table" },
                    ...(chart ? [{ value: "chart", label: "Chart" }] : []),
                  ]}
                />
                {result.rows.length > 0 && (
                  <Cmd icon={Download} onClick={() => downloadCsv("kql-result.csv", columns, result.rows)} title="Download the rows as CSV">
                    CSV
                  </Cmd>
                )}
              </div>
              {chart && view === "chart" ? <Chart v={chart} /> : result.rows.length ? <DataTable v={{}} columns={result.columns} rows={result.rows} limit={50} dense /> : <p className="fab-empty">The query returned no rows.</p>}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}

// A row of the live feed in a few words (what kind, who, how much).
const SUMMARY = {
  FolioPostings: (r) => [r.Category, r.Outlet, fmt(r.AmountQar, "qar"), r.PostedBy],
  Bookings: (r) => [words(r.Event), r.BookingRef, r.RoomType, r.Channel],
  Procurement: (r) => [r.Kind === "invoice" ? "Invoice" : "Purchase order", r.Supplier, fmt(r.AmountQar, "qar"), words(r.Status)],
  GuestFeedback: (r) => [`CSAT ${r.Csat}/5`, `NPS ${r.Nps}`, r.SurveyChannel, r.RoomType],
  Housekeeping: (r) => [r.TaskType, r.RoomNumber && `room ${r.RoomNumber}`, r.Trigger, r.Attendant],
  Workforce: (r) => [r.Department, r.Shift, `${r.Absent} absent`, r.CoveredStandby ? "covered by the HR agent" : null],
  AiUsage: (r) => [r.Service, `${fmt(r.Requests, "int")} requests`, fmt(r.CostQar, "qar2")],
  Missions: (r) => [r.Label, words(r.Status), r.Title],
  MissionEvents: (r) => [r.Label, r.StepTitle, words(r.StepStatus)],
  Conversations: (r) => [r.Channel, r.Agent, words(r.Outcome), r.Sentiment],
  Messages: (r) => [r.Channel, r.Direction, r.Kind, r.Status],
  Decisions: (r) => [r.Title, r.Mode, r.Category],
  IntegrationEvents: (r) => [r.Service, r.Operation, r.Ok ? "ok" : `HTTP ${r.Status}`, r.DurationMs != null ? `${Math.round(r.DurationMs)} ms` : null],
  ValueEvents: (r) => [r.Label, fmt(r.AmountQar, "qar")],
  Detections: (r) => [r.Title, r.Severity, r.State],
  CheckIns: (r) => [r.Method, words(r.Result), r.RoomType],
};
const skip = new Set(["Timestamp", "Source", "PostingId", "DocumentId", "FeedbackId", "TaskId", "EventId", "ConversationId", "MessageId", "DecisionId", "SignalId"]);
const summaryOf = (table, row) => (SUMMARY[table]?.(row) ?? Object.entries(row).filter(([k, v]) => !skip.has(k) && v !== "" && v != null && typeof v !== "object").slice(0, 4).map(([, v]) => (typeof v === "number" ? fmt(v) : String(v)))).filter(Boolean);

/** The real-time hub: rows per minute, the plant's streams and the latest business rows as they arrive. */
export function Realtime() {
  const rt = useFab("realtime", () => api.fabricRealtime(), { every: 10_000, keep: true });
  const [filter, setFilter] = useState("all");
  const data = rt.data;
  const tables = [...new Set((data?.latest ?? []).map((l) => l.table))];
  const shown = (data?.latest ?? []).filter((l) => filter === "all" || l.table === filter);
  const stream = data?.stream;
  return (
    <div className="fab-page">
      <PageTitle title="Real-time hub" icon={Radio} sub="What is streaming into the Eventhouse now: the app sends each batch every 10 seconds (Kusto streaming ingestion); this page reads it back every 10 seconds.">
        <Cmd icon={RefreshCw} onClick={rt.reload} busy={rt.loading} title="Read again">
          Refresh
        </Cmd>
      </PageTitle>
      {rt.error && !data && <ErrorNote text={rt.error} onRetry={rt.reload} />}
      {!data && !rt.error && <Loading />}
      {data && (
        <>
          <section className="fab-tiles" aria-label="Streaming figures">
            <Stat label="Live rows per minute" value={fmt(Math.round(data.nowPerMinute ?? 0), "int")} sub="last 5 minutes, all tables" />
            <Stat label="Streamed by this app today" value={fmt(stream?.today?.rows ?? 0, "int")} sub={`${Object.keys(stream?.today?.byTable ?? {}).length} tables`} />
            <Stat label="Last batch" value={stream?.lastAt ? ago(stream.lastAt) : "–"} sub={stream?.lastMs != null ? `${stream.lastMs} ms to ingest` : "streaming ingestion"} />
            <Stat label="Waiting to send" value={fmt(stream?.queued ?? 0, "int")} sub={stream?.errors ? `${stream.errors} errors since start` : "no errors"} />
          </section>
          <div className="fab-two">
            <section className="fab-panel">
              <header className="fab-panel-head">
                <Activity size={15} aria-hidden="true" /> Live rows arriving per minute <span>last 30 minutes</span>
              </header>
              <XYChart v={{ id: "rt", title: "Rows per minute", type: "area", x: "Minute", y: ["Rows"], format: "int" }} rows={spark(data.perMinute ?? [])} kind="area" height={180} />
            </section>
            <section className="fab-panel">
              <header className="fab-panel-head">
                <Waves size={15} aria-hidden="true" /> The building's streams <span>last 15 minutes</span>
              </header>
              {data.plant.length ? (
                <ul className="fab-plant">
                  {data.plant.map((p) => (
                    <li key={p.T}>
                      <Gauge size={15} aria-hidden="true" />
                      <strong>{p.T}</strong>
                      <span>{fmt(p.Rows, "int")} rows</span>
                      <small>last {ago(p.Last)}</small>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="fab-empty">No sensor rows in the last 15 minutes (the plant streams while the app runs).</p>
              )}
            </section>
          </div>
          <section className="fab-panel">
            <header className="fab-panel-head">
              <Braces size={15} aria-hidden="true" /> Latest rows <span>business tables · newest first · {ago(data.at)}</span>
            </header>
            <div className="fab-chips" role="group" aria-label="Filter by table">
              {["all", ...tables].map((t) => (
                <button key={t} type="button" className="fab-chip" aria-pressed={filter === t} onClick={() => setFilter(t)}>
                  {t === "all" ? "All tables" : t}
                </button>
              ))}
            </div>
            {shown.length ? (
              <ul className="fab-feed">
                {shown.map((l, i) => (
                  <li key={`${l.at}-${i}`}>
                    <time>{clock(l.at)}</time>
                    <span className="fab-feed-table">
                      <TableProperties size={13} aria-hidden="true" />
                      {l.table}
                    </span>
                    <span className="fab-feed-text">{summaryOf(l.table, l.row).join(" · ")}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="fab-empty">No live business rows in the last 24 hours yet: they arrive as the agents work (missions, conversations, bookings, postings).</p>
            )}
          </section>
        </>
      )}
    </div>
  );
}
