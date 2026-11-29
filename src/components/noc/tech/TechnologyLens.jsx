import { createContext, useCallback, useContext, useId, useMemo, useState } from "react";
import { Activity, ArrowRight, BellRing, Cable, CirclePause, ChevronDown, CircleCheck, ClipboardCheck, Construction, Droplets, FileSearch, FileText, Gavel, Gauge, Handshake, ListChecks, Printer, RefreshCw, ShieldAlert, ShieldCheck, Sparkles, Timer, TrendingUp, Wrench, Zap } from "lucide-react";
import { nocApi } from "../nocApi.js";
import { AgentChip, AgentFaces, contextKey, HandToWorkforce, MissionView, start as handOver, useWorkforceBatch, WorkforcePanel } from "../workforce/index.js";
import { Face, FINAL, OrgMark, statusOf } from "../workforce/workforceKit.jsx";
import { CAUSE_COLOR, CauseColumns, RiskGauge, TrendChart } from "./techCharts.jsx";
import { fmt, plural, Sev, STATE_LABEL, STATE_TONE, useNocView } from "./techKit.jsx";
import "./tech.css";
import "./cto.css";

const DRIVER_ICON = { fibre: Cable, spof: Activity, ageing: Timer, digging: Construction, plant: Zap, cyber: ShieldAlert };
const WORK_ICON = { predictive: Wrench, changes: ClipboardCheck, acceptance: CircleCheck, alarms: BellRing, reports: FileText, permits: FileSearch };
const FIX_ICON = { wear: Wrench, dig: Construction, degrade: Activity, water: Droplets };
const FIX_STATE = { predicted: ["Predicted", "is-warn"], "in hand": ["In hand", "is-info"], fixed: ["Fixed before it failed", "is-ok"] };
const TONE_VAR = { ok: "var(--ok)", info: "var(--accent)", warn: "var(--warn)", bad: "var(--bad)" };

const availTone = (v) => (v == null ? "is-muted" : v >= 99.95 ? "is-ok" : v >= 99.8 ? "is-warn" : "is-bad");
const availWidth = (v) => (v == null ? 0 : Math.max(3, Math.min(100, ((v - 99.5) / 0.5) * 100)));
const daysText = (d) => (d == null ? "–" : d < 1 ? "< 1 day" : `${Math.round(d * 10) / 10} ${Math.round(d * 10) === 10 ? "day" : "days"}`);
/** A figure that is already a percentage (81.6 → "81.6%"). */
const percent = (v, d = 0) => (v == null ? "–" : `${Number(v).toFixed(d)}%`);
const hoursText = (v) => (v == null ? "–" : `${Number(v).toLocaleString("en-US", { maximumFractionDigits: 1 })} h`);
const minutesText = (m) => (m == null ? "–" : m >= 120 ? `${Math.round(m / 6) / 10} h` : `${Math.round(m * 10) / 10} min`);
const andList = (list) => (list.length > 1 ? `${list.slice(0, -1).join(", ")} and ${list.at(-1)}` : (list[0] ?? ""));
const pctTone = (v, good = 90, fair = 75) => (v == null ? "" : v >= good ? "is-ok" : v >= fair ? "is-warn" : "is-bad");
const isOver = (m) => FINAL.has(m.status) || m.status === "needs_attention";

/** A mission in one line (its lead, where it stands, its title), opening the live mission below it. */
function MissionChip({ mission, open, onClick, controls }) {
  const status = statusOf(mission);
  return (
    <button type="button" className={`cto-mission-chip is-${status.tone}`} onClick={onClick} aria-expanded={open} aria-controls={controls} aria-label={`${status.label}: ${mission.title}. ${open ? "Hide" : "Show"} the mission`}>
      <Face agent={mission.lead} size="xs" live={!isOver(mission)} />
      <span>
        <b>{status.label}</b>
        <small>{mission.title}</small>
      </span>
      <ChevronDown size={14} aria-hidden="true" className="tech-chev" />
    </button>
  );
}

/**
 * The missions on everything this tab shows, loaded in one batch at the top (useWorkforceBatch) and read by each card:
 * `missionsOf(kind, id)`, `has(kind, id)` (the batch has answered for it), `start` (a hand-over, then a reload).
 */
const Missions = createContext({ missionsOf: () => [], has: () => true, error: null, reload: () => {}, start: handOver });

/** Every piece of work on the tab the AI workforce may have a mission on (the quick actions, the drivers, the decisions…). */
function contextsOf(t) {
  if (!t) return [];
  return [
    ...(t.actions ?? []).map((a) => a.context),
    ...(t.risk?.drivers ?? []).map((d) => d.mitigation?.context),
    ...(t.decisions?.items ?? []).map((x) => x.context),
    ...(t.fixes?.items ?? []).map((x) => (x.missionId ? { kind: "mission", id: x.missionId } : x.context)),
    t.work?.context,
    ...(t.partners?.rows ?? []).map((r) => r.context),
    t.control?.context,
    t.security?.context,
  ].filter((c) => c?.kind);
}

/**
 * The mission the AI workforce runs on one piece of this tab, as a line that opens the live mission (its cast, steps and
 * inline approvals), or the button that hands the work over (the mission it starts then opens here). `caption` names
 * the work beside a compact button; `compact` false is the full hand-over with the agents and what they will do.
 */
function MissionSlot({ context, playbook = null, label = null, caption = null, compact = true, onOpenWorkflow }) {
  const ws = useContext(Missions);
  const [open, setOpen] = useState(false);
  const domId = useId();
  const latest = context?.kind ? (ws.missionsOf(context.kind, context.id)[0] ?? null) : null;
  const known = !context?.kind || ws.has(context.kind, context.id);
  if (!latest && !known && !ws.error)
    return (
      <div className="cto-slot is-loading" aria-busy="true">
        <span className="aur-scan" aria-hidden="true" /> Reading what the AI workforce is doing…
      </div>
    );
  if (!latest && !known && ws.error)
    return (
      <div className="cto-slot is-error">
        The AI workforce could not be read: {ws.error}{" "}
        <button type="button" className="wkf-link" onClick={ws.reload}>
          Try again
        </button>
      </div>
    );
  if (latest)
    return (
      <div className={`cto-slot has-mission${open ? " is-open" : ""}`}>
        <div className="cto-slot-row">
          <MissionChip mission={latest} open={open} onClick={() => setOpen((v) => !v)} controls={domId} />
          {playbook?.id && isOver(latest) ? <HandToWorkforce playbook={playbook.id} args={playbook.args ?? {}} label={label ?? playbook.label} start={ws.start} onOpenWorkflow={onOpenWorkflow} onStarted={() => setOpen(true)} compact /> : null}
        </div>
        {open ? (
          <div id={domId} className="cto-slot-mission">
            <MissionView key={latest.id} mission={latest} compact onOpenWorkflow={onOpenWorkflow} onChanged={ws.reload} />
          </div>
        ) : null}
      </div>
    );
  if (!playbook?.id) return null;
  return (
    <div className={`cto-slot is-idle${compact ? " is-compact" : ""}`}>
      {caption && compact ? <span className="cto-slot-caption">{caption}</span> : null}
      <HandToWorkforce playbook={playbook.id} args={playbook.args ?? {}} label={label ?? playbook.label} start={ws.start} onOpenWorkflow={onOpenWorkflow} onStarted={() => setOpen(true)} compact={compact} />
    </div>
  );
}

