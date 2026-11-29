import { useMemo, useState } from "react";
import { ArrowDownRight, ArrowUpRight, Ban, Bot, Check, CircleCheck, Hand, Hourglass, LoaderCircle, PauseCircle, RotateCcw, Save, ShieldCheck, Sparkles, X } from "lucide-react";
import { api } from "../../api.js";
import Avatar, { agentLook } from "../Avatar.jsx";
import { can } from "./accessStore.js";
import { PageHead, qar, when } from "./accessKit.jsx";
import TeamsBadge from "../teams/TeamsBadge.jsx";
import { agentDisplay } from "../agentIdentity.js";

const RANK = { deny: 0, ask: 1, allow: 2 };
const MODE = { allow: ["Allowed", Check], ask: ["Ask a person", Hand], deny: ["Denied", Ban] };
const OUTCOME = { blocked: ["Blocked", "bad"], asked: ["Asked a person", "warn"], approved: ["Approved", "ok"], declined: ["Declined", "bad"], expired: ["No decision in time", "muted"], held: ["Left to a person", "info"] };
const REQUEST_STATE = { pending: ["Waiting for a person", "warn"], approved: ["Approved", "ok"], declined: ["Declined", "bad"], expired: ["Expired", "muted"] };

const limitText = (o, n) => (o?.unit === "%" ? `${n}%` : qar(n));
const modeText = (v, o) => `${MODE[v.mode][0]}${v.mode === "allow" && v.limit != null ? ` up to ${limitText(o, v.limit)}` : ""}`;
const same = (a, b) => a.mode === b.mode && (a.limit ?? null) === (b.limit ?? null);

/** Compared with the agent's defaults: "up" (more than its job needs), "down" (less), or null. */
function drift(value, base) {
  if (same(value, base)) return null;
  if (RANK[value.mode] !== RANK[base.mode]) return RANK[value.mode] > RANK[base.mode] ? "up" : "down";
  if (value.mode !== "allow") return null;
  if (value.limit == null) return "up";
  if (base.limit == null) return "down";
  return value.limit > base.limit ? "up" : "down";
}

function Drift({ dir }) {
  if (!dir) return null;
  return dir === "up" ? (
    <span className="acm-drift is-up" title="Elevated above its default">
      <ArrowUpRight size={12} aria-hidden="true" /> Elevated
    </span>
  ) : (
    <span className="acm-drift is-down" title="Restricted below its default">
      <ArrowDownRight size={12} aria-hidden="true" /> Restricted
    </span>
  );
}

/**
 * One agent's operations (allow, ask a person, deny, with limits) and autonomy level: elevate or restrict, with a reason.
 * `compact` (Agent 360, which has its own header) shows only the state line; `onOpen360` adds a link to the agent's 360.
 */
