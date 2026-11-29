import { Activity, BellRing, Check, Coins, Construction, Globe, Handshake, Landmark, ListChecks, Mail, MessageSquare, RadioTower, Route, Scissors, Send, Timer, Truck, Users } from "lucide-react";
import { num, qar } from "../../qnbn/qnbnKit.jsx";
import { clock, day, dur, GROUP_TONE, STATE_LABEL, STATE_TONE, TONE_BADGE, timer, toMs, Who } from "./warroomKit.jsx";

/** The war room's panels: the runbook's stages, the impact, the splicing, the crews, the credits, the comms, Ashghal. */
const MIN = 60_000;
const pctText = (share) => `${Math.round((share ?? 0) * 100)}%`;
const badge = (tone) => `aur-badge ${TONE_BADGE[tone] ?? ""}`;

// ---------- the runbook ----------
function DueNote({ s, rep }) {
  const due = toMs(s.dueAt);
  if (due == null) return null;
  const what = s.key === "rfo" ? "Report due" : s.key === "onsite" ? "On site within 2 h" : s.key === "acknowledged" ? "Response target" : s.key === "restored" ? "Service target" : "Due";
  if (s.dueMet === true) return <span className="aur-badge is-ok" title={s.note ?? undefined}>{what} met</span>;
  if (s.dueMet === false) return <span className="aur-badge is-bad" title={s.note ?? undefined}>{what} missed</span>;
  if (s.state === "done") return null;
  const left = due - rep;
  return (
    <span className={`aur-badge ${left < 15 * MIN ? "is-warn" : "is-muted"}`} title={s.note ?? undefined}>
      {what} {s.key === "rfo" ? day(due) : left >= 0 ? `in ${dur(left / MIN)}` : `${dur(-left / MIN)} late`}
    </span>
  );
}

function StageRow({ s, i, rep }) {
  const done = s.state === "done";
  const current = s.state === "current";
  const started = toMs(s.startedAt);
  const took = done ? s.durationMin : current && started != null ? Math.max(0, (rep - started) / MIN) : null;
  const target = s.targetMin;
  const late = target != null && target > 0 && took != null && took > target;
  const ratio = target ? Math.min(1, (took ?? 0) / target) : 0;
  const time = done ? clock(s.at) : current ? (started != null ? `since ${clock(started)}` : "") : s.projectedAt ? `≈ ${clock(s.projectedAt)}` : "";
  return (
    <li className={`wr-stage is-${s.state}${late ? " is-late" : ""}`} aria-current={current ? "step" : undefined}>
      <span className="wr-stage-dot" aria-hidden="true">
        {done ? <Check size={12} strokeWidth={3} /> : current ? <i className="wr-stage-live" /> : i + 1}
      </span>
      <div className="wr-stage-body">
        <div className="wr-stage-top">
          <strong>{s.label}</strong>
          <span className="wr-stage-time aur-mono">{time}</span>
        </div>
        <div className="wr-stage-who">
          <Who who={s.owner} size={20} showName sub={s.partner ?? s.owner?.title} />
          {s.auto && s.owner?.kind === "agent" && <span className="aur-badge is-ai">AI</span>}
        </div>
        {(done || current) && target > 0 && (
          <div className="wr-stage-meter" role="img" aria-label={`${dur(took)} of a ${dur(target)} target`}>
            <span className={late ? "is-late" : done ? "is-done" : ""} style={{ width: `${Math.round(ratio * 100)}%` }} />
          </div>
        )}
        <div className="wr-stage-meta">
          {took != null && (done || (current && s.key !== "rfo")) && (
            <span>
              {done ? "took" : "running"} {dur(took)}
              {target > 0 ? ` · target ${dur(target)}` : ""}
            </span>
          )}
          {!done && !current && target > 0 && <span>target {dur(target)}</span>}
          {late && <span className="wr-late">{dur(took - target)} over</span>}
          {s.serviceAt && done && <span className="aur-badge is-ok">Service back {clock(s.serviceAt)}</span>}
          <DueNote s={s} rep={rep} />
          {done && s.by && s.owner && s.by !== s.owner.name && <span className="aur-muted">by {s.by}</span>}
        </div>
        {current && s.note && <small className="wr-stage-note">{s.note}</small>}
      </div>
    </li>
  );
}

