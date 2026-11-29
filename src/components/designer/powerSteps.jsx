// The Designer's newer steps: run one of the platform's actions, give an AI agent a job it works out itself with tools,
// and set values (text, answers from earlier steps, or a formula). Every step but an end also says what happens when it
// fails: how often it tries again and where the process goes then. The rules are in powerRules.js, the catalogues
// (actions, events, skills, the agents' permissions) in catalogs.js.
import { useId, useMemo, useRef, useState } from "react";
import { BookOpen, Bot, Check, ChevronDown, ChevronRight, Coins, Eye, FilePenLine, LifeBuoy, LoaderCircle, PackageOpen, PencilLine, Plus, Search, Send, ShieldAlert, ShieldCheck, Sigma, Trash, Variable, Wrench, X, Zap } from "lucide-react";
import { Field, Select, Seg, TextInput } from "./fields.jsx";
import { CapturePicker, capturesOf, JOIN } from "./flowSteps.jsx";
import { useSources } from "./DataSteps.jsx";
import { actionName, actionTitle, toolTitles, useActions, useAgentPermissions, useAgentTools, useEventCatalog, useSkills } from "./catalogs.js";
import { eventLabels, formulaProblem, FUNCTIONS, hasPlaceholder, inputProblem, MAX_AGENT_STEPS, MAX_INPUT_TEXT, MAX_JOB_TOOLS, MAX_KEEP, MAX_RETRIES, MAX_RETRY_DELAY, MAX_SET_VALUES, OUTPUT_TYPES, summaryLabelOf } from "./powerRules.js";
import "./designerV7.css";

export const POWER_STEPS = {
  action: { label: "Run a platform action", icon: Zap, tone: "blue", hint: "Anything the platform can do: open a case, send a message, check a circuit, raise an order" },
  agent: { label: "AI agent job", icon: Bot, tone: "violet", hint: "Give an agent a goal and tools: it works out the steps itself, within its permissions" },
  set: { label: "Set values", icon: Variable, tone: "slate", hint: "Name values for later steps: text, earlier answers, or a formula such as =round({Quote} * 1.05, 2)" },
};

const RISK = {
  read: { short: "Reads", icon: Eye, title: "Reads information" },
  write: { short: "Changes records", icon: FilePenLine, title: "Changes records" },
  send: { short: "Sends", icon: Send, title: "Sends to people or outside systems" },
  money: { short: "Money", icon: Coins, title: "Commits money" },
};

/** What the action does to the world: reads, changes records, sends, or commits money. */
export function RiskBadge({ risk, label = null, long = false }) {
  const r = RISK[risk];
  if (!r) return null;
  const Icon = r.icon;
  return (
    <span className={`dw-risk is-${risk}`} title={label ?? r.title}>
      <Icon size={11} aria-hidden="true" /> {long ? (label ?? r.title) : r.short}
    </span>
  );
}

const firstLine = (text, max = 90) => {
  const line = String(text ?? "").split("\n").find((l) => l.trim())?.trim() ?? "";
  return line.length > max ? `${line.slice(0, max - 1)}…` : line;
};

/** A new step of one of the newer kinds, ready to edit. */
export function blankPowerStep(type, { id, agent }) {
  if (type === "action") return { id, type, agent, title: "", action: "", inputs: {}, outputs: [], next: "", otherwise: "" };
  if (type === "agent") return { id, type, agent, title: "", goal: "", actions: [], knowledge: true, outputs: [], maxSteps: 6, next: "", otherwise: "" };
  return { id, type: "set", agent, title: "", values: [{ label: "", value: "" }], next: "" };
}

const keptOf = (step) => (step.type === "set" ? (step.values ?? []).map((v) => v.label) : (step.outputs ?? []).map((o) => o.label)).map((l) => String(l ?? "").trim()).filter(Boolean);

/** One line on what a newer step does, for the step list. */
export function powerSummary(step, names) {
  const agent = names.agentName(step.agent ?? "");
  const kept = keptOf(step);
  const keeps = kept.length ? ` · keeps ${kept.map((l) => `{${l}}`).join(" ")}` : "";
  if (step.type === "action") return `${agent} runs “${step.action ? actionTitle(step.action) : "…"}”${keeps}`;
  if (step.type === "agent") return `${agent} works out: ${firstLine(step.goal, 70) || "…"} · ${step.actions?.length ? `${step.actions.length} ${step.actions.length === 1 ? "tool" : "tools"}` : "its skills' tools"}${step.knowledge !== false ? " and the knowledge" : ""} · up to ${step.maxSteps || 6} steps${keeps}`;
  return kept.length ? `Sets ${kept.map((l) => `{${l}}`).join(", ")}` : "Sets values for later steps";
}

/** A short title for a newer step that has none. */
export function powerShort(step) {
  if (step.type === "action") return step.title || (step.action ? actionTitle(step.action) : "Run a platform action");
  if (step.type === "agent") return step.title || firstLine(step.goal, 60) || "AI agent job";
  const kept = keptOf(step);
  return step.title || (kept.length ? `Set ${kept.slice(0, 3).join(", ")}${kept.length > 3 ? "…" : ""}` : "Set values");
}

/** "Records", else "Records 2": a name later steps reach must differ from the others. */
function uniqueName(base, used) {
  const taken = new Set(used.map((l) => l.toLowerCase()));
  if (!taken.has(base.toLowerCase())) return base;
  let n = 2;
  while (taken.has(`${base} ${n}`.toLowerCase())) n++;
  return `${base} ${n}`;
}

/**
 * The answers a step can put in a field: what other steps keep, the details of the event or record that starts the run
 * ({event}, {record.…}).
 */
export function usePlaceholderLabels(draft, selfId) {
  const events = useEventCatalog(draft.trigger?.type === "event");
  const sources = useSources();
  return useMemo(() => {
    const aboutRecord = draft.subject?.type === "record" || draft.trigger?.type === "record";
    const source = aboutRecord ? sources?.sources.find((s) => s.key === (draft.trigger?.record?.source ?? draft.subject?.source)) : null;
    const record = aboutRecord ? ["record", ...(source?.fields ?? []).filter((f) => f.key !== "name").map((f) => `record.${f.label}`)] : [];
    return [...new Set([...capturesOf(draft.steps, selfId), ...eventLabels(draft.trigger, events.list), ...record])];
  }, [draft.steps, draft.trigger, draft.subject, selfId, events.list, sources]);
}

