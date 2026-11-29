import { useEffect, useRef, useState } from "react";
import {
  ArrowRight,
  AudioLines,
  Check,
  Clapperboard,
  Database,
  Disc,
  FileText,
  Hand,
  IdCard,
  KeyRound,
  LoaderCircle,
  Maximize,
  Mic,
  MicOff,
  Minimize,
  PhoneCall,
  PhoneOff,
  PhoneOutgoing,
  ScanFace,
  Sparkles,
  Square,
  TriangleAlert,
  UserPlus,
  Workflow,
} from "lucide-react";
import { duration, formatPhone } from "../../format.js";
import { useBranding, watermark } from "../../branding.jsx";
import { isActive } from "../../call/liveReducer.js";
import Avatar, { agentLook, personLook } from "../Avatar.jsx";
import ScenarioScript from "../scenarios/ScenarioScript.jsx";
import PassportScan from "../checkin/PassportScan.jsx";
import { actorsFor, agentOf, answerMode, contactName } from "../team.js";
import { elapsed, useCountdown, useLevelVars, useSecondsUntil, useTicker } from "./shared.js";
import { agentLine } from "../agentIdentity.js";
import { useAccess } from "../access/accessStore.js";
import { useSetting } from "../shell/settingsStore.js";

// Opens one of the AI Orchestrator's conversations (it keeps the open one in the session).
const openThread = (threadId, navigate) => {
  sessionStorage.setItem("orc.thread", threadId);
  navigate?.("orchestrator");
};

const HINTS = ["What's on my bill so far?", "Book a table for two tonight", "Any spa slots tomorrow?", "Can I upgrade my room?", "Extend my stay by a night", "هل الإفطار مشمول؟"];

const PHONE_STATUS = { preparing: "Preparing the call…", dialing: "Dialling…", ringing: "Ringing…", live: "Connected", ending: "Ending call…", ended: "Call ended" };

const RECORDING_TEXT = { idle: "not started", recording: "recording…", saving: "saving…", uploading: "uploading…", saved: "saved", failed: "not saved" };

export const onStage = (live, mode) => Boolean(live && (live.channel === mode || (mode === "phone" && live.channel === "agent")));
const otherParty = (live) => live.counterpart ?? live.guestName ?? "Visitor";
// The partner an agent adds to a live call (ACS add participant), once the agent has asked for them.
export const PARTNER_STATE = { adding: "adding…", ringing: "ringing…", connected: "on the call", left: "left the call", failed: "did not join" };
const partnerShown = (live) => Boolean(live?.partner && PARTNER_STATE[live.partner.state]);
const threeWay = (live) => live?.partner?.state === "connected";
// Mission states where the chain pauses for a person (or is done), so the studio offers to open the mission.
const SETTLED = new Set(["completed", "awaiting_approval", "needs_attention", "rejected", "failed", "cancelled"]);

function useFullscreen(targetRef) {
  const [full, setFull] = useState(false);
  useEffect(() => {
    const onChange = () => setFull(document.fullscreenElement === targetRef.current);
    document.addEventListener("fullscreenchange", onChange);
    return () => document.removeEventListener("fullscreenchange", onChange);
  }, [targetRef]);
  const toggle = () => {
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    else targetRef.current?.requestFullscreen().catch(() => {});
  };
  return [full, toggle];
}

function Captions({ live, agentName }) {
  const lines = live.transcript.filter((line) => line.text).slice(-2);
  return (
    <div className="captions" aria-live="polite">
      {lines.map((line) => (
        <p key={line.id} className={`caption caption-${line.role}`} dir="auto">
          <span className="caption-who">{line.role === "agent" ? (live.agentName ?? agentName) : (line.speaker ?? otherParty(live)).split(" ").slice(-3).join(" ")}</span>
          <span data-raw>{line.text}</span>
        </p>
      ))}
    </div>
  );
}

