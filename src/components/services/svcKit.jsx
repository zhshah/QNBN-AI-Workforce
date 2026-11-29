// Pieces the Services page and a line's detail share: the lines' icons and figures, a stage's cast (agents' faces, QNBN's
// people, partners and clients), the value stream from request to service, the missions list and "Run it now", which
// starts a line's story as a real mission and shows it live in the AI workforce's panel.
import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowUpRight, Bot, Building, Clock, Database, Factory, Globe, Handshake, House, Landmark, Layers, LoaderCircle, Play, RadioTower, RotateCcw, Server, Sparkles, TriangleAlert, UserRound } from "lucide-react";
import { useLive } from "../../api.js";
import { AgentFaces, WorkforcePanel, workforceApi } from "../noc/workforce/index.js";
import { Face, FINAL, money, OrgMark, PersonMark, since, statusOf } from "../noc/workforce/workforceKit.jsx";

const ICONS = { Landmark, RadioTower, Building, Factory, Server, House, Globe };
/** A service line's icon (by the name server/noc/services.js gives it). */
export function LineIcon({ icon, size = 20 }) {
  const Icon = ICONS[icon] ?? Layers;
  return <Icon size={size} aria-hidden="true" />;
}

export const num = (v) => Number(v ?? 0).toLocaleString("en-US");
export const pct = (share, digits = 1) => (share === null || share === undefined ? "–" : `${(share * 100).toFixed(digits)}%`);
export const hours = (h) => `${Number(h ?? 0).toLocaleString("en-US", { maximumFractionDigits: 1 })} h`;
export const plural = (n, one, many = `${one}s`) => `${num(n)} ${n === 1 ? one : many}`;
export const listText = (names) => {
  const l = names.filter(Boolean);
  return l.length <= 1 ? (l[0] ?? "") : `${l.slice(0, -1).join(", ")} and ${l.at(-1)}`;
};
export { money };

/** A line's live figures as tiles: clients, services, revenue, orders, availability, R5 and R6 where it has them, at risk. */
export function lineTiles(k) {
  if (!k) return [];
  return [
    { key: "clients", label: "Clients", value: num(k.clients) },
    { key: "services", label: "Active services", value: num(k.activeServices), note: k.servicesDown ? `${k.servicesDown} down now` : null, tone: k.servicesDown ? "bad" : null },
    { key: "mrc", label: "Monthly revenue", value: money(k.mrcQar) },
    { key: "orders", label: "Orders in flight", value: num(k.ordersInFlight), note: k.ordersLate ? `${k.ordersLate} late` : k.ordersInFlight ? "none late" : null, tone: k.ordersLate ? "warn" : null },
    { key: "availability", label: "Availability", value: k.availability30 === null || k.availability30 === undefined ? "–" : `${Number(k.availability30).toFixed(2)}%`, note: "30 days", tone: k.availability30 >= 99.9 ? "ok" : k.availability30 === null ? null : "warn" },
    k.r5 !== null && k.r5 !== undefined ? { key: "r5", label: "R5 supply on time", value: pct(k.r5), note: "target 95%", tone: k.r5 >= 0.95 ? "ok" : "warn" } : null,
    k.r6 !== null && k.r6 !== undefined ? { key: "r6", label: "R6 repaired in 24 h", value: pct(k.r6), note: "target 90%", tone: k.r6 >= 0.9 ? "ok" : "warn" } : null,
    { key: "risk", label: "At risk a month", value: money(k.atRiskQar), tone: k.atRiskQar ? "bad" : "ok" },
  ].filter(Boolean);
}

export function Tiles({ tiles, className = "" }) {
  return (
    <dl className={`svc-tiles ${className}`.trim()}>
      {tiles.map((t) => (
        <div key={t.key} className={`svc-tile${t.tone ? ` is-${t.tone}` : ""}`}>
          <dt>{t.label}</dt>
          <dd>
            <b>{t.value}</b>
            {t.note ? <small>{t.note}</small> : null}
          </dd>
        </div>
      ))}
    </dl>
  );
}

