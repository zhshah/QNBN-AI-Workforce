import { useEffect, useMemo, useState } from "react";
import { Info, Plus, Trash2 } from "lucide-react";
import { apiRequest } from "../../../api.js";
import { SettingField } from "../SettingsForm.jsx";
import "./process.intake.css";

/**
 * Admin › Processes › New orders (server/order-intake.js "process.intake"): where new orders come from (a Dynamics 365
 * list and which of its records are new orders; the operators' BSS through TMF622), the Designer process each one runs,
 * what happens to one that cannot start, and what is written back to Dynamics 365 at each step. The lists, processes and
 * people come from the server; without them the fields are plain text.
 */

const VALUELESS = new Set(["is_empty", "not_empty", "passed", "is_true", "is_false"]);

function Section({ title, hint, children }) {
  return (
    <section className="pin-section">
      <header>
        <h4>{title}</h4>
        {hint && <p>{hint}</p>}
      </header>
      {children}
    </section>
  );
}

function Pick({ label, value, options, onChange, disabled, hint }) {
  return (
    <label className="adm-field pin-pick">
      <span className="pin-label">{label}</span>
      <select className="set-select" value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)}>
        {options.map((o) => (
          <option key={o.value} value={o.value} disabled={o.disabled}>
            {o.label}
          </option>
        ))}
      </select>
      {hint && <small>{hint}</small>}
    </label>
  );
}

