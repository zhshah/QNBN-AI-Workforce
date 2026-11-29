import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Activity,
  ArrowUpRight,
  Ban,
  Check,
  ChevronDown,
  CircleDashed,
  CircleX,
  Disc,
  Eye,
  FilterX,
  Gavel,
  Hourglass,
  Inbox,
  ListChecks,
  LoaderCircle,
  Mail,
  MessageCircle,
  MessageSquareText,
  PhoneCall,
  Radar,
  RefreshCw,
  ScanFace,
  Search,
  Siren,
  Smartphone,
  Sparkles,
  UserCog,
  UsersRound,
  Workflow,
  X,
  Crosshair,
} from "lucide-react";
import { api } from "../../api.js";
import { duration, humanize, plainDetail, plural, shortDate, timeOfDay } from "../../format.js";
import { actorsFor, agentOf, STATUS, TYPE_ICON } from "../team.js";
import Avatar, { agentLook, personLook } from "../Avatar.jsx";
import { INBOUND_STATUS } from "../mail/Inbox.jsx";
import { CaseCard, CrmOpRow, D365Mark } from "../activity/CrmOps.jsx";
import "../activity/activity.css";
import "./agentOps.css";
import { agentDisplay } from "../agentIdentity.js";
import { useSettingsState } from "../shell/settingsStore.js";
import { inputsOfGroup } from "../value/valueLedger.js";
import ValueSource from "../value/ValueSource.jsx";

const PERIODS = [
  { days: 1, label: "Today" },
  { days: 3, label: "3 days" },
  { days: 7, label: "7 days" },
  { days: 30, label: "30 days" },
];
const DEFAULTS = { agent: "all", days: 1, type: "", status: "", trigger: "", q: "" };
const STORE_KEY = "agent-ops-filters";
const LIVE_REFRESH_MS = 1500;

const CATEGORY = { revenue: "Revenue", protected: "Protected", avoided: "Avoided", energy: "Energy", staff: "Staff time", aicost: "AI cost" };
const CATEGORY_SHORT = { revenue: "Revenue", protected: "Protected", avoided: "Avoided", energy: "Energy", staff: "Staff", aicost: "AI" };
// Same palette as the value ledger in Autonomous ops.
const CATEGORY_COLOR = { revenue: "var(--accent)", protected: "var(--accent-2)", avoided: "var(--gold)", energy: "#5f8f6e", staff: "oklch(from var(--accent) 0.708 calc(c * 0.70) h)", aicost: "var(--bad)" };
const TRIGGER_ICON = { signal: Radar, alarm: Siren, conversation: MessageSquareText, email: Mail, operator: UserCog, iot: Activity, watch: Eye, goal: Crosshair, other: Workflow };
const STEP_STATE = {
  done: [Check, "Done"],
  running: [LoaderCircle, "Working"],
  waiting: [Hourglass, "Waiting"],
  failed: [CircleX, "Stopped"],
  skipped: [Ban, "Skipped"],
  preview: [Eye, "Preview"],
  pending: [CircleDashed, "Next"],
};
const CALL_STATE = { held: ["Waits for the conversation", "muted"], queued: ["Ready to call", "info"], claimed: ["Dialling", "live"], live: ["On the call", "live"] };
const OUTCOME = { completed: "Completed", ended_by_guest: "Ended", not_connected: "No answer", not_started: "Didn't start", failed: "Failed", declined: "Declined", voicemail: "Voicemail", callback_requested: "Call back requested", changes_requested: "Changes requested", wrong_person: "Wrong person" };
const DELIVERY = { sent: ["Sent", "ok"], delivered: ["Delivered", "ok"], read: ["Read", "ok"], simulated: ["Practice run · not sent", "muted"], preview: ["Preview · not sent", "info"], queued: ["Queued", "warn"], sending: ["Sending", "live"], held: ["Held", "warn"], failed: ["Failed", "bad"], cancelled: ["Not sent", "muted"] };
const CHANNEL_ICON = { email: Mail, inbound: Inbox, whatsapp: MessageCircle, sms: Smartphone };
const CHANNEL_NAME = { email: "Email", inbound: "Email received", whatsapp: "WhatsApp", sms: "SMS" };

const qar = (n) => `${n < 0 ? "−" : ""}QAR ${Math.abs(Math.round(n)).toLocaleString("en-US")}`;
function qarShort(n) {
  const a = Math.abs(n);
  const sign = n < 0 ? "−" : "";
  if (a >= 1e6) return `${sign}QAR ${(a / 1e6).toFixed(1)}M`;
  if (a >= 1e4) return `${sign}QAR ${Math.round(a / 1000)}K`;
  if (a >= 1000) return `${sign}QAR ${(a / 1000).toFixed(1)}K`;
  return `${sign}QAR ${Math.round(a)}`;
}
const minutes = (m) => (m >= 60 ? `${Math.floor(m / 60)} h ${Math.round(m % 60)} min` : `${m < 10 ? Number(m.toFixed(1)) : Math.round(m)} min`);
const lasted = (sec) => (sec >= 3600 ? `${Math.floor(sec / 3600)} h ${Math.round((sec % 3600) / 60)} min` : sec >= 60 ? `${Math.round(sec / 60)} min` : `${sec} s`);
const dayLabel = (ymd) => shortDate(ymd).replace(/ \w+$/, "");

