import { useEffect, useMemo, useRef, useState } from "react";
import { BadgeCheck, Bot, Check, CheckCheck, CircleAlert, Clock3, ExternalLink, Eye, FlaskConical, Hourglass, LoaderCircle, MessageCircle, PlugZap, Radio, RefreshCw, Save, Send, ShieldCheck, Smartphone, Workflow } from "lucide-react";
import { api } from "../../api.js";
import { formatPhone, plainDetail, timeAgo, timeOfDay, timeUntil } from "../../format.js";
import { agentOf } from "../team.js";
import { useAccess } from "../access/accessStore.js";
import { qrMatrix, qrPath } from "./qr.js";

export const WA_STATUS = {
  sending: { label: "Sending", icon: Clock3, tone: "muted" },
  sent: { label: "Sent", icon: Check, tone: "muted" },
  delivered: { label: "Delivered", icon: CheckCheck, tone: "muted" },
  read: { label: "Read", icon: CheckCheck, tone: "read" },
  failed: { label: "Not delivered", icon: CircleAlert, tone: "bad" },
  held: { label: "Held", icon: Hourglass, tone: "warn" },
  preview: { label: "Preview", icon: Eye, tone: "info" },
  simulated: { label: "Practice run: not sent", icon: FlaskConical, tone: "muted" },
};
const KIND_LABEL = { chat: "AI concierge", update: "Mission update", designed: "Designed scenario", manual: "Front desk" };

/** WhatsApp's own *bold* and _italic_ markers, rendered as elements (never as HTML). */
export function Formatted({ text }) {
  return String(text ?? "")
    .split(/(\*[^*\n]+\*|_[^_\n]+_)/)
    .map((part, i) => (/^\*[^*\n]+\*$/.test(part) ? <strong key={i}>{part.slice(1, -1)}</strong> : /^_[^_\n]+_$/.test(part) ? <em key={i}>{part.slice(1, -1)}</em> : part));
}

/** Chat bubbles for WhatsApp messages (oldest first): incoming on the left, the hotel's on the right with delivery ticks. */
export function WhatsAppBubbles({ messages, team, onOpenWorkflow, empty }) {
  const end = useRef(null);
  const ordered = useMemo(() => [...messages].sort((a, b) => a.createdAt.localeCompare(b.createdAt)), [messages]);
  useEffect(() => {
    end.current?.scrollIntoView({ block: "nearest" });
  }, [ordered.length]);
  if (!ordered.length) return <div className="wa-empty">{empty}</div>;
  return (
    <ol className="wa-bubbles">
      {ordered.map((m) => {
        const out = m.direction === "out";
        const status = WA_STATUS[m.status];
        const StatusIcon = status?.icon;
        const agent = out && m.agentKey ? agentOf(team, m.agentKey) : null;
        const who = m.author === "operator" ? "Front desk" : (agent?.name ?? "Hotel");
        const kind = KIND_LABEL[m.kind] ?? m.kind;
        return (
          <li key={m.id} className={`wa-bubble ${out ? "is-out" : "is-in"}${m.status === "failed" ? " is-failed" : ""}${["held", "preview"].includes(m.status) ? " is-pending" : ""}${m.status === "simulated" ? " is-simulated" : ""}`}>
            {out && (
              <span className="wa-author">
                {who}
                {kind && kind !== who && <> · {kind}</>}
                {m.name && m.kind !== "chat" && <> · to {m.name}</>}
              </span>
            )}
            <span className="wa-text" data-raw>
              <Formatted text={m.text} />
            </span>
            <span className="wa-meta">
              {m.workflowId && onOpenWorkflow && (
                <button type="button" className="wa-link" onClick={() => onOpenWorkflow(m.workflowId)} title="Open the mission">
                  <Workflow size={11} aria-hidden="true" /> mission
                </button>
              )}
              <time dateTime={m.createdAt} title={new Date(m.createdAt).toLocaleString()}>
                {timeOfDay(m.createdAt)}
              </time>
              {out && StatusIcon && (
                <span className={`wa-tick wa-tick-${status.tone}`} title={status.label}>
                  <StatusIcon size={13} aria-label={status.label} />
                </span>
              )}
            </span>
            {out && m.reason && ["failed", "held", "preview", "simulated"].includes(m.status) && <span className="wa-reason">{plainDetail(m.reason)}</span>}
          </li>
        );
      })}
      <li ref={end} aria-hidden="true" />
    </ol>
  );
}

