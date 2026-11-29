import { useState } from "react";
import { dayLong, dayShort, niceStep, smoothPath, Tip, usePointer } from "../dashboard/overviewCharts.jsx";
import { compact, fmtInt, fmtQar, useSafeId, useSize } from "../dashboard/overviewKit.jsx";

// The Telecommunications edition's live charts on the home page: drawn like the hotel's (bars grow, lines trace, rings fill).
export const PRIORITY_COLOR = { P1: "#e11d48", P2: "#f97316", P3: "#f5b301", P4: "#38bdf8" };
const hourLabel = (iso) => new Date(iso).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Qatar" });
const monthShort = (ym) => new Date(`${ym}-15T12:00:00Z`).toLocaleDateString("en-GB", { month: "short", timeZone: "UTC" });
const monthLong = (ym) => new Date(`${ym}-15T12:00:00Z`).toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });

/** Line segments through the points that have a value (a gap where the readings stop). */
function segments(points) {
  const out = [];
  let run = [];
  for (const p of points) {
    if (p[1] == null) {
      if (run.length) out.push(run);
      run = [];
    } else run.push(p);
  }
  if (run.length) out.push(run);
  return out;
}

/** The last 30 days from Microsoft Fabric: faults reported by priority (stacked bars) and the network's availability (line). */
export function NetDaysChart({ days }) {
  const [ref, { width, height }] = useSize();
  const id = useSafeId("nd");
  const rows = days ?? [];
  const n = rows.length;
  const m = { l: 30, r: 46, t: 12, b: 20 };
  const w = Math.max(0, width - m.l - m.r);
  const h = Math.max(0, height - m.t - m.b);
  const slot = n ? w / n : 0;
  const [hover, pointer] = usePointer(n, m.l + slot / 2, slot);
  let chart = null;
  if (n > 1 && w > 40 && h > 30) {
    const totals = rows.map((r) => (r.p1 ?? 0) + (r.p2 ?? 0) + (r.p3 ?? 0) + (r.p4 ?? 0));
    const tick = Math.max(1, Math.ceil(niceStep(Math.max(...totals, 4))));
    const hi = Math.max(tick, Math.ceil((Math.max(...totals) * 1.12) / tick) * tick);
    const avail = rows.map((r) => r.availabilityPct).filter((v) => v != null);
    const lo = Math.min(99.9, Math.floor((Math.min(...avail, 99.95) - 0.02) * 10) / 10);
    const x = (i) => m.l + slot * i + slot / 2;
    const yF = (v) => m.t + h - (v / hi) * h;
    const yA = (v) => m.t + h - ((Math.max(lo, v) - lo) / (100 - lo)) * h;
    const ticks = [];
    for (let t = 0; t <= hi + 1e-6; t += tick) ticks.push(t);
    const pts = rows.map((r, i) => [x(i), r.availabilityPct == null ? null : yA(r.availabilityPct)]);
    const line = smoothPath(pts.filter((p) => p[1] != null));
    const area = line ? `${line}L${x(n - 1).toFixed(1)},${(m.t + h).toFixed(1)}L${x(0).toFixed(1)},${(m.t + h).toFixed(1)}Z` : "";
    chart = { x, yF, yA, ticks, lo, line, area, bar: Math.max(3, slot * 0.6) };
  }
  const point = hover != null && chart ? rows[hover] : null;
  return (
    <div ref={ref} className="xo-chart">
      {chart ? (
        <>
          <svg width={width} height={height} role="img" aria-label={`Faults reported and network availability over the last ${n} days`} {...pointer}>
            <defs>
              <linearGradient id={`${id}-a`} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0" stopColor="#14b8a6" stopOpacity="0.16" />
                <stop offset="0.75" stopColor="#14b8a6" stopOpacity="0" />
              </linearGradient>
            </defs>
            {chart.ticks.map((t) => (
              <g key={t}>
                <line className="xo-grid" x1={m.l} x2={m.l + w} y1={chart.yF(t)} y2={chart.yF(t)} />
                <text className="xo-axis" x={m.l - 6} y={chart.yF(t) + 3} textAnchor="end">
                  {t}
                </text>
              </g>
            ))}
            {[chart.lo, 100].map((t) => (
              <text key={t} className="xo-axis is-teal" x={m.l + w + 6} y={chart.yA(t) + 3}>
                {t === 100 ? "100%" : `${t.toFixed(1)}%`}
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
                    const bottom = chart.yF(below);
                    below += v;
                    const top = chart.yF(below);
                    return <rect key={p} x={chart.x(i) - chart.bar / 2} y={top} width={chart.bar} height={Math.max(0, bottom - top)} rx="1.5" fill={PRIORITY_COLOR[p.toUpperCase()]} />;
                  })}
                </g>
              );
            })}
            <path className="xo-line is-late is-glow" d={chart.line} pathLength="1" stroke="#0d9488" strokeWidth="2.4" />
            {rows.map((r, i) =>
              i % 7 === (n - 1) % 7 ? (
                <text key={`x-${r.date}`} className="xo-axis" x={chart.x(i)} y={height - 5} textAnchor={i === n - 1 ? "end" : "middle"}>
                  {i === n - 1 ? "Yesterday" : dayShort(r.date)}
                </text>
              ) : null,
            )}
            {point?.availabilityPct != null && <circle cx={chart.x(hover)} cy={chart.yA(point.availabilityPct)} r="4" fill="#0d9488" stroke="#fff" strokeWidth="1.5" />}
          </svg>
          {point && (
            <Tip x={chart.x(hover)} y={chart.yF((point.p1 ?? 0) + (point.p2 ?? 0) + (point.p3 ?? 0) + (point.p4 ?? 0))} width={width}>
              <strong>{dayLong(point.date)}</strong>
              <span>
                <b>{fmtInt(point.faults)}</b> faults · P1 {point.p1} · P2 {point.p2} · P3 {point.p3} · P4 {point.p4}
              </span>
              <span>
                Availability <b>{point.availabilityPct?.toFixed(3)}%</b>
              </span>
              <span>
                {fmtInt(point.repaired)} repaired{point.withinSlaPct != null ? `, ${point.withinSlaPct}% inside the SLA` : ""}
                {point.mttrH != null ? ` · ${point.mttrH} h on average` : ""}
              </span>
              {(point.majors > 0 || point.creditsQar > 0) && (
                <span>
                  {point.majors ? `${point.majors} major incident${point.majors === 1 ? "" : "s"} · ` : ""}
                  {fmtQar(point.creditsQar)} credits
                </span>
              )}
              <span>{fmtInt(point.delivered)} orders delivered</span>
            </Tip>
          )}
        </>
      ) : (
        <span className="xo-chart-empty">Reading 30 days from Microsoft Fabric…</span>
      )}
    </div>
  );
}

