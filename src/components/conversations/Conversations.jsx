import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  BadgeCheck,
  Bot,
  CircleDot,
  Clock,
  Copy,
  Database,
  Disc,
  FileText,
  Languages,
  ListChecks,
  LoaderCircle,
  Mail,
  MessageCircle,
  MessageSquareText,
  MessagesSquare,
  PhoneIncoming,
  PhoneOutgoing,
  ScanFace,
  Sparkles,
  Waypoints,
  Workflow,
  Zap,
} from "lucide-react";
import { channelLabel, dateTime, duration, formatPhone, humanize, OUTCOME_TONE, SENTIMENT_TONE, timeAgo } from "../../format.js";
import { actionDetail, actionTitle, TOOL_META } from "../studio/shared.js";
import { Formatted } from "../mail/WhatsApp.jsx";
import WaveformPlayer from "./WaveformPlayer.jsx";
import D365Link from "../cloud/D365Link.jsx";

const FILTERS = [
  { id: "all", label: "All" },
  { id: "concierge", label: "Avatar" },
  { id: "phone", label: "Phone" },
  { id: "agent", label: "Agent calls" },
  { id: "whatsapp", label: "WhatsApp" },
  { id: "sms", label: "SMS" },
  { id: "email", label: "Email" },
  { id: "a2a", label: "Partner agents" },
];

// Chats by text: no audio, the full exchange is the transcript.
const TEXT_CHANNEL = { whatsapp: "WhatsApp chats are text", sms: "SMS chats are text", email: "Email conversations are text", a2a: "Conversations with partners' AI agents (A2A) are text" };

const ChannelIcon = ({ channel, size = 16 }) =>
  channel === "concierge" ? (
    <ScanFace size={size} aria-hidden="true" />
  ) : channel === "agent" ? (
    <Bot size={size} aria-hidden="true" />
  ) : channel === "whatsapp" ? (
    <MessageCircle size={size} aria-hidden="true" />
  ) : channel === "sms" ? (
    <MessageSquareText size={size} aria-hidden="true" />
  ) : channel === "email" ? (
    <Mail size={size} aria-hidden="true" />
  ) : channel === "a2a" ? (
    <Waypoints size={size} aria-hidden="true" />
  ) : channel === "inbound" ? (
    <PhoneIncoming size={size} aria-hidden="true" />
  ) : (
    <PhoneOutgoing size={size} aria-hidden="true" />
  );

const partyName = (conversation) => conversation.counterpart ?? conversation.guestName ?? "Visitor";
// Three-way calls: lines of the partner the agent added carry the speaker's name.
const speakerName = (conversation, line) => line.speaker ?? partyName(conversation);

function transcriptText(conversation, agentName, hotelName) {
  const who = (line) => (line.role === "agent" ? (line.speaker ?? `${conversation.agentName ?? agentName} (AI)`) : speakerName(conversation, line));
  const start = Date.parse(conversation.connectedAt ?? conversation.startedAt);
  const lines = conversation.transcript.map((line) => `[${duration(Math.max(0, Math.round((Date.parse(line.at) - start) / 1000)))}] ${who(line)}: ${line.text}`);
  const notes = conversation.aiNotes;
  return [
    `${hotelName} - AI conversation transcript`,
    `Channel: ${channelLabel(conversation.channel)} | Guest: ${conversation.guestName ?? "not identified"} | Purpose: ${conversation.purposeLabel}`,
    `Started: ${dateTime(conversation.startedAt)} (Doha) | Duration: ${duration(conversation.durationSec ?? 0)} | Outcome: ${humanize(conversation.outcome ?? "live")}`,
    notes ? `\nAI summary: ${notes.summary}` : "",
    "",
    ...lines,
  ].join("\n");
}

