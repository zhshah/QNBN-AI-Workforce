import { useCallback, useEffect, useMemo, useState } from "react";
import { ArrowRight, BedDouble, Brain, CalendarClock, Check, CircleCheck, CircleDashed, CircleX, ClipboardList, Copy, ExternalLink, KeyRound, LoaderCircle, Plane, Radar, Send, Sparkles, Star, Ticket, Webhook, Wrench } from "lucide-react";
import { api } from "../../api.js";
import Avatar, { agentLook } from "../Avatar.jsx";
import "./signals.css";

/**
 * Integration Hub › Webhooks & signals: the systems a business already runs send signals (a fault, an incident, an alarm,
 * a sick call, a delayed flight, a bad review, anything in words) and the right AI agent starts the work in seconds,
 * through the same playbooks, rules, approvals and audit trail as the team. Each connector can send its sample from here.
 */

const ICON = { wrench: Wrench, ticket: Ticket, clipboard: ClipboardList, plane: Plane, calendar: CalendarClock, bed: BedDouble, star: Star, sparkles: Sparkles, radar: Radar };
const STATUS = { acted: ["Acted", "ok", CircleCheck], planned: ["Planned · a person confirms", "info", CircleDashed], noted: ["Noted", "muted", CircleDashed], failed: ["Not started", "bad", CircleX], received: ["Received", "info", CircleDashed] };
const n = (value) => Number(value ?? 0).toLocaleString("en-US");
const seconds = (ms) => `${(Number(ms ?? 0) / 1000).toFixed(1)} s`;

function CopyButton({ value, label }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      className="sig-icon-btn"
      aria-label={label}
      title={label}
      onClick={() =>
        navigator.clipboard.writeText(value).then(() => {
          setDone(true);
          setTimeout(() => setDone(false), 1400);
        })
      }
    >
      {done ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}
    </button>
  );
}

function Tile({ icon, size = 20 }) {
  const Icon = ICON[icon] ?? Webhook;
  return (
    <span className={`sig-tile is-${icon ?? "webhook"}`} aria-hidden="true">
      <Icon size={size} />
    </span>
  );
}

/** The latest signal, stage by stage: the system, the reading, the agent, the work. */
function Pipeline({ signal, connector, agent }) {
  if (!signal)
    return (
      <section className="sig-live is-empty" aria-label="The latest signal">
        <Webhook size={18} aria-hidden="true" /> Send a test signal below to watch it reach an agent.
      </section>
    );
  const [label, tone, Icon] = STATUS[signal.status] ?? STATUS.received;
  return (
    <section className="sig-live" aria-label="The latest signal" key={signal.id}>
      <div className="sig-stage">
        <span className="sig-stage-kicker">1 · Signal</span>
        <span className="sig-stage-main">
          <Tile icon={connector?.icon} size={18} />
          <span>
            <b>{signal.connectorName}</b>
            <small>{signal.title}</small>
          </span>
        </span>
      </div>
      <ArrowRight className="sig-arrow" size={18} aria-hidden="true" />
      <div className="sig-stage">
        <span className="sig-stage-kicker">2 · {connector?.ai ? "AI triage" : "Mapped"}</span>
        <span className="sig-stage-main">
          <span className="sig-tile is-brain" aria-hidden="true">
            <Brain size={18} />
          </span>
          <span>
            <b>{signal.kind ? signal.kind.replace(/_/g, " ") : "Nothing to do"}</b>
            <small>{signal.why ?? connector?.signal ?? ""}</small>
          </span>
        </span>
      </div>
      <ArrowRight className="sig-arrow" size={18} aria-hidden="true" />
      <div className="sig-stage">
        <span className="sig-stage-kicker">3 · AI agent</span>
        <span className="sig-stage-main">
          {agent ? <Avatar look={agentLook(agent)} /> : <span className="sig-tile is-brain" aria-hidden="true" />}
          <span>
            <b>{signal.agent ?? "-"}</b>
            <small>{signal.by ? `as ${signal.by}` : ""}</small>
          </span>
        </span>
      </div>
      <ArrowRight className="sig-arrow" size={18} aria-hidden="true" />
      <div className={`sig-stage is-${tone}`}>
        <span className="sig-stage-kicker">4 · Work · {seconds(signal.ms)}</span>
        <span className="sig-stage-main">
          <Icon size={22} className={`sig-status is-${tone}`} aria-hidden="true" />
          <span>
            <b>
              {label}
              {signal.missionId ? ` · ${signal.missionId}` : signal.record ? ` · ${signal.record}` : ""}
            </b>
            <small>{signal.summary ?? ""}</small>
          </span>
        </span>
      </div>
    </section>
  );
}