/** QNBN's runbook for the fault, stage by stage, with who owns each one and its timer against the target. */
export function StageTimeline({ view, rep, onAdvance = null, busy = false }) {
  const next = view.stages.find((s) => s.state === "current");
  const active = view.status === "active";
  return (
    <section className="aur-card wr-card wr-stages" aria-labelledby="wr-stages-h">
      <header className="aur-card-head">
        <ListChecks size={16} aria-hidden="true" />
        <h3 id="wr-stages-h">Restoration runbook</h3>
        <span className="aur-card-sub">{active && view.stage ? `stage ${view.stage.index} of ${view.stage.total}` : view.status === "restored" ? "restored · the report is next" : "closed"}</span>
        {active && next && next.key !== "rfo" && onAdvance && (
          <span className="aur-actions">
            <button type="button" className="aur-btn is-ghost is-small" onClick={onAdvance} disabled={busy} aria-label={`Record “${next.label}” as done now`}>
              <Check size={14} aria-hidden="true" /> {next.label}: done
            </button>
          </span>
        )}
      </header>
      <ol className="wr-stage-list">
        {view.stages.map((s, i) => (
          <StageRow key={s.key} s={s} i={i} rep={rep} />
        ))}
      </ol>
    </section>
  );
}

// ---------- the impact ----------
function Circuit({ c }) {
  const tone = STATE_TONE[c.state] ?? "muted";
  return (
    <li className={`wr-circuit is-${tone}`}>
      <span className={badge(tone)}>{STATE_LABEL[c.state] ?? c.state}</span>
      <span className="wr-circuit-main">
        <span className="wr-circuit-id aur-mono">{c.id}</span>
        <span className="wr-circuit-client">{c.short}</span>
        <small>
          {c.type}
          {c.bandwidth ? ` · ${c.bandwidth}` : ""} · {c.sla} SLA
        </small>
      </span>
      <span className="wr-circuit-backup" title={c.backup ?? undefined}>
        {c.backup}
      </span>
    </li>
  );
}

/** Who is affected, in the order the crew restores them: life-safety and government, mobile backhaul, enterprise. */
export function ImpactPanel({ view }) {
  const { impact } = view;
  const t = impact.totals;
  const cells = impact.cells;
  return (
    <section className="aur-card wr-card wr-impact" aria-labelledby="wr-impact-h">
      <header className="aur-card-head">
        <Users size={16} aria-hidden="true" />
        <h3 id="wr-impact-h">Impact by restoration priority</h3>
        <span className="aur-card-sub">
          {t.circuits} circuits · {t.clients} clients
        </span>
      </header>
      <div className="aur-card-body">
        {impact.groups.length === 0 && <p className="aur-muted">No client circuit rides on {view.segment?.id ?? view.target}.</p>}
        <div className="wr-groups">
          {impact.groups.map((g, i) => (
            <div key={g.key} className={`wr-group is-${GROUP_TONE[g.key] ?? "muted"}`}>
              <div className="wr-group-head">
                <span className="wr-group-rank" aria-label={`Priority ${i + 1}`}>
                  {i + 1}
                </span>
                <span className="wr-group-title">
                  <strong>{g.label}</strong>
                  {g.detail && <small>{g.detail}</small>}
                </span>
                <span className="wr-group-counts">
                  {g.down > 0 && <span className="aur-badge is-bad">{g.down} down</span>}
                  {g.rerouted > 0 && <span className="aur-badge is-warn">{g.rerouted} rerouted</span>}
                </span>
              </div>
              <ul className="wr-circuits">
                {g.circuits.map((c) => (
                  <Circuit key={c.id} c={c} />
                ))}
              </ul>
            </div>
          ))}
        </div>
        {(cells.offAir > 0 || cells.rerouted > 0 || cells.battery > 0 || impact.homes > 0 || view.peak?.homes > 0) && (
          <div className="wr-cells">
            <RadioTower size={15} aria-hidden="true" />
            <span>
              <strong>{num(cells.offAir)}</strong> 5G sites off air
              {cells.byOperator?.filter((o) => o.offAir).map((o) => ` (${o.operator} ${o.offAir})`)}
            </span>
            {cells.rerouted > 0 && (
              <span>
                <strong>{num(cells.rerouted)}</strong> on their diverse route
              </span>
            )}
            {cells.battery > 0 && (
              <span>
                <strong>{num(cells.battery)}</strong> on batteries
              </span>
            )}
            {(impact.homes > 0 || view.peak?.homes > 0) && (
              <span>
                <strong>{num(impact.homes || view.peak.homes)}</strong> homes {impact.homes ? "cut off" : "were cut off"}
              </span>
            )}
          </div>
        )}
      </div>
    </section>
  );
}

