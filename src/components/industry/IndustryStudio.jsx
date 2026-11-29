import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowRight, BookOpen, Check, ChevronLeft, ChevronRight, Cpu, Database, GitBranch, Hotel, Languages, LoaderCircle, MessageSquareText, Send, Siren, Sparkles, Target, Trash, Users, Wand2 } from "lucide-react";
import { api } from "../../api.js";
import { formatPhone } from "../../format.js";
import { EDITION_ICONS as ICONS } from "./IndustrySwitch.jsx";
import { industrySwitch, useIndustrySwitch } from "./industrySwitch.js";

const ROLES = ["concierge", "frontoffice", "transport", "operations", "finance", "hr", "it"];
const STARTERS = {
  hospitality: ["Can I get a late check-out?", "Do you have airport transfers?"],
  banking: ["I lost my debit card, what do I do?", "How do I dispute a card payment?"],
  retail: ["Can I return an online order in a store?", "When will my click-and-collect order be ready?"],
  healthcare: ["How do I reschedule my appointment?", "Do I need to fast before a blood test?"],
  telecom: ["Our circuit in West Bay has no light. What happens now?", "What service credits apply to a P1 outage?"],
  oilgas: ["Our carrier will be 18 hours late for its loading window. What now?", "Who pays demurrage when the delay is the seller's?"],
  energy: ["Our hospital lost power on one feeder. How fast is it restored?", "How do I apply for a new 11 kV connection?"],
  aviation: ["My flight was cancelled. Can you rebook me?", "My bag did not arrive in Doha. What do I do?"],
  manufacturing: ["Our polyethylene order is late. When will it ship?", "Can you send the certificate of analysis for our last lot?"],
  construction: ["When will the tower's concrete pour be rescheduled?", "How do I submit a variation for approval?"],
  media: ["Our TV spot did not air last night. What happens now?", "The live match stream keeps buffering. Is there an outage?"],
};
const triggerText = (t, alarms = false) => (t?.type === "signal" ? (alarms ? "On a monitoring alarm" : `On a signal: ${t.signal?.match}`) : t?.type === "clock" ? `Every day at ${t.at}` : t?.type === "request" ? "When a customer asks" : "On demand");
const ALARM_STATUS = { started: "runbook started", joined: "joined the running mission", held: "needs a person", no_runbook: "no runbook matched" };

function PackCard({ pack, selected, active, onSelect }) {
  const Icon = ICONS[pack.icon] ?? Sparkles;
  return (
    <button type="button" className={`ind-card${selected ? " is-selected" : ""}${active ? " is-active" : ""}`} onClick={onSelect} aria-pressed={selected} role="listitem">
      <span className="ind-card-top">
        <span className="ind-card-icon">
          <Icon size={20} aria-hidden="true" />
        </span>
        {active ? <span className="chip chip-ok">Live</span> : pack.generated ? <span className="chip chip-muted">AI-generated</span> : pack.kit?.own ? <span className="chip chip-muted">QNBN-style</span> : null}
      </span>
      <strong>{pack.name}</strong>
      <small>{pack.brand.name}</small>
      <em>{pack.brand.tagline}</em>
      <span className="ind-card-meta">{pack.id === "hospitality" ? `Built-in playbooks · ${pack.knowledge.length} documents` : `${pack.processes.length} processes · ${pack.kit ? `${pack.kit.records} records · ` : ""}${pack.knowledge.length} documents`}</span>
    </button>
  );
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function GenerateCard({ onGenerated }) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(null);
  const [error, setError] = useState(null);
  // The AI drafts the pack in the background (a minute or two): the card follows the job until the pack is saved.
  async function generate() {
    setBusy(true);
    setError(null);
    try {
      let job = await api.generateIndustry(name, description);
      setProgress(job);
      while (job.status === "running") {
        await sleep(2500);
        job = await api.industryGeneration(job.id).catch((err) => (err.status === 404 ? Promise.reject(err) : job));
        setProgress(job);
      }
      if (job.status === "failed") throw new Error(job.error || "The AI could not draft the pack");
      setOpen(false);
      setName("");
      setDescription("");
      onGenerated(job.pack);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
      setProgress(null);
    }
  }
  if (!open)
    return (
      <button type="button" className="ind-card ind-card-gen" onClick={() => setOpen(true)} role="listitem">
        <span className="ind-card-top">
          <span className="ind-card-icon">
            <Wand2 size={20} aria-hidden="true" />
          </span>
        </span>
        <strong>Any industry</strong>
        <small>Generate a pack with AI</small>
        <em>Airline, telecom, government, education…</em>
        <span className="ind-card-meta">Agents, knowledge, processes, home page and records</span>
      </button>
    );
  return (
    <div className="ind-card ind-card-gen is-open" role="listitem">
      <input value={name} onChange={(e) => setName(e.target.value)} maxLength={40} placeholder="Industry, e.g. Education" aria-label="Industry" disabled={busy} />
      <textarea value={description} onChange={(e) => setDescription(e.target.value)} maxLength={600} rows={3} placeholder="Optional: what the business does, its customers, its assets" aria-label="Description" disabled={busy} />
      {error && <div className="dz-problem is-error">{error}</div>}
      {progress && (
        <div className="ind-gen-progress" role="status">
          <LoaderCircle size={13} className="spin" aria-hidden="true" /> {progress.step} · {progress.seconds} s
        </div>
      )}
      <div className="ind-gen-actions">
        <button type="button" className="btn-primary" disabled={busy || name.trim().length < 3} onClick={generate} data-perm="*">
          {busy ? <LoaderCircle size={14} className="spin" aria-hidden="true" /> : <Sparkles size={14} aria-hidden="true" />} {busy ? "Designing the pack…" : "Generate"}
        </button>
        <button type="button" className="btn-small" disabled={busy} onClick={() => setOpen(false)}>
          Cancel
        </button>
      </div>
    </div>
  );
}

