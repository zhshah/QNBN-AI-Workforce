// The AI workforce at work: a piece of work on any screen (a cable to upgrade, an order, a client at risk) is handed to
// the agents as a real mission (startForContext: a playbook from server/noc/*-playbooks.js builds its scenario and the
// mission engine runs it, tagged with the work it is about), and every mission reads as the business sees it
// (missionCard): who leads it, the agents, QNBN's people, the partners' agents and the clients it works with, its live
// steps with who acts on each, what waits for a person, and what it delivered in QAR, days and hours. todaySummary rolls
// the whole day up, every mission of the Doha day, not only the NOC's.
import { EventEmitter } from "node:events";
import { dayOf, workflows } from "../workflows.js";
import { AGENTS, CONTACTS, ownOrganisation } from "../personas.js";
import { crmPerson } from "../crm-people.js";
import { industry } from "../industry.js";
import { TELECOM } from "../industry-telecom.js";
import { agentMesh } from "../agent-mesh.js";
import { agentAccess, limitText } from "../agent-access.js";
import { missionValue, RATES } from "../mission-value.js";
import { checkScenario, slug } from "../designer.js";
import { approvers, typeOfRequest } from "../approvers.js";
import { CLIENTS, hash } from "../qnbn-data.js";
import { loadNoc, nocPlaybooks } from "./registry.js";
import { clientOf, SERVICE_LINES, serviceLine, serviceOf } from "./services.js";

const FINAL = new Set(["completed", "rejected", "cancelled"]);
const SEVEN = new Set(["concierge", "frontoffice", "transport", "operations", "finance", "hr", "it"]);
const VALUE_KEYS = ["revenueProtectedQar", "revenueRecoveredQar", "creditsAvoidedQar", "daysSaved", "hoursReturned"];
const STEP_STATUS = { pending: "pending", running: "running", waiting: "waiting", done: "done", failed: "failed", skipped: "skipped", preview: "done", cancelled: "skipped", blocked: "failed" };
const fail = (status, message) => Object.assign(new Error(message), { status });
const lower = (v) => String(v ?? "").trim().toLowerCase();
const clip = (text, max) => {
  const flat = String(text ?? "").replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
};
const round = (n, d = 0) => Math.round(n * 10 ** d) / 10 ** d;
const uniqueBy = (list, keyOf) => {
  const seen = new Set();
  return list.filter((x) => {
    const k = keyOf(x);
    if (!k || seen.has(k)) return false;
    seen.add(k);
    return true;
  });
};
/** "Reem", "Reem and Amira", "Reem, Amira and Ziad". */
export const listText = (names) => {
  const list = [...new Set(names.filter(Boolean))];
  return list.length <= 1 ? (list[0] ?? "") : `${list.slice(0, -1).join(", ")} and ${list.at(-1)}`;
};
// Screens for the CEO and the CTO show business words, not product or protocol names.
const plain = (text) =>
  String(text ?? "")
    .replace(/^Dynamics 365:\s*/i, "On the case: ")
    .replace(/\bin Dynamics 365( Customer Service| Sales)?\b/g, "on the case")
    .replace(/\bDynamics 365( Customer Service| Sales)?\b/g, "the CRM")
    .replace(/\s*\(A2A\)|\s+over A2A\b/g, "");
// "Approval: Approve the upgrade" reads "Approve the upgrade".
const stepTitle = (text) => String(text ?? "").replace(/^Approval:\s+(?=(?:approve|agree|authori[sz]e|sign off|confirm)\b)(.)/i, (_, c) => c.toUpperCase());
// What an agent asks a person to approve, as the engine words it (the step's title): a request that starts with a verb
// reads "Amira asks to approve the upgrade of WB-MS-01"; any other reads "Amira asks for approval: Emergency splicing".
const ASK_VERB = /^(?:approve|agree|authori[sz]e|sign off|sign|confirm|pay|waive|release|upgrade|book|order|buy|spend|issue|raise|grant|extend|accept|renew|credit|refund|commit|award|place|hire|replace|repair|build|fund|invest|open|start|send|deploy|dispatch|add|move|change|cancel|close|use|offer|write off|reroute|lease|rent|reserve|escalate|launch|run)\b(?!-)(?!\s*(?::|$|of\b))/i;
const askText = (agent, what) => {
  const text = String(what ?? "").trim();
  const verb = text.match(ASK_VERB)?.[0];
  return verb ? `${agent} asks to ${verb.toLowerCase()}${text.slice(verb.length)}` : `${agent} asks for approval: ${text}`;
};

/** The live change of the workforce (a mission handed over or moving on): the consoles hear it as noc.workforce.updated. */
export const workforceEvents = new EventEmitter();
let pending = null;
function changed({ now = false } = {}) {
  if (now) {
    clearTimeout(pending);
    pending = null;
    workforceEvents.emit("change");
    return;
  }
  if (pending) return;
  pending = setTimeout(() => {
    pending = null;
    workforceEvents.emit("change");
  }, 1500);
  pending.unref?.();
}

let watching = null;
/** Follows the missions while the app runs: a workforce mission that moves on is a workforce change (throttled). */
export function watchMissions(on = true) {
  if (on && !watching) {
    const onWorkflow = (w) => w?.data?.context && changed();
    const onReset = () => changed({ now: true });
    workflows.on("workflow", onWorkflow);
    workflows.on("reset", onReset);
    watching = () => {
      workflows.off("workflow", onWorkflow);
      workflows.off("reset", onReset);
    };
  } else if (!on && watching) {
    watching();
    watching = null;
    clearTimeout(pending);
    pending = null;
  }
}

// ---------- the agents, by key or by an edition specialist's ref ----------
const SPECIALIST = Object.fromEntries(TELECOM.specialists.map((s) => [s.ref, s]));

/** The running app's key for an agent named by its key or a specialist's ref (installed as x_<name>). */
export function agentKey(ref) {
  const key = String(ref ?? "").trim();
  if (!key) return null;
  if (AGENTS[key]) return key;
  const sp = SPECIALIST[key] ?? TELECOM.specialists.find((s) => lower(s.name) === lower(key));
  if (sp) {
    const studio = `x_${slug(sp.name)}`.slice(0, 16);
    if (AGENTS[studio]) return studio;
    const byName = Object.values(AGENTS).find((a) => a?.name === sp.name && (a.custom || a.industry));
    if (byName) return byName.key;
    return AGENTS[sp.ref] ? sp.ref : key;
  }
  const byName = Object.values(AGENTS).find((a) => lower(a?.name) === lower(key));
  return byName?.key ?? key;
}

