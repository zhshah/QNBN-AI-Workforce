import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Activity, Boxes, Building2, Cable, CheckCircle2, ClipboardList, ExternalLink, Grip, RefreshCw, Search, Unplug, Workflow } from "lucide-react";
import { api, useLive } from "../../api.js";
import { dateTime, HBars, num, pct, PRIORITY_TONE, PRODUCT_COLOR, PRODUCT_LABEL, qar, shortDate, SlaMeter, STAGE_ORDER, useNow } from "./qnbnKit.jsx";
import { isServiceTab, loadService, openService, SERVICE_FILTER, SERVICE_TABS, ServiceDetail, ServiceFilters, ServiceList, ServiceSummary } from "./QnbnService.jsx";
import QnbnInventory from "./QnbnInventory.jsx";
import BrandMark from "../BrandMark.jsx";
import "./qnbn.css";

/** A tab's filters when it is first opened. */
const defaultFilter = (tab) => (isServiceTab(tab) ? SERVICE_FILTER[tab] : tab === "tickets" || tab === "orders" ? { status: "open" } : {});
// Each tab's records in Dynamics 365 (the kind the server opens by its QNBN ID).
const D365_KIND = { clients: "client", services: "service", orders: "order", tickets: "ticket", incidents: "incident", complaints: "complaint", agreements: "agreement", works: "work", access: "access", reviews: "review", claims: "claim" };
const d365Kind = (tab, id) => (tab === "billing" ? (String(id).startsWith("BD-") ? "dispute" : "invoice") : D365_KIND[tab]);
const large = (v) => (Math.abs(v) >= 1e9 ? `QAR ${(v / 1e9).toFixed(v >= 1e11 ? 0 : 2)} bn` : qar(v, true));
const fullDate = (iso) => (iso ? new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Qatar" }) : "–");
const D365_LIVE = { live: "Connected · live", down: "Not reachable just now", off: "Dynamics 365 not connected", connecting: "Connecting…", reconnecting: "Reconnecting" };
// Where a Global Administrator connects Dynamics 365: opened in place when the console passes onNavigate, else by
// this address (the app opens the page from it).
const CONNECT_LINK = "?view=admin&section=integrations";
const connectLink = (onNavigate) => ({
  href: CONNECT_LINK,
  onClick: (e) => {
    if (!onNavigate || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    onNavigate("admin", "integrations");
  },
});

const TABS = [
  ["clients", "Clients", Building2],
  ["services", "Fibre services", Cable],
  ["orders", "Service orders", Workflow],
  ["tickets", "Trouble tickets", ClipboardList],
  ["inventory", "Inventory", Boxes],
  ["incidents", "Major incidents", Activity],
  ...SERVICE_TABS,
];

/** The Telecommunications edition's CRM: QNBN's clients, fibre services, orders and trouble tickets, and the client-service and commercial records (complaints, billing, agreements, planned works, site access, reviews, claims), as kept in Dynamics 365 when it is connected, else as the app keeps them itself (and says so). */
export default function QnbnClients({ section, onSection, can = () => true, onNavigate = null }) {
  const tab = TABS.some(([id]) => id === section) ? section : "clients";
  const [q, setQ] = useState("");
  // Every tab keeps its own filters; the rows, the summary and the open record are kept with the tab they came from,
  // so a tab never draws another tab's records while its own load (the tabs' records have different shapes).
  const [filters, setFilters] = useState({});
  const filter = useMemo(() => filters[tab] ?? defaultFilter(tab), [filters, tab]);
  const setFilter = useCallback((next) => setFilters((all) => ({ ...all, [tab]: typeof next === "function" ? next(all[tab] ?? defaultFilter(tab)) : next })), [tab]);
  const [loaded, setLoaded] = useState({ tab: null, rows: null, summary: null });
  const rows = loaded.tab === tab ? loaded.rows : null;
  const summary = loaded.tab === tab ? loaded.summary : null;
  const [opened, setOpened] = useState({ tab: null, id: null, detail: null });
  const selected = opened.tab === tab ? opened.id : null;
  const detail = opened.tab === tab ? opened.detail : null;
  const [sync, setSync] = useState(null);
  const [d365, setD365] = useState(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState(null);
  const now = useNow(30_000);
  const latest = useRef(0);

  const load = useCallback(async () => {
    // Only the latest request is shown: an earlier tab's or filter's answer arriving late is dropped.
    const request = ++latest.current;
    const show = (list, extra = null) => request === latest.current && setLoaded({ tab, rows: list, summary: extra });
    // The Inventory tab reads its own records (QnbnInventory).
    if (tab === "inventory") return show([]);
    if (isServiceTab(tab)) {
      const r = await loadService(tab, filter);
      return show(r.rows, r.summary);
    }
    const params = { q, ...filter };
    const data =
      tab === "clients" ? await api.qnbnClients(params) : tab === "services" ? (await api.qnbnServices({ ...params, limit: 300 })).items : tab === "orders" ? (await api.qnbnOrders(filter)).items : tab === "tickets" ? (await api.qnbnTickets({ ...filter, days: filter.status === "open" ? 0 : 90 })).items : await api.qnbnIncidents();
    show(data);
  }, [tab, q, filter]);
  useEffect(() => {
    load().catch((e) => setNote(e.message));
  }, [load]);
  useEffect(() => {
    api.qnbnSync?.().then(setSync, () => {});
  }, [tab]);
  useEffect(() => {
    let alive = true;
    const read = () => api.qnbnCrmLive().then((r) => alive && setD365(r), () => alive && setD365((d) => d ?? { readable: false, connected: false, links: {} }));
    read();
    const t = setInterval(read, 60_000);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, []);
  useLive("qnbn.updated", load);

  const open = useCallback(
    async (id) => {
      const at = tab;
      setOpened({ tab: at, id, detail: null });
      const get = isServiceTab(at) ? (x) => openService(at, x) : { clients: api.qnbnClient, services: api.qnbnService, orders: api.qnbnOrder, tickets: api.qnbnTicket }[at];
      const found = get ? await get(id).catch(() => null) : ((rows ?? []).find((r) => r.id === id) ?? null);
      // Still the record on screen (the person may have opened another one, or another tab, meanwhile)?
      setOpened((cur) => (cur.tab === at && cur.id === id ? { ...cur, detail: found } : cur));
    },
    [tab, rows],
  );
  useEffect(() => {
    setOpened({ tab: null, id: null, detail: null });
  }, [tab]);

  const act = async (work, done) => {
    setBusy(true);
    setNote(null);
    try {
      const r = await work();
      setNote(done(r));
      await load();
      if (selected) await open(selected);
    } catch (e) {
      setNote(e.message);
    } finally {
      setBusy(false);
    }
  };

  const visible = useMemo(() => {
    if (!rows) return null;
    const words = q.trim().toLowerCase();
    if (!words || tab === "clients" || tab === "services") return rows;
    return rows.filter((r) => JSON.stringify([r.id, r.title, r.subject, r.clientName, r.contractor, r.siteName, r.period]).toLowerCase().includes(words));
  }, [rows, q, tab]);

  const links = d365?.links ?? {};
  // Dynamics 365 is configured but does not answer: QNBN's own records are shown and the agents' changes wait to sync.
  const health = d365?.health ?? sync?.health ?? null;
  const away = health?.state === "reconnecting" ? health : null;
  const live = !d365 ? "connecting" : !d365.readable ? "off" : d365.connected ? "live" : away ? "reconnecting" : "down";
  const counts = d365?.connected ? d365.counts : null;
  // No Dynamics 365 here (or not known yet): the page shows the records the app keeps, and says so.
  const local = !d365?.readable;
  const canConnect = can("integrations.manage");

  return (
    <div className="aur-page qn-crm">
      {local ? (
        <header className="crm-bar qn-d365-bar is-local">
          <span className="crm-waffle" aria-hidden="true">
            <Grip size={18} />
          </span>
          <span className="crm-brand">CRM</span>
          <span className="crm-bar-sep" aria-hidden="true" />
          <span className="crm-bar-app">The records the app keeps</span>
          <div className="crm-bar-right">
            <span className={`crm-live is-${live}`} role="status" title="These are the app's own records, kept current by the agents in its data store">
              <span className="crm-live-dot" aria-hidden="true" />
              {d365 ? D365_LIVE.off : "Checking Dynamics 365…"}
            </span>
            {d365 && canConnect && (
              <a className="crm-bar-open" {...connectLink(onNavigate)} title="Admin › Integrations › Dynamics 365">
                <Unplug size={14} aria-hidden="true" /> Connect it in Admin › Integrations
              </a>
            )}
          </div>
        </header>
      ) : (
      <header className="crm-bar qn-d365-bar">
        {links.org && !away ? (
          <a className="crm-waffle" href={`${links.org.url}/apps`} target="_blank" rel="noreferrer" title="The organisation's Dynamics 365 apps" aria-label="App launcher">
            <Grip size={18} aria-hidden="true" />
          </a>
        ) : (
          <span className="crm-waffle" aria-hidden="true">
            <Grip size={18} />
          </span>
        )}
        <img className="qn-d365-logo" src="/ms-icons/d365.svg" alt="" width="24" height="24" />
        <span className="crm-brand">Dynamics 365</span>
        <span className="crm-bar-sep" aria-hidden="true" />
        <span className="crm-bar-app">Customer Service</span>
        <span className="crm-bar-dot" aria-hidden="true">
          ·
        </span>
        <span className="crm-bar-app crm-bar-app-name">{links.appName ?? "QNBN Network Operations"}</span>
        <div className="crm-bar-right">
          {links.org && (
            <span className="crm-org" title={links.org.url}>
              <Building2 size={14} aria-hidden="true" />
              {links.org.host.split(".")[0]}
              <small>{links.org.host.split(".").slice(1).join(".")}</small>
            </span>
          )}
          <span className={`crm-live is-${live}`} role="status" title={away ? "Dynamics 365 does not answer just now: the agents go on, and every change they make is written there as soon as it answers again" : "The CRM pages read Dynamics 365 live; the agents write every change back as it happens"}>
            <span className="crm-live-dot" aria-hidden="true" />
            {D365_LIVE[live]}
            {away ? ` · ${num(away.waiting)} waiting to sync` : ""}
          </span>
          {links.app && (
            <a className="crm-bar-open" href={links.app} target="_blank" rel="noreferrer" title="Open the QNBN Network Operations app in Dynamics 365">
              <ExternalLink size={14} aria-hidden="true" /> Open in Dynamics 365
            </a>
          )}
        </div>
      </header>
      )}
      <header className="aur-hero">
        <div>
          <div className="aur-eyebrow">
            {local ? (
              <>
                <Boxes size={15} aria-hidden="true" /> QNBN's records, kept by the agents in the app
              </>
            ) : (
              <>
                <img src="/ms-icons/d365-customer-service.svg" alt="" width="15" height="15" /> Dynamics 365 Customer Service · QNBN Network Operations
              </>
            )}
          </div>
          <h1>
            Clients, services and <span className="aur-gradient-text">every fault on the clock</span>
          </h1>
          <p>QNBN's clients, fibre services, orders, tickets on the SLA clock, spare parts in every store and the commercial records, kept by the agents.</p>
          {counts && (
            <div className="qn-d365-counts" aria-label="Live in Dynamics 365">
              <span>
                <b>{num(counts.openCases)}</b> open cases
              </span>
              <span>
                <b>{num(counts.services)}</b> fibre services
              </span>
              <span>
                <b>{num(counts.openOrders)}</b> open orders{counts.atRisk ? ` · ${num(counts.atRisk)} at risk` : ""}
              </span>
              {counts.pipeline != null && (
                <span>
                  <b>{num(counts.pipeline)}</b> opportunities in Sales
                </span>
              )}
            </div>
          )}
          {away && (
            <p className="qn-d365-notice" role="status">
              <RefreshCw size={14} aria-hidden="true" />
              <span>
                <b>Dynamics 365 is reconnecting</b> · {away.waiting ? `${num(away.waiting)} change${away.waiting === 1 ? "" : "s"} waiting to sync` : "nothing waiting to sync"} · showing QNBN's own records
              </span>
            </p>
          )}
          {d365 && local && (
            <p className="qn-d365-notice" role="note">
              <Unplug size={14} aria-hidden="true" />
              <span>
                <b>Dynamics 365 is not connected</b> · these are the records the app keeps in its own data store, kept current by the agents
                {canConnect && (
                  <>
                    {" · "}
                    <a {...connectLink(onNavigate)}>Connect it in Admin › Integrations</a>
                  </>
                )}
              </span>
            </p>
          )}
        </div>
        <div className="qn-sync">
          <span className={`aur-badge qn-brand-badge ${away ? "is-warn" : sync?.dynamics?.active ? "is-ok" : "is-muted"}`}>
            <img src="/ms-icons/d365.svg" alt="" width="14" height="14" /> Dynamics 365 {away ? `reconnecting · ${num(away.waiting)} waiting` : sync?.dynamics?.active ? `in sync · ${num(sync.dynamics.writes)} writes` : sync?.dynamics?.configured ? "connected" : sync?.dynamics?.readOnly ? "read only" : "not connected"}
          </span>
          <span className={`aur-badge qn-brand-badge ${sync?.fabric?.streaming ? "is-ok" : "is-muted"}`}>
            <img src="/ms-icons/fabric.svg" alt="" width="14" height="14" /> Fabric {sync?.fabric?.database ?? "–"}
            {sync?.fabric?.streaming ? " · streaming" : ""}
          </span>
        </div>
      </header>

      <div className="qn-crm-tools">
        <div className="aur-tabs" role="tablist" aria-label="Records">
          {TABS.map(([id, label, Icon]) => (
            <button key={id} type="button" role="tab" aria-selected={tab === id} onClick={() => onSection?.(id)}>
              <Icon size={14} aria-hidden="true" /> {label}
            </button>
          ))}
        </div>
        <label className="qn-search">
          <Search size={14} aria-hidden="true" />
          <input type="search" placeholder={tab === "inventory" ? "Search a part, a SKU, a vendor or a bin…" : "Search names, IDs, places…"} value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search" />
        </label>
        {tab === "services" && (
          <>
            <select value={filter.product ?? ""} onChange={(e) => setFilter((f) => ({ ...f, product: e.target.value }))} aria-label="Product">
              <option value="">Every product</option>
              {Object.entries(PRODUCT_LABEL).map(([id, label]) => (
                <option key={id} value={id}>
                  {label}
                </option>
              ))}
            </select>
            <select value={filter.criticality ?? ""} onChange={(e) => setFilter((f) => ({ ...f, criticality: e.target.value }))} aria-label="Criticality">
              <option value="">Any criticality</option>
              <option value="critical">Critical</option>
              <option value="high">High</option>
              <option value="standard">Standard</option>
            </select>
          </>
        )}
        {(tab === "tickets" || tab === "orders") && (
          <select value={filter.status ?? ""} onChange={(e) => setFilter((f) => ({ ...f, status: e.target.value }))} aria-label="Status">
            <option value="open">Open</option>
            {tab === "tickets" ? <option value="resolved">Resolved (90 days)</option> : <option value="completed">Completed</option>}
            <option value="">All</option>
          </select>
        )}
        {isServiceTab(tab) && <ServiceFilters tab={tab} filter={filter} setFilter={setFilter} />}
        {links.lists?.[tab] && (
          <a className="aur-btn is-ghost qn-d365-list" href={links.lists[tab]} target="_blank" rel="noreferrer" title="This list, in the QNBN Network Operations app in Dynamics 365">
            <img src="/ms-icons/d365.svg" alt="" width="15" height="15" /> Open the list in Dynamics 365 <ExternalLink size={13} aria-hidden="true" />
          </a>
        )}
        {note && <span className="aur-muted">{note}</span>}
      </div>
      {isServiceTab(tab) && <ServiceSummary tab={tab} summary={summary} onOpen={open} />}

      {tab === "inventory" ? (
        <QnbnInventory q={q} can={can} d365={d365} />
      ) : (
      <div className={`qn-crm-body${selected ? "" : " is-full"}`}>
        <section className="aur-card">
          <div className="aur-scroll qn-crm-list">
            {!visible ? <div className="aur-empty aur-scan">{d365?.readable ? "Reading Dynamics 365…" : "Reading the records…"}</div> : visible.length === 0 ? <div className="aur-empty">Nothing matches.</div> : isServiceTab(tab) ? <ServiceList tab={tab} rows={visible} selected={selected} onOpen={open} now={now} /> : <List tab={tab} rows={visible} selected={selected} onOpen={open} now={now} />}
          </div>
        </section>
        {selected && (
          <aside className="aur-card qn-drawer" aria-label="Details">
            <D365Record kind={d365Kind(tab, selected)} id={selected} d365={d365} />
            <div className="aur-card-body">{!detail ? <div className="aur-empty aur-scan">Opening…</div> : isServiceTab(tab) ? <ServiceDetail tab={tab} d={detail} now={now} busy={busy} can={can} onAct={act} /> : <Detail tab={tab} d={detail} now={now} busy={busy} can={can} onAct={act} />}</div>
          </aside>
        )}
      </div>
      )}
    </div>
  );
}

/** Where the record lives: Dynamics 365, kept in sync by the agents, one click to open it there (or the app's own record). */
function D365Record({ kind, id, d365 }) {
  if (!kind || !id) return null;
  const ready = Boolean(d365?.readable);
  // While Dynamics 365 is reconnecting the record is QNBN's own: it opens there again once Dynamics 365 answers.
  const away = d365?.health?.state === "reconnecting";
  return (
    <div className="qn-d365-record">
      <img src="/ms-icons/d365-customer-service.svg" alt="" width="22" height="22" />
      <span>
        <b>{ready ? `${id} in Dynamics 365` : `${id} · kept by the app`}</b>
        <small>{!ready ? "Dynamics 365 is not connected: this is the app's own record, kept current by the agents" : away ? "Reconnecting · showing QNBN's own record" : `${d365.links?.appName ?? "QNBN Network Operations"} · kept in sync by the agents`}</small>
      </span>
      {ready && !away ? (
        <a className="aur-btn" href={api.qnbnD365Open(kind, id)} target="_blank" rel="noreferrer" title={`Open ${id} in Dynamics 365`}>
          Open <ExternalLink size={13} aria-hidden="true" />
        </a>
      ) : ready ? (
        <button type="button" className="aur-btn is-ghost" disabled title="Dynamics 365 is reconnecting: the record opens there as soon as it answers again">
          Open <ExternalLink size={13} aria-hidden="true" />
        </button>
      ) : null}
    </div>
  );
}

function List({ tab, rows, selected, onOpen, now }) {
  const row = (id, cells) => (
    <tr key={id} className={selected === id ? "is-selected" : ""} onClick={() => onOpen(id)}>
      {cells}
    </tr>
  );
  if (tab === "clients")
    return (
      <table className="aur-table">
        <thead>
          <tr>
            <th>Client</th>
            <th>Sector</th>
            <th>SLA</th>
            <th className="is-num">Services</th>
            <th className="is-num">Monthly</th>
            <th className="is-num">Open tickets</th>
            <th className="is-num">Availability 30d</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((c) =>
            row(c.id, [
              <td key="n">
                <div className="brand-row">
                  <BrandMark name={c.name} short={c.short} id={c.id} size={30} />
                  <div>
                    <strong>{c.name}</strong>
                    <div className="aur-muted">{c.type}</div>
                  </div>
                </div>
              </td>,
              <td key="s">{c.sector}</td>,
              <td key="l">
                <span className={`aur-badge ${c.sla === "Critical" ? "is-ai" : c.sla === "Enhanced" ? "is-info" : "is-muted"}`}>{c.sla}</span>
              </td>,
              <td key="v" className="is-num">
                {num(c.services)}
              </td>,
              <td key="m" className="is-num">
                {qar(c.mrcQar, true)}
              </td>,
              <td key="t" className="is-num">
                {c.openTickets ? <span className={`aur-badge ${c.p1 ? "is-bad" : "is-warn"}`}>{c.openTickets}</span> : "–"}
              </td>,
              <td key="a" className="is-num">
                {c.availability30.toFixed(3)}%
              </td>,
            ]),
          )}
        </tbody>
      </table>
    );
  if (tab === "services")
    return (
      <table className="aur-table">
        <thead>
          <tr>
            <th>Service</th>
            <th>Client</th>
            <th>Product</th>
            <th>Status</th>
            <th className="is-num">km</th>
            <th className="is-num">Monthly</th>
            <th>SLA</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((s) =>
            row(s.id, [
              <td key="i">
                <span className="aur-mono">{s.id}</span>
                <div className="aur-muted qn-clip">{s.name}</div>
              </td>,
              <td key="c">{s.clientName}</td>,
              <td key="p">
                <span className="aur-badge" style={{ borderColor: PRODUCT_COLOR[s.product], color: PRODUCT_COLOR[s.product] }}>
                  {s.product}
                </span>
              </td>,
              <td key="st">
                <span className={`aur-badge ${s.status === "active" ? "is-ok" : s.status === "pending" ? "is-info" : "is-muted"}`}>{s.status}</span>
              </td>,
              <td key="k" className="is-num">
                {s.distanceKm}
              </td>,
              <td key="m" className="is-num">
                {qar(s.mrc)}
              </td>,
              <td key="l">{s.protection?.length ? <span className="aur-badge is-ai">diverse</span> : <span className="aur-muted">{s.sla}</span>}</td>,
            ]),
          )}
        </tbody>
      </table>
    );
  if (tab === "orders")
    return (
      <table className="aur-table">
        <thead>
          <tr>
            <th>Order</th>
            <th>Client · request</th>
            <th>Stage</th>
            <th>Committed</th>
            <th className="is-num">First year</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((o) =>
            row(o.id, [
              <td key="i" className="aur-mono">
                {o.id}
              </td>,
              <td key="t">
                <strong>{o.clientName}</strong>
                <div className="aur-muted qn-clip">{o.title}</div>
              </td>,
              <td key="s">
                <span className={`aur-badge ${o.status === "completed" ? "is-ok" : o.status === "cancelled" ? "is-muted" : o.atRisk ? "is-warn" : "is-info"}`}>{o.status === "cancelled" ? "Cancelled" : o.stage}</span>
              </td>,
              <td key="c" className={o.status === "open" && Date.parse(o.committedAt) < now ? "qn-late" : ""}>
                {shortDate(o.committedAt)}
              </td>,
              <td key="v" className="is-num">
                {qar(o.quoteQar, true)}
              </td>,
            ]),
          )}
        </tbody>
      </table>
    );
  if (tab === "tickets")
    return (
      <table className="aur-table">
        <thead>
          <tr>
            <th>Ticket</th>
            <th>Client · fault</th>
            <th>Opened</th>
            <th>Repair-time clock</th>
            <th className="is-num">Credit</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((t) =>
            row(t.id, [
              <td key="i">
                <span className={`aur-badge ${PRIORITY_TONE[t.priority]}`}>{t.priority}</span> <span className="aur-mono">{t.id}</span>
              </td>,
              <td key="t">
                <strong>{t.clientName}</strong>
                <div className="aur-muted qn-clip">{t.title}</div>
              </td>,
              <td key="o" className="aur-muted">
                {dateTime(t.openedAt)}
              </td>,
              <td key="c">{t.outage && !t.excused ? <SlaMeter openedAt={t.openedAt} dueAt={t.frtDueAt} restoredAt={t.restoredAt} now={now} /> : <span className="aur-badge is-muted">{t.excused ? "client side" : "no outage"}</span>}</td>,
              <td key="v" className="is-num">
                {t.creditQar ? <span className="qn-late">{qar(t.creditQar)}</span> : "–"}
              </td>,
            ]),
          )}
        </tbody>
      </table>
    );
  return (
    <table className="aur-table">
      <thead>
        <tr>
          <th>Incident</th>
          <th>What happened</th>
          <th className="is-num">Down</th>
          <th className="is-num">Clients</th>
          <th className="is-num">Hours</th>
          <th className="is-num">Credits</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((i) =>
          row(i.id, [
            <td key="i">
              <span className={`aur-badge ${i.status === "open" ? "is-bad" : "is-ok"}`}>{i.status === "open" ? "live" : "restored"}</span> <span className="aur-mono">{i.id}</span>
            </td>,
            <td key="t">
              <strong className="qn-clip">{i.title}</strong>
              <div className="aur-muted">
                {dateTime(i.openedAt)} · {i.causeLabel}
              </div>
            </td>,
            <td key="d" className="is-num">
              {num(i.servicesDown)}
            </td>,
            <td key="c" className="is-num">
              {i.clients}
            </td>,
            <td key="h" className="is-num">
              {i.durationH ?? "–"}
            </td>,
            <td key="v" className="is-num">
              {qar(i.creditsQar, true)}
            </td>,
          ]),
        )}
      </tbody>
    </table>
  );
}

