// How a case (server/cases.js) reaches a party: the request, the reminder before it is due and the chases after, on
// the party's own channel (email, WhatsApp, SMS, a partner's AI agent over A2A, Microsoft Teams for the organisation's
// people), each carrying its reference ("Ref K7P3QA") and, when update links are on, the party's own update link; and
// the case owner told when a party is overdue or held up. The words are the administrator's (Admin › Messages); the
// AI agent who speaks for the case sends them within its own permissions (Access management › AI agents).
import { config } from "./config.js";
import { AGENTS, CONTACTS } from "./personas.js";
import { defineMessages, line, paragraphs, templates } from "./message-wording.js";
import { fill } from "./settings.js";
import { dueText } from "./case-time.js";
import { emailKey, phoneKey } from "./case-replies.js";

const clip = (value, max) => String(value ?? "").replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
const firstName = (name) => String(name ?? "").replace(/^(Eng\.|Dr\.|Mr\.|Mrs\.|Ms\.|Sheikh|Sheikha)\s+/i, "").split(" ")[0] || "there";
const REF_IN = /\{\{\s*ref\s*\}\}/;

// ---------- the words (Admin › Messages) ----------

const PARTY_VARS = {
  organisation: ["Your organisation's name", "Al Thuraya Broadband Network"],
  agent: ["The AI agent who speaks for the case", "Yousef"],
  party: ["Who is asked: the organisation, else the person", "Gulf FiberWorks"],
  firstName: ["The first name of the person asked", "Tariq"],
  what: ["What is asked of them", "Confirm the splicing crew and its arrival time for MH-114"],
  due: ["When it is due, in the organisation's time zone", "Thu 27 Nov, 18:00"],
  ref: ["The reference a reply quotes: keep it in every message, so a reply finds its request", "K7P3QA"],
  caseId: ["The case's reference", "CS-7F3A92"],
};
const LINK_VAR = { link: ["The update link line below (nothing when update links are off)", " Or answer here: https://console.example/api/public/party/…"] };
const OWNER_VARS = {
  ...PARTY_VARS,
  owner: ["The case owner's first name", "Hamad"],
  case: ["The case's title", "Ooredoo: 12 new 5G tower links in Lusail by January"],
  chases: ["How many times they were chased", "3"],
  note: ["What they answered (held up)", "Waiting for Ashghal's permit"],
};

