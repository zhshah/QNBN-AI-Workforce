import { useEffect, useMemo, useRef, useState } from "react";
import { Canvas } from "@react-three/fiber";
import { Activity, AlertTriangle, BellRing, Bot, Clapperboard, Cpu, Database, ExternalLink, Eye, EyeOff, Gauge, Home, Minus, Plus, Radio, ShieldCheck, Sparkles, Waves, X } from "lucide-react";
import EstateScene, { HOME } from "./EstateScene.jsx";
import { compact, HEALTH, iconOf, KIND, LENSES, STATE, ZONE_TILES } from "./layout.js";

const QUALITY_KEY = "estate-quality";
const POLL_MS = 4000;

const SERVICE = {
  openai: "Azure OpenAI · GPT",
  voicelive: "Azure AI Voice Live",
  embeddings: "Azure OpenAI embeddings",
  search: "Azure AI Search",
  docintel: "Document Intelligence",
  speech: "Azure Speech",
  foundry: "Microsoft Foundry",
  "acs-calls": "ACS Call Automation",
  "acs-sms": "ACS SMS",
  "acs-whatsapp": "ACS WhatsApp",
  "acs-email": "ACS Email",
  m365: "Microsoft 365 · Graph",
  "d365-service": "D365 Customer Service",
  "d365-sales": "D365 Sales",
  "d365-cc": "D365 Contact Center",
  d365: "Dynamics 365",
  "fabric-ingest": "Fabric streaming ingest",
  "fabric-query": "Fabric KQL query",
  sql: "Azure SQL",
  eventgrid: "Event Grid events",
  queues: "Storage queues",
  files: "Azure Files",
  entra: "Microsoft Entra ID token",
  arm: "Azure Resource Manager",
};

const time = (iso) => new Date(iso).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", second: "2-digit" });

const VERB = { GET: "Read", POST: "Create", PATCH: "Update", PUT: "Write", DELETE: "Delete" };
const ENTITY = { contacts: "contact", cr9ef_guestbookings: "guest booking", incidents: "case", tasks: "task", phonecalls: "phone call", opportunities: "opportunity", annotations: "note", queueitems: "queue item", knowledgearticles: "knowledge article", systemusers: "user", msdyn_ocliveworkitems: "conversation", emails: "email activity" };

/** An integration call in business words; the raw operation stays in the tooltip. */
function describeOp(service, op) {
  if (!op) return "";
  const [method, path = ""] = op.split(" ");
  if (service.startsWith("d365")) {
    if (/WhoAmI/i.test(path)) return "Identity check";
    const entity = path.match(/\/v9\.\d\/([a-z0-9_]+)/i)?.[1];
    if (entity) return `${VERB[method] ?? method} ${ENTITY[entity] ?? entity.replace(/^[a-z0-9]+_/, "").replace(/s$/, "")}`;
  }
  if (/chat\/completions|\/responses/.test(path)) return "Reasoning (chat completion)";
  if (/embeddings/.test(path)) return "Embeddings for search";
  if (/ingest/.test(path)) return `Stream rows${path.match(/ingest\/[^/]+\/([A-Za-z]+)/)?.[1] ? ` to ${path.match(/ingest\/[^/]+\/([A-Za-z]+)/)[1]}` : ""}`;
  if (/\/v1\/rest\/query|\/v2\/rest\/query/.test(path)) return "KQL query";
  if (/documentModels|analyze/i.test(path)) return "Read a passport";
  if (!path && method) return method[0].toUpperCase() + method.slice(1);
  return op;
}

function Spark({ values, color = "#0f6cbd", height = 28 }) {
  if (!values?.length) return null;
  const max = Math.max(1, ...values);
  const w = 120;
  const step = w / Math.max(1, values.length - 1);
  const d = values.map((v, i) => `${i ? "L" : "M"}${(i * step).toFixed(1)},${(height - (v / max) * (height - 3) - 1.5).toFixed(1)}`).join(" ");
  return (
    <svg className="est-spark" viewBox={`0 0 ${w} ${height}`} preserveAspectRatio="none" aria-hidden="true">
      <path d={`${d} L${w},${height} L0,${height} Z`} fill={color} opacity="0.14" />
      <path d={d} fill="none" stroke={color} strokeWidth="1.6" />
    </svg>
  );
}

