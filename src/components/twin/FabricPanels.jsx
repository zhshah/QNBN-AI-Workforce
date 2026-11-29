// Microsoft Fabric in the live hotel: what the app streams to the Eventhouse (Real-Time Intelligence), what is there
// (90 days of history plus today's live rows), and the history the twin reads back into its cards.
import { useEffect, useState } from "react";
import { Activity, Database, ExternalLink, History, LayoutDashboard, LoaderCircle, Radio, Waves } from "lucide-react";
import { api } from "../../api.js";
import { Spark } from "./FacilityPanels.jsx";

const compact = (n) => (n == null ? "–" : new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 }).format(n));
const whole = (n) => (n == null ? "–" : Math.round(n).toLocaleString("en-US"));
// Readings rounded by size: 1,465 · 65.5 · 4.95 · 0.638.
const nice = (v) => (v == null ? "–" : Math.abs(v) >= 100 ? whole(v) : Math.abs(v) >= 10 ? v.toFixed(1) : Math.abs(v) >= 1 ? v.toFixed(2) : v.toFixed(3));
const ago = (iso) => {
  if (!iso) return "not yet";
  const s = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 1000));
  return s < 60 ? `${s} s ago` : s < 3600 ? `${Math.round(s / 60)} min ago` : `${Math.round(s / 3600)} h ago`;
};
const TABLE_LABEL = { Telemetry: "Sensor readings", PlantState: "Plant state", Detections: "AI detections", MissionEvents: "Mission steps", Missions: "Missions", Conversations: "Conversations", Messages: "Messages", CheckIns: "Check-ins", DailyKpis: "Daily figures", Assets: "Asset registry" };

