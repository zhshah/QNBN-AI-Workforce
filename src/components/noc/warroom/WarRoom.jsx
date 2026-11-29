import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Bot, Cable, CirclePause, ExternalLink, FileText, Landmark, LoaderCircle, MapPinned, Receipt, Send, ShieldCheck, Siren, Sparkles, TriangleAlert, Workflow, X, Zap } from "lucide-react";
import { api, useLive } from "../../../api.js";
import MapSnippet from "../../visuals/MapSnippet.jsx";
import { focusLiveOps } from "../../network/focus.js";
import { num, qar, useNow } from "../../qnbn/qnbnKit.jsx";
import { nocApi } from "../nocApi.js";
import { WorkforcePanel } from "../workforce/WorkforcePanel.jsx";
import { AlarmEvidence, CommsPanel, CreditPanel, creditsAt, CrewsPanel, EventsPanel, ImpactPanel, LocatePanel, PermitPanel, SplicePanel, StageTimeline } from "./panels.jsx";
import { clock, day, dur, repAt, timer, toMs, when } from "./warroomKit.jsx";
import "../../visuals/visuals.css";
import "./warroom.css";

const MIN = 60_000;
const SEV_TONE = { P1: "is-bad", P2: "is-warn", P3: "is-info" };
const KIND_ICON = { cut: Cable, power: Zap, dig: TriangleAlert, water: TriangleAlert, degrade: TriangleAlert };
const path = (id, tail = "") => `warroom/${encodeURIComponent(id)}${tail}`;

/** Opens a tab now (so the browser allows it) and sends it to the document once the server has it ready. */
async function openWhenReady(work) {
  const tab = window.open("about:blank", "_blank");
  try {
    const href = await work();
    if (href && tab) tab.location.href = href;
    else tab?.close();
    return href;
  } catch (error) {
    tab?.close();
    throw error;
  }
}

/** The incidents open now with their live timers, the latest restored, and the button to rehearse a cut. */
function IncidentStrip({ list, selected, onSelect, onRehearse, rehearsing, now }) {
  const active = list.active ?? [];
  const recent = (list.recent ?? []).slice(0, active.length ? 2 : 4);
  return (
    <nav className="wr-strip" aria-label="Major incidents">
      {active.map((r) => {
        const Icon = KIND_ICON[r.kind] ?? Siren;
        const rep = repAt(r.clock, list.fetchedAt, now);
        return (
          <button key={r.id} type="button" className={`wr-chip is-active${selected === r.id ? " is-selected" : ""}`} aria-pressed={selected === r.id} onClick={() => onSelect(r.id)}>
            <span className={`aur-badge ${SEV_TONE[r.severity] ?? ""}`}>{r.severity}</span>
            <Icon size={14} aria-hidden="true" />
            <span className="wr-chip-text">
              <strong>{r.title}</strong>
              <small>
                {r.stage?.label ?? "—"}
                {r.autopilot?.on ? " · agents running" : ""}
              </small>
            </span>
            <span className="wr-chip-timer aur-mono">{timer(rep - toMs(r.openedAt))}</span>
          </button>
        );
      })}
      {recent.map((r) => (
        <button key={r.id} type="button" className={`wr-chip is-past${selected === r.id ? " is-selected" : ""}`} aria-pressed={selected === r.id} onClick={() => onSelect(r.id)}>
          <ShieldCheck size={14} aria-hidden="true" />
          <span className="wr-chip-text">
            <strong>{r.title}</strong>
            <small>
              restored {day(r.restoredAt)} {clock(r.restoredAt)}
              {r.rfo?.sentAt ? " · RFO sent" : ""}
            </small>
          </span>
        </button>
      ))}
      <button type="button" className={`aur-btn is-ghost is-small wr-rehearse${rehearsing ? " is-open" : ""}`} aria-expanded={rehearsing} onClick={onRehearse}>
        <Sparkles size={14} aria-hidden="true" /> Rehearse a cut
      </button>
    </nav>
  );
}