// ---------- splicing ----------
/** The splicing, fibre by fibre: each priority group's share of the cable, done or when it will be. */
export function SplicePanel({ view, rep }) {
  const sp = view.splicing;
  if (!sp) return null;
  const started = toMs(sp.startedAt);
  const live = sp.doneAt || view.status !== "active" ? sp.total : started != null ? Math.max(0, Math.min(sp.total, Math.floor(((rep - started) / MIN - sp.setupMin) * sp.rate))) : 0;
  const share = sp.total ? live / sp.total : 0;
  const stage = view.stages.find((s) => s.key === sp.key);
  return (
    <section className="aur-card wr-card wr-splice" aria-labelledby="wr-splice-h">
      <header className="aur-card-head">
        <Scissors size={16} aria-hidden="true" />
        <h3 id="wr-splice-h">{sp.label}</h3>
        <span className="aur-card-sub">
          {sp.teams} team{sp.teams > 1 ? "s" : ""} · {sp.rate} fibres/min · {num(sp.splices)} splices
        </span>
      </header>
      <div className="aur-card-body">
        <div className="wr-splice-count">
          <strong className="aur-mono">{num(live)}</strong>
          <span>of {num(sp.total)} fibres spliced</span>
          <span className="wr-splice-when">{sp.doneAt ? `done ${clock(sp.doneAt)}` : started != null ? `all ≈ ${clock(sp.projectedDoneAt)}` : `starts ≈ ${clock(stage?.startedAt)} when the trench is open`}</span>
        </div>
        <div className="wr-splice-bar" role="progressbar" aria-valuemin={0} aria-valuemax={sp.total} aria-valuenow={live} aria-label={`${live} of ${sp.total} fibres spliced`}>
          {sp.groups.map((g) => {
            const size = g.to - g.from;
            const done = Math.max(0, Math.min(size, live - g.from));
            return (
              <span key={g.key} className={`wr-splice-seg is-${g.key}`} style={{ flexGrow: Math.max(size, sp.total * 0.012) }} title={`${g.label}: ${done} of ${size} fibres`}>
                <i style={{ width: `${size ? Math.round((done / size) * 100) : 0}%` }} />
              </span>
            );
          })}
        </div>
        <ol className="wr-splice-groups">
          {sp.groups
            .filter((g) => g.circuits.length || g.key !== "spare")
            .map((g) => {
              const complete = live >= g.to;
              return (
                <li key={g.key} className={`is-${g.key}${complete ? " is-done" : ""}`}>
                  <i aria-hidden="true" />
                  <span className="wr-splice-label">
                    <strong>{g.label}</strong>
                    <small>
                      fibres {g.from + 1}–{g.to}
                      {g.circuits.length ? ` · ${g.circuits.map((c) => c.id).join(", ")}` : ""}
                    </small>
                  </span>
                  <span className="wr-splice-time aur-mono">{complete ? <Check size={13} aria-label="done" /> : null} {complete ? clock(g.doneAt ?? g.projectedAt) : `≈ ${clock(g.projectedAt)}`}</span>
                </li>
              );
            })}
        </ol>
        {sp.loss && (
          <p className="wr-note">
            Average splice loss {sp.loss.avg} dB, worst {sp.loss.max} dB: every fibre within its link budget.
          </p>
        )}
        {sp.lit != null && sp.lit < sp.total && !sp.loss && <p className="wr-note">{num(sp.lit)} lit fibres first (the circuits), then the {num(sp.total - sp.lit)} spare ones.</p>}
      </div>
    </section>
  );
}

