import { config } from "./config.js";
import { crm, hotelToday } from "./crm.js";
import { AGENTS, CONTACTS, organisationOf, ownOrganisation } from "./personas.js";
import { PLAYBOOKS, TOOL_OPS, workflows } from "./workflows.js";
import { BUILT_IN_INFO, designer, VOICES } from "./designer.js";
import { agentAccess, limitText, MODE_LABEL, OPERATION, OPERATIONS } from "./agent-access.js";
import { approvers as designatedApprovers } from "./approvers.js";
import { agentJobs, JOB_SOURCES, sourceOf } from "./agent-jobs.js";
import { agentMemory, briefText } from "./agent-memory.js";
import { agentHistory, agentOps } from "./agent-ops.js";
import { autonomy } from "./autonomy.js";
import { autopilot } from "./autopilot.js";
import { todayLedger } from "./value.js";
import { access } from "./access.js";
import { BUILT_IN_SKILLS, SKILLS } from "./skills.js";
import { TOOL_ACCESS, TOOLS } from "./agent.js";
import { toolDoing } from "./tool-phrases.js";
import { designedStepTitle, jobsFor, jobSubjects, PRIORITIES } from "./job-board.js";
import { inbox } from "./inbox.js";
import { dynamics } from "./dynamics.js";
import { fabric } from "./fabric.js";

/**
 * The hybrid workforce: AI agents do the work by workflow, within their permissions and with their memory; people
 * approve, decide and stay accountable at defined points; Dynamics 365 and Microsoft Fabric keep the record. This module
 * reads it back from the live data: the operating model (today's flow from signals to value, who does what in every
 * process, the roster with each agent's people and real examples) and Agent 360 (one agent's whole configuration).
 */

const FINAL = new Set(["completed", "rejected", "cancelled"]);
const DAY = new Intl.DateTimeFormat("en-CA", { timeZone: config.hotel.timeZone });
const dayOf = (iso) => {
  const t = Date.parse(iso ?? "");
  return Number.isFinite(t) ? DAY.format(t) : "";
};
const seconds = (from, to) => {
  const ms = Date.parse(to ?? "") - Date.parse(from ?? "");
  return Number.isFinite(ms) && ms >= 0 ? Math.round(ms / 1000) : null;
};
const qar = (n) => `QAR ${Math.round(n).toLocaleString("en-US")}`;
const nameOf = (key) => AGENTS[key]?.name ?? key;
const skillsOf = (key) => AGENTS[key]?.skills ?? BUILT_IN_SKILLS[key] ?? [];
const median = (list) => {
  if (!list.length) return null;
  const sorted = [...list].sort((a, b) => a - b);
  return sorted[Math.floor((sorted.length - 1) / 2)];
};
// Decisions the app made by itself (an expiry, a restart, a cancelled mission) are not a person's.
const byPerson = (by) => Boolean(by) && !/^(the |no longer)/i.test(by);

/**
 * The people in each built-in process, at the step where they come in: A owns the outcome or approves, C is consulted
 * (an agent phones them for an answer or the work), I is informed. "guest", "waitlist" and "colleague" are roles.
 */
