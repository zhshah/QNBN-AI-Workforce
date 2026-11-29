import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowRight, Construction, ExternalLink, LocateFixed, MapPin, Sparkles } from "lucide-react";
import { useLive } from "../../../api.js";
import MapSnippet from "../../visuals/MapSnippet.jsx";
import { nocApi } from "../nocApi.js";
import { km } from "./otdrKit.jsx";
import "../../visuals/visuals.css";
import "./otdr.css";

const TITLE = { break: "Break located", degradation: "Loss step located", water: "Water ingress located" };
const KIND_TONE = { break: "is-bad", degradation: "is-warn", water: "is-warn" };

/**
 * Where a cable's break (or degradation) is on the ground, from the OTDR: the optical distance, the route distance
 * after the slack loops and the slack factor, the nearest manhole, the accuracy from one end and from both, dig permits
 * nearby and the likely cause, on a map with the accuracy rings. "Open in Live Operations" goes to the twin's map.
 */
export default function BreakLocator({ segmentId, onNavigate = null, from = null }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const current = useRef(segmentId);
  current.current = segmentId;
  const load = useCallback(async () => {
    if (!segmentId) return;
    try {
      const r = await nocApi.get(`otdr/${encodeURIComponent(segmentId)}/locate`, { from: from ?? undefined });
      if (String(r.segmentId).toUpperCase() !== String(current.current).toUpperCase()) return;
      setData(r);
      setError(null);
    } catch (e) {
      setError(e.message);
    }
  }, [segmentId, from]);
  useEffect(() => {
    setData(null);
    load();
    const t = setInterval(load, 30_000);
    return () => clearInterval(t);
  }, [load]);
  useLive("noc.otdr.updated", load);
  useLive("network.updated", load);

  if (!segmentId) return null;
  const head = (title, sub, badge = null, action = null) => (
    <header className="aur-card-head">
      <LocateFixed size={16} aria-hidden="true" />
      <div>
        <h3>{title}</h3>
        <div className="aur-card-sub">{sub}</div>
      </div>
      <div className="aur-actions">
        {badge}
        {action}
      </div>
    </header>
  );
  if (error && !data)
    return (
      <section className="aur-card otdr-locator">
        {head("Break locator", segmentId)}
        <div className="aur-card-body">
          <div className="aur-empty">The locator could not read {segmentId}: {error}</div>
        </div>
      </section>
    );
  if (!data)
    return (
      <section className="aur-card otdr-locator">
        {head("Break locator", segmentId)}
        <div className="aur-card-body">
          <div className="aur-empty aur-scan">Locating faults on {segmentId} from the OTDR…</div>
        </div>
      </section>
    );
  const loc = data.location;
  const open = onNavigate ? (
    <button type="button" className="aur-btn is-small" onClick={() => onNavigate("network")}>
      Open in Live Operations <ExternalLink size={13} aria-hidden="true" />
    </button>
  ) : null;
  if (!loc)
    return (
      <section className="aur-card otdr-locator">
        {head("Break locator", `${data.segmentId} · RFTS`, <span className={`aur-badge ${data.status === "at_risk" ? "is-warn" : "is-ok"}`}>{data.status === "at_risk" ? "DAS watch" : "No fault"}</span>)}
        <div className="aur-card-body">
          <div className="aur-empty">{data.status === "at_risk" ? `The DAS hears digging near ${data.segmentId}, but the fibre is still as on its reference: nothing to locate yet.` : `No break or degradation on ${data.segmentId}: the RFTS sees every monitored fibre as on its reference.`}</div>
        </div>
      </section>
    );
  const both = loc.fromBothEnds;
  const tone = KIND_TONE[loc.kind] ?? "is-warn";
  return (
    <section className="aur-card otdr-locator">
      {head(TITLE[loc.kind] ?? "Fault located", `${loc.segmentId} · ${loc.name}`, <span className={`aur-badge ${tone}`}>{loc.kind === "break" ? `Fresnel ${loc.reflectanceDb ?? ""} dB` : loc.lossDb != null ? `+${loc.lossDb.toFixed(2)} dB` : "Loss rising"}</span>)}
      <div className="aur-card-body">
        <div className="otdr-loc-hero">
          <div className={`otdr-loc-fig ${tone}`}>
            <span>On the route</span>
            <b>{km(both.routeKm, 3)} km</b>
            <small>from {loc.fromName} (both ends)</small>
          </div>
          <div className="otdr-loc-fig">
            <span>OTDR distance</span>
            <b>{km(loc.opticalKm, 3)} km</b>
            <small>of fibre from {loc.fromName}</small>
          </div>
          <div className="otdr-loc-fig">
            <span>Accuracy</span>
            <b>±{both.accuracyM} m</b>
            <small>±{loc.accuracyM} m from one end</small>
          </div>
        </div>
        <div className="otdr-flow" aria-label="From optical to route distance">
          <code>{km(loc.opticalKm, 3)} km fibre</code>
          <span>−</span>
          <code>
            {loc.mapping.loops} loop{loc.mapping.loops === 1 ? "" : "s"} · {loc.mapping.loopsM} m
          </code>
          <span>÷</span>
          <code>{(1 + loc.mapping.slackPct / 100).toFixed(4)} slack</code>
          <ArrowRight size={13} aria-hidden="true" />
          <code>{km(loc.routeKm, 3)} km route</code>
        </div>
        <ul className="otdr-facts">
          {loc.nearest && (
            <li>
              <span>Nearest manhole</span>
              <span>
                <b className="aur-mono">{loc.nearest.manhole}</b> · closure {loc.nearest.closureId} · {loc.nearest.distanceM} m {loc.nearest.side}
              </span>
            </li>
          )}
          <li>
            <span>From both ends</span>
            <span>
              {both.fromA.siteName} {km(both.fromA.opticalKm, 3)} km (±{both.fromA.accuracyM} m) · {both.fromB.siteName} {km(both.fromB.opticalKm, 3)} km (±{both.fromB.accuracyM} m)
            </span>
          </li>
          <li>
            <span>Dig permits nearby</span>
            <span>
              {loc.permitsNearby.length ? (
                loc.permitsNearby.slice(0, 3).map((p) => (
                  <span key={p.id} style={{ display: "block" }}>
                    <Construction size={12} aria-hidden="true" /> <b className="aur-mono">{p.id}</b> {p.holder} · {p.distanceM.toLocaleString("en-US")} m
                  </span>
                ))
              ) : (
                <span className="aur-muted">None within 1.5 km</span>
              )}
            </span>
          </li>
          <li>
            <span>Position</span>
            <span>
              <MapPin size={12} aria-hidden="true" /> {both.point[0].toFixed(5)}°N {both.point[1].toFixed(5)}°E
            </span>
          </li>
        </ul>
        <p className="otdr-cause">
          <Sparkles size={15} aria-hidden="true" />
          <span>
            <b>Likely cause.</b> {loc.likelyCause}
          </span>
        </p>
        {data.map && (
          <div className="otdr-loc-map">
            <MapSnippet v={data.map} />
          </div>
        )}
        {open && <div className="otdr-loc-actions">{open}</div>}
      </div>
    </section>
  );
}