// ---------- crews ----------
const CREW_TONE = (status) => (/^On site/.test(status) ? "ok" : /^En route/.test(status) ? "info" : /^(Released|Used)/.test(status) ? "muted" : "warn");

/** Who is on the way: the duty field engineer, the splicing crew and the spares, with their ETAs. */
export function CrewsPanel({ view, rep }) {
  const f = view.facts ?? {};
  const dispatched = toMs(view.stages.find((s) => s.key === "dispatched")?.at);
  return (
    <section className="aur-card wr-card wr-crews" aria-labelledby="wr-crews-h">
      <header className="aur-card-head">
        <Truck size={16} aria-hidden="true" />
        <h3 id="wr-crews-h">Crews and ETA</h3>
        {f.refs?.workOrder && <span className="aur-card-sub">work order {f.refs.workOrder}</span>}
      </header>
      <div className="aur-card-body">
        <ul className="wr-crew-list">
          {(view.crews ?? []).map((c) => {
            const arrive = dispatched != null && c.eta != null && /^En route/.test(c.status) ? dispatched + c.eta * MIN : null;
            return (
              <li key={c.name}>
                <Who who={{ kind: c.person ? "person" : "partner", name: c.name }} size={30} />
                <span className="wr-crew-text">
                  <strong>{c.name}</strong>
                  <small>
                    {c.role}
                    {c.from ? ` · from ${c.from}` : ""}
                    {c.workOrder ? ` · ${c.workOrder}` : ""}
                  </small>
                  {c.detail && <small className="aur-muted">{c.detail}</small>}
                </span>
                <span className="wr-crew-state">
                  <span className={badge(CREW_TONE(c.status))}>{c.status}</span>
                  {arrive != null && <small className="aur-mono">{arrive > rep ? `in ${dur((arrive - rep) / MIN)}` : "arriving"}</small>}
                  {arrive == null && c.eta != null && !/^(Released|Used|On site)/.test(c.status) && <small>ETA {c.eta} min</small>}
                </span>
              </li>
            );
          })}
        </ul>
        {f.reroute && (
          <p className="wr-note">
            <Route size={13} aria-hidden="true" /> Protected circuits ride the diverse route: {f.reroute.km} km via {f.reroute.segments.join(" → ")}.
          </p>
        )}
        {f.refs?.purchaseOrder && f.spendQar > 0 && (
          <p className="wr-note">
            Spares on purchase order {f.refs.purchaseOrder} ({qar(f.spendQar)}) from the {f.store?.name ?? "CO store"}.
          </p>
        )}
      </div>
    </section>
  );
}

// ---------- service credits ----------
function liveCredit(c, rep) {
  const end = toMs(c.restoredAt) ?? rep;
  const step = [...(c.steps ?? [])].reverse().find((s) => toMs(s.at) <= end);
  return { share: step?.share ?? 0, amount: step?.amount ?? 0 };
}
/** The credits due if every circuit still down were restored at `rep` (the steps tick on the incident's clock). */
export const creditsAt = (view, rep) => (view.credits?.circuits ?? []).reduce((s, c) => s + liveCredit(c, rep).amount, 0);