const PEOPLE = {
  airport_transfer: [
    { step: "vendor_call", who: "transport_vendor", raci: "C", does: "confirms the car and the chauffeur on the phone" },
    { step: "approval", agent: "finance", who: "finance_manager", raci: "A", get does() { return `approves the purchase order above QAR ${config.finance.approvalThreshold}`; } },
    { step: "guest_email", who: "guest", raci: "I", does: "gets the chauffeur's details" },
  ],
  maintenance: [
    { step: "dispatch_call", who: "duty_engineer", raci: "A", does: "accepts the job, fixes it and gives the time" },
    { step: "work_order_email", who: "engineering_team", raci: "I", does: "receives the work order" },
    { step: "guest_call", who: "guest", raci: "I", does: "hears when the engineer comes" },
  ],
  it_incident: [
    { step: "escalation_call", who: "it_oncall", raci: "A", does: "takes the escalation when automated fixes are not enough" },
    { step: "incident_email", who: "it_servicedesk", raci: "I", does: "gets the incident record" },
    { step: "guest_email", who: "guest", raci: "I", does: "gets a premium Wi-Fi pass" },
  ],
  staff_cover: [
    { step: "offer_calls", who: "staff_maria", raci: "C", does: "accepts or declines the shift" },
    { step: "offer_calls", who: "staff_joseph", raci: "C", does: "accepts or declines the shift" },
    { step: "supervisor_email", who: "hr_manager", raci: "A", does: "owns the roster (copied on the cover)" },
    { step: "supervisor_email", who: "housekeeping_supervisor", raci: "I", does: "is briefed on the cover" },
  ],
  late_arrival: [
    { step: "guest_call", who: "guest", raci: "C", does: "says whether they are still coming" },
    { step: "guest_call", who: "chauffeur", raci: "C", does: "joins the call when the guest can't find the driver" },
    { step: "pickup", who: "transport_vendor", raci: "C", does: "moves the airport pickup" },
    { step: "emails", who: "front_office_manager", raci: "A", does: "gets the outcome: room held, no-show or rescue" },
    { step: "release", who: "revenue_manager", raci: "I", does: "hears about the released room-nights" },
  ],
  waitlist_offer: [
    { step: "offer_call", who: "waitlist", raci: "C", does: "accepts or declines the room" },
    { step: "revenue_email", who: "revenue_manager", raci: "A", does: "gets the recovered revenue" },
  ],
  late_checkout: [
    { step: "guest_call", who: "guest", raci: "C", does: "agrees a check-out plan" },
    { step: "charge", who: "front_office_manager", raci: "A", does: "owns late check-out fees and waivers" },
    { step: "housekeeping", who: "housekeeping_supervisor", raci: "I", does: "re-plans the room" },
  ],
  guest_request: [
    { step: "assign_call", who: "colleague", raci: "C", does: "takes the job: picked from the contacts for each request" },
    { step: "assign_call", who: "front_office_manager", raci: "A", does: "the duty manager: takes it when nobody else can" },
    { step: "guest_call", who: "guest", raci: "I", does: "hears who does it and when" },
  ],
  facility_maintenance: [
    { step: "engineer_call", who: "duty_engineer", raci: "A", does: "agrees the work window and signs off the repair" },
    { step: "work_order_email", who: "engineering_team", raci: "I", does: "receives the plan" },
  ],
  frontier_medical: [
    { step: "doctor_call", who: "guest", raci: "C", does: "is called back with the doctor on the same call" },
    { step: "doctor_call", who: "oncall_doctor", raci: "A", does: "joins the guest's call and decides: a room visit or the emergency department" },
    { step: "duty_manager", who: "duty_manager", raci: "A", does: "owns the guest's care in the hotel (called at once in an emergency)" },
    { step: "room_support", who: "security_desk", raci: "I", does: "escorts the doctor from the lobby" },
    { step: "room_support", who: "housekeeping_supervisor", raci: "I", does: "sends blankets and water" },
    { step: "checkout_care", who: "front_office_manager", raci: "I", does: "sees tomorrow's check-out moved" },
  ],
  frontier_group: [
    { step: "partners_call", who: "travel_partner", raci: "C", does: "rebooks the group on the first flight home" },
    { step: "partners_call", who: "coach_partner", raci: "C", does: "joins the same call and sets the airport coach" },
    { step: "services", who: "fnb_team", raci: "I", does: "prepares the group dinner and the breakfast boxes" },
    { step: "confirmation", who: "guest", raci: "I", does: "the group lead gets the itinerary" },
    { step: "booking", who: "revenue_manager", raci: "I", does: "hears about the group block and its revenue" },
  ],
  frontier_occasion: [
    { step: "partners_call", who: "dhow_partner", raci: "C", does: "charters the boat and sets the boarding time" },
    { step: "partners_call", who: "florist", raci: "C", does: "joins the same call to dress the boat" },
    { step: "photographer", who: "photographer", raci: "I", does: "is booked by email" },
    { step: "in_house", who: "fnb_team", raci: "I", does: "prepares the chef's dinner on board" },
    { step: "in_house", who: "housekeeping_supervisor", raci: "I", does: "prepares the room surprise" },
    { step: "itinerary", who: "guest", raci: "I", does: "gets the itinerary (only the guest: it is a surprise)" },
  ],
};
// The agents who may lead a built-in process (most have one; a guest request goes to the agent its kind belongs to).
const LEADS = { guest_request: ["frontoffice", "operations", "transport", "finance", "it", "concierge"], facility_maintenance: ["operations", "it"], rate_change: ["concierge", "frontoffice"] };
const leadsOf = (type) => LEADS[type] ?? [PLAYBOOKS[type].lead];
const TRIGGER = { facility_maintenance: "An AI prediction on the building's sensors", rate_change: "A person asks the agent to change a rate in Microsoft Teams" };
const RACI_ORDER = { A: 0, C: 1, I: 2 };

function personOf(who) {
  if (who === "guest") return { key: "guest", name: "The guest", role: "Hotel guest", kind: "guest" };
  if (who === "waitlist") return { key: "waitlist", name: "The waitlisted guest", role: "Waitlisted guest", kind: "guest" };
  if (who === "colleague") return { key: "colleague", name: "The right colleague", role: "Hotel staff", kind: "staff" };
  const c = CONTACTS[who];
  if (!c) return null;
  return { key: who, name: c.name, role: c.role, organisation: organisationOf(c.organisation) ?? null, kind: !c.organisation || ownOrganisation(c.organisation) ? "staff" : "partner", answers: c.answer || null };
}

/** The steps of a built-in process as `key` sees them: when it may lead the process, the lead's steps are its own. */
function builtInSteps(playbook, key) {
  const leads = leadsOf(playbook.type).includes(key);
  return playbook.steps.map((s) => {
    const actor = leads && s.actor === playbook.lead ? key : s.actor;
    return { key: s.key, title: s.title, actor, kind: actorKind(actor), mine: actor === key };
  });
}

function actorKind(actor) {
  if (AGENTS[actor]) return "agent";
  if (String(actor).startsWith("human:")) return "person";
  return actor === "booking" ? "system" : "logic";
}

/** The people a built-in process involves, each with the agent who works with them. */
function builtInPeople(type, key = null) {
  const playbook = PLAYBOOKS[type];
  const steps = builtInSteps(playbook, key);
  return (PEOPLE[type] ?? [])
    .map((e) => {
      const step = steps.find((s) => s.key === e.step);
      const agent = e.agent ?? (step && AGENTS[step.actor] ? step.actor : playbook.lead);
      return { ...e, agent, stepTitle: step?.title ?? null, person: personOf(e.who) };
    })
    .filter((e) => e.person);
}

/** The people a designed workflow involves: those its agents phone (consulted) and message (informed). */
function designedPeople(s) {
  const out = [];
  for (const step of s.steps) {
    const title = step.title ? designedStepTitle(step) : null;
    if (step.type === "call") {
      out.push({ step: step.id, agent: step.agent, who: step.contact, raci: "C", does: title ? `answers: ${title}` : "answers the agent's call", stepTitle: title, person: personOf(step.contact) });
      if (step.partner?.contact) out.push({ step: step.id, agent: step.agent, who: step.partner.contact, raci: "C", does: "joins the call", stepTitle: title, person: personOf(step.partner.contact) });
    }
    if (step.type === "email" || step.type === "whatsapp" || step.type === "sms") out.push({ step: step.id, agent: step.agent, who: step.to, raci: "I", does: step.type === "email" ? `gets an email${step.subject ? `: ${designedStepTitle({ subject: step.subject })}` : ""}` : step.type === "sms" ? "gets a text message" : "gets a WhatsApp message", stepTitle: title, person: personOf(step.to) });
  }
  return out.filter((e) => e.person);
}

