// The AI workforce's day, rolled up: how many missions run and were completed, what waits for a person, the value
// delivered, each agent's face and what it is doing now, who they worked with, the service lines served and the work
// worth telling, in plain sentences. Live.
import { useCallback, useEffect, useState } from "react";
import { ArrowUpRight, CalendarClock, CircleCheck, Clock, Coins, Hourglass, Sparkles, Workflow } from "lucide-react";
import { today as loadToday } from "./workforceApi.js";
import { CastStrip } from "./CastStrip.jsx";
import { clock, dayText, Face, money, resolveAgent, roleOf, useWorkforceLive, valueParts } from "./workforceKit.jsx";
import "./workforce.css";

const plural = (n, word, many = `${word}s`) => `${Number(n ?? 0).toLocaleString("en-US")} ${n === 1 ? word : many}`;
const AREA = { noc: "NOC", planning: "network planning", ceo: "the CEO's office", cto: "technology", services: "QNBN's services" };

function Kpi({ icon, label, value, note, tone }) {
  return (
    <div className={`wkf-kpi is-${tone}`}>
      <span className="wkf-kpi-label">
        {icon} {label}
      </span>
      <b className="wkf-kpi-value">{value}</b>
      {note ? <small>{note}</small> : null}
    </div>
  );
}

/**
 * <WorkforceToday service agent area compact onOpenWorkflow onNavigate />: the AI workforce today, for everything or
 * one service line (`service`), one agent (`agent`) or one area's work (`area`: noc, planning, ceo, cto, services).
 */
