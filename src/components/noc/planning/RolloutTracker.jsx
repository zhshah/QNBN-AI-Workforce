import { useMemo, useState } from "react";
import { Building2, FileText, Home, LineChart, MapPinned, RadioTower, Server, Sparkles, Target } from "lucide-react";
import MapSnippet from "../../visuals/MapSnippet.jsx";
import { num, qar, shortDate } from "../../qnbn/qnbnKit.jsx";
import { WorkforcePanel } from "../workforce/WorkforcePanel.jsx";
import { AgentTag, useAgentWork } from "./agentWork.jsx";
import { FillBar, frameOf, pct1, plural, QATAR_FRAME, reportHref, usePlanning, useReportAllowed } from "./planningKit.jsx";
import "./rollout.css";

const STATUS = { met: { label: "Target met", tone: "ok" }, "on-track": { label: "On track", tone: "warn" }, behind: { label: "Behind", tone: "bad" } };
const VERDICT_TONE = { Commercial: "ok", "Long payback": "warn", "Phase it with the developments": "warn", "Needs the rural programme": "risk", "No revenue": "info" };
const TABS = [
  { id: "developments", label: "Developments", icon: Building2 },
  { id: "towers", label: "Towers without fibre", icon: RadioTower },
  { id: "opportunities", label: "Opportunities", icon: LineChart },
  { id: "dataCentres", label: "Data centres", icon: Server },
];

