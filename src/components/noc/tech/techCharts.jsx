import { Fragment } from "react";

/** Charts of the CTO's view, drawn in SVG with the theme's colours: the risk gauge, the reliability trend and the fault causes. */

export const CAUSE_COLOR = { excavation: "#fb7185", civil: "#f97316", splice: "#a78bfa", water: "#22d3ee", rodent: "#fbbf24", power: "#f472b6", odf: "#5b8cff", customer: "#94a3b8", planned: "#2ee6c5" };
const nice = (v) => {
  if (!v || v <= 0) return 1;
  const p = 10 ** Math.floor(Math.log10(v));
  const m = v / p;
  return (m <= 1 ? 1 : m <= 2 ? 2 : m <= 2.5 ? 2.5 : m <= 5 ? 5 : 10) * p;
};
const short = (n) => (n >= 1000 ? `${Math.round(n / 100) / 10}k` : String(Math.round(n * 10) / 10));

/** The network risk index on a half ring: the bands, the score's arc and its marker. */
export function RiskGauge({ score = 0, band = "", bands = [] }) {
  const cx = 130;
  const cy = 124;
  const r = 100;
  const v = Math.max(0, Math.min(100, score));
  const polar = (x, rr = r) => {
    const a = Math.PI * (1 - x / 100);
    return [cx + rr * Math.cos(a), cy - rr * Math.sin(a)];
  };
  const arc = (a, b, rr = r) => {
    const [x1, y1] = polar(a, rr);
    const [x2, y2] = polar(Math.min(b, 99.95), rr);
    return `M ${x1.toFixed(2)} ${y1.toFixed(2)} A ${rr} ${rr} 0 0 1 ${x2.toFixed(2)} ${y2.toFixed(2)}`;
  };
  const list = bands.length ? bands : [{ max: 29, tone: "ok" }, { max: 49, tone: "info" }, { max: 69, tone: "warn" }, { max: 84, tone: "bad" }, { max: 100, tone: "bad" }];
  let from = 0;
  const segments = list.map((b, i) => {
    const seg = { from, to: b.max + (i === list.length - 1 ? 0 : 1), tone: i === list.length - 1 ? "severe" : b.tone, label: b.label };
    from = b.max + 1;
    return seg;
  });
  const [mx, my] = polar(v, r);
  return (
    <svg className="tech-gauge" viewBox="0 0 260 150" role="img" aria-label={`Network risk index ${score} out of 100: ${band}`}>
      <defs>
        <linearGradient id="tech-gauge-grad" x1="0" x2="1">
          <stop offset="0" className="tech-stop-ok" />
          <stop offset="0.5" className="tech-stop-warn" />
          <stop offset="1" className="tech-stop-bad" />
        </linearGradient>
      </defs>
      <path d={arc(0, 100, r)} className="tech-gauge-track" />
      {segments.map((s) => (
        <path key={`${s.from}-${s.to}`} d={arc(s.from + 0.8, s.to - 0.8, r + 13)} className={`tech-gauge-band is-${s.tone}`}>
          {s.label && <title>{`${s.label}: ${s.from}–${Math.min(100, s.to)}`}</title>}
        </path>
      ))}
      {v > 0 && <path d={arc(0, v, r)} className="tech-gauge-value" stroke="url(#tech-gauge-grad)" />}
      {[0, 25, 50, 75, 100].map((t) => {
        const [tx, ty] = polar(t, r - 20);
        return (
          <text key={t} x={tx} y={ty + 3} className="tech-gauge-tick">
            {t}
          </text>
        );
      })}
      <circle cx={mx} cy={my} r="8" className="tech-gauge-marker" />
      <text x={cx} y={cy - 26} className="tech-gauge-score">
        {score}
      </text>
      <text x={cx} y={cy - 4} className="tech-gauge-band-label">
        {band}
      </text>
    </svg>
  );
}

