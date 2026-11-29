// Human in the loop's shared pieces: the live data (one poll, refreshed by the server's events), channel and kind icons,
// the actions on an item, the AI command center's "Waiting for a person" panel and the strip on an email's details.
import { useCallback, useState } from "react";
import { ArrowRight, BellRing, Bot, CheckCircle2, CircleDashed, CircleX, Hand, LoaderCircle, Mail, MessageCircle, Phone, ShieldCheck, Smartphone, UserCheck, Workflow, Zap } from "lucide-react";
import { api } from "../../api.js";
import { can, useAccess } from "../access/accessStore.js";
import { useAgentic } from "../agentic/agenticKit.jsx";
import TeamsMark from "../teams/TeamsMark.jsx";
import "./humanloop.css";

/** What waits for a person, the rules and the channels: loaded once a page needs them, again on the server's events. */
export function useHumanLoop(every = 15_000) {
  const load = useCallback(() => api.humanLoop(), []);
  return useAgentic("humanloop", load, { every });
}

export const STATUS_TONE = { waiting: "warn", taken: "info", handing: "info", handed: "ok", resolved: "muted" };
export const KIND_LABEL = { email: "Email", approval: "Approval", mission: "Mission" };
export const CHANNEL_LABEL = { teams: "Microsoft Teams", email: "Email", sms: "SMS", whatsapp: "WhatsApp", call: "Phone call" };
export const VIA = { teams: "in Microsoft Teams", app: "in the app", email: "by email", phone: "on the phone" };

export function ChannelIcon({ channel, size = 13 }) {
  if (channel === "teams") return <TeamsMark size={size} mono />;
  const Icon = { email: Mail, sms: Smartphone, whatsapp: MessageCircle, call: Phone }[channel] ?? BellRing;
  return <Icon size={size} aria-hidden="true" />;
}

export function KindIcon({ kind, size = 13 }) {
  const Icon = { email: Mail, approval: ShieldCheck, mission: Workflow }[kind] ?? BellRing;
  return <Icon size={size} aria-hidden="true" />;
}

/** An attempt's outcome: reached, failed or still ringing. */
export function AttemptMark({ a }) {
  if (a.pending) return <LoaderCircle size={13} className="spin hl-mark is-live" aria-label="In progress" />;
  if (a.ok) return <CheckCircle2 size={13} className="hl-mark is-ok" aria-label="Reached" />;
  return a.channel ? <CircleX size={13} className="hl-mark is-bad" aria-label="Not reached" /> : <CircleDashed size={13} className="hl-mark is-muted" aria-label="Skipped" />;
}

/** One line on what happens with the item now: next on the ladder, who took it, the agents' work or how it ended. */
export function nowLine(c) {
  if (c.status === "waiting") return c.next ?? "Waiting for a person";
  if (c.status === "taken") return `${c.takenBy} took it ${VIA[c.takenVia] ?? ""} at ${c.takenClock ?? ""}${c.handed?.text ? ` · ${c.handed.text}` : ""}`.trim();
  if (c.status === "handing") return "Handing it to the agents: the AI Orchestrator is planning it";
  if (c.status === "handed") return c.handed?.text ?? "With the agents";
  return c.resolution ?? "Resolved";
}