function Hud({ live, mode, fullscreen, onFullscreen }) {
  const channel =
    live?.channel === "agent"
      ? `AI agent call · ${live.transport === "simulated" ? "practice call: an AI plays the other side" : live.standIn ? "rehearsal: an AI plays the other side" : "phone call"}${threeWay(live) ? " · three-way call" : ""}`
      : mode === "concierge"
        ? "AI concierge · live"
        : live?.standIn
          ? "AI rehearsal · an AI voice plays the guest"
          : live?.inbound
            ? "Incoming call to the hotel"
            : "Phone call";
  return (
    <div className="hud">
      <div className="hud-left">
        {live?.recording === "recording" && (
          <span className="rec">
            <i aria-hidden="true" />
            REC
          </span>
        )}
        {live?.connectedAt && <span className="hud-timer">{duration(elapsed(live))}</span>}
        <span className="hud-channel">{channel}</span>
      </div>
      <div className="hud-right">
        {onStage(live, mode) &&
          (live.channel === "agent" ? (
            <span className={`guest-pill guest-pill-persona tone-${live.agentTone ?? "teal"}`}>
              <PhoneCall size={15} aria-hidden="true" /> {live.counterpart}
              {threeWay(live) && ` + ${live.partner.name.split(" ")[0]}`}
            </span>
          ) : live.guestName ? (
            <span className="guest-pill">{live.guestName}</span>
          ) : (
            <span className="guest-pill guest-pill-pending">
              <ScanFace size={15} aria-hidden="true" /> {live.inbound ? "Identifying the caller…" : "Identifying visitor…"}
            </span>
          ))}
        <button type="button" className="hud-button" onClick={onFullscreen} aria-label={fullscreen ? "Exit presentation mode" : "Presentation mode"} title={fullscreen ? "Exit presentation mode" : "Presentation mode"}>
          {fullscreen ? <Minimize size={16} /> : <Maximize size={16} />}
        </button>
      </div>
    </div>
  );
}

function Attract({ config, guests, onStart, onCheckin, disabled }) {
  const [identify, setIdentify] = useState("");
  const edition = config.industry?.id ?? "hospitality";
  // Admin › Live studio: the words and choices of this edition's avatar (server/live-studio.js), the defaults until read.
  const words = useSetting(edition === "hospitality" ? "studio.hotel" : edition === "telecom" ? "studio.telecom" : "studio.kit");
  const staff = config.studio?.mode === "staff";
  const { me } = useAccess();
  const recognisable = guests.filter((g) => g.booking.status !== "CheckedOut");
  const recognition = !staff && (words?.recognition ?? true);
  const hints = words?.hints ?? (edition === "hospitality" ? HINTS : []);
  const colleague = me?.account?.kind === "person" ? me.account.name : (me?.identity?.name ?? null);
  return (
    <div className="attract">
      <span className="attract-badge">
        <ScanFace size={15} aria-hidden="true" /> {words?.badge ?? (staff ? "Walk-up AI assistant" : "Walk-up AI concierge")}
      </span>
      <h1>
        Hello{staff && colleague ? ` ${colleague.split(" ")[0]}` : ""}, I'm <span className="grad-text">{config.agentName}</span>.
      </h1>
      <p className="attract-lead">{words?.lead ?? "Talk to me like you would to our concierge: your booking, your bill, dining, spa, transfers or the best of Doha. In English or Arabic."}</p>
      {hints.length > 0 && (
        <div className="hints" aria-label="Things to ask">
          {hints.map((hint) => (
            <span key={hint} className="hint" dir="auto">
              “{hint}”
            </span>
          ))}
        </div>
      )}
      <div className="attract-actions">
        {recognition && (
          <label className="identify">
            <span>
              <KeyRound size={14} aria-hidden="true" /> Guest recognition
            </span>
            <select value={identify} onChange={(e) => setIdentify(e.target.value)}>
              <option value="">Ask by voice (name or booking reference)</option>
              {recognisable.map((g) => (
                <option key={g.id} value={g.id}>
                  Key card tap · {g.fullName}
                </option>
              ))}
            </select>
          </label>
        )}
        {staff && colleague && (
          <span className="identify identify-staff">
            <span>
              <KeyRound size={14} aria-hidden="true" /> Signed in
            </span>
            <strong>{colleague}</strong>
          </span>
        )}
        <button type="button" className="btn-hero" disabled={disabled} onClick={() => onStart(recognition ? identify || null : null)} data-perm="calls.place">
          <Mic size={20} aria-hidden="true" /> Start conversation
        </button>
        {config.checkin?.available && (
          <button type="button" className="btn-checkin" disabled={disabled} onClick={onCheckin}>
            <IdCard size={19} aria-hidden="true" /> Self check-in with your passport
          </button>
        )}
      </div>
      <p className="attract-foot">
        {staff
          ? "Recorded, transcribed and summarised by AI · it reads the live records and Dynamics 365; anything to do becomes a plan in the AI Orchestrator for you to confirm"
          : `Recorded, transcribed and summarised by AI · the visitor is told at the start${config.checkin?.available ? " · passports are read on the spot and never stored" : ""}`}
      </p>
    </div>
  );
}

