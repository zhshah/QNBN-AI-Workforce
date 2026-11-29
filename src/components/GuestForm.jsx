import { useState } from "react";
import { api } from "../api.js";

const TITLES = ["Mr.", "Ms.", "Mrs.", "Dr."];

export default function GuestForm({ mode, guest, config, onClose, onSaved }) {
  const editing = mode === "edit";
  const [values, setValues] = useState(
    editing
      ? { title: guest.title, firstName: guest.firstName, lastName: guest.lastName, phone: guest.phone, language: guest.language }
      : { title: "Mr.", firstName: "", lastName: "", phone: "+974", language: "en", roomType: config.roomTypes[1], checkIn: config.today, nights: 2, adults: 2, notes: "" },
  );
  const [error, setError] = useState(null);
  const [saving, setSaving] = useState(false);
  const set = (name) => (event) => setValues({ ...values, [name]: event.target.value });

  async function submit(event) {
    event.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const phone = values.phone.replace(/[\s()-]/g, "");
      const saved = editing
        ? await api.updateGuest(guest.id, { ...values, phone })
        : await api.addGuest({ ...values, phone, nights: Number(values.nights), adults: Number(values.adults) });
      onSaved(saved);
    } catch (err) {
      setError(err.message);
      setSaving(false);
    }
  }

  return (
    <div className="modal-backdrop" role="presentation" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <form className="modal" onSubmit={submit} aria-label={editing ? "Edit guest" : "Add guest"}>
        <h2>{editing ? `Edit ${guest.fullName}` : "Add a guest"}</h2>
        <p className="muted">{editing ? "Update the contact details used for AI calls." : "Add someone from the meeting, then let the AI call them live."}</p>
        <div className="form-grid">
          <label>
            Title
            <select value={values.title} onChange={set("title")}>
              {TITLES.map((t) => (
                <option key={t}>{t}</option>
              ))}
            </select>
          </label>
          <label>
            First name
            <input required maxLength={60} value={values.firstName} onChange={set("firstName")} />
          </label>
          <label>
            Last name
            <input required maxLength={60} value={values.lastName} onChange={set("lastName")} />
          </label>
          <label>
            Mobile number (international)
            <input required type="tel" value={values.phone} onChange={set("phone")} placeholder="+97455512345" />
          </label>
          <label>
            Language
            <select value={values.language} onChange={set("language")}>
              <option value="en">English</option>
              <option value="ar">Arabic</option>
            </select>
          </label>
          {!editing && (
            <>
              <label>
                Room type
                <select value={values.roomType} onChange={set("roomType")}>
                  {config.roomTypes.map((room) => (
                    <option key={room}>{room}</option>
                  ))}
                </select>
              </label>
              <label>
                Check-in
                <input required type="date" min={config.today} value={values.checkIn} onChange={set("checkIn")} />
              </label>
              <label>
                Nights
                <input required type="number" min={1} max={30} value={values.nights} onChange={set("nights")} />
              </label>
              <label>
                Adults
                <input required type="number" min={1} max={4} value={values.adults} onChange={set("adults")} />
              </label>
              <label className="span-2">
                Notes for the concierge
                <input maxLength={300} value={values.notes} onChange={set("notes")} placeholder="e.g. Celebrating a birthday" />
              </label>
            </>
          )}
        </div>
        {error && <p className="form-error">{error}</p>}
        <div className="modal-actions">
          <button type="button" className="btn-secondary" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn-primary" disabled={saving}>
            {editing ? "Save" : "Add guest"}
          </button>
        </div>
      </form>
    </div>
  );
}
