// One service line end to end (the Services page's detail): the stages from request to service with who does what (the AI
// agents, QNBN's people and where they decide, the partners and their agents, the client), how long each takes and what
// the agents take off people's hands; the hours and QAR that returns; the line's missions and what they delivered; the
// AI workforce's day on the line; and "Run it now".
import { ArrowLeft, ArrowRight, Bot, Building, CircleCheck, Clock, Coins, Gavel, Handshake, Hourglass, RotateCcw, Timer, UserRound, Workflow } from "lucide-react";
import { WorkforceToday } from "../noc/workforce/index.js";
import { servicesApi } from "./servicesApi.js";
import { ActorChip, FINAL_STATES, hours, LineIcon, lineTiles, MissionRow, money, num, OrgMark, pct, plural, RunStory, stageOfStep, Tiles, useLoaded } from "./svcKit.jsx";

const LINES = [
  ["ugn", "UGN", "Landmark"],
  ["operators", "Operators", "RadioTower"],
  ["enterprise", "Enterprise", "Building"],
  ["private", "Private networks", "Factory"],
  ["colocation", "Colocation", "Server"],
  ["ftth", "FTTH rollout", "House"],
  ["international", "International", "Globe"],
];
const AREA_PAGE = { noc: ["noc", null, "NOC"], planning: ["planning", null, "Network planning"], ceo: ["dashboard", null, "Network today"], cto: ["dashboard", null, "Network today"], services: null };
const live = (m) => !FINAL_STATES.has(m.status) && m.status !== "needs_attention";
const valueOfCard = (v) => (v ? (v.revenueProtectedQar ?? 0) + (v.revenueRecoveredQar ?? 0) + (v.creditsAvoidedQar ?? 0) : 0);

function Legend() {
  return (
    <ul className="svc-legend" aria-label="Who acts">
      <li className="is-agent">
        <Bot size={12} aria-hidden="true" /> AI agent
      </li>
      <li className="is-person">
        <UserRound size={12} aria-hidden="true" /> QNBN's people
      </li>
      <li className="is-person decides">
        <Gavel size={12} aria-hidden="true" /> A person decides
      </li>
      <li className="is-partner">
        <Handshake size={12} aria-hidden="true" /> Partner or its agent
      </li>
      <li className="is-customer">
        <Building size={12} aria-hidden="true" /> Client
      </li>
    </ul>
  );
}

