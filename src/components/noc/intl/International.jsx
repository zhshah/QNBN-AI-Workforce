import { useCallback, useEffect, useMemo, useState } from "react";
import { AlertTriangle, Anchor, Cable, CheckCircle2, Clock, ExternalLink, Gauge, Globe2, Landmark, MapPinned, Route, Search, Ship, Siren, Sparkles, Users, Wrench } from "lucide-react";
import { useLive } from "../../../api.js";
import { nocApi } from "../nocApi.js";
import { ago, dateTime, dueIn, num, qar, useNow } from "../../qnbn/qnbnKit.jsx";
import { WorkforcePanel } from "../workforce/WorkforcePanel.jsx";
import { AgentTag, useAgentWork } from "../planning/agentWork.jsx";
import "./intl.css";

const tbps = (v) => `${Number(v ?? 0).toFixed(1)} Tbps`;
const gbps = (v) => (Math.abs(v ?? 0) >= 1000 ? `${((v ?? 0) / 1000).toFixed(2)} Tbps` : `${num(Math.round(v ?? 0))}G`);
const pctText = (v, d = 1) => (v == null || !Number.isFinite(Number(v)) ? "–" : `${(Number(v) * 100).toFixed(d)}%`);
// 80% used or more is busy (amber on the chart and the meters); 90% or more is red on the meters.
const BUSY = 0.8;
const loadTone = (u) => (u >= 0.9 ? "is-bad" : u >= BUSY ? "is-warn" : "is-ok");
const hoursText = (h) => (h >= 48 ? `${(h / 24).toFixed(1)} days` : `${Math.round(h)} h`);
const STATUS = { ok: ["In service", "is-ok"], fault: ["Fault", "is-bad"], down: ["Down in the twin", "is-bad"], rerouting: ["Carrying reroutes", "is-warn"] };
const HOW = { protection: "Switched to its protection", bgp: "Rerouted by BGP", restored: "Restored by GBI's subsea NOC", repair: "Waits for the repair", unprotected: "Up · its protection is down" };
const HOW_TONE = { protection: "is-ok", bgp: "is-ok", restored: "is-info", repair: "is-bad", unprotected: "is-warn" };
// Where each place's name sits beside its marker on the chart: [dx, dy, text anchor].
const LABEL_AT = { QA: [-10, -12, "end"], DOHA: [10, 16, "start"], BH: [10, 5, "start"], SA: [-10, -6, "end"], KW: [-10, 4, "end"], IQ: [12, 2, "start"], IR: [12, 6, "start"], AE: [12, 6, "start"], OM: [-10, 18, "end"] };

/** The chart's projection: degrees to pixels, true to scale at the Gulf's middle latitude. */
function projection([minLon, minLat, maxLon, maxLat]) {
  const k = 100;
  const kx = k * Math.cos((((minLat + maxLat) / 2) * Math.PI) / 180);
  const xy = (lat, lon) => [(lon - minLon) * kx, (maxLat - lat) * k];
  const path = (points, close = false) =>
    points
      .map(([lat, lon], i) => {
        const [x, y] = xy(lat, lon);
        return `${i ? "L" : "M"}${x.toFixed(1)},${y.toFixed(1)}`;
      })
      .join("") + (close ? "Z" : "");
  return { w: Math.round((maxLon - minLon) * kx), h: Math.round((maxLat - minLat) * k), xy, path, inside: ([lat, lon]) => lon >= minLon && lon <= maxLon && lat >= minLat && lat <= maxLat };
}

