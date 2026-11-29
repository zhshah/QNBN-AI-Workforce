// The business twin's cards for the street: the IoT and energy overview, a street cabinet, a small cell, the energy
// assets, a crew at work and the patrol drone. Each shows its live readings, the last hour, what the AI sees in them and
// the next best action, handed to the agents.
import { Activity, Antenna, BatteryCharging, Box, CloudSun, Cpu, DoorOpen, Drone, Droplets, FlaskConical, Gauge, HardHat, Leaf, PlugZap, Router, ScanEye, Sparkles, SolarPanel, Sun, Truck, Zap } from "lucide-react";
import { Actions, Bar, Head, InsightBlock, Stat, Trend } from "./twinKit.jsx";
import { PdmSection } from "./Pdm.jsx";

const num = (n, d = 0) => (n == null ? "—" : Number(n).toLocaleString("en-US", { maximumFractionDigits: d, minimumFractionDigits: d }));
const hhmm = (iso) => (iso ? new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Qatar", hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(iso)) : "—");
const SENSOR_ICON = { exchange: Cpu, fibre: Activity, closure: Droplets, cabinet: Box, cell: Antenna, energy: Zap, cpe: Router, weather: CloudSun, fleet: Truck };
// The trunks the what-if sandbox rehearses a cut or a dig on (feed B to the DECC is rehearsed through the venue's surge).
const REHEARSABLE = (id) => Boolean(id) && id !== "MS-DECC-01";
const insightsOf = (v, kind, id) => (v.field?.insights ?? []).filter((i) => i.asset?.kind === kind && i.asset?.id === id);

function Insights({ list, ctx }) {
  if (!list.length) return null;
  return list.map((i) => <InsightBlock key={i.id} insight={i} onAct={(x) => ctx.ask(x.nba.request)} />);
}

/** The IoT & predictive lens's overview: every kind of sensor, what the AI sees, the energy now. */
export function IotCard({ v, ctx }) {
  const f = v.field;
  const e = f.energy;
  const s = f.sensors;
  const max = Math.sqrt(Math.max(...s.byType.map((x) => x.count), 1));
  return (
    <>
      <Head icon={Cpu} kicker="IoT & predictive · West Bay district" title={`${num(s.total)} sensors, live`} tone={s.alarms || v.pdm?.atRisk ? "warn" : "ok"}>
        <em>
          {s.alarms
            ? `${s.alarms} reading${s.alarms === 1 ? "" : "s"} outside the normal band: the AI explains them below`
            : v.pdm?.atRisk
              ? `${v.pdm.atRisk} plant asset${v.pdm.atRisk === 1 ? "" : "s"} will reach a limit within two weeks: the plan for each is below`
              : "Every reading inside its normal band: the AI watches each one"}
        </em>
      </Head>
      <div className="bt-stats">
        <Stat label="Site power" value={`${num(e.siteKw)} kW`} tone={e.mainsOn ? "ok" : "down"} sub={`PUE ${num(v.exchange.energy.pue, 2)} · ${e.mainsOn ? "on mains" : e.gens === "running" ? "on generator" : "on batteries"}`} />
        <Stat label="Solar now" value={`${num(e.solarKw)} kW`} sub={`${num(e.solarSharePct)}% of the load · ${num(e.today.solarKwh)} kWh today`} />
        <Stat label="Field crews out" value={num(f.summary.crewsOut)} sub={`${e.ev.charging} van${e.ev.charging === 1 ? "" : "s"} charging · ${e.ev.atDepot} at the depot`} />
        <Stat label="Outside" value={`${num(f.weather.temperatureC, 1)} °C`} sub={`${f.weather.phrase || "—"} · ${f.weather.source === "azure-maps" ? "Azure Maps" : "Doha's climate"}`} />
      </div>
      <PdmSection pdm={v.pdm} ctx={ctx} />
      {f.insights.length > 0 && (
        <>
          <h4>
            What the AI sees <span>{f.insights.length}</span>
          </h4>
          <Insights list={f.insights} ctx={ctx} />
        </>
      )}
      <h4>
        Sensors by kind <span>{num(s.total)}</span>
      </h4>
      <ul className="bt-sensors">
        {s.byType.map((x) => {
          const Icon = SENSOR_ICON[x.type] ?? Gauge;
          return (
            <li key={x.type}>
              <Icon size={14} aria-hidden="true" />
              <span>{x.label}</span>
              <Bar value={Math.sqrt(x.count)} max={max} tone={x.alarms ? "warn" : "info"} />
              <b>{num(x.count)}</b>
              {x.alarms ? <em>{x.alarms} alarm{x.alarms === 1 ? "" : "s"}</em> : <em className="is-ok">ok</em>}
            </li>
          );
        })}
      </ul>
      <div className="bt-trends">
        <Trend label="Site load" values={e.history.siteKw} unit=" kW" color="#6366f1" />
        <Trend label="Solar" values={e.history.solarKw} unit=" kW" color="#eab308" />
      </div>
      <Actions>
        <button type="button" className="bt-btn is-primary" onClick={() => ctx.ask("Brief me on West Bay's IoT right now: which readings are outside their normal band and why, which plant assets the AI predicts will reach a limit in the next two weeks, and what we should do first.")}>
          <Sparkles size={14} aria-hidden="true" /> Ask the AI Orchestrator
        </button>
        {ctx.offers("power") && (
          <button type="button" className="bt-btn" onClick={() => ctx.openWhatIf("power")}>
            <FlaskConical size={14} aria-hidden="true" /> Rehearse a power cut
          </button>
        )}
      </Actions>
    </>
  );
}

export function CabinetCard({ c, v, ctx }) {
  const tone = c.status === "alarm" ? "down" : c.status === "watch" ? "warn" : "ok";
  const crew = v.field.crews.find((x) => x.target.kind === "cabinet" && x.target.id === c.id);
  return (
    <>
      <Head icon={Box} kicker={`Street fibre cabinet · ${c.street}`} title={c.id} tone={tone}>
        <em>
          Passive fibre hub for {c.serves.map((b) => b.name).join(" and ")}: {num(c.services)} services, fed from {c.trunk}
        </em>
      </Head>
      <div className="bt-stats">
        <Stat label="Inside" value={`${num(c.tempC, 1)} °C`} tone={c.tempC >= 58 ? "warn" : "ok"} sub="The sun on its door" />
        <Stat label="Humidity" value={`${num(c.humidity, 0)}%`} tone={c.humidity >= 66 ? "warn" : "ok"} sub={c.humidity >= 66 ? "Above its normal band" : "Normal for the street"} />
        <Stat label="Door" value={c.door === "open" ? "Open" : "Closed"} tone={c.door === "open" ? "info" : "ok"} sub={c.door === "open" ? c.doorBy : `e-lock ${c.lock} · ${c.tilt}`} />
        <Stat label="Splitter ports" value={`${num(c.portsUsed)} / ${num(c.ports)}`} sub={`${Math.round((c.portsUsed / c.ports) * 100)}% used · IoT pack ${c.packBatteryPct}%`} />
      </div>
      <div className="bt-trends">
        <Trend label="Temperature" values={c.history.tempC} unit=" °C" color="#f97316" digits={1} />
        <Trend label="Humidity" values={c.history.humidity} unit="%" color="#0ea5e9" />
      </div>
      {crew && (
        <p className="bt-note">
          <DoorOpen size={13} aria-hidden="true" /> {crew.crew}: {crew.title} · {crew.statusText}
        </p>
      )}
      <Insights list={insightsOf(v, "cabinet", c.id)} ctx={ctx} />
      <Actions>
        <button type="button" className="bt-btn" onClick={() => ctx.ask(`What is the state of street cabinet ${c.id} on ${c.street}, which clients and services depend on it, and is any work planned there?`)}>
          <Sparkles size={14} aria-hidden="true" /> Ask the AI Orchestrator
        </button>
      </Actions>
    </>
  );
}

export function CellCard({ c, v, ctx }) {
  const tone = c.status === "down" ? "down" : c.status === "watch" ? "warn" : "ok";
  return (
    <>
      <Head icon={Antenna} kicker={`${c.operator} 5G small cell · ${c.site}`} title={c.id} tone={tone}>
        <em>
          {c.operator}'s radio on a QNBN fibre fronthaul ({c.backhaul}){c.decc ? ", one of the cells serving MWC Doha's halls" : ""}
        </em>
      </Head>
      <div className="bt-stats">
        <Stat label="Users now" value={num(c.users)} sub={`Room for ${num(c.capacity)} at the busy hour`} />
        <Stat label="Radio load" value={`${num(c.prbPct)}%`} tone={c.prbPct >= 90 ? "warn" : "ok"} sub={c.prbPct >= 90 ? "Congested" : "Of its resource blocks"} />
        <Stat label="Throughput" value={`${num(c.throughputGbps, 2)} Gbps`} sub={`${num(c.powerW)} W · ${num(c.tempC, 1)} °C`} />
        <Stat label="Fronthaul" value={c.state === "down" ? "Cut" : c.state === "diverse" ? "On feed B" : c.state === "watch" ? "Degraded" : "In service"} tone={c.state === "down" ? "down" : c.state === "diverse" ? "info" : c.state === "watch" ? "warn" : "ok"} sub={c.state === "ok" ? `QNBN's ${c.backhaul}` : (c.note ?? `QNBN's ${c.backhaul}`)} />
      </div>
      <div className="bt-trends">
        <Trend label="Users" values={c.history.users} color="#6366f1" />
      </div>
      <Insights list={insightsOf(v, "cell", c.id)} ctx={ctx} />
      <Actions>
        {c.decc && ctx.offers("surge") && (
          <button type="button" className="bt-btn" onClick={() => ctx.openWhatIf("surge", "B-DECC")}>
            <FlaskConical size={14} aria-hidden="true" /> Rehearse the keynote surge
          </button>
        )}
        {REHEARSABLE(c.backhaul) && ctx.offers("cut") && (
          <button type="button" className="bt-btn" onClick={() => ctx.openWhatIf("cut", c.backhaul)}>
            <FlaskConical size={14} aria-hidden="true" /> What if {c.backhaul} is cut?
          </button>
        )}
      </Actions>
    </>
  );
}

const ENERGY_HEAD = {
  "SS-WB-11": { icon: PlugZap, kicker: "Kahramaa · 11 kV ring, two incomers", title: "Substation SS-WB-11" },
  "PV-CO-ROOF": { icon: SolarPanel, kicker: "Solar · West Bay CO roof", title: "Roof array, 64 kWp" },
  "PV-DEPOT": { icon: Sun, kicker: "Solar · field depot carport", title: "Carport array, 48 kWp" },
  EV: { icon: BatteryCharging, kicker: "Field fleet · depot chargers", title: "Electric vans and chargers" },
};

export function EnergyCard({ id, v, ctx }) {
  const e = v.field.energy;
  const head = ENERGY_HEAD[id] ?? ENERGY_HEAD.EV;
  const pv = e.solar.find((s) => s.id === id);
  const sources = [
    ["Grid", e.gridKw, "#38bdf8"],
    ["Solar", e.solarKw, "#eab308"],
    ["Generators", e.generatorKw, "#fb923c"],
    ["Batteries", e.batteryKw, "#a78bfa"],
  ].filter(([, kw]) => kw > 0);
  const total = sources.reduce((a, [, kw]) => a + kw, 0) || 1;
  return (
    <>
      <Head icon={head.icon} kicker={head.kicker} title={head.title} tone={e.mainsOn ? "ok" : "down"}>
        <em>
          {id === "SS-WB-11" ? `${e.substation.feeder}: ${e.mainsOn ? "both incomers closed" : "mains lost"}` : pv ? `${num(pv.kw)} kW now · ${pv.soilingPct}% lost to dust` : `${e.ev.vans} electric vans · ${e.ev.chargers} chargers of 11 kW`}
        </em>
      </Head>
      <div className="bt-stats">
        {id === "SS-WB-11" ? (
          <>
            <Stat label="Grid draw" value={`${num(e.gridKw)} kW`} tone={e.mainsOn ? "ok" : "down"} sub={`${num(e.substation.kv, 2)} kV · ${num(e.substation.hz, 2)} Hz`} />
            <Stat label="Power factor" value={num(e.substation.pf, 2)} sub="Kept above 0.9" />
          </>
        ) : id === "EV" ? (
          <>
            <Stat label="Charging" value={`${e.ev.charging} van${e.ev.charging === 1 ? "" : "s"}`} sub={`${num(e.ev.kw)} kW · ${num(e.ev.solarKw)} kW of it solar`} />
            <Stat label="At the depot" value={`${e.ev.atDepot} of ${e.ev.vans}`} sub={`${v.field.summary.crewsOut} crew${v.field.summary.crewsOut === 1 ? "" : "s"} in the field`} />
          </>
        ) : (
          <>
            <Stat label="Producing" value={`${num(pv?.kw)} kW`} sub={`${num(e.irradianceWm2)} W/m² of sun`} />
            <Stat label="Solar today" value={`${num(e.today.solarKwh)} kWh`} sub={`QAR ${num(e.today.savedQar)} saved · ${num(e.today.co2AvoidedKg)} kg CO₂ avoided`} />
          </>
        )}
        <Stat label="Site load" value={`${num(e.siteKw)} kW`} sub={`Solar covers ${num(e.solarSharePct)}%`} />
        <Stat label="UPS batteries" value={`${num(e.batteryPct)}%`} tone={e.batteryPct < 90 ? "warn" : "ok"} sub={`Generators ${e.gens}`} />
      </div>
      <h4>
        Where the power comes from <span>now</span>
      </h4>
      <div className="bt-mix">
        {sources.map(([label, kw, color]) => (
          <i key={label} style={{ flex: kw / total, background: color }} title={`${label} ${num(kw)} kW`} />
        ))}
      </div>
      <div className="bt-mix-legend">
        {sources.map(([label, kw, color]) => (
          <span key={label}>
            <i style={{ background: color }} /> {label} {num(kw)} kW
          </span>
        ))}
      </div>
      <div className="bt-trends">
        <Trend label={id === "EV" ? "Charging" : id === "SS-WB-11" ? "Grid" : "Solar"} values={id === "EV" ? e.history.evKw : id === "SS-WB-11" ? e.history.gridKw : e.history.solarKw} unit=" kW" color={id === "EV" ? "#10b981" : id === "SS-WB-11" ? "#0ea5e9" : "#eab308"} />
        <Trend label="Site load" values={e.history.siteKw} unit=" kW" color="#6366f1" />
      </div>
      <Insights list={insightsOf(v, "energy", id)} ctx={ctx} />
      <Actions>
        {ctx.offers("power") && (
          <button type="button" className="bt-btn is-primary" onClick={() => ctx.openWhatIf("power")}>
            <FlaskConical size={14} aria-hidden="true" /> Rehearse losing the mains
          </button>
        )}
        <button type="button" className="bt-btn" onClick={() => ctx.ask("How is West Bay CO's energy today: the grid, the solar arrays, the generators' fuel against the 72-hour policy and the fleet's charging? What would cut our cost and carbon this month?")}>
          <Leaf size={14} aria-hidden="true" /> Ask about energy
        </button>
      </Actions>
    </>
  );
}

const CREW_KIND = { repair: ["Repair", "down"], works: ["Planned works", "warn"], install: ["Installation", "info"], survey: ["Site survey", "info"] };
const REF_TAB = { ticket: "tickets", order: "orders", work: "works" };

export function CrewCard({ c, ctx }) {
  const [kind, tone] = CREW_KIND[c.kind] ?? ["Field job", "info"];
  const r = c.ref;
  return (
    <>
      <Head icon={HardHat} kicker={`${kind} · ${c.contractor}`} title={c.crew} tone={tone}>
        <em>
          {c.title} · {c.statusText}
        </em>
      </Head>
      <div className="bt-stats">
        <Stat label="Status" value={c.status === "on site" ? "On site" : c.status === "in progress" ? "In progress" : c.status === "travelling" ? "On the way" : c.status === "preparing" ? "Preparing" : "Scheduled"} tone={c.status === "travelling" || c.status === "scheduled" ? "info" : "ok"} sub={c.eta ? `Arriving ${hhmm(c.eta)}` : `Since ${hhmm(c.since)}`} />
        <Stat label="Where" value={c.target.id} sub={c.target.kind === "trunk" ? `Along the trunk${c.target.km != null ? ` at ${c.target.km} km` : ""}` : c.target.kind === "closure" ? `Splice closure on ${c.target.segment}` : c.target.kind === "cabinet" ? "Street cabinet" : c.target.kind === "building" ? "At the client's building" : "West Bay CO"} />
        {r && <Stat label={r.type === "ticket" ? "Trouble ticket" : r.type === "order" ? "Service order" : "Planned works"} value={r.id} tone={r.priority === "P1" ? "down" : r.atRisk ? "warn" : null} sub={r.client ?? r.stage ?? ""} />}
        {r?.due && <Stat label="Repair due" value={hhmm(r.due)} sub={r.priority ? `${r.priority} SLA clock` : "SLA clock"} />}
        {r?.committedAt && <Stat label="Committed" value={new Date(r.committedAt).toLocaleDateString("en-GB", { day: "numeric", month: "short" })} tone={r.atRisk ? "warn" : null} sub={r.atRisk ? "At risk" : `Stage: ${r.stage}`} />}
        {r?.services != null && <Stat label="Services in the window" value={num(r.services)} sub={c.window ? `${hhmm(c.window.start)}–${hhmm(c.window.end)}` : ""} />}
      </div>
      {r?.title && (
        <p className="bt-note">
          <Truck size={13} aria-hidden="true" /> {r.title}
        </p>
      )}
      <Actions>
        {r && REF_TAB[r.type] && (
          <button type="button" className="bt-btn is-primary" onClick={() => ctx.onOpenView?.("guests", REF_TAB[r.type])}>
            <Box size={14} aria-hidden="true" /> Open the {r.type === "work" ? "planned works" : r.type} in the CRM
          </button>
        )}
        <button type="button" className="bt-btn" onClick={() => ctx.ask(`What is ${c.crew} doing on ${c.target.id} (${r?.id ?? c.id}), when will it be done, and what happens to the clients' SLA if it overruns?`)}>
          <Sparkles size={14} aria-hidden="true" /> Ask the AI Orchestrator
        </button>
      </Actions>
    </>
  );
}

export function DroneCard({ d, ctx }) {
  return (
    <>
      <Head icon={Drone} kicker={`${d.name} · docked on the ${d.dock}`} title={d.id} tone={d.state === "survey" ? "warn" : "ok"}>
        <em>{d.task}</em>
      </Head>
      <div className="bt-stats">
        <Stat label="State" value={d.state === "patrol" ? "Patrolling" : d.state === "survey" ? "Surveying" : "Docked"} sub={d.route ? `Route ${d.route}` : "Charging in its dock"} />
        <Stat label="Battery" value={`${num(d.battery)}%`} tone={d.battery < 30 ? "warn" : "ok"} sub={d.state === "docked" ? "Full for sunrise" : "Back to the dock at 25%"} />
        <Stat label="Altitude" value={`${num(d.altitudeM)} m`} sub={`${num(d.speedKph)} km/h`} />
        <Stat label="Camera" value="Vision AI" sub={`${d.camera}, on the edge`} />
      </div>
      {d.detections?.length > 0 && (
        <>
          <h4>
            What its vision AI sees <span>{d.detections.length}</span>
          </h4>
          <ul className="bt-alarms">
            {d.detections.map((x) => (
              <li key={x.text} className="tone-warn">
                <ScanEye size={13} aria-hidden="true" /> {x.text} · {Math.round(x.confidence * 100)}%
              </li>
            ))}
          </ul>
        </>
      )}
      <Actions>
        {REHEARSABLE(d.route) && ctx.offers("dig") && (
          <button type="button" className="bt-btn is-primary" onClick={() => ctx.openWhatIf("dig", d.route)}>
            <FlaskConical size={14} aria-hidden="true" /> Rehearse a dig strike on {d.route}
          </button>
        )}
      </Actions>
    </>
  );
}