function designedTrigger(t) {
  if (t.type === "clock") return `Every day at ${t.at}`;
  if (t.type === "request") return `When a guest asks: ${t.when}`;
  if (t.type === "signal") return `On a ${t.signal?.kind === "any" ? "" : `${t.signal?.kind} `}signal${t.signal?.match ? ` about “${t.signal.match}”` : ""}`;
  if (t.type === "d365") return `When a booking is ${t.d365?.event === "changed" ? "changed" : "created"} in Dynamics 365`;
  return "Started by a person";
}

function designedSteps(s, key) {
  return s.steps.map((step) => ({ key: step.id, title: designedStepTitle(step), type: step.type, actor: step.agent ?? null, kind: step.agent ? "agent" : "logic", mine: step.agent === key }));
}

/** Roles from Access management, what each may do with missions and who holds them. */
function roleBook() {
  const active = access.view().assignments.filter((a) => a.active);
  return access.roles().map((r) => {
    const all = r.permissions.includes("*");
    const has = (p) => all || r.permissions.includes(p);
    return {
      id: r.id,
      name: r.name,
      colour: r.colour,
      builtIn: Boolean(r.builtIn),
      approvalLimit: r.approvalLimit ?? null,
      canStart: has("missions.start"),
      canApprove: has("missions.approve"),
      canManage: has("missions.manage"),
      holders: active.filter((a) => a.roleId === r.id).map((a) => ({ name: a.principalName, group: a.principalType === "group", members: a.members ?? null, until: a.expiresAt ?? null })),
    };
  });
}

const roleChip = (r) => ({ id: r.id, name: r.name, colour: r.colour, limit: r.approvalLimit, holders: r.holders });

/** Who may assign the agent work by hand under its rules: the roles named, or every role that may start missions. */
function assignersOf(rules, roles) {
  const list = rules.assigners ? roles.filter((r) => rules.assigners.includes(r.id)) : roles.filter((r) => r.canStart);
  return { anyone: !rules.assigners, roles: list.map(roleChip) };
}

// ---- Agent 360 ----

function channelsOf(key) {
  if (key === "concierge") {
    return [
      { key: "phone", label: "Hotel phone line", detail: "Answers guests' calls around the clock and calls them back" },
      { key: "avatar", label: "Lobby avatar", detail: "Talks with visitors face to face, including self check-in" },
      { key: "whatsapp", label: "WhatsApp", detail: "Chats with guests who message the hotel" },
      { key: "sms", label: "SMS", detail: "Answers guests' text messages" },
      { key: "email", label: "Email", detail: "Answers guests' emails to the hotel" },
    ];
  }
  const skills = skillsOf(key);
  const list = [];
  if (skills.includes("phone_call")) list.push({ key: "phone", label: "Phone calls", detail: "Phones colleagues, partners and guests for its missions" });
  if (skills.includes("email") || !skills.length) list.push({ key: "email", label: "Email", detail: "Sends work orders, confirmations and notices" });
  if (skills.includes("whatsapp")) list.push({ key: "whatsapp", label: "WhatsApp", detail: "Messages guests and partners" });
  if (skills.includes("sms")) list.push({ key: "sms", label: "SMS", detail: "Texts guests" });
  if (skills.includes("d365_case") || skills.includes("bookings")) list.push({ key: "crm", label: "Dynamics 365", detail: "Records its work as cases, tasks and booking updates" });
  return list;
}

/** The tools it uses on its calls and conversations, each with the permission that governs it. */
function toolsOf(key, ops) {
  const tools = new Map();
  const add = (name, where) => {
    const op = TOOL_ACCESS[name]?.[0] ?? TOOL_OPS[name]?.[0] ?? null;
    const entry = tools.get(name) ?? tools.set(name, { name, label: toolDoing(name, {}).replace(/…$/, ""), op, opLabel: op ? OPERATION[op].label : null, mode: op ? ops[op].mode : null, where: new Set() }).get(name);
    entry.where.add(where);
  };
  if (key === "concierge") for (const t of TOOLS) add(t.name, "Guest conversations");
  for (const p of Object.values(PLAYBOOKS)) {
    if (p.type === "custom") continue;
    const steps = builtInSteps(p, key);
    for (const def of Object.values(p.calls ?? {})) {
      // A call on a person's step (the manager's approval) is placed by the agent named for it; one on a step added while
      // the mission runs (an escalation) by the lead.
      const actor = steps.find((s) => s.key === def.step)?.actor;
      const caller = AGENTS[actor] ? actor : (PEOPLE[p.type]?.find((e) => e.step === def.step)?.agent ?? (leadsOf(p.type).includes(key) ? key : p.lead));
      if (!def.step || caller !== key) continue;
      for (const name of Object.keys(def.tools ?? {})) add(name, p.label);
      if (def.conference) add("add_to_call", p.label);
    }
  }
  for (const s of designer.scenarios()) if (s.steps.some((step) => step.type === "call" && step.agent === key)) add("record_outcome", s.name);
  return [...tools.values()].map((t) => ({ ...t, where: [...t.where] }));
}