export function AgentEditor({ agent, view, timeZone, reload, compact = false, onOpen360 = null }) {
  const [draft, setDraft] = useState(() => ({ ops: structuredClone(agent.ops), autonomy: agent.autonomy }));
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(null);
  const [error, setError] = useState(null);
  const ops = view.operations;
  const changed = ops.filter((o) => !same(draft.ops[o.key], agent.ops[o.key]));
  const autonomyChanged = draft.autonomy !== agent.autonomy;
  const dirty = changed.length > 0 || autonomyChanged;
  const offDefault = agent.changed.length;
  const set = (op, patch) => setDraft((d) => ({ ...d, ops: { ...d.ops, [op]: { ...d.ops[op], ...patch } } }));
  const save = async () => {
    setBusy("save");
    setError(null);
    try {
      await api.setAgentAccess(agent.key, { ops: Object.fromEntries(changed.map((o) => [o.key, draft.ops[o.key]])), autonomy: draft.autonomy, reason: reason.trim() });
      setReason("");
      await reload();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(null);
    }
  };
  const reset = async () => {
    if (!window.confirm(`Reset ${agent.name}'s permissions and autonomy to the defaults of its job?`)) return;
    setBusy("reset");
    setError(null);
    try {
      await api.resetAgentAccess(agent.key, reason.trim());
      setReason("");
      await reload();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(null);
    }
  };
  const groups = [...new Set(ops.map((o) => o.group))];
  const state = (
    <span className="acm-tags">
      <span className="chip chip-muted">{agent.builtIn ? "Built-in agent" : "Created in the Agent Studio"}</span>
      {offDefault > 0 ? <span className="chip chip-warn">{offDefault} change{offDefault === 1 ? "" : "s"} from its defaults</span> : <span className="chip chip-ok">On its defaults</span>}
      {agent.updatedAt && (
        <span className="acm-muted">
          Changed by {agent.updatedBy} · {when(agent.updatedAt, timeZone)}
        </span>
      )}
    </span>
  );
  return (
    <div className={`acm-agent-editor${compact ? " is-compact" : ""}`}>
      {compact ? (
        <div className="acm-agent-state">{state}</div>
      ) : (
        <div className="acm-agent-hero">
          <Avatar look={agentLook(agent)} className="acm-agent-avatar" />
          <span className="acm-agent-who">
            <strong>{agentDisplay(agent).name}</strong>
            <small>
              {agentDisplay(agent).title}
              {agent.department ? ` · ${agent.department}` : ""}
            </small>
            {state}
          </span>
          {onOpen360 && (
            <button type="button" className="btn-secondary acm-btn acm-open-360" onClick={() => onOpen360(agent.key)} title={`${agent.name}'s jobs, workflows, memory, people and job rules`}>
              <Bot size={14} aria-hidden="true" /> Agent 360
            </button>
          )}
        </div>
      )}
      {agent.summary && !compact && <p className="acm-agent-summary">{agent.summary}</p>}

      <fieldset className="acm-autonomy">
        <legend>Autonomy</legend>
        {view.autonomyLevels.map((level) => (
          <label key={level.key} className={draft.autonomy === level.key ? "is-on" : undefined}>
            <input type="radio" name={`autonomy-${agent.key}`} value={level.key} checked={draft.autonomy === level.key} onChange={() => setDraft((d) => ({ ...d, autonomy: level.key }))} />
            <span>
              <strong>
                {level.label}
                {agent.autonomy !== level.key && draft.autonomy === level.key && <em className="acm-unsaved">unsaved</em>}
              </strong>
              <small>{level.detail}</small>
            </span>
          </label>
        ))}
      </fieldset>

      <div className="acm-ops">
        {groups.map((group) => (
          <section key={group}>
            <h5>{group}</h5>
            <ul>
              {ops
                .filter((o) => o.group === group)
                .map((o) => {
                  const value = draft.ops[o.key];
                  const base = agent.defaults[o.key];
                  const unsaved = !same(value, agent.ops[o.key]);
                  return (
                    <li key={o.key} className={`acm-op${unsaved ? " is-unsaved" : ""} is-${value.mode}`}>
                      <span className="acm-op-text">
                        <strong>{o.label}</strong>
                        <small>{o.description}</small>
                      </span>
                      <span className="acm-op-control">
                        <span className="acm-modes" role="radiogroup" aria-label={o.label}>
                          {["allow", "ask", "deny"].map((m) => {
                            const [label, Icon] = MODE[m];
                            const offered = o.modes.includes(m);
                            return (
                              <button key={m} type="button" role="radio" aria-checked={value.mode === m} disabled={!offered} className={`is-${m}${value.mode === m ? " is-on" : ""}`} onClick={() => set(o.key, { mode: m })} title={offered ? label : `${label}: not available for this operation`}>
                                <Icon size={12} aria-hidden="true" /> {label}
                              </button>
                            );
                          })}
                        </span>
                        {o.limit && value.mode === "allow" && (
                          <label className="acm-op-limit">
                            up to
                            {o.unit === "%" ? (
                              <input type="number" min="0" max="100" step="1" value={value.limit ?? ""} placeholder="no limit" aria-label={`${o.label}: limit in percent`} onChange={(e) => set(o.key, { limit: e.target.value === "" ? null : Math.min(100, Math.max(0, Math.round(Number(e.target.value)))) })} />
                            ) : (
                              <input type="number" min="0" max="10000000" step="100" value={value.limit ?? ""} placeholder="no limit" aria-label={`${o.label}: limit in QAR`} onChange={(e) => set(o.key, { limit: e.target.value === "" ? null : Math.max(0, Math.round(Number(e.target.value))) })} />
                            )}
                            {o.unit === "%" ? "%" : "QAR"}
                          </label>
                        )}
                      </span>
                      <span className="acm-op-default">
                        <Drift dir={drift(value, base)} />
                        {!same(value, base) && <small>Default: {modeText(base, o)}</small>}
                      </span>
                    </li>
                  );
                })}
            </ul>
          </section>
        ))}
      </div>

      <div className={`acm-agent-foot${dirty ? " is-dirty" : ""}`}>
        <label className="acm-reason">
          <span>Reason{dirty ? "" : " (for the audit log)"}</span>
          <input value={reason} maxLength={200} onChange={(e) => setReason(e.target.value)} placeholder={dirty ? "Why elevate or restrict, e.g. trial of spend approvals this week" : "Why"} />
        </label>
        {error && <p className="acm-error">{error}</p>}
        <span className="acm-foot-actions">
          {dirty && (
            <span className="acm-dirty">
              <i aria-hidden="true" /> {changed.length + (autonomyChanged ? 1 : 0)} unsaved change{changed.length + (autonomyChanged ? 1 : 0) === 1 ? "" : "s"}
            </span>
          )}
          <button type="button" className="btn-secondary acm-btn" onClick={reset} disabled={Boolean(busy) || !offDefault} data-perm="access.agents" title="Back to the defaults of its job">
            {busy === "reset" ? <LoaderCircle size={14} className="spin" aria-hidden="true" /> : <RotateCcw size={14} aria-hidden="true" />} Reset to defaults
          </button>
          {dirty && (
            <button type="button" className="btn-secondary acm-btn" onClick={() => setDraft({ ops: structuredClone(agent.ops), autonomy: agent.autonomy })} disabled={Boolean(busy)}>
              <X size={14} aria-hidden="true" /> Discard
            </button>
          )}
          <button type="button" className="btn-primary acm-btn" onClick={save} disabled={!dirty || Boolean(busy) || !reason.trim()} data-perm="access.agents" title={dirty && !reason.trim() ? "Give a reason first: it goes in the audit log" : undefined}>
            {busy === "save" ? <LoaderCircle size={14} className="spin" aria-hidden="true" /> : <Save size={14} aria-hidden="true" />} Save changes
          </button>
        </span>
      </div>
    </div>
  );
}

