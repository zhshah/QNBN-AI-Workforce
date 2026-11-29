import { Component, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Activity, Bot, Box, CircleAlert, CircleCheck, ExternalLink, Gauge, Hourglass, Layers, LoaderCircle, LocateFixed, MonitorPlay, Play, Radio, Siren, Sparkles, Square, UserCheck, X } from "lucide-react";
import { api } from "../../api.js";
import { EDITION_TWIN_DISPLAY } from "../displays/defaults.js";
import { useDisplay, useOnStart, useRemembered } from "../displays/useDisplay.js";
import TwinCanvas from "./TwinCanvas.jsx";
import Hotspots from "./Hotspots.jsx";
import "../network/network.css";
import "./twins.css";

// An industry edition's 3D digital twin (the offshore platform, the hospital, the ATM): its scene (./<id>/Scene.jsx) in
// the shared canvas, with the twin's live data (GET /api/edition/twin, server/edition-twin.js): every asset's live alarm
// and sensors, the KPIs, and what the AI agents are doing about each alarm. Select an asset, in 3D or in the list, and the
// camera flies to it. Tour cycles the views and the alarms for the big screen.
// The twins' scenes: each industry's ./<id>/Scene.jsx (found at build time; an edition without one has no 3D twin).
const SCENES = Object.fromEntries(Object.entries(import.meta.glob("./*/Scene.jsx")).map(([file, load]) => [file.split("/")[1], load]));
export const TWIN_SCENES = Object.keys(SCENES);
// A twin without settings of its own yet (a new industry's scene): everything its scene has, shown.
const EVERYTHING = { ...EDITION_TWIN_DISPLAY.oilgas, lenses: null, lens: null, startView: null, views: null };
const SEVERITY_TONE = { critical: "is-bad", major: "is-warn", minor: "is-info", warning: "is-muted" };
const STATE_TONE = { new: "is-bad", acknowledged: "is-info", in_progress: "is-info", awaiting_approval: "is-warn" };
const FEED_ICON = { raised: Siren, taken: UserCheck, action: Bot, approval: Hourglass, approved: CircleCheck, cleared: CircleCheck };
const clockOf = (iso) => (iso ? new Date(Date.parse(iso) + 3 * 3_600_000).toISOString().slice(11, 16) : "");
const fmt = (v, d = 0) => (v == null ? "—" : Number(v).toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d }));

/** A reading's last minutes as a small line. */
function Spark({ values = [], state = "ok", width = 92, height = 24 }) {
  if (values.length < 2) return null;
  const lo = Math.min(...values);
  const hi = Math.max(...values);
  const span = hi - lo || 1;
  const points = values.map((v, i) => `${((i / (values.length - 1)) * width).toFixed(1)},${(height - 2 - ((v - lo) / span) * (height - 4)).toFixed(1)}`).join(" ");
  return (
    <svg className={`etw-spark is-${state}`} width={width} height={height} viewBox={`0 0 ${width} ${height}`} aria-hidden="true">
      <polyline points={points} fill="none" strokeWidth="1.6" strokeLinejoin="round" strokeLinecap="round" />
    </svg>
  );
}

/** Where the camera goes for an asset: at its anchor, from the direction of the hero view, closer in. */
function focusView(hero, at, scale = 0.35) {
  if (!hero || !at) return null;
  const dir = hero.position.map((p, i) => p - hero.target[i]);
  const len = Math.hypot(...dir) || 1;
  const d = len * scale;
  return { id: `focus:${at.join(",")}`, label: "Focus", position: at.map((p, i) => p + (dir[i] / len) * d), target: at, fov: hero.fov, seconds: 1.8 };
}

class SceneBoundary extends Component {
  state = { error: null };
  static getDerivedStateFromError(error) {
    return { error };
  }
  componentDidCatch(error) {
    console.error("[twin] scene:", error);
  }
  render() {
    return this.state.error ? <div className="ntw-loading">The 3D scene could not be drawn: {String(this.state.error?.message ?? this.state.error)}</div> : this.props.children;
  }
}

