// Human in the loop: whatever waits for a person reaches a named person, on the channels the rules say, and climbs a
// ladder (a reminder, the backup, the manager) until someone takes it. Three real sources feed it: an email the agents
// could not take on by themselves (server/inbox.js), an approval nobody has decided (server/agent-access.js) and a mission
// that stopped (server/workflows.js). A person takes an item with one press in Microsoft Teams or the app, by replying to
// the alert email, or on the phone with the AI agent who calls them; an email can be handed back to the agents, who plan
// and run the work as that person (server/email-desk.js). Administrators set who is alerted, on which channels and how it
// escalates (Access management: "Human in the loop"), and what the alerts say (Admin › Messages); every alert and who
// took what stays with the item, and each alert, reminder and escalation is in the audit log (category "approval").
import { EventEmitter } from "node:events";
import path from "node:path";
import { randomBytes } from "node:crypto";
import { config } from "./config.js";
import { auditLog } from "./audit-log.js";
import { hotelClock } from "./clock.js";
import { readJson, writeQueue } from "./store.js";
import { industry } from "./industry.js";
import { AGENTS, CONTACTS } from "./personas.js";
import { contactList } from "./people.js";
import { directory } from "./directory.js";
import { access } from "./access.js";
import { approvers, typeOfRequest } from "./approvers.js";
import { agentAccess } from "./agent-access.js";
import { workflows } from "./workflows.js";
import { mailer } from "./mailer.js";
import { sms } from "./sms.js";
import { infobip } from "./infobip.js";
import { toE164, whatsapp } from "./whatsapp.js";
import { teams } from "./teams.js";
import { inbox } from "./inbox.js";
import { escalationCard } from "./teams-cards.js";
import { checkScenario, designer } from "./designer.js";
import { defineMessages, line, paragraphs, templates } from "./message-wording.js";
import { fill } from "./settings.js";

const FILE = process.env.HUMAN_LOOP_FILE || path.join(import.meta.dirname, "..", "data", "human-loop.json");
const TICK_MS = 15_000;
const MAX_CASES = 300;
const MAX_STEPS = 6;
const MAX_MINUTES = 1440;
// The last step comes again every `repeat` minutes until someone takes it: at most this many times.
const MAX_REPEATS = 12;
// What the queue picks up when it checks the sources: items waiting for up to a day. One that was already waiting longer
// than ESCALATE_MS when the ladder first saw it (the app was off, or escalations are new) is queued without paging anyone:
// a person takes it from the queue or escalates it now.
const FRESH_MS = 24 * 3_600_000;
const ESCALATE_MS = 2 * 3_600_000;
// Whether people are paged: Admin › Organisation › "Page people when something waits for them" (server/platform-config.js;
// by default HUMAN_LOOP_ALERTS, else on for the hosted app only). Off: the queue still lists what waits; nobody is paged.
const alertsOn = () => Boolean(config.organisation?.humanLoopAlerts);
const CASE_ID = /^HL-[0-9A-F]{6}$/;
const REF_IN_TEXT = /\[(HL-[0-9A-F]{6})\]/i;
const REF_IN_TEMPLATE = /\[\{\{\s*id\s*\}\}\]/;

export const KINDS = [
  { key: "email", label: "Emails that need a person", noun: "email", detail: "An email the agents could not take on by themselves" },
  { key: "approval", label: "Approvals waiting for a decision", noun: "approval", detail: "An AI agent's request, a plan from an email or a purchase waiting for its approver" },
  { key: "mission", label: "Missions that need a person", noun: "mission", detail: "A mission that stopped and waits for someone to retry, fix or cancel it" },
];
export const CHANNELS = [
  { key: "teams", label: "Microsoft Teams", detail: "A card in their chat with the app: Take it, and for an email, Let the agents handle it" },
  { key: "email", label: "Email", detail: "From the organisation's mailbox: a reply takes it" },
  { key: "sms", label: "SMS", detail: "A text with the link to take it" },
  { key: "whatsapp", label: "WhatsApp", detail: "A message with the link (WhatsApp delivers it inside its 24-hour window only)" },
  { key: "call", label: "Phone call", detail: "An AI agent rings their phone and asks them to take it" },
];
const KIND = Object.fromEntries(KINDS.map((k) => [k.key, k]));
const CHANNEL = Object.fromEntries(CHANNELS.map((c) => [c.key, c]));
export const ROLES = { owner: "First responder", backup: "Backup", manager: "Manager" };
const VIA = { teams: "in Microsoft Teams", app: "in the app", email: "by email", phone: "on the phone" };
const DEFAULT_SETTINGS = Object.freeze({ enabled: true, channels: { teams: true, email: true, sms: true, whatsapp: false, call: true } });
const DEFAULT_STEPS = Object.freeze([
  { after: 0, to: "owner", channels: ["teams", "email"] },
  { after: 10, to: "owner", channels: ["sms", "call"] },
  { after: 10, to: "backup", channels: ["teams", "email", "call"] },
  { after: 15, to: "manager", channels: ["teams", "email", "call"] },
]);
// Each edition's duty manager when nobody has chosen one (the backup is its hand-off contact).
const MANAGER = { telecom: "c_noc_manager", hospitality: "duty_manager" };
const OPEN = new Set(["waiting", "taken", "handing", "handed"]);

const newId = (prefix) => `${prefix}-${randomBytes(3).toString("hex").toUpperCase()}`;
const nowIso = () => new Date().toISOString();
const clip = (value, max) => String(value ?? "").replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
const lower = (value) => String(value ?? "").trim().toLowerCase();
const bad = (message, status = 400) => Object.assign(new Error(message), { status });
const minutesSince = (iso) => Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60_000));
const base = () => (config.publicHost ? `https://${config.publicHost}` : `http://localhost:${config.port}`);
const linkTo = (c) => `${base()}/?view=humanloop&section=${encodeURIComponent(`case:${c.id}`)}`;
const firstName = (name) => String(name ?? "").replace(/^(Eng\.|Dr\.|Mr\.|Mrs\.|Ms\.)\s+/i, "").split(" ")[0] || "there";
const agentOf = (key) => (AGENTS[key] ? key : "concierge");
const agentRef = (key) => (AGENTS[key] ? { key, name: AGENTS[key].name, title: AGENTS[key].title, department: AGENTS[key].department ?? "" } : null);
const edition = () => industry.active().id;
// A number on the screen: its country code and last four digits only.
const maskPhone = (n) => (n ? `${n.slice(0, 4)} •••• ${n.slice(-4)}` : null);

// ---------- the audit log ----------

const LOOP = { kind: "system", name: "Human in the loop" };
/** The mission an item is about (what ties its audit entries to the rest of the work), else the item itself. */
function correlationOf(c) {
  try {
    if (c.source?.type === "mission") return c.source.id;
    if (c.source?.type === "request") return agentAccess.get(c.source.id)?.missionId ?? c.id;
    if (c.source?.type === "inbound") return inbox.get(c.source.id)?.workflowId ?? c.id;
  } catch {
    // Its source is gone: the item's own ID ties its entries together.
  }
  return c.id;
}
/** A moment of an item's ladder in the audit log: whom it alerted and how, a reminder, an escalation, what came of it. */
function auditLoop(c, { action, outcome = "success", severity, actor = LOOP, target = null, detail = null, data = {} }) {
  auditLog.record({ category: "approval", action, outcome, severity, actor, target, detail: [`${c.id}: ${clip(c.title, 160)}`, detail].filter(Boolean).join(" · "), source: "human-loop", correlationId: correlationOf(c), data: { caseId: c.id, kind: c.kind, ...data } });
}

// ---------- people ----------

const userByEmail = (email) => {
  const e = lower(email);
  return e ? (directory.users.find((u) => u.accountEnabled !== false && [u.mail, u.userPrincipalName].some((x) => lower(x) === e)) ?? null) : null;
};
const nameWords = (name) => lower(name).replace(/^(eng\.|dr\.|mr\.|mrs\.|ms\.)\s+/, "").split(/[^\p{L}]+/u).filter(Boolean);
const sameName = (a, b) => {
  const [x, y] = [nameWords(a), nameWords(b)];
  const [short, long] = x.length <= y.length ? [x, y] : [y, x];
  return short.length > 0 && short.every((w) => long.includes(w));
};
// A colleague's own contact entry (where their phone is): one with their address and their name. An address alone proves
// nothing: a demo directory gives many contacts one shared mailbox.
const ownContact = (email, name) => {
  const e = lower(email);
  return e ? (Object.values(CONTACTS).find((c) => [c.realEmail, c.email].some((x) => lower(x) === e) && sameName(c.name, name)) ?? null) : null;
};

/**
 * A person the rules name ("user:<Entra object ID>" or "contact:<key>") and how each channel reaches them: Teams and the
 * app through their Microsoft Entra ID account (a contact whose address is a colleague's is that colleague), email, and
 * a phone for texts and calls (a colleague's comes from their contact entry, when they have one).
 */
export function personOf(ref) {
  const [kind, id] = String(ref ?? "").split(/:(.*)/s);
  if (kind === "user") {
    const u = directory.user(id) ?? directory.byUpn(id);
    if (!u || u.accountEnabled === false) return null;
    const email = u.mail || u.userPrincipalName || null;
    const linked = ownContact(email, u.displayName);
    return { ref: `user:${u.id}`, kind: "user", name: u.displayName, role: u.jobTitle ?? null, email, realEmail: email, phone: toE164(linked?.phone) || null, identity: { kind: "user", id: u.id, upn: u.userPrincipalName, name: u.displayName, user: u }, contactKey: linked?.key ?? null };
  }
  if (kind === "contact") {
    const c = CONTACTS[id];
    if (!c) return null;
    const email = c.realEmail || c.email || null;
    const u = userByEmail(c.realEmail || c.email);
    return { ref: `contact:${c.key}`, kind: "contact", name: c.name, role: c.role ?? null, email, realEmail: c.realEmail || (u ? u.mail || u.userPrincipalName : null), phone: toE164(c.phone) || null, identity: u ? { kind: "user", id: u.id, upn: u.userPrincipalName, name: u.displayName, user: u } : null, contactKey: c.key };
  }
  return null;
}