// Arrow keys move through a picker's choices (and back up to its search box).
function arrowNav(e) {
  if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key)) return;
  const box = e.currentTarget;
  const items = [...box.querySelectorAll("[data-pick]")];
  const at = items.indexOf(document.activeElement);
  if (!items.length || (at < 0 && e.key !== "ArrowDown")) return;
  e.preventDefault();
  const next = e.key === "Home" ? 0 : e.key === "End" ? items.length - 1 : e.key === "ArrowDown" ? Math.min(items.length - 1, at + 1) : at - 1;
  if (next < 0) box.querySelector("input[type=search]")?.focus();
  else items[next].focus();
}

/** Every action the platform offers, by module, searchable; one is picked (a step) or several (an agent's tools). */
export function ActionPicker({ actions, selected = [], multiple = false, onPick, onClose = null, autoFocus = false, agent = null, perms = null }) {
  const [q, setQ] = useState("");
  const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const shown = actions.filter((a) => words.every((w) => `${a.title} ${a.description ?? ""} ${a.module} ${a.id} ${a.riskLabel ?? ""}`.toLowerCase().includes(w)));
  const groups = [...shown.reduce((m, a) => m.set(a.module, [...(m.get(a.module) ?? []), a]), new Map())].sort(([a], [b]) => a.localeCompare(b));
  return (
    <div
      className="dw-picker"
      onKeyDown={(e) => {
        if (e.key === "Escape" && onClose) {
          e.stopPropagation();
          onClose();
        } else arrowNav(e);
      }}
    >
      <label className="dw-picker-search">
        <Search size={14} aria-hidden="true" />
        <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find an action: case, email, circuit, order…" aria-label="Find an action" autoFocus={autoFocus} maxLength={80} />
        <small>
          {shown.length} of {actions.length}
        </small>
      </label>
      <div className="dw-picker-list">
        {groups.map(([module, items]) => (
          <div key={module} className="dw-picker-group" role="group" aria-label={module}>
            <span className="dw-picker-module">{module}</span>
            {items.map((a) => {
              const on = selected.includes(a.id);
              const denied = Boolean(a.agentOp && perms?.mode(agent, a.agentOp) === "deny");
              return (
                <button key={a.id} type="button" data-pick className={`dw-picker-item${on ? " is-on" : ""}`} onClick={() => onPick(a)} {...(multiple ? { "aria-pressed": on } : on ? { "aria-current": "true" } : {})}>
                  <span className="dw-picker-check" aria-hidden="true">
                    {on && <Check size={12} />}
                  </span>
                  <span className="dw-picker-text">
                    <strong>{a.title}</strong>
                    {a.description && <small>{a.description}</small>}
                  </span>
                  {denied && (
                    <span className="dw-denied" title={`Denied for this step's agent (${a.agentOpLabel || perms.opLabel(a.agentOp)})`}>
                      <ShieldAlert size={12} aria-hidden="true" />
                      <span className="dw-sr">Denied for this agent</span>
                    </span>
                  )}
                  <RiskBadge risk={a.risk} label={a.riskLabel} />
                </button>
              );
            })}
          </div>
        ))}
        {!shown.length && <p className="dz-muted dw-picker-none">No action matches “{q}”. Try another word: what it does, or its module.</p>}
      </div>
      {onClose && (
        <div className="dw-picker-foot">
          <button type="button" className="btn-small" onClick={onClose}>
            {multiple ? "Done" : "Close"}
          </button>
        </div>
      )}
    </div>
  );
}

// ---------- one field per input of the action ----------
const CHOICE_UI = new Set(["boolean", "enum", "date", "datetime"]);
const REPLACES = new Set(["number", "integer", "boolean", "email", "phone", "date", "datetime", "enum"]);
const EXAMPLE = { email: "name@example.com or {Client email}", phone: "+974 4400 1234 or {Contact phone}", number: "0 or {Quote}", integer: "0 or {Count}", list: "One per line, or separated by commas", json: '{"key": "value"}', date: "YYYY-MM-DD", datetime: "YYYY-MM-DD HH:MM" };
const rangeText = (spec) => (spec.min !== undefined && spec.max !== undefined ? `From ${spec.min} to ${spec.max}.` : spec.min !== undefined ? `At least ${spec.min}.` : spec.max !== undefined && ["number", "integer"].includes(spec.type) ? `At most ${spec.max}.` : "");

