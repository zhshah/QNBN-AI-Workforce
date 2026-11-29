import { useState } from "react";
import { UserPlus, Users } from "lucide-react";
import { shortDate, stayLabel } from "../format.js";

export default function GuestList({ guests, today, selectedId, activeGuestId, conversationCounts, onSelect, onAdd }) {
  const [query, setQuery] = useState("");
  const needle = query.trim().toLowerCase();
  const visible = guests
    .filter((g) => !needle || `${g.fullName} ${g.booking.confirmation} ${g.booking.roomType}`.toLowerCase().includes(needle))
    .sort((a, b) => a.booking.checkIn.localeCompare(b.booking.checkIn));

  return (
    <section className="panel guest-list" aria-label="Guests">
      <header className="panel-head">
        <Users size={16} aria-hidden="true" /> Guests
        <button type="button" className="btn-small" onClick={onAdd} title="Add your own customer in Designer → Customers">
          <UserPlus size={14} aria-hidden="true" /> Add guest
        </button>
      </header>
      <input className="search" type="search" placeholder="Search name, booking or room" value={query} onChange={(e) => setQuery(e.target.value)} />
      <ul>
        {visible.map((guest) => {
          const stay = stayLabel(guest.booking, today);
          const count = conversationCounts[guest.id] ?? 0;
          return (
            <li key={guest.id}>
              <button type="button" className={`guest-row${guest.id === selectedId ? " selected" : ""}`} onClick={() => onSelect(guest.id)}>
                <span className="guest-row-top">
                  <span className="guest-name">{guest.fullName}</span>
                  {guest.id === activeGuestId ? <span className="chip chip-live">Live</span> : <span className={`chip chip-${stay.tone}`}>{stay.text}</span>}
                </span>
                <span className="guest-row-meta">
                  {guest.booking.roomType} · {shortDate(guest.booking.checkIn)} – {shortDate(guest.booking.checkOut)}
                </span>
                <span className="guest-row-meta">
                  <span className={`tier tier-${guest.loyalty.tier.toLowerCase()}`}>{guest.loyalty.tier}</span>
                  <span className="lang">{guest.language === "ar" ? "Arabic" : "English"}</span>
                  {count > 0 && <span>{count} AI conversation{count > 1 ? "s" : ""}</span>}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
