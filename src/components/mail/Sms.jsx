import { useEffect, useMemo, useRef, useState } from "react";
import { Bot, Check, CheckCheck, CircleAlert, CircleCheck, CircleDashed, Clock3, Eye, FlaskConical, LoaderCircle, MessageSquareText, PlugZap, Radio, RefreshCw, Send, ShieldCheck, Smartphone, TriangleAlert, Workflow } from "lucide-react";
import { api } from "../../api.js";
import { formatPhone, humanize, plainDetail, timeAgo, timeOfDay } from "../../format.js";
import { agentOf } from "../team.js";
import { VerifiedChip } from "./WhatsApp.jsx";
import DemoText from "../DemoText.jsx";
import { DEMO } from "../demoTexts.js";

const STATUS = {
  sending: { label: "Sending", icon: Clock3, tone: "muted" },
  sent: { label: "Sent", icon: Check, tone: "muted" },
  delivered: { label: "Delivered", icon: CheckCheck, tone: "read" },
  failed: { label: "Not delivered", icon: CircleAlert, tone: "bad" },
  preview: { label: "Preview: not sent", icon: Eye, tone: "info" },
  simulated: { label: "Practice run: not sent", icon: FlaskConical, tone: "muted" },
  handset: { label: "On the demo handset", icon: Smartphone, tone: "info" },
};
const KIND_LABEL = { chat: "AI concierge", update: "Mission update", manual: "Front desk" };
const AI_REPLIES = { known: "Guests, contacts and verified senders", all: "Anyone who texts (unknown senders verify before the agents act)", off: "Off: colleagues reply here" };
const STAY_ORDER = { CheckedIn: 0, Reserved: 1, CheckedOut: 2 };
const TYPING_MS = 90_000;
const INBOUND_LABEL = { forwarding: "Infobip forwards them to the app as they arrive", pull: "collected from Infobip every 30 seconds", off: "need the app's public address (PUBLIC_HOSTNAME)" };
// Infobip's trial refuses texts to numbers that are not registered as test numbers.
const TRIAL_CODES = new Set(["EC_DEST_ADDRESS_NOT_IN_SMS_DEMO", "REJECTED_DESTINATION_NOT_REGISTERED"]);
const STEP_ICON = { done: CircleCheck, todo: TriangleAlert, open: CircleDashed };

// Texts from the demo handset are one thread per guest: the demo guests share one real number.
const threadKey = (m) => (m.handset ? `handset:${m.handset}` : m.phone);
const guestName = (g) => `${g.title} ${g.firstName} ${g.lastName}`.trim();
const byTime = (a, b) => a.createdAt.localeCompare(b.createdAt);
// The hotel number a phone texts: the ACS number in the countries it serves, Infobip's everywhere else.
const hotelLine = (status, phone, countries = []) =>
  (status.from && (!countries.length || countries.some((code) => phone?.startsWith(code))) ? status.from : status.infobip?.sender) ?? status.from ?? null;

function threadsOf(messages) {
  const map = new Map();
  for (const m of [...messages].sort(byTime)) {
    const key = threadKey(m);
    if (!key) continue;
    const t = map.get(key) ?? { key, phone: m.phone, handset: m.handset ?? null, messages: [], name: null, last: null, verified: null };
    t.messages.push(m);
    t.last = m;
    if (m.name) t.name = m.name;
    if (m.direction === "in" && !m.handset) t.verified = m.verified ?? null;
    map.set(key, t);
  }
  return [...map.values()].sort((a, b) => b.last.createdAt.localeCompare(a.last.createdAt));
}

/** The guest wrote last, moments ago: the concierge is writing its answer. */
function useTyping(messages) {
  const last = messages.at(-1);
  const typing = Boolean(last && last.direction === "in" && last.kind !== "keyword" && Date.now() - Date.parse(last.createdAt) < TYPING_MS);
  const [, tick] = useState(0);
  useEffect(() => {
    if (!typing) return;
    const timer = setTimeout(() => tick((n) => n + 1), TYPING_MS);
    return () => clearTimeout(timer);
  }, [typing]);
  return typing;
}

