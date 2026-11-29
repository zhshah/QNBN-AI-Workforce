import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Activity, AudioWaveform, BatteryWarning, BellRing, Droplets, GitBranch, LoaderCircle, Network, Pause, Play, RadioTower, Search, Siren, Sparkles, TriangleAlert, X } from "lucide-react";
import { useLive } from "../../../api.js";
import { num } from "../../qnbn/qnbnKit.jsx";
import { nocApi } from "../nocApi.js";
import { WorkforcePanel } from "../workforce/WorkforcePanel.jsx";
import { start as startPlaybook } from "../workforce/workforceApi.js";
import { Face } from "../workforce/workforceKit.jsx";
import "./alarms.css";

const SOURCES = [
  ["rfts", "RFTS", Activity],
  ["ooredoo", "Ooredoo NMS · A2A", Network],
  ["vodafone", "Vodafone NMS · A2A", Network],
  ["olp", "Protection (APS)", GitBranch],
  ["ran", "5G RAN", RadioTower],
  ["das", "DAS", AudioWaveform],
  ["iot", "IoT closure", Droplets],
  ["bms", "CO BMS / power", BatteryWarning],
];
const SOURCE = Object.fromEntries(SOURCES.map(([id, label, Icon]) => [id, { label, Icon }]));
const SEVERITIES = ["critical", "major", "minor", "warning", "cleared"];
const WINDOWS = [
  [15, "15 min"],
  [60, "1 h"],
  [240, "4 h"],
  [1440, "24 h"],
];
const time = (iso) => (iso ? new Date(iso).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", second: "2-digit", timeZone: "Asia/Qatar" }) : "–");
// A root cause's place in React's list: its topology key and incident (its id follows the alarms in the window).
const groupKey = (g) => `${g.key}|${g.incident?.id ?? ""}`;
const TRIAGE = "noc.triage";

/**
 * The NOC's alarm console: the live stream from every system that watches QNBN's plant (the RFTS, the operators' NMS
 * over A2A, optical protection, the 5G RAN, the DAS, the closures' IoT sensors, the central offices' BMS and power),
 * correlated by topology into root causes ("126 alarms → 1 incident, 99.2% noise removed"), with the reasoning and
 * the sources. "Let Yousef triage" hands a root cause to the AI workforce (noc.triage) and the mission plays out beside
 * it. Refreshes every few seconds (pause to read). `compact`: the dense version for the war room and the NOC video wall.
 */
export default function AlarmConsole({ onNavigate, onOpenWorkflow = null, compact = false }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [paused, setPaused] = useState(false);
  const [waiting, setWaiting] = useState(null);
  const [minutes, setMinutes] = useState(60);
  const [severity, setSeverity] = useState("all");
  const [source, setSource] = useState("all");
  const [query, setQuery] = useState("");
  const [group, setGroup] = useState(null);
  const seen = useRef(null);
  const fresh = useRef(new Set());
  const hold = useRef(paused);
  hold.current = paused;

  const load = useCallback(async () => {
    try {
      const r = await nocApi.get("alarms", { minutes });
      if (hold.current) {
        setWaiting(r);
        return;
      }
      // What arrived since the last read flashes once (nothing flashes on the first read).
      const ids = new Set(r.raw.map((a) => a.id));
      fresh.current = seen.current ? new Set([...ids].filter((id) => !seen.current.has(id))) : new Set();
      seen.current = ids;
      setData(r);
      setError(null);
    } catch (e) {
      setError(e.message);
    }
  }, [minutes]);
  useEffect(() => {
    load();
    const t = setInterval(load, compact ? 5000 : 4000);
    return () => clearInterval(t);
  }, [load, compact]);
  useLive("noc.alarms.updated", load);
  useLive("network.updated", load);
  const resume = () => {
    setPaused(false);
    hold.current = false;
    if (waiting) {
      const ids = new Set(waiting.raw.map((a) => a.id));
      fresh.current = new Set([...ids].filter((id) => !seen.current?.has(id)));
      seen.current = ids;
      setData(waiting);
      setWaiting(null);
    }
    load();
  };

  const stream = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (data?.raw ?? []).filter((a) => (severity === "all" || a.severity === severity) && (source === "all" || a.source === source) && (!group || a.group === group) && (!q || `${a.object} ${a.text} ${a.system} ${a.incident ?? ""}`.toLowerCase().includes(q)));
  }, [data, severity, source, group, query]);

  if (error && !data) return <div className="aur-empty">The alarm console could not be read: {error}</div>;
  if (!data) return <div className="aur-empty aur-scan">Connecting to the monitoring systems…</div>;
  const s = data.stats;
  const top = data.groups.find((g) => g.incident && g.status === "active") ?? null;
  const newCount = waiting ? waiting.raw.filter((a) => !seen.current?.has(a.id)).length : 0;
  const openWarRoom = () => onNavigate?.("noc", "incidents");

  if (compact)
    return (
      <div className="alm-console is-compact">
        <div className="alm-wall-stats">
          <Stat label="Alarms · last hour" value={num(s.raw)} tone={s.bySeverity.critical ? "is-bad" : ""} note={`${s.bySeverity.critical} critical · ${s.bySeverity.major} major`} />
          <Stat label="Root causes" value={num(s.groups)} tone="is-ai" note={`${s.activeIncidents} active incident${s.activeIncidents === 1 ? "" : "s"}`} />
          <Stat label="Noise removed" value={`${s.noiseRemovedPct}%`} tone="is-ok" note="by topology" />
          <Stat label="Largest storm" value={top ? num(top.count) : "–"} tone={top ? "is-bad" : ""} note={top ? `→ 1 incident · ${top.noiseRemovedPct}%` : "none active"} />
        </div>
        <div className="alm-wall-groups">
          {data.groups.slice(0, 3).map((g) => (
            <RootCause key={groupKey(g)} g={g} compact onOpen={g.incident ? openWarRoom : null} />
          ))}
        </div>
        <ul className="alm-ticker" aria-label="Latest alarms">
          {data.raw.slice(0, 10).map((a) => (
            <li key={a.id} className={fresh.current.has(a.id) ? "is-new" : ""}>
              <time dateTime={a.at}>{time(a.at)}</time>
              <i className={`alm-dot alm-sev-${a.severity}`} title={a.severity} />
              <span className="alm-ticker-src">{a.sourceLabel}</span>
              <span className="alm-ticker-text" title={a.text}>
                {a.text}
              </span>
            </li>
          ))}
        </ul>
      </div>
    );

  return (
    <div className="alm-console">
      <header className="alm-head">
        <div>
          <div className="aur-eyebrow">
            <span className="aur-pulse" style={{ "--pulse": top ? "var(--bad)" : "var(--ok)" }} /> Alarm console · {paused ? "paused" : "live"}
          </div>
          <h2>Every alarm, correlated</h2>
          <p>
            RFTS, the Ooredoo and Vodafone NOCs over A2A, optical protection, the 5G RAN, the DAS, the closures' IoT sensors and the central offices' BMS and power, in one stream. Aya, the network twin and AIOps agent, groups them by topology: what shares the cut cable or the site is one root cause.
          </p>
        </div>
        <div className="alm-controls">
          <div className="alm-seg" role="group" aria-label="Time window">
            {WINDOWS.map(([m, label]) => (
              <button key={m} type="button" aria-pressed={minutes === m} onClick={() => setMinutes(m)}>
                {label}
              </button>
            ))}
          </div>
          <button type="button" className={`aur-btn is-small${paused ? "" : " is-ghost"}`} onClick={() => (paused ? resume() : setPaused(true))} aria-pressed={paused}>
            {paused ? <Play size={14} aria-hidden="true" /> : <Pause size={14} aria-hidden="true" />}
            {paused ? `Resume${newCount ? ` (+${newCount} new)` : ""}` : "Pause"}
          </button>
        </div>
      </header>

      <section className="alm-stats" aria-label="Alarm figures">
        <Stat label={`Raw alarms · ${WINDOWS.find(([m]) => m === data.minutes)?.[1] ?? `${data.minutes} min`}`} value={num(s.raw)} tone={s.bySeverity.critical ? "is-bad" : ""} note={`${num(s.active)} still active`} />
        <Stat label="Root causes" value={num(s.groups)} tone="is-ai" note={`${s.activeIncidents} active incident${s.activeIncidents === 1 ? "" : "s"}`} />
        <Stat label="Noise removed" value={`${s.noiseRemovedPct}%`} tone="is-ok" note={top ? top.compression : "by topology"} />
        <Stat label="Critical" value={num(s.bySeverity.critical)} tone={s.bySeverity.critical ? "is-bad" : "is-ok"} note={`${num(s.bySeverity.major)} major · ${num(s.bySeverity.minor)} minor`} />
        <Stat label="Warnings · clears" value={`${num(s.bySeverity.warning)} · ${num(s.bySeverity.cleared)}`} note="watched, no action" />
        <div className="alm-stat alm-sources-card">
          <span>By source system</span>
          <div className="alm-bar" role="img" aria-label={SOURCES.map(([id, label]) => `${label} ${s.bySource[id] ?? 0}`).join(", ")}>
            {SOURCES.filter(([id]) => s.bySource[id]).map(([id]) => (
              <i key={id} className={`alm-src-${id}`} style={{ width: `${(s.bySource[id] / Math.max(1, s.raw)) * 100}%` }} />
            ))}
          </div>
          <ul className="alm-src-legend">
            {SOURCES.map(([id, label]) => (
              <li key={id} className={`alm-src-${id}`}>
                <i />
                {label} <b>{s.bySource[id] ?? 0}</b>
              </li>
            ))}
          </ul>
        </div>
      </section>

      <div className="alm-grid">
        <section className="aur-card alm-groups" aria-label="Root causes">
          <header className="aur-card-head">
            <Sparkles size={16} aria-hidden="true" />
            <div>
              <h3>Root causes</h3>
              <div className="aur-card-sub">
                {num(s.raw)} alarms → {num(s.groups)} root cause{s.groups === 1 ? "" : "s"} · correlated by topology
              </div>
            </div>
          </header>
          <div className="aur-card-body">
            {data.groups.length ? data.groups.map((g) => <RootCause key={groupKey(g)} g={g} minutes={data.minutes} selected={group === g.id} onShow={() => setGroup(group === g.id ? null : g.id)} onOpen={g.incident ? openWarRoom : null} onOpenWorkflow={onOpenWorkflow} />) : <div className="aur-empty">No alarms in this window.</div>}
          </div>
        </section>

        <section className="aur-card alm-stream" aria-label="Live alarm stream">
          <header className="aur-card-head">
            <BellRing size={16} aria-hidden="true" />
            <div>
              <h3>Live stream</h3>
              <div className="aur-card-sub">
                {stream.length === data.raw.length ? `${num(data.raw.length)} latest alarms` : `${num(stream.length)} of ${num(data.raw.length)} shown`} · newest first
              </div>
            </div>
            <div className="aur-actions">
              <span className="alm-live">
                <span className="aur-pulse" style={{ "--pulse": paused ? "var(--warn)" : "var(--ok)" }} />
                {paused ? "Paused" : `Updated ${time(data.at)}`}
              </span>
            </div>
          </header>
          <div className="aur-card-body">
            <div className="alm-filters">
              <div className="alm-chips" role="group" aria-label="Severity">
                <button type="button" className="alm-filter-chip" aria-pressed={severity === "all"} onClick={() => setSeverity("all")}>
                  All <b>{num(data.raw.length)}</b>
                </button>
                {SEVERITIES.map((sev) => (
                  <button key={sev} type="button" className={`alm-filter-chip alm-sev-${sev}`} aria-pressed={severity === sev} onClick={() => setSeverity(severity === sev ? "all" : sev)}>
                    {sev[0].toUpperCase() + sev.slice(1)} <b>{data.raw.filter((a) => a.severity === sev).length}</b>
                  </button>
                ))}
              </div>
              <select className="alm-select" value={source} onChange={(e) => setSource(e.target.value)} aria-label="Source system">
                <option value="all">All systems</option>
                {SOURCES.map(([id, label]) => (
                  <option key={id} value={id}>
                    {label} ({data.raw.filter((a) => a.source === id).length})
                  </option>
                ))}
              </select>
              <label className="alm-search">
                <Search size={13} aria-hidden="true" />
                <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Cable, circuit, site, text" aria-label="Search the alarms" />
              </label>
              {group && (
                <button type="button" className="alm-filter-chip" aria-pressed="true" onClick={() => setGroup(null)}>
                  Root cause: {data.groups.find((g) => g.id === group)?.title?.slice(0, 32) ?? group} <X size={12} aria-hidden="true" />
                </button>
              )}
            </div>
            <div className="alm-stream-wrap aur-scroll">
              <table className="aur-table alm-table">
                <thead>
                  <tr>
                    <th>Time</th>
                    <th>Severity</th>
                    <th>Source</th>
                    <th>Object · alarm</th>
                  </tr>
                </thead>
                <tbody>
                  {stream.slice(0, 200).map((a) => {
                    const src = SOURCE[a.source] ?? { label: a.sourceLabel, Icon: BellRing };
                    return (
                      <tr key={a.id} className={`${a.severity === "cleared" ? "is-cleared" : ""}${fresh.current.has(a.id) ? " is-new" : ""}`}>
                        <td className="alm-time">{time(a.at)}</td>
                        <td>
                          <span className={`alm-sev alm-sev-${a.severity}`}>{a.severity}</span>
                        </td>
                        <td>
                          <span className={`alm-source alm-src-${a.source}`} title={a.system}>
                            <src.Icon size={13} aria-hidden="true" />
                            {src.label}
                          </span>
                        </td>
                        <td className="alm-text">
                          <span className="alm-obj">{a.object}</span>
                          {a.standing && <span className="alm-standing">standing</span>}
                          <span className="alm-msg">{a.text}</span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              {!stream.length && <div className="aur-empty">No alarm matches these filters.</div>}
              {stream.length > 200 && <div className="alm-more">The 200 newest of {num(stream.length)} are shown: narrow the filters to see the rest.</div>}
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}

function Stat({ label, value, note = null, tone = "" }) {
  return (
    <div className={`alm-stat ${tone}`}>
      <span>{label}</span>
      <b>{value}</b>
      {note && <small>{note}</small>}
    </div>
  );
}

/**
 * One root cause: what it is, how many alarms it explains, why, from which systems, and the way to its war room.
 * "Let Yousef triage" hands it to the AI workforce; its missions (the triage, the incident's runbook) show beside it.
 */
function RootCause({ g, minutes = 60, compact = false, selected = false, onShow = null, onOpen = null, onOpenWorkflow = null }) {
  const [handed, setHanded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState(null);
  const ticks = [];
  for (const s of g.sources) for (let i = 0; i < Math.min(s.count, Math.max(1, Math.round((s.count / g.count) * 60))); i++) ticks.push(s.source);
  const missions = g.missions ?? [];
  const context = g.context ?? (g.incident?.id ? { kind: "incident", id: g.incident.id, label: `Triage: ${g.title}` } : { kind: "alarm-group", id: g.key, label: `Triage: ${g.title}` });
  const args = { group: g.id, key: g.key, incident: g.incident?.id ?? null, minutes: Math.max(minutes, g.incident ? 1440 : minutes), title: g.title };
  const canTriage = !compact && g.status !== "cleared" && !g.triage && !handed;
  const showPanel = !compact && (handed || missions.length > 0);
  const triage = async () => {
    setBusy(true);
    setProblem(null);
    try {
      await startPlaybook(TRIAGE, args);
      setHanded(true);
    } catch (e) {
      setProblem(e.message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <article className={`alm-group alm-sev-${g.severity}${g.incident ? " is-incident" : ""}${g.status === "cleared" ? " is-cleared" : ""}${selected ? " is-selected" : ""}${showPanel ? " has-workforce" : ""}`}>
      <div className="alm-group-top">
        <span className={`alm-sev alm-sev-${g.severity}`}>{g.status === "cleared" ? "cleared" : g.severity}</span>
        <b>{g.title}</b>
        {g.incident && <span className="aur-badge is-info">{g.incident.id}</span>}
        {g.triage && (
          <span className="aur-badge is-ai alm-triage-badge" title={g.triage.statusText ?? undefined}>
            <Sparkles size={11} aria-hidden="true" /> Yousef triaging
          </span>
        )}
      </div>
      <div className="alm-compress">
        <span>
          <strong>{num(g.count)}</strong> alarm{g.count === 1 ? "" : "s"}
        </span>
        <span className="alm-arrow">→</span>
        <span>
          <strong>1</strong> {g.incident ? "incident" : "condition"}
        </span>
        {g.count > 1 && <span className="alm-noise">{g.noiseRemovedPct}% noise removed</span>}
      </div>
      {g.count > 1 && (
        <div className="alm-funnel" aria-hidden="true">
          <span className="alm-ticks">
            {ticks.slice(0, 60).map((src, i) => (
              <i key={i} className={`alm-src-${src}`} />
            ))}
          </span>
          <span className="alm-arrow">→</span>
          <span className="alm-one" />
        </div>
      )}
      {!compact && (
        <p className="alm-reason">
          <Sparkles size={14} aria-hidden="true" />
          <span>{g.reasoning}</span>
        </p>
      )}
      <div className="alm-chips">
        {g.sources.map((s) => (
          <span key={s.source} className={`alm-chip alm-src-${s.source}`}>
            <i />
            {s.label} {s.count}
          </span>
        ))}
      </div>
      <div className="alm-group-foot">
        <span>
          first {time(g.firstAt)} · last {time(g.lastAt)}
          {g.circuits ? ` · ${g.circuits} circuit${g.circuits === 1 ? "" : "s"}` : ""}
          {g.cells ? ` · ${g.cells} 5G site${g.cells === 1 ? "" : "s"}` : ""}
        </span>
        <span className="alm-confidence" title="How sure the correlation is">
          confidence
          <span className={`aur-meter ${g.confidence >= 0.9 ? "is-ok" : g.confidence >= 0.75 ? "" : "is-warn"}`}>
            <span style={{ width: `${Math.round(g.confidence * 100)}%` }} />
          </span>
          {Math.round(g.confidence * 100)}%
        </span>
        {(onShow || onOpen || canTriage) && (
          <span className="aur-actions">
            {canTriage && (
              <button type="button" className="aur-btn is-small alm-triage" onClick={triage} disabled={busy} aria-busy={busy} aria-label={`Let Yousef triage: ${g.title}`}>
                {busy ? <LoaderCircle size={13} className="alm-spin" aria-hidden="true" /> : <Face agent="operations" size="xs" title="Yousef · NOC Incident Agent" />}
                {busy ? "Handing to Yousef…" : "Let Yousef triage"}
              </button>
            )}
            {onShow && (
              <button type="button" className="aur-btn is-ghost is-small" aria-pressed={selected} onClick={onShow}>
                {selected ? "All alarms" : "Its alarms"}
              </button>
            )}
            {onOpen && (
              <button type="button" className="aur-btn is-small is-danger" onClick={onOpen}>
                <Siren size={13} aria-hidden="true" /> Open the war room
              </button>
            )}
          </span>
        )}
      </div>
      {problem && (
        <p className="alm-triage-error" role="alert">
          <TriangleAlert size={13} aria-hidden="true" /> {problem}
        </p>
      )}
      {showPanel && (
        <div className="alm-workforce">
          <WorkforcePanel context={context} playbook={{ id: TRIAGE, args, label: "Let Yousef triage" }} onOpenWorkflow={onOpenWorkflow} compact limit={3} title="AI workforce on this root cause" />
        </div>
      )}
    </article>
  );
}
