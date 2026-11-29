import { useEffect, useRef, useState } from "react";
import { BedDouble, CalendarCheck, Check, Database, LoaderCircle, MessageSquareText, Receipt, ScanFace, TriangleAlert, User, Workflow, Zap } from "lucide-react";
import { bill, duration, money, nights, shortDate, stayLabel } from "../../format.js";
import { actorsFor, agentOf, TYPE_ICON } from "../team.js";
import { actionDetail, actionTitle, TOOL_META } from "./shared.js";

const offset = (live, at) => (live.connectedAt ? duration(Math.max(0, Math.round((new Date(at) - live.connectedAt) / 1000))) : "");
const partyLabel = (live) =>
  live.counterpart
    ? `${live.counterpart}${live.transport === "simulated" ? " · practice call (AI)" : live.standIn ? " · AI stand-in" : ""}`
    : `${live.guestName ?? (live.inbound ? "Caller" : "Visitor")}${live.standIn ? " · AI guest" : ""}`;
const speakerLabel = (live, line, agentName) =>
  line.role === "agent" ? `${live.agentName ?? agentName} · AI` : line.role === "participant" ? `${line.speaker ?? live.partner?.name} · ${live.partner?.organisation ?? "added to the call"}` : partyLabel(live);

export function TranscriptPanel({ live, config }) {
  const list = useRef(null);
  const lines = live?.transcript.filter((line) => line.text || !line.final) ?? [];
  // Block body on purpose (an expression body would return a value React treats as cleanup).
  useEffect(() => {
    if (list.current) list.current.scrollTop = list.current.scrollHeight;
  }, [lines.length, lines.at(-1)?.text]);

  return (
    <section className="panel transcript-panel" aria-label="Live transcript">
      <header className="panel-head">
        <MessageSquareText size={16} aria-hidden="true" /> Live transcript
        <span className="panel-sub">{lines.length ? `${lines.length} turns` : "English · العربية"}</span>
      </header>
      <ol ref={list} className="bubbles">
        {lines.length === 0 && <li className="panel-empty">Every word is transcribed here in real time, then saved with the recording.</li>}
        {lines.map((line) => (
          <li key={line.id} className={`bubble bubble-${line.role}`}>
            <div className="bubble-meta">
              <span>{speakerLabel(live, line, config.agentName)}</span>
              <time>{offset(live, line.at)}</time>
            </div>
            <p dir="auto" data-raw>
              {line.text || (
                <span className="typing" aria-label="speaking">
                  <i />
                  <i />
                  <i />
                </span>
              )}
            </p>
          </li>
        ))}
      </ol>
    </section>
  );
}

export function ActionsFeed({ live }) {
  const actions = live?.actions ?? [];
  const list = useRef(null);
  useEffect(() => {
    if (list.current) list.current.scrollTop = list.current.scrollHeight;
  }, [actions.length]);
  return (
    <section className="panel actions-panel" aria-label="Agent actions">
      <header className="panel-head">
        <Workflow size={16} aria-hidden="true" /> Agent actions
        <span className="panel-sub">{actions.length ? `${actions.length} action${actions.length === 1 ? "" : "s"}` : "as they happen"}</span>
      </header>
      <ol ref={list} className="actions">
        {actions.length === 0 && <li className="panel-empty">Everything the agent looks up, books, records or hands over appears here as it happens.</li>}
        {actions.map((action) => {
          const Icon = TOOL_META[action.name]?.icon ?? Zap;
          const detail = actionDetail(action);
          return (
            <li key={action.id} className={`action action-${action.status}${action.crm ? " action-write" : ""}`}>
              <span className="action-icon">
                <Icon size={16} aria-hidden="true" />
              </span>
              <div className="action-body">
                <div className="action-label">{actionTitle(action)}</div>
                {detail && <div className="action-detail">{detail}</div>}
                {action.crm && (
                  <span className="write-badge">
                    <Database size={12} aria-hidden="true" /> {live.channel === "agent" ? "Records updated" : "Booking system updated"}
                  </span>
                )}
                {action.handoff && (
                  <span className="write-badge handoff-badge">
                    <Workflow size={12} aria-hidden="true" /> Multi-agent hand-off
                  </span>
                )}
              </div>
              <span className="action-state" aria-label={action.status}>
                {action.status === "running" ? <LoaderCircle size={16} className="spin" /> : action.status === "error" ? <TriangleAlert size={16} /> : <Check size={16} />}
              </span>
            </li>
          );
        })}
      </ol>
    </section>
  );
}

// Highlights the card for a moment whenever the booking record changes during the conversation.
function useFlash(revision) {
  const [flash, setFlash] = useState(false);
  const last = useRef(revision);
  useEffect(() => {
    if (revision === last.current) return;
    last.current = revision;
    setFlash(true);
    const timer = setTimeout(() => setFlash(false), 1600);
    return () => clearTimeout(timer);
  }, [revision]);
  return flash;
}