/** A quick action: work the CTO hands to the AI workforce in one click, with the agents who will do it. */
function QuickAction({ a, onOpenWorkflow }) {
  return (
    <section className="aur-card cto-quick-card" aria-label={`Quick action: ${a.context.label}`}>
      <div className="aur-card-head">
        <Sparkles size={16} aria-hidden="true" />
        <h2>{a.context.label}</h2>
      </div>
      <div className="aur-card-body">
        <MissionSlot context={a.context} playbook={{ id: a.id, args: a.args, label: a.label }} compact={false} onOpenWorkflow={onOpenWorkflow} />
      </div>
    </section>
  );
}

/** Who takes a driver down, step by step, with the people, partners and clients concerned. */
function Story({ m }) {
  const extra = [m.cast.people?.length ? `People: ${andList(m.cast.people)}` : null, m.cast.partners?.length ? `Partners: ${andList(m.cast.partners)}` : null, m.cast.customers ? `Clients: ${m.cast.customers}` : null].filter(Boolean);
  return (
    <div className="cto-story">
      <h4>Who takes it down</h4>
      <ol>
        {m.story.map((s, i) => (
          <li key={`${s.agent}-${i}`}>
            <Face agent={m.cast.agents.find((a) => a.ref === s.agent) ?? s.agent} size="sm" />
            <span>
              <b>{s.name}</b> {s.does}
            </span>
          </li>
        ))}
      </ol>
      {extra.length ? <p className="aur-muted">{extra.join(" · ")}</p> : null}
    </div>
  );
}

