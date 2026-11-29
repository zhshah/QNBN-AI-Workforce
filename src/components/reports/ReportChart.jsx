import { useCallback, useEffect, useId, useRef, useState } from "react";
import { dayOf, hhmmOf, relativeDay, zoneName } from "../audit/auditApi.js";
import { axisText, cellText, columnDigits, currencyCode, rateOf, ticksFor, valueText } from "./reportsApi.js";

/** An element's width and height, followed as they change. */
function useSize() {
  const [size, setSize] = useState({ width: 0, height: 0 });
  const observer = useRef(null);
  const ref = useCallback((el) => {
    observer.current?.disconnect();
    observer.current = null;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      setSize((s) => (Math.abs(s.width - width) < 0.5 && Math.abs(s.height - height) < 0.5 ? s : { width, height }));
    });
    ro.observe(el);
    observer.current = ro;
  }, []);
  useEffect(() => () => observer.current?.disconnect(), []);
  return [ref, size];
}

const f1 = (v) => Math.round(v * 10) / 10;
const HOUR = 3_600_000;
const WHOLE = new Set(["count", "tokens"]);

/** A series' colour: its tone when it has one (failures in rose), else the next of the theme's chart colours. */
export const seriesClass = (s, i) => `rep-s is-${s.tone || `c${i % 4}`}`;

/** A column's top: square at the foot, rounded at the top. */
function topRounded(x, y, w, h, r) {
  const k = Math.max(0, Math.min(r, w / 2, h));
  return `M${f1(x)},${f1(y + h)}V${f1(y + k)}Q${f1(x)},${f1(y)} ${f1(x + k)},${f1(y)}H${f1(x + w - k)}Q${f1(x + w)},${f1(y)} ${f1(x + w)},${f1(y + k)}V${f1(y + h)}Z`;
}

/** A point's name: its own label, else its hour or day in the organisation's time zone. */
function pointTitle(p, bucket, timeZone) {
  if (!p.at) return p.label ?? p.key;
  if (bucket === "hour") return `${relativeDay(p.at, timeZone)}, ${hhmmOf(p.at, timeZone)}–${hhmmOf(new Date(Date.parse(p.at) + HOUR).toISOString(), timeZone)}`;
  return dayOf(p.at, timeZone);
}
function pointTick(p, bucket, timeZone) {
  if (!p.at) return String(p.label ?? p.key);
  return bucket === "hour" ? hhmmOf(p.at, timeZone) : dayOf(p.at, timeZone).replace(/^\w+ /, "");
}

