import { useMemo, useState } from "react";
import { AlarmClock, ArrowDown, ArrowUp, BriefcaseBusiness, CircleCheckBig, FilterX, Hourglass, Plus, RefreshCw, Rows3, Search, SquareKanban, Timer, TriangleAlert, UserRound } from "lucide-react";
import { ago, dueIn, Empty, endedAt, KIND, KindTag, lowerFirst, nextDue, OrgMark, PartyMark, PersonMark, plural, PRIORITY, PriorityTag, Progress, SETTLED, shortOrg, slaOf, STATUS, StatusPill, tally, useNow } from "./casesKit.jsx";

const DAY = 86_400_000;
const recent = (iso, now, days = 7) => Boolean(iso) && now - Date.parse(iso) < days * DAY;
const done = (c) => c.status === "resolved" || c.status === "closed";

const COLUMNS = [
  { id: "open", label: "Open", tone: "info", match: (c) => c.status === "open", empty: "No open cases" },
  { id: "waiting", label: "Waiting on others", tone: "ai", match: (c) => c.status === "waiting", empty: "Nobody owes a reply" },
  { id: "risk", label: "At risk & overdue", tone: "bad", match: (c) => c.status === "at-risk" || c.status === "overdue", empty: "Nothing at risk" },
  { id: "resolved", label: "Resolved", tone: "ok", match: (c, now) => done(c) && recent(endedAt(c), now), empty: "Nothing resolved this week" },
];

// What each figure at the top shows when it is picked.
const FOCUS = {
  open: (c) => !SETTLED.has(c.status),
  waiting: (c) => c.status === "waiting",
  atRisk: (c) => c.status === "at-risk",
  overdue: (c) => c.status === "overdue",
  resolved7d: (c, now) => done(c) && recent(endedAt(c), now),
};

const VIEW_KEY = "cases.layout";
function readLayout() {
  try {
    return localStorage.getItem(VIEW_KEY) === "list" ? "list" : "board";
  } catch {
    return "board";
  }
}

function searchText(c) {
  return [c.id, c.title, c.customer?.name, c.owner?.name, KIND[c.kind]?.label, ...(c.parties ?? []).flatMap((p) => [p.name, p.org]), ...(c.commitments ?? []).flatMap((x) => [x.ref, x.what]), ...(c.links?.threads ?? []), ...(c.links?.missions ?? []), ...(c.links?.alerts ?? []), ...(c.links?.records ?? []).map((r) => r.id)]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();
}

const dueMs = (c) => {
  const next = nextDue(c);
  return next ? Date.parse(next.dueAt) : Number.POSITIVE_INFINITY;
};
const slaMs = (c) => (c.sla?.dueAt ?? c.dueAt ? Date.parse(c.sla?.dueAt ?? c.dueAt) : Number.POSITIVE_INFINITY);
const rank = (table, key) => table[key]?.rank ?? 9;

function sortColumn(id, items) {
  const list = [...items];
  if (id === "resolved") return list.sort((a, b) => Date.parse(endedAt(b)) - Date.parse(endedAt(a)));
  if (id === "risk") return list.sort((a, b) => rank(STATUS, a.status) - rank(STATUS, b.status) || slaMs(a) - slaMs(b));
  return list.sort((a, b) => dueMs(a) - dueMs(b) || rank(PRIORITY, a.priority) - rank(PRIORITY, b.priority));
}

const SORTS = {
  case: (a, b) => a.id.localeCompare(b.id),
  status: (a, b) => rank(STATUS, a.status) - rank(STATUS, b.status),
  priority: (a, b) => rank(PRIORITY, a.priority) - rank(PRIORITY, b.priority),
  due: (a, b) => dueMs(a) - dueMs(b),
  sla: (a, b) => Number(SETTLED.has(a.status)) - Number(SETTLED.has(b.status)) || slaMs(a) - slaMs(b),
  updated: (a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt),
};

