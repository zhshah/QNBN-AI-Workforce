// The operation details drawer: the full record of one thing an agent did (an email with its document, a WhatsApp or
// text message, a call with its summary, actions and transcript, a mission step and what it changed, a signal and the
// decision taken on it), always with the mission's audit trail and links to the ledger, the conversation and the guest.
import { useEffect, useMemo, useRef, useState } from "react";
import {
  Activity,
  ArrowLeft,
  ArrowUpRight,
  Ban,
  BrainCircuit,
  Check,
  CircleDashed,
  CircleX,
  Eye,
  FileText,
  FolderOpen,
  History,
  Hourglass,
  Inbox,
  ListChecks,
  LoaderCircle,
  Mail,
  MessageCircle,
  MessageSquareText,
  PhoneCall,
  Radar,
  Repeat,
  Sparkles,
  TableProperties,
  Workflow,
  X,
  Zap,
} from "lucide-react";
import { duration, formatPhone, humanize, plainDetail, plural } from "../../format.js";
import { Quoted } from "../../vocab.js";
import { actorsFor, agentOf, STATUS } from "../team.js";
import Avatar, { agentLook, personLook } from "../Avatar.jsx";
import { EmailFrame, EMAIL_KIND } from "../mail/Mail.jsx";
import { InboundDetail, INBOUND_STATUS, INTENT, senderLabel } from "../mail/Inbox.jsx";
import { Formatted, WA_STATUS } from "../mail/WhatsApp.jsx";
import { DOC_LABEL, MissionDocument } from "../operations/Documents.jsx";
import { actionDetail, actionTitle, TOOL_META } from "../studio/shared.js";
import { moneyOf } from "../command/value.js";
import { RankingCards } from "../designer/DataSteps.jsx";
import { RunEvidence } from "../designer/MissionRun.jsx";
import { afterName, hotelTime, personLabel } from "./activity.js";
import { caseOf, CaseCard, CaseTag, CRM_STATE, crmIcon, crmKind, CrmOpRow, crmOps, D365Mark, OpenInD365 } from "./CrmOps.jsx";
import "./activity.css";
import { agentDisplay } from "../agentIdentity.js";
import CaseLink from "../cases/CaseLink.jsx";

const EMAIL_STATE = { sent: ["Sent", "ok"], simulated: ["Practice run · not sent", "muted"], queued: ["Queued", "warn"], sending: ["Sending…", "live"], preview: ["Preview · not sent", "info"], failed: ["Failed", "bad"], cancelled: ["Not sent", "muted"] };
const OUTCOME = { completed: ["Completed", "ok"], ended_by_guest: ["Ended by the other side", "muted"], not_connected: ["No answer", "bad"], not_started: ["Did not start", "bad"], failed: ["Failed", "bad"], declined: ["Declined", "muted"], voicemail: ["Voicemail", "muted"], callback_requested: ["Call back requested", "warn"], changes_requested: ["Changes requested", "info"], wrong_person: ["Wrong person", "muted"] };
const STEP_STATE = { done: [Check, "Done", "ok"], running: [LoaderCircle, "Working", "live"], waiting: [Hourglass, "Waiting", "info"], failed: [CircleX, "Stopped", "bad"], skipped: [Ban, "Skipped", "muted"], preview: [Eye, "Preview", "info"], pending: [CircleDashed, "Next", "muted"] };
const SIGNAL_STATE = { scheduled: ["Planned", "muted"], due: ["Queued", "info"], started: ["Running", "live"], done: ["Done", "ok"], failed: ["Needs a person", "bad"], skipped: ["Skipped", "muted"] };
const DECISION_MODE = { auto: "The agent acted on its own (within the autonomy policy)", approve: "A manager approved it", shadow: "Shadow mode: recorded what the agent would do" };
const CHANNEL = { whatsapp: "WhatsApp", sms: "Text message" };

const qar = (n) => `QAR ${Math.round(n).toLocaleString("en-US")}`;
const pct = (n) => `${Math.round(n * 100)}%`;