function Connector({ c, busy, result, onTest, onOpenWorkflow }) {
  const shown = result ?? c.last;
  const [label, tone] = shown ? (STATUS[shown.status] ?? STATUS.received) : [null, null];
  return (
    <article className="sig-conn">
      <header>
        <Tile icon={c.icon} />
        <span className="sig-conn-name">
          <b>{c.name}</b>
          <small>{c.via}</small>
        </span>
        <span className={`chip ${c.ai ? "chip-info" : "chip-muted"}`}>{c.ai ? "AI triage" : c.category}</span>
      </header>
      <p className="sig-when">
        <span>When</span> {c.signal}
      </p>
      <div className="sig-then">
        <span>Then</span>
        {c.agent && <Avatar look={agentLook(c.agent)} />}
        <span className="sig-then-text">
          <b>{c.agent ? `${c.agent.name} · ${c.agent.title}` : "The right agent"}</b>
          <small>{c.outcome}</small>
        </span>
      </div>
      {shown && (
        <p className={`sig-conn-result is-${tone}`}>
          <b>
            {label} · {seconds(shown.ms)}
          </b>
          {shown.missionId ? (
            <button type="button" className="link-button" onClick={() => onOpenWorkflow?.(shown.missionId)}>
              {shown.missionId}
            </button>
          ) : shown.record ? (
            <code>{shown.record}</code>
          ) : null}
          <span>{shown.summary ?? ""}</span>
        </p>
      )}
      <footer>
        <button type="button" className="btn-primary sig-send" onClick={() => onTest(c.key)} disabled={Boolean(busy)} data-perm="missions.start">
          {busy === c.key ? <LoaderCircle size={14} className="spin" aria-hidden="true" /> : <Send size={14} aria-hidden="true" />} {busy === c.key ? "Sending…" : "Send a test signal"}
        </button>
        <small>{c.today ? `${n(c.today)} today` : "none today"}</small>
        <CopyButton value={c.url} label={`Copy ${c.name}'s webhook address`} />
      </footer>
    </article>
  );
}

function HowTo({ view, onKeys }) {
  const [pick, setPick] = useState(view.connectors[0]?.key);
  const c = view.connectors.find((x) => x.key === pick) ?? view.connectors[0];
  const action = `POST ${c.url}
Authorization: Bearer <connector key>
Content-Type: application/json

${JSON.stringify(c.sample, null, 2)}`;
  return (
    <section className="sig-card" aria-label="Connect a system">
      <header className="sig-card-head">
        <Webhook size={16} aria-hidden="true" />
        <h3>Connect a system in three steps</h3>
      </header>
      <ol className="sig-steps">
        <li>
          <span>
            <b>Create a connector key</b> for Power Automate or the system, allowed to ask and act. It acts as the person who creates it.
          </span>
          <button type="button" className="link-button" onClick={onKeys}>
            <KeyRound size={12} aria-hidden="true" /> Connector keys
          </button>
        </li>
        <li>
          <span>
            <b>Point the system at its webhook</b>: a Power Automate or Logic Apps HTTP action, a ServiceNow business rule, an IoT Hub route or any webhook.
          </span>
        </li>
        <li>
          <span>
            <b>Send its JSON as it is.</b> The connector maps it; anything in words goes to the AI's triage.
          </span>
        </li>
      </ol>
      <label className="sig-pick">
        Connector
        <select value={c.key} onChange={(e) => setPick(e.target.value)}>
          {view.connectors.map((x) => (
            <option key={x.key} value={x.key}>
              {x.name}
            </option>
          ))}
        </select>
      </label>
      <div className="sig-code">
        <pre>{action}</pre>
        <CopyButton value={action} label="Copy the HTTP request" />
      </div>
    </section>
  );
}

