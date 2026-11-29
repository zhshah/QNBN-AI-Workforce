import { useState } from "react";
import { CalendarClock, CircleSlash, Hourglass, LoaderCircle, TimerOff, TimerReset, UsersRound } from "lucide-react";
import { accessApi } from "./accessApi.js";
import { can } from "./accessStore.js";
import { at, DURATIONS, fromZonedInput, HOUR_MS, MAX_SPAN_MS, PersonMark, RoleChip, spanText, stateOf, TimeBadge, zonedInput, zoneName } from "./accessKit.jsx";

const MINUTE_MS = 60_000;
const firstName = (name) => String(name ?? "").trim().split(/\s+/)[0] || name;
const iso = (ms) => (Number.isFinite(ms) ? new Date(ms).toISOString() : null);

/** What an assignment's change panel is called, by where the assignment stands. */
export function changeLabel(a, now = Date.now()) {
  const state = stateOf(a, now);
  return state === "scheduled" ? "Change" : state === "time-bound" ? "Extend" : "Set an end";
}

/**
 * Changes when an assignment ends (and, while it hasn't started, when it starts): time-bound access is extended by a
 * preset or until a date and time (earlier shortens it), a permanent one gets an end, a scheduled one moves. The times
 * are on the organisation's clock (`timeZone`). `onDone` after the server has the change.
 */
