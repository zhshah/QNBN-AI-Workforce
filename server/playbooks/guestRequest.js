import { chatJson } from "../azure.js";
import { config } from "../config.js";
import { crm } from "../crm.js";
import { hhmm, hotelClock } from "../clock.js";
import { AGENTS, CONTACTS, guestContact, inEdition, ownOrganisation } from "../personas.js";
import { agentBrief, clip, emailStep, END_CALL, firstName, newId, nowIso, standInBrief } from "./common.js";

// Who arranges it when the first person can't: the front office manager acts as the duty manager.
const DUTY_MANAGER = "front_office_manager";
const TRIAGE_TIMEOUT_MS = 25_000;
// Model-written reasons are quoted inside sentences, so they carry no full stop of their own.
const phrase = (value, max) => clip(value, max)?.replace(/[.\s]+$/, "") || null;

export const REQUEST_CATEGORIES = {
  valet_parking: "Valet & parking",
  housekeeping: "Housekeeping & amenities",
  luggage: "Luggage & bell desk",
  laundry: "Laundry",
  in_room_dining: "In-room dining",
  celebration: "Celebrations & special arrangements",
  transport: "Local transport",
  wake_up_call: "Wake-up call",
  other: "Guest request",
};

// Routing without the AI model: the request's words pick a department, then the directory's best match in it.
const RULES = [
  { category: "valet_parking", match: /\b(car|cars|valet|parking|parked|garage|vehicle|keys?)\b/i, department: "Valet & parking", agent: "frontoffice", prefer: /valet|parking|bell|door|concierge/i, fallback: DUTY_MANAGER, minutes: 15 },
  { category: "luggage", match: /\b(luggage|bags?|suitcases?|porter|bellboy|bell desk)\b/i, department: "Bell desk", agent: "frontoffice", prefer: /bell|porter|luggage|concierge/i, fallback: DUTY_MANAGER, minutes: 15 },
  { category: "laundry", match: /\b(laundry|dry[- ]?clean\w*|pressing|ironing)\b/i, department: "Laundry", agent: "operations", prefer: /laundry|housekeep/i, fallback: "housekeeping_supervisor", minutes: 45 },
  { category: "housekeeping", match: /\b(towels?|pillows?|blankets?|toiletr\w*|amenit\w*|water|slippers|robes?|iron|clean\w*|housekeep\w*|turndown|crib|cot|extra bed|minibar)\b/i, department: "Housekeeping", agent: "operations", prefer: /housekeep|room attendant/i, fallback: "housekeeping_supervisor", minutes: 20 },
  { category: "transport", match: /\b(taxi|limo|limousine|driver|chauffeur|ride)\b/i, department: "Transport", agent: "transport", prefer: /transport|limousine|chauffeur/i, fallback: "transport_vendor", minutes: 30 },
  { category: "billing", match: /\b(bill|invoice|refund|charge|payment|receipt)\b/i, department: "Finance", agent: "finance", prefer: /finance/i, fallback: "finance_manager", minutes: 60 },
  { category: "it", match: /\b(wi-?fi|internet|printer|laptop|network|streaming)\b/i, department: "IT", agent: "it", prefer: /network|\bit\b/i, fallback: "it_oncall", minutes: 30 },
  { category: "engineering", match: /\b(repair|broken|leak\w*|fix|bulb|socket)\b/i, department: "Engineering", agent: "operations", prefer: /engineer/i, fallback: "duty_engineer", minutes: 30 },
];
const DEFAULT_RULE = { department: "Front office", agent: "frontoffice", prefer: /front office|guest relation|concierge/i, fallback: DUTY_MANAGER, minutes: 30 };
// Only a request for a ride goes to an external partner (a limousine company); everything else stays in the hotel.
const RIDE = /\b(taxi|limo|limousine|chauffeur|ride|airport|transfer|transport)\b/i;

// Which AI agent takes a request from the concierge, by the kind of request; its triage then picks the person.
const CATEGORY_OWNER = { valet_parking: "frontoffice", luggage: "frontoffice", wake_up_call: "frontoffice", celebration: "frontoffice", housekeeping: "operations", laundry: "operations", in_room_dining: "operations", transport: "transport" };

export function ownerOf(request) {
  if (CATEGORY_OWNER[request.category]) return CATEGORY_OWNER[request.category];
  return RULES.find((r) => r.match.test(`${request.details} ${request.location ?? ""}`))?.agent ?? "frontoffice";
}