export const caseMessages = defineMessages({
  id: "messages.cases",
  title: "Cases: requests and chases to customers, partners and suppliers",
  description: "What a case's AI agent sends a customer, partner or supplier when it asks them for something, reminds them before it is due and chases them after (Cases & parties sets when), the thanks for an answer by message, and what the case owner is told when a party is overdue or held up. Every request and chase carries its reference: keep {{ref}} in them, so a reply finds its request.",
  fields: [
    ...templates(PARTY_VARS, [
      { key: "requestSubject", label: "Request email: subject", required: true, max: 200, default: "Ref {{ref}}: {{what}}" },
      { key: "requestEmail", label: "Request email: the message", help: "A paragraph for each line. The reference, the due time and the update link follow it.", max: 1500, default: "Dear {{firstName}},\n{{agent}} of {{organisation}} asks you to: {{what}}.\nPlease reply by {{due}} with where it stands and when it will be done, keeping Ref {{ref}} in your answer." },
      { key: "reminderSubject", label: "Reminder email: subject", required: true, max: 200, default: "Reminder · Ref {{ref}}: {{what}}" },
      { key: "reminderEmail", label: "Reminder email: the message", max: 1500, default: "Dear {{firstName}},\nA reminder from {{organisation}}: {{what}}, due {{due}}.\nPlease reply with where it stands, keeping Ref {{ref}} in your answer." },
      { key: "chaseSubject", label: "Chase email: subject", required: true, max: 200, default: "Overdue · Ref {{ref}}: {{what}}" },
      { key: "chaseEmail", label: "Chase email: the message", max: 1500, default: "Dear {{firstName}},\n{{what}} was due {{due}} and we have not heard from you yet.\nPlease reply today with where it stands and when it will be done, keeping Ref {{ref}} in your answer." },
      { key: "partnerRequest", label: "Request to a partner's AI agent (A2A)", required: true, max: 1500, default: "Ref {{ref}}: {{what}}. Needed by {{due}}. Please answer with the status and the ETA." },
      { key: "partnerChase", label: "Chase to a partner's AI agent (A2A)", required: true, max: 1500, default: "Ref {{ref}}: {{what}} was due {{due}}. What is the status and the ETA?" },
      { key: "thanksText", label: "Thanks for an answer by WhatsApp, SMS or a partner's AI agent", help: "Sent back once their answer is recorded on the case. Leave it empty to send nothing (a partner's agent then hears only that it is recorded).", max: 300, default: "Thank you, {{firstName}}: your update on Ref {{ref}} is recorded. {{organisation}}" },
    ]),
    ...templates({ ...PARTY_VARS, ...LINK_VAR }, [
      { key: "requestText", label: "Request by WhatsApp or SMS", required: true, max: 600, default: "{{organisation}}: {{what}}. Needed by {{due}}. Reply with Ref {{ref}} and your status or ETA.{{link}}" },
      { key: "reminderText", label: "Reminder by WhatsApp or SMS", required: true, max: 600, default: "Reminder from {{organisation}}: {{what}}, due {{due}}. Reply with Ref {{ref}} and your status or ETA.{{link}}" },
      { key: "chaseText", label: "Chase by WhatsApp or SMS", required: true, max: 600, default: "{{organisation}}: {{what}} was due {{due}} and we have no answer yet. Reply with Ref {{ref}} and your status or ETA.{{link}}" },
    ]),
    ...templates({ url: ["The party's update link", "https://console.example/api/public/party/…"] }, [{ key: "linkLine", label: "The update link in a message", help: "Put where a message has {{link}}, and under an email, when update links are on (Cases & parties)", max: 200, default: " Or answer here: {{url}}" }]),
    ...templates(OWNER_VARS, [
      { key: "overdueSubject", label: "To the owner, overdue: subject", required: true, max: 200, default: "Overdue: {{party}} · {{what}}" },
      { key: "overdueEmail", label: "To the owner, overdue: the message", max: 1500, default: "Dear {{owner}},\n{{party}} has not done what case {{caseId}} asked: {{what}}, due {{due}} (Ref {{ref}}). They were chased {{chases}} times.\nOpen the case to call them, record their answer or change the plan." },
      { key: "blockedSubject", label: "To the owner, held up: subject", required: true, max: 200, default: "Held up: {{party}} · {{what}}" },
      { key: "blockedEmail", label: "To the owner, held up: the message", max: 1500, default: "Dear {{owner}},\n{{party}} answered that they are held up on {{what}} (Ref {{ref}}): “{{note}}”.\nOpen case {{caseId}} to help them or change the plan." },
    ]),
  ],
  validate: (v) => {
    const labels = { requestSubject: "Request email: subject", requestEmail: "Request email: the message", reminderSubject: "Reminder email: subject", chaseSubject: "Chase email: subject", requestText: "Request by WhatsApp or SMS", reminderText: "Reminder by WhatsApp or SMS", chaseText: "Chase by WhatsApp or SMS", partnerRequest: "Request to a partner's AI agent (A2A)", partnerChase: "Chase to a partner's AI agent (A2A)" };
    return Object.entries(labels)
      .filter(([k]) => !REF_IN.test(v[k] ?? ""))
      .map(([, label]) => `${label}: keep {{ref}} in it, so a reply finds its request`);
  },
});

// ---------- the channels (the tests put their own in) ----------

