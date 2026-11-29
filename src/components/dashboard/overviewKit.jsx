import { useEffect, useId, useRef, useState } from "react";

// ---- numbers ----
const reducedMotion = () => typeof window !== "undefined" && Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)").matches);

export const fmtInt = (v) => (v == null || !Number.isFinite(v) ? "—" : Math.round(v).toLocaleString("en-US"));
export const fmtPct = (v, digits = 1) => (v == null || !Number.isFinite(v) ? "—" : `${v.toFixed(digits)}%`);
export const fmtQar = (v) => (v == null || !Number.isFinite(v) ? "—" : `QAR ${Math.round(v).toLocaleString("en-US")}`);

/**
 * A formatter fixed to the scale of `final` (K from `compactFrom`, M from a million), so a number counting up keeps its
 * unit instead of jumping from "980" to "1.0K".
 */
export function scaled(final, { prefix = "", compactFrom = 1e4 } = {}) {
  const abs = Math.abs(final ?? 0);
  let div = 1;
  let unit = "";
  let digits = 0;
  if (abs >= 1e9 && abs >= compactFrom) [div, unit, digits] = [1e9, "B", abs >= 1e11 ? 0 : abs >= 1e10 ? 1 : 2];
  else if (abs >= 1e6 && abs >= compactFrom) [div, unit, digits] = [1e6, "M", abs >= 1e8 ? 0 : abs >= 1e7 ? 1 : 2];
  else if (abs >= 1e3 && abs >= compactFrom) [div, unit, digits] = [1e3, "K", abs >= 1e5 ? 0 : 1];
  return (v) => (v == null || !Number.isFinite(v) ? "—" : `${v < 0 ? "−" : ""}${prefix}${(Math.abs(v) / div).toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits })}${unit}`);
}
export const compact = (v, options) => scaled(v, options)(v);
export const qarShort = (v) => compact(v, { prefix: "QAR " });

// ---- hooks ----
export const useSafeId = (prefix = "xo") => `${prefix}${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;

/**
 * Calls `load` now and every `ms` while the page is visible (again as soon as it becomes visible), one request at a
 * time; the last good answer stays on screen when a later one fails. `load` null: nothing to poll.
 */
export function usePolled(load, ms) {
  const [state, setState] = useState({ data: null, error: null, at: 0 });
  useEffect(() => {
    if (!load) return;
    let alive = true;
    let busy = false;
    const run = () => {
      if (busy || document.hidden) return;
      busy = true;
      load()
        .then(
          (data) => {
            if (alive) setState({ data, error: null, at: Date.now() });
          },
          (error) => {
            if (alive) setState((s) => ({ ...s, error: error.message }));
          },
        )
        .finally(() => {
          busy = false;
        });
    };
    const onVisible = () => {
      if (!document.hidden) run();
    };
    run();
    const timer = setInterval(run, ms);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      alive = false;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [load, ms]);
  return state;
}

/** The value shown while it counts up from where it was (from 0 on load) to `value`. */
export function useCountUp(value, duration = 1200) {
  const valid = value != null && Number.isFinite(value);
  const [shown, setShown] = useState(() => (valid && reducedMotion() ? value : 0));
  const shownRef = useRef(shown);
  useEffect(() => {
    if (!valid) return;
    const from = shownRef.current;
    if (from === value || reducedMotion()) {
      shownRef.current = value;
      setShown(value);
      return;
    }
    let frame = 0;
    const start = performance.now();
    const step = (now) => {
      const t = Math.min(1, (now - start) / duration);
      const next = from + (value - from) * (1 - (1 - t) ** 3);
      shownRef.current = next;
      setShown(next);
      if (t < 1) frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [value, valid, duration]);
  return valid ? shown : null;
}

export function CountUp({ value, format = fmtInt, duration }) {
  const shown = useCountUp(value, duration);
  return <span className="xo-num">{shown == null ? "—" : format(shown)}</span>;
}

/** The element's content size, kept current with a ResizeObserver (charts draw at real pixels, so text stays crisp). */
export function useSize() {
  const ref = useRef(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => {
      const width = Math.round(entry.contentRect.width);
      const height = Math.round(entry.contentRect.height);
      setSize((s) => (s.width === width && s.height === height ? s : { width, height }));
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  return [ref, size];
}

// ---- small visuals ----

/** A donut gauge (0-100) with its label inside; the arc draws itself in on load. */
export function Ring({ value, size = 58, stroke = 6, from = "oklch(from var(--gold) 0.737 calc(c * 1.14) h)", to = "var(--gold-ink)", track = "oklch(from var(--gold) 0.930 0.024 h)", label, children }) {
  const id = useSafeId("ring");
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const pct = Math.max(0, Math.min(100, value ?? 0));
  const middle = size / 2;
  return (
    <span className="xo-ring" style={{ width: size, height: size }} role="img" aria-label={label}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden="true">
        <defs>
          <linearGradient id={id} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stopColor={from} />
            <stop offset="1" stopColor={to} />
          </linearGradient>
        </defs>
        <circle cx={middle} cy={middle} r={r} fill="none" stroke={track} strokeWidth={stroke} />
        <circle
          className="xo-ring-arc"
          cx={middle}
          cy={middle}
          r={r}
          fill="none"
          stroke={`url(#${id})`}
          strokeWidth={stroke}
          strokeLinecap="round"
          strokeDasharray={c}
          transform={`rotate(-90 ${middle} ${middle})`}
          style={{ strokeDashoffset: `${c * (1 - pct / 100)}px`, "--len": `${c}px` }}
        />
      </svg>
      <span className="xo-ring-text">{children}</span>
    </span>
  );
}

