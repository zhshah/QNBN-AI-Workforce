import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { BedDouble, ContactRound, Database, ExternalLink, LoaderCircle, Mail, Mic, PencilLine, Phone, Plane, Plus, Radar, RotateCcw, Save, Search, Sparkles, Trash, UserPlus, UserRound, UsersRound } from "lucide-react";
import { api } from "../../api.js";
import { formatPhone, shortDate, stayLabel } from "../../format.js";
import { say } from "../../vocab.js";
import { can, useAccess } from "../access/accessStore.js";
import { CustomerRecord, useCustomerRecord } from "../crm/CrmCustomers.jsx";
import { day, num } from "../crm/crmKit.jsx";
import { agentOf } from "../team.js";
import { Field, Problems, problemsOf, Seg, Select, TextArea, TextInput } from "./fields.jsx";

const TITLES = ["Mr.", "Ms.", "Mrs.", "Dr."];
const TIERS = ["Member", "Silver", "Gold", "Platinum"];
const STAYS = [
  { value: "Reserved", label: "Arriving", icon: Plane },
  { value: "CheckedIn", label: "In house", icon: BedDouble },
  { value: "CheckedOut", label: "Checked out" },
];
const REHEARSAL = ["voice", "persona", "lateArrival", "overdueCheckout", "chauffeur"];