function Typing({ className }) {
  return (
    <li className={`${className} sms-typing`} aria-label="Writing a reply">
      <i />
      <i />
      <i />
    </li>
  );
}

/** The hotel's side of a thread: the guest's texts on the left, the hotel's on the right with their delivery state. */
function Bubbles({ messages, team, onOpenWorkflow }) {
  const end = useRef(null);
  const typing = useTyping(messages);
  useEffect(() => {
    end.current?.scrollIntoView({ block: "nearest" });
  }, [messages.length, typing]);
  return (
    <ol className="wa-bubbles">
      {messages.map((m) => {
        const out = m.direction === "out";
        const status = STATUS[m.status];
        const StatusIcon = status?.icon;
        const agent = out && m.agentKey ? agentOf(team, m.agentKey) : null;
        const who = m.author === "operator" ? "Front desk" : (agent?.name ?? "Hotel");
        const kind = KIND_LABEL[m.kind];
        return (
          <li key={m.id} className={`wa-bubble ${out ? "is-out" : "is-in"}${m.status === "failed" ? " is-failed" : ""}${m.status === "preview" ? " is-pending" : ""}${m.status === "simulated" ? " is-simulated" : ""}`}>
            {out && (
              <span className="wa-author">
                {who}
                {kind && kind !== who && <> · {kind}</>}
                {m.name && m.kind !== "chat" && <> · to {m.name}</>}
              </span>
            )}
            {m.kind === "keyword" && <span className="wa-author">Opt-out keyword: the hotel stops or resumes texting this number</span>}
            <span className="wa-text" dir="auto" data-raw>
              {m.text}
            </span>
            <span className="wa-meta">
              {m.workflowId && onOpenWorkflow && (
                <button type="button" className="wa-link" onClick={() => onOpenWorkflow(m.workflowId)} title="Open the mission">
                  <Workflow size={11} aria-hidden="true" /> mission
                </button>
              )}
              {out && m.segments > 1 && <span title="Long texts travel as several SMS parts and are joined on the phone">{m.segments} parts</span>}
              <time dateTime={m.createdAt} title={new Date(m.createdAt).toLocaleString()}>
                {timeOfDay(m.createdAt)}
              </time>
              {out && StatusIcon && (
                <span className={`wa-tick wa-tick-${status.tone}`} title={m.via === "infobip" ? `${status.label} · through Infobip` : status.label}>
                  <StatusIcon size={13} aria-label={status.label} />
                </span>
              )}
            </span>
            {out && m.reason && ["failed", "preview", "simulated"].includes(m.status) && <span className="wa-reason">{plainDetail(m.reason)}</span>}
          </li>
        );
      })}
      {typing && <Typing className="wa-bubble is-out" />}
      <li ref={end} aria-hidden="true" />
    </ol>
  );
}

