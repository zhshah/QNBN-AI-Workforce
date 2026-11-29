import { useCallback, useEffect, useState } from "react";
import { Activity, BellRing, CircleAlert, CircleCheck, CircleX, Cloud, ExternalLink, Info, LoaderCircle, RefreshCw, ShieldCheck } from "lucide-react";
import { liveBus } from "../../../api.js";
import { can } from "../../access/accessStore.js";
import { clock, lasted, monitoringApi, STATES, when } from "../../monitoring/monitoringApi.js";
import "./monitoring-alerts.css";

// After these the board may stand differently: an incident, a save in Admin (here or in another console), a reconnect.
const EVENTS = ["system-health.updated", "settings.updated", "resync"];
const KIND = { open: "Alert", repeat: "Reminder", escalate: "Now critical", recovery: "Recovered", test: "Test", summary: "Daily summary" };
const CHANNEL = { email: "Email", teams: "Teams", sms: "SMS", whatsapp: "WhatsApp" };
const HEALTH = { Available: "is-ok", Degraded: "is-warn", Unavailable: "is-bad", Unknown: "is-off" };

function Chip({ state }) {
  const [tone, label] = STATES[state] ?? STATES.unknown;
  return <span className={`mon-chip ${tone}`}>{label}</span>;
}

/** One service: its state, since when, what the check saw, when it last looked and how fast the service answered. */
function Tile({ check }) {
  const [tone] = STATES[check.state] ?? STATES.unknown;
  return (
    <li className={`mon-tile ${tone}`}>
      <div className="mon-tile-head">
        <i className="mon-dot" aria-hidden="true" />
        <strong>{check.label}</strong>
        <Chip state={check.state} />
      </div>
      <p>{check.detail}</p>
      <small>
        {check.since && check.state !== "unknown" ? `Since ${when(check.since)}` : ""}
        {check.at ? ` · checked ${clock(check.at)}` : ""}
        {check.latencyMs != null ? ` · ${check.latencyMs} ms` : ""}
        {check.incident ? ` · ${check.incident.id}${check.incident.acknowledged ? " (acknowledged)" : ""}` : check.failures > 0 && check.state !== "off" ? ` · ${check.failures} failed in a row` : ""}
      </small>
    </li>
  );
}