/** Every process it leads or works in, step by step, with the people at each step. */
function workflowsOf(key) {
  const builtIn = Object.values(PLAYBOOKS)
    .filter((p) => p.type !== "custom")
    .map((p) => {
      const leads = leadsOf(p.type).includes(key);
      const steps = builtInSteps(p, key);
      if (!leads && !steps.some((s) => s.mine)) return null;
      const people = builtInPeople(p.type, key).map(({ person, ...e }) => ({ ...e, ...person, mine: e.agent === key }));
      return { id: `builtin:${p.type}`, kind: "builtin", type: p.type, label: p.label, role: leads ? "leads" : "part", trigger: BUILT_IN_INFO[p.type]?.trigger ?? TRIGGER[p.type] ?? "", lead: leads ? key : p.lead, steps, people, designer: `builtin:${p.type}`, editable: false };
    })
    .filter(Boolean);
  const designed = designer
    .scenarios()
    .filter((s) => s.leadAgent === key || s.steps.some((step) => step.agent === key))
    .map((s) => ({ id: `designed:${s.id}`, kind: "designed", type: "custom", label: s.name, detail: s.description || null, role: s.leadAgent === key ? "leads" : "part", trigger: designedTrigger(s.trigger), lead: s.leadAgent, steps: designedSteps(s, key), people: designedPeople(s).map(({ person, ...e }) => ({ ...e, ...person, mine: e.agent === key })), designer: s.id, editable: true }));
  const rank = (f) => (f.role === "leads" ? 0 : 1);
  return [...builtIn, ...designed].sort((a, b) => rank(a) - rank(b));
}

/** The people it works with across its processes, merged: what each does, in which processes. */
function partnersOf(key, flows) {
  const map = new Map();
  for (const flow of flows) {
    for (const e of flow.people.filter((p) => p.mine)) {
      const p = map.get(e.key) ?? map.set(e.key, { key: e.key, name: e.name, role: e.role, organisation: e.organisation ?? null, kind: e.kind, answers: e.answers ?? null, raci: new Set(), does: [], processes: new Set() }).get(e.key);
      p.raci.add(e.raci);
      if (!p.does.includes(e.does)) p.does.push(e.does);
      p.processes.add(flow.label);
    }
  }
  const rank = (p) => Math.min(...[...p.raci].map((r) => RACI_ORDER[r]));
  return [...map.values()].map((p) => ({ ...p, raci: [...p.raci].sort((a, b) => RACI_ORDER[a] - RACI_ORDER[b]), processes: [...p.processes] })).sort((a, b) => rank(a) - rank(b) || (a.kind === "guest") - (b.kind === "guest") || a.name.localeCompare(b.name));
}

/** What needs a person, and who decides: operations set to Ask, limits, approval steps in its processes, its autonomy. */
function approvalPoints(key, profile, roles, flows) {
  const approvers = roles.filter((r) => r.canApprove);
  const covering = (amount) => approvers.filter((r) => r.approvalLimit == null || amount == null || r.approvalLimit >= amount).map(roleChip);
  const items = [];
  for (const o of OPERATIONS) {
    const v = profile.ops[o.key];
    // Purchase orders above the agent's limit go to the Finance Manager on the phone, or to an approver in the app; rate
    // changes go to the first designated approver for rates (Access management › Approvers).
    const nominee = o.key === "rate.change" ? designatedApprovers.nominees("rates")[0] : null;
    const person = o.key === "po.approve" ? personOf("finance_manager") : nominee ? { name: nominee.name, role: nominee.note ? `Designated approver · ${nominee.note}` : "Designated approver" } : null;
    const percent = o.unit === "%";
    if (v.mode === "ask") items.push({ kind: "ask", op: o.key, label: o.label, when: "Every time", person, approvers: covering(null) });
    else if (v.mode === "allow" && v.limit != null) items.push({ kind: "limit", op: o.key, label: o.label, when: percent ? `Changes over ${limitText(o.key, v.limit)}, or below the floor` : `Above ${qar(v.limit)}`, limit: v.limit, unit: o.unit ?? "QAR", person, approvers: covering(percent ? null : v.limit + 1) });
  }
  for (const flow of flows) {
    for (const p of flow.people.filter((x) => x.mine && x.raci === "A")) items.push({ kind: "process", label: `${flow.label}: ${p.stepTitle ?? "a decision"}`, when: p.does, person: { name: p.name, role: p.role }, approvers: [] });
  }
  const level = profile.autonomy;
  if (level !== "autonomous") items.push({ kind: "autonomy", label: level === "supervised" ? "Acting on a signal" : "Any action on a signal", when: level === "supervised" ? "A person approves before it acts" : "It only flags signals: people act", approvers: level === "supervised" ? covering(null) : [] });
  return { items, denied: OPERATIONS.filter((o) => profile.ops[o.key].mode === "deny").map((o) => ({ op: o.key, label: o.label })), approvers: approvers.map(roleChip) };
}

const inPeriod = (from) => (iso) => dayOf(iso) >= from;

/** Requests to people it made in a period: Ask a person gates, purchase orders for a manager, policy approvals. */
function approvalsAsked(key, from) {
  const within = inPeriod(from);
  const requests = agentAccess.requests().filter((r) => r.agent === key && within(r.at)).length;
  const pos = key === "finance" ? workflows.list().filter((w) => w.type === "airport_transfer" && within(w.createdAt) && w.data?.po && w.data.po.approval?.via !== "policy").length : 0;
  const decisions = autonomy.decisions().filter((d) => d.agent === key && d.mode === "approval" && within(d.at)).length;
  return requests + pos + decisions;
}

