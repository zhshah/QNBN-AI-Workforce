import path from "node:path";
import { EventEmitter } from "node:events";
import { readJson, writeQueue } from "./store.js";
import { directory, GUID } from "./directory.js";

/**
 * Designated approvers: the people nominated, in order, for each kind of approval the platform asks a person for, from
 * rate changes and purchase orders to new service orders, credits, central office access, approvals in processes and
 * plans and the AI agents' own actions. The first nominee who is not the person who asked gets the approval (separation
 * of duties: nobody approves their own request); the others stand in. A kind with nobody nominated follows the kind its
 * approvals went to before it had a list of its own (its `fallback`), else Access management decides: anyone whose role
 * may approve the amount. The catalogue says, for each kind, what arrives, from where and how the approvers are told;
 * ROUTING lists every approval and decision in the platform, the ones no list routes too.
 */

// APPROVERS_FILE: where the nominees are kept (the tests use a temporary one).
const FILE = process.env.APPROVERS_FILE || path.join(import.meta.dirname, "..", "data", "approvers.json");
const MAX_PEOPLE = 5;
const DAY = 86_400_000;

/** The groups the kinds of approval are shown in, in this order. */
export const APPROVAL_GROUPS = ["Commercial", "Finance", "Operations", "AI agents & automation"];

/** Where approvals come from (each kind's `sources`); one with `editions` exists in those editions only. */
export const SOURCES = {
  agents: { label: "AI agents", detail: "An agent's own request in a conversation or a mission, when its permissions say to ask a person first" },
  processes: { label: "Designed processes", detail: "Approval steps in processes from the Designer, however they start: a person, a record, a schedule, an alarm or an event" },
  orchestrator: { label: "AI Orchestrator plans", detail: "Approval steps in a plan a person confirmed" },
  intake: { label: "Order intake from Dynamics 365", detail: "New orders placed in Dynamics 365 or sent by an operator's BSS (TM Forum TMF622)", editions: ["telecom"] },
  chats: { label: "Microsoft Teams and Copilot chats", detail: "A colleague asks an agent for a change in a chat", editions: ["hospitality"] },
  missions: { label: "Missions' purchase orders", detail: "A purchase order a mission waits on above the finance threshold", editions: ["hospitality"] },
  disputes: { label: "Billing disputes", detail: "A dispute settled with a credit note, on the dispute itself or by an agent in a confirmed plan", editions: ["telecom"] },
  access: { label: "Central office access", detail: "Requests to visit a central office, from the console, the service desk and agents in confirmed plans", editions: ["telecom"] },
  autonomy: { label: "Autonomous decisions", detail: "Decisions the autonomy policy sends to a person" },
  desks: { label: "Email and service desks", detail: "A plan from an email, a call or a chat that the desk can't run on its own" },
};

/** How approvers are told (each kind's `channels`, each routing row's `told`). */
export const CHANNELS = {
  app: { label: "In the app", detail: "Human in the loop's queue, the mission and the page the request belongs to" },
  teams: { label: "Microsoft Teams", detail: "A card in the first approver's chat with the app, or in a team channel" },
  email: { label: "Email", detail: "A link to decide in the app, when nobody who may decide can be reached in Microsoft Teams" },
  sms: { label: "SMS", detail: "Human in the loop's escalation rules" },
  whatsapp: { label: "WhatsApp", detail: "Human in the loop's escalation rules" },
  phone: { label: "Phone call", detail: "Human in the loop's escalation rules: an AI agent calls the person" },
};

/**
 * The kinds of approval. The first five keep the keys saved lists have always used. `fallback`: the kind whose approvers
 * decide while nobody is nominated for this one (where its approvals went before it had its own list). `ops`: the agent
 * operations whose own limits say when one reaches a person. `examples.telecom` for the Telecommunications edition,
 * `examples.other` for the others; a kind with `editions` is used in those editions only.
 */