const specialistOf = (key, a) => SPECIALIST[key] ?? TELECOM.specialists.find((s) => `x_${slug(s.name)}` === key || (a?.name && s.name === a.name)) ?? null;

/** Whether a key, ref or name is one of the agents (installed, or the edition pack's own). */
export const isAgent = (ref) => {
  const key = agentKey(ref);
  return Boolean(key && (AGENTS[key] || SPECIALIST[key] || TELECOM.agents[key]));
};

/** An agent as the cards show it: { key, name, title, role, portrait } (the edition pack's record when not installed). */
export function agentCard(ref) {
  const key = agentKey(ref);
  if (!key) return null;
  const a = AGENTS[key];
  const sp = specialistOf(key, a);
  const pack = TELECOM.agents[key];
  const name = a?.name ?? sp?.name ?? pack?.name ?? key;
  const title = a?.title ?? sp?.title ?? pack?.title ?? "AI agent";
  const portrait = SEVEN.has(key) ? `/agents/${key}.webp` : (a?.portrait ?? sp?.portrait ?? null);
  return { key, name, title, role: title.replace(/\s+agent$/i, "").trim() || title, portrait };
}

// ---------- people, partners and clients ----------
const PACK_CONTACT = Object.fromEntries(TELECOM.contacts.map((c) => [c.key, c]));
const CLIENT_CONTACT = new Map(CLIENTS.filter((c) => c.contact).map((c) => [c.contact, c]));
const PARTNER_ORGS = new Set(["Gulf FiberWorks", "Gulf MEP Services", "Al Waab Civil Contracting", "Doha Fibre Civil Works", "Kahramaa", "Public Works Authority (Ashghal)"]);

/** The running app's key for a contact the pack names by its own key (c_…), else the key as it is. */
export function contactKey(key) {
  if (typeof key !== "string" || !key || ["guest", "record"].includes(key) || key.includes(":")) return key;
  if (CONTACTS[key]) return key;
  const live = industry.contactKey(key);
  return CONTACTS[live] ? live : key;
}

function contactOf(key) {
  if (!key) return null;
  const live = CONTACTS[key] ?? CONTACTS[industry.contactKey(key)];
  if (live) return live;
  if (PACK_CONTACT[key]) return PACK_CONTACT[key];
  try {
    return crmPerson(key) ?? null;
  } catch {
    return null;
  }
}

const packKeyOf = (key) => (PACK_CONTACT[key] ? key : (TELECOM.contacts.find((c) => industry.contactKey(c.key) === key)?.key ?? null));
const qnbnOrg = (org) => !org || ownOrganisation(org) || /qatar national broadband|^qnbn\b/i.test(org);

/** Who a contact key is for the work: a QNBN colleague (person), a client's representative (customer) or a partner. */
function partyOf(key, w = null) {
  if (key === "guest") return { kind: "customer", name: w?.guestName ?? "The client", role: null, org: w?.guestName ?? null };
  if (key === "record") return w?.data?.record?.recipient && w.data.record.recipient !== "record" ? partyOf(w.data.record.recipient, w) : { kind: "customer", name: w?.data?.record?.name ?? "The client", role: null, org: w?.data?.record?.name ?? null };
  const c = contactOf(key);
  const name = c?.name ?? String(key ?? "a contact");
  const role = c?.role ?? null;
  const k = String(key ?? "");
  if (k.startsWith("pick:")) {
    const picked = w?.data?.picked?.[k.slice(5).toLowerCase()];
    const person = picked?.contact ? contactOf(picked.contact) : null;
    return { kind: "partner", name: person?.name ?? `The chosen ${k.slice(5).toLowerCase()}`, role: person?.role ?? null, org: person?.organisation ?? null, ref: k };
  }
  if (k.startsWith("vendor:") || k.startsWith("vcon:")) return { kind: "partner", name, role, org: c?.organisation ?? null, ref: k };
  const pk = packKeyOf(k);
  const client = (pk && CLIENT_CONTACT.get(pk)) || (k.startsWith("client:") || k.startsWith("rep:") ? clientOf(c?.client ?? c?.organisation ?? k.slice(k.indexOf(":") + 1)) : null);
  if (client) return { kind: "customer", name, role, org: client.name, client: client.id, ref: k };
  const org = c?.organisation ?? null;
  if (qnbnOrg(org)) return { kind: "person", name, role, org: "QNBN", ref: k };
  if (PARTNER_ORGS.has(org) || agentMesh.partners?.().some((p) => p.organisation === org) || /contract|works|services|bridge international/i.test(org)) return { kind: "partner", name, role, org, ref: k };
  const byOrg = clientOf(org);
  if (byOrg) return { kind: "customer", name, role, org: byOrg.name, client: byOrg.id, ref: k };
  return { kind: "partner", name, role, org, ref: k };
}

/** Who decides an approval: the person the plan named, the designated approvers, else the duty NOC manager. */
function approverOf(step, request) {
  if (request?.nominee) return { name: request.nominee, role: "Approver" };
  if (step?.approver?.name) return { name: step.approver.name, role: "Approver" };
  try {
    const asked = request?.id ? agentAccess.get(request.id) : null;
    const route = approvers.route(typeOfRequest(asked ?? (request?.op ? request : { op: step?.op, what: step?.title, source: "process" })));
    if (route.people?.length) return { name: route.people[0].name, role: "Designated approver" };
  } catch {
    // no designated approvers: the duty NOC manager decides
  }
  const duty = contactOf("c_noc_manager");
  return duty ? { name: duty.name, role: duty.role ?? "Duty NOC Manager" } : { name: "a designated approver", role: null };
}

/**
 * Who decides an approval step that has not asked anyone yet, as the engine will (custom.js runApproval, then
 * workflows.permitted): a person when the plan asks for a sign-off or reads the amount from an answer; else the agent's
 * access policy: within its own limit the agent approves it itself ("agent"), above it or when it must ask, a person
 * ("person"); an operation it may not do at all is blocked ("blocked"). { by, limit }.
 */
function gateOf(step) {
  if (step?.signOff || step?.amountFrom) return { by: "person", limit: null };
  const key = agentKey(step?.agent);
  if (!AGENTS[key]) return { by: "person", limit: null };
  try {
    // No context: a dry run that leaves no trace in the guardrails' ledger.
    const verdict = agentAccess.decide(key, step.op ?? "po.approve", { amount: step.amount ?? null });
    return { by: verdict.mode === "allow" ? "agent" : verdict.mode === "deny" ? "blocked" : "person", limit: verdict.limit ?? null };
  } catch {
    return { by: "person", limit: null };
  }
}
const ownLimitNote = (step, limit) => `approves it within its own limit${limit != null ? ` (${limitText(step?.op ?? "po.approve", limit)})` : ""}`;