/** The Fabric status, refreshed every 15 seconds while shown. */
export function useFabricStatus(enabled) {
  const [status, setStatus] = useState(null);
  useEffect(() => {
    if (!enabled) return undefined;
    let stopped = false;
    const load = () => api.fabric().then((s) => !stopped && setStatus(s), () => {});
    load();
    const timer = setInterval(load, 15_000);
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, [enabled]);
  return status;
}

const live = (status) => Boolean(status?.stream?.lastAt && Date.now() - Date.parse(status.stream.lastAt) < 90_000);

/** One line in the facility card: the twin streams to Fabric (opens the Fabric card). */
export function FabricLine({ ctx }) {
  const { config, select } = ctx;
  const status = useFabricStatus(Boolean(config.fabric?.enabled));
  if (!config.fabric?.enabled) return null;
  return (
    <button type="button" className="twin-fabric-line" onClick={() => select({ kind: "fabric" })}>
      <i className={live(status) ? "is-live" : ""} aria-hidden="true" />
      <Waves size={13} aria-hidden="true" />
      <span>
        Streaming to <b>Microsoft Fabric</b> · the hotel's history
        {status?.totals ? ` · ${compact(status.totals.rows)} events, ${status.totals.history?.Days ?? 90} days of history` : ""}
      </span>
    </button>
  );
}

function KpiSpark({ label, values, unit, note, color }) {
  if (!values?.length) return null;
  const last30 = values.slice(-30);
  const avg = last30.reduce((s, v) => s + v, 0) / last30.length;
  return (
    <div className="twin-metric">
      <small>{label}</small>
      <b>
        {avg >= 100 ? whole(avg) : avg.toFixed(1)}
        <span>{unit}</span>
      </b>
      <Spark values={values} color={color} w={150} h={30} />
      {note && <em className="twin-fabric-note">{note}</em>}
    </div>
  );
}

/** The Fabric card: the Eventhouse, the live stream and the hotel's 90 days. */
export function FabricCard({ ctx }) {
  const { config } = ctx;
  const status = useFabricStatus(Boolean(config.fabric?.enabled));
  const [kpis, setKpis] = useState(null);
  useEffect(() => {
    if (config.fabric?.enabled) api.fabricKpis().then(setKpis, () => setKpis(null));
  }, [config.fabric?.enabled]);
  const links = status?.links ?? config.fabric?.links ?? {};
  const stream = status?.stream;
  const totals = status?.totals;
  const perMinute = stream?.since && stream.rows ? stream.rows / Math.max(1, (Date.now() - Date.parse(stream.since)) / 60_000) : null;
  return (
    <>
      <div className="twin-card-head">
        <span className="twin-card-icon" style={{ background: "linear-gradient(135deg,#0f7b6c,#1fb3d6)" }}>
          <Database size={20} aria-hidden="true" />
        </span>
        <span>
          <small>Microsoft Fabric · real-time history</small>
          <b>The hotel's history</b>
        </span>
      </div>
      <div className="twin-line">
        <span className={`twin-chip tone-${live(status) ? "ok" : status?.error ? "warn" : "muted"}`}>{live(status) ? "Streaming live" : status?.error ? "Reconnecting" : "Connecting"}</span>
        <span>{status?.workspace ?? config.fabric?.workspace ?? "Fabric workspace"}</span>
      </div>
      <p className="twin-live">
        <Radio size={13} aria-hidden="true" /> The app records every event as it happens, with no passwords stored; the twin reads the history back from it.
      </p>
      <div className="twin-stats">
        <div className="twin-stat">
          <small>Events recorded</small>
          <b className="twin-gold">{compact(totals?.rows)}</b>
        </div>
        <div className="twin-stat">
          <small>History</small>
          <b>
            {totals?.history?.Days ?? "–"} <span>days + today live</span>
          </b>
        </div>
        <div className="twin-stat">
          <small>Streamed by the app</small>
          <b>
            {whole(stream?.rows)} <span>{perMinute ? `· ${whole(perMinute)}/min` : ""}</span>
          </b>
        </div>
        <div className="twin-stat">
          <small>Last write</small>
          <b>
            {ago(stream?.lastAt)} <span>{stream?.lastMs ? `· ${stream.lastMs} ms` : ""}</span>
          </b>
        </div>
      </div>
      {totals?.tables?.length > 0 && (
        <>
          <h4>
            Records <span>history · live today</span>
          </h4>
          <ul className="twin-fabric-tables">
            {totals.tables.map((t) => (
              <li key={t.Table}>
                <span>{TABLE_LABEL[t.Table] ?? t.Table}</span>
                <b>{compact(t.Rows)}</b>
                <small>{t.Live ? `${whole(t.Live)} live` : ""}</small>
              </li>
            ))}
          </ul>
        </>
      )}
      <h4>
        The hotel's last {kpis?.days ?? totals?.history?.Days ?? 90} days <span>from Microsoft Fabric</span>
      </h4>
      {kpis ? (
        <div className="twin-metrics">
          <KpiSpark label="AI missions a day" values={kpis.series.AiMissions} unit="" color="#d4b06a" note={`${kpis.change.missionsPerDay[0]} → ${kpis.change.missionsPerDay[1]} a day (first vs last 30 days)`} />
          <KpiSpark label="Staff hours returned a day" values={kpis.series.StaffHoursReturned} unit="h" color="#2fd38a" note={`${whole(kpis.totals.staffHours)} h in 90 days`} />
          <KpiSpark label="Self check-ins a day" values={kpis.series.SelfCheckIns} unit="" color="#1fb3d6" note={`${kpis.change.selfCheckInShare[1]}% of arrivals, last 30 days`} />
          <KpiSpark label="Energy a day" values={kpis.series.EnergyKwh} unit="kWh" color="#7d8cff" note={`${kpis.totals.energyMwh} MWh in 90 days`} />
        </div>
      ) : (
        <p className="twin-activity">
          <LoaderCircle size={13} className="spin" aria-hidden="true" /> Reading 90 days of figures from Fabric…
        </p>
      )}
      <div className="twin-fabric-links">
        {links.dashboard && (
          <a className="twin-act" href={links.dashboard} target="_blank" rel="noreferrer">
            <LayoutDashboard size={14} aria-hidden="true" /> Open the live dashboard <ExternalLink size={12} aria-hidden="true" />
          </a>
        )}
        {(links.database || links.eventhouse) && (
          <a className="twin-act is-open" href={links.database ?? links.eventhouse} target="_blank" rel="noreferrer">
            <Database size={14} aria-hidden="true" /> Open in Microsoft Fabric <ExternalLink size={12} aria-hidden="true" />
          </a>
        )}
        {links.queryset && (
          <a className="twin-act is-open" href={links.queryset} target="_blank" rel="noreferrer">
            <Activity size={14} aria-hidden="true" /> Open the saved queries <ExternalLink size={12} aria-hidden="true" />
          </a>
        )}
      </div>
      {status?.error && <p className="twin-error">{status.error}</p>}
    </>
  );
}

/** An asset's last 7 days from Fabric: hourly averages of its readings. */
export function FabricHistory({ assetId, ctx }) {
  const enabled = Boolean(ctx.config.fabric?.enabled);
  const [history, setHistory] = useState(null);
  const [error, setError] = useState(null);
  useEffect(() => {
    if (!enabled) return undefined;
    let stopped = false;
    setHistory(null);
    setError(null);
    api.fabricAsset(assetId).then(
      (h) => !stopped && setHistory(h),
      (err) => !stopped && setError(err.message),
    );
    return () => {
      stopped = true;
    };
  }, [assetId, enabled]);
  if (!enabled) return null;
  return (
    <>
      <h4>
        Last 7 days <span>Microsoft Fabric · hourly</span>
      </h4>
      {error && <p className="twin-error">{error}</p>}
      {!history && !error && (
        <p className="twin-activity">
          <LoaderCircle size={13} className="spin" aria-hidden="true" /> Reading the week from Microsoft Fabric…
        </p>
      )}
      {history && (
        <div className="twin-metrics">
          {history.metrics.slice(0, 4).map((m) => (
            <div key={m.key} className="twin-metric">
              <small>{m.label}</small>
              <b>
                {nice(m.avg)}
                <span>{m.unit} avg</span>
              </b>
              <Spark values={m.points} color="#0f7b6c" w={132} h={26} />
              <em className="twin-fabric-note">
                {nice(m.min)} – {nice(m.max)} {m.unit}
              </em>
            </div>
          ))}
        </div>
      )}
      {history && (
        <p className="twin-live">
          <History size={13} aria-hidden="true" /> {whole(history.rows)} hourly points from {history.source}
        </p>
      )}
    </>
  );
}
