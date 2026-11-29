import { useMemo, useState } from "react";
import { Activity, Ban, Bot, CheckCheck, CircleCheck, CircleX, Database, FileChartColumn, HardDrive, LayoutDashboard, LoaderCircle, LogIn, RefreshCw, Settings2, ShieldCheck, ShieldX, Users } from "lucide-react";
import { EMPTY_FILTERS, STATS_RANGES, agoOf, auditApi, count, fullDateOf, isoToZoned, plural, shortOf, useAuditLive, useAuditQuery, zoneName } from "./auditApi.js";
import ActivityChart from "./AuditChart.jsx";
import { ActorMark, Head, Notice, OUTCOMES, Segmented, actorKindLabel, categoryIcon } from "./auditKit.jsx";

const HOUR = 3_600_000;
const VERIFY_RANGES = [
  { id: "24h", label: "Last 24 hours", ms: 24 * HOUR },
  { id: "7d", label: "Last 7 days", ms: 7 * 24 * HOUR },
  { id: "30d", label: "Last 30 days", ms: 30 * 24 * HOUR },
  { id: "90d", label: "Last 90 days", ms: 90 * 24 * HOUR },
];
const NONE = { total: 0, success: 0, failure: 0, denied: 0, info: 0 };
const PARTS = [
  ["success", "succeeded"],
  ["failure", "failed"],
  ["denied", "refused"],
  ["info", "info"],
];

/** "2 failed · 1 refused", or what all of them did. */
function troubleText(c) {
  const bad = [c.failure ? `${count(c.failure)} failed` : null, c.denied ? `${count(c.denied)} refused` : null].filter(Boolean);
  if (bad.length) return bad.join(" · ");
  return c.total ? "None failed or refused" : "Nothing recorded";
}

const share = (part, whole) => (whole ? `${Math.round((part / whole) * 1000) / 10}% of all events` : "No events");

/** Where the log is kept, how big it is, what waits to be written, the retention and this instance's chain. */
function StoreCard({ status, timeZone, admin, onNavigate }) {
  const s = status.data;
  if (!s) {
    return (
      <section className="aud-card aud-store" aria-busy={!status.error}>
        {status.error ? (
          <Notice
            tone="bad"
            action={
              <button type="button" className="btn-secondary aud-btn" onClick={status.reload}>
                <RefreshCw size={14} aria-hidden="true" /> Try again
              </button>
            }
          >
            Where the log is kept could not be read: {status.error.message}
          </Notice>
        ) : (
          <span className="aud-skel" />
        )}
      </section>
    );
  }
  const sql = s.store === "sql";
  const [tone, word] = sql ? (s.sql?.connected ? ["ok", "Connected"] : s.sql?.error || s.error ? ["bad", "Not reachable"] : ["muted", "Connecting"]) : ["warn", "Local file"];
  return (
    <section className="aud-card aud-store" aria-labelledby="aud-store-title">
      <div className="aud-store-head">
        <span className={`aud-store-icon${sql ? " is-sql" : ""}`}>{sql ? <Database size={20} aria-hidden="true" /> : <HardDrive size={20} aria-hidden="true" />}</span>
        <span className="aud-store-name">
          <small>Kept in</small>
          <strong id="aud-store-title">{sql ? "Azure SQL Database" : "A file on this instance"}</strong>
          <em title={sql ? `${s.sql?.server} / ${s.sql?.database}` : s.file}>{sql ? `${s.table ?? "dbo.AuditLog"} · ${s.sql?.server ?? "—"} / ${s.sql?.database ?? "—"}` : `${s.file} · not in Azure SQL Database`}</em>
        </span>
        <span className={`aud-state is-${tone}`}>
          <i aria-hidden="true" />
          {word}
        </span>
      </div>
      <dl className="aud-facts">
        <div>
          <dt>Entries</dt>
          <dd className="aud-num">{s.total != null ? count(s.total) : "—"}</dd>
        </div>
        <div>
          <dt>Oldest entry</dt>
          <dd>{s.oldest ? fullDateOf(s.oldest, timeZone) : "—"}</dd>
        </div>
        <div>
          <dt>Waiting to be written</dt>
          <dd className={sql && s.error && s.pending ? "aud-num is-warn" : "aud-num"}>{s.pending ? count(s.pending) : "None"}</dd>
        </div>
        <div>
          <dt>Kept for</dt>
          <dd>
            {count(s.retentionDays)} days
            {admin && (
              <button type="button" className="link-button aud-inline-link" onClick={() => onNavigate("admin", "area:audit-logging")}>
                Change
              </button>
            )}
          </dd>
        </div>
        <div className="is-wide">
          <dt>This instance</dt>
          <dd className="aud-instance">
            <code title={s.instance}>{s.instance}</code>
            <span>
              entry <b className="aud-num">{count(s.chain?.seq)}</b> · seal <code title={s.chain?.hash}>{String(s.chain?.hash ?? "").slice(0, 12)}…</code>
            </span>
          </dd>
        </div>
      </dl>
      {sql && s.error && <Notice tone="warn">The database is not taking entries right now ({s.error}). They wait on this instance and go to the database, in order, once it is back.</Notice>}
      {!sql && (
        <p className="aud-note">
          {s.sql?.configured ? `Azure SQL Database is set up (${s.sql.server}), but this instance keeps the log in the file ${s.file} (AUDIT_LOG_STORE=file).` : `No database is set up (SQL_SERVER and SQL_DATABASE): the file ${s.file} is the log itself.`}
        </p>
      )}
      {s.lastPurge && (
        <p className="aud-note">
          Retention ran {agoOf(s.lastPurge.at)}: {s.lastPurge.removed ? `removed ${plural(s.lastPurge.removed, "entry", "entries")} older than ${s.lastPurge.days} days` : `nothing older than ${s.lastPurge.days} days`}.
        </p>
      )}
    </section>
  );
}