/** Every edition in one row that scrolls sideways (arrows, the wheel or a swipe); the chosen one is kept in view. */
function Gallery({ count, selected, children }) {
  const strip = useRef(null);
  const [edges, setEdges] = useState({ left: false, right: false });
  const measure = useCallback(() => {
    const el = strip.current;
    if (el) setEdges({ left: el.scrollLeft > 4, right: el.scrollLeft + el.clientWidth < el.scrollWidth - 4 });
  }, []);
  useEffect(() => {
    measure();
    const el = strip.current;
    if (!el || typeof ResizeObserver === "undefined") return undefined;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [measure, count]);
  useEffect(() => {
    const card = strip.current?.querySelector(".ind-card.is-selected");
    card?.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "smooth" });
  }, [selected, count]);
  const page = (dir) => strip.current?.scrollBy({ left: dir * strip.current.clientWidth * 0.8, behavior: "smooth" });
  // A mouse wheel moves the row sideways (the page itself does not scroll here).
  const onWheel = (event) => {
    const el = strip.current;
    if (el && Math.abs(event.deltaY) > Math.abs(event.deltaX) && el.scrollWidth > el.clientWidth) el.scrollLeft += event.deltaY;
  };
  return (
    <div className="ind-strip">
      <div className="ind-strip-head">
        <span>
          <b>{count}</b> industry editions · choose one to see what it brings, then run it
        </span>
        <span className="ind-strip-nav">
          <button type="button" className="ind-strip-arrow" onClick={() => page(-1)} disabled={!edges.left} aria-label="Earlier editions">
            <ChevronLeft size={16} aria-hidden="true" />
          </button>
          <button type="button" className="ind-strip-arrow" onClick={() => page(1)} disabled={!edges.right} aria-label="More editions">
            <ChevronRight size={16} aria-hidden="true" />
          </button>
        </span>
      </div>
      <div className={`ind-gallery${edges.left ? " has-left" : ""}${edges.right ? " has-right" : ""}`} ref={strip} onScroll={measure} onWheel={onWheel} role="list" aria-label="Industry editions">
        {children}
      </div>
    </div>
  );
}