/** The records a mission created or changed in the hotel's systems, with the steps that changed them. */
export function missionRecords(w) {
  const d = w.data ?? {};
  const out = [];
  const add = (steps, label, value) => value && out.push({ steps, label, value });
  if (d.ticket) add(["request", "triage", "ticket_email"], "Service ticket", [d.ticket.number, d.ticket.service, d.ticket.department, d.ticket.priority, d.ticket.dueClock && `due ${d.ticket.dueClock}`].filter(Boolean).join(" · "));
  if (d.assignment) add(["assign_call"], "Assigned to", `${d.assignment.name}${d.assignment.role ? ` (${d.assignment.role})` : ""} · ${d.assignment.accepted ? `ready by ${d.assignment.readyBy ?? `${d.assignment.etaMinutes} min`}` : "could not take it"}`);
  if (d.vendorCall) add(["vendor_call"], "Partner booking", d.vendorCall.accepted ? [d.vendorCall.vehicle, d.vendorCall.price && qar(d.vendorCall.price), d.vendorCall.reference && `ref ${d.vendorCall.reference}`, d.vendorCall.chauffeur && `chauffeur ${d.vendorCall.chauffeur}`].filter(Boolean).join(" · ") : "Declined by the partner");
  if (d.po) add(["po_draft", "approval", "po_email"], "Purchase order", [d.po.number, typeof d.po.vendor === "string" ? d.po.vendor : d.po.vendor?.name, d.po.total && qar(d.po.total), d.po.approval ? `${d.po.approval.rejected ? "rejected" : "approved"} by ${d.po.approval.by}` : "awaiting approval"].filter(Boolean).join(" · "));
  if (d.roomCharge) add(["booking"], "Charged to the guest's room", qar(d.roomCharge));
  if (d.partnerReply) add([`reply_${d.partnerReply.inboundId}`], "Partner's reply", `${d.partnerReply.accepted ? "Accepted" : "Declined"} by email${d.partnerReply.clock ? ` at ${d.partnerReply.clock}` : ""} · ${d.partnerReply.summary}`);
  if (d.invoice) add(["invoice"], "Supplier invoice", [d.invoice.number ?? "no number", d.invoice.amount != null && qar(d.invoice.amount), d.invoice.poNumber && `for ${d.invoice.poNumber}`, d.invoice.statusText, d.invoice.dueLabel && `due ${d.invoice.dueLabel}`].filter(Boolean).join(" · "));
  if (d.workOrder) add(["work_order", "work_order_email"], "Work order", [d.workOrder.number, d.workOrder.priority, d.workOrder.trade, d.workOrder.asset, d.workOrder.window ?? (d.workOrder.dueClock && `due ${d.workOrder.dueClock}`)].filter(Boolean).join(" · "));
  if (d.dispatch) add(["dispatch_call"], "Engineer", d.dispatch.accepted ? `${d.dispatch.engineer} · on the way, about ${d.dispatch.etaMinutes} min${d.dispatch.arriveBy ? ` (by ${d.dispatch.arriveBy})` : ""}` : `${d.dispatch.engineer ?? "The engineer"} could not attend`);
  if (d.schedule) add(["engineer_call"], "Repair slot", d.schedule.accepted ? `${d.schedule.engineer} · ${d.schedule.window}` : "Not agreed yet");
  if (d.change) add(["bms_change"], "Building system", `${d.change.change ?? ""}${d.change.clock ? ` · ${d.change.clock}` : ""}`);
  if (d.incident) add(["diagnostics", "remediation", "incident_email"], "Incident", [d.incident.number, d.incident.severity, d.incident.category].filter(Boolean).join(" · "));
  if (d.escalation) add(["escalation_call"], "Engineer", d.escalation.accepted ? `${d.escalation.engineer} · within ${d.escalation.etaMinutes} min` : `${d.escalation.engineer ?? "The engineer"} could not take it`);
  if (d.plan) add(["charge", "guest_call", "email"], "Check-out plan", [d.plan.basis ?? (d.plan.leave && `leaves at ${d.plan.leave}`), d.plan.fee ? `${qar(d.plan.fee)} added to the bill` : "no charge", d.plan.airportCar && `airport car ${d.plan.airportCar}`].filter(Boolean).join(" · "));
  if (d.outcome?.status) add(["guest_call", "decision"], "Guest's answer", d.outcome.status === "not_coming" ? "Not coming" : `Arriving late${d.outcome.newEta ? ` at ${d.outcome.newEta}` : ""}`);
  if (d.noShow) add(["no_show_charge", "release"], "No-show", d.noShow.waived ? "Fee waived" : `${qar(d.noShow.fee)} charged under the policy · ${plural(d.noShow.nights ?? 1, "night")} released`);
  if (d.pickup) add(["pickup"], "Airport pickup", `${d.pickup.from ?? "?"} → ${d.pickup.to ?? "?"}${d.pickup.vendorReference ? ` · ref ${d.pickup.vendorReference}` : ""}`);
  if (d.meetup) add(["pickup"], "Meeting point", `${d.meetup.point} at ${d.meetup.meetAt} · ${d.meetup.chauffeur}`);
  if (w.type === "late_arrival" && d.booking) add(["policy", "decision"], "Reservation", [d.booking.confirmation, d.booking.roomType, plural(d.booking.nights, "night"), d.booking.guarantee].filter(Boolean).join(" · "));
  if (d.offer) add(["pricing", "offer_call"], "Room offer", `${plural(d.offer.nights, "night")} at ${qar(d.offer.rate)} · ${qar(d.offer.total)} · ${d.offer.ratePlan}`);
  if (w.type === "waitlist_offer" && d.booking?.confirmation) add(["booking", "confirmation_email"], "New booking", `${d.booking.confirmation} · ${qar(d.booking.total)}`);
  if (d.shift) add(["request", "shortlist"], "Shift", `${d.shift.role} · ${d.shift.dateLabel} ${d.shift.start}-${d.shift.end}`);
  if (d.filledBy) add(["offer_calls", "roster", "confirmation_email"], "Covered by", d.filledBy.name);
  // Frontier: the doctor's decision, the group's rooms, flight and coach, the occasion's package and partners.
  if (d.doctor) add(["doctor_call"], "Doctor", `${d.doctor.hospitalAdvised ? `advised ${d.doctor.hospital}` : `room visit by ${d.doctor.arriveBy}`}${d.doctor.joinedClock ? ` · joined the call at ${d.doctor.joinedClock}` : ""}`);
  if (d.dutyResponse) add(["duty_call"], "Duty manager", d.dutyResponse.onTheWay ? `on the way${d.dutyResponse.etaMinutes ? `, with the guest in ${d.dutyResponse.etaMinutes} min` : ""}` : "not on the way");
  if (d.support) add(["room_support"], "Room support", `${d.support.ticket} · security escort at ${d.support.escortAt} · blankets and water`);
  if (d.checkout) add(["checkout_care"], "Check-out", `${d.checkout.time} tomorrow · ${d.checkout.basis}`);
  if (d.fee?.posted) add(["fee"], "Visit fee", `${qar(d.fee.amount)} with the guest's consent`);
  if (d.followUp) add(["follow_up"], "Wellbeing call", `tomorrow at ${d.followUp.clock}`);
  if (w.type === "frontier_group" && d.hold?.lines?.length) add(["rooms", "rate_approval"], "Group hold", `${d.hold.ref} · ${d.hold.lines.map((l) => `${l.rooms} × ${l.roomType} at ${qar(l.rate)}`).join(" · ")} · ${d.hold.status}`);
  if (d.groupPlan) add(["partners_call"], "Flight & coach", `${d.groupPlan.flight} at ${d.groupPlan.departs} · ${d.groupPlan.seatsConfirmed} seats · ${d.groupPlan.vehicles} at ${d.groupPlan.pickupTime}`);
  if (d.order) add(["po"], "Coach order", `${d.order.number} · ${qar(d.order.total)} · ${d.order.status === "approved" ? `approved${d.order.approvedBy ? ` by ${d.order.approvedBy}` : ""}` : d.order.status.replace("_", " ")}`);
  if (d.services) add(["services"], "Dinner & breakfast", `${d.services.ticket} · dinner ${d.services.dinner} · boxes by ${d.services.boxesBy}`);
  if (d.groupBooking) add(["booking"], "Group block", `${d.groupBooking.ref} · ${plural(d.groupBooking.roomNights, "room-night")} · ${qar(d.groupBooking.total)}`);
  if (w.type === "frontier_occasion" && d.quote) add(["report"], "Package", `${d.quote.id} · ${qar(d.quote.total)} · ${d.quote.components.length} parts`);
  if (d.boatPlan) add(["partners_call"], "Boat", `${d.boatPlan.boat} · ${d.boatPlan.berth} · boarding ${d.boatPlan.boardingTime} · florist ${d.boatPlan.floristAccess}`);
  if (d.orders?.length) add(["approval", "photographer"], "Partner orders", d.orders.map((o) => `${o.vendor} ${qar(o.total)} (${o.status.replace("_", " ")})`).join(" · "));
  if (d.inHouse) add(["in_house"], "In-house", `${d.inHouse.ticket}${d.inHouse.lateCheckout ? ` · room kept until ${d.inHouse.lateCheckout}` : ""}`);
  if (d.charge) add(["charge"], "Room bill", qar(d.charge.amount));
  for (const a of d.approvals ?? []) add([a.step], "Approval", `${a.label}: ${a.approved ? `approved by ${a.by}` : a.timedOut ? "no decision in time" : a.cancelled ? "cancelled" : `rejected by ${a.by}`}${a.via === "teams" ? " in Teams" : ""} at ${a.clock}`);
  return out;
}

