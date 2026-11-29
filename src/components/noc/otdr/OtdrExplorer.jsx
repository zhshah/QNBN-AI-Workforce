import { useCallback, useEffect, useMemo, useState } from "react";
import { Cable, ListFilter, Radar, Search, Sparkles } from "lucide-react";
import { useLive } from "../../../api.js";
import { ago, num } from "../../qnbn/qnbnKit.jsx";
import { nocApi } from "../nocApi.js";
import { WorkforcePanel } from "../workforce/WorkforcePanel.jsx";
import BreakLocator from "./BreakLocator.jsx";
import OtdrTrace from "./OtdrTrace.jsx";
import { EventTable, km, STATUS_TEXT, STATUS_TONE } from "./otdrKit.jsx";
import "./otdr.css";

const PREVENT = "noc.prevent";
const FINAL = new Set(["completed", "rejected", "cancelled"]);
const degrading = (c) => c?.monitor === "degraded" || c?.monitor === "water";

const FILTERS = [
  { id: "all", label: "All" },
  { id: "faults", label: "Faults", tone: "is-bad", test: (c) => ["break", "degraded", "water"].includes(c.monitor) },
  { id: "break", label: "Cut", tone: "is-bad", test: (c) => c.monitor === "break" },
  { id: "degraded", label: "Degrading", tone: "is-warn", test: (c) => c.monitor === "degraded" || c.monitor === "water" },
  { id: "watch", label: "DAS watch", tone: "is-warn", test: (c) => c.monitor === "watch" },
  { id: "ok", label: "Healthy", test: (c) => c.monitor === "ok" },
];

/**
 * The NOC's "Fibre monitoring (OTDR)" tab: every cable QNBN's RFTS tests (cut and degrading first), the selected
 * cable's live trace against its reference (1310/1550 nm, either end, zoom by dragging), its events, and where a break
 * is on the ground. On a degrading cable, "Fix it before it breaks" hands the preventive repair to the AI workforce
 * (noc.prevent: Aya, Basel, Ziad, the duty NOC manager and Rania). "Open in Live Operations" goes to the twin's map.
 */
