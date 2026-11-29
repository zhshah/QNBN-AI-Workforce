import { useEffect, useState } from "react";
import { Gauge, Inbox, LoaderCircle, Mail as MailIcon, MessageCircle, MessageSquareText, Send, ShieldCheck, Workflow } from "lucide-react";
import { api } from "../../api.js";
import { emailLogo, useBranding } from "../../branding.jsx";
import { dateTime, plainDetail, timeAgo, timeUntil } from "../../format.js";
import { agentOf } from "../team.js";
import Avatar, { agentLook } from "../Avatar.jsx";
import WhatsAppView from "./WhatsApp.jsx";
import SmsView from "./Sms.jsx";
import { GuestTestEmail, INTENT, InboundDetail, InboxList, MailboxStatus } from "./Inbox.jsx";
import { openThread } from "../agentic/agenticKit.jsx";

export const EMAIL_STATUS = { sent: ["Sent", "ok"], sending: ["Sending…", "live"], queued: ["Queued", "warn"], preview: ["Preview · not sent", "info"], simulated: ["Practice run · not sent", "muted"], failed: ["Failed", "bad"], cancelled: ["Not sent", "muted"] };

export const EMAIL_KIND = {
  approval_request: "Approval request",
  purchase_order: "Purchase order",
  guest_confirmation: "Guest confirmation",
  work_order: "Work order",
  incident_report: "Incident report",
  guest_update: "Guest update",
  shift_confirmation: "Shift confirmation",
  roster_update: "Roster update",
  no_show_notice: "No-show notice",
  inventory_release: "Room released",
  late_arrival_hold: "Late arrival hold",
  front_office_notice: "Front office notice",
  booking_confirmation: "Booking confirmation",
  revenue_recovered: "Revenue recovered",
  checkout_plan: "Check-out plan",
  housekeeping_update: "Housekeeping update",
  pickup_meetup: "Meeting point",
  welcome_prep: "Welcome amenity",
  service_ticket: "Service ticket",
  designed: "Designed scenario",
  invoice_approved: "Invoice approved",
  invoice_query: "Invoice query",
  guest_reply: "Reply to a guest",
  request_received: "Request received",
  service_recovery: "Service recovery",
  frontier_medical_duty: "Duty manager alert",
  frontier_medical_emergency: "Security alert",
  frontier_medical_emergency_guest: "Emergency: help on the way",
  frontier_medical_plan: "Doctor's plan",
  frontier_medical_followup: "Wellbeing follow-up",
  frontier_hospital_car: "Hotel car to hospital",
  frontier_group_itinerary: "Group itinerary",
  frontier_group_block: "Group block",
  frontier_po: "Partner order",
  frontier_occasion_itinerary: "Occasion itinerary",
  frontier_occasion_hold: "Occasion on hold",
  alarm_ack: "Alarm acknowledged",
};

export function EmailList({ emails, team, selectedId, onSelect, empty }) {
  return (
    <ol className="mail-items">
      {emails.length === 0 && <li className="panel-empty">{empty}</li>}
      {emails.map((email) => {
        const agent = agentOf(team, email.agentKey);
        const [label, tone] = EMAIL_STATUS[email.status] ?? [email.status, "muted"];
        return (
          <li key={email.id}>
            <button type="button" className={`mail-item${email.id === selectedId ? " is-selected" : ""}`} onClick={() => onSelect(email.id)}>
              <span className={`mail-avatar tone-${agent?.tone ?? "slate"}`}>
                {agent ? <Avatar look={agentLook(agent)} /> : <MailIcon size={15} aria-hidden="true" />}
              </span>
              <span className="mail-main">
                <span className="mail-from">
                  {agent?.name ?? "Hotel"} <small>to {email.to.name}</small>
                </span>
                <span className="mail-subject">{email.subject}</span>
              </span>
              <span className="mail-side">
                <time>{timeAgo(email.createdAt)}</time>
                <span className={`chip chip-${tone}`}>{label}</span>
              </span>
            </button>
          </li>
        );
      })}
    </ol>
  );
}

