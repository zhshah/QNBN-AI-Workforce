// Where a case's facts come from (server/cases.js): an AI Orchestrator plan someone confirmed, and a designed process
// whose step asks a party outside the organisation for something. Read here: the customer, the parties (a contact in
// the directory, a client's or vendor's person in the CRM, a guest, a colleague in Microsoft Entra ID, a partner
// organisation's AI agent), the kind of job and its priority, and what each step asks of whom. Loaded when a case needs
// it (this module reads the directory, the CRM and the Agent Mesh, which sit above the cases in the module graph).
import { config } from "./config.js";
import { AGENTS, CONTACTS, organisationOf } from "./personas.js";
import { crmPerson } from "./crm-people.js";
import { categoryOf, partnerType } from "./people.js";
import { agentMesh } from "./agent-mesh.js";
import { CLIENTS } from "./qnbn-data.js";
import { crm } from "./crm.js";
import { industry } from "./industry.js";
import { directory } from "./directory.js";
import { asks, emailKey, phoneKey } from "./case-replies.js";

const clip = (value, max) => String(value ?? "").replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
const lower = (value) => String(value ?? "").trim().toLowerCase();
const ORIGIN_KINDS = new Set(["email", "whatsapp", "sms", "call", "a2a", "alert", "order"]);

// ---------- what kind of job ----------

const KIND_WORDS = [
  ["fault", /\b(fault|outage|cut|down|broken|restore|repair|alarm|loss of (?:light|service)|degrad\w*|flapping|incident|not working|failed)\b/i],
  ["complaint", /\b(complain\w*|dissatisf\w*|unhappy|escalat\w*|dispute)\b/i],
  ["change", /\b(change|move|divert\w*|diversion|upgrade|migrat\w*|reschedul\w*|replace\w*|maintenance window|planned works?)\b/i],
  ["service-order", /\b(order|new (?:link|circuit|service|site|connection)s?|install\w*|provision\w*|deliver\w*|build|connect\w*|links? (?:for|to)|capacity)\b|\b\d+\s+(?:new\s+|more\s+)?(?:[\w-]+\s+){0,3}(?:links?|circuits?|sites?|connections?)\b/i],
];
/** The kind of a job, from its words: fault, complaint, change, service-order or request. */
export function kindOf(text) {
  return KIND_WORDS.find(([, pattern]) => pattern.test(String(text ?? "")))?.[0] ?? "request";
}

/** Its priority, from its words: critical, high or normal. */
export function priorityOf(text) {
  const s = String(text ?? "");
  if (/\b(critical|major incident|emergency|outage|cut|hospital|government|life|safety)\b/i.test(s)) return "critical";
  if (/\b(urgent|asap|today|tonight|within \d+ (?:hours?|minutes?)|vip|p1|priority)\b/i.test(s)) return "high";
  return "normal";
}

// ---------- the customer ----------

/** A client of the edition by ID, name or short name ("Ooredoo", "MoI", "ACC-OOREDOO"). */
function findClient(text) {
  const q = lower(text);
  if (!q || industry.active().id !== "telecom") return null;
  return CLIENTS.find((c) => lower(c.id) === q || lower(c.short) === q || lower(c.name) === q) ?? CLIENTS.find((c) => lower(`${c.name} ${c.short}`).includes(q)) ?? null;
}

/** The customer a job is for: a customer @mentioned in the conversation, else the one the plan names. { id, name } or null. */
export function customerOf({ name = null, mentions = [] } = {}) {
  for (const m of mentions ?? []) {
    if (m.type !== "customer") continue;
    const [kind, id] = String(m.id ?? "").split(/:(.*)/s);
    if (kind === "client") {
      const c = findClient(id);
      return c ? { id: c.id, name: c.name } : { id: null, name: clip(m.label ?? id, 120) };
    }
    if (kind === "guest") {
      const g = crm.get(id);
      if (g) return { id: g.id, name: g.fullName };
    }
    if (kind === "contact" && CONTACTS[id]) return { id: `contact:${id}`, name: organisationOf(CONTACTS[id].organisation) ?? CONTACTS[id].name };
  }
  const text = clip(name, 120);
  if (!text) return null;
  if (/^G\d{4}$/.test(text)) {
    const g = crm.get(text);
    return g ? { id: g.id, name: g.fullName } : null;
  }
  const c = findClient(text);
  return c ? { id: c.id, name: c.name } : { id: null, name: text };
}

