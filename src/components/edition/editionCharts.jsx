import { dayLong, dayShort, niceStep, smoothPath, Tip, usePointer } from "../dashboard/overviewCharts.jsx";
import { compact, fmtInt, fmtQar, useSafeId, useSize } from "../dashboard/overviewKit.jsx";
import { PRIORITY_COLOR } from "../qnbn/networkCharts.jsx";

// An edition's live charts on its home page, drawn like QNBN's (bars grow, lines trace) with the industry's own labels.
const hourLabel = (iso) => new Date(iso).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Qatar" });
const monthShort = (ym) => new Date(`${ym}-15T12:00:00Z`).toLocaleDateString("en-GB", { month: "short", timeZone: "UTC" });
const monthLong = (ym) => new Date(`${ym}-15T12:00:00Z`).toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });
const withUnit = (v, unit, decimals) => (v == null ? "—" : `${Number(v).toLocaleString("en-US", { minimumFractionDigits: decimals, maximumFractionDigits: decimals })}${unit === "%" ? "%" : unit ? ` ${unit}` : ""}`);

/** The last 30 days: the work raised by priority (stacked bars) and the edition's measure (line: availability, on-time…). */
export function EditionDaysChart({ daily }) {
  const [ref, { width, height }] = useSize();
  const id = useSafeId("ed");
  const rows = daily?.days ?? [];
  const line = daily?.line ?? { label: "", unit: "", decimals: 1 };
  const n = rows.length;
  const m = { l: 30, r: 52, t: 12, b: 20 };
  const w = Math.max(0, width - m.l - m.r);
  const h = Math.max(0, height - m.t - m.b);
  const slot = n ? w / n : 0;
  const [hover, pointer] = usePointer(n, m.l + slot / 2, slot);
  let chart = null;
  if (n > 1 && w > 40 && h > 30) {
    const totals = rows.map((r) => r.total);
    const tick = Math.max(1, Math.ceil(niceStep(Math.max(...totals, 4))));
    const hi = Math.max(tick, Math.ceil((Math.max(...totals) * 1.12) / tick) * tick);
    const values = rows.map((r) => r.line).filter((v) => v != null);
    const span = Math.max(...values) - Math.min(...values) || Math.abs(values[0] ?? 1) * 0.02 || 1;
    const lo = Math.min(...values) - span * 0.25;
    const top = Math.max(...values) + span * 0.15;
    const x = (i) => m.l + slot * i + slot / 2;
    const yB = (v) => m.t + h - (v / hi) * h;
    const yL = (v) => m.t + h - ((v - lo) / Math.max(1e-9, top - lo)) * h;
    const ticks = [];
    for (let t = 0; t <= hi + 1e-6; t += tick) ticks.push(t);
    const linePath = smoothPath(rows.map((r, i) => [x(i), yL(r.line)]));
    const area = linePath ? `${linePath}L${x(n - 1).toFixed(1)},${(m.t + h).toFixed(1)}L${x(0).toFixed(1)},${(m.t + h).toFixed(1)}Z` : "";
    chart = { x, yB, yL, ticks, lo, top, linePath, area, bar: Math.max(3, slot * 0.6) };
  }
  const point = hover != null && chart ? rows[hover] : null;
  return (
    <div ref={ref} className="xo-chart">
      {chart ? (
        <>
          <svg width={width} height={height} role="img" aria-label={`${daily.bars} by priority and ${line.label} over the last ${n} days`} {...pointer}>
            <defs>
              <linearGradient id={`${id}-a`} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0" stopColor="#14b8a6" stopOpacity="0.16" />
                <stop offset="0.75" stopColor="#14b8a6" stopOpacity="0" />
              </linearGradient>
            </defs>
            {chart.ticks.map((t) => (
              <g key={t}>
                <line className="xo-grid" x1={m.l} x2={m.l + w} y1={chart.yB(t)} y2={chart.yB(t)} />
                <text className="xo-axis" x={m.l - 6} y={chart.yB(t) + 3} textAnchor="end">
                  {t}
                </text>
              </g>
            ))}
            {[chart.lo, chart.top].map((t, i) => (
              <text key={i} className="xo-axis is-teal" x={m.l + w + 6} y={chart.yL(t) + 3}>
                {withUnit(t, line.unit, line.decimals > 1 ? 1 : line.decimals)}
              </text>
            ))}
            {hover != null && <rect className="net-hover" x={chart.x(hover) - slot / 2} y={m.t} width={slot} height={h} />}
            <path className="xo-area" d={chart.area} fill={`url(#${id}-a)`} />
            {rows.map((r, i) => {
              let below = 0;
              return (
                <g key={r.date} className={`xo-bar${hover === i ? " is-hover" : ""}`} style={{ animationDelay: `${i * 22}ms` }}>
                  {["p4", "p3", "p2", "p1"].map((p) => {
                    const v = r[p] ?? 0;
                    if (!v) return null;
                    const bottom = chart.yB(below);
                    below += v;
                    const top = chart.yB(below);
                    return <rect key={p} x={chart.x(i) - chart.bar / 2} y={top} width={chart.bar} height={Math.max(0, bottom - top)} rx="1.5" fill={PRIORITY_COLOR[p.toUpperCase()]} />;
                  })}
                </g>
              );
            })}
            <path className="xo-line is-late is-glow" d={chart.linePath} pathLength="1" stroke="#0d9488" strokeWidth="2.4" />
            {rows.map((r, i) =>
              i % 7 === (n - 1) % 7 ? (
                <text key={`x-${r.date}`} className="xo-axis" x={chart.x(i)} y={height - 5} textAnchor={i === n - 1 ? "end" : "middle"}>
                  {i === n - 1 ? "Yesterday" : dayShort(r.date)}
                </text>
              ) : null,
            )}
            {point && <circle cx={chart.x(hover)} cy={chart.yL(point.line)} r="4" fill="#0d9488" stroke="#fff" strokeWidth="1.5" />}
          </svg>
          {point && (
            <Tip x={chart.x(hover)} y={chart.yB(point.total)} width={width}>
              <strong>{dayLong(point.date)}</strong>
              <span>
                <b>{fmtInt(point.total)}</b> {daily.bars} · P1 {point.p1} · P2 {point.p2} · P3 {point.p3} · P4 {point.p4}
              </span>
              <span>
                {line.label} <b>{withUnit(point.line, line.unit, line.decimals)}</b>
              </span>
            </Tip>
          )}
        </>
      ) : (
        <span className="xo-chart-empty">Reading 30 days from Microsoft Fabric…</span>
      )}
    </div>
  );
}