/** Filters survive switching to the mission ledger and back (one browser tab). */
function storedFilters(team) {
  try {
    const saved = { ...DEFAULTS, ...JSON.parse(sessionStorage.getItem(STORE_KEY) ?? "{}") };
    if (saved.agent !== "all" && !agentOf(team, saved.agent)) saved.agent = "all";
    if (!PERIODS.some((p) => p.days === saved.days)) saved.days = 1;
    return saved;
  } catch {
    return DEFAULTS;
  }
}

function Faces({ keys, team, max = 4, lead = true }) {
  const shown = keys.slice(0, max);
  return (
    <span className="ao-faces" title={keys.map((k) => agentOf(team, k)?.name ?? k).join(", ")}>
      {shown.map((k, i) => {
        const agent = agentOf(team, k);
        return (
          <span key={k} className={`ao-face${lead && i === 0 ? " is-lead" : ""}`}>
            <Avatar look={agent ? agentLook(agent) : personLook(k)} />
          </span>
        );
      })}
      {keys.length > max && <span className="ao-face ao-face-more">+{keys.length - max}</span>}
    </span>
  );
}

function AgentCard({ agent, team, stats, selected, onSelect }) {
  const all = !agent;
  return (
    <button type="button" className={`ao-agent${selected ? " is-selected" : ""}${all ? " is-all" : ""}`} aria-pressed={selected} onClick={onSelect} title={agent?.summary ?? "The whole AI workforce"}>
      {all ? (
        <Faces keys={team.agents.map((a) => a.key)} team={team} max={3} lead={false} />
      ) : (
        <span className="ao-agent-face">
          <Avatar look={agentLook(agent)} />
        </span>
      )}
      <span className={`ao-agent-text${!all && agentDisplay(agent).roleFirst ? " is-role" : ""}`}>
        <strong>{all ? "All agents" : agentDisplay(agent).name}</strong>
        <small>{all ? `${team.agents.length} AI agents` : agentDisplay(agent).title}</small>
      </span>
      <span className="ao-agent-stats">
        <span>
          <b>{stats?.missions.total ?? "–"}</b> {stats?.missions.total === 1 ? "mission" : "missions"}
        </span>
        <em className={stats?.value.total ? "" : "is-zero"}>{stats ? qarShort(stats.value.total) : ""}</em>
      </span>
    </button>
  );
}

function Kpi({ icon: Icon, label, value, sub, tone = "" }) {
  return (
    <div className={`ao-kpi ${tone}`} title={sub}>
      <span className="ao-kpi-label">
        <Icon size={13} aria-hidden="true" /> {label}
      </span>
      <strong className="ao-kpi-value">{value}</strong>
      {sub && <span className="ao-kpi-sub">{sub}</span>}
    </div>
  );
}

function ValueKpi({ value, agentSelected, rates }) {
  const inputs = inputsOfGroup(useSettingsState().groups?.["value.ledger"]);
  const parts = Object.entries(value.byCategory).filter(([k, v]) => k !== "aicost" && v > 0);
  const gross = parts.reduce((sum, [, v]) => sum + v, 0);
  const legend = Object.entries(value.byCategory).filter(([, v]) => v !== 0);
  const assisted = agentSelected && value.assisted ? ` · ${qar(value.assisted)} on missions it helped with` : "";
  // The rates the value is worked out at, and whose figures they are (Admin › AI value & ROI).
  const basis = [rates ? `staff time at QAR ${rates.staffRatePerHour} an hour, AI calls at QAR ${Number(rates.aiCostPerCallMinute).toFixed(2)} a minute` : null, inputs?.note].filter(Boolean).join(" · ");
  return (
    <div className="ao-kpi is-value" title={`${legend.map(([k, v]) => `${CATEGORY[k]} ${qar(v)}`).join(" · ") || "No value booked yet"}${assisted}${basis ? `\n${basis}` : ""}`}>
      <span className="ao-kpi-label">
        <Sparkles size={13} aria-hidden="true" /> Value created
        {agentSelected && value.assisted ? <em className="ao-assisted">+{qarShort(value.assisted)} assisted</em> : null}
      </span>
      <strong className="ao-kpi-value">{qar(value.total)}</strong>
      <span className="ao-valuebar" aria-hidden="true">
        {parts.map(([k, v]) => (
          <i key={k} style={{ width: `${(v / gross) * 100}%`, background: CATEGORY_COLOR[k] }} />
        ))}
      </span>
      <span className="ao-legend">
        {legend.length ? (
          legend.map(([k, v]) => (
            <span key={k} style={{ "--c": CATEGORY_COLOR[k] }}>
              {CATEGORY_SHORT[k]} {qarShort(v).replace("QAR ", "")}
            </span>
          ))
        ) : (
          <span className="is-empty">Booked when missions complete</span>
        )}
      </span>
    </div>
  );
}

function Sparkline({ values }) {
  const max = Math.max(1, ...values);
  const points = values.map((v, i) => `${((i / Math.max(1, values.length - 1)) * 100).toFixed(1)},${(22 - (v / max) * 20).toFixed(1)}`).join(" ");
  return (
    <svg className="ao-spark" viewBox="0 0 100 24" preserveAspectRatio="none" aria-hidden="true">
      <polyline points={points} />
    </svg>
  );
}

