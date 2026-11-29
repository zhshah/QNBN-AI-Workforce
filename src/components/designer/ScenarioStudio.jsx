import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AlarmClock, ArrowDown, ArrowUp, BrainCircuit, Building2, ChevronDown, ChevronRight, ClipboardCheck, ClipboardList, Clock3, Copy, DatabaseZap, Flag, GitBranch, History, LayoutList, LayoutTemplate, LifeBuoy, ListChecks, LoaderCircle, Lock, Mail, Maximize2, MessageCircle, MessageSquareText, PencilLine, PhoneCall, Play, Plus, Repeat, Save, ShieldCheck, Sparkles, Split, TableProperties, Trash, UserCheck, UserPlus, Wand2, Waypoints, Workflow, X, ZoomIn, ZoomOut } from "lucide-react";
import { api } from "../../api.js";
import { timeOfDay } from "../../format.js";
import { agentOf, STATUS } from "../team.js";
import Avatar, { agentLook } from "../Avatar.jsx";
import { Field, Problems, problemsOf, Seg, Select, TextArea, TextInput } from "./fields.jsx";
import ExampleButton from "./ExampleButton.jsx";
import { processExamples } from "./examples.js";
import { agentLine } from "../agentIdentity.js";
import { CrmForm, DecideForm, EachForm, listsOf, picksOf, RecordPicker, RecordTrigger, useSources, VendorForm } from "./DataSteps.jsx";
import AiStudio from "./AiStudio.jsx";
import TemplatesGallery from "./TemplatesGallery.jsx";
import { blankFlowStep, branchOwners, capturesOf, D365RecordForm, duration, FLOW_HINTS, FLOW_TYPES, flowProblems, flowShort, flowSummary, JOIN, JoinIcon, ParallelForm, Problems as FlowProblems, routesOut, SlaEditor, SubprocessForm, WaitForm } from "./flowSteps.jsx";
import { ActionForm, AgentJobForm, blankPowerStep, failureText, FailureEditor, FormulaField, POWER_STEPS, powerShort, powerSummary, SetForm } from "./powerSteps.jsx";
import { ClockTrigger, EventTrigger } from "./triggers.jsx";
import VersionsPanel from "./Versions.jsx";
import { eventsNow, useActions, useEventCatalog } from "./catalogs.js";
import { d365Trigger, EVENT_PRESETS, eventLabels, isClockEvery, isEventType, minutesWords, NO_FAILURE_ROUTE, presetOf, triggerProblems } from "./powerRules.js";

// The most steps a designed process can have (server/designer.js MAX_STEPS).
const MAX_STEPS = 30;

const TYPE = {
  call: { label: "Call", icon: PhoneCall, tone: "blue" },
  email: { label: "Email", icon: Mail, tone: "violet" },
  whatsapp: { label: "WhatsApp", icon: MessageCircle, tone: "green" },
  sms: { label: "SMS", icon: MessageSquareText, tone: "green" },
  approval: { label: "Approval", icon: ShieldCheck, tone: "amber" },
  task: { label: "Agent task", icon: ListChecks, tone: "teal" },
  d365: { label: "Dynamics 365 task", icon: ClipboardCheck, tone: "amber" },
  partner: { label: "Partner agent (A2A)", icon: Waypoints, tone: "violet" },
  human: { label: "Person's task", icon: UserCheck, tone: "amber" },
  data: { label: "Check the data", icon: DatabaseZap, tone: "teal" },
  // Business data: records of a Dynamics 365 list, a message or task for each, the best vendor, the agent's judgement.
  crm: { label: "Find in Dynamics 365", icon: TableProperties, tone: "violet" },
  each: { label: "For each record", icon: Repeat, tone: "violet" },
  vendor: { label: "Choose a vendor", icon: Building2, tone: "amber" },
  decide: { label: "AI decision", icon: BrainCircuit, tone: "teal" },
  condition: { label: "Condition", icon: Split, tone: "teal" },
  // The flow: work side by side, a wait, another process, a record written to Dynamics 365 (flowSteps.jsx).
  ...Object.fromEntries(Object.entries(FLOW_TYPES).map(([type, t]) => [type, { ...t, flow: true }])),
  // The platform's actions, an AI agent's job it works out itself, and values for later steps (powerSteps.jsx).
  ...Object.fromEntries(Object.entries(POWER_STEPS).map(([type, t]) => [type, { ...t, power: true }])),
  // Added by the AI Orchestrator or an industry pack (QNBN's records): shown and kept, not added by hand here.
  record: { label: "QNBN record", icon: ClipboardList, tone: "violet", addable: false },
  end: { label: "Finish", icon: Flag, tone: "slate" },
};
const ADDABLE = Object.entries(TYPE).filter(([, t]) => t.addable !== false);
// "Add a step" in three rows: what the agents and people do, how the work flows and what it records, and the
// platform's actions, AI agents' jobs and values.
const ADD_GROUPS = [
  { label: "Add a step", types: ADDABLE.filter(([, t]) => !t.flow && !t.power) },
  { label: "Flow & records", types: ADDABLE.filter(([, t]) => t.flow) },
  { label: "Actions, AI & values", types: ADDABLE.filter(([, t]) => t.power) },
];
// What each kind of step does, for the "Add a step" buttons' tooltips.
const HINTS = { ...FLOW_HINTS, ...Object.fromEntries(Object.entries(POWER_STEPS).map(([type, t]) => [type, t.hint])) };
// What an Approval step gates (server/designer.js APPROVAL_OPS).
const APPROVAL_OPS = [
  { value: "po.approve", label: "Approve spend (purchase order)" },
  { value: "po.request", label: "Raise a purchase order" },
  { value: "charge.post", label: "Post a charge" },
  { value: "fee.waive", label: "Waive a fee" },
  { value: "rate.change", label: "Change a rate" },
  { value: "booking.change", label: "Change a booking or order" },
  { value: "bms.control", label: "Control building or network systems" },
  { value: "handoff.start", label: "Hand work to colleagues" },
];
const OPERATORS = [
  { value: "equals", label: "is" },
  { value: "not_equals", label: "is not" },
  { value: "contains", label: "contains" },
  { value: "not_contains", label: "does not contain" },
  { value: "greater", label: "is more than" },
  { value: "less", label: "is less than" },
  { value: "is_empty", label: "is empty" },
  { value: "not_empty", label: "is filled in" },
  { value: "expression", label: "a formula is true (=…)" },
];
const SIGNAL_KINDS = [
  { value: "any", label: "Any signal" },
  { value: "predictive", label: "An IoT prediction" },
  { value: "detection", label: "A detection" },
  { value: "business", label: "A business signal" },
];
const EDGE_COLORS = ["var(--accent)", "var(--gold)", "oklch(from var(--accent) 0.572 calc(c * 0.92) h)", "oklch(from var(--accent) 0.557 0.026 h)", "var(--gold-ink)", "oklch(from var(--accent) 0.423 calc(c * 0.78) h)"];

const clone = (value) => structuredClone(value);
const newStepId = (steps) => {
  let id;
  do id = `s${Math.random().toString(36).slice(2, 7)}`;
  while (steps.some((s) => s.id === id));
  return id;
};

function blankStep(type, draft, data) {
  const agent = draft.leadAgent;
  const firstContact = data.contacts[0]?.key ?? "";
  const person = draft.subject.type === "guest" ? "guest" : firstContact;
  const id = newStepId(draft.steps);
  if (type === "call") return { id, type, agent, contact: person, title: "", goal: "", facts: "", script: "", outcomes: [{ label: "Yes", next: "" }, { label: "No", next: "" }], capture: [], noAnswer: "", partner: null, behaviour: "" };
  if (type === "email") return { id, type, agent, to: person, subject: "", message: "", next: "" };
  if (type === "whatsapp") return { id, type, agent, to: person, message: "", next: "" };
  if (type === "sms") return { id, type, agent, to: person, message: "", next: "" };
  if (type === "approval") return { id, type, agent, title: "", op: "po.approve", amount: null, signOff: true, detail: "", next: "", otherwise: "" };
  if (type === "task") return { id, type, agent, title: "", detail: "", next: "" };
  if (type === "d365") return { id, type, agent, title: "", detail: "", next: "" };
  if (type === "partner") return { id, type, agent, partner: "", title: "", message: "", capture: "Partner reply", next: "" };
  if (type === "human") return { id, type, agent, to: firstContact, title: "", message: "", dueMinutes: 60, channel: null, capture: "", next: "", otherwise: "" };
  if (type === "data") return { id, type, agent, title: "", question: "", capture: "Data check", next: "" };
  if (type === "condition") return { id, type, agent, title: "", field: "guest tier", operator: "equals", value: "Platinum", next: "", otherwise: "" };
  if (type === "crm") return { id, type, agent, title: "", source: "", filters: [], sort: null, limit: 10, capture: uniqueLabel("Records", listsOf(draft.steps).map((l) => l.label)), next: "", otherwise: "" };
  if (type === "each") return { id, type, agent, title: "", list: listsOf(draft.steps).at(-1)?.label ?? "", channel: "email", subject: "", message: "", max: 10, capture: "", next: "" };
  if (type === "vendor") return { id, type, agent, title: "", category: "", service: "", area: "", strategy: "best", security: false, allDay: false, workOrder: true, capture: uniqueLabel("Vendor", picksOf(draft.steps).map((p) => p.label)), next: "", otherwise: "" };
  if (type === "decide")
    return {
      id,
      type,
      agent,
      title: "",
      question: "",
      routes: [
        { label: "", when: "", next: "" },
        { label: "", when: "", next: "" },
      ],
      capture: "Decision",
    };
  if (POWER_STEPS[type]) return blankPowerStep(type, { id, agent });
  return { id, type: "end", status: "completed", summary: "" };
}

/** How a saved process starts, as its line in the list says it. */
function listTrigger(t) {
  if (t.type === "clock") return `${isClockEvery(t) ? `every ${minutesWords(t.every)}` : `at ${t.at}`}${t.armed === true ? "" : " · off"}`;
  if (t.type === "event") {
    const p = presetOf(t);
    return `${p ? `${p.label.charAt(0).toLowerCase()}${p.label.slice(1)}` : "when something happens"}${t.armed === true ? "" : " · off"}`;
  }
  if (t.type === "request") return "when a guest asks";
  if (t.type === "signal") return "on a signal";
  if (t.type === "d365") return "from Dynamics 365";
  if (t.type === "record") return `on Dynamics 365 records${t.record?.armed ? " · armed" : ""}`;
  return "run manually";
}

/** "Vendor", else "Vendor 2", "Vendor 3"… (labels later steps reach by name must differ). */
function uniqueLabel(base, used) {
  const taken = new Set(used.map((l) => l.toLowerCase()));
  if (!taken.has(base.toLowerCase())) return base;
  let n = 2;
  while (taken.has(`${base} ${n}`.toLowerCase())) n++;
  return `${base} ${n}`;
}

/** The steps a new step of this type brings: one, or a parallel step with its first two branches. */
function newSteps(type, draft, data) {
  if (!FLOW_TYPES[type]) return [blankStep(type, draft, data)];
  const taken = [];
  const newId = () => {
    const id = newStepId([...draft.steps, ...taken.map((x) => ({ id: x }))]);
    taken.push(id);
    return id;
  };
  return blankFlowStep(type, { id: newId(), lead: draft.leadAgent, newId });
}

function blankScenario(data) {
  const draft = { id: null, name: "New scenario", description: "", leadAgent: "concierge", trigger: { type: "manual", at: null }, subject: { type: "guest", guestId: null }, steps: [] };
  const call = blankStep("call", draft, data);
  draft.steps.push(call);
  const end = blankStep("end", draft, data);
  draft.steps.push(end);
  call.outcomes = call.outcomes.map((o) => ({ ...o, next: end.id }));
  return draft;
}

/**
 * A new process that starts when an event happens ("Use it in a process" on Integration Hub › Events hands over
 * { trigger }: the event type, or a list of them, or an event trigger): the event as its trigger, off until someone
 * switches it on, and an AI agent's job that deals with what happened. Null when nothing usable was handed over.
 */
function eventScenario(data, handed, events) {
  const given = handed?.trigger;
  const listOf = (v) => (Array.isArray(v) ? v : v ? [v] : []);
  const raw = typeof given === "string" || Array.isArray(given) ? listOf(given) : given?.events ? listOf(given.events) : given?.type && given.type !== "event" ? [given.type] : [];
  const types = [...new Set(raw.map((t) => String(t ?? "").trim()).filter((t) => t !== "*" && isEventType(t)))].slice(0, 20);
  if (!types.length) return null;
  const where = (Array.isArray(given?.where) ? given.where : []).filter((c) => c?.field && c?.op).map((c) => ({ field: String(c.field), op: String(c.op), value: String(c.value ?? "") }));
  const perHour = Number(given?.perHour);
  const trigger = { type: "event", at: null, events: types, where, perHour: Number.isInteger(perHour) && perHour >= 1 && perHour <= 120 ? perHour : 20, armed: false };
  const known = events?.find((e) => e.type === types[0]) ?? null;
  const title = String(handed.title ?? known?.title ?? "").trim();
  const preset = presetOf(trigger);
  const name = preset?.label ?? (title ? `When ${title.charAt(0).toLowerCase()}${title.slice(1)}` : `When ${types[0]} happens`);
  const draft = { id: null, name: name.slice(0, 80), description: "", leadAgent: "concierge", trigger, subject: { type: "none", guestId: null }, steps: [] };
  const job = blankStep("agent", draft, data);
  draft.steps.push(job);
  const end = blankStep("end", draft, data);
  draft.steps.push(end);
  Object.assign(job, { goal: "Something happened: {event}. Look at its details, do what it needs, and say in a sentence what you did.", next: end.id });
  return draft;
}

/** Removes links to a deleted step (they then finish the scenario, or leave its branch). */
function unlink(step, id) {
  const fix = (value) => (value === id ? "" : value);
  return {
    ...step,
    ...("next" in step && { next: fix(step.next) }),
    ...("otherwise" in step && { otherwise: fix(step.otherwise) }),
    ...("noAnswer" in step && { noAnswer: fix(step.noAnswer) }),
    ...("timeout" in step && { timeout: fix(step.timeout) }),
    ...("onError" in step && { onError: fix(step.onError) || undefined }),
    ...("from" in step && { from: fix(step.from) }),
    ...(step.branches && { branches: step.branches.filter((b) => b !== id) }),
    ...(step.outcomes && { outcomes: step.outcomes.map((o) => ({ ...o, next: fix(o.next) })) }),
    ...(step.routes && { routes: step.routes.map((r) => ({ ...r, next: fix(r.next) })) }),
  };
}

/** Every route of a step rewritten by `f` (a parallel step's branches are left as they are). */
function mapRoutes(step, f) {
  return {
    ...step,
    ...("next" in step && { next: f(step.next) }),
    ...("otherwise" in step && { otherwise: f(step.otherwise) }),
    ...("noAnswer" in step && { noAnswer: f(step.noAnswer) }),
    ...("timeout" in step && { timeout: f(step.timeout) }),
    ...("onError" in step && { onError: f(step.onError) || undefined }),
    ...(step.outcomes && { outcomes: step.outcomes.map((o) => ({ ...o, next: f(o.next) })) }),
    ...(step.routes && { routes: step.routes.map((r) => ({ ...r, next: f(r.next) })) }),
  };
}