/** The series' values as a table for screen readers (and the print, where the chart's tooltip can't be read). */
function DataTable({ chart, points, series, bucket, timeZone, currency }) {
  return (
    <table className="rep-sr">
      <caption>{chart.title}</caption>
      <thead>
        <tr>
          <th scope="col">{chart.kind === "timeline" ? (bucket === "hour" ? "Hour" : "Day") : "Name"}</th>
          {series.map((s) => (
            <th key={s.key} scope="col">
              {s.label}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {points.map((p) => (
          <tr key={p.key}>
            <th scope="row">{chart.kind === "timeline" ? pointTitle(p, bucket, timeZone) : p.label}</th>
            {series.map((s) => (
              <td key={s.key}>{valueText(p.values?.[s.key] ?? 0, chart.unit, currency)}</td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/**
 * Columns over time, one per series side by side (a series is never stacked on another: parts and totals both read
 * true). Hover or the arrow keys read a column.
 */
function Timeline({ chart, timeZone, currency, label }) {
  const [ref, size] = useSize();
  const [active, setActive] = useState(null);
  const [keyboard, setKeyboard] = useState(false);
  const series = chart.series ?? [];
  const points = chart.points ?? [];
  const bucket = chart.bucket ?? "day";
  const rate = chart.unit === "usd" ? rateOf(currency) : 1;
  const value = (p, s) => (Number(p.values?.[s.key]) || 0) * rate;
  const width = size.width;
  const H = 196;
  const m = { l: 44, r: 6, t: 10, b: 24 };
  const w = Math.max(0, width - m.l - m.r);
  const h = H - m.t - m.b;
  const n = points.length;
  const k = Math.max(1, series.length);
  const max = Math.max(0, ...points.flatMap((p) => series.map((s) => value(p, s))));
  const { top, ticks } = ticksFor(max, WHOLE.has(chart.unit) || !chart.unit);
  const slot = n ? w / n : 0;
  // One series reads well as a broad column; side by side, each stays slim.
  const group = Math.max(2, Math.min(slot * 0.72, (k === 1 ? 28 : 16) * k));
  const gap = k > 1 ? Math.min(2, group / (k * 5)) : 0;
  const bar = Math.max(1, (group - gap * (k - 1)) / k);
  const y = (v) => m.t + h - (v / top) * h;
  const cx = (i) => m.l + slot * i + slot / 2;
  const every = Math.max(1, Math.ceil(n / Math.max(1, Math.floor(w / 58))));
  const row = active != null ? points[active] : null;
  const shown = (v, s) => (chart.unit === "usd" ? valueText(v / rate, "usd", currency) : valueText(v, chart.unit, currency));
  const point = (event) => {
    if (!n || !slot) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const i = Math.floor((event.clientX - rect.left - m.l) / slot);
    setKeyboard(false);
    setActive(i >= 0 && i < n ? i : null);
  };
  const keys = (event) => {
    if (!n) return;
    if (event.key === "Escape") return setActive(null);
    const last = n - 1;
    const next = { ArrowRight: Math.min(last, (active ?? -1) + 1), ArrowLeft: Math.max(0, (active ?? n) - 1), Home: 0, End: last }[event.key];
    if (next == null) return;
    event.preventDefault();
    setKeyboard(true);
    setActive(next);
  };
  const right = row && cx(active) > width * 0.6;
  return (
    <div className="rep-timeline">
      <div ref={ref} className="rep-plot" style={{ height: H }} tabIndex={n ? 0 : undefined} role="group" aria-label={`${label}. The left and right arrow keys read each ${bucket}.`} onKeyDown={keys} onBlur={() => setActive(null)}>
        {width > 0 && n > 0 && (
          <svg width={width} height={H} viewBox={`0 0 ${f1(width)} ${H}`} aria-hidden="true" onPointerMove={point} onPointerLeave={() => !keyboard && setActive(null)}>
            {ticks.map((t) => (
              <g key={t}>
                <line className="rep-grid" x1={m.l} x2={m.l + w} y1={f1(y(t))} y2={f1(y(t))} />
                <text className="rep-axis" x={m.l - 8} y={y(t) + 3.5} textAnchor="end">
                  {axisText(t)}
                </text>
              </g>
            ))}
            {row && <rect className="rep-band" x={m.l + slot * active} y={m.t} width={slot} height={h} rx="4" />}
            {points.map((p, i) => (
              <g key={p.key} className={row && active !== i ? "rep-col is-dim" : "rep-col"}>
                {series.map((s, j) => {
                  const v = value(p, s);
                  if (!(v > 0)) return null;
                  const x = cx(i) - group / 2 + j * (bar + gap);
                  return <path key={s.key} className={seriesClass(s, j)} d={topRounded(x, y(v), bar, m.t + h - y(v), bar > 6 ? 3 : 1)} />;
                })}
              </g>
            ))}
            <line className="rep-base" x1={m.l} x2={m.l + w} y1={m.t + h} y2={m.t + h} />
            {points.map((p, i) =>
              i % every === 0 ? (
                <text key={p.key} className="rep-axis" x={Math.min(Math.max(cx(i), m.l + 16), m.l + w - 16)} y={H - 6} textAnchor="middle">
                  {pointTick(p, bucket, timeZone)}
                </text>
              ) : null,
            )}
          </svg>
        )}
        {width > 0 && max === 0 && <p className="rep-chart-empty">Nothing recorded in this period.</p>}
        {row && (
          <div className="rep-tip" style={right ? { right: Math.max(4, width - cx(active) + 14) } : { left: Math.min(width - 170, cx(active) + 14) }} aria-hidden="true">
            <strong>{pointTitle(row, bucket, timeZone)}</strong>
            {series.map((s, j) => (
              <span key={s.key}>
                <i className={seriesClass(s, j)} />
                {s.label}
                <b>{shown(value(row, s), s)}</b>
              </span>
            ))}
          </div>
        )}
        <span className="rep-sr" aria-live="polite">
          {keyboard && row ? `${pointTitle(row, bucket, timeZone)}: ${series.map((s) => `${s.label} ${shown(value(row, s), s)}`).join(", ")}.` : ""}
        </span>
      </div>
      <DataTable chart={chart} points={points} series={series} bucket={bucket} timeZone={timeZone} currency={currency} />
    </div>
  );
}

const BAR_LIMIT = 8;

/** Horizontal bars with their values, the largest first as the report gives them; one thin bar per series. */
function Bars({ chart, currency }) {
  const [all, setAll] = useState(false);
  const series = chart.series ?? [];
  const points = chart.points ?? [];
  const value = (p, s) => Number(p.values?.[s.key]) || 0;
  const max = Math.max(0, ...points.flatMap((p) => series.map((s) => value(p, s))));
  const type = chart.unit === "text" || !chart.unit ? "count" : chart.unit;
  const digits = columnDigits(series.map((s) => ({ key: s.key, type })), points.map((p) => p.values ?? {}), currency);
  // Two more rows are shown rather than a "Show 2 more".
  const folds = points.length > BAR_LIMIT + 2;
  if (!points.length || max === 0) return <p className="rep-chart-empty is-static">Nothing recorded in this period.</p>;
  return (
    <>
      <table className={`rep-bars${series.length > 1 ? " is-multi" : ""}${all ? " is-all" : ""}`}>
        <caption className="rep-sr">{chart.title}</caption>
        <thead>
          <tr>
            <th scope="col" className="is-label">
              <span className="rep-sr">Name</span>
            </th>
            <th scope="col">
              <span className="rep-sr">Relative size</span>
            </th>
            {series.map((s, j) => (
              <th key={s.key} scope="col" className={`is-value${j ? " is-sub" : ""}`}>
                <span className="rep-sr">{s.label}</span>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {points.map((p, i) => (
            <tr key={p.key} className={folds && i >= BAR_LIMIT ? "is-extra" : undefined}>
              <th scope="row" title={p.label}>
                <span>{p.label}</span>
              </th>
              <td className="rep-bars-track">
                <span aria-hidden="true">
                  {series.map((s, j) => (
                    <i key={s.key} className={seriesClass(s, j)} style={{ width: `${value(p, s) > 0 ? Math.max(1.5, (value(p, s) / max) * 100) : 0}%` }} />
                  ))}
                </span>
              </td>
              {series.map((s, j) => (
                <td key={s.key} className={`rep-bars-value${j ? " is-sub" : ""}`}>
                  {cellText(value(p, s), type, currency, digits[s.key] ?? null)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      {folds && (
        <button type="button" className="link-button rep-more rep-noprint" onClick={() => setAll((v) => !v)} aria-expanded={all}>
          {all ? "Show fewer" : `Show all ${points.length}`}
        </button>
      )}
    </>
  );
}

/** A report's chart in its card: the title, a legend when there is more than one series, the chart and how to read it. */
export default function ReportChart({ chart, timeZone, currency, wide = false }) {
  const id = useId();
  const series = chart.series ?? [];
  const timeline = chart.kind === "timeline";
  const bucket = chart.bucket ?? "day";
  const empty = !(chart.points ?? []).some((p) => series.some((s) => Number(p.values?.[s.key]) > 0));
  const money = chart.unit === "usd" ? `Amounts in ${currencyCode(currency)}` : null;
  const note = timeline ? [`By the ${bucket} in ${timeZone} (${zoneName(timeZone)})`, money].filter(Boolean).join(" · ") : empty ? null : money;
  return (
    <section className={`rep-card rep-chart${timeline ? " is-timeline" : ""}${wide ? " is-wide" : ""}`} aria-labelledby={`${id}-title`}>
      <header className="rep-card-head">
        <h3 id={`${id}-title`}>{chart.title}</h3>
        {(series.length > 1 || (timeline && series.length === 1)) && (
          <span className="rep-legend">
            {series.map((s, j) => (
              <span key={s.key}>
                <i className={seriesClass(s, j)} aria-hidden="true" />
                {s.label}
              </span>
            ))}
          </span>
        )}
      </header>
      {timeline ? <Timeline chart={chart} timeZone={timeZone} currency={currency} label={chart.title} /> : <Bars chart={chart} currency={currency} />}
      {note && <p className="rep-card-note">{note}</p>}
    </section>
  );
}