function threadsOf(messages) {
  const map = new Map();
  for (const m of [...messages].sort((a, b) => a.createdAt.localeCompare(b.createdAt))) {
    if (!m.phone) continue;
    const t = map.get(m.phone) ?? { phone: m.phone, messages: [], name: null, last: null, inbound: 0, verified: null };
    t.messages.push(m);
    t.last = m;
    if (m.name) t.name = m.name;
    if (m.direction === "in") {
      t.inbound += 1;
      t.verified = m.verified ?? null;
    }
    map.set(m.phone, t);
  }
  return [...map.values()].sort((a, b) => b.last.createdAt.localeCompare(a.last.createdAt));
}

/** Who a chat is with, when the channel proves it: the number on a guest's booking, or one they verified. */
export function VerifiedChip({ verified }) {
  if (!verified) return null;
  return (
    <span className="chip chip-ok verified-chip" title="The agents act on this guest's stay without asking who they are">
      <BadgeCheck size={12} aria-hidden="true" /> Verified: {verified.label}
    </span>
  );
}

/**
 * The hotel's WhatsApp number, big, with a QR code that opens the chat (wa.me), and WhatsApp's 24-hour rule: the hotel
 * can message the demo phone freely only after it writes, so this says how long the window stays open and what waits.
 */
function MessageUs({ number, link, demo, agentName }) {
  const matrix = useMemo(() => qrMatrix(link), [link]);
  const ends = demo?.windowEndsAt;
  const side = matrix.length + 8;
  return (
    <section className="wa-message-us" aria-label="Message us on WhatsApp">
      <strong className="wa-message-us-kicker">
        <MessageCircle size={15} aria-hidden="true" /> Message us on WhatsApp
      </strong>
      <span className="wa-message-us-number">{formatPhone(number)}</span>
      <div className="wa-message-us-main">
        <small>Scan the code with a phone camera, or send Hi to this number: {agentName ?? "the concierge"} answers.</small>
        <svg className="wa-qr" viewBox={`0 0 ${side} ${side}`} role="img" aria-label={`QR code that opens a WhatsApp chat with ${formatPhone(number)}`} shapeRendering="crispEdges">
          <rect width={side} height={side} fill="#fff" />
          <path d={qrPath(matrix)} fill="#0b1526" />
        </svg>
      </div>
      <a className="wa-open-chat-link" href={link} target="_blank" rel="noopener noreferrer">
        <ExternalLink size={14} aria-hidden="true" /> Open the chat on WhatsApp
      </a>
      {demo && (
        <dl className="wa-open-chat-state">
          <div>
            <dt>Window for {formatPhone(demo.phone)}</dt>
            <dd>
              {ends ? (
                <>
                  <span className="chip chip-ok">Open until {timeOfDay(ends)}</span>
                  <small>closes {timeUntil(ends)}</small>
                </>
              ) : (
                <span className="chip chip-warn">Closed: write first</span>
              )}
            </dd>
          </div>
          <div>
            <dt>Updates waiting</dt>
            <dd>{demo.held ? `${demo.held} · sent as soon as you write` : "None"}</dd>
          </div>
        </dl>
      )}
    </section>
  );
}

// Where Infobip sends the messages guests write to the hotel's number (its inbound forwarding setting).
const FORWARDING = {
  forwarding: ["ok", "Forwarded to this app"],
  stale: ["warn", "Forwarded to an old address of this app"],
  elsewhere: ["warn", "Forwarded to another app"],
  none: ["bad", "Not forwarded yet"],
  pull: ["warn", "Kept at Infobip"],
  other: ["warn", "Another inbound setting"],
  skipped: ["muted", "Not set up by the app"],
  unknown: ["muted", "Could not be checked"],
};

function Forwarding({ forwarding, hosted, busy, onSetUp, onCheck }) {
  const state = forwarding?.state;
  const [tone, label] = FORWARDING[state] ?? ["muted", "Checking…"];
  const why = forwarding?.error ?? forwarding?.reason ?? forwarding?.note;
  return (
    <>
      <span className={`chip chip-${tone}`}>{label}</span>
      {forwarding?.target && <small className="wa-mono">{forwarding.target}</small>}
      {why && <small>{plainDetail(why)}</small>}
      <span className="wa-actions">
        {hosted && state !== "forwarding" && (
          <button type="button" className="btn-small" disabled={Boolean(busy)} onClick={onSetUp} data-perm="integrations.manage">
            {busy === "forwarding" ? <LoaderCircle size={13} className="spin" aria-hidden="true" /> : <PlugZap size={13} aria-hidden="true" />} Set up forwarding
          </button>
        )}
        <button type="button" className="btn-small" disabled={Boolean(busy)} onClick={onCheck} data-perm="integrations.manage">
          {busy === "check" ? <LoaderCircle size={13} className="spin" aria-hidden="true" /> : <RefreshCw size={13} aria-hidden="true" />} Check again
        </button>
      </span>
    </>
  );
}

