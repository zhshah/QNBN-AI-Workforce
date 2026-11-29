// "Hire an agent for this process": from one description the AI (or, without it, the rules) drafts a new specialist agent
// (name, role, skills, autonomy and limits) and the process it runs. Both are reviewed here side by side and saved
// together: the agent is created first, then the process with the agent's real key in place of "@new"; if the process
// cannot be saved, the agent is removed again, so nothing is left half-done.
import { useState } from "react";
import { BadgeCheck, Bot, Check, CircleAlert, Flag, LoaderCircle, Save, Sparkles, UserRoundPlus, Workflow, X } from "lucide-react";
import { api } from "../../api.js";
import Avatar, { agentLook } from "../Avatar.jsx";
import { Field, Problems, problemsOf, Select, TextArea, TextInput } from "./fields.jsx";
import ExampleButton from "./ExampleButton.jsx";
import { hireExamples } from "./examples.js";
import { designerApi } from "./designerApi.js";
import { STEP_ICON } from "./TestRunPanel.jsx";
import { actionTitle, toolTitles, useActions, useSkills } from "./catalogs.js";
import "./designerV6.css";
import "./designerV7.css";

const NEW = "@new";
const MODE_SHORT = { auto: "Autonomous", approve: "Asks approval", suggest: "Suggests only" };
const PARTNERS = { "ashghal-permits": "Ashghal", "gulf-fiberworks": "Gulf FiberWorks", "kahramaa-grid": "Kahramaa", "cra-reporting": "the CRA", "ooredoo-noc": "Ooredoo's NOC", "vodafone-noc": "Vodafone's NOC", "karwa-limousine": "Mowasalat (Karwa)", "qatar-airways": "Qatar Airways", "doha-linen": "Doha Linen", "visit-qatar": "Visit Qatar" };
const toggle = (list, value) => (list.includes(value) ? list.filter((v) => v !== value) : [...list, value]);
const pick = (a) => ({
  name: a?.name ?? "",
  title: a?.title ?? "",
  department: a?.department ?? "",
  voice: a?.voice ?? "",
  summary: a?.summary ?? "",
  persona: a?.persona ?? "",
  skills: [...(a?.skills ?? [])],
  autonomy: { mode: a?.autonomy?.mode ?? "approve", spendLimitQar: a?.autonomy?.spendLimitQar ?? 0 },
  languages: [...(a?.languages ?? [])],
  memory: a?.memory !== false,
});

/** The process with the hired agent's real key wherever the draft says "@new". */
export function withAgent(scenario, key) {
  const swap = (k) => (k === NEW ? key : k);
  const { id: _id, version: _v, createdAt: _c, updatedAt: _u, ...rest } = scenario;
  return { ...rest, leadAgent: swap(rest.leadAgent), steps: rest.steps.map((s) => ({ ...s, ...("agent" in s ? { agent: swap(s.agent) } : {}), ...(s.sla ? { sla: { ...s.sla, escalateTo: swap(s.sla.escalateTo) } } : {}) })) };
}

function stepText(s) {
  return s.title || s.subject || s.goal || s.question || s.summary || (s.message ? s.message.split("\n")[0] : "") || (s.type === "action" && s.action ? actionTitle(s.action) : "") || s.type;
}

