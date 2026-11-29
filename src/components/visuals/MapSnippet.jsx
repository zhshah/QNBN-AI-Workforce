import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Crosshair, ExternalLink } from "lucide-react";
import { api } from "../../api.js";
import { useThemeMode } from "../../branding.jsx";
import { reducedMotion } from "./format.js";

/**
 * A piece of the network on a map, drawn in SVG: Qatar's land from the fibre-coverage cells, every cable faintly, and on
 * top what the answer is about (a cable, a central office, permits, a fault, a diverse route). When the answer arrives
 * the camera flies in from all of Qatar. Positions are kilometres on a local projection centred on Qatar. A night chart
 * with the dark theme, a daylight chart (deeper inks) with the light theme.
 */

const LAT0 = 25.3;
const LON0 = 51.2;
const KX = 111.32 * Math.cos((LAT0 * Math.PI) / 180);
const KY = 110.574;
const HEX_KM = 1.5;
const QATAR = [50.7, 24.45, 51.72, 26.2];
const TIER = { trunk: "#2ee6ff", "long-haul": "#5b8cff", metro: "#b794ff", access: "#7ee0c3" };
const TIER_LIGHT = { trunk: "#0891b2", "long-haul": "#2563eb", metro: "#7c3aed", access: "#0d9488" };
export const MAP_TONE = { focus: "#36f1ff", cut: "#ff3b5c", bad: "#ff3b5c", warn: "#ffb020", risk: "#ff7a1a", reroute: "#3dffa0", ai: "#c48bff", info: "#e6f1ff", ok: "#3dffa0", water: "#3aa0ff", muted: "#8fa3bf" };
const MAP_TONE_LIGHT = { focus: "#0284c7", cut: "#dc2626", bad: "#dc2626", warn: "#d97706", risk: "#ea580c", reroute: "#059669", ai: "#7c3aed", info: "#334155", ok: "#059669", water: "#2563eb", muted: "#64748b" };
const SCALES = [0.25, 0.5, 1, 2, 5, 10, 20, 50];

const proj = (lat, lon) => [(lon - LON0) * KX, (LAT0 - lat) * KY];
const r2 = (v) => Math.round(v * 100) / 100;
function boxOf([minLon, minLat, maxLon, maxLat]) {
  const [x0, y1] = proj(minLat, minLon);
  const [x1, y0] = proj(maxLat, maxLon);
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}
/** A box grown to the map's shape (nothing is cut off). */
function fit(b, aspect) {
  let { x, y, w, h } = b;
  if (w / h < aspect) {
    const nw = h * aspect;
    x -= (nw - w) / 2;
    w = nw;
  } else {
    const nh = w / aspect;
    y -= (nh - h) / 2;
    h = nh;
  }
  return { x, y, w, h };
}
const grow = (b, f) => ({ x: b.x - (b.w * (f - 1)) / 2, y: b.y - (b.h * (f - 1)) / 2, w: b.w * f, h: b.h * f });
const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);
const between = (a, b, t) => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, w: a.w + (b.w - a.w) * t, h: a.h + (b.h - a.h) * t });
const pathOf = (points) => points.map(([lat, lon], i) => `${i ? "L" : "M"}${proj(lat, lon).map(r2).join(",")}`).join("");

