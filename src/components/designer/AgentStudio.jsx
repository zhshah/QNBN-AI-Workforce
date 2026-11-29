import { useCallback, useEffect, useRef, useState } from "react";
import { Bot, Brain, Check, Info, LoaderCircle, MessageSquareText, Pin, PinOff, Plus, RotateCcw, Save, ScanFace, Send, ShieldCheck, Sparkles, Trash, UserRoundPlus, Wand2 } from "lucide-react";
import { api } from "../../api.js";
import { timeAgo } from "../../format.js";
import Avatar, { agentLook } from "../Avatar.jsx";
import FaceGallery from "../FaceGallery.jsx";
import { agentPhoto, brandingStore } from "../../branding.jsx";
import { Field, Problems, problemsOf, Select, TextArea, TextInput } from "./fields.jsx";
import ExampleButton from "./ExampleButton.jsx";
import { agentExamples } from "./examples.js";
import { agentDisplay } from "../agentIdentity.js";
import DemoText from "../DemoText.jsx";
import { DEMO } from "../demoTexts.js";
import HireAgent from "./HireAgent.jsx";
import { toolTitles, useActions, useSkills } from "./catalogs.js";
import "./designerV7.css";

const MODE_SHORT = { auto: "Autonomous", approve: "Asks approval", suggest: "Suggests only" };
// The autonomy Access management enforces (the roster, Agent 360 and Agent access show the same).
const LEVEL = { autonomous: ["Autonomous", "auto"], supervised: ["Supervised", "approve"], advisory: ["Advisory", "suggest"] };
const SOURCE = { manual: "Taught in the studio", conversation: "Learned in a conversation", mission: "Learned in a mission" };
const qar = (n) => `QAR ${Number(n).toLocaleString("en-US")}`;

const pick = (a) => ({
  name: a.name ?? "",
  title: a.title ?? "",
  department: a.department ?? "",
  voice: a.voice ?? "",
  summary: a.summary ?? "",
  persona: a.persona ?? "",
  skills: [...(a.skills ?? [])],
  autonomy: { mode: a.autonomy?.mode ?? "approve", spendLimitQar: a.autonomy?.spendLimitQar ?? 0 },
  languages: [...(a.languages ?? [])],
  memory: a.memory !== false,
});
const blank = (voices) => pick({ voice: voices[0]?.id, skills: ["phone_call", "email", "handover"], autonomy: { mode: "approve", spendLimitQar: 1000 }, languages: ["English"] });
const toggle = (list, value) => (list.includes(value) ? list.filter((v) => v !== value) : [...list, value]);

function AgentList({ agents, selected, onSelect, onNew, onHire, readOnly }) {
  const mine = agents.filter((a) => a.custom);
  const builtIn = agents.filter((a) => !a.custom);
  const item = (a) => {
    const [level, tone] = LEVEL[a.access] ?? [MODE_SHORT[a.autonomy.mode], a.autonomy.mode];
    return (
      <li key={a.key}>
        <button type="button" className={`as-item${selected === a.key ? " is-selected" : ""}`} onClick={() => onSelect(a.key)}>
          <span className={`as-item-avatar tone-${a.tone ?? "blue"}`}>
            <Avatar look={agentLook(a)} />
          </span>
          <span className="as-item-text">
            <strong>{agentDisplay(a).name}</strong>
            <small>{agentDisplay(a).title}</small>
            <span className="as-item-meta">
              <em>{a.skills.length} skills</em>
              <em className={`as-mode-${tone}`} title="Autonomy in Access management">
                {level}
              </em>
              {a.memories > 0 && (
                <em>
                  <Brain size={11} aria-hidden="true" /> {a.memories}
                </em>
              )}
            </span>
          </span>
        </button>
      </li>
    );
  };
  return (
    <aside className="panel as-list" aria-label="Agents">
      <header className="panel-head">
        <Bot size={16} aria-hidden="true" /> AI workforce
        <button type="button" className="btn-small" disabled={readOnly} onClick={onNew} title={readOnly ? "Azure SQL is not connected" : "Create a new agent"}>
          <Plus size={13} aria-hidden="true" /> New agent
        </button>
      </header>
      {onHire && (
        <button type="button" className={`dz-ai-open dv-hire-entry${selected === "hire" ? " is-selected" : ""}`} onClick={onHire} title="A new specialist and the process it runs, drafted together from one description">
          <UserRoundPlus size={14} aria-hidden="true" /> Hire an agent for a process
        </button>
      )}
      <ol className="as-items">
        {selected === "new" && (
          <li>
            <button type="button" className="as-item is-selected">
              <span className="as-item-avatar tone-green">
                <Plus size={16} aria-hidden="true" />
              </span>
              <span className="as-item-text">
                <strong>New agent</strong>
                <small>Not saved yet</small>
              </span>
            </button>
          </li>
        )}
        {mine.map(item)}
      </ol>
      {mine.length === 0 && selected !== "new" && <p className="as-empty">No agents of your own yet. Describe one and the AI drafts its profile.</p>}
      <header className="panel-head as-list-sub">
        Built-in agents <span className="panel-sub">run the built-in playbooks</span>
      </header>
      <ol className="as-items">{builtIn.map(item)}</ol>
    </aside>
  );
}

