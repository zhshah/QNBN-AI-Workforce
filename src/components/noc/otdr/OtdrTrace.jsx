import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Activity, CircleCheck, RotateCcw, TriangleAlert, ZoomIn, ZoomOut } from "lucide-react";
import { useLive } from "../../../api.js";
import { nocApi } from "../nocApi.js";
import { chipOf, clock, EVENT_LABEL, km, STATUS_TEXT, TraceChart } from "./otdrKit.jsx";
import "./otdr.css";

const SUMMARY_TONE = { cut: "is-bad", degraded: "is-warn", water: "is-warn", at_risk: "is-warn", ok: "is-ok" };
const shortSite = (name) => String(name ?? "").replace(/ (CO|POP)$/, "");

/**
 * A cable's live OTDR trace from QNBN's RFTS against its as-built reference: 1310 or 1550 nm, from either end, events
 * marked, zoom by dragging (the zoomed stretch is re-read at full resolution). `compact` for the war room; `focus`
 * ({ km, key }) zooms on an event; `onTrace(trace)` hands the trace to a page that shows its events.
 */
export default function OtdrTrace({ segmentId, compact = false, focus = null, onTrace = null, selected = null, onSelect = null, card = true }) {
  const [wavelength, setWavelength] = useState(1550);
  const [reverse, setReverse] = useState(false);
  const [ends, setEnds] = useState(null);
  const [trace, setTrace] = useState(null);
  const [zoom, setZoom] = useState(null);
  const [detail, setDetail] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const reported = useRef(onTrace);
  reported.current = onTrace;
  const current = useRef(segmentId);
  current.current = segmentId;
  const wanted = useRef(wavelength);
  wanted.current = wavelength;
  const origin = reverse && ends?.segmentId === segmentId ? ends.b : null;

  // A new cable: back to the whole trace from its own end.
  useEffect(() => {
    setTrace(null);
    setEnds(null);
    setReverse(false);
    setZoom(null);
    setDetail(null);
    setError(null);
  }, [segmentId]);

  const load = useCallback(async () => {
    if (!segmentId) return;
    try {
      const t = await nocApi.get(`otdr/${encodeURIComponent(segmentId)}`, { wavelength, from: origin ?? undefined });
      if (String(t.segmentId).toUpperCase() !== String(current.current).toUpperCase() || t.wavelength !== wanted.current) return;
      setTrace(t);
      setError(null);
      if (!origin) setEnds((e) => (e?.segmentId === segmentId ? e : { segmentId, a: t.from, aName: t.fromName, b: t.to, bName: t.toName }));
      reported.current?.(t);
    } catch (e) {
      setError(e.message);
    }
  }, [segmentId, wavelength, origin]);
  useEffect(() => {
    load();
    const timer = setInterval(load, 20_000);
    return () => clearInterval(timer);
  }, [load]);
  useLive("noc.otdr.updated", load);
  useLive("network.updated", load);

  // The zoomed stretch at full resolution, read once the drag settles.
  useEffect(() => {
    if (!zoom || !segmentId) return undefined;
    let live = true;
    setBusy(true);
    const t = setTimeout(async () => {
      try {
        const d = await nocApi.get(`otdr/${encodeURIComponent(segmentId)}`, { wavelength, from: origin ?? undefined, startKm: zoom[0].toFixed(5), endKm: zoom[1].toFixed(5) });
        if (live) setDetail({ range: zoom, data: d });
      } catch {
        /* the overview stays */
      } finally {
        if (live) setBusy(false);
      }
    }, 160);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [zoom, segmentId, wavelength, origin, trace?.acquisition?.at]);

  // An event chosen elsewhere (the event table): zoom on it.
  const traceNow = useRef(trace);
  traceNow.current = trace;
  useEffect(() => {
    const t = traceNow.current;
    if (!focus || !t) return;
    const full = t.window.fullKm;
    const half = focus.type === "launch" ? Math.max(0.03, full * 0.01) : Math.max(0.04, Math.min(0.4, full * 0.025));
    const a = Math.max(0, focus.km - half);
    setZoom([a, Math.min(full, a + 2 * half)]);
  }, [focus?.key, focus]);

  const flip = (next) => {
    setReverse(next);
    setZoom(null);
    setDetail(null);
  };
  const view = detail && zoom && detail.range === zoom && detail.data.from === trace?.from && detail.data.wavelength === trace?.wavelength ? detail.data : trace;
  const markers = useMemo(() => {
    if (!trace) return [];
    let splice = 0;
    const list = trace.events.map((e) => {
      if (e.type === "splice") splice += 1;
      const loss = e.lossDb == null ? "" : ` · ${e.lossDb.toFixed(3)} dB`;
      return { n: e.n, x: e.km, type: e.fault && e.type === "splice" ? e.fault : e.type, fault: Boolean(e.fault), label: chipOf(e, splice), tip: `${EVENT_LABEL[e.type] ?? e.type} at ${e.km.toFixed(3)} km${loss}${e.closureId ? ` · ${e.closureId}` : ""}` };
    });
    if (trace.watch) list.push({ n: "watch", key: "watch", x: trace.watch.km, type: "watch", fault: true, label: "DAS", tip: trace.watch.note });
    return list;
  }, [trace]);

  if (!segmentId) return null;
  const shell = (children) => <section className={`otdr-trace${card ? " is-card" : ""}`}>{children}</section>;
  if (error && !trace) return shell(<div className="aur-empty">The RFTS trace of {segmentId} could not be read: {error}</div>);
  if (!trace) return shell(<div className="aur-empty aur-scan">Reading {segmentId}'s OTDR trace from the RFTS…</div>);

  const full = [0, trace.window.fullKm];
  const range = zoom;
  const span = range ? range[1] - range[0] : full[1];
  const setZoomTo = (centre, width) => {
    if (width >= full[1] * 0.98) return setZoom(null);
    const w = Math.max(0.004, width);
    const a = Math.max(0, Math.min(full[1] - w, centre - w / 2));
    setZoom([a, a + w]);
  };
  const centre = range ? (range[0] + range[1]) / 2 : full[1] / 2;
  const status = trace.status;
  const tone = SUMMARY_TONE[status] ?? "is-ok";
  const shades = [{ from: 0, to: (trace.acquisition.deadZones?.attenuationM ?? 0) / 1000, label: "Dead zone", kind: "dead" }];
  const series = [
    { key: "ref", label: "Reference", tone: "ref", points: view.baseline },
    { key: "live", label: "Live", tone: "live", points: view.points },
  ];
  const height = compact ? 220 : 320;
  return shell(
    <>
      <div className="otdr-trace-bar">
        <div className="otdr-trace-title">
          <b>
            <Activity size={16} aria-hidden="true" /> {trace.segmentId} · OTDR at {trace.wavelength} nm
            <span className={`aur-badge ${tone}`}>{STATUS_TEXT[status] ?? status}</span>
          </b>
          <span>
            {trace.fromName} → {trace.toName} · {km(trace.opticalKm, 3)} km of fibre over {km(trace.routeKm, 1)} km of route · {trace.tier} · {trace.fibres} fibres
          </span>
        </div>
        <div className="otdr-controls">
          <div className="otdr-seg" role="group" aria-label="Wavelength">
            {[1310, 1550].map((w) => (
              <button key={w} type="button" aria-pressed={wavelength === w} onClick={() => setWavelength(w)}>
                {w} nm
              </button>
            ))}
          </div>
          {ends?.segmentId === segmentId && (
            <div className="otdr-seg" role="group" aria-label="Direction">
              <button type="button" aria-pressed={!reverse} onClick={() => flip(false)} title={`Measured from ${ends.aName}`}>
                A→B{compact ? "" : ` · ${shortSite(ends.aName)}`}
              </button>
              <button type="button" aria-pressed={reverse} onClick={() => flip(true)} title={`Measured from ${ends.bName}`}>
                B→A{compact ? "" : ` · ${shortSite(ends.bName)}`}
              </button>
            </div>
          )}
          {!compact && (
            <>
              <button type="button" className="otdr-icon-btn" aria-label="Zoom in" title="Zoom in" onClick={() => setZoomTo(centre, span / 2)}>
                <ZoomIn size={15} aria-hidden="true" />
              </button>
              <button type="button" className="otdr-icon-btn" aria-label="Zoom out" title="Zoom out" disabled={!range} onClick={() => setZoomTo(centre, span * 2)}>
                <ZoomOut size={15} aria-hidden="true" />
              </button>
            </>
          )}
          <button type="button" className="otdr-icon-btn" aria-label="Whole trace" title="Whole trace" disabled={!range} onClick={() => setZoom(null)}>
            <RotateCcw size={15} aria-hidden="true" />
          </button>
        </div>
      </div>
      <p className={`otdr-summary ${tone}`}>
        {status === "ok" ? <CircleCheck size={15} aria-hidden="true" /> : <TriangleAlert size={15} aria-hidden="true" />}
        <span>{trace.summary}</span>
      </p>
      <TraceChart
        series={series}
        markers={markers}
        range={range}
        full={full}
        onZoom={setZoom}
        height={height}
        shades={shades}
        selected={selected}
        onSelect={(n) => onSelect?.(trace.events.find((e) => e.n === n) ?? null)}
        label={`OTDR trace of ${trace.segmentId} at ${trace.wavelength} nm from ${trace.fromName}: ${trace.summary}`}
        xTitle={`Distance from ${trace.fromName} (km of fibre)`}
        busy={busy}
        compact={compact}
      />
      <div className="otdr-legend">
        <span style={{ "--otdr-c": "var(--otdr-live)" }}>
          <i />
          Live · {clock(trace.acquisition.at)}
        </span>
        <span style={{ "--otdr-c": "var(--otdr-ref)" }}>
          <i className="is-dashed" />
          Reference · {new Date(trace.reference.at).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Qatar" })}
        </span>
        <span>
          {km(trace.totalLossDb, 2)} dB end to end{trace.deltaDb != null ? ` (${trace.deltaDb >= 0 ? "+" : ""}${trace.deltaDb.toFixed(2)} vs reference)` : ""}
        </span>
        {range && <span>Zoom {km(range[0], 3)} – {km(range[1], 3)} km</span>}
      </div>
      {!compact && (
        <div className="otdr-meta">
          <span>
            <b>{trace.acquisition.rtu}</b> port {trace.acquisition.port} · {trace.acquisition.fibre}
          </span>
          <span>
            pulse <b>{trace.acquisition.pulse}</b> · range {trace.acquisition.rangeKm} km · {trace.acquisition.averagingS} s averaging
          </span>
          <span>
            IOR {trace.acquisition.ior} · {km(trace.attenuationDbKm, 3)} dB/km · dynamic range {trace.acquisition.dynamicRangeDb} dB
          </span>
          <span>
            slack {trace.slackPct}% + {trace.loopsM} m of loops · {trace.acquisition.mode}
          </span>
        </div>
      )}
    </>,
  );
}
