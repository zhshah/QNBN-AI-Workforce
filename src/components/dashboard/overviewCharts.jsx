import { useState } from "react";
import { compact, fmtInt, fmtQar, useSafeId, useSize } from "./overviewKit.jsx";

const f1 = (v) => v.toFixed(1);
export const asDate = (iso) => new Date(`${iso}T12:00:00Z`);
export const dayShort = (iso) => asDate(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
export const dayLong = (iso) => asDate(iso).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });

/** A smooth path through the points (monotone cubic, so the curve never overshoots between two points). */
export function smoothPath(points) {
  const n = points.length;
  if (n < 2) return "";
  if (n === 2) return `M${f1(points[0][0])},${f1(points[0][1])}L${f1(points[1][0])},${f1(points[1][1])}`;
  const dx = [];
  const slope = [];
  for (let i = 0; i < n - 1; i++) {
    dx[i] = points[i + 1][0] - points[i][0];
    slope[i] = (points[i + 1][1] - points[i][1]) / dx[i];
  }
  const tangent = [slope[0]];
  for (let i = 1; i < n - 1; i++) {
    tangent[i] = slope[i - 1] * slope[i] <= 0 ? 0 : (3 * (dx[i - 1] + dx[i])) / ((2 * dx[i] + dx[i - 1]) / slope[i - 1] + (dx[i] + 2 * dx[i - 1]) / slope[i]);
  }
  tangent[n - 1] = slope[n - 2];
  let d = `M${f1(points[0][0])},${f1(points[0][1])}`;
  for (let i = 0; i < n - 1; i++) {
    const third = dx[i] / 3;
    d += `C${f1(points[i][0] + third)},${f1(points[i][1] + tangent[i] * third)} ${f1(points[i + 1][0] - third)},${f1(points[i + 1][1] - tangent[i + 1] * third)} ${f1(points[i + 1][0])},${f1(points[i + 1][1])}`;
  }
  return d;
}

/** The point under the pointer (index into a series spaced `step` apart from `left`). */
export function usePointer(count, left, step) {
  const [index, setIndex] = useState(null);
  const handlers = {
    onPointerMove: (e) => {
      if (!count || !step) return;
      const rect = e.currentTarget.getBoundingClientRect();
      setIndex(Math.max(0, Math.min(count - 1, Math.round((e.clientX - rect.left - left) / step))));
    },
    onPointerLeave: () => setIndex(null),
  };
  return [index, handlers];
}

export function Tip({ x, y, width, children }) {
  return (
    <div className={`xo-tip${x > width - 180 ? " is-left" : ""}`} style={{ left: x, top: y }} role="status">
      {children}
    </div>
  );
}

export const niceStep = (span) => {
  const raw = span / 3;
  const power = 10 ** Math.floor(Math.log10(raw || 1));
  return [1, 2, 2.5, 5, 10].map((m) => m * power).find((s) => s >= raw) ?? raw;
};

