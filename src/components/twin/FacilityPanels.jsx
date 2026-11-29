// Overlays of the live hotel's facility views: asset and prediction cards with live sparklines, the AI facility analyst
// (Azure OpenAI over the live telemetry), the energy panel, and the lists of predictions, assets and people.
import { useState } from "react";
import {
  Activity,
  ArrowUpDown,
  BrainCircuit,
  Building,
  CircleCheck,
  Database,
  Droplets,
  Factory,
  Fan,
  Flame,
  Fuel,
  Gauge,
  HardHat,
  Leaf,
  LoaderCircle,
  PlugZap,
  Refrigerator,
  ScanLine,
  Snowflake,
  Sparkles,
  Sun,
  TriangleAlert,
  UserRound,
  Waves,
  Wifi,
  Wind,
  Wrench,
  Zap,
} from "lucide-react";
import { api } from "../../api.js";
import { FINAL, STATUS } from "../team.js";
import { ASSET_SHORT, ASSET_STATUS, fmt, HEAT_RAMP, headline, INSIGHT_STATE, qar, SEVERITY, sparkPath } from "./facilityModel.js";
import { FabricHistory, FabricLine } from "./FabricPanels.jsx";

export const KIND_ICON = { generator: Zap, diesel: Fuel, chiller: Snowflake, towers: Fan, water: Droplets, lifts: ArrowUpDown, wifi: Wifi, solar: Sun, energy: PlugZap, ev: PlugZap, pool: Waves, kitchen: Refrigerator, air: Wind, fire: Flame };

function Chip({ tone = "muted", children }) {
  return <span className={`twin-chip tone-${tone}`}>{children}</span>;
}

export function Spark({ values, color = "#2f6fb8", w = 120, h = 30, fill = true }) {
  const d = sparkPath(values, w, h);
  if (!d) return <svg width={w} height={h} aria-hidden="true" />;
  return (
    <svg className="twin-spark" width={w} height={h} viewBox={`0 0 ${w} ${h}`} aria-hidden="true">
      {fill && <path d={`${d} L${w - 2},${h} L2,${h} Z`} fill={color} opacity="0.12" />}
      <path d={d} fill="none" stroke={color} strokeWidth="1.8" strokeLinejoin="round" strokeLinecap="round" />
    </svg>
  );
}

function Metric({ m }) {
  const color = m.state === "alert" ? "#e0344f" : m.state === "watch" ? "#e08a1e" : "#2f6fb8";
  return (
    <div className={`twin-metric is-${m.state}`}>
      <small>{m.label}</small>
      <b>
        {fmt(m.value, m.digits)}
        <span>{m.unit}</span>
      </b>
      <Spark values={m.history} color={color} w={132} h={26} />
    </div>
  );
}

