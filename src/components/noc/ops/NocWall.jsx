import { memo, useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AlertTriangle, Bot, Cable, CalendarClock, ChevronLeft, ChevronRight, Expand, Gauge, HardHat, Minimize2, Pause, Play, RadioTower, ShieldCheck, Siren, Thermometer, Timer, Truck, X } from "lucide-react";
import { useLive } from "../../../api.js";
import MapSnippet from "../../visuals/MapSnippet.jsx";
import "../../visuals/visuals.css";
import { nocApi } from "../nocApi.js";
import { Face } from "../workforce/workforceKit.jsx";
import "../workforce/workforce.css";
import { clockTo, countdown, dohaLongDate, dohaTime, plural, reducedMotion } from "./opsKit.js";
import "./wall.css";

const REFRESH_MS = 5000;
const ROTATE_MS = 20000;
const PANELS = [
  { id: "alarms", label: "Alarm console", icon: Siren },
  { id: "tonight", label: "Tonight's works and freezes", icon: CalendarClock },
  { id: "crews", label: "Crews in the field", icon: HardHat },
  { id: "fibre", label: "Fibre health · trunks and long-haul", icon: Cable },
  { id: "agents", label: "AI workforce on shift", icon: Bot },
];
const STATUS_TEXT = { ok: "Healthy", cut: "Cut", degraded: "Degrading", at_risk: "Excavation risk" };
const STATUS_TONE = { ok: "ok", cut: "bad", degraded: "warn", at_risk: "warn" };
const SEV_TONE = { critical: "bad", major: "bad", high: "bad", minor: "warn", medium: "warn", warning: "warn", low: "info" };
const pct = (v, d = 1) => (v == null ? "–" : `${(v * 100).toFixed(d)}%`);
// The map changes only when the network does (the wall's clock ticks every second around it).
const WallMap = memo(function WallMap({ v }) {
  return <MapSnippet v={v} onOpen={null} />;
});

function Kpi({ icon: Icon, label, value, note, tone = "info" }) {
  return (
    <div className={`wall-kpi is-${tone}`}>
      <span className="wall-kpi-label">
        <Icon size={15} aria-hidden="true" /> {label}
      </span>
      <strong className="wall-kpi-value">{value}</strong>
      {note && <small className="wall-kpi-note">{note}</small>}
    </div>
  );
}

/** One repair clock: the time left to the client's SLA deadline, R6 under it, and how much of it has gone. */
function SlaRow({ row, now }) {
  const due = Date.parse(row.slaDueAt);
  const opened = Date.parse(row.openedAt);
  const share = due > opened ? Math.min(1, Math.max(0, (now - opened) / (due - opened))) : 1;
  const left = countdown(row.slaDueAt, now);
  const tone = left.late ? "bad" : left.minutes < 60 ? "bad" : share > 0.75 ? "warn" : "ok";
  return (
    <li className={`wall-sla-row is-${tone}`}>
      <span className={`wall-pri is-${row.priority === "P1" ? "bad" : "warn"}`}>{row.priority}</span>
      <div className="wall-sla-main">
        <strong>
          <span className="wall-mono">{row.ref}</span> · {row.source === "twin" ? row.label : row.client}
        </strong>
        <small>{row.title}</small>
      </div>
      <div className="wall-sla-clock">
        <b className="wall-mono">{clockTo(row.slaDueAt, now)}</b>
        <small>
          {row.source === "twin" ? `${plural(row.down, "circuit")} down` : `${row.profile} SLA`} · R6 {countdown(row.r6DueAt, now).text}
        </small>
      </div>
      <i className="wall-sla-bar" aria-hidden="true">
        <span style={{ width: `${Math.max(3, share * 100)}%` }} />
      </i>
    </li>
  );
}