export const waited = (m) => (m >= 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m} min`);

/**
 * Take it, Let the agents handle it (an email), Resolved and Escalate now: the buttons that apply to the item now, each
 * checked by the server against the person's role. `compact` keeps one row with short labels.
 */
export function CaseActions({ c, onDone, compact = false, withNote = false }) {
  useAccess();
  const [busy, setBusy] = useState(null);
  const [error, setError] = useState(null);
  const [note, setNote] = useState("");
  const act = async (action) => {
    setBusy(action);
    setError(null);
    try {
      await api.humanLoopAct(c.id, action, note);
      setNote("");
      onDone?.();
    } catch (e) {
      if (!e.denied) setError(e.message);
    } finally {
      setBusy(null);
    }
  };
  const take = c.status === "waiting";
  const agents = c.canHandOver && ["waiting", "taken"].includes(c.status);
  const done = ["waiting", "taken"].includes(c.status) && c.kind !== "approval";
  const escalate = c.status === "waiting" && !compact;
  if (!take && !agents && !done) return null;
  const spin = (action, Icon) => (busy === action ? <LoaderCircle size={13} className="spin" aria-hidden="true" /> : <Icon size={13} aria-hidden="true" />);
  return (
    <div className={`hl-actions${compact ? " is-compact" : ""}`}>
      {withNote && agents && <input type="text" className="hl-note-input" maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} placeholder={`What should ${c.agent?.name ?? "the agents"} do? (optional)`} aria-label="Note for the agents" />}
      {take && (
        <button type="button" className="aur-btn is-small" disabled={Boolean(busy) || !can("view.operations")} onClick={() => act("take")}>
          {spin("take", Hand)} {compact ? "Take it" : "I'll take it"}
        </button>
      )}
      {agents && (
        <button type="button" className="aur-btn is-small is-ghost" disabled={Boolean(busy) || !can("missions.start")} onClick={() => act("agents")} title={`${c.agent?.name ?? "The agents"} and the AI Orchestrator plan it and run it as you, within your role`}>
          {spin("agents", Bot)} Let {c.agent?.name ?? "the agents"} handle it
        </button>
      )}
      {done && (
        <button type="button" className="aur-btn is-small is-ghost" disabled={Boolean(busy) || !can("view.operations")} onClick={() => act("done")}>
          {spin("done", CheckCircle2)} Resolved
        </button>
      )}
      {escalate && (
        <button type="button" className="aur-btn is-small is-ghost" disabled={Boolean(busy) || !can("missions.start")} onClick={() => act("escalate")} title="Run the next step of the ladder now">
          {spin("escalate", Zap)} Escalate now
        </button>
      )}
      {error && <span className="hl-error">{error}</span>}
    </div>
  );
}

/**
 * What the ladders did, as operations for the AI command center's feed: each alert (who, how, whether it reached them)
 * and each item taken, handed to the agents or resolved. The agent who raised the item is the actor.
 */
export function loopOps(cases = []) {
  const ops = [];
  for (const c of cases) {
    const base = { kind: "alert", actor: c.agent?.key ?? null, ref: { kind: "humanloop", id: c.id }, workflowId: null };
    for (const a of c.attempts) {
      if (!a.channel) continue;
      const how = CHANNEL_LABEL[a.channel] ?? a.channel;
      const title = a.pending ? `Calling ${a.person.name}: it waits for a person` : a.ok ? (a.reminder ? `Reminded ${a.person.name} by ${how}` : a.channel === "call" ? `Called ${a.person.name}: ${a.detail ?? ""}` : `Alerted ${a.person.name} by ${how}`) : `Could not reach ${a.person.name} by ${how}`;
      ops.push({ ...base, id: `hl:${c.id}:${a.id}`, at: Date.parse(a.at), clock: a.clock, title, detail: a.ok || a.pending ? c.title : `${c.title} · ${a.detail ?? ""}`, status: a.pending ? "running" : "done" });
    }
    for (const t of c.timeline) {
      if (!["taken", "handing", "handed", "resolved", "reopened"].includes(t.type)) continue;
      ops.push({ ...base, id: `hl:${c.id}:${t.type}:${t.at}`, at: Date.parse(t.at), clock: t.clock, title: t.text, detail: c.title, status: "done" });
    }
  }
  return ops.filter((op) => Number.isFinite(op.at));
}

/** The AI command center's panel: what waits for a person now, who has it and what comes next. */
export function WaitingPanel({ data, refresh, onNavigate }) {
  const open = (data?.cases ?? []).filter((c) => ["waiting", "taken", "handing"].includes(c.status));
  const go = (section) => onNavigate?.("humanloop", section);
  return (
    <section className="cc-hl" aria-label="Waiting for a person">
      <header className="cc-hl-head">
        <h3 className="cc-h3">
          <UserCheck size={15} aria-hidden="true" /> Waiting for a person
        </h3>
        {data && (
          <span className={`chip chip-${data.stats.waiting ? "warn" : "ok"}`}>
            {data.stats.waiting ? `${data.stats.waiting} waiting` : "Nothing waiting"}
            {data.stats.withPeople ? ` · ${data.stats.withPeople} with people` : ""}
          </span>
        )}
        <button type="button" className="link-button" onClick={() => go("queue")}>
          Human in the loop <ArrowRight size={12} aria-hidden="true" />
        </button>
      </header>
      {!data ? (
        <p className="cc-empty">Loading…</p>
      ) : open.length ? (
        <ol className="cc-hl-list">
          {open.slice(0, 4).map((c) => (
            <li key={c.id} className={`is-${c.status}`}>
              <button type="button" className="cc-hl-item" onClick={() => go(`case:${c.id}`)} title="Open it in Human in the loop">
                <span className={`hl-kind is-${c.kind}`}>
                  <KindIcon kind={c.kind} size={12} /> {KIND_LABEL[c.kind]}
                </span>
                <span className="cc-hl-title">{c.title}</span>
                <span className="cc-hl-now">
                  {waited(c.minutes)} · {nowLine(c)}
                </span>
              </button>
              <CaseActions c={c} compact onDone={refresh} />
            </li>
          ))}
        </ol>
      ) : (
        <p className="cc-empty">Nothing waits for a person. Anything that does reaches its named person on Teams, email, SMS or a phone call.</p>
      )}
    </section>
  );
}

/** On an email's details: whether it waits for a person, who was alerted, who took it, and the buttons. */
export function SourceStrip({ type, id, onNavigate }) {
  const { data, refresh } = useHumanLoop(10_000);
  const c = (data?.cases ?? []).find((x) => x.source.type === type && x.source.id === id);
  if (!c) return null;
  const reached = [...new Map(c.attempts.filter((a) => a.ok).map((a) => [`${a.person.name}|${a.channel}`, a])).values()].slice(-4);
  return (
    <section className={`hl-strip is-${c.status}`} aria-label="Human in the loop">
      <header>
        <UserCheck size={14} aria-hidden="true" />
        <b>Who has it</b>
        <span className={`chip chip-${STATUS_TONE[c.status]}`}>{c.statusLabel}</span>
        {onNavigate && (
          <button type="button" className="link-button" onClick={() => onNavigate("humanloop", `case:${c.id}`)}>
            {c.id} <ArrowRight size={11} aria-hidden="true" />
          </button>
        )}
      </header>
      <p>{nowLine(c)}</p>
      {reached.length > 0 && (
        <ul className="hl-reached">
          {reached.map((a) => (
            <li key={a.id}>
              <ChannelIcon channel={a.channel} size={12} /> {a.person.name} <small>{a.clock}</small>
            </li>
          ))}
        </ul>
      )}
      <CaseActions c={c} onDone={refresh} withNote />
    </section>
  );
}
