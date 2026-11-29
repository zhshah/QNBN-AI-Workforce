// The Designer's flow steps: work side by side (parallel), a wait (for a reply, a time or a condition), another saved
// process run as a sub-process, a record written to Dynamics 365, and an SLA timer on any step. Each has its form in
// plain words, its checks (said the way a non-IT person would fix them) and the helpers the step list and the canvas
// use to draw branches and joins. The engine's rules are server/designer.js's; these mirror them for the editor. The
// newer steps (a platform action, an AI agent job, set values) and every step's "If this step fails" are checked in
// powerRules.js and included here.
import { useMemo, useState } from "react";
import { AlarmClock, Boxes, CircleAlert, FilePenLine, GitFork, Hourglass, Merge, Plus, Trash } from "lucide-react";
import { Field, Select, Seg, TextInput } from "./fields.jsx";
import { actionsNow, actionTitle } from "./catalogs.js";
import { conditionProblems, failureProblems, POWER_TYPES, powerLabels, powerProblems } from "./powerRules.js";
import "./designerV6.css";

export const JOIN = "join";
const MAX_MINUTES = 10_080;
export const FLOW_TYPES = {
  parallel: { label: "Do side by side", icon: GitFork, tone: "cyan" },
  wait: { label: "Wait", icon: Hourglass, tone: "slate" },
  subprocess: { label: "Run another process", icon: Boxes, tone: "violet" },
  d365record: { label: "Update Dynamics 365", icon: FilePenLine, tone: "amber" },
};
// What each kind of step does, for the "Add a step" buttons' tooltips.
export const FLOW_HINTS = {
  parallel: "Two or more pieces of work at the same time; the process carries on when they are done",
  wait: "Wait for a reply, a time, or something to be true, with a route if nothing comes",
  subprocess: "Start another saved process and use what it found",
  d365record: "Create or update an opportunity, work order, case, task, note or client account",
};
// The steps someone replies to (a Wait step can wait for their answer).
const REPLY_STEPS = { email: "email", sms: "text", whatsapp: "WhatsApp", call: "call", partner: "partner's agent", human: "person's task" };
export const D365_TABLES = [
  { value: "opportunity", label: "Opportunity (a sale)", noun: "opportunity", key: "name", capture: "Opportunity", fields: [["name", "Topic"], ["description", "Description"], ["estimatedvalue", "Estimated value (QAR)"], ["estimatedclosedate", "Expected close"], ["stepname", "Sales stage"], ["client", "Client"]] },
  { value: "workorder", label: "Work order (work for a vendor)", noun: "work order", key: "title", capture: "Work order", fields: [["title", "Title"], ["description", "Instructions"], ["site", "Site"], ["worktype", "Kind of work"], ["status", "Status"], ["client", "Client"], ["vendor", "Vendor"]] },
  { value: "case", label: "Case (a fault, complaint or dispute)", noun: "case", key: "title", capture: "Case", fields: [["title", "Title"], ["description", "Description"], ["prioritycode", "Priority (High, Normal, Low)"], ["statuscode", "Status (Resolved closes it)"], ["client", "Client"], ["kind", "Kind"]] },
  { value: "task", label: "Task (a to-do for a person)", noun: "task", key: "subject", capture: "Task", fields: [["subject", "Subject"], ["description", "Description"], ["scheduledend", "Due"], ["status", "Status"], ["client", "Client"]] },
  { value: "note", label: "Note (on a record)", noun: "note", key: "subject", capture: "Note", fields: [["subject", "Title"], ["notetext", "Text"], ["client", "Client"]] },
  { value: "account", label: "Client account", noun: "client account", key: "name", capture: "Account", fields: [["name", "Client name"], ["description", "Description"], ["telephone1", "Phone"], ["emailaddress1", "Email"]] },
];
const tableOf = (value) => D365_TABLES.find((t) => t.value === value) ?? null;
const FIELD_KEY = /^[A-Za-z][A-Za-z0-9_]{0,49}$/;
// How a Wait step's condition can read (server/designer.js parseUntil): a captured label and what it should be.
const UNTIL = /\b(is|are|equals|contains|mentions|includes|says|has|have|arrives|comes in|exists|exceeds)\b|[<>=]/i;