function Kpi({ icon: Icon, label, value, sub, tone = "accent", pressed, onClick, title }) {
  return (
    <button type="button" className={`cas-kpi is-${tone}${value > 0 ? " has-value" : ""}`} aria-pressed={pressed} onClick={onClick} title={title}>
      <span className="cas-kpi-label">
        <span className="cas-kpi-icon">
          <Icon size={14} aria-hidden="true" />
        </span>
        {label}
      </span>
      <strong className="cas-kpi-value">{value ?? "–"}</strong>
      <span className="cas-kpi-sub">{sub}</span>
    </button>
  );
}

/** One case on the board: what, for whom, the next thing due, who is on it, its commitments and its time. */
function CaseCard({ c, team, now, onOpen }) {
  const next = nextDue(c);
  const due = next ? dueIn(next.dueAt, now, next.overdue) : null;
  const sla = slaOf(c, now);
  const { done: finished, total } = tally(c);
  const settled = SETTLED.has(c.status);
  const parties = (c.parties ?? []).filter((p) => p.role !== "agent");
  return (
    <article className={`cas-card is-${c.status}`}>
      <div className="cas-card-top">
        <KindTag kind={c.kind} />
        <PriorityTag priority={c.priority} quiet />
        <span className="cas-card-id">{c.id}</span>
      </div>
      <h4 className="cas-card-name">
        <button type="button" className="cas-stretch" onClick={() => onOpen(c.id)}>
          {c.title}
        </button>
      </h4>
      {c.customer?.name && (
        <span className="cas-card-customer">
          <OrgMark name={c.customer.name} size={18} />
          <span>{c.customer.name}</span>
        </span>
      )}
      {settled ? (
        <p className={`cas-card-next is-${c.status === "resolved" && !c.verification?.verifiedAt && (c.verification?.checks ?? []).some((x) => !x.done) ? "warn" : "ok"}`}>
          <CircleCheckBig size={13} aria-hidden="true" />
          <span>
            {STATUS[c.status]?.label ?? c.status} {ago(endedAt(c), now)}
            {c.verification?.verifiedAt ? " · verified" : c.status === "resolved" && (c.verification?.checks ?? []).some((x) => !x.done) ? ` · ${plural((c.verification.checks ?? []).filter((x) => !x.done).length, "check")} to do` : ""}
          </span>
        </p>
      ) : next ? (
        <p className={`cas-card-next is-${due.tone}`}>
          <span>
            <b>{shortOrg(next.name)}</b>: {lowerFirst(next.what)} · <span className="cas-due">{due.text}</span>
            {next.more > 0 && <span className="cas-more"> · {next.more} more</span>}
          </span>
        </p>
      ) : (
        <p className="cas-card-next is-quiet">
          <span>Nobody owes anything right now</span>
        </p>
      )}
      <footer className="cas-card-foot">
        <span className="cas-faces" aria-label={`Owner ${c.owner?.name ?? "not set"}; ${plural(parties.length, "party", "parties")}`}>
          <span className="cas-owner-ring">
            <PersonMark who={c.owner} team={team} size={24} title={`Owner: ${c.owner?.name ?? "not set"}${c.owner?.kind === "agent" ? " (AI agent)" : ""}`} />
          </span>
          {parties.slice(0, 2).map((p) => (
            <PartyMark key={p.id} party={p} team={team} size={22} />
          ))}
          {parties.length > 2 && <span className="cas-faces-more">+{parties.length - 2}</span>}
        </span>
        {total > 0 && <Progress done={finished} total={total} />}
        <span className={`cas-sla is-${sla.tone}`} title={sla.long}>
          <Timer size={12} aria-hidden="true" />
          {sla.short}
        </span>
      </footer>
    </article>
  );
}

function SortHead({ id, label, sort, onSort, className }) {
  const on = sort.key === id;
  return (
    <th scope="col" className={className} aria-sort={on ? (sort.dir > 0 ? "ascending" : "descending") : "none"}>
      <button type="button" onClick={() => onSort({ key: id, dir: on ? -sort.dir : 1 })}>
        {label}
        {on && (sort.dir > 0 ? <ArrowDown size={12} aria-hidden="true" /> : <ArrowUp size={12} aria-hidden="true" />)}
      </button>
    </th>
  );
}

