// AI Command Center: the agents at work (what each one is doing and did, with the details), the seven agents as Al Thuraya's
// seven stars, every operation as it happens, the signals the autopilot acts on, the missions in flight and the day's work.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Activity, Banknote, BedDouble, BellRing, BookOpenText, CarFront, Clock3, Cpu, Eye, Hourglass, Inbox, LayoutGrid, ListChecks, Mail, MessageCircle, MonitorSmartphone, Network, Orbit, PhoneCall, Radar, Radio, Smartphone, Sparkles, Users, Workflow, Wrench } from "lucide-react";
import Avatar, { agentLook, personLook } from "../Avatar.jsx";
import { api } from "../../api.js";
import { useBranding } from "../../branding.jsx";
import { Quoted } from "../../vocab.js";
import { FINAL, STATUS, TYPE_ICON } from "../team.js";
import { clockText, useHotelMinutes } from "../dashboard/Dashboard.jsx";
import { agentNow, buildActivity } from "../activity/activity.js";
import { D365Mark } from "../activity/CrmOps.jsx";
import { businessValue, integrationEvents, SYSTEMS } from "./value.js";
import HowCalculated from "../value/HowCalculated.jsx";
import { qarYear, useValueLedger } from "../value/valueLedger.js";
import "../activity/activity.css";
import { agentDisplay } from "../agentIdentity.js";
import { loopOps, useHumanLoop, WaitingPanel } from "../humanloop/parts.jsx";

const SYSTEM_ICON = { phone: PhoneCall, avatar: MonitorSmartphone, whatsapp: MessageCircle, knowledge: BookOpenText, iot: Activity, email: Mail, pms: BedDouble, cmms: Wrench, erp: Banknote, partner: CarFront, hris: Users };
const KIND_ICON = { email: Mail, inbound: Inbox, whatsapp: MessageCircle, sms: Smartphone, call: PhoneCall, talk: MessageCircle, step: ListChecks, relay: ListChecks, alert: BellRing };
const NOW_LABEL = { call: "On a call", busy: "Working", waiting: "Waiting", idle: "Available" };
const VIEW_KEY = "ai-command-view";
const SUMMARY_REFRESH_MS = 2500;
// One star per agent, in the shape of the Pleiades; the concierge is the bright one in the middle.
const STARS = { concierge: [500, 300], frontoffice: [652, 246], transport: [728, 146], operations: [462, 446], finance: [326, 364], hr: [360, 196], it: [524, 126] };
const STAR_LINKS = [["concierge", "frontoffice"], ["frontoffice", "transport"], ["concierge", "it"], ["it", "hr"], ["hr", "finance"], ["finance", "operations"], ["operations", "concierge"], ["concierge", "finance"]];
// Agents made in the Agent Studio take the free places between the seven stars.
const EXTRA_STARS = [[612, 382], [400, 290], [596, 212], [690, 352], [418, 528], [270, 262]];
const ACTIVE_MS = 9000;
const MONEY_MS = 8000;
const MONEY_LABEL = { protected: "protected", revenue: "revenue", spend: "committed", stopped: "stopped" };
// A signal's state in the autopilot feed: label and chip tone.
const SIGNAL_STATUS = { due: ["Queued", "info"], started: ["Running", "live"], done: ["Done", "ok"], failed: ["Needs attention", "bad"] };

const qar = (n) => `QAR ${Math.round(n).toLocaleString("en-US")}`;
const at = ([x, y]) => ({ left: `${x / 10}%`, top: `${(y / 600) * 100}%` });

/** A gentle arc from a to b (SVG path in the 1000 x 600 space). */
function arc([ax, ay], [bx, by], bend = 0.14) {
  const mx = (ax + bx) / 2;
  const my = (ay + by) / 2;
  return `M ${ax} ${ay} Q ${mx - (by - ay) * bend} ${my + (bx - ax) * bend} ${bx} ${by}`;
}

function useNow(ms = 1000) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(timer);
  }, [ms]);
  return now;
}

