// One mission as the AI workforce card shows it: who leads it and how far it is, the cast, the value, what waits for a
// person (approve or decline right here) and the live steps with who acts on each.
import { useState } from "react";
import { ArrowUpRight, Ban, Check, ChevronDown, CircleCheck, CircleMinus, Hourglass, LoaderCircle, MessageSquareText, Timer, TriangleAlert, Workflow, X } from "lucide-react";
import { decide } from "./workforceApi.js";
import { CastStrip, orgShort } from "./CastStrip.jsx";
import { clock, Face, FINAL, money, OrgMark, PersonMark, resolveAgent, roleOf, since, statusOf, useTick, valueParts } from "./workforceKit.jsx";
import "./workforce.css";

const NODE = { done: Check, running: LoaderCircle, waiting: Hourglass, failed: X, skipped: CircleMinus };
const STATUS_WORD = { done: "Done", running: "Under way", waiting: "Waiting", failed: "Did not go through", skipped: "Skipped", pending: "Next" };

function ActorMark({ actor }) {
  if (actor.kind === "agent") return <Face agent={actor.key ? { key: actor.key, name: actor.name, title: actor.title, portrait: actor.portrait } : actor.name} size="xs" />;
  if (actor.kind === "person") return <PersonMark name={actor.name} size="xs" />;
  if (actor.kind === "partner" || actor.kind === "customer") return <OrgMark org={actor.org ?? actor.name} kind={actor.kind} size="xs" />;
  return (
    <span className="wkf-face is-xs is-system" aria-hidden="true">
      {actor.name === "The clock" ? <Timer size={12} /> : <Workflow size={12} />}
    </span>
  );
}

function actorLine(actor) {
  const via = actor.via?.name ? resolveAgent(actor.via) : null;
  if (actor.kind === "agent") return `${actor.name} · ${roleOf(actor)}${actor.note ? ` · ${actor.note}` : ""}`;
  if (actor.kind === "person") return [actor.name, actor.role].filter(Boolean).join(", ") + (via ? ` · with ${via.name}` : "");
  if (actor.kind === "partner") return `${orgShort(actor.org ?? actor.name)}${actor.org && actor.name !== actor.org ? ` · ${actor.name}` : ""}${via ? ` · asked by ${via.name}` : ""}`;
  if (actor.kind === "customer") return `${orgShort(actor.org ?? actor.name)}${actor.org && actor.name !== actor.org ? ` · ${actor.name}` : ""}${via ? ` · by ${via.name}` : ""}`;
  return actor.name;
}

function Step({ step, current }) {
  const Icon = NODE[step.status] ?? null;
  return (
    <li className={`wkf-step is-${step.status}${step.planned ? " is-planned" : ""}${current ? " is-current" : ""} is-${step.actor.kind}`}>
      <span className="wkf-node" aria-hidden="true">
        {Icon ? <Icon size={12} strokeWidth={2.6} className={step.status === "running" ? "wkf-spin" : undefined} /> : <i />}
      </span>
      <span className="wkf-step-who">
        <ActorMark actor={step.actor} />
      </span>
      <div className="wkf-step-body">
        <div className="wkf-step-title">
          <span className="wkf-sr">{STATUS_WORD[step.status] ?? step.status}: </span>
          <b>{step.title}</b>
          {step.planned ? <span className="wkf-tag">Next</span> : null}
        </div>
        <div className="wkf-step-meta">
          <span className={`wkf-kind is-${step.actor.kind}`}>{step.actor.kind === "agent" ? "AI agent" : step.actor.kind === "customer" ? "Client" : step.actor.kind === "partner" ? "Partner" : step.actor.kind === "person" ? "Person" : "Plan"}</span>
          <span className="wkf-step-actor">{actorLine(step.actor)}</span>
        </div>
        {step.detail && !step.planned ? <p className="wkf-step-detail">{step.detail}</p> : null}
      </div>
      <time className="wkf-step-time" dateTime={step.at ?? undefined}>
        {step.at ? clock(step.at) : ""}
      </time>
    </li>
  );
}

