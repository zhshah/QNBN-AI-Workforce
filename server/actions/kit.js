import { access } from "../access.js";
import { config } from "../config.js";
import { crm, isAutopilot } from "../crm.js";
import { directory } from "../directory.js";
import { personOf } from "../human-loop.js";
import { industry } from "../industry.js";
import { mailer } from "../mailer.js";
import { offered } from "../people.js";
import { AGENTS, CONTACTS, guestContact, inEdition } from "../personas.js";
import { sms } from "../sms.js";
import { teams } from "../teams.js";
import { replyCard } from "../teams-cards.js";
import { peopleWith, toE164, whatsapp } from "../whatsapp.js";
import { resolveContact, systemWorkHeld, workflows } from "../workflows.js";

/**
 * What the platform's actions share: plain words, who acts, a mission's own rules, and the people a message or a task
 * reaches. Messages go out through the same channels as a designed process's steps (server/mailer.js, sms.js,
 * whatsapp.js and teams.js), so Admin › Communications' switches, the previews when a channel is off, the sending limits
 * and WhatsApp's 24-hour window apply alike; inside a mission they are linked to it, and a practice mission's are only
 * recorded.
 */

export const clip = (value, max) => String(value ?? "").replace(/\s+/g, " ").trim().slice(0, max);
export const fail = (status, message) => Object.assign(new Error(message), { status });
export const plural = (n, word, many = `${word}s`) => `${Number(n).toLocaleString("en-US")} ${n === 1 ? word : many}`;
export const qar = (n) => `QAR ${Math.round(Number(n) || 0).toLocaleString("en-US")}`;
export const edition = () => industry.active().id;
/** At most `n` items: what a model or a process is given of a list. */
export const top = (list, n = 25) => (Array.isArray(list) ? list.slice(0, n) : []);
/** Words that match every word of a search (case and accents aside). */
export const fold = (text) => String(text ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
export const matcher = (search) => {
  const words = fold(search).split(/\s+/).filter(Boolean);
  return words.length ? (text) => words.every((w) => fold(text).includes(w)) : null;
};

/** Who acts, as a person reads it: the AI agent, else the person, else the organisation. */
export const actorName = (ctx) => (ctx.agent ? `${AGENTS[ctx.agent]?.name ?? ctx.agent} (AI agent)` : (ctx.identity?.name ?? config.hotel.name));

/** The person an action runs for, as the engine's job rules know them: their name and roles (Access management). */
export function operatorOf(identity) {
  let roles = [];
  try {
    roles = access.effective(identity).roles.map((r) => ({ id: r.role.id, name: r.role.name }));
  } catch {
    roles = [];
  }
  return { name: identity?.name ?? "A person", roles };
}

/** Runs `fn`, which starts a mission, as the person the action runs for (the lead agent's job rules apply to them). */
export const asPerson = (ctx, fn) => (ctx.identity ? workflows.asOperator(operatorOf(ctx.identity), fn) : fn());

/** The mission an action runs in, when it runs in one. */
export const missionOf = (ctx) => (ctx.missionId ? workflows.get(ctx.missionId) : null);

/** A practice (autopilot) mission's sends, and those of system work held on a showcase day, are recorded, never delivered. */
export const recordedOnly = (w) => Boolean(w) && (Boolean(w.data?.autopilot) || systemWorkHeld(w));

// ---------- whom a message or a task reaches ----------

const EMAIL = /^[^\s@<>()",;:]{1,64}@[^\s@<>()",;:]+\.[^\s@<>()",;:.]{2,}$/;
const lower = (value) => String(value ?? "").trim().toLowerCase();

/** A colleague (or a contact linked to one) as Human in the loop's people come: server/human-loop.js personOf. */
function fromPerson(p) {
  const user = p.identity ? { id: p.identity.id ?? null, upn: p.identity.upn ?? null, name: p.identity.name ?? p.name } : null;
  return {
    ref: p.ref,
    kind: p.kind === "user" ? "colleague" : "contact",
    name: p.name,
    role: p.role ?? null,
    organisation: p.kind === "user" ? config.hotel.name : null,
    phone: toE164(p.phone) || null,
    user,
    contact: { key: p.contactKey ?? null, name: p.name, role: p.role ?? null, email: p.email ?? null, realEmail: p.realEmail || null },
  };
}

/** A contact as the engine's steps reach them (server/workflows.js resolveContact): a colleague's own entry links to their account. */
function fromContact(c, ref = null) {
  const key = String(c.key ?? "");
  const kind = key.startsWith("guest:") ? "guest" : /^(rep|client):/.test(key) ? "client" : /^(vendor|vcon):/.test(key) ? "vendor" : "contact";
  const linked = kind === "contact" ? personOf(`contact:${key}`) : null;
  return {
    ref: ref ?? (kind === "contact" ? `contact:${key}` : key),
    kind,
    name: c.name,
    role: c.role ?? null,
    organisation: c.organisation ?? null,
    phone: toE164(c.phone) || null,
    user: linked?.identity ? { id: linked.identity.id ?? null, upn: linked.identity.upn ?? null, name: linked.identity.name ?? c.name } : null,
    contact: { key: c.key ?? null, name: c.name, role: c.role ?? null, email: c.email ?? null, realEmail: c.realEmail || null },
  };
}

const someone = (phone, name = phone) => ({ ref: phone, kind: "writer", name, role: null, organisation: null, phone, user: null, contact: { key: null, name, role: null, email: null, realEmail: null } });
const guestOf = (id) => {
  const g = crm.get(id);
  return g && !isAutopilot(g) ? g : null;
};
const contactHere = (key) => {
  const c = CONTACTS[key];
  return c && offered(c) ? c : null;
};

/**
 * Who `to` is, among the people the organisation knows: a colleague in Microsoft Entra ID ("user:<object ID>", or their
 * account name), one of the edition's contacts ("contact:<key>" or the key: Designer › Contacts), a guest ("guest:G1234"),
 * a client's representative ("rep:…", "client:…"), a vendor's person ("vendor:…", "vcon:…"), their email address or
 * mobile number, or a name only one of them has. An address or a number nobody known holds is refused: the agents reach
 * the people the organisation knows, and those who wrote to it.
 */
export function recipientOf(raw) {
  const to = clip(raw, 200);
  if (!to) throw fail(400, "Say who it is for");
  const colon = to.indexOf(":");
  const prefix = colon > 0 ? to.slice(0, colon).toLowerCase() : null;
  const rest = colon > 0 ? to.slice(colon + 1).trim() : to;
  if (prefix === "user") {
    const p = personOf(`user:${rest}`);
    if (!p) throw fail(400, `There is no colleague “${clip(rest, 60)}” in Microsoft Entra ID`);
    return fromPerson(p);
  }
  if (prefix === "contact") {
    const c = contactHere(rest);
    if (!c) throw fail(400, `There is no contact “${clip(rest, 60)}” in this edition (Designer › Contacts)`);
    return fromContact(c);
  }
  if (prefix === "guest" || /^G\d{4,}$/.test(to)) {
    const g = guestOf(prefix === "guest" ? rest : to);
    if (!g) throw fail(400, `There is no guest “${clip(rest, 30)}”`);
    return fromContact(guestContact(g), `guest:${g.id}`);
  }
  if (["rep", "client", "vendor", "vcon", "waitlist"].includes(prefix)) {
    const c = resolveContact(to);
    if (!c) throw fail(400, `“${clip(to, 60)}” is not a client's or a vendor's person on file`);
    return fromContact(c, to);
  }
  if (contactHere(to)) return fromContact(contactHere(to));
  if (EMAIL.test(to)) {
    const u = directory.byUpn(to);
    const p = u && u.accountEnabled !== false ? personOf(`user:${u.id}`) : null;
    if (p) return fromPerson(p);
    const c = Object.values(CONTACTS).find((x) => offered(x) && [x.realEmail, x.email].some((e) => lower(e) === lower(to)));
    if (c) return fromContact(c);
    const g = crm.list().find((x) => !isAutopilot(x) && [x.email, x.deliverTo].some((e) => lower(e) === lower(to)));
    if (g) return fromContact(guestContact(g), `guest:${g.id}`);
    throw fail(403, `${to} is not a colleague, contact or customer on file: the agents reach only people the organisation knows (add them in Designer › Contacts)`);
  }
  const phone = /^[+0-9][0-9 ()-]{6,}$/.test(to) ? toE164(to) : null;
  if (phone) {
    const { guests, contacts } = peopleWith(phone);
    const known = contacts.filter((c) => offered(c));
    const guest = guests.find((g) => !isAutopilot(g)) ?? null;
    if (known.length === 1 && !guest) return fromContact(known[0]);
    if (guest && !known.length) return fromContact(guestContact(guest), `guest:${guest.id}`);
    // A number several people share (a desk's): it is reached as the number.
    if (known.length || guest) return someone(phone, known.length === 1 ? known[0].name : phone);
    if (sms.hasWritten(phone) || whatsapp.windowOpen(phone)) return someone(phone);
    throw fail(403, `${phone} is not the number of anyone on file and has not written to the organisation: the agents reach only people the organisation knows`);
  }
  // A name: only when exactly one colleague or contact has it.
  const name = lower(to);
  const users = directory.users.filter((u) => u.accountEnabled !== false && u.userType !== "Guest" && lower(u.displayName) === name);
  const contacts = Object.values(CONTACTS).filter((c) => offered(c) && inEdition(c) && lower(c.name) === name);
  if (users.length + contacts.length === 1) return users.length ? fromPerson(personOf(`user:${users[0].id}`)) : fromContact(contacts[0]);
  if (users.length + contacts.length > 1) throw fail(400, `More than one person is called “${clip(to, 60)}”: find the one you mean (people.find or contact.find) and use their reference`);
  throw fail(400, `Nobody called “${clip(to, 60)}” is on file: find them first (people.find or contact.find)`);
}

/** A person as a summary names them. */
export const personText = (p) => `${p.name}${p.role ? ` (${p.role}${p.organisation && p.organisation !== config.hotel.name ? `, ${p.organisation}` : ""})` : ""}`;
/** A person as a run's data gives them: no address or number, the reference a later step uses. */
export const personData = (p) => ({ ref: p.ref, kind: p.kind, name: p.name, role: p.role, organisation: p.organisation });

// ---------- sending ----------

const paragraphs = (text) =>
  String(text ?? "")
    .split(/\n\s*\n/)
    .map((t) => t.trim())
    .filter(Boolean)
    .map((t) => ({ type: "paragraph", text: t }));
const agentKeyOf = (ctx) => (ctx.agent && AGENTS[ctx.agent] ? ctx.agent : null);

/** Whether a channel can deliver to this person now, in words: { ready, detail }. */
export function channelReadiness(channel, p) {
  if (channel === "email") {
    if (config.email.enabled === false) return { ready: false, detail: "Email is switched off (Admin › Communications): it would be kept as a preview" };
    if (!mailer.ready) return { ready: false, detail: "No sending mailbox is set up (Admin › Communications): it would be kept as a preview" };
    if (!p.contact.realEmail && !config.email.demoInbox) return { ready: false, detail: `No email address on file for ${p.name}: it would be kept as a preview` };
    return { ready: true, detail: null };
  }
  if (channel === "sms" || channel === "whatsapp") {
    if (!p.phone) return { ready: false, detail: `No mobile number for ${p.name} (Designer › Contacts): it would be kept as a preview` };
    if (channel === "sms") {
      const reach = sms.reach(p.phone);
      if (!reach.ok) return { ready: false, detail: `It would be kept as a preview: ${reach.reason}` };
      return config.hosted ? { ready: true, detail: null } : { ready: false, detail: "Texts need the app's public address (PUBLIC_HOSTNAME): it would be kept as a preview" };
    }
    if (!whatsapp.provider) return { ready: false, detail: config.whatsapp.enabled === false ? "WhatsApp is switched off (Admin › Communications): it would be kept as a preview" : "WhatsApp is not connected (Admin › Communications): it would be kept as a preview" };
    return { ready: true, detail: whatsapp.windowOpen(p.phone) ? null : "Outside WhatsApp's 24-hour window it goes as an approved template, or waits until they write" };
  }
  if (channel === "teams") {
    if (!p.user) return { ready: false, detail: `${p.name} is not a colleague in Microsoft Entra ID: Teams messages reach colleagues only` };
    if (!teams.enabled) return { ready: false, detail: "Microsoft Teams is not set up (Admin › Microsoft Teams)" };
    if (!teams.hasApp(p.user)) return { ready: false, detail: `${p.name} has not added the app in Microsoft Teams yet` };
    return { ready: true, detail: null };
  }
  return { ready: false, detail: "Unknown channel" };
}

/** An email, as a designed step sends it: from the agent (or the organisation), linked to the mission it runs in. */
export async function sendEmail(p, { subject, heading = subject, text = "", facts = [], blocks = null }, ctx) {
  const w = missionOf(ctx);
  const record = await mailer.send({
    agentKey: agentKeyOf(ctx),
    to: p.contact,
    kind: ctx.agent ? "action" : "manual",
    subject,
    heading,
    subheading: w?.title ?? undefined,
    blocks: blocks ?? [...paragraphs(text), ...(facts.length ? [{ type: "facts", rows: facts }] : [])],
    workflowId: w?.id ?? null,
    guestId: w?.guestId ?? null,
    simulated: recordedOnly(w),
  });
  if (w && record?.id) await workflows.update(w.id, (x) => void x.emails.push(record.id));
  return record;
}

/** A text or a WhatsApp message, as a designed step sends it; a person without a mobile number gets a preview, as there. */
export async function sendText(channel, p, text, ctx) {
  const w = missionOf(ctx);
  if (!p.phone) return { id: null, status: "preview", reason: `no mobile number for ${p.name}: add it in Designer › Contacts`, phone: null };
  const spec = { to: p.phone, text, kind: ctx.agent ? "action" : "manual", agentKey: agentKeyOf(ctx), author: ctx.agent ? "ai" : "operator", name: p.name, role: p.role ?? null, workflowId: w?.id ?? null, guestId: w?.guestId ?? null, simulated: recordedOnly(w) };
  const message = channel === "whatsapp" ? await whatsapp.send(spec) : await sms.send(spec);
  if (w && message?.id) await workflows.update(w.id, (x) => void (channel === "whatsapp" ? (x.messages ??= []) : (x.texts ??= [])).push(message.id));
  return message;
}

/** A message on a colleague's own chat with the app in Microsoft Teams (the card Human in the loop and the alerts use). */
export async function sendTeams(p, { title, text }, ctx) {
  const ready = channelReadiness("teams", p);
  if (!ready.ready) return { status: p.user && teams.enabled ? "not_sent" : "preview", reason: ready.detail };
  if (recordedOnly(missionOf(ctx))) return { status: "simulated", reason: "A practice mission's message: recorded, not sent" };
  const agent = agentKeyOf(ctx) ? AGENTS[ctx.agent] : null;
  const from = agent ? `${agent.name} · AI agent` : `From ${ctx.identity?.name ?? config.hotel.name}`;
  const content = replyCard(teams.cardContext(), { kicker: from, title, text });
  const sent = await teams.sendCardTo(p.user, content, clip(`${agent?.name ?? ctx.identity?.name ?? config.hotel.name}: ${title}`, 150));
  return sent.ok ? { status: "sent", reason: null } : { status: "not_sent", reason: sent.reason };
}