/** The guest's phone, in the console: the presenter texts the hotel as a guest and sees the replies as the guest would. */
function Handset({ data, guests, guestId, onGuest, config, onSent }) {
  const guest = guests.find((g) => g.id === guestId) ?? null;
  const line = hotelLine(data.status, guest?.phone, config.sms?.countries);
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState(null);
  const end = useRef(null);
  const messages = useMemo(
    () => data.messages.filter((m) => m.handset === guestId || (m.direction === "out" && !m.handset && m.kind === "update" && m.guestId === guestId && m.status !== "simulated")).sort(byTime),
    [data.messages, guestId],
  );
  const typing = useTyping(messages.filter((m) => m.handset));
  useEffect(() => {
    end.current?.scrollIntoView({ block: "nearest" });
  }, [messages.length, typing]);

  async function send() {
    if (!guest || !draft.trim()) return;
    setSending(true);
    setError(null);
    try {
      await api.smsHandset(guest.id, draft.trim());
      setDraft("");
      onSent(guest.id);
    } catch (err) {
      setError(err.message);
    } finally {
      setSending(false);
    }
  }

  return (
    <div className="sms-handset">
      <label className="sms-handset-who">
        <span>Text the hotel as</span>
        <select value={guestId ?? ""} onChange={(e) => onGuest(e.target.value)}>
          {guests.map((g) => (
            <option key={g.id} value={g.id}>
              {guestName(g)}
              {g.booking?.status === "CheckedIn" && g.booking.roomNumber ? ` · room ${g.booking.roomNumber}` : g.booking?.status === "Reserved" ? " · arriving" : ""}
            </option>
          ))}
        </select>
      </label>
      <div className="sms-phone" role="group" aria-label={`${guest ? guestName(guest) : "Guest"}'s phone (demo handset)`}>
        <div className="sms-phone-status" aria-hidden="true">
          <span>{new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: config.timeZone }).format(new Date())}</span>
          <span className="sms-phone-notch" />
          <span>5G</span>
        </div>
        <div className="sms-phone-head">
          <span className="sms-phone-avatar" aria-hidden="true">
            {config.hotelBrand
              .split(/\s+/)
              .map((w) => w[0])
              .join("")
              .slice(0, 2)}
          </span>
          <strong>{config.hotelBrand}</strong>
          <small>{line ? formatPhone(line) : "Hotel"} · Text message</small>
        </div>
        <ol className="sms-phone-thread">
          {messages.length === 0 && (
            <li className="sms-phone-empty">
              Text the hotel as {guest ? guest.firstName : "a guest"}: a late check-out, a table for dinner, a taxi or a problem in the room. {config.agentName} answers by SMS.
            </li>
          )}
          {messages.map((m) => (
            <li key={m.id} className={`sms-phone-msg ${m.direction === "in" ? "is-mine" : "is-hotel"}`}>
              <span dir="auto" data-raw>
                {m.text}
              </span>
              {m.status === "preview" && <small>Mission update · shown here, not sent to a real phone</small>}
            </li>
          ))}
          {typing && <Typing className="sms-phone-msg is-hotel" />}
          <li ref={end} aria-hidden="true" />
        </ol>
        <div className="sms-phone-input">
          <input
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                send();
              }
            }}
            placeholder="Text message"
            maxLength={640}
            aria-label="Text message"
            disabled={!guest}
          />
          <button type="button" disabled={sending || !guest || !draft.trim()} onClick={send} aria-label="Send">
            {sending ? <LoaderCircle size={15} className="spin" aria-hidden="true" /> : <Send size={15} aria-hidden="true" />}
          </button>
        </div>
      </div>
      <DemoText
        texts={DEMO.sms}
        disabled={sending}
        onFill={(text, item) => {
          // The walkthrough's client texted from this handset contact.
          if (guests.some((g) => g.id === item.from)) onGuest(item.from);
          setDraft(text);
        }}
      />
      {error && <div className="dz-problem is-error">{error}</div>}
      <p className="wa-note">
        <Smartphone size={13} aria-hidden="true" /> Demo handset: these texts take the same path to the AI as a real SMS, without a carrier.
      </p>
    </div>
  );
}

/** How the Infobip number hands over incoming texts, as its setting in Infobip says. */
function settingText(setting = {}) {
  const which = setting.keyword ? `texts that start with ${setting.keyword}` : "incoming texts";
  if (setting.state === "forwarding") return { tone: "done", text: `Infobip forwards ${which} to this app.` };
  if (setting.state === "pull") return { tone: "open", text: `Infobip keeps ${which} and the app collects them every 30 seconds.` };
  if (setting.state === "elsewhere") return { tone: "todo", text: `Infobip forwards ${which} to ${setting.target}, not to this app.` };
  if (setting.state === "stale") return { tone: "todo", text: `Infobip forwards ${which} to an old address of this app.` };
  if (setting.state === "none") return { tone: "todo", text: `Infobip drops ${which}: no action is set for them.` };
  if (setting.state === "other") return { tone: "open", text: `Infobip handles ${which} itself (${humanize(String(setting.type).toLowerCase())}).` };
  if (setting.state === "checking") return { tone: "open", text: "Checking the number's setting…" };
  if (setting.state === "skipped") return { tone: "open", text: `Forwarding is not set up${setting.reason ? `: ${setting.reason}` : ""}.` };
  return { tone: "open", text: `The number's setting could not be read${setting.reason ? `: ${setting.reason}` : ""}.` };
}