/** "15 min", "2 h", "3 days", "1 week". */
export function duration(minutes) {
  const m = Number(minutes);
  if (!Number.isFinite(m) || m <= 0) return "";
  if (m % 10_080 === 0) return `${m / 10_080} ${m === 10_080 ? "week" : "weeks"}`;
  if (m >= 1440 && m % 1440 === 0) return `${m / 1440} ${m === 1440 ? "day" : "days"}`;
  if (m >= 60 && m % 60 === 0) return `${m / 60} h`;
  if (m >= 60) return `${Math.floor(m / 60)} h ${m % 60} min`;
  return `${m} min`;
}

/** The labels a step keeps for the steps after it (server/designer.js capturedLabels). */
export function labelsOf(step) {
  const label = String(step?.capture ?? "").trim();
  if (step?.type === "vendor") {
    const l = label || "Vendor";
    return [l, `${l} contact`, `${l} phone`, `${l} rating`, `${l} ETA`, `${l} work order`];
  }
  if (step?.type === "crm") return [label || "Records", `${label || "Records"} count`];
  if (step?.type === "decide") return [label || "Decision", `${label || "Decision"} reason`];
  if (step?.type === "subprocess") return [label || "Sub-process outcome"];
  if (step?.type === "d365record") {
    const l = label || tableOf(step.table)?.capture || "Record";
    return [l, `${l} link`];
  }
  if (step?.type === "wait") return step.for === "reply" ? [label || "Reply"] : [];
  if (step?.type === "parallel") return [];
  if (POWER_TYPES.has(step?.type)) return powerLabels(step, actionTitle);
  if (Array.isArray(step?.capture)) return step.capture;
  return label ? [label] : [];
}

/** Every label the process captures, but the step's own. */
export const capturesOf = (steps, self = null) => [...new Set(steps.filter((s) => s.id !== self).flatMap(labelsOf).filter(Boolean))];

/** Every route out of a step (a parallel step's branches are walked on their own; its "Then" leaves from the join). */
export const routesOut = (s) => (s.type === "parallel" ? [s.next] : [s.next, s.otherwise, s.noAnswer, s.timeout, s.onError, ...(s.outcomes ?? []).map((o) => o.next), ...(s.routes ?? []).map((r) => r.next)]).filter(Boolean);

/** Which parallel step each branch step belongs to: Map(step id → parallel step id), walking each branch to its join. */
export function branchOwners(steps) {
  const byId = new Map(steps.map((s) => [s.id, s]));
  const owners = new Map();
  for (const p of steps.filter((s) => s.type === "parallel"))
    for (const start of p.branches ?? []) {
      const stack = [start];
      const seen = new Set();
      while (stack.length) {
        const id = stack.pop();
        if (!id || id === JOIN || seen.has(id) || !byId.has(id) || id === p.id) continue;
        seen.add(id);
        if (!owners.has(id)) owners.set(id, p.id);
        const s = byId.get(id);
        if (s.type !== "end") stack.push(...routesOut(s));
      }
    }
  return owners;
}

/** Whether a branch reaches "join" (a step with no route out ends its branch too). */
function joins(steps, start) {
  const byId = new Map(steps.map((s) => [s.id, s]));
  const stack = [start];
  const seen = new Set();
  while (stack.length) {
    const id = stack.pop();
    if (id === JOIN) return true;
    if (!id || seen.has(id) || !byId.has(id)) continue;
    seen.add(id);
    const s = byId.get(id);
    if (s.type === "end") continue;
    const out = routesOut(s);
    if (!out.length) return true;
    stack.push(...out);
  }
  return false;
}

