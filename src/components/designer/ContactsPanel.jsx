import { useEffect, useMemo, useState } from "react";
import { BookUser, Building, LoaderCircle, Lock, Mic, Phone, PhoneCall, Plus, RotateCcw, Save, Search, Trash, UserRound } from "lucide-react";
import { api } from "../../api.js";
import { formatPhone } from "../../format.js";
import { Field, Problems, problemsOf, Seg, Select, TextArea, TextInput } from "./fields.jsx";

const EMPTY = { key: null, name: "", role: "", organisation: "", department: "", phone: "", email: "", deliverTo: "", standInName: "", standInVoice: "en-GB-RyanNeural", persona: "", answer: "", builtIn: false, usedBy: [], usedIn: [] };
const FIELDS = ["name", "role", "organisation", "department", "phone", "email", "deliverTo", "standInName", "standInVoice", "persona", "answer"];
const pick = (c) => Object.fromEntries(FIELDS.map((f) => [f, c?.[f] ?? ""]));
const ANSWERS = [
  { value: "", label: "Operations center setting" },
  { value: "phone", label: "Always real phone", icon: PhoneCall },
  { value: "ai", label: "Always AI stand-in", icon: Mic },
];
const answerHint = (c) =>
  c.answer === "phone"
    ? `Every call to this person rings ${c.phone ? formatPhone(c.phone) : "the phone number above"}, even while everyone else is an AI stand-in: take this role yourself in a live demo.`
    : c.answer === "ai"
      ? "An AI stand-in always answers, even when the Operations center is set to real phones."
      : 'Follows "When an agent calls" in the Operations center: an AI stand-in in rehearsals, their real phone when real phones are on.';