function ProcessReview({ scenario, name, setName, profile, data }) {
  const agentName = (k) => (k === NEW ? profile.name || "The new agent" : (data.agents.find((a) => a.key === k)?.name ?? k));
  const personName = (k) => data.contacts.find((c) => c.key === k)?.name ?? k;
  const mine = scenario.steps.filter((s) => s.agent === NEW).length;
  const team = [...new Set(scenario.steps.map((s) => s.agent).filter((k) => k && k !== NEW))].map(agentName);
  const partners = [...new Set(scenario.steps.filter((s) => s.type === "partner").map((s) => PARTNERS[s.partner] ?? s.partner))];
  const people = [...new Set(scenario.steps.flatMap((s) => [s.to, s.contact]).filter((k) => k && data.contacts.some((c) => c.key === k)))].map(personName);
  const count = (type) => scenario.steps.filter((s) => s.type === type).length;
  const slas = scenario.steps.filter((s) => s.sla).length;
  return (
    <section className="dv-hire-card" aria-label="Its process">
      <header>
        <span className="dz-step-icon tone-violet">
          <Workflow size={16} aria-hidden="true" />
        </span>
        <div>
          <span className="dv-hire-kicker">Its process</span>
          <small>
            {scenario.steps.length} steps · {profile.name || "the new agent"} does {mine}
          </small>
        </div>
      </header>
      <Field label="Process name" wide>
        <TextInput value={name} onChange={setName} maxLength={80} />
      </Field>
      {scenario.description && (
        <p className="dz-muted" data-raw>
          {scenario.description}
        </p>
      )}
      <div className="dv-hire-facts" data-raw>
        {team.length > 0 && <span className="dp-tag">With {team.join(", ")}</span>}
        {partners.length > 0 && <span className="dp-tag is-a2a">A2A: {partners.join(", ")}</span>}
        {people.length > 0 && <span className="dp-tag">People: {people.join(", ")}</span>}
        {count("d365record") + count("d365") > 0 && <span className="dp-tag">Dynamics 365: {count("d365record") + count("d365")}</span>}
        {count("parallel") > 0 && <span className="dp-tag">Side by side: {count("parallel")}</span>}
        {count("wait") > 0 && <span className="dp-tag">Waits: {count("wait")}</span>}
        {count("action") > 0 && <span className="dp-tag">Platform actions: {count("action")}</span>}
        {count("agent") > 0 && <span className="dp-tag">AI agent jobs: {count("agent")}</span>}
        {slas > 0 && <span className="dp-tag">Time limits: {slas}</span>}
        {count("approval") > 0 && <span className="dp-tag">Approvals: {count("approval")}</span>}
      </div>
      <ol className="dv-hire-steps" aria-label="Steps">
        {scenario.steps.map((s, i) => {
          const Icon = STEP_ICON[s.type] ?? Flag;
          const isNew = s.agent === NEW;
          return (
            <li key={s.id} className={isNew ? "is-new" : undefined}>
              <span className="dv-hire-n">{i + 1}</span>
              <Icon size={14} aria-hidden="true" />
              <span data-raw title={stepText(s)}>
                {stepText(s)}
              </span>
              <span className="dv-hire-who" data-raw>
                {s.type === "end" ? (s.status === "needs_attention" ? "a person takes over" : "done") : s.agent ? agentName(s.agent) : ""}
              </span>
            </li>
          );
        })}
      </ol>
      <p className="dz-note">After hiring, the process opens in the editor like any other: change a step, test-run it, then run it.</p>
    </section>
  );
}

