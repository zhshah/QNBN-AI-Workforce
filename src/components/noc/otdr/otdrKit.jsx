import { useLayoutEffect, useMemo, useRef, useState } from "react";

/** Pieces the OTDR views share: the trace chart (SVG, zoom by dragging), the event table and small formats. */

export const EVENT_LABEL = { launch: "Launch connector", splice: "Fusion splice", connector: "Connector", bend: "Loss step (bend)", break: "Break", end: "End of fibre" };
export const STATUS_TEXT = { ok: "Healthy", cut: "Cut", break: "Break", degraded: "Degrading", water: "Water ingress", at_risk: "DAS watch", watch: "DAS watch" };
export const STATUS_TONE = { ok: "is-ok", cut: "is-bad", break: "is-bad", degraded: "is-warn", water: "is-warn", at_risk: "is-warn", watch: "is-warn" };
export const km = (v, d = 3) => (v == null || Number.isNaN(Number(v)) ? "–" : Number(v).toFixed(d));
export const db = (v, d = 2) => (v == null || Number.isNaN(Number(v)) ? "–" : Number(v).toFixed(d));
export const signed = (v, d = 2) => (v == null ? "–" : `${v > 0 ? "+" : ""}${Number(v).toFixed(d)}`);
export const clock = (iso) => (iso ? new Date(iso).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", second: "2-digit", timeZone: "Asia/Qatar" }) : "–");
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

export function niceStep(span, target) {
  const raw = Math.max(1e-6, span / Math.max(1, target));
  const pow = 10 ** Math.floor(Math.log10(raw));
  return ([1, 2, 5, 10].find((k) => k * pow >= raw) ?? 10) * pow;
}
const decimals = (step) => (step >= 1 ? 0 : step >= 0.1 ? 1 : step >= 0.01 ? 2 : 3);

/** An element's width, kept current. */
export function useWidth(ref) {
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    const read = () => setWidth(Math.round(el.clientWidth));
    read();
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref]);
  return width;
}

/** A series' value at a distance (linear between its samples); null outside it. */
function valueAt(points, x) {
  if (!points?.length || x < points[0][0] || x > points.at(-1)[0]) return null;
  let lo = 0;
  let hi = points.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (points[mid][0] <= x) lo = mid;
    else hi = mid;
  }
  const [x0, y0] = points[lo];
  const [x1, y1] = points[hi];
  return x1 === x0 ? y0 : y0 + ((y1 - y0) * (x - x0)) / (x1 - x0);
}

/** A marker's chip label: L, S1… for splices, C for connectors, B for a break, E for the end, ! for a loss step. */
export function chipOf(e, spliceNo) {
  if (e.type === "launch") return "L";
  if (e.type === "end") return "E";
  if (e.type === "break") return "B";
  if (e.type === "bend") return "!";
  if (e.type === "connector") return "C";
  return `S${spliceNo}`;
}

/**
 * The OTDR trace chart: dB against km, any number of series (live, reference, A→B, B→A), event markers with chips,
 * shaded leads and dead zone. Drag across it to zoom to that stretch (`onZoom([km0, km1])`), double-click or Escape to
 * go back (`onZoom(null)`); + and − zoom, the arrow keys pan. Hover reads every series at the cursor.
 */
