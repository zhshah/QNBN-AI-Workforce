import { useMemo, useState } from "react";
import { Check, CircleCheck, Copy, GitCompareArrows, Grid3x3, KeyRound, LoaderCircle, LockKeyhole, Minus, Pencil, Plus, Save, ShieldAlert, Trash2, UsersRound, X } from "lucide-react";
import { api } from "../../api.js";
import { applies, AREA_ORDER, AssignmentState, grants, PageHead, PersonMark, qar, RiskChip, ROLE_COLOURS, RoleChip, stateOf, useNow } from "./accessKit.jsx";

const COLOUR_NAME = { gold: "Gold", navy: "Navy", steel: "Steel", green: "Green", amber: "Amber", red: "Red", slate: "Slate" };
const MAX_COMPARE = 4;

const limitText = (role, keys) => (grants(role, keys).includes("missions.approve") ? (role.approvalLimit == null ? "approves any amount" : `approves up to ${qar(role.approvalLimit)}`) : null);

/** Create or edit a custom role: name, colour, approval limit and a checklist of permissions by area. */
function RoleEditor({ data, initial, onCancel, onSaved }) {
  const keys = data.permissions.map((p) => p.key);
  // Settings are the Global Administrator's alone: shown, never part of a custom role.
  const locked = new Set(data.permissions.filter((p) => p.adminOnly).map((p) => p.key));
  const choosable = (list) => list.filter((k) => !locked.has(k));
  const [name, setName] = useState(initial.name ?? "");
  const [description, setDescription] = useState(initial.description ?? "");
  const [colour, setColour] = useState(initial.colour ?? "navy");
  const [picked, setPicked] = useState(() => new Set(initial.permissions ? choosable(grants(initial, keys)) : []));
  const [limit, setLimit] = useState(initial.approvalLimit == null ? "" : String(initial.approvalLimit));
  // The pages its people see: every page its permissions open (null), or a list.
  const [pages, setPages] = useState(() => (Array.isArray(initial.pages) ? new Set(initial.pages) : null));
  const catalogue = data.pageCatalogue ?? [];
  const pageGroups = [...new Set(catalogue.map((p) => p.group))];
  // The tabs of chosen pages its people don't see ("page:tab"); a page with none of its tabs listed shows them all.
  const offOf = (role) => {
    const off = new Set();
    for (const p of catalogue) {
      const listed = (role.tabs ?? []).filter((t) => t.startsWith(`${p.id}:`));
      if (listed.length) for (const t of p.tabs ?? []) if (!listed.includes(`${p.id}:${t.id}`)) off.add(`${p.id}:${t.id}`);
    }
    return off;
  };
  const [offTabs, setOffTabs] = useState(() => offOf(initial));
  const toggleTab = (ref) =>
    setOffTabs((set) => {
      const next = new Set(set);
      if (next.has(ref)) next.delete(ref);
      else next.add(ref);
      return next;
    });
  const chosenTabs = () => {
    if (!pages) return null;
    const list = catalogue.filter((p) => pages.has(p.id) && p.tabs?.some((t) => offTabs.has(`${p.id}:${t.id}`))).flatMap((p) => p.tabs.filter((t) => !offTabs.has(`${p.id}:${t.id}`)).map((t) => `${p.id}:${t.id}`));
    return list.length ? list : null;
  };
  const togglePage = (id) =>
    setPages((set) => {
      const next = new Set(set);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState([]);
  const editing = Boolean(initial.id);
  const toggle = (key) =>
    setPicked((set) => {
      const next = new Set(set);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  const toggleArea = (area, on) =>
    setPicked((set) => {
      const next = new Set(set);
      for (const p of data.permissions.filter((x) => x.area === area && !locked.has(x.key))) {
        if (on) next.add(p.key);
        else next.delete(p.key);
      }
      return next;
    });
  const startFrom = (roleId) => {
    const base = data.roles.find((r) => r.id === roleId);
    if (!base) return;
    setPicked(new Set(choosable(grants(base, keys))));
    setLimit(base.approvalLimit == null ? "" : String(base.approvalLimit));
    setPages(Array.isArray(base.pages) ? new Set(base.pages) : null);
    setOffTabs(offOf(base));
    if (!description) setDescription(base.description.slice(0, 200));
  };
  const high = [...picked].filter((k) => data.permissions.find((p) => p.key === k)?.risk === "high");
  const save = async (event) => {
    event.preventDefault();
    setBusy(true);
    setErrors([]);
    const body = { name: name.trim(), description: description.trim(), colour, permissions: keys.filter((k) => picked.has(k)), approvalLimit: picked.has("missions.approve") && limit !== "" ? Number(limit) : null, pages: pages ? catalogue.map((p) => p.id).filter((id) => pages.has(id)) : null, tabs: chosenTabs() };
    try {
      const role = editing ? await api.updateRole(initial.id, body) : await api.createRole(body);
      onSaved(role);
    } catch (e) {
      setErrors(e.errors ?? [e.message]);
      setBusy(false);
    }
  };
  return (
    <form className="acm-editor" onSubmit={save}>
      <div className="acm-editor-head">
        <h3>{editing ? `Edit “${initial.name}”` : initial.from ? `New custom role from “${initial.from}”` : "New custom role"}</h3>
        <p>A custom role is a set of permissions you choose. People get it from an assignment, directly or through a group.</p>
      </div>
      <div className="acm-editor-body">
        <div className="acm-editor-fields">
          <label>
            <span>Name</span>
            <input value={name} maxLength={40} onChange={(e) => setName(e.target.value)} placeholder="e.g. Night Duty Manager" required autoFocus />
          </label>
          <label className="is-wide">
            <span>Description</span>
            <input value={description} maxLength={200} onChange={(e) => setDescription(e.target.value)} placeholder="What people with this role do" />
          </label>
          {!editing && (
            <label>
              <span>Start from</span>
              <select defaultValue="" onChange={(e) => startFrom(e.target.value)}>
                <option value="">An empty role</option>
                {data.roles.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          <div className="acm-colours">
            <span id="acm-colour-label">Colour</span>
            <span role="radiogroup" aria-labelledby="acm-colour-label">
              {ROLE_COLOURS.map((c) => (
                <label key={c} className={`acm-swatch acm-c-${c}${colour === c ? " is-on" : ""}`} title={COLOUR_NAME[c]}>
                  <input type="radio" name="role-colour" value={c} checked={colour === c} onChange={() => setColour(c)} />
                  <i aria-hidden="true" />
                  <span className="acm-sr">{COLOUR_NAME[c]}</span>
                </label>
              ))}
            </span>
          </div>
        </div>
        <div className="acm-checklist">
          {AREA_ORDER.map((area) => {
            const list = data.permissions.filter((p) => p.area === area);
            const open = list.filter((p) => !locked.has(p.key));
            const all = open.length > 0 && open.every((p) => picked.has(p.key));
            return (
              <section key={area}>
                <h4>
                  <span>
                    {area}
                    <small>{data.areas.find((a) => a.key === area)?.detail}</small>
                  </span>
                  {open.length > 0 && (
                    <button type="button" className="link-button" onClick={() => toggleArea(area, !all)}>
                      {all ? "Clear" : "Select all"}
                    </button>
                  )}
                </h4>
                <ul>
                  {list.map((p) => (
                    <li key={p.key} className={locked.has(p.key) ? "is-locked" : picked.has(p.key) ? "is-on" : undefined}>
                      <label title={locked.has(p.key) ? "A setting: the Global Administrator's alone, never part of another role" : undefined}>
                        <input type="checkbox" checked={picked.has(p.key)} disabled={locked.has(p.key)} onChange={() => toggle(p.key)} />
                        <span>
                          <strong>
                            {p.label} {locked.has(p.key) ? <span className="acm-admin-only"><LockKeyhole size={11} aria-hidden="true" /> Global Administrator only</span> : <RiskChip risk={p.risk} />}
                          </strong>
                          <small>{p.description}</small>
                          {p.key === "missions.approve" && picked.has(p.key) && (
                            <span className="acm-limit">
                              Approval limit
                              <input type="number" min="0" max="10000000" step="100" value={limit} onChange={(e) => setLimit(e.target.value)} placeholder="No limit" aria-label="Approval limit in QAR" />
                              QAR
                            </span>
                          )}
                        </span>
                      </label>
                    </li>
                  ))}
                </ul>
              </section>
            );
          })}
          {catalogue.length > 0 && (
            <section className="acm-pages">
              <h4>
                <span>
                  Pages
                  <small>What its people see in the navigation. Their permissions still decide what they may read or change; Access management, Admin and About follow the permissions.</small>
                </span>
              </h4>
              <div className="acm-pages-mode" role="radiogroup" aria-label="Pages this role sees">
                <label>
                  <input type="radio" name="role-pages" checked={!pages} onChange={() => setPages(null)} /> Every page its permissions open
                </label>
                <label>
                  <input type="radio" name="role-pages" checked={Boolean(pages)} onChange={() => setPages(new Set(catalogue.map((p) => p.id)))} /> Only the pages chosen here
                </label>
              </div>
              {pages && (
                <div className="acm-pages-list">
                  {pageGroups.map((g) => (
                    <fieldset key={g}>
                      <legend>{g}</legend>
                      {catalogue
                        .filter((p) => p.group === g)
                        .map((p) => (
                          <div key={p.id} className="acm-page">
                            <label>
                              <input type="checkbox" checked={pages.has(p.id)} onChange={() => togglePage(p.id)} /> {p.label}
                            </label>
                            {pages.has(p.id) && p.tabs?.length > 1 && (
                              <div className="acm-page-tabs" role="group" aria-label={`${p.label}: tabs`}>
                                {p.tabs.map((t) => {
                                  const ref = `${p.id}:${t.id}`;
                                  const on = !offTabs.has(ref);
                                  const last = on && p.tabs.every((x) => x.id === t.id || offTabs.has(`${p.id}:${x.id}`));
                                  return (
                                    <label key={t.id} title={last ? "A page keeps at least one tab" : undefined}>
                                      <input type="checkbox" checked={on} disabled={last} onChange={() => toggleTab(ref)} /> {t.label}
                                    </label>
                                  );
                                })}
                              </div>
                            )}
                          </div>
                        ))}
                    </fieldset>
                  ))}
                </div>
              )}
            </section>
          )}
        </div>
      </div>
      {errors.length > 0 && <p className="acm-error">{errors.join(" · ")}</p>}
      <div className="acm-editor-foot">
        <span>
          <strong>{picked.size}</strong> of {keys.length} permissions
          {high.length > 0 && (
            <span className="acm-risk">
              <ShieldAlert size={11} aria-hidden="true" /> {high.length} high impact
            </span>
          )}
        </span>
        <button type="button" className="btn-secondary acm-btn" onClick={onCancel}>
          Cancel
        </button>
        <button type="submit" className="btn-primary acm-btn" disabled={busy || !picked.size || name.trim().length < 2 || (pages && !pages.size)} data-perm="access.manage">
          {busy ? <LoaderCircle size={14} className="spin" aria-hidden="true" /> : <Save size={14} aria-hidden="true" />} {editing ? "Save changes" : "Create role"}
        </button>
      </div>
    </form>
  );
}

/** One role: what it grants (by area), who has it and, for custom roles, edit and delete. */
function RoleDetail({ role, data, timeZone, onEdit, onClone, onDeleted }) {
  const now = useNow(30_000);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const keys = data.permissions.map((p) => p.key);
  const granted = new Set(grants(role, keys));
  const members = data.assignments.filter((a) => a.roleId === role.id);
  const holding = members.filter((a) => applies(a, now)).length;
  const remove = async () => {
    if (!window.confirm(`Delete the custom role “${role.name}”?`)) return;
    setBusy(true);
    setError(null);
    try {
      await api.deleteRole(role.id);
      onDeleted();
    } catch (e) {
      setError(e.message);
      setBusy(false);
    }
  };
  return (
    <div className="acm-role-detail">
      <div className={`acm-role-hero acm-c-${role.colour}`}>
        <span className="acm-role-icon">{role.builtIn ? <LockKeyhole size={20} aria-hidden="true" /> : <KeyRound size={20} aria-hidden="true" />}</span>
        <span className="acm-role-title">
          <strong>{role.name}</strong>
          <small>{role.builtIn ? "Built-in role · read-only" : `Custom role · created by ${role.createdBy ?? "an administrator"}`}</small>
        </span>
        <span className="acm-role-actions">
          <button type="button" className="btn-secondary acm-btn" onClick={onClone} data-perm="access.manage">
            <Copy size={14} aria-hidden="true" /> Clone
          </button>
          {!role.builtIn && (
            <>
              <button type="button" className="btn-secondary acm-btn" onClick={onEdit} data-perm="access.manage">
                <Pencil size={14} aria-hidden="true" /> Edit
              </button>
              <button type="button" className="btn-secondary acm-btn is-danger" onClick={remove} disabled={busy} data-perm="access.manage">
                <Trash2 size={14} aria-hidden="true" /> Delete
              </button>
            </>
          )}
        </span>
      </div>
      {error && <p className="acm-error">{error}</p>}
      <p className="acm-role-desc">{role.description}</p>
      <div className="acm-role-stats">
        <span>
          <strong>{granted.size}</strong> of {keys.length} permissions
        </span>
        <span>
          <strong>{holding}</strong> active assignment{holding === 1 ? "" : "s"}
        </span>
        <span>{limitText(role, keys) ?? "does not approve"}</span>
        <span title={Array.isArray(role.pages) ? role.pages.map((id) => data.pageCatalogue?.find((p) => p.id === id)?.label ?? id).join(", ") : undefined}>{Array.isArray(role.pages) ? `sees ${role.pages.length} chosen page${role.pages.length === 1 ? "" : "s"}${role.tabs?.length ? ` (${role.tabs.length} chosen tab${role.tabs.length === 1 ? "" : "s"})` : ""}` : "sees every page its permissions open"}</span>
      </div>
      <div className="acm-role-grid">
        <div className="acm-role-perms">
          {AREA_ORDER.map((area) => (
            <section key={area}>
              <h5>{area}</h5>
              <ul>
                {data.permissions
                  .filter((p) => p.area === area)
                  .map((p) => (
                    <li key={p.key} className={granted.has(p.key) ? "is-on" : "is-off"}>
                      {granted.has(p.key) ? <Check size={14} aria-label="Granted" /> : <Minus size={14} aria-label="Not granted" />}
                      <span>
                        <strong>
                          {p.label} {granted.has(p.key) && <RiskChip risk={p.risk} />}
                        </strong>
                        <small>{p.description}</small>
                      </span>
                    </li>
                  ))}
              </ul>
            </section>
          ))}
        </div>
        <div className="acm-role-members">
          <h5>Assigned to</h5>
          {members.length ? (
            <ul>
              {members.map((a) => (
                <li key={a.id} className={stateOf(a, now) === "expired" ? "is-expired" : undefined}>
                  {a.principalType === "group" ? (
                    <span className="acm-group-mark is-tiny">
                      <UsersRound size={13} aria-hidden="true" />
                    </span>
                  ) : (
                    <PersonMark name={a.principalName} id={a.principalType === "user" ? a.principalId : null} presenter={a.principalId === data.presenter.id} size={26} />
                  )}
                  <span className="acm-role-member">
                    <strong>
                      {a.principalName}
                      {a.principalType === "group" && <em> · group of {a.members}</em>}
                    </strong>
                    <AssignmentState a={a} timeZone={timeZone} now={now} />
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="acm-empty">Nobody yet: assign it in Users & groups.</p>
          )}
        </div>
      </div>
    </div>
  );
}

/** Two to four roles side by side: where they differ is highlighted. */
function RoleCompare({ roles, data, onClose }) {
  const keys = data.permissions.map((p) => p.key);
  const sets = roles.map((r) => new Set(grants(r, keys)));
  return (
    <div className="acm-compare">
      <div className="acm-compare-head">
        <h3>
          <GitCompareArrows size={16} aria-hidden="true" /> Compare {roles.length} roles
        </h3>
        <button type="button" className="acm-icon-btn" onClick={onClose} aria-label="Close the comparison">
          <X size={16} aria-hidden="true" />
        </button>
      </div>
      <div className="acm-table-wrap">
        <table className="acm-table acm-compare-table">
          <thead>
            <tr>
              <th scope="col">Permission</th>
              {roles.map((r) => (
                <th key={r.id} scope="col">
                  <RoleChip role={r} small />
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {AREA_ORDER.map((area) => [
              <tr key={area} className="acm-area-row">
                <th colSpan={roles.length + 1} scope="colgroup">
                  {area}
                </th>
              </tr>,
              ...data.permissions
                .filter((p) => p.area === area)
                .map((p) => {
                  const differs = new Set(sets.map((s) => s.has(p.key))).size > 1;
                  return (
                    <tr key={p.key} className={differs ? "is-diff" : undefined}>
                      <th scope="row">{p.label}</th>
                      {sets.map((s, i) => (
                        <td key={roles[i].id} className="acm-cell">
                          {s.has(p.key) ? <Check size={15} aria-label="Granted" /> : <Minus size={14} aria-label="Not granted" />}
                        </td>
                      ))}
                    </tr>
                  );
                }),
            ])}
            <tr className="acm-area-row">
              <th scope="row">Approval limit</th>
              {roles.map((r) => (
                <td key={r.id} className="acm-cell is-text">
                  {limitText(r, keys)?.replace("approves ", "") ?? "—"}
                </td>
              ))}
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  );
}

/** Built-in and custom roles: what each grants, who has it; create, clone, edit, delete and compare. */
export default function AccessRoles({ data, reload, timeZone }) {
  const [selectedId, setSelectedId] = useState(data.roles[0]?.id ?? null);
  const [editing, setEditing] = useState(null);
  const [comparing, setComparing] = useState(null);
  const keys = data.permissions.map((p) => p.key);
  const role = data.roles.find((r) => r.id === selectedId) ?? data.roles[0];
  const compared = comparing ? data.roles.filter((r) => comparing.includes(r.id)) : [];
  const toggleCompare = (id) => setComparing((list) => (list.includes(id) ? list.filter((x) => x !== id) : list.length >= MAX_COMPARE ? list : [...list, id]));
  const groups = [
    ["Built-in roles", data.roles.filter((r) => r.builtIn)],
    ["Custom roles", data.roles.filter((r) => !r.builtIn)],
  ];
  return (
    <div className="acm-page">
      <PageHead
        icon={KeyRound}
        title="Roles"
        actions={
          <>
            <button type="button" className={`btn-secondary acm-btn${comparing ? " is-on" : ""}`} onClick={() => setComparing((c) => (c ? null : [role.id]))}>
              <GitCompareArrows size={14} aria-hidden="true" /> {comparing ? "Done comparing" : "Compare roles"}
            </button>
            <button type="button" className="btn-primary acm-btn" onClick={() => setEditing({})} data-perm="access.manage">
              <Plus size={14} aria-hidden="true" /> New custom role
            </button>
          </>
        }
      >
        {data.roles.filter((r) => r.builtIn).length} built-in roles cover the hotel's jobs and the leaders' dashboards; a custom role is any set of permissions you choose. A person's permissions are the sum of their roles.
      </PageHead>
      <div className="acm-roles">
        <ul className="acm-role-list" aria-label="Roles">
          {groups.map(([label, list]) => [
            <li key={label} className="acm-list-head">
              {label} <span>{list.length}</span>
            </li>,
            ...list.map((r) => {
              const count = grants(r, keys).length;
              const checked = comparing?.includes(r.id);
              return (
                <li key={r.id}>
                  <button type="button" className={`acm-role-item acm-c-${r.colour}${!comparing && role?.id === r.id && !editing ? " is-active" : ""}${checked ? " is-checked" : ""}`} aria-pressed={comparing ? checked : role?.id === r.id} onClick={() => (comparing ? toggleCompare(r.id) : (setSelectedId(r.id), setEditing(null)))}>
                    {comparing && <span className="acm-check">{checked && <Check size={12} aria-hidden="true" />}</span>}
                    <i className="acm-role-bar" aria-hidden="true" />
                    <span className="acm-role-item-text">
                      <strong>{r.name}</strong>
                      <small>
                        {count} permission{count === 1 ? "" : "s"} · {r.assignments} assigned
                      </small>
                      {limitText(r, keys) && <small className="acm-role-limit">{limitText(r, keys)}</small>}
                    </span>
                  </button>
                </li>
              );
            }),
            list.length === 0 && (
              <li key={`${label}-empty`} className="acm-list-empty">
                None yet: <strong>New custom role</strong>, or <strong>Clone</strong> a built-in one.
              </li>
            ),
          ])}
        </ul>
        <div className="acm-role-pane">
          {editing ? (
            <RoleEditor
              key={editing.id ?? `new-${editing.from ?? ""}`}
              data={data}
              initial={editing}
              onCancel={() => setEditing(null)}
              onSaved={(saved) => {
                setEditing(null);
                setSelectedId(saved.id);
                reload();
              }}
            />
          ) : comparing ? (
            compared.length >= 2 ? (
              <RoleCompare roles={compared} data={data} onClose={() => setComparing(null)} />
            ) : (
              <div className="acm-placeholder">
                <GitCompareArrows size={26} aria-hidden="true" />
                <strong>Pick {compared.length ? "one more role" : "two to four roles"} on the left</strong>
                <span>Their permissions show side by side, differences highlighted.</span>
              </div>
            )
          ) : role ? (
            <RoleDetail
              key={role.id}
              role={role}
              data={data}
              timeZone={timeZone}
              onEdit={() => setEditing(role)}
              onClone={() => setEditing({ name: `${role.name} (copy)`.slice(0, 40), description: role.description.slice(0, 200), colour: role.colour, permissions: role.permissions, approvalLimit: role.approvalLimit, pages: role.pages ?? null, tabs: role.tabs ?? null, from: role.name })}
              onDeleted={() => {
                setSelectedId(data.roles[0]?.id ?? null);
                reload();
              }}
            />
          ) : null}
        </div>
      </div>
    </div>
  );
}

/** Every role against every permission, with the API routes each permission guards on the server. */
export function PermissionMatrix({ data, onSection }) {
  const sets = useMemo(() => data.roles.map((r) => new Set(grants(r, data.permissions.map((p) => p.key)))), [data.roles, data.permissions]);
  const coverage = data.coverage;
  return (
    <div className="acm-page">
      <PageHead icon={Grid3x3} title="Permissions matrix">
        Every role against every permission. The server checks each changing request against this table (and the AI agents' operations in the engine), so what a role does not grant is refused with a clear reason.
      </PageHead>
      <div className="acm-matrix-meta">
        {coverage && (
          <span className="acm-cover">
            <CircleCheck size={14} aria-hidden="true" />
            <strong>
              {coverage.mapped} of {coverage.routes}
            </strong>{" "}
            changing API routes are mapped to a permission{coverage.globalAdmin?.length ? ` (${coverage.globalAdmin.length} to the Global Administrator alone, by design)` : ""}{coverage.unmapped.length ? `; ${coverage.unmapped.length} unmapped (Global Administrator only)` : ""}
            {coverage.open.length ? ` · open by design: ${coverage.open.length} (service webhooks verified by their own token, and ending View as)` : ""}
          </span>
        )}
        <button type="button" className="link-button" onClick={() => onSection("roles")}>
          Edit roles
        </button>
      </div>
      <div className="acm-table-wrap acm-matrix-wrap">
        <table className="acm-table acm-matrix">
          <thead>
            <tr>
              <th scope="col" className="acm-matrix-first">
                Permission
              </th>
              {data.roles.map((r) => (
                <th key={r.id} scope="col" className={`acm-matrix-role acm-c-${r.colour}`}>
                  <i aria-hidden="true" />
                  <span>{r.name}</span>
                  {!r.builtIn && <em>Custom</em>}
                </th>
              ))}
              <th scope="col" className="acm-matrix-routes">
                API routes
              </th>
            </tr>
          </thead>
          <tbody>
            {AREA_ORDER.map((area) => [
              <tr key={area} className="acm-area-row">
                <th colSpan={data.roles.length + 2} scope="colgroup">
                  {area} <small>{data.areas.find((a) => a.key === area)?.detail}</small>
                </th>
              </tr>,
              ...data.permissions
                .filter((p) => p.area === area)
                .map((p) => (
                  <tr key={p.key}>
                    <th scope="row" className="acm-matrix-first" title={p.description}>
                      <span>
                        {p.label} <RiskChip risk={p.risk} />
                      </span>
                      <small>{p.key}</small>
                    </th>
                    {data.roles.map((r, i) => (
                      <td key={r.id} className={`acm-cell acm-c-${r.colour}${sets[i].has(p.key) ? " is-on" : ""}`}>
                        {sets[i].has(p.key) ? (
                          p.key === "missions.approve" && r.approvalLimit != null ? (
                            <span className="acm-cell-limit" title={`Up to ${qar(r.approvalLimit)}`}>
                              ≤ {r.approvalLimit >= 1000 ? `${r.approvalLimit / 1000}K` : r.approvalLimit}
                            </span>
                          ) : (
                            <Check size={15} aria-label="Granted" />
                          )
                        ) : (
                          <span className="acm-dot" aria-label="Not granted" />
                        )}
                      </td>
                    ))}
                    <td className="acm-cell is-text" title={p.routes.map((x) => x.label).join("\n")}>
                      {p.routes.length || "—"}
                    </td>
                  </tr>
                )),
            ])}
          </tbody>
        </table>
      </div>
    </div>
  );
}
