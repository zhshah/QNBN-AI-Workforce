// Services (Telecommunications edition): QNBN's seven service lines, each delivered end to end by the AI workforce with
// QNBN's people, its partners and its clients. The hero tells the day (missions, value, who acted) and who delivers
// QNBN's services; one card per line shows its promise, its live figures, the value stream from request to service with
// who acts at each stage, today's missions and "Run it now", which starts the line's story as a real mission and shows it
// live. A line opens end to end in its own view (section = the line's id).
import { ArrowRight, Bot, Building, CircleCheck, Coins, Handshake, Hourglass, Layers, RotateCcw, Sparkles, Timer, UserRound, Workflow } from "lucide-react";
import { servicesApi } from "./servicesApi.js";
import { AgentFaces } from "../noc/workforce/index.js";
import { Face, FINAL_STATES, hours, KindCount, LineIcon, lineTiles, listText, MissionRow, money, NotableRow, num, OrgMark, PersonMark, plural, RunStory, stageOfStep, Tiles, useLoaded, ValueStream } from "./svcKit.jsx";
import ServiceDetail from "./ServiceDetail.jsx";
import "./services.css";

export const LINE_IDS = ["ugn", "operators", "enterprise", "private", "colocation", "ftth", "international"];

/** The stages where the line's running missions are now. */
const hotStages = (line) => line.recent.filter((m) => !FINAL_STATES.has(m.status) && m.status !== "needs_attention").map((m) => m.stage ?? stageOfStep(m.current?.title, line.stages)).filter(Boolean);

function TodayTile({ icon: Icon, label, value, note, tone }) {
  return (
    <div className={`svc-today-tile${tone ? ` is-${tone}` : ""}`}>
      <span className="svc-today-label">
        <Icon size={13} aria-hidden="true" /> {label}
      </span>
      <b>{value}</b>
      {note ? <small>{note}</small> : null}
    </div>
  );
}

