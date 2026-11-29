import { useMemo, useState } from "react";
import { ArrowUpRight, BellRing, FilterX, Handshake, LoaderCircle, RefreshCw, Search } from "lucide-react";
import { casesApi } from "./casesApi.js";
import { ago, CHANNEL, clock, CM_STATUS, dateKey, dueIn, Empty, OPEN_CM, OrgMark, PersonMark, plural, ROLE, ROLE_ORDER, RoleTag, SETTLED, stamp, toast, useAction, useNow } from "./casesKit.jsx";

const HOUR = 3_600_000;
const STATES = [
  { id: "open", label: "All open" },
  { id: "overdue", label: "Overdue" },
  { id: "soon", label: "Due in 24 h" },
  { id: "silent", label: "No reply yet" },
  { id: "replied", label: "Replied, not done" },
];
const late = (x) => x.status === "overdue";
const MATCH = {
  open: () => true,
  overdue: (x, now) => late(x, now),
  soon: (x, now) => !late(x, now) && Date.parse(x.dueAt) - now <= 24 * HOUR,
  silent: (x) => !x.reply,
  replied: (x) => Boolean(x.reply) && x.reply.fields?.status !== "done",
};
const when = (iso, now) => (dateKey(iso) === dateKey(new Date(now).toISOString()) ? clock(iso) : stamp(iso));

/** Every open commitment of every open case, with its party and its case. */
function owed(cases) {
  const rows = [];
  for (const c of cases) {
    if (SETTLED.has(c.status)) continue;
    const parties = new Map((c.parties ?? []).map((p) => [p.id, p]));
    for (const x of c.commitments ?? []) {
      if (!OPEN_CM.has(x.status) || x.request?.outcome === "pending") continue;
      const p = parties.get(x.partyId);
      if (!p || p.kind === "agent" || p.role === "agent") continue;
      const internal = p.role === "internal";
      rows.push({ key: `${c.id}/${x.id}`, c, x, p, group: internal ? `person:${p.name}` : `org:${(p.org || p.name).toLowerCase()}`, org: internal ? p.name : p.org || p.name, internal });
    }
  }
  return rows;
}

