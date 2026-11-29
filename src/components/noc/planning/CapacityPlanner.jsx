import { useEffect, useMemo, useState } from "react";
import { ArrowRight, Cable, CalendarClock, FileText, Gauge, Layers, MapPinned, Radar, Sparkles, TrendingUp, Wrench } from "lucide-react";
import MapSnippet from "../../visuals/MapSnippet.jsx";
import { nocApi } from "../nocApi.js";
import { num, PRODUCT_LABEL, qar, shortDate } from "../../qnbn/qnbnKit.jsx";
import { WorkforcePanel } from "../workforce/WorkforcePanel.jsx";
import { AgentTag, useAgentWork } from "./agentWork.jsx";
import { DOHA_FRAME, FillBar, ForecastChart, frameOf, mapLegend, Meter, monthYear, pct1, plural, QATAR_FRAME, reportHref, SEVERITY_TONE, toneOf, usePlanning, useReportAllowed } from "./planningKit.jsx";
import { usePlanningRules, withinText } from "./processRules.js";
import "./capacity.css";

const TIER = { trunk: "Trunk", metro: "Metro", "long-haul": "Long-haul", access: "Access" };
const SORTS = [
  { id: "use", label: "Most committed", by: (a, b) => b.fibres.utilisation - a.fibres.utilisation },
  { id: "runs", label: "Runs out first", by: (a, b) => (a.exhaustion.months ?? 999) - (b.exhaustion.months ?? 999) || b.fibres.utilisation - a.fibres.utilisation },
  { id: "spare", label: "Least spare", by: (a, b) => a.fibres.spare - b.fibres.spare },
];
const partsOf = (f) => [
  { label: "Lit", value: f.lit, tone: "lit" },
  { label: "Reserved by orders", value: f.reservedOrders, tone: "orders" },
  { label: "Reserved by 5G plans", value: f.reservedPlans, tone: "plans" },
  { label: "Held for repairs", value: f.held, tone: "held" },
];
const runsTone = (c, hotMonths) => (c.fibres.short > 0 || c.exhaustion.months === 0 ? "is-bad" : c.exhaustion.months !== null && c.exhaustion.months <= hotMonths ? "is-warn" : "");
const runsClass = (c, hotMonths) => (runsTone(c, hotMonths) ? `cap-${runsTone(c, hotMonths).slice(3)}` : "");