function summary(view, key) {
  const t = view.totals;
  const within = inPeriod(view.from);
  const led = view.operations.filter((op) => op.lead === key);
  const handedOn = workflows.list().filter((w) => within(w.createdAt) && w.lead !== key && w.sourceConversationId && crm.getConversation(w.sourceConversationId)?.agentKey === key).length;
  const asked = approvalsAsked(key, view.from);
  return {
    from: view.from,
    missions: t.missions,
    operations: t.steps + t.calls.count + t.conversations.count + t.emails.count + t.messages.count + t.decisions.count,
    steps: t.steps,
    calls: t.calls.count + t.conversations.count,
    callMinutes: Math.round((t.calls.minutes + t.conversations.minutes) * 10) / 10,
    messages: t.emails.count + t.messages.count,
    decisions: t.decisions.count,
    value: t.value.total,
    assistedValue: t.value.assisted,
    approvalsAsked: asked,
    handoffs: { toAgents: handedOn + led.filter((op) => op.agents.length > 1).length, toPeople: asked + led.filter((op) => op.group === "attention").length },
    recent: led.slice(0, 6).map((op) => ({ id: op.id, title: op.title, status: op.status, group: op.group, clock: op.clock, day: op.day, value: op.value.total, trigger: op.triggerName })),
  };
}

function performanceOf(key) {
  const history = agentHistory.get();
  return {
    today: summary(agentOps({ agent: key, days: "1" }), key),
    month: summary(agentOps({ agent: key, days: "30" }), key),
    fabric: history?.status === "ok" ? { from: history.from, to: history.to, ...(history.agents[key] ?? { led: 0, completed: 0, assisted: 0, valueQar: 0, series: [] }) } : history ? { status: history.status, note: history.note ?? null } : null,
  };
}

function memoryOf(key) {
  const items = agentMemory.list(key);
  const preview = agentMemory.preview(key, {});
  const guests = new Map();
  const contacts = new Map();
  for (const m of items) {
    if (m.subject?.type === "guest") guests.set(m.subject.id, m.subject.name);
    if (m.subject?.type === "contact") contacts.set(m.subject.id, m.subject.name);
  }
  return {
    learns: AGENTS[key].memory !== false,
    total: items.length,
    pinned: items.filter((m) => m.pinned).length,
    bySource: { manual: items.filter((m) => m.source?.kind === "manual").length, conversation: items.filter((m) => m.source?.kind === "conversation").length, mission: items.filter((m) => m.source?.kind === "mission").length },
    used: items.reduce((sum, m) => sum + (m.used ?? 0), 0),
    subjects: { guests: [...guests].map(([id, name]) => ({ id, name })), contacts: [...contacts].map(([id, name]) => ({ id, name })) },
    preview: { items: preview, text: briefText(preview) },
  };
}

/** One memory preview: what the agent's next conversation with this guest or contact would remember. */
export function memoryPreview(key, { guestId = null, contact = null } = {}) {
  const items = agentMemory.preview(key, { guestId: guestId || null, contact: contact || null });
  return { items, text: briefText(items) };
}

/** Everything about one agent: profile, jobs, workflows, permissions, memory, people, job rules and performance. */
export function agent360(key) {
  const a = AGENTS[key];
  if (!a) throw Object.assign(new Error("Agent not found"), { status: 404 });
  const accessView = agentAccess.view();
  const accessAgent = accessView.agents.find((x) => x.key === key);
  const profile = agentAccess.profile(key);
  const roles = roleBook();
  const rules = agentJobs.rules(key);
  const flows = workflowsOf(key);
  const today = hotelToday();
  const ledToday = workflows.list().filter((w) => w.lead === key && dayOf(w.createdAt) === today);
  const voice = VOICES.find((v) => v.id === a.voice);
  return {
    key,
    at: new Date().toISOString(),
    profile: {
      key,
      name: a.name,
      title: a.title,
      department: a.department ?? "",
      summary: a.summary ?? "",
      persona: a.persona ?? "",
      tone: a.tone ?? "blue",
      custom: Boolean(a.custom),
      builtIn: accessAgent?.builtIn ?? !a.custom,
      voice: a.voice ?? null,
      voiceLabel: voice?.label ?? a.voice ?? null,
      languages: a.languages?.length ? a.languages : ["English"],
      skills: skillsOf(key).filter((s) => SKILLS[s]).map((s) => ({ key: s, label: SKILLS[s].label, detail: SKILLS[s].detail })),
      studioAutonomy: a.autonomy ?? null,
      autonomy: profile.autonomy,
      learns: a.memory !== false,
      channels: channelsOf(key),
      hours: rules.hours,
    },
    jobs: jobsFor(key),
    subjects: jobSubjects(),
    priorities: PRIORITIES,
    workflows: flows,
    tools: toolsOf(key, profile.ops),
    access: { operations: accessView.operations, autonomyLevels: accessView.autonomyLevels, agent: accessAgent, requests: accessView.requests.filter((r) => r.agent === key).slice(0, 20), events: accessView.events.filter((e) => e.agent === key).slice(0, 20), modeLabels: MODE_LABEL },
    approvals: approvalPoints(key, profile, roles, flows),
    memory: memoryOf(key),
    partners: { people: partnersOf(key, flows), assigners: assignersOf(rules, roles), approvers: roles.filter((r) => r.canApprove).map(roleChip), escalation: roles.filter((r) => r.canManage).map(roleChip) },
    rules: {
      ...rules,
      sources: JOB_SOURCES.map(({ triggers, ...s }) => ({ ...s, on: rules.sources[s.key], today: ledToday.filter((w) => sourceOf(w.trigger) === s.key).length })),
      roles: roles.map((r) => ({ id: r.id, name: r.name, colour: r.colour, builtIn: r.builtIn, canStart: r.canStart, holders: r.holders })),
      log: agentJobs.events(key).slice(0, 25),
    },
    performance: performanceOf(key),
  };
}

// ---- the operating model ----