export function ChangeTime({ a, timeZone, now, onDone, onCancel }) {
  const state = stateOf(a, now);
  const scheduled = state === "scheduled";
  const extending = state === "time-bound";
  const start = Date.parse(a.startsAt);
  const end = a.expiresAt ? Date.parse(a.expiresAt) : null;
  const [preset, setPreset] = useState(scheduled ? null : 4);
  const [until, setUntil] = useState(() => zonedInput((end ?? Math.max(start, now)) + 4 * HOUR_MS, timeZone));
  const [useUntil, setUseUntil] = useState(false);
  const [startValue, setStartValue] = useState(() => zonedInput(start, timeZone));
  const [why, setWhy] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const newStart = scheduled ? fromZonedInput(startValue, timeZone) : start;
  const moved = scheduled && Number.isFinite(newStart) && Math.abs(newStart - start) >= MINUTE_MS;
  const from = Math.max(Number.isFinite(newStart) ? newStart : start, now);
  const newEnd = useUntil ? fromZonedInput(until, timeZone) : preset ? (extending ? end + preset * HOUR_MS : from + preset * HOUR_MS) : end;
  const problem = scheduled && !Number.isFinite(newStart) ? "Starts: a date and time" : scheduled && newStart < now - 5 * MINUTE_MS ? "Starts: now or later" : scheduled && newStart > now + MAX_SPAN_MS ? "Starts: within the next 365 days" : useUntil && !Number.isFinite(newEnd) ? "Until: a date and time" : newEnd != null && newEnd <= from ? (scheduled ? "Ends: after it starts" : "Ends: a time in the future") : newEnd != null && newEnd - from > MAX_SPAN_MS + MINUTE_MS ? "Ends: at most 365 days ahead" : null;
  const changed = moved || (newEnd ?? null) !== (end ?? null);
  const verb = !scheduled && end != null && newEnd != null && newEnd < end ? "Shorten" : extending ? "Extend" : scheduled ? "Save" : "Set the end";
  const preview = newEnd == null ? `Starts ${at(iso(newStart), timeZone)}, permanent` : scheduled ? `From ${at(iso(newStart), timeZone)} until ${at(iso(newEnd), timeZone)} (${spanText(newEnd - newStart)})` : `${verb === "Shorten" ? "Ends sooner" : "Ends"} ${at(iso(newEnd), timeZone)}, in ${spanText(newEnd - now)}`;
  const submit = async (event) => {
    event.preventDefault();
    if (problem || !changed) return;
    setBusy(true);
    setError(null);
    try {
      const change = useUntil ? { expiresAt: iso(newEnd) } : preset ? (extending ? { extendHours: preset } : { hours: preset }) : {};
      await accessApi.updateAssignment(a.id, { ...change, ...(moved ? { startsAt: iso(newStart) } : {}), justification: why.trim() });
      await onDone();
    } catch (e) {
      setError(e.message);
      setBusy(false);
    }
  };
  const pick = (hours) => {
    setUseUntil(false);
    setPreset(hours);
  };
  return (
    <form className="acm-change" onSubmit={submit} aria-label={`${changeLabel(a, now)} ${a.roleName}`}>
      {scheduled && (
        <label className="acm-change-field">
          <span>Starts</span>
          <input type="datetime-local" value={startValue} min={zonedInput(now, timeZone)} max={zonedInput(now + MAX_SPAN_MS, timeZone)} onChange={(e) => setStartValue(e.target.value)} required />
        </label>
      )}
      <div className="acm-change-field">
        <span id={`acm-change-${a.id}`}>{extending ? "Extend by" : scheduled ? "Lasts" : "Ends after"}</span>
        <div className="acm-presets" role="radiogroup" aria-labelledby={`acm-change-${a.id}`}>
          {scheduled && (
            <button type="button" role="radio" aria-checked={!useUntil && preset == null} className={!useUntil && preset == null ? "is-on" : undefined} onClick={() => pick(null)}>
              {end == null ? "No end" : "Same end"}
            </button>
          )}
          {DURATIONS.map((d) => (
            <button key={d.hours} type="button" role="radio" aria-checked={!useUntil && preset === d.hours} className={!useUntil && preset === d.hours ? "is-on" : undefined} onClick={() => pick(d.hours)}>
              {extending ? `+${d.short}` : d.short}
            </button>
          ))}
          <button type="button" role="radio" aria-checked={useUntil} className={useUntil ? "is-on" : undefined} onClick={() => setUseUntil(true)}>
            Until…
          </button>
        </div>
      </div>
      {useUntil && (
        <label className="acm-change-field">
          <span>Until ({zoneName(timeZone)})</span>
          <input type="datetime-local" value={until} min={zonedInput(from + MINUTE_MS, timeZone)} max={zonedInput(from + MAX_SPAN_MS, timeZone)} onChange={(e) => setUntil(e.target.value)} required />
        </label>
      )}
      <label className="acm-change-field">
        <span>Why (optional)</span>
        <input value={why} maxLength={200} onChange={(e) => setWhy(e.target.value)} placeholder={extending ? "e.g. the incident is still open" : "e.g. the change window moved"} />
      </label>
      {(problem || error) && <p className="acm-error">{problem ?? error}</p>}
      <div className="acm-change-foot">
        <small>
          {extending ? <Hourglass size={12} aria-hidden="true" /> : <CalendarClock size={12} aria-hidden="true" />} {problem ? "" : changed ? preview : "Nothing changes yet"}
        </small>
        <span>
          <button type="button" className="btn-secondary acm-btn" onClick={onCancel} disabled={busy}>
            Cancel
          </button>
          <button type="submit" className="btn-primary acm-btn" disabled={busy || Boolean(problem) || !changed} data-perm="access.manage">
            {busy ? <LoaderCircle size={14} className="spin" aria-hidden="true" /> : <TimerReset size={14} aria-hidden="true" />} {verb}
          </button>
        </span>
      </div>
    </form>
  );
}

/**
 * Ends an assignment now (a scheduled one: cancels it), after the person confirms in place; the server refuses ending the
 * last Global Administrator.
 */
export function EndNow({ a, now, onDone, onOpen }) {
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const scheduled = stateOf(a, now) === "scheduled";
  const end = async () => {
    setBusy(true);
    setError(null);
    try {
      await accessApi.updateAssignment(a.id, { endNow: true });
      await onDone();
    } catch (e) {
      setError(e.message);
      setBusy(false);
    }
  };
  if (!asking) {
    return (
      <button
        type="button"
        className="btn-secondary acm-btn is-danger is-small"
        onClick={() => {
          setAsking(true);
          onOpen?.();
        }}
        data-perm="access.manage"
      >
        <TimerOff size={13} aria-hidden="true" /> {scheduled ? "Cancel" : "End now"}
      </button>
    );
  }
  return (
    <span className="acm-confirm" role="group" aria-label={scheduled ? "Cancel the scheduled assignment" : "End the assignment now"}>
      <span>{scheduled ? `Cancel ${a.roleName} before it starts?` : `End ${a.roleName} for ${firstName(a.principalName)} now?`}</span>
      <button type="button" className="btn-secondary acm-btn is-small" onClick={() => setAsking(false)} disabled={busy}>
        Keep
      </button>
      <button type="button" className="btn-primary acm-btn is-small is-danger" onClick={end} disabled={busy} data-perm="access.manage">
        {busy ? <LoaderCircle size={13} className="spin" aria-hidden="true" /> : <TimerOff size={13} aria-hidden="true" />} {scheduled ? "Cancel it" : "End now"}
      </button>
      {error && <span className="acm-error">{error}</span>}
    </span>
  );
}