const opText = (o) => (o.limit != null ? `${o.label} (up to ${qar(o.limit)})` : o.label);

/** What a new agent may do once created (Agent access defaults from its skills and autonomy), before it is created. */
function StartingAccess({ profile }) {
  const [view, setView] = useState(null);
  const basis = JSON.stringify({ skills: profile.skills, autonomy: profile.autonomy });
  useEffect(() => {
    let live = true;
    const timer = setTimeout(() => api.startingAccess(JSON.parse(basis)).then((v) => live && setView(v), () => live && setView(null)), 250);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [basis]);
  if (!view) return null;
  return (
    <div className="as-access">
      <ShieldCheck size={15} aria-hidden="true" />
      <div>
        <strong>Starts in Agent access as {view.autonomy.label}</strong>
        <small>{view.autonomy.detail} Its skills set what it may do; change any of it in Access management.</small>
        <p>
          <b>Allowed</b> {view.allow.map(opText).join(" · ")}
        </p>
        {view.ask.length > 0 && (
          <p>
            <b>Asks a person</b> {view.ask.map(opText).join(" · ")}
          </p>
        )}
        <p>
          <b>Denied</b> {view.deny.map(opText).join(" · ")}
        </p>
      </div>
    </div>
  );
}

function AccessLevel({ agent }) {
  const [label] = LEVEL[agent.access] ?? [];
  if (!label) return null;
  return (
    <p className="as-access-line">
      <ShieldCheck size={13} aria-hidden="true" /> In Agent access: <b>{label}</b>
      {agent.custom ? ". Its permissions follow its skills unless changed in Access management." : ". Its permissions are set in Access management."}
    </p>
  );
}

function AgentEditor({ agent, data, industry, readOnly, onSaved, onDeleted, onOpen360, onDraft = null }) {
  const isNew = !agent;
  const [draft, setDraft] = useState(() => (isNew ? blank(data.voices) : pick(agent)));
  const [baseline, setBaseline] = useState(() => (isNew ? "" : JSON.stringify(pick(agent))));
  const [problems, setProblems] = useState([]);
  const [busy, setBusy] = useState(null);
  const [describe, setDescribe] = useState("");
  // A picture picked from the gallery (saved with the agent); undefined while unchanged.
  const [picture, setPicture] = useState(undefined);
  const [picking, setPicking] = useState(false);
  const dirty = JSON.stringify(draft) !== baseline || picture !== undefined;
  // Another edition's built-in agent: a save is that edition's own profile of it (Admin › Agents), not the hotel's.
  const editionProfile = Boolean(!isNew && !agent.custom && industry && industry.id !== "hospitality");
  // Saved in the app's settings, not Azure SQL: an edition's profile of a built-in agent.
  const cannotSave = readOnly && !editionProfile;
  const studioMade = isNew || agent.custom;
  const approves = draft.skills.includes("approvals");
  const voiceTwin = data.agents.find((a) => a.key !== agent?.key && a.voice === draft.voice);
  // The skills on offer (built-in and custom) with the tools each gives; today's list while that can't be read.
  const skills = useSkills(data.skills);
  const actions = useActions();
  const set = (patch) => setDraft((d) => ({ ...d, ...patch }));

  useEffect(() => {
    if (isNew) onDraft?.(draft);
  }, [isNew, draft, onDraft]);

  // A save elsewhere (or a reconnect) refreshes the profile unless there are unsaved edits here.
  useEffect(() => {
    if (!isNew && !dirty) {
      setDraft(pick(agent));
      setBaseline(JSON.stringify(pick(agent)));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [agent]);

  async function run(kind, fn) {
    setBusy(kind);
    setProblems([]);
    try {
      await fn();
    } catch (err) {
      setProblems(problemsOf(err));
    } finally {
      setBusy(null);
    }
  }
  const save = () =>
    run("save", async () => {
      const changed = JSON.stringify(draft) !== baseline;
      const saved = isNew || changed ? (isNew ? await api.createAgent(draft) : await api.saveAgent(agent.key, draft)) : agent;
      if (picture !== undefined) {
        brandingStore.set(await api.setAgentPicture(saved.key, picture));
        setPicture(undefined);
      }
      setDraft(pick(saved));
      setBaseline(JSON.stringify(pick(saved)));
      onSaved(saved.key);
    });
  const reset = () =>
    run("reset", async () => {
      const saved = await api.resetAgent(agent.key);
      setDraft(pick(saved));
      setBaseline(JSON.stringify(pick(saved)));
    });
  const remove = () => {
    if (!window.confirm(`Delete ${agent.name} from the team? Its memory is forgotten too.`)) return;
    run("delete", async () => {
      await api.deleteAgent(agent.key);
      onDeleted();
    });
  };
  const generate = () => run("draft", async () => setDraft(pick(await api.draftAgent(describe))));
  const spin = <LoaderCircle size={15} className="spin" aria-hidden="true" />;

  return (
    <section className="panel as-editor" aria-label="Agent profile">
      <div className="as-editor-head">
        <button
          type="button"
          className={`as-avatar as-avatar-pick tone-${agent?.tone ?? "blue"}`}
          disabled={isNew || agent?.custom ? readOnly : false}
          onClick={() => setPicking(true)}
          title="Choose its picture from the gallery (or upload one in Admin › Agents' pictures)"
          data-perm="designer.agents"
        >
          <Avatar look={picture ? { src: picture } : picture === "" ? agentLook({ key: null, name: draft.name || "New agent", title: draft.title, department: draft.department }) : agentLook({ key: agent?.key, name: draft.name || "New agent", title: draft.title, department: draft.department, portrait: agent?.portrait })} />
        </button>
        {picking && (
          <FaceGallery
            current={picture ?? (agent?.key ? (agentPhoto(agent.key) ?? "") : "")}
            onClose={() => setPicking(false)}
            onPick={(url) => {
              setPicture(url);
              setPicking(false);
            }}
          />
        )}
        <div className="as-id">
          <strong>{draft.name || "New agent"}</strong>
          <small>
            {draft.title || "Title"}
            {draft.department ? ` · ${draft.department}` : ""}
          </small>
        </div>
        {isNew ? (
          <span className="chip chip-live">New</span>
        ) : agent.custom ? (
          <span className="chip chip-ok" title="Created in the Agent Studio">
            Custom agent
          </span>
        ) : (
          <span className="chip chip-muted">Built-in</span>
        )}
        {dirty && !isNew && <span className="chip chip-warn">Unsaved</span>}
        <div className="as-actions">
          {!isNew && onOpen360 && (
            <button type="button" className="btn-secondary" onClick={() => onOpen360(agent.key)} title={`${agent.name}'s jobs, workflows, permissions, memory, people and job rules`}>
              <ScanFace size={15} aria-hidden="true" /> Agent 360
            </button>
          )}
          <button type="button" className="btn-primary" disabled={cannotSave || Boolean(busy) || !dirty} onClick={save} title={editionProfile ? `Save as the ${industry.name} edition's profile of this agent` : readOnly ? "Azure SQL is not connected" : "Save to Azure SQL"} data-perm="designer.agents">
            {busy === "save" ? spin : <Save size={15} aria-hidden="true" />} {isNew ? "Create agent" : "Save"}
          </button>
          {!isNew && !agent.custom && (
            <button type="button" className="btn-secondary" disabled={cannotSave || Boolean(busy)} onClick={reset} title={editionProfile ? `Back to the ${industry.name} edition's own profile` : `Back to the built-in profile (${agent.defaults?.name})`}>
              {busy === "reset" ? spin : <RotateCcw size={15} aria-hidden="true" />} Default
            </button>
          )}
          {!isNew && agent.custom && (
            <button type="button" className="btn-secondary" disabled={readOnly || Boolean(busy)} onClick={remove} title="Delete this agent" data-perm="designer.agents">
              {busy === "delete" ? spin : <Trash size={15} aria-hidden="true" />}
            </button>
          )}
        </div>
      </div>
      {editionProfile && (
        <div className="as-note">
          <Info size={14} aria-hidden="true" /> In the {industry.name} edition a change here is the edition's own profile of this agent (also in Admin › Agents): its name, job, instructions, voice, skills and languages, used everywhere at once. The hotel's agents stay as they were; Default goes back to the edition's own.
        </div>
      )}
      {cannotSave && <div className="as-note">Azure SQL is not connected: agents can't be saved until it reconnects.</div>}
      {isNew && (
        <div className="as-generate">
          <span className="as-generate-icon">
            <Wand2 size={17} aria-hidden="true" />
          </span>
          <TextArea
            value={describe}
            onChange={setDescribe}
            rows={2}
            maxLength={600}
            placeholder="Describe the agent, e.g. A revenue manager who watches pick-up and competitor rates, calls corporate clients about group blocks and asks approval above QAR 20,000."
          />
          <div className="as-generate-actions">
            <button type="button" className="btn-primary" disabled={Boolean(busy) || describe.trim().length < 12} onClick={generate}>
              {busy === "draft" ? spin : <Sparkles size={15} aria-hidden="true" />} Generate with AI
            </button>
            <ExampleButton examples={agentExamples(industry)} onPick={setDescribe} disabled={Boolean(busy)} />
            <DemoText inline texts={DEMO.agentBrief} disabled={Boolean(busy)} onFill={setDescribe} />
          </div>
        </div>
      )}
      <Problems errors={problems} />
      <fieldset className="as-body" disabled={cannotSave}>
        <div className="as-section">
          <h3>Identity</h3>
          <div className="dz-row dz-row-3">
            <Field label="Name">
              <TextInput value={draft.name} onChange={(name) => set({ name })} maxLength={40} placeholder="Nour" />
            </Field>
            <Field label="Title">
              <TextInput value={draft.title} onChange={(title) => set({ title })} maxLength={80} placeholder="Revenue Management Agent" />
            </Field>
            <Field label="Department">
              <TextInput value={draft.department} onChange={(department) => set({ department })} maxLength={80} placeholder="Revenue" />
            </Field>
          </div>
          <Field label="Voice" hint={voiceTwin ? `${voiceTwin.name} has this voice too: choose another so callers can tell them apart.` : "Used from its next call."} wide>
            <Select value={draft.voice} onChange={(voice) => set({ voice })} options={data.voices.map((v) => ({ value: v.id, label: v.label }))} />
          </Field>
        </div>
        <div className="as-section">
          <h3>Job and personality</h3>
          <Field label="What it does" hint="Shown on the team screens and to the other agents." wide>
            <TextArea value={draft.summary} onChange={(summary) => set({ summary })} maxLength={300} rows={2} placeholder="Keeps occupancy and rate on target: watches pick-up, calls group clients and proposes offers." />
          </Field>
          <Field label="Instructions and personality" hint="How it talks, what it checks, who it works with, what it must never do. Part of every call, message and decision it makes." wide>
            <TextArea value={draft.persona} onChange={(persona) => set({ persona })} maxLength={2000} rows={6} placeholder="You are warm but concise. You always check the client's history before calling…" />
          </Field>
        </div>
        <div className="as-section">
          <h3>
            Skills <small>{skills.live ? "what it may do: each skill is a live integration and gives it tools" : "what it may do: each skill is a live integration"}</small>
          </h3>
          <div className="as-skills">
            {skills.list.map((s) => {
              const on = draft.skills.includes(s.key);
              const tools = toolTitles(s, actions.byId);
              return (
                <button key={s.key} type="button" className={`as-skill${on ? " is-on" : ""}`} aria-pressed={on} onClick={() => set({ skills: toggle(draft.skills, s.key) })}>
                  <span className="as-skill-check">{on && <Check size={12} aria-hidden="true" />}</span>
                  <span>
                    <strong>
                      {s.label}
                      {s.custom && <em className="dw-skill-custom">Custom</em>}
                    </strong>
                    <small>{s.detail}</small>
                    {tools.length > 0 && <small className="dw-skill-gives">Tools: {tools.join(" · ")}</small>}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
        <div className="as-section as-split">
          <div>
            <h3>Autonomy</h3>
            <div className="as-modes" role="group" aria-label="Autonomy">
              {data.autonomyModes.map((m) => (
                <button key={m.key} type="button" className="as-mode" aria-pressed={draft.autonomy.mode === m.key} onClick={() => set({ autonomy: { ...draft.autonomy, mode: m.key } })}>
                  <strong>{MODE_SHORT[m.key]}</strong>
                  <small>{m.label}</small>
                </button>
              ))}
            </div>
            <Field
              label="May commit on its own (QAR)"
              hint={studioMade && !approves ? "Only with the Approvals skill: without it the agent approves no spend." : draft.autonomy.mode === "auto" ? "Above this a manager approves in Autonomous operations." : "Used when it is autonomous."}
            >
              <input type="number" min="0" max="1000000" step="100" value={draft.autonomy.spendLimitQar} disabled={draft.autonomy.mode !== "auto" || (studioMade && !approves)} onChange={(e) => set({ autonomy: { ...draft.autonomy, spendLimitQar: Math.max(0, Number(e.target.value) || 0) } })} />
            </Field>
            {isNew ? <StartingAccess profile={draft} /> : <AccessLevel agent={agent} />}
          </div>
          <div>
            <h3>Languages</h3>
            <div className="as-langs" role="group" aria-label="Languages">
              {data.languages.map((l) => (
                <button key={l} type="button" className="as-lang" aria-pressed={draft.languages.includes(l)} onClick={() => set({ languages: toggle(draft.languages, l) })}>
                  {l}
                </button>
              ))}
            </div>
            <h3 className="as-mem-head">Memory</h3>
            <label className="as-switch">
              <input type="checkbox" checked={draft.memory} onChange={(e) => set({ memory: e.target.checked })} />
              <span>Learns from its conversations and missions</span>
            </label>
          </div>
        </div>
        {!isNew && agent.usedBy.length > 0 && (
          <p className="as-used">
            Works in {agent.usedBy.length} designed scenario{agent.usedBy.length === 1 ? "" : "s"}: {agent.usedBy.map((id) => data.scenarios.find((s) => s.id === id)?.name ?? id).join(", ")}
          </p>
        )}
      </fieldset>
    </section>
  );
}

function TestChat({ agent, ask = null, hint = null }) {
  const [messages, setMessages] = useState([]);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const end = useRef(null);
  useEffect(() => {
    end.current?.scrollIntoView({ block: "nearest" });
  }, [messages, busy]);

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
      const { reply } = ask ? await ask(next) : await api.testAgent(agent.key, next);
      setMessages([...next, { role: "assistant", content: reply }]);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }
  const starters = ["What can you do for us?", "What would you never do without approval?", "Who in the team do you work with?"];
  return (
    <div className="as-chat">
      <ol className="as-chat-log" aria-live="polite">
        {messages.length === 0 && <li className="as-hint">{hint ?? `Talk to ${agent.name} before it goes live: it answers with its saved instructions, skills, autonomy and memory.`}</li>}
        {messages.map((m, i) => (
          <li key={i} className={`as-msg as-msg-${m.role}`}>
            {m.content}
          </li>
        ))}
        {busy && (
          <li className="as-msg as-msg-assistant is-typing">
            <LoaderCircle size={13} className="spin" aria-hidden="true" /> {agent.name} is thinking…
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
        <input value={text} onChange={(e) => setText(e.target.value)} maxLength={800} placeholder={`Message ${agent.name}…`} aria-label={`Message ${agent.name}`} />
        <button type="submit" className="btn-primary" disabled={busy || !text.trim()} title="Send">
          <Send size={15} aria-hidden="true" />
        </button>
      </form>
      <DemoText texts={DEMO.agentQuestion} disabled={busy} onFill={setText} />
    </div>
  );
}

export function MemoryList({ agent }) {
  const [items, setItems] = useState(null);
  const [text, setText] = useState("");
  const [error, setError] = useState(null);
  const load = useCallback(() => api.agentMemory(agent.key).then(setItems, (err) => setError(err.message)), [agent.key]);
  useEffect(() => {
    load();
  }, [load, agent.memories]);
  const act = (fn) => async () => {
    setError(null);
    try {
      await fn();
      await load();
    } catch (err) {
      setError(err.message);
    }
  };
  return (
    <div className="as-memory">
      <p className="as-hint">
        {agent.memory
          ? `${agent.name} learns from its conversations and missions: durable preferences, needs and agreements. Pinned memories are always part of its instructions.`
          : `Learning is off for ${agent.name}: it only keeps what you pin here.`}
      </p>
      <form
        className="as-chat-form"
        onSubmit={(e) => {
          e.preventDefault();
          act(async () => {
            await api.addMemory(agent.key, text);
            setText("");
          })();
        }}
      >
        <input value={text} onChange={(e) => setText(e.target.value)} maxLength={220} placeholder="Teach it something it should always remember" aria-label="New memory" />
        <button type="submit" className="btn-primary" disabled={text.trim().length < 4} title="Remember">
          <Plus size={15} aria-hidden="true" />
        </button>
      </form>
      {error && <div className="dz-problem is-error">{error}</div>}
      <ol className="as-mems">
        {items?.length === 0 && <li className="as-hint">Nothing remembered yet.</li>}
        {items?.map((m) => (
          <li key={m.id} className={`as-mem${m.pinned ? " is-pinned" : ""}`}>
            <div>
              <p data-raw>
                {m.subject?.name && <strong>{m.subject.name}: </strong>}
                {m.text}
              </p>
              <small>
                {SOURCE[m.source?.kind] ?? "Remembered"} · {timeAgo(m.at)}
                {m.used ? ` · used ${m.used}×` : ""}
              </small>
            </div>
            <button type="button" className="icon-link" title={m.pinned ? "Unpin" : "Pin: always part of its instructions"} onClick={act(() => api.updateMemory(agent.key, m.id, { pinned: !m.pinned }))}>
              {m.pinned ? <PinOff size={14} aria-hidden="true" /> : <Pin size={14} aria-hidden="true" />}
            </button>
            <button type="button" className="icon-link" title="Forget" onClick={act(() => api.deleteMemory(agent.key, m.id))}>
              <Trash size={14} aria-hidden="true" />
            </button>
          </li>
        ))}
      </ol>
    </div>
  );
}

function SidePanel({ agent }) {
  const [tab, setTab] = useState("chat");
  return (
    <aside className="panel as-side" aria-label="Try the agent">
      <div className="seg seg-mini as-side-tabs" role="tablist">
        <button type="button" role="tab" aria-selected={tab === "chat"} aria-pressed={tab === "chat"} onClick={() => setTab("chat")}>
          <MessageSquareText size={14} aria-hidden="true" /> Test chat
        </button>
        <button type="button" role="tab" aria-selected={tab === "memory"} aria-pressed={tab === "memory"} onClick={() => setTab("memory")}>
          <Brain size={14} aria-hidden="true" /> Memory {agent.memories > 0 && <em>{agent.memories}</em>}
        </button>
      </div>
      {tab === "chat" ? <TestChat key={agent.key} agent={agent} /> : <MemoryList key={agent.key} agent={agent} />}
    </aside>
  );
}

/** "Try it": a chat with the agent being created, from its profile as it is now in the editor. */
function TrySide({ draft }) {
  const latest = useRef(draft);
  useEffect(() => {
    latest.current = draft;
  }, [draft]);
  const name = draft?.name?.trim() || "the new agent";
  const ask = useCallback((messages) => api.tryAgent(latest.current, messages), []);
  return (
    <aside className="panel as-side" aria-label="Try the new agent">
      <div className="seg seg-mini as-side-tabs" role="tablist">
        <button type="button" role="tab" aria-selected="true" aria-pressed="true">
          <MessageSquareText size={14} aria-hidden="true" /> Try it
        </button>
      </div>
      <TestChat agent={{ key: null, name }} ask={ask} hint={`Try ${name} before you create it: it answers with the profile as it is in the editor now. Nothing is saved.`} />
    </aside>
  );
}

/**
 * The Agent Studio: the AI workforce as profiles a business can shape. Each agent has an identity and voice, a job and
 * personality, skills (each a live integration), an autonomy level with a spend limit, languages and a memory that
 * learns. New agents can be drafted by the AI from a sentence, tried in a test chat and then used in any designed
 * scenario, or hired for a process: the agent and the process it runs drafted from one description and saved together.
 * Everything is saved in Azure SQL; memories stay with the app.
 */
export default function AgentStudio({ data, config, readOnly, onReload, focus = null, onOpenAgent = null, onOpenScenario = null }) {
  const [selected, setSelected] = useState(() => (focus === "hire" ? "hire" : focus && data.agents.some((a) => a.key === focus) ? focus : (data.agents.find((a) => a.custom)?.key ?? data.agents[0]?.key)));
  const [newKey, setNewKey] = useState(0);
  const [newDraft, setNewDraft] = useState(null);
  const agent = data.agents.find((a) => a.key === selected) ?? null;

  useEffect(() => {
    if (selected !== "new" && selected !== "hire" && !data.agents.some((a) => a.key === selected)) setSelected(data.agents[0]?.key);
  }, [data.agents, selected]);

  return (
    <div className="as-studio">
      <AgentList
        agents={data.agents}
        selected={selected}
        readOnly={readOnly}
        onSelect={setSelected}
        onNew={() => {
          setNewKey((n) => n + 1);
          setSelected("new");
        }}
        onHire={() => {
          setNewKey((n) => n + 1);
          setSelected("hire");
        }}
      />
      {selected === "hire" ? (
        <HireAgent
          key={`hire-${newKey}`}
          data={data}
          config={config}
          readOnly={readOnly}
          onReload={onReload}
          onClose={() => setSelected(data.agents.find((a) => a.custom)?.key ?? data.agents[0]?.key)}
          onOpenScenario={onOpenScenario}
          onOpenAgent={(key) => setSelected(key)}
        />
      ) : selected === "new" ? (
        <AgentEditor
          key={`new-${newKey}`}
          agent={null}
          data={data}
          industry={config?.industry}
          readOnly={readOnly}
          onDraft={setNewDraft}
          onSaved={async (key) => {
            await onReload();
            setSelected(key);
          }}
          onDeleted={() => {}}
        />
      ) : agent ? (
        <AgentEditor
          key={agent.key}
          agent={agent}
          data={data}
          industry={config?.industry}
          readOnly={readOnly}
          onOpen360={onOpenAgent}
          onSaved={() => onReload()}
          onDeleted={async () => {
            await onReload();
            setSelected(data.agents[0]?.key);
          }}
        />
      ) : (
        <section className="panel as-editor empty-state">Choose an agent.</section>
      )}
      {selected === "hire" ? null : agent && selected !== "new" ? (
        <SidePanel agent={agent} />
      ) : selected === "new" && newDraft ? (
        <TrySide key={`try-${newKey}`} draft={newDraft} />
      ) : (
        <aside className="panel as-side as-side-empty">
          <Sparkles size={18} aria-hidden="true" />
          <p>Create the agent to try it in a test chat and teach it what to remember.</p>
        </aside>
      )}
    </div>
  );
}