/** One verification's verdict, chain by chain (problems first). */
function VerifyResult({ result, timeZone, onFind }) {
  const [all, setAll] = useState(false);
  const chains = useMemo(() => [...result.chains].sort((a, b) => Number(a.ok) - Number(b.ok) || Date.parse(b.last) - Date.parse(a.last)), [result.chains]);
  const shown = all ? chains : chains.slice(0, 4);
  return (
    <div className="aud-result">
      <div className={`aud-verdict is-${result.ok ? "ok" : "bad"}`} role="status">
        {result.ok ? <ShieldCheck size={18} aria-hidden="true" /> : <ShieldX size={18} aria-hidden="true" />}
        <span>
          <strong>{result.ok ? (result.checked ? "Intact: every seal and link checks out" : "Nothing to check in this period") : "A problem was found"}</strong>
          <small>
            {plural(result.checked, "entry", "entries")} in {plural(chains.length, "chain")} · {shortOf(result.from, timeZone)} to {shortOf(result.to, timeZone)}
          </small>
        </span>
      </div>
      {result.capped && <p className="aud-note">The first 100,000 entries of the period were checked: verify a shorter period for the rest.</p>}
      {shown.length > 0 && (
        <ul className="aud-chains">
          {shown.map((c) => (
            <li key={c.instance} className={c.ok ? "is-ok" : "is-bad"}>
              {c.ok ? <CircleCheck size={14} aria-hidden="true" /> : <CircleX size={14} aria-hidden="true" />}
              <span>
                <code title={c.instance}>{c.instance}</code>
                <small>
                  {plural(c.entries, "entry", "entries")} · {shortOf(c.first, timeZone)} to {shortOf(c.last, timeZone)}
                </small>
                {c.problem && (
                  <span className="aud-problem">
                    <b>{c.problem.kind === "missing" ? "Entries missing" : "Entry changed"}</b> {c.problem.text}{" "}
                    <button type="button" className="link-button" onClick={() => onFind(c.problem.entryId)}>
                      Show the entry
                    </button>
                  </span>
                )}
              </span>
            </li>
          ))}
        </ul>
      )}
      {chains.length > 4 && (
        <button type="button" className="link-button aud-more" onClick={() => setAll((v) => !v)} aria-expanded={all}>
          {all ? "Show fewer" : `Show all ${chains.length} chains`}
        </button>
      )}
    </div>
  );
}

