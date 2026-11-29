// The hotel mailbox's inbox: emails that arrived (a supplier's invoice, a partner's confirmation, a guest's question)
// and what the agents did with each one, with the checks they ran. Inbound email is shown as text only, never as HTML.
import { useEffect, useState } from "react";
import { BadgeCheck, Ban, Check, CircleHelp, FileText, FlaskConical, Inbox as InboxIcon, LoaderCircle, Mail, MailPlus, Network, Paperclip, RefreshCw, Send, ShieldCheck, Sparkles, Workflow, X, Zap } from "lucide-react";
import { api } from "../../api.js";
import { plural, timeAgo } from "../../format.js";
import { agentOf } from "../team.js";
import Avatar, { agentLook, personLook } from "../Avatar.jsx";
import { can, useAccess } from "../access/accessStore.js";
import "./inbox.css";
import { agentDisplay } from "../agentIdentity.js";
import { SourceStrip } from "../humanloop/parts.jsx";

export const INBOUND_STATUS = {
  processing: ["Reading…", "live"],
  approved_for_payment: ["Approved for payment", "ok"],
  mission_updated: ["Mission updated", "ok"],
  replied: ["Answered", "ok"],
  mission_started: ["Mission started", "ok"],
  flagged: ["Flagged to a manager", "warn"],
  logged: ["Noted", "muted"],
  needs_person: ["Needs a person", "bad"],
  resolved: ["Resolved", "muted"],
};
export const INTENT = { invoice: "Invoice", confirmation: "Confirmation", decline: "Decline", question: "Question", change_request: "Change request", complaint: "Complaint", other: "Other" };
const PARTY = { guest: "Guest", client: "Client", partner: "Partner", staff: "Colleague", unknown: "Unknown sender" };
// The email desk: how sure it is of who wrote, and what became of the AI Orchestrator's plan.
const SURE = { verified: ["Verified", "ok"], matched: ["Matched", "info"], unknown: ["Not on file", "warn"] };
const DECISION = { ran: "Ran on its own, within the email desk's limits", waiting: "Waiting for a person to confirm it", declined: "Declined by a person: nothing was run", verification: "Asked the sender to confirm who they are", answered: "Answered from the systems", "no-plan": "No plan: a person replies" };
const MAILBOX_TONE = { ready: "ok", checking: "info", waiting: "warn", error: "bad", off: "muted" };