// ---------- organisations: one partner or client, whatever name it goes by ----------
const norm = (s) => String(s ?? "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
/** The names an organisation goes by: "Public Works Authority (Ashghal)" is also "Ashghal", and a client its record. */
function orgAliases(org) {
  const s = String(org ?? "").trim();
  if (!s) return [];
  const short = /\(([^)]{2,40})\)\s*$/.exec(s)?.[1] ?? null;
  const client = clientOf(s) ?? (short ? clientOf(short) : null);
  return [...new Set([norm(s), norm(s.replace(/\s*\([^)]*\)\s*$/, "")), short ? norm(short) : null, client ? `client ${lower(client.id)}` : null].filter(Boolean))];
}

/**
 * One entry per organisation (partners or clients): its AI agent's entry first (a partner's agent asked over the mesh),
 * else a named person's; the other people there are kept as `contacts`.
 */
function byOrganisation(entries) {
  const groups = [];
  for (const e of entries) {
    if (!e) continue;
    const aliases = orgAliases(e.org ?? e.name);
    const group = aliases.length ? groups.find((g) => g.aliases.some((a) => aliases.includes(a))) : null;
    if (group) {
      group.items.push(e);
      for (const a of aliases) if (!group.aliases.includes(a)) group.aliases.push(a);
    } else groups.push({ aliases: [...aliases], items: [e] });
  }
  return groups.map(({ items }) => {
    const lead = items.find((x) => x.agent) ?? items.find((x) => x.name && x.name !== x.org) ?? items[0];
    const others = items.flatMap((x) => [x !== lead && x.name !== x.org ? x.name : null, ...(x.contacts ?? [])]);
    const contacts = [...new Set(others)].filter((n) => n && n !== lead.name && n !== lead.org);
    const { contacts: _drop, ...entry } = lead;
    return { ...entry, ...(contacts.length ? { contacts } : {}) };
  });
}

// ---------- a mission as a card ----------
const nextOf = (s) => (s?.type === "call" ? s.outcomes?.[0]?.next : s?.type === "decide" ? s.routes?.[0]?.next : s?.next) || null;

/** The steps of the plan still ahead of the mission: its main route from where it is (both sides of a parallel step). */
function plannedSteps(w, byId, rows) {
  const steps = w.data?.scenario?.steps ?? [];
  if (!steps.length || FINAL.has(w.status)) return [];
  const visited = new Set((w.data?.visits ?? []).map((v) => v.stepId));
  // After a parallel step's branch ends ("join"), the work goes on at the parallel step's next.
  const joinOf = new Map();
  for (const p of steps.filter((s) => s.type === "parallel")) {
    for (const b of p.branches ?? []) {
      let id = b;
      for (let g = 0; id && id !== "join" && g < 30; g += 1) {
        joinOf.set(id, p.next ?? null);
        id = byId.get(id)?.next ?? null;
      }
    }
  }
  const out = [];
  const seen = new Set(visited);
  const walk = (start, from = null) => {
    let id = start;
    let last = from;
    for (let g = 0; id && g < 40; g += 1) {
      if (id === "join") {
        id = joinOf.get(last) ?? null;
        continue;
      }
      const s = byId.get(id);
      if (!s || seen.has(id) || s.type === "end") return;
      seen.add(id);
      out.push(s);
      if (s.type === "parallel") for (const b of s.branches ?? []) walk(b, id);
      last = id;
      id = nextOf(s);
    }
  };
  const live = rows.filter((r) => ["running", "waiting", "pending"].includes(r.status) && r.stepId);
  const fronts = live.length ? live.map((r) => r.stepId) : visited.size ? [w.data.visits.at(-1).stepId] : [];
  if (!fronts.length) walk(steps[0].id);
  for (const id of fronts) {
    const s = byId.get(id);
    if (!s) continue;
    if (s.type === "parallel") for (const b of s.branches ?? []) walk(b, id);
    walk(nextOf(s), id);
  }
  return out;
}

const dropPlaceholders = (text) => String(text ?? "").replace(/\{[^{}\n]{1,60}\}/g, "…");

/** A planned step's title, as the engine will word it when it gets there. */
function plannedTitle(s, w) {
  const agent = agentCard(s.agent)?.name ?? "The team";
  const who = (key) => partyOf(key, w).name;
  const t = (x) => dropPlaceholders(x);
  switch (s.type) {
    case "email":
      return `Email ${who(s.to)}: ${t(s.subject)}`;
    case "whatsapp":
      return `WhatsApp ${who(s.to)}`;
    case "sms":
      return `SMS ${who(s.to)}`;
    case "call":
      return s.title ? t(s.title) : `${agent} calls ${who(s.contact)}`;
    case "approval":
      return `Approval: ${t(s.title)}${s.amount != null ? ` (QAR ${Number(s.amount).toLocaleString("en-US")})` : ""}`;
    case "human":
      return `${s.assignee?.name ?? who(s.to)}: ${t(s.title)}`;
    case "partner":
      return s.title ? t(s.title) : `${agent} asks ${agentMesh.known(s.partner)?.name ?? "a partner's agent"}`;
    case "d365":
      return `On the case: ${t(s.title)}`;
    case "data":
      return s.title ? t(s.title) : `Check the data: ${clip(t(s.question), 80)}`;
    case "decide":
      return s.title ? t(s.title) : `Decide: ${clip(t(s.question), 80)}`;
    case "parallel":
      return s.title ? t(s.title) : "In parallel";
    case "wait":
      return s.title ? t(s.title) : s.for === "time" ? `Wait ${s.minutes ?? ""} minutes`.replace(/\s+/g, " ") : "Wait for the reply";
    case "d365record":
      return s.title ? t(s.title) : `${s.op === "update" ? "Update" : "Create"} the ${s.table ?? "record"}`;
    default:
      return t(s.title) || "Next step";
  }
}

function plannedDetail(s) {
  const text = s.type === "partner" ? s.message : s.type === "human" ? s.message : s.type === "email" ? null : s.type === "data" || s.type === "decide" ? s.question : s.detail;
  return text ? clip(dropPlaceholders(text), 220) : null;
}

