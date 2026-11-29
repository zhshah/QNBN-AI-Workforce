import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { AlarmClock, BellRing, Bot, ChartNoAxesCombined, Gauge, MessageSquareReply, RefreshCw, Timer } from "lucide-react";
import { casesApi } from "./casesApi.js";
import { day, Empty, hours, KIND, OrgMark, PersonMark, RoleTag, useLiveReload } from "./casesKit.jsx";

const RANGES = [
  { id: "7d", label: "7 days", days: 7 },
  { id: "30d", label: "30 days", days: 30 },
  { id: "90d", label: "90 days", days: 90 },
];
const toneOf = (pct) => (pct == null ? "muted" : pct >= 90 ? "ok" : pct >= 75 ? "warn" : "bad");
const num = (n) => (Number.isFinite(Number(n)) ? Number(n).toLocaleString("en-US") : "–");
const pctText = (n) => (Number.isFinite(Number(n)) ? Math.round(Number(n)) : null);

function Stat({ icon: Icon, label, value, unit = null, sub, tone = "accent" }) {
  return (
    <div className={`cas-kpi is-static is-${tone}`} role="group" aria-label={label}>
      <span className="cas-kpi-label">
        <span className="cas-kpi-icon">
          <Icon size={14} aria-hidden="true" />
        </span>
        {label}
      </span>
      <strong className="cas-kpi-value">
        {value ?? "–"}
        {unit && value != null && <small>{unit}</small>}
      </strong>
      <span className="cas-kpi-sub">{sub}</span>
    </div>
  );
}

