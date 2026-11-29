// The agents' work as records in Dynamics 365 Customer Service (the hotel's CRM, the system of record): the mission's
// case with its queue, priority, contact and booking, and each operation on it (task, note, booking update, logged call
// or email, resolution) with its record number, state and an "Open in Dynamics 365" link. Nothing here is invented: an
// operation shows a number only once Dynamics 365 has given one.
import { BadgeCheck, BedDouble, ClipboardCheck, ExternalLink, FolderOpen, Mail, MessageCircle, PhoneCall, Route, StickyNote } from "lucide-react";

const KIND_ICON = { case: FolderOpen, route: Route, task: ClipboardCheck, note: StickyNote, booking: BedDouble, resolve: BadgeCheck };
const ENTITY_ICON = { phonecall: PhoneCall, email: Mail, task: MessageCircle };
const KIND_NAME = { case: "Case", route: "Assignment", task: "Task", note: "Note", booking: "Booking", resolve: "Resolution", phonecall: "Phone call", email: "Email", task_message: "WhatsApp" };

/** An operation's state: label and chip tone. */
export const CRM_STATE = {
  done: ["In Dynamics 365", "ok"],
  pending: ["Recording…", "live"],
  failed: ["Not recorded", "bad"],
  off: ["CRM not connected", "muted"],
  excluded: ["Not mirrored", "muted"],
  blocked: ["Blocked by policy", "bad"],
  legacy: ["Recorded before", "muted"],
  none: ["Not a CRM case", "muted"],
};
/** A case's state: label and chip tone. */
export const CASE_STATE = { active: ["Active", "live"], resolved: ["Resolved", "ok"], cancelled: ["Cancelled", "muted"], closed: ["Closed", "muted"], pending: ["Registering…", "live"], off: ["CRM not connected", "muted"], excluded: ["Not mirrored", "muted"], blocked: ["Blocked by policy", "bad"], legacy: ["Recorded before", "muted"], none: ["Not a CRM case", "muted"] };
// Operations that are themselves records with their own number (the others are on the case).
const NUMBERED = new Set(["case", "resolve", "booking", "route"]);

export const crmIcon = (op) => (op.kind === "activity" ? (ENTITY_ICON[op.entity] ?? StickyNote) : (KIND_ICON[op.kind] ?? FolderOpen));
export const crmKind = (op) => (op.kind === "activity" ? KIND_NAME[op.entity === "task" ? "task_message" : op.entity] : KIND_NAME[op.kind]) ?? "Record";

/** The Dynamics 365 Customer Service mark. */
export function D365Mark({ size = 14 }) {
  return <img className="crmo-mark" src="/ms-icons/d365-customer-service.svg" alt="" width={size} height={size} aria-hidden="true" />;
}

/**
 * The mission's case: from its CRM operations, or for missions recorded before those existed, from the sync's links.
 * Null when there is nothing to show.
 */
export function caseOf(w, dynamics = null) {
  const c = w?.crm?.case ?? null;
  if (c?.number) return c;
  const link = w?.id ? dynamics?.links?.missions?.[w.id] : null;
  if (link?.ticket) return { ...(c ?? {}), number: link.ticket, url: link.url, state: link.closed ? "resolved" : "active", legacy: true };
  return c;
}

/** The business operations recorded on the case (calls and emails logged on it are `logged`). */
export function crmOps(w) {
  const ops = w?.crm?.ops ?? [];
  return { business: ops.filter((op) => !op.secondary), logged: ops.filter((op) => op.secondary) };
}

/** An "Open in Dynamics 365" link to a record. */
export function OpenInD365({ url, label = "Open in Dynamics 365", compact = false }) {
  if (!url) return null;
  return (
    <a className={`crmo-open${compact ? " is-compact" : ""}`} href={url} target="_blank" rel="noreferrer" title="Open the record in Dynamics 365" onClick={(event) => event.stopPropagation()}>
      <D365Mark size={12} />
      {compact ? "Open" : label}
      <ExternalLink size={11} aria-hidden="true" />
    </a>
  );
}

/** One CRM operation: what was recorded, its record number and state, and the link to it in Dynamics 365. */
export function CrmOpRow({ op, current = false, showDetail = true, onOpen = null }) {
  const Icon = crmIcon(op);
  const [label, tone] = CRM_STATE[op.state] ?? [op.state, "muted"];
  const text = (
    <>
      <span className={`crmo-icon is-${op.state}`}>
        <Icon size={12} aria-hidden="true" />
      </span>
      <span className="crmo-text">
        <b>{op.title}</b>
        {showDetail && op.detail && <small>{op.detail}</small>}
      </span>
    </>
  );
  return (
    <div className={`crmo-op is-${op.state}${current ? " is-current" : ""}${op.secondary ? " is-logged" : ""}`}>
      {onOpen ? (
        <button type="button" className="crmo-main" onClick={onOpen} title="Open the CRM record">
          {text}
        </button>
      ) : (
        <span className="crmo-main">{text}</span>
      )}
      {op.state === "done" && op.number && NUMBERED.has(op.kind) && !op.title.includes(op.number) ? <span className="crmo-number">{op.number}</span> : op.state !== "done" && <span className={`chip chip-${tone}`}>{label}</span>}
      <OpenInD365 url={op.state === "done" ? op.url : null} compact />
    </div>
  );
}