/**
 * Whether the rules may name this person here: a colleague in the directory, or one of the edition's contacts who is not a
 * client's (its own people, and a partner such as an outsourced NOC or a 24/7 contractor desk).
 */
function nameable(ref) {
  const p = personOf(ref);
  if (!p) return false;
  if (p.kind === "user") return true;
  return contactList().some((c) => c.key === p.contactKey && c.category !== "customer");
}

/** The designated approvers of an approval's kind (the people who may decide it), else the presenter. */
function approversOf(c) {
  const r = agentAccess.get(c.source.id);
  const route = approvers.route(r ? typeOfRequest(r) : "other", { requester: null });
  const people = route.people.map((p) => personOf(`user:${p.id}`)).filter(Boolean);
  if (people.length) return people;
  const presenter = access.presenter();
  const fallback = presenter.user ? personOf(`user:${presenter.user.id}`) : null;
  return fallback ? [fallback] : [];
}

/** The first responder when nobody has chosen: the presenter if they have the Teams app, else someone with the app who may act, else the presenter. */
function defaultOwnerRef() {
  const presenter = access.presenter();
  const withApp = teams.enabled ? teams.teamsPeople() : [];
  const isPresenter = (p) => (presenter.user && p.id === presenter.user.id) || (presenter.upn && lower(p.upn) === lower(presenter.upn));
  const pick = withApp.find(isPresenter) ?? withApp.find((p) => p.id && access.check({ kind: "user", id: p.id, upn: p.upn, name: p.name, user: directory.user(p.id) }, "missions.start").ok) ?? null;
  if (pick?.id && directory.user(pick.id)) return `user:${pick.id}`;
  return presenter.user ? `user:${presenter.user.id}` : null;
}

function defaultRule(kind) {
  const backup = industry.handoffContact()?.key ?? null;
  // An edition's people are installed under the designer's keys (as its hand-off contact is).
  const managerKey = MANAGER[edition()] ? industry.contactKey(MANAGER[edition()]) : null;
  const manager = managerKey && CONTACTS[managerKey] ? managerKey : null;
  return {
    enabled: true,
    people: { owner: kind === "approval" ? "approver" : defaultOwnerRef(), backup: backup ? `contact:${backup}` : null, manager: manager ? `contact:${manager}` : null },
    steps: DEFAULT_STEPS.map((s) => ({ ...s, channels: [...s.channels] })),
    repeat: 30,
    remind: 60,
  };
}

// ---------- the alerts' wording (Admin › Messages) ----------

const ALERT_VARS = {
  firstName: ["The first name of the person alerted", "Mariam"],
  name: ["Their full name", "Mariam Al-Sulaiti"],
  title: ["What waits for a person", "Email from Ali Al-Hajri: Fault on the MoI circuit"],
  kind: ["The kind of item: email, approval or mission", "email"],
  item: ["The item with its article (“an email”, “a mission”)", "an email"],
  id: ["The item's reference: a reply to an alert email is matched to the item by it", "HL-1A2B3C"],
  minutes: ["How many minutes it has waited", "7"],
  waited: ["How long it has waited, in words", "7 minutes"],
  taken: ["How many minutes ago they took it (reminders)", "65"],
  since: ["When it started waiting (the clock)", "14:05"],
  status: ["Where it stands: Waiting for a person, Taken by …, With the agents, Resolved", "Waiting for a person"],
  agent: ["The AI agent who raised it (“the agents” when it has gone)", "Layla"],
  organisation: ["The organisation's name", "Al Thuraya"],
  product: ["The product's name", "Al Thuraya AI Workforce"],
  link: ["The link that opens it in the app", "https://console.example/?view=humanloop&section=case%3AHL-1A2B3C"],
};

export const alertEmails = defineMessages({
  id: "messages.humanloop.email",
  title: "Human in the loop: alert emails",
  description: "The email that asks a person to take an item that waits for one (a reply takes it), and the reminder to whoever took it while it is still open. The item's details and its link follow the opening line.",
  fields: templates(ALERT_VARS, [
    { key: "subject", label: "Subject", help: "Keep [{{id}}] in it: a reply is matched to its item by it", required: true, max: 300, default: "[{{id}}] Needs a person: {{title}}" },
    { key: "heading", label: "Heading", required: true, max: 200, default: "Waiting for a person" },
    { key: "intro", label: "Opening line", help: "The first alert", required: true, default: "{{firstName}}, this has waited {{waited}} for a person. Can you take it?" },
    { key: "introAgain", label: "Opening line, later steps", help: "When it escalates, or the last step comes again", required: true, default: "{{firstName}}, this has waited {{waited}} for a person and nobody has taken it yet. Can you take it?" },
    { key: "actionTitle", label: "How to take it: title", max: 200, default: "To take it" },
    { key: "action", label: "How to take it", default: "Reply to this email (a word is enough), or open it in the app. The next step of the escalation stops as soon as someone takes it." },
    { key: "reminderSubject", label: "Reminder: subject", help: "To whoever took it, while it is still open. Keep [{{id}}] in it", required: true, max: 300, default: "[{{id}}] Still open: {{title}}" },
    { key: "reminderHeading", label: "Reminder: heading", required: true, max: 200, default: "Still open" },
    { key: "reminderIntro", label: "Reminder: opening line", required: true, default: "{{firstName}}, this is still open {{taken}} minutes after you took it." },
    { key: "reminderActionTitle", label: "Reminder: what to do, title", max: 200, default: "Close it when it is done" },
    { key: "reminderAction", label: "Reminder: what to do", default: "Open it in the app and mark it resolved, or hand it to the agents." },
  ]),
  validate: (values) =>
    [
      ["subject", "Subject"],
      ["reminderSubject", "Reminder: subject"],
    ]
      .filter(([key]) => !REF_IN_TEMPLATE.test(values[key]))
      .map(([, label]) => `${label}: keep [{{id}}] in it (a reply to the email is matched to its item by it)`),
});

export const alertTexts = defineMessages({
  id: "messages.humanloop.text",
  title: "Human in the loop: SMS and WhatsApp alerts",
  description: "The text a person's phone gets when an item waits for them (WhatsApp delivers it inside its 24-hour window only). Keep it short, with the link that takes it.",
  fields: templates(ALERT_VARS, [
    { key: "sms", label: "SMS", required: true, max: 480, default: "{{organisation}}: {{title}} has waited {{minutes}} min for a person ({{id}}). Take it: {{link}}" },
    { key: "whatsapp", label: "WhatsApp", required: true, max: 1000, default: "{{organisation}}: {{title}} has waited {{minutes}} min for a person ({{id}}). Take it: {{link}}" },
  ]),
});

export const alertCards = defineMessages({
  id: "messages.humanloop.teams",
  title: "Human in the loop: Teams alerts",
  description: "The card a person gets in their chat with the app, and what Teams shows when it arrives. The card adds the item's details and who was alerted; its buttons show as they apply.",
  fields: [
    ...templates(ALERT_VARS, [
      { key: "summary", label: "Notification", help: "What Teams shows in the activity feed and the chat list", required: true, max: 300, default: "Needs a person: {{title}}" },
      { key: "reminderSummary", label: "Notification, reminder", help: "To whoever took it, while it is still open", required: true, max: 300, default: "Still open: {{title}}" },
      { key: "updatedSummary", label: "Notification, card updated", help: "When the card changes: taken, with the agents, resolved", required: true, max: 300, default: "{{status}}: {{title}}" },
      { key: "kicker", label: "Card: above the title", required: true, max: 120, default: "Needs a person · {{kind}}" },
      { key: "subtitle", label: "Card: under the title", max: 200, default: "Waiting since {{since}} ({{minutes}} min) · {{id}}" },
      { key: "againNotice", label: "Card: notice, later steps", help: "When it escalates, or the last step comes again", max: 300, default: "Reminder: still waiting for a person after {{minutes}} minutes" },
      { key: "reminderNotice", label: "Card: notice, reminder", help: "To whoever took it, while it is still open", max: 300, default: "Still open {{taken}} minutes after you took it" },
      { key: "take", label: "Button: take it", required: true, max: 60, default: "I'll take it" },
      { key: "handOver", label: "Button: hand it to the agents", help: "For an email", required: true, max: 60, default: "Let {{agent}} handle it" },
      { key: "resolved", label: "Button: resolved", required: true, max: 60, default: "Resolved" },
      { key: "open", label: "Button: open in the app", required: true, max: 60, default: "Open in the app" },
      { key: "askAgents", label: "Note box, for an email", help: "Shown in the box under the facts, while it is empty", required: true, max: 120, default: "What should {{agent}} do? (optional)" },
      { key: "askNote", label: "Note box", required: true, max: 120, default: "A note for the team (optional)" },
      { key: "actionError", label: "When a button fails", required: true, max: 200, default: "Something went wrong: try again in a moment" },
    ]),
    ...templates({ id: ALERT_VARS.id, product: ALERT_VARS.product }, [
      { key: "footer", label: "Card: footer", help: "On every card, and on one that is no longer in the app", required: true, max: 300, default: "{{id}} · {{product}} · Human in the loop: whoever takes it stops the escalation; every step is audited" },
      { key: "goneKicker", label: "Card no longer in the app: above the title", required: true, max: 120, default: "Needs a person" },
      { key: "goneTitle", label: "Card no longer in the app: title", help: "When someone presses a button on a card whose item is gone", required: true, max: 200, default: "This item is no longer in the app" },
    ]),
  ],
});