function useWidth() {
  const ref = useRef(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    setWidth(el.clientWidth);
    const observer = new ResizeObserver(([entry]) => setWidth(Math.round(entry.contentRect.width)));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  return [ref, width];
}

function niceMax(v) {
  if (v <= 4) return 4;
  const step = 10 ** Math.floor(Math.log10(v));
  const n = v / step;
  return (n <= 2 ? 2 : n <= 5 ? 5 : 10) * step;
}

/** Cases opened (bars) and closed (the line) each day of the period, with the day under the pointer. */
function Trend({ trend, days }) {
  const gid = `cas-g${useId().replace(/[^a-zA-Z0-9]/g, "")}`;
  const [box, width] = useWidth();
  const [hover, setHover] = useState(null);
  const height = 230;
  const pad = { top: 12, right: 12, bottom: 26, left: 32 };
  const w = Math.max(0, width - pad.left - pad.right);
  const h = height - pad.top - pad.bottom;
  const max = niceMax(Math.max(1, ...trend.map((d) => Math.max(d.opened ?? 0, d.closed ?? 0))));
  const band = trend.length ? w / trend.length : 0;
  const x = (i) => pad.left + band * i + band / 2;
  const y = (v) => pad.top + h - (v / max) * h;
  const barW = Math.max(2, Math.min(26, band * 0.56));
  const line = trend.map((d, i) => `${i ? "L" : "M"}${x(i).toFixed(1)} ${y(d.closed ?? 0).toFixed(1)}`).join(" ");
  const every = days <= 7 ? 1 : days <= 30 ? 5 : 15;
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((f) => Math.round(max * f));
  const opened = trend.reduce((n, d) => n + (d.opened ?? 0), 0);
  const closed = trend.reduce((n, d) => n + (d.closed ?? 0), 0);
  const label = (iso) => (days <= 7 ? day(iso).split(" ")[0] : day(iso).split(" ").slice(1).join(" "));
  const pick = (e) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const i = Math.floor((e.clientX - rect.left - pad.left) / band);
    setHover(i >= 0 && i < trend.length ? i : null);
  };
  const tip = hover != null ? trend[hover] : null;
  return (
    <div className="cas-trend-box" ref={box}>
      {width > 0 && trend.length > 0 && (
        <svg width={width} height={height} role="img" aria-label={`${opened} cases opened and ${closed} closed in ${days} days`} onPointerMove={pick} onPointerLeave={() => setHover(null)}>
          <defs>
            <linearGradient id={gid} x1="0" x2="0" y1="0" y2="1">
              <stop offset="0" style={{ stopColor: "var(--cas-c1)" }} />
              <stop offset="1" style={{ stopColor: "var(--cas-c1)", stopOpacity: 0.62 }} />
            </linearGradient>
          </defs>
          {ticks.map((t) => (
            <g key={t} className="cas-axis">
              <line x1={pad.left} x2={pad.left + w} y1={y(t)} y2={y(t)} />
              <text x={pad.left - 8} y={y(t)} dy="0.32em" textAnchor="end">
                {t}
              </text>
            </g>
          ))}
          {hover != null && <rect className="cas-trend-hover" x={pad.left + band * hover} y={pad.top} width={band} height={h} rx="4" />}
          {trend.map((d, i) => {
            const top = y(d.opened ?? 0);
            const bh = pad.top + h - top;
            return bh > 0 ? <path key={d.at} className="cas-trend-bar" fill={`url(#${gid})`} d={`M${x(i) - barW / 2} ${pad.top + h}V${top + Math.min(3, bh)}q0 -3 3 -3h${barW - 6}q3 0 3 3V${pad.top + h}Z`} /> : null;
          })}
          <path className="cas-trend-glow" d={line} />
          <path className="cas-trend-line" d={line} />
          {days <= 30 && trend.map((d, i) => <circle key={d.at} className="cas-trend-dot" cx={x(i)} cy={y(d.closed ?? 0)} r={hover === i ? 4 : 2.4} />)}
          {trend.map((d, i) =>
            i % every === 0 || i === trend.length - 1 ? (
              <text key={d.at} className="cas-axis-x" x={x(i)} y={height - 8} textAnchor="middle">
                {i === trend.length - 1 && days > 7 ? "Today" : label(d.at)}
              </text>
            ) : null,
          )}
        </svg>
      )}
      {tip && (
        <div className="cas-tip" style={{ left: Math.min(Math.max(x(hover), 70), width - 70) }}>
          <b>{day(tip.at)}</b>
          <span>
            <i className="is-c1" /> {tip.opened ?? 0} opened
          </span>
          <span>
            <i className="is-c2" /> {tip.closed ?? 0} closed
          </span>
        </div>
      )}
      <table className="cas-sr">
        <caption>Cases opened and closed each day</caption>
        <thead>
          <tr>
            <th scope="col">Day</th>
            <th scope="col">Opened</th>
            <th scope="col">Closed</th>
          </tr>
        </thead>
        <tbody>
          {trend.map((d) => (
            <tr key={d.at}>
              <th scope="row">{day(d.at)}</th>
              <td>{d.opened ?? 0}</td>
              <td>{d.closed ?? 0}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Bar({ pct }) {
  const p = pctText(pct);
  return (
    <span className={`cas-bar is-${toneOf(p)}`}>
      <span className="cas-bar-track" aria-hidden="true">
        <i style={{ width: `${Math.max(0, Math.min(100, p ?? 0))}%` }} />
      </span>
      <b>{p == null ? "–" : `${p}%`}</b>
    </span>
  );
}

const PARTY_SORTS = {
  commitments: (a, b) => (b.commitments ?? 0) - (a.commitments ?? 0),
  onTime: (a, b) => (a.onTimePct ?? 101) - (b.onTimePct ?? 101),
  reply: (a, b) => (b.avgReplyHours ?? -1) - (a.avgReplyHours ?? -1),
  overdue: (a, b) => (b.overdue ?? 0) - (a.overdue ?? 0),
};

function Scorecard({ rows, team }) {
  const [sort, setSort] = useState("commitments");
  const sorted = useMemo(() => [...rows].sort((a, b) => PARTY_SORTS[sort](a, b) || (b.commitments ?? 0) - (a.commitments ?? 0)), [rows, sort]);
  const head = (id, label, title) => (
    <th scope="col" aria-sort={sort === id ? "descending" : "none"} className="is-num">
      <button type="button" onClick={() => setSort(id)} title={title}>
        {label}
      </button>
    </th>
  );
  return (
    <div className="cas-table-wrap is-auto">
      <table className="cas-table is-score">
        <thead>
          <tr>
            <th scope="col">Party</th>
            {head("commitments", "Commitments", "Most commitments first")}
            {head("onTime", "On time", "Least on time first")}
            {head("reply", "Average reply", "Slowest to reply first")}
            {head("overdue", "Overdue now", "Most overdue first")}
          </tr>
        </thead>
        <tbody>
          {sorted.map((r) => {
            const reply = hours(r.avgReplyHours);
            return (
              <tr key={`${r.role}-${r.org}`}>
                <td>
                  <span className="cas-cell-who">
                    {r.role === "internal" ? <PersonMark who={{ kind: "person", name: r.org }} team={team} size={26} /> : <OrgMark name={r.org} size={26} />}
                    <span>
                      <b>{r.role === "internal" ? "Our people" : r.org}</b>
                      <RoleTag role={r.role} />
                    </span>
                  </span>
                </td>
                <td className="is-num">{num(r.commitments)}</td>
                <td className="is-num">
                  <Bar pct={r.onTimePct} />
                </td>
                <td className="is-num">
                  {reply.value}
                  <small> {reply.unit}</small>
                </td>
                <td className={`is-num${r.overdue ? " is-bad" : " cas-muted"}`}>{num(r.overdue)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/** How the work went: on time, cycle time, chasing and replies, the parties' scorecard, by kind, and the trend. */
export default function Performance({ team }) {
  const [range, setRange] = useState("30d");
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(true);
  const seq = useRef(0);
  const load = useCallback(async () => {
    const n = ++seq.current;
    setLoading(true);
    try {
      const result = await casesApi.performance(range);
      if (n === seq.current) {
        setData(result);
        setError(null);
      }
    } catch (e) {
      if (n === seq.current) setError(e);
    } finally {
      if (n === seq.current) setLoading(false);
    }
  }, [range]);
  useEffect(() => {
    load();
  }, [load]);
  useLiveReload(load, 120_000);
  const days = RANGES.find((r) => r.id === range)?.days ?? 30;
  const k = data?.kpis ?? {};
  const cycle = hours(k.avgCycleHours);
  const onTime = pctText(k.onTimePct);
  const byKind = data?.byKind ?? [];
  const maxClosed = Math.max(1, ...byKind.map((r) => r.closed ?? 0));

  return (
    <div className={`cas-perf${loading && data ? " is-refreshing" : ""}`}>
      <div className="cas-perf-bar">
        <p>On time, how fast every party replies, and how much the AI workforce saw through on its own.</p>
        <div className="cas-seg" role="radiogroup" aria-label="Period">
          {RANGES.map((r) => (
            <button key={r.id} type="button" role="radio" aria-checked={range === r.id} onClick={() => setRange(r.id)}>
              {r.label}
            </button>
          ))}
        </div>
      </div>
      {!data ? (
        error ? (
          <Empty
            icon={ChartNoAxesCombined}
            title={error.status === 404 ? "Performance isn't available on this server yet" : "The figures could not be read"}
            action={
              <button type="button" className="btn-secondary" onClick={load}>
                <RefreshCw size={14} aria-hidden="true" /> Try again
              </button>
            }
          >
            {error.status === 404 ? null : error.message}
          </Empty>
        ) : (
          <div className="cas-kpis is-loading" aria-busy="true">
            {Array.from({ length: 6 }, (_, i) => (
              <div key={i} className="cas-kpi is-static is-ghost" />
            ))}
          </div>
        )
      ) : (
        <>
          <div className="cas-kpis">
            <Stat icon={Gauge} label="On time" value={onTime} unit="%" tone={toneOf(onTime)} sub={`of ${num(k.closed)} cases closed`} />
            <Stat icon={Timer} label="Average cycle time" value={cycle.value} unit={cycle.unit} sub="from opened to closed" />
            <Stat icon={AlarmClock} label="Overdue commitments" value={num(k.overdueCommitments)} tone={k.overdueCommitments ? "bad" : "ok"} sub={`across ${num(k.open)} open cases`} />
            <Stat icon={BellRing} label="Chases sent" value={num(k.chasesSent)} sub="reminders the AI sent" />
            <Stat icon={MessageSquareReply} label="Replies captured" value={num(k.repliesCaptured)} sub="matched to their case" />
            <Stat icon={Bot} label="Closed without a person" value={pctText(k.autoClosedPct)} unit="%" tone="ai" sub="verified and closed by the AI" />
          </div>
          <div className="cas-perf-grid">
            <section className="cas-panel-card cas-trend" aria-labelledby="cas-trend-h">
              <header className="cas-card-head">
                <div className="cas-card-title">
                  <h3 id="cas-trend-h">Opened and closed</h3>
                  <p>Each day of the last {days} days</p>
                </div>
                <span className="cas-legend">
                  <span>
                    <i className="is-c1" /> Opened
                  </span>
                  <span>
                    <i className="is-c2 is-line" /> Closed
                  </span>
                </span>
              </header>
              <Trend trend={data.trend ?? []} days={days} />
            </section>
            <section className="cas-panel-card cas-bykind" aria-labelledby="cas-kind-h">
              <header className="cas-card-head">
                <div className="cas-card-title">
                  <h3 id="cas-kind-h">By kind</h3>
                  <p>Closed in the period, on time and how long they took</p>
                </div>
              </header>
              {byKind.length ? (
                <ul className="cas-kind-rows">
                  {byKind.map((r) => {
                    const K = KIND[r.kind] ?? KIND.other;
                    const Icon = K.icon;
                    const t = hours(r.avgCycleHours);
                    return (
                      <li key={r.kind}>
                        <span className="cas-kind-name">
                          <span className="cas-kpi-icon">
                            <Icon size={14} aria-hidden="true" />
                          </span>
                          <b>{K.label}</b>
                        </span>
                        <span className="cas-kind-closed" title={`${r.closed} closed`}>
                          <span className="cas-kind-track" aria-hidden="true">
                            <i style={{ width: `${((r.closed ?? 0) / maxClosed) * 100}%` }} />
                          </span>
                          <b>{num(r.closed)}</b>
                        </span>
                        <Bar pct={r.onTimePct} />
                        <span className="cas-kind-cycle">
                          {t.value}
                          <small> {t.unit}</small>
                        </span>
                      </li>
                    );
                  })}
                </ul>
              ) : (
                <p className="cas-quiet">No case closed in this period.</p>
              )}
            </section>
          </div>
          <section className="cas-panel-card cas-score" aria-labelledby="cas-score-h">
            <header className="cas-card-head">
              <div className="cas-card-title">
                <h3 id="cas-score-h">By party</h3>
                <p>The scorecard of every customer, partner, supplier and authority the cases worked with</p>
              </div>
            </header>
            {data.byParty?.length ? <Scorecard rows={data.byParty} team={team} /> : <p className="cas-quiet">No commitments in this period.</p>}
          </section>
        </>
      )}
    </div>
  );
}