const DEPARTMENT_AGENT = [
  [/front|reception|bell|valet|parking|concierge|reservation|guest relation/i, "frontoffice"],
  [/transport|limousine|chauffeur|driver/i, "transport"],
  [/finance|revenue|account/i, "finance"],
  [/human|people|\bhr\b/i, "hr"],
  [/\bit\b|network|technology/i, "it"],
];

const RECORD_ASSIGNMENT = {
  type: "function",
  name: "record_assignment",
  description: "Record their answer as soon as they accept or cannot take it, with the minutes until it is done.",
  parameters: {
    type: "object",
    properties: {
      accepted: { type: "boolean" },
      eta_minutes: { type: "integer", description: "Minutes until it is done (or until they are with the guest)." },
      notes: { type: "string", description: "Their plan or anything useful for the guest, in English." },
      reason: { type: "string", description: "Why they cannot take it, and who could, if not accepted." },
    },
    required: ["accepted"],
  },
};

const RECORD_GUEST_UPDATE = {
  type: "function",
  name: "record_guest_update",
  description: "Record that the guest has heard the update, plus anything they asked for.",
  parameters: {
    type: "object",
    properties: {
      guest_ok: { type: "boolean", description: "False if the guest is unhappy and wants a manager." },
      notes: { type: "string", description: "What they said or still need, in English." },
    },
    required: ["guest_ok"],
  },
};

// The running edition's people (another industry pack's installed people never take the hotel's requests).
const people = () => Object.values(CONTACTS).filter((c) => c.name && c.tickets !== false && !/\bteam\b|service desk/i.test(c.name) && inEdition(c));
// Among several matches the one who assigns the work (a supervisor or manager) comes first.
const bestMatch = (directory, pattern) => {
  const matches = directory.filter((c) => pattern.test(`${c.role} ${c.department ?? ""}`));
  return matches.find((c) => /supervisor|manager|head|lead|captain|coordinator/i.test(c.role)) ?? matches[0];
};
const agentForContact = (c) => DEPARTMENT_AGENT.find(([pattern]) => pattern.test(`${c.department ?? ""} ${c.role} ${c.organisation ?? ""}`))?.[1] ?? "operations";
const clampMinutes = (value, fallback) => (Number.isFinite(Number(value)) ? Math.min(720, Math.max(5, Math.round(Number(value)))) : fallback);
const shortTitle = (text) => {
  const words = String(text).replace(/\s+/g, " ").trim().split(" ");
  const title = words.slice(0, 9).join(" ").replace(/[.,;:]+$/, "");
  return title.charAt(0).toUpperCase() + title.slice(1) + (words.length > 9 ? "…" : "");
};
const minutesUntil = (at) => {
  const [h, m] = at.split(":").map(Number);
  const diff = h * 60 + m - hotelClock.minutes();
  return diff > 0 ? diff : null;
};

/** Priority and target time: a requested time later today schedules it; "urgent" or "now" makes it P1. */
function timing(request, baseMinutes) {
  const later = request.at ? minutesUntil(request.at) : null;
  if (later && later > 60) return { priority: "P3", minutes: later };
  if (request.urgency === "urgent" || /\b(now|asap|immediately|right away)\b/i.test(`${request.when ?? ""} ${request.details}`)) return { priority: "P1", minutes: Math.min(baseMinutes, 15) };
  return { priority: "P2", minutes: later ?? baseMinutes };
}

function ruleRoute(request) {
  const text = `${request.category ?? ""} ${request.details} ${request.location ?? ""}`;
  const rule = RULES.find((r) => r.category === request.category) ?? RULES.find((r) => r.match.test(text)) ?? DEFAULT_RULE;
  const directory = people();
  const contact = bestMatch(directory, rule.prefer) ?? CONTACTS[rule.fallback] ?? CONTACTS[DUTY_MANAGER] ?? directory[0];
  return {
    method: "Rules",
    service: shortTitle(request.details),
    department: rule.department,
    contact: contact.key,
    agent: rule.agent ?? agentForContact(contact),
    ...timing(request, rule.minutes),
    reason: `${contact.role} covers ${rule.department.toLowerCase()} requests`,
  };
}

