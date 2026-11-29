import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowUpRight, Bot, Briefcase, Cable, Check, ChevronDown, CircleCheck, CircleX, Clock, Hourglass, Info, LayoutGrid, ListChecks, LoaderCircle, MessageSquareText, Phone, PhoneCall, Play, PlugZap, Quote, Radar, RotateCcw, Send, ShieldCheck, Siren, Sparkles, TriangleAlert, UserRound, UsersRound, Waypoints, Webhook, Workflow, Handshake } from "lucide-react";
import { api, useLive } from "../../api.js";
import { can, useAccess } from "../access/accessStore.js";
import { AgentOrb, openThread } from "../agentic/agenticKit.jsx";
import HeroLight from "../dashboard/HeroLight.jsx";
import { DEMO } from "../demoTexts.js";
import "../agentic/agentic.css";
import "../dashboard/dashboard.css";
import "./booth.css";

// The Showcase: the demo booth. Booth staff pick a story by who starts it (a client or a partner's agent, an employee,
// the network, a connected system) and how many parties take part; one click runs it live on the real systems, and the
// panel follows it: what was sent, the plan, the missions and their calls, who the work waits for, and the outcome.
// "Reset for the next visitor" puts the network, the spare parts and the booth's open work back as they were.

const CATEGORY_ICON = { all: LayoutGrid, external: Handshake, internal: Briefcase, network: Radar, integrations: PlugZap };
const CHANNEL_ICON = { SMS: MessageSquareText, A2A: Waypoints, "AI Orchestrator": Sparkles, "Live Operations": Radar, Webhook, MCP: PlugZap, Alarm: Siren, Process: Workflow, Designer: Workflow };
const TONE_ICON = { start: Play, person: UserRound, agent: Bot, ai: Sparkles, mission: Workflow, ok: CircleCheck, warn: TriangleAlert, fail: CircleX, wait: Hourglass, call: Phone, alarm: Siren, info: Info };
const STATUS = {
  running: { label: "Running live", icon: LoaderCircle, tone: "live" },
  waiting: { label: "Waiting for a person", icon: Hourglass, tone: "wait" },
  attention: { label: "Needs a person", icon: TriangleAlert, tone: "warn" },
  done: { label: "Done", icon: CircleCheck, tone: "ok" },
  ended: { label: "Finished", icon: CircleCheck, tone: "warn" },
  failed: { label: "Could not run", icon: CircleX, tone: "bad" },
  background: { label: "Carries on in the background", icon: Workflow, tone: "info" },
  reset: { label: "Reset", icon: RotateCcw, tone: "info" },
};
const MISSION_TONE = { completed: "ok", needs_attention: "warn", failed: "bad", rejected: "warn", cancelled: "muted", awaiting_approval: "wait" };
const PARTIES = [
  ["all", "All stories"],
  ["one", "One-to-one"],
  ["many", "Many parties"],
];
const READY = { ok: "Ready for the next visitor", warn: "Ready · a reset gives a clean start", bad: "Not ready" };

const dohaTime = () => new Date().toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Qatar" });
const elapsed = (from, to = null) => {
  const s = Math.max(0, Math.round(((to ? Date.parse(to) : Date.now()) - Date.parse(from)) / 1000));
  return s < 3600 ? `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}` : `${Math.floor(s / 3600)} h ${Math.floor((s % 3600) / 60)} min`;
};
const agoText = (iso) => {
  const m = Math.round((Date.now() - Date.parse(iso)) / 60000);
  return m < 1 ? "just now" : m < 60 ? `${m} min ago` : `${Math.round(m / 60)} h ago`;
};
const qar = (n) => `QAR ${Math.round(n).toLocaleString("en-US")}`;

/** Re-renders every `ms` while `on` (a run's clock). */
function useTick(on, ms = 1000) {
  const [, setN] = useState(0);
  useEffect(() => {
    if (!on) return undefined;
    const t = setInterval(() => setN((n) => n + 1), ms);
    return () => clearInterval(t);
  }, [on, ms]);
}