function CreditRow({ c, rep, opened }) {
  const now = liveCredit(c, rep);
  const first = toMs(c.steps?.[0]?.at);
  const last = toMs(c.steps?.at(-1)?.at);
  const start = toMs(opened);
  const end = toMs(c.restoredAt) ?? rep;
  const span = last != null && start != null ? last + (last - first) * 0.15 - start : null;
  const at = (t) => (span ? `${Math.max(0, Math.min(100, ((t - start) / span) * 100))}%` : "0%");
  const left = first != null ? first - rep : null;
  return (
    <li className={`wr-credit-row${now.amount ? " is-bad" : ""}`}>
      <div className="wr-credit-row-head">
        <span className="aur-mono">{c.id}</span>
        <span>{c.short}</span>
        <small>
          {c.profile} · {c.targetH} h{c.working ? " working" : ""} target · {qar(c.monthlyQar)}/month
        </small>
        <strong className="aur-mono">{now.amount ? `${qar(now.amount)} · ${pctText(now.share)}` : "QAR 0"}</strong>
      </div>
      <div className="wr-credit-track" aria-hidden="true">
        <span className={`wr-credit-fill${c.restoredAt ? " is-done" : ""}`} style={{ width: at(end) }} />
        {(c.steps ?? []).map((s) => (
          <i key={s.at} className="wr-credit-step" style={{ left: at(toMs(s.at)) }} title={`${pctText(s.share)} at ${clock(s.at)}`} />
        ))}
      </div>
      <small className="wr-credit-when">
        {c.restoredAt ? `Back in service ${clock(c.restoredAt)}${now.amount ? "" : ", inside its target"}` : left > 0 ? `Repair target ${clock(first)} · in ${dur(left / MIN)}` : `Past its target since ${clock(first)}`}
      </small>
    </li>
  );
}

/** The credits QNBN owes under the SLA annex for every circuit down: if restored now, at the ETA, and the next step. */
export function CreditPanel({ view, rep }) {
  const cr = view.credits;
  const rows = cr.circuits ?? [];
  const now = creditsAt(view, rep);
  const next = rows
    .filter((c) => !c.restoredAt)
    .flatMap((c) => (c.steps ?? []).map((s, i, all) => ({ ...s, id: c.id, client: c.short, extra: s.amount - (all[i - 1]?.amount ?? 0) })))
    .filter((s) => toMs(s.at) > rep)
    .sort((a, b) => toMs(a.at) - toMs(b.at))[0];
  const active = view.status === "active";
  return (
    <section className="aur-card wr-card wr-credits" aria-labelledby="wr-credits-h">
      <header className="aur-card-head">
        <Coins size={16} aria-hidden="true" />
        <h3 id="wr-credits-h">Service credits at stake</h3>
        <span className="aur-card-sub">SLA annex · {rows.length} circuit{rows.length === 1 ? "" : "s"} down</span>
      </header>
      <div className="aur-card-body">
        <div className="wr-credit-top">
          <div className={`wr-credit-big ${now ? "is-bad" : "is-ok"}`}>
            <span>{active ? "If restored now" : "Credits due"}</span>
            <strong className="aur-mono" aria-live="polite">
              {qar(now)}
            </strong>
          </div>
          {active && (
            <div>
              <span>At the ETA</span>
              <strong className="aur-mono">{qar(cr.atEta)}</strong>
            </div>
          )}
          <div>
            <span>At most (20%)</span>
            <strong className="aur-mono">{qar(cr.cap)}</strong>
          </div>
        </div>
        {active && next && (
          <p className="wr-credit-next">
            <Timer size={14} aria-hidden="true" />
            <span>
              Next step in <strong className="aur-mono">{timer(toMs(next.at) - rep)}</strong>: {next.id} ({next.client}) reaches {pctText(next.share)} at {clock(next.at)}, +{qar(next.extra)}
            </span>
          </p>
        )}
        {rows.length === 0 && <p className="aur-muted">No circuit is down: every service is on its diverse route, so no service credit applies.</p>}
        <ul className="wr-credit-list">
          {rows.map((c) => (
            <CreditRow key={c.id} c={c} rep={rep} opened={view.openedAt} />
          ))}
        </ul>
        <p className="wr-rule">{cr.rule}</p>
      </div>
    </section>
  );
}