/** The conditions that make a record of the list a new order: a field, how it is checked, the value. */
function Conditions({ source, rows, operators, onChange, disabled }) {
  const fields = source?.fields ?? [];
  const fieldOf = (key) => fields.find((f) => f.key === key) ?? null;
  const set = (i, patch) => onChange(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  return (
    <div className="pin-conditions">
      {rows.length === 0 && <p className="pin-muted">No condition: every record of {source?.label ?? "the list"} counts as a new order.</p>}
      {rows.map((r, i) => {
        const f = fieldOf(r.field);
        const ops = f?.operators ?? Object.keys(operators);
        return (
          <div key={i} className="pin-condition">
            <span className="pin-when">{i === 0 ? "Where" : "and"}</span>
            {fields.length ? (
              <select className="set-select" aria-label="Field" value={r.field} disabled={disabled} onChange={(e) => set(i, { field: e.target.value, op: fieldOf(e.target.value)?.operators?.[0] ?? r.op, value: "" })}>
                {!f && <option value={r.field}>{r.field || "Choose a field"}</option>}
                {fields.map((x) => (
                  <option key={x.key} value={x.key}>
                    {x.label}
                  </option>
                ))}
              </select>
            ) : (
              <input aria-label="Field" value={r.field} disabled={disabled} onChange={(e) => set(i, { field: e.target.value })} />
            )}
            <select className="set-select" aria-label="Condition" value={r.op} disabled={disabled} onChange={(e) => set(i, { op: e.target.value, value: VALUELESS.has(e.target.value) ? "" : r.value })}>
              {!ops.includes(r.op) && <option value={r.op}>{operators[r.op] ?? r.op}</option>}
              {ops.map((o) => (
                <option key={o} value={o}>
                  {operators[o] ?? o}
                </option>
              ))}
            </select>
            {VALUELESS.has(r.op) ? <span /> : <input aria-label="Value" value={r.value} maxLength={100} disabled={disabled} placeholder={["within_next", "within_last"].includes(r.op) ? "days" : "value"} onChange={(e) => set(i, { value: e.target.value })} />}
            {!disabled && (
              <button type="button" className="pin-icon" aria-label="Remove the condition" onClick={() => onChange(rows.filter((_r, j) => j !== i))}>
                <Trash2 size={13} aria-hidden="true" />
              </button>
            )}
          </div>
        );
      })}
      {!disabled && rows.length < 8 && (
        <button type="button" className="btn-small pin-add" onClick={() => onChange([...rows, { field: fields[0]?.key ?? "", op: fields[0]?.operators?.[0] ?? "equals", value: "" }])}>
          <Plus size={13} aria-hidden="true" /> Add a condition
        </button>
      )}
    </div>
  );
}

export default function NewOrdersEditor({ group, draft, set, disabled }) {
  const [options, setOptions] = useState(null);
  const [error, setError] = useState(null);
  useEffect(() => {
    let alive = true;
    apiRequest("/api/order-intake/options").then(
      (o) => alive && setOptions(o),
      (e) => alive && setError(e.message),
    );
    return () => {
      alive = false;
    };
  }, []);
  const fieldOf = (key) => group.fields.find((f) => f.key === key);
  const generic = (key) => fieldOf(key) && <SettingField key={key} field={fieldOf(key)} value={draft[key]} disabled={disabled} onChange={(v) => set(key, v)} />;
  const source = options?.sources.find((s) => s.key === draft.source) ?? null;
  const operators = options?.operators ?? {};
  const statuses = useMemo(() => group.fields.filter((f) => f.key.startsWith("status") && f.key !== "statusColumn"), [group.fields]);
  const chosen = draft.process ? options?.processes.find((p) => p.id === draft.process) : options?.processes.find((p) => p.readyMade);

  const changeSource = (key) => {
    const next = options?.sources.find((s) => s.key === key);
    set("source", key);
    // Conditions on fields the other list does not have go with it.
    if (next) set("filters", draft.filters.filter((r) => next.fields.some((f) => f.key === r.field)));
  };
  const setPart = (part, field) => set("mapping", draft.mapping.map((m) => (m.part === part ? { ...m, field } : m)));

  return (
    <div className="pin">
      {error && (
        <p className="adm-note">
          <Info size={14} aria-hidden="true" /> The lists, processes and people could not be read ({error}): the fields below take their keys.
        </p>
      )}
      <Section title="Where new orders come from" hint="The platform never places an order itself: QNBN's people place them in Dynamics 365, and operators' BSS send them through the TM Forum Product Ordering API.">
        <div className="set-fields">{generic("fromDynamics")}</div>
        {draft.fromDynamics && (
          <div className="pin-block">
            {options ? (
              <Pick
                label="The Dynamics 365 list"
                value={draft.source}
                disabled={disabled}
                onChange={changeSource}
                hint={source ? `${source.describe ?? ""}${source.connected ? "" : " · not connected in this deployment: new orders from it wait until it is"}` : "Choose the list new orders are placed in"}
                options={[...(source ? [] : [{ value: draft.source, label: `${draft.source} (not a data source)` }]), ...options.sources.map((s) => ({ value: s.key, label: `${s.label}${s.custom ? " · Admin › Integrations" : ""}${s.connected ? "" : " (not connected)"}` }))]}
              />
            ) : (
              <div className="set-fields">{generic("source")}</div>
            )}
            <div className="adm-field">
              <span className="pin-label">Which of its records are new orders</span>
              <Conditions source={source} rows={draft.filters} operators={operators} disabled={disabled} onChange={(rows) => set("filters", rows)} />
              <small className="pin-muted">The first look after switching this on (or after a change here) only notes the orders already there; Network planning › Orders can start those.</small>
            </div>
            {source?.custom && (
              <div className="adm-field">
                <span className="pin-label">Where {source.label} keeps each part of an order</span>
                <div className="pin-parts">
                  {(options?.parts ?? []).map((p) => (
                    <Pick
                      key={p.part}
                      label={`${p.label}${p.needed ? "" : " (if it has one)"}`}
                      value={draft.mapping.find((m) => m.part === p.part)?.field ?? ""}
                      disabled={disabled}
                      onChange={(v) => setPart(p.part, v)}
                      options={[{ value: "", label: p.needed ? "Choose a field" : p.part === "number" ? "Its name" : "Not used" }, ...source.fields.map((f) => ({ value: f.key, label: f.label }))]}
                    />
                  ))}
                </div>
              </div>
            )}
            <div className="set-fields">
              {generic("every")}
              {generic("max")}
            </div>
          </div>
        )}
        <div className="set-fields">{generic("fromTmf")}</div>
      </Section>

      <Section title="The process each new order runs" hint="Once per order, whichever way it came in. Its steps decide the rest: feasibility, the approvals (routed by Access management's roles and the Human in the loop rules), the plan and work orders, and the client's confirmation.">
        {options ? (
          <Pick
            label="Process"
            value={draft.process}
            disabled={disabled}
            onChange={(v) => set("process", v)}
            hint={chosen?.description || (draft.process ? "" : options.readyMade.id ? "" : "Added to the Designer once it is connected to Azure SQL")}
            options={[
              { value: "", label: `The ready-made “${options.readyMade.name}”${options.readyMade.id ? "" : " (not in the Designer yet)"}` },
              ...options.processes.filter((p) => !p.readyMade || draft.process === p.id).map((p) => ({ value: p.id, label: `${p.name} · ${p.about === "orders" ? "about service orders" : "about nothing in particular"}` })),
              ...(draft.process && !options.processes.some((p) => p.id === draft.process) ? [{ value: draft.process, label: `${draft.process} (no longer in the Designer)` }] : []),
            ]}
          />
        ) : (
          <div className="set-fields">{generic("process")}</div>
        )}
      </Section>

      <Section title="An order that cannot start" hint="A client or place the platform does not know, or the lead agent's working hours: the order is tried again at the next looks, then left with the reason on Network planning › Orders.">
        <div className="set-fields">
          {generic("retries")}
          {options ? (
            <Pick
              label="Who is emailed when an order is left for a person"
              value={draft.notify}
              disabled={disabled}
              onChange={(v) => set("notify", v)}
              options={[{ value: "", label: "Nobody: it waits on Network planning › Orders" }, ...(draft.notify && !options.contacts.some((c) => c.key === draft.notify) ? [{ value: draft.notify, label: `${draft.notify} (not in Designer › Contacts)` }] : []), ...options.contacts.map((c) => ({ value: c.key, label: `${c.name}${c.role ? ` · ${c.role}` : ""}` }))]}
            />
          ) : (
            generic("notify")
          )}
        </div>
      </Section>

      <Section title="Written back to Dynamics 365" hint="On each order's own record, so the people who placed it see where it stands. An empty value writes nothing at that step.">
        <div className="set-fields">{generic("writeBack")}</div>
        {draft.writeBack && (
          <>
            <div className="set-fields">{generic("statusColumn")}</div>
            <div className="pin-statuses">{statuses.map((f) => generic(f.key))}</div>
          </>
        )}
      </Section>
    </div>
  );
}