/** The last 24 hours: events per hour (bars) and the edition's live measure (line); a notable hour is marked. */
export function EditionHoursChart({ hourly }) {
  const [ref, { width, height }] = useSize();
  const id = useSafeId("eh");
  const rows = hourly?.hours ?? [];
  const line = hourly?.line ?? { label: "", unit: "", decimals: 1 };
  const n = rows.length;
  const m = { l: 28, r: 56, t: 14, b: 20 };
  const w = Math.max(0, width - m.l - m.r);
  const h = Math.max(0, height - m.t - m.b);
  const slot = n ? w / n : 0;
  const [hover, pointer] = usePointer(n, m.l + slot / 2, slot);
  let chart = null;
  if (n > 1 && w > 40 && h > 30) {
    const bars = rows.map((r) => r.bars ?? 0);
    const tick = Math.max(1, Math.ceil(niceStep(Math.max(...bars, 3))));
    const hi = Math.max(tick, Math.ceil((Math.max(...bars) * 1.2) / tick) * tick);
    const values = rows.map((r) => r.line);
    const top = Math.max(...values) * 1.15 || 1;
    const x = (i) => m.l + slot * i + slot / 2;
    const yB = (v) => m.t + h - (v / hi) * h;
    const yL = (v) => m.t + h - (Math.min(v, top) / top) * h;
    const ticks = [];
    for (let t = 0; t <= hi + 1e-6; t += tick) ticks.push(t);
    chart = { x, yB, yL, ticks, top, path: smoothPath(rows.map((r, i) => [x(i), yL(r.line)])), bar: Math.max(3, slot * 0.56) };
  }
  const point = hover != null && chart ? rows[hover] : null;
  const last = rows.at(-1);
  return (
    <div ref={ref} className="xo-chart">
      {chart ? (
        <>
          <svg width={width} height={height} role="img" aria-label={`${hourly.bars.label} and ${line.label} over the last 24 hours`} {...pointer}>
            <defs>
              <linearGradient id={`${id}-b`} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0" stopColor="#fbbf24" />
                <stop offset="1" stopColor="#f97316" />
              </linearGradient>
            </defs>
            {chart.ticks.map((t) => (
              <g key={t}>
                <line className="xo-grid" x1={m.l} x2={m.l + w} y1={chart.yB(t)} y2={chart.yB(t)} />
                <text className="xo-axis" x={m.l - 6} y={chart.yB(t) + 3} textAnchor="end">
                  {t}
                </text>
              </g>
            ))}
            {[0, chart.top].map((t) => (
              <text key={t} className="xo-axis is-violet" x={m.l + w + 6} y={chart.yL(t) + 3}>
                {t ? compact(t, { compactFrom: 1e4 }) : "0"}
                {t && line.unit && line.unit !== "%" ? ` ${line.unit}` : t && line.unit === "%" ? "%" : ""}
              </text>
            ))}
            {hover != null && <rect className="net-hover" x={chart.x(hover) - slot / 2} y={m.t} width={slot} height={h} />}
            {rows.map((r, i) => (r.event ? <rect key={`band-${r.at}`} className="net-cut-band" x={chart.x(i) - slot / 2} y={m.t} width={slot + 0.5} height={h} /> : null))}
            {rows.map((r, i) => (
              <rect key={r.at} className={`xo-bar${hover === i ? " is-hover" : ""}`} x={chart.x(i) - chart.bar / 2} y={chart.yB(r.bars ?? 0)} width={chart.bar} height={Math.max(0, m.t + h - chart.yB(r.bars ?? 0))} rx="2" fill={`url(#${id}-b)`} style={{ animationDelay: `${i * 28}ms` }} />
            ))}
            <path className="xo-line is-late is-glow" d={chart.path} pathLength="1" stroke="#7c3aed" strokeWidth="2.4" />
            {rows.map((r, i) =>
              r.event ? (
                <g key={`ev-${r.at}`} className="xo-cut" transform={`translate(${chart.x(i)},${m.t + 2})`}>
                  <circle r="3.5" fill="#e11d48" />
                  <title>{`${r.event} at ${hourLabel(r.at)}`}</title>
                </g>
              ) : null,
            )}
            {rows.map((r, i) =>
              i % 6 === (n - 1) % 6 ? (
                <text key={`x-${r.at}`} className="xo-axis" x={chart.x(i)} y={height - 5} textAnchor={i === n - 1 ? "end" : "middle"}>
                  {i === n - 1 ? "Now" : hourLabel(r.at)}
                </text>
              ) : null,
            )}
            {last && (
              <g transform={`translate(${chart.x(n - 1)},${chart.yL(last.line)})`}>
                <circle className="xo-spark-ping" r="4" stroke="#7c3aed" />
                <circle r="3.4" fill="#7c3aed" stroke="#fff" strokeWidth="1.5" />
              </g>
            )}
          </svg>
          {point && (
            <Tip x={chart.x(hover)} y={chart.yB(point.bars ?? 0)} width={width}>
              <strong>{hourLabel(point.at)} Doha</strong>
              <span>
                <b>{fmtInt(point.bars)}</b> {hourly.bars.label.toLowerCase()}
              </span>
              <span>
                {line.label} <b>{withUnit(point.line, line.unit, line.decimals)}</b>
              </span>
              {point.event && <span>{point.event}</span>}
            </Tip>
          )}
        </>
      ) : (
        <span className="xo-chart-empty">Reading the last 24 hours from Microsoft Fabric…</span>
      )}
    </div>
  );
}