/** The last 30 days from Microsoft Fabric, when the app is connected to it. */
function HistoryBadge({ history, agentKey }) {
  if (!history) return null;
  if (history.status === "loading") return <span className="ao-history is-muted">Reading 30 days from Microsoft Fabric…</span>;
  if (history.status !== "ok") return <span className="ao-history is-muted" title={history.note}>Microsoft Fabric history unavailable</span>;
  const rows = agentKey === "all" ? Object.values(history.agents) : [history.agents[agentKey]].filter(Boolean);
  if (!rows.length) return <span className="ao-history is-muted">No missions in the last 30 days in Microsoft Fabric</span>;
  const sum = (pick) => rows.reduce((total, r) => total + pick(r), 0);
  const series = rows[0].series.map((_, i) => sum((r) => r.series[i]));
  return (
    <span className="ao-history" title={`30-day history from Microsoft Fabric · ${history.from} to ${history.to}${history.stale ? " · last good answer" : ""}`}>
      <span className="ao-history-label">Last 30 days · Microsoft Fabric</span>
      <b>{sum((r) => r.led).toLocaleString("en-US")}</b> led
      {agentKey !== "all" && (
        <>
          {" "}
          · <b>{sum((r) => r.assisted).toLocaleString("en-US")}</b> assisted
        </>
      )}{" "}
      · <b>{qarShort(sum((r) => r.valueQar))}</b>
      <Sparkline values={series} />
    </span>
  );
}

function Hero({ agent, team, totals, data, filters, loading, onRefresh, onOpenAgent }) {
  const all = !agent;
  const m = totals.missions;
  const callCount = totals.calls.count + totals.conversations.count;
  const callMinutes = totals.calls.minutes + totals.conversations.minutes;
  const period = filters.days === 1 ? `Today · ${shortDate(data.today)}` : `${PERIODS.find((p) => p.days === filters.days).label} · ${dayLabel(data.from)} to ${dayLabel(data.today)}`;
  const callSub = [callMinutes ? minutes(callMinutes) : null, totals.calls.simulated ? `${totals.calls.simulated} practice` : null, totals.calls.voice ? `${totals.calls.voice} voice` : null, totals.conversations.count ? `${totals.conversations.count} guest conversation${totals.conversations.count === 1 ? "" : "s"}` : null].filter(Boolean).join(" · ");
  const messages = [`${totals.emails.count} email${totals.emails.count === 1 ? "" : "s"}`, totals.messages.whatsapp ? `${totals.messages.whatsapp} WhatsApp` : null, totals.messages.sms ? `${totals.messages.sms} SMS` : null].filter(Boolean).join(" · ");
  return (
    <header className="ao-hero">
      <div className="ao-hero-top">
        <div className="ao-id">
          {all ? (
            <Faces keys={team.agents.map((a) => a.key)} team={team} max={5} lead={false} />
          ) : (
            <span className="ao-id-face">
              <Avatar look={agentLook(agent)} />
            </span>
          )}
          <div className="ao-id-text">
            <span className="ao-eyebrow">
              {all ? "AI workforce" : agent.department} · {period}
            </span>
            <h2>
              {all ? "All agents" : agentDisplay(agent).name}
              <small>{all ? `${team.agents.length} AI agents handing work to each other` : agentDisplay(agent).title}</small>
            </h2>
          </div>
        </div>
        <HistoryBadge history={data.history} agentKey={filters.agent} />
        {!all && onOpenAgent && (
          <button type="button" className="btn-secondary ao-360" onClick={() => onOpenAgent(agent.key)} title={`${agent.name}'s jobs, workflows, permissions, memory, people and job rules`}>
            <ScanFace size={14} aria-hidden="true" /> Agent 360
          </button>
        )}
        <button type="button" className="ao-refresh" onClick={onRefresh} disabled={loading} title="Refresh now (it also refreshes by itself as the agents work)">
          <span className={`ao-live${loading ? " is-loading" : ""}`} aria-hidden="true" /> Live
          <RefreshCw size={13} className={loading ? "spin" : undefined} aria-hidden="true" />
        </button>
      </div>
      <div className="ao-kpis">
        <Kpi icon={Workflow} label={all ? "Missions" : "Missions led"} value={m.led} sub={[`${m.completed} done`, m.running ? `${m.running} running` : null, m.attention ? `${m.attention} need${m.attention === 1 ? "s" : ""} help` : null].filter(Boolean).join(" · ")} />
        <Kpi icon={UsersRound} label={all ? "Hand-offs" : "Assisted"} value={m.assisted} sub={all ? "From agent to agent" : "In others' missions"} />
        <Kpi icon={ListChecks} label="Steps done" value={totals.steps} sub={all ? "By the AI agents" : `By ${agent.name}`} />
        <Kpi icon={PhoneCall} label="Calls" value={callCount} sub={callSub || "No calls yet"} />
        <Kpi icon={Mail} label="Messages" value={totals.emails.count + totals.messages.count} sub={messages} />
        <Kpi icon={Gavel} label="Decisions" value={totals.decisions.count} sub="Autopilot, policy & email" />
        <ValueKpi value={totals.value} agentSelected={!all} rates={data.rates} />
      </div>
    </header>
  );
}

function Select({ label, value, options, onChange, placeholder }) {
  return (
    <label className={`ao-select${value ? " is-set" : ""}`}>
      <select value={value} onChange={(e) => onChange(e.target.value)} aria-label={label}>
        <option value="">{placeholder}</option>
        {options.map((o) => (
          <option key={o.id} value={o.id}>
            {o.label} · {o.count}
          </option>
        ))}
      </select>
      <ChevronDown size={14} aria-hidden="true" />
    </label>
  );
}