export default function Showcase({ onNavigate, onOpenWorkflow }) {
  useAccess();
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [category, setCategory] = useState("all");
  const [parties, setParties] = useState("all");
  const [selected, setSelected] = useState(null);
  const [starting, setStarting] = useState(null);
  const [notice, setNotice] = useState(null);
  const loading = useRef(false);
  const again = useRef(false);

  const load = useCallback(async () => {
    // One read at a time; a change during a read reads once more after it.
    if (loading.current) {
      again.current = true;
      return;
    }
    loading.current = true;
    try {
      setData(await api.booth());
      setError(null);
    } catch (e) {
      setError(e.message);
    } finally {
      loading.current = false;
      if (again.current) {
        again.current = false;
        load();
      }
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);
  useLive("booth.updated", load);
  const throttle = useRef(0);
  const onNetwork = useCallback(() => {
    if (Date.now() - throttle.current < 2000) return;
    throttle.current = Date.now();
    load();
  }, [load]);
  useLive("network.updated", onNetwork);
  const active = (data?.runs ?? []).some((r) => r.active);
  // The socket pushes every change; this only keeps the page right if it drops.
  useEffect(() => {
    const t = setInterval(load, active ? 5000 : 30000);
    return () => clearInterval(t);
  }, [load, active]);

  const runs = useMemo(() => data?.runs ?? [], [data]);
  // A selected run that is no longer listed (after a reset) simply shows the introduction again.
  const run = runs.find((r) => r.id === selected) ?? null;

  const stories = useMemo(() => (data?.stories ?? []).filter((s) => (category === "all" || s.categories.includes(category)) && (parties === "all" || s.parties === parties)), [data, category, parties]);

  async function start(story) {
    if (!story) return;
    setStarting(story.id);
    setNotice(null);
    try {
      const r = await api.boothRun(story.id);
      // The new run shows at once; the next read brings the stories' "running" state with it.
      setData((d) => (d ? { ...d, runs: [r, ...d.runs.filter((x) => x.id !== r.id)] } : d));
      setSelected(r.id);
      load();
    } catch (e) {
      setNotice({ tone: "bad", text: e.message });
    } finally {
      setStarting(null);
    }
  }

  if (!data) return <div className="bth-page">{error ? <div className="aur-empty">The Showcase could not load: {error}</div> : <div className="aur-empty aur-scan">Loading the Showcase…</div>}</div>;

  const telecom = data.edition.id === "telecom";
  return (
    <div className="bth-page">
      <Hero data={data} telecom={telecom} onReset={load} onNotice={setNotice} />
      <p className="bth-demo-note">
        <ShieldCheck size={14} aria-hidden="true" /> A live demo environment: {data.organisation}'s records are a realistic simulation, and every story runs on the real services: Azure OpenAI, Azure Communication Services, Dynamics 365, Microsoft Teams and Microsoft Fabric. Each step is checked against the presenter's roles.
      </p>
      {notice && (
        <div className={`bth-notice is-${notice.tone}`} role="status">
          {notice.tone === "bad" ? <TriangleAlert size={15} aria-hidden="true" /> : <CircleCheck size={15} aria-hidden="true" />} <span>{notice.text}</span>
          <button type="button" className="bth-notice-x" aria-label="Dismiss" onClick={() => setNotice(null)}>
            ×
          </button>
        </div>
      )}
      <div className="bth-filters">
        <div className="bth-cats" role="tablist" aria-label="Which kind of demo">
          {[{ id: "all", label: "All stories", detail: "Every story in this edition", count: data.stories.length }, ...data.categories].map((c) => {
            const Icon = CATEGORY_ICON[c.id] ?? LayoutGrid;
            return (
              <button key={c.id} type="button" role="tab" aria-selected={category === c.id} className={`bth-cat is-${c.id}`} title={c.detail} onClick={() => setCategory(c.id)}>
                <Icon size={17} aria-hidden="true" />
                <span className="bth-cat-text">
                  <b>{c.label}</b>
                  <small>{c.detail}</small>
                </span>
                <span className="bth-cat-n">{c.count}</span>
              </button>
            );
          })}
        </div>
        <div className="bth-parties" role="radiogroup" aria-label="How many parties take part">
          {PARTIES.map(([id, label]) => (
            <button key={id} type="button" role="radio" aria-checked={parties === id} className={parties === id ? "is-on" : ""} onClick={() => setParties(id)}>
              {id === "one" ? <UserRound size={14} aria-hidden="true" /> : id === "many" ? <UsersRound size={14} aria-hidden="true" /> : null} {label}
            </button>
          ))}
        </div>
      </div>
      <div className="bth-body">
        <div className="bth-grid">
          {stories.map((s) => (
            <StoryCard key={s.id} story={s} categories={data.categories} starting={starting === s.id} canRun={data.can.run && (!s.needs.includes("integrations.manage") || data.can.integrations)} busy={Boolean(starting)} onRun={() => start(s)} onWatch={() => setSelected(s.running)} />
          ))}
          {!stories.length && <div className="aur-empty">No story of this kind in the {data.edition.name} edition yet.</div>}
        </div>
        <aside className="bth-side" aria-label="The story running now">
          {run ? (
            <RunPanel key={run.id} run={run} onClose={() => setSelected(null)} onNavigate={onNavigate} onOpenWorkflow={onOpenWorkflow} onChanged={load} onAgain={() => start(data.stories.find((s) => s.id === run.storyId))} canAgain={!run.active && data.stories.some((s) => s.id === run.storyId)} />
          ) : (
            <Intro runs={runs} onOpen={setSelected} />
          )}
        </aside>
      </div>
    </div>
  );
}

/** The masthead: what this page is, for a visitor, and whether everything is ready for the next one. */
function Hero({ data, telecom, onReset, onNotice }) {
  const [confirming, setConfirming] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [mode, setMode] = useState(null);
  useTick(true, 20_000);
  useEffect(() => {
    if (!confirming) return undefined;
    const t = setTimeout(() => setConfirming(false), 5000);
    return () => clearTimeout(t);
  }, [confirming]);
  const r = data.readiness;
  async function reset() {
    if (!confirming) return setConfirming(true);
    setConfirming(false);
    setResetting(true);
    try {
      const out = await api.boothReset();
      const parts = [out.network && "the network is back to normal", out.stock && "the spare parts are at their opening stock", out.cancelled.length && `${out.cancelled.length} open mission${out.cancelled.length === 1 ? "" : "s"} cancelled`, out.tickets.length && `${out.tickets.length} ticket${out.tickets.length === 1 ? "" : "s"} resolved`, out.resumed && "the agents are back on duty"].filter(Boolean);
      onNotice({ tone: "ok", text: `Ready for the next visitor${parts.length ? `: ${parts.join(", ")}` : ""}.${out.left.length ? ` ${out.left.join(", ")} finish${out.left.length === 1 ? "es" : ""} on a call in progress.` : ""}` });
      await onReset();
    } catch (e) {
      onNotice({ tone: "bad", text: e.message });
    } finally {
      setResetting(false);
    }
  }
  async function callMode(next) {
    setMode(next);
    try {
      await api.callSettings({ mode: next });
      await onReset();
    } catch (e) {
      onNotice({ tone: "bad", text: e.message });
    } finally {
      setMode(null);
    }
  }
  return (
    <section className={`xo-hero bth-hero${telecom ? " net-hero" : ""}`} aria-label="Live demo">
      <HeroLight />
      <div className="bth-hero-id">
        <span className="xo-eyebrow">
          <span>Live demo · Showcase</span> <span className="xo-live">live</span>
        </span>
        <h2>See the AI workforce at work</h2>
        <p className="bth-hero-lead">Pick a story by who starts it. One click runs it end to end on the real systems, and you watch AI agents and people deliver it together.</p>
        <ol className="bth-how">
          <li>
            <b>1</b> Pick a story
          </li>
          <li>
            <b>2</b> One click runs it live
          </li>
          <li>
            <b>3</b> Agents and people deliver
          </li>
        </ol>
        <span className="bth-hero-meta">
          {data.edition.name} edition · {data.organisation} · {data.agents} AI agents · Doha {dohaTime()}
        </span>
      </div>
      <div className={`bth-ready is-${r.overall}`}>
        <div className="bth-ready-head">
          <span className={`bth-ready-pill is-${r.overall}`}>
            {r.overall === "ok" ? <CircleCheck size={15} aria-hidden="true" /> : <TriangleAlert size={15} aria-hidden="true" />} {READY[r.overall]}
          </span>
          {r.active > 0 && <span className="bth-ready-live">{r.active} running</span>}
        </div>
        <ul className="bth-checks">
          {r.checks.map((c) => (
            <li key={c.key} className={`is-${c.state}`}>
              <i aria-hidden="true" />
              <b>{c.label}</b>
              <span>{c.detail}</span>
            </li>
          ))}
        </ul>
        <div className="bth-ready-actions">
          {data.can.reset && (
            <button type="button" className={`bth-reset${confirming ? " is-confirm" : ""}`} disabled={resetting} onClick={reset}>
              {resetting ? <LoaderCircle size={15} className="bth-spin" aria-hidden="true" /> : <RotateCcw size={15} aria-hidden="true" />} {resetting ? "Resetting…" : confirming ? "Click again to reset" : "Reset for the next visitor"}
            </button>
          )}
          {can("calls.place") && (
            <div className="bth-callmode" role="radiogroup" aria-label="Who answers the agents' calls">
              <span>
                <PhoneCall size={13} aria-hidden="true" /> Calls
              </span>
              {[
                ["phone", "Real phones"],
                ["ai", "AI stand-ins"],
              ].map(([id, label]) => (
                <button key={id} type="button" role="radio" aria-checked={r.callMode === id} className={r.callMode === id ? "is-on" : ""} disabled={Boolean(mode)} onClick={() => r.callMode !== id && callMode(id)}>
                  {label}
                </button>
              ))}
            </div>
          )}
        </div>
        {data.lastReset && <small className="bth-ready-last">Last reset {agoText(data.lastReset.at)} by {data.lastReset.by}</small>}
      </div>
    </section>
  );
}

/** One story: who starts it, why it matters, who takes part, what the visitor will see, and the button that runs it. */
function StoryCard({ story: s, categories, starting, canRun, busy, onRun, onWatch }) {
  const [open, setOpen] = useState(false);
  const ChannelIcon = CHANNEL_ICON[s.starter.channel] ?? (s.kind === "tmf" ? Cable : Send);
  const main = s.categories[0];
  const label = (id) => categories.find((c) => c.id === id)?.label ?? id;
  return (
    <article className={`bth-card is-${main}${s.running ? " is-running" : ""}`}>
      <header className="bth-card-top">
        {s.categories.map((c) => (
          <span key={c} className={`bth-badge is-${c}`}>
            {label(c)}
          </span>
        ))}
        <span className="bth-chip">
          {s.parties === "one" ? <UserRound size={12} aria-hidden="true" /> : <UsersRound size={12} aria-hidden="true" />} {s.parties === "one" ? "One-to-one" : "Many parties"}
        </span>
        <span className="bth-chip">
          <Clock size={12} aria-hidden="true" /> {s.minutes} min
        </span>
      </header>
      <h3>{s.title}</h3>
      <p className="bth-starter">
        <span className="bth-starter-icon">
          <ChannelIcon size={15} aria-hidden="true" />
        </span>
        <span>
          <b>{s.starter.who}</b>
          {s.starter.organisation && !s.starter.who.includes(s.starter.organisation) ? `, ${s.starter.organisation}` : ""} · {s.starter.how}
        </span>
      </p>
      <p className="bth-pitch">{s.pitch}</p>
      {(s.agents.length > 0 || s.people.length > 0) && (
        <div className="bth-cast">
          {s.agents.length > 0 && (
            <span className="bth-faces" title={s.agents.map((a) => `${a.name}${a.title ? `, ${a.title}` : ""}`).join(" · ")}>
              <span className="bth-faces-row">
                {s.agents.slice(0, 5).map((a) => (
                  <AgentOrb key={a.key} agentKey={a.key} name={a.name} size={26} />
                ))}
              </span>
              <small>{s.agents.map((a) => a.name).join(", ")}</small>
            </span>
          )}
          {s.people.length > 0 && (
            <span className="bth-people">
              <UsersRound size={13} aria-hidden="true" /> {s.people.slice(0, 3).map((p) => p.name).join(", ")}
              {s.people.length > 3 ? ` +${s.people.length - 3}` : ""}
            </span>
          )}
        </div>
      )}
      <div className="bth-systems">
        {s.systems.map((x) => (
          <span key={x}>{x}</span>
        ))}
      </div>
      {open && (
        <div className="bth-more">
          <h4>
            <ListChecks size={14} aria-hidden="true" /> What you will see
          </h4>
          <ol>
            {s.steps.map((x) => (
              <li key={x}>{x}</li>
            ))}
          </ol>
          {s.people.length > 0 && (
            <>
              <h4>
                <UsersRound size={14} aria-hidden="true" /> The people in it
              </h4>
              <ul className="bth-people-list">
                {s.people.map((p) => (
                  <li key={p.name}>
                    <b>{p.name}</b>
                    {p.role ? `, ${p.role}` : ""}
                    {p.organisation ? ` (${p.organisation})` : ""}
                    {p.how ? <span> · {p.how}</span> : null}
                  </li>
                ))}
              </ul>
            </>
          )}
          <h4>
            <Quote size={14} aria-hidden="true" /> What it sends
          </h4>
          <blockquote>{s.text}</blockquote>
          {s.outcome && (
            <p className="bth-outcome">
              <Sparkles size={13} aria-hidden="true" /> {s.outcome}
            </p>
          )}
        </div>
      )}
      <footer className="bth-card-foot">
        {s.running ? (
          <button type="button" className="bth-run is-watch" onClick={onWatch}>
            <span className="bth-dot" aria-hidden="true" /> Running · watch it
          </button>
        ) : (
          <button type="button" className="bth-run" disabled={!canRun || busy} title={canRun ? "Runs the whole story live, now" : "Your roles do not let you run this story"} onClick={onRun}>
            {starting ? <LoaderCircle size={15} className="bth-spin" aria-hidden="true" /> : <Play size={15} aria-hidden="true" />} {starting ? "Starting…" : "Run live"}
          </button>
        )}
        <button type="button" className="bth-more-btn" aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? "Less" : "What you will see"} <ChevronDown size={14} className={open ? "is-open" : ""} aria-hidden="true" />
        </button>
        {s.last && !s.running && (
          <span className={`bth-last is-${STATUS[s.last.status]?.tone ?? "info"}`} title={`Last run ${s.last.id}`}>
            Last run: {STATUS[s.last.status]?.label.toLowerCase() ?? s.last.status}
          </span>
        )}
      </footer>
    </article>
  );
}

/** The story running (or run): what was sent, who the work waits for, the missions and their calls, and what happened. */
function RunPanel({ run, onClose, onNavigate, onOpenWorkflow, onChanged, onAgain, canAgain }) {
  useTick(run.active);
  const st = STATUS[run.status] ?? STATUS.running;
  const Icon = st.icon;
  const feed = useRef(null);
  // The server keeps the latest notes only: the newest one's time says a note arrived, even once the feed is full.
  const lastNote = run.timeline.at(-1)?.at ?? null;
  useEffect(() => {
    const el = feed.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [lastNote]);
  const go = (link) => {
    if (link?.missionId) return onOpenWorkflow?.(link.missionId);
    if (link?.threadId) return openThread(link.threadId, onNavigate);
    if (link?.view) return onNavigate?.(link.view, link.section ?? null);
    return undefined;
  };
  return (
    <section className={`bth-run-panel is-${st.tone}`}>
      <header className="bth-rp-head">
        <span className={`bth-status is-${st.tone}`}>
          <Icon size={14} className={run.status === "running" ? "bth-spin" : ""} aria-hidden="true" /> {st.label}
        </span>
        <span className="bth-rp-clock" title="Time since the story started">
          <Clock size={13} aria-hidden="true" /> {elapsed(run.startedAt, run.endedAt)}
        </span>
        <button type="button" className="bth-rp-x" aria-label="Close this run" onClick={onClose}>
          ×
        </button>
      </header>
      <h3>{run.title}</h3>
      <p className="bth-rp-status">{run.statusText}</p>
      <div className="bth-sent">
        <span className="bth-sent-who">
          <Send size={13} aria-hidden="true" /> {run.sent.who} · {run.sent.channel}
        </span>
        <blockquote>{run.sent.text}</blockquote>
      </div>
      {run.outputs.length > 0 && (
        <div className="bth-outputs" aria-label="What it produced">
          {run.outputs.map((o) => (
            <span key={`${o.label}|${o.value}`}>
              <small>{o.label}</small> {o.value}
            </span>
          ))}
        </div>
      )}
      {run.waits.length > 0 && (
        <div className="bth-waits">
          <h4>
            <Hourglass size={14} aria-hidden="true" /> Waiting for a person
          </h4>
          {run.waits.map((w) => (
            <WaitCard key={w.id ?? `m-${w.missionId}`} wait={w} onChanged={onChanged} onNavigate={onNavigate} />
          ))}
        </div>
      )}
      {run.missions.length > 0 && (
        <div className="bth-missions">
          <h4>
            <Workflow size={14} aria-hidden="true" /> {run.missions.length === 1 ? "The mission" : `${run.missions.length} missions`}
          </h4>
          {run.missions.map((m) => (
            <button type="button" key={m.id} className={`bth-mission is-${MISSION_TONE[m.status] ?? "live"}`} title="Open it in the Operations center" onClick={() => onOpenWorkflow?.(m.id)}>
              <span className="bth-mission-top">
                {m.lead && <AgentOrb agentKey={m.lead.key} name={m.lead.name} size={22} busy={!["completed", "cancelled", "rejected", "failed"].includes(m.status)} />}
                <b>{m.id}</b>
                <span className="bth-mission-title">{m.title}</span>
                <ArrowUpRight size={13} aria-hidden="true" />
              </span>
              <span className="bth-mission-text">{m.statusText}</span>
              {m.total > 0 && (
                <span className="bth-progress" role="img" aria-label={`${m.done} of ${m.total} steps done`}>
                  <i style={{ width: `${Math.round((m.done / m.total) * 100)}%` }} />
                </span>
              )}
              {m.call && (
                <span className="bth-call">
                  <PhoneCall size={12} aria-hidden="true" /> {m.call.agent ?? "An agent"} {m.call.status === "live" ? "is on the phone with" : "is calling"} {m.call.contact ?? "a person"} · {m.call.real ? "a real phone" : "an AI stand-in answers"}
                </span>
              )}
            </button>
          ))}
        </div>
      )}
      {run.plan && <Plan plan={run.plan} />}
      {(run.report || run.answer) && (
        <div className="bth-answer">
          <h4>
            <Sparkles size={14} aria-hidden="true" /> {run.report ? "The AI Orchestrator's report" : "The answer"}
          </h4>
          <p>{run.report ?? run.answer}</p>
        </div>
      )}
      <div className="bth-feed-head">
        <h4>
          <ListChecks size={14} aria-hidden="true" /> As it happens
        </h4>
        {run.active && (
          <span className="bth-feed-live">
            <span className="bth-dot" aria-hidden="true" /> live
          </span>
        )}
      </div>
      <ol className="bth-feed" ref={feed} aria-live="polite">
        {run.timeline.map((n, i) => {
          const T = TONE_ICON[n.tone] ?? Info;
          const link = n.link && (n.link.missionId || n.link.threadId || n.link.view) ? n.link : null;
          return (
            <li key={`${n.at}-${i}`} className={`is-${n.tone}`}>
              <span className="bth-feed-icon">
                <T size={13} aria-hidden="true" />
              </span>
              <span className="bth-feed-text">
                <time>{n.clock}</time> {n.text}
              </span>
              {link && (
                <button type="button" className="bth-feed-go" title={link.label ?? "Open"} aria-label={link.label ?? "Open"} onClick={() => go(link)}>
                  <ArrowUpRight size={13} aria-hidden="true" />
                </button>
              )}
            </li>
          );
        })}
      </ol>
      <footer className="bth-rp-foot">
        <span className="bth-watch-label">Watch it live</span>
        {run.thread && (
          <button type="button" className="bth-watch" onClick={() => openThread(run.thread.id, onNavigate)}>
            <Sparkles size={13} aria-hidden="true" /> The plan
          </button>
        )}
        {run.watch
          .filter((w) => !(run.thread && w.view === "orchestrator"))
          .map((w) => (
            <button key={w.label} type="button" className="bth-watch" onClick={() => onNavigate?.(w.view, w.section ?? null)}>
              {w.label}
            </button>
          ))}
        {canAgain && (
          <button type="button" className="bth-again" onClick={onAgain}>
            <RotateCcw size={13} aria-hidden="true" /> Run it again
          </button>
        )}
      </footer>
    </section>
  );
}

/** Something the run waits for a person to do, decided right here (or in Microsoft Teams, or Human in the loop). */
function WaitCard({ wait: w, onChanged, onNavigate }) {
  const [busy, setBusy] = useState(null);
  const [error, setError] = useState(null);
  // A person's task is marked done with the note the walkthroughs used for it.
  const note = w.kind === "task" ? (DEMO.taskNote.find((t) => t.who?.test(w.who ?? ""))?.text ?? "Done on site and verified.") : null;
  async function decide(approve) {
    setBusy(approve ? "yes" : "no");
    setError(null);
    try {
      if (w.id) await api.decideAgentRequest(w.id, approve, approve ? note : null);
      else await api.workflowAction(w.missionId, approve ? "approve" : "reject", "");
      await onChanged();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(null);
    }
  }
  const title = w.kind === "plan" ? "Confirm the plan" : w.kind === "task" ? `${w.who ?? "A person"}'s task` : w.who ? `${w.who} approves` : "An approval";
  return (
    <div className={`bth-wait is-${w.kind}`}>
      <p className="bth-wait-what">
        <b>{title}</b> · {w.what}
        {w.amount ? ` · ${qar(w.amount)}` : ""}
      </p>
      {w.detail && <p className="bth-wait-detail">{w.detail}</p>}
      {note && (
        <p className="bth-wait-note">
          <Quote size={12} aria-hidden="true" /> {note}
        </p>
      )}
      <div className="bth-wait-actions">
        <button type="button" className="bth-yes" disabled={Boolean(busy)} onClick={() => decide(true)}>
          {busy === "yes" ? <LoaderCircle size={14} className="bth-spin" aria-hidden="true" /> : <Check size={14} aria-hidden="true" />} {w.kind === "plan" ? "Confirm the plan" : w.kind === "task" ? "Mark done" : "Approve"}
        </button>
        <button type="button" className="bth-no" disabled={Boolean(busy)} onClick={() => decide(false)}>
          {w.kind === "task" ? "Not done" : w.kind === "plan" ? "Decline" : "Reject"}
        </button>
        <button type="button" className="bth-link" onClick={() => onNavigate?.("humanloop", "queue")}>
          Human in the loop <ArrowUpRight size={12} aria-hidden="true" />
        </button>
      </div>
      {error && (
        <p className="bth-wait-error">
          <TriangleAlert size={13} aria-hidden="true" /> {error}
        </p>
      )}
      <small className="bth-wait-hint">{w.agent ? `${w.agent} asks. ` : ""}The same request is in Microsoft Teams and Human in the loop: the first decision counts.</small>
    </div>
  );
}

function Plan({ plan }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="bth-plan">
      <button type="button" className="bth-plan-head" aria-expanded={open} onClick={() => setOpen(!open)}>
        <Sparkles size={14} aria-hidden="true" />
        <span>
          <b>Plan v{plan.version}:</b> {plan.title}
        </span>
        <small>
          {plan.steps.length} step{plan.steps.length === 1 ? "" : "s"}
        </small>
        <ChevronDown size={14} className={open ? "is-open" : ""} aria-hidden="true" />
      </button>
      {open && (
        <ol>
          {plan.steps.map((s) => (
            <li key={s.n}>
              <span>{s.title}</span>
              {s.agent && <small>{s.agent}</small>}
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

/** Nothing selected: how the Showcase works, and the runs since the last reset. */
function Intro({ runs, onOpen }) {
  return (
    <section className="bth-intro">
      <h3>
        <Sparkles size={16} aria-hidden="true" /> How the Showcase works
      </h3>
      <ol className="bth-intro-steps">
        <li>
          <b>Pick a story</b> by who starts it: a client, an employee, the network or a connected system; one-to-one or with many parties.
        </li>
        <li>
          <b>Run it live.</b> The words are filled in for you and sent through the real channel: SMS, the AI Orchestrator, a network alarm, Copilot, A2A or an open API.
        </li>
        <li>
          <b>Watch it here</b>: the plan, the missions, the calls and who the work waits for. Approve here, in Microsoft Teams or in Human in the loop.
        </li>
        <li>
          <b>Reset for the next visitor</b>: the network, the spare parts and the open work go back to normal; the history stays.
        </li>
      </ol>
      {runs.length > 0 && (
        <>
          <h4>Since the last reset</h4>
          <ul className="bth-recent">
            {runs.map((r) => {
              const st = STATUS[r.status] ?? STATUS.running;
              return (
                <li key={r.id}>
                  <button type="button" onClick={() => onOpen(r.id)}>
                    <span className={`bth-status is-${st.tone}`}>{st.label}</span>
                    <b>{r.title}</b>
                    <small>{agoText(r.startedAt)}</small>
                  </button>
                </li>
              );
            })}
          </ul>
        </>
      )}
    </section>
  );
}