/** Verify integrity: every seal and link of a period, per instance of the app. */
function IntegrityCard({ status, timeZone, onFind }) {
  const [range, setRange] = useState("7d");
  const [run, setRun] = useState({ busy: false, result: null, error: null });
  const last = status.data?.lastVerify ?? null;
  const verify = async () => {
    setRun({ busy: true, result: null, error: null });
    try {
      const period = VERIFY_RANGES.find((r) => r.id === range) ?? VERIFY_RANGES[1];
      const result = await auditApi.verify({ from: new Date(Date.now() - period.ms).toISOString() });
      setRun({ busy: false, result, error: null });
    } catch (error) {
      setRun({ busy: false, result: null, error });
    }
    status.reload();
  };
  const verdict = run.result ?? last;
  return (
    <section className="aud-card aud-integrity" aria-labelledby="aud-integrity-title">
      <div className="aud-card-head">
        <span className="aud-ico">
          <ShieldCheck size={16} aria-hidden="true" />
        </span>
        <h3 id="aud-integrity-title">Integrity</h3>
        <span className={`aud-state is-${verdict ? (verdict.ok ? "ok" : "bad") : "muted"}`}>
          <i aria-hidden="true" />
          {verdict ? (verdict.ok ? "Intact" : "Problem found") : "Not verified yet"}
        </span>
      </div>
      <p className="aud-note is-first">Each entry is sealed with a SHA-256 hash of its contents and of the entry before it, one chain per instance of the app: an entry changed or removed later shows here.</p>
      <div className="aud-verify">
        <label className="aud-field aud-field-select">
          <span className="aud-field-label">Check</span>
          <select value={range} onChange={(e) => setRange(e.target.value)} disabled={run.busy}>
            {VERIFY_RANGES.map((r) => (
              <option key={r.id} value={r.id}>
                {r.label}
              </option>
            ))}
          </select>
        </label>
        <button type="button" className="btn-primary aud-btn aud-verify-btn" onClick={verify} disabled={run.busy}>
          {run.busy ? <LoaderCircle size={15} className="spin" aria-hidden="true" /> : <ShieldCheck size={15} aria-hidden="true" />}
          {run.busy ? "Verifying…" : "Verify integrity"}
        </button>
      </div>
      {run.error && <Notice tone="bad">The log could not be verified: {run.error.message}</Notice>}
      {run.result && <VerifyResult result={run.result} timeZone={timeZone} onFind={onFind} />}
      {!run.result && (
        <p className="aud-last">
          {last
            ? `Last verified ${agoOf(last.at)} (${shortOf(last.at, timeZone)}): ${plural(last.checked, "entry", "entries")} from ${shortOf(last.from, timeZone)} to ${shortOf(last.to, timeZone)}, ${last.ok ? "intact" : "with a problem"}.`
            : "Not verified since this instance started."}
        </p>
      )}
    </section>
  );
}

function Kpi({ icon: Icon, label, value, sub, tone = null, onClick }) {
  return (
    <button type="button" className={`aud-kpi${tone ? ` is-${tone}` : ""}`} onClick={onClick}>
      <span className="aud-kpi-label">
        <span className="aud-kpi-icon">
          <Icon size={15} aria-hidden="true" />
        </span>
        {label}
      </span>
      <strong className="aud-kpi-value">{value == null ? "—" : count(value)}</strong>
      <small>{sub}</small>
    </button>
  );
}