function FilterBar({ filters, options, text, onText, onChange, onClear, total, truncated }) {
  const active = Boolean(filters.type || filters.status || filters.trigger || filters.q || text || filters.days !== 1);
  return (
    <div className="ao-filters" role="search" aria-label="Filter operations">
      <div className="seg seg-mini ao-period" role="group" aria-label="Period">
        {PERIODS.map((p) => (
          <button key={p.days} type="button" aria-pressed={filters.days === p.days} onClick={() => onChange({ days: p.days })}>
            {p.label}
          </button>
        ))}
      </div>
      <Select label="Mission type" placeholder="All mission types" value={filters.type} options={options.types} onChange={(type) => onChange({ type })} />
      <Select label="Status" placeholder="Any status" value={filters.status} options={options.statuses} onChange={(status) => onChange({ status })} />
      <Select label="Trigger" placeholder="Any trigger" value={filters.trigger} options={options.triggers} onChange={(trigger) => onChange({ trigger })} />
      <label className="ao-search">
        <Search size={14} aria-hidden="true" />
        <input type="search" value={text} placeholder="Search missions, guests, partners, IDs…" maxLength={80} onChange={(e) => onText(e.target.value)} aria-label="Search operations" />
        {text && (
          <button type="button" onClick={() => onText("")} aria-label="Clear the search">
            <X size={13} aria-hidden="true" />
          </button>
        )}
      </label>
      <button type="button" className="ao-clear" disabled={!active} onClick={onClear}>
        <FilterX size={14} aria-hidden="true" /> Clear filters
      </button>
      <span className="ao-count">
        {truncated ? `newest 300 of ${total.toLocaleString("en-US")}` : plural(total, "operation")}
      </span>
    </div>
  );
}

function triggerText(op) {
  if (op.trigger === "conversation" && op.source?.missionId) return "Hand-off";
  return op.triggerName;
}

function CallItem({ call, op, team, logged, onOpenConversation, onOpenDetail }) {
  const placed = ["done", "failed"].includes(call.status);
  const [label, tone] = placed ? [OUTCOME[call.outcome] ?? (call.status === "done" ? "Completed" : "No answer"), call.status === "done" ? "ok" : "bad"] : (CALL_STATE[call.status] ?? [humanize(call.status), "muted"]);
  const agent = agentOf(team, call.agent);
  return (
    <div className={`ao-call is-${tone}`}>
      <PhoneCall size={13} aria-hidden="true" />
      <button type="button" className="ao-call-main" disabled={!call.conversationId} onClick={() => onOpenDetail({ kind: "call", conversationId: call.conversationId, workflowId: op.id, callId: call.id })} title="Open the call: summary, actions and transcript">
        <b>
          {agent?.name ?? call.agent} → {call.contact}
          {call.role ? <small> ({call.role})</small> : null}
        </b>
        <span className={`ao-pill is-${tone}`}>{label}</span>
        {call.durationSec > 0 && <span>{duration(call.durationSec)}</span>}
        <span>{call.simulated ? "Practice call (AI)" : call.mode === "phone" ? "Phone call" : "Voice · AI stand-in"}</span>
        {call.threeWay && <span>Three-way with {call.threeWay}</span>}
        {logged?.has(`call:${call.id}`) && <LoggedTag />}
        {call.headline && <small className="ao-call-note">{call.headline}</small>}
      </button>
      {call.conversationId && placed && (
        <button type="button" className="ao-link" onClick={() => onOpenConversation(call.conversationId)}>
          <Disc size={12} aria-hidden="true" /> Transcript
        </button>
      )}
    </div>
  );
}

/** A call or email logged on the mission's case in Dynamics 365. */
function LoggedTag() {
  return (
    <span className="ao-logged" title="Logged on the mission's case in Dynamics 365">
      <D365Mark size={11} /> Logged in the CRM
    </span>
  );
}

function CommItem({ item, team, logged, onOpenDetail }) {
  const Icon = CHANNEL_ICON[item.channel] ?? Mail;
  if (item.channel === "inbound") {
    const [label, tone] = INBOUND_STATUS[item.status] ?? [humanize(item.status), "muted"];
    return (
      <button type="button" className="ao-comm" onClick={() => onOpenDetail({ kind: "inbound", id: item.id })} title={item.statusText ?? "Open the email and what the agents did"}>
        <Icon size={13} aria-hidden="true" />
        <span className="ao-comms-text">
          <b>{item.subject}</b>
          <small>
            Email from {item.from ?? "an unknown sender"}
            {item.fromRole ? ` (${item.fromRole})` : ""} · handled by {agentOf(team, item.agent)?.name ?? "the team"}
            {item.clock ? ` · ${item.clock}` : ""}
          </small>
        </span>
        <span className={`ao-pill is-${tone}`}>{label}</span>
      </button>
    );
  }
  const [label, tone] = DELIVERY[item.status] ?? [humanize(item.status), "muted"];
  const open = () => onOpenDetail(item.channel === "email" ? { kind: "email", id: item.id } : { kind: "message", channel: item.channel, id: item.id });
  return (
    <button type="button" className="ao-comm" onClick={open} title={`Open the ${CHANNEL_NAME[item.channel] ?? "message"}`}>
      <Icon size={13} aria-hidden="true" />
      <span className="ao-comms-text">
        <b>{item.subject ?? item.text}</b>
        <small>
          {CHANNEL_NAME[item.channel]} · {agentOf(team, item.agent)?.name ?? "Hotel"} to {item.to ?? "the guest"}
          {item.toRole ? ` (${item.toRole})` : ""}
          {item.clock ? ` · ${item.clock}` : ""}
        </small>
      </span>
      {logged?.has(`${item.channel}:${item.id}`) && <LoggedTag />}
      <span className={`ao-pill is-${tone}`}>{label}</span>
    </button>
  );
}