export default function OtdrExplorer({ onNavigate, onOpenWorkflow = null }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("all");
  const [selected, setSelected] = useState(null);
  const [trace, setTrace] = useState(null);
  const [focus, setFocus] = useState(null);
  const [event, setEvent] = useState(null);

  const load = useCallback(async () => {
    try {
      setData(await nocApi.get("otdr/cables"));
      setError(null);
    } catch (e) {
      setError(e.message);
    }
  }, []);
  useEffect(() => {
    load();
    const t = setInterval(load, 20_000);
    return () => clearInterval(t);
  }, [load]);
  useLive("noc.otdr.updated", load);
  useLive("network.updated", load);

  // The first cable in fault (or the first one) until the duty engineer picks another.
  useEffect(() => {
    if (data && (!selected || !data.cables.some((c) => c.id === selected))) setSelected(data.cables[0]?.id ?? null);
  }, [data, selected]);
  useEffect(() => {
    setTrace(null);
    setEvent(null);
    setFocus(null);
  }, [selected]);

  const cables = useMemo(() => {
    const f = FILTERS.find((x) => x.id === filter) ?? FILTERS[0];
    const q = query.trim().toLowerCase();
    return (data?.cables ?? []).filter((c) => (!f.test || f.test(c)) && (!q || `${c.id} ${c.name} ${c.fromName} ${c.toName} ${c.ring}`.toLowerCase().includes(q)));
  }, [data, filter, query]);
  const counts = useMemo(() => Object.fromEntries(FILTERS.map((f) => [f.id, (data?.cables ?? []).filter((c) => !f.test || f.test(c)).length])), [data]);
  const current = data?.cables.find((c) => c.id === selected) ?? null;
  const chooseEvent = useCallback((e) => {
    if (!e) return;
    setEvent(e.n);
    setFocus({ km: e.km, type: e.type, key: `${e.n}:${Date.now()}` });
  }, []);

  if (error && !data) return <div className="aur-empty">The RFTS could not be read: {error}</div>;
  if (!data) return <div className="aur-empty aur-scan">Reading QNBN's Remote Fibre Test System…</div>;
  const s = data.summary;
  const faultHere = current && ["break", "degraded", "water"].includes(current.monitor);
  return (
    <div className="otdr-explorer">
      <header className="otdr-head">
        <div>
          <div className="aur-eyebrow">
            <span className="aur-pulse" style={{ "--pulse": s.breaks ? "var(--bad)" : s.degraded + s.water ? "var(--warn)" : "var(--ok)" }} /> RFTS · live
          </div>
          <h2>Fibre monitoring (OTDR)</h2>
          <p>
            {s.rtus} remote test units test {num(s.monitoredFibres)} dark fibres on {s.cables} cables · {num(s.fibreKm)} fibre-km · {num(s.routeKm)} km of route · last cycle {ago(data.at)}
          </p>
        </div>
        <div className="otdr-kpis" role="list" aria-label="Fibre monitoring figures">
          <div className="otdr-kpi" role="listitem">
            <span>Cables</span>
            <b>{s.cables}</b>
          </div>
          <div className={`otdr-kpi ${s.breaks ? "is-bad" : "is-ok"}`} role="listitem">
            <span>Breaks</span>
            <b>{s.breaks}</b>
          </div>
          <div className={`otdr-kpi ${s.degraded + s.water ? "is-warn" : "is-ok"}`} role="listitem">
            <span>Degrading</span>
            <b>{s.degraded + s.water}</b>
          </div>
          <div className={`otdr-kpi ${s.watch ? "is-warn" : "is-ok"}`} role="listitem">
            <span>DAS watch</span>
            <b>{s.watch}</b>
          </div>
          <div className="otdr-kpi is-ok" role="listitem">
            <span>Healthy</span>
            <b>{s.ok}</b>
          </div>
        </div>
      </header>

      <div className="otdr-layout">
        <aside className="aur-card otdr-cables" aria-label="Monitored cables">
          <header className="aur-card-head">
            <Cable size={16} aria-hidden="true" />
            <div>
              <h3>Monitored cables</h3>
              <div className="aur-card-sub">faults first · tested every few minutes</div>
            </div>
          </header>
          <div className="aur-card-body">
            <label className="otdr-search">
              <Search size={14} aria-hidden="true" />
              <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Cable, place or ring" aria-label="Search the cables" />
            </label>
            <div className="otdr-chips" role="group" aria-label="Filter by state">
              <ListFilter size={14} aria-hidden="true" style={{ color: "var(--ink-3)", alignSelf: "center" }} />
              {FILTERS.map((f) => (
                <button key={f.id} type="button" className={`otdr-chip ${f.tone ?? ""}`} aria-pressed={filter === f.id} onClick={() => setFilter(f.id)}>
                  {f.label} <b>{counts[f.id]}</b>
                </button>
              ))}
            </div>
            <ul className="otdr-list">
              {cables.map((c) => (
                <li key={c.id}>
                  <button type="button" className={`otdr-cable is-${c.monitor}`} aria-current={c.id === selected} onClick={() => setSelected(c.id)}>
                    <span className="otdr-cable-top">
                      <b>{c.id}</b>
                      <span className={`aur-badge ${STATUS_TONE[c.monitor] ?? "is-ok"}`}>{STATUS_TEXT[c.monitor] ?? c.monitor}</span>
                    </span>
                    <span className="otdr-cable-name">{c.name}</span>
                    <span className="otdr-cable-result">{c.lastTest.result}</span>
                    {c.mission && !FINAL.has(c.mission.status) ? (
                      <span className="otdr-cable-fix is-live">
                        <Sparkles size={11} aria-hidden="true" /> Preventive repair under way · {c.mission.id}
                      </span>
                    ) : degrading(c) ? (
                      <span className="otdr-cable-fix">
                        <Sparkles size={11} aria-hidden="true" /> Fix it before it breaks
                      </span>
                    ) : null}
                    <span className="otdr-cable-meta">
                      {c.tier} · {c.fibres} f · {km(c.lengthKm, 1)} km · {c.liveDbPerKm != null ? `${c.liveDbPerKm.toFixed(3)} dB/km` : `${c.attenuationDbKm.toFixed(3)} dB/km`} · {ago(c.lastTest.at)}
                    </span>
                  </button>
                </li>
              ))}
              {!cables.length && <li className="aur-empty">No cable matches.</li>}
            </ul>
          </div>
        </aside>

        <section className="otdr-main" aria-label="The selected cable">
          {selected && <OtdrTrace segmentId={selected} focus={focus} onTrace={setTrace} selected={event} onSelect={chooseEvent} />}
          <div className="otdr-row">
            <section className="aur-card">
              <header className="aur-card-head">
                <Radar size={16} aria-hidden="true" />
                <div>
                  <h3>Events{trace ? ` · ${trace.wavelength} nm from ${trace.fromName}` : ""}</h3>
                  <div className="aur-card-sub">{trace ? `${trace.events.length} events · click one to zoom the trace on it` : "reading the trace…"}</div>
                </div>
              </header>
              <div className="aur-card-body">{trace ? <EventTable events={trace.events} selected={event} onSelect={chooseEvent} /> : <div className="aur-empty aur-scan">Reading the events…</div>}</div>
            </section>
            {selected && (faultHere || current?.monitor === "watch" ? <BreakLocator segmentId={selected} onNavigate={onNavigate} /> : <CableFacts cable={current} trace={trace} />)}
          </div>
          {selected && current && (degrading(current) || current.mission) && (
            <WorkforcePanel
              key={selected}
              context={{ kind: "cable", id: selected, label: `Preventive repair on ${selected}` }}
              playbook={degrading(current) ? { id: PREVENT, args: { segment: selected }, label: "Fix it before it breaks" } : null}
              onOpenWorkflow={onOpenWorkflow}
              title="Fix it before it breaks"
              limit={3}
            />
          )}
        </section>
      </div>
    </div>
  );
}