export function GuestFocus({ live, guests, config }) {
  const guest = live?.guestId ? guests.find((g) => g.id === live.guestId) : null;
  const flash = useFlash(guest ? `${guest.id}:${guest.revision}` : null);

  if (!guest) {
    const waiting = live && live.status !== "ended";
    return (
      <section className={`panel focus-panel${waiting ? " is-scanning" : ""}`} aria-label="Guest in focus">
        <header className="panel-head">
          <ScanFace size={16} aria-hidden="true" /> Guest in focus
        </header>
        <div className="focus-empty">
          <span className="scan-ring" aria-hidden="true">
            <User size={22} />
          </span>
          <p>{waiting ? "Listening for a name or booking reference…" : "When the agent recognises a guest, their live booking-system record appears here."}</p>
        </div>
      </section>
    );
  }

  const b = guest.booking;
  const money$ = (amount) => money(amount, b.currency);
  const account = bill(guest);
  const upcoming = (guest.reservations ?? []).filter((r) => r.date >= config.today).sort((x, y) => `${x.date}${x.time}`.localeCompare(`${y.date}${y.time}`));
  const stay = stayLabel(b, config.today);

  return (
    <section className={`panel focus-panel${flash ? " flash" : ""}`} aria-label="Guest in focus">
      <header className="panel-head">
        <ScanFace size={16} aria-hidden="true" /> Guest in focus
        <span className={`chip chip-${stay.tone}`}>{stay.text}</span>
      </header>
      <div className="focus-grid">
        <div className="focus-id">
          <span className="guest-pill">{guest.fullName}</span>
          <div className="focus-meta">
            <span className={`tier tier-${guest.loyalty.tier.toLowerCase()}`}>{guest.loyalty.tier}</span>
            <span>{b.confirmation}</span>
          </div>
        </div>
        <div className="focus-stat">
          <BedDouble size={16} aria-hidden="true" />
          <div>
            <strong>{b.roomType}</strong>
            <span>
              {shortDate(b.checkIn)} – {shortDate(b.checkOut)} · {nights(b)} nights
            </span>
          </div>
        </div>
        <div className="focus-stat">
          <Receipt size={16} aria-hidden="true" />
          <div>
            <strong>{account.balance > 0 ? `${money$(account.balance)} due` : account.paid > account.total ? `${money$(account.paid - account.total)} deposit held` : "Nothing due"}</strong>
            <span>
              {money$(account.total)} charged · {money$(account.paid)} paid
            </span>
          </div>
        </div>
        <div className="focus-stat">
          <CalendarCheck size={16} aria-hidden="true" />
          <div>
            <strong>{upcoming.length ? `${upcoming.length} upcoming` : "No reservations"}</strong>
            <span>{upcoming[0] ? `${upcoming[0].venue} · ${shortDate(upcoming[0].date)} ${upcoming[0].time}` : "Dining, spa & transfers"}</span>
          </div>
        </div>
      </div>
    </section>
  );
}

/** During an agent call: the mission the call is part of, and how far the relay has come. */
export function MissionFocus({ live, workflow, team }) {
  const flash = useFlash(`${workflow.id}:${workflow.updatedAt}`);
  const actors = actorsFor(team);
  const lead = agentOf(team, workflow.lead);
  const Icon = TYPE_ICON[workflow.type] ?? Workflow;
  const done = workflow.steps.filter((s) => s.status === "done").length;
  return (
    <section className={`panel focus-panel mission-focus${flash ? " flash" : ""}`} aria-label="Mission in focus">
      <header className="panel-head">
        <Workflow size={16} aria-hidden="true" /> Mission in focus
        <span className="chip chip-info">
          {done}/{workflow.steps.length} steps
        </span>
      </header>
      <div className="mission-focus-body">
        <div className="mission-focus-id">
          <span className={`mission-focus-icon tone-${lead?.tone ?? "blue"}`}>
            <Icon size={18} aria-hidden="true" />
          </span>
          <div>
            <strong>{workflow.title}</strong>
            <span>
              {workflow.id} · led by {lead?.name} ({lead?.department}) · {live.counterpart}, {live.counterpartRole}
            </span>
          </div>
        </div>
        <ol className="mission-track" aria-label="Steps">
          {workflow.steps.map((step) => (
            <li key={step.key} className={`track-${step.status} tone-${actors[step.actor]?.tone ?? "slate"}`} title={`${actors[step.actor]?.name ?? step.actor}: ${step.title}${step.detail ? ` · ${step.detail}` : ""}`}>
              <i />
              <span>{actors[step.actor]?.name ?? step.actor}</span>
            </li>
          ))}
        </ol>
        <div className="mission-focus-status">{workflow.statusText}</div>
      </div>
    </section>
  );
}