/** Where a line leaves the chart: the edge it crosses and the point there (for its "onward to" label). */
function exitOf(points, [minLon, minLat, maxLon, maxLat]) {
  const inside = ([lat, lon]) => lon >= minLon && lon <= maxLon && lat >= minLat && lat <= maxLat;
  for (let i = 1; i < points.length; i++) {
    const [a, b] = [points[i - 1], points[i]];
    if (!inside(a) || inside(b)) continue;
    const at = (t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
    const hits = [
      ["right", b[1] > maxLon ? (maxLon - a[1]) / (b[1] - a[1]) : null],
      ["left", b[1] < minLon ? (minLon - a[1]) / (b[1] - a[1]) : null],
      ["top", b[0] > maxLat ? (maxLat - a[0]) / (b[0] - a[0]) : null],
      ["bottom", b[0] < minLat ? (minLat - a[0]) / (b[0] - a[0]) : null],
    ].filter(([, t]) => t !== null && t >= 0 && t <= 1);
    hits.sort((x, y) => x[1] - y[1]);
    return hits.length ? { edge: hits[0][0], point: at(hits[0][1]), from: a } : null;
  }
  return null;
}

/** GBI's network across the Gulf: coasts, landing stations, branching units, the segments by load, a fault and its reroutes. */
function GulfMap({ data, selected, onSelect }) {
  const [hover, setHover] = useState(null);
  const p = useMemo(() => projection(data.map.bbox), [data.map.bbox]);
  const [minLon, minLat, maxLon, maxLat] = data.map.bbox;
  const fault = data.fault;
  const focus = hover ?? selected;
  const nodes = data.nodes.filter((n) => p.inside([n.lat, n.lon]));
  const grid = [];
  for (let lon = 48; lon < maxLon; lon += 2) grid.push({ id: `lon${lon}`, d: p.path([[minLat, lon], [maxLat, lon]]) });
  for (let lat = 24; lat < maxLat; lat += 2) grid.push({ id: `lat${lat}`, d: p.path([[lat, minLon], [lat, maxLon]]) });
  const [dx, dy] = p.xy(data.map.depot.lat, data.map.depot.lon);
  const track = fault ? (fault.lon > 56.3 ? [[data.map.depot.lat, data.map.depot.lon], [26.5, 56.45], [fault.lat, fault.lon]] : [[data.map.depot.lat, data.map.depot.lon], [fault.lat, fault.lon]]) : null;
  const onKey = (id) => (event) => {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      onSelect(id);
    }
  };
  const tip = focus ? data.segments.find((s) => s.id === focus) : null;
  // Quiet lines first, the one in focus and the fault on top.
  const order = [...data.segments].sort((a, b) => (a.id === focus) - (b.id === focus) || (a.status !== "ok") - (b.status !== "ok"));
  return (
    <div className="gbi-map-wrap">
      <svg className="gbi-map" viewBox={`0 0 ${p.w} ${p.h}`} role="group" aria-label="Gulf Bridge International's network across the Gulf: segments, landing stations and branching units">
        <defs>
          <clipPath id="gbi-clip">
            <rect x="0" y="0" width={p.w} height={p.h} rx="14" />
          </clipPath>
        </defs>
        <g clipPath="url(#gbi-clip)">
          <rect className="gbi-land" x="0" y="0" width={p.w} height={p.h} />
          <path className="gbi-sea" d={p.path(data.map.sea, true)} />
          {data.map.islands.map((i) => (
            <path key={i.name} className="gbi-land gbi-island" d={p.path(i.points, true)} />
          ))}
          <path className="gbi-qatar" d={p.path(data.map.qatar, true)} />
          {grid.map((g) => (
            <path key={g.id} className="gbi-grid" d={g.d} />
          ))}
          {data.map.borders.map((b, i) => (
            <path key={i} className="gbi-border" d={p.path(b)} />
          ))}
          {data.map.labels.map((l) => {
            const [x, y] = p.xy(l.lat, l.lon);
            return (
              <text key={l.text} x={x} y={y} className={`gbi-label is-${l.kind}`} textAnchor="middle">
                {l.text}
              </text>
            );
          })}
          {track && <path className="gbi-track" d={p.path(track)} />}
          {order.map((s) => {
            const hot = s.status === "ok" && s.utilisation >= BUSY;
            const cls = ["gbi-seg", `is-${s.status}`, `is-${s.kind}`, hot ? "is-hot" : "", focus === s.id ? "is-focus" : "", selected === s.id ? "is-selected" : ""].filter(Boolean).join(" ");
            const width = s.kind === "backhaul" ? 3 : Math.min(7, 2 + s.litTbps * 1.1);
            return (
              <g
                key={s.id}
                className={cls}
                role="button"
                tabIndex={0}
                aria-pressed={selected === s.id}
                aria-label={`${s.id}, ${s.name}: ${tbps(s.litTbps)} lit, ${pctText(s.utilisation)} used, ${STATUS[s.status]?.[0] ?? s.status}`}
                onClick={() => onSelect(s.id)}
                onKeyDown={onKey(s.id)}
                onMouseEnter={() => setHover(s.id)}
                onMouseLeave={() => setHover(null)}
                onFocus={() => setHover(s.id)}
                onBlur={() => setHover(null)}
              >
                <path className="gbi-seg-hit" d={p.path(s.points)} />
                <path className="gbi-seg-line" d={p.path(s.points)} style={{ strokeWidth: width }} />
              </g>
            );
          })}
          {(fault?.reroutes ?? []).map((r) => (
            <path key={`${r.how}:${r.segments.join(">")}:${r.circuits[0]}`} className={`gbi-reroute is-${r.how}`} d={p.path(r.points)} />
          ))}
          <g className="gbi-depot" transform={`translate(${dx.toFixed(1)},${dy.toFixed(1)})`}>
            <title>{data.map.depot.name}</title>
            <rect x="-6" y="-6" width="12" height="12" rx="3" />
            <path d="M-3,1 L0,-3 L3,1 M0,-3 L0,4" />
            <text x="-11" y="18" textAnchor="end">
              Cable depot · Jebel Ali
            </text>
          </g>
          {nodes.map((n) => {
            const [x, y] = p.xy(n.lat, n.lon);
            if (n.kind === "bu")
              return (
                <rect key={n.id} className="gbi-bu" x={(x - 4).toFixed(1)} y={(y - 4).toFixed(1)} width="8" height="8" transform={`rotate(45 ${x.toFixed(1)} ${y.toFixed(1)})`}>
                  <title>{`${n.name}: ${n.detail}`}</title>
                </rect>
              );
            const [ox, oy, anchor] = LABEL_AT[n.id] ?? [10, 4, "start"];
            return (
              <g key={n.id} className={`gbi-node is-${n.kind}`}>
                <title>{`${n.name} · ${n.place}${n.partner ? ` (${n.partner})` : ""}: ${n.detail}`}</title>
                {n.kind === "core" ? <rect x={(x - 6).toFixed(1)} y={(y - 6).toFixed(1)} width="12" height="12" rx="3" /> : <circle cx={x.toFixed(1)} cy={y.toFixed(1)} r="6.5" />}
                <text x={(x + ox).toFixed(1)} y={(y + oy).toFixed(1)} textAnchor={anchor}>
                  {n.kind === "core" ? "Doha" : n.place}
                </text>
              </g>
            );
          })}
          {data.segments
            .filter((s) => s.offMap)
            .map((s) => {
              const exit = exitOf(s.points, data.map.bbox);
              if (!exit) return null;
              // Off the top: beside the line where it leaves; off the side: along the edge, above the line.
              const [ex, ey] = p.xy(...exit.point);
              const [fx, fy] = p.xy(...exit.from);
              const top = exit.edge === "top";
              const x = top ? fx + 10 : exit.edge === "right" ? p.w - 8 : Math.max(8, ex + 8);
              const y = top ? Math.max(22, fy - 8) : Math.min(p.h - 8, Math.max(20, ey - 10));
              return (
                <text key={`off-${s.id}`} className="gbi-offmap" x={x.toFixed(1)} y={y.toFixed(1)} textAnchor={exit.edge === "right" ? "end" : "start"}>
                  {top ? "↑" : exit.edge === "right" ? "→" : "↓"} {s.offMap}
                </text>
              );
            })}
          {fault &&
            (() => {
              const [x, y] = p.xy(fault.lat, fault.lon);
              return (
                <g className="gbi-fault">
                  <circle className="gbi-fault-pulse" cx={x.toFixed(1)} cy={y.toFixed(1)} r="16" />
                  <circle className="gbi-fault-dot" cx={x.toFixed(1)} cy={y.toFixed(1)} r="7" />
                  <text x={x.toFixed(1)} y={(y - 20).toFixed(1)} textAnchor="middle">
                    {fault.kindLabel} · {fault.segment} · {fault.km} km
                  </text>
                </g>
              );
            })()}
        </g>
      </svg>
      {tip && (
        <div className="gbi-tip" role="status">
          <strong>
            {tip.id} · {tip.name}
          </strong>
          <span>
            {tbps(tip.litTbps)} lit of {tip.designTbps} Tbps design · {pctText(tip.utilisation)} used{tip.addedGbps ? ` (${pctText(tip.utilisationAfter)} with the reroutes)` : ""} · {gbps(tip.spareGbps)} spare
          </span>
          <span>
            {num(tip.circuits)} circuits · {qar(tip.monthlyQar, true)} a month · {num(tip.lengthKm)} km · {STATUS[tip.status]?.[0] ?? tip.status}
          </span>
        </div>
      )}
      <ul className="gbi-legend" aria-label="Legend">
        <li>
          <i className="is-ok" aria-hidden="true" /> GBI subsea, under 80% used
        </li>
        <li>
          <i className="is-hot" aria-hidden="true" /> 80% used or more
        </li>
        <li>
          <i className="is-terrestrial" aria-hidden="true" /> Terrestrial
        </li>
        <li>
          <i className="is-node" aria-hidden="true" /> Landing station
        </li>
        {fault ? (
          <>
            <li>
              <i className="is-fault" aria-hidden="true" /> Fault
            </li>
            <li>
              <i className="is-restored" aria-hidden="true" /> Capacity moved
            </li>
            <li>
              <i className="is-track" aria-hidden="true" /> Repair ship's passage
            </li>
          </>
        ) : null}
      </ul>
    </div>
  );
}
function Kpi({ label, value, note, tone = "" }) {
  return (
    <div className={`aur-kpi ${tone}`}>
      <span className="aur-kpi-label">{label}</span>
      <span className="aur-kpi-value">{value}</span>
      {note && <span className="aur-kpi-note">{note}</span>}
    </div>
  );
}

