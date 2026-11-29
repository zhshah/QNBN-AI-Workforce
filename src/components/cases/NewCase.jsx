import { useId, useMemo, useState } from "react";
import { BriefcaseBusiness, LoaderCircle, Plus } from "lucide-react";
import { casesApi } from "./casesApi.js";
import { Field, fromInput, KIND, Modal, ownerOptions, OwnerSelect, PRIORITY, toast, zoneLabel } from "./casesKit.jsx";

/** A case opened by hand: what, which kind, how urgent, for which customer, by when, and who owns it. */
export default function NewCase({ team, me, organisation, cases, onClose, onCreated }) {
  const id = useId();
  const [title, setTitle] = useState("");
  const [kind, setKind] = useState("request");
  const [priority, setPriority] = useState("normal");
  const [customer, setCustomer] = useState("");
  const [due, setDue] = useState("");
  const owners = useMemo(() => ownerOptions(team, me, organisation), [team, me, organisation]);
  const [owner, setOwner] = useState(owners[0]?.value ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const known = useMemo(() => [...new Map(cases.filter((c) => c.customer?.name).map((c) => [c.customer.name.toLowerCase(), c.customer])).values()].sort((a, b) => a.name.localeCompare(b.name)), [cases]);

  const submit = async () => {
    if (!title.trim()) return setError("Say what has to be done.");
    setBusy(true);
    setError(null);
    try {
      const name = customer.trim();
      const match = known.find((c) => c.name.toLowerCase() === name.toLowerCase());
      const { case: created } = await casesApi.create({
        title: title.trim(),
        kind,
        priority,
        customer: name ? (match ?? { name }) : null,
        dueAt: due ? fromInput(due) : null,
        owner: owners.find((o) => o.value === owner)?.owner ?? undefined,
      });
      toast(`Opened ${created.id}`);
      onCreated(created);
    } catch (e) {
      if (!e.denied) setError(e.message);
      setBusy(false);
    }
  };

  return (
    <Modal
      title="New case"
      sub="One end-to-end job: everyone who owes something, by when, and the outcome checked before it closes."
      icon={BriefcaseBusiness}
      onClose={onClose}
      busy={busy}
      onSubmit={submit}
      footer={
        <>
          {error && (
            <p className="cas-form-error" role="alert">
              {error}
            </p>
          )}
          <button type="button" className="btn-secondary" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button type="submit" className="btn-primary" disabled={busy || !title.trim()} data-perm="missions.start">
            {busy ? <LoaderCircle size={15} className="spin" aria-hidden="true" /> : <Plus size={15} aria-hidden="true" />} Open the case
          </button>
        </>
      }
    >
      <div className="cas-form">
        <Field label="What has to be done" wide>
          <input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={160} placeholder="Ooredoo: 12 new 5G tower links in Lusail by January" required />
        </Field>
        <Field label="Kind">
          <select value={kind} onChange={(e) => setKind(e.target.value)}>
            {Object.entries(KIND).map(([key, k]) => (
              <option key={key} value={key}>
                {k.label}
              </option>
            ))}
          </select>
        </Field>
        <div className="cas-field">
          <span id={`${id}-prio`}>Priority</span>
          <div className="cas-seg is-fill" role="radiogroup" aria-labelledby={`${id}-prio`}>
            {Object.entries(PRIORITY).map(([key, p]) => (
              <button key={key} type="button" role="radio" aria-checked={priority === key} className={`is-${key}`} onClick={() => setPriority(key)}>
                {p.label}
              </button>
            ))}
          </div>
        </div>
        <Field label="Customer" optional>
          <input value={customer} onChange={(e) => setCustomer(e.target.value)} list={`${id}-customers`} maxLength={120} placeholder="Ooredoo" />
          <datalist id={`${id}-customers`}>
            {known.map((c) => (
              <option key={c.name} value={c.name} />
            ))}
          </datalist>
        </Field>
        <Field label="Due" optional hint={zoneLabel()}>
          <input type="datetime-local" value={due} onChange={(e) => setDue(e.target.value)} />
        </Field>
        <Field label="Owner" wide hint="The owner answers for the outcome; the AI agents chase and update the parties either way.">
          <OwnerSelect options={owners} value={owner} onChange={setOwner} />
        </Field>
      </div>
    </Modal>
  );
}
