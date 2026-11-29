// How the hotel's data flows: Dynamics 365 Customer Service is the system of record the AI agents read and write; the
// app streams its real-time events (with the CRM keys on them) to the Fabric Eventhouse; Link to Microsoft Fabric puts
// the CRM tables in OneLake, where both join on the same keys. Every number is measured live (GET /api/dataflow); what
// is not set up yet is shown as the recommended next step, never as done.
import { useCallback, useEffect, useState } from "react";
import { ArrowRight, Bot, CheckCircle2, CircleDashed, ExternalLink, LayoutDashboard, RefreshCw, TriangleAlert } from "lucide-react";
import { api } from "../../api.js";
import "./dataflow.css";

const REFRESH_MS = 10_000;
const WRITTEN = [
  ["case", "Cases registered"],
  ["task", "Tasks"],
  ["note", "Notes"],
  ["booking", "Booking updates"],
  ["phonecall", "Calls logged"],
  ["email", "Emails logged"],
  ["resolved", "Cases resolved"],
];
const n = (value) => (value ?? 0).toLocaleString("en-US");
const ago = (iso) => {
  if (!iso) return "not yet";
  const s = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 1000));
  return s < 60 ? `${s} s ago` : s < 3600 ? `${Math.round(s / 60)} min ago` : `${Math.round(s / 3600)} h ago`;
};
const host = (url) => (url ? new URL(url).host : null);

function Icon({ src }) {
  return <img className="df-logo" src={src} alt="" width={26} height={26} aria-hidden="true" />;
}

function State({ live, label }) {
  return <span className={`df-state ${live ? "is-live" : "is-next"}`}>{live ? <CheckCircle2 size={12} aria-hidden="true" /> : <CircleDashed size={12} aria-hidden="true" />} {label ?? (live ? "Live" : "Recommended next step")}</span>;
}

function Arrow({ label, sub, live = true, both = false }) {
  return (
    <div className={`df-arrow${live ? "" : " is-next"}`}>
      <span className="df-arrow-label">{label}</span>
      <span className="df-arrow-line" aria-hidden="true">
        {both && <i className="df-tip is-back" />}
        <i className="df-tip" />
      </span>
      {sub && <small>{sub}</small>}
    </div>
  );
}