/** The next 30 nights from the reservation ledger: occupancy (area) and ADR (line), with tonight and the demo day marked. */
export function ForecastChart({ forecast, demoDay }) {
  const [ref, { width, height }] = useSize();
  const id = useSafeId("fc");
  const rows = forecast ?? [];
  const n = rows.length;
  const m = { l: 34, r: 42, t: 22, b: 20 };
  const w = Math.max(0, width - m.l - m.r);
  const h = Math.max(0, height - m.t - m.b);
  const step = n > 1 ? w / (n - 1) : 0;
  const [hover, pointer] = usePointer(n, m.l, step);
  const ready = n > 1 && w > 40 && h > 30;
  let chart = null;
  if (ready) {
    const occupancy = rows.map((r) => r.occupancy);
    const rates = rows.map((r) => r.adr).filter((v) => v > 0);
    const occLo = Math.max(0, Math.min(80, Math.floor((Math.min(...occupancy) - 4) / 5) * 5));
    const adrLo = Math.floor((Math.min(...rates) * 0.94) / 50) * 50;
    const adrHi = Math.ceil((Math.max(...rates) * 1.04) / 50) * 50;
    const x = (i) => m.l + i * step;
    const yOcc = (v) => m.t + h - ((v - occLo) / (100 - occLo)) * h;
    const yAdr = (v) => m.t + h - ((v - adrLo) / (adrHi - adrLo || 1)) * h;
    const occLine = smoothPath(rows.map((r, i) => [x(i), yOcc(r.occupancy)]));
    const adrLine = smoothPath(rows.map((r, i) => [x(i), yAdr(r.adr || adrLo)]));
    const demo = rows.findIndex((r) => r.night === demoDay);
    const ticks = [occLo, (occLo + 100) / 2, 100];
    chart = { x, yOcc, yAdr, occLine, adrLine, area: `${occLine}L${f1(x(n - 1))},${m.t + h}L${f1(x(0))},${m.t + h}Z`, demo, ticks, adrTicks: [adrLo, (adrLo + adrHi) / 2, adrHi] };
  }
  const point = hover != null && chart ? rows[hover] : null;
  return (
    <div ref={ref} className="xo-chart">
      {chart ? (
        <>
          <svg width={width} height={height} role="img" aria-label={`Occupancy and ADR for the next ${n} nights, ${rows[0].occupancy}% tonight`} {...pointer}>
            <defs>
              <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0" stopColor="var(--accent)" stopOpacity="0.34" />
                <stop offset="1" stopColor="var(--accent)" stopOpacity="0.02" />
              </linearGradient>
            </defs>
            {rows.map((r, i) => ([5, 6].includes(asDate(r.night).getUTCDay()) ? <rect key={r.night} className="xo-weekend" x={chart.x(i) - step / 2} y={m.t} width={step} height={h} /> : null))}
            {chart.ticks.map((t) => (
              <g key={t}>
                <line className="xo-grid" x1={m.l} x2={m.l + w} y1={chart.yOcc(t)} y2={chart.yOcc(t)} />
                <text className="xo-axis" x={m.l - 6} y={chart.yOcc(t) + 3} textAnchor="end">
                  {Math.round(t)}%
                </text>
              </g>
            ))}
            {chart.adrTicks.map((t) => (
              <text key={t} className="xo-axis is-gold" x={m.l + w + 6} y={chart.yAdr(t) + 3}>
                {fmtInt(t)}
              </text>
            ))}
            <path className="xo-area" d={chart.area} fill={`url(#${id})`} />
            <path className="xo-line" d={chart.occLine} pathLength="1" stroke="var(--accent)" strokeWidth="2" />
            <path className="xo-line is-late" d={chart.adrLine} pathLength="1" stroke="var(--gold)" strokeWidth="2" />
            <g className="xo-mark">
              <circle cx={chart.x(0)} cy={chart.yOcc(rows[0].occupancy)} r="4" fill="var(--accent)" />
              <circle className="xo-ping-svg" cx={chart.x(0)} cy={chart.yOcc(rows[0].occupancy)} r="4" stroke="var(--accent)" />
            </g>
            {chart.demo >= 0 && (
              <g className="xo-demo">
                <line x1={chart.x(chart.demo)} x2={chart.x(chart.demo)} y1={m.t - 4} y2={m.t + h} />
                <circle cx={chart.x(chart.demo)} cy={chart.yOcc(rows[chart.demo].occupancy)} r="4.5" />
                <text x={chart.x(chart.demo)} y={m.t - 8} textAnchor={chart.x(chart.demo) > m.l + w - 60 ? "end" : "middle"}>
                  Demo day · {dayShort(demoDay)}
                </text>
              </g>
            )}
            {rows.map((r, i) =>
              i % 7 === 0 ? (
                <text key={r.night} className="xo-axis" x={chart.x(i)} y={height - 5} textAnchor={i === 0 ? "start" : "middle"}>
                  {i === 0 ? "Tonight" : dayShort(r.night)}
                </text>
              ) : null,
            )}
            {point && (
              <g className="xo-hover">
                <line x1={chart.x(hover)} x2={chart.x(hover)} y1={m.t} y2={m.t + h} />
                <circle cx={chart.x(hover)} cy={chart.yOcc(point.occupancy)} r="4" fill="var(--accent)" />
                <circle cx={chart.x(hover)} cy={chart.yAdr(point.adr)} r="4" fill="var(--gold)" />
              </g>
            )}
          </svg>
          {point && (
            <Tip x={chart.x(hover)} y={chart.yOcc(point.occupancy)} width={width}>
              <strong>{hover === 0 ? `Tonight · ${dayShort(point.night)}` : dayLong(point.night)}</strong>
              <span>
                Occupancy <b>{point.occupancy}%</b> · {fmtInt(point.sold)} rooms
              </span>
              <span>
                ADR <b>{fmtQar(point.adr)}</b>
              </span>
              <span>{fmtInt(point.arrivals)} arrivals</span>
            </Tip>
          )}
        </>
      ) : (
        <span className="xo-chart-empty">{n ? "" : "Reading the reservation ledger…"}</span>
      )}
    </div>
  );
}

