import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { columnLabel, dayLabel, fmt, hm, isDay, isoDate, when, words } from "./fabKit.jsx";

/**
 * The Fabric tab's charts, drawn as SVG from a visual's rows (no chart library): line, area, column, stacked, combo
 * (bars and lines on two axes), horizontal bars, donut, heatmap, scorecard and a data table. Colours come from the theme
 * tokens, so an Admin preset re-themes the reports too.
 */

export const PALETTE = [
  "var(--accent-2)",
  "var(--gold)",
  "var(--accent)",
  "#5f8f6e",
  "oklch(from var(--accent-2) 0.74 calc(c * 0.7) h)",
  "oklch(from var(--gold) 0.8 calc(c * 0.8) h)",
  "oklch(from var(--accent) 0.5 calc(c * 0.45) h)",
  "oklch(from var(--accent-2) 0.87 calc(c * 0.45) h)",
];
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const NUMERIC = new Set(["int", "long", "real", "decimal", "double"]);
const CHAR_W = 6.1;

function useWidth() {
  const ref = useRef(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    setWidth(Math.floor(el.getBoundingClientRect().width));
    const ro = new ResizeObserver(([entry]) => setWidth(Math.floor(entry.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, width];
}

const measuresOf = (v) => new Set([...(v.y ?? []), ...(v.bars ?? []), ...(v.lines ?? []), v.long?.value, v.value].filter(Boolean));
/** A column's format: its own, else the visual's for its measures (a weekday number is not money), else plain. */
export function formatOf(v, column) {
  if (v.formats?.[column]) return v.formats[column];
  const measures = measuresOf(v);
  return !measures.size || measures.has(column) ? (v.format ?? null) : null;
}
const labelOf = (v, name) => columnLabel(name, v.labels);
const num = (x) => (x == null || x === "" ? null : Number.isFinite(Number(x)) ? Number(x) : null);

function niceScale(lo, hi, ticks = 4, integer = false) {
  if (!Number.isFinite(lo) || !Number.isFinite(hi)) [lo, hi] = [0, 1];
  if (lo === hi) [lo, hi] = lo === 0 ? [0, 1] : lo > 0 ? [0, lo * 1.2] : [lo * 1.2, 0];
  const raw = (hi - lo) / ticks;
  const mag = 10 ** Math.floor(Math.log10(raw));
  let step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw - 1e-12) ?? 10 * mag;
  if (integer) step = Math.max(1, Math.round(step));
  const min = Math.floor(lo / step + 1e-9) * step;
  const max = Math.ceil(hi / step - 1e-9) * step;
  const values = [];
  for (let v = min; v <= max + step / 2; v += step) values.push(Number(v.toFixed(10)));
  return { min, max: max === min ? min + step : max, values };
}

/** A y domain: bars start at zero; lines keep their own range unless it is near zero anyway. Counts get whole steps. */
function domain(values, { zero }) {
  const finite = values.filter((x) => x != null && Number.isFinite(x));
  if (!finite.length) return niceScale(0, 1, 4, true);
  const integer = finite.every((x) => Number.isInteger(x));
  let lo = Math.min(...finite);
  let hi = Math.max(...finite);
  if (zero || (lo >= 0 && lo < hi * 0.35)) lo = Math.min(0, lo);
  if (zero) hi = Math.max(0, hi);
  if (!zero && lo !== hi && lo !== 0) {
    const pad = (hi - lo) * 0.12;
    lo -= pad;
    hi += pad;
  }
  return niceScale(lo, hi, 4, integer);
}

/** Axis labels that read differently: one more decimal until no two ticks share a label (1.25K, 1.3K…). */
function tickTexts(values, format) {
  for (let extra = 0; extra <= 3; extra++) {
    const texts = values.map((t) => fmt(t, format, { short: true, extra }));
    if (new Set(texts).size === texts.length) return texts;
  }
  return values.map((t) => fmt(t, format));
}

/** The x-indexed series of a visual: pivoted from long rows (series + value) or one series per y column. */
export function seriesOf(v, rows, keys) {
  const x = v.x;
  const isTime = rows.some((r) => isoDate(r[x]));
  // Minutes or hours within a day or so: the axis shows clock times, not the same date again and again.
  const times = isTime ? rows.map((r) => Date.parse(r[x])).filter(Number.isFinite) : [];
  const intraday = times.length > 1 && Math.max(...times) - Math.min(...times) < 36 * 3_600_000 && rows.some((r) => isoDate(r[x]) && !isDay(r[x]));
  if (v.long?.series && v.long?.value) {
    const { series: s, value } = v.long;
    const xs = [];
    const seen = new Map();
    const totals = new Map();
    for (const r of rows) {
      const k = String(r[x]);
      if (!seen.has(k)) {
        seen.set(k, xs.length);
        xs.push(r[x]);
      }
      totals.set(r[s], (totals.get(r[s]) ?? 0) + (num(r[value]) ?? 0));
    }
    if (isTime) xs.sort((a, b) => Date.parse(a) - Date.parse(b));
    const index = new Map(xs.map((k, i) => [String(k), i]));
    const order = [...(v.order ?? []).filter((n) => totals.has(n)), ...[...totals.keys()].filter((n) => !(v.order ?? []).includes(n)).sort((a, b) => totals.get(b) - totals.get(a))];
    const series = order.map((name, i) => ({ key: String(name), name: words(name), color: PALETTE[i % PALETTE.length], values: xs.map(() => null), format: formatOf(v, value) }));
    const byName = new Map(series.map((sr) => [sr.key, sr]));
    for (const r of rows) byName.get(String(r[s])).values[index.get(String(r[x]))] = num(r[value]);
    return { xs, isTime, intraday, series };
  }
  const sorted = isTime ? [...rows].sort((a, b) => Date.parse(a[x]) - Date.parse(b[x])) : rows;
  return { xs: sorted.map((r) => r[x]), isTime, intraday, series: keys.map((k, i) => ({ key: k, name: labelOf(v, k), color: PALETTE[i % PALETTE.length], values: sorted.map((r) => num(r[k])), format: formatOf(v, k) })) };
}

const xText = (value, isTime, axis, intraday = false) => (value == null ? "–" : isTime ? (intraday ? hm(value) : dayLabel(value)) : axis === "Weekday" && Number.isInteger(Number(value)) ? WEEKDAYS[Number(value)] : words(value));

function Legend({ series }) {
  if (series.length < 2) return null;
  return (
    <ul className="fab-legend">
      {series.map((s) => (
        <li key={s.key}>
          <i style={{ background: s.color }} className={s.line ? "is-line" : undefined} />
          {s.name}
        </li>
      ))}
    </ul>
  );
}

/**
 * Line, area, column, stacked columns and combo (bars on the left axis, lines on the right), with a hover read-out.
 */
export function XYChart({ v, rows, kind, height = 220 }) {
  const [ref, width] = useWidth();
  const [hover, setHover] = useState(null);
  const combo = kind === "combo";
  const data = useMemo(() => {
    const keys = kind === "combo" ? [...(v.bars ?? []), ...(v.lines ?? [])] : (v.y ?? []);
    return seriesOf(v, rows.slice(0, 400), keys);
  }, [v, rows, kind]);
  const barKeys = combo ? (v.bars ?? []) : kind === "column" || kind === "stacked" ? (v.y ?? []) : [];
  const lineKeys = combo ? (v.lines ?? []) : kind === "line" || kind === "area" ? (v.y ?? []) : [];
  const stacked = kind === "stacked";
  const barSeries = v.long ? (kind === "line" || kind === "area" ? [] : data.series) : data.series.filter((s) => barKeys.includes(s.key));
  const lineSeries = v.long ? (kind === "line" || kind === "area" ? data.series : []) : data.series.filter((s) => lineKeys.includes(s.key));
  const n = data.xs.length;

  const leftValues = stacked ? data.xs.map((_, i) => barSeries.reduce((sum, s) => sum + Math.max(0, s.values[i] ?? 0), 0)) : (combo ? barSeries : [...barSeries, ...lineSeries]).flatMap((s) => s.values);
  const left = domain(leftValues, { zero: barSeries.length > 0 });
  const right = combo && lineSeries.length ? domain(lineSeries.flatMap((s) => s.values), { zero: false }) : null;
  const leftFormat = (barSeries[0] ?? lineSeries[0])?.format;
  const rightFormat = lineSeries[0]?.format;
  const leftTicks = tickTexts(left.values, leftFormat);
  const rightTicks = right ? tickTexts(right.values, rightFormat) : [];
  const tickW = (texts) => Math.max(...texts.map((t) => t.length)) * CHAR_W + 10;
  const ml = Math.max(30, tickW(leftTicks));
  const mr = right ? Math.max(30, tickW(rightTicks)) : 10;
  const mt = 8;
  const mb = 24;
  const w = Math.max(0, width - ml - mr);
  const h = height - mt - mb;
  const band = n ? w / n : w;
  const y = (val, s = left) => mt + h - ((val - s.min) / (s.max - s.min || 1)) * h;
  const xc = (i) => ml + band * (i + 0.5);
  const every = Math.max(1, Math.ceil(n / Math.max(1, Math.floor(w / (data.isTime ? 52 : 70)))));

  const groupW = Math.min(band * 0.72, stacked ? 46 : 22 * Math.max(1, barSeries.length));
  const barW = stacked ? groupW : groupW / Math.max(1, barSeries.length);

  const onMove = (e) => {
    const box = e.currentTarget.getBoundingClientRect();
    const i = Math.floor((e.clientX - box.left - ml) / (band || 1));
    setHover(i >= 0 && i < n ? i : null);
  };

  const linePath = (s, scale) => {
    let d = "";
    s.values.forEach((val, i) => {
      if (val == null) return;
      d += `${d && s.values[i - 1] != null ? "L" : "M"}${xc(i).toFixed(1)},${y(val, scale).toFixed(1)}`;
    });
    return d;
  };
  const areaPath = (s) => {
    const pts = s.values.map((val, i) => (val == null ? null : [xc(i), y(val)])).filter(Boolean);
    if (pts.length < 2) return "";
    const base = y(Math.max(left.min, 0));
    return `M${pts[0][0]},${base}L${pts.map((p) => `${p[0].toFixed(1)},${p[1].toFixed(1)}`).join("L")}L${pts.at(-1)[0]},${base}Z`;
  };

  const shownSeries = [...barSeries, ...lineSeries];
  return (
    <div className="fab-chart" ref={ref}>
      {width > 0 && n > 0 && (
        <svg width={width} height={height} role="img" aria-label={v.title} onMouseMove={onMove} onMouseLeave={() => setHover(null)}>
          {left.values.map((t, k) => (
            <g key={`l${t}`}>
              <line className="fab-grid" x1={ml} x2={ml + w} y1={y(t)} y2={y(t)} />
              <text className="fab-tick" x={ml - 6} y={y(t)} dy="0.32em" textAnchor="end">
                {leftTicks[k]}
              </text>
            </g>
          ))}
          {right?.values.map((t, k) => (
            <text key={`r${t}`} className="fab-tick" x={ml + w + 6} y={y(t, right)} dy="0.32em">
              {rightTicks[k]}
            </text>
          ))}
          {hover != null && <rect className="fab-hover-band" x={ml + band * hover} y={mt} width={band} height={h} />}
          {barSeries.length > 0 &&
            data.xs.map((_, i) => {
              let acc = 0;
              return barSeries.map((s, k) => {
                const val = s.values[i];
                if (val == null) return null;
                const x0 = xc(i) - groupW / 2 + (stacked ? 0 : k * barW);
                const from = stacked ? acc : 0;
                const to = stacked ? acc + Math.max(0, val) : val;
                if (stacked) acc = to;
                const top = y(Math.max(from, to));
                const bottom = y(Math.min(from, to));
                return <rect key={`${s.key}-${i}`} x={x0 + 0.5} y={top} width={Math.max(1, barW - 1)} height={Math.max(0.5, bottom - top)} fill={s.color} rx={stacked ? 0 : 1.5} />;
              });
            })}
          {kind === "area" && lineSeries.map((s) => <path key={`a${s.key}`} d={areaPath(s)} fill={s.color} opacity="0.14" />)}
          {lineSeries.map((s) => (
            <path key={`p${s.key}`} d={linePath(s, combo ? right : left)} fill="none" stroke={s.color} strokeWidth={combo ? 2.2 : 2} strokeLinejoin="round" strokeLinecap="round" />
          ))}
          {lineSeries.map((s) =>
            n <= 40
              ? s.values.map((val, i) => (val == null ? null : <circle key={`c${s.key}${i}`} cx={xc(i)} cy={y(val, combo ? right : left)} r={hover === i ? 4 : 2.4} fill="var(--card)" stroke={s.color} strokeWidth="1.8" />))
              : hover != null && s.values[hover] != null && <circle key={`h${s.key}`} cx={xc(hover)} cy={y(s.values[hover], combo ? right : left)} r="4" fill="var(--card)" stroke={s.color} strokeWidth="2" />,
          )}
          <line className="fab-axis" x1={ml} x2={ml + w} y1={mt + h} y2={mt + h} />
          {data.xs.map((xv, i) =>
            i % every === 0 ? (
              <text key={`x${i}`} className="fab-tick" x={xc(i)} y={height - 7} textAnchor="middle">
                {truncate(xText(xv, data.isTime, v.x, data.intraday), Math.max(4, Math.floor((band * every) / CHAR_W) - 1))}
              </text>
            ) : null,
          )}
        </svg>
      )}
      {hover != null && width > 0 && (
        <div className="fab-tip" style={{ left: Math.min(Math.max(8, xc(hover) + 12), width - 190), top: 6 }}>
          <strong>{data.isTime ? when(data.xs[hover]) : xText(data.xs[hover], false, v.x)}</strong>
          {shownSeries.map((s) => (
            <span key={s.key}>
              <i style={{ background: s.color }} />
              {s.name}
              <b>{fmt(s.values[hover], s.format)}</b>
            </span>
          ))}
          {stacked && barSeries.length > 1 && (
            <span className="fab-tip-total">
              Total<b>{fmt(barSeries.reduce((sum, s) => sum + (s.values[hover] ?? 0), 0), barSeries[0].format)}</b>
            </span>
          )}
        </div>
      )}
      <Legend series={[...barSeries, ...lineSeries.map((s) => ({ ...s, line: true }))]} />
    </div>
  );
}

const truncate = (text, max) => (text.length > max ? `${text.slice(0, Math.max(1, max - 1))}…` : text);

/** Horizontal bars (one row per category), grouped or stacked, with the value at the end of each bar. */
export function BarChart({ v, rows, stacked = false }) {
  const [ref, width] = useWidth();
  const data = useMemo(() => seriesOf(v, rows.slice(0, 40), v.long ? [] : (v.y ?? [])), [v, rows]);
  const series = data.series;
  const n = data.xs.length;
  const totals = data.xs.map((_, i) => series.reduce((s, sr) => s + Math.max(0, sr.values[i] ?? 0), 0));
  const max = stacked ? Math.max(...totals, 0) : Math.max(...series.flatMap((s) => s.values.map((x) => x ?? 0)), 0);
  const min = stacked ? 0 : Math.min(0, ...series.flatMap((s) => s.values.map((x) => x ?? 0)));
  const labels = data.xs.map((x) => xText(x, data.isTime, v.x));
  const lw = Math.min(Math.max(...labels.map((l) => l.length), 4) * CHAR_W + 12, Math.max(90, width * 0.36));
  const valueW = 74;
  const rowH = stacked || series.length === 1 ? 24 : 12 * series.length + 10;
  const height = n * rowH + 8;
  const w = Math.max(0, width - lw - valueW);
  const scale = (x) => ((x - min) / (max - min || 1)) * w;
  return (
    <div className="fab-chart" ref={ref}>
      {width > 0 && (
        <svg width={width} height={height} role="img" aria-label={v.title}>
          {data.xs.map((xv, i) => {
            const top = 4 + i * rowH;
            let acc = 0;
            return (
              <g key={`${xv}-${i}`}>
                <text className="fab-cat" x={lw - 8} y={top + rowH / 2} dy="0.32em" textAnchor="end">
                  {truncate(labels[i], Math.floor((lw - 10) / CHAR_W))}
                  <title>{labels[i]}</title>
                </text>
                {series.map((s, k) => {
                  const val = s.values[i];
                  if (val == null) return null;
                  const barH = stacked || series.length === 1 ? rowH - 8 : 10;
                  const yy = stacked || series.length === 1 ? top + 4 : top + 5 + k * 12;
                  const from = stacked ? acc : Math.min(0, val);
                  const to = stacked ? acc + Math.max(0, val) : Math.max(0, val);
                  if (stacked) acc = to;
                  return (
                    <rect key={s.key} x={lw + scale(from)} y={yy} width={Math.max(1, scale(to) - scale(from))} height={barH} rx="2" fill={s.color}>
                      <title>{`${labels[i]} · ${s.name}: ${fmt(val, s.format)}`}</title>
                    </rect>
                  );
                })}
                {(stacked || series.length === 1) && (
                  <text className="fab-val" x={lw + scale(stacked ? totals[i] : Math.max(0, series[0].values[i] ?? 0)) + 6} y={top + rowH / 2} dy="0.32em">
                    {fmt(stacked ? totals[i] : series[0].values[i], series[0]?.format, { short: true })}
                  </text>
                )}
              </g>
            );
          })}
          {min < 0 && <line className="fab-axis" x1={lw + scale(0)} x2={lw + scale(0)} y1={0} y2={height} />}
        </svg>
      )}
      <Legend series={series} />
    </div>
  );
}

/** A donut with the share of each slice (eight at most: the rest is "Other"). */
export function Donut({ v, rows }) {
  const key = v.y?.[0];
  const format = formatOf(v, key);
  const items = rows.map((r) => ({ label: words(r[v.x]), value: Math.max(0, num(r[key]) ?? 0) })).filter((i) => i.value > 0);
  const top = items.slice(0, 7);
  const rest = items.slice(7).reduce((s, i) => s + i.value, 0);
  if (rest > 0) top.push({ label: "Other", value: rest });
  const total = top.reduce((s, i) => s + i.value, 0);
  let angle = -Math.PI / 2;
  const r = 62;
  const inner = 40;
  const arcs = top.map((item, i) => {
    const a0 = angle;
    const a1 = angle + (total ? (item.value / total) * Math.PI * 2 : 0);
    angle = a1;
    const large = a1 - a0 > Math.PI ? 1 : 0;
    const p = (a, rad) => `${(80 + rad * Math.cos(a)).toFixed(2)},${(80 + rad * Math.sin(a)).toFixed(2)}`;
    const full = a1 - a0 >= Math.PI * 2 - 1e-6;
    const d = full ? `M${p(a0, r)}A${r},${r} 0 1 1 ${p(a0 + Math.PI, r)}A${r},${r} 0 1 1 ${p(a0, r)}M${p(a0, inner)}A${inner},${inner} 0 1 0 ${p(a0 + Math.PI, inner)}A${inner},${inner} 0 1 0 ${p(a0, inner)}Z` : `M${p(a0, r)}A${r},${r} 0 ${large} 1 ${p(a1, r)}L${p(a1, inner)}A${inner},${inner} 0 ${large} 0 ${p(a0, inner)}Z`;
    return { ...item, d, color: PALETTE[i % PALETTE.length] };
  });
  return (
    <div className="fab-donut">
      <svg width="160" height="160" viewBox="0 0 160 160" role="img" aria-label={v.title}>
        {arcs.map((a) => (
          <path key={a.label} d={a.d} fill={a.color} fillRule="evenodd">
            <title>{`${a.label}: ${fmt(a.value, format)} (${((100 * a.value) / total).toFixed(1)}%)`}</title>
          </path>
        ))}
        <text x="80" y="76" textAnchor="middle" className="fab-donut-total">
          {fmt(total, format, { short: true })}
        </text>
        <text x="80" y="94" textAnchor="middle" className="fab-donut-sub">
          total
        </text>
      </svg>
      <ul className="fab-donut-list">
        {arcs.map((a) => (
          <li key={a.label}>
            <i style={{ background: a.color }} />
            <span>{a.label}</span>
            <b>{fmt(a.value, format, { short: true })}</b>
            <small>{((100 * a.value) / total).toFixed(1)}%</small>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** A heatmap (e.g. weekday × hour, floor × weekday) in the accent colour. */
export function Heatmap({ v, rows }) {
  const [ref, width] = useWidth();
  const xs = [...new Set(rows.map((r) => r[v.x]))].sort((a, b) => (typeof a === "number" && typeof b === "number" ? a - b : String(a).localeCompare(String(b))));
  const ys = [...new Set(rows.map((r) => r[v.yAxis]))].sort((a, b) => (typeof a === "number" && typeof b === "number" ? a - b : String(a).localeCompare(String(b))));
  const cell = new Map(rows.map((r) => [`${r[v.x]}|${r[v.yAxis]}`, num(r[v.value]) ?? 0]));
  const max = Math.max(...cell.values(), 1);
  const format = formatOf(v, v.value);
  const yLabel = (y) => (v.yAxis === "Weekday" ? (WEEKDAYS[y] ?? y) : `${columnLabel(v.yAxis, v.labels)} ${y}`);
  const xLabel = (x) => (v.x === "Hour" ? String(x).padStart(2, "0") : String(x));
  const lw = Math.max(...ys.map((y) => String(yLabel(y)).length)) * CHAR_W + 12;
  const cw = xs.length ? Math.max(8, (width - lw) / xs.length) : 0;
  const ch = Math.min(26, Math.max(14, 190 / Math.max(1, ys.length)));
  const height = ys.length * ch + 22;
  const every = Math.max(1, Math.ceil(14 / cw));
  return (
    <div className="fab-chart" ref={ref}>
      {width > 0 && (
        <svg width={width} height={height} role="img" aria-label={v.title}>
          {ys.map((y, j) => (
            <g key={`y${y}`}>
              <text className="fab-cat" x={lw - 8} y={j * ch + ch / 2} dy="0.32em" textAnchor="end">
                {yLabel(y)}
              </text>
              {xs.map((x, i) => {
                const val = cell.get(`${x}|${y}`) ?? 0;
                return (
                  <rect key={`c${x}`} x={lw + i * cw + 1} y={j * ch + 1} width={Math.max(1, cw - 2)} height={ch - 2} rx="2" fill="var(--accent-2)" fillOpacity={val ? 0.08 + 0.92 * (val / max) : 0.03}>
                    <title>{`${yLabel(y)} · ${columnLabel(v.x, v.labels)} ${xLabel(x)}: ${fmt(val, format)}`}</title>
                  </rect>
                );
              })}
            </g>
          ))}
          {xs.map((x, i) =>
            i % every === 0 ? (
              <text key={`x${x}`} className="fab-tick" x={lw + i * cw + cw / 2} y={height - 6} textAnchor="middle">
                {xLabel(x)}
              </text>
            ) : null,
          )}
        </svg>
      )}
      <div className="fab-heat-legend">
        <span>Fewer</span>
        <i />
        <span>More · peak {fmt(max, format)}</span>
      </div>
    </div>
  );
}

const UNIT_FORMAT = { pct: "pct", pct2: "pct2", qar: "qar", csat: "csat", int: "int", min: "minutes", num1: "num1" };
/** Indicators against their targets: a bullet bar per indicator, the previous period and the status. */
export function Scorecard({ rows }) {
  return (
    <ul className="fab-score">
      {rows.map((r) => {
        const f = UNIT_FORMAT[r.Unit] ?? r.Unit ?? null;
        const down = r.Better === "down";
        const ok = r.Actual != null && (down ? r.Actual <= r.Target : r.Actual >= r.Target);
        const top = Math.max(r.Actual ?? 0, r.Target ?? 0, r.Previous ?? 0) * 1.12 || 1;
        const pos = (x) => `${Math.max(0, Math.min(100, (100 * x) / top))}%`;
        const better = r.Previous != null && r.Actual != null && (down ? r.Actual < r.Previous : r.Actual > r.Previous);
        const same = r.Previous != null && r.Actual != null && Math.abs(r.Actual - r.Previous) < 1e-9;
        // The arrow shows the direction of the change; the colour whether that direction is good for this indicator.
        const rose = r.Previous != null && r.Actual != null && r.Actual > r.Previous;
        return (
          <li key={r.Kpi} className={ok ? "is-ok" : "is-watch"}>
            <span className="fab-score-name">{r.Kpi}</span>
            <span className="fab-score-bar" aria-hidden="true">
              <i className="fab-score-fill" style={{ width: pos(r.Actual ?? 0) }} />
              <i className="fab-score-target" style={{ left: pos(r.Target) }} title={`Target ${fmt(r.Target, f)}`} />
              {r.Previous != null && <i className="fab-score-prev" style={{ left: pos(r.Previous) }} title={`Previous period ${fmt(r.Previous, f)}`} />}
            </span>
            <b className="fab-score-val">{fmt(r.Actual, f)}</b>
            <span className="fab-score-target-text">target {fmt(r.Target, f)}</span>
            <span className={`fab-score-trend${same ? "" : better ? " is-up" : " is-down"}`} title={r.Previous == null ? "No earlier period to compare with" : better ? "Better than the previous period" : same ? undefined : "Worse than the previous period"}>
              {r.Previous == null ? "no earlier period" : same ? "= last period" : `${rose ? "▲" : "▼"} from ${fmt(r.Previous, f)}`}
            </span>
            <span className="fab-score-status">{ok ? "On target" : "Below target"}</span>
          </li>
        );
      })}
    </ul>
  );
}

/** A data table: formatted cells, sortable columns, the first rows with "show all". */
export function DataTable({ v, columns, rows, limit = 12, dense }) {
  const [sort, setSort] = useState(null);
  const [all, setAll] = useState(false);
  const cols = (columns ?? []).filter((c) => c.name !== "Unit" && c.name !== "Better");
  const sorted = useMemo(() => {
    if (!sort) return rows;
    const { name, dir } = sort;
    return [...rows].sort((a, b) => {
      const x = a[name];
      const y = b[name];
      if (x == null) return 1;
      if (y == null) return -1;
      return (typeof x === "number" && typeof y === "number" ? x - y : String(x).localeCompare(String(y))) * dir;
    });
  }, [rows, sort]);
  const shown = all ? sorted : sorted.slice(0, limit);
  // Columns whose values are all short (status, IDs, times) stay on one line; long text wraps.
  const short = new Set(cols.filter((c) => !NUMERIC.has(c.type) && rows.slice(0, 80).every((r) => cellText(r[c.name], c, v).length <= 18)).map((c) => c.name));
  const cellClass = (c) => (NUMERIC.has(c.type) ? "is-num" : short.has(c.name) ? "is-short" : undefined);
  const toggle = (name) => setSort((s) => (s?.name === name ? (s.dir === -1 ? null : { name, dir: -1 }) : { name, dir: 1 }));
  return (
    <div className={`fab-table-wrap${dense ? " is-dense" : ""}`}>
      <table className="fab-table">
        <thead>
          <tr>
            {cols.map((c) => (
              <th key={c.name} className={NUMERIC.has(c.type) ? "is-num" : undefined} aria-sort={sort?.name === c.name ? (sort.dir === 1 ? "ascending" : "descending") : undefined}>
                <button type="button" onClick={() => toggle(c.name)}>
                  {labelOf(v, c.name)}
                  {sort?.name === c.name ? (sort.dir === 1 ? " ▲" : " ▼") : ""}
                </button>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {shown.map((r, i) => (
            <tr key={i}>
              {cols.map((c) => (
                <td key={c.name} className={cellClass(c)}>
                  {cellText(r[c.name], c, v)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      {rows.length > limit && (
        <button type="button" className="fab-link fab-table-more fab-noprint" onClick={() => setAll((x) => !x)}>
          {all ? "Show fewer" : `Show all ${rows.length.toLocaleString("en-US")} rows`}
        </button>
      )}
    </div>
  );
}

function cellText(value, column, v) {
  if (value == null || value === "") return "–";
  if (typeof value === "object") return Array.isArray(value) ? value.map(words).join(", ") : JSON.stringify(value);
  if (NUMERIC.has(column.type)) return fmt(Number(value), formatOf(v, column.name));
  if (column.type === "datetime" || isoDate(value)) return when(value);
  if (column.type === "bool" || typeof value === "boolean") return value === true || value === "true" ? "Yes" : "No";
  if (column.type === "dynamic" && typeof value === "string" && /^\[.*\]$/.test(value)) {
    try {
      return JSON.parse(value).map(words).join(", ");
    } catch {
      return value;
    }
  }
  return words(value);
}

/** A visual by its type; tables for anything that cannot be drawn. */
export function Chart({ v }) {
  const rows = v.rows ?? [];
  if (!rows.length) return null;
  switch (v.type) {
    case "line":
    case "area":
    case "column":
    case "combo":
      return <XYChart v={v} rows={rows} kind={v.type} />;
    case "stacked":
      return v.horizontal ? <BarChart v={v} rows={rows} stacked /> : <XYChart v={v} rows={rows} kind="stacked" />;
    case "bar":
      return <BarChart v={v} rows={rows} />;
    case "donut":
      return <Donut v={v} rows={rows} />;
    case "heatmap":
      return <Heatmap v={v} rows={rows} />;
    case "scorecard":
      return <Scorecard rows={rows} />;
    default:
      return <DataTable v={v} columns={v.columns} rows={rows} />;
  }
}

/** A chart for a query's result when one fits: a time series, else categories against their first number. */
export function autoVisual(result) {
  const cols = result?.columns ?? [];
  const rows = result?.rows ?? [];
  if (rows.length < 2 || rows.length > 400) return null;
  const nums = cols.filter((c) => NUMERIC.has(c.type)).map((c) => c.name);
  const time = cols.find((c) => c.type === "datetime");
  const cat = cols.find((c) => c.type === "string");
  if (time && nums.length) return { id: "auto", title: "Result", type: "line", x: time.name, y: nums.slice(0, 4), columns: cols, rows };
  const numericX = cols.find((c) => NUMERIC.has(c.type) && /^(Hour|Floor|Day|Weekday|Month)$/i.test(c.name));
  if (numericX && nums.length > 1) return { id: "auto", title: "Result", type: "column", x: numericX.name, y: nums.filter((n) => n !== numericX.name).slice(0, 2), columns: cols, rows };
  if (cat && nums.length && rows.length <= 40) return { id: "auto", title: "Result", type: "bar", x: cat.name, y: [nums[0]], columns: cols, rows };
  return null;
}
