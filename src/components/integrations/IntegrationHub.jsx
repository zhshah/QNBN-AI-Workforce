// The Integration Hub: how others work with the AI workforce. The overview shows the doors on open standards (MCP for
// Copilot and other AI assistants, A2A for partners' AI agents, the TM Forum Open APIs for operators' OSS/BSS in the
// telecom edition, webhooks for any business system), who is connected through each, what came through today and what
// it got done, the controls every door shares and the Microsoft Cloud underneath. Each door has its own page: Copilot &
// MCP (copilot/CopilotPage.jsx), partner agents (agentic/AgentMesh.jsx, with a partner agent's message to this
// workforce tried below), the TM Forum Open APIs (below) and webhooks (signals/SignalsPage.jsx).
import { lazy, Suspense, useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ArrowDownLeft, ArrowRight, ArrowUpRight, Bot, Brain, Building2, Cable, Check, CircleCheck, CircleX, Copy, Database, ExternalLink, FileText, KeyRound, LoaderCircle, Mail, Map as MapIcon, MessageCircle, MessageSquare, Mic, Network, Orbit, Phone, Play, PlugZap, Search, Send, Server, ShieldCheck, Terminal, Users, Waypoints, Webhook } from "lucide-react";
import { api } from "../../api.js";
import { logoOfOrg, useBrands } from "../../brandLogos.js";
import { can, useAccess, visibleTabs } from "../access/accessStore.js";
import { Note, ago, num, plural, useAgentic } from "../agentic/agenticKit.jsx";
import AgentMesh from "../agentic/AgentMesh.jsx";
import BrandMark from "../BrandMark.jsx";
import CopilotPage from "../copilot/CopilotPage.jsx";
import GitHubMark from "../deploy/GitHubMark.jsx";
import SignalsPage from "../signals/SignalsPage.jsx";
import { HUB_TABS } from "../shell/nav.js";
import TeamsMark from "../teams/TeamsMark.jsx";
import DemoText from "../DemoText.jsx";
import "../agentic/agentic.css";
import "./hub.css";

const EventsPage = lazy(() => import("./EventsPage.jsx"));
const ActionsPage = lazy(() => import("./ActionsPage.jsx"));
const WebhooksPage = lazy(() => import("./WebhooksPage.jsx"));

