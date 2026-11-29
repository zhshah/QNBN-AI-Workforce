import { useCallback, useEffect, useMemo, useState } from "react";
import { ArrowRight, Bot, CalendarClock, CircleCheck, CloudDownload, Eye, Grid3x3, Hourglass, KeyRound, LayoutDashboard, LoaderCircle, LockKeyhole, ScrollText, ShieldAlert, ShieldCheck, ShieldUser, TriangleAlert, UserCheck, Users } from "lucide-react";
import { api } from "../../api.js";
import { can, useAccess } from "./accessStore.js";
import { applies, EntraTag, PageHead, PersonMark, RoleChip, stateOf, useNow, when } from "./accessKit.jsx";
import { EndingSoon } from "./AccessTimebound.jsx";
import AccessUsers from "./AccessUsers.jsx";
import AccessRoles, { PermissionMatrix } from "./AccessRoles.jsx";
import AccessAgents from "./AccessAgents.jsx";
import AccessApprovers from "./AccessApprovers.jsx";
import AccessAudit, { actorLookup, AuditRow } from "./AccessAudit.jsx";
import "./access.css";

export const ACCESS_TABS = [
  { id: "overview", label: "Overview", sub: "Tenant, review, enforcement", icon: LayoutDashboard },
  { id: "users", label: "Users & groups", sub: "From Microsoft Entra ID", icon: Users },
  { id: "roles", label: "Roles", sub: "Built-in and custom", icon: KeyRound },
  { id: "matrix", label: "Permissions matrix", sub: "Roles × permissions", icon: Grid3x3 },
  { id: "agents", label: "AI agents", sub: "Each agent's permissions", icon: Bot },
  { id: "approvers", label: "Approvers", sub: "Who approves what agents ask", icon: UserCheck },
  { id: "audit", label: "Audit log", sub: "Who changed what, when", icon: ScrollText },
];

const LEVEL = { high: ["High", "bad"], medium: ["Medium", "warn"], low: ["Low", "info"] };

function Kpi({ icon: Icon, label, value, detail, onClick }) {
  return (
    <button type="button" className="acm-kpi" onClick={onClick}>
      <span className="acm-kpi-icon">
        <Icon size={18} aria-hidden="true" />
      </span>
      <span className="acm-kpi-text">
        <small>{label}</small>
        <strong>{value}</strong>
        <em>{detail}</em>
      </span>
    </button>
  );
}

/** A person's roles as chips, time-bound ones with their end. */
function RoleChips({ roles, timeZone, empty = "No role assigned" }) {
  if (!roles.length) return <em className="acm-muted">{empty}</em>;
  return (
    <span className="acm-chips">
      {roles.map((r) => (
        <RoleChip key={`${r.id}-${r.via ?? ""}`} name={r.name} colour={r.colour} via={r.via} expiresAt={r.expiresAt} showEnd timeZone={timeZone} small />
      ))}
    </span>
  );
}

/** The roles that apply to someone now from the console's assignments (directly and through their groups), each once. */
function rolesOf(data, id, now) {
  if (!id) return [];
  const groups = new Map(data.directory.groups.filter((g) => g.memberIds.includes(id)).map((g) => [g.id, g]));
  const mine = data.assignments.filter((a) => applies(a, now) && ((a.principalType === "user" && a.principalId === id) || (a.principalType === "group" && groups.has(a.principalId))));
  return [...new Map(mine.map((a) => [a.roleId, { id: a.roleId, name: a.roleName, colour: a.roleColour, expiresAt: a.expiresAt, via: a.principalType === "group" ? `Group · ${a.principalName}` : "Direct" }])).values()];
}

/**
 * Who is signed in to this console: their Microsoft Entra ID photo, name, job title, account and roles (time-bound ones
 * with their end), how they signed in and how each request is enforced. While an administrator previews a colleague
 * (View as), both: who is signed in, and whose roles the console uses. While sign-in is off, the presenter it acts as.
 */