/** Every point today where a person decided something the agents asked: approvals on the phone, in the app or by email. */
function decisionsToday(today) {
  const list = [];
  const missions = workflows.list();
  for (const r of agentAccess.requests()) {
    if (!["approved", "declined"].includes(r.status) || dayOf(r.decidedAt) !== today || !byPerson(r.decidedBy)) continue;
    const w = r.missionId ? workflows.get(r.missionId) : null;
    list.push({ id: r.id, kind: "request", at: r.decidedAt, clock: r.decidedClock ?? r.clock, agent: r.agent, person: r.decidedBy.replace(/ \(placed the call\)$/, ""), what: r.what, amount: r.amount, approved: r.status === "approved", waitedSec: seconds(r.at, r.decidedAt), missionId: r.missionId, missionTitle: w?.title ?? null, via: r.via === "teams" ? "in Microsoft Teams" : "in the app", practice: Boolean(r.practice) });
  }
  for (const w of missions) {
    const po = w.type === "airport_transfer" ? w.data?.po : null;
    if (!po?.approval || po.approval.via === "policy" || dayOf(po.approval.at) !== today) continue;
    const step = w.steps.find((s) => s.key === "approval");
    list.push({ id: `${w.id}:po`, kind: "po", at: po.approval.at, clock: step?.clock ?? w.clock, agent: "finance", person: po.approval.by, what: `approve ${po.number} · ${qar(po.total)} to ${po.vendor?.name ?? "the partner"}`, amount: po.total, approved: !po.approval.rejected, waitedSec: seconds(po.draftedAt, po.approval.at), missionId: w.id, missionTitle: w.title, via: { phone: "on the phone", email: "by email", teams: "in Microsoft Teams" }[po.approval.via] ?? "in the app", practice: Boolean(w.data?.autopilot) });
  }
  for (const d of autonomy.decisions()) {
    if (d.mode !== "approval" || !d.decidedAt || dayOf(d.decidedAt) !== today) continue;
    const declined = d.status === "declined";
    const person = declined ? String(d.statusText ?? "").replace(/^Declined by /, "") : d.approvedBy;
    if (!byPerson(person) || person === "operator") continue;
    list.push({ id: d.id, kind: "decision", at: d.decidedAt, clock: d.clock, agent: d.agent, person, what: `act on “${d.title}”`, amount: d.costQar ?? null, approved: !declined, waitedSec: null, missionId: d.missionId ?? null, missionTitle: null, via: d.decidedVia === "teams" ? "in Microsoft Teams" : "in the app", practice: false });
  }
  return list.sort((a, b) => b.at.localeCompare(a.at));
}

/** Calls the agents placed today to people (not guests) for an answer or the work: consulted at a defined step. */
function consultedToday(today) {
  const list = [];
  for (const w of workflows.list()) {
    if (dayOf(w.createdAt) !== today) continue;
    for (const c of w.calls) {
      if (c.status !== "done" || /^(guest|waitlist):/.test(c.contact)) continue;
      const step = w.steps.find((s) => s.key === c.step);
      const person = personOf(c.contact);
      const conversation = c.conversationId ? crm.getConversation(c.conversationId) : null;
      list.push({ id: `${w.id}:${c.id}`, at: c.endedAt ?? c.startedAt ?? w.updatedAt, clock: step?.clock ?? w.clock, agent: c.agent, person: c.contactName ?? person?.name ?? c.contact, role: person?.role ?? null, kind: person?.kind ?? "staff", outcome: step?.status === "done" ? step.detail : (conversation?.aiNotes?.headline ?? null), durationSec: conversation?.connectedAt ? Math.round(conversation.durationSec ?? 0) : null, missionId: w.id, missionTitle: w.title, escalation: c.purpose === "escalate", practice: Boolean(w.data?.autopilot) || c.mode === "ai" });
    }
  }
  return list.sort((a, b) => String(b.at).localeCompare(String(a.at)));
}

/** What is waiting for a person right now (each mission once). */
function waitingNow() {
  const missions = workflows.list().filter((w) => !FINAL.has(w.status) && ["awaiting_approval", "needs_attention"].includes(w.status));
  const tools = agentAccess.pending().filter((r) => !r.missionId).length;
  const decisions = autonomy.decisions().filter((d) => d.status === "waiting_approval").length;
  return { total: missions.length + tools + decisions, approvals: missions.filter((w) => w.status === "awaiting_approval").length + tools + decisions, attention: missions.filter((w) => w.status === "needs_attention").length, practice: missions.filter((w) => w.data?.autopilot).length, oldest: missions.map((w) => w.updatedAt).sort()[0] ?? null };
}

