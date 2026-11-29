import { AGENTS } from "../personas.js";
import { crm, hotelToday } from "../crm.js";
import { designer } from "../designer.js";
import { designerData, sourcesFor } from "../designer-data.js";
import { networkAlarms } from "../network-alarms.js";
import { defineAction } from "../platform-actions.js";
import { dayOf, workflows } from "../workflows.js";
import { actorName, asPerson, clip, edition, fail, matcher, missionOf, plural, top } from "./kit.js";

/**
 * Processes and missions: the processes designed in the Designer, started as a person starts them there (the lead
 * agent's job rules apply to whoever starts it), with what the starter hands over; and the missions they run as, with
 * their steps and what they recorded.
 */

const FINAL = new Set(["completed", "rejected", "cancelled"]);
const WAITING = new Set(["awaiting_approval", "waiting_call", "waiting_handoff"]);
const TRIGGER = { manual: "started by a person", clock: "on the clock", request: "when a customer asks", signal: "on a signal or an alarm", d365: "on a Dynamics 365 booking event", record: "for each new matching Dynamics 365 record", event: "when something happens" };
const lower = (value) => String(value ?? "").trim().toLowerCase();
const agentName = (key) => AGENTS[key]?.name ?? key ?? null;
const missionLink = (id) => `/?mission=${encodeURIComponent(id)}`;

/** A designed process of this edition by its ID or its name. */
function processOf(given) {
  const all = designer.editionScenarios();
  const key = clip(given, 120);
  return all.find((s) => s.id === key.toUpperCase()) ?? all.find((s) => lower(s.name) === lower(key)) ?? null;
}

/** What a process is about: nothing, a guest (or customer), or a record of a list. */
function aboutOf(s) {
  if (s.subject?.type === "guest") return { kind: "guest", fixed: s.subject.guestId ?? null };
  if (s.subject?.type === "record") return { kind: "record", list: s.subject.source, listName: sourcesFor(edition()).find((x) => x.key === s.subject.source)?.label ?? s.subject.source, fixed: s.subject.recordId ?? null };
  return { kind: "none" };
}

/** What the starter hands over: { label: value }, as a sub-process step hands its inputs. */
function inputsOf(value) {
  if (value === undefined || value === null) return {};
  if (typeof value !== "object" || Array.isArray(value)) throw fail(400, "Give the inputs as labels and values, for example { \"Order\": \"SO-26-4100\" }");
  return Object.fromEntries(
    Object.entries(value)
      .slice(0, 12)
      .map(([k, v]) => [clip(k, 40).replace(/[{}]/g, ""), clip(typeof v === "object" && v !== null ? JSON.stringify(v) : v, 400)])
      .filter(([k, v]) => k && v),
  );
}

/** A mission as a list shows it. */
const missionRow = (w) => ({ id: w.id, title: w.title, kind: w.label, lead: agentName(w.lead), status: w.status, now: w.statusText ?? null, about: w.guestName ?? null, startedAt: w.createdAt, updatedAt: w.updatedAt, practice: Boolean(w.data?.autopilot) });

defineAction({
  id: "process.list",
  module: "Processes",
  title: "List designed processes",
  description: "The processes designed for this edition in the Designer: what each does, how it starts, its lead agent, what it is about (a customer, a record or nothing) and the inputs it expects to be handed.",
  inputs: [{ key: "search", label: "Words in its name or description", type: "text", max: 80 }],
  outputs: [{ key: "processes", label: "The processes", type: "list" }],
  risk: "read",
  permission: "view.operations",
  agentOp: null,
  async run(input) {
    const match = matcher(input.search);
    const list = designer
      .editionScenarios()
      .filter((s) => !match || match(`${s.name} ${s.description ?? ""} ${s.id}`))
      .sort((a, b) => a.name.localeCompare(b.name));
    const processes = top(list).map((s) => ({ id: s.id, name: s.name, description: clip(s.description, 300) || null, starts: TRIGGER[s.trigger?.type] ?? "started by a person", lead: agentName(s.leadAgent), about: aboutOf(s), inputs: s.known ?? [], steps: s.steps?.length ?? 0 }));
    return { summary: `${plural(list.length, "designed process", "designed processes")}${input.search ? ` matching “${clip(input.search, 40)}”` : ""}${list.length > processes.length ? ` (the first ${processes.length})` : ""}`, data: { total: list.length, processes } };
  },
});