function Chip({ state }) {
  const [label, tone] = state;
  return <span className={`chip chip-${tone}`}>{label}</span>;
}

function Facts({ rows }) {
  return (
    <dl className="od-facts">
      {rows
        .filter(([, value]) => value != null && value !== false && value !== "")
        .map(([label, value]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
    </dl>
  );
}

function Section({ icon: Icon, title, sub, children }) {
  return (
    <section className="od-section">
      <h3>
        <Icon size={14} aria-hidden="true" /> {title}
        {sub && <small>{sub}</small>}
      </h3>
      {children}
    </section>
  );
}

function AgentName({ team, agentKey, fallback = "The hotel" }) {
  const agent = agentOf(team, agentKey);
  return (
    <span className="od-who">
      {agent && <Avatar look={agentLook(agent)} />}
      <span>
        <b>{agent ? agentDisplay(agent).name : fallback}</b>
        {agent && <small>{agentDisplay(agent).title}</small>}
      </span>
    </span>
  );
}

/** Where each of the mission's emails and messages belongs in its timeline: the step that sent it, or the step under way then. */
function placeComms(w, emails, messages, received = []) {
  const byStep = new Map();
  const push = (key, item) => (byStep.get(key) ?? byStep.set(key, []).get(key)).push(item);
  const started = w.steps.filter((s) => s.at).sort((a, b) => a.at.localeCompare(b.at));
  const stepAt = (iso) => started.filter((s) => s.at <= iso && (/email|whatsapp|sms|notify/.test(s.key) || s.emailId)).at(-1) ?? started.filter((s) => s.at <= iso).at(-1) ?? started[0];
  for (const e of emails) {
    const own = w.steps.find((s) => s.emailId === e.id);
    push((own ?? stepAt(e.createdAt))?.key ?? "_", { kind: "email", item: e });
  }
  for (const m of messages) push(stepAt(m.createdAt)?.key ?? "_", { kind: "message", item: m });
  for (const m of received) push((w.steps.find((s) => s.inboundId === m.id) ?? started.filter((s) => s.at <= m.receivedAt).at(-1) ?? started.at(-1))?.key ?? "_", { kind: "inbound", item: m });
  return byStep;
}

function MissionTrail({ w, ctx, current, onPush }) {
  const actors = useMemo(() => actorsFor(ctx.team), [ctx.team]);
  const emails = ctx.emails.filter((e) => e.workflowId === w.id);
  const messages = [...ctx.whatsapp.map((m) => ({ ...m, channel: "whatsapp" })), ...ctx.sms.map((m) => ({ ...m, channel: "sms" }))].filter((m) => m.workflowId === w.id && m.direction === "out");
  const received = (ctx.inbox ?? []).filter((m) => m.workflowId === w.id || m.startedMissionId === w.id);
  const comms = placeComms(w, emails, messages, received);
  const talks = new Map(ctx.conversations.map((c) => [c.id, c]));
  const done = w.steps.filter((s) => s.status === "done").length;
  const lead = agentOf(ctx.team, w.lead);
  const [label, tone] = STATUS[w.status] ?? [humanize(w.status), "muted"];
  const { business } = crmOps(w);
  const crmByStep = new Map();
  for (const op of business) {
    const key = w.steps.some((s) => s.key === op.step) ? op.step : op.kind === "resolve" ? w.steps.at(-1)?.key : w.steps[0]?.key;
    (crmByStep.get(key) ?? crmByStep.set(key, []).get(key)).push(op);
  }
  return (
    <Section icon={History} title="Mission audit trail" sub={`${done} of ${plural(w.steps.length, "step")} done · ${plural(w.calls.filter((c) => c.status !== "cancelled").length, "call")} · ${plural(emails.length + messages.length + received.length, "message")}`}>
      <div className="od-mission">
        <span className="od-mission-title">
          <b>{w.title}</b>
          <small>
            {w.label} · {w.id} · led by {lead?.name ?? w.lead} · started {w.clock ?? hotelTime(w.createdAt, ctx.clock)}
            {w.assigned ? ` · job assigned by ${w.assigned.by}${w.assigned.priority !== "normal" ? ` · ${w.assigned.priority} priority` : ""}${w.assigned.due ? ` · due by ${w.assigned.due}` : ""}` : w.startedBy ? ` · started by ${w.startedBy.name}` : ""}
            {w.data?.autopilot ? " · autopilot (practice calls and messages)" : ""}
          </small>
          <CaseTag w={w} dynamics={ctx.dynamics} onOpen={() => onPush({ kind: "crm", workflowId: w.id })} />
        </span>
        <span className={`chip chip-${tone}`}>{label}</span>
      </div>
      <ol className="od-trail">
        {w.steps.map((step) => {
          const actor = actors[step.actor] ?? actors.booking;
          const [StateIcon, stateLabel, stateTone] = STEP_STATE[step.status] ?? STEP_STATE.pending;
          const calls = w.calls.filter((c) => c.step === step.key && c.status !== "cancelled");
          const own = current?.kind === "step" && current.stepKey === step.key;
          return (
            <li key={step.key} className={`od-trail-step is-${step.status}${own ? " is-current" : ""}`}>
              <button type="button" className="od-trail-main" onClick={() => onPush({ kind: "step", workflowId: w.id, stepKey: step.key })} title="Open this step">
                <span className={`od-state is-${stateTone}`} title={stateLabel}>
                  <StateIcon size={12} className={step.status === "running" ? "spin" : undefined} aria-hidden="true" />
                </span>
                <time>{step.at && step.status !== "pending" ? (step.clock ?? hotelTime(step.at, ctx.clock)) : ""}</time>
                <span className="od-trail-text">
                  <span>
                    <b>{actor?.name ?? step.actor}</b> {afterName(step.title, actor?.name)}
                  </span>
                  {step.detail && <small>{plainDetail(step.detail)}</small>}
                </span>
              </button>
              {(calls.length > 0 || comms.get(step.key)?.length > 0 || crmByStep.get(step.key)?.length > 0) && (
                <ul className="od-trail-subs">
                  {(crmByStep.get(step.key) ?? []).map((op) => {
                    const OpIcon = crmIcon(op);
                    return (
                      <li key={op.key} className={`od-crm is-${op.state}`}>
                        <button type="button" className={current?.kind === "crm" && current.key === op.key ? "is-current" : undefined} onClick={() => onPush({ kind: "crm", workflowId: w.id, key: op.key })}>
                          <D365Mark size={12} /> <OpIcon size={12} aria-hidden="true" /> {op.title}
                          {op.state !== "done" ? ` · ${(CRM_STATE[op.state] ?? [op.state])[0]}` : ""}
                        </button>
                      </li>
                    );
                  })}
                  {calls.map((c) => {
                    const talk = talks.get(c.conversationId);
                    const [outcome] = OUTCOME[c.outcome] ?? [c.status === "live" || c.status === "claimed" ? "On the call now" : humanize(c.status)];
                    const mine = current?.kind === "call" && (current.callId === c.id || (c.conversationId && current.conversationId === c.conversationId));
                    return (
                      <li key={c.id}>
                        <button type="button" className={mine ? "is-current" : undefined} disabled={!c.conversationId} onClick={() => onPush({ kind: "call", conversationId: c.conversationId, workflowId: w.id, callId: c.id })}>
                          <PhoneCall size={12} aria-hidden="true" /> Call with {personLabel(ctx.team, c.contact, c.contactName)} · {outcome}
                          {talk?.durationSec ? ` · ${duration(talk.durationSec)}` : ""}
                        </button>
                      </li>
                    );
                  })}
                  {(comms.get(step.key) ?? []).map(({ kind, item }) =>
                    kind === "inbound" ? (
                      <li key={item.id}>
                        <button type="button" className={current?.kind === "inbound" && current.id === item.id ? "is-current" : undefined} onClick={() => onPush({ kind: "inbound", id: item.id })}>
                          <Inbox size={12} aria-hidden="true" /> Email from {senderLabel(item)}: {item.subject} · {(INBOUND_STATUS[item.status] ?? [humanize(item.status)])[0]}
                        </button>
                      </li>
                    ) : kind === "email" ? (
                      <li key={item.id}>
                        <button type="button" className={current?.kind === "email" && current.id === item.id ? "is-current" : undefined} onClick={() => onPush({ kind: "email", id: item.id })}>
                          <Mail size={12} aria-hidden="true" /> Email to {item.to?.name}: {item.subject} · {(EMAIL_STATE[item.status] ?? [humanize(item.status)])[0]}
                        </button>
                      </li>
                    ) : (
                      <li key={item.id}>
                        <button type="button" className={current?.kind === "message" && current.id === item.id ? "is-current" : undefined} onClick={() => onPush({ kind: "message", channel: item.channel, id: item.id })}>
                          <MessageCircle size={12} aria-hidden="true" /> {CHANNEL[item.channel]} to {item.name ?? "the guest"} · {WA_STATUS[item.status]?.label ?? humanize(item.status)}
                        </button>
                      </li>
                    ),
                  )}
                </ul>
              )}
            </li>
          );
        })}
      </ol>
    </Section>
  );
}

function EmailBody({ detail, ctx }) {
  const email = ctx.emails.find((e) => e.id === detail.id);
  const [showDoc, setShowDoc] = useState(false);
  if (!email) return <p className="od-empty">This email is no longer in the outbox.</p>;
  const w = email.workflowId ? ctx.workflows.find((x) => x.id === email.workflowId) : null;
  const state = EMAIL_STATE[email.status] ?? [humanize(email.status), "muted"];
  return (
    <>
      <Facts
        rows={[
          ["From", <AgentName key="from" team={ctx.team} agentKey={email.agentKey} fallback={email.from?.name} />],
          ["To", <span key="to">{email.to?.name}{email.to?.role ? <small className="od-role"> · {email.to.role}</small> : null}</span>],
          ["Subject", email.subject],
          ["Type", EMAIL_KIND[email.kind] ?? null],
          ["Time", `${email.clock ?? hotelTime(email.createdAt, ctx.clock)}${email.sentAt ? ` · sent ${hotelTime(email.sentAt, ctx.clock)}` : ""}`],
          [
            "Status",
            <span key="status" className="od-status">
              <Chip state={state} /> {email.reason && <small>{plainDetail(email.reason)}</small>}
            </span>,
          ],
        ]}
      />
      <Section icon={Mail} title="The email" sub={email.deliveredTo ? `delivered to ${email.deliveredTo}` : email.status === "simulated" ? "recorded, not sent" : null}>
        <div className="od-email">
          <EmailFrame id={email.id} status={email.status} title={email.subject} />
        </div>
      </Section>
      {w && DOC_LABEL[w.type] && (
        <Section icon={FileText} title="Document" sub={`${DOC_LABEL[w.type]} · ${w.id}`}>
          <button type="button" className="btn-secondary od-doc-toggle" aria-expanded={showDoc} onClick={() => setShowDoc(!showDoc)}>
            <FileText size={14} aria-hidden="true" /> {showDoc ? "Hide" : "Show"} the {DOC_LABEL[w.type].toLowerCase()}
          </button>
          {showDoc && (
            <div className="od-doc">
              <MissionDocument workflow={w} config={ctx.config} emails={ctx.emails} />
            </div>
          )}
        </Section>
      )}
    </>
  );
}

function MessageBody({ detail, ctx }) {
  const list = detail.channel === "sms" ? ctx.sms : ctx.whatsapp;
  const m = list.find((x) => x.id === detail.id);
  if (!m) return <p className="od-empty">This message is no longer in the list.</p>;
  const status = WA_STATUS[m.status];
  return (
    <>
      <Facts
        rows={[
          ["From", <AgentName key="from" team={ctx.team} agentKey={m.agentKey} fallback={m.author === "operator" ? "Front desk" : "The hotel"} />],
          ["To", `${m.name ?? "Guest"}${m.phone ? ` · ${formatPhone(m.phone)}` : ""}`],
          ["Channel", CHANNEL[detail.channel]],
          ["Time", m.clock ?? hotelTime(m.createdAt, ctx.clock)],
          [
            "Status",
            <span key="status" className="od-status">
              <span className={`chip chip-${status?.tone === "bad" ? "bad" : status?.tone === "warn" ? "warn" : m.status === "simulated" ? "muted" : "ok"}`}>{status?.label ?? humanize(m.status)}</span> {m.reason && <small>{plainDetail(m.reason)}</small>}
            </span>,
          ],
        ]}
      />
      <Section icon={MessageSquareText} title="Full text">
        <p className="od-message" dir="auto" data-raw>
          {detail.channel === "whatsapp" ? <Formatted text={m.text} /> : m.text}
        </p>
      </Section>
    </>
  );
}

function CallBody({ detail, ctx, onWatchCall }) {
  const c = detail.conversationId ? ctx.conversations.find((x) => x.id === detail.conversationId) : null;
  const w = detail.workflowId ? ctx.workflows.find((x) => x.id === detail.workflowId) : null;
  const call = w?.calls.find((x) => x.id === detail.callId) ?? (c && w ? w.calls.find((x) => x.conversationId === c.id) : null);
  if (!c) {
    return (
      <>
        <Facts rows={[["Call", call?.title], ["Status", call ? humanize(call.status) : null]]} />
        <p className="od-empty">{call && ["queued", "held"].includes(call.status) ? "This call has not been placed yet." : "The record of this call is not available."}</p>
      </>
    );
  }
  const notes = c.aiNotes;
  const practice = c.transport === "simulated" || c.standIn || c.aiGuest;
  const live = c.status === "live";
  const [outcome, tone] = live ? ["On the call now", "live"] : (OUTCOME[c.outcome] ?? [humanize(c.outcome ?? "completed"), "muted"]);
  const counterpart = c.channel === "agent" ? `${String(c.counterpart ?? "").replace(/ \(AI stand-in\)$/, "")}${c.counterpartRole ? ` · ${c.counterpartRole}` : ""}` : (c.guestName ?? (c.caller ? formatPhone(c.caller) : "Visitor"));
  const base = Date.parse(c.connectedAt ?? c.startedAt);
  const offset = (iso) => duration(Math.max(0, Math.round((Date.parse(iso) - base) / 1000)));
  const who = (line) => (line.role === "agent" ? `${c.agentName ?? "Agent"} · AI` : (line.speaker ?? counterpart.split(" · ")[0]));
  return (
    <>
      <Facts
        rows={[
          ["Agent", <AgentName key="agent" team={ctx.team} agentKey={c.agentKey} fallback={c.agentName} />],
          [c.channel === "agent" ? "Called" : "With", counterpart],
          ["Purpose", c.purposeLabel],
          ["Time", `${hotelTime(c.startedAt, ctx.clock)}${c.durationSec ? ` · lasted ${duration(c.durationSec)}` : ""}`],
          ["Outcome", <Chip key="outcome" state={[outcome, tone]} />],
          ["How", practice ? (c.transport === "simulated" ? "Practice call: an AI played the other side, in text" : "Rehearsal: an AI voice played the other side") : c.channel === "concierge" ? "Face to face at the lobby screen" : c.channel === "whatsapp" || c.channel === "sms" ? "Chat" : c.channel === "email" ? "Email, answered in the guest's thread" : "Phone call"],
        ]}
      />
      {live && onWatchCall && (
        <button type="button" className="btn-primary od-watch" onClick={() => onWatchCall(c.id)}>
          <Eye size={15} aria-hidden="true" /> Watch it live in the Live studio
        </button>
      )}
      <Section icon={Sparkles} title="AI summary" sub={notes ? null : live ? "written when the call ends" : "being written…"}>
        {notes ? (
          // The AI's notes are a record: they stay in the words they were written in.
          <div className="od-notes" data-raw>
            <p className="od-headline">{notes.headline}</p>
            <p>{notes.summary}</p>
            {notes.keyPoints?.length > 0 && (
              <>
                <h4>Key points</h4>
                <ul>
                  {notes.keyPoints.map((x) => (
                    <li key={x}>{x}</li>
                  ))}
                </ul>
              </>
            )}
            {notes.commitments?.length > 0 && (
              <>
                <h4>What was arranged</h4>
                <ul className="list-check">
                  {notes.commitments.map((x) => (
                    <li key={x}>{x}</li>
                  ))}
                </ul>
              </>
            )}
            {notes.nextActions?.length > 0 && (
              <>
                <h4>Next actions for the team</h4>
                <ul className="list-next">
                  {notes.nextActions.map((x) => (
                    <li key={x}>{x}</li>
                  ))}
                </ul>
              </>
            )}
          </div>
        ) : (
          <p className="od-empty">{c.summary || (live ? "The call is still going." : "No summary for this call.")}</p>
        )}
      </Section>
      <Section icon={Zap} title="Actions during the call" sub={plural(c.actions?.length ?? 0, "action")}>
        {c.actions?.length ? (
          <ol className="od-actions">
            {c.actions.map((a) => {
              const Icon = TOOL_META[a.name]?.icon ?? Zap;
              return (
                <li key={a.id} className={`is-${a.status}`}>
                  <span className="od-action-icon">
                    <Icon size={13} aria-hidden="true" />
                  </span>
                  <span className="od-action-text">
                    <b>{actionTitle(a)}</b>
                    {actionDetail(a) && <small>{actionDetail(a)}</small>}
                  </span>
                  <time>{offset(a.at)}</time>
                </li>
              );
            })}
          </ol>
        ) : (
          <p className="od-empty">No lookups, bookings or records on this call.</p>
        )}
      </Section>
      <Section icon={MessageSquareText} title="Transcript" sub={plural(c.transcript?.length ?? 0, "turn")}>
        <ol className="bubbles od-bubbles">
          {(c.transcript ?? []).map((line) => (
            <li key={line.id} className={`bubble bubble-${line.role === "agent" ? "agent" : "guest"}`}>
              <div className="bubble-meta">
                <span>{who(line)}</span>
                <time>{offset(line.at)}</time>
              </div>
              <p dir="auto" data-raw>
                {line.text}
              </p>
            </li>
          ))}
          {!c.transcript?.length && <li className="od-empty">No words yet.</li>}
        </ol>
      </Section>
    </>
  );
}

function StepBody({ detail, ctx, onPush }) {
  const w = ctx.workflows.find((x) => x.id === detail.workflowId);
  const step = w?.steps.find((s) => s.key === detail.stepKey);
  if (!step) return <p className="od-empty">This step is no longer in the mission ledger.</p>;
  const actors = actorsFor(ctx.team);
  const actor = actors[step.actor] ?? actors.booking;
  const [, stateLabel, stateTone] = STEP_STATE[step.status] ?? STEP_STATE.pending;
  const records = missionRecords(w);
  const mine = records.filter((r) => r.steps.includes(step.key));
  const money = step.status === "done" ? moneyOf(w, step) : null;
  const calls = w.calls.filter((c) => c.step === step.key && c.status !== "cancelled");
  const email = step.emailId ? ctx.emails.find((e) => e.id === step.emailId) : null;
  const received = step.inboundId ? (ctx.inbox ?? []).find((m) => m.id === step.inboundId) : null;
  const kase = caseOf(w, ctx.dynamics);
  const callKeys = new Set(calls.map((c) => `call:${c.id}`));
  const crmHere = (w.crm?.ops ?? []).filter((op) => (op.secondary ? callKeys.has(op.key) || op.key === `email:${step.emailId}` : op.step === step.key));
  return (
    <>
      <Facts
        rows={[
          ["Done by", actor.agent ? <AgentName key="by" team={ctx.team} agentKey={actor.agent.key} /> : `${actor.name}${actor.role ? ` · ${actor.role.replace(/ · person$/, "")}` : ""}`],
          ["When", step.at && step.status !== "pending" ? (step.clock ?? hotelTime(step.at, ctx.clock)) : "Not yet"],
          ["Status", <Chip key="status" state={[stateLabel, stateTone]} />],
          ["Money", money ? `${money.kind === "stopped" ? "−" : ""}${qar(money.amount)} ${{ protected: "revenue protected", revenue: "revenue earned", spend: "spend committed", stopped: "spend stopped" }[money.kind]}` : null],
        ]}
      />
      <Section icon={ListChecks} title="What was done">
        <p className="od-what">
          <b>{step.title}</b>
          {step.detail && <span>{plainDetail(step.detail)}</span>}
        </p>
      </Section>
      <StepEvidence step={step} />
      <RunEvidence step={step} workflow={w} />
      {(crmHere.length > 0 || kase?.number) && (
        <Section icon={FolderOpen} title="Recorded in Dynamics 365" sub={kase?.number ? `case ${kase.number}${kase.departmentName ? ` · ${kase.departmentName}` : ""}` : "the hotel's CRM"}>
          <div className="crmo-list">
            {crmHere.map((op) => (
              <CrmOpRow key={op.key} op={op} onOpen={() => onPush({ kind: "crm", workflowId: w.id, key: op.key })} />
            ))}
          </div>
          {kase?.number && (
            <p className="od-crm-foot">
              <OpenInD365 url={kase.url} label={`Open case ${kase.number} in Dynamics 365`} />
              <button type="button" className="crmo-more" onClick={() => onPush({ kind: "crm", workflowId: w.id })}>
                The case record
              </button>
            </p>
          )}
        </Section>
      )}
      {(mine.length > 0 || records.length > 0) && (
        <Section icon={FileText} title="Records in the hotel's systems" sub={mine.length ? "changed by this step first" : "the mission's records"}>
          <dl className="od-records">
            {[...mine, ...records.filter((r) => !mine.includes(r))].map((r) => (
              <div key={`${r.label}-${r.value}`} className={mine.includes(r) ? "is-mine" : undefined}>
                <dt>{r.label}</dt>
                <dd>{r.value}</dd>
              </div>
            ))}
          </dl>
        </Section>
      )}
      {(calls.length > 0 || email || received) && (
        <Section icon={Activity} title="In this step">
          <ul className="od-links-list">
            {received && (
              <li>
                <button type="button" onClick={() => onPush({ kind: "inbound", id: received.id })}>
                  <Inbox size={13} aria-hidden="true" /> Email from {senderLabel(received)}: {received.subject}
                </button>
              </li>
            )}
            {calls.map((c) => (
              <li key={c.id}>
                <button type="button" disabled={!c.conversationId} onClick={() => onPush({ kind: "call", conversationId: c.conversationId, workflowId: w.id, callId: c.id })}>
                  <PhoneCall size={13} aria-hidden="true" /> {c.title ?? `Call with ${c.contactName}`} · {(OUTCOME[c.outcome] ?? [humanize(c.status)])[0]}
                </button>
              </li>
            ))}
            {email && (
              <li>
                <button type="button" onClick={() => onPush({ kind: "email", id: email.id })}>
                  <Mail size={13} aria-hidden="true" /> Email to {email.to?.name}: {email.subject}
                </button>
              </li>
            )}
          </ul>
        </Section>
      )}
    </>
  );
}

/** What a business-data step found or weighed: the Dynamics 365 records, the vendors ranked, the routes of a decision. */
function StepEvidence({ step }) {
  return (
    <>
      {step.matches && (
        <Section icon={TableProperties} title="Found in Dynamics 365" sub={step.system ?? null}>
          {step.query && <p className="od-evidence-note">{step.query}</p>}
          <ul className="od-links-list">
            {step.matches.map((m) => (
              <li key={m.id}>
                {m.link ? (
                  <a href={m.link} target="_blank" rel="noreferrer">
                    <D365Mark size={12} /> {m.name} <ArrowUpRight size={12} aria-hidden="true" />
                  </a>
                ) : (
                  <span>{m.name}</span>
                )}
              </li>
            ))}
          </ul>
        </Section>
      )}
      {step.ranking && (
        <Section icon={Radar} title="How the vendor was chosen" sub="rating, punctuality, response and cost, from Dynamics 365">
          <RankingCards ranked={step.ranking} />
          {step.d365Url && (
            <p className="od-crm-foot">
              <OpenInD365 url={step.d365Url} label={step.detail?.includes("work order") ? "Open the work order in Dynamics 365" : "Open the vendor in Dynamics 365"} />
            </p>
          )}
        </Section>
      )}
      {step.routes && (
        <Section icon={BrainCircuit} title="The decision" sub="weighed by the AI agent on what the work knew">
          <div className="dp-route-chips">
            {step.routes.map((r) => (
              <span key={r.label} className={`dp-tag${r.chosen ? " is-first" : ""}`}>
                {r.label}
              </span>
            ))}
          </div>
        </Section>
      )}
      {step.reached != null && (
        <Section icon={Repeat} title="For each record">
          <p className="od-evidence-note">
            {step.reached} done · {step.previews ?? 0} as a preview · {step.failed ?? 0} not reached
          </p>
        </Section>
      )}
    </>
  );
}

function SignalBody({ detail, ctx, onPush }) {
  const s = detail.signal ?? null;
  const d = detail.decision ?? null;
  const agentKey = s?.lead ?? s?.agent ?? d?.agent;
  const received = d?.inboundId ? (ctx.inbox ?? []).find((m) => m.id === d.inboundId) : null;
  return (
    <>
      <Facts
        rows={[
          ["Signal", s?.title ?? d?.title],
          ["Seen at", s?.time ?? d?.clock ?? null],
          ["Agent", <AgentName key="agent" team={ctx.team} agentKey={agentKey} fallback={s?.agentName ?? "Agent"} />],
          ["Confidence", s?.confidence != null ? pct(s.confidence) : d?.confidence != null ? pct(d.confidence) : null],
          ["Estimated value", (s?.estimateQar ?? d?.estimateQar) ? qar(s?.estimateQar ?? d?.estimateQar) : null],
          ["Value so far", s?.valueQar ? qar(s.valueQar) : null],
          ["Status", s ? <Chip key="status" state={SIGNAL_STATE[s.status] ?? [humanize(s.status), "muted"]} /> : d ? humanize(d.status) : null],
        ]}
      />
      <Section icon={Radar} title="The facts">
        <p className="od-what">
          <span>
            <Quoted text={s?.detail ?? d?.detail ?? "No more detail on this signal."} />
          </span>
        </p>
      </Section>
      <Section icon={Workflow} title="The decision">
        <p className="od-what">
          <span>{d ? (DECISION_MODE[d.mode] ?? humanize(d.mode)) : "The autopilot handed it to the agent, who started a mission on it."}</span>
          {(s?.outcome || d?.reason || s?.reason) && <span>{s?.outcome ?? d?.reason ?? s?.reason}</span>}
        </p>
        {received && (
          <ul className="od-links-list">
            <li>
              <button type="button" onClick={() => onPush({ kind: "inbound", id: received.id })}>
                <Inbox size={13} aria-hidden="true" /> The email from {senderLabel(received)}
              </button>
            </li>
          </ul>
        )}
      </Section>
    </>
  );
}

function InboundBody({ detail, ctx, onPush }) {
  const summary = (ctx.inbox ?? []).find((m) => m.id === detail.id);
  if (!summary) return <p className="od-empty">This email is no longer in the inbox.</p>;
  return <InboundDetail id={detail.id} summary={summary} team={ctx.team} onOpenEmail={(id) => onPush({ kind: "email", id })} onNavigate={ctx.onNavigate} />;
}

/** The mission's case in Dynamics 365 Customer Service and every operation the agents recorded on it. */
function CrmBody({ detail, ctx, onPush }) {
  const w = ctx.workflows.find((x) => x.id === detail.workflowId);
  if (!w) return <p className="od-empty">This mission is no longer in the ledger.</p>;
  const { business, logged } = crmOps(w);
  const current = detail.key ? (w.crm?.ops ?? []).find((op) => op.key === detail.key) : null;
  const done = (list) => list.filter((op) => op.state === "done").length;
  const open = (op) => () => onPush({ kind: "crm", workflowId: w.id, key: op.key });
  return (
    <>
      {current && (
        <Section icon={crmIcon(current)} title="What was recorded" sub={`${crmKind(current)} · Dynamics 365 Customer Service`}>
          <CrmOpRow op={current} current />
          {current.text && <p className="od-crm-text">{current.text}</p>}
          <Facts
            rows={[
              ["For", current.person ? `${current.person.name ?? current.person}${current.person.role ? ` (${current.person.role})` : ""}` : null],
              ["Due", current.dueClock ?? (current.due ? hotelTime(current.due, ctx.clock) : null)],
              ["Recorded at", current.clock ?? (current.at ? hotelTime(current.at, ctx.clock) : null)],
              ["Practice run", current.practice ? "Yes: the call or email was simulated; the record is real" : null],
              ["Why not recorded", current.state === "failed" ? current.error : null],
            ]}
          />
        </Section>
      )}
      <CaseCard w={w} dynamics={ctx.dynamics} title="Case" />
      {business.length > 0 && (
        <Section icon={FolderOpen} title="Operations on the case" sub={`${done(business)} of ${business.length} recorded`}>
          <div className="crmo-list">
            {business.map((op) => (
              <CrmOpRow key={op.key} op={op} current={op.key === detail.key} onOpen={op.key === detail.key ? null : open(op)} />
            ))}
          </div>
          {logged.length > 0 && (
            <>
              <p className="crmo-group">Calls, emails and messages logged on the case · {done(logged)} of {logged.length}</p>
              <div className="crmo-list">
                {logged.map((op) => (
                  <CrmOpRow key={op.key} op={op} current={op.key === detail.key} onOpen={op.key === detail.key ? null : open(op)} />
                ))}
              </div>
            </>
          )}
        </Section>
      )}
    </>
  );
}

function headOf(detail, ctx) {
  if (detail.kind === "email") {
    const e = ctx.emails.find((x) => x.id === detail.id);
    return { icon: Mail, kicker: e ? `Email · ${EMAIL_KIND[e.kind] ?? "message"}` : "Email", title: e?.subject ?? "Email", workflowId: e?.workflowId, guestId: e?.guestId };
  }
  if (detail.kind === "message") {
    const m = (detail.channel === "sms" ? ctx.sms : ctx.whatsapp).find((x) => x.id === detail.id);
    return { icon: MessageCircle, kicker: CHANNEL[detail.channel], title: m ? `${CHANNEL[detail.channel]} to ${m.name ?? "the guest"}` : CHANNEL[detail.channel], workflowId: m?.workflowId, guestId: m?.guestId };
  }
  if (detail.kind === "call") {
    const c = ctx.conversations.find((x) => x.id === detail.conversationId);
    return { icon: PhoneCall, kicker: c?.channel === "agent" ? "Agent call" : "Conversation", title: c?.aiNotes?.headline ?? c?.purposeLabel ?? "Call", workflowId: detail.workflowId ?? c?.workflowId, conversationId: c?.id, guestId: c?.guestId };
  }
  if (detail.kind === "step") {
    const w = ctx.workflows.find((x) => x.id === detail.workflowId);
    const step = w?.steps.find((s) => s.key === detail.stepKey);
    return { icon: ListChecks, kicker: `Mission step · ${w?.label ?? ""}`, title: step?.title ?? "Step", workflowId: w?.id, guestId: w?.guestId, conversationId: w?.sourceConversationId };
  }
  if (detail.kind === "signal") {
    return { icon: Radar, kicker: detail.signal ? "Autopilot signal" : detail.decision?.kind === "email" ? "Email signal" : "Decision", title: detail.signal?.title ?? detail.decision?.title ?? "Signal", workflowId: detail.signal?.missionId ?? detail.workflowId, guestId: detail.signal?.rowId ?? null };
  }
  if (detail.kind === "inbound") {
    const m = (ctx.inbox ?? []).find((x) => x.id === detail.id);
    const guestId = m?.actingAs?.type === "guest" && m.actingAs.key?.startsWith("guest:") ? m.actingAs.key.slice(6) : null;
    return { icon: Inbox, kicker: `Incoming email${m?.triage ? ` · ${INTENT[m.triage.intent] ?? "email"}` : ""}`, title: m?.subject ?? "Email", workflowId: m?.startedMissionId ?? m?.workflowId ?? null, guestId };
  }
  if (detail.kind === "crm") {
    const w = ctx.workflows.find((x) => x.id === detail.workflowId);
    const op = detail.key ? w?.crm?.ops?.find((o) => o.key === detail.key) : null;
    const kase = caseOf(w, ctx.dynamics);
    return { icon: op ? crmIcon(op) : FolderOpen, kicker: `Dynamics 365 Customer Service · ${op ? crmKind(op) : "case"}`, title: op?.title ?? (kase?.number ? `Case ${kase.number} · ${w?.title ?? ""}` : (w?.title ?? "Case")), workflowId: w?.id, guestId: w?.guestId, conversationId: w?.sourceConversationId };
  }
  const w = ctx.workflows.find((x) => x.id === detail.workflowId);
  return { icon: Workflow, kicker: `Mission · ${w?.label ?? ""}`, title: w?.title ?? "Mission", workflowId: w?.id, guestId: w?.guestId, conversationId: w?.sourceConversationId };
}

/**
 * `stack` is the drawer's history (the last entry is shown): opening an item from the trail pushes it, Back pops it.
 * Everything shown comes from the app's live lists, so it updates while the agents work.
 */
export default function OperationDrawer({ stack, onPush, onBack, onClose, onOpenMission, onOpenConversation, onOpenGuest, onWatchCall, ...ctx }) {
  const detail = stack.at(-1) ?? null;
  const closeRef = useRef(null);
  const bodyRef = useRef(null);
  useEffect(() => {
    if (!detail) return;
    closeRef.current?.focus({ preventScroll: true });
    bodyRef.current?.scrollTo({ top: 0 });
  }, [detail]);
  useEffect(() => {
    if (!detail) return;
    const onKey = (event) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [detail, onClose]);
  if (!detail) return null;

  const head = headOf(detail, ctx);
  const w = head.workflowId ? ctx.workflows.find((x) => x.id === head.workflowId) : null;
  const guestId = head.guestId && ctx.guests.some((g) => g.id === head.guestId) ? head.guestId : w?.guestId && ctx.guests.some((g) => g.id === w.guestId) ? w.guestId : null;
  const Icon = head.icon;
  const go = (fn, value) => () => {
    onClose();
    fn(value);
  };
  return (
    <div className="od-layer">
      <button type="button" className="od-scrim" aria-label="Close the details" tabIndex={-1} onClick={onClose} />
      <aside className="od" role="dialog" aria-modal="true" aria-label={head.title}>
        <header className="od-head">
          {stack.length > 1 && (
            <button type="button" className="od-icon-btn" onClick={onBack} aria-label="Back" title="Back">
              <ArrowLeft size={16} />
            </button>
          )}
          <span className="od-kind">
            <Icon size={17} aria-hidden="true" />
          </span>
          <span className="od-head-text">
            <small>{head.kicker}</small>
            <h2>{head.title}</h2>
          </span>
          <button ref={closeRef} type="button" className="od-icon-btn" onClick={onClose} aria-label="Close" title="Close (Esc)">
            <X size={17} />
          </button>
        </header>
        <div ref={bodyRef} className="od-body">
          {detail.kind === "email" && <EmailBody detail={detail} ctx={ctx} />}
          {detail.kind === "message" && <MessageBody detail={detail} ctx={ctx} />}
          {detail.kind === "call" && <CallBody detail={detail} ctx={ctx} onWatchCall={onWatchCall} />}
          {detail.kind === "step" && <StepBody detail={detail} ctx={ctx} onPush={onPush} />}
          {detail.kind === "signal" && <SignalBody detail={detail} ctx={ctx} onPush={onPush} />}
          {detail.kind === "inbound" && <InboundBody detail={detail} ctx={ctx} onPush={onPush} />}
          {detail.kind === "crm" && <CrmBody detail={detail} ctx={ctx} onPush={onPush} />}
          {w ? <MissionTrail w={w} ctx={ctx} current={detail} onPush={onPush} /> : detail.kind === "mission" && <p className="od-empty">This mission is no longer in the ledger.</p>}
        </div>
        <footer className="od-foot">
          {w && (
            <button type="button" className="btn-primary" onClick={go(onOpenMission, w.id)}>
              <Workflow size={14} aria-hidden="true" /> Mission ledger <ArrowUpRight size={13} aria-hidden="true" />
            </button>
          )}
          {w && <CaseLink mission={w.id} onNavigate={ctx.onNavigate} className="btn-secondary" />}
          {head.conversationId && (
            <button type="button" className="btn-secondary" onClick={go(onOpenConversation, head.conversationId)}>
              <MessageSquareText size={14} aria-hidden="true" /> Conversation
            </button>
          )}
          {guestId && (
            <button type="button" className="btn-secondary" onClick={go(onOpenGuest, guestId)}>
              <Avatar look={personLook(ctx.guests.find((g) => g.id === guestId)?.fullName ?? "Guest")} /> Guest
            </button>
          )}
        </footer>
      </aside>
    </div>
  );
}
