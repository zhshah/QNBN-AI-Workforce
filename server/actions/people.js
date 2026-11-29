import { agentAccess } from "../agent-access.js";
import { hhmm, hotelClock } from "../clock.js";
import { config } from "../config.js";
import { line, paragraphs } from "../message-wording.js";
import { contactList } from "../people.js";
import { AGENTS } from "../personas.js";
import { defineAction } from "../platform-actions.js";
import { firstName } from "../playbooks/common.js";
import { taskNotices } from "../playbooks/custom.js";
import { fill } from "../settings.js";
import { teams } from "../teams.js";
import { clip, matcher, missionOf, personData, personText, plural, recipientOf, sendEmail, sendText, top } from "./kit.js";

/**
 * People: colleagues in Microsoft Entra ID, the edition's contacts (Designer › Contacts), and a task handed to one of
 * them as a designed process's person's task hands it (on a Microsoft Teams card and in the app, and to a contact by
 * SMS, WhatsApp or email in the words Admin › Messages sets), without waiting for it to be done.
 */

const CATEGORY = { person: "Our own people", customer: "Clients' people", partner: "Partners and suppliers" };
const REF = "The reference people.find or contact.find gives (user:…, contact:…, rep:…), or the email address or mobile number of someone on file";

defineAction({
  id: "people.find",
  module: "People",
  title: "Find people in the organisation",
  description: "Finds colleagues in Microsoft Entra ID by name, account, job title or department (Microsoft Graph for anyone who joined since the last sync), and the organisation's own people among the contacts: each with the reference a message or a task uses and how they can be reached.",
  inputs: [{ key: "search", label: "Name, account, job title or department", type: "text", required: true, max: 60 }],
  outputs: [{ key: "people", label: "The people: reference, name, role and how each can be reached", type: "list" }],
  risk: "read",
  permission: null,
  agentOp: null,
  async run(input) {
    const { findPeople } = await import("../routes/people-search.js");
    const found = await findPeople(input.search);
    const people = top(found.people).map((p) => ({ ref: p.ref, kind: p.kind === "user" ? "colleague" : "contact", name: p.name, role: p.role ?? null, department: p.department ?? null, account: p.kind === "user" ? (p.account ?? null) : null, reach: { teams: Boolean(p.teams), email: Boolean(p.email), text: Boolean(p.phone) } }));
    const note = found.graph === "unavailable" ? " (Microsoft Graph could not be asked: the app's copy of the directory only)" : "";
    return { summary: people.length ? `${plural(people.length, "person", "people")} matching “${clip(input.search, 40)}”${note}: ${people.slice(0, 4).map((p) => p.name).join(", ")}` : `Nobody matches “${clip(input.search, 40)}”${note}`, data: { people } };
  },
});

defineAction({
  id: "contact.find",
  module: "People",
  title: "Find a contact",
  description: "Finds the people the agents work with in this edition (Designer › Contacts): the organisation's own people, the clients' people and the outside partners and suppliers, each with its reference and how it can be reached.",
  inputs: [
    { key: "search", label: "Name, role, department or organisation", type: "text", max: 60 },
    { key: "category", label: "Who", type: "enum", options: [{ value: "all", label: "Everyone" }, ...Object.entries(CATEGORY).map(([value, label]) => ({ value, label }))], default: "all" },
  ],
  outputs: [{ key: "contacts", label: "The contacts: reference, name, role, organisation and how each can be reached", type: "list" }],
  risk: "read",
  permission: "view.operations",
  agentOp: null,
  async run(input) {
    const match = matcher(input.search);
    const list = contactList().filter((c) => (input.category ?? "all") === "all" || c.category === input.category).filter((c) => !match || match(`${c.name} ${c.role} ${c.department} ${c.organisation} ${c.partnerType ?? ""} ${c.key}`));
    const contacts = top(list).map((c) => ({ ref: `contact:${c.key}`, name: c.name, role: c.role || null, department: c.department || null, organisation: c.organisation || null, category: CATEGORY[c.category] ?? c.category, partnerType: c.partnerType ?? null, reach: { email: Boolean(c.email), text: Boolean(c.phone) } }));
    return { summary: `${plural(list.length, "contact")}${input.search ? ` matching “${clip(input.search, 40)}”` : ""}${list.length > contacts.length ? ` (the first ${contacts.length})` : ""}`, data: { total: list.length, contacts } };
  },
});

/** Tells a contact (outside the directory) about their task, as a designed process's person's task does: in Admin › Messages' words. */
async function tell(p, channel, { title, detail, from, fromTitle, due, mission }, ctx) {
  const t = taskNotices.get();
  const vars = { title, agent: from, agentTitle: fromTitle, organisation: config.hotel.name, mission, firstName: firstName(p.name), due };
  if (channel === "email" || !p.phone) {
    const blocks = [...paragraphs(t.emailGreeting, vars), ...(detail ? [{ type: "paragraph", text: detail }] : []), { type: "facts", rows: [["From", `${from}${fromTitle ? `, ${fromTitle}` : ""}`], ["Needed by", due ?? "As soon as you can"]] }, ...paragraphs(t.emailClosing, vars)];
    const e = await sendEmail(p, { subject: line(t.emailSubject, vars), heading: line(t.emailHeading, vars), blocks }, ctx);
    return { channel: "email", status: e.status, text: e.status === "preview" ? `email kept as a preview (${e.reason})` : e.status === "failed" ? `email not sent (${e.reason})` : e.status === "simulated" ? "email recorded (a practice mission)" : "emailed" };
  }
  const neededBy = due ? line(t.neededBy, vars) : "";
  const text = fill(channel === "whatsapp" ? t.whatsapp : t.sms, { ...vars, detail: detail ? ` ${detail}` : "", neededBy: neededBy ? ` ${neededBy}` : "" });
  const m = await sendText(channel, p, text, ctx);
  const word = channel === "whatsapp" ? "WhatsApp" : "SMS";
  return { channel, status: m.status, text: m.status === "sent" ? `${word} sent` : `${word} ${m.status}${m.reason ? ` (${m.reason})` : ""}` };
}

