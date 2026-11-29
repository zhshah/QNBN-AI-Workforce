import { useEffect, useState } from "react";
import { Ban, BellRing, Bot, BriefcaseBusiness, CalendarClock, CircleAlert, CircleCheck, Download, ExternalLink, FlaskConical, LayoutDashboard, ListChecks, LoaderCircle, MessageSquare, MousePointerClick, Plug, RefreshCw, Reply, Send, ShieldAlert, SlidersHorizontal, TriangleAlert, UserCheck, UserMinus, UserPlus, Users } from "lucide-react";
import { api } from "../../api.js";
import { timeAgo } from "../../format.js";
import AdaptiveCard from "./AdaptiveCard.jsx";
import ApprovalSimulator from "./ApprovalSimulator.jsx";
import TeamsMark from "./TeamsMark.jsx";
import { teamsStore, useTeams } from "./teamsStore.js";
import "./teams.css";

const LOG = {
  install: [UserPlus, "ok"],
  uninstall: [UserMinus, "muted"],
  "approval.sent": [Send, "info"],
  "approval.unsent": [CircleAlert, "warn"],
  "approval.decided": [CircleCheck, "ok"],
  "approval.updated": [RefreshCw, "muted"],
  "approval.refused": [ShieldAlert, "bad"],
  simulated: [MousePointerClick, "info"],
  notify: [BellRing, "info"],
  digest: [CalendarClock, "info"],
  test: [FlaskConical, "info"],
  settings: [SlidersHorizontal, "muted"],
  "chat.in": [MessageSquare, "muted"],
  "chat.out": [Reply, "muted"],
  assign: [BriefcaseBusiness, "ok"],
  "assign.refused": [ShieldAlert, "bad"],
  error: [TriangleAlert, "bad"],
  ignored: [Ban, "muted"],
};

const FILTERS = [
  { id: "all", label: "All" },
  { id: "approvals", label: "Approvals", test: (e) => e.kind.startsWith("approval") },
  { id: "agents", label: "AI agents", test: (e) => Boolean(e.agent) },
  { id: "alerts", label: "Alerts", test: (e) => ["notify", "digest", "test"].includes(e.kind) },
  { id: "chat", label: "Chat", test: (e) => e.kind.startsWith("chat") || e.kind.startsWith("assign") },
];

const WHAT = [
  { key: "approvals", label: "Approvals", hint: "Purchase orders, AI agents' requests and autonomous decisions, to the people whose role may approve them" },
  { key: "attention", label: "Missions that need a person", hint: "When a mission stops and waits for staff" },
  { key: "completed", label: "Missions completed", hint: "With the value the agents created" },
  { key: "vip", label: "VIP arrivals", hint: "A brief when a Platinum or VIP guest checks in" },
  { key: "digest", label: "Daily digest", hint: "Today's figures at the time below (hotel time)" },
  { key: "practice", label: "The autopilot's practice missions", hint: "Off: only real missions reach Teams" },
];
const WHERE = [
  { key: "personal", label: "Personal chats", hint: "Each person's own chat with the app" },
  { key: "channel", label: "Team channels", hint: "Teams the app was added to" },
];

const STATUS_CHIP = { pending: ["Waiting", "warn"], approved: ["Approved", "ok"], rejected: ["Rejected", "bad"], expired: ["Closed", "muted"], cancelled: ["Cancelled", "muted"] };
const VIA = { teams: "in Microsoft Teams", app: "in the app", phone: "on the phone", email: "by email", policy: "by policy" };
const KIND = { mission: "Purchase order", request: "AI agent's request", decision: "Autonomous decision" };
const INBOUND = { message: "a message", invoke: "a card button", installationUpdate: "an install", conversationUpdate: "a membership change" };

