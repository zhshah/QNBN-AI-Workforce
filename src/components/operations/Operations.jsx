import { useCallback, useEffect, useState } from "react";
import {
  Activity,
  AlarmClock,
  BadgePercent,
  Ban,
  BedDouble,
  Bell,
  BriefcaseBusiness,
  CalendarClock,
  Check,
  ChevronDown,
  CircleDashed,
  CircleX,
  Database,
  Disc,
  DoorOpen,
  Eye,
  FileText,
  Flag,
  GitBranch,
  GraduationCap,
  HandPlatter,
  Hourglass,
  LoaderCircle,
  Luggage,
  Mail,
  MapPin,
  MessageSquareText,
  PhoneCall,
  PlaneLanding,
  PlaneTakeoff,
  Play,
  Radar,
  RefreshCw,
  Rocket,
  ShieldAlert,
  ShieldCheck,
  ShieldUser,
  ThumbsDown,
  ThumbsUp,
  TriangleAlert,
  Users,
  UsersRound,
  Wifi,
  Workflow,
  Wrench,
} from "lucide-react";
import { api, useLive } from "../../api.js";
import { plainDetail, plural, timeAgo, timeOfDay } from "../../format.js";
import { say } from "../../vocab.js";
import { actorsFor, agentOf, contactName, FINAL, STATUS, TYPE_ICON } from "../team.js";
import Avatar, { agentLook, personLook } from "../Avatar.jsx";
import { visibleTabs } from "../access/accessStore.js";
import GuardrailLink from "../agentic/GuardrailLink.jsx";
import { CaseTag, CrmOpRow } from "../activity/CrmOps.jsx";
import "../activity/activity.css";
import AgentOps from "./AgentOps.jsx";
import Documents, { DOC_LABEL } from "./Documents.jsx";
import TeamsBadge from "../teams/TeamsBadge.jsx";
import TeamsMark from "../teams/TeamsMark.jsx";
import { agentDisplay, agentLine } from "../agentIdentity.js";
import { RunBrief } from "../designer/MissionRun.jsx";

const STEP_STATE = {
  done: { icon: Check, label: "Done" },
  running: { icon: LoaderCircle, label: "Working", spin: true },
  waiting: { icon: Hourglass, label: "Waiting" },
  failed: { icon: CircleX, label: "Stopped" },
  skipped: { icon: Ban, label: "Skipped" },
  preview: { icon: Eye, label: "Preview" },
  pending: { icon: CircleDashed, label: "Next" },
};

const CALL_STATE = {
  held: ["Waits for the conversation", "muted"],
  queued: ["Ready to call", "info"],
  claimed: ["Dialling", "live"],
  live: ["On the call", "live"],
  done: ["Call completed", "ok"],
  failed: ["No answer", "bad"],
};

const ISSUE_TEXT = {
  air_conditioning: "The air conditioning is not cooling; the room is 28 degrees.",
  plumbing: "The shower drain is blocked and water is pooling on the floor.",
  electrical: "The bedside lights keep flickering.",
  tv: "The TV shows no signal on any channel.",
  door_lock: "The key card does not open the room door.",
  other_maintenance: "The balcony door does not close properly.",
  wifi: "The Wi-Fi keeps dropping during my video calls.",
  request: "Please bring my car from valet parking to the main entrance in 15 minutes.",
};

// The step whose document explains it best.
const DOC_STEP = { po_draft: "po", work_order: "workOrder", diagnostics: "incident", shortlist: "candidates", policy: "policy", pricing: "offer", options: "options", waiting_time: "waiting", triage: "ticket" };

export function StatusChip({ status }) {
  const [label, tone] = STATUS[status] ?? [status, "muted"];
  return <span className={`chip chip-${tone}`}>{label}</span>;
}

function Roster({ team, workflows, live }) {
  return (
    <div className="roster" aria-label="AI agent team">
      {team.agents.map((agent) => {
        const onCall = Boolean(live && live.status !== "ended" && live.agentKey === agent.key);
        const active = workflows.filter((w) => !FINAL.has(w.status) && w.status !== "cancelled" && (w.lead === agent.key || w.calls.some((c) => c.agent === agent.key && ["queued", "claimed", "live"].includes(c.status)))).length;
        const [state, tone] = onCall ? ["On a call", "live"] : active ? [`${plural(active, "mission")}`, "busy"] : ["Available", "idle"];
        return (
          <div key={agent.key} className={`roster-card tone-${agent.tone}${onCall ? " is-oncall" : ""}`} title={agent.summary}>
            <span className="roster-avatar">
              <Avatar look={agentLook(agent)} talking={onCall && live.agentSpeaking} />
            </span>
            <span className="roster-text">
              <strong>{agentDisplay(agent).name}</strong>
              <small>{agentDisplay(agent).title}</small>
            </span>
            <span className={`roster-state state-${tone}`}>{state}</span>
          </div>
        );
      })}
    </div>
  );
}