function SignedInCard({ data, me, timeZone, now }) {
  const presenter = data.presenter;
  const account = me?.account?.kind === "person" ? me.account : null;
  const preview = Boolean(me?.viewAs);
  const signIn = Boolean(me?.signIn ?? data.signIn.required);
  const person = account ? { name: account.name, title: account.title, upn: account.upn, src: account.photo } : { name: presenter.name, title: presenter.jobTitle, upn: presenter.upn ?? null, presenter: true };
  // Previewing, `me.roles` are the colleague's: the signed-in person's own come from the assignments.
  const own = preview ? rolesOf(data, account?.id ?? me?.identity?.presenter?.id, now) : (me?.roles ?? []);
  const viewed = preview ? me.identity : null;
  const coverage = data.coverage;
  const organisation = data.directory.organisation?.name;
  const first = (name) => String(name ?? "").split(/\s+/)[0];
  return (
    <section className="acm-card acm-whoami" aria-labelledby="acm-whoami-title">
      <div className="acm-whoami-head">
        <small id="acm-whoami-title">{account ? "Signed in as" : signIn ? "Not signed in" : "This console acts as"}</small>
        <span className={`acm-pill ${preview ? "is-warn" : account ? "is-ok" : "is-muted"}`}>{preview ? "Previewing a colleague" : account ? "Signed in" : signIn ? "Signed out" : "Sign-in is off"}</span>
      </div>
      <div className="acm-whoami-me">
        <PersonMark name={person.name} presenter={Boolean(person.presenter)} src={person.src ?? null} size={56} />
        <span className="acm-whoami-who">
          <strong>{person.name}</strong>
          {person.title && !own.some((r) => r.name === person.title) && <em>{person.title}</em>}
          {person.upn && <small title={person.upn}>{person.upn}</small>}
        </span>
      </div>
      <div className="acm-whoami-roles">
        <small>{preview ? "Your own roles" : account ? "Your roles" : "Roles"}</small>
        <RoleChips roles={own} timeZone={timeZone} />
      </div>
      {viewed && (
        <div className="acm-whoami-as">
          <small>
            <Eye size={12} aria-hidden="true" /> The console uses the roles of
          </small>
          <div className="acm-whoami-me is-small">
            <PersonMark name={viewed.name} id={viewed.id} size={36} />
            <span className="acm-whoami-who">
              <strong>{viewed.name}</strong>
              {(viewed.jobTitle || viewed.upn) && <small>{[viewed.jobTitle, viewed.upn].filter(Boolean).join(" · ")}</small>}
            </span>
          </div>
          <RoleChips roles={me.roles} timeZone={timeZone} />
        </div>
      )}
      <dl className="acm-whoami-facts">
        <div>
          <dt>Sign-in</dt>
          <dd>{signIn ? <EntraTag>{organisation ? `Microsoft Entra ID · ${organisation}` : "Microsoft Entra ID"}</EntraTag> : <span>Off on this deployment{me?.identity?.signedInAs ? ` (signed in as ${me.identity.signedInAs})` : ""}</span>}</dd>
        </div>
        <div>
          <dt>Requests</dt>
          <dd>{preview ? `Each one runs with ${first(viewed.name)}'s roles until you exit View as; the audit log names you both.` : account ? "Each one runs as you, with your roles, and is checked on the server." : signIn ? "Sign in with Microsoft Entra ID: nothing runs before." : `Each one runs as ${presenter.name}; View as previews anyone's roles.`}</dd>
        </div>
      </dl>
      <div className="acm-enforce">
        <span>
          <LockKeyhole size={14} aria-hidden="true" /> Enforced on the server
        </span>
        {coverage ? (
          <>
            <span className="acm-bar" aria-hidden="true">
              <i style={{ width: `${(coverage.mapped / Math.max(1, coverage.routes)) * 100}%` }} />
            </span>
            <small>
              {coverage.mapped} of {coverage.routes} changing API routes need a named permission{coverage.globalAdmin?.length ? ` (${coverage.globalAdmin.length}, such as changing the industry, the Global Administrator's alone)` : ""}
              {coverage.unmapped.length ? `; ${coverage.unmapped.length} have no rule and are Global Administrator only` : ""}; each of the AI agents' {data.agents.operations.length} operations is checked by the engine as it runs.
            </small>
          </>
        ) : (
          <small>Measured when the app starts.</small>
        )}
      </div>
    </section>
  );
}

