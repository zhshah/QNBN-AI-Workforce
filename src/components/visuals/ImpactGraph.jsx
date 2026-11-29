import { useId, useLayoutEffect, useRef, useState } from "react";
import { nf, tileParts } from "./format.js";

/**
 * What one failure takes with it, as a blast radius: the cable or site in the middle, the clients it would hit around it
 * (each with a ring split between services down, in red, and services moved to their diverse route, in amber), links as
 * thick as the services lost, and the totals beside it.
 */

const H = 300;
const clip = (text, max) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);

function useWidth(ref) {
  const [w, setW] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    const read = () => setW(Math.floor(el.clientWidth));
    read();
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref]);
  return w;
}

export default function ImpactGraph({ v, animate = false }) {
  const ref = useRef(null);
  const uid = useId().replace(/[^a-zA-Z0-9]/g, "");
  const w = useWidth(ref);
  const wide = w >= 640;
  const gw = wide ? Math.round(w * 0.64) : w;
  const cx = gw / 2;
  const cy = H / 2;
  // Room on each side for a label and its "20 down · 1 rerouted" line.
  const R = Math.max(66, Math.min(gw / 2 - 134, 112));
  const maxHit = Math.max(1, ...v.nodes.map((n) => n.down + n.rerouted));
  const maxDown = Math.max(1, ...v.nodes.map((n) => n.down));
  const nodes = v.nodes.map((n, i) => {
    const a = -Math.PI / 2 + (i / v.nodes.length) * Math.PI * 2;
    return { ...n, a, r: 10 + 13 * Math.sqrt((n.down + n.rerouted) / maxHit), x: cx + R * Math.cos(a), y: cy + R * Math.sin(a) };
  });
  return (
    <div ref={ref} className={`vz-impact${wide ? " is-wide" : ""}${animate ? " is-fresh" : ""}`}>
      {w > 0 && (
        <svg width={gw} height={H} viewBox={`0 0 ${gw} ${H}`} role="img" aria-label={v.title} className="vz-impact-svg">
          <defs>
            <radialGradient id={`${uid}-core`} cx="50%" cy="42%" r="62%">
              <stop offset="0%" stopColor="#ff7b8f" />
              <stop offset="70%" stopColor="#d9283f" />
              <stop offset="100%" stopColor="#99101f" />
            </radialGradient>
          </defs>
          <circle cx={cx} cy={cy} r={R} className="vz-impact-orbit" />
          {nodes.map((n, i) => {
            const dx = n.x - cx;
            const dy = n.y - cy;
            const len = Math.hypot(dx, dy) || 1;
            const sx = cx + (dx / len) * 40;
            const sy = cy + (dy / len) * 40;
            const ex = n.x - (dx / len) * (n.r + 3);
            const ey = n.y - (dy / len) * (n.r + 3);
            // A slight bend, alternately left and right.
            const bend = (i % 2 ? 1 : -1) * 14;
            const qx = (sx + ex) / 2 + (-dy / len) * bend;
            const qy = (sy + ey) / 2 + (dx / len) * bend;
            const d = `M${sx.toFixed(1)},${sy.toFixed(1)} Q${qx.toFixed(1)},${qy.toFixed(1)} ${ex.toFixed(1)},${ey.toFixed(1)}`;
            const tone = n.down ? "bad" : "warn";
            return (
              <g key={`l-${n.label}`} className={`vz-impact-link is-${tone}`} style={{ "--i": i }}>
                <path d={d} pathLength="1" className="vz-link-base" style={{ strokeWidth: 1.2 + 3.6 * (n.down / maxDown) }} />
                <path d={d} className="vz-link-flow" style={{ strokeWidth: 1.2 + 1.6 * (n.down / maxDown) }} />
              </g>
            );
          })}
          <g className="vz-impact-core">
            <circle cx={cx} cy={cy} r={36} className="vz-core-pulse" />
            <circle cx={cx} cy={cy} r={36} className="vz-core-pulse is-late" />
            <circle cx={cx} cy={cy} r={36} fill={`url(#${uid}-core)`} className="vz-core" />
            <text x={cx} y={cy - 2} textAnchor="middle" className="vz-core-label">
              {clip(v.center.label, 14)}
            </text>
            <text x={cx} y={cy + 13} textAnchor="middle" className="vz-core-sub">
              {clip(v.center.sub ?? "", 18)}
            </text>
          </g>
          {nodes.map((n, i) => {
            const total = n.down + n.rerouted || 1;
            const down = (100 * n.down) / total;
            const right = Math.cos(n.a) > 0.3;
            const left = Math.cos(n.a) < -0.3;
            const below = Math.sin(n.a) > 0.6;
            const above = Math.sin(n.a) < -0.6;
            const lx = n.x + Math.cos(n.a) * (n.r + 7);
            const ly = n.y + Math.sin(n.a) * (n.r + 7) + (below ? 8 : above ? -12 : -2);
            const anchor = right ? "start" : left ? "end" : "middle";
            const ring = n.r + 1;
            return (
              <g key={`n-${n.label}`} className="vz-impact-node" style={{ "--i": i }}>
                <title>{`${n.label}${n.sub ? ` (${n.sub})` : ""}: ${n.down} down, ${n.rerouted} on their diverse route${n.critical ? `, ${n.critical} critical` : ""}${n.value ? ` · QAR ${nf(n.value)} a month` : ""}`}</title>
                <circle cx={n.x} cy={n.y} r={n.r} className="vz-node-face" />
                <circle cx={n.x} cy={n.y} r={ring} pathLength="100" className="vz-node-ring is-rerouted" transform={`rotate(-90 ${n.x} ${n.y})`} />
                {n.down > 0 && <circle cx={n.x} cy={n.y} r={ring} pathLength="100" className="vz-node-ring is-down" strokeDasharray={`${down.toFixed(2)} ${(100 - down).toFixed(2)}`} transform={`rotate(-90 ${n.x} ${n.y})`} />}
                <text x={n.x} y={n.y + 4} textAnchor="middle" className={`vz-node-count${n.down ? " is-down" : ""}`}>
                  {n.down || n.rerouted}
                </text>
                {n.critical > 0 && (
                  <g className="vz-node-critical">
                    <circle cx={n.x + n.r * 0.72} cy={n.y - n.r * 0.72} r={5.5} />
                    <text x={n.x + n.r * 0.72} y={n.y - n.r * 0.72 + 3.4} textAnchor="middle">
                      !
                    </text>
                  </g>
                )}
                <text x={lx} y={ly} textAnchor={anchor} className="vz-node-label">
                  {clip(n.label, 16)}
                </text>
                <text x={lx} y={ly + 12} textAnchor={anchor} className="vz-node-sub">
                  {n.down ? `${n.down} down` : ""}
                  {n.down && n.rerouted ? " · " : ""}
                  {n.rerouted ? `${n.rerouted} rerouted` : ""}
                </text>
              </g>
            );
          })}
        </svg>
      )}
      <div className="vz-impact-side">
        <ul className="vz-impact-totals">
          {v.totals.map((t) => {
            const p = tileParts(t);
            return (
              <li key={t.label} className={`is-${t.tone ?? "plain"}`}>
                <span>{t.label}</span>
                <b>
                  {p.prefix && <small>{p.prefix} </small>}
                  {p.main}
                  {p.unit && <small> {p.unit}</small>}
                </b>
                {t.hint && <small className="vz-impact-hint">{t.hint}</small>}
              </li>
            );
          })}
        </ul>
        <p className="vz-impact-key">
          <i className="is-down" /> services down <i className="is-rerouted" /> on their diverse route <i className="is-critical">!</i> critical services
        </p>
        {v.more > 0 && (
          <p className="vz-impact-more">
            and {v.more} more client{v.more === 1 ? "" : "s"}
          </p>
        )}
        {v.note && <p className="vz-impact-note">{v.note}</p>}
      </div>
    </div>
  );
}