/** Requests from agents set to "Ask a person": approve or decline; earlier decisions below. */
function Requests({ list, agents, timeZone, onOpenWorkflow }) {
  const [busy, setBusy] = useState(null);
  const [error, setError] = useState(null);
  const decide = async (r, approve) => {
    setBusy(r.id);
    setError(null);
    try {
      await api.decideAgentRequest(r.id, approve);
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(null);
    }
  };
  const pending = list.filter((r) => r.status === "pending");
  const done = list.filter((r) => r.status !== "pending").slice(0, 30);
  const row = (r) => {
    const [state, tone] = REQUEST_STATE[r.status] ?? [r.status, "muted"];
    const agent = agents.find((a) => a.key === r.agent);
    const at = when(r.at, timeZone);
    return (
      <li key={r.id} className={`acm-request is-${r.status}`}>
        <Avatar look={agentLook({ key: r.agent, name: r.agentName })} className="acm-mini-avatar" />
        <span className="acm-request-text">
          <strong>{r.payload?.task ? `${r.agentName} gave ${r.payload.task.assignee} a task: ${r.payload.task.title}` : `${r.agentName} asks to ${r.what}`}</strong>
          <small>
            {[agent?.title, r.detail ?? r.opLabel, r.amount != null && qar(r.amount), r.practice && "practice mission (autopilot)", r.result && `result: ${r.result}`].filter(Boolean).join(" · ")}
          </small>
          <span className="acm-request-meta">
            <span className={`acm-pill is-${tone}`}>{state}</span>
            {r.decidedBy && (
              <span>
                by {r.decidedBy}
                {r.via === "teams" ? " in Microsoft Teams" : ""}
              </span>
            )}
            <span>
              {r.clock && !at.endsWith(r.clock) ? `${r.clock} hotel time · ` : ""}
              {at}
            </span>
            {r.missionId && (
              <button type="button" className="link-button" onClick={() => onOpenWorkflow?.(r.missionId)}>
                {r.missionId}
              </button>
            )}
            <TeamsBadge refKey={`request:${r.id}`} />
          </span>
        </span>
        {r.status === "pending" && (
          <span className="acm-request-actions">
            <button type="button" className="btn-primary acm-btn" onClick={() => decide(r, true)} disabled={busy === r.id} data-perm={r.payload?.task ? "missions.start" : "missions.approve"} data-perm-amount={r.payload?.task ? undefined : (r.amount ?? undefined)}>
              {busy === r.id ? <LoaderCircle size={14} className="spin" aria-hidden="true" /> : <Check size={14} aria-hidden="true" />} {r.payload?.task ? "Mark done" : "Approve"}
            </button>
            <button type="button" className="btn-secondary acm-btn" onClick={() => decide(r, false)} disabled={busy === r.id} data-perm={r.payload?.task ? "missions.start" : "missions.approve"}>
              <X size={14} aria-hidden="true" /> {r.payload?.task ? "Can't do it" : "Decline"}
            </button>
          </span>
        )}
      </li>
    );
  };
  return (
    <div className="acm-requests">
      {error && <p className="acm-error">{error}</p>}
      <h5>
        Waiting for a person <span>{pending.length}</span>
      </h5>
      {pending.length ? (
        <ul>{pending.map(row)}</ul>
      ) : (
        <p className="acm-empty">
          <CircleCheck size={16} aria-hidden="true" /> No request is waiting. An agent asks here when an operation is set to “Ask a person” or goes over its limit.
        </p>
      )}
      {done.length > 0 && (
        <>
          <h5>
            Decided <span>{done.length}</span>
          </h5>
          <ul>{done.map(row)}</ul>
        </>
      )}
    </div>
  );
}