/** Real examples from today's work, newest first: approvals, people consulted, escalations, hand-offs and policy stops. */
function stories(today, decisions, consulted) {
  const list = [];
  for (const d of decisions.slice(0, 6)) {
    list.push({ id: `d-${d.id}`, kind: "approval", at: d.at, clock: d.clock, agent: d.agent, agentName: nameOf(d.agent), person: d.person, text: `${nameOf(d.agent)} asked ${d.person} to ${d.what}`, outcome: `${d.approved ? "approved" : "declined"} ${d.via}${d.waitedSec != null ? ` in ${durationText(d.waitedSec)}` : ""}`, tone: d.approved ? "ok" : "bad", missionId: d.missionId, practice: d.practice });
  }
  for (const w of workflows.list()) {
    const po = w.type === "airport_transfer" ? w.data?.po : null;
    if (po?.approval?.via === "policy" && dayOf(po.approval.at) === today) {
      const limit = agentAccess.profile("finance")?.ops["po.approve"].limit;
      list.push({ id: `a-${w.id}`, kind: "authority", at: po.approval.at, clock: w.steps.find((s) => s.key === "approval")?.clock ?? w.clock, agent: "finance", agentName: nameOf("finance"), person: null, text: `${nameOf("finance")} approved ${po.number} · ${qar(po.total)} herself`, outcome: limit != null ? `within her ${qar(limit)} limit: no person needed` : "within her approval authority", tone: "info", missionId: w.id, practice: Boolean(w.data?.autopilot) });
    }
    if (dayOf(w.createdAt) !== today || !w.sourceConversationId) continue;
    const c = crm.getConversation(w.sourceConversationId);
    if (c?.agentKey && c.agentKey !== w.lead && AGENTS[c.agentKey]) list.push({ id: `h-${w.id}`, kind: "handoff", at: w.createdAt, clock: w.clock, agent: c.agentKey, agentName: nameOf(c.agentKey), person: null, text: `${nameOf(c.agentKey)} handed “${w.label}” to ${nameOf(w.lead)}`, outcome: `from a ${c.channel === "whatsapp" ? "WhatsApp chat" : c.channel === "sms" ? "text chat" : c.channel === "email" ? "conversation by email" : c.channel === "concierge" ? "lobby conversation" : "call"} with ${c.guestName ?? "a guest"}`, tone: "info", missionId: w.id, practice: c.transport === "simulated" });
  }
  // A manager phoned for an approval is told once, as the approval.
  const decided = new Set(decisions.map((d) => `${d.missionId}|${d.person}`));
  for (const c of consulted.filter((x) => !decided.has(`${x.missionId}|${x.person}`)).slice(0, 8)) {
    list.push({ id: `c-${c.id}`, kind: c.escalation ? "escalation" : "consulted", at: c.at, clock: c.clock, agent: c.agent, agentName: nameOf(c.agent), person: c.person, text: c.escalation ? `${nameOf(c.agent)} escalated to ${c.person}${c.role ? ` (${c.role})` : ""}` : `${nameOf(c.agent)} phoned ${c.person}${c.role ? ` (${c.role})` : ""}`, outcome: c.outcome ?? "the call is done", tone: "info", missionId: c.missionId, practice: c.practice });
  }
  for (const e of agentAccess.events().filter((x) => x.outcome === "blocked" && dayOf(x.at) === today).slice(0, 3)) {
    list.push({ id: `b-${e.id}`, kind: "blocked", at: e.at, clock: e.clock, agent: e.agent, agentName: e.agentName, person: null, text: `${e.agentName} was stopped from: ${e.what}`, outcome: `${e.opLabel} is not allowed: left to a person`, tone: "warn", missionId: e.missionId, practice: Boolean(e.practice) });
  }
  for (const e of agentJobs.events().filter((x) => dayOf(x.at) === today).slice(0, 3)) {
    list.push({ id: `j-${e.id}`, kind: "rule", at: e.at, clock: e.clock, agent: e.agent, agentName: e.agentName, person: e.by, text: e.by ? `${e.by} tried to assign “${e.what}” to ${e.agentName}` : `${e.agentName} did not take “${e.what}”`, outcome: e.reason, tone: "warn", missionId: null, practice: false });
  }
  // Newest first, each story once, and no kind crowds out the others.
  const sorted = list.filter((s) => s.at).sort((a, b) => String(b.at).localeCompare(String(a.at)));
  const picked = [];
  const perKind = {};
  const seen = new Set();
  for (const s of sorted) {
    const same = `${s.kind}|${s.text}|${s.outcome}`;
    if ((perKind[s.kind] ?? 0) >= 3 || seen.has(same)) continue;
    seen.add(same);
    perKind[s.kind] = (perKind[s.kind] ?? 0) + 1;
    picked.push(s);
    if (picked.length >= 10) break;
  }
  return picked;
}

function durationText(sec) {
  if (sec < 60) return `${sec} s`;
  const min = Math.round(sec / 60);
  return min < 60 ? `${min} min` : `${Math.floor(min / 60)} h ${min % 60} min`;
}

/** Who does what in each process: AI agents responsible, the person accountable, people consulted and informed. */
function raci(roles, today) {
  const missions = workflows.list().filter((w) => dayOf(w.createdAt) === today);
  const approvers = roles.filter((r) => r.canApprove).map(roleChip);
  const rowOf = ({ id, kind, label, trigger, lead, agents, people, type, scenarioId = null }) => {
    const rules = agentJobs.rules(lead);
    const ofType = missions.filter((w) => (scenarioId ? w.type === "custom" && w.data?.scenarioId === scenarioId : w.type === type));
    const pick = (letter) => [...new Map(people.filter((p) => p.raci === letter).map((p) => [p.who, { key: p.who, name: p.person.name, role: p.person.role, kind: p.person.kind, does: p.does }])).values()];
    const accountable = pick("A");
    return {
      id,
      kind,
      label,
      trigger,
      lead,
      agents: [lead, ...agents.filter((k) => k !== lead)].filter((k) => AGENTS[k]),
      accountable,
      approvers: accountable.length ? [] : approvers,
      consulted: pick("C"),
      informed: pick("I"),
      assigners: assignersOf(rules, roles),
      sources: JOB_SOURCES.filter((s) => rules.sources[s.key]).map((s) => s.short),
      hours: rules.hours,
      today: { started: ofType.length, completed: ofType.filter((w) => w.status === "completed").length, waiting: ofType.filter((w) => ["awaiting_approval", "needs_attention"].includes(w.status)).length },
    };
  };
  const builtIn = Object.values(PLAYBOOKS)
    .filter((p) => p.type !== "custom")
    .map((p) => rowOf({ id: `builtin:${p.type}`, kind: "builtin", type: p.type, label: p.label, trigger: BUILT_IN_INFO[p.type]?.trigger ?? TRIGGER[p.type] ?? "", lead: p.lead, agents: [...new Set(p.steps.map((s) => s.actor).filter((a) => AGENTS[a]))], people: builtInPeople(p.type) }));
  const designed = designer.scenarios().map((s) => rowOf({ id: `designed:${s.id}`, kind: "designed", type: "custom", scenarioId: s.id, label: s.name, trigger: designedTrigger(s.trigger), lead: s.leadAgent, agents: [...new Set(s.steps.map((step) => step.agent).filter(Boolean))], people: designedPeople(s) }));
  return [...builtIn, ...designed];
}

