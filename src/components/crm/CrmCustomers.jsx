import { useEffect, useRef, useState } from "react";
import { BriefcaseBusiness, CalendarClock, ContactRound, ListTodo, Mail, NotebookPen, PhoneCall, RefreshCw, Search, Sparkles, UserRound, X, Activity, LifeBuoy } from "lucide-react";
import { api } from "../../api.js";
import { dateTime, timeAgo } from "../../format.js";
import GuestList from "../GuestList.jsx";
import GuestDetail from "../GuestDetail.jsx";
import D365Link from "../cloud/D365Link.jsx";
import CallRecording from "./CallRecording.jsx";
import { CHANNEL_LABEL, day, DynamicsMark, envShort, ErrorNote, Loading, NotConnected, num, OpenLink, qar, Seg, StatusChip, tierClass, useCrm } from "./crmKit.jsx";

const ACTIVITY_ICON = { phonecall: PhoneCall, task: ListTodo, email: Mail, appointment: CalendarClock };
const IN_LEDGER = /^(ATH-\d{6}|R\d{6})$/;
const STATE_TONE = { Won: "ok", Open: "info", Lost: "muted", Active: "info", Resolved: "ok", Cancelled: "muted" };

/** A contact's timeline: the activities on it, newest first; a phone call plays its recording here. */
export function Timeline({ items, empty = "No activities on this record yet.", onOpenConversation = null }) {
  if (!items.length) return <p className="crm-muted">{empty}</p>;
  return (
    <ol className="crm-timeline">
      {items.map((a) => {
        const Icon = ACTIVITY_ICON[a.type] ?? Activity;
        return (
          <li key={a.id}>
            <span className="crm-tl-icon">
              <Icon size={14} aria-hidden="true" />
            </span>
            <div>
              <OpenLink href={a.url}>{a.subject}</OpenLink>
              {a.snippet && <p>{a.snippet}</p>}
              <small>
                {a.typeLabel}
                {a.state ? ` · ${a.state}` : ""} · {dateTime(a.createdOn)}
              </small>
              <CallRecording call={a.call} onOpenConversation={onOpenConversation} />
            </div>
          </li>
        );
      })}
    </ol>
  );
}

export function CaseList({ items }) {
  if (!items.length) return <p className="crm-muted">No cases for this customer.</p>;
  return (
    <ul className="crm-mini">
      {items.map((c) => (
        <li key={c.id}>
          <LifeBuoy size={14} aria-hidden="true" />
          <div>
            <OpenLink href={c.url}>{c.ticket}</OpenLink> <span>{c.title}</span>
            <small>
              {c.kind} · {c.priority ?? "–"} priority · {c.status ?? c.state} · {dateTime(c.createdOn)}
            </small>
          </div>
          <span className={`chip chip-${STATE_TONE[c.state] ?? "muted"}`}>{c.state ?? "–"}</span>
        </li>
      ))}
    </ul>
  );
}

export function OpportunityList({ items }) {
  if (!items.length) return <p className="crm-muted">No opportunities for this customer.</p>;
  return (
    <ul className="crm-mini">
      {items.map((o) => (
        <li key={o.id}>
          <BriefcaseBusiness size={14} aria-hidden="true" />
          <div>
            <OpenLink href={o.url}>{o.name}</OpenLink>
            <small>
              {o.kind === "ai" ? "Sold by the AI concierge" : "Corporate deal"} · {qar(o.valueQar)}
              {o.closeDate ? ` · ${day(o.closeDate)}` : ""}
            </small>
          </div>
          <span className={`chip chip-${STATE_TONE[o.state] ?? "muted"}`}>{o.state ?? "–"}</span>
        </li>
      ))}
    </ul>
  );
}

