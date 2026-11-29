import { useCallback, useEffect, useMemo, useState } from "react";
import { CalendarClock, ChevronDown, HeartPulse, Lightbulb, ListChecks, Search, TriangleAlert, Users } from "lucide-react";
import { useLive } from "../../../api.js";
import { nocApi } from "../nocApi.js";
import { dayText, qarFull, qarShort, ScoreRing, TIER_TONE, useThrottled } from "./execKit.jsx";
import "./exec.css";
import "./clientHealth.css";

const TIERS = [
  ["all", "All"],
  ["at_risk", "At risk"],
  ["watch", "Watch"],
  ["healthy", "Healthy"],
];
const SORTS = [
  ["score", "Lowest score first"],
  ["risk", "Most revenue at risk"],
  ["revenue", "Largest annual revenue"],
  ["name", "Name (A to Z)"],
];
const SORTERS = {
  score: (a, b) => a.score - b.score || b.arrQar - a.arrQar,
  risk: (a, b) => b.revenueAtRiskQar - a.revenueAtRiskQar || a.score - b.score,
  revenue: (a, b) => b.arrQar - a.arrQar,
  name: (a, b) => a.name.localeCompare(b.name),
};

function Figures({ k }) {
  const rows = [
    ["Availability (30 days)", `${k.availability30}% · objective ${k.availabilityTarget}%`, k.availability30 < k.availabilityTarget],
    ["Outages · repair breaches (90 days)", `${k.outages90} · ${k.breaches90}`, k.breaches90 > 0],
    ["Major incidents with services down", String(k.majors90), k.majors90 > 1],
    ["Service credits (90 days)", qarFull(k.credits90Qar), k.credits90Qar > 0],
    ["Repeat outages on one cable", k.repeatRoute ? `${k.repeatRoute.outages} on ${k.repeatRoute.segment}` : "none", Boolean(k.repeatRoute)],
    ["Complaints open · escalated · in 90 days", `${k.complaintsOpen} · ${k.complaintsEscalated} · ${k.complaints90}`, k.complaintsOpen > 0],
    ["Billing disputes open", k.disputesOpen ? `${k.disputesOpen} (${qarFull(k.disputedQar)})` : "none", k.disputesOpen > 0],
    ["Overdue", k.overdueQar ? `${qarFull(k.overdueQar)} · oldest ${k.oldestOverdueDays} days` : "nothing overdue", k.overdueQar > 0],
    ["CSAT · NPS (latest reviews)", `${k.csat ?? "–"} · ${k.nps ?? "–"}${k.csatPeriod ? ` (${k.csatPeriod})` : ""}`, k.csat != null && k.csat < 4],
    ["Monthly charges, 12 months", `${k.growthPct >= 0 ? "+" : "−"}${Math.abs(k.growthPct)}%`, k.growthPct < 0],
    ["Delivered (90 days) · in flight", `${k.delivered90} · ${k.ordersInFlight}`, false],
    ["Pipeline", qarShort(k.pipelineQar), false],
  ];
  return (
    <dl className="ch-figures">
      {rows.map(([label, value, flag]) => (
        <div key={label} className={flag ? "is-flag" : undefined}>
          <dt>{label}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}

function ClientRow({ c, open, onToggle, onNavigate }) {
  const lost = c.drivers.filter((d) => d.points > 0);
  return (
    <li className={`ch-row ${TIER_TONE[c.tier]}`}>
      <div className="ch-main">
        <ScoreRing score={c.score} tier={c.tier} label={`${c.name}: health ${c.score} of 100, ${c.tierLabel}`} />
        <div className="ch-who">
          <strong>{c.name}</strong>
          <span className="aur-muted">
            {c.sector} · {c.segmentLabel} · {c.slaLabel}
          </span>
        </div>
        <span className={`aur-badge ${TIER_TONE[c.tier]}`}>{c.tierLabel}</span>
        <div className="ch-money">
          <b>{qarShort(c.arrQar)}</b>
          <small>a year</small>
        </div>
        <div className={`ch-money ${c.revenueAtRiskQar ? "is-risk" : ""}`}>
          <b>{c.revenueAtRiskQar ? qarShort(c.revenueAtRiskQar) : "–"}</b>
          <small>at risk</small>
        </div>
        <button type="button" className="ch-toggle" aria-expanded={open} aria-label={`${open ? "Hide" : "Show"} the details for ${c.name}`} onClick={onToggle}>
          <ChevronDown size={16} aria-hidden="true" />
        </button>
      </div>
      {lost.length > 0 && (
        <ul className="ch-chips" aria-label="Points lost">
          {lost.slice(0, open ? 9 : 3).map((d) => (
            <li key={d.key} title={d.detail}>
              {d.label} <b>−{d.points}</b>
            </li>
          ))}
          {c.bonus > 0 && <li className="is-plus">Growth and pipeline <b>+{c.bonus}</b></li>}
        </ul>
      )}
      {c.actions[0] && !open && <p className="ch-action">{c.actions[0].text}</p>}
      {open && (
        <div className="ch-detail">
          <section>
            <h4>
              <HeartPulse size={14} aria-hidden="true" /> What the score is made of
            </h4>
            <ul className="ch-drivers">
              {c.drivers.map((d) => (
                <li key={d.key}>
                  <span>{d.label}</span>
                  <span className="aur-meter is-bad" aria-hidden="true">
                    <span style={{ width: `${d.max ? (d.points / d.max) * 100 : 0}%` }} />
                  </span>
                  <b>{d.points ? `−${d.points}` : "0"}</b>
                  <small>{d.detail}</small>
                </li>
              ))}
            </ul>
          </section>
          <section>
            <h4>
              <ListChecks size={14} aria-hidden="true" /> What to do
            </h4>
            {c.actions.length ? (
              <ol className="ch-actions">
                {c.actions.map((a) => (
                  <li key={a.text}>{a.text}</li>
                ))}
              </ol>
            ) : (
              <p className="aur-muted">Nothing to do: keep the monthly review.</p>
            )}
            <h4>
              <Lightbulb size={14} aria-hidden="true" /> More business
            </h4>
            {c.upsell.length ? (
              <ul className="ch-upsell">
                {c.upsell.map((u) => (
                  <li key={u.text}>
                    <span>{u.text}</span>
                    {u.valueQar > 0 && <b>{u.kind === "pipeline" ? qarShort(u.valueQar) : `${qarShort(u.valueQar)}/mo`}</b>}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="aur-muted">No signal yet.</p>
            )}
            <p className="ch-owner aur-muted">
              Account manager: {c.accountManager}
              {c.renewal?.noticeByAt ? ` · ${c.renewal.agreement} notice date ${dayText(c.renewal.noticeByAt)} (${c.renewal.status})` : ""}
            </p>
            {onNavigate && (
              <button type="button" className="aur-btn is-ghost is-small" onClick={() => onNavigate("guests", "clients")}>
                <Users size={14} aria-hidden="true" /> Open the clients in the CRM
              </button>
            )}
          </section>
          <section>
            <h4>
              <CalendarClock size={14} aria-hidden="true" /> The figures behind it
            </h4>
            <Figures k={c.kpis} />
          </section>
        </div>
      )}
    </li>
  );
}

/** Every QNBN client's health: score, tier, drivers, revenue at risk, what to do and the signals for more business. */
export default function ClientHealth({ onNavigate }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [tier, setTier] = useState("all");
  const [sector, setSector] = useState("");
  const [sort, setSort] = useState("score");
  const [words, setWords] = useState("");
  const [open, setOpen] = useState(() => new Set());

  const load = useCallback(async () => {
    try {
      setData(await nocApi.get("clients/health"));
      setError(null);
    } catch (e) {
      setError(e.message);
    }
  }, []);
  useEffect(() => {
    load();
    const t = setInterval(load, 120_000);
    return () => clearInterval(t);
  }, [load]);
  const reload = useThrottled(load, 2000);
  useLive("qnbn.updated", reload);

  const list = useMemo(() => {
    if (!data) return [];
    const q = words.trim().toLowerCase();
    return data.clients.filter((c) => (tier === "all" || c.tier === tier) && (!sector || c.sector === sector) && (!q || `${c.name} ${c.short} ${c.sector} ${c.segmentLabel}`.toLowerCase().includes(q))).sort(SORTERS[sort]);
  }, [data, tier, sector, sort, words]);

  if (error && !data) return <div className="aur-empty">Client health could not be read: {error}</div>;
  if (!data) return <div className="aur-empty aur-scan">Scoring every client from QNBN's records…</div>;
  const t = data.totals;
  const toggle = (id) =>
    setOpen((s) => {
      const next = new Set(s);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const count = (id) => (id === "all" ? t.clients : id === "at_risk" ? t.atRisk : t[id]);

  return (
    <div className="ch-page">
      <div className="aur-kpis ch-kpis">
        <div className="aur-kpi is-bad">
          <span className="aur-kpi-label">At risk</span>
          <span className="aur-kpi-value">{t.atRisk}</span>
          <span className="aur-kpi-note">{qarShort(t.arrByTier.at_risk)} a year of revenue</span>
        </div>
        <div className="aur-kpi is-warn">
          <span className="aur-kpi-label">Watch</span>
          <span className="aur-kpi-value">{t.watch}</span>
          <span className="aur-kpi-note">{qarShort(t.arrByTier.watch)} a year of revenue</span>
        </div>
        <div className="aur-kpi is-ok">
          <span className="aur-kpi-label">Healthy</span>
          <span className="aur-kpi-value">{t.healthy}</span>
          <span className="aur-kpi-note">of {t.clients} clients</span>
        </div>
        <div className="aur-kpi">
          <span className="aur-kpi-label">Revenue at risk</span>
          <span className="aur-kpi-value">{qarShort(t.revenueAtRiskQar)}</span>
          <span className="aur-kpi-note">a year · weighted health {t.weightedScore}</span>
        </div>
        <div className="aur-kpi">
          <span className="aur-kpi-label">Renewal decisions</span>
          <span className="aur-kpi-value">{t.renewalsWithin6Months}</span>
          <span className="aur-kpi-note">notice dates within 6 months</span>
        </div>
        <div className="aur-kpi">
          <span className="aur-kpi-label">Upsell signals</span>
          <span className="aur-kpi-value">{qarShort(t.upsellQar)}</span>
          <span className="aur-kpi-note">a month: diverse routes, capacity, cross-connects</span>
        </div>
      </div>

      <div className="ch-tools" role="search">
        <div className="ch-tiers" role="group" aria-label="Tier">
          {TIERS.map(([id, label]) => (
            <button key={id} type="button" aria-pressed={tier === id} className={tier === id ? "is-on" : undefined} onClick={() => setTier(id)}>
              {label} <span>{count(id)}</span>
            </button>
          ))}
        </div>
        <label className="ch-search">
          <Search size={14} aria-hidden="true" />
          <input type="search" value={words} onChange={(e) => setWords(e.target.value)} placeholder="Find a client" aria-label="Find a client" />
        </label>
        <select value={sector} onChange={(e) => setSector(e.target.value)} aria-label="Sector">
          <option value="">Every sector</option>
          {data.sectors.map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </select>
        <select value={sort} onChange={(e) => setSort(e.target.value)} aria-label="Sort by">
          {SORTS.map(([id, label]) => (
            <option key={id} value={id}>
              {label}
            </option>
          ))}
        </select>
      </div>

      {list.length ? (
        <ul className="ch-list">
          {list.map((c) => (
            <ClientRow key={c.id} c={c} open={open.has(c.id)} onToggle={() => toggle(c.id)} onNavigate={onNavigate} />
          ))}
        </ul>
      ) : (
        <div className="aur-empty">No client matches these filters.</div>
      )}

      <details className="ch-rules">
        <summary>
          <TriangleAlert size={14} aria-hidden="true" /> How the score is built
        </summary>
        <ul>
          {data.rules.drivers.map((d) => (
            <li key={d.key}>
              <b>
                {d.label} (up to {d.max} points):
              </b>{" "}
              {d.rule}.
            </li>
          ))}
        </ul>
        <p>
          Healthy from {data.rules.tiers[0].min}, watch from {data.rules.tiers[1].min}, at risk below. Availability objectives: Critical {data.rules.availabilityObjective.Critical}%, Enhanced {data.rules.availabilityObjective.Enhanced}%, Standard {data.rules.availabilityObjective.Standard}%. {data.rules.note}
        </p>
      </details>
    </div>
  );
}
