import { useCallback, useEffect, useMemo, useState } from "react";
import { Activity, AlertTriangle, ArrowRight, Building2, Cable, ClipboardList, Construction, Gauge, Handshake, Radar, RefreshCw, Sparkles, TrendingUp, Zap } from "lucide-react";
import { api, useLive } from "../../api.js";
import { ago, Bars, dateTime, Donut, dueIn, HBars, num, pct, PRIORITY_TONE, PRODUCT_COLOR, PRODUCT_LABEL, qar, shortDate, SlaMeter, STAGE_ORDER, TargetGauge, useNow } from "./qnbnKit.jsx";
import "./qnbn.css";

const CAUSE_COLOR = { excavation: "#fb7185", civil: "#f97316", splice: "#a78bfa", water: "#22d3ee", rodent: "#fbbf24", power: "#f472b6", odf: "#5b8cff", customer: "#94a3b8", planned: "#2ee6c5" };

/** The Telecommunications edition's home page: QNBN's network and business today, from the records the agents keep. */
export default function NetworkToday({ team = { agents: [] }, onNavigate }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const now = useNow(20_000);
  const agentName = useCallback((key) => (team?.agents ?? []).find((a) => a.key === key)?.name ?? key, [team]);

  const load = useCallback(async () => {
    try {
      const [overview, tickets, orders, revenue, incidents, permits] = await Promise.all([api.qnbnOverview(), api.qnbnTickets({ status: "open" }), api.qnbnOrders({ status: "open" }), api.qnbnRevenue({ months: 12 }), api.qnbnIncidents(), api.qnbnPermits("active")]);
      setData({ overview, tickets: tickets.items, orders: orders.items, revenue, incidents, permits });
      setError(null);
    } catch (e) {
      setError(e.message);
    }
  }, []);
  useEffect(() => {
    load();
    const t = setInterval(load, 60_000);
    return () => clearInterval(t);
  }, [load]);
  useLive("qnbn.updated", load);

  const stages = useMemo(() => {
    const counts = Object.fromEntries(STAGE_ORDER.map((s) => [s, 0]));
    for (const o of data?.orders ?? []) counts[o.stage] = (counts[o.stage] ?? 0) + 1;
    return counts;
  }, [data]);

  if (error && !data) return <div className="aur-empty">The network's records could not be read: {error}</div>;
  if (!data) return <div className="aur-empty aur-scan">Reading the network's records…</div>;
  const o = data.overview;
  const tickets = data.tickets.slice().sort((a, b) => (PRIORITY_TONE[a.priority] === PRIORITY_TONE[b.priority] ? Date.parse(a.frtDueAt ?? 0) - Date.parse(b.frtDueAt ?? 0) : a.priority.localeCompare(b.priority)));
  const atRisk = data.orders.filter((x) => x.atRisk || Date.parse(x.committedAt) < now).slice(0, 6);
  const liveIncidents = data.incidents.filter((i) => i.status === "open");
  const maxStage = Math.max(1, ...Object.values(stages));

  return (
    <div className="aur-page qn-today">
      <header className="aur-hero qn-hero">
        <div>
          <div className="aur-eyebrow">
            <span className="aur-pulse" style={{ "--pulse": liveIncidents.length ? "var(--bad)" : "var(--ok)" }} /> Network today · live
          </div>
          <h1>
            Qatar's fibre backbone, <span className="aur-gradient-text">run with an AI workforce</span>
          </h1>
          <p>
            {num(o.services.active)} fibre services for {o.clients} clients · {pct(o.availability30 / 100, 3)} available over 30 days · {num(o.tickets.open)} faults being fixed · {num(o.orders.open)} orders in flight
          </p>
        </div>
        <div className="aur-actions">
          <button type="button" className="aur-btn" onClick={() => onNavigate?.("network")}>
            <Radar size={15} aria-hidden="true" /> Live Operations
          </button>
          <button type="button" className="aur-btn is-ghost" onClick={() => onNavigate?.("orchestrator")}>
            <Sparkles size={15} aria-hidden="true" /> Ask the AI Orchestrator
          </button>
        </div>
      </header>

      {liveIncidents.map((i) => (
        <div key={i.id} className="qn-incident-banner aur-glow-border" role="alert">
          <AlertTriangle size={18} aria-hidden="true" />
          <div>
            <strong>
              {i.id} · {i.title}
            </strong>
            <span>
              {num(i.servicesDown)} services down, {num(i.servicesRerouted)} on their diverse route · {i.clients} clients · {num(i.cellsAffected)} 5G sites · {num(i.homesAffected)} homes · opened {dateTime(i.openedAt)}
            </span>
          </div>
          <button type="button" className="aur-btn is-small is-danger" onClick={() => onNavigate?.("network")}>
            Follow it live <ArrowRight size={14} aria-hidden="true" />
          </button>
        </div>
      ))}

      <section className="aur-kpis" aria-label="Key figures">
        <Kpi label="Services in service" value={num(o.services.active)} note={`${num(o.services.critical)} critical · ${num(o.services.protected)} with a diverse route`} />
        <Kpi label="Availability · 30 days" value={`${o.availability30.toFixed(3)}%`} note="outage minutes over service minutes" tone={o.availability30 >= 99.9 ? "is-ok" : "is-warn"} />
        <Kpi label="Faults being fixed" value={num(o.tickets.open)} note={`P1 ${o.tickets.byPriority.P1} · P2 ${o.tickets.byPriority.P2} · P3 ${o.tickets.byPriority.P3} · P4 ${o.tickets.byPriority.P4}`} tone={o.tickets.overdue ? "is-bad" : o.tickets.byPriority.P1 ? "is-warn" : ""} />
        <Kpi label="Repair time (R6) · 90 days" value={pct(o.qos.r6.value)} note={`target ${pct(o.qos.r6.target, 0)} within 24 working hours`} tone={o.qos.r6.value >= o.qos.r6.target ? "is-ok" : "is-bad"} />
        <Kpi label="Supply time (R5) · 90 days" value={pct(o.qos.r5.value)} note={`target ${pct(o.qos.r5.target, 0)} within 10 working days`} tone={o.qos.r5.value >= o.qos.r5.target ? "is-ok" : "is-bad"} />
        <Kpi label="Monthly recurring revenue" value={qar(o.mrcQar, true)} note={`${qar(o.qos.contractual.creditsQar, true)} credits in 90 days`} />
        <Kpi label="Orders in flight" value={num(o.orders.open)} note={`${o.orders.atRisk} at risk · ${qar(o.orders.pipelineQar, true)} first-year value`} tone={o.orders.atRisk ? "is-warn" : ""} />
        <Kpi label="Digging near the fibre" value={num(o.permits.active)} note={`${o.permits.highRisk} high-risk dig permits today`} tone={o.permits.highRisk ? "is-warn" : ""} />
      </section>

      <div className="aur-grid">
        <Card span="aur-span-8" icon={<ClipboardList size={16} />} title="Faults being fixed" sub="the trouble-ticket queue with each repair-time clock" action={<button type="button" className="aur-btn is-ghost is-small" onClick={() => onNavigate?.("guests")}>All tickets</button>}>
          {tickets.length ? (
            <div className="aur-scroll qn-table-wrap">
              <table className="aur-table">
                <thead>
                  <tr>
                    <th>Ticket</th>
                    <th>Client · fault</th>
                    <th>Opened</th>
                    <th>Repair-time clock</th>
                    <th>Agent</th>
                  </tr>
                </thead>
                <tbody>
                  {tickets.slice(0, 9).map((t) => (
                    <tr key={t.id}>
                      <td>
                        <span className={`aur-badge ${PRIORITY_TONE[t.priority]}`}>{t.priority}</span> <span className="aur-mono">{t.id}</span>
                      </td>
                      <td>
                        <strong>{t.clientName}</strong>
                        <div className="aur-muted qn-clip">{t.title}</div>
                      </td>
                      <td className="aur-muted">{ago(t.openedAt, now)}</td>
                      <td>{t.outage && !t.excused ? <SlaMeter openedAt={t.openedAt} dueAt={t.frtDueAt} now={now} /> : <span className="aur-badge is-muted">{t.excused ? "client side" : "no outage"}</span>}</td>
                      <td>
                        <span className="qn-agent">
                          <span className="aur-orb is-busy" style={{ "--orb": "22px" }} aria-hidden="true" />
                          {agentName(t.owner)}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="aur-empty">No fault in the queue.</div>
          )}
        </Card>

        <Card span="aur-span-4" icon={<Gauge size={16} />} title="Quality of service" sub="CRA regulations R5 and R6 · last 90 days">
          <div className="qn-gauges">
            <TargetGauge label="Fault repair (R6)" value={o.qos.r6.value} target={o.qos.r6.target} note={`${num(o.qos.r6.faults)} faults`} />
            <TargetGauge label="Supply time (R5)" value={o.qos.r5.value} target={o.qos.r5.target} note={`${num(o.qos.r5.orders)} orders`} />
          </div>
          <dl className="qn-facts">
            <div>
              <dt>Repaired within 48 working hours</dt>
              <dd>{pct(o.qos.r6.value2)}</dd>
            </div>
            <div>
              <dt>Contractual SLA breaches</dt>
              <dd>{num(o.qos.contractual.breaches)}</dd>
            </div>
            <div>
              <dt>Service credits paid</dt>
              <dd>{qar(o.qos.contractual.creditsQar)}</dd>
            </div>
          </dl>
        </Card>

        {o.clientService && (
          <Card span="aur-span-12" icon={<Handshake size={16} />} title="Client service" sub="QNBN's business clients under their framework agreements: complaints, receivables, renewals, planned works and central office visits" action={<button type="button" className="aur-btn is-ghost is-small" onClick={() => onNavigate?.("guests", "complaints")}>Open complaints</button>}>
            <div className="qn-svc-tiles qn-svc-home">
              {[
                ["complaints", "Complaints · last 7 days", num(o.clientService.complaints7d), `${num(o.clientService.complaintsOpen)} open · ${num(o.clientService.complaintsEscalated)} escalated`, o.clientService.complaintsOverdue || o.clientService.complaintsEscalated ? "is-bad" : o.clientService.complaintsOpen ? "is-warn" : ""],
                ["billing", "Overdue receivables", qar(o.clientService.arOverdueQar, true), `of ${qar(o.clientService.arOutstandingQar, true)} outstanding`, o.clientService.arOverdueQar ? "is-bad" : ""],
                ["billing", "Billing disputes", num(o.clientService.disputesOpen), `${qar(o.clientService.disputedQar, true)} disputed`, o.clientService.disputesOpen ? "is-warn" : ""],
                ["agreements", "Renewal decisions due", num(o.clientService.renewalsDue), "framework agreements", o.clientService.renewalsDue ? "is-warn" : ""],
                ["works", "Planned works · 7 days", num(o.clientService.worksNext7d), `${num(o.clientService.worksShortNotice)} on short notice`, o.clientService.worksShortNotice ? "is-warn" : ""],
                ["access", "Central office visits today", num(o.clientService.accessToday), `${num(o.clientService.accessPending)} waiting for a decision`, ""],
                ["claims", "Damage claims open", qar(o.clientService.claimsOpenQar, true), "against contractors", ""],
              ].map(([tab, label, value, note, tone]) => (
                <button key={label} type="button" className={`qn-svc-tile ${tone}`} onClick={() => onNavigate?.("guests", tab)}>
                  <span>{label}</span>
                  <b>{value}</b>
                  <small>{note}</small>
                </button>
              ))}
            </div>
          </Card>
        )}

        <Card span="aur-span-7" icon={<Cable size={16} />} title="Orders in flight" sub="from the request to the OTDR acceptance test and handover">
          <div className="qn-stages">
            {STAGE_ORDER.slice(0, -1).map((s) => (
              <div key={s} className={`qn-stage${stages[s] ? "" : " is-empty"}`}>
                <span className="qn-stage-bar">
                  <span style={{ height: `${(stages[s] / maxStage) * 100}%` }} />
                </span>
                <b>{stages[s]}</b>
                <small>{s}</small>
              </div>
            ))}
          </div>
          {atRisk.length > 0 && (
            <ul className="qn-list">
              {atRisk.map((x) => (
                <li key={x.id}>
                  <span className="aur-badge is-warn">{x.stage}</span>
                  <span className="qn-clip">
                    <strong>{x.clientName}</strong> · {x.title}
                  </span>
                  <span className={Date.parse(x.committedAt) < now ? "qn-late" : "aur-muted"}>{Date.parse(x.committedAt) < now ? `${dueIn(x.committedAt, now)}` : `due ${shortDate(x.committedAt)}`}</span>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card span="aur-span-5" icon={<TrendingUp size={16} />} title="Revenue · 12 months" sub="monthly recurring charges, with service credits (red)">
          <Bars data={data.revenue} value={(m) => m.mrc} line={(m) => m.credits} label={(m) => m.month} format={(v) => qar(v)} />
          <div className="qn-axis">
            <span>{data.revenue[0]?.month}</span>
            <span>
              {qar(data.revenue.at(-1)?.mrc, true)} this month · {num(data.revenue.at(-1)?.services)} services
            </span>
            <span>{data.revenue.at(-1)?.month}</span>
          </div>
        </Card>

        <Card span="aur-span-4" icon={<Zap size={16} />} title="Why fibre failed" sub="faults by cause · 90 days">
          <HBars rows={o.causes90.map((c) => ({ key: c.cause, label: c.label, value: c.count, color: CAUSE_COLOR[c.cause] }))} />
        </Card>

        <Card span="aur-span-4" icon={<Activity size={16} />} title="Major incidents" sub="cable cuts · 90 days">
          <ol className="aur-timeline">
            {data.incidents.slice(0, 6).map((i) => (
              <li key={i.id} className={i.status === "open" ? "is-bad" : "is-ok"}>
                <strong className="qn-clip">{i.title}</strong>
                <div className="aur-muted">
                  {shortDate(i.openedAt)} · {num(i.servicesDown)} down · {i.durationH ? `${i.durationH} h` : "in progress"} · credits {qar(i.creditsQar, true)}
                </div>
              </li>
            ))}
          </ol>
        </Card>

        <Card span="aur-span-4" icon={<Building2 size={16} />} title="Largest clients" sub="monthly recurring charges">
          <HBars rows={o.topClients.map((c) => ({ key: c.id, label: c.name.replace(/ \(.*\)$/, ""), value: c.mrc, display: qar(c.mrc, true) }))} />
        </Card>

        <Card span="aur-span-6" icon={<Cable size={16} />} title="What QNBN sells" sub="monthly recurring charges by product">
          <Donut rows={o.products.map((p) => ({ label: PRODUCT_LABEL[p.product] ?? p.product, value: p.mrc, color: PRODUCT_COLOR[p.product] }))} center={qar(o.mrcQar, true)} sub="a month" />
        </Card>

        <Card span="aur-span-6" icon={<Construction size={16} />} title="Digging near the fibre" sub="active dig permits, highest risk first" action={<button type="button" className="aur-btn is-ghost is-small" onClick={load} title="Refresh"><RefreshCw size={13} /></button>}>
          <ul className="qn-list">
            {data.permits
              .slice()
              .sort((a, b) => b.risk - a.risk)
              .slice(0, 7)
              .map((p) => (
                <li key={p.id}>
                  <span className={`aur-badge ${p.risk >= 0.7 ? "is-bad" : p.risk >= 0.45 ? "is-warn" : "is-muted"}`}>{Math.round(p.risk * 100)}%</span>
                  <span className="qn-clip">
                    <strong>{p.holder}</strong> · {p.project}
                  </span>
                  <span className="aur-muted aur-mono">
                    {p.segment} · {p.distanceM} m
                  </span>
                </li>
              ))}
          </ul>
        </Card>
      </div>
    </div>
  );
}

function Kpi({ label, value, note, tone = "" }) {
  return (
    <div className={`aur-kpi ${tone}`}>
      <span className="aur-kpi-label">{label}</span>
      <span className="aur-kpi-value">{value}</span>
      <span className="aur-kpi-note">{note}</span>
    </div>
  );
}

export function Card({ span = "aur-span-6", icon, title, sub, action, children }) {
  return (
    <section className={`aur-card ${span}`}>
      <header className="aur-card-head">
        {icon}
        <div>
          <h2>{title}</h2>
          {sub && <div className="aur-card-sub">{sub}</div>}
        </div>
        {action && <div className="aur-actions">{action}</div>}
      </header>
      <div className="aur-card-body">{children}</div>
    </section>
  );
}