/** The value a mission delivered (or is expected to). */
export function ValueStrip({ value, compact = false }) {
  const parts = valueParts(value);
  if (!parts.length) return null;
  return (
    <div className={`wkf-value${value.estimate ? " is-estimate" : ""}${compact ? " is-compact" : ""}`}>
      <span className="wkf-value-label">{value.estimate ? "Expected" : "Delivered"}</span>
      {parts.slice(0, compact ? 2 : 5).map((p) => (
        <span key={p.key} className={`wkf-value-part is-${p.key}`}>
          <b>{p.text}</b> {p.label}
        </span>
      ))}
    </div>
  );
}

/** Something the mission waits for: a person's approval or task (decided here), a partner's agent or a client. */
export function WaitingCard({ mission, wait, onDecided = null }) {
  const [busy, setBusy] = useState(null);
  const [error, setError] = useState(null);
  const [noting, setNoting] = useState(false);
  const [note, setNote] = useState("");
  const task = wait.kind === "person";
  const act = async (action) => {
    setBusy(action);
    setError(null);
    try {
      await decide(mission.id, action, note.trim(), { requestId: wait.requestId, via: wait.via });
      onDecided?.();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(null);
    }
  };
  return (
    <div className={`wkf-wait is-${wait.kind}${wait.actions ? " has-actions" : ""}`} role="group" aria-label={`Waiting for ${wait.who}`}>
      <span className="wkf-wait-icon" aria-hidden="true">
        {wait.actions ? <Hourglass size={16} /> : <LoaderCircle size={16} className="wkf-spin" />}
      </span>
      <div className="wkf-wait-body">
        <span className="wkf-wait-who">
          Waiting for <b>{wait.who}</b>
          {wait.since ? <span className="aur-muted"> · {since(wait.since)}</span> : null}
          {wait.due ? <span className="aur-muted"> · needed by {wait.due}</span> : null}
        </span>
        <p className="wkf-wait-what">{wait.title}</p>
        {wait.amountQar ? <span className="wkf-amount">{money(wait.amountQar)}</span> : null}
        {noting ? (
          <label className="wkf-note">
            <span className="wkf-sr">A note for the agents</span>
            <input type="text" value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} placeholder={task ? "What should the team know? (optional)" : "A reason or a condition (optional)"} />
          </label>
        ) : null}
        {error ? (
          <p className="wkf-wait-error" role="alert">
            <TriangleAlert size={13} aria-hidden="true" /> {error}
          </p>
        ) : null}
      </div>
      {wait.actions ? (
        <div className="wkf-wait-actions">
          <button type="button" className="aur-btn is-small wkf-approve" onClick={() => act(wait.actions.approve)} disabled={Boolean(busy)} aria-busy={busy === wait.actions.approve}>
            {busy === wait.actions.approve ? <LoaderCircle size={14} className="wkf-spin" aria-hidden="true" /> : <Check size={14} aria-hidden="true" />}
            {task ? "Mark done" : "Approve"}
          </button>
          <button type="button" className="aur-btn is-ghost is-small wkf-decline" onClick={() => act(wait.actions.decline)} disabled={Boolean(busy)} aria-busy={busy === wait.actions.decline}>
            {busy === wait.actions.decline ? <LoaderCircle size={14} className="wkf-spin" aria-hidden="true" /> : <Ban size={14} aria-hidden="true" />}
            {task ? "Can't do it" : "Decline"}
          </button>
          <button type="button" className="wkf-link" onClick={() => setNoting((v) => !v)} aria-expanded={noting}>
            <MessageSquareText size={13} aria-hidden="true" /> Note
          </button>
        </div>
      ) : (
        <span className="wkf-wait-live">{wait.kind === "partner" ? "Their agent is answering" : wait.kind === "customer" ? "With the client" : "In hand"}</span>
      )}
    </div>
  );
}

/**
 * <MissionView mission={MissionCard} onOpenWorkflow={(id) => …} compact onChanged={reload} />: one mission, live.
 * `compact` shows the current step and what comes next, with the full timeline a click away.
 */