defineAction({
  id: "person.task",
  module: "People",
  title: "Give a person a task",
  description: "Hands a colleague or a contact a task, as a designed process's person's task does, without waiting for it to be done: a colleague gets it on a card in Microsoft Teams and in the app, where they mark it done; a contact outside the directory is told by SMS, WhatsApp or email, and a colleague confirms it for them in the app.",
  inputs: [
    { key: "person", label: "For", type: "text", required: true, max: 200, help: REF },
    { key: "title", label: "Task", type: "text", required: true, max: 200 },
    { key: "message", label: "Details", type: "longtext", max: 1_000 },
    { key: "dueMinutes", label: "Needed within", type: "integer", min: 5, max: 1_440, help: "Minutes from now" },
    { key: "channel", label: "How a contact is told", type: "enum", options: [{ value: "auto", label: "A text when they have a mobile number, else email" }, { value: "sms", label: "SMS" }, { value: "whatsapp", label: "WhatsApp" }, { value: "email", label: "Email" }], default: "auto" },
  ],
  outputs: [
    { key: "requestId", label: "The task's reference (marked done in the app or in Microsoft Teams)" },
    { key: "due", label: "Needed by" },
    { key: "told", label: "How a contact was told" },
  ],
  risk: "send",
  permission: "missions.start",
  agentOp: "handoff.start",
  async run(input, ctx) {
    const p = recipientOf(input.person);
    const w = missionOf(ctx);
    const colleague = p.kind === "colleague";
    const channel = colleague ? null : input.channel && input.channel !== "auto" ? input.channel : p.phone ? "sms" : "email";
    const due = input.dueMinutes ? hhmm((hotelClock.minutes() + input.dueMinutes) % 1440) : null;
    const title = clip(input.title, 200);
    const detail = clip(input.message, 1_000);
    if (ctx.practice) return { summary: `Would give ${personText(p)} the task “${title}”${due ? `, needed by ${due}` : ""}: ${colleague ? "on their Microsoft Teams card and in the app" : `told by ${channel === "whatsapp" ? "WhatsApp" : channel === "sms" ? "SMS" : "email"}, confirmed in the app`}`, data: { practice: true, person: personData(p), title, due, channel } };
    // The task's card is an AI agent's hand-over: the agent doing it, the mission's lead, else the front-door agent.
    const agentKey = AGENTS[ctx.agent] ? ctx.agent : AGENTS[w?.lead] ? w.lead : "concierge";
    const agent = AGENTS[agentKey];
    const byPerson = ctx.identity && !ctx.agent ? ctx.identity : null;
    const from = byPerson?.name ?? agent.name;
    const fromTitle = byPerson ? (byPerson.jobTitle ?? null) : agent.title;
    const mission = w?.data?.scenario?.name ?? w?.title ?? "";
    const told = colleague ? null : await tell(p, channel, { title, detail, from, fromTitle, due, mission }, ctx).catch((error) => ({ channel: "none", status: "failed", text: `not told: ${clip(error.message, 120)}` }));
    const notice = taskNotices.get();
    const cardVars = { title, agent: from, agentTitle: fromTitle ?? "", organisation: config.hotel.name, mission, name: p.name };
    const nominee = colleague && p.user ? { id: p.user.id ?? null, upn: p.user.upn ?? null, name: p.user.name ?? p.name } : null;
    const request = await agentAccess.request({
      kind: "task",
      agent: agentKey,
      op: "handoff.start",
      opLabel: "Task for a person",
      what: `${title} (${p.name})`,
      detail: detail || null,
      missionId: w?.id ?? null,
      practice: Boolean(w?.data?.autopilot),
      payload: {
        task: { assignee: p.name, title, detail: detail || null, due, capture: null },
        approvalType: "tasks",
        ...(nominee ? { nominee } : {}),
        card: {
          kicker: line(notice.cardKicker, cardVars),
          title,
          ask: line(nominee ? notice.cardAsk : notice.cardAskConfirm, cardVars),
          askSub: detail || null,
          facts: [
            ["For", p.name],
            ["From", `${from}${fromTitle ? `, ${fromTitle}` : ""}`],
            ["Needed by", due],
            ["Told by", told ? `${told.channel === "email" ? "Email" : told.channel === "whatsapp" ? "WhatsApp" : told.channel === "sms" ? "SMS" : "—"} · ${told.text}` : null],
          ],
        },
      },
    });
    const where = colleague ? (p.user && teams.enabled && teams.hasApp(p.user) ? "on their Microsoft Teams card and in the app" : "in the app (they have not added the app in Microsoft Teams)") : `in the app${told ? ` · ${told.text}` : ""}`;
    return { summary: `Gave ${personText(p)} the task “${title}”${due ? `, needed by ${due}` : ""}: ${where}`, data: { requestId: request.id, person: personData(p), title, due, told: told?.text ?? null }, link: "/?view=humanloop" };
  },
});