export const APPROVAL_TYPES = [
  {
    key: "rates",
    label: "Rate changes",
    group: "Commercial",
    detail: "A price or rate an AI agent wants to move beyond its own limit, or below the floor",
    what: "A price an AI agent wants to set beyond what it may change on its own: an offer, a tariff exception or a rate.",
    examples: {
      telecom: ["Amira asks to offer Vodafone Qatar a 100G wavelength 12% under the published tariff for a three-year term.", "A retention offer that lowers an enterprise client's monthly charge more than Amira may on her own."],
      other: ["An agent asks to cut tomorrow's price by 18% when it may move prices by 10% on its own.", "A colleague asks an agent in Microsoft Teams for a rate below the floor."],
    },
    sources: ["agents", "processes", "orchestrator", "chats"],
    channels: ["app", "teams", "email"],
    ops: ["rate.change"],
    limitNote: "A price has no amount, so any approval limit covers it; each agent's own limit is in Access management › AI agents.",
  },
  {
    key: "discounts",
    label: "Discounts, waivers and refunds",
    group: "Commercial",
    detail: "Fees the agents want to waive, discounts and refunds",
    what: "A discount, a fee an AI agent wants to waive or a refund, above what the agent may give on its own.",
    examples: {
      telecom: ["Amira asks to give Hamad Medical a 10% volume discount (about QAR 12,000) on three new links.", "Waive the set-up fee for an enterprise client that signs a three-year term."],
      other: ["An agent asks to waive a QAR 450 late fee for a long-standing customer.", "A refund of a charge that was posted twice."],
    },
    sources: ["agents", "processes", "orchestrator"],
    channels: ["app", "teams", "email"],
    ops: ["fee.waive"],
    limitNote: "The approver's approval limit must cover the amount; each agent's own limit is in Access management › AI agents.",
  },
  {
    key: "purchases",
    label: "Purchase orders",
    group: "Finance",
    detail: "Purchase orders and spend with partners and suppliers",
    what: "A purchase order or spend with a partner or supplier above the AI agent's own limit: crews, contractors, spares and services.",
    examples: {
      telecom: ["Ziad asks to approve emergency splicing crews, spare cable and overtime (QAR 35,000) after a fibre cut.", "Restock two GPON OLT line cards from Nordline Access Systems (QAR 77,000).", "Splicing crews out of hours and temporary optics for MWC Doha (QAR 64,000)."],
      other: ["A contractor's call-out above the agent's spend limit.", "A supplier's purchase order the finance agent may not approve on its own."],
    },
    sources: ["agents", "processes", "orchestrator", "missions"],
    channels: ["app", "teams", "email"],
    ops: ["po.request", "po.approve"],
    limitNote: "The approver's approval limit must cover the amount; each agent's own limits are in Access management › AI agents.",
  },
  {
    key: "compensation",
    label: "Compensation and goodwill",
    group: "Commercial",
    detail: "Goodwill and service recovery for a customer",
    what: "Goodwill for a customer after something went wrong, beyond what the contract owes: a goodwill credit, a free period or a gesture.",
    examples: {
      telecom: ["Amira recommends a QAR 60,000 goodwill credit in a save plan for an operator whose revenue is at risk.", "A service recovery decision the autonomy policy sends to a person after repeated outages on one client's circuits."],
      other: ["A goodwill gesture after a complaint, above the agent's own limit.", "A service recovery decision the autonomy policy sends to a person."],
    },
    sources: ["autonomy", "processes", "orchestrator", "agents"],
    channels: ["app", "teams", "email"],
    ops: ["fee.waive"],
    fallback: "discounts",
    limitNote: "The approver's approval limit must cover the amount.",
  },
  {
    key: "other",
    label: "Anything else",
    singular: true,
    group: "AI agents & automation",
    detail: "Every other approval the agents ask a person for",
    what: "Every other approval the AI agents ask a person for, and the kinds that follow it while nobody is nominated for them.",
    examples: {
      telecom: ["Amira asks to post a charge to a client's account above her own limit.", "A new service order or a process's approval step, while nobody is nominated for those kinds."],
      other: ["An agent asks to post a charge above its own limit.", "An autonomous decision, while nobody is nominated for that kind."],
    },
    sources: ["agents", "processes", "orchestrator", "autonomy"],
    channels: ["app", "teams", "email"],
    ops: ["charge.post"],
    limitNote: "The approver's approval limit must cover the amount.",
  },
  {
    key: "orders",
    label: "New service orders",
    group: "Commercial",
    detail: "A client's new service order, or a change to one, that needs a person's approval",
    what: "A client's new service order, or a change to one, that needs a person's go-ahead: its commercial terms, its build or an exception.",
    examples: {
      telecom: ["Order SO-26-4310 for Ooredoo is above QAR 25,000 a month: its commercial terms wait for approval before the site survey.", "An order Vodafone Qatar's BSS sends through TMF622 runs the same process, and its approval comes here too."],
      other: ["A new order a connected system sends that needs a person's go-ahead before work starts."],
    },
    sources: ["intake", "processes", "orchestrator"],
    channels: ["app", "teams", "email"],
    fallback: "other",
    editions: ["telecom"],
    limitNote: "The order's process says when a person decides (the ready-made one: above QAR 25,000 a month). Price changes and discounts on an order keep their own approvers.",
  },
  {
    key: "credits",
    label: "Credits and credit notes",
    group: "Finance",
    detail: "Service credits, SLA claims and the credit notes that settle billing disputes",
    what: "Money that goes back to a client under the contract: service credits and SLA claims, and the credit note that settles a billing dispute.",
    examples: {
      telecom: ["Amira asks to apply QAR 1,200 of SLA service credits to Ooredoo's next invoice after a P1 outage ran past its restoration target.", "Billing dispute BD-26-014 is settled with a QAR 8,400 credit note for Vodafone Qatar.", "Free days on order SO-26-4224 for a late supply date, under the SLA annex."],
      other: ["A credit note for a customer's overcharge.", "Service credits owed under a service level agreement."],
    },
    sources: ["disputes", "processes", "orchestrator", "agents"],
    channels: ["app", "teams", "email"],
    ops: ["fee.waive"],
    fallback: "discounts",
    limitNote: "The approver's approval limit must cover the credit.",
  },
  {
    key: "access-requests",
    label: "Central office access",
    singular: true,
    group: "Operations",
    detail: "A colocated client's visit to its equipment in a central office",
    what: "A colocated client asks to reach its equipment in a central office: the visit, its escort and the permit to work.",
    examples: {
      telecom: ["Vodafone Qatar asks to send two engineers to its rack at Msheireb central office on Sunday at 09:00.", "Ooredoo needs an emergency visit to West Bay central office within the hour, with less than two working days' notice."],
      other: [],
    },
    sources: ["access", "orchestrator", "processes"],
    channels: ["app", "teams"],
    editions: ["telecom"],
    limitNote: "No amount: with nobody nominated, anyone whose role has Approve and reject decides. Visits are asked for two working days ahead unless it is an emergency.",
  },
  {
    key: "processes",
    label: "Approvals in processes and plans",
    group: "Operations",
    detail: "Approval steps in designed processes and AI Orchestrator plans",
    what: "An approval step in a designed process or a confirmed AI Orchestrator plan, and what its agents must ask a person about while it runs, when no kind above covers it.",
    examples: {
      telecom: ["Yousef asks to approve the change window for a re-splice on the West Bay to Msheireb route.", "The quarter's QoS submission to the CRA waits for sign-off before Amira files it."],
      other: ["A sign-off step in a process from the Designer.", "A step of a confirmed plan that needs a person's go-ahead."],
    },
    sources: ["processes", "orchestrator"],
    channels: ["app", "teams", "email"],
    fallback: "other",
    limitNote: "The process or the plan says when a person signs off; the approver's approval limit must cover any amount.",
  },
  {
    key: "autonomy",
    label: "Agent actions and autonomous decisions",
    group: "AI agents & automation",
    detail: "What an AI agent wants to do on its own beyond its permissions or the autonomy policy",
    what: "What an AI agent wants to do on its own when its permissions or the autonomy policy say a person decides first: an autonomous decision above the spend limit, a call or a message, or a plan from an email or a call.",
    examples: {
      telecom: ["The autonomy policy holds a QAR 18,000 predictive maintenance job on a splice closure for a person: it is above the agents' spend limit.", "When Karim's permissions say to ask before calling a contractor, his call to Gulf FiberWorks waits for a yes.", "The email desk can't run an operator's emailed request on its own, so a person confirms its plan."],
      other: ["The autonomy policy sends a maintenance job above the agents' spend limit to a person.", "An agent whose permissions say to ask before it sends a WhatsApp message."],
    },
    sources: ["autonomy", "agents", "desks"],
    channels: ["app", "teams", "email"],
    fallback: "other",
    limitNote: "The autonomy policy and each agent's permissions (Access management › AI agents) say what needs a person. Confirming a desk's plan needs Start missions; the rest, Approve and reject.",
  },
];
const TYPE = Object.fromEntries(APPROVAL_TYPES.map((t) => [t.key, t]));
for (const t of APPROVAL_TYPES) t.id = t.key;

