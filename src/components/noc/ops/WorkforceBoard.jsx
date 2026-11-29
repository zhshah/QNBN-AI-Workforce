// The NOC's "AI workforce" tab: the AI workforce on shift with the duty NOC manager. One card per agent the NOC works
// with (Yousef, Karim, Layla, Rania, Amira, Sam, Aya, Basel, Ziad and Hana): what it is doing now, its missions running
// and done today, the people, partners and clients in the loop, what waits for a person (approve or decline right on
// the card) and its last outcomes; the hand-offs between agents, people and partners as they happen; and the NOC's
// missions today from the workforce foundation (server/noc/handover-workforce.js, server/noc/workforce.js).
import { useCallback, useEffect, useState } from "react";
import { ArrowRight, ArrowUpRight, CircleCheck, Clock3, Handshake, RotateCcw, Sparkles, Users } from "lucide-react";
import { nocApi } from "../nocApi.js";
import { WaitingCard } from "../workforce/MissionView.jsx";
import { WorkforceToday } from "../workforce/WorkforceToday.jsx";
import { Face, money, OrgMark, PersonMark, since, statusOf, useWorkforceLive, valueParts, valueQar } from "../workforce/workforceKit.jsx";
import { countdown, dohaTime, plural } from "./opsKit.js";
import "./workforceBoard.css";

const STATE = { working: "Working", waiting: "Waiting for a person", watching: "Watching" };
const NOW_LABEL = { watching: "Watching", done: "Last step", next: "Next" };
const SHORT = { completed: "Done", awaiting_approval: "Waiting", needs_attention: "Needs a person", failed: "Needs a person", cancelled: "Stopped", rejected: "Declined" };
const KIND = { agent: "AI agent", person: "Person", partner: "Partner", customer: "Client" };
const firstName = (name) => String(name ?? "").replace(/^(Eng\.|Dr\.)\s+/, "").split(" ")[0];
const shortOrg = (name) => String(name ?? "").replace(/\s*\([^)]*\)\s*$/, "");

/** Whoever acts: an agent's face, a person's initials, a partner's or client's mark. */
function Mark({ actor, size = "xs" }) {
  if (!actor) return null;
  if (actor.kind === "agent") return <Face agent={actor.key ? { key: actor.key, name: actor.name } : actor.name} size={size} />;
  if (actor.kind === "person") return <PersonMark name={actor.name} size={size} />;
  return <OrgMark org={actor.org ?? actor.name} kind={actor.kind === "customer" ? "customer" : "partner"} size={size} />;
}