defineAction({
  id: "process.start",
  module: "Processes",
  title: "Start a designed process",
  description: "Starts a process designed in the Designer as a mission, as Run does there: its lead agent's job rules apply to whoever starts it. The inputs are handed over to its steps as captured values ({Label} in its wording).",
  inputs: [
    { key: "process", label: "Process", type: "text", required: true, max: 120, help: "Its ID (SC-…) or its name, as process.list gives them" },
    { key: "inputs", label: "Inputs", type: "json", help: 'What it is handed, as labels and values, for example { "Order": "SO-26-4100", "Reason": "Client asked for an earlier date" }' },
    { key: "guest", label: "Customer (for a process about one)", type: "text", max: 20, help: "The guest's or customer's ID, such as G1001" },
    { key: "record", label: "Record (for a process about one)", type: "text", max: 60, help: "The record's ID in the process's list, such as SO-26-4100" },
  ],
  outputs: [
    { key: "missionId", label: "The mission's ID" },
    { key: "status", label: "Its status" },
  ],
  risk: "write",
  permission: "missions.start",
  agentOp: "handoff.start",
  async run(input, ctx) {
    const s = processOf(input.process);
    if (!s) throw fail(400, `There is no designed process “${clip(input.process, 80)}” in this edition (Designer)`);
    const about = aboutOf(s);
    let guest = null;
    let record = null;
    if (about.kind === "guest") {
      guest = crm.get(about.fixed ?? clip(input.guest, 20).toUpperCase());
      if (!guest) throw fail(400, `“${s.name}” is about a customer: give the customer's ID (guest)`);
    }
    if (about.kind === "record") {
      const id = about.fixed ?? clip(input.record, 60);
      if (!id) throw fail(400, `“${s.name}” is about a record of ${about.listName}: give its ID (record)`);
      record = await designerData.record(about.list, id);
      if (!record) throw fail(400, `${id} was not found in ${about.listName}`);
    }
    const inputs = inputsOf(input.inputs);
    const handed = Object.keys(inputs);
    const lead = agentName(s.leadAgent);
    if (ctx.practice) return { summary: `Would start “${s.name}” (lead: ${lead})${guest ? ` about ${guest.fullName}` : record ? ` about ${record.name}` : ""}${handed.length ? `, handing over ${handed.join(", ")}` : ""}`, data: { practice: true, process: { id: s.id, name: s.name, lead }, about: guest ? guest.fullName : (record?.name ?? null), inputs } };
    const w = missionOf(ctx);
    // A runbook a person runs by hand carries its industry pack's sample alarm, as the Designer's Run does.
    const sample = ctx.identity && !ctx.agent ? networkAlarms.sampleFor(s) : null;
    const started = await asPerson(ctx, () =>
      workflows.start("custom", {
        scenario: handed.length ? { ...s, known: [...new Set([...(s.known ?? []), ...handed])] } : s,
        guest,
        record,
        trigger: ctx.identity ? "operator" : (w?.trigger ?? "operator"),
        alarm: sample ? { id: null, text: sample, channel: "console", from: null } : null,
        autopilot: Boolean(w?.data?.autopilot),
        handoff: handed.length ? { from: actorName(ctx), title: `Handed over by ${actorName(ctx)}${w ? ` (${w.id})` : ""}`, answers: inputs } : null,
      }),
    );
    return { summary: `Started “${s.name}” as mission ${started.id} (lead: ${lead})`, data: { missionId: started.id, title: started.title, status: started.status, lead }, link: missionLink(started.id) };
  },
});

