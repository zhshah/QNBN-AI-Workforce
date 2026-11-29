import { useCallback, useEffect, useMemo, useState } from "react";
import { Ban, ChevronDown, CircleCheck, HandCoins, LoaderCircle, Mail, Printer, Receipt, Search, TriangleAlert, X } from "lucide-react";
import { useLive } from "../../../api.js";
import { nocApi } from "../nocApi.js";
import { dayText, qarFull, qarShort, timeText, useThrottled } from "./execKit.jsx";
import "./exec.css";
import "./revenueAssurance.css";

const STATUSES = [
  ["all", "All"],
  ["open", "Found"],
  ["in_recovery", "In recovery"],
  ["recovered", "Recovered"],
  ["dismissed", "Dismissed"],
];
const STATUS_TONE = { open: "is-warn", in_recovery: "is-info", recovered: "is-ok", dismissed: "is-muted" };
const DIRECTION = { leakage: ["Revenue leakage", "is-bad"], overbilling: ["Overbilled: refund due", "is-warn"], cost: ["Avoidable cost", "is-info"] };
const PAGE = 30;

/** What happened to Amira's email to finance, in plain words. */
function emailText(email) {
  if (!email) return null;
  const to = email.to ?? "QNBN Finance";
  if (email.status === "sent") return `${email.from ?? "Amira"} emailed ${to} the evidence${email.deliveredTo ? ` (${email.deliveredTo})` : ""}.`;
  if (email.status === "queued" || email.status === "sending") return `${email.from ?? "Amira"}'s email to ${to} is in the outbox.`;
  if (email.status === "preview") return `${email.from ?? "Amira"} wrote the email to ${to}: it is in the console's outbox (${email.reason ?? "email is not set up in Admin › Communications"}).`;
  if (email.status === "failed") return `The email to ${to} failed: ${email.reason ?? "the mail service refused it"}.`;
  return `The email to ${to} was not sent${email.reason ? `: ${email.reason}` : ""}; the finding is in recovery all the same.`;
}