// ---------- client updates and the CRA ----------
const STATUS_TEXT = { sent: "sent", queued: "queued", preview: "in preview", sending: "sending", "not sent": "not sent", failed: "failed", posted: "posted" };
function Deliveries({ clients }) {
  const counts = {};
  for (const c of clients) counts[c.status] = (counts[c.status] ?? 0) + 1;
  return (
    <span className="wr-deliveries">
      {Object.entries(counts).map(([status, n]) => (
        <span key={status} className={`aur-badge ${status === "failed" || status === "not sent" ? "is-warn" : status === "sent" || status === "posted" ? "is-ok" : "is-muted"}`}>
          {n} {STATUS_TEXT[status] ?? status}
        </span>
      ))}
    </span>
  );
}

/** Every affected client hears the same facts at the same time: the next update's countdown, the log, and the CRA. */
export function CommsPanel({ view, rep, onSend = null, onCra = null, busy = null }) {
  const c = view.comms;
  const active = view.status === "active";
  const next = toMs(c.nextUpdateAt);
  const left = next != null ? next - rep : null;
  const updates = [...c.updates].reverse();
  return (
    <section className="aur-card wr-card wr-comms" aria-labelledby="wr-comms-h">
      <header className="aur-card-head">
        <MessageSquare size={16} aria-hidden="true" />
        <h3 id="wr-comms-h">Client updates</h3>
        <span className="aur-card-sub">{c.needed ? `${view.severity}: every ${c.everyMin} min, by Rania` : "no client notice needed"}</span>
      </header>
      <div className="aur-card-body">
        <div className={`wr-next${left != null && left < 0 ? " is-late" : ""}`}>
          <BellRing size={16} aria-hidden="true" />
          <span>
            {active && next != null ? (
              left >= 0 ? (
                <>
                  Next update in <strong className="aur-mono">{timer(left)}</strong> <small>({clock(next)})</small>
                </>
              ) : (
                <>
                  Update overdue by <strong className="aur-mono">{dur(-left / MIN)}</strong>
                </>
              )
            ) : active ? (
              "No update scheduled"
            ) : (
              "Restored: the report follows"
            )}
          </span>
          {onSend && view.status !== "closed" && (
            <button type="button" className="aur-btn is-small" onClick={onSend} disabled={Boolean(busy)} aria-label="Send every affected client the same update now">
              <Send size={13} aria-hidden="true" /> Send now
            </button>
          )}
        </div>
        {updates.length === 0 && <p className="aur-muted">No update yet. {c.needed ? "The first notice goes out with the acknowledgement." : ""}</p>}
        <ol className="wr-updates">
          {updates.slice(0, 8).map((u) => (
            <li key={u.n} className={u.final ? "is-final" : ""}>
              <span className="wr-chan" aria-label={u.channel === "email" ? "Email" : "Trouble ticket portal"}>
                {u.channel === "email" ? <Mail size={14} aria-hidden="true" /> : <Globe size={14} aria-hidden="true" />}
              </span>
              <div>
                <div className="wr-update-head">
                  <strong>{u.final ? "Restoration notice" : u.n === 1 ? "First notice" : `Update ${u.n}`}</strong>
                  <span className="aur-mono">{clock(u.at)}</span>
                  <small>{u.channel === "email" ? `emailed to ${u.clients.length} clients` : `on ${u.clients.length} trouble tickets`}</small>
                </div>
                <p>{u.summary}</p>
                {u.channel === "email" && <Deliveries clients={u.clients} />}
              </div>
            </li>
          ))}
        </ol>
        <div className="wr-cra">
          <Landmark size={15} aria-hidden="true" />
          <div>
            {c.cra.length ? (
              c.cra.map((n) => (
                <p key={n.n}>
                  <strong>{n.n === 1 ? "CRA notified" : `CRA update ${n.n}`}</strong> {clock(n.at)} · <span className="aur-mono">{n.reference}</span> · {n.to} <span className={badge(n.status === "failed" || n.status === "not sent" ? "warn" : "muted")}>{STATUS_TEXT[n.status] ?? n.status}</span>
                </p>
              ))
            ) : (
              <p>{view.national ? "Government (UGN) circuits or 3+ clients affected: Amira notifies the CRA once the break is located." : "No CRA notice needed: no government circuit and fewer than 3 clients."}</p>
            )}
          </div>
          {onCra && view.status !== "closed" && (
            <button type="button" className="aur-btn is-ghost is-small" onClick={onCra} disabled={Boolean(busy)}>
              <Landmark size={13} aria-hidden="true" /> {c.cra.length ? "Update the CRA" : "Notify the CRA"}
            </button>
          )}
        </div>
      </div>
    </section>
  );
}