/**
 * Every kind of approval or decision in the platform: the request, the kind of approval it is routed as (null: no list
 * routes it; "tasks": not an approval) and how the people are told. A row with `editions` exists in those editions only.
 */
export const ROUTING = [
  { id: "rate", kind: "A price or rate change an AI agent asks for", type: "rates", told: ["app", "teams", "email"], note: "Within its own limit the agent changes the price itself." },
  { id: "rate-chat", kind: "A rate change a colleague asks an agent for in Microsoft Teams or Copilot", type: "rates", told: ["app", "teams"], note: "Never the colleague who asked.", editions: ["hospitality"] },
  { id: "discount", kind: "A discount, a fee waiver or a refund above an agent's own limit", type: "discounts", told: ["app", "teams", "email"] },
  { id: "goodwill", kind: "Goodwill for a customer, and service recovery decisions", type: "compensation", told: ["app", "teams", "email"] },
  { id: "order", kind: "A new service order's approval, from Dynamics 365 or an operator's BSS (TMF622)", type: "orders", told: ["app", "teams", "email"], note: "Dynamics 365 shows the order waiting for approval.", editions: ["telecom"] },
  { id: "purchase", kind: "A purchase order or spend above an agent's own limit", type: "purchases", told: ["app", "teams", "email"] },
  { id: "mission-po", kind: "A purchase order a mission waits on, above the finance threshold", type: "purchases", told: ["app", "teams", "email"], editions: ["hospitality"] },
  { id: "credit", kind: "A service credit, an SLA claim or a credit note in a process or a plan", type: "credits", told: ["app", "teams", "email"] },
  { id: "dispute", kind: "A billing dispute settled with a credit note", type: "credits", told: ["app"], note: "Decided on the dispute in the CRM (Billing).", editions: ["telecom"] },
  { id: "access", kind: "A client's request to visit a central office", type: "access-requests", told: ["app"], note: "Decided on the request in the CRM (Site access).", editions: ["telecom"] },
  { id: "process", kind: "An approval step in a designed process", type: "processes", told: ["app", "teams", "email"] },
  { id: "plan", kind: "An approval step in a confirmed AI Orchestrator plan", type: "processes", told: ["app", "teams", "email"], note: "A plan can name the one person who approves a step, when they are one of these approvers." },
  { id: "agent-op", kind: "A call, a message or a record change an AI agent's permissions say to ask about", type: "autonomy", told: ["app", "teams", "email"], note: "Inside a process or a plan, it goes with that process's approvals." },
  { id: "autonomy", kind: "An autonomous decision above the autonomy policy's limits", type: "autonomy", told: ["app", "teams", "email"] },
  { id: "desk-plan", kind: "A plan from an email, a call or a chat that the desk can't run on its own", type: "autonomy", told: ["app", "teams", "email"], note: "Confirming it needs Start missions." },
  { id: "anything", kind: "Anything else an AI agent asks a person", type: "other", told: ["app", "teams", "email"] },
  { id: "plan-confirm", kind: "Confirming an AI Orchestrator plan", type: null, decides: "The person who asked for it, with Start missions: every step is checked again for them", told: ["app"] },
  { id: "decision-room", kind: "A Decision Room decision", type: null, decides: "Anyone with Approve and reject whose approval limit covers the chosen option's cost", told: ["app"] },
  { id: "noc-change", kind: "A network change in the change calendar", type: null, decides: "The change advisory board at its weekly meeting; an urgent change, the duty NOC manager", told: ["app"], editions: ["telecom"] },
  { id: "lesson", kind: "A lesson the AI agents learned", type: null, decides: "A Global Administrator approves, edits or rejects it in Learning", told: ["app"] },
  { id: "task", kind: "A task an AI agent hands a person", type: "tasks", decides: "The person it was given to marks it done, or a colleague with Start missions does for them", told: ["app", "teams"] },
  { id: "escalation", kind: "Anything that waits too long for a person", type: null, decides: "Not a decision: Human in the loop alerts the approver, then the backup and the manager, until someone takes it", told: ["app", "teams", "email", "sms", "whatsapp", "phone"] },
];