/** The owner agent's triage: the model reads the request and the directory and picks who arranges it. */
async function aiRoute(request, guest, owner) {
  const agents = Object.values(AGENTS).filter((a) => a.key !== "concierge");
  const directory = people();
  const brief = [
    `Guest request: "${request.details}"`,
    `Concierge's category: ${request.category ?? "other"}; wanted: ${request.when ?? "as soon as possible"}; urgency: ${request.urgency ?? "normal"}${request.location ? `; where: ${request.location}` : ""}. The concierge handed it to ${owner.name} (${owner.title}).`,
    `Guest: ${guest.fullName}${guest.booking.roomNumber ? `, room ${guest.booking.roomNumber}` : ", not in a room yet"}, ${guest.loyalty?.tier ?? "Member"} member. Hotel time now: ${hotelClock.hhmm()}.`,
    "",
    "AI agents (the chosen agent phones the person):",
    ...agents.map((a) => `- ${a.key}: ${a.name}, ${a.title} (${a.department}): ${a.summary}`),
    "",
    "People and partners who can do it:",
    ...directory.map((c) => `- ${c.key}: ${c.name}, ${c.role}${c.department ? `, ${c.department}` : ""}${c.organisation && !ownOrganisation(c.organisation) ? ` (external: ${c.organisation})` : ""}`),
    "",
    "Rules: choose the ONE person who can actually do this. Prefer hotel staff for anything inside the hotel; choose an external partner only for a service they provide. Choose the AI agent whose department fits that person.",
    `Where requests belong: the guest's own car and valet parking, luggage, deliveries to the entrance or the lobby: the hotel's front office (valet, bell desk, concierge), never a limousine or transport partner. Items for the room, cleaning, laundry: housekeeping. Repairs: engineering. Chauffeured rides and airport cars: the transport partner. Bills and payments: finance. Wi-Fi and devices: IT. If nobody in the list fits exactly, choose ${CONTACTS[DUTY_MANAGER]?.name ?? "the front office manager"} (${DUTY_MANAGER}), the duty manager, who gets it done.`,
    'priority: P1 if the guest is waiting now or it is urgent, P2 within the hour, P3 when it is for later. minutes: realistic minutes until it is done (5-720).',
    'Reply with JSON only: {"service": "short title, at most 8 words", "department": "short department name", "contact": "<person key>", "agent": "<agent key>", "priority": "P1|P2|P3", "minutes": 15, "reason": "one sentence: why this person"}',
  ].join("\n");
  const answer = await Promise.race([
    chatJson(
      [
        { role: "system", content: `You are ${owner.name}, the ${owner.title} of ${config.hotel.name}. You turn guest requests into service tickets and route each to the right person.` },
        { role: "user", content: brief },
      ],
      { maxTokens: 2000 },
    ),
    new Promise((_, reject) => setTimeout(() => reject(new Error("triage timed out")), TRIAGE_TIMEOUT_MS)),
  ]);
  const contact = directory.find((c) => c.key === answer?.contact);
  if (!contact) throw new Error(`the model chose an unknown person (${answer?.contact})`);
  const external = contact.organisation && !ownOrganisation(contact.organisation);
  if (external && !RIDE.test(`${request.details} ${request.category ?? ""}`)) throw new Error(`the model chose an external partner (${contact.name}) for an in-hotel request`);
  const agent = AGENTS[answer.agent] && answer.agent !== "concierge" ? answer.agent : agentForContact(contact);
  const fallback = timing(request, 30);
  return {
    method: "AI triage",
    service: clip(answer.service, 80) || shortTitle(request.details),
    department: clip(answer.department, 40) || contact.department || "Front office",
    contact: contact.key,
    agent,
    priority: ["P1", "P2", "P3"].includes(answer.priority) ? answer.priority : fallback.priority,
    minutes: clampMinutes(answer.minutes, fallback.minutes),
    reason: phrase(answer.reason, 200) || `${contact.role} can arrange it`,
  };
}

async function route(request, guest, owner) {
  try {
    return await aiRoute(request, guest, owner);
  } catch (error) {
    console.warn(`[guest request] AI triage unavailable (${error.message}); routing by rules`);
    return ruleRoute(request);
  }
}

const roomOf = (w) => w.data.room ?? crm.get(w.guestId)?.booking.roomNumber ?? null;
const guestLine = (w) => {
  const guest = crm.get(w.guestId);
  const room = roomOf(w);
  return `${w.guestName}${room ? `, room ${room}` : ""}${guest?.loyalty?.tier ? ` (${guest.loyalty.tier} member)` : ""}`;
};
const wanted = (r) => (r.when ? ` (wanted: ${r.when})` : "");