function AgentReview({ profile, set, data }) {
  const approves = profile.skills.includes("approvals");
  // The skills on offer (built-in and custom) with the tools each gives; today's list while that can't be read.
  const skills = useSkills(data.skills);
  const actions = useActions();
  const toolsOf = (s) => toolTitles(s, actions.byId);
  const tools = [...new Set(skills.list.filter((s) => profile.skills.includes(s.key)).flatMap(toolsOf))];
  return (
    <section className="dv-hire-card" aria-label="The new agent">
      <header>
        <span className="dv-hire-avatar">
          <Avatar look={agentLook({ key: null, name: profile.name || "New agent", title: profile.title, department: profile.department })} />
        </span>
        <div>
          <span className="dv-hire-kicker">The new agent</span>
          <strong>{profile.name || "New agent"}</strong>
          <small>
            {profile.title}
            {profile.department ? ` · ${profile.department}` : ""}
          </small>
        </div>
      </header>
      <div className="dz-row dz-row-3">
        <Field label="Name">
          <TextInput value={profile.name} onChange={(name) => set({ name })} maxLength={40} />
        </Field>
        <Field label="Role">
          <TextInput value={profile.title} onChange={(title) => set({ title })} maxLength={80} />
        </Field>
        <Field label="Team">
          <TextInput value={profile.department} onChange={(department) => set({ department })} maxLength={80} />
        </Field>
      </div>
      <Field label="What it does" wide>
        <TextArea value={profile.summary} onChange={(summary) => set({ summary })} maxLength={300} rows={2} />
      </Field>
      <Field label="Instructions and limits" hint="How it works, who it works with and what it must never do: part of every call, message and decision." wide>
        <TextArea value={profile.persona} onChange={(persona) => set({ persona })} maxLength={2000} rows={4} />
      </Field>
      <div className="dz-field dz-wide">
        <span className="dz-label">Skills</span>
        <div className="dv-hire-skills" role="group" aria-label="Skills">
          {skills.list.map((s) => (
            <button key={s.key} type="button" className="dv-hire-skill" aria-pressed={profile.skills.includes(s.key)} onClick={() => set({ skills: toggle(profile.skills, s.key) })} title={[s.detail, toolsOf(s).length ? `Tools: ${toolsOf(s).join(", ")}` : ""].filter(Boolean).join("\n")}>
              {profile.skills.includes(s.key) && <Check size={12} aria-hidden="true" />} {s.label}
              {s.custom && <em className="dw-skill-custom">Custom</em>}
            </button>
          ))}
        </div>
        {tools.length > 0 && (
          <p className="dw-hire-tools">
            <b>With these skills it can use:</b> {tools.join(" · ")}
          </p>
        )}
      </div>
      <div className="dz-row">
        <Field label="Autonomy">
          <Select value={profile.autonomy.mode} onChange={(mode) => set({ autonomy: { ...profile.autonomy, mode } })} options={(data.autonomyModes ?? []).map((m) => ({ value: m.key, label: `${MODE_SHORT[m.key] ?? m.key}: ${m.label}` }))} />
        </Field>
        <Field label="May commit on its own (QAR)" hint={approves ? "Above this a manager approves." : "Only with the Approvals skill: without it the agent commits no spend."}>
          <input type="number" min="0" max="1000000" step="100" value={profile.autonomy.spendLimitQar} disabled={!approves || profile.autonomy.mode !== "auto"} onChange={(e) => set({ autonomy: { ...profile.autonomy, spendLimitQar: Math.max(0, Number(e.target.value) || 0) } })} />
        </Field>
      </div>
      <div className="dz-row">
        <Field label="Voice">
          <Select value={profile.voice} onChange={(voice) => set({ voice })} options={data.voices.map((v) => ({ value: v.id, label: v.label }))} />
        </Field>
        <div className="dz-field">
          <span className="dz-label">Languages</span>
          <div className="dv-hire-skills" role="group" aria-label="Languages">
            {data.languages.map((l) => (
              <button key={l} type="button" className="dv-hire-skill" aria-pressed={profile.languages.includes(l)} onClick={() => set({ languages: toggle(profile.languages, l) })}>
                {l}
              </button>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}

/** The hire flow in the Agent Studio: describe → review the agent and its process together → hire and save both. */
export default function HireAgent({ data, config, readOnly, onClose, onReload, onOpenScenario = null, onOpenAgent = null }) {
  const [describe, setDescribe] = useState("");
  const [busy, setBusy] = useState(null);
  const [problems, setProblems] = useState([]);
  const [unavailable, setUnavailable] = useState(false);
  const [draft, setDraft] = useState(null);
  const [profile, setProfile] = useState(null);
  const [name, setName] = useState("");
  const [done, setDone] = useState(null);
  const set = (patch) => setProfile((p) => ({ ...p, ...patch }));

  async function generate() {
    setBusy("draft");
    setProblems([]);
    try {
      const out = await designerApi.hireDraft(describe);
      setDraft(out);
      setProfile(pick(out.agent));
      setName(out.scenario?.name ?? "");
    } catch (err) {
      if (err.missing) setUnavailable(true);
      else setProblems(problemsOf(err));
    } finally {
      setBusy(null);
    }
  }

  async function hire() {
    setBusy("hire");
    setProblems([]);
    let agent = null;
    try {
      agent = await api.createAgent(profile);
      const { scenario, warnings } = await api.saveScenario(null, { ...withAgent(draft.scenario, agent.key), name: name.trim() || draft.scenario.name });
      await onReload?.();
      setDone({ agent, scenario, warnings: warnings ?? [] });
    } catch (err) {
      // The process could not be saved: the agent goes too, so nothing is left half-hired.
      if (agent) await api.deleteAgent(agent.key).catch(() => {});
      setProblems(problemsOf(err));
    } finally {
      setBusy(null);
    }
  }

  const restart = () => {
    setDraft(null);
    setProfile(null);
    setDone(null);
    setProblems([]);
  };
  const spin = <LoaderCircle size={15} className="spin" aria-hidden="true" />;

  return (
    <section className="panel dv-hire" aria-label="Hire an agent for a process" data-raw>
      <div className="as-editor-head">
        <span className="dz-lead tone-blue">
          <UserRoundPlus size={18} aria-hidden="true" />
        </span>
        <div className="as-id">
          <strong>Hire an agent for a process</strong>
          <small>A new specialist and the process it runs, from one description</small>
        </div>
        {draft && !done && <span className={`chip ${draft.source === "ai" ? "chip-live" : "chip-muted"}`}>{draft.source === "ai" ? "Drafted by AI" : "Drafted by rules"}</span>}
        <div className="as-actions">
          {draft && !done && (
            <button type="button" className="btn-primary" disabled={readOnly || Boolean(busy) || !profile?.name?.trim()} onClick={hire} title={readOnly ? "Azure SQL is not connected" : "Create the agent and save its process"} data-perm="designer.agents">
              {busy === "hire" ? spin : <Save size={15} aria-hidden="true" />} Hire and save both
            </button>
          )}
          {draft && !done && (
            <button type="button" className="btn-secondary" disabled={Boolean(busy)} onClick={restart}>
              Start again
            </button>
          )}
          <button type="button" className="icon-link" title="Close" aria-label="Close the hire" onClick={onClose}>
            <X size={16} aria-hidden="true" />
          </button>
        </div>
      </div>
      <div className="dv-hire-body">
        {readOnly && <div className="as-note">Azure SQL is not connected: agents and processes can't be saved until it reconnects.</div>}
        {done ? (
          <div className="dv-hire-done" role="status">
            <h3>
              <BadgeCheck size={20} aria-hidden="true" /> {done.agent.name} joined the AI workforce
            </h3>
            <p data-raw>
              {done.agent.name}, {done.agent.title}, runs “{done.scenario.name}” ({done.scenario.steps.length} steps). Both are saved: the agent in the Agent Studio, the process in Scenarios.
            </p>
            {done.warnings.length > 0 && <Problems warnings={done.warnings} />}
            <div className="dv-hire-actions">
              {onOpenScenario && (
                <button type="button" className="btn-primary dv-hire-open" onClick={() => onOpenScenario(done.scenario.id)}>
                  <Workflow size={15} aria-hidden="true" /> Open the process
                </button>
              )}
              {onOpenAgent && (
                <button type="button" className="btn-secondary dv-hire-open" onClick={() => onOpenAgent(done.agent.key)}>
                  <Bot size={15} aria-hidden="true" /> Open {done.agent.name}'s profile
                </button>
              )}
              <button type="button" className="btn-secondary" onClick={restart}>
                Hire another
              </button>
            </div>
          </div>
        ) : (
          <>
            <p className="dv-hire-intro">Say what the work is, who it is for, who helps and what must be recorded. The AI drafts the specialist (name, role, skills, autonomy and limits) and the process it runs with the rest of the workforce, partners and people. Review both, then hire: nothing is saved before.</p>
            <div className="dv-hire-describe">
              <textarea value={describe} onChange={(e) => setDescribe(e.target.value)} maxLength={600} rows={3} placeholder="E.g. An operator delivery agent for 5G tower batches: when Ooredoo orders tower links it plans them, gets the permits from Ashghal, books Gulf FiberWorks, keeps Ooredoo updated weekly and logs everything in Dynamics 365." aria-label="Describe the agent and its process" />
              <div className="dv-hire-actions">
                <button type="button" className="btn-primary" disabled={Boolean(busy) || describe.trim().length < 20} onClick={generate}>
                  {busy === "draft" ? spin : <Sparkles size={15} aria-hidden="true" />} {draft ? "Draft again" : "Draft the agent and its process"}
                </button>
                <ExampleButton examples={hireExamples(config?.industry)} onPick={setDescribe} disabled={Boolean(busy)} />
                <small>{describe.length}/600</small>
              </div>
            </div>
            {unavailable && (
              <div className="dv-calm" role="status">
                <CircleAlert size={18} aria-hidden="true" />
                <span>
                  <strong>Hiring for a process is not available on this server yet.</strong>
                  Create the agent with “New agent”, then design its process in Scenarios.
                </span>
              </div>
            )}
            <Problems errors={problems} warnings={draft?.warnings ?? []} />
            {draft && profile && (
              <div className="dv-hire-grid">
                <AgentReview profile={profile} set={set} data={data} />
                <ProcessReview scenario={draft.scenario} name={name} setName={setName} profile={profile} data={data} />
              </div>
            )}
          </>
        )}
      </div>
    </section>
  );
}