/**
 * The steps without the one deleted. Deleting a side-by-side step keeps its work: what led to it goes to its first
 * branch, each branch then leads to the next one, and the last to the step after the join.
 */
function removeStep(steps, id) {
  const gone = steps.find((s) => s.id === id);
  const rest = steps.filter((s) => s.id !== id);
  if (gone?.type !== "parallel" || !gone.branches?.length) return rest.map((s) => unlink(s, id));
  const byId = new Map(rest.map((s) => [s.id, s]));
  const starts = gone.branches.filter((b) => byId.has(b));
  const member = new Map();
  starts.forEach((start, i) => {
    const stack = [start];
    while (stack.length) {
      const sid = stack.pop();
      if (!sid || sid === JOIN || member.has(sid) || !byId.has(sid)) continue;
      member.set(sid, i);
      const s = byId.get(sid);
      if (s.type !== "end") stack.push(...routesOut(s));
    }
  });
  const after = gone.next ?? "";
  const first = starts[0] ?? after;
  return rest.map((s) => {
    const i = member.get(s.id);
    const onward = i == null ? null : (starts[i + 1] ?? after);
    const relinked = mapRoutes(s, (v) => (v === id ? first : onward != null && v === JOIN ? onward : v));
    return { ...relinked, ...("from" in s && { from: s.from === id ? "" : s.from }), ...(s.branches && { branches: s.branches.filter((b) => b !== id) }) };
  });
}

function useNames(data, team) {
  return useMemo(() => {
    const contacts = Object.fromEntries(data.contacts.map((c) => [c.key, c]));
    const vendorPeople = Object.fromEntries((data.vendorPeople ?? []).map((p) => [p.key, p]));
    const agentName = (key) => agentOf(team, key)?.name ?? key;
    const personName = (key) => {
      const k = String(key ?? "");
      if (k === "guest") return "the guest";
      if (k === "record") return "the record's contact";
      if (k.startsWith("pick:")) return `the chosen ${k.slice(5)}`;
      if (k.startsWith("vcon:")) return vendorPeople[k] ? `${vendorPeople[k].name} (${vendorPeople[k].organisation})` : "a vendor's contact";
      if (k.startsWith("vendor:")) return "a vendor's primary contact";
      if (k.startsWith("client:") || k.startsWith("rep:")) return "a client's representative";
      return contacts[k]?.name ?? "(removed contact)";
    };
    return { contacts, agentName, personName, scenarios: data.scenarios ?? [] };
  }, [data.contacts, data.vendorPeople, data.scenarios, team]);
}

function stepShort(step, names) {
  if (FLOW_TYPES[step.type]) return flowShort(step, names.scenarios);
  if (POWER_STEPS[step.type]) return powerShort(step);
  if (step.type === "call") return step.title || `Call ${names.personName(step.contact)}`;
  if (step.type === "email") return `Email ${names.personName(step.to)}`;
  if (step.type === "whatsapp") return `WhatsApp ${names.personName(step.to)}`;
  if (step.type === "sms") return `SMS ${names.personName(step.to)}`;
  if (step.type === "approval") return step.title || "Approval";
  if (step.type === "task") return step.title || "Agent task";
  if (step.type === "d365") return step.title || "Dynamics 365 task";
  if (step.type === "partner") return step.title || "Ask a partner's agent";
  if (step.type === "human") return step.title || "A person's task";
  if (step.type === "data") return step.title || step.question || "Check the data";
  if (step.type === "record") return step.title || "Update QNBN's records";
  if (step.type === "crm") return step.title || `Find ${step.capture || "records"} in Dynamics 365`;
  if (step.type === "each") return step.title || `For each of ${step.list || "the records"}`;
  if (step.type === "vendor") return step.title || `Choose ${step.category || step.service || "a vendor"}`;
  if (step.type === "decide") return step.title || "AI decision";
  if (step.type === "condition") return step.title || (step.operator === "expression" ? `If ${String(step.value ?? "").trim().replace(/^=\s*/, "") || "…"}` : `If ${step.field} ${OPERATORS.find((o) => o.value === step.operator)?.label ?? step.operator}${["is_empty", "not_empty"].includes(step.operator) ? "" : ` ${step.value}`}`);
  return step.summary || (step.status === "needs_attention" ? "Hand over to a person" : "Finish");
}

const JOIN_COLOR = "oklch(from var(--accent) 0.557 0.026 h)";

/** A step's routes as rows of the flow map and the canvas, with its "If this step fails" route (dashed, warning) last. */
function branchesOf(step) {
  const rows = routeRows(step);
  return step.onError && !NO_FAILURE_ROUTE.has(step.type) ? [...rows, { label: "If it fails", target: step.onError, color: "var(--warn)", dashed: true, failure: true }] : rows;
}

function routeRows(step) {
  if (step.type === "call") return [...step.outcomes.map((o, i) => ({ label: o.label || "(no label)", target: o.next, color: EDGE_COLORS[i % EDGE_COLORS.length] })), ...(step.noAnswer ? [{ label: "No answer", target: step.noAnswer, color: "oklch(from var(--accent) 0.725 0.034 h)", dashed: true }] : [])];
  // Side by side: one row per branch; "Then" leaves from the join (afterJoin), when every (or the first) branch is done.
  if (step.type === "parallel")
    return [
      ...(step.branches ?? []).map((b, i) => ({ label: `Branch ${i + 1}`, target: b, color: EDGE_COLORS[i % EDGE_COLORS.length] })),
      { label: step.join === "any" ? "First one done" : "All done", target: step.next, color: JOIN_COLOR, afterJoin: true },
    ];
  if (step.type === "wait")
    return [
      { label: step.for === "time" ? `After ${duration(step.minutes) || "the wait"}` : step.for === "reply" ? "Reply came" : "It is true", target: step.next, color: "var(--ok)" },
      ...(step.for !== "time" && step.timeout ? [{ label: "Timed out", target: step.timeout, color: "var(--bad)", dashed: true }] : []),
    ];
  if (step.type === "subprocess" || step.type === "d365record") return [{ label: "Then", target: step.next, color: "#475569" }, ...(step.otherwise ? [{ label: step.type === "subprocess" ? "Did not complete" : "Could not write", target: step.otherwise, color: "var(--bad)", dashed: true }] : [])];
  if (step.type === "action" || step.type === "agent") return [{ label: "Then", target: step.next, color: "#475569" }, ...(step.otherwise ? [{ label: step.type === "action" ? "Didn't succeed" : "Couldn't finish", target: step.otherwise, color: "var(--bad)", dashed: true }] : [])];
  if (["email", "whatsapp", "sms", "task", "d365", "partner", "record", "each", "set"].includes(step.type) || (step.type === "data" && !step.verify)) return [{ label: "Then", target: step.next, color: "#475569" }];
  if (step.type === "crm")
    return [
      { label: "Found", target: step.next, color: "var(--ok)" },
      { label: "None found", target: step.otherwise, color: "oklch(from var(--accent) 0.725 0.034 h)", dashed: true },
    ];
  if (step.type === "vendor")
    return [
      { label: "Chosen", target: step.next, color: "var(--ok)" },
      { label: "None available", target: step.otherwise, color: "var(--bad)" },
    ];
  if (step.type === "decide") return (step.routes ?? []).map((r, i) => ({ label: r.label || "(no label)", target: r.next, color: EDGE_COLORS[i % EDGE_COLORS.length] }));
  if (step.type === "data")
    return [
      { label: "PASS", target: step.next, color: "var(--ok)" },
      { label: "FAIL", target: step.otherwise, color: "var(--bad)" },
    ];
  if (step.type === "human")
    return [
      { label: "Done", target: step.next, color: "var(--ok)" },
      { label: "Not done", target: step.otherwise, color: "var(--bad)" },
    ];
  if (step.type === "approval")
    return [
      { label: "Approved", target: step.next, color: "var(--ok)" },
      { label: "Declined", target: step.otherwise, color: "var(--bad)" },
    ];
  if (step.type === "condition")
    return [
      { label: "Yes", target: step.next, color: "var(--ok)" },
      { label: "No", target: step.otherwise, color: "var(--bad)" },
    ];
  return [];
}

// ---------- visual flow ----------
function FlowMap({ steps, names, openId, onOpen }) {
  const W = 206;
  const HEAD = 40;
  const ROW = 15;
  const GAP = 18;
  const X = 10;
  let y = 8;
  const nodes = steps.map((step, i) => {
    const branches = branchesOf(step);
    const h = HEAD + branches.length * ROW + (branches.length ? 6 : 0);
    const node = { step, i, y, h, branches };
    y += h + GAP;
    return node;
  });
  const finishY = y;
  const index = new Map(nodes.map((n) => [n.step.id, n]));
  // A branch's route to "join" goes on where its parallel step's "Then" goes.
  const owners = branchOwners(steps);
  const resolve = (n, b) => (b.target === JOIN ? (steps.find((s) => s.id === owners.get(n.step.id))?.next ?? "") : b.target);
  const edges = nodes.flatMap((n) =>
    n.branches.map((b, k) => {
      const to = resolve(n, b);
      const target = to ? index.get(to) : null;
      const sy = n.y + HEAD + k * ROW + 4;
      const ey = target ? target.y + 18 : finishY + 14;
      return { ...b, sy, ey, from: n.i, dashed: b.dashed || b.target === JOIN };
    }),
  );
  // Each connector gets a lane to the right so vertical runs do not overlap.
  const lanes = [];
  for (const e of [...edges].sort((a, b) => Math.abs(a.ey - a.sy) - Math.abs(b.ey - b.sy))) {
    const lo = Math.min(e.sy, e.ey) - 3;
    const hi = Math.max(e.sy, e.ey) + 3;
    let lane = lanes.findIndex((used) => used.every(([a, b]) => hi < a || lo > b));
    if (lane < 0) lane = lanes.push([]) - 1;
    lanes[lane].push([lo, hi]);
    e.x = X + W + 14 + lane * 11;
  }
  const width = X + W + 24 + lanes.length * 11;
  const height = finishY + 34;
  const clip = (text, n) => (text.length > n ? `${text.slice(0, n - 1)}…` : text);
  return (
    <svg className="dz-map" viewBox={`0 0 ${width} ${height}`} width={width} height={height} role="img" aria-label="Scenario flow" data-raw>
      <defs>
        <marker id="dz-arrow" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto">
          <path d="M0,0 L8,4 L0,8 z" fill="#64748b" />
        </marker>
      </defs>
      {edges.map((e, i) => (
        <path key={i} d={`M${X + W},${e.sy} H${e.x} V${e.ey} H${X + W + 2}`} fill="none" stroke={e.color} strokeWidth="1.6" strokeDasharray={e.dashed ? "4 3" : undefined} markerEnd="url(#dz-arrow)" opacity="0.9" />
      ))}
      {nodes.map(({ step, i, y: ny, h, branches }) => {
        const type = TYPE[step.type];
        return (
          <g key={step.id} className={`dz-node tone-${type.tone}${openId === step.id ? " is-open" : ""}`} onClick={() => onOpen(step.id)} role="button" tabIndex={0} aria-label={`Step ${i + 1}: ${type.label}, ${stepShort(step, names)}`} onKeyDown={(ev) => (ev.key === "Enter" || ev.key === " ") && (ev.preventDefault(), onOpen(step.id))}>
            <rect x={X} y={ny} width={W} height={h} rx="10" className="dz-node-box" />
            <rect x={X} y={ny} width="5" height={h} rx="2" className="dz-node-bar" />
            <text x={X + 14} y={ny + 14} className="dz-node-kicker">
              {i === 0 ? "START · " : ""}
              {i + 1} · {type.label}
              {step.agent ? ` · ${names.agentName(step.agent)}` : ""}
              {step.sla ? ` · SLA ${duration(step.sla.minutes)}` : ""}
            </text>
            <text x={X + 14} y={ny + 29} className="dz-node-title">
              {clip(stepShort(step, names), 30)}
            </text>
            {branches.map((b, k) => (
              <g key={k}>
                <circle cx={X + 17} cy={ny + HEAD + k * ROW + 1} r="3.2" fill={b.color} />
                <text x={X + 25} y={ny + HEAD + k * ROW + 5} className="dz-node-branch">
                  {clip(b.label, 17)} → {b.target === JOIN ? "join" : b.target ? `${(index.get(b.target)?.i ?? -1) + 1}` : "finish"}
                </text>
              </g>
            ))}
          </g>
        );
      })}
      <g className="dz-finish">
        <rect x={X + 48} y={finishY} width={W - 96} height="26" rx="13" />
        <text x={X + W / 2} y={finishY + 17} textAnchor="middle">
          Finish
        </text>
      </g>
    </svg>
  );
}

// ---------- workflow canvas: the whole process as a graph, edited in place ----------
const NODE_W = 236;
// Node rows are fixed-height in CSS so each outcome's connector leaves from its own row.
const NODE_HEAD = 82;
const BRANCH_ROW = 18;
const GAP_X = 96;
const GAP_Y = 28;
const PAD = 36;
const JOIN_W = 148;
const JOIN_H = 44;

/** The rows a node shows on the canvas: a parallel step's "Then" leaves from its join, not from the step. */
const rowsOf = (step) => branchesOf(step).filter((b) => !b.afterJoin);

/**
 * The process as columns: each step one column after the step that leads to it. A parallel step's branches sit side by
 * side in the same columns, and its join (a node of its own) comes after the longest branch, so the work after the
 * join starts once every branch has reached it.
 */
