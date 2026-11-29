// The 3D Digital Twin of the Telecommunications edition: QNBN's West Bay core exchange and the district it serves, live
// (Operations, Network X-ray, Central office, IoT & predictive) and ahead (Foresight's time machine), with a sandbox to rehearse a
// what-if before anyone acts: the agents' options simulated and costed side by side, then run live with one click.
import { useEffect, useMemo, useRef, useState } from "react";
import { Canvas } from "@react-three/fiber";
import { Activity, AlertTriangle, Antenna, Bot, Box, Building2, Cable, CircleGauge, Clapperboard, CloudSun, Cpu, Drone, Fan, FlaskConical, Fuel, Gauge, HardHat, History, Home, Layers, Leaf, LoaderCircle, Minus, Network, Play, Plus, PlugZap, Radar, RotateCcw, RotateCw, ScanLine, Server, ShieldCheck, SolarPanel, Sparkles, Thermometer, TimerReset, TrendingUp, Undo2, Users, X, Zap } from "lucide-react";
import { api } from "../../api.js";
import { useThemeMode } from "../../branding.jsx";
import { can, useAccess } from "../access/accessStore.js";
import Avatar, { agentLook } from "../Avatar.jsx";
import { agentDisplay } from "../agentIdentity.js";
import { TELECOM_TWIN_DISPLAY } from "../displays/defaults.js";
import { useDisplay, useRemembered } from "../displays/useDisplay.js";
import { focusLiveOps } from "../network/focus.js";
import { FINAL } from "../team.js";
import { agentStates, relayOf } from "../twin/model.js";
import { BUILDINGS, EXCHANGE, heatColor, HOME, STATE, STATIONS, stationPosition } from "./layout.js";
import BusinessScene, { entityPosition } from "./BusinessScene.jsx";
import { Actions, Bar, Head, Kpi, Stat } from "./twinKit.jsx";
import { CabinetCard, CellCard, CrewCard, DroneCard, EnergyCard, IotCard } from "./FieldCards.jsx";
import { PdmFor } from "./Pdm.jsx";
import "./btwin.css";

const QUALITY_KEY = "btwin.quality";
const RECENT_MS = 90_000;
const LENSES = [
  { id: "ops", label: "Operations", icon: Building2, hint: "Clients, the exchange, crews, people and AI agents at work" },
  { id: "xray", label: "Network X-ray", icon: ScanLine, hint: "See through the streets: trunks, closures and live traffic" },
  { id: "plant", label: "Central office", icon: Zap, hint: "Open the West Bay central office: racks by temperature, cooling, UPS, generators and fuel" },
  { id: "iot", label: "IoT & predictive", icon: Cpu, hint: "Every sensor in the district, live (cabinets, small cells, fibre sensing, the substation, solar and the fleet), and what the AI predicts will fail, days ahead" },
  { id: "foresight", label: "Foresight", icon: Sparkles, hint: "The next 72 hours: the twin's forecast, predictions and the time machine" },
];