/** Reloads on the workforce's and QNBN's live changes, at most every `ms`. */
export function useLiveReload(reload, ms = 2500) {
  const timer = useRef(null);
  const latest = useRef(reload);
  latest.current = reload;
  const soon = useCallback(() => {
    if (timer.current) return;
    timer.current = setTimeout(() => {
      timer.current = null;
      latest.current?.();
    }, ms);
  }, [ms]);
  useEffect(() => () => clearTimeout(timer.current), []);
  useLive("noc.workforce.updated", soon);
  useLive("qnbn.updated", soon);
}

/** Loads `load()` and keeps it fresh: { data, error, loading, reload }. */
export function useLoaded(load, deps) {
  const [state, setState] = useState({ data: null, error: null, loading: true });
  const seq = useRef(0);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const run = useCallback(load, deps);
  const reload = useCallback(async () => {
    const mine = ++seq.current;
    try {
      const data = await run();
      if (mine === seq.current) setState({ data, error: null, loading: false });
    } catch (error) {
      if (mine === seq.current) setState((s) => ({ ...s, error: error.message, loading: false }));
    }
  }, [run]);
  useEffect(() => {
    setState((s) => ({ ...s, loading: true }));
    reload();
    const t = setInterval(reload, 60_000);
    return () => clearInterval(t);
  }, [reload]);
  useLiveReload(reload);
  return { ...state, reload };
}

// ---------- who acts ----------
const KIND = {
  agent: { icon: Bot, label: "AI agents", one: "AI agent" },
  person: { icon: UserRound, label: "QNBN's people", one: "person", many: "people" },
  partner: { icon: Handshake, label: "Partners", one: "partner" },
  customer: { icon: Building, label: "Clients", one: "client" },
};
const shortOrg = (org) => /\(([^)]{2,24})\)\s*$/.exec(String(org ?? ""))?.[1] ?? String(org ?? "");

/** One actor of a stage as a chip: a person with their role (and whether they decide), a partner, a client. */
export function ActorChip({ actor }) {
  if (actor.kind === "agent") {
    return (
      <span className="svc-chip is-agent" title={`${actor.name} · ${actor.title ?? "AI agent"}`}>
        <Face agent={actor} size="xs" />
        <span className="svc-chip-text">
          <b>{actor.name}</b>
          <small>{actor.role ?? "AI agent"}</small>
        </span>
      </span>
    );
  }
  if (actor.kind === "person") {
    return (
      <span className={`svc-chip is-person${actor.decides ? " decides" : ""}`} title={[actor.name, actor.role, actor.decides ? "decides at this stage" : null].filter(Boolean).join(" · ")}>
        <PersonMark name={actor.name} size="xs" />
        <span className="svc-chip-text">
          <b>{actor.name}</b>
          <small>{actor.decides ? "Decides" : (actor.role ?? "QNBN")}</small>
        </span>
      </span>
    );
  }
  const org = actor.org ?? actor.name;
  const isAgent = /agent$/i.test(actor.name ?? "");
  // A partner's person (GBI's subsea NOC duty manager) by name, a partner's agent or organisation by the organisation.
  const named = actor.kind === "partner" && !isAgent && actor.org && actor.name !== actor.org;
  return (
    <span className={`svc-chip is-${actor.kind}`} title={[actor.name, actor.org].filter(Boolean).join(" · ")}>
      <OrgMark org={org} kind={actor.kind === "customer" ? "customer" : "partner"} size="xs" />
      <span className="svc-chip-text">
        <b>{actor.kind === "customer" || named ? actor.name : shortOrg(org)}</b>
        <small>{actor.kind === "customer" ? "Client" : isAgent ? "Partner's AI agent" : named ? shortOrg(org) : "Partner"}</small>
      </span>
    </span>
  );
}