// ---------- the parties ----------

/** A party's role from the kind of partner it is: authorities regulate, suppliers supply, the rest are partners. */
const roleOfPartner = (type) => (/authority|regulator/i.test(type ?? "") ? "regulator" : /supplier|vendor/i.test(type ?? "") ? "supplier" : "partner");

/** A directory contact, a CRM person ("rep:", "client:", "vcon:", "vendor:"), a guest ("guest:") or a colleague ("user:") as a party. */
export function partyFromKey(key) {
  const k = String(key ?? "").replace(/^contact:/, "");
  if (!k || k === "guest" || k === "record" || k.startsWith("pick:")) return null;
  if (k.startsWith("guest:")) {
    const g = crm.get(k.slice(6));
    return g ? { role: "customer", kind: "external", name: g.fullName, org: null, contact: { email: emailKey(g.deliverTo || g.email), phone: phoneKey(g.phone), whatsapp: phoneKey(g.phone) }, ref: k } : null;
  }
  if (k.startsWith("user:")) {
    const u = directory.user(k.slice(5)) ?? directory.byUpn(k.slice(5));
    return u ? { role: "internal", kind: "person", name: u.displayName, org: config.hotel.name, contact: { email: emailKey(u.mail || u.userPrincipalName) }, ref: `user:${u.id}` } : null;
  }
  const contact = CONTACTS[k];
  if (contact) {
    const category = categoryOf(contact);
    const role = category === "person" ? "internal" : category === "customer" ? "customer" : roleOfPartner(partnerType(contact));
    return { role, kind: role === "internal" ? "person" : "external", name: contact.name, org: organisationOf(contact.organisation) ?? null, contact: { email: emailKey(contact.realEmail || contact.email), phone: phoneKey(contact.phone), whatsapp: phoneKey(contact.phone) }, ref: `contact:${k}` };
  }
  const p = crmPerson(k);
  if (!p) return null;
  if (p.key && CONTACTS[p.key] === p) return partyFromKey(p.key);
  return { role: /^(vendor|vcon):/.test(k) ? "supplier" : "customer", kind: "external", name: p.name, org: organisationOf(p.organisation) ?? null, contact: { email: emailKey(p.realEmail || p.email), phone: phoneKey(p.phone), whatsapp: phoneKey(p.phone) }, ref: k };
}

/** A person as a designed step resolves them (a contact, a CRM person, a guest): a party, by their key when they have one. */
export function partyFromPerson(person) {
  if (!person) return null;
  const known = person.key ? partyFromKey(person.key) : null;
  if (known) return known;
  const name = clip(person.name, 120);
  if (!name) return null;
  const organisation = organisationOf(person.organisation) ?? null;
  const own = organisation === config.hotel.name;
  return { role: own ? "internal" : person.role === "Hotel guest" ? "customer" : "partner", kind: own ? "person" : "external", name, org: organisation, contact: { email: emailKey(person.realEmail || person.email), phone: phoneKey(person.phone), whatsapp: phoneKey(person.phone) }, ref: person.key ?? null };
}

/** A partner organisation's AI agent in the Agent Mesh (A2A) as a party. */
export function partyFromPartner(id) {
  const p = agentMesh.partner(id) ?? agentMesh.known(id);
  if (!p) return null;
  return { role: roleOfPartner(p.kind), kind: "agent", name: p.name, org: p.organisation ?? null, contact: { a2a: p.id }, ref: `partner:${p.id}` };
}

/** The customer as a party: their representative in the CRM when there is one, else the organisation by name. */
function customerParty(customer) {
  if (!customer) return null;
  const rep = customer.id && /^ACC-/.test(customer.id) ? partyFromKey(`client:${customer.id}`) : customer.id?.startsWith("contact:") ? partyFromKey(customer.id) : customer.id && /^G\d{4}$/.test(customer.id) ? partyFromKey(`guest:${customer.id}`) : null;
  return rep ? { ...rep, role: "customer" } : { role: "customer", kind: "external", name: customer.name, org: customer.name, contact: {}, ref: customer.id ? `customer:${customer.id}` : null };
}