/** One risk driver: its score and points, who in the AI workforce takes it down, and the mission doing it. */
function Driver({ d, open, onToggle, onOpen, onOpenWorkflow }) {
  const m = d.mitigation;
  const ws = useContext(Missions);
  const latest = m ? (ws.missionsOf(m.context.kind, m.context.id)[0] ?? null) : null;
  const loading = Boolean(m) && !ws.has(m.context.kind, m.context.id) && !ws.error;
  const Icon = DRIVER_ICON[d.id] ?? Activity;
  const quiet = !(d.score > 0);
  const detailId = `cto-driver-${d.id}`;
  return (
    <li className={`tech-driver cto-driver${open ? " is-open" : ""}${quiet ? " is-quiet" : ""}`}>
      <button type="button" className="tech-driver-row" aria-expanded={open} aria-controls={detailId} onClick={onToggle}>
        <Icon size={16} aria-hidden="true" className="tech-driver-icon" />
        <span className="tech-driver-name">
          <strong>{d.label}</strong>
          <small>{d.headline}</small>
        </span>
        <span className="tech-driver-meter" aria-label={`Score ${d.score} of 100`}>
          <span className={d.score >= 70 ? "is-bad" : d.score >= 40 ? "is-warn" : "is-ok"} style={{ width: `${Math.max(2, d.score)}%` }} />
        </span>
        <span className="tech-driver-score">
          <b>{d.score}</b>
          <small>× {d.weight.toFixed(2)}</small>
        </span>
        <span className="tech-driver-points">+{d.points}</span>
        <ChevronDown size={15} aria-hidden="true" className="tech-chev" />
      </button>
      {m ? (
        <div className="cto-driver-story">
          <AgentFaces agents={m.cast.agents} max={4} />
          <span className="cto-driver-plan">
            <b>{m.label}</b>
            <small>
              {m.story.map((s) => s.name).filter((n, i, all) => all.indexOf(n) === i).join(" → ")}
              {m.cast.partners?.length ? ` · with ${andList(m.cast.partners)}` : ""}
            </small>
          </span>
          <span className="cto-driver-action">
            {latest ? (
              <MissionChip mission={latest} open={open} onClick={onToggle} controls={detailId} />
            ) : loading ? (
              <span className="cto-chip-wait aur-muted">Reading the missions…</span>
            ) : quiet ? (
              <span className="cto-chip-wait aur-muted">Quiet now · the agents keep watching</span>
            ) : (
              <HandToWorkforce playbook={m.playbook.id} args={m.playbook.args} label={m.label} start={ws.start} onOpenWorkflow={onOpenWorkflow} onStarted={onOpen} compact />
            )}
          </span>
        </div>
      ) : null}
      {open ? (
        <div id={detailId} className="cto-driver-detail">
          <div className="cto-driver-evidence">
            <h4>What drives it</h4>
            {d.items.length ? (
              <ul>
                {d.items.map((i) => (
                  <li key={`${d.id}-${i.id}-${i.label}`} className={`is-${i.tone ?? "info"}`}>
                    <b>{i.label}</b>
                    <span>{i.detail}</span>
                    {i.points != null ? <em>{i.points}</em> : null}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="aur-muted">Nothing adds to this driver right now.</p>
            )}
            <small className="aur-muted">Source: {d.source}</small>
          </div>
          <div className="cto-driver-mission">
            {m && latest ? <WorkforcePanel context={m.context} playbook={quiet ? null : m.playbook} title="The AI workforce on this risk" compact limit={3} onOpenWorkflow={onOpenWorkflow} /> : m ? <Story m={m} /> : null}
          </div>
        </div>
      ) : null}
    </li>
  );
}

function RiskSection({ risk, onOpenWorkflow }) {
  const [open, setOpen] = useState(null);
  const top = risk.drivers[0];
  const active = risk.drivers.filter((d) => d.score > 0);
  return (
    <>
      <section className="aur-card tech-col-4 tech-at-mid-5 tech-risk" aria-labelledby="cto-risk-h">
        <div className="aur-card-head">
          <Gauge size={17} aria-hidden="true" />
          <h2 id="cto-risk-h">Network risk index</h2>
          <span className="aur-card-sub">0–100 · recomputed live</span>
        </div>
        <div className="aur-card-body">
          <RiskGauge score={risk.score} band={risk.band} bands={risk.bands} />
          <p className="tech-risk-note">
            Six drivers, each scored 0–100 and weighted. {active.length === 1 ? "One is" : `${active.length} are`} with the AI workforce; the biggest now: <b>{top?.label}</b> (+{top?.points}).
          </p>
          <ul className="tech-bands" aria-label="Bands">
            {risk.bands.map((b, i) => (
              <li key={b.label} className={`is-${i === risk.bands.length - 1 ? "severe" : b.tone}${b.label === risk.band ? " is-current" : ""}`}>
                <i aria-hidden="true" />
                {b.label} <small>≤ {b.max}</small>
              </li>
            ))}
          </ul>
        </div>
      </section>
      <section className="aur-card tech-col-8 tech-at-mid-7 cto-drivers" aria-labelledby="cto-drivers-h">
        <div className="aur-card-head cto-head">
          <TrendingUp size={17} aria-hidden="true" />
          <h2 id="cto-drivers-h">Network risk, and what the AI workforce is doing about it</h2>
          <span className="aur-card-sub">score × weight = points · open a driver for its evidence and its mission</span>
        </div>
        <ul className="aur-card-body tech-driver-list">
          {risk.drivers.map((d) => (
            <Driver key={d.id} d={d} open={open === d.id} onToggle={() => setOpen((o) => (o === d.id ? null : d.id))} onOpen={() => setOpen(d.id)} onOpenWorkflow={onOpenWorkflow} />
          ))}
        </ul>
      </section>
    </>
  );
}

function Missing({ title, icon: Icon, what, span = "tech-col-12" }) {
  return (
    <section className={`aur-card ${span}`} aria-label={title}>
      <div className="aur-card-head">
        <Icon size={17} aria-hidden="true" />
        <h2>{title}</h2>
      </div>
      <div className="aur-card-body">
        <div className="aur-empty">{what}</div>
      </div>
    </section>
  );
}

// ---------- decisions for the CTO ----------
function Decision({ x, onOpenWorkflow }) {
  const kind = x.kind === "capacity" ? "Capex upgrade" : "Diverse route";
  return (
    <li className={`cto-decision is-${x.kind}`}>
      <div className="cto-decision-top">
        <span className={`aur-badge ${x.kind === "capacity" ? "is-info" : "is-ai"}`}>{kind}</span>
        {x.urgency ? <span className={`aur-badge ${x.startNow ? "is-warn" : "is-muted"}`}>{x.urgency}</span> : null}
      </div>
      <h3>{x.title}</h3>
      <p className="cto-decision-what">
        <b>{x.action}</b>
        {x.why ? ` · ${x.why}` : ""}
      </p>
      <dl className="cto-figs">
        <div>
          <dt>Capex</dt>
          <dd>{fmt.qar(x.capexQar)}</dd>
        </div>
        <div>
          <dt>Revenue at risk</dt>
          <dd>{fmt.qar(x.revenueAtRiskQar)}</dd>
        </div>
        <div>
          <dt>Payback</dt>
          <dd>{x.paybackMonths == null ? "–" : `${x.paybackMonths} months`}</dd>
        </div>
        <div>
          <dt>Lead time</dt>
          <dd>{x.leadTime ? x.leadTime.split(":")[0] : "–"}</dd>
        </div>
      </dl>
      <details className="cto-case">
        <summary>The business case</summary>
        <ul>
          {x.case.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      </details>
      <p className="cto-prepared">
        <Face agent={x.preparedBy} size="sm" />
        <span>
          Prepared by <b>{x.preparedBy?.name ?? "Amira"}</b>
          {x.with?.length ? ` with ${andList(x.with.map((a) => a.name))}` : ""}
        </span>
      </p>
      <MissionSlot context={x.context} playbook={x.playbook} label="Approve the build" caption="Approve the build" onOpenWorkflow={onOpenWorkflow} />
    </li>
  );
}

function Decisions({ decisions, onOpenWorkflow }) {
  const { items, totals, preparedBy } = decisions;
  return (
    <section className="aur-card tech-col-12 cto-decisions" aria-labelledby="cto-dec-h">
      <div className="aur-card-head cto-head">
        <Gavel size={17} aria-hidden="true" />
        <h2 id="cto-dec-h">Decisions for the CTO</h2>
        <span className="aur-card-sub">capex upgrades and diverse routes, each with the business case {preparedBy?.name ?? "Amira"} prepared · on your approval Ziad raises the purchase order and books the contractor, Reem plans the build, Basel handles the permits with Ashghal and Rania tells the clients</span>
        {items.length ? (
          <div className="aur-actions">
            <span className="aur-badge is-info">{fmt.qar(totals.capexQar)} of capex</span>
            <span className="aur-badge is-warn">{fmt.qar(totals.revenueAtRiskQar)} of revenue at risk</span>
          </div>
        ) : null}
      </div>
      <div className="aur-card-body">
        {items.length ? (
          <ul className="cto-decision-grid">
            {items.map((x) => (
              <Decision key={x.id} x={x} onOpenWorkflow={onOpenWorkflow} />
            ))}
          </ul>
        ) : (
          <div className="aur-empty">No upgrade or diverse route is waiting for you: every cable filling up has a plan and every exposed critical circuit a way round.</div>
        )}
      </div>
    </section>
  );
}

// ---------- fixes before they fail ----------
function Fix({ x, onOpenWorkflow }) {
  const Icon = FIX_ICON[x.kind] ?? Wrench;
  const [label, tone] = FIX_STATE[x.state] ?? [x.state, "is-muted"];
  const soon = x.daysToFailure == null ? 0 : Math.max(0, 1 - Math.min(14, x.daysToFailure) / 14);
  const context = x.missionId ? { kind: "mission", id: x.missionId } : x.context;
  const impact = x.impact;
  return (
    <li className={`cto-fix is-${x.kind}`}>
      <div className="cto-fix-head">
        <Icon size={16} aria-hidden="true" className="cto-fix-icon" />
        <div className="cto-fix-title">
          <strong>{x.title}</strong>
          <span>{[x.asset, x.window, x.vendor].filter(Boolean).join(" · ")}</span>
        </div>
        <span className={`aur-badge ${tone}`}>{label}</span>
      </div>
      <dl className="cto-figs is-fix">
        <div>
          <dt>To failure</dt>
          <dd>
            {daysText(x.daysToFailure)}
            <span className="tech-mini-bar" aria-hidden="true">
              <span className={soon > 0.8 ? "is-bad" : soon > 0.5 ? "is-warn" : "is-ok"} style={{ width: `${Math.max(4, soon * 100)}%` }} />
            </span>
          </dd>
        </div>
        <div>
          <dt>Probability</dt>
          <dd>{x.probability == null ? "–" : fmt.pct(x.probability)}</dd>
        </div>
        <div>
          <dt>Clients protected</dt>
          <dd>{impact ? fmt.num(impact.clients) : "–"}</dd>
        </div>
        <div>
          <dt>Cost avoided</dt>
          <dd>{x.costAvoidedQar == null ? "–" : fmt.qar(x.costAvoidedQar)}</dd>
        </div>
      </dl>
      {impact?.services ? (
        <p className="cto-fix-impact">
          A failure would take down {plural(impact.services, "service")} of {andList(impact.names)}
          {impact.monthlyQar ? ` (${fmt.qar(impact.monthlyQar)} a month)` : ""}
          {impact.rerouted ? `; ${plural(impact.rerouted, "protected service")} would move to their diverse route` : ""}.
        </p>
      ) : impact ? (
        <p className="cto-fix-impact">No client service on it is left without a diverse route{impact.rerouted ? `: ${plural(impact.rerouted, "protected service")} would move` : ""}.</p>
      ) : null}
      {x.recommendation ? <p className="cto-fix-next">Next: {x.recommendation}</p> : null}
      <MissionSlot context={context} playbook={x.missionId ? null : x.playbook} label="Fix it before it fails" caption="Fix it before it fails" onOpenWorkflow={onOpenWorkflow} />
    </li>
  );
}

function Fixes({ fixes, onOpenWorkflow }) {
  const { items, totals } = fixes;
  return (
    <section className="aur-card tech-col-12 cto-fixes" aria-labelledby="cto-fix-h">
      <div className="aur-card-head cto-head">
        <Wrench size={17} aria-hidden="true" />
        <h2 id="cto-fix-h">Fixes before they fail</h2>
        <span className="aur-card-sub">each predicted failure, the mission fixing it and the clients it would have taken down</span>
        {items.length ? (
          <div className="aur-actions">
            <span className="aur-badge is-warn">{plural(totals.predicted, "predicted failure")}</span>
            <span className="aur-badge is-info">{totals.inHand} in hand</span>
            <span className="aur-badge is-ok">{fmt.qar(totals.avoidedQar)} of failure cost avoided</span>
          </div>
        ) : null}
      </div>
      <div className="aur-card-body">
        {items.length ? (
          <ul className="cto-fix-grid">
            {items.map((x) => (
              <Fix key={x.id} x={x} onOpenWorkflow={onOpenWorkflow} />
            ))}
          </ul>
        ) : (
          <div className="aur-empty">No failure predicted in the next 14 days: every plant asset, splice and cable is within its baseline.</div>
        )}
      </div>
    </section>
  );
}

// ---------- engineering work ----------
function WeekBars({ weeks }) {
  const max = Math.max(1, ...weeks.map((w) => w.hours ?? 0));
  return (
    <ol className="cto-weeks" aria-label="Engineer-hours given back, week by week">
      {weeks.map((w, i) => {
        const now = i === weeks.length - 1;
        return (
          <li key={w.from} className={now ? "is-now" : undefined} title={`${now ? "This week" : `Week from ${w.label}`}: ${hoursText(w.hours)}`}>
            <span className="cto-weeks-bar">
              <span style={{ height: `${Math.max(4, ((w.hours ?? 0) / max) * 100)}%` }} />
            </span>
            <b>{Math.round(w.hours ?? 0)}</b>
            <small>{now ? "This week" : w.label.replace(/^[A-Za-z]{3} /, "")}</small>
          </li>
        );
      })}
    </ol>
  );
}

function WorkItem({ r, period }) {
  const Icon = WORK_ICON[r.id] ?? ListChecks;
  const x = r[period];
  const [first, second] = x.figures;
  return (
    <li className={`cto-work-item is-${r.id}`}>
      <div className="cto-work-top">
        <span className="cto-work-icon">
          <Icon size={15} aria-hidden="true" />
        </span>
        <strong>{r.label}</strong>
        <span className="cto-work-hours" title="Engineer-hours given back">
          {hoursText(x.hours)}
        </span>
      </div>
      <p className="cto-work-figs">
        <b>{fmt.num(first?.value)}</b> {first?.label}
        {second ? (
          <>
            {" · "}
            <b>{fmt.num(second.value)}</b> {second.label}
          </>
        ) : null}
      </p>
      {r.id === "alarms" ? (
        <div className="cto-noise">
          <span className="tech-mini-bar" aria-hidden="true">
            <span className="is-ok" style={{ width: `${x.noiseRemovedPct ?? 0}%` }} />
          </span>
          <small>
            {percent(x.noiseRemovedPct)} of the noise removed{x.incidents ? ` · ${plural(x.incidents, "major incident")} found in it` : ""}
          </small>
        </div>
      ) : null}
      <p className="cto-work-what">{r.what}</p>
      <div className="cto-work-who">
        <AgentFaces agents={r.agents} max={3} />
        <span>
          {andList(r.agents.map((a) => a.name))}
          {r.partners.length ? ` with ${andList(r.partners)}` : ""}
        </span>
      </div>
    </li>
  );
}

function Work({ work, onOpenWorkflow }) {
  const [period, setPeriod] = useState("week");
  const total = work.totals[period];
  return (
    <section className="aur-card tech-col-12 cto-work" aria-labelledby="cto-work-h">
      <div className="aur-card-head cto-head">
        <ListChecks size={17} aria-hidden="true" />
        <h2 id="cto-work-h">Engineering work the AI workforce carries</h2>
        <span className="aur-card-sub">from the missions, the alarm console, the change calendar, the acceptance tests and the outage reports</span>
        <div className="aur-actions">
          <div className="aur-tabs" role="tablist" aria-label="Period">
            {["week", "month"].map((k) => (
              <button key={k} type="button" role="tab" aria-selected={period === k} onClick={() => setPeriod(k)}>
                {work.periods[k].label}
              </button>
            ))}
          </div>
        </div>
      </div>
      <div className="aur-card-body cto-work-body">
        <div className="cto-work-total">
          <span className="cto-work-big">{hoursText(total.hours)}</span>
          <span className="cto-work-of">of engineers' time given back {period === "week" ? "this week" : "this month"}</span>
          <small>{period === "month" ? `About ${work.totals.month.engineers} full-time engineers, carried by the agents` : `${hoursText(work.totals.month.hours)} this month, about ${work.totals.month.engineers} full-time engineers`}</small>
          <WeekBars weeks={work.weeks} />
          <MissionSlot context={work.context} playbook={work.playbook} caption="The weekly risk review" onOpenWorkflow={onOpenWorkflow} />
        </div>
        <ul className="cto-work-grid">
          {work.rows.map((r) => (
            <WorkItem key={r.id} r={r} period={period} />
          ))}
        </ul>
      </div>
      <details className="cto-basis">
        <summary>How the hours are counted</summary>
        <ul>
          {work.basis.map((b) => (
            <li key={b}>{b}</li>
          ))}
        </ul>
      </details>
    </section>
  );
}

// ---------- field partners ----------
function Partner({ r, onOpenWorkflow }) {
  const m = r.month;
  return (
    <li className="cto-partner">
      <div className="cto-partner-head">
        <OrgMark org={r.name} kind="partner" />
        <div className="cto-partner-name">
          <strong>{r.name}</strong>
          <small>
            {r.role}
            {r.contract ? ` · ${r.contract}` : ""}
          </small>
        </div>
        <span className={`aur-badge ${r.a2a ? "is-ai" : "is-muted"}`}>{r.a2a ? `A2A · ${r.a2aWeek} this week` : "Phone and email"}</span>
      </div>
      <dl className="cto-figs is-partner">
        <div>
          <dt>Jobs</dt>
          <dd>
            {fmt.num(m.jobs)}
            <small>
              {m.repairs} repairs · {m.works} works
            </small>
          </dd>
        </div>
        <div>
          <dt>On time</dt>
          <dd className={pctTone(m.onTimePct)}>
            {percent(m.onTimePct, 1)}
            <small>vs {r.contractMin} min in the contract</small>
          </dd>
        </div>
        <div>
          <dt>To site</dt>
          <dd>
            {m.avgToSiteMin == null ? "–" : `${m.avgToSiteMin} min`}
            <small>on average</small>
          </dd>
        </div>
        <div>
          <dt>Repair</dt>
          <dd>
            {hoursText(m.repairH)}
            <small>median on site</small>
          </dd>
        </div>
        <div>
          <dt>Inside SLA</dt>
          <dd className={pctTone(m.withinSlaPct)}>
            {percent(m.withinSlaPct, 1)}
            <small>of the repairs</small>
          </dd>
        </div>
        <div>
          <dt>Open now</dt>
          <dd className={r.open ? "is-warn" : ""}>
            {fmt.num(r.open)}
            <small>work orders</small>
          </dd>
        </div>
      </dl>
      <p className="cto-partner-via">
        <AgentFaces agents={r.coordinators} max={2} />
        <span>{r.via}</span>
      </p>
      <p className="cto-partner-note">
        {r.lateRegions.length ? `Late arrivals this month: ${r.lateRegions.slice(0, 2).map((x) => `${x.region} (${x.count})`).join(", ")}` : m.onTimePct === 100 ? "Every repair reached site on time this month" : "No late arrival this month"}
        {` · about ${fmt.qar(m.spendQar)} spent this month · ${plural(r.week.jobs, "job")} this week`}
      </p>
      <MissionSlot context={r.context} playbook={r.playbook} label={r.playbook.label} caption="Its scorecard" onOpenWorkflow={onOpenWorkflow} />
    </li>
  );
}

function Partners({ partners, onOpenWorkflow }) {
  const { rows, totals, coordinators, basis } = partners;
  return (
    <section className="aur-card tech-col-12 cto-partners" aria-labelledby="cto-partners-h">
      <div className="aur-card-head cto-head">
        <Handshake size={17} aria-hidden="true" />
        <h2 id="cto-partners-h">Field partners, managed by the AI workforce</h2>
        <span className="aur-card-sub">
          this month, from QNBN's field jobs · {plural(totals.jobsMonth, "job")} · {percent(totals.onTimePct, 1)} of repairs reached on time
        </span>
        <div className="aur-actions cto-coordinators">
          {coordinators.map((a) => (
            <AgentChip key={a.key} agent={a} />
          ))}
          <span className="aur-badge is-ai">{plural(totals.a2aWeek, "A2A exchange")} this week</span>
        </div>
      </div>
      <div className="aur-card-body">
        {rows.length ? (
          <ul className="cto-partner-grid">
            {rows.map((r) => (
              <Partner key={r.id} r={r} onOpenWorkflow={onOpenWorkflow} />
            ))}
          </ul>
        ) : (
          <div className="aur-empty">No field job for the partners this month.</div>
        )}
        <p className="cto-note aur-muted">{basis}</p>
      </div>
    </section>
  );
}

// ---------- control of the AI workforce ----------
function Limits({ list, max = 3 }) {
  if (!list?.length) return <span className="aur-muted">–</span>;
  return (
    <ul className="cto-limits" title={list.length > max ? list.join(" · ") : undefined}>
      {list.slice(0, max).map((x) => (
        <li key={x}>{x}</li>
      ))}
      {list.length > max ? <li className="aur-muted">and {list.length - max} more</li> : null}
    </ul>
  );
}

function Control({ control, onOpenWorkflow }) {
  const { agents, week, paused, guardrails, audit } = control;
  const figures = [
    { id: "approvals", label: "Approvals given", value: week.approvals, note: week.people.length ? `by ${andList(week.people)}` : "by people this week", tone: "is-ok" },
    { id: "declined", label: "Declined", value: week.declined, note: "by people" },
    { id: "waiting", label: "Waiting now", value: week.waiting, note: "for a person", tone: week.waiting ? "is-warn" : "" },
    { id: "median", label: "Time to decide", value: week.medianMinutes == null ? "–" : minutesText(week.medianMinutes), note: "median" },
    { id: "holds", label: "Held for a person", value: week.holds, note: "by a guardrail or a limit" },
    { id: "stops", label: "Stopped", value: week.stops, note: "by a guardrail", tone: week.stops ? "is-bad" : "" },
    { id: "redacted", label: "Data held back", value: week.redacted, note: "from partners' agents" },
    { id: "audit", label: "Audit trail", value: audit.week, note: "entries this week" },
  ];
  return (
    <section className="aur-card tech-col-8 tech-at-mid-12 cto-control" aria-labelledby="cto-control-h">
      <div className="aur-card-head cto-head">
        <ShieldCheck size={17} aria-hidden="true" />
        <h2 id="cto-control-h">Control of the AI workforce</h2>
        <span className="aur-card-sub">what each agent may do alone, what needs a person, and what people decided this week</span>
      </div>
      <div className="aur-card-body cto-control-body">
        {paused ? (
          <p className="cto-paused" role="status">
            <CirclePause size={16} aria-hidden="true" /> Autonomy is paused by {paused.by}
            {paused.reason ? `: ${paused.reason}` : ""}. The agents only advise until it is resumed.
          </p>
        ) : null}
        <dl className="cto-control-week">
          {figures.map((f) => (
            <div key={f.id} className={f.tone || undefined}>
              <dt>{f.label}</dt>
              <dd>{f.value}</dd>
              <small>{f.note}</small>
            </div>
          ))}
        </dl>
        <div className="cto-control-grid">
          <div className="cto-limits-wrap">
            <table className="aur-table cto-limits-table">
              <caption className="wkf-sr">What each agent may do alone, what needs a person and what an agent never does</caption>
              <thead>
                <tr>
                  <th scope="col">Agent</th>
                  <th scope="col" className="is-ok">
                    Alone
                  </th>
                  <th scope="col" className="is-warn">
                    Needs a person
                  </th>
                  <th scope="col" className="is-bad">
                    Never
                  </th>
                </tr>
              </thead>
              <tbody>
                {agents.map((a) => (
                  <tr key={a.key}>
                    <th scope="row">
                      <span className="cto-agent-who">
                        <Face agent={a} size="sm" />
                        <span>
                          <b>{a.name}</b>
                          <small>{a.level}</small>
                        </span>
                        {a.waiting ? <span className="aur-badge is-warn">{a.waiting} waiting</span> : null}
                      </span>
                    </th>
                    <td>
                      <Limits list={a.alone} />
                    </td>
                    <td>
                      <Limits list={a.person} max={2} />
                    </td>
                    <td>
                      <Limits list={a.never} max={1} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="cto-control-side">
                      <div>
                        <h3>Guardrails in force</h3>
                        <ul className="cto-guardrails">
                          {guardrails.length ? (
                            guardrails.map((g) => (
                              <li key={g.name}>
                                <span className={`aur-badge ${g.effect === "Never an agent" ? "is-bad" : g.effect === "Data held back" ? "is-info" : "is-warn"}`}>{g.effect}</span>
                                <span>{g.name}</span>
                              </li>
                            ))
                          ) : (
                            <li className="aur-muted">No guardrail is switched on.</li>
                          )}
                        </ul>
                      </div>
                      <div>
                        <h3>The audit trail</h3>
                        <ol className="cto-audit">
                          {audit.latest.length ? (
                            audit.latest.map((e, i) => (
                              <li key={`${e.at}-${i}`} className={`is-${e.tone ?? "info"}`}>
                                <time dateTime={e.at}>{fmt.dayTime(e.at)}</time>
                                <span>{e.text}</span>
                              </li>
                            ))
                          ) : (
                            <li className="aur-muted">Nothing needed a person this week.</li>
                          )}
                        </ol>
                      </div>
                    </div>
        </div>
        <MissionSlot context={control.context} playbook={control.playbook} caption="The weekly control review" onOpenWorkflow={onOpenWorkflow} />
      </div>
    </section>
  );
}

// ---------- security, in brief ----------
function SecurityBrief({ security, onNavigate, onOpenWorkflow }) {
  return (
    <section className="aur-card tech-col-4 tech-at-mid-12 cto-security" aria-labelledby="cto-sec-h">
      <div className="aur-card-head cto-head">
        <ShieldAlert size={17} aria-hidden="true" />
        <h2 id="cto-sec-h">Security, in brief</h2>
        <span className="aur-card-sub">the last 24 hours</span>
      </div>
      <div className="aur-card-body cto-sec-body">
        {security ? (
          <>
            <AgentChip agent={security.agent} note="Cyber & OSS · with the SOC" />
            <dl className="cto-sec-figs">
              <div>
                <dt>Threats contained</dt>
                <dd>{security.dealtWith}</dd>
                <small>
                  {security.contained} contained · {security.closed} closed after triage
                </small>
              </div>
              <div>
                <dt>Time to contain</dt>
                <dd>{minutesText(security.mttcMin)}</dd>
                <small>on average</small>
              </div>
              <div className={security.ncsaDue ? "is-warn" : undefined}>
                <dt>NCSA reports</dt>
                <dd>{security.ncsaReported}</dd>
                <small>{security.ncsaDue ? `filed · ${security.ncsaDue} due` : "filed · none due"}</small>
              </div>
              <div className={security.waiting ? "is-warn" : undefined}>
                <dt>Open now</dt>
                <dd>{security.open}</dd>
                <small>{security.waiting} waiting for a decision</small>
              </div>
            </dl>
            {security.top.length ? (
              <ul className="cto-sec-top" aria-label="Dealt with lately">
                {security.top.map((a) => (
                  <li key={a.id}>
                    <Sev level={a.severity} label={a.severityLabel} />
                    <span>
                      <b>{a.title}</b>
                      <small>{a.outcome}</small>
                    </span>
                  </li>
                ))}
              </ul>
            ) : null}
            <button type="button" className="aur-btn is-ghost cto-sec-go" onClick={() => onNavigate?.("noc", "security")}>
              Open the NOC's Security tab <ArrowRight size={14} aria-hidden="true" />
            </button>
            <MissionSlot context={security.context} playbook={security.playbook} caption="Contain the open alerts" onOpenWorkflow={onOpenWorkflow} />
          </>
        ) : (
          <div className="aur-empty">The security figures are not available right now.</div>
        )}
      </div>
    </section>
  );
}

// ---------- availability and reliability, compact ----------
function Reliability({ availability, reliability }) {
  const [allRings, setAllRings] = useState(false);
  const overall = availability.overall;
  const totals = reliability.totals;
  const rings = allRings ? availability.rings : availability.rings.slice(0, 6);
  const mttrTrend = fmt.trend(totals.mttrTrendPct, { lowerIsBetter: true });
  const mtbfTrend = fmt.trend(totals.mtbfTrendPct, { lowerIsBetter: false });
  return (
    <>
      <section className="aur-card tech-col-4 tech-at-mid-12 cto-avail" aria-labelledby="cto-avail-h">
        <div className="aur-card-head cto-head">
          <Cable size={17} aria-hidden="true" />
          <h2 id="cto-avail-h">Availability · 12 weeks</h2>
          <span className="aur-card-sub">
            {fmt.pct3(overall.availabilityPct)} for {fmt.num(overall.services)} services · cable faults alone {fmt.pct3(overall.fibreAvailabilityPct)}
          </span>
        </div>
        <div className="aur-card-body">
          <ul className="cto-tiers" aria-label="By cable tier">
            {availability.tiers.map((t) => (
              <li key={t.name} title={`${plural(t.faults, "cable fault")} · MTTR ${fmt.hours(t.mttrH)} · ${plural(t.services, "service")} on ${plural(t.cables, "cable")}`}>
                <small>{t.label}</small>
                <b>{fmt.pct3(t.availabilityPct)}</b>
                <span className="tech-avail-track">
                  <span className={`tech-avail-bar ${availTone(t.availabilityPct)}`} style={{ width: `${availWidth(t.availabilityPct)}%` }} />
                </span>
              </li>
            ))}
          </ul>
          <h3 className="cto-sub-h">By ring, worst first</h3>
          <ul className="cto-rings">
            {rings.map((r) => (
              <li key={r.name} title={`${r.cables} cables · ${fmt.num(r.km)} km · ${fmt.num(r.services)} services · ${plural(r.faults, "fault")} · MTTR ${fmt.hours(r.mttrH)}`}>
                <span className="cto-ring-name">
                  <span>{r.name}</span>
                  {r.status && r.status !== "ok" ? <span className={`aur-badge ${STATE_TONE[r.status] ?? "is-muted"}`}>{STATE_LABEL[r.status] ?? r.status}</span> : null}
                </span>
                <span className="tech-avail-track">
                  <span className={`tech-avail-bar ${availTone(r.availabilityPct)}`} style={{ width: `${availWidth(r.availabilityPct)}%` }} />
                </span>
                <b>{r.services ? fmt.pct3(r.availabilityPct) : "–"}</b>
              </li>
            ))}
          </ul>
          {availability.rings.length > 6 ? (
            <button type="button" className="aur-btn is-ghost is-small tech-more" onClick={() => setAllRings(!allRings)} aria-expanded={allRings}>
              {allRings ? "Show the 6 worst rings" : `Show all ${availability.rings.length} rings`}
            </button>
          ) : null}
        </div>
      </section>
      <section className="aur-card tech-col-4 cto-at-mid-6 cto-trend" aria-labelledby="cto-trend-h">
        <div className="aur-card-head cto-head">
          <Timer size={17} aria-hidden="true" />
          <h2 id="cto-trend-h">MTTR and MTBF · 12 weeks</h2>
        </div>
        <div className="aur-card-body">
          <dl className="cto-trend-figs">
            <div>
              <dt>MTTR</dt>
              <dd>{fmt.hours(totals.mttrH)}</dd>
              <small className={`tech-trend ${mttrTrend.tone}`}>{mttrTrend.text}</small>
            </div>
            <div>
              <dt>MTBF per cable</dt>
              <dd>{fmt.days(totals.mtbfDays)}</dd>
              <small className={`tech-trend ${mtbfTrend.tone}`}>{mtbfTrend.text}</small>
            </div>
            <div>
              <dt>Inside the SLA</dt>
              <dd>{totals.withinSlaPct == null ? "–" : `${totals.withinSlaPct}%`}</dd>
              <small>R6 target 90%</small>
            </div>
          </dl>
          <TrendChart weeks={reliability.weeks} />
          <ul className="tech-legend">
            <li>
              <i className="is-mttr" aria-hidden="true" /> MTTR
            </li>
            <li>
              <i className="is-mtbf" aria-hidden="true" /> MTBF per cable
            </li>
            <li>
              <i className="is-bar" aria-hidden="true" /> Cable faults
            </li>
          </ul>
        </div>
      </section>
      <section className="aur-card tech-col-4 cto-at-mid-6 cto-causes" aria-labelledby="cto-causes-h">
        <div className="aur-card-head cto-head">
          <Construction size={17} aria-hidden="true" />
          <h2 id="cto-causes-h">What the faults were · 12 weeks</h2>
          <span className="aur-card-sub">{plural(totals.faults, "trouble ticket")}</span>
        </div>
        <div className="aur-card-body">
          <CauseColumns weeks={reliability.weeks} causes={reliability.causes} />
          <ul className="tech-legend is-causes">
            {reliability.causes.map((c) => (
              <li key={c.cause}>
                <i style={{ background: CAUSE_COLOR[c.cause] ?? "var(--ink-3)" }} aria-hidden="true" /> {c.label} <b>{c.count}</b>
              </li>
            ))}
          </ul>
        </div>
      </section>
    </>
  );
}

/**
 * Network today › Technology & resilience: the CTO's tab, technology and network operations run with the AI workforce.
 * The network risk index with who takes each driver down, the decisions waiting for the CTO with their business case,
 * the fixes made before a failure, the engineering work the agents carry, the field partners they manage, the controls
 * on the agents and security in brief; availability, MTTR and MTBF and the fault causes, compact, below.
 */
export default function TechnologyLens({ onNavigate, onOpenWorkflow }) {
  const { data, error, loading, reload } = useNocView("technology", { events: ["noc.security.updated", "network.updated", "qnbn.updated"] });
  // One batch of missions for every card on the tab (it loads again only when the set of pieces of work changes).
  const batch = useWorkforceBatch(contextsOf(data), { limit: 3 });
  const { byContext, missionsOf, error: missionsError, reload: reloadMissions } = batch;
  const start = useCallback(
    async (playbook, args) => {
      const out = await handOver(playbook, args);
      await reloadMissions();
      return out;
    },
    [reloadMissions],
  );
  const missions = useMemo(() => ({ missionsOf, has: (kind, id) => Object.hasOwn(byContext, contextKey(kind, id)), error: missionsError, reload: reloadMissions, start }), [byContext, missionsOf, missionsError, reloadMissions, start]);

  if (error && !data) return <div className="aur-empty" data-raw>The technology view could not be read: {error}</div>;
  if (!data)
    return (
      <div className="aur-empty aur-scan" data-raw>
        Reading the network, the AI workforce's missions and QNBN's records…
      </div>
    );

  const { risk, work, partners, decisions, fixes, control, security, actions, availability, reliability, resilience } = data;
  const overall = availability.overall;
  const active = risk.drivers.filter((d) => d.score > 0);
  const top = risk.drivers[0];

  return (
    <Missions.Provider value={missions}>
      <div className="aur-page tech-lens cto-lens" data-raw>
        <header className="aur-hero tech-hero">
          <div className="tech-hero-text">
            <div className="aur-eyebrow">
              <span className="aur-pulse" style={{ "--pulse": TONE_VAR[risk.tone] ?? "var(--accent)" }} /> Technology &amp; network operations · CTO · run with the AI workforce
            </div>
            <h1>
              Network risk index <span className="aur-gradient-text">{risk.score} · {risk.band}</span>
            </h1>
            <p>
              {plural(active.length, "risk driver")} with the AI workforce
              {work ? ` · ${hoursText(work.totals.week.hours)} of engineering work carried this week` : ""} · {plural(fixes.items.length, "failure")} being fixed before {fixes.items.length === 1 ? "it happens" : "they happen"}
              {decisions ? ` · ${plural(decisions.items.length, "decision")} waiting for you` : ""} · {fmt.pct3(overall.availabilityPct)} available over 12 weeks
            </p>
          </div>
          <div className="aur-actions">
            <button type="button" className="aur-btn" onClick={() => onNavigate?.("noc", "security")}>
              <ShieldAlert size={15} aria-hidden="true" /> Security{security?.open ? ` · ${security.open} open` : ""}
            </button>
            <button type="button" className="aur-btn is-ghost" onClick={() => onNavigate?.("planning", "resilience")}>
              <ShieldCheck size={15} aria-hidden="true" /> Resilience audit
            </button>
            <a className="aur-btn is-ghost" href={nocApi.href("technology/brief")} target="_blank" rel="noreferrer" aria-label="Open the CTO brief to print or save as PDF (new tab)">
              <Printer size={15} aria-hidden="true" /> CTO brief
            </a>
            <button type="button" className="aur-btn is-ghost" onClick={reload} disabled={loading} aria-label="Refresh the technology view">
              <RefreshCw size={15} aria-hidden="true" className={loading ? "tech-spin" : ""} />
            </button>
          </div>
        </header>

        {actions?.length ? (
          <section className="cto-quick" aria-label="Quick actions: hand the work to the AI workforce">
            {actions.map((a) => (
              <QuickAction key={a.id} a={a} onOpenWorkflow={onOpenWorkflow} />
            ))}
          </section>
        ) : null}

        <div className="aur-kpis tech-kpis">
          <div className={`aur-kpi ${risk.tone === "bad" ? "is-bad" : risk.tone === "warn" ? "is-warn" : ""}`}>
            <span className="aur-kpi-label">Network risk index</span>
            <span className="aur-kpi-value">{risk.score}</span>
            <span className="aur-kpi-note">
              {risk.band} · biggest: {top?.label ?? "–"}
            </span>
          </div>
          <div className="aur-kpi">
            <span className="aur-kpi-label">Engineers' time given back</span>
            <span className="aur-kpi-value">{work ? hoursText(work.totals.week.hours) : "–"}</span>
            <span className="aur-kpi-note">{work ? `this week · ${hoursText(work.totals.month.hours)} this month` : "not available"}</span>
          </div>
          <div className={`aur-kpi ${fixes.totals.predicted ? "is-warn" : "is-ok"}`}>
            <span className="aur-kpi-label">Fixes before failure</span>
            <span className="aur-kpi-value">{fixes.totals.predicted}</span>
            <span className="aur-kpi-note">
              {fixes.totals.inHand} in hand · {fmt.qar(fixes.totals.avoidedQar)} avoided
            </span>
          </div>
          <div className={`aur-kpi ${decisions?.items.length ? "is-warn" : ""}`}>
            <span className="aur-kpi-label">Decisions for you</span>
            <span className="aur-kpi-value">{decisions ? decisions.items.length : "–"}</span>
            <span className="aur-kpi-note">{decisions ? `${fmt.qar(decisions.totals.capexQar)} of capex prepared by ${decisions.preparedBy?.name ?? "Amira"}` : "not available"}</span>
          </div>
          <div className={`aur-kpi ${partners?.totals.onTimePct >= 90 ? "is-ok" : partners ? "is-warn" : ""}`}>
            <span className="aur-kpi-label">Field partners on time</span>
            <span className="aur-kpi-value">{partners ? percent(partners.totals.onTimePct, 1) : "–"}</span>
            <span className="aur-kpi-note">{partners ? `${plural(partners.totals.open, "work order")} open · ${partners.totals.a2aWeek} over A2A this week` : "not available"}</span>
          </div>
          <div className="aur-kpi">
            <span className="aur-kpi-label">Threats contained · 24 h</span>
            <span className="aur-kpi-value">{security ? security.dealtWith : "–"}</span>
            <span className="aur-kpi-note">{security ? `by Sam and the SOC in ${minutesText(security.mttcMin)} on average` : "not available"}</span>
          </div>
        </div>

        <div className="tech-grid">
          <RiskSection risk={risk} onOpenWorkflow={onOpenWorkflow} />
          {decisions ? <Decisions decisions={decisions} onOpenWorkflow={onOpenWorkflow} /> : <Missing title="Decisions for the CTO" icon={Gavel} what="The decisions are not available right now." />}
          <Fixes fixes={fixes} onOpenWorkflow={onOpenWorkflow} />
          {work ? <Work work={work} onOpenWorkflow={onOpenWorkflow} /> : <Missing title="Engineering work the AI workforce carries" icon={ListChecks} what="The engineering work is not available right now." />}
          {partners ? <Partners partners={partners} onOpenWorkflow={onOpenWorkflow} /> : <Missing title="Field partners, managed by the AI workforce" icon={Handshake} what="The field partners are not available right now." />}
          {control ? <Control control={control} onOpenWorkflow={onOpenWorkflow} /> : <Missing title="Control of the AI workforce" icon={ShieldCheck} what="The controls on the agents are not available right now." span="tech-col-8 tech-at-mid-12" />}
          <SecurityBrief security={security} onNavigate={onNavigate} onOpenWorkflow={onOpenWorkflow} />
          <Reliability availability={availability} reliability={reliability} />
        </div>
        <p className="tech-foot aur-muted">
          Twelve weeks to {fmt.dayTime(data.at)} · availability counts the outages on the services riding each ring's cables · single points of failure: {resilience.source}
        </p>
      </div>
    </Missions.Provider>
  );
}