export default function ServiceDetail({ id, onBack, onSection, onNavigate, onOpenWorkflow }) {
  const { data: d, error, loading, reload } = useLoaded(() => servicesApi.line(id), [id]);
  const bar = (
    <div className="svc-detail-bar">
      <button type="button" className="svc-back" onClick={onBack}>
        <ArrowLeft size={15} aria-hidden="true" /> All service lines
      </button>
      <nav className="svc-detail-lines" aria-label="Service lines">
        {LINES.map(([lineId, short, icon]) => (
          <button key={lineId} type="button" className={`svc-jump-btn is-${lineId}`} aria-current={lineId === id ? "page" : undefined} onClick={() => onSection?.(lineId)}>
            <LineIcon icon={icon} size={14} />
            <span>{short}</span>
          </button>
        ))}
      </nav>
    </div>
  );
  if (!d || d.id !== id) {
    return (
      <>
        {bar}
        {error && !loading ? (
          <div className="aur-empty svc-state" role="alert">
            This service line could not be read: {error}
            <button type="button" className="svc-link" onClick={reload}>
              <RotateCcw size={13} aria-hidden="true" /> Try again
            </button>
          </div>
        ) : (
          <div className="aur-empty aur-scan svc-state" aria-busy="true">
            Reading the line end to end…
          </div>
        )}
      </>
    );
  }
  const running = d.missions.some(live);
  const hot = d.missions.filter(live).map((m) => m.stage ?? stageOfStep(m.current?.title, d.stages)).filter(Boolean);
  const rows = d.missions.map((m) => ({ ...m, valueQar: valueOfCard(m.value), waiting: m.waiting?.length ?? 0 }));
  const o = d.outcomes;
  const f = d.flow;
  const others = d.playbooks.filter((p) => p.id !== d.run?.playbook);
  return (
    <>
      {bar}
      <section className={`svc-detail-hero svc-line is-${d.id}${running ? " is-live" : ""}`} aria-labelledby="svc-detail-title">
        <header className="svc-line-head">
          <span className="svc-line-icon" aria-hidden="true">
            <LineIcon icon={d.icon} size={26} />
          </span>
          <div className="svc-line-titles">
            <span className="svc-line-short">
              {d.short} · end to end
              {running ? (
                <span className="svc-live">
                  <i aria-hidden="true" /> Live
                </span>
              ) : null}
            </span>
            <h1 id="svc-detail-title">{d.name}</h1>
            <p className="svc-line-promise">{d.promise}</p>
          </div>
        </header>
        <Tiles tiles={lineTiles(d.kpis)} />
        {o.missions ? (
          <p className="svc-detail-sum">
            <span>
              <Workflow size={13} aria-hidden="true" /> {plural(o.missions, "mission")} on {d.short} · {num(o.running)} running · {num(o.completed)} completed
            </span>
            {o.valueQar || !o.valueInFlightQar ? (
              <span>
                <Coins size={13} aria-hidden="true" /> {money(o.valueQar)} delivered
              </span>
            ) : null}
            {o.valueInFlightQar ? (
              <span>
                <Coins size={13} aria-hidden="true" /> {money(o.valueInFlightQar)} in flight
              </span>
            ) : null}
            <span>
              <Hourglass size={13} aria-hidden="true" /> {hours(o.hoursReturned)} of people's time returned
            </span>
            {o.daysSaved ? (
              <span>
                <Timer size={13} aria-hidden="true" /> {num(o.daysSaved)} {o.daysSaved === 1 ? "day" : "days"} saved
              </span>
            ) : null}
          </p>
        ) : (
          <p className="svc-detail-sum">
            <span>
              <Workflow size={13} aria-hidden="true" /> No mission on {d.short} yet: run its story and watch the AI workforce deliver it end to end.
            </span>
          </p>
        )}
      </section>

      <div className="svc-detail-grid">
        <section className="aur-card svc-journey" aria-labelledby="svc-journey-title">
          <header className="svc-card-head">
            <div>
              <h2 id="svc-journey-title">From request to service: who does what</h2>
              <p>{plural(d.stages.length, "stage")}, each with the agents that run it, the people who decide, the partners and the client.</p>
            </div>
            <Legend />
          </header>
          <ol className="svc-steps">
            {d.stages.map((s, i) => (
              <li key={s.id} className={`svc-step${hot.includes(s.id) ? " is-hot" : ""}`}>
                <span className="svc-step-n" aria-hidden="true">
                  {i + 1}
                </span>
                <div className="svc-step-body">
                  <div className="svc-step-head">
                    <h3>{s.name}</h3>
                    <span className="svc-step-time">
                      <Clock size={12} aria-hidden="true" /> {s.duration}
                    </span>
                    {hot.includes(s.id) ? <span className="svc-stage-now">At work now</span> : null}
                  </div>
                  <p>{s.what}</p>
                  <div className="svc-step-actors">
                    {s.actors.map((a) => (
                      <ActorChip key={`${a.kind}:${a.ref}:${a.name}`} actor={a} />
                    ))}
                  </div>
                  {s.automated.what ? (
                    <p className="svc-step-auto">
                      <Bot size={13} aria-hidden="true" /> The agents {s.automated.what}: <b>{hours(s.automated.hoursReturned)}</b> of {hours(s.automated.hoursManual)} of people's time returned on each order
                      <span className="svc-share" style={{ "--share": s.automated.share }} aria-hidden="true">
                        <i />
                      </span>
                    </p>
                  ) : (
                    <p className="svc-step-auto is-people">
                      <UserRound size={13} aria-hidden="true" /> QNBN's people, its partners and the client do this stage; the agents keep them informed.
                    </p>
                  )}
                </div>
              </li>
            ))}
          </ol>
        </section>

        <div className="svc-detail-side">
          <RunStory line={{ id: d.id, name: d.name, short: d.short, recent: d.missions }} run={d.run} live={running} showLatest={d.missions.length > 0} onOpenWorkflow={onOpenWorkflow} onStarted={() => setTimeout(reload, 1200)} />

          <section className="aur-card svc-returned" aria-labelledby="svc-returned-title">
            <h2 id="svc-returned-title">What the agents take off people's hands</h2>
            <div className="svc-returned-big">
              <b>{hours(f.hoursReturnedPerOrder)}</b>
              <span>
                of the {hours(f.hoursManual)} of coordination on every order ({pct(f.share, 0)})
              </span>
            </div>
            <span className="svc-share is-big" style={{ "--share": f.share }} aria-hidden="true">
              <i />
            </span>
            <p>
              {f.ordersMonth ? (
                <>
                  At the last 90 days' pace of {num(f.ordersMonth)} orders a month, that is <b>{hours(f.hoursReturnedMonth)}</b> and <b>{money(f.qarReturnedMonth)}</b> a month of people's time, at QAR {num(f.staffRateQar)} an hour.
                </>
              ) : (
                <>Every order the agents run returns that time to QNBN's teams, at QAR {num(f.staffRateQar)} an hour.</>
              )}
            </p>
            {f.decisions.length ? (
              <>
                <h3>
                  <Gavel size={13} aria-hidden="true" /> Where people decide
                </h3>
                <ul className="svc-decisions">
                  {f.decisions.map((x) => (
                    <li key={`${x.stage}:${x.name}`}>
                      <b>{x.name}</b>
                      <small>
                        {x.role} · {x.stage}
                      </small>
                    </li>
                  ))}
                </ul>
              </>
            ) : null}
          </section>

          <section className="aur-card svc-clients" aria-labelledby="svc-clients-title">
            <h2 id="svc-clients-title">{plural(d.clients.length, "client")} on {d.short}</h2>
            <ul>
              {d.clients.slice(0, 24).map((c) => (
                <li key={c.id} title={[c.name, c.sector].filter(Boolean).join(" · ")}>
                  <OrgMark org={c.name} kind="customer" size="xs" />
                  {c.short}
                </li>
              ))}
              {d.clients.length > 24 ? <li className="svc-more">+{d.clients.length - 24} more</li> : null}
            </ul>
          </section>
        </div>
      </div>

      <div className="svc-detail-grid is-even">
        <section className="aur-card svc-recent" aria-labelledby="svc-recent-title">
          <header className="svc-card-head">
            <div>
              <h2 id="svc-recent-title">
                <CircleCheck size={15} aria-hidden="true" /> Missions and outcomes
              </h2>
              <p>What the AI workforce did on {d.short}, newest first, with what each delivered.</p>
            </div>
          </header>
          {rows.length ? (
            <ul className="svc-missions">
              {rows.map((m) => (
                <MissionRow key={m.id} mission={m} onOpenWorkflow={onOpenWorkflow} />
              ))}
            </ul>
          ) : (
            <p className="svc-quiet">No mission on {d.short} yet. Run its story above and the mission, its cast and its value appear here.</p>
          )}
        </section>
        <div className="svc-detail-today">
          <WorkforceToday service={d.id} compact onOpenWorkflow={onOpenWorkflow} onNavigate={onNavigate} title={`${d.short}: the AI workforce today`} />
        </div>
      </div>

      {others.length ? (
        <section className="aur-card svc-more-work" aria-labelledby="svc-more-title">
          <header className="svc-card-head">
            <div>
              <h2 id="svc-more-title">More work {d.short} hands to the AI workforce</h2>
              <p>Started from the page where the work is, with its own facts.</p>
            </div>
          </header>
          <ul>
            {others.map((p) => {
              const page = AREA_PAGE[p.area];
              return (
                <li key={p.id}>
                  <b>{p.label}</b>
                  <span>{p.describe}</span>
                  {page && onNavigate ? (
                    <button type="button" className="svc-link" onClick={() => onNavigate(page[0], page[1])}>
                      {page[2]} <ArrowRight size={13} aria-hidden="true" />
                    </button>
                  ) : null}
                </li>
              );
            })}
          </ul>
        </section>
      ) : null}
    </>
  );
}