/** A segment's load: what is used, and with the reroutes on it. */
function Meter({ value, after = null }) {
  const w = Math.min(100, Math.max(0, (value ?? 0) * 100));
  const a = after == null ? null : Math.min(100, Math.max(0, after * 100));
  return (
    <div className="gbi-meter" title={`${pctText(value)} used${after != null ? `, ${pctText(after)} with the reroutes` : ""}`}>
      <div className="gbi-meter-track">
        <span className={loadTone(value)} style={{ width: `${w}%` }} />
        {a != null && a > w ? <span className="gbi-meter-after" style={{ left: `${w}%`, width: `${a - w}%` }} /> : null}
      </div>
      <span className="gbi-meter-text">
        {pctText(value)}
        {a != null ? ` → ${pctText(after)}` : ""}
      </span>
    </div>
  );
}

function Notice({ notice }) {
  return notice ? (
    <p className={`gbi-notice ${notice.tone}`} role="status">
      {notice.text}
    </p>
  ) : null;
}

/** Before a fault: choose a segment and simulate it (the live twin is not touched). */
function Drill({ data, scenario, onScenario, kind, onKind, busy, onSimulate, notice }) {
  const sc = data.scenarios.find((x) => x.segment === scenario) ?? data.scenarios.find((x) => x.default) ?? data.scenarios[0];
  const s = data.segments.find((x) => x.id === sc?.segment);
  const on = data.circuits.filter((c) => c.path.includes(sc?.segment));
  const diverse = on.filter((c) => c.protection && !c.protection.includes(sc?.segment)).length;
  const bgp = on.filter((c) => c.mode === "bgp").length;
  const chosen = kind || sc?.kind || "cut";
  return (
    <>
      <header className="aur-card-head">
        <Siren size={16} aria-hidden="true" />
        <div>
          <h3>Subsea fault drill</h3>
          <span className="aur-card-sub">Kept apart from the live twin · raises the alarm that starts GBI's runbook</span>
        </div>
      </header>
      <div className="aur-card-body gbi-drill">
        <p className="gbi-muted">A fault on one of GBI's segments: its circuits move to their protection, follow BGP or are moved onto the spare capacity GBI's subsea NOC can restore; the rest wait for the cable ship from Jebel Ali and the permit for the waters the fault is in.</p>
        <label className="gbi-field">
          <span>Segment</span>
          <select value={sc?.segment ?? ""} onChange={(e) => onScenario(e.target.value)}>
            {data.scenarios.map((x) => (
              <option key={x.segment} value={x.segment}>
                {x.segment} · {x.name}
              </option>
            ))}
          </select>
        </label>
        <div className="gbi-field">
          <span id="gbi-kind-label">Fault</span>
          <div className="gbi-chips" role="radiogroup" aria-labelledby="gbi-kind-label">
            {[
              ["shunt", "Shunt fault"],
              ["cut", "Cable cut"],
            ].map(([k, label]) => (
              <button key={k} type="button" className="gbi-chip" role="radio" aria-checked={chosen === k} onClick={() => onKind(k)}>
                {label}
              </button>
            ))}
          </div>
        </div>
        {s && (
          <dl className="gbi-facts">
            <div>
              <dt>On it</dt>
              <dd>
                {num(on.length)} circuits ({gbps(on.reduce((x, c) => x + c.gbps, 0))}) and {gbps(s.carriersGbps)} of carriers' capacity
              </dd>
            </div>
            <div>
              <dt>Protected</dt>
              <dd>
                {diverse} with a diverse path · {bgp} IP transit on BGP
              </dd>
            </div>
            <div>
              <dt>Where</dt>
              <dd>
                {num(sc.km)} km from {s.fromName}, on a {num(s.lengthKm)} km segment{s.depthM ? ` (down to ${num(s.depthM)} m)` : ""}
              </dd>
            </div>
            <div>
              <dt>Revenue</dt>
              <dd>{qar(s.monthlyQar, true)} a month rides on it</dd>
            </div>
          </dl>
        )}
        <button type="button" className="aur-btn is-danger gbi-go" disabled={Boolean(busy)} onClick={onSimulate}>
          <Siren size={15} aria-hidden="true" /> {busy === "simulate" ? "Raising the alarm…" : `Simulate a ${chosen === "shunt" ? "shunt fault" : "cable cut"} on ${sc?.segment ?? ""}`}
        </button>
        <Notice notice={notice} />
        {data.history.length > 0 && (
          <div className="gbi-history">
            <h4>Earlier drills</h4>
            <ul>
              {data.history.slice(0, 4).map((h) => (
                <li key={h.id}>
                  <strong>{h.id}</strong> {h.kind === "shunt" ? "shunt fault" : "cable cut"} on {h.segment} · closed {dateTime(h.resolvedAt)}
                  {h.resolvedBy ? ` by ${h.resolvedBy}` : ""}
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </>
  );
}

/** The fault being worked: what it took down, what moved, the repair and its permit, and the restore. */
function FaultPanel({ data, now, busy, onRestore, onOpenMission, notice }) {
  const f = data.fault;
  const i = f.impact;
  const r = f.repair;
  const from = data.segments.find((s) => s.id === f.segment)?.fromName ?? "";
  const moved = i.gbps.protection + i.gbps.bgp + i.gbps.restored;
  return (
    <>
      <header className="aur-card-head">
        <Siren size={16} aria-hidden="true" className="gbi-siren" />
        <div>
          <h3>
            {f.kindLabel} on {f.segment}
          </h3>
          <span className="aur-card-sub">
            {f.segmentName} · {num(f.km)} km from {from} · {ago(f.at, now)}
          </span>
        </div>
        <span className="aur-badge is-bad">{f.id}</span>
      </header>
      <div className="aur-card-body gbi-fault">
        <p className="gbi-cause">{f.cause}.</p>
        <div className="gbi-impact">
          <div className="is-bad">
            <span>Capacity lost</span>
            <strong>{tbps(i.capacityLostTbps)}</strong>
            <small>{tbps(i.inUseTbps)} of it in use</small>
          </div>
          <div className="is-ok">
            <span>Moved</span>
            <strong>{gbps(moved)}</strong>
            <small>{i.circuits.protection + i.circuits.bgp + i.circuits.restored} circuits: protection, BGP and restored</small>
          </div>
          <div className={i.gbps.waiting ? "is-bad" : "is-ok"}>
            <span>Waiting for the repair</span>
            <strong>{gbps(i.gbps.waiting)}</strong>
            <small>
              {i.circuits.waiting} circuits · {qar(i.revenueWaitingQar, true)} a month
            </small>
          </div>
          <div className={i.creditsAtRiskQar ? "is-warn" : "is-ok"}>
            <span>Credits at risk</span>
            <strong>{qar(i.creditsAtRiskQar, true)}</strong>
            <small>if they wait {hoursText(r.restoredH)}</small>
          </div>
        </div>
        <div className="gbi-mission">
          {f.missionId && (
            <button type="button" className="aur-btn is-small" onClick={() => onOpenMission(f.missionId)}>
              <ExternalLink size={13} aria-hidden="true" /> Open mission {f.missionId}
            </button>
          )}
          <span className="gbi-muted">{f.runbookStatus ?? "The alarm was not raised: no mission is working it"}</span>
        </div>
        <div className="gbi-block">
          <h4>
            <Ship size={14} aria-hidden="true" /> The repair
          </h4>
          <dl className="gbi-facts">
            <div>
              <dt>Ship</dt>
              <dd>
                {r.ship.name} · {r.ship.detail}
              </dd>
            </div>
            <div>
              <dt>From</dt>
              <dd>
                {f.segment === "MENA" ? "The cable owner's maintenance base" : r.depot.name} · {num(r.distanceKm)} km, {hoursText(r.transitH)} at sea
              </dd>
            </div>
            <div>
              <dt>Sails</dt>
              <dd>
                {dateTime(r.sailsAt)} ({r.queueH ? `${r.queueH} h to finish another job, ` : ""}
                {r.mobiliseH} h to load spare cable)
              </dd>
            </div>
            <div>
              <dt>On site</dt>
              <dd>
                {dateTime(r.onSiteAt)} · {dueIn(r.onSiteAt, now)}
              </dd>
            </div>
            <div>
              <dt>In service</dt>
              <dd>
                <strong>{dateTime(r.restoredAt)}</strong> · {r.etaDays} days from the fault ({dueIn(r.restoredAt, now)})
              </dd>
            </div>
          </dl>
        </div>
        <div className="gbi-block">
          <h4>
            <Landmark size={14} aria-hidden="true" /> {r.permit.title}
          </h4>
          <p>
            {r.permit.via}
            {r.permit.leadH ? ` · ${r.permit.leadH} h: ready ${dateTime(r.permit.readyAt)}` : ""}
            {r.permit.distanceKm != null && r.permit.country ? ` · ${num(r.permit.distanceKm)} km off ${r.permit.country}` : ""}
          </p>
          <p className="gbi-muted">{r.permit.navWarning}</p>
        </div>
        <button type="button" className="aur-btn gbi-go" disabled={Boolean(busy)} onClick={onRestore}>
          <Wrench size={15} aria-hidden="true" /> {busy === "restore" ? "Restoring…" : `Repair complete: restore ${f.segment}`}
        </button>
        <Notice notice={notice} />
      </div>
    </>
  );
}

/** The fault from the alarm to every circuit back on its own path, and the clients told. */
function FaultStory({ f, now }) {
  return (
    <section className="aur-card gbi-story" aria-label="The fault, step by step">
      <header className="aur-card-head">
        <Clock size={16} aria-hidden="true" />
        <div>
          <h3>The fault, step by step</h3>
          <span className="aur-card-sub">From the alarm to every circuit back on its own path · every client told within 15 minutes, then every 30</span>
        </div>
      </header>
      <div className="aur-card-body gbi-story-body">
        <ol className="gbi-timeline">
          {f.timeline.map((s) => {
            const done = Date.parse(s.at) <= now;
            return (
              <li key={s.key} className={done ? "is-done" : ""}>
                <span className="gbi-dot" aria-hidden="true">
                  {done ? <CheckCircle2 size={14} /> : null}
                </span>
                <div>
                  <strong>{s.label}</strong>
                  <small>
                    {dateTime(s.at)} · {done ? ago(s.at, now) : dueIn(s.at, now)}
                    {s.detail ? ` · ${s.detail}` : ""}
                  </small>
                </div>
              </li>
            );
          })}
        </ol>
        <div className="gbi-told">
          <h4>
            <Users size={14} aria-hidden="true" /> Clients told
          </h4>
          <ul>
            {f.notifications.map((n) => {
              const sent = Date.parse(n.at) <= now;
              return (
                <li key={n.client} className={sent ? "is-sent" : ""}>
                  <div>
                    <strong>{n.client}</strong>
                    <span className="gbi-muted">
                      {n.type} · {n.circuits.length} {n.circuits.length === 1 ? "circuit" : "circuits"}
                      {n.down ? ` · ${n.down} waiting` : ""}
                      {n.rerouted ? ` · ${n.rerouted} moved` : ""}
                    </span>
                  </div>
                  <small>
                    {n.channel} · {n.by} · {sent ? `sent ${dateTime(n.at)}, next update ${dateTime(n.nextUpdateAt)}` : `due ${dateTime(n.at)}`}
                  </small>
                </li>
              );
            })}
          </ul>
        </div>
      </div>
    </section>
  );
}

/** Each segment's design and lit capacity, what is used and spare, the circuits on it and its revenue. */
function SegmentTable({ data, selected, onSelect }) {
  const groups = [...new Set(data.segments.map((s) => s.group))];
  return (
    <section className="aur-card" aria-label="Capacity by segment">
      <header className="aur-card-head">
        <Gauge size={16} aria-hidden="true" />
        <div>
          <h3>Capacity by segment</h3>
          <span className="aur-card-sub">Design and lit capacity · used by the circuits, the protection they hold and the carriers' IRUs · demonstration figures</span>
        </div>
      </header>
      <div className="aur-card-body gbi-scroll">
        <table className="aur-table gbi-table">
          <thead>
            <tr>
              <th>Segment</th>
              <th>System</th>
              <th className="is-num">Length</th>
              <th className="is-num">Design</th>
              <th className="is-num">Lit</th>
              <th>Used</th>
              <th className="is-num">Spare</th>
              <th className="is-num">Circuits</th>
              <th className="is-num">A month</th>
              <th>Status</th>
            </tr>
          </thead>
          {groups.map((g) => (
            <tbody key={g}>
              <tr className="gbi-group">
                <th colSpan={10} scope="colgroup">
                  {g}
                </th>
              </tr>
              {data.segments
                .filter((s) => s.group === g)
                .map((s) => (
                  <tr key={s.id} className={selected === s.id ? "is-selected" : ""}>
                    <td>
                      <button type="button" className="gbi-link" aria-pressed={selected === s.id} onClick={() => onSelect(s.id)}>
                        <strong>{s.id}</strong> {s.name}
                      </button>
                      {s.note ? <small className="gbi-muted gbi-note">{s.note}</small> : null}
                    </td>
                    <td>
                      {s.system}
                      {s.rfs ? <small className="gbi-muted gbi-note">{s.rfs}</small> : null}
                    </td>
                    <td className="is-num">{num(s.lengthKm)} km</td>
                    <td className="is-num">{s.designTbps} Tbps</td>
                    <td className="is-num">{s.litTbps} Tbps</td>
                    <td>
                      <Meter value={s.utilisation} after={s.addedGbps ? s.utilisationAfter : null} />
                    </td>
                    <td className="is-num">{gbps(s.spareGbps)}</td>
                    <td className="is-num">{num(s.circuits)}</td>
                    <td className="is-num">{qar(s.monthlyQar, true)}</td>
                    <td>
                      <span className={`aur-badge ${STATUS[s.status]?.[1] ?? ""}`}>{STATUS[s.status]?.[0] ?? s.status}</span>
                    </td>
                  </tr>
                ))}
            </tbody>
          ))}
        </table>
      </div>
    </section>
  );
}

/**
 * GBI's spare capacity offered to carriers and customers by the AI workforce: per segment sold by the Gbps, the
 * wavelengths left after the restoration headroom at the carrier rate, beside the mission selling them.
 */
function SpareCapacity({ selected, onOpenWorkflow }) {
  const [state, setState] = useState({ data: null, error: null });
  const [pick, setPick] = useState(null);
  const work = useAgentWork("gbi-capacity");
  const load = useCallback(
    () =>
      nocApi.get("international/offers").then(
        (data) => setState({ data, error: null }),
        (e) => setState((s) => ({ ...s, error: e.message })),
      ),
    [],
  );
  useEffect(() => {
    load();
  }, [load]);
  useLive("noc.international.updated", load);
  const offers = state.data?.offers ?? [];
  const sellable = (id) => Boolean(id) && offers.some((o) => o.id === id);
  // A segment chosen on the chart or in the table is the one offered, when it has capacity to spare.
  useEffect(() => {
    if (selected) setPick((p) => (p === selected ? p : selected));
  }, [selected]);
  const id = sellable(pick) ? pick : sellable(selected) ? selected : (offers[0]?.id ?? null);
  const o = offers.find((x) => x.id === id) ?? null;
  const riding = o ? [...o.customers, ...o.carriers] : [];
  return (
    <section className="aur-card gbi-offer" aria-label="Offer spare capacity">
      <header className="aur-card-head">
        <Sparkles size={16} aria-hidden="true" />
        <div>
          <h3>Offer spare capacity</h3>
          <span className="aur-card-sub">GBI's spare wavelengths after the restoration headroom, at the carrier rate and on the same terms to every operator · the AI workforce sells them</span>
        </div>
      </header>
      <div className="aur-card-body">
        {!state.data ? (
          state.error ? <div className="aur-empty">GBI's spare capacity could not be read: {state.error}</div> : <div className="aur-empty aur-scan">Working out the capacity GBI can sell…</div>
        ) : !o ? (
          <div className="aur-empty">No segment has capacity to sell beyond GBI's restoration headroom.</div>
        ) : (
          <>
            <div className="gbi-chips" role="group" aria-label="Segment to offer">
              {offers.map((x) => (
                <button key={x.id} type="button" className="gbi-chip gbi-offer-chip" aria-pressed={x.id === o.id} onClick={() => setPick(x.id)}>
                  <b>{x.id}</b> {x.offer}
                  {work.get(x.id) ? (
                    <>
                      <i className="gbi-offer-dot" aria-hidden="true" />
                      <span className="wkf-sr">, the agents have it</span>
                    </>
                  ) : null}
                </button>
              ))}
            </div>
            <div className="gbi-offer-grid">
              <div className="gbi-offer-facts">
                <div className="gbi-offer-head">
                  <b>
                    {o.id} · {o.name}
                  </b>
                  <AgentTag mission={work.get(o.id)} />
                </div>
                <p className="gbi-muted">
                  {o.from} → {o.to} · {pctText(o.utilisation)} of its lit capacity used
                </p>
                <dl className="gbi-offer-dl">
                  <div>
                    <dt>Spare</dt>
                    <dd>{gbps(o.spareGbps)}</dd>
                    <small>{gbps(o.keepGbps)} kept for restoration</small>
                  </div>
                  <div>
                    <dt>The offer</dt>
                    <dd>{o.offer}</dd>
                    <small>
                      {qar(o.monthlyQar)} a month per {o.unit}G · 36 months
                    </small>
                  </div>
                  <div>
                    <dt>First year if sold</dt>
                    <dd>{qar(o.firstYearQar, true)}</dd>
                    <small>{qar(o.ratePerGbpsQar)} a Gbps a month</small>
                  </div>
                  <div>
                    <dt>On the route today</dt>
                    <dd>{riding.length}</dd>
                    <small>{riding.length ? riding.slice(0, 4).join(", ") + (riding.length > 4 ? ` and ${riding.length - 4} more` : "") : "no carrier yet"}</small>
                  </div>
                </dl>
                <p className="gbi-muted gbi-offer-note">Lina offers it to Ooredoo and Vodafone through their agents and by email to the customers already on the route; GBI's subsea NOC confirms the release and Amira checks every quote against the rate card.</p>
              </div>
              <WorkforcePanel key={o.id} compact title={`Sell ${o.id}'s spare capacity`} context={{ kind: "gbi-capacity", id: o.id, label: `Spare capacity on ${o.id} (${o.name.split(":")[0]})` }} playbook={{ id: "planning.offer-capacity", args: { segment: o.id }, label: "Offer spare capacity" }} onOpenWorkflow={onOpenWorkflow} />
            </div>
          </>
        )}
      </div>
    </section>
  );
}

/** A circuit now: up, moved (how and where) or waiting for the repair (and why). */
function Now({ c }) {
  if (!c.how) return <span className="aur-badge is-ok">Up</span>;
  const label = c.status === "down" ? "Down" : c.how === "unprotected" ? "Up" : "Moved";
  return (
    <div className="gbi-now">
      <span className={`aur-badge ${HOW_TONE[c.how] ?? ""}`}>{label}</span>
      <small>
        {HOW[c.how]}
        {c.status === "rerouted" && c.via ? ` via ${c.via.join(" › ")}` : ""}
        {c.afterMin ? ` after ${c.afterMin} min` : ""}
        {c.reason ? ` · ${c.reason}` : ""}
        {c.shared ? " · its protection shares the fault" : ""}
      </small>
    </div>
  );
}

const PROTECTION_LABEL = { bgp: "BGP", restorable: "Restorable by GBI's NOC", none: "None" };

/** The international circuits on GBI with their revenue, by customer type, and what a fault does to each. */
function CircuitTable({ data, selected, filter, onFilter, search, onSearch }) {
  const fault = data.fault;
  const words = search.trim().toLowerCase();
  const rows = data.circuits.filter((c) => {
    if (filter === "segment" && selected && !(c.path.includes(selected) || c.protection?.includes(selected) || c.via?.includes(selected))) return false;
    if (filter === "fault" && !c.how) return false;
    if (filter.startsWith("type:") && c.type !== filter.slice(5)) return false;
    if (words && ![c.id, c.client, c.service, c.destination, c.type, c.toName].some((v) => String(v ?? "").toLowerCase().includes(words))) return false;
    return true;
  });
  const shownQar = rows.reduce((x, c) => x + c.monthlyQar, 0);
  return (
    <section className="aur-card" aria-label="International circuits and revenue">
      <header className="aur-card-head">
        <Cable size={16} aria-hidden="true" />
        <div>
          <h3>International circuits and revenue</h3>
          <span className="aur-card-sub">Wavelengths, IPLC, Ethernet and IP transit for the operators, hyperscalers, carriers and the Government Network · demonstration contracts</span>
        </div>
      </header>
      <div className="aur-card-body gbi-circuits">
        <div className="gbi-bytype">
          {data.totals.byType.map((t) => (
            <button key={t.type} type="button" className="gbi-type" aria-pressed={filter === `type:${t.type}`} onClick={() => onFilter(filter === `type:${t.type}` ? "all" : `type:${t.type}`)}>
              <span>{t.type}</span>
              <strong>{qar(t.monthlyQar, true)}</strong>
              <small>
                {t.circuits} {t.circuits === 1 ? "circuit" : "circuits"} · {gbps(t.gbps)}
              </small>
            </button>
          ))}
          <div className="gbi-type is-static">
            <span>Carriers' capacity</span>
            <strong>{qar(data.totals.carriersMonthlyQar, true)}</strong>
            <small>IRUs and leases on each segment</small>
          </div>
        </div>
        <div className="gbi-filters">
          <div className="gbi-chips" role="group" aria-label="Which circuits">
            <button type="button" className="gbi-chip" aria-pressed={filter === "all"} onClick={() => onFilter("all")}>
              All
            </button>
            <button type="button" className="gbi-chip" aria-pressed={filter === "segment"} disabled={!selected} onClick={() => onFilter("segment")}>
              {selected ? `On ${selected}` : "On a segment"}
            </button>
            {fault && (
              <button type="button" className="gbi-chip is-bad" aria-pressed={filter === "fault"} onClick={() => onFilter("fault")}>
                Hit by the fault
              </button>
            )}
          </div>
          <label className="gbi-search">
            <Search size={14} aria-hidden="true" />
            <input type="search" placeholder="Client, circuit or destination" value={search} onChange={(e) => onSearch(e.target.value)} aria-label="Search the circuits" />
          </label>
        </div>
        <div className="gbi-scroll">
          <table className="aur-table gbi-table">
            <thead>
              <tr>
                <th>Circuit</th>
                <th>Client</th>
                <th>Service</th>
                <th>To</th>
                <th>Path</th>
                <th>Protection</th>
                <th className="is-num">RTT</th>
                <th className="is-num">A month</th>
                <th>Now</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((c) => (
                <tr key={c.id} className={c.status === "down" ? "is-down" : ""}>
                  <td className="gbi-mono">{c.id}</td>
                  <td>
                    <strong>{c.client}</strong>
                    <small className="gbi-muted gbi-note">{c.type}</small>
                  </td>
                  <td>
                    {c.service}
                    <small className="gbi-muted gbi-note">{c.bandwidth}</small>
                  </td>
                  <td>
                    {c.destination}
                    <small className="gbi-muted gbi-note">
                      {c.fromName} → {c.toName}
                    </small>
                  </td>
                  <td className="gbi-mono">{c.path.join(" › ")}</td>
                  <td className="gbi-mono">{c.protection ? c.protection.join(" › ") : PROTECTION_LABEL[c.mode] ?? c.mode}</td>
                  <td className="is-num">{c.viaRttMs ? `${c.viaRttMs} ms` : `${c.rttMs} ms`}</td>
                  <td className="is-num">{qar(c.monthlyQar, true)}</td>
                  <td>
                    <Now c={c} />
                  </td>
                </tr>
              ))}
              {!rows.length && (
                <tr>
                  <td colSpan={9} className="gbi-none">
                    No circuit matches
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <p className="gbi-muted gbi-sum">
          {rows.length} of {data.circuits.length} itemised circuits · {qar(shownQar, true)} a month shown · round-trip times are light in fibre over the route
        </p>
      </div>
    </section>
  );
}

const milestoneDate = (d) => new Date(d.length === 7 ? `${d}-15T12:00:00Z` : `${d}T12:00:00Z`).toLocaleDateString("en-GB", d.length === 7 ? { month: "short", year: "numeric" } : { day: "numeric", month: "short", year: "numeric" });

/** What is public record about GBI, with the sources, and what is demonstration data. */
function Sources({ data }) {
  const f = data.facts;
  return (
    <section className="aur-card" aria-label="Gulf Bridge International and the sources">
      <header className="aur-card-head">
        <Globe2 size={16} aria-hidden="true" />
        <div>
          <h3>Gulf Bridge International, part of QNBN Group</h3>
          <span className="aur-card-sub">What is public record, and where it comes from</span>
        </div>
      </header>
      <div className="aur-card-body gbi-sources">
        <div>
          <p>{f.group}</p>
          <p>{f.design}</p>
          <p>
            {f.reach} {f.products}.
          </p>
          <ol className="gbi-milestones">
            {f.milestones.map((m) => (
              <li key={m.date}>
                <time dateTime={m.date}>{milestoneDate(m.date)}</time> {m.text}
              </li>
            ))}
          </ol>
        </div>
        <div>
          <ul className="gbi-source-list">
            {data.sources.map((s) => (
              <li key={s.url}>
                <a href={s.url} target="_blank" rel="noreferrer">
                  {s.label} <ExternalLink size={11} aria-hidden="true" />
                </a>
                <small>{s.facts}</small>
              </li>
            ))}
          </ul>
          <p className="gbi-demo">
            <AlertTriangle size={13} aria-hidden="true" /> {data.demo}
          </p>
        </div>
      </div>
    </section>
  );
}

const minutes = (h) => (h < 1 ? `${Math.max(1, Math.round(h * 60))} min` : `${h} h`);

/**
 * Network planning › International (GBI): Gulf Bridge International's subsea network across the Gulf on a chart of its
 * own, each segment's capacity and load, the international circuits and their revenue, and the subsea fault drill (the
 * reroute on the chart, the repair ship's ETA, the permit and the clients told; the alarm starts GBI's runbook).
 */
export default function International({ onNavigate, onOpenWorkflow }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(null);
  const [notice, setNotice] = useState(null);
  const [selected, setSelected] = useState(null);
  const [scenario, setScenario] = useState("S2");
  const [kind, setKind] = useState("");
  const [filter, setFilter] = useState("all");
  const [search, setSearch] = useState("");
  const now = useNow(15_000);

  const refresh = useCallback(
    () =>
      nocApi.get("international").then(
        (d) => {
          setData(d);
          setError(null);
        },
        (e) => setError(e.message),
      ),
    [],
  );
  useEffect(() => {
    refresh();
  }, [refresh]);
  useLive("noc.international.updated", refresh);
  // While a fault is worked its clock moves on: read it again every minute.
  const faultId = data?.fault?.id ?? null;
  useEffect(() => {
    if (!faultId) return undefined;
    const t = setInterval(refresh, 60_000);
    return () => clearInterval(t);
  }, [faultId, refresh]);

  const select = (id) => {
    const next = selected === id ? null : id;
    setSelected(next);
    setFilter((f) => (next ? (f === "all" ? "segment" : f) : f === "segment" ? "all" : f));
    if (next && !data?.fault && data?.scenarios.some((x) => x.segment === next)) {
      setScenario(next);
      setKind("");
    }
  };

  const simulate = async () => {
    setBusy("simulate");
    setNotice(null);
    try {
      const d = await nocApi.post("international/simulate", { segment: scenario, ...(kind ? { kind } : {}) });
      setData(d);
      setSelected(d.fault?.segment ?? null);
      setFilter("fault");
      setNotice(d.fault?.missionId ? { tone: "is-ok", text: d.fault.runbookStatus ?? `Mission ${d.fault.missionId} started` } : { tone: "is-warn", text: d.fault?.runbookStatus ?? "The fault is simulated; no mission was started" });
    } catch (e) {
      setNotice({ tone: "is-bad", text: e.message });
    } finally {
      setBusy(null);
    }
  };
  const restore = async () => {
    setBusy("restore");
    setNotice(null);
    try {
      const d = await nocApi.post("international/restore");
      setData(d);
      setFilter("all");
      const last = d.history?.[0];
      setNotice({ tone: "is-ok", text: last ? `${last.segment} is back in service after ${minutes(last.durationH)}: every circuit on its own path` : "Back in service" });
    } catch (e) {
      setNotice({ tone: "is-bad", text: e.message });
    } finally {
      setBusy(null);
    }
  };
  const openMission = (id) => (onOpenWorkflow ? onOpenWorkflow(id) : onNavigate?.("orchestrator"));

  if (error && !data) return <div className="aur-empty">GBI's international network could not be read: {error}</div>;
  if (!data) return <div className="aur-empty aur-scan">Reading GBI's segments, capacity and circuits…</div>;
  const t = data.totals;
  const f = data.fault;
  const exitDesign = data.segments.filter((s) => t.exit.segments.includes(s.id)).reduce((x, s) => x + s.designTbps, 0);

  return (
    <div className="aur-page gbi-root">
      <header className="aur-hero gbi-hero">
        <div>
          <div className="aur-eyebrow">
            <Globe2 size={14} aria-hidden="true" /> Network planning · International (GBI) · live
          </div>
          <h1>
            International capacity through <span className="aur-gradient-text">Gulf Bridge International</span>
          </h1>
          <p>
            Part of QNBN Group · the {data.facts.system}: {num(data.facts.lengthKm)} km, ready for service in {data.facts.rfs}, {data.facts.landings} landings from Kuwait to Mumbai · {t.exit.litTbps} Tbps lit out of Qatar, {pctText(t.exit.utilisation)} used · {num(t.circuits)} international circuits and the carriers' capacity: {qar(t.monthlyQar, true)} a month.
          </p>
        </div>
        <div className="aur-actions">
          <button type="button" className="aur-btn is-ghost" onClick={() => onNavigate?.("network", "circuit:GBI-INT-01")}>
            <Route size={15} aria-hidden="true" /> GBI-INT-01 in the twin
          </button>
          <button type="button" className="aur-btn" onClick={() => onNavigate?.("orchestrator")}>
            <Sparkles size={15} aria-hidden="true" /> Ask the AI Orchestrator
          </button>
        </div>
      </header>

      {!data.backhaul.up && (
        <p className="gbi-banner is-bad" role="status">
          <AlertTriangle size={15} aria-hidden="true" /> The network twin has LS-MS-01 cut: QNBN's backhaul from GBI's landing station to Msheireb CO is down, and every subsea circuit to Doha with it.
        </p>
      )}
      {!data.terrestrial.up && (
        <p className="gbi-banner is-warn" role="status">
          <AlertTriangle size={15} aria-hidden="true" /> The network twin has QNBN's west long-haul cut ({data.terrestrial.cut.join(", ")}): the Abu Samra route to Al Khobar is down and the circuits on it need the subsea ring.
        </p>
      )}

      <section className="aur-kpis" aria-label="International at a glance">
        <Kpi label="Lit out of Qatar" value={tbps(t.exit.litTbps)} note={`${t.exit.usedTbps} Tbps used · ${exitDesign.toFixed(1)} Tbps design on ${t.exit.segments.join(", ")}`} />
        <Kpi label="Used" value={pctText(t.exit.utilisation)} note="of the lit capacity out of Qatar: circuits, protection held and carriers" tone={t.exit.utilisation >= 0.85 ? "is-warn" : ""} />
        <Kpi label="Hottest segment" value={t.hottest ? `${t.hottest.id} · ${pctText(t.hottest.utilisation, 0)}` : "–"} note={t.hottest ? `${t.hottest.name} · ${gbps(t.hottest.spareGbps)} spare` : null} tone={t.hottest ? loadTone(t.hottest.utilisation) : ""} />
        <Kpi label="International circuits" value={num(t.circuits)} note={`${gbps(t.gbps)} itemised · plus the carriers' capacity`} />
        <Kpi label="Revenue a month" value={qar(t.monthlyQar, true)} note={`${qar(t.itemisedMonthlyQar, true)} circuits · ${qar(t.carriersMonthlyQar, true)} carriers · ${qar(t.annualQar, true)} a year`} />
        <Kpi label="Subsea fault" value={f ? `${f.segment} · ${f.kindLabel.toLowerCase()}` : "None"} note={f ? `${gbps(f.impact.gbps.waiting)} waiting · in service ${dueIn(f.repair.restoredAt, now)}` : `Abu Samra route ${data.terrestrial.up ? "up" : "down"} · ${gbps(data.terrestrial.spareGbps)} spare on it`} tone={f ? "is-bad" : "is-ok"} />
      </section>

      <div className="gbi-main">
        <section className="aur-card gbi-map-card" aria-label="Map of GBI's network">
          <header className="aur-card-head">
            <MapPinned size={16} aria-hidden="true" />
            <div>
              <h3>GBI across the Gulf</h3>
              <span className="aur-card-sub">Landing places as public record has them · routes indicative · select a segment</span>
            </div>
            <span className="aur-badge is-info gbi-head-badge">
              <Anchor size={12} aria-hidden="true" /> {data.facts.landings} landings
            </span>
          </header>
          <div className="aur-card-body">
            <GulfMap data={data} selected={selected} onSelect={select} />
          </div>
        </section>
        <section className={`aur-card gbi-side${f ? " is-fault" : ""}`} aria-label={f ? "The subsea fault" : "Subsea fault drill"}>
          {f ? (
            <FaultPanel data={data} now={now} busy={busy} onRestore={restore} onOpenMission={openMission} notice={notice} />
          ) : (
            <Drill
              data={data}
              scenario={scenario}
              onScenario={(id) => {
                setScenario(id);
                setKind("");
              }}
              kind={kind}
              onKind={setKind}
              busy={busy}
              onSimulate={simulate}
              notice={notice}
            />
          )}
        </section>
      </div>

      {f && <FaultStory f={f} now={now} />}
      <SegmentTable data={data} selected={selected} onSelect={select} />
      <SpareCapacity selected={selected} onOpenWorkflow={onOpenWorkflow} />
      <CircuitTable data={data} selected={selected} filter={filter} onFilter={setFilter} search={search} onSearch={setSearch} />
      <Sources data={data} />
    </div>
  );
}