/** Network planning › Rollout & demand: homes, buildings and towers on fibre by municipality against the targets, the demand and the business case. */
export default function RolloutTracker({ onNavigate, onOpenWorkflow = null }) {
  const { data, error } = usePlanning("rollout");
  const reportAllowed = useReportAllowed();
  const work = useAgentWork("rollout");
  const [layers, setLayers] = useState({ developments: true, dataCentres: true, towers: true, opportunities: false });
  const [focus, setFocus] = useState(null);
  const [tab, setTab] = useState("developments");

  const map = useMemo(() => {
    if (!data) return null;
    const d = data.demand;
    const inFocus = (x) => !focus || x.municipality === focus;
    const devs = d.developments.filter(inFocus);
    const towers = d.towers.filter(inFocus);
    const points = [
      ...(layers.developments ? devs.map((x) => ({ id: x.id, lat: x.lat, lon: x.lon, kind: "site", tone: "ai", label: x.name, detail: `${x.homes ? `${num(x.homes)} homes · ` : ""}${num(x.buildings)} buildings · ${x.status} · ready ${x.rfs}` })) : []),
      ...(layers.dataCentres && !focus ? d.dataCentres.map((x) => ({ id: x.id, lat: x.lat, lon: x.lon, kind: "site", tone: "ok", label: x.name, detail: `${x.fibres} fibres of new feeders · ${x.status}` })) : []),
      ...(layers.towers ? towers.map((x) => ({ id: x.id, lat: x.lat, lon: x.lon, kind: "cell", tone: x.state === "awaiting" ? "warn" : "risk", label: x.id, detail: `${x.operator} ${x.tech} · ${x.state === "awaiting" ? "fibre order in flight" : `on microwave, ${x.cableKm} km from ${x.cable}`}` })) : []),
      ...(layers.opportunities && !focus ? d.opportunities.map((x) => ({ id: x.id, lat: x.lat, lon: x.lon, kind: "permit", tone: "info", label: x.id, detail: `${x.title} · ${x.stage} · ${qar(x.valueQar)}` })) : []),
    ];
    const frame = focus ? frameOf([...devs, ...towers].map((x) => [x.lat, x.lon]), { minKm: 14, pad: 0.4 }) : QATAR_FRAME;
    const name = focus ? data.municipalities.find((m) => m.id === focus)?.name : null;
    return {
      type: "map",
      title: name ? `${name}: demand` : "Demand across Qatar",
      bbox: frame,
      lines: [],
      points,
      rings: layers.developments ? devs.filter((x) => x.homes >= 1000).map((x) => ({ lat: x.lat, lon: x.lon, km: Math.round((0.4 + Math.sqrt(x.homes) / 60) * 100) / 100, tone: "ai" })) : [],
      legend: [
        { tone: "ai", label: "New development", kind: "site" },
        { tone: "ok", label: "Data centre", kind: "site" },
        { tone: "risk", label: "Tower on microwave", kind: "cell" },
        { tone: "warn", label: "Tower awaiting fibre", kind: "cell" },
        { tone: "info", label: "Sales opportunity", kind: "permit" },
      ],
      open: "network",
      caption: "Developments sized by the homes they bring; towers with no QNBN cable within 1.5 km are on microwave.",
    };
  }, [data, layers, focus]);

  if (error && !data) return <div className="aur-empty">The rollout plan could not be read: {error}</div>;
  if (!data) return <div className="aur-empty aur-scan">Counting homes, buildings and towers by municipality…</div>;
  const n = data.national;
  const d = data.demand;
  const year = data.targets.year ?? 2027;

  return (
    <div className="aur-page ro-root">
      <header className="aur-hero ro-hero">
        <div>
          <div className="aur-eyebrow">
            <Target size={14} aria-hidden="true" /> Network planning · Rollout & demand
          </div>
          <h1>
            Fibre to every home and <span className="aur-gradient-text">every 5G site</span>
          </h1>
          <p>
            {pct1(n.coverage)} of Qatar's {num(n.households)} homes passed against a {pct1(n.target)} target ({pct1(data.targets.urban, 0)} in the urban municipalities, {pct1(data.targets.rural, 0)} in the rural ones, by the {data.targets.by}) · {n.behind} municipalities behind · {num(d.totals.homes)} homes coming in {d.totals.developments} developments. {data.targets.source}
          </p>
        </div>
        <div className="aur-actions">
          {reportAllowed && (
            <a className="aur-btn is-ghost" href={reportHref()} target="_blank" rel="noreferrer">
              <FileText size={15} aria-hidden="true" /> Planning report
            </a>
          )}
          <button type="button" className="aur-btn" onClick={() => onNavigate?.("orchestrator")}>
            <Sparkles size={15} aria-hidden="true" /> Ask the AI Orchestrator
          </button>
        </div>
      </header>

      <section className="aur-kpis" aria-label="Rollout at a glance">
        <Kpi label="Homes passed" value={pct1(n.coverage)} note={`${num(n.passed)} of ${num(n.households)} · target ${pct1(n.target)}`} tone={n.gapHomes ? "is-warn" : "is-ok"} />
        <Kpi label="Homes connected" value={num(n.connected)} note={`${pct1(n.takeup)} take-up · target ${pct1(data.targets.takeup, 0)}`} tone={n.takeup >= data.targets.takeup ? "is-ok" : "is-warn"} />
        <Kpi label="Buildings passed" value={num(n.buildings.passed)} note={`${num(n.buildings.connected)} connected · ${num(n.buildings.developments)} coming in developments`} />
        <Kpi label="Towers on fibre" value={`${num(n.towers.fibre)} of ${num(n.towers.total)}`} note={`${n.towers.microwave} on microwave · ${n.towers.awaiting} awaiting fibre`} tone={n.towers.microwave ? "is-warn" : "is-ok"} />
        <Kpi label={`To pass by end-${year}`} value={num(n.toPass2027)} note={`homes, to meet the target once the developments hand over (${pct1(n.coverage2027)} if nothing is built)`} tone={n.toPass2027 ? "is-warn" : "is-ok"} />
        <Kpi label="Sales pipeline" value={qar(d.totals.pipelineQar, true)} note={`${d.totals.opportunities} open opportunities · ${qar(d.totals.weightedQar, true)} weighted`} />
      </section>

      <div className="ro-main">
        <section className="aur-card ro-map-card" aria-label="Demand map">
          <header className="aur-card-head">
            <MapPinned size={16} aria-hidden="true" />
            <h2>Demand map</h2>
            <div className="aur-actions pl-chips" role="group" aria-label="Map layers">
              {[
                ["developments", "Developments"],
                ["dataCentres", "Data centres"],
                ["towers", "Towers"],
                ["opportunities", "Opportunities"],
              ].map(([k, label]) => (
                <button key={k} type="button" className="pl-chip" aria-pressed={layers[k]} onClick={() => setLayers((l) => ({ ...l, [k]: !l[k] }))}>
                  {label}
                </button>
              ))}
              {focus && (
                <button type="button" className="pl-chip" onClick={() => setFocus(null)}>
                  All Qatar
                </button>
              )}
            </div>
          </header>
          <div className="aur-card-body ro-map">{map && <MapSnippet v={map} onOpen={(target) => onNavigate?.("network", target)} />}</div>
        </section>

        <section className="aur-card ro-demand" aria-label="Demand">
          <header className="aur-card-head">
            <Building2 size={16} aria-hidden="true" />
            <h2>Demand</h2>
          </header>
          <div className="aur-card-body">
            <div className="pl-chips ro-tabs" role="tablist" aria-label="Demand">
              {TABS.map(({ id, label, icon: Icon }) => (
                <button key={id} type="button" role="tab" className="pl-chip" aria-selected={tab === id} aria-pressed={tab === id} onClick={() => setTab(id)}>
                  <Icon size={13} aria-hidden="true" /> {label}
                </button>
              ))}
            </div>
            <div className="ro-demand-list" role="tabpanel">
              {tab === "developments" && (
                <ul className="ro-items">
                  {d.developments.map((x) => (
                    <li key={x.id}>
                      <div>
                        <b>{x.name}</b>
                        <small>
                          {x.municipalityName} · {x.kind} · {x.status} · ready {x.rfs}
                        </small>
                      </div>
                      <div className="ro-item-facts">
                        <span className="pl-num">{x.homes ? `${num(x.homes)} homes` : `${num(x.buildings)} plots`}</span>
                        <small className="pl-num">
                          feeder {x.feeder.km} km from {x.feeder.siteName} · {qar(x.feeder.capexQar, true)}
                        </small>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
              {tab === "towers" && (
                <ul className="ro-items">
                  {d.towers.slice(0, 40).map((x) => (
                    <li key={x.id}>
                      <div>
                        <b className="aur-mono">{x.id}</b>
                        <small>
                          {x.operator} {x.tech} · {x.cluster} · hub {x.hubName}
                        </small>
                      </div>
                      <div className="ro-item-facts">
                        <span className={`pl-badge is-${x.state === "awaiting" ? "warn" : "risk"}`}>{x.state === "awaiting" ? "Order in flight" : "On microwave"}</span>
                        <small className="pl-num">
                          {x.cableKm} km from {x.cable}
                        </small>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
              {tab === "opportunities" && (
                <ul className="ro-items">
                  {d.opportunities.map((x) => (
                    <li key={x.id}>
                      <div>
                        <b>{x.title}</b>
                        <small>
                          {x.id} · {x.stage} · {Math.round((x.probability ?? 0) * 100)}% · closes {shortDate(x.closeAt)}
                        </small>
                      </div>
                      <div className="ro-item-facts">
                        <span className="pl-num">{qar(x.valueQar, true)}</span>
                        <small className="pl-num">{qar(x.weightedQar, true)} weighted</small>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
              {tab === "dataCentres" && (
                <ul className="ro-items">
                  {d.dataCentres.map((x) => (
                    <li key={x.id}>
                      <div>
                        <b>{x.name}</b>
                        <small>
                          {x.status}
                          {x.feeder ? ` · new feeder ${x.feeder.km} km from ${x.feeder.siteName}` : " · on QNBN fibre today"}
                        </small>
                      </div>
                      <div className="ro-item-facts">
                        <span className="pl-num">{x.fibres} fibres</span>
                        {x.feeder && <small className="pl-num">{qar(x.feeder.capexQar, true)}</small>}
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </section>
      </div>

      <DemandToOrders data={data} area={data.municipalities.find((m) => m.id === focus) ?? busiestArea(data)} onPick={setFocus} work={work} onOpenWorkflow={onOpenWorkflow} />

      <section className="aur-card ro-table-card" aria-label="Rollout by municipality">
        <header className="aur-card-head">
          <Home size={16} aria-hidden="true" />
          <div>
            <h2>Rollout by municipality</h2>
            <span className="aur-card-sub">homes passed and connected against the target (the line), the end-{year} households once the developments hand over · select one to see its demand</span>
          </div>
        </header>
        <div className="aur-card-body">
          <table className="aur-table ro-table">
            <thead>
              <tr>
                <th>Municipality</th>
                <th>Homes passed</th>
                <th>Connected</th>
                <th className="is-num">Buildings</th>
                <th>Towers on fibre</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {data.municipalities.map((m) => (
                <tr key={m.id} className={focus === m.id ? "is-selected" : ""}>
                  <td>
                    <button type="button" className="ro-row-btn" onClick={() => setFocus(focus === m.id ? null : m.id)} aria-pressed={focus === m.id} aria-label={`${m.name}: show its demand on the map`}>
                      <b>{m.name}</b>
                      <small>
                        {m.kind} · {m.housing}
                      </small>
                    </button>
                  </td>
                  <td>
                    <div className="ro-bar">
                      <FillBar parts={[{ label: "Passed", value: m.passed, tone: STATUS[m.status].tone }]} total={m.households} marker={m.target} markerLabel={`Target ${pct1(m.target, 0)}`} label={`${m.name}: ${pct1(m.coverage)} of homes passed, target ${pct1(m.target, 0)}`} />
                      <span className="pl-num">{pct1(m.coverage)}</span>
                    </div>
                    <small className="ro-sub">
                      {num(m.passed)} of {num(m.households)}
                      {m.gapHomes ? ` · ${num(m.gapHomes)} to target` : ""}
                      {m.developmentHomes2027 ? ` · ${pct1(m.coverage2027)} at end-${year} if not built` : ""}
                    </small>
                  </td>
                  <td>
                    <div className="ro-bar">
                      <FillBar parts={[{ label: "Connected", value: m.connected, tone: "info" }]} total={m.passed} marker={data.targets.takeup} markerLabel={`Take-up target ${pct1(data.targets.takeup, 0)}`} label={`${m.name}: ${pct1(m.takeup)} take-up`} />
                      <span className="pl-num">{pct1(m.takeup, 0)}</span>
                    </div>
                    <small className="ro-sub">{num(m.connected)} homes</small>
                  </td>
                  <td className="is-num">
                    {num(m.buildings.passed)}
                    <small className="ro-sub">{num(m.buildings.connected)} connected</small>
                  </td>
                  <td>
                    <span className="pl-num">
                      {m.towers.fibre} of {m.towers.total}
                    </span>
                    <small className="ro-sub">{[m.towers.microwave ? `${m.towers.microwave} on microwave` : null, m.towers.awaiting ? `${m.towers.awaiting} awaiting` : null].filter(Boolean).join(" · ") || "all on fibre"}</small>
                  </td>
                  <td>
                    <span className={`pl-badge is-${STATUS[m.status].tone}`}>{STATUS[m.status].label}</span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section aria-label="Business case by municipality">
        <h2 className="ro-h2">Business case by municipality</h2>
        <div className="ro-cases">
          {data.municipalities.map((m) => {
            const c = m.case;
            return (
              <article key={m.id} className="aur-card ro-case">
                <header>
                  <b>{m.name}</b>
                  <span className={`pl-badge is-${VERDICT_TONE[c.verdict] ?? "info"}`}>{c.verdict}</span>
                </header>
                <div className="ro-case-main">
                  <span className="ro-case-value">{qar(c.capexQar, true)}</span>
                  <small>capex to pass {plural(c.homes, "home")}{c.parts.towers.towers ? ` and bring ${plural(c.parts.towers.towers, "tower")} onto fibre` : ""}</small>
                </div>
                <dl className="ro-case-facts">
                  <div>
                    <dt>Take-up</dt>
                    <dd>{c.takeupPct}%</dd>
                  </div>
                  <div>
                    <dt>Wholesale a year</dt>
                    <dd>{qar(c.revenueQar, true)}</dd>
                  </div>
                  <div>
                    <dt>Payback</dt>
                    <dd>{c.paybackYears ?? "–"} years</dd>
                  </div>
                  <div>
                    <dt>Homes · towers</dt>
                    <dd>
                      {c.parts.homes.paybackYears ?? "–"} · {c.parts.towers.paybackYears ?? "–"} yrs
                    </dd>
                  </div>
                </dl>
                <ul className="ro-case-lines">
                  {c.lines.map((l) => (
                    <li key={l.label}>
                      <span>{l.label}</span>
                      <span className="pl-num">{qar(l.qar, true)}</span>
                    </li>
                  ))}
                </ul>
              </article>
            );
          })}
        </div>
        <ul className="ro-assumptions">
          {data.assumptions.map((a) => (
            <li key={a}>{a}</li>
          ))}
        </ul>
      </section>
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

const inArea = (list, id) => list.filter((x) => x.municipality === id);
/** The area with the most demand to turn into orders: towers on microwave first (the operators order at once), then homes coming, then behind target. */
function busiestArea(data) {
  const score = (m) => inArea(data.demand.towers, m.id).filter((t) => t.state === "microwave").length * 1000 + inArea(data.demand.developments, m.id).reduce((s, x) => s + (x.homes || x.buildings * 20 || 0), 0) + (m.status === "behind" ? 2000 : 0);
  return [...data.municipalities].sort((a, b) => score(b) - score(a))[0];
}

/** An area's demand beside the AI workforce turning it into orders: the operators' towers, the developers and the customers. */
function DemandToOrders({ data, area: m, onPick, work, onOpenWorkflow }) {
  if (!m) return null;
  const devs = inArea(data.demand.developments, m.id).sort((a, b) => (b.homes || 0) - (a.homes || 0) || b.buildings - a.buildings);
  const towers = inArea(data.demand.towers, m.id);
  const microwave = towers.filter((t) => t.state === "microwave");
  const awaiting = towers.length - microwave.length;
  const shared = microwave.filter((t) => /shared/i.test(t.operator)).length;
  const operators = ["Ooredoo", "Vodafone"].map((op) => [op, microwave.filter((t) => String(t.operator).startsWith(op)).length]).filter(([, n]) => n);
  const homes = devs.reduce((s, x) => s + (x.homes || 0), 0);
  const c = m.case;
  return (
    <section className="aur-card ro-ai" aria-label="Turn demand into orders">
      <header className="aur-card-head">
        <Sparkles size={16} aria-hidden="true" />
        <div>
          <h2>Turn demand into orders</h2>
          <span className="aur-card-sub">choose an area: the AI workforce qualifies its demand, offers the operators fibre for their towers, meets the developers, books the surveys and records the opportunities</span>
        </div>
      </header>
      <div className="aur-card-body">
        <div className="pl-chips ro-areas" role="group" aria-label="Area">
          {data.municipalities.map((x) => (
            <button key={x.id} type="button" className="pl-chip" aria-pressed={x.id === m.id} onClick={() => onPick(x.id)}>
              {x.name}
              {work.get(x.id) ? (
                <>
                  <i className="ro-area-dot" aria-hidden="true" />
                  <span className="wkf-sr">, the agents have it</span>
                </>
              ) : null}
            </button>
          ))}
        </div>
        <div className="ro-ai-grid">
          <div className="ro-ai-facts">
            <div className="ro-ai-head">
              <b>{m.name}</b>
              <span className={`pl-badge is-${STATUS[m.status]?.tone ?? "info"}`}>{STATUS[m.status]?.label ?? m.status}</span>
              <AgentTag mission={work.get(m.id)} />
            </div>
            <p className="ro-ai-line">
              {pct1(m.coverage)} of homes passed against {pct1(m.target, 0)} · {pct1(m.takeup, 0)} take-up · {m.kind}
            </p>
            <dl className="ro-ai-dl">
              <div>
                <dt>Developments</dt>
                <dd>{devs.length ? `${devs.length} · ${num(homes)} homes` : "None"}</dd>
                <small>{devs.length ? devs.slice(0, 2).map((x) => `${x.name} (ready ${x.rfs})`).join(" · ") : "No new development on record"}</small>
              </div>
              <div>
                <dt>Towers on microwave</dt>
                <dd>{microwave.length}</dd>
                <small>{[operators.map(([op, n]) => `${op} ${n}`).join(" · ") || null, shared ? `${shared} shared` : null, awaiting ? `${awaiting} awaiting fibre` : null].filter(Boolean).join(" · ") || "Every tower on fibre"}</small>
              </div>
              <div>
                <dt>Business case</dt>
                <dd>{qar(c.capexQar, true)}</dd>
                <small>
                  {c.paybackYears ?? "–"} years payback · {String(c.verdict).toLowerCase()}
                </small>
              </div>
              <div>
                <dt>Wholesale a year</dt>
                <dd>{qar(c.revenueQar, true)}</dd>
                <small>at {c.takeupPct}% take-up</small>
              </div>
            </dl>
            <p className="pl-source">Lina qualifies the demand, offers Ooredoo and Vodafone the same backhaul price for their towers, writes to the customers with open opportunities nearby and asks the key account manager to meet the developer; Karim books the surveys with Gulf FiberWorks.</p>
          </div>
          <WorkforcePanel key={m.id} compact title={`Turn ${m.name}'s demand into orders`} context={{ kind: "rollout", id: m.id, label: `Demand in ${m.name}` }} playbook={{ id: "planning.demand", args: { area: m.id }, label: "Turn demand into orders" }} onOpenWorkflow={onOpenWorkflow} />
        </div>
      </div>
    </section>
  );
}