function InputField({ spec, value, onChange, labels }) {
  const id = useId();
  const ref = useRef(null);
  const [focused, setFocused] = useState(false);
  const v = String(value ?? "");
  const answer = hasPlaceholder(v);
  const problem = v.trim() ? inputProblem(spec, v) : null;
  const insert = (token) => {
    onChange(REPLACES.has(spec.type) ? token : `${v}${v && !/\s$/.test(v) ? " " : ""}${token}`);
    requestAnimationFrame(() => ref.current?.focus());
  };
  const hint = [spec.help, rangeText(spec)].filter(Boolean).join(" ");
  const common = { id, ref, value: v, onChange: (e) => onChange(e.target.value), "aria-invalid": problem ? true : undefined, "aria-describedby": hint || problem ? `${id}-hint` : undefined };
  const placeholder = spec.placeholder ?? EXAMPLE[spec.type] ?? "";
  let control;
  if (["longtext", "json", "list"].includes(spec.type)) control = <textarea {...common} rows={spec.type === "longtext" ? 3 : spec.type === "json" ? 4 : 2} maxLength={spec.type === "longtext" ? 8000 : 20000} placeholder={placeholder} className={spec.type === "json" ? "dw-mono" : undefined} spellCheck={spec.type !== "json"} />;
  else if (answer || !CHOICE_UI.has(spec.type)) control = <input {...common} type="text" maxLength={spec.max && spec.type !== "number" && spec.type !== "integer" ? spec.max : 500} placeholder={placeholder} inputMode={spec.type === "number" ? "decimal" : spec.type === "integer" ? "numeric" : spec.type === "email" ? "email" : spec.type === "phone" ? "tel" : undefined} />;
  else if (spec.type === "boolean")
    control = (
      <select {...common}>
        <option value="">{spec.required ? "Choose…" : "Not set"}</option>
        <option value="true">Yes</option>
        <option value="false">No</option>
        {v && !["true", "false"].includes(v) && <option value={v}>{v}</option>}
      </select>
    );
  else if (spec.type === "enum")
    control = (
      <select {...common}>
        <option value="">{spec.required ? "Choose…" : "Not set"}</option>
        {(spec.options ?? []).map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
        {v && !(spec.options ?? []).some((o) => o.value === v) && <option value={v}>{v}</option>}
      </select>
    );
  else control = <input {...common} type={spec.type === "date" ? "date" : "datetime-local"} />;
  return (
    <div className={`dz-field dw-input${spec.type === "longtext" || spec.type === "json" ? " dw-input-wide" : ""}`} onFocus={() => setFocused(true)} onBlur={(e) => !e.currentTarget.contains(e.relatedTarget) && setFocused(false)}>
      <label htmlFor={id} className="dz-label">
        {spec.label || spec.key}
        {spec.required && <span className="dw-req"> · required</span>}
      </label>
      {control}
      {(hint || problem) && (
        <small id={`${id}-hint`} className={`dz-hint${problem ? " dw-hint-bad" : ""}`}>
          {problem ?? hint}
        </small>
      )}
      {answer && CHOICE_UI.has(spec.type) && (
        <button type="button" className="link-button dw-fixed-value" onClick={() => onChange("")}>
          Use a fixed value instead
        </button>
      )}
      {focused && labels.length > 0 && <CapturePicker labels={labels} onPick={insert} label={REPLACES.has(spec.type) ? "Use an answer" : "Insert an answer"} />}
    </div>
  );
}

/** The action's result a step keeps for later steps: each kept answer named, and which part of the result it is. */
function KeepRows({ rows, onChange, fromOptions, free = false, others, emptyText }) {
  const update = (i, patch) => onChange(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  // The next part of the result not kept yet (its summary when every part is).
  const nextPart = fromOptions.find((f) => f.value !== "summary" && !rows.some((r) => r.from === f.value)) ?? null;
  return (
    <div className="dw-rows">
      {rows.map((o, i) => (
        <div key={i} className="dw-keep-row">
          <TextInput value={o.label} onChange={(label) => update(i, { label })} placeholder="Case number" maxLength={40} aria-label={`Kept answer ${i + 1}: its name`} />
          <span className="dz-then">from</span>
          {free ? (
            <TextInput value={o.from} onChange={(from) => update(i, { from: from.trim() })} placeholder="summary, or a part such as items.0.id" maxLength={120} aria-label={`Kept answer ${i + 1}: which part of the result`} />
          ) : (
            <Select value={o.from || "summary"} onChange={(from) => update(i, { from })} options={[...fromOptions, ...(o.from && !fromOptions.some((x) => x.value === o.from) ? [{ value: o.from, label: o.from }] : [])]} aria-label={`Kept answer ${i + 1}: which part of the result`} />
          )}
          <button type="button" className="icon-link" title="Stop keeping it" aria-label={`Remove kept answer ${i + 1}`} onClick={() => onChange(rows.filter((_, j) => j !== i))}>
            <Trash size={14} aria-hidden="true" />
          </button>
        </div>
      ))}
      {!rows.length && <p className="dz-muted">{emptyText}</p>}
      {rows.length < MAX_KEEP && (
        <button type="button" className="link-button dw-add-row" onClick={() => onChange([...rows, { label: uniqueName((nextPart?.name ?? "Result").slice(0, 40), [...others, ...rows.map((r) => r.label)]), from: nextPart?.value ?? "summary" }])}>
          <Plus size={13} aria-hidden="true" /> Keep another answer
        </button>
      )}
    </div>
  );
}

/** The agent permission an action runs under, in plain words, and whether the step's agent has it. */
function Governance({ action, agent, agentName, perms }) {
  if (!action.agentOp)
    return (
      <p className="dw-gov">
        <ShieldCheck size={13} aria-hidden="true" /> No AI agent permission governs it: any agent may run it{action.risk === "read" ? "" : ", within the guardrails"}.
      </p>
    );
  const label = action.agentOpLabel || perms.opLabel(action.agentOp);
  const mode = perms.mode(agent, action.agentOp);
  return (
    <>
      <p className="dw-gov">
        <ShieldCheck size={13} aria-hidden="true" /> Runs under {agentName}'s permission “{label}” (Access management › AI agents) and the guardrails.
      </p>
      {mode === "deny" && (
        <p className="dw-gov is-deny">
          <ShieldAlert size={13} aria-hidden="true" /> {agentName} is denied “{label}”, so this step would be blocked. Choose another agent, or change its permissions in Access management › AI agents.
        </p>
      )}
      {mode === "ask" && (
        <p className="dw-gov is-ask">
          <ShieldAlert size={13} aria-hidden="true" /> {agentName} asks a person first (“{label}” is set to Ask a person): the process waits for that approval.
        </p>
      )}
    </>
  );
}

function Calm({ children }) {
  return (
    <div className="dv-calm" role="status">
      <PackageOpen size={18} aria-hidden="true" />
      <span>{children}</span>
    </div>
  );
}

/** "Run a platform action": one of the platform's actions, its inputs filled from the work, what it returns kept. */
export function ActionForm({ step, set, draft, names, agentOptions, NextSelect }) {
  const actions = useActions();
  const perms = useAgentPermissions();
  const labels = usePlaceholderLabels(draft, step.id);
  const action = actions.byId.get(step.action) ?? null;
  const [picking, setPicking] = useState(false);
  const changeRef = useRef(null);
  // Closing the picker (or choosing) gives the focus back to “Change”.
  const closePicker = () => {
    setPicking(false);
    requestAnimationFrame(() => changeRef.current?.focus());
  };
  const agentName = names.agentName(step.agent ?? draft.leadAgent);
  const others = capturesOf(draft.steps, step.id);
  const summary = summaryLabelOf(step, () => action?.title ?? (step.action ? actionName(step.action) : null));
  const fromOptions = action ? [{ value: "summary", label: "Its summary, in words", name: "Summary" }, ...action.outputs.map((o) => ({ value: o.key, label: `${o.label}${o.type && o.type !== "text" ? ` (${o.type})` : ""}`, name: o.label }))] : [];
  const choose = (a) => {
    const before = actions.byId.get(step.action);
    const inputs = Object.fromEntries(a.inputs.map((spec) => [spec.key, step.inputs?.[spec.key] ?? (spec.default !== undefined && spec.default !== null ? String(spec.default) : "")]).filter(([, v]) => v !== ""));
    // What it keeps follows the action, unless the designer named answers of their own.
    const auto = !(step.outputs ?? []).length || (before && (step.outputs ?? []).every((o) => before.outputs.some((x) => x.key === o.from && x.label === o.label)));
    // Each kept answer's name differs from the other steps' and from the step's own summary (its title, else the action's).
    const used = [...others, summaryLabelOf(step, () => a.title)];
    const outputs = auto
      ? a.outputs.slice(0, MAX_KEEP).map((o) => {
          const label = uniqueName(o.label.slice(0, 40), used);
          used.push(label);
          return { label, from: o.key };
        })
      : step.outputs;
    set({ action: a.id, inputs, outputs });
    closePicker();
  };
  const route = (
    <div className="dz-row">
      <Field label="Then">
        <NextSelect value={step.next} onChange={(next) => set({ next })} steps={draft.steps} self={step.id} names={names} />
      </Field>
      <Field label="If it doesn't succeed" hint="Refused, blocked, declined by a person, or it failed: after any tries again (below). The mission says why.">
        <NextSelect value={step.otherwise ?? ""} onChange={(otherwise) => set({ otherwise })} steps={draft.steps} self={step.id} names={names} finishLabel={notSucceededLabel(step)} />
      </Field>
    </div>
  );
  const head = (
    <div className="dz-row">
      <Field label="Agent who runs it" hint="The action runs with this agent's permissions.">
        <Select value={step.agent ?? draft.leadAgent} onChange={(agent) => set({ agent })} options={agentOptions} />
      </Field>
      <Field label="Step name" hint={`Optional. Shown in the mission; later steps read its summary as {${summary}}.`}>
        <TextInput value={step.title} onChange={(title) => set({ title })} placeholder={action ? action.title.slice(0, 60) : "Open the fault case"} maxLength={60} />
      </Field>
    </div>
  );

  // A server without the catalogue: the action by its name, its inputs and what to keep typed in.
  if (actions.missing || (actions.error && !actions.list)) {
    const inputs = Object.entries(step.inputs ?? {});
    const setInputs = (list) => set({ inputs: Object.fromEntries(list) });
    return (
      <div className="dz-form">
        {head}
        <Calm>
          <strong>The list of the platform's actions can't be read right now.</strong>
          {actions.missing ? "It comes with the platform's next update. Meanwhile name the action and its inputs yourself." : actions.error.message}
        </Calm>
        <Field label="Action" hint="Its name, e.g. crm.create-case." wide>
          <TextInput value={step.action} onChange={(value) => set({ action: value.trim() })} placeholder="crm.create-case" maxLength={80} />
        </Field>
        <div className="dz-block">
          <div className="dz-block-head">
            <PencilLine size={14} aria-hidden="true" /> What it gets
          </div>
          {inputs.map(([k, v], i) => (
            <div key={i} className="dv-map-row">
              <TextInput value={k} onChange={(key) => setInputs(inputs.map((x, j) => (j === i ? [key, x[1]] : x)))} placeholder="title" maxLength={40} aria-label={`Input ${i + 1}: name`} />
              <span className="dz-then">gets</span>
              <TextInput value={v} onChange={(val) => setInputs(inputs.map((x, j) => (j === i ? [x[0], val] : x)))} placeholder="{Fault summary}" maxLength={2000} aria-label={`Input ${i + 1}: value`} />
              <button type="button" className="icon-link" title="Remove" aria-label={`Remove input ${i + 1}`} onClick={() => setInputs(inputs.filter((_, j) => j !== i))}>
                <Trash size={14} aria-hidden="true" />
              </button>
            </div>
          ))}
          {inputs.length < 20 && (
            <button type="button" className="link-button dw-add-row" onClick={() => setInputs([...inputs, [`input${inputs.length + 1}`, ""]])}>
              <Plus size={13} aria-hidden="true" /> Add an input
            </button>
          )}
        </div>
        <div className="dz-block">
          <div className="dz-block-head">
            <PackageOpen size={14} aria-hidden="true" /> Keep for later steps
          </div>
          <KeepRows rows={step.outputs ?? []} onChange={(outputs) => set({ outputs })} fromOptions={[]} free others={[...others, summary]} emptyText={`Nothing more kept: later steps read its summary as {${summary}}.`} />
        </div>
        {route}
      </div>
    );
  }

  return (
    <div className="dz-form">
      {head}
      <div className="dz-block">
        <div className="dz-block-head">
          <Zap size={14} aria-hidden="true" /> The action
          <small>Everything the platform can do, by module. What it does to the world is marked: reads, changes records, sends, or commits money.</small>
        </div>
        {!actions.list ? (
          <p className="dz-muted">
            <LoaderCircle size={13} className="spin" aria-hidden="true" /> Reading the platform's actions…
          </p>
        ) : action && !picking ? (
          <div className="dw-chosen">
            <div className="dw-chosen-head">
              <span className="dw-chosen-icon">
                <Zap size={15} aria-hidden="true" />
              </span>
              <span className="dw-chosen-name">
                <strong>{action.title}</strong>
                <small>{action.module}</small>
              </span>
              <RiskBadge risk={action.risk} label={action.riskLabel} long />
              <button ref={changeRef} type="button" className="btn-small" onClick={() => setPicking(true)}>
                Change
              </button>
            </div>
            {action.description && <p className="dw-chosen-desc">{action.description}</p>}
            <Governance action={action} agent={step.agent ?? draft.leadAgent} agentName={agentName} perms={perms} />
          </div>
        ) : (
          <>
            {step.action && !action && <p className="dw-gov is-deny">“{step.action}” is not an action this platform offers: choose another.</p>}
            <ActionPicker actions={actions.list} selected={step.action ? [step.action] : []} onPick={choose} onClose={action ? closePicker : null} autoFocus={picking} agent={step.agent ?? draft.leadAgent} perms={perms} />
          </>
        )}
      </div>
      {action && (
        <div className="dz-block">
          <div className="dz-block-head">
            <PencilLine size={14} aria-hidden="true" /> What it gets
            <small>Each field takes a value, or an answer from an earlier step in {"{braces}"}: click a field to see them.</small>
          </div>
          {action.inputs.length ? (
            <div className="dw-inputs">
              {action.inputs.map((spec) => (
                <InputField
                  key={spec.key}
                  spec={spec}
                  value={step.inputs?.[spec.key] ?? ""}
                  labels={labels}
                  onChange={(value) => {
                    const inputs = { ...(step.inputs ?? {}) };
                    if (value === "") delete inputs[spec.key];
                    else inputs[spec.key] = value;
                    set({ inputs });
                  }}
                />
              ))}
            </div>
          ) : (
            <p className="dz-muted">It needs nothing to run.</p>
          )}
        </div>
      )}
      {action && (
        <div className="dz-block">
          <div className="dz-block-head">
            <PackageOpen size={14} aria-hidden="true" /> Keep for later steps
            <small>Each kept answer is a {"{name}"} later steps can use. Its summary is kept as {`{${summary}}`} already.</small>
          </div>
          <KeepRows rows={step.outputs ?? []} onChange={(outputs) => set({ outputs })} fromOptions={fromOptions} others={[...others, summary]} emptyText={action.outputs.length ? "Nothing more kept yet." : "This action hands back only its summary."} />
        </div>
      )}
      {route}
    </div>
  );
}

// ---------- AI agent job ----------
/** The tools an agent works with when its job names none, each with what it does to the world. */
function OwnTools({ tools, skills, agentName }) {
  const [all, setAll] = useState(false);
  const SHOWN = 12;
  const shown = all ? tools : tools.slice(0, SHOWN);
  if (!tools.length) return <p className="dz-muted">{agentName} has no tools yet: give it skills in the Agent Studio, or choose its tools here.</p>;
  return (
    <div className="dw-own-tools">
      <p className="dz-muted">
        With no tool chosen it works with its own {tools.length === 1 ? "tool" : `${tools.length} tools`}: {skills?.length ? `what its skills give it (${skills.map((s) => s.label).join(", ")})` : "what its skills give it"} and the platform's open reads.
      </p>
      <div className="dw-tools" aria-label={`${agentName}'s own tools`}>
        {shown.map((t) => (
          <span key={t.id} className="dw-tool-chip is-own" title={[t.description, t.asks ? `${agentName} asks a person before it uses this` : ""].filter(Boolean).join("\n") || t.id}>
            {t.asks && <ShieldAlert size={12} aria-hidden="true" />}
            {t.title}
            <RiskBadge risk={t.risk} label={t.riskLabel} />
            {t.asks && <span className="dw-sr">{`, ${agentName} asks a person first`}</span>}
          </span>
        ))}
        {tools.length > SHOWN && (
          <button type="button" className="link-button" aria-expanded={all} onClick={() => setAll(!all)}>
            {all ? "Show fewer" : `All ${tools.length}`}
          </button>
        )}
      </div>
    </div>
  );
}

function Tools({ step, set, data, actions, perms, agentName }) {
  const skills = useSkills(data.skills);
  const own = useAgentTools(step.agent);
  const agent = (data.agents ?? []).find((a) => a.key === step.agent);
  const mine = skills.list.filter((s) => (agent?.skills ?? []).includes(s.key));
  const chosen = step.actions ?? [];
  const [mode, setMode] = useState(chosen.length ? "chosen" : "skills");
  const [adding, setAdding] = useState(false);
  const toggle = (a) => {
    if (!chosen.includes(a.id) && chosen.length >= MAX_JOB_TOOLS) return;
    set({ actions: chosen.includes(a.id) ? chosen.filter((x) => x !== a.id) : [...chosen, a.id] });
  };
  const title = (id) => actions.byId.get(id)?.title ?? actionName(id);
  const addRef = useRef(null);
  const closePicker = () => {
    setAdding(false);
    requestAnimationFrame(() => addRef.current?.focus());
  };
  return (
    <div className="dz-block">
      <div className="dz-block-head">
        <Wrench size={14} aria-hidden="true" /> Tools
        <small>What it may use to get the job done.</small>
      </div>
      <Seg
        value={mode}
        onChange={(m) => {
          setMode(m);
          if (m === "skills") {
            set({ actions: [] });
            setAdding(false);
          } else setAdding(!chosen.length);
        }}
        label="Tools"
        options={[
          { value: "skills", label: "Its skills decide" },
          { value: "chosen", label: "Choose the tools" },
        ]}
      />
      {mode === "skills" ? (
        own.list ? (
          <OwnTools tools={own.list} skills={own.skills} agentName={agentName} />
        ) : own.loading ? (
          <p className="dz-muted">
            <LoaderCircle size={13} className="spin" aria-hidden="true" /> Reading {agentName}'s tools…
          </p>
        ) : mine.length ? (
          <ul className="dw-skill-tools" aria-label={`What ${agentName}'s skills give`}>
            {mine.map((s) => (
              <li key={s.key}>
                <strong>{s.label}</strong>
                <span>{toolTitles(s, actions.byId).join(" · ") || s.detail}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="dz-muted">{agentName} has no skills yet: give it some in the Agent Studio, or choose its tools here.</p>
        )
      ) : (
        <>
          <div className="dw-tools">
            {chosen.map((id) => {
              const a = actions.byId.get(id);
              const denied = Boolean(a?.agentOp && perms.mode(step.agent, a.agentOp) === "deny");
              return (
                <span key={id} className={`dw-tool-chip${denied ? " is-denied" : ""}`} title={denied ? `${agentName} is denied “${a.agentOpLabel || perms.opLabel(a.agentOp)}”: it would be blocked if it used this` : (a?.description ?? id)}>
                  {denied && <ShieldAlert size={12} aria-hidden="true" />}
                  {title(id)}
                  <RiskBadge risk={a?.risk} label={a?.riskLabel} />
                  <button type="button" aria-label={`Remove the tool ${title(id)}`} onClick={() => set({ actions: chosen.filter((x) => x !== id) })}>
                    <X size={12} aria-hidden="true" />
                  </button>
                </span>
              );
            })}
            {actions.list && (
              <button ref={addRef} type="button" className="btn-small" aria-expanded={adding} onClick={() => setAdding(!adding)}>
                <Plus size={13} aria-hidden="true" /> {chosen.length ? "Add or remove tools" : "Choose tools"}
              </button>
            )}
          </div>
          {!actions.list && <p className="dz-muted">{actions.missing ? "The list of the platform's actions can't be read yet: its skills decide meanwhile." : "Reading the platform's actions…"}</p>}
          {adding && chosen.length >= MAX_JOB_TOOLS && <p className="dz-hint">A job takes at most {MAX_JOB_TOOLS} tools: remove one to add another.</p>}
          {adding && actions.list && <ActionPicker actions={actions.list} selected={chosen} multiple onPick={toggle} onClose={closePicker} autoFocus agent={step.agent} perms={perms} />}
          {!chosen.length && !adding && <p className="dz-muted">With no tool chosen, it works with its own tools.</p>}
        </>
      )}
    </div>
  );
}

function OutputRows({ rows, onChange, others }) {
  const update = (i, patch) => onChange(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  return (
    <div className="dw-rows">
      {rows.map((o, i) => (
        <div key={i} className="dw-out-row">
          <TextInput value={o.label} onChange={(label) => update(i, { label })} placeholder="Affected clients" maxLength={40} aria-label={`What it hands back, ${i + 1}: its name`} />
          <Select value={o.type ?? "text"} onChange={(type) => update(i, { type })} options={OUTPUT_TYPES} aria-label={`What it hands back, ${i + 1}: kind`} />
          <TextInput value={o.description ?? ""} onChange={(description) => update(i, { description })} placeholder="What it is, for the agent: e.g. the clients with circuits on the cable" maxLength={300} aria-label={`What it hands back, ${i + 1}: what it is`} />
          <button type="button" className="icon-link" title="Remove" aria-label={`Remove what it hands back, ${i + 1}`} onClick={() => onChange(rows.filter((_, j) => j !== i))}>
            <Trash size={14} aria-hidden="true" />
          </button>
        </div>
      ))}
      {!rows.length && <p className="dz-muted">Nothing named yet: later steps read what it did as its summary.</p>}
      {rows.length < MAX_KEEP && (
        <button type="button" className="link-button dw-add-row" onClick={() => onChange([...rows, { label: uniqueName("Result", [...others, ...rows.map((r) => r.label)]), type: "text", description: "" }])}>
          <Plus size={13} aria-hidden="true" /> Add something it hands back
        </button>
      )}
    </div>
  );
}

/** A plain textarea that shows the answers it can take while it has the focus. */
function AnswerText({ value, onChange, labels, placeholder, rows = 3, maxLength = 2000, label }) {
  const ref = useRef(null);
  const [focused, setFocused] = useState(false);
  const insert = (token) => {
    onChange(`${value ?? ""}${value && !/\s$/.test(value) ? " " : ""}${token}`);
    requestAnimationFrame(() => ref.current?.focus());
  };
  return (
    <div className="dw-answer" onFocus={() => setFocused(true)} onBlur={(e) => !e.currentTarget.contains(e.relatedTarget) && setFocused(false)}>
      <textarea ref={ref} value={value ?? ""} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} rows={rows} maxLength={maxLength} aria-label={label} />
      {focused && labels.length > 0 && <CapturePicker labels={labels} onPick={insert} />}
    </div>
  );
}

/** "AI agent job": a goal the agent works out itself with tools (its skills', or chosen), and what it hands back. */
export function AgentJobForm({ step, set, draft, data, names, agentOptions, NextSelect }) {
  const actions = useActions();
  const perms = useAgentPermissions();
  const labels = usePlaceholderLabels(draft, step.id);
  const agentName = names.agentName(step.agent ?? draft.leadAgent);
  const summary = summaryLabelOf(step);
  return (
    <div className="dz-form">
      <div className="dz-row">
        <Field label="Agent who does the job" hint="It works within this agent's permissions.">
          <Select value={step.agent ?? draft.leadAgent} onChange={(agent) => set({ agent })} options={agentOptions} />
        </Field>
        <Field label="Step name" hint={`Optional. Shown in the mission; later steps read what it did as {${summary}}.`}>
          <TextInput value={step.title} onChange={(title) => set({ title })} placeholder="Find who is affected and open their cases" maxLength={60} />
        </Field>
      </div>
      <div className="dz-field dz-wide">
        <span className="dz-label">Goal</span>
        <AnswerText value={step.goal} onChange={(goal) => set({ goal })} labels={labels} rows={3} maxLength={2000} label="Goal" placeholder="Find the clients with circuits on {Cable}, open a priority case for each one with an SLA above 99.9%, and say how many there are." />
        <small className="dz-hint">What it must get done, in plain words. Answers from earlier steps go in {"{braces}"}: click the goal to see them.</small>
      </div>
      <Tools step={{ ...step, agent: step.agent ?? draft.leadAgent }} set={set} data={data} actions={actions} perms={perms} agentName={agentName} />
      <label className="dz-check">
        <input type="checkbox" checked={step.knowledge !== false} onChange={(e) => set({ knowledge: e.target.checked })} />
        <BookOpen size={14} aria-hidden="true" />
        <span>
          <strong>Let it look things up in the knowledge</strong>
          <small>The organisation's documents and answers (Azure AI Search), read only.</small>
        </span>
      </label>
      <div className="dz-block">
        <div className="dz-block-head">
          <PackageOpen size={14} aria-hidden="true" /> What it hands back
          <small>Named answers later steps use as {"{name}"}; the agent is asked to fill each one in. What it did is kept as {`{${summary}}`}.</small>
        </div>
        <OutputRows rows={step.outputs ?? []} onChange={(outputs) => set({ outputs })} others={[...capturesOf(draft.steps, step.id), summary]} />
      </div>
      <div className="dz-row dz-row-3">
        <Field label="At most" hint="Each tool it uses is a step; at the limit it stops and hands back what it has.">
          <div className="dw-num">
            <input type="number" min="1" max={MAX_AGENT_STEPS} step="1" value={step.maxSteps ?? ""} placeholder="6" onChange={(e) => set({ maxSteps: e.target.value === "" ? null : Math.round(Number(e.target.value)) })} aria-label="Most steps it may take" />
            <span>steps</span>
          </div>
        </Field>
        <Field label="Then">
          <NextSelect value={step.next} onChange={(next) => set({ next })} steps={draft.steps} self={step.id} names={names} />
        </Field>
        <Field label="If it can't finish the job" hint="After any tries again (below).">
          <NextSelect value={step.otherwise ?? ""} onChange={(otherwise) => set({ otherwise })} steps={draft.steps} self={step.id} names={names} finishLabel={notSucceededLabel(step)} />
        </Field>
      </div>
      <p className="dz-note dw-agent-note">
        <Bot size={14} aria-hidden="true" /> The agent works out the steps itself with these tools; every tool it uses is checked against its permissions and the guardrails.
      </p>
    </div>
  );
}

// ---------- set values ----------
/** The functions a formula can use, folded until asked for. */
export function FormulaHelp() {
  const [open, setOpen] = useState(false);
  const groups = [...new Set(FUNCTIONS.map((f) => f.group))];
  return (
    <div className="dw-fx-help">
      <button type="button" className="link-button" aria-expanded={open} onClick={() => setOpen(!open)}>
        <Sigma size={13} aria-hidden="true" /> {open ? "Hide the formula functions" : "Formulas: start a value with = to calculate it"}
      </button>
      {open && (
        <div className="dw-fx-body">
          <p>
            After the =, use numbers, “text in quotes”, answers in {"{braces}"}, + − * / and comparisons such as &gt; and &lt;. For example <code>=round({"{Quote}"} * 1.05, 2)</code> or <code>=if({"{Amount}"} &gt; 50000, "Board", "Manager")</code>.
          </p>
          <div className="dw-fx-grid">
            {groups.map((g) => (
              <section key={g}>
                <h4>{g}</h4>
                <dl>
                  {FUNCTIONS.filter((f) => f.group === g).map((f) => (
                    <div key={f.name} title={f.example ? `e.g. =${f.example}` : undefined}>
                      <dt>
                        <code>{f.call}</code>
                      </dt>
                      <dd>{f.does}</dd>
                    </div>
                  ))}
                </dl>
              </section>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

function ValueRow({ row, index, onChange, onRemove, labels, canRemove }) {
  const ref = useRef(null);
  const [focused, setFocused] = useState(false);
  const formula = String(row.value ?? "").trim().startsWith("=");
  const problem = formula ? formulaProblem(row.value) : null;
  const insert = (token) => {
    const v = row.value ?? "";
    onChange({ value: `${v}${v && !/[\s(,]$/.test(v) ? " " : ""}${token}` });
    requestAnimationFrame(() => ref.current?.focus());
  };
  return (
    <div className="dw-set-row" onFocus={() => setFocused(true)} onBlur={(e) => !e.currentTarget.contains(e.relatedTarget) && setFocused(false)}>
      <div className="dw-set-line">
        <TextInput value={row.label} onChange={(label) => onChange({ label })} placeholder="Total with VAT" maxLength={40} aria-label={`Value ${index + 1}: its name`} />
        <span className="dz-then">=</span>
        <span className={`dw-set-value${formula ? " is-formula" : ""}`}>
          {formula && (
            <em className="dw-fx" title="A formula: calculated when the step runs">
              fx
            </em>
          )}
          <input ref={ref} value={row.value ?? ""} onChange={(e) => onChange({ value: e.target.value })} placeholder="{Quote}, text, or =round({Quote} * 1.05, 2)" maxLength={MAX_INPUT_TEXT} spellCheck={!formula} aria-label={`Value ${index + 1}: its value`} aria-invalid={problem ? true : undefined} />
        </span>
        <button type="button" className="icon-link" title="Remove" aria-label={`Remove value ${index + 1}`} disabled={!canRemove} onClick={onRemove}>
          <Trash size={14} aria-hidden="true" />
        </button>
      </div>
      {problem && <small className="dz-hint dw-hint-bad">This formula can't be worked out: {problem}.</small>}
      {focused && labels.length > 0 && <CapturePicker labels={labels} onPick={insert} />}
    </div>
  );
}

// ---------- a formula that is true or false (a Condition step) ----------
/** A Condition step's formula: answers go in from the picker while it has the focus; what is wrong shows as it is typed. */
export function FormulaField({ value, onChange, draft, selfId }) {
  const id = useId();
  const ref = useRef(null);
  const labels = usePlaceholderLabels(draft, selfId);
  const [focused, setFocused] = useState(false);
  const text = String(value ?? "");
  const problem = text.trim() && text.trim() !== "=" ? (text.trim().startsWith("=") ? formulaProblem(text) : "start it with =") : null;
  const insert = (token) => {
    onChange(`${text || "="}${text && !/[\s(,=]$/.test(text) ? " " : ""}${token}`);
    requestAnimationFrame(() => ref.current?.focus());
  };
  return (
    <div className="dz-field dz-wide dw-formula" onFocus={() => setFocused(true)} onBlur={(e) => !e.currentTarget.contains(e.relatedTarget) && setFocused(false)}>
      <label htmlFor={id} className="dz-label">
        True when
      </label>
      <span className="dw-set-value is-formula">
        <em className="dw-fx" title="A formula: worked out when the step runs">
          fx
        </em>
        <input id={id} ref={ref} value={text} onChange={(e) => onChange(e.target.value)} placeholder={'={Score} > 7 and {Region} = "West Bay"'} maxLength={520} spellCheck={false} aria-invalid={problem ? true : undefined} aria-describedby={`${id}-hint`} />
      </span>
      <small id={`${id}-hint`} className={`dz-hint${problem ? " dw-hint-bad" : ""}`}>
        {problem ? `This formula can't be worked out: ${problem}.` : "Compare answers with = <> < > <= >=, and join comparisons with and, or, not. True takes “When it is true”, false “Otherwise”."}
      </small>
      {focused && labels.length > 0 && <CapturePicker labels={labels} onPick={insert} />}
      <FormulaHelp />
    </div>
  );
}

/** "Set values": named values for later steps, each text with answers in it or a formula that starts with "=". */
export function SetForm({ step, set, draft, names, agentOptions, NextSelect }) {
  const labels = usePlaceholderLabels(draft, step.id);
  const values = step.values ?? [];
  const others = capturesOf(draft.steps, step.id);
  return (
    <div className="dz-form">
      <div className="dz-row">
        <Field label="Agent">
          <Select value={step.agent ?? draft.leadAgent} onChange={(agent) => set({ agent })} options={agentOptions} />
        </Field>
        <Field label="Step name" hint="Optional.">
          <TextInput value={step.title} onChange={(title) => set({ title })} placeholder="Work out the totals" maxLength={120} />
        </Field>
      </div>
      <div className="dz-block">
        <div className="dz-block-head">
          <Variable size={14} aria-hidden="true" /> Values
          <small>Each one is a {"{name}"} later steps can use. A value is text with answers in it, or a formula when it starts with =.</small>
        </div>
        <div className="dw-rows">
          {values.map((row, i) => (
            <ValueRow key={i} row={row} index={i} labels={labels} canRemove={values.length > 1} onChange={(patch) => set({ values: values.map((v, j) => (j === i ? { ...v, ...patch } : v)) })} onRemove={() => set({ values: values.filter((_, j) => j !== i) })} />
          ))}
          {values.length < MAX_SET_VALUES && (
            <button type="button" className="link-button dw-add-row" onClick={() => set({ values: [...values, { label: uniqueName("Value", [...others, ...values.map((v) => v.label)]), value: "" }] })}>
              <Plus size={13} aria-hidden="true" /> Set another value
            </button>
          )}
        </div>
        <FormulaHelp />
      </div>
      <Field label="Then">
        <NextSelect value={step.next} onChange={(next) => set({ next })} steps={draft.steps} self={step.id} names={names} />
      </Field>
    </div>
  );
}

// ---------- if this step fails ----------
// What a failed step does once its tries are used up (server/playbooks/custom.js onFailure): its own route for not
// succeeding when it has one and it is set, else "If this step fails", else a person takes over (actions, agents' jobs,
// values and formula conditions) or it carries on as it always has (a message that can't go out carries on).
const OWN_ROUTE = new Set(["action", "agent", "d365record", "subprocess", "human"]);
const ownRouteSet = (step) => Boolean(step.otherwise) && (OWN_ROUTE.has(step.type) || (step.type === "data" && step.verify === true));
const personOnFailure = (step) => ["action", "agent", "set"].includes(step.type) || (step.type === "condition" && step.operator === "expression");

/** What a step's failure handling says, in one line. */
export function failureText(step, steps, stepLabel) {
  const times = Number(step.retry?.times ?? 0) || 0;
  const delay = Number(step.retry?.delayMinutes ?? 0) || 0;
  const otherwise = personOnFailure(step) ? "a person takes over" : "it carries on as usual";
  const target = ownRouteSet(step) ? "its own route for not succeeding" : step.onError === JOIN ? "joins the other branches" : step.onError ? `goes to ${stepLabel(steps.find((s) => s.id === step.onError)) ?? "a step that no longer exists"}` : otherwise;
  if (!times && !step.onError) return `Not set: ${ownRouteSet(step) ? "its own route for not succeeding is taken" : otherwise}.`;
  return `${times ? `Tries again ${times === 1 ? "once" : `${times} times`}${delay ? `, ${delay} min apart` : ""}` : "No retries"}; then ${target}.`;
}

/** "If this step fails" (folded by default): how often to try again, how long to wait, and where to go then. */
export function FailureEditor({ step, set, draft, names, NextSelect, stepLabel }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const times = step.retry?.times ?? 0;
  const delay = step.retry?.delayMinutes ?? 0;
  const configured = Boolean(Number(times) || step.onError);
  const retry = (patch) => {
    const next = { times: Number(times) || 0, delayMinutes: Number(delay) || 0, ...patch };
    set({ retry: next.times || next.delayMinutes ? next : undefined });
  };
  const num = (value, max) => (value === "" ? 0 : Math.max(0, Math.min(max, Math.round(Number(value) || 0))));
  return (
    <div className={`dz-block dw-fail${configured ? " is-set" : ""}`}>
      <button type="button" className="dw-fail-toggle" aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)}>
        {open ? <ChevronDown size={15} aria-hidden="true" /> : <ChevronRight size={15} aria-hidden="true" />}
        <LifeBuoy size={14} aria-hidden="true" />
        <span>
          <strong>If this step fails</strong>
          <small>{failureText(step, draft.steps, stepLabel)}</small>
        </span>
      </button>
      {open && (
        <div id={id} className="dz-form dz-nested">
          <div className="dz-row">
            <Field label="Try again">
              <div className="dw-num">
                <input type="number" min="0" max={MAX_RETRIES} step="1" value={times} onChange={(e) => retry({ times: num(e.target.value, MAX_RETRIES) })} aria-label="Times to try again" />
                <span>{Number(times) === 1 ? "time" : "times"}</span>
              </div>
            </Field>
            <Field label="Wait between tries">
              <div className="dw-num">
                <input type="number" min="0" max={MAX_RETRY_DELAY} step="1" value={delay} disabled={!Number(times)} onChange={(e) => retry({ delayMinutes: num(e.target.value, MAX_RETRY_DELAY) })} aria-label="Minutes between tries" />
                <span>min</span>
              </div>
            </Field>
          </div>
          <Field label="Then go to" hint={ownRouteSet(step) ? "Its own route for not succeeding (above) comes first: this one is taken only when that one is not set." : "Where the process carries on if the step still fails: a person's task, a message to the duty manager, another route."}>
            <NextSelect value={step.onError ?? ""} onChange={(onError) => set({ onError: onError || undefined })} steps={draft.steps} self={step.id} names={names} finishLabel={personOnFailure(step) ? "Stop: a person takes over" : "Carry on as usual"} />
          </Field>
          <p className="dz-note">A step fails when it can't do its work: a system is away, a message can't go out, an error. One that was blocked (its agent's permissions, a guardrail, or a person who declined) is not tried again. The flow map draws this route dashed.</p>
        </div>
      )}
    </div>
  );
}

/** The route an action or an AI agent job takes when it doesn't succeed and none is chosen. */
const notSucceededLabel = (step) => (step.onError ? "Take “If this step fails” (below)" : "Stop: a person takes over");