/** A healthy cable's card: what the RFTS knows of it. */
function CableFacts({ cable, trace }) {
  if (!cable) return null;
  return (
    <section className="aur-card otdr-locator">
      <header className="aur-card-head">
        <Cable size={16} aria-hidden="true" />
        <div>
          <h3>{cable.id}</h3>
          <div className="aur-card-sub">{cable.name}</div>
        </div>
        <div className="aur-actions">
          <span className="aur-badge is-ok">No fault</span>
        </div>
      </header>
      <div className="aur-card-body">
        <div className="otdr-loc-hero">
          <div className="otdr-loc-fig">
            <span>Fibre length</span>
            <b>{km(cable.opticalKm, 3)} km</b>
            <small>{km(cable.lengthKm, 1)} km of route</small>
          </div>
          <div className="otdr-loc-fig">
            <span>Loss at 1550 nm</span>
            <b>{km(cable.lastTest.lossDb, 2)} dB</b>
            <small>reference {km(cable.lastTest.referenceDb, 2)} dB</small>
          </div>
          <div className="otdr-loc-fig">
            <span>Monitored</span>
            <b>{cable.monitoredFibres.length} fibres</b>
            <small>{cable.monitoredFibres.join(" · ")}</small>
          </div>
        </div>
        <ul className="otdr-facts">
          <li>
            <span>Remote test unit</span>
            <span>
              <b className="aur-mono">{cable.rtu}</b> port {cable.port} at {cable.fromName}
            </span>
          </li>
          <li>
            <span>Route</span>
            <span>
              {cable.fromName} → {cable.toName} · {cable.ring} · {cable.tier}
            </span>
          </li>
          <li>
            <span>Splice closures</span>
            <span>{cable.closures} on the route, each with its slack loop in a manhole</span>
          </li>
          <li>
            <span>Circuits riding it</span>
            <span>{cable.circuits != null ? `${cable.circuits} key circuits (${cable.critical ?? 0} critical)` : "–"}</span>
          </li>
          {trace && (
            <li>
              <span>Last test</span>
              <span>{trace.summary}</span>
            </li>
          )}
        </ul>
      </div>
    </section>
  );
}