export function CallSettings({ team, hosted, handoffMode, onHandoffMode, autoHandoff, onAutoHandoff }) {
  const phones = team.contacts.some((c) => c.phone);
  const fixed = team.contacts.filter((c) => c.answer === (handoffMode === "ai" ? "phone" : "ai"));
  return (
    <div className="handoff-settings">
      <span className="handoff-label">When an agent calls</span>
      <div className="seg seg-mini" role="group" aria-label="Who answers the agents' calls">
        <button type="button" aria-pressed={handoffMode === "ai"} onClick={() => onHandoffMode("ai")} title="An AI stand-in plays the colleague or partner (rehearsal)" data-perm="calls.place">
          AI stand-ins answer
        </button>
        <button
          type="button"
          aria-pressed={handoffMode === "phone"}
          disabled={!phones || !hosted}
          onClick={() => onHandoffMode("phone")}
          title={!hosted ? "Real phone calls need the app's public address and Communication Services (Admin › Communications)" : phones ? "Ring the contact's real phone" : "No phone numbers are set up for the contacts"}
          data-perm="calls.place"
        >
          Real phone rings
        </button>
      </div>
      <label className="toggle" title="The app places each agent's call by itself a few seconds after it is ready, with or without a console open" data-perm="calls.place">
        <input type="checkbox" checked={autoHandoff} onChange={(e) => onAutoHandoff(e.target.checked)} />
        Auto hand-off
      </label>
      {fixed.length > 0 && (
        <span className="handoff-fixed" title="Set per contact in Designer → Contacts">
          {handoffMode === "ai" ? "Real phone rings for " : "AI stand-in for "}
          {fixed.map((c) => c.name).join(", ")}
        </span>
      )}
    </div>
  );
}

const KINDS = [
  { id: "maintenance", label: "Room fault", icon: Wrench, lead: "operations" },
  { id: "wifi", label: "Wi-Fi", icon: Wifi, lead: "it" },
  { id: "request", label: "Guest request", icon: HandPlatter, lead: null },
  { id: "staff_cover", label: "Shift gap", icon: CalendarClock, lead: "hr" },
  { id: "designed", label: "Designed", icon: GitBranch, lead: null },
];

