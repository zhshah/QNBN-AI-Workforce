import { useCallback, useEffect, useMemo, useState } from "react";
import { ArrowRight, Braces, Globe, Link2, Send, ShieldCheck, Trash2, Waypoints } from "lucide-react";
import { api } from "../../api.js";
import { AgentOrb, ago, Lead, Note, plural, timeOf, useAgentic } from "./agenticKit.jsx";
import { useBrands } from "../../brandLogos.js";
import "./agentic.css";
import { agentLine } from "../agentIdentity.js";

/**
 * Partner agents (A2A), the Integration Hub's second page: other organisations' AI agents the workforce works with over
 * the Agent2Agent protocol. Missions reach them in their partner steps, the AI Orchestrator consults them while it plans,
 * goals' interventions call them; here a person sees every exchange, talks to a partner's agent and adds a real one.
 */

/** A JSON-RPC message as kept (cut at a few KB), indented when it is whole. */
function pretty(text) {
  try {
    return JSON.stringify(JSON.parse(text), null, 2);
  } catch {
    return text;
  }
}

const W = 1000;
const H = 600;
const CX = W / 2;
const CY = H / 2;

/** Our organisation in the middle (its agents on the inner ring), partners' agents around it; live exchanges flow. */
function MeshGraph({ data, selected, onSelect }) {
  const logoOf = useBrands();
  const partners = data.partners;
  const agents = data.agents.slice(0, 14);
  const recent = useMemo(() => {
    const cutoff = Date.now() - 5 * 60_000;
    return new Set(data.exchanges.filter((e) => Date.parse(e.at) > cutoff).map((e) => e.partner));
  }, [data.exchanges]);
  const working = new Set(data.exchanges.filter((e) => e.state === "working").map((e) => e.partner));
  const at = (i, n, rx, ry, offset = -Math.PI / 2) => {
    const a = offset + (i * 2 * Math.PI) / Math.max(1, n);
    return [CX + rx * Math.cos(a), CY + ry * Math.sin(a)];
  };
  return (
    <div className="ag-mesh">
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="The Agent Mesh: this organisation's agents and its partners' agents">
        <defs>
          <radialGradient id="ag-core" cx="40%" cy="35%" r="70%">
            <stop offset="0%" stopColor="#c7d7ff" />
            <stop offset="45%" stopColor="#5b8cff" />
            <stop offset="100%" stopColor="#312e81" />
          </radialGradient>
        </defs>
        {partners.map((p, i) => {
          const [x, y] = at(i, partners.length, 395, 230);
          const d = `M${CX},${CY} Q${(CX + x) / 2 + (y - CY) * 0.18},${(CY + y) / 2 - (x - CX) * 0.18} ${x},${y}`;
          const active = recent.has(p.id) || selected === p.id;
          return (
            <g key={`e-${p.id}`}>
              <path d={d} className={`ag-mesh-edge${active ? " is-active" : ""}`} />
              {(recent.has(p.id) || working.has(p.id)) && (
                <>
                  <circle r="3.2" className="ag-mesh-particle">
                    <animateMotion dur={working.has(p.id) ? "1.1s" : "2.4s"} repeatCount="indefinite" path={d} />
                  </circle>
                  <circle r="2.4" className="ag-mesh-particle" style={{ filter: "drop-shadow(0 0 6px #a78bfa)" }}>
                    <animateMotion dur={working.has(p.id) ? "1.1s" : "2.4s"} begin="0.6s" repeatCount="indefinite" keyPoints="1;0" keyTimes="0;1" calcMode="linear" path={d} />
                  </circle>
                </>
              )}
            </g>
          );
        })}
        {agents.map((a, i) => {
          const [x, y] = at(i, agents.length, 128, 98);
          return <line key={`l-${a.key}`} x1={CX} y1={CY} x2={x} y2={y} stroke="rgb(91 140 255 / 0.25)" strokeWidth="1" />;
        })}
        <circle cx={CX} cy={CY} r="54" className="ag-mesh-core" />
        <circle cx={CX} cy={CY} r="64" fill="none" stroke="rgb(91 140 255 / 0.4)" strokeWidth="1" strokeDasharray="2 5">
          <animateTransform attributeName="transform" type="rotate" from={`0 ${CX} ${CY}`} to={`360 ${CX} ${CY}`} dur="40s" repeatCount="indefinite" />
        </circle>
        <text x={CX} y={CY - 4} textAnchor="middle" style={{ fill: "#fff", font: "700 13px var(--display)" }}>
          AI Workforce
        </text>
        <text x={CX} y={CY + 13} textAnchor="middle" style={{ fill: "rgb(255 255 255 / 0.75)", font: "500 10px var(--text)" }}>
          {plural(data.agents.length, "agent")}
        </text>
        {agents.map((a, i) => {
          const [x, y] = at(i, agents.length, 128, 98);
          return (
            <g key={a.key}>
              <circle cx={x} cy={y} r="13" fill="rgb(13 20 34 / 0.95)" stroke="rgb(34 211 238 / 0.7)" strokeWidth="1.5" />
              <text x={x} y={y + 4} textAnchor="middle" style={{ fill: "#e9eef8", font: "700 11px var(--display)" }}>
                {a.name.slice(0, 1)}
              </text>
              <title>{agentLine(a)}</title>
            </g>
          );
        })}
        {partners.map((p, i) => {
          const [x, y] = at(i, partners.length, 395, 230);
          const r = 26;
          return (
            <g key={p.id} className={`ag-mesh-node${selected === p.id ? " is-selected" : ""}`} onClick={() => onSelect(p.id)} role="button" tabIndex={0} onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && onSelect(p.id)}>
              <circle cx={x} cy={y} r={r + 7} className="halo" stroke={p.color} />
              {logoOf(p.organisation) ? (
                <>
                  <circle cx={x} cy={y} r={r} fill="#fff" stroke={p.color} strokeWidth="2" />
                  <image href={logoOf(p.organisation)} x={x - r * 0.62} y={y - r * 0.62} width={r * 1.24} height={r * 1.24} preserveAspectRatio="xMidYMid meet" />
                </>
              ) : (
                <>
                  <circle cx={x} cy={y} r={r} fill={p.color} opacity="0.92" />
                  <circle cx={x - 8} cy={y - 9} r="6" fill="rgb(255 255 255 / 0.35)" />
                  <text x={x} y={y + 5} style={{ fill: "#fff", font: "700 13px var(--display)" }}>
                    {p.organisation.replace(/^(The |Public Works Authority \()/, "").slice(0, 2).toUpperCase()}
                  </text>
                </>
              )}
              <text x={x} y={y + r + 22}>{p.name.length > 28 ? `${p.name.slice(0, 27)}…` : p.name}</text>
              <text x={x} y={y + r + 36} className="sub">
                {p.kind}
                {p.exchanges ? ` · ${p.exchanges} msg` : ""}
              </text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}

function Exchange({ e }) {
  const [raw, setRaw] = useState(false);
  return (
    <article className={`ag-exchange${e.state === "failed" ? " is-failed" : ""}`}>
      <div className="ag-row">
        <AgentOrb agentKey={e.from ?? "orchestrator"} name={e.fromName} size={26} />
        <b style={{ fontSize: 13 }}>{e.fromName}</b>
        <ArrowRight size={14} className="aur-muted" />
        <b style={{ fontSize: 13 }}>{e.partnerName}</b>
        <span className="aur-muted" style={{ fontSize: 12 }}>{e.organisation}</span>
        <span className="grow" />
        <span className={`aur-badge ${e.state === "failed" ? "is-bad" : e.state === "working" ? "is-info" : e.state === "rejected" ? "is-warn" : "is-ok"}`}>{e.state === "working" ? "working…" : e.state}</span>
        <span className="aur-muted" style={{ fontSize: 11.5 }}>
          {timeOf(e.at)}
          {e.ms != null ? ` · ${(e.ms / 1000).toFixed(1)} s` : ""}
        </span>
      </div>
      <div className="ag-msg is-out">
        <small>message/send{e.purpose ? ` · ${e.purpose}` : ""}{e.missionId ? ` · ${e.missionId}` : ""}</small>
        {e.text}
      </div>
      {e.removed?.length > 0 && (
        <div className="ag-redacted">
          <ShieldCheck size={14} /> Guardrails removed before sending:
          {e.removed.map((r, i) => (
            <span key={i} className="aur-badge is-warn">
              {r.kind === "customers" ? "another customer" : r.kind}: {r.text}
            </span>
          ))}
        </div>
      )}
      {e.reply && (
        <div className="ag-msg is-in">
          <small>task · {e.state}</small>
          {e.reply}
        </div>
      )}
      {e.error && <div className="ag-error">{e.error}</div>}
      <div className="aur-actions">
        {e.data && Object.keys(e.data).length > 0 && (
          <span className="aur-muted" style={{ fontSize: 11.5 }}>
            Artifact: {Object.keys(e.data).slice(0, 5).join(", ")}
          </span>
        )}
        {(e.request || e.response) && (
          <button type="button" className="aur-btn is-ghost is-small" onClick={() => setRaw((x) => !x)} style={{ marginLeft: "auto" }}>
            <Braces size={13} /> {raw ? "Hide" : "Show"} the A2A JSON-RPC
          </button>
        )}
      </div>
      {raw && (
        <div className="ag-form-row">
          {e.request && <pre className="ag-json">{pretty(e.request)}</pre>}
          {e.response && <pre className="ag-json">{pretty(e.response)}</pre>}
        </div>
      )}
    </article>
  );
}

export default function AgentMesh({ focus = null }) {
  const logoOf = useBrands();
  const load = useCallback(() => api.mesh(), []);
  const { data, error, refresh } = useAgentic("mesh", load, { every: 10_000 });
  const [selected, setSelected] = useState(focus);
  useEffect(() => {
    if (focus) setSelected(focus);
  }, [focus]);
  const [from, setFrom] = useState("");
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const [problem, setProblem] = useState(null);
  const [reply, setReply] = useState(null);
  const [url, setUrl] = useState("");
  const [key, setKey] = useState("");

  if (error && !data) return <Note tone="bad">{error}</Note>;
  if (!data) return <div className="ag-thinking"><span className="aur-orb is-busy" /> Loading the Agent Mesh…</div>;
  const partner = data.partners.find((p) => p.id === (selected ?? data.partners[0]?.id)) ?? null;
  const exchanges = selected ? data.exchanges.filter((e) => e.partner === selected) : data.exchanges;
  const example = partner?.skills?.find((s) => s.examples?.length)?.examples?.[0] ?? (partner ? `Hello ${partner.organisation}: ${partner.skills[0]?.description ?? "can you help"}?` : "");

  const send = async () => {
    if (!partner) return;
    setSending(true);
    setProblem(null);
    setReply(null);
    try {
      setReply(await api.meshSend({ partner: partner.id, agent: from || null, text: text || example }));
      setText("");
      refresh();
    } catch (e) {
      setProblem(e.message);
    } finally {
      setSending(false);
    }
  };
  const register = async () => {
    setProblem(null);
    try {
      await api.meshRegister(url, key || null);
      setUrl("");
      setKey("");
      refresh();
    } catch (e) {
      setProblem(e.message);
    }
  };

  return (
    <div className="ag-page ag-embed">
      <Lead icon={Waypoints} title="Partner agents" use="Missions ask other organisations' AI agents over Agent2Agent (A2A); private data is removed first.">
        <span className="aur-badge is-ai">{data.protocol}</span>
        <span className="aur-badge">{plural(data.partners.length, "partner agent")}</span>
        <span className="aur-badge is-info">{plural(data.stats.today, "exchange")} today</span>
        {data.stats.avgMs != null && <span className="aur-badge">avg {(data.stats.avgMs / 1000).toFixed(1)} s</span>}
        <span className="aur-badge is-warn">{data.stats.redacted} items redacted today</span>
        <a className="aur-badge" href={data.self.card} target="_blank" rel="noreferrer">
          <Globe size={12} /> Our agent card
        </a>
      </Lead>

      {problem && <Note tone="bad">{problem}</Note>}

      <div className="aur-grid">
        <section className="aur-card aur-span-7">
          <header className="aur-card-head">
            <Waypoints size={17} />
            <h2>The mesh, live</h2>
            <span className="aur-card-sub">Glowing links carried messages in the last five minutes · click a partner</span>
          </header>
          <div className="aur-card-body">
            <MeshGraph data={data} selected={selected} onSelect={(id) => setSelected((x) => (x === id ? null : id))} />
          </div>
        </section>

        <div className="aur-span-5 ag-stack" style={{ alignContent: "start" }}>
          {partner && (
            <section className="aur-card" style={{ borderLeft: `3px solid ${partner.color}` }}>
              <header className="aur-card-head">
                <AgentOrb name={partner.organisation} color={partner.color} size={30} logo={logoOf(partner.organisation)} />
                <div>
                  <h2>{partner.name}</h2>
                  <div className="aur-card-sub">
                    {partner.organisation} · {partner.kind}
                  </div>
                </div>
              </header>
              <div className="aur-card-body ag-stack">
                <p className="aur-muted" style={{ margin: 0, fontSize: 12.5 }}>{partner.role}</p>
                <div className="ag-skill-list">
                  {partner.skills.map((s) => (
                    <span key={s.id} className="aur-badge is-info" title={s.description}>
                      {s.name}
                    </span>
                  ))}
                </div>
                <div className="ag-row" style={{ fontSize: 12 }}>
                  <Link2 size={13} className="aur-muted" />
                  <a href={partner.card} target="_blank" rel="noreferrer" className="aur-mono" style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                    {partner.card}
                  </a>
                </div>
                <div className="ag-form">
                  <div className="ag-form-row">
                    <label className="ag-field">
                      <span className="ag-label">From</span>
                      <select className="ag-select" value={from} onChange={(e) => setFrom(e.target.value)}>
                        <option value="">AI Orchestrator</option>
                        {data.agents.map((a) => (
                          <option key={a.key} value={a.key}>
                            {agentLine(a)}
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>
                  <textarea className="ag-textarea" placeholder={example} value={text} onChange={(e) => setText(e.target.value)} maxLength={2000} />
                  <div className="aur-actions">
                    <button type="button" className={`aur-btn${sending ? " aur-scan" : ""}`} disabled={sending} onClick={send}>
                      <Send size={15} /> {sending ? "Waiting for the partner's agent…" : "Send over A2A"}
                    </button>
                  </div>
                  {reply && (
                    <div className="ag-msg is-in aur-glow-border">
                      <small>{partner.name} · {reply.state}</small>
                      {reply.reply}
                    </div>
                  )}
                </div>
              </div>
            </section>
          )}
          <section className="aur-card">
            <header className="aur-card-head">
              <Globe size={17} />
              <h2>Add a partner's agent</h2>
            </header>
            <div className="aur-card-body ag-form">
              <input className="ag-input" placeholder="https://partner.example/a2a (or its agent card URL)" value={url} onChange={(e) => setUrl(e.target.value)} />
              <input className="ag-input" placeholder="The key the partner issued (optional)" value={key} onChange={(e) => setKey(e.target.value)} type="password" autoComplete="off" />
              <div className="aur-actions">
                <button type="button" className="aur-btn is-ghost" disabled={!url.trim()} onClick={register}>
                  Read its agent card and add it
                </button>
              </div>
            </div>
          </section>
        </div>

        <section className="aur-card aur-span-12">
          <header className="aur-card-head">
            <Braces size={17} />
            <h2>Conversations between agents</h2>
            <span className="aur-card-sub">{selected ? `With ${partner?.name}` : "All partners"} · newest first</span>
            {selected && (
              <div className="aur-actions">
                <button type="button" className="aur-btn is-ghost is-small" onClick={() => setSelected(null)}>
                  Show all
                </button>
              </div>
            )}
          </header>
          <div className="aur-card-body ag-stack">
            {exchanges.length ? exchanges.slice(0, 25).map((e) => <Exchange key={e.id} e={e} />) : <div className="aur-empty">No messages yet. Send one above, or let a plan's partner step do it.</div>}
          </div>
        </section>

        <section className="aur-card aur-span-12">
          <header className="aur-card-head">
            <Globe size={17} />
            <h2>Partner agents</h2>
          </header>
          <div className="aur-card-body ag-partners">
            {data.partners.map((p) => (
              <div key={p.id} className="ag-partner" style={{ "--partner": p.color }}>
                <div className="ag-row">
                  <h4 className="grow">{p.name}</h4>
                  {!p.hosted && (
                    <button type="button" className="aur-btn is-ghost is-small" aria-label="Remove" onClick={() => api.meshRemove(p.id).then(refresh, (e) => setProblem(e.message))}>
                      <Trash2 size={13} />
                    </button>
                  )}
                </div>
                <span className="aur-muted">{p.organisation} · {p.kind}{p.hosted ? " · demo partner hosted here" : " · external"}</span>
                <div className="ag-skill-list">
                  {p.skills.map((s) => (
                    <span key={s.id} className="aur-badge" title={s.description}>
                      {s.name}
                    </span>
                  ))}
                </div>
                <span className="aur-muted" style={{ fontSize: 11.5 }}>{p.exchanges ? `${p.exchanges} exchanges · last ${ago(p.lastAt)}` : "No exchanges yet"}</span>
              </div>
            ))}
          </div>
        </section>
      </div>
    </div>
  );
}