function ContactEditor({ contact, data, demoInbox, readOnly, onSaved, onDeleted }) {
  const [draft, setDraft] = useState(() => pick(contact));
  const [baseline, setBaseline] = useState(() => JSON.stringify(pick(contact)));
  const [problems, setProblems] = useState([]);
  const [busy, setBusy] = useState(false);
  const dirty = JSON.stringify(draft) !== baseline;
  useEffect(() => {
    if (!dirty) {
      setDraft(pick(contact));
      setBaseline(JSON.stringify(pick(contact)));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [contact]);

  const set = (field) => (value) => setDraft((d) => ({ ...d, [field]: value }));
  const usedBy = data.scenarios.filter((s) => contact.usedBy?.includes(s.id));
  const usedIn = data.builtIns.filter((b) => contact.usedIn?.includes(b.type));
  const act = (fn) => async () => {
    setBusy(true);
    setProblems([]);
    try {
      await fn();
    } catch (err) {
      setProblems(problemsOf(err));
    } finally {
      setBusy(false);
    }
  };
  const save = act(async () => {
    const saved = await api.saveContact(contact.key, draft);
    setDraft(pick(saved));
    setBaseline(JSON.stringify(pick(saved)));
    onSaved(saved.key);
  });
  const reset = act(async () => {
    if (!window.confirm(`Reset ${contact.name} to the default from the code and .env?`)) return;
    const saved = await api.resetContact(contact.key);
    setDraft(pick(saved));
    setBaseline(JSON.stringify(pick(saved)));
  });
  const remove = act(async () => {
    if (!window.confirm(`Delete ${contact.name}?`)) return;
    await api.deleteContact(contact.key);
    onDeleted();
  });
  const voiceOptions = [...(draft.standInVoice ? [] : [{ value: "", label: "Default voice" }]), ...data.voices.map((v) => ({ value: v.id, label: v.label }))];

  return (
    <section className="panel dz-editor" aria-label="Contact">
      <div className="dz-editor-head">
        <span className="dz-lead tone-amber">
          <UserRound size={18} aria-hidden="true" />
        </span>
        <h2>{contact.key ? draft.name || contact.name : "New contact"}</h2>
        {contact.builtIn && (
          <span className="chip chip-muted">
            <Lock size={11} aria-hidden="true" /> Built-in
          </span>
        )}
        {dirty && <span className="chip chip-warn">Unsaved changes</span>}
        <div className="dz-editor-actions">
          <button type="button" className="btn-primary" disabled={readOnly || busy || (!dirty && contact.key)} onClick={save}>
            {busy ? <LoaderCircle size={15} className="spin" aria-hidden="true" /> : <Save size={15} aria-hidden="true" />} Save
          </button>
          {contact.builtIn && (
            <button type="button" className="btn-secondary" disabled={readOnly || busy} onClick={reset} title="Back to the default">
              <RotateCcw size={15} aria-hidden="true" />
            </button>
          )}
          {contact.key && !contact.builtIn && (
            <button type="button" className="btn-secondary" disabled={readOnly || busy || usedBy.length > 0} onClick={remove} title={usedBy.length ? "Used by a scenario: change those steps first" : "Delete contact"}>
              <Trash size={15} aria-hidden="true" />
            </button>
          )}
        </div>
      </div>
      <div className="dz-editor-body">
        <Problems errors={problems} />
        {(usedIn.length > 0 || usedBy.length > 0) && (
          <div className="dz-facts">
            {usedIn.length > 0 && <span>Built-in scenarios: {usedIn.map((b) => b.label).join(", ")}</span>}
            {usedBy.length > 0 && <span>Your scenarios: {usedBy.map((s) => s.name).join(", ")}</span>}
          </div>
        )}
        <div className="dz-form">
          <div className="dz-row">
            <Field label="Name">
              <TextInput value={draft.name} onChange={set("name")} placeholder="Tariq Hassan" maxLength={80} />
            </Field>
            <Field label="Role">
              <TextInput value={draft.role} onChange={set("role")} placeholder="Chauffeur" maxLength={80} />
            </Field>
          </div>
          <div className="dz-row">
            <Field label="Organisation" hint="Leave the hotel's name for staff; a partner company for outside contacts.">
              <TextInput value={draft.organisation} onChange={set("organisation")} placeholder="Pearl Luxury Limousines" maxLength={100} />
            </Field>
            <Field label="Department">
              <TextInput value={draft.department} onChange={set("department")} placeholder="Optional" maxLength={80} />
            </Field>
          </div>
          <div className="dz-row">
            <Field label="Phone for real calls" hint={'International format. Used when "Real phone rings" is selected.'}>
              <TextInput value={draft.phone} onChange={set("phone")} placeholder="+97455512345" maxLength={24} inputMode="tel" />
            </Field>
            <Field label="Email shown on emails">
              <TextInput value={draft.email} onChange={set("email")} placeholder="dispatch@partner.example" maxLength={254} />
            </Field>
          </div>
          <div className={`dz-field dz-wide dz-answer${draft.answer === "phone" ? " is-live" : ""}`}>
            <span className="dz-label">When an agent calls {draft.name || "this person"}</span>
            <Seg value={draft.answer} onChange={set("answer")} label="Who answers this person's calls" options={ANSWERS} />
            <small className="dz-hint">{answerHint(draft)}</small>
          </div>
          <Field label="Deliver emails to (optional)" hint={`Empty = the demo inbox${demoInbox ? ` (${demoInbox})` : ""} with a note saying who it was for. Set a real address only for people who expect demo emails.`} wide>
            <TextInput value={draft.deliverTo} onChange={set("deliverTo")} placeholder="someone@yourcompany.com" maxLength={254} />
          </Field>
          <div className="dz-block">
            <div className="dz-block-head">
              <Mic size={14} aria-hidden="true" /> Rehearsal stand-in
              <small>How the AI plays this person when "AI stand-ins answer" is selected.</small>
            </div>
            <div className="dz-row">
              <Field label="Who answers the phone" hint="e.g. the dispatcher at a company. Empty = the contact.">
                <TextInput value={draft.standInName} onChange={set("standInName")} placeholder={draft.name || "Name"} maxLength={80} />
              </Field>
              <Field label="Voice">
                <Select value={draft.standInVoice} onChange={set("standInVoice")} options={voiceOptions} />
              </Field>
            </div>
            <Field label="Default behaviour in your scenarios" hint="Used by designed scenarios when a call step does not say how this person answers." wide>
              <TextArea value={draft.persona} onChange={set("persona")} placeholder="A calm, efficient dispatcher who confirms quickly and gives a booking reference." maxLength={1000} rows={3} />
            </Field>
          </div>
        </div>
      </div>
    </section>
  );
}

export default function ContactsPanel({ data, config, readOnly, focus, onFocus }) {
  const [query, setQuery] = useState("");
  const [draftNew, setDraftNew] = useState(false);
  // People only another industry edition's processes use (a pack applied earlier) wait behind a switch, like its scenarios.
  const edition = config?.industry?.id ?? "hospitality";
  const [showOther, setShowOther] = useState(false);
  const otherOnly = useMemo(() => {
    const byId = new Map(data.scenarios.map((s) => [s.id, s]));
    const elsewhere = (id) => Boolean(byId.get(id)?.industry) && byId.get(id).industry !== edition;
    return new Set(data.contacts.filter((c) => !c.builtIn && c.usedBy?.length > 0 && c.usedBy.every(elsewhere)).map((c) => c.key));
  }, [data.contacts, data.scenarios, edition]);
  const selectedKey = draftNew ? null : (focus && data.contacts.some((c) => c.key === focus) ? focus : (data.contacts.find((c) => !otherOnly.has(c.key)) ?? data.contacts[0])?.key);
  const contact = draftNew ? EMPTY : data.contacts.find((c) => c.key === selectedKey);
  const list = useMemo(() => {
    const q = query.trim().toLowerCase();
    const outside = (c) => (c.organisation && c.organisation !== config.hotelName ? 0 : 1);
    return data.contacts
      .filter((c) => (q ? [c.name, c.role, c.organisation, c.phone].some((v) => v?.toLowerCase().includes(q)) : showOther || !otherOnly.has(c.key) || c.key === selectedKey))
      .sort((a, b) => outside(a) - outside(b) || a.name.localeCompare(b.name));
  }, [data.contacts, query, config.hotelName, showOther, otherOnly, selectedKey]);

  return (
    <div className="dz-contacts">
      <aside className="panel dz-list" aria-label="Contacts">
        <header className="panel-head">
          <BookUser size={16} aria-hidden="true" /> Whom the agents call
          <button type="button" className="btn-small" disabled={readOnly} onClick={() => setDraftNew(true)}>
            <Plus size={13} aria-hidden="true" /> New
          </button>
        </header>
        <label className="dz-search">
          <Search size={14} aria-hidden="true" />
          <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search name, role, company or phone" aria-label="Search contacts" />
        </label>
        <ol className="dz-items">
          {draftNew && (
            <li>
              <button type="button" className="dz-item is-selected">
                <span className="dz-item-icon tone-green">
                  <Plus size={15} aria-hidden="true" />
                </span>
                <span className="dz-item-text">
                  <strong>New contact</strong>
                  <small>Not saved yet</small>
                </span>
              </button>
            </li>
          )}
          {list.map((c) => {
            const partner = c.organisation && c.organisation !== config.hotelName;
            return (
              <li key={c.key}>
                <button
                  type="button"
                  className={`dz-item${!draftNew && c.key === selectedKey ? " is-selected" : ""}`}
                  onClick={() => {
                    setDraftNew(false);
                    onFocus(c.key);
                  }}
                >
                  <span className={`dz-item-icon ${partner ? "tone-teal" : "tone-amber"}`}>{partner ? <Building size={15} aria-hidden="true" /> : <UserRound size={15} aria-hidden="true" />}</span>
                  <span className="dz-item-text">
                    <strong>{c.name}</strong>
                    <small>
                      {c.role}
                      {partner ? ` · ${c.organisation}` : ""}
                    </small>
                    <small className="dz-item-phone">
                      <Phone size={11} aria-hidden="true" /> {c.phone ? formatPhone(c.phone) : "no phone"}
                      {c.answer === "phone" && <em className="dz-live"> · always real phone</em>}
                      {c.answer === "ai" && <em> · always AI</em>}
                      {!c.builtIn && <em> · yours</em>}
                    </small>
                  </span>
                </button>
              </li>
            );
          })}
          {otherOnly.size > 0 && !query.trim() && (
            <li>
              <button type="button" className="link-button dz-other-editions" onClick={() => setShowOther(!showOther)} aria-pressed={showOther}>
                {showOther ? "Hide" : "Show"} {otherOnly.size} {otherOnly.size === 1 ? "contact" : "contacts"} of other industry editions
              </button>
            </li>
          )}
        </ol>
      </aside>
      {contact && (
        <ContactEditor
          key={contact.key ?? "new"}
          contact={contact}
          data={data}
          demoInbox={config.email?.demoInbox}
          readOnly={readOnly}
          onSaved={(key) => {
            setDraftNew(false);
            onFocus(key);
          }}
          onDeleted={() => onFocus(null)}
        />
      )}
      <aside className="panel dz-side dz-help" aria-label="How contacts are used">
        <header className="panel-head">
          <BookUser size={16} aria-hidden="true" /> How contacts are used
        </header>
        <div className="dz-help-body">
          <p>
            <strong>Built-in scenarios</strong> call these people by role; <strong>your scenarios</strong> can call, email or add any of them to a live call.
          </p>
          <p>
            <strong>Take one role yourself</strong>: set <em>When an agent calls</em> to <em>Always real phone</em> with your mobile.
          </p>
        </div>
      </aside>
    </div>
  );
}