function canvasLayout(steps) {
  const byId = new Map(steps.map((s) => [s.id, s]));
  const owners = branchOwners(steps);
  const joinOf = (pid) => `join:${pid}`;
  // Every step's routes as node ids (a route to "join" goes to its parallel step's join node).
  const outs = (id) => {
    if (id.startsWith("join:")) {
      const p = byId.get(id.slice(5));
      return p?.next && byId.has(p.next) ? [p.next] : [];
    }
    const s = byId.get(id);
    return rowsOf(s)
      .map((b) => (b.target === JOIN ? (owners.has(s.id) ? joinOf(owners.get(s.id)) : null) : b.target))
      .filter((t) => t && (t.startsWith("join:") || byId.has(t)));
  };
  const preds = new Map();
  for (const s of steps) for (const t of outs(s.id)) if (t.startsWith("join:")) preds.set(t, [...(preds.get(t) ?? []), s.id]);
  const col = new Map();
  const order = [];
  const queue = [];
  const arrived = new Map();
  const place = (id, c) => {
    col.set(id, c);
    queue.push(id);
  };
  const reach = (from, to) => {
    if (col.has(to)) return;
    if (!to.startsWith("join:")) return place(to, col.get(from) + 1);
    // A join waits for every branch that reaches it, then sits after the deepest.
    arrived.set(to, (arrived.get(to) ?? 0) + 1);
    if (arrived.get(to) >= (preds.get(to)?.length ?? 1)) place(to, Math.max(...preds.get(to).filter((p) => col.has(p)).map((p) => col.get(p))) + 1);
  };
  const drain = () => {
    while (queue.length) {
      const id = queue.shift();
      order.push(id);
      for (const t of outs(id)) reach(id, t);
    }
  };
  if (steps[0]) place(steps[0].id, 0);
  drain();
  // A join a branch does not reach yet (being built) sits after the branches that do.
  for (const [j, from] of preds) {
    if (col.has(j)) continue;
    const seen = from.filter((p) => col.has(p));
    if (!seen.length) continue;
    place(j, Math.max(...seen.map((p) => col.get(p))) + 1);
    drain();
  }
  const deepest = Math.max(0, ...col.values());
  for (const s of steps)
    if (!col.has(s.id)) {
      col.set(s.id, deepest + 1);
      order.push(s.id);
    }
  const columns = [];
  for (const id of order) (columns[col.get(id)] ??= []).push(id);
  const heightOf = (id) => (id.startsWith("join:") ? JOIN_H : NODE_HEAD + rowsOf(byId.get(id)).length * BRANCH_ROW + 10);
  const heights = columns.map((list = []) => list.reduce((h, id) => h + heightOf(id), 0) + Math.max(0, list.length - 1) * GAP_Y);
  const tallest = Math.max(140, ...heights);
  const nodes = new Map();
  const joins = new Map();
  columns.forEach((list = [], c) => {
    let y = PAD + (tallest - heights[c]) / 2;
    for (const id of list) {
      const x = PAD + c * (NODE_W + GAP_X);
      if (id.startsWith("join:")) {
        const p = byId.get(id.slice(5));
        joins.set(id, { id, parallel: p, x: x + (NODE_W - JOIN_W) / 2, y, w: JOIN_W, h: JOIN_H, col: c });
      } else nodes.set(id, { step: byId.get(id), x, y, h: heightOf(id), col: c, index: steps.indexOf(byId.get(id)) });
      y += heightOf(id) + GAP_Y;
    }
  });
  const finish = { x: PAD + columns.length * (NODE_W + GAP_X), y: PAD + tallest / 2 - 20, w: 120, h: 40, col: columns.length };
  const edges = [];
  const curve = (key, sx, sy, t, tcol, scol, color, dashed) => {
    const tx = t ? t.x : finish.x;
    const ty = t ? t.y + (t.w ? t.h / 2 : 26) : finish.y + finish.h / 2;
    const forward = (t ? tcol : finish.col) > scol;
    const d = forward ? `M${sx},${sy} C${sx + 48},${sy} ${tx - 48},${ty} ${tx},${ty}` : `M${sx},${sy} C${sx + 90},${sy - 130} ${tx - 90},${ty - 130} ${tx},${ty}`;
    edges.push({ key, d, color, dashed: dashed || !forward });
  };
  for (const n of nodes.values())
    rowsOf(n.step).forEach((b, k) => {
      const to = b.target === JOIN ? joins.get(joinOf(owners.get(n.step.id))) : b.target ? nodes.get(b.target) : null;
      curve(`${n.step.id}-${k}`, n.x + NODE_W, n.y + NODE_HEAD + k * BRANCH_ROW + 9, to, to?.col, n.col, b.color, b.dashed);
    });
  for (const j of joins.values()) {
    const t = j.parallel?.next ? nodes.get(j.parallel.next) : null;
    curve(`${j.id}-then`, j.x + j.w, j.y + j.h / 2, t, t?.col, j.col, JOIN_COLOR, false);
  }
  return { nodes: [...nodes.values()], joins: [...joins.values()], edges, finish, width: finish.x + finish.w + PAD, height: tallest + PAD * 2 };
}

function CanvasNode({ n, names, team, selected, onSelect, problems }) {
  const { step } = n;
  const type = TYPE[step.type];
  const Icon = type.icon;
  const agent = step.agent ? agentOf(team, step.agent) : null;
  const to = step.type === "call" ? step.contact : step.to;
  return (
    <button type="button" className={`fc-node is-${step.type}${selected ? " is-selected" : ""}${problems.length ? " has-problems" : ""}`} style={{ left: n.x, top: n.y, width: NODE_W, height: n.h }} onClick={() => onSelect(step.id)} data-step={step.id} aria-label={`Step ${n.index + 1}: ${type.label}, ${stepShort(step, names)}${problems.length ? `. ${problems.length} to fix` : ""}`}>
      <span className="fc-node-head">
        <Icon size={13} aria-hidden="true" /> {n.index === 0 && <em>Start</em>}{" "}
        <span className="fc-node-kind">
          {n.index + 1} · {type.label}
        </span>
        {step.sla && (
          <span className="fc-sla" title={`Time limit: ${duration(step.sla.minutes)}; then ${step.sla.escalateTo ? (names.contacts[step.sla.escalateTo]?.name ?? names.agentName(step.sla.escalateTo)) : "someone"} is told`}>
            <AlarmClock size={11} aria-hidden="true" /> {duration(step.sla.minutes)}
          </span>
        )}
        {problems.length > 0 && (
          <span className="fc-warn" title={problems.join("\n")} aria-hidden="true">
            !
          </span>
        )}
      </span>
      <strong className="fc-node-title" data-raw>
        {stepShort(step, names)}
      </strong>
      <span className="fc-node-agent" data-raw>
        {agent ? (
          <>
            <span className="fc-avatar">
              <Avatar look={agentLook(agent)} />
            </span>
            {agent.name}
            {to ? ` → ${names.personName(to)}` : ""}
          </>
        ) : step.type === "end" ? (
          step.status === "needs_attention" ? "Hands over to a person" : "Completes the mission"
        ) : null}
      </span>
      {rowsOf(step).map((b, k) => (
        <span key={k} className="fc-branch">
          <i style={{ background: b.color }} aria-hidden="true" />
          {b.label}
          {b.target === JOIN ? " → join" : ""}
        </span>
      ))}
    </button>
  );
}