/** Who acts on a step: an agent, a QNBN person, a partner's agent or organisation, a client, or the plan itself. */
function actorOf(s, w, row) {
  const via = agentCard(s?.agent ?? (AGENTS[row?.actor] ? row.actor : null) ?? w.lead);
  const asAgent = (card) => ({ kind: "agent", name: card?.name ?? "An agent", org: "QNBN", key: card?.key ?? null, title: card?.title ?? null, portrait: card?.portrait ?? null });
  if (!s) {
    // A built-in playbook's step: an agent's key, "human:<contact>" or a system.
    const actor = String(row?.actor ?? "");
    if (AGENTS[actor]) return asAgent(agentCard(actor));
    if (actor.startsWith("human:")) {
      const p = partyOf(actor.slice(6), w);
      return { kind: p.kind === "partner" ? "partner" : p.kind === "customer" ? "customer" : "person", name: p.name, org: p.org, role: p.role };
    }
    return { kind: "system", name: actor === "booking" ? "The bookings" : "The plan", org: null };
  }
  switch (s.type) {
    case "partner": {
      const p = agentMesh.partner(s.partner) ?? agentMesh.known(s.partner);
      return { kind: "partner", name: p?.name ?? s.partner, org: p?.organisation ?? null, ref: s.partner, via };
    }
    case "human": {
      if (s.assignee?.name) return { kind: "person", name: s.assignee.name, org: "QNBN", role: null, via };
      const p = partyOf(s.to, w);
      return { kind: "person", name: p.name, org: p.org, role: p.role, via };
    }
    case "approval": {
      // Decided: who approved it, or the agent itself within its own limit; asked: who decides it; not asked yet: as the
      // engine will decide it, so an agent within its limit is never shown as a person's approval.
      const detail = String(row?.detail ?? "");
      const decided = row?.status === "done" ? /^Approved by (.+?)(?: in Microsoft Teams)?(?: \(QAR [\d,]+\))?$/.exec(detail) : null;
      if (decided) return { kind: "person", name: decided[1], org: "QNBN", role: "Approver", via };
      const request = row ? (w.access?.pending ?? []).find((x) => x.step === row.key) : null;
      const person = () => {
        const a = approverOf(s, request);
        return { kind: "person", name: a.name, org: "QNBN", role: a.role, via };
      };
      if (request) return person();
      if (row?.status === "done" && /approved by policy/i.test(detail)) return { ...asAgent(via), note: ownLimitNote(s, gateOf(s).limit) };
      if (row?.status === "failed") return /a person declined it/i.test(detail) ? person() : asAgent(via);
      const gate = gateOf(s);
      if (gate.by === "agent") return { ...asAgent(via), note: ownLimitNote(s, gate.limit) };
      if (gate.by === "blocked") return { ...asAgent(via), note: "not allowed by its access policy" };
      return person();
    }
    case "email":
    case "whatsapp":
    case "sms":
    case "call": {
      const p = partyOf(s.type === "call" ? s.contact : s.to, w);
      return { kind: p.kind, name: p.name, org: p.org, role: p.role, via };
    }
    case "wait": {
      if (s.for === "time" || !s.from) return { kind: "system", name: "The clock", org: null };
      const from = w.data?.scenario?.steps?.find((x) => x.id === s.from);
      return from && from !== s ? actorOf(from, w, null) : { kind: "system", name: "The plan", org: null };
    }
    case "parallel":
      return { kind: "system", name: "The plan", org: null };
    case "end":
      return asAgent(agentCard(w.lead));
    default:
      return asAgent(via);
  }
}

function stepRows(w) {
  const scenario = w.data?.scenario ?? null;
  const byId = new Map((scenario?.steps ?? []).map((s) => [s.id, s]));
  const visits = new Map((w.data?.visits ?? []).map((v) => [v.key, v.stepId]));
  const rows = (w.steps ?? []).map((row) => {
    const stepId = scenario ? (visits.get(row.key) ?? String(row.key).replace(/-\d+$/, "")) : null;
    const s = stepId ? (byId.get(stepId) ?? null) : null;
    return {
      key: row.key,
      stepId,
      title: clip(stepTitle(plain(row.title)), 160) || (s ? stepTitle(plannedTitle(s, w)) : "Step"),
      type: s?.type ?? (String(row.actor ?? "").startsWith("human:") ? "human" : AGENTS[row.actor] ? "task" : "system"),
      status: STEP_STATUS[row.status] ?? "pending",
      actor: actorOf(s, w, row),
      detail: row.detail ? clip(plain(row.detail), 320) : null,
      at: row.at ?? null,
      ...(row.blocked ? { blocked: true } : {}),
      ...(row.vendor?.name ? { vendor: row.vendor.name } : {}),
      ...(row.due ? { due: row.due } : {}),
    };
  });
  const planned = plannedSteps(w, byId, rows).map((s) => ({ key: `plan-${s.id}`, stepId: s.id, title: clip(stepTitle(plannedTitle(s, w)), 160), type: s.type, status: "pending", actor: actorOf(s, w, null), detail: plannedDetail(s), at: null, planned: true, ...(s.branch ? { branch: s.branch } : {}) }));
  return [...rows, ...planned];
}

/** The mission's agents, people, partners and clients, from its steps. */
function castOf(w, steps) {
  const lead = agentCard(w.lead);
  const agents = [lead, ...steps.map((s) => (s.actor.kind === "agent" ? agentCard(s.actor.key) : null)), ...steps.map((s) => (s.actor.via?.key ? s.actor.via : null))];
  const people = steps.filter((s) => s.actor.kind === "person").map((s) => ({ name: s.actor.name, role: s.actor.role ?? null, org: s.actor.org ?? null }));
  // A partner's AI agent (asked over the mesh) and the people there (emailed, called) are one organisation.
  const partners = [...steps.filter((s) => s.actor.kind === "partner").map((s) => ({ name: s.actor.name, org: s.actor.org ?? null, ...(s.type === "partner" ? { agent: true } : {}) })), ...steps.filter((s) => s.vendor).map((s) => ({ name: s.vendor, org: s.vendor }))];
  const customers = steps.filter((s) => s.actor.kind === "customer").map((s) => ({ name: s.actor.name, org: s.actor.org ?? null }));
  if (!customers.length && w.data?.context?.client) {
    const c = clientOf(w.data.context.client);
    if (c) customers.push({ name: c.name, org: c.name });
  }
  return {
    agents: uniqueBy(agents.filter(Boolean), (a) => a.key).map(({ key, name, title, role, portrait }) => ({ key, name, title, role, portrait })),
    people: uniqueBy(people, (p) => p.name),
    partners: byOrganisation(partners),
    customers: byOrganisation(customers),
  };
}

