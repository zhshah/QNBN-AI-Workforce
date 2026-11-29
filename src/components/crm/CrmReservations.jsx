import { useEffect, useState } from "react";
import { ArrowDown, ArrowUp, BedDouble, ChevronLeft, ChevronRight, Database, Info, RotateCcw, Search } from "lucide-react";
import { api } from "../../api.js";
import { timeAgo } from "../../format.js";
import { CHANNEL_LABEL, Cmd, CommandBar, day, ErrorNote, Loading, NotConnected, num, OpenLink, PageHead, qar, Refresh, Seg, STATUS_META, StatusChip, tierClass, updated, useCrm } from "./crmKit.jsx";

const PAGE = 50;
const addDays = (date, days) => new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

const COLUMNS = [
  { key: "ref", label: "Ref" },
  { key: "guest", label: "Guest", sort: "name" },
  { key: "nationality", label: "Nationality" },
  { key: "tier", label: "Tier" },
  { key: "room", label: "Room", sort: "room" },
  { key: "type", label: "Type" },
  { key: "arrival", label: "Arrival", sort: "checkIn" },
  { key: "departure", label: "Departure", sort: "checkOut" },
  { key: "nights", label: "Nights", num: true },
  { key: "channel", label: "Channel" },
  { key: "rate", label: "Rate", num: true },
  { key: "total", label: "Total", num: true, sort: "total" },
  { key: "status", label: "Status" },
];
const MODIFIED = { key: "modified", label: "Modified", sort: "modified" };

const fromLedger = (r) => ({ id: r.id, ref: r.confirmation, guest: r.name, nationality: r.guest.nationality, tier: r.loyalty.tier, room: r.roomNumber, type: r.roomType, arrival: r.checkIn, departure: r.checkOut, nights: r.nights, channel: CHANNEL_LABEL[r.channel] ?? r.channel, rate: r.nightlyRate, total: r.total, statusKey: r.status, status: STATUS_META[r.status]?.label, url: null, ledger: r });
const fromDataverse = (d) => ({ id: d.id, ref: d.ref, guest: d.guest, nationality: d.nationality, tier: d.tier, room: d.roomNumber, type: d.roomType, arrival: d.arrival, departure: d.departure, nights: d.nights, channel: d.channel, rate: d.rate, total: d.total, statusKey: d.statusKey, status: d.status, url: d.url, modifiedOn: d.modifiedOn, ledger: null });

/**
 * Reservations: the hotel's ledger (the app's own view, every booking in the tower) or the same bookings read live from
 * the GuestBooking table in Dynamics 365, with the same filters. A row opens the customer's 360 card.
 */