/** Eases a number to its new value, so totals visibly climb as the agents work. */
function useCountUp(target, ms = 1100) {
  const [shown, setShown] = useState(0);
  const from = useRef(0);
  useEffect(() => {
    const start = performance.now();
    const origin = from.current;
    let frame;
    const tick = (now) => {
      const p = Math.min(1, (now - start) / ms);
      const value = origin + (target - origin) * (1 - Math.pow(1 - p, 3));
      from.current = value;
      setShown(value);
      if (p < 1) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [target, ms]);
  return shown;
}

function Constellation({ team, events, calls, now }) {
  const stars = useMemo(() => {
    const all = { ...STARS };
    team.agents.filter((a) => !STARS[a.key]).forEach((a, i) => (all[a.key] = EXTRA_STARS[i % EXTRA_STARS.length]));
    return all;
  }, [team.agents]);
  const links = [...STAR_LINKS, ...team.agents.filter((a) => !STARS[a.key]).map((a) => ["concierge", a.key])];
  const agents = team.agents.filter((a) => stars[a.key]);
  const active = events.filter((e) => now - e.at < ACTIVE_MS && stars[e.actor] && SYSTEMS[e.system]);
  const money = events.filter((e) => e.money && now - e.at < MONEY_MS && SYSTEMS[e.system]);
  // Every agent-to-system link used today stays as a faint trace: the network grows during the demo.
  const traces = [...new Set(events.filter((e) => stars[e.actor] && SYSTEMS[e.system]).map((e) => `${e.actor}|${e.system}`))].map((k) => k.split("|"));
  const people = calls
    .filter((c) => stars[c.agentKey])
    .map((c, i, list) => ({
      id: c.id,
      agent: c.agentKey,
      name: c.counterpart ?? c.guestName ?? "Caller",
      role: c.counterpartRole ?? (c.inbound ? "Calling the hotel" : "Guest"),
      standIn: c.standIn,
      simulated: c.transport === "simulated",
      x: Math.min(840, Math.max(440, 640 + (i - (list.length - 1) / 2) * 200)),
      y: 556,
    }));
  const onCall = new Set(calls.map((c) => c.agentKey));
  const working = new Set(active.map((e) => e.actor));

  return (
    <div className="cc-sky">
      <svg className="cc-svg" viewBox="0 0 1000 600" preserveAspectRatio="none" aria-hidden="true">
        {links.map(([a, b]) => (
          <line key={`${a}-${b}`} className={`cc-star-link${STARS[b] ? "" : " is-new"}`} x1={stars[a][0]} y1={stars[a][1]} x2={stars[b][0]} y2={stars[b][1]} />
        ))}
        {traces.map(([actor, system]) => (
          <path key={`t-${actor}-${system}`} className="cc-trace" d={arc(stars[actor], [SYSTEMS[system].x, SYSTEMS[system].y])} />
        ))}
        {active.map((e) => {
          const d = arc(stars[e.actor], [SYSTEMS[e.system].x, SYSTEMS[e.system].y]);
          return (
            <g key={`p-${e.id}`} className={`cc-pulse cc-pulse-${e.money?.kind ?? e.status}`}>
              <path d={d} />
              <circle r="4.5">
                <animateMotion dur="1.6s" repeatCount="indefinite" path={d} />
              </circle>
            </g>
          );
        })}
        {people.map((p) => {
          const d = arc(stars[p.agent], [p.x, p.y], -0.1);
          return (
            <g key={`c-${p.id}`} className="cc-pulse cc-pulse-call">
              <path d={d} />
              <circle r="4.5">
                <animateMotion dur="1.2s" repeatCount="indefinite" path={d} keyPoints="0;1;0" keyTimes="0;0.5;1" calcMode="linear" />
              </circle>
            </g>
          );
        })}
      </svg>

      {Object.entries(SYSTEMS).map(([key, s]) => {
        const Icon = SYSTEM_ICON[key];
        const busy = active.some((e) => e.system === key) || (key === "phone" && people.length > 0);
        return (
          <div key={key} className={`cc-system${busy ? " is-busy" : ""}`} style={at([s.x, s.y])}>
            <span className="cc-system-icon">
              <Icon size={17} aria-hidden="true" />
            </span>
            <span className="cc-system-text">
              <b>{s.label}</b>
              <small>{s.sub}</small>
            </span>
          </div>
        );
      })}

      {agents.map((agent) => (
        <div key={agent.key} className={`cc-agent${onCall.has(agent.key) ? " is-call" : working.has(agent.key) ? " is-busy" : ""}${agent.key === "concierge" ? " is-lead" : ""}`} style={at(stars[agent.key])}>
          <span className="cc-halo" aria-hidden="true" />
          <span className="cc-portrait">
            <Avatar look={agentLook(agent)} talking={onCall.has(agent.key)} />
          </span>
          <span className="cc-agent-name">{agent.name}</span>
          <span className="cc-agent-role">{agent.title.replace(/ Agent$/, "")}</span>
        </div>
      ))}

      {people.map((p) => (
        <div key={p.id} className="cc-person" style={at([p.x, p.y])}>
          <span className="cc-portrait cc-portrait-sm">
            <Avatar look={personLook(p.name)} talking />
          </span>
          <span className="cc-person-text">
            <b>{p.name}</b>
            <small>
              {p.role}
              {p.simulated ? " · practice call (AI)" : p.standIn ? " · AI stand-in" : ""}
            </small>
          </span>
        </div>
      ))}

      {money.map((e) => (
        <span key={`m-${e.id}`} className={`cc-money cc-money-${e.money.kind}`} style={at([SYSTEMS[e.system].x, SYSTEMS[e.system].y - 34])}>
          {e.money.kind === "stopped" ? "−" : "+"}
          {qar(e.money.amount)} <small>{MONEY_LABEL[e.money.kind]}</small>
        </span>
      ))}

      <div className="cc-legend" aria-hidden="true">
        <span>
          <i className="cc-dot cc-dot-live" /> on a call
        </span>
        <span>
          <i className="cc-dot cc-dot-busy" /> working in a system
        </span>
        <span>
          <i className="cc-dot cc-dot-money" /> money moved
        </span>
      </div>
    </div>
  );
}

function Tile({ icon: Icon, label, value, sub, tone = "" }) {
  return (
    <div className={`cc-tile ${tone}`} title={sub}>
      <span className="cc-tile-icon">
        <Icon size={17} aria-hidden="true" />
      </span>
      <span className="cc-tile-label">{label}</span>
      <span className="cc-tile-value">{value}</span>
      {sub && <span className="cc-tile-sub">{sub}</span>}
    </div>
  );
}

function Ledger({ value, events }) {
  const { data: ledger } = useValueLedger();
  const missions = Math.round(useCountUp(value.missionsCompleted));
  const talks = Math.round(useCountUp(value.conversations));
  const staffMinutes = ledger?.today.staffMinutes ?? 0;
  const hours = staffMinutes / 60;
  const handoffs = events.filter((e) => e.status === "done");
  const systems = [...new Set(handoffs.map((e) => SYSTEMS[e.system]?.label).filter(Boolean))];
  const calls = Math.round(value.callMinutes);
  return (
    <section className="cc-ledger" aria-label="The AI workforce today">
      <header className="cc-ledger-head">
        <span className="cc-kicker">
          <Sparkles size={14} aria-hidden="true" /> The AI workforce today
        </span>
        {ledger && (
          <span className="cc-year" title={ledger.last90.summary}>
            <span className="cc-year-text">
              Worth <b>{qarYear(ledger.runRate.perYear)}</b> a year
            </span>
            <HowCalculated tone="dark" />
          </span>
        )}
      </header>
      <div className="cc-tiles">
        <Tile icon={Workflow} label="Missions completed" value={missions.toLocaleString("en-US")} sub="Closed end to end by the agents" />
        <Tile icon={MessageCircle} label="Conversations" value={talks.toLocaleString("en-US")} sub="Phone, WhatsApp, SMS and avatar" />
        <Tile icon={Hourglass} label="Staff time returned" value={ledger ? `${hours >= 1 ? `${Math.floor(hours)} h ` : ""}${Math.round(staffMinutes % 60)} min` : "…"} sub={`Handed back to the hotel team at QAR ${ledger?.rates.staffRatePerHour ?? 60} an hour`} />
        <Tile icon={Network} label="System updates" value={handoffs.length.toLocaleString("en-US")} sub={systems.length ? systems.join(" · ") : "Bookings, finance, work orders"} />
        <Tile icon={PhoneCall} label="Call minutes" value={calls.toLocaleString("en-US")} sub="Answered by the AI agents" />
        <Tile icon={Cpu} label="AI running cost" value={ledger ? qar(ledger.today.aiCost) : "…"} sub={`${calls} call minute${calls === 1 ? "" : "s"} at QAR ${(ledger?.rates.aiCostPerCallMinute ?? 1.2).toFixed(2)} and the AI model tokens today`} tone="is-cost" />
      </div>
    </section>
  );
}

/** Every operation as it happens: who did what, to whom, with the details; each opens its full record. */
function LiveOperations({ ops, team, onOpenDetail }) {
  const agents = Object.fromEntries(team.agents.map((a) => [a.key, a]));
  const people = Object.fromEntries(team.contacts.map((c) => [`human:${c.key}`, c]));
  return (
    <section className="cc-feed" aria-label="Live operations">
      <h3 className="cc-h3">
        <Workflow size={15} aria-hidden="true" /> Live operations
      </h3>
      {ops.length === 0 && <p className="cc-empty">Every call, email, message and record the agents make appears here, with the details.</p>}
      <ol className="lo-list">
        {ops.slice(0, 30).map((op) => {
          const agent = agents[op.actor];
          const person = people[op.actor];
          const Icon = KIND_ICON[op.kind] ?? Workflow;
          return (
            <li key={op.id} className="lo-item">
              <button type="button" onClick={() => onOpenDetail(op.ref)} title="Open the full details">
                <time>{op.clock ?? ""}</time>
                <Avatar look={agent ? agentLook(agent) : personLook(person?.name ?? "?")} />
                <span className="lo-body">
                  <span className="lo-head">
                    <b>{agent?.name ?? person?.name ?? "System"}</b>
                    {op.kind === "crm" ? <D365Mark size={12} /> : <Icon size={12} aria-hidden="true" />}
                    <span>{op.title}</span>
                    {op.status === "running" && <em className="op-tag is-running">now</em>}
                    {op.status === "failed" && <em className="op-tag is-failed">stopped</em>}
                    {op.status === "attention" && <em className="op-tag is-failed">needs a person</em>}
                    {op.kind === "crm" && <em className="op-tag is-crm">Dynamics 365</em>}
                    {op.practice && <em className="op-tag">practice</em>}
                  </span>
                  {op.detail && (
                    <span className="lo-detail">
                      <Quoted text={op.detail} />
                    </span>
                  )}
                  {op.missionTitle && <span className="lo-mission">{op.missionTitle}</span>}
                </span>
                {op.money ? (
                  <span className={`lo-amount${op.money.kind === "spend" ? " is-spend" : op.money.kind === "stopped" ? " is-stopped" : ""}`}>
                    {op.money.kind === "stopped" ? "−" : ""}
                    {qar(op.money.amount)}
                  </span>
                ) : (
                  <span />
                )}
              </button>
            </li>
          );
        })}
      </ol>
    </section>
  );
}

function AgentCard({ agent, now, ops, summary, watching, onOpenDetail, onWatchCall, onOpenAgent }) {
  const cap = (text) => (text ? text.charAt(0).toUpperCase() + text.slice(1) : text);
  const value = summary?.value.total ?? 0;
  const idle = now.state === "idle";
  return (
    <article className={`aw-card is-${now.state}`} title={agent.summary ?? undefined}>
      <button type="button" className="aw-id" onClick={() => onOpenAgent?.(agent.key)} title={`${agent.name}: Agent 360 (its jobs, workflows, permissions, memory and people)`}>
        <span className="aw-face">
          <Avatar look={agentLook(agent)} talking={now.state === "call"} />
        </span>
        <span className="aw-name">
          <b>{agentDisplay(agent).name}</b>
          <small>{agentDisplay(agent).title}</small>
        </span>
      </button>
      <div className="aw-now">
        <span className="aw-now-head">
          <i aria-hidden="true" /> {NOW_LABEL[now.state]}
          {idle && now.sub ? ` · ${now.sub}` : ""}
        </span>
        <span className="aw-now-text" title={idle ? agent.summary : now.text}>
          {idle ? (agent.summary ?? now.text) : now.text}
        </span>
        {!idle && now.sub && <span className="aw-now-sub">{now.sub}</span>}
        {now.callId && (
          <button type="button" className="aw-watch" disabled={Boolean(watching && watching !== now.callId)} onClick={() => onWatchCall(now.callId)} title={watching && watching !== now.callId ? "The Live studio is showing another call" : "Follow this call in the Live studio"}>
            <Eye size={12} aria-hidden="true" /> Watch live
          </button>
        )}
      </div>
      <div className="aw-stats">
        <span>
          <b>{ops.length}</b> operation{ops.length === 1 ? "" : "s"} today
        </span>
        <em title="Value of the missions this agent led today">{summary ? qar(value) : ""}</em>
      </div>
      <ol className="aw-ops">
        {ops.slice(0, 5).map((op) => (
          <li key={op.id} className="aw-op">
            <button type="button" onClick={() => onOpenDetail(op.ref)} title={[op.title, op.detail, op.missionTitle].filter(Boolean).join("\n")}>
              <time>{op.clock ?? ""}</time>
              <span className="aw-op-text">
                <b>
                  {op.kind === "crm" && <D365Mark size={11} />}
                  {cap(op.title)}
                  {op.status === "running" && <em className="op-tag is-running">now</em>}
                  {op.status === "attention" && <em className="op-tag is-failed">needs a person</em>}
                </b>
                <small>
                  <Quoted text={op.detail ?? op.missionTitle ?? ""} />
                </small>
              </span>
            </button>
          </li>
        ))}
        {!ops.length && <li className="aw-empty">No operations yet today.</li>}
      </ol>
    </article>
  );
}

/** Every agent's job, what it is doing now, today's operations and value, and its latest operations with their details. */
function AgentsAtWork({ team, workflows, calls, ops, summaries, watching, onOpenDetail, onWatchCall, onOpenAgent }) {
  const columns = team.agents.length <= 4 ? team.agents.length : team.agents.length <= 8 ? 4 : team.agents.length <= 10 ? 5 : 6;
  return (
    <div className="aw-grid" style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }} aria-label="Agents at work">
      {team.agents.map((agent) => {
        const mine = ops.filter((op) => op.actor === agent.key);
        return <AgentCard key={agent.key} agent={agent} now={agentNow(agent, { workflows, calls, ops: mine })} ops={mine} summary={summaries.get(agent.key)} watching={watching} onOpenDetail={onOpenDetail} onWatchCall={onWatchCall} onOpenAgent={onOpenAgent} />;
      })}
    </div>
  );
}