/** What the mission waits for: a person's approval or task (with the actions that decide it), a partner or a client. */
function waitingOf(w, steps) {
  const out = (w.access?.pending ?? []).map((p, i) => {
    const step = steps.find((s) => s.key === p.step) ?? null;
    const scenarioStep = step?.stepId ? w.data?.scenario?.steps?.find((x) => x.id === step.stepId) : null;
    const task = Boolean(p.task);
    const agent = agentCard(p.agent)?.name ?? "An agent";
    // A person's task reads "Supervise the splicing (Khalid Al-Marri)" in the request: the name is said once, as who.
    const what = task && p.assignee ? String(p.what ?? "").replace(new RegExp(`\\s*\\(${String(p.assignee).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\)\\s*$`), "") : p.what;
    return {
      stepKey: p.step ?? null,
      kind: task ? "person" : "approval",
      title: clip(plain(task ? what : askText(agent, what)), 220),
      who: task ? (p.assignee ?? "a person") : approverOf(scenarioStep, p).name,
      amountQar: p.amount ?? null,
      since: p.at ?? null,
      due: p.due ?? null,
      requestId: p.id,
      // The mission's own Approve and Reject decide its first request; the others are decided by their request id.
      via: i === 0 ? "mission" : "request",
      actions: { approve: "approve", decline: "reject" },
    };
  });
  for (const s of steps) {
    if (s.planned || out.some((x) => x.stepKey === s.key)) continue;
    if (s.status === "running" && s.type === "partner") out.push({ stepKey: s.key, kind: "partner", title: s.title, who: s.actor.org ?? s.actor.name, since: s.at, actions: null });
    else if (s.status === "waiting" && ["call", "wait", "partner"].includes(s.type)) {
      const kind = ["partner", "customer"].includes(s.actor.kind) ? s.actor.kind : "person";
      out.push({ stepKey: s.key, kind, title: s.detail ?? s.title, who: s.actor.org && kind !== "person" ? `${s.actor.name}${s.actor.org !== s.actor.name ? `, ${s.actor.org}` : ""}` : s.actor.name, since: s.at, actions: null });
    }
  }
  return out;
}

function cleanValue(v) {
  if (!v || typeof v !== "object") return null;
  const out = {};
  for (const k of VALUE_KEYS) {
    const n = Number(v[k]);
    out[k] = Number.isFinite(n) && n > 0 ? n : 0;
  }
  return VALUE_KEYS.some((k) => out[k] > 0) ? out : null;
}
const rounded = (v) => ({ revenueProtectedQar: Math.round(v.revenueProtectedQar), revenueRecoveredQar: Math.round(v.revenueRecoveredQar), creditsAvoidedQar: Math.round(v.creditsAvoidedQar), daysSaved: round(v.daysSaved, 1), hoursReturned: round(v.hoursReturned, 1) });

/**
 * What the mission delivered: the value rules (server/mission-value.js) once it is completed, with the playbook's own
 * estimate (data.context.value) on top; before that, the estimate alone (`estimate: true`), or null.
 */
export function valueOf(w) {
  const estimate = cleanValue(w.data?.context?.value);
  if (w.status !== "completed") return estimate ? { ...rounded(estimate), estimate: true } : null;
  const v = { revenueProtectedQar: 0, revenueRecoveredQar: 0, creditsAvoidedQar: 0, daysSaved: 0, hoursReturned: 0 };
  for (const item of missionValue(w)) {
    if (item.category === "protected") v.revenueProtectedQar += item.amount;
    else if (item.category === "revenue") v.revenueRecoveredQar += item.amount;
    else if (item.category === "avoided" || item.category === "energy") v.creditsAvoidedQar += item.amount;
    else if (item.category === "staff") v.hoursReturned += item.amount / RATES.staffRatePerHour;
  }
  if (estimate) {
    for (const k of ["revenueProtectedQar", "revenueRecoveredQar", "creditsAvoidedQar", "daysSaved"]) v[k] += estimate[k];
    // The playbook's hours already count the people's time the mission takes off them.
    v.hoursReturned = Math.max(v.hoursReturned, estimate.hoursReturned);
  }
  return { ...rounded(v), estimate: false };
}
/** The money in a value: revenue protected and recovered, and credits and costs avoided (QAR). */
export const valueQar = (v) => (v ? Math.round((v.revenueProtectedQar ?? 0) + (v.revenueRecoveredQar ?? 0) + (v.creditsAvoidedQar ?? 0)) : 0);

/** The client a mission is about when nothing tagged it: its record, or a client named in its title. */
const CLIENT_NAMES = CLIENTS.flatMap((c) => [c.name, ...(c.short && c.short.length >= 3 ? [c.short] : [])].map((n) => [new RegExp(`(^|[^\\w-])${n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\w-])`), c]));
function clientOfMission(w) {
  const tagged = w.data?.context?.client;
  if (tagged) return clientOf(tagged);
  const rec = w.data?.record?.recipient;
  if (typeof rec === "string" && rec.startsWith("client:")) return clientOf(rec.slice(7));
  const text = `${w.title ?? ""} ${w.guestName ?? ""}`;
  return CLIENT_NAMES.find(([re]) => re.test(text))?.[1] ?? null;
}

/** The service line a mission serves: as tagged, else from the client it is about. */
export function serviceOfMission(w) {
  const tagged = w.data?.context?.service;
  if (tagged && serviceLine(tagged)) return serviceLine(tagged).id;
  const c = clientOfMission(w);
  return c ? serviceOf({ client: c.id }) : null;
}
const areaOf = (w) => w.data?.context?.area ?? nocPlaybooks()[w.data?.context?.playbook]?.area ?? null;

/** Every agent key a mission involves: its lead, the agents of the steps it ran and, while it runs, those still planned. */
export function agentsIn(w) {
  const planned = FINAL.has(w.status) ? [] : (w.data?.scenario?.steps ?? []).map((s) => s.agent);
  return new Set([w.lead, ...(w.steps ?? []).map((s) => s.actor), ...planned].filter((k) => k && AGENTS[k]));
}

/**
 * A mission as the workforce cards show it: { id, title, status, statusText, context, startedAt, updatedAt, outcome,
 * lead, steps: [{ key, title, type, status, actor: { kind, name, org }, detail, at }], cast: { agents, people, partners,
 * customers }, waiting: [{ stepKey, kind, title, who, actions }], value }.
 */