/** The rendered email in a fully sandboxed frame (no scripts, no navigation, no same-origin access). */
export function EmailFrame({ id, status, title }) {
  const [email, setEmail] = useState(null);
  const [error, setError] = useState(null);
  const logo = emailLogo(useBranding());
  useEffect(() => {
    if (!id) return;
    let stale = false;
    setError(null);
    api.email(id).then(
      (full) => !stale && setEmail(full),
      (err) => !stale && setError(err.message),
    );
    return () => {
      stale = true;
    };
  }, [id, status]);
  if (email?.id === id) return <iframe className="email-frame" title={title ?? email.subject} sandbox="" srcDoc={email.html.replaceAll("cid:althuraya-logo", `${location.origin}${logo}`)} />;
  if (error) return <div className="banner-error">{error}</div>;
  return (
    <div className="email-frame email-loading">
      <LoaderCircle size={22} className="spin" aria-label="Loading" />
    </div>
  );
}

/** Header plus the rendered email. */
export function EmailPreview({ summary }) {
  if (!summary) {
    return (
      <div className="po-paper po-empty">
        <MailIcon size={28} aria-hidden="true" />
        <p>Select an email to preview it.</p>
      </div>
    );
  }
  const [label, tone] = EMAIL_STATUS[summary.status] ?? [summary.status, "muted"];
  const demoRouted = summary.deliveredTo && summary.deliveredTo !== summary.to.email;
  return (
    <div className="email-view">
      <dl className="email-head">
        <div>
          <dt>From</dt>
          <dd>
            <strong>{summary.from.name}</strong> {summary.from.address && <span className="muted">&lt;{summary.from.address}&gt;</span>}
          </dd>
        </div>
        <div>
          <dt>To</dt>
          <dd>
            <strong>{summary.to.name}</strong>
            {summary.to.role ? ` · ${summary.to.role}` : ""}
            {summary.to.email && <span className="muted"> &lt;{summary.to.email}&gt;</span>}
          </dd>
        </div>
        <div>
          <dt>Delivered to</dt>
          <dd>
            {summary.deliveredTo ?? <em>not delivered</em>} {demoRouted && <span className="chip chip-info">demo inbox</span>}
          </dd>
        </div>
        {summary.cc?.length > 0 && (
          <div>
            <dt>Copy to</dt>
            <dd>{summary.cc.map((c) => `${c.name} <${c.address}>`).join(", ")}</dd>
          </div>
        )}
        <div>
          <dt>Subject</dt>
          <dd>{summary.subject}</dd>
        </div>
        <div>
          <dt>Status</dt>
          <dd>
            <span className={`chip chip-${tone}`}>{label}</span>
            {summary.status === "queued" && summary.sendAfter && <span className="muted"> · sends {timeUntil(summary.sendAfter)} ·</span>}
            {summary.reason && <span className="muted"> {plainDetail(summary.reason)}</span>}
            {summary.sentAt && <span className="muted"> · {dateTime(summary.sentAt)}</span>}
          </dd>
        </div>
      </dl>
      <EmailFrame id={summary.id} status={summary.status} title={summary.subject} />
    </div>
  );
}

/** Email / WhatsApp / SMS switch at the top of the Messages view. */
function MessageTabs({ channel, onChannel, counts }) {
  const tabs = [
    { id: "email", label: "Email", icon: MailIcon, sub: `${counts.email} sent · ${counts.inbox} received` },
    { id: "whatsapp", label: "WhatsApp", icon: MessageCircle, sub: `${counts.whatsapp} messages` },
    { id: "sms", label: "SMS", icon: MessageSquareText, sub: `${counts.sms} texts` },
  ];
  return (
    <div className="seg seg-light msg-tabs" role="tablist" aria-label="Channel">
      {tabs.map(({ id, label, icon: Icon, sub }) => (
        <button key={id} type="button" role="tab" aria-selected={channel === id} aria-pressed={channel === id} onClick={() => onChannel(id)}>
          <Icon size={16} aria-hidden="true" />
          <span>
            <strong>{label}</strong>
            <small>{sub}</small>
          </span>
        </button>
      ))}
    </div>
  );
}

/** How much of the hotel mailbox's sending limit the agents have used. */
function QuotaMeter({ quota }) {
  if (!quota) return null;
  const [minute, hour] = quota.limits;
  const tight = quota.queued > 0 || quota.limits.some((l) => l.used >= l.max);
  return (
    <span className={`mail-quota${tight ? " is-tight" : ""}`} title="Sending limits of the hotel's mailbox: emails beyond the limit wait in the outbox (guest emails first) and send automatically">
      <Gauge size={14} aria-hidden="true" /> {minute.used}/{minute.max} this minute · {hour.used}/{hour.max} this hour
      {quota.queued > 0 && <em> · {quota.queued} queued{quota.nextSendAt ? `, next ${timeUntil(quota.nextSendAt)}` : ""}</em>}
    </span>
  );
}