const n = (value) => Number(value ?? 0).toLocaleString("en-US");
// Teams' documented deep link to a chat with a bot (its ID with the 28: prefix), with a message typed in.
const chatLink = (view) => (view.bot.id ? `https://teams.microsoft.com/l/chat/0/0?users=28:${encodeURIComponent(view.bot.id)}&message=help` : "https://teams.microsoft.com");
const initials = (name = "") =>
  name
    .split(/[\s@.]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0].toUpperCase())
    .join("");

function connection(view, installed, teamCount) {
  if (!view.configured) return { tone: "bad", text: "Not set up", hint: "The app has no Azure Bot yet: a Global Administrator sets it up in Admin › Microsoft Teams." };
  if (!view.enabled) return { tone: "muted", text: "Not reachable", hint: "Teams reaches the bot through the app's public address, and this server has none (PUBLIC_HOSTNAME): it shows the setup only." };
  if (!installed && !teamCount) return { tone: "warn", text: "Ready: add the app in Teams", hint: "Nobody has added the app yet. Download it below and upload it in Teams." };
  return { tone: "ok", text: "Connected", hint: view.lastInbound ? null : "Waiting for the first message from Teams" };
}

function Kpi({ value, label }) {
  return (
    <div className="tms-kpi">
      <strong>{value}</strong>
      <small>{label}</small>
    </div>
  );
}

function Toggle({ label, hint, checked, disabled, onChange }) {
  return (
    <label className={`tms-toggle${disabled ? " is-disabled" : ""}`} data-perm="integrations.manage">
      <input type="checkbox" role="switch" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
      <i aria-hidden="true" />
      <span>
        <strong>{label}</strong>
        {hint && <small>{hint}</small>}
      </span>
    </label>
  );
}

function Activity({ log, onOpenWorkflow }) {
  const [filter, setFilter] = useState("all");
  const test = FILTERS.find((f) => f.id === filter)?.test;
  const shown = test ? log.filter((e) => test(e)) : log;
  return (
    <>
      <div className="seg seg-mini tms-filter" role="group" aria-label="Show">
        {FILTERS.map((f) => (
          <button key={f.id} type="button" aria-pressed={filter === f.id} onClick={() => setFilter(f.id)}>
            {f.label}
          </button>
        ))}
      </div>
      <ol className="tms-log" aria-live="polite">
        {shown.slice(0, 80).map((e) => {
          const [Icon, tone] = e.agent ? [Bot, "info"] : (LOG[e.kind] ?? [ListChecks, "muted"]);
          return (
            <li key={e.id} className={`is-${e.ok === false ? "bad" : tone}`}>
              <span className="tms-log-icon">
                <Icon size={13} aria-hidden="true" />
              </span>
              <span className="tms-log-text">
                {e.text}
                {e.missionId && (
                  <button type="button" className="link-button" onClick={() => onOpenWorkflow?.(e.missionId)}>
                    {e.missionId}
                  </button>
                )}
              </span>
              <time dateTime={e.at} title={new Date(e.at).toLocaleString("en-GB")}>
                {e.clock}
              </time>
            </li>
          );
        })}
        {!shown.length && <li className="tms-empty">Nothing yet. Approvals, alerts and chats with the app show here as they happen.</li>}
      </ol>
    </>
  );
}

/** Who decides each kind of approval (Access management › Approvers), and whether they have the app to get the card. */
function Designated({ list, onNavigate }) {
  const named = list.filter((t) => t.people.length);
  return (
    <>
      <h4>
        <UserCheck size={14} aria-hidden="true" /> Designated approvers
        {onNavigate && (
          <button type="button" className="link-button tms-h4-link" onClick={() => onNavigate("access", "approvers")}>
            Change
          </button>
        )}
      </h4>
      <p className="tms-note">The first person who did not ask for it gets the card; the next stands in. Nobody approves their own request.</p>
      <ul className="tms-people tms-designated">
        {named.map((t) => (
          <li key={t.key}>
            <span className="tms-person">
              <strong>{t.label}</strong>
              <small>{t.people.map((p, i) => `${i + 1}. ${p.name}${p.note ? ` (${p.note})` : ""}`).join(" · ")}</small>
            </span>
            <span className={`chip chip-${t.people[0]?.hasApp ? "ok" : "warn"}`} title={t.people.map((p) => `${p.name}: ${p.hasApp ? "has the app" : "no app yet"}`).join("\n")}>
              {t.people[0]?.hasApp ? "Has the app" : "No app yet"}
            </span>
          </li>
        ))}
        {list.length > named.length && (
          <li>
            <span className="tms-person">
              <strong>{list.filter((t) => !t.people.length).map((t) => t.label).join(", ")}</strong>
              <small>Nobody nominated: people whose role may approve the amount</small>
            </span>
          </li>
        )}
      </ul>
    </>
  );
}

