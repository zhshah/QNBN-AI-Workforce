import { useCallback, useEffect, useMemo, useState } from "react";
import { Activity, BadgeCheck, Bot, CircleDollarSign, Gauge, HeartPulse, LoaderCircle, Play, Settings2, ShieldAlert, Sparkles, ThumbsDown, ThumbsUp, TrendingUp, Wrench, X, Zap } from "lucide-react";
import HowCalculated from "../value/HowCalculated.jsx";
import { refreshValueLedger, useValueLedger } from "../value/valueLedger.js";
import { accessHeaders, reportDenied } from "../access/accessStore.js";
import TeamsBadge from "../teams/TeamsBadge.jsx";

const qar = (n) => `QAR ${Math.round(n ?? 0).toLocaleString("en-US")}`;
const qarShort = (n) => {
  const v = Math.abs(n ?? 0);
  const s = v >= 1e6 ? `${(v / 1e6).toFixed(2)}M` : v >= 1e4 ? `${Math.round(v / 1e3)}K` : v >= 1e3 ? `${(v / 1e3).toFixed(1)}K` : `${Math.round(v)}`;
  return `${n < 0 ? "−" : ""}QAR ${s}`;
};
const pct = (n) => `${Math.round((n ?? 0) * 100)}%`;
const days = (d) => (d == null ? "no failure in sight" : d < 1 ? "within a day" : `in ~${Math.round(d)} day${Math.round(d) === 1 ? "" : "s"}`);

const MODE = {
  auto: { label: "Acted on its own", tone: "ok" },
  manual: { label: "Acted on request", tone: "ok" },
  approval: { label: "Approval", tone: "warn" },
  notify: { label: "Flagged for the team", tone: "info" },
  shadow: { label: "Would act", tone: "muted" },
  deferred: { label: "Deferred", tone: "muted" },
};
const STATUS = { acting: "In progress", waiting_approval: "Waiting for approval", done: "Done", logged: "Logged", declined: "Declined", failed: "Failed", stopped: "Stopped", deferred: "Deferred", needs_person: "Needs a person" };
const SOURCE = { autopilot: "Autopilot · hotel signal", email: "Email · hotel mailbox" };
const CATEGORY = { revenue: "Revenue generated", protected: "Revenue protected", avoided: "Failures avoided", energy: "Energy saved", staff: "Staff time returned", aicost: "AI cost" };
// The asset's plant tag (P-2, CR-3, UPS-B) for its tile; the full name is in the tooltip and the detail card.
const assetTag = (a) => a.name.replace(/ · .*/, "").match(/\b[A-Z]{1,4}-?[A-Z]?\d*[A-Z]?$/)?.[0] ?? (/\d/.test(a.id) ? a.id.toUpperCase() : a.id[0].toUpperCase() + a.id.slice(1));
const CATEGORY_COLOR = { revenue: "var(--accent)", protected: "var(--accent-2)", avoided: "var(--gold)", energy: "#5f8f6e", staff: "oklch(from var(--accent) 0.708 calc(c * 0.70) h)", aicost: "var(--bad)" };

async function call(path, options = {}) {
  const response = await fetch(path, { headers: { "Content-Type": "application/json", ...accessHeaders() }, ...options });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    if (response.status === 403 && body.denied) reportDenied(body);
    throw new Error(body.error ?? `HTTP ${response.status}`);
  }
  return body;
}

function usePoll(path, ms, deps = []) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const load = useCallback(() => call(path).then((d) => (setData(d), setError(null)), (e) => setError(e.message)), [path]);
  useEffect(() => {
    load();
    const timer = setInterval(() => !document.hidden && load(), ms);
    return () => clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [load, ms, ...deps]);
  return [data, error, load];
}