/** Network planning › Capacity: every cable's fibres lit, reserved and spare, when it runs out and the upgrade that relieves it. */
export default function CapacityPlanner({ onNavigate, onOpenWorkflow = null }) {
  const { data, error } = usePlanning("capacity");
  const rules = usePlanningRules();
  const { amberPct, redPct, hotMonths } = rules;
  const reportAllowed = useReportAllowed();
  const work = useAgentWork("capacity");
  const [picked, setPicked] = useState(null);
  const [view, setView] = useState("cable");
  const [sort, setSort] = useState("use");
  const [detail, setDetail] = useState(null);
  const [detailError, setDetailError] = useState(null);
  const id = picked ?? data?.hot?.[0]?.id ?? data?.cables?.[0]?.id ?? null;

  useEffect(() => {
    if (!id) return undefined;
    let live = true;
    setDetailError(null);
    nocApi.get(`capacity/${encodeURIComponent(id)}`).then(
      (d) => live && setDetail(d),
      (e) => live && setDetailError(e.message),
    );
    return () => {
      live = false;
    };
  }, [id, data?.at]);

  const map = useMemo(() => {
    if (!data) return null;
    const sel = data.cables.find((c) => c.id === id);
    const lines = [...data.cables]
      .sort((a, b) => (a.id === id) - (b.id === id) || a.fibres.utilisation - b.fibres.utilisation)
      .map((c) => ({ id: c.id, points: c.points, tone: c.status === "cut" ? "cut" : toneOf(c.fibres.utilisation, { amberPct, redPct }), label: c.id === id || c.hot ? `${c.id} · ${pct1(c.fibres.utilisation, 0)}` : undefined, dashed: c.status === "cut" }));
    const ends = sel ? [sel.from, sel.to] : [];
    const points = sel ? sel.points.filter((_, i) => i === 0 || i === sel.points.length - 1).map((p, i) => ({ id: ends[i], lat: p[0], lon: p[1], kind: "site", tone: "info", label: i ? sel.toName : sel.fromName })) : [];
    const cut = data.cables.some((c) => c.status === "cut");
    return {
      type: "map",
      title: sel ? `${sel.id} · ${pct1(sel.fibres.utilisation, 0)} committed` : "Fibre committed by cable",
      bbox: view === "qatar" ? QATAR_FRAME : view === "doha" || !sel ? DOHA_FRAME : frameOf(sel.points, { minKm: 9, pad: 0.7 }),
      lines,
      points,
      rings: [],
      legend: [...mapLegend({ amberPct, redPct }), ...(cut ? [{ tone: "cut", label: "Cut now" }] : [])],
      open: sel ? `segment:${sel.id}` : "network",
      caption: "Each cable coloured by its fibres committed: lit, and reserved by orders in flight and the operators' 5G plans.",
    };
  }, [data, id, view, amberPct, redPct]);

  if (error && !data) return <div className="aur-empty">The capacity plan could not be read: {error}</div>;
  if (!data) return <div className="aur-empty aur-scan">Reading every cable's fibres, orders and growth…</div>;
  const t = data.totals;
  const first = t.firstExhaustion;
  const sorted = [...data.cables].sort(SORTS.find((s) => s.id === sort)?.by ?? SORTS[0].by);

  return (
    <div className="aur-page cap-root">
      <header className="aur-hero cap-hero">
        <div>
          <div className="aur-eyebrow">
            <Gauge size={14} aria-hidden="true" /> Network planning · Capacity · live
          </div>
          <h1>
            Fibre capacity on <span className="aur-gradient-text">every cable</span>
          </h1>
          <p>
            {pct1(t.utilisation)} of QNBN's fibre-km committed ({pct1(t.litShare)} lit) across {t.cables} cables · {t.above80} above {amberPct}% · {first ? `${first.id} first to run out (${first.label.toLowerCase()})` : "no cable growing toward exhaustion"} · {t.upgrades.count} upgrades proposed for {qar(t.upgrades.capexQar, true)}.
          </p>
        </div>
        <div className="aur-actions">
          {reportAllowed && (
            <a className="aur-btn is-ghost" href={reportHref()} target="_blank" rel="noreferrer">
              <FileText size={15} aria-hidden="true" /> Planning report
            </a>
          )}
          <button type="button" className="aur-btn" onClick={() => onNavigate?.("orchestrator")}>
            <Sparkles size={15} aria-hidden="true" /> Ask the AI Orchestrator
          </button>
        </div>
      </header>

      <section className="aur-kpis" aria-label="Capacity at a glance">
        <Kpi label="Fibre committed" value={pct1(t.utilisation)} note={`${num(t.committedFibreKm)} of ${num(t.fibreKm)} fibre-km · ${pct1(t.litShare)} lit`} tone={t.utilisation >= 0.75 ? "is-warn" : ""} />
        <Kpi label={`Cables above ${amberPct}%`} value={`${t.above80} of ${t.cables}`} note={`${t.above90} above ${redPct}% · ${t.short} over-committed`} tone={t.above90 || t.short ? "is-bad" : t.above80 ? "is-warn" : "is-ok"} />
        <Kpi label="First to run out" value={first ? first.id : "None"} note={first ? `${first.label} · ${first.name}` : "No cable growing"} tone={first && first.months !== null && first.months <= hotMonths ? "is-bad" : ""} />
        <Kpi label="Reserved" value={`${num(t.reservedOrders + t.reservedPlans)} fibres`} note={`${num(t.reservedOrders)} by orders in flight · ${num(t.reservedPlans)} by operators' 5G plans`} />
        <Kpi label="Spare" value={`${num(t.spareFibreKm)} fibre-km`} note={`after the orders, the plans and the ${rules.reservePct}% repair reserve`} tone="is-ok" />
        <Kpi label="Upgrades proposed" value={qar(t.upgrades.capexQar, true)} note={`${t.upgrades.count} cables · ${t.upgrades.startNow} to start now · ${qar(t.upgrades.pipelineQar, true)} pipeline on their routes`} />
      </section>

      <div className="cap-main">
        <section className="aur-card cap-map-card" aria-label="Map of fibre committed by cable">
          <header className="aur-card-head">
            <MapPinned size={16} aria-hidden="true" />
            <h2>Cables by fibre committed</h2>
            <div className="aur-actions pl-chips" role="group" aria-label="Map view">
              {[
                ["cable", "Selected cable"],
                ["doha", "Doha"],
                ["qatar", "All Qatar"],
              ].map(([k, label]) => (
                <button key={k} type="button" className="pl-chip" aria-pressed={view === k} onClick={() => setView(k)}>
                  {label}
                </button>
              ))}
            </div>
          </header>
          <div className="aur-card-body cap-map">{map && <MapSnippet v={map} onOpen={(target) => onNavigate?.("network", target)} />}</div>
        </section>

        <section className="aur-card cap-hot-card" aria-label="Hot list">
          <header className="aur-card-head">
            <TrendingUp size={16} aria-hidden="true" />
            <div>
              <h2>Hot list</h2>
              <span className="aur-card-sub">{amberPct}% or more committed, over-committed, or full within {hotMonths} months</span>
            </div>
          </header>
          <div className="aur-card-body">
            {data.hot.length ? (
              <ul className="cap-hot-list">
                {data.hot.map((c) => (
                  <li key={c.id}>
                    <button type="button" className={`cap-hot${c.id === id ? " is-on" : ""}`} aria-pressed={c.id === id} onClick={() => setPicked(c.id)}>
                      <span className="cap-hot-head">
                        <b className="aur-mono">{c.id}</b>
                        <span className={`pl-badge is-${SEVERITY_TONE[c.severity] ?? "warn"}`}>{c.severity}</span>
                        <span className="cap-hot-pct">{pct1(c.fibres.utilisation, 0)}</span>
                      </span>
                      <span className="cap-hot-name">{c.name}</span>
                      <FillBar parts={partsOf(c.fibres)} total={c.fibres.total} label={`${c.id}: ${c.fibres.committed} of ${c.fibres.total} fibres committed`} />
                      <span className="cap-hot-facts">
                        <span>{c.fibres.short ? `short ${c.fibres.short}` : `${c.fibres.spare} spare`}</span>
                        <span className={runsClass(c, hotMonths)}>{c.exhaustion.label}</span>
                      </span>
                      {c.upgrade && (
                        <span className="cap-hot-up">
                          <Wrench size={12} aria-hidden="true" /> {qar(c.upgrade.capexQar, true)} · {c.upgrade.startNow ? <strong>start now</strong> : `start by ${monthYear(c.upgrade.startBy)}`}
                        </span>
                      )}
                      {work.get(c.id) && (
                        <span className="cap-hot-ai">
                          <AgentTag mission={work.get(c.id)} />
                        </span>
                      )}
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <div className="aur-empty">No cable is above {amberPct}% or running out {withinText(hotMonths)}.</div>
            )}
          </div>
        </section>
      </div>

      {detailError && !detail ? <div className="aur-empty">{id} could not be read: {detailError}</div> : detail && detail.id === id ? <CableDetail d={detail} rules={rules} onNavigate={onNavigate} onOpenWorkflow={onOpenWorkflow} /> : <div className="aur-empty aur-scan">Reading {id}…</div>}

      <section className="aur-card cap-all" aria-label="Every cable">
        <header className="aur-card-head">
          <Layers size={16} aria-hidden="true" />
          <div>
            <h2>Every cable</h2>
            <span className="aur-card-sub">{t.cables} cables · select one for its ducts, closures, forecast and upgrades</span>
          </div>
          <div className="aur-actions pl-chips" role="group" aria-label="Sort the cables">
            {SORTS.map((s) => (
              <button key={s.id} type="button" className="pl-chip" aria-pressed={sort === s.id} onClick={() => setSort(s.id)}>
                {s.label}
              </button>
            ))}
          </div>
        </header>
        <div className="aur-card-body aur-scroll cap-table-wrap">
          <table className="aur-table cap-table">
            <thead>
              <tr>
                <th>Cable</th>
                <th className="cap-col-tier">Tier</th>
                <th>Committed</th>
                <th className="is-num">Lit</th>
                <th className="is-num">Reserved</th>
                <th className="is-num">Spare</th>
                <th>Runs out</th>
              </tr>
            </thead>
            <tbody>
              {sorted.map((c) => (
                <tr key={c.id} className={c.id === id ? "is-selected" : ""}>
                  <td>
                    <button type="button" className="cap-row-btn" onClick={() => setPicked(c.id)} aria-label={`${c.id}: ${c.name}`}>
                      <b className="aur-mono">{c.id}</b>
                      <small>{c.name}</small>
                    </button>
                  </td>
                  <td className="cap-col-tier">{TIER[c.tier] ?? c.tier}</td>
                  <td>
                    <span className="cap-use">
                      <Meter value={c.fibres.utilisation} tone={toneOf(c.fibres.utilisation, { amberPct, redPct })} />
                      <b>{pct1(c.fibres.utilisation, 0)}</b>
                    </span>
                  </td>
                  <td className="is-num">
                    {c.fibres.lit}/{c.fibres.total}
                  </td>
                  <td className="is-num">{c.fibres.reserved}</td>
                  <td className={`is-num ${c.fibres.short ? "cap-bad" : ""}`}>{c.fibres.short ? `−${c.fibres.short}` : c.fibres.spare}</td>
                  <td className={runsClass(c, hotMonths)}>{c.exhaustion.label}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <ul className="cap-assumptions">
          {data.assumptions.map((a) => (
            <li key={a}>{a}</li>
          ))}
        </ul>
      </section>
    </div>
  );
}

function Kpi({ label, value, note, tone = "" }) {
  return (
    <div className={`aur-kpi ${tone}`}>
      <span className="aur-kpi-label">{label}</span>
      <span className="aur-kpi-value">{value}</span>
      {note && <span className="aur-kpi-note">{note}</span>}
    </div>
  );
}

/** One cable: its fibre budget, duct route, splice closures, forecast, upgrade options and what rides on it. */
function CableDetail({ d, rules, onNavigate, onOpenWorkflow }) {
  const f = d.fibres;
  const [openCapex, setOpenCapex] = useState(null);
  return (
    <section className="aur-card cap-detail" aria-label={`${d.id} capacity`}>
      <header className="aur-card-head">
        <Cable size={16} aria-hidden="true" />
        <div className="cap-detail-title">
          <h2>
            <span className="aur-mono">{d.id}</span> · {d.name}
          </h2>
          <span className="aur-card-sub">
            {d.fromName} → {d.toName} · {TIER[d.tier] ?? d.tier} · {d.ring} · {d.lengthKm} km · {f.total} fibres
          </span>
        </div>
        <div className="aur-actions">
          {d.status !== "ok" && <span className="pl-badge is-bad">{d.status === "cut" ? `Cut at ${d.faultKm} km` : d.status}</span>}
          {d.hot && <span className={`pl-badge is-${SEVERITY_TONE[d.severity] ?? "warn"}`}>Hot · {d.severity}</span>}
          <button type="button" className="aur-btn is-ghost is-small" onClick={() => onNavigate?.("network", `segment:${d.id}`)}>
            <Radar size={13} aria-hidden="true" /> Live Operations
          </button>
        </div>
      </header>
      <div className="aur-card-body">
        {d.reasons.length > 0 && (
          <ul className="cap-reasons">
            {d.reasons.map((r) => (
              <li key={r}>{r}</li>
            ))}
          </ul>
        )}
        <div className="cap-budget">
          <div>
            <FillBar tall parts={partsOf(f)} total={f.total} label={`${f.lit} lit, ${f.reservedOrders} reserved by orders, ${f.reservedPlans} by 5G plans, ${f.held} held, ${f.spare} spare of ${f.total}`} />
            <ul className="pl-legend">
              <li>
                <i className="pl-dot is-lit" /> Lit <b className="pl-num">{f.lit}</b>
              </li>
              <li>
                <i className="pl-dot is-orders" /> Orders <b className="pl-num">{f.reservedOrders}</b>
              </li>
              <li>
                <i className="pl-dot is-plans" /> 5G plans <b className="pl-num">{f.reservedPlans}</b>
              </li>
              <li>
                <i className="pl-dot is-held" /> Held for repairs <b className="pl-num">{f.held}</b>
              </li>
              <li>
                <i className="pl-dot is-spare" /> Spare <b className="pl-num">{f.short ? `short by ${f.short}` : f.spare}</b>
              </li>
            </ul>
          </div>
          <dl className="cap-facts">
            <div>
              <dt>Committed</dt>
              <dd className={f.utilisation >= rules.redPct / 100 ? "cap-bad" : f.utilisation >= rules.amberPct / 100 ? "cap-warn" : ""}>{pct1(f.utilisation)}</dd>
            </div>
            <div>
              <dt>Runs out</dt>
              <dd className={runsClass(d, rules.hotMonths)}>{d.exhaustion.label}</dd>
              {d.exhaustion.at && d.exhaustion.months > 0 && d.exhaustion.months <= rules.forecastMonths && <small>{monthYear(d.exhaustion.at)}</small>}
            </div>
            <div>
              <dt>Growth</dt>
              <dd>{d.growth.monthlyNetAdds > 0 ? `+${d.growth.monthlyNetAdds} a month` : "flat"}</dd>
              <small title={d.growth.basis}>
                {d.growth.quarterPct}% {rules.growthDays === 90 ? "a quarter" : `in ${rules.growthDays} days`}
              </small>
            </div>
            <div>
              <dt>Riding on it</dt>
              <dd>{plural(d.circuits.total, "circuit")}</dd>
              <small>{d.circuits.critical} critical</small>
            </div>
          </dl>
        </div>

        <div className="cap-grid3">
          <div className="cap-panel">
            <h3>
              <CalendarClock size={14} aria-hidden="true" /> Forecast · {d.forecast.months.length - 1} months
            </h3>
            <ForecastChart months={d.forecast.months} ceiling={d.forecast.sellable} total={d.forecast.total} crossAt={d.exhaustion.months} />
            <ul className="pl-legend">
              <li>
                <i className="pl-dot is-ai" /> Committed
              </li>
              <li>
                <i className="pl-dot is-info" /> Lit as orders land
              </li>
              <li>
                <i className="pl-dot is-bad" /> Can be sold
              </li>
            </ul>
            <p className="pl-source">{d.growth.basis}.</p>
          </div>
          <div className="cap-panel">
            <h3>
              <Layers size={14} aria-hidden="true" /> Duct route
            </h3>
            <p className="cap-panel-sub">{d.ducts.config}</p>
            <div className="cap-ducts" role="img" aria-label={`${d.ducts.occupied} of ${d.ducts.subducts} sub-ducts taken, ${d.ducts.free} free, one kept for an emergency overlay`}>
              {Array.from({ length: d.ducts.ducts }, (_, duct) => (
                <div key={duct} className="cap-duct">
                  {Array.from({ length: d.ducts.subducts / d.ducts.ducts }, (_, k) => {
                    const i = duct * (d.ducts.subducts / d.ducts.ducts) + k;
                    const cable = d.ducts.cables[i];
                    const kind = cable ? cable.kind : i === d.ducts.occupied ? "repair" : "free";
                    return <span key={k} className={`cap-sub is-${kind}`} title={cable ? cable.label : kind === "repair" ? "Kept empty for an emergency overlay cable" : "Free sub-duct"} />;
                  })}
                </div>
              ))}
            </div>
            <ul className="cap-duct-list">
              {d.ducts.cables.map((c, i) => (
                <li key={`${c.label}-${i}`}>
                  <i className={`cap-sub is-${c.kind}`} aria-hidden="true" /> {c.label}
                </li>
              ))}
            </ul>
            <p className={`cap-note ${d.ducts.free ? "cap-ok" : "cap-warn"}`}>{d.ducts.note}</p>
          </div>
          <div className="cap-panel">
            <h3>
              <Wrench size={14} aria-hidden="true" /> Splice closures · {d.closures.length}
            </h3>
            <p className="cap-panel-sub">{d.closures[0]?.model ?? "No closure on record"} · splices used now and after the orders and plans</p>
            <ul className="cap-closures">
              {d.closures.map((c) => (
                <li key={c.id}>
                  <span className="cap-closure-id">
                    <b className="aur-mono">{c.id}</b>
                    <small>
                      {c.manhole} · {c.km} km
                    </small>
                  </span>
                  <FillBar
                    parts={[
                      { label: "Used", value: c.used, tone: toneOf(c.fill) },
                      { label: "After the orders and plans", value: c.after - c.used, tone: "faint" },
                    ]}
                    total={c.splices}
                    label={`${c.id}: ${c.used} of ${c.splices} splices used, ${c.after} after the orders and plans`}
                  />
                  <span className={`pl-num ${c.full ? "cap-bad" : ""}`}>
                    {c.traysAfter}/{c.trays} trays{c.full ? " · full" : ""}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        </div>

        <div className={`cap-up${d.hot ? " has-ai" : ""}`}>
          <div className="cap-up-options">
            <h3 className="cap-h3">Upgrade options</h3>
            <div className="cap-options">
              {d.upgrades.map((u) => {
                const e = u.economics;
                return (
                  <article key={u.id} className={`cap-option${u.recommended ? " is-recommended aur-glow-border" : ""}${u.feasible ? "" : " is-off"}`}>
                    <header>
                      <h4>{u.title}</h4>
                      {u.recommended ? <span className="pl-badge is-ai">Recommended</span> : !u.feasible ? <span className="pl-badge is-warn">Not possible here</span> : <span className="pl-badge is-info">Alternative</span>}
                    </header>
                    <p>{u.detail}</p>
                    <dl className="cap-option-facts">
                      <div>
                        <dt>Capex</dt>
                        <dd>{qar(u.capex.totalQar)}</dd>
                      </div>
                      <div>
                        <dt>Lead time</dt>
                        <dd>
                          {u.leadTime.weeks[0]}-{u.leadTime.weeks[1]} weeks
                        </dd>
                      </div>
                      <div>
                        <dt>After</dt>
                        <dd>
                          {u.after.total} fibres · {pct1(u.after.utilisation, 0)}
                        </dd>
                      </div>
                      <div>
                        <dt>Start</dt>
                        <dd className={e.startNow ? "cap-bad" : ""}>{!e.needed ? "Not needed yet" : e.startNow ? "Now" : `By ${monthYear(e.startBy)}`}</dd>
                      </div>
                      <div>
                        <dt>Pays back</dt>
                        <dd>{e.paybackMonths ? `${plural(e.paybackMonths, "month")} of sales` : "–"}</dd>
                      </div>
                      <div>
                        <dt>First year of sales</dt>
                        <dd>{e.firstYearQar ? qar(e.firstYearQar, true) : "–"}</dd>
                      </div>
                    </dl>
                    <p className="cap-option-note">
                      {e.note} Pipeline on this route: {qar(e.pipelineQar, true)} first-year from {e.orders} order{e.orders === 1 ? "" : "s"}
                      {e.plannedSites ? ` and ${e.plannedSites} reserved 5G sites (${qar(e.plansQar, true)})` : ""}. {u.leadTime.label}.
                    </p>
                    <button type="button" className="cap-capex-toggle" aria-expanded={openCapex === u.id} onClick={() => setOpenCapex(openCapex === u.id ? null : u.id)}>
                      {openCapex === u.id ? "Hide" : "Show"} the capex lines <ArrowRight size={12} aria-hidden="true" />
                    </button>
                    {openCapex === u.id && (
                      <table className="cap-capex">
                        <tbody>
                          {u.capex.lines.map((l) => (
                            <tr key={l.label}>
                              <td>{l.label}</td>
                              <td className="pl-num">{qar(l.qar)}</td>
                            </tr>
                          ))}
                          <tr className="cap-capex-total">
                            <td>Total</td>
                            <td className="pl-num">{qar(u.capex.totalQar)}</td>
                          </tr>
                        </tbody>
                      </table>
                    )}
                  </article>
                );
              })}
            </div>
          </div>
          {d.hot ? (
            <WorkforcePanel
              compact
              title="Prepare the upgrade with the AI workforce"
              context={{ kind: "capacity", id: d.id, label: `Upgrade of ${d.id} (${d.fromName} → ${d.toName})` }}
              playbook={{ id: "planning.upgrade", args: { segment: d.id }, label: "Prepare the upgrade" }}
              onOpenWorkflow={onOpenWorkflow}
            />
          ) : null}
        </div>

        <div className="cap-grid2">
          <div className="cap-panel">
            <h3>Orders in flight on {d.id}</h3>
            {d.orders.length ? (
              <table className="aur-table cap-orders">
                <thead>
                  <tr>
                    <th>Order</th>
                    <th>Client · product</th>
                    <th className="is-num">Fibres</th>
                    <th>Stage</th>
                    <th>Due</th>
                  </tr>
                </thead>
                <tbody>
                  {d.orders.slice(0, 8).map((o) => (
                    <tr key={o.id}>
                      <td className="aur-mono">{o.id}</td>
                      <td>
                        <b className="cap-clip">{o.clientName}</b>
                        <small className="cap-clip aur-muted">{o.title ?? PRODUCT_LABEL[o.product] ?? o.product}</small>
                      </td>
                      <td className="is-num">{o.fibres}</td>
                      <td>{o.stage}</td>
                      <td>{shortDate(o.committedAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <div className="aur-empty">No order in flight is routed over {d.id}.</div>
            )}
          </div>
          <div className="cap-panel">
            <h3>Operators' 5G reservations</h3>
            {d.plans.length ? (
              <ul className="cap-plans">
                {d.plans.map((p) => (
                  <li key={p.id}>
                    <span className="aur-mono">{p.id}</span>
                    <span>
                      <b>{p.operator}</b> · {p.purpose}
                    </span>
                    <span className="pl-num">
                      {p.fibres} fibres · held to {shortDate(p.heldUntil)}
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <div className="aur-empty">No operator has reserved fibres on {d.id}.</div>
            )}
            {d.circuitsList.length > 0 && (
              <>
                <h3 className="cap-h3-small">Key circuits on it</h3>
                <div className="cap-circuits">
                  {d.circuitsList.map((c) => (
                    <span key={c.id} className={`pl-badge is-${c.criticality === "critical" ? "bad" : c.criticality === "high" ? "warn" : "info"}`} title={`${c.client} · ${c.type} · ${c.role}`}>
                      {c.id}
                      {c.role === "protection" ? " (protection)" : ""}
                    </span>
                  ))}
                </div>
              </>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