// ---------- what a step asks ----------

/** What a step asks of a party, in a line: its title when it says it, else the first words of its message. */
function whatOf(s) {
  const title = clip(s.title, 160);
  const generic = /^(Call|Email|WhatsApp|SMS|Partner agent \(A2A\)|Person's task|Task)$/i.test(title);
  const asked = title.replace(/^(?:ask|request|get|chase|remind|email|text|message|whatsapp|tell)\s+.+?\s+(?:for|to|about)\s+/i, "");
  if (title && !generic) return asked && asked !== title ? asked.charAt(0).toUpperCase() + asked.slice(1) : title;
  return clip(String(s.message ?? s.subject ?? "").split(/(?<=[.!?])\s/)[0], 160) || title || "What the plan asks";
}

/** Whether an identity acts for a service (the email desk, the service desk) rather than a person. */
const isService = (identity) => identity?.kind === "service";

/** A person who confirmed or started the work, as a case owner (with their directory ID when the name finds one). */
function personAsOwner(identity) {
  const user = identity?.id ? null : directory.users.find((u) => u.displayName === identity?.name) ?? null;
  return { kind: "person", id: identity?.id ?? user?.id ?? identity?.upn ?? null, name: identity?.name ?? "A person", upn: identity?.upn ?? user?.userPrincipalName ?? null };
}

/**
 * An AI Orchestrator plan as a case: { open: what the case opens with (title, kind, priority, due, customer, owner,
 * agent, origin, who opened it), parties: everyone its steps reach, asks: [{ party, what, channel, n, stream, stepId,
 * dueMinutes }] for each step that asks a party outside for something }.
 */
export function planFacts({ thread, plan, identity = null, streams = [], contactOf = (key) => key }) {
  const text = `${plan.title ?? ""} ${plan.summary ?? ""} ${thread.brief?.objective ?? ""} ${plan.outcome ?? ""}`;
  const customer = customerOf({ name: plan.customer, mentions: thread.mentions ?? [] });
  const lead = AGENTS[plan.lead] ? plan.lead : (streams.find((st) => AGENTS[st.lead])?.lead ?? null);
  const owner = isService(identity) ? { kind: "agent", id: lead ?? "concierge", name: AGENTS[lead ?? "concierge"]?.name ?? "AI agent" } : personAsOwner(identity);
  const originKind = ORIGIN_KINDS.has(thread.origin?.kind) ? thread.origin.kind : "orchestrator";
  const fromWho = thread.origin?.from?.name ?? null;
  const origin = { kind: originKind, ref: thread.id, label: originKind === "orchestrator" ? `AI Orchestrator plan “${clip(plan.title, 80)}”` : `${originKind === "email" ? "Email" : originKind === "call" ? "Call" : originKind === "a2a" ? "A partner's agent" : originKind === "whatsapp" ? "WhatsApp" : originKind === "sms" ? "SMS" : "Request"}${fromWho ? ` from ${clip(fromWho, 60)}` : ""}: “${clip(plan.title, 80)}”` };
  const by = isService(identity) ? { by: identity.name ?? "The AI workforce", byKind: "agent" } : { by: identity?.name ?? "A person", byKind: "person" };
  const parties = [];
  const add = (spec) => {
    if (!spec) return null;
    const same = parties.find((p) => (spec.ref && p.ref === spec.ref) || (lower(p.name) === lower(spec.name) && lower(p.org) === lower(spec.org)));
    if (same) return same;
    parties.push(spec);
    return spec;
  };
  add(customerParty(customer));
  const asked = [];
  streams.forEach((st, i) => {
    for (const s of st.work ?? []) {
      const stepId = st.local?.get?.(s.n) ?? null;
      if (["email", "whatsapp", "sms", "call"].includes(s.type)) {
        const key = contactOf(s.to);
        const spec = add(key === "guest" ? customerParty(customer) : partyFromKey(key));
        if (spec && s.type !== "call" && spec.role !== "internal" && asks(`${s.subject ?? ""} ${s.message ?? ""}`)) asked.push({ party: spec, what: whatOf(s), channel: s.type, n: s.n, stream: i, stepId });
      } else if (s.type === "partner") {
        const spec = add(partyFromPartner(s.partnerAgent));
        if (spec) asked.push({ party: spec, what: whatOf(s), channel: "a2a", n: s.n, stream: i, stepId });
      } else if (s.type === "human") {
        if (s.assignee) {
          const id = s.assigneePerson?.id ?? null;
          add(id ? (partyFromKey(`user:${id}`) ?? { role: "internal", kind: "person", name: clip(s.assignee, 120), org: config.hotel.name, contact: {}, ref: `user:${id}` }) : { role: "internal", kind: "person", name: clip(s.assignee, 120), org: config.hotel.name, contact: {}, ref: null });
          continue;
        }
        const spec = add(partyFromKey(contactOf(s.to)));
        if (spec && spec.role !== "internal") asked.push({ party: spec, what: clip(s.title, 300) || whatOf(s), channel: s.channel ?? (spec.contact.phone ? "sms" : "email"), n: s.n, stream: i, stepId, dueMinutes: s.dueMinutes ?? null });
      }
    }
  });
  const due = Number.isFinite(plan.etaMinutes) && plan.etaMinutes > 0 ? new Date(Date.now() + plan.etaMinutes * 60_000).toISOString() : null;
  return {
    open: {
      title: clip(customer && !lower(plan.title).includes(lower(customer.name)) ? `${customer.name}: ${plan.title}` : plan.title, 160),
      kind: originKind === "email" && thread.origin?.intent === "complaint" ? "complaint" : kindOf(text),
      priority: priorityOf(text),
      dueAt: due,
      customer,
      owner,
      agent: lead,
      origin,
      by,
      createdBy: isService(identity) ? null : personAsOwner(identity),
      opened: `Opened from the ${originKind === "orchestrator" ? "AI Orchestrator plan" : "plan"} “${clip(plan.title, 80)}”, confirmed by ${identity?.name ?? "a person"}`,
    },
    parties,
    asks: asked,
  };
}

/** A designed process's mission as a new case (it had none, and a step of it asks a party outside for something). */
export function missionFacts(w) {
  const scenario = w.data?.scenario ?? {};
  const alarm = w.data?.alarm ?? null;
  const record = w.data?.record ?? null;
  const text = `${scenario.name ?? ""} ${scenario.description ?? ""} ${alarm?.text ?? ""} ${w.title ?? ""}`;
  const client = record?.recipient?.startsWith("client:") ? findClient(record.recipient.slice(7)) : null;
  const customer = w.guestId ? { id: w.guestId, name: w.guestName ?? w.guestId } : client ? { id: client.id, name: client.name } : record?.name && /client|account|customer/i.test(record.source ?? "") ? { id: record.id ?? null, name: record.name } : null;
  const person = w.startedBy?.name ? personAsOwner({ name: w.startedBy.name }) : null;
  const owner = person ?? { kind: "agent", id: AGENTS[w.lead] ? w.lead : "concierge", name: AGENTS[w.lead]?.name ?? "AI agent" };
  const origin = alarm ? { kind: "alert", ref: alarm.id ?? w.id, label: `Alarm: ${clip(alarm.text, 90)}` } : { kind: "mission", ref: w.id, label: clip(scenario.name ?? w.title, 100) || "A designed process" };
  return {
    title: clip(w.title || scenario.name, 160) || "Case",
    kind: alarm ? "fault" : kindOf(text),
    priority: alarm ? "high" : priorityOf(text),
    customer,
    owner,
    agent: AGENTS[w.lead] ? w.lead : null,
    origin,
    by: { by: AGENTS[w.lead]?.name ?? "The AI workforce", byKind: "agent" },
    createdBy: person,
    opened: `${AGENTS[w.lead]?.name ?? "An AI agent"} opened the case: ${w.id} asks a party outside for something (${clip(scenario.name ?? w.title, 80)})`,
    alerts: alarm?.id ? [alarm.id] : [],
  };
}
