import { useState } from "react";
import { AlarmClock, Banknote, CalendarClock, CheckCheck, CheckCircle2, Construction, FileText, Gavel, Handshake, KeyRound, MessageSquareWarning, Receipt, RefreshCcw, Scale, Send, ShieldAlert, Undo2 } from "lucide-react";
import { api } from "../../api.js";
import { dateTime, dueIn, HBars, num, qar, shortDate } from "./qnbnKit.jsx";

/**
 * QNBN's client service and commercial records, as tabs of the Telecommunications CRM: complaints from the clients'
 * representatives, billing (invoices, receivables and billing disputes), framework agreements, planned works, central
 * office access, service reviews and damage claims. QNBN's clients are organisations: everything here is B2B.
 */
export const SERVICE_TABS = [
  ["complaints", "Complaints", MessageSquareWarning],
  ["billing", "Billing", Receipt],
  ["agreements", "Agreements", FileText],
  ["works", "Planned works", Construction],
  ["access", "Site access", KeyRound],
  ["reviews", "Service reviews", Handshake],
  ["claims", "Damage claims", Scale],
];
export const isServiceTab = (tab) => SERVICE_TABS.some(([id]) => id === tab);
export const SERVICE_FILTER = { complaints: { open: "true" }, billing: { open: "true" }, agreements: { type: "msfa" }, works: { upcoming: "true" }, access: {}, reviews: {}, claims: {} };

const STATUS_TONE = {
  New: "is-warn",
  Acknowledged: "is-info",
  Investigating: "is-info",
  "Awaiting client": "is-muted",
  Resolved: "is-ok",
  Closed: "is-muted",
  Open: "is-info",
  "Part paid": "is-info",
  Paid: "is-ok",
  "Paid late": "is-ok",
  Overdue: "is-bad",
  "Part paid, overdue": "is-bad",
  Disputed: "is-warn",
  Active: "is-ok",
  "Renewal decision due": "is-warn",
  "Renewing (notice date passed)": "is-info",
  "In negotiation": "is-ai",
  Expired: "is-muted",
  Planned: "is-muted",
  Notified: "is-info",
  "In progress": "is-warn",
  Completed: "is-ok",
  Overran: "is-bad",
  Cancelled: "is-muted",
  Requested: "is-warn",
  Approved: "is-ok",
  Rejected: "is-bad",
  "On site": "is-info",
  "No-show": "is-muted",
  Scheduled: "is-info",
  Held: "is-ok",
  Raised: "is-warn",
  "Acknowledged by the contractor": "is-info",
  "Under negotiation": "is-info",
  "Recovered in full": "is-ok",
  Settled: "is-ok",
  "Rejected by the contractor": "is-bad",
  "Referred to legal": "is-ai",
  "Under investigation": "is-info",
  "Joint investigation": "is-info",
  "Escalated to senior management": "is-bad",
  "Referred to the CRA": "is-bad",
};
const SEVERITY_TONE = { Critical: "is-bad", High: "is-warn", Medium: "is-info", Low: "is-muted" };
const Status = ({ s }) => <span className={`aur-badge ${STATUS_TONE[s] ?? "is-muted"}`}>{s}</span>;
const pct1 = (v) => (v === null || v === undefined ? "–" : `${(v * 100).toFixed(0)}%`);

/** The rows of a tab and what its summary strip shows. */
export async function loadService(tab, filter) {
  if (tab === "complaints") {
    const [list, stats] = await Promise.all([api.qnbnComplaints({ ...filter, limit: 200 }), api.qnbnComplaintStats(90)]);
    return { rows: list.items, summary: { list, stats } };
  }
  if (tab === "billing") {
    const [list, billing, disputes] = await Promise.all([api.qnbnInvoices({ ...filter, limit: 200 }), api.qnbnBilling(), api.qnbnDisputes({ open: "true" })]);
    return { rows: list.items, summary: { list, billing, disputes } };
  }
  const fetch = { agreements: () => api.qnbnAgreements(filter), works: () => api.qnbnWorks({ ...filter, limit: 120, days: filter.upcoming ? 0 : 90 }), access: () => api.qnbnAccess({ ...filter, days: 60, limit: 150 }), reviews: () => api.qnbnReviews(filter), claims: () => api.qnbnClaims(filter) }[tab];
  const r = await fetch();
  return { rows: r.items, summary: r };
}
/** One record of a tab (on the Billing tab an ID can be an invoice or a billing dispute). */
export const openService = (tab, id) => ({ complaints: api.qnbnComplaint, billing: String(id).startsWith("BD-") ? api.qnbnDispute : api.qnbnInvoice, agreements: api.qnbnAgreement, works: api.qnbnWork, access: api.qnbnAccessRequest, reviews: api.qnbnReview, claims: api.qnbnClaim })[tab](id);

