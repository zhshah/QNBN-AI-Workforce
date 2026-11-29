import { ArrowRight, Bot, CircleCheck, Hourglass, Siren, UserCheck } from "lucide-react";
import { ago, dateTime, useNow } from "../qnbn/qnbnKit.jsx";

// An edition's live operation (server/edition-live.js): the alarms its monitoring and business systems raised that are
// still being worked, and the feed of what the AI agents and people did about them, step by step.
const TONE = { critical: "is-bad", major: "is-warn", minor: "is-info", warning: "is-muted" };
const STATE_TONE = { new: "is-bad", acknowledged: "is-info", in_progress: "is-info", awaiting_approval: "is-warn" };
const KIND_ICON = { raised: Siren, taken: UserCheck, action: Bot, approval: Hourglass, approved: CircleCheck, cleared: CircleCheck };

/** The alarms active now, most severe first: what is wrong, on which record, and where its agent has got to. */
export function LiveAlarms({ live, onNavigate, limit = 6 }) {
  const now = useNow(20_000);
  const c = live.counts;
  return (
    <section className="xo-card xo-list-card ed-live" aria-label="Live alarms" data-raw>
      <header className="xo-card-head">
        <Siren size={15} aria-hidden="true" className="xo-head-icon" />
        <h3>Live alarms</h3>
        <span className="xo-card-meta">
          {c.active} active{c.critical ? ` · ${c.critical} critical` : ""}
          {c.waiting ? ` · ${c.waiting} waiting for a person` : ""} · {c.raisedToday} raised today, {c.clearedToday} cleared by the agents
        </span>
        {onNavigate && (
          <button type="button" className="xo-link" onClick={() => onNavigate("network")} title="Every site, route and vehicle on Azure Maps, the alarms where they happen and the crews on their way">
            On the live map <ArrowRight size={13} aria-hidden="true" />
          </button>
        )}
        {onNavigate && (
          <button type="button" className="xo-link" onClick={() => onNavigate("guests", "alarms")}>
            All alarms today <ArrowRight size={13} aria-hidden="true" />
          </button>
        )}
      </header>
      <ol className="xo-rows">
        {live.active.slice(0, limit).map((a) => (
          <li key={a.id} className={`xo-row ed-alarm is-${a.severity}`}>
            <span className={`aur-badge ${TONE[a.severity]}`}>{a.severityLabel}</span>
            <span className="xo-row-main">
              <strong title={`${a.source} · ${a.detail}`}>
                {a.name}
                {a.name !== a.object && <span className="ed-muted"> · {a.object}</span>}
              </strong>
              <small title={a.detail}>
                {a.id} · {a.title}
              </small>
              <small className="ed-alarm-now">
                <span className={`aur-badge ${STATE_TONE[a.state] ?? "is-muted"}`}>{a.stateLabel}</span> {a.stateText}
              </small>
            </span>
            <span className="xo-row-time" title={`Raised ${dateTime(a.openedAt)} by ${a.source}`}>
              {ago(a.openedAt, now)}
            </span>
          </li>
        ))}
        {!live.active.length && <li className="xo-empty">No alarm active: every system is green.</li>}
      </ol>
    </section>
  );
}

/** What just happened, newest first: alarms raised, taken by an agent, worked, approved by a person and cleared. */
export function LiveFeed({ live, limit = 12 }) {
  return (
    <section className="xo-card xo-list-card ed-feed" aria-label="Happening now" data-raw>
      <header className="xo-card-head">
        <Bot size={15} aria-hidden="true" className="xo-head-icon" />
        <h3>Happening now</h3>
        <span className="xo-card-meta">the AI agents at work, live</span>
      </header>
      <ol className="ed-feed-list">
        {live.feed.slice(0, limit).map((e, i) => {
          const Icon = KIND_ICON[e.kind] ?? Bot;
          return (
            <li key={`${e.alarmId}-${e.kind}-${e.at}-${i}`} className={`ed-feed-item is-${e.kind} is-${e.severity}`}>
              <time dateTime={e.at}>{e.clock}</time>
              <Icon size={14} aria-hidden="true" />
              <span>
                {e.text}
                {e.kind !== "raised" && <em> · {e.object}</em>}
              </span>
            </li>
          );
        })}
        {!live.feed.length && <li className="xo-empty">Quiet so far today.</li>}
      </ol>
    </section>
  );
}