const lower = (value) => String(value ?? "").trim().toLowerCase();
const clip = (value, max) => String(value ?? "").replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
const qar = (n) => `QAR ${Math.round(n).toLocaleString("en-US")}`;
const names = (people) => people.map((p) => p.name);
const orList = (list) => (list.length > 1 ? `${list.slice(0, -1).join(", ")} or ${list.at(-1)}` : (list[0] ?? ""));

// ---------- the kind of an approval ----------

const PURCHASE_OPS = new Set(["po.request", "po.approve"]);
const MONEY_OPS = new Set(["fee.waive", "charge.post"]);
// Money that goes back to a client under the contract, goodwill beyond it, and an agent deciding a client's site visit.
const CREDIT = /\b(?:credit notes?|service credits?|sla (?:credits?|claims?|annex)|billing disputes?|free days?)\b/i;
const GOODWILL = /\bgoodwill\b|\bcompensat/i;
const ACCESS_DECISION = /\bdecide central office access\b/i;
// The autonomous decisions that are service recovery (as they always were) or credits.
const RECOVERY = /recovery|compensat|goodwill/i;
const ORIGINS = new Set(["order", "process", "orchestrator", "dispute", "access", "decision", "desk", "agent"]);

let missionOf = null;

/** How a request's mission is found (workflows.get): an approval raised in a process, a plan or an order's run is typed by it. */
export function useMissions(lookup) {
  missionOf = typeof lookup === "function" ? lookup : null;
}

function missionFor(item, mission) {
  if (mission) return mission;
  if (!item.missionId || !missionOf) return null;
  try {
    return missionOf(item.missionId) ?? null;
  } catch {
    return null;
  }
}

/** Where an item comes from, as far as its kind depends on it: a hint (`source`), its shape, its payload or its mission. */
function originOf(item, mission) {
  if (ORIGINS.has(item.source)) return item.source;
  if (item.signalId !== undefined && item.mode !== undefined && item.category !== undefined) return "decision";
  if (item.kind === "plan" || item.payload?.plan) return "desk";
  if (item.payload?.thread) return "orchestrator";
  const w = missionFor(item, mission);
  if (w?.data?.record?.source === "orders") return "order";
  if (w?.type === "custom") return w.data?.scenario?.origin === "orchestrator" ? "orchestrator" : "process";
  return null;
}

/**
 * The kind of approval something is, as Access management › Approvers routes it: an AI agent's request
 * (server/agent-access.js: its operation, its payload and the mission it belongs to), an autonomous decision, or a record
 * whose `source` says what it is ("dispute": a billing dispute's credit note, "access": a central office visit; "order",
 * "process", "orchestrator", "desk" and "agent" for a request that is not raised yet). A price stays a rate change and
 * money stays a discount, a credit or goodwill wherever it is asked; a person's task is not an approval ("tasks").
 */