export function missionCard(w) {
  const steps = stepRows(w);
  const cast = castOf(w, steps);
  const visited = steps.filter((s) => !s.planned);
  const current = visited.filter((s) => ["running", "waiting"].includes(s.status)).at(-1) ?? null;
  const settled = FINAL.has(w.status) || w.status === "needs_attention";
  return {
    id: w.id,
    title: clip(plain(w.title), 160),
    status: w.status,
    statusText: clip(plain(w.statusText), 240),
    context: w.data?.context ?? null,
    startedAt: w.createdAt,
    updatedAt: w.updatedAt,
    outcome: settled ? clip(plain(w.statusText), 300) || null : null,
    lead: agentCard(w.lead),
    steps,
    cast,
    waiting: waitingOf(w, steps),
    value: valueOf(w),
    service: serviceOfMission(w),
    current: current ? { key: current.key, title: current.title, actor: current.actor } : null,
    progress: { done: visited.filter((s) => ["done", "skipped", "failed"].includes(s.status)).length, total: steps.length },
    startedBy: w.startedBy?.name ?? null,
    clock: w.clock ?? null,
    practice: Boolean(w.data?.autopilot),
    canRetry: !settled || w.status === "cancelled" ? false : workflows.canRetry(w),
  };
}

// ---------- handing work to the workforce ----------
/** The playbooks the workforce can be handed: { id, label, describe, service, area, agents, cast }. */
export function playbookList({ area = null, service = null } = {}) {
  return Object.values(nocPlaybooks())
    .filter((p) => (!area || p.area === area) && (!service || p.service === service))
    .map((p) => ({ id: p.id, label: plain(p.label), describe: plain(p.describe ?? ""), service: p.service ?? null, area: p.area ?? null, agents: Array.isArray(p.agents) ? p.agents : [], cast: (Array.isArray(p.agents) ? p.agents : []).map(agentCard).filter(Boolean) }))
    .sort((a, b) => String(a.area).localeCompare(String(b.area)) || a.label.localeCompare(b.label));
}

const scenarioIdOf = (playbook) => `SC-${(hash(`workforce:${playbook}`) % 0xffffff).toString(16).toUpperCase().padStart(6, "0")}`;

/** The playbook's scenario in this copy of the app: the agents' and contacts' running keys, checked like the Designer's. */
function prepare(scenario, p, tag) {
  const s = structuredClone(scenario);
  s.name = clip(s.name || p.label, 80);
  s.description = clip(s.description || p.describe || tag.label, 400);
  s.leadAgent = agentKey(s.leadAgent ?? p.agents?.[0] ?? "operations");
  s.trigger = s.trigger?.type ? s.trigger : { type: "manual" };
  s.subject = s.subject?.type ? s.subject : { type: "none" };
  for (const step of s.steps ?? []) {
    if (step.agent) step.agent = agentKey(step.agent);
    for (const field of ["to", "contact"]) if (typeof step[field] === "string") step[field] = contactKey(step[field]);
    if (step.partner && typeof step.partner === "object" && step.partner.contact) step.partner.contact = contactKey(step.partner.contact);
    if (step.sla?.escalateTo) step.sla.escalateTo = AGENTS[step.sla.escalateTo] || SPECIALIST[step.sla.escalateTo] ? agentKey(step.sla.escalateTo) : contactKey(step.sla.escalateTo);
  }
  try {
    return checkScenario(s, scenarioIdOf(tag.playbook)).scenario;
  } catch (error) {
    throw fail(error.status ?? 400, `${p.label}: the mission's plan is not valid (${clip(error.message, 400)})`);
  }
}

/**
 * Hands a piece of work to the AI workforce: the playbook builds its scenario from the live facts of `args`, the mission
 * engine starts it as the person who asked (`asOperator(fn)` from the route, else `by`: a name or { name, roles }) so
 * the agents' job rules apply, and the mission is tagged data.context = { kind, id, label, service, playbook, area,
 * value }. The same work handed over twice within a minute while the first is still running returns the first.
 * Returns { missionId, title, context }.
 */
export async function startForContext({ playbook, args = {}, by = null, asOperator = null } = {}) {
  await loadNoc();
  const id = String(playbook ?? "").trim();
  const p = nocPlaybooks()[id];
  if (!p) throw fail(404, `The AI workforce has no playbook “${clip(id, 80)}”`);
  const input = args && typeof args === "object" && !Array.isArray(args) ? args : {};
  const now = Date.now();
  const byName = typeof by === "string" ? by : (by?.name ?? null);
  let context;
  try {
    context = (typeof p.context === "function" ? await p.context(input) : p.context) ?? {};
  } catch (error) {
    throw fail(error.status ?? 400, clip(error.message, 300));
  }
  const kind = clip(context.kind ?? p.area ?? "work", 40);
  const workId = clip(context.id ?? "", 120);
  const label = clip(context.label ?? p.label, 160);
  const service = serviceLine(context.service)?.id ?? serviceLine(p.service)?.id ?? serviceOf({ client: context.client ?? input.client ?? null, product: context.product ?? input.product ?? null });
  const base = { kind, id: workId, label, service: service ?? null, playbook: id, area: p.area ?? null, ...(context.client ? { client: clientOf(context.client)?.id ?? context.client } : {}) };
  const running = workflows.list().find((w) => w.data?.context?.playbook === id && w.data.context.kind === kind && w.data.context.id === workId && !FINAL.has(w.status) && now - Date.parse(w.createdAt) < 60_000);
  if (running) return { missionId: running.id, title: running.title, context: running.data.context, existing: true };
  const ctx = { by: byName, playbook: id, context: base, now, agentKey, contactKey };
  let value = null;
  try {
    value = cleanValue(typeof p.value === "function" ? await p.value(input, ctx) : null) ?? cleanValue(context.value);
  } catch (error) {
    console.warn(`[workforce] ${id}: its value estimate failed: ${error.message}`);
  }
  const json = JSON.stringify(input);
  const tag = { ...base, ...(value ? { value: rounded(value) } : {}), ...(json.length <= 2000 ? { args: input } : {}), by: byName, at: new Date(now).toISOString() };
  let scenario;
  try {
    scenario = await p.build(input, { ...ctx, context: tag });
  } catch (error) {
    throw fail(error.status ?? 400, clip(error.message, 300));
  }
  if (!Array.isArray(scenario?.steps) || !scenario.steps.length) throw fail(400, `${p.label}: the playbook built no steps`);
  const checked = prepare(scenario, p, tag);
  const run = () => workflows.start("custom", { scenario: checked, guest: null, trigger: "operator" });
  const w = typeof asOperator === "function" ? await asOperator(run) : by ? await workflows.asOperator(typeof by === "object" ? { name: by.name ?? "A person", roles: Array.isArray(by.roles) ? by.roles : [] } : { name: String(by), roles: [] }, run) : await run();
  if (!w?.id) throw fail(500, `${p.label}: the mission did not start`);
  const tagged = (await workflows.update(w.id, (x) => void (x.data.context = tag))) ?? w;
  changed({ now: true });
  return { missionId: w.id, title: tagged.title, context: tag };
}