async function logOnBooking(w, status) {
  await crm.update(
    w.guestId,
    (g) => {
      const entry = g.requests.find((r) => r.workflowId === w.id);
      if (entry) Object.assign(entry, { status, ...(w.data.ticket ? { ticket: w.data.ticket.number } : {}) });
    },
    "AI agent (operations)",
  );
}

/** Someone took the job: email them the ticket, then the concierge calls the guest back. */
async function confirm(engine, id) {
  const w = engine.get(id);
  const { ticket: t, assignment: a, request: r } = w.data;
  const person = CONTACTS[a.contact];
  await engine.update(id, (x) => {
    Object.assign(x, { status: "working", statusText: "Emailing the service ticket" });
    engine.step(x, "ticket_email", { status: "running", detail: "Sending the email…" });
  });
  const room = roomOf(w);
  const email = await engine.email(id, {
    agentKey: a.agent,
    to: person,
    kind: "service_ticket",
    subject: `${t.priority} service ticket ${t.number} · ${t.service}${room ? ` · room ${room}` : ""}`,
    heading: `Service ticket ${t.number}`,
    subheading: `${t.priority} · ${t.department} · ready by ${a.readyBy}`,
    blocks: [
      { type: "facts", rows: [["Guest", guestLine(w)], ["Request", r.details], ["Wanted", r.when ?? "as soon as possible"], ["Where", r.location], ["Assigned to", `${a.name} (${a.role})`], ["Ready by", `${a.readyBy} (${a.etaMinutes} minutes)`], ["Notes", a.notes]] },
      { type: "callout", tone: t.priority === "P1" ? "warn" : "info", title: `${t.priority}: target ${t.slaMinutes} minutes`, text: `Routed by ${AGENTS[w.lead].name} (${t.routedBy}): ${t.reason}. ${AGENTS.concierge.name} is calling the guest with the time.` },
    ],
  });
  await engine.update(id, (x) => {
    engine.step(x, "ticket_email", emailStep(email, `Ticket handed to ${email.to?.name ?? email.deliveredTo} · by email`));
    engine.addCall(x, { purpose: "guest_update", agent: "concierge", contact: `guest:${x.guestId}`, status: "queued" });
    Object.assign(x, { status: "waiting_call", statusText: `${AGENTS.concierge.name} will call ${x.guestName} back` });
    engine.step(x, "guest_call", { status: "waiting", detail: `Ready: ${AGENTS.concierge.name} will call the guest` });
  });
  await logOnBooking(engine.get(id), `arranged · ${a.name} · ready by ${a.readyBy}`);
}