/** Who owes what across all open cases, by organisation, the late ones first: chase them or open the case. */
export default function PartiesView({ list, team, onOpen }) {
  const now = useNow();
  const [role, setRole] = useState("all");
  const [state, setState] = useState("open");
  const [q, setQ] = useState("");
  const [run, busy] = useAction();
  const cases = useMemo(() => list.data?.cases ?? [], [list.data]);
  const rows = useMemo(() => owed(cases), [cases]);
  const needle = q.trim().toLowerCase();
  const shown = rows.filter(
    (r) => (role === "all" || r.p.role === role) && MATCH[state](r.x, now) && (!needle || [r.org, r.p.name, r.x.what, r.x.ref, r.c.id, r.c.title, r.c.customer?.name].filter(Boolean).join(" ").toLowerCase().includes(needle)),
  );
  const groups = useMemo(() => {
    const map = new Map();
    for (const r of shown) {
      const g = map.get(r.group) ?? { key: r.group, org: r.org, role: r.p.role, internal: r.internal, people: new Set(), rows: [] };
      g.people.add(r.p.name);
      g.rows.push(r);
      map.set(r.group, g);
    }
    for (const g of map.values()) {
      g.rows.sort((a, b) => Date.parse(a.x.dueAt) - Date.parse(b.x.dueAt));
      g.late = g.rows.filter((r) => late(r.x, now)).length;
      g.next = Date.parse(g.rows[0].x.dueAt);
    }
    return [...map.values()].sort((a, b) => Number(b.late > 0) - Number(a.late > 0) || b.late - a.late || a.next - b.next);
  }, [shown, now]);
  const roles = ROLE_ORDER.filter((r) => r !== "agent" && rows.some((x) => x.p.role === r));
  const total = rows.length;
  const orgs = new Set(rows.map((r) => r.group)).size;
  const lateAll = rows.filter((r) => late(r.x, now)).length;
  const soon = rows.filter((r) => MATCH.soon(r.x, now)).length;
  const filtered = role !== "all" || state !== "open" || Boolean(needle);
  const chase = (r) =>
    run(`chase-${r.key}`, async () => {
      await casesApi.chase(r.c.id, r.x.id);
      list.reload();
    }, { ok: `Chased ${r.org} by ${CHANNEL[r.x.channel]?.short ?? CHANNEL[r.x.channel]?.label ?? r.x.channel}`, fail: "The chase did not go out" });

  if (!list.data) {
    return list.error ? (
      <Empty
        icon={Handshake}
        title={list.error.status === 404 ? "Cases aren't available on this server yet" : "The commitments could not be read"}
        action={
          <button type="button" className="btn-secondary" onClick={list.reload}>
            <RefreshCw size={14} aria-hidden="true" /> Try again
          </button>
        }
      >
        {list.error.status === 404 ? null : list.error.message}
      </Empty>
    ) : (
      <div className="cas-owed is-loading" aria-busy="true">
        <div className="cas-panel-card is-ghost" />
        <div className="cas-panel-card is-ghost" />
      </div>
    );
  }

  return (
    <div className="cas-owed">
      <div className="cas-owed-sum" role="group" aria-label="Who owes what">
        <p>
          <strong>{total}</strong> open {total === 1 ? "commitment" : "commitments"} with <strong>{orgs}</strong> {orgs === 1 ? "party" : "parties"}
        </p>
        <p className={lateAll ? "is-bad" : undefined}>
          <strong>{lateAll}</strong> overdue
        </p>
        <p className={soon ? "is-warn" : undefined}>
          <strong>{soon}</strong> due in the next 24 h
        </p>
      </div>
      <div className="cas-filters">
        <label className="cas-search">
          <Search size={15} aria-hidden="true" />
          <span className="cas-sr">Search the commitments</span>
          <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search parties, requests, references…" />
        </label>
        <div className="cas-seg" role="radiogroup" aria-label="Role">
          <button type="button" role="radio" aria-checked={role === "all"} onClick={() => setRole("all")}>
            Everyone
          </button>
          {roles.map((r) => (
            <button key={r} type="button" role="radio" aria-checked={role === r} onClick={() => setRole(r)}>
              {ROLE[r].plural}
            </button>
          ))}
        </div>
        <select aria-label="Status" value={state} onChange={(e) => setState(e.target.value)}>
          {STATES.map((s) => (
            <option key={s.id} value={s.id}>
              {s.label}
            </option>
          ))}
        </select>
        {filtered && (
          <button
            type="button"
            className="cas-link"
            onClick={() => {
              setRole("all");
              setState("open");
              setQ("");
            }}
          >
            <FilterX size={14} aria-hidden="true" /> Clear
          </button>
        )}
        <span className="cas-filters-end">
          <span className="cas-count">{filtered ? `${shown.length} of ${plural(total, "commitment")}` : plural(total, "commitment")}</span>
        </span>
      </div>
      {!total ? (
        <Empty icon={Handshake} title="Nobody owes anything right now">
          When a case asks a customer, partner, supplier or one of your people for something, it shows here until they deliver.
        </Empty>
      ) : !groups.length ? (
        <Empty icon={FilterX} title="Nothing matches the filters" compact />
      ) : (
        <div className="cas-owed-groups">
          {groups.map((g) => (
            <section key={g.key} className={`cas-panel-card cas-owed-group${g.late ? " has-late" : ""}`} aria-label={g.org}>
              <header className="cas-owed-head">
                {g.internal ? <PersonMark who={{ kind: "person", name: g.org }} team={team} size={34} /> : <OrgMark name={g.org} size={34} />}
                <div className="cas-owed-id">
                  <b>{g.org}</b>
                  <span>
                    <RoleTag role={g.role} />
                    {!g.internal && <span className="cas-muted">{[...g.people].join(" · ")}</span>}
                  </span>
                </div>
                <span className="cas-owed-count">
                  <b>{g.rows.length}</b> open
                  {g.late > 0 && (
                    <>
                      {" "}
                      · <b className="is-bad">{g.late} overdue</b>
                    </>
                  )}
                </span>
              </header>
              <ul className="cas-owed-rows">
                {g.rows.map((r) => {
                  const due = dueIn(r.x.dueAt, now, r.x.status === "overdue");
                  const S = CM_STATUS[r.x.status] ?? CM_STATUS.requested;
                  const Icon = S.icon;
                  const C = CHANNEL[r.x.channel];
                  const ChannelIcon = C?.icon ?? BellRing;
                  const last = r.x.chases?.at(-1);
                  return (
                    <li key={r.key} className={`cas-owed-row${due.late ? " is-late" : ""}`}>
                      <span className={`cas-cm-state is-${due.late ? "bad" : S.tone}`} title={S.label}>
                        <Icon size={15} aria-hidden="true" />
                      </span>
                      <div className="cas-owed-what">
                        <p>{r.x.what}</p>
                        <button type="button" className="cas-owed-case" onClick={() => onOpen(r.c.id)} title="Open the case">
                          <span className="cas-mono">{r.c.id}</span> {r.c.title}
                        </button>
                      </div>
                      <div className={`cas-owed-due is-${due.tone}`}>
                        <b>{due.text}</b>
                        <small>{when(r.x.dueAt, now)}</small>
                      </div>
                      <div className="cas-owed-how">
                        <span className="cas-chip">
                          <ChannelIcon size={12} aria-hidden="true" /> {C?.short ?? C?.label ?? r.x.channel}
                        </span>
                        {r.x.ref && (
                          <span className="cas-chip is-ref">
                            Ref <b>{r.x.ref}</b>
                          </span>
                        )}
                        <small>{r.x.reply ? `replied ${ago(r.x.reply.at, now)}` : last ? `chased ${r.x.chases.length}× · ${ago(last.at, now)}` : "not chased yet"}</small>
                      </div>
                      <div className="cas-owed-actions">
                        <button type="button" className="cas-btn-quiet" data-perm="messages.send" onClick={() => chase(r)} disabled={busy === `chase-${r.key}`}>
                          {busy === `chase-${r.key}` ? <LoaderCircle size={13} className="spin" aria-hidden="true" /> : <BellRing size={13} aria-hidden="true" />} Chase now
                        </button>
                        <button type="button" className="cas-btn-quiet" onClick={() => onOpen(r.c.id)}>
                          Open case <ArrowUpRight size={13} aria-hidden="true" />
                        </button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}
