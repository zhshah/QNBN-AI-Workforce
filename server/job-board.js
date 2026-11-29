import { crm, hotelToday, isAutopilot } from "./crm.js";
import { hotelClock, parseTime } from "./clock.js";
import { AGENTS } from "./personas.js";
import { PLAYBOOKS, workflows } from "./workflows.js";
import { designer } from "./designer.js";
import { facility } from "./facility.js";
import { fleet } from "./fleet.js";
import { industry } from "./industry.js";
import { waitlist } from "./inventory.js";
import { BUILT_IN_SKILLS } from "./skills.js";
import { ISSUE_TYPES } from "./playbooks/maintenance.js";
import { shiftDefaults } from "./playbooks/staffCover.js";
import { REQUEST_CATEGORIES } from "./playbooks/guestRequest.js";

/**
 * The job board: the work a person can assign to an AI agent. Built-in jobs are the code playbooks the agent leads
 * (a guest request can go to any agent, an IoT prediction to agents with the IoT skill); designed jobs are the
 * Designer's workflows, and the agent they are given to leads the run and takes over the steps designed for the
 * lead. Each job says what it needs (a guest, a waitlist entry, an asset's prediction) and which permissions it uses.
 */

const FINAL = new Set(["completed", "rejected", "cancelled"]);
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const clip = (value, max) => String(value ?? "").replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
const bad = (errors) => Object.assign(new Error(errors.join(" · ")), { status: 400, errors });
const skillsOf = (key) => AGENTS[key]?.skills ?? BUILT_IN_SKILLS[key] ?? [];

export const PRIORITIES = { normal: "Normal", high: "High", urgent: "Urgent" };

/** Who or what a job is about, and which of the hotel's records qualify. */
const SUBJECTS = {
  staying: { label: "A guest staying or arriving", test: (g) => !["CheckedOut", "NoShow", "Cancelled"].includes(g.booking.status) },
  in_house: { label: "A guest with a room", test: (g) => Boolean(g.booking.roomNumber) && !["CheckedOut", "NoShow", "Cancelled"].includes(g.booking.status) },
  arriving_today: { label: "A guest arriving today who has not checked in", test: (g, today) => g.booking.checkIn === today && g.booking.status === "Reserved" },
  departing_today: { label: "A guest leaving today who is still in house", test: (g, today) => g.booking.checkOut === today && g.booking.status === "CheckedIn" },
};

const options = (map) => Object.entries(map).map(([value, label]) => ({ value, label: typeof label === "string" ? label : label.label }));

