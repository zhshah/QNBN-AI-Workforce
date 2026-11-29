// Agent 360 › Jobs › Give a job: a person gives the agent a goal in plain words (optionally the results it returns and
// the tools it may use), watches it work (every tool it uses, what needs a person, its summary and results) and finds
// its recent jobs with their traces. The agent works with the platform actions its skills grant; every action is
// checked against its permissions and the person's role on the server.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Bot, CircleAlert, CircleCheck, CircleDashed, ListChecks, LoaderCircle, MessagesSquare, Plus, Send, ShieldAlert, ShieldX, Sparkles, Trash2, Wrench, X } from "lucide-react";
import { useLive } from "../../api.js";
import { when } from "../access/accessKit.jsx";
import { agentWorkApi, RISK } from "./agentWorkApi.js";
import "./agentJobs.css";

const OUTPUT_TYPES = [
  ["text", "Text"],
  ["number", "Number"],
  ["boolean", "Yes or no"],
  ["list", "List"],
];
const MAX_OUTPUTS = 12;
const STATUS = { running: ["Working", "info"], done: ["Done", "ok"], needs_approval: ["Needs a person", "warn"], failed: ["Failed", "bad"], stopped: ["Stopped", "warn"] };
const TOOL_STATUS = { done: "done", needs_approval: "needs a person's approval", blocked: "blocked", forbidden: "not in your role", invalid: "not valid", failed: "failed", unavailable: "not available", skipped: "not done twice", running: "still running" };
const VALUE = (value) => (value == null ? null : Array.isArray(value) ? value.join(", ") : typeof value === "boolean" ? (value ? "Yes" : "No") : String(value));
const inputText = (input) => (input == null ? "" : typeof input === "string" ? input : JSON.stringify(input));
// Why an action waits for a person, without the platform's words before it (its label already says so).
const why = (e) => (e.status === "needs_approval" ? String(e.summary ?? "").replace(/^Needs a person's approval:\s*/i, "") : e.summary);

function RiskBadge({ risk }) {
  return <span className={`aj-risk is-${risk}`}>{RISK[risk] ?? risk}</span>;
}

function StatusPill({ status }) {
  const [label, tone] = STATUS[status] ?? [status, "info"];
  return (
    <span className={`aj-status is-${tone}`}>
      {status === "running" && <LoaderCircle size={11} className="spin" aria-hidden="true" />}
      {label}
    </span>
  );
}

/** The tools the agent may use for this job: all of them, or the ones the person ticks (grouped by module). */
function ToolPicker({ tools, chosen, setChosen }) {
  const groups = useMemo(() => {
    const map = new Map();
    for (const t of tools) map.set(t.module, [...(map.get(t.module) ?? []), t]);
    return [...map];
  }, [tools]);
  const all = chosen === null;
  const toggle = (id) => {
    const next = new Set(all ? tools.map((t) => t.id) : chosen);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setChosen(next.size === tools.length ? null : next);
  };
  return (
    <fieldset className="aj-tools">
      <legend>Tools it may use</legend>
      <label className="aj-all">
        <input type="checkbox" checked={all} onChange={() => setChosen(all ? new Set() : null)} /> All its tools ({tools.length})
      </label>
      {groups.map(([module, list]) => (
        <div key={module} className="aj-tool-group">
          <b>{module}</b>
          {list.map((t) => (
            <label key={t.id} className="aj-tool" title={t.description}>
              <input type="checkbox" checked={all || chosen.has(t.id)} onChange={() => toggle(t.id)} />
              <span>{t.title}</span>
              <RiskBadge risk={t.risk} />
              {t.asks && <small className="aj-asks">asks a person first</small>}
            </label>
          ))}
        </div>
      ))}
    </fieldset>
  );
}

/** The results the job must return: a name, a type and what it means. */
function OutputsEditor({ outputs, setOutputs }) {
  const update = (i, patch) => setOutputs(outputs.map((o, j) => (j === i ? { ...o, ...patch } : o)));
  return (
    <fieldset className="aj-outputs">
      <legend>Results it returns</legend>
      {outputs.map((o, i) => (
        <div key={i} className="aj-output">
          <input value={o.label} maxLength={60} onChange={(e) => update(i, { label: e.target.value })} placeholder="e.g. Tickets past the SLA" aria-label={`Result ${i + 1}: name`} />
          <select value={o.type} onChange={(e) => update(i, { type: e.target.value })} aria-label={`Result ${i + 1}: type`}>
            {OUTPUT_TYPES.map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
          <input value={o.description} maxLength={200} onChange={(e) => update(i, { description: e.target.value })} placeholder="What it means (optional)" aria-label={`Result ${i + 1}: what it means`} />
          <button type="button" className="aj-icon" onClick={() => setOutputs(outputs.filter((_x, j) => j !== i))} aria-label={`Remove result ${i + 1}`}>
            <Trash2 size={13} aria-hidden="true" />
          </button>
        </div>
      ))}
      {outputs.length < MAX_OUTPUTS && (
        <button type="button" className="btn-small" onClick={() => setOutputs([...outputs, { label: "", type: "text", description: "" }])}>
          <Plus size={13} aria-hidden="true" /> Add a result
        </button>
      )}
    </fieldset>
  );
}

/** Every step of a job: the tools it used with their plain summary, the colleagues it asked, how it finished. */
function Trace({ trace }) {
  if (!trace?.length) return <p className="a360-muted">No step yet.</p>;
  return (
    <ol className="aj-trace">
      {trace.map((e, i) => {
        const Icon = e.kind === "delegate" ? MessagesSquare : e.kind === "finish" ? CircleCheck : e.kind === "note" ? CircleDashed : e.ok ? CircleCheck : e.status === "needs_approval" ? ShieldAlert : e.status === "blocked" || e.status === "forbidden" ? ShieldX : e.ok === false ? CircleAlert : Wrench;
        const tone = e.ok ? "ok" : e.status === "needs_approval" || e.status === "skipped" ? "warn" : e.ok === false ? "bad" : "info";
        return (
          <li key={`${e.at}-${i}`} className={`aj-step is-${tone} is-${e.kind}`}>
            <Icon size={14} aria-hidden="true" />
            <span className="aj-step-body">
              <span className="aj-step-head">
                <b>{e.title || e.tool}</b>
                {e.kind === "tool" && e.status && e.status !== "done" && <em>{TOOL_STATUS[e.status] ?? e.status}</em>}
              </span>
              {e.summary && <span className="aj-step-text">{why(e)}</span>}
              {e.kind === "tool" && e.input != null && inputText(e.input) !== "{}" && <code className="aj-step-input">{inputText(e.input)}</code>}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

/** One job: its goal and state, the live trace, what needs a person, then its summary and results. */
function JobView({ job, timeZone, onClose }) {
  const outputs = Object.entries(job.outputs ?? {});
  return (
    <section className={`aj-job is-${job.status}`} aria-label="The job" aria-live="polite">
      <header>
        <StatusPill status={job.status} />
        <span className="aj-job-goal">{job.goal}</span>
        <small>
          {when(job.startedAt, timeZone)}
          {job.by?.name ? ` · given by ${job.by.name}` : ""}
          {job.steps ? ` · ${job.steps} step${job.steps === 1 ? "" : "s"}` : ""}
          {job.ms ? ` · ${Math.max(1, Math.round(job.ms / 1000))} s` : ""}
        </small>
        <button type="button" className="aj-icon" onClick={onClose} aria-label="Close the job">
          <X size={14} aria-hidden="true" />
        </button>
      </header>
      <Trace trace={job.trace} />
      {job.needsApproval?.length > 0 && (
        <div className="aj-needs">
          <b>
            <ShieldAlert size={13} aria-hidden="true" /> Needs a person
          </b>
          <ul>
            {job.needsApproval.map((n, i) => (
              <li key={`${n.action}-${i}`}>
                <b>{n.title ?? n.action}</b> {n.reason}
              </li>
            ))}
          </ul>
        </div>
      )}
      {job.status !== "running" && job.summary && <p className="aj-summary">{job.summary}</p>}
      {outputs.length > 0 && (
        <dl className="aj-results">
          {outputs.map(([label, value]) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd>{VALUE(value) ?? <em>not found</em>}</dd>
            </div>
          ))}
        </dl>
      )}
    </section>
  );
}

/** Give a job, follow it live, and the agent's recent jobs. `focusKey`: changed to put the cursor in the job's words. */
export default function AgentJobs({ agentKey, name, timeZone, focusKey = 0 }) {
  const [tools, setTools] = useState(null);
  const [jobs, setJobs] = useState([]);
  const [goal, setGoal] = useState("");
  const [outputs, setOutputs] = useState([]);
  const [chosen, setChosen] = useState(null);
  const [open, setOpen] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const openId = open?.id ?? null;
  const goalRef = useRef(null);
  const timer = useRef(null);

  const loadJobs = useCallback(() => agentWorkApi.jobs(agentKey).then((r) => setJobs(r.jobs ?? []), () => {}), [agentKey]);
  useEffect(() => {
    setTools(null);
    setOpen(null);
    setChosen(null);
    setError(null);
    agentWorkApi.tools(agentKey).then((r) => setTools(r.tools ?? []), (e) => setError(e.message));
    loadJobs();
  }, [agentKey, loadJobs]);

  const loadOpen = useCallback((id) => agentWorkApi.job(agentKey, id).then(setOpen, () => {}), [agentKey]);
  // The live trace: every update of this agent's jobs reloads the list (at most once a second) and the job on show.
  const onJob = useCallback(
    (event) => {
      if (event.agent !== agentKey) return;
      if (event.jobId === openId) loadOpen(openId);
      if (!timer.current)
        timer.current = setTimeout(() => {
          timer.current = null;
          loadJobs();
        }, 1000);
    },
    [agentKey, openId, loadOpen, loadJobs],
  );
  useLive("agent-job.updated", onJob);
  useEffect(() => () => clearTimeout(timer.current), []);
  useEffect(() => {
    if (focusKey) goalRef.current?.focus();
  }, [focusKey]);
  // A job still running is read again every few seconds too, in case an update was missed; and the list once it ends.
  useEffect(() => {
    if (open?.status !== "running") return;
    const t = setInterval(() => loadOpen(open.id), 3000);
    return () => {
      clearInterval(t);
      loadJobs();
    };
  }, [open?.status, open?.id, loadOpen, loadJobs]);

  const give = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const body = { goal, outputs: outputs.filter((o) => o.label.trim()), ...(chosen ? { actions: [...chosen] } : {}) };
      const { jobId } = await agentWorkApi.give(agentKey, body);
      setGoal("");
      await loadOpen(jobId);
      loadJobs();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const running = jobs.filter((j) => j.status === "running").length;
  return (
    <div className="aj">
      <form className="a360-card aj-give" onSubmit={give}>
        <h4>
          <Sparkles size={15} aria-hidden="true" /> Give {name} a job <small>it works it out with its tools; each one is checked</small>
        </h4>
        <label className="aj-goal">
          <span>The job, in plain words</span>
          <textarea ref={goalRef} rows={3} value={goal} maxLength={2000} onChange={(e) => setGoal(e.target.value)} placeholder={`e.g. Find the open cases for our biggest client, check which ones are past their deadline, and tell me who should call them`} />
        </label>
        <details className="aj-more">
          <summary>
            <ListChecks size={13} aria-hidden="true" /> Results it returns{outputs.filter((o) => o.label.trim()).length ? ` (${outputs.filter((o) => o.label.trim()).length})` : " (optional)"}
          </summary>
          <OutputsEditor outputs={outputs} setOutputs={setOutputs} />
        </details>
        <details className="aj-more">
          <summary>
            <Wrench size={13} aria-hidden="true" /> Tools{tools ? (chosen ? ` (${chosen.size} of ${tools.length})` : ` (all ${tools.length})`) : ""}
          </summary>
          {tools ? tools.length ? <ToolPicker tools={tools} chosen={chosen} setChosen={setChosen} /> : <p className="a360-muted">{name} has no tool you may use with it here: its skills (Agent Studio, Admin › Agents) give it tools.</p> : <p className="a360-muted">Reading its tools…</p>}
        </details>
        {error && (
          <p className="acm-error" role="alert">
            {error}
          </p>
        )}
        <div className="aj-actions">
          <button type="submit" className="btn-primary" disabled={busy || goal.trim().length < 8 || (chosen && !chosen.size)} data-perm="missions.start">
            {busy ? <LoaderCircle size={14} className="spin" aria-hidden="true" /> : <Send size={14} aria-hidden="true" />} Give the job
          </button>
          <small>Anything that needs a person's approval is reported, not done. {running ? `${running} running now.` : ""}</small>
        </div>
      </form>
      {open && <JobView job={open} timeZone={timeZone} onClose={() => setOpen(null)} />}
      <section className="aj-recent" aria-label={`${name}'s recent jobs`}>
        <h5 className="a360-h5">
          <Bot size={12} aria-hidden="true" /> Recent jobs <span>{jobs.length}</span>
        </h5>
        {jobs.length ? (
          <ul>
            {jobs.map((j) => (
              <li key={j.id}>
                <button type="button" className={j.id === openId ? "is-open" : undefined} onClick={() => loadOpen(j.id)} aria-pressed={j.id === openId}>
                  <StatusPill status={j.status} />
                  <span className="aj-recent-goal">{j.goal}</span>
                  <small>
                    {when(j.startedAt, timeZone)}
                    {j.via && j.via !== "console" ? ` · ${j.via === "designer" ? "a process" : j.via === "orchestrator" ? "the AI Orchestrator" : j.via}` : ""}
                    {j.parent ? " · asked by a colleague" : ""}
                  </small>
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="a360-muted">No job yet: give {name} one above, or a process or the AI Orchestrator will.</p>
        )}
      </section>
    </div>
  );
}