function AssetChart({ asset }) {
  const m = asset.metric;
  const hist = [...asset.history, m.value];
  const fc = (asset.forecast ?? []).slice(0, 14);
  const values = [...hist, ...fc.map((f) => f.high), ...fc.map((f) => f.low), m.threshold, m.base];
  const lo = Math.min(...values);
  const hi = Math.max(...values);
  const W = 460;
  const H = 150;
  const n = hist.length + fc.length;
  const x = (i) => 8 + (i / (n - 1)) * (W - 16);
  const y = (v) => H - 14 - ((v - lo) / (hi - lo || 1)) * (H - 28);
  const histPath = hist.map((v, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(" ");
  const start = hist.length - 1;
  const fcPath = [`M${x(start)},${y(m.value)}`, ...fc.map((f, i) => `L${x(start + i + 1).toFixed(1)},${y(f.value).toFixed(1)}`)].join(" ");
  const band = fc.length ? [`M${x(start)},${y(m.value)}`, ...fc.map((f, i) => `L${x(start + i + 1).toFixed(1)},${y(f.high).toFixed(1)}`), ...fc.map((f, i) => `L${x(start + fc.length - i).toFixed(1)},${y(fc[fc.length - 1 - i].low).toFixed(1)}`), "Z"].join(" ") : "";
  return (
    <svg className="ops-chart" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${m.label}: 30 days and the 14-day forecast`}>
      <line x1="8" x2={W - 8} y1={y(m.threshold)} y2={y(m.threshold)} className="ops-chart-limit" />
      <text x={W - 10} y={y(m.threshold) - 4} textAnchor="end" className="ops-chart-text">
        limit {m.threshold} {m.unit}
      </text>
      <line x1="8" x2={W - 8} y1={y(m.base)} y2={y(m.base)} className="ops-chart-base" />
      {band && <path d={band} className="ops-chart-band" />}
      <path d={histPath} className="ops-chart-line" />
      {fc.length > 0 && <path d={fcPath} className="ops-chart-forecast" />}
      <line x1={x(start)} x2={x(start)} y1="6" y2={H - 10} className="ops-chart-now" />
      <text x={x(start) + 4} y="14" className="ops-chart-text">
        now
      </text>
      <circle cx={x(start)} cy={y(m.value)} r="3.5" className="ops-chart-dot" />
    </svg>
  );
}

function AssetDetail({ asset, onClose }) {
  const m = asset.metric;
  return (
    <section className="ops-asset" aria-label={`${asset.name} details`}>
      <header>
        <span className={`ops-health is-${asset.state}`}>{asset.health}</span>
        <div>
          <small>
            {asset.classLabel} · {asset.zone} · {asset.sensors.toLocaleString("en-US")} sensors
          </small>
          <h4>{asset.name}</h4>
        </div>
        <button type="button" className="ops-x" onClick={onClose} aria-label="Close">
          <X size={15} />
        </button>
      </header>
      <AssetChart asset={asset} />
      <dl className="ops-facts">
        <div>
          <dt>{m.label}</dt>
          <dd>
            {m.value} {m.unit}
          </dd>
        </div>
        <div>
          <dt>Healthy · limit</dt>
          <dd>
            {m.base} · {m.threshold} {m.unit}
          </dd>
        </div>
        <div>
          <dt>Remaining useful life</dt>
          <dd>{asset.repaired ? "Repaired today" : asset.rulDays == null ? "Stable" : `${asset.rulDays} days`}</dd>
        </div>
        <div>
          <dt>Failure within 14 days</dt>
          <dd>{pct(asset.failureProb)}</dd>
        </div>
        <div>
          <dt>Trend</dt>
          <dd>
            {asset.trendPerDay > 0 ? "+" : ""}
            {asset.trendPerDay} {m.unit}/day
          </dd>
        </div>
        <div>
          <dt>Model confidence</dt>
          <dd>
            {pct(asset.confidence)}
            {asset.z != null ? ` · z ${asset.z}` : ""}
          </dd>
        </div>
        {asset.extra.map((e) => (
          <div key={e.key}>
            <dt>{e.label}</dt>
            <dd>
              {e.value} {e.unit}
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

function SignalCard({ s, busy, onAct, onDecide, onOpenWorkflow, decisionOf }) {
  const d = s.decision;
  const full = decisionOf(d?.id);
  const missionId = s.mission?.id ?? full?.missionId;
  const urgent = s.severity === "high";
  return (
    <li className={`ops-signal is-${s.severity}`}>
      <div className="ops-signal-head">
        <span className={`ops-sev is-${s.severity}`} aria-hidden="true" />
        <div>
          <strong>{s.title}</strong>
          <small>
            {s.category} · {s.source}
          </small>
        </div>
        {d && <span className={`ops-chip is-${MODE[d.mode]?.tone ?? "muted"}`}>{d.mode === "shadow" ? `Would ${d.would === "auto" ? "act" : d.would === "approval" ? "ask approval" : "flag"}` : MODE[d.mode]?.label}</span>}
      </div>
      <div className="ops-signal-facts">
        {s.rulDays !== undefined && (
          <span className={urgent ? "is-urgent" : ""}>
            <Gauge size={13} aria-hidden="true" /> Fails {days(s.rulDays)} · {pct(s.failureProb)} risk within 14 days
          </span>
        )}
        <span>
          <Sparkles size={13} aria-hidden="true" /> {pct(s.confidence)} confident
        </span>
        {s.valueQar > 0 && (
          <span>
            <TrendingUp size={13} aria-hidden="true" /> {qar(s.valueQar)} at stake
          </span>
        )}
        {s.costQar > 0 && (
          <span>
            <CircleDollarSign size={13} aria-hidden="true" /> {qar(s.costQar)} to act
          </span>
        )}
      </div>
      <p>{s.recommendation}</p>
      <div className="ops-signal-actions">
        {d?.status === "waiting_approval" ? (
          <>
            <button type="button" className="btn-primary btn-small" disabled={busy} onClick={() => onDecide(d.id, true)} data-perm="missions.approve" data-perm-amount={s.costQar || undefined}>
              <ThumbsUp size={14} aria-hidden="true" /> Approve {qar(s.costQar)}
            </button>
            <button type="button" className="btn-secondary btn-small" disabled={busy} onClick={() => onDecide(d.id, false)} data-perm="missions.approve">
              <ThumbsDown size={14} aria-hidden="true" /> Decline
            </button>
            <TeamsBadge refKey={`decision:${d.id}`} />
          </>
        ) : missionId ? (
          <button type="button" className="btn-secondary btn-small" onClick={() => onOpenWorkflow(missionId)}>
            <Bot size={14} aria-hidden="true" /> {s.mission?.statusText ?? full?.statusText ?? "Open the mission"}
          </button>
        ) : full?.status === "done" ? (
          <span className="ops-done">
            <BadgeCheck size={14} aria-hidden="true" /> {full.statusText}
          </span>
        ) : (
          <button type="button" className="btn-secondary btn-small" disabled={busy} onClick={() => onAct(s.id)} data-perm="missions.start">
            <Play size={14} aria-hidden="true" /> Act now
          </button>
        )}
      </div>
    </li>
  );
}

function PolicyEditor({ policy, onSave, onClose }) {
  const [draft, setDraft] = useState(policy);
  const set = (k, v) => setDraft((d) => ({ ...d, [k]: v }));
  return (
    <div className="ops-policy-edit" role="dialog" aria-label="Autonomy policy">
      <header>
        <strong>Autonomy policy</strong>
        <button type="button" className="ops-x" onClick={onClose} aria-label="Close">
          <X size={15} />
        </button>
      </header>
      <label>
        Act on their own from <b>{pct(draft.minConfidence)}</b> confidence
        <input type="range" min="0.5" max="0.99" step="0.01" value={draft.minConfidence} onChange={(e) => set("minConfidence", Number(e.target.value))} />
      </label>
      <label>
        Spend limit without approval (QAR)
        <input type="number" min="0" step="500" value={draft.spendLimitQar} onChange={(e) => set("spendLimitQar", Number(e.target.value))} />
      </label>
      <label>
        Not worth a job below (QAR)
        <input type="number" min="0" step="100" value={draft.notifyBelowQar} onChange={(e) => set("notifyBelowQar", Number(e.target.value))} />
      </label>
      <label>
        At most this many actions an hour
        <input type="number" min="1" max="60" value={draft.maxPerHour} onChange={(e) => set("maxPerHour", Number(e.target.value))} />
      </label>
      <fieldset>
        <legend>Signals the agents watch</legend>
        {[
          ["predictive", "Predictive maintenance (AI trend models)"],
          ["detections", "Digital-twin detections"],
          ["business", "Business signals (waitlist, VIPs, unhappy guests)"],
        ].map(([k, label]) => (
          <label key={k} className="ops-check">
            <input type="checkbox" checked={draft.sources[k]} onChange={(e) => set("sources", { ...draft.sources, [k]: e.target.checked })} /> {label}
          </label>
        ))}
      </fieldset>
      <button type="button" className="btn-primary" onClick={() => onSave(draft)} data-perm="autonomy.policy">
        Save the policy
      </button>
    </div>
  );
}

function ValuePanel({ value }) {
  if (!value) return <p className="ops-muted">Loading the value ledger…</p>;
  const daysList = value.days;
  const max = Math.max(1, ...daysList.map((d) => d.total));
  const cats = Object.keys(CATEGORY);
  const totals = Object.fromEntries(value.last90.categories.map((c) => [c.key, c.subtotal]));
  return (
    <div className="ops-value">
      <div className="ops-value-head">
        <div>
          <small>Value · last {value.period.days} days</small>
          <strong>{qarShort(value.total90)}</strong>
        </div>
        <div>
          <small>Today so far</small>
          <strong>{qarShort(value.today.total)}</strong>
        </div>
        <div>
          <small>A year at that pace</small>
          <strong>{qarShort(value.runRate.perYear)}</strong>
        </div>
      </div>
      <div className="ops-bars" role="img" aria-label={`Value per day, last ${value.period.days} days`}>
        {daysList.map((d) => (
          <span key={d.date} title={`${d.date}: ${qar(d.total)}`} style={{ height: `${Math.max(2, (d.total / max) * 100)}%` }} />
        ))}
      </div>
      <ul className="ops-cats">
        {cats.map((k) => (
          <li key={k}>
            <i style={{ background: CATEGORY_COLOR[k] }} />
            <span>{CATEGORY[k]}</span>
            <strong>{qarShort(totals[k] ?? 0)}</strong>
          </li>
        ))}
      </ul>
      {value.today.items.length > 0 && (
        <>
          <h5>Today, item by item</h5>
          <ul className="ops-items">
            {value.today.items.slice(0, 8).map((i, n) => (
              <li key={n}>
                <span>{i.label}</span>
                <strong className={i.amount < 0 ? "is-cost" : ""}>{qar(i.amount)}</strong>
              </li>
            ))}
          </ul>
        </>
      )}
      <p className="ops-source">
        <Activity size={12} aria-hidden="true" /> {value.period.source === "fabric" ? `Last ${value.period.days} days from Microsoft Fabric` : `Last ${value.period.days} days from the hotel's record`} · today live from the app
      </p>
      <HowCalculated label="How it is calculated, line by line" />
    </div>
  );
}

/**
 * Autonomous operations: the AI's predictions on the hotel's whole plant, the signals the agents act on by policy (on
 * their own, after approval, or flagged), every decision with its reason, and the value the work delivers.
 */
export default function AutonomousOps({ onOpenWorkflow, workflows }) {
  const [auto, autoError, reloadAuto] = usePoll("/api/autonomy", 5000);
  const [fleet, , reloadFleet] = usePoll("/api/fleet", 10000);
  const { data: value } = useValueLedger();
  const [tab, setTab] = useState("signals");
  const [selected, setSelected] = useState(null);
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const missionsDone = useMemo(() => workflows.filter((w) => w.status === "completed").length, [workflows]);
  useEffect(() => {
    refreshValueLedger();
    reloadFleet();
    // a mission completing changes the fleet's health and the value
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [missionsDone]);

  const run = async (fn) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
      await reloadAuto();
      reloadFleet();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };
  const decisionOf = (id) => auto?.decisions.find((d) => d.id === id) ?? null;

  if (!auto || !fleet) return <div className="ops ops-loading">{autoError ? `Could not load autonomous operations: ${autoError}` : "Loading autonomous operations…"}</div>;
  const p = auto.policy;
  const signals = [...auto.signals].sort((a, b) => (b.decision?.status === "waiting_approval") - (a.decision?.status === "waiting_approval") || ({ high: 0, medium: 1, low: 2 }[a.severity] ?? 3) - ({ high: 0, medium: 1, low: 2 }[b.severity] ?? 3) || (a.rulDays ?? 99) - (b.rulDays ?? 99));
  const asset = fleet.assets.find((x) => x.id === selected);
  const bySystem = {};
  for (const a of fleet.assets) (bySystem[a.system] ??= []).push(a);

  return (
    <div className="ops">
      <div className={`ops-policy${p.enabled ? " is-on" : ""}`}>
        <button type="button" className="ops-switch" role="switch" aria-checked={p.enabled} disabled={busy} onClick={() => run(() => call("/api/autonomy/policy", { method: "POST", body: JSON.stringify({ enabled: !p.enabled }) }))} data-perm="autonomy.policy">
          <span aria-hidden="true" />
          <strong>Autonomous mode {p.enabled ? "on" : "off"}</strong>
        </button>
        <p>
          {p.enabled ? "The agents act on signals by themselves" : "Shadow mode: the agents show what they would do"} · act alone from <b>{pct(p.minConfidence)}</b> confidence and up to <b>{qar(p.spendLimitQar)}</b>; above that a manager approves; at most <b>{p.maxPerHour}</b> actions an hour.
        </p>
        <button type="button" className="btn-secondary btn-small" onClick={() => setEditing(!editing)}>
          <Settings2 size={14} aria-hidden="true" /> Policy
        </button>
        <button type="button" className="btn-secondary btn-small" disabled={busy} onClick={() => run(() => call("/api/autonomy/policy", { method: "POST", body: "{}" }))} title="Look at every signal now">
          {busy ? <LoaderCircle size={14} className="spin" aria-hidden="true" /> : <Zap size={14} aria-hidden="true" />} Check now
        </button>
        {editing && <PolicyEditor policy={p} onClose={() => setEditing(false)} onSave={(draft) => run(async () => (await call("/api/autonomy/policy", { method: "POST", body: JSON.stringify(draft) }), setEditing(false)))} />}
      </div>
      {error && <div className="banner-error">{error}</div>}

      <div className="ops-kpis">
        <div>
          <HeartPulse size={17} aria-hidden="true" />
          <span>Fleet health</span>
          <strong>{fleet.summary.health}%</strong>
          <small>
            {fleet.summary.assets} assets · {fleet.summary.sensors.toLocaleString("en-US")} sensors
          </small>
        </div>
        <div>
          <ShieldAlert size={17} aria-hidden="true" />
          <span>Failures predicted</span>
          <strong>{fleet.summary.predictedFailures14d}</strong>
          <small>
            in the next 14 days · {fleet.summary.alert} act now · {fleet.summary.watch} watch
          </small>
        </div>
        <div>
          <Bot size={17} aria-hidden="true" />
          <span>Acted autonomously today</span>
          <strong>{auto.summary.actedToday}</strong>
          <small>
            {auto.summary.waitingApproval} waiting approval · {auto.summary.flagged} flagged
          </small>
        </div>
        <div>
          <Wrench size={17} aria-hidden="true" />
          <span>Repaired today</span>
          <strong>{fleet.summary.repairedToday}</strong>
          <small>assets back to healthy</small>
        </div>
        <div className="is-gold">
          <TrendingUp size={17} aria-hidden="true" />
          <span>Value · last {value?.period.days ?? 90} days</span>
          <strong>{value ? qarShort(value.total90) : "…"}</strong>
          <small>
            {value ? `${qarShort(value.runRate.perYear)} a year · ` : ""}
            <HowCalculated />
          </small>
        </div>
      </div>

      <div className="ops-cols">
        <section className="ops-col" aria-label="Signals and decisions">
          <div className="seg seg-light ops-tabs" role="tablist">
            <button type="button" role="tab" aria-selected={tab === "signals"} onClick={() => setTab("signals")}>
              Signals <small>{auto.summary.signals}</small>
            </button>
            <button type="button" role="tab" aria-selected={tab === "log"} onClick={() => setTab("log")}>
              Decision log <small>{auto.decisions.length}</small>
            </button>
          </div>
          {tab === "signals" ? (
            <ul className="ops-signals">
              {signals.map((s) => (
                <SignalCard key={s.id} s={s} busy={busy} decisionOf={decisionOf} onOpenWorkflow={onOpenWorkflow} onAct={(id) => run(() => call(`/api/autonomy/signals/${encodeURIComponent(id)}/act`, { method: "POST" }))} onDecide={(id, ok) => run(() => call(`/api/autonomy/decisions/${id}/${ok ? "approve" : "decline"}`, { method: "POST" }))} />
              ))}
              {!signals.length && <li className="ops-muted">No signals: every asset is healthy and nothing needs the agents.</li>}
            </ul>
          ) : (
            <ol className="ops-log">
              {auto.decisions.map((d) => (
                <li key={d.id}>
                  <time>{d.clock}</time>
                  <div>
                    <strong>{d.title}</strong>
                    <span className={`ops-chip is-${MODE[d.mode]?.tone ?? "muted"}`}>{MODE[d.mode]?.label ?? d.mode}</span> <span className="ops-status">{STATUS[d.status] ?? d.status}</span>
                    <p>{d.reason}</p>
                    <small>
                      {d.agentName} · {SOURCE[d.source] ?? d.source}
                      {d.missionId && (
                        <>
                          {" · "}
                          <button type="button" className="ops-link" onClick={() => onOpenWorkflow(d.missionId)}>
                            {d.missionId}
                          </button>
                        </>
                      )}
                    </small>
                  </div>
                </li>
              ))}
            </ol>
          )}
        </section>

        <section className="ops-col" aria-label="Fleet health">
          <h3>
            Fleet health <small>AI trend models on {fleet.summary.sensors.toLocaleString("en-US")} sensors · click an asset</small>
          </h3>
          {asset && <AssetDetail asset={asset} onClose={() => setSelected(null)} />}
          <div className="ops-fleet">
            {Object.entries(bySystem).map(([system, list]) => (
              <div key={system} className="ops-system">
                <h5>{system}</h5>
                <div className="ops-tiles">
                  {list.map((a) => (
                    <button key={a.id} type="button" className={`ops-tile is-${a.state}${a.repaired ? " is-repaired" : ""}${selected === a.id ? " is-selected" : ""}`} onClick={() => setSelected(a.id === selected ? null : a.id)} title={`${a.name}: health ${a.health}${a.rulDays != null ? `, fails in ~${Math.round(a.rulDays)} days` : ""}`}>
                      <b>{a.health}</b>
                      <span>{assetTag(a)}</span>
                    </button>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </section>

        <section className="ops-col" aria-label="Value delivered">
          <h3>
            Value delivered <small>what the agents' work is worth</small>
          </h3>
          <ValuePanel value={value} />
        </section>
      </div>
    </div>
  );
}