export function typeOf(item, { mission = null } = {}) {
  if (!item) return "other";
  if (item.payload?.task || item.kind === "task") return "tasks";
  const explicit = item.payload?.approvalType ?? item.approvalType ?? null;
  if (explicit === "tasks") return "tasks";
  if (explicit && TYPE[explicit]) return explicit;
  const origin = originOf(item, mission);
  if (origin === "dispute") return "credits";
  if (origin === "access") return "access-requests";
  if (origin === "decision") return RECOVERY.test(item.category ?? "") ? "compensation" : CREDIT.test(item.category ?? "") ? "credits" : "autonomy";
  const op = item.op ?? null;
  const text = [item.what, item.opLabel, item.title, item.payload?.card?.title].filter(Boolean).join(" ");
  if (op === "rate.change") return "rates";
  if (MONEY_OPS.has(op)) {
    if (CREDIT.test(text)) return "credits";
    if (GOODWILL.test(text)) return "compensation";
    if (op === "fee.waive") return "discounts";
  }
  if (ACCESS_DECISION.test(text)) return "access-requests";
  if (origin === "order") return "orders";
  if (PURCHASE_OPS.has(op)) return "purchases";
  if (origin === "process" || origin === "orchestrator") return "processes";
  if (origin === "desk") return "autonomy";
  // Any other operation an agent's permissions say to ask a person about: a call, a message, a record, a hand-off.
  if (op && op !== "charge.post") return "autonomy";
  return "other";
}

/** The kind of approval an AI agent's request is (its operation, payload and mission). A person's task is its own kind. */
export const typeOfRequest = (r) => typeOf(r);

/** The kind of an autonomous decision: service recovery is compensation, the rest the agents' own decisions. */
export const typeOfDecision = (d) => typeOf({ ...(d ?? {}), source: "decision" });

/**
 * How many approvals of each kind wait now, arrived in the last `days` and were decided in them: the AI agents' requests
 * (and, for the ones the store no longer keeps, the audit log's approval events), autonomous decisions, missions'
 * purchase orders ({ mission, waiting }), central office access requests and billing disputes. Tasks are not counted.
 */
export function countApprovals({ requests = [], audit = [], decisions = [], purchases = [], access = [], disputes = [] } = {}, { now = Date.now(), days = 30, today = null } = {}) {
  const since = now - days * DAY;
  const out = Object.fromEntries(APPROVAL_TYPES.map((t) => [t.key, { pending: 0, last30d: 0, decided30d: 0 }]));
  const time = (value) => {
    const t = typeof value === "number" ? value : Date.parse(value ?? "");
    return Number.isFinite(t) ? t : null;
  };
  const add = (type, { pending = false, at = null, decidedAt = null }) => {
    const c = out[type];
    if (!c) return;
    if (pending) c.pending++;
    const asked = time(at);
    if (pending || (asked != null && asked >= since && asked <= now)) c.last30d++;
    const decided = time(decidedAt);
    if (decided != null && decided >= since && decided <= now) c.decided30d++;
  };
  const seen = new Set();
  for (const r of requests) {
    if (!r?.id || r.practice) continue;
    seen.add(r.id);
    add(typeOf(r), { pending: r.status === "pending", at: r.at, decidedAt: ["approved", "declined"].includes(r.status) ? r.decidedAt : null });
  }
  const older = new Map();
  for (const e of audit) {
    const d = e?.data ?? {};
    if (!["approval.requested", "approval.decided"].includes(d.type) || !d.requestId || seen.has(d.requestId) || d.practice) continue;
    const x = older.get(d.requestId) ?? { r: { id: d.requestId, op: d.op ?? null, opLabel: d.opLabel ?? null, what: d.what ?? null, kind: d.kind ?? null, missionId: d.missionId ?? null }, at: null, decidedAt: null };
    if (d.type === "approval.requested") x.at = e.at;
    else if (["approved", "declined"].includes(d.decision)) x.decidedAt = e.at;
    older.set(d.requestId, x);
  }
  for (const x of older.values()) add(typeOf(x.r), { at: x.at ?? x.decidedAt, decidedAt: x.decidedAt });
  for (const d of decisions) {
    if (!d || !(d.mode === "approval" || d.status === "waiting_approval")) continue;
    const decided = d.approvedBy || d.status === "declined";
    add(typeOfDecision(d), { pending: d.status === "waiting_approval" && (!today || d.day === today), at: d.at, decidedAt: decided ? d.decidedAt : null });
  }
  for (const { mission: w, waiting = false } of purchases) {
    const po = w?.data?.po;
    if (!po || !(waiting || po.approval)) continue;
    add(typeOf({ op: "po.approve", missionId: w.id }, { mission: w }), { pending: waiting, at: w.createdAt, decidedAt: po.approval?.at ?? null });
  }
  for (const a of access) add("access-requests", { pending: a.status === "Requested", at: a.requestedAt, decidedAt: a.decidedAt });
  for (const x of disputes) add("credits", { pending: Boolean(x.open), at: x.noticeAt, decidedAt: x.resolvedAt });
  return out;
}