let stub = null;
/** For the tests: the channels as { email, whatsapp, sms, a2a, teams, may(agent, op), person(ref), owner(owner) }, or null for the real ones. */
export function useChannels(channels) {
  stub = channels ?? null;
}

async function channels() {
  if (stub) return stub;
  const [{ mailer }, { whatsapp }, { sms }, { agentMesh }, { agentAccess }, { directory }] = await Promise.all([import("./mailer.js"), import("./whatsapp.js"), import("./sms.js"), import("./agent-mesh.js"), import("./agent-access.js"), import("./directory.js")]);
  const userOf = (ref) => {
    const [kind, id] = String(ref ?? "").split(/:(.*)/s);
    if (kind !== "user" || !id) return null;
    const u = directory.user(id) ?? directory.byUpn(id);
    const mail = u ? u.mail || u.userPrincipalName || null : null;
    return u && u.accountEnabled !== false ? { id: u.id, upn: u.userPrincipalName, name: u.displayName, email: mail, realEmail: mail } : null;
  };
  return {
    email: (spec) => mailer.send(spec),
    whatsapp: (spec) => whatsapp.send(spec),
    sms: (spec) => sms.send(spec),
    a2a: (spec) => agentMesh.send(spec),
    async teams(person, notice) {
      const [{ teams }, { noticeCard }] = await Promise.all([import("./teams.js"), import("./teams-cards.js")]);
      const ctx = teams.cardContext();
      return teams.sendCardTo(person, noticeCard(ctx, notice), notice.title);
    },
    may: (agent, op) => agentAccess.decide(agent, op).mode,
    person: userOf,
    owner(owner) {
      if (owner?.kind !== "person") return null;
      const u = (owner.id && userOf(`user:${owner.id}`)) || (owner.upn && userOf(`user:${owner.upn}`));
      return u ?? (owner.email || owner.contactKey ? { id: null, upn: null, name: owner.name, email: owner.email ?? null, realEmail: owner.realEmail ?? null, contactKey: owner.contactKey ?? null } : null);
    },
  };
}

// The operation each channel is under in the agent's permissions.
const OP = { email: "email.send", whatsapp: "whatsapp.send", sms: "sms.send", a2a: "partner.request" };
const SENT = new Set(["sent", "queued", "sending", "delivered", "held", "handset"]);

/** The person behind a party in the directory (a contact key), for their real address; null for a party entered by hand. */
function contactOf(party) {
  const key = String(party.ref ?? "").replace(/^contact:/, "");
  return CONTACTS[key] ?? null;
}

/** The channels a party can be reached on now, best first for a chase: their own messaging, then email, A2A, Teams. */
export function reachOf(party) {
  const c = party.contact ?? {};
  const out = [];
  if (phoneKey(c.whatsapp)) out.push("whatsapp");
  if (phoneKey(c.phone)) out.push("sms");
  if (emailKey(c.email) || contactOf(party)) out.push("email");
  if (c.a2a) out.push("a2a");
  if (String(party.ref ?? "").startsWith("user:")) out.push("teams");
  return out;
}

/** The channel a message goes out on: the commitment's own when the party can be reached on it, else their best one. */
export function channelFor(party, preferred) {
  const reach = reachOf(party);
  if (reach.includes(preferred)) return preferred;
  if (preferred === "link") return ["email", "whatsapp", "sms"].find((c) => reach.includes(c)) ?? null;
  if (preferred === "teams" && reach.includes("email")) return "email";
  return reach[0] ?? null;
}

/**
 * Sends a party a request, a reminder or a chase about one commitment: { channel, outcome: "sent" | "preview" |
 * "failed", detail, id, to, reply (A2A: the partner agent's answer) }. `byPerson`: a person in the console asked for it
 * (an agent that asks a person first may then send it); otherwise only an agent allowed to send on its own does.
 */