/** Sent (the agents' outbox) or Inbox (what arrived in the hotel mailbox). */
function BoxSwitch({ box, onBox, sent, received, waiting }) {
  return (
    <div className="seg seg-mini mail-box-switch" role="group" aria-label="Mailbox">
      <button type="button" aria-pressed={box !== "inbox"} onClick={() => onBox("outbox")}>
        <Send size={13} aria-hidden="true" /> Sent {sent}
      </button>
      <button type="button" aria-pressed={box === "inbox"} onClick={() => onBox("inbox")} title={waiting ? `${waiting} need a person` : undefined}>
        <Inbox size={13} aria-hidden="true" /> Inbox {received}
        {waiting > 0 && <span className="chip chip-bad">{waiting}</span>}
      </button>
    </div>
  );
}

function InboxView({ tabs, inbox, team, config, box, onBox, sent, selectedId, onSelect, onOpenWorkflow, onOpenEmail, onInboxStatus, onNavigate = null }) {
  const messages = inbox?.messages ?? [];
  const selected = messages.find((m) => m.id === selectedId) ?? messages[0] ?? null;
  const waiting = messages.filter((m) => m.status === "needs_person").length;
  const mailbox = inbox?.status?.mailbox ?? config.email.mailbox;
  return (
    <div className="mail">
      <div className="mail-bar">
        {tabs}
        <div className="mail-proof">
          <span className="mail-proof-icon">
            <Inbox size={18} aria-hidden="true" />
          </span>
          <div>
            <strong>Emails to the hotel, read and acted on by the AI agents</strong>
            <span>{mailbox ? `${mailbox} · ` : ""}a reply keeps its mission reference, so the agents know what it answers and who wrote it</span>
          </div>
        </div>
        <div className="mail-stats">
          <span>
            <Inbox size={14} aria-hidden="true" /> {messages.length} received
          </span>
          {waiting > 0 && <span>{waiting} need a person</span>}
        </div>
      </div>

      <aside className="panel mail-list" aria-label="Inbox">
        <header className="panel-head">
          <BoxSwitch box={box} onBox={onBox} sent={sent} received={messages.length} waiting={waiting} />
        </header>
        <MailboxStatus status={inbox?.status} onChecked={onInboxStatus} />
        <GuestTestEmail guestTest={inbox?.guestTest} />
        <InboxList messages={messages} team={team} selectedId={selected?.id} onSelect={onSelect} empty="Supplier invoices, partners' confirmations and guests' replies appear here as they arrive, with what the agents did about each one." />
      </aside>

      <section className="panel mail-preview" aria-label="Incoming email">
        <header className="panel-head">
          <Inbox size={16} aria-hidden="true" /> {selected?.triage ? `Incoming email · ${INTENT[selected.triage.intent] ?? "email"}` : "Incoming email"}
          {(selected?.startedMissionId ?? selected?.workflowId) && (
            <button type="button" className="btn-small" onClick={() => onOpenWorkflow(selected.startedMissionId ?? selected.workflowId)}>
              <Workflow size={14} aria-hidden="true" /> Open mission
            </button>
          )}
        </header>
        <div className="wf-doc-body">
          {selected ? (
            <InboundDetail id={selected.id} summary={selected} team={team} onOpenMission={onOpenWorkflow} onOpenEmail={onOpenEmail} onOpenThread={onNavigate ? (threadId) => openThread(threadId, onNavigate) : null} onNavigate={onNavigate} />
          ) : (
            <div className="po-paper po-empty">
              <Inbox size={28} aria-hidden="true" />
              <p>No email has arrived yet.</p>
            </div>
          )}
        </div>
      </section>
    </div>
  );
}

