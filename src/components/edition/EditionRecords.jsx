import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { BookOpen, Building2, ExternalLink, Grip, Search, X } from "lucide-react";
import { api } from "../../api.js";
import { qarShort } from "../dashboard/overviewKit.jsx";
import { num, PRIORITY_TONE } from "../qnbn/qnbnKit.jsx";
import { kitIcon } from "./kitIcons.js";
import "../qnbn/qnbn.css";
import "./edition.css";

// The industries' own words for trouble, for something to watch and for all well (a status is read in that order).
const BAD = /\b(tripped|failed|failure|down|critical|breach|overdue|late|below minimum|off-air|off air|rejected|blocked|stopped|outage|fault|faulted|out of service|out of stock|offline|off supply|aog|lost|alarm|safe alarm|suspended|cancelled|diverted|above limit|above permit|over limit|excess|unapproved|penalty|not answering|no free spare|dispute|withheld|behind programme|off-spec|short|missing|held|payment held|count difference|no final answer)\b/i;
const WARN = /\b(at risk|risk|watch|degraded|at minimum|pending|due|delayed|renewal|leak|slow|review|negotiation|ramp-up|in progress|open|major|warning|waiting|owed|hold|holding|on hold|retest|investigating|monitoring|awaiting|lapsing|near|low|high|re-timed|on generators|on ups|backup|card-less|paused|restoring|recovery|manual|workaround|referred|repeat contact|reorder needed|soiling|half load|half output|capacity|escalated|being replaced|maturing|nearly full|documents missing|limit|standby on the way|crew dispatched|vouchers to approve|credit to approve|fix in next release|quality hold|credit hold)\b/i;
const OK = /\b(active|ok|healthy|on track|on time|passed|approved|completed|live|loading|full rate|normal|released|valid|in stock|cleared|in service|running|confirmed|restored|trading|on air|closed|booked|nominated|landed|window set|en route|sailing|airborne|in production|aired|ready|packed|placed|dispatching|out for delivery|available|delivered|checked in|issued|agreed|awarded|in execution|protected|rebooked|done|paid|on site|couriered|refunded|fixed|picking|discharged)\b/i;
const toneOf = (text) => (BAD.test(text) ? "bad" : WARN.test(text) ? "warn" : OK.test(text) ? "ok" : "info");
const dateText = (v) => (/^\d{4}-\d{2}-\d{2}/.test(String(v)) ? new Date(`${String(v).slice(0, 10)}T12:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }) : v);
const label = (key) => key.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/^./, (c) => c.toUpperCase());
// A tab's name inside a sentence: lower case, but an acronym stays one ("ATMs", "OB vans").
const inline = (text) => String(text).split(" ").map((w) => (/[A-Z].*[A-Z]/.test(w) ? w : w.toLowerCase())).join(" ");

/** A record's value as its column says (money, a percentage, a date, a status badge or a priority). */
function Value({ value, format, tone = null }) {
  if (value === null || value === undefined || value === "") return <span className="ed-muted">–</span>;
  if (format === "qar") return <span className="ed-num">{Number(value) >= 1e6 ? qarShort(Number(value)) : `QAR ${num(value)}`}</span>;
  if (format === "int") return <span className="ed-num">{num(value)}</span>;
  if (format === "num1") return <span className="ed-num">{Number(value).toLocaleString("en-US", { maximumFractionDigits: 1 })}</span>;
  if (format === "pct") return <span className="ed-num">{`${(Number(value) * 100).toFixed(0)}%`}</span>;
  if (format === "date") return dateText(value);
  if (format === "badge") return <span className={`aur-badge is-${tone ?? toneOf(String(value))}`}>{value}</span>;
  if (format === "priority") return <span className={`aur-badge ${PRIORITY_TONE[value] ?? "is-muted"}`}>{value}</span>;
  if (typeof value === "string" && /^\d{4}-\d{2}-\d{2}T/.test(value)) return new Date(value).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Asia/Qatar" });
  return typeof value === "number" ? num(value) : value;
}

/**
 * The CRM page of an industry edition built on the edition kit: its records as kept in Dynamics 365 (accounts, the work
 * queue, its assets, inventory, contracts and more) and the industry's acronyms. A record opens with what relates to it.
 */
export default function EditionRecords({ section, onSection }) {
  const [meta, setMeta] = useState(null);
  const [error, setError] = useState(null);
  const [q, setQ] = useState("");
  const [query, setQuery] = useState("");
  const [page, setPage] = useState({ tab: null, data: null });
  const [opened, setOpened] = useState({ tab: null, id: null, detail: null });
  // A related record opened from another tab: opened once its tab is on screen.
  const pending = useRef(null);
  const latest = useRef(0);
  useEffect(() => {
    api.edition().then(setMeta, (e) => setError(e.message));
  }, []);
  const tabs = meta?.tabs ?? [];
  // "atms:ATM-WB-01" opens that record (a site on the Live Operations map); a tab's id alone opens the tab.
  const [sectionTab, sectionId] = String(section ?? "").split(/:(.*)/s);
  const tab = tabs.some((t) => t.id === sectionTab) ? sectionTab : (tabs[0]?.id ?? null);
  // The search waits for a pause in typing.
  useEffect(() => {
    const t = setTimeout(() => setQuery(q.trim()), 250);
    return () => clearTimeout(t);
  }, [q]);
  useEffect(() => {
    if (!tab) return;
    const request = ++latest.current;
    api.editionRecords(tab, query).then(
      (data) => request === latest.current && setPage({ tab, data }),
      (e) => request === latest.current && setError(e.message),
    );
  }, [tab, query]);
  const open = useCallback(async (atTab, id) => {
    setOpened({ tab: atTab, id, detail: null });
    const detail = await api.editionRecord(atTab, id).catch(() => null);
    setOpened((cur) => (cur.tab === atTab && cur.id === id ? { ...cur, detail } : cur));
  }, []);
  useEffect(() => {
    const next = pending.current;
    pending.current = null;
    if (next && next.tab === tab) open(next.tab, next.id);
    else setOpened({ tab: null, id: null, detail: null });
  }, [tab, open]);
  // A record asked for from another page: opened once its tab is on screen, then the address is the tab's alone.
  useEffect(() => {
    if (!sectionId || tab !== sectionTab) return;
    open(sectionTab, sectionId);
    onSection?.(sectionTab);
  }, [sectionTab, sectionId, tab, open, onSection]);
  const rows = page.tab === tab ? page.data?.rows : null;
  const columns = page.tab === tab ? (page.data?.columns ?? []) : [];
  const selected = opened.tab === tab ? opened.id : null;
  const detail = opened.tab === tab ? opened.detail : null;
  const total = useMemo(() => tabs.filter((t) => t.id !== "glossary").reduce((s, t) => s + t.count, 0), [tabs]);
  const current = tabs.find((t) => t.id === tab);

  if (error && !meta) return <div className="aur-empty">The records could not be read: {error}</div>;
  if (!meta) return <div className="aur-empty aur-scan">Reading Dynamics 365…</div>;
  return (
    <div className="aur-page qn-crm ed-crm" data-raw>
      <header className="crm-bar qn-d365-bar">
        <span className="crm-waffle" aria-hidden="true">
          <Grip size={18} />
        </span>
        <img className="qn-d365-logo" src="/ms-icons/d365.svg" alt="" width="24" height="24" />
        <span className="crm-brand">Dynamics 365</span>
        <span className="crm-bar-sep" aria-hidden="true" />
        <span className="crm-bar-app">Customer Service · Field Service · Supply Chain</span>
        <span className="crm-bar-dot" aria-hidden="true">
          ·
        </span>
        <span className="crm-bar-app crm-bar-app-name">{meta.organisation} Operations</span>
        <div className="crm-bar-right">
          <span className="crm-org">
            <Building2 size={14} aria-hidden="true" />
            {meta.name}
            <small>edition</small>
          </span>
          <span className="crm-live is-live" role="status" title="The agents read these records and write every step of their work back">
            <span className="crm-live-dot" aria-hidden="true" />
            Kept by the AI agents
          </span>
        </div>
      </header>
      <header className="aur-hero">
        <div>
          <div className="aur-eyebrow">
            <img src="/ms-icons/d365-customer-service.svg" alt="" width="15" height="15" /> Dynamics 365 · {meta.organisation}
          </div>
          <h1>
            Every record, <span className="aur-gradient-text">on the clock and in stock</span>
          </h1>
          <p>
            {meta.organisation}'s {tabs.filter((t) => t.id !== "glossary" && t.id !== "queue").map((t) => inline(t.label)).join(", ")} and the open work, as the agents read and update them{tabs.some((t) => t.id === "glossary") ? ", with the industry's acronyms" : ""}.
          </p>
          <div className="qn-d365-counts" aria-label="Records">
            <span>
              <b>{num(total)}</b> records
            </span>
            {tabs
              .filter((t) => t.id !== "glossary")
              .slice(0, 5)
              .map((t) => (
                <span key={t.id}>
                  <b>{num(t.count)}</b> {inline(t.label)}
                </span>
              ))}
          </div>
        </div>
      </header>

      <div className="qn-crm-tools">
        <div className="aur-tabs" role="tablist" aria-label="Records">
          {tabs.map((t) => {
            const Icon = t.id === "glossary" ? BookOpen : kitIcon(t.icon);
            return (
              <button key={t.id} type="button" role="tab" aria-selected={tab === t.id} onClick={() => onSection?.(t.id)}>
                <Icon size={14} aria-hidden="true" /> {t.label}
              </button>
            );
          })}
        </div>
        <label className="qn-search">
          <Search size={14} aria-hidden="true" />
          <input type="search" placeholder="Search names, IDs, places, status…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search" />
        </label>
        {current?.entity && (
          <span className="aur-badge qn-brand-badge is-muted" title="The Dynamics 365 table these records live in">
            <img src="/ms-icons/d365.svg" alt="" width="14" height="14" /> {current.entity}
          </span>
        )}
      </div>

      <div className={`qn-crm-body${selected ? "" : " is-full"}`}>
        <section className="aur-card">
          <div className="aur-scroll qn-crm-list">
            {!rows ? (
              <div className="aur-empty aur-scan">Reading Dynamics 365…</div>
            ) : !rows.length ? (
              <div className="aur-empty">Nothing matches.</div>
            ) : (
              <table className="ed-table is-records">
                <thead>
                  <tr>
                    {columns.map(([key, name]) => (
                      <th key={key} scope="col">
                        {name}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.id} className={selected === r.id ? "is-selected" : undefined} onClick={() => open(tab, r.id)} tabIndex={0} onKeyDown={(e) => e.key === "Enter" && open(tab, r.id)} aria-selected={selected === r.id}>
                      {columns.map(([key, , format]) => (
                        <td key={key}>
                          <Value value={r[key]} format={format} tone={format === "badge" ? r._tone : null} />
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </section>
        {selected && (
          <aside className="aur-card qn-drawer ed-drawer" aria-label="Details">
            <div className="qn-d365-record">
              <img src="/ms-icons/d365-customer-service.svg" alt="" width="22" height="22" />
              <span>
                <b>
                  {selected} in Dynamics 365
                </b>
                <small>{detail?.entity ? `Table ${detail.entity} · kept in sync by the agents` : "Kept in sync by the agents"}</small>
              </span>
              <button type="button" className="aur-btn is-ghost" onClick={() => setOpened({ tab: null, id: null, detail: null })} aria-label="Close">
                <X size={14} aria-hidden="true" />
              </button>
            </div>
            <div className="aur-card-body">
              {!detail ? (
                <div className="aur-empty aur-scan">Opening…</div>
              ) : (
                <>
                  <h3 className="ed-drawer-title">{detail.row.name ?? detail.row.title ?? detail.row.term ?? detail.row.id}</h3>
                  <dl className="ed-fields">
                    {Object.entries(detail.row)
                      .filter(([key]) => !key.startsWith("_"))
                      .map(([key, value]) => {
                      const col = detail.columns.find(([k]) => k === key);
                      return (
                        <div key={key}>
                          <dt>{col?.[1] ?? label(key)}</dt>
                          <dd>
                            <Value value={value} format={col?.[2]} tone={col?.[2] === "badge" ? detail.row._tone : null} />
                          </dd>
                        </div>
                      );
                    })}
                  </dl>
                  {detail.related.length > 0 && (
                    <>
                      <h4 className="ed-related-head">Related records</h4>
                      <ul className="ed-related">
                        {detail.related.map((x) => (
                          <li key={`${x.tab}:${x.id}`}>
                            <button
                              type="button"
                              onClick={() => {
                                if (x.tab === tab) return open(x.tab, x.id);
                                pending.current = { tab: x.tab, id: x.id };
                                onSection?.(x.tab);
                              }}
                            >
                              <span className="aur-badge is-muted">{x.label}</span> {x.title} <ExternalLink size={12} aria-hidden="true" />
                            </button>
                          </li>
                        ))}
                      </ul>
                    </>
                  )}
                </>
              )}
            </div>
          </aside>
        )}
      </div>
    </div>
  );
}
