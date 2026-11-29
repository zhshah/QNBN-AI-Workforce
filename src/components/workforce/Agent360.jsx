// Agent 360: one AI agent's whole configuration and work, in one place. Profile (identity, instructions, skills, channels,
// tools), the jobs a person can give it (a goal in plain words it works out with its tools, or one of its missions), the
// workflows it leads or works in, its permissions and autonomy, its memory,
// the people it works with, its job rules (who may assign it work, from where, when: enforced by the server) and its
// performance today and over 30 days. "Assign a job" starts a live mission once the rules allow it.
import { useEffect, useMemo, useState } from "react";
import {
  ArrowRight,
  Ban,
  Bot,
  Brain,
  BriefcaseBusiness,
  ChartNoAxesCombined,
  Check,
  ChevronRight,
  ClipboardList,
  Cog,
  Gauge,
  Gavel,
  Handshake,
  Hand,
  IdCard,
  LoaderCircle,
  LockKeyhole,
  MessageSquareQuote,
  PencilRuler,
  Radio,
  ShieldCheck,
  Siren,
  Sparkles,
  UserCheck,
  Workflow,
  Wrench,
} from "lucide-react";
import { api } from "../../api.js";
import Avatar, { agentLook } from "../Avatar.jsx";
import { agentOf } from "../team.js";
import { agentNow } from "../activity/activity.js";
import { AgentEditor } from "../access/AccessAgents.jsx";
import { PersonMark, RoleChip, when } from "../access/accessKit.jsx";
import { MemoryList } from "../designer/AgentStudio.jsx";
import { hoursText, minutesText, RACI, useLiveData } from "./workforceKit.jsx";
import JobRules from "./JobRules.jsx";
import AssignJob from "./AssignJob.jsx";
import AgentJobs from "./AgentJobs.jsx";
import { agentDisplay } from "../agentIdentity.js";

export const AGENT_TABS = [
  { id: "profile", label: "Profile", icon: IdCard },
  { id: "jobs", label: "Jobs", icon: BriefcaseBusiness },
  { id: "workflows", label: "Workflows", icon: Workflow },
  { id: "access", label: "Permissions & autonomy", icon: ShieldCheck },
  { id: "memory", label: "Memory", icon: Brain },
  { id: "people", label: "Human partners", icon: Handshake },
  { id: "rules", label: "Job rules", icon: LockKeyhole },
  { id: "performance", label: "Performance", icon: Gauge },
];

const AUTONOMY = { autonomous: "Autonomous", supervised: "Supervised", advisory: "Advisory" };
const NOW_LABEL = { call: "On a call", busy: "Working", waiting: "Waiting", idle: "Available" };
const MODE = { allow: ["Allowed", "ok"], ask: ["Asks a person", "warn"], deny: ["Denied", "bad"] };
const ROLE = { leads: "Leads it", part: "Works in it", other: "Takes it over" };
const STATE = { pending: "Waiting", approved: "Approved", declined: "Declined", expired: "Expired", blocked: "Blocked", asked: "Asked a person", held: "Left to a person" };