export function WorkforceToday({ service = null, agent = null, area = null, compact = false, onOpenWorkflow = null, onNavigate = null, title = null }) {
  const [state, setState] = useState({ data: null, error: null });
  const load = useCallback(async () => {
    try {
      const data = await loadToday({ service, agent, area });
      setState({ data, error: null });
    } catch (error) {
      setState((s) => ({ ...s, error: error.message }));
    }
  }, [service, agent, area]);
  useEffect(() => {
    load();
    const t = setInterval(load, 30_000);
    return () => clearInterval(t);
  }, [load]);
  useWorkforceLive(load, () => true, 1500);

  const d = state.data;
  const who = d?.agent ? resolveAgent(d.agent) : null;
  const line = service ? d?.byService?.find((s) => s.id === service) : null;
  const heading = title ?? (who ? `${who.name} today` : line ? `${line.name}: the AI workforce today` : area ? `The AI workforce today for ${AREA[area] ?? area}` : "What the AI workforce did today");
  const running = d?.totals?.running ?? 0;
  const team = (d?.byAgent ?? []).filter((a) => !agent || a.key === d?.agent?.key);
  const notable = (d?.notable ?? []).slice(0, compact ? 3 : 6);
  const parts = valueParts(d?.value);
  const valueTotal = (d?.value?.revenueProtectedQar ?? 0) + (d?.value?.revenueRecoveredQar ?? 0) + (d?.value?.creditsAvoidedQar ?? 0);
  const services = (d?.byService ?? []).filter((s) => s.running || s.completed);
  const top = Math.max(1, ...services.map((s) => s.running + s.completed));

  return (
    <section className={`aur-card wkf-today${compact ? " is-compact" : ""}${running ? " is-live" : ""}`} aria-label={heading} data-raw>
      <header className="wkf-panel-head">
        <span className="wkf-panel-mark" aria-hidden="true">
          <Sparkles size={15} />
        </span>
        <div className="wkf-panel-titles">
          <span className="wkf-eyebrow">AI workforce · {d ? dayText(d.at) : "today"}</span>
          <h3>{heading}</h3>
        </div>
        {running ? (
          <span className="wkf-live">
            <i aria-hidden="true" /> {plural(running, "mission")} live
          </span>
        ) : null}
      </header>
      <div className="wkf-panel-body">
        {!d && !state.error ? (
          <div className="wkf-skeleton aur-scan" aria-busy="true">
            <span />
            <span />
            <span className="aur-muted">Reading the AI workforce's day…</span>
          </div>
        ) : !d ? (
          <div className="aur-empty">The AI workforce's day could not be read: {state.error}</div>
        ) : (
          <>
            <div className="wkf-kpis">
              <Kpi icon={<Workflow size={13} aria-hidden="true" />} label="Running" value={running} note={d.totals.needsAttention ? `${d.totals.needsAttention} need a person` : "missions under way"} tone="ai" />
              <Kpi icon={<CircleCheck size={13} aria-hidden="true" />} label="Completed" value={d.totals.completed} note={`of ${plural(d.totals.missions ?? d.totals.completed + running, "mission")} today`} tone="ok" />
              <Kpi icon={<Hourglass size={13} aria-hidden="true" />} label="Waiting for a person" value={d.totals.waitingOnPeople} note={d.totals.waitingOnPeople ? "approvals and tasks" : "nothing waiting"} tone={d.totals.waitingOnPeople ? "warn" : "muted"} />
              <Kpi icon={<Coins size={13} aria-hidden="true" />} label="Value delivered" value={money(valueTotal)} note={parts.length ? parts.slice(0, 2).map((p) => `${p.text} ${p.label}`).join(" · ") : "as missions complete"} tone={valueTotal ? "ok" : "muted"} />
              {!compact ? <Kpi icon={<Clock size={13} aria-hidden="true" />} label="Hours returned" value={Math.round((d.value?.hoursReturned ?? 0) * 10) / 10} note={d.value?.daysSaved ? `${Math.round(d.value.daysSaved * 10) / 10} days saved` : "people's time back"} tone="info" /> : null}
            </div>

            <div className="wkf-team" role="list" aria-label="The AI agents">
              {team.slice(0, compact ? 8 : 16).map((a) => {
                const body = (
                  <>
                    <Face agent={a} size="md" live={a.running > 0} />
                    <span className="wkf-team-text">
                      <b>{a.name}</b>
                      <small>{roleOf(a)}</small>
                      {!compact && a.now ? <em title={a.now}>{a.now}</em> : null}
                    </span>
                    <span className="wkf-team-count" aria-label={`${a.running} running, ${a.completed} completed`}>
                      {a.running ? <span className="is-run">{a.running}</span> : null}
                      {a.completed ? <span className="is-done">{a.completed}</span> : null}
                    </span>
                  </>
                );
                const idle = !a.running && !a.completed;
                return a.missionId && onOpenWorkflow ? (
                  <button key={a.key} type="button" role="listitem" className={`wkf-team-agent${idle ? " is-idle" : ""}`} onClick={() => onOpenWorkflow(a.missionId)} aria-label={`${a.name}, ${roleOf(a)}: ${a.now ?? "open the mission"}`}>
                    {body}
                  </button>
                ) : (
                  <span key={a.key} role="listitem" className={`wkf-team-agent${idle ? " is-idle" : ""}`} title={a.now ?? (idle ? "Ready for work" : undefined)}>
                    {body}
                  </span>
                );
              })}
            </div>

            <div className="wkf-today-grid">
              <div className="wkf-notable">
                <h4>
                  <CalendarClock size={14} aria-hidden="true" /> {d.notable.length ? "What they did and are doing" : "Nothing yet today"}
                </h4>
                {notable.length ? (
                  <ul>
                    {notable.map((n) => (
                      <li key={n.missionId} className={`is-${n.status}`}>
                        <time dateTime={n.at}>{clock(n.at)}</time>
                        <p>{n.sentence}</p>
                        <span className="wkf-notable-end">
                          {n.valueQar ? <span className={`wkf-amount${n.estimate ? "" : " is-ok"}`}>{money(n.valueQar)}</span> : null}
                          {onOpenWorkflow ? (
                            <button type="button" className="wkf-link" onClick={() => onOpenWorkflow(n.missionId)} aria-label={`Open the mission: ${n.title ?? n.missionId}`}>
                              <ArrowUpRight size={14} aria-hidden="true" />
                            </button>
                          ) : null}
                        </span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="aur-muted wkf-quiet">Hand work to the AI workforce from any panel: the agents start at once, with QNBN's people, partners and clients.</p>
                )}
              </div>
              {!compact ? (
                <div className="wkf-side">
                  {d.cast.people.length || d.cast.partners.length || d.cast.customers.length ? (
                    <div className="wkf-with">
                      <h4>Who they worked with</h4>
                      <CastStrip cast={d.cast} kinds={["people", "partners", "customers"]} max={5} />
                    </div>
                  ) : null}
                  {!service && services.length ? (
                    <div className="wkf-lines">
                      <h4>QNBN's services they served</h4>
                      <ul>
                        {services.map((s) => (
                          <li key={s.id}>
                            <span className="wkf-line-name">{s.short ?? s.name}</span>
                            <span className="wkf-line-bar" aria-hidden="true">
                              <span className="is-done" style={{ width: `${(s.completed / top) * 100}%` }} />
                              <span className="is-run" style={{ width: `${(s.running / top) * 100}%` }} />
                            </span>
                            <span className="wkf-line-num">
                              {s.completed} done{s.running ? ` · ${s.running} live` : ""}
                              {s.valueQar ? ` · ${money(s.valueQar)}` : ""}
                            </span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  ) : null}
                </div>
              ) : null}
            </div>
            {onNavigate && !compact ? (
              <button type="button" className="wkf-link wkf-footer-link" onClick={() => onNavigate("network")}>
                Every mission in Live operations <ArrowUpRight size={13} aria-hidden="true" />
              </button>
            ) : null}
          </>
        )}
      </div>
    </section>
  );
}

export default WorkforceToday;