/** A small "Case CAS-… · Engineering" tag for lists (the mission ledger, the agents' cards). */
export function CaseTag({ w, dynamics = null, onOpen = null }) {
  const c = caseOf(w, dynamics);
  if (!c) return null;
  const pending = !c.number;
  if (pending && c.state !== "pending") return null;
  const content = (
    <>
      <D365Mark size={12} />
      {pending ? "Registering the case…" : `Case ${c.number}`}
      {c.departmentName && <small>{c.departmentName}</small>}
    </>
  );
  return onOpen ? (
    <button type="button" className={`crmo-tag${pending ? " is-pending" : ""}`} onClick={onOpen} title="The mission's case in Dynamics 365 Customer Service">
      {content}
    </button>
  ) : (
    <span className={`crmo-tag${pending ? " is-pending" : ""}`}>{content}</span>
  );
}

/**
 * The mission's case as a record card: number and state, the department queue it is routed to, who works it, priority,
 * category, the linked contact and booking, and how many operations are on it.
 */
export function CaseCard({ w, dynamics = null, onOpen = null, title = "CRM record" }) {
  const c = caseOf(w, dynamics);
  if (!c) return null;
  const mode = w.crm?.mode ?? (c.legacy ? "legacy" : "off");
  const [stateLabel, stateTone] = CASE_STATE[c.state] ?? CASE_STATE.active;
  const { business, logged } = crmOps(w);
  const done = (list) => list.filter((op) => op.state === "done").length;
  const plural = (count, word) => `${count} ${word}${count === 1 ? "" : "s"}`;
  const tasks = business.filter((op) => op.kind === "task" && op.state === "done");
  const closed = tasks.filter((op) => op.closed).length;
  const updates = done(business.filter((op) => ["note", "route", "booking"].includes(op.kind)));
  const calls = done(logged);
  const onCase = [
    tasks.length ? `${plural(tasks.length, "task")} ${closed === tasks.length ? "completed" : closed ? `(${closed} completed)` : "open"}` : null,
    updates ? plural(updates, "note or update").replace("note or updates", "notes and updates") : null,
    calls ? `${calls} logged ${calls === 1 ? "call or email" : "calls and emails"}` : null,
  ]
    .filter(Boolean)
    .join(" · ");
  const notConnected = mode === "off" || mode === "excluded" || mode === "blocked" || mode === "none";
  return (
    <section className={`crmo-case is-${c.state ?? "active"}`}>
      <header className="crmo-case-head">
        <D365Mark size={22} />
        <span className="crmo-case-title">
          <small>{title} · Dynamics 365</small>
          <b>{c.number ? `Case ${c.number}` : c.state === "pending" ? "Registering the case…" : "No case recorded"}</b>
        </span>
        <span className={`chip chip-${stateTone}`}>{stateLabel}</span>
      </header>
      <dl className="crmo-facts">
        <div>
          <dt>Queue</dt>
          <dd>{c.routedTo ?? `${c.queue ?? "—"}${c.number ? "" : " (planned)"}`}</dd>
        </div>
        {c.owner && (
          <div>
            <dt>Worked by</dt>
            <dd>{c.owner}</dd>
          </div>
        )}
        {(c.priority || c.category) && (
          <div>
            <dt>Priority · category</dt>
            <dd>{[c.priority, c.category, c.type].filter(Boolean).join(" · ")}</dd>
          </div>
        )}
        {c.contact && (
          <div>
            <dt>Customer</dt>
            <dd>{c.contactUrl ? <a href={c.contactUrl} target="_blank" rel="noreferrer">{c.contact}</a> : c.contact}</dd>
          </div>
        )}
        {c.bookingRef && (
          <div>
            <dt>Booking</dt>
            <dd>{c.bookingUrl ? <a href={c.bookingUrl} target="_blank" rel="noreferrer">{c.bookingRef}</a> : c.bookingRef}</dd>
          </div>
        )}
        {!c.legacy && onCase && (
          <div>
            <dt>On the case</dt>
            <dd>{onCase}</dd>
          </div>
        )}
      </dl>
      {notConnected && <p className="crmo-note">{mode === "off" ? "Dynamics 365 is not connected: the agents' work is shown here only (no record numbers)." : mode === "blocked" ? "Blocked by policy: the mission's lead agent may not create or update CRM cases (Access management › AI agents)." : mode === "none" ? "A rate change is not a customer case: it is recorded in the mission, the rates on the front office board and the audit log." : "This guest's records are not mirrored to Dynamics 365 (hotel setting)."}</p>}
      {c.legacy && <p className="crmo-note">Recorded before the agents' operations were tracked on the case: the case itself is in Dynamics 365.</p>}
      <footer className="crmo-case-foot">
        <OpenInD365 url={c.url} />
        {onOpen && (
          <button type="button" className="crmo-more" onClick={onOpen}>
            Case record and its operations
          </button>
        )}
      </footer>
    </section>
  );
}