/** A stage's cast in a tight space: the agents' faces, then how many people, partners and clients. */
export function StageCast({ actors, max = 3 }) {
  const agents = actors.filter((a) => a.kind === "agent");
  const others = ["person", "partner", "customer"].map((kind) => ({ kind, list: actors.filter((a) => a.kind === kind) })).filter((g) => g.list.length);
  return (
    <span className="svc-stage-cast">
      {agents.length ? <AgentFaces agents={agents} max={max} size="xs" /> : null}
      {others.map(({ kind, list }) => {
        const Icon = KIND[kind].icon;
        const names = listText(list.map((a) => (kind === "partner" ? shortOrg(a.org ?? a.name) : a.name)));
        return (
          <span key={kind} className={`svc-kind is-${kind}${kind === "person" && list.some((a) => a.decides) ? " decides" : ""}`} title={`${KIND[kind].label}: ${names}`} aria-label={`${KIND[kind].label}: ${names}`}>
            <Icon size={11} aria-hidden="true" />
            {list.length > 1 ? list.length : null}
          </span>
        );
      })}
    </span>
  );
}

// ---------- where a running mission is, on the value stream ----------
const STEP_STAGES = [
  [/^(design|plan|read|check|take)\b/i, ["design", "plan", "brief", "enquiry", "intake", "request", "demand", "space"]],
  [/permit|ashghal|wayleave|road-opening/i, ["permits", "approvals"]],
  [/acceptance|otdr|witness/i, ["accept", "connect"]],
  [/access|visit|escort|racks?\b|prepare/i, ["access", "space", "install"]],
  [/reserve|wavelength|landing|kahramaa|power/i, ["backhaul", "build", "facility", "space"]],
  [/crew|splic|works|cabling|duct|civil|schedule|walk|survey/i, ["build", "install", "survey", "connect", "approvals"]],
  [/approv|sign|waive|allocate|price|quote|term|night splicing shifts|work order/i, ["quote", "approvals", "build"]],
  [/hand over|handover|is live|ready|confirmed|opportunity|told|notice|email|whatsapp/i, ["handover", "activate", "accept"]],
  [/design|plan|route|read|check|take|request|batch/i, ["design", "plan", "brief", "enquiry", "intake", "request", "demand", "space"]],
];
/** The stage a mission's current step belongs to, by what the step does (null when unclear). */
export function stageOfStep(title, stages) {
  const ids = new Set(stages.map((s) => s.id));
  for (const [re, candidates] of STEP_STAGES) if (re.test(String(title ?? ""))) return candidates.find((c) => ids.has(c)) ?? null;
  return null;
}

/**
 * The line's value stream, from the request to the service: each stage with its cast and how long it takes. `hot` lists
 * the stages where the AI workforce is at work now; `live` sets the stream flowing.
 */
export function ValueStream({ stages, hot = [], live = false, label = "How QNBN delivers it, stage by stage" }) {
  const busy = new Set(hot);
  return (
    <ol className={`svc-stream${live ? " is-live" : ""}`} style={{ "--n": stages.length }} aria-label={label}>
      {stages.map((s, i) => (
        <li key={s.id} className={`svc-stage${busy.has(s.id) ? " is-hot" : ""}`} title={`${s.name}: ${s.what}`}>
          <span className="svc-stage-dot" aria-hidden="true">
            {i + 1}
          </span>
          <span className="svc-stage-body">
            <b className="svc-stage-name">{s.name}</b>
            <StageCast actors={s.actors} />
            <small className="svc-stage-time">
              <Clock size={10} aria-hidden="true" /> {s.duration}
            </small>
          </span>
          {busy.has(s.id) ? <span className="svc-stage-now">Now</span> : null}
        </li>
      ))}
    </ol>
  );
}

// ---------- missions ----------
/** A mission's status in a word, with its tone. */
export function missionStatus(m) {
  if (m.status === "awaiting_approval") return { label: m.waiting ? "Waiting for a person" : "Waiting", tone: "warn" };
  return statusOf({ ...m, waiting: [] });
}

