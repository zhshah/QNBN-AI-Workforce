// Ready-made processes: the Telecommunications edition's QNBN process library (one multi-agent process per service and
// situation, grouped by service, each with what it returns and who it involves) and the classic templates built on the
// business data, above the shape of the processes already designed and what they returned.
import { useEffect, useMemo, useRef, useState } from "react";
import { AlarmClock, Bot, BrainCircuit, Building2, ClipboardCheck, Database, Flag, Handshake, LayoutTemplate, Library, ListChecks, LoaderCircle, Mail, MessageCircle, MessageSquareText, PhoneCall, Radar, Repeat, ShieldCheck, Split, TrendingUp, UserCheck, UserRound, Variable, Waypoints, Zap } from "lucide-react";
import { api } from "../../api.js";
import { designerApi } from "./designerApi.js";
import { duration, FLOW_TYPES } from "./flowSteps.jsx";
import { POWER_STEPS } from "./powerSteps.jsx";
import { isClockEvery, minutesWords, presetOf } from "./powerRules.js";
import "./designerPro.css";
import "./designerV6.css";

const ICON = { call: PhoneCall, email: Mail, whatsapp: MessageCircle, sms: MessageSquareText, approval: ShieldCheck, task: ListChecks, d365: ClipboardCheck, partner: Waypoints, human: UserCheck, data: Database, condition: Split, crm: Database, each: Repeat, vendor: Building2, decide: BrainCircuit, end: Flag, action: Zap, agent: Bot, set: Variable, ...Object.fromEntries(Object.entries(FLOW_TYPES).map(([type, t]) => [type, t.icon])) };
const STEP_NAME = { call: "Call", email: "Email", whatsapp: "WhatsApp", sms: "SMS", approval: "Approval", task: "Agent task", d365: "Dynamics 365 task", partner: "Partner agent (A2A)", human: "Person's task", data: "Check the data", condition: "Condition", crm: "Find in Dynamics 365", each: "For each record", vendor: "Choose a vendor", decide: "AI decision", record: "QNBN record", end: "Finish", ...Object.fromEntries(Object.entries(FLOW_TYPES).map(([type, t]) => [type, t.label])), ...Object.fromEntries(Object.entries(POWER_STEPS).map(([type, t]) => [type, t.label])) };
const TRIGGER = { manual: "Run by a person", clock: "On the clock", request: "When a customer asks", signal: "On a live signal", d365: "From Dynamics 365", record: "Dynamics 365 record", event: "When something happens" };
/** How a template starts, in a few words: "Every 30 min", "When an email arrives". */
const triggerName = (t) => (t?.type === "clock" ? (isClockEvery(t) ? `Every ${minutesWords(t.every)}` : t.at ? `At ${t.at}` : TRIGGER.clock) : t?.type === "event" ? (presetOf(t)?.label ?? TRIGGER.event) : (TRIGGER[t?.type] ?? TRIGGER.manual));
// Steps that read or write Dynamics 365: its lists, a message or task for each record, vendors, tasks and QNBN's records.
const DATA_STEPS = new Set(["crm", "each", "vendor", "d365", "record", "d365record"]);
// What a platform that does not run a kind of step yet makes of it (server/designer-templates.js downgrade).
const SIMPLE = { parallel: "side-by-side steps", wait: "waits", subprocess: "sub-processes", d365record: "Dynamics 365 record steps", action: "platform actions", agent: "AI agent jobs", set: "set values" };
const list = (words) => (words.length > 1 ? `${words.slice(0, -1).join(", ")} and ${words.at(-1)}` : (words[0] ?? ""));
const qar = (n) => `QAR ${Math.round(Number(n) || 0).toLocaleString("en-US")}`;