/** The tenant, who is signed in, the headline numbers, time-bound access ending soon, the access review and the changes. */
function Overview({ data, timeZone, me, onSection, reload }) {
  const now = useNow(30_000);
  const [syncing, setSyncing] = useState(false);
  const [syncError, setSyncError] = useState(null);
  const dir = data.directory;
  const active = data.assignments.filter((a) => applies(a, now));
  const timeBound = active.filter((a) => a.expiresAt).length;
  const scheduled = data.assignments.filter((a) => stateOf(a, now) === "scheduled").length;
  const custom = data.roles.filter((r) => !r.builtIn).length;
  const agents = data.agents.agents;
  const changed = agents.filter((a) => a.changed.length).length;
  const pending = data.agents.requests.filter((r) => r.status === "pending").length;
  const blocked = agents.reduce((n, a) => n + a.blockedToday, 0);
  const guests = dir.users.filter((u) => u.userType === "Guest").length;
  const idOf = useMemo(() => actorLookup(dir.users), [dir.users]);
  const sync = async (fresh = false) => {
    setSyncing(true);
    setSyncError(null);
    try {
      await api.syncDirectory(fresh);
      await reload();
    } catch (error) {
      setSyncError(error.message);
    } finally {
      setSyncing(false);
    }
  };
  // Graph refused the app's identity: once the permissions are granted, a read with a new token shows it at once.
  const refused = Boolean(dir.lastAttempt && !dir.lastAttempt.ok && dir.lastAttempt.missing?.length);
  return (
    <div className="acm-page acm-overview">
      <PageHead icon={LayoutDashboard} title="Overview">
        Who can see and change what, for people from Microsoft Entra ID and for every AI agent.
      </PageHead>
      <div className="acm-body">
        <div className="acm-ov-top">
          <section className="acm-card acm-tenant" aria-label="Directory">
            <div className="acm-tenant-head">
              <span className="acm-tenant-icon">
                <ShieldUser size={22} aria-hidden="true" />
              </span>
              <span>
                <small>Identity provider</small>
                <strong>Microsoft Entra ID</strong>
              </span>
              <button type="button" className="btn-secondary acm-btn" onClick={() => sync()} disabled={syncing || dir.syncing} data-perm="access.manage">
                {syncing ? <LoaderCircle size={15} className="spin" aria-hidden="true" /> : <CloudDownload size={15} aria-hidden="true" />} Sync now
              </button>
            </div>
            <dl className="acm-facts">
              <div>
                <dt>Tenant</dt>
                <dd>{dir.organisation?.name ?? "—"}</dd>
              </div>
              <div>
                <dt>Domain</dt>
                <dd>{dir.organisation?.domain ?? "—"}</dd>
              </div>
              <div>
                <dt>Directory</dt>
                <dd>
                  {dir.users.length} users · {dir.groups.length} groups
                </dd>
              </div>
              <div>
                <dt>{dir.source === "live" ? "Synced live" : "Snapshot"}</dt>
                <dd>{dir.syncedAt ? when(dir.syncedAt, timeZone) : "never"}</dd>
              </div>
            </dl>
            <p className="acm-note">
              Read with Microsoft Graph ({dir.graphPermissions.join(", ")}) by {dir.identity}.
              {dir.lastAttempt && !dir.lastAttempt.ok ? "" : " Sync now reads the directory again."}
            </p>
            {(syncError || (dir.lastAttempt && !dir.lastAttempt.ok)) && (
              <p className="acm-warn">
                <TriangleAlert size={14} aria-hidden="true" /> {syncError ?? dir.lastAttempt.message}
              </p>
            )}
            {refused && (
              <p className="acm-note">
                <button
                  type="button"
                  className="link-button"
                  onClick={() => sync(true)}
                  disabled={syncing || dir.syncing}
                  data-perm="access.manage"
                  title="Only once the permissions are granted: Azure keeps the identity's token for up to a day, and this reads with a new one that carries them. Asked before the grant, that one would lack them too."
                >
                  Just granted? Read with a new token
                </button>
              </p>
            )}
            {dir.lastAttempt?.ok && !syncError && (
              <p className="acm-ok">
                <CircleCheck size={14} aria-hidden="true" /> {dir.lastAttempt.message} · {when(dir.lastAttempt.at, timeZone)}
              </p>
            )}
          </section>
          <SignedInCard data={data} me={me} timeZone={timeZone} now={now} />
        </div>

        <div className="acm-kpis">
          <Kpi icon={Users} label="Users" value={dir.users.length} detail={<span data-raw>{`${dir.users.length - guests} member${dir.users.length - guests === 1 ? "" : "s"} · ${guests} guest${guests === 1 ? "" : "s"}`}</span>} onClick={() => onSection("users")} />
          <Kpi icon={ShieldCheck} label="Active assignments" value={active.length} detail={`${active.length - timeBound} permanent`} onClick={() => onSection("users")} />
          <Kpi icon={CalendarClock} label="Time-bound" value={timeBound + scheduled} detail={`${timeBound} active · ${scheduled} scheduled`} onClick={() => onSection("users")} />
          <Kpi icon={KeyRound} label="Roles" value={data.roles.length} detail={`${data.roles.length - custom} built-in · ${custom} custom`} onClick={() => onSection("roles")} />
          <Kpi icon={Bot} label="AI agents" value={agents.length} detail={changed ? `${changed} changed` : "on their defaults"} onClick={() => onSection("agents")} />
          <Kpi icon={Hourglass} label="Agent requests" value={pending} detail={`${blocked} blocked today`} onClick={() => onSection("agents")} />
        </div>

        <EndingSoon data={data} timeZone={timeZone} now={now} onSection={onSection} reload={reload} />

        <div className="acm-ov-cols">
          <section className="acm-card acm-review" aria-label="Access review">
            <h3>
              <ShieldAlert size={16} aria-hidden="true" /> Access review
              <span className={`chip ${data.risks.length ? "chip-warn" : "chip-ok"}`}>{data.risks.length ? `${data.risks.length} finding${data.risks.length === 1 ? "" : "s"}` : "No findings"}</span>
            </h3>
            {data.risks.length ? (
              <ul className="acm-risks">
                {data.risks.map((r) => (
                  <li key={`${r.title}-${r.detail}`} className={`is-${r.level}`}>
                    <span className={`acm-level is-${LEVEL[r.level][1]}`}>{LEVEL[r.level][0]}</span>
                    <span>
                      <strong>{r.title}</strong>
                      <small>{r.detail}</small>
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="acm-empty" data-raw>
                <CircleCheck size={16} aria-hidden="true" /> No standing privileged access, guest or disabled account with a role, or elevated agent to review.
              </p>
            )}
          </section>
          <section className="acm-card acm-recent" aria-label="Recent changes">
            <h3>
              <ScrollText size={16} aria-hidden="true" /> Recent changes
              <button type="button" className="link-button" onClick={() => onSection("audit")}>
                Audit log <ArrowRight size={13} aria-hidden="true" />
              </button>
            </h3>
            <ul className="acm-audit-mini">
              {data.audit.slice(0, 6).map((e) => (
                <AuditRow key={e.id} entry={e} timeZone={timeZone} idOf={idOf} compact />
              ))}
            </ul>
          </section>
        </div>
      </div>
    </div>
  );
}

/**
 * Access management: users and groups from Microsoft Entra ID with built-in and custom roles (permanent, time-bound or
 * scheduled), the permissions matrix, every AI agent's operations (elevate or restrict) and the audit log. `revision`
 * changes with each "access.updated" push, so every open console shows a change at once (time-bound access starting
 * and ending by itself too).
 */
export default function Access({ section, onSection, revision, config, team, onOpenWorkflow, onOpenAgent, onNavigate }) {
  const { me } = useAccess();
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const identity = me?.identity.id ?? null;
  // Viewing as someone without Access management: the app moves to a page they may open; nothing to load here.
  const canRead = can("view.access") || can("access.manage") || can("access.agents");
  const load = useCallback(
    () =>
      api.access().then(
        (d) => {
          setData(d);
          setError(null);
        },
        (e) => setError(e.message),
      ),
    [],
  );
  useEffect(() => {
    if (canRead) load();
  }, [load, revision, identity, canRead]);
  const current = ACCESS_TABS.some((t) => t.id === section) ? section : "overview";
  const counts = useMemo(
    () =>
      data && {
        users: `${data.directory.users.length} users · ${data.directory.groups.length} groups`,
        roles: `${data.roles.filter((r) => r.builtIn).length} built-in · ${data.roles.filter((r) => !r.builtIn).length} custom`,
        agents: data.agents.requests.filter((r) => r.status === "pending").length,
      },
    [data],
  );
  if (!data) return <div className="acm acm-loading">{error ? `Could not load Access management: ${error}` : "Loading Access management…"}</div>;
  const ctx = { data, reload: load, timeZone: config.timeZone, me, onSection, team, onOpenWorkflow, onOpenAgent, onNavigate };
  return (
    <div className="acm">
      <nav className="acm-nav" aria-label="Access management">
        <div className="acm-nav-head">
          <span className="acm-nav-icon">
            <ShieldUser size={18} aria-hidden="true" />
          </span>
          <span>
            <strong>Access management</strong>
            <small>RBAC · Microsoft Entra ID</small>
          </span>
        </div>
        <div className="acm-tabs" role="tablist" aria-orientation="vertical" aria-label="Access management sections">
          {ACCESS_TABS.map(({ id, label, sub, icon: Icon }) => (
            <button key={id} type="button" role="tab" aria-selected={current === id} aria-controls="acm-panel" className={current === id ? "is-active" : undefined} onClick={() => onSection(id)}>
              <Icon size={16} aria-hidden="true" />
              <span>
                <strong>
                  {label}
                  {id === "agents" && counts.agents > 0 && <em className="acm-tab-alert">{counts.agents}</em>}
                </strong>
                <small>{id === "users" ? counts.users : id === "roles" ? counts.roles : sub}</small>
              </span>
            </button>
          ))}
        </div>
        <div className="acm-nav-foot">
          <EntraTag>{data.directory.organisation?.name ? `Microsoft Entra ID · ${data.directory.organisation.name}` : "Microsoft Entra ID"}</EntraTag>
          <small>
            {data.directory.source === "live" ? "Synced live" : "Snapshot"} {data.directory.syncedAt ? when(data.directory.syncedAt, config.timeZone) : ""} · changes apply at once in every console.
          </small>
        </div>
      </nav>
      <section className="acm-main" id="acm-panel" role="tabpanel" aria-label={ACCESS_TABS.find((t) => t.id === current).label}>
        {current === "overview" && <Overview {...ctx} />}
        {current === "users" && <AccessUsers {...ctx} />}
        {current === "roles" && <AccessRoles {...ctx} />}
        {current === "matrix" && <PermissionMatrix {...ctx} />}
        {current === "agents" && <AccessAgents {...ctx} />}
        {current === "approvers" && <AccessApprovers {...ctx} />}
        {current === "audit" && <AccessAudit {...ctx} />}
      </section>
    </div>
  );
}