/** What is wrong with a flow step or an SLA, in plain words (the server checks again when it is saved). */
export function flowProblems(step, steps) {
  const out = [];
  const ids = new Set(steps.map((s) => s.id));
  if (step.type === "parallel") {
    const branches = step.branches ?? [];
    if (branches.length < 2) out.push("Give it at least two branches: each is a piece of work done at the same time.");
    branches.forEach((b, i) => {
      if (!ids.has(b)) out.push(`Branch ${i + 1} starts at a step that no longer exists.`);
      else if (!joins(steps, b)) out.push(`Branch ${i + 1} never joins: end its last step with “Join the other branches”.`);
    });
    if (step.next && branches.includes(step.next)) out.push("“Then” should be the step after the branches join, not one of the branches.");
  }
  if (step.type === "wait") {
    if (step.for === "reply") {
      const source = steps.find((s) => s.id === step.from);
      if (!source) out.push("Choose whose reply to wait for.");
      else if (!REPLY_STEPS[source.type]) out.push("Nobody replies to that step: wait for a message, a call, a partner's agent or a person's task.");
    }
    if (step.for === "time" && !(Number(step.minutes) >= 1 && Number(step.minutes) <= MAX_MINUTES)) out.push("Say how long to wait: from 1 minute to 7 days.");
    if (step.for === "condition") {
      if (!String(step.until ?? "").trim()) out.push("Say what to wait for, e.g. {Crew ETA} is filled in.");
      else if (!UNTIL.test(step.until)) out.push("Write the condition as a captured answer and what it should be, e.g. {Permit status} is granted.");
    }
    if (step.for !== "time" && !(Number(step.timeoutMinutes) >= 1 && Number(step.timeoutMinutes) <= MAX_MINUTES)) out.push("Say how long to wait before giving up: from 1 minute to 7 days.");
    if (step.for !== "time" && !step.timeout) out.push("Say what happens if nothing comes in time (a follow-up call, or a person who takes over).");
  }
  if (step.type === "subprocess" && !String(step.scenario ?? "").trim()) out.push("Choose the process to run.");
  if (step.type === "d365record") {
    if (!tableOf(step.table)) out.push("Choose the kind of record.");
    const fields = Object.entries(step.fields ?? {});
    if (!fields.some(([, v]) => String(v ?? "").trim())) out.push(`Fill in at least one field to ${step.op === "update" ? "change" : "write"}.`);
    for (const [k] of fields) if (!FIELD_KEY.test(k)) out.push(`“${k || "(empty)"}” is not a Dynamics 365 field name: letters, numbers and _ only.`);
    if (step.op === "update" && !(FIELD_KEY.test(step.match?.field ?? "") && String(step.match?.value ?? "").trim())) out.push("Say which record to update: a field and the value it has.");
  }
  if (step.sla) {
    if (!(Number(step.sla.minutes) >= 1 && Number(step.sla.minutes) <= MAX_MINUTES)) out.push("The time limit (SLA) must be from 1 minute to 7 days.");
    if (!step.sla.escalateTo) out.push("Say who is told when the time limit (SLA) is missed.");
  }
  if (POWER_TYPES.has(step.type)) out.push(...powerProblems(step, steps, actionsNow()));
  out.push(...conditionProblems(step));
  out.push(...failureProblems(step, steps));
  return out;
}

/** A new flow step, ready to edit (a parallel step brings its two first branches). */
export function blankFlowStep(type, { id, lead, newId }) {
  if (type === "parallel") {
    const a = { id: newId(), type: "task", agent: lead, title: "", detail: "", next: JOIN };
    const b = { id: newId([a.id]), type: "task", agent: lead, title: "", detail: "", next: JOIN };
    return [{ id, type, agent: lead, title: "", branches: [a.id, b.id], join: "all", next: "" }, a, b];
  }
  if (type === "wait") return [{ id, type, agent: lead, title: "", for: "time", from: "", minutes: 60, until: "", timeoutMinutes: 1440, capture: "", next: "", timeout: "" }];
  if (type === "subprocess") return [{ id, type, agent: lead, title: "", scenario: "", inputs: {}, capture: "", next: "", otherwise: "" }];
  return [{ id, type: "d365record", agent: lead, title: "", op: "create", table: "task", fields: { subject: "", description: "" }, capture: "", next: "", otherwise: "" }];
}

export function Problems({ list }) {
  if (!list.length) return null;
  return (
    <ul className="dv-problems" role="status" aria-label="What to fix">
      {list.map((p) => (
        <li key={p}>
          <CircleAlert size={13} aria-hidden="true" /> {p}
        </li>
      ))}
    </ul>
  );
}

/** Buttons that put a captured answer ({Label}) into a field. */
export function CapturePicker({ labels, onPick, label = "Insert an answer" }) {
  const [all, setAll] = useState(false);
  if (!labels.length) return null;
  const shown = all ? labels : labels.slice(0, 8);
  return (
    <div className="dv-captures" role="group" aria-label={label}>
      <span>{label}:</span>
      {shown.map((l) => (
        <button key={l} type="button" className="dv-capture" onClick={() => onPick(`{${l}}`)} title={`Insert {${l}}`}>
          {`{${l}}`}
        </button>
      ))}
      {labels.length > shown.length && (
        <button type="button" className="link-button" onClick={() => setAll(true)}>
          {labels.length - shown.length} more
        </button>
      )}
    </div>
  );
}

const DURATIONS = [15, 60, 240, 1440, 10_080];