export default function DataFlow() {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const load = useCallback(() => {
    api
      .dataflow()
      .then((value) => {
        setData(value);
        setError(null);
      })
      .catch((err) => setError(err.message));
  }, []);
  useEffect(() => {
    load();
    const timer = setInterval(load, REFRESH_MS);
    return () => clearInterval(timer);
  }, [load]);

  if (!data) return <div className="df df-loading">{error ? `The data flow could not be read: ${error}` : "Reading the data flow…"}</div>;
  const { crm, fabricLink: link, eventhouse: eh } = data;
  const counts = crm.written?.counts ?? {};
  const records = Object.entries(counts).filter(([kind]) => kind !== "ledger").reduce((sum, [, value]) => sum + value, 0);
  const linked = Boolean(link?.linked);
  const keysLive = Boolean(eh.crmKeys?.live);
  return (
    <div className="df">
      <header className="df-head">
        <div>
          <h2>How the data flows</h2>
          <p>Dynamics 365 is the system of record; Microsoft Fabric gets the CRM tables and the live events, on the same keys.</p>
        </div>
        <div className="df-legend">
          <State live label="Live now" />
          <State live={false} />
          <button type="button" className="df-refresh" onClick={load} title="Read again">
            <RefreshCw size={13} aria-hidden="true" /> {new Date(data.at).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", second: "2-digit" })}
          </button>
        </div>
      </header>

      <div className="df-grid">
        <section className="df-node is-agents">
          <h3>
            <span className="df-bot">
              <Bot size={18} aria-hidden="true" />
            </span>
            <span>
              <b>The AI agents</b>
              <small>Missions run by the agent team</small>
            </span>
          </h3>
          <dl className="df-facts">
            <div>
              <dt>Missions today</dt>
              <dd>{n(crm.missions.today)}</dd>
            </div>
            <div>
              <dt>With a case in the CRM</dt>
              <dd>{n(crm.missions.withCase)}</dd>
            </div>
            <div>
              <dt>Cases resolved</dt>
              <dd>{n(crm.missions.resolved)}</dd>
            </div>
            <div>
              <dt>Being recorded</dt>
              <dd>{n(crm.missions.pending)}</dd>
            </div>
          </dl>
          <p className="df-note">{crm.departments.length} department queues: {crm.departments.join(", ")}</p>
        </section>

        <Arrow both label="Read & write" sub={`Dataverse Web API · managed identity · reads every ${crm.reads.pollSeconds} s`} live={crm.connected} />

        <section className={`df-node is-crm${crm.connected ? "" : " is-off"}`}>
          <h3>
            <Icon src="/ms-icons/d365-customer-service.svg" />
            <span>
              <b>Dynamics 365 Customer Service</b>
              <small>System of record · Dataverse{crm.environment ? ` · ${host(crm.environment)}` : ""}</small>
            </span>
            <State live={crm.connected} label={crm.connected ? "Connected" : crm.reconnecting ? "Reconnecting" : crm.configured ? "Unreachable" : "Not connected"} />
          </h3>
          <div className="df-counters" aria-label="Records written to Dynamics 365 today">
            {WRITTEN.map(([kind, label]) => (
              <span key={kind}>
                <b>{n(counts[kind])}</b>
                <small>{label}</small>
              </span>
            ))}
          </div>
          <p className="df-note">
            {n(records)} records written today{counts.ledger ? ` · ${n(counts.ledger)} reservation-ledger rows` : ""} · last write {ago(crm.written?.lastAt)}
            {crm.setup ? ` · department queues ${crm.setup.departments}/${crm.setup.of}${crm.setup.bookingLookup ? " · case ↔ booking link" : ""}` : ""}
            {crm.testMode ? ` · test copy: ${crm.testMode.only.join(", ")} only` : ""}
          </p>
          {crm.error && (
            <p className={`df-warn${crm.reconnecting ? " is-calm" : ""}`}>
              {crm.reconnecting ? <RefreshCw size={12} aria-hidden="true" /> : <TriangleAlert size={12} aria-hidden="true" />} {crm.error}
              {crm.reconnecting ? ` · ${n(crm.waiting)} change${crm.waiting === 1 ? "" : "s"} waiting to sync` : ""}
            </p>
          )}
          <div className="df-links">
            {crm.casesUrl && (
              <a href={crm.casesUrl} target="_blank" rel="noreferrer">
                Mission cases <ExternalLink size={11} aria-hidden="true" />
              </a>
            )}
            {crm.dashboardUrl && (
              <a href={crm.dashboardUrl} target="_blank" rel="noreferrer">
                Hotel dashboard <ExternalLink size={11} aria-hidden="true" />
              </a>
            )}
          </div>
        </section>

        <Arrow label="Link to Microsoft Fabric" sub={linked ? "Dataverse shortcuts in OneLake · no copy" : "Not linked yet · see the steps below"} live={linked} />

        <section className={`df-node is-onelake${linked ? "" : " is-next"}`}>
          <h3>
            <Icon src="/ms-icons/fabric.svg" />
            <span>
              <b>OneLake · Dataverse Lakehouse</b>
              <small>CRM tables as Delta · SQL endpoint · Power BI</small>
            </span>
            <State live={linked} label={linked ? "Linked" : link?.checked ? "Not linked" : "Not checked"} />
          </h3>
          {linked ? (
            <ul className="df-list">
              {link.profiles.map((p) => (
                <li key={p.name}>
                  {p.name} · {p.active ? "active" : "inactive"}
                </li>
              ))}
            </ul>
          ) : crm.reconnecting && !link?.checked ? (
            <p className="df-note">Dynamics 365 is reconnecting: whether its tables are linked to Fabric is read once it answers again. Needs a Fabric capacity in {link?.region ?? "the environment's region"}.</p>
          ) : (
            <p className="df-note">
              Checked in Dataverse: {link?.checked ? (link.installed ? "no Fabric link profile yet." : "no Fabric or Synapse link in this environment.") : (link?.error ?? "Customer Service is not connected.")} Needs a Fabric capacity in {link?.region ?? "the environment's region"}.
            </p>
          )}
        </section>

        <section className="df-node is-events">
          <h3>
            <span className="df-bot">
              <Bot size={18} aria-hidden="true" />
            </span>
            <span>
              <b>The app's real-time events</b>
              <small>Missions, steps, CRM operations, calls, messages, IoT</small>
            </span>
          </h3>
        </section>

        <Arrow label="Streaming ingestion" sub={!eh.enabled ? "Fabric not connected" : keysLive ? "with CaseNumber · CaseId · BookingRef · Queue" : "CRM key columns: after a setup run"} live={eh.enabled} />

        <section className={`df-node is-eventhouse${eh.enabled ? "" : " is-off"}`}>
          <h3>
            <Icon src="/ms-icons/kql-database.svg" />
            <span>
              <b>Fabric Eventhouse{eh.database ? ` · ${eh.database}` : ""}</b>
              <small>Real-Time Intelligence · KQL</small>
            </span>
            <State live={eh.enabled} label={eh.enabled ? "Streaming" : "Not connected"} />
          </h3>
          <div className="df-counters is-small">
            <span>
              <b>{n(eh.today?.rows)}</b>
              <small>Events today</small>
            </span>
            <span>
              <b>{n((eh.today?.byTable?.MissionEvents ?? 0) + (eh.today?.byTable?.Missions ?? 0))}</b>
              <small>Mission rows</small>
            </span>
            <span>
              <b>{ago(eh.lastAt)}</b>
              <small>Last ingest</small>
            </span>
          </div>
          <p className="df-note">
            {!eh.enabled ? (
              "Microsoft Fabric is not connected to this app: nothing is streamed."
            ) : (
              <>
                CRM keys on Missions & MissionEvents: {keysLive ? "live" : eh.crmKeys?.known ? <>add them with <code>{eh.crmKeys.setup}</code> (admin)</> : "checking the tables…"}
                {eh.errors ? ` · ${n(eh.errors)} retried ingest errors` : ""}
              </>
            )}
          </p>
        </section>

        <Arrow label="KQL" sub="queries, charts, alerts" live={eh.enabled} />

        <section className="df-node is-insight">
          <h3>
            <span className="df-bot">
              <LayoutDashboard size={18} aria-hidden="true" />
            </span>
            <span>
              <b>Real-Time Dashboard · AI assistant</b>
              <small>Hotel today · Executive overview · plain-word questions answered with KQL</small>
            </span>
          </h3>
          <div className="df-links">
            {eh.links?.dashboard && (
              <a href={eh.links.dashboard} target="_blank" rel="noreferrer">
                Real-Time Dashboard <ExternalLink size={11} aria-hidden="true" />
              </a>
            )}
            {eh.links?.queryset && (
              <a href={eh.links.queryset} target="_blank" rel="noreferrer">
                KQL queryset <ExternalLink size={11} aria-hidden="true" />
              </a>
            )}
          </div>
        </section>
      </div>

      <section className={`df-panel df-link${linked ? "" : " is-next"}`}>
        <h4>
          {linked ? <CheckCircle2 size={14} aria-hidden="true" /> : <ArrowRight size={14} aria-hidden="true" />} {linked ? "Link to Microsoft Fabric is set up" : "Next step: link Dynamics 365 to Microsoft Fabric"}
          <a className="df-doc" href={link.docs} target="_blank" rel="noreferrer">
            Microsoft Learn <ExternalLink size={11} aria-hidden="true" />
          </a>
        </h4>
        {!linked && (
          <details className="df-more">
            <summary>Set-up steps (Power Platform admin)</summary>
            <ol className="df-steps">
              {link.steps.map((step) => (
                <li key={step}>{step}</li>
              ))}
            </ol>
          </details>
        )}
      </section>
    </div>
  );
}