/** The code playbooks a person can assign: who may lead each, what it is about and the details it needs. */
const BUILT_IN = {
  guest_request: {
    label: "Arrange something for a guest",
    detail: "Raises a service ticket, phones the right colleague to arrange it (the duty manager when nobody can) and the concierge confirms the time with the guest.",
    leads: () => true,
    subject: "staying",
    fields: () => [
      { key: "request", label: "What the guest wants", type: "text", required: true, placeholder: "Flowers and a cake in the room for an anniversary" },
      { key: "category", label: "Kind of request", type: "select", options: options(REQUEST_CATEGORIES), default: "other" },
    ],
    uses: ["call.outbound", "email.send", "crm.write"],
  },
  maintenance: {
    label: "Fix a problem in a guest's room",
    detail: "Raises a work order, phones the duty engineer to dispatch the fix and calls the guest back with the engineer's time.",
    leads: (key) => key === "operations",
    subject: "in_house",
    fields: () => [
      { key: "category", label: "Problem", type: "select", options: options(ISSUE_TYPES), default: "air_conditioning" },
      { key: "description", label: "What is wrong", type: "text", required: true, placeholder: "The air conditioning is blowing warm air" },
    ],
    uses: ["call.outbound", "email.send", "crm.write"],
  },
  it_incident: {
    label: "Fix a guest's Wi-Fi",
    detail: "Opens an incident, runs network diagnostics and automated fixes, escalates to the on-call engineer and gives the guest a premium pass.",
    leads: (key) => key === "it",
    subject: "in_house",
    fields: () => [{ key: "description", label: "What is wrong", type: "text", required: true, default: "The Wi-Fi keeps dropping in the room" }],
    uses: ["call.outbound", "email.send", "crm.write"],
  },
  late_arrival: {
    label: "Follow up a late arrival",
    detail: "Checks the guarantee and the policy, calls the guest, then holds the room and moves the pickup, or records the no-show and releases the room.",
    leads: (key) => key === "frontoffice",
    subject: "arriving_today",
    fields: () => [],
    uses: ["call.outbound", "booking.change", "email.send"],
  },
  late_checkout: {
    label: "Resolve an overdue check-out",
    detail: "Flags the room, has the late check-out priced per policy, agrees a plan with the guest and re-plans housekeeping.",
    leads: (key) => key === "operations",
    subject: "departing_today",
    fields: () => [],
    uses: ["booking.change", "email.send"],
  },
  waitlist_offer: {
    label: "Offer a free room to the waitlist",
    detail: "Matches a free room to the waitlist, prices it against the guest's budget, phones the offer and books it.",
    leads: (key) => key === "frontoffice",
    subject: "waitlist",
    fields: () => [],
    uses: ["call.outbound", "booking.change", "email.send"],
  },
  staff_cover: {
    label: "Fill a short-staffed shift",
    detail: "Shortlists standby staff against the roster rules, phones them until someone accepts, updates the roster and briefs the supervisor.",
    leads: (key) => key === "hr",
    subject: null,
    fields: () => [{ key: "reason", label: "Why the shift needs cover", type: "text", required: true, default: shiftDefaults().reason }],
    uses: ["call.outbound", "hr.data", "email.send"],
  },
  facility_maintenance: {
    label: "Act on an AI maintenance prediction",
    detail: "Raises a predictive work order, orders the parts or fuel, agrees the work window with the engineer and watches the sensors for the effect.",
    leads: (key) => skillsOf(key).includes("iot"),
    subject: "insight",
    fields: () => [],
    uses: ["call.outbound", "email.send", "bms.control", "po.request"],
  },
  airport_transfer: {
    label: "Book a luxury airport transfer",
    detail: "Books the car with the transport partner by phone; Finance drafts the purchase order and the Finance Manager approves it above the threshold.",
    leads: (key) => key === "transport",
    subject: "staying",
    fields: () => [
      { key: "direction", label: "Ride", type: "select", options: [{ value: "arrival", label: "Airport → hotel" }, { value: "departure", label: "Hotel → airport" }], default: "departure" },
      { key: "time", label: "Pickup time", type: "time", required: true },
      { key: "passengers", label: "Passengers", type: "number", min: 1, max: 12, default: 2 },
      { key: "luggage", label: "Suitcases", type: "number", min: 0, max: 20, default: 2 },
      { key: "flight", label: "Flight (optional)", type: "text", placeholder: "QR 1" },
    ],
    uses: ["call.outbound", "booking.change", "email.send"],
  },
};
export const BUILT_IN_JOB_TYPES = Object.keys(BUILT_IN);

// What a designed step needs the agent to be allowed to do.
const STEP_OPS = { call: "call.outbound", email: "email.send", whatsapp: "whatsapp.send", d365: "crm.write" };
const STEP_TYPE = { call: "Phone call", email: "Email", whatsapp: "WhatsApp message", sms: "Text message", d365: "Record in Dynamics 365", wait: "Wait", condition: "Decide which way to go", end: "End" };

/** A designed step's title in plain words: its own title or subject (placeholders such as {guest} read "the guest"), else its kind. */
export function designedStepTitle(step) {
  const text = step.title || step.subject || (step.type === "end" ? step.summary : "") || STEP_TYPE[step.type] || step.type;
  return String(text).replace(/\{(\w+)\}/g, (_, word) => `the ${word}`);
}

const guestRow = (g) => ({ id: g.id, name: g.fullName, status: g.booking.status, room: g.booking.roomNumber ?? null, roomType: g.booking.roomType, checkIn: g.booking.checkIn, checkOut: g.booking.checkOut, tier: g.loyalty?.tier ?? null, confirmation: g.booking.confirmation });

/** The AI's open maintenance predictions without a mission working on them (the twin's detections and the fleet's). */
function openInsights() {
  const busy = new Set(workflows.list().filter((w) => w.type === "facility_maintenance" && !FINAL.has(w.status)).map((w) => w.data?.insightId));
  // The hotel building's detections are not a network operator's: QNBN's jobs come from its own plant.
  const twin =
    industry.active().id === "telecom"
      ? []
      : facility
          .view(false)
          .insights.filter((d) => !d.mission && !busy.has(d.id))
          .map(({ mission, state, ...d }) => d);
  return [...twin, ...fleet.insights().filter((i) => !busy.has(i.id))];
}

/** The records each kind of job can be about, for the Assign a job form. */
export function jobSubjects() {
  const today = hotelToday();
  const guests = crm.list().filter((g) => !isAutopilot(g));
  return {
    guests: Object.fromEntries(Object.entries(SUBJECTS).map(([kind, s]) => [kind, guests.filter((g) => s.test(g, today)).map(guestRow)])),
    waitlist: waitlist().map((e) => ({ id: e.id, name: `${e.title} ${e.firstName} ${e.lastName}`, roomType: e.roomType, nights: e.nights, maxRate: e.maxRate ?? null })),
    insights: openInsights().map((i) => ({ id: i.id, title: i.title, asset: i.asset, agent: i.agent ?? "operations", severity: i.severity ?? null, confidence: i.confidence ?? null })),
  };
}

