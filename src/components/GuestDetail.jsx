import { useEffect, useRef, useState } from "react";
import {
  BedDouble,
  CalendarCheck,
  CarFront,
  ClipboardList,
  Flower2,
  Mail,
  MessageCircle,
  MessageSquareText,
  MessagesSquare,
  Pencil,
  PhoneCall,
  PhoneIncoming,
  PhoneOutgoing,
  Plane,
  Play,
  Receipt,
  ScanFace,
  UtensilsCrossed,
  X,
} from "lucide-react";
import { bill, dateTime, duration, formatPhone, humanize, money, nights, SENTIMENT_TONE, shortDate, stayLabel, timeAgo } from "../format.js";
import D365Link from "./cloud/D365Link.jsx";
import { callOfConversation, RecordingPanel } from "./crm/CallRecording.jsx";

const SERVICE_ICON = { restaurant: UtensilsCrossed, spa: Flower2, airport_transfer: Plane };
const byAi = (source) => /AI/.test(source ?? "");

// Briefly highlights a card when the AI agent changes the record during a conversation.
function useFlashOnChange(guest) {
  const [flash, setFlash] = useState(false);
  const revision = useRef(guest.revision);
  useEffect(() => {
    if (guest.revision === revision.current) return;
    revision.current = guest.revision;
    if (!/AI/.test(guest.updatedBy)) return;
    setFlash(true);
    const timer = setTimeout(() => setFlash(false), 1800);
    return () => clearTimeout(timer);
  }, [guest.revision, guest.updatedBy]);
  return flash;
}