/** Work staff asked the avatar for: a plan in the AI Orchestrator, to check and confirm there. */
function Plans({ plans, onNavigate }) {
  if (!plans?.length) return null;
  return (
    <div className="stage-plans" role="status">
      {plans.map((p) => (
        <div key={p.threadId} className="stage-plan">
          <Workflow size={16} aria-hidden="true" />
          <span>
            <strong>Planning with the AI Orchestrator</strong>
            <small dir="auto">{p.request}</small>
          </span>
          <button type="button" className="btn-small" onClick={() => openThread(p.threadId, onNavigate)}>
            Open the plan <ArrowRight size={13} aria-hidden="true" />
          </button>
        </div>
      ))}
    </div>
  );
}

function PhoneSetup({ config, team, guests, defaults, onStart, disabled }) {
  const [guestId, setGuestId] = useState(defaults?.guestId ?? guests[0]?.id ?? "");
  const guest = guests.find((g) => g.id === guestId) ?? guests[0];
  const [purpose, setPurpose] = useState(defaults?.purpose ?? guest?.suggestedPurpose ?? "pre_arrival");
  useEffect(() => {
    if (defaults?.guestId) {
      setGuestId(defaults.guestId);
      setPurpose(defaults.purpose);
    }
  }, [defaults]);
  if (!guest) return null;
  const purposes = Object.entries(config.purposes).filter(([key]) => !["concierge", "agent_call", "inbound"].includes(key));
  return (
    <div className="attract phone-setup">
      {team?.agents.length > 0 && (
        <div className="team-lineup" aria-label="The AI agent team">
          {team.agents.map((a) => (
            <span key={a.key} className={`lineup-agent tone-${a.tone}${a.key === "concierge" ? " is-lead" : ""}`} title={agentLine(a)}>
              <Avatar look={agentLook(a)} />
              <small>{a.name}</small>
            </span>
          ))}
        </div>
      )}
      <span className="attract-badge">
        <PhoneOutgoing size={15} aria-hidden="true" /> Outbound AI phone call
      </span>
      <h1>
        <span className="grad-text">{config.agentName}</span> calls your guests.
      </h1>
      <p className="attract-lead">Pre-arrival confirmations, check-in follow-ups, check-out help and feedback, over the real phone network. Everything agreed is written to the booking system during the call.</p>
      <div className="phone-form">
        <label>
          <span>Guest</span>
          <select
            value={guest.id}
            onChange={(e) => {
              setGuestId(e.target.value);
              setPurpose(guests.find((g) => g.id === e.target.value)?.suggestedPurpose ?? purpose);
            }}
          >
            {guests.map((g) => (
              <option key={g.id} value={g.id}>
                {g.fullName} · {formatPhone(g.phone)}
              </option>
            ))}
          </select>
        </label>
        <label>
          <span>Purpose</span>
          <select value={purpose} onChange={(e) => setPurpose(e.target.value)}>
            {purposes.map(([key, label]) => (
              <option key={key} value={key}>
                {label}
                {key === guest.suggestedPurpose ? " (suggested)" : ""}
              </option>
            ))}
          </select>
        </label>
        <button type="button" className="btn-hero" disabled={disabled || !config.hosted} onClick={() => onStart(guest, purpose)} title={config.hosted ? undefined : "Real phone calls need Communication Services (Admin › Communications)"} data-perm="calls.place">
          <PhoneCall size={20} aria-hidden="true" /> Call {guest.firstName}
        </button>
      </div>
      <p className="attract-foot">
        Caller ID {formatPhone(config.callerId)} · recorded, transcribed and summarised by AI
        {config.inbound?.enabled ? ` · ${config.agentName} answers calls to this number around the clock` : ""}
        {config.hosted ? "" : " · real phone calls need Communication Services (Admin › Communications)"}
      </p>
    </div>
  );
}