/** The canvas's "Add a step": one button that opens every kind of step, the flow and records ones explained. */
function AddStepMenu({ disabled, after, onAdd }) {
  const [open, setOpen] = useState(false);
  const box = useRef(null);
  useEffect(() => {
    if (!open) return undefined;
    const away = (e) => !box.current?.contains(e.target) && setOpen(false);
    document.addEventListener("mousedown", away);
    requestAnimationFrame(() => box.current?.querySelector(".fc-add-item")?.focus());
    return () => document.removeEventListener("mousedown", away);
  }, [open]);
  return (
    <div className="fc-add-menu" ref={box} onKeyDown={(e) => e.key === "Escape" && open && (e.stopPropagation(), setOpen(false))}>
      <button type="button" className="btn-small" disabled={disabled} aria-haspopup="true" aria-expanded={open} onClick={() => setOpen(!open)}>
        <Plus size={13} aria-hidden="true" /> Add a step{after ? ` after ${after}` : ""} <ChevronDown size={13} aria-hidden="true" />
      </button>
      {open && (
        <div className="fc-add-pop" role="menu" aria-label="Add a step">
          {ADD_GROUPS.map((g) => (
            <div key={g.label} className="fc-add-group" role="group" aria-label={g.label}>
              <span className="fc-add-label">{g.label === "Add a step" ? "What the agents and people do" : g.label}</span>
              <div className={`fc-add-grid${g.types[0]?.[1].flow || g.types[0]?.[1].power ? " is-flow" : ""}`}>
                {g.types.map(([type, { label, icon: Icon, tone }]) => (
                  <button
                    key={type}
                    type="button"
                    role="menuitem"
                    className={`fc-add-item tone-${tone}`}
                    title={HINTS[type]}
                    onClick={() => {
                      setOpen(false);
                      onAdd(type);
                    }}
                  >
                    <Icon size={14} aria-hidden="true" />
                    <span>
                      <strong>{label}</strong>
                      {HINTS[type] && <small>{HINTS[type]}</small>}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function FlowCanvas({ draft, names, team, selectedId, onSelect, onAdd, onDelete, renderForm }) {
  const layout = useMemo(() => canvasLayout(draft.steps), [draft.steps]);
  const wrap = useRef(null);
  const [zoom, setZoom] = useState(1);
  const selected = draft.steps.find((s) => s.id === selectedId) ?? null;
  const selectedIndex = selected ? draft.steps.indexOf(selected) : -1;
  const fit = useCallback(() => {
    const el = wrap.current;
    if (!el) return;
    setZoom(Math.max(0.72, Math.min(1, (el.clientWidth - 24) / layout.width, (el.clientHeight - 24) / layout.height)));
  }, [layout.width, layout.height]);
  useEffect(() => {
    fit();
  }, [fit]);
  useEffect(() => {
    wrap.current?.querySelector(".fc-node.is-selected")?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [selectedId]);
  const SelectedIcon = selected ? TYPE[selected.type].icon : null;
  const insertsAfter = selected && "next" in selected;
  // Keyboard: the arrows move between steps in their order, Escape closes the step's settings.
  const onKeyDown = (e) => {
    if (e.key === "Escape" && selected) {
      e.preventDefault();
      onSelect(null);
      return;
    }
    if (!["ArrowRight", "ArrowLeft", "ArrowDown", "ArrowUp"].includes(e.key) || !e.target.closest?.(".fc-node")) return;
    e.preventDefault();
    const at = draft.steps.findIndex((s) => s.id === e.target.getAttribute("data-step"));
    const next = draft.steps[Math.max(0, Math.min(draft.steps.length - 1, at + (["ArrowRight", "ArrowDown"].includes(e.key) ? 1 : -1)))];
    if (!next) return;
    onSelect(next.id);
    requestAnimationFrame(() => wrap.current?.querySelector(`[data-step="${next.id}"]`)?.focus());
  };
  return (
    <div className="fc">
      <div className="fc-toolbar">
        <span className="fc-hint">{insertsAfter ? `New steps go after step ${selectedIndex + 1}` : "Click a step to edit it; select a step to insert after it. Arrow keys move between steps."}</span>
        <div className="fc-zoom">
          <button type="button" className="icon-link" title="Zoom out" aria-label="Zoom out" onClick={() => setZoom((z) => Math.max(0.4, Math.round((z - 0.1) * 10) / 10))}>
            <ZoomOut size={15} aria-hidden="true" />
          </button>
          <span>{Math.round(zoom * 100)}%</span>
          <button type="button" className="icon-link" title="Zoom in" aria-label="Zoom in" onClick={() => setZoom((z) => Math.min(1.6, Math.round((z + 0.1) * 10) / 10))}>
            <ZoomIn size={15} aria-hidden="true" />
          </button>
          <button type="button" className="icon-link" title="Fit to the screen" aria-label="Fit to the screen" onClick={fit}>
            <Maximize2 size={15} aria-hidden="true" />
          </button>
        </div>
        <AddStepMenu disabled={draft.steps.length >= MAX_STEPS} after={insertsAfter ? selectedIndex + 1 : null} onAdd={(type) => onAdd(type, insertsAfter ? selected.id : null)} />
      </div>
      <div className={`fc-body${selected ? " has-drawer" : ""}`} onKeyDown={onKeyDown}>
      <div className="fc-wrap" ref={wrap}>
        <div className="fc-sizer" style={{ width: layout.width * zoom, height: layout.height * zoom }}>
          <div className="fc-stage" style={{ width: layout.width, height: layout.height, transform: `scale(${zoom})` }}>
            <svg className="fc-edges" width={layout.width} height={layout.height} aria-hidden="true">
              <defs>
                <marker id="fc-arrow" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto">
                  <path d="M0,0 L8,4 L0,8 z" fill="#64748b" />
                </marker>
              </defs>
              {layout.edges.map((e) => (
                <path key={e.key} d={e.d} stroke={e.color} strokeDasharray={e.dashed ? "5 4" : undefined} markerEnd="url(#fc-arrow)" />
              ))}
            </svg>
            {layout.nodes.map((n) => (
              <CanvasNode key={n.step.id} n={n} names={names} team={team} selected={n.step.id === selectedId} onSelect={onSelect} problems={flowProblems(n.step, draft.steps)} />
            ))}
            {layout.joins.map((j) => (
              <button key={j.id} type="button" className={`fc-join${j.parallel?.id === selectedId ? " is-selected" : ""}`} style={{ left: j.x, top: j.y, width: j.w, height: j.h }} onClick={() => onSelect(j.parallel.id)} title="The branches join here: open the side-by-side step" aria-label={`Join of step ${draft.steps.indexOf(j.parallel) + 1}: ${j.parallel?.join === "any" ? "carries on when the first branch is done" : "carries on when every branch is done"}`}>
                <JoinIcon size={14} aria-hidden="true" /> {j.parallel?.join === "any" ? "First one done" : "All done"}
              </button>
            ))}
            <div className="fc-finish" style={{ left: layout.finish.x, top: layout.finish.y, width: layout.finish.w, height: layout.finish.h }}>
              <Flag size={14} aria-hidden="true" /> Finish
            </div>
          </div>
        </div>
      </div>
      {selected && (
        <aside className="fc-drawer" aria-label="Step settings">
          <header className="fc-drawer-head">
            <span className={`dz-step-icon tone-${TYPE[selected.type].tone}`}>
              <SelectedIcon size={15} aria-hidden="true" />
            </span>
            <div>
              <small>
                Step {selectedIndex + 1}
                {selectedIndex === 0 ? " · start" : ""}
              </small>
              <strong>{TYPE[selected.type].label}</strong>
            </div>
            <button type="button" className="icon-link" title="Delete step" aria-label="Delete step" disabled={draft.steps.length <= 1} onClick={() => onDelete(selected.id)}>
              <Trash size={15} aria-hidden="true" />
            </button>
            <button type="button" className="icon-link" title="Close (Esc)" aria-label="Close the step's settings" onClick={() => onSelect(null)}>
              <X size={16} aria-hidden="true" />
            </button>
          </header>
          <div className="fc-drawer-body">{renderForm(selected)}</div>
        </aside>
      )}
      </div>
    </div>
  );
}

// ---------- step editors ----------
/** Where a route goes: a step, the end, or (for a step in a side-by-side branch) the join with the other branches. */
function NextSelect({ value, onChange, steps, self, names, finishLabel = "Finish the scenario" }) {
  const inBranch = useMemo(() => value === JOIN || (steps.some((s) => s.type === "parallel") && branchOwners(steps).has(self)), [steps, self, value]);
  const options = [{ value: "", label: finishLabel }, ...(inBranch ? [{ value: JOIN, label: "Join the other branches (ends this branch)" }] : []), ...steps.filter((s) => s.id !== self).map((s) => ({ value: s.id, label: `${steps.indexOf(s) + 1} · ${TYPE[s.type].label}: ${stepShort(s, names)}` }))];
  return <Select value={value} onChange={onChange} options={options} />;
}

function CallForm({ step, set, draft, data, names, agentOptions, peopleOptions }) {
  const [captureText, setCaptureText] = useState("");
  const contactName = names.personName(step.contact);
  const addCapture = () => {
    const label = captureText.trim();
    if (!label || step.capture.includes(label) || step.capture.length >= 6) return;
    set({ capture: [...step.capture, label] });
    setCaptureText("");
  };
  // Only someone from the contacts can be brought into the call (server/designer.js checks the same).
  const partnerOptions = peopleOptions.filter((o) => !o.value.includes(":") && !["guest", "record"].includes(o.value) && o.value !== step.contact);
  return (
    <div className="dz-form">
      <div className="dz-row">
        <Field label="Agent who calls">
          <Select value={step.agent} onChange={(agent) => set({ agent })} options={agentOptions} />
        </Field>
        <Field label="Who they call" hint={names.contacts[step.contact]?.answer === "phone" ? `Rings ${names.contacts[step.contact].phone || "their phone"} for real, even in rehearsals (set in Contacts).` : undefined}>
          <Select value={step.contact} onChange={(contact) => set({ contact })} options={peopleOptions} />
        </Field>
      </div>
      <Field label="Step name" hint="Shown in the mission relay. Optional.">
        <TextInput value={step.title} onChange={(title) => set({ title })} placeholder={`Call ${contactName}`} maxLength={80} />
      </Field>
      <Field label="Goal of the call" wide>
        <TextArea value={step.goal} onChange={(goal) => set({ goal })} placeholder="What the agent must find out or agree, e.g. Find out whether the airport has located {guest}'s suitcase." maxLength={400} rows={2} />
      </Field>
      <Field label="What the agent knows" hint="One fact per line. Earlier call results are added automatically." wide>
        <TextArea value={step.facts} onChange={(facts) => set({ facts })} placeholder={"e.g. The guest's flight QR 017 landed at 09:40.\nThe booking includes airport pickup."} maxLength={1500} rows={3} />
      </Field>
      <Field label="How to run the call" hint="Optional steps for the agent, one per line." wide>
        <TextArea value={step.script} onChange={(script) => set({ script })} placeholder="e.g. Give the guest's name and the reason for the call in one turn, then ask your question." maxLength={800} rows={2} />
      </Field>

      <div className="dz-block">
        <div className="dz-block-head">
          <GitBranch size={14} aria-hidden="true" /> If this happens, then…
          <small>The agent records one outcome; each outcome leads to a step.</small>
        </div>
        {step.outcomes.map((o, i) => (
          <div key={i} className="dz-outcome">
            <i className="dz-dot" style={{ background: EDGE_COLORS[i % EDGE_COLORS.length] }} aria-hidden="true" />
            <TextInput value={o.label} onChange={(label) => set({ outcomes: step.outcomes.map((x, j) => (j === i ? { ...x, label } : x)) })} placeholder="Outcome, e.g. Bag found" maxLength={60} aria-label={`Outcome ${i + 1}`} />
            <span className="dz-then">then</span>
            <NextSelect value={o.next} onChange={(next) => set({ outcomes: step.outcomes.map((x, j) => (j === i ? { ...x, next } : x)) })} steps={draft.steps} self={step.id} names={names} />
            <button type="button" className="icon-link" title="Remove outcome" disabled={step.outcomes.length <= 1} onClick={() => set({ outcomes: step.outcomes.filter((_, j) => j !== i) })}>
              <Trash size={14} aria-hidden="true" />
            </button>
          </div>
        ))}
        <div className="dz-outcome">
          <i className="dz-dot dz-dot-dashed" aria-hidden="true" />
          <span className="dz-fixed">No answer or no outcome</span>
          <span className="dz-then">then</span>
          <NextSelect value={step.noAnswer} onChange={(noAnswer) => set({ noAnswer })} steps={draft.steps} self={step.id} names={names} finishLabel="Stop: needs a person (retry)" />
          <span className="dz-spacer" />
        </div>
        {step.outcomes.length < 6 && (
          <button type="button" className="link-button" onClick={() => set({ outcomes: [...step.outcomes, { label: "", next: "" }] })}>
            <Plus size={13} aria-hidden="true" /> Add outcome
          </button>
        )}
      </div>

      <div className="dz-block">
        <div className="dz-block-head">
          <ListChecks size={14} aria-hidden="true" /> Information to capture
          <small>The agent records these; use them later as {"{Label}"}.</small>
        </div>
        <div className="dz-chips">
          {step.capture.map((label) => (
            <span key={label} className="dz-chip">
              {label}
              <button type="button" aria-label={`Remove ${label}`} onClick={() => set({ capture: step.capture.filter((c) => c !== label) })}>
                ×
              </button>
            </span>
          ))}
          {step.capture.length < 6 && (
            <input
              className="dz-chip-input"
              value={captureText}
              maxLength={40}
              placeholder="e.g. Delivery time"
              onChange={(e) => setCaptureText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  addCapture();
                }
              }}
              onBlur={addCapture}
            />
          )}
        </div>
      </div>

      <div className="dz-block">
        <label className="dz-check">
          <input type="checkbox" checked={Boolean(step.partner)} onChange={(e) => set({ partner: e.target.checked ? { contact: partnerOptions[0]?.value ?? "", when: "", behaviour: "" } : null })} />
          <UserPlus size={14} aria-hidden="true" />
          <span>
            <strong>Let the agent add someone to this live call</strong>
            <small>Three-way call with Azure Communication Services add participant</small>
          </span>
        </label>
        {step.partner && (
          <div className="dz-form dz-nested">
            <div className="dz-row">
              <Field label="Person to add">
                <Select value={step.partner.contact} onChange={(contact) => set({ partner: { ...step.partner, contact } })} options={partnerOptions} />
              </Field>
              <Field label="When to add them">
                <TextInput value={step.partner.when} onChange={(when) => set({ partner: { ...step.partner, when } })} placeholder="the guest cannot find the driver" maxLength={300} />
              </Field>
            </div>
            <Field label="How they answer in rehearsals" wide>
              <TextArea value={step.partner.behaviour} onChange={(behaviour) => set({ partner: { ...step.partner, behaviour } })} placeholder="What the AI stand-in for this person says once added." maxLength={800} rows={2} />
            </Field>
          </div>
        )}
      </div>

      <Field label={`How ${contactName} answers in rehearsals`} hint="Used when AI stand-ins answer (Operations center › AI stand-ins). Real phone calls ignore it." wide>
        <TextArea value={step.behaviour} onChange={(behaviour) => set({ behaviour })} placeholder={step.contact === "guest" ? "e.g. You are tired after the flight; accept the offer." : names.contacts[step.contact]?.persona || "e.g. Confirm it was found and offer delivery by 18:00."} maxLength={800} rows={2} />
      </Field>
    </div>
  );
}

function EmailForm({ step, set, draft, names, agentOptions, peopleOptions }) {
  return (
    <div className="dz-form">
      <div className="dz-row">
        <Field label="Agent who sends it">
          <Select value={step.agent} onChange={(agent) => set({ agent })} options={agentOptions} />
        </Field>
        <Field label="To">
          <Select value={step.to} onChange={(to) => set({ to })} options={peopleOptions} />
        </Field>
      </div>
      <Field label="Subject" wide>
        <TextInput value={step.subject} onChange={(subject) => set({ subject })} placeholder="Good news: your suitcase is on its way" maxLength={120} />
      </Field>
      <Field label="Message" hint="Blank lines start new paragraphs. Sent from the organisation's mailbox (to the demo inbox unless the contact has a delivery address)." wide>
        <TextArea value={step.message} onChange={(message) => set({ message })} placeholder={"Dear {guest},\n\n…\n\n{agent}"} maxLength={1500} rows={6} />
      </Field>
      <Field label="Then">
        <NextSelect value={step.next} onChange={(next) => set({ next })} steps={draft.steps} self={step.id} names={names} />
      </Field>
    </div>
  );
}

function WhatsAppForm({ step, set, draft, names, agentOptions, peopleOptions }) {
  return (
    <div className="dz-form">
      <div className="dz-row">
        <Field label="Agent who sends it">
          <Select value={step.agent} onChange={(agent) => set({ agent })} options={agentOptions} />
        </Field>
        <Field label="To">
          <Select value={step.to} onChange={(to) => set({ to })} options={peopleOptions} />
        </Field>
      </div>
      <Field
        label="Message"
        hint="Sent from the hotel's WhatsApp number with ACS Advanced Messaging. WhatsApp delivers it if the person wrote to the hotel in the last 24 hours; otherwise it waits and goes out as soon as they do. *bold* and _italic_ work."
        wide
      >
        <TextArea value={step.message} onChange={(message) => set({ message })} placeholder={"Hello {recipient}, your chauffeur will meet you at the café by exit 4. *Black Lexus ES, plate 48213.*\n{agent}"} maxLength={1500} rows={4} />
      </Field>
      <Field label="Then">
        <NextSelect value={step.next} onChange={(next) => set({ next })} steps={draft.steps} self={step.id} names={names} />
      </Field>
    </div>
  );
}

function SmsForm({ step, set, draft, names, agentOptions, peopleOptions }) {
  return (
    <div className="dz-form">
      <div className="dz-row">
        <Field label="Agent who sends it">
          <Select value={step.agent} onChange={(agent) => set({ agent })} options={agentOptions} />
        </Field>
        <Field label="To">
          <Select value={step.to} onChange={(to) => set({ to })} options={peopleOptions} />
        </Field>
      </div>
      <Field label="Text" hint="Sent from the organisation's SMS number. A contact without a mobile number gets a preview of what would go out." wide>
        <TextArea value={step.message} onChange={(message) => set({ message })} placeholder={"{recipient}, your engineer is on the way: ETA {ETA}. {agent}"} maxLength={600} rows={3} />
      </Field>
      <Field label="Then">
        <NextSelect value={step.next} onChange={(next) => set({ next })} steps={draft.steps} self={step.id} names={names} />
      </Field>
    </div>
  );
}

function ApprovalForm({ step, set, draft, names, agentOptions }) {
  return (
    <div className="dz-form">
      <div className="dz-row">
        <Field label="Agent who asks">
          <Select value={step.agent} onChange={(agent) => set({ agent })} options={agentOptions} />
        </Field>
        <Field label="What it gates" hint="The agent's own limit for this operation applies (Access management › AI agents).">
          <Select value={step.op} onChange={(op) => set({ op })} options={APPROVAL_OPS} />
        </Field>
      </div>
      <Field label="What needs approving" wide>
        <TextInput value={step.title} onChange={(title) => set({ title })} placeholder="Emergency splicing crew and overtime" maxLength={120} />
      </Field>
      <div className="dz-row">
        <Field label="Amount (QAR)" hint={step.amountFrom ? `Empty: read from “${step.amountFrom}” when the step runs.` : "Leave empty when nothing is spent."}>
          <TextInput value={step.amount ?? ""} onChange={(amount) => set({ amount: amount === "" ? null : amount.replace(/[^\d]/g, "") })} placeholder="48000" maxLength={10} />
        </Field>
        <Field label="Who decides" hint={step.approver ? `${step.approver.name}, named by the AI Orchestrator: only they decide.` : step.amountFrom && step.amount == null ? `The amount is read from “${step.amountFrom}” when the step runs, so a person always decides.` : undefined}>
          {step.approver || (step.amountFrom && step.amount == null) ? (
            <Seg value="person" onChange={() => {}} label="Who decides" options={[{ value: "person", label: step.approver ? `${step.approver.name} signs off` : "A person always signs off" }]} />
          ) : (
            <Seg
              value={step.signOff === false ? "policy" : "person"}
              onChange={(value) => set({ signOff: value === "person" })}
              label="Who decides"
              options={[
                { value: "person", label: "A person always signs off" },
                { value: "policy", label: "The agent's policy and limit" },
              ]}
            />
          )}
        </Field>
      </div>
      <div className="dz-row">
        <Field label="When approved">
          <NextSelect value={step.next} onChange={(next) => set({ next })} steps={draft.steps} self={step.id} names={names} />
        </Field>
        <Field label="When declined">
          <NextSelect value={step.otherwise} onChange={(otherwise) => set({ otherwise })} steps={draft.steps} self={step.id} names={names} />
        </Field>
      </div>
    </div>
  );
}

function TaskForm({ step, set, draft, names, agentOptions }) {
  return (
    <div className="dz-form">
      <div className="dz-row">
        <Field label="Agent">
          <Select value={step.agent} onChange={(agent) => set({ agent })} options={agentOptions} />
        </Field>
        <Field label="Then">
          <NextSelect value={step.next} onChange={(next) => set({ next })} steps={draft.steps} self={step.id} names={names} />
        </Field>
      </div>
      <Field label="What the agent does" wide>
        <TextInput value={step.title} onChange={(title) => set({ title })} placeholder="Send an essentials kit to room {room}" maxLength={80} />
      </Field>
      <Field label="Details shown in the mission" wide>
        <TextArea value={step.detail} onChange={(detail) => set({ detail })} placeholder="Toiletries, a robe and next-day laundry within 30 minutes." maxLength={400} rows={2} />
      </Field>
    </div>
  );
}

function D365Form({ step, set, draft, names, agentOptions }) {
  return (
    <div className="dz-form">
      <div className="dz-row">
        <Field label="Agent">
          <Select value={step.agent} onChange={(agent) => set({ agent })} options={agentOptions} />
        </Field>
        <Field label="Then">
          <NextSelect value={step.next} onChange={(next) => set({ next })} steps={draft.steps} self={step.id} names={names} />
        </Field>
      </div>
      <Field label="Task subject in Dynamics 365" hint="Created in Dynamics 365 Customer Service on the mission's case (and the guest's contact), owned by the agent." wide>
        <TextInput value={step.title} onChange={(title) => set({ title })} placeholder="Book the chiller service visit for {Delivery time}" maxLength={120} />
      </Field>
      <Field label="Description" wide>
        <TextArea value={step.detail} onChange={(detail) => set({ detail })} placeholder="Agreed with the contractor on the call: {answers}" maxLength={800} rows={3} />
      </Field>
    </div>
  );
}

/** A request to a partner organisation's AI agent over A2A (the Agent Mesh); its reply is kept under the capture label. */
function PartnerForm({ step, set, draft, names, agentOptions }) {
  const [partners, setPartners] = useState(null);
  useEffect(() => {
    api.mesh().then((m) => setPartners(m.partners), () => setPartners([]));
  }, []);
  const options = (partners ?? []).map((p) => ({ value: p.id, label: `${p.name} · ${p.organisation}` }));
  if (step.partner && partners && !options.some((o) => o.value === step.partner)) options.push({ value: step.partner, label: `${step.partner} (not in this edition)` });
  return (
    <div className="dz-form">
      <div className="dz-row">
        <Field label="Agent">
          <Select value={step.agent} onChange={(agent) => set({ agent })} options={agentOptions} />
        </Field>
        <Field label="Then">
          <NextSelect value={step.next} onChange={(next) => set({ next })} steps={draft.steps} self={step.id} names={names} />
        </Field>
      </div>
      <Field label="Partner's AI agent" hint="Another organisation's agent in the Agent Mesh, reached over the A2A protocol. The data-boundary guardrails screen what is sent." wide>
        <Select value={step.partner} onChange={(partner) => set({ partner })} options={[{ value: "", label: partners ? "Choose a partner agent" : "Loading the Agent Mesh…" }, ...options]} />
      </Field>
      <Field label="Step title" wide>
        <TextInput value={step.title} onChange={(title) => set({ title })} placeholder="Ask Gulf FiberWorks for the nearest splicing crew" maxLength={100} />
      </Field>
      <Field label="What the agent asks" hint="Placeholders like {agent}, {time} and anything captured earlier ({Crew ETA}) are filled in." wide>
        <TextArea value={step.message} onChange={(message) => set({ message })} placeholder="Cable LUS-WB-02 is cut at Lusail Expressway. Which crew can be on site first, and what is the ETA?" maxLength={1500} rows={4} />
      </Field>
      <Field label="Keep the reply as" hint="Later steps use it as {label}.">
        <TextInput value={step.capture} onChange={(capture) => set({ capture })} placeholder="Crew ETA" maxLength={40} />
      </Field>
    </div>
  );
}

/**
 * A person's task: the agent hands work to a colleague or a contact and the mission waits until it is marked done (on
 * their Microsoft Teams card or in the app). What they report back is kept under the capture label.
 */
function HumanForm({ step, set, draft, names, agentOptions, peopleOptions }) {
  const channels = [
    { value: "", label: "As they can be reached" },
    { value: "sms", label: "SMS" },
    { value: "whatsapp", label: "WhatsApp" },
    { value: "email", label: "Email" },
  ];
  return (
    <div className="dz-form">
      <div className="dz-row">
        <Field label="Agent who hands it over">
          <Select value={step.agent} onChange={(agent) => set({ agent })} options={agentOptions} />
        </Field>
        <Field label="Person" hint={step.assignee ? `${step.assignee.name}, a colleague the AI Orchestrator named: their Teams card and the app.` : "Told on their phone or by email; marked done in the app or on Teams."}>
          {step.assignee ? <Seg value="named" onChange={() => {}} label="Person" options={[{ value: "named", label: step.assignee.name }]} /> : <Select value={step.to ?? ""} onChange={(to) => set({ to })} options={peopleOptions.filter((o) => o.value !== "guest")} />}
        </Field>
      </div>
      <Field label="The task" wide>
        <TextInput value={step.title} onChange={(title) => set({ title })} placeholder="Confirm the splicing crew is on site at chamber MH-114" maxLength={120} />
      </Field>
      <Field label="Instructions" hint="Placeholders like {agent} and anything captured earlier ({Crew ETA}) are filled in." wide>
        <TextArea value={step.message} onChange={(message) => set({ message })} placeholder="Check the OTDR distance with the crew and send a photo of the closure." maxLength={800} rows={3} />
      </Field>
      <div className="dz-row dz-row-3">
        <Field label="Needed within (minutes)">
          <TextInput value={step.dueMinutes ?? ""} onChange={(v) => set({ dueMinutes: v === "" ? null : Number(v.replace(/[^\d]/g, "")) || null })} placeholder="60" maxLength={5} />
        </Field>
        <Field label="Tell them by">
          <Select value={step.channel ?? ""} onChange={(channel) => set({ channel: channel || null })} options={channels} />
        </Field>
        <Field label="Keep their note as" hint="Later steps use it as {label}.">
          <TextInput value={step.capture ?? ""} onChange={(capture) => set({ capture })} placeholder="Site report" maxLength={40} />
        </Field>
      </div>
      <div className="dz-row">
        <Field label="When done">
          <NextSelect value={step.next} onChange={(next) => set({ next })} steps={draft.steps} self={step.id} names={names} />
        </Field>
        <Field label="When they can't">
          <NextSelect value={step.otherwise} onChange={(otherwise) => set({ otherwise })} steps={draft.steps} self={step.id} names={names} />
        </Field>
      </div>
    </div>
  );
}

/** The agent asks the connected systems a question during the work (read only); the answer is kept for later steps. */
function DataForm({ step, set, draft, names, agentOptions }) {
  return (
    <div className="dz-form">
      <div className="dz-row">
        <Field label="Agent">
          <Select value={step.agent} onChange={(agent) => set({ agent })} options={agentOptions} />
        </Field>
        <Field label="Then">
          <NextSelect value={step.next} onChange={(next) => set({ next })} steps={draft.steps} self={step.id} names={names} />
        </Field>
      </div>
      <Field label="What the agent asks the systems" hint="Answered from Microsoft Fabric, Dynamics 365, the operations, the knowledge and, in Telecommunications, the network twin and QNBN's records. Read only." wide>
        <TextArea value={step.question} onChange={(question) => set({ question })} placeholder="Which clients have circuits on cable LUS-WB-02, and what are their SLA profiles?" maxLength={400} rows={3} />
      </Field>
      <div className="dz-row">
        <Field label="Step title">
          <TextInput value={step.title} onChange={(title) => set({ title })} placeholder="Check who is affected" maxLength={120} />
        </Field>
        <Field label="Keep the answer as" hint="Later steps use it as {label}.">
          <TextInput value={step.capture ?? ""} onChange={(capture) => set({ capture })} placeholder="Affected clients" maxLength={40} />
        </Field>
      </div>
      <div className="dz-row">
        <Field label="What it is" hint={step.verify ? "The answer starts with PASS, FAIL or UNCLEAR, weighing the systems and the team's own reports; a FAIL takes the route below, so nothing after it claims the work is done." : undefined}>
          <Seg
            value={step.verify ? "verify" : "read"}
            onChange={(value) => set(value === "verify" ? { verify: true, otherwise: step.otherwise ?? "" } : { verify: false })}
            label="What it is"
            options={[
              { value: "read", label: "Read the data" },
              { value: "verify", label: "Verify it is done" },
            ]}
          />
        </Field>
        {step.verify && (
          <Field label="When it fails">
            <NextSelect value={step.otherwise ?? ""} onChange={(otherwise) => set({ otherwise })} steps={draft.steps} self={step.id} names={names} />
          </Field>
        )}
      </div>
    </div>
  );
}

/** An action on QNBN's records (added by the AI Orchestrator or the edition's processes): its agent, title and route can change here. */
function RecordForm({ step, set, draft, names, agentOptions }) {
  const r = step.record ?? {};
  return (
    <div className="dz-form">
      <div className="dz-row">
        <Field label="Agent">
          <Select value={step.agent} onChange={(agent) => set({ agent })} options={agentOptions} />
        </Field>
        <Field label="Then">
          <NextSelect value={step.next} onChange={(next) => set({ next })} steps={draft.steps} self={step.id} names={names} />
        </Field>
      </div>
      <Field label="Step title" wide>
        <TextInput value={step.title} onChange={(title) => set({ title })} placeholder="Register the complaint" maxLength={120} />
      </Field>
      <p className="dz-note">
        {r.action ?? "Action"}
        {r.id ? ` · ${r.id}` : r.client ? ` · ${r.client}` : ""}
        {r.subject ? ` · ${r.subject}` : ""} — QNBN's own rules are checked again when it runs.
      </p>
    </div>
  );
}

function ConditionForm({ step, set, draft, data, names }) {
  const events = useEventCatalog(draft.trigger?.type === "event");
  const captured = [...new Set([...draft.steps.flatMap((s) => s.capture ?? []), ...capturesOf(draft.steps, step.id), ...eventLabels(draft.trigger, events.list)])];
  const fields = [...(data.conditions?.fields ?? []), ...captured];
  const needsValue = !["is_empty", "not_empty"].includes(step.operator);
  // "A formula is true": the value is a formula (=…) and the field is not used.
  const expression = step.operator === "expression";
  const isFormula = String(step.value ?? "").trim().startsWith("=");
  const setOperator = (operator) => set(operator === "expression" ? { operator, value: isFormula ? step.value : "=" } : { operator, ...(isFormula ? { value: "" } : {}) });
  const routes = (
    <div className="dz-row">
      <Field label="When it is true">
        <NextSelect value={step.next} onChange={(next) => set({ next })} steps={draft.steps} self={step.id} names={names} />
      </Field>
      <Field label="Otherwise">
        <NextSelect value={step.otherwise} onChange={(otherwise) => set({ otherwise })} steps={draft.steps} self={step.id} names={names} />
      </Field>
    </div>
  );
  if (expression)
    return (
      <div className="dz-form">
        <div className="dz-row">
          <Field label="Label on the flow" hint="Optional, e.g. High-value order?">
            <TextInput value={step.title} onChange={(title) => set({ title })} placeholder="Above the limit?" maxLength={80} />
          </Field>
          <Field label="Operator">
            <Select value={step.operator} onChange={setOperator} options={OPERATORS} />
          </Field>
        </div>
        <FormulaField value={step.value} onChange={(value) => set({ value })} draft={draft} selfId={step.id} />
        {routes}
      </div>
    );
  return (
    <div className="dz-form">
      <Field label="Label on the flow" hint="Optional, e.g. Platinum guest?" wide>
        <TextInput value={step.title} onChange={(title) => set({ title })} placeholder={`If ${step.field}…`} maxLength={80} />
      </Field>
      <div className="dz-row dz-row-3">
        <Field label="Check" hint="A guest or booking field, the last call's outcome, or anything a call captured">
          <input list={`dz-fields-${step.id}`} value={step.field} maxLength={40} onChange={(e) => set({ field: e.target.value })} aria-label="Field to check" />
          <datalist id={`dz-fields-${step.id}`}>
            {fields.map((f) => (
              <option key={f} value={f} />
            ))}
          </datalist>
        </Field>
        <Field label="Operator">
          <Select value={step.operator} onChange={setOperator} options={OPERATORS} />
        </Field>
        <Field label="Value">
          <TextInput value={step.value} onChange={(value) => set({ value })} placeholder="Platinum" maxLength={100} disabled={!needsValue} />
        </Field>
      </div>
      {routes}
    </div>
  );
}

function EndForm({ step, set }) {
  return (
    <div className="dz-form">
      <Field label="Result">
        <Seg
          value={step.status}
          onChange={(status) => set({ status })}
          label="Result"
          options={[
            { value: "completed", label: "Completed" },
            { value: "needs_attention", label: "Needs a person" },
          ]}
        />
      </Field>
      <Field label="Summary" hint="Shown as the mission's status." wide>
        <TextInput value={step.summary} onChange={(summary) => set({ summary })} placeholder="Guest looked after · {outcome}" maxLength={200} />
      </Field>
    </div>
  );
}

function StepCard({ step, index, count, open, onToggle, onMove, onDelete, set, draft, data, names, agentOptions, peopleOptions, mark = null, flowProps = {} }) {
  const type = TYPE[step.type];
  const Icon = type.icon;
  const problems = flowProblems(step, draft.steps);
  const summary = POWER_STEPS[step.type]
    ? powerSummary(step, names)
    : FLOW_TYPES[step.type]
    ? flowSummary(step, names, draft.steps)
    : step.type === "call"
      ? `${names.agentName(step.agent)} calls ${names.personName(step.contact)}${step.goal ? ` · ${step.goal}` : ""}`
      : step.type === "email"
        ? `${names.agentName(step.agent)} emails ${names.personName(step.to)}${step.subject ? ` · ${step.subject}` : ""}`
        : step.type === "whatsapp"
          ? `${names.agentName(step.agent)} sends ${names.personName(step.to)} a WhatsApp${step.message ? ` · ${step.message.split("\n")[0]}` : ""}`
          : step.type === "sms"
            ? `${names.agentName(step.agent)} texts ${names.personName(step.to)}${step.message ? ` · ${step.message.split("\n")[0]}` : ""}`
            : step.type === "approval"
              ? `${names.agentName(step.agent)} asks for approval${step.title ? ` · ${step.title}` : ""}${step.amount != null && step.amount !== "" ? ` · QAR ${Number(step.amount).toLocaleString("en-US")}` : ""}`
              : step.type === "task"
            ? `${names.agentName(step.agent)}${step.title ? ` · ${step.title}` : ""}`
            : step.type === "d365"
              ? `${names.agentName(step.agent)} records a Dynamics 365 task${step.title ? ` · ${step.title}` : ""}`
              : step.type === "partner"
                ? `${names.agentName(step.agent)} asks a partner's AI agent over A2A${step.partner ? ` · ${step.partner}` : ""}${step.capture ? ` · keeps {${step.capture}}` : ""}`
              : step.type === "human"
                ? `${names.agentName(step.agent)} gives ${step.assignee?.name ?? names.personName(step.to)} a task and waits until it is done${step.capture ? ` · keeps {${step.capture}}` : ""}`
              : step.type === "data"
                ? `${names.agentName(step.agent)} reads the connected systems${step.capture ? ` · keeps {${step.capture}}` : ""}`
              : step.type === "record"
                ? `${names.agentName(step.agent)} acts on QNBN's records${step.record?.action ? ` · ${step.record.action}` : ""}`
              : step.type === "crm"
                ? `${names.agentName(step.agent)} finds ${step.capture || "records"} in Dynamics 365${step.filters?.length ? ` · ${step.filters.length} ${step.filters.length === 1 ? "condition" : "conditions"}` : ""}`
              : step.type === "each"
                ? `${names.agentName(step.agent)} ${{ email: "emails", sms: "texts", whatsapp: "sends a WhatsApp to", task: "adds a Dynamics 365 task for", note: "adds a Dynamics 365 note for" }[step.channel] ?? "reaches"} each of ${step.list || "the records"}`
              : step.type === "vendor"
                ? `${names.agentName(step.agent)} chooses ${step.category || step.service || "a vendor"} (${{ best: "best overall", fastest: "fastest response", cheapest: "lowest cost", preferred: "preferred first" }[step.strategy] ?? step.strategy})${step.workOrder ? " · raises a work order" : ""} · keeps {${step.capture || "Vendor"}}`
              : step.type === "decide"
                ? `${names.agentName(step.agent)} decides: ${(step.routes ?? []).map((r) => r.label || "?").join(" / ")}`
              : step.type === "condition"
                ? `${stepShort(step, names)} → Yes / No`
                : `${step.status === "needs_attention" ? "Needs a person" : "Completed"}${step.summary ? ` · ${step.summary}` : ""}`;
  const branches = branchesOf(step);
  return (
    <li className={`dz-step tone-${type.tone}${open ? " is-open" : ""}${mark ? ` is-ai-${mark}` : ""}`} id={`dz-step-${step.id}`}>
      <div className="dz-step-head">
        <button type="button" className="dz-step-toggle" onClick={onToggle} aria-expanded={open}>
          <span className="dz-step-num">{index + 1}</span>
          <span className="dz-step-icon">
            <Icon size={15} aria-hidden="true" />
          </span>
          <span className="dz-step-text" data-raw>
            <strong>
              {index === 0 && <em className="dz-start">Start</em>}
              {type.label}: {stepShort(step, names)}
              {mark && <em className="dp-ai-mark">{mark === "added" ? "Added by AI" : "Changed by AI"}</em>}
              {step.sla && (
                <em className="dv-sla-chip" title={`Time limit (SLA): ${duration(step.sla.minutes)}`}>
                  <AlarmClock size={11} aria-hidden="true" /> {duration(step.sla.minutes)}
                </em>
              )}
              {!NO_FAILURE_ROUTE.has(step.type) && (Number(step.retry?.times) > 0 || step.onError) && (
                <em className="dv-fail-chip" title={`If this step fails: ${failureText(step, draft.steps, (s) => (s ? `step ${draft.steps.indexOf(s) + 1}` : null))}`}>
                  <LifeBuoy size={11} aria-hidden="true" /> {Number(step.retry?.times) > 0 ? `${step.retry.times}× retry` : "on failure"}
                </em>
              )}
              {problems.length > 0 && <em className="dv-fix-chip">{problems.length === 1 ? "1 to fix" : `${problems.length} to fix`}</em>}
            </strong>
            <small>{summary}</small>
          </span>
          {open ? <ChevronDown size={16} aria-hidden="true" /> : <ChevronRight size={16} aria-hidden="true" />}
        </button>
        <div className="dz-step-tools">
          <button type="button" className="icon-link" title="Move up" aria-label={`Move step ${index + 1} up`} disabled={index === 0} onClick={() => onMove(-1)}>
            <ArrowUp size={14} aria-hidden="true" />
          </button>
          <button type="button" className="icon-link" title="Move down" aria-label={`Move step ${index + 1} down`} disabled={index === count - 1} onClick={() => onMove(1)}>
            <ArrowDown size={14} aria-hidden="true" />
          </button>
          <button type="button" className="icon-link" title="Delete step" aria-label={`Delete step ${index + 1}`} disabled={count <= 1} onClick={onDelete}>
            <Trash size={14} aria-hidden="true" />
          </button>
        </div>
      </div>
      {!open && branches.length > 0 && (
        <div className="dz-branches" data-raw>
          {branches.map((b, i) => (
            <span key={i} className="dz-branch">
              <i style={{ background: b.color }} aria-hidden="true" />
              {b.label} → {b.target === JOIN ? "join the other branches" : b.target ? `${draft.steps.findIndex((s) => s.id === b.target) + 1}. ${stepShort(draft.steps.find((s) => s.id === b.target) ?? {}, names)}` : "finish"}
            </span>
          ))}
          {step.type === "call" && step.partner && (
            <span className="dz-branch dz-branch-partner">
              <UserPlus size={12} aria-hidden="true" /> can add {names.personName(step.partner.contact)}
            </span>
          )}
        </div>
      )}
      {open && (
        <div className="dz-step-body">
          {step.type === "call" && <CallForm step={step} set={set} draft={draft} data={data} names={names} agentOptions={agentOptions} peopleOptions={peopleOptions} />}
          {step.type === "email" && <EmailForm step={step} set={set} draft={draft} names={names} agentOptions={agentOptions} peopleOptions={peopleOptions} />}
          {step.type === "whatsapp" && <WhatsAppForm step={step} set={set} draft={draft} names={names} agentOptions={agentOptions} peopleOptions={peopleOptions} />}
          {step.type === "sms" && <SmsForm step={step} set={set} draft={draft} names={names} agentOptions={agentOptions} peopleOptions={peopleOptions} />}
          {step.type === "approval" && <ApprovalForm step={step} set={set} draft={draft} names={names} agentOptions={agentOptions} />}
          {step.type === "task" && <TaskForm step={step} set={set} draft={draft} names={names} agentOptions={agentOptions} />}
          {step.type === "d365" && <D365Form step={step} set={set} draft={draft} names={names} agentOptions={agentOptions} />}
          {step.type === "partner" && <PartnerForm step={step} set={set} draft={draft} names={names} agentOptions={agentOptions} />}
          {step.type === "human" && <HumanForm step={step} set={set} draft={draft} names={names} agentOptions={agentOptions} peopleOptions={peopleOptions} />}
          {step.type === "data" && <DataForm step={step} set={set} draft={draft} names={names} agentOptions={agentOptions} />}
          {step.type === "record" && <RecordForm step={step} set={set} draft={draft} names={names} agentOptions={agentOptions} />}
          {step.type === "crm" && <CrmForm step={step} set={set} agentOptions={agentOptions} NextSelect={NextSelect} steps={draft.steps} names={names} />}
          {step.type === "each" && <EachForm step={step} set={set} agentOptions={agentOptions} NextSelect={NextSelect} steps={draft.steps} names={names} />}
          {step.type === "vendor" && <VendorForm step={step} set={set} agentOptions={agentOptions} NextSelect={NextSelect} steps={draft.steps} names={names} />}
          {step.type === "decide" && <DecideForm step={step} set={set} agentOptions={agentOptions} NextSelect={NextSelect} steps={draft.steps} names={names} />}
          {step.type === "condition" && <ConditionForm step={step} set={set} draft={draft} data={data} names={names} />}
          {step.type === "action" && <ActionForm step={step} set={set} draft={draft} names={names} agentOptions={agentOptions} NextSelect={NextSelect} />}
          {step.type === "agent" && <AgentJobForm step={step} set={set} draft={draft} data={data} names={names} agentOptions={agentOptions} NextSelect={NextSelect} />}
          {step.type === "set" && <SetForm step={step} set={set} draft={draft} names={names} agentOptions={agentOptions} NextSelect={NextSelect} />}
          {step.type === "end" && <EndForm step={step} set={set} />}
          <FlowParts step={step} set={set} draft={draft} data={data} names={names} agentOptions={agentOptions} peopleOptions={peopleOptions} problems={problems} flowProps={flowProps} />
        </div>
      )}
    </li>
  );
}

/**
 * A flow step's form, then for every step but an end its time limit (SLA) and what happens if it fails, and what to
 * fix, on the list and the canvas.
 */
function FlowParts({ step, set, draft, data, names, agentOptions, peopleOptions, problems, flowProps = {} }) {
  const props = { step, set, draft, data, names, agentOptions, NextSelect, stepLabel: (s) => `${draft.steps.indexOf(s) + 1} · ${TYPE[s.type].label}: ${stepShort(s, names)}` };
  return (
    <>
      {step.type === "parallel" && <ParallelForm {...props} onNewBranch={flowProps.onNewBranch} />}
      {step.type === "wait" && <WaitForm {...props} />}
      {step.type === "subprocess" && <SubprocessForm {...props} />}
      {step.type === "d365record" && <D365RecordForm {...props} />}
      {step.type !== "end" && <SlaEditor step={step} set={set} peopleOptions={peopleOptions} agentOptions={agentOptions} names={names} draft={draft} />}
      {/* A parallel step's branches have their own; one it has anyway is shown so that it can be removed. */}
      {(!NO_FAILURE_ROUTE.has(step.type) || (step.type === "parallel" && (step.onError || Number(step.retry?.times) > 0))) && <FailureEditor step={step} set={set} draft={draft} names={names} NextSelect={NextSelect} stepLabel={(s) => (s ? `step ${draft.steps.indexOf(s) + 1} (${stepShort(s, names)})` : null)} />}
      <FlowProblems list={problems} />
    </>
  );
}

// ---------- scenario editor ----------
function RunBox({ scenario, guests, disabled, onRun }) {
  const needsGuest = scenario.subject.type === "guest" && !scenario.subject.guestId;
  // A process about a record (a client, an agreement, a vendor…): the one saved with it, else chosen here.
  const needsRecord = scenario.subject.type === "record" && !scenario.subject.recordId;
  const candidates = guests.filter((g) => g.booking.status !== "CheckedOut").sort((a, b) => Number(!a.booking.roomNumber) - Number(!b.booking.roomNumber));
  const [guestId, setGuestId] = useState(candidates[0]?.id ?? "");
  const [recordId, setRecordId] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  async function run() {
    setBusy(true);
    setError(null);
    try {
      await onRun(needsGuest ? guestId : null, needsRecord ? recordId : null);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="dz-run">
      {needsRecord && <RecordPicker source={scenario.subject.source} value={recordId} onChange={setRecordId} emptyLabel="Choose the record…" aria-label="Record for this run" />}
      {needsGuest && (
        <select value={guestId} onChange={(e) => setGuestId(e.target.value)} aria-label="Guest for this run">
          {candidates.map((g) => (
            <option key={g.id} value={g.id}>
              {g.booking.roomNumber ? `Room ${g.booking.roomNumber}` : "Arriving"} · {g.fullName}
            </option>
          ))}
        </select>
      )}
      <button type="button" className="btn-primary" disabled={disabled || busy || (needsGuest && !guestId) || (needsRecord && !recordId)} onClick={run} title={disabled ? "Save your changes first" : "Start this scenario as a mission"} data-perm="missions.start">
        {busy ? <LoaderCircle size={15} className="spin" aria-hidden="true" /> : <Play size={15} aria-hidden="true" />} Run now
      </button>
      {error && <span className="form-error">{error}</span>}
    </div>
  );
}

function ScenarioEditor({ saved, notes = [], data, team, guests, hotelName, readOnly, mode, setMode, onSaved, onDeleted, onDuplicate, onOpenWorkflow, onEditCustomer, onReload, missionIds, edition, editionId = edition, terms = null }) {
  const names = useNames(data, team);
  const sources = useSources();
  // The platform's actions and events: read once here so every step and the checks see them when they arrive.
  useActions();
  const [draft, setDraft] = useState(() => clone(saved));
  const [baseline, setBaseline] = useState(() => JSON.stringify(saved));
  const [openId, setOpenId] = useState(saved.steps[0]?.id ?? null);
  // A draft from plain words or the library arrives with its notes (e.g. drafted by rules, a step simplified).
  const [problems, setProblems] = useState(() => ({ errors: [], warnings: notes }));
  const [busy, setBusy] = useState(false);
  const [canvasId, setCanvasId] = useState(null);
  const [versionsOpen, setVersionsOpen] = useState(false);
  // What the AI studio last changed (marked on the steps until saved) and the draft before it (for Undo).
  const [aiMarks, setAiMarks] = useState(null);
  const [beforeAi, setBeforeAi] = useState(null);
  const dirty = JSON.stringify(draft) !== baseline;
  const events = useEventCatalog(draft.trigger.type === "event");
  const triggerIssues = triggerProblems(draft.trigger, events.list);

  // A save elsewhere (or a reconnect) refreshes the scenario unless there are unsaved edits here.
  useEffect(() => {
    if (!dirty) {
      setDraft(clone(saved));
      setBaseline(JSON.stringify(saved));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [saved]);

  const agentOptions = team.agents.map((a) => ({ value: a.key, label: agentLine(a) }));
  // The list a record trigger watches: a Dynamics 365 list, or one of the customer's own (its own system).
  const watched = sources?.sources.find((s) => s.key === draft.trigger.record?.source) ?? null;
  // Who a step can reach: the run's guest or record, a vendor an earlier step chose, the contacts, and the people at the
  // vendors and partners in Dynamics 365.
  const aboutRecord = draft.subject.type === "record" || draft.trigger.type === "record";
  const peopleOptions = [
    ...(draft.subject.type === "guest" ? [{ value: "guest", label: "The guest (from the booking)" }] : []),
    ...(aboutRecord ? [{ value: "record", label: "The record's contact (from Dynamics 365)" }] : []),
    ...picksOf(draft.steps).map((p) => ({ value: `pick:${p.label}`, label: `The chosen vendor: ${p.label} (step ${draft.steps.indexOf(p.step) + 1})` })),
    ...data.contacts.map((c) => ({ value: c.key, label: `${c.name} · ${c.role}${c.organisation && c.organisation !== hotelName ? `, ${c.organisation}` : ""}${c.answer === "phone" ? " · real phone" : ""}`, group: "Contacts" })),
    ...(data.vendorPeople ?? []).map((p) => ({ value: p.key, label: `${p.name} · ${p.role}, ${p.organisation}${p.primary ? " (primary)" : ""}`, group: "Vendors & partners · Dynamics 365" })),
  ];
  const applyAi = (scenario, diff) => {
    setBeforeAi(draft);
    setDraft({ ...scenario, id: draft.id, ...(draft.version ? { version: draft.version } : {}) });
    setAiMarks({ added: new Set(diff.added), changed: new Set(diff.changed) });
  };
  const undoAi = () => {
    if (!beforeAi) return;
    setDraft(beforeAi);
    setBeforeAi(null);
    setAiMarks(null);
  };
  const markOf = (id) => (aiMarks?.added.has(id) ? "added" : aiMarks?.changed.has(id) ? "changed" : null);
  const set = (patch) => setDraft((d) => ({ ...d, ...patch }));
  // "Starts": what the menu shows (a ready-made "when something happens" by its own name) and what choosing one does.
  const preset = presetOf(draft.trigger);
  const triggerChoice = draft.trigger.type === "event" ? (preset ? `preset:${preset.key}` : "event") : draft.trigger.type;
  // "When … arrives from Dynamics 365" in the words of the process's edition (a booking, or a service order).
  const ownEdition = !draft.industry || draft.industry === editionId;
  const d365 = d365Trigger(ownEdition ? editionId : draft.industry, ownEdition ? terms : null);
  // The saved process's trigger, for where it stands (its next start, its last starts): only once it is saved.
  const savedTrigger = useMemo(() => {
    const kept = JSON.parse(baseline);
    return kept.id ? { scenarioId: kept.id, version: kept.version ?? null, same: JSON.stringify(kept.trigger) === JSON.stringify(draft.trigger) } : null;
  }, [baseline, draft.trigger]);
  const chooseTrigger = (choice) => {
    const t = draft.trigger;
    const ready = EVENT_PRESETS.find((p) => `preset:${p.key}` === choice) ?? null;
    const type = ready ? "event" : choice;
    const trigger =
      type === "request"
        ? { type, at: null, when: t.when ?? "" }
        : type === "signal"
          ? { type, at: null, signal: t.signal ?? { kind: "any", match: "" } }
          : type === "d365"
            ? { type, at: null, d365: t.d365 ?? { event: "created" } }
            : type === "record"
              ? { type, at: null, record: t.record ?? { source: draft.subject.source ?? "", filters: [], every: 60, max: 3, armed: false } }
              : type === "clock"
                ? { type, at: t.type === "clock" ? (t.at ?? null) : "15:00", every: t.type === "clock" ? (t.every ?? null) : null, days: t.type === "clock" && Array.isArray(t.days) ? t.days : [], armed: t.type === "clock" && t.armed === true }
                : type === "event"
                  ? { type, at: null, events: ready ? ready.events : [], where: [], perHour: t.type === "event" ? (t.perHour ?? 20) : 20, armed: t.type === "event" && t.armed === true }
                  : { type, at: null };
    set({
      trigger,
      ...(type === "request" ? { subject: { type: "guest", guestId: null } } : {}),
      // A booking's customer, or (in Telecommunications) the service order that arrived.
      ...(type === "d365" ? { subject: d365.subject } : {}),
      ...(type === "record" ? { subject: { type: "record", guestId: null, source: t.record?.source ?? draft.subject.source ?? "", recordId: null } } : {}),
      // An event-started run is about what happened: its details are {record.…}.
      ...(type === "event" ? { subject: { type: "none", guestId: null } } : {}),
    });
  };
  const setStep = (id, patch) => setDraft((d) => ({ ...d, steps: d.steps.map((s) => (s.id === id ? { ...s, ...patch } : s)) }));
  const moveStep = (i, delta) =>
    setDraft((d) => {
      const steps = [...d.steps];
      const [step] = steps.splice(i, 1);
      steps.splice(i + delta, 0, step);
      return { ...d, steps };
    });
  const addStep = (type) => {
    const [step, ...extra] = newSteps(type, draft, data);
    setDraft((d) => ({ ...d, steps: [...d.steps, step, ...extra] }));
    setOpenId(step.id);
  };
  // A new branch of a side-by-side step: an agent's task that joins the other branches, ready to name.
  const newBranch = (parallelId) => {
    const [task] = newSteps("task", draft, data);
    const branch = { ...task, next: JOIN };
    setDraft((d) => {
      const at = d.steps.findIndex((s) => s.id === parallelId);
      const steps = d.steps.map((s) => (s.id === parallelId ? { ...s, branches: [...(s.branches ?? []).filter(Boolean), branch.id] } : s));
      steps.splice(at + 1 + (d.steps[at]?.branches?.length ?? 0), 0, branch);
      return { ...d, steps };
    });
  };
  const flowProps = { onNewBranch: newBranch };

  async function save() {
    setBusy(true);
    setProblems({ errors: [], warnings: [] });
    try {
      const { scenario, warnings } = await api.saveScenario(draft.id, draft);
      setDraft(clone(scenario));
      setBaseline(JSON.stringify(scenario));
      setProblems({ errors: [], warnings });
      setAiMarks(null);
      setBeforeAi(null);
      onSaved(scenario);
    } catch (err) {
      setProblems({ errors: problemsOf(err), warnings: [] });
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    if (!draft.id) return onDeleted(null);
    if (!window.confirm(`Delete "${draft.name}" from the database? Missions already started keep running.`)) return;
    setBusy(true);
    try {
      await api.deleteScenario(draft.id);
      onDeleted(draft.id);
    } catch (err) {
      setProblems({ errors: problemsOf(err), warnings: [] });
      setBusy(false);
    }
  }

  const runs = draft.id ? data.runs.filter((r) => r.scenarioId === draft.id).slice(0, 6) : [];
  const lead = agentOf(team, draft.leadAgent);
  const guestOptions = [{ value: "", label: "Choose when starting" }, ...guests.map((g) => ({ value: g.id, label: `${g.booking.roomNumber ? `Room ${g.booking.roomNumber}` : "Arriving"} · ${g.fullName}` }))];

  // Canvas: a new step goes after the selected one (keeping the flow connected) or at the end, unlinked. A side-by-side
  // step comes with its first two branches, and carries on where the selected step went.
  const insertStep = (type, afterId) => {
    const [step, ...extra] = newSteps(type, draft, data);
    setDraft((d) => {
      const steps = [...d.steps];
      const at = afterId ? steps.findIndex((s) => s.id === afterId) : -1;
      if (at < 0) return { ...d, steps: [...steps, step, ...extra] };
      const onward = steps[at].next ?? "";
      const added = step.type === "parallel" ? { ...step, next: onward === JOIN ? "" : onward } : { ...step, ...("next" in step && { next: onward }), ...("otherwise" in step && { otherwise: onward }), ...(step.outcomes && { outcomes: step.outcomes.map((o) => ({ ...o, next: onward })), noAnswer: onward }), ...(step.routes && { routes: step.routes.map((r) => ({ ...r, next: onward })) }) };
      steps[at] = { ...steps[at], next: step.id };
      steps.splice(at + 1, 0, added, ...extra);
      return { ...d, steps };
    });
    setCanvasId(step.id);
    setOpenId(step.id);
  };
  const deleteStep = (id) => {
    setDraft((d) => ({ ...d, steps: removeStep(d.steps, id) }));
    setCanvasId(null);
  };
  // Every kind of step opens its own form on the canvas, as in the step list, with its time limit and what to fix.
  const formFor = (step) => {
    const props = { step, set: (patch) => setStep(step.id, patch), draft, data, names, agentOptions, peopleOptions };
    return (
      <>
        {stepForm(props)}
        <FlowParts {...props} problems={flowProblems(step, draft.steps)} flowProps={flowProps} />
      </>
    );
  };
  const stepForm = (props) => {
    const { step } = props;
    const dataProps = { step, set: props.set, agentOptions, NextSelect, steps: draft.steps, names };
    if (FLOW_TYPES[step.type]) return null;
    if (step.type === "call") return <CallForm {...props} />;
    if (step.type === "email") return <EmailForm {...props} />;
    if (step.type === "whatsapp") return <WhatsAppForm {...props} />;
    if (step.type === "sms") return <SmsForm {...props} />;
    if (step.type === "approval") return <ApprovalForm {...props} />;
    if (step.type === "task") return <TaskForm {...props} />;
    if (step.type === "d365") return <D365Form {...props} />;
    if (step.type === "partner") return <PartnerForm {...props} />;
    if (step.type === "human") return <HumanForm {...props} />;
    if (step.type === "data") return <DataForm {...props} />;
    if (step.type === "record") return <RecordForm {...props} />;
    if (step.type === "crm") return <CrmForm {...dataProps} />;
    if (step.type === "each") return <EachForm {...dataProps} />;
    if (step.type === "vendor") return <VendorForm {...dataProps} />;
    if (step.type === "decide") return <DecideForm {...dataProps} />;
    if (step.type === "condition") return <ConditionForm {...props} />;
    if (step.type === "action") return <ActionForm {...props} NextSelect={NextSelect} />;
    if (step.type === "agent") return <AgentJobForm {...props} NextSelect={NextSelect} />;
    if (step.type === "set") return <SetForm {...props} NextSelect={NextSelect} />;
    return <EndForm {...props} />;
  };

  // A version restored: the editor shows it at once (and the list reloads), whatever was being edited.
  const restored = async (scenario, warnings) => {
    if (scenario?.steps) {
      setDraft(clone(scenario));
      setBaseline(JSON.stringify(scenario));
      setProblems({ errors: [], warnings });
      setAiMarks(null);
      setBeforeAi(null);
    } else setBaseline(JSON.stringify(draft));
    await onSaved(scenario?.id ? scenario : { id: draft.id });
  };
  const describeStep = (s) => ({ Icon: TYPE[s.type]?.icon ?? ListChecks, kind: TYPE[s.type]?.label ?? s.type, title: stepShort(s, names), who: s.agent ? names.agentName(s.agent) : "" });
  const versions = versionsOpen && draft.id ? <VersionsPanel scenario={JSON.parse(baseline)} describe={describeStep} agentName={names.agentName} dirty={dirty} onRestored={restored} onClose={() => setVersionsOpen(false)} d365Label={d365.label} /> : null;

  const head = (
    <div className="dz-editor-head">
      <span className={`dz-lead tone-${lead?.tone ?? "blue"}`}>{lead ? <Avatar look={agentLook(lead)} /> : <Sparkles size={18} aria-hidden="true" />}</span>
      <input className="dz-title-input" value={draft.name} maxLength={80} onChange={(e) => set({ name: e.target.value })} aria-label="Scenario name" />
      <div className="seg seg-mini dz-view-toggle" role="group" aria-label="Editor view">
        <button type="button" aria-pressed={mode === "form"} onClick={() => setMode("form")} title="Edit step by step">
          <LayoutList size={13} aria-hidden="true" /> Form
        </button>
        <button type="button" aria-pressed={mode === "canvas"} onClick={() => setMode("canvas")} title="See and edit the whole process as a graph">
          <Workflow size={13} aria-hidden="true" /> Canvas
        </button>
      </div>
      {dirty && <span className="chip chip-warn">Unsaved changes</span>}
      {!dirty && draft.id && <span className="chip chip-ok">Saved · v{draft.version}</span>}
      <div className="dz-editor-actions">
        <button type="button" className="btn-primary" disabled={readOnly || busy || (!dirty && draft.id)} onClick={save} title={readOnly ? "Azure SQL is not connected" : "Save to Azure SQL"} data-perm="designer.processes">
          {busy ? <LoaderCircle size={15} className="spin" aria-hidden="true" /> : <Save size={15} aria-hidden="true" />} Save
        </button>
        <button type="button" className="btn-secondary" disabled={!draft.id} onClick={() => onDuplicate(draft)} title="Copy into a new scenario">
          <Copy size={15} aria-hidden="true" />
        </button>
        <button type="button" className="btn-secondary" disabled={!draft.id} aria-pressed={versionsOpen} aria-label="Versions" onClick={() => setVersionsOpen(!versionsOpen)} title={draft.id ? "Saved versions: what changed, and restore one" : "Save the process to keep its versions"}>
          <History size={15} aria-hidden="true" />
        </button>
        <button type="button" className="btn-secondary" disabled={readOnly || busy} onClick={remove} title="Delete scenario" data-perm="designer.processes">
          <Trash size={15} aria-hidden="true" />
        </button>
      </div>
    </div>
  );

  // A test run's problem opens its step: on the canvas, or opened and scrolled to in the step list.
  const showStep = (id) => {
    if (!draft.steps.some((s) => s.id === id)) return;
    if (mode === "canvas") return setCanvasId(id);
    setOpenId(id);
    requestAnimationFrame(() => document.getElementById(`dz-step-${id}`)?.scrollIntoView({ block: "center", behavior: "smooth" }));
  };
  const studio = <AiStudio draft={draft} edition={edition} guests={guests} onApply={applyAi} onUndo={undoAi} canUndo={Boolean(beforeAi)} onShowStep={showStep} />;

  if (mode === "canvas")
    return (
      <section className="panel dz-editor dz-canvas-mode" aria-label="Scenario canvas">
        {head}
        {studio}
        {versions}
        <Problems errors={problems.errors} warnings={problems.warnings} />
        <FlowCanvas draft={draft} names={names} team={team} selectedId={canvasId} onSelect={setCanvasId} onAdd={insertStep} onDelete={deleteStep} renderForm={formFor} />
      </section>
    );

  return (
    <>
      <section className="panel dz-editor" aria-label="Scenario editor">
        {head}
        {studio}
        {versions}
        <div className="dz-editor-body">
          <div className="dz-form dz-meta">
            <Field label="What happens" hint="A short description for presenters." wide>
              <TextArea value={draft.description} onChange={(description) => set({ description })} placeholder="The airline lost a guest's suitcase…" maxLength={400} rows={2} />
            </Field>
            <div className="dz-row dz-row-3">
              <Field label="Led by">
                <Select value={draft.leadAgent} onChange={(leadAgent) => set({ leadAgent })} options={agentOptions} />
              </Field>
              <Field
                label="Starts"
                hint={
                  draft.trigger.type === "clock"
                    ? "On the platform's clock: at a time or every few minutes, on the days chosen, while it is switched on."
                    : draft.trigger.type === "event"
                      ? "When something that matches happens on the platform: an email, an incident, an approval, a mission…"
                      : draft.trigger.type === "request"
                      ? `${names.agentName("concierge")} starts it when a guest asks for it: on a call, at the lobby screen or on WhatsApp.`
                      : draft.trigger.type === "signal"
                        ? "Autonomous operations start it when a matching signal appears: on their own or after approval, by policy."
                        : draft.trigger.type === "d365"
                          ? d365.hint
                          : draft.trigger.type === "record"
                            ? "Dynamics 365 is read on the schedule below; each new record that matches starts one run about that record."
                            : "From here or the Operations center."
                }
              >
                <div className="dz-inline">
                  <Select
                    value={triggerChoice}
                    onChange={chooseTrigger}
                    aria-label="What starts it"
                    options={[
                      { value: "manual", label: "When I run it" },
                      { value: "clock", label: "On the clock" },
                      { value: "event", label: "When something happens" },
                      { value: "request", label: "When a guest asks" },
                      { value: "signal", label: "When a signal appears" },
                      { value: "d365", label: d365.label },
                      { value: "record", label: "When a Dynamics 365 record matches" },
                      ...EVENT_PRESETS.map((p) => ({ value: `preset:${p.key}`, label: p.label, group: "Ready-made: when something happens" })),
                    ]}
                  />
                  {draft.trigger.type === "d365" && (
                    <Select
                      value={draft.trigger.d365?.event ?? "created"}
                      onChange={(event) => set({ trigger: { ...draft.trigger, d365: { event } } })}
                      options={[
                        { value: "created", label: d365.created },
                        { value: "changed", label: d365.changed },
                      ]}
                      aria-label="Dynamics 365 event"
                    />
                  )}
                </div>
              </Field>
              <Field label="About">
                {draft.trigger.type === "request" || draft.trigger.type === "d365" ? (
                  <p className="dz-fixed-subject">{draft.trigger.type === "d365" ? d365.about : "The guest who asks"}</p>
                ) : draft.trigger.type === "record" ? (
                  <p className="dz-fixed-subject">Each matching {watched?.noun[0] ?? "record"} from {watched?.custom ? watched.system : "Dynamics 365"}</p>
                ) : draft.trigger.type === "event" ? (
                  <p className="dz-fixed-subject">What happened: the event's details</p>
                ) : (
                  <div className="dz-inline">
                    <Seg
                      value={draft.subject.type}
                      label="Subject"
                      onChange={(type) => set({ subject: type === "record" ? { type, guestId: null, source: draft.subject.source || sources?.sources[0]?.key || "", recordId: null } : { type, guestId: null } })}
                      options={[
                        { value: "guest", label: "A guest" },
                        { value: "record", label: "A record" },
                        { value: "none", label: "No guest" },
                      ]}
                    />
                    {draft.subject.type === "record" && (
                      <>
                        <Select value={draft.subject.source ?? ""} onChange={(source) => set({ subject: { ...draft.subject, source, recordId: null } })} options={(sources?.sources ?? []).map((s) => ({ value: s.key, label: s.label }))} aria-label="Kind of record" />
                        {draft.subject.source && <RecordPicker source={draft.subject.source} value={draft.subject.recordId} onChange={(recordId) => set({ subject: { ...draft.subject, recordId } })} aria-label="Record" />}
                      </>
                    )}
                    {draft.subject.type === "guest" && <Select value={draft.subject.guestId ?? ""} onChange={(guestId) => set({ subject: { type: "guest", guestId: guestId || null } })} options={guestOptions} aria-label="Guest" />}
                    {draft.subject.type === "guest" && (
                      <button
                        type="button"
                        className="btn-small"
                        onClick={() => (!dirty || window.confirm("Your changes to this scenario are not saved. Open Customers anyway?")) && onEditCustomer(draft.subject.guestId)}
                        title={draft.subject.guestId ? "Edit this guest: phone, email, stay, rehearsal answers" : "Add your own customer in Designer → Customers"}
                      >
                        {draft.subject.guestId ? <PencilLine size={13} aria-hidden="true" /> : <UserPlus size={13} aria-hidden="true" />} {draft.subject.guestId ? "Edit" : "New customer"}
                      </button>
                    )}
                  </div>
                )}
              </Field>
            </div>
            {draft.trigger.type === "request" && (
              <Field label={`${names.agentName("concierge")} starts it when a guest asks for`} hint="A few words about the request: the concierge matches what guests say against it, and runs this instead of the generic Guest request." wide>
                <TextArea value={draft.trigger.when ?? ""} onChange={(when) => set({ trigger: { ...draft.trigger, when } })} placeholder="Their car brought from valet parking to the hotel entrance" maxLength={300} rows={2} />
              </Field>
            )}
            {draft.trigger.type === "signal" && (
              <div className="dz-row">
                <Field label="Kind of signal">
                  <Select value={draft.trigger.signal?.kind ?? "any"} onChange={(kind) => set({ trigger: { ...draft.trigger, signal: { match: draft.trigger.signal?.match ?? "", kind } } })} options={SIGNAL_KINDS} />
                </Field>
                <Field label="When its title mentions" hint="Words or phrases separated by commas, e.g. cold room, freezer. Today's signals are in Platform → Autonomous operations.">
                  <TextInput value={draft.trigger.signal?.match ?? ""} onChange={(match) => set({ trigger: { ...draft.trigger, signal: { kind: draft.trigger.signal?.kind ?? "any", match } } })} placeholder="chiller, cold room" maxLength={80} />
                </Field>
              </div>
            )}
            {draft.trigger.type === "record" && (
              <RecordTrigger
                record={draft.trigger.record ?? { source: "", filters: [], every: 60, max: 3, armed: false }}
                onChange={(record) => set({ trigger: { ...draft.trigger, record }, subject: { type: "record", guestId: null, source: record.source, recordId: null } })}
                saved={JSON.parse(baseline)}
                watch={data.watches?.[draft.id]}
                onWatch={onReload}
              />
            )}
            {draft.trigger.type === "clock" && <ClockTrigger trigger={draft.trigger} onChange={(trigger) => set({ trigger })} saved={savedTrigger} />}
            {draft.trigger.type === "event" && <EventTrigger trigger={draft.trigger} onChange={(trigger) => set({ trigger })} saved={savedTrigger} />}
            <FlowProblems list={triggerIssues} />
          </div>
          <Problems errors={problems.errors} warnings={problems.warnings} />
          <ol className="dz-steps">
            {draft.steps.map((step, i) => (
              <StepCard
                key={step.id}
                step={step}
                index={i}
                count={draft.steps.length}
                open={openId === step.id}
                onToggle={() => setOpenId(openId === step.id ? null : step.id)}
                onMove={(delta) => moveStep(i, delta)}
                onDelete={() => setDraft((d) => ({ ...d, steps: removeStep(d.steps, step.id) }))}
                set={(patch) => setStep(step.id, patch)}
                draft={draft}
                data={data}
                names={names}
                agentOptions={agentOptions}
                peopleOptions={peopleOptions}
                mark={markOf(step.id)}
                flowProps={flowProps}
              />
            ))}
          </ol>
          {ADD_GROUPS.map((g) => (
            <div key={g.label} className={`dz-add${g.types[0]?.[1].flow || g.types[0]?.[1].power ? " dv-add-flow" : ""}`} role="group" aria-label={g.label}>
              <span>{g.label}</span>
              {g.types.map(([type, { label, icon: Icon }]) => (
                <button key={type} type="button" className="btn-small" disabled={draft.steps.length >= MAX_STEPS} title={HINTS[type]} onClick={() => addStep(type)}>
                  <Icon size={13} aria-hidden="true" /> {label}
                </button>
              ))}
            </div>
          ))}
          <p className="dz-tokens">
            Placeholders: {data.placeholders.join(" ")}
            {aboutRecord ? " {record} {record.<Field>}" : ""}
            {draft.trigger.type === "event" ? " {event} {record.<detail>}" : ""} and any captured label, e.g. {"{Delivery time}"} or a chosen vendor's {"{Vendor ETA}"}. A platform action or an AI agent job also gives its summary as {"{its step name}"}, and set values each value by its name.
          </p>
        </div>
      </section>

      <aside className="panel dz-side" aria-label="Flow and runs">
        <header className="panel-head">
          <GitBranch size={16} aria-hidden="true" /> Flow
          <span className="panel-sub">click a step to edit it</span>
        </header>
        <div className="dz-map-wrap">
          <FlowMap
            steps={draft.steps}
            names={names}
            openId={openId}
            onOpen={(id) => {
              setOpenId(id);
              document.getElementById(`dz-step-${id}`)?.scrollIntoView({ behavior: "smooth", block: "nearest" });
            }}
          />
        </div>
        <div className="dz-run-panel">
          <div className="dz-block-head">
            <Play size={14} aria-hidden="true" /> Run it
            <small>Uses the saved version; calls follow the Operations center setting (AI stand-ins or real phones), except contacts set to always ring their real phone or always be an AI.</small>
          </div>
          {draft.id ? <RunBox scenario={JSON.parse(baseline)} guests={guests} disabled={dirty} onRun={async (guestId, recordId) => onOpenWorkflow((await api.runScenario(draft.id, guestId, recordId)).id)} /> : <p className="dz-muted">Save the scenario to run it.</p>}
          <div className="dz-block-head dz-runs-head">
            <Clock3 size={14} aria-hidden="true" /> Recent runs
            <small>Saved in Azure SQL</small>
          </div>
          {runs.length === 0 && <p className="dz-muted">No runs yet.</p>}
          <ol className="dz-runs">
            {runs.map((r) => {
              const [label, tone] = STATUS[r.status] ?? [r.status === "running" ? "Running" : r.status, r.status === "running" ? "live" : "muted"];
              const open = missionIds.has(r.runId);
              return (
                <li key={r.runId}>
                  <button type="button" className="dz-run-item" disabled={!open} onClick={() => onOpenWorkflow(r.runId)} title={open ? "Open the mission" : "This mission is no longer in the app"}>
                    <span className="dz-run-top">
                      <time>{timeOfDay(r.startedAt)}</time>
                      <span className={`chip chip-${tone}`}>{label}</span>
                      {r.mode && <small>{r.mode === "ai" ? "AI stand-ins" : r.mode === "mixed" ? "AI + real phone" : "real phones"}</small>}
                    </span>
                    {r.guestName && <small>{r.guestName}</small>}
                    {r.path && <small className="dz-run-path">{r.path}</small>}
                  </button>
                </li>
              );
            })}
          </ol>
        </div>
      </aside>
    </>
  );
}

function BuiltInView({ builtIn, data, team, onEditContact }) {
  const lead = agentOf(team, builtIn.lead);
  const names = useNames(data, team);
  return (
    <section className="panel dz-editor dz-builtin" aria-label="Built-in scenario">
      <div className="dz-editor-head">
        <span className={`dz-lead tone-${lead?.tone ?? "blue"}`}>
          <Lock size={17} aria-hidden="true" />
        </span>
        <h2>{builtIn.label}</h2>
        <span className="chip chip-muted">Built-in</span>
      </div>
      <div className="dz-editor-body">
        <p className="dz-builtin-text">{builtIn.description}</p>
        <div className="dz-facts">
          <span>
            <Clock3 size={14} aria-hidden="true" /> {builtIn.trigger}
          </span>
          <span>Led by {lead?.name}</span>
        </div>
        <div className="dz-block">
          <div className="dz-block-head">
            <PhoneCall size={14} aria-hidden="true" /> Who it calls and emails
            <small>Change their names, phones, emails and rehearsal voices in Contacts; the scenario uses them on its next run.</small>
          </div>
          <div className="dz-people">
            {builtIn.contacts.map((key) => {
              const c = names.contacts[key];
              return (
                <button key={key} type="button" className="dz-person" onClick={() => onEditContact(key)}>
                  <strong>{c?.name ?? key}</strong>
                  <small>
                    {c?.role}
                    {c?.organisation ? ` · ${c.organisation}` : ""}
                  </small>
                  <small>{c?.answer === "phone" ? `Always real phone · ${c.phone}` : c?.phone || "no phone number"}</small>
                </button>
              );
            })}
          </div>
        </div>
        <div className="dz-block">
          <div className="dz-block-head">
            <ListChecks size={14} aria-hidden="true" /> Steps
          </div>
          <ol className="dz-builtin-steps">
            {builtIn.steps.map((s, i) => (
              <li key={i}>
                <span>{s.actor.startsWith("human:") ? (names.contacts[s.actor.slice(6)]?.name ?? "A person") : s.actor === "booking" ? "Booking system" : names.agentName(s.actor)}</span>
                {s.title}
              </li>
            ))}
          </ol>
          <p className="dz-muted">Built-in scenarios have custom logic (policies, inventory, purchase orders), so their flow is fixed. To change the flow, design your own scenario: duplicate an example on the left and edit it.</p>
        </div>
      </div>
    </section>
  );
}

// ---------- page ----------
/**
 * `focus` opens a process: a designed one by its id, a built-in one as "builtin:<type>" (from Agent 360 or the RACI).
 * `handoff` ({ trigger }) opens a new process that starts on an event, from Integration Hub › Events.
 */
export default function ScenarioStudio({ data, team, guests, config, readOnly, onOpenWorkflow, onEditContact, onEditCustomer, onReload, missionIds, focus = null, handoff = null, onHandoffUsed }) {
  // The running edition's scenarios: the hotel's own and its industry pack's; other editions' only on request.
  const edition = config?.industry?.id ?? "hospitality";
  const otherEdition = (s) => Boolean(s.industry) && s.industry !== edition;
  const [showOther, setShowOther] = useState(false);
  const known = (id) => Boolean(id) && (id.startsWith("builtin:") ? data.builtIns.some((b) => `builtin:${b.type}` === id) : data.scenarios.some((s) => s.id === id));
  const first = () => (data.scenarios.find((s) => !otherEdition(s)) ?? data.scenarios[0])?.id ?? `builtin:${data.builtIns[0]?.type}`;
  // A process handed over as the page opens starts as a new, unsaved one.
  const [handed] = useState(() => (handoff ? eventScenario(data, handoff, eventsNow()) : null));
  const [selected, setSelected] = useState(() => (handed ? "new" : known(focus) ? focus : first()));
  const [unsaved, setUnsaved] = useState(handed);
  const [editorMode, setEditorMode] = useState("form");
  const [newKey, setNewKey] = useState(0);
  const current = selected === "new" ? unsaved : data.scenarios.find((s) => s.id === selected);
  const builtIn = selected.startsWith("builtin:") ? data.builtIns.find((b) => `builtin:${b.type}` === selected) : null;
  const others = data.scenarios.filter(otherEdition);
  const listed = showOther ? data.scenarios : data.scenarios.filter((s) => !otherEdition(s) || s.id === selected);

  useEffect(() => {
    if (selected !== "new" && selected !== "templates" && !selected.startsWith("builtin:") && !data.scenarios.some((s) => s.id === selected)) setSelected(first());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data.scenarios, data.builtIns, selected]);

  const [newNotes, setNewNotes] = useState(() => (handed ? ["It starts on its own once you switch it on under “Starts”: until then it is off."] : []));
  // A handed-over process is used once.
  useEffect(() => {
    if (handoff) onHandoffUsed?.();
  }, [handoff, onHandoffUsed]);
  const startNew = (draft, notes = []) => {
    setUnsaved(draft);
    setNewNotes(notes.filter(Boolean));
    setNewKey((n) => n + 1);
    setSelected("new");
  };

  // A whole process from plain words: the AI drafts it, the presenter reviews it in the editor and saves it.
  const [aiOpen, setAiOpen] = useState(false);
  const [describe, setDescribe] = useState("");
  const [drafting, setDrafting] = useState(false);
  const [draftError, setDraftError] = useState(null);
  async function draftWithAi() {
    setDrafting(true);
    setDraftError(null);
    try {
      const { scenario, warnings } = await api.draftScenario(describe);
      startNew({ ...scenario, id: null }, warnings ?? []);
      setAiOpen(false);
      setDescribe("");
    } catch (err) {
      setDraftError(err.message);
    } finally {
      setDrafting(false);
    }
  }

  return (
    <div className="dz-scenarios">
      <aside className="panel dz-list" aria-label="Scenarios">
        <header className="panel-head">
          <Sparkles size={16} aria-hidden="true" /> Your scenarios
          <button type="button" className="btn-small" disabled={readOnly} onClick={() => startNew(blankScenario(data))}>
            <Plus size={13} aria-hidden="true" /> New
          </button>
        </header>
        <div className="dz-ai-draft">
          {aiOpen ? (
            <>
              <TextArea
                value={describe}
                onChange={setDescribe}
                rows={5}
                maxLength={1200}
                placeholder="Describe the process: what starts it, who does what, how it ends. E.g. When a cold room is predicted to fail, the operations agent calls the refrigeration contractor to book a visit, records a Dynamics 365 task and emails the executive chef the plan."
              />
              {draftError && <div className="dz-problem is-error">{draftError}</div>}
              <div className="dz-ai-actions">
                <ExampleButton examples={processExamples(config?.industry, data)} onPick={setDescribe} disabled={drafting} />
                <button type="button" className="btn-primary" disabled={drafting || describe.trim().length < 20} onClick={draftWithAi}>
                  {drafting ? <LoaderCircle size={14} className="spin" aria-hidden="true" /> : <Sparkles size={14} aria-hidden="true" />} {drafting ? "Designing…" : "Design it"}
                </button>
                <button type="button" className="btn-small" disabled={drafting} onClick={() => setAiOpen(false)}>
                  Close
                </button>
              </div>
            </>
          ) : (
            <button type="button" className="dz-ai-open" disabled={readOnly} onClick={() => setAiOpen(true)}>
              <Wand2 size={14} aria-hidden="true" /> Describe a process: the AI designs it
            </button>
          )}
        </div>
        <button type="button" className={`dz-ai-open dp-templates-open${selected === "templates" ? " is-selected" : ""}`} onClick={() => setSelected("templates")}>
          <LayoutTemplate size={14} aria-hidden="true" /> Start from a ready-made process
        </button>
        <ol className="dz-items">
          {selected === "new" && (
            <li>
              <button type="button" className="dz-item is-selected">
                <span className="dz-item-icon tone-green">
                  <Plus size={15} aria-hidden="true" />
                </span>
                <span className="dz-item-text">
                  <strong>{unsaved?.name || "New scenario"}</strong>
                  <small>Not saved yet</small>
                </span>
              </button>
            </li>
          )}
          {listed.map((s) => {
            const lead = agentOf(team, s.leadAgent);
            return (
              <li key={s.id}>
                <button type="button" className={`dz-item${selected === s.id ? " is-selected" : ""}`} onClick={() => setSelected(s.id)}>
                  <span className={`dz-item-icon tone-${lead?.tone ?? "blue"}`}>
                    {lead ? <Avatar look={agentLook(lead)} /> : <Sparkles size={15} aria-hidden="true" />}
                  </span>
                  <span className="dz-item-text">
                    <strong>{s.name}</strong>
                    <small>
                      {lead?.name} · {s.steps.length} steps · {listTrigger(s.trigger)}
                      {s.industry && <em className="dz-industry">{s.industry}</em>}
                    </small>
                  </span>
                </button>
              </li>
            );
          })}
          {data.scenarios.length === 0 && selected !== "new" && <li className="panel-empty">No scenarios yet: start a new one.</li>}
          {others.length > 0 && (
            <li>
              <button type="button" className="link-button dz-other-editions" onClick={() => setShowOther(!showOther)} aria-pressed={showOther}>
                {showOther ? "Hide" : "Show"} {others.length} {others.length === 1 ? "scenario" : "scenarios"} of other industry editions
              </button>
            </li>
          )}
        </ol>
        <header className="panel-head dz-list-sub">
          <Lock size={15} aria-hidden="true" /> Built-in scenarios
          <span className="panel-sub">edit their contacts</span>
        </header>
        <ol className="dz-items">
          {data.builtIns.map((b) => (
            <li key={b.type}>
              <button type="button" className={`dz-item dz-item-builtin${selected === `builtin:${b.type}` ? " is-selected" : ""}`} onClick={() => setSelected(`builtin:${b.type}`)}>
                <span className="dz-item-text">
                  <strong>{b.label}</strong>
                  <small>{b.trigger}</small>
                </span>
              </button>
            </li>
          ))}
        </ol>
      </aside>

      {builtIn && <BuiltInView builtIn={builtIn} data={data} team={team} onEditContact={onEditContact} />}
      {selected === "templates" && <TemplatesGallery edition={edition} scenarios={data.scenarios.filter((s) => !otherEdition(s))} runs={data.runs} onUse={(scenario, notes) => startNew({ ...clone(scenario), id: null }, notes ?? [])} />}
      {current && (
        <ScenarioEditor
          key={selected === "new" ? `new-${newKey}` : current.id}
          saved={current}
          notes={selected === "new" ? newNotes : []}
          data={data}
          team={team}
          guests={guests}
          hotelName={config.hotelName}
          readOnly={readOnly}
          mode={editorMode}
          setMode={setEditorMode}
          missionIds={missionIds}
          edition={edition === "telecom" ? "telecom" : "hospitality"}
          editionId={edition}
          terms={config?.industry?.terms ?? null}
          onReload={onReload}
          onOpenWorkflow={onOpenWorkflow}
          onEditCustomer={onEditCustomer}
          onSaved={async (scenario) => {
            await onReload();
            setUnsaved(null);
            setSelected(scenario.id);
          }}
          onDeleted={async () => {
            await onReload();
            setUnsaved(null);
            setSelected(data.scenarios.find((s) => s.id !== current.id)?.id ?? `builtin:${data.builtIns[0]?.type}`);
          }}
          onDuplicate={(draft) => startNew({ ...clone(draft), id: null, version: undefined, createdAt: undefined, updatedAt: undefined, name: `Copy of ${draft.name}`.slice(0, 80) })}
        />
      )}
    </div>
  );
}
