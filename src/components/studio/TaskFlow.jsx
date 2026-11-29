// "What the agent is doing": the call in progress as a flow of plain-language steps (connecting, listening, each action
// as it starts and finishes, the summary) and, for a mission call, who does what next and what is recorded in the CRM.
// The hotel's words: no system names besides the CRM.
import { useEffect, useMemo, useRef } from "react";
import { CalendarCheck, Check, CircleDashed, Ear, LoaderCircle, PhoneCall, ScanFace, Search, Send, Sparkles, TriangleAlert, Workflow } from "lucide-react";
import { duration, plainDetail } from "../../format.js";
import { actorsFor, FINAL } from "../team.js";
import { callingText, hotelTime } from "../activity/activity.js";
import { actionDetail, actionTitle, elapsed, TOOL_META, useTicker } from "./shared.js";
import { PARTNER_STATE } from "./Stage.jsx";
import "../activity/activity.css";

const IDLE = [
  { icon: PhoneCall, title: "Connecting", detail: "A call, or a guest at the lobby screen" },
  { icon: Ear, title: "Listening", detail: "What the guest or colleague asks for" },
  { icon: Search, title: "Looking things up", detail: "Bookings, availability, the hotel's information" },
  { icon: CalendarCheck, title: "Booking & updating records", detail: "Reservations, charges, work orders" },
  { icon: Send, title: "Sending confirmations", detail: "Emails, WhatsApp and texts" },
  { icon: Sparkles, title: "Summary & next actions", detail: "Written for the team after the call" },
];
const SYSTEM_KIND = { booking: "Booking", search: "Hotel information", workflow: "Records" };
const STATE_ICON = { done: Check, running: LoaderCircle, failed: TriangleAlert, next: CircleDashed };

/** A mission's operation in the CRM as a flow step: done with its record, or in progress ("Registering the case in the CRM"). */
function crmStep(w, op) {
  if (op.state === "done") return { id: `crm-${w.id}-${op.key}`, kind: "CRM", at: op.at ? Date.parse(op.at) : null, clock: op.clock, status: "done", title: op.title, detail: op.detail ?? null };
  if (op.state === "pending") return { id: `crm-${w.id}-${op.key}`, kind: "CRM", at: null, status: "running", title: op.title, detail: null };
  return null;
}

const stripStandIn = (name) => String(name ?? "").replace(/ \(AI stand-in\)$/, "");

function otherParty(live) {
  if (live.channel === "agent") return stripStandIn(live.counterpart) || "them";
  return live.guestName ?? (live.inbound ? "the caller" : live.channel === "concierge" ? "the visitor" : "the guest");
}

function opening(live, other) {
  const connected = Boolean(live.connectedAt);
  const failed = live.status === "ended" && !connected;
  const base = { id: "open", at: live.startedAt, status: failed ? "failed" : connected ? "done" : "running" };
  if (live.channel === "concierge") return { ...base, kind: "Lobby screen", title: connected ? `${live.agentName ?? "The concierge"} is with ${other}` : `Starting ${live.agentName ?? "the concierge"} at the lobby screen`, detail: connected ? "Face to face, by voice" : null };
  if (live.inbound) return { ...base, kind: "Incoming call", title: connected ? `Answered ${other}` : "Answering a call to the hotel", detail: live.purposeLabel ?? null };
  const role = live.channel === "agent" && live.counterpartRole ? live.counterpartRole : null;
  const title = failed ? `${other} did not answer` : connected ? `${other} picked up` : live.status === "ringing" ? `Ringing ${other}` : `Calling ${other}`;
  return { ...base, kind: "Phone", title, detail: role ?? live.purposeLabel ?? null };
}

function actionStep(action, live) {
  const meta = TOOL_META[action.name];
  const status = action.status === "running" ? "running" : action.status === "error" ? "failed" : "done";
  const partner = ["add_to_call", "remove_from_call"].includes(action.name) && live.partner?.name ? `${live.partner.name} · ${PARTNER_STATE[live.partner.state] ?? live.partner.state}` : null;
  const kind = action.handoff ? "Hand-off" : action.crm ? "Updated" : (SYSTEM_KIND[meta?.system] ?? "Call");
  return { id: action.id, at: Date.parse(action.at), status, kind, title: actionTitle(action), detail: partner ?? actionDetail(action) };
}