/** The missions of `list` about one piece of work (as missionsFor reads kind and id), newest first, without their cards. */
function missionsAbout(list, k, i) {
  if (k === "mission") {
    const w = i ? workflows.get(i) : null;
    return w ? [w] : [];
  }
  if (k === "agent") {
    const key = agentKey(i);
    return list.filter((w) => agentsIn(w).has(key));
  }
  if (k === "service") return list.filter((w) => serviceOfMission(w) === i);
  if (k === "area") return list.filter((w) => areaOf(w) === i);
  if (k) return list.filter((w) => w.data?.context?.kind === k && (!i || String(w.data.context.id) === i));
  return list.filter((w) => w.data?.context);
}
const limitOf = (limit) => Math.max(1, Math.min(50, Math.round(Number(limit) || 6)));

/**
 * The missions about a piece of work, newest first: by its context (kind and id: an id left out means every one of the
 * kind), or kind "mission" (one mission by id), "agent" (an agent's missions), "service" (a service line's) or "area".
 * Without a kind, every mission handed to the workforce.
 */
export function missionsFor(kind, id, { limit = 6 } = {}) {
  return missionsAbout(workflows.list(), String(kind ?? "").trim(), String(id ?? "").trim()).slice(0, limitOf(limit)).map(missionCard);
}

/** The key a piece of work goes by in a batch: "capacity:WB-MS-01" (kind, a colon, then the id, which may be empty). */
export const contextKey = (kind, id = "") => `${String(kind ?? "").trim()}:${String(id ?? "").trim()}`;
export const MAX_CONTEXTS = 50;

/**
 * Reads a batch's contexts: "kind:id" strings (comma-separated, or a list of them; an id keeps any later colon, and a
 * comma or percent sign inside one comes escaped as %2C or %25) or { kind, id }. At most MAX_CONTEXTS, each once.
 */
export function parseContexts(raw) {
  const unescape = (s) => s.replace(/%2C/gi, ",").replace(/%25/g, "%");
  const parts = (Array.isArray(raw) ? raw : [raw]).flatMap((x) => (x && typeof x === "object" ? [x] : String(x ?? "").split(",")));
  const out = new Map();
  for (const part of parts) {
    let kind;
    let id;
    if (part && typeof part === "object") [kind, id] = [part.kind, part.id];
    else {
      const text = String(part).trim();
      const at = text.indexOf(":");
      [kind, id] = at < 0 ? [text, ""] : [text.slice(0, at), text.slice(at + 1)];
      [kind, id] = [unescape(kind), unescape(id)];
    }
    kind = String(kind ?? "").trim().slice(0, 40);
    id = String(id ?? "").trim().slice(0, 200);
    if (kind) out.set(contextKey(kind, id), { kind, id });
  }
  if (out.size > MAX_CONTEXTS) throw fail(400, `At most ${MAX_CONTEXTS} pieces of work at once (${out.size} asked)`);
  return [...out.values()];
}

/**
 * The missions about many pieces of work at once (a screen with a card for each): { "kind:id": [MissionCard] }, newest
 * first, `limit` each, in one pass over the missions; every context asked has an entry, empty when nothing runs for it.
 */
export function missionsForMany(contexts, { limit = 6 } = {}) {
  const asked = parseContexts(contexts);
  const max = limitOf(limit);
  const list = workflows.list();
  const cards = new Map();
  const cardOf = (w) => {
    if (!cards.has(w.id)) cards.set(w.id, missionCard(w));
    return cards.get(w.id);
  };
  const byContext = {};
  for (const { kind, id } of asked) byContext[contextKey(kind, id)] = missionsAbout(list, kind, id).slice(0, max).map(cardOf);
  return byContext;
}

// ---------- the day ----------
const money = (n) => (n >= 1e6 ? `QAR ${(n / 1e6).toFixed(n >= 1e7 ? 1 : 2)}M` : n >= 1e4 ? `QAR ${Math.round(n / 1000)}k` : `QAR ${Math.round(n).toLocaleString("en-US")}`);
/** A value in words: "QAR 1.2M of revenue protected and 3 days saved". */
export function valueText(v) {
  if (!v) return "";
  const days = round(v.daysSaved ?? 0, 1);
  const hours = round(v.hoursReturned ?? 0);
  const parts = [v.revenueProtectedQar && `${money(v.revenueProtectedQar)} of revenue protected`, v.revenueRecoveredQar && `${money(v.revenueRecoveredQar)} of revenue recovered`, v.creditsAvoidedQar && `${money(v.creditsAvoidedQar)} of credits and costs avoided`, v.daysSaved && `${days} day${days === 1 ? "" : "s"} saved`, v.hoursReturned >= 1 && `${hours} hour${hours === 1 ? "" : "s"} of people's time returned`].filter(Boolean);
  return listText(parts.slice(0, 2));
}
const orgShort = (org) => clientOf(org)?.short ?? String(org ?? "").replace(/\s*\([^)]*\)\s*$/, "") ?? "";

/** One plain sentence on what a mission did or is doing, with whom, and what it delivered. */
export function sentenceOf(card) {
  const agents = listText(card.cast.agents.slice(0, 3).map((a) => a.name));
  const partners = listText(card.cast.partners.slice(0, 3).map((p) => orgShort(p.org ?? p.name)));
  const people = listText(card.cast.people.slice(0, 2).map((p) => p.name));
  const clients = listText(card.cast.customers.slice(0, 3).map((c) => orgShort(c.org ?? c.name)));
  const withWho = [partners, people].filter(Boolean);
  const title = `“${card.title}”`;
  if (card.status === "completed") {
    const v = valueText(card.value);
    return `${agents} completed ${title}${withWho.length ? ` with ${listText(withWho)}` : ""}${clients ? `, keeping ${clients} informed` : ""}${v ? `: ${v}` : ""}.`;
  }
  if (card.status === "cancelled" || card.status === "rejected") return `${card.lead?.name ?? agents} stopped ${title}: ${card.statusText}.`;
  if (card.status === "needs_attention" || card.status === "failed") return `${title} needs a person: ${card.statusText}.`;
  const wait = card.waiting[0];
  if (wait) return `${card.lead?.name ?? agents} is waiting for ${wait.who} on ${title}: ${wait.title}.`;
  const now = card.current?.title ? `: ${card.current.title}` : "";
  return `${agents} ${card.cast.agents.length > 1 ? "are" : "is"} working on ${title}${withWho.length ? ` with ${listText(withWho)}` : ""}${now}.`;
}

