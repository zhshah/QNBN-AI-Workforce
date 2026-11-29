// Foresight: what is likely to happen next, why, what it would cost and the next best action; the goals the agents defend on
// their own (business targets measured every minute, with the interventions that protect them); the forecasts behind it
// with their confidence; the anomalies in what already happened, explained; each client's health; and the models' own
// record. With the autopilot on, the agents act on the likeliest risks themselves, within their permissions and the guardrails.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Activity, BadgeCheck, Bot, Brain, ChartSpline, Crosshair, FlaskConical, Gauge, LoaderCircle, Play, Radar, ScrollText, ShieldCheck, Sparkles, Target, Telescope, TrendingDown, TrendingUp } from "lucide-react";
import { api } from "../../api.js";
import { can, useAccess, visibleTabs } from "../access/accessStore.js";
import Avatar, { agentLook } from "../Avatar.jsx";
import { agentDisplay } from "../agentIdentity.js";
import { Note, useAgentic } from "../agentic/agenticKit.jsx";
import Goals from "../agentic/Goals.jsx";
import { FORESIGHT_TABS } from "../shell/nav.js";
import "../agentic/agentic.css";
import "./foresight.css";

const SEV = { critical: "bad", warning: "warn", watch: "info" };
const qar = (n) => `QAR ${Math.round(n ?? 0).toLocaleString("en-US")}`;
const qarShort = (n) => (Math.abs(n ?? 0) >= 1e6 ? `QAR ${(n / 1e6).toFixed(1)}M` : Math.abs(n ?? 0) >= 1e3 ? `QAR ${Math.round(n / 1e3)}k` : qar(n));
const num = (n, d = 0) => (n == null ? "—" : Number(n).toLocaleString("en-US", { maximumFractionDigits: d, minimumFractionDigits: d }));
const pct = (p) => `${Math.round((p ?? 0) * 100)}%`;
const when = (iso) => {
  const d = new Date(iso);
  const day = (x) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Qatar" }).format(x);
  const time = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Qatar", hour: "2-digit", minute: "2-digit", hour12: false }).format(d);
  if (day(d) === day(new Date())) return `Today ${time}`;
  if (day(d) === day(new Date(Date.now() + 86_400_000))) return `Tomorrow ${time}`;
  const days = Math.round((d - Date.now()) / 86_400_000);
  return days > 6 ? `In ${days} days` : `${new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Qatar", weekday: "short" }).format(d)} ${time}`;
};

function useWidth(fallback = 640) {
  const ref = useRef(null);
  const [width, setWidth] = useState(fallback);
  useEffect(() => {
    if (!ref.current) return undefined;
    const ro = new ResizeObserver(([e]) => setWidth(Math.max(260, Math.round(e.contentRect.width))));
    ro.observe(ref.current);
    return () => ro.disconnect();
  }, []);
  return [ref, width];
}

// ---------- predictions ----------

/**
 * Every prediction as a risk register, ranked by its exposure (how likely × what is at stake): when it is due, how likely
 * it is and the QAR it puts at risk, each on its own bar, the severity as a small marker.
 */