function CategoryCard({ category, counts, onOpen }) {
  const Icon = categoryIcon(category.id);
  const c = counts ?? NONE;
  const parts = PARTS.filter(([o]) => c[o]);
  return (
    <button type="button" className="aud-catcard" onClick={onOpen}>
      <span className="aud-catcard-top">
        <span className="aud-ico">
          <Icon size={16} aria-hidden="true" />
        </span>
        <strong>{category.label}</strong>
        <b className="aud-num">{count(c.total)}</b>
      </span>
      <span className="aud-catcard-desc">{category.description}</span>
      <span className="aud-split" aria-hidden="true">
        {parts.map(([o]) => (
          <i key={o} className={`is-${OUTCOMES[o].tone}`} style={{ flexGrow: c[o] }} />
        ))}
      </span>
      <span className="aud-catcard-foot">
        {parts.length
          ? parts.map(([o, word]) => (
              <span key={o} className={`is-${OUTCOMES[o].tone}`}>
                <i aria-hidden="true" />
                {count(c[o])} {word}
              </span>
            ))
          : "Nothing recorded"}
      </span>
    </button>
  );
}

/**
 * The overview: where the log is kept and its integrity, then a period's figures (KPIs, entries over time, the busiest
 * people and agents, each kind of log). Every figure opens the entries behind it. `day` is the page's 24-hour figures.
 */
