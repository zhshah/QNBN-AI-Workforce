import { useState } from "react";
import { ArrowRight, BadgeCheck, Bot, Check, ChevronDown, CircleAlert, Copy, Handshake, Headset, Mail, MessageCircle, MessageSquareText, PhoneIncoming, Play, PlaneTakeoff, Radio, Rocket, Sailboat, Sparkles, Stethoscope, TrendingUp, UserRound } from "lucide-react";
import { formatPhone } from "../../format.js";
import Avatar, { agentLook, personLook } from "../Avatar.jsx";
import { agentOf } from "../team.js";
import { agentLine } from "../agentIdentity.js";
import SubjectChip from "./SubjectChip.jsx";

const MISSION = {
  frontier_medical: { icon: Stethoscope, label: "Doctor on the call" },
  frontier_group: { icon: PlaneTakeoff, label: "Stranded group rescue" },
  frontier_occasion: { icon: Sailboat, label: "Special occasion" },
  qnbn_desk: { icon: Headset, label: "Client on any channel" },
  qnbn_orchestrator: { icon: Sparkles, label: "Employee asks the AI Orchestrator" },
};
const CHANNEL = {
  call: { icon: PhoneIncoming, copy: "Copy what to say", say: "Say" },
  whatsapp: { icon: MessageCircle, copy: "Copy message", say: "Send" },
  sms: { icon: MessageSquareText, copy: "Copy text", say: "Text" },
  email: { icon: Mail, copy: "Copy email", say: "Write" },
};
const JOINS = { person: { icon: UserRound, label: "Person" }, ai: { icon: Bot, label: "AI stand-in" }, email: { icon: Mail, label: "Email" } };

function CopyButton({ text, label, compact = false }) {
  const [done, setDone] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setDone(true);
      setTimeout(() => setDone(false), 1600);
    } catch {
      // clipboard not available: the text can still be selected
    }
  };
  const Icon = done ? Check : Copy;
  return (
    <button type="button" className={compact ? "icon-link scn-copy is-compact" : "btn-secondary scn-copy"} onClick={copy} title={label} aria-label={label}>
      <Icon size={compact ? 13 : 14} aria-hidden="true" />
      {!compact && <span>{done ? "Copied" : label}</span>}
    </button>
  );
}

/** What to send on one channel: the story's sample (an SMS on a shared number starts with its keyword). */
function messageFor(channel, samples) {
  if (channel.key === "call") return samples.call;
  if (channel.key === "sms") return `${channel.keyword ? `${channel.keyword} ` : ""}${samples.sms ?? samples.message}`;
  if (channel.key === "email") return samples.email.text;
  return samples.message;
}

function ChannelTile({ channel, samples }) {
  const look = CHANNEL[channel.key];
  const Icon = look.icon;
  const message = messageFor(channel, samples);
  const address = channel.key === "email" ? channel.address : formatPhone(channel.address);
  return (
    <div className={`scn-live-tile ch-${channel.key}`}>
      <div className="scn-live-tile-head">
        <span className="scn-live-icon">
          <Icon size={15} aria-hidden="true" />
        </span>
        <strong>{channel.label}</strong>
        <CopyButton text={channel.address} label={`Copy the ${channel.key === "email" ? "address" : "number"}`} compact />
      </div>
      <div className="scn-live-address">
        {channel.link ? (
          <a href={channel.link} target="_blank" rel="noreferrer">
            {address}
          </a>
        ) : (
          address
        )}
      </div>
      {channel.keyword && (
        <small className="scn-live-keyword">
          Shared number: start the text with <b>{channel.keyword}</b>
        </small>
      )}
      {channel.note && <small className="scn-live-note">{channel.note}</small>}
      {channel.key === "email" && (
        <div className="scn-live-subject">
          <span>Subject: {samples.email.subject}</span>
          <CopyButton text={samples.email.subject} label="Copy the subject" compact />
        </div>
      )}
      <blockquote>
        <span>{look.say}</span>
        {channel.key === "email" ? message.replace(/\s*\n+\s*/g, " ") : message}
      </blockquote>
      <CopyButton text={message} label={look.copy} />
    </div>
  );
}