/** The steps so far, oldest first, then what comes next. */
function flowOf(live, { conversation, workflow, handoffs, team }) {
  const other = otherParty(live);
  const ended = live.status === "ended";
  const steps = [opening(live, other)];
  const items = [
    ...live.transcript.map((line) => ({ at: Date.parse(line.at), line })),
    ...live.actions.map((action) => ({ at: Date.parse(action.at), action })),
  ].sort((a, b) => a.at - b.at);
  // One "Listening" step per stretch of conversation: it shows the other side's latest words until the agent acts.
  let listen = null;
  for (const item of items) {
    if (item.action) {
      if (listen) listen.closed = true;
      steps.push(actionStep(item.action, live));
    } else if (item.line.role !== "agent") {
      const who = item.line.role === "participant" ? (item.line.speaker ?? live.partner?.name ?? "the partner") : other;
      if (listen && !listen.closed && listen.who === who) {
        if (item.line.text) listen.quote = item.line.text;
        continue;
      }
      listen = { id: `listen-${item.line.id}`, kind: "Listening", who, at: item.at, quote: item.line.text, closed: false };
      steps.push(listen);
    }
  }
  for (const step of steps) {
    if (!step.who) continue;
    const current = step === steps.at(-1) && !ended && !step.closed;
    Object.assign(step, { status: current ? "running" : "done", title: `Listening to ${step.who}`, detail: step.quote ? `“${step.quote}”` : "…", quote: true });
  }

  if (ended && live.connectedAt) {
    steps.push({ id: "end", kind: "Phone", at: live.endedAt, status: "done", title: live.channel === "concierge" ? "Conversation ended" : "Call ended", detail: `Lasted ${duration(elapsed(live))}` });
    if (live.transcript.filter((t) => t.text).length > 1) {
      const notes = conversation?.aiNotes;
      steps.push({ id: "summary", kind: "AI summary", at: notes ? Date.parse(notes.createdAt) : null, status: notes ? "done" : "running", title: notes ? "Wrote the summary & next actions" : "Writing the summary & next actions", detail: notes?.headline ?? null });
    }
  }

  const actors = actorsFor(team);
  const who = (key) => (key === "booking" ? "Bookings" : (actors[key]?.name ?? "Team"));
  const next = [];
  if (workflow && live.channel === "agent") {
    const call = workflow.calls.find((c) => c.id === live.callId);
    const index = workflow.steps.findIndex((s) => s.key === call?.step);
    const after = workflow.steps.slice(index + 1).filter((s) => s.status !== "skipped");
    const ops = workflow.crm?.ops ?? [];
    const crmOf = (filter) => ops.filter(filter).map((op) => crmStep(workflow, op)).filter(Boolean);
    // The mission's case was registered (and assigned to its department) before this call.
    steps.unshift(...crmOf((op) => op.kind === "case"));
    if (ended) {
      // What this call settled, recorded in the CRM: the task for the person it was handed to, the call logged on the case.
      steps.push(...crmOf((op) => op.kind !== "case" && op.step === call?.step && (!op.secondary || op.key === `call:${call?.id}`)));
      for (const s of after.filter((x) => ["done", "running", "waiting", "failed"].includes(x.status))) {
        steps.push({ id: `m-${s.key}`, kind: who(s.actor), at: s.at ? Date.parse(s.at) : null, clock: s.clock, status: s.status === "done" ? "done" : s.status === "failed" ? "failed" : "running", title: s.title, detail: plainDetail(s.detail) ?? null });
        steps.push(...crmOf((op) => op.step === s.key && !op.secondary && op.state === "done"));
      }
    }
    for (const s of after.filter((x) => x.status === "pending").slice(0, ended ? 2 : 1)) next.push({ id: `n-${s.key}`, kind: `Next · ${who(s.actor)}`, status: "next", title: s.title, detail: null });
  }
  for (const w of handoffs) {
    const lead = actors[w.lead]?.name ?? "A colleague";
    if (!ended || w.status === "waiting_handoff") next.push({ id: `h-${w.id}`, kind: `Next · ${lead} takes over`, status: "next", title: w.title, detail: "Starts when this conversation ends" });
    else {
      steps.push({ id: `h-${w.id}`, kind: `${lead} takes over`, at: Date.parse(w.createdAt), clock: w.clock, status: FINAL.has(w.status) ? "done" : "running", title: w.title, detail: w.statusText });
      // The hand-off is a case in the CRM, assigned to the department that does the work.
      steps.push(...(w.crm?.ops ?? []).filter((op) => op.kind === "case" || op.kind === "route").map((op) => crmStep(w, op)).filter(Boolean));
    }
  }
  const settled = ended && !steps.some((s) => s.status === "running") && !next.length && (!workflow || live.channel !== "agent" || FINAL.has(workflow.status) || workflow.status === "needs_attention");
  if (settled) steps.push({ id: "done", kind: "Done", at: null, status: "done", title: live.connectedAt ? "Done" : "Stopped", detail: workflow?.statusText ?? (conversation?.aiNotes ? "Saved with the transcript and summary" : null) });
  return [...steps, ...next];
}

