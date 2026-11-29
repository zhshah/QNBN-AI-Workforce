import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowDown, ArrowUp, BadgePercent, Bot, CircleHelp, ClipboardList, Gift, HandCoins, Inbox, KeyRound, LayoutGrid, ListOrdered, LoaderCircle, Mail, MessageCircle, Phone, Plus, Receipt, Route, Save, Search, ShieldCheck, ShoppingCart, Smartphone, UserCheck, Users, Workflow, X } from "lucide-react";
import { api, apiRequest } from "../../api.js";
import { can } from "./accessStore.js";
import { PageHead, PersonMark, qar, when } from "./accessKit.jsx";
import TeamsMark from "../teams/TeamsMark.jsx";
import "./approvers.css";

const ICON = { rates: BadgePercent, discounts: Receipt, purchases: ShoppingCart, compensation: Gift, other: CircleHelp, orders: ClipboardList, credits: HandCoins, "access-requests": KeyRound, processes: Workflow, autonomy: Bot };
const CHANNEL_ICON = { app: Inbox, email: Mail, sms: Smartphone, whatsapp: MessageCircle, phone: Phone };
const GROUP_NOTE = {
  Commercial: "Prices, discounts, goodwill and new service orders",
  Finance: "Spend with partners and suppliers, and money that goes back to clients",
  Operations: "Site visits, and the approval steps of processes and plans",
  "AI agents & automation": "What the AI agents want to do on their own, and anything else",
};
const GROUPS = Object.keys(GROUP_NOTE);
const ZERO = { pending: 0, last30d: 0, decided30d: 0 };

const draftOf = (view) => Object.fromEntries(view.types.map((t) => [t.key, t.people.map((p) => ({ id: p.id, note: p.note ?? "" }))]));
const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
const reducedMotion = () => Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)").matches);

/** The catalogue's view of a kind, or what Access management's own view says of it while the catalogue can't be read. */
function kindOf(t, catalog, types) {
  const found = catalog?.types.find((x) => x.id === t.key);
  if (found) return found;
  const parent = t.fallback ? types.find((x) => x.key === t.fallback) : null;
  return { id: t.key, label: t.label, group: t.group ?? GROUPS.at(-1), what: t.what ?? t.detail, examples: [], sources: [], channels: [], limitNote: "", inEdition: true, followers: [], fallback: { kind: parent ? { id: parent.key, label: parent.label } : null, roles: [] }, own: null, counts: ZERO };
}

/** How approvers are told: in the app, Microsoft Teams, email (dimmed while off). */
function ChannelChip({ id, label, on, detail }) {
  const Icon = CHANNEL_ICON[id];
  return (
    <span className={`apv-chip apv-channel${on === false ? " is-off" : ""}`} title={detail ?? undefined}>
      {id === "teams" ? <TeamsMark size={13} mono={on === false} /> : Icon ? <Icon size={13} aria-hidden="true" /> : null}
      {label}
      {on === false && <em>off</em>}
    </span>
  );
}

/** Add a person: a search of the colleagues synced from Microsoft Entra ID (Enter adds the first match). */
function AddPerson({ label, users, taken, onAdd }) {
  const [q, setQ] = useState("");
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const found = words.length ? users.filter((u) => !taken.has(u.id) && words.every((w) => `${u.displayName} ${u.userPrincipalName} ${u.mail ?? ""} ${u.jobTitle ?? ""} ${u.department ?? ""}`.toLowerCase().includes(w))).slice(0, 6) : [];
  const add = (u) => {
    onAdd(u.id);
    setQ("");
  };
  return (
    <div className="apv-add">
      <label className="apv-search">
        <span className="apv-sr">Add a person to {label}</span>
        <Search size={14} aria-hidden="true" />
        <input
          type="search"
          value={q}
          placeholder="Add a person: search Microsoft Entra ID"
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && found[0]) {
              e.preventDefault();
              add(found[0]);
            }
            if (e.key === "Escape") setQ("");
          }}
        />
      </label>
      {words.length > 0 && (
        <ul className="apv-results" aria-label={`People matching “${q}”`}>
          {found.map((u) => (
            <li key={u.id}>
              <button type="button" onClick={() => add(u)}>
                <PersonMark id={u.id} name={u.displayName} size={26} />
                <span className="apv-who">
                  <strong>{u.displayName}</strong>
                  <small>{[u.jobTitle, u.userPrincipalName].filter(Boolean).join(" · ")}</small>
                </span>
                <Plus size={14} aria-hidden="true" />
              </button>
            </li>
          ))}
          {!found.length && <li className="apv-results-none">Nobody else in Microsoft Entra ID matches “{q}”.</li>}
        </ul>
      )}
    </div>
  );
}