const TEMPLATE_STATUS = { APPROVED: "ok", PENDING: "info", IN_APPEAL: "info", REJECTED: "bad", PAUSED: "warn", DISABLED: "bad" };

/** Outside the 24-hour window WhatsApp allows only templates Meta approved: the one in use, and the hotel's own request. */
function Templates({ ib, busy, onRequest }) {
  const own = ib.hotelTemplate;
  const requestable = !own.status || own.status === "REJECTED";
  return (
    <>
      {ib.usable ? <span className="chip chip-ok">Template {ib.usable}</span> : <span className="chip chip-warn">No approved template: updates wait for the guest to write</span>}
      <small>
        Hotel template <code>{own.name}</code>: {own.status ? <span className={`chip chip-${TEMPLATE_STATUS[own.status] ?? "muted"}`}>{own.status.toLowerCase().replace(/_/g, " ")}</span> : "not requested"}
        {own.requestedAt && <> · requested {timeAgo(own.requestedAt)}</>}
      </small>
      {ib.templatesError && <small className="wa-error">{plainDetail(ib.templatesError)}</small>}
      {requestable && (
        <span className="wa-actions">
          <button type="button" className="btn-small" disabled={Boolean(busy)} onClick={onRequest} data-perm="integrations.manage">
            {busy === "template" ? <LoaderCircle size={13} className="spin" aria-hidden="true" /> : <Send size={13} aria-hidden="true" />} Request the hotel template
          </button>
        </span>
      )}
    </>
  );
}

/** The ACS line's WhatsApp Business Account is locked by Meta: what that means and where the hotel appeals. */
function AcsDiagnosis({ acs, active }) {
  return (
    <div className={`wa-diagnosis${active ? " is-active" : ""}`} role="note">
      <strong>
        <CircleAlert size={14} aria-hidden="true" /> ACS line {acs.number ? formatPhone(acs.number) : ""}
      </strong>
      <p>{acs.diagnosis}: replies cannot be delivered{active ? "" : ", so guests are answered on the Infobip line"}.</p>
      <p>To appeal: Meta Business Suite › WhatsApp Manager › Account quality (or Business support home).</p>
    </div>
  );
}