export function TraceChart({ series, markers = [], range = null, full, onZoom, height = 300, shades = [], selected = null, onSelect = null, label, xTitle = "Distance (km)", busy = false, compact = false }) {
  const wrap = useRef(null);
  const width = useWidth(wrap);
  const [hover, setHover] = useState(null);
  const [drag, setDrag] = useState(null);
  const [x0, x1] = range ?? full;
  const pad = { l: 44, r: 12, t: compact ? 24 : 30, b: compact ? 26 : 34 };
  const W = Math.max(width, 240);
  const H = height;
  const plotW = W - pad.l - pad.r;
  const plotH = H - pad.t - pad.b;
  const visible = useMemo(() => {
    const margin = (x1 - x0) * 0.02;
    return series.map((s) => ({ ...s, pts: (s.points ?? []).filter(([x]) => x >= x0 - margin && x <= x1 + margin) }));
  }, [series, x0, x1]);
  const [y0, y1] = useMemo(() => {
    const ys = visible.flatMap((s) => s.pts.map((p) => p[1])).sort((a, b) => a - b);
    if (!ys.length) return [0, 40];
    const lo = ys[Math.floor(ys.length * 0.004)];
    const hi = ys.at(-1);
    const span = Math.max(0.4, hi - lo);
    return [lo - span * 0.06, hi + span * 0.1];
  }, [visible]);
  const X = (v) => pad.l + ((v - x0) / (x1 - x0 || 1)) * plotW;
  const Y = (v) => pad.t + (1 - (clamp(v, y0, y1) - y0) / (y1 - y0 || 1)) * plotH;
  const kmAt = (px) => x0 + ((px - pad.l) / plotW) * (x1 - x0);
  const path = (pts) => {
    let d = "";
    for (const [x, y] of pts) d += `${d ? "L" : "M"}${X(x).toFixed(1)},${Y(y).toFixed(1)}`;
    return d;
  };
  const xStep = niceStep(x1 - x0, plotW / 92);
  const yStep = niceStep(y1 - y0, plotH / 38);
  const xTicks = [];
  for (let v = Math.ceil(x0 / xStep) * xStep; v <= x1 + 1e-9 && xTicks.length < 40; v += xStep) xTicks.push(v);
  const yTicks = [];
  for (let v = Math.ceil(y0 / yStep) * yStep; v <= y1 + 1e-9 && yTicks.length < 30; v += yStep) yTicks.push(v);
  // Chips that would overlap go to a second row.
  const placed = [];
  const shown = markers
    .filter((m) => m.x >= x0 - 1e-9 && m.x <= x1 + 1e-9)
    .sort((a, b) => a.x - b.x)
    .map((m) => {
      const px = X(m.x);
      const row = placed.length && px - placed.at(-1).px < 24 && placed.at(-1).row === 0 ? 1 : 0;
      placed.push({ px, row });
      return { ...m, px, row };
    });
  const localX = (e) => e.clientX - wrap.current.getBoundingClientRect().left;
  const inPlot = (px) => px >= pad.l && px <= W - pad.r;
  const onPointerDown = (e) => {
    if (e.button !== 0) return;
    const px = localX(e);
    if (!inPlot(px)) return;
    wrap.current.setPointerCapture?.(e.pointerId);
    setDrag({ from: px, to: px });
  };
  const onPointerMove = (e) => {
    const px = localX(e);
    setHover(inPlot(px) ? px : null);
    if (drag) setDrag({ ...drag, to: clamp(px, pad.l, W - pad.r) });
  };
  const onPointerUp = () => {
    if (!drag) return;
    const a = Math.min(drag.from, drag.to);
    const b = Math.max(drag.from, drag.to);
    setDrag(null);
    if (b - a > 8) onZoom?.([kmAt(a), kmAt(b)]);
  };
  const span = x1 - x0;
  const fullSpan = full[1] - full[0];
  const zoomTo = (centre, width) => {
    if (width >= fullSpan * 0.98) return onZoom?.(null);
    const w = Math.max(0.004, width);
    const a = clamp(centre - w / 2, full[0], full[1] - w);
    onZoom?.([a, a + w]);
  };
  const onKeyDown = (e) => {
    const centre = (x0 + x1) / 2;
    if (e.key === "Escape" || e.key === "0") onZoom?.(null);
    else if (e.key === "+" || e.key === "=") zoomTo(centre, span / 2);
    else if (e.key === "-" || e.key === "_") zoomTo(centre, span * 2);
    else if (e.key === "ArrowLeft" && range) zoomTo(centre - span * 0.2, span);
    else if (e.key === "ArrowRight" && range) zoomTo(centre + span * 0.2, span);
    else return;
    e.preventDefault();
  };
  const hoverKm = hover != null ? kmAt(hover) : null;
  const readings = hoverKm == null ? [] : visible.map((s) => ({ key: s.key, label: s.label, tone: s.tone, y: valueAt(s.pts, hoverKm) })).filter((r) => r.y != null);
  const near = hover != null ? shown.find((m) => Math.abs(m.px - hover) < 6) : null;
  const tipLeft = hover != null ? (hover > W - 190 ? hover - 168 : hover + 12) : 0;
  return (
    <div
      ref={wrap}
      className="otdr-chart"
      tabIndex={0}
      role="group"
      aria-label={`${label}. Drag across the trace to zoom; double-click or Escape to see all of it; + and − zoom, the arrow keys pan.`}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={() => setDrag(null)}
      onPointerLeave={() => setHover(null)}
      onDoubleClick={() => onZoom?.(null)}
      onKeyDown={onKeyDown}
    >
      <svg viewBox={`0 0 ${W} ${H}`} height={H} role="img" aria-label={label}>
        <g className="otdr-grid">
          {xTicks.map((v) => (
            <line key={`x${v}`} x1={X(v)} y1={pad.t} x2={X(v)} y2={H - pad.b} />
          ))}
          {yTicks.map((v) => (
            <line key={`y${v}`} x1={pad.l} y1={Y(v)} x2={W - pad.r} y2={Y(v)} />
          ))}
        </g>
        {shades
          .filter((s) => s.to >= x0 && s.from <= x1)
          .map((s) => {
            const a = X(Math.max(s.from, x0));
            const b = X(Math.min(s.to, x1));
            return (
              <g key={`${s.label}-${s.from}`}>
                <rect x={a} y={pad.t} width={Math.max(1, b - a)} height={plotH} className={`otdr-shade${s.kind === "dead" ? " is-dead" : ""}`} />
                {b - a > 64 && (
                  <text x={(a + b) / 2} y={H - pad.b - 6} textAnchor="middle" className="otdr-shade-label">
                    {s.label}
                  </text>
                )}
              </g>
            );
          })}
        <g className="otdr-axis">
          {xTicks.map((v) => (
            <text key={`xt${v}`} x={X(v)} y={H - pad.b + 14} textAnchor="middle">
              {v.toFixed(decimals(xStep))}
            </text>
          ))}
          {yTicks.map((v) => (
            <text key={`yt${v}`} x={pad.l - 7} y={Y(v) + 3.5} textAnchor="end">
              {v.toFixed(decimals(yStep))}
            </text>
          ))}
          {!compact && (
            <text x={W - pad.r} y={H - 5} textAnchor="end" className="otdr-axis-title">
              {xTitle}
            </text>
          )}
          <text x={6} y={pad.t - 10} textAnchor="start" className="otdr-axis-title">
            dB
          </text>
        </g>
        {visible.map((s) => (
          <path key={s.key} d={path(s.pts)} className={`otdr-line is-${s.tone}`} />
        ))}
        {shown.map((m) => {
          const top = pad.t - 18 + m.row * 15;
          const w = Math.max(16, String(m.label).length * 6.4 + 8);
          return (
            <g
              key={`${m.key ?? m.n}-${m.x}`}
              className={`otdr-mark is-${m.type}${m.fault ? " is-fault" : ""}${selected != null && selected === m.n ? " is-selected" : ""}`}
              onPointerDown={(e) => e.stopPropagation()}
              onClick={() => onSelect?.(m.n)}
            >
              <title>{m.tip ?? m.label}</title>
              <line x1={m.px} y1={top + 13} x2={m.px} y2={H - pad.b} />
              {m.type === "break" && <circle cx={m.px} cy={Y(valueAt(visible[visible.length - 1]?.pts, m.x) ?? y1)} r={5} className="otdr-break-pulse" />}
              <rect x={m.px - w / 2} y={top} width={w} height={13} rx={6.5} />
              <text x={m.px} y={top + 9.6} textAnchor="middle">
                {m.label}
              </text>
            </g>
          );
        })}
        {drag && Math.abs(drag.to - drag.from) > 2 && <rect x={Math.min(drag.from, drag.to)} y={pad.t} width={Math.abs(drag.to - drag.from)} height={plotH} className="otdr-select" />}
        {hover != null && !drag && (
          <g>
            <line x1={hover} y1={pad.t} x2={hover} y2={H - pad.b} className="otdr-cross" />
            {readings.map((r) => (
              <circle key={r.key} cx={hover} cy={Y(r.y)} r={3.4} className={`otdr-dot is-${r.tone}`} fill={`var(--otdr-${r.tone === "live" ? "live" : r.tone === "ref" ? "ref" : r.tone})`} />
            ))}
          </g>
        )}
      </svg>
      {hover != null && !drag && readings.length > 0 && (
        <div className="otdr-tip" style={{ left: tipLeft, top: pad.t + 6 }}>
          <b>{hoverKm.toFixed(span < 0.5 ? 4 : 3)} km</b>
          {readings.map((r) => (
            <span key={r.key}>
              <i style={{ background: `var(--otdr-${r.tone === "live" ? "live" : r.tone === "ref" ? "ref" : r.tone})` }} />
              {r.label}: {r.y.toFixed(2)} dB
            </span>
          ))}
          {near && <span>{near.tip ?? near.label}</span>}
        </div>
      )}
      {busy && <span className="otdr-wait">Reading the trace at full resolution…</span>}
      {!compact && <span className="otdr-chart-hint">{range ? "Double-click or Esc: whole trace" : "Drag across the trace to zoom"}</span>}
    </div>
  );
}