// The land and the network under every map: fetched once, drawn as a few long paths.
let basemap = null;
let basemapLoad = null;
function prepare(b) {
  const buckets = [[], [], [], []];
  for (const [lat, lon, homes] of b.hexes) {
    const [cx, cy] = proj(lat, lon);
    const r = HEX_KM * 0.93;
    let d = "";
    for (let i = 0; i < 6; i++) {
      const a = ((-90 + 60 * i) * Math.PI) / 180;
      d += `${i ? "L" : "M"}${r2(cx + r * Math.cos(a))},${r2(cy + r * Math.sin(a))}`;
    }
    buckets[homes >= 2000 ? 3 : homes >= 300 ? 2 : homes >= 30 ? 1 : 0].push(`${d}Z`);
  }
  const tiers = {};
  for (const c of b.cables) (tiers[c.tier] ??= []).push(pathOf(c.points));
  return { hexes: buckets.map((list) => list.join("")), tiers: Object.entries(tiers).map(([tier, list]) => ({ tier, d: list.join("") })), sites: b.sites.map((s) => ({ ...s, xy: proj(s.lat, s.lon) })) };
}
function loadBasemap() {
  basemapLoad ??= api
    .networkBasemap()
    .then((b) => (basemap = prepare(b)))
    .catch((error) => {
      basemapLoad = null;
      throw error;
    });
  return basemapLoad;
}

function useBox(ref) {
  const [size, setSize] = useState({ w: 0, h: 0 });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    const read = () => setSize({ w: Math.round(el.clientWidth), h: Math.round(el.clientHeight) });
    read();
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref]);
  return size;
}

function Land({ base }) {
  return (
    <g className="vz-map-land">
      {base.hexes.map((d, i) => (
        <path key={i} d={d} className={`vz-hex is-${i}`} />
      ))}
    </g>
  );
}
function Cables({ base, tier }) {
  return (
    <g className="vz-map-cables">
      {base.tiers.map((t) => (
        <path key={t.tier} d={t.d} stroke={tier[t.tier] ?? tier.access} vectorEffect="non-scaling-stroke" />
      ))}
    </g>
  );
}

/** Labels that fit: each one's box (in km) is kept off those already placed. */
function labeller(unit) {
  const boxes = [];
  return (x, y, text, size, anchor = "start") => {
    const w = text.length * size * 0.56 * unit;
    const h = size * 1.15 * unit;
    const x0 = anchor === "middle" ? x - w / 2 : x;
    const box = [x0 - 2 * unit, y - h, x0 + w + 2 * unit, y + 3 * unit];
    if (boxes.some((b) => box[0] < b[2] && box[2] > b[0] && box[1] < b[3] && box[3] > b[1])) return false;
    boxes.push(box);
    return true;
  };
}

function Point({ p, unit, fits, tone }) {
  const [x, y] = proj(p.lat, p.lon);
  const c = tone[p.tone] ?? tone.info;
  const title = [p.label, p.detail].filter(Boolean).join(" · ");
  const text = p.label && p.label.length > 34 ? `${p.label.slice(0, 33)}…` : p.label;
  const label = text && (p.kind === "site" || p.kind === "fault" || p.kind === "cell") && fits(x + 7 * unit, y + 3.6 * unit, text, 10.5) ? (
    <text x={x + 7 * unit} y={y + 3.6 * unit} fontSize={10.5 * unit} className={`vz-map-label is-${p.kind}`} style={{ strokeWidth: 3 * unit }}>
      {text}
    </text>
  ) : null;
  let mark;
  if (p.kind === "permit") {
    const s = 4.6 * unit;
    mark = <rect x={x - s} y={y - s} width={2 * s} height={2 * s} transform={`rotate(45 ${x} ${y})`} fill={c} className="vz-pt-permit" style={{ strokeWidth: 1.2 * unit }} />;
  } else if (p.kind === "closure") {
    mark = <circle cx={x} cy={y} r={2.6 * unit} fill={c} className="vz-pt-closure" />;
  } else {
    const r = (p.kind === "site" ? 3.8 : p.kind === "cell" ? 3 : 4.4) * unit;
    mark = <circle cx={x} cy={y} r={r} fill={c} className={`vz-pt is-${p.kind}`} style={{ strokeWidth: 1.4 * unit }} />;
  }
  return (
    <g className={`vz-map-point is-${p.kind}`}>
      <title>{title}</title>
      {p.pulse && (
        <>
          <circle cx={x} cy={y} r={5 * unit} fill="none" stroke={c} className="vz-pulse" style={{ strokeWidth: 1.6 * unit }} />
          <circle cx={x} cy={y} r={5 * unit} fill="none" stroke={c} className="vz-pulse is-late" style={{ strokeWidth: 1.6 * unit }} />
        </>
      )}
      {mark}
      {label}
    </g>
  );
}