export const alertCalls = defineMessages({
  id: "messages.humanloop.call",
  title: "Human in the loop: alert calls",
  description: "What the AI agent who rings a person sets out to do, and how the call goes: the agent speaks in its own words from these. It is also given the item's facts, and records whether they will take it.",
  fields: templates(ALERT_VARS, [
    { key: "goal", label: "The call's goal", required: true, max: 400, default: "get {{firstName}} to take {{item}} that has waited {{waited}} for a person: {{title}}" },
    {
      key: "script",
      label: "How the call goes",
      help: "One instruction a line, in order",
      required: true,
      max: 800,
      default: "Say who you are and that you are calling because something waits for a person: {{title}}. One short turn.\nGive the one or two facts that matter, then ask whether they can take it now.\nIf they can, ask when they will act and whether the agents should do anything meanwhile, and record that they will take it.\nIf they cannot, ask who should, and record that they cannot.",
    },
  ]),
});

function statusLabel(c) {
  if (c.status === "waiting") return "Waiting for a person";
  if (c.status === "taken") return `Taken by ${c.takenBy?.name ?? "a person"}`;
  if (c.status === "handing") return "Handing to the agents";
  if (c.status === "handed") return "With the agents";
  return "Resolved";
}

/** What an alert's wording may use (`max`: the title clipped to fit, as each message does). */
function alertVars(c, person, max = 0) {
  const waited = minutesSince(c.createdAt);
  const noun = KIND[c.kind]?.noun ?? c.kind;
  return {
    firstName: person ? firstName(person.name) : "",
    name: person?.name ?? "",
    title: max ? clip(c.title, max) : c.title,
    kind: noun,
    item: `${/^[aeiou]/i.test(noun) ? "an" : "a"} ${noun}`,
    id: c.id,
    minutes: waited,
    waited: `${waited} minute${waited === 1 ? "" : "s"}`,
    taken: minutesSince(c.takenAt ?? c.createdAt),
    since: c.clock,
    status: statusLabel(c),
    agent: AGENTS[c.agent]?.name ?? "the agents",
    organisation: config.hotel.brand || config.hotel.name,
    product: config.hotel.product,
    link: linkTo(c),
  };
}

/** The alert email (the mailer lays it out): its words, the item's details and the link to it. */
export function alertEmail(c, person, { level = 0, repeat = false, reminder = false } = {}) {
  const t = alertEmails.get();
  const vars = alertVars(c, person, 120);
  const agent = AGENTS[c.agent];
  const action = { title: line(reminder ? t.reminderActionTitle : t.actionTitle, vars), text: fill(reminder ? t.reminderAction : t.action, vars) };
  return {
    subject: line(reminder ? t.reminderSubject : t.subject, vars),
    heading: line(reminder ? t.reminderHeading : t.heading, vars),
    subheading: clip(c.title, 140),
    blocks: [
      ...paragraphs(reminder ? t.reminderIntro : level > 0 || repeat ? t.introAgain : t.intro, vars),
      { type: "facts", rows: [["What", c.title], ["Details", c.detail], ["Why a person", c.why], ["Raised by", agent ? `${agent.name}, ${agent.title}` : null], ["Waiting since", c.clock], ["Reference", c.id]] },
      (action.title || action.text) && { type: "callout", tone: "warn", ...action },
      { type: "paragraph", text: linkTo(c) },
    ].filter(Boolean),
  };
}

/** The SMS or WhatsApp alert ("sms" | "whatsapp"). */
export function alertText(c, person, channel = "sms") {
  const t = alertTexts.get();
  return fill(channel === "whatsapp" ? t.whatsapp : t.sms, alertVars(c, person, 110));
}

/** The Teams alert's notification and the notice on its card (null for the first alert). */
export function alertTeams(c, person, { level = 0, repeat = false, reminder = false } = {}) {
  const t = alertCards.get();
  const vars = alertVars(c, person);
  return { summary: line(reminder ? t.reminderSummary : t.summary, vars), notice: line(reminder ? t.reminderNotice : level > 0 || repeat ? t.againNotice : "", vars) || null };
}

// ---------- the escalation call: an AI agent rings the person ----------

/** A one-call mission: the agent tells the person what waits and asks them to take it; their answer comes back to the case. */
export function callScenario(c, person, agentKey) {
  const agent = AGENTS[agentKey];
  const t = alertCalls.get();
  const vars = alertVars(c, person);
  const tried = [...new Set(c.attempts.filter((a) => a.ok).map((a) => `${a.person.name} (${CHANNEL[a.channel]?.label ?? a.channel})`))].join(", ");
  return checkScenario(
    {
      name: clip(`Escalation · ${c.title}`, 80),
      description: `Human in the loop: ${agent.name} calls ${person.name} because ${c.id} waits for a person.`,
      leadAgent: agentKey,
      trigger: { type: "manual" },
      subject: { type: "none" },
      industry: edition() === "hospitality" ? null : edition(),
      steps: [
        {
          id: "s1",
          type: "call",
          agent: agentKey,
          contact: person.contactKey,
          title: `${agent.name} calls ${person.name} to take ${c.id}`,
          goal: fill(t.goal, vars),
          facts: [`What: ${c.title}`, c.detail && `Details: ${c.detail}`, c.why && `Why it needs a person: ${c.why}`, tried && `Already alerted: ${tried}, with no answer yet.`, `Reference: ${c.id}`].filter(Boolean).join("\n"),
          script: fill(t.script, vars),
          outcomes: [
            { label: "They will take it", next: "s2" },
            { label: "They cannot take it", next: "s3" },
          ],
          capture: ["When they will act", "What the agents should do"],
          noAnswer: "s4",
        },
        { id: "s2", type: "end", status: "completed", summary: `${person.name} will take ${c.id}` },
        { id: "s3", type: "end", status: "completed", summary: `${person.name} cannot take ${c.id}` },
        { id: "s4", type: "end", status: "completed", summary: `${person.name} did not answer` },
      ],
    },
    "SC-000000",
  ).scenario;
}

// ---------- the engine ----------

class HumanLoop extends EventEmitter {
  #data = { version: 1, settings: structuredClone(DEFAULT_SETTINGS), rules: {}, cases: [] };
  #write = writeQueue(FILE, "human loop");
  #timer = null;
  #soon = null;
  #ticking = false;
  #started = false;

  async load() {
    const saved = await readJson(FILE);
    if (saved?.version === 1) {
      this.#data = { version: 1, settings: { ...structuredClone(DEFAULT_SETTINGS), ...saved.settings, channels: { ...DEFAULT_SETTINGS.channels, ...saved.settings?.channels } }, rules: saved.rules ?? {}, cases: Array.isArray(saved.cases) ? saved.cases : [] };
      // Work a restart interrupted: a hand-over in progress is with the person again.
      for (const c of this.#data.cases.filter((x) => x.status === "handing")) Object.assign(c, { status: "taken" });
    }
  }

  #changed() {
    this.#data.cases = this.#data.cases.slice(0, MAX_CASES);
    this.#write(JSON.stringify(this.#data, null, 1));
    this.emit("change");
  }