/** Each email and message under the step that sent it (or the email step under way when it went out); emails received under the step they changed. */
function commsBySteps(op) {
  const map = new Map();
  const push = (key, item) => (map.get(key) ?? map.set(key, []).get(key)).push(item);
  const sending = op.steps.filter((s) => s.at && (s.emailId || /email|whatsapp|sms/.test(s.key))).sort((a, b) => a.at.localeCompare(b.at));
  for (const item of [...op.emails, ...op.messages]) {
    const step = op.steps.find((s) => s.emailId === item.id) ?? sending.filter((s) => s.at <= item.at).at(-1) ?? sending[0];
    if (step) push(step.key, item);
  }
  const started = op.steps.filter((s) => s.at).sort((a, b) => a.at.localeCompare(b.at));
  for (const item of op.inbound ?? []) {
    const step = op.steps.find((s) => s.inboundId === item.id) ?? started.filter((s) => s.at <= item.at).at(-1) ?? started.at(-1);
    if (step) push(step.key, item);
  }
  return map;
}

/** The mission's CRM operations (case, tasks, notes, booking updates, resolution) under the step that recorded them. */
function crmBySteps(op) {
  const map = new Map();
  const keys = new Set(op.steps.map((s) => s.key));
  for (const record of op.crm?.ops ?? []) {
    if (record.secondary) continue;
    const key = keys.has(record.step) ? record.step : record.kind === "resolve" ? op.steps.at(-1)?.key : op.steps[0]?.key;
    if (key) (map.get(key) ?? map.set(key, []).get(key)).push(record);
  }
  return map;
}

function StepItem({ step, op, actors, agentKey, team, comms, records, logged, onOpenConversation, onOpenDetail }) {
  const actor = actors[step.actor] ?? { name: humanize(step.actor.replace(/^human:/, "")), role: "", icon: Workflow };
  const [StateIcon, stateLabel] = STEP_STATE[step.status] ?? STEP_STATE.pending;
  const calls = op.calls.filter((c) => c.step === step.key);
  const Icon = actor.icon;
  return (
    <li className={`ao-step is-${step.status}${agentKey !== "all" && step.actor === agentKey ? " is-mine" : ""}`}>
      <span className="ao-step-face">{actor.agent ? <Avatar look={agentLook(actor.agent)} /> : actor.person ? <Avatar look={personLook(actor.person.name)} /> : <Icon size={14} aria-hidden="true" />}</span>
      <div className="ao-step-body">
        <button type="button" className="ao-step-open" disabled={step.status === "pending"} onClick={() => onOpenDetail({ kind: "step", workflowId: op.id, stepKey: step.key })} title="Open the details of this step">
          <span className="ao-step-head">
            <b>{actor.name}</b>
            {actor.role && <small>{actor.role}</small>}
            <span className="ao-step-state">
              <StateIcon size={12} className={step.status === "running" ? "spin" : undefined} aria-hidden="true" /> {stateLabel}
              {step.clock && <time>{step.clock}</time>}
            </span>
          </span>
          <span className="ao-step-title">{step.title}</span>
          {step.detail && <span className="ao-step-detail">{plainDetail(step.detail)}</span>}
        </button>
        {records.length > 0 && (
          <div className="ao-step-crm">
            {records.map((record) => (
              <CrmOpRow key={record.key} op={record} onOpen={() => onOpenDetail({ kind: "crm", workflowId: op.id, key: record.key })} />
            ))}
          </div>
        )}
        {calls.map((call) => (
          <CallItem key={call.id} call={call} op={op} team={team} logged={logged} onOpenConversation={onOpenConversation} onOpenDetail={onOpenDetail} />
        ))}
        {comms.length > 0 && (
          <div className="ao-step-comms">
            {comms.map((item) => (
              <CommItem key={item.id} item={item} team={team} logged={logged} onOpenDetail={onOpenDetail} />
            ))}
          </div>
        )}
      </div>
    </li>
  );
}