function Hero({ hero, onJump, lines }) {
  const t = hero.totals ?? {};
  const v = hero.value ?? {};
  const inFlight = hero.valueInFlight ? (hero.valueInFlight.revenueProtectedQar ?? 0) + (hero.valueInFlight.revenueRecoveredQar ?? 0) + (hero.valueInFlight.creditsAvoidedQar ?? 0) : 0;
  const acted = hero.today ?? {};
  const actedTotal = (acted.agents ?? 0) + (acted.people ?? 0) + (acted.partners ?? 0) + (acted.customers ?? 0);
  // The missions at work now, line by line: where the workforce is, and who it waits for.
  const working = lines.flatMap((l) => l.recent.filter((m) => !FINAL_STATES.has(m.status) && m.status !== "needs_attention").map((m) => ({ line: l, mission: m })));
  const busy = new Set(working.flatMap(({ mission }) => (mission.cast?.agents ?? []).map((a) => a.key)));
  const p = hero.portfolio ?? {};
  return (
    <section className="svc-hero" aria-labelledby="svc-hero-title">
      <div className="svc-hero-glow" aria-hidden="true" />
      <div className="svc-hero-top">
        <div className="svc-hero-copy">
          <span className="aur-eyebrow">
            <Layers size={13} aria-hidden="true" /> QNBN services · end to end
          </span>
          <h1 id="svc-hero-title">
            QNBN's services, delivered by the <span className="aur-gradient-text">AI workforce</span>
          </h1>
          <p>
            Seven service lines, from the first request to the monthly bill. {hero.cast.agents} AI agents work with QNBN's people, its partners' agents and {num(hero.cast.customers)} clients: they design, book, chase, test and tell, and people decide where it matters.
          </p>
        </div>
        <div className="svc-today" aria-label="The AI workforce today">
          <TodayTile icon={Workflow} label="Missions today" value={num(t.missions ?? (t.running ?? 0) + (t.completed ?? 0))} note={`${num(t.running ?? 0)} running · ${num(t.completed ?? 0)} completed`} tone={t.running ? "ai" : null} />
          <TodayTile icon={UserRound} label="Waiting for a person" value={num(t.waitingOnPeople ?? 0)} note={t.waitingOnPeople ? "an approval or a task" : "nothing waiting"} tone={t.waitingOnPeople ? "warn" : null} />
          <TodayTile icon={Coins} label="Value delivered today" value={money(hero.valueQar ?? 0)} note={inFlight ? `${money(inFlight)} more in flight` : "revenue, credits and costs"} tone="ok" />
          <TodayTile icon={Hourglass} label="People's hours returned" value={hours(v.hoursReturned ?? 0)} note="taken off QNBN's teams" />
          <TodayTile icon={Timer} label="Days saved" value={num(Math.round((v.daysSaved ?? 0) * 10) / 10)} note="delivered sooner" />
          <TodayTile
            icon={Sparkles}
            label="Acted today"
            value={num(actedTotal)}
            note={
              actedTotal ? (
                <span className="svc-acted">
                  <KindCount kind="agent" count={acted.agents ?? 0} />
                  <KindCount kind="person" count={acted.people ?? 0} />
                  <KindCount kind="partner" count={acted.partners ?? 0} />
                  <KindCount kind="customer" count={acted.customers ?? 0} />
                </span>
              ) : (
                "agents, people, partners, clients"
              )
            }
          />
        </div>
      </div>

      <div className="svc-cast" aria-label="Who delivers QNBN's services">
        <div className="svc-cast-group is-agents">
          <span className="svc-cast-head">
            <Bot size={13} aria-hidden="true" /> <b>{hero.cast.agents}</b> AI agents
          </span>
          <span className="svc-cast-faces">
            {(hero.faces ?? []).map((a) => (
              <Face key={a.key} agent={a} size="sm" live={busy.has(a.key)} />
            ))}
          </span>
          <small>{listText((hero.faces ?? []).slice(0, 5).map((a) => a.name))}{hero.faces?.length > 5 ? ` and ${hero.faces.length - 5} more` : ""}</small>
        </div>
        <div className="svc-cast-group is-people">
          <span className="svc-cast-head">
            <UserRound size={13} aria-hidden="true" /> <b>{hero.cast.people}</b> of QNBN's people decide and act
          </span>
          <span className="svc-cast-chips">
            {(hero.people ?? []).slice(0, 4).map((x) => (
              <span key={x.name} className="svc-mini is-person" title={[x.name, x.role].filter(Boolean).join(" · ")}>
                <PersonMark name={x.name} size="xs" />
                {x.name.split(" ")[0]}
              </span>
            ))}
          </span>
          <small>{(hero.people ?? []).slice(0, 2).map((x) => x.role).filter(Boolean).join(" · ")}</small>
        </div>
        <div className="svc-cast-group is-partners">
          <span className="svc-cast-head">
            <Handshake size={13} aria-hidden="true" /> <b>{hero.cast.partners}</b> partners and their agents
          </span>
          <span className="svc-cast-marks">
            {(hero.partners ?? []).slice(0, 7).map((x) => (
              <OrgMark key={x.org ?? x.name} org={x.org ?? x.name} kind="partner" size="sm" />
            ))}
          </span>
          <small>{listText((hero.partners ?? []).slice(0, 4).map((x) => /\(([^)]+)\)\s*$/.exec(x.org ?? "")?.[1] ?? x.org ?? x.name))}</small>
        </div>
        <div className="svc-cast-group is-customers">
          <span className="svc-cast-head">
            <Building size={13} aria-hidden="true" /> <b>{num(hero.cast.customers)}</b> clients served
          </span>
          <span className="svc-cast-marks">
            {(hero.clients ?? []).slice(0, 7).map((x) => (
              <OrgMark key={x.org} org={x.org} kind="customer" size="sm" />
            ))}
            {hero.clients?.length > 7 ? <span className="wkf-more">+{hero.clients.length - 7}</span> : null}
          </span>
          <small>{listText((hero.clients ?? []).slice(0, 4).map((x) => x.name))}</small>
        </div>
      </div>

      <div className="svc-hero-foot">
        <p className="svc-portfolio">
          <b>{p.lines}</b> service lines · <b>{num(p.activeServices)}</b> active services · <b>{money(p.mrcQar)}</b> a month · <b>{num(p.ordersInFlight)}</b> orders in flight
          {p.ordersLate ? ` (${p.ordersLate} late)` : ""}
          {p.atRiskQar ? (
            <>
              {" "}
              · <b className="is-bad">{money(p.atRiskQar)}</b> a month at risk
            </>
          ) : null}
        </p>
        {working.length ? (
          <ul className="svc-working" aria-label="At work now">
            {working.slice(0, 3).map(({ line, mission }) => (
              <li key={mission.id}>
                <AgentFaces agents={mission.cast?.agents ?? []} max={3} size="xs" />
                <span className="svc-working-text">
                  <b>{line.short}</b> · {mission.statusText ?? mission.title}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="svc-working is-idle">
            <Sparkles size={13} aria-hidden="true" /> The workforce is ready: run any line's story below and watch it delivered end to end.
          </p>
        )}
      </div>

      <nav className="svc-jump" aria-label="Service lines">
        {lines.map((l) => (
          <button key={l.id} type="button" className={`svc-jump-btn is-${l.id}`} onClick={() => onJump(l.id)}>
            <LineIcon icon={l.icon} size={14} />
            <span>{l.short}</span>
            {l.today?.totals?.running ? <i className="svc-jump-live" aria-label={`${l.today.totals.running} running`} /> : null}
          </button>
        ))}
      </nav>
    </section>
  );
}

function LineCard({ line, onOpen, onOpenWorkflow, onStarted }) {
  const today = line.today ?? {};
  const running = line.recent.some((m) => !FINAL_STATES.has(m.status) && m.status !== "needs_attention");
  const hot = hotStages(line);
  const notable = today.notable ?? [];
  const t = today.totals ?? {};
  return (
    <article id={`svc-line-${line.id}`} className={`svc-line is-${line.id}${running ? " is-live" : ""}`} aria-labelledby={`svc-line-${line.id}-name`}>
      <header className="svc-line-head">
        <span className="svc-line-icon" aria-hidden="true">
          <LineIcon icon={line.icon} size={22} />
        </span>
        <div className="svc-line-titles">
          <span className="svc-line-short">
            {line.short}
            {running ? (
              <span className="svc-live">
                <i aria-hidden="true" /> Live
              </span>
            ) : null}
          </span>
          <h2 id={`svc-line-${line.id}-name`}>{line.name}</h2>
          <p className="svc-line-promise">{line.promise}</p>
        </div>
        <div className="svc-line-side">
          <button type="button" className="aur-btn is-ghost svc-open" onClick={() => onOpen(line.id)} aria-label={`See ${line.name} end to end`}>
            See it end to end <ArrowRight size={15} aria-hidden="true" />
          </button>
          <span className="svc-line-cast" aria-label={`Who delivers ${line.short}`}>
            <AgentFaces agents={line.cast?.agents ?? []} max={5} size="xs" />
            <KindCount kind="person" count={line.cast?.people ?? 0} />
            <KindCount kind="partner" count={line.cast?.partners ?? 0} />
            <KindCount kind="customer" count={line.clients?.count ?? 0} />
          </span>
        </div>
      </header>

      <Tiles tiles={lineTiles(line.kpis)} />

      <div className="svc-stream-head">
        <span>
          From request to service · <b>{plural(line.stages.length, "stage")}</b>
        </span>
        <span className="svc-stream-note">
          The agents take <b>{hours(line.hoursReturnedPerOrder)}</b> of coordination off people on every order
        </span>
      </div>
      <ValueStream stages={line.stages} hot={hot} live={running} />

      <div className="svc-line-foot">
        <section className="svc-line-today" aria-label={`${line.short} today`}>
          <h3>
            <CircleCheck size={15} aria-hidden="true" /> Today on {line.short}
            <small>
              {num(t.running ?? 0)} running · {num(t.completed ?? 0)} completed
              {today.valueQar ? ` · ${money(today.valueQar)} delivered` : ""}
            </small>
          </h3>
          {notable.length ? (
            <ul className="svc-notables">
              {notable.map((n) => (
                <NotableRow key={n.missionId} item={n} onOpenWorkflow={onOpenWorkflow} />
              ))}
            </ul>
          ) : line.recent.length ? (
            <ul className="svc-missions">
              {line.recent.map((m) => (
                <MissionRow key={m.id} mission={m} onOpenWorkflow={onOpenWorkflow} />
              ))}
            </ul>
          ) : (
            <p className="svc-quiet">No mission on {line.short} yet today. Run its story and watch the agents deliver it with QNBN's people, partners and the client.</p>
          )}
          {line.clients?.list?.length ? (
            <div className="svc-serves">
              <small>Who it serves</small>
              <ul>
                {line.clients.list.map((c) => (
                  <li key={c.id} title={c.name}>
                    <OrgMark org={c.name} kind="customer" size="xs" />
                    {c.short}
                  </li>
                ))}
                {line.clients.total > line.clients.list.length ? <li className="svc-more">+{line.clients.total - line.clients.list.length} more</li> : null}
              </ul>
            </div>
          ) : null}
        </section>
        <RunStory line={line} run={line.run} live={running} onOpenWorkflow={onOpenWorkflow} onStarted={onStarted} />
      </div>
    </article>
  );
}

function Overview({ onSection, onOpenWorkflow }) {
  const { data, error, loading, reload } = useLoaded(() => servicesApi.overview(), []);
  const jump = (id) => document.getElementById(`svc-line-${id}`)?.scrollIntoView({ behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "start" });
  if (!data) {
    return error ? (
      <div className="aur-empty svc-state" role="alert">
        QNBN's services could not be read: {error}
        <button type="button" className="svc-link" onClick={reload}>
          <RotateCcw size={13} aria-hidden="true" /> Try again
        </button>
      </div>
    ) : (
      <div className="aur-empty aur-scan svc-state" aria-busy={loading}>
        Reading QNBN's service lines and the AI workforce's day…
      </div>
    );
  }
  return (
    <>
      <Hero hero={data.hero} lines={data.lines} onJump={jump} />
      {error ? (
        <p className="svc-stale" role="status">
          Showing the figures from {new Date(data.at).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Qatar" })}: {error}
        </p>
      ) : null}
      <div className="svc-lines">
        {data.lines.map((line) => (
          <LineCard key={line.id} line={line} onOpen={(id) => onSection?.(id)} onOpenWorkflow={onOpenWorkflow} onStarted={() => setTimeout(reload, 1200)} />
        ))}
      </div>
    </>
  );
}

/**
 * The Services page. `section` is a line's id to open it end to end (null: every line); `onSection(id)` changes it.
 * `onOpenWorkflow(id)` opens a mission; `onNavigate(view, section)` another page.
 */
export default function ServicesPage({ section = null, onSection, onNavigate, onOpenWorkflow }) {
  const line = LINE_IDS.includes(section) ? section : null;
  return (
    <div className={`aur-page svc-page${line ? ` is-detail is-${line}` : ""}`} data-raw>
      {line ? <ServiceDetail id={line} onBack={() => onSection?.(null)} onSection={onSection} onNavigate={onNavigate} onOpenWorkflow={onOpenWorkflow} /> : <Overview onSection={onSection} onOpenWorkflow={onOpenWorkflow} />}
    </div>
  );
}