/** Nobody nominated: the kind it follows (with its people), else the roles that may approve, with their limits. */
function Fallback({ kind, parent, parentPeople }) {
  if (parent && parentPeople.length) {
    return (
      <div className="apv-fallback">
        <p>
          Nobody nominated: the approvers for <strong>{parent.label}</strong> decide.
        </p>
        <ul className="apv-mini">
          {parentPeople.map((p) => (
            <li key={p.id}>
              <PersonMark id={p.id} name={p.name} size={22} />
              {p.name}
            </li>
          ))}
        </ul>
      </div>
    );
  }
  return (
    <div className="apv-fallback">
      <p>
        {parent ? `Nobody nominated, here or for ${parent.label}:` : "Nobody nominated:"} anyone whose role has <strong>Approve and reject</strong> decides, within their approval limit.
      </p>
      {kind.fallback.roles.length > 0 && (
        <ul className="apv-roles" aria-label="Roles that may approve">
          {kind.fallback.roles.map((r) => (
            <li key={r.id} className="apv-chip" title={r.holders != null ? (r.holders ? plural(r.holders, "assignment") : "Nobody is assigned this role") : undefined}>
              {r.name}
              <small>{r.limit == null ? "no limit" : `up to ${qar(r.limit)}`}</small>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** One kind of approval: what arrives, examples, where from, how the approvers are told, the people in order and the counts. */
function KindCard({ kind, list, draft, kinds, users, people, presenterId, manage, max, channels, highlight, onChange }) {
  const Icon = ICON[kind.id] ?? CircleHelp;
  const taken = useMemo(() => new Set(list.map((p) => p.id)), [list]);
  const parent = kind.fallback.kind;
  const parentPeople = parent && !list.length ? (draft[parent.id] ?? []).map((p) => ({ id: p.id, name: people.get(p.id)?.displayName ?? "Not in the directory" })) : [];
  // The kinds that follow this one while they have nobody of their own (as the lists stand now, saved or not).
  const followers = list.length ? kinds.filter((k) => k.fallback.kind?.id === kind.id && k.inEdition && !(draft[k.id] ?? []).length) : [];
  const c = kind.counts ?? ZERO;
  const status = list.length ? plural(list.length, "approver") : parentPeople.length ? `Follows ${parent.label}` : "Roles decide";
  const move = (i, by) => {
    const next = [...list];
    [next[i], next[i + by]] = [next[i + by], next[i]];
    onChange(next);
  };
  return (
    <article id={`apv-${kind.id}`} className={`apv-card${highlight ? " is-highlight" : ""}`} aria-labelledby={`apv-${kind.id}-title`}>
      <header className="apv-card-head">
        <span className="apv-card-icon">
          <Icon size={17} aria-hidden="true" />
        </span>
        <div className="apv-card-title">
          <h4 id={`apv-${kind.id}-title`}>{kind.label}</h4>
          <span className={`apv-status ${list.length ? "is-ok" : parentPeople.length ? "is-info" : "is-muted"}`}>{status}</span>
        </div>
        <dl className="apv-counts" title={`${plural(c.pending, "approval")} waiting now · ${c.last30d} in the last 30 days, ${c.decided30d} decided`}>
          <div className={c.pending ? "is-warn" : undefined}>
            <dt>Waiting</dt>
            <dd>{c.pending}</dd>
          </div>
          <div>
            <dt>30 days</dt>
            <dd>{c.last30d}</dd>
          </div>
        </dl>
      </header>
      <p className="apv-what">{kind.what}</p>
      {kind.examples.length > 0 && (
        <div className="apv-examples">
          <h5>For example</h5>
          <ul>
            {kind.examples.map((e) => (
              <li key={e}>{e}</li>
            ))}
          </ul>
        </div>
      )}
      {(kind.sources.length > 0 || kind.channels.length > 0) && (
        <div className="apv-facets">
          {kind.sources.length > 0 && (
            <div>
              <h5>Comes from</h5>
              <div className="apv-chips">
                {kind.sources.map((s) => (
                  <span key={s.id} className="apv-chip" title={s.detail}>
                    {s.label}
                  </span>
                ))}
              </div>
            </div>
          )}
          {kind.channels.length > 0 && (
            <div>
              <h5>Approvers are told</h5>
              <div className="apv-chips">
                {kind.channels.map((ch) => (
                  <ChannelChip key={ch.id} {...ch} detail={channels?.[ch.id]?.detail} />
                ))}
              </div>
            </div>
          )}
        </div>
      )}
      <section className="apv-people" aria-label={`${kind.label}: approvers`}>
        <h5>
          Approvers
          {list.length > 1 && <small>The first decides; the others stand in when they're away.</small>}
        </h5>
        {list.length ? (
          <ol className="apv-list">
            {list.map((p, i) => {
              const u = people.get(p.id);
              const name = u?.displayName ?? "Not in the directory";
              const gone = !u || u.accountEnabled === false;
              return (
                <li key={p.id} className={gone ? "is-gone" : undefined}>
                  <span className="apv-rank" title={i === 0 ? "Decides first" : "Stands in"}>
                    {i + 1}
                  </span>
                  <PersonMark id={p.id} name={name} presenter={p.id === presenterId} size={30} />
                  <span className="apv-who">
                    <strong>{name}</strong>
                    <small>{gone ? "Removed or disabled in Microsoft Entra ID: skipped" : [u.jobTitle, u.userPrincipalName].filter(Boolean).join(" · ")}</small>
                  </span>
                  {manage ? (
                    <>
                      <input className="apv-note" value={p.note} maxLength={40} placeholder={i === 0 ? "e.g. Revenue" : "e.g. Stands in"} aria-label={`${name}: note`} onChange={(e) => onChange(list.map((x, j) => (j === i ? { ...x, note: e.target.value } : x)))} />
                      <span className="apv-actions">
                        <button type="button" className="acm-icon-btn" onClick={() => move(i, -1)} disabled={i === 0} aria-label={`Move ${name} up`} title="Move up">
                          <ArrowUp size={14} aria-hidden="true" />
                        </button>
                        <button type="button" className="acm-icon-btn" onClick={() => move(i, 1)} disabled={i === list.length - 1} aria-label={`Move ${name} down`} title="Move down">
                          <ArrowDown size={14} aria-hidden="true" />
                        </button>
                        <button type="button" className="acm-icon-btn" onClick={() => onChange(list.filter((_, j) => j !== i))} aria-label={`Remove ${name}`} title="Remove">
                          <X size={14} aria-hidden="true" />
                        </button>
                      </span>
                    </>
                  ) : (
                    p.note && <span className="apv-note-text">{p.note}</span>
                  )}
                </li>
              );
            })}
          </ol>
        ) : (
          <Fallback kind={kind} parent={parent} parentPeople={parentPeople} />
        )}
        {followers.length > 0 && <p className="apv-followers">Also decides, while they have nobody of their own: {followers.map((k) => k.label).join(", ")}.</p>}
        {manage && list.length < max && <AddPerson label={kind.label} users={users} taken={taken} onAdd={(id) => onChange([...list, { id, note: "" }])} />}
      </section>
      {(kind.own || kind.limitNote) && <p className="apv-limit">{[kind.own, kind.limitNote].filter(Boolean).join(" ")}</p>}
    </article>
  );
}

/** Every approval and decision in the platform: its kind, who decides it now and how they are told. */
function RoutingMap({ catalog, unsaved, onOpen }) {
  const routed = catalog.routing.filter((r) => r.type && r.type !== "tasks");
  const elsewhere = catalog.routing.filter((r) => !r.type || r.type === "tasks");
  const row = (r) => (
    <tr key={r.id}>
      <td>
        <strong>{r.kind}</strong>
        {r.note && <small>{r.note}</small>}
      </td>
      <td>
        {r.type && r.type !== "tasks" ? (
          <button type="button" className="apv-link" onClick={() => onOpen(r.type)}>
            {r.typeLabel}
          </button>
        ) : (
          <span className="apv-muted">{r.typeLabel ?? "No approver list"}</span>
        )}
      </td>
      <td>{r.decides}</td>
      <td>
        <div className="apv-chips">
          {r.told.map((id) => (
            <ChannelChip key={id} id={id} label={catalog.channels[id]?.label ?? id} on={catalog.channels[id]?.on} detail={catalog.channels[id]?.detail} />
          ))}
        </div>
      </td>
    </tr>
  );
  return (
    <div className="apv-map">
      <p className="apv-map-intro">
        Every request in the platform that waits for a person's decision: the kind of approval it is, who decides it now and how they are told. Open a kind to change its approvers.
        {unsaved && " Who decides is shown as saved: save your changes to see them here."}
      </p>
      <div className="apv-table-wrap">
        <table className="apv-table">
          <caption className="apv-sr">Routing map: every approval and decision, its kind, who decides and how they are told</caption>
          <thead>
            <tr>
              <th scope="col">Request</th>
              <th scope="col">Kind of approval</th>
              <th scope="col">Who decides</th>
              <th scope="col">How they are told</th>
            </tr>
          </thead>
          <tbody>
            <tr className="apv-table-group">
              <th colSpan={4} scope="colgroup">
                Routed by the approvers on this page
              </th>
            </tr>
            {routed.map(row)}
            <tr className="apv-table-group">
              <th colSpan={4} scope="colgroup">
                Decided another way
              </th>
            </tr>
            {elsewhere.map(row)}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/**
 * Access management › Approvers: who approves what. Each kind of approval (rate changes, discounts, purchase orders,
 * compensation, new service orders, credits, central office access, approvals in processes and plans, the agents' own
 * actions, anything else) with what arrives and from where, how the approvers are told, the people in order (the first
 * decides, the others stand in; nobody approves their own request) and the routing map of every approval in the platform.
 */
export default function AccessApprovers({ data, reload, timeZone }) {
  const view = data.approvers;
  const manage = can("access.manage");
  const [draft, setDraft] = useState(() => draftOf(view));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [catalog, setCatalog] = useState(null);
  const [catalogError, setCatalogError] = useState(null);
  const [tab, setTab] = useState("kinds");
  const [highlight, setHighlight] = useState(null);
  const timer = useRef(null);
  const saved = useMemo(() => draftOf(view), [view]);
  useEffect(() => setDraft(draftOf(view)), [view]);
  // The catalogue follows Access management's data: a save, a new request or a change elsewhere reloads both.
  useEffect(() => {
    let live = true;
    apiRequest("/api/approvers/catalog").then(
      (c) => {
        if (!live) return;
        setCatalog(c);
        setCatalogError(null);
      },
      (e) => live && setCatalogError(e.message),
    );
    return () => {
      live = false;
    };
  }, [data]);
  useEffect(() => () => clearTimeout(timer.current), []);
  const people = useMemo(() => new Map(data.directory.users.map((u) => [u.id, u])), [data.directory.users]);
  const users = useMemo(() => data.directory.users.filter((u) => u.accountEnabled !== false && u.userType !== "Guest").sort((a, b) => a.displayName.localeCompare(b.displayName)), [data.directory.users]);
  const kinds = useMemo(() => view.types.map((t) => kindOf(t, catalog, view.types)), [view, catalog]);
  const shown = kinds.filter((k) => k.inEdition);
  const hidden = kinds.filter((k) => !k.inEdition);
  const changed = view.types.filter((t) => JSON.stringify(draft[t.key]) !== JSON.stringify(saved[t.key]));
  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      await api.saveApprovers(Object.fromEntries(changed.map((t) => [t.key, draft[t.key].map((p) => ({ id: p.id, note: p.note.trim() }))])));
      await reload();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };
  // From the routing map to a kind's card: the kinds tab, scrolled to it (in this page's own scroller only) and lit for a moment.
  const open = (id) => {
    setTab("kinds");
    setHighlight(id);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setHighlight(null), 1800);
    requestAnimationFrame(() => {
      const card = document.getElementById(`apv-${id}`);
      const scroller = card?.closest(".acm-body");
      if (!card || !scroller) return;
      const top = card.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop - 12;
      scroller.scrollTo({ top: Math.max(0, top), behavior: reducedMotion() ? "auto" : "smooth" });
    });
  };
  const summary = catalog?.summary;
  const nominated = shown.filter((k) => (draft[k.id] ?? []).length).length;
  const tabs = [
    { id: "kinds", label: "Kinds of approval", icon: LayoutGrid },
    { id: "routing", label: "Routing map", icon: Route },
  ];
  return (
    <div className="acm-page acm-approvers apv">
      <PageHead
        icon={UserCheck}
        title="Approvers"
        actions={
          manage && (
            <>
              {changed.length > 0 && (
                <button type="button" className="btn-secondary acm-btn" onClick={() => setDraft(saved)} disabled={busy}>
                  <X size={14} aria-hidden="true" /> Discard
                </button>
              )}
              <button type="button" className="btn-primary acm-btn" onClick={save} disabled={!changed.length || busy} data-perm="access.manage">
                {busy ? <LoaderCircle size={14} className="spin" aria-hidden="true" /> : <Save size={14} aria-hidden="true" />} Save{changed.length ? ` (${changed.length})` : ""}
              </button>
            </>
          )
        }
      >
        Who decides each kind of request that waits for a person: what it covers, where it comes from, who gets it and how they are told.
      </PageHead>
      <div className="acm-body apv-body">
        {error && <p className="acm-error">{error}</p>}
        <section className="apv-intro" aria-labelledby="apv-intro-title">
          <div className="apv-intro-text">
            <h3 id="apv-intro-title">Who approves what</h3>
            <p>When an AI agent, a process, a plan or a client's request needs a person's decision, it goes to the people nominated for its kind of approval below.</p>
            <ul className="apv-rules">
              <li>
                <ListOrdered size={15} aria-hidden="true" />
                <span>The first person decides; the others stand in when they're away or asked for it themselves.</span>
              </li>
              <li>
                <ShieldCheck size={15} aria-hidden="true" />
                <span>Nobody approves their own request (separation of duties), not even under View as.</span>
              </li>
              <li>
                <Users size={15} aria-hidden="true" />
                <span>Nobody nominated: the kind it follows decides, else anyone whose role has Approve and reject, within their approval limit.</span>
              </li>
            </ul>
          </div>
          <div className="apv-intro-side">
            <dl className="apv-stats">
              <div>
                <dt>Kinds</dt>
                <dd>{summary?.kinds ?? shown.length}</dd>
              </div>
              <div>
                <dt>With approvers</dt>
                <dd>{nominated}</dd>
              </div>
              <div className={summary?.waiting ? "is-warn" : undefined}>
                <dt>Waiting now</dt>
                <dd>{summary ? summary.waiting : "–"}</dd>
              </div>
            </dl>
            {catalog && (
              <div className="apv-told">
                <span>How approvers are told</span>
                <div className="apv-chips">
                  {["app", "teams", "email"].map((id) => (
                    <ChannelChip key={id} id={id} label={catalog.channels[id]?.label ?? id} on={catalog.channels[id]?.on} detail={catalog.channels[id]?.detail} />
                  ))}
                </div>
              </div>
            )}
          </div>
        </section>
        {catalogError && <p className="acm-warn">The details of each kind could not be read ({catalogError}): the approvers can still be changed.</p>}
        <div className="apv-tabs" role="tablist" aria-label="Approvers">
          {tabs.map(({ id, label, icon: Icon }) => (
            <button key={id} type="button" role="tab" id={`apv-tab-${id}`} aria-selected={tab === id} aria-controls={`apv-panel-${id}`} className={tab === id ? "is-active" : undefined} onClick={() => setTab(id)} disabled={id === "routing" && !catalog}>
              <Icon size={15} aria-hidden="true" />
              {label}
              {id === "routing" && catalog && <small>{catalog.routing.length}</small>}
            </button>
          ))}
        </div>
        {tab === "kinds" || !catalog ? (
          <div id="apv-panel-kinds" role="tabpanel" aria-labelledby="apv-tab-kinds" className="apv-groups">
            {!catalog && !catalogError && (
              <p className="acm-note">
                <LoaderCircle size={13} className="spin" aria-hidden="true" /> Reading what each kind of approval covers…
              </p>
            )}
            {GROUPS.map((group) => {
              const items = shown.filter((k) => k.group === group);
              if (!items.length) return null;
              return (
                <section key={group} className="apv-group" aria-labelledby={`apv-group-${group.replace(/\W+/g, "-")}`}>
                  <h3 id={`apv-group-${group.replace(/\W+/g, "-")}`}>
                    {group}
                    <small>{GROUP_NOTE[group]}</small>
                  </h3>
                  <div className="apv-grid">
                    {items.map((k) => (
                      <KindCard key={k.id} kind={k} list={draft[k.id] ?? []} draft={draft} kinds={shown} users={users} people={people} presenterId={data.presenter.id} manage={manage} max={view.max ?? 5} channels={catalog?.channels} highlight={highlight === k.id} onChange={(next) => setDraft((d) => ({ ...d, [k.id]: next }))} />
                    ))}
                  </div>
                </section>
              );
            })}
            {hidden.length > 0 && <p className="acm-note">Not used in this edition: {hidden.map((k) => k.label).join(", ")}.</p>}
          </div>
        ) : (
          <div id="apv-panel-routing" role="tabpanel" aria-labelledby="apv-tab-routing">
            <RoutingMap catalog={catalog} unsaved={changed.length > 0} onOpen={open} />
          </div>
        )}
        <p className="acm-note">{view.updatedAt ? `Last changed by ${view.updatedBy} · ${when(view.updatedAt, timeZone)} · every change is in the audit log.` : "Rate changes go to the presenter first by default, with another Global Administrator standing in. Every change is in the audit log."}</p>
      </div>
    </div>
  );
}
