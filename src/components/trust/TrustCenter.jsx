import { useEffect, useMemo, useState } from "react";
import { BadgeCheck, Brain, Download, Fingerprint, Globe2, KeyRound, LoaderCircle, Lock, ScrollText, Search, ShieldCheck, UserRound } from "lucide-react";
import { timeOfDay } from "../../format.js";
import { Quoted } from "../../vocab.js";

const STATUS = { on: ["On", "ok"], shadow: ["Shadow mode", "warn"], off: ["Off", "muted"] };
const CATEGORIES = [
  { id: "all", label: "All" },
  { id: "mission", label: "Missions" },
  { id: "decision", label: "Decisions" },
  { id: "dynamics", label: "Dynamics 365" },
  { id: "message", label: "Messages" },
];
const OUTCOME_TONE = { done: "ok", sent: "ok", delivered: "ok", read: "ok", acting: "ok", completed: "ok", logged: "muted", failed: "bad", waiting: "warn", waiting_approval: "warn", running: "live", queued: "muted" };
const initials = (name = "") =>
  name
    .split(/[\s@.]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0].toUpperCase())
    .join("");
const n = (value) => Number(value ?? 0).toLocaleString("en-US");
const dayTime = (iso) => `${new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "Asia/Qatar" })} ${timeOfDay(iso)}`;