const qar = (n) => `QAR ${Number(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const size = (bytes) => (bytes >= 1_048_576 ? `${(bytes / 1_048_576).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`);

/** Who wrote it, as the agents understood it: the partner, guest or colleague the reply came from. */
export function senderLabel(m) {
  const a = m.actingAs;
  if (a?.type === "partner") return a.organisation ?? a.name;
  if (a) return a.name;
  return m.from?.name ?? m.from?.address ?? "Unknown sender";
}

export function InboxList({ messages, team, selectedId, onSelect, empty }) {
  return (
    <ol className="mail-items inb-list">
      {messages.length === 0 && <li className="panel-empty">{empty}</li>}
      {messages.map((m) => {
        const agent = agentOf(team, m.agent);
        const [label, tone] = INBOUND_STATUS[m.status] ?? [m.status, "muted"];
        return (
          <li key={m.id}>
            <button type="button" className={`mail-item${m.id === selectedId ? " is-selected" : ""}`} onClick={() => onSelect(m.id)}>
              <span className="mail-avatar inb-avatar">
                <Avatar look={personLook(senderLabel(m))} />
                {agent && (
                  <span className="inb-agent" title={`Handled by ${agent.name}`}>
                    <Avatar look={agentLook(agent)} />
                  </span>
                )}
              </span>
              <span className="mail-main">
                <span className="mail-from">
                  {senderLabel(m)} <small>{m.actingAs ? PARTY[m.actingAs.type] : "to the hotel"}</small>
                </span>
                <span className="mail-subject">{m.subject}</span>
              </span>
              <span className="mail-side">
                <time>{timeAgo(m.receivedAt)}</time>
                <span className={`chip chip-${tone}`}>{label}</span>
                {m.testEmail && <span className="chip chip-info inb-test">test</span>}
              </span>
            </button>
          </li>
        );
      })}
    </ol>
  );
}

/** Whether the agents can read the hotel mailbox, in plain words; the technical detail sits under "Set-up for IT". */
export function MailboxStatus({ status, onChecked }) {
  const [busy, setBusy] = useState(false);
  if (!status) return null;
  const tone = MAILBOX_TONE[status.state] ?? "muted";
  const recheck = async () => {
    setBusy(true);
    try {
      onChecked?.(await api.inboxCheck());
    } finally {
      setBusy(false);
    }
  };
  const note = {
    ready: `${plural(status.today, "email")} today${status.needPerson ? ` · ${status.needPerson} need${status.needPerson === 1 ? "s" : ""} a person` : ""}`,
    waiting: "The agents can't read new emails until IT allows it. Emails wait safely in the mailbox.",
    error: "The agents try again automatically.",
    checking: "One moment…",
    off: status.testEmails ? "Test emails still arrive." : null,
  }[status.state];
  return (
    <div className={`inb-status is-${tone}`} role="status">
      <span className="inb-status-head">
        {status.state === "checking" ? <LoaderCircle size={14} className="spin" aria-hidden="true" /> : <InboxIcon size={14} aria-hidden="true" />}
        <b>{status.text}</b>
        {["waiting", "error"].includes(status.state) && (
          <button type="button" className="btn-small" disabled={busy} onClick={recheck} title="Ask the mailbox again now">
            <RefreshCw size={12} className={busy ? "spin" : undefined} aria-hidden="true" /> Check again
          </button>
        )}
      </span>
      {note && <small>{note}</small>}
      <details className="wa-infobip inb-it">
        <summary>Set-up for IT · reading the hotel mailbox</summary>
        <dl className="sms-ib-facts">
          <div>
            <dt>Mailbox</dt>
            <dd>{status.mailbox ?? "Not set (M365_MAILBOX)"}</dd>
          </div>
          <div>
            <dt>State</dt>
            <dd>{status.it}</dd>
          </div>
          <div>
            <dt>Access</dt>
            <dd>
              Microsoft Graph, app-only with the app's managed identity: Exchange RBAC for Applications grants <b>Application Mail.ReadWrite</b> (and Mail.Send) on this mailbox only. An Exchange administrator runs <code>{"pwsh scripts/m365-mail-grant.ps1 -Mailbox <mailbox> -AppId <identity client ID> -ServicePrincipalObjectId <identity principal ID> -AdministrativeUnitId <unit ID>"}</code> (the deployment kit's <code>Grant-WorkforceAccess.ps1</code> prints it with this deployment's values; add <code>-AllowOrganizationCustomization</code> if Exchange asks); the app checks again every 10 minutes.
            </dd>
          </div>
          <div>
            <dt>Handled emails</dt>
            <dd>Marked read and moved to the folder “{status.folder}”. Replies are matched by the mission reference (Ref WF-…) that every mission email carries in its subject.</dd>
          </div>
        </dl>
      </details>
    </div>
  );
}

/**
 * "Send a test email as a guest" (administrators): a received email from the guest's own address appears in the hotel
 * mailbox, subject marked [Test], and the agents handle it like any other: the reply goes to that guest's mailbox.
 */
export function GuestTestEmail({ guestTest }) {
  useAccess();
  const guests = guestTest?.guests ?? [];
  const [guestId, setGuestId] = useState("");
  const [subject, setSubject] = useState("Air conditioning");
  const [text, setText] = useState("My AC is not working in room 1114. Could someone take a look?");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);
  if (!guestTest?.available || !guests.length || !can("integrations.manage")) return null;
  const guest = guests.find((g) => g.id === guestId) ?? guests[0];
  const send = async () => {
    setBusy(true);
    setResult(null);
    try {
      const r = await api.inboxGuestTest({ guestId: guest.id, subject, text });
      setResult({ ok: true, text: `In the hotel inbox now, from ${r.from}: the agents pick it up within seconds. The reply goes to ${r.from}.` });
    } catch (err) {
      setResult({ ok: false, text: err.message });
    } finally {
      setBusy(false);
    }
  };
  return (
    <details className="inb-guest-test">
      <summary>
        <MailPlus size={13} aria-hidden="true" /> Send a test email as a guest
      </summary>
      <p>
        <FlaskConical size={12} aria-hidden="true" /> A test: the email is created in the hotel mailbox as if the guest had sent it (subject starts with [Test]); the agents answer it for real, by email to the guest's own address.
      </p>
      <label>
        <span>From</span>
        <select value={guest.id} onChange={(e) => setGuestId(e.target.value)}>
          {guests.map((g) => (
            <option key={g.id} value={g.id}>
              {g.name} · {g.address}
            </option>
          ))}
        </select>
      </label>
      <label>
        <span>Subject</span>
        <input value={subject} onChange={(e) => setSubject(e.target.value)} maxLength={200} />
      </label>
      <label>
        <span>Email</span>
        <textarea value={text} onChange={(e) => setText(e.target.value)} rows={3} maxLength={2000} />
      </label>
      <button type="button" className="btn-small" disabled={busy || !text.trim()} onClick={send} data-perm="integrations.manage">
        {busy ? <LoaderCircle size={13} className="spin" aria-hidden="true" /> : <Send size={13} aria-hidden="true" />} Send test email
      </button>
      {result && <small className={result.ok ? "inb-guest-test-ok" : "inb-guest-test-error"}>{result.text}</small>}
    </details>
  );
}

function CheckList({ checks }) {
  if (!checks?.length) return null;
  return (
    <ul className="inb-checks">
      {checks.map((c) => {
        const Icon = c.ok === true ? Check : c.ok === false ? X : CircleHelp;
        return (
          <li key={c.key} className={c.ok === true ? "is-ok" : c.ok === false ? "is-bad" : "is-unknown"}>
            <Icon size={13} aria-hidden="true" />
            <span>
              <b>{c.label}</b>
              {c.detail && <small>{c.detail}</small>}
            </span>
          </li>
        );
      })}
    </ul>
  );
}

function Fields({ m }) {
  const t = m.triage ?? {};
  const d = m.document?.found ? m.document : null;
  const rows = [
    ["Amount", m.invoice?.amount != null ? qar(m.invoice.amount) : t.amount != null ? `${t.currency ?? "QAR"} ${t.amount}` : null],
    ["Invoice number", d?.invoiceNumber ?? m.invoice?.number ?? t.invoiceNumber],
    ["Purchase order", m.invoice?.poNumber ?? d?.poNumber ?? t.poNumber],
    ["Supplier on the invoice", d?.vendorName],
    ["Due date", m.invoice?.dueLabel ?? d?.dueDate],
    ["Dates", t.dates?.join(", ")],
    ["Times", t.times?.join(", ")],
    ["People", t.people?.join(", ")],
    ["They ask", ["change_request", "question"].includes(t.intent) ? t.request : null],
    ["Reason", t.reason],
  ].filter(([, v]) => v != null && v !== "");
  if (!rows.length) return null;
  return (
    <dl className="od-records inb-fields">
      {rows.map(([label, value]) => (
        <div key={label} className={["They ask", "Reason"].includes(label) ? "inb-wide" : undefined}>
          <dt>{label}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}

/**
 * One email in full: who it is from and what it answers, the text, how the agents read it, the checks they ran and what
 * they did. `summary` is the list entry (it refreshes the full record when the agents change it).
 */
export function InboundDetail({ id, summary, team, onOpenMission, onOpenEmail, onOpenThread = null, onNavigate = null }) {
  const [m, setM] = useState(null);
  const [error, setError] = useState(null);
  const version = summary?.updatedAt ?? null;
  useEffect(() => {
    if (!id) return;
    let stale = false;
    setError(null);
    api.inboxMessage(id).then(
      (full) => !stale && setM(full),
      (err) => !stale && setError(err.message),
    );
    return () => {
      stale = true;
    };
  }, [id, version]);
  if (error) return <div className="banner-error">{error}</div>;
  if (!m || m.id !== id) {
    return (
      <div className="inb-loading">
        <LoaderCircle size={22} className="spin" aria-label="Loading" />
      </div>
    );
  }
  const agent = agentOf(team, m.agent);
  const [label, tone] = INBOUND_STATUS[m.status] ?? [m.status, "muted"];
  const t = m.triage;
  const mission = m.startedMissionId ?? m.workflowId;
  return (
    <div className="inb-detail">
      <dl className="od-facts">
        <div>
          <dt>From</dt>
          <dd>
            {m.from?.name ?? senderLabel(m)}
            {m.from?.address && <small className="od-role"> &lt;{m.from.address}&gt;</small>}
          </dd>
        </div>
        <div>
          <dt>Read as</dt>
          <dd>
            {m.actingAs ? `${senderLabel(m)} · ${m.actingAs.role ?? PARTY[m.actingAs.type]}` : "Not matched to an email the hotel sent"}
            {m.identity?.verified && !m.desk && (
              <span className="chip chip-ok verified-chip">
                <BadgeCheck size={12} aria-hidden="true" /> Verified: {m.identity.label}
              </span>
            )}
            {m.desk?.sender && (
              <small className="inb-who">
                <span className={`chip chip-${SURE[m.desk.sender.confidence]?.[1] ?? "muted"}`}>{SURE[m.desk.sender.confidence]?.[0] ?? m.desk.sender.confidence}</span> {m.desk.sender.how}
              </small>
            )}
          </dd>
        </div>
        <div>
          <dt>Received</dt>
          <dd>
            {m.clock} · {timeAgo(m.receivedAt)}
            {m.test && <span className="chip chip-muted inb-test">test email</span>}
            {m.testEmail && <span className="chip chip-info inb-test">test email by {m.testEmail.by}</span>}
          </dd>
        </div>
        <div>
          <dt>Handled by</dt>
          <dd>
            {agent ? (
              <span className="od-who">
                <Avatar look={agentLook(agent)} />
                <span>
                  <b>{agentDisplay(agent).name}</b>
                  <small>{agentDisplay(agent).title}</small>
                </span>
              </span>
            ) : (
              "The front desk"
            )}
          </dd>
        </div>
        <div className="inb-span">
          <dt>Status</dt>
          <dd className="od-status">
            <span className={`chip chip-${tone}`}>{label}</span> <small>{m.statusText}</small>
          </dd>
        </div>
      </dl>

      <SourceStrip type="inbound" id={id} onNavigate={onNavigate} />

      <section className="od-section">
        <h3>
          <Mail size={14} aria-hidden="true" /> The email
          <small>{m.quoted ? "their words, without the quoted email" : null}</small>
        </h3>
        <p className="inb-subject">{m.subject}</p>
        <p className="od-message inb-text" dir="auto">
          {m.text || "(no text)"}
        </p>
        {m.attachments?.length > 0 && (
          <ul className="inb-files">
            {m.attachments.map((a) => (
              <li key={a.name}>
                <Paperclip size={12} aria-hidden="true" /> {a.name} <small>{size(a.size)}</small>
                {m.document?.file === a.name && <em>{m.document.found ? "invoice read by the AI" : (m.document.error ?? "not an invoice")}</em>}
              </li>
            ))}
          </ul>
        )}
      </section>

      {t && (
        <section className="od-section">
          <h3>
            <Sparkles size={14} aria-hidden="true" /> How the agents read it
            <small>
              {t.intentLabel ?? INTENT[t.intent]} · {Math.round((t.confidence ?? 0) * 100)}% sure{t.by === "rules" ? " · AI unavailable, simple rules" : ""}
            </small>
          </h3>
          <p className="od-what">
            <span>{t.summary}</span>
          </p>
          <Fields m={m} />
        </section>
      )}

      {m.desk?.threadId && (
        <section className="od-section">
          <h3>
            <Network size={14} aria-hidden="true" /> The AI Orchestrator
            <small>{DECISION[m.desk.decision] ?? m.desk.decision}</small>
          </h3>
          {m.desk.plan ? (
            <p className="od-what">
              <span>
                {m.desk.plan.title} · {m.desk.plan.steps} steps{m.desk.plan.streams > 1 ? ` in ${m.desk.plan.streams} workstreams` : ""}
                {m.desk.confirmedBy ? ` · confirmed by ${m.desk.confirmedBy}` : ""}
              </span>
            </p>
          ) : (
            <p className="od-empty">It answered without proposing work.</p>
          )}
          {m.desk.reasons?.length > 0 && m.desk.decision === "waiting" && (
            <ul className="inb-actions inb-reasons">
              {m.desk.reasons.map((r) => (
                <li key={r}>
                  <ShieldCheck size={13} aria-hidden="true" /> {r}
                </li>
              ))}
            </ul>
          )}
          {onOpenThread && (
            <ul className="od-links-list">
              <li>
                <button type="button" onClick={() => onOpenThread(m.desk.threadId)}>
                  <Network size={13} aria-hidden="true" /> Open the plan in the AI Orchestrator · {m.desk.threadId}
                </button>
              </li>
            </ul>
          )}
        </section>
      )}

      {m.checks?.length > 0 && (
        <section className="od-section">
          <h3>
            <ShieldCheck size={14} aria-hidden="true" /> Checks
            <small>
              {m.checks.filter((c) => c.ok === true).length} of {m.checks.filter((c) => c.ok !== null).length} passed
            </small>
          </h3>
          <CheckList checks={m.checks} />
        </section>
      )}

      <section className="od-section">
        <h3>
          <Zap size={14} aria-hidden="true" /> What the agents did
        </h3>
        {m.actions?.length ? (
          <ul className="inb-actions">
            {m.actions.map((a) => (
              <li key={a}>
                <Check size={13} aria-hidden="true" /> {a}
              </li>
            ))}
          </ul>
        ) : (
          <p className="od-empty">{m.status === "processing" ? "Working on it…" : m.status === "needs_person" ? "Nothing yet: it waits for a person (Who has it, above)." : "Nothing to change."}</p>
        )}
        <ul className="od-links-list">
          {mission && onOpenMission && (
            <li>
              <button type="button" onClick={() => onOpenMission(mission)}>
                <Workflow size={13} aria-hidden="true" /> {m.startedMissionId ? "Mission started" : "The mission"} · {mission}
              </button>
            </li>
          )}
          {[m.replyEmailId, m.flagEmailId].filter(Boolean).map((emailId) => (
            <li key={emailId}>
              <button type="button" disabled={!onOpenEmail} onClick={() => onOpenEmail?.(emailId)}>
                <FileText size={13} aria-hidden="true" /> {emailId === m.replyEmailId ? "The reply the agent sent" : "The email to the manager"}
              </button>
            </li>
          ))}
          {m.filed?.error && (
            <li className="inb-note">
              <Ban size={12} aria-hidden="true" /> {m.filed.error}
            </li>
          )}
        </ul>
      </section>
    </div>
  );
}