/** Infobip's trial texts only the number verified at sign-up: said plainly while it refuses the latest text. */
function TrialBanner({ trial }) {
  return (
    <div className="sms-trial" role="alert">
      <TriangleAlert size={15} aria-hidden="true" />
      <span>
        <strong>Infobip trial: only the verified number can receive.</strong> Add funds to the Infobip account, or verify {formatPhone(trial.phone)} in it. Texts to it are refused until then (last refused {timeAgo(trial.at)}).
      </span>
    </div>
  );
}

function deliveryText(m) {
  if (!m) return "No text sent through Infobip yet.";
  const to = m.name ?? formatPhone(m.phone);
  if (m.status === "delivered") return `Delivered to ${to} · ${timeAgo(m.deliveredAt ?? m.createdAt)}`;
  if (m.status === "failed") return `Not delivered to ${to}: ${m.reason ?? "no reason given"}${m.code ? ` (${m.code})` : ""} · ${timeAgo(m.createdAt)}`;
  return `Sent to ${to}, waiting for the delivery report · ${timeAgo(m.createdAt)}`;
}

/** Infobip for IT: the line's details, the last delivery result and what is left to set up for the demo phone. */
function InfobipSetup({ status, messages }) {
  const ib = status.infobip;
  const demo = status.demoPhone;
  const sent = messages.filter((m) => m.direction === "out" && m.via === "infobip" && m.status !== "sending");
  const demoLast = sent.find((m) => m.phone === demo && ["delivered", "failed"].includes(m.status));
  const registered = demoLast?.status === "delivered" ? "done" : demoLast && TRIAL_CODES.has(demoLast.code) ? "todo" : "open";
  const setting = settingText(ib.setting);
  const keyword = ib.setting?.keyword;
  const steps = [
    !ib.tokenSet && { state: "todo", text: <>Set the Infobip webhook token (a long random secret) in Admin › Communications, so Infobip can report deliveries and forward texts.</> },
    demo && {
      state: registered,
      text: <>Register {formatPhone(demo)} as a test number in your Infobip account: a trial account texts registered numbers only.</>,
      note: { done: "Done: texts reach it.", todo: "Not yet: Infobip refused the last text to it.", open: "The next text to it shows whether it is registered." }[registered],
    },
    setting.tone === "todo"
      ? {
          state: "todo",
          text: ib.dedicated ? (
            <>
              Press <b>Set up forwarding</b> (the app points {formatPhone(ib.sender)}'s incoming texts at <code>{ib.webhook}?token=…</code>), or set it in the Infobip portal: Channels and numbers, Numbers, {formatPhone(ib.sender)}, SMS, Inbound configuration, Forward to HTTP (JSON).
            </>
          ) : (
            <>
              In the Infobip portal (Channels and numbers, Numbers, {formatPhone(ib.sender)}, SMS, Inbound configuration), set {keyword ? <>the keyword <b>{keyword}</b></> : "the default action"} to <b>Pull</b> (the app collects texts every 30 seconds) or <b>Forward to HTTP</b>: <code>{ib.webhook}?token=…</code> (JSON).
            </>
          ),
          note: setting.text,
        }
      : {
          state: setting.tone,
          text: (
            <>
              Optional: in the Infobip portal, set {keyword ? <>the keyword <b>{keyword}</b> on {formatPhone(ib.sender)}</> : formatPhone(ib.sender)} to forward incoming texts to <code>{ib.webhook}?token=…</code> (JSON). Without it the app collects them every 30 seconds.
            </>
          ),
          note: ib.setting?.state === "pull" ? null : setting.text,
        },
  ].filter(Boolean);
  const left = steps.filter((s) => s.state === "todo").length;
  return (
    <details className="wa-infobip">
      <summary>
        Set-up for IT · Infobip text messages{left > 0 && <span className="chip chip-warn sms-left">{left} to do</span>}
      </summary>
      <dl className="sms-ib-facts">
        <div>
          <dt>Provider</dt>
          <dd>Infobip · from {formatPhone(ib.sender)}</dd>
        </div>
        <div>
          <dt>Webhook (delivery reports and incoming texts)</dt>
          <dd>
            <code>{ib.webhook}?token=…</code>
          </dd>
        </div>
        <div>
          <dt>Incoming texts</dt>
          <dd>
            {setting.text}
            {ib.lastInbound && ` Last one ${timeAgo(ib.lastInbound.at)}, ${ib.lastInbound.via === "webhook" ? "forwarded" : "collected"}.`}
          </dd>
        </div>
        {keyword && (
          <div>
            <dt>Replies</dt>
            <dd>
              Shared trial number: a text reaches the hotel only when it starts with <b>{keyword}</b>, and mission texts tell guests so. A dedicated Infobip number needs no keyword.
            </dd>
          </div>
        )}
        <div>
          <dt>Last delivery result</dt>
          <dd>{deliveryText(sent[0])}</dd>
        </div>
      </dl>
      <strong>Checklist</strong>
      <ul className="sms-check">
        {steps.map((step, i) => {
          const Icon = STEP_ICON[step.state];
          return (
            <li key={i} className={`is-${step.state}`}>
              <Icon size={14} aria-hidden="true" />
              <span>
                {step.text}
                {step.note && <small>{step.note}</small>}
              </span>
            </li>
          );
        })}
      </ul>
    </details>
  );
}

/** How IT connects a partner number for the countries the hotel's own number cannot text. */
function PartnerSetup() {
  return (
    <details className="wa-infobip">
      <summary>Set-up for IT · texting guests in other countries</summary>
      <strong>Text Qatar and 190+ countries through Infobip</strong>
      <ol>
        <li>In Infobip, use a two-way SMS number (the trial includes one) and create an API key that can send texts and read incoming texts, delivery logs and number settings.</li>
        <li>
          Set the Infobip account's base URL and SMS number, and its API key and webhook token, in Admin › Communications (the key and token are kept in the app's Key Vault, write-only). Texts to countries the hotel's number cannot reach then go out through Infobip, and replies come back to the AI.
        </li>
        <li>
          Optional: set the number to forward incoming texts to <code>https://&lt;this app&gt;/api/sms/infobip?token=&lt;token&gt;</code>; otherwise the app collects them every 30 seconds.
        </li>
      </ol>
      <small className="sms-alt">
        Or ACS Messaging Connect: an Infobip number inside the Communication Services resource (<code>SMS_MC_FROM</code>, <code>SMS_MC_API_KEY</code>).
      </small>
    </details>
  );
}