function Board({ groups }) {
  return (
    <div className="mon-board">
      {groups.map((g) => (
        <section key={g.id} className="mon-group" aria-labelledby={`mon-g-${g.id}`}>
          <h4 id={`mon-g-${g.id}`}>
            <i className={`mon-dot ${(STATES[g.state] ?? STATES.unknown)[0]}`} aria-hidden="true" /> {g.label}
          </h4>
          <ul>
            {g.checks.map((c) => (
              <Tile key={c.id} check={c} />
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

function Delivery({ d }) {
  const Icon = d.ok ? CircleCheck : CircleX;
  return (
    <li className={d.ok ? "is-ok" : "is-bad"}>
      <Icon size={13} aria-hidden="true" />
      <span>
        <b>{d.channel ? CHANNEL[d.channel] : "Recipient"}</b> {d.to ? `→ ${d.to}` : ""}
        <small>
          {KIND[d.kind] ?? d.kind} · {d.rule} · {clock(d.at)} · {d.detail}
        </small>
      </span>
    </li>
  );
}

/** An open incident: what is wrong and since when, who was alerted, and Acknowledge (the reminders stop). */
function OpenIncident({ incident: i, onChanged }) {
  const [note, setNote] = useState("");
  const [working, setWorking] = useState(false);
  const [error, setError] = useState(null);
  const admin = can("*");
  async function acknowledge(event) {
    event.preventDefault();
    setWorking(true);
    setError(null);
    try {
      await monitoringApi.acknowledge(i.id, note.trim());
      setNote("");
      onChanged();
    } catch (e) {
      setError(e.message);
    } finally {
      setWorking(false);
    }
  }
  return (
    <article className={`mon-incident ${i.severity === "critical" ? "is-bad" : "is-warn"}`} aria-label={`${i.service}: ${i.severity}`}>
      <header>
        <span className={`mon-chip ${i.severity === "critical" ? "is-bad" : "is-warn"}`}>{i.severity === "critical" ? "Critical" : "Warning"}</span>
        <strong>{i.service}</strong>
        <small>
          {i.groupLabel} · since {when(i.since)} ({lasted(i.lastsMs)}) · {i.id}
        </small>
      </header>
      <p>{i.detail}</p>
      {i.firstDetail && i.firstDetail !== i.detail && <p className="mon-muted">First seen: {i.firstDetail}</p>}
      {i.acknowledged ? (
        <p className="mon-ack">
          <ShieldCheck size={14} aria-hidden="true" /> Acknowledged by {i.acknowledged.by} at {when(i.acknowledged.at)}
          {i.acknowledged.note ? `: “${i.acknowledged.note}”` : ""}. Reminders stop; the recovery is still told.
        </p>
      ) : (
        admin && (
          <form className="mon-ack-form" onSubmit={acknowledge}>
            <input value={note} maxLength={300} placeholder="A note for the others (optional): who is on it, what is being done" aria-label="Acknowledgement note" disabled={working} onChange={(e) => setNote(e.target.value)} />
            <button type="submit" className="btn-secondary" disabled={working}>
              {working ? <LoaderCircle size={14} className="spin" aria-hidden="true" /> : <ShieldCheck size={14} aria-hidden="true" />} Acknowledge
            </button>
          </form>
        )
      )}
      {error && (
        <div className="banner-error" role="alert">
          {error}
        </div>
      )}
      {i.alerts.length > 0 ? (
        <details className="mon-sent">
          <summary>
            {i.alerts.filter((a) => a.ok).length} of {i.alerts.length} alerts delivered{i.rules.length ? ` · ${i.rules.join(", ")}` : ""}
          </summary>
          <ul className="mon-deliveries">
            {i.alerts.map((d, n) => (
              <Delivery key={`${d.at}-${n}`} d={d} />
            ))}
          </ul>
        </details>
      ) : (
        <p className="mon-muted">No rule alerts anyone about it{i.severity === "warning" ? " (the rules may start from critical)" : ""}.</p>
      )}
    </article>
  );
}

function Recent({ incidents }) {
  if (!incidents.length) return <p className="mon-muted">No incident yet.</p>;
  return (
    <div className="mon-table-wrap">
      <table className="mon-table">
        <thead>
          <tr>
            <th>Service</th>
            <th>Severity</th>
            <th>Started</th>
            <th>Lasted</th>
            <th>Closed</th>
          </tr>
        </thead>
        <tbody>
          {incidents.map((i) => (
            <tr key={i.id} title={i.detail}>
              <td>
                <strong>{i.service}</strong>
                <small>{i.firstDetail}</small>
              </td>
              <td>
                <span className={`mon-chip ${i.severity === "critical" ? "is-bad" : "is-warn"}`}>{i.severity === "critical" ? "Critical" : "Warning"}</span>
              </td>
              <td>{when(i.since)}</td>
              <td>{lasted(i.lastsMs)}</td>
              <td>{i.status === "muted" ? "Muted" : `Recovered ${clock(i.recoveredAt)}`}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** The Azure resources watched: how they were found, and each one as Azure reports it. */
function AzureWatch({ azure }) {
  const d = azure.discovery ?? {};
  return (
    <section className="mon-section" aria-labelledby="mon-azure">
      <h3 id="mon-azure">
        <Cloud size={16} aria-hidden="true" /> Azure resources watched
      </h3>
      {!azure.watching ? (
        <p className="mon-muted">Not watched: turn on “Watch the app's Azure resources” below.</p>
      ) : (
        <>
          <p className="mon-muted">
            {d.at ? `Found ${when(d.at)} with ${d.via ?? "Azure"}` : "Not read from Azure yet"}
            {azure.groups.length ? ` · resource groups: ${azure.groups.map((g) => g.resourceGroup).join(", ")}` : ""}
            {d.note ? ` · ${d.note}` : ""}
          </p>
          {(d.error || azure.error) && (
            <p className="mon-warn">
              <CircleAlert size={14} aria-hidden="true" /> {d.error ?? azure.error}. The app's identity needs Monitoring Reader on its resource groups.
            </p>
          )}
          {azure.resources.length > 0 && (
            <div className="mon-table-wrap">
              <table className="mon-table">
                <thead>
                  <tr>
                    <th>Resource</th>
                    <th>Region</th>
                    <th>State</th>
                    <th>Resource Health</th>
                    <th>Alerts</th>
                    <th aria-label="Azure portal" />
                  </tr>
                </thead>
                <tbody>
                  {azure.resources.map((r) => (
                    <tr key={r.id}>
                      <td>
                        <strong>{r.name}</strong>
                        <small>
                          {r.type?.split("/").slice(1).join("/") || r.type}
                          {r.resourceGroup ? ` · ${r.resourceGroup}` : ""}
                          {r.plan ? ` · ${r.plan}` : ""}
                        </small>
                      </td>
                      <td>{r.region ?? "—"}</td>
                      <td>{r.state ? <span className={`mon-chip ${r.running === false ? "is-warn" : "is-ok"}`}>{r.state}</span> : "—"}</td>
                      <td title={r.healthSummary ?? undefined}>{r.health ? <span className={`mon-chip ${HEALTH[r.health] ?? "is-off"}`}>{r.health}</span> : "—"}</td>
                      <td>{r.firing ? <span className="mon-chip is-bad">{r.firing} firing</span> : "—"}</td>
                      <td>
                        <a href={r.portal} target="_blank" rel="noreferrer" className="mon-portal" title="Open in the Azure portal">
                          <ExternalLink size={12} aria-hidden="true" />
                        </a>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </section>
  );
}

/**
 * Admin › Monitoring & alerts, above its settings: every service of the platform by group as the last check saw it, the
 * open incidents (acknowledge), the recent ones, the alerts delivered and the Azure resources watched. Follows every
 * incident and save at once.
 */
export default function MonitoringPanel() {
  const [view, setView] = useState(null);
  const [error, setError] = useState(null);
  const [checking, setChecking] = useState(false);
  const load = useCallback(
    () =>
      monitoringApi.view().then(
        (next) => {
          setView(next);
          setError(null);
        },
        (e) => setError(e.message),
      ),
    [],
  );
  useEffect(() => {
    load();
    const poll = setInterval(load, 20_000);
    let timer = null;
    const again = (event) => {
      if (event.type === "settings.updated" && !String(event.detail?.id ?? "").startsWith("monitoring.")) return;
      clearTimeout(timer);
      timer = setTimeout(load, 300);
    };
    for (const type of EVENTS) liveBus.addEventListener(type, again);
    return () => {
      clearInterval(poll);
      clearTimeout(timer);
      for (const type of EVENTS) liveBus.removeEventListener(type, again);
    };
  }, [load]);

  async function checkNow() {
    setChecking(true);
    try {
      setView(await monitoringApi.checkNow());
      setError(null);
    } catch (e) {
      setError(e.message);
    } finally {
      setChecking(false);
    }
  }

  if (!view) return <div className="aur-muted">{error ? `Could not read the services' health: ${error}` : "Reading the services' health…"}</div>;
  const s = view.summary;
  const [tone] = STATES[s.state] ?? STATES.unknown;
  return (
    <div className="mon" data-raw>
      <section className={`mon-hero ${tone}`} aria-label="System health">
        <Activity size={22} aria-hidden="true" />
        <div>
          <h3>{s.label}</h3>
          <p>
            {view.at ? `Checked ${when(view.at)}` : "The first check runs a minute after the app starts"} · every {view.settings.intervalSeconds} s; an incident opens after {view.settings.failuresToOpen} failed checks in a row and closes after {view.settings.successesToClose} good ones.
          </p>
        </div>
        {can("*") && (
          <button type="button" className="btn-secondary" disabled={checking} onClick={checkNow}>
            {checking ? <LoaderCircle size={14} className="spin" aria-hidden="true" /> : <RefreshCw size={14} aria-hidden="true" />} Check now
          </button>
        )}
      </section>
      {error && (
        <div className="banner-error" role="alert">
          Could not read the services' health again: {error}
        </div>
      )}
      {view.alerts.note && (
        <p className="adm-note">
          <Info size={14} aria-hidden="true" /> <span>{view.alerts.note}</span>
        </p>
      )}
      <ul className="mon-channels" aria-label="Alert channels">
        {view.channels.map((c) => (
          <li key={c.key} className={c.ready ? "is-ok" : "is-off"} title={c.detail}>
            {c.ready ? <CircleCheck size={13} aria-hidden="true" /> : <CircleX size={13} aria-hidden="true" />}
            <b>{c.label}</b>
            <small>{c.detail}</small>
          </li>
        ))}
      </ul>

      {view.incidents.open.length > 0 && (
        <section className="mon-section" aria-labelledby="mon-open">
          <h3 id="mon-open">
            <BellRing size={16} aria-hidden="true" /> Open incidents
          </h3>
          <div className="mon-incidents">
            {view.incidents.open.map((i) => (
              <OpenIncident key={i.id} incident={i} onChanged={load} />
            ))}
          </div>
        </section>
      )}

      <section className="mon-section" aria-labelledby="mon-board">
        <h3 id="mon-board">
          <Activity size={16} aria-hidden="true" /> Every service
        </h3>
        <Board groups={view.groups} />
      </section>

      <section className="mon-section" aria-labelledby="mon-recent">
        <h3 id="mon-recent">Recent incidents</h3>
        <Recent incidents={view.incidents.recent} />
      </section>

      {view.deliveries.length > 0 && (
        <details className="mon-section mon-sent">
          <summary>The last {view.deliveries.length} alerts sent</summary>
          <ul className="mon-deliveries">
            {view.deliveries.map((d, n) => (
              <Delivery key={`${d.at}-${n}`} d={d} />
            ))}
          </ul>
        </details>
      )}

      <AzureWatch azure={view.azure} />
    </div>
  );
}