const MONITOR_LABEL = {
  CpuPercentage: ["CPU", "%"],
  MemoryPercentage: ["Memory", "%"],
  Requests: ["HTTP requests", ""],
  Replicas: ["Replicas", ""],
  RestartCount: ["Restarts", ""],
  TotalCalls: ["Calls", ""],
  TotalErrors: ["Errors", ""],
  TotalTokens: ["Tokens", ""],
  VoiceLiveAudioInputTokens: ["Voice Live audio in", "tokens"],
  VoiceLiveAudioOutputTokens: ["Voice Live audio out", "tokens"],
  Latency: ["Latency", "ms"],
  SearchQueriesPerSecond: ["Queries", "/s"],
  SearchLatency: ["Search latency", "s"],
  ThrottledSearchQueriesPercentage: ["Throttled", "%"],
  dtu_consumption_percent: ["DTU used", "%"],
  cpu_percent: ["CPU", "%"],
  storage_percent: ["Storage", "%"],
  connection_successful: ["Connections", ""],
  APIRequestCallAutomation: ["Call Automation API", ""],
  APIRequestSMS: ["SMS API", ""],
  APIRequestsAdvancedMessaging: ["WhatsApp API", ""],
  AcsCallAutomationCallbackEvent: ["Call callbacks", ""],
};

function Monitor({ monitor }) {
  if (!monitor) return null;
  if (monitor.error) return <p className="est-muted">Azure Monitor: {monitor.error}</p>;
  const rows = Object.entries(monitor.values ?? {}).filter(([, v]) => v.series?.some((x) => x));
  if (!rows.length) return <p className="est-muted">Azure Monitor: no activity in the last 24 hours.</p>;
  return (
    <div className="est-monitor">
      <h4>Azure Monitor · last 24 hours</h4>
      {rows.map(([name, v]) => {
        const [label, unit] = MONITOR_LABEL[name] ?? [name, ""];
        const value = v.agg === "maximum" ? v.peak : v.day;
        return (
          <div key={name} className="est-monitor-row">
            <span>{label}</span>
            <strong>
              {compact(value)}
              {unit ? ` ${unit}` : ""}
              <small>{v.agg === "total" ? " in 24 h" : v.agg === "average" ? " average" : " peak"}</small>
            </strong>
            <Spark values={v.series} />
          </div>
        );
      })}
    </div>
  );
}

function AzureResources({ nodeId, azure }) {
  const [portal, setPortal] = useState({});
  useEffect(() => {
    let stop = false;
    fetch("/api/estate/azure")
      .then((r) => (r.ok ? r.json() : null))
      .then((body) => !stop && body && setPortal(Object.fromEntries(Object.entries(body.resources ?? {}).map(([k, r]) => [k, r?.portal]))))
      .catch(() => {});
    return () => {
      stop = true;
    };
  }, [nodeId]);
  if (!azure?.length) return null;
  return (
    <div className="est-azure">
      <h4>Azure Resource Manager · Resource Health · Azure Monitor</h4>
      {azure.map((r) => {
        const health = HEALTH[r.health] ?? null;
        return (
          <div key={r.key} className="est-azure-row">
            <div>
              <strong>{r.name}</strong>
              <small>
                {r.type?.split("/").at(-1)}
                {r.plan ? ` · ${r.plan}` : ""}
                {r.location ? ` · ${r.location}` : ""}
              </small>
            </div>
            <span className="est-pill" style={{ "--pill": r.running === false ? HEALTH.Degraded.color : HEALTH.Available.color }}>
              {r.state ?? "—"}
            </span>
            {health && (
              <span className="est-pill" style={{ "--pill": health.color }} title="Azure Resource Health">
                {health.label}
              </span>
            )}
            <span className={`est-pill${r.firing ? " is-alarm" : ""}`} style={{ "--pill": r.firing ? HEALTH.Unavailable.color : "#605e5c" }} title="Azure Monitor alert rules on this resource">
              <BellRing size={11} aria-hidden="true" /> {r.firing ? `${r.firing} firing` : `${r.rules} rule${r.rules === 1 ? "" : "s"}`}
            </span>
            {portal[r.key] && (
              <a className="est-portal" href={portal[r.key]} target="_blank" rel="noreferrer" title="Open in the Azure portal">
                <ExternalLink size={12} aria-hidden="true" /> Azure portal
              </a>
            )}
          </div>
        );
      })}
    </div>
  );
}