// ---------- people ----------

/** Whether two people are the same person (directory object ID or account name). */
export const samePerson = (a, b) => Boolean(a && b) && ((a.id && b.id && lower(a.id) === lower(b.id)) || (a.upn && b.upn && lower(a.upn) === lower(b.upn)));

/** The person a plan named, as routing and decisions see them: their directory account when the plan has their object ID. */
function canonical(p) {
  if (!p?.name || !(p.id || p.upn)) return null;
  if (!GUID.test(p.id ?? "")) return { id: p.id ?? null, upn: p.upn ? lower(p.upn) : null, name: clip(p.name, 120) };
  const user = directory.user(p.id);
  return { id: p.id, upn: user?.userPrincipalName ?? null, name: user?.displayName ?? clip(p.name, 120) };
}

/** Whether `identity` is the person a plan named: by directory object ID when there is one, else by account name. */
export function isNamed(identity, p) {
  if (!identity || !p) return false;
  if (GUID.test(p.id ?? "")) return lower(identity.id) === lower(p.id);
  if (p.upn) return lower(identity.upn) === lower(p.upn);
  return Boolean(p.id) && lower(identity.id) === lower(p.id);
}

/** A role that may approve, in words: "Finance Approver (up to QAR 10,000)". */
const roleText = (r) => `${r.name} (${r.limit == null ? "no limit" : `up to ${qar(r.limit)}`})`;

class Approvers extends EventEmitter {
  #saved = null;
  #defaults = {};
  #write = writeQueue(FILE, "approvers");

  /** `defaults` ({ rates: [{ id, note }] }) apply until an administrator changes the list. */
  async load(defaults = {}) {
    this.#defaults = defaults;
    const data = await readJson(FILE);
    if (data?.version === 1) this.#saved = data;
  }

