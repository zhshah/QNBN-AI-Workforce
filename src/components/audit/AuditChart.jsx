import { useCallback, useEffect, useId, useRef, useState } from "react";
import { compact, count, dayOf, hhmmOf, relativeDay } from "./auditApi.js";

/** An element's size, followed as it changes. */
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

/** Round ticks from 0 to above the largest value. */
function ticksFor(max, count = 4) {
  if (!(max > 0)) return { top: 4, ticks: [0, 1, 2, 3, 4] };
  const raw = max / count;
  const power = 10 ** Math.floor(Math.log10(raw));
  const step = Math.max(1, [1, 2, 2.5, 5, 10].map((m) => m * power).find((s) => s >= raw) ?? raw);
  const top = Math.ceil(max / step - 1e-9) * step;
  const ticks = [];
  for (let i = 0; i * step <= top + step * 1e-6; i++) ticks.push(i * step);
  return { top, ticks };
}

const f1 = (v) => Math.round(v * 10) / 10;

// A column's top segment: square at the foot, rounded at the top.
function topRounded(x, y, w, h, r) {
  const k = Math.max(0, Math.min(r, w / 2, h));
  return `M${f1(x)},${f1(y + h)}V${f1(y + k)}Q${f1(x)},${f1(y)} ${f1(x + k)},${f1(y)}H${f1(x + w - k)}Q${f1(x + w)},${f1(y)} ${f1(x + w)},${f1(y + k)}V${f1(y + h)}Z`;
}

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

/**
 * Entries over time as columns: the failed or refused part at the foot in rose, the rest in the accent. Hover or the
 * arrow keys read a column; a click (or Enter) opens that hour or day in All activity (`onPick({ from, to })`), or in
 * the log `pickLabel` names. Hours and days are the organisation's (the server counts them in its time zone). With
 * `fill` the chart takes the height its card (a flex column) gives it, `height` at least.
 */
