// Job rules (Agent 360): who may assign an agent work by hand, which sources it takes work from and when it takes new
// jobs. Saved with a reason in the audit trail and enforced by the server's mission engine on every start; refused and
// held starts are listed below.
import { useMemo, useState } from "react";
import { Clock3, History, Inbox, LoaderCircle, LockKeyhole, RotateCcw, Save, ShieldCheck, UserCheck, X } from "lucide-react";
import { api } from "../../api.js";
import { RoleChip, when } from "../access/accessKit.jsx";
import { can } from "../access/accessStore.js";

const ENFORCED = ["Assign a job", "Start a mission", "Designed workflows and scenarios", "Act now on a signal or an AI prediction", "The autopilot's signals", "The AI watch on the hotel clock", "Guest hand-offs from calls and chats", "Emails to the hotel", "Bookings in Dynamics 365"];
const OUTCOME = { refused: ["Refused", "bad"], held: ["Left to a person", "warn"] };

const draftOf = (rules) => ({
  anyone: !rules.assigners,
  assigners: rules.assigners ?? [],
  sources: Object.fromEntries(rules.sources.map((s) => [s.key, s.on])),
  hoursOn: Boolean(rules.hours),
  from: rules.hours?.from ?? "07:00",
  to: rules.hours?.to ?? "23:00",
});