function RiskRegister({ items, selected, onSelect }) {
  const hours = (iso) => Math.max(0, (Date.parse(iso) - Date.now()) / 3_600_000);
  const rows = items.map((p) => ({ p, h: hours(p.at), exposure: (p.probability ?? 0) * (p.impact?.valueQar ?? 0) })).sort((a, b) => b.exposure - a.exposure || a.h - b.h);
  const top = Math.max(1, ...rows.map((r) => r.exposure));
  const due = (h) => (h < 1 ? "Now" : h < 48 ? `${Math.round(h)} h` : `${Math.round(h / 24)} days`);
  return (
    <ul className="fs-register">
      <li className="fs-register-head" aria-hidden="true">
        <span>Expected event</span>
        <span>Due in</span>
        <span>Likelihood</span>
        <span>Exposure</span>
      </li>
      {rows.map(({ p, h, exposure }) => (
        <li key={p.id} className={`tone-${SEV[p.severity]}${selected === p.id ? " is-selected" : ""}`}>
          <button type="button" onClick={() => onSelect(p.id)} title={`${p.title} · ${pct(p.probability)} likely · ${qarShort(p.impact?.valueQar)} at stake`}>
            <span className="fs-register-title">
              <i aria-hidden="true" />
              <span>{p.title}</span>
            </span>
            <span className="fs-register-when">{due(h)}</span>
            <span className="fs-register-bar">
              <span className="fs-register-track">
                <span style={{ width: `${Math.round((p.probability ?? 0) * 100)}%` }} />
              </span>
              <b>{pct(p.probability)}</b>
            </span>
            <span className="fs-register-bar is-exposure">
              <span className="fs-register-track">
                <span style={{ width: `${Math.max(2, (exposure / top) * 100)}%` }} />
              </span>
              <b>{qarShort(exposure)}</b>
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}
function Drivers({ drivers }) {
  return (
    <ul className="fs-drivers">
      {(drivers ?? []).map((d) => (
        <li key={d.label} className={d.effect === "-" ? "is-down" : "is-up"}>
          <span>{d.label}</span>
          <i style={{ width: `${Math.max(6, Math.round((d.weight ?? 0.3) * 100))}%` }} />
        </li>
      ))}
    </ul>
  );
}

function Owner({ agentKey, name, team }) {
  const agent = team?.agents?.find((a) => a.key === agentKey);
  if (!agent) return <span className="fs-owner">{name}</span>;
  return (
    <span className="fs-owner">
      <Avatar look={agentLook(agent)} />
      {agentDisplay(agent).name}
    </span>
  );
}

function PredictionCard({ p, team, onAct, acting, selected, onSelect }) {
  const Icon = p.nba?.kind === "whatif" ? FlaskConical : p.nba?.kind === "orchestrator" ? Sparkles : Play;
  return (
    <article className={`fs-pred tone-${SEV[p.severity]}${selected ? " is-selected" : ""}`} onClick={() => onSelect(p.id)}>
      <header>
        <span className={`aur-badge is-${SEV[p.severity] === "info" ? "ai" : SEV[p.severity]}`}>{p.severity}</span>
        <small>{p.source}</small>
        <time>{when(p.at)}</time>
      </header>
      <h3>{p.title}</h3>
      {p.detail && <p>{p.detail}</p>}
      <div className="fs-pred-figures">
        <span>
          <small>Likelihood</small>
          <b>{pct(p.probability)}</b>
        </span>
        <span>
          <small>At stake</small>
          <b>{p.impact?.valueQar ? qarShort(p.impact.valueQar) : "—"}</b>
        </span>
        <span>
          <small>Confidence</small>
          <b>{pct(p.confidence)}</b>
        </span>
      </div>
      <Drivers drivers={p.drivers} />
      <footer>
        <Owner agentKey={p.owner} name={p.ownerName} team={team} />
        {p.acted ? (
          <span className="aur-badge is-ok">
            <BadgeCheck size={12} /> {p.acted.outcome === "held" ? "Held for a person" : `Acted${p.acted.by ? ` · ${p.acted.by}` : ""}`}
          </span>
        ) : (
          <button
            type="button"
            className="aur-btn is-small"
            disabled={acting === p.id}
            onClick={(e) => {
              e.stopPropagation();
              onAct(p);
            }}
          >
            {acting === p.id ? <LoaderCircle size={13} className="spin" /> : <Icon size={13} />} {p.nba?.title}
          </button>
        )}
      </footer>
    </article>
  );
}

// ---------- forecasts ----------

/** A daily series and its forecast: the last weeks as recorded, the next ones with the 80% band. */
function BandChart({ history, forecast, unit, height = 170, last = 60, zero = true }) {
  const [box, W] = useWidth(520);
  const H = height;
  const pad = { l: 44, r: 10, t: 10, b: 22 };
  const past = history.slice(-last);
  const all = [...past.map((p) => p.value), ...forecast.map((p) => p.hi ?? p.value)];
  const top = Math.max(1, ...all) * 1.1;
  // Levels such as revenue read better from just under their lowest point than from zero.
  const floor = zero ? 0 : Math.max(0, Math.min(...past.map((p) => p.value), ...forecast.map((p) => p.lo ?? p.value)) * 0.92);
  const n = past.length + forecast.length;
  const X = (i) => pad.l + (i / Math.max(1, n - 1)) * (W - pad.l - pad.r);
  const Y = (v) => pad.t + (1 - (v - floor) / Math.max(1e-9, top - floor)) * (H - pad.t - pad.b);
  const line = (pts, offset = 0) => pts.map((p, i) => `${X(i + offset)},${Y(p)}`).join(" ");
  const band = [...forecast.map((p, i) => `${X(past.length + i)},${Y(p.hi)}`), ...[...forecast].reverse().map((p, i) => `${X(past.length + forecast.length - 1 - i)},${Y(p.lo)}`)].join(" ");
  const fmt = (v) => (unit === "QAR" ? qarShort(v).replace(/^QAR\s*/, "") : unit === "%" ? `${Math.round(v)}%` : Math.round(v * 10) / 10);
  return (
    <div ref={box} className="fs-band">
      <svg viewBox={`0 0 ${W} ${H}`} width={W} height={H} role="img" aria-label="Forecast">
        {[0, 0.5, 1].map((k) => (
          <g key={k}>
            <line x1={pad.l} x2={W - pad.r} y1={Y(floor + (top - floor) * k)} y2={Y(floor + (top - floor) * k)} className="fs-grid" />
            <text x={pad.l - 6} y={Y(floor + (top - floor) * k) + 4} textAnchor="end" className="fs-axis">
              {fmt(floor + (top - floor) * k)}
            </text>
          </g>
        ))}
        <polygon points={band} className="fs-band-area" />
        <polyline points={line(past.map((p) => p.value))} className="fs-line-past" />
        <polyline points={line([past.at(-1)?.value ?? 0, ...forecast.map((p) => p.value)], past.length - 1)} className="fs-line-next" />
        <line x1={X(past.length - 1)} x2={X(past.length - 1)} y1={pad.t} y2={H - pad.b} className="fs-now" />
        <text x={X(0)} y={H - 6} className="fs-axis">
          {past[0]?.t}
        </text>
        <text x={X(past.length - 1)} y={H - 6} textAnchor="middle" className="fs-axis">
          today
        </text>
        <text x={X(n - 1)} y={H - 6} textAnchor="end" className="fs-axis">
          {forecast.at(-1)?.t}
        </text>
      </svg>
    </div>
  );
}

// Series where more is better (business won, guests in), so a rise reads green; elsewhere a rise is more work.
const UP_IS_GOOD = new Set(["orders", "occupancy", "revenue", "arrivals"]);
/** A week's figure in its unit: a percentage average, money, or a count. */
const weekFigure = (s, v) => (v == null ? "—" : s.unit === "%" ? `${num(v, 1)}%` : s.unit === "QAR" ? qarShort(v) : num(v));

function ForecastCard({ s }) {
  const change = s.changePct ?? 0;
  const steady = Math.abs(change) < 3;
  const up = change > 0;
  const tone = steady ? "is-info" : up === UP_IS_GOOD.has(s.id) ? "is-ok" : "is-warn";
  const weeks = s.changeWeeks ?? 4;
  const span = weeks === 1 ? "next week" : `next ${weeks} weeks`;
  const per = s.aggregate === "mean" ? ", average" : "";
  return (
    <section className="aur-card fs-forecast">
      <header className="aur-card-head">
        <ChartSpline size={17} />
        <h2>{s.label}</h2>
        <span className={`aur-badge ${tone}`} title={`The ${span} against the ${weeks === 1 ? "last week" : `last ${weeks}`}, major incidents left out`}>
          {up ? <TrendingUp size={12} /> : <TrendingDown size={12} />} {steady ? "Steady" : `${up ? "+" : ""}${change}%`} {span}
        </span>
      </header>
      <BandChart history={s.history} forecast={s.forecast} unit={s.unit} />
      <div className="fs-forecast-foot">
        <span>
          <small>Last 7 days{per}</small>
          <b>{weekFigure(s, s.last7)}</b>
        </span>
        <span>
          <small>Next 7 days{per}</small>
          <b>{weekFigure(s, s.next7)}</b>
        </span>
        {s.backtest && (
          <span title={s.backtest.naivePct != null ? `Naive forecast (last week repeated): ${s.backtest.naivePct}% error` : undefined}>
            <small>Backtest error</small>
            <b>
              {s.backtest.mapePct}%{s.backtest.naivePct != null && <i className="fs-naive"> naive {s.backtest.naivePct}%</i>}
            </b>
          </span>
        )}
        <em>{s.method}</em>
      </div>
    </section>
  );
}

function RevenueCard({ r }) {
  const history = r.history.map((p) => ({ t: p.t, value: p.value }));
  return (
    <section className="aur-card fs-forecast">
      <header className="aur-card-head">
        <TrendingUp size={17} />
        <h2>{r.label}</h2>
        <span className="aur-badge is-ok">+{r.growthPctYear}% a year</span>
      </header>
      <BandChart history={history} forecast={r.forecast} unit="QAR" last={12} zero={false} />
      <div className="fs-forecast-foot">
        <span>
          <small>This month</small>
          <b>{qarShort(history.at(-1)?.value)}</b>
        </span>
        <span>
          <small>In 6 months</small>
          <b>{qarShort(r.forecast.at(-1)?.value)}</b>
        </span>
        <em>{r.method}</em>
      </div>
    </section>
  );
}

// ---------- anomalies ----------

function Anomalies({ items, live }) {
  if (!items.length && !live.length) return <Note>No anomalies in the last 90 days: every day sat within its usual band.</Note>;
  return (
    <div className="fs-anoms">
      {live.length > 0 && (
        <section className="aur-card">
          <header className="aur-card-head">
            <Radar size={17} />
            <h2>Right now, off their usual range</h2>
          </header>
          <ul className="fs-anom-list">
            {live.map((a) => (
              <li key={a.label} className="is-live">
                <span className="fs-z">{a.z > 0 ? "+" : ""}
                  {a.z}σ</span>
                <div>
                  <b>{a.label}</b>
                  <small>
                    {a.value} against about {a.expected} usually · {a.why}
                  </small>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}
      <section className="aur-card">
        <header className="aur-card-head">
          <Activity size={17} />
          <h2>Days that broke from the pattern</h2>
          <span className="aur-badge is-ai">robust z-score against the weekly baseline</span>
        </header>
        <ul className="fs-anom-list">
          {items.map((a) => (
            <li key={`${a.series}:${a.day}`} className={a.direction === "up" ? "is-up" : "is-down"}>
              <span className="fs-z">{a.z > 0 ? "+" : ""}
                {a.z}σ</span>
              <div>
                <b>
                  {a.label}: {num(a.value)} on {a.weekday} {a.day}
                </b>
                <small>
                  Expected about {num(a.expected, 1)}
                  {a.why ? ` · ${a.why}` : ""}
                </small>
              </div>
              <i className="fs-anom-bar" style={{ width: `${Math.min(100, Math.abs(a.z) * 3)}%` }} />
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}

// ---------- client health ----------

function HealthRing({ value }) {
  const r = 17;
  const c = 2 * Math.PI * r;
  const tone = value >= 85 ? "ok" : value >= 70 ? "warn" : "bad";
  return (
    <svg className={`fs-ring tone-${tone}`} viewBox="0 0 44 44" width="44" height="44" aria-label={`Health ${value}`}>
      <circle cx="22" cy="22" r={r} className="fs-ring-track" />
      <circle cx="22" cy="22" r={r} className="fs-ring-value" strokeDasharray={`${(value / 100) * c} ${c}`} transform="rotate(-90 22 22)" />
      <text x="22" y="26.5" textAnchor="middle">
        {value}
      </text>
    </svg>
  );
}

function Health({ health, onAct }) {
  const [filter, setFilter] = useState("risk");
  if (!health.items?.length) return <Note>{health.note ?? "No client records in this edition."}</Note>;
  const s = health.summary;
  const list = health.items.filter((c) => (filter === "risk" ? c.tier !== "healthy" : true));
  return (
    <>
      <div className="fs-tiles">
        <div className="fs-tile">
          <small>Average health</small>
          <b>{s.averageHealth}</b>
          <em>{s.clients} business clients</em>
        </div>
        <div className="fs-tile is-ok">
          <small>Healthy</small>
          <b>{s.healthy}</b>
          <em>85 and over</em>
        </div>
        <div className="fs-tile is-warn">
          <small>Watch</small>
          <b>{s.watch}</b>
          <em>70 to 84</em>
        </div>
        <div className="fs-tile is-bad">
          <small>At risk</small>
          <b>{s.atRisk}</b>
          <em>under 70</em>
        </div>
        <div className="fs-tile is-ai">
          <small>Revenue at risk at renewal</small>
          <b>{qarShort(s.revenueAtRiskQar)}</b>
          <em>a year, weighted by the risk</em>
        </div>
      </div>
      <div className="fs-filter" role="tablist">
        <button type="button" role="tab" aria-selected={filter === "risk"} onClick={() => setFilter("risk")}>
          Needs attention ({health.items.filter((c) => c.tier !== "healthy").length})
        </button>
        <button type="button" role="tab" aria-selected={filter === "all"} onClick={() => setFilter("all")}>
          Every client ({health.items.length})
        </button>
      </div>
      <ul className="fs-clients">
        {list.map((c) => (
          <li key={c.id} className={`tier-${c.tier.replace(" ", "-")}`}>
            <HealthRing value={c.health} />
            <div className="fs-client-main">
              <b>{c.name}</b>
              <small>
                {c.sector} · {c.services} services · {qarShort(c.mrcQar)} a month{c.accountManager ? ` · ${c.accountManager}` : ""}
              </small>
              <div className="fs-chips">
                {c.drivers.slice(0, 4).map((d) => (
                  <span key={d.label} className="is-down">
                    −{d.points} {d.label}
                  </span>
                ))}
                {c.expansion.map((x) => (
                  <span key={x} className="is-up">
                    + {x}
                  </span>
                ))}
              </div>
            </div>
            <div className="fs-client-risk">
              <small>Risk at renewal</small>
              <b>{pct(c.churnRisk)}</b>
              <em>{qarShort(c.annualAtRiskQar)} a year</em>
            </div>
            {c.nba && (
              <button type="button" className="aur-btn is-small" onClick={() => onAct({ id: c.id, nba: c.nba })}>
                <Sparkles size={13} /> {c.nba.title}
              </button>
            )}
          </li>
        ))}
      </ul>
    </>
  );
}

// ---------- the models' record ----------

function Scorecard({ models }) {
  return (
    <div className="fs-models">
      {models.map((m) => (
        <section key={m.id} className="aur-card fs-model">
          <header className="aur-card-head">
            {m.kind === "risk" ? <Target size={17} /> : m.kind === "ledger" ? <ScrollText size={17} /> : <Gauge size={17} />}
            <h2>{m.name}</h2>
          </header>
          <p className="fs-model-head">{m.headline}</p>
          {m.versus && <p className={`fs-model-versus ${m.better ? "is-better" : "is-worse"}`}>{m.better ? "Beats" : "Behind"} the naive baseline · {m.versus}</p>}
          <p className="fs-model-detail">{m.detail}</p>
          {m.weeks && (
            <>
              <div className="fs-weeks">
                {m.weeks.map((w, i) => {
                  const top = Math.max(1, ...m.weeks.flatMap((x) => [x.actual, x.predicted]));
                  return (
                    <div key={w.start ?? i}>
                      <span>
                        <i className="is-actual" style={{ height: `${(w.actual / top) * 100}%` }} title={`Actual ${w.actual}`} />
                        {w.normal != null && w.normal !== w.actual && <i className="is-normal" style={{ height: `${(w.normal / top) * 100}%` }} title={`Without the incident days ${w.normal}`} />}
                        <i className="is-predicted" style={{ height: `${(w.predicted / top) * 100}%` }} title={`Forecast ${w.predicted}`} />
                      </span>
                      <em>
                        {num(w.actual)} vs {num(w.predicted)}
                      </em>
                      <small>{w.start ? `wk ${w.start.slice(5)}` : `Week ${i + 1}`}</small>
                    </div>
                  );
                })}
              </div>
              <ul className="fs-weeks-legend">
                <li className="is-actual">Actual</li>
                {m.weeks.some((w) => w.normal != null && w.normal !== w.actual) && <li className="is-normal">Without incident days</li>}
                <li className="is-predicted">Forecast, made the week before</li>
              </ul>
            </>
          )}
          {m.bands && (
            <ul className="fs-bands">
              {m.bands.map((b) => (
                <li key={b.label}>
                  <span>{b.label}</span>
                  <i style={{ width: `${Math.min(100, b.ratePct * 2.5)}%` }} />
                  <em>
                    {b.strikes} of {b.permits} struck ({b.ratePct}%) · now quoted at {b.usedPct}%
                  </em>
                </li>
              ))}
            </ul>
          )}
          {m.recent?.length > 0 && (
            <ul className="fs-ledger">
              {m.recent.map((x) => (
                <li key={x.id} className={x.outcome === 1 ? "is-hit" : "is-miss"}>
                  <span>{x.outcome === 1 ? "Came true" : "Did not happen"}</span>
                  <b>{x.title}</b>
                  <em>
                    said {pct(x.probability)}
                    {x.actual != null ? ` · measured ${x.actual}` : ""}
                  </em>
                </li>
              ))}
            </ul>
          )}
        </section>
      ))}
    </div>
  );
}

// ---------- the autopilot ----------

function Autopilot({ autopilot, allowed, onChange, busy }) {
  const [threshold, setThreshold] = useState(autopilot.minProbability ?? 0.6);
  useEffect(() => setThreshold(autopilot.minProbability ?? 0.6), [autopilot.minProbability]);
  return (
    <div className={`fs-auto${autopilot.enabled ? " is-on" : ""}`}>
      <div className="fs-auto-head">
        <Bot size={18} />
        <div>
          <b>Foresight autopilot</b>
          <small>{autopilot.enabled ? `Agents act on their own on warnings at ${pct(autopilot.minProbability)} or more` : "People decide: the agents propose"}</small>
        </div>
        <button type="button" className={`fs-switch${autopilot.enabled ? " is-on" : ""}`} role="switch" aria-checked={autopilot.enabled} disabled={!allowed || busy} onClick={() => onChange({ enabled: !autopilot.enabled, minProbability: threshold })} title={allowed ? "Let the agents act on likely risks themselves" : "Needs the autonomy policy permission"}>
          <i />
        </button>
      </div>
      <label className="fs-auto-threshold">
        <span>Act from</span>
        <input type="range" min={0.3} max={0.95} step={0.05} value={threshold} disabled={!allowed || busy} onChange={(e) => setThreshold(Number(e.target.value))} onMouseUp={() => onChange({ minProbability: threshold })} onKeyUp={() => onChange({ minProbability: threshold })} />
        <b>{pct(threshold)}</b>
      </label>
      <p className="fs-auto-note">
        <ShieldCheck size={13} /> Within each agent's permissions and the guardrails{autopilot.halted ? " · autonomy is paused" : ""}. Supervised agents hold for a person.
      </p>
      {autopilot.log?.length > 0 && (
        <ul className="fs-auto-log">
          {autopilot.log.slice(0, 5).map((l) => (
            <li key={`${l.at}${l.id ?? l.title}`} className={`is-${l.outcome}`}>
              <time>{when(l.at)}</time>
              <span>
                <b>{l.title}</b>
                {l.reason && <small>{l.reason}</small>}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

// ---------- the page ----------

export default function Foresight({ team, section, onSection, onNavigate, onOpenWorkflow }) {
  useAccess();
  const load = useCallback(() => api.foresight(), []);
  const { data, error, refresh } = useAgentic("foresight", load, { every: 30_000 });
  // The goals' state for the page's badge and the tab's count (the Goals page loads its own, with the interventions).
  const loadGoals = useCallback(() => api.goals(), []);
  const { data: goals } = useAgentic("goals", loadGoals, { every: 30_000 });
  const tab = FORESIGHT_TABS.some((t) => t.id === section) ? section : "predictions";
  const setTab = (id) => onSection?.(id);
  const [selected, setSelected] = useState(null);
  const [acting, setActing] = useState(null);
  const [busy, setBusy] = useState(false);
  const [flash, setFlash] = useState(null);
  const [problem, setProblem] = useState(null);
  const items = data?.predictions?.items ?? [];
  const ordered = useMemo(() => (selected ? [...items.filter((p) => p.id === selected), ...items.filter((p) => p.id !== selected)] : items), [items, selected]);

  const act = async (p) => {
    setProblem(null);
    if (p.nba?.kind === "orchestrator") {
      sessionStorage.setItem("orc.prefill", JSON.stringify({ text: p.nba.request }));
      sessionStorage.removeItem("orc.thread");
      return onNavigate?.("orchestrator");
    }
    if (p.nba?.kind === "whatif") {
      sessionStorage.setItem("btwin.whatif", JSON.stringify(p.nba.scenario ?? {}));
      return onNavigate?.("twin");
    }
    setActing(p.id);
    try {
      const r = await api.foresightAct(p.id);
      setFlash(r.started?.statusText ?? `The agents are on it: ${p.nba?.title}`);
      await refresh();
    } catch (e) {
      setProblem(e.message);
    } finally {
      setActing(null);
    }
  };
  const setAutopilot = async (settings) => {
    setBusy(true);
    setProblem(null);
    try {
      await api.foresightAutopilot(settings);
      await refresh();
    } catch (e) {
      setProblem(e.message);
    } finally {
      setBusy(false);
    }
  };

  if (error && !data) return <Note tone="bad">{error}</Note>;
  if (!data) return <div className="ag-thinking"><span className="aur-orb is-busy" /> Looking ahead…</div>;
  const p = data.predictions;
  const f = data.forecasts;
  const telecom = data.edition === "telecom";
  // Client health is the Telecommunications edition's (QNBN's B2B clients); a link to it elsewhere opens the predictions.
  // Tabs an administrator hid (Admin › Pages & tabs) are left out too.
  const tabs = visibleTabs("foresight", FORESIGHT_TABS.filter((t) => telecom || t.id !== "health"));
  const shown = tabs.some((t) => t.id === tab) ? tab : (tabs[0]?.id ?? "predictions");

  return (
    <div className="ag-page fs-page">
      <section className="aur-hero fs-hero">
        <div>
          <div className="aur-eyebrow">
            <Telescope size={14} /> Agentic OS · Foresight
          </div>
          <h1>
            What happens next, <span className="aur-gradient-text">and what to do about it</span>
          </h1>
          <p>Risks ahead with their likelihood, cost and the next best action; goals the agents defend on their own.</p>
          <div className="ag-hero-meta">
            <span className="aur-badge is-bad">{p.counts.critical} critical</span>
            <span className="aur-badge is-warn">{p.counts.warning} warnings</span>
            <span className="aur-badge is-ai">{p.counts.watch} to watch</span>
            <span className="aur-badge is-ok">{qarShort(p.expectedLossQar)} expected loss if nobody acts</span>
            {p.renewalRiskQar > 0 && <span className="aur-badge is-warn">{qarShort(p.renewalRiskQar)} a year at risk at renewal</span>}
            {goals?.stats?.goals > 0 && (
              <button type="button" className={`aur-badge fs-goal-badge ${goals.stats.offTrack ? "is-bad" : goals.stats.atRisk ? "is-warn" : "is-ok"}`} onClick={() => setTab("goals")} title="Open the goals">
                <Crosshair size={12} aria-hidden="true" /> {goals.stats.offTrack + goals.stats.atRisk ? `${goals.stats.offTrack + goals.stats.atRisk} of ${goals.stats.goals} goals need attention` : `All ${goals.stats.goals} goals on track`}
              </button>
            )}
          </div>
          <div className="fs-sources">
            <Brain size={13} /> {p.sources.join(" · ")}
          </div>
        </div>
        <Autopilot autopilot={data.autopilot} allowed={can("autonomy.policy")} onChange={setAutopilot} busy={busy} />
      </section>

      {problem && <Note tone="bad">{problem}</Note>}
      {flash && <Note tone="ok">{flash}</Note>}

      <nav className="ag-tabs" role="tablist" aria-label="Foresight">
        {tabs.map((t) => (
          <button key={t.id} type="button" role="tab" aria-selected={shown === t.id} onClick={() => setTab(t.id)} title={t.sub}>
            <t.icon size={15} /> {t.label}
            {t.id === "predictions" && <i>{items.length}</i>}
            {t.id === "goals" && goals?.stats && <i className={goals.stats.offTrack ? "is-bad" : goals.stats.atRisk ? "is-warn" : ""}>{goals.stats.offTrack + goals.stats.atRisk || goals.stats.goals}</i>}
            {t.id === "anomalies" && <i>{(f.anomalies?.length ?? 0) + (f.live?.length ?? 0)}</i>}
          </button>
        ))}
      </nav>

      {shown === "predictions" && (
        <div className="fs-grid">
          <section className="aur-card fs-radar-card">
            <header className="aur-card-head">
              <Radar size={17} />
              <h2>Risk register</h2>
              <span className="aur-card-sub">Ranked by exposure: likelihood × what is at stake</span>
            </header>
            <RiskRegister items={items} selected={selected} onSelect={setSelected} />
            <ul className="fs-legend">
              <li className="tone-bad">Critical</li>
              <li className="tone-warn">Warning</li>
              <li className="tone-info">Watch</li>
            </ul>
          </section>
          <div className="fs-preds">
            {ordered.length ? ordered.map((x) => <PredictionCard key={x.id} p={x} team={team} onAct={act} acting={acting} selected={selected === x.id} onSelect={setSelected} />) : <Note>Nothing expected in the next 72 hours.</Note>}
          </div>
        </div>
      )}

      {shown === "forecasts" && (
        <div className="fs-forecasts">
          {f.revenue && <RevenueCard r={f.revenue} />}
          {f.series.map((s) => (
            <ForecastCard key={s.id} s={s} />
          ))}
          {!f.series.length && <Note>{f.note ?? "Not enough history to forecast yet."}</Note>}
        </div>
      )}

      {shown === "goals" && <Goals onNavigate={onNavigate} onOpenWorkflow={onOpenWorkflow} />}
      {shown === "anomalies" && <Anomalies items={f.anomalies ?? []} live={f.live ?? []} />}
      {shown === "health" && <Health health={data.health} onAct={act} />}
      {shown === "scorecard" && <Scorecard models={data.scorecard.models} />}
    </div>
  );
}
