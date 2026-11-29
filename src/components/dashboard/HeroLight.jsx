import { useSyncExternalStore } from "react";
import { Pause, Play } from "lucide-react";

// The masthead's light in the Aurora Prism look (prism.css shows it in the light look only): a drifting aurora, and
// pulses of light running along fibre routes under the Pleiades. Decorative; anyone can pause it, and the choice is kept.
const ROUTES = [
  "M-20 214C250 150 430 262 700 192S1110 86 1460 142",
  "M-20 92C220 124 380 40 640 80S1010 214 1460 58",
  "M300 330C430 222 560 202 770 242S1140 300 1300 -20",
  "M880 -20C960 82 1080 122 1210 110S1380 164 1460 236",
];
const PULSES = [
  [0, "#1fc8e8", "6.5s", "0s"],
  [1, "#f4f6ff", "8s", "1.4s"],
  [2, "#d02f8b", "7.2s", "0.6s"],
  [3, "#2f7bff", "9s", "2.2s"],
  [0, "#8a4df2", "6.5s", "3.4s"],
  [1, "#1fc8e8", "8s", "5.2s"],
];
const NODES = [
  [700, 192],
  [640, 80],
  [1210, 110],
  [770, 242],
  [430, 130],
];
const PLEIADES = [
  [1316, 58, 1.2],
  [1350, 44, 0.9],
  [1362, 70, 1],
  [1296, 36, 0.8],
  [1328, 24, 0.9],
  [1288, 76, 0.7],
  [1378, 52, 0.75],
];
const STAR = "M0-5L1.2-1.2 5 0 1.2 1.2 0 5-1.2 1.2-5 0-1.2-1.2z";

// Paused or not, for this browser: a data attribute on the page, so every masthead follows it.
const KEY = "aurora-motion";
const listeners = new Set();
let still = false;
try {
  still = localStorage.getItem(KEY) === "still";
} catch {
  // Private browsing without storage: the motion plays.
}
const apply = () => {
  if (typeof document === "undefined") return;
  if (still) document.documentElement.dataset.motion = "still";
  else delete document.documentElement.dataset.motion;
};
apply();
const subscribe = (listener) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};
function setStill(next) {
  still = next;
  try {
    if (next) localStorage.setItem(KEY, "still");
    else localStorage.removeItem(KEY);
  } catch {
    // Kept until the page reloads.
  }
  apply();
  for (const listener of listeners) listener();
}

/** Pauses or plays the masthead's light. */
export function MotionToggle() {
  const isStill = useSyncExternalStore(subscribe, () => still, () => false);
  const label = isStill ? "Play the masthead's motion" : "Pause the masthead's motion";
  return (
    <button type="button" className="xo-motion" aria-label={label} title={label} onClick={() => setStill(!isStill)}>
      {isStill ? <Play size={12} aria-hidden="true" /> : <Pause size={12} aria-hidden="true" />}
    </button>
  );
}

/** The aurora and the fibre light behind a masthead. */
export default function HeroLight() {
  return (
    <span className="xo-hero-light" aria-hidden="true">
      <span className="xo-aurora" />
      <svg className="xo-fibre" viewBox="0 0 1440 300" preserveAspectRatio="xMidYMid slice" focusable="false">
        {ROUTES.map((d) => (
          <path key={d} className="xo-route" d={d} pathLength="1000" />
        ))}
        {PULSES.map(([route, color, duration, delay]) => (
          <path key={`${route}-${delay}`} className="xo-pulse" d={ROUTES[route]} pathLength="1000" style={{ stroke: color, "--d": duration, "--delay": delay }} />
        ))}
        {NODES.map(([cx, cy]) => (
          <g key={`${cx}-${cy}`}>
            <circle className="xo-halo" cx={cx} cy={cy} r="7" />
            <circle className="xo-node" cx={cx} cy={cy} r="2.6" />
          </g>
        ))}
        {PLEIADES.map(([x, y, k]) => (
          <path key={`${x}-${y}`} className="xo-star" transform={`translate(${x} ${y}) scale(${k})`} d={STAR} />
        ))}
      </svg>
    </span>
  );
}