function Approvals({ list, onOpenWorkflow }) {
  if (!list.length) return <p className="tms-empty">No approval has gone to Teams yet. The next purchase order above the threshold, request from an AI agent or autonomous decision above the spend limit will.</p>;
  return (
    <ul className="tms-approvals">
      {list.map((a) => {
        const [state, tone] = STATUS_CHIP[a.status] ?? [a.status, "muted"];
        const d = a.decided;
        return (
          <li key={a.key}>
            <div className="tms-approval-head">
              <span>
                <small>
                  {a.kicker ?? KIND[a.kind]}
                  {a.amount != null ? ` · QAR ${n(a.amount)}` : ""}
                  {a.practice ? " · practice" : ""}
                </small>
                <strong>{a.title}</strong>
              </span>
              <span className={`chip chip-${tone}`}>{state}</span>
            </div>
            <div className="tms-approval-meta">
              <span>{a.sentTo.length ? `Card sent at ${a.sentTo[0].clock} to ${a.sentTo.map((s) => s.name).join(", ")}` : "Not sent: nobody who may approve it had the app in Teams"}</span>
              {d && (
                <span className={d.via === "teams" ? "is-teams" : undefined}>
                  {d.via === "teams" && <TeamsMark size={12} />}
                  {STATUS_CHIP[a.status]?.[0] ?? "Closed"}
                  {d.by ? ` by ${d.by}` : ""}
                  {d.via ? ` ${VIA[d.via] ?? d.via}` : ""}
                  {d.clock ? ` at ${d.clock}` : ""}
                  {d.comment ? `: “${d.comment}”` : ""}
                  {d.note ? ` · ${d.note}` : ""}
                  {a.simulated ? ` · simulated from the console by ${a.simulated.by}` : ""}
                </span>
              )}
              {a.missionId && (
                <button type="button" className="link-button" onClick={() => onOpenWorkflow?.(a.missionId)}>
                  Open {a.missionId}
                </button>
              )}
            </div>
          </li>
        );
      })}
    </ul>
  );
}

function Preview({ view }) {
  const { preview } = view;
  return (
    <div className="tms-preview">
      <div className="tms-chat">
        <div className="tms-chat-bar">
          <TeamsMark size={16} />
          <strong>{view.app.name}</strong>
          <small>Chat</small>
        </div>
        <div className="tms-chat-body">
          <span className="tms-chat-avatar" aria-hidden="true">
            {initials(view.app.name)}
          </span>
          <div className="tms-chat-msg">
            <span className="tms-chat-meta">{view.app.name}</span>
            <AdaptiveCard card={preview.card} />
          </div>
        </div>
      </div>
      <p className="tms-note">{preview.sample ? "A sample approval card: the next real one shows here." : `The card approvers got in Teams for ${preview.ref.replace(/^\w+:/, "")}, with its current state: decided cards update in every chat.`}</p>
    </div>
  );
}