// ---------- filters ----------
export function ServiceFilters({ tab, filter, setFilter }) {
  const set = (key) => (e) => setFilter((f) => ({ ...f, [key]: e.target.value }));
  if (tab === "complaints")
    return (
      <>
        <select value={filter.open ?? ""} onChange={set("open")} aria-label="Open or all">
          <option value="true">Open</option>
          <option value="">All</option>
        </select>
        <select value={filter.days ?? ""} onChange={set("days")} aria-label="Registered">
          <option value="">Any time</option>
          <option value="7">Last 7 days</option>
          <option value="30">Last 30 days</option>
          <option value="90">Last 90 days</option>
        </select>
        <select value={filter.category ?? ""} onChange={set("category")} aria-label="Category">
          <option value="">Every category</option>
          {Object.entries(CATEGORY).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </select>
      </>
    );
  if (tab === "billing")
    return (
      <select value={filter.status === "overdue" ? "overdue" : filter.open ? "open" : ""} onChange={(e) => setFilter({ open: e.target.value === "open" ? "true" : "", status: e.target.value === "overdue" ? "overdue" : "" })} aria-label="Invoices">
        <option value="open">Unpaid</option>
        <option value="overdue">Overdue</option>
        <option value="">Every invoice</option>
      </select>
    );
  if (tab === "agreements")
    return (
      <select value={filter.type ?? ""} onChange={set("type")} aria-label="Agreements">
        <option value="msfa">Framework agreements</option>
        <option value="sfa">Sub-framework agreements</option>
        <option value="">All</option>
      </select>
    );
  if (tab === "works")
    return (
      <select value={filter.upcoming ?? ""} onChange={set("upcoming")} aria-label="Works">
        <option value="true">Coming up</option>
        <option value="">Last 90 days and coming up</option>
      </select>
    );
  if (tab === "access")
    return (
      <select value={filter.status ?? ""} onChange={set("status")} aria-label="Status">
        <option value="">Every request</option>
        <option value="Requested">Waiting for a decision</option>
        <option value="Approved">Approved</option>
        <option value="Rejected">Rejected</option>
        <option value="Completed">Completed</option>
      </select>
    );
  return null;
}
const CATEGORY = { repair: "Repair time", repeat: "Repeated faults", delivery: "Late delivery", works: "Planned works", credit: "Service credits", billing: "Invoicing", access: "CO access", comms: "Outage updates", account: "Account management", conduct: "Crew conduct" };

// ---------- the summary strip ----------
const Tile = ({ label, value, sub, tone = "" }) => (
  <div className={`qn-svc-tile ${tone}`}>
    <span>{label}</span>
    <b>{value}</b>
    {sub && <small>{sub}</small>}
  </div>
);
export function ServiceSummary({ tab, summary, onOpen }) {
  if (!summary) return null;
  if (tab === "complaints") {
    const { list, stats } = summary;
    return (
      <div className="qn-svc-summary">
        <div className="qn-svc-tiles">
          <Tile label="Registered · last 7 days" value={num(stats.last7Days)} sub={`${num(stats.total)} in 90 days`} />
          <Tile label="Open now" value={num(stats.open)} tone={stats.open ? "is-warn" : ""} />
          <Tile label="Past 10 working days" value={num(list.overdue)} tone={list.overdue ? "is-bad" : ""} />
          <Tile label="Escalated" value={num(list.escalated)} sub={stats.referredByCra ? `${stats.referredByCra} via the CRA (90 days)` : null} tone={list.escalated ? "is-bad" : ""} />
          <Tile label="Acknowledged in 1 working day" value={pct1(stats.ackWithin1WorkingDay)} />
          <Tile label="Resolved in 10 working days" value={pct1(stats.resolvedWithin10WorkingDays)} sub={stats.avgResolveDays ? `${stats.avgResolveDays} days on average` : null} />
          <Tile label="Client satisfaction" value={stats.csat ? `${stats.csat} / 5` : "–"} />
        </div>
        <div className="qn-svc-bars">
          <h3>By category · 90 days</h3>
          <HBars rows={stats.byCategory.slice(0, 6).map((c) => ({ key: c.key, label: CATEGORY[c.key] ?? c.label, value: c.count, display: num(c.count) }))} />
        </div>
      </div>
    );
  }
  if (tab === "billing") {
    const { billing: b, disputes } = summary;
    return (
      <div className="qn-svc-summary">
        <div className="qn-svc-tiles">
          <Tile label="Receivables" value={qar(b.outstandingQar, true)} sub={`DSO ${b.dsoDays ?? "–"} days`} />
          <Tile label="Overdue" value={qar(b.overdueQar, true)} sub={`${num(b.overdueInvoices)} invoices`} tone={b.overdueQar ? "is-bad" : ""} />
          <Tile label={`Last run · ${b.lastRun.period}`} value={qar(b.lastRun.billedQar, true)} sub={`${num(b.lastRun.invoices)} invoices`} />
          <Tile label="Next invoices" value={shortDate(b.nextRun.issueAt)} sub={`cut-off ${shortDate(b.nextRun.cutoffAt)}`} />
          <Tile label="Open billing disputes" value={num(b.disputesOpen)} sub={qar(b.disputedQar, true)} tone={b.disputesOpen ? "is-warn" : ""} />
          <Tile label="Collected · 30 days" value={qar(b.collected30Qar, true)} />
        </div>
        <div className="qn-svc-bars">
          <h3>Receivables by age</h3>
          <HBars rows={Object.entries(b.aging).map(([k, v]) => ({ key: k, label: k === "current" ? "Not yet due" : `${k} days overdue`, value: v, display: qar(v, true), color: k === "current" ? "var(--ok)" : k === "1-30" ? "var(--warn)" : "var(--bad)" }))} />
          {disputes.items.length > 0 && (
            <>
              <h3>Open billing disputes</h3>
              <ul className="qn-list">
                {disputes.items.map((x) => (
                  <li key={x.id} className="qn-click" onClick={() => onOpen(x.id)}>
                    <Status s={x.status} />
                    <span className="qn-clip">
                      <strong>{x.clientName}</strong> · {x.reasonLabel}
                    </span>
                    <span className="aur-mono">{qar(x.amount)}</span>
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
      </div>
    );
  }
  if (tab === "agreements")
    return (
      <div className="qn-svc-summary">
        <div className="qn-svc-tiles">
          <Tile label="Agreements" value={num(summary.total)} />
          {Object.entries(summary.byStatus).map(([k, v]) => (
            <Tile key={k} label={k} value={num(v)} tone={k === "Renewal decision due" ? "is-warn" : ""} />
          ))}
        </div>
        {summary.renewalsDue.length > 0 && (
          <div className="qn-svc-bars">
            <h3>Renewal decisions due (notice a year before expiry)</h3>
            <ul className="qn-list">
              {summary.renewalsDue.map((a) => (
                <li key={a.id} className="qn-click" onClick={() => onOpen(a.id)}>
                  <CalendarClock size={14} aria-hidden="true" />
                  <span className="qn-clip">
                    <strong>{a.client}</strong> · notice by {shortDate(a.noticeByAt)}
                  </span>
                  <span className={a.daysToNotice < 30 ? "qn-late" : "aur-muted"}>{a.daysToNotice} days</span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    );
  const tiles = {
    works: [["Planned works", summary.total], ["Coming up", summary.upcoming], ["Short notice", summary.shortNotice, summary.shortNotice ? "is-warn" : ""]],
    access: [["Requests", summary.total], ["Waiting for a decision", summary.pending, summary.pending ? "is-warn" : ""]],
    reviews: [["Service reviews", summary.total]],
    claims: [["Claims", summary.total], ["Claimed", qar(summary.claimedQar, true)], ["Recovered", qar(summary.recoveredQar, true)], ["Still open", qar(summary.openQar, true), summary.openQar ? "is-warn" : ""]],
  }[tab];
  return (
    <div className="qn-svc-summary">
      <div className="qn-svc-tiles">
        {tiles.map(([label, value, tone]) => (
          <Tile key={label} label={label} value={typeof value === "number" ? num(value) : value} tone={tone} />
        ))}
        {tab !== "claims" &&
          Object.entries(summary.byStatus ?? {}).map(([k, v]) => (
            <Tile key={k} label={k} value={num(v)} />
          ))}
      </div>
    </div>
  );
}

// ---------- lists ----------
export function ServiceList({ tab, rows, selected, onOpen, now }) {
  const row = (id, cells) => (
    <tr key={id} className={selected === id ? "is-selected" : ""} onClick={() => onOpen(id)}>
      {cells}
    </tr>
  );
  const head = (...cols) => (
    <thead>
      <tr>
        {cols.map((c) => (
          <th key={c} className={c.startsWith("#") ? "is-num" : ""}>
            {c.replace(/^#/, "")}
          </th>
        ))}
      </tr>
    </thead>
  );
  if (tab === "complaints")
    return (
      <table className="aur-table">
        {head("Complaint", "Client · subject", "Category", "Opened", "Status", "Resolve by")}
        <tbody>
          {rows.map((c) =>
            row(c.id, [
              <td key="i">
                <span className={`aur-badge ${SEVERITY_TONE[c.severity]}`}>{c.severity}</span> <span className="aur-mono">{c.id}</span>
              </td>,
              <td key="s">
                <strong>{c.clientName}</strong>
                <div className="aur-muted qn-clip">{c.subject}</div>
              </td>,
              <td key="c" className="aur-muted">
                {CATEGORY[c.category] ?? c.categoryLabel}
                <div className="qn-clip">{c.channel}</div>
              </td>,
              <td key="o" className="aur-muted">
                {dateTime(c.openedAt)}
              </td>,
              <td key="t">
                <Status s={c.status} /> {c.escalation > 0 && <span className="aur-badge is-bad" title={c.escalationLabel}>L{c.escalation}</span>}
              </td>,
              <td key="d" className={c.overdue ? "qn-late" : "aur-muted"}>
                {c.open ? dueIn(c.resolveDueAt, now) : `resolved ${shortDate(c.resolvedAt)}`}
              </td>,
            ]),
          )}
        </tbody>
      </table>
    );
  if (tab === "billing")
    return (
      <table className="aur-table">
        {head("Invoice", "Client", "Period", "#Total", "#Balance", "Due", "Status")}
        <tbody>
          {rows.map((i) =>
            row(i.id, [
              <td key="i" className="aur-mono">
                {i.id}
              </td>,
              <td key="c">
                <strong>{i.clientName}</strong>
              </td>,
              <td key="p">{i.period}</td>,
              <td key="t" className="is-num">
                {qar(i.total, true)}
              </td>,
              <td key="b" className="is-num">
                {i.balance > 0.5 ? <span className={i.daysOverdue ? "qn-late" : ""}>{qar(i.balance, true)}</span> : "–"}
              </td>,
              <td key="d" className="aur-muted">
                {shortDate(i.dueAt)}
                {i.daysOverdue ? <div className="qn-late">{i.daysOverdue} days late</div> : null}
              </td>,
              <td key="s">
                <Status s={i.status} />
              </td>,
            ]),
          )}
        </tbody>
      </table>
    );
  if (tab === "agreements")
    return (
      <table className="aur-table">
        {head("Agreement", "Client", "Status", "Term ends", "Notice by", "#Monthly", "#Services")}
        <tbody>
          {rows.map((a) =>
            row(a.id, [
              <td key="i" className="aur-mono">
                {a.id}
              </td>,
              <td key="c">
                <strong>{a.clientName}</strong>
                <div className="aur-muted qn-clip">{a.type === "msfa" ? a.edition : a.title}</div>
              </td>,
              <td key="s">
                <Status s={a.status} />
              </td>,
              <td key="e" className="aur-muted">
                {a.termEndAt ? shortDate(a.termEndAt) : "–"}
              </td>,
              <td key="n" className={a.daysToNotice != null && a.daysToNotice < 60 && a.daysToNotice >= 0 ? "qn-late" : "aur-muted"}>
                {a.noticeByAt ? `${shortDate(a.noticeByAt)}${a.daysToNotice >= 0 ? ` · ${a.daysToNotice} d` : ""}` : "–"}
              </td>,
              <td key="m" className="is-num">
                {qar(a.monthlyValue, true)}
              </td>,
              <td key="v" className="is-num">
                {num(a.services)}
              </td>,
            ]),
          )}
        </tbody>
      </table>
    );
  if (tab === "works")
    return (
      <table className="aur-table">
        {head("Works", "What and where", "Window", "Notice", "#Clients", "Status")}
        <tbody>
          {rows.map((w) =>
            row(w.id, [
              <td key="i" className="aur-mono">
                {w.id}
              </td>,
              <td key="t">
                <strong className="qn-clip">{w.title}</strong>
                <div className="aur-muted">{w.region}</div>
              </td>,
              <td key="w" className="aur-muted">
                {dateTime(w.windowStartAt)}
                {w.upcoming && <div>{dueIn(w.windowStartAt, now)}</div>}
              </td>,
              <td key="n">
                {w.notifiedAt == null ? (
                  <span className="aur-muted">not notified yet</span>
                ) : (
                  <>
                    {w.noticeWorkingDays} working days {w.shortNotice && <span className="aur-badge is-warn">short</span>} {w.emergency && <span className="aur-badge is-bad">emergency</span>}
                  </>
                )}
              </td>,
              <td key="c" className="is-num">
                {num(w.clients?.length ?? 0)}
                <div className="aur-muted">{num(w.servicesAffected)} services</div>
              </td>,
              <td key="s">
                <Status s={w.status} />
              </td>,
            ]),
          )}
        </tbody>
      </table>
    );
  if (tab === "access")
    return (
      <table className="aur-table">
        {head("Request", "Client · central office", "Visit", "Purpose", "Status")}
        <tbody>
          {rows.map((a) =>
            row(a.id, [
              <td key="i" className="aur-mono">
                {a.id}
              </td>,
              <td key="c">
                <strong>{a.clientName}</strong>
                <div className="aur-muted">{a.siteName}</div>
              </td>,
              <td key="v" className="aur-muted">
                {dateTime(a.slotStartAt)}
                {a.emergency && <div className="qn-late">emergency</div>}
              </td>,
              <td key="p" className="aur-muted qn-clip">
                {a.purpose}
              </td>,
              <td key="s">
                <Status s={a.status} />
              </td>,
            ]),
          )}
        </tbody>
      </table>
    );
  if (tab === "reviews")
    return (
      <table className="aur-table">
        {head("Review", "Client", "Period", "Held", "#Breaches", "#Complaints", "#CSAT", "Status")}
        <tbody>
          {rows.map((r) =>
            row(r.id, [
              <td key="i" className="aur-mono">
                {r.id}
              </td>,
              <td key="c">
                <strong>{r.clientName}</strong>
                <div className="aur-muted">{r.cadence}</div>
              </td>,
              <td key="p">{r.period}</td>,
              <td key="h" className="aur-muted">
                {shortDate(r.heldAt)}
              </td>,
              <td key="b" className="is-num">
                {num(r.breaches)}
              </td>,
              <td key="m" className="is-num">
                {num(r.complaints)}
              </td>,
              <td key="s" className="is-num">
                {r.csat ?? "–"}
              </td>,
              <td key="t">
                <Status s={r.status} />
              </td>,
            ]),
          )}
        </tbody>
      </table>
    );
  return (
    <table className="aur-table">
      {head("Claim", "Contractor", "Damage", "#Claimed", "#Recovered", "Status")}
      <tbody>
        {rows.map((c) =>
          row(c.id, [
            <td key="i" className="aur-mono">
              {c.id}
            </td>,
            <td key="c">
              <strong>{c.contractor}</strong>
              <div className="aur-muted qn-clip">{c.permitHolder}</div>
            </td>,
            <td key="d" className="aur-muted">
              {shortDate(c.damageAt)} · <span className="aur-mono">{c.incident ?? c.ticket}</span>
            </td>,
            <td key="q" className="is-num">
              {qar(c.claimQar, true)}
            </td>,
            <td key="r" className="is-num">
              {c.recoveredQar ? qar(c.recoveredQar, true) : "–"}
            </td>,
            <td key="s">
              <Status s={c.status} />
            </td>,
          ]),
        )}
      </tbody>
    </table>
  );
}

// ---------- details ----------
const Head = ({ eyebrow, id, title }) => (
  <div className="qn-drawer-head">
    <span className="aur-eyebrow">{eyebrow}</span>
    <h2 className="aur-mono">{id}</h2>
    {title && <span>{title}</span>}
  </div>
);
const KV = ({ items }) => (
  <dl className="qn-kv">
    {items
      .filter(([, v]) => v !== null && v !== undefined && v !== "" && v !== false)
      .map(([k, v]) => (
        <span key={k} style={{ display: "contents" }}>
          <dt>{k}</dt>
          <dd>{v}</dd>
        </span>
      ))}
  </dl>
);
const Btn = ({ icon: Icon, children, ...props }) => (
  <button type="button" className="aur-btn" {...props}>
    {Icon && <Icon size={15} aria-hidden="true" />} {children}
  </button>
);

export function ServiceDetail({ tab, d, now, busy, can, onAct }) {
  if (tab === "complaints") return <ComplaintDetail d={d} now={now} busy={busy} can={can} onAct={onAct} />;
  if (tab === "billing") return String(d.id).startsWith("BD-") ? <DisputeDetail d={d} busy={busy} can={can} onAct={onAct} /> : <InvoiceDetail d={d} now={now} busy={busy} can={can} onAct={onAct} />;
  if (tab === "agreements")
    return (
      <>
        <Head eyebrow={d.type === "msfa" ? "Master Services Framework Agreement" : "Sub-framework agreement"} id={d.id} title={d.title} />
        <div className="qn-mini-kpis">
          <div>
            <span>Status</span>
            <b className="qn-clip">{d.status}</b>
          </div>
          <div>
            <span>Monthly</span>
            <b>{qar(d.monthlyValue, true)}</b>
          </div>
          <div>
            <span>Services</span>
            <b>{num(d.services)}</b>
          </div>
        </div>
        <KV items={[["Client", d.clientName], ["Commenced", d.commencedAt ? shortDate(d.commencedAt) : d.negotiation ? "in negotiation" : null], ["Current term", d.termStartAt ? `${shortDate(d.termStartAt)} to ${shortDate(d.termEndAt)}` : null], ["Renewals so far", d.renewals != null ? num(d.renewals) : null], ["Non-renewal notice by", d.noticeByAt ? `${shortDate(d.noticeByAt)}${d.daysToNotice >= 0 ? ` (${d.daysToNotice} days)` : " (passed: renews for five years)"}` : null], ["SLA profile", d.slaProfile], ["Fault repair time", d.frtHours ? `${d.frtHours} h` : null], ["Minimum term", d.minTermMonths ? `${d.minTermMonths} months` : null], ["Operations manual", d.operationsManual], ["QNBN representative", d.qnbnRepresentative], ["Client representative", d.clientRepresentative]]} />
        {d.subAgreements?.length > 0 && (
          <>
            <h3>Sub-framework agreements</h3>
            <ul className="qn-list">
              {d.subAgreements.map((x) => (
                <li key={x.id}>
                  <Status s={x.status} />
                  <span className="qn-clip">{x.title}</span>
                  <span className="aur-muted">{qar(x.monthlyValue, true)}</span>
                </li>
              ))}
            </ul>
          </>
        )}
      </>
    );
  if (tab === "works")
    return (
      <>
        <Head eyebrow={`${d.type} · ${d.region ?? ""}`} id={d.id} title={d.title} />
        <div className="qn-mini-kpis">
          <div>
            <span>Notice</span>
            <b className={d.shortNotice ? "qn-late" : ""}>{d.notifiedAt == null ? "not yet" : `${d.noticeWorkingDays} days`}</b>
          </div>
          <div>
            <span>Clients</span>
            <b>{num(d.clients?.length ?? 0)}</b>
          </div>
          <div>
            <span>Services</span>
            <b>{num(d.servicesAffected)}</b>
          </div>
        </div>
        <KV items={[["Status", <Status key="s" s={d.status} />], ["Window", `${dateTime(d.windowStartAt)} to ${dateTime(d.windowEndAt)}`], ["Clients notified", d.notifiedAt ? dateTime(d.notifiedAt) : "not yet"], ["Starts", d.upcoming ? dueIn(d.windowStartAt, now) : null], ["Interruption expected", d.expectedOutageMin ? `${d.expectedOutageMin} min on ${num(d.servicesDown)} services (excused under the SLA)` : "none: services stay on their diverse route"], ["Overran", d.overranMin ? `${d.overranMin} min (ticket ${d.ticket})` : null], ["Crew", d.crew], ["Dig permit", d.permit], ["Approved by", d.approvedBy], ["Rescheduled", d.rescheduledAt ? dateTime(d.rescheduledAt) : null]]} />
        <h3>Clients affected</h3>
        <p className="aur-muted">{(d.clientNames ?? []).join(", ") || "–"}</p>
        {d.upcoming && d.shortNotice && can("missions.manage") && (
          <div className="aur-actions" style={{ marginTop: 14 }}>
            <Btn icon={RefreshCcw} disabled={busy} onClick={() => onAct(() => api.qnbnWorkReschedule(d.id, { reason: "Moved so every client gets the full notice" }), (r) => `${r.id} moved to ${shortDate(r.windowStartAt)}: clients notified again with ${r.noticeWorkingDays} working days' notice`)}>
              Move to give the full notice
            </Btn>
          </div>
        )}
      </>
    );
  if (tab === "access")
    return (
      <>
        <Head eyebrow={`Central office access · ${d.siteName}`} id={d.id} title={`${d.clientName}: ${d.purpose}`} />
        <KV items={[["Status", <Status key="s" s={d.status} />], ["Visit", `${dateTime(d.slotStartAt)} to ${dateTime(d.slotEndAt)}`], ["Visitors", num(d.visitors)], ["Emergency", d.emergency ? "yes: through the duty NOC manager" : null], ["Requested", dateTime(d.requestedAt)], ["Less than 2 working days ahead", d.leadTimeShort ? "yes" : null], ["Decided by", d.decidedBy], ["Reason refused", d.rejectReason], ["On site", d.escort], ["Escort late", d.escortLateMin ? `${d.escortLateMin} min` : null]]} />
        {d.status === "Requested" && can("missions.approve") && (
          <div className="aur-actions" style={{ marginTop: 14 }}>
            <Btn icon={CheckCircle2} disabled={busy} onClick={() => onAct(() => api.qnbnAccessDecide(d.id, { decision: "Approved" }), (r) => `${r.id} approved`)}>
              Approve
            </Btn>
            <Btn icon={ShieldAlert} disabled={busy} onClick={() => onAct(() => api.qnbnAccessDecide(d.id, { decision: "Rejected", reason: "Requested less than 2 working days ahead and not an emergency" }), (r) => `${r.id} rejected`)}>
              Reject
            </Btn>
          </div>
        )}
      </>
    );
  if (tab === "reviews")
    return (
      <>
        <Head eyebrow={`${d.cadence} service review · ${d.period}`} id={d.id} title={d.clientName} />
        <div className="qn-mini-kpis">
          <div>
            <span>Availability</span>
            <b>{d.availability}%</b>
          </div>
          <div>
            <span>R6 in target</span>
            <b>{d.r6WithinTarget}%</b>
          </div>
          <div>
            <span>CSAT</span>
            <b>{d.csat ?? "–"}</b>
          </div>
        </div>
        <KV items={[["Status", <Status key="s" s={d.status} />], ["Held", dateTime(d.heldAt)], ["Attendees", (d.attendees ?? []).join(", ")], ["Trouble tickets", num(d.tickets)], ["Outages", num(d.outages)], ["SLA breaches", num(d.breaches)], ["Orders on time (R5)", d.r5OnTime != null ? `${d.r5OnTime}%` : "no orders delivered"], ["Service credits", qar(d.creditsQar)], ["Complaints", num(d.complaints)], ["NPS", d.nps != null ? d.nps : null], ["Forecast", d.forecast]]} />
        <h3>Actions agreed</h3>
        {(d.actions ?? []).length ? (
          <ul className="qn-list">
            {d.actions.map((a) => (
              <li key={a}>
                <CheckCheck size={14} aria-hidden="true" />
                <span>{a}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="aur-muted">{d.status === "Scheduled" ? "Agreed in the meeting." : "Not recorded yet."}</p>
        )}
      </>
    );
  return (
    <>
      <Head eyebrow={`Third-party damage · permit ${d.permit}`} id={d.id} title={d.contractor} />
      <div className="qn-mini-kpis">
        <div>
          <span>Claimed</span>
          <b>{qar(d.claimQar, true)}</b>
        </div>
        <div>
          <span>Recovered</span>
          <b>{qar(d.recoveredQar, true)}</b>
        </div>
        <div>
          <span>Status</span>
          <b className="qn-clip">{d.status}</b>
        </div>
      </div>
      <KV items={[["Damage", `${dateTime(d.damageAt)} on ${d.segment}`], ["Event", d.incident ?? d.ticket], ["Permit holder", d.permitHolder], ["Raised", dateTime(d.raisedAt)], ["Repair cost", qar(d.repairQar)], ["Service credits paid", qar(d.creditsQar)], ["Investigation", qar(d.investigationQar)], ["Evidence", (d.evidence ?? []).join(", ")], ["Owner", d.ownerName]]} />
    </>
  );
}

const STEPS = [
  ["acknowledge", "Acknowledge", CheckCircle2, (c) => c.status === "New"],
  ["investigate", "Investigating", Gavel, (c) => ["New", "Acknowledged", "Awaiting client"].includes(c.status)],
  ["await", "Waiting for the client", AlarmClock, (c) => ["Acknowledged", "Investigating"].includes(c.status)],
  ["escalate", "Escalate", ShieldAlert, (c) => c.open && c.escalation < 3],
];
function ComplaintDetail({ d, now, busy, can, onAct }) {
  const [resolution, setResolution] = useState("");
  const timeline = [["Registered", d.openedAt], ["Acknowledged", d.acknowledgedAt], ["Investigating", d.investigatingAt], ["Resolved", d.resolvedAt], ["Closed", d.closedAt]];
  return (
    <>
      <Head eyebrow={`${d.categoryLabel} · ${d.channel}`} id={d.id} title={d.subject} />
      <div className="qn-mini-kpis">
        <div>
          <span>Status</span>
          <b>{d.status}</b>
        </div>
        <div>
          <span>Severity</span>
          <b>{d.severity}</b>
        </div>
        <div>
          <span>{d.open ? "Resolve by" : "Resolved"}</span>
          <b className={d.overdue ? "qn-late" : ""}>{d.open ? dueIn(d.resolveDueAt, now) : shortDate(d.resolvedAt)}</b>
        </div>
      </div>
      <ol className="qn-steps">
        {timeline.map(([label, at]) => (
          <li key={label} className={at ? "is-done" : ""}>
            <b>{label}</b>
            <span className="aur-muted">{at ? dateTime(at) : "–"}</span>
          </li>
        ))}
      </ol>
      <KV items={[["Client", d.clientName], ["From", d.contact ? `${d.contact}${d.contactRole ? `, ${d.contactRole}` : ""}` : null], ["Account manager", d.accountManager], ["Acknowledge by", `${dateTime(d.ackDueAt)}${d.ackLate ? " (late)" : ""}`], ["Escalation", d.escalation ? d.escalationLabel : null], ["Related", d.relatedRecord ? `${d.relatedRecord.type} ${d.relatedRecord.id}${d.relatedRecord.status ? ` · ${d.relatedRecord.status}` : ""}` : d.related], ["Owner", d.ownerName]]} />
      <h3>What the client said</h3>
      <p className="aur-muted">{d.description}</p>
      {(d.rootCause || d.resolution) && (
        <>
          <h3>Outcome</h3>
          <KV items={[["Root cause", d.rootCause], ["Resolution", d.resolution], ["Compensation", d.compensation], ["Satisfaction", d.satisfaction ? `${d.satisfaction} / 5` : null]]} />
        </>
      )}
      {d.log?.length > 0 && (
        <>
          <h3>History</h3>
          <ul className="qn-list">
            {d.log.map((l, i) => (
              <li key={i}>
                <span className="aur-muted">{dateTime(l.at)}</span>
                <span className="qn-clip">
                  <strong>{l.action}</strong>
                  {l.by ? ` · ${l.by}` : ""}
                  {l.note ? ` · ${l.note}` : ""}
                </span>
              </li>
            ))}
          </ul>
        </>
      )}
      {can("missions.manage") && (
        <div className="aur-actions qn-svc-actions" style={{ marginTop: 14 }}>
          {STEPS.filter(([, , , when]) => when(d)).map(([step, label, Icon]) => (
            <Btn key={step} icon={Icon} disabled={busy} onClick={() => onAct(() => api.qnbnComplaintStep(d.id, step), (r) => `${r.id} is now ${r.status}${r.escalation ? ` · ${r.escalationLabel}` : ""}`)}>
              {label}
            </Btn>
          ))}
          {d.open && (
            <span className="qn-svc-form">
              <input type="text" placeholder="Resolution agreed with the client" value={resolution} onChange={(e) => setResolution(e.target.value)} aria-label="Resolution" />
              <Btn icon={CheckCheck} disabled={busy || resolution.trim().length < 5} onClick={() => onAct(() => api.qnbnComplaintStep(d.id, "resolve", { resolution }), (r) => `${r.id} resolved`)}>
                Resolve
              </Btn>
            </span>
          )}
          {d.status === "Resolved" && (
            <Btn icon={Send} disabled={busy} onClick={() => onAct(() => api.qnbnComplaintStep(d.id, "close"), (r) => `${r.id} closed`)}>
              Close (client confirmed)
            </Btn>
          )}
          {!d.open && (
            <Btn icon={Undo2} disabled={busy} onClick={() => onAct(() => api.qnbnComplaintStep(d.id, "reopen"), (r) => `${r.id} reopened`)}>
              Reopen
            </Btn>
          )}
        </div>
      )}
    </>
  );
}

const REASONS = { ceased: "Ceased service still billed", rate: "Charge differs from the tariff or our records", discount: "Discount not applied", acceptance: "Charged before acceptance", duplicate: "Duplicate set-up or patching charge", prorata: "First or last month not pro-rated", breakfee: "Break fee contested" };
function InvoiceDetail({ d, now, busy, can, onAct }) {
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState("rate");
  const window = Date.parse(d.issuedAt) + 30 * 86_400_000;
  const canDispute = !d.dispute && now <= window && d.balance > 0.5 && can("missions.start");
  return (
    <>
      <Head eyebrow={`${d.period} · ${d.addressedTo}`} id={d.id} title={d.clientName} />
      <div className="qn-mini-kpis">
        <div>
          <span>Total</span>
          <b>{qar(d.total, true)}</b>
        </div>
        <div>
          <span>Paid</span>
          <b>{qar(d.paid, true)}</b>
        </div>
        <div>
          <span>Balance</span>
          <b className={d.daysOverdue ? "qn-late" : ""}>{qar(d.balance, true)}</b>
        </div>
      </div>
      <KV items={[["Status", <Status key="s" s={d.status} />], ["Billing period", `${shortDate(d.periodStartAt)} to ${shortDate(d.periodEndAt)}`], ["Issued", shortDate(d.issuedAt)], ["Due", `${shortDate(d.dueAt)}${d.daysOverdue ? ` · ${d.daysOverdue} days overdue` : ""}`], ["Billing dispute", d.dispute ? `${d.dispute} · ${qar(d.disputeAmount)}` : null], ["Credit note", d.creditNote ? `${d.creditNote} · ${qar(d.credited)}` : null], ["Late-payment charge", d.latePaymentCharge ? `${qar(d.latePaymentCharge)} (on the next invoice)` : null]]} />
      <h3>Lines</h3>
      <ul className="qn-list">
        {(d.lines ?? []).map((l) => (
          <li key={l.label}>
            <Banknote size={14} aria-hidden="true" />
            <span className="qn-clip">{l.label}</span>
            <span className={l.amount < 0 ? "qn-good" : "aur-mono"}>{qar(l.amount)}</span>
          </li>
        ))}
      </ul>
      <h3>Payments</h3>
      {(d.payments ?? []).length ? (
        <ul className="qn-list">
          {d.payments.map((p) => (
            <li key={p.id}>
              <span className="aur-muted">{shortDate(p.at)}</span>
              <span className="qn-clip">
                {qar(p.amount)} {p.remittance ? "" : "· no remittance advice"}
              </span>
              <span className="aur-mono aur-muted">{p.id}</span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="aur-muted">None yet.</p>
      )}
      {canDispute && (
        <div className="aur-actions qn-svc-actions" style={{ marginTop: 14 }}>
          <span className="qn-svc-form">
            <select value={reason} onChange={(e) => setReason(e.target.value)} aria-label="Reason">
              {Object.entries(REASONS).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
            <input type="number" min="1" placeholder="QAR disputed" value={amount} onChange={(e) => setAmount(e.target.value)} aria-label="Amount disputed" />
            <Btn icon={Gavel} disabled={busy || !(Number(amount) > 0)} onClick={() => onAct(() => api.qnbnInvoiceDispute(d.id, { reason, amount: Number(amount) }), (r) => `${r.id} notified: ${qar(r.amount)} of ${r.invoice} in dispute`)}>
              Notify a billing dispute
            </Btn>
          </span>
          <small className="aur-muted">Within 30 days of the invoice (framework agreement clause 7.1): until {shortDate(new Date(window).toISOString())}.</small>
        </div>
      )}
    </>
  );
}

function DisputeDetail({ d, busy, can, onAct }) {
  return (
    <>
      <Head eyebrow={`Billing dispute · ${d.invoice}`} id={d.id} title={`${d.clientName}: ${d.reasonLabel}`} />
      <div className="qn-mini-kpis">
        <div>
          <span>Disputed</span>
          <b>{qar(d.amount, true)}</b>
        </div>
        <div>
          <span>Invoice</span>
          <b>{qar(d.invoiceTotal, true)}</b>
        </div>
        <div>
          <span>Status</span>
          <b className="qn-clip">{d.status}</b>
        </div>
      </div>
      <KV items={[["Notified", dateTime(d.noticeAt)], ["By", d.contact], ["Channel", d.channel], ["30 days to settle", `until ${shortDate(d.negotiationDueAt)}${d.negotiationOverdue ? " (passed)" : ""}`], ["Joint investigation", d.jointAt ? dateTime(d.jointAt) : null], ["Escalated", d.escalatedAt ? dateTime(d.escalatedAt) : null], ["Referred to the CRA", d.craAt ? dateTime(d.craAt) : null], ["Outcome", d.outcome], ["Credit note", d.creditNote ? `${d.creditNote} · ${qar(d.creditAmount)}` : null], ["Owner", d.ownerName]]} />
      {d.open && (
        <div className="aur-actions qn-svc-actions" style={{ marginTop: 14 }}>
          {can("missions.manage") && !d.jointAt && (
            <Btn icon={Gavel} disabled={busy} onClick={() => onAct(() => api.qnbnDisputeStep(d.id, "joint"), (r) => `${r.id}: ${r.status}`)}>
              Joint investigation
            </Btn>
          )}
          {can("missions.manage") && !d.escalatedAt && (
            <Btn icon={ShieldAlert} disabled={busy} onClick={() => onAct(() => api.qnbnDisputeStep(d.id, "escalate"), (r) => `${r.id}: ${r.status}`)}>
              Escalate to senior management
            </Btn>
          )}
          {can("missions.approve") && (
            <>
              <Btn icon={CheckCheck} disabled={busy} onClick={() => onAct(() => api.qnbnDisputeStep(d.id, "resolve", { outcome: "Credit note issued", creditAmount: d.amount }), (r) => `${r.id} settled: credit note ${r.creditNote} for ${qar(r.creditAmount)}`)}>
                Uphold: credit note
              </Btn>
              <Btn icon={Receipt} disabled={busy} onClick={() => onAct(() => api.qnbnDisputeStep(d.id, "resolve", { outcome: "Charges confirmed" }), (r) => `${r.id} settled: charges confirmed`)}>
                Confirm the charges
              </Btn>
            </>
          )}
        </div>
      )}
    </>
  );
}