/** One person on the call: their avatar, name and role. `level` (a CSS variable) makes the speaking ring follow the voice. */
function Party({ kind, look, tone, name, role, tag, talking, level, state = null }) {
  return (
    <div className={`party is-${kind} tone-${tone}${talking ? " is-speaking" : ""}${state ? ` is-${state}` : ""}`} style={{ "--lvl": `var(${level}, 0)` }}>
      <div className="party-face">
        <Avatar look={look} talking={talking} level={level} />
      </div>
      <div className="party-label">
        <span className="party-tag">
          {tag}
          <span className="speaking-bars" aria-hidden="true">
            <i />
            <i />
            <i />
          </span>
        </span>
        <span className="party-name">{name}</span>
        {role && <span className="party-role">{role}</span>}
      </div>
    </div>
  );
}

/** The live call, face to face: the AI agent, the person it talks to and, on a three-way call, the partner it added. */
function CallScene({ live, config, team }) {
  const agentCall = live.channel === "agent";
  const partner = partnerShown(live) ? live.partner : null;
  const agent = agentOf(team, live.agentKey ?? "concierge") ?? { key: live.agentKey ?? "concierge" };
  const counterpart = agentCall ? live.counterpart : (live.guestName ?? (live.inbound ? "Caller" : "Guest"));
  return (
    <div className={`scene${threeWay(live) ? " is-three-way" : ""}`}>
      <div className="scene-row">
        <Party kind="agent" look={agentLook(agent)} tone={live.agentTone ?? agent.tone ?? "blue"} name={live.agentName ?? config.agentName} role={live.agentTitle ?? agent.title} tag="AI agent" talking={live.agentSpeaking} level="--agent" />
        <span className="scene-link" aria-hidden="true">
          <span className="scene-link-icon">
            <AudioLines size={14} />
          </span>
        </span>
        <Party
          kind="person"
          look={personLook(counterpart)}
          tone="amber"
          name={counterpart}
          role={agentCall ? live.counterpartRole : "Hotel guest"}
          tag={live.transport === "simulated" ? "Practice call · AI" : live.standIn ? (agentCall ? "AI stand-in" : "AI guest") : "On the phone"}
          talking={live.guestSpeaking}
          level="--guest"
        />
        {partner && (
          <>
            <span className={`scene-link is-partner is-${partner.state}`} aria-hidden="true">
              <span className="scene-link-icon">
                <UserPlus size={14} />
              </span>
            </span>
            <Party kind="partner" look={personLook(partner.name)} tone="pink" name={partner.name} role={`${partner.organisation} · ${PARTNER_STATE[partner.state]}`} tag="Added to the call" talking={live.partnerSpeaking} level="--guest" state={partner.state} />
          </>
        )}
      </div>
      <div className="orb-meta">
        <div className="orb-status" role="status">
          {threeWay(live) && live.status === "live" ? "Three-way call" : (PHONE_STATUS[live.status] ?? live.status)}
        </div>
        <div className="orb-target">
          {agentCall ? `${live.agentName} calls ${live.counterpart}, ${live.counterpartRole}` : live.guestName} · {live.target}
        </div>
      </div>
    </div>
  );
}