function ChannelPanel({ data, onSaved }) {
  const { status, settings } = data;
  const ib = status.infobip;
  const listening = status.listening || Boolean(ib?.listening);
  const problem = ib && !ib.listening ? ib.error : listening ? null : status.error;
  const [busy, setBusy] = useState(null);
  const [error, setError] = useState(null);
  const run = async (key, call) => {
    setBusy(key);
    setError(null);
    try {
      onSaved(await call());
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(null);
    }
  };
  const save = (patch) => run("save", () => api.smsSettings(patch));
  const forwarded = ib?.setting?.state === "forwarding";
  return (
    <>
      {ib?.trial && <TrialBanner trial={ib.trial} />}
      <dl className="wa-facts">
        <div>
          <dt>{ib && status.from ? "Hotel's SMS numbers" : "Hotel's SMS number"}</dt>
          <dd>
            {ib ? (
              <>
                <span className="sms-line">
                  <b>{formatPhone(ib.sender)}</b>
                  <small>{ib.dedicated ? "Dedicated two-way number, no keyword needed · Qatar and every other country, through Infobip" : "Qatar and every other country, through Infobip"}</small>
                </span>
                {status.from && (
                  <span className="sms-line">
                    <b>{formatPhone(status.from)}</b>
                    <small>
                      {status.reaches ?? "its own country"}
                      {status.tollFree && " · toll-free"}
                    </small>
                  </span>
                )}
              </>
            ) : (
              <>
                {status.from ? formatPhone(status.from) : "not set"}
                {status.tollFree && <small> toll-free</small>}
              </>
            )}
          </dd>
        </div>
        {!ib && (
          <div>
            <dt>Real texts reach</dt>
            <dd>
              {status.reaches ?? "the countries the sender is enabled for"}
              {status.messagingConnect?.configured ? (
                <small>
                  {" "}
                  and every other country through a local partner number, {formatPhone(status.messagingConnect.from)}.
                </small>
              ) : (
                <small> The hotel's number texts within its own country; other countries need a local sender (see Set-up for IT).</small>
              )}
            </dd>
          </div>
        )}
        <div>
          <dt>Incoming texts</dt>
          <dd>
            {listening ? (
              <span className="chip chip-ok">
                <Radio size={11} aria-hidden="true" /> Listening
              </span>
            ) : (
              <span className="chip chip-bad">Not listening</span>
            )}
            {ib && <small>{INBOUND_LABEL[ib.inbound]}</small>}
            {problem && <small className="wa-error"> {problem}</small>}
            {ib?.dedicated && (
              <span className="wa-actions">
                <button type="button" className="btn-small" disabled={Boolean(busy)} onClick={() => run("forwarding", api.smsForwarding)} data-perm="integrations.manage">
                  {busy === "forwarding" ? <LoaderCircle size={13} className="spin" aria-hidden="true" /> : status.hosted && !forwarded ? <PlugZap size={13} aria-hidden="true" /> : <RefreshCw size={13} aria-hidden="true" />}
                  {status.hosted && !forwarded ? " Set up forwarding" : " Check again"}
                </button>
              </span>
            )}
          </dd>
        </div>
        <div>
          <dt>AI replies</dt>
          <dd>{AI_REPLIES[status.aiReplies]}</dd>
        </div>
      </dl>
      {ib ? <InfobipSetup status={status} messages={data.messages} /> : !status.messagingConnect?.configured && <PartnerSetup />}
      <div className="wa-toggles">
        <strong>Mission updates by SMS</strong>
        <label className="dz-check">
          <input type="checkbox" checked={settings.notifyGuests} disabled={Boolean(busy)} onChange={(e) => save({ notifyGuests: e.target.checked })} />
          <span>
            <strong>Guests</strong>
            <small>Booking, pickup and room updates the agents email to a guest also go to the guest's mobile as a text.</small>
          </span>
        </label>
        <label className="dz-check">
          <input type="checkbox" checked={settings.notifyTeam} disabled={Boolean(busy)} onChange={(e) => save({ notifyTeam: e.target.checked })} />
          <span>
            <strong>Team and partners</strong>
            <small>Staff and partner emails also go to their mobile as a text.</small>
          </span>
        </label>
      </div>
      {error && <div className="dz-problem is-error">{error}</div>}
      <p className="wa-note">
        <ShieldCheck size={13} aria-hidden="true" /> STOP from a phone ends texts to that number until it sends START; the AI never answers those keywords.
      </p>
    </>
  );
}