export const qar = (n) => `QAR ${Math.round(n ?? 0).toLocaleString("en-US")}`;
export const qarShort = (n) => (Math.abs(n ?? 0) >= 1e6 ? `QAR ${(n / 1e6).toFixed(1)}M` : Math.abs(n ?? 0) >= 1e3 ? `QAR ${Math.round(n / 1e3)}k` : qar(n));
const num = (n, d = 0) => (n == null ? "—" : Number(n).toLocaleString("en-US", { maximumFractionDigits: d, minimumFractionDigits: d }));
const hhmm = (iso) => new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Qatar", hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(iso));
const when = (iso) => {
  const d = new Date(iso);
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Qatar" }).format(new Date());
  const day = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Qatar" }).format(d);
  const tomorrow = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Qatar" }).format(new Date(Date.now() + 86_400_000));
  return `${day === today ? "Today" : day === tomorrow ? "Tomorrow" : new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Qatar", weekday: "short" }).format(d)} ${hhmm(iso)}`;
};
const minutes = (m) => (m == null ? "—" : m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, "0")}`);
const SEVERITY = { critical: "down", warning: "warn", watch: "watch", info: "info" };

/** The AI Orchestrator, opened on a new request already written (the console's hand-over between pages). */
export function askOrchestrator(text, onAsk) {
  sessionStorage.setItem("orc.prefill", JSON.stringify({ text }));
  sessionStorage.removeItem("orc.thread");
  onAsk?.();
}

// ---------- the context cards ----------

function SiteCard({ v, ctx }) {
  const b = v.business;
  const ex = v.exchange;
  const working = Object.values(ctx.states).filter((s) => s.state !== "idle").length;
  return (
    <>
      <Head icon={Server} kicker={`Core network · ${v.site.id}`} title="West Bay central office" tone={ex.power.outage ? "down" : v.alarms.length ? "warn" : "ok"}>
        <em>{v.site.detail}</em>
      </Head>
      <div className="bt-stats">
        <Stat label="Services through it" value={num(b.services)} sub={`${num(b.critical)} critical · ${num(b.protected)} protected`} />
        <Stat label="Revenue a month" value={qarShort(b.mrcQar)} sub={`${b.clients} clients`} />
        <Stat label="Equipment hall" value={`${num(ex.hall.tempC, 1)} °C`} tone={ex.hall.tempC >= 27 ? "warn" : "ok"} sub={`Cooling margin ${num(ex.hall.marginPct)}%`} />
        <Stat label="Generator fuel" value={`${num(ex.power.autonomyH)} h`} tone={ex.power.autonomyH < ex.power.policyH ? "warn" : "ok"} sub={`Policy ${ex.power.policyH} h · tank ${num(ex.power.fuelPct)}%`} />
      </div>
      {v.alarms.length > 0 && (
        <ul className="bt-alarms">
          {v.alarms.map((a) => (
            <li key={a.key} className={`tone-${a.severity === "critical" ? "down" : "warn"}`}>
              <AlertTriangle size={13} aria-hidden="true" /> {a.text}
            </li>
          ))}
        </ul>
      )}
      <h4>
        Clients on this exchange <span>by revenue</span>
      </h4>
      <ul className="bt-rank">
        {b.topClients.slice(0, 6).map((c) => (
          <li key={c.id}>
            <span>
              <b>{c.short}</b>
              <small>
                {c.services} services{c.critical ? ` · ${c.critical} critical` : ""}
              </small>
            </span>
            <Bar value={c.mrcQar} max={b.topClients[0].mrcQar} tone="info" />
            <em>{qarShort(c.mrcQar)}</em>
          </li>
        ))}
      </ul>
      <p className="bt-note">
        <Bot size={13} aria-hidden="true" /> {working ? `${working} AI agent${working === 1 ? "" : "s"} at work now.` : "Every AI agent is ready; the twin watches the plant and the trunks every 5 seconds."}
      </p>
      <Actions>
        {ctx.offers("cooling") && (
          <button type="button" className="bt-btn is-primary" onClick={() => ctx.openWhatIf("cooling")}>
            <FlaskConical size={14} aria-hidden="true" /> Simulate before you act
          </button>
        )}
        <button type="button" className="bt-btn" onClick={() => ctx.setOpen(!ctx.open)}>
          <Layers size={14} aria-hidden="true" /> {ctx.open ? "Close the exchange" : "Open the exchange"}
        </button>
      </Actions>
    </>
  );
}

function BuildingCard({ b, entity, ctx }) {
  const tone = b.health === "down" ? "down" : b.health === "watch" ? "warn" : "ok";
  const venue = b.id === "B-DECC";
  return (
    <>
      <Head icon={venue ? Radar : Building2} kicker={b.clientNames.join(" · ")} title={b.name} tone={tone}>
        <em>{b.note}</em>
      </Head>
      <div className="bt-stats">
        <Stat label="Services" value={num(b.services)} sub={`${b.critical} critical · ${b.protected} protected`} />
        <Stat label="Revenue a month" value={qarShort(b.mrcQar)} />
        <Stat label="Health" value={b.health === "ok" ? "Healthy" : b.health === "watch" ? "Watch" : "Down"} tone={tone} sub={b.openTickets ? `${b.openTickets} open ticket${b.openTickets === 1 ? "" : "s"}` : "No open tickets"} />
        {venue ? <Stat label="Venue traffic" value={`${num(ctx.view.mwc.gbps)} Gbps`} tone={ctx.view.mwc.utilPct >= 80 ? "warn" : "ok"} sub={`${ctx.view.mwc.utilPct}% of ${ctx.view.mwc.capacityGbps} Gbps · ${ctx.view.mwc.showDay ?? "no show today"}`} /> : <Stat label="Products" value={Object.keys(b.products ?? {}).length} sub={Object.entries(b.products ?? {}).map(([k, n]) => `${k} ${n}`).join(" · ")} />}
      </div>
      {venue && (
        <p className="bt-note">
          <Cable size={13} aria-hidden="true" /> Two diverse feeds: A from West Bay CO ({ctx.view.mwc.feeds.A ? "up" : "cut"}), B from Msheireb CO ({ctx.view.mwc.feeds.B ? "up" : "cut"}); {ctx.view.mwc.wavelengths} x 100G lit.
        </p>
      )}
      {entity?.contact && (
        <p className="bt-note">
          <Users size={13} aria-hidden="true" /> {entity.contact.name}, {entity.contact.role}
        </p>
      )}
      {entity?.serviceList?.items?.length > 0 && (
        <>
          <h4>
            Services <span>{entity.serviceList.total}</span>
          </h4>
          <ul className="bt-list">
            {entity.serviceList.items.slice(0, 6).map((s) => (
              <li key={s.id}>
                <b>{s.id}</b>
                <small>
                  {s.product}
                  {s.bandwidth ? ` · ${s.bandwidth}` : ""} · {s.criticality}
                  {s.protected ? " · protected" : ""}
                </small>
                <em>{qarShort(s.mrc)}</em>
              </li>
            ))}
          </ul>
        </>
      )}
      <Actions>
        {venue && ctx.offers("surge") && (
          <button type="button" className="bt-btn is-primary" onClick={() => ctx.openWhatIf("surge", "B-DECC")}>
            <FlaskConical size={14} aria-hidden="true" /> Rehearse the keynote surge
          </button>
        )}
        <button type="button" className="bt-btn" onClick={() => askOrchestrator(`What does ${b.clientNames[0]} have on West Bay CO, what is at risk this week, and what should we do about it?`, ctx.onAsk)}>
          <Sparkles size={14} aria-hidden="true" /> Ask the AI Orchestrator
        </button>
      </Actions>
    </>
  );
}

function TrunkCard({ t, entity, ctx }) {
  const tone = t.status === "cut" ? "down" : t.status === "ok" ? "ok" : "warn";
  return (
    <>
      <Head icon={Cable} kicker={`${t.tier ?? "trunk"} · ${t.fibres} fibres · ${num(t.lengthKm, 1)} km`} title={`${t.id} → ${t.toward}`} tone={tone}>
        <em>{t.name}</em>
      </Head>
      <div className="bt-stats">
        <Stat label="State" value={t.status === "ok" ? "In service" : t.status.replace("_", " ")} tone={tone} sub={t.faultKm != null ? `Fault at ${t.faultKm} km` : null} />
        <Stat label="Traffic" value={`${num(t.traffic)}%`} sub={`${num(t.lit)} of ${t.fibres} fibres lit`} />
        <Stat label="Circuits" value={num(t.circuits)} sub={`${t.critical} critical`} />
        <Stat label="Fibre sensing" value={`${num(t.lossDbPerKm, 3)} dB/km`} tone={t.lossDbPerKm > 0.32 ? "warn" : "ok"} sub={`DAS ${num(t.das, 1)} (quiet under 25)`} />
      </div>
      {entity?.permits?.length > 0 && (
        <>
          <h4>Dig permits along it</h4>
          <ul className="bt-list">
            {entity.permits.map((p) => (
              <li key={p.id}>
                <b>{p.id}</b>
                <small>
                  {p.holder}
                  {p.km != null ? ` · ${p.km} km` : ""}
                </small>
                <em>{p.state}</em>
              </li>
            ))}
          </ul>
        </>
      )}
      {entity?.serviceList?.total > 0 && (
        <p className="bt-note">
          <Network size={13} aria-hidden="true" /> {entity.serviceList.total} QNBN services ride or protect on this cable.
        </p>
      )}
      <Actions>
        {t.id !== "MS-DECC-01" && ctx.offers("cut") && (
          <button type="button" className="bt-btn is-primary" onClick={() => ctx.openWhatIf("cut", t.id)}>
            <FlaskConical size={14} aria-hidden="true" /> Rehearse a cut here
          </button>
        )}
        <button type="button" className="bt-btn" onClick={() => (focusLiveOps(`segment:${t.id}`), ctx.onOpenView?.("network"))}>
          <Radar size={14} aria-hidden="true" /> Open in Live Operations
        </button>
      </Actions>
    </>
  );
}

function RackCard({ r, ctx }) {
  const tone = r.status === "critical" ? "down" : r.status === "ok" ? "ok" : "warn";
  return (
    <>
      <Head icon={Server} kicker={`Equipment hall · row ${r.row}`} title={`Rack ${r.id}`} tone={tone}>
        <em>{r.label}</em>
      </Head>
      <div className="bt-stats">
        {r.inletC != null && <Stat label="Inlet air" value={`${num(r.inletC, 1)} °C`} tone={r.inletC >= 27 ? "warn" : "ok"} sub="Recommended up to 27 °C" />}
        {r.kw > 0 && <Stat label="Power" value={`${num(r.kw, 2)} kW`} />}
        <Stat label={r.unit} value={`${num(r.used)} / ${num(r.ports)}`} sub={`${r.utilPct}% used`} tone={r.utilPct > 92 ? "warn" : "ok"} />
        {r.degree && <Stat label="Degree" value={r.degree} sub="Core ring hub" />}
      </div>
      {r.alarms.length > 0 && (
        <ul className="bt-alarms">
          {r.alarms.map((a) => (
            <li key={a.text} className={`tone-${a.severity === "critical" ? "down" : "warn"}`}>
              <AlertTriangle size={13} aria-hidden="true" /> {a.text}
            </li>
          ))}
        </ul>
      )}
      <Actions>
        {ctx.offers("cooling") && (
          <button type="button" className="bt-btn" onClick={() => ctx.openWhatIf("cooling", r.index < 4 ? "CRAC-2" : "CRAC-3")}>
            <FlaskConical size={14} aria-hidden="true" /> What if its cooling unit trips?
          </button>
        )}
      </Actions>
    </>
  );
}

function CageCard({ c, entity }) {
  return (
    <>
      <Head icon={Box} kicker="Meet-me room" title={`${c.name} cage`} tone="ok">
        <em>Where {c.short} meets QNBN: cross-connects and core links</em>
      </Head>
      <div className="bt-stats">
        <Stat label="Cross-connects" value={num(c.crossConnects)} />
        <Stat label="Core links (CO-CO)" value={num(c.coreLinks)} />
        <Stat label="Colocated racks" value={num(c.colo)} sub={`${num(c.kw, 1)} kW`} />
        <Stat label="Revenue a month" value={qarShort(c.mrcQar)} />
      </div>
      {entity?.serviceList?.items?.length > 0 && (
        <ul className="bt-list">
          {entity.serviceList.items.slice(0, 6).map((s) => (
            <li key={s.id}>
              <b>{s.id}</b>
              <small>{s.product}</small>
              <em>{qarShort(s.mrc)}</em>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

function CracCard({ c, v, ctx }) {
  const tone = c.state === "failed" ? "down" : c.state === "standby" ? "info" : "ok";
  return (
    <>
      <Head icon={Fan} kicker={`Cooling · ${c.side} side of the hall`} title={c.id} tone={tone}>
        <em>{c.duty ? "Duty unit" : "Standby unit (N+1)"} · {num(c.capacityKw, 1)} kW of cooling at today's outside temperature</em>
      </Head>
      <div className="bt-stats">
        <Stat label="State" value={c.state} tone={tone} />
        <Stat label="Hall" value={`${num(v.exchange.hall.tempC, 1)} °C`} sub={`Margin ${num(v.exchange.hall.marginPct)}%`} />
        <Stat label="Heat load" value={`${num(v.exchange.hall.heatKw)} kW`} sub={`of ${num(v.exchange.hall.capacityKw)} kW running`} />
      </div>
      <PdmFor v={v} entity={{ kind: "crac", id: c.id }} ctx={ctx} />
      <Actions>
        {c.duty && ctx.offers("cooling") && (
          <button type="button" className="bt-btn is-primary" onClick={() => ctx.openWhatIf("cooling", c.id)}>
            <FlaskConical size={14} aria-hidden="true" /> Rehearse {c.id} tripping
          </button>
        )}
      </Actions>
    </>
  );
}

function PlantCard({ v, ctx }) {
  const p = v.exchange.power;
  const e = v.exchange.energy;
  const w = v.weather;
  return (
    <>
      <Head icon={Zap} kicker="Power, cooling and energy" title="West Bay CO plant" tone={p.outage ? "down" : !p.mainsOn ? "warn" : "ok"}>
        <em>
          {w.temperatureC} °C outside, {w.phrase} · {w.source === "azure-maps" ? "Azure Maps weather" : "Doha's climate (Azure Maps not reached)"}
        </em>
      </Head>
      <ol className="bt-chain">
        <li className={p.mainsOn ? "is-ok" : "is-down"}>
          <b>Kahramaa 11 kV</b>
          <small>{p.mainsOn ? "On" : "Lost"}</small>
        </li>
        <li className={p.mainsOn || p.gens === "running" ? "is-ok" : "is-warn"}>
          <b>UPS A + B</b>
          <small>{p.mainsOn || p.gens === "running" ? "Online" : `Battery ${num(p.batteryPct)}%`}</small>
        </li>
        <li className={p.gens === "failed" ? "is-down" : p.gens === "running" ? "is-warn" : "is-ok"}>
          <b>Generators</b>
          <small>{p.genTest ? "Weekly test" : p.gens}</small>
        </li>
        <li className={p.autonomyH < p.policyH ? "is-warn" : "is-ok"}>
          <b>Fuel</b>
          <small>
            {num(p.fuelL)} L · {num(p.autonomyH)} h
          </small>
        </li>
      </ol>
      <div className="bt-stats">
        <Stat label="IT load" value={`${num(e.itKw)} kW`} sub={`Total ${num(e.totalKw)} kW`} />
        <Stat label="PUE" value={num(e.pue, 2)} sub={`Cooling ${num(e.coolingElecKw)} kW`} />
        <Stat label="Energy today" value={`${num(e.todayKwh)} kWh`} sub={`${qar(e.costTodayQar)} · ${num(e.co2TodayKg)} kg CO₂`} />
        <Stat label="Battery" value={`${num(p.batteryPct)}%`} sub={`${num(p.batteryMin)} min at this load`} />
      </div>
      <PdmFor v={v} entity={{ kind: "plant" }} ctx={ctx} />
      <Actions>
        {ctx.offers("power") && (
          <button type="button" className="bt-btn is-primary" onClick={() => ctx.openWhatIf("power")}>
            <FlaskConical size={14} aria-hidden="true" /> Rehearse a mains failure
          </button>
        )}
        {ctx.offers("cooling") && (
          <button type="button" className="bt-btn" onClick={() => ctx.openWhatIf("cooling")}>
            <Thermometer size={14} aria-hidden="true" /> Rehearse a cooling trip
          </button>
        )}
      </Actions>
    </>
  );
}

function AgentCard({ agent, state }) {
  const d = agentDisplay(agent);
  return (
    <>
      <div className="bt-head">
        <span className="bt-head-face">
          <Avatar look={agentLook(agent)} />
        </span>
        <span>
          <small>{STATIONS[agent.key]?.at === "noc" ? "NOC floor" : STATIONS[agent.key]?.at ?? "AI agent"}</small>
          <b>{d.name}</b>
          <em>{d.title}</em>
        </span>
      </div>
      <p className="bt-note">
        <Bot size={13} aria-hidden="true" /> {state?.state !== "idle" ? state?.task : agent.summary ?? "Ready"}
      </p>
    </>
  );
}

function PersonCard({ p }) {
  return (
    <>
      <Head icon={Users} kicker={p.organisation ?? "QNBN"} title={p.name} tone="info">
        <em>{p.role}</em>
      </Head>
      <p className="bt-note">{p.doing}</p>
    </>
  );
}

// ---------- simulate before you act ----------

const OPTION_COLORS = ["#46d7ff", "#38d39f", "#b48cff", "#f5b942"];
// The panels' chart colours, deeper on the light theme so they read on white.
const ON_LIGHT = { "#46d7ff": "#0284c7", "#38d39f": "#059669", "#b48cff": "#7c3aed", "#f5b942": "#d97706", "#ff5a6a": "#dc2626" };
function useInk() {
  const light = useThemeMode() === "light";
  return (color) => (light && Object.hasOwn(ON_LIGHT, color) ? ON_LIGHT[color] : color);
}
const SCENARIO_ICON = { cooling: Thermometer, power: Zap, cut: Cable, surge: TrendingUp, dig: AlertTriangle };

/** The pixel width of an element (a chart is drawn at its real size, so its text keeps its size). */
function useWidth(fallback = 520) {
  const ref = useRef(null);
  const [width, setWidth] = useState(fallback);
  useEffect(() => {
    if (!ref.current) return undefined;
    const ro = new ResizeObserver(([e]) => setWidth(Math.max(240, Math.round(e.contentRect.width))));
    ro.observe(ref.current);
    return () => ro.disconnect();
  }, []);
  return [ref, width];
}

/** A small multi-line chart (SVG) with threshold lines. */
function LineChart({ series, thresholds = [], height = 150, xFmt = (x) => x, yFmt = (y) => y, yMin = null, yMax = null }) {
  const [box, W] = useWidth();
  const ink = useInk();
  const all = series.flatMap((s) => s.points);
  if (!all.length) return <div ref={box} />;
  const H = height;
  const pad = { l: 34, r: 10, t: 10, b: 20 };
  const xs = all.map((p) => p.x);
  const ys = [...all.map((p) => p.y), ...thresholds.map((t) => t.y)];
  const x0 = Math.min(...xs);
  const x1 = Math.max(...xs);
  const y0 = yMin ?? Math.floor(Math.min(...ys) - 0.5);
  const y1 = yMax ?? Math.ceil(Math.max(...ys) + 0.5);
  const X = (x) => pad.l + ((x - x0) / Math.max(1e-9, x1 - x0)) * (W - pad.l - pad.r);
  const Y = (y) => pad.t + (1 - (y - y0) / Math.max(1e-9, y1 - y0)) * (H - pad.t - pad.b);
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((k) => x0 + (x1 - x0) * k);
  return (
    <div ref={box} className="bt-chart-box">
    <svg className="bt-chart" viewBox={`0 0 ${W} ${H}`} width={W} height={H} role="img" aria-label="Simulation chart">
      {[0, 0.5, 1].map((k) => (
        <g key={k}>
          <line x1={pad.l} x2={W - pad.r} y1={Y(y0 + (y1 - y0) * k)} y2={Y(y0 + (y1 - y0) * k)} className="bt-grid" />
          <text x={pad.l - 6} y={Y(y0 + (y1 - y0) * k) + 3} textAnchor="end" className="bt-axis">
            {yFmt(Math.round((y0 + (y1 - y0) * k) * 10) / 10)}
          </text>
        </g>
      ))}
      {ticks.map((t) => (
        <text key={t} x={X(t)} y={H - 4} textAnchor="middle" className="bt-axis">
          {xFmt(t)}
        </text>
      ))}
      {thresholds.map((t) => (
        <g key={t.label}>
          <line x1={pad.l} x2={W - pad.r} y1={Y(t.y)} y2={Y(t.y)} stroke={ink(t.color)} strokeDasharray="4 4" strokeWidth="1" opacity="0.8" />
          <text x={W - pad.r} y={Y(t.y) - 3} textAnchor="end" fill={ink(t.color)} className="bt-axis">
            {t.label}
          </text>
        </g>
      ))}
      {series.map((s) => (
        <polyline key={s.id} points={s.points.map((p) => `${X(p.x)},${Y(p.y)}`).join(" ")} fill="none" stroke={ink(s.color)} strokeWidth={s.width ?? 2} strokeDasharray={s.dashed ? "6 4" : undefined} strokeLinejoin="round" />
      ))}
    </svg>
    </div>
  );
}

function Legend({ items }) {
  const ink = useInk();
  return (
    <div className="bt-legend">
      {items.map((s) => (
        <span key={s.id}>
          <i style={{ background: ink(s.color), opacity: s.dashed ? 0.6 : 1 }} /> {s.label}
        </span>
      ))}
    </div>
  );
}

function baselineText(s) {
  const o = s.baseline.outcome;
  if (s.scenario === "cooling" || s.scenario === "power") {
    const m = o.marks ?? {};
    const parts = [m["27"] != null ? `27 °C in ${minutes(m["27"])}` : null, m["32"] != null ? `32 °C in ${minutes(m["32"])}` : null, m["35"] != null ? `35 °C in ${minutes(m["35"])}` : null].filter(Boolean);
    return `${s.baseline.title}: the hall reaches ${parts.join(", ") || `${o.peakC} °C`}${o.outageMin ? `; the IP core shuts itself down and ${num(o.servicesDown)} services go dark for ${minutes(o.outageMin)} (${qar(s.baseline.totalQar)})` : ""}.`;
  }
  if (s.scenario === "cut") return `${s.baseline.title}: ${num(o.servicesDown)} services down (${num(o.rerouted)} switch to their diverse route), critical back in ${minutes(o.criticalBackInMin)}, all in ${minutes(o.restoredInMin)}; ${qar(s.baseline.totalQar)} in credits and lost revenue.`;
  if (s.scenario === "surge") return `${s.baseline.title}: the venue is congested for ${minutes(o.congestedMin)}, peaking at ${o.peakUtilPct}% of the feeds.`;
  return `${s.baseline.title}; ${num(o.servicesAtRisk)} services ride the duct.`;
}

function ScenarioChart({ s }) {
  const ink = useInk();
  if (s.scenario === "cooling" || s.scenario === "power") {
    const series = [{ id: "base", label: s.baseline.title, color: "#ff5a6a", dashed: true, points: s.baseline.series.map((p) => ({ x: p.min, y: p.hallC })) }, ...s.options.map((o, i) => ({ id: o.id, label: o.title, color: OPTION_COLORS[i % OPTION_COLORS.length], width: o.recommended ? 3 : 2, points: (o.series ?? []).map((p) => ({ x: p.min, y: p.hallC })) }))];
    return (
      <>
        <LineChart series={series} thresholds={[{ y: 27, label: "27 °C recommended", color: "#f5b942" }, { y: 35, label: "35 °C shutdown", color: "#ff5a6a" }]} xFmt={(x) => `${Math.round(x)}′`} yFmt={(y) => `${y}°`} yMin={20} />
        <Legend items={series} />
      </>
    );
  }
  if (s.scenario === "surge") {
    const t = (iso) => Date.parse(iso);
    const series = [{ id: "base", label: s.baseline.title, color: "#ff5a6a", dashed: true, points: s.baseline.series.map((p) => ({ x: t(p.t), y: p.utilPct })) }, ...s.options.map((o, i) => ({ id: o.id, label: o.title, color: OPTION_COLORS[i % OPTION_COLORS.length], width: o.recommended ? 3 : 2, points: (o.series ?? []).map((p) => ({ x: t(p.t), y: p.utilPct })) }))];
    return (
      <>
        <LineChart series={series} thresholds={[{ y: 95, label: "Congested", color: "#ff5a6a" }]} xFmt={(x) => hhmm(new Date(x).toISOString())} yFmt={(y) => `${y}%`} yMin={0} />
        <Legend items={series} />
      </>
    );
  }
  const rows = [{ id: "base", label: s.baseline.title, o: s.baseline.outcome, color: "#ff5a6a" }, ...s.options.map((o, i) => ({ id: o.id, label: o.title, o: o.outcome, color: OPTION_COLORS[i % OPTION_COLORS.length] }))];
  if (s.scenario === "cut") {
    const max = Math.max(...rows.map((r) => r.o.restoredInMin ?? 0), 60);
    return (
      <div className="bt-bars">
        {rows.map((r) => (
          <div key={r.id} className="bt-bars-row">
            <span>{r.label}</span>
            <div className="bt-bars-track">
              <i style={{ width: `${(r.o.criticalBackInMin / max) * 100}%`, background: ink(r.color) }} title="Critical services back" />
              <i className="is-all" style={{ width: `${(r.o.restoredInMin / max) * 100}%`, borderColor: ink(r.color) }} title="All services back" />
            </div>
            <em>
              {minutes(r.o.criticalBackInMin)} · {minutes(r.o.restoredInMin)}
            </em>
          </div>
        ))}
        <small className="bt-bars-key">Filled: critical services back · outline: every service back</small>
      </div>
    );
  }
  return (
    <div className="bt-bars">
      {rows.map((r) => (
        <div key={r.id} className="bt-bars-row">
          <span>{r.label}</span>
          <div className="bt-bars-track">
            <i style={{ width: `${(r.o.strikeProbability ?? 0) * 100}%`, background: ink(r.color) }} />
          </div>
          <em>{Math.round((r.o.strikeProbability ?? 0) * 100)}% chance of a strike</em>
        </div>
      ))}
    </div>
  );
}

function optionMetrics(s, o) {
  const x = o.outcome;
  if (s.scenario === "cooling" || s.scenario === "power") return [[`Peak ${num(x.peakC, 1)} °C`, x.peakC >= 32 ? "warn" : "ok"], [x.outageMin ? `${minutes(x.outageMin)} dark` : "No outage", x.outageMin ? "down" : "ok"]];
  if (s.scenario === "cut") return [[`Critical back in ${minutes(x.criticalBackInMin)}`, x.criticalBackInMin > 240 ? "warn" : "ok"], [`All back in ${minutes(x.restoredInMin)}`, "info"]];
  if (s.scenario === "surge") return [[`Peak ${x.peakUtilPct}%`, x.peakUtilPct >= 95 ? "down" : x.peakUtilPct >= 80 ? "warn" : "ok"], [x.congestedMin ? `${minutes(x.congestedMin)} congested` : "No congestion", x.congestedMin ? "warn" : "ok"]];
  return [[`${Math.round(x.strikeProbability * 100)}% strike risk`, x.strikeProbability > 0.1 ? "warn" : "ok"]];
}

function OptionCard({ s, o, index, team, canRun, busy, onLive }) {
  const ink = useInk();
  const owner = team?.agents?.find((a) => a.key === o.owner);
  return (
    <article className={`bt-option${o.recommended ? " is-best" : ""}`} style={{ "--opt": ink(OPTION_COLORS[index % OPTION_COLORS.length]) }}>
      <header>
        <i aria-hidden="true" />
        <b>{o.title}</b>
        {o.recommended && <span className="bt-best">Recommended</span>}
      </header>
      {owner && (
        <div className="bt-option-owner">
          <Avatar look={agentLook(owner)} />
          <span>{agentDisplay(owner).name} leads</span>
        </div>
      )}
      <ul>
        {(o.steps ?? []).map((step) => (
          <li key={step}>{step}</li>
        ))}
      </ul>
      <div className="bt-option-metrics">
        {optionMetrics(s, o).map(([text, tone]) => (
          <span key={text} className={`tone-${tone}`}>
            {text}
          </span>
        ))}
      </div>
      <div className="bt-option-money">
        <span>
          <small>Cost</small>
          <b>{qar(o.costQar)}</b>
        </span>
        <span>
          <small>Loss avoided</small>
          <b className="is-good">{qar(o.avoidedQar)}</b>
        </span>
      </div>
      <p className={`bt-option-approval${o.approval?.needed ? " is-ask" : ""}`}>
        <ShieldCheck size={12} aria-hidden="true" /> {o.approval?.text}
      </p>
      <button type="button" className={`bt-btn${o.recommended ? " is-primary" : ""}`} disabled={!canRun || busy} onClick={onLive}>
        <Play size={13} aria-hidden="true" /> Run it live with this response
      </button>
    </article>
  );
}

function WhatIfDrawer({ scenarios, state, team, canRun, onScenario, onTarget, onLive, onClose, onRestore, running }) {
  const s = state.session;
  const spec = scenarios.find((x) => x.id === state.scenario);
  return (
    <aside className="bt-whatif" aria-label="Simulate before you act">
      <header>
        <span className="bt-whatif-title">
          <FlaskConical size={18} aria-hidden="true" />
          <span>
            <b>Simulate before you act</b>
            <small>The twin plays the next hours in a sandbox for each response the agents could take. Nothing changes until you run one live.</small>
          </span>
        </span>
        <button type="button" className="bt-icon" onClick={onClose} aria-label="Close the simulator">
          <X size={16} />
        </button>
      </header>
      <div className="bt-whatif-pick" role="tablist" aria-label="What if">
        {scenarios.map((sc) => {
          const Icon = SCENARIO_ICON[sc.id] ?? FlaskConical;
          return (
            <button key={sc.id} type="button" role="tab" aria-selected={sc.id === state.scenario} onClick={() => onScenario(sc.id)}>
              <Icon size={14} aria-hidden="true" /> {sc.title}
            </button>
          );
        })}
      </div>
      {spec && spec.targets.length > 1 && (
        <label className="bt-whatif-target">
          <span>Where</span>
          <select value={state.target ?? spec.default} onChange={(e) => onTarget(e.target.value)}>
            {spec.targets.map((t) => (
              <option key={t.id} value={t.id}>
                {t.label}
              </option>
            ))}
          </select>
        </label>
      )}
      <div className="bt-whatif-body">
        {state.busy && (
          <p className="bt-whatif-busy">
            <LoaderCircle size={16} className="spin" aria-hidden="true" /> Running the sandbox…
          </p>
        )}
        {state.error && <p className="bt-error">{state.error}</p>}
        {s && !state.busy && (
          <>
            <h3>{s.title}</h3>
            <p className="bt-whatif-base">
              <AlertTriangle size={14} aria-hidden="true" /> {baselineText(s)}
            </p>
            <ScenarioChart s={s} />
            <div className="bt-options">
              {s.options.map((o, i) => (
                <OptionCard key={o.id} s={s} o={o} index={i} team={team} canRun={canRun && !running} busy={state.running} onLive={() => onLive(o.id)} />
              ))}
            </div>
            {state.ran && (
              <p className="bt-note is-live">
                <Activity size={13} aria-hidden="true" /> Live: {state.ran.optionTitle}. {state.ran.runbookStatus ?? (state.ran.missionId ? `Mission ${state.ran.missionId} started.` : "")}
              </p>
            )}
            <footer>
              <span>
                Runbook “{s.runbook}”{s.route ? ` · drive times ${s.route.source === "azure-maps" ? "from Azure Maps with live traffic" : "estimated (Azure Maps not reached)"}` : ""}
              </span>
              {running && (
                <button type="button" className="bt-btn" onClick={onRestore}>
                  <Undo2 size={13} aria-hidden="true" /> Back to normal
                </button>
              )}
            </footer>
          </>
        )}
      </div>
    </aside>
  );
}

// ---------- Foresight: the time machine and the predictions ----------

function TimeMachine({ timeline, index, onIndex, onPrediction }) {
  const points = useMemo(() => {
    const past = timeline.history.filter((_, i, a) => i % 3 === 0 || i === a.length - 1).map((p) => ({ ...p, ms: Date.parse(p.t), past: true }));
    return [...past, ...timeline.forecast.map((p) => ({ ...p, ms: Date.parse(p.t), past: false }))];
  }, [timeline]);
  const nowIdx = points.findIndex((p) => !p.past) - 1;
  const i = index ?? Math.max(0, nowIdx);
  const sel = points[i];
  const x0 = points[0]?.ms ?? 0;
  const x1 = points.at(-1)?.ms ?? 1;
  const pct = (ms) => ((ms - x0) / Math.max(1, x1 - x0)) * 100;
  const series = [
    { id: "margin", label: "Cooling margin %", color: "#46d7ff", points: points.map((p) => ({ x: p.ms, y: Math.max(0, p.marginPct) })) },
    { id: "decc", label: "MWC Doha venue load %", color: "#b48cff", points: points.map((p) => ({ x: p.ms, y: p.deccUtilPct })) },
    { id: "outdoor", label: "Outside °C", color: "#f5b942", width: 1.2, dashed: true, points: points.map((p) => ({ x: p.ms, y: p.outdoorC })) },
  ];
  return (
    <div className="bt-tm">
      <div className="bt-tm-head">
        <span>
          <History size={14} aria-hidden="true" /> <b>Time machine</b> <small>24 hours recorded · 72 hours forecast ({timeline.weatherSource === "azure-maps" ? "Azure Maps weather" : "Doha's climate"})</small>
        </span>
        <span className="bt-tm-read">
          <b>{sel ? when(sel.t) : "—"}</b>
          {sel && (
            <>
              <em>{sel.past ? "recorded" : "forecast"}</em>
              <span>Hall {num(sel.hallC, 1)} °C</span>
              <span>Margin {num(sel.marginPct)}%</span>
              <span>Venue {sel.deccUtilPct}%</span>
              <span>{num(sel.outdoorC, 1)} °C outside</span>
              <span>Fuel {num(sel.fuelPct)}%</span>
            </>
          )}
        </span>
        <button type="button" className="bt-btn is-small" onClick={() => onIndex(null)}>
          <TimerReset size={13} aria-hidden="true" /> Now
        </button>
      </div>
      <div className="bt-tm-chart">
        <LineChart series={series} height={118} xFmt={(x) => when(new Date(x).toISOString())} yFmt={(y) => y} yMin={0} yMax={100} />
        <i className="bt-tm-now" style={{ left: `${pct(points[Math.max(0, nowIdx)]?.ms)}%` }} />
        {sel && <i className="bt-tm-cursor" style={{ left: `${pct(sel.ms)}%` }} />}
        {(timeline.predictions ?? []).map((p) => (
          <button key={p.id} type="button" className={`bt-tm-mark tone-${SEVERITY[p.severity]}`} style={{ left: `${Math.min(99, Math.max(1, pct(Date.parse(p.at))))}%` }} title={p.title} onClick={() => onPrediction(p)} />
        ))}
        {(timeline.events ?? [])
          .filter((e) => Date.parse(e.at) >= x0)
          .slice(0, 20)
          .map((e) => (
            <i key={e.id} className={`bt-tm-event tone-${e.severity === "critical" ? "down" : e.severity === "warning" ? "warn" : "info"}`} style={{ left: `${pct(Date.parse(e.at))}%` }} title={`${when(e.at)} · ${e.title}`} />
          ))}
      </div>
      <input type="range" className="bt-tm-range" min={0} max={points.length - 1} value={i} onChange={(e) => onIndex(Number(e.target.value))} aria-label="Move through time" />
      <Legend items={series} />
    </div>
  );
}

function PredictionsCard({ predictions, onAct, acting, offers = () => true }) {
  return (
    <>
      <Head icon={Sparkles} kicker="Foresight · the next 72 hours" title={`${predictions.length} thing${predictions.length === 1 ? "" : "s"} the twin expects`} tone={predictions.some((p) => p.severity !== "watch") ? "warn" : "ok"}>
        <em>From the plant's physics, Azure Maps' weather, QNBN's permits and orders, and the MWC Doha schedule</em>
      </Head>
      <ul className="bt-preds">
        {predictions.map((p) => (
          <li key={p.id} className={`tone-${SEVERITY[p.severity]}`}>
            <header>
              <span className="bt-sev">{p.severity}</span>
              <small>{when(p.at)}</small>
              <em>{Math.round(p.probability * 100)}%</em>
            </header>
            <b>{p.title}</b>
            <p>{p.detail}</p>
            <div className="bt-drivers">
              {(p.drivers ?? []).slice(0, 3).map((d) => (
                <span key={d.label} className={d.effect === "-" ? "is-down" : "is-up"}>
                  {d.effect === "-" ? "▼" : "▲"} {d.label}
                </span>
              ))}
            </div>
            {(p.nba.kind !== "whatif" || offers(p.nba.scenario?.scenario)) && (
              <button type="button" className="bt-btn is-small" disabled={acting === p.id} onClick={() => onAct(p)}>
                {p.nba.kind === "whatif" ? <FlaskConical size={13} aria-hidden="true" /> : p.nba.kind === "orchestrator" ? <Sparkles size={13} aria-hidden="true" /> : <Play size={13} aria-hidden="true" />} {p.nba.title}
              </button>
            )}
          </li>
        ))}
      </ul>
    </>
  );
}

// ---------- the page ----------

/** Where a mission is aimed in the twin, from what it says (the venue, the plant, a trunk, a client's building). */
function targetOf(w, view) {
  const text = `${w.title ?? ""} ${w.label ?? ""} ${w.statusText ?? ""} ${w.data?.scenario?.name ?? ""}`;
  const decc = BUILDINGS["B-DECC"];
  if (/DECC|MWC|venue|keynote/i.test(text)) return [decc.x, decc.h + 1, decc.z];
  if (/cool|CRAC|hall temp|generator|mains|batter|power|fuel|diesel/i.test(text)) return [EXCHANGE.x, 6.4, EXCHANGE.z];
  const incident = (view.incidents ?? []).find((i) => text.includes(i.target));
  if (incident) return entityPosition(view, { kind: "trunk", id: incident.target });
  const b = view.district.buildings.find((x) => x.clientNames.some((n) => n && text.includes(n)));
  if (b) return entityPosition(view, { kind: "building", id: b.id });
  return [EXCHANGE.x, 5.4, EXCHANGE.z];
}

export default function BusinessTwin({ team, workflows = [], calls = { live: [] }, onOpenWorkflow, onAskOrchestrator, onOpenView }) {
  useAccess();
  const themeMode = useThemeMode();
  // What an administrator has the twin show (Admin › Displays): its lenses, what-ifs, panels and scene.
  const display = useDisplay("display.twin-telecom", TELECOM_TWIN_DISPLAY);
  const lenses = LENSES.filter((l) => display.lenses.includes(l.id));
  const startLens = lenses.some((l) => l.id === display.lens) ? display.lens : (lenses[0]?.id ?? "ops");
  const whatIfs = new Set(display.whatIfs);
  const offers = (id) => whatIfs.has(id);
  const shows = new Set(display.scene);
  const panels = new Set(display.panels);
  const [view, setView] = useState(null);
  const [error, setError] = useState(null);
  const [timeline, setTimeline] = useState(null);
  const [scenarios, setScenarios] = useState([]);
  const [lens, setLens] = useState(startLens);
  // The light theme shows West Bay by day in every lens; the dark theme keeps the night.
  const day = themeMode === "light";
  const [selection, setSelection] = useState({ kind: "site", id: "CO-WB" });
  const [focus, setFocus] = useState(null);
  const [open, setOpen] = useState(false);
  const [quality, setQuality] = useRemembered(QUALITY_KEY, { start: display.quality, code: TELECOM_TWIN_DISPLAY.quality, valid: (q) => q === "high" || q === "fast", remember: display.qualitySwitch });
  const [entity, setEntity] = useState(null);
  const [whatIf, setWhatIf] = useState(null);
  const [moment, setMoment] = useState(null);
  const [notice, setNotice] = useState(null);
  const [acting, setActing] = useState(null);
  const camera = useRef(null);

  const load = () => api.btwin().then(setView, (e) => setError(e.message));
  const refreshMs = display.refreshSeconds * 1000;
  useEffect(() => {
    let alive = true;
    const tick = () => api.btwin().then((v) => alive && (setView(v), setError(null)), (e) => alive && setError(e.message));
    tick();
    const t = setInterval(tick, refreshMs);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, [refreshMs]);
  useEffect(() => {
    let alive = true;
    api.btwinScenarios().then((r) => alive && setScenarios(r.scenarios), () => {});
    return () => {
      alive = false;
    };
  }, []);
  useEffect(() => {
    if (lens !== "foresight") return undefined;
    let alive = true;
    const tick = () => api.btwinTimeline().then((t) => alive && setTimeline(t), () => {});
    tick();
    const t = setInterval(tick, 60_000);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, [lens]);
  useEffect(() => {
    if (!["building", "trunk", "cage"].includes(selection.kind)) return setEntity(null);
    let alive = true;
    api.btwinEntity(selection.id).then((e) => alive && setEntity(e), () => alive && setEntity(null));
    return () => {
      alive = false;
    };
  }, [selection.kind, selection.id]);
  useEffect(() => {
    if (!notice) return undefined;
    const t = setTimeout(() => setNotice(null), 6000);
    return () => clearTimeout(t);
  }, [notice]);
  // Foresight handed over a what-if to rehearse ("Rehearse it" on a prediction): the simulator opens on it.
  useEffect(() => {
    const raw = sessionStorage.getItem("btwin.whatif");
    if (!raw) return;
    sessionStorage.removeItem("btwin.whatif");
    try {
      const { scenario, target } = JSON.parse(raw);
      if (scenario) runWhatIf(scenario, target ?? null);
    } catch {
      // nothing usable
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const states = useMemo(() => (team?.agents ? agentStates(team, workflows, calls.live ?? []) : {}), [team, workflows, calls.live]);
  const relays = useMemo(() => {
    if (!view?.district || !team?.agents) return [];
    const now = Date.now();
    const tone = (key) => (team.agents.find((a) => a.key === key)?.custom ? (day ? "#d97706" : "#f5b942") : day ? "#0284c7" : "#46d7ff");
    return workflows
      .filter((w) => !FINAL.has(w.status) || now - Date.parse(w.updatedAt) < RECENT_MS)
      .filter((w) => STATIONS[w.lead])
      .slice(0, 6)
      .map((w) => ({ id: w.id, from: stationPosition(STATIONS[w.lead], open ? 1 : 0), to: targetOf(w, view), color: tone(w.lead) }));
  }, [workflows, view, team, open, day]);

  const select = (s) => {
    setSelection(s);
    if (s.kind === "site" || s.kind === "crac" || s.kind === "rack" || s.kind === "cage" || s.kind === "plant") setFocus({ position: [EXCHANGE.x, 2.4, EXCHANGE.z], zoom: open ? 30 : 34, shift: true });
    else if (view) {
      const p = s.kind === "agent" ? stationPosition(STATIONS[s.id], open ? 1 : 0) : entityPosition(view, s);
      if (p) setFocus({ position: p, zoom: 30, shift: true });
    }
    if (["crac", "rack", "cage"].includes(s.kind)) setOpen(true);
  };
  const pickLens = (id) => {
    setLens(id);
    setMoment(null);
    if (id === "iot") setSelection({ kind: "site", id: view?.site?.id ?? "CO-WB" });
    if (id === "plant") {
      setOpen(true);
      setFocus({ position: [EXCHANGE.x, 3.4, EXCHANGE.z], zoom: 30, shift: true });
    } else {
      if (id === "ops") setOpen(false);
      camera.current?.home();
    }
  };
  // Where the twin opens (Admin › Displays): its lens and the camera, once it is drawn and again when an administrator
  // moves them.
  const startKey = JSON.stringify([startLens, display.startView]);
  const started = useRef(null);
  useEffect(() => {
    if (!view || started.current === startKey) return;
    const first = started.current === null;
    started.current = startKey;
    if (first && lens === startLens && startLens !== "plant" && display.startView === "district") return;
    pickLens(startLens);
    if (startLens === "plant") return;
    if (display.startView === "exchange") setFocus({ position: [EXCHANGE.x, 2.4, EXCHANGE.z], zoom: 34, shift: true });
    else if (display.startView === "open") {
      setOpen(true);
      setFocus({ position: [EXCHANGE.x, 3.4, EXCHANGE.z], zoom: 30, shift: true });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [Boolean(view), startKey]);

  const runWhatIf = async (scenario, target = null) => {
    if (!offers(scenario)) return;
    setWhatIf((w) => ({ ...(w ?? {}), scenario, target, busy: true, error: null, session: w?.scenario === scenario && w?.target === target ? w.session : null, ran: null }));
    try {
      const session = await api.btwinWhatIf(scenario, target);
      setWhatIf({ scenario, target: session.target, busy: false, error: null, session, ran: null });
    } catch (e) {
      setWhatIf({ scenario, target, busy: false, error: e.message, session: null, ran: null });
    }
  };
  const openWhatIf = (scenario = TELECOM_TWIN_DISPLAY.whatIfs.find(offers), target = null) => runWhatIf(scenario, target);
  const goLive = async (optionId) => {
    if (!whatIf?.session) return;
    setWhatIf((w) => ({ ...w, running: true }));
    try {
      const ran = await api.btwinRun(whatIf.session.id, optionId);
      setWhatIf((w) => ({ ...w, running: false, ran }));
      setNotice({ tone: "ok", text: `Running live: ${ran.optionTitle}${ran.missionId ? ` · mission ${ran.missionId}` : ""}` });
      load();
    } catch (e) {
      setWhatIf((w) => ({ ...w, running: false, error: e.message }));
    }
  };
  const restore = async () => {
    try {
      await api.btwinRestore();
      setNotice({ tone: "ok", text: "Back to normal: the plant and the trunks are restored." });
      setWhatIf((w) => (w ? { ...w, ran: null } : w));
      load();
    } catch (e) {
      setNotice({ tone: "down", text: e.message });
    }
  };
  const actOn = async (p) => {
    if (p.nba.kind === "whatif") return openWhatIf(p.nba.scenario?.scenario, p.nba.scenario?.target);
    if (p.nba.kind === "orchestrator") return askOrchestrator(p.nba.request, onAskOrchestrator);
    setActing(p.id);
    try {
      const r = await api.foresightAct(p.id);
      setNotice({ tone: "ok", text: r.started?.statusText ?? `The agents are on it: ${p.nba.title}` });
    } catch (e) {
      setNotice({ tone: "down", text: e.message });
    } finally {
      setActing(null);
    }
  };

  if (error && !view) return <div className="bt bt-loading">{error}</div>;
  if (!view) return <div className="bt bt-loading">Loading the business twin…</div>;
  if (!view.enabled) return <div className="bt bt-loading">The business twin runs in the Telecommunications edition.</div>;

  const v = view;
  const ex = v.exchange;
  const points = timeline ? [...timeline.history.filter((_, i, a) => i % 3 === 0 || i === a.length - 1), ...timeline.forecast] : [];
  const momentPoint = lens === "foresight" && moment != null ? points[moment] : null;
  const ghosts =
    lens === "foresight" && timeline && momentPoint
      ? (timeline.predictions ?? [])
          .filter((p) => Math.abs(Date.parse(p.at) - Date.parse(momentPoint.t)) < 3 * 3_600_000)
          .slice(0, 5)
          .map((p) => ({ id: p.id, position: entityPosition(v, p.entity ?? { kind: "site" }), label: p.title.length > 54 ? `${p.title.slice(0, 52)}…` : p.title, severity: p.severity }))
      : [];
  const working = Object.values(states).filter((s) => s.state !== "idle").length;
  const inFlight = workflows.filter((w) => !FINAL.has(w.status)).length;
  const running = (v.responses ?? []).some((r) => r.status === "running" && r.scenario !== "foresight");
  const trunksDown = v.district.trunks.filter((t) => t.status !== "ok").length;
  const avgTraffic = Math.round(v.district.trunks.reduce((s, t) => s + (t.traffic ?? 0), 0) / Math.max(1, v.district.trunks.length));
  const preds = timeline?.predictions ?? [];
  const nextPeak = timeline?.forecast?.reduce((b, p) => (!b || p.deccUtilPct > b.deccUtilPct ? p : b), null);
  const minMargin = timeline?.forecast?.reduce((b, p) => (!b || p.marginPct < b.marginPct ? p : b), null);
  const ctx = { view: v, states, open, setOpen, openWhatIf, offers, onAsk: onAskOrchestrator, onOpenView, onOpenWorkflow, select, notify: setNotice, reload: load, ask: (text) => askOrchestrator(text, onAskOrchestrator) };
  const field = v.field ?? null;

  const card = (() => {
    if (lens === "foresight" && (selection.kind === "site" || !selection.kind)) return timeline ? <PredictionsCard predictions={preds} onAct={actOn} acting={acting} offers={offers} /> : <p className="bt-note">Reading the forecast…</p>;
    if (field && lens === "iot" && (selection.kind === "site" || !selection.kind)) return <IotCard v={v} ctx={ctx} />;
    if (field && selection.kind === "cabinet") {
      const c = field.cabinets.find((x) => x.id === selection.id);
      if (c) return <CabinetCard c={c} v={v} ctx={ctx} />;
    }
    if (field && selection.kind === "cell") {
      const c = field.cells.find((x) => x.id === selection.id);
      if (c) return <CellCard c={c} v={v} ctx={ctx} />;
    }
    if (field && selection.kind === "energy") return <EnergyCard id={selection.id} v={v} ctx={ctx} />;
    if (field && selection.kind === "crew") {
      const c = field.crews.find((x) => x.id === selection.id);
      if (c) return <CrewCard c={c} ctx={ctx} />;
    }
    if (field?.drone && selection.kind === "drone") return <DroneCard d={field.drone} ctx={ctx} />;
    if (selection.kind === "building") {
      const b = v.district.buildings.find((x) => x.id === selection.id);
      if (b) return <BuildingCard b={b} entity={entity} ctx={ctx} />;
    }
    if (selection.kind === "trunk") {
      const t = v.district.trunks.find((x) => x.id === selection.id);
      if (t) return <TrunkCard t={t} entity={entity} ctx={ctx} />;
    }
    if (selection.kind === "rack") {
      const r = ex.racks.find((x) => x.id === selection.id);
      if (r) return <RackCard r={r} ctx={ctx} />;
    }
    if (selection.kind === "cage") {
      const c = ex.cages.find((x) => x.id === selection.id);
      if (c) return <CageCard c={c} entity={entity} />;
    }
    if (selection.kind === "crac") {
      const c = ex.cracs.find((x) => x.id === selection.id);
      if (c) return <CracCard c={c} v={v} ctx={ctx} />;
    }
    if (selection.kind === "plant") return <PlantCard v={v} ctx={ctx} />;
    if (selection.kind === "agent") {
      const a = team?.agents?.find((x) => x.key === selection.id);
      if (a) return <AgentCard agent={a} state={states[a.key]} />;
    }
    if (selection.kind === "person") {
      const p = v.people.find((x) => x.key === selection.id);
      if (p) return <PersonCard p={p} />;
    }
    if (selection.kind === "closure") {
      const c = v.district.closures.find((x) => x.id === selection.id);
      if (c)
        return (
          <>
            <Head icon={Box} kicker={`Splice closure · ${c.segment}`} title={c.id} tone={c.status === "water" ? "warn" : "ok"}>
              <em>
                {c.manhole} · {c.km} km along the cable
              </em>
            </Head>
            <div className="bt-stats">
              <Stat label="Humidity" value={`${num(c.humidity, 1)}%`} tone={c.humidity > 70 ? "warn" : "ok"} />
              <Stat label="State" value={c.status === "water" ? "Taking in water" : "Dry"} tone={c.status === "water" ? "warn" : "ok"} />
            </div>
            <PdmFor v={v} entity={{ kind: "closure", id: c.id }} ctx={ctx} />
          </>
        );
    }
    return <SiteCard v={v} ctx={ctx} />;
  })();

  return (
    <div className={`bt lens-${lens}${day ? " is-day" : ""}${whatIf ? " has-whatif" : ""}`} data-raw="">
      <Canvas className="bt-canvas" orthographic shadows dpr={quality === "high" ? [1, 1.75] : [1, 1.25]} gl={{ antialias: true, powerPreference: "high-performance" }} camera={{ position: [HOME.target[0] + HOME.offset[0], HOME.target[1] + HOME.offset[1], HOME.target[2] + HOME.offset[2]], zoom: HOME.zoom, near: 0.1, far: 500 }}>
        <BusinessScene view={v} lens={lens} selection={selection} focus={focus} onSelect={select} api={camera} team={team} states={states} relays={lens === "ops" && shows.has("missions") ? relays : []} open={open || lens === "plant"} quality={quality} moment={momentPoint} ghosts={ghosts} day={day} show={shows} idleSpinMs={display.idleSpin * 1000} />
      </Canvas>

      {panels.has("kpis") && (
        <div className="bt-kpis">
          {lens === "xray" ? (
            <>
              <Kpi icon={Cable} label="Trunks leaving West Bay CO" value={v.district.trunks.length} sub={trunksDown ? `${trunksDown} not in service` : "All in service"} tone={trunksDown ? "warn" : null} />
              <Kpi icon={Activity} label="Average trunk load" value={`${avgTraffic}%`} sub={`${num(v.district.trunks.reduce((s, t) => s + (t.circuits ?? 0), 0))} circuits ride them`} />
              <Kpi icon={Box} label="Splice closures watched" value={v.district.closures.length} sub={`${v.district.closures.filter((c) => c.status === "water").length} taking in water`} />
              <Kpi icon={AlertTriangle} label="Dig permits nearby" value={v.district.permits.length} sub="DAS listens along every duct" />
            </>
          ) : lens === "plant" ? (
            <>
              <Kpi icon={Thermometer} label="Equipment hall" value={`${num(ex.hall.tempC, 1)} °C`} sub={`Cooling margin ${num(ex.hall.marginPct)}% · ${ex.cracs.filter((c) => c.state === "running").length} units running`} tone={ex.hall.tempC >= 27 ? "warn" : null} />
              <Kpi icon={Zap} label="Power" value={ex.power.mainsOn ? "Mains" : ex.power.gens === "running" ? "Generator" : "Batteries"} sub={`UPS battery ${num(ex.power.batteryPct)}% · generators ${ex.power.gens}`} tone={ex.power.mainsOn ? null : "down"} />
              <Kpi icon={Leaf} label="PUE" value={num(ex.energy.pue, 2)} sub={`${num(ex.energy.itKw)} kW IT · ${num(ex.energy.todayKwh)} kWh today`} />
              <Kpi icon={Fuel} label="Generator autonomy" value={`${num(ex.power.autonomyH)} h`} sub={`Policy ${ex.power.policyH} h · tank ${num(ex.power.fuelPct)}%`} tone={ex.power.autonomyH < ex.power.policyH ? "warn" : null} />
            </>
          ) : lens === "iot" && field ? (
            <>
              <Kpi icon={Cpu} label="IoT sensors, live" value={num(field.sensors.total)} sub={field.sensors.alarms ? `${field.sensors.alarms} outside the normal band · AI on each` : v.pdm?.atRisk ? `${v.pdm.atRisk} plant asset${v.pdm.atRisk === 1 ? "" : "s"} wearing · fixed before failure` : "All inside the normal band · AI on each"} tone={field.sensors.alarms || v.pdm?.atRisk ? "warn" : null} />
              <Kpi icon={PlugZap} label="Grid draw · Kahramaa" value={`${num(field.energy.gridKw)} kW`} sub={field.energy.mainsOn ? `SS-WB-11 · ${num(field.energy.substation.kv, 2)} kV · PF ${num(field.energy.substation.pf, 2)}` : "Mains lost"} tone={field.energy.mainsOn ? null : "down"} />
              <Kpi icon={SolarPanel} label="Solar now" value={`${num(field.energy.solarKw)} kW`} sub={`${num(field.energy.solarSharePct)}% of the load · ${num(field.energy.today.co2AvoidedKg)} kg CO₂ avoided today`} />
              <Kpi icon={HardHat} label="Field crews out" value={num(field.summary.crewsOut)} sub={`${field.energy.ev.charging} vans charging · drone ${field.drone?.state === "patrol" ? `on ${field.drone.route}` : field.drone?.state ?? "docked"}`} />
            </>
          ) : lens === "foresight" ? (
            <>
              <Kpi icon={Sparkles} label="Predictions, next 72 h" value={preds.length} sub={`${preds.filter((p) => p.severity !== "watch").length} need action`} tone={preds.some((p) => p.severity !== "watch") ? "warn" : null} />
              <Kpi icon={TrendingUp} label="MWC Doha peak" value={nextPeak ? `${nextPeak.deccUtilPct}%` : "—"} sub={nextPeak ? `${when(nextPeak.t)} · ${num(nextPeak.deccGbps)} Gbps` : ""} tone={nextPeak?.deccUtilPct >= 82 ? "warn" : null} />
              <Kpi icon={CircleGauge} label="Lowest cooling margin" value={minMargin ? `${num(minMargin.marginPct)}%` : "—"} sub={minMargin ? `${when(minMargin.t)} · ${num(minMargin.outdoorC, 1)} °C outside` : ""} />
              <Kpi icon={CloudSun} label="Weather" value={`${num(v.weather.temperatureC, 1)} °C`} sub={v.weather.source === "azure-maps" ? `Azure Maps · ${v.weather.phrase}` : "Doha's climate (Azure Maps not reached)"} />
            </>
          ) : (
            <>
              <Kpi icon={Network} label="Services through West Bay CO" value={num(v.business.services)} sub={`${qarShort(v.business.mrcQar)} a month · ${v.business.clients} clients`} />
              <Kpi icon={ShieldCheck} label="Critical services" value={num(v.business.critical)} sub={`${num(v.business.protected)} on a diverse route · ${v.business.down} down`} tone={v.business.down ? "down" : null} />
              <Kpi icon={Bot} label="AI agents at work" value={`${working} / ${team?.agents?.length ?? 12}`} sub={`${inFlight} mission${inFlight === 1 ? "" : "s"} · ${(calls.live ?? []).filter((c) => c.status !== "ended").length} calls`} />
              <Kpi icon={Radar} label="MWC Doha at the DECC" value={`${num(v.mwc.gbps)} Gbps`} sub={`${v.mwc.utilPct}% of ${v.mwc.capacityGbps} Gbps · ${v.mwc.showDay ?? "no show today"}`} tone={v.mwc.utilPct >= 80 ? "warn" : null} />
            </>
          )}
        </div>
      )}

      {(lenses.length > 1 || display.qualitySwitch) && (
        <div className="bt-lens" role="tablist" aria-label="View">
          {lenses.length > 1 &&
            lenses.map((l) => (
              <button key={l.id} type="button" role="tab" aria-selected={lens === l.id} title={l.hint} onClick={() => pickLens(l.id)}>
                <l.icon size={14} aria-hidden="true" /> {l.label}
                {l.id === "foresight" && preds.some((p) => p.severity !== "watch") && <i className="bt-dot" aria-hidden="true" />}
              </button>
            ))}
          {display.qualitySwitch && (
            <button type="button" className={`bt-quality${quality === "high" ? " is-on" : ""}`} aria-pressed={quality === "high"} title={quality === "high" ? "Cinematic rendering: glow and soft shadows. Click for the faster mode." : "Fast rendering. Click for cinematic rendering."} onClick={() => setQuality(quality === "high" ? "fast" : "high")}>
              <Clapperboard size={14} aria-hidden="true" /> {quality === "high" ? "Cinematic" : "Fast"}
            </button>
          )}
        </div>
      )}

      {whatIfs.size > 0 && (
        <button type="button" className="bt-simulate" onClick={() => (whatIf ? setWhatIf(null) : openWhatIf())}>
          <FlaskConical size={16} aria-hidden="true" /> {whatIf ? "Close the simulator" : "Simulate before you act"}
        </button>
      )}

      {panels.has("tools") && (
        <div className="bt-tools" role="toolbar" aria-label="View">
          <button type="button" onClick={() => camera.current?.zoom(1.25)} title="Zoom in" aria-label="Zoom in">
            <Plus size={17} />
          </button>
          <button type="button" onClick={() => camera.current?.zoom(0.8)} title="Zoom out" aria-label="Zoom out">
            <Minus size={17} />
          </button>
          <button type="button" onClick={() => camera.current?.rotate(Math.PI / 4)} title="Rotate left" aria-label="Rotate left">
            <RotateCcw size={16} />
          </button>
          <button type="button" onClick={() => camera.current?.rotate(-Math.PI / 4)} title="Rotate right" aria-label="Rotate right">
            <RotateCw size={16} />
          </button>
          <button type="button" onClick={() => setOpen(!open)} title={open ? "Close the exchange" : "Open the exchange floor by floor"} aria-label="Open the exchange" aria-pressed={open}>
            <Layers size={16} />
          </button>
          <button
            type="button"
            onClick={() => {
              setSelection({ kind: "site", id: v.site.id });
              camera.current?.home();
            }}
            title="All of West Bay"
            aria-label="All of West Bay"
          >
            <Home size={16} />
          </button>
        </div>
      )}

      {whatIf ? (
        <WhatIfDrawer scenarios={scenarios.filter((sc) => offers(sc.id))} state={whatIf} team={team} canRun={can("missions.start")} running={running} onScenario={(id) => runWhatIf(id, null)} onTarget={(t) => runWhatIf(whatIf.scenario, t)} onLive={goLive} onClose={() => setWhatIf(null)} onRestore={restore} />
      ) : panels.has("card") ? (
        <div className="bt-card" key={`${lens}|${selection.kind ?? ""}|${selection.id ?? ""}`}>
          {card}
        </div>
      ) : null}

      {panels.has("strip") && (
        <div className="bt-bottom">
          {lens === "foresight" ? (
            timeline ? (
              <TimeMachine timeline={timeline} index={moment} onIndex={setMoment} onPrediction={(p) => (setSelection({ kind: "site", id: v.site.id }), p.entity && select(p.entity))} />
            ) : (
              <p className="bt-note">Reading the forecast…</p>
            )
          ) : lens === "plant" ? (
            <div className="bt-strip">
              {ex.cracs.map((c) => (
                <button key={c.id} type="button" className={`bt-unit tone-${c.state === "failed" ? "down" : c.state === "standby" ? "muted" : "ok"}`} onClick={() => select({ kind: "crac", id: c.id })}>
                  <Fan size={15} aria-hidden="true" className={c.state === "running" ? "spin-slow" : ""} />
                  <b>{c.id}</b>
                  <small>{c.state}</small>
                </button>
              ))}
              <span className="bt-strip-sep" aria-hidden="true" />
              {[...new Set(ex.racks.filter((r) => r.inletC != null).map((r) => r.row))].map((row) => {
                const list = ex.racks.filter((r) => r.row === row && r.inletC != null);
                const hot = list.reduce((m, r) => Math.max(m, r.inletC), 0);
                return (
                  <button key={row} type="button" className="bt-unit" onClick={() => select({ kind: "rack", id: list.reduce((b, r) => (r.inletC > b.inletC ? r : b), list[0]).id })}>
                    <i className="bt-heat" style={{ background: heatColor(hot) }} />
                    <b>Row {row}</b>
                    <small>max {num(hot, 1)} °C</small>
                  </button>
                );
              })}
              <button type="button" className="bt-unit" onClick={() => select({ kind: "plant", id: "power" })}>
                <Gauge size={15} aria-hidden="true" />
                <b>Plant</b>
                <small>PUE {num(ex.energy.pue, 2)}</small>
              </button>
            </div>
          ) : lens === "iot" && field ? (
            <div className="bt-strip">
              {field.cabinets.map((c) => (
                <button key={c.id} type="button" className={`bt-unit tone-${c.status === "ok" ? "ok" : c.status === "alarm" ? "down" : "warn"}`} onClick={() => select({ kind: "cabinet", id: c.id })}>
                  <Box size={15} aria-hidden="true" />
                  <b>{c.id}</b>
                  <small>
                    {num(c.tempC, 1)} °C · {num(c.humidity)}%{c.door === "open" ? " · open" : ""}
                  </small>
                </button>
              ))}
              <span className="bt-strip-sep" aria-hidden="true" />
              {field.cells.map((c) => (
                <button key={c.id} type="button" className={`bt-unit tone-${c.status === "ok" ? "ok" : c.status === "down" ? "down" : "warn"}`} onClick={() => select({ kind: "cell", id: c.id })}>
                  <Antenna size={15} aria-hidden="true" />
                  <b>{c.id}</b>
                  <small>{c.status === "down" ? "off the air" : `${num(c.users)} users · ${num(c.prbPct)}%`}</small>
                </button>
              ))}
              <span className="bt-strip-sep" aria-hidden="true" />
              {[
                ["SS-WB-11", PlugZap, "Substation", `${num(field.energy.gridKw)} kW`],
                ["PV-CO-ROOF", SolarPanel, "Roof solar", `${num(field.energy.solar[0]?.kw)} kW`],
                ["EV", Zap, "Fleet charging", `${field.energy.ev.charging} vans · ${num(field.energy.ev.kw)} kW`],
              ].map(([id, Icon, label, sub]) => (
                <button key={id} type="button" className="bt-unit tone-ok" onClick={() => select({ kind: "energy", id })}>
                  <Icon size={15} aria-hidden="true" />
                  <b>{label}</b>
                  <small>{sub}</small>
                </button>
              ))}
              {field.drone && (
                <button type="button" className={`bt-unit tone-${field.drone.state === "survey" ? "warn" : "ok"}`} onClick={() => select({ kind: "drone", id: field.drone.id })}>
                  <Drone size={15} aria-hidden="true" />
                  <b>{field.drone.id}</b>
                  <small>{field.drone.state === "patrol" ? `patrol · ${field.drone.battery}%` : field.drone.state}</small>
                </button>
              )}
            </div>
          ) : lens === "xray" ? (
            <div className="bt-strip">
              {v.district.trunks.map((t) => (
                <button key={t.id} type="button" className={`bt-unit tone-${t.status === "ok" ? "ok" : t.status === "cut" ? "down" : "warn"}`} onClick={() => select({ kind: "trunk", id: t.id })}>
                  <Cable size={15} aria-hidden="true" />
                  <b>{t.id}</b>
                  <small>
                    {t.status === "ok" ? `${t.traffic}% load` : t.status.replace("_", " ")} · {t.circuits} circuits
                  </small>
                </button>
              ))}
            </div>
          ) : (
            <div className="bt-strip">
              {v.district.buildings.map((b) => (
                <button key={b.id} type="button" className={`bt-unit tone-${b.health === "ok" ? "ok" : b.health === "watch" ? "warn" : "down"}`} onClick={() => select({ kind: "building", id: b.id })}>
                  <Building2 size={15} aria-hidden="true" />
                  <b>{b.clientNames[0]}</b>
                  <small>{b.services} services</small>
                </button>
              ))}
              {(field?.crews ?? [])
                .filter((c) => c.status !== "scheduled")
                .slice(0, 3)
                .map((c) => (
                  <button key={c.id} type="button" className={`bt-unit tone-${c.kind === "repair" ? "down" : c.kind === "works" ? "warn" : "info"}`} onClick={() => select({ kind: "crew", id: c.id })}>
                    <HardHat size={15} aria-hidden="true" />
                    <b>{c.crew.replace(/^QNBN /, "").replace(/ \(.*\)$/, "")}</b>
                    <small>{c.title}</small>
                  </button>
                ))}
              {(v.responses ?? []).filter((r) => r.status === "running").slice(0, 2).map((r) => (
                <button key={r.id} type="button" className="bt-unit tone-info is-live" onClick={() => (r.missionId ? onOpenWorkflow?.(r.missionId) : null)}>
                  <Activity size={15} aria-hidden="true" />
                  <b>{r.optionTitle}</b>
                  <small>{r.runbook ?? r.title}</small>
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {(running || v.incidents.length > 0) && !whatIf && (
        <button type="button" className="bt-restore" onClick={restore} title="Clear the live what-ifs: the plant back to normal and the trunks restored">
          <Undo2 size={14} aria-hidden="true" /> Back to normal
        </button>
      )}
      {notice && <div className={`bt-notice tone-${notice.tone}`}>{notice.text}</div>}
      {error && <div className="bt-notice tone-down">{error}</div>}
    </div>
  );
}