/**
 * The relay after a conversation: the mission this conversation belongs to, with its next call (the app places it after
 * a countdown when auto hand-off is on) or its progress. Calls of other missions are shown by the global call prompt.
 */
function Handoff({ handoff, team, live, onStart, onOpenWorkflow }) {
  const [dismissed, setDismissed] = useState(false);
  const workflow = handoff.workflows[0] ?? null;
  const next = handoff.next;
  const settled = Boolean(workflow && !next && SETTLED.has(workflow.status));
  const callLeft = useSecondsUntil(next && handoff.autoCall ? handoff.dueAt : null);
  const openLeft = useCountdown(Boolean(settled && handoff.autoOpen && live.channel === "agent" && !dismissed), 6, () => onOpenWorkflow(workflow.id));
  if (dismissed || (!next && !workflow)) return null;

  if (next) {
    const from = agentOf(team, live.agentKey ?? "concierge");
    const to = agentOf(team, next.call.agent);
    const contact = contactName(team, next.workflow, next.call.contact);
    return (
      <div className="handoff">
        <div className="handoff-agents" aria-hidden="true">
          {from && from.key !== to?.key && (
            <>
              <span className={`handoff-node tone-${from.tone}`}>
                <Avatar look={agentLook(from)} /> {from.name}
              </span>
              <ArrowRight size={16} />
            </>
          )}
          <span className={`handoff-node tone-${to?.tone ?? "teal"}`}>
            {to && <Avatar look={agentLook(to)} />} {to?.name}
          </span>
          <ArrowRight size={16} />
          <span className="handoff-node tone-amber">
            <Avatar look={personLook(contact)} /> {contact}
          </span>
        </div>
        <div className="handoff-text">
          <strong>
            Hand-off: {next.call.title}
          </strong>
          <span>
            {next.workflow.title} · {answerMode(team, next.call, handoff.mode) === "ai" ? "an AI stand-in answers (rehearsal)" : "their real phone rings"}
          </span>
        </div>
        <div className="handoff-actions">
          <button type="button" className="btn-primary" onClick={() => onStart(next)} data-perm="calls.place">
            <PhoneCall size={15} aria-hidden="true" /> {handoff.autoCall ? (callLeft > 0 ? `Calling in ${callLeft}s` : "Calling…") : "Call now"}
          </button>
          <button type="button" className="btn-secondary-dark" onClick={() => setDismissed(true)}>
            {handoff.autoCall ? "Hide" : "Later"}
          </button>
        </div>
      </div>
    );
  }

  const actors = actorsFor(team);
  const chain = [...new Set(workflow.steps.map((s) => s.actor).filter((key) => key !== "booking"))];
  const current = workflow.steps.find((s) => ["running", "waiting"].includes(s.status))?.actor;
  return (
    <div className="handoff">
      <div className="handoff-agents" aria-hidden="true">
        {chain.map((key, i) => (
          <span key={key} className="handoff-chain">
            {i > 0 && <ArrowRight size={14} />}
            <span className={`handoff-node tone-${actors[key]?.tone ?? "slate"}${key === current ? " is-current" : ""}`}>
              {actors[key]?.agent && <Avatar look={agentLook(actors[key].agent)} talking={workflow.calls.some((c) => c.agent === key && c.status === "live")} />}
              {actors[key]?.person && <Avatar look={personLook(actors[key].person.name)} />} {actors[key]?.name ?? key}
            </span>
          </span>
        ))}
      </div>
      <div className="handoff-text">
        <strong>
          {!settled && <LoaderCircle size={15} className="spin" aria-hidden="true" />} {workflow.statusText}
        </strong>
        <span>
          {workflow.label}: {workflow.title}
        </span>
      </div>
      <div className="handoff-actions">
        <button type="button" className="btn-primary" onClick={() => onOpenWorkflow(workflow.id)}>
          <Workflow size={15} aria-hidden="true" /> {settled && handoff.autoOpen && live.channel === "agent" ? `Opening the mission in ${openLeft}s` : "Open in the Operations center"}
        </button>
        {settled && (
          <button type="button" className="btn-secondary-dark" onClick={() => setDismissed(true)}>
            Stay here
          </button>
        )}
      </div>
    </div>
  );
}

