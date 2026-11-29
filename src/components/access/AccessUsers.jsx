import { useMemo, useState } from "react";
import { CalendarClock, Check, CircleSlash, Eye, Globe, Hourglass, LoaderCircle, Minus, Search, ShieldCheck, Trash2, UserPlus, Users, UsersRound, X } from "lucide-react";
import { api } from "../../api.js";
import { accessStore } from "./accessStore.js";
import { applies, AREA_ORDER, AssignmentState, at, DURATIONS, EntraTag, fromZonedInput, grants, HOUR_MS, MAX_SPAN_MS, PageHead, PersonMark, qar, RoleChip, stateOf, TimeBadge, useNow, when, zonedInput, zoneName } from "./accessKit.jsx";
import { ChangeTime, TimeActions } from "./AccessTimebound.jsx";

const FILTERS = [
  { id: "all", label: "All users" },
  { id: "assigned", label: "With roles" },
  { id: "none", label: "Without roles" },
  { id: "guests", label: "Guests" },
];
// Which assignments a list shows, by where they stand now.
const ACCESS_FILTERS = [
  { id: "all", label: "All" },
  { id: "active", label: "Permanent" },
  { id: "time-bound", label: "Time-bound" },
  { id: "scheduled", label: "Scheduled" },
  { id: "expired", label: "Expired" },
];
// Roles that need a reason whenever they are given, like time-bound access.
const PRIVILEGED = new Set(["global-admin", "general-manager"]);
const MINUTE_MS = 60_000;
const ORDER = { "time-bound": 0, active: 1, scheduled: 2, expired: 3 };