function Detail({ tab, d, now, busy, can, onAct }) {
  const p = tab === "clients" ? d.profile : null;
  const msfa = tab === "clients" ? d.agreements?.find((a) => a.type === "msfa") : null;
  if (tab === "clients")
    return (
      <>
        <div className="qn-drawer-head">
          <span className="aur-eyebrow">
            {d.sector} · {d.type}
          </span>
          <div className="brand-row">
            <BrandMark name={d.name} short={d.short} id={d.id} size={38} />
            <h2>{d.name}</h2>
          </div>
          <span className="aur-muted">
            Client since {d.since} · {d.slaLabel}
          </span>
        </div>
        <div className="qn-mini-kpis">
          <div>
            <span>Services</span>
            <b>{num(d.services)}</b>
          </div>
          <div>
            <span>Monthly</span>
            <b>{qar(d.mrcQar, true)}</b>
          </div>
          <div>
            <span>Availability</span>
            <b>{d.availability30.toFixed(3)}%</b>
          </div>
        </div>
        {p && (
          <>
            <h3>Account</h3>
            <dl className="qn-kv">
              <dt>Account number</dt>
              <dd className="aur-mono">{p.accountNumber}</dd>
              <dt>Legal name</dt>
              <dd>{p.legalName}</dd>
              <dt>Industry</dt>
              <dd>
                {p.industry}
                {p.isic ? ` · ${p.isic}` : ""}
              </dd>
              <dt>Ownership</dt>
              <dd>{p.ownershipText}</dd>
              {p.group && (
                <>
                  <dt>Group</dt>
                  <dd>{p.group}</dd>
                </>
              )}
              <dt>Head office</dt>
              <dd>{p.address}</dd>
              {p.groupHeadquarters && (
                <>
                  <dt>Group HQ</dt>
                  <dd>{p.groupHeadquarters}</dd>
                </>
              )}
              {p.website && (
                <>
                  <dt>Website</dt>
                  <dd>
                    <a href={p.website} target="_blank" rel="noreferrer">
                      {p.website.replace(/^https?:\/\//, "")}
                    </a>
                  </dd>
                </>
              )}
              {p.employees ? (
                <>
                  <dt>Employees</dt>
                  <dd>{num(p.employees)}</dd>
                </>
              ) : null}
              {p.revenueQar ? (
                <>
                  <dt>Revenue</dt>
                  <dd>
                    {large(p.revenueQar)} · {p.revenueYear}
                  </dd>
                </>
              ) : null}
              {p.founded ? (
                <>
                  <dt>Founded</dt>
                  <dd>{p.founded}</dd>
                </>
              ) : null}
              <dt>Tier</dt>
              <dd>
                {p.tier} · {d.accountManager}
              </dd>
            </dl>
          </>
        )}
        {msfa && (
          <>
            <h3>Contract</h3>
            <dl className="qn-kv">
              <dt>Agreement</dt>
              <dd className="aur-mono">{msfa.id}</dd>
              <dt>Status</dt>
              <dd>{msfa.status}</dd>
              <dt>Commenced</dt>
              <dd>{fullDate(msfa.commencedAt)}</dd>
              <dt>Current term</dt>
              <dd>
                {fullDate(msfa.termStartAt)} – {fullDate(msfa.termEndAt)}
              </dd>
              <dt>Notice by</dt>
              <dd>
                {fullDate(msfa.noticeByAt)}
                {msfa.daysToNotice != null ? (msfa.daysToNotice >= 0 ? ` · ${msfa.daysToNotice} days left` : " · passed: renews") : ""}
              </dd>
              {p && (
                <>
                  <dt>Billing</dt>
                  <dd>
                    {p.paymentTerms} · {p.billing.poRequired ? "purchase order required" : "no purchase order"}
                  </dd>
                </>
              )}
            </dl>
          </>
        )}
        <h3>What they rent</h3>
        <HBars rows={d.products.map((p) => ({ key: p.product, label: PRODUCT_LABEL[p.product] ?? p.product, value: p.mrc, display: `${p.services} · ${qar(p.mrc, true)}`, color: PRODUCT_COLOR[p.product] }))} />
        <h3>SLA · 90 days</h3>
        <dl className="qn-kv">
          <dt>Faults repaired</dt>
          <dd>{num(d.sla.frt90)}</dd>
          <dt>Breaches</dt>
          <dd>{num(d.sla.breaches90)}</dd>
          <dt>Service credits</dt>
          <dd>{qar(d.sla.credits90)}</dd>
        </dl>
        <h3>People</h3>
        <ul className="qn-list">
          {d.contacts.map((p) => (
            <li key={p.id}>
              <span className="aur-orb" style={{ "--orb": "22px" }} aria-hidden="true" />
              <span className="qn-clip">
                <strong>{p.name ?? "Primary contact"}</strong> {p.role ? `· ${p.role}` : p.primary ? "· primary" : ""}
                {p.department ? <small className="aur-muted"> · {p.department}{p.escalation ? ` · ${p.escalation.replace(/^Level (\d): (.*)$/, "L$1 $2")}` : ""}</small> : null}
              </span>
              <span className="aur-muted aur-mono">{p.id}</span>
            </li>
          ))}
        </ul>
        <h3>Open tickets and orders</h3>
        <ul className="qn-list">
          {[...d.tickets.filter((t) => t.status === "open").map((t) => ({ id: t.id, badge: t.priority, tone: PRIORITY_TONE[t.priority], text: t.title })), ...d.orders.filter((o) => o.status === "open").map((o) => ({ id: o.id, badge: o.stage, tone: "is-info", text: o.title }))].slice(0, 10).map((x) => (
            <li key={x.id}>
              <span className={`aur-badge ${x.tone}`}>{x.badge}</span>
              <span className="qn-clip">{x.text}</span>
              <span className="aur-mono aur-muted">{x.id}</span>
            </li>
          ))}
        </ul>
      </>
    );
  if (tab === "services")
    return (
      <>
        <div className="qn-drawer-head">
          <span className="aur-eyebrow">
            {d.productName} · tariff {d.tariff}
          </span>
          <h2 className="aur-mono">{d.id}</h2>
          <span>{d.name}</span>
        </div>
        <div className="qn-mini-kpis">
          <div>
            <span>Monthly</span>
            <b>{qar(d.mrc)}</b>
          </div>
          <div>
            <span>Distance</span>
            <b>{d.distanceKm} km</b>
          </div>
          <div>
            <span>Avail. 90d</span>
            <b>{d.availability90.toFixed(3)}%</b>
          </div>
        </div>
        <h3>Service</h3>
        <dl className="qn-kv">
          <dt>Client</dt>
          <dd>{d.clientName}</dd>
          <dt>Status</dt>
          <dd>{d.status}</dd>
          <dt>Criticality</dt>
          <dd>{d.criticality}</dd>
          <dt>SLA</dt>
          <dd>{d.slaLabel}</dd>
          <dt>A-end · B-end</dt>
          <dd>
            {d.aEndName} ↔ {d.bEndName}
          </dd>
          <dt>Activated</dt>
          <dd>{shortDate(d.activatedOn)}</dd>
          <dt>Set-up</dt>
          <dd>{qar(d.nrc)}</dd>
        </dl>
        <h3>Route</h3>
        <div className="qn-route">
          {(d.pathNames ?? []).map((n) => (
            <span key={n} className="aur-badge is-info">
              {n}
            </span>
          ))}
        </div>
        {d.protectionNames?.length > 0 && (
          <>
            <h3>Diverse route</h3>
            <div className="qn-route">
              {d.protectionNames.map((n) => (
                <span key={n} className="aur-badge is-ai">
                  {n}
                </span>
              ))}
            </div>
          </>
        )}
        <h3>Recent tickets</h3>
        <ul className="qn-list">
          {d.tickets.length ? d.tickets.map((t) => (
            <li key={t.id}>
              <span className={`aur-badge ${PRIORITY_TONE[t.priority]}`}>{t.priority}</span>
              <span className="qn-clip">{t.title}</span>
              <span className="aur-muted">{shortDate(t.openedAt)}</span>
            </li>
          )) : <li className="aur-muted">No fault in 90 days.</li>}
        </ul>
      </>
    );
  if (tab === "orders") {
    const flow = d.stagesAll ?? STAGE_ORDER;
    const at = flow.indexOf(d.stage);
    return (
      <>
        <div className="qn-drawer-head">
          <span className="aur-eyebrow">
            {d.productName} · {d.channel}
          </span>
          <h2 className="aur-mono">{d.id}</h2>
          <span>{d.title}</span>
        </div>
        <div className="qn-mini-kpis">
          <div>
            <span>First year</span>
            <b>{qar(d.quoteQar, true)}</b>
          </div>
          <div>
            <span>Committed</span>
            <b className={d.status === "open" && Date.parse(d.committedAt) < now ? "qn-late" : ""}>{shortDate(d.committedAt)}</b>
          </div>
          <div>
            <span>Supply</span>
            <b>{d.supplyDays ?? "–"} wd</b>
          </div>
        </div>
        <h3>Stages</h3>
        <div className="qn-stepper">
          {flow.map((s, i) => (
            <span key={s} className={d.status === "completed" || i < at ? "is-done" : i === at && d.status === "open" ? "is-current" : ""}>
              {s}
            </span>
          ))}
        </div>
        <h3>Order</h3>
        <dl className="qn-kv">
          <dt>Client</dt>
          <dd>{d.clientName}</dd>
          <dt>Ordered</dt>
          <dd>{dateTime(d.orderedAt)}</dd>
          <dt>Building</dt>
          <dd>{d.rfsBuilding ? "Ready for service (10 working days)" : "Survey, permits and civil works first"}</dd>
          <dt>Monthly · set-up</dt>
          <dd>
            {qar(d.mrc)} · {qar(d.nrc)}
          </dd>
          {d.delayDays > 0 && (
            <>
              <dt>Late</dt>
              <dd className="qn-late">
                {d.delayDays} working days · {d.compensationDays} free days owed
              </dd>
            </>
          )}
        </dl>
        {d.status === "open" && can("missions.manage") && (
          <div className="aur-actions" style={{ marginTop: 14 }}>
            <button type="button" className="aur-btn" disabled={busy} onClick={() => onAct(() => api.qnbnOrderAdvance(d.id), (r) => `${r.id} moved to ${r.stage}`)}>
              <CheckCircle2 size={15} aria-hidden="true" /> Move to {flow[Math.min(flow.length - 1, at + 1)]}
            </button>
          </div>
        )}
      </>
    );
  }
  if (tab === "tickets")
    return (
      <>
        <div className="qn-drawer-head">
          <span className="aur-eyebrow">
            {d.priority} · {d.causeLabel}
          </span>
          <h2 className="aur-mono">{d.id}</h2>
          <span>{d.title}</span>
        </div>
        {d.outage && !d.excused && <SlaMeter openedAt={d.openedAt} dueAt={d.frtDueAt} restoredAt={d.restoredAt} now={now} />}
        <h3>Ticket</h3>
        <dl className="qn-kv">
          <dt>Client</dt>
          <dd>{d.clientName}</dd>
          <dt>Service</dt>
          <dd className="aur-mono">
            {d.service}
            {d.services?.length > 1 ? ` + ${d.services.length - 1} more` : ""}
          </dd>
          <dt>Detected by</dt>
          <dd>{d.detectedBy}</dd>
          <dt>Opened</dt>
          <dd>{dateTime(d.openedAt)}</dd>
          <dt>SLA</dt>
          <dd>{d.slaLabel}</dd>
          {d.restoredAt && (
            <>
              <dt>Restored</dt>
              <dd>
                {dateTime(d.restoredAt)} · {d.frtHours} h
              </dd>
            </>
          )}
          {d.creditQar > 0 && (
            <>
              <dt>Service credit</dt>
              <dd className="qn-late">{qar(d.creditQar)}</dd>
            </>
          )}
          {d.incident && (
            <>
              <dt>Major incident</dt>
              <dd className="aur-mono">{d.incident}</dd>
            </>
          )}
        </dl>
        <h3>What happened</h3>
        <p className="aur-muted">{d.description}</p>
        {d.resolution && (
          <>
            <h3>Resolution</h3>
            <p>{d.resolution}</p>
          </>
        )}
        {d.status === "open" && can("missions.manage") && (
          <div className="aur-actions" style={{ marginTop: 14 }}>
            <button type="button" className="aur-btn" disabled={busy} onClick={() => onAct(() => api.qnbnTicketResolve(d.id), (r) => `${r.id} resolved in ${r.frtHours} h${r.creditQar ? ` · credit ${qar(r.creditQar)}` : ""}`)}>
              <CheckCircle2 size={15} aria-hidden="true" /> Resolve (repaired and tested)
            </button>
          </div>
        )}
      </>
    );
  return (
    <>
      <div className="qn-drawer-head">
        <span className="aur-eyebrow">
          {d.causeLabel} · {d.region}
        </span>
        <h2 className="aur-mono">{d.id}</h2>
        <span>{d.title}</span>
      </div>
      <div className="qn-mini-kpis">
        <div>
          <span>Down</span>
          <b>{num(d.servicesDown)}</b>
        </div>
        <div>
          <span>Rerouted</span>
          <b>{num(d.servicesRerouted)}</b>
        </div>
        <div>
          <span>Clients</span>
          <b>{num(d.clients)}</b>
        </div>
      </div>
      <dl className="qn-kv" style={{ marginTop: 12 }}>
        <dt>Cable</dt>
        <dd className="aur-mono">{d.segment ?? d.site}</dd>
        <dt>Opened</dt>
        <dd>{dateTime(d.openedAt)}</dd>
        <dt>Restored</dt>
        <dd>{d.restoredAt ? `${dateTime(d.restoredAt)} · ${d.durationH} h` : "in progress"}</dd>
        <dt>5G sites · homes</dt>
        <dd>
          {num(d.cellsAffected)} · {num(d.homesAffected)}
        </dd>
        <dt>Credits</dt>
        <dd>{qar(d.creditsQar)}</dd>
        {d.permit && (
          <>
            <dt>Dig permit</dt>
            <dd>
              {d.permit} {d.contractor ? `· ${d.contractor}` : ""}
            </dd>
          </>
        )}
        {d.recoveryQar > 0 && (
          <>
            <dt>Cost recovery</dt>
            <dd>{qar(d.recoveryQar)} claimed</dd>
          </>
        )}
      </dl>
      <h3>Child tickets</h3>
      <div className="qn-route">
        {(d.tickets ?? []).slice(0, 40).map((id) => (
          <span key={id} className="aur-badge aur-mono">
            {id}
          </span>
        ))}
      </div>
    </>
  );
}