function Saved({ live, conversation, team, handoff, onStartHandoff, onOpenWorkflow, onOpen, onNew }) {
  const notes = conversation?.aiNotes;
  const practice = live.transport === "simulated";
  const recordingTone = practice ? "muted" : live.recording === "saved" ? "ok" : live.recording === "failed" ? "bad" : "busy";
  const writes = live.actions.filter((a) => a.crm).length;
  const handoffs = live.actions.filter((a) => a.handoff).length;
  const leads = [...new Set(handoff.workflows.map((w) => agentOf(team, w.lead)?.name).filter(Boolean))];
  const StateIcon = ({ tone }) => (tone === "ok" ? <Check size={16} /> : tone === "bad" ? <TriangleAlert size={16} /> : tone === "muted" ? null : <LoaderCircle size={16} className="spin" />);
  return (
    <div className="saved" role="dialog" aria-label="Conversation saved">
      <div className="saved-card">
        <div className="saved-kicker">{live.channel === "agent" ? `${live.agentName}'s call complete` : "Conversation complete"}</div>
        <h2>{notes?.headline ?? (practice ? "Saved with the full transcript" : "Saved with the recording and transcript")}</h2>
        <ul className="saved-list">
          <li className={`tone-${recordingTone}`}>
            <Disc size={17} aria-hidden="true" /> {practice ? "Practice call in text" : "Stereo voice recording"} <em>{practice ? "no recording" : RECORDING_TEXT[live.recording]}</em>
            <StateIcon tone={recordingTone} />
          </li>
          <li className="tone-ok">
            <FileText size={17} aria-hidden="true" /> Full written transcript <em>{live.transcript.filter((t) => t.text).length} turns</em>
            <StateIcon tone="ok" />
          </li>
          <li className={notes ? "tone-ok" : "tone-busy"}>
            <Sparkles size={17} aria-hidden="true" /> AI summary &amp; next actions <em>{notes ? "written" : "being written…"}</em>
            <StateIcon tone={notes ? "ok" : "busy"} />
          </li>
          <li className="tone-ok">
            <Database size={17} aria-hidden="true" /> {live.channel === "agent" ? "Records updated" : "Booking-system updates"} <em>{writes}</em>
            <StateIcon tone="ok" />
          </li>
          {handoffs > 0 && (
            <li className="tone-ok">
              <Workflow size={17} aria-hidden="true" /> Multi-agent hand-offs <em>{leads.length ? `${handoffs} to ${leads.join(" and ")}` : handoffs}</em>
              <StateIcon tone="ok" />
            </li>
          )}
        </ul>
        <div className="saved-actions">
          <button type="button" className="btn-primary" onClick={onOpen} disabled={!live.conversationId}>
            Open conversation
          </button>
          <button type="button" className="btn-secondary-dark" onClick={onNew}>
            New conversation
          </button>
        </div>
        <Handoff handoff={handoff} team={team} live={live} onStart={onStartHandoff} onOpenWorkflow={onOpenWorkflow} />
      </div>
    </div>
  );
}

/** The library scenario being played, on the stage: the presenter's part, or the story while an AI plays the guest. */
function ScenarioCue({ cue }) {
  const [open, setOpen] = useState(true);
  return (
    <div className={`stage-cue${open ? "" : " is-folded"}`}>
      <button type="button" className="stage-cue-toggle" onClick={() => setOpen(!open)} aria-expanded={open}>
        <Clapperboard size={14} aria-hidden="true" /> {open ? "Hide the scenario" : cue.title}
      </button>
      {open && <ScenarioScript cue={cue} className="is-dark" />}
    </div>
  );
}