function Portfolio({ scenarios, runs, results }) {
  const total = scenarios.length;
  if (!total) return null;
  const byTrigger = Object.entries(scenarios.reduce((m, s) => ((m[s.trigger.type] = (m[s.trigger.type] ?? 0) + 1), m), {})).sort((a, b) => b[1] - a[1]);
  const usesData = scenarios.filter((s) => ["record", "d365"].includes(s.trigger.type) || s.subject?.type === "record" || s.steps.some((x) => DATA_STEPS.has(x.type))).length;
  const people = scenarios.filter((s) => s.steps.some((x) => ["approval", "human"].includes(x.type))).length;
  const ai = scenarios.filter((s) => s.steps.some((x) => ["decide", "data", "agent"].includes(x.type))).length;
  const steps = scenarios.reduce((sum, s) => sum + s.steps.length, 0);
  const done = runs.filter((r) => r.status === "completed").length;
  const max = Math.max(...byTrigger.map(([, n]) => n));
  const totals = results?.totals;
  return (
    <div className="dp-portfolio">
      <div className="dp-kpis">
        <div className="dp-kpi">
          <span>Processes</span>
          <b>{total}</b>
          <small>{steps} steps in all</small>
        </div>
        <div className="dp-kpi">
          <span>Work with Dynamics 365</span>
          <b>{usesData}</b>
          <small>records, lists, tasks or vendors</small>
        </div>
        <div className="dp-kpi">
          <span>Keep a person in the loop</span>
          <b>{people}</b>
          <small>approvals or people's tasks</small>
        </div>
        <div className="dp-kpi">
          <span>AI judgement</span>
          <b>{ai}</b>
          <small>decisions, data checks or AI agent jobs</small>
        </div>
        {totals ? (
          <div className="dp-kpi is-good" title={results.basis}>
            <span>Returned in {results.days ?? 30} days</span>
            <b>{Math.round(totals.hoursReturned ?? 0).toLocaleString("en-US")} h</b>
            <small>
              {totals.runs} {totals.runs === 1 ? "run" : "runs"} · {qar(totals.valueQar)}
            </small>
          </div>
        ) : (
          <div className="dp-kpi is-good">
            <span>Recent runs</span>
            <b>{runs.length}</b>
            <small>{done} completed</small>
          </div>
        )}
      </div>
      <div className="dp-triggers" aria-label="What starts them">
        {byTrigger.map(([type, n]) => (
          <div key={type} className="dp-trigger-row">
            <span>{TRIGGER[type] ?? type}</span>
            <span className="dp-score-bar">
              <i className="is-accent" style={{ width: `${(n / max) * 100}%` }} />
            </span>
            <b>{n}</b>
          </div>
        ))}
      </div>
    </div>
  );
}

/** One line of what the processes already designed are and what they returned (above the library, which comes first). */
function SummaryStrip({ scenarios, runs, results }) {
  const total = scenarios.length;
  const usesData = scenarios.filter((s) => ["record", "d365"].includes(s.trigger.type) || s.subject?.type === "record" || s.steps.some((x) => DATA_STEPS.has(x.type))).length;
  const people = scenarios.filter((s) => s.steps.some((x) => ["approval", "human"].includes(x.type))).length;
  const totals = results?.totals;
  return (
    <div className="dv-lib-summary" aria-label="Your processes">
      <span>
        <b>{total}</b> {total === 1 ? "process" : "processes"} designed
      </span>
      <span>
        <b>{usesData}</b> with Dynamics 365
      </span>
      <span>
        <b>{people}</b> keep a person in the loop
      </span>
      {totals ? (
        <span className="is-good" title={results.basis}>
          <b>{Math.round(totals.hoursReturned ?? 0).toLocaleString("en-US")} h</b> returned in {results.days ?? 30} days · {qar(totals.valueQar)} · {totals.runs} {totals.runs === 1 ? "run" : "runs"}
        </span>
      ) : (
        <span>
          <b>{runs.length}</b> recent {runs.length === 1 ? "run" : "runs"}
        </span>
      )}
    </div>
  );
}

/** How many cards of `min` px fit across the element (re-measured as it resizes). */
function useColumns(ref, min = 290, gap = 12) {
  const [cols, setCols] = useState(2);
  useEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    const fit = (width) => setCols(Math.max(1, Math.floor((width + gap) / (min + gap))));
    fit(el.clientWidth);
    const observer = new ResizeObserver(([entry]) => fit(entry.contentRect.width));
    observer.observe(el);
    return () => observer.disconnect();
  }, [ref, min, gap]);
  return cols;
}