const fold = (text) => String(text ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
const matches = (query, ...fields) => fold(query).split(/\s+/).filter(Boolean).every((w) => fold(fields.join(" ")).includes(w));
const firstName = (name) => String(name ?? "").trim().split(/\s+/)[0] || name;
const iso = (ms) => new Date(ms).toISOString();
/** Whether a list of assignments has one that stands as `filter` says (all: any list). */
const showsAs = (list, filter, now) => filter === "all" || list.some((a) => stateOf(a, now) === filter);
/** The assignments a list shows, the ones that apply first. */
const sorted = (list, now) => [...list].sort((x, y) => ORDER[stateOf(x, now)] - ORDER[stateOf(y, now)] || String(y.assignedAt).localeCompare(String(x.assignedAt)));

/** The union of the roles' permissions and the highest approval limit among the roles that approve. */
export function effectiveOf(roles, keys) {
  const granted = new Set(roles.flatMap((r) => grants(r, keys)));
  const approvers = roles.filter((r) => grants(r, keys).includes("missions.approve"));
  const limit = !approvers.length ? 0 : approvers.some((r) => r.approvalLimit == null) ? null : Math.max(...approvers.map((r) => r.approvalLimit));
  return { granted, limit };
}

/** What a set of roles allows, by area: every permission ticked or not. */
export function EffectivePermissions({ roles, data }) {
  const keys = data.permissions.map((p) => p.key);
  const { granted, limit } = effectiveOf(roles, keys);
  return (
    <div className="acm-effective">
      <p className="acm-effective-sum">
        <strong>
          {granted.size} of {keys.length}
        </strong>{" "}
        permissions{granted.has("missions.approve") ? ` · approves ${limit == null ? "any amount" : `up to ${qar(limit)}`}` : ""}
      </p>
      {AREA_ORDER.map((area) => (
        <section key={area}>
          <h5>{area}</h5>
          <ul>
            {data.permissions
              .filter((p) => p.area === area)
              .map((p) => (
                <li key={p.key} className={granted.has(p.key) ? "is-on" : "is-off"} title={p.description}>
                  {granted.has(p.key) ? <Check size={13} aria-label="Allowed" /> : <Minus size={13} aria-label="Not allowed" />}
                  {p.label}
                </li>
              ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

/**
 * Assigns a role to a user or a group, or to a person of another organisation (`external`, by the account name they sign
 * in with, typed here when `principal` is null): permanently or for a time (a preset, or until a date and time on the
 * organisation's clock), from now or from a later start, with a justification (for time-bound access and the most
 * privileged roles). The preview says in one sentence what will happen.
 */
function AssignForm({ principalType, principal, roles, held, notes = new Map(), onDone, tenants = [], timeZone }) {
  const now = useNow(30_000);
  const fresh = principalType === "external" && !principal;
  const [upn, setUpn] = useState("");
  const [name, setName] = useState("");
  const [tenantId, setTenantId] = useState(tenants.length === 1 ? tenants[0] : "");
  const [roleId, setRoleId] = useState("");
  const [timeBound, setTimeBound] = useState(false);
  const [preset, setPreset] = useState(8);
  const [until, setUntil] = useState("");
  const [later, setLater] = useState(false);
  const [startValue, setStartValue] = useState("");
  const [justification, setJustification] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  // Global Administrator stays with the organisation's own people: never offered for someone of another organisation.
  const available = roles.filter((r) => !held.has(r.id) && !(principalType === "external" && r.permissions?.includes("*")));
  const role = roles.find((r) => r.id === roleId) ?? null;
  const start = later ? fromZonedInput(startValue, timeZone) : now;
  const from = Number.isFinite(start) ? Math.max(start, now) : now;
  const end = !timeBound ? null : preset ? from + preset * HOUR_MS : fromZonedInput(until, timeZone);
  const needsWhy = timeBound || PRIVILEGED.has(roleId);
  const problem =
    later && !Number.isFinite(start)
      ? "Starts: choose a date and time"
      : later && start < now - 5 * MINUTE_MS
        ? "Starts: now or a later time"
        : later && start > now + MAX_SPAN_MS
          ? "Starts: within the next 365 days"
          : timeBound && !preset && !Number.isFinite(end)
            ? "Until: choose a date and time"
            : timeBound && end <= from
              ? "Until: after it starts"
              : timeBound && end - from > MAX_SPAN_MS + MINUTE_MS
                ? "Until: at most 365 days after it starts"
                : null;
  const who = principalType === "group" ? `The members of ${principal.displayName} get` : `${firstName(fresh ? name.trim() || upn.trim() || "They" : principal.displayName)} gets`;
  const scheduled = later && Number.isFinite(start) && start - now > MINUTE_MS;
  const preview = !role
    ? null
    : timeBound
      ? `${who} ${role.name} ${scheduled ? `from ${at(iso(start), timeZone)}` : "now,"} until ${at(iso(end), timeZone)}; it ends by itself.`
      : `${who} ${role.name} ${scheduled ? `from ${at(iso(start), timeZone)}` : "now"}, until an administrator removes it.`;
  const reset = () => {
    setRoleId("");
    setTimeBound(false);
    setPreset(8);
    setUntil("");
    setLater(false);
    setStartValue("");
    setJustification("");
  };
  const submit = async (event) => {
    event.preventDefault();
    if (problem) return;
    setBusy(true);
    setError(null);
    try {
      const target = principalType !== "external" ? { principalId: principal.id } : principal ? { principalUpn: principal.upn, principalName: principal.displayName, tenantId: principal.tenantId ?? null } : { principalUpn: upn.trim(), principalName: name.trim(), tenantId: tenantId || null };
      const window = { ...(timeBound ? (preset ? { hours: preset } : { expiresAt: iso(end) }) : {}), ...(scheduled ? { startsAt: iso(start) } : {}) };
      await api.assignRole({ principalType, ...target, roleId, ...window, justification: justification.trim() });
      reset();
      if (fresh) {
        setUpn("");
        setName("");
      }
      onDone(fresh ? upn.trim().toLowerCase() : undefined);
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };
  const chooseUntil = () => {
    setPreset(null);
    if (!until) setUntil(zonedInput(from + 8 * HOUR_MS, timeZone));
  };
  const chooseLater = () => {
    setLater(true);
    if (!startValue) setStartValue(zonedInput(Math.ceil((now + HOUR_MS) / (15 * MINUTE_MS)) * 15 * MINUTE_MS, timeZone));
  };
  return (
    <form className="acm-assign" onSubmit={submit}>
      <h4>
        <UserPlus size={15} aria-hidden="true" /> {fresh ? "Add a person of another organisation" : "Assign a role"}
      </h4>
      {fresh && (
        <div className="acm-assign-row">
          <label>
            <span>Account name</span>
            <input type="email" value={upn} maxLength={120} onChange={(e) => setUpn(e.target.value)} placeholder="name@partner.onmicrosoft.com" autoComplete="off" spellCheck={false} required />
          </label>
          <label>
            <span>Name (optional)</span>
            <input value={name} maxLength={80} onChange={(e) => setName(e.target.value)} placeholder="As your team knows them" />
          </label>
        </div>
      )}
      {fresh && tenants.length > 0 && (
        <label className="acm-assign-why">
          <span>Organisation</span>
          <select value={tenantId} onChange={(e) => setTenantId(e.target.value)} data-raw>
            <option value="">Any allowed organisation</option>
            {tenants.map((t) => (
              <option key={t} value={t}>
                Tenant {t}
              </option>
            ))}
          </select>
        </label>
      )}
      <label className="acm-assign-why">
        <span>Role</span>
        <select value={roleId} onChange={(e) => setRoleId(e.target.value)} required>
          <option value="">Choose a role…</option>
          <optgroup label="Built-in roles">
            {available
              .filter((r) => r.builtIn)
              .map((r) => (
                <option key={r.id} value={r.id}>
                  {notes.has(r.id) ? `${r.name} (${notes.get(r.id)})` : r.name}
                </option>
              ))}
          </optgroup>
          {available.some((r) => !r.builtIn) && (
            <optgroup label="Custom roles">
              {available
                .filter((r) => !r.builtIn)
                .map((r) => (
                  <option key={r.id} value={r.id}>
                    {notes.has(r.id) ? `${r.name} (${notes.get(r.id)})` : r.name}
                  </option>
                ))}
            </optgroup>
          )}
        </select>
        {principalType === "external" && <small className="acm-assign-hint">Any role but Global Administrator, which stays with your own organisation's people.</small>}
      </label>
      <div className="acm-assign-line">
        <span id={`acm-long-${principal?.id ?? "new"}`}>How long</span>
        <div className="acm-seg is-small" role="radiogroup" aria-labelledby={`acm-long-${principal?.id ?? "new"}`}>
          <button type="button" role="radio" aria-checked={!timeBound} className={!timeBound ? "is-on" : undefined} onClick={() => setTimeBound(false)}>
            Permanent
          </button>
          <button type="button" role="radio" aria-checked={timeBound} className={timeBound ? "is-on" : undefined} onClick={() => setTimeBound(true)}>
            <Hourglass size={12} aria-hidden="true" /> Time-bound
          </button>
        </div>
      </div>
      {timeBound && (
        <div className="acm-presets" role="radiogroup" aria-label="For how long">
          {DURATIONS.map((d) => (
            <button key={d.hours} type="button" role="radio" aria-checked={preset === d.hours} className={preset === d.hours ? "is-on" : undefined} onClick={() => setPreset(d.hours)}>
              {d.label}
            </button>
          ))}
          <button type="button" role="radio" aria-checked={!preset} className={!preset ? "is-on" : undefined} onClick={chooseUntil}>
            Until…
          </button>
        </div>
      )}
      {timeBound && !preset && (
        <label className="acm-assign-why">
          <span>Until ({zoneName(timeZone)})</span>
          <input type="datetime-local" value={until} min={zonedInput(from + MINUTE_MS, timeZone)} max={zonedInput(from + MAX_SPAN_MS, timeZone)} onChange={(e) => setUntil(e.target.value)} required />
        </label>
      )}
      <div className="acm-assign-line">
        <span id={`acm-start-${principal?.id ?? "new"}`}>Starts</span>
        <div className="acm-seg is-small" role="radiogroup" aria-labelledby={`acm-start-${principal?.id ?? "new"}`}>
          <button type="button" role="radio" aria-checked={!later} className={!later ? "is-on" : undefined} onClick={() => setLater(false)}>
            Now
          </button>
          <button type="button" role="radio" aria-checked={later} className={later ? "is-on" : undefined} onClick={chooseLater}>
            <CalendarClock size={12} aria-hidden="true" /> Later
          </button>
        </div>
        {later && <input type="datetime-local" className="acm-assign-start" aria-label={`Starts (${zoneName(timeZone)})`} value={startValue} min={zonedInput(now, timeZone)} max={zonedInput(now + MAX_SPAN_MS, timeZone)} onChange={(e) => setStartValue(e.target.value)} required />}
      </div>
      <label className="acm-assign-why">
        <span>Justification{needsWhy ? "" : " (optional)"}</span>
        <input value={justification} maxLength={200} onChange={(e) => setJustification(e.target.value)} placeholder={timeBound ? "Why, e.g. covering the night shift" : PRIVILEGED.has(roleId) ? "Why this person needs full control" : "Why this role"} required={needsWhy} />
      </label>
      {(problem || error) && <p className="acm-error">{problem ?? error}</p>}
      {preview && !problem && (
        <p className={`acm-preview${timeBound ? " is-timebound" : ""}`}>
          {timeBound ? <Hourglass size={13} aria-hidden="true" /> : scheduled ? <CalendarClock size={13} aria-hidden="true" /> : <ShieldCheck size={13} aria-hidden="true" />}
          <span>
            {preview}
            {(timeBound || scheduled) && <small> Times are {zoneName(timeZone)}.</small>}
          </span>
        </p>
      )}
      <div className="acm-assign-foot">
        <small>{needsWhy && !justification.trim() ? (timeBound ? "Time-bound access needs a justification" : `${role?.name ?? "This role"} needs a justification`) : ""}</small>
        <button type="submit" className="btn-primary acm-btn" disabled={!roleId || busy || Boolean(problem) || (needsWhy && !justification.trim()) || (fresh && !upn.trim())} data-perm="access.manage">
          {busy ? <LoaderCircle size={14} className="spin" aria-hidden="true" /> : <ShieldCheck size={14} aria-hidden="true" />} {fresh ? "Add" : scheduled ? "Schedule" : "Assign"}
        </button>
      </div>
    </form>
  );
}

/**
 * One role assignment: role, where it stands (permanent, time-bound, scheduled, ended), how it applies, who granted it,
 * when and why, what changed since; Extend (or Set an end, or Change) and End now for people who manage access.
 */
function AssignmentRow({ a, timeZone, now, onChanged }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const state = stateOf(a, now);
  const remove = async () => {
    if (!window.confirm(`Remove ${a.roleName} from ${a.principalName}${state === "expired" ? " (it has ended)" : ""}? The audit log keeps the record.`)) return;
    setBusy(true);
    setError(null);
    try {
      await api.removeAssignment(a.id);
      onChanged();
    } catch (e) {
      setError(e.message);
      setBusy(false);
    }
  };
  const done = async () => {
    setOpen(false);
    await onChanged();
  };
  return (
    <li className={`acm-asg is-${state}`}>
      <div className="acm-asg-top">
        <RoleChip name={a.roleName} colour={a.roleColour} />
        <AssignmentState a={a} timeZone={timeZone} now={now} />
        {a.inherited ? (
          <span className="acm-via" title="Through a group: change it on the group">
            <UsersRound size={12} aria-hidden="true" /> {a.via}
          </span>
        ) : (
          (state === "active" || state === "expired") && (
            <button type="button" className="acm-icon-btn" onClick={remove} disabled={busy} aria-label={`Remove ${a.roleName}`} title={state === "expired" ? "Remove it from the list" : "Remove this assignment"} data-perm="access.manage">
              {busy ? <LoaderCircle size={14} className="spin" aria-hidden="true" /> : <Trash2 size={14} aria-hidden="true" />}
            </button>
          )
        )}
      </div>
      <small>
        {[a.assignedBy?.name ? `Assigned by ${a.assignedBy.name}` : "Assigned", when(a.assignedAt, timeZone)].join(" · ")}
        {a.justification ? ` · “${a.justification}”` : ""}
      </small>
      {a.history?.length > 0 && (
        <ul className="acm-asg-history">
          {a.history
            .slice(-3)
            .reverse()
            .map((h) => (
              <li key={`${h.at}-${h.action}`}>
                {h.action} by {h.by?.name ?? "an administrator"} · {when(h.at, timeZone)} · {h.detail}
                {h.justification ? ` · “${h.justification}”` : ""}
              </li>
            ))}
        </ul>
      )}
      {a.remindedAt && state !== "expired" && <small className="acm-asg-note">Reminded {when(a.remindedAt, timeZone)} that it ends soon</small>}
      {!a.inherited && <TimeActions a={a} timeZone={timeZone} now={now} onDone={done} open={open} onToggle={() => setOpen((v) => !v)} />}
      {open && <ChangeTime a={a} timeZone={timeZone} now={now} onDone={done} onCancel={() => setOpen(false)} />}
      {error && <p className="acm-error">{error}</p>}
    </li>
  );
}

function UserDetail({ user, data, timeZone, now, me, assignments, groups, onClose, reload }) {
  const presenter = user.id === data.presenter.id;
  const active = assignments.filter((a) => applies(a, now));
  const upcoming = assignments.filter((a) => stateOf(a, now) === "scheduled");
  const roles = [...new Map(active.map((a) => [a.roleId, data.roles.find((r) => r.id === a.roleId)])).values()].filter(Boolean);
  // A role held permanently isn't offered again; one held for a time can be given for another window (after it ends).
  const direct = new Set(assignments.filter((a) => !a.inherited && stateOf(a, now) === "active").map((a) => a.roleId));
  const notes = windowNotes(assignments.filter((a) => !a.inherited), timeZone, now);
  const canViewAs = me?.canViewAs && !presenter && user.id !== me?.identity?.id && user.accountEnabled;
  return (
    <aside className="acm-detail" aria-label={user.displayName}>
      <div className="acm-detail-head">
        <PersonMark name={user.displayName} presenter={presenter} id={user.id} size={52} />
        <span className="acm-detail-who">
          <strong>{user.displayName}</strong>
          <small title={user.userPrincipalName}>{user.userPrincipalName}</small>
          <span className="acm-tags">
            <span className={`chip ${user.userType === "Guest" ? "chip-warn" : "chip-muted"}`} data-raw>
              {user.userType}
            </span>
            {!user.accountEnabled && <span className="chip chip-bad">Disabled</span>}
            {presenter && <span className="chip chip-info">Presenter · the console's identity while sign-in is off</span>}
          </span>
        </span>
        <button type="button" className="acm-icon-btn" onClick={onClose} aria-label="Close">
          <X size={16} aria-hidden="true" />
        </button>
      </div>
      <div className="acm-detail-body">
        <dl className="acm-facts is-tight">
          {user.jobTitle && (
            <div>
              <dt>Job title</dt>
              <dd>{user.jobTitle}</dd>
            </div>
          )}
          {user.department && (
            <div>
              <dt>Department</dt>
              <dd>{user.department}</dd>
            </div>
          )}
          <div>
            <dt>Groups</dt>
            <dd>{groups.length ? groups.map((g) => g.displayName).join(", ") : <em>None</em>}</dd>
          </div>
          <div>
            <dt>Source</dt>
            <dd>
              <EntraTag />
            </dd>
          </div>
          <div className="is-wide">
            <dt>Object ID</dt>
            <dd className="acm-id">{user.id}</dd>
          </div>
        </dl>
        {canViewAs && (
          <button type="button" className="btn-secondary acm-btn acm-viewas" onClick={() => accessStore.viewAs(user)}>
            <Eye size={15} aria-hidden="true" /> View the app as {user.displayName.split(" ")[0]}
          </button>
        )}
        <h4 className="acm-sub">
          Role assignments <span>{active.length}</span>
          {upcoming.length > 0 && <em className="acm-sub-note">{upcoming.length} scheduled</em>}
        </h4>
        {assignments.length ? (
          <ul className="acm-asgs">
            {sorted(assignments, now).map((a) => (
              <AssignmentRow key={`${a.id}-${a.via}`} a={a} timeZone={timeZone} now={now} onChanged={reload} />
            ))}
          </ul>
        ) : (
          <p className="acm-empty">
            <CircleSlash size={15} aria-hidden="true" /> No role: {user.displayName.split(" ")[0]} can open About only.
          </p>
        )}
        <AssignForm principalType="user" principal={user} roles={data.roles} held={direct} notes={notes} timeZone={timeZone} onDone={reload} />
        <h4 className="acm-sub">Effective permissions</h4>
        <EffectivePermissions roles={roles} data={data} />
      </div>
    </aside>
  );
}

/** A person of another organisation (Microsoft 365 Copilot in a partner's tenant): their roles, by account name. */
function ExternalDetail({ person, data, timeZone, now, onClose, reload }) {
  const active = person.list.filter((a) => applies(a, now));
  const fallback = data.external?.defaultRole ?? null;
  const assigned = [...new Map(active.map((a) => [a.roleId, data.roles.find((r) => r.id === a.roleId)])).values()].filter(Boolean);
  const roles = assigned.length ? assigned : [data.roles.find((r) => r.id === fallback?.id)].filter(Boolean);
  return (
    <aside className="acm-detail" aria-label={person.displayName}>
      <div className="acm-detail-head">
        <PersonMark name={person.displayName} size={52} />
        <span className="acm-detail-who">
          <strong>{person.displayName}</strong>
          <small title={person.upn}>{person.upn}</small>
          <span className="acm-tags">
            <span className="chip chip-warn">Another organisation</span>
            <span className={`chip ${person.linked ? "chip-info" : "chip-muted"}`}>{person.linked ? "Signed in · account linked" : "Not signed in yet"}</span>
          </span>
        </span>
        <button type="button" className="acm-icon-btn" onClick={onClose} aria-label="Close">
          <X size={16} aria-hidden="true" />
        </button>
      </div>
      <div className="acm-detail-body">
        <dl className="acm-facts is-tight">
          <div className="is-wide">
            <dt>Organisation (tenant)</dt>
            <dd className="acm-id">{person.tenantId ?? "Any allowed organisation, until they sign in"}</dd>
          </div>
          {person.objectId && (
            <div className="is-wide">
              <dt>Object ID in their organisation</dt>
              <dd className="acm-id">{person.objectId}</dd>
            </div>
          )}
          <div className="is-wide">
            <dt>Signs in with</dt>
            <dd>Microsoft Entra ID, through Microsoft 365 Copilot</dd>
          </div>
        </dl>
        <h4 className="acm-sub">
          Role assignments <span>{active.length}</span>
        </h4>
        <ul className="acm-asgs">
          {sorted(person.list, now).map((a) => (
            <AssignmentRow key={a.id} a={a} timeZone={timeZone} now={now} onChanged={reload} />
          ))}
        </ul>
        {!active.length && <p className="acm-empty">{fallback ? `No role of their own: they get ${fallback.name}, the default for other organisations.` : "No role: they can sign in, but use nothing."}</p>}
        <AssignForm principalType="external" principal={person} roles={data.roles} held={new Set(person.list.filter((a) => stateOf(a, now) === "active").map((a) => a.roleId))} notes={windowNotes(person.list, timeZone, now)} timeZone={timeZone} onDone={reload} />
        <h4 className="acm-sub">Effective permissions</h4>
        <EffectivePermissions roles={roles} data={data} />
      </div>
    </aside>
  );
}

/** Adds a person of another allowed organisation by the account name they sign in with (they are not in the directory). */
function ExternalAdd({ data, timeZone, onClose, onDone }) {
  return (
    <aside className="acm-detail" aria-label="Add a person of another organisation">
      <div className="acm-detail-head">
        <span className="acm-group-mark">
          <Globe size={24} aria-hidden="true" />
        </span>
        <span className="acm-detail-who">
          <strong>A person of another organisation</strong>
          <small>Uses the agents in Microsoft 365 Copilot, signed in to their own organisation</small>
        </span>
        <button type="button" className="acm-icon-btn" onClick={onClose} aria-label="Close">
          <X size={16} aria-hidden="true" />
        </button>
      </div>
      <div className="acm-detail-body">
        <p className="acm-note">They are not in your directory, so nothing is looked up: type the account name they sign in with. Their first sign-in links it to their Microsoft Entra account, and it follows that account from then on.</p>
        <AssignForm principalType="external" principal={null} roles={data.roles} held={new Set()} tenants={data.external?.tenants ?? []} timeZone={timeZone} onDone={onDone} />
      </div>
    </aside>
  );
}

function GroupDetail({ group, data, timeZone, now, onClose, reload }) {
  const assignments = data.assignments.filter((a) => a.principalType === "group" && a.principalId === group.id);
  const members = group.memberIds.map((id) => data.directory.users.find((u) => u.id === id)).filter(Boolean);
  const held = new Set(assignments.filter((a) => stateOf(a, now) === "active").map((a) => a.roleId));
  const current = assignments.filter((a) => applies(a, now));
  return (
    <aside className="acm-detail" aria-label={group.displayName}>
      <div className="acm-detail-head">
        <span className="acm-group-mark">
          <UsersRound size={24} aria-hidden="true" />
        </span>
        <span className="acm-detail-who">
          <strong>{group.displayName}</strong>
          <small>{group.mail ?? group.description ?? `${group.kind} group`}</small>
          <span className="acm-tags">
            <span className="chip chip-muted">{group.kind}</span>
            <span className="chip chip-muted">
              {members.length} member{members.length === 1 ? "" : "s"}
            </span>
          </span>
        </span>
        <button type="button" className="acm-icon-btn" onClick={onClose} aria-label="Close">
          <X size={16} aria-hidden="true" />
        </button>
      </div>
      <div className="acm-detail-body">
        {group.description && <p className="acm-note">{group.description}</p>}
        <h4 className="acm-sub">
          Role assignments <span>{current.length}</span>
        </h4>
        {assignments.length ? (
          <ul className="acm-asgs">
            {sorted(assignments, now).map((a) => (
              <AssignmentRow key={a.id} a={a} timeZone={timeZone} now={now} onChanged={reload} />
            ))}
          </ul>
        ) : (
          <p className="acm-empty">No role: members get nothing through this group.</p>
        )}
        <p className="acm-note">Every member gets the group's roles while they apply, and loses them when they leave the group in Microsoft Entra ID.</p>
        <AssignForm principalType="group" principal={group} roles={data.roles} held={held} notes={windowNotes(assignments, timeZone, now)} timeZone={timeZone} onDone={reload} />
        <h4 className="acm-sub">
          Members <span>{members.length}</span>
        </h4>
        <ul className="acm-members">
          {members.map((u) => (
            <li key={u.id}>
              <PersonMark name={u.displayName} presenter={u.id === data.presenter.id} id={u.id} size={26} />
              <span>
                <strong>{u.displayName}</strong>
                <small>{u.userPrincipalName}</small>
              </span>
            </li>
          ))}
          {!members.length && <li className="acm-empty">No user members{group.otherMembers ? ` (${group.otherMembers} devices or service principals)` : ""}.</li>}
        </ul>
      </div>
    </aside>
  );
}

/** "until 29 Nov 07:00" / "scheduled 28 Nov 19:00" for the roles someone holds for a time: said next to the role when assigning it again. */
function windowNotes(list, timeZone, now) {
  const notes = new Map();
  for (const a of list) {
    const state = stateOf(a, now);
    if (state === "time-bound") notes.set(a.roleId, `has it until ${at(a.expiresAt, timeZone)}`);
    else if (state === "scheduled" && !notes.has(a.roleId)) notes.set(a.roleId, `scheduled from ${at(a.startsAt, timeZone)}`);
  }
  return notes;
}

/** Users and groups from Microsoft Entra ID with their roles: search, filter, assign (for a time too), view as. */
export default function AccessUsers({ data, reload, timeZone, me }) {
  const now = useNow(30_000);
  const [mode, setMode] = useState("users");
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("all");
  const [accessFilter, setAccessFilter] = useState("all");
  const [selected, setSelected] = useState(null);
  const { users, groups } = data.directory;
  const groupsByUser = useMemo(() => {
    const map = new Map();
    for (const g of groups) for (const id of g.memberIds) map.set(id, [...(map.get(id) ?? []), g]);
    return map;
  }, [groups]);
  const assignmentsOf = (userId) => [
    ...data.assignments.filter((a) => a.principalType === "user" && a.principalId === userId).map((a) => ({ ...a, via: "Direct" })),
    ...(groupsByUser.get(userId) ?? []).flatMap((g) => data.assignments.filter((a) => a.principalType === "group" && a.principalId === g.id).map((a) => ({ ...a, via: g.displayName, inherited: true }))),
  ];
  const rows = users.map((u) => {
    const all = assignmentsOf(u.id);
    const list = all.filter((a) => applies(a, now));
    return { user: u, all, roles: [...new Map(list.map((a) => [a.roleId, a])).values()], upcoming: all.filter((a) => stateOf(a, now) === "scheduled") };
  });
  const shown = rows.filter(({ user: u, all, roles }) => {
    if (filter === "assigned" && !roles.length) return false;
    if (filter === "none" && roles.length) return false;
    if (filter === "guests" && u.userType !== "Guest") return false;
    if (!showsAs(all, accessFilter, now)) return false;
    return matches(query, u.displayName, u.userPrincipalName, u.jobTitle, u.department, roles.map((a) => a.roleName).join(" "));
  });
  const groupAssignments = (g) => data.assignments.filter((a) => a.principalType === "group" && a.principalId === g.id);
  const shownGroups = groups.filter((g) => showsAs(groupAssignments(g), accessFilter, now) && matches(query, g.displayName, g.description, g.kind));
  // People of other organisations (Microsoft 365 Copilot in a partner's tenant): one row per account name.
  const ext = data.external ?? { tenants: [], defaultRole: null };
  const externals = useMemo(() => {
    const people = new Map();
    for (const a of data.assignments.filter((x) => x.principalType === "external")) {
      const p = people.get(a.principalUpn) ?? { upn: a.principalUpn, displayName: a.principalName, tenantId: null, objectId: null, linked: false, list: [] };
      p.list.push({ ...a, via: "Direct" });
      p.tenantId ??= a.tenantId ?? null;
      p.objectId ??= a.objectId ?? null;
      p.linked ||= Boolean(a.objectId);
      if (a.objectId) p.displayName = a.principalName;
      people.set(a.principalUpn, p);
    }
    return [...people.values()];
  }, [data.assignments]);
  const externalRoles = (p) => [...new Map(p.list.filter((a) => applies(a, now)).map((a) => [a.roleId, a])).values()];
  const showExternal = ext.tenants.length > 0 || externals.length > 0;
  const shownExternal = externals.filter((p) => showsAs(p.list, accessFilter, now) && matches(query, p.displayName, p.upn, p.tenantId, externalRoles(p).map((a) => a.roleName).join(" ")));
  const pick = (type, id) => setSelected((s) => (s?.type === type && s.id === id ? null : { type, id }));
  const user = selected?.type === "user" ? users.find((u) => u.id === selected.id) : null;
  const group = selected?.type === "group" ? groups.find((g) => g.id === selected.id) : null;
  const person = selected?.type === "external" ? externals.find((p) => p.upn === selected.id) : null;
  const adding = selected?.type === "external-new";
  const dir = data.directory;
  // Entra ID may not have job titles or departments: the column shows only when someone has one.
  const titles = users.some((u) => u.jobTitle || u.department);
  // The badges under a list's roles: the time-bound one that ends first and the scheduled one that starts first (the
  // ended ones too while the list shows them).
  const badges = (list) => {
    const by = (state, key) => list.filter((a) => stateOf(a, now) === state).sort((x, y) => Date.parse(x[key]) - Date.parse(y[key]))[0];
    return [by("time-bound", "expiresAt"), by("scheduled", "startsAt"), accessFilter === "expired" ? by("expired", "expiresAt") : null].filter(Boolean);
  };
  const badgesOf = (list) => {
    const shownBadges = badges(list);
    return shownBadges.length ? (
      <span className="acm-tbs">
        {shownBadges.map((a) => (
          <TimeBadge key={a.id} a={a} timeZone={timeZone} now={now} />
        ))}
      </span>
    ) : null;
  };
  const scheduledChips = (list) => list.filter((a) => stateOf(a, now) === "scheduled").map((a) => <RoleChip key={`s-${a.id}`} name={a.roleName} colour={a.roleColour} startsAt={a.startsAt} expiresAt={a.expiresAt} small />);
  return (
    <div className="acm-page">
      <PageHead
        icon={Users}
        title="Users & groups"
        actions={
          <div className="acm-seg" role="radiogroup" aria-label="Show">
            <button type="button" role="radio" aria-checked={mode === "users"} className={mode === "users" ? "is-on" : undefined} onClick={() => setMode("users")}>
              Users · {users.length}
            </button>
            <button type="button" role="radio" aria-checked={mode === "groups"} className={mode === "groups" ? "is-on" : undefined} onClick={() => setMode("groups")}>
              Groups · {groups.length}
            </button>
            {showExternal && (
              <button type="button" role="radio" aria-checked={mode === "external"} className={mode === "external" ? "is-on" : undefined} onClick={() => setMode("external")}>
                Other organisations · {externals.length}
              </button>
            )}
          </div>
        }
      >
        People and groups from Microsoft Entra ID, with their roles: permanent, time-bound (they end by themselves) or scheduled to start later{showExternal ? "; and people of other organisations who use the agents in Microsoft 365 Copilot" : ""}.
      </PageHead>
      <div className="acm-toolbar">
        <label className="acm-search">
          <Search size={14} aria-hidden="true" />
          <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={mode === "users" ? "Search name, account, role…" : mode === "external" ? "Search name, account, organisation…" : "Search groups…"} aria-label="Search" />
        </label>
        {mode === "users" && (
          <div className="acm-filters" role="radiogroup" aria-label="People">
            {FILTERS.map((f) => (
              <button key={f.id} type="button" role="radio" aria-checked={filter === f.id} className={filter === f.id ? "is-on" : undefined} onClick={() => setFilter(f.id)} data-raw={f.id === "guests" || undefined}>
                {f.label}
              </button>
            ))}
          </div>
        )}
        <div className="acm-filters is-access" role="radiogroup" aria-label="Access">
          <span className="acm-filters-label" aria-hidden="true">
            Access
          </span>
          {ACCESS_FILTERS.map((f) => (
            <button key={f.id} type="button" role="radio" aria-checked={accessFilter === f.id} className={accessFilter === f.id ? "is-on" : undefined} onClick={() => setAccessFilter(f.id)}>
              {f.label}
            </button>
          ))}
        </div>
        {mode === "external" ? (
          <>
            <button type="button" className="btn-secondary acm-btn" onClick={() => setSelected({ type: "external-new", id: "new" })} disabled={!ext.tenants.length} title={ext.tenants.length ? undefined : "Add the organisation's tenant ID to COPILOT_ENTRA_ALLOWED_TENANTS first"} data-perm="access.manage">
              <UserPlus size={14} aria-hidden="true" /> Add a person
            </button>
            <span className="acm-source">
              <Globe size={14} aria-hidden="true" />
              <small data-raw>
                {ext.tenants.length ? `Allowed: ${ext.tenants.join(", ")}` : "No other organisation allowed (COPILOT_ENTRA_ALLOWED_TENANTS)"} · without a role here: {ext.defaultRole?.name ?? "nothing"}
              </small>
            </span>
          </>
        ) : (
          <span className="acm-source">
            <EntraTag>{dir.organisation?.name ?? "Microsoft Entra ID"}</EntraTag>
            <small>
              {dir.source === "live" ? "synced" : "snapshot"} {when(dir.syncedAt, timeZone)}
            </small>
          </span>
        )}
      </div>
      <div className={`acm-split${user || group || person || adding ? " has-detail" : ""}`}>
        <div className="acm-table-wrap">
          {mode === "users" ? (
            <table className="acm-table">
              <thead>
                <tr>
                  <th scope="col">User</th>
                  {titles && (
                    <th scope="col" className="acm-hide-narrow">
                      Job title · department
                    </th>
                  )}
                  <th scope="col">Roles</th>
                  <th scope="col">Account</th>
                </tr>
              </thead>
              <tbody>
                {shown.map(({ user: u, all, roles }) => (
                  <tr key={u.id} className={selected?.id === u.id ? "is-selected" : undefined} onClick={() => pick("user", u.id)}>
                    <td>
                      <button type="button" className="acm-row-btn" aria-pressed={selected?.id === u.id} onClick={(e) => (e.stopPropagation(), pick("user", u.id))}>
                        <PersonMark name={u.displayName} presenter={u.id === data.presenter.id} id={u.id} size={32} />
                        <span>
                          <strong>
                            {u.displayName}
                            {u.id === data.presenter.id && <em className="acm-you">Presenter</em>}
                          </strong>
                          <small>{u.userPrincipalName}</small>
                        </span>
                      </button>
                    </td>
                    {titles && <td className="acm-muted acm-hide-narrow">{[u.jobTitle, u.department].filter(Boolean).join(" · ") || "—"}</td>}
                    <td>
                      <span className="acm-chips">
                        {roles.slice(0, 3).map((a) => (
                          <RoleChip key={a.roleId} name={a.roleName} colour={a.roleColour} via={a.via} expiresAt={a.expiresAt} small />
                        ))}
                        {roles.length > 3 && <span className="acm-more">+{roles.length - 3}</span>}
                        {scheduledChips(all.filter((a) => !roles.some((r) => r.roleId === a.roleId)))}
                        {!roles.length && !all.some((a) => stateOf(a, now) === "scheduled") && <span className="acm-muted">—</span>}
                      </span>
                      {badgesOf(all)}
                    </td>
                    <td>
                      <span className={`acm-acct${u.accountEnabled ? "" : " is-off"}`}>
                        <i aria-hidden="true" />
                        {u.accountEnabled ? u.userType : "Disabled"}
                      </span>
                    </td>
                  </tr>
                ))}
                {!shown.length && (
                  <tr>
                    <td colSpan={titles ? 4 : 3} className="acm-empty-cell">
                      {accessFilter === "all" ? "Nobody matches." : `Nobody with ${ACCESS_FILTERS.find((f) => f.id === accessFilter).label.toLowerCase()} access matches.`}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          ) : mode === "groups" ? (
            <table className="acm-table">
              <thead>
                <tr>
                  <th scope="col">Group</th>
                  <th scope="col" className="acm-hide-narrow">
                    Type
                  </th>
                  <th scope="col">Members</th>
                  <th scope="col">Roles</th>
                </tr>
              </thead>
              <tbody>
                {shownGroups.map((g) => {
                  const all = groupAssignments(g);
                  const roles = all.filter((a) => applies(a, now));
                  return (
                    <tr key={g.id} className={selected?.id === g.id ? "is-selected" : undefined} onClick={() => pick("group", g.id)}>
                      <td>
                        <button type="button" className="acm-row-btn" aria-pressed={selected?.id === g.id} onClick={(e) => (e.stopPropagation(), pick("group", g.id))}>
                          <span className="acm-group-mark is-small">
                            <UsersRound size={16} aria-hidden="true" />
                          </span>
                          <span>
                            <strong>{g.displayName}</strong>
                            <small>{g.description ?? g.mail ?? "—"}</small>
                          </span>
                        </button>
                      </td>
                      <td className="acm-muted acm-hide-narrow">{g.kind}</td>
                      <td className="acm-num">{g.memberIds.length}</td>
                      <td>
                        <span className="acm-chips">
                          {roles.map((a) => (
                            <RoleChip key={a.id} name={a.roleName} colour={a.roleColour} expiresAt={a.expiresAt} small />
                          ))}
                          {scheduledChips(all)}
                          {!roles.length && !all.some((a) => stateOf(a, now) === "scheduled") && <span className="acm-muted">—</span>}
                        </span>
                        {badgesOf(all)}
                      </td>
                    </tr>
                  );
                })}
                {!shownGroups.length && (
                  <tr>
                    <td colSpan={4} className="acm-empty-cell">
                      No group matches.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          ) : (
            <table className="acm-table">
              <thead>
                <tr>
                  <th scope="col">Person</th>
                  <th scope="col" className="acm-hide-narrow">
                    Organisation
                  </th>
                  <th scope="col">Roles</th>
                  <th scope="col">Sign-in</th>
                </tr>
              </thead>
              <tbody>
                {shownExternal.map((p) => (
                  <tr key={p.upn} className={selected?.id === p.upn ? "is-selected" : undefined} onClick={() => pick("external", p.upn)}>
                    <td>
                      <button type="button" className="acm-row-btn" aria-pressed={selected?.id === p.upn} onClick={(e) => (e.stopPropagation(), pick("external", p.upn))}>
                        <PersonMark name={p.displayName} size={32} />
                        <span>
                          <strong>{p.displayName}</strong>
                          <small>{p.upn}</small>
                        </span>
                      </button>
                    </td>
                    <td className="acm-muted acm-hide-narrow" data-raw>
                      {p.tenantId ?? "Any allowed"}
                    </td>
                    <td>
                      <span className="acm-chips">
                        {externalRoles(p).map((a) => (
                          <RoleChip key={a.roleId} name={a.roleName} colour={a.roleColour} expiresAt={a.expiresAt} small />
                        ))}
                        {scheduledChips(p.list)}
                        {!externalRoles(p).length && !p.list.some((a) => stateOf(a, now) === "scheduled") && <span className="acm-muted">—</span>}
                      </span>
                      {badgesOf(p.list)}
                    </td>
                    <td>
                      <span className={`acm-acct${p.linked ? "" : " is-off"}`}>
                        <i aria-hidden="true" />
                        {p.linked ? "Account linked" : "Not yet"}
                      </span>
                    </td>
                  </tr>
                ))}
                {!shownExternal.length && (
                  <tr>
                    <td colSpan={4} className="acm-empty-cell">
                      {externals.length ? "Nobody matches." : `Nobody added yet: people of the allowed organisations sign in with ${ext.defaultRole ? `${ext.defaultRole.name}, the default` : "no role until you add them here"}.`}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          )}
        </div>
        {user && <UserDetail key={user.id} user={user} data={data} timeZone={timeZone} now={now} me={me} assignments={assignmentsOf(user.id)} groups={groupsByUser.get(user.id) ?? []} onClose={() => setSelected(null)} reload={reload} />}
        {group && <GroupDetail key={group.id} group={group} data={data} timeZone={timeZone} now={now} onClose={() => setSelected(null)} reload={reload} />}
        {person && <ExternalDetail key={person.upn} person={person} data={data} timeZone={timeZone} now={now} onClose={() => setSelected(null)} reload={reload} />}
        {adding && (
          <ExternalAdd
            data={data}
            timeZone={timeZone}
            onClose={() => setSelected(null)}
            onDone={async (upn) => {
              await reload();
              if (upn) setSelected({ type: "external", id: upn });
            }}
          />
        )}
      </div>
    </div>
  );
}