/** GET /api/workforce: today's flow from signals to value, who does what, the roster with its people, real examples. */
export function workforceView() {
  const today = hotelToday();
  const ops = agentOps({ days: "1" });
  const t = ops.totals;
  const missions = workflows.list().filter((w) => dayOf(w.createdAt) === today);
  const conversations = crm.listConversations().filter((c) => c.connectedAt && dayOf(c.startedAt) === today && c.channel !== "agent");
  const emailsIn = inbox.list().filter((m) => dayOf(m.receivedAt) === today).length;
  const bySource = Object.fromEntries(JOB_SOURCES.map((s) => [s.key, missions.filter((w) => sourceOf(w.trigger) === s.key).length]));
  const pilot = autopilot.view();
  const decisions = decisionsToday(today);
  const consulted = consultedToday(today);
  const waiting = waitingNow();
  const roles = roleBook();
  const ledger = todayLedger();
  const crmOps = missions.flatMap((w) => w.crm?.ops ?? []).filter((op) => !op.secondary && !op.external);
  const d365 = dynamics.status();
  const agentActions = t.steps + t.calls.count + t.conversations.count + t.emails.count + t.messages.count + t.decisions.count;
  const handoffsToPeople = agentAccess.requests().filter((r) => dayOf(r.at) === today).length + missions.filter((w) => w.type === "airport_transfer" && w.data?.po && w.data.po.approval?.via !== "policy").length + autonomy.decisions().filter((d) => d.mode === "approval" && dayOf(d.at) === today).length + missions.filter((w) => w.status === "needs_attention").length;
  const waits = decisions.map((d) => d.waitedSec).filter((s) => s != null);
  const summaries = new Map(ops.agents.map((a) => [a.key, a]));
  return {
    at: new Date().toISOString(),
    today,
    flow: {
      // Each piece of incoming work once: a conversation or an email counts itself, not again as the mission it started.
      signals: { total: bySource.signals + bySource.operators + bySource.crm + conversations.length + emailsIn, missions: missions.length, bySource, conversations: conversations.length, emails: emailsIn, autopilot: { enabled: pilot.settings.enabled, detected: pilot.today.started + pilot.today.due, planned: pilot.today.planned } },
      agents: { actions: agentActions, missions: missions.length, completed: missions.filter((w) => w.status === "completed").length, running: missions.filter((w) => !FINAL.has(w.status)).length, steps: t.steps, calls: t.calls.count + t.conversations.count, messages: t.emails.count + t.messages.count, decisions: t.decisions.count, handoffs: t.missions.assisted, agents: Object.keys(AGENTS).length, workflows: Object.keys(PLAYBOOKS).length - 1 + designer.scenarios().length, memories: Object.values(agentMemory.counts()).reduce((sum, n) => sum + n, 0) },
      people: { decisions: decisions.length, approved: decisions.filter((d) => d.approved).length, declined: decisions.filter((d) => !d.approved).length, practice: decisions.filter((d) => d.practice).length, medianSec: median(waits), consulted: consulted.length, consultedPractice: consulted.filter((c) => c.practice).length, handoffs: handoffsToPeople, waiting },
      systems: { crm: { enabled: dynamics.enabled, written: Object.values(d365.today?.counts ?? {}).reduce((sum, n) => sum + n, 0), recorded: crmOps.filter((op) => op.state === "done").length, planned: crmOps.length }, fabric: { enabled: fabric.enabled, rows: fabric.enabled ? (fabric.stats.today?.rows ?? 0) : 0 } },
      value: { completed: missions.filter((w) => w.status === "completed").length, staffMinutes: ledger.staffMinutes, conversations: conversations.length },
    },
    ratio: { agentActions, decisions: decisions.length, waiting: waiting.total, handoffsToPeople },
    raci: raci(roles, today),
    approvers: roles.filter((r) => r.canApprove).map(roleChip),
    roster: Object.values(AGENTS).map((a) => {
      const rules = agentJobs.rules(a.key);
      const s = summaries.get(a.key);
      const flows = workflowsOf(a.key);
      return {
        key: a.key,
        name: a.name,
        title: a.title,
        department: a.department ?? "",
        tone: a.tone ?? "blue",
        custom: Boolean(a.custom),
        autonomy: agentAccess.autonomy(a.key).level,
        today: s ? { missions: s.missions.total, led: s.missions.led, completed: s.missions.completed, operations: s.steps + s.calls.count + s.conversations.count + s.emails.count + s.messages.count + s.decisions.count, value: s.value.total } : null,
        partners: partnersOf(a.key, flows).filter((p) => p.kind !== "guest" && p.key !== "colleague").slice(0, 6).map(({ key, name, role, raci: letters, kind }) => ({ key, name, role, raci: letters, kind })),
        processes: flows.length,
        assigners: assignersOf(rules, roles),
        sources: JOB_SOURCES.filter((src) => rules.sources[src.key]).map((src) => src.short),
        hours: rules.hours,
        rulesChanged: rules.changed.length > 0,
      };
    }),
    stories: stories(today, decisions, consulted),
    sources: JOB_SOURCES.map(({ triggers, ...s }) => s),
  };
}