/** A Frontier scenario: the story, the people and partners and how each takes part here, the value, and how to start it live. */
export default function FrontierCard({ s, areas, team, guest, guestText, plan, busy, onRun, channels, agentName }) {
  const [open, setOpen] = useState(false);
  const f = s.frontier;
  const mission = MISSION[f.mission] ?? { icon: Rocket, label: "Frontier" };
  const MissionIcon = mission.icon;
  const agents = s.agents.map((key) => agentOf(team, key)).filter(Boolean);
  const RunIcon = plan.icon ?? Play;
  const panelId = `scn-live-${s.id}`;
  const asks = s.entry === "orchestrator";
  const AreaIcon = s.area === "showcase" ? Handshake : Rocket;
  return (
    <article className={`scn-card scn-frontier tone-frontier${plan.blocked ? " is-blocked" : ""}`}>
      <header className="scn-card-head">
        <span className="scn-area">
          <AreaIcon size={14} aria-hidden="true" /> {areas[s.area] ?? "Frontier"}
        </span>
        <span className="scn-frontier-kind">
          <MissionIcon size={13} aria-hidden="true" /> {mission.label}
        </span>
      </header>
      <div className="scn-frontier-top">
        <div className="scn-frontier-title">
          <h3>{s.title}</h3>
          <p className="scn-summary">{s.summary}</p>
        </div>
        <div className="scn-flow" aria-label="Who takes part">
          {guest ? (
            <span className="scn-guest" title={`${guest.fullName} · ${guestText}`}>
              <Avatar look={personLook(guest.fullName)} />
              <span>
                <strong>{guest.fullName}</strong>
                <small>{guestText}</small>
              </span>
            </span>
          ) : (
            <SubjectChip subject={s.subject} />
          )}
          <span className="scn-agents">
            {agents.map((a, i) => (
              <span key={a.key} className={`scn-agent tone-${a.tone}`} title={agentLine(a)}>
                {(i > 0 || guest || s.subject) && <ArrowRight size={12} aria-hidden="true" />}
                <Avatar look={agentLook(a)} />
                <small>{a.name}</small>
              </span>
            ))}
          </span>
        </div>
      </div>

      <div className="scn-frontier-body">
        <section className="scn-frontier-story" aria-label="How it unfolds">
          <h4>How it unfolds</h4>
          <ol>
            {f.story.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ol>
        </section>
        <section className="scn-frontier-people" aria-label="People and partners">
          <h4>People &amp; partners</h4>
          {!f.people.length && <p className="scn-frontier-none">The AI Orchestrator picks the people, teams and partners from the plan it makes.</p>}
          <ul>
            {f.people.map((p) => {
              const join = JOINS[p.joins] ?? JOINS.ai;
              const JoinIcon = join.icon;
              return (
                <li key={p.key}>
                  <Avatar look={personLook(p.name)} />
                  <span className="scn-person">
                    <strong>{p.name}</strong>
                    <small>{[p.role, p.organisation].filter(Boolean).join(" · ")}</small>
                    <em className={`scn-join join-${p.joins}`}>
                      <JoinIcon size={12} aria-hidden="true" /> {p.how}
                    </em>
                  </span>
                </li>
              );
            })}
          </ul>
          {f.approvals?.length > 0 && (
            <div className="scn-frontier-approvals">
              <BadgeCheck size={14} aria-hidden="true" />
              <span>
                Approval in Microsoft Teams:{" "}
                {f.approvals.map((a, i) => (
                  <span key={a.type}>
                    {i > 0 && " · "}
                    <b>{a.label}</b> → {a.people.length ? a.people.join(" or ") : "a manager whose role may approve it"}
                    {a.nominated ? " (designated)" : ""}
                  </span>
                ))}
              </span>
            </div>
          )}
        </section>
        <section className="scn-frontier-value" aria-label="Value">
          <h4>Value</h4>
          <p>
            <TrendingUp size={15} aria-hidden="true" />
            <span>{f.value}</span>
          </p>
          <div className="scn-tags">
            {s.tags.map((t) => (
              <span key={t} className="chip chip-muted">
                {t}
              </span>
            ))}
          </div>
        </section>
      </div>

      {open && asks && (
        <div className="scn-live" id={panelId}>
          <div className="scn-live-head">
            <strong>
              <Sparkles size={15} aria-hidden="true" /> The request
            </strong>
            <small>Written in the AI Orchestrator for you to send. Its approvals and people's tasks reach Microsoft Teams and the app.</small>
          </div>
          <blockquote className="scn-live-request">{f.request}</blockquote>
          <CopyButton text={f.request} label="Copy the request" />
        </div>
      )}
      {open && !asks && (
        <div className="scn-live" id={panelId}>
          <div className="scn-live-head">
            <strong>
              <Radio size={15} aria-hidden="true" /> Start it live on any channel
            </strong>
            <small>{s.entry === "desk" ? `Write or call as the client from your own phone or mailbox: ${agentName} picks it up at QNBN's service desk and the AI Orchestrator takes it from there.` : `Write or call as the guest from your own phone or mailbox: ${agentName} picks it up and the agents take it from there.`}</small>
          </div>
          {channels.length ? (
            <div className="scn-live-grid">
              {channels.map((c) => (
                <ChannelTile key={c.key} channel={c} samples={f.samples} />
              ))}
            </div>
          ) : (
            <p className="scn-live-none">
              <CircleAlert size={14} aria-hidden="true" /> No channel is answering right now: play it with AI voices, or set up a channel in Admin › Communications.
            </p>
          )}
          {f.then && <p className="scn-live-then">{f.then}</p>}
        </div>
      )}

      <footer className="scn-card-foot">
        {plan.blocked ? (
          <span className="scn-blocked">
            <CircleAlert size={14} aria-hidden="true" /> {plan.blocked}
          </span>
        ) : (
          <span className="scn-note">{plan.note}</span>
        )}
        <button type="button" className="btn-secondary scn-live-toggle" aria-expanded={open} aria-controls={panelId} onClick={() => setOpen((v) => !v)}>
          {asks ? <Sparkles size={15} aria-hidden="true" /> : <Radio size={15} aria-hidden="true" />} {asks ? "See the request" : "Start it live"}
          <ChevronDown size={14} aria-hidden="true" className={open ? "is-open" : ""} />
        </button>
        <button type="button" className="btn-primary scn-run" disabled={Boolean(plan.blocked) || (busy && !asks)} title={busy && !asks ? "A conversation is live: end it first" : undefined} onClick={() => onRun(s)} data-perm={plan.perm !== undefined ? (plan.perm ?? undefined) : "calls.place"}>
          <RunIcon size={15} aria-hidden="true" /> {plan.label ?? "Play"}
        </button>
      </footer>
    </article>
  );
}