function TryChat({ pack }) {
  const [messages, setMessages] = useState([]);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const end = useRef(null);
  useEffect(() => {
    end.current?.scrollIntoView({ block: "nearest" });
  }, [messages, busy]);
  const front = pack.agents?.concierge;
  async function send(event) {
    event.preventDefault();
    const content = text.trim();
    if (!content || busy) return;
    const next = [...messages, { role: "user", content }];
    setMessages(next);
    setText("");
    setBusy(true);
    setError(null);
    try {
      const r = await api.industryChat(
        pack.id,
        next.map(({ role, content: c }) => ({ role, content: c })),
      );
      setMessages([...next, { role: "assistant", content: r.reply, sources: r.sources }]);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }
  const starters = STARTERS[pack.id] ?? pack.knowledge.slice(0, 2).map((k) => `Tell me about ${k.title.toLowerCase()}`);
  return (
    <div className="ind-chat">
      <ol className="as-chat-log" aria-live="polite">
        {messages.length === 0 && (
          <li className="as-hint">
            Ask {front?.name ?? "the front-door agent"} ({front?.title}) anything a {pack.terms?.customer ?? "customer"} would: the answer comes from the {pack.name} knowledge in Azure AI Search.
          </li>
        )}
        {messages.map((m, i) => (
          <li key={i} className={`as-msg as-msg-${m.role}`}>
            {m.content}
            {m.sources?.length > 0 && <small className="ind-sources">Sources: {[...new Set(m.sources)].slice(0, 3).join(" · ")}</small>}
          </li>
        ))}
        {busy && (
          <li className="as-msg as-msg-assistant is-typing">
            <LoaderCircle size={13} className="spin" aria-hidden="true" /> {front?.name} is answering…
          </li>
        )}
        <li ref={end} aria-hidden="true" />
      </ol>
      {messages.length === 0 && (
        <div className="as-starters">
          {starters.map((s) => (
            <button key={s} type="button" className="btn-small" onClick={() => setText(s)}>
              {s}
            </button>
          ))}
        </div>
      )}
      {error && <div className="dz-problem is-error">{error}</div>}
      <form className="as-chat-form" onSubmit={send}>
        <input value={text} onChange={(e) => setText(e.target.value)} maxLength={600} placeholder={`Message ${front?.name ?? "the agent"}…`} aria-label="Message" />
        <button type="submit" className="btn-primary" disabled={busy || !text.trim()} title="Send">
          <Send size={15} aria-hidden="true" />
        </button>
      </form>
    </div>
  );
}

/** What the screens will say once the edition runs: pages, missions, words and KPI captions, hotel → edition. */
function WhatSwitches({ pack }) {
  const preview = pack.vocabulary?.preview;
  const rows = preview ? [...preview.pages, ...preview.missions.slice(0, 4), ...preview.words.slice(0, 4), ...preview.kpis.slice(0, 3)] : [];
  if (!rows.length) return null;
  return (
    <>
      <h4>
        <Languages size={14} aria-hidden="true" /> What the screens will say
        <em className="ind-tag">{pack.vocabulary.words} words</em>
      </h4>
      <ul className="ind-list ind-switches">
        {rows.map(([from, to]) => (
          <li key={from}>
            <span>{from}</span>
            <ArrowRight size={12} aria-hidden="true" />
            <strong>{to}</strong>
          </li>
        ))}
      </ul>
    </>
  );
}

/** The pack's business processes; a pack with many groups them (by client or by kind), the first group open. */
function ProcessGroups({ pack }) {
  const groups = [];
  for (const p of pack.processes) {
    const key = p.group ?? "";
    let group = groups.find((g) => g.key === key);
    if (!group) groups.push((group = { key, items: [] }));
    group.items.push(p);
  }
  const item = (p) => (
    <li key={p.name}>
      <strong>{p.name}</strong>
      <small>
        {triggerText(p.trigger, Boolean(pack.alarms))} · {p.steps} steps · led by {pack.agents?.[p.leadAgent]?.name ?? p.leadAgent}
        {p.threeWay ? " · three-way call" : ""}
      </small>
      <p>{p.description}</p>
    </li>
  );
  if (groups.length < 2) return <ol className="ind-processes">{pack.processes.map(item)}</ol>;
  return (
    <div className="ind-groups">
      {groups.map((g, i) => (
        <details key={`${pack.id}:${g.key}`} className="ind-group" open={i === 0}>
          <summary>
            {g.key || "Other"} <em>{g.items.length}</em>
          </summary>
          <ol className="ind-processes">{g.items.map(item)}</ol>
        </details>
      ))}
    </div>
  );
}

/**
 * Monitoring alarms (an edition with runbooks, such as Telecommunications): the console stands in for the network
 * management system. The same alarm by SMS, WhatsApp or email to the mailbox starts the same runbook.
 */
function AlarmConsole({ pack, live, config, onOpenWorkflow }) {
  const samples = pack.processes.filter((p) => p.alarm);
  const [view, setView] = useState(null);
  const [pick, setPick] = useState(samples[0]?.name ?? "");
  const [text, setText] = useState(samples[0]?.alarm ?? "");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);
  const [error, setError] = useState(null);
  const load = useCallback(() => (live ? api.alarms().then(setView, () => {}) : Promise.resolve()), [live]);
  // Alarms by SMS, WhatsApp or email show here too.
  useEffect(() => {
    load();
    if (!live) return undefined;
    const timer = setInterval(load, 10_000);
    return () => clearInterval(timer);
  }, [load, live]);
  const choose = (name) => {
    setPick(name);
    setText(samples.find((p) => p.name === name)?.alarm ?? "");
    setResult(null);
    setError(null);
  };
  async function send() {
    setBusy(true);
    setError(null);
    setResult(null);
    try {
      const runbook = view?.runbooks?.find((r) => r.name === pick);
      // The sample as it is goes to its own runbook; an edited alarm is matched on its words, like a real one.
      const sample = samples.find((p) => p.name === pick)?.alarm;
      setResult(await api.raiseAlarm(runbook && text.trim() === sample ? { scenarioId: runbook.id, text } : { text }));
      load();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }
  const sms = config?.sms?.infobip || config?.sms?.from;
  const channels = [sms && `SMS to ${formatPhone(sms)}`, config?.whatsapp?.number && `WhatsApp to ${formatPhone(config.whatsapp.number)}`, config?.email?.mailbox && `email to ${config.email.mailbox}`].filter(Boolean);
  if (!samples.length) return null;
  return (
    <>
      <h4>
        <Siren size={14} aria-hidden="true" /> Monitoring alarms
        <em className="ind-tag">{samples.length} runbooks</em>
      </h4>
      <p className="ind-muted">
        The {pack.alarms.source} writes to the AI workforce and the matching runbook starts at once: send an alarm from here{channels.length ? `, or by ${channels.join(", ")}` : ""}. An alarm starts with CRITICAL, MAJOR, MINOR, WARNING, ALARM or ALERT.
      </p>
      <div className="ind-alarm">
        <select value={pick} onChange={(e) => choose(e.target.value)} aria-label="Runbook">
          {samples.map((p) => (
            <option key={p.name} value={p.name}>
              {p.name}
            </option>
          ))}
        </select>
        <textarea value={text} onChange={(e) => setText(e.target.value)} rows={4} maxLength={600} aria-label="The alarm, as the monitoring system sends it" />
        <div className="ind-alarm-actions">
          <button type="button" className="btn-primary" disabled={!live || busy || !text.trim()} onClick={send} data-perm="missions.start">
            {busy ? <LoaderCircle size={14} className="spin" aria-hidden="true" /> : <Siren size={14} aria-hidden="true" />} Send the alarm
          </button>
          {!live && <small>Run as {pack.name} first: the runbooks start in the running edition.</small>}
        </div>
      </div>
      {error && <div className="dz-problem is-error">{error}</div>}
      {result && (
        <div className={`ind-alarm-result is-${result.status}`} role="status">
          <span>
            <strong>
              {result.id} · {result.severityLabel}
            </strong>{" "}
            {result.statusText}
          </span>
          {result.missionId && onOpenWorkflow && (
            <button type="button" className="btn-small" onClick={() => onOpenWorkflow(result.missionId)}>
              Open mission <ArrowRight size={12} aria-hidden="true" />
            </button>
          )}
        </div>
      )}
      {view?.recent?.length > 0 && (
        <ol className="ind-list ind-alarms" aria-label="Recent alarms">
          {view.recent.slice(0, 5).map((a) => (
            <li key={a.id}>
              <em>{a.clock}</em> <strong>{a.severityLabel}</strong> by {a.channelLabel}
              {a.from ? ` (${a.from})` : ""} · {a.scenarioName ?? "no runbook"} · {ALARM_STATUS[a.status] ?? a.status}
              {a.missionId && onOpenWorkflow && (
                <button type="button" className="link-button" onClick={() => onOpenWorkflow(a.missionId)}>
                  {a.missionId}
                </button>
              )}
            </li>
          ))}
        </ol>
      )}
    </>
  );
}

function PackDetail({ pack, hotel, live, busy, onApply, onDelete, config, onOpenWorkflow }) {
  const Icon = ICONS[pack.icon] ?? Sparkles;
  const isHotel = pack.id === "hospitality";
  return (
    <section className="ind-detail" aria-label={`${pack.name} pack`}>
      <header className="ind-detail-head">
        <span className="ind-card-icon">
          <Icon size={22} aria-hidden="true" />
        </span>
        <div>
          <h3>{pack.brand.name}</h3>
          <p>{pack.brand.description}</p>
        </div>
        <div className="ind-detail-actions">
          {live ? (
            <span className="chip chip-ok">
              <Check size={13} aria-hidden="true" /> Running now
            </span>
          ) : (
            <button type="button" className="btn-primary" disabled={Boolean(busy)} onClick={onApply} data-perm="*">
              {busy === `apply:${pack.id}` ? <LoaderCircle size={15} className="spin" aria-hidden="true" /> : <ArrowRight size={15} aria-hidden="true" />} {isHotel ? "Back to Hospitality" : `Run as ${pack.name}`}
            </button>
          )}
          {pack.generated && !live && (
            <button type="button" className="btn-secondary" disabled={Boolean(busy)} onClick={onDelete} title="Delete this generated pack" data-perm="*">
              <Trash size={15} aria-hidden="true" />
            </button>
          )}
        </div>
      </header>
      <div className="ind-cols">
        <div className="ind-col">
          <h4>
            <Users size={14} aria-hidden="true" /> The AI workforce{isHotel ? "" : ", recast"}
          </h4>
          <ol className="ind-team">
            {ROLES.map((key) => {
              const a = pack.agents?.[key];
              const h = hotel.agents?.[key];
              if (!a) return null;
              return (
                <li key={key}>
                  {!isHotel && (
                    <span className="ind-from">
                      {h?.name}
                      <small>{h?.title}</small>
                    </span>
                  )}
                  {!isHotel && <ArrowRight size={13} aria-hidden="true" className="ind-arrow" />}
                  <span className="ind-to">
                    {a.name}
                    <small>
                      {a.title}
                      {a.department ? ` · ${a.department}` : ""}
                    </small>
                  </span>
                </li>
              );
            })}
          </ol>
          {pack.contacts.length > 0 && (
            <>
              <h4>
                <Users size={14} aria-hidden="true" /> People the agents call
              </h4>
              <ul className="ind-list">
                {pack.contacts.map((c) => (
                  <li key={c.key}>
                    <strong>{c.name}</strong> {c.role}
                    {c.organisation ? `, ${c.organisation}` : ""}
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
        <div className="ind-col">
          <h4>
            <GitBranch size={14} aria-hidden="true" /> Business processes
            {pack.installed?.scenarios?.length > 0 && <em className="ind-tag">in the designer</em>}
          </h4>
          {isHotel ? (
            <p className="ind-muted">The hotel runs its built-in playbooks (VIP arrival, lost luggage, overbooking, maintenance, waitlist…) and the scenarios you design.</p>
          ) : (
            <ProcessGroups pack={pack} />
          )}
          <h4>
            <BookOpen size={14} aria-hidden="true" /> Knowledge in Azure AI Search
          </h4>
          <ul className="ind-list ind-docs">
            {pack.knowledge.slice(0, 8).map((k) => (
              <li key={k.id}>
                <em>{k.category}</em> {k.title}
              </li>
            ))}
            {pack.knowledge.length > 8 && <li className="ind-muted">and {pack.knowledge.length - 8} more</li>}
          </ul>
          <h4>
            <Cpu size={14} aria-hidden="true" /> Assets the IoT predictions watch
          </h4>
          <ul className="ind-list">
            {pack.assets.map((x) => (
              <li key={x.name}>
                <strong>{x.name}</strong> {x.watch}
              </li>
            ))}
          </ul>
        </div>
        <div className="ind-col ind-col-try">
          <h4>
            <MessageSquareText size={14} aria-hidden="true" /> Try it
          </h4>
          <TryChat key={pack.id} pack={pack} />
          {pack.alarms && <AlarmConsole key={`alarms-${pack.id}`} pack={pack} live={live} config={config} onOpenWorkflow={onOpenWorkflow} />}
          {!isHotel && <WhatSwitches pack={pack} />}
          <h4>
            <Database size={14} aria-hidden="true" /> Same integrations, mapped
          </h4>
          <dl className="ind-map">
            {pack.mapping.d365 && (
              <>
                <dt>Dynamics 365</dt>
                <dd>{pack.mapping.d365}</dd>
              </>
            )}
            {pack.mapping.fabric && (
              <>
                <dt>Microsoft Fabric</dt>
                <dd>{pack.mapping.fabric}</dd>
              </>
            )}
            {pack.mapping.acs && (
              <>
                <dt>Communication Services</dt>
                <dd>{pack.mapping.acs}</dd>
              </>
            )}
          </dl>
          {pack.kpis.length > 0 && (
            <>
              <h4>
                <Target size={14} aria-hidden="true" /> Value it reports
              </h4>
              <div className="ind-kpis">
                {pack.kpis.map((k) => (
                  <span key={k}>{k}</span>
                ))}
              </div>
            </>
          )}
        </div>
      </div>
    </section>
  );
}

/**
 * The Industry Accelerator: the same agents, integrations and autonomy re-targeted at banking, retail, healthcare or
 * any industry the AI drafts a pack for. Applying a pack recasts the agents, indexes its knowledge in Azure AI Search
 * and installs its processes in the designer; "Back to Hospitality" restores the hotel exactly as saved.
 */
export default function IndustryStudio({ config, onOpenWorkflow }) {
  const [view, setView] = useState(null);
  const [selected, setSelected] = useState(null);
  const [busy, setBusy] = useState(null);
  const [error, setError] = useState(null);
  const [notice, setNotice] = useState(null);
  const load = useCallback(
    () =>
      api.industry().then(
        (v) => {
          setView(v);
          setError(null);
          setSelected((s) => s ?? v.active);
          return v;
        },
        (err) => setError(err.message),
      ),
    [],
  );
  // Another console may switch the industry: follow it.
  useEffect(() => {
    load();
  }, [load, config?.industry?.id]);
  const switching = useIndustrySwitch().phase === "running";

  if (!view) return <div className="ind ind-loading">{error ? `Could not load the industry studio: ${error}` : "Loading the industry studio…"}</div>;
  const pack = view.packs.find((p) => p.id === selected) ?? view.packs[0];
  const hotel = view.packs.find((p) => p.id === "hospitality");
  const active = view.packs.find((p) => p.id === view.active) ?? hotel;

  // The full-screen switch shows each part as it changes, then what changed, with one click back.
  function apply(id) {
    const target = view.packs.find((p) => p.id === id);
    setError(null);
    setNotice(null);
    industrySwitch.start({ id, name: target.name, organisation: target.brand.name, icon: target.icon });
  }

  async function remove(id) {
    if (!window.confirm("Delete this generated industry pack?")) return;
    setBusy(`delete:${id}`);
    try {
      await api.deleteIndustry(id);
      setSelected(view.active);
      await load();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(null);
    }
  }

  return (
    // Each pack is shown in its own words: the screens' vocabulary layer leaves the studio as written.
    <div className="ind" data-raw>
      <section className="ind-hero">
        <div>
          <h2>Industry Accelerator</h2>
          <p>Switch the whole platform to another industry in one click; the data stays as it is.</p>
        </div>
        <div className="ind-running">
          <small>Running as</small>
          <strong>{active.brand.name}</strong>
          <span>{active.name} edition</span>
          {active.id !== "hospitality" && (
            <button type="button" className="btn-small" disabled={Boolean(busy) || switching} onClick={() => apply("hospitality")} data-perm="*">
              {switching ? <LoaderCircle size={13} className="spin" aria-hidden="true" /> : <Hotel size={13} aria-hidden="true" />} Back to Hospitality
            </button>
          )}
        </div>
      </section>
      {error && <div className="banner-error">{error}</div>}
      {notice && (
        <div className="ind-notice" role="status">
          <Check size={15} aria-hidden="true" /> {notice}
        </div>
      )}
      <Gallery count={view.packs.length} selected={pack.id}>
        <GenerateCard
          onGenerated={async (p) => {
            await load();
            if (p?.id) setSelected(p.id);
          }}
        />
        {view.packs.map((p) => (
          <PackCard key={p.id} pack={p} selected={p.id === pack.id} active={p.id === view.active} onSelect={() => setSelected(p.id)} />
        ))}
      </Gallery>
      <PackDetail pack={pack} hotel={hotel} live={pack.id === view.active} busy={busy || (switching && "switching")} onApply={() => apply(pack.id)} onDelete={() => remove(pack.id)} config={config} onOpenWorkflow={onOpenWorkflow} />
    </div>
  );
}