  #entries(type) {
    return this.#saved?.types?.[type]?.people ?? this.#defaults[type] ?? [];
  }

  /** The people nominated for this kind itself, in order, as directory people ({ id, name, upn, note }); people who left are skipped. */
  own(type) {
    return this.#entries(type)
      .map((e) => {
        const user = directory.user(e.id);
        return user && user.accountEnabled ? { id: user.id, name: user.displayName, upn: user.userPrincipalName, note: e.note || null } : null;
      })
      .filter(Boolean);
  }

  /** The kind whose approvers decide this one now: its fallback, while nobody is nominated for it and someone is there. */
  follows(type) {
    const parent = TYPE[type]?.fallback ?? null;
    return parent && !this.own(type).length && this.own(parent).length ? parent : null;
  }

  /** The nominees of one kind, in order: its own people, else (while it has none) those of the kind it falls back to. */
  nominees(type) {
    const own = this.own(type);
    if (own.length) return own;
    const parent = TYPE[type]?.fallback;
    return parent ? this.own(parent) : [];
  }

  /**
   * The person a plan named to decide an approval of this kind, when they may: never the requester, and one of the
   * designated approvers whenever Access management names any for the kind. { person (null: not honoured), designated }.
   */
  named(type, nominee, { requester = null } = {}) {
    const person = canonical(nominee);
    const designated = this.nominees(type).filter((p) => !samePerson(p, requester));
    if (!person || (requester && samePerson(person, requester))) return { person: null, designated };
    if (designated.length && !designated.some((p) => isNamed(p, person))) return { person: null, designated };
    return { person, designated };
  }

  /**
   * Who decides an approval of this kind asked by `requester` ({ id, upn }, or null for an agent's own request): the
   * nominees in order without the requester (`nominated`), or the role fallback when nobody else is nominated
   * (`onlyRequester`: the requester was the only nominee). `nominee` ({ id, upn, name }) is the one person a plan named
   * for this approval: when `named` honours them, they alone decide (`named`). `follows`: the kind whose approvers these are.
   */
  route(type, { requester = null, nominee = null } = {}) {
    const { person } = this.named(type, nominee, { requester });
    if (person) return { type, label: TYPE[type]?.label ?? type, nominated: true, named: true, onlyRequester: false, people: [{ ...person, note: "named in the plan" }], skipped: [], follows: null };
    const all = this.nominees(type);
    const people = all.filter((p) => !samePerson(p, requester));
    const parent = this.follows(type);
    return { type, label: TYPE[type]?.label ?? type, nominated: people.length > 0, onlyRequester: all.length > 0 && !people.length, people, skipped: all.filter((p) => samePerson(p, requester)), follows: parent ? { type: parent, label: TYPE[parent].label } : null };
  }

  /**
   * Whether `identity` may decide it: never the requester; the person a plan named for it (when `named` honours them),
   * and nobody else; else only a nominee when other people are nominated for the kind.
   */
  mayDecide(identity, { type, requester = null, nominee = null }) {
    if (requester && samePerson(identity, requester)) return { ok: false, reason: "requester", message: `${identity.name} asked for this, so someone else has to approve it (separation of duties).` };
    // A person's task (AI Orchestrator) is not an approval: the person it was given to marks it done, or a supervisor
    // does on their behalf (their role in Access management still decides who may).
    if (type === "tasks") return { ok: true };
    const { person } = this.named(type, nominee, { requester });
    if (person) return isNamed(identity, person) ? { ok: true } : { ok: false, reason: "not-nominated", message: `This approval was sent to ${person.name}: only they can decide it.` };
    const others = this.nominees(type).filter((p) => !samePerson(p, requester));
    if (!others.length || others.some((p) => samePerson(p, identity))) return { ok: true };
    const t = TYPE[type];
    const parent = this.follows(type);
    return { ok: false, reason: "not-nominated", message: `${t?.label ?? "This kind of approval"} ${t?.singular ? "is" : "are"} approved by ${others.map((p) => p.name).join(" or ")}: the people nominated${parent ? ` for ${TYPE[parent].label}` : ""} in Access management › Approvers.` };
  }

  /** The nominees as Access management shows them (GET /api/approvers): each kind with its own people, in order. */
  view() {
    return {
      types: APPROVAL_TYPES.map((t) => ({
        key: t.key,
        id: t.key,
        label: t.label,
        detail: t.detail,
        group: t.group,
        what: t.what,
        fallback: t.fallback ?? null,
        follows: this.follows(t.key),
        editions: t.editions ?? null,
        people: this.#entries(t.key).map((e) => {
          const user = directory.user(e.id);
          return { id: e.id, name: user?.displayName ?? e.name ?? "Not in the directory", upn: user?.userPrincipalName ?? null, note: e.note || null, inDirectory: Boolean(user), enabled: user?.accountEnabled !== false };
        }),
        custom: Boolean(this.#saved?.types?.[t.key]),
      })),
      groups: APPROVAL_GROUPS,
      max: MAX_PEOPLE,
      updatedAt: this.#saved?.updatedAt ?? null,
      updatedBy: this.#saved?.updatedBy ?? null,
    };
  }

  /** Who decides a kind now, in one line: its people in order, the kind it follows, else the roles. */
  #decides(type) {
    const own = this.own(type);
    if (own.length) return own.length === 1 ? own[0].name : `${own[0].name}; ${orList(names(own.slice(1)))} ${own.length === 2 ? "stands" : "stand"} in`;
    const parent = this.follows(type);
    if (parent) return `As for ${TYPE[parent].label}: ${orList(names(this.own(parent)))}`;
    return "Anyone whose role may approve it, within their approval limit";
  }

  /**
   * The catalogue as Access management › Approvers shows it (GET /api/approvers/catalog): each kind with what arrives,
   * examples, where it comes from, how the approvers are told, the people in order (or the kind it follows, else the roles
   * that decide), what the agents do on their own and how many there were; and the routing map of every approval and
   * decision in the platform. The live parts come from the platform: `edition` ({ id, name }), `roles` (the roles that
   * may approve: [{ id, name, limit, holders }]), `channels` (which ways of telling are on: { teams: { on, detail },
   * email: { on, detail }, app: { detail } }), `counts` (countApprovals) and `own` ({ [kind]: one line }).
   */
  catalog({ edition = null, roles = [], channels = {}, counts = {}, own = {} } = {}) {
    const ed = edition?.id ?? null;
    const inEdition = (x) => !x?.editions || !ed || x.editions.includes(ed);
    const channel = (id) => ({ id, label: CHANNELS[id]?.label ?? id, on: id === "app" ? true : Boolean(channels[id]?.on) });
    const roleList = roles.map((r) => ({ id: r.id, name: r.name, limit: r.limit ?? null, holders: r.holders ?? null }));
    const byRole = roleList.length ? `anyone whose role may approve it decides, within their approval limit: ${roleList.slice(0, 4).map(roleText).join(", ")}${roleList.length > 4 ? ` and ${roleList.length - 4} more` : ""}` : "anyone whose role may approve it decides, within their approval limit";
    const types = APPROVAL_TYPES.map((t) => {
      const parent = this.follows(t.key);
      const approvers = this.#entries(t.key).map((e) => {
        const user = directory.user(e.id);
        return { id: e.id, name: user?.displayName ?? e.name ?? "Not in the directory", upn: user?.userPrincipalName ?? null, title: user?.jobTitle ?? null, note: e.note || null, inDirectory: Boolean(user), active: Boolean(user) && user.accountEnabled !== false };
      });
      const followers = APPROVAL_TYPES.filter((x) => x.fallback === t.key && inEdition(x) && this.follows(x.key) === t.key).map((x) => ({ id: x.key, label: x.label }));
      const fallbackOf = t.fallback ? TYPE[t.fallback] : null;
      return {
        id: t.key,
        key: t.key,
        label: t.label,
        group: t.group,
        what: t.what,
        detail: t.detail,
        examples: t.examples?.[ed === "telecom" ? "telecom" : "other"]?.length ? t.examples[ed === "telecom" ? "telecom" : "other"] : (t.examples?.telecom ?? []),
        sources: t.sources.filter((s) => inEdition(SOURCES[s])).map((s) => ({ id: s, label: SOURCES[s].label, detail: SOURCES[s].detail })),
        channels: t.channels.map(channel),
        limitNote: t.limitNote,
        inEdition: inEdition(t),
        approvers,
        follows: parent ? { id: parent, label: TYPE[parent].label, approvers: this.own(parent).map((p) => ({ id: p.id, name: p.name, upn: p.upn, note: p.note })) } : null,
        followers,
        fallback: {
          kind: fallbackOf ? { id: fallbackOf.key, label: fallbackOf.label } : null,
          text: fallbackOf ? `Nobody nominated: the approvers for ${fallbackOf.label} decide; with nobody there either, ${byRole}.` : `Nobody nominated: ${byRole}.`,
          roles: roleList,
        },
        decides: this.#decides(t.key),
        own: own[t.key] ?? null,
        counts: counts[t.key] ?? { pending: 0, last30d: 0, decided30d: 0 },
      };
    });
    const typeLabel = (type) => (type === "tasks" ? "Not an approval" : (TYPE[type]?.label ?? null));
    const routing = ROUTING.filter(inEdition).map((r) => ({ id: r.id, kind: r.kind, type: r.type, typeLabel: typeLabel(r.type), decides: r.type && TYPE[r.type] ? this.#decides(r.type) : r.decides, told: r.told, note: r.note ?? null }));
    return {
      edition,
      groups: APPROVAL_GROUPS,
      channels: Object.fromEntries(Object.entries(CHANNELS).map(([id, c]) => [id, { label: c.label, detail: channels[id]?.detail ?? c.detail, on: id === "app" ? true : channels[id]?.on ?? null }])),
      types,
      routing,
      rules: {
        order: "The first person decides; the others stand in when they're away or asked for it themselves.",
        separation: "Nobody approves their own request (separation of duties), not even under View as.",
        roles: "Nobody nominated: the kind it falls back to decides, else anyone whose role has Approve and reject, within their approval limit.",
      },
      max: MAX_PEOPLE,
      updatedAt: this.#saved?.updatedAt ?? null,
      updatedBy: this.#saved?.updatedBy ?? null,
    };
  }

  /** Saves the nominees of the kinds in `input.types` ({ rates: [{ id, note }] }); returns the changes for the audit trail. */
  async update(input, by) {
    const types = input?.types;
    if (!types || typeof types !== "object") throw Object.assign(new Error("Send the nominees as { types: { rates: [{ id, note }] } }"), { status: 400 });
    const errors = [];
    const next = structuredClone(this.#saved?.types ?? {});
    const changes = [];
    for (const [key, list] of Object.entries(types)) {
      if (!TYPE[key]) {
        errors.push(`Unknown kind of approval: ${clip(key, 30)}`);
        continue;
      }
      if (!Array.isArray(list)) {
        errors.push(`${TYPE[key].label}: a list of people`);
        continue;
      }
      if (list.length > MAX_PEOPLE) errors.push(`${TYPE[key].label}: at most ${MAX_PEOPLE} people`);
      const people = [];
      for (const p of list.slice(0, MAX_PEOPLE)) {
        const user = GUID.test(String(p?.id ?? "")) ? directory.user(p.id) : null;
        if (!user) errors.push(`${TYPE[key].label}: choose people from the directory`);
        else if (!user.accountEnabled) errors.push(`${TYPE[key].label}: ${user.displayName}'s account is disabled`);
        else if (people.some((x) => x.id === user.id)) errors.push(`${TYPE[key].label}: ${user.displayName} is in the list twice`);
        else people.push({ id: user.id, name: user.displayName, note: clip(p.note, 40) || null });
      }
      const nobody = TYPE[key].fallback ? `nobody (follows ${TYPE[TYPE[key].fallback].label})` : "nobody (role fallback)";
      const before = this.#entries(key).map((e) => `${directory.user(e.id)?.displayName ?? e.name ?? e.id}${e.note ? ` (${e.note})` : ""}`).join(", ") || nobody;
      const after = people.map((e) => `${e.name}${e.note ? ` (${e.note})` : ""}`).join(", ") || nobody;
      if (before !== after) changes.push({ type: key, label: TYPE[key].label, from: before, to: after });
      next[key] = { people, updatedAt: new Date().toISOString(), updatedBy: by };
    }
    if (errors.length) throw Object.assign(new Error([...new Set(errors)].join(" · ")), { status: 400, errors: [...new Set(errors)] });
    if (!changes.length) return { view: this.view(), changes };
    this.#saved = { version: 1, types: next, updatedAt: new Date().toISOString(), updatedBy: by };
    await this.#write(JSON.stringify(this.#saved, null, 1));
    this.emit("change");
    return { view: this.view(), changes };
  }
}

export const approvers = new Approvers();
