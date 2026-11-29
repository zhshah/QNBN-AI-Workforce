// Assign a job: a person gives an AI agent a built-in mission or a designed workflow, about a guest, a waitlisted guest or
// an asset's AI prediction, with a priority, a due time and a note. The checks shown are the agent's job rules and the
// person's role as this console sees them; the server checks them again and starts the mission (or refuses, with why).
import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { BriefcaseBusiness, CircleAlert, CircleCheck, CircleX, Flag, LoaderCircle, ShieldCheck, Workflow, X } from "lucide-react";
import { api } from "../../api.js";
import Avatar, { agentLook } from "../Avatar.jsx";
import { agentOf } from "../team.js";
import { can, useAccess } from "../access/accessStore.js";
import { clockText, useHotelMinutes } from "../dashboard/hotelClock.js";
import { hoursText } from "./workforceKit.jsx";

const PRIORITY_HINT = { normal: "Done in turn", high: "Ahead of normal work", urgent: "Right away" };
const minutesOf = (hhmm) => {
  const [h, m] = String(hhmm).split(":").map(Number);
  return h * 60 + m;
};
const inHours = (hours, minutes) => {
  if (!hours || minutes == null) return true;
  const from = minutesOf(hours.from);
  const to = minutesOf(hours.to);
  return from < to ? minutes >= from && minutes < to : minutes >= from || minutes < to;
};
const defaultsOf = (job) => Object.fromEntries((job?.fields ?? []).filter((f) => f.default !== undefined).map((f) => [f.key, String(f.default)]));
const dayText = (ymd) => new Date(`${ymd}T12:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
const percent = (c) => `${Math.round(c > 1 ? c : c * 100)}% sure`;

function subjectOptions(job, subjects) {
  if (!job?.subject) return null;
  if (job.subject === "waitlist") return subjects.waitlist.map((e) => ({ id: e.id, label: e.name, sub: `${e.roomType} · ${e.nights} night${e.nights === 1 ? "" : "s"}${e.maxRate ? ` · up to QAR ${e.maxRate}` : ""}` }));
  if (job.subject === "insight") return subjects.insights.map((i) => ({ id: i.id, label: i.title, sub: [i.asset, i.severity, i.confidence != null && percent(i.confidence)].filter(Boolean).join(" · ") }));
  return (subjects.guests[job.subject] ?? []).map((g) => ({ id: g.id, label: g.name, sub: [g.room ? `room ${g.room}` : g.roomType, g.status === "CheckedIn" ? "in house" : g.status === "Reserved" ? `arrives ${dayText(g.checkIn)}` : g.status, g.tier].filter(Boolean).join(" · ") }));
}

function Check({ ok, children }) {
  return (
    <li className={ok ? "is-ok" : "is-bad"}>
      {ok ? <CircleCheck size={13} aria-hidden="true" /> : <CircleX size={13} aria-hidden="true" />}
      <span>{children}</span>
    </li>
  );
}

function Field({ field, value, onChange }) {
  const common = { id: `aj-${field.key}`, value: value ?? "", onChange: (e) => onChange(e.target.value), required: field.required };
  return (
    <label className={`aj-field${field.type === "text" ? " is-wide" : ""}`} htmlFor={common.id}>
      <span>
        {field.label}
        {field.required && <em aria-hidden="true">*</em>}
      </span>
      {field.type === "select" ? (
        <select {...common}>
          {field.options.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
      ) : (
        <input {...common} type={field.type === "number" ? "number" : field.type === "time" ? "time" : "text"} min={field.min} max={field.max} maxLength={field.type === "text" ? 300 : undefined} placeholder={field.placeholder ?? ""} />
      )}
    </label>
  );
}

/** The dialog. `initialJob` preselects a job ("builtin:<type>" or "designed:<id>"). */
export default function AssignJob({ data, team, hotel, initialJob = null, onClose, onOpenWorkflow, onAssigned }) {
  const p = data.profile;
  const { me } = useAccess();
  const jobs = useMemo(() => [...data.jobs.builtIn, ...data.jobs.designed], [data.jobs]);
  const [jobId, setJobId] = useState(() => (jobs.some((j) => j.id === initialJob) ? initialJob : (data.jobs.builtIn[0]?.id ?? data.jobs.designed[0]?.id ?? "")));
  const job = jobs.find((j) => j.id === jobId) ?? null;
  const [subjectId, setSubjectId] = useState("");
  const [fields, setFields] = useState(() => defaultsOf(job));
  const [priority, setPriority] = useState("normal");
  const [due, setDue] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [done, setDone] = useState(null);
  const [showOthers, setShowOthers] = useState(() => jobs.find((j) => j.id === initialJob)?.role === "other");
  const minutes = useHotelMinutes(hotel?.clock);
  const closeRef = useRef(null);
  const errorRef = useRef(null);

  // The server's answer (a refusal with its reason) is always in view, even on a short screen.
  useEffect(() => {
    if (error) errorRef.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [error]);

  useEffect(() => {
    closeRef.current?.focus({ preventScroll: true });
    const onKey = (event) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const pick = (id) => {
    setJobId(id);
    setSubjectId("");
    setFields(defaultsOf(jobs.find((j) => j.id === id)));
    setError(null);
  };

  const options = subjectOptions(job, data.subjects);
  const rules = data.rules;
  const myRoles = me?.roles ?? [];
  const roleOk = !rules.assigners || myRoles.some((r) => rules.assigners.includes(r.id));
  const sourceOk = rules.sources.find((s) => s.key === "operators")?.on !== false;
  const hoursOk = inHours(rules.hours, minutes == null ? null : Math.floor(minutes));
  const permissionOk = can("missions.start");
  const allowedNames = rules.assigners ? data.partners.assigners.roles.map((r) => r.name).join(" or ") : null;
  const missingField = job?.fields.find((f) => f.required && !String(fields[f.key] ?? "").trim());
  const missing = !job ? "Choose a job" : options && !subjectId ? (job.subject === "waitlist" ? "Choose the waitlisted guest" : job.subject === "insight" ? "Choose the AI prediction" : "Choose the guest") : missingField ? `Fill in “${missingField.label}”` : null;
  const dueLate = due && minutes != null && minutesOf(due) <= minutes;

  const submit = async (event) => {
    event.preventDefault();
    if (!job || missing || busy) return;
    setBusy(true);
    setError(null);
    const values = Object.fromEntries(job.fields.map((f) => [f.key, f.type === "number" ? Number(fields[f.key]) : (fields[f.key] ?? "")]));
    const body = { job: job.id, fields: values, priority, due: due || null, note: note.trim() || null };
    if (job.subject === "waitlist") body.entryId = subjectId;
    else if (job.subject === "insight") body.insightId = subjectId;
    else if (job.subject) body.guestId = subjectId;
    try {
      const w = await api.assignJob(p.key, body);
      setDone(w);
      onAssigned?.(w);
    } catch (e) {
      setError({ message: e.errors?.join(" · ") ?? e.message, kind: e.status === 403 ? "role" : e.jobRule ?? (e.status === 409 ? "busy" : "invalid") });
    } finally {
      setBusy(false);
    }
  };

  const groups = [
    ["Built-in missions", data.jobs.builtIn],
    ["Designed workflows", data.jobs.designed.filter((j) => showOthers || j.role !== "other")],
  ].filter(([, list]) => list.length);
  const hiddenOthers = data.jobs.designed.filter((j) => j.role === "other").length;

  return createPortal(
    <div className="aj-layer">
      <button type="button" className="aj-scrim" aria-label="Close" tabIndex={-1} onClick={onClose} />
      <section className="aj-dialog" role="dialog" aria-modal="true" aria-labelledby="aj-title">
        <header className="aj-head">
          <Avatar look={agentLook(agentOf(team, p.key) ?? { key: p.key, name: p.name })} className="aj-face" />
          <span className="aj-title">
            <small>{p.title}</small>
            <h2 id="aj-title">Assign a job to {p.name}</h2>
          </span>
          <button ref={closeRef} type="button" className="aj-close" onClick={onClose} aria-label="Close" title="Close (Esc)">
            <X size={17} />
          </button>
        </header>

        {done ? (
          <div className="aj-done">
            <span className="aj-done-icon">
              <CircleCheck size={28} aria-hidden="true" />
            </span>
            <h3>
              {p.name} is on it: {done.id}
            </h3>
            <p>
              <b>{done.title}</b>
              <br />
              {done.statusText}
              {done.assigned?.priority && done.assigned.priority !== "normal" ? ` · ${done.assigned.priority} priority` : ""}
              {done.assigned?.due ? ` · due by ${done.assigned.due}` : ""}
            </p>
            <p className="aj-hint">It runs as a live mission: its calls are placed as your call settings say, and every step is in the mission ledger and the audit trail.</p>
            <span className="aj-done-actions">
              <button type="button" className="btn-secondary" onClick={() => setDone(null)}>
                Assign another
              </button>
              <button type="button" className="btn-primary" onClick={() => onOpenWorkflow(done.id)}>
                <Workflow size={15} aria-hidden="true" /> Open the mission
              </button>
            </span>
          </div>
        ) : (
          <form className="aj-body" onSubmit={submit}>
            <div className="aj-jobs" role="radiogroup" aria-label="Job">
              {groups.map(([title, list]) => (
                <div key={title} className="aj-group">
                  <h4>{title}</h4>
                  {list.map((j) => (
                    <label key={j.id} className={`aj-job${j.id === jobId ? " is-on" : ""}`}>
                      <input type="radio" name="aj-job" checked={j.id === jobId} onChange={() => pick(j.id)} />
                      <span>
                        <strong>{j.label}</strong>
                        <small>{j.kind === "designed" && j.role === "other" ? `${p.name} leads it and takes over ${agentOf(team, j.lead)?.name ?? j.lead}'s steps` : (j.detail ?? "")}</small>
                      </span>
                    </label>
                  ))}
                </div>
              ))}
              {hiddenOthers > 0 && !showOthers && (
                <button type="button" className="link-button aj-more" onClick={() => setShowOthers(true)}>
                  {hiddenOthers} more designed workflow{hiddenOthers === 1 ? "" : "s"} {p.name} could take over
                </button>
              )}
              {!jobs.length && <p className="aj-hint">{p.name} has no job to give yet: design a workflow in the Designer.</p>}
            </div>

            <div className="aj-form">
              {job && (
                <>
                  <p className="aj-detail">{job.detail ?? (job.kind === "designed" ? "A designed workflow: it runs step by step, as designed." : "")}</p>
                  {options && (
                    <label className="aj-field is-wide" htmlFor="aj-subject">
                      <span>
                        {job.subjectLabel}
                        <em aria-hidden="true">*</em>
                      </span>
                      <select id="aj-subject" value={subjectId} onChange={(e) => setSubjectId(e.target.value)} required>
                        <option value="">{options.length ? "Choose…" : "None right now"}</option>
                        {options.map((o) => (
                          <option key={o.id} value={o.id}>
                            {o.label}
                            {o.sub ? ` · ${o.sub}` : ""}
                          </option>
                        ))}
                      </select>
                    </label>
                  )}
                  {!options && job.subjectLabel && <p className="aj-hint">{job.subjectLabel}</p>}
                  {job.fields.length > 0 && (
                    <div className="aj-fields">
                      {job.fields.map((f) => (
                        <Field key={f.key} field={f} value={fields[f.key]} onChange={(v) => setFields((x) => ({ ...x, [f.key]: v }))} />
                      ))}
                    </div>
                  )}
                  <div className="aj-fields">
                    <div className="aj-field">
                      <span>Priority</span>
                      <span className="aj-priority" role="radiogroup" aria-label="Priority">
                        {Object.entries(data.priorities).map(([key, label]) => (
                          <button key={key} type="button" role="radio" aria-checked={priority === key} className={`is-${key}${priority === key ? " is-on" : ""}`} onClick={() => setPriority(key)} title={PRIORITY_HINT[key]}>
                            {key !== "normal" && <Flag size={11} aria-hidden="true" />} {label}
                          </button>
                        ))}
                      </span>
                    </div>
                    <label className="aj-field" htmlFor="aj-due">
                      <span>Due by (hotel time)</span>
                      <input id="aj-due" type="time" value={due} onChange={(e) => setDue(e.target.value)} />
                      {dueLate && <small className="aj-warn">That time has passed: it is {clockText(minutes)}</small>}
                    </label>
                    <label className="aj-field is-wide" htmlFor="aj-note">
                      <span>Note for the record (optional)</span>
                      <input id="aj-note" value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} placeholder="Why, or what to take care of" />
                    </label>
                  </div>
                </>
              )}

              <div className="aj-checks">
                <span className="aj-checks-head">
                  <ShieldCheck size={13} aria-hidden="true" /> Checked by the server as it starts
                </span>
                <ul>
                  <Check ok={permissionOk}>{me?.identity.name ?? "You"} may start missions</Check>
                  <Check ok={roleOk}>{rules.assigners ? (roleOk ? `${allowedNames} may assign ${p.name} jobs: you are one` : `Only ${allowedNames} may assign ${p.name} jobs; you are ${myRoles.map((r) => r.name).join(", ") || "without a role"}`) : `Anyone who may start missions may assign ${p.name} jobs`}</Check>
                  <Check ok={sourceOk}>{sourceOk ? `${p.name} takes jobs from people in the console` : `${p.name} doesn't take jobs from people in the console`}</Check>
                  <Check ok={hoursOk}>{rules.hours ? `${p.name} takes new jobs ${hoursText(rules.hours)}${hoursOk ? "" : `; it is ${clockText(minutes)}`}` : `${p.name} takes new jobs around the clock`}</Check>
                </ul>
              </div>

              {error && (
                <p ref={errorRef} className={`aj-error is-${error.kind}`} role="alert">
                  <CircleAlert size={15} aria-hidden="true" />
                  <span>
                    <b>{error.kind === "role" ? "Refused by the job rules" : error.kind === "source" || error.kind === "hours" ? `${p.name} didn't take it` : error.kind === "busy" ? "Already running" : "Not assigned"}</b>
                    {error.message}
                  </span>
                </p>
              )}

              <footer className="aj-foot">
                <span className="aj-foot-note">{missing ? `${missing}.` : `${p.name} starts it at once as a live mission.`}</span>
                <button type="button" className="btn-secondary" onClick={onClose}>
                  Cancel
                </button>
                <button type="submit" className="btn-primary" disabled={!job || Boolean(missing) || busy || dueLate} data-perm="missions.start">
                  {busy ? <LoaderCircle size={15} className="spin" aria-hidden="true" /> : <BriefcaseBusiness size={15} aria-hidden="true" />} Assign to {p.name}
                </button>
              </footer>
            </div>
          </form>
        )}
      </section>
    </div>,
    document.body,
  );
}