/** Twelve weeks: cable faults (bars), MTTR in hours (line, left axis) and MTBF per cable in days (dashed line, right axis). */
export function TrendChart({ weeks = [] }) {
  const W = 640;
  const HH = 236;
  const L = 42;
  const R = 46;
  const T = 16;
  const B = 34;
  const n = Math.max(1, weeks.length);
  const step = (W - L - R) / n;
  const x = (i) => L + step * (i + 0.5);
  const plot = HH - T - B;
  const mttrMax = nice(Math.max(1, ...weeks.map((w) => w.mttrH ?? 0)) * 1.15);
  const mtbfMax = nice(Math.max(1, ...weeks.map((w) => (w.mtbfH ?? 0) / 24)) * 1.15);
  const faultMax = Math.max(1, ...weeks.map((w) => w.fibreFaults ?? 0));
  const y1 = (v) => T + plot * (1 - v / mttrMax);
  const y2 = (v) => T + plot * (1 - v / mtbfMax);
  const line = (get, y) => {
    const parts = [];
    let cur = [];
    weeks.forEach((w, i) => {
      const v = get(w);
      if (v == null) {
        if (cur.length) parts.push(cur);
        cur = [];
      } else cur.push(`${x(i).toFixed(1)},${y(v).toFixed(1)}`);
    });
    if (cur.length) parts.push(cur);
    return parts;
  };
  const mttr = line((w) => w.mttrH, y1);
  const mtbf = line((w) => (w.mtbfH == null ? null : w.mtbfH / 24), y2);
  return (
    <svg className="tech-chart" viewBox={`0 0 ${W} ${HH}`} role="img" aria-label="Cable faults, MTTR and MTBF by week over twelve weeks">
      {[0, 0.5, 1].map((f) => (
        <g key={f}>
          <line x1={L} x2={W - R} y1={T + plot * (1 - f)} y2={T + plot * (1 - f)} className="tech-chart-grid" />
          <text x={L - 6} y={T + plot * (1 - f) + 4} className="tech-chart-axis is-left">
            {short(mttrMax * f)} h
          </text>
          <text x={W - R + 6} y={T + plot * (1 - f) + 4} className="tech-chart-axis is-right">
            {short(mtbfMax * f)} d
          </text>
        </g>
      ))}
      {weeks.map((w, i) => {
        const h = ((w.fibreFaults ?? 0) / faultMax) * plot * 0.55;
        return <rect key={w.from} x={x(i) - step * 0.26} y={T + plot - h} width={step * 0.52} height={Math.max(0.5, h)} rx="3" className="tech-chart-bar" />;
      })}
      {mtbf.map((pts, k) => (
        <polyline key={`b${k}`} points={pts.join(" ")} className="tech-chart-line is-mtbf" />
      ))}
      {mttr.map((pts, k) => (
        <polyline key={`a${k}`} points={pts.join(" ")} className="tech-chart-line is-mttr" />
      ))}
      {weeks.map((w, i) => (
        <Fragment key={`p${w.from}`}>
          {w.mttrH != null && <circle cx={x(i)} cy={y1(w.mttrH)} r="3.6" className="tech-chart-dot is-mttr" />}
          {w.mtbfH != null && <circle cx={x(i)} cy={y2(w.mtbfH / 24)} r="3" className="tech-chart-dot is-mtbf" />}
          {i % 2 === (n % 2 === 0 ? 1 : 0) || i === n - 1 ? (
            <text x={x(i)} y={HH - 12} className="tech-chart-axis is-x">
              {w.label}
            </text>
          ) : null}
          <rect x={x(i) - step / 2} y={T} width={step} height={plot} className="tech-chart-hit">
            <title>{`Week of ${w.label}: ${w.fibreFaults} cable fault${w.fibreFaults === 1 ? "" : "s"} · MTTR ${w.mttrH ?? "–"} h · MTBF ${w.mtbfH != null ? `${Math.round((w.mtbfH / 24) * 10) / 10} days` : "–"} per cable · ${w.withinSlaPct ?? "–"}% inside the SLA`}</title>
          </rect>
        </Fragment>
      ))}
    </svg>
  );
}

/** What the faults were, week by week (stacked by QNBN's fault categories, the commonest at the bottom). */
export function CauseColumns({ weeks = [], causes = [] }) {
  const W = 640;
  const HH = 236;
  const L = 34;
  const R = 12;
  const T = 14;
  const B = 34;
  const n = Math.max(1, weeks.length);
  const step = (W - L - R) / n;
  const plot = HH - T - B;
  const keys = causes.map((c) => c.cause);
  const top = nice(Math.max(1, ...weeks.map((w) => Object.values(w.causes ?? {}).reduce((s, v) => s + v, 0))));
  const label = Object.fromEntries(causes.map((c) => [c.cause, c.label]));
  return (
    <svg className="tech-chart" viewBox={`0 0 ${W} ${HH}`} role="img" aria-label="Faults by cause, week by week, over twelve weeks">
      {[0, 0.5, 1].map((f) => (
        <g key={f}>
          <line x1={L} x2={W - R} y1={T + plot * (1 - f)} y2={T + plot * (1 - f)} className="tech-chart-grid" />
          <text x={L - 6} y={T + plot * (1 - f) + 4} className="tech-chart-axis is-left">
            {short(top * f)}
          </text>
        </g>
      ))}
      {weeks.map((w, i) => {
        let acc = 0;
        const x0 = L + step * i + step * 0.17;
        return (
          <g key={w.from}>
            {keys.map((k) => {
              const v = w.causes?.[k] ?? 0;
              if (!v) return null;
              const h = (v / top) * plot;
              const y = T + plot - acc - h;
              acc += h;
              return (
                <rect key={k} x={x0} y={y} width={step * 0.66} height={Math.max(0.5, h - 0.6)} rx="2" fill={CAUSE_COLOR[k] ?? "#94a3b8"} className="tech-cause-rect">
                  <title>{`Week of ${w.label}: ${v} × ${label[k] ?? k}`}</title>
                </rect>
              );
            })}
            {(i % 2 === (n % 2 === 0 ? 1 : 0) || i === n - 1) && (
              <text x={x0 + step * 0.33} y={HH - 12} className="tech-chart-axis is-x">
                {w.label}
              </text>
            )}
          </g>
        );
      })}
    </svg>
  );
}