/** One agent of the NOC's AI workforce: now, its missions, who is in the loop, what waits for a person, what it did. */
function AgentCard({ a, onOpenWorkflow, onDecided }) {
  const state = a.waiting.some((w) => w.actions) ? "waiting" : a.running ? "working" : "watching";
  const delivered = valueQar(a.value);
  const loop = [
    ...a.people.map((p) => ({ kind: "person", name: p.name, sub: p.role ?? null })),
    ...a.partners.map((p) => ({ kind: "partner", name: p.org ?? p.name, sub: p.org && p.name !== p.org ? p.name : null })),
    ...a.customers.map((c) => ({ kind: "customer", name: c.org ?? c.name, sub: c.org && c.name !== c.org ? c.name : null })),
  ];
  const seen = new Set();
  const people = loop.filter((x) => !seen.has(`${x.kind}|${x.name}`) && seen.add(`${x.kind}|${x.name}`));
  return (
    <article className={`aur-card wfb-agent is-${state}`} aria-label={`${a.name}, ${a.focus}: ${STATE[state]}`}>
      <header className="wfb-agent-head">
        <Face agent={{ key: a.key, name: a.name, title: a.title, portrait: a.portrait ?? undefined }} size="lg" live={a.running > 0} />
        <div className="wfb-agent-id">
          <h3>{a.name}</h3>
          <span className="wfb-focus">{a.focus}</span>
        </div>
        <span className={`wfb-state is-${state}`}>{STATE[state]}</span>
      </header>

      <div className={`wfb-now${a.now.status === "watching" ? " is-watching" : ["done", "next"].includes(a.now.status) ? " is-quiet" : ""}`}>
        <span className="wfb-label">{NOW_LABEL[a.now.status] ?? "Now"}</span>
        <p>{a.now.text}</p>
        {a.now.missionId && onOpenWorkflow ? (
          <button type="button" className="wkf-link" onClick={() => onOpenWorkflow(a.now.missionId)} aria-label={`Open the mission ${a.now.mission ?? a.now.missionId}`}>
            {a.now.missionId} <ArrowUpRight size={12} aria-hidden="true" />
          </button>
        ) : null}
      </div>

      <div className="wfb-counts" aria-label="Missions today">
        <span>
          <b>{a.running}</b> running
        </span>
        <span>
          <b>{a.completed}</b> done today
        </span>
        {delivered ? (
          <span className="is-ok" title={valueParts(a.value).map((p) => `${p.text} ${p.label}`).join(" · ")}>
            <b>{money(delivered)}</b> delivered
          </span>
        ) : a.value?.hoursReturned ? (
          <span className="is-ok">
            <b>{a.value.hoursReturned} h</b> returned
          </span>
        ) : null}
      </div>

      {a.missions.length ? (
        <ul className="wfb-missions" aria-label={`${a.name}'s missions today`}>
          {a.missions.map((m) => {
            const s = statusOf(m);
            return (
              <li key={m.id}>
                <button type="button" onClick={() => onOpenWorkflow?.(m.id)} disabled={!onOpenWorkflow} title={`${s.label}: ${m.statusText || m.title}`}>
                  <span className={`wkf-status is-${s.tone}`}>{SHORT[m.status] ?? "Working"}</span>
                  <span className="wfb-mission-title">{m.title}</span>
                  {!m.lead ? <span className="wfb-with">in the team</span> : null}
                </button>
              </li>
            );
          })}
        </ul>
      ) : null}

      {people.length ? (
        <div className="wfb-loop">
          <span className="wfb-label">In the loop</span>
          <ul aria-label={`People, partners and clients working with ${a.name}`}>
            {people.slice(0, 6).map((x) => (
              <li key={`${x.kind}|${x.name}`} className={`wfb-who is-${x.kind}`} title={`${KIND[x.kind]}: ${x.name}${x.sub ? ` · ${x.sub}` : ""}`}>
                {x.kind === "person" ? <PersonMark name={x.name} size="xs" /> : <OrgMark org={x.name} kind={x.kind} size="xs" />}
                <span>{x.kind === "person" ? x.name : shortOrg(x.name)}</span>
              </li>
            ))}
            {people.length > 6 ? <li className="wfb-more">+{people.length - 6}</li> : null}
          </ul>
        </div>
      ) : null}

      {a.waiting.length ? (
        <div className="wfb-waits" aria-label={`Waiting on ${a.name}'s missions`}>
          {a.waiting
            .filter((w) => w.actions)
            .slice(0, 2)
            .map((w, i) => (
              <WaitingCard key={`${w.missionId}:${w.stepKey ?? w.requestId ?? i}`} mission={{ id: w.missionId, title: w.mission }} wait={w} onDecided={onDecided} />
            ))}
          {a.waiting
            .filter((w) => !w.actions)
            .slice(0, 2)
            .map((w, i) => (
              <p key={`${w.missionId}:${w.stepKey ?? i}:info`} className={`wfb-wait-line is-${w.kind}`}>
                <i className="wfb-dot" aria-hidden="true" />
                <span>
                  <b>{w.who}</b>: {w.title}
                </span>
              </p>
            ))}
          {a.waiting.filter((w) => w.actions).length > 2 ? <span className="wfb-more">+{a.waiting.filter((w) => w.actions).length - 2} more to decide in the missions</span> : null}
        </div>
      ) : null}

      {a.outcomes.length ? (
        <div className="wfb-outcomes">
          <span className="wfb-label">Last outcomes</span>
          <ul>
            {a.outcomes.slice(0, 2).map((o) => (
              <li key={o.missionId}>
                <CircleCheck size={13} aria-hidden="true" />
                <span>{o.text}</span>
                <time dateTime={o.at}>{dohaTime(o.at)}</time>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </article>
  );
}

/** The hand-offs as they happen, newest first: agent to agent, and agent to a person, a partner or a client. */
function Handoffs({ list, onOpenWorkflow }) {
  if (!list.length) return <p className="wfb-strip-empty">No hand-off yet today: the agents are watching the network, ready to act.</p>;
  return (
    <ol className="wfb-handoffs" aria-label="Hand-offs, newest first" tabIndex={0}>
      {list.map((h) => (
        <li key={h.id} className={`wfb-handoff is-${h.to.kind}`}>
          <button type="button" onClick={() => onOpenWorkflow?.(h.missionId)} disabled={!onOpenWorkflow} title={`${h.mission}: ${h.text}`}>
            <span className="wfb-handoff-who" aria-hidden="true">
              {h.after ? (
                <>
                  <Mark actor={h.after} />
                  <ArrowRight size={11} />
                </>
              ) : null}
              <Mark actor={h.from} />
              <ArrowRight size={11} />
              <Mark actor={h.to} />
            </span>
            <span className="wfb-handoff-text">
              <b>
                {h.after ? `${h.after.name} → ` : ""}
                {h.from.name} → {h.to.kind === "agent" || h.to.kind === "person" ? h.to.name : shortOrg(h.to.org ?? h.to.name)}
              </b>
              <small>{h.text}</small>
            </span>
            <time dateTime={h.at}>{since(h.at)}</time>
          </button>
        </li>
      ))}
    </ol>
  );
}

/**
 * The AI workforce on shift (NOC › AI workforce). `onOpenWorkflow(id)` opens a mission; `onNavigate(view, section)`
 * goes to another screen.
 */
export default function WorkforceBoard({ onOpenWorkflow = null, onNavigate = null }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [now, setNow] = useState(Date.now());
  const load = useCallback(async () => {
    try {
      setData(await nocApi.get("handover/workforce"));
      setError(null);
    } catch (e) {
      setError(e.message);
    }
  }, []);
  useEffect(() => {
    load();
    const refresh = setInterval(load, 30_000);
    const tick = setInterval(() => setNow(Date.now()), 30_000);
    return () => {
      clearInterval(refresh);
      clearInterval(tick);
    };
  }, [load]);
  useWorkforceLive(load, () => true, 900);

  if (!data)
    return error ? (
      <div className="aur-empty wfb-error" role="alert">
        The AI workforce on shift could not be read: {error}
        <button type="button" className="wkf-link" onClick={load}>
          <RotateCcw size={13} aria-hidden="true" /> Try again
        </button>
      </div>
    ) : (
      <div className="aur-empty aur-scan">Reading the AI workforce on shift…</div>
    );

  const { shift, totals: t, crew } = data;
  const delivered = valueQar(data.value);
  const parts = valueParts(data.value);
  const headline = t.agentsWorking ? `${plural(t.agentsWorking, "agent")} at work with ${firstName(shift.manager.name)}'s ${String(shift.label ?? "shift").toLowerCase()}` : `The AI workforce is watching the network with ${firstName(shift.manager.name)}'s ${String(shift.label ?? "shift").toLowerCase()}`;
  const next = shift.nextHandover;
  return (
    <div className="aur-page wfb-page" data-raw>
      <section className="aur-hero wfb-hero">
        <div className="wfb-hero-text">
          <div className="aur-eyebrow">
            <span className="aur-pulse" style={{ "--pulse": t.running ? "var(--violet, var(--accent))" : "var(--ok)" }} /> AI workforce · on shift · live
          </div>
          <h1>{headline}</h1>
          <p>
            {crew.map((a) => a.name).join(", ").replace(/, ([^,]*)$/, " and $1")} work every alarm, fibre, change and incident with the NOC's people, partners and clients. What they ask a person for is approved or declined right on their card.
          </p>
          <ul className="wfb-faces" aria-label="The AI workforce on shift">
            {crew.map((a) => (
              <li key={a.ref} className={a.running ? "is-working" : undefined}>
                <Face agent={{ key: a.key, name: a.name, title: a.title, portrait: a.portrait ?? undefined }} size="md" live={a.running > 0} title={`${a.name} · ${a.focus}: ${a.running ? plural(a.running, "mission") : "watching"}`} />
                <span>{a.name}</span>
              </li>
            ))}
          </ul>
        </div>
        <aside className="wfb-duty" aria-label="On shift">
          <span className="wfb-kicker">
            On shift · {shift.label} · crew {shift.crew}
          </span>
          <div className="wfb-manager">
            <PersonMark name={shift.manager.name} size="md" />
            <span>
              <strong>{shift.manager.name}</strong>
              <small>{shift.manager.role}</small>
            </span>
          </div>
          <span className="wfb-duty-next">
            <Clock3 size={13} aria-hidden="true" />
            <span>
              {dohaTime(shift.start)}–{dohaTime(shift.end)} · handover {dohaTime(next.at)} to {next.incoming} · in {countdown(next.at, now).text}
            </span>
          </span>
          {shift.roster?.length ? (
            <ul className="wfb-roster" aria-label="On duty and standby">
              {shift.roster.slice(0, 4).map((r) => (
                <li key={r.key}>
                  <span>{r.duty}</span>
                  <b>{r.name}</b>
                </li>
              ))}
            </ul>
          ) : null}
        </aside>
      </section>

      <div className="aur-kpis wfb-kpis">
        <div className={`aur-kpi ${t.agentsWorking ? "is-ai" : "is-ok"}`}>
          <span className="aur-kpi-label">Agents at work</span>
          <span className="aur-kpi-value">
            {t.agentsWorking} <small>of {crew.length}</small>
          </span>
          <span className="aur-kpi-note">{plural(t.running, "mission")} running now</span>
        </div>
        <div className="aur-kpi is-ok">
          <span className="aur-kpi-label">Completed today</span>
          <span className="aur-kpi-value">{t.completed}</span>
          <span className="aur-kpi-note">{data.value?.hoursReturned ? `${data.value.hoursReturned} hours of people's time returned` : "missions delivered"}</span>
        </div>
        <div className={`aur-kpi ${t.waitingOnPeople ? "is-warn" : "is-ok"}`}>
          <span className="aur-kpi-label">Waiting for a person</span>
          <span className="aur-kpi-value">{t.waitingOnPeople}</span>
          <span className="aur-kpi-note">{t.waitingOnPeople ? "approve or decline on the cards" : "nothing to decide"}</span>
        </div>
        <div className="aur-kpi">
          <span className="aur-kpi-label">In the loop today</span>
          <span className="aur-kpi-value">
            {t.people} · {t.partners} · {t.customers}
          </span>
          <span className="aur-kpi-note">people · partners · clients</span>
        </div>
        <div className={`aur-kpi ${delivered ? "is-ok" : ""}`}>
          <span className="aur-kpi-label">Delivered today</span>
          <span className="aur-kpi-value">{delivered ? money(delivered) : "–"}</span>
          <span className="aur-kpi-note">{parts.length ? parts.slice(0, 2).map((p) => `${p.text} ${p.label}`).join(" · ") : "value counted as missions complete"}</span>
        </div>
      </div>

      <section className="aur-card wfb-strip" aria-labelledby="wfb-strip-h">
        <header className="aur-card-head">
          <Handshake size={16} aria-hidden="true" />
          <div>
            <h2 id="wfb-strip-h">Hand-offs, live</h2>
            <div className="aur-card-sub">Between the agents, the NOC's people, partners over A2A and the clients · newest first</div>
          </div>
          {t.running ? (
            <span className="wkf-live">
              <i aria-hidden="true" /> Live
            </span>
          ) : null}
        </header>
        <div className="aur-card-body">
          <Handoffs list={data.handoffs ?? []} onOpenWorkflow={onOpenWorkflow} />
        </div>
      </section>

      <section className="wfb-crew" aria-label="The AI workforce the NOC works with">
        {crew.map((a) => (
          <AgentCard key={a.ref} a={a} onOpenWorkflow={onOpenWorkflow} onDecided={load} />
        ))}
      </section>

      <div className="wfb-bottom">
        <section className="aur-card wfb-results" aria-labelledby="wfb-results-h">
          <header className="aur-card-head">
            <Sparkles size={16} aria-hidden="true" />
            <div>
              <h2 id="wfb-results-h">What the AI workforce delivered today</h2>
              <div className="aur-card-sub">The latest outcomes, in plain words</div>
            </div>
            {onNavigate ? (
              <div className="aur-actions">
                <button type="button" className="aur-btn is-ghost is-small" onClick={() => onNavigate("noc", "handover")}>
                  <Users size={13} aria-hidden="true" /> Shift handover
                </button>
              </div>
            ) : null}
          </header>
          <div className="aur-card-body">
            {data.outcomes?.length ? (
              <ul className="wfb-results-list">
                {data.outcomes.map((o) => (
                  <li key={o.missionId}>
                    <CircleCheck size={15} aria-hidden="true" />
                    <span>{o.text}</span>
                    <time dateTime={o.at}>{dohaTime(o.at)}</time>
                    {onOpenWorkflow ? (
                      <button type="button" className="wkf-link" onClick={() => onOpenWorkflow(o.missionId)} aria-label={`Open mission ${o.missionId}`}>
                        Open <ArrowUpRight size={12} aria-hidden="true" />
                      </button>
                    ) : null}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="aur-empty">No mission completed yet today. Hand an alarm, a degrading fibre or a conflict on the change calendar to the agents and the outcome appears here.</p>
            )}
          </div>
        </section>
        <WorkforceToday area="noc" compact onOpenWorkflow={onOpenWorkflow} onNavigate={onNavigate} title="Handed over from the NOC's consoles today" />
      </div>
    </div>
  );
}
