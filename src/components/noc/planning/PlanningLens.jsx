import { ArrowRight, ArrowUpRight, Construction, FileText, Gauge, Home, ShieldAlert, ShieldCheck, Split, TrendingUp, Wrench } from "lucide-react";
import { num, qar, shortDate } from "../../qnbn/qnbnKit.jsx";
import { WorkforceToday } from "../workforce/WorkforceToday.jsx";
import { PlanningDecisions } from "./agentWork.jsx";
import { FillBar, Meter, monthYear, pct1, plural, reportHref, RiskBadge, SEVERITY_TONE, toneOf, usePlanning, useReportAllowed } from "./planningKit.jsx";
import { usePlanningRules, withinText } from "./processRules.js";

const STATUS = { met: { label: "Met", tone: "ok" }, "on-track": { label: "On track", tone: "warn" }, behind: { label: "Behind", tone: "bad" } };
const TIER = { trunk: "Trunk", metro: "Metro", "long-haul": "Long-haul", access: "Access" };
const REASON = { civil: "survey, permits and civil works", capacity: "a cable on its route over-committed" };

/**
 * Network today › Planning & growth: the network planning manager's page at a glance, each figure opening its section,
 * with the planning work the AI workforce is doing and the decisions it waits for.
 */
export default function PlanningLens({ onNavigate, onOpenWorkflow = null }) {
  const { data, error } = usePlanning("planning/summary");
  const reportAllowed = useReportAllowed();
  const rules = usePlanningRules();
  const go = (section) => onNavigate?.("planning", section);
  if (error && !data) return <div className="aur-empty">The planning summary could not be read: {error}</div>;
  if (!data) return <div className="aur-empty aur-scan">Reading capacity, shared-route risk and rollout…</div>;
  const c = data.capacity;
  const r = data.resilience;
  const ro = data.rollout;
  const p = data.pipeline;
  const first = c.firstExhaustion;

  return (
    <div className="aur-page pl-root">
      <header className="aur-hero pl-hero">
        <div>
          <div className="aur-eyebrow">
            <TrendingUp size={14} aria-hidden="true" /> Network today · Planning & growth · live
          </div>
          <h1>
            Capacity, resilience and rollout, <span className="aur-gradient-text">at a glance</span>
          </h1>
          <p className="pl-headline">{data.headline}</p>
        </div>
        <div className="aur-actions">
          {reportAllowed && (
            <a className="aur-btn is-ghost" href={reportHref()} target="_blank" rel="noreferrer">
              <FileText size={15} aria-hidden="true" /> Planning report
            </a>
          )}
          <button type="button" className="aur-btn" onClick={() => go("capacity")}>
            Open network planning <ArrowRight size={15} aria-hidden="true" />
          </button>
        </div>
      </header>

      <section className="pl-tiles" aria-label="Planning and growth figures">
        <Tile icon={<Gauge size={14} aria-hidden="true" />} label="Fibre utilisation" value={pct1(c.utilisation)} note={`committed of ${num(c.fibreKm)} fibre-km · ${pct1(c.litShare)} lit`} tone={c.utilisation >= 0.75 ? "warn" : "ok"} onClick={() => go("capacity")} />
        <Tile icon={<TrendingUp size={14} aria-hidden="true" />} label={`Cables above ${rules.amberPct}%`} value={`${c.above80} of ${c.cables}`} note={`${c.above90} above ${rules.redPct}% · ${c.hot} on the hot list`} tone={c.above90 || c.short ? "bad" : c.above80 ? "warn" : "ok"} onClick={() => go("capacity")} />
        <Tile icon={<Wrench size={14} aria-hidden="true" />} label="First exhaustion" value={first ? (first.months === 0 ? "Now" : plural(Math.max(1, Math.round(first.months)), "month")) : "None"} note={first ? `${first.id} · ${first.name}${first.months ? ` · ${monthYear(first.at)}` : " · full on its orders"}` : "No cable growing toward full"} tone={first && first.months !== null && first.months <= rules.hotMonths ? "bad" : "ok"} onClick={() => go("capacity")} />
        <Tile icon={<Split size={14} aria-hidden="true" />} label="Circuits with shared risk" value={r.withSharedRisk} note={`of ${r.protected} protected · ${r.sameCable} same cable · ${r.sameDuct} same duct · ${r.sameSite} same CO/POP`} tone={r.withSharedRisk ? "warn" : "ok"} onClick={() => go("resilience")} />
        <Tile icon={<ShieldAlert size={14} aria-hidden="true" />} label="Critical single-homed" value={r.criticalUnprotected} note={`critical circuits with no protection · ${r.unprotected} unprotected in all`} tone={r.criticalUnprotected ? "bad" : "ok"} onClick={() => go("resilience")} />
        <Tile icon={<Home size={14} aria-hidden="true" />} label="Homes passed" value={pct1(ro.coverage)} note={`target ${pct1(ro.target)} · ${num(ro.passed)} of ${num(ro.households)} · ${ro.behind} municipalities behind`} tone={ro.coverage >= ro.target ? "ok" : "warn"} onClick={() => go("rollout")} />
        <Tile icon={<Construction size={14} aria-hidden="true" />} label="Pipeline needing new build" value={qar(p.needsBuildQar, true)} note={`${p.count} of ${p.totalOrders} orders in flight · ${qar(p.totalPipelineQar, true)} pipeline in all`} tone={p.capacity.count ? "bad" : "ai"} onClick={() => go("orders")} />
      </section>

      <div className="pla-agents">
        <WorkforceToday area="planning" title="Planning work the AI workforce is doing" onOpenWorkflow={onOpenWorkflow} onNavigate={onNavigate} />
        <PlanningDecisions onOpenWorkflow={onOpenWorkflow} />
      </div>

      <div className="pl-sections">
        <section className="aur-card" aria-label="Capacity">
          <header className="aur-card-head">
            <Gauge size={16} aria-hidden="true" />
            <div>
              <h2>Capacity</h2>
              <span className="aur-card-sub">fibre committed by tier, the cables to relieve first</span>
            </div>
            <button type="button" className="pl-card-link" onClick={() => go("capacity")}>
              Capacity <ArrowUpRight size={13} aria-hidden="true" />
            </button>
          </header>
          <div className="aur-card-body">
            <div className="pl-tiers">
              {c.tiers.map((t) => (
                <div key={t.tier} className="pl-tier">
                  <span>{TIER[t.tier] ?? t.tier}</span>
                  <b>{pct1(t.utilisation, 0)}</b>
                  <Meter value={t.utilisation} tone={toneOf(t.utilisation, rules)} label={`${TIER[t.tier]}: ${pct1(t.utilisation, 0)} committed`} />
                  <small className="aur-muted">
                    {t.cables} cables{t.hot ? ` · ${t.hot} hot` : ""}
                  </small>
                </div>
              ))}
            </div>
            {c.top.length ? (
              <ul className="pl-rows">
                {c.top.map((x) => (
                  <li key={x.id} className="pl-row">
                    <span className="pl-row-main">
                      <b>
                        <span className="aur-mono">{x.id}</span> · {pct1(x.utilisation, 0)}
                      </b>
                      <small>
                        {x.exhaustion.label} · {x.short ? `short ${x.short}` : `${x.spare} spare`}
                      </small>
                    </span>
                    <Meter value={x.utilisation} tone={toneOf(x.utilisation, rules)} label={`${x.id}: ${pct1(x.utilisation, 0)} committed`} />
                    <span className={`pl-badge is-${SEVERITY_TONE[x.severity] ?? "warn"}`}>{x.upgrade ? (x.upgrade.startNow ? "Start now" : monthYear(x.upgrade.startBy)) : x.severity}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <div className="aur-empty">No cable above {rules.amberPct}% or running out {withinText(rules.hotMonths)}.</div>
            )}
          </div>
        </section>

        <section className="aur-card" aria-label="Resilience">
          <header className="aur-card-head">
            <ShieldCheck size={16} aria-hidden="true" />
            <div>
              <h2>Resilience</h2>
              <span className="aur-card-sub">backups that share a cable, a duct or a building · the riskiest first</span>
            </div>
            <button type="button" className="pl-card-link" onClick={() => go("resilience")}>
              The audit <ArrowUpRight size={13} aria-hidden="true" />
            </button>
          </header>
          <div className="aur-card-body">
            <ul className="pl-rows">
              {r.top.map((x) => (
                <li key={x.id} className="pl-row">
                  <span className="pl-row-main">
                    <b>
                      <span className="aur-mono">{x.id}</span> · {x.client}
                    </b>
                    <small>
                      {x.criticality} · {qar(x.monthlyQar, true)} a month{x.fix?.capexQar ? ` · fix ${qar(x.fix.capexQar, true)}` : ""}
                    </small>
                  </span>
                  <span className="pl-row-badges">
                    {x.badges.slice(0, 2).map((b) => (
                      <RiskBadge key={b} id={b} />
                    ))}
                  </span>
                  <span className="pl-num aur-muted">score {x.score}</span>
                </li>
              ))}
            </ul>
            <p className="pl-source">
              Fixes proposed for {qar(r.fixCapexQar, true)} remove about {num(Math.round(r.fixGainMinYear))} minutes a year of expected outage; {qar(r.exposureMonthlyQar, true)} a month rides on circuits at risk.
            </p>
          </div>
        </section>

        <section className="aur-card" aria-label="Rollout">
          <header className="aur-card-head">
            <Home size={16} aria-hidden="true" />
            <div>
              <h2>Rollout</h2>
              <span className="aur-card-sub">homes passed against the target (the line), by municipality</span>
            </div>
            <button type="button" className="pl-card-link" onClick={() => go("rollout")}>
              Rollout & demand <ArrowUpRight size={13} aria-hidden="true" />
            </button>
          </header>
          <div className="aur-card-body">
            {ro.municipalities.map((m) => (
              <div key={m.id} className="pl-cov">
                <span>
                  {m.name}
                  <small> · {m.kind}</small>
                </span>
                <FillBar parts={[{ label: "Passed", value: m.passed, tone: STATUS[m.status].tone }]} total={m.households} marker={m.target} markerLabel={`Target ${pct1(m.target, 0)}`} label={`${m.name}: ${pct1(m.coverage)} passed against ${pct1(m.target, 0)}`} />
                <span className="pl-num">{pct1(m.coverage, 1)}</span>
              </div>
            ))}
            <p className="pl-source">
              {num(ro.towers.fibre)} of {num(ro.towers.total)} 5G sites on fibre ({ro.towers.microwave} on microwave) · {num(ro.developments.homes)} homes coming in {ro.developments.developments} developments: {num(ro.toPass2027)} to pass by the {ro.by} to stay on target.
            </p>
          </div>
        </section>
      </div>

      <div className="pl-bottom">
        <section className="aur-card" aria-label="Orders that need new build">
          <header className="aur-card-head">
            <Construction size={16} aria-hidden="true" />
            <div>
              <h2>Orders that need new build</h2>
              <span className="aur-card-sub">
                {p.civil.count} need survey, permits and civil works ({qar(p.civil.qar, true)}) · {p.capacity.count} wait on an over-committed cable
              </span>
            </div>
            <button type="button" className="pl-card-link" onClick={() => go("orders")}>
              Order journey <ArrowUpRight size={13} aria-hidden="true" />
            </button>
          </header>
          <div className="aur-card-body">
            {p.orders.length ? (
              <ul className="pl-rows">
                {p.orders.map((o) => (
                  <li key={o.id} className="pl-row">
                    <span className="pl-row-main">
                      <b>{o.title}</b>
                      <small>
                        <span className="aur-mono">{o.id}</span> · {o.clientName} · {o.stage} · due {shortDate(o.committedAt)} · {o.reasons.map((x) => REASON[x]).join(", ")}
                        {o.fullCables.length ? ` · ${o.fullCables.join(", ")} full` : ""}
                      </small>
                    </span>
                    <span />
                    <span className="pl-num">{qar(o.quoteQar, true)}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <div className="aur-empty">Every order in flight can be supplied from the network as it is.</div>
            )}
          </div>
        </section>

        <section className="aur-card" aria-label="Upgrades that pay back">
          <header className="aur-card-head">
            <Wrench size={16} aria-hidden="true" />
            <div>
              <h2>Upgrades that pay back</h2>
              <span className="aur-card-sub">
                {c.upgrades.count} proposed for {qar(c.upgrades.capexQar, true)} · {c.upgrades.startNow} to start now
              </span>
            </div>
            <button type="button" className="pl-card-link" onClick={() => go("capacity")}>
              Capacity <ArrowUpRight size={13} aria-hidden="true" />
            </button>
          </header>
          <div className="aur-card-body">
            <ul className="pl-rows">
              {c.top
                .filter((x) => x.upgrade)
                .map((x) => (
                  <li key={x.id} className="pl-row">
                    <span className="pl-row-main">
                      <b>
                        <span className="aur-mono">{x.id}</span> · {x.upgrade.title}
                      </b>
                      <small>{x.upgrade.paybackMonths ? `pays back in ${plural(x.upgrade.paybackMonths, "month")} of sales` : "no sales beyond its capacity yet"}</small>
                    </span>
                    <span className={`pl-badge is-${x.upgrade.startNow ? "bad" : "info"}`}>{x.upgrade.startNow ? "Start now" : `By ${monthYear(x.upgrade.startBy)}`}</span>
                    <span className="pl-num">{qar(x.upgrade.capexQar, true)}</span>
                  </li>
                ))}
            </ul>
          </div>
        </section>
      </div>
    </div>
  );
}

function Tile({ icon, label, value, note, tone = "info", onClick }) {
  return (
    <button type="button" className={`pl-tile is-${tone}`} onClick={onClick} aria-label={`${label}: ${value}. ${note}`}>
      <span className="pl-tile-label">
        {icon} {label}
      </span>
      <span className="pl-tile-value">{value}</span>
      <span className="pl-tile-note">{note}</span>
      <ArrowUpRight size={14} className="pl-tile-go" aria-hidden="true" />
    </button>
  );
}
