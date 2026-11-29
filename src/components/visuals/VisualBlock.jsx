import { lazy, Suspense, useMemo } from "react";
import { useCountUp } from "../dashboard/overviewKit.jsx";
import { Chart } from "../fabric/charts.jsx";
import { fmt } from "../fabric/fabKit.jsx";
import { SourceMark } from "../assistant/SourceMark.jsx";
import { SOURCES } from "../assistant/sources.js";
import MapSnippet from "./MapSnippet.jsx";
import { nf, tileParts } from "./format.js";
import "./visuals.css";

const ImpactGraph = lazy(() => import("./ImpactGraph.jsx"));

/**
 * Visual answers: what the AI read, drawn. The server builds every visual from the systems' own data (server/visuals.js):
 * KPI tiles, maps of the network, impact graphs, timelines, and the Fabric tab's charts and tables.
 */

function Spark({ values, tone }) {
  const w = 84;
  const h = 22;
  const lo = Math.min(...values);
  const hi = Math.max(...values);
  const points = values.map((v, i) => `${((i / (values.length - 1)) * w).toFixed(1)},${(h - 2 - ((v - lo) / (hi - lo || 1)) * (h - 4)).toFixed(1)}`).join(" ");
  return (
    <svg className={`vz-spark is-${tone ?? "plain"}`} width={w} height={h} viewBox={`0 0 ${w} ${h}`} aria-hidden="true">
      <polyline points={points} />
    </svg>
  );
}

function Tile({ item, animate, index }) {
  const numeric = typeof item.value === "number";
  const shown = useCountUp(animate && numeric ? item.value : null, 900 + index * 140);
  const parts = tileParts(item, animate && numeric && shown != null ? shown : item.value);
  return (
    <div className={`vz-tile is-${item.tone ?? "plain"}`} style={{ "--i": index }}>
      <span className="vz-tile-label">{item.label}</span>
      <span className="vz-tile-value">
        {parts.prefix && <small className="vz-tile-pre">{parts.prefix}</small>}
        <b>{parts.main}</b>
        {parts.unit && <small>{parts.unit}</small>}
        {item.of != null && <small>of {nf(item.of)}</small>}
      </span>
      {item.hint && <span className="vz-tile-hint">{item.hint}</span>}
      {item.spark && <Spark values={item.spark} tone={item.tone} />}
    </div>
  );
}

/** KPI tiles: the figures that answer the question, counting up when the answer arrives. */
export function KpiTiles({ v, animate = false }) {
  return (
    <section className="vz-block vz-kpis-block" aria-label={v.title || "Key figures"}>
      {v.title && <header className="vz-cap">{v.title}</header>}
      <div className="vz-kpis">
        {v.items.map((item, i) => (
          <Tile key={`${item.label}-${i}`} item={item} animate={animate} index={i} />
        ))}
      </div>
    </section>
  );
}