export default function SmsView({ data, guests, team, config, tabs, onOpenWorkflow, onUpdated }) {
  const threads = useMemo(() => threadsOf(data.messages), [data.messages]);
  const people = useMemo(() => [...guests].sort((a, b) => (STAY_ORDER[a.booking?.status] ?? 3) - (STAY_ORDER[b.booking?.status] ?? 3) || a.lastName.localeCompare(b.lastName)), [guests]);
  const [selected, setSelected] = useState(null);
  const [handsetGuestId, setHandsetGuestId] = useState(null);
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState(null);
  const thread = threads.find((t) => t.key === selected) ?? threads[0] ?? null;
  const handsetGuest = people.find((g) => g.id === handsetGuestId) ?? people.find((g) => g.id === thread?.handset) ?? people[0] ?? null;
  const sent = data.messages.filter((m) => m.direction === "out" && ["sent", "delivered"].includes(m.status)).length;
  const received = data.messages.filter((m) => m.direction === "in").length;

  async function send() {
    if (!thread || !draft.trim()) return;
    setSending(true);
    setError(null);
    try {
      await api.sendSms({ to: thread.phone, handset: thread.handset, text: draft.trim() });
      setDraft("");
    } catch (err) {
      setError(err.message);
    } finally {
      setSending(false);
    }
  }

  return (
    <div className="wa sms">
      <div className="mail-bar">
        {tabs}
        <div className="mail-proof">
          <span className="mail-proof-icon sms-proof-icon">
            <MessageSquareText size={18} aria-hidden="true" />
          </span>
          <div>
            <strong>SMS · the AI agents' texts, from the hotel's own number</strong>
            <span>
              From {[data.status.infobip?.sender, data.status.from].filter(Boolean).map(formatPhone).join(" and ") || "the hotel's SMS number"} · incoming texts and delivery reports arrive live · {config.agentName} answers with the same skills as on the phone
            </span>
          </div>
        </div>
        <div className="mail-stats">
          <span>
            <Send size={14} aria-hidden="true" /> {sent} sent
          </span>
          <span>
            <MessageSquareText size={14} aria-hidden="true" /> {received} received
          </span>
        </div>
      </div>

      <aside className="panel wa-threads" aria-label="Text threads">
        <header className="panel-head">
          <MessageSquareText size={16} aria-hidden="true" /> Texts
          <span className="panel-sub">{threads.length}</span>
        </header>
        <ol className="wa-thread-items">
          {threads.length === 0 && <li className="panel-empty">Text threads appear here: guests texting {config.agentName}, her replies, mission updates and anything a colleague sends.</li>}
          {threads.map((t) => (
            <li key={t.key}>
              <button type="button" className={`wa-thread${t.key === thread?.key ? " is-selected" : ""}`} onClick={() => setSelected(t.key)}>
                <span className="wa-avatar">{t.handset ? <Smartphone size={16} aria-hidden="true" /> : <MessageSquareText size={16} aria-hidden="true" />}</span>
                <span className="wa-thread-main">
                  <strong>{t.name ?? formatPhone(t.phone)}</strong>
                  <small>
                    {t.last.direction === "out" ? "Hotel: " : ""}
                    {t.last.text.slice(0, 70)}
                  </small>
                </span>
                <span className="wa-thread-side">
                  <time>{timeAgo(t.last.createdAt)}</time>
                  {t.handset && <span className="sms-handset-tag">demo handset</span>}
                </span>
              </button>
            </li>
          ))}
        </ol>
      </aside>

      <section className="panel wa-chat" aria-label="Text thread">
        {thread ? (
          <>
            <header className="wa-chat-head">
              <span className="wa-avatar">{thread.handset ? <Smartphone size={16} aria-hidden="true" /> : <MessageSquareText size={16} aria-hidden="true" />}</span>
              <span className="wa-chat-id">
                <strong>{thread.name ?? formatPhone(thread.phone)}</strong>
                <small>{thread.phone ? formatPhone(thread.phone) : "no mobile number"}</small>
              </span>
              <VerifiedChip verified={thread.verified} />
              {thread.handset ? <span className="chip chip-info">Demo handset · same path to the AI, no carrier</span> : <span className="chip chip-ok">{thread.messages.findLast((m) => m.via)?.via === "infobip" ? "SMS · through Infobip" : "SMS"}</span>}
            </header>
            <div className="wa-chat-body">
              <Bubbles messages={thread.messages} team={team} onOpenWorkflow={onOpenWorkflow} />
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
                placeholder="Reply as the front desk… (Enter to send)"
                rows={2}
                maxLength={640}
                aria-label="Text message"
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
            <p>No texts yet. Use the demo handset on the right to text the hotel as a guest, and {config.agentName} answers by SMS; mission updates to guests appear here too.</p>
          </div>
        )}
      </section>

      <aside className="panel wa-side sms-side" aria-label="SMS channel">
        <header className="panel-head">
          <Smartphone size={16} aria-hidden="true" /> Guest's phone
        </header>
        <div className="wa-side-body">
          <Handset data={data} guests={people} guestId={handsetGuest?.id ?? null} onGuest={setHandsetGuestId} config={config} onSent={(id) => setSelected(`handset:${id}`)} />
          <ChannelPanel data={data} onSaved={onUpdated} />
        </div>
      </aside>
    </div>
  );
}