function Finding({ f, open, onToggle, act, working, note }) {
  const [dir, tone] = DIRECTION[f.direction] ?? ["", ""];
  const r = f.recovery;
  return (
    <li className={`ra-finding ${STATUS_TONE[f.status] ?? ""}`}>
      <div className="ra-finding-head">
        <span className="aur-mono ra-id">{f.id}</span>
        <span className={`aur-badge ${tone}`}>{f.typeLabel}</span>
        {f.clientShort ? <span className="ra-client">{f.clientName ?? f.clientShort}</span> : null}
        <span className={`aur-badge ${STATUS_TONE[f.status] ?? ""}`}>{f.statusLabel}</span>
        <span className="ra-amount">
          <b>{qarFull(f.amountQar)}</b>
          {f.recurring && f.monthlyQar ? <small>{qarShort(f.monthlyQar)} a month until fixed</small> : <small>{dir}</small>}
        </span>
      </div>
      <h3 className="ra-title">{f.title}</h3>
      {f.basis ? <p className="ra-basis">{f.basis}</p> : null}
      <p className="ra-owner">
        <span>
          <b>Owner:</b> {f.owner.team} · {f.owner.person}
          {f.owner.agentName ? ` · with ${f.owner.agentName}` : ""}
        </span>
        <span>
          <b>Action:</b> {f.action}
        </span>
      </p>
      <button type="button" className="ra-evidence-toggle" aria-expanded={open} onClick={onToggle}>
        <ChevronDown size={14} aria-hidden="true" /> Evidence ({f.evidence.length})
      </button>
      {open ? (
        <ol className="ra-evidence">
          {f.evidence.map((e, i) => (
            <li key={i}>{e}</li>
          ))}
        </ol>
      ) : null}
      {r ? (
        <div className="ra-recovery">
          {r.status === "in_recovery" ? (
            <p>
              <Mail size={13} aria-hidden="true" /> In recovery since {dayText(r.at)} {timeText(r.at)}
              {r.by ? ` (${r.by})` : ""}
              {r.email ? ` · email ${r.email.status}` : ""}
            </p>
          ) : (
            <p>
              <CircleCheck size={13} aria-hidden="true" /> {r.status === "recovered" ? `Recovered ${qarFull(r.recoveredQar)}` : "Dismissed"} on {dayText(r.closedAt)}
              {r.closedBy ? ` (${r.closedBy})` : ""}
              {r.note ? `: ${r.note}` : ""}
            </p>
          )}
          {r.history?.length ? (
            <ul className="ra-history">
              {r.history.map((h, i) => (
                <li key={`${h.at}-${i}`}>
                  {timeText(h.at)} {dayText(h.at)} · {h.by ?? "Revenue assurance"}: {h.action}
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}
      {note ? (
        <p className={`ra-note ${note.tone}`} role="status">
          {note.text}
        </p>
      ) : null}
      <div className="ra-actions">
        {f.status === "open" ? (
          <button type="button" className="aur-btn is-small" disabled={working} onClick={() => act(f, "recover")} aria-label={`Recover ${f.id}: put it in recovery and email QNBN Finance the evidence`}>
            {working ? <LoaderCircle size={14} className="ex-spin" aria-hidden="true" /> : <HandCoins size={14} aria-hidden="true" />} Recover
          </button>
        ) : null}
        {f.status === "open" || f.status === "in_recovery" ? (
          <>
            {f.status === "in_recovery" ? (
              <button type="button" className="aur-btn is-ghost is-small" disabled={working} onClick={() => act(f, "recovered")} aria-label={`Mark ${f.id} recovered: finance confirmed ${qarFull(f.amountQar)}`}>
                <CircleCheck size={14} aria-hidden="true" /> Mark recovered
              </button>
            ) : null}
            <button type="button" className="aur-btn is-ghost is-small" disabled={working} onClick={() => act(f, "dismissed")} aria-label={`Dismiss ${f.id}`}>
              <Ban size={14} aria-hidden="true" /> Dismiss
            </button>
          </>
        ) : null}
      </div>
    </li>
  );
}

/** Revenue assurance: the findings by type with their QAR, evidence and owner, and "Recover" (Amira emails finance). */
export default function RevenueAssurance({ onNavigate }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [type, setType] = useState(null);
  const [status, setStatus] = useState("all");
  const [words, setWords] = useState("");
  const [shown, setShown] = useState(PAGE);
  const [open, setOpen] = useState(() => new Set());
  const [working, setWorking] = useState(null);
  const [notes, setNotes] = useState({});
  const [flash, setFlash] = useState(null);

  const load = useCallback(async () => {
    try {
      setData(await nocApi.get("revenue/assurance"));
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
  useLive("noc.revenue-assurance.updated", reload);
  useLive("qnbn.updated", reload);
  useEffect(() => setShown(PAGE), [type, status, words]);

  const list = useMemo(() => {
    if (!data) return [];
    const q = words.trim().toLowerCase();
    // Largest first, whatever the status: a finding stays where it is when it goes in recovery.
    return data.findings
      .filter((f) => (!type || f.type === type) && (status === "all" || f.status === status) && (!q || `${f.id} ${f.title} ${f.clientName ?? ""} ${f.clientShort ?? ""} ${f.basis ?? ""} ${f.owner.team}`.toLowerCase().includes(q)))
      .sort((a, b) => b.amountQar - a.amountQar || a.id.localeCompare(b.id));
  }, [data, type, status, words]);

  const act = async (f, what) => {
    setWorking(f.id);
    setNotes((n) => ({ ...n, [f.id]: null }));
    try {
      let note;
      if (what === "recover") {
        const r = await nocApi.post(`revenue/assurance/${encodeURIComponent(f.id)}/recover`);
        note = { tone: r.email?.status === "failed" || r.email?.status === "not sent" ? "is-warn" : "is-ok", text: `In recovery. ${emailText(r.email) ?? ""}` };
      } else {
        await nocApi.post(`revenue/assurance/${encodeURIComponent(f.id)}/resolve`, { outcome: what });
        note = { tone: "is-ok", text: what === "recovered" ? `Recovered: ${qarFull(f.amountQar)} counts as recovered this year.` : "Dismissed: it leaves the open findings." };
      }
      setNotes((n) => ({ ...n, [f.id]: note }));
      setFlash({ id: f.id, ...note });
      await load();
    } catch (e) {
      setNotes((n) => ({ ...n, [f.id]: { tone: "is-bad", text: e.message } }));
      setFlash({ id: f.id, tone: "is-bad", text: e.message });
    } finally {
      setWorking(null);
    }
  };
  const toggle = (id) =>
    setOpen((s) => {
      const next = new Set(s);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  if (error && !data) return <div className="aur-empty">Revenue assurance could not be read: {error}</div>;
  if (!data) return <div className="aur-empty aur-scan">Checking the invoices, tariffs, credits, claims and renewals…</div>;
  const t = data.totals;
  const y = data.recoveredThisYear;
  const chosen = type ? data.byType.find((x) => x.type === type) : null;
  const countOf = (id) => (id === "all" ? data.findings.length : data.findings.filter((f) => f.status === id).length);

  return (
    <div className="ra-page">
      <div className="aur-kpis ra-kpis">
        <div className="aur-kpi">
          <span className="aur-kpi-label">Found</span>
          <span className="aur-kpi-value">{qarShort(t.foundQar)}</span>
          <span className="aur-kpi-note">{t.findings} findings in the last 3 billing months</span>
        </div>
        <div className="aur-kpi is-warn">
          <span className="aur-kpi-label">Open</span>
          <span className="aur-kpi-value">{qarShort(t.openQar)}</span>
          <span className="aur-kpi-note">{t.open} findings to act on</span>
        </div>
        <div className="aur-kpi">
          <span className="aur-kpi-label">In recovery</span>
          <span className="aur-kpi-value">{qarShort(t.inRecoveryQar)}</span>
          <span className="aur-kpi-note">{t.inRecovery} with finance</span>
        </div>
        <div className="aur-kpi is-ok">
          <span className="aur-kpi-label">Recovered this year</span>
          <span className="aur-kpi-value">{qarShort(y.totalQar)}</span>
          <span className="aur-kpi-note">
            claims {qarShort(y.claimsQar)} · late charges {qarShort(y.lateChargesQar)} · here {qarShort(y.assuranceQar)}
          </span>
        </div>
        <div className="aur-kpi">
          <span className="aur-kpi-label">Recurring leakage</span>
          <span className="aur-kpi-value">{qarShort(t.recurringMonthlyQar)}</span>
          <span className="aur-kpi-note">a month until the tariffs are fixed</span>
        </div>
        <div className="aur-kpi">
          <span className="aur-kpi-label">By kind</span>
          <span className="aur-kpi-value ra-kinds">{qarShort(t.leakageQar)}</span>
          <span className="aur-kpi-note">
            leakage · {qarShort(t.overbillingQar)} overbilled · {qarShort(t.costQar)} avoidable cost
          </span>
        </div>
      </div>

      <ul className="ra-types" aria-label="Findings by type">
        {data.byType.map((x) => {
          const [dir, tone] = DIRECTION[x.direction] ?? ["", ""];
          return (
            <li key={x.type}>
              <button type="button" className={`ra-type ${type === x.type ? "is-on" : ""}`} aria-pressed={type === x.type} onClick={() => setType((v) => (v === x.type ? null : x.type))} disabled={!x.count && type !== x.type}>
                <span className="ra-type-label">{x.label}</span>
                <b>{qarShort(x.amountQar)}</b>
                <small>
                  {x.count} found{x.inRecovery ? ` · ${x.inRecovery} in recovery` : ""}
                  {x.recovered ? ` · ${x.recovered} recovered` : ""}
                </small>
                <span className={`aur-badge ${tone}`}>{dir}</span>
                <small className="aur-muted">{x.owner}</small>
              </button>
            </li>
          );
        })}
      </ul>
      {chosen ? (
        <p className="ra-rule">
          <TriangleAlert size={14} aria-hidden="true" /> <b>{chosen.label}:</b> {chosen.rule}
        </p>
      ) : null}

      <div className="ra-tools" role="search">
        <div className="ra-status" role="group" aria-label="Status">
          {STATUSES.map(([id, label]) => (
            <button key={id} type="button" aria-pressed={status === id} className={status === id ? "is-on" : undefined} onClick={() => setStatus(id)}>
              {label} <span>{countOf(id)}</span>
            </button>
          ))}
        </div>
        <label className="ra-search">
          <Search size={14} aria-hidden="true" />
          <input type="search" value={words} onChange={(e) => setWords(e.target.value)} placeholder="Find a client, invoice or service" aria-label="Find a client, invoice or service" />
        </label>
        <a className="aur-btn is-ghost is-small" href={nocApi.href("revenue/assurance/report")} target="_blank" rel="noreferrer">
          <Printer size={14} aria-hidden="true" /> The report
        </a>
        {onNavigate ? (
          <button type="button" className="aur-btn is-ghost is-small" onClick={() => onNavigate("guests", "billing")}>
            <Receipt size={14} aria-hidden="true" /> Billing in the CRM
          </button>
        ) : null}
      </div>

      {flash ? (
        <div className={`ra-flash ${flash.tone}`} role="status">
          <span>
            <b className="aur-mono">{flash.id}</b> {flash.text}
          </span>
          <button type="button" className="ra-flash-close" onClick={() => setFlash(null)} aria-label="Close the message">
            <X size={14} aria-hidden="true" />
          </button>
        </div>
      ) : null}

      {list.length ? (
        <>
          <ul className="ra-list">
            {list.slice(0, shown).map((f) => (
              <Finding key={f.id} f={f} open={open.has(f.id)} onToggle={() => toggle(f.id)} act={act} working={working === f.id} note={notes[f.id]} />
            ))}
          </ul>
          {list.length > shown ? (
            <button type="button" className="aur-btn is-ghost ra-more" onClick={() => setShown((n) => n + PAGE)}>
              Show {Math.min(PAGE, list.length - shown)} more of {list.length - shown}
            </button>
          ) : null}
        </>
      ) : (
        <div className="aur-empty">{data.findings.length ? "No finding matches these filters." : "Nothing found: every service is billed, on its tariff, and every credit and claim is in order."}</div>
      )}
      <p className="ra-foot aur-muted">
        Checked {dayText(data.at)} {timeText(data.at)} from QNBN's services, invoices, tickets, incidents, permits, claims and agreements. Recover puts a finding in recovery and Amira (SLA &amp; commercial) emails QNBN Finance its evidence; finance confirms the amount recovered.
      </p>
    </div>
  );
}