function Editor({ agentKey, name, rules, timeZone, refresh }) {
  const base = useMemo(() => draftOf(rules), [rules]);
  const [draft, setDraft] = useState(base);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(null);
  const [error, setError] = useState(null);
  const set = (patch) => setDraft((d) => ({ ...d, ...patch }));
  const dirty = JSON.stringify(draft) !== JSON.stringify(base);
  const starters = rules.roles.filter((r) => r.canStart);
  const problem = !draft.anyone && !draft.assigners.length ? "Choose at least one role, or anyone who may start missions" : draft.hoursOn && (!draft.from || !draft.to) ? "Give both times" : draft.hoursOn && draft.from === draft.to ? "The hours must start and end at different times" : !Object.values(draft.sources).some(Boolean) ? "Leave at least one source on" : null;
  const offDefault = rules.changed.length > 0;
  const save = async () => {
    setBusy("save");
    setError(null);
    try {
      await api.setJobRules(agentKey, { assigners: draft.anyone ? null : draft.assigners, sources: draft.sources, hours: draft.hoursOn ? { from: draft.from, to: draft.to } : null, reason: reason.trim() });
      setReason("");
      await refresh();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(null);
    }
  };
  const reset = async () => {
    if (!window.confirm(`Reset ${name}'s job rules: anyone who may start missions, every source, around the clock?`)) return;
    setBusy("reset");
    setError(null);
    try {
      await api.resetJobRules(agentKey, reason.trim());
      setReason("");
      await refresh();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(null);
    }
  };
  const toggleRole = (id) => set({ assigners: draft.assigners.includes(id) ? draft.assigners.filter((x) => x !== id) : [...draft.assigners, id] });
  return (
    <div className="a360-rules">
      <div className="a360-rules-cols">
        <section className="a360-card">
          <h4>
            <UserCheck size={15} aria-hidden="true" /> Who may assign {name} a job
          </h4>
          <p className="a360-hint">Applies to everything a person starts for {name}: Assign a job, Start a mission, a designed workflow or scenario, Act now on a signal or an AI prediction.</p>
          <label className={`a360-radio${draft.anyone ? " is-on" : ""}`}>
            <input type="radio" name={`assigners-${agentKey}`} checked={draft.anyone} onChange={() => set({ anyone: true })} />
            <span>
              <strong>Anyone who may start missions</strong>
              <small>{starters.map((r) => r.name).join(", ")}</small>
            </span>
          </label>
          <label className={`a360-radio${!draft.anyone ? " is-on" : ""}`}>
            <input type="radio" name={`assigners-${agentKey}`} checked={!draft.anyone} onChange={() => set({ anyone: false })} />
            <span>
              <strong>Only these roles</strong>
              <small>Anyone else is refused with the reason, and the refusal is logged</small>
            </span>
          </label>
          {!draft.anyone && (
            <ul className="a360-rolepick">
              {rules.roles.map((r) => {
                const on = draft.assigners.includes(r.id);
                return (
                  <li key={r.id}>
                    <label className={`${on ? "is-on" : ""}${r.canStart ? "" : " is-off"}`} title={r.canStart ? undefined : `${r.name} cannot start missions: give the role “Start missions and scenarios” in Access management first`}>
                      <input type="checkbox" checked={on} disabled={!r.canStart} onChange={() => toggleRole(r.id)} />
                      <RoleChip role={r} small />
                      <small>{r.canStart ? (r.holders.length ? r.holders.map((h) => h.name).join(", ") : "nobody holds it") : "cannot start missions"}</small>
                    </label>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
        <section className="a360-card">
          <h4>
            <Inbox size={15} aria-hidden="true" /> Where {name} takes work from
          </h4>
          <ul className="a360-sources">
            {rules.sources.map((s) => {
              const on = draft.sources[s.key];
              return (
                <li key={s.key}>
                  <label className={`a360-switch${on ? " is-on" : ""}`}>
                    <input type="checkbox" role="switch" checked={on} onChange={() => set({ sources: { ...draft.sources, [s.key]: !on } })} />
                    <i aria-hidden="true" />
                    <span>
                      <strong>{s.label}</strong>
                      <small>{s.detail}</small>
                    </span>
                    <em title="Missions it led from this source today">{s.today} today</em>
                  </label>
                </li>
              );
            })}
          </ul>
          <p className="a360-hint">From a source that is off, a person's start is refused with the reason; automatic work is left to a person and logged.</p>
        </section>
        <section className="a360-card">
          <h4>
            <Clock3 size={15} aria-hidden="true" /> When {name} takes new jobs
          </h4>
          <label className={`a360-radio${!draft.hoursOn ? " is-on" : ""}`}>
            <input type="radio" name={`hours-${agentKey}`} checked={!draft.hoursOn} onChange={() => set({ hoursOn: false })} />
            <span>
              <strong>Around the clock</strong>
              <small>The hotel never closes</small>
            </span>
          </label>
          <div className={`a360-radio${draft.hoursOn ? " is-on" : ""}`}>
            <input id={`hours-on-${agentKey}`} type="radio" name={`hours-${agentKey}`} checked={draft.hoursOn} onChange={() => set({ hoursOn: true })} />
            <span>
              <label htmlFor={`hours-on-${agentKey}`}>
                <strong>Only between</strong>
              </label>
              <span className="a360-hours">
                <input type="time" value={draft.from} aria-label="From (hotel time)" onChange={(e) => set({ from: e.target.value, hoursOn: true })} />
                and
                <input type="time" value={draft.to} aria-label="To (hotel time)" onChange={(e) => set({ to: e.target.value, hoursOn: true })} />
                hotel time
              </span>
            </span>
          </div>
          <p className="a360-hint">Missions already running carry on outside these hours; overnight spans (22:00 to 06:00) work too.</p>
          <div className="a360-enforced">
            <span>
              <ShieldCheck size={13} aria-hidden="true" /> Enforced by the server on
            </span>
            <ul>
              {ENFORCED.map((e) => (
                <li key={e}>{e}</li>
              ))}
            </ul>
          </div>
        </section>
      </div>

      <section className="a360-card a360-log">
        <h4>
          <History size={15} aria-hidden="true" /> Refused and held <small>{rules.log.length ? `the last ${rules.log.length}` : "nothing yet"}</small>
        </h4>
        {rules.log.length ? (
          <table className="a360-table">
            <thead>
              <tr>
                <th scope="col">When</th>
                <th scope="col">Outcome</th>
                <th scope="col">Work</th>
                <th scope="col">Why</th>
              </tr>
            </thead>
            <tbody>
              {rules.log.map((e) => {
                const [label, tone] = OUTCOME[e.outcome] ?? [e.outcome, "muted"];
                return (
                  <tr key={e.id}>
                    <td className="acm-nowrap">
                      <b>{e.clock}</b>
                      <small>{when(e.at, timeZone)}</small>
                    </td>
                    <td>
                      <span className={`acm-pill is-${tone}`}>{label}</span>
                    </td>
                    <td>
                      {e.what}
                      {e.by && <small>assigned by {e.by}</small>}
                    </td>
                    <td className="a360-muted">{e.reason}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        ) : (
          <p className="a360-muted">No start has been refused or held by {name}'s job rules.</p>
        )}
      </section>

      <footer className={`a360-rules-foot${dirty ? " is-dirty" : ""}`}>
        <span className="a360-rules-state">
          {offDefault ? <span className="chip chip-warn">Changed from the defaults</span> : <span className="chip chip-ok">Default rules</span>}
          {rules.updatedAt && (
            <small>
              by {rules.updatedBy} · {when(rules.updatedAt, timeZone)}
            </small>
          )}
        </span>
        <label className="acm-reason">
          <span>Reason (for the audit log)</span>
          <input value={reason} maxLength={200} onChange={(e) => setReason(e.target.value)} placeholder={dirty ? "Why, e.g. purchase orders only from the operations supervisor this week" : "Why"} />
        </label>
        {(error || (dirty && problem)) && <p className="acm-error">{error ?? problem}</p>}
        <span className="acm-foot-actions">
          {dirty && (
            <button type="button" className="btn-secondary acm-btn" onClick={() => setDraft(base)} disabled={Boolean(busy)}>
              <X size={14} aria-hidden="true" /> Discard
            </button>
          )}
          <button type="button" className="btn-secondary acm-btn" onClick={reset} disabled={Boolean(busy) || !offDefault} data-perm="access.agents" title="Anyone who may start missions, every source, around the clock">
            {busy === "reset" ? <LoaderCircle size={14} className="spin" aria-hidden="true" /> : <RotateCcw size={14} aria-hidden="true" />} Reset to defaults
          </button>
          <button type="button" className="btn-primary acm-btn" onClick={save} disabled={!dirty || Boolean(busy) || Boolean(problem) || !reason.trim()} data-perm="access.agents" title={dirty && !reason.trim() ? "Give a reason first: it goes in the audit log" : undefined}>
            {busy === "save" ? <LoaderCircle size={14} className="spin" aria-hidden="true" /> : <Save size={14} aria-hidden="true" />} Save job rules
          </button>
        </span>
      </footer>
      {!can("access.agents") && (
        <p className="acm-readonly">
          <LockKeyhole size={14} aria-hidden="true" /> Read-only: changing job rules needs “AI agent permissions”.
        </p>
      )}
    </div>
  );
}

/** The job rules page of Agent 360; the editor starts again from the saved rules after every change. */
export default function JobRules({ data, config, refresh }) {
  const rules = data.rules;
  return <Editor key={`${data.key}|${rules.updatedAt ?? "default"}|${rules.changed.join(",")}`} agentKey={data.key} name={data.profile.name} rules={rules} timeZone={config.timeZone} refresh={refresh} />;
}
