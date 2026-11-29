import { useState } from "react";
import { ArrowRight, BatteryCharging, Check, ChevronDown, Cpu, DoorOpen, Gauge, Lock, Plug, RefreshCw, ShieldAlert, ShieldCheck, Sparkles, Thermometer, Users, Zap } from "lucide-react";
import { nocApi } from "../nocApi.js";
import { useNow } from "../../qnbn/qnbnKit.jsx";
import { WorkforcePanel } from "../workforce/WorkforcePanel.jsx";
import { fmt, Sev, since, STATE_LABEL, STATE_TONE, useNocView } from "./techKit.jsx";
import "./tech.css";

const DOMAINS = [
  ["all", "All"],
  ["cyber", "Cyber"],
  ["ot", "OT"],
  ["physical", "Physical"],
  ["plant", "Power & cooling"],
];
const STATUS_TONE = { new: "is-bad", active: "is-warn", acknowledged: "is-info", held: "is-warn", contained: "is-ok", closed: "is-muted" };
const NCSA = { due: ["is-warn", "NCSA report due"], "if-confirmed": ["is-muted", "NCSA if confirmed"], reporting: ["is-info", "Reporting to the NCSA"], reported: ["is-ok", "Reported to the NCSA"] };
const GENERATOR = { standby: "Standby", running: "Running", failed: "Failed to start" };
const minutes = (m) => (m == null ? "–" : m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60 ? `${m % 60} min` : ""}`.trim());

/** One alert: the incident, its entities and status, Contain and Acknowledge (each confirmed in place), and its details. */
function AlertItem({ a, now, onDone, onOpenWorkflow }) {
  const [open, setOpen] = useState(false);
  const [confirm, setConfirm] = useState(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const [message, setMessage] = useState(null);
  const act = async (kind) => {
    setBusy(true);
    setMessage(null);
    try {
      const r = await nocApi.post(`security/${encodeURIComponent(a.id)}/${kind}`, kind === "ack" ? { note } : {});
      if (kind === "contain") {
        const started = ["started", "joined"].includes(r.alarm?.status);
        setMessage({ tone: started ? "is-ok" : "is-warn", text: r.alarm?.reply ?? r.alarm?.statusText ?? "Containment requested", missionId: r.alarm?.missionId ?? null });
      } else setMessage({ tone: "is-ok", text: `Acknowledged${note.trim() ? `: ${note.trim()}` : ""}. The SOC and the patrol see that you have it.` });
      setConfirm(null);
      setNote("");
      onDone?.();
    } catch (e) {
      setMessage({ tone: "is-bad", text: e.message });
    } finally {
      setBusy(false);
    }
  };
  const ncsa = NCSA[a.ncsa?.state];
  const detailId = `sec-detail-${a.id}`;
  return (
    <li className={`sec-alert is-${a.severity} is-${a.status}`}>
      <div className="sec-alert-row">
        <Sev level={a.severity} label={a.severityLabel} />
        <div className="sec-alert-main">
          <div className="sec-alert-title">
            <span className="aur-mono sec-num" title={a.id}>{a.sentinel?.label ?? (a.domain === "plant" ? "BMS alarm" : a.id)}</span>
            <strong>{a.title}</strong>
          </div>
          <div className="sec-alert-meta">{[a.site?.name, a.product, `${fmt.when(a.at)} · ${since(a.at, now)}`].filter(Boolean).join(" · ")}</div>
          {a.entities?.length > 0 && (
            <div className="sec-entities">
              {a.entities.slice(0, 3).map((e) => (
                <span key={`${e.type}-${e.value}`} className="sec-entity" title={e.note || undefined}>
                  <em>{e.type}</em> {e.value}
                </span>
              ))}
            </div>
          )}
        </div>
        <div className="sec-alert-side">
          <span className={`aur-badge ${STATUS_TONE[a.status] ?? "is-muted"}`}>{a.statusLabel}</span>
          {ncsa && <span className={`aur-badge ${ncsa[0]}`}>{ncsa[1]}</span>}
        </div>
      </div>
      <div className="sec-alert-actions">
        {a.actions?.contain && (
          <button type="button" className="aur-btn is-small" disabled={busy} aria-expanded={confirm === "contain"} onClick={() => setConfirm(confirm === "contain" ? null : "contain")}>
            <Lock size={13} aria-hidden="true" /> Contain
          </button>
        )}
        {a.actions?.ack && (
          <button type="button" className="aur-btn is-ghost is-small" disabled={busy} aria-expanded={confirm === "ack"} onClick={() => setConfirm(confirm === "ack" ? null : "ack")}>
            <Check size={13} aria-hidden="true" /> Acknowledge
          </button>
        )}
        {a.missionId && onOpenWorkflow && (
          <button type="button" className="aur-btn is-ghost is-small" onClick={() => onOpenWorkflow(a.missionId)}>
            Mission {a.missionId} <ArrowRight size={13} aria-hidden="true" />
          </button>
        )}
        <button type="button" className="aur-btn is-ghost is-small sec-more" aria-expanded={open} aria-controls={detailId} onClick={() => setOpen(!open)}>
          {open ? "Less" : "Details"} <ChevronDown size={13} aria-hidden="true" className="tech-chev" />
        </button>
      </div>
      {confirm === "contain" && (
        <div className="sec-confirm" role="group" aria-label={`Contain ${a.sentinel?.label ?? a.id}`}>
          <p>
            <b>Start the NCSA runbook as you?</b> {a.waiting ?? "Sam contains it, confirms with the SOC shift lead and reports to the National CERT; you get the summary."}
          </p>
          {a.playbook?.length > 0 && (
            <ol>
              {a.playbook.map((s) => (
                <li key={s}>{s}</li>
              ))}
            </ol>
          )}
          <div className="aur-actions">
            <button type="button" className="aur-btn is-small is-danger" onClick={() => act("contain")} disabled={busy}>
              <ShieldAlert size={13} aria-hidden="true" /> {busy ? "Starting the runbook…" : "Contain now"}
            </button>
            <button type="button" className="aur-btn is-ghost is-small" onClick={() => setConfirm(null)} disabled={busy}>
              Cancel
            </button>
          </div>
        </div>
      )}
      {confirm === "ack" && (
        <div className="sec-confirm" role="group" aria-label={`Acknowledge ${a.sentinel?.label ?? a.id}`}>
          <label className="sec-note">
            <span>Note for the SOC (optional)</span>
            <input type="text" value={note} maxLength={200} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Calling the SOC shift lead now" />
          </label>
          <div className="aur-actions">
            <button type="button" className="aur-btn is-small" onClick={() => act("ack")} disabled={busy}>
              <Check size={13} aria-hidden="true" /> {busy ? "Saving…" : "Acknowledge"}
            </button>
            <button type="button" className="aur-btn is-ghost is-small" onClick={() => setConfirm(null)} disabled={busy}>
              Cancel
            </button>
          </div>
        </div>
      )}
      {message && (
        <p className={`sec-msg ${message.tone}`} role="status">
          {message.text}
          {message.missionId && onOpenWorkflow && (
            <button type="button" className="aur-btn is-ghost is-small" onClick={() => onOpenWorkflow(message.missionId)}>
              Open mission <ArrowRight size={13} aria-hidden="true" />
            </button>
          )}
        </p>
      )}
      {(a.missionId || message?.missionId) && (
        <div className="sec-workforce">
          <WorkforcePanel key={a.missionId ?? message.missionId} context={{ kind: "mission", id: a.missionId ?? message.missionId, label: `Contain: ${a.title}` }} onOpenWorkflow={onOpenWorkflow} title="AI workforce on this alert" compact limit={1} />
        </div>
      )}
      {open && (
        <div id={detailId} className="sec-detail">
          <p>{a.detail}</p>
          {a.open && a.decide && a.waiting && (
            <p className="sec-waiting">
              <b>Waiting for a decision:</b> {a.waiting}
            </p>
          )}
          {a.interim && (
            <p>
              <b>Interim containment:</b> {a.interim}
            </p>
          )}
          {a.outcome && (
            <p>
              <b>Outcome:</b> {a.outcome}
              {a.by ? ` · ${a.by}` : ""}
            </p>
          )}
          <div className="sec-detail-grid">
            {a.playbook?.length > 0 && (
              <div>
                <h4>Playbook</h4>
                <ol>
                  {a.playbook.map((s) => (
                    <li key={s}>{s}</li>
                  ))}
                </ol>
              </div>
            )}
            <div>
              <h4>Timeline</h4>
              <ul className="sec-timeline">
                {a.timeline.map((t) => (
                  <li key={`${t.at}-${t.label}`}>
                    <time>{fmt.when(t.at)}</time> {t.label}
                  </li>
                ))}
              </ul>
            </div>
          </div>
          {a.entities?.length > 3 && (
            <div className="sec-entities">
              {a.entities.slice(3).map((e) => (
                <span key={`${e.type}-${e.value}`} className="sec-entity" title={e.note || undefined}>
                  <em>{e.type}</em> {e.value}
                </span>
              ))}
            </div>
          )}
          {a.techniques?.length > 0 && (
            <div className="sec-mitre" aria-label="MITRE ATT&CK techniques">
              {a.techniques.map(([tid, name]) => (
                <span key={tid} className="aur-badge is-muted">
                  <span className="aur-mono">{tid}</span> {name}
                </span>
              ))}
            </div>
          )}
          {a.ncsa?.text && (
            <p className="sec-ncsa">
              <b>NCSA:</b> {a.ncsa.text}
            </p>
          )}
          <small className="aur-muted">
            {a.rule} · {a.product}
          </small>
        </div>
      )}
    </li>
  );
}

function AlertList({ alerts, scope, now, onDone, onOpenWorkflow, empty }) {
  const list = scope === "open" ? alerts.filter((a) => a.open) : alerts;
  if (!list.length) return <div className="aur-empty sec-empty">{empty(alerts.filter((a) => !a.open).length)}</div>;
  return (
    <ul className="sec-alerts">
      {list.map((a) => (
        <AlertItem key={a.id} a={a} now={now} onDone={onDone} onOpenWorkflow={onOpenWorkflow} />
      ))}
    </ul>
  );
}

/**
 * The NOC's Security tab: Microsoft Sentinel's cyber incidents (the NMS and its jump hosts, the RFTS servers, the GIS),
 * Defender for IoT's OT alerts (central office BMS controllers, RFTS test heads), central office access anomalies and
 * visitors, and the central offices' power and cooling. Contain starts the NCSA runbook as the person; Acknowledge
 * records who has it.
 */
export default function SecurityPanel({ onNavigate, onOpenWorkflow }) {
  const { data, error, loading, reload } = useNocView("security", { events: ["noc.security.updated", "network.updated", "qnbn.updated"], every: 30_000 });
  const [scope, setScope] = useState("open");
  const [domain, setDomain] = useState("all");
  const now = useNow(30_000);

  if (error && !data) return <div className="aur-empty">The security view could not be read: {error}</div>;
  if (!data) return <div className="aur-empty aur-scan">Reading Microsoft Sentinel, the central offices and the network twin…</div>;

  const s = data.summary;
  const show = (d) => domain === "all" || domain === d;
  const count = (d) => (d === "all" ? data.alerts : data.alerts.filter((a) => a.domain === d)).filter((a) => scope === "all" || a.open).length;
  const span = (wide) => (domain === "all" ? wide : "tech-col-12");
  return (
    <div className="aur-page sec-panel">
      <header className="aur-hero sec-hero">
        <div>
          <div className="aur-eyebrow">
            <span className="aur-pulse" style={{ "--pulse": s.waiting || s.plant ? "var(--bad)" : s.open ? "var(--warn)" : "var(--ok)" }} /> Security operations · Microsoft Sentinel · live
          </div>
          <h1>
            {s.open} open alert{s.open === 1 ? "" : "s"} · <span className="aur-gradient-text">{s.waiting} waiting for a decision</span>
          </h1>
          <p>Cyber and OT incidents in Microsoft Sentinel, central office access and the central offices' power and cooling. Contain starts the NCSA runbook as you: Sam contains it, the SOC shift lead confirms, the National CERT gets the report and you get the summary.</p>
        </div>
        <div className="aur-actions">
          <button type="button" className="aur-btn is-ghost" onClick={() => onNavigate?.("orchestrator")}>
            <Sparkles size={15} aria-hidden="true" /> Ask the AI Orchestrator
          </button>
          <button type="button" className="aur-btn is-ghost" onClick={reload} disabled={loading} aria-label="Refresh the security view">
            <RefreshCw size={15} aria-hidden="true" className={loading ? "tech-spin" : ""} />
          </button>
        </div>
      </header>

      <div className="aur-kpis tech-kpis">
        <div className={`aur-kpi ${s.bySeverity.high || s.bySeverity.critical ? "is-bad" : s.open ? "is-warn" : "is-ok"}`}>
          <span className="aur-kpi-label">Open alerts</span>
          <span className="aur-kpi-value">{s.open}</span>
          <span className="aur-kpi-note">
            {s.bySeverity.critical + s.bySeverity.high} high · {s.bySeverity.medium} medium · {s.bySeverity.low} low
          </span>
        </div>
        <div className={`aur-kpi ${s.waiting ? "is-warn" : "is-ok"}`}>
          <span className="aur-kpi-label">Waiting for a decision</span>
          <span className="aur-kpi-value">{s.waiting}</span>
          <span className="aur-kpi-note">Playbook ready, interim containment in place</span>
        </div>
        <div className="aur-kpi">
          <span className="aur-kpi-label">Sentinel incidents · 24 h</span>
          <span className="aur-kpi-value">{s.sentinel24h}</span>
          <span className="aur-kpi-note">
            {s.contained24h} contained · {s.closed24h} closed by the SOC
          </span>
        </div>
        <div className="aur-kpi is-ok">
          <span className="aur-kpi-label">Mean time to contain</span>
          <span className="aur-kpi-value">{s.mttcMin == null ? "–" : `${s.mttcMin} min`}</span>
          <span className="aur-kpi-note">{s.byPeople ? `${s.byPeople} contained by people · ${s.decisionMin} min to decide` : "Automation's interim containment first"}</span>
        </div>
        <div className={`aur-kpi ${s.ncsaDue ? "is-warn" : "is-ok"}`}>
          <span className="aur-kpi-label">NCSA reports due</span>
          <span className="aur-kpi-value">{s.ncsaDue}</span>
          <span className="aur-kpi-note">{s.ncsaReported} reported to the National CERT in 24 h</span>
        </div>
        <div className={`aur-kpi ${s.plant ? "is-bad" : "is-ok"}`}>
          <span className="aur-kpi-label">Central offices</span>
          <span className="aur-kpi-value">{s.plant ? `${s.plant} need attention` : "All normal"}</span>
          <span className="aur-kpi-note">
            {data.plant.filter((p) => p.mains).length} of {data.plant.length} on mains · {data.visitors.onSite.length} visit{data.visitors.onSite.length === 1 ? "" : "s"} on site
          </span>
        </div>
      </div>

      <div className="sec-filter">
        <div className="aur-tabs" role="tablist" aria-label="Which alerts">
          <button type="button" role="tab" aria-selected={scope === "open"} onClick={() => setScope("open")}>
            Open ({data.alerts.filter((a) => a.open).length})
          </button>
          <button type="button" role="tab" aria-selected={scope === "all"} onClick={() => setScope("all")}>
            Last 24 hours ({data.alerts.length})
          </button>
        </div>
        <div className="sec-chips" role="group" aria-label="Filter by domain">
          {DOMAINS.map(([id, label]) => (
            <button key={id} type="button" className={`sec-chip${domain === id ? " is-on" : ""}`} aria-pressed={domain === id} onClick={() => setDomain(id)}>
              {label} <b>{count(id)}</b>
            </button>
          ))}
        </div>
      </div>

      <div className="tech-grid">
        {show("cyber") && (
          <section className={`aur-card ${span("tech-col-7 tech-at-narrow-12")}`} aria-labelledby="sec-cyber-h">
            <div className="aur-card-head">
              <ShieldAlert size={17} aria-hidden="true" />
              <h2 id="sec-cyber-h">Cyber · Microsoft Sentinel</h2>
              <span className="aur-card-sub">NMS and jump hosts · RFTS servers · GIS · client portals</span>
            </div>
            <div className="aur-card-body">
              <AlertList alerts={data.cyber} scope={scope} now={now} onDone={reload} onOpenWorkflow={onOpenWorkflow} empty={(n) => `No open cyber alert. ${n} contained or closed by the SOC in the last 24 hours.`} />
            </div>
          </section>
        )}
        {show("ot") && (
          <section className={`aur-card ${span("tech-col-5 tech-at-narrow-12")}`} aria-labelledby="sec-ot-h">
            <div className="aur-card-head">
              <Cpu size={17} aria-hidden="true" />
              <h2 id="sec-ot-h">Operational technology · Defender for IoT</h2>
              <span className="aur-card-sub">BMS controllers · RFTS test heads</span>
            </div>
            <div className="aur-card-body">
              <AlertList alerts={data.ot} scope={scope} now={now} onDone={reload} onOpenWorkflow={onOpenWorkflow} empty={(n) => `No open OT alert. ${n} triaged by the SOC in the last 24 hours.`} />
            </div>
          </section>
        )}
        {show("physical") && (
          <section className={`aur-card ${span("tech-col-5 tech-at-narrow-12")}`} aria-labelledby="sec-phys-h">
            <div className="aur-card-head">
              <DoorOpen size={17} aria-hidden="true" />
              <h2 id="sec-phys-h">Central office access</h2>
              <span className="aur-card-sub">badges · CCTV analytics · visitors</span>
            </div>
            <div className="aur-card-body">
              <AlertList alerts={data.physical} scope={scope} now={now} onDone={reload} onOpenWorkflow={onOpenWorkflow} empty={(n) => `No open access anomaly. ${n} verified by the central office patrol in the last 24 hours.`} />
              <div className="sec-visits">
                <h3>
                  <Users size={14} aria-hidden="true" /> In the central offices now
                </h3>
                {data.visitors.onSite.length ? (
                  <ul>
                    {data.visitors.onSite.map((v) => (
                      <li key={v.id}>
                        <b>{v.siteName}</b> {v.client} · {v.visitors} visitor{v.visitors === 1 ? "" : "s"} · until {fmt.when(v.slotEndAt)} <span className="aur-mono">{v.id}</span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="aur-muted">No client visit on site.{data.visitors.later.length ? ` Later today: ${data.visitors.later.map((v) => `${v.client} at ${v.siteName} from ${fmt.when(v.slotStartAt)}`).join("; ")}.` : ""}</p>
                )}
              </div>
            </div>
          </section>
        )}
        {show("plant") && (
          <section className={`aur-card ${span("tech-col-7 tech-at-narrow-12")}`} aria-labelledby="sec-plant-h">
            <div className="aur-card-head">
              <Zap size={17} aria-hidden="true" />
              <h2 id="sec-plant-h">Central office power and cooling</h2>
              <span className="aur-card-sub">mains · generator · batteries · hall temperature (network twin)</span>
            </div>
            <div className="aur-card-body">
              <ul className="sec-plant-grid">
                {data.plant.map((p) => (
                  <li key={p.id} className={`sec-plant is-${p.status}`}>
                    <div className="sec-plant-head">
                      <strong>{p.name}</strong>
                      <span className={`aur-badge ${STATE_TONE[p.status] ?? "is-muted"}`}>{STATE_LABEL[p.status] ?? p.status}</span>
                    </div>
                    <div className="sec-plant-row">
                      <Plug size={13} aria-hidden="true" /> Mains <b>{p.mains ? "On" : "Failed"}</b>
                    </div>
                    <div className="sec-plant-row">
                      <Zap size={13} aria-hidden="true" /> Generator <b>{GENERATOR[p.generator] ?? p.generator}</b>
                    </div>
                    <div className="sec-plant-row">
                      <BatteryCharging size={13} aria-hidden="true" /> Batteries
                      <span className="tech-mini-bar" aria-hidden="true">
                        <span className={p.battery < 60 ? "is-bad" : p.battery < 90 ? "is-warn" : "is-ok"} style={{ width: `${Math.min(100, Math.max(3, Number(p.battery) || 0))}%` }} />
                      </span>
                      <b>{fmt.share(p.battery)}</b>
                    </div>
                    <div className="sec-plant-row">
                      <Thermometer size={13} aria-hidden="true" /> Hall <b>{fmt.temp(p.temperature)}</b>
                    </div>
                    {p.load != null && (
                      <div className="sec-plant-row">
                        <Gauge size={13} aria-hidden="true" /> Load <b>{fmt.share(p.load)}</b>
                      </div>
                    )}
                    {p.runtimeMin != null && <small className="sec-plant-note">About {minutes(p.runtimeMin)} left on batteries</small>}
                    {p.notes?.length > 0 && <small className="sec-plant-note">{p.notes.join(" · ")}</small>}
                    {p.incident?.missionId && onOpenWorkflow && (
                      <button type="button" className="aur-btn is-ghost is-small" onClick={() => onOpenWorkflow(p.incident.missionId)}>
                        Runbook mission <ArrowRight size={13} aria-hidden="true" />
                      </button>
                    )}
                  </li>
                ))}
              </ul>
              {data.plantAlerts.length > 0 && <AlertList alerts={data.plantAlerts} scope="all" now={now} onDone={reload} onOpenWorkflow={onOpenWorkflow} empty={() => ""} />}
            </div>
          </section>
        )}
        <section className="aur-card tech-col-12 sec-sources" aria-labelledby="sec-sources-h">
          <div className="aur-card-head">
            <ShieldCheck size={17} aria-hidden="true" />
            <h2 id="sec-sources-h">Feeding Microsoft Sentinel</h2>
            <span className="aur-card-sub">one incident queue for the management networks, the plant and the buildings · last 24 hours</span>
          </div>
          <div className="aur-card-body">
            <ul className="sec-source-list">
              {data.sources.map((x) => (
                <li key={x.id}>
                  <b>{x.alerts24h}</b>
                  <span>{x.name}</span>
                  <small>{x.detail}</small>
                </li>
              ))}
            </ul>
            <p className="sec-rule">
              <ShieldAlert size={14} aria-hidden="true" />
              <span>
                <b>NCSA duty.</b> {data.ncsa.rule} Runbook: “{data.ncsa.runbook}”.
              </span>
            </p>
          </div>
        </section>
      </div>
    </div>
  );
}