function StatusPanel({ data, onSaved }) {
  const { status, settings } = data;
  useAccess();
  const [channelId, setChannelId] = useState("");
  const [busy, setBusy] = useState(null);
  const [error, setError] = useState(null);
  const connected = Boolean(status.provider ?? status.channelId);
  const viaInfobip = status.provider === "infobip";
  const ib = status.infobip;
  const run = async (key, call) => {
    setBusy(key);
    setError(null);
    try {
      onSaved(await call());
      return true;
    } catch (err) {
      setError(err.message);
      return false;
    } finally {
      setBusy(null);
    }
  };
  const save = async (patch) => {
    if (await run("save", () => api.whatsappSettings(patch))) setChannelId("");
  };
  return (
    <aside className="panel wa-side" aria-label="WhatsApp channel">
      <header className="panel-head">
        <PlugZap size={16} aria-hidden="true" /> WhatsApp channel
      </header>
      <div className="wa-side-body">
        {status.businessNumber && status.chatLink && <MessageUs number={status.businessNumber} link={status.chatLink} demo={data.demo} agentName={data.agentName} />}
        <dl className="wa-facts">
          <div>
            <dt>Line</dt>
            <dd>
              {viaInfobip ? (
                <span className="chip chip-ok">Live · Infobip</span>
              ) : connected ? (
                <span className="chip chip-ok">Live · Azure Communication Services</span>
              ) : (
                <span className="chip chip-warn">Waiting for the first message</span>
              )}
              {status.businessNumber && <small>WhatsApp Business number {formatPhone(status.businessNumber)}</small>}
              {!viaInfobip && status.channelSource === "learned" && <small>channel learned from an incoming message</small>}
            </dd>
          </div>
          <div>
            <dt>Incoming messages</dt>
            <dd>
              {status.listening ? (
                <span className="chip chip-ok">
                  <Radio size={11} aria-hidden="true" /> Listening
                </span>
              ) : (
                <span className="chip chip-bad">Not listening</span>
              )}
              {status.error && <small className="wa-error">{status.error}</small>}
            </dd>
          </div>
          {ib?.configured && (
            <div>
              <dt>Forwarding by Infobip</dt>
              <dd>
                <Forwarding forwarding={ib.forwarding} hosted={status.hosted} busy={busy} onSetUp={() => run("forwarding", api.whatsappForwarding)} onCheck={() => run("check", api.whatsappCheck)} />
              </dd>
            </div>
          )}
          <div>
            <dt>AI replies</dt>
            <dd>{{ known: "Guests, contacts and verified senders", all: "Anyone who writes (unknown senders verify before the agents act)", off: "Off: colleagues reply here" }[status.aiReplies]}</dd>
          </div>
          {ib?.configured && (
            <div>
              <dt>Outside the 24-hour window</dt>
              <dd>
                <Templates ib={ib} busy={busy} onRequest={() => run("template", api.whatsappTemplateRequest)} />
              </dd>
            </div>
          )}
        </dl>
        {status.acs?.issue && <AcsDiagnosis acs={status.acs} active={!viaInfobip} />}

        {!connected && (
          <div className="wa-setup">
            <strong>
              <Smartphone size={14} aria-hidden="true" /> Connect it in one step
            </strong>
            <p className="wa-note">The app learns the channel from the first message to the hotel's number and {data.agentName ?? "the concierge"} answers it; for 24 hours the agents can then message that phone.</p>
            <details className="wa-infobip">
              <summary>Set-up for IT · connecting the WhatsApp channel</summary>
              <label className="wa-channel-input">
                <span>Paste the Channel ID (ACS › Advanced Messaging › Channels)</span>
                <span className="wa-inline">
                  <input value={channelId} onChange={(e) => setChannelId(e.target.value)} placeholder="00000000-0000-0000-0000-000000000000" maxLength={36} />
                  <button type="button" className="btn-small" disabled={Boolean(busy) || !channelId.trim()} onClick={() => save({ channelId })}>
                    <Save size={13} aria-hidden="true" /> Save
                  </button>
                </span>
              </label>
              <strong>Or connect WhatsApp through Infobip (any country, including Qatar)</strong>
              <ol>
                <li>Create an Infobip account: the free trial gives a shared WhatsApp sender, +44 7860 099299, for your verified number.</li>
                <li>On your phone, send your Infobip user name on WhatsApp to +44 7860 099299 to activate it.</li>
                <li>In the Infobip portal, create an API key with WhatsApp scopes and note your base URL (….api.infobip.com).</li>
                <li>
                  Set the sender's inbound webhook to <code>https://&lt;this app&gt;{status.infobip?.webhook ?? "/api/whatsapp/infobip"}?token=&lt;your token&gt;</code>.
                </li>
                <li>
                  Set them in Admin › Communications: the Infobip account's base URL and WhatsApp sender, and its API key and webhook token (kept in the app's Key Vault, write-only).
                </li>
              </ol>
            </details>
          </div>
        )}

        <div className="wa-toggles">
          <strong>Mission updates on WhatsApp</strong>
          <label className="dz-check">
            <input type="checkbox" checked={settings.notifyGuests} disabled={Boolean(busy)} onChange={(e) => save({ notifyGuests: e.target.checked })} />
            <span>
              <strong>Guests</strong>
              <small>Booking, pickup and room updates the agents email to a guest also go to the guest's WhatsApp.</small>
            </span>
          </label>
          <label className="dz-check">
            <input type="checkbox" checked={settings.notifyTeam} disabled={Boolean(busy)} onChange={(e) => save({ notifyTeam: e.target.checked })} />
            <span>
              <strong>Team and partners</strong>
              <small>Staff and partner emails also go to their WhatsApp (all use the demo number unless set in Contacts).</small>
            </span>
          </label>
        </div>
        {error && <div className="dz-problem is-error">{error}</div>}
        <p className="wa-note">
          <ShieldCheck size={13} aria-hidden="true" /> WhatsApp allows free-form messages only within 24 hours of the person's last message. After that an update goes out in an approved template, or waits (Held) until the person writes.
        </p>
      </div>
    </aside>
  );
}