/** An assignment's time controls: Extend (or Set an end, or Change) and End now (or Cancel), for people who manage access. */
export function TimeActions({ a, timeZone, now, onDone, open, onToggle }) {
  if (!can("access.manage") || stateOf(a, now) === "expired") return null;
  return (
    <span className="acm-time-actions">
      <button type="button" className={`btn-secondary acm-btn is-small${open ? " is-on" : ""}`} aria-expanded={open} onClick={onToggle} data-perm="access.manage">
        <TimerReset size={13} aria-hidden="true" /> {changeLabel(a, now)}
      </button>
      <EndNow a={a} now={now} onDone={onDone} onOpen={() => open && onToggle()} />
    </span>
  );
}

/**
 * Overview: time-bound and scheduled access that ends in the next seven days, soonest first, with Extend and End now for
 * people who manage access.
 */
export function EndingSoon({ data, timeZone, now, onSection, reload }) {
  const [open, setOpen] = useState(null);
  const soon = data.assignments
    .filter((a) => a.expiresAt && stateOf(a, now) !== "expired" && Date.parse(a.expiresAt) - now <= 7 * 24 * HOUR_MS)
    .sort((x, y) => Date.parse(x.expiresAt) - Date.parse(y.expiresAt));
  const done = async () => {
    setOpen(null);
    await reload();
  };
  return (
    <section className="acm-card acm-soon" aria-labelledby="acm-soon-title">
      <h3 id="acm-soon-title">
        <Hourglass size={16} aria-hidden="true" /> Ending soon
        <span className={`chip ${soon.length ? "chip-warn" : "chip-muted"}`}>{soon.length ? `${soon.length} in the next 7 days` : "Nothing in the next 7 days"}</span>
        <button type="button" className="link-button" onClick={() => onSection("users")}>
          Users & groups
        </button>
      </h3>
      {soon.length ? (
        <ul className="acm-soon-list">
          {soon.map((a) => (
            <li key={a.id}>
              <div className="acm-soon-row">
                {a.principalType === "group" ? (
                  <span className="acm-group-mark is-small">
                    <UsersRound size={16} aria-hidden="true" />
                  </span>
                ) : (
                  <PersonMark name={a.principalName} id={a.principalType === "user" ? a.principalId : null} size={32} />
                )}
                <span className="acm-soon-who">
                  <strong>{a.principalName}</strong>
                  <small>{a.principalType === "group" ? `Group · ${a.members ?? 0} member${a.members === 1 ? "" : "s"}` : (a.principalUpn ?? "")}</small>
                </span>
                <RoleChip name={a.roleName} colour={a.roleColour} small />
                <span className="acm-soon-when">
                  <strong>
                    Ends {at(a.expiresAt, timeZone)}
                    <span className="acm-numeric"> · in {spanText(Date.parse(a.expiresAt) - now)}</span>
                  </strong>
                  <TimeBadge a={a} timeZone={timeZone} now={now} />
                </span>
                <TimeActions a={a} timeZone={timeZone} now={now} onDone={done} open={open === a.id} onToggle={() => setOpen((v) => (v === a.id ? null : a.id))} />
              </div>
              {open === a.id && <ChangeTime a={a} timeZone={timeZone} now={now} onDone={done} onCancel={() => setOpen(null)} />}
            </li>
          ))}
        </ul>
      ) : (
        <p className="acm-empty">
          <CircleSlash size={15} aria-hidden="true" /> No time-bound access ends this week. Give a role for a time in Users & groups: it ends by itself, and everyone is told.
        </p>
      )}
    </section>
  );
}