/** The events of a trace as a table; a row zooms the chart on its event. */
export function EventTable({ events, selected = null, onSelect = null }) {
  let splice = 0;
  return (
    <div className="otdr-table-wrap aur-scroll">
      <table className="aur-table otdr-events">
        <thead>
          <tr>
            <th>#</th>
            <th>Event</th>
            <th className="is-num">km · route</th>
            <th className="is-num">Loss dB · vs ref.</th>
            <th className="is-num">Refl. dB</th>
            <th>Closure</th>
          </tr>
        </thead>
        <tbody>
          {events.map((e) => {
            if (e.type === "splice") splice += 1;
            const tone = e.type === "break" ? "is-fault" : e.fault ? "is-warn" : "";
            return (
              <tr key={e.n} className={tone} aria-selected={selected === e.n} tabIndex={0} onClick={() => onSelect?.(e)} onKeyDown={(ev) => (ev.key === "Enter" || ev.key === " ") && (ev.preventDefault(), onSelect?.(e))}>
                <td className="aur-mono">{chipOf(e, splice)}</td>
                <td>
                  <span className={`otdr-type is-${e.type}`}>
                    <i aria-hidden="true" />
                    {EVENT_LABEL[e.type] ?? e.type}
                  </span>
                  {e.note && <div className="otdr-note">{e.note}</div>}
                </td>
                <td className="is-num aur-mono">
                  {km(e.km, 3)}
                  <div className="otdr-note">route {km(e.routeKm, 2)}</div>
                </td>
                <td className="is-num aur-mono">
                  {db(e.lossDb, 3)}
                  {e.deltaDb != null && <div className={`otdr-note${e.deltaDb > 0.1 ? " otdr-delta-up" : ""}`}>{signed(e.deltaDb, 2)}</div>}
                </td>
                <td className="is-num aur-mono">{e.reflectanceDb == null ? "–" : db(e.reflectanceDb, 1)}</td>
                <td>
                  {e.closureId ? <span className="aur-mono">{e.closureId}</span> : <span className="aur-muted">–</span>}
                  {e.manhole && <div className="otdr-note">{e.manhole}</div>}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