const stepsOf = (playbook, key, lead) =>
  playbook.steps.map((s) => {
    const actor = s.actor === playbook.lead && lead !== playbook.lead ? lead : s.actor;
    return { key: s.key, title: s.title, actor, mine: actor === key };
  });

/** Every job this agent can be given: the built-in jobs it may lead and every designed workflow, closest first. */
export function jobsFor(key) {
  const builtIn = Object.entries(BUILT_IN)
    .filter(([, job]) => job.leads(key))
    .map(([type, job]) => {
      const playbook = PLAYBOOKS[type];
      const lead = type === "guest_request" || type === "facility_maintenance" ? key : playbook.lead;
      return { id: `builtin:${type}`, kind: "builtin", type, label: job.label, playbook: playbook.label, detail: job.detail, lead, subject: job.subject, subjectLabel: job.subject ? (SUBJECTS[job.subject]?.label ?? (job.subject === "waitlist" ? "A waitlisted guest" : "An asset with an AI prediction")) : null, fields: job.fields(), uses: job.uses, steps: stepsOf(playbook, key, lead) };
    });
  const rank = { leads: 0, part: 1, other: 2 };
  const designed = designer
    .scenarios()
    .map((s) => {
      const steps = s.steps.map((step) => ({ key: step.id, type: step.type, title: designedStepTitle(step), actor: step.agent ?? null, mine: step.agent === key || (s.leadAgent !== key && step.agent === s.leadAgent) }));
      const role = s.leadAgent === key ? "leads" : s.steps.some((step) => step.agent === key) ? "part" : "other";
      const fixedGuest = s.subject.type === "guest" && s.subject.guestId ? crm.get(s.subject.guestId) : null;
      return {
        id: `designed:${s.id}`,
        kind: "designed",
        scenarioId: s.id,
        label: s.name,
        detail: s.description || null,
        lead: s.leadAgent,
        role,
        takeOver: role === "leads" ? 0 : s.steps.filter((step) => step.agent === s.leadAgent).length,
        trigger: s.trigger.type,
        subject: s.subject.type === "guest" && !fixedGuest ? "staying" : null,
        subjectLabel: s.subject.type === "guest" ? (fixedGuest ? `Always about ${fixedGuest.fullName}` : SUBJECTS.staying.label) : null,
        fields: [],
        uses: [...new Set(s.steps.filter((step) => step.agent === key || (role !== "leads" && step.agent === s.leadAgent)).map((step) => STEP_OPS[step.type]).filter(Boolean))],
        steps,
      };
    })
    .sort((a, b) => rank[a.role] - rank[b.role] || a.label.localeCompare(b.label));
  return { builtIn, designed };
}

function guestFor(kind, guestId, errors) {
  const guest = guestId ? crm.get(String(guestId)) : null;
  if (!guest || isAutopilot(guest)) {
    errors.push("Choose the guest the job is about");
    return null;
  }
  if (!SUBJECTS[kind].test(guest, hotelToday())) {
    errors.push(`${guest.fullName} is not ${SUBJECTS[kind].label.toLowerCase()}`);
    return null;
  }
  return guest;
}

/** A designed workflow given to `key`: it leads the run and takes over the steps designed for the lead. */
function designedFor(scenario, key) {
  if (scenario.leadAgent === key) return scenario;
  const copy = structuredClone(scenario);
  for (const step of copy.steps) if (step.agent === scenario.leadAgent) step.agent = key;
  copy.leadAgent = key;
  return copy;
}

/**
 * The mission to start for an assigned job: the playbook type and its input, checked (400 with every problem). The
 * engine then checks the lead agent's job rules and the person's roles as it starts it.
 */