/** Who a process involves: its agents, QNBN's people, the partners (over A2A or by a person) and the customers. */
export function Cast({ involved, max = 8 }) {
  if (!involved) return null;
  const chips = [
    ...(involved.agents ?? []).map((a) => ({ kind: "agent", icon: Bot, label: a.name, title: `${a.name}: AI agent` })),
    ...(involved.people ?? []).map((p) => ({ kind: "person", icon: UserRound, label: p.name, title: `${p.name}${p.role ? `, ${p.role}` : ""}` })),
    ...(involved.partners ?? []).map((p) => ({ kind: "partner", icon: Handshake, label: p.name, a2a: p.a2a, title: p.a2a ? `${p.name}'s AI agent, over A2A${p.person ? `; ${p.person} too` : ""}` : `${p.person ? `${p.person}, ` : ""}${p.name}` })),
    ...(involved.customers ?? []).map((c) => ({ kind: "customer", icon: Building2, label: c.name, title: c.person ? `${c.person}, ${c.organisation}` : (c.organisation ?? c.name) })),
  ];
  if (!chips.length) return null;
  const shown = chips.slice(0, max);
  return (
    <div className="dv-cast" aria-label="Who is involved" data-raw>
      {shown.map(({ kind, icon: Icon, label, title, a2a }) => (
        <span key={`${kind}-${label}`} className={`dv-cast-chip is-${kind}`} title={title}>
          <Icon size={11} aria-hidden="true" /> {label}
          {a2a && <em>A2A</em>}
        </span>
      ))}
      {chips.length > shown.length && (
        <span className="dv-cast-more" title={chips.slice(max).map((c) => c.label).join(", ")}>
          +{chips.length - shown.length} more
        </span>
      )}
    </div>
  );
}

/** What to tell the designer when a template is opened: kinds of step not run yet, specialists not hired yet. */
function notesOf(t) {
  const notes = [];
  if (t.simplified?.length) {
    const kinds = list(t.simplified.map((type) => SIMPLE[type] ?? type));
    notes.push(`${kinds.charAt(0).toUpperCase()}${kinds.slice(1)} can't run yet, so they come in as agent tasks: change them once they can.`);
  }
  if (t.standIns?.length) {
    const names = t.standIns.map((ref) => t.involved?.agents?.find((a) => a.ref === ref)?.name ?? ref);
    notes.push(`${list(names)} ${names.length === 1 ? "is" : "are"} not in the workforce yet: the core agents do ${names.length === 1 ? "that specialist's" : "their"} steps until you hire them in the Agent Studio.`);
  }
  return notes;
}

function TemplateCard({ t, onUse }) {
  const notes = notesOf(t);
  const slas = t.scenario.steps.filter((s) => s.sla).length;
  const actions = t.scenario.steps.filter((s) => s.type === "action").length;
  const jobs = t.scenario.steps.filter((s) => s.type === "agent").length;
  return (
    <article className="dp-template dv-tpl">
      <header>
        <span className="dp-template-trigger">
          {t.scenario.trigger.type === "record" ? <Radar size={13} aria-hidden="true" /> : t.scenario.trigger.type === "event" ? <Zap size={13} aria-hidden="true" /> : t.scenario.trigger.type === "clock" ? <AlarmClock size={13} aria-hidden="true" /> : <LayoutTemplate size={13} aria-hidden="true" />} {triggerName(t.scenario.trigger)}
        </span>
        <span className="dp-complexity" title={`Complexity ${t.complexity} of 5`}>
          {[1, 2, 3, 4, 5].map((n) => (
            <i key={n} className={n <= t.complexity ? "is-on" : undefined} />
          ))}
        </span>
      </header>
      {t.situation && (
        <span className="dv-tpl-situation" data-raw>
          {t.situation}
        </span>
      )}
      <h3 data-raw>{t.name}</h3>
      <p className="dv-tpl-desc" data-raw>
        {t.description}
      </p>
      {t.value && (
        <p className="dv-tpl-value" data-raw>
          <TrendingUp size={14} aria-hidden="true" /> {t.value}
        </p>
      )}
      <ol className="dp-strip" aria-label="Steps">
        {t.scenario.steps.map((s) => {
          const Icon = ICON[s.type] ?? ListChecks;
          return (
            <li key={s.id} className={`is-${s.type}${s.sla ? " has-sla" : ""}`} title={`${STEP_NAME[s.type] ?? s.type}${s.title ? `: ${s.title}` : ""}${s.sla ? ` · time limit ${duration(s.sla.minutes)}` : ""}`}>
              <Icon size={13} aria-hidden="true" />
            </li>
          );
        })}
      </ol>
      <Cast involved={t.involved} />
      {notes.map((n) => (
        <p key={n} className="dv-tpl-note">
          {n}
        </p>
      ))}
      <footer>
        <small>
          {t.steps} steps{slas ? ` · ${slas} ${slas === 1 ? "time limit" : "time limits"}` : ""}
          {actions ? ` · ${actions} platform ${actions === 1 ? "action" : "actions"}` : ""}
          {jobs ? ` · ${jobs} AI agent ${jobs === 1 ? "job" : "jobs"}` : ""}
        </small>
        <button type="button" className="btn-primary" onClick={() => onUse(t.scenario, notes)} aria-label={`Use this process: ${t.name}`}>
          Use this process
        </button>
      </footer>
    </article>
  );
}