/** A map snippet in an answer. `onOpen(target)` opens Live Operations on it ("segment:LUS-WB-02", "network"). */
export default function MapSnippet({ v, animate = false, onOpen = null }) {
  const wrap = useRef(null);
  const size = useBox(wrap);
  const uid = useId().replace(/[^a-zA-Z0-9]/g, "");
  const light = useThemeMode() === "light";
  const tone = light ? MAP_TONE_LIGHT : MAP_TONE;
  const [base, setBase] = useState(basemap);
  const [view, setView] = useState(null);
  const flown = useRef(!animate || reducedMotion());
  const aspect = size.w && size.h ? size.w / size.h : 0;
  const target = useMemo(() => (aspect ? fit(grow(boxOf(v.bbox), 1.08), aspect) : null), [v.bbox, aspect]);

  useEffect(() => {
    if (basemap) return undefined;
    let live = true;
    loadBasemap().then(
      (b) => live && setBase(b),
      () => {},
    );
    return () => {
      live = false;
    };
  }, []);

  // The fly-in: from all of Qatar (or from further out, for a map of all of Qatar) to the answer's frame, once.
  useEffect(() => {
    if (!target) return undefined;
    if (flown.current) {
      setView(target);
      return undefined;
    }
    const whole = fit(boxOf(QATAR), aspect);
    const from = target.w >= whole.w * 0.8 ? grow(target, 1.45) : whole;
    let frame = 0;
    setView(from);
    const io = new IntersectionObserver(
      ([entry]) => {
        if (!entry.isIntersecting || flown.current) return;
        flown.current = true;
        io.disconnect();
        const t0 = performance.now();
        const step = (now) => {
          const t = Math.min(1, (now - t0) / 1700);
          setView(between(from, target, ease(t)));
          if (t < 1) frame = requestAnimationFrame(step);
        };
        frame = requestAnimationFrame(step);
      },
      { threshold: 0.35 },
    );
    io.observe(wrap.current);
    return () => {
      io.disconnect();
      cancelAnimationFrame(frame);
    };
  }, [target, aspect]);

  const vb = view ?? target;
  const unit = vb && size.w ? vb.w / size.w : 1;
  const land = useMemo(() => (base ? <Land base={base} /> : null), [base]);
  const cables = useMemo(() => (base ? <Cables base={base} tier={light ? TIER_LIGHT : TIER} /> : null), [base, light]);
  const centre = [(v.bbox[1] + v.bbox[3]) / 2, (v.bbox[0] + v.bbox[2]) / 2];
  const scale = vb && size.w ? (SCALES.find((km) => km / unit >= 48) ?? 50) : null;
  const focusIds = new Set(v.points.filter((p) => p.kind === "site").map((p) => p.id));
  const fits = labeller(unit);

  return (
    <figure className={`vz-block vz-map${animate ? " is-fresh" : ""}`}>
      <div ref={wrap} className="vz-map-stage">
        {vb && (
          <svg className="vz-map-svg" viewBox={`${vb.x} ${vb.y} ${vb.w} ${vb.h}`} preserveAspectRatio="xMidYMid slice" role="img" aria-label={v.title}>
            <defs>
              <filter id={`${uid}-glow`} x="-20%" y="-20%" width="140%" height="140%">
                <feGaussianBlur stdDeviation={3.2 * unit} />
              </filter>
            </defs>
            {land}
            {cables}
            {base?.sites
              .filter((s) => !focusIds.has(s.id))
              .map((s) => (
                <circle key={s.id} cx={s.xy[0]} cy={s.xy[1]} r={1.7 * unit} className="vz-map-site">
                  <title>{s.name}</title>
                </circle>
              ))}
            {v.rings.map((r, i) => {
              const [x, y] = proj(r.lat, r.lon);
              return <circle key={`r${i}`} cx={x} cy={y} r={r.km} className="vz-map-ring" stroke={tone[r.tone] ?? tone.warn} fill={tone[r.tone] ?? tone.warn} vectorEffect="non-scaling-stroke" />;
            })}
            {v.lines.map((l, i) => {
              const d = pathOf(l.points);
              const c = tone[l.tone] ?? tone.focus;
              return (
                <g key={`${l.id ?? "l"}-${i}`} className={`vz-map-line is-${l.tone}${l.dashed ? " is-dashed" : ""}`}>
                  <title>{l.label ?? l.id}</title>
                  <path d={d} stroke={c} filter={`url(#${uid}-glow)`} className="vz-line-glow" style={{ strokeWidth: 7 * unit }} />
                  <path d={d} stroke={c} className="vz-line-main" vectorEffect="non-scaling-stroke" />
                  {!l.dashed && <path d={d} className="vz-line-flow" vectorEffect="non-scaling-stroke" />}
                </g>
              );
            })}
            {v.lines
              .filter((l) => l.label && l.tone !== "reroute" && l.points.length > 1)
              .slice(0, 8)
              .map((l, i) => {
                const mid = l.points[Math.floor((l.points.length - 1) / 2)];
                const next = l.points[Math.min(l.points.length - 1, Math.floor((l.points.length - 1) / 2) + 1)];
                const [a, b] = proj(...mid);
                const [c, d] = proj(...next);
                const [x, y] = [(a + c) / 2, (b + d) / 2];
                if (!fits(x, y - 7 * unit, l.label, 11.5, "middle")) return null;
                return (
                  <text key={`lbl-${i}`} x={x} y={y - 7 * unit} fontSize={11.5 * unit} textAnchor="middle" className={`vz-map-label is-line is-${l.tone}`} style={{ strokeWidth: 3.4 * unit }}>
                    {l.label}
                  </text>
                );
              })}
            {[...v.points]
              .sort((a, b) => ["closure", "cell", "permit", "site", "fault"].indexOf(a.kind) - ["closure", "cell", "permit", "site", "fault"].indexOf(b.kind))
              .map((p, i) => (
                <Point key={`${p.id ?? "p"}-${i}`} p={p} unit={unit} fits={fits} tone={tone} />
              ))}
          </svg>
        )}
        {!base && <span className="vz-map-wait">Loading the network…</span>}
        <span className="vz-map-scan" aria-hidden="true" />
        <div className="vz-map-hud">
          <span className="vz-map-title">
            <i className="vz-live-dot" aria-hidden="true" />
            {v.title}
          </span>
          <span className="vz-map-coord">
            <Crosshair size={12} aria-hidden="true" /> {centre[0].toFixed(3)}°N {centre[1].toFixed(3)}°E
          </span>
        </div>
        <div className="vz-map-foot">
          {v.legend.length > 0 && (
            <ul className="vz-map-legend">
              {v.legend.map((l) => (
                <li key={`${l.label}-${l.tone}`}>
                  <i className={`is-${l.kind ?? "line"}`} style={{ "--c": tone[l.tone] ?? tone.focus }} />
                  {l.label}
                </li>
              ))}
            </ul>
          )}
          <span className="vz-map-right">
            {scale && (
              <span className="vz-map-scale" aria-label={`Scale: ${scale} km`}>
                <i style={{ width: `${Math.round(scale / unit)}px` }} />
                {scale} km
              </span>
            )}
            {v.open && onOpen && (
              <button type="button" className="vz-map-open" onClick={() => onOpen(v.open)}>
                Open in Live Operations <ExternalLink size={12} aria-hidden="true" />
              </button>
            )}
          </span>
        </div>
      </div>
      {v.caption && <figcaption className="vz-map-caption">{v.caption}</figcaption>}
    </figure>
  );
}