export function buildJob(key, body = {}) {
  const errors = [];
  const fields = body.fields && typeof body.fields === "object" ? body.fields : {};
  const priority = Object.hasOwn(PRIORITIES, body.priority ?? "") ? body.priority : "normal";
  const due = body.due ? String(body.due) : null;
  if (due && !HHMM.test(due)) errors.push("Due by: a time as HH:MM, hotel time");
  else if (due && parseTime(due) <= hotelClock.minutes()) errors.push(`Due by ${due} has passed: it is ${hotelClock.hhmm()} hotel time`);
  const note = clip(body.note, 300) || null;
  const id = String(body.job ?? "");
  const job = { priority, due, note };
  const finish = (type, input, label, subject = null) => {
    if (errors.length) throw bad(errors);
    return { type, input: { ...input, trigger: input.trigger ?? "operator" }, job: { ...job, id, label, agent: key, subject } };
  };

  if (id.startsWith("designed:")) {
    const scenario = designer.scenario(id.slice("designed:".length));
    if (!scenario) throw Object.assign(new Error("That designed workflow no longer exists"), { status: 404 });
    let guest = null;
    if (scenario.subject.type === "guest") guest = scenario.subject.guestId ? crm.get(scenario.subject.guestId) : guestFor("staying", body.guestId, errors);
    if (scenario.subject.type === "guest" && scenario.subject.guestId && !guest) errors.push("The guest this workflow is about is not in the hotel's records today");
    return finish("custom", { scenario: designedFor(scenario, key), guest }, scenario.name, guest ? { kind: "guest", id: guest.id, name: guest.fullName } : null);
  }

  const type = id.startsWith("builtin:") ? id.slice("builtin:".length) : "";
  const spec = BUILT_IN[type];
  if (!spec) throw bad(["Choose a job"]);
  if (!spec.leads(key)) throw bad([`${AGENTS[key]?.name ?? key} does not lead “${spec.label}”: assign it to the agent whose job it is`]);
  const text = (name, max = 300) => clip(fields[name], max);

  if (spec.subject === "waitlist") {
    const entry = waitlist().find((e) => e.id === String(body.entryId ?? ""));
    if (!entry) errors.push("Choose a waitlisted guest");
    return finish(type, { entryId: entry?.id }, spec.label, entry ? { kind: "waitlist", id: entry.id, name: `${entry.title} ${entry.firstName} ${entry.lastName}` } : null);
  }
  if (spec.subject === "insight") {
    const insight = openInsights().find((i) => i.id === String(body.insightId ?? ""));
    if (!insight) errors.push("Choose an open AI prediction (one no mission is working on)");
    return finish(type, { insight: insight ? { ...insight, agent: key, trigger: "operator" } : null }, spec.label, insight ? { kind: "asset", id: insight.id, name: insight.asset } : null);
  }
  if (!spec.subject) {
    const reason = text("reason", 200);
    if (!reason) errors.push("Say why the shift needs cover");
    return finish(type, { reason }, spec.label);
  }

  // A problem a colleague reports for a room without a guest the agents look after (from a chat in Teams).
  const room = type === "maintenance" && !body.guestId ? (/^(?:room\s*)?(\d{3,4})$/i.exec(clip(fields.room, 12))?.[1]?.padStart(4, "0") ?? null) : null;
  const guest = room ? null : guestFor(spec.subject, body.guestId, errors);
  const subject = guest ? { kind: "guest", id: guest.id, name: guest.fullName } : room ? { kind: "room", id: room, name: `Room ${room}` } : null;
  const urgency = priority === "normal" ? "normal" : "urgent";
  if (type === "guest_request") {
    const details = text("request");
    if (!details) errors.push("Say what the guest wants");
    const category = Object.hasOwn(REQUEST_CATEGORIES, fields.category ?? "") ? fields.category : "other";
    return finish(type, { guest, owner: key, request: { details, category, when: due, at: due, location: guest?.booking.roomNumber ? `room ${guest.booking.roomNumber}` : null, urgency } }, spec.label, subject);
  }
  if (type === "maintenance" || type === "it_incident") {
    const description = text("description");
    if (!description) errors.push("Say what is wrong");
    const category = type === "it_incident" ? "wifi" : Object.hasOwn(ISSUE_TYPES, fields.category ?? "") ? fields.category : "other_maintenance";
    return finish(type, { guest, room, conversationId: null, channel: null, issue: { category, description, urgency } }, spec.label, subject);
  }
  if (type === "airport_transfer") {
    const time = String(fields.time ?? due ?? "");
    const passengers = Number(fields.passengers ?? 2);
    const luggage = Number(fields.luggage ?? 2);
    if (!HHMM.test(time)) errors.push("Pickup time: HH:MM");
    if (!(Number.isInteger(passengers) && passengers >= 1 && passengers <= 12)) errors.push("Passengers: 1 to 12");
    if (!(Number.isInteger(luggage) && luggage >= 0 && luggage <= 20)) errors.push("Suitcases: 0 to 20");
    const direction = fields.direction === "arrival" ? "arrival" : "departure";
    const today = hotelToday();
    const day = guest ? (direction === "arrival" ? guest.booking.checkIn : guest.booking.checkOut) : today;
    const request = { direction, date: day && day > today ? day : today, time, flightNumber: text("flight", 12).toUpperCase() || null, passengers, luggage, contactPhone: null, notes: note };
    return finish(type, { guest, conversationId: null, channel: null, request }, spec.label, subject);
  }
  return finish(type, { guest }, spec.label, subject);
}