function NodeCard({ node, live, topology, liveAll, onSelect, onClose }) {
  const state = live?.state ?? "idle";
  const links = topology.edges.filter((e) => e.from === node.id || e.to === node.id);
  const byId = Object.fromEntries(topology.nodes.map((n) => [n.id, n]));
  const icon = iconOf(node.id);
  return (
    <section className="est-card" aria-label={`${node.label} details`}>
      <header>
        {icon ? <img className="est-card-icon" src={icon} alt="" /> : <span className={`est-dot est-${state}`} aria-hidden="true" />}
        <div>
          <small>{KIND[node.kind] ?? "Azure"}{node.type ? ` · ${node.type}` : ""}</small>
          <h3>{node.label}</h3>
          <p>{node.sub}</p>
        </div>
        <button type="button" className="est-close" onClick={onClose} aria-label="Close">
          <X size={16} />
        </button>
      </header>
      <div className={`est-state est-${state}`}>
        <strong>{STATE[state]?.label ?? state}</strong>
        {live?.note && <span>{live.note}</span>}
      </div>
      {(node.resource || node.region || node.sku) && (
        <dl className="est-facts">
          {node.resource && (
            <>
              <dt>Resource</dt>
              <dd>{node.resource}{node.db ? ` / ${node.db}` : ""}</dd>
            </>
          )}
          {node.region && (
            <>
              <dt>Region</dt>
              <dd>{node.region}</dd>
            </>
          )}
          {node.sku && (
            <>
              <dt>Plan</dt>
              <dd>{node.sku}</dd>
            </>
          )}
          {node.rg && (
            <>
              <dt>Resource group</dt>
              <dd>{node.rg}</dd>
            </>
          )}
        </dl>
      )}
      {live?.stats?.length > 0 && (
        <dl className="est-stats">
          {live.stats.map(([k, v]) => (
            <div key={k}>
              <dt>{k}</dt>
              <dd>{typeof v === "number" ? v.toLocaleString("en-US") : v}</dd>
            </div>
          ))}
        </dl>
      )}
      {live?.series?.some((v) => v) && (
        <div className="est-series">
          <h4>Calls per minute · last 15 minutes (measured in the app)</h4>
          <Spark values={live.series} color="#0078d4" height={34} />
        </div>
      )}
      {live?.lastError && (
        <div className="est-error">
          <AlertTriangle size={14} aria-hidden="true" /> {time(live.lastError.at)} · {live.lastError.message}
        </div>
      )}
      <AzureResources nodeId={node.id} azure={live?.azure} />
      <Monitor monitor={live?.monitor} />
      {links.length > 0 && (
        <div className="est-links">
          <h4>Connections</h4>
          <ul>
            {links.map((e) => {
              const other = byId[e.from === node.id ? e.to : e.from];
              const l = liveAll?.edges[e.id];
              return (
                <li key={e.id}>
                  <button type="button" onClick={() => onSelect(other.id)}>
                    <span className={`est-dot est-${l?.state ?? "ok"}`} aria-hidden="true" />
                    <span>
                      {e.from === node.id ? "→" : "←"} {other.label}
                      <small>{e.label}</small>
                    </span>
                    <em>{l?.perMinute ? `${l.perMinute}/min` : ""}</em>
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </section>
  );
}

function Overview({ topology, live, onSelect }) {
  const groups = Object.entries(ZONE_TILES)
    .map(([id, tile]) => ({ id, label: tile.label, accent: tile.accent, nodes: topology.nodes.filter((n) => n.zone === id) }))
    .filter((g) => g.nodes.length);
  const health = live?.health;
  const azure = live?.azure;
  return (
    <section className="est-card est-overview" aria-label="Every resource">
      <header>
        <div>
          <small>Live architecture</small>
          <h3>One integrated system, live</h3>
          <p>Every service the agents use, with Azure's own health, metrics and alerts.</p>
        </div>
      </header>
      {health && (
        <div className="est-health">
          <div className="est-score" style={{ "--score": health.score }}>
            <strong>{health.score}</strong>
            <small>{health.grade}</small>
          </div>
          <ul>
            {health.parts.map((p) => (
              <li key={p.id}>
                <span>
                  {p.label} <em>{p.weight}%</em>
                </span>
                <i style={{ "--w": `${Math.round(p.score * 100)}%` }} />
                <small>{p.detail}</small>
              </li>
            ))}
          </ul>
        </div>
      )}
      {azure && (
        <div className="est-azure-sum">
          <h4>
            <img src="/ms-icons/monitor.svg" alt="" /> Azure Monitor
          </h4>
          <div className="est-azure-grid">
            <div>
              <strong>
                {azure.running}/{azure.resources}
              </strong>
              <small>resources running</small>
            </div>
            <div>
              <strong>{azure.health?.Available ?? 0}</strong>
              <small>available (Resource Health)</small>
            </div>
            <div className={azure.firing?.length ? "is-alarm" : ""}>
              <strong>{azure.firing?.length ?? 0}</strong>
              <small>alerts firing · {azure.rules} rules</small>
            </div>
            <div>
              <strong>{azure.fired7d ?? 0}</strong>
              <small>alerts in 7 days</small>
            </div>
          </div>
          {azure.firing?.slice(0, 3).map((a) => (
            <div key={`${a.name}-${a.startedAt}`} className="est-alert">
              <BellRing size={13} aria-hidden="true" /> <strong>{a.name}</strong> {a.severity} · {a.targetName} · {time(a.startedAt)}
            </div>
          ))}
          {azure.error && <p className="est-muted">Azure: {azure.error}</p>}
        </div>
      )}
      {live?.performance?.length > 0 && (
        <div className="est-perf">
          <h4>
            <Gauge size={13} aria-hidden="true" /> Performance targets
          </h4>
          {live.performance.slice(0, 8).map((p) => (
            <div key={p.id} className={`est-perf-row${p.ok ? "" : " is-miss"}`}>
              <span>{p.label}</span>
              <strong>
                {p.value}
                {p.unit === "%" ? "%" : ` ${p.unit}`}
              </strong>
              <small>target ≤ {p.max} {p.unit}</small>
            </div>
          ))}
        </div>
      )}
      {groups.map((g) => (
        <div key={g.id} className="est-group" style={{ "--zone": g.accent }}>
          <h4>{g.label}</h4>
          <ul>
            {g.nodes.map((n) => {
              const l = live?.nodes[n.id];
              const icon = iconOf(n.id);
              return (
                <li key={n.id}>
                  <button type="button" onClick={() => onSelect(n.id)}>
                    {icon ? <img src={icon} alt="" /> : <span className={`est-dot est-${l?.state ?? "idle"}`} aria-hidden="true" />}
                    <span>{n.label}</span>
                    <em>
                      <i className={`est-dot est-${l?.state ?? "idle"}`} aria-hidden="true" /> {STATE[l?.state]?.label ?? ""}
                    </em>
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </section>
  );
}

const storedQuality = () => {
  try {
    return localStorage.getItem(QUALITY_KEY) === "fast" ? "fast" : "high";
  } catch {
    return "high";
  }
};

export default function Estate() {
  const [topology, setTopology] = useState(null);
  const [live, setLive] = useState(null);
  const [error, setError] = useState(null);
  const [selected, setSelected] = useState(null);
  const [labels, setLabels] = useState(true);
  const [lens, setLens] = useState("traffic");
  const [quality, setQualityState] = useState(storedQuality);
  const api = useRef(null);
  const setQuality = (q) => {
    setQualityState(q);
    try {
      localStorage.setItem(QUALITY_KEY, q);
    } catch {
      // private mode
    }
  };

  useEffect(() => {
    let stopped = false;
    let timer;
    let haveTopology = false;
    // The topology once, then the live state every few seconds (less often while the tab is in the background).
    const tick = async () => {
      try {
        const response = await fetch(haveTopology ? "/api/estate/live" : "/api/estate");
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const body = await response.json();
        if (stopped) return;
        if (haveTopology) setLive(body);
        else {
          setTopology(body.topology);
          setLive(body.live);
          haveTopology = true;
        }
        setError(null);
      } catch (err) {
        if (!stopped) setError(err.message);
      }
      if (!stopped) timer = setTimeout(tick, document.hidden ? POLL_MS * 4 : POLL_MS);
    };
    tick();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, []);

  const byId = useMemo(() => Object.fromEntries((topology?.nodes ?? []).map((n) => [n.id, n])), [topology]);

  if (!topology) return <div className="estate estate-loading">{error ? `Could not load the live architecture: ${error}` : "Loading the live architecture…"}</div>;

  const t = live?.totals;
  const p = live?.process;
  const broken = (t?.down ?? []).map((id) => byId[id]?.label).filter(Boolean);
  const node = selected ? byId[selected] : null;

  return (
    <div className="estate">
      <Canvas className="estate-canvas" shadows dpr={quality === "high" ? [1, 1.75] : [1, 1.25]} gl={{ antialias: true, alpha: true, powerPreference: "high-performance" }} camera={{ position: HOME.position, fov: 34, near: 0.1, far: 300 }}>
        <EstateScene topology={topology} live={live} selected={selected} onSelect={setSelected} quality={quality} labels={labels} api={api} lens={lens} />
      </Canvas>

      <div className="est-lenses" role="tablist" aria-label="Colour the map by">
        {LENSES.map((l) => (
          <button key={l.id} type="button" role="tab" aria-selected={lens === l.id} onClick={() => setLens(l.id)} title={l.hint}>
            {l.label}
          </button>
        ))}
      </div>

      <div className="est-kpis">
        <div className={`est-kpi est-kpi-health${t?.down?.length || live?.azure?.firing?.length ? " is-down" : t?.degraded?.length ? " is-warn" : ""}`}>
          <ShieldCheck size={16} aria-hidden="true" />
          <span>Estate health</span>
          <strong>{live?.health ? `${live.health.score} · ${live.health.grade}` : "…"}</strong>
          <small>{t ? `${t.healthy}/${t.integrations} working · ${live?.azure?.firing?.length ?? 0} alerts` : ""}</small>
        </div>
        <div className="est-kpi">
          <Sparkles size={16} aria-hidden="true" />
          <span>AI tokens today</span>
          <strong>{compact(t?.tokensToday)}</strong>
          <small>GPT · Voice Live · embeddings</small>
        </div>
        <div className="est-kpi">
          <Radio size={16} aria-hidden="true" />
          <span>Live calls · missions</span>
          <strong>
            {t?.liveCalls ?? 0} · {t?.missionsRunning ?? 0}
          </strong>
          <small>{t?.conversationsToday ?? 0} conversations today</small>
        </div>
        <div className="est-kpi">
          <Database size={16} aria-hidden="true" />
          <span>Dynamics 365 requests</span>
          <strong>{compact(t?.d365Writes)}</strong>
          <small>today, all environments</small>
        </div>
        <div className="est-kpi">
          <Waves size={16} aria-hidden="true" />
          <span>Fabric rows streamed</span>
          <strong>{compact(t?.fabricRows)}</strong>
          <small>{t?.fabricPerMinute != null ? `${t.fabricPerMinute} rows a minute` : "since the app started"}</small>
        </div>
        <div className="est-kpi">
          <Cpu size={16} aria-hidden="true" />
          <span>Container</span>
          <strong>{p ? `${p.cpuOfLimitPct ?? 0}% CPU` : "…"}</strong>
          <small>{p ? `${p.rssMb} MB of ${p.memoryLimitMb} MB · loop ${p.loopDelayMs} ms` : ""}</small>
        </div>
      </div>

      {broken.length > 0 && (
        <div className="est-break" role="alert">
          <AlertTriangle size={16} aria-hidden="true" /> Integration break: {broken.join(", ")}. The agents keep working; changes are queued and retried automatically.
        </div>
      )}

      <aside className="est-side">{node ? <NodeCard node={node} live={live?.nodes[node.id]} topology={topology} liveAll={live} onSelect={setSelected} onClose={() => setSelected(null)} /> : <Overview topology={topology} live={live} onSelect={setSelected} />}</aside>

      <section className="est-feed" aria-label="Live activity">
        <h4>
          <Activity size={14} aria-hidden="true" /> Live activity <small>every call the agents make</small>
        </h4>
        <ol>
          {(live?.feed ?? []).slice(0, 9).map((f, i) => (
            <li key={`${f.at}-${i}`} className={f.ok ? "" : "is-bad"}>
              <time>{time(f.at)}</time>
              <strong>{SERVICE[f.service] ?? f.service}</strong>
              <span title={f.op ?? ""}>{describeOp(f.service, f.op) || (f.n > 1 ? `${f.n} events` : "")}</span>
              <em>{f.ms != null ? `${f.ms} ms` : f.ok ? "" : "failed"}</em>
            </li>
          ))}
          {!live?.feed?.length && <li className="est-muted">Waiting for the agents' next call…</li>}
        </ol>
      </section>

      <div className="est-tools" role="toolbar" aria-label="Map">
        <button type="button" onClick={() => api.current?.zoom(1.25)} title="Zoom in" aria-label="Zoom in">
          <Plus size={16} />
        </button>
        <button type="button" onClick={() => api.current?.zoom(0.8)} title="Zoom out" aria-label="Zoom out">
          <Minus size={16} />
        </button>
        <button type="button" onClick={() => api.current?.home()} title="Back to the whole estate" aria-label="Reset the view">
          <Home size={16} />
        </button>
        <button type="button" aria-pressed={labels} onClick={() => setLabels(!labels)} title={labels ? "Hide labels" : "Show labels"} aria-label="Labels">
          {labels ? <Eye size={16} /> : <EyeOff size={16} />}
        </button>
        <button type="button" className={quality === "high" ? "is-on" : ""} aria-pressed={quality === "high"} onClick={() => setQuality(quality === "high" ? "fast" : "high")} title={quality === "high" ? "Cinematic rendering: click for faster rendering" : "Fast rendering: click for cinematic rendering"}>
          <Clapperboard size={15} /> {quality === "high" ? "Cinematic" : "Fast"}
        </button>
      </div>

      <div className="est-legend" aria-label="Legend">
        {lens === "health"
          ? Object.entries(HEALTH).map(([k, h]) => (
              <span key={k}>
                <i className="est-dot" style={{ background: h.color }} /> {h.label}
              </span>
            ))
          : lens === "performance"
            ? [
                ["#13a10e", "p95 ≤ 400 ms"],
                ["#f7630c", "≤ 1.5 s"],
                ["#d13438", "> 1.5 s"],
                ["#c8c6c4", "no calls yet"],
              ].map(([c, l]) => (
                <span key={l}>
                  <i className="est-dot" style={{ background: c }} /> {l}
                </span>
              ))
            : lens === "ai"
              ? [
                  ["#7f5bd6", "Microsoft Foundry and Azure AI"],
                  ["#c8c6c4", "Other services"],
                ].map(([c, l]) => (
                  <span key={l}>
                    <i className="est-dot" style={{ background: c }} /> {l}
                  </span>
                ))
              : ["ok", "idle", "standby", "degraded", "down"].map((s) => (
                  <span key={s}>
                    <i className={`est-dot est-${s}`} /> {STATE[s].label}
                  </span>
                ))}
        <span>
          <Bot size={13} aria-hidden="true" /> {t?.agents ?? 0} AI agents
        </span>
      </div>
    </div>
  );
}
