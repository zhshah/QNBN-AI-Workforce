// Designer → Vendors & partners: the outside companies the agents dispatch and buy from, managed in Dynamics 365 (accounts
// with their category, status, agreement, rates, compliance dates and people; their work orders). The same records a
// "Choose a vendor" step ranks, so what is shown here is what the agents will choose from.
import { useEffect, useMemo, useState } from "react";
import { BadgeCheck, Building2, CircleCheck, ExternalLink, FileWarning, LoaderCircle, Radar, RefreshCw, Search, ShieldCheck, Star, Timer, TriangleAlert, UserRound, Waypoints, X } from "lucide-react";
import { api } from "../../api.js";
import { D365Mark } from "../activity/CrmOps.jsx";
import { fmtValue, RankingCards, SystemBadge } from "./DataSteps.jsx";
import { Seg, Select } from "./fields.jsx";
import "./designerPro.css";

const qar = (n) => {
  const v = Number(n) || 0;
  return v >= 1_000_000 ? `QAR ${(v / 1_000_000).toFixed(2)}M` : v >= 10_000 ? `QAR ${Math.round(v / 1000)}k` : `QAR ${Math.round(v).toLocaleString("en-US")}`;
};
const initials = (name) =>
  String(name)
    .replace(/[^A-Za-z& ]/g, " ")
    .split(/\s+/)
    .filter((w) => w && !["&", "and", "of", "the"].includes(w.toLowerCase()))
    .slice(0, 2)
    .map((w) => w[0].toUpperCase())
    .join("");
const COMPLIANCE = { ok: ["Compliant", "ok"], due: ["Renewal due", "warn"], lapsed: ["Lapsed or missing", "bad"] };
const daysText = (days) => (days == null ? "" : days < 0 ? `${-days} days ago` : days === 0 ? "today" : `in ${days} days`);

function complianceLine(c) {
  if (!c) return "";
  if (c.missing?.length) return `No ${c.missing.join(" or ").toLowerCase()} on file`;
  if (c.soonest) return `${c.soonest.what} ${c.soonest.days < 0 ? "expired" : "renews"} ${daysText(c.soonest.days)}`;
  return "All certificates valid";
}

function VendorCard({ v, onOpen, selected }) {
  const p = v.performance ?? {};
  const [cLabel, cTone] = COMPLIANCE[v.compliance?.state] ?? COMPLIANCE.ok;
  const cap = v.contract?.cap ?? 0;
  const used = cap ? Math.min(100, Math.round(((p.spendYtd ?? 0) / cap) * 100)) : 0;
  return (
    <button type="button" className={`dp-vcard${selected ? " is-selected" : ""}`} onClick={() => onOpen(v.id)}>
      <span className="dp-vcard-head">
        <span className="dp-mono" aria-hidden="true">
          {initials(v.name)}
        </span>
        <span className="dp-vcard-name">
          <strong>{v.name}</strong>
          <small>{v.category}</small>
        </span>
        <span className={`dp-status is-${String(v.status).toLowerCase().replace(/\s+/g, "-")}`}>{v.status}</span>
      </span>
      <span className="dp-vcard-tags">
        <span className="dp-tag">{v.relationship}</span>
        {v.a2a && (
          <span className="dp-tag is-a2a">
            <Waypoints size={11} aria-hidden="true" /> A2A agent
          </span>
        )}
        {v.security && (
          <span className="dp-tag">
            <ShieldCheck size={11} aria-hidden="true" /> Cleared
          </span>
        )}
        {/24/.test(v.hours ?? "") && <span className="dp-tag">24×7</span>}
      </span>
      <span className="dp-vcard-metrics">
        <span>
          <Star size={12} aria-hidden="true" /> <b>{p.rating ?? "—"}</b>
          <small>rating</small>
        </span>
        <span>
          <CircleCheck size={12} aria-hidden="true" /> <b>{p.onTimePct != null ? `${p.onTimePct}%` : "—"}</b>
          <small>on time</small>
        </span>
        <span>
          <Timer size={12} aria-hidden="true" /> <b>{p.avgResponseMin ?? v.responseMin ?? "—"} min</b>
          <small>response</small>
        </span>
        <span>
          <b>{v.openWorkOrders ?? 0}</b>
          <small>open orders</small>
        </span>
      </span>
      {cap > 0 && (
        <span className="dp-vcard-spend">
          <span className="dp-score-bar">
            <i className={used >= 90 ? "is-bad" : used >= 75 ? "is-warn" : "is-accent"} style={{ width: `${used}%` }} />
          </span>
          <small>
            {qar(p.spendYtd)} of {qar(cap)} this year
          </small>
        </span>
      )}
      <span className={`dp-vcard-compliance is-${cTone}`}>
        {cTone === "ok" ? <BadgeCheck size={13} aria-hidden="true" /> : <FileWarning size={13} aria-hidden="true" />} {cLabel} · {complianceLine(v.compliance)}
      </span>
    </button>
  );
}