/** Many cases at once: one dense row each. */
function CaseTable({ rows, team, now, onOpen, sort, onSort }) {
  const sorted = useMemo(() => {
    const by = SORTS[sort.key] ?? SORTS.sla;
    return [...rows].sort((a, b) => by(a, b) * sort.dir);
  }, [rows, sort]);
  return (
    <div className="cas-table-wrap">
      <table className="cas-table">
        <thead>
          <tr>
            <SortHead id="case" label="Case" sort={sort} onSort={onSort} className="is-case" />
            <th scope="col">Customer</th>
            <SortHead id="status" label="Status" sort={sort} onSort={onSort} />
            <SortHead id="priority" label="Priority" sort={sort} onSort={onSort} className="is-prio" />
            <th scope="col">Owner</th>
            <SortHead id="due" label="Next due" sort={sort} onSort={onSort} className="is-next" />
            <SortHead id="sla" label="Time" sort={sort} onSort={onSort} />
            <th scope="col" className="is-cms">
              Commitments
            </th>
            <SortHead id="updated" label="Updated" sort={sort} onSort={onSort} className="is-updated" />
          </tr>
        </thead>
        <tbody>
          {sorted.map((c) => {
            const next = SETTLED.has(c.status) ? null : nextDue(c);
            const due = next ? dueIn(next.dueAt, now, next.overdue) : null;
            const sla = slaOf(c, now);
            const t = tally(c);
            return (
              <tr key={c.id} className={`is-${c.status}`} onClick={() => onOpen(c.id)}>
                <td className="is-case">
                  <button type="button" className="cas-row-open" onClick={(e) => (e.stopPropagation(), onOpen(c.id))} title={c.title}>
                    <b>{c.title}</b>
                    <small>
                      {c.id} · {KIND[c.kind]?.label ?? c.kind}
                      {PRIORITY[c.priority]?.tone !== "muted" && (
                        <span className="cas-row-prio">
                          {" "}
                          <PriorityTag priority={c.priority} />
                        </span>
                      )}
                    </small>
                  </button>
                </td>
                <td>
                  {c.customer?.name ? (
                    <span className="cas-cell-who">
                      <OrgMark name={c.customer.name} size={20} />
                      <span>{c.customer.name}</span>
                    </span>
                  ) : (
                    <span className="cas-muted">–</span>
                  )}
                </td>
                <td>
                  <StatusPill status={c.status} />
                </td>
                <td className="is-prio">
                  <PriorityTag priority={c.priority} />
                </td>
                <td>
                  <span className="cas-cell-who">
                    <PersonMark who={c.owner} team={team} size={20} />
                    <span>{c.owner?.name ?? "–"}</span>
                  </span>
                </td>
                <td className="is-next">
                  {next ? (
                    <span className={`cas-cell-next is-${due.tone}`} title={next.what}>
                      <b>{shortOrg(next.name)}</b> · {due.text}
                    </span>
                  ) : (
                    <span className="cas-muted">{SETTLED.has(c.status) ? `${STATUS[c.status]?.label} ${ago(endedAt(c), now)}` : "Nothing owed"}</span>
                  )}
                </td>
                <td>
                  <span className={`cas-sla is-${sla.tone}`} title={sla.long}>
                    <Timer size={12} aria-hidden="true" />
                    {sla.short}
                  </span>
                </td>
                <td className="is-cms">{t.total ? <Progress done={t.done} total={t.total} /> : <span className="cas-muted">–</span>}</td>
                <td className="cas-muted cas-nowrap is-updated">{ago(c.updatedAt, now)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function BoardSkeleton() {
  return (
    <div className="cas-board is-loading" aria-hidden="true">
      {COLUMNS.map((col) => (
        <section key={col.id} className={`cas-col is-${col.tone}`}>
          <header className="cas-col-head">
            <i className="cas-col-dot" />
            <h3>{col.label}</h3>
          </header>
          <div className="cas-col-list">
            <div className="cas-card is-ghost" />
            <div className="cas-card is-ghost" />
          </div>
        </section>
      ))}
    </div>
  );
}

/** The board: the figures, the filters, and every case by where it stands (or a dense list). */
export default function Board({ list, mine, onMine, team, onOpen, onNew }) {
  const now = useNow();
  const [layout, setLayoutState] = useState(readLayout);
  const [q, setQ] = useState("");
  const [kind, setKind] = useState("");
  const [priority, setPriority] = useState("");
  const [customer, setCustomer] = useState("");
  const [focus, setFocus] = useState(null);
  const [sort, setSort] = useState({ key: "sla", dir: 1 });
  const data = list.data;
  const cases = useMemo(() => data?.cases ?? [], [data]);
  const counts = data?.counts ?? {};
  const setLayout = (next) => {
    setLayoutState(next);
    try {
      localStorage.setItem(VIEW_KEY, next);
    } catch {
      // private browsing: the choice lasts for this visit
    }
  };
  const customers = useMemo(() => [...new Map(cases.filter((c) => c.customer?.name).map((c) => [c.customer.id ?? c.customer.name, c.customer])).values()].sort((a, b) => a.name.localeCompare(b.name)), [cases]);
  const needle = q.trim().toLowerCase();
  const filtered = Boolean(needle || kind || priority || customer || focus);
  const shown = useMemo(
    () => cases.filter((c) => (!needle || searchText(c).includes(needle)) && (!kind || c.kind === kind) && (!priority || c.priority === priority) && (!customer || (c.customer?.id ?? c.customer?.name) === customer) && (!focus || FOCUS[focus](c, now))),
    [cases, needle, kind, priority, customer, focus, now],
  );
  const clear = () => {
    setQ("");
    setKind("");
    setPriority("");
    setCustomer("");
    setFocus(null);
  };
  const pick = (id) => setFocus((f) => (f === id ? null : id));

  if (!data) {
    if (list.error) {
      const missing = list.error.status === 404;
      return (
        <Empty
          icon={BriefcaseBusiness}
          title={missing ? "Cases aren't available on this server yet" : "The cases could not be read"}
          action={
            <button type="button" className="btn-secondary" onClick={list.reload}>
              <RefreshCw size={14} aria-hidden="true" /> Try again
            </button>
          }
        >
          {missing ? "Once the cases service runs here, every end-to-end job appears on this board." : list.error.message}
        </Empty>
      );
    }
    return <BoardSkeleton />;
  }

  const live = cases.filter((c) => !SETTLED.has(c.status));
  const customersOpen = new Set(live.map((c) => c.customer?.name).filter(Boolean)).size;
  const lateItems = live.flatMap((c) => c.commitments ?? []).filter((x) => x.status === "overdue").length;
  const week = cases.filter((c) => done(c) && recent(endedAt(c), now));
  const onTime = week.filter((c) => !c.dueAt || Date.parse(endedAt(c)) <= Date.parse(c.dueAt)).length;
  const owing = new Set(cases.filter((c) => c.status === "waiting").flatMap((c) => (c.waitingOn ?? []).map((w) => w.name ?? w.partyId))).size;

  return (
    <div className={`cas-boardpage is-${layout}`}>
      <div className="cas-kpis" role="group" aria-label="Cases at a glance">
        <Kpi icon={BriefcaseBusiness} label="Open" value={counts.open} sub={`across ${plural(customersOpen, "customer")}`} pressed={focus === "open"} onClick={() => pick("open")} />
        <Kpi icon={Hourglass} label="Waiting on others" tone="ai" value={counts.waiting} sub={owing ? `on ${plural(owing, "party", "parties")}` : "nobody owes a reply"} pressed={focus === "waiting"} onClick={() => pick("waiting")} />
        <Kpi icon={TriangleAlert} label="At risk" tone="warn" value={counts.atRisk} sub="close to their due time" pressed={focus === "atRisk"} onClick={() => pick("atRisk")} />
        <Kpi icon={AlarmClock} label="Overdue" tone="bad" value={counts.overdue} sub={lateItems ? `${plural(lateItems, "commitment")} late` : "no late commitments"} pressed={focus === "overdue"} onClick={() => pick("overdue")} />
        <Kpi icon={CircleCheckBig} label="Resolved this week" tone="ok" value={counts.resolved7d} sub={week.length ? `${Math.round((onTime / week.length) * 100)}% on time` : "none yet"} pressed={focus === "resolved7d"} onClick={() => pick("resolved7d")} />
        <Kpi icon={UserRound} label="Mine" value={counts.mine} sub={mine ? "showing only yours" : "cases you own"} pressed={mine} onClick={() => onMine(!mine)} title={mine ? "Show everyone's cases" : "Show only the cases you own"} />
      </div>

      <div className="cas-filters">
        <label className="cas-search">
          <Search size={15} aria-hidden="true" />
          <span className="cas-sr">Search the cases</span>
          <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search titles, parties, references…" />
        </label>
        <select aria-label="Kind" value={kind} onChange={(e) => setKind(e.target.value)}>
          <option value="">All kinds</option>
          {Object.entries(KIND).map(([id, k]) => (
            <option key={id} value={id}>
              {k.label}
            </option>
          ))}
        </select>
        <select aria-label="Priority" value={priority} onChange={(e) => setPriority(e.target.value)}>
          <option value="">Any priority</option>
          {Object.entries(PRIORITY).map(([id, p]) => (
            <option key={id} value={id}>
              {p.label}
            </option>
          ))}
        </select>
        <select aria-label="Customer" value={customer} onChange={(e) => setCustomer(e.target.value)} className="cas-select-wide">
          <option value="">All customers</option>
          {customers.map((c) => (
            <option key={c.id ?? c.name} value={c.id ?? c.name}>
              {c.name}
            </option>
          ))}
        </select>
        <div className="cas-seg" role="radiogroup" aria-label="Owner">
          <button type="button" role="radio" aria-checked={!mine} onClick={() => onMine(false)}>
            Everyone
          </button>
          <button type="button" role="radio" aria-checked={mine} onClick={() => onMine(true)}>
            Mine
          </button>
        </div>
        {filtered && (
          <button type="button" className="cas-link" onClick={clear}>
            <FilterX size={14} aria-hidden="true" /> Clear
          </button>
        )}
        <span className="cas-filters-end">
          <span className="cas-count" aria-live="polite">
            {filtered ? `${shown.length} of ${plural(cases.length, "case")}` : plural(cases.length, "case")}
          </span>
          <span className="cas-seg is-icons" role="radiogroup" aria-label="Layout">
            <button type="button" role="radio" aria-checked={layout === "board"} onClick={() => setLayout("board")} title="Board">
              <SquareKanban size={15} aria-hidden="true" />
              <span className="cas-sr">Board</span>
            </button>
            <button type="button" role="radio" aria-checked={layout === "list"} onClick={() => setLayout("list")} title="List">
              <Rows3 size={15} aria-hidden="true" />
              <span className="cas-sr">List</span>
            </button>
          </span>
        </span>
      </div>

      {!cases.length ? (
        <Empty
          icon={BriefcaseBusiness}
          title={mine ? "You don't own a case yet" : "No cases yet"}
          action={
            <button type="button" className="btn-primary" data-perm="missions.start" onClick={onNew}>
              <Plus size={15} aria-hidden="true" /> New case
            </button>
          }
        >
          A case opens when the AI Orchestrator confirms a plan, a process asks an outside party for something, an email or message turns into work, or you open one.
        </Empty>
      ) : layout === "list" ? (
        shown.length ? (
          <CaseTable rows={shown} team={team} now={now} onOpen={onOpen} sort={sort} onSort={setSort} />
        ) : (
          <Empty icon={FilterX} title="No case matches the filters" action={<button type="button" className="btn-secondary" onClick={clear}>Clear the filters</button>} />
        )
      ) : (
        <div className="cas-board">
          {COLUMNS.map((col) => {
            const items = sortColumn(col.id, shown.filter((c) => col.match(c, now)));
            return (
              <section key={col.id} className={`cas-col is-${col.tone}`} aria-labelledby={`cas-col-${col.id}`}>
                <header className="cas-col-head">
                  <i className="cas-col-dot" aria-hidden="true" />
                  <h3 id={`cas-col-${col.id}`}>{col.label}</h3>
                  <span className="cas-col-count">{items.length}</span>
                </header>
                <div className="cas-col-list">
                  {items.length ? items.map((c) => <CaseCard key={c.id} c={c} team={team} now={now} onOpen={onOpen} />) : <p className="cas-col-empty">{filtered ? "None match the filters" : col.empty}</p>}
                </div>
              </section>
            );
          })}
        </div>
      )}
    </div>
  );
}