const ZERO_VALUE = () => ({ revenueProtectedQar: 0, revenueRecoveredQar: 0, creditsAvoidedQar: 0, daysSaved: 0, hoursReturned: 0 });
function addValue(sum, v) {
  if (!v) return sum;
  for (const k of VALUE_KEYS) sum[k] += v[k] ?? 0;
  return sum;
}

/** The edition's workforce: the seven agents and its specialists (installed or the pack's own), then any other agent at work. */
function workforceAgents(extra = []) {
  const keys = [...SEVEN].filter((k) => AGENTS[k]);
  const telecom = industry.active().id === "telecom";
  for (const sp of TELECOM.specialists) {
    const key = agentKey(sp.ref);
    if (AGENTS[key] || telecom) keys.push(key);
  }
  return [...new Set([...keys, ...extra.filter(Boolean)])].map(agentCard).filter(Boolean);
}

/** A summary of missions: totals, value, by agent, by service line, the cast and notable work. */
export function summaryOf(list, { now = Date.now(), notable = 8 } = {}) {
  const cards = list.map(missionCard);
  const done = cards.filter((c) => c.status === "completed");
  const running = cards.filter((c) => !FINAL.has(c.status) && !["needs_attention", "failed"].includes(c.status));
  const value = rounded(done.reduce((sum, c) => addValue(sum, c.value), ZERO_VALUE()));
  const inFlight = rounded(running.reduce((sum, c) => addValue(sum, c.value), ZERO_VALUE()));
  const agents = workforceAgents(cards.flatMap((c) => c.cast.agents.map((a) => a.key)));
  const byAgent = agents.map((a, order) => {
    const mine = cards.filter((c) => c.cast.agents.some((x) => x.key === a.key));
    const active = mine.filter((c) => !FINAL.has(c.status));
    // What the agent is doing now: the step it acts on, else the mission it leads.
    let doing = null;
    for (const c of active) {
      const step = c.steps.find((s) => !s.planned && ["running", "waiting"].includes(s.status) && (s.actor.key === a.key || s.actor.via?.key === a.key));
      if (step) {
        doing = { now: step.title, missionId: c.id };
        break;
      }
    }
    if (!doing && active[0]) doing = { now: active[0].current?.title ?? active[0].statusText, missionId: active[0].id };
    return { key: a.key, name: a.name, title: a.title, role: a.role, portrait: a.portrait, running: active.length, completed: mine.filter((c) => c.status === "completed").length, now: doing?.now ?? null, missionId: doing?.missionId ?? null, order };
  });
  byAgent.sort((x, y) => y.running - x.running || y.completed - x.completed || x.order - y.order);
  const byService = SERVICE_LINES.map((l) => {
    const mine = cards.filter((c) => c.service === l.id);
    return { id: l.id, name: l.name, short: l.short, running: mine.filter((c) => !FINAL.has(c.status)).length, completed: mine.filter((c) => c.status === "completed").length, valueQar: mine.reduce((sum, c) => sum + (c.status === "completed" ? valueQar(c.value) : 0), 0) };
  });
  const cast = {
    people: uniqueBy(cards.flatMap((c) => c.cast.people), (p) => p.name),
    partners: byOrganisation(cards.flatMap((c) => c.cast.partners)),
    customers: byOrganisation(cards.flatMap((c) => c.cast.customers)),
  };
  // The work worth telling first: waiting for a person, then delivered value, then the newest.
  const rank = (c) => (c.waiting.some((x) => x.actions) ? 0 : c.status === "completed" && valueQar(c.value) ? 1 : !FINAL.has(c.status) ? 2 : 3);
  const ranked = [...cards].sort((a, b) => rank(a) - rank(b) || String(b.updatedAt).localeCompare(String(a.updatedAt)));
  // The same work done more than once (a recurring goal, a repeated check) is told once, with how many times.
  const told = new Map();
  for (const c of ranked) {
    const sentence = sentenceOf(c);
    const seen = told.get(sentence);
    if (seen) seen.n += 1;
    else told.set(sentence, { c, sentence, n: 1 });
  }
  const notableCards = [...told.values()].slice(0, notable);
  const repeated = (sentence, n) => (n > 1 ? `${sentence.replace(/\.$/, "")} (${n === 2 ? "twice" : `${n} times`}).` : sentence);
  return {
    at: new Date(now).toISOString(),
    totals: { missions: cards.length, running: running.length, completed: done.length, needsAttention: cards.filter((c) => ["needs_attention", "failed"].includes(c.status)).length, waitingOnPeople: cards.filter((c) => c.waiting.some((x) => x.actions)).length },
    value,
    valueQar: valueQar(value),
    valueInFlight: inFlight,
    byAgent: byAgent.map(({ order, ...a }) => a),
    byService,
    cast,
    notable: notableCards.map(({ c, sentence, n }) => ({ missionId: c.id, at: c.updatedAt, title: c.title, status: c.status, sentence: repeated(sentence, n), times: n, service: c.service, agents: c.cast.agents.map((a) => a.name), people: c.cast.people.map((p) => p.name), partners: c.cast.partners.map((p) => p.org ?? p.name), customers: c.cast.customers.map((x) => x.org ?? x.name), valueQar: valueQar(c.value), estimate: Boolean(c.value?.estimate) })),
  };
}

/**
 * The AI workforce's day (the Doha day of `now`): every mission started that day, not only the NOC's, optionally only
 * one area's, one service line's or one agent's. { at, totals: { running, completed, needsAttention, waitingOnPeople },
 * value, byAgent, byService, cast: { people, partners, customers }, notable }.
 */
export function todaySummary({ now = Date.now(), area = null, service = null, agent = null } = {}) {
  const day = dayOf(new Date(now).toISOString());
  let list = workflows.list().filter((w) => dayOf(w.createdAt) === day);
  if (area) list = list.filter((w) => areaOf(w) === area);
  if (service) list = list.filter((w) => serviceOfMission(w) === service);
  if (agent) {
    const key = agentKey(agent);
    list = list.filter((w) => agentsIn(w).has(key));
  }
  return { day, ...(area ? { area } : {}), ...(service ? { service } : {}), ...(agent ? { agent: agentCard(agent) } : {}), ...summaryOf(list, { now }) };
}