const DAY = 86_400_000;
const dayText = (t, opts) => new Date(t).toLocaleDateString("en-GB", { timeZone: "Asia/Qatar", ...opts });
/** Ticks for a span: hours, days, weeks or months, at most about eight. */
function ticksFor(lo, hi) {
  const span = hi - lo;
  const step = span <= 2 * DAY ? DAY / 4 : span <= 12 * DAY ? DAY : span <= 70 * DAY ? 7 * DAY : 30 * DAY;
  const offset = 3 * 3_600_000; // Doha midnight
  const out = [];
  for (let t = Math.ceil((lo + offset) / step) * step - offset; t <= hi && out.length < 12; t += step) out.push(t);
  const label = (t) => (step < DAY ? new Date(t).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Qatar" }) : step >= 30 * DAY ? dayText(t, { month: "short", year: "2-digit" }) : dayText(t, { day: "numeric", month: "short" }));
  return out.map((t) => ({ t, label: label(t) }));
}

/** A timeline: permits, works, incidents, visits or renewals as bars and dots in time, with now marked. */
export function TimelineView({ v }) {
  const now = Date.parse(v.now) || Date.now();
  const { lo, hi, ticks } = useMemo(() => {
    const starts = v.items.map((i) => Date.parse(i.start));
    const ends = v.items.map((i) => Date.parse(i.end ?? i.start));
    let a = Math.min(...starts, now);
    let b = Math.max(...ends, now);
    if (b - a < DAY) {
      a -= DAY / 2;
      b += DAY / 2;
    }
    const pad = (b - a) * 0.04;
    return { lo: a - pad, hi: b + pad, ticks: ticksFor(a - pad, b + pad) };
  }, [v.items, now]);
  const at = (t) => ((t - lo) / (hi - lo)) * 100;
  const pos = (t) => `${at(t).toFixed(2)}%`;
  const when = (i) => {
    const a = dayText(Date.parse(i.start), { day: "numeric", month: "short" });
    return i.end ? `${a} – ${dayText(Date.parse(i.end), { day: "numeric", month: "short" })}` : a;
  };
  return (
    <div className="vz-tl">
      <div className="vz-tl-axis" aria-hidden="true">
        <span />
        <span className="vz-tl-ticks">
          {ticks.map((x) => (
            <i key={x.t} style={{ left: pos(x.t) }}>
              {x.label}
            </i>
          ))}
        </span>
      </div>
      <div className="vz-tl-rows">
        <span className="vz-tl-overlay" aria-hidden="true">
          <i className="vz-tl-now" style={{ left: pos(now) }}>
            <b>Now</b>
          </i>
        </span>
        {v.items.map((i, k) => {
          const start = Date.parse(i.start);
          const end = i.end ? Date.parse(i.end) : null;
          return (
            <div key={`${i.id ?? i.label}-${k}`} className="vz-tl-row" style={{ "--i": k }}>
              <span className="vz-tl-label" title={[i.label, i.detail].filter(Boolean).join("\n")}>
                <b>{i.label}</b>
                <small>
                  {when(i)}
                  {i.detail ? ` · ${i.detail}` : ""}
                </small>
              </span>
              <span className="vz-tl-track">
                {end ? <i className={`vz-tl-bar is-${i.tone}`} style={{ left: pos(start), width: `max(6px, ${(at(end) - at(start)).toFixed(2)}%)` }} /> : <i className={`vz-tl-dot is-${i.tone}`} style={{ left: pos(start) }} />}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

/** A visual's frame: which system it came from, its title, and the figure, chart or graph. */
function Card({ v, children }) {
  const source = SOURCES[v.kind];
  const count = v.rows?.length ?? null;
  return (
    <figure className={`vz-block vz-card is-${v.type}`}>
      <figcaption className="vz-card-head">
        {v.kind && <SourceMark kind={v.kind} size={18} />}
        <b>{v.title}</b>
        <small>{[source?.name, v.type === "table" && count ? `${count} row${count === 1 ? "" : "s"}${v.truncated ? ` of ${v.truncated}` : ""}` : null].filter(Boolean).join(" · ")}</small>
      </figcaption>
      {children}
    </figure>
  );
}

/** Any visual by its type. `animate`: the answer just arrived (tiles count up, maps fly in, graphs draw). */
export function VisualBlock({ v, animate = false, onOpenMap = null }) {
  if (!v) return null;
  switch (v.type) {
    case "kpis":
      return v.items?.length ? <KpiTiles v={v} animate={animate} /> : null;
    case "map":
      return <MapSnippet v={v} animate={animate} onOpen={onOpenMap} />;
    case "impact":
      return (
        <Card v={v}>
          <Suspense fallback={<div className="vz-loading">Drawing the impact…</div>}>
            <ImpactGraph v={v} animate={animate} />
          </Suspense>
        </Card>
      );
    case "timeline":
      return v.items?.length ? (
        <Card v={v}>
          <TimelineView v={v} />
        </Card>
      ) : null;
    case "number":
      return (
        <Card v={v}>
          <p className="vz-figure">
            <b>{fmt(Number(v.value), v.format)}</b>
            {v.label && <small>{v.label}</small>}
          </p>
        </Card>
      );
    default:
      if (!v.rows?.length) return null;
      return (
        <Card v={v}>
          <div className="fab vz-chart">
            <Chart v={v} />
          </div>
        </Card>
      );
  }
}

/** The blocks of an answer: its text (drawn by `renderText`) and its visuals, in the order the AI placed them. */
export function AnswerBlocks({ blocks, renderText, animate = false, onOpenMap = null }) {
  return (
    <div className={`vz-answer${animate ? " is-fresh" : ""}`}>
      {blocks.map((b, i) =>
        b.type === "text" ? (
          <div key={`t${i}`} className="vz-step" style={{ "--i": i }}>
            {renderText(b.text, i)}
          </div>
        ) : (
          <div key={`v${b.id ?? i}`} className="vz-step" style={{ "--i": i }}>
            <VisualBlock v={b.visual} animate={animate} onOpenMap={onOpenMap} />
          </div>
        ),
      )}
    </div>
  );
}