function exportCsv(rows) {
  const cell = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
  const lines = [["Time (UTC)", "Category", "Actor", "Action", "Detail", "System", "Outcome", "Reference"].map(cell).join(",")];
  for (const r of rows) lines.push([r.at, r.category, r.actor, r.action, r.detail, r.system, r.outcome, r.ref ?? r.url ?? ""].map(cell).join(","));
  const url = URL.createObjectURL(new Blob([lines.join("\r\n")], { type: "text/csv;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = `agent-audit-trail-${new Date().toISOString().slice(0, 10)}.csv`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function Kpi({ icon: Icon, value, label }) {
  return (
    <div className="trust-kpi">
      <Icon size={16} aria-hidden="true" />
      <strong>{value}</strong>
      <small>{label}</small>
    </div>
  );
}

function AuditTrail({ items }) {
  const [category, setCategory] = useState("all");
  const [query, setQuery] = useState("");
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return items.filter((x) => (category === "all" || x.category === category) && (!q || `${x.actor} ${x.action} ${x.detail} ${x.system} ${x.ref ?? ""}`.toLowerCase().includes(q)));
  }, [items, category, query]);
  return (
    <section className="trust-card trust-audit" aria-label="Audit trail">
      <header className="trust-card-head">
        <ScrollText size={16} aria-hidden="true" />
        <h3>Audit trail</h3>
        <span className="trust-sub">every action by an agent, the autonomy policy and the integrations · latest {items.length}</span>
        <div className="trust-audit-tools">
          <div className="seg seg-mini" role="group" aria-label="Category">
            {CATEGORIES.map((c) => (
              <button key={c.id} type="button" aria-pressed={category === c.id} onClick={() => setCategory(c.id)}>
                {c.label}
              </button>
            ))}
          </div>
          <label className="trust-search">
            <Search size={14} aria-hidden="true" />
            <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search actor, action, record" aria-label="Search the audit trail" />
          </label>
          <button type="button" className="btn-secondary" onClick={() => exportCsv(shown)} disabled={!shown.length}>
            <Download size={15} aria-hidden="true" /> Export CSV
          </button>
        </div>
      </header>
      <div className="trust-table-wrap">
        <table className="trust-table">
          <thead>
            <tr>
              <th>Time</th>
              <th>Actor</th>
              <th>Action</th>
              <th>System</th>
              <th>Outcome</th>
              <th>Record</th>
            </tr>
          </thead>
          <tbody>
            {shown.slice(0, 200).map((x, i) => (
              <tr key={`${x.at}-${i}`}>
                <td className="trust-time">{dayTime(x.at)}</td>
                <td>{x.actor}</td>
                <td>
                  <span className="trust-action">{x.action}</span>
                  {x.detail && (
                    <small>
                      <Quoted text={x.detail} />
                    </small>
                  )}
                </td>
                <td>{x.system}</td>
                <td>
                  <span className={`chip chip-${OUTCOME_TONE[x.outcome] ?? "muted"}`}>{String(x.outcome ?? "").replace(/_/g, " ")}</span>
                </td>
                <td className="trust-ref">
                  {x.url ? (
                    <a href={x.url} target="_blank" rel="noreferrer">
                      Open
                    </a>
                  ) : (
                    (x.ref ?? "")
                  )}
                </td>
              </tr>
            ))}
            {shown.length === 0 && (
              <tr>
                <td colSpan={6} className="trust-empty">
                  Nothing recorded yet for this filter.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}

/**
 * The Trust center: the questions a CIO, CISO and compliance officer ask before an AI workforce goes live. Who is
 * signed in and how the app reaches every service without a secret, the Responsible AI controls in force, where each
 * kind of data lives (with the production recommendations), the models in use, and one audit trail of every action.
 */
export default function TrustCenter() {
  const [view, setView] = useState(null);
  const [error, setError] = useState(null);
  useEffect(() => {
    let stop = false;
    const load = () =>
      fetch("/api/governance")
        .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
        .then((v) => !stop && (setView(v), setError(null)))
        .catch((err) => !stop && setError(err.message));
    load();
    const timer = setInterval(load, 15_000);
    return () => {
      stop = true;
      clearInterval(timer);
    };
  }, []);

  if (!view)
    return (
      <div className="trust trust-loading">
        {error ? (
          `Could not load the Trust center: ${error}`
        ) : (
          <>
            <LoaderCircle size={16} className="spin" aria-hidden="true" /> Loading the Trust center…
          </>
        )}
      </div>
    );
  const s = view.summary;
  return (
    <div className="trust">
      <section className="trust-hero">
        <div>
          <span className="trust-kicker">
            <ShieldCheck size={14} aria-hidden="true" /> Trust center
          </span>
          <h2>Enterprise-grade by design</h2>
          <p>Identity without secrets, Responsible AI in force, data residency and an audit trail of every action.</p>
        </div>
        <div className="trust-kpis">
          <Kpi icon={KeyRound} value={`${s.secrets} secrets`} label={`${s.services} services on Microsoft Entra ID`} />
          <Kpi icon={UserRound} value={`QAR ${n(s.approvalAboveQar)}`} label="spend that needs a manager" />
          <Kpi icon={Brain} value={s.autonomy === "on" ? "Autonomous" : "Shadow mode"} label="autonomy policy" />
          <Kpi icon={ScrollText} value={n(s.audit24h)} label="audited actions in 24 h" />
        </div>
      </section>

      <div className="trust-grid">
        <section className="trust-card" aria-label="Identity and access">
          <header className="trust-card-head">
            <Fingerprint size={16} aria-hidden="true" />
            <h3>Identity and access</h3>
          </header>
          <div className="trust-who">
            <span className="trust-avatar">{view.user.signedIn ? initials(view.user.name) : <UserRound size={16} aria-hidden="true" />}</span>
            <div>
              <strong>{view.user.signedIn ? view.user.name : view.app.hosted ? "Open demo access" : "Local session"}</strong>
              <small>{view.user.signedIn ? `Signed in with ${view.user.provider}${view.user.upn && view.user.upn !== view.user.name ? ` · ${view.user.upn}` : ""}` : view.app.hosted ? "No sign-in for the demo: Microsoft Entra ID sign-in is one setting away" : "A copy running on this machine"}</small>
            </div>
          </div>
          <div className="trust-who">
            <span className="trust-avatar is-app">
              <Lock size={15} aria-hidden="true" />
            </span>
            <div>
              <strong>{view.app.identity}</strong>
              <small>{view.app.type}: the only identity the app uses, with no keys or passwords</small>
            </div>
          </div>
          <ul className="trust-access">
            {view.access.map((a) => (
              <li key={a.service}>
                <div>
                  <strong>{a.service}</strong>
                  <small>
                    {a.grant} · {a.plane}
                  </small>
                  {a.note && <small className="trust-note">{a.note}</small>}
                </div>
                <span className="trust-count" title="Calls today">
                  {a.callsToday ? n(a.callsToday) : "–"}
                </span>
              </li>
            ))}
          </ul>
          <p className="trust-foot">
            <BadgeCheck size={13} aria-hidden="true" /> {view.accessVerifiedAt ? `Role assignments read from Azure RBAC and each service on ${view.accessVerifiedAt}; calls counted today.` : "Role assignments are shown once Azure has returned them (Admin › Monitoring & alerts watches the app's Azure resources); calls counted today."}
          </p>
        </section>

        <section className="trust-card" aria-label="Responsible AI">
          <header className="trust-card-head">
            <ShieldCheck size={16} aria-hidden="true" />
            <h3>Responsible AI</h3>
          </header>
          <ul className="trust-controls">
            {view.controls.map((c) => {
              const [label, tone] = STATUS[c.status] ?? STATUS.off;
              return (
                <li key={c.id}>
                  <div>
                    <strong>{c.label}</strong>
                    <small>{c.detail}</small>
                  </div>
                  <span className={`chip chip-${tone}`}>{label}</span>
                </li>
              );
            })}
          </ul>
          <h4>Models in use</h4>
          <table className="trust-models">
            <tbody>
              {view.models.map((m) => (
                <tr key={m.role}>
                  <td>
                    <strong>{m.role}</strong>
                    <small>{m.service}</small>
                  </td>
                  <td>
                    <code>{m.model}</code>
                  </td>
                  <td className="trust-num">{m.tokens ? `${n(m.tokens)} tokens` : m.calls ? `${n(m.calls)} calls` : "–"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>

        <section className="trust-card" aria-label="Data residency">
          <header className="trust-card-head">
            <Globe2 size={16} aria-hidden="true" />
            <h3>Data residency</h3>
            <span className="trust-sub">where every resource runs, from the deployed estate</span>
          </header>
          <div className="trust-regions">
            {view.residency.map((r) => (
              <div key={r.region} className="trust-region">
                <strong>
                  {r.region} <em>{r.items.length}</em>
                </strong>
                <ul>
                  {r.items.map((x) => (
                    <li key={`${x.name}-${x.resource}`}>
                      {x.name}
                      {x.data && <small> · {x.data}</small>}
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </section>
      </div>

      <AuditTrail items={view.audit} />
    </div>
  );
}