export async function deliver({ purpose, c, cm, party, agent, link = null, byPerson = false }) {
  const ch = await channels();
  const channel = channelFor(party, cm.channel);
  if (!channel) return { channel: cm.channel, outcome: "failed", detail: `No way to reach ${party.name}: add their email address, mobile number or partner agent to the party` };
  const agentKey = AGENTS[agent] ? agent : "concierge";
  const agentName = AGENTS[agentKey]?.name ?? "The AI workforce";
  const op = OP[channel];
  if (op) {
    const mode = ch.may(agentKey, op);
    if (mode === "deny") return { channel, outcome: "failed", detail: `${agentName} may not do this (Access management › AI agents: ${op})` };
    if (mode === "ask" && !byPerson) return { channel, outcome: "failed", detail: `${agentName} asks a person before it sends this: chase them from the case` };
  }
  const m = caseMessages.get();
  const vars = { organisation: config.hotel.name, agent: agentName, party: party.org || party.name, firstName: firstName(party.name), what: cm.what, due: dueText(cm.dueAt), ref: cm.ref, caseId: c.id };
  const url = link?.url ?? null;
  const linkLine = url ? fill(m.linkLine, { url }) : "";
  const word = { request: "request", reminder: "reminder", chase: "chase", manual: "chase" }[purpose] ?? "request";
  try {
    if (channel === "email") {
      const person = contactOf(party);
      const address = person ? person.realEmail || null : emailKey(party.contact?.email);
      const to = { key: person?.key ?? null, name: party.name, role: party.org ? `${party.org}` : null, email: party.contact?.email ?? person?.email ?? null, realEmail: address };
      const blocks = [...paragraphs(m[`${word}Email`], vars), { type: "facts", rows: [["Reference", cm.ref], ["Needed by", vars.due], ["Case", c.id]] }, ...(url ? [{ type: "paragraph", text: line(m.linkLine, { url }).trim() }] : [])];
      const e = await ch.email({ agentKey, to, subject: line(m[`${word}Subject`], vars), heading: clip(cm.what, 120), subheading: `Ref ${cm.ref}`, blocks, kind: `case_${word}` });
      return { channel, outcome: SENT.has(e?.status) ? "sent" : e?.status === "preview" ? "preview" : "failed", detail: e?.reason ?? (e?.deliveredTo ? `To ${e.deliveredTo}` : null), id: e?.id ?? null, to: e?.deliveredTo ?? address };
    }
    if (channel === "whatsapp" || channel === "sms") {
      const phone = phoneKey(channel === "whatsapp" ? (party.contact?.whatsapp ?? party.contact?.phone) : (party.contact?.phone ?? party.contact?.whatsapp));
      const text = fill(m[`${word}Text`], { ...vars, link: linkLine });
      const msg = await ch[channel]({ to: phone, text, kind: "case", agentKey, author: "ai", name: party.name, role: party.org ?? null });
      return { channel, outcome: SENT.has(msg?.status) ? "sent" : msg?.status === "preview" ? "preview" : "failed", detail: msg?.reason ?? null, id: msg?.id ?? null, to: phone };
    }
    if (channel === "a2a") {
      const text = fill(word === "request" ? m.partnerRequest : m.partnerChase, vars);
      const answer = await ch.a2a({ partner: party.contact.a2a, text, from: agentKey, missionId: cm.step?.missionId ?? null, threadId: c.links.threads[0] ?? null, purpose: "case" });
      return { channel, outcome: "sent", detail: answer?.exchange?.id ?? null, id: answer?.exchange?.id ?? null, to: party.contact.a2a, reply: answer?.reply ? { text: answer.reply, state: answer.state, data: answer.data ?? null } : null };
    }
    if (channel === "teams") {
      const person = ch.person(party.ref);
      if (!person) return { channel, outcome: "failed", detail: `${party.name} is not in Microsoft Entra ID` };
      const r = await ch.teams(person, { kicker: word === "request" ? `A request from ${agentName}` : word === "reminder" ? "Reminder" : "Overdue", title: cm.what, subtitle: `Ref ${cm.ref} · needed by ${vars.due}`, line: `${c.title}`, facts: [["Needed by", vars.due], ["Reference", cm.ref], ["Case", c.id]], links: url ? [["Answer", url]] : [] });
      return { channel, outcome: r?.ok ? "sent" : "failed", detail: r?.ok ? null : (r?.reason ?? "Teams did not take it"), id: r?.copy?.activityId ?? null, to: person.name };
    }
  } catch (error) {
    return { channel, outcome: "failed", detail: clip(error.message, 200) };
  }
  return { channel, outcome: "failed", detail: `Nothing sends on ${channel}` };
}