/** The links to a customer's records in Dynamics 365: the booking row and the contact in each environment. */
function RecordLinks({ data }) {
  const b = data.booking;
  return (
    <div className="crm-record-links">
      {b?.url && (
        <D365Link href={b.url} title="The booking in Dynamics 365 Customer Service">
          Booking {b.ref}
        </D365Link>
      )}
      {Object.entries(data.contactLinks ?? {}).map(([key, link]) => (
        <D365Link key={key} href={link.url} title={`The guest's contact in ${link.label}`}>
          Contact · {envShort(link.label)}
        </D365Link>
      ))}
    </div>
  );
}

const RISK_TONE = { low: "ok", medium: "warn", high: "bad" };

/** Copilot for the CRM: Azure OpenAI reads the customer's Dataverse records and briefs the team, with the next best actions. */
function CopilotBrief({ refId }) {
  const [state, setState] = useState({ busy: false, data: null, error: null });
  const run = () => {
    setState({ busy: true, data: null, error: null });
    api.crmInsight(refId).then(
      (data) => setState({ busy: false, data, error: null }),
      (error) => setState({ busy: false, data: null, error: error.message }),
    );
  };
  const d = state.data;
  if (!d)
    return (
      <div className="crm-copilot">
        <button type="button" className="crm-copilot-btn" onClick={run} disabled={state.busy}>
          {state.busy ? <RefreshCw size={14} className="spin" aria-hidden="true" /> : <Sparkles size={14} aria-hidden="true" />}
          {state.busy ? "Copilot is reading the guest's records…" : "Copilot: brief me on this customer"}
        </button>
        {state.error && <p className="crm-muted">{state.error}</p>}
      </div>
    );
  return (
    <div className="crm-copilot is-open" aria-label="Copilot brief">
      <header>
        <Sparkles size={14} aria-hidden="true" />
        <strong>Copilot brief</strong>
        <span className={`chip chip-${RISK_TONE[d.risk] ?? "muted"}`}>{d.risk} risk</span>
        <button type="button" className="crm-icon-btn" onClick={run} title="Ask Copilot again" aria-label="Ask Copilot again">
          <RefreshCw size={13} aria-hidden="true" />
        </button>
      </header>
      <p>{d.summary}</p>
      {d.riskReason && <p className="crm-copilot-risk">{d.riskReason}</p>}
      {d.nextBestActions.length > 0 && (
        <>
          <h5>Next best actions</h5>
          <ol>
            {d.nextBestActions.map((a, i) => (
              <li key={i}>
                <strong>{a.action}</strong>
                <small>
                  {a.why} · {a.owner}
                </small>
              </li>
            ))}
          </ol>
        </>
      )}
      <small className="crm-copilot-foot">
        Grounded on {d.grounding.bookings} booking{d.grounding.bookings === 1 ? "" : "s"}, {d.grounding.cases} case{d.grounding.cases === 1 ? "" : "s"}, {d.grounding.activities} activit{d.grounding.activities === 1 ? "y" : "ies"} and {d.grounding.opportunities} opportunit{d.grounding.opportunities === 1 ? "y" : "ies"} in Dynamics 365
      </small>
    </div>
  );
}