/** The phone call that gets it done: the ticket owner's agent calls the person (or the duty manager after a refusal). */
function assignCall(escalation) {
  return {
    step: escalation ? "escalate_call" : "assign_call",
    title: (w, call) => `${AGENTS[call.agent].name} calls ${CONTACTS[call.contact]?.name ?? call.contact}${escalation ? " (duty manager)" : ""}`,
    brief(w, call) {
      const { ticket: t, request: r } = w.data;
      const declined = escalation ? w.data.assignments.find((a) => !a.accepted) ?? null : null;
      return {
        instructions: agentBrief({
          agent: AGENTS[call.agent],
          contact: CONTACTS[call.contact],
          goal: escalation ? `The first colleague could not take a guest request; get it arranged another way: ${t.service}.` : `Get this guest request arranged: ${t.service}.`,
          facts: [
            `Service ticket ${t.number}, priority ${t.priority} (target: within ${t.slaMinutes} minutes, by ${t.dueClock}).`,
            `Guest: ${guestLine(w)}.`,
            `What the guest asked: ${r.details}${wanted(r)}.`,
            r.location && `Where: ${r.location}.`,
            declined && `${declined.name} (${declined.role}) could not take it: ${declined.reason ?? "no answer"}.`,
          ],
          steps: [
            "In your first turn give the ticket number, the guest and room, and exactly what the guest asked for, then ask whether they can take care of it and how long it will take.",
            "Any time they give means they accept: call record_assignment with accepted true and the minutes. Don't push for sooner.",
            "If they cannot, ask who could, then call record_assignment with accepted false and the reason.",
            `Tell them the ticket is emailed to them right after the call and that ${AGENTS.concierge.name} will update the guest.`,
          ],
        }),
        tools: [RECORD_ASSIGNMENT, END_CALL],
      };
    },
    standIn(w, call) {
      const { ticket: t, request: r } = w.data;
      const contact = CONTACTS[call.contact];
      const agent = AGENTS[call.agent];
      return standInBrief({
        contact,
        greeting: `${firstName(contact.name)} speaking.`,
        situation: `${agent.name}, the hotel's AI ${agent.title.replace(/ Agent$/, "").toLowerCase()} agent, calls you with service ticket ${t.number}: the guest ${guestLine(w)} asked: ${r.details}${wanted(r)}.`,
        behaviour:
          contact.persona ||
          (escalation
            ? "Accept it: as the duty manager you will get your team on it yourself. Give a realistic time in minutes."
            : "Accept it: it is part of your job. Say you'll take care of it, give a realistic time in minutes for this kind of request, and mention one practical detail (for example where you'll meet the guest or what you'll bring)."),
      });
    },
    tools: {
      async record_assignment(engine, w, call, args) {
        const accepted = args.accepted === true;
        const eta = Math.round(Number(args.eta_minutes));
        if (accepted && !(eta > 0 && eta < 1440)) return { output: { error: "Ask how many minutes it will take, then record it." }, label: "Needs the time in minutes" };
        const contact = CONTACTS[call.contact];
        await engine.update(w.id, (x) => {
          const result = { callId: call.id, agent: call.agent, contact: call.contact, name: contact.name, role: contact.role, accepted, etaMinutes: accepted ? eta : null, readyBy: accepted ? hhmm(hotelClock.minutes() + eta) : null, notes: clip(args.notes, 200), reason: accepted ? null : phrase(args.reason, 200), at: nowIso(), clock: hotelClock.hhmm() };
          x.data.assignments = [...x.data.assignments.filter((a) => a.callId !== call.id), result];
          if (accepted) x.data.assignment = result;
          x.data.ticket.status = accepted ? "Assigned" : "Unassigned";
          x.statusText = accepted ? `${contact.name} takes it · ready in ${eta} min` : `${contact.name} can't take it`;
          engine.step(x, call.step, { status: accepted ? "done" : "failed", detail: accepted ? `${contact.name} takes it · ready in ${eta} min (by ${result.readyBy})${result.notes ? ` · ${result.notes}` : ""}` : `${contact.name} can't take it: ${result.reason ?? "not available"}` });
        });
        return {
          output: { ok: true, next: accepted ? `Thank them, say the ticket is on its way by email and ${AGENTS.concierge.name} will update the guest, then say goodbye.` : "Thank them, say you'll find someone else, then say goodbye." },
          label: accepted ? `${contact.name} takes it · ${eta} min` : `${contact.name} can't take it`,
          detail: args.notes ?? args.reason ?? null,
          crm: accepted,
        };
      },
    },
    async after(engine, w, call) {
      const answer = w.data.assignments.find((a) => a.callId === call.id);
      if (answer?.accepted) return confirm(engine, w.id);
      const manager = CONTACTS[DUTY_MANAGER];
      if (!escalation && manager && call.contact !== DUTY_MANAGER) {
        await engine.update(w.id, (x) => {
          if (!answer) engine.step(x, call.step, { status: "failed", detail: `${call.contactName} did not answer` });
          engine.insertSteps(x, "assign_call", [{ key: "escalate_call", actor: x.lead, title: "Escalate to the duty manager" }]);
          engine.addCall(x, { purpose: "escalate", agent: x.lead, contact: DUTY_MANAGER, status: "queued" });
          x.data.ticket.status = "Escalated";
          Object.assign(x, { status: "waiting_call", statusText: `${AGENTS[x.lead].name} will call ${manager.name}, the duty manager` });
          engine.step(x, "escalate_call", { status: "waiting", detail: `Ready: ${AGENTS[x.lead].name} will call ${manager.name} (${manager.role})` });
        });
        return;
      }
      await engine.update(w.id, (x) => {
        if (!answer) engine.step(x, call.step, { status: "failed", detail: "No answer · retry the call" });
        x.data.ticket.status = "Unassigned";
        Object.assign(x, { status: "needs_attention", statusText: answer ? "Nobody could take it · a person must arrange it" : "No answer · retry the call" });
      });
      await logOnBooking(engine.get(w.id), "needs a person");
    },
  };
}