function AlarmList({ alarms }) {
  if (!alarms?.items?.length) return <p className="wall-empty">No alarm in the last hours: the NMS, the RFTS and the DAS are quiet.</p>;
  return (
    <ul className="wall-list wall-alarms">
      {alarms.items.slice(0, 9).map((a, i) => (
        <li key={a.id ?? i}>
          <span className={`wall-chip is-${SEV_TONE[a.severity] ?? "info"}`}>{a.severity}</span>
          <span className="wall-mono wall-dim">{a.clock ?? dohaTime(a.at)}</span>
          <span className="wall-grow">{a.text}</span>
          {a.count > 1 && <span className="wall-chip">×{a.count}</span>}
          {a.status && <small className="wall-dim">{a.status}</small>}
        </li>
      ))}
    </ul>
  );
}

function Tonight({ tonight }) {
  if (!tonight) return <p className="wall-empty">The change calendar is not available.</p>;
  return (
    <div className="wall-tonight">
      <div className="wall-tonight-head">
        <strong>{tonight.label}</strong>
        <span className="wall-dim">maintenance window 00:00–05:00</span>
      </div>
      {tonight.freezes.length > 0 && (
        <div className="wall-chips">
          {tonight.freezes.map((f) => (
            <span key={f.id} className="wall-chip is-ai" title={f.window}>
              <ShieldCheck size={12} aria-hidden="true" /> Freeze · {f.title}
            </span>
          ))}
        </div>
      )}
      {tonight.items.length ? (
        <ul className="wall-list">
          {tonight.items.map((i) => (
            <li key={i.id}>
              <span className="wall-mono wall-dim">{dohaTime(i.start)}–{dohaTime(i.end)}</span>
              <span className="wall-mono">{i.id}</span>
              <span className="wall-grow">
                {i.type} · {i.where}
              </span>
              {i.worst ? <span className={`wall-chip is-${SEV_TONE[i.worst]}`}>{i.worst}</span> : <span className="wall-chip is-ok">clear</span>}
            </li>
          ))}
        </ul>
      ) : (
        <p className="wall-empty">No planned works or changes tonight.</p>
      )}
      {tonight.conflicts.slice(0, 2).map((c) => (
        <div key={c.id} className={`wall-callout is-${SEV_TONE[c.severity]}`}>
          <strong>
            {c.label}: {c.title}
          </strong>
          <span>{c.advice ?? c.reason}</span>
        </div>
      ))}
    </div>
  );
}

function Crews({ crews, now }) {
  return (
    <div className="wall-crews">
      {crews.field.length ? (
        <ul className="wall-list">
          {crews.field.slice(0, 7).map((j) => (
            <li key={j.id}>
              <span className={`wall-chip is-${j.state === "on site" ? "ok" : "info"}`}>
                {j.state === "on site" ? <HardHat size={12} aria-hidden="true" /> : <Truck size={12} aria-hidden="true" />} {j.state}
              </span>
              <span className="wall-grow">
                <strong>{j.crew}</strong> · {j.type}
                {j.segment ? ` · ${j.segment}` : ""}
              </span>
              <small className="wall-dim">{j.state === "travelling" && j.etaAt ? `ETA ${countdown(j.etaAt, now).text}` : `since ${dohaTime(j.arrivedAt ?? j.dispatchedAt)}`}</small>
            </li>
          ))}
        </ul>
      ) : (
        <p className="wall-empty">No crew in the field right now.</p>
      )}
      <div className="wall-roster">
        {crews.roster.slice(0, 4).map((r) => (
          <span key={r.key} title={r.note}>
            <b>{r.name}</b> {r.duty.toLowerCase()} · {r.status.toLowerCase()}
          </span>
        ))}
      </div>
    </div>
  );
}