export function MissionRow({ mission: m, onOpenWorkflow }) {
  const s = missionStatus(m);
  const live = !FINAL.has(m.status) && m.status !== "needs_attention";
  return (
    <li className={`svc-mission is-${s.tone}${live ? " is-live" : ""}`}>
      <span className="svc-mission-dot" aria-hidden="true" />
      <span className="svc-mission-main">
        <b>{m.title}</b>
        <small>
          {s.label} · {since(m.updatedAt)}
          {m.valueQar ? <> · <span className="svc-money">{money(m.valueQar)}</span></> : null}
          {m.value?.hoursReturned ? ` · ${hours(m.value.hoursReturned)} returned` : ""}
        </small>
        {m.outcome ? <span className="svc-mission-outcome">{m.outcome}</span> : m.current?.title ? <span className="svc-mission-outcome">Now: {m.current.title}</span> : null}
      </span>
      <AgentFaces agents={m.cast?.agents ?? []} max={4} size="xs" />
      {onOpenWorkflow ? (
        <button type="button" className="svc-link" onClick={() => onOpenWorkflow(m.id)} aria-label={`Open the mission: ${m.title}`}>
          Open <ArrowUpRight size={13} aria-hidden="true" />
        </button>
      ) : null}
    </li>
  );
}

/** A line of today's work as the workforce tells it: one sentence, with the value it delivered. */
export function NotableRow({ item, onOpenWorkflow }) {
  const tone = item.status === "completed" ? "ok" : item.status === "awaiting_approval" ? "warn" : ["needs_attention", "failed"].includes(item.status) ? "bad" : "ai";
  return (
    <li className={`svc-notable is-${tone}`}>
      <span className="svc-mission-dot" aria-hidden="true" />
      <span className="svc-notable-text">{item.sentence}</span>
      {item.valueQar ? <span className="svc-money">{money(item.valueQar)}</span> : null}
      {onOpenWorkflow && item.missionId ? (
        <button type="button" className="svc-link" onClick={() => onOpenWorkflow(item.missionId)} aria-label={`Open the mission: ${item.title ?? item.sentence}`}>
          <ArrowUpRight size={13} aria-hidden="true" />
        </button>
      ) : null}
    </li>
  );
}

// ---------- Run it now ----------
/** Who a story involves: its agents' faces, QNBN's people (and who signs off), the partners and their agents, the client. */
function StoryCast({ run }) {
  const groups = [
    ["agents", "AI agents", run.cast ?? []],
    ["people", "QNBN's people", run.people ?? []],
    ["partners", "Partners", run.partners ?? []],
    ["customers", (run.customers ?? []).length > 1 ? "Clients" : "Client", run.customers ?? []],
  ].filter(([, , list]) => list.length);
  if (!groups.length) return null;
  return (
    <div className="svc-run-cast" aria-label="Who is in this story">
      {groups.map(([kind, label, list]) => (
        <div key={kind} className={`svc-run-cast-group is-${kind}`}>
          <small>{label}</small>
          {kind === "agents" ? (
            <AgentFaces agents={list} max={8} size="sm" />
          ) : (
            <span className="svc-run-cast-list">
              {list.map((a) => (
                <ActorChip key={`${a.ref}|${a.name}`} actor={a} />
              ))}
            </span>
          )}
        </div>
      ))}
      {run.records ? (
        <small className="svc-run-records">
          <Database size={12} aria-hidden="true" /> {plural(run.records, "record")} written in the CRM as it goes
        </small>
      ) : null}
    </div>
  );
}

/**
 * A line's end-to-end story: what it does with today's records, who works on it, and "Run it now", which hands it to the
 * AI workforce as a real mission; the mission then plays out live in the workforce's panel.
 */