const addDays = (ymd, days) => {
  const date = new Date(`${ymd}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
};
const range = (from, to) => Array.from({ length: Math.max(0, to - from + 1) }, (_, i) => from + i);
const dayName = (n) => (n === 0 ? "Today" : n === 1 ? "Tomorrow" : n === -1 ? "Yesterday" : n > 0 ? `In ${n} days` : `${-n} days ago`);
const later = (hhmm, minutes) => {
  const [h, m] = hhmm.split(":").map(Number);
  const t = (h * 60 + m + minutes) % 1440;
  return `${String(Math.floor(t / 60)).padStart(2, "0")}:${String(t % 60).padStart(2, "0")}`;
};
// What the booking system accepts for each status: arriving today or later, in house now, or already left.
const checkInDays = (status) => (status === "Reserved" ? range(0, 30) : status === "CheckedIn" ? range(-30, 0).reverse() : range(-30, -1).reverse());
const nightsFor = (status, checkIn) => (status === "CheckedIn" ? [Math.max(1, -checkIn), 30] : status === "CheckedOut" ? [1, Math.max(1, Math.min(30, -checkIn))] : [1, 30]);
const withCurrent = (values, current) => (values.includes(current) ? values : [current, ...values]);

const blank = (config) => ({
  id: null,
  title: "Mr.",
  firstName: "",
  lastName: "",
  nationality: "",
  phone: "",
  email: "",
  deliverEmail: false,
  language: "en",
  tier: "Gold",
  stay: { status: "Reserved", checkIn: 0, nights: 2, roomType: config.roomTypes[0], roomNumber: "", adults: 1, children: 0 },
  arrival: { flight: "", eta: "", confirmed: false, landed: "", pickup: false, pickupTime: "" },
  notes: "",
  preferences: [],
  rehearsal: {},
  crmRef: "",
  fullName: "",
  builtIn: false,
  saved: false,
  usedBy: [],
});
const pick = (c) => ({
  title: c.title,
  firstName: c.firstName,
  lastName: c.lastName,
  nationality: c.nationality,
  phone: c.phone,
  email: c.email,
  deliverEmail: c.deliverEmail,
  language: c.language,
  tier: c.tier,
  stay: { ...c.stay },
  arrival: { ...c.arrival },
  notes: c.notes,
  preferences: c.preferences.join("\n"),
  rehearsal: Object.fromEntries(REHEARSAL.map((key) => [key, c.rehearsal?.[key] ?? ""])),
  crmRef: c.crmRef ?? "",
});
const stayOf = (d) => JSON.stringify([d.stay, d.arrival]);

function Check({ checked, onChange, label, hint, disabled }) {
  return (
    <label className="dz-check">
      <input type="checkbox" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
      <span>
        <strong>{label}</strong>
        {hint && <small>{hint}</small>}
      </span>
    </label>
  );
}

function CustomerEditor({ customer, booking, data, config, team, rules, sqlDown, hint, onSaved, onDeleted, onOpenGuest }) {
  const [draft, setDraft] = useState(() => pick(customer));
  const [baseline, setBaseline] = useState(() => JSON.stringify(pick(customer)));
  const [problems, setProblems] = useState([]);
  const [notice, setNotice] = useState([]);
  const [busy, setBusy] = useState(false);
  const dirty = JSON.stringify(draft) !== baseline;
  // The stay is only written to the booking when it changed here, so a new phone number never undoes a mission's work.
  const stayChanged = !customer.id || stayOf(draft) !== stayOf(JSON.parse(baseline));
  useEffect(() => {
    if (!dirty) {
      setDraft(pick(customer));
      setBaseline(JSON.stringify(pick(customer)));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [customer]);

  const set = (field) => (value) => setDraft((d) => ({ ...d, [field]: value }));
  const setIn = (group, field) => (value) => setDraft((d) => ({ ...d, [group]: { ...d[group], [field]: value } }));
  const setStay = (patch) =>
    setDraft((d) => {
      const stay = { ...d.stay, ...patch };
      stay.checkIn = stay.status === "Reserved" ? Math.max(0, stay.checkIn) : Math.min(stay.status === "CheckedOut" ? -1 : 0, stay.checkIn);
      const [min, max] = nightsFor(stay.status, stay.checkIn);
      stay.nights = Math.min(max, Math.max(min, stay.nights));
      return { ...d, stay, arrival: stay.status === "Reserved" ? d.arrival : { ...d.arrival, pickup: false } };
    });
  const act = (fn) => async () => {
    setBusy(true);
    setProblems([]);
    setNotice([]);
    try {
      await fn();
    } catch (err) {
      setProblems(problemsOf(err));
    } finally {
      setBusy(false);
    }
  };
  const take = (saved) => {
    setDraft(pick(saved));
    setBaseline(JSON.stringify(pick(saved)));
  };
  const save = act(async () => {
    const { customer: saved, savedIn } = await api.saveCustomer(customer.id, { ...draft, preferences: draft.preferences.split("\n"), applyStay: stayChanged });
    take(saved);
    if (savedIn === "app") setNotice(["Azure SQL is not connected, so this is saved in the app only until it reconnects. Save again once Azure SQL is back."]);
    onSaved(saved.id);
  });
  const reset = act(async () => {
    if (!window.confirm(say(`Put ${customer.fullName} back to the demo data? Your changes to this guest are removed from Azure SQL.`))) return;
    take((await api.resetCustomer(customer.id)).customer);
  });
  const remove = act(async () => {
    if (!window.confirm(say(`Delete ${customer.fullName} and their booking?`))) return;
    await api.deleteCustomer(customer.id);
    onDeleted();
  });

  const today = config.today;
  const s = draft.stay;
  const a = draft.arrival;
  const arriving = s.status === "Reserved";
  const checkIn = addDays(today, s.checkIn);
  const checkOut = addDays(checkIn, s.nights);
  const [minNights, maxNights] = nightsFor(s.status, s.checkIn);
  const named = `${draft.firstName} ${draft.lastName}`.trim();
  const name = named ? `${draft.title} ${named}`.replace(/\s+/g, " ") : "";
  const stay = booking ? stayLabel(booking, today) : null;
  const usedBy = data.scenarios.filter((sc) => customer.usedBy.includes(sc.id));
  const grace = rules?.arrivalGraceMinutes ?? 120;
  const overdueAt = rules ? later(rules.checkout, rules.checkoutGraceMinutes) : "12:30";
  const watch = [];
  if (arriving && s.checkIn === 0)
    watch.push(a.eta ? `Arrives today at ${a.eta}: not checked in by ${later(a.eta, grace)}, the AI watch has ${agentOf(team, "frontoffice")?.name ?? "the front office"} call them about the late arrival.` : "Arrives today: add an arrival time and the AI watch notices when the guest is late.");
  if (s.status === "CheckedIn" && s.checkIn + s.nights === 0) watch.push(`Leaves today: still in the room at ${overdueAt}, the AI watch has ${agentOf(team, "operations")?.name ?? "operations"} call them about the check-out.`);
  const voiceOptions = [{ value: "", label: "Default for the title" }, ...data.voices.map((v) => ({ value: v.id, label: v.label }))];
  const numbers = (values, suffix = "") => values.map((n) => ({ value: String(n), label: `${n}${suffix}` }));

  return (
    <section className="panel dz-editor" aria-label="Customer">
      <div className="dz-editor-head">
        <span className="dz-lead tone-violet">
          <UserRound size={18} aria-hidden="true" />
        </span>
        <h2>{customer.id ? name || customer.fullName : name || "New customer"}</h2>
        {customer.id && (
          <span className="chip chip-muted" title={!customer.builtIn && !customer.saved ? "Not saved in Azure SQL (for example booked by a mission). Save it here to keep it." : undefined}>
            {customer.builtIn ? (customer.saved ? "Demo guest · edited" : "Demo guest") : customer.saved ? "Yours" : "This demo only"}
          </span>
        )}
        {stay && <span className={`chip chip-${stay.tone}`}>{stay.text}</span>}
        {customer.crmRef && (
          <span className="chip chip-info" title={`Made from the CRM booking ${customer.crmRef}: that booking stays in the CRM as it is`}>
            From the CRM
          </span>
        )}
        {dirty && <span className="chip chip-warn">Unsaved changes</span>}
        <div className="dz-editor-actions">
          <button type="button" className="btn-primary" disabled={busy || (!dirty && customer.id)} onClick={save} title={sqlDown ? "Azure SQL is not connected: saves in the app only" : "Save to Azure SQL and the booking system"}>
            {busy ? <LoaderCircle size={15} className="spin" aria-hidden="true" /> : <Save size={15} aria-hidden="true" />} Save
          </button>
          {customer.id && (
            <button type="button" className="btn-secondary" onClick={() => onOpenGuest(customer.id)} title="Open the guest in CRM → Customers 360">
              <ExternalLink size={15} aria-hidden="true" />
            </button>
          )}
          {customer.builtIn && (
            <button type="button" className="btn-secondary" disabled={busy} onClick={reset} title="Back to the demo data">
              <RotateCcw size={15} aria-hidden="true" />
            </button>
          )}
          {customer.id && !customer.builtIn && (
            <button type="button" className="btn-secondary" disabled={busy || usedBy.length > 0} onClick={remove} title={usedBy.length ? "Used by a scenario: choose another guest there first" : "Delete customer"}>
              <Trash size={15} aria-hidden="true" />
            </button>
          )}
        </div>
      </div>
      <div className="dz-editor-body">
        <Problems errors={problems} warnings={notice} />
        {hint && (
          <p className="dz-watch dz-made">
            <Sparkles size={14} aria-hidden="true" /> {hint}
          </p>
        )}
        {watch.map((w) => (
          <p key={w} className="dz-watch">
            <Radar size={14} aria-hidden="true" /> {w}
          </p>
        ))}
        {usedBy.length > 0 && (
          <div className="dz-facts">
            <span>Your scenarios: {usedBy.map((sc) => sc.name).join(", ")}</span>
          </div>
        )}
        <div className="dz-form">
          <div className="dz-row dz-row-name">
            <Field label="Title">
              <Select value={draft.title} onChange={set("title")} options={TITLES.map((t) => ({ value: t, label: t }))} />
            </Field>
            <Field label="First name">
              <TextInput value={draft.firstName} onChange={set("firstName")} placeholder="Noor" maxLength={60} />
            </Field>
            <Field label="Last name">
              <TextInput value={draft.lastName} onChange={set("lastName")} placeholder="Al-Sayed" maxLength={60} />
            </Field>
          </div>
          <div className="dz-row dz-row-3">
            <Field label="Nationality">
              <TextInput value={draft.nationality} onChange={set("nationality")} placeholder="Qatar" maxLength={60} />
            </Field>
            <Field label="Language">
              <Select
                value={draft.language}
                onChange={set("language")}
                options={[
                  { value: "en", label: "English" },
                  { value: "ar", label: "Arabic" },
                ]}
              />
            </Field>
            <Field label="Loyalty tier">
              <Select value={draft.tier} onChange={set("tier")} options={TIERS.map((t) => ({ value: t, label: t }))} />
            </Field>
          </div>

          <div className="dz-block">
            <div className="dz-block-head">
              <Phone size={14} aria-hidden="true" /> How the agents reach them
              <small>Use your own phone and email to show real calls and emails.</small>
            </div>
            <div className="dz-row">
              <Field label="Mobile" hint={'International format. Rings when "Real phone rings" is selected in the Operations center; WhatsApp messages go here too.'}>
                <TextInput value={draft.phone} onChange={set("phone")} placeholder="+97455512345" maxLength={24} inputMode="tel" />
              </Field>
              <Field label="Email">
                <TextInput value={draft.email} onChange={set("email")} placeholder="name@yourcompany.com" maxLength={254} inputMode="email" />
              </Field>
            </div>
            <Check
              checked={draft.deliverEmail}
              onChange={set("deliverEmail")}
              label="Deliver emails to this address"
              hint={draft.deliverEmail ? "The agents' emails to this guest arrive in this mailbox." : `Off: the emails go to the demo inbox${config.email?.demoInbox ? ` (${config.email.demoInbox})` : ""}, marked with who they were for.`}
            />
          </div>

          <div className="dz-block">
            <div className="dz-block-head">
              <BedDouble size={14} aria-hidden="true" /> Stay
              <small>
                {shortDate(checkIn)} to {shortDate(checkOut)} · {s.nights} night{s.nights === 1 ? "" : "s"}
                {s.status === "CheckedIn" && s.checkIn + s.nights === 0 ? " · leaves today" : ""}
              </small>
            </div>
            <Seg value={s.status} onChange={(status) => setStay({ status })} options={STAYS} label="Stay status" />
            <div className="dz-row dz-row-3">
              <Field label={arriving ? "Arrives" : "Checked in"}>
                <Select value={String(s.checkIn)} onChange={(v) => setStay({ checkIn: Number(v) })} options={withCurrent(checkInDays(s.status), s.checkIn).map((n) => ({ value: String(n), label: `${dayName(n)} · ${shortDate(addDays(today, n))}` }))} />
              </Field>
              <Field label="Nights">
                <Select value={String(s.nights)} onChange={(v) => setStay({ nights: Number(v) })} options={numbers(withCurrent(range(minNights, maxNights), s.nights))} />
              </Field>
              <Field label="Room type">
                <Select value={s.roomType} onChange={(roomType) => setStay({ roomType })} options={config.roomTypes.map((t) => ({ value: t, label: t }))} />
              </Field>
            </div>
            <div className="dz-row dz-row-3">
              <Field label="Room number" hint={arriving ? "Given at check-in." : "Empty = one is given."}>
                <TextInput value={arriving ? "" : s.roomNumber} onChange={(roomNumber) => setStay({ roomNumber })} placeholder={arriving ? "At check-in" : "1604"} maxLength={4} inputMode="numeric" disabled={arriving} />
              </Field>
              <Field label="Adults">
                <Select value={String(s.adults)} onChange={(v) => setStay({ adults: Number(v) })} options={numbers(range(1, 6))} />
              </Field>
              <Field label="Children">
                <Select value={String(s.children)} onChange={(v) => setStay({ children: Number(v) })} options={numbers(range(0, 4))} />
              </Field>
            </div>
          </div>

          <div className="dz-block">
            <div className="dz-block-head">
              <Plane size={14} aria-hidden="true" /> Arrival
              <small>{arriving ? "The flight and time the front office expects." : "Kept on the booking for the story."}</small>
            </div>
            <div className="dz-row dz-row-3">
              <Field label="Flight">
                <TextInput value={a.flight} onChange={setIn("arrival", "flight")} placeholder="QR 8 from London" maxLength={60} />
              </Field>
              <Field label="Arrival time" hint="At the hotel.">
                <input type="time" value={a.eta} onChange={(e) => setIn("arrival", "eta")(e.target.value)} aria-label="Arrival time" />
              </Field>
              <Field label="Flight landed at" hint="Optional: landed but not here yet.">
                <input type="time" value={a.landed} onChange={(e) => setIn("arrival", "landed")(e.target.value)} aria-label="Flight landed at" />
              </Field>
            </div>
            <Check checked={a.confirmed} onChange={setIn("arrival", "confirmed")} label="Guest confirmed the arrival time" />
            <Check
              checked={a.pickup}
              disabled={!arriving}
              onChange={setIn("arrival", "pickup")}
              label={`Chauffeur pickup booked${config.transport?.vendorName ? ` with ${config.transport.vendorName}` : ""}`}
              hint={arriving ? "The late-arrival call can move it or add the chauffeur to the live call." : "For arriving guests."}
            />
            {a.pickup && (
              <div className="dz-row dz-nested">
                <Field label="Pickup time" hint="Empty = the arrival time.">
                  <input type="time" value={a.pickupTime} onChange={(e) => setIn("arrival", "pickupTime")(e.target.value)} aria-label="Pickup time" />
                </Field>
              </div>
            )}
          </div>

          <div className="dz-row">
            <Field label="Notes the agents see">
              <TextArea value={draft.notes} onChange={set("notes")} placeholder="CTO of a Munich engineering firm on a first visit; celebrating a product launch." maxLength={300} rows={3} />
            </Field>
            <Field label="Preferences" hint="One per line.">
              <TextArea value={draft.preferences} onChange={set("preferences")} placeholder={"High floor\nSparkling water"} maxLength={800} rows={3} />
            </Field>
          </div>

          <div className="dz-block">
            <div className="dz-block-head">
              <Mic size={14} aria-hidden="true" /> Rehearsal stand-in
              <small>How the AI plays this guest when "AI stand-ins answer" is selected. Empty = the usual demo answer.</small>
            </div>
            <div className="dz-row">
              <Field label="Voice">
                <Select value={draft.rehearsal.voice} onChange={setIn("rehearsal", "voice")} options={voiceOptions} />
              </Field>
            </div>
            <Field label="In your scenarios" hint="When a call step does not say how the guest answers." wide>
              <TextArea value={draft.rehearsal.persona} onChange={setIn("rehearsal", "persona")} placeholder="A busy executive: friendly, brief, asks for confirmations by email." maxLength={800} rows={2} />
            </Field>
            <div className="dz-row">
              <Field label="When the front office calls about a late arrival">
                <TextArea value={draft.rehearsal.lateArrival} onChange={setIn("rehearsal", "lateArrival")} placeholder="Still coming: the flight was delayed; you will arrive at about 18:00." maxLength={800} rows={3} />
              </Field>
              <Field label="When operations calls about the check-out">
                <TextArea value={draft.rehearsal.overdueCheckout} onChange={setIn("rehearsal", "overdueCheckout")} placeholder="Apologise and ask to stay until 2 PM." maxLength={800} rows={3} />
              </Field>
            </div>
            <Field label="The chauffeur, if added to the late-arrival call" hint="With a pickup booked." wide>
              <TextArea value={draft.rehearsal.chauffeur} onChange={setIn("rehearsal", "chauffeur")} placeholder="You are at the arrivals hall holding a name sign; offer to come to the guest." maxLength={800} rows={2} />
            </Field>
          </div>
        </div>
      </div>
    </section>
  );
}

const FILTERS = [
  { value: "all", label: "All customers" },
  { value: "demo", label: "In your demo" },
  { value: "Reserved", label: "Arriving" },
  { value: "CheckedIn", label: "In house" },
  { value: "CheckedOut", label: "Checked out" },
  { value: "NoShow", label: "No-shows" },
  { value: "Cancelled", label: "Cancelled" },
];
const STATUS_TONE = { Reserved: "info", CheckedIn: "ok", CheckedOut: "muted", NoShow: "bad", Cancelled: "warn" };
const STATUS_LABEL = { Reserved: "Arriving", CheckedIn: "In house", CheckedOut: "Checked out", NoShow: "No-show", Cancelled: "Cancelled" };
const PAGE = 50;

/** "today", "tomorrow" or the date ("03 Nov"). */
const relDay = (date, today) => (date === today ? "today" : date === addDays(today, 1) ? "tomorrow" : day(date));

/** Where a CRM guest's stay is, in a few words. */
function stayText(row, today) {
  if (row.status === "CheckedIn") return `In house${row.roomNumber ? ` · room ${row.roomNumber}` : ""}`;
  if (row.status === "Reserved") return `Arriving ${relDay(row.arrival, today)}`;
  if (row.status === "CheckedOut") return `Checked out ${relDay(row.departure, today)}`;
  if (row.status === "NoShow") return `No-show · ${day(row.arrival)}`;
  if (row.status === "Cancelled") return `Cancelled · was ${day(row.arrival)}`;
  return row.status ?? "";
}

/** Every guest in the CRM, a page at a time: the server reads Dynamics 365 (else the hotel's reservation ledger). */
function useDirectory(search, status, enabled) {
  const [state, setState] = useState({ key: null, rows: [], meta: null, next: null, loading: enabled, error: null, expired: false });
  const seq = useRef(0);
  const key = JSON.stringify([search, status]);
  const fetchPage = useCallback(
    (page) => {
      const id = ++seq.current;
      setState((s) => (page ? { ...s, loading: true, error: null, expired: false } : { key, rows: [], meta: s.key === key ? s.meta : null, next: null, loading: true, error: null, expired: false }));
      api.crmGuests({ search: search || undefined, status: status || undefined, page: page || undefined, top: PAGE }).then(
        (r) => {
          if (id === seq.current) setState((s) => ({ key, rows: page ? [...s.rows, ...r.rows] : r.rows, meta: r, next: r.next, loading: false, error: null, expired: false }));
        },
        (error) => {
          // A page of Dynamics 365 is kept 10 minutes: after that the list starts again from the top.
          if (id === seq.current) setState((s) => ({ ...s, loading: false, error: error.message, expired: error.status === 410 }));
        },
      );
    },
    [key, search, status],
  );
  useEffect(() => {
    if (enabled) fetchPage(null);
  }, [enabled, fetchPage]);
  return {
    ...state,
    more: () => state.next && !state.loading && fetchPage(state.next),
    retry: () => fetchPage(state.rows.length && !state.expired ? state.next : null),
    // A guest just made a demo guest: their row says so without reading the list again.
    mark: (ref, demoId) => setState((s) => ({ ...s, rows: s.rows.map((r) => (r.ref === ref ? { ...r, demoId } : r)) })),
  };
}

/** The end of the CRM list: the next page loads as it scrolls into view (or on the button), unless the last one failed. */
function MoreRows({ shown, bookings, hasMore, loading, error, expired, onMore, onRetry }) {
  const ref = useRef(null);
  const onMoreRef = useRef(onMore);
  onMoreRef.current = onMore;
  const auto = hasMore && !error;
  // Observed again after every page, so a list that still ends in view keeps loading.
  useEffect(() => {
    const element = ref.current;
    if (!element || !auto) return undefined;
    const observer = new IntersectionObserver(([entry]) => entry.isIntersecting && onMoreRef.current(), { root: element.closest(".dz-list"), rootMargin: "240px 0px" });
    observer.observe(element);
    return () => observer.disconnect();
  }, [auto, shown]);
  return (
    <div ref={ref} className="dz-more">
      {error ? (
        <>
          <span className="dz-more-error">{expired ? "This list is more than 10 minutes old: load it again to read the CRM's latest." : error}</span>
          <button type="button" className="btn-small" onClick={onRetry}>
            {expired ? "Load the list again" : "Try again"}
          </button>
        </>
      ) : loading ? (
        <span>
          <LoaderCircle size={13} className="spin" aria-hidden="true" /> Reading the CRM…
        </span>
      ) : hasMore ? (
        <button type="button" className="btn-small" onClick={onMore}>
          Show {PAGE} more
        </button>
      ) : null}
      {shown > 0 && bookings != null && (
        <small>
          {num(shown)} of {num(bookings)} booking{bookings === 1 ? "" : "s"}
        </small>
      )}
    </div>
  );
}

/** A guest in the CRM, read live (never edited here); any of them can be made a demo guest the agents can reach. */
function CrmGuestPanel({ row, source, guests, enabled, making, problems, onMake, onOpenDemo, onOpenConversation }) {
  const record = useCustomerRecord({ ref: row.ref, name: row.name }, enabled);
  const fromDynamics = source === "dynamics";
  return (
    <section className="panel dz-editor dz-crm-guest crm-scope" aria-label="Customer in the CRM">
      <div className="dz-editor-head">
        <span className="dz-lead tone-blue">
          <ContactRound size={18} aria-hidden="true" />
        </span>
        <h2>{record.name}</h2>
        <span className="chip chip-muted">{fromDynamics ? "Dynamics 365" : "Reservation ledger"}</span>
        {row.status && <span className={`chip chip-${STATUS_TONE[row.status] ?? "muted"}`}>{STATUS_LABEL[row.status] ?? row.status}</span>}
        <div className="dz-editor-actions">
          {row.demoId ? (
            <button type="button" className="btn-primary" onClick={() => onOpenDemo(row.demoId)} title="Edit this guest in your demo">
              <PencilLine size={15} aria-hidden="true" /> Open the demo guest
            </button>
          ) : (
            <button type="button" className="btn-primary" disabled={making} onClick={onMake} title="Copy this guest into your demo, with your demo phone, so the agents can reach them" data-perm="designer.processes">
              {making ? <LoaderCircle size={15} className="spin" aria-hidden="true" /> : <UserPlus size={15} aria-hidden="true" />} Make a demo guest
            </button>
          )}
          {row.url && (
            <a className="btn-secondary" href={row.url} target="_blank" rel="noreferrer" title="Open the booking in Dynamics 365" aria-label="Open the booking in Dynamics 365">
              <ExternalLink size={15} aria-hidden="true" />
            </a>
          )}
        </div>
      </div>
      <div className="dz-editor-body">
        <Problems errors={problems} />
        <p className="dz-crm-note">
          <Database size={14} aria-hidden="true" />
          <span>
            {fromDynamics ? "A guest in Dynamics 365 Customer Service, the hotel's CRM: read live here, never changed by the Designer." : "A guest in the hotel's reservation ledger (Dynamics 365 isn't connected here): read here, never changed by the Designer."}{" "}
            {row.demoId ? "This guest is in your demo: open them to change how the agents reach them." : "To use them in your scenarios, make them a demo guest: their name, language, tier, email and stay are copied into a demo guest whose phone and email you choose."}
          </span>
        </p>
        <CustomerRecord record={record} guests={guests} enabled={enabled} onOpenGuest={null} onOpenConversation={onOpenConversation} />
      </div>
    </section>
  );
}

/**
 * Designer → Customers: every guest in the CRM (Dynamics 365, read live; the hotel's reservation ledger without it) and
 * the demo guests among them, the ones the agents can reach in a demo. Presenters edit the demo guests, add their own
 * (with their own phone and email) or make any CRM guest a demo guest.
 */
export default function CustomersPanel({ data, config, team, guests, rules, sqlDown, focus, onFocus, onOpenGuest, onOpenConversation, onReload }) {
  useAccess();
  // The CRM's guests follow the CRM permission, as the CRM tab does; the demo guests are the Designer's own.
  const seesCrm = can("view.crm");
  const [query, setQuery] = useState("");
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState("all");
  const [crmPick, setCrmPick] = useState(null);
  const [making, setMaking] = useState(false);
  const [makeProblems, setMakeProblems] = useState([]);
  const [made, setMade] = useState(null);
  const enabled = Boolean(config.dynamics?.enabled);
  const status = filter === "all" || filter === "demo" ? "" : filter;
  const directory = useDirectory(search, status, filter !== "demo" && seesCrm);
  const draftNew = focus === "new";
  const selectedId = draftNew ? null : data.customers.some((c) => c.id === focus) ? focus : data.customers[0]?.id;
  const customer = draftNew ? blank(config) : data.customers.find((c) => c.id === selectedId);
  const bookingOf = (id) => guests.find((g) => g.id === id)?.booking ?? null;
  const list = useMemo(() => {
    const q = query.trim().toLowerCase();
    return data.customers
      .filter((c) => !status || c.bookingStatus === status)
      .filter((c) => !q || [c.fullName, c.phone, c.email, c.stay.roomNumber, c.id, c.crmRef].some((v) => typeof v === "string" && v.toLowerCase().includes(q)))
      .sort((x, y) => Number(x.builtIn) - Number(y.builtIn) || (x.builtIn ? x.fullName.localeCompare(y.fullName) : y.id.localeCompare(x.id)));
  }, [data.customers, query, status]);
  const inbox = config.email?.demoInbox;
  const meta = directory.meta;
  const inDynamics = meta?.source === "dynamics";
  const filtered = Boolean(search || status);

  // The search box asks the CRM once typing pauses.
  useEffect(() => {
    const next = query.trim();
    if (next === search) return undefined;
    const timer = setTimeout(() => setSearch(next), 300);
    return () => clearTimeout(timer);
  }, [query, search]);
  // Another tab (a scenario's "Edit", a saved customer) chose a demo guest: the editor shows it.
  useEffect(() => {
    setCrmPick(null);
  }, [focus]);

  const openDemo = (id) => {
    setCrmPick(null);
    onFocus(id);
  };
  const pickCrm = (row) => {
    if (row.demoId) return openDemo(row.demoId);
    setMakeProblems([]);
    setCrmPick(row);
  };
  const makeDemo = async () => {
    const row = crmPick;
    setMaking(true);
    setMakeProblems([]);
    try {
      const result = await api.demoGuestFromCrm(row.ref);
      const id = result.customer?.id;
      if (!id) throw new Error("The demo guest could not be read back: open Customers again");
      directory.mark(row.ref, id);
      await onReload?.();
      setMade({
        id,
        text: result.existing
          ? `${result.customer.fullName} was already in your demo.`
          : `Made from ${row.name}'s booking ${row.ref} in the CRM. Put your own mobile and email under "How the agents reach them" so the calls and emails reach you, then save.${result.savedIn === "app" ? " Azure SQL is not connected, so this demo guest is kept in the app only until it reconnects." : ""}`,
      });
      openDemo(id);
    } catch (err) {
      setMakeProblems(problemsOf(err));
    } finally {
      setMaking(false);
    }
  };

  const showCrm = filter !== "demo" && seesCrm;
  const crmLabel = inDynamics ? "In Dynamics 365" : meta ? "In the reservation ledger" : "In the CRM";
  const summary = !seesCrm
    ? `${num(list.length)} in your demo`
    : meta
      ? `${num(data.customers.length)} in your demo · ${num(meta.guests ?? meta.total)} ${filtered ? "matching" : "guests"} in ${inDynamics ? "Dynamics 365" : "the reservation ledger"}`
      : `${num(data.customers.length)} in your demo · reading the CRM…`;

  return (
    <div className="dz-contacts dz-customers">
      <aside className="panel dz-list dz-people" aria-label="Customers">
        <header className="panel-head">
          <UsersRound size={16} aria-hidden="true" /> Customers
          <button type="button" className="btn-small" onClick={() => openDemo("new")}>
            <Plus size={13} aria-hidden="true" /> New
          </button>
        </header>
        <p className="dz-people-sum">{filter === "demo" ? `${num(list.length)} in your demo` : summary}</p>
        <label className="dz-search">
          <Search size={14} aria-hidden="true" />
          <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search name, booking, email or room" aria-label="Search customers" maxLength={60} />
        </label>
        <label className="dz-people-filter">
          <span>Show</span>
          <Select value={filter} onChange={setFilter} options={FILTERS} aria-label="Which customers" />
        </label>
        <h3 className="dz-group">
          <span>In your demo</span>
          <em>{num(list.length)}</em>
        </h3>
        <ol className="dz-items">
          {draftNew && (
            <li>
              <button type="button" className="dz-item is-selected">
                <span className="dz-item-icon tone-green">
                  <Plus size={15} aria-hidden="true" />
                </span>
                <span className="dz-item-text">
                  <strong>New customer</strong>
                  <small>Not saved yet</small>
                </span>
              </button>
            </li>
          )}
          {list.map((c) => {
            const booking = bookingOf(c.id);
            const stay = booking ? stayLabel(booking, config.today) : null;
            return (
              <li key={c.id}>
                <button type="button" className={`dz-item${!draftNew && !crmPick && c.id === selectedId ? " is-selected" : ""}${c.builtIn ? " dz-item-builtin" : ""}`} onClick={() => openDemo(c.id)}>
                  <span className={`dz-item-icon ${c.builtIn ? "tone-blue" : "tone-violet"}`}>
                    <UserRound size={15} aria-hidden="true" />
                  </span>
                  <span className="dz-item-text">
                    <strong>{c.fullName}</strong>
                    <small>
                      {stay?.text ?? c.bookingStatus}
                      {booking?.roomNumber ? ` · room ${booking.roomNumber}` : ""}
                    </small>
                    <small className="dz-item-phone">
                      <Phone size={11} aria-hidden="true" /> {formatPhone(c.phone)}
                      {c.deliverEmail && (
                        <>
                          {" "}
                          · <Mail size={11} aria-hidden="true" /> real email
                        </>
                      )}
                      {c.builtIn ? c.saved && <em> · edited</em> : <em> · {c.crmRef ? "from the CRM" : c.saved ? "yours" : "this demo only"}</em>}
                    </small>
                  </span>
                </button>
              </li>
            );
          })}
          {!list.length && !draftNew && <li className="dz-empty">{filtered ? "No demo guest matches." : "No demo guests yet."}</li>}
        </ol>
        {!seesCrm && filter !== "demo" && <p className="dz-group-note">Your role does not include the CRM (Dynamics 365), so only the demo guests show here.</p>}
        {showCrm && (
          <>
            <h3 className="dz-group" title={inDynamics ? "Every guest with a booking in the GuestBooking table of Dynamics 365 Customer Service, read live" : undefined}>
              <span>{crmLabel}</span>
              {meta?.guests != null && <em>{num(meta.guests)}</em>}
            </h3>
            {meta?.note && <p className="dz-group-note">{meta.note}: the hotel's reservation ledger instead.</p>}
            <ol className="dz-items">
              {directory.rows.map((row) => (
                <li key={row.ref}>
                  <button type="button" className={`dz-item${crmPick?.ref === row.ref ? " is-selected" : ""}`} onClick={() => pickCrm(row)} title={row.demoId ? "In your demo: open the demo guest" : `${row.ref} · open the guest's record`}>
                    <span className={`dz-item-icon ${row.demoId ? "tone-blue" : "tone-slate"}`}>{row.demoId ? <UserRound size={15} aria-hidden="true" /> : <ContactRound size={15} aria-hidden="true" />}</span>
                    <span className="dz-item-text">
                      <strong>{row.name ?? row.ref}</strong>
                      <small>
                        {stayText(row, config.today)}
                        {row.roomType ? ` · ${row.roomType}` : ""}
                      </small>
                      <small className="dz-item-phone">
                        {row.ref}
                        {row.tier ? ` · ${row.tier}` : ""}
                        {row.nationality ? ` · ${row.nationality}` : ""}
                        {row.demoId && <em> · in your demo</em>}
                      </small>
                    </span>
                  </button>
                </li>
              ))}
              {!directory.rows.length && !directory.loading && !directory.error && <li className="dz-empty">{filtered ? "No guest in the CRM matches." : "No guests in the CRM."}</li>}
            </ol>
            <MoreRows shown={directory.rows.length} bookings={meta?.total ?? null} hasMore={Boolean(directory.next)} loading={directory.loading} error={directory.error} expired={directory.expired} onMore={directory.more} onRetry={directory.retry} />
          </>
        )}
      </aside>
      {crmPick ? (
        <CrmGuestPanel key={crmPick.ref} row={crmPick} source={meta?.source} guests={guests} enabled={enabled} making={making} problems={makeProblems} onMake={makeDemo} onOpenDemo={openDemo} onOpenConversation={onOpenConversation} />
      ) : (
        customer && (
          <CustomerEditor
            key={customer.id ?? "new"}
            customer={customer}
            booking={customer.id ? bookingOf(customer.id) : null}
            data={data}
            config={config}
            team={team}
            rules={rules}
            sqlDown={sqlDown}
            hint={made && made.id === customer.id ? made.text : null}
            onSaved={onFocus}
            onDeleted={() => onFocus(null)}
            onOpenGuest={onOpenGuest}
          />
        )
      )}
      <aside className="panel dz-side dz-help" aria-label="How customers are used">
        <header className="panel-head">
          <UsersRound size={16} aria-hidden="true" /> Customers and your demo
        </header>
        <div className="dz-help-body">
          <p>
            <strong>Every guest in the CRM</strong> is listed here{inDynamics && meta && !filtered ? `: ${num(meta.guests)} guests with ${num(meta.total)} bookings in Dynamics 365 Customer Service` : ""}, read live from the system of record{seesCrm ? "" : " (for roles that can see the CRM)"}. The Designer never changes them.
          </p>
          <p>
            <strong>Demo guests</strong> are the customers the agents can reach in a demo: you choose their mobile, email, stay and how the AI stand-in answers. Edit the built-in ones, add your own with New, or open any CRM guest and choose Make a demo guest.
          </p>
          <p>
            <strong>Use them in a scenario</strong>: under Scenarios, pick the customer in "About". The agents call, email and WhatsApp them and fill {"{guest}"}, {"{room}"} and the other placeholders from the booking.
          </p>
          <p>
            <strong>Or let the AI watch find them</strong>: arriving today with an arrival time, a late arrival starts a mission; in house and leaving today, an overdue check-out does.
          </p>
          <p>
            <strong>Rehearse or go live</strong>: in the Operations center, "AI stand-ins answer" has an AI play the customer as written under Rehearsal stand-in; "Real phone rings" dials the mobile over Azure Communication Services.
          </p>
          <p>
            <strong>Emails</strong> go to the demo inbox{inbox ? ` (${inbox})` : ""} unless "Deliver emails to this address" is ticked.
          </p>
          <p>
            Your <strong>demo guests and edits</strong> stay: each new day they come back with the stay you designed, moved to that day.{sqlDown ? " Azure SQL is not connected: saves stay in the app until it reconnects." : ""}
          </p>
        </div>
      </aside>
    </div>
  );
}