function Fibre({ fibre }) {
  const lo = 0.18;
  const hi = 0.34;
  return (
    <div className="wall-fibre">
      <div className="wall-chips">
        <span className="wall-chip is-ok">{fibre.ok} healthy</span>
        <span className={`wall-chip is-${fibre.cut ? "bad" : "muted"}`}>{fibre.cut} cut</span>
        <span className={`wall-chip is-${fibre.degraded ? "warn" : "muted"}`}>{fibre.degraded} degrading</span>
        <span className={`wall-chip is-${fibre.atRisk ? "warn" : "muted"}`}>{fibre.atRisk} at risk</span>
      </div>
      <ul className="wall-list wall-loss">
        {fibre.cables.slice(0, 11).map((c) => (
          <li key={c.id}>
            <span className="wall-mono">{c.id}</span>
            <i className={`wall-loss-bar is-${STATUS_TONE[c.status]}`} aria-hidden="true">
              <span style={{ width: `${Math.max(4, Math.min(100, (((c.loss ?? lo) - lo) / (hi - lo)) * 100))}%` }} />
            </i>
            <span className="wall-mono wall-dim">{c.loss != null ? `${c.loss.toFixed(3)} dB/km` : "no light"}</span>
            <span className={`wall-chip is-${STATUS_TONE[c.status]}`}>{c.status === "ok" ? `${c.traffic ?? "–"}% load` : STATUS_TEXT[c.status]}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function Agents({ agents }) {
  return (
    <div className="wall-agents">
      <div className="wall-chips">
        <span className="wall-chip is-ai">{plural(agents.running, "mission")} running</span>
        <span className="wall-chip is-ok">{agents.completedToday} completed today</span>
        <span className={`wall-chip is-${agents.approvals ? "warn" : "muted"}`}>{agents.approvals} waiting for a person</span>
      </div>
      {agents.missions.length ? (
        <ul className="wall-list">
          {agents.missions.slice(0, 7).map((m) => (
            <li key={m.id}>
              <span className="wall-orb" aria-hidden="true" />
              <span className="wall-grow">
                <strong>{m.lead}</strong> · {m.title}
              </span>
              <small className="wall-dim">{m.statusText || m.status}</small>
            </li>
          ))}
        </ul>
      ) : (
        <p className="wall-empty">The agents are watching: no mission running right now.</p>
      )}
    </div>
  );
}

/** The AI workforce on shift: the agents working and on what, the people waiting, the partners engaged, the latest outcome. */
function Workforce({ w, agents }) {
  if (!w) return <Agents agents={agents} />;
  const foot = [
    w.waiting.length > 0 && (
      <div key="waiting" className="wall-wf-block is-warn">
        <span className="wall-kicker">Waiting for a person{w.waiting.length > 1 ? ` · ${w.waiting.length}` : ""}</span>
        <p>
          {w.waiting[0].who ?? "A person"}: {w.waiting[0].title}
        </p>
      </div>
    ),
    w.latest ? (
      <div key="latest" className="wall-wf-block is-ok">
        <span className="wall-kicker">Latest outcome · {dohaTime(w.latest.at)}</span>
        <p>
          {w.latest.lead ? `${w.latest.lead}: ` : ""}
          {w.latest.text}
        </p>
      </div>
    ) : (
      w.partners.length > 0 && (
        <div key="partners" className="wall-wf-block">
          <span className="wall-kicker">Partners engaged</span>
          <p>{w.partners.slice(0, 5).join(" · ")}</p>
        </div>
      )
    ),
  ].filter(Boolean);
  return (
    <div className="wall-wf">
      <div className="wall-chips">
        <span className="wall-chip is-ai">
          {plural(w.working.length, "agent")} · {plural(w.running, "mission")}
        </span>
        <span className={`wall-chip is-${w.waiting.length ? "warn" : "muted"}`}>{w.waiting.length} waiting for a person</span>
        <span className={`wall-chip is-${w.partners.length ? "info" : "muted"}`}>{plural(w.partners.length, "partner")} engaged</span>
      </div>
      {w.working.length ? (
        <ul className="wall-wf-agents">
          {w.working.slice(0, 7).map((a) => (
            <li key={a.key}>
              <Face agent={{ key: a.key, name: a.name, title: a.title, portrait: a.portrait ?? undefined }} size="md" live />
              <span className="wall-wf-text">
                <strong>
                  {a.name} <small className="wall-dim">· {a.focus}</small>
                </strong>
                <span>{a.now}</span>
              </span>
              <span className="wall-wf-count" title={`${plural(a.missions, "mission")} running`}>
                {a.missions}
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="wall-empty">The agents are watching the network, the alarms and the calendar: no mission running right now.</p>
      )}
      {foot.length > 0 && <div className="wall-wf-foot">{foot}</div>}
    </div>
  );
}

/**
 * The NOC video wall: a full-screen, always-dark mission-control view for the NOC's wall screens (1920×1080) and a
 * laptop. The national fibre network on the map, the KPIs, the repair clocks counting down and panels that rotate every
 * 20 seconds (paused while the pointer is on them): the alarm console (`renderAlarms()` when given), tonight's works and
 * freezes, the crews, the fibre's health and the AI agents. It refreshes every few seconds; Esc or the button closes it.
 */
export default function NocWall({ onClose, onNavigate, renderAlarms }) {
  const [data, setData] = useState(null);
  const [map, setMap] = useState(null);
  const [error, setError] = useState(null);
  const [now, setNow] = useState(Date.now());
  const [panel, setPanel] = useState(0);
  const [rot, setRot] = useState(() => ({ start: Date.now(), pausedAt: null }));
  const [hover, setHover] = useState(false);
  const [held, setHeld] = useState(false);
  const [full, setFull] = useState(false);
  const root = useRef(null);
  const closeButton = useRef(null);
  const alive = useRef(true);
  const debounce = useRef(null);

  const load = useCallback(async () => {
    try {
      const d = await nocApi.get("wall");
      if (!alive.current) return;
      setData(d);
      setMap((prev) => (prev && JSON.stringify(prev) === JSON.stringify(d.map) ? prev : d.map));
      setError(null);
    } catch (e) {
      if (alive.current) setError(e.message);
    }
  }, []);
  const kick = useCallback(() => {
    clearTimeout(debounce.current);
    debounce.current = setTimeout(load, 700);
  }, [load]);
  useLive("network.updated", kick);
  useLive("alarm.raised", kick);
  useLive("qnbn.updated", kick);
  useLive("noc.changes.updated", kick);
  useLive("noc.handover.updated", kick);
  useLive("workflow.updated", kick);

  useEffect(() => {
    alive.current = true;
    load();
    const refresh = setInterval(load, REFRESH_MS);
    const tick = setInterval(() => setNow(Date.now()), 1000);
    return () => {
      alive.current = false;
      clearInterval(refresh);
      clearInterval(tick);
      clearTimeout(debounce.current);
    };
  }, [load]);

  // The panels rotate every 20 seconds, paused while the pointer or the keyboard is on them (or by the pause button). The
  // time is read from the clock (not counted by a timer), so a busy display never stretches a panel's 20 seconds.
  const paused = hover || held;
  useEffect(() => {
    const t = Date.now();
    setRot((r) => (paused ? (r.pausedAt ? r : { ...r, pausedAt: t }) : r.pausedAt ? { start: r.start + (t - r.pausedAt), pausedAt: null } : r));
  }, [paused]);
  const elapsed = Math.max(0, Math.min(ROTATE_MS, (rot.pausedAt ?? now) - rot.start));
  useEffect(() => {
    if (rot.pausedAt || now - rot.start < ROTATE_MS) return;
    setRot({ start: now, pausedAt: null });
    setPanel((p) => (p + 1) % PANELS.length);
  }, [now, rot]);
  const go = useCallback((delta) => {
    const t = Date.now();
    setRot((r) => ({ start: t, pausedAt: r.pausedAt ? t : null }));
    setPanel((p) => (p + delta + PANELS.length) % PANELS.length);
  }, []);

  const close = useCallback(() => {
    if (document.fullscreenElement) document.exitFullscreen?.().catch(() => {});
    onClose?.();
  }, [onClose]);
  useEffect(() => {
    const before = document.activeElement;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    closeButton.current?.focus();
    const onKey = (e) => {
      if (e.key === "Escape" && !document.fullscreenElement) {
        e.preventDefault();
        close();
      } else if (e.key === "ArrowRight" && !e.target.closest?.("input, textarea, select")) go(1);
      else if (e.key === "ArrowLeft" && !e.target.closest?.("input, textarea, select")) go(-1);
    };
    const onFull = () => setFull(Boolean(document.fullscreenElement));
    window.addEventListener("keydown", onKey);
    document.addEventListener("fullscreenchange", onFull);
    return () => {
      window.removeEventListener("keydown", onKey);
      document.removeEventListener("fullscreenchange", onFull);
      document.body.style.overflow = overflow;
      before?.focus?.();
    };
  }, [close, go]);
  const toggleFull = () => {
    if (document.fullscreenElement) document.exitFullscreen?.().catch(() => {});
    else root.current?.requestFullscreen?.().catch(() => {});
  };

  const k = data?.kpis;
  const clocks = data ? [...data.incidents, ...data.tickets].sort((a, b) => Date.parse(a.slaDueAt) - Date.parse(b.slaDueAt)) : [];
  const current = PANELS[panel];
  const nextHandover = data?.shift?.nextHandover;
  const still = reducedMotion();
  const ticker = data
    ? [
        data.tonight?.items?.length ? `Tonight ${data.tonight.label}: ${plural(data.tonight.items.length, "planned job")}${data.tonight.conflicts.length ? `, ${plural(data.tonight.conflicts.length, "conflict")} to resolve` : ", no conflict"}` : `Tonight ${data.tonight?.label ?? ""}: no planned works`,
        ...(data.tonight?.freezes ?? []).map((f) => `Change freeze · ${f.title} · ${f.window}`),
        ...(data.alarms?.items ?? []).slice(0, 4).map((a) => `${(a.clock ?? dohaTime(a.at)) || ""} ${a.severity.toUpperCase()} · ${a.text}`),
        data.shift?.lastHandover ? `${data.shift.lastHandover.label}: ${data.shift.lastHandover.acknowledged ? `acknowledged by ${data.shift.lastHandover.by}` : "waiting for the incoming manager"}` : null,
        k ? `R6 this quarter ${pct(k.r6?.value)} (target 90%) · availability ${k.availability30?.toFixed(3) ?? "–"}% over 30 days` : null,
      ].filter(Boolean)
    : [];

  const wall = (
    <div ref={root} className={`wall-root${full ? " is-full" : ""}`} role="dialog" aria-modal="true" aria-label="NOC video wall" data-raw>
      <header className="wall-top">
        <div className="wall-brand">
          <span className="wall-logo">
            <img src="/brand/qnbn-wordmark.png" alt="QNBN" />
          </span>
          <span>
            <span className="wall-kicker">
              <i className="wall-live" aria-hidden="true" /> Network Operations Centre · live
            </span>
            <strong>Qatar's national fibre network</strong>
          </span>
        </div>
        <div className="wall-shift">
          {data?.shift ? (
            <>
              <span className="wall-kicker">
                {data.shift.label} · crew {data.shift.crew}
              </span>
              <strong>{data.shift.manager}</strong>
              <small>
                Handover {dohaTime(nextHandover?.at)} to {nextHandover?.incoming} · in {countdown(nextHandover?.at, now).text}
              </small>
            </>
          ) : (
            <span className="wall-kicker">Duty NOC manager</span>
          )}
        </div>
        <div className="wall-clock" aria-label={`Doha time ${dohaTime(now)}`}>
          <strong className="wall-mono">
            {dohaTime(now)}
            <span>:{dohaTime(now, true).slice(-2)}</span>
          </strong>
          <small>{dohaLongDate(now)} · Doha</small>
        </div>
        <div className="wall-controls">
          <button type="button" className="wall-btn" onClick={toggleFull} aria-label={full ? "Leave full screen" : "Full screen on this display"}>
            {full ? <Minimize2 size={18} aria-hidden="true" /> : <Expand size={18} aria-hidden="true" />}
          </button>
          <button ref={closeButton} type="button" className="wall-btn" onClick={close} aria-label="Close the video wall (Esc)">
            <X size={20} aria-hidden="true" />
          </button>
        </div>
      </header>

      {!data ? (
        <div className={`wall-loading${error ? " is-error" : ""}`}>
          <RadioTower size={42} aria-hidden="true" />
          <p>{error ? `The wall cannot read the network: ${error}` : "Connecting to the network twin and QNBN's records…"}</p>
          {error && (
            <button type="button" className="wall-btn is-text" onClick={load}>
              Try again
            </button>
          )}
        </div>
      ) : (
        <>
          <section className="wall-kpis" aria-label="Key figures">
            <Kpi icon={Siren} label="P1 open" value={k.p1Open} tone={k.p1Open ? "bad" : "ok"} note={`${plural(k.openTickets, "ticket")} open`} />
            <Kpi icon={AlertTriangle} label="P2 open" value={k.p2Open} tone={k.p2Open ? "warn" : "ok"} note={data.incidents.length ? `${plural(data.incidents.length, "incident")} on the twin` : "no major incident"} />
            <Kpi icon={Timer} label="MTTR today" value={`${(k.mttrToday ?? k.mttr7d ?? 0).toFixed(1)} h`} tone="info" note={k.mttrToday != null ? k.mttrBasis : "7 days · no repair yet today"} />
            <Kpi icon={Gauge} label="Availability 30 d" value={k.availability30 != null ? `${k.availability30.toFixed(3)}%` : "–"} tone={k.availability30 >= 99.9 ? "ok" : "warn"} note={`${data.fibre.circuits.total - data.fibre.circuits.down} of ${data.fibre.circuits.total} circuits up now`} />
            <Kpi icon={ShieldCheck} label="R6 this quarter" value={pct(k.r6?.value)} tone={k.r6?.value == null || k.r6.value >= k.r6.target ? "ok" : "bad"} note={`target 90% in 24 h · ${plural(k.r6?.faults ?? 0, "fault")}`} />
            <Kpi icon={Truck} label="Digging near trunks" value={k.digging.nearTrunks} tone={k.digging.dasAlarms ? "bad" : k.digging.highRisk ? "warn" : "ok"} note={`${k.digging.highRisk} high risk${k.digging.dasAlarms ? ` · ${k.digging.dasAlarms} DAS alarm` : ""}${k.digging.closest ? ` · closest ${k.digging.closest.distanceM} m` : ""}`} />
            <Kpi icon={Thermometer} label="CO heat" value={k.coHeat.max != null ? `${k.coHeat.max.toFixed(1)} °C` : "–"} tone={k.coHeat.onBatteries || k.coHeat.max >= 27 ? "bad" : k.coHeat.max >= 26 ? "warn" : k.coHeat.max != null ? "ok" : "info"} note={k.coHeat.onBatteries ? `${plural(k.coHeat.onBatteries, "CO")} on batteries` : k.coHeat.max != null ? `${k.coHeat.site} · average ${k.coHeat.avg} °C` : "no plant reading yet"} />
            <Kpi icon={Bot} label="AI agents" value={data.agents.running} tone="ai" note={`missions running · ${data.agents.approvals} to approve`} />
          </section>

          <main className="wall-main">
            <section className="wall-panel wall-map" aria-label="The national fibre network">
              {map && <WallMap v={map} />}
              <div className="wall-map-summary">
                <span>
                  <b>{data.fibre.total}</b> cables · {data.fibre.routeKm.toLocaleString("en-US")} km
                </span>
                <span className={data.fibre.cut ? "is-bad" : data.fibre.degraded || data.fibre.atRisk ? "is-warn" : "is-ok"}>{data.fibre.cut || data.fibre.degraded || data.fibre.atRisk ? `${data.fibre.cut} cut · ${data.fibre.degraded} degrading · ${data.fibre.atRisk} at risk` : "every cable healthy"}</span>
                <span>
                  <b>{data.fibre.circuits.availability ?? "–"}%</b> of circuits up · {data.fibre.circuits.rerouted} on diverse routes
                </span>
              </div>
            </section>

            <aside className="wall-side">
              <section className="wall-panel wall-sla" aria-label="Repair clocks">
                <h2>
                  <Timer size={16} aria-hidden="true" /> Repair clocks · SLA and R6
                </h2>
                {clocks.length ? (
                  <ul className="wall-sla-list">
                    {clocks.slice(0, 6).map((row) => (
                      <SlaRow key={`${row.source}:${row.id}`} row={row} now={now} />
                    ))}
                  </ul>
                ) : (
                  <p className="wall-empty">No P1 or P2 repair open: every clock is stopped.</p>
                )}
              </section>
              <section className="wall-panel wall-rotor" aria-label={current.label} aria-live="off" onMouseEnter={() => setHover(true)} onMouseLeave={() => setHover(false)} onFocus={() => setHover(true)} onBlur={(e) => !e.currentTarget.contains(e.relatedTarget) && setHover(false)}>
                <div className="wall-rotor-head">
                  <h2>
                    <current.icon size={16} aria-hidden="true" /> {current.label}
                  </h2>
                  <div className="wall-rotor-nav">
                    <button type="button" className="wall-btn is-small" onClick={() => go(-1)} aria-label="Previous panel">
                      <ChevronLeft size={16} aria-hidden="true" />
                    </button>
                    {PANELS.map((p, i) => (
                      <button key={p.id} type="button" className={`wall-dot${i === panel ? " is-on" : ""}`} onClick={() => go(i - panel)} aria-label={p.label} aria-pressed={i === panel} />
                    ))}
                    <button type="button" className="wall-btn is-small" onClick={() => setHeld((h) => !h)} aria-label={held ? "Rotate the panels" : "Hold this panel"}>
                      {held ? <Play size={14} aria-hidden="true" /> : <Pause size={14} aria-hidden="true" />}
                    </button>
                    <button type="button" className="wall-btn is-small" onClick={() => go(1)} aria-label="Next panel">
                      <ChevronRight size={16} aria-hidden="true" />
                    </button>
                  </div>
                </div>
                <i className="wall-rotor-progress" aria-hidden="true">
                  <span style={{ width: `${(elapsed / ROTATE_MS) * 100}%`, transition: still || elapsed < 1100 ? "none" : undefined }} />
                </i>
                <div className="wall-rotor-body">
                  <div hidden={current.id !== "alarms"} className="wall-embed">
                    {renderAlarms ? renderAlarms() : <AlarmList alarms={data.alarms} />}
                  </div>
                  {current.id === "tonight" && <Tonight tonight={data.tonight} />}
                  {current.id === "crews" && <Crews crews={data.crews} now={now} />}
                  {current.id === "fibre" && <Fibre fibre={data.fibre} />}
                  {current.id === "agents" && <Workforce w={data.workforce ?? null} agents={data.agents} />}
                </div>
              </section>
            </aside>
          </main>

          <footer className="wall-ticker" aria-label="What is happening">
            <span className="wall-ticker-tag">
              <RadioTower size={14} aria-hidden="true" /> Live
            </span>
            <div className={`wall-ticker-track${still ? " is-still" : ""}`}>
              <div className="wall-ticker-run">
                {[...ticker, ...(still ? [] : ticker)].map((t, i) => (
                  <span key={i}>{t}</span>
                ))}
              </div>
            </div>
            {onNavigate && (
              <button
                type="button"
                className="wall-btn is-text"
                onClick={() => {
                  close();
                  onNavigate("noc", "changes");
                }}
              >
                Open the change calendar
              </button>
            )}
          </footer>
        </>
      )}
    </div>
  );
  return createPortal(wall, document.body);
}