function ConciergeDock({ sessionRef, onEnd, onCheckin }) {
  const [handsFree, setHandsFree] = useState(true);
  const [muted, setMuted] = useState(false);
  const [talking, setTalking] = useState(false);
  const talk = (value) => {
    setTalking(value);
    sessionRef.current?.setTalking(value);
  };

  // Space bar = push-to-talk (exhibition-friendly for noisy halls).
  useEffect(() => {
    if (handsFree) return;
    const typing = (event) => ["INPUT", "SELECT", "TEXTAREA", "BUTTON"].includes(event.target.tagName);
    const down = (event) => {
      if (event.code !== "Space" || event.repeat || typing(event)) return;
      event.preventDefault();
      talk(true);
    };
    const up = (event) => {
      if (event.code !== "Space") return;
      event.preventDefault();
      talk(false);
    };
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    return () => {
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
    };
  }, [handsFree]);

  return (
    <div className="dock">
      <div className="seg seg-dark" role="group" aria-label="Microphone mode">
        <button
          type="button"
          aria-pressed={handsFree}
          onClick={() => {
            setHandsFree(true);
            sessionRef.current?.setHandsFree(true);
          }}
        >
          <AudioLines size={15} aria-hidden="true" /> Hands-free
        </button>
        <button
          type="button"
          aria-pressed={!handsFree}
          onClick={() => {
            setHandsFree(false);
            sessionRef.current?.setHandsFree(false);
          }}
        >
          <Hand size={15} aria-hidden="true" /> Push to talk
        </button>
      </div>
      {handsFree ? (
        <span className={`mic-meter${muted ? " is-muted" : ""}`} aria-label={muted ? "Microphone muted" : "Listening"}>
          <Mic size={18} aria-hidden="true" />
          {muted ? "Muted" : "Listening"}
        </span>
      ) : (
        <button
          type="button"
          className={`ptt${talking ? " is-talking" : ""}`}
          onPointerDown={() => talk(true)}
          onPointerUp={() => talk(false)}
          onPointerLeave={() => talking && talk(false)}
        >
          <Mic size={18} aria-hidden="true" /> {talking ? "Listening…" : "Hold to talk"} <kbd>Space</kbd>
        </button>
      )}
      <button
        type="button"
        className="dock-icon"
        aria-pressed={muted}
        aria-label={muted ? "Unmute microphone" : "Mute microphone"}
        onClick={() => {
          setMuted(!muted);
          sessionRef.current?.setMuted(!muted);
        }}
      >
        {muted ? <MicOff size={18} /> : <Mic size={18} />}
      </button>
      {onCheckin && (
        <button type="button" className="dock-icon" onClick={onCheckin} aria-label="Scan a passport to check in" title="Self check-in: scan a passport">
          <IdCard size={18} />
        </button>
      )}
      <button type="button" className="dock-end" onClick={onEnd}>
        <Square size={15} aria-hidden="true" /> End conversation
      </button>
    </div>
  );
}

// Slow gold motes rising behind the walk-up avatar.
const MOTES = Array.from({ length: 16 }, (_, i) => i);