export default function CrmReservations({ config, enabled, links, initial, onOpenCard }) {
  const today = config.today;
  const [source, setSource] = useState(enabled && initial?.source === "dataverse" ? "dataverse" : "ledger");
  const [filters, setFilters] = useState({ from: today, to: addDays(today, initial?.days ?? 14), status: initial?.status ?? "", roomType: "", channel: "", search: "", arrivals: Boolean(initial?.arrivals) });
  const [text, setText] = useState("");
  const [sort, setSort] = useState("checkIn");
  const [page, setPage] = useState(0);
  const [tokens, setTokens] = useState([null]);
  const dataverse = source === "dataverse";

  const firstPage = () => {
    setPage(0);
    setTokens([null]);
  };
  const change = (patch) => {
    setFilters((f) => ({ ...f, ...patch }));
    firstPage();
  };
  useEffect(() => {
    const value = text.trim();
    if (value === filters.search) return;
    const timer = setTimeout(() => change({ search: value }), 300);
    return () => clearTimeout(timer);
    // `change` only sets state.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text, filters.search]);

  const token = dataverse ? tokens[page] : null;
  const list = useCrm(
    JSON.stringify([source, filters, sort, page, token]),
    (fresh) => {
      const { from, to, status, roomType, channel, search, arrivals } = filters;
      if (!dataverse) return api.reservations({ from, to, status, roomType, channel, search, sort, limit: PAGE, offset: page * PAGE }).then((r) => ({ ...r, connected: true, source }));
      const again = fresh ? 1 : undefined;
      const request = token ? { page: token, fresh: again } : { from, to, status, roomType, channel, search, sort, match: arrivals ? "arrival" : undefined, top: PAGE, fresh: again };
      return api.crmBookings(request).then((r) => ({ ...r, source }));
    },
    { keep: true },
  );
  const data = list.data;
  const current = data?.source === source ? data : null;
  const rows = current?.connected ? (dataverse ? current.rows.map(fromDataverse) : current.rows.map(fromLedger)) : [];
  const total = current?.total ?? 0;
  const offset = dataverse ? (current?.offset ?? 0) : page * PAGE;
  const hasNext = dataverse ? Boolean(current?.next) : offset + rows.length < total;
  const columns = dataverse ? [...COLUMNS, MODIFIED] : COLUMNS;

  const switchSource = (next) => {
    setSource(next);
    setSort((s) => (next === "ledger" && s.replace("-", "") === "modified" ? "checkIn" : s));
    firstPage();
  };
  const sortBy = (field) => {
    setSort((s) => (s === field ? `-${field}` : field));
    firstPage();
  };
  const nextPage = () => {
    if (dataverse) setTokens((t) => [...t.slice(0, page + 1), current.next]);
    setPage((p) => p + 1);
  };
  const open = (row) => {
    if (row.ref) onOpenCard({ ref: row.ref, ledger: row.ledger });
  };

  return (
    <>
      <PageHead
        title="Reservations"
        sub={
          dataverse
            ? `Guest bookings in Dynamics 365 Customer Service · read live${current?.at ? ` · ${updated(Date.parse(current.at))}` : ""}`
            : "The hotel's reservation ledger: every booking in the tower (the featured guests are in Customers 360)"
        }
      >
        <CommandBar label="Reservation commands">
          <Refresh state={list} />
          <Cmd icon={BedDouble} href={links?.bookings ?? null} title="The guest bookings in Dynamics 365 Customer Service">
            Open in Dynamics 365
          </Cmd>
          <span className="crm-cmd-spacer" />
          <span className="crm-cmd-label">Source</span>
          <Seg
            label="Source"
            value={source}
            onChange={switchSource}
            options={[
              { id: "ledger", label: "App ledger" },
              { id: "dataverse", label: "Dynamics 365" },
            ]}
          />
        </CommandBar>
      </PageHead>

      <div className="crm-filters" role="search">
        <label>
          From
          <input type="date" value={filters.from} max={filters.to || undefined} onChange={(e) => e.target.value && change({ from: e.target.value })} />
        </label>
        <label>
          To
          <input type="date" value={filters.to} min={filters.from || undefined} onChange={(e) => e.target.value && change({ to: e.target.value })} />
        </label>
        <label>
          Status
          <select value={filters.status} onChange={(e) => change({ status: e.target.value })}>
            <option value="">Any status</option>
            {Object.entries(STATUS_META).map(([key, meta]) => (
              <option key={key} value={key}>
                {meta.label}
              </option>
            ))}
          </select>
        </label>
        <label>
          Room type
          <select value={filters.roomType} onChange={(e) => change({ roomType: e.target.value })}>
            <option value="">Any room type</option>
            {(config.roomTypes ?? []).map((type) => (
              <option key={type} value={type}>
                {type}
              </option>
            ))}
          </select>
        </label>
        <label>
          Channel
          <select value={filters.channel} onChange={(e) => change({ channel: e.target.value })}>
            <option value="">Any channel</option>
            {Object.entries(CHANNEL_LABEL)
              .filter(([key]) => key !== "other")
              .map(([key, label]) => (
                <option key={key} value={key}>
                  {label}
                </option>
              ))}
          </select>
        </label>
        <label className="crm-filter-search">
          Search
          <span>
            <Search size={14} aria-hidden="true" />
            <input type="search" value={text} maxLength={60} placeholder="Name, reference, room, email…" onChange={(e) => setText(e.target.value)} />
          </span>
        </label>
        {dataverse && (
          <label className="crm-check" title="Arriving between these dates (cancellations and no-shows left out)">
            <input type="checkbox" checked={filters.arrivals} onChange={(e) => change({ arrivals: e.target.checked })} />
            Arrivals only
          </label>
        )}
        <button
          type="button"
          className="crm-btn"
          onClick={() => {
            setText("");
            change({ from: today, to: addDays(today, 14), status: "", roomType: "", channel: "", search: "", arrivals: false });
          }}
          title="Today and the next 14 days, every status"
        >
          <RotateCcw size={14} aria-hidden="true" /> Reset
        </button>
      </div>

      {dataverse && (
        <p className="crm-banner">
          <Database size={15} aria-hidden="true" />
          <span>Live from Dynamics 365: the same bookings the hotel team and the AI agents work with in Customer Service.</span>
        </p>
      )}
      {!dataverse && (
        <p className="crm-banner is-quiet">
          <Info size={15} aria-hidden="true" />
          <span>Stays touching the dates. Switch the source to Dynamics 365 to read the same bookings there.</span>
        </p>
      )}

      {list.error && <ErrorNote error={list.error} onRetry={() => (page ? firstPage() : list.reload())} />}
      {current && !current.connected ? (
        <NotConnected reason={current.reason} />
      ) : (
        <>
          <div className={`crm-grid-wrap${list.loading ? " is-loading" : ""}`}>
            {!current && list.loading ? (
              <Loading text={dataverse ? "Reading the bookings in Dynamics 365…" : "Reading the ledger…"} />
            ) : (
              <table className="crm-grid">
                <thead>
                  <tr>
                    {columns.map((col) => {
                      const active = col.sort && sort.replace("-", "") === col.sort;
                      return (
                        <th key={col.key} scope="col" className={col.num ? "num" : undefined} aria-sort={active ? (sort.startsWith("-") ? "descending" : "ascending") : undefined}>
                          {col.sort ? (
                            <button type="button" onClick={() => sortBy(col.sort)}>
                              {col.label}
                              {active && (sort.startsWith("-") ? <ArrowDown size={12} aria-hidden="true" /> : <ArrowUp size={12} aria-hidden="true" />)}
                            </button>
                          ) : (
                            col.label
                          )}
                        </th>
                      );
                    })}
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr
                      key={r.id}
                      className="is-clickable"
                      tabIndex={0}
                      onClick={() => open(r)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") open(r);
                      }}
                    >
                      <td className="crm-ref">{r.url ? <OpenLink href={r.url}>{r.ref}</OpenLink> : r.ref}</td>
                      <td className="crm-strong">{r.guest ?? "–"}</td>
                      <td className="crm-clip" title={r.nationality ?? ""}>
                        {r.nationality ?? "–"}
                      </td>
                      <td>{r.tier ? <span className={tierClass(r.tier)}>{r.tier}</span> : "–"}</td>
                      <td>{r.room ?? "–"}</td>
                      <td className="crm-clip" title={r.type ?? ""}>
                        {r.type ?? "–"}
                      </td>
                      <td>{day(r.arrival)}</td>
                      <td>{day(r.departure)}</td>
                      <td className="num">{r.nights ?? "–"}</td>
                      <td className="crm-clip" title={r.channel ?? ""}>
                        {r.channel ?? "–"}
                      </td>
                      <td className="num">{qar(r.rate)}</td>
                      <td className="num">{qar(r.total)}</td>
                      <td>
                        <StatusChip status={r.statusKey} label={r.status} />
                      </td>
                      {dataverse && <td title={r.modifiedOn ?? ""}>{r.modifiedOn ? timeAgo(r.modifiedOn) : "–"}</td>}
                    </tr>
                  ))}
                  {!rows.length && (
                    <tr>
                      <td colSpan={columns.length} className="crm-grid-empty">
                        No bookings match these filters.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            )}
          </div>
          <div className="crm-pager">
            <span>
              {rows.length ? `${num(offset + 1)}–${num(offset + rows.length)} of ${num(total)}${current?.totalCapped ? "+" : ""}` : "0 bookings"}
              {dataverse ? " in Dynamics 365" : " in the ledger"}
            </span>
            <span className="crm-pager-buttons">
              <button type="button" className="crm-btn" onClick={() => setPage((p) => Math.max(0, p - 1))} disabled={page === 0 || list.loading}>
                <ChevronLeft size={14} aria-hidden="true" /> Previous
              </button>
              <span>Page {page + 1}</span>
              <button type="button" className="crm-btn" onClick={nextPage} disabled={!hasNext || list.loading}>
                Next <ChevronRight size={14} aria-hidden="true" />
              </button>
            </span>
          </div>
        </>
      )}
    </>
  );
}