function StartedBy({ op, team, onOpenConversation, onOpenMission, onOpenDetail }) {
  const d = op.decision;
  const Icon = TRIGGER_ICON[op.trigger] ?? Workflow;
  const sourceAgent = agentOf(team, op.source?.agent);
  let title = op.triggerName;
  let body = null;
  if (op.trigger === "signal") {
    title = "Autopilot signal";
    body = d ? (
      <>
        <b>{d.title}</b>
        {d.detail && <p>{d.detail}</p>}
        <p className="ao-muted">
          {agentOf(team, d.agent)?.name ?? d.agent} acted on autopilot{d.confidence != null ? ` · ${Math.round(d.confidence * 100)}% confidence` : ""}
          {d.estimateQar ? ` · estimated ${qar(d.estimateQar)}` : ""}
        </p>
        <span className="ao-inline-actions">
          <button type="button" className="ao-link" onClick={() => onOpenDetail({ kind: "signal", decision: d, workflowId: op.id })}>
            <Radar size={12} aria-hidden="true" /> Signal & decision
          </button>
        </span>
      </>
    ) : (
      <p>The autopilot started it on one of the hotel's signals.</p>
    );
  } else if (op.trigger === "conversation" && op.source) {
    title = op.source.missionId ? "Handed over on a call" : "Guest conversation";
    body = (
      <>
        <p>
          {sourceAgent?.name ?? "The agent"} with {op.source.counterpart ?? "the guest"} · {op.source.channel === "agent" ? "agent call" : humanize(op.source.channel)}
          {op.source.simulated ? " · practice call" : ""}
        </p>
        <span className="ao-inline-actions">
          <button type="button" className="ao-link" onClick={() => onOpenDetail({ kind: "call", conversationId: op.source.conversationId, workflowId: op.source.missionId ?? null })}>
            <Disc size={12} aria-hidden="true" /> Conversation
          </button>
          {op.source.missionId && (
            <button type="button" className="ao-link" onClick={() => onOpenMission(op.source.missionId)} title={op.source.missionTitle ?? ""}>
              <Workflow size={12} aria-hidden="true" /> From {op.source.missionId}
            </button>
          )}
        </span>
      </>
    );
  } else if (op.trigger === "email" && op.sourceEmail) {
    title = "An email";
    body = (
      <>
        <b>{op.sourceEmail.subject}</b>
        <p>
          From {op.sourceEmail.from ?? "an unknown sender"}
          {op.sourceEmail.fromRole ? ` (${op.sourceEmail.fromRole})` : ""} · {agentOf(team, op.sourceEmail.agent)?.name ?? "The concierge"} read it and started this mission
        </p>
        <span className="ao-inline-actions">
          <button type="button" className="ao-link" onClick={() => onOpenDetail({ kind: "inbound", id: op.sourceEmail.id })}>
            <Inbox size={12} aria-hidden="true" /> The email
          </button>
        </span>
      </>
    );
  } else if (op.trigger === "watch") {
    body = <p>{d?.reason ?? "The AI watch started it when the hotel clock said it was due."}</p>;
  } else if (op.trigger === "operator") {
    title = "Started by a person";
    body = <p>From the mission ledger, Hotel today or the scenario library.</p>;
  } else if (op.trigger === "iot") {
    body = d ? (
      <>
        <b>{d.title}</b>
        {d.detail && <p>{d.detail}</p>}
      </>
    ) : (
      <p>An AI prediction on the hotel's IoT sensor data.</p>
    );
  } else {
    body = <p>{d?.reason ?? "Started outside the usual triggers."}</p>;
  }
  return (
    <section className="ao-card">
      <h5>
        <Icon size={13} aria-hidden="true" /> Started by · {title}
      </h5>
      {body}
    </section>
  );
}

function ValueCard({ value, group }) {
  return (
    <section className="ao-card">
      <h5>
        <Sparkles size={13} aria-hidden="true" /> Value
        <span className={`ao-card-total${value.booked && value.total < 0 ? " is-cost" : ""}${value.booked ? "" : " is-pending"}`}>{value.booked ? qar(value.total) : group === "running" || group === "attention" ? "In progress" : "Not booked"}</span>
      </h5>
      {value.items.length ? (
        <ul className="ao-items">
          {value.items.map((item, i) => (
            <li key={`${item.category}-${i}`}>
              <span>
                <i style={{ background: CATEGORY_COLOR[item.category] }} aria-hidden="true" /> {item.label}
              </span>
              <b className={item.amount < 0 ? "is-cost" : undefined}>{qar(item.amount)}</b>
            </li>
          ))}
        </ul>
      ) : null}
      {!value.booked && <p className="ao-muted">{group === "running" || group === "attention" ? "The value is booked when the mission completes." : "No value booked: the mission did not complete."}</p>}
      {value.items.length > 0 && <ValueSource />}
    </section>
  );
}

function Comms({ emails, messages, inbound = [], team, onOpenDetail }) {
  const list = [...emails, ...messages, ...inbound].sort((a, b) => a.at.localeCompare(b.at));
  if (!list.length) return null;
  return (
    <section className="ao-card">
      <h5>
        <Mail size={13} aria-hidden="true" /> Emails & messages · {list.length}
      </h5>
      <ul className="ao-comms">
        {list.map((item) => (
          <li key={item.id}>
            <CommItem item={item} team={team} onOpenDetail={onOpenDetail} />
          </li>
        ))}
      </ul>
    </section>
  );
}

function OperationDetail({ id, op, team, actors, agentKey, onOpenMission, onOpenConversation, onOpenDetail }) {
  const acted = op.steps.filter((s) => s.status === "done").length;
  const comms = commsBySteps(op);
  const records = crmBySteps(op);
  const logged = new Set((op.crm?.ops ?? []).filter((o) => o.secondary && o.state === "done").map((o) => o.key));
  return (
    <div className="ao-detail" id={id}>
      <div className="ao-timeline">
        <h4>
          Operations timeline
          <small>
            {acted} of {plural(op.steps.length, "step")} done · {plural(op.calls.length, "call")}
            {op.durationSec != null ? ` · took ${lasted(op.durationSec)}` : ""} · click any item for its full details
          </small>
        </h4>
        <ol>
          {op.steps.map((step) => (
            <StepItem key={step.key} step={step} op={op} actors={actors} agentKey={agentKey} team={team} comms={comms.get(step.key) ?? []} records={records.get(step.key) ?? []} logged={logged} onOpenConversation={onOpenConversation} onOpenDetail={onOpenDetail} />
          ))}
        </ol>
      </div>
      <aside className="ao-side">
        {op.crm && <CaseCard w={op} onOpen={() => onOpenDetail({ kind: "crm", workflowId: op.id })} />}
        <StartedBy op={op} team={team} onOpenConversation={onOpenConversation} onOpenMission={onOpenMission} onOpenDetail={onOpenDetail} />
        <ValueCard value={op.value} group={op.group} />
        <Comms emails={op.emails} messages={op.messages} inbound={op.inbound} team={team} onOpenDetail={onOpenDetail} />
        <button type="button" className="btn-primary ao-open" onClick={() => onOpenMission(op.id)}>
          Open in mission ledger <ArrowUpRight size={15} aria-hidden="true" />
        </button>
      </aside>
    </div>
  );
}