/** The thanks a party gets back on the channel they answered on (Admin › Messages), or null when it is left empty. */
export function thanksFor({ c, cm, party, agent }) {
  const words = caseMessages.get().thanksText;
  if (!String(words ?? "").trim()) return null;
  const vars = { organisation: config.hotel.name, agent: AGENTS[agent]?.name ?? "The AI workforce", party: party?.org || party?.name || "", firstName: firstName(party?.name), what: cm.what, due: dueText(cm.dueAt), ref: cm.ref, caseId: c.id };
  return clip(fill(words, vars), 300) || null;
}

/**
 * Tells the case owner (a person) that a party is overdue or held up: an email, and a Microsoft Teams card when they
 * have the app. { told: [channels], name, detail }; nobody told when the owner is no person the directory knows.
 */
export async function tellOwner({ c, cm, party, owner, reason, via = ["email", "teams"], note = null, agent = "concierge" }) {
  const ch = await channels();
  const person = ch.owner(owner);
  if (!person) return { told: [], name: owner?.name ?? null, detail: `${owner?.name ?? "The owner"} cannot be reached from here (no address in the directory)` };
  const m = caseMessages.get();
  const vars = { organisation: config.hotel.name, agent: AGENTS[agent]?.name ?? "The AI workforce", party: party.org || party.name, firstName: firstName(party.name), what: cm.what, due: dueText(cm.dueAt), ref: cm.ref, caseId: c.id, owner: firstName(person.name), case: c.title, chases: String(cm.chases.length), note: clip(note, 200) };
  const subject = line(reason === "overdue" ? m.overdueSubject : m.blockedSubject, vars);
  const told = [];
  const problems = [];
  if (via.includes("email") && (person.email || person.contactKey)) {
    try {
      const e = await ch.email({ agentKey: AGENTS[agent] ? agent : "concierge", to: { key: person.contactKey ?? null, name: person.name, role: null, email: person.email, realEmail: person.realEmail ?? null }, subject, heading: subject, subheading: c.title, blocks: [...paragraphs(reason === "overdue" ? m.overdueEmail : m.blockedEmail, vars), { type: "facts", rows: [["Case", `${c.id} · ${c.title}`], ["Party", vars.party], ["Asked", cm.what], ["Due", vars.due], ["Reference", cm.ref]] }], kind: "case_escalation" });
      if (SENT.has(e?.status) || e?.status === "preview") told.push("email");
      else problems.push(e?.reason ?? "the email did not go out");
    } catch (error) {
      problems.push(clip(error.message, 120));
    }
  }
  if (via.includes("teams") && (person.id || person.upn)) {
    try {
      const r = await ch.teams(person, { kicker: reason === "overdue" ? "Overdue" : "Held up", title: subject, subtitle: `${c.id} · ${c.title}`, line: reason === "overdue" ? `${vars.party} has not done it: due ${vars.due}, chased ${vars.chases} times` : `${vars.party}: “${vars.note}”`, facts: [["Asked", cm.what], ["Due", vars.due], ["Reference", cm.ref]] });
      if (r?.ok) told.push("teams");
    } catch {
      // Teams is optional: the email is enough.
    }
  }
  return { told, name: person.name, detail: told.length ? null : problems[0] ?? "Nobody could be told" };
}