/** Three realistic cuts to simulate on the network twin, each telling a different story. */
function QuickCuts({ quick, onSimulate, busy, onClose = null }) {
  return (
    <section className="wr-quick" aria-labelledby="wr-quick-h">
      <div className="wr-quick-head">
        <h3 id="wr-quick-h">Rehearse a realistic cut</h3>
        <span className="aur-muted">The cut happens on the network twin: the RFTS alarm raises the incident, the runbook starts and this war room opens.</span>
        {onClose && (
          <button type="button" className="wr-icon-btn" onClick={onClose} aria-label="Close">
            <X size={15} aria-hidden="true" />
          </button>
        )}
      </div>
      <div className="wr-quick-grid">
        {quick.map((q) => (
          <article key={q.target} className="aur-card wr-quick-card">
            <span className="aur-eyebrow">
              <Cable size={13} aria-hidden="true" /> {q.title}
            </span>
            <strong>
              {q.target} at {q.at} km
            </strong>
            <small>{q.cable}</small>
            <p>{q.detail}</p>
            <div className="wr-quick-tags">
              <span className="aur-badge is-bad">{q.down} without a diverse route</span>
              {q.rerouted > 0 && <span className="aur-badge is-warn">{q.rerouted} protected</span>}
              {q.critical > 0 && <span className="aur-badge">{q.critical} critical</span>}
              {q.permit && <span className="aur-badge is-info">permit {q.permit.id}</span>}
            </div>
            <button type="button" className="aur-btn is-danger" onClick={() => onSimulate(q)} disabled={Boolean(busy)} aria-label={`Simulate a fibre cut on ${q.target} at ${q.at} km`}>
              {busy === `sim:${q.target}` ? <LoaderCircle size={14} className="wr-spin" aria-hidden="true" /> : <Cable size={14} aria-hidden="true" />} Cut {q.target}
            </button>
          </article>
        ))}
      </div>
    </section>
  );
}