export default function TemplatesGallery({ scenarios, runs, onUse, edition = null }) {
  const [templates, setTemplates] = useState(null);
  const [error, setError] = useState(null);
  const [results, setResults] = useState(null);
  const [group, setGroup] = useState("all");
  const [query, setQuery] = useState("");
  const grid = useRef(null);
  const cols = useColumns(grid);
  useEffect(() => {
    api.designerTemplates().then(setTemplates, (e) => setError(e.message));
    // What the designed processes returned (a server without the analytics simply shows the recent runs instead).
    designerApi.analytics().then(setResults, () => setResults(null));
  }, []);
  const groups = useMemo(() => [...new Map((templates ?? []).map((t) => [t.group?.id ?? "other", t.group ?? { id: "other", name: "More processes", blurb: "" }])).values()], [templates]);
  const library = (templates ?? []).filter((t) => t.library).length;
  // QNBN's library leads the page: what is already designed shrinks to one line above it.
  const compact = edition === "telecom" || library > 0;
  const q = query.trim().toLowerCase();
  const shown = (templates ?? []).filter((t) => (group === "all" || (t.group?.id ?? "other") === group) && (!q || [t.name, t.description, t.situation, t.value, ...(t.tags ?? []), ...Object.values(t.involved ?? {}).flat().map((x) => x.name)].join(" ").toLowerCase().includes(q)));
  return (
    <section className="panel dz-editor dp-gallery" aria-label="Ready-made processes" data-raw>
      <div className="dz-editor-head">
        <span className="dz-lead tone-violet">
          {library ? <Library size={18} aria-hidden="true" /> : <LayoutTemplate size={18} aria-hidden="true" />}
        </span>
        <h2>{library ? "Process library" : "Ready-made processes"}</h2>
        <span className="chip chip-muted">{library ? `${library} multi-agent processes · by service` : "Dynamics 365 · vendors · AI decisions"}</span>
      </div>
      <div className="dz-editor-body">
        {compact ? <SummaryStrip scenarios={scenarios} runs={runs} results={results} /> : <Portfolio scenarios={scenarios} runs={runs} results={results} />}
        {error && <div className="dz-problem is-error">{error}</div>}
        {!templates && !error && (
          <p className="dz-muted">
            <LoaderCircle size={14} className="spin" aria-hidden="true" /> Loading…
          </p>
        )}
        {groups.length > 1 && (
          <div className="dv-lib-bar" role="group" aria-label="Show processes for">
            <button type="button" className="dv-lib-chip" aria-pressed={group === "all"} onClick={() => setGroup("all")}>
              All <b>{templates.length}</b>
            </button>
            {groups.map((g) => (
              <button key={g.id} type="button" className="dv-lib-chip" aria-pressed={group === g.id} onClick={() => setGroup(group === g.id ? "all" : g.id)} title={g.blurb}>
                {g.name} <b>{templates.filter((t) => (t.group?.id ?? "other") === g.id).length}</b>
              </button>
            ))}
            <input className="dv-lib-search" type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Find a process, an agent or a partner" aria-label="Find a process" maxLength={80} />
          </div>
        )}
        {/* Each service's processes side by side; a service with fewer processes than fit across shares the row. */}
        <div className="dv-lib-groups" ref={grid} style={{ "--cols": cols }}>
          {groups.map((g) => {
            const mine = shown.filter((t) => (t.group?.id ?? "other") === g.id);
            if (!mine.length) return null;
            const span = Math.min(mine.length, cols);
            return (
              <section key={g.id} className="dv-group" aria-label={g.name} style={{ gridColumn: `span ${span}` }}>
                {groups.length > 1 && (
                  <header className="dv-group-head">
                    <h3>
                      {g.name} <small>{mine.length}</small>
                    </h3>
                    {g.blurb && <p>{g.blurb}</p>}
                  </header>
                )}
                <div className="dp-templates" style={{ gridTemplateColumns: `repeat(${span}, minmax(0, 1fr))` }}>
                  {mine.map((t) => (
                    <TemplateCard key={t.key} t={t} onUse={onUse} />
                  ))}
                </div>
              </section>
            );
          })}
        </div>
        {templates && !shown.length && <p className="dv-lib-empty">No process matches “{query}”. Try a service, a partner or an agent's name.</p>}
      </div>
    </section>
  );
}