function download(filename, text) {
  const url = URL.createObjectURL(new Blob([text], { type: "text/plain;charset=utf-8" }));
  const link = Object.assign(document.createElement("a"), { href: url, download: filename });
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function ConversationList({ conversations, selectedId, onSelect }) {
  const [filter, setFilter] = useState("all");
  const shown = conversations.filter((c) => filter === "all" || c.channel === filter || (filter === "phone" && c.channel === "inbound"));
  return (
    <aside className="panel conv-list" aria-label="Conversations">
      <header className="panel-head">
        <MessagesSquare size={16} aria-hidden="true" /> Conversations
        <div className="seg seg-mini" role="group" aria-label="Filter by channel">
          {FILTERS.map((f) => (
            <button key={f.id} type="button" aria-pressed={filter === f.id} onClick={() => setFilter(f.id)}>
              {f.label}
            </button>
          ))}
        </div>
      </header>
      <ol className="conv-items">
        {shown.length === 0 && <li className="panel-empty">No conversations yet. Start one in the Live studio: every conversation is saved here with its recording, transcript and AI summary.</li>}
        {shown.map((c) => (
          <li key={c.id}>
            <button type="button" className={`conv-item${c.id === selectedId ? " is-selected" : ""}`} onClick={() => onSelect(c.id)}>
              <span className={`conv-channel channel-${c.channel}`}>
                <ChannelIcon channel={c.channel} />
              </span>
              <span className="conv-main">
                <span className="conv-title" data-raw={c.aiNotes?.headline ? true : undefined}>{c.aiNotes?.headline ?? c.purposeLabel}</span>
                <span className="conv-sub">
                  {c.channel === "agent" ? `${c.agentName} → ${c.counterpart}` : (c.guestName ?? (c.caller ? formatPhone(c.caller) : (c.email?.address ?? (c.whatsapp?.phone || c.sms?.phone ? formatPhone(c.whatsapp?.phone ?? c.sms?.phone) : "Unidentified visitor"))))} · {timeAgo(c.startedAt)}
                </span>
              </span>
              <span className="conv-side">
                {c.status === "live" ? (
                  <span className="chip chip-live">Live</span>
                ) : (
                  <span className="conv-duration">{duration(c.durationSec ?? 0)}</span>
                )}
                <span className="conv-flags">
                  {c.recording && <Disc size={13} aria-label="Recorded" />}
                  {c.aiNotes && <span className={`dot dot-${SENTIMENT_TONE[c.aiNotes.sentiment] ?? "muted"}`} title={`Sentiment: ${c.aiNotes.sentiment}`} />}
                </span>
              </span>
            </button>
          </li>
        ))}
      </ol>
    </aside>
  );
}

function SummaryCard({ conversation }) {
  const notes = conversation.aiNotes;
  const [copied, setCopied] = useState(false);
  if (!notes) {
    const pending = conversation.status === "completed" && conversation.transcript.length > 1;
    return (
      <section className="panel summary-card is-pending">
        <header className="panel-head">
          <Sparkles size={16} aria-hidden="true" /> AI summary
        </header>
        <div className="summary-pending">
          {pending ? <LoaderCircle size={18} className="spin" /> : <CircleDot size={18} />}
          {conversation.status === "live" ? "The summary is written as soon as the conversation ends." : pending ? "The AI is writing the summary…" : "Too short to summarise."}
        </div>
      </section>
    );
  }
  const copy = async () => {
    await navigator.clipboard.writeText(`${notes.headline}\n\n${notes.summary}\n\nNext actions:\n${(notes.nextActions ?? []).map((a) => `- ${a}`).join("\n")}`);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };
  return (
    <section className="panel summary-card">
      <header className="panel-head">
        <Sparkles size={16} aria-hidden="true" /> AI summary
        <span className="panel-sub">written by the AI after the conversation</span>
        <button type="button" className="icon-link" onClick={copy} aria-label="Copy summary" title={copied ? "Copied" : "Copy summary"}>
          <Copy size={15} />
        </button>
      </header>
      <p className="summary-text" data-raw>
        {notes.summary}
      </p>
      <div className="summary-chips">
        <span className={`chip chip-${SENTIMENT_TONE[notes.sentiment] ?? "muted"}`}>{humanize(notes.sentiment)} sentiment</span>
        {(notes.languages ?? []).map((language) => (
          <span key={language} className="chip chip-muted">
            <Languages size={12} aria-hidden="true" /> {language}
          </span>
        ))}
        {(notes.topics ?? []).map((topic) => (
          <span key={topic} className="chip chip-topic" data-raw>
            {topic}
          </span>
        ))}
      </div>
      {notes.keyPoints?.length > 0 && (
        <div className="summary-block">
          <h4>Key points</h4>
          <ul data-raw>
            {notes.keyPoints.map((point) => (
              <li key={point}>{point}</li>
            ))}
          </ul>
        </div>
      )}
      {notes.commitments?.length > 0 && (
        <div className="summary-block">
          <h4>What the AI arranged</h4>
          <ul className="list-check" data-raw>
            {notes.commitments.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        </div>
      )}
      {notes.nextActions?.length > 0 && (
        <div className="summary-block">
          <h4>
            <ListChecks size={14} aria-hidden="true" /> Next actions for the team
          </h4>
          <ul className="list-next" data-raw>
            {notes.nextActions.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}

function ConversationDetail({ conversation, config, dynamics, onOpenGuest, onOpenWorkflow }) {
  const player = useRef(null);
  const transcriptBox = useRef(null);
  const [time, setTime] = useState(0);
  const base = Date.parse(conversation.recording?.startedAt ?? conversation.connectedAt ?? conversation.startedAt);
  const lines = useMemo(() => conversation.transcript.map((line) => ({ ...line, sec: Math.max(0, (Date.parse(line.at) - base) / 1000) })), [conversation.transcript, base]);
  const markers = useMemo(() => lines.map((line) => ({ role: line.role, at: line.sec })), [lines]);
  const activeIndex = conversation.recording && time > 0 ? lines.findLastIndex((line) => line.sec <= time + 0.2) : -1;
  const onTime = useCallback((seconds) => setTime(seconds), []);

  // Keep the spoken line visible inside the transcript box (not the page).
  useEffect(() => {
    const box = transcriptBox.current;
    const item = box?.querySelector(".is-speaking");
    if (!box || !item) return;
    const top = item.offsetTop - box.offsetTop;
    if (top < box.scrollTop || top > box.scrollTop + box.clientHeight - item.clientHeight) box.scrollTop = Math.max(0, top - 40);
  }, [activeIndex]);

  // A front desk colleague's WhatsApp reply carries their name as the speaker.
  const who = (line) => (line.role === "agent" ? (line.speaker ?? `${conversation.agentName ?? config.agentName} · AI`) : speakerName(conversation, line));
  const partner = conversation.conference?.partner?.joinedClock ? conversation.conference.partner : null;

  return (
    <div className="conv-detail">
      <section className="panel conv-hero">
        <div className="conv-hero-top">
          <span className={`conv-channel channel-${conversation.channel}`}>
            <ChannelIcon channel={conversation.channel} size={18} />
          </span>
          <div className="conv-hero-title">
            <div className="conv-kicker">
              {channelLabel(conversation.channel)}
              {conversation.purposeLabel !== channelLabel(conversation.channel) && <> · {conversation.purposeLabel}</>}
              {conversation.simulated && <span className="chip chip-muted">{conversation.channel === "whatsapp" || conversation.channel === "sms" ? "Demo handset" : "Practice call · AI"}</span>}
              {conversation.testEmail && <span className="chip chip-info">Test email</span>}
              {conversation.aiGuest && <span className="chip chip-topic">AI guest · rehearsal</span>}
            </div>
            <h2 data-raw={conversation.aiNotes?.headline ? true : undefined}>{conversation.aiNotes?.headline ?? conversation.purposeLabel}</h2>
          </div>
          <div className="conv-hero-meta">
            {conversation.workflowId && (
              <button type="button" className="btn-small" onClick={() => onOpenWorkflow(conversation.workflowId)}>
                <Workflow size={13} aria-hidden="true" /> Mission
              </button>
            )}
            <D365Link href={dynamics?.links?.conversations?.[conversation.id]?.url} title="On the guest's timeline in Dynamics 365 Sales, with the AI summary">
              {dynamics?.links?.conversations?.[conversation.id]?.label} in Dynamics 365
            </D365Link>
            {conversation.channel === "agent" && <span className="chip chip-info">{conversation.counterpart}{conversation.counterpartRole ? ` · ${conversation.counterpartRole}` : ""}</span>}
            {partner && (
              <span className="chip chip-participant" title={`Added to the call at ${partner.joinedClock} · ${partner.kind === "pstn" ? "on their own phone" : "an AI plays them"}`}>
                + {partner.name} · {partner.organisation} · three-way call
              </span>
            )}
            {conversation.guestName ? (
              <button type="button" className="guest-pill as-button" onClick={() => onOpenGuest(conversation.guestId)} title="Open guest record">
                {conversation.guestName}
              </button>
            ) : conversation.channel !== "agent" ? (
              <span className="chip chip-muted">{TEXT_CHANNEL[conversation.channel] ? "Not verified yet" : "Unidentified visitor"}</span>
            ) : null}
            {conversation.identity?.verified && (
              <span className="chip chip-ok verified-chip" title="The concierge acted on this guest's stay without asking who they are">
                <BadgeCheck size={12} aria-hidden="true" /> Verified: {conversation.identity.label}
              </span>
            )}
            <span className="meta-line">
              <Clock size={13} aria-hidden="true" /> {dateTime(conversation.startedAt)} · {duration(conversation.durationSec ?? 0)}
            </span>
            {conversation.status === "live" ? <span className="chip chip-live">Live now</span> : <span className={`chip chip-${OUTCOME_TONE[conversation.outcome] ?? "muted"}`}>{humanize(conversation.outcome)}</span>}
          </div>
        </div>
        {conversation.recording ? (
          <WaveformPlayer ref={player} recording={conversation.recording} markers={markers} onTime={onTime} />
        ) : (
          <div className="no-recording">
            <Disc size={16} aria-hidden="true" />
            {TEXT_CHANNEL[conversation.channel] ? `${TEXT_CHANNEL[conversation.channel]}: the full exchange is below${conversation.simulated ? " (texted from the demo handset)" : ""}.` : conversation.status === "live" ? "Recording in progress…" : conversation.simulated ? "Practice calls are held in text: there is no audio recording." : "No recording was uploaded for this conversation."}
          </div>
        )}
      </section>

      <div className="conv-columns">
        <section className="panel conv-transcript" aria-label="Transcript">
          <header className="panel-head">
            <FileText size={16} aria-hidden="true" /> Transcript
            <span className="panel-sub">{lines.length} turns{conversation.recording ? " · click a line to play from there" : ""}</span>
            <button type="button" className="btn-small" onClick={() => download(`transcript-${conversation.id.slice(0, 8)}.txt`, transcriptText(conversation, config.agentName, config.hotelName))}>
              Download .txt
            </button>
          </header>
          <ol ref={transcriptBox} className="bubbles bubbles-history">
            {lines.map((line, index) => (
              <li key={line.id} className={`bubble bubble-${line.role}${index === activeIndex ? " is-speaking" : ""}`}>
                <button type="button" className="bubble-seek" disabled={!conversation.recording} onClick={() => player.current?.play(line.sec)}>
                  <div className="bubble-meta">
                    <span>{who(line)}</span>
                    <time>{duration(Math.round(line.sec))}</time>
                  </div>
                  <p dir="auto" data-raw>
                    {conversation.channel === "whatsapp" ? <Formatted text={line.text} /> : line.text}
                  </p>
                </button>
              </li>
            ))}
          </ol>
        </section>

        <div className="conv-side-col">
          <SummaryCard conversation={conversation} />
          <section className="panel conv-actions" aria-label="Agent actions">
            <header className="panel-head">
              <Zap size={16} aria-hidden="true" /> Agent actions
              <span className="panel-sub">{conversation.actions.length} action{conversation.actions.length === 1 ? "" : "s"}</span>
            </header>
            <ol className="timeline-actions">
              {conversation.actions.length === 0 && <li className="panel-empty">No actions were needed.</li>}
              {conversation.actions.map((action) => {
                const Icon = TOOL_META[action.name]?.icon ?? Zap;
                const detail = actionDetail(action);
                return (
                  <li key={action.id} className={`t-action${action.crm ? " t-write" : ""}${action.status === "error" ? " t-error" : ""}`}>
                    <span className="t-icon">
                      <Icon size={14} aria-hidden="true" />
                    </span>
                    <div>
                      <div className="t-label">
                        {actionTitle(action)}
                        {action.crm && (
                          <span className="write-badge">
                            <Database size={11} aria-hidden="true" /> updated
                          </span>
                        )}
                      </div>
                      {detail && <div className="t-detail">{detail}</div>}
                    </div>
                    <time>{duration(Math.max(0, Math.round((Date.parse(action.at) - base) / 1000)))}</time>
                  </li>
                );
              })}
            </ol>
          </section>
        </div>
      </div>
    </div>
  );
}

export default function Conversations({ conversations, selectedId, onSelect, config, dynamics, onOpenGuest, onOpenWorkflow }) {
  const selected = conversations.find((c) => c.id === selectedId) ?? conversations[0];
  return (
    <div className="conversations">
      <ConversationList conversations={conversations} selectedId={selected?.id} onSelect={onSelect} />
      {selected ? (
        <ConversationDetail key={selected.id} conversation={selected} config={config} dynamics={dynamics} onOpenGuest={onOpenGuest} onOpenWorkflow={onOpenWorkflow} />
      ) : (
        <section className="panel conv-empty">
          <MessagesSquare size={28} aria-hidden="true" />
          <h2>Every conversation, remembered</h2>
          <p>Each AI conversation is saved with a stereo voice recording, a full written transcript, the agent's actions and an AI summary with the next actions.</p>
        </section>
      )}
    </div>
  );
}