const plural = (n, word, many = `${word}s`) => `${n.toLocaleString("en-US")} ${n === 1 ? word : many}`;
// "9 Oct" for a hotel day (YYYY-MM-DD).
const dayText = (ymd) => new Date(`${ymd}T12:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });

// ---------- the agents ----------

function AgentList({ team, selected, onSelect, workflows, calls }) {
  return (
    <nav className="a360-list" aria-label="AI agents">
      <div className="a360-list-head">
        <Bot size={15} aria-hidden="true" /> AI agents <span>{team.agents.length}</span>
      </div>
      <ul>
        {team.agents.map((a) => {
          const now = agentNow(a, { workflows, calls: calls.live, ops: [] });
          return (
            <li key={a.key}>
              <button type="button" className={`a360-item${a.key === selected ? " is-active" : ""}`} aria-pressed={a.key === selected} onClick={() => onSelect(a.key)}>
                <span className="a360-item-face">
                  <Avatar look={agentLook(a)} talking={now.state === "call"} />
                  <i className={`a360-dot is-${now.state}`} title={NOW_LABEL[now.state]} />
                </span>
                <span className={`a360-item-text${agentDisplay(a).roleFirst ? " is-role" : ""}`}>
                  <strong>
                    {agentDisplay(a).name}
                    {a.custom && (
                      <em className="wk-studio" title="Created in the Agent Studio">
                        Custom
                      </em>
                    )}
                  </strong>
                  <small>{agentDisplay(a).title}</small>
                </span>
              </button>
            </li>
          );
        })}
      </ul>
      <p className="a360-list-foot">New agents from the Agent Studio appear here with their defaults.</p>
    </nav>
  );
}

// ---------- the header ----------

function Hero({ data, agent, now, stale, onAssign, onGive, onOpenDesigner, onTab }) {
  const p = data.profile;
  const rulesChanged = data.rules.changed.length > 0;
  const t = data.performance.today.missions;
  const idle = t.total ? `${t.led} led · ${t.assisted} helped today` : "no missions yet today";
  return (
    <header className={`a360-hero${stale ? " is-stale" : ""}`}>
      <span className={`a360-portrait${now.state === "call" ? " is-call" : ""}`}>
        <Avatar look={agentLook(agent ?? p)} talking={now.state === "call"} />
      </span>
      <div className="a360-id">
        <span className="a360-eyebrow">
          {p.department || "AI agent"} · {p.builtIn ? "Built-in agent" : "Created in the Agent Studio"}
          {stale && <LoaderCircle size={11} className="spin" aria-label="Loading" />}
        </span>
        <h2>
          {agentDisplay(agent ?? p).name} <small>{agentDisplay(agent ?? p).title}</small>
        </h2>
        <p className="a360-summary" title={p.summary}>
          {p.summary || "No job description yet: add one in the Agent Studio."}
        </p>
        <span className="a360-chips">
          <span className={`wk-level is-${p.autonomy}`} title="Autonomy level (Permissions & autonomy)">
            {AUTONOMY[p.autonomy] ?? p.autonomy}
          </span>
          <button type="button" className="a360-chip" onClick={() => onTab("workflows")}>
            <Workflow size={11} aria-hidden="true" /> {plural(data.workflows.length, "workflow")}
          </button>
          <button type="button" className="a360-chip" onClick={() => onTab("people")}>
            <Handshake size={11} aria-hidden="true" /> {plural(data.partners.people.length, "person", "people")}
          </button>
          <button type="button" className="a360-chip" onClick={() => onTab("memory")}>
            <Brain size={11} aria-hidden="true" /> {plural(data.memory.total, "memory", "memories")}
          </button>
          <button type="button" className={`a360-chip${rulesChanged ? " is-warn" : ""}`} onClick={() => onTab("rules")} title="Who may assign it work, from where and when">
            <LockKeyhole size={11} aria-hidden="true" /> {data.rules.assigners ? `Assigned by ${data.partners.assigners.roles.map((r) => r.name).join(" or ")}` : rulesChanged ? "Job rules changed" : "Default job rules"}
          </button>
        </span>
      </div>
      <div className="a360-side">
        <span className={`a360-now is-${now.state}`} title={[now.text, now.sub].filter(Boolean).join(" · ")}>
          <i aria-hidden="true" />
          <span>
            <b>{NOW_LABEL[now.state]}</b>
            <small>{now.state === "idle" ? idle : now.text}</small>
          </span>
        </span>
        <span className="a360-actions">
          <button type="button" className="btn-secondary" onClick={() => onOpenDesigner({ tab: "agents", key: p.key })} title="Name, voice, instructions, skills and memory settings, in the Agent Studio">
            <PencilRuler size={15} aria-hidden="true" /> Agent Studio
          </button>
          <button type="button" className="btn-secondary" onClick={onGive} data-perm="missions.start" title={`Give ${p.name} a job in plain words: it works it out with the tools its skills give it`}>
            <Sparkles size={15} aria-hidden="true" /> Give a job
          </button>
          <button type="button" className="btn-primary" onClick={() => onAssign(null)} data-perm="missions.start" title={`Give ${p.name} a job: it starts as a live mission once its job rules allow it`}>
            <BriefcaseBusiness size={15} aria-hidden="true" /> Assign a job
          </button>
        </span>
      </div>
    </header>
  );
}

// ---------- profile ----------

function ModeChip({ mode }) {
  if (!mode) return null;
  const [label, tone] = MODE[mode] ?? [mode, "muted"];
  return <span className={`a360-mode is-${tone}`}>{label}</span>;
}

function Profile({ data }) {
  const p = data.profile;
  return (
    <div className="a360-grid">
      <section className="a360-card">
        <h4>
          <IdCard size={15} aria-hidden="true" /> Identity
        </h4>
        <dl className="a360-facts">
          <div>
            <dt>Job title</dt>
            <dd>{p.title}</dd>
          </div>
          <div>
            <dt>Department</dt>
            <dd>{p.department || "—"}</dd>
          </div>
          <div>
            <dt>Voice</dt>
            <dd>{p.voiceLabel ?? "—"}</dd>
          </div>
          <div>
            <dt>Languages</dt>
            <dd>{p.languages.join(", ")}</dd>
          </div>
          <div>
            <dt>Autonomy</dt>
            <dd>{AUTONOMY[p.autonomy] ?? p.autonomy}</dd>
          </div>
          <div>
            <dt>Memory</dt>
            <dd>{p.learns ? "Learns from its conversations and missions" : "Keeps only what people pin"}</dd>
          </div>
          <div>
            <dt>Takes new jobs</dt>
            <dd>{hoursText(p.hours)}</dd>
          </div>
        </dl>
        <h4>
          <MessageSquareQuote size={15} aria-hidden="true" /> Instructions and personality
        </h4>
        {p.persona ? <p className="a360-persona">{p.persona}</p> : <p className="a360-muted">{p.builtIn ? "Works from the built-in instructions for its job. Add your own in the Agent Studio: they become part of every call, message and decision." : "No instructions yet: add them in the Agent Studio."}</p>}
      </section>
      <section className="a360-card">
        <h4>
          <Sparkles size={15} aria-hidden="true" /> Skills <small>each one a live integration</small>
        </h4>
        <ul className="a360-skills">
          {p.skills.map((s) => (
            <li key={s.key}>
              <Check size={13} aria-hidden="true" />
              <span>
                <b>{s.label}</b>
                <small>{s.detail}</small>
              </span>
            </li>
          ))}
          {!p.skills.length && <li className="a360-muted">No skills listed.</li>}
        </ul>
        <h4>
          <Radio size={15} aria-hidden="true" /> Channels
        </h4>
        <ul className="a360-channels">
          {p.channels.map((c) => (
            <li key={c.key}>
              <b>{c.label}</b>
              <small>{c.detail}</small>
            </li>
          ))}
        </ul>
      </section>
      <section className="a360-card a360-wide">
        <h4>
          <Wrench size={15} aria-hidden="true" /> Tools it uses <small>each one governed by a permission in Access management</small>
        </h4>
        {data.tools.length ? (
          <table className="a360-table">
            <thead>
              <tr>
                <th scope="col">Tool</th>
                <th scope="col">Used in</th>
                <th scope="col">Permission</th>
                <th scope="col">Now</th>
              </tr>
            </thead>
            <tbody>
              {data.tools.map((t) => (
                <tr key={t.name}>
                  <td>
                    <b>{t.label}</b>
                    <small className="a360-code">{t.name}</small>
                  </td>
                  <td className="a360-muted">{t.where.slice(0, 3).join(" · ")}{t.where.length > 3 ? ` +${t.where.length - 3}` : ""}</td>
                  <td>{t.opLabel ?? <span className="a360-muted">None: it only records what was agreed</span>}</td>
                  <td>
                    <ModeChip mode={t.mode} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <p className="a360-muted">It works through the steps of its workflows: no call tools of its own yet.</p>
        )}
      </section>
    </div>
  );
}

// ---------- jobs ----------

function JobCard({ job, name, team, opLabels, onAssign }) {
  const mine = job.steps.filter((s) => s.mine).length;
  const lead = job.kind === "designed" && job.role === "other" ? agentOf(team, job.lead) : null;
  return (
    <li className={`a360-job is-${job.kind}`}>
      <span className="a360-job-head">
        <strong>{job.label}</strong>
        {job.kind === "designed" && <span className={`a360-role is-${job.role}`}>{job.role === "other" ? `Takes over ${lead?.name ?? job.lead}` : ROLE[job.role]}</span>}
      </span>
      <p>{job.detail ?? (job.kind === "designed" ? "A process designed in the Designer." : "")}</p>
      <span className="a360-job-meta">
        <span>
          <ClipboardList size={11} aria-hidden="true" /> {plural(job.steps.length, "step")} · {mine} by {name}
          {job.role === "other" && job.takeOver ? ` (${job.takeOver} taken over)` : ""}
        </span>
        {job.subjectLabel && (
          <span>
            <UserCheck size={11} aria-hidden="true" /> {job.subjectLabel}
          </span>
        )}
      </span>
      {job.uses.length > 0 && (
        <span className="a360-job-uses" title="Permissions this job uses (Permissions & autonomy)">
          {job.uses.map((op) => (
            <span key={op}>{opLabels[op] ?? op}</span>
          ))}
        </span>
      )}
      <button type="button" className="btn-small a360-job-assign" onClick={() => onAssign(job.id)} data-perm="missions.start">
        <BriefcaseBusiness size={13} aria-hidden="true" /> Assign
      </button>
    </li>
  );
}

function Jobs({ data, team, config, focusKey, onAssign, onTab }) {
  const p = data.profile;
  const opLabels = useMemo(() => Object.fromEntries(data.access.operations.map((o) => [o.key, o.label])), [data.access.operations]);
  const r = data.rules;
  const [showAll, setShowAll] = useState(false);
  const designed = showAll ? data.jobs.designed : data.jobs.designed.filter((j) => j.role !== "other");
  const others = data.jobs.designed.length - data.jobs.designed.filter((j) => j.role !== "other").length;
  return (
    <div className="a360-stack">
      <AgentJobs agentKey={data.key} name={p.name} timeZone={config.timeZone} focusKey={focusKey} />
      <div className="a360-callout">
        <BriefcaseBusiness size={18} aria-hidden="true" />
        <span>
          <strong>Missions {p.name} can be assigned</strong>
          <small>
            A person picks a job, who or what it is about, a priority and a due time. The server checks {p.name}'s job rules and the person's role, then starts it as a live mission.
          </small>
        </span>
        <span className="a360-callout-rule">
          {r.assigners ? (
            <>
              <LockKeyhole size={12} aria-hidden="true" /> Only {data.partners.assigners.roles.map((x) => x.name).join(" or ")}
            </>
          ) : (
            "Anyone who may start missions"
          )}
          {r.hours ? ` · ${r.hours.from}–${r.hours.to}` : ""}
        </span>
        <button type="button" className="btn-small" onClick={() => onTab("rules")}>
          Job rules <ChevronRight size={12} aria-hidden="true" />
        </button>
      </div>
      <h5 className="a360-h5">
        Built-in missions {p.name} leads <span>{data.jobs.builtIn.length}</span>
      </h5>
      {data.jobs.builtIn.length ? (
        <ul className="a360-jobs">
          {data.jobs.builtIn.map((job) => (
            <JobCard key={job.id} job={job} name={p.name} team={team} opLabels={opLabels} onAssign={onAssign} />
          ))}
        </ul>
      ) : (
        <p className="a360-muted">No built-in mission is led by {p.name}: give it a designed workflow below.</p>
      )}
      <h5 className="a360-h5">
        Designed workflows <span>{data.jobs.designed.length}</span>
        {others > 0 && (
          <button type="button" className="link-button" onClick={() => setShowAll((v) => !v)}>
            {showAll ? "Only its own" : `Show ${others} it can take over`}
          </button>
        )}
      </h5>
      {designed.length ? (
        <ul className="a360-jobs">
          {designed.map((job) => (
            <JobCard key={job.id} job={job} name={p.name} team={team} opLabels={opLabels} onAssign={onAssign} />
          ))}
        </ul>
      ) : (
        <p className="a360-muted">{data.jobs.designed.length ? `${p.name} has no designed workflow of its own: “Show … it can take over” lists the others, which it would lead.` : "No designed workflow yet: design one in the Designer."}</p>
      )}
    </div>
  );
}

// ---------- workflows ----------

function StepActor({ step, team }) {
  if (step.kind === "agent") {
    const a = agentOf(team, step.actor);
    return a ? <Avatar look={agentLook(a)} className="a360-step-face" /> : <Bot size={13} aria-hidden="true" />;
  }
  if (step.kind === "person") {
    const key = String(step.actor).replace(/^human:/, "");
    return <PersonMark name={team.contacts.find((c) => c.key === key)?.name ?? key} size={20} />;
  }
  return <Cog size={13} aria-hidden="true" />;
}

function Workflows({ data, team, onOpenDesigner }) {
  if (!data.workflows.length) {
    return (
      <p className="a360-empty">
        <Workflow size={18} aria-hidden="true" /> {data.profile.name} is in no process yet. Design one in the Designer, or give it a designed workflow from Jobs: it then leads it.
      </p>
    );
  }
  return (
    <ul className="a360-flows">
      {data.workflows.map((f) => {
        const mine = f.steps.filter((s) => s.mine).length;
        return (
          <li key={f.id} className={`a360-flow is-${f.role}`}>
            <header>
              <span className={`a360-role is-${f.role}`}>{ROLE[f.role]}</span>
              <span className="a360-flow-title">
                <strong>{f.label}</strong>
                <small>
                  {f.kind === "builtin" ? "Built-in" : "Designed"} · {f.trigger} · {mine} of {f.steps.length} steps by {data.profile.name}
                </small>
              </span>
              <button type="button" className="link-button" onClick={() => onOpenDesigner({ tab: "scenarios", key: f.designer })}>
                Open in the Designer <ArrowRight size={12} aria-hidden="true" />
              </button>
            </header>
            <ol className="a360-steps">
              {f.steps.map((s, i) => (
                <li key={s.key} className={`a360-step is-${s.kind}${s.mine ? " is-mine" : ""}`} title={s.title}>
                  <span className="a360-step-n">{i + 1}</span>
                  <StepActor step={s} team={team} />
                  <span className="a360-step-title">{s.title}</span>
                </li>
              ))}
            </ol>
            {f.people.length > 0 && (
              <p className="a360-flow-people">
                {f.people.map((x, i) => (
                  <span key={`${x.key}-${x.step}-${i}`} className={x.mine ? "is-mine" : undefined} title={x.stepTitle ? `At “${x.stepTitle}”` : undefined}>
                    <RACI letter={x.raci} /> <b>{x.name}</b> {x.does}
                  </span>
                ))}
              </p>
            )}
          </li>
        );
      })}
    </ul>
  );
}

// ---------- permissions & autonomy ----------

function ApprovalList({ items, compact = false }) {
  if (!items.length) return <p className="a360-muted">Nothing: it acts on its own within its permissions.</p>;
  return (
    <ul className={`a360-approvals${compact ? " is-compact" : ""}`}>
      {items.map((item, i) => (
        <li key={`${item.kind}-${item.op ?? item.label}-${i}`}>
          <span className="a360-approval-head">
            {item.kind === "process" ? <Gavel size={12} aria-hidden="true" /> : item.kind === "autonomy" ? <Bot size={12} aria-hidden="true" /> : <Hand size={12} aria-hidden="true" />}
            <b>{item.label}</b>
          </span>
          <small>{item.when}</small>
          <span className="a360-approval-who">
            {item.person && (
              <span className="a360-person-line">
                <PersonMark name={item.person.name} size={18} /> {item.person.name}
                {item.person.role ? <em>{item.person.role}</em> : null}
              </span>
            )}
            {item.approvers?.length > 0 && (
              <span className="a360-roles-line" title={item.approvers.map((r) => r.name).join(", ")}>
                {item.person ? "or in the app: " : ""}
                {item.approvers.slice(0, compact ? 3 : 6).map((r) => (
                  <RoleChip key={r.id} role={r} small />
                ))}
                {item.approvers.length > (compact ? 3 : 6) && <span className="wk-more">+{item.approvers.length - (compact ? 3 : 6)}</span>}
              </span>
            )}
          </span>
        </li>
      ))}
    </ul>
  );
}

function Permissions({ data, config, refresh, onNavigate, onOpenWorkflow }) {
  const a = data.access.agent;
  const requests = data.access.requests.slice(0, 5);
  const events = data.access.events.slice(0, 5);
  return (
    <div className="a360-access">
      <div className="a360-access-editor">
        {a ? (
          <AgentEditor key={`${a.key}|${a.updatedAt}|${a.changed.join(",")}`} agent={a} view={{ operations: data.access.operations, autonomyLevels: data.access.autonomyLevels }} timeZone={config.timeZone} reload={refresh} compact />
        ) : (
          <p className="a360-muted">This agent's permissions are loading.</p>
        )}
      </div>
      <aside className="a360-access-side">
        <section>
          <h5 className="a360-h5">What needs a person</h5>
          <ApprovalList items={data.approvals.items.filter((i) => i.kind !== "process")} compact />
        </section>
        <section>
          <h5 className="a360-h5">Never</h5>
          {data.approvals.denied.length ? (
            <ul className="a360-denied">
              {data.approvals.denied.map((d) => (
                <li key={d.op}>
                  <Ban size={12} aria-hidden="true" /> {d.label}
                </li>
              ))}
            </ul>
          ) : (
            <p className="a360-muted">No operation is denied.</p>
          )}
        </section>
        <section>
          <h5 className="a360-h5">Lately</h5>
          {requests.length + events.length ? (
            <ul className="a360-lately">
              {[...requests.map((r) => ({ id: r.id, at: r.at, text: `Asked to ${r.what}`, tone: r.status === "approved" ? "ok" : r.status === "declined" ? "bad" : r.status === "expired" ? "muted" : "warn", state: r.status, missionId: r.missionId })), ...events.map((e) => ({ id: e.id, at: e.at, text: e.what, tone: e.outcome === "blocked" ? "bad" : e.outcome === "approved" ? "ok" : e.outcome === "asked" ? "warn" : "info", state: e.outcome, missionId: e.missionId }))]
                .sort((x, y) => String(y.at).localeCompare(String(x.at)))
                .slice(0, 6)
                .map((x) => (
                  <li key={x.id}>
                    <span className={`acm-pill is-${x.tone}`}>{STATE[x.state] ?? x.state}</span>
                    <span>{x.text}</span>
                    <small>{when(x.at, config.timeZone)}</small>
                    {x.missionId && (
                      <button type="button" className="link-button" onClick={() => onOpenWorkflow(x.missionId)}>
                        {x.missionId}
                      </button>
                    )}
                  </li>
                ))}
            </ul>
          ) : (
            <p className="a360-muted">Nothing blocked or asked yet.</p>
          )}
        </section>
        <button type="button" className="link-button a360-side-link" onClick={() => onNavigate("access", "agents")}>
          All agents in Access management <ArrowRight size={12} aria-hidden="true" />
        </button>
      </aside>
    </div>
  );
}

// ---------- memory ----------

function MemoryPreview({ data }) {
  const key = data.key;
  const m = data.memory;
  const guests = useMemo(() => {
    const map = new Map(m.subjects.guests.map((g) => [g.id, g.name]));
    for (const g of data.subjects.guests.staying) if (!map.has(g.id)) map.set(g.id, g.name);
    return [...map].map(([id, name]) => ({ id, name, remembered: m.subjects.guests.some((x) => x.id === id) }));
  }, [m.subjects.guests, data.subjects.guests.staying]);
  const [subject, setSubject] = useState("");
  const [preview, setPreview] = useState(m.preview);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  useEffect(() => {
    if (!subject) {
      setPreview(m.preview);
      return;
    }
    let live = true;
    setBusy(true);
    setError(null);
    const [kind, id] = subject.split(":");
    api
      .memoryPreview(key, kind === "guest" ? { guestId: id } : { contact: id })
      .then((p) => live && setPreview(p), (e) => live && setError(e.message))
      .finally(() => live && setBusy(false));
    return () => {
      live = false;
    };
  }, [subject, key, m.preview]);
  return (
    <div className="a360-preview">
      <label className="a360-select">
        <span>Before its next conversation with</span>
        <select value={subject} onChange={(e) => setSubject(e.target.value)}>
          <option value="">anyone (what it always remembers)</option>
          {guests.length > 0 && (
            <optgroup label="Guests">
              {guests.map((g) => (
                <option key={g.id} value={`guest:${g.id}`}>
                  {g.name}
                  {g.remembered ? " · remembered" : ""}
                </option>
              ))}
            </optgroup>
          )}
          {m.subjects.contacts.length > 0 && (
            <optgroup label="Contacts">
              {m.subjects.contacts.map((c) => (
                <option key={c.id} value={`contact:${c.id}`}>
                  {c.name}
                </option>
              ))}
            </optgroup>
          )}
        </select>
      </label>
      {error && <p className="acm-error">{error}</p>}
      <div className={`a360-brief${busy ? " is-loading" : ""}`}>
        {preview.items.length ? (
          <>
            <ul>
              {preview.items.map((x) => (
                <li key={x.id}>
                  {x.pinned && <em className="a360-pin">pinned</em>}
                  {x.subject?.name && <b>{x.subject.name}: </b>}
                  {x.text}
                </li>
              ))}
            </ul>
            <small>Added to its instructions as the conversation starts, as a short brief. Nothing is counted as used by this preview.</small>
          </>
        ) : (
          <p className="a360-muted">Nothing to recall{subject ? " about them" : ""} yet: it starts from its instructions and the hotel's records.</p>
        )}
      </div>
    </div>
  );
}

function Memory({ data }) {
  const m = data.memory;
  const p = data.profile;
  const stats = [
    ["Remembered", m.total],
    ["Pinned", m.pinned],
    ["From conversations", m.bySource.conversation],
    ["From missions", m.bySource.mission],
    ["Taught by people", m.bySource.manual],
    ["Times recalled", m.used],
  ];
  return (
    <div className="a360-stack">
      <ul className="a360-stats">
        {stats.map(([label, n]) => (
          <li key={label}>
            <strong>{n.toLocaleString("en-US")}</strong>
            <small>{label}</small>
          </li>
        ))}
        <li className={`a360-stat-learns${m.learns ? " is-on" : ""}`}>
          <strong>{m.learns ? "Learning" : "Off"}</strong>
          <small>{m.learns ? "from conversations and missions" : "keeps only what is pinned"}</small>
        </li>
      </ul>
      <div className="a360-memory">
        <section className="a360-card">
          <h4>
            <Brain size={15} aria-hidden="true" /> What {p.name} remembers <small>pin, teach or forget</small>
          </h4>
          <MemoryList key={data.key} agent={{ key: data.key, name: p.name, memory: m.learns, memories: m.total }} />
        </section>
        <section className="a360-card">
          <h4>
            <Sparkles size={15} aria-hidden="true" /> What it will recall
          </h4>
          <MemoryPreview key={data.key} data={data} />
        </section>
      </div>
    </div>
  );
}

// ---------- human partners ----------

function People({ data, onTab }) {
  const pp = data.partners;
  const name = data.profile.name;
  return (
    <div className="a360-grid">
      <section className="a360-card a360-wide">
        <h4>
          <Handshake size={15} aria-hidden="true" /> People {name} works with <small>each at a defined step of its processes</small>
        </h4>
        {pp.people.length ? (
          <ul className="a360-partners">
            {pp.people.map((x) => (
              <li key={x.key} className={`is-${x.kind}`}>
                <PersonMark name={x.name} size={34} />
                <span className="a360-partner-who">
                  <strong>{x.name}</strong>
                  <small>
                    {x.role}
                    {x.organisation && x.kind === "partner" ? ` · ${x.organisation}` : ""}
                  </small>
                </span>
                <span className="a360-partner-raci">
                  {x.raci.map((l) => (
                    <RACI key={l} letter={l} />
                  ))}
                </span>
                <p>{x.does.join(" · ")}</p>
                <small className="a360-partner-processes">{x.processes.join(" · ")}</small>
              </li>
            ))}
          </ul>
        ) : (
          <p className="a360-muted">{name} works with no one yet: its processes add the people it calls and informs.</p>
        )}
      </section>
      <section className="a360-card">
        <h4>
          <BriefcaseBusiness size={15} aria-hidden="true" /> Who may give it work
          <button type="button" className="link-button" onClick={() => onTab("rules")}>
            Job rules <ChevronRight size={12} aria-hidden="true" />
          </button>
        </h4>
        <p className="a360-hint">{pp.assigners.anyone ? "Anyone whose role may start missions:" : "Only these roles (its job rules):"}</p>
        <ul className="a360-rolelist">
          {pp.assigners.roles.map((r) => (
            <li key={r.id}>
              <RoleChip role={r} small />
              <small>{r.holders.length ? r.holders.map((h) => h.name).join(", ") : "nobody holds it"}</small>
            </li>
          ))}
        </ul>
      </section>
      <section className="a360-card">
        <h4>
          <Gavel size={15} aria-hidden="true" /> Who approves its work
        </h4>
        <ApprovalList items={data.approvals.items} />
      </section>
      <section className="a360-card">
        <h4>
          <Siren size={15} aria-hidden="true" /> When it needs help
        </h4>
        <p className="a360-hint">A mission that needs attention waits for a person who may cancel, retry or resolve it:</p>
        <ul className="a360-rolelist">
          {pp.escalation.map((r) => (
            <li key={r.id}>
              <RoleChip role={r} small />
              <small>{r.holders.length ? r.holders.map((h) => h.name).join(", ") : "nobody holds it"}</small>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}

// ---------- performance ----------

function Spark({ values }) {
  if (!values?.length) return null;
  const max = Math.max(1, ...values);
  const points = values.map((v, i) => `${(i / Math.max(1, values.length - 1)) * 100},${30 - (v / max) * 28}`).join(" ");
  return (
    <svg className="a360-spark" viewBox="0 0 100 30" preserveAspectRatio="none" aria-hidden="true">
      <polyline points={points} />
    </svg>
  );
}

function Performance({ data, onOpenWorkflow }) {
  const { today, month, fabric } = data.performance;
  const rows = [
    ["Missions it led", (s) => s.missions.led, null],
    ["Helped in other agents' missions", (s) => s.missions.assisted, null],
    ["Completed", (s) => s.missions.completed, null],
    ["Actions (steps, calls, messages, decisions)", (s) => s.operations, null],
    ["Calls", (s) => s.calls, (s) => (s.callMinutes ? minutesText(s.callMinutes) : null)],
    ["Emails and messages", (s) => s.messages, null],
    ["Decisions", (s) => s.decisions, null],
    ["Asked a person to approve", (s) => s.approvalsAsked, null],
    ["Handed to another agent", (s) => s.handoffs.toAgents, null],
    ["Handed to a person", (s) => s.handoffs.toPeople, null],
  ];
  return (
    <div className="a360-grid">
      <section className="a360-card">
        <h4>
          <Gauge size={15} aria-hidden="true" /> Today and the last 30 days
        </h4>
        <table className="a360-table a360-perf">
          <thead>
            <tr>
              <th scope="col" />
              <th scope="col" className="wk-num">
                Today
              </th>
              <th scope="col" className="wk-num">
                30 days
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map(([label, get, extra]) => (
              <tr key={label}>
                <th scope="row">{label}</th>
                <td className="wk-num">
                  <b>{get(today).toLocaleString("en-US")}</b>
                  {extra?.(today) && <small>{extra(today)}</small>}
                </td>
                <td className="wk-num">
                  <b>{get(month).toLocaleString("en-US")}</b>
                  {extra?.(month) && <small>{extra(month)}</small>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
      <section className="a360-card">
        <h4>
          <Workflow size={15} aria-hidden="true" /> Its latest missions
        </h4>
        {month.recent.length ? (
          <ul className="a360-recent">
            {month.recent.map((w) => (
              <li key={w.id}>
                <button type="button" onClick={() => onOpenWorkflow(w.id)} title="Open the mission">
                  <time>{w.day === today.from ? w.clock : `${dayText(w.day)} ${w.clock ?? ""}`}</time>
                  <span>
                    <b>{w.title}</b>
                    <small>
                      {w.trigger} · {w.status.replace(/_/g, " ")}
                    </small>
                  </span>
                  <ChevronRight size={13} aria-hidden="true" />
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="a360-muted">It has not led a mission in the last 30 days.</p>
        )}
        <h4>
          <ChartNoAxesCombined size={15} aria-hidden="true" /> History in Microsoft Fabric
        </h4>
        {fabric?.series ? (
          <div className="a360-fabric">
            <Spark values={fabric.series} />
            <span>
              <b>{fabric.led}</b> missions led · {fabric.completed} completed · {fabric.assisted} assisted, {fabric.from} to {fabric.to}
            </span>
          </div>
        ) : (
          <p className="a360-muted">{fabric?.note ?? (fabric?.status === "loading" ? "Reading the last 30 days from Microsoft Fabric…" : "Microsoft Fabric is not connected in this environment.")}</p>
        )}
      </section>
    </div>
  );
}

// ---------- the page ----------

/** One agent's 360 view, with the agent list on the left and the Assign a job dialog. */
export default function Agent360({ agentKey, onAgent, tab, onTab, team, config, hotel, workflows, calls, liveKey, revision, onOpenWorkflow, onOpenDesigner, onNavigate }) {
  const { data, error, refresh } = useLiveData(() => api.agent360(agentKey), `${liveKey}|${revision}`, agentKey);
  const [assign, setAssign] = useState(null);
  // "Give a job" opens Jobs with the cursor in the job's words.
  const [giveFocus, setGiveFocus] = useState(0);
  const give = () => {
    onTab("jobs");
    setGiveFocus((n) => n + 1);
  };
  const agent = agentOf(team, agentKey);
  const current = AGENT_TABS.some((t) => t.id === tab) ? tab : "profile";
  const now = agent ? agentNow(agent, { workflows, calls: calls.live, ops: [] }) : { state: "idle", text: "", sub: "" };
  const stale = Boolean(data && data.key !== agentKey);
  const counts = data && {
    jobs: data.jobs.builtIn.length + data.jobs.designed.filter((j) => j.role !== "other").length,
    workflows: data.workflows.length,
    memory: data.memory.total,
    people: data.partners.people.length,
    rules: data.rules.changed.length,
  };
  return (
    <div className="a360">
      <AgentList team={team} selected={agentKey} onSelect={onAgent} workflows={workflows} calls={calls} />
      <section className="a360-main" aria-label="Agent 360">
        {!data ? (
          <div className="wk-loading">
            {error ? (
              `Could not load Agent 360: ${error}`
            ) : (
              <>
                <LoaderCircle size={16} className="spin" aria-hidden="true" /> Reading the agent…
              </>
            )}
          </div>
        ) : (
          <>
            <Hero data={data} agent={agent} now={now} stale={stale} onAssign={(jobId) => setAssign({ jobId })} onGive={give} onOpenDesigner={onOpenDesigner} onTab={onTab} />
            <div className="a360-tabs" role="tablist" aria-label={`${data.profile.name}: sections`}>
              {AGENT_TABS.map(({ id, label, icon: Icon }) => (
                <button key={id} type="button" role="tab" aria-selected={current === id} className={current === id ? "is-active" : undefined} onClick={() => onTab(id)}>
                  <Icon size={14} aria-hidden="true" />
                  {label}
                  {id === "rules" && counts.rules > 0 && <em className="a360-tab-flag is-warn">changed</em>}
                  {["jobs", "workflows", "memory", "people"].includes(id) && <em className="a360-tab-count">{counts[id]}</em>}
                </button>
              ))}
            </div>
            <div className={`a360-panel is-${current}${stale ? " is-stale" : ""}`} role="tabpanel">
              {current === "profile" && <Profile data={data} />}
              {current === "jobs" && <Jobs data={data} team={team} config={config} focusKey={giveFocus} onAssign={(jobId) => setAssign({ jobId })} onTab={onTab} />}
              {current === "workflows" && <Workflows data={data} team={team} onOpenDesigner={onOpenDesigner} />}
              {current === "access" && <Permissions data={data} config={config} refresh={refresh} onNavigate={onNavigate} onOpenWorkflow={onOpenWorkflow} />}
              {current === "memory" && <Memory data={data} />}
              {current === "people" && <People data={data} onTab={onTab} />}
              {current === "rules" && <JobRules data={data} config={config} refresh={refresh} />}
              {current === "performance" && <Performance data={data} onOpenWorkflow={onOpenWorkflow} />}
            </div>
          </>
        )}
      </section>
      {assign && data && !stale && (
        <AssignJob
          data={data}
          team={team}
          hotel={hotel}
          initialJob={assign.jobId}
          onClose={() => setAssign(null)}
          onOpenWorkflow={(id) => {
            setAssign(null);
            onOpenWorkflow(id);
          }}
          onAssigned={() => refresh()}
        />
      )}
    </div>
  );
}