/** A sparkline at the container's width; the newest point pulses. `zero` keeps 0 as the baseline (counts). */
export function Spark({ points, color = "var(--accent)", height = 28, zero = false, label }) {
  const [ref, { width }] = useSize();
  const id = useSafeId("spark");
  const values = (points ?? []).map((v) => (Number.isFinite(v) ? v : 0));
  let drawing = null;
  if (width > 8 && values.length > 1) {
    const max = Math.max(...values);
    const min = Math.min(...values);
    const lo = zero ? Math.min(0, min) : min - (max - min) * 0.25;
    const span = max - lo || 1;
    const x = (i) => 2 + (i / (values.length - 1)) * (width - 8);
    const y = (v) => height - 3 - ((v - lo) / span) * (height - 8);
    const line = values.map((v, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join("");
    const end = { x: x(values.length - 1), y: y(values.at(-1)) };
    drawing = { line, area: `${line}L${end.x.toFixed(1)},${height}L${x(0).toFixed(1)},${height}Z`, end };
  }
  return (
    <span ref={ref} className="xo-spark" style={{ height }} role={label ? "img" : undefined} aria-label={label} aria-hidden={label ? undefined : "true"}>
      {drawing && (
        <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`}>
          <defs>
            <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stopColor={color} stopOpacity="0.3" />
              <stop offset="1" stopColor={color} stopOpacity="0.02" />
            </linearGradient>
          </defs>
          <path className="xo-spark-area" d={drawing.area} fill={`url(#${id})`} />
          <path className="xo-spark-line" d={drawing.line} pathLength="1" stroke={color} />
          <circle className="xo-spark-ping" cx={drawing.end.x} cy={drawing.end.y} r="2.6" stroke={color} />
          <circle cx={drawing.end.x} cy={drawing.end.y} r="2.6" fill={color} />
        </svg>
      )}
    </span>
  );
}

/** A thin progress bar that fills in on load. */
export function Meter({ value, max, color = "var(--accent)", label }) {
  const pct = max ? Math.max(0, Math.min(100, ((value ?? 0) / max) * 100)) : 0;
  return (
    <span className="xo-meter" role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={max ?? 0} aria-valuenow={value ?? 0} style={{ "--c": color }}>
      <i style={{ width: `${pct}%` }} />
    </span>
  );
}

const STATES = {
  ok: ["Live", "ok"],
  idle: ["Ready", "ready"],
  standby: ["Standby", "warn"],
  reconnecting: ["Reconnecting", "warn"],
  degraded: ["Degraded", "warn"],
  down: ["Down", "bad"],
  off: ["Not configured", "off"],
  loading: ["Checking", "off"],
};

/** An integration's state from the live estate (ok, idle, standby, reconnecting, degraded, down, off). */
export function StatusDot({ state, title }) {
  const [label, tone] = STATES[state] ?? STATES.loading;
  return (
    <span className={`xo-state is-${tone}`} title={title ?? label}>
      <i aria-hidden="true" />
      {label}
    </span>
  );
}

// Simple geometric marks for each service (drawn here, not the products' logos), in the service's brand colours.
const GLYPHS = {
  acs: {
    colors: ["#4aa3f5", "#0b5fbf"],
    draw: (fill) => (
      <>
        <path d="M5.5 3.5h13a3 3 0 0 1 3 3v8a3 3 0 0 1-3 3H12l-4.6 3.4V17.5H5.5a3 3 0 0 1-3-3v-8a3 3 0 0 1 3-3z" fill={fill} />
        <circle cx="8" cy="10.5" r="1.35" fill="#fff" />
        <circle cx="12" cy="10.5" r="1.35" fill="#fff" />
        <circle cx="16" cy="10.5" r="1.35" fill="#fff" />
      </>
    ),
  },
  foundry: {
    colors: ["#9d7ff7", "#3f4fd6"],
    draw: (fill) => (
      <>
        <path d="M11 2.5c.9 4.9 3.3 7.3 8.2 8.2-4.9.9-7.3 3.3-8.2 8.2-.9-4.9-3.3-7.3-8.2-8.2 4.9-.9 7.3-3.3 8.2-8.2z" fill={fill} />
        <path d="M18.6 14.6l.75 2.15 2.15.75-2.15.75-.75 2.15-.75-2.15-2.15-.75 2.15-.75z" fill={fill} opacity="0.75" />
      </>
    ),
  },
  d365: {
    colors: ["#4a97f2", "#4b3fa0"],
    draw: (fill) => (
      <>
        <path d="M5 2.5 11.2 5v16.5L5 19z" fill={fill} />
        <path d="M11.2 5l8.3 4.6-8.3 11.9z" fill={fill} opacity="0.7" />
        <path d="M11.2 13.2l4.2-1.1-4.2 9.4z" fill="#062a6b" opacity="0.3" />
      </>
    ),
  },
  fabric: {
    colors: ["#25b7a8", "#0b6b63"],
    draw: (fill) => (
      <g fill="none" stroke={fill} strokeLinecap="round">
        <path d="M3 7.5c3-3 6-3 9 0s6 3 9 0" strokeWidth="2.6" />
        <path d="M3 12.5c3-3 6-3 9 0s6 3 9 0" strokeWidth="2.6" opacity="0.75" />
        <path d="M3 17.5c3-3 6-3 9 0s6 3 9 0" strokeWidth="2.6" opacity="0.5" />
      </g>
    ),
  },
  m365: {
    colors: ["#2aa0f0", "#0a4f9e"],
    draw: (fill) => (
      <>
        <rect x="2.5" y="5" width="19" height="14" rx="2.6" fill={fill} />
        <path d="M3.4 6.4 12 12.6l8.6-6.2" fill="none" stroke="#fff" strokeWidth="1.7" strokeLinejoin="round" />
      </>
    ),
  },
  search: {
    colors: ["#3f97ec", "#1550a5"],
    draw: (fill) => (
      <>
        <circle cx="10.2" cy="10.2" r="6.2" fill="none" stroke={fill} strokeWidth="2.7" />
        <path d="M14.8 14.8l5.6 5.6" stroke={fill} strokeWidth="3.2" strokeLinecap="round" />
        <path d="M10.2 7.1l.6 1.8 1.8.6-1.8.6-.6 1.8-.6-1.8-1.8-.6 1.8-.6z" fill={fill} />
      </>
    ),
  },
  iot: {
    colors: ["#35b98f", "#11735a"],
    draw: (fill) => (
      <>
        <path d="M6.4 10.2a7.9 7.9 0 0 1 11.2 0" fill="none" stroke={fill} strokeWidth="2.2" strokeLinecap="round" opacity="0.65" />
        <path d="M3.6 7.4a11.9 11.9 0 0 1 16.8 0" fill="none" stroke={fill} strokeWidth="2.2" strokeLinecap="round" opacity="0.4" />
        <rect x="7.5" y="12.5" width="9" height="9" rx="2" fill={fill} />
        <circle cx="12" cy="17" r="1.7" fill="#fff" />
      </>
    ),
  },
  sql: {
    colors: ["#4596e6", "#0f4a95"],
    draw: (fill) => (
      <>
        <path d="M4.5 6v12c0 1.9 3.4 3.5 7.5 3.5s7.5-1.6 7.5-3.5V6" fill={fill} />
        <ellipse cx="12" cy="6" rx="7.5" ry="3.3" fill={fill} opacity="0.65" />
        <path d="M4.5 10.6c0 1.9 3.4 3.4 7.5 3.4s7.5-1.5 7.5-3.4M4.5 14.9c0 1.9 3.4 3.4 7.5 3.4s7.5-1.5 7.5-3.4" fill="none" stroke="#fff" strokeWidth="1.1" opacity="0.7" />
      </>
    ),
  },
  maps: {
    colors: ["#22c1c3", "#0e7490"],
    draw: (fill) => (
      <>
        <path d="M2.5 6.2 8 4l8 2.6 5.5-2.2v13.4L16 20l-8-2.6-5.5 2.2z" fill={fill} opacity="0.45" />
        <path d="M12 3.2a4.6 4.6 0 0 1 4.6 4.6c0 3.4-4.6 8.2-4.6 8.2s-4.6-4.8-4.6-8.2A4.6 4.6 0 0 1 12 3.2z" fill={fill} />
        <circle cx="12" cy="7.8" r="1.7" fill="#fff" />
      </>
    ),
  },
  fibre: {
    colors: ["#fbbf24", "#c2410c"],
    draw: (fill) => (
      <g fill="none" stroke={fill} strokeLinecap="round">
        <path d="M2.5 17c4.5 0 6-10 10.5-10s5.5 6 8.5 6" strokeWidth="2.6" />
        <path d="M2.5 12.5c4.5 0 6-5.5 10.5-5.5" strokeWidth="1.8" opacity="0.6" />
        <circle cx="13" cy="7" r="2.3" fill={fill} stroke="none" />
        <circle cx="21.5" cy="13" r="1.4" fill={fill} stroke="none" opacity="0.8" />
      </g>
    ),
  },
  teams: {
    colors: ["#7b83eb", "#4b53bc"],
    draw: (fill) => (
      <>
        <circle cx="17.6" cy="6.4" r="2.6" fill={fill} opacity="0.7" />
        <path d="M15 10h5.5a1.5 1.5 0 0 1 1.5 1.5v4.3a3.6 3.6 0 0 1-6.4 2.2z" fill={fill} opacity="0.7" />
        <rect x="2.5" y="6" width="13" height="13" rx="2.4" fill={fill} />
        <path d="M5.6 9.6h6.8M9 9.6v6.6" stroke="#fff" strokeWidth="1.9" strokeLinecap="round" />
      </>
    ),
  },
  tmf: {
    colors: ["#f472b6", "#be185d"],
    draw: (fill) => (
      <>
        <rect x="2.5" y="3.5" width="19" height="17" rx="3" fill={fill} />
        <path d="M9.2 9 6.4 12l2.8 3M14.8 9l2.8 3-2.8 3M12.9 8.2l-1.8 7.6" fill="none" stroke="#fff" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
      </>
    ),
  },
};

export const GLYPH_COLOR = Object.fromEntries(Object.entries(GLYPHS).map(([kind, g]) => [kind, g.colors[1]]));

export function Glyph({ kind, size = 22 }) {
  const id = useSafeId("glyph");
  const g = GLYPHS[kind] ?? GLYPHS.acs;
  return (
    <span className="xo-glyph" style={{ "--c": g.colors[1] }} aria-hidden="true">
      <svg width={size} height={size} viewBox="0 0 24 24">
        <defs>
          <linearGradient id={id} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stopColor={g.colors[0]} />
            <stop offset="1" stopColor={g.colors[1]} />
          </linearGradient>
        </defs>
        {g.draw(`url(#${id})`)}
      </svg>
    </span>
  );
}