export default function Stage({ mode, live, config, team, guests, conversation, sessionRef, videoContainerRef, phoneDefaults, onStartConcierge, onStartPhone, onEnd, onOpenConversation, onNew, fullscreenRef, clock, handoff, onStartHandoff, onOpenWorkflow, onNavigate }) {
  const stageRef = useRef(null);
  const active = isActive(live);
  const mine = onStage(live, mode) ? live : null;
  const [fullscreen, toggleFullscreen] = useFullscreen(fullscreenRef);
  const [scanning, setScanning] = useState(false);
  useTicker(Boolean(active && live.connectedAt));
  useLevelVars(sessionRef, stageRef, active);
  // The avatar opened the scanner (the visitor asked to check in).
  const checkinOpen = mine?.checkinOpen;
  useEffect(() => {
    if (checkinOpen) setScanning(true);
  }, [checkinOpen]);
  const canScan = mode === "concierge" && Boolean(config.checkin?.available);

  const classes = ["stage", `stage-${mode}`, active && "is-live", mine?.agentSpeaking && "agent-talking", mine?.guestSpeaking && "guest-talking", mine?.avatarReady && "avatar-ready"].filter(Boolean).join(" ");
  const mark = watermark(useBranding());

  return (
    <section ref={stageRef} className={classes} aria-label={mode === "concierge" ? "Avatar concierge stage" : "Phone call stage"}>
      {mode === "concierge" && (
        <>
          <div className="stage-lobby" aria-hidden="true" />
          <div className="stage-pedestal" aria-hidden="true" />
          <div className="stage-motes" aria-hidden="true">
            {MOTES.map((i) => (
              <i key={i} style={{ "--i": i }} />
            ))}
          </div>
        </>
      )}
      <div className="stage-aurora" aria-hidden="true" />
      {mark && <img className="stage-mark" src={mark} alt="" aria-hidden="true" width="570" height="444" draggable={false} />}
      {mode === "concierge" && (
        <div className="avatar-shell">
          <div ref={videoContainerRef} className="avatar-frame" />
          {mine && !mine.avatarReady && mine.status !== "ended" && (
            <div className="avatar-connecting">
              <span className="pulse-ring" aria-hidden="true" />
              Connecting to {config.agentName}…
            </div>
          )}
        </div>
      )}
      {mode === "phone" && mine && <CallScene live={mine} config={config} team={team} />}

      <Hud live={mine} mode={mode} fullscreen={fullscreen} onFullscreen={toggleFullscreen} />

      {mine && mine.status !== "ended" && <Captions live={mine} agentName={config.agentName} />}

      {mine?.scenario && mine.status !== "ended" && <ScenarioCue cue={mine.scenario} />}

      {mode === "concierge" && mine && <Plans plans={mine.plans} onNavigate={onNavigate} />}

      {mine && mine.status !== "ended" && mode === "concierge" && mine.status === "live" && <ConciergeDock sessionRef={sessionRef} onEnd={onEnd} onCheckin={canScan ? () => setScanning(true) : null} />}
      {mine && mine.status !== "ended" && mode === "phone" && (
        <div className="dock">
          <button type="button" className="dock-end" onClick={onEnd}>
            <PhoneOff size={16} aria-hidden="true" /> Hang up
          </button>
        </div>
      )}

      {!mine && mode === "concierge" && <Attract config={config} guests={guests} onStart={onStartConcierge} onCheckin={() => setScanning(true)} disabled={active} />}
      {!mine && mode === "phone" && <PhoneSetup config={config} team={team} guests={guests} defaults={phoneDefaults} onStart={onStartPhone} disabled={active} />}

      {mine?.status === "ended" && (
        <Saved live={mine} conversation={conversation} team={team} handoff={handoff} onStartHandoff={onStartHandoff} onOpenWorkflow={onOpenWorkflow} onOpen={onOpenConversation} onNew={onNew} />
      )}

      {mine?.notices.length > 0 && mine.status !== "ended" && (
        <div className="stage-notices" role="status">
          {mine.notices.slice(-2).map((notice) => (
            <span key={notice.id} className={`notice notice-${notice.kind}`}>
              {notice.text}
            </span>
          ))}
        </div>
      )}

      {canScan && scanning && (!mine || mine.status === "live") && (
        <PassportScan
          config={config}
          clock={clock}
          callId={mine?.status === "live" ? mine.conversationId : null}
          onClose={() => setScanning(false)}
          onTalk={(guestId, checkinId) => {
            setScanning(false);
            onStartConcierge(guestId, null, checkinId);
          }}
        />
      )}
    </section>
  );
}
