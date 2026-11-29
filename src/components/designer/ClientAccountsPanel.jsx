import { useEffect, useState } from "react";
import { Building2, FileText, LoaderCircle, Mail, MessageSquareWarning, UserRound } from "lucide-react";
import { api } from "../../api.js";
import "../qnbn/qnbn.css";

const qar = (n) => {
  const v = Number(n) || 0;
  return v >= 1_000_000 ? `QAR ${(v / 1_000_000).toFixed(2)}M` : v >= 10_000 ? `QAR ${Math.round(v / 1000)}k` : `QAR ${Math.round(v).toLocaleString("en-US")}`;
};

/**
 * Designer → Customers in the Telecommunications edition: QNBN's customers are organisations (operators, government
 * entities, enterprises), read live from QNBN's records, with the people who speak for them. Scenarios reach those people
 * through Contacts; nothing here is a hotel guest.
 */
export default function ClientAccountsPanel() {
  const [clients, setClients] = useState(null);
  const [q, setQ] = useState("");
  const [selected, setSelected] = useState(null);
  const [detail, setDetail] = useState(null);
  const [error, setError] = useState(null);

  useEffect(() => {
    api.qnbnClients({}).then(setClients, (e) => setError(e.message));
  }, []);
  useEffect(() => {
    setDetail(null);
    if (selected) api.qnbnClient(selected).then(setDetail, (e) => setError(e.message));
  }, [selected]);

  if (!clients) return <section className="aur-card aur-empty">{error ? `Could not read QNBN's clients: ${error}` : "Reading QNBN's client accounts…"}</section>;
  const words = q.trim().toLowerCase();
  const shown = clients.filter((c) => !words || `${c.name} ${c.short} ${c.sector} ${c.type}`.toLowerCase().includes(words));

  return (
    <div className="qn-accounts">
      <section className="aur-card">
        <header className="aur-card-head">
          <div>
            <h2>
              <Building2 size={16} aria-hidden="true" /> Client accounts
            </h2>
            <div className="aur-card-sub">QNBN's customers are organisations under a framework agreement. The people the agents call and email are their representatives, in Contacts.</div>
          </div>
        </header>
        <div className="aur-card-body">
        <input type="search" className="qn-accounts-search" placeholder="Search a client, sector or type" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search client accounts" />
        <div className="aur-scroll qn-accounts-table">
        <table className="aur-table">
          <thead>
            <tr>
              <th>Client</th>
              <th>Sector</th>
              <th className="is-num">Services</th>
              <th className="is-num">Monthly</th>
              <th className="is-num">Complaints</th>
              <th className="is-num">Overdue</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((c) => (
              <tr key={c.id} className={selected === c.id ? "is-selected" : ""} onClick={() => setSelected(c.id)} style={{ cursor: "pointer" }}>
                <td>
                  <strong>{c.name}</strong>
                  <div className="aur-muted">
                    {c.type} · {c.sla}
                  </div>
                </td>
                <td>{c.sector}</td>
                <td className="is-num">{c.services.toLocaleString("en-US")}</td>
                <td className="is-num">{qar(c.mrcQar)}</td>
                <td className="is-num">{c.openComplaints || "–"}</td>
                <td className={`is-num${c.overdueQar ? " qn-late" : ""}`}>{c.overdueQar ? qar(c.overdueQar) : "–"}</td>
              </tr>
            ))}
          </tbody>
        </table>
        </div>
        </div>
      </section>
      <section className="aur-card">
        <div className="aur-card-body">
        {!selected ? (
          <div className="aur-empty">Choose a client to see its people, its agreement and its open complaints.</div>
        ) : !detail ? (
          <div className="aur-empty">
            <LoaderCircle size={16} className="spin" aria-hidden="true" /> Opening…
          </div>
        ) : (
          <>
            <div className="qn-drawer-head">
              <span className="aur-eyebrow">
                {detail.sector} · {detail.type}
              </span>
              <h2>{detail.name}</h2>
              <span className="aur-muted">
                Client since {detail.since} · account manager {detail.accountManager}
              </span>
            </div>
            <h3>People</h3>
            <ul className="qn-list">
              {(detail.contacts ?? []).map((p) => (
                <li key={p.id}>
                  <UserRound size={14} aria-hidden="true" />
                  <span>
                    <strong>{p.name ?? p.id}</strong>
                    {p.role ? ` · ${p.role}` : ""}
                    {p.primary ? " · primary" : ""}
                  </span>
                  {p.email && (
                    <span className="aur-muted">
                      <Mail size={12} aria-hidden="true" /> {p.email}
                    </span>
                  )}
                </li>
              ))}
            </ul>
            <h3>Agreements</h3>
            <ul className="qn-list">
              {(detail.agreements ?? []).map((a) => (
                <li key={a.id}>
                  <FileText size={14} aria-hidden="true" />
                  <span>
                    <strong>{a.id}</strong> · {a.status}
                  </span>
                  <span className="aur-muted">{a.noticeByAt ? `notice by ${a.noticeByAt.slice(0, 10)}` : qar(a.monthlyValue)}</span>
                </li>
              ))}
            </ul>
            <h3>Open complaints</h3>
            {(detail.complaints ?? []).filter((c) => c.open).length ? (
              <ul className="qn-list">
                {detail.complaints
                  .filter((c) => c.open)
                  .map((c) => (
                    <li key={c.id}>
                      <MessageSquareWarning size={14} aria-hidden="true" />
                      <span>
                        <strong>{c.id}</strong> · {c.subject}
                      </span>
                      <span className="aur-muted">{c.status}</span>
                    </li>
                  ))}
              </ul>
            ) : (
              <p className="aur-muted">None open.</p>
            )}
          </>
        )}
        </div>
      </section>
    </div>
  );
}