/** Beside a featured guest's record: the same guest as Dynamics 365 has them, read live. */
function DynamicsRail({ guest, enabled, onOpenConversation }) {
  const guestId = guest?.id ?? null;
  const [tab, setTab] = useState("timeline");
  const rail = useCrm(`rail:${guestId}`, (fresh) => (guestId && enabled ? api.crmCustomer(guestId, fresh) : Promise.resolve(null)));
  const data = rail.data;
  const contact = data?.contact;
  let body;
  if (!enabled) body = <NotConnected compact />;
  else if (!guestId) body = <p className="crm-muted">Select a guest.</p>;
  else if (rail.error) body = <ErrorNote error={rail.error} onRetry={rail.reload} />;
  else if (!data) body = <Loading text="Reading the guest's record in Dynamics 365…" />;
  else if (!data.connected) body = <NotConnected reason={data.reason} compact />;
  else if (data.skipped) body = <p className="crm-muted">{guest.fullName} is kept out of Dynamics 365 on purpose (the presenter's own record stays in this app).</p>;
  else if (!data.found) body = <p className="crm-muted">{guest.fullName} isn't in Dynamics 365 yet: the app writes a new guest within seconds of a change.</p>;
  else {
    body = (
      <>
        <div className="crm-rail-contact">
          <span className="crm-rail-avatar">
            <UserRound size={18} aria-hidden="true" />
          </span>
          <div>
            <strong>{contact?.name ?? data.booking?.guest}</strong>
            <small>
              {[contact?.guestId ?? data.guestId, contact?.tier && `${contact.tier} member`, contact?.modifiedOn && `modified ${timeAgo(contact.modifiedOn)}`].filter(Boolean).join(" · ")}
            </small>
          </div>
        </div>
        <RecordLinks data={data} />
        <CopilotBrief key={guestId} refId={guestId} />
        {(contact?.notes || data.booking?.notes) && (
          <p className="crm-rail-notes">
            <NotebookPen size={13} aria-hidden="true" />
            <span>
              <strong>Notes for the AI concierge</strong> {contact?.notes || data.booking.notes}
            </span>
          </p>
        )}
        <Seg
          label="Dynamics 365 records"
          value={tab}
          onChange={setTab}
          options={[
            { id: "timeline", label: "Timeline", count: data.timeline.length },
            { id: "cases", label: "Cases", count: data.cases.length },
            { id: "opportunities", label: "Opportunities", count: data.opportunities.length },
          ]}
        />
        <div className="crm-rail-list">
          {tab === "timeline" && <Timeline items={data.timeline} empty="No AI conversations or messages on this contact yet." onOpenConversation={onOpenConversation} />}
          {tab === "cases" && <CaseList items={data.cases} />}
          {tab === "opportunities" && <OpportunityList items={data.opportunities} />}
        </div>
      </>
    );
  }
  return (
    <aside className="crm-rail" aria-label="Dynamics 365 record">
      <header className="crm-rail-head">
        <DynamicsMark size={16} />
        <strong>Dynamics 365</strong>
        <span>{data?.timelineIn ? envShort(data.timelineIn) : "Customer Service · Sales"}</span>
        <button type="button" className="crm-icon-btn" onClick={rail.reload} title="Read again from Dynamics 365" aria-label="Refresh the Dynamics 365 record">
          <RefreshCw size={14} className={rail.loading ? "spin" : undefined} aria-hidden="true" />
        </button>
      </header>
      <div className="crm-rail-body">{body}</div>
    </aside>
  );
}

/** Search box over the whole reservation ledger: any of its guests opens in a read-only 360 card. */
function LedgerSearch({ onOpen }) {
  const [text, setText] = useState("");
  const [result, setResult] = useState(null);
  const [open, setOpen] = useState(false);
  const seq = useRef(0);
  const q = text.trim();
  useEffect(() => {
    if (q.length < 2) return;
    const id = ++seq.current;
    const timer = setTimeout(() => {
      api.reservations({ search: q, limit: 8, sort: "-checkIn" }).then(
        (r) => {
          if (id === seq.current) setResult({ q, ...r });
        },
        (error) => {
          if (id === seq.current) setResult({ q, total: 0, rows: [], error: error.message });
        },
      );
    }, 250);
    return () => clearTimeout(timer);
  }, [q]);
  const shown = q.length >= 2 && result?.q === q ? result : null;
  const pick = (r) => {
    setOpen(false);
    onOpen({ ref: r.confirmation, ledger: r });
  };
  return (
    <div className="crm-finder">
      <Search size={15} aria-hidden="true" />
      <input
        type="search"
        value={text}
        maxLength={60}
        placeholder="Search every reservation: name, ATH- reference, room or email"
        aria-label="Search the reservation ledger"
        onChange={(e) => {
          setText(e.target.value);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        onKeyDown={(e) => {
          if (e.key === "Escape") setOpen(false);
          if (e.key === "Enter" && shown?.rows[0]) pick(shown.rows[0]);
        }}
      />
      <span className="crm-finder-hint">Reservation ledger · every booking in the hotel</span>
      {open && q.length >= 2 && (
        <div className="crm-finder-pop" role="listbox" aria-label="Reservations found">
          {!shown ? (
            <p className="crm-muted">Searching…</p>
          ) : shown.error ? (
            <p className="crm-muted">{shown.error}</p>
          ) : !shown.rows.length ? (
            <p className="crm-muted">No reservation matches “{q}”.</p>
          ) : (
            <>
              <p className="crm-finder-count">
                {num(shown.total)} reservation{shown.total === 1 ? "" : "s"} · latest arrivals first
              </p>
              {shown.rows.map((r) => (
                <button key={r.id} type="button" role="option" aria-selected="false" className="crm-finder-row" onMouseDown={(e) => e.preventDefault()} onClick={() => pick(r)}>
                  <span>
                    <strong>{r.name}</strong>
                    <small>
                      {r.confirmation} · {r.roomType}
                      {r.roomNumber ? ` ${r.roomNumber}` : ""} · {day(r.checkIn)} – {day(r.checkOut)}
                    </small>
                  </span>
                  <StatusChip status={r.status} />
                </button>
              ))}
            </>
          )}
        </div>
      )}
    </div>
  );
}

/** Customers 360: the featured guests' full records with their Dynamics 365 record, and a search over every booking. */
export default function CrmCustomers({ config, dynamics, enabled, links, guests, conversations, selectedGuestId, onSelectGuest, activeGuestId, conversationCounts, busy, onAddGuest, onEditGuest, onCall, onConcierge, onOpenConversation, onOpenCard }) {
  const guest = guests.find((g) => g.id === selectedGuestId);
  return (
    <div className="crm-c360">
      <div className="crm-c360-top">
        <div className="crm-c360-title">
          <h2>Customers 360</h2>
          <p>Featured guests with their full record and Dynamics 365 beside it · any other guest from the search</p>
        </div>
        <LedgerSearch onOpen={onOpenCard} />
        {links?.contacts && (
          <a className="crm-cmd-btn is-outline" href={links.contacts} target="_blank" rel="noreferrer" title="Contacts in Dynamics 365">
            <ContactRound size={15} aria-hidden="true" /> Contacts in Dynamics 365
          </a>
        )}
      </div>
      <div className="crm-c360-grid">
        <GuestList guests={guests} today={config.today} selectedId={selectedGuestId} activeGuestId={activeGuestId} conversationCounts={conversationCounts} onSelect={onSelectGuest} onAdd={onAddGuest} />
        <div className="crm-c360-main">
          {guest ? (
            <GuestDetail key={guest.id} guest={guest} config={config} conversations={conversations} dynamics={dynamics} busy={busy} onCall={onCall} onConcierge={onConcierge} onEdit={() => onEditGuest(guest.id)} onOpenConversation={onOpenConversation} />
          ) : (
            <section className="panel empty-state">Select a guest</section>
          )}
        </div>
        <DynamicsRail key={guest?.id ?? "none"} guest={guest} enabled={enabled} onOpenConversation={onOpenConversation} />
      </div>
    </div>
  );
}

/** A booking's customer, read from the reservation ledger (when it has the booking) and from Dynamics 365. */
export function useCustomerRecord(target, enabled) {
  const ref = target.ref;
  const ledger = useCrm(`ledger:${ref}`, () => (target.ledger ? Promise.resolve(target.ledger) : IN_LEDGER.test(ref) ? api.reservation(ref).catch(() => null) : Promise.resolve(null)));
  const crm = useCrm(`card:${ref}`, (fresh) => (enabled ? api.crmCustomer(ref, fresh) : Promise.resolve(null)));
  const l = ledger.data;
  const data = crm.data;
  const b = data?.booking ?? null;
  return { ref, ledger, crm, l, data, b, name: l?.name ?? b?.guest ?? data?.contact?.name ?? target.name ?? ref, guestId: data?.guestId ?? null };
}

/**
 * The 360 record of any booking: its facts, and the same customer in Dynamics 365 (the record links, Copilot's brief,
 * the timeline, cases and opportunities). The CRM's 360 card and Designer → Customers both show it.
 */
export function CustomerRecord({ record, guests, enabled, onOpenGuest, onOpenConversation }) {
  const { ref, ledger, crm, l, data, b, guestId } = record;
  const featured = guestId && guests.some((g) => g.id === guestId);
  const facts = l
    ? [
        ["Booking", l.confirmation],
        ["Status", <StatusChip key="s" status={l.status} />],
        ["Stay", `${day(l.checkIn)} → ${day(l.checkOut)} · ${l.nights} night${l.nights === 1 ? "" : "s"}`],
        ["Room", `${l.roomType}${l.roomNumber ? ` · ${l.roomNumber}` : ""}`],
        ["Guests", `${l.adults} adult${l.adults === 1 ? "" : "s"}${l.children ? `, ${l.children} child${l.children === 1 ? "" : "ren"}` : ""}`],
        ["Rate", `${l.ratePlan} · ${qar(l.nightlyRate)}/night`],
        ["Stay value", qar(l.total)],
        ["Booked via", `${CHANNEL_LABEL[l.channel] ?? l.channel}${l.company ? ` · ${l.company}` : ""}`],
        ["Thuraya Rewards", <span key="t"><span className={tierClass(l.loyalty.tier)}>{l.loyalty.tier}</span> {l.loyalty.number}</span>],
        ["Guest", `${l.guest.nationality} · ${l.guest.language === "ar" ? "Arabic" : "English"}`],
        ["Email", l.guest.email],
        ["Expected arrival", l.eta],
        ["Special requests", l.specialRequests.length ? l.specialRequests.join(" · ") : "None"],
      ]
    : b
      ? [
          ["Booking", b.ref],
          ["Status", <StatusChip key="s" status={b.statusKey} label={b.status} />],
          ["Stay", `${day(b.arrival)} → ${day(b.departure)}${b.nights != null ? ` · ${b.nights} night${b.nights === 1 ? "" : "s"}` : ""}`],
          ["Room", `${b.roomType ?? "–"}${b.roomNumber ? ` · ${b.roomNumber}` : ""}`],
          ["Guests", b.adults != null ? `${b.adults} adult${b.adults === 1 ? "" : "s"}${b.children ? `, ${b.children} child${b.children === 1 ? "" : "ren"}` : ""}` : "–"],
          ["Rate", `${b.ratePlan ? `${b.ratePlan} · ` : ""}${qar(b.rate)}/night`],
          ["Stay value", qar(b.total)],
          ["Booked via", b.channel ?? "–"],
          ["Thuraya Rewards", [b.tier, b.loyaltyNumber].filter(Boolean).join(" · ") || "–"],
          ["Guest", [b.nationality, b.language].filter(Boolean).join(" · ") || "–"],
          ["Email", b.email ?? "–"],
          ["Expected arrival", b.eta ?? "–"],
          ["Special requests", b.specialRequests ?? "None"],
        ]
      : [];

  let dynamicsPart;
  if (!enabled) dynamicsPart = <p className="crm-muted">Dynamics 365 isn't connected in this environment.</p>;
  else if (crm.error) dynamicsPart = <ErrorNote error={crm.error} onRetry={crm.reload} />;
  else if (!data) dynamicsPart = <Loading text="Looking up the booking in Dynamics 365…" />;
  else if (!data.connected) dynamicsPart = <p className="crm-muted">{data.reason}</p>;
  else if (data.skipped) dynamicsPart = <p className="crm-muted">This guest is kept out of Dynamics 365 on purpose.</p>;
  else if (!data.found) dynamicsPart = <p className="crm-muted">{ref.startsWith("ATH-") ? "Not in Dynamics 365: the app keeps the ledger's bookings there from two weeks back to three weeks ahead." : "No record with this reference in Dynamics 365."}</p>;
  else {
    dynamicsPart = (
      <>
        <RecordLinks data={data} />
        <CopilotBrief key={ref} refId={ref} />
        <dl className="crm-facts is-small">
          <div>
            <dt>Source</dt>
            <dd>{b?.source ?? "–"}</dd>
          </div>
          <div>
            <dt>Modified in Dynamics 365</dt>
            <dd>{b?.modifiedOn ? timeAgo(b.modifiedOn) : "–"}</dd>
          </div>
          <div>
            <dt>AI conversations</dt>
            <dd>{num(b?.aiConversations ?? 0)}</dd>
          </div>
          <div>
            <dt>Sold by the AI</dt>
            <dd>{qar(b?.aiRevenue ?? 0)}</dd>
          </div>
        </dl>
        {b?.lastAiSummary && (
          <p className="crm-ai-summary">
            <Sparkles size={13} aria-hidden="true" /> {b.lastAiSummary}
          </p>
        )}
        {data.contact ? (
          <>
            <h5>Timeline · {envShort(data.timelineIn)}</h5>
            <Timeline items={data.timeline} empty="No AI conversations or messages on this contact yet." onOpenConversation={onOpenConversation} />
          </>
        ) : (
          <p className="crm-note">A reservation-only guest: the booking row holds the stay, its value and its status. Guests the AI agents talk to also have a contact, with every conversation on its timeline.</p>
        )}
        {data.cases.length > 0 && (
          <>
            <h5>Cases</h5>
            <CaseList items={data.cases} />
          </>
        )}
        {data.opportunities.length > 0 && (
          <>
            <h5>Opportunities</h5>
            <OpportunityList items={data.opportunities} />
          </>
        )}
      </>
    );
  }

  return (
    <>
      {featured && onOpenGuest && (
        <button type="button" className="crm-btn is-primary" onClick={() => onOpenGuest(guestId)}>
          <ContactRound size={15} aria-hidden="true" /> Open the full guest record
        </button>
      )}
      <section className="crm-drawer-sec">
        <h4>Booking</h4>
        {ledger.loading && !l && !b ? (
          <Loading text="Reading the booking…" />
        ) : facts.length ? (
          <dl className="crm-facts">
            {facts.map(([label, value]) => (
              <div key={label}>
                <dt>{label}</dt>
                <dd>{value}</dd>
              </div>
            ))}
          </dl>
        ) : (
          <p className="crm-muted">No booking details for {ref}.</p>
        )}
      </section>
      <section className="crm-drawer-sec">
        <h4>
          <DynamicsMark size={14} /> In Dynamics 365
          <button type="button" className="crm-icon-btn" onClick={crm.reload} title="Read again from Dynamics 365" aria-label="Refresh">
            <RefreshCw size={13} className={crm.loading ? "spin" : undefined} aria-hidden="true" />
          </button>
        </h4>
        {dynamicsPart}
      </section>
    </>
  );
}

/** A read-only 360 card for any booking: the reservation, and the same customer in Dynamics 365. */
export function CustomerCard({ target, guests, enabled, onClose, onOpenGuest, onOpenConversation }) {
  const record = useCustomerRecord(target, enabled);
  useEffect(() => {
    const onKey = (e) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  const { ref, l, b, name } = record;

  return (
    <>
      <div className="crm-drawer-backdrop" onClick={onClose} aria-hidden="true" />
      <aside className="crm-drawer" role="dialog" aria-modal="true" aria-label={`${name} · 360`}>
        <header className="crm-drawer-head">
          <span className="crm-rail-avatar">
            <UserRound size={18} aria-hidden="true" />
          </span>
          <div>
            <h3>{name}</h3>
            <small>
              {ref}
              {l ? " · reservation ledger" : b ? " · Dynamics 365" : ""}
            </small>
          </div>
          <button type="button" className="crm-icon-btn" onClick={onClose} aria-label="Close">
            <X size={16} aria-hidden="true" />
          </button>
        </header>
        <div className="crm-drawer-body">
          <CustomerRecord record={record} guests={guests} enabled={enabled} onOpenGuest={onOpenGuest} onOpenConversation={onOpenConversation} />
        </div>
      </aside>
    </>
  );
}