function VendorDrawer({ v, onClose }) {
  const [orders, setOrders] = useState(null);
  useEffect(() => {
    setOrders(null);
    api.vendorWorkOrders(v.id).then(setOrders, () => setOrders([]));
  }, [v.id]);
  const p = v.performance ?? {};
  const items = v.compliance?.items ?? [];
  return (
    <aside className="dp-vdrawer" aria-label={v.name}>
      <header className="dp-vdrawer-head">
        <span className="dp-mono is-lg" aria-hidden="true">
          {initials(v.name)}
        </span>
        <div>
          <h3>{v.name}</h3>
          <small>
            {v.legalName && v.legalName !== v.name ? `${v.legalName} · ` : ""}
            {v.accountNumber ?? v.id} · {v.relationship} since {v.since ?? "—"}
          </small>
        </div>
        <button type="button" className="icon-link" title="Close" onClick={onClose}>
          <X size={16} aria-hidden="true" />
        </button>
      </header>
      <div className="dp-vdrawer-actions">
        <span className={`dp-status is-${String(v.status).toLowerCase().replace(/\s+/g, "-")}`}>{v.status}</span>
        {v.statusReason && <small>{v.statusReason}</small>}
        {v.d365?.url && (
          <a className="crmo-open" href={v.d365.url} target="_blank" rel="noreferrer">
            <D365Mark size={12} /> Open Vendor 360 in Dynamics 365 <ExternalLink size={11} aria-hidden="true" />
          </a>
        )}
      </div>
      {v.about && <p className="dp-vdrawer-about">{v.about}</p>}
      <dl className="dp-facts">
        <div>
          <dt>Rating</dt>
          <dd>{p.rating ?? "—"} / 5</dd>
        </div>
        <div>
          <dt>On time</dt>
          <dd>{p.onTimePct != null ? `${p.onTimePct}%` : "—"}</dd>
        </div>
        <div>
          <dt>Response</dt>
          <dd>
            {p.avgResponseMin ?? "—"} min <small>(contract {v.responseMin ?? "—"})</small>
          </dd>
        </div>
        <div>
          <dt>Jobs, 90 days</dt>
          <dd>{p.jobs ?? 0}</dd>
        </div>
        <div>
          <dt>Call-out · hourly</dt>
          <dd>
            {qar(v.callOut)} · {qar(v.hourly)}
          </dd>
        </div>
        <div>
          <dt>Agreement</dt>
          <dd>{v.contract ? `${v.contract.id} · to ${fmtValue("date", v.contract.end)}` : "None"}</dd>
        </div>
        <div>
          <dt>Spend this year</dt>
          <dd>
            {qar(p.spendYtd)}
            {v.contract?.cap ? ` of ${qar(v.contract.cap)}` : ""}
          </dd>
        </div>
        <div>
          <dt>Coverage</dt>
          <dd>{v.hours || "—"}</dd>
        </div>
      </dl>
      <h4>Compliance</h4>
      <ul className="dp-comp-list">
        {items.map((it) => (
          <li key={it.what} className={it.date == null ? (it.what === "Contract" ? "" : "is-bad") : it.days < 0 ? "is-bad" : it.days <= 45 ? "is-warn" : "is-ok"}>
            <span>{it.what}</span>
            <span>{it.date ? `${fmtValue("date", it.date)} · ${daysText(it.days)}` : "not on file"}</span>
          </li>
        ))}
        <li className={v.hse ? "is-ok" : ""}>
          <span>HSE certified</span>
          <span>{v.hse ? "Yes" : "No"}</span>
        </li>
        <li className={v.security ? "is-ok" : ""}>
          <span>Security clearance</span>
          <span>{v.security ? "Government sites" : "No"}</span>
        </li>
      </ul>
      {(v.services ?? []).length > 0 && (
        <>
          <h4>Services</h4>
          <div className="dp-template-tags">
            {v.services.map((s) => (
              <span key={s} className="dp-tag">
                {s}
              </span>
            ))}
          </div>
        </>
      )}
      {(v.regions ?? []).length > 0 && <p className="dz-muted">Covers {v.regions.join(", ")}</p>}
      <h4>People</h4>
      <ul className="dp-people">
        {(v.contacts ?? []).map((c) => (
          <li key={c.id}>
            <UserRound size={14} aria-hidden="true" />
            <span>
              <strong>{c.name}</strong>
              <small>
                {c.title}
                {c.department ? ` · ${c.department}` : ""}
                {c.level ? ` · escalation level ${c.level}` : ""}
              </small>
            </span>
            {c.primary && <span className="dp-tag is-first">Primary</span>}
          </li>
        ))}
      </ul>
      <h4>Recent work orders</h4>
      {!orders ? (
        <p className="dz-muted">
          <LoaderCircle size={13} className="spin" aria-hidden="true" /> Reading Dynamics 365…
        </p>
      ) : orders.length ? (
        <table className="dp-orders">
          <thead>
            <tr>
              <th>Work order</th>
              <th>Status</th>
              <th>Requested</th>
              <th className="is-num">Response</th>
              <th className="is-num">Cost</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {orders.map((o) => (
              <tr key={o.id}>
                <td>
                  <strong>{o.id}</strong>
                  <small>{o.title}</small>
                </td>
                <td>
                  <span className={`dp-wo is-${String(o.status).toLowerCase().replace(/\s+/g, "-")}`}>{o.status}</span>
                  {o.onTime === false && <small className="is-bad">late</small>}
                </td>
                <td>{fmtValue("date", o.requestedAt)}</td>
                <td className="is-num">{o.responseMin != null ? `${o.responseMin} min` : "—"}</td>
                <td className="is-num">{o.cost != null ? qar(o.cost) : "—"}</td>
                <td>
                  {o.url && (
                    <a href={o.url} target="_blank" rel="noreferrer" title="Open in Dynamics 365">
                      <ExternalLink size={12} aria-hidden="true" />
                    </a>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <p className="dz-muted">No work orders yet.</p>
      )}
    </aside>
  );
}

/** How a "Choose a vendor" step would rank them for a job, right now. */
function RankTool({ categories, strategies }) {
  const [category, setCategory] = useState(categories[0] ?? "");
  const [strategy, setStrategy] = useState("best");
  const [allDay, setAllDay] = useState(false);
  const [result, setResult] = useState(null);
  useEffect(() => {
    let alive = true;
    if (!category) return undefined;
    api.rankVendors({ category, strategy, allDay }).then((r) => alive && setResult(r), () => alive && setResult({ ranked: [] }));
    return () => {
      alive = false;
    };
  }, [category, strategy, allDay]);
  return (
    <section className="aur-card dp-ranktool">
      <header className="aur-card-head">
        <div>
          <h2>
            <Radar size={16} aria-hidden="true" /> Who the agents would choose
          </h2>
          <div className="aur-card-sub">The ranking a “Choose a vendor” step uses: rating, punctuality, response and cost, after what stops a vendor being dispatched today.</div>
        </div>
      </header>
      <div className="aur-card-body">
        <div className="dp-actions">
          <Select value={category} onChange={setCategory} options={categories.map((c) => ({ value: c, label: c }))} aria-label="Kind of vendor" />
          <Seg value={strategy} onChange={setStrategy} label="Strategy" options={strategies.map((s) => ({ value: s.key, label: s.label }))} />
          <label className="dp-check-one">
            <input type="checkbox" checked={allDay} onChange={(e) => setAllDay(e.target.checked)} /> 24×7 only
          </label>
        </div>
        {result ? <RankingCards ranked={result.ranked} strategyLabel={strategies.find((s) => s.key === strategy)?.label} /> : <p className="dz-muted">Ranking…</p>}
      </div>
    </section>
  );
}

export default function VendorsPanel() {
  const [page, setPage] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [q, setQ] = useState("");
  const [category, setCategory] = useState("");
  const [show, setShow] = useState("all");
  const [selected, setSelected] = useState(null);
  const load = (force = false) => {
    setBusy(true);
    api
      .designerVendors(force)
      .then(setPage, (e) => setError(e.message))
      .finally(() => setBusy(false));
  };
  useEffect(() => load(), []);
  const vendors = useMemo(() => {
    if (!page) return [];
    const words = q.trim().toLowerCase();
    return page.vendors.filter((v) => (!category || v.category === category) && (!words || `${v.name} ${v.category} ${(v.services ?? []).join(" ")} ${(v.regions ?? []).join(" ")}`.toLowerCase().includes(words)) && (show === "all" || (show === "ready" ? ["Preferred", "Approved"].includes(v.status) && v.compliance?.state !== "lapsed" : !["Preferred", "Approved"].includes(v.status) || v.compliance?.state !== "ok")));
  }, [page, q, category, show]);
  if (!page) return <section className="aur-card aur-empty">{error ? `Could not read the vendors: ${error}` : "Reading the vendors and partners from Dynamics 365…"}</section>;
  const s = page.summary;
  const counts = page.vendors.reduce((m, v) => ((m[v.category] = (m[v.category] ?? 0) + 1), m), {});
  const open = selected ? page.vendors.find((v) => v.id === selected) : null;
  const capUsed = s.cap ? Math.round((s.spendYtd / s.cap) * 100) : 0;
  return (
    <div className="dp-vendors">
      <section className="aur-card">
        <header className="aur-card-head">
          <div>
            <h2>
              <Building2 size={16} aria-hidden="true" /> Vendors & partners
            </h2>
            <div className="aur-card-sub">Managed in Dynamics 365. The agents choose from them, raise their work orders and reach their people.</div>
          </div>
          <div className="dp-head-actions">
            <SystemBadge system={page.source === "dynamics" ? "Dynamics 365" : "Vendor registry"} live={page.source === "dynamics"} />
            {page.links?.list && (
              <a className="crmo-open" href={page.links.list} target="_blank" rel="noreferrer">
                <D365Mark size={12} /> Vendors in Dynamics 365 <ExternalLink size={11} aria-hidden="true" />
              </a>
            )}
            {page.links?.workOrders && (
              <a className="crmo-open" href={page.links.workOrders} target="_blank" rel="noreferrer">
                <D365Mark size={12} /> Work orders <ExternalLink size={11} aria-hidden="true" />
              </a>
            )}
            <button type="button" className="icon-link" title="Read again from Dynamics 365" onClick={() => load(true)} disabled={busy}>
              {busy ? <LoaderCircle size={15} className="spin" aria-hidden="true" /> : <RefreshCw size={15} aria-hidden="true" />}
            </button>
          </div>
        </header>
        <div className="aur-card-body">
          {page.error && (
            <p className={`dz-problem ${page.reconnecting ? "is-calm" : "is-warning"}`}>
              {page.reconnecting && <RefreshCw size={13} aria-hidden="true" />}
              {page.error}
              {page.reconnecting && page.waiting ? ` · ${page.waiting} change${page.waiting === 1 ? "" : "s"} waiting to sync` : ""}
            </p>
          )}
          <div className="dp-kpis">
            <div className="dp-kpi">
              <span>Vendors & partners</span>
              <b>{s.vendors}</b>
              <small>
                {s.byRelationship.Partner} partners · {s.byRelationship.Vendor} vendors · {s.byRelationship.Supplier} suppliers
              </small>
            </div>
            <div className="dp-kpi is-good">
              <span>Ready to dispatch</span>
              <b>{s.byStatus.Preferred + s.byStatus.Approved}</b>
              <small>
                {s.byStatus.Preferred} preferred · {s.byStatus.Onboarding} onboarding · {s.byStatus["On hold"]} on hold
              </small>
            </div>
            <div className={`dp-kpi${s.complianceDue ? " is-warn" : ""}`}>
              <span>Compliance to act on</span>
              <b>{s.complianceDue}</b>
              <small>insurance, licence or agreement</small>
            </div>
            <div className="dp-kpi">
              <span>Open work orders</span>
              <b>{s.openWorkOrders}</b>
              <small>{s.jobs90.toLocaleString("en-US")} jobs in 90 days</small>
            </div>
            <div className="dp-kpi">
              <span>Spend this year</span>
              <b>{qar(s.spendYtd)}</b>
              <span className="dp-score-bar">
                <i className={capUsed >= 85 ? "is-warn" : "is-accent"} style={{ width: `${Math.min(100, capUsed)}%` }} />
              </span>
              <small>
                {capUsed}% of {qar(s.cap)} in caps
              </small>
            </div>
            <div className="dp-kpi">
              <span>Average rating</span>
              <b>{s.avgRating}</b>
              <small>out of 5, from the work orders</small>
            </div>
          </div>
          <div className="dp-vtoolbar">
            <label className="dp-search">
              <Search size={14} aria-hidden="true" />
              <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search a vendor, service or area" aria-label="Search vendors" />
            </label>
            <Seg
              value={show}
              onChange={setShow}
              label="Show"
              options={[
                { value: "all", label: "All" },
                { value: "ready", label: "Ready to dispatch" },
                { value: "attention", label: "Needs attention", icon: TriangleAlert },
              ]}
            />
          </div>
          <div className="dp-cats" role="group" aria-label="Category">
            <button type="button" aria-pressed={!category} onClick={() => setCategory("")}>
              All <b>{page.vendors.length}</b>
            </button>
            {page.categories
              .filter((c) => counts[c])
              .map((c) => (
                <button key={c} type="button" aria-pressed={category === c} onClick={() => setCategory(category === c ? "" : c)}>
                  {c} <b>{counts[c]}</b>
                </button>
              ))}
          </div>
          <div className={`dp-vgrid-wrap${open ? " has-drawer" : ""}`}>
            <div className="dp-vgrid">
              {vendors.map((v) => (
                <VendorCard key={v.id} v={v} selected={v.id === selected} onOpen={(id) => setSelected(id === selected ? null : id)} />
              ))}
              {!vendors.length && <p className="dz-muted">No vendor matches.</p>}
            </div>
            {open && <VendorDrawer v={open} onClose={() => setSelected(null)} />}
          </div>
        </div>
      </section>
      <RankTool categories={page.categories.filter((c) => counts[c])} strategies={page.strategies} />
    </div>
  );
}