  /** Follows the sources, answers Teams' buttons and alert replies, and climbs the ladders every 15 seconds. */
  start() {
    if (this.#started) return;
    this.#started = true;
    const warn = (what) => (error) => console.error(`[human loop] ${what}:`, error.message);
    inbox.on("message", (m) => this.#fromEmail(m).catch(warn("email")));
    agentAccess.on("request", (r) => this.#fromRequest(r).catch(warn("approval")));
    agentAccess.on("decided", (r) => this.#settleSource("request", r.id).catch(warn("approval decided")));
    agentAccess.on("expired", (r) => this.#settleSource("request", r.id).catch(warn("approval expired")));
    workflows.on("workflow", (w) => this.#fromMission(w).catch(warn("mission")));
    teams.useHumanLoop(this);
    inbox.useHumanLoop(this);
    this.#timer = setInterval(() => this.#tick().catch(warn("tick")), TICK_MS);
    this.#timer.unref?.();
    setTimeout(() => this.#tick().catch(warn("startup")), 8_000).unref?.();
  }

  #kick() {
    clearTimeout(this.#soon);
    this.#soon = setTimeout(() => this.#tick().catch((error) => console.error("[human loop] tick:", error.message)), 1_000);
    this.#soon.unref?.();
  }

  // ---- rules ----

  /** The rule for a kind in the active edition: what an administrator saved, over the edition's defaults. */
  rule(kind) {
    const d = defaultRule(kind);
    const saved = this.#data.rules[edition()]?.[kind];
    if (!saved) return { ...d, custom: false };
    return { ...d, ...saved, people: { ...d.people, ...saved.people }, custom: true };
  }

  /** Whether the ladder for a kind sends Teams cards (Teams' own broadcast alert for it then stays quiet). */
  covers(kind) {
    const r = this.rule(kind);
    return this.#data.settings.enabled && this.#data.settings.channels.teams && r.enabled && r.steps.some((s) => s.channels.includes("teams"));
  }

  async updateSettings(identity, input = {}) {
    const next = structuredClone(this.#data.settings);
    if (input.enabled !== undefined) {
      if (typeof input.enabled !== "boolean") throw bad("Escalations: on or off");
      next.enabled = input.enabled;
    }
    if (input.channels !== undefined) {
      if (!input.channels || typeof input.channels !== "object") throw bad("Channels: say which are on");
      for (const [key, on] of Object.entries(input.channels)) {
        if (!CHANNEL[key]) throw bad(`Unknown channel ${clip(key, 20)}`);
        if (typeof on !== "boolean") throw bad(`${CHANNEL[key].label}: on or off`);
        next.channels[key] = on;
      }
    }
    const changes = [next.enabled !== this.#data.settings.enabled && `escalations ${next.enabled ? "on" : "off"}`, ...CHANNELS.filter((ch) => next.channels[ch.key] !== this.#data.settings.channels[ch.key]).map((ch) => `${ch.label} ${next.channels[ch.key] ? "on" : "off"}`)].filter(Boolean);
    this.#data.settings = next;
    this.#changed();
    if (changes.length) access.audit(identity, { category: "settings", action: "Changed the Human in the loop channels", target: "Human in the loop", detail: changes.join(" · ") });
    this.#kick();
    return this.view();
  }

  #checkRule(kind, input) {
    const errors = [];
    const current = this.rule(kind);
    const enabled = input.enabled === undefined ? current.enabled : input.enabled;
    if (typeof enabled !== "boolean") errors.push("On or off");
    const people = { ...current.people };
    for (const role of Object.keys(ROLES)) {
      if (input.people?.[role] === undefined) continue;
      const ref = input.people[role];
      if (ref === null || ref === "") people[role] = null;
      else if (ref === "approver" && kind === "approval" && role === "owner") people[role] = "approver";
      else if (typeof ref === "string" && nameable(ref)) people[role] = personOf(ref).ref;
      else errors.push(`${ROLES[role]}: choose a colleague from the directory or one of the organisation's own people`);
    }
    const steps = [];
    const raw = input.steps === undefined ? current.steps : input.steps;
    if (!Array.isArray(raw) || !raw.length) errors.push("Add at least one step");
    else if (raw.length > MAX_STEPS) errors.push(`At most ${MAX_STEPS} steps`);
    else
      raw.forEach((s, i) => {
        const after = Number(s?.after);
        const to = String(s?.to ?? "");
        const channels = [...new Set(Array.isArray(s?.channels) ? s.channels.map(String) : [])];
        if (!Number.isInteger(after) || after < 0 || after > MAX_MINUTES) errors.push(`Step ${i + 1}: the wait is a whole number of minutes from 0 to ${MAX_MINUTES}`);
        if (!ROLES[to]) errors.push(`Step ${i + 1}: who it alerts (first responder, backup or manager)`);
        else if (!people[to]) errors.push(`Step ${i + 1}: choose the ${ROLES[to].toLowerCase()} first`);
        if (!channels.length || channels.some((ch) => !CHANNEL[ch])) errors.push(`Step ${i + 1}: choose at least one channel`);
        steps.push({ after: Number.isInteger(after) ? after : 0, to, channels: channels.filter((ch) => CHANNEL[ch]) });
      });
    const minutes = (value, fallback, label) => {
      const v = value === undefined ? fallback : Number(value);
      if (!Number.isInteger(v) || v < 0 || v > MAX_MINUTES) errors.push(`${label}: a whole number of minutes from 0 (off) to ${MAX_MINUTES}`);
      return Number.isInteger(v) ? v : fallback;
    };
    const repeat = minutes(input.repeat, current.repeat, "Repeat the last step");
    const remind = minutes(input.remind, current.remind, "Remind whoever took it");
    if (errors.length) throw Object.assign(bad(errors.join(" · ")), { errors });
    return { enabled, people, steps, repeat, remind };
  }

  async updateRule(identity, kind, input = {}) {
    if (!KIND[kind]) throw bad("Unknown kind", 404);
    const rule = this.#checkRule(kind, input);
    (this.#data.rules[edition()] ??= {})[kind] = { ...rule, updatedAt: nowIso(), updatedBy: identity.name };
    this.#changed();
    const ladder = rule.steps.map((s, i) => `${i ? `+${s.after} min` : s.after ? `after ${s.after} min` : "at once"}: ${ROLES[s.to]} by ${s.channels.map((ch) => CHANNEL[ch].label).join(", ")}`).join("; ");
    access.audit(identity, { category: "settings", action: `Changed the escalation rule: ${KIND[kind].label}`, target: "Human in the loop", detail: `${rule.enabled ? "On" : "Off"} · ${ladder}${rule.repeat ? ` · repeats every ${rule.repeat} min` : ""}` });
    this.#kick();
    return this.view();
  }

  async resetRule(identity, kind) {
    if (!KIND[kind]) throw bad("Unknown kind", 404);
    if (this.#data.rules[edition()]) delete this.#data.rules[edition()][kind];
    this.#changed();
    access.audit(identity, { category: "settings", action: `Reset the escalation rule: ${KIND[kind].label}`, target: "Human in the loop", detail: "Back to the edition's defaults" });
    return this.view();
  }

  /**
   * The number escalations text and ring for someone the rules may name: a contact's own phone, or a colleague's own
   * contact entry (created with their name and work address when they have none). Designer › Contacts shows it, and the
   * agents use it whenever they call that person.
   */
  async setPhone(identity, ref, phone) {
    const number = toE164(phone);
    if (!number) throw bad("Give the number in international format, for example +97455512345");
    const p = personOf(ref);
    if (!p || !nameable(ref)) throw bad("Choose someone the escalation rules may name", 404);
    const row = p.contactKey ? designer.view().contacts.find((x) => x.key === p.contactKey) : null;
    const u = p.identity?.user;
    if (!row && (p.kind !== "user" || !u)) throw bad(`${p.name}'s number is changed in Designer › Contacts`, 409);
    const saved = row
      ? await designer.saveContact(row.key, { ...row, phone: number })
      : await designer.saveContact(null, { name: u.displayName, role: u.jobTitle || "Colleague", department: u.department || "", organisation: config.hotel.name, email: u.mail || u.userPrincipalName, phone: number, answer: "phone", persona: `${u.displayName}, a colleague at ${config.hotel.name}. The AI agents call them when work waits for a person.` });
    access.audit(identity, { category: "settings", action: "Set an escalation phone number", target: p.name, detail: `${maskPhone(number)} · Designer › Contacts (${saved.key})` });
    this.#changed();
    return this.view();
  }

  // ---- the sources: what waits for a person ----

  #caseFor(type, id) {
    return this.#data.cases.find((c) => c.source.type === type && c.source.id === id && OPEN.has(c.status)) ?? null;
  }

  /** An email waits for a person, unless it waits for an approval (the approval's own ladder covers it) or reads as unrelated. */
  #emailWaits(m) {
    if (!m || m.status !== "needs_person" || m.route === "human-loop") return false;
    if (m.triage?.intent === "other" && !m.desk) return false;
    const request = m.desk?.decision === "waiting" && m.desk.requestId ? agentAccess.get(m.desk.requestId) : null;
    return request?.status !== "pending";
  }

  async #fromEmail(m) {
    const open = this.#caseFor("inbound", m.id);
    if (this.#emailWaits(m)) {
      if (open?.status === "handed") return this.#again(open, `The work stopped: ${clip(m.statusText, 160)}`);
      if (!open) this.#openEmail(m);
      return;
    }
    if (!open) return;
    if (["mission_started", "mission_updated"].includes(m.status) && ["waiting", "taken"].includes(open.status)) {
      Object.assign(open, { status: "handed", nextAt: null, handed: open.handed ?? { by: null, at: nowIso(), text: clip(m.statusText, 200), missionIds: m.missionIds ?? [m.startedMissionId].filter(Boolean) } });
      this.#note(open, "handed", `With the agents: ${clip(m.statusText, 160)}`);
      this.#changed();
      this.#refreshCards(open);
      return;
    }
    if (m.status !== "needs_person" && m.status !== "processing" && !["mission_started", "mission_updated"].includes(m.status)) this.#resolve(open, clip(m.statusText, 200) || "Resolved");
  }

  #openEmail(m, options = {}) {
    const who = m.actingAs?.name ?? m.from?.name ?? m.from?.address ?? "an unknown sender";
    const subject = clip(m.subject, 90) || "(no subject)";
    return this.#open("email", { type: "inbound", id: m.id, at: m.receivedAt }, {
      title: `Email from ${who}: ${subject}`,
      detail: clip(m.triage?.summary ?? m.statusText, 300),
      why: clip(m.statusText, 240),
      agent: agentOf(m.agent),
      party: who,
      canHandOver: true,
    }, options);
  }

  async #fromRequest(r) {
    if (!r || r.status !== "pending" || r.practice || this.#mine(r)) return;
    if (this.#caseFor("request", r.id)) return;
    this.#openRequest(r);
  }

  /** A request raised by one of the ladder's own call missions never starts another ladder. */
  #mine(r) {
    return Boolean(r.missionId && workflows.get(r.missionId)?.data?.humanLoop);
  }

  #openRequest(r, options = {}) {
    return this.#open("approval", { type: "request", id: r.id, at: r.at }, {
      title: `${r.opLabel}: ${clip(r.what, 140)}`,
      detail: clip(r.detail, 300),
      why: `${r.agentName} asks a person to decide${r.amount ? ` (QAR ${Math.round(r.amount).toLocaleString("en-US")})` : ""}`,
      agent: agentOf(r.agent),
      party: null,
      canHandOver: false,
      amount: r.amount ?? null,
      approvalType: typeOfRequest(r),
    }, options);
  }

  async #fromMission(w) {
    if (!w) return;
    if (w.data?.humanLoop) return this.#callResult(w);
    const open = this.#caseFor("mission", w.id);
    if (w.status === "needs_attention" && !w.data?.autopilot) {
      if (!open) this.#openMission(w);
      return;
    }
    if (open) this.#resolve(open, `The mission moved on: ${clip(w.statusText, 160)}`);
  }