function Kpis({ kpis }) {
  return (
    <div className="ntw-kpis etw-kpis">
      {kpis.map((k) => (
        <div key={k.key} className="ntw-kpi etw-kpi">
          <span>
            <b>
              {fmt(k.value, k.decimals)}
              {k.unit && <em> {k.unit}</em>}
            </b>
            <small>{k.label}</small>
          </span>
          <Spark values={k.history} width={56} height={18} />
        </div>
      ))}
    </div>
  );
}

function AssetList({ data, selected, onSelect }) {
  const zones = useMemo(() => {
    const order = { alarm: 0, warn: 1, ok: 2 };
    const groups = new Map();
    for (const a of [...data.assets].sort((x, y) => order[x.status] - order[y.status])) {
      const z = a.zone ?? "Assets";
      if (!groups.has(z)) groups.set(z, []);
      groups.get(z).push(a);
    }
    return [...groups.entries()];
  }, [data.assets]);
  return (
    <section className="ntw-card etw-assets">
      <h3>
        <Box size={15} aria-hidden="true" /> {data.counts.assets} assets · {data.counts.sensors} sensors
        {data.counts.alarm + data.counts.warn > 0 && <span className="ntw-count is-bad">{data.counts.alarm + data.counts.warn}</span>}
      </h3>
      <div className="etw-zones">
        {zones.map(([zone, list]) => (
          <div key={zone} className="etw-zone">
            <small>{zone}</small>
            <ul>
              {list.map((a) => {
                const first = a.sensors[0];
                return (
                  <li key={a.id}>
                    <button type="button" className={`etw-asset is-${a.status}${selected === a.id ? " is-selected" : ""}`} onClick={() => onSelect(a.id)}>
                      <i aria-hidden="true" />
                      <span>{a.short}</span>
                      {first && (
                        <em className={`is-${first.state}`}>
                          {fmt(first.value, first.decimals)} {first.unit}
                        </em>
                      )}
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </div>
    </section>
  );
}

function AlarmBlock({ alarm, onWatch }) {
  return (
    <div className={`etw-alarm is-${alarm.severity}${alarm.real ? " is-real" : ""}`}>
      {alarm.real && (
        <p className="etw-real">
          <Radio size={13} aria-hidden="true" /> Live incident{alarm.missionId ? ` · mission ${alarm.missionId}` : ""}
          {onWatch && (
            <button type="button" className="etw-link" onClick={onWatch}>
              <MonitorPlay size={12} aria-hidden="true" /> Watch the agents work
            </button>
          )}
        </p>
      )}
      <p>
        <span className={`aur-badge ${SEVERITY_TONE[alarm.severity] ?? "is-muted"}`}>{alarm.severityLabel}</span> <b>{alarm.title}</b>
      </p>
      <p className="ntw-muted">
        {alarm.id} · raised {alarm.clock} by {alarm.source}
      </p>
      <p>
        <span className={`aur-badge ${STATE_TONE[alarm.state] ?? "is-muted"}`}>{alarm.stateLabel}</span> {alarm.stateText}
      </p>
      {alarm.steps?.length > 0 && (
        <ol className="etw-steps">
          {alarm.steps.map((s, i) => (
            <li key={i}>
              <time>{s.clock}</time> {s.text}
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

/**
 * "Raise it for real": the Showcase's alarm on this asset, sent by its monitoring system through the signal hub, so the
 * runbook starts and the agents call, message and ask for approvals for real. Asks once before it goes.
 */
function RaiseReal({ raise, onRaise }) {
  const [state, setState] = useState("idle");
  const [error, setError] = useState(null);
  const go = async () => {
    setState("busy");
    setError(null);
    try {
      await onRaise(raise);
      setState("sent");
    } catch (e) {
      setError(e.message);
      setState("idle");
    }
  };
  if (state === "sent") {
    return (
      <p className="etw-raise is-sent">
        <LoaderCircle size={13} className="spin" aria-hidden="true" /> Sent: the alarm is on its way through the signal hub…
      </p>
    );
  }
  if (state === "idle") {
    return (
      <div className="etw-raise">
        <button type="button" className="ntw-btn etw-danger" onClick={() => setState("confirm")}>
          <Siren size={13} aria-hidden="true" /> Raise it for real
        </button>
        {error && <p className="etw-raise-error">{error}</p>}
      </div>
    );
  }
  return (
    <div className="etw-raise is-confirm" role="group" aria-label="Raise the alarm for real">
      <p>
        <span className={`aur-badge ${SEVERITY_TONE[raise.severity] ?? "is-muted"}`}>{raise.severityLabel}</span> <b>{raise.problem}</b>
      </p>
      <p className="ntw-muted">The monitoring system sends this alarm now: the AI agents start its runbook, call and message the people in it and ask for approvals in Microsoft Teams.</p>
      <div className="etw-actions">
        <button type="button" className="ntw-btn etw-danger" disabled={state === "busy"} onClick={go}>
          {state === "busy" ? <LoaderCircle size={13} className="spin" aria-hidden="true" /> : <Siren size={13} aria-hidden="true" />} Raise it
        </button>
        <button type="button" className="ntw-btn" disabled={state === "busy"} onClick={() => setState("idle")}>
          Cancel
        </button>
      </div>
    </div>
  );
}

function Detail({ asset, raise, onClose, onFly, onOpenRecord, onAsk, onRaise, onWatch, actions = EVERYTHING.actions }) {
  return (
    <section className="ntw-card ntw-details etw-detail">
      <header>
        <small className="etw-kind">
          {asset.zone}
          {asset.kind ? ` · ${asset.kind}` : ""}
        </small>
        <h3>{asset.name}</h3>
        <button type="button" className="ntw-close" onClick={onClose} aria-label="Close">
          <X size={14} aria-hidden="true" />
        </button>
      </header>
      {asset.alarm ? (
        <AlarmBlock alarm={asset.alarm} onWatch={asset.alarm.real ? onWatch : null} />
      ) : asset.restored ? (
        <p className="etw-ok is-restored">
          <CircleCheck size={14} aria-hidden="true" /> Restored at {asset.restored.clock}: {asset.restored.text}
        </p>
      ) : (
        <p className="etw-ok">
          <CircleCheck size={14} aria-hidden="true" /> Healthy: every reading within its limits
        </p>
      )}
      <ul className="etw-sensors">
        {asset.sensors.map((s) => (
          <li key={s.key} className={`is-${s.state}`}>
            <span>
              <small>{s.label}</small>
              <b>
                {fmt(s.value, s.decimals)}
                {s.unit && <em> {s.unit}</em>}
              </b>
            </span>
            <Spark values={s.history} state={s.state} />
          </li>
        ))}
      </ul>
      <div className="etw-actions">
        <button type="button" className="ntw-btn" onClick={onFly}>
          <LocateFixed size={13} aria-hidden="true" /> Fly here
        </button>
        {asset.tab && asset.record && actions.includes("record") && (
          <button type="button" className="ntw-btn" onClick={() => onOpenRecord(asset.tab, asset.record)}>
            <ExternalLink size={13} aria-hidden="true" /> Open in Dynamics 365
          </button>
        )}
        {actions.includes("ask") && (
          <button type="button" className="ntw-btn etw-primary" onClick={() => onAsk(asset)}>
            <Sparkles size={13} aria-hidden="true" /> Ask the AI Orchestrator
          </button>
        )}
      </div>
      {raise && !asset.alarm?.real && <RaiseReal key={`${raise.story}:${asset.id}`} raise={raise} onRaise={onRaise} />}
    </section>
  );
}

function Alarms({ data, onSelect, list = true, feed = true }) {
  if (!list && !(feed && data.feed.length)) return null;
  return (
    <section className="ntw-card etw-live">
      {list && (
        <>
          <h3>
            <Siren size={15} aria-hidden="true" /> Live alarms {data.alarms.length > 0 && <span className="ntw-count is-bad">{data.alarms.length}</span>}
          </h3>
          {!data.alarms.length && <p className="ntw-muted">Every asset is healthy right now. The agents watch every sensor.</p>}
          <ul className="etw-alarms">
            {data.alarms.slice(0, 6).map((a) => (
              <li key={a.id} className={`is-${a.severity}${a.real ? " is-real" : ""}`}>
                <button type="button" onClick={() => onSelect(a.assetId)}>
                  <span className={`aur-badge ${SEVERITY_TONE[a.severity] ?? "is-muted"}`}>{a.severityLabel}</span>
                  <span className="etw-alarm-text">
                    <b>
                      {a.real && <Radio size={12} className="etw-real-dot" aria-label="Live incident" />}
                      {a.assetName}
                    </b>
                    <small>{a.title}</small>
                    <small className="etw-now">
                      {a.agentName}: {a.stateText}
                    </small>
                  </span>
                  <time>{a.clock}</time>
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
      {feed && data.feed.length > 0 && (
        <>
          <h3 className="etw-sub">
            <Activity size={14} aria-hidden="true" /> The agents at work
          </h3>
          <ol className="etw-feed">
            {data.feed.slice(0, 7).map((e, i) => {
              const Icon = FEED_ICON[e.kind] ?? Bot;
              return (
                <li key={`${e.alarmId}-${e.kind}-${e.at}-${i}`} className={`is-${e.kind}${e.real ? " is-real" : ""}`}>
                  <time>{e.clock}</time>
                  <Icon size={13} aria-hidden="true" />
                  <span>{e.text}</span>
                </li>
              );
            })}
          </ol>
        </>
      )}
    </section>
  );
}

export default function EditionTwin3D({ edition, onNavigate, onAskOrchestrator }) {
  const [mod, setMod] = useState(null);
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  // The scene's own code (loaded on its own): its error stays until a retry, whatever the live data does.
  const [sceneError, setSceneError] = useState(null);
  const [sceneTry, setSceneTry] = useState(0);
  // Opened from a site on the Live Operations map (an ATM): that one, once.
  const [subject, setSubject] = useState(() => {
    const picked = sessionStorage.getItem("twin3d.subject");
    sessionStorage.removeItem("twin3d.subject");
    return picked && /^[A-Za-z0-9_-]{1,40}$/.test(picked) ? picked : null;
  });
  const [selected, setSelected] = useState(null);
  const [lens, setLens] = useState(null);
  const [view, setView] = useState(null);
  const [drawn, setDrawn] = useState(false);
  const [touring, setTouring] = useState(false);
  // What an administrator has the twin show (Admin › Displays); each person's rendering is remembered from there.
  const display = useDisplay(`display.twin-${edition}`, EDITION_TWIN_DISPLAY[edition] ?? EVERYTHING);
  const panels = new Set(display.panels);
  const [quality, setQuality] = useRemembered("twin3d.quality", { start: display.quality, code: EVERYTHING.quality, valid: (q) => q === "high" || q === "low", remember: display.qualitySwitch });
  const subjectRef = useRef(subject);
  subjectRef.current = subject;
  const dataRef = useRef(data);
  dataRef.current = data;

  useEffect(() => {
    const loader = SCENES[edition];
    setSceneError(null);
    if (!loader) return setSceneError("This edition has no 3D digital twin yet");
    let gone = false;
    loader().then(
      (m) => !gone && setMod(m),
      (e) => !gone && setSceneError(`The 3D scene could not be loaded: ${e.message}`),
    );
    return () => {
      gone = true;
    };
  }, [edition, sceneTry]);
  const load = useCallback(() => api.editionTwin(subjectRef.current).then((d) => (setData(d), setError(null)), (e) => setError(e.message)), []);
  const pollMs = display.refreshSeconds * 1000;
  useEffect(() => {
    load();
    const t = setInterval(load, pollMs);
    return () => clearInterval(t);
  }, [load, subject, pollMs]);

  // The scene's views and lenses, the ones offered; the camera focuses on assets from the scene's first view (its hero).
  const views = useMemo(() => (mod?.VIEWS ?? []).filter((v) => !display.views || display.views.includes(v.id)), [mod, display.views]);
  const lenses = useMemo(() => (mod?.LENSES ?? []).filter((l) => !display.lenses || display.lenses.includes(l.id)), [mod, display.lenses]);
  const hero = mod?.VIEWS?.[0] ?? null;
  const start = mod?.VIEWS?.find((v) => v.id === display.startView) ?? hero;
  const anchors = mod?.ANCHORS ?? {};
  useEffect(() => {
    if (start && !view) setView(start);
  }, [start, view]);
  useOnStart(display.startView, () => start && (setTouring(false), setSelected(null), setView({ ...start })));
  useOnStart(display.lens, () => setLens(null));

  const spec = useMemo(() => (data ? { assets: data.assets.map((a) => ({ id: a.id, name: a.name, short: a.short })) } : null), [data]);
  const sceneAssets = useMemo(() => Object.fromEntries((data?.assets ?? []).map((a) => [a.id, { status: a.status, severity: a.severity, alarm: a.alarm, values: Object.fromEntries(a.sensors.map((s) => [s.key, s.value])) }])), [data]);
  const kpis = useMemo(() => Object.fromEntries((data?.kpis ?? []).map((k) => [k.key, k.value])), [data]);
  const asset = data?.assets.find((a) => a.id === selected) ?? null;

  const select = useCallback(
    (id) => {
      setTouring(false);
      setSelected(id);
      const at = anchors[id];
      if (at) setView(focusView(hero, at, mod?.FOCUS?.scale));
    },
    [anchors, hero, mod],
  );
  // The tour: each view in turn, then each asset in alarm (the latest alarms, read as the tour reaches them), round and
  // round (the booth's big screen).
  const tourMs = display.tourSeconds * 1000;
  useEffect(() => {
    if (!touring) return undefined;
    let i = 0;
    const stops = () => [...views.map((v) => ({ view: v })), ...(dataRef.current?.alarms ?? []).slice(0, 3).map((a) => ({ asset: a.assetId }))];
    const step = () => {
      const list = stops();
      if (!list.length) return;
      const s = list[i % list.length];
      i += 1;
      if (s.view) {
        setSelected(null);
        setView({ ...s.view, seconds: 3.2 });
      } else if (anchors[s.asset]) {
        setSelected(s.asset);
        setView({ ...focusView(hero, anchors[s.asset], mod?.FOCUS?.scale), seconds: 3.2 });
      }
    };
    step();
    const t = setInterval(step, tourMs);
    return () => clearInterval(t);
  }, [touring, views, anchors, hero, mod, tourMs]);

  const ask = (a) => {
    const text = a.alarm ? `${a.name}: ${a.alarm.title}. ${a.alarm.stateText}. Make sure it is fixed today: send the right people and partners, keep everyone affected informed, and tell me when it is done.` : `How is ${a.name} doing? Look at its readings and tell me the risk this week and what we should do about it.`;
    sessionStorage.setItem("orc.prefill", JSON.stringify({ text }));
    sessionStorage.removeItem("orc.thread");
    onAskOrchestrator?.();
  };

  // "Raise a real alarm": choose one (the ATM it is on comes on screen first), then raise it from the asset's card.
  const [raising, setRaising] = useState(false);
  const [pending, setPending] = useState(() => {
    // Opened from a site on the Live Operations map (a platform): the camera goes to its asset once the twin is drawn.
    const focus = sessionStorage.getItem("twin3d.focus");
    sessionStorage.removeItem("twin3d.focus");
    return focus && /^[A-Za-z0-9_-]{1,40}$/.test(focus) ? { record: focus } : null;
  });
  useEffect(() => {
    if (!pending || !data || !drawn || (pending.subject && data.subject?.id !== pending.subject)) return;
    setPending(null);
    const id = pending.assetId ?? data.assets.find((a) => String(a.record ?? "").toLowerCase() === pending.record.toLowerCase() || a.id.toLowerCase() === pending.record.toLowerCase())?.id;
    if (id) select(id);
  }, [pending, data, drawn, select]);
  const choose = (r) => {
    setRaising(false);
    setTouring(false);
    if (r.subject && r.subject !== data?.subject?.id) setSubject(r.subject);
    setPending(r);
  };
  const raiseReal = async (r) => {
    await api.boothRun(r.story);
    // The signal hub takes it in a moment: look again sooner than the poll.
    for (const ms of [1200, 2600]) setTimeout(load, ms);
  };
  const raiseOf = (a) => (display.realAlarm ? (data?.raises?.find((r) => r.assetId === a.id && (!r.subject || r.subject === data.subject?.id)) ?? null) : null);

  if (sceneError && !mod) {
    return (
      <div className="ntw-loading etw-failed" role="alert">
        <p>{sceneError}</p>
        {SCENES[edition] && (
          <button type="button" className="ntw-btn" onClick={() => setSceneTry((n) => n + 1)}>
            Try again
          </button>
        )}
      </div>
    );
  }
  if (error && !data) return <div className="ntw-loading">{error}</div>;
  if (!mod || !data) return <div className="ntw-loading">Loading the 3D digital twin…</div>;
  const Scene = mod.default;
  const lensId = lens && lenses.some((l) => l.id === lens) ? lens : lenses.some((l) => l.id === display.lens) ? display.lens : (lenses[0]?.id ?? mod.LENSES?.[0]?.id ?? "operations");
  const detail = asset && panels.has("details") ? asset : null;
  const realAlarms = display.realAlarm && data.raises?.length > 0;
  return (
    <div className={`ntw etw etw-${edition}`} data-raw="">
      <div className="ntw-stage etw-stage">
        <SceneBoundary>
          <TwinCanvas className="etw-canvas" view={view} quality={quality} camera={mod.CAMERA} limits={mod.LIMITS} finish={mod.FINISH} onDrawn={() => setDrawn(true)} idleSpinMs={display.idleSpin * 1000}>
            <Suspense fallback={null}>
              <Scene assets={sceneAssets} selected={selected} onSelect={select} lens={lensId} quality={quality} subject={data.subject?.id ?? null} subjectInfo={data.subject} kpis={kpis} />
            </Suspense>
            {display.hotspots !== "none" && <Hotspots anchors={anchors} assets={sceneAssets} spec={spec} selected={selected} onSelect={select} show={display.hotspots} />}
          </TwinCanvas>
        </SceneBoundary>
        {!drawn && (
          <div className="etw-veil" role="status">
            <LoaderCircle size={22} className="spin" aria-hidden="true" /> Building the 3D digital twin…
          </div>
        )}
        <div className="ntw-top">
          <div className="ntw-title">
            <Gauge size={18} aria-hidden="true" />
            <span>
              <b>{data.subject ? `${data.subject.name}` : data.title}</b>
              <small>
                {data.organisation} · 3D digital twin · live {clockOf(data.now)}
              </small>
            </span>
          </div>
          {panels.has("kpis") && <Kpis kpis={data.kpis} />}
        </div>
        {panels.has("assets") && (
          <div className="ntw-left etw-left">
            <AssetList data={data} selected={selected} onSelect={select} />
          </div>
        )}
        {(detail || panels.has("alarms") || (panels.has("feed") && data.feed.length > 0)) && (
          <div className="ntw-right etw-right">
            {detail ? <Detail asset={detail} raise={raiseOf(detail)} onClose={() => setSelected(null)} onFly={() => select(detail.id)} onOpenRecord={(tab, id) => onNavigate?.("guests", `${tab}:${id}`)} onAsk={ask} onRaise={raiseReal} onWatch={() => onNavigate?.("showcase")} actions={display.actions} /> : <Alarms data={data} onSelect={select} list={panels.has("alarms")} feed={panels.has("feed")} />}
            {detail && data.alarms.length > 0 && <Alarms data={data} onSelect={select} list={panels.has("alarms")} feed={panels.has("feed")} />}
          </div>
        )}
        <div className="ntw-dock etw-dock">
          <div className="ntw-dock-row">
            {data.subjects && (
              <label className="ntw-chips etw-subject">
                <CircleAlert size={13} aria-hidden="true" />
                <select value={data.subject?.id ?? ""} onChange={(e) => (setSubject(e.target.value), setSelected(null))} aria-label={data.subject?.label ?? "Which one"}>
                  {data.subjects.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.status === "alarm" ? "● " : s.status === "warn" ? "◐ " : ""}
                      {s.name}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {views.length > 0 && (
              <div className="ntw-chips" role="group" aria-label="Fly to">
                <LocateFixed size={13} aria-hidden="true" />
                {views.map((v) => (
                  <button key={v.id} type="button" aria-pressed={view?.id === v.id} onClick={() => (setTouring(false), setSelected(null), setView({ ...v }))}>
                    {v.label}
                  </button>
                ))}
              </div>
            )}
          </div>
          <div className="ntw-dock-row">
            {lenses.length > 1 && (
              <div className="ntw-chips" role="group" aria-label="Lens">
                <Layers size={13} aria-hidden="true" />
                {lenses.map((l) => (
                  <button key={l.id} type="button" aria-pressed={l.id === lensId} onClick={() => setLens(l.id)}>
                    {l.label}
                  </button>
                ))}
              </div>
            )}
            {(realAlarms || display.tour || display.qualitySwitch) && (
              <div className="ntw-chips" role="group" aria-label="Tour and quality">
                {realAlarms && (
                  <button type="button" className="etw-raise-chip" aria-pressed={raising} aria-expanded={raising} onClick={() => setRaising((v) => !v)} title="Send one of the Showcase's alarms for real, from the monitoring system: the agents start its runbook">
                    <Siren size={11} aria-hidden="true" /> Real alarm
                  </button>
                )}
                {display.tour && (
                  <button type="button" aria-pressed={touring} onClick={() => setTouring((v) => !v)} title="Cycle the views and the alarms, for the big screen">
                    {touring ? <Square size={11} aria-hidden="true" /> : <Play size={11} aria-hidden="true" />} Tour
                  </button>
                )}
                {display.qualitySwitch && (
                  <button type="button" onClick={() => setQuality((q) => (q === "high" ? "low" : "high"))} title="High: shadows and ambient occlusion. Low: lighter on the graphics card.">
                    {quality === "high" ? "High quality" : "Fast"}
                  </button>
                )}
              </div>
            )}
          </div>
          {raising && realAlarms && (
            <div className="ntw-card etw-raises" role="dialog" aria-label="Raise a real alarm">
              <h3>
                <Siren size={14} aria-hidden="true" /> Raise a real alarm
              </h3>
              <p className="ntw-muted">Choose one: the camera flies to it, then raise it from its card. The AI agents run its runbook for real.</p>
              <ul>
                {data.raises.map((r) => (
                  <li key={r.story}>
                    <button type="button" onClick={() => choose(r)}>
                      <span className={`aur-badge ${SEVERITY_TONE[r.severity] ?? "is-muted"}`}>{r.severityLabel}</span>
                      <span>
                        <b>{r.subject ? `${r.object} · ${r.assetName}` : r.assetName}</b>
                        <small>{r.problem}</small>
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