export function RunStory({ line, run, live = false, showLatest = false, onOpenWorkflow, onStarted, wide = false }) {
  const [phase, setPhase] = useState({ state: "idle", error: null, result: null });
  const [open, setOpen] = useState(false);
  if (!run) return null;
  const busy = phase.state === "starting";
  const go = async () => {
    if (busy) return;
    setPhase({ state: "starting", error: null, result: null });
    try {
      const result = await workforceApi.start(run.playbook, run.args ?? {});
      setPhase({ state: "started", error: null, result });
      setOpen(true);
      onStarted?.(result);
    } catch (error) {
      setPhase({ state: "error", error: error.message, result: null });
    }
  };
  const showPanel = open || live || showLatest;
  return (
    <div className={`svc-run${wide ? " is-wide" : ""}${showPanel ? " has-panel" : ""}`}>
      <div className="svc-run-story">
        <span className="svc-run-eyebrow">
          <Sparkles size={13} aria-hidden="true" /> Run it now · {run.label}
        </span>
        <h3 className="svc-run-title">{run.title}</h3>
        {run.facts?.length ? (
          <ul className="svc-run-facts" aria-label="Today's facts">
            {run.facts.map((f) => (
              <li key={f}>{f}</li>
            ))}
          </ul>
        ) : null}
        <p className="svc-run-describe">{run.describe}.</p>
        <StoryCast run={run} />
        <div className="svc-run-row">
          <button type="button" className="aur-btn svc-run-btn" onClick={go} disabled={busy} aria-busy={busy} aria-label={`Run it now: ${run.label}, ${run.title}`}>
            {busy ? <LoaderCircle size={16} className="svc-spin" aria-hidden="true" /> : <Play size={16} aria-hidden="true" />}
            {busy ? "Handing it to the AI workforce…" : "Run it now"}
          </button>
          {run.value?.hoursReturned ? (
            <span className="svc-run-value" title="What the agents take off people's hands, and how much sooner it is delivered">
              {hours(run.value.hoursReturned)} returned{run.value.daysSaved ? ` · ${run.value.daysSaved} days sooner` : ""}
              {run.value.creditsAvoidedQar ? ` · ${money(run.value.creditsAvoidedQar)} credits avoided` : ""}
            </span>
          ) : null}
        </div>
        {phase.state === "started" ? (
          <p className="svc-run-note" role="status">
            {phase.result?.existing ? "Already under way" : "Handed over"}: <b>{phase.result?.title}</b>
            {onOpenWorkflow && phase.result?.missionId ? (
              <button type="button" className="svc-link" onClick={() => onOpenWorkflow(phase.result.missionId)}>
                Open the mission <ArrowUpRight size={13} aria-hidden="true" />
              </button>
            ) : null}
          </p>
        ) : null}
        {phase.state === "error" ? (
          <p className="svc-run-note is-error" role="alert">
            <TriangleAlert size={14} aria-hidden="true" /> {phase.error}
            <button type="button" className="svc-link" onClick={go}>
              <RotateCcw size={13} aria-hidden="true" /> Try again
            </button>
          </p>
        ) : null}
        {!showPanel && line?.recent?.length ? (
          <button type="button" className="svc-link svc-run-show" onClick={() => setOpen(true)} aria-expanded="false">
            Show the latest mission here
          </button>
        ) : null}
      </div>
      {showPanel ? (
        <div className="svc-run-panel">
          <WorkforcePanel context={{ kind: "service", id: line.id, label: line.name }} playbook={{ id: run.playbook, args: run.args ?? {}, label: run.label }} onOpenWorkflow={onOpenWorkflow} title={`${line.short}: the AI workforce at work`} compact limit={3} />
        </div>
      ) : null}
    </div>
  );
}

/** Counts of a cast by kind, with an icon each. */
export function KindCount({ kind, count }) {
  const k = KIND[kind];
  if (!k || !count) return null;
  const Icon = k.icon;
  const text = `${count} ${count === 1 ? k.one : (k.many ?? `${k.one}s`)}`;
  return (
    <span className={`svc-kind is-${kind}`} title={text} aria-label={text}>
      <Icon size={11} aria-hidden="true" /> {count}
    </span>
  );
}

export { Face, FINAL as FINAL_STATES, OrgMark, PersonMark, since };