function Stream({ view, onOpenWorkflow }) {
  return (
    <section className="sig-card" aria-label="Signals">
      <header className="sig-card-head">
        <Sparkles size={16} aria-hidden="true" />
        <h3>Signals and what the agents did</h3>
        <span className="chip chip-info">{n(view.today.signals)} today</span>
      </header>
      <ul className="sig-list">
        {view.signals.map((s) => {
          const [label, tone, Icon] = STATUS[s.status] ?? STATUS.received;
          return (
            <li key={s.id}>
              <Icon size={15} className={`sig-status is-${tone}`} aria-label={label} />
              <span className="sig-list-main">
                <b>
                  {s.connectorName} · {s.title}
                </b>
                <small>
                  {s.clock} · {s.agent ?? label}
                  {s.test ? " · test" : ""} · {seconds(s.ms)}
                  {s.summary ? ` · ${s.summary}` : ""}
                </small>
              </span>
              {s.missionId ? (
                <button type="button" className="link-button" onClick={() => onOpenWorkflow?.(s.missionId)}>
                  <ExternalLink size={11} aria-hidden="true" /> {s.missionId}
                </button>
              ) : s.record ? (
                <code className="sig-record">{s.record}</code>
              ) : null}
            </li>
          );
        })}
        {!view.signals.length && <li className="sig-empty">No signals yet: send a test signal above.</li>}
      </ul>
    </section>
  );
}

export default function SignalsPage({ onOpenWorkflow, onSection }) {
  const [view, setView] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(null);
  const [results, setResults] = useState({});
  const [note, setNote] = useState(null);
  const load = useCallback(
    () =>
      api.signalHub().then(
        (v) => {
          setView(v);
          setError(null);
        },
        (e) => setError(e.message),
      ),
    [],
  );
  useEffect(() => {
    load();
    const timer = setInterval(load, 4000);
    return () => clearInterval(timer);
  }, [load]);

  const test = async (key) => {
    setBusy(key);
    setNote(null);
    try {
      const r = await api.signalTest(key);
      setResults((all) => ({ ...all, [key]: r }));
      await load();
    } catch (e) {
      if (!e.denied) setNote(e.message);
    } finally {
      setBusy(null);
    }
  };

  const latest = view?.signals[0] ?? null;
  const latestConnector = view?.connectors.find((c) => c.key === latest?.connector) ?? null;
  // The agent who took the latest signal: the connector's own agent, or the colleague it handed the work to.
  const latestAgent = useMemo(() => {
    if (!latest?.agent || !view) return null;
    const name = String(latest.agent).split(" (")[0];
    const known = view.connectors.map((c) => c.agent).filter(Boolean);
    return known.find((a) => a.name === name) ?? { key: null, name };
  }, [latest, view]);
  const kpis = useMemo(
    () =>
      view
        ? [
            [n(view.connectors.length), "connected systems"],
            [n(view.today.signals), "signals today"],
            [view.today.signals ? `${Math.round((view.today.acted / view.today.signals) * 100)}%` : "-", "acted on automatically"],
            [view.today.avgSeconds != null ? `${view.today.avgSeconds} s` : "-", "from signal to work"],
            [view.today.minutesSaved >= 60 ? `${Math.round(view.today.minutesSaved / 6) / 10} h` : `${n(view.today.minutesSaved)} min`, "staff time saved today"],
          ]
        : [],
    [view],
  );

  if (!view)
    return (
      <div className="sig sig-loading">
        {error ? (
          `Could not load the webhooks: ${error}`
        ) : (
          <>
            <LoaderCircle size={18} className="spin" aria-hidden="true" /> Loading the webhooks…
          </>
        )}
      </div>
    );

  return (
    <div className="sig">
      <header className="sig-hero">
        <span className="sig-hero-mark" aria-hidden="true">
          <Webhook size={28} />
        </span>
        <div className="sig-hero-text">
          <span className="sig-kicker">Webhooks · {view.connectors.map((c) => c.name.replace(/ \(.*\)$/, "")).join(" · ")}</span>
          <h2>Every system you run, wired to the AI workforce</h2>
          <p>Signals from your business systems start the right agent's work in seconds.</p>
        </div>
        <div className="sig-kpis">
          {kpis.map(([value, label]) => (
            <div key={label} className="sig-kpi">
              <strong>{value}</strong>
              <small>{label}</small>
            </div>
          ))}
        </div>
      </header>

      <Pipeline signal={latest} connector={latestConnector} agent={latestAgent} />
      {note && (
        <p className="sig-note is-bad" role="alert">
          {note}
        </p>
      )}

      <div className="sig-gallery">
        {view.connectors.map((c) => (
          <Connector key={c.key} c={c} busy={busy} result={results[c.key]} onTest={test} onOpenWorkflow={onOpenWorkflow} />
        ))}
      </div>

      <div className="sig-row">
        <HowTo view={view} onKeys={() => onSection?.("copilot")} />
        <Stream view={view} onOpenWorkflow={onOpenWorkflow} />
      </div>
    </div>
  );
}