export default function ActivityChart({ series = [], bucket = "hour", timeZone, height = 210, fill = false, onPick, label = "Entries over time", empty = "Nothing recorded in this period.", pickLabel = "All activity" }) {
  const [ref, size] = useSize();
  const [active, setActive] = useState(null);
  const [keyboard, setKeyboard] = useState(false);
  const gid = `aud-cg-${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;
  const width = size.width;
  const H = fill ? Math.max(height, Math.floor(size.height) || 0) : height;
  const n = series.length;
  const m = { l: 40, r: 8, t: 12, b: 24 };
  const w = Math.max(0, width - m.l - m.r);
  const h = Math.max(0, H - m.t - m.b);
  const max = Math.max(0, ...series.map((s) => Number(s.total) || 0));
  const { top, ticks } = ticksFor(max);
  const slot = n ? w / n : 0;
  const bar = Math.max(2, Math.min(slot * 0.64, 30));
  const y = (v) => m.t + h - (v / top) * h;
  const cx = (i) => m.l + slot * i + slot / 2;
  const step = bucket === "day" ? DAY : HOUR;
  const every = Math.max(1, Math.ceil(n / Math.max(1, Math.floor(w / 54))));
  const axisLabel = (s) => (bucket === "day" ? dayOf(s.at, timeZone).replace(/^\w+ /, "") : hhmmOf(s.at, timeZone));
  const title = (s) => {
    if (bucket === "day") return dayOf(s.at, timeZone);
    const end = new Date(Date.parse(s.at) + step).toISOString();
    return `${relativeDay(s.at, timeZone)}, ${hhmmOf(s.at, timeZone)}–${hhmmOf(end, timeZone)}`;
  };
  const row = active != null ? series[active] : null;
  const pick = (s) => s && onPick?.({ from: s.at, to: new Date(Date.parse(s.at) + step).toISOString() });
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
    if ((event.key === "Enter" || event.key === " ") && row) {
      event.preventDefault();
      return pick(row);
    }
    const last = n - 1;
    const next = { ArrowRight: Math.min(last, (active ?? -1) + 1), ArrowLeft: Math.max(0, (active ?? n) - 1), Home: 0, End: last }[event.key];
    if (next == null) return;
    event.preventDefault();
    setKeyboard(true);
    setActive(next);
  };
  const right = row && cx(active) > width * 0.6;
  return (
    <div className={`aud-chart${fill ? " is-fill" : ""}`}>
      <div
        ref={ref}
        className="aud-chart-plot"
        style={fill ? { minHeight: height } : { height }}
        tabIndex={n ? 0 : undefined}
        role="group"
        aria-label={`${label}. Use the left and right arrow keys to read each ${bucket}; Enter opens it in ${pickLabel}.`}
        onKeyDown={keys}
        onBlur={() => setActive(null)}
      >
        {width > 0 && n > 0 && (
          <svg width={width} height={H} aria-hidden="true" onPointerMove={point} onPointerLeave={() => !keyboard && setActive(null)} onClick={() => pick(row)} className={onPick ? "is-pickable" : undefined}>
            <defs>
              <linearGradient id={gid} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0" className="aud-chart-stop" />
                <stop offset="1" className="aud-chart-stop is-low" />
              </linearGradient>
            </defs>
            {ticks.map((t) => (
              <g key={t}>
                <line className="aud-chart-grid" x1={m.l} x2={m.l + w} y1={f1(y(t))} y2={f1(y(t))} />
                <text className="aud-chart-axis" x={m.l - 8} y={y(t) + 3.5} textAnchor="end">
                  {compact(t)}
                </text>
              </g>
            ))}
            {row && <rect className="aud-chart-band" x={m.l + slot * active} y={m.t} width={slot} height={h} rx="5" />}
            {series.map((s, i) => {
              const total = Number(s.total) || 0;
              const bad = Math.min(total, Number(s.bad) || 0);
              if (!total) return null;
              const x = cx(i) - bar / 2;
              const dim = row && active !== i ? " is-dim" : "";
              const good = total - bad;
              return (
                <g key={s.at} className={`aud-chart-col${dim}`}>
                  {good > 0 && <path className="aud-chart-bar" d={topRounded(x, y(total), bar, y(bad) - y(total), 3)} fill={`url(#${gid})`} />}
                  {bad > 0 && (good > 0 ? <rect className="aud-chart-bad" x={f1(x)} y={f1(y(bad))} width={f1(bar)} height={f1(m.t + h - y(bad))} /> : <path className="aud-chart-bad" d={topRounded(x, y(bad), bar, m.t + h - y(bad), 3)} />)}
                </g>
              );
            })}
            <line className="aud-chart-base" x1={m.l} x2={m.l + w} y1={m.t + h} y2={m.t + h} />
            {series.map((s, i) =>
              i % every === 0 ? (
                <text key={s.at} className="aud-chart-axis" x={Math.min(Math.max(cx(i), m.l + 14), m.l + w - 14)} y={H - 6} textAnchor="middle">
                  {axisLabel(s)}
                </text>
              ) : null,
            )}
          </svg>
        )}
        {width > 0 && max === 0 && <p className="aud-chart-empty">{empty}</p>}
        {row && (
          <div className="aud-chart-tip" style={right ? { right: Math.max(4, width - cx(active) + 12) } : { left: Math.min(width - 150, cx(active) + 12) }} aria-hidden="true">
            <strong>{title(row)}</strong>
            <span>
              <i className="is-all" />
              Entries <b>{count(row.total)}</b>
            </span>
            <span>
              <i className="is-bad" />
              Failed or refused <b>{count(row.bad)}</b>
            </span>
            {onPick && row.total > 0 && <small>Click to open in {pickLabel}</small>}
          </div>
        )}
        <span className="aud-sr" aria-live="polite">
          {keyboard && row ? `${title(row)}: ${count(row.total)} entries, ${count(row.bad)} failed or refused.` : ""}
        </span>
      </div>
    </div>
  );
}