function OperationRow({ op, team, actors, agentKey, multiDay, open, onToggle, onOpenMission, onOpenConversation, onOpenDetail }) {
  const Icon = TYPE_ICON[op.type] ?? Workflow;
  const TriggerIcon = TRIGGER_ICON[op.trigger] ?? Workflow;
  const [statusLabel, tone] = STATUS[op.status] ?? [humanize(op.status), "muted"];
  const role = agentKey === "all" ? null : op.lead === agentKey ? "Led" : "Assisted";
  const detailId = `ao-detail-${op.id}`;
  return (
    <li className={`ao-op${open ? " is-open" : ""}`}>
      <button type="button" className="ao-op-row ao-cols" aria-expanded={open} aria-controls={open ? detailId : undefined} onClick={onToggle}>
        <span className="ao-time">
          {multiDay && <small>{dayLabel(op.day)}</small>}
          <b>{op.clock ?? timeOfDay(op.createdAt)}</b>
        </span>
        <span className="ao-mission">
          <span className="ao-type">
            <Icon size={15} aria-hidden="true" />
          </span>
          <span className="ao-mission-text">
            <b>{op.title}</b>
            <small>
              {op.label} · {op.id}
              {op.crm?.case?.number && (
                <span className="ao-case" title={`Case in Dynamics 365 Customer Service · ${op.crm.case.routedTo ?? op.crm.case.queue}`}>
                  <D365Mark size={11} /> {op.crm.case.number}
                </span>
              )}
              {role && <em className={`ao-role is-${role.toLowerCase()}`}>{role}</em>}
            </small>
          </span>
        </span>
        <Faces keys={op.agents} team={team} />
        <span className={`ao-trigger is-${op.trigger}${op.autopilot ? " is-autopilot" : ""}`} title={op.autopilot ? "Autopilot: its calls, emails and messages are practice runs, not sent" : op.triggerName}>
          <TriggerIcon size={12} aria-hidden="true" /> {triggerText(op)}
        </span>
        <span className={`ao-guest${op.guest ? "" : " is-none"}`} title={op.crm?.case?.contactUrl ? "The case's customer: a contact in Dynamics 365" : undefined}>
          {op.guest?.name ?? "No guest"}
          {op.crm?.case?.contactUrl && <D365Mark size={11} />}
        </span>
        <span className="ao-status">
          <span className={`chip chip-${tone}`}>{statusLabel}</span>
        </span>
        <span className={`ao-value${op.value.booked && op.value.total ? "" : " is-muted"}`}>{op.value.booked ? qar(op.value.total) : op.group === "running" || op.group === "attention" ? "In progress" : "—"}</span>
        <ChevronDown size={16} className="ao-chevron" aria-hidden="true" />
      </button>
      {open && <OperationDetail id={detailId} op={op} team={team} actors={actors} agentKey={agentKey} onOpenMission={onOpenMission} onOpenConversation={onOpenConversation} onOpenDetail={onOpenDetail} />}
    </li>
  );
}

function EmptyList({ filtered, agent, days, onClear, onWider }) {
  const wider = PERIODS.find((p) => p.days > days);
  return (
    <div className="ao-empty">
      <Workflow size={26} aria-hidden="true" />
      <h3>{filtered ? "No operations match these filters" : `No missions${agent ? ` for ${agent.name}` : ""} in this period yet`}</h3>
      <p>{filtered ? "Try another agent, a longer period or fewer filters." : "The autopilot starts missions on the hotel's signals, guests start them on calls, and people start them in the mission ledger."}</p>
      {filtered ? (
        <button type="button" className="btn-secondary" onClick={onClear}>
          <FilterX size={15} aria-hidden="true" /> Clear filters
        </button>
      ) : (
        wider && (
          <button type="button" className="btn-secondary" onClick={() => onWider(wider.days)}>
            Show the last {wider.label}
          </button>
        )
      )}
    </div>
  );
}

/**
 * Agent operations: pick an AI agent (or all of them) and see every mission it led or helped with, its calls, emails,
 * messages and decisions, filtered, and the value it created. Refreshes itself while the agents work (`liveKey`).
 */