/** One of the AI's predictions with its evidence, value and the button that hands it to the agents. */
export function InsightBlock({ insight, ctx, compact = false }) {
  const { team, onOpenWorkflow, select } = ctx;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const sev = SEVERITY[insight.severity];
  const [stateLabel, stateTone] = INSIGHT_STATE[insight.state] ?? ["Open", "warn"];
  const lead = team.agents.find((a) => a.key === insight.agent);
  const act = async () => {
    setBusy(true);
    setError(null);
    try {
      await api.facilityAct(insight.id);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };
  const max = Math.max(...insight.trend.points);
  return (
    <div className={`twin-insight sev-${insight.severity} is-${insight.state}`}>
      <div className="twin-insight-top">
        <Chip tone={sev.tone}>{insight.category}</Chip>
        <Chip tone={stateTone}>{stateLabel}</Chip>
        <span className="twin-insight-conf" title="Model confidence">
          <em>
            <i style={{ width: `${insight.confidence * 100}%` }} />
          </em>
          {Math.round(insight.confidence * 100)}%
        </span>
      </div>
      <button type="button" className="twin-insight-title" onClick={() => select?.({ kind: "insight", id: insight.id })}>
        {insight.title}
      </button>
      {!compact && (
        <p className="twin-recommend">
          <Sparkles size={13} aria-hidden="true" /> {insight.recommendation}
        </p>
      )}
      <div className="twin-insight-value">
        <b>{insight.valueQar ? qar(insight.valueQar) : "Comfort"}</b>
        <span>{insight.valueText}</span>
      </div>
      {insight.mission ? (
        <button type="button" className="twin-act is-open" onClick={() => onOpenWorkflow(insight.mission.id)}>
          <CircleCheck size={14} aria-hidden="true" /> {insight.state === "in_progress" ? `${lead?.name ?? "Agents"} on it · ${insight.mission.statusText}` : `Mission ${insight.mission.id} · ${insight.mission.statusText}`}
        </button>
      ) : (
        <button type="button" className="twin-act" disabled={busy} onClick={act}>
          {busy ? <LoaderCircle size={14} className="spin" aria-hidden="true" /> : <Wrench size={14} aria-hidden="true" />} {insight.action.label}
          <small>{lead?.name ?? "Agent"} leads</small>
        </button>
      )}
      {error && <p className="twin-error">{error}</p>}
      {!compact && (
        <>
          <ul className="twin-evidence">
            {insight.evidence.map((e) => (
              <li key={e}>
                <ScanLine size={12} aria-hidden="true" /> {e}
              </li>
            ))}
          </ul>
          <div className="twin-trend" aria-label={insight.trend.label}>
            <small>
              {insight.trend.label}
              {insight.trend.source && <span className="twin-trend-source"> · daily averages from Microsoft Fabric</span>}
            </small>
            <div className="twin-trend-bars">
              {insight.trend.points.map((p, i) => (
                <span key={i} style={{ height: `${Math.max(8, (p / (max || 1)) * 100)}%`, background: i === insight.trend.points.length - 1 ? sev.color : undefined }} title={`${p} ${insight.trend.unit}`} />
              ))}
            </div>
            <div className="twin-trend-axis">
              <span>7 days ago</span>
              <span>
                now · {insight.trend.points.at(-1)} {insight.trend.unit}
              </span>
            </div>
          </div>
          <p className="twin-predict">
            <TriangleAlert size={13} aria-hidden="true" /> {insight.prediction}
          </p>
        </>
      )}
    </div>
  );
}

export function AssetCard({ asset, ctx }) {
  const { facility } = ctx;
  const Icon = KIND_ICON[asset.kind] ?? Gauge;
  const status = ASSET_STATUS[asset.status] ?? ASSET_STATUS.ok;
  const insights = facility.insights.filter((i) => i.assetId === asset.id);
  return (
    <>
      <div className="twin-card-head">
        <span className="twin-card-icon" style={{ background: status.color }}>
          <Icon size={20} aria-hidden="true" />
        </span>
        <span>
          <small>
            {asset.system} · {asset.zone}
          </small>
          <b>{asset.name}</b>
        </span>
      </div>
      <div className="twin-line">
        <Chip tone={status.tone}>{status.label}</Chip>
        <span>{asset.spec}</span>
      </div>
      <p className="twin-live">
        <Activity size={13} aria-hidden="true" /> {asset.sensors.toLocaleString("en-US")} sensors · live every {Math.round(facility.tickMs / 1000)} s
      </p>
      <Registry registry={facility.registry} />
      {asset.cars && (
        <div className="twin-lifts">
          {asset.cars.map((c) => (
            <span key={c.id}>
              <b>{c.id}</b> {c.floor === 0 ? "Lobby" : `Floor ${c.floor}`} {c.dir === "up" ? "▲" : c.dir === "down" ? "▼" : "•"}
            </span>
          ))}
        </div>
      )}
      {insights.length > 0 && (
        <>
          <h4>
            AI prediction <span>AI on the sensor data</span>
          </h4>
          {insights.map((i) => (
            <InsightBlock key={i.id} insight={i} ctx={ctx} />
          ))}
        </>
      )}
      <h4>
        Live readings <span>last 5 minutes</span>
      </h4>
      <div className="twin-metrics">
        {asset.metrics.map((m) => (
          <Metric key={m.key} m={m} />
        ))}
      </div>
      <FabricHistory assetId={asset.id} ctx={ctx} />
      {insights.length === 0 && (
        <p className="twin-activity">
          <CircleCheck size={13} aria-hidden="true" /> The AI sees nothing unusual: every reading is inside its normal band for this time of day.
        </p>
      )}
    </>
  );
}

export function InsightCard({ insight, ctx }) {
  const asset = ctx.facility.assets.find((a) => a.id === insight.assetId);
  return (
    <>
      <div className="twin-card-head">
        <span className="twin-card-icon" style={{ background: SEVERITY[insight.severity].color }}>
          <BrainCircuit size={20} aria-hidden="true" />
        </span>
        <span>
          <small>AI prediction · {insight.category}</small>
          <b>{asset?.name ?? insight.assetId}</b>
        </span>
      </div>
      <InsightBlock insight={insight} ctx={ctx} />
      {asset && (
        <>
          <h4>
            Live readings <span>{asset.zone}</span>
          </h4>
          <div className="twin-metrics">
            {asset.metrics.slice(0, 4).map((m) => (
              <Metric key={m.key} m={m} />
            ))}
          </div>
        </>
      )}
    </>
  );
}

function HealthBar({ summary }) {
  const parts = [
    ["ok", summary.ok],
    ["opportunity", summary.opportunity ?? 0],
    ["scheduled", summary.scheduled ?? 0],
    ["watch", summary.watch],
    ["alert", summary.alert],
  ].filter(([, n]) => n > 0);
  return (
    <div className="twin-health">
      <div className="twin-health-bar">
        {parts.map(([k, n]) => (
          <i key={k} style={{ flex: n, background: ASSET_STATUS[k].color }} title={`${ASSET_STATUS[k].label}: ${n}`} />
        ))}
      </div>
      <div className="twin-legend">
        {parts.map(([k, n]) => (
          <span key={k}>
            <i style={{ background: ASSET_STATUS[k].color }} /> {n} {ASSET_STATUS[k].label.toLowerCase()}
          </span>
        ))}
      </div>
    </div>
  );
}

/** Where the asset list comes from: the asset registry in Azure SQL, its local copy, or the built-in plant. */
function Registry({ registry }) {
  if (!registry) return null;
  const where = registry.source === "sql" ? "the hotel's asset registry" : registry.source === "cache" ? "a copy of the asset registry" : "built-in plant list";
  return (
    <p className="twin-live">
      <Database size={13} aria-hidden="true" /> {registry.assets} assets from the asset registry: {where}
    </p>
  );
}

/** The facility at a glance: what the sensors cover, their health and the value the AI is protecting. */
export function FacilityCard({ ctx }) {
  const { facility, select } = ctx;
  const s = facility.summary;
  const open = facility.insights.filter((i) => i.state === "open");
  return (
    <>
      <div className="twin-card-head">
        <span className="twin-card-icon" style={{ background: "linear-gradient(135deg,#1fb3d6,#7d8cff)" }}>
          <Factory size={20} aria-hidden="true" />
        </span>
        <span>
          <small>Facility digital twin · sensors + AI</small>
          <b>{s.assets} systems, {facility.sensors.toLocaleString("en-US")} sensors</b>
        </span>
      </div>
      <div className="twin-line">
        <Chip tone={s.alert ? "bad" : s.watch ? "warn" : "ok"}>{s.alert ? `${s.alert} to act on now` : s.watch ? `${s.watch} to watch` : "All healthy"}</Chip>
        <span>{Math.round(facility.readingsPerMinute / 1000)}K readings a minute</span>
      </div>
      <Registry registry={facility.registry} />
      <FabricLine ctx={ctx} />
      <HealthBar summary={s} />
      <div className="twin-stats">
        <div className="twin-stat">
          <small>At stake in open AI warnings</small>
          <b className="twin-gold">{qar(s.atStakeQar)}</b>
        </div>
        <div className="twin-stat">
          {s.capturedQar > 0 ? (
            <>
              <small>At stake in warnings fixed today</small>
              <b>{qar(s.capturedQar)}</b>
            </>
          ) : (
            <>
              <small>AI predictions to act on</small>
              <b>{s.open}</b>
            </>
          )}
        </div>
        <div className="twin-stat">
          <small>Outdoor · cooling load</small>
          <b>
            {facility.weather.outdoorC}°C <span>· {facility.weather.coolingLoad}%</span>
          </b>
        </div>
        <div className="twin-stat">
          <small>Hotel load · solar</small>
          <b>
            {fmt(facility.energy.loadKw)} kW <span>· {fmt(facility.energy.solarKw)} kW</span>
          </b>
        </div>
      </div>
      <h4>
        Predictions to act on <span>{open.length} open</span>
      </h4>
      {open.length ? (
        open.slice(0, 4).map((i) => (
          <button key={i.id} type="button" className={`twin-pred sev-${i.severity}`} onClick={() => select({ kind: "insight", id: i.id })}>
            <i />
            <span>
              <b>{i.title}</b>
              <small>
                {ASSET_SHORT[i.assetId]} · {i.valueQar ? qar(i.valueQar) : "comfort"} · {Math.round(i.confidence * 100)}% confidence
              </small>
            </span>
          </button>
        ))
      ) : (
        <p className="twin-activity">Nothing open: every prediction is with the agents or resolved.</p>
      )}
    </>
  );
}

/** The twin's AI core: how raw readings become predictions and missions. */
export function AICard({ ctx }) {
  const { facility, workflows, config } = ctx;
  const missions = workflows.filter((w) => w.type === "facility_maintenance");
  const steps = [
    [Activity, "Sense", `${facility.sensors.toLocaleString("en-US")} IoT sensors stream every ${Math.round(facility.tickMs / 1000)} s${config.fabric?.enabled ? ", into Microsoft Fabric" : ""}`],
    [BrainCircuit, "Predict", `${facility.insights.length} predictions from trends, physics and ${config.fabric?.enabled ? "90 days of history in Microsoft Fabric" : "history"}`],
    [Sparkles, "Explain", "The AI writes the briefing and the business case"],
    [Wrench, "Act", `${missions.length} mission${missions.length === 1 ? "" : "s"}: work orders, orders, calls`],
    [CircleCheck, "Verify", "The sensors confirm the effect in the twin"],
  ];
  return (
    <>
      <div className="twin-card-head">
        <span className="twin-card-icon" style={{ background: "linear-gradient(135deg,#7d8cff,#1fb3d6)" }}>
          <BrainCircuit size={20} aria-hidden="true" />
        </span>
        <span>
          <small>AI · digital twin brain</small>
          <b>From raw data to action</b>
        </span>
      </div>
      <ol className="twin-pipeline">
        {steps.map(([Icon, label, text]) => (
          <li key={label}>
            <span>
              <Icon size={15} aria-hidden="true" />
            </span>
            <b>{label}</b>
            <small>{text}</small>
          </li>
        ))}
      </ol>
      <div className="twin-stats">
        <div className="twin-stat">
          <small>Readings analysed a minute</small>
          <b>{fmt(facility.readingsPerMinute)}</b>
        </div>
        <div className="twin-stat">
          <small>At stake in the AI warnings</small>
          <b className="twin-gold">{qar(facility.summary.atStakeQar + facility.summary.capturedQar)}</b>
        </div>
      </div>
    </>
  );
}

export function PersonCard({ contactKey, ctx }) {
  const { team, workflows, onOpenWorkflow } = ctx;
  const c = team.contacts.find((x) => x.key === contactKey);
  if (!c) return null;
  const involved = workflows.filter((w) => w.calls?.some((call) => call.contact === contactKey));
  const live = involved.find((w) => !FINAL.has(w.status));
  return (
    <>
      <div className="twin-card-head">
        <span className="twin-card-icon" style={{ background: "#ff8a2b" }}>
          {c.department === "Engineering" ? <HardHat size={20} aria-hidden="true" /> : <UserRound size={20} aria-hidden="true" />}
        </span>
        <span>
          <small>{c.department ?? c.organisation} · on duty</small>
          <b>{c.name}</b>
        </span>
      </div>
      <div className="twin-line">
        <Chip tone={live ? "warn" : "ok"}>{live ? "On a mission" : "Available"}</Chip>
        <span>{c.role}</span>
      </div>
      <p className="twin-activity">
        {c.department === "Engineering"
          ? "On rounds between engineering and the central plant. The Operations agent phones him to schedule the jobs the AI predicts."
          : c.department === "IT"
            ? "Watching the network. The IT agent escalates to him by phone when automation cannot fix it."
            : "Walking the floors with the linen cart; rooms that check out today appear on her list."}
      </p>
      <div className="twin-stats">
        <div className="twin-stat">
          <small>Agent calls today</small>
          <b>{involved.reduce((n, w) => n + w.calls.filter((call) => call.contact === contactKey && call.status === "done").length, 0)}</b>
        </div>
        <div className="twin-stat">
          <small>Missions</small>
          <b>{involved.length}</b>
        </div>
      </div>
      {involved.slice(0, 3).map((w) => (
        <button key={w.id} type="button" className="twin-mission" onClick={() => onOpenWorkflow(w.id)}>
          <span className="twin-mission-top">
            <b>{w.title}</b>
            <Chip tone={(STATUS[w.status] ?? [])[1] ?? "info"}>{(STATUS[w.status] ?? [w.status])[0]}</Chip>
          </span>
          <span className="twin-mission-meta">{w.statusText}</span>
        </button>
      ))}
    </>
  );
}

export function EnergyCard({ ctx }) {
  const { facility, rooms } = ctx;
  const e = facility.energy;
  const vacant = rooms.filter((r) => r.status === "vacant").length;
  const share = e.loadKw ? Math.round((e.solarKw / e.loadKw) * 1000) / 10 : 0;
  return (
    <>
      <div className="twin-card-head">
        <span className="twin-card-icon" style={{ background: "linear-gradient(135deg,#ffd23f,#ff8a2b)" }}>
          <Zap size={20} aria-hidden="true" />
        </span>
        <span>
          <small>Energy · live from 24 sub-meters</small>
          <b>{fmt(e.loadKw)} kW right now</b>
        </span>
      </div>
      <div className="twin-sources">
        <i style={{ flex: e.solarKw, background: "#2fd38a" }} title="Solar" />
        <i style={{ flex: e.gridKw, background: "#1fb3d6" }} title="Grid" />
      </div>
      <div className="twin-legend">
        <span>
          <i style={{ background: "#2fd38a" }} /> Solar {fmt(e.solarKw)} kW ({share}%)
        </span>
        <span>
          <i style={{ background: "#1fb3d6" }} /> Grid {fmt(e.gridKw)} kW
        </span>
        <span>
          <i style={{ background: "#7d8cff" }} /> Cooling plant {fmt(e.chillerKw)} kW
        </span>
      </div>
      <div className="twin-stats">
        <div className="twin-stat">
          <small>Energy today</small>
          <b>{fmt(e.todayKwh)} kWh</b>
        </div>
        <div className="twin-stat">
          <small>Cost today</small>
          <b>{qar(e.costTodayQar)}</b>
        </div>
        <div className="twin-stat">
          <small>Solar today</small>
          <b className="twin-gold">{fmt(e.solarTodayKwh)} kWh</b>
        </div>
        <div className="twin-stat">
          <small>CO₂ avoided today</small>
          <b>{fmt(e.co2AvoidedKg)} kg</b>
        </div>
      </div>
      <h4>
        Windows: cooling per room <span>{vacant} vacant rooms set back</span>
      </h4>
      <div className="twin-ramp" style={{ background: `linear-gradient(90deg, ${HEAT_RAMP.join(",")})` }} />
      <div className="twin-trend-axis">
        <span>Set back (vacant)</span>
        <span>Full cooling (occupied, sunny face)</span>
      </div>
      <p className="twin-activity">
        <Leaf size={13} aria-hidden="true" /> The AI sets vacant rooms back to 26 °C and pre-cools them 40 minutes before check-in: about {fmt(vacant * 6.5)} kWh saved today.
      </p>
    </>
  );
}

const RISK = { low: ["Low risk", "ok"], medium: ["Medium risk", "warn"], high: ["High risk", "bad"] };

/** The AI facility analyst: Azure OpenAI reads the live telemetry and the predictions and briefs the managers. */
export function Analyst({ ctx }) {
  const { facility, config, select } = ctx;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const b = facility.briefing;
  const ask = async () => {
    setBusy(true);
    setError(null);
    try {
      await api.facilityBriefing();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="twin-analyst" aria-label="AI facility analyst">
      <header>
        <BrainCircuit size={17} aria-hidden="true" />
        <b>AI facility analyst</b>
        <span>{b ? `${b.clock} · written in ${b.seconds}s` : "Briefing on request"}</span>
        <button type="button" className="twin-ask" disabled={busy} onClick={ask}>
          {busy ? <LoaderCircle size={14} className="spin" aria-hidden="true" /> : <Sparkles size={14} aria-hidden="true" />} {busy ? "Analysing…" : b ? "Analyse again" : "Analyse the hotel now"}
        </button>
      </header>
      {busy && (
        <div className="twin-thinking">
          <ScanLine size={15} aria-hidden="true" /> Reading {facility.sensors.toLocaleString("en-US")} sensors, {facility.insights.length} predictions and the energy curve…
          <i />
        </div>
      )}
      {error && <p className="twin-error">{error}</p>}
      {!busy && !b && !error && (
        <p className="twin-analyst-empty">
          One click sends the live readings of every system and the AI's predictions to the AI analyst, which writes the briefing a chief engineer would give the general manager: risks, priorities, savings and the next 24 hours.
        </p>
      )}
      {b && !busy && (
        <div className="twin-brief">
          <div className="twin-brief-main">
            <div className="twin-brief-head">
              <Chip tone={RISK[b.risk][1]}>{RISK[b.risk][0]}</Chip>
              <b>{b.headline}</b>
            </div>
            <p>{b.summary}</p>
            {b.insight && (
              <p className="twin-brief-insight">
                <Sparkles size={12} aria-hidden="true" /> {b.insight}
              </p>
            )}
            <p className="twin-brief-outlook">
              <Building size={12} aria-hidden="true" /> Next 24 h: {b.outlook}
            </p>
            {b.grounding && (
              <p className="twin-brief-grounding">
                <Database size={12} aria-hidden="true" /> Compared with {b.grounding.days ?? 90} days of history: {b.grounding.rows ? `${new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 }).format(b.grounding.rows)} rows in ` : ""}
                {b.grounding.source}
              </p>
            )}
          </div>
          <ol className="twin-brief-priorities">
            {b.priorities.map((p, i) => (
              <li key={p.title}>
                <button type="button" onClick={() => p.detection && select({ kind: "insight", id: p.detection })} disabled={!p.detection}>
                  <span>{i + 1}</span>
                  <b>{p.title}</b>
                  <small>
                    {p.when}
                    {p.valueQar ? ` · ${qar(p.valueQar)}` : ""}
                  </small>
                  <em>{p.action}</em>
                </button>
              </li>
            ))}
          </ol>
        </div>
      )}
    </section>
  );
}

export function EnergyPanel({ ctx }) {
  const { facility } = ctx;
  const e = facility.energy;
  const assets = Object.fromEntries(facility.assets.map((a) => [a.id, a]));
  const series = [
    ["Hotel load", assets.energy?.metrics[0], "#1fb3d6"],
    ["Solar", assets.solar?.metrics[0], "#2fd38a"],
    ["Cooling plant", assets.energy?.metrics[2], "#7d8cff"],
    ["EV charging", assets.ev?.metrics[0], "#ffad33"],
  ];
  return (
    <section className="twin-analyst twin-energy" aria-label="Energy">
      <header>
        <Zap size={17} aria-hidden="true" />
        <b>Energy flows · live</b>
        <span>
          {qar(e.costTodayQar)} today · {fmt(e.co2TodayKg)} kg CO₂ from the grid
        </span>
      </header>
      <div className="twin-energy-grid">
        {series.map(([label, m, color]) =>
          m ? (
            <div key={label} className="twin-metric">
              <small>{label}</small>
              <b>
                {fmt(m.value, m.digits)}
                <span>{m.unit}</span>
              </b>
              <Spark values={m.history} color={color} w={150} h={30} />
            </div>
          ) : null,
        )}
      </div>
    </section>
  );
}

const PRED_ORDER = { open: 0, in_progress: 1, scheduled: 2, resolved: 3 };

export function FacilityLists({ tab, onTab, ctx }) {
  const { facility, select, selection, team } = ctx;
  const insights = [...facility.insights].sort((a, b) => PRED_ORDER[a.state] - PRED_ORDER[b.state]);
  const people = team.contacts.filter((c) => ["duty_engineer", "it_oncall", "housekeeping_supervisor", "staff_maria", "staff_joseph", "front_office_manager"].includes(c.key));
  const tabs = [
    ["predictions", "Predictions", insights.filter((i) => i.state === "open").length],
    ["assets", "Assets", facility.assets.length],
    ["people", "On duty", people.length],
  ];
  const current = tabs.some(([id]) => id === tab) ? tab : "predictions";
  return (
    <section className="twin-lists" aria-label="Facility lists">
      <div className="twin-tabs" role="tablist">
        {tabs.map(([id, label, count]) => (
          <button key={id} type="button" role="tab" aria-selected={current === id} onClick={() => onTab(id)}>
            {label} <span>{count}</span>
          </button>
        ))}
      </div>
      <ol className="twin-rows">
        {current === "predictions" &&
          insights.map((i) => (
            <li key={i.id}>
              <button type="button" className={selection.kind === "insight" && selection.id === i.id ? "is-selected" : ""} onClick={() => select({ kind: "insight", id: i.id })}>
                <i style={{ background: i.state === "open" ? SEVERITY[i.severity].color : i.state === "resolved" ? "#2fd38a" : "#7d8cff" }} />
                <b>{i.valueQar ? `${Math.round(i.valueQar / 1000)}K` : "—"}</b>
                <span>{i.title}</span>
                <Chip tone={(INSIGHT_STATE[i.state] ?? [])[1]}>{(INSIGHT_STATE[i.state] ?? [i.state])[0]}</Chip>
              </button>
            </li>
          ))}
        {current === "assets" &&
          facility.assets.map((a) => {
            const Icon = KIND_ICON[a.kind] ?? Gauge;
            return (
              <li key={a.id}>
                <button type="button" className={selection.kind === "asset" && selection.id === a.id ? "is-selected" : ""} onClick={() => select({ kind: "asset", id: a.id })}>
                  <i style={{ background: ASSET_STATUS[a.status].color }} />
                  <b className="twin-row-icon">
                    <Icon size={14} aria-hidden="true" />
                  </b>
                  <span>
                    {a.name} · {headline(a)}
                  </span>
                  <Chip tone={ASSET_STATUS[a.status].tone}>{ASSET_STATUS[a.status].label}</Chip>
                </button>
              </li>
            );
          })}
        {current === "people" &&
          people.map((c) => (
            <li key={c.key}>
              <button type="button" className={selection.kind === "person" && selection.id === c.key ? "is-selected" : ""} onClick={() => select({ kind: "person", id: c.key })}>
                <i style={{ background: "#ff8a2b" }} />
                <b className="twin-row-icon">{c.department === "Engineering" ? <HardHat size={14} aria-hidden="true" /> : <UserRound size={14} aria-hidden="true" />}</b>
                <span>
                  {c.name} · {c.role}
                </span>
                <Chip tone="ok">On duty</Chip>
              </button>
            </li>
          ))}
      </ol>
    </section>
  );
}