/** The last 24 hours of fibre health from Microsoft Fabric: alarms raised (bars) and the cables' loss over their baseline (line); a cut is marked. */
export function FibreHealthChart({ hours }) {
  const [ref, { width, height }] = useSize();
  const id = useSafeId("fh");
  const rows = hours ?? [];
  const n = rows.length;
  const m = { l: 28, r: 48, t: 14, b: 20 };
  const w = Math.max(0, width - m.l - m.r);
  const h = Math.max(0, height - m.t - m.b);
  const slot = n ? w / n : 0;
  const [hover, pointer] = usePointer(n, m.l + slot / 2, slot);
  let chart = null;
  if (n > 1 && w > 40 && h > 30) {
    const alarms = rows.map((r) => r.alarms ?? 0);
    const tick = Math.max(1, Math.ceil(niceStep(Math.max(...alarms, 3))));
    const hi = Math.max(tick, Math.ceil((Math.max(...alarms) * 1.2) / tick) * tick);
    const losses = rows.map((r) => r.lossDb).filter((v) => v != null);
    const lossHi = Math.max(0.3, Math.ceil(Math.max(...losses, 0.2) * 1.25 * 10) / 10);
    const x = (i) => m.l + slot * i + slot / 2;
    const yA = (v) => m.t + h - (v / hi) * h;
    const yL = (v) => m.t + h - (Math.min(v, lossHi) / lossHi) * h;
    const ticks = [];
    for (let t = 0; t <= hi + 1e-6; t += tick) ticks.push(t);
    const lines = segments(rows.map((r, i) => [x(i), r.lossDb == null ? null : yL(r.lossDb)])).map((s) => smoothPath(s));
    chart = { x, yA, yL, ticks, lossHi, lines, bar: Math.max(3, slot * 0.56) };
  }
  const point = hover != null && chart ? rows[hover] : null;
  const lastLoss = [...rows].reverse().find((r) => r.lossDb != null);
  return (
    <div ref={ref} className="xo-chart">
      {chart ? (
        <>
          <svg width={width} height={height} role="img" aria-label="Fibre health over the last 24 hours: alarms and optical loss" {...pointer}>
            <defs>
              <linearGradient id={`${id}-b`} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0" stopColor="#fbbf24" />
                <stop offset="1" stopColor="#f97316" />
              </linearGradient>
            </defs>
            {chart.ticks.map((t) => (
              <g key={t}>
                <line className="xo-grid" x1={m.l} x2={m.l + w} y1={chart.yA(t)} y2={chart.yA(t)} />
                <text className="xo-axis" x={m.l - 6} y={chart.yA(t) + 3} textAnchor="end">
                  {t}
                </text>
              </g>
            ))}
            {[0, chart.lossHi].map((t) => (
              <text key={t} className="xo-axis is-violet" x={m.l + w + 6} y={chart.yL(t) + 3}>
                {t ? `${t.toFixed(1)} dB` : "0 dB"}
              </text>
            ))}
            {hover != null && <rect className="net-hover" x={chart.x(hover) - slot / 2} y={m.t} width={slot} height={h} />}
            {rows.map((r, i) => (r.cut ? <rect key={`band-${r.at}`} className="net-cut-band" x={chart.x(i) - slot / 2} y={m.t} width={slot + 0.5} height={h} /> : null))}
            {rows.map((r, i) => (
              <rect key={r.at} className={`xo-bar${hover === i ? " is-hover" : ""}`} x={chart.x(i) - chart.bar / 2} y={chart.yA(r.alarms ?? 0)} width={chart.bar} height={Math.max(0, m.t + h - chart.yA(r.alarms ?? 0))} rx="2" fill={`url(#${id}-b)`} style={{ animationDelay: `${i * 28}ms` }} />
            ))}
            {chart.lines.map((d, i) => (
              <path key={i} className="xo-line is-late is-glow" d={d} pathLength="1" stroke="#7c3aed" strokeWidth="2.4" />
            ))}
            {rows.map((r, i) =>
              r.cut ? (
                <g key={`cut-${r.at}`} className="xo-cut" transform={`translate(${chart.x(i)},${m.t + 2})`}>
                  <circle r="3.5" fill="#e11d48" />
                  <title>{`${r.cut} cable${r.cut === 1 ? "" : "s"} cut at ${hourLabel(r.at)}`}</title>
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
            {lastLoss && (
              <g transform={`translate(${chart.x(rows.lastIndexOf(lastLoss))},${chart.yL(lastLoss.lossDb)})`}>
                <circle className="xo-spark-ping" r="4" stroke="#7c3aed" />
                <circle r="3.4" fill="#7c3aed" stroke="#fff" strokeWidth="1.5" />
              </g>
            )}
          </svg>
          {point && (
            <Tip x={chart.x(hover)} y={chart.yA(point.alarms ?? 0)} width={width}>
              <strong>{hourLabel(point.at)} Doha</strong>
              <span>
                <b>{fmtInt(point.alarms)}</b> alarms raised
              </span>
              <span>{point.lossDb != null ? <>Loss over baseline <b>{point.lossDb.toFixed(2)} dB</b> on average</> : "No readings this hour yet"}</span>
              <span>
                {fmtInt(point.drifting)} cables drifting{point.cut ? ` · ${point.cut} cut` : ""}
                {point.das != null ? ` · DAS ${point.das}` : ""}
              </span>
            </Tip>
          )}
        </>
      ) : (
        <span className="xo-chart-empty">Reading the fibre's last 24 hours from Microsoft Fabric…</span>
      )}
    </div>
  );
}

/** A donut with its legend and ranked bars beside it (e.g. why fibre failed, and the largest clients). */
export function SplitDonut({ slices, total, totalLabel, format = fmtInt, bars = [], barsTitle, barFormat = fmtInt }) {
  const [active, setActive] = useState(null);
  const items = (slices ?? []).filter((s) => s.value > 0);
  const sum = items.reduce((s, x) => s + x.value, 0);
  const size = 112;
  const thickness = 16;
  const r = (size - thickness) / 2;
  const c = 2 * Math.PI * r;
  let offset = 0;
  const arcs = items.map((item) => {
    const length = sum ? (item.value / sum) * c : 0;
    const arc = { ...item, length, offset, share: sum ? (item.value / sum) * 100 : 0 };
    offset += length;
    return arc;
  });
  const shown = arcs.find((a) => a.key === active) ?? null;
  const top = bars.slice(0, 6);
  const maxBar = Math.max(1, ...top.map((b) => b.value));
  if (!arcs.length) return <span className="xo-chart-empty">Reading QNBN's records…</span>;
  return (
    <div className="xo-mix">
      <div className="xo-donut">
        <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} role="img" aria-label={arcs.map((a) => `${a.label} ${Math.round(a.share)}%`).join(", ")}>
          <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--donut-track, #eef2f8)" strokeWidth={thickness} />
          {arcs.map((a, i) => (
            <circle
              key={a.key}
              className={`xo-seg${active === a.key ? " is-active" : ""}`}
              cx={size / 2}
              cy={size / 2}
              r={r}
              fill="none"
              stroke={a.color}
              strokeWidth={thickness}
              transform={`rotate(-90 ${size / 2} ${size / 2})`}
              style={{ strokeDasharray: `${Math.max(0, a.length - 1.5)}px ${c}px`, strokeDashoffset: `${-a.offset}px`, "--len": `${c}px`, animationDelay: `${i * 70}ms` }}
              onPointerEnter={() => setActive(a.key)}
              onPointerLeave={() => setActive(null)}
            />
          ))}
        </svg>
        <span className="xo-donut-label">
          <b>{shown ? `${Math.round(shown.share)}%` : format(total ?? sum)}</b>
          <small>{shown ? shown.label : totalLabel}</small>
        </span>
      </div>
      <ul className="xo-legend-list">
        {arcs.slice(0, 6).map((a) => (
          <li key={a.key} className={active === a.key ? "is-active" : ""} onPointerEnter={() => setActive(a.key)} onPointerLeave={() => setActive(null)}>
            <i style={{ background: a.color }} />
            <span>{a.label}</span>
            <b>{Math.round(a.share)}%</b>
          </li>
        ))}
      </ul>
      {top.length > 0 && (
        <div className="xo-nat">
          <span className="xo-mini-head">{barsTitle}</span>
          {top.map((b, i) => (
            <div key={b.label} className="xo-nat-row">
              <span title={b.label}>{b.label}</span>
              <span className="xo-nat-bar">
                <i style={{ width: `${(b.value / maxBar) * 100}%`, animationDelay: `${i * 80}ms`, background: b.color }} />
              </span>
              <b>{barFormat(b.value)}</b>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/** Monthly recurring revenue over 12 months (bars) with the service credits paid (line). */
export function RevenueChart({ months }) {
  const [ref, { width, height }] = useSize();
  const id = useSafeId("rv");
  const rows = months ?? [];
  const n = rows.length;
  const m = { l: 40, r: 46, t: 12, b: 20 };
  const w = Math.max(0, width - m.l - m.r);
  const h = Math.max(0, height - m.t - m.b);
  const slot = n ? w / n : 0;
  const [hover, pointer] = usePointer(n, m.l + slot / 2, slot);
  let chart = null;
  if (n > 1 && w > 40 && h > 30) {
    const mrc = rows.map((r) => r.mrc ?? 0);
    const lo = Math.floor((Math.min(...mrc) * 0.86) / 1e6) * 1e6;
    const hi = Math.ceil((Math.max(...mrc) * 1.03) / 1e6) * 1e6;
    const credits = rows.map((r) => r.credits ?? 0);
    const cHi = Math.max(10_000, Math.ceil((Math.max(...credits) * 1.3) / 10_000) * 10_000);
    const x = (i) => m.l + slot * i + slot / 2;
    const yM = (v) => m.t + h - ((v - lo) / Math.max(1, hi - lo)) * h;
    const yC = (v) => m.t + h - (v / cHi) * h;
    const line = smoothPath(rows.map((r, i) => [x(i), yC(r.credits ?? 0)]));
    chart = { x, yM, yC, lo, hi, cHi, line, bar: Math.max(4, slot * 0.58) };
  }
  const point = hover != null && chart ? rows[hover] : null;
  return (
    <div ref={ref} className="xo-chart">
      {chart ? (
        <>
          <svg width={width} height={height} role="img" aria-label="Monthly recurring revenue and service credits over 12 months" {...pointer}>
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
                  {compact(t, { compactFrom: 1e6 })}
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
                Recurring <b>{fmtQar(point.mrc)}</b>
              </span>
              <span>
                {fmtInt(point.services)} services · set-up {fmtQar(point.nrc)}
              </span>
              <span>Credits paid {fmtQar(point.credits)}</span>
            </Tip>
          )}
        </>
      ) : (
        <span className="xo-chart-empty">Reading 12 months of revenue…</span>
      )}
    </div>
  );
}

/** Orders in flight by stage, from the request to the OTDR acceptance test and handover: rising columns. */
export function StageFlow({ stages, order, atRisk = 0 }) {
  const max = Math.max(1, ...order.map((s) => stages[s] ?? 0));
  const total = order.reduce((sum, s) => sum + (stages[s] ?? 0), 0);
  return (
    <div className="net-flow" role="img" aria-label={`${total} orders in flight: ${order.map((s) => `${s} ${stages[s] ?? 0}`).join(", ")}`}>
      {order.map((s, i) => {
        const v = stages[s] ?? 0;
        return (
          <div key={s} className="net-flow-col" style={{ "--h": `${Math.max(4, (v / max) * 100)}%`, "--i": i, "--hue": 225 + i * 11 }}>
            <span className="net-flow-bar">
              <i />
            </span>
            <b>{fmtInt(v)}</b>
            <small>{s}</small>
          </div>
        );
      })}
      {atRisk > 0 && <span className="net-flow-risk">{atRisk} at risk of missing the committed date</span>}
    </div>
  );
}