export default function WhatsAppView({ data, team, config, tabs, onOpenWorkflow, onUpdated }) {
  const threads = useMemo(() => threadsOf(data.messages), [data.messages]);
  const [selected, setSelected] = useState(null);
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState(null);
  const thread = threads.find((t) => t.phone === selected) ?? threads[0] ?? null;
  const windowEnds = thread ? data.windows[thread.phone] : null;
  const sent = data.messages.filter((m) => m.direction === "out" && ["sent", "delivered", "read"].includes(m.status)).length;
  const received = data.messages.filter((m) => m.direction === "in").length;

  async function send() {
    if (!thread || !draft.trim()) return;
    setSending(true);
    setError(null);
    try {
      await api.sendWhatsApp(thread.phone, draft.trim());
      setDraft("");
    } catch (err) {
      setError(err.message);
    } finally {
      setSending(false);
    }
  }

  return (
    <div className="wa">
      <div className="mail-bar">
        {tabs}
        <div className="mail-proof">
          <span className="mail-proof-icon wa-proof-icon">
            <MessageCircle size={18} aria-hidden="true" />
          </span>
          <div>
            <strong>WhatsApp · the AI agents' chats, from the hotel's WhatsApp number</strong>
            <span>
              From {data.status.businessNumber ? formatPhone(data.status.businessNumber) : "the hotel's WhatsApp number"} · incoming messages and read receipts arrive live
            </span>
          </div>
        </div>
        <div className="mail-stats">
          <span>
            <Send size={14} aria-hidden="true" /> {sent} sent
          </span>
          <span>
            <MessageCircle size={14} aria-hidden="true" /> {received} received
          </span>
        </div>
      </div>

      <aside className="panel wa-threads" aria-label="Chats">
        <header className="panel-head">
          <MessageCircle size={16} aria-hidden="true" /> Chats
          <span className="panel-sub">{threads.length}</span>
        </header>
        <ol className="wa-thread-items">
          {threads.length === 0 && <li className="panel-empty">WhatsApp chats with guests appear here: the AI concierge's replies, mission updates and anything a colleague sends.</li>}
          {threads.map((t) => (
            <li key={t.phone}>
              <button type="button" className={`wa-thread${t.phone === thread?.phone ? " is-selected" : ""}`} onClick={() => setSelected(t.phone)}>
                <span className="wa-avatar">
                  <MessageCircle size={16} aria-hidden="true" />
                </span>
                <span className="wa-thread-main">
                  <strong>
                    {t.name ?? formatPhone(t.phone)}
                    {t.verified && <BadgeCheck size={12} className="wa-verified-icon" aria-label="Verified" />}
                  </strong>
                  <small>{t.last.direction === "out" ? "You: " : ""}{t.last.text.replace(/[*_]/g, "").slice(0, 70)}</small>
                </span>
                <span className="wa-thread-side">
                  <time>{timeAgo(t.last.createdAt)}</time>
                  {data.windows[t.phone] && <span className="wa-open" title="Within WhatsApp's 24-hour window" />}
                </span>
              </button>
            </li>
          ))}
        </ol>
      </aside>

      <section className="panel wa-chat" aria-label="Chat">
        {thread ? (
          <>
            <header className="wa-chat-head">
              <span className="wa-avatar">
                <MessageCircle size={16} aria-hidden="true" />
              </span>
              <span className="wa-chat-id">
                <strong>{thread.name ?? formatPhone(thread.phone)}</strong>
                <small>{formatPhone(thread.phone)}</small>
              </span>
              <VerifiedChip verified={thread.verified} />
              {windowEnds ? (
                <span className="chip chip-ok" title="WhatsApp's 24-hour window: the hotel can message this number freely until it closes">
                  Window open · closes {timeUntil(windowEnds)}
                </span>
              ) : (
                <span className="chip chip-warn">Window closed: updates wait until they write</span>
              )}
            </header>
            <div className="wa-chat-body">
              <WhatsAppBubbles messages={thread.messages} team={team} onOpenWorkflow={onOpenWorkflow} empty="No messages yet." />
            </div>
            <footer className="wa-composer">
              <textarea
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault();
                    send();
                  }
                }}
                placeholder={windowEnds ? "Reply as the front desk… (Enter to send)" : "The window is closed: a reply waits until they write"}
                rows={2}
                maxLength={1000}
                aria-label="Message"
              />
              <button type="button" className="btn-primary wa-send" disabled={sending || !draft.trim()} onClick={send}>
                {sending ? <LoaderCircle size={15} className="spin" aria-hidden="true" /> : <Send size={15} aria-hidden="true" />} Send
              </button>
            </footer>
            {error && <div className="dz-problem is-error wa-send-error">{error}</div>}
          </>
        ) : (
          <div className="wa-empty wa-empty-big">
            <Bot size={30} aria-hidden="true" />
            <p>Nothing here yet. Send a WhatsApp message to {data.status.businessNumber ? formatPhone(data.status.businessNumber) : "the hotel's number"} and {config.agentName} answers; mission updates to guests appear here too.</p>
          </div>
        )}
      </section>

      <StatusPanel data={{ ...data, agentName: config.agentName }} onSaved={onUpdated} />
    </div>
  );
}