/** No major incident open: the quick cuts and the latest major incidents with their reports. */
function EmptyState({ list, onSimulate, onSelect, busy }) {
  return (
    <div className="wr-empty">
      <div className="aur-card wr-calm">
        <ShieldCheck size={26} aria-hidden="true" />
        <div>
          <strong>No major incident open</strong>
          <span>Every cable is lit and every protected circuit on its primary path. When the RFTS sees a break, the war room opens here by itself.</span>
        </div>
      </div>
      {list.quick?.length > 0 && <QuickCuts quick={list.quick} onSimulate={onSimulate} busy={busy} />}
      {list.recent?.length > 0 && (
        <section className="aur-card wr-card" aria-labelledby="wr-recent-h">
          <header className="aur-card-head">
            <FileText size={16} aria-hidden="true" />
            <h3 id="wr-recent-h">Latest major incidents</h3>
            <span className="aur-card-sub">with their reason-for-outage reports</span>
          </header>
          <ul className="wr-recent">
            {list.recent.map((r) => (
              <li key={r.id}>
                <button type="button" className="wr-recent-open" onClick={() => onSelect(r.id)}>
                  <strong>{r.title}</strong>
                  <small>
                    {r.mi ?? r.id} · restored {when(r.restoredAt)}
                    {r.durationMin != null || r.elapsedMin != null ? ` · ${dur(r.durationMin ?? r.elapsedMin)}` : ""}
                    {r.cause ? ` · ${r.cause}` : ""}
                  </small>
                </button>
                <span className={`aur-badge ${(r.creditsQar ?? r.credits?.now) ? "is-bad" : "is-ok"}`}>{qar(r.creditsQar ?? r.credits?.now ?? 0)} credits</span>
                {r.rfo?.href && (
                  <a className="aur-btn is-ghost is-small" href={r.rfo.href} target="_blank" rel="noopener noreferrer">
                    {r.rfo.number} <ExternalLink size={12} aria-hidden="true" />
                  </a>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

/** A past major incident from QNBN's records (no war room of its own): what happened and its report. */
function HistoryCard({ item }) {
  return (
    <section className="aur-card wr-card wr-history">
      <header className="aur-card-head">
        <ShieldCheck size={16} aria-hidden="true" />
        <h3>{item.title}</h3>
        <span className="aur-card-sub">{item.mi} · from QNBN's records</span>
      </header>
      <div className="aur-card-body">
        <dl className="wr-facts">
          <dt>Opened</dt>
          <dd>{when(item.openedAt)}</dd>
          <dt>Restored</dt>
          <dd>
            {when(item.restoredAt)}
            {item.durationMin != null ? ` · ${dur(item.durationMin)}` : ""}
          </dd>
          {item.cause && (
            <>
              <dt>Cause</dt>
              <dd>
                {item.cause}
                {item.permit ? ` · permit ${item.permit}` : ""}
              </dd>
            </>
          )}
          <dt>Impact</dt>
          <dd>
            {item.servicesDown != null ? `${num(item.servicesDown)} services down` : "—"}
            {item.clients != null ? ` · ${num(item.clients)} clients` : ""}
          </dd>
          <dt>Service credits</dt>
          <dd>{qar(item.creditsQar)}</dd>
        </dl>
        <a className="aur-btn" href={item.rfo.href} target="_blank" rel="noopener noreferrer">
          <FileText size={14} aria-hidden="true" /> Reason-for-outage report {item.rfo.number}
        </a>
      </div>
    </section>
  );
}

function Kpi({ label, value, note, tone = "" }) {
  return (
    <div className={`aur-kpi wr-kpi ${tone}`}>
      <span className="aur-kpi-label">{label}</span>
      <span className="aur-kpi-value">{value}</span>
      {note && <span className="aur-kpi-note">{note}</span>}
    </div>
  );
}

/** One major incident's war room. */
function Room({ view, fetchedAt, now, busy, act, onNavigate, onOpenWorkflow, renderOtdr, renderAlarms }) {
  const rep = view.status === "active" ? repAt(view.clock, fetchedAt, now) : toMs(view.restoredAt);
  const active = view.status === "active";
  const auto = Boolean(view.autopilot?.on);
  const t = view.impact.totals;
  const eta = toMs(view.eta);
  const credits = view.credits;
  const nextUpdate = toMs(view.comms.nextUpdateAt);
  const liveTarget = view.map?.open ?? (view.segmentId ? `segment:${view.segmentId}` : view.site?.id ? `site:${view.site.id}` : "network");
  const incident = useMemo(() => ({ id: view.id, kind: view.kind, target: view.target, segmentId: view.segmentId, km: view.km, status: view.status, title: view.title }), [view.id, view.kind, view.target, view.segmentId, view.km, view.status, view.title]);
  const id = view.id;
  const lifeSafety = view.impact.groups.find((g) => g.key === "life-safety")?.circuits.length ?? 0;
  const rfoSent = Boolean(view.rfo?.sentAt);
  const finalSent = view.comms.updates.some((u) => u.final && u.channel === "email");

  const toggleAuto = () => act("auto", () => nocApi.post(path(id, "/autopilot"), { on: !auto }), auto ? "You have the restoration back: the clock runs in real time again." : "The agents run the restoration now, stage by stage, on QNBN's runbook.");
  const advance = () => act("stage", () => nocApi.post(path(id, "/stage"), {}), (v) => `Recorded: ${v.stages.filter((s) => s.at).at(-1)?.label ?? "the stage"}.`);
  const sendUpdate = () => act("update", () => nocApi.post(path(id, "/update")), (r) => `${r.update.final ? "Restoration notice" : `Update ${r.update.n}`} emailed to ${r.update.clients.length} clients, the same facts to each.`);
  const notifyCra = () => act("cra", () => nocApi.post(path(id, "/cra")), (r) => `The CRA is notified (reference ${r.notice.reference}).`);
  const report = () =>
    act("rfo", () => openWhenReady(async () => (view.status === "restored" && !view.rfo ? (await nocApi.post(path(id, "/rfo"))).href : nocApi.href(path(id, "/rfo")))), view.status === "restored" && !view.rfo ? "The reason-for-outage report is ready for the duty NOC manager's sign-off." : null);
  const sendReport = () => act("rfo-send", () => nocApi.post(path(id, "/rfo/send")), (r) => `${r.rfo.number} sent to ${r.rfo.recipients?.length ?? t.clients} clients, signed off by ${r.rfo.approvedBy ?? "the duty NOC manager"}.`);
  const claim = () =>
    act("claim", () => openWhenReady(async () => (view.status !== "active" && !view.claim ? (await nocApi.post(path(id, "/claim"))).href : nocApi.href(path(id, "/claim")))), view.status !== "active" && !view.claim ? "Damage claim raised against the contractor: Basel sends it with the evidence." : null);

  return (
    <div className="wr-room">
      <section className={`aur-card wr-head is-${view.status}${auto ? " is-auto" : ""}`} aria-labelledby="wr-title">
        <div className="wr-head-main">
          <span className="aur-eyebrow">
            <Siren size={13} aria-hidden="true" /> {view.severity} {view.severity === "P1" ? "major incident" : "incident"} · {view.mi ?? view.id}
            {view.mi && view.mi !== view.id ? ` · ${view.id}` : ""}
          </span>
          <h2 id="wr-title">{view.title}</h2>
          <p className="wr-head-sub">
            {view.segment ? `${view.segment.fromName} → ${view.segment.toName} · ${view.segment.fibres}-fibre ${view.segment.tier}` : view.site?.name}
            {view.road ? ` · ${view.road}` : ""} · detected {when(view.openedAt)}
            {view.facts?.permit ? ` · dig permit ${view.facts.permit.id} (${view.facts.contractor})` : ""}
          </p>
        </div>
        <div className="wr-head-clock">
          {active ? (
            <>
              <span className="wr-elapsed aur-mono" aria-label={`${dur((rep - toMs(view.openedAt)) / MIN)} since detection`}>
                {timer(rep - toMs(view.openedAt))}
              </span>
              <small>
                since detection · {clock(rep)} {view.clock.accelerated ? <span className="aur-badge is-ai">agents' clock ×{view.clock.speed}</span> : "Doha"}
              </small>
              {eta != null && (
                <span className="wr-eta">
                  Restoration ≈ <strong>{clock(eta)}</strong> · in {dur((eta - rep) / MIN)}
                </span>
              )}
            </>
          ) : (
            <>
              <span className="wr-elapsed is-done aur-mono">{dur(view.elapsedMin)}</span>
              <small>
                restored {when(view.restoredAt)}
                {view.status === "closed" ? " · closed" : ""}
              </small>
              <span className="wr-eta">{rfoSent ? `${view.rfo.number} sent ${when(view.rfo.sentAt)}` : view.rfo ? `${view.rfo.number} ready for sign-off` : "Outage report to prepare"}</span>
            </>
          )}
        </div>
        <div className="wr-head-actions" role="group" aria-label="Incident actions">
          {active && (
            <button type="button" className={`wr-auto${auto ? " is-on" : ""}`} aria-pressed={auto} onClick={toggleAuto} disabled={busy === "auto"}>
              {busy === "auto" ? <LoaderCircle size={16} className="wr-spin" aria-hidden="true" /> : auto ? <CirclePause size={16} aria-hidden="true" /> : <Bot size={16} aria-hidden="true" />}
              <span>
                <strong>{auto ? "Agents running it" : "Let the agents run it"}</strong>
                <small>{auto ? "take it back" : "QNBN's runbook, end to end"}</small>
              </span>
            </button>
          )}
          {view.status !== "closed" && view.comms.needed !== false && !finalSent && (
            <button type="button" className="aur-btn is-ghost" onClick={sendUpdate} disabled={Boolean(busy)}>
              <Send size={14} aria-hidden="true" /> {active ? "Send update now" : "Restoration notice"}
            </button>
          )}
          {view.status !== "closed" && (
            <button type="button" className="aur-btn is-ghost" onClick={notifyCra} disabled={Boolean(busy)}>
              <Landmark size={14} aria-hidden="true" /> {view.comms.cra.length ? "Update the CRA" : "Notify the CRA"}
            </button>
          )}
          <button type="button" className="aur-btn is-ghost" onClick={report} disabled={Boolean(busy)} aria-label={active ? "Open the outage report (draft until the restoration)" : "Open the reason-for-outage report"}>
            <FileText size={14} aria-hidden="true" /> Outage report
          </button>
          {view.status === "restored" && (
            <button type="button" className="aur-btn" onClick={sendReport} disabled={Boolean(busy)}>
              <Send size={14} aria-hidden="true" /> Send the report
            </button>
          )}
          {view.kind === "cut" && (
            <button type="button" className="aur-btn is-ghost" onClick={claim} disabled={Boolean(busy)} aria-label={active ? "Open the damage claim (draft until the restoration)" : view.claim ? `Open damage claim ${view.claim.id}` : "Raise the damage claim"}>
              <Receipt size={14} aria-hidden="true" /> {view.claim ? `Claim ${view.claim.id}` : "Damage claim"}
            </button>
          )}
          <button type="button" className="aur-btn is-ghost" onClick={() => focusLiveOps(liveTarget, onNavigate)}>
            <MapPinned size={14} aria-hidden="true" /> Open in Live Operations
          </button>
          {view.mission?.id && onOpenWorkflow && (
            <button type="button" className="aur-btn is-ghost" onClick={() => onOpenWorkflow(view.mission.id)}>
              <Workflow size={14} aria-hidden="true" /> Mission {view.mission.id}
            </button>
          )}
        </div>
        <ol className="wr-ribbon" aria-label="Stages">
          {view.stages.map((s) => (
            <li key={s.key} className={`is-${s.state}${s.late ? " is-late" : ""}`} title={`${s.label}${s.at ? ` · ${clock(s.at)}` : ""}`}>
              <span>{s.label}</span>
            </li>
          ))}
        </ol>
      </section>

      <div className="aur-kpis wr-kpis">
        <Kpi label="Circuits down" value={num(t.down)} note={`${t.wasDown} went down · ${t.rerouted + (t.spliced ?? 0)} on diverse route${t.restored ? ` · ${t.restored} back` : ""}`} tone={t.down ? "is-bad" : "is-ok"} />
        <Kpi label="Clients affected" value={num(t.clients)} note={lifeSafety ? `${lifeSafety} life-safety circuits` : "no life-safety circuit"} tone={t.clients ? "is-warn" : ""} />
        <Kpi label="5G sites off air" value={num(view.impact.cells.offAir)} note={`${num(view.impact.cells.rerouted)} on their diverse route`} tone={view.impact.cells.offAir ? "is-bad" : ""} />
        <Kpi label="Homes affected" value={num(view.impact.homes || view.peak?.homes || 0)} note={view.impact.homes ? "fibre to the home, behind the break" : view.peak?.homes ? "at the worst moment" : "none"} />
        <Kpi label="Service credits now" value={qar(creditsAt(view, rep))} note={active ? `${qar(credits.atEta)} at the ETA · cap ${qar(credits.cap, true)}` : `cap ${qar(credits.cap, true)}`} tone={creditsAt(view, rep) ? "is-bad" : "is-ok"} />
        <Kpi
          label="Next client update"
          value={active && nextUpdate != null ? (nextUpdate - rep >= 0 ? timer(nextUpdate - rep) : "overdue") : "—"}
          note={view.comms.needed ? `every ${view.comms.everyMin} min · ${view.comms.updates.length} sent` : "no notice needed"}
          tone={active && nextUpdate != null && nextUpdate < rep ? "is-bad" : ""}
        />
      </div>

      <div className="wr-slot wr-workforce">
        <WorkforcePanel key={view.id} context={{ kind: "incident", id: view.id, label: view.title }} playbook={active ? { id: "noc.triage", args: { incident: view.id, title: view.title, minutes: 1440 }, label: "Let Yousef triage" } : null} onOpenWorkflow={onOpenWorkflow} title="AI workforce on this incident" compact limit={3} />
      </div>

      <div className="wr-grid">
        <div className="wr-col">
          <StageTimeline view={view} rep={rep} onAdvance={active ? advance : null} busy={Boolean(busy)} />
          <CreditPanel view={view} rep={rep} />
        </div>
        <div className="wr-col">
          <ImpactPanel view={view} />
          <SplicePanel view={view} rep={rep} />
          <CrewsPanel view={view} rep={rep} />
        </div>
      </div>

      <div className="wr-grid is-flip">
        <div className="wr-col">
          {view.map && (
            <section className="aur-card wr-card wr-map" aria-label="Map">
              <MapSnippet v={view.map} onOpen={(target) => focusLiveOps(target, onNavigate)} />
            </section>
          )}
          <PermitPanel view={view} />
        </div>
        <div className="wr-col">
          <CommsPanel view={view} rep={rep} onSend={view.comms.needed !== false && !finalSent ? sendUpdate : null} onCra={notifyCra} busy={busy} />
        </div>
      </div>

      {view.segmentId && (renderOtdr ? <div className="wr-slot">{renderOtdr(incident)}</div> : <LocatePanel view={view} />)}

      <div className="wr-grid">
        <div className="wr-col">
          <EventsPanel view={view} />
        </div>
        <div className="wr-col">
          {(view.evidence?.alarms || renderAlarms) && (
            <section className="aur-card wr-card wr-alarms" aria-labelledby="wr-alarms-h">
              <header className="aur-card-head">
                <Siren size={16} aria-hidden="true" />
                <h3 id="wr-alarms-h">The alarm storm, correlated</h3>
                <span className="aur-card-sub">{view.evidence?.alarms?.compression ?? "every source, one root cause"}</span>
              </header>
              <div className="aur-card-body">
                <AlarmEvidence alarms={view.evidence?.alarms} />
                {renderAlarms && <div className="wr-slot">{renderAlarms(incident)}</div>}
              </div>
            </section>
          )}
        </div>
      </div>
    </div>
  );
}

/**
 * The NOC's "Incidents & war room" tab: every major incident open now with its live timer; the war room of the one
 * chosen (QNBN's runbook stage by stage, the impact by restoration priority, splicing, crews, the service credits at
 * stake, the client updates, the CRA and Ashghal over A2A, the map); "Let the agents run it"; the reason-for-outage
 * report and the damage claim. With nothing open: realistic cuts to rehearse and the latest incidents' reports.
 * `renderOtdr(incident)` and `renderAlarms(incident)` place the fibre-monitoring and alarm panels when given.
 */
export default function WarRoom({ onNavigate, onOpenWorkflow, renderOtdr = null, renderAlarms = null }) {
  const [list, setList] = useState(null);
  const [listError, setListError] = useState(null);
  const [selected, setSelected] = useState(null);
  const [room, setRoom] = useState(null);
  const [roomError, setRoomError] = useState(null);
  const [busy, setBusy] = useState(null);
  const [flash, setFlash] = useState(null);
  const [rehearse, setRehearse] = useState(false);
  const now = useNow(1000);
  const seq = useRef(0);
  const selectedRef = useRef(null);
  const chosen = useRef(false);
  const pending = useRef(null);
  selectedRef.current = selected;

  const loadList = useCallback(async () => {
    try {
      const data = await nocApi.get("warroom");
      setList({ ...data, fetchedAt: Date.now() });
      setListError(null);
      return data;
    } catch (error) {
      setListError(error.message);
      return null;
    }
  }, []);

  const loadRoom = useCallback(async (id) => {
    if (!id) return;
    const n = ++seq.current;
    try {
      const view = await nocApi.get(path(id));
      if (n === seq.current && selectedRef.current === id) {
        setRoom({ view, fetchedAt: Date.now() });
        setRoomError(null);
      }
    } catch (error) {
      if (n === seq.current && selectedRef.current === id) setRoomError(error);
    }
  }, []);

  const refresh = useCallback(() => {
    clearTimeout(pending.current);
    pending.current = setTimeout(() => {
      loadList();
      if (selectedRef.current) loadRoom(selectedRef.current);
    }, 250);
  }, [loadList, loadRoom]);

  useLive("noc.warroom.updated", refresh);
  useLive("network.updated", refresh);
  useEffect(() => {
    loadList();
    const t = setInterval(refresh, 10_000);
    return () => {
      clearInterval(t);
      clearTimeout(pending.current);
    };
  }, [loadList, refresh]);

  // The first incident open is shown until someone chooses; a new one opens by itself when none is shown.
  useEffect(() => {
    if (!list) return;
    const ids = new Set([...(list.active ?? []), ...(list.recent ?? [])].map((r) => r.id));
    if ((!selected || (!chosen.current && !list.active.some((r) => r.id === selected))) && list.active.length) setSelected(list.active[0].id);
    else if (selected && !ids.has(selected) && !chosen.current) setSelected(null);
  }, [list, selected]);

  useEffect(() => {
    setRoom(null);
    setRoomError(null);
    if (selected) loadRoom(selected);
  }, [selected, loadRoom]);

  useEffect(() => {
    if (!flash) return undefined;
    const t = setTimeout(() => setFlash(null), flash.tone === "bad" ? 9000 : 6000);
    return () => clearTimeout(t);
  }, [flash]);

  const select = (id) => {
    chosen.current = true;
    setRehearse(false);
    setSelected(id);
  };

  const act = useCallback(
    async (name, work, done) => {
      setBusy(name);
      try {
        const result = await work();
        const view = result?.view ?? (result && typeof result === "object" && result.stages ? result : null);
        if (view && view.id === selectedRef.current) setRoom({ view, fetchedAt: Date.now() });
        const text = typeof done === "function" ? done(result) : done;
        if (text) setFlash({ tone: "ok", text });
        loadList();
        if (!view && selectedRef.current) loadRoom(selectedRef.current);
        return result;
      } catch (error) {
        setFlash({ tone: "bad", text: error.message });
        return null;
      } finally {
        setBusy(null);
      }
    },
    [loadList, loadRoom],
  );

  const simulate = async (q) => {
    setBusy(`sim:${q.target}`);
    try {
      const incident = await api.networkSimulate({ kind: "cut", target: q.target, at: q.at });
      setFlash({ tone: "bad", text: `${incident?.title ?? `Fibre cut on ${q.target}`}: the RFTS raised the alarm and the war room is open.` });
      setRehearse(false);
      chosen.current = true;
      await loadList();
      if (incident?.id) setSelected(incident.id);
    } catch (error) {
      setFlash({ tone: "bad", text: error.message });
    } finally {
      setBusy(null);
    }
  };

  if (!list && listError)
    return (
      <div className="wr-page" data-raw="">
        <div className="aur-empty">
          <TriangleAlert size={18} aria-hidden="true" />
          <span>The war room could not load: {listError}</span>
          <button type="button" className="aur-btn is-ghost is-small" onClick={loadList}>
            Try again
          </button>
        </div>
      </div>
    );
  if (!list)
    return (
      <div className="wr-page" data-raw="">
        <div className="aur-empty aur-scan">Loading the major incidents…</div>
      </div>
    );

  const view = room?.view ?? null;
  const showEmpty = !selected && !list.active.length;
  return (
    <div className="wr-page" data-raw="">
      {(list.active.length > 0 || selected) && <IncidentStrip list={list} selected={selected} onSelect={select} onRehearse={() => setRehearse((r) => !r)} rehearsing={rehearse} now={now} />}
      {flash && (
        <div className={`wr-flash is-${flash.tone}`} role="status">
          <span>{flash.text}</span>
          <button type="button" className="wr-icon-btn" onClick={() => setFlash(null)} aria-label="Dismiss">
            <X size={14} aria-hidden="true" />
          </button>
        </div>
      )}
      {rehearse && !showEmpty && <QuickCuts quick={list.quick ?? []} onSimulate={simulate} busy={busy} onClose={() => setRehearse(false)} />}
      {showEmpty && <EmptyState list={list} onSimulate={simulate} onSelect={select} busy={busy} />}
      {selected && !view && !roomError && <div className="aur-empty aur-scan">Opening the war room…</div>}
      {selected && roomError && (
        <div className="aur-empty">
          <TriangleAlert size={18} aria-hidden="true" />
          <span>{roomError.status === 404 ? "This incident is no longer open." : `The war room could not load: ${roomError.message}`}</span>
          <button type="button" className="aur-btn is-ghost is-small" onClick={() => select(null)}>
            Back to the incidents
          </button>
        </div>
      )}
      {view?.history && <HistoryCard item={view} />}
      {view && !view.history && <Room view={view} fetchedAt={room.fetchedAt} now={now} busy={busy} act={act} onNavigate={onNavigate} onOpenWorkflow={onOpenWorkflow} renderOtdr={renderOtdr} renderAlarms={renderAlarms} />}
    </div>
  );
}