/** The last 30 days from Microsoft Fabric: room revenue (bars) and occupancy (line). */
export function HistoryChart({ days }) {
  const [ref, { width, height }] = useSize();
  const id = useSafeId("hc");
  const rows = days ?? [];
  const n = rows.length;
  const m = { l: 36, r: 34, t: 10, b: 20 };
  const w = Math.max(0, width - m.l - m.r);
  const h = Math.max(0, height - m.t - m.b);
  const slot = n ? w / n : 0;
  const [hover, pointer] = usePointer(n, m.l + slot / 2, slot);
  let chart = null;
  if (n > 1 && w > 40 && h > 30) {
    const revenue = rows.map((r) => r.roomRevenueQar ?? 0);
    const occupancy = rows.map((r) => r.occupancyPct ?? 0);
    const tick = niceStep(Math.max(...revenue));
    const revHi = Math.ceil((Math.max(...revenue) * 1.08) / tick) * tick || 1;
    const occLo = Math.max(0, Math.min(70, Math.floor((Math.min(...occupancy) - 6) / 10) * 10));
    const x = (i) => m.l + slot * i + slot / 2;
    const yRev = (v) => m.t + h - (v / revHi) * h;
    const yOcc = (v) => m.t + h - ((v - occLo) / (100 - occLo)) * h;
    const revTicks = [];
    for (let t = 0; t <= revHi + 1e-6; t += tick) revTicks.push(t);
    chart = { x, yRev, yOcc, revTicks, occLo, bar: Math.max(2, slot * 0.62), line: smoothPath(rows.map((r, i) => [x(i), yOcc(r.occupancyPct ?? occLo)])) };
  }
  const point = hover != null && chart ? rows[hover] : null;
  return (
    <div ref={ref} className="xo-chart">
      {chart ? (
        <>
          <svg width={width} height={height} role="img" aria-label={`Room revenue and occupancy over the last ${n} days`} {...pointer}>
            <defs>
              <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0" stopColor="#25b7a8" />
                <stop offset="1" stopColor="#0b6b63" />
              </linearGradient>
            </defs>
            {chart.revTicks.map((t) => (
              <g key={t}>
                <line className="xo-grid" x1={m.l} x2={m.l + w} y1={chart.yRev(t)} y2={chart.yRev(t)} />
                <text className="xo-axis" x={m.l - 6} y={chart.yRev(t) + 3} textAnchor="end">
                  {t ? compact(t, { compactFrom: 1e3 }) : "0"}
                </text>
              </g>
            ))}
            {[chart.occLo, 100].map((t) => (
              <text key={t} className="xo-axis is-gold" x={m.l + w + 6} y={chart.yOcc(t) + 3}>
                {t}%
              </text>
            ))}
            {rows.map((r, i) => (
              <rect
                key={r.date}
                className={`xo-bar${hover === i ? " is-hover" : ""}`}
                x={chart.x(i) - chart.bar / 2}
                y={chart.yRev(r.roomRevenueQar ?? 0)}
                width={chart.bar}
                height={Math.max(0, m.t + h - chart.yRev(r.roomRevenueQar ?? 0))}
                rx="2"
                fill={`url(#${id})`}
                style={{ animationDelay: `${i * 22}ms` }}
              />
            ))}
            <path className="xo-line is-late" d={chart.line} pathLength="1" stroke="var(--gold)" strokeWidth="2" />
            {rows.map((r, i) =>
              i % 7 === (n - 1) % 7 ? (
                <text key={r.date} className="xo-axis" x={chart.x(i)} y={height - 5} textAnchor={i === n - 1 ? "end" : "middle"}>
                  {i === n - 1 ? "Yesterday" : dayShort(r.date)}
                </text>
              ) : null,
            )}
            {point && <circle cx={chart.x(hover)} cy={chart.yOcc(point.occupancyPct ?? chart.occLo)} r="4" fill="var(--gold)" stroke="#fff" strokeWidth="1.5" />}
          </svg>
          {point && (
            <Tip x={chart.x(hover)} y={chart.yRev(point.roomRevenueQar ?? 0)} width={width}>
              <strong>{dayLong(point.date)}</strong>
              <span>
                Room revenue <b>{fmtQar(point.roomRevenueQar)}</b>
              </span>
              <span>
                Occupancy <b>{point.occupancyPct}%</b> · ADR {fmtQar(point.adrQar)}
              </span>
              <span>
                {fmtInt(point.aiConversations)} AI conversations · {fmtInt(point.aiMissions)} missions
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

// Booking channels in the ledger (server/guestbooking.js CHANNELS): the AI concierge stands out in gold.
const CHANNEL = {
  ota: ["Online travel", "#2b7cd3"],
  website: ["Hotel website", "var(--accent)"],
  corporate: ["Corporate", "#13897f"],
  agent: ["Travel agent", "#6656c9"],
  app: ["Hotel app", "#5b8fd6"],
  phone: ["Phone", "oklch(from var(--accent) 0.670 0.030 h)"],
  ai: ["AI concierge", "var(--gold)"],
  walkin: ["Walk-in", "oklch(from var(--gold) 0.773 0.037 h)"],
};
const COUNTRY = { "United Arab Emirates": "UAE", "United Kingdom": "UK", "United States": "USA", "South Korea": "Korea", "Saudi Arabia": "Saudi Arabia" };

/** The guest mix: booking channels (donut, room-nights over the next 30 nights) and the top nationalities in house. */
export function MixChart({ channels, nationalities }) {
  const [active, setActive] = useState(null);
  const items = (channels ?? []).filter((c) => c.roomNights > 0);
  const total = items.reduce((sum, c) => sum + c.roomNights, 0);
  const size = 108;
  const thickness = 15;
  const r = (size - thickness) / 2;
  const c = 2 * Math.PI * r;
  let offset = 0;
  const arcs = items.map((item) => {
    const length = total ? (item.roomNights / total) * c : 0;
    const [label, color] = CHANNEL[item.channel] ?? [item.label, "oklch(from var(--accent) 0.721 0.027 h)"];
    const arc = { ...item, label, color, length, offset };
    offset += length;
    return arc;
  });
  // The five biggest channels, and always the AI concierge: the share the agents sell themselves.
  const legend = [...arcs.slice(0, 5), ...arcs.slice(5).filter((a) => a.channel === "ai")];
  const shown = arcs.find((a) => a.channel === active) ?? null;
  const top = (nationalities ?? []).slice(0, 6);
  const maxRooms = Math.max(1, ...top.map((n) => n.rooms));
  if (!arcs.length) return <span className="xo-chart-empty">Reading the reservation ledger…</span>;
  return (
    <div className="xo-mix">
      <div className="xo-donut">
        <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} role="img" aria-label={`Booking channels: ${arcs.map((a) => `${a.label} ${Math.round(a.share)}%`).join(", ")}`}>
          <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="oklch(from var(--accent) 0.957 0.006 h)" strokeWidth={thickness} />
          {arcs.map((a, i) => (
            <circle
              key={a.channel}
              className={`xo-seg${active === a.channel ? " is-active" : ""}`}
              cx={size / 2}
              cy={size / 2}
              r={r}
              fill="none"
              stroke={a.color}
              strokeWidth={thickness}
              transform={`rotate(-90 ${size / 2} ${size / 2})`}
              style={{ strokeDasharray: `${Math.max(0, a.length - 1.5)}px ${c}px`, strokeDashoffset: `${-a.offset}px`, "--len": `${c}px`, animationDelay: `${i * 70}ms` }}
              onPointerEnter={() => setActive(a.channel)}
              onPointerLeave={() => setActive(null)}
            />
          ))}
        </svg>
        <span className="xo-donut-label">
          <b>{shown ? `${Math.round(shown.share)}%` : fmtInt(total)}</b>
          <small>{shown ? shown.label : "room-nights"}</small>
        </span>
      </div>
      <ul className="xo-legend-list" aria-label="Booking channels">
        {legend.map((a) => (
          <li key={a.channel} className={active === a.channel ? "is-active" : ""} onPointerEnter={() => setActive(a.channel)} onPointerLeave={() => setActive(null)}>
            <i style={{ background: a.color }} />
            <span>{a.label}</span>
            <b>{Math.round(a.share)}%</b>
          </li>
        ))}
      </ul>
      <div className="xo-nat" aria-label="Top nationalities in house">
        <span className="xo-mini-head">In house · nationalities</span>
        {top.map((n, i) => (
          <div key={n.nationality} className="xo-nat-row" title={`${n.nationality}: ${n.rooms} rooms (${n.share}%)`}>
            <span>{COUNTRY[n.nationality] ?? n.nationality}</span>
            <span className="xo-nat-bar">
              <i style={{ width: `${(n.rooms / maxRooms) * 100}%`, animationDelay: `${i * 60}ms` }} />
            </span>
            <b>{n.rooms}</b>
          </div>
        ))}
      </div>
    </div>
  );
}

/** AI tokens used today, hour by hour (Doha time): the current hour in gold, hours still to come left empty. */
export function TokensChart({ byHour, hour }) {
  const [ref, { width, height }] = useSize();
  const id = useSafeId("tk");
  const values = byHour ?? [];
  const m = { l: 34, r: 6, t: 8, b: 18 };
  const w = Math.max(0, width - m.l - m.r);
  const h = Math.max(0, height - m.t - m.b);
  const slot = w / 24;
  const [hover, pointer] = usePointer(24, m.l + slot / 2, slot);
  const ready = values.length === 24 && w > 60 && h > 30;
  const max = Math.max(1, ...values);
  const tick = niceStep(max);
  const top = Math.ceil(max / tick) * tick || 1;
  const y = (v) => m.t + h - (v / top) * h;
  const bar = Math.max(2, slot * 0.64);
  return (
    <div ref={ref} className="xo-chart">
      {ready ? (
        <>
          <svg width={width} height={height} role="img" aria-label={`AI tokens by hour today, ${fmtInt(values.reduce((s, v) => s + v, 0))} in total`} {...pointer}>
            <defs>
              <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0" stopColor="#7d6af0" />
                <stop offset="1" stopColor="var(--accent)" />
              </linearGradient>
            </defs>
            {[0, top / 2, top].map((t) => (
              <g key={t}>
                <line className="xo-grid" x1={m.l} x2={m.l + w} y1={y(t)} y2={y(t)} />
                <text className="xo-axis" x={m.l - 6} y={y(t) + 3} textAnchor="end">
                  {t ? compact(t, { compactFrom: 1e3 }) : "0"}
                </text>
              </g>
            ))}
            {values.map((v, i) => {
              const future = i > hour;
              const tall = future ? 2 : Math.max(v ? 2 : 1, m.t + h - y(v));
              return (
                <rect
                  key={i}
                  className={`xo-bar${future ? " is-future" : ""}${i === hour ? " is-now" : ""}${hover === i ? " is-hover" : ""}`}
                  x={m.l + slot * i + (slot - bar) / 2}
                  y={m.t + h - tall}
                  width={bar}
                  height={tall}
                  rx="2"
                  fill={i === hour ? "var(--gold)" : future ? "oklch(from var(--accent) 0.933 0.009 h)" : `url(#${id})`}
                  style={{ animationDelay: `${i * 25}ms` }}
                />
              );
            })}
            {[0, 6, 12, 18, 23].map((i) => (
              <text key={i} className="xo-axis" x={m.l + slot * i + slot / 2} y={height - 5} textAnchor="middle">
                {String(i).padStart(2, "0")}
              </text>
            ))}
          </svg>
          {hover != null && hover <= hour && (
            <Tip x={m.l + slot * hover + slot / 2} y={y(values[hover])} width={width}>
              <strong>
                {String(hover).padStart(2, "0")}:00–{String((hover + 1) % 24).padStart(2, "0")}:00{hover === hour ? " · now" : ""}
              </strong>
              <span>
                <b>{fmtInt(values[hover])}</b> tokens
              </span>
            </Tip>
          )}
        </>
      ) : (
        <span className="xo-chart-empty">Reading the AI's work today…</span>
      )}
    </div>
  );
}