function TeamsView({ view, onOpenWorkflow, onNavigate, page }) {
  const [busy, setBusy] = useState(null);
  const [result, setResult] = useState(null);
  const [tab, setTab] = useState(() => (view.log.length ? "activity" : "preview"));
  const [mode, setMode] = useState(page === "simulator" ? "simulator" : "overview");
  // A link to the page (?view=platform&section=teams:simulator) opens that mode.
  useEffect(() => {
    if (page === "simulator" || page === "overview") setMode(page);
  }, [page]);
  const installed = view.people.filter((p) => p.status === "installed");
  const teamCount = view.teams.filter((t) => t.status === "installed").length;
  const status = connection(view, installed.length, teamCount);
  const lastIn = view.lastInbound;

  const run = async (what, fn, done) => {
    setBusy(what);
    setResult(null);
    try {
      const answer = await fn();
      if (done) setResult({ tone: "ok", text: done(answer) });
    } catch (error) {
      if (!error.denied) setResult({ tone: "bad", text: error.message });
    } finally {
      setBusy(null);
      teamsStore.refresh();
    }
  };
  const save = (patch) => run("settings", () => api.teamsSettings(patch));

  return (
    <div className="tms">
      <header className={`tms-hero${mode === "simulator" ? " is-compact" : ""}`}>
        <span className="tms-hero-mark">
          <TeamsMark size={34} title="Microsoft Teams" />
        </span>
        <div className="tms-hero-text">
          <span className="tms-kicker">Microsoft Teams · Azure Bot Service</span>
          <h2>{view.app.name} in Microsoft Teams</h2>
          <p>Approval cards, alerts and chats with the agents by name, in Teams.</p>
        </div>
        <div className="tms-kpis">
          <Kpi value={n(installed.length)} label={`${installed.length === 1 ? "person has" : "people have"} the app`} />
          <Kpi value={n(view.today.approvalsSent)} label="approvals sent to Teams today" />
          <Kpi value={n(view.today.decidedInTeams)} label="decided in Teams today" />
          <Kpi value={n(view.today.agentChats ?? 0)} label="messages to AI agents today" />
          <Kpi value={n(view.today.alerts)} label="alerts and digests today" />
        </div>
      </header>

      <div className="tms-modes" role="tablist" aria-label="Microsoft Teams">
        <div className="seg seg-light">
          <button type="button" role="tab" aria-selected={mode === "overview"} aria-pressed={mode === "overview"} onClick={() => setMode("overview")}>
            <LayoutDashboard size={14} aria-hidden="true" /> Overview
          </button>
          <button type="button" role="tab" aria-selected={mode === "simulator"} aria-pressed={mode === "simulator"} onClick={() => setMode("simulator")}>
            <MousePointerClick size={14} aria-hidden="true" /> Approval simulator
          </button>
        </div>
        <small>{mode === "simulator" ? "For demos: an AI agent asks, the approver decides in Teams (pressed here as them), and the agent finishes the job." : "Connection, what goes to Teams, who has the app and what happened."}</small>
      </div>

      {mode === "simulator" ? (
        <ApprovalSimulator appName={view.app.name} onOpenWorkflow={onOpenWorkflow} />
      ) : (
      <div className="tms-grid">
        <section className="tms-card" aria-label="Connection">
          <header className="tms-card-head">
            <Plug size={16} aria-hidden="true" />
            <h3>Connection</h3>
            <span className={`chip chip-${status.tone}`}>{status.text}</span>
            {view.test && <span className="chip chip-warn">Test mode</span>}
          </header>
          {status.hint && <p className="tms-note">{status.hint}</p>}
          <dl className="tms-facts">
            <dt>Bot</dt>
            <dd>
              {view.bot.name}
              <small>{view.bot.service}</small>
            </dd>
            <dt>Identity</dt>
            <dd>
              {view.bot.identity ?? "The app's managed identity"}
              <small>{view.bot.auth === "app-registration" ? "Its secret is set in Admin › Microsoft Teams, kept in Key Vault." : "No password or secret."} Every message from Teams carries a signed token the app checks.</small>
            </dd>
            <dt>Endpoint</dt>
            <dd className="tms-mono">{view.bot.endpoint ?? "https://<the app's address>/api/teams/messages"}</dd>
            <dt>Organisation</dt>
            <dd>
              {view.bot.tenantId ? `Microsoft Entra tenant ${view.bot.tenantId.slice(0, 8)}…` : "Any"}
              <small>Messages from other organisations are ignored</small>
            </dd>
            <dt>Teams app</dt>
            <dd>
              Version {view.app.version}
              <small>Manifest {view.app.manifestVersion} · personal app, teams and group chats</small>
            </dd>
            <dt>Last from Teams</dt>
            <dd>{lastIn ? `${INBOUND[lastIn.type] ?? lastIn.type}${lastIn.from ? ` from ${lastIn.from}` : ""} · ${timeAgo(lastIn.at)}` : "Nothing yet"}</dd>
          </dl>
          <div className="tms-setup">
            <h4>Add the app in Teams</h4>
            <a className="btn-primary tms-download" href="/api/teams/app-package" download>
              <Download size={15} aria-hidden="true" /> Download the Teams app
            </a>
            <ol>
              <li>
                In Teams, open <b>Apps</b> › <b>Manage your apps</b> › <b>Upload an app</b> › <b>Upload a custom app</b> and choose the file.
              </li>
              <li>
                Select <b>Add</b>. For alerts in a channel too, choose <b>Add to a team</b>.
              </li>
              <li>
                Say <b>help</b> to the app (
                <a href={chatLink(view)} target="_blank" rel="noreferrer">
                  open the chat
                </a>
                ). Approvals already waiting for you arrive right away.
              </li>
            </ol>
          </div>
          <div className="tms-buttons">
            <button type="button" className="btn-secondary" disabled={!view.enabled || Boolean(busy)} onClick={() => run("test", api.teamsTest, (r) => `Test message sent to ${r.sent} of ${r.of} chats`)} data-perm="integrations.manage">
              {busy === "test" ? <LoaderCircle size={15} className="spin" aria-hidden="true" /> : <FlaskConical size={15} aria-hidden="true" />} Send a test message
            </button>
            <button type="button" className="btn-secondary" disabled={!view.enabled || Boolean(busy)} onClick={() => run("digest", api.teamsDigest, (r) => `Today's digest sent to ${r.sent} chat${r.sent === 1 ? "" : "s"}`)} data-perm="integrations.manage">
              {busy === "digest" ? <LoaderCircle size={15} className="spin" aria-hidden="true" /> : <CalendarClock size={15} aria-hidden="true" />} Send today's digest now
            </button>
          </div>
          {result && (
            <p className={`tms-result is-${result.tone}`} role="status">
              {result.text}
            </p>
          )}
        </section>

        <section className="tms-card" aria-label="What goes to Teams">
          <header className="tms-card-head">
            <SlidersHorizontal size={16} aria-hidden="true" />
            <h3>What goes to Teams</h3>
          </header>
          <div className="tms-toggles">
            {WHAT.map((s) => (
              <Toggle key={s.key} label={s.label} hint={s.hint} checked={Boolean(view.settings[s.key])} disabled={busy === "settings"} onChange={(on) => save({ [s.key]: on })} />
            ))}
            <label className="tms-time" data-perm="integrations.manage">
              Digest at
              <input
                key={view.settings.digestTime}
                type="time"
                defaultValue={view.settings.digestTime}
                disabled={!view.settings.digest}
                onBlur={(e) => e.target.value && e.target.value !== view.settings.digestTime && save({ digestTime: e.target.value })}
                onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
              />
              <small>{view.digest.lastAt ? `last sent ${timeAgo(view.digest.lastAt)}` : "not sent yet"}</small>
            </label>
          </div>
          <h4>Where alerts go</h4>
          <div className="tms-toggles">
            {WHERE.map((s) => (
              <Toggle key={s.key} label={s.label} hint={s.hint} checked={Boolean(view.settings[s.key])} disabled={busy === "settings"} onChange={(on) => save({ [s.key]: on })} />
            ))}
          </div>
          <h4>
            <Users size={14} aria-hidden="true" /> Who has the app · {installed.length}
          </h4>
          <p className="tms-note">Approval cards go to the designated approvers below; a kind with nobody nominated goes to people whose role may approve the amount.</p>
          <ul className="tms-people">
            {view.people.map((p) => (
              <li key={p.aadObjectId} className={p.status === "installed" ? undefined : "is-removed"}>
                <span className="tms-avatar" aria-hidden="true">
                  {initials(p.name)}
                </span>
                <span className="tms-person">
                  <strong>{p.name}</strong>
                  <small>{p.status === "installed" ? p.roles.join(", ") || (p.inDirectory ? "No role in Access management" : "Not in the directory") : "Removed the app"}</small>
                </span>
                {p.status === "installed" && <span className={`chip chip-${p.canApprove ? "ok" : "muted"}`}>{p.canApprove ? (p.approvalLimit == null ? "Approves · no limit" : `Approves up to QAR ${n(p.approvalLimit)}`) : "No approvals"}</span>}
              </li>
            ))}
            {view.teams.map((t) => (
              <li key={`${t.name}-${t.channelName}`} className={t.status === "installed" ? undefined : "is-removed"}>
                <span className="tms-avatar is-team" aria-hidden="true">
                  <Users size={14} />
                </span>
                <span className="tms-person">
                  <strong>{t.name}</strong>
                  <small>{t.status === "installed" ? `Team · ${t.channelName}${t.installedBy ? ` · added by ${t.installedBy}` : ""}` : "The app was removed"}</small>
                </span>
                {t.status === "installed" && <span className="chip chip-info">Alerts and digest</span>}
              </li>
            ))}
            {!view.people.length && !view.teams.length && <li className="tms-empty">Nobody yet: download the app and add it in Teams.</li>}
          </ul>
          <Designated list={view.designated ?? []} onNavigate={onNavigate} />
        </section>

        <section className="tms-card tms-live" aria-label="Activity">
          <div className="seg seg-light tms-tabs" role="tablist" aria-label="Show">
            <button type="button" role="tab" aria-selected={tab === "activity"} aria-pressed={tab === "activity"} onClick={() => setTab("activity")}>
              <ListChecks size={14} aria-hidden="true" /> Activity
            </button>
            <button type="button" role="tab" aria-selected={tab === "approvals"} aria-pressed={tab === "approvals"} onClick={() => setTab("approvals")}>
              <CircleCheck size={14} aria-hidden="true" /> Approvals · {view.approvals.length}
            </button>
            <button type="button" role="tab" aria-selected={tab === "preview"} aria-pressed={tab === "preview"} onClick={() => setTab("preview")}>
              <TeamsMark size={14} mono /> Card in Teams
            </button>
            <a className="tms-open" href={chatLink(view)} target="_blank" rel="noreferrer" title="Opens your chat with the app in Microsoft Teams, with “help” typed in">
              <ExternalLink size={14} aria-hidden="true" /> Chat in Teams
            </a>
          </div>
          <div className="tms-live-body">
            {tab === "activity" && <Activity log={view.log} onOpenWorkflow={onOpenWorkflow} />}
            {tab === "approvals" && <Approvals list={view.approvals} onOpenWorkflow={onOpenWorkflow} />}
            {tab === "preview" && <Preview view={view} />}
          </div>
        </section>
      </div>
      )}
    </div>
  );
}

/** Platform › Microsoft Teams: the bot's connection, the app package, what goes to Teams, who has it and what happened. */
export default function TeamsPage({ onOpenWorkflow, onNavigate, page = null }) {
  const { view, error } = useTeams();
  if (!view)
    return (
      <div className="tms tms-loading">
        {error ? (
          `Could not load the Microsoft Teams page: ${error}`
        ) : (
          <>
            <LoaderCircle size={18} className="spin" aria-hidden="true" /> Loading Microsoft Teams…
          </>
        )}
      </div>
    );
  return <TeamsView view={view} onOpenWorkflow={onOpenWorkflow} onNavigate={onNavigate} page={page} />;
}