export default function Mail({ channel, onChannel, whatsapp, sms, guests, quota, emails, inbox, onInboxStatus, box, onBox, selectedInboundId, onSelectInbound, team, config, selectedId, onSelect, onOpenWorkflow, onWhatsAppUpdated, onSmsUpdated, onNavigate = null }) {
  const [filter, setFilter] = useState("all");
  const senders = team.agents.filter((a) => emails.some((e) => e.agentKey === a.key));
  const shown = emails.filter((e) => filter === "all" || e.agentKey === filter);
  const selected = shown.find((e) => e.id === selectedId) ?? shown[0] ?? null;
  const delivered = emails.filter((e) => e.status === "sent").length;
  const exchange = quota?.exchange;
  const viaExchange = exchange?.state === "ready";
  const received = inbox?.messages ?? [];
  const tabs = <MessageTabs channel={channel} onChannel={onChannel} counts={{ email: emails.length, inbox: received.length, whatsapp: whatsapp?.messages.length ?? 0, sms: sms?.messages.length ?? 0 }} />;

  if (channel === "whatsapp" && whatsapp) return <WhatsAppView data={whatsapp} team={team} config={config} tabs={tabs} onOpenWorkflow={onOpenWorkflow} onUpdated={onWhatsAppUpdated} />;
  if (channel === "sms" && sms) return <SmsView data={sms} guests={guests} team={team} config={config} tabs={tabs} onOpenWorkflow={onOpenWorkflow} onUpdated={onSmsUpdated} />;
  if (box === "inbox") {
    const openEmail = (id) => {
      onSelect(id);
      onBox("outbox");
    };
    return <InboxView onNavigate={onNavigate} tabs={tabs} inbox={inbox} team={team} config={config} box={box} onBox={onBox} sent={emails.length} selectedId={selectedInboundId} onSelect={onSelectInbound} onOpenWorkflow={onOpenWorkflow} onOpenEmail={openEmail} onInboxStatus={onInboxStatus} />;
  }

  return (
    <div className="mail">
      <div className="mail-bar">
        {tabs}
        <div className="mail-proof">
          <span className="mail-proof-icon">
            <ShieldCheck size={18} aria-hidden="true" />
          </span>
          <div>
            <strong>The AI agents' emails, from the hotel's mailbox</strong>
            <span>
              From {viaExchange ? exchange.mailbox : (config.email.sender ?? "(no sending mailbox set up: previews only)")} · {config.email.demoInbox ? `demo: every email is delivered to ${config.email.demoInbox}` : "delivered to each contact's own address"}
            </span>
          </div>
        </div>
        <div className="mail-stats">
          <QuotaMeter quota={quota} />
          <span>
            <Send size={14} aria-hidden="true" /> {delivered} delivered
          </span>
          <span>
            <Inbox size={14} aria-hidden="true" /> {emails.length} in the outbox
          </span>
        </div>
      </div>

      <aside className="panel mail-list" aria-label="Outbox">
        <header className="panel-head">
          {onBox ? <BoxSwitch box={box} onBox={onBox} sent={emails.length} received={received.length} waiting={received.filter((m) => m.status === "needs_person").length} /> : <><Inbox size={16} aria-hidden="true" /> Agents' outbox</>}
          <span className="panel-sub">{shown.length}</span>
        </header>
        {senders.length > 1 && (
          <div className="mail-filters">
            <div className="seg seg-mini" role="group" aria-label="Filter by agent">
              <button type="button" aria-pressed={filter === "all"} onClick={() => setFilter("all")}>
                All
              </button>
              {senders.map((a) => (
                <button key={a.key} type="button" aria-pressed={filter === a.key} onClick={() => setFilter(a.key)}>
                  {a.name}
                </button>
              ))}
            </div>
          </div>
        )}
        <EmailList
          emails={shown}
          team={team}
          selectedId={selected?.id}
          onSelect={onSelect}
          empty="Purchase orders, approval requests, work orders, incident reports, shift confirmations and guest updates appear here the moment an agent sends them."
        />
      </aside>

      <section className="panel mail-preview" aria-label="Email">
        <header className="panel-head">
          <MailIcon size={16} aria-hidden="true" /> {selected ? (EMAIL_KIND[selected.kind] ?? "Email") : "Email"}
          {selected?.workflowId && (
            <button type="button" className="btn-small" onClick={() => onOpenWorkflow(selected.workflowId)}>
              <Workflow size={14} aria-hidden="true" /> Open mission
            </button>
          )}
        </header>
        <div className="wf-doc-body">
          <EmailPreview summary={selected} />
        </div>
      </section>
    </div>
  );
}