/** Revenue over 12 months (bars) with the edition's money lost to penalties, credits or claims (line). */
export function EditionRevenueChart({ revenue }) {
  const [ref, { width, height }] = useSize();
  const id = useSafeId("er");
  const rows = revenue?.months ?? [];
  const n = rows.length;
  const m = { l: 44, r: 50, t: 12, b: 20 };
  const w = Math.max(0, width - m.l - m.r);
  const h = Math.max(0, height - m.t - m.b);
  const slot = n ? w / n : 0;
  const [hover, pointer] = usePointer(n, m.l + slot / 2, slot);
  let chart = null;
  if (n > 1 && w > 40 && h > 30) {
    const mrc = rows.map((r) => r.mrc ?? 0);
    const step = 10 ** Math.max(0, Math.floor(Math.log10(Math.max(...mrc))) - 1);
    const lo = Math.floor((Math.min(...mrc) * 0.86) / step) * step;
    const hi = Math.ceil((Math.max(...mrc) * 1.03) / step) * step;
    const credits = rows.map((r) => r.credits ?? 0);
    const cHi = Math.max(1, Math.max(...credits) * 1.3);
    const x = (i) => m.l + slot * i + slot / 2;
    const yM = (v) => m.t + h - ((v - lo) / Math.max(1, hi - lo)) * h;
    const yC = (v) => m.t + h - (v / cHi) * h;
    chart = { x, yM, yC, lo, hi, cHi, line: smoothPath(rows.map((r, i) => [x(i), yC(r.credits ?? 0)])), bar: Math.max(4, slot * 0.58) };
  }
  const point = hover != null && chart ? rows[hover] : null;
  return (
    <div ref={ref} className="xo-chart">
      {chart ? (
        <>
          <svg width={width} height={height} role="img" aria-label={`${revenue.bar} and ${revenue.line} over 12 months`} {...pointer}>
            <defs>
              <linearGradient id={`${id}-m`} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0" stopColor="#6366f1" />
                <stop offset="1" stopColor="#2563eb" />
              </linearGradient>
            </defs>
            {[chart.lo, (chart.lo + chart.hi) / 2, chart.hi].map((t) => (
              <g key={t}>
                <line className="xo-grid" x1={m.l} x2={m.l + w} y1={chart.yM(t)} y2={chart.yM(t)} />
                <text className="xo-axis" x={m.l - 6} y={chart.yM(t) + 3} textAnchor="end">
                  {compact(t, { compactFrom: 1e3 })}
                </text>
              </g>
            ))}
            {[0, chart.cHi].map((t) => (
              <text key={t} className="xo-axis is-rose" x={m.l + w + 6} y={chart.yC(t) + 3}>
                {t ? compact(t, { compactFrom: 1e3 }) : "0"}
              </text>
            ))}
            {hover != null && <rect className="net-hover" x={chart.x(hover) - slot / 2} y={m.t} width={slot} height={h} />}
            {rows.map((r, i) => (
              <rect key={r.month} className={`xo-bar${hover === i ? " is-hover" : ""}`} x={chart.x(i) - chart.bar / 2} y={chart.yM(r.mrc ?? chart.lo)} width={chart.bar} height={Math.max(0, m.t + h - chart.yM(r.mrc ?? chart.lo))} rx="3" fill={`url(#${id}-m)`} style={{ animationDelay: `${i * 45}ms` }} />
            ))}
            <path className="xo-line is-late" d={chart.line} pathLength="1" stroke="#e11d48" strokeWidth="2" />
            {rows.map((r, i) =>
              i % 2 === (n - 1) % 2 ? (
                <text key={`x-${r.month}`} className="xo-axis" x={chart.x(i)} y={height - 5} textAnchor="middle">
                  {monthShort(r.month)}
                </text>
              ) : null,
            )}
          </svg>
          {point && (
            <Tip x={chart.x(hover)} y={chart.yM(point.mrc ?? chart.lo)} width={width}>
              <strong>{monthLong(point.month)}</strong>
              <span>
                {revenue.bar.replace(/\s*\(QAR\)$/, "")} <b>{fmtQar(point.mrc)}</b>
              </span>
              <span>
                {revenue.line} {fmtQar(point.credits)}
              </span>
            </Tip>
          )}
        </>
      ) : (
        <span className="xo-chart-empty">Reading 12 months of revenue…</span>
      )}
    </div>
  );
}