export default function AuditOverview({ status, day, timeZone, categories, admin, onOpen, onNavigate }) {
  const [range, setRange] = useState("24h");
  const own = useAuditQuery(() => (range === "24h" ? Promise.resolve(null) : auditApi.stats(range)), [range]);
  useAuditLive(() => range !== "24h" && own.reload(), { minMs: 15_000 });
  const stats = range === "24h" ? day : own;
  const data = stats.data;
  const period = STATS_RANGES.find((r) => r.id === range) ?? STATS_RANGES[1];
  const scoped = (patch = {}) => ({ ...EMPTY_FILTERS, range, ...patch });
  const c = (id) => data?.byCategory?.[id] ?? NONE;
  const top = data?.topActors ?? [];
  const most = Math.max(1, ...top.map((a) => a.count));
  return (
    <div className="aud-page">
      <Head
        icon={LayoutDashboard}
        title="Overview"
        actions={
          onNavigate && (
            <button type="button" className="btn-secondary aud-btn" onClick={() => onNavigate("reports", "library")} title="Reports from the audit log and the AI meter: security, access, administration, who did what, AI usage and cost">
              <FileChartColumn size={14} aria-hidden="true" /> Open Reports
            </button>
          )
        }
      >
        Every log of the platform in one place: who signed in, what was refused, every change, what people and AI agents did, and the system itself. Open any figure to read the entries behind it.
      </Head>
      <div className="aud-body">
        <div className="aud-ov-top">
          <StoreCard status={status} timeZone={timeZone} admin={admin} onNavigate={onNavigate} />
          <IntegrityCard status={status} timeZone={timeZone} onFind={(id) => onOpen("all", { ...EMPTY_FILTERS, q: id })} />
        </div>

        <div className="aud-section-head">
          <h3>Activity</h3>
          <p>
            In {period.text}
            {stats.loading && data ? " · reading…" : ""}
          </p>
          <Segmented label="Period" value={range} options={STATS_RANGES.map((r) => ({ value: r.id, label: r.label }))} onChange={setRange} />
        </div>
        {stats.error && (
          <Notice
            tone="bad"
            action={
              <button type="button" className="btn-secondary aud-btn" onClick={stats.reload}>
                <RefreshCw size={14} aria-hidden="true" /> Try again
              </button>
            }
          >
            The figures could not be read: {stats.error.message}
          </Notice>
        )}
        <div className={`aud-kpis${stats.loading && !data ? " is-loading" : ""}`}>
          <Kpi icon={Activity} label="All events" value={data?.total} sub={`In ${period.text}`} onClick={() => onOpen("all", scoped())} />
          <Kpi icon={Ban} label="Refused requests" value={data?.denied} sub={data ? share(data.denied, data.total) : ""} tone={data?.denied ? "warn" : null} onClick={() => onOpen("all", scoped({ outcomes: ["denied"] }))} />
          <Kpi icon={CircleX} label="Failures" value={data?.failures} sub={data ? share(data.failures, data.total) : ""} tone={data?.failures ? "bad" : null} onClick={() => onOpen("all", scoped({ outcomes: ["failure"] }))} />
          <Kpi icon={LogIn} label="Sign-ins & sessions" value={data ? c("signin").total : null} sub={data ? troubleText(c("signin")) : ""} onClick={() => onOpen("signin", scoped())} />
          <Kpi icon={Settings2} label="Administration changes" value={data ? c("admin").total : null} sub={data ? troubleText(c("admin")) : ""} onClick={() => onOpen("admin", scoped())} />
          <Kpi icon={Bot} label="AI agent actions" value={data ? c("agent").total : null} sub={data ? troubleText(c("agent")) : ""} onClick={() => onOpen("agent", scoped())} />
          <Kpi icon={CheckCheck} label="Approvals" value={data ? c("approval").total : null} sub={data ? troubleText(c("approval")) : ""} onClick={() => onOpen("approval", scoped())} />
        </div>

        <div className="aud-ov-mid">
          <section className="aud-card aud-activity" aria-labelledby="aud-activity-title">
            <div className="aud-card-head">
              <span className="aud-ico">
                <Activity size={16} aria-hidden="true" />
              </span>
              <h3 id="aud-activity-title">Entries over time</h3>
              <span className="aud-legend" aria-hidden="true">
                <span>
                  <i className="is-all" /> Entries
                </span>
                <span>
                  <i className="is-bad" /> Failed or refused
                </span>
              </span>
            </div>
            {data ? (
              <ActivityChart
                series={data.series}
                bucket={data.bucket}
                timeZone={timeZone}
                fill
                label={`Entries in ${period.text}, by the ${data.bucket}`}
                empty={`Nothing recorded in ${period.text}.`}
                onPick={({ from, to }) => onOpen("all", { ...EMPTY_FILTERS, range: "custom", from: isoToZoned(from, timeZone), to: isoToZoned(to, timeZone) })}
              />
            ) : (
              <span className="aud-skel is-chart" />
            )}
            <p className="aud-note">
              By the {data?.bucket ?? "hour"} in {timeZone} ({zoneName(timeZone)}). Select a column to read its entries.
            </p>
          </section>
          <section className="aud-card aud-people" aria-labelledby="aud-people-title">
            <div className="aud-card-head">
              <span className="aud-ico">
                <Users size={16} aria-hidden="true" />
              </span>
              <h3 id="aud-people-title">Most active people and agents</h3>
            </div>
            {top.length ? (
              <ol className="aud-actors">
                {top.map((a) => (
                  <li key={`${a.kind}|${a.name}`}>
                    <button type="button" onClick={() => onOpen("all", scoped({ actor: a.name }))} title={`Read ${a.name}'s entries`}>
                      <ActorMark actor={{ kind: a.kind, name: a.name }} size={30} />
                      <span className="aud-actor-text">
                        <strong>{a.name}</strong>
                        <small>{actorKindLabel(a.kind)}</small>
                      </span>
                      <span className="aud-actor-count">
                        <b className="aud-num">{count(a.count)}</b>
                        <span className="aud-actor-bar" aria-hidden="true">
                          <i style={{ width: `${Math.max(4, (a.count / most) * 100)}%` }} />
                        </span>
                      </span>
                    </button>
                  </li>
                ))}
              </ol>
            ) : (
              <p className="aud-empty-line">{data ? `Nobody in ${period.text}: the entries so far are the system's own.` : "Reading…"}</p>
            )}
          </section>
        </div>

        <div className="aud-section-head">
          <h3>Logs by type</h3>
          <p>In {period.text} · open one to read its entries</p>
        </div>
        <div className="aud-cats">
          {categories.map((cat) => (
            <CategoryCard key={cat.id} category={cat} counts={data?.byCategory?.[cat.id]} onOpen={() => onOpen(cat.id, scoped())} />
          ))}
        </div>
      </div>
    </div>
  );
}