// ---------- Ashghal over A2A ----------
const A2A_STATE = { completed: "delivered over A2A", sent: "sending over A2A…", recorded: "kept on the incident record", failed: "not delivered" };

/** The emergency excavation permit (or the stop-work notice) Basel gets from Ashghal's permits agent over A2A. */
export function PermitPanel({ view }) {
  const f = view.facts ?? {};
  const msgs = view.a2a ?? [];
  if (!["cut", "dig"].includes(view.kind) && !msgs.length) return null;
  return (
    <section className="aur-card wr-card wr-permit" aria-labelledby="wr-permit-h">
      <header className="aur-card-head">
        <Handshake size={16} aria-hidden="true" />
        <h3 id="wr-permit-h">{view.kind === "dig" ? "Ashghal: stop-work notice" : "Ashghal: emergency dig permit"}</h3>
        <span className="aur-badge is-ai">A2A</span>
      </header>
      <div className="aur-card-body">
        <div className={`wr-permit-file${f.permit ? "" : " is-none"}`}>
          <Construction size={16} aria-hidden="true" />
          {f.permit ? (
            <span>
              <span>
                <strong>
                  Dig permit <span className="aur-mono">{f.permit.id}</span>
                </strong>{" "}
                · {f.permit.holder}
              </span>
              <small>
                {f.permit.distanceM} m from the break · valid {day(f.permit.startsAt)} to {day(f.permit.endsAt)} · contractor on site: {f.contractor}
              </small>
            </span>
          ) : (
            <span>
              <span>
                <strong>No dig permit on file</strong> within 1.2 km of the break
              </span>
              <small>{f.unauthorised ? `Excavation without a permit by ${f.contractor}: Ashghal and the police are told.` : "Basel checks with Ashghal who was digging."}</small>
            </span>
          )}
        </div>
        {msgs.length === 0 && <p className="aur-muted">Basel asks Ashghal's permits agent over A2A as soon as the crew is dispatched.</p>}
        <ol className="wr-a2a">
          {msgs.map((m) => (
            <li key={m.n} className={`wr-msg is-${m.direction}`}>
              <div className="wr-msg-head">
                <strong>{m.from}</strong>
                <span aria-hidden="true">→</span>
                <span>{m.to}</span>
                <span className="aur-mono">{clock(m.at)}</span>
                {m.reference && <span className="aur-badge is-ok">{m.reference}</span>}
              </div>
              <p>{m.text}</p>
              {m.reply && <p className="wr-msg-reply">{m.reply}</p>}
              <small>
                {m.purpose} · {A2A_STATE[m.state] ?? m.state}
                {m.error ? `: ${m.error}` : ""}
              </small>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}

// ---------- the story so far ----------
const CHANNEL = { email: "Email", portal: "TT portal", cra: "CRA", a2a: "A2A" };

/** Everything that happened, newest first, with who did it (agent, person, partner or system). */
export function EventsPanel({ view }) {
  const events = [...view.events].reverse();
  return (
    <section className="aur-card wr-card wr-events" aria-labelledby="wr-events-h">
      <header className="aur-card-head">
        <Activity size={16} aria-hidden="true" />
        <h3 id="wr-events-h">What happened</h3>
        <span className="aur-card-sub">{view.events.length} events · Doha time</span>
      </header>
      <ol className="wr-feed" aria-live="polite">
        {events.map((e) => (
          <li key={e.n} className={`wr-event is-${e.tone ?? "info"}`}>
            <Who who={{ kind: e.kind, key: e.key, name: e.who ?? "QNBN NOC", title: e.title, portrait: e.portrait }} size={26} />
            <div>
              <div className="wr-event-head">
                <strong>{e.who ?? "QNBN NOC"}</strong>
                <span className="aur-mono">{clock(e.at)}</span>
                {e.channel && <span className="aur-badge">{CHANNEL[e.channel] ?? e.channel}</span>}
                {e.tone === "ai" && <span className="aur-badge is-ai">AI</span>}
              </div>
              <p>{e.text}</p>
            </div>
          </li>
        ))}
      </ol>
    </section>
  );
}

// ---------- the evidence ----------
/** The alarm storm the correlation folded into this incident (when the alarm console is installed). */
export function AlarmEvidence({ alarms }) {
  if (!alarms) return null;
  return (
    <div className="wr-alarm-evidence">
      <span className="wr-alarm-count">
        <strong className="aur-mono">{num(alarms.alarms)}</strong> alarms → <strong>1</strong> incident
      </span>
      {alarms.noiseRemovedPct != null && <span className="aur-badge is-ok">{alarms.noiseRemovedPct}% noise removed</span>}
      {alarms.confidence != null && <span className="aur-badge is-ai">confidence {Math.round(alarms.confidence * 100)}%</span>}
      {alarms.sources?.slice(0, 6).map((s) => (
        <span key={s.label} className="aur-badge">
          {s.label} {s.count}
        </span>
      ))}
      {alarms.reasoning && <p>{alarms.reasoning}</p>}
    </div>
  );
}

/** Where the OTDR put the break (when the fibre-monitoring module's own panels are not given). */
export function LocatePanel({ view }) {
  const l = view.locate;
  const f = view.facts ?? {};
  return (
    <section className="aur-card wr-card wr-locate" aria-labelledby="wr-locate-h">
      <header className="aur-card-head">
        <Activity size={16} aria-hidden="true" />
        <h3 id="wr-locate-h">Where the break is</h3>
        <span className="aur-card-sub">RFTS and OTDR</span>
      </header>
      <div className="aur-card-body">
        <dl className="wr-facts">
          <dt>Cable</dt>
          <dd>
            {view.segment?.id} · {view.segment?.fibres} fibres · {view.segment?.fromName} → {view.segment?.toName}
          </dd>
          <dt>Break</dt>
          <dd>
            {l?.routeKm ?? view.km} km from {view.segment?.fromName} (±{l?.accuracyM ?? f.accuracyM} m)
            {l?.opticalKm ? ` · ${l.opticalKm} km of fibre` : ""}
            {l?.reflectanceDb != null ? ` · reflection ${l.reflectanceDb} dB` : ""}
          </dd>
          {(l?.nearest ?? f.manhole) && (
            <>
              <dt>Nearest manhole</dt>
              <dd>
                {(l?.nearest ?? f.manhole).manhole} · closure {(l?.nearest ?? f.manhole).closureId ?? f.manhole?.closure} · {(l?.nearest ?? f.manhole).distanceM} m
              </dd>
            </>
          )}
          {l?.mapping && (
            <>
              <dt>Route mapping</dt>
              <dd>{l.mapping}</dd>
            </>
          )}
          {l?.likelyCause && (
            <>
              <dt>Likely cause</dt>
              <dd>{l.likelyCause}</dd>
            </>
          )}
        </dl>
      </div>
    </section>
  );
}