function MissionLauncher({ config, guests, team, onStarted }) {
  const inHouse = guests.filter((g) => g.booking.roomNumber && g.booking.status !== "CheckedOut");
  const [kind, setKind] = useState("maintenance");
  const [guestId, setGuestId] = useState("");
  const [category, setCategory] = useState("air_conditioning");
  const [description, setDescription] = useState(ISSUE_TEXT.air_conditioning);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [scenarios, setScenarios] = useState(null);
  const [scenarioId, setScenarioId] = useState("");
  // On a laptop screen the form takes most of the column: the presenter can fold it to see more missions.
  const [open, setOpen] = useState(() => localStorage.getItem("mission-launcher") !== "closed");
  const toggle = () => {
    setOpen(!open);
    localStorage.setItem("mission-launcher", open ? "closed" : "open");
  };
  const guest = inHouse.find((g) => g.id === guestId) ?? inHouse[0];
  const scenario = scenarios?.find((s) => s.id === scenarioId) ?? scenarios?.[0] ?? null;
  const needsGuest = kind === "designed" && scenario?.subject.type === "guest" && !scenario.subject.guestId;
  const bookable = guests.filter((g) => g.booking.status !== "CheckedOut");
  const designedGuest = bookable.find((g) => g.id === guestId) ?? bookable[0];
  const lead = agentOf(team, kind === "designed" ? (scenario?.leadAgent ?? "concierge") : KINDS.find((k) => k.id === kind).lead);
  const issueTypes = Object.entries(config.issueTypes).filter(([key]) => key !== "wifi");

  const pick = (next) => {
    setKind(next);
    setError(null);
    if (next === "wifi" || next === "request") setDescription(ISSUE_TEXT[next]);
    if (next === "maintenance") setDescription(ISSUE_TEXT[category]);
    if (next === "designed") api.designer().then((view) => setScenarios(view.scenarios.filter((s) => !s.industry || s.industry === (config.industry?.id ?? "hospitality"))), (err) => setError(err.message));
  };

  async function start() {
    setBusy(true);
    setError(null);
    try {
      if (kind === "designed") {
        const workflow = await api.runScenario(scenario.id, needsGuest ? designedGuest?.id : null);
        onStarted(workflow.id);
        return;
      }
      const mission =
        kind === "staff_cover"
          ? { type: "staff_cover" }
          : kind === "request"
            ? { type: "guest_request", guestId: guest.id, request: description.trim() }
            : { type: "room_issue", guestId: guest.id, category: kind === "wifi" ? "wifi" : category, description: description.trim() };
      const workflow = await api.startMission(mission);
      onStarted(workflow.id);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="panel mission" aria-label="New mission">
      <header className="panel-head">
        <button type="button" className="panel-toggle" aria-expanded={open} onClick={toggle}>
          <Rocket size={16} aria-hidden="true" /> New mission
          <ChevronDown size={15} className={`panel-chevron${open ? " is-open" : ""}`} aria-hidden="true" />
        </button>
        <span className="panel-sub">or ask {config.agentName} on a call</span>
      </header>
      <div className="mission-body" hidden={!open}>
        <div className="seg seg-mini mission-kinds" role="group" aria-label="Mission type">
          {KINDS.map(({ id, label, icon: Icon }) => (
            <button key={id} type="button" aria-pressed={kind === id} onClick={() => pick(id)}>
              <Icon size={14} aria-hidden="true" /> {label}
            </button>
          ))}
        </div>
        {kind === "designed" ? (
          <>
            <label className="mission-field">
              <span>Scenario from the designer</span>
              <select value={scenario?.id ?? ""} onChange={(e) => setScenarioId(e.target.value)} disabled={!scenarios?.length}>
                {!scenarios && <option value="">Loading…</option>}
                {scenarios?.length === 0 && <option value="">No designed scenarios yet</option>}
                {scenarios?.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </label>
            {needsGuest && (
              <label className="mission-field">
                <span>Guest</span>
                <select value={designedGuest?.id ?? ""} onChange={(e) => setGuestId(e.target.value)}>
                  {bookable.map((g) => (
                    <option key={g.id} value={g.id}>
                      {g.booking.roomNumber ? `Room ${g.booking.roomNumber}` : "Arriving"} · {g.fullName}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {scenario?.description && <p className="mission-note">{scenario.description}</p>}
          </>
        ) : kind === "staff_cover" ? (
          <p className="mission-note">
            {agentOf(team, "operations")?.name} flags tomorrow's 07:00-15:00 Room Attendant gap (92% occupancy, one sick call). {lead?.name} checks the roster rules and phones standby staff until someone accepts.
          </p>
        ) : (
          <>
            <label className="mission-field">
              <span>Guest</span>
              <select value={guest?.id ?? ""} onChange={(e) => setGuestId(e.target.value)}>
                {inHouse.map((g) => (
                  <option key={g.id} value={g.id}>
                    Room {g.booking.roomNumber} · {g.fullName}
                  </option>
                ))}
              </select>
            </label>
            {kind === "maintenance" && (
              <label className="mission-field">
                <span>Fault</span>
                <select
                  value={category}
                  onChange={(e) => {
                    setCategory(e.target.value);
                    setDescription(ISSUE_TEXT[e.target.value]);
                  }}
                >
                  {issueTypes.map(([key, label]) => (
                    <option key={key} value={key}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <label className="mission-field">
              <span>{kind === "request" ? "What the guest asked for" : "What the guest said"}</span>
              <input value={description} maxLength={300} onChange={(e) => setDescription(e.target.value)} />
            </label>
            {kind === "request" && (
              <p className="mission-note">
                The agent for this kind of request takes it ({agentOf(team, "frontoffice")?.name}: car, luggage and celebrations; {agentOf(team, "operations")?.name}: housekeeping, laundry and dining; {agentOf(team, "transport")?.name}: rides), raises a service ticket and phones the right person.
              </p>
            )}
          </>
        )}
        {error && <div className="form-error">{error}</div>}
        <button type="button" className={`mission-go tone-${lead?.tone ?? "blue"}`} disabled={busy || (kind === "designed" ? !scenario || (needsGuest && !designedGuest) : kind !== "staff_cover" && (!guest || !description.trim()))} onClick={start} data-perm="missions.start">
          {busy ? <LoaderCircle size={15} className="spin" aria-hidden="true" /> : <Play size={15} aria-hidden="true" />} {lead ? `Hand it to ${agentDisplay(lead).roleFirst ? agentLine(lead) : `${lead.name}, ${lead.title}`}` : "Hand it to the right agent"}
        </button>
      </div>
    </section>
  );
}

function WorkflowList({ workflows, team, selectedId, onSelect }) {
  return (
    <aside className="panel wf-list" aria-label="Missions">
      <header className="panel-head">
        <Workflow size={16} aria-hidden="true" /> Missions
        <span className="panel-sub">{workflows.length}</span>
      </header>
      <ol className="conv-items">
        {workflows.length === 0 && <li className="panel-empty">Missions appear here when a guest conversation hands work to the team (a ride, a room fault, a Wi-Fi problem) or when you start one above.</li>}
        {workflows.map((w) => {
          const Icon = TYPE_ICON[w.type] ?? Workflow;
          const lead = agentOf(team, w.lead);
          return (
            <li key={w.id}>
              <button type="button" className={`conv-item${w.id === selectedId ? " is-selected" : ""}`} onClick={() => onSelect(w.id)}>
                <span className={`conv-channel wf-type tone-${lead?.tone ?? "slate"}`}>
                  <Icon size={16} aria-hidden="true" />
                </span>
                <span className="conv-main">
                  <span className="conv-title">{w.title}</span>
                  <span className="conv-sub">
                    {lead?.name} · {w.statusText} · {timeAgo(w.createdAt)}
                  </span>
                </span>
                <span className="conv-side">
                  <StatusChip status={w.status} />
                  {w.trigger === "signal" && (
                    <span className="wf-signal" title="Started by the autopilot on a hotel signal: its calls, emails and messages are practice runs, not sent">
                      <Radar size={11} aria-hidden="true" /> Signal
                    </span>
                  )}
                </span>
              </button>
            </li>
          );
        })}
      </ol>
    </aside>
  );
}

function Facts({ workflow, team }) {
  const d = workflow.data;
  if (workflow.type === "custom") {
    const calls = d.log.filter((e) => e.type === "call");
    return (
      <>
        <span>
          <GitBranch size={14} aria-hidden="true" /> Designed scenario · v{d.scenarioVersion}
        </span>
        {workflow.guestName && (
          <span>
            <Users size={14} aria-hidden="true" /> {workflow.guestName}
          </span>
        )}
        <span>
          <PhoneCall size={14} aria-hidden="true" /> {plural(calls.length, "call")} · {plural(d.visits.length, "step")} so far
        </span>
      </>
    );
  }
  if (workflow.type === "airport_transfer") {
    const r = d.request;
    const Route = r.direction === "departure" ? PlaneTakeoff : PlaneLanding;
    return (
      <>
        <span>
          <Route size={14} aria-hidden="true" /> {r.dateLabel} · {r.direction === "departure" ? "pickup" : "lands"} {r.time}
          {r.flightNumber ? ` · ${r.flightNumber}` : ""}
        </span>
        <span>
          <Users size={14} aria-hidden="true" /> {plural(r.passengers, "passenger")}
        </span>
        <span>
          <Luggage size={14} aria-hidden="true" /> {plural(r.luggage, "suitcase")}
        </span>
        <span>
          <PhoneCall size={14} aria-hidden="true" /> {contactName(team, workflow, "transport_vendor")}
        </span>
      </>
    );
  }
  if (workflow.type === "staff_cover") {
    const s = d.shift;
    return (
      <>
        <span>
          <CalendarClock size={14} aria-hidden="true" /> {s.dateLabel} · {s.start}-{s.end}
        </span>
        <span>
          <Users size={14} aria-hidden="true" /> {s.role} · {s.department}
        </span>
        <span>{s.rate}</span>
      </>
    );
  }
  if (workflow.type === "late_arrival") {
    const b = d.booking;
    return (
      <>
        <span>
          <AlarmClock size={14} aria-hidden="true" /> Due {d.arrival.eta ?? "today"} · noticed {d.arrival.detectedClock}
        </span>
        <span>
          <BedDouble size={14} aria-hidden="true" /> {b.roomType} · {plural(b.nights, "night")}
        </span>
        <span>
          <ShieldCheck size={14} aria-hidden="true" /> {b.guarantee}
        </span>
        {d.meetup && (
          <span>
            <MapPin size={14} aria-hidden="true" /> Three-way call · meets {d.meetup.chauffeur.split(" ")[0]} at {d.meetup.meetAt}
          </span>
        )}
      </>
    );
  }
  if (workflow.type === "waitlist_offer") {
    const e = d.entry;
    return (
      <>
        <span>
          <BedDouble size={14} aria-hidden="true" /> {e.roomType} · tonight · {plural(e.nights, "night")}
        </span>
        <span>
          <Users size={14} aria-hidden="true" /> {e.adults} adults · budget QAR {e.maxRate.toLocaleString("en-US")}
        </span>
      </>
    );
  }
  if (workflow.type === "late_checkout") {
    return (
      <>
        <span>
          <DoorOpen size={14} aria-hidden="true" /> Room {d.room} · check-out 12:00
        </span>
        <span>
          <BedDouble size={14} aria-hidden="true" /> {d.roomType} · {d.tier}
        </span>
      </>
    );
  }
  if (workflow.type === "guest_request") {
    const t = d.ticket;
    return (
      <>
        <span>
          <Users size={14} aria-hidden="true" /> {d.room ? `Room ${d.room} · ` : ""}
          {workflow.guestName}
        </span>
        <span>
          <HandPlatter size={14} aria-hidden="true" /> {t?.department ?? "Triage pending"}
        </span>
        {t && (
          <span>
            <FileText size={14} aria-hidden="true" /> {t.number} · {t.priority}
          </span>
        )}
      </>
    );
  }
  if (workflow.type === "facility_maintenance") {
    const i = d.insight;
    return (
      <>
        <span>
          <Activity size={14} aria-hidden="true" /> {i.category} · {Math.round(i.confidence * 100)}% confidence
        </span>
        <span>
          <Wrench size={14} aria-hidden="true" /> {d.workOrder ? `${d.workOrder.number} · ${d.workOrder.priority}` : i.action.trade} · {d.schedule?.accepted ? d.schedule.window : i.action.window}
        </span>
        {i.valueQar > 0 && (
          <span>
            <ShieldCheck size={14} aria-hidden="true" /> QAR {i.valueQar.toLocaleString("en-US")} at stake
          </span>
        )}
      </>
    );
  }
  if (workflow.type === "rate_change") {
    const c = d.change;
    const p = d.policy;
    return (
      <>
        <span>
          <BedDouble size={14} aria-hidden="true" /> {c.kind === "booking" ? `${c.guestName} · ${c.ref}` : `${c.roomType} · ${c.nightsText}`}
        </span>
        <span>
          <BadgePercent size={14} aria-hidden="true" /> QAR {p.current.toLocaleString("en-US")} → QAR {c.rate.toLocaleString("en-US")} ({p.changePct > 0 ? "+" : p.changePct < 0 ? "−" : ""}
          {Math.abs(p.changePct)}%)
        </span>
        <span>
          <ShieldCheck size={14} aria-hidden="true" /> {p.needsApproval ? `Approver: ${d.approver?.name ?? "a manager by role"}` : "Within the agent's own limit"}
        </span>
      </>
    );
  }
  if (workflow.type === "frontier_medical") {
    return (
      <>
        <span>
          <Users size={14} aria-hidden="true" /> {d.room ? `Room ${d.room} · ` : ""}
          {workflow.guestName ?? "Caller not identified yet"}
        </span>
        <span>
          {d.emergency ? <ShieldCheck size={14} aria-hidden="true" /> : <PhoneCall size={14} aria-hidden="true" />} {d.emergency ? "Emergency: 999 · duty manager · security" : d.doctor ? (d.doctor.hospitalAdvised ? "Doctor advised the emergency department" : `Doctor arrives ${d.doctor.arriveBy}`) : "Doctor joins the call back"}
        </span>
        {d.kpi?.minutes != null && (
          <span>
            <AlarmClock size={14} aria-hidden="true" /> Doctor on the line {d.kpi.text ?? `${d.kpi.minutes} min`} after the first message
          </span>
        )}
      </>
    );
  }
  if (workflow.type === "frontier_group") {
    const r = d.request;
    return (
      <>
        <span>
          <Users size={14} aria-hidden="true" /> {plural(r.groupSize, "guest")} · {r.company}
        </span>
        <span>
          <BedDouble size={14} aria-hidden="true" /> {d.hold?.lines?.length ? `${d.hold.ref} · ${plural(d.hold.lines.reduce((n, l) => n + l.rooms, 0), "room")} ${d.hold.status}` : "Holding rooms"}
        </span>
        <span>
          <PlaneTakeoff size={14} aria-hidden="true" /> {d.groupPlan ? `${d.groupPlan.flight} at ${d.groupPlan.departs} · coach ${d.groupPlan.pickupTime}` : `${r.flight ?? "Flight"} cancelled`}
        </span>
      </>
    );
  }
  if (workflow.type === "frontier_occasion") {
    const q = d.quote;
    return (
      <>
        <span>
          <Users size={14} aria-hidden="true" /> {workflow.guestName} · {q.occasion}
        </span>
        <span>
          <FileText size={14} aria-hidden="true" /> Quote {q.id} · QAR {q.total.toLocaleString("en-US")}
        </span>
        {d.boatPlan && (
          <span>
            <MapPin size={14} aria-hidden="true" /> {d.boatPlan.boat} · boarding {d.boatPlan.boardingTime}
          </span>
        )}
      </>
    );
  }
  return (
    <>
      <span>
        <Database size={14} aria-hidden="true" /> Room {d.room}
        {workflow.guestName ? ` · ${workflow.guestName}` : ""}
      </span>
      <span>
        {workflow.type === "it_incident" ? <Wifi size={14} aria-hidden="true" /> : <Wrench size={14} aria-hidden="true" />} {d.issue?.label ?? workflow.label}
      </span>
      {d.workOrder && (
        <span>
          <FileText size={14} aria-hidden="true" /> {d.workOrder.number} · {d.workOrder.priority}
        </span>
      )}
      {d.incident && (
        <span>
          <FileText size={14} aria-hidden="true" /> {d.incident.number} · {d.incident.severity}
        </span>
      )}
    </>
  );
}

function StepArtifacts({ step, workflow, team, emails, onOpenConversation, onOpenGuest, onShowTab, onShowEmail }) {
  const items = [];
  if (["request", "report"].includes(step.key) && workflow.sourceConversationId) {
    items.push(
      <button key="source" type="button" className="artifact" onClick={() => onOpenConversation(workflow.sourceConversationId)}>
        <MessageSquareText size={13} aria-hidden="true" /> Guest conversation
      </button>,
    );
  }
  for (const call of workflow.calls.filter((c) => c.step === step.key && c.status !== "cancelled")) {
    const [label, tone] = call.outcome === "not_started" ? ["Didn't start", "bad"] : (CALL_STATE[call.status] ?? [call.status, "muted"]);
    items.push(
      <span key={call.id} className={`artifact-chip call-${tone}`}>
        <PhoneCall size={12} aria-hidden="true" /> {call.contactName ?? contactName(team, workflow, call.contact)} · {label}
        {call.mode ? ` · ${call.mode === "ai" ? (workflow.data?.autopilot ? "practice call (AI)" : "AI stand-in") : "real phone"}` : ""}
        {call.conference?.joinedClock ? ` · three-way with ${call.conference.name}` : ""}
      </span>,
    );
    if (call.conversationId && ["done", "failed"].includes(call.status)) {
      items.push(
        <button key={`${call.id}-rec`} type="button" className="artifact" onClick={() => onOpenConversation(call.conversationId)}>
          <Disc size={13} aria-hidden="true" /> {workflow.data?.autopilot ? "Transcript" : "Recording & transcript"}
        </button>,
      );
    }
  }
  if (step.key === "po_draft" && workflow.data.po?.checks) {
    items.push(
      <span key="checks" className="check-row">
        {workflow.data.po.checks.map((check) => (
          <span key={check.key} className={`check check-${check.ok === false ? "bad" : check.ok ? "ok" : "unknown"}`} title={check.detail}>
            {check.ok === false ? <TriangleAlert size={12} /> : <ShieldCheck size={12} />} {check.label}
          </span>
        ))}
      </span>,
    );
  } else if (DOC_STEP[step.key] && workflow.data[DOC_STEP[step.key]] && step.status === "done") {
    items.push(
      <button key="doc" type="button" className="artifact" onClick={() => onShowTab("doc")}>
        <FileText size={13} aria-hidden="true" /> {DOC_LABEL[workflow.type]}
      </button>,
    );
  }
  if (step.key === "approval" && workflow.status === "awaiting_approval") {
    items.push(
      <button key="approve" type="button" className="artifact artifact-warn" onClick={() => onShowTab("approval")}>
        <Bell size={13} aria-hidden="true" /> Open the approvals app
      </button>,
    );
  }
  if (step.emailId) {
    const email = emails.find((e) => e.id === step.emailId);
    items.push(
      <button key="email" type="button" className="artifact" onClick={() => onShowEmail(step.emailId)}>
        <Mail size={13} aria-hidden="true" /> {email?.status === "sent" ? "View sent email" : email?.status === "simulated" ? "View practice email" : "Preview email"}
      </button>,
    );
  }
  if (step.key === "booking" && step.status === "done" && workflow.guestId) {
    items.push(
      <button key="guest" type="button" className="artifact" onClick={() => onOpenGuest(workflow.guestId)}>
        <Database size={13} aria-hidden="true" /> Guest record
      </button>,
    );
  }
  return items;
}

/** An agent waiting for a person's go-ahead (Access management › AI agents), and what the policy blocked on this mission. */
function AccessStrip({ workflow, team, onNavigate = null }) {
  const [busy, setBusy] = useState(null);
  const [error, setError] = useState(null);
  const pending = workflow.access?.pending ?? [];
  const blocked = (workflow.access?.blocked ?? []).filter((b) => !workflow.statusText?.startsWith(b.text)).slice(-3);
  if (!pending.length && !blocked.length) return null;
  const decide = async (p, approve) => {
    setBusy(p.id);
    setError(null);
    try {
      await api.decideAgentRequest(p.id, approve);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(null);
    }
  };
  return (
    <div className="wf-access" aria-label="Access management">
      {pending.map((p) => (
        <div key={p.id} className="wf-access-row is-pending">
          <ShieldUser size={16} aria-hidden="true" />
          <span>
            <strong>
              {p.task ? `Task for ${p.assignee ?? "a person"}: ${p.what.replace(/ \([^)]*\)$/, "")}` : `${agentOf(team, p.agent)?.name ?? p.agent} asks a person to ${p.what}`}
              {!p.task && p.amount != null ? ` (QAR ${Math.round(p.amount).toLocaleString("en-US")})` : ""}
            </strong>
            <small>{p.task ? `Handed over by ${agentOf(team, p.agent)?.name ?? p.agent} at ${p.clock}${p.due ? ` · needed by ${p.due}` : ""} · marked done here or on their Microsoft Teams card` : `${p.guardrail ? "Guardrails" : "Access management · AI agent permissions"} · asked at ${p.clock}`}</small>
            {p.guardrail && <GuardrailLink guardrail={p.guardrail} onNavigate={onNavigate} />}
            <TeamsBadge refKey={`request:${p.id}`} className="wf-access-teams" />
          </span>
          <button type="button" className="btn-primary acm-btn" disabled={busy === p.id} onClick={() => decide(p, true)} data-perm={p.task ? "missions.start" : "missions.approve"} data-perm-amount={p.task ? undefined : (p.amount ?? undefined)}>
            <ThumbsUp size={14} aria-hidden="true" /> {p.task ? "Mark done" : "Approve"}
          </button>
          <button type="button" className="btn-secondary acm-btn" disabled={busy === p.id} onClick={() => decide(p, false)} data-perm={p.task ? "missions.start" : "missions.approve"}>
            <ThumbsDown size={14} aria-hidden="true" /> {p.task ? "Can't do it" : "Decline"}
          </button>
        </div>
      ))}
      {blocked.map((b) => (
        <div key={`${b.at}-${b.op}`} className="wf-access-row is-blocked">
          <ShieldAlert size={16} aria-hidden="true" />
          <span>
            <strong>{b.text}</strong>
            <small>
              {b.clock} · {b.guardrail ? "a Global Administrator changes the guardrail, then retry" : b.text.includes("a person declined it") ? "a retry asks again" : "change it in Access management › AI agents, then retry"}
            </small>
            {b.guardrail && <GuardrailLink guardrail={b.guardrail} onNavigate={onNavigate} />}
          </span>
        </div>
      ))}
      {error && <div className="wf-access-error">{error}</div>}
    </div>
  );
}

/** Who gave the agent this mission: a job assigned in Agent 360 (priority, due time, note), or a person's start. */
function AssignedLine({ workflow, lead }) {
  const a = workflow.assigned;
  const by = a?.by ?? workflow.startedBy?.name;
  const roles = workflow.startedBy?.roles?.join(", ");
  return (
    <div className={`wf-assigned${a?.priority && a.priority !== "normal" ? ` is-${a.priority}` : ""}`}>
      <BriefcaseBusiness size={13} aria-hidden="true" />
      <span>
        {a ? "Job assigned to " : "Started for "}
        <b>{lead?.name ?? workflow.lead}</b> by <b>{by}</b>
        {roles ? ` (${roles})` : ""}
        {a?.via === "teams" && (
          <>
            {" "}
            in <TeamsMark size={12} className="tms-inline-mark" /> Microsoft Teams
          </>
        )}
        {a?.clock ? ` at ${a.clock}` : ""}
      </span>
      {a?.priority && a.priority !== "normal" && (
        <em className="wf-assigned-tag">
          <Flag size={11} aria-hidden="true" /> {a.priority === "urgent" ? "Urgent" : "High priority"}
        </em>
      )}
      {a?.due && <em className="wf-assigned-tag">Due by {a.due}</em>}
      {a?.note && <q>{a.note}</q>}
    </div>
  );
}

const LESSON_STATE = { proposed: "Waiting for a person", active: "Approved · in use", retired: "Retired", rejected: "Rejected" };
const LOOKED_BACK = new Set(["completed", "rejected", "cancelled", "needs_attention"]);

/**
 * What the AI learned from a finished mission: its retrospective and the lessons it proposed. A lesson changes nothing
 * until a person approves it (AI workforce › Agent Knowledge); approved ones guide the next plans and decisions.
 */
function MissionLearning({ workflow, onNavigate }) {
  const [learned, setLearned] = useState(null);
  const ended = LOOKED_BACK.has(workflow.status);
  const load = useCallback(() => {
    if (!ended) return Promise.resolve();
    return api.learning().then(
      (d) => setLearned({ retro: (d.retros ?? []).find((r) => r.missionId === workflow.id) ?? null, lessons: (d.lessons ?? []).filter((l) => l.missionId === workflow.id) }),
      () => {},
    );
  }, [workflow.id, ended]);
  useEffect(() => {
    setLearned(null);
    load();
  }, [load]);
  useLive("agentic.updated", useCallback((e) => e?.part === "learning" && load(), [load]));
  if (!learned?.retro && !learned?.lessons?.length) return null;
  const { retro, lessons } = learned;
  const waiting = lessons.filter((l) => l.status === "proposed").length;
  return (
    <div className="wf-learning">
      <div className="wf-learning-head">
        <GraduationCap size={15} aria-hidden="true" />
        <b>What the AI learned from this mission</b>
        <span>
          {plural(lessons.length, "lesson")}
          {waiting ? ` · ${waiting} waiting for a person` : ""}
        </span>
        {onNavigate && (
          <button type="button" className="btn-small" onClick={() => onNavigate("workforce", "learning")}>
            Review in AI workforce › Agent Knowledge
          </button>
        )}
      </div>
      {retro?.summary && <p>{retro.summary}</p>}
      {lessons.length > 0 && (
        <ul>
          {lessons.map((l) => (
            <li key={l.id} className={`is-${l.status}`}>
              <em>{LESSON_STATE[l.status] ?? l.status}</em>
              {l.text}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function Relay({ workflow, team, emails, config, dynamics, busy, onStartCall, onOpenConversation, onOpenGuest, onShowTab, onShowEmail, onOpenDetail, onNavigate }) {
  const [error, setError] = useState(null);
  const actors = actorsFor(team);
  const lead = agentOf(team, workflow.lead);
  const nextCall = workflow.calls.find((c) => c.status === "queued");
  const onCall = workflow.calls.some((c) => ["claimed", "live"].includes(c.status));
  const act = (fn) => async () => {
    setError(null);
    try {
      await fn();
    } catch (err) {
      setError(err.message);
    }
  };
  return (
    <section className="panel wf-relay" aria-label="Mission">
      <div className="wf-head">
        <div>
          <div className="conv-kicker">
            {workflow.label} · {workflow.id} · led by {lead?.name} ({lead?.department}) · started {workflow.clock ?? timeOfDay(workflow.createdAt)}
            {workflow.trigger === "watch" ? " by the AI watch" : workflow.trigger === "iot" ? " from an AI prediction on the building's sensors" : workflow.trigger === "d365" ? " by a booking in Dynamics 365" : workflow.trigger === "signal" ? " by the autopilot on a hotel signal" : workflow.trigger === "email" ? " from an email to the hotel" : ""}
            {workflow.data?.autopilot ? " · autopilot: its calls, emails and messages are practice runs, not sent" : ""}
          </div>
          <h2>{workflow.title}</h2>
          <div className="wf-facts">
            <Facts workflow={workflow} team={team} />
          </div>
        </div>
        <div className="wf-actions">
          <StatusChip status={workflow.status} />
          <TeamsBadge refKey={`mission:${workflow.id}`} />
          <CaseTag w={workflow} dynamics={dynamics} onOpen={onOpenDetail ? () => onOpenDetail({ kind: "crm", workflowId: workflow.id }) : null} />
          {nextCall && (
            <button type="button" className="btn-primary" disabled={busy} onClick={() => onStartCall({ workflow, call: nextCall })} data-perm="calls.place">
              <PhoneCall size={15} aria-hidden="true" /> {agentOf(team, nextCall.agent)?.name} calls {nextCall.contactName ?? contactName(team, workflow, nextCall.contact)}
            </button>
          )}
          {workflow.type === "late_arrival" && workflow.status === "needs_attention" && (
            <button type="button" className="btn-secondary" onClick={act(() => api.workflowAction(workflow.id, "no_show"))} title="Night audit: apply the no-show policy and release the room" data-perm="missions.approve">
              <AlarmClock size={15} aria-hidden="true" /> Record no-show
            </button>
          )}
          {workflow.hold ? (
            <button type="button" className="btn-secondary" onClick={act(() => api.retryWorkflow(workflow.id))} title="A person has dealt with it: the mission goes back to where it was" data-perm="missions.manage">
              <Check size={15} aria-hidden="true" /> Mark resolved
            </button>
          ) : (
            ["needs_attention", "failed"].includes(workflow.status) && (
              <button type="button" className="btn-secondary" onClick={act(() => api.retryWorkflow(workflow.id))} data-perm="missions.manage">
                <RefreshCw size={15} aria-hidden="true" /> Retry
              </button>
            )
          )}
          {!FINAL.has(workflow.status) && !onCall && !workflow.hold && (
            <button type="button" className="btn-small" onClick={act(() => window.confirm(say(`Cancel "${workflow.title}"? Calls it has not placed yet are dropped; nothing already sent is undone.`)) && api.cancelWorkflow(workflow.id))} data-perm="missions.manage">
              Cancel
            </button>
          )}
        </div>
      </div>
      <div className={`wf-status-line tone-${lead?.tone ?? "blue"}`}>
        {workflow.status === "working" || onCall ? <LoaderCircle size={14} className="spin" aria-hidden="true" /> : <Workflow size={14} aria-hidden="true" />}
        {workflow.statusText}
      </div>
      {(workflow.assigned || workflow.startedBy) && <AssignedLine workflow={workflow} lead={lead} />}
      <AccessStrip workflow={workflow} team={team} onNavigate={onNavigate} />
      {error && <div className="banner-error">{error}</div>}

      <ol className="relay">
        {workflow.steps.map((step) => {
          const actor = actors[step.actor] ?? actors.booking;
          const state = STEP_STATE[step.status] ?? STEP_STATE.pending;
          const Icon = actor.icon;
          const StateIcon = state.icon;
          const records = (workflow.crm?.ops ?? []).filter((op) => !op.secondary && (op.step === step.key || (!workflow.steps.some((s) => s.key === op.step) && step === workflow.steps[op.kind === "resolve" ? workflow.steps.length - 1 : 0])));
          return (
            <li key={step.key} className={`relay-step step-${step.status} tone-${actor.tone}`}>
              <span className="relay-node">
                {actor.agent ? (
                  <Avatar look={agentLook(actor.agent)} talking={workflow.calls.some((c) => c.step === step.key && c.status === "live")} />
                ) : actor.person ? (
                  <Avatar look={personLook(actor.person.name)} />
                ) : (
                  <Icon size={18} aria-hidden="true" />
                )}
              </span>
              <div className="relay-body">
                <div className="relay-agent">
                  <strong>{actor.name}</strong>
                  <span>{actor.role}</span>
                </div>
                <div className="relay-title">{step.title}</div>
                {step.detail && <div className="relay-detail">{plainDetail(step.detail)}</div>}
                <RunBrief step={step} workflow={workflow} />
                {records.length > 0 && (
                  <div className="relay-crm">
                    {records.map((op) => (
                      <CrmOpRow key={op.key} op={op} showDetail={false} onOpen={onOpenDetail ? () => onOpenDetail({ kind: "crm", workflowId: workflow.id, key: op.key }) : null} />
                    ))}
                  </div>
                )}
                <div className="relay-artifacts">
                  <StepArtifacts step={step} workflow={workflow} team={team} emails={emails} onOpenConversation={onOpenConversation} onOpenGuest={onOpenGuest} onShowTab={onShowTab} onShowEmail={onShowEmail} />
                  {onOpenDetail && step.status !== "pending" && (
                    <button type="button" className="artifact" onClick={() => onOpenDetail({ kind: "step", workflowId: workflow.id, stepKey: step.key })} title="Everything this step did, and the mission's full audit trail">
                      <Eye size={13} aria-hidden="true" /> Details
                    </button>
                  )}
                </div>
              </div>
              <span className="relay-state">
                <StateIcon size={15} className={state.spin ? "spin" : undefined} aria-hidden="true" />
                {state.label}
                {step.at && step.status !== "pending" && <time>{step.clock ?? timeOfDay(step.at)}</time>}
              </span>
            </li>
          );
        })}
      </ol>
      <MissionLearning workflow={workflow} onNavigate={onNavigate} />
      <p className="wf-foot">
        Every call is recorded, transcribed and summarised by AI. Documents and emails are generated from the facts agreed on the calls; people approve spend above QAR {config.finance.approvalThreshold}.
      </p>
    </section>
  );
}

/** The mission ledger: the roster, the mission launcher, every mission with its relay of steps and its documents. */
function MissionLedger({ workflows, emails, whatsappMessages = [], team, guests, config, dynamics, live, selectedId, onSelect, busy, handoffMode, onHandoffMode, autoHandoff, onAutoHandoff, onStartCall, onOpenConversation, onOpenGuest, onOpenDetail, onNavigate }) {
  const selected = workflows.find((w) => w.id === selectedId) ?? workflows[0] ?? null;
  const [tab, setTab] = useState("doc");
  const [emailId, setEmailId] = useState(null);
  // Follow the mission: the approvals app while it waits for a decision.
  useEffect(() => {
    if (selected?.status === "awaiting_approval") setTab("approval");
  }, [selected?.id, selected?.status]);
  useEffect(() => {
    setEmailId(null);
  }, [selected?.id]);

  return (
    <div className="operations">
      <div className="ops-bar">
        <Roster team={team} workflows={workflows} live={live} />
        <CallSettings team={team} hosted={config.hosted} handoffMode={handoffMode} onHandoffMode={onHandoffMode} autoHandoff={autoHandoff} onAutoHandoff={onAutoHandoff} />
      </div>
      <div className="ops-left">
        <MissionLauncher config={config} guests={guests} team={team} onStarted={onSelect} />
        <WorkflowList workflows={workflows} team={team} selectedId={selected?.id} onSelect={onSelect} />
      </div>
      {selected ? (
        <>
          <Relay
            workflow={selected}
            team={team}
            emails={emails}
            config={config}
            dynamics={dynamics}
            busy={busy}
            onStartCall={onStartCall}
            onOpenConversation={onOpenConversation}
            onOpenGuest={onOpenGuest}
            onOpenDetail={onOpenDetail}
            onNavigate={onNavigate}
            onShowTab={setTab}
            onShowEmail={(id) => {
              setEmailId(id);
              setTab("emails");
            }}
          />
          <Documents workflow={selected} team={team} emails={emails} whatsappMessages={whatsappMessages} config={config} tab={tab} onTab={setTab} emailId={emailId} onEmail={setEmailId} />
        </>
      ) : (
        <section className="panel conv-empty wf-empty">
          <Workflow size={28} aria-hidden="true" />
          <h2>Six AI agents that hand work to each other</h2>
          <p>
            Tell {config.agentName} on a call that the air conditioning is broken, the Wi-Fi keeps dropping, or that you need a car from the airport. The Operations, IT or Transport agent takes over, phones the right person, the Finance agent raises a purchase order for approval, and every document goes out by email. Or start a mission on the left.
          </p>
        </section>
      )}
    </div>
  );
}

export const OPERATIONS_TABS = [
  { id: "agents", label: "Agent operations", sub: "What each agent did · its value", icon: UsersRound },
  { id: "ledger", label: "Mission ledger", sub: "Missions · relay · documents", icon: Workflow },
];

/**
 * The Operations center: Agent operations (default: every agent's work, filtered, with its value) and the mission
 * ledger. `section` is kept by the app, so opening a mission from anywhere lands on the ledger with it selected.
 */
export default function Operations({ section = "agents", onSection, liveKey, ...props }) {
  const tabs = visibleTabs("operations", OPERATIONS_TABS);
  const current = tabs.some((t) => t.id === section) ? section : (tabs[0]?.id ?? "agents");
  const needsPerson = props.workflows.filter((w) => ["awaiting_approval", "needs_attention"].includes(w.status)).length;
  return (
    <div className={`ops-center is-${current}`}>
      <div className="ht-bar">
        <div className="seg seg-light dz-tabs" role="tablist" aria-label="Operations center">
          {tabs.map(({ id, label, sub, icon: Icon }) => (
            <button key={id} type="button" role="tab" aria-selected={current === id} aria-pressed={current === id} onClick={() => onSection?.(id)}>
              <Icon size={16} aria-hidden="true" />
              <span>
                <strong>
                  {label}
                  {id === "ledger" && needsPerson > 0 && <em className="ops-center-alert">{needsPerson}</em>}
                </strong>
                <small>{sub}</small>
              </span>
            </button>
          ))}
        </div>
        {current === "agents" && <p className="ht-note">Pick an agent to see every mission, call, message and decision it handled · updates live as the agents work</p>}
      </div>
      {current === "agents" ? (
        <AgentOps
          team={props.team}
          liveKey={liveKey}
          onOpenConversation={props.onOpenConversation}
          onOpenDetail={props.onOpenDetail}
          onOpenAgent={props.onOpenAgent}
          onOpenMission={(id) => {
            props.onSelect(id);
            onSection?.("ledger");
          }}
        />
      ) : (
        <MissionLedger {...props} />
      )}
    </div>
  );
}