  #openMission(w, options = {}) {
    return this.#open("mission", { type: "mission", id: w.id, at: w.updatedAt ?? w.createdAt }, {
      title: `${w.id}: ${clip(w.title, 120)}`,
      detail: clip(w.statusText, 300),
      why: "The mission stopped and needs someone to retry, fix or cancel it",
      agent: agentOf(w.lead),
      party: w.guestName ?? null,
      canHandOver: false,
    }, options);
  }

  /** Whether the source still waits: the email, the request or the mission as it is now. */
  #stillWaits(c) {
    if (c.source.type === "inbound") return this.#emailWaits(inbox.get(c.source.id));
    if (c.source.type === "request") return agentAccess.get(c.source.id)?.status === "pending";
    if (c.source.type === "mission") return workflows.get(c.source.id)?.status === "needs_attention";
    return false;
  }

  async #settleSource(type, id) {
    const c = this.#caseFor(type, id);
    if (!c || this.#stillWaits(c)) return;
    const r = type === "request" ? agentAccess.get(id) : null;
    this.#resolve(c, r ? `${r.status === "approved" ? "Approved" : r.status === "declined" ? "Declined" : "No longer waiting"}${r.decidedBy ? ` by ${r.decidedBy}` : ""}${r.via ? ` ${VIA[r.via] ?? r.via}` : ""}` : "No longer waiting");
  }

  #open(kind, source, fields, { fromSync = false } = {}) {
    if (this.#caseFor(source.type, source.id)) return null;
    const rule = this.rule(kind);
    const stale = fromSync && Date.now() - Date.parse(source.at ?? nowIso()) > ESCALATE_MS;
    const c = {
      id: newId("HL"),
      kind,
      source: { type: source.type, id: source.id },
      ...fields,
      edition: edition(),
      waitingSince: source.at ?? nowIso(),
      createdAt: nowIso(),
      clock: hotelClock.hhmm(),
      status: "waiting",
      level: 0,
      repeats: 0,
      nextAt: stale ? null : new Date(Date.now() + (rule.steps[0]?.after ?? 0) * 60_000).toISOString(),
      attempts: [],
      timeline: [],
      teams: [],
      takenBy: null,
      handed: null,
      stale,
    };
    this.#note(c, "opened", `Waiting for a person: ${fields.why}`);
    if (stale) this.#note(c, "queued", "It was already waiting before the ladder saw it: queued without paging anyone. Take it, or escalate it now");
    console.log(`[human loop] ${c.id} ${kind} ${source.id} waits for a person${stale ? " (already waiting: queued, nobody paged)" : ""}`);
    this.#data.cases.unshift(c);
    this.#changed();
    this.emit("case", { type: "opened", case: c });
    this.#kick();
    return c;
  }

  /** Back in the queue (the agents' work stopped): the ladder starts again. */
  #again(c, text) {
    const rule = this.rule(c.kind);
    Object.assign(c, { status: "waiting", level: 0, repeats: 0, nextAt: new Date(Date.now() + (rule.steps[0]?.after ?? 0) * 60_000).toISOString(), takenBy: null, takenAt: null, takenVia: null, remindedAt: null });
    this.#note(c, "reopened", text);
    this.#changed();
    this.#refreshCards(c);
    this.#kick();
  }

  #resolve(c, text, by = null) {
    if (!OPEN.has(c.status)) return;
    Object.assign(c, { status: "resolved", resolvedAt: nowIso(), resolvedClock: hotelClock.hhmm(), resolution: clip(text, 240), resolvedBy: by, nextAt: null });
    this.#note(c, "resolved", clip(text, 240));
    this.#changed();
    this.emit("case", { type: "resolved", case: c });
    this.#refreshCards(c);
  }

  #note(c, type, text, extra = {}) {
    c.timeline.push({ at: nowIso(), clock: hotelClock.hhmm(), type, text: clip(text, 300), ...extra });
    if (c.timeline.length > 60) c.timeline = c.timeline.slice(-60);
  }

  /** Every source checked again: items whose events were missed get a case, and cases whose source moved on close. */
  #sync() {
    const fresh = (iso) => Date.now() - Date.parse(iso) < FRESH_MS;
    for (const m of inbox.list()) if (this.#emailWaits(m) && fresh(m.receivedAt) && !this.#caseFor("inbound", m.id) && !this.#closedFor("inbound", m.id)) this.#openEmail(m, { fromSync: true });
    for (const r of agentAccess.pending()) if (!r.practice && !this.#mine(r) && fresh(r.at) && !this.#caseFor("request", r.id) && !this.#closedFor("request", r.id)) this.#openRequest(r, { fromSync: true });
    for (const w of workflows.list()) if (w.status === "needs_attention" && !w.data?.autopilot && !w.data?.humanLoop && fresh(w.updatedAt ?? w.createdAt) && !this.#caseFor("mission", w.id) && !this.#closedFor("mission", w.id)) this.#openMission(w, { fromSync: true });
    for (const c of this.#data.cases.filter((x) => OPEN.has(x.status) && x.status !== "handing" && x.edition === edition())) {
      if (c.status === "handed" && c.source.type === "inbound") {
        const m = inbox.get(c.source.id);
        if (m && !["needs_person", "mission_started", "mission_updated", "processing"].includes(m.status)) this.#resolve(c, clip(m.statusText, 200) || "Resolved");
        else if (!m) this.#resolve(c, "No longer in the inbox");
        continue;
      }
      if (c.status !== "handed" && !this.#stillWaits(c)) {
        const m = c.source.type === "inbound" ? inbox.get(c.source.id) : null;
        if (m && ["mission_started", "mission_updated"].includes(m.status)) continue;
        this.#resolve(c, m ? clip(m.statusText, 200) || "Resolved" : "No longer waiting");
      }
    }
  }

  /** A case for this source that was resolved in the last day: the same item is not opened twice for one wait. */
  #closedFor(type, id) {
    return this.#data.cases.some((c) => c.source.type === type && c.source.id === id && c.status === "resolved" && Date.now() - Date.parse(c.resolvedAt ?? c.createdAt) < FRESH_MS);
  }

  // ---- climbing the ladder ----

  async #tick() {
    if (this.#ticking) return;
    this.#ticking = true;
    try {
      this.#sync();
      const now = Date.now();
      for (const c of this.#data.cases.filter((x) => x.edition === edition())) {
        if (c.status === "waiting" && c.nextAt && Date.parse(c.nextAt) <= now) await this.#step(c);
        else if (c.status === "taken") await this.#remind(c);
      }
    } finally {
      this.#ticking = false;
    }
  }

  /** The case's next step: each channel to the person (or people) it names; then when the next one is due. */
  async #step(c) {
    const s = this.#data.settings;
    const rule = this.rule(c.kind);
    if (!s.enabled || !rule.enabled || !rule.steps.length) return;
    const last = rule.steps.length - 1;
    const index = Math.min(c.level, last);
    const step = rule.steps[index];
    const repeat = c.level > last;
    const people = this.#peopleFor(c, step.to, rule);
    const channels = step.channels.filter((ch) => s.channels[ch]);
    if (!people.length) this.#unreached(c, this.#attempt(c, { level: index, role: step.to, person: { ref: null, name: ROLES[step.to], role: null }, channel: null, ok: false, detail: `No ${ROLES[step.to].toLowerCase()} is set in the rule` }));
    else if (!channels.length) this.#unreached(c, this.#attempt(c, { level: index, role: step.to, person: { ref: people[0].ref, name: people[0].name, role: people[0].role }, channel: null, ok: false, detail: `Every channel of this step is switched off (${step.channels.map((ch) => CHANNEL[ch].label).join(", ")})` }));
    for (const person of people) for (const channel of channels) await this.#alert(c, { level: index, role: step.to, person, channel, repeat });
    // A person may have taken it while the alerts went out.
    if (c.status !== "waiting") return this.#changed();
    c.level += 1;
    if (c.level <= last) c.nextAt = new Date(Date.now() + rule.steps[c.level].after * 60_000).toISOString();
    else if (rule.repeat > 0 && c.repeats < MAX_REPEATS) {
      c.level = last + 1;
      c.repeats += repeat ? 1 : 0;
      c.nextAt = new Date(Date.now() + rule.repeat * 60_000).toISOString();
    } else {
      c.nextAt = null;
      this.#note(c, "exhausted", "Every step of the ladder was tried: it stays at the top of the queue until someone takes it");
      auditLoop(c, { action: "Tried every step of the escalation ladder", outcome: "failure", severity: "medium", detail: "Nobody took it: it stays at the top of the queue until someone does" });
    }
    this.#changed();
  }

  #peopleFor(c, role, rule) {
    const ref = rule.people[role];
    if (ref === "approver") return c.kind === "approval" ? approversOf(c) : [];
    const p = personOf(ref);
    return p ? [p] : [];
  }

  #attempt(c, fields) {
    const a = { id: newId("AL"), at: nowIso(), clock: hotelClock.hhmm(), detail: null, ref: null, ...fields };
    c.attempts.push(a);
    if (c.attempts.length > 80) c.attempts = c.attempts.slice(-80);
    return a;
  }

  /** A step that could reach nobody (no person set, or every channel off), in the audit log. */
  #unreached(c, a) {
    auditLoop(c, { action: `Could not alert the ${String(ROLES[a.role] ?? "person").toLowerCase()}`, outcome: "failure", severity: "medium", target: a.person?.name ?? null, detail: `step ${a.level + 1} · ${a.detail}`, data: { level: a.level, role: a.role } });
  }

  /** An alert, a reminder or an escalation to one person on one channel, in the audit log. */
  #audited(c, a, { level, role, person, channel, repeat, reminder }) {
    const how = CHANNEL[channel]?.label ?? channel;
    const escalated = !reminder && (role === "backup" || role === "manager");
    const action = reminder ? `Reminded ${person.name} by ${how}` : escalated ? `Escalated to ${person.name} (${ROLES[role].toLowerCase()}) by ${how}` : `Alerted ${person.name} by ${how}`;
    const outcome = a.ok ? "success" : a.pending ? "info" : /paging people is off/.test(a.detail ?? "") ? "info" : "failure";
    auditLoop(c, { action, outcome, severity: outcome === "failure" && escalated ? "medium" : undefined, target: person.name, detail: [reminder ? "a reminder: still open after they took it" : `step ${level + 1}${repeat ? ", repeated" : ""}`, a.detail].filter(Boolean).join(" · "), data: { level, role, channel, person: person.name, ok: a.ok ?? null, ref: a.ref ?? null } });
  }

  async #alert(c, { level, role, person, channel, repeat = false, reminder = false }) {
    const a = this.#attempt(c, { level, role, person: { ref: person.ref, name: person.name, role: person.role }, channel, ok: false, reminder });
    if (!alertsOn()) {
      a.detail = "Not sent: paging people is off (Admin › Organisation › Notifications and the mailbox)";
      this.#audited(c, a, { level, role, person, channel, repeat, reminder });
      this.#changed();
      return a;
    }
    try {
      Object.assign(a, await this.#send(channel, c, person, { level, repeat, reminder }));
    } catch (error) {
      a.detail = clip(error.message, 200);
    }
    console.log(`[human loop] ${c.id} ${CHANNEL[channel]?.label ?? channel} to ${person.name}: ${a.ok ? "sent" : "not sent"}${a.detail ? ` (${clip(a.detail, 120)})` : ""}`);
    this.#audited(c, a, { level, role, person, channel, repeat, reminder });
    this.#changed();
    return a;
  }

  #send(channel, c, person, options) {
    if (channel === "teams") return this.#teams(c, person, options);
    if (channel === "email") return this.#email(c, person, options);
    if (channel === "sms") return this.#text(sms, c, person, options);
    if (channel === "whatsapp") return this.#text(whatsapp, c, person, options);
    if (channel === "call") return this.#call(c, person);
    return { ok: false, detail: "Unknown channel" };
  }

  async #teams(c, person, { level, repeat, reminder }) {
    if (!teams.enabled) return { ok: false, detail: "Microsoft Teams is not set up (Admin › Microsoft Teams)" };
    if (!person.identity) return { ok: false, detail: `${person.name} has no Microsoft Entra ID account, so Teams cannot reach them` };
    if (c.kind === "approval") {
      const r = await teams.offerApprovalTo(c.source.id, person.identity, { reminder: level > 0 || repeat || reminder });
      return r.ok ? { ok: true, detail: r.already ? "Already has the approval card" : level > 0 || repeat || reminder ? "The approval card again, as a reminder" : "The approval card" } : { ok: false, detail: r.reason };
    }
    const { summary, notice } = alertTeams(c, person, { level, repeat, reminder });
    const ctx = teams.cardContext();
    const content = escalationCard(ctx, this.cardModel(c, ctx), { canAct: true, notice });
    const r = await teams.sendCardTo(person.identity, content, summary);
    if (!r.ok) return { ok: false, detail: r.reason };
    c.teams.push(r.copy);
    return { ok: true, detail: reminder ? "A reminder card" : c.canHandOver ? "A card with Take it and Let the agents handle it" : "A card with Take it", ref: r.copy.activityId };
  }

  async #email(c, person, options) {
    if (!mailer.ready) return { ok: false, detail: "No sending mailbox is set up" };
    const to = { key: person.contactKey ?? null, name: person.name, role: person.role, email: person.email, realEmail: person.realEmail };
    const e = await mailer.send({ agentKey: c.agent, to, kind: "escalation", ...alertEmail(c, person, options) });
    const ok = ["sent", "queued"].includes(e?.status);
    return { ok, detail: ok ? `Emailed ${e.deliveredTo}${e.status === "queued" ? " (in the outbox)" : ""}` : (e?.reason ?? `Not sent (${e?.status ?? "no record"})`), ref: e?.id ?? null, address: e?.deliveredTo ?? null };
  }

  async #text(channel, c, person) {
    if (!person.phone) return { ok: false, detail: `No mobile number for ${person.name}` };
    const text = alertText(c, person, channel === whatsapp ? "whatsapp" : "sms");
    const m = await channel.send({ to: person.phone, text, kind: "alert", agentKey: c.agent, name: person.name, role: person.role });
    const ok = ["sent", "delivered", "queued"].includes(m?.status);
    return { ok, detail: ok ? `Sent to ${person.phone}` : (m?.reason ?? `Not sent (${m?.status ?? "no record"})`), ref: m?.id ?? null };
  }

  /** The AI agent rings the person's own phone (never an AI stand-in): their answer comes back with the mission. */
  async #call(c, person) {
    const agentKey = c.agent;
    if (!person.contactKey || !person.phone) return { ok: false, detail: `No phone number for ${person.name}` };
    if (!config.hosted) return { ok: false, detail: "Phone calls need the app's public address and Communication Services (Admin › Communications)" };
    if (!config.acs.callerId) return { ok: false, detail: "The organisation has no phone number for calls yet" };
    const verdict = agentAccess.decide(agentKey, "call.outbound");
    if (verdict.mode !== "allow") return { ok: false, detail: `${AGENTS[agentKey]?.name ?? "The agent"} may not place calls on its own (Access management › AI agents)` };
    const scenario = callScenario(c, person, agentKey);
    const attemptId = c.attempts.at(-1)?.id ?? null;
    const w = await workflows.start("custom", { scenario, guest: null, trigger: "escalation", humanLoop: { caseId: c.id, attemptId, accept: scenario.steps[0].outcomes[0].key } });
    return { ok: null, detail: `${AGENTS[agentKey]?.name ?? "The agent"} is calling ${person.phone} (${w.id})`, ref: w.id, pending: true };
  }

  /** A ladder call ended: "they will take it" takes it; anything else leaves the ladder climbing. */
  async #callResult(w) {
    const { caseId, attemptId, accept } = w.data.humanLoop;
    const c = this.#data.cases.find((x) => x.id === caseId);
    const a = c?.attempts.find((x) => x.id === attemptId);
    if (!c || !a || !a.pending) return;
    const entry = (w.data.log ?? []).find((e) => e.type === "call");
    if (!entry && !["completed", "cancelled", "failed", "needs_attention"].includes(w.status)) return;
    const answers = entry?.answers ?? {};
    const said = Object.entries(answers).map(([k, v]) => `${k}: ${v}`).join(" · ");
    const taken = entry?.outcome === accept;
    Object.assign(a, { pending: false, ok: taken, detail: taken ? `${a.person.name} will take it${said ? ` · ${said}` : ""}` : entry?.outcome ? `${a.person.name} cannot take it${said ? ` · ${said}` : ""}` : `${a.person.name} did not answer` });
    // What they said on the call stays with the item; the audit log keeps only how it ended.
    auditLoop(c, { action: taken ? `${a.person.name} will take it (escalation call)` : `Escalation call to ${a.person.name}: ${entry?.outcome ? "they cannot take it" : "no answer"}`, outcome: taken ? "success" : "failure", target: a.person.name, detail: `the call ${w.id}`, data: { missionId: w.id, attemptId: a.id } });
    if (taken && ["waiting", "taken"].includes(c.status) && !c.takenBy) this.#take(c, { name: a.person.name, ref: a.person.ref }, { via: "phone", note: answers["What the agents should do"] ?? answers["When they will act"] ?? null });
    else this.#changed();
  }

  async #remind(c) {
    const rule = this.rule(c.kind);
    if (!rule.remind || c.remindedAt || !c.takenAt || Date.now() - Date.parse(c.takenAt) < rule.remind * 60_000) return;
    c.remindedAt = nowIso();
    const by = c.takenBy?.ref ? personOf(c.takenBy.ref) : c.takenBy?.id ? personOf(`user:${c.takenBy.id}`) : null;
    if (!by) return this.#changed();
    this.#note(c, "reminded", `Reminded ${by.name}: still open ${rule.remind} minutes after they took it`);
    for (const channel of ["teams", "email"].filter((ch) => this.#data.settings.channels[ch])) await this.#alert(c, { level: -1, role: "taken", person: by, channel, reminder: true });
    this.#changed();
  }

  // ---- people act on it ----

  #case(id) {
    return CASE_ID.test(String(id ?? "")) ? (this.#data.cases.find((c) => c.id === id) ?? null) : null;
  }

  /**
   * A person acts on a case: "take" (it is theirs; the ladder stops), "agents" (an email: the agents plan and run it as
   * them), "done" (it was dealt with) or "escalate" (the next step now). From the app, Teams or a reply.
   */
  async act(id, action, identity, { via = "app", note = "" } = {}) {
    const c = this.#case(id);
    if (!c) throw bad("No such item", 404);
    const need = { take: "view.operations", done: "view.operations", agents: "missions.start", escalate: "missions.start" }[action];
    if (!need) throw bad("Unknown action");
    const allowed = access.check(identity, need);
    if (!allowed.ok) throw Object.assign(bad(allowed.message, 403), { denied: true });
    if (c.status === "resolved") throw bad(`Already resolved: ${c.resolution ?? ""}`.trim(), 409);
    const by = { name: identity.name, id: identity.id ?? null, upn: identity.upn ?? null, ref: identity.user?.id ? `user:${identity.user.id}` : identity.id && directory.user(identity.id) ? `user:${identity.id}` : null };
    if (action === "take") {
      if (c.status === "handing") throw bad("It is being handed to the agents right now", 409);
      if (c.takenBy && !this.#same(c.takenBy, by)) throw bad(`${c.takenBy.name} already took it`, 409);
      if (!c.takenBy) this.#take(c, by, { via, note }, identity);
      return this.caseView(c);
    }
    if (action === "done") {
      this.#resolve(c, `Resolved by ${by.name} ${VIA[via] ?? ""}${clip(note, 200) ? `: ${clip(note, 200)}` : ""}`.trim(), by.name);
      if (c.source.type === "inbound") await inbox.update(c.source.id, { status: "resolved", statusText: `Handled by ${by.name}`, resolvedBy: by.name, resolvedAt: nowIso() }, [`${by.name} handled it (${c.id})`]).catch(() => null);
      access.audit(identity, { category: "job", action: "Resolved an item that waited for a person", target: c.title, detail: `${c.id} · ${VIA[via] ?? via}` });
      return this.caseView(c);
    }
    if (action === "escalate") {
      if (c.status !== "waiting") throw bad("Only an item nobody has taken climbs the ladder", 409);
      c.stale = false;
      c.nextAt = nowIso();
      this.#note(c, "escalated", `${by.name} escalated it now`);
      auditLoop(c, { action: `Escalated ${c.id} now`, actor: identity, target: c.title, detail: `the next step of its ladder, ${VIA[via] ?? via}` });
      this.#changed();
      await this.#tick();
      return this.caseView(c);
    }
    // "agents": an email back to the agents, as this person.
    if (!c.canHandOver || c.source.type !== "inbound") throw bad("Only an email can be handed to the agents from here", 409);
    if (["handing", "handed"].includes(c.status)) throw bad("It is already with the agents", 409);
    if (c.takenBy && !this.#same(c.takenBy, by)) throw bad(`${c.takenBy.name} took it: only they can hand it to the agents`, 409);
    if (!c.takenBy) this.#take(c, by, { via, note: null }, identity, { quiet: true });
    c.status = "handing";
    this.#note(c, "handing", `${by.name} handed it to the agents${clip(note, 200) ? `: “${clip(note, 200)}”` : ""}`);
    this.#changed();
    this.#refreshCards(c);
    access.audit(identity, { category: "job", action: "Handed an email to the AI agents", target: c.title, detail: `${c.id} · ${VIA[via] ?? via}` });
    this.#handOver(c, identity, clip(note, 400)).catch((error) => console.error("[human loop] hand-over:", error.message));
    return this.caseView(c);
  }

  #same(a, b) {
    return Boolean(a && b) && ((a.id && b.id && a.id === b.id) || (a.upn && b.upn && lower(a.upn) === lower(b.upn)) || (a.ref && b.ref && a.ref === b.ref) || (!a.id && !b.id && a.name === b.name));
  }

  #take(c, by, { via, note = null }, identity = null, { quiet = false } = {}) {
    Object.assign(c, { status: "taken", takenBy: by, takenAt: nowIso(), takenClock: hotelClock.hhmm(), takenVia: via, takenNote: clip(note, 300) || null, nextAt: null });
    this.#note(c, "taken", `${by.name} took it ${VIA[via] ?? via}${c.takenNote ? `: “${c.takenNote}”` : ""}`);
    console.log(`[human loop] ${c.id} taken by ${by.name} ${VIA[via] ?? via}`);
    if (identity && !quiet) access.audit(identity, { category: "job", action: "Took an item that waited for a person", target: c.title, detail: `${c.id} · ${VIA[via] ?? via}` });
    this.#changed();
    this.emit("case", { type: "taken", case: c });
    this.#refreshCards(c);
  }

  async #handOver(c, identity, note) {
    let out;
    try {
      out = await inbox.handOver(c.source.id, identity, note);
    } catch (error) {
      out = { status: "needs_person", statusText: `The agents could not take it: ${clip(error.message, 160)}` };
    }
    const started = out.status === "mission_started";
    c.handed = { by: identity.name, at: nowIso(), text: clip(out.statusText, 240), threadId: out.desk?.threadId ?? null, missionIds: out.missionIds ?? [] };
    c.status = started ? "handed" : "taken";
    this.#note(c, started ? "handed" : "back", started ? `With the agents: ${clip(out.statusText, 200)}` : clip(out.statusText, 220));
    this.#changed();
    this.#refreshCards(c);
  }

  /** A reply to an alert email (its subject keeps [HL-…]): the person who was alerted takes it. Null for any other email. */
  async reply(msg) {
    const m = REF_IN_TEXT.exec(String(msg?.subject ?? ""));
    const c = m ? this.#case(m[1].toUpperCase()) : null;
    if (!c) return null;
    const from = lower(msg.from?.address);
    const alerted = c.attempts.find((a) => a.channel === "email" && lower(a.address) === from);
    const colleague = userByEmail(from);
    const who = alerted ? { name: alerted.person.name, ref: alerted.person.ref } : colleague ? { name: colleague.displayName, id: colleague.id, upn: colleague.userPrincipalName, ref: `user:${colleague.id}` } : null;
    const base = { route: "human-loop", status: "logged", agent: c.agent, signal: "other", checks: [], triage: { intent: "other", intentLabel: "A reply to an escalation", summary: `A reply about ${c.id}`, confidence: 1 } };
    if (!who) return { ...base, statusText: `A reply about ${c.id} from an address that was not alerted: nothing changed`, actions: [] };
    const words = clip(String(msg.own ?? msg.text ?? "").split(/\r?\n/).find((l) => l.trim()) ?? "", 200);
    if (c.status === "waiting") this.#take(c, who, { via: "email", note: words });
    else if (c.takenBy && !this.#same(c.takenBy, who)) return { ...base, statusText: `${who.name} replied about ${c.id}, which ${c.takenBy.name} already took`, actions: [] };
    return { ...base, statusText: `${who.name} took ${c.id} by replying to the alert`, actions: [`${who.name} took ${c.id} (${c.title}) by replying to the alert email`] };
  }

  /** A button on a Teams card ("take", "agents", "done" or "refresh"): the card to show now. */
  async teamsAction(action, data, identity, teamsId) {
    const ctx = teams.cardContext();
    const c = this.#case(String(data?.case ?? ""));
    if (!c) {
      const t = alertCards.get();
      const vars = { id: String(data?.case ?? ""), product: ctx.product };
      return escalationCard(ctx, { id: vars.id, kicker: line(t.goneKicker, vars), title: line(t.goneTitle, vars), status: "Closed", tone: "Default", facts: [], actions: {}, footer: line(t.footer, vars) }, { canAct: false });
    }
    if (action !== "refresh") {
      try {
        await this.act(c.id, action, identity, { via: "teams", note: data?.comment ?? "" });
      } catch (error) {
        return escalationCard(ctx, this.cardModel(c, ctx), { canAct: true, userIds: teamsId ? [teamsId] : [], error: error.status ? error.message : line(alertCards.value("actionError"), alertVars(c, null)) });
      }
    }
    return escalationCard(ctx, this.cardModel(c, ctx), { canAct: true, userIds: teamsId ? [teamsId] : [] });
  }

  /** Every Teams copy of the case's card shows its state now. */
  #refreshCards(c) {
    if (!c.teams?.length || !teams.enabled) return;
    const ctx = teams.cardContext();
    const content = escalationCard(ctx, this.cardModel(c, ctx), { canAct: true });
    teams.updateCopies(c.teams, content, line(alertCards.value("updatedSummary"), alertVars(c, null))).catch((error) => console.error("[human loop] cards:", error.message));
  }

  /** A test alert to the person asking (Teams and email): shows the channels reach them. */
  async test(identity) {
    const p = identity.user ? personOf(`user:${identity.user.id}`) : identity.id ? personOf(`user:${identity.id}`) : null;
    if (!p) throw bad("You are not in the directory, so no channel can reach you", 409);
    const c = { id: "HL-TEST00", test: true, kind: "email", title: "Test alert from Human in the loop", detail: "Nothing waits: this shows the channels reach you.", why: "A test", agent: "concierge", clock: hotelClock.hhmm(), createdAt: nowIso(), status: "waiting", level: 0, attempts: [], teams: [], canHandOver: false, timeline: [] };
    const out = [];
    for (const channel of ["teams", "email"].filter((ch) => this.#data.settings.channels[ch])) {
      if (!alertsOn()) {
        out.push({ channel, label: CHANNEL[channel].label, ok: false, detail: "Not sent: paging people is off (Admin › Organisation)" });
        continue;
      }
      try {
        const r = await this.#send(channel, c, p, { level: 0 });
        out.push({ channel, label: CHANNEL[channel].label, ok: Boolean(r.ok), detail: r.detail });
      } catch (error) {
        out.push({ channel, label: CHANNEL[channel].label, ok: false, detail: clip(error.message, 200) });
      }
    }
    return { to: p.name, results: out };
  }

  // ---- views ----

  /** What comes next on the ladder: "Next: SMS to Zahir in 6 min", or null. */
  #nextLine(c) {
    if (c.status !== "waiting") return null;
    const rule = this.rule(c.kind);
    if (!this.#data.settings.enabled || !rule.enabled) return "Escalations are off: it waits in the queue";
    if (!c.nextAt) return c.stale && !c.level ? "Not escalated: it was already waiting. Take it, or escalate it now" : "Every step was tried: it waits at the top of the queue";
    const step = rule.steps[Math.min(c.level, rule.steps.length - 1)];
    if (!step) return null;
    const people = this.#peopleFor(c, step.to, rule).map((p) => p.name);
    const inMin = Math.max(0, Math.ceil((Date.parse(c.nextAt) - Date.now()) / 60_000));
    return `Next: ${step.channels.filter((ch) => this.#data.settings.channels[ch]).map((ch) => CHANNEL[ch].label).join(", ") || "no channel on"} to ${people.join(" or ") || ROLES[step.to].toLowerCase()} ${inMin ? `in ${inMin} min` : "now"}${c.level > rule.steps.length - 1 ? " (again)" : ""}`;
  }

  /** The Teams card's model: what it is, why it needs a person, the ladder so far, and the buttons that apply with their words. */
  cardModel(c, ctx = teams.cardContext()) {
    const open = ["waiting", "taken"].includes(c.status);
    const reached = [...new Set(c.attempts.filter((a) => a.ok).map((a) => `${a.person.name} (${CHANNEL[a.channel]?.label ?? a.channel})`))];
    const tone = c.test ? "Good" : c.status === "waiting" ? "Warning" : c.status === "resolved" || c.status === "handed" ? "Good" : "Accent";
    const t = alertCards.get();
    const vars = { ...alertVars(c, null), product: ctx.product };
    return {
      id: c.id,
      kicker: line(t.kicker, vars),
      title: c.title,
      subtitle: line(t.subtitle, vars),
      status: c.test ? "Test" : statusLabel(c),
      tone,
      agent: agentRef(c.agent),
      line: c.why,
      sub: c.detail,
      facts: [
        ["Alerted", reached.slice(-4).join(", ") || null],
        ["Taken by", c.takenBy ? `${c.takenBy.name} · ${c.takenClock ?? ""} ${VIA[c.takenVia] ?? ""}`.trim() : null],
        ["With the agents", c.handed?.text ?? null],
        ["Resolved", c.status === "resolved" ? c.resolution : null],
        ["Next", c.test ? null : this.#nextLine(c)],
      ],
      actions: c.test ? {} : { take: c.status === "waiting", agents: open && c.canHandOver, done: open && c.kind !== "approval" },
      labels: { take: line(t.take, vars), agents: line(t.handOver, vars), done: line(t.resolved, vars), open: line(t.open, vars) },
      prompts: { agents: line(t.askAgents, vars), note: line(t.askNote, vars) },
      footer: line(t.footer, vars),
      link: linkTo(c),
    };
  }

  caseView(c) {
    const rule = this.rule(c.kind);
    return {
      id: c.id,
      kind: c.kind,
      kindLabel: KIND[c.kind]?.noun ?? c.kind,
      source: c.source,
      title: c.title,
      detail: c.detail,
      why: c.why,
      party: c.party ?? null,
      agent: agentRef(c.agent),
      amount: c.amount ?? null,
      status: c.status,
      statusLabel: statusLabel(c),
      createdAt: c.createdAt,
      clock: c.clock,
      waitingSince: c.waitingSince,
      minutes: minutesSince(c.createdAt),
      level: Math.min(c.level, rule.steps.length),
      levels: rule.steps.length,
      ladder: rule.steps.map((s, i) => ({ index: i, to: s.to, role: ROLES[s.to], channels: s.channels, people: this.#peopleFor(c, s.to, rule).map((p) => p.name), done: i < c.level })),
      nextAt: c.nextAt,
      next: this.#nextLine(c),
      attempts: c.attempts.slice(-40),
      timeline: c.timeline.slice(-30),
      takenBy: c.takenBy?.name ?? null,
      takenAt: c.takenAt ?? null,
      takenClock: c.takenClock ?? null,
      takenVia: c.takenVia ?? null,
      takenNote: c.takenNote ?? null,
      handed: c.handed,
      resolution: c.resolution ?? null,
      resolvedAt: c.resolvedAt ?? null,
      canHandOver: Boolean(c.canHandOver),
      edition: c.edition,
    };
  }

  #channelStatus() {
    const people = teams.enabled ? teams.teamsPeople() : [];
    const exchange = mailer.exchange?.() ?? {};
    return {
      teams: teams.enabled ? { ready: people.length > 0, detail: `${people.length} ${people.length === 1 ? "person has" : "people have"} the app` } : { ready: false, detail: "Microsoft Teams is not set up (Admin › Microsoft Teams)" },
      email: mailer.ready ? { ready: true, detail: exchange.mailbox ? `From ${exchange.mailbox}${exchange.state && exchange.state !== "ready" ? ` (Exchange: ${exchange.state})` : ""}` : `From ${config.email.sender}` } : { ready: false, detail: config.email.enabled === false ? "Email is switched off (Admin › Communications)" : "No sending mailbox is set up" },
      sms: config.sms?.from || infobip.smsAvailable ? { ready: config.hosted, detail: config.hosted ? `From ${config.sms?.from || "Infobip"}` : "Texts need the app's public address (PUBLIC_HOSTNAME)" } : { ready: false, detail: config.sms?.enabled === false ? "SMS is switched off (Admin › Communications)" : "No SMS number is set up" },
      whatsapp: whatsapp.provider ? { ready: config.hosted, detail: `Through ${whatsapp.provider === "infobip" ? "Infobip" : "Azure Communication Services"} · inside WhatsApp's 24-hour window` } : { ready: false, detail: config.whatsapp.enabled === false ? "WhatsApp is switched off (Admin › Communications)" : "WhatsApp is not set up" },
      call: config.acs.callerId && config.hosted ? { ready: true, detail: `From ${config.acs.callerId} · the person's own phone rings` } : { ready: false, detail: config.hosted ? "No phone number for calls yet" : "Calls need the app's public address and Communication Services (Admin › Communications)" },
    };
  }

  /** The people the rules may name: colleagues in the directory and the edition's own people, with the channels that reach each. */
  people() {
    const withApp = teams.enabled ? teams.teamsPeople() : [];
    const hasApp = (identity) => Boolean(identity) && withApp.some((p) => (p.id && p.id === identity.id) || (p.upn && lower(p.upn) === lower(identity.upn)));
    const users = directory.users
      .filter((u) => u.accountEnabled !== false && u.userType !== "Guest")
      .map((u) => personOf(`user:${u.id}`))
      .filter(Boolean);
    // The edition's own people, and anyone a rule already names (a partner's desk, for one).
    const named = new Set(KINDS.flatMap((k) => Object.values(this.rule(k.key).people)).filter((ref) => String(ref ?? "").startsWith("contact:")));
    const contacts = contactList()
      .filter((x) => x.category === "person" || named.has(`contact:${x.key}`))
      .map((x) => personOf(`contact:${x.key}`))
      .filter((p) => p && !users.some((u) => u.identity && p.identity && u.identity.id === p.identity.id));
    return [...users, ...contacts]
      .map((p) => ({ ref: p.ref, kind: p.kind, name: p.name, role: p.role, account: p.kind === "user" ? (p.identity?.upn ?? p.email) : null, teams: hasApp(p.identity), email: Boolean(p.email), phone: Boolean(p.phone), phoneHint: maskPhone(p.phone), call: Boolean(p.phone && p.contactKey) }))
      .sort((a, b) => Number(b.teams) - Number(a.teams) || a.name.localeCompare(b.name));
  }

  #ruleView(kind) {
    const r = this.rule(kind);
    const named = (ref) => {
      if (ref === "approver") return { ref, name: "The designated approver", role: "Access management › approvers" };
      const p = personOf(ref);
      return p ? { ref: p.ref, name: p.name, role: p.role } : null;
    };
    return { kind, ...KIND[kind], enabled: r.enabled, custom: r.custom, people: Object.fromEntries(Object.keys(ROLES).map((role) => [role, named(r.people[role])])), steps: r.steps, repeat: r.repeat, remind: r.remind, updatedAt: r.updatedAt ?? null, updatedBy: r.updatedBy ?? null };
  }

  view() {
    const mine = this.#data.cases.filter((c) => c.edition === edition());
    const today = (iso) => iso && new Date(Date.parse(iso) + 3 * 3_600_000).toISOString().slice(0, 10) === new Date(Date.now() + 3 * 3_600_000).toISOString().slice(0, 10);
    const taken = mine.filter((c) => today(c.takenAt));
    const takeMinutes = taken.map((c) => (Date.parse(c.takenAt) - Date.parse(c.createdAt)) / 60_000).sort((a, b) => a - b);
    const alertsToday = mine.flatMap((c) => c.attempts).filter((a) => today(a.at) && a.channel);
    const order = { waiting: 0, handing: 1, taken: 2, handed: 3, resolved: 4 };
    const status = this.#channelStatus();
    return {
      settings: this.#data.settings,
      alerts: alertsOn() ? { on: true } : { on: false, detail: "Nobody is paged: paging people is off in Admin › Organisation (Notifications and the mailbox)" },
      kinds: KINDS,
      channels: CHANNELS.map((ch) => ({ ...ch, on: this.#data.settings.channels[ch.key], ...status[ch.key] })),
      roles: ROLES,
      rules: KINDS.map((k) => this.#ruleView(k.key)),
      people: this.people(),
      cases: [...mine].sort((a, b) => order[a.status] - order[b.status] || Date.parse(b.createdAt) - Date.parse(a.createdAt)).slice(0, 80).map((c) => this.caseView(c)),
      stats: {
        waiting: mine.filter((c) => c.status === "waiting").length,
        withPeople: mine.filter((c) => ["taken", "handing"].includes(c.status)).length,
        withAgents: mine.filter((c) => c.status === "handed").length,
        takenToday: taken.length,
        medianTakeMinutes: takeMinutes.length ? Math.round(takeMinutes[Math.floor(takeMinutes.length / 2)]) : null,
        alertsToday: alertsToday.length,
        reachedToday: alertsToday.filter((a) => a.ok).length,
        managerToday: mine.filter((c) => c.attempts.some((a) => a.role === "manager" && today(a.at))).length,
      },
    };
  }
}

export const humanLoop = new HumanLoop();