export default function AgentOps({ team, liveKey, onOpenMission, onOpenConversation, onOpenDetail, onOpenAgent }) {
  const [filters, setFilters] = useState(() => storedFilters(team));
  const [text, setText] = useState(filters.q);
  const [state, setState] = useState({ data: null, error: null, loading: true });
  const [open, setOpen] = useState(() => new Set());
  const filtersRef = useRef(filters);
  filtersRef.current = filters;
  const seq = useRef(0);
  const liveTimer = useRef(null);
  const firstLive = useRef(true);
  const actors = useMemo(() => actorsFor(team), [team]);

  // A live refresh is quiet: the list only shows it is loading when the presenter asked for something.
  const load = useCallback(async (quiet = false) => {
    const id = ++seq.current;
    if (!quiet) setState((s) => ({ ...s, loading: true }));
    try {
      const { agent, days, type, status, trigger, q } = filtersRef.current;
      const data = await api.agentOps({ agent, days, type, status, trigger, q });
      if (id === seq.current) setState({ data, error: null, loading: false });
    } catch (error) {
      if (id === seq.current) setState((s) => ({ ...s, error: error.message, loading: false }));
    }
  }, []);

  useEffect(() => {
    sessionStorage.setItem(STORE_KEY, JSON.stringify(filters));
  }, [filters]);

  useEffect(() => {
    load();
  }, [filters.agent, filters.days, filters.type, filters.status, filters.trigger, filters.q, load]);

  // The search applies a moment after typing stops.
  useEffect(() => {
    const q = text.trim().toLowerCase();
    if (q === filters.q) return;
    const timer = setTimeout(() => setFilters((f) => ({ ...f, q })), 300);
    return () => clearTimeout(timer);
  }, [text, filters.q]);

  // Missions, calls and messages change all the time while the agents work: refresh at most every 1.5 seconds.
  useEffect(() => {
    if (firstLive.current) {
      firstLive.current = false;
      return;
    }
    if (liveTimer.current) return;
    liveTimer.current = setTimeout(() => {
      liveTimer.current = null;
      if (!document.hidden) load(true);
    }, LIVE_REFRESH_MS);
  }, [liveKey, load]);
  useEffect(() => {
    const onVisible = () => {
      if (!document.hidden) load(true);
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      clearTimeout(liveTimer.current);
      liveTimer.current = null;
    };
  }, [load]);

  // Microsoft Fabric answers in the background: ask again once it has had time to.
  const historyLoading = state.data?.history?.status === "loading";
  useEffect(() => {
    if (!historyLoading) return;
    const timer = setTimeout(() => load(true), 4000);
    return () => clearTimeout(timer);
  }, [historyLoading, load]);

  const change = (patch) => setFilters((f) => ({ ...f, ...patch }));
  const clear = () => {
    setText("");
    setFilters((f) => ({ ...DEFAULTS, agent: f.agent }));
  };
  const toggle = (id) =>
    setOpen((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const { data, error, loading } = state;
  const summaries = new Map((data?.agents ?? []).map((a) => [a.key, a]));
  // The hero and rows follow the filters the data was computed for (the rail and filter bar answer clicks at once).
  const shown = data?.filters ?? filters;
  const selectedAgent = shown.agent === "all" ? null : agentOf(team, shown.agent);
  // Every mission has one lead, so the agents' led missions and value add up to the whole workforce's.
  const allStats = data ? { missions: { total: data.agents.reduce((s, a) => s + a.missions.led, 0) }, value: { total: data.agents.reduce((s, a) => s + a.value.total, 0) } } : null;

  return (
    <div className="ao">
      <aside className="ao-rail" aria-label="AI agents">
        <div className="ao-rail-head">
          <span>AI agents</span>
          <small>{PERIODS.find((p) => p.days === filters.days)?.label}</small>
        </div>
        <ul>
          <li>
            <AgentCard team={team} stats={allStats} selected={filters.agent === "all"} onSelect={() => change({ agent: "all" })} />
          </li>
          {team.agents.map((agent) => (
            <li key={agent.key}>
              <AgentCard agent={agent} team={team} stats={summaries.get(agent.key)} selected={filters.agent === agent.key} onSelect={() => change({ agent: agent.key })} />
            </li>
          ))}
        </ul>
      </aside>

      <section className="ao-main" aria-label="Agent operations">
        {error && (
          <div className="banner-error ao-error">
            Could not load the agents' operations: {error}
            <button type="button" className="btn-small" onClick={() => load()}>
              Retry
            </button>
          </div>
        )}
        {data ? (
          <>
            <Hero agent={selectedAgent} team={team} totals={data.totals} data={data} filters={shown} loading={loading} onRefresh={() => load()} onOpenAgent={onOpenAgent} />
            <FilterBar filters={filters} options={data.options} text={text} onText={setText} onChange={change} onClear={clear} total={data.total} truncated={data.truncated} />
            <section className={`ao-list${loading ? " is-loading" : ""}`} aria-label="Operations">
              <div className="ao-list-head ao-cols" aria-hidden="true">
                <span>Time</span>
                <span>Mission</span>
                <span>Agents</span>
                <span>Trigger</span>
                <span>Guest</span>
                <span>Status</span>
                <span className="ao-num">Value</span>
                <span />
              </div>
              {data.operations.length ? (
                <ol className="ao-rows">
                  {data.operations.map((op) => (
                    <OperationRow key={op.id} op={op} team={team} actors={actors} agentKey={shown.agent} multiDay={shown.days > 1} open={open.has(op.id)} onToggle={() => toggle(op.id)} onOpenMission={onOpenMission} onOpenConversation={onOpenConversation} onOpenDetail={onOpenDetail} />
                  ))}
                </ol>
              ) : (
                <EmptyList filtered={data.scoped} agent={selectedAgent} days={shown.days} onClear={clear} onWider={(days) => change({ days })} />
              )}
            </section>
          </>
        ) : (
          !error && (
            <div className="ao-loading">
              <LoaderCircle size={22} className="spin" aria-hidden="true" /> Loading the agents' operations…
            </div>
          )
        )}
      </section>
    </div>
  );
}