export default {
  type: "guest_request",
  label: "Guest request",
  lead: "operations",
  steps: [
    { key: "request", actor: "concierge", title: "Guest asked for something" },
    { key: "triage", actor: "operations", title: "Raise the service request and pick who arranges it" },
    { key: "assign_call", actor: "operations", title: "Assign it to the right person" },
    { key: "ticket_email", actor: "operations", title: "Hand over the service ticket" },
    { key: "guest_call", actor: "concierge", title: "Confirm it with the guest" },
    { key: "booking", actor: "booking", title: "Log it on the booking in the CRM" },
  ],

  title: (w) => `${w.data.ticket?.service ?? shortTitle(w.data.request.details)} for ${w.guestName}`,

  async create(engine, { guest, conversationId = null, channel = null, request, trigger = null, owner: ownerKey = null }) {
    // The same request handed over twice in one conversation (a retried tool call) is one mission.
    const same = (w) => w.type === this.type && w.sourceConversationId === conversationId && w.status === "waiting_handoff" && w.data.request.details.toLowerCase() === request.details.toLowerCase();
    const existing = conversationId && engine.list().find(same);
    if (existing) return existing;
    // The autopilot names the agent whose desk the request lands on (e.g. the concierge for a table or a spa booking).
    const owner = AGENTS[ownerKey] ?? AGENTS[ownerOf(request)];
    const w = await engine.create(this, {
      guestId: guest.id,
      guestName: guest.fullName,
      sourceConversationId: conversationId,
      sourceChannel: channel,
      trigger,
      lead: owner.key,
      data: { room: guest.booking.roomNumber ?? null, request, ticket: null, assignments: [], assignment: null, guestUpdate: null },
      steps: {
        request: { status: "done", detail: `${request.details}${wanted(request)}` },
        triage: { actor: owner.key, status: "waiting", detail: conversationId ? `${owner.name} starts as soon as the guest conversation ends` : "Starting…" },
      },
    });
    await crm.update(
      guest.id,
      (g) => g.requests.push({ id: newId("R"), category: request.category ?? "other", details: request.details, time: request.when ?? null, status: `handed to ${owner.name} (${owner.title})`, source: "AI agent (concierge)", workflowId: w.id, createdAt: nowIso() }),
      "AI agent (concierge)",
    );
    return w;
  },

  /** Runs when the guest conversation has ended (or at once for requests started in the app): triage and routing. */
  async onRelease(engine, w) {
    const owner = AGENTS[w.lead];
    await engine.update(w.id, (x) => {
      Object.assign(x, { status: "working", statusText: `${owner.name} is triaging the request` });
      engine.step(x, "triage", { status: "running", detail: "Reading the request and checking who can arrange it…" });
    });
    const routing = await route(w.data.request, crm.get(w.guestId), owner);
    const contact = CONTACTS[routing.contact];
    // The lead raised the ticket; its triage may pass the call itself to the agent whose department fits the person.
    const caller = AGENTS[routing.agent];
    await engine.update(w.id, (x) => {
      const sequence = engine.list().filter((y) => y.data?.ticket).length + 1;
      const t = (x.data.ticket = {
        number: `SR-${new Date().getFullYear()}-${String(sequence).padStart(5, "0")}`,
        service: routing.service,
        department: routing.department,
        priority: routing.priority,
        slaMinutes: routing.minutes,
        dueClock: hhmm(hotelClock.minutes() + routing.minutes),
        owner: routing.agent,
        contact: routing.contact,
        routedBy: routing.method,
        reason: routing.reason,
        raisedAt: nowIso(),
        raisedClock: hotelClock.hhmm(),
        raisedBy: `${owner.name}, ${owner.title}`,
        status: "Open",
      });
      engine.step(x, "triage", { status: "done", detail: `${t.number} · ${t.department} · ${t.priority} (${t.slaMinutes} min) · ${contact.name}, ${contact.role} · ${routing.method}` });
      for (const step of x.steps.filter((s) => ["assign_call", "ticket_email"].includes(s.key))) step.actor = routing.agent;
      engine.step(x, "assign_call", { title: `${caller.name} phones ${contact.name} to arrange it`, status: "waiting", detail: `Ready: ${caller.name} will call ${contact.name}, ${contact.role}` });
      engine.addCall(x, { purpose: "assign", agent: routing.agent, contact: routing.contact, status: "queued" });
      Object.assign(x, { status: "waiting_call", statusText: `${caller.name} will call ${contact.name}` });
    });
    await logOnBooking(engine.get(w.id), `ticket raised · ${contact.name} (${contact.role})`);
  },

  calls: {
    assign: assignCall(false),
    escalate: assignCall(true),

    guest_update: {
      step: "guest_call",
      title: (w) => `${AGENTS.concierge.name} calls ${w.guestName} back`,
      brief(w) {
        const { ticket: t, assignment: a, request: r } = w.data;
        return {
          instructions: agentBrief({
            agent: AGENTS.concierge,
            contact: guestContact(crm.get(w.guestId)),
            goal: "Call the guest back to confirm their request is arranged.",
            facts: [`The guest asked: ${r.details}${wanted(r)}.`, `Service ticket ${t.number}: ${a.name}, our ${a.role}, takes care of it; ready in about ${a.etaMinutes} minutes (by ${a.readyBy}).`, a.notes && `${firstName(a.name)} said: ${a.notes}`],
            steps: ["Give the update in one turn: who takes care of it and when.", "Ask whether that works for them and whether they need anything else for it.", "Call record_guest_update with what they said."],
            rules: ["Speak the guest's language (English unless they speak Arabic)."],
          }),
          tools: [RECORD_GUEST_UPDATE, END_CALL],
        };
      },
      standIn(w) {
        const contact = guestContact(crm.get(w.guestId));
        const room = roomOf(w);
        return standInBrief({
          contact: { ...contact, role: room ? `a guest staying in room ${room}` : "a hotel guest" },
          greeting: "Hello?",
          situation: `Earlier you asked the hotel's concierge: ${w.data.request.details}. Now the hotel calls you back.`,
          behaviour: contact.persona || "Be pleased that it is arranged. Say the time works for you and thank them.",
        });
      },
      tools: {
        async record_guest_update(engine, w, call, args) {
          await engine.update(w.id, (x) => {
            x.data.guestUpdate = { ok: args.guest_ok !== false, notes: clip(args.notes, 200), at: nowIso() };
            engine.step(x, "guest_call", { status: "done", detail: `Guest informed${x.data.guestUpdate.notes ? ` · ${x.data.guestUpdate.notes}` : ""}` });
          });
          return { output: { ok: true, next: "Thank them warmly, say goodbye and call end_call." }, label: "Guest informed", detail: args.notes ?? null };
        },
      },
      async after(engine, w) {
        const done = w.data.guestUpdate;
        const { ticket: t, assignment: a } = w.data;
        await engine.update(w.id, (x) => {
          if (!done) engine.step(x, "guest_call", { status: "failed", detail: "The guest did not answer; the update is on their booking" });
          engine.step(x, "booking", { status: "done", detail: `${t.number} logged on the booking · ${a.name} · ready by ${a.readyBy}` });
          x.data.ticket.status = "Arranged";
          Object.assign(x, { status: "completed", statusText: `${t.number} arranged by ${a.name} · guest ${done ? "informed" : "not reached"}` });
        });
        await logOnBooking(engine.get(w.id), `arranged · ${a.name} · ready by ${a.readyBy}${done?.notes ? ` · guest: ${done.notes}` : ""}`);
      },
    },
  },

  /** Retry: route again if triage never finished, otherwise call the last person again. */
  async retry(engine, w) {
    if (w.status !== "needs_attention") return null;
    if (!w.data.ticket) {
      await this.onRelease(engine, w);
      return engine.get(w.id);
    }
    const last = [...w.calls].reverse().find((c) => c.purpose !== "guest_update");
    if (!last) return null;
    return engine.update(w.id, (x) => {
      const again = engine.addCall(x, { purpose: last.purpose, agent: last.agent, contact: last.contact, status: "queued" });
      engine.step(x, again.step, { status: "waiting", detail: `Ready: ${AGENTS[last.agent].name} will call ${again.contactName} again` });
      Object.assign(x, { status: "waiting_call", statusText: `${AGENTS[last.agent].name} will call ${again.contactName} again` });
    });
  },

  /** After a restart: finish the triage or the ticket email that was in progress. */
  async recover(engine, w) {
    if (!w.data.ticket) {
      this.onRelease(engine, w).catch((error) => console.error(`[workflow] ${w.id} could not route:`, error.message));
      return true;
    }
    if (w.data.assignment && !w.calls.some((c) => c.purpose === "guest_update")) {
      confirm(engine, w.id).catch((error) => console.error(`[workflow] ${w.id} could not continue:`, error.message));
      return true;
    }
    return false;
  },
};