const ICONS = { brain: Brain, mic: Mic, search: Search, file: FileText, building: Building2, mail: Mail, database: Database, server: Server, map: MapIcon, phone: Phone, message: MessageSquare, whatsapp: MessageCircle };
// The official Microsoft product icons (public/ms-icons) of the services that have one.
const MS_ICON = { openai: "openai", voicelive: "speech", search: "ai-search", docintel: "document-intelligence", d365: "d365", fabric: "fabric", sql: "sql", "acs-voice": "acs", "acs-messaging": "acs" };
const DOOR_ICON = { mcp: PlugZap, a2a: Waypoints, tmf: Terminal, webhooks: Webhook };
const DOOR_SHORT = { mcp: "MCP", a2a: "A2A", tmf: "TM Forum", webhooks: "Webhook" };
const PARTY_ICON = { key: KeyRound, people: Users, partner: Bot, caller: Bot, listener: Send, system: Webhook, ready: Cable };
const PARTY_ORDER = { live: 0, connected: 1, ready: 2 };
const STATE_LABEL = { ok: "Healthy", degraded: "Degraded", down: "Down", idle: "Idle", reconnecting: "Reconnecting" };
// Older links to the Hub's pages.
const ALIAS = { systems: "overview", signals: "webhooks", mcp: "copilot" };
const clock = (iso) => (iso ? new Date(iso).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Qatar" }) : "");
const timeOfDay = (iso) => (iso ? new Date(iso).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", second: "2-digit", timeZone: "Asia/Qatar" }) : "");

function ServiceIcon({ id, icon, size = 15 }) {
  const logoOf = useBrands();
  if (MS_ICON[id]) return <img className="hub-logo" src={`/ms-icons/${MS_ICON[id]}.svg`} alt="" width={size + 3} height={size + 3} aria-hidden="true" />;
  if (icon === "teams") return <TeamsMark size={size + 2} />;
  // Microsoft 365 has no icon in the set: the Microsoft logo from the organisations' registry.
  const microsoft = id === "m365" ? logoOf("Microsoft") : null;
  if (microsoft) return <img className="hub-logo" src={microsoft} alt="" width={size + 3} height={size + 3} aria-hidden="true" />;
  const Icon = ICONS[icon] ?? Cable;
  return <Icon size={size} aria-hidden="true" />;
}

/**
 * Who comes in, as people recognise them: an organisation's logo (Admin › Organisation logos) or its initials for a
 * partner's agent, a Microsoft product's mark for Copilot and the Foundry, GitHub's for GitHub Copilot, and the kind's
 * icon for the rest (a key, a listener, a system with no logo on record).
 */
function PartyMark({ party, size = 22 }) {
  useBrands();
  if (party.kind === "partner" || party.kind === "caller") return <BrandMark name={party.name} size={size} />;
  if (/foundry/i.test(party.name)) return <img className="hub-logo" src="/ms-icons/foundry.svg" alt="" width={size - 4} height={size - 4} aria-hidden="true" />;
  if (/github/i.test(party.name)) return <GitHubMark size={size - 6} />;
  const product = /copilot|agent 365|power automate|power apps|teams|azure/i.test(party.name) ? logoOfOrg("Microsoft") : null;
  const logo = product ?? logoOfOrg(party.name);
  if (logo) return <BrandMarkImage src={logo} size={size} />;
  const Icon = PARTY_ICON[party.kind] ?? Cable;
  return <Icon size={14} aria-hidden="true" />;
}

const BrandMarkImage = ({ src, size }) => (
  <span className="brand-mark has-logo" style={{ "--brand-size": `${size}px` }} aria-hidden="true">
    <img src={src} alt="" loading="lazy" />
  </span>
);

function CopyText({ value, label }) {
  const [done, setDone] = useState(false);
  if (!value) return null;
  const copy = () =>
    navigator.clipboard
      ?.writeText(value)
      .then(() => {
        setDone(true);
        setTimeout(() => setDone(false), 1400);
      })
      .catch(() => {});
  return (
    <button type="button" className="hub-copy" title={`Copy ${label}`} aria-label={`Copy ${label}`} onClick={copy}>
      <code>{value}</code>
      {done ? <Check size={12} aria-hidden="true" /> : <Copy size={12} aria-hidden="true" />}
    </button>
  );
}

// ---------- who comes in, through which door, to what ----------

/**
 * The flow from the parties outside, through the doors, to the workforce and the systems of record it works in. Each
 * door shows its live parties first, at most three; a line carries dots while traffic flows (the last 15 minutes).
 */
function FlowMap({ data, onTab }) {
  const box = useRef(null);
  const nodes = useRef(new Map());
  const [paths, setPaths] = useState([]);
  const reg = (id) => (el) => {
    if (el) nodes.current.set(id, el);
    else nodes.current.delete(id);
  };
  const parties = useMemo(
    () =>
      data.doors.flatMap((d) => {
        const sorted = [...d.parties].sort((a, b) => PARTY_ORDER[a.state] - PARTY_ORDER[b.state]);
        const shown = sorted.slice(0, 3).map((p) => ({ ...p, door: d.id, key: `${d.id}|${p.id}` }));
        return sorted.length > 3 ? [...shown, { key: `${d.id}|more`, door: d.id, name: `and ${sorted.length - 3} more`, state: "connected", kind: "more" }] : shown;
      }),
    [data.doors],
  );
  const links = useMemo(
    () => [
      ...parties.map((p) => ({ from: `p:${p.key}`, to: `d:${p.door}`, state: p.state === "live" ? "live" : p.state === "ready" ? "ready" : "idle" })),
      ...data.doors.map((d) => ({ from: `d:${d.id}`, to: "core", state: d.state === "live" ? "live" : "idle" })),
      ...data.records.map((r) => ({ from: "core", to: `r:${r.id}`, state: r.calls15m > 0 && r.state !== "reconnecting" ? "live" : "idle" })),
    ],
    [parties, data.doors, data.records],
  );
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return undefined;
    const measure = () => {
      const root = el.getBoundingClientRect();
      const at = (id, side) => {
        const r = nodes.current.get(id)?.getBoundingClientRect();
        return r ? { x: (side === "out" ? r.right : r.left) - root.left, y: r.top + r.height / 2 - root.top } : null;
      };
      setPaths(
        links
          .map((l) => {
            const a = at(l.from, "out");
            const b = at(l.to, "in");
            if (!a || !b) return null;
            const dx = Math.max(24, (b.x - a.x) / 2);
            return { ...l, key: `${l.from}>${l.to}`, d: `M ${a.x} ${a.y} C ${a.x + dx} ${a.y}, ${b.x - dx} ${b.y}, ${b.x} ${b.y}` };
          })
          .filter(Boolean),
      );
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [links]);

  return (
    <div ref={box} className="hub-flow">
      <svg className="hub-flow-lines" aria-hidden="true">
        {paths.map((p) => (
          <g key={p.key} className={`hub-link is-${p.state}`}>
            <path d={p.d} />
            {p.state === "live" && (
              <circle r="3" className="hub-link-dot">
                <animateMotion dur="2.4s" repeatCount="indefinite" path={p.d} />
              </circle>
            )}
          </g>
        ))}
      </svg>
      <div className="hub-flow-col">
        <h3>Who comes in</h3>
        {parties.map((p) => {
          const line = p.kind === "more" ? null : p.state === "ready" ? "Ready to connect" : p.hosted ? "Demo agent hosted here" : p.count != null ? `${num(p.count)} ${p.unit}` : "Connected";
          return (
            <div key={p.key} ref={reg(`p:${p.key}`)} className={`hub-party is-${p.state}${p.kind === "more" ? " is-more" : ""}`} title={p.sub ? `${p.name} · ${p.sub}` : p.name}>
              {p.kind !== "more" && <PartyMark party={p} />}
              <span>
                <b>{p.name}</b>
                {line && <small>{line}</small>}
              </span>
            </div>
          );
        })}
      </div>
      <div className="hub-flow-col is-doors">
        <h3>Through a door</h3>
        {data.doors.map((d) => {
          const Icon = DOOR_ICON[d.id] ?? Cable;
          return (
            <button key={d.id} ref={reg(`d:${d.id}`)} type="button" className={`hub-door-node is-${d.state}`} onClick={() => onTab(d.tab)} title={`${d.standard} · open ${d.name}`}>
              <Icon size={16} aria-hidden="true" />
              <span>
                <b>{d.name}</b>
                <small>{d.state === "live" ? "Live now" : d.last ? `Last ${ago(d.last)}` : "Open · nothing yet"}</small>
              </span>
            </button>
          );
        })}
      </div>
      <div className="hub-flow-col is-core">
        <h3>To the workforce</h3>
        <div ref={reg("core")} className="hub-core-node">
          <Orbit size={22} aria-hidden="true" />
          <b>{data.workforce.name}</b>
          <small>{data.workforce.agents} AI agents · the same rules, approvals and audit for every door</small>
        </div>
      </div>
      <div className="hub-flow-col">
        <h3>Into the records</h3>
        {data.records.map((r) => (
          <div key={r.id} ref={reg(`r:${r.id}`)} className={`hub-record is-${r.state}`} title={`${r.label} · ${r.sub} · ${r.status ?? STATE_LABEL[r.state]}`}>
            <ServiceIcon id={r.id} icon={r.icon} />
            <span>
              <b>{r.label}</b>
              <small>{r.status ?? (r.calls15m ? `${plural(r.calls15m, "call")} · 15 min` : r.today ? `${plural(r.today, "call")} today` : STATE_LABEL[r.state])}</small>
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

// ---------- the doors ----------

function DoorCard({ door, onTab }) {
  const Icon = DOOR_ICON[door.id] ?? Cable;
  const [all, setAll] = useState(false);
  const shown = all ? door.can : door.can.slice(0, 6);
  return (
    <article className={`aur-card hub-door is-${door.state}`}>
      <header className="hub-door-head">
        <span className="hub-door-icon">
          <Icon size={18} aria-hidden="true" />
        </span>
        <div>
          <h3>{door.name}</h3>
          <small>{door.standard}</small>
        </div>
        <span className={`aur-badge ${door.state === "live" ? "is-ok" : "is-info"}`}>{door.state === "live" ? "Live now" : "Open"}</span>
      </header>
      <p className="hub-door-who">{door.who}</p>
      <div className="hub-door-figures">
        {door.figures.map(([n, label]) => (
          <span key={label}>
            <strong>{num(n)}</strong>
            <small>{label}</small>
          </span>
        ))}
      </div>
      <div className="hub-door-can">
        <b>They can</b>
        <ul>
          {shown.map((c) => (
            <li key={c.name ?? c.title} className={c.act ? "is-act" : undefined} title={c.act ? "Acts: needs a key that may act, and the person's permission" : undefined}>
              {c.title}
            </li>
          ))}
          {door.can.length > 6 && (
            <li className="is-more">
              <button type="button" className="link-button" onClick={() => setAll((x) => !x)}>
                {all ? "Fewer" : `+${door.can.length - 6} more`}
              </button>
            </li>
          )}
        </ul>
      </div>
      <dl className="hub-door-meta">
        <dt>Endpoint</dt>
        <dd>
          <CopyText value={door.endpoint} label={`the ${door.name} endpoint`} />
        </dd>
        {door.internalEndpoint && (
          <>
            <dt>Inside the network</dt>
            <dd>
              <CopyText value={door.internalEndpoint} label={`the ${door.name} endpoint inside the network`} />
            </dd>
          </>
        )}
        {door.card && (
          <>
            <dt>Agent card</dt>
            <dd>
              <CopyText value={door.card} label="the agent card's address" />
            </dd>
          </>
        )}
        <dt>Sign-in</dt>
        <dd>{door.auth}</dd>
      </dl>
      <footer>
        <button type="button" className="aur-btn is-small" onClick={() => onTab(door.tab)}>
          Open {door.name} <ArrowRight size={13} aria-hidden="true" />
        </button>
      </footer>
    </article>
  );
}

// ---------- everything that came through ----------

function Feed({ feed, doors, onOpenWorkflow }) {
  const [door, setDoor] = useState("all");
  const [tests, setTests] = useState(true);
  const rows = feed.filter((r) => (door === "all" || r.door === door) && (tests || !r.test));
  return (
    <section className="aur-card hub-feed">
      <header className="aur-card-head">
        <Network size={17} aria-hidden="true" />
        <h2>Through the doors</h2>
        <div className="hub-feed-filter" role="tablist" aria-label="Door">
          {[{ id: "all", name: "All" }, ...doors].map((d) => (
            <button key={d.id} type="button" role="tab" aria-selected={door === d.id} className={door === d.id ? "is-on" : undefined} onClick={() => setDoor(d.id)}>
              {d.id === "all" ? "All" : DOOR_SHORT[d.id]}
            </button>
          ))}
          <label className="hub-feed-tests">
            <input type="checkbox" checked={tests} onChange={(e) => setTests(e.target.checked)} /> Tests
          </label>
        </div>
      </header>
      <div className="aur-card-body">
        {rows.length ? (
          <ul className="hub-feed-list">
            {rows.map((r) => (
              <li key={r.id} className={r.ok ? undefined : "is-bad"}>
                <time>{clock(r.at)}</time>
                <span className={`hub-dir is-${r.dir}`} title={r.dir === "in" ? "Into the workforce" : "Out to a partner or listener"}>
                  {r.dir === "in" ? <ArrowDownLeft size={13} aria-hidden="true" /> : <ArrowUpRight size={13} aria-hidden="true" />}
                </span>
                <span className="hub-feed-door">{DOOR_SHORT[r.door]}</span>
                <div className="hub-feed-main">
                  <b>
                    {r.party} <span>· {r.what}</span>
                  </b>
                  <small>{[r.as && `as ${r.as}`, r.detail].filter(Boolean).join(" · ")}</small>
                </div>
                <span className="hub-feed-out">
                  {r.test && <i>test</i>}
                  {r.missionId ? (
                    <button type="button" className="link-button" onClick={() => onOpenWorkflow?.(r.missionId)}>
                      <ExternalLink size={11} aria-hidden="true" /> {r.missionId}
                    </button>
                  ) : r.record ? (
                    <code>{r.record}</code>
                  ) : r.ok ? (
                    <CircleCheck size={14} className="is-ok" aria-label="Done" />
                  ) : (
                    <CircleX size={14} className="is-bad" aria-label="Refused or failed" />
                  )}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <Note>Nothing yet{door === "all" ? "" : ` through ${DOOR_SHORT[door]}`}. Each door's page can send a test.</Note>
        )}
      </div>
    </section>
  );
}

function Governance({ items, onNavigate }) {
  return (
    <section className="aur-card hub-gov">
      <header className="aur-card-head">
        <ShieldCheck size={17} aria-hidden="true" />
        <h2>The same controls on every door</h2>
      </header>
      <div className="aur-card-body">
        <ul>
          {items.map((g) => (
            <li key={g.id}>
              <div>
                <b>{g.title}</b>
                <small>{g.line}</small>
              </div>
              <span>
                <strong>{num(g.figure)}</strong>
                <small>{g.label}</small>
              </span>
            </li>
          ))}
        </ul>
        <button type="button" className="aur-btn is-ghost is-small" onClick={() => onNavigate?.("access", null)}>
          Access management and the audit log <ArrowRight size={13} aria-hidden="true" />
        </button>
      </div>
    </section>
  );
}

function Foundation({ systems, totals, onNavigate }) {
  return (
    <section className="aur-card hub-foundation">
      <header className="aur-card-head">
        <Server size={17} aria-hidden="true" />
        <h2>Underneath: the Microsoft Cloud</h2>
        <span className="aur-badge is-info">
          {num(totals.live)} of {num(totals.systems)} active · 15 min
        </span>
        {totals.attention > 0 && <span className="aur-badge is-warn">{num(totals.attention)} need attention</span>}
        <button type="button" className="aur-btn is-ghost is-small" onClick={() => onNavigate?.("platform", "estate")}>
          Live architecture <ArrowRight size={13} aria-hidden="true" />
        </button>
      </header>
      <div className="aur-card-body">
        <ul className="hub-services">
          {systems.map((s) => (
            <li key={s.id} title={`${s.sub} · ${s.status ?? STATE_LABEL[s.state]}${s.p95 ? ` · p95 ${num(s.p95)} ms` : ""}${s.lastError ? ` · ${s.lastError.message ?? s.lastError}` : ""}`}>
              <i className={`hub-state is-${s.state}`} />
              <ServiceIcon id={s.id} icon={s.icon} size={14} />
              <b>{s.label}</b>
              <small>{s.status ?? (s.calls15m ? `${plural(s.calls15m, "call")} · 15 min` : s.today ? `${plural(s.today, "call")} today` : STATE_LABEL[s.state])}</small>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

function Overview({ data, onTab, onNavigate, onOpenWorkflow }) {
  return (
    <>
      <section className="aur-card hub-flow-card">
        <header className="aur-card-head">
          <Cable size={17} aria-hidden="true" />
          <h2>Who works with the workforce, and through which door</h2>
          <ul className="hub-legend">
            <li className="is-live">Traffic in 15 min</li>
            <li className="is-connected">Connected</li>
            <li className="is-ready">Ready to connect</li>
          </ul>
        </header>
        <div className="aur-card-body">
          <FlowMap data={data} onTab={onTab} />
        </div>
      </section>
      <div className="hub-doors" style={{ "--doors": data.doors.length }}>
        {data.doors.map((d) => (
          <DoorCard key={d.id} door={d} onTab={onTab} />
        ))}
      </div>
      <div className="hub-row">
        <Feed feed={data.feed} doors={data.doors} onOpenWorkflow={onOpenWorkflow} />
        <Governance items={data.governance} onNavigate={onNavigate} />
      </div>
      <Foundation systems={data.systems} totals={data.totals} onNavigate={onNavigate} />
    </>
  );
}

// ---------- a partner's agent writes to this workforce (A2A, inbound) ----------

function InboundA2a({ data, allowed, onOpenWorkflow, onChanged }) {
  const door = data.doors.find((d) => d.id === "a2a");
  const [text, setText] = useState(data.samples?.a2a ?? "");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);
  const [problem, setProblem] = useState(null);
  const send = async () => {
    setBusy(true);
    setProblem(null);
    setResult(null);
    try {
      setResult(await api.copilotTryA2a(text, result?.response?.result?.contextId ?? null));
      onChanged?.();
    } catch (e) {
      if (!e.denied) setProblem(e.message);
    } finally {
      setBusy(false);
    }
  };
  const answer = result?.response?.result ?? null;
  const said = answer?.parts?.find((p) => p.kind === "text")?.text ?? null;
  const facts = answer?.parts?.find((p) => p.kind === "data")?.data ?? null;
  const failed = result?.response?.error?.message ?? null;
  const mission = answer?.metadata?.mission ?? null;
  return (
    <section className="aur-card hub-inbound">
      <header className="aur-card-head">
        <ArrowDownLeft size={17} aria-hidden="true" />
        <h2>A partner's agent writes to {data.workforce.name}</h2>
        <span className="aur-badge is-ai">A2A · message/send</span>
        {door?.card && (
          <a className="aur-badge" href={door.card} target="_blank" rel="noreferrer">
            Our agent card <ExternalLink size={11} aria-hidden="true" />
          </a>
        )}
      </header>
      <div className="aur-card-body hub-inbound-grid">
        <div className="hub-inbound-ask">
          <label htmlFor="hub-a2a-text">The partner agent's message</label>
          <textarea id="hub-a2a-text" rows={4} maxLength={600} value={text} onChange={(e) => setText(e.target.value)} />
          {data.samples?.a2a && <DemoText texts={data.samples.a2a} disabled={busy} onFill={setText} />}
          <div className="aur-actions">
            <button type="button" className="aur-btn" disabled={busy || !allowed || !text.trim()} onClick={send} title={allowed ? "Sends it to this workforce's A2A endpoint, as a partner's agent does" : "Needs the Integrations permission"}>
              {busy ? <LoaderCircle size={14} className="spin" aria-hidden="true" /> : <Send size={14} aria-hidden="true" />} {busy ? "The desk is working on it…" : "Send over A2A"}
            </button>
            {result && <small className="aur-muted">{num(result.ms)} ms · conversation kept for the next message</small>}
          </div>
        </div>
        <div className={`hub-inbound-reply${failed ? " is-bad" : ""}`}>
          {busy ? (
            <span className="aur-muted">
              <LoaderCircle size={14} className="spin" aria-hidden="true" /> Reading the records and handing the work over…
            </span>
          ) : failed ? (
            failed
          ) : said ? (
            <>
              <p>{said}</p>
              {facts?.actions?.length > 0 && (
                <ul>
                  {facts.actions.map((a, i) => (
                    <li key={i} className={a.ok ? undefined : "is-bad"}>
                      {a.ok ? <CircleCheck size={13} aria-hidden="true" /> : <CircleX size={13} aria-hidden="true" />} {a.did}
                      {a.detail ? <small> · {a.detail}</small> : null}
                    </li>
                  ))}
                </ul>
              )}
              {mission && (
                <button type="button" className="link-button" onClick={() => onOpenWorkflow?.(mission)}>
                  <ExternalLink size={12} aria-hidden="true" /> Open mission {mission}
                </button>
              )}
              <details>
                <summary>The JSON-RPC exchange</summary>
                <pre>{JSON.stringify({ request: result.request, response: result.response }, null, 2)}</pre>
              </details>
            </>
          ) : (
            <span className="aur-muted">The reply comes back here, as the partner's agent receives it.</span>
          )}
        </div>
      </div>
    </section>
  );
}

// ---------- TM Forum Open APIs ----------

function presets(sample) {
  return [
    { id: "qualify", api: "TMF645", label: "Can QNBN serve West Bay → DECC?", method: "POST", path: "/serviceQualificationManagement/v4/checkServiceQualification", body: { description: "MWC Doha: a new link for a client's stand", relatedParty: [{ id: "ACC-QIIB", role: "customer" }], serviceQualificationItem: [{ id: "1", service: { serviceSpecification: { id: "P2P-2" }, place: [{ id: "CO-WB", role: "A-end" }, { id: "DECC", role: "B-end" }] } }] } },
    { id: "tickets", api: "TMF621", label: "Open trouble tickets", method: "GET", path: "/troubleTicket/v4/troubleTicket?status=inProgress&limit=5&fields=name,severity,relatedParty,expectedResolutionDate" },
    { id: "failed", api: "TMF638", label: "Services down or rerouted now", method: "GET", path: "/serviceInventory/v4/service?operatingStatus=failed,degraded&limit=5&fields=name,operatingStatus,relatedParty" },
    { id: "cable", api: "TMF639", label: "The West Bay ↔ Msheireb trunk", method: "GET", path: "/resourceInventoryManagement/v4/resource/WB-MS-01" },
    { id: "catalog", api: "TMF620", label: "Products and prices", method: "GET", path: "/productCatalogManagement/v4/productOffering?fields=name,productOfferingPrice&limit=4" },
    { id: "order", api: "TMF622", label: "Order a link for QIIB", method: "POST", path: "/productOrderingManagement/v4/productOrder", body: { description: "Second link to the DECC for the MWC trading-floor demo", relatedParty: [{ id: "ACC-QIIB", role: "customer" }], productOrderItem: [{ id: "1", action: "add", quantity: 1, productOffering: { id: "P2P-2" }, product: { place: [{ id: "CO-WB", role: "A-end" }, { id: "DECC", role: "B-end" }] } }] } },
    sample?.service && { id: "ticket", api: "TMF621", label: "Report a fault from ServiceNow", method: "POST", path: "/troubleTicket/v4/troubleTicket", body: { name: "Intermittent CRC errors on the link since 09:10", description: "Raised by the client's NOC through ServiceNow; light levels look normal", severity: "Minor", channel: { name: "ServiceNow" }, relatedEntity: [{ id: sample.service, "@referredType": "Service" }] } },
    { id: "alarm", api: "TMF642", label: "NMS alarm: fibre cut on LUS-WB-02 (starts the runbook)", method: "POST", path: "/alarmManagement/v4/alarm", body: { alarmType: "communicationsAlarm", perceivedSeverity: "critical", probableCause: "lossOfSignal", specificProblem: "Fibre cut: LOS on all wavelengths, OTDR event at 7.4 km", alarmedObject: { id: "LUS-WB-02" }, sourceSystemId: "Nokia NSP" } },
    { id: "hub", api: "TMF621", label: "Subscribe a webhook to ticket events", method: "POST", path: "/troubleTicket/v4/hub", body: { callback: "https://example.org/althuraya/tmf-events", query: "eventType=TroubleTicketCreateEvent" } },
  ].filter(Boolean);
}

const curlOf = (base, method, path, body) => {
  const lines = [`curl -X ${method} "${base}${path}"`, `  -H "Authorization: Bearer $CONNECTOR_KEY"`];
  if (body != null) lines.push(`  -H "Content-Type: application/json"`, `  -d '${JSON.stringify(body)}'`);
  return lines.join(" \\\n");
};

function TmfConsole({ tmf, allowed, onSent }) {
  const list = useMemo(() => presets(tmf.samples), [tmf.samples]);
  const [preset, setPreset] = useState(list[0]?.id ?? "");
  const [method, setMethod] = useState(list[0]?.method ?? "GET");
  const [path, setPath] = useState(list[0]?.path ?? "/");
  const [body, setBody] = useState(list[0]?.body ? JSON.stringify(list[0].body, null, 2) : "");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);
  const [problem, setProblem] = useState(null);
  const [copied, setCopied] = useState(false);
  const pick = (id) => {
    const p = list.find((x) => x.id === id);
    if (!p) return;
    setPreset(id);
    setMethod(p.method);
    setPath(p.path);
    setBody(p.body ? JSON.stringify(p.body, null, 2) : "");
    setResult(null);
    setProblem(null);
  };
  const parsed = () => {
    if (method === "GET" || method === "DELETE" || !body.trim()) return null;
    return JSON.parse(body);
  };
  const send = async () => {
    setProblem(null);
    let json;
    try {
      json = parsed();
    } catch {
      setProblem("The body is not valid JSON");
      return;
    }
    setBusy(true);
    try {
      const r = await api.integrationsTry({ method, path, body: json });
      setResult(r);
      onSent?.();
    } catch (e) {
      setProblem(e.message);
    } finally {
      setBusy(false);
    }
  };
  const copy = async () => {
    let json = null;
    try {
      json = parsed();
    } catch {
      json = body;
    }
    await navigator.clipboard?.writeText(curlOf(tmf.base, method, path, json)).catch(() => {});
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };
  const tone = !result ? "" : result.status < 300 ? "is-ok" : result.status < 500 ? "is-warn" : "is-bad";
  return (
    <div className="hub-console">
      <div className="hub-presets" role="list">
        {list.map((p) => (
          <button key={p.id} type="button" role="listitem" className={preset === p.id ? "is-on" : ""} onClick={() => pick(p.id)}>
            <i>{p.api}</i> {p.label}
          </button>
        ))}
      </div>
      <div className="hub-request">
        <select value={method} onChange={(e) => setMethod(e.target.value)} aria-label="Method">
          {["GET", "POST", "PATCH", "DELETE"].map((m) => (
            <option key={m}>{m}</option>
          ))}
        </select>
        <span className="hub-root">/tmf-api</span>
        <input value={path} onChange={(e) => setPath(e.target.value)} spellCheck={false} aria-label="Path" />
        <button type="button" className="aur-btn" disabled={busy || !allowed} onClick={send} title={allowed ? "Send the call as a connected OSS/BSS would" : "Needs the Integrations permission"}>
          {busy ? <LoaderCircle size={14} className="spin" /> : <Play size={14} aria-hidden="true" />} Send
        </button>
        <button type="button" className="aur-btn is-ghost is-small" onClick={copy} title="Copy as cURL">
          <Copy size={13} aria-hidden="true" /> {copied ? "Copied" : "cURL"}
        </button>
      </div>
      {method !== "GET" && method !== "DELETE" && <textarea className="hub-body" value={body} onChange={(e) => setBody(e.target.value)} spellCheck={false} rows={8} aria-label="JSON body" />}
      {problem && <Note tone="bad">{problem}</Note>}
      {result && (
        <div className="hub-response">
          <div className="hub-response-head">
            <span className={`aur-badge ${tone}`}>{result.status}</span>
            <code>
              {result.request.method} {result.request.url}
            </code>
            <em>
              {num(result.ms)} ms
              {result.headers?.["X-Total-Count"] ? ` · ${result.headers["X-Result-Count"]} of ${result.headers["X-Total-Count"]}` : ""}
            </em>
          </div>
          <pre>{result.body == null ? "(no content)" : JSON.stringify(result.body, null, 2)}</pre>
        </div>
      )}
    </div>
  );
}

function Events({ tmf, allowed, onChanged }) {
  const [testing, setTesting] = useState(null);
  const verified = new Set((tmf.receipts ?? []).filter((r) => r.verified).map((r) => r.eventId));
  const test = async (id) => {
    setTesting(id);
    try {
      await api.integrationsTestListener(id);
      onChanged?.();
    } finally {
      setTesting(null);
    }
  };
  return (
    <div className="hub-events">
      <section className="aur-card">
        <header className="aur-card-head">
          <Webhook size={17} />
          <h2>Listeners</h2>
          <span className="aur-badge is-ai">TMF hub · HMAC-SHA256 signed</span>
        </header>
        <ul className="hub-listeners">
          {tmf.listeners.map((l) => (
            <li key={l.id}>
              <i className={`hub-state is-${l.paused ? "down" : l.failed && !l.delivered ? "degraded" : l.delivered ? "ok" : "idle"}`} />
              <div>
                <b>{l.sandbox ? "Sandbox listener (built in)" : l.callback}</b>
                <small>
                  {l.api} · {l.query || "every event"} · {num(l.delivered)} delivered{l.failed ? ` · ${num(l.failed)} failed` : ""}
                  {l.lastAt ? ` · last ${ago(l.lastAt)}` : ""}
                </small>
              </div>
              <button type="button" className="aur-btn is-ghost is-small" disabled={!allowed || testing === l.id} onClick={() => test(l.id)}>
                {testing === l.id ? <LoaderCircle size={12} className="spin" /> : <Send size={12} aria-hidden="true" />} Test
              </button>
            </li>
          ))}
        </ul>
      </section>
      <section className="aur-card">
        <header className="aur-card-head">
          <Send size={17} />
          <h2>Deliveries</h2>
          <span className="aur-badge is-info">{num(tmf.stats.delivered24h)} delivered · {num(tmf.stats.failed24h)} failed today</span>
        </header>
        {tmf.deliveries.length ? (
          <ul className="hub-deliveries">
            {tmf.deliveries.slice(0, 12).map((d) => (
              <li key={d.id} className={d.ok ? "is-ok" : "is-bad"}>
                <time>{timeOfDay(d.at)}</time>
                {d.ok ? <CircleCheck size={14} aria-hidden="true" /> : <CircleX size={14} aria-hidden="true" />}
                <div>
                  <b>{d.eventType}</b>
                  <small>
                    {d.title} → {d.target} · {d.status || "no answer"} · {num(d.ms)} ms{d.attempt > 1 ? " · retry" : ""}{d.test ? " · test" : ""}
                    {verified.has(d.eventId) ? " · signature verified" : ""}
                    {d.error ? ` · ${d.error}` : ""}
                  </small>
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <Note>No events yet: a ticket, an order or an alarm, from any channel, publishes one.</Note>
        )}
      </section>
    </div>
  );
}

function Tmf({ tmf, allowed, onChanged, onKeys }) {
  return (
    <>
      <section className="aur-card hub-tmf">
        <header className="aur-card-head">
          <Terminal size={17} />
          <h2>TM Forum Open APIs</h2>
          <span className="aur-badge is-ok">{num(tmf.stats.calls24h)} calls today</span>
          <span className="aur-badge is-ai">TMF630 REST · filters · fields · paging</span>
        </header>
        <div className="hub-tmf-grid">
          <ul className="hub-apis">
            {tmf.apis.map((a) => (
              <li key={a.id}>
                <i>{a.id}</i>
                <div>
                  <b>{a.name}</b>
                  <code>{a.path}</code>
                  <small>
                    {a.operations.join(" · ")}
                    {a.events.length ? ` · ${plural(a.events.length, "event type")}` : ""}
                  </small>
                </div>
                <em>{num(a.calls24h)}</em>
              </li>
            ))}
          </ul>
          <TmfConsole tmf={tmf} allowed={allowed} onSent={onChanged} />
        </div>
      </section>
      <Events tmf={tmf} allowed={allowed} onChanged={onChanged} />
      <section className="aur-card hub-connect">
        <header className="aur-card-head">
          <ShieldCheck size={17} />
          <h2>Connect an OSS/BSS in three steps</h2>
        </header>
        <ol>
          <li>
            <b>Create a connector key</b>
            <span>
              Copilot & MCP › Connector keys, client “An OSS/BSS (TM Forum Open APIs)”. The key acts as the person who created it, within that person’s roles: read-only keys read; changes need a key that may ask and act.
            </span>
            <button type="button" className="aur-btn is-ghost is-small" onClick={onKeys}>
              <KeyRound size={13} aria-hidden="true" /> Connector keys
            </button>
          </li>
          <li>
            <b>Call the APIs</b>
            <code>{curlOf(tmf.base, "GET", "/troubleTicket/v4/troubleTicket?status=inProgress", null)}</code>
          </li>
          <li>
            <b>Subscribe to events</b>
            <span>
              POST a callback to an API’s hub (…/hub). Every event is posted with <code>X-Signature-256: sha256=HMAC(secret, body)</code>; the secret is returned once, at registration. A TMF642 alarm starts the matching runbook at once.
            </span>
          </li>
        </ol>
      </section>
    </>
  );
}

// ---------- the page ----------

export default function IntegrationHub({ section, onSection, onNavigate, onOpenWorkflow }) {
  useAccess();
  const load = useCallback(() => api.integrations(), []);
  const { data, error, refresh } = useAgentic("integrations", load, { every: 5_000 });
  // "overview", a door's page, or "partners:<id>" (one partner's agent open).
  const [asked, partnerId = null] = String(section ?? "overview").split(":");
  const page = ALIAS[asked] ?? asked;

  if (error && !data) return <Note tone="bad">{error}</Note>;
  if (!data) return <div className="ag-thinking"><span className="aur-orb is-busy" /> Connecting…</div>;
  const telecom = data.edition === "telecom";
  const tabs = visibleTabs("integrations", HUB_TABS.filter((t) => !t.editions || t.editions.includes(data.edition)));
  const tab = tabs.some((t) => t.id === page) ? page : (tabs[0]?.id ?? "overview");
  const allowed = can("integrations.manage");
  const k = data.kpis;
  const count = { copilot: data.standards.mcp.tools, partners: data.standards.a2a.partners, tmf: data.standards.tmf?.apis, webhooks: data.standards.signals.connectors };

  return (
    <div className="ag-page hub-page">
      {tab === "overview" && (
        <section className="aur-hero hub-hero">
          <div>
            <div className="aur-eyebrow">
              <Cable size={14} /> Agentic OS · Integration Hub
            </div>
            <h1>Open to Copilot, partners' agents and every system</h1>
            <p>{data.doors.length} doors on open standards; whoever comes in works with the same agents, rules, approvals and audit trail.</p>
            <div className="ag-hero-meta">
              <span className="aur-badge is-ai">{plural(k.received, "request")} in today</span>
              <span className="aur-badge is-ok">{num(k.work)} turned into work</span>
              <span className="aur-badge is-info">{plural(k.parties, "connected party", "connected parties")}</span>
              {k.refused > 0 && <span className="aur-badge is-warn">{num(k.refused)} refused or failed</span>}
            </div>
          </div>
        </section>
      )}

      <nav className="ag-tabs" role="tablist" aria-label="Integration Hub">
        {tabs.map((t) => (
          <button key={t.id} type="button" role="tab" aria-selected={tab === t.id} onClick={() => onSection?.(t.id)} title={t.sub}>
            <t.icon size={15} aria-hidden="true" /> {t.label}
            {count[t.id] != null && <i>{num(count[t.id])}</i>}
          </button>
        ))}
      </nav>

      {tab === "overview" && <Overview data={data} onTab={(id) => onSection?.(id)} onNavigate={onNavigate} onOpenWorkflow={onOpenWorkflow} />}
      {tab === "copilot" && <CopilotPage onOpenWorkflow={onOpenWorkflow} />}
      {tab === "partners" && (
        <>
          <InboundA2a data={data} allowed={allowed} onOpenWorkflow={onOpenWorkflow} onChanged={refresh} />
          <AgentMesh focus={partnerId} />
        </>
      )}
      {tab === "tmf" && telecom && <Tmf tmf={data.tmf} allowed={allowed} onChanged={refresh} onKeys={() => onSection?.("copilot")} />}
      {tab === "webhooks" && <SignalsPage onOpenWorkflow={onOpenWorkflow} onSection={(id) => onSection?.(id)} />}
      {tab === "events" && (
        <Suspense fallback={<div className="ag-thinking"><span className="aur-orb is-busy" /> Loading the events…</div>}>
          <EventsPage onNavigate={onNavigate} onOpenWorkflow={onOpenWorkflow} />
        </Suspense>
      )}
      {tab === "actions" && (
        <Suspense fallback={<div className="ag-thinking"><span className="aur-orb is-busy" /> Loading the actions…</div>}>
          <ActionsPage onNavigate={onNavigate} />
        </Suspense>
      )}
      {tab === "outbound" && (
        <Suspense fallback={<div className="ag-thinking"><span className="aur-orb is-busy" /> Loading the webhooks…</div>}>
          <WebhooksPage onNavigate={onNavigate} />
        </Suspense>
      )}
    </div>
  );
}