defineAction({
  id: "mission.list",
  module: "Processes",
  title: "List missions",
  description: "The missions (the work the AI agents and people do together): running now, waiting for a person or a call, needing attention, or today's.",
  inputs: [
    { key: "status", label: "Which", type: "enum", options: [{ value: "running", label: "Running" }, { value: "waiting", label: "Waiting for a person or a call" }, { value: "attention", label: "Needing a person (stopped or failed)" }, { value: "today", label: "Started or finished today" }, { value: "all", label: "All" }], default: "running" },
    { key: "search", label: "Words in its title, ID or customer", type: "text", max: 80 },
    { key: "limit", label: "At most", type: "integer", min: 1, max: 25, default: 15 },
  ],
  outputs: [{ key: "missions", label: "The missions", type: "list" }],
  risk: "read",
  permission: "view.operations",
  agentOp: null,
  async run(input) {
    const which = input.status ?? "running";
    const today = hotelToday();
    const keep = {
      running: (w) => !FINAL.has(w.status),
      waiting: (w) => WAITING.has(w.status),
      attention: (w) => ["needs_attention", "failed"].includes(w.status),
      today: (w) => dayOf(w.createdAt) === today || dayOf(w.updatedAt) === today,
      all: () => true,
    }[which];
    const match = matcher(input.search);
    const list = workflows
      .list()
      .filter((w) => !w.data?.autopilot && keep(w))
      .filter((w) => !match || match(`${w.id} ${w.title} ${w.label} ${w.guestName ?? ""}`));
    const missions = list.slice(0, input.limit ?? 15).map(missionRow);
    return { summary: `${plural(list.length, "mission")} ${{ running: "running", waiting: "waiting", attention: "needing a person", today: "today", all: "in all" }[which]}${input.search ? ` matching “${clip(input.search, 40)}”` : ""}`, data: { total: list.length, missions } };
  },
});

defineAction({
  id: "mission.get",
  module: "Processes",
  title: "A mission's status, steps and what it recorded",
  description: "One mission: its status and what it waits for, its steps with their outcomes, what its calls, people, partners and data checks recorded, and what the access policy held back.",
  inputs: [{ key: "id", label: "Mission", type: "text", required: true, max: 20, placeholder: "WF-1A2B3C" }],
  outputs: [
    { key: "status", label: "Its status" },
    { key: "steps", label: "Its steps", type: "list" },
    { key: "recorded", label: "What it recorded", type: "object" },
  ],
  risk: "read",
  permission: "view.operations",
  agentOp: null,
  async run(input) {
    const w = workflows.get(clip(input.id, 20).toUpperCase());
    if (!w) throw fail(400, `There is no mission ${clip(input.id, 20)}`);
    const recorded = Object.assign({}, ...(w.data?.log ?? []).filter((e) => e.answers && typeof e.answers === "object").map((e) => e.answers));
    const data = {
      ...missionRow(w),
      startedBy: w.startedBy?.name ?? null,
      process: w.data?.scenario?.name ?? null,
      steps: top((w.steps ?? []).filter((s) => s.status !== "pending" || s.detail), 25).map((s) => ({ title: clip(s.title, 160), status: s.status, detail: clip(s.detail, 300) || null, at: s.at ?? null })),
      recorded: Object.fromEntries(Object.entries(recorded).slice(0, 30).map(([k, v]) => [k, clip(v, 400)])),
      waitingFor: (w.access?.pending ?? []).map((p) => ({ what: clip(p.what, 160), who: p.assignee ?? p.nominee ?? null, since: p.at ?? null })),
      heldBack: (w.access?.blocked ?? []).slice(-5).map((b) => clip(b.text, 200)),
      crmCase: w.crm?.case?.number ?? null,
    };
    return { summary: `${w.id} · ${w.title}: ${w.status.replace(/_/g, " ")}${w.statusText ? ` (${clip(w.statusText, 160)})` : ""}`, data, link: missionLink(w.id) };
  },
});