function Step({ step, clock }) {
  const Icon = STATE_ICON[step.status] ?? Check;
  const time = step.status === "next" ? "" : step.at ? hotelTime(step.at, clock, { seconds: true }) : (step.clock ?? "");
  return (
    <li className={`tf-step is-${step.status}`}>
      <span className="tf-top">
        <span className="tf-icon">
          <Icon size={11} className={step.status === "running" ? "spin" : undefined} aria-hidden="true" />
        </span>
        <span className="tf-kind">{step.kind}</span>
        {time && <time>{time}</time>}
      </span>
      <span className="tf-title" title={step.title}>
        {step.title}
      </span>
      {step.detail && (
        <span className={`tf-detail${step.quote ? " is-quote" : ""}`} title={step.detail} dir="auto">
          {step.detail}
        </span>
      )}
    </li>
  );
}

export default function TaskFlow({ live, config, conversation, workflow, handoff, team, clock }) {
  const list = useRef(null);
  const stick = useRef(true);
  const running = Boolean(live && live.status !== "ended");
  useTicker(Boolean(running && live.connectedAt));
  const handoffs = useMemo(() => (live && live.channel !== "agent" ? (handoff?.workflows ?? []) : []), [live, handoff]);
  const steps = live ? flowOf(live, { conversation, workflow, handoffs, team }) : null;
  const last = steps?.findLast((s) => s.status !== "next");
  const key = steps ? `${steps.length}|${last?.id}|${last?.status}|${last?.detail?.length ?? 0}` : "idle";

  // Keep the newest step in view, unless the presenter scrolled back to an earlier one.
  useEffect(() => {
    const el = list.current;
    if (el && stick.current) el.scrollTo({ left: el.scrollWidth, behavior: "smooth" });
  }, [key]);
  useEffect(() => {
    stick.current = true;
  }, [live?.startedAt]);
  const onScroll = () => {
    const el = list.current;
    if (el) stick.current = el.scrollLeft + el.clientWidth >= el.scrollWidth - 48;
  };

  const agent = live?.agentName ?? config.agentName;
  const practice = live?.transport === "simulated";
  const context = !live ? "each step appears here as it happens" : live.channel === "agent" ? [callingText(live.purposeLabel, live.agentName), workflow?.title].filter(Boolean).join(" · ") : [live.purposeLabel, live.scenario?.title].filter(Boolean).join(" · ");
  const badge = !live ? null : live.status === "ended" ? ["Ended", ""] : live.connectedAt ? [`Live ${duration(elapsed(live))}`, " is-live"] : live.status === "ringing" ? ["Ringing", " is-live"] : ["Connecting", ""];

  return (
    <section className="panel tf-panel" aria-label={`What ${agent} is doing`}>
      <header className="panel-head">
        {live?.channel === "concierge" ? <ScanFace size={16} aria-hidden="true" /> : live?.channel === "agent" ? <Workflow size={16} aria-hidden="true" /> : <PhoneCall size={16} aria-hidden="true" />}
        <span className="tf-head-title">{live ? `What ${agent} is doing` : "What the agents are doing"}</span>
        <span className="tf-context" title={context}>
          {context}
        </span>
        {(practice || live?.standIn) && <span className="tf-badge is-practice">{practice ? "Practice call" : "Rehearsal"}</span>}
        {badge && <span className={`tf-badge${badge[1]}`}>{badge[0]}</span>}
      </header>
      <ol ref={list} className="tf-flow" onScroll={onScroll} aria-live="polite">
        {steps
          ? steps.map((step) => <Step key={step.id} step={step} clock={clock} />)
          : IDLE.map(({ icon: Icon, title, detail }) => (
              <li key={title} className="tf-step is-idle">
                <span className="tf-top">
                  <span className="tf-icon">
                    <Icon size={11} aria-hidden="true" />
                  </span>
                </span>
                <span className="tf-title">{title}</span>
                <span className="tf-detail">{detail}</span>
              </li>
            ))}
      </ol>
    </section>
  );
}