function Stat({ label, value, of = null, sub, tone = "" }) {
  return (
    <div className={`cc-pilot-stat ${tone}`}>
      <span className="cc-pilot-label">{label}</span>
      <span className="cc-pilot-value">
        {value}
        {of != null && <small> / {of}</small>}
      </span>
      <span className="cc-pilot-sub">{sub}</span>
    </div>
  );
}

/** The autopilot: the day's hotel signals as they come in, the agent who took each one and what it is worth. */
function Autopilot({ data, team, workflows, onOpenDetail, onChange }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const value = useCountUp(data?.today.valueQar ?? 0);
  if (!data) {
    return (
      <section className="cc-pilot" aria-label="Autopilot · signals">
        <h3 className="cc-h3">
          <Radar size={15} aria-hidden="true" /> Autopilot · signals
        </h3>
        <p className="cc-empty">Connecting to the autopilot…</p>
      </section>
    );
  }
  const { settings, today, signals } = data;
  const agents = Object.fromEntries(team.agents.map((a) => [a.key, a]));
  const missions = new Map(workflows.map((w) => [w.id, w]));
  const seen = signals.filter((s) => SIGNAL_STATUS[s.status]).sort((a, b) => b.minute - a.minute);
  const next = signals.filter((s) => s.status === "scheduled" && s.kind !== "waitlist").sort((a, b) => a.minute - b.minute)[0];
  const toggle = async () => {
    setBusy(true);
    setError(null);
    try {
      await onChange({ enabled: !settings.enabled });
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className={`cc-pilot${settings.enabled ? " is-on" : ""}`} aria-label="Autopilot · signals">
      <header className="cc-pilot-head">
        <h3 className="cc-h3">
          <Radar size={15} aria-hidden="true" /> Autopilot · signals
        </h3>
        <button
          type="button"
          className="cc-switch"
          role="switch"
          aria-checked={settings.enabled}
          disabled={busy}
          onClick={toggle}
          data-perm="autopilot.control"
          title={settings.enabled ? "The agents act on the hotel's signals by themselves (practice calls and messages, never sent). Click to pause." : "Paused: no signal starts a mission. Click to let the agents act on them."}
        >
          <span className="cc-switch-track" aria-hidden="true">
            <i />
          </span>
          {settings.enabled ? "On" : "Off"}
        </button>
      </header>
      <div className="cc-pilot-stats">
        <Stat label="Signals detected" value={today.started + today.due} of={today.planned} sub="planned for today" />
        <Stat label="Running" value={today.running} sub={today.due ? `${today.due} queued` : `up to ${settings.maxInFlight} at once`} tone="is-live" />
        <Stat label="Done" value={today.done} sub={today.failed ? `${today.failed} need${today.failed === 1 ? "s" : ""} a person` : "by the agents"} tone="is-ok" />
        <Stat label="Value today" value={qar(value)} sub="completed missions" tone="is-gold" />
      </div>
      {error && <p className="cc-pilot-error">{error}</p>}
      <ol className="cc-pilot-feed">
        {seen.length === 0 && (
          <li className="cc-empty">
            {settings.enabled ? "Signals appear here as the day brings them: no-show risks, overdue check-outs, landed flights, room issues, Wi-Fi reports, sick calls and IoT predictions." : "The autopilot is off: switch it on and the agents act on the day's signals by themselves."}
          </li>
        )}
        {seen.map((s) => {
          const agent = agents[s.lead] ?? agents[s.agent];
          const w = s.missionId ? missions.get(s.missionId) : null;
          const [label, tone] = SIGNAL_STATUS[s.status];
          return (
            <li key={s.id} className={`cc-signal is-${s.status}`}>
              <button type="button" onClick={() => onOpenDetail({ kind: "signal", signal: s })} title={[s.detail, w?.statusText ?? s.outcome ?? s.reason, "Open the signal and what was done"].filter(Boolean).join("\n")}>
                <span className="cc-event-time">{s.time}</span>
                <span className="cc-portrait cc-portrait-xs">
                  <Avatar look={agent ? agentLook(agent) : personLook(s.agentName)} talking={w?.status === "working"} />
                </span>
                <span className="cc-signal-body">
                  <span className="cc-signal-title">{s.title}</span>
                  <span className="cc-signal-detail">
                    <b>{agent?.name ?? s.agentName}</b> · <Quoted text={s.detail} />
                  </span>
                </span>
                <span className={`cc-status cc-status-${tone}`}>{label}</span>
              </button>
            </li>
          );
        })}
      </ol>
      <footer className="cc-pilot-next">
        <span>
          {!settings.enabled ? (
            "Paused · today's plan keeps its place"
          ) : next ? (
            <>
              Next signal <b>{next.time}</b> · {next.title} · {agents[next.agent]?.name ?? next.agentName}
            </>
          ) : (
            "No more signals planned today"
          )}
        </span>
        {settings.testSpeed > 1 && (
          <span className="cc-pilot-test">
            test clock {data.clock} · {settings.testSpeed}×
          </span>
        )}
      </footer>
    </section>
  );
}

function InFlight({ workflows, team, now, onOpenWorkflow }) {
  const list = workflows.filter((w) => !FINAL.has(w.status) || now - Date.parse(w.updatedAt) < 10 * 60_000).slice(0, 4);
  return (
    <section className="cc-flight" aria-label="Missions in flight">
      <h3 className="cc-h3">
        <Radio size={15} aria-hidden="true" /> Missions in flight
      </h3>
      {list.length === 0 ? (
        <p className="cc-empty">No mission running. The autopilot starts them on the hotel's signals, or run one from Scenarios.</p>
      ) : (
        <div className="cc-missions">
          {list.map((w) => {
            const Icon = TYPE_ICON[w.type] ?? Workflow;
            const lead = team.agents.find((a) => a.key === w.lead);
            const steps = w.steps.filter((s) => s.status !== "skipped");
            const done = steps.filter((s) => s.status === "done").length;
            const [label, tone] = STATUS[w.status] ?? [w.status, "info"];
            return (
              <button key={w.id} type="button" className="cc-mission" onClick={() => onOpenWorkflow(w.id)}>
                <span className="cc-mission-head">
                  <Icon size={15} aria-hidden="true" />
                  <b>{w.title}</b>
                </span>
                <span className="cc-mission-meta">
                  {lead && (
                    <span className="cc-portrait cc-portrait-xs">
                      <Avatar look={agentLook(lead)} talking={w.status === "working"} />
                    </span>
                  )}
                  <span className={`cc-status cc-status-${tone}`}>{label}</span>
                  <span className="cc-mission-text">{w.statusText}</span>
                </span>
                <span className="cc-progress" aria-label={`${done} of ${steps.length} steps done`}>
                  <i style={{ width: `${FINAL.has(w.status) ? 100 : steps.length ? (done / steps.length) * 100 : 0}%` }} />
                </span>
              </button>
            );
          })}
        </div>
      )}
    </section>
  );
}

/** Today's work per agent (missions, steps, calls, messages, value) from Agent operations, refreshed as the agents work. */
function useAgentSummaries(liveKey) {
  const [summaries, setSummaries] = useState(() => new Map());
  const timer = useRef(null);
  const load = useCallback(() => {
    api.agentOps({ days: 1, view: "summary" }).then((data) => setSummaries(new Map(data.agents.map((a) => [a.key, a]))), () => {});
  }, []);
  useEffect(() => {
    if (timer.current) return;
    timer.current = setTimeout(() => {
      timer.current = null;
      if (!document.hidden) load();
    }, SUMMARY_REFRESH_MS);
  }, [liveKey, load]);
  useEffect(() => {
    load();
    return () => clearTimeout(timer.current);
  }, [load]);
  return summaries;
}

export default function Command({ team, config, hotel, workflows, guests, conversations, emails = [], inbox = [], whatsappMessages = [], smsMessages = [], calls, autopilot, liveKey, watching, onAutopilot, onOpenWorkflow, onOpenDetail: openRecord, onWatchCall, onOpenAgent, onNavigate }) {
  const now = useNow();
  const minutes = useHotelMinutes(hotel?.clock);
  const [view, setView] = useState(() => (localStorage.getItem(VIEW_KEY) === "constellation" ? "constellation" : "agents"));
  const events = useMemo(() => integrationEvents(workflows), [workflows]);
  const value = useMemo(() => businessValue({ workflows, guests, hotel, conversations, timeZone: config.timeZone }), [workflows, guests, hotel, conversations, config.timeZone]);
  const dayFormat = useMemo(() => new Intl.DateTimeFormat("en-CA", { timeZone: config.timeZone || "Asia/Qatar" }), [config.timeZone]);
  // Human in the loop: what waits for a person (its panel), and its alerts and hand-overs in the feed.
  const loop = useHumanLoop();
  // Today's operations, newest first (the app keeps earlier days' missions and messages too).
  const ops = useMemo(() => {
    const all = [...buildActivity({ workflows, emails, inbox, conversations, whatsapp: whatsappMessages, sms: smsMessages, team, clock: hotel?.clock }), ...loopOps(loop.data?.cases)].sort((a, b) => b.at - a.at);
    return hotel?.date ? all.filter((op) => dayFormat.format(op.at) === hotel.date) : all;
  }, [workflows, emails, inbox, conversations, whatsappMessages, smsMessages, team, hotel?.clock, hotel?.date, dayFormat, loop.data]);
  // An item of Human in the loop opens on its page; anything else in the details drawer.
  const onOpenDetail = useCallback((ref) => (ref?.kind === "humanloop" ? onNavigate?.("humanloop", `case:${ref.id}`) : openRecord(ref)), [onNavigate, openRecord]);
  const summaries = useAgentSummaries(liveKey);
  const liveCalls = calls.live.filter((c) => c.status !== "ended");
  const inFlight = workflows.filter((w) => !FINAL.has(w.status)).length;
  const { terms } = useBranding();
  const count = team.agents.length;
  const agentsWord = ["No", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten", "Eleven", "Twelve"][count] ?? String(count);
  const pick = (next) => {
    setView(next);
    localStorage.setItem(VIEW_KEY, next);
  };

  return (
    <div className="command">
      <header className="cc-head">
        <div>
          <span className="cc-kicker">
            <Sparkles size={14} aria-hidden="true" /> AI command center · {config.hotelBrand}
          </span>
          <h2>
            {agentsWord} agent{count === 1 ? "" : "s"}, one {terms.site}, every hand-off live
          </h2>
        </div>
        <div className="cc-head-chips">
          <span className={`cc-head-chip${liveCalls.length ? " is-live" : ""}`}>
            <i /> {liveCalls.length} call{liveCalls.length === 1 ? "" : "s"} live
          </span>
          <span className="cc-head-chip">
            <Workflow size={14} aria-hidden="true" /> {inFlight} mission{inFlight === 1 ? "" : "s"} in flight
          </span>
          <span className="cc-head-chip">
            <Clock3 size={14} aria-hidden="true" /> {clockText(minutes)} {terms.site} time
          </span>
        </div>
      </header>
      <div className="cc-grid">
        <div className="cc-main">
          <div className="cc-main-tabs">
            <div className="cc-tabs" role="group" aria-label="View">
              <button type="button" aria-pressed={view === "agents"} onClick={() => pick("agents")}>
                <LayoutGrid size={14} aria-hidden="true" /> Agents at work
              </button>
              <button type="button" aria-pressed={view === "constellation"} onClick={() => pick("constellation")}>
                <Orbit size={14} aria-hidden="true" /> Constellation
              </button>
            </div>
            <span className="cc-main-note">{view === "agents" ? "Each agent's job, what it is doing now and its latest operations · click any operation for the full details" : "Who works in which system, live"}</span>
          </div>
          {view === "agents" ? (
            <AgentsAtWork team={team} workflows={workflows} calls={liveCalls} ops={ops} summaries={summaries} watching={watching} onOpenDetail={onOpenDetail} onWatchCall={onWatchCall} onOpenAgent={onOpenAgent} />
          ) : (
            <Constellation team={team} events={events} calls={liveCalls} now={now} />
          )}
        </div>
        <div className="cc-side">
          <WaitingPanel data={loop.data} refresh={loop.refresh} onNavigate={onNavigate} />
          <Autopilot data={autopilot} team={team} workflows={workflows} onOpenDetail={onOpenDetail} onChange={onAutopilot} />
          <LiveOperations ops={ops} team={team} onOpenDetail={onOpenDetail} />
        </div>
      </div>
      <div className="cc-bottom">
        <InFlight workflows={workflows} team={team} now={now} onOpenWorkflow={onOpenWorkflow} />
        <Ledger value={value} events={events} />
      </div>
    </div>
  );
}