export function MissionView({ mission, onOpenWorkflow = null, compact = false, onChanged = null }) {
  const [all, setAll] = useState(false);
  const live = !FINAL.has(mission.status) && mission.status !== "needs_attention";
  useTick(live, 30_000);
  const status = statusOf(mission);
  const steps = mission.steps ?? [];
  const currentKey = mission.current?.key ?? null;
  const at = steps.findIndex((s) => s.key === currentKey);
  const nextIndex = steps.findIndex((s) => s.planned);
  const focus = at >= 0 ? at : nextIndex >= 0 ? nextIndex : Math.max(0, steps.length - 1);
  const shown = compact && !all ? steps.slice(Math.max(0, focus - 1), focus + 2) : steps;
  const done = steps.filter((s) => ["done", "skipped", "failed"].includes(s.status) && !s.planned).length;
  const share = steps.length ? Math.round((done / steps.length) * 100) : 0;
  const lead = resolveAgent(mission.lead);
  const waits = mission.waiting ?? [];
  return (
    <article className={`wkf-mission is-${status.tone}${compact ? " is-compact" : ""}${live ? " is-live" : ""}`} aria-label={`Mission: ${mission.title}`}>
      <header className="wkf-mission-head">
        <Face agent={lead} size="lg" live={live} />
        <div className="wkf-mission-main">
          <div className="wkf-mission-kicker">
            <span className={`wkf-status is-${status.tone}`}>
              {status.tone === "ok" ? <CircleCheck size={13} aria-hidden="true" /> : status.tone === "bad" ? <TriangleAlert size={13} aria-hidden="true" /> : status.tone === "warn" ? <Hourglass size={13} aria-hidden="true" /> : <i className="wkf-dot" aria-hidden="true" />}
              {status.label}
            </span>
            <span className="wkf-mission-by">
              {lead?.name} leads · {mission.startedBy ? `handed over by ${mission.startedBy} ` : "started "}
              {clock(mission.startedAt)}
            </span>
          </div>
          <h3 className="wkf-mission-title">{mission.title}</h3>
          {live && (mission.current?.title || mission.statusText) ? (
            <p className="wkf-mission-now">
              <span className="wkf-now-tag">Now</span> {mission.current?.title ?? mission.statusText}
            </p>
          ) : null}
        </div>
        {onOpenWorkflow ? (
          <button type="button" className="aur-btn is-ghost is-small wkf-open" onClick={() => onOpenWorkflow(mission.id)} aria-label={`Open mission ${mission.id}`}>
            Open <ArrowUpRight size={14} aria-hidden="true" />
          </button>
        ) : null}
      </header>
      <div className="wkf-progress" role="progressbar" aria-label="Steps done" aria-valuemin={0} aria-valuemax={steps.length} aria-valuenow={done}>
        <span style={{ width: `${share}%` }} />
      </div>
      <CastStrip cast={mission.cast} compact={compact} />
      {mission.value ? <ValueStrip value={mission.value} compact={compact} /> : null}
      {waits.length ? (
        <div className="wkf-waits">
          {waits.map((w) => (
            <WaitingCard key={`${w.requestId ?? w.stepKey}-${w.kind}`} mission={mission} wait={w} onDecided={onChanged} />
          ))}
        </div>
      ) : null}
      <ol className="wkf-steps" aria-label="Steps">
        {shown.map((s) => (
          <Step key={s.key} step={s} current={s.key === currentKey} />
        ))}
      </ol>
      {compact && steps.length > shown.length ? (
        <button type="button" className="wkf-link wkf-all" onClick={() => setAll(true)} aria-expanded={false}>
          All {steps.length} steps <ChevronDown size={13} aria-hidden="true" />
        </button>
      ) : null}
      {mission.outcome ? (
        <p className={`wkf-outcome is-${status.tone}`}>
          {status.tone === "ok" ? <CircleCheck size={15} aria-hidden="true" /> : <TriangleAlert size={15} aria-hidden="true" />}
          <span>{mission.outcome}</span>
        </p>
      ) : null}
    </article>
  );
}

export default MissionView;