/** What the policy did: operations blocked, sent to a person, approved, declined, or left to a person. */
function Activity({ events, timeZone, onOpenWorkflow }) {
  if (!events.length) {
    return (
      <p className="acm-empty">
        <ShieldCheck size={16} aria-hidden="true" /> Nothing blocked or asked yet: the agents worked within their permissions.
      </p>
    );
  }
  return (
    <table className="acm-table acm-events">
      <thead>
        <tr>
          <th scope="col">When</th>
          <th scope="col">Agent</th>
          <th scope="col">Outcome</th>
          <th scope="col">Operation</th>
          <th scope="col">What</th>
        </tr>
      </thead>
      <tbody>
        {events.map((e) => {
          const [label, tone] = OUTCOME[e.outcome] ?? [e.outcome, "muted"];
          const at = when(e.at, timeZone);
          return (
            <tr key={e.id}>
              <td className="acm-nowrap">
                <strong>{at}</strong>
                {e.clock && !at.endsWith(e.clock) && <small>{e.clock} hotel time</small>}
              </td>
              <td className="acm-nowrap">
                <span className="acm-agent-cell">
                  <Avatar look={agentLook({ key: e.agent, name: e.agentName })} className="acm-mini-avatar" />
                  {e.agentName}
                </span>
              </td>
              <td>
                <span className={`acm-pill is-${tone}`}>{label}</span>
              </td>
              <td className="acm-muted">{e.opLabel}</td>
              <td>
                {e.what}
                {e.amount != null ? ` · ${qar(e.amount)}` : ""}
                {e.practice && <em className="acm-practice">practice</em>}
                {e.missionId && (
                  <button type="button" className="link-button acm-inline-link" onClick={() => onOpenWorkflow?.(e.missionId)}>
                    {e.missionId}
                  </button>
                )}
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

/** Every AI agent (built-in, and new ones from the Agent Studio as they appear) with its permissions, requests and activity. */
export default function AccessAgents({ data, reload, timeZone, onOpenWorkflow, onOpenAgent }) {
  const view = data.agents;
  const [tab, setTab] = useState("permissions");
  const [selected, setSelected] = useState(view.agents[0]?.key ?? null);
  const [only, setOnly] = useState(false);
  const agent = view.agents.find((a) => a.key === selected) ?? view.agents[0];
  const pending = view.requests.filter((r) => r.status === "pending").length;
  const requests = useMemo(() => (only && agent ? view.requests.filter((r) => r.agent === agent.key) : view.requests), [view.requests, only, agent]);
  const events = useMemo(() => (only && agent ? view.events.filter((e) => e.agent === agent.key) : view.events), [view.events, only, agent]);
  const tabs = [
    ["permissions", "Permissions"],
    ["requests", `Requests${pending ? ` · ${pending}` : ""}`],
    ["activity", "Activity"],
  ];
  return (
    <div className="acm-page">
      <PageHead
        icon={Bot}
        title="AI agent access"
        actions={
          <div className="acm-seg" role="radiogroup" aria-label="Show">
            {tabs.map(([id, label]) => (
              <button key={id} type="button" role="radio" aria-checked={tab === id} className={tab === id ? "is-on" : undefined} onClick={() => setTab(id)}>
                {label}
              </button>
            ))}
          </div>
        }
      >
        What each agent may do on its own, with a person's go-ahead, or not at all, with spend limits.
      </PageHead>
      <div className="acm-agents">
        <ul className="acm-agent-list" aria-label="AI agents">
          {view.agents.map((a) => (
            <li key={a.key}>
              <button type="button" className={`acm-agent-item${agent?.key === a.key ? " is-active" : ""}`} aria-pressed={agent?.key === a.key} onClick={() => setSelected(a.key)}>
                <Avatar look={agentLook(a)} className="acm-agent-mini" />
                <span className={`acm-agent-item-text${agentDisplay(a).roleFirst ? " is-role" : ""}`}>
                  <strong>
                    {agentDisplay(a).name}
                    {!a.builtIn && (
                      <em className="acm-new" title="Created in the Agent Studio">
                        <Sparkles size={10} aria-hidden="true" /> Custom
                      </em>
                    )}
                  </strong>
                  <small>{agentDisplay(a).title}</small>
                  <span className="acm-agent-flags">
                    <span className={`acm-level-tag is-${a.autonomy}`}>{view.autonomyLevels.find((l) => l.key === a.autonomy)?.label}</span>
                    {a.changed.length > 0 && <span className="acm-flag is-warn">{a.changed.length} changed</span>}
                    {a.pending > 0 && (
                      <span className="acm-flag is-warn">
                        <Hourglass size={10} aria-hidden="true" /> {a.pending}
                      </span>
                    )}
                    {a.blockedToday > 0 && (
                      <span className="acm-flag is-bad">
                        <Ban size={10} aria-hidden="true" /> {a.blockedToday}
                      </span>
                    )}
                  </span>
                </span>
              </button>
            </li>
          ))}
        </ul>
        <div className="acm-agent-pane">
          {tab === "permissions" && agent && <AgentEditor key={`${agent.key}|${agent.updatedAt}|${agent.changed.join(",")}`} agent={agent} view={view} timeZone={timeZone} reload={reload} onOpen360={onOpenAgent} />}
          {tab !== "permissions" && (
            <div className="acm-pane-scroll">
              <label className="acm-only">
                <input type="checkbox" checked={only} onChange={(e) => setOnly(e.target.checked)} /> Only {agent?.name}
              </label>
              {tab === "requests" ? <Requests list={requests} agents={view.agents} timeZone={timeZone} onOpenWorkflow={onOpenWorkflow} /> : <Activity events={events} timeZone={timeZone} onOpenWorkflow={onOpenWorkflow} />}
            </div>
          )}
        </div>
      </div>
      {!can("access.agents") && tab === "permissions" && (
        <p className="acm-readonly">
          <PauseCircle size={14} aria-hidden="true" /> Read-only: changing an agent's permissions needs “AI agent permissions”.
        </p>
      )}
    </div>
  );
}