/** A number of minutes, with the usual choices as buttons. */
function MinutesInput({ value, onChange, presets = DURATIONS, label }) {
  return (
    <div className="dv-minutes">
      <input type="number" min="1" max={MAX_MINUTES} step="1" value={value ?? ""} onChange={(e) => onChange(e.target.value === "" ? null : Math.max(0, Math.round(Number(e.target.value))))} aria-label={label} />
      <span className="dv-minutes-unit">min{value ? ` · ${duration(value)}` : ""}</span>
      <div className="dv-presets" role="group" aria-label={`${label}: quick choices`}>
        {presets.map((m) => (
          <button key={m} type="button" className="dv-preset" aria-pressed={Number(value) === m} onClick={() => onChange(m)}>
            {duration(m)}
          </button>
        ))}
      </div>
    </div>
  );
}

/** "Do side by side": the branches (each a chain of steps ending with "Join the other branches"), and when to carry on. */
export function ParallelForm({ step, set, draft, names, agentOptions, NextSelect, onNewBranch, stepLabel }) {
  const others = draft.steps.filter((s) => s.id !== step.id && s.type !== "end");
  const options = [{ value: "", label: "Choose the branch's first step" }, ...others.map((s) => ({ value: s.id, label: stepLabel(s) }))];
  const branches = step.branches ?? [];
  const setBranch = (i, id) => set({ branches: branches.map((b, j) => (j === i ? id : b)) });
  return (
    <div className="dz-form">
      <div className="dz-row">
        <Field label="Agent who coordinates">
          <Select value={step.agent ?? draft.leadAgent} onChange={(agent) => set({ agent })} options={agentOptions} />
        </Field>
        <Field label="Step name" hint="Shown in the mission. Optional.">
          <TextInput value={step.title} onChange={(title) => set({ title })} placeholder="Permits and crews, side by side" maxLength={120} />
        </Field>
      </div>
      <div className="dz-block">
        <div className="dz-block-head">
          <GitFork size={14} aria-hidden="true" /> What happens at the same time
          <small>Each branch is a step, or a chain of steps; end its last step with “Join the other branches”.</small>
        </div>
        {branches.map((b, i) => (
          <div key={i} className="dz-outcome dv-branch-row">
            <span className="dv-branch-n">Branch {i + 1}</span>
            <Select value={b} onChange={(id) => setBranch(i, id)} options={options} aria-label={`Branch ${i + 1}: first step`} />
            <span className={`dv-join-state ${joins(draft.steps, b) ? "is-ok" : "is-bad"}`}>{joins(draft.steps, b) ? "joins" : "never joins"}</span>
            <button type="button" className="icon-link" title={`Remove branch ${i + 1}`} aria-label={`Remove branch ${i + 1}`} disabled={branches.length <= 2} onClick={() => set({ branches: branches.filter((_, j) => j !== i) })}>
              <Trash size={14} aria-hidden="true" />
            </button>
          </div>
        ))}
        {branches.length < 6 && (
          <div className="dv-row-actions">
            <button type="button" className="link-button" onClick={() => onNewBranch(step.id)}>
              <Plus size={13} aria-hidden="true" /> New branch (an agent's task)
            </button>
            <button type="button" className="link-button" onClick={() => set({ branches: [...branches, ""] })}>
              <Plus size={13} aria-hidden="true" /> A branch from an existing step
            </button>
          </div>
        )}
      </div>
      <div className="dz-row">
        <Field label="Carry on when">
          <Seg
            value={step.join === "any" ? "any" : "all"}
            onChange={(join) => set({ join })}
            label="Carry on when"
            options={[
              { value: "all", label: "All branches done" },
              { value: "any", label: "First one done" },
            ]}
          />
        </Field>
        <Field label="Then" hint="The step after the branches join.">
          <NextSelect value={step.next} onChange={(next) => set({ next })} steps={draft.steps} self={step.id} names={names} />
        </Field>
      </div>
    </div>
  );
}

/** "Wait": for a reply to an earlier step, a time, or a condition on what was captured, with a time-out route. */
export function WaitForm({ step, set, draft, names, agentOptions, NextSelect, stepLabel }) {
  const repliers = draft.steps.filter((s) => s.id !== step.id && REPLY_STEPS[s.type]);
  const labels = capturesOf(draft.steps, step.id);
  return (
    <div className="dz-form">
      <div className="dz-row">
        <Field label="Agent who waits">
          <Select value={step.agent ?? draft.leadAgent} onChange={(agent) => set({ agent })} options={agentOptions} />
        </Field>
        <Field label="Step name" hint="Optional.">
          <TextInput value={step.title} onChange={(title) => set({ title })} placeholder={step.for === "reply" ? "Wait for the client's answer" : step.for === "condition" ? "Wait for the crew's ETA" : "A week of building"} maxLength={120} />
        </Field>
      </div>
      <Field label="Wait for" wide>
        <Seg
          value={step.for ?? "time"}
          onChange={(kind) => set({ for: kind, ...(kind === "time" && !step.minutes ? { minutes: 60 } : {}), ...(kind !== "time" && !step.timeoutMinutes ? { timeoutMinutes: 1440 } : {}) })}
          label="Wait for"
          options={[
            { value: "reply", label: "A reply" },
            { value: "time", label: "A time" },
            { value: "condition", label: "Something to be true" },
          ]}
        />
      </Field>
      {step.for === "reply" && (
        <div className="dz-row">
          <Field label="Whose reply" hint="The answer to a message, a call, a partner's agent or a person's task.">
            <Select value={step.from ?? ""} onChange={(from) => set({ from })} options={[{ value: "", label: repliers.length ? "Choose the step they answer" : "Add a message, call or partner step first" }, ...repliers.map((s) => ({ value: s.id, label: `${stepLabel(s)} (${REPLY_STEPS[s.type]})` }))]} />
          </Field>
          <Field label="Keep the reply as" hint="Later steps use it as {label}.">
            <TextInput value={step.capture ?? ""} onChange={(capture) => set({ capture })} placeholder="Reply" maxLength={40} />
          </Field>
        </div>
      )}
      {step.for === "time" && (
        <Field label="How long" wide>
          <MinutesInput value={step.minutes} onChange={(minutes) => set({ minutes })} label="Minutes to wait" />
        </Field>
      )}
      {step.for === "condition" && (
        <Field label="Until" hint="A captured answer and what it should be: {Crew ETA} is filled in · {Permit status} is granted · {Quote} is more than 5000." wide>
          <TextInput value={step.until ?? ""} onChange={(until) => set({ until })} placeholder="{Crew ETA} is filled in" maxLength={300} />
          <CapturePicker labels={labels} onPick={(t) => set({ until: `${step.until ?? ""}${step.until ? " " : ""}${t}` })} />
        </Field>
      )}
      {step.for !== "time" && (
        <Field label="Give up after" wide>
          <MinutesInput value={step.timeoutMinutes} onChange={(timeoutMinutes) => set({ timeoutMinutes })} presets={[60, 240, 1440, 4320, 10_080]} label="Minutes before giving up" />
        </Field>
      )}
      <div className="dz-row">
        <Field label={step.for === "time" ? "Then" : step.for === "reply" ? "When the reply comes" : "When it is true"}>
          <NextSelect value={step.next} onChange={(next) => set({ next })} steps={draft.steps} self={step.id} names={names} />
        </Field>
        {step.for !== "time" && (
          <Field label="If nothing comes in time">
            <NextSelect value={step.timeout ?? ""} onChange={(timeout) => set({ timeout })} steps={draft.steps} self={step.id} names={names} finishLabel="Carry on to “Then”" />
          </Field>
        )}
      </div>
    </div>
  );
}

/** "Run another process": a saved process started as a child mission, handed some answers, its outcome kept. */
export function SubprocessForm({ step, set, draft, data, names, agentOptions, NextSelect }) {
  const choices = (data.scenarios ?? []).filter((s) => s.id !== draft.id && s.name !== draft.name);
  const known = choices.some((s) => s.id === step.scenario || s.name === step.scenario);
  const options = [{ value: "", label: choices.length ? "Choose a saved process" : "Save another process first" }, ...choices.map((s) => ({ value: s.id, label: s.name })), ...(step.scenario && !known ? [{ value: step.scenario, label: `${step.scenario} (save it to run it)` }] : [])];
  const value = choices.find((s) => s.name === step.scenario)?.id ?? step.scenario ?? "";
  const inputs = Object.entries(step.inputs ?? {});
  const labels = capturesOf(draft.steps, step.id);
  const setInputs = (list) => set({ inputs: Object.fromEntries(list.filter(([k]) => k !== undefined)) });
  return (
    <div className="dz-form">
      <div className="dz-row">
        <Field label="Agent who starts it">
          <Select value={step.agent ?? draft.leadAgent} onChange={(agent) => set({ agent })} options={agentOptions} />
        </Field>
        <Field label="Step name" hint="Optional.">
          <TextInput value={step.title} onChange={(title) => set({ title })} placeholder="Start the cost-recovery claim" maxLength={120} />
        </Field>
      </div>
      <Field label="Process to run" hint="It runs as its own mission; this one waits for it and keeps what it found." wide>
        <Select value={value} onChange={(scenario) => set({ scenario })} options={options} />
      </Field>
      <div className="dz-block">
        <div className="dz-block-head">
          <Boxes size={14} aria-hidden="true" /> What it starts with
          <small>Answers it receives, by the name it uses for them.</small>
        </div>
        {inputs.map(([k, v], i) => (
          <div key={i} className="dv-map-row">
            <TextInput value={k} onChange={(key) => setInputs(inputs.map((x, j) => (j === i ? [key, x[1]] : x)))} placeholder="Permit holder" maxLength={40} aria-label={`Input ${i + 1}: name`} />
            <span className="dz-then">gets</span>
            <TextInput value={v} onChange={(val) => setInputs(inputs.map((x, j) => (j === i ? [x[0], val] : x)))} placeholder="{Permit holder}" maxLength={400} aria-label={`Input ${i + 1}: value`} />
            <button type="button" className="icon-link" title="Remove" aria-label={`Remove input ${i + 1}`} onClick={() => setInputs(inputs.filter((_, j) => j !== i))}>
              <Trash size={14} aria-hidden="true" />
            </button>
          </div>
        ))}
        {inputs.length < 12 && (
          <button type="button" className="link-button" onClick={() => setInputs([...inputs, [labels[inputs.length] ?? `Input ${inputs.length + 1}`, labels[inputs.length] ? `{${labels[inputs.length]}}` : ""]])}>
            <Plus size={13} aria-hidden="true" /> Hand it an answer
          </button>
        )}
      </div>
      <div className="dz-row dz-row-3">
        <Field label="Keep its outcome as" hint="Later steps use it as {label}.">
          <TextInput value={step.capture ?? ""} onChange={(capture) => set({ capture })} placeholder="Sub-process outcome" maxLength={40} />
        </Field>
        <Field label="Then">
          <NextSelect value={step.next} onChange={(next) => set({ next })} steps={draft.steps} self={step.id} names={names} />
        </Field>
        <Field label="If it does not complete">
          <NextSelect value={step.otherwise ?? ""} onChange={(otherwise) => set({ otherwise })} steps={draft.steps} self={step.id} names={names} finishLabel="Carry on to “Then”" />
        </Field>
      </div>
    </div>
  );
}

/** "Update Dynamics 365": create or update a record, its fields filled from the work ({Capture}). */
export function D365RecordForm({ step, set, draft, names, agentOptions, NextSelect }) {
  const table = tableOf(step.table);
  const fields = Object.entries(step.fields ?? {});
  const labels = capturesOf(draft.steps, step.id);
  const [focus, setFocus] = useState(null);
  const known = useMemo(() => new Map((table?.fields ?? []).map(([k, l]) => [k, l])), [table]);
  const setFields = (list) => set({ fields: Object.fromEntries(list) });
  const fieldOptions = (current) => [...(table?.fields ?? []).filter(([k]) => k === current || !step.fields?.[k]).map(([k, l]) => ({ value: k, label: l })), ...(current && !known.has(current) ? [{ value: current, label: current }] : [])];
  const insert = (i, text) => setFields(fields.map((x, j) => (j === i ? [x[0], `${x[1] ?? ""}${x[1] ? " " : ""}${text}`] : x)));
  const changeTable = (value) => {
    const next = tableOf(value);
    const empty = fields.every(([, v]) => !String(v ?? "").trim());
    set({ table: value, ...(empty ? { fields: Object.fromEntries(next.fields.slice(0, 2).map(([k]) => [k, ""])) } : {}), ...(step.op === "update" ? { match: { field: next.key, value: step.match?.value ?? "" } } : {}) });
  };
  return (
    <div className="dz-form">
      <div className="dz-row">
        <Field label="Agent">
          <Select value={step.agent ?? draft.leadAgent} onChange={(agent) => set({ agent })} options={agentOptions} />
        </Field>
        <Field label="Step name" hint="Optional.">
          <TextInput value={step.title} onChange={(title) => set({ title })} placeholder={`${step.op === "update" ? "Update" : "Create"} the ${table?.noun ?? "record"}`} maxLength={120} />
        </Field>
      </div>
      <div className="dz-row">
        <Field label="What to do">
          <Seg
            value={step.op === "update" ? "update" : "create"}
            onChange={(op) => set({ op, ...(op === "update" ? { match: step.match ?? { field: table?.key ?? "name", value: "" } } : { match: undefined }) })}
            label="What to do"
            options={[
              { value: "create", label: "Create a record" },
              { value: "update", label: "Update a record" },
            ]}
          />
        </Field>
        <Field label="Kind of record">
          <Select value={step.table ?? ""} onChange={changeTable} options={[{ value: "", label: "Choose…" }, ...D365_TABLES.map((t) => ({ value: t.value, label: t.label }))]} />
        </Field>
      </div>
      {step.op === "update" && (
        <div className="dz-block">
          <div className="dz-block-head">
            <FilePenLine size={14} aria-hidden="true" /> Which record
            <small>The newest whose field has this value (the one an earlier step created, or one already in Dynamics 365).</small>
          </div>
          <div className="dv-map-row">
            <Select value={step.match?.field ?? ""} onChange={(field) => set({ match: { ...(step.match ?? {}), field } })} options={[...(table?.fields ?? []).map(([k, l]) => ({ value: k, label: l })), { value: "number", label: "Number (OP-…, SR-…, VWO-…)" }]} aria-label="Field to find the record by" />
            <span className="dz-then">is</span>
            <TextInput value={step.match?.value ?? ""} onChange={(value) => set({ match: { ...(step.match ?? {}), value } })} placeholder="Ooredoo 5G batch: 12 tower links" maxLength={400} aria-label="Value the record has" />
          </div>
          <CapturePicker labels={labels} onPick={(t) => set({ match: { ...(step.match ?? {}), value: `${step.match?.value ?? ""}${step.match?.value ? " " : ""}${t}` } })} label="Insert" />
        </div>
      )}
      <div className="dz-block">
        <div className="dz-block-head">
          <FilePenLine size={14} aria-hidden="true" /> {step.op === "update" ? "What changes" : "What it says"}
          <small>Put in answers from earlier steps with the buttons below a field.</small>
        </div>
        {fields.map(([k, v], i) => (
          <div key={i} className="dv-field-row">
            <div className="dv-map-row">
              <Select value={k} onChange={(key) => setFields(fields.map((x, j) => (j === i ? [key, x[1]] : x)))} options={fieldOptions(k)} aria-label={`Field ${i + 1}`} />
              <input value={v ?? ""} maxLength={2000} placeholder={known.get(k) ?? "Value"} onFocus={() => setFocus(i)} onChange={(e) => setFields(fields.map((x, j) => (j === i ? [x[0], e.target.value] : x)))} aria-label={`${known.get(k) ?? k}: value`} />
              <button type="button" className="icon-link" title="Remove the field" aria-label={`Remove ${known.get(k) ?? k}`} onClick={() => setFields(fields.filter((_, j) => j !== i))}>
                <Trash size={14} aria-hidden="true" />
              </button>
            </div>
            {focus === i && <CapturePicker labels={labels} onPick={(t) => insert(i, t)} label="Insert" />}
          </div>
        ))}
        {table && fields.length < table.fields.length && (
          <button type="button" className="link-button" onClick={() => setFields([...fields, [table.fields.find(([key]) => !step.fields?.[key] && !fields.some(([x]) => x === key))?.[0] ?? "description", ""]])}>
            <Plus size={13} aria-hidden="true" /> Add a field
          </button>
        )}
      </div>
      <div className="dz-row dz-row-3">
        <Field label="Keep it as" hint="Its reference and link, as {label} and {label link}.">
          <TextInput value={step.capture ?? ""} onChange={(capture) => set({ capture })} placeholder={table?.capture ?? "Record"} maxLength={40} />
        </Field>
        <Field label="Then">
          <NextSelect value={step.next} onChange={(next) => set({ next })} steps={draft.steps} self={step.id} names={names} />
        </Field>
        <Field label="If it can't be written">
          <NextSelect value={step.otherwise ?? ""} onChange={(otherwise) => set({ otherwise })} steps={draft.steps} self={step.id} names={names} finishLabel="Carry on to “Then”" />
        </Field>
      </div>
      <p className="dz-note">While Dynamics 365 is away, the record waits and is written as soon as it is back; the process carries on.</p>
    </div>
  );
}

/** A time limit on any step: when it is not done in time, the person or agent named is told and the step carries on. */
export function SlaEditor({ step, set, peopleOptions, agentOptions, names, draft = null }) {
  const on = Boolean(step.sla);
  const who = [...peopleOptions.filter((o) => !["guest", "record"].includes(o.value) && !o.value.startsWith("pick:")).map((o) => ({ ...o, group: o.group ?? "People" })), ...agentOptions.map((o) => ({ ...o, group: "AI agents" }))];
  const whoName = (key) => (agentOptions.some((o) => o.value === key) ? names.agentName(key) : names.personName(key));
  // Who is told by default: whoever this process's other time limits tell, else a manager it already involves, else
  // the agent that leads it.
  const firstChoice = () => {
    const steps = draft?.steps ?? [];
    const used = steps.map((s) => s.sla?.escalateTo).find((k) => k && who.some((o) => o.value === k));
    const involved = new Set(steps.flatMap((s) => [s.to, s.contact]).filter(Boolean));
    const manager = who.find((o) => involved.has(o.value) && /manager|supervisor|head of/i.test(o.label))?.value;
    const lead = agentOptions.some((o) => o.value === draft?.leadAgent) ? draft.leadAgent : null;
    return used ?? manager ?? lead ?? who[0]?.value ?? "";
  };
  return (
    <div className={`dz-block dv-sla${on ? " is-on" : ""}`}>
      <label className="dz-check">
        <input type="checkbox" checked={on} onChange={(e) => set({ sla: e.target.checked ? { minutes: 60, escalateTo: firstChoice(), message: "" } : null })} />
        <AlarmClock size={14} aria-hidden="true" />
        <span>
          <strong>Time limit (SLA)</strong>
          <small>{on ? `If it is not done within ${duration(step.sla.minutes) || "the limit"}, ${step.sla.escalateTo ? whoName(step.sla.escalateTo) : "someone"} is told; the step carries on.` : "Tell a person or an agent when this step is late."}</small>
        </span>
      </label>
      {on && (
        <div className="dz-form dz-nested">
          <Field label="Done within" wide>
            <MinutesInput value={step.sla.minutes} onChange={(minutes) => set({ sla: { ...step.sla, minutes } })} presets={[15, 30, 60, 240, 1440]} label="SLA minutes" />
          </Field>
          <div className="dz-row">
            <Field label="If it is late, tell">
              <Select value={step.sla.escalateTo ?? ""} onChange={(escalateTo) => set({ sla: { ...step.sla, escalateTo } })} options={[{ value: "", label: "Choose who" }, ...who]} />
            </Field>
            <Field label="What they are told" hint="Optional: the step's name and the time are added.">
              <TextInput value={step.sla.message ?? ""} onChange={(message) => set({ sla: { ...step.sla, message } })} placeholder="The permit has waited two hours: please help." maxLength={600} />
            </Field>
          </div>
        </div>
      )}
    </div>
  );
}

/** One line on what a flow step does, for the step list. */
export function flowSummary(step, names, steps) {
  const agent = names.agentName(step.agent ?? "");
  const at = (id) => steps.findIndex((s) => s.id === id) + 1;
  if (step.type === "parallel") return `${(step.branches ?? []).length} branches at the same time (steps ${(step.branches ?? []).map(at).join(", ")}), then on when ${step.join === "any" ? "the first is done" : "all are done"}`;
  if (step.type === "wait") return step.for === "reply" ? `${agent} waits for the answer to step ${at(step.from) || "?"}, up to ${duration(step.timeoutMinutes) || "?"}` : step.for === "condition" ? `${agent} waits until ${step.until || "…"}, up to ${duration(step.timeoutMinutes) || "?"}` : `${agent} waits ${duration(step.minutes) || "…"}`;
  if (step.type === "subprocess") return `${agent} runs “${step.scenario || "…"}”${step.capture ? ` · keeps {${step.capture}}` : ""}`;
  const table = tableOf(step.table);
  const n = Object.keys(step.fields ?? {}).length;
  return `${agent} ${step.op === "update" ? "updates" : "creates"} ${table ? `${/^[aeiou]/.test(table.noun) ? "an" : "a"} ${table.noun}` : "a record"} in Dynamics 365 · ${n} ${n === 1 ? "field" : "fields"}`;
}

/** A short title for a flow step that has none. */
export function flowShort(step, scenarios = []) {
  if (step.type === "parallel") return step.title || `${(step.branches ?? []).length} things side by side`;
  if (step.type === "wait") return step.title || (step.for === "reply" ? "Wait for a reply" : step.for === "condition" ? "Wait until…" : `Wait ${duration(step.minutes)}`.trim());
  if (step.type === "subprocess") return step.title || `Run “${scenarios.find((s) => s.id === step.scenario)?.name ?? step.scenario ?? "another process"}”`;
  const table = tableOf(step.table);
  return step.title || `${step.op === "update" ? "Update" : "Create"} ${table ? `the ${table.noun}` : "a record"}`;
}

export const JoinIcon = Merge;