function Field({ label, children, highlight }) {
  return (
    <div className={`field${highlight ? " field-ai" : ""}`}>
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

function reservationText(r) {
  if (r.service === "restaurant") return `${r.venue} · table for ${r.partySize ?? 2}`;
  if (r.service === "spa") return `${r.treatment} · Sidra Spa`;
  if (r.service === "airport_transfer") return r.venue && r.venue !== "Hamad International Airport" ? `Airport transfer · ${r.vehicle} · ${r.venue}` : `Airport transfer · ${humanize(r.vehicle ?? "sedan")}`;
  return humanize(r.service);
}

export default function GuestDetail({ guest, config, conversations, dynamics, busy, onCall, onConcierge, onEdit, onOpenConversation }) {
  const [purpose, setPurpose] = useState(guest.suggestedPurpose);
  const [playing, setPlaying] = useState(null);
  const flash = useFlashOnChange(guest);
  const b = guest.booking;
  const stay = stayLabel(b, config.today);
  const account = bill(guest);
  const cur = (amount) => money(amount, b.currency);
  const openTasks = guest.tasks.filter((task) => task.status === "open");
  const reservations = [...(guest.reservations ?? [])].sort((x, y) => `${x.date}${x.time}`.localeCompare(`${y.date}${y.time}`));
  const history = conversations.filter((c) => c.guestId === guest.id);
  const purposes = Object.entries(config.purposes).filter(([key]) => !["concierge", "inbound"].includes(key));

  return (
    <section className="guest-detail" aria-label="Guest record">
      <div className="panel guest-hero">
        <div className="guest-hero-id">
          <span className="guest-pill guest-pill-lg">{guest.fullName}</span>
          <div className="guest-hero-meta">
            <span className={`tier tier-${guest.loyalty.tier.toLowerCase()}`}>{guest.loyalty.tier}</span>
            <span>{guest.loyalty.number}</span>
            <span>{formatPhone(guest.phone)}</span>
            <span>{guest.language === "ar" ? "Arabic" : "English"}</span>
            <button type="button" className="link-button" onClick={onEdit} title="Edit phone, email, stay and rehearsal answers in Designer → Customers">
              <Pencil size={13} aria-hidden="true" /> Edit
            </button>
            {dynamics?.links?.bookings?.[guest.id]?.url ? (
              <D365Link href={dynamics.links.bookings[guest.id].url} title="The guest's booking in Dynamics 365 Customer Service (GuestBooking): the stay, its value, what the AI sold and the latest AI conversation, kept in sync by the app">
                Booking in Dynamics 365
              </D365Link>
            ) : (
              <D365Link href={dynamics?.links?.guests?.[guest.id]?.service ?? dynamics?.links?.guests?.[guest.id]?.sales} title="The guest's contact in Dynamics 365: the stay and every AI conversation">
                Dynamics 365
              </D365Link>
            )}
          </div>
        </div>
        <span className={`chip chip-${stay.tone}`}>{stay.text}</span>
        <div className="guest-hero-actions">
          <select value={purpose} onChange={(e) => setPurpose(e.target.value)} disabled={busy} aria-label="Call purpose">
            {purposes.map(([key, label]) => (
              <option key={key} value={key}>
                {label}
                {key === guest.suggestedPurpose ? " (suggested)" : ""}
              </option>
            ))}
          </select>
          <button type="button" className="btn-primary" disabled={busy} onClick={() => onCall(guest, purpose)}>
            <PhoneCall size={16} aria-hidden="true" /> Call with AI
          </button>
          <button type="button" className="btn-secondary" disabled={busy || b.status === "CheckedOut"} onClick={() => onConcierge(guest.id)} title="Start the avatar concierge as if this guest tapped their key card">
            <ScanFace size={16} aria-hidden="true" /> Avatar (key card)
          </button>
        </div>
      </div>

      <div className="guest-grid">
        <div className={`panel booking-card${flash ? " flash" : ""}`}>
          <header className="panel-head">
            <BedDouble size={16} aria-hidden="true" /> Reservation {b.confirmation}
            <span className="panel-sub">
              Updated {timeAgo(guest.updatedAt)} · {guest.updatedBy}
              {dynamics?.links?.bookings?.[guest.id]?.url && (
                <span className="from-d365" title="The booking is a GuestBooking row in Dynamics 365 Customer Service: people's changes there come into the app within a minute, the agents' changes go back">
                  {" "}
                  · {/Dynamics 365/.test(guest.updatedBy ?? "") ? "from" : "in sync with"} Dynamics 365
                </span>
              )}
            </span>
          </header>
          <dl className="fields">
            <Field label="Room">
              {b.roomType}
              {b.roomNumber ? ` · ${b.roomNumber}` : ""}
            </Field>
            <Field label="Stay">
              {shortDate(b.checkIn)} – {shortDate(b.checkOut)} · {nights(b)} nights
            </Field>
            <Field label="Guests">
              {b.adults} adult{b.adults > 1 ? "s" : ""}
              {b.children ? `, ${b.children} children` : ""}
            </Field>
            <Field label="Rate">
              {b.ratePlan} · {cur(b.nightlyRate)}/night
            </Field>
            <Field label="Arrival" highlight={byAi(b.arrival?.source)}>
              {b.arrival?.eta ? `ETA ${b.arrival.eta}${b.arrival.confirmed ? " (confirmed)" : ""}` : "ETA not confirmed"}
              {b.arrival?.flight ? ` · ${b.arrival.flight}` : ""}
            </Field>
            <Field label="Checked in">{b.checkInConfirmed ? "Confirmed by guest" : b.status === "CheckedIn" ? "Yes" : "Not yet"}</Field>
            {b.earlyCheckIn && (
              <Field label="Early check-in" highlight={byAi(b.earlyCheckIn.source)}>
                {b.earlyCheckIn.time} · {b.earlyCheckIn.status}
                {b.earlyCheckIn.complimentary ? " · complimentary" : ""}
              </Field>
            )}
            {b.lateCheckout && (
              <Field label="Late check-out" highlight={byAi(b.lateCheckout.source)}>
                {b.lateCheckout.time} · {b.lateCheckout.status}
                {b.lateCheckout.complimentary ? " · complimentary" : ""}
              </Field>
            )}
            {b.checkOutPlan && (
              <Field label="Departure" highlight={byAi(b.checkOutPlan.source)}>
                {b.checkOutPlan.time ? `Leaving ${b.checkOutPlan.time}` : "Confirmed"}
                {b.checkOutPlan.notes ? ` · ${b.checkOutPlan.notes}` : ""}
              </Field>
            )}
            {(b.modifications ?? []).map((m) => (
              <Field key={m.id} label={m.type} highlight={byAi(m.source)}>
                {m.from} → {m.to} · {cur(m.extraTotal)}
              </Field>
            ))}
          </dl>
          {(guest.preferences.length > 0 || guest.notes) && (
            <p className="prefs" data-raw>
              {guest.preferences.join(" · ")}
              {guest.notes ? `${guest.preferences.length ? " — " : ""}${guest.notes}` : ""}
            </p>
          )}
          {guest.dynamicsNotes?.text && (
            <p className="prefs d365-notes">
              <strong>Notes for the AI concierge</strong> <span data-raw>{guest.dynamicsNotes.text}</span>
              <small>
                {guest.dynamicsNotes.by ? `${guest.dynamicsNotes.by} · ` : ""}
                {guest.dynamicsNotes.source} · {timeAgo(guest.dynamicsNotes.at)}
              </small>
            </p>
          )}
        </div>

        <div className="panel">
          <header className="panel-head">
            <CalendarCheck size={16} aria-hidden="true" /> Service reservations
            <span className="panel-sub">{reservations.length}</span>
          </header>
          {reservations.length === 0 ? (
            <p className="panel-empty">No dining, spa or transfer reservations yet.</p>
          ) : (
            <ul className="reservations">
              {reservations.map((r) => {
                const Icon = SERVICE_ICON[r.service] ?? CalendarCheck;
                return (
                  <li key={r.id} className={`reservation${byAi(r.source) ? " is-ai" : ""}`}>
                    <span className="reservation-icon">
                      <Icon size={16} aria-hidden="true" />
                    </span>
                    <div>
                      <strong>{reservationText(r)}</strong>
                      <span>
                        {shortDate(r.date)} · {r.time}
                        {r.price ? ` · ${cur(r.price)}` : ""}
                        {r.vendorReference ? ` · ref ${r.vendorReference}` : ""}
                        {r.poNumber ? ` · ${r.poNumber}` : ""}
                        {r.notes && !r.poNumber ? ` · ${r.notes}` : ""}
                      </span>
                    </div>
                    <span className="reservation-status">
                      {r.status}
                      {byAi(r.source) ? " · by AI" : ""}
                    </span>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        <div className="panel">
          <header className="panel-head">
            <Receipt size={16} aria-hidden="true" /> Guest bill
            <span className="panel-sub">{cur(account.balance)} due</span>
          </header>
          {account.posted.length + account.pending.length === 0 ? (
            <p className="panel-empty">No charges yet.</p>
          ) : (
            <table className="folio">
              <tbody>
                {account.posted.map((c) => (
                  <tr key={c.id}>
                    <td>{shortDate(c.date)}</td>
                    <td>{c.description}</td>
                    <td className="num">{cur(c.amount)}</td>
                  </tr>
                ))}
                {account.pending.map((c) => (
                  <tr key={c.id} className="folio-pending">
                    <td>{shortDate(c.date)}</td>
                    <td>{c.description} (on the day)</td>
                    <td className="num">{cur(c.amount)}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr>
                  <td colSpan={2}>Charged · paid</td>
                  <td className="num">
                    {cur(account.total)} · {cur(account.paid)}
                  </td>
                </tr>
                <tr className="folio-balance">
                  <td colSpan={2}>Balance due</td>
                  <td className="num">{cur(account.balance)}</td>
                </tr>
              </tfoot>
            </table>
          )}
        </div>

        <div className="panel">
          <header className="panel-head">
            <ClipboardList size={16} aria-hidden="true" /> Requests & follow-ups
            <span className="panel-sub">{guest.requests.length + openTasks.length}</span>
          </header>
          {guest.requests.length + openTasks.length === 0 ? (
            <p className="panel-empty">Nothing open.</p>
          ) : (
            <ul className="requests">
              {openTasks.map((task) => (
                <li key={task.id} className="request">
                  <span className={`chip chip-${task.urgency === "urgent" ? "bad" : "warn"}`}>Front-desk callback</span>
                  <span>{task.reason}</span>
                  <D365Link href={dynamics?.links?.handoffs?.[task.id]?.url} title="The hand-off in the Guest Relations queue of Dynamics 365 Contact Center: resolving it there closes it here">
                    {dynamics?.links?.handoffs?.[task.id]?.ticket ?? "Case"}
                  </D365Link>
                </li>
              ))}
              {guest.requests.map((request) => (
                <li key={request.id} className={`request${byAi(request.source) ? " is-ai" : ""}`}>
                  <span className="chip chip-info">{humanize(request.category)}</span>
                  <span>
                    {request.details}
                    {request.time ? ` · ${request.time}` : ""}
                  </span>
                  <span className="request-status">
                    {request.status}
                    {byAi(request.source) ? " · via AI" : ""}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="panel guest-history">
          <header className="panel-head">
            <MessagesSquare size={16} aria-hidden="true" /> AI conversations
            <span className="panel-sub">{history.length}</span>
          </header>
          {history.length === 0 ? (
            <p className="panel-empty">No AI conversations with this guest yet.</p>
          ) : (
            <ul className="history">
              {history.map((c) => (
                <li key={c.id}>
                  <div className="history-row">
                    <button type="button" className="history-item" onClick={() => onOpenConversation(c.id)}>
                      <span className={`conv-channel channel-${c.channel}`}>{c.channel === "concierge" ? <ScanFace size={15} /> : c.channel === "vendor" ? <CarFront size={15} /> : c.channel === "whatsapp" ? <MessageCircle size={15} /> : c.channel === "sms" ? <MessageSquareText size={15} /> : c.channel === "email" ? <Mail size={15} /> : c.channel === "inbound" ? <PhoneIncoming size={15} /> : <PhoneOutgoing size={15} />}</span>
                      <span className="conv-main">
                        <span className="conv-title">{c.aiNotes?.headline ?? c.purposeLabel}</span>
                        <span className="conv-sub">
                          {dateTime(c.startedAt)} · {duration(c.durationSec ?? 0)}
                          {c.recording ? " · recorded" : ""}
                        </span>
                      </span>
                      {c.aiNotes && <span className={`dot dot-${SENTIMENT_TONE[c.aiNotes.sentiment] ?? "muted"}`} />}
                    </button>
                    {c.recording?.url && (
                      <button type="button" className={`history-play${playing === c.id ? " is-open" : ""}`} onClick={() => setPlaying(playing === c.id ? null : c.id)} aria-expanded={playing === c.id} aria-label={playing === c.id ? "Close the recording" : "Play the recording here"} title={playing === c.id ? "Close the recording" : "Play the recording here"}>
                        {playing === c.id ? <X size={14} aria-hidden="true" /> : <Play size={14} aria-hidden="true" />}
                      </button>
                    )}
                  </div>
                  {playing === c.id && c.recording?.url && <RecordingPanel call={callOfConversation(c)} onOpenConversation={onOpenConversation} />}
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </section>
  );
}
