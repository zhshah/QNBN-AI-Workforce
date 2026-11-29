// The NOC alert centre's escalation (server/noc/alert-centre.js): the policies that say who is told about an alert, on
// which channels and how it climbs while nobody acknowledges it. A policy matches alerts by severity, source, tag and
// service (the first enabled one by order); its levels are reached at their minutes from the raise (level 1 at once, the
// duty manager after 15 minutes…), each telling its people (the on-call engineer and the duty NOC manager of the shift,
// people and groups of Microsoft Entra ID, Access management roles, an address, a number) by email, SMS, WhatsApp,
// Microsoft Teams or a phone call from the AI agent, or handing the alert to an AI agent. A level can repeat; quiet hours
// hold the texts and calls of non-critical alerts. Every delivery is kept in the alert's timeline, failures marked.
// Policies are the Global Administrator's (NOC_ESCALATION_FILE, default data/noc-escalation.json); until one is saved
// the built-in ones apply. The loop runs every 30 seconds (unref).
import { EventEmitter } from "node:events";
import { randomBytes } from "node:crypto";
import { config } from "../config.js";
import { AGENTS } from "../personas.js";
import { auditLog } from "../audit-log.js";
import { readJson, writeQueue } from "../store.js";
import { defineMessages, line, paragraphs, templates } from "../message-wording.js";
import { fill } from "../settings.js";
import { nocFile } from "./files.js";
import { alertSetting, SEVERITIES, SEVERITY_LABEL, slaMinutes } from "./alert-settings.js";
import { clockOf, e164, ROLE_LABEL, shifts, zoneMinutes } from "./shifts.js";
import { DUTY_MANAGERS } from "./handover.js";

const FILE = () => process.env.NOC_ESCALATION_FILE || nocFile("escalation");
const TICK_MS = 30_000;
export const CHANNELS = ["email", "sms", "whatsapp", "teams", "call"];
export const CHANNEL_LABEL = { email: "email", sms: "SMS", whatsapp: "WhatsApp", teams: "Microsoft Teams", call: "a phone call", agent: "the AI workforce" };
const CHANNEL_NAME = { email: "Email", sms: "SMS", whatsapp: "WhatsApp", teams: "Microsoft Teams", call: "Phone call (AI agent)" };
export const NOTIFY_KINDS = [
  { kind: "oncall", label: "On-call engineer (from the shift)" },
  { kind: "duty-manager", label: "Duty NOC manager (from the shift)" },
  { kind: "role", label: "Everyone with a role (on the shift, or in Access management)" },
  { kind: "person", label: "A person (Microsoft Entra ID)" },
  { kind: "group", label: "A group (Microsoft Entra ID)" },
  { kind: "email", label: "An email address" },
  { kind: "phone", label: "A phone number" },
  { kind: "agent", label: "An AI agent (it triages the alert)" },
];
const KINDS = new Set(NOTIFY_KINDS.map((k) => k.kind));
// Held in quiet hours for alerts below critical: the channels that wake people up.
const LOUD = new Set(["sms", "whatsapp", "call"]);
// Why a person at a level cannot be reached on a channel.
const UNREACHABLE = { email: "No email address on file", sms: "No mobile number on file", whatsapp: "No mobile number on file", teams: "Not in Microsoft Entra ID, so Teams cannot reach them", call: "No phone number on file" };
const MAX_POLICIES = 30;
const MAX_LEVELS = 6;
const MAX_TARGETS = 20;
const MAX_PER_CHANNEL = 25;
export const MAX_REPEATS = 12;
const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,190}\.[A-Za-z]{2,24}$/;
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const ROLE_ID = /^[a-z0-9][a-z0-9_-]{0,59}$/i;
const CONTACT_REF = /^contact:[a-z][a-z0-9_]{0,59}$/i;

const clip = (value, max) => String(value ?? "").replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
const lower = (v) => String(v ?? "").trim().toLowerCase();
const fail = (status, message, errors = null) => Object.assign(new Error(message), { status, ...(errors ? { errors } : {}) });
const toMinutes = (hhmm) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));
const baseUrl = () => (config.publicHost ? `https://${config.publicHost}` : `http://localhost:${config.port}`);
export const alertLink = (id) => `${baseUrl()}/?view=noc&section=alerts&alert=${encodeURIComponent(id)}`;
const withTimeout = (promise, ms, what) => {
  let timer;
  return Promise.race([promise, new Promise((_, reject) => (timer = setTimeout(() => reject(new Error(`${what} gave no answer in ${Math.round(ms / 1000)} seconds`)), ms)))]).finally(() => clearTimeout(timer));
};

// ---------- what the people get (Admin › Messages) ----------
const ALERT_VARS = {
  organisation: ["The organisation's name", "Al Thuraya Broadband Network"],
  id: ["The alert's reference", "AL-7F3A92"],
  title: ["The alert", "Link down on OLT-LUS-03 port 1/1/4"],
  severity: ["Its severity", "Critical"],
  where: ["The resource and its site (else the source)", "OLT-LUS-03 · Lusail CO"],
  source: ["The tool or system that raised it", "Prometheus (production)"],
  level: ["The escalation level", "2"],
  levelName: ["The escalation level's name", "Duty NOC manager"],
  count: ["How many times it fired", "3"],
  since: ["When it was raised (the organisation's time)", "16:41"],
  link: ["The alert in the console", "https://console.example/?view=noc&section=alerts&alert=AL-7F3A92"],
};
export const alertMessages = defineMessages({
  id: "messages.noc-alerts",
  title: "NOC alerts: notifications",
  description: "What the people an escalation policy reaches get about a NOC alert: the email, the SMS and WhatsApp text, the card in Teams and what the AI agent asks when it calls. Each level of the policy sends them on its channels until someone acknowledges the alert.",
  editions: ["telecom"],
  fields: templates(ALERT_VARS, [
    { key: "subject", label: "Email: subject", required: true, max: 300, default: "{{severity}} alert {{id}}: {{title}}" },
    { key: "heading", label: "Email: heading", required: true, max: 200, default: "{{severity}} alert: {{title}}" },
    { key: "intro", label: "Email: opening", max: 1500, default: "{{title}} ({{where}}), raised by {{source}} at {{since}}.\nYou are at level {{level}} of its escalation ({{levelName}}): acknowledge it in the NOC's Alert centre to stop the escalation." },
    { key: "text", label: "SMS and WhatsApp", required: true, max: 400, default: "{{organisation}} NOC · {{severity}} {{id}}: {{title}} ({{where}}). Level {{level}}, {{levelName}}. Acknowledge: {{link}}" },
    { key: "cardSummary", label: "Teams notification", required: true, max: 300, default: "{{severity}} alert {{id}}: {{title}}" },
    { key: "callGoal", label: "Phone call: what the AI agent asks", required: true, max: 400, default: "Tell the person that {{severity}} alert {{id}}, {{title}} ({{where}}), needs them now, and ask them to acknowledge it in the NOC's Alert centre." },
  ]),
});

// ---------- the built-in policies ----------
const BUILT_IN = [
  {
    id: "EP-000001",
    name: "Critical and major alerts",
    enabled: true,
    order: 100,
    match: { severities: ["critical", "major"], sources: [], tags: [], services: [] },
    autoTriage: null,
    agentAck: false,
    assignOnCall: true,
    ackMinutes: null,
    resolveMinutes: null,
    quietHours: null,
    levels: [
      { name: "On-call NOC engineer", afterMinutes: 0, notify: [{ kind: "oncall", ref: "engineer", label: "On-call engineer" }], channels: ["teams", "email", "sms"], repeatMinutes: 0 },
      { name: "Duty NOC manager", afterMinutes: 15, notify: [{ kind: "duty-manager", ref: null, label: "Duty NOC manager" }], channels: ["teams", "email", "sms", "call"], repeatMinutes: 0 },
      { name: "NOC management", afterMinutes: 30, notify: [{ kind: "role", ref: "operations-supervisor", label: "Operations supervisors (Access management)" }], channels: ["teams", "email"], repeatMinutes: 30 },
    ],
  },
  {
    id: "EP-000002",
    name: "Other alerts",
    enabled: true,
    order: 200,
    match: { severities: [], sources: [], tags: [], services: [] },
    autoTriage: null,
    agentAck: false,
    assignOnCall: true,
    ackMinutes: null,
    resolveMinutes: null,
    quietHours: null,
    levels: [{ name: "On-call NOC engineer", afterMinutes: 0, notify: [{ kind: "oncall", ref: "engineer", label: "On-call engineer" }], channels: ["teams", "email"], repeatMinutes: 0 }],
  },
];
const builtIn = () => BUILT_IN.map((p) => ({ ...structuredClone(p), builtIn: true, updatedAt: null, updatedBy: null }));

// ---------- checking a policy ----------
const strings = (v, max, n) => [...new Set((Array.isArray(v) ? v : []).map((x) => clip(x, max)).filter(Boolean))].slice(0, n);

function checkTarget(t, where, errors) {
  const kind = String(t?.kind ?? "");
  if (!KINDS.has(kind)) {
    errors.push(`${where}: who is told (${[...KINDS].join(", ")})`);
    return null;
  }
  let ref = t?.ref === null || t?.ref === undefined ? null : clip(t.ref, 200);
  const label = clip(t?.label, 80) || null;
  if (kind === "oncall" && ref && !["engineer", "lead", "any"].includes(ref)) errors.push(`${where}: the on-call role is engineer, lead or any`);
  if (kind === "duty-manager") ref = null;
  if (kind === "role" && !(ref && (ROLE_LABEL[ref] || ROLE_ID.test(ref)))) errors.push(`${where}: a role (engineer, lead, duty-manager, or an Access management role ID)`);
  if (kind === "person" && !(ref && (GUID.test(ref) || CONTACT_REF.test(ref)))) errors.push(`${where}: a person of Microsoft Entra ID (their object ID) or a contact (contact:<key>)`);
  if (kind === "group" && !(ref && GUID.test(ref))) errors.push(`${where}: a group of Microsoft Entra ID (its object ID)`);
  if (kind === "email" && !(ref && EMAIL.test(ref))) errors.push(`${where}: an email address`);
  if (kind === "phone") {
    const n = e164(ref);
    if (!n) errors.push(`${where}: a phone number in international form (+974…)`);
    ref = n;
  }
  if (kind === "agent" && !(ref && AGENTS[ref])) errors.push(`${where}: one of the AI agents (${Object.keys(AGENTS).slice(0, 8).join(", ")})`);
  return { kind, ref, label };
}

function checkPolicy(input, { id, previous = null } = {}) {
  const b = input && typeof input === "object" && !Array.isArray(input) ? input : {};
  const errors = [];
  const name = clip(b.name, 80);
  if (name.length < 2) errors.push("Name: 2 to 80 characters");
  const m = b.match && typeof b.match === "object" ? b.match : {};
  const match = { severities: strings(m.severities, 20, 5).filter((s) => SEVERITIES.includes(s)), sources: strings(m.sources, 60, 20), tags: strings(m.tags, 40, 20).map(lower), services: strings(m.services, 80, 20) };
  if (strings(m.severities, 20, 5).some((s) => !SEVERITIES.includes(s))) errors.push(`Severities: ${SEVERITIES.join(", ")}`);
  const num = (v, min, max, label) => {
    if (v === null || v === undefined || v === "") return null;
    const n = Number(v);
    if (!Number.isInteger(n) || n < min || n > max) {
      errors.push(`${label}: a whole number from ${min} to ${max}`);
      return null;
    }
    return n;
  };
  const ackMinutes = num(b.ackMinutes, 1, 10080, "Acknowledge within (minutes)");
  const resolveMinutes = num(b.resolveMinutes, 1, 43200, "Resolve within (minutes)");
  if (ackMinutes && resolveMinutes && resolveMinutes < ackMinutes) errors.push("Resolve within: at least the time to acknowledge");
  const order = num(b.order, 0, 9999, "Order") ?? previous?.order ?? 500;
  const q = b.quietHours && typeof b.quietHours === "object" ? b.quietHours : null;
  const quietHours = q ? { from: HHMM.test(q.from ?? "") ? q.from : null, to: HHMM.test(q.to ?? "") ? q.to : null } : null;
  if (quietHours && (!quietHours.from || !quietHours.to || quietHours.from === quietHours.to)) errors.push("Quiet hours: from and to, such as 22:00 and 06:00");
  const levelsIn = Array.isArray(b.levels) ? b.levels : [];
  if (!levelsIn.length) errors.push("Levels: at least one");
  if (levelsIn.length > MAX_LEVELS) errors.push(`Levels: at most ${MAX_LEVELS}`);
  let last = 0;
  const levels = levelsIn.slice(0, MAX_LEVELS).map((l, i) => {
    const where = `Level ${i + 1}`;
    const lname = clip(l?.name, 80) || where;
    const after = num(l?.afterMinutes ?? 0, 0, 1440, `${where}: after (minutes)`) ?? 0;
    if (i > 0 && after < last) errors.push(`${where}: after at least ${last} minutes (the level before)`);
    last = after;
    const targetsIn = Array.isArray(l?.notify) ? l.notify : [];
    if (!targetsIn.length) errors.push(`${where}: who is told`);
    if (targetsIn.length > MAX_TARGETS) errors.push(`${where}: at most ${MAX_TARGETS} people or groups`);
    const notify = targetsIn.slice(0, MAX_TARGETS).map((t, k) => checkTarget(t, `${where}, ${k + 1}`, errors)).filter(Boolean);
    const channels = strings(l?.channels, 20, 5);
    const unknown = channels.filter((c) => !CHANNELS.includes(c));
    if (unknown.length) errors.push(`${where}: channels are ${CHANNELS.join(", ")}`);
    const onlyAgents = notify.length > 0 && notify.every((t) => t.kind === "agent");
    if (!channels.length && !onlyAgents) errors.push(`${where}: at least one channel`);
    const repeat = num(l?.repeatMinutes ?? 0, 0, 1440, `${where}: repeat every (minutes)`) ?? 0;
    if (repeat && repeat < 5) errors.push(`${where}: repeat every 5 minutes at least (or 0 for never)`);
    return { name: lname, afterMinutes: after, notify, channels: channels.filter((c) => CHANNELS.includes(c)), repeatMinutes: repeat };
  });
  if (errors.length) throw fail(400, errors.join(" · "), errors);
  return {
    id,
    name,
    enabled: b.enabled !== false,
    order,
    match,
    autoTriage: typeof b.autoTriage === "boolean" ? b.autoTriage : alertSetting("autoTriage", true),
    agentAck: b.agentAck === true,
    assignOnCall: b.assignOnCall === true,
    ackMinutes,
    resolveMinutes,
    quietHours,
    levels,
    builtIn: Boolean(previous?.builtIn),
  };
}

/** Whether a policy's match takes an alert ({ severity, source: { id, kind }, tags, service }). */
export function policyMatches(match, a) {
  const m = match ?? {};
  if (m.severities?.length && !m.severities.includes(a.severity)) return false;
  if (m.sources?.length && !m.sources.some((s) => [a.source?.id, a.source?.kind].map(lower).includes(lower(s)))) return false;
  if (m.tags?.length && !m.tags.some((t) => (a.tags ?? []).map(lower).includes(lower(t)))) return false;
  if (m.services?.length && !m.services.some((s) => lower(s) === lower(a.service))) return false;
  return true;
}

/** Whether a moment is in a policy's quiet hours (the organisation's time; 22:00 to 06:00 runs over midnight). */
export function inQuietHours(q, now = Date.now()) {
  if (!q?.from || !q?.to) return false;
  const m = zoneMinutes(now);
  const [from, to] = [toMinutes(q.from), toMinutes(q.to)];
  return from < to ? m >= from && m < to : m >= from || m < to;
}

// ---------- who is told: people, addresses, numbers and agents ----------
const DUTY_BY_KEY = Object.fromEntries(DUTY_MANAGERS.map((d) => [d.key, d]));

/** A person by "user:<id or account>" or "contact:<key>" (the edition's contacts are installed under their own keys). */
async function personFor(ref) {
  try {
    const { personOf } = await import("../human-loop.js");
    let r = String(ref ?? "");
    if (GUID.test(r)) r = `user:${r}`;
    if (r.startsWith("contact:")) {
      const [{ CONTACTS }, { industry }] = await Promise.all([import("../personas.js"), import("../industry.js")]);
      const key = r.slice(8);
      r = `contact:${CONTACTS[key] ? key : industry.contactKey(key)}`;
    }
    return personOf(r);
  } catch {
    return null;
  }
}

/** A person on the rota as the channels reach them: their directory account or contact entry, or what the rota says. */
export async function recipientOfMember(m) {
  const id = String(m?.id ?? "");
  let p = null;
  if (GUID.test(id) || id.startsWith("contact:")) p = await personFor(id);
  else if (DUTY_BY_KEY[id]) p = { ref: `rota:${id}`, name: DUTY_BY_KEY[id].name, role: DUTY_BY_KEY[id].role, email: DUTY_BY_KEY[id].email, realEmail: null, phone: null, identity: null, contactKey: null };
  if (!p && m?.upn) p = await personFor(`user:${m.upn}`);
  const account = EMAIL.test(m?.upn ?? "") ? m.upn : null;
  return {
    ref: p?.ref ?? `rota:${id}`,
    name: m?.name || p?.name || "Someone on the rota",
    role: ROLE_LABEL[m?.role] ?? p?.role ?? null,
    email: p?.email ?? account,
    realEmail: p?.realEmail ?? account,
    phone: e164(m?.phone) ?? p?.phone ?? null,
    identity: p?.identity ?? null,
    contactKey: p?.contactKey ?? null,
  };
}

/** The people an Access management role names now (its users, and its groups' members). */
async function peopleWithRole(roleId) {
  try {
    const [{ access }, { directory }] = await Promise.all([import("../access.js"), import("../directory.js")]);
    const out = [];
    for (const a of access.view().assignments.filter((x) => x.roleId === roleId && x.active)) {
      if (a.principalType === "group") for (const id of (directory.group(a.principalId)?.memberIds ?? []).slice(0, 50)) out.push(await personFor(`user:${id}`));
      else out.push(await personFor(`user:${a.principalId}`));
    }
    return out.filter(Boolean);
  } catch {
    return [];
  }
}

/** Whether a channel reaches a person of a level (by the fields it needs). */
const reaches = (channel, p) => (channel === "email" ? Boolean(p.viaGroupMail || p.realEmail || p.email) : channel === "teams" ? Boolean(p.identity) : Boolean(p.phone));

/** The channels each recipient can be reached on, once each. */
function reach(channel, t) {
  if (channel === "email") {
    const list = new Map(t.emails.map((e) => [lower(e.address), e]));
    for (const p of t.people) {
      const address = p.realEmail || p.email;
      // A mail-enabled group gets one email at its own address; its members get the other channels.
      if (address && !p.viaGroupMail && !list.has(lower(address))) list.set(lower(address), { ...p, address, label: p.name });
    }
    return [...list.values()];
  }
  if (channel === "teams") return t.people.filter((p) => p.identity).map((p) => ({ ...p, label: p.name }));
  if (channel === "call") return t.people.filter((p) => p.phone).map((p) => ({ ...p, label: p.name }));
  const list = new Map(t.phones.map((x) => [x.phone, x]));
  for (const p of t.people) if (p.phone && !list.has(p.phone)) list.set(p.phone, { ...p, label: p.name });
  return [...list.values()];
}

class AlertEscalation extends EventEmitter {
  #data = { version: 1, policies: null };
  #write = null;
  #loaded = null;
  #timer = null;
  #busy = false;

  /**
   * How each channel sends one alert to one recipient: { ok, detail, ref } (the tests replace them). `m` is the message
   * (subject, blocks, text, card, summary, callGoal), `ctx` { alert, test, level }.
   */
  senders = {
    email: async (to, m) => {
      if (config.email?.enabled === false) return { ok: false, detail: "Email is switched off (Admin › Communications)" };
      const { mailer } = await import("../mailer.js");
      if (!mailer.ready) return { ok: false, detail: "No sending mailbox is set up (Admin › Communications)" };
      const e = await mailer.send({ agentKey: AGENTS.operations ? "operations" : null, to: { key: to.contactKey ?? null, name: to.name, role: to.role ?? null, email: to.address, realEmail: to.realEmail ?? to.address }, kind: "noc-alert", subject: m.subject, heading: m.heading, subheading: m.subheading, blocks: m.blocks });
      const ok = ["sent", "queued"].includes(e?.status);
      return { ok, detail: ok ? `Emailed ${e.deliveredTo ?? to.address}${e.status === "queued" ? " (in the outbox)" : ""}` : (e?.reason ?? `Not sent (${e?.status ?? "no record"})`), ref: e?.id ?? null };
    },
    sms: (to, m) => this.#text("sms", to, m),
    whatsapp: (to, m) => this.#text("whatsapp", to, m),
    teams: async (to, m) => {
      const [{ teams }, { noticeCard }] = await Promise.all([import("../teams.js"), import("../teams-cards.js")]);
      if (!teams.enabled) return { ok: false, detail: "Microsoft Teams is not set up (Admin › Microsoft Teams)" };
      const r = await teams.sendCardTo({ id: to.identity.id, upn: to.identity.upn, name: to.name }, noticeCard(teams.cardContext(), m.card), m.summary);
      return r.ok ? { ok: true, detail: "A card in their chat with the app", ref: r.copy?.activityId ?? null } : { ok: false, detail: r.reason ?? "Teams did not accept the card" };
    },
    call: (to, m, ctx) => this.#call(to, m, ctx),
  };

  async #text(kind, to, m) {
    if (kind === "sms" && config.sms?.enabled === false) return { ok: false, detail: "Texts are switched off (Admin › Communications)" };
    if (kind === "whatsapp" && config.whatsapp?.enabled === false) return { ok: false, detail: "WhatsApp is switched off (Admin › Communications)" };
    const channel = kind === "sms" ? (await import("../sms.js")).sms : (await import("../whatsapp.js")).whatsapp;
    const r = await channel.send({ to: to.phone, text: m.text, kind: "alert", agentKey: AGENTS.operations ? "operations" : null, author: "system", name: to.name, role: to.role ?? null });
    const ok = ["sent", "delivered", "queued"].includes(r?.status);
    return { ok, detail: ok ? `Sent to ${to.phone}` : (r?.reason ?? `Not sent (${r?.status ?? "no record"})`), ref: r?.id ?? null };
  }

  /** The NOC agent rings the person's own phone (the call path of the human loop): their answer stays with the mission. */
  async #call(to, m, { alert, test = false } = {}) {
    const available = config.hosted && config.acs?.callerId;
    if (test) return { ok: Boolean(available), detail: available ? "A test does not place calls: calls are available" : "Calls are not available: they need the app's public address and a phone number for calls (Admin › Communications)" };
    if (!available) return { ok: false, detail: "Calls are not available: they need the app's public address and a phone number for calls (Admin › Communications)" };
    if (!to.contactKey || !to.phone) return { ok: false, detail: `${to.name} is not in the organisation's contacts with a phone number, so the agent cannot call them` };
    const agentKey = AGENTS.operations ? "operations" : Object.keys(AGENTS)[0];
    const [{ agentAccess }, { workflows }, { checkScenario }] = await Promise.all([import("../agent-access.js"), import("../workflows.js"), import("../designer.js")]);
    if (agentAccess.decide(agentKey, "call.outbound").mode !== "allow") return { ok: false, detail: `${AGENTS[agentKey]?.name ?? "The agent"} may not place calls on its own (Access management › AI agents)` };
    const scenario = checkScenario(
      {
        name: clip(`Alert ${alert.id} · ${alert.title}`, 80),
        description: clip(`NOC alert centre: ${AGENTS[agentKey]?.name ?? "the agent"} calls ${to.name} because ${alert.id} is not acknowledged.`, 400),
        leadAgent: agentKey,
        trigger: { type: "manual" },
        subject: { type: "none" },
        steps: [
          {
            id: "s1",
            type: "call",
            agent: agentKey,
            contact: to.contactKey,
            title: clip(`${AGENTS[agentKey]?.name ?? "The agent"} calls ${to.name} about ${alert.id}`, 80),
            goal: clip(m.callGoal, 400),
            facts: [`Alert: ${alert.title}`, alert.resource?.name ? `Resource: ${alert.resource.name}${alert.resource.site ? ` (${alert.resource.site})` : ""}` : null, `Severity: ${SEVERITY_LABEL[alert.severity] ?? alert.severity}`, `Raised by: ${alert.source?.name}`, `Reference: ${alert.id}`].filter(Boolean).join("\n"),
            outcomes: [
              { label: "They will acknowledge it", next: "s2" },
              { label: "They cannot take it", next: "s3" },
            ],
            capture: ["When they will act"],
            noAnswer: "s4",
          },
          { id: "s2", type: "end", status: "completed", summary: clip(`${to.name} will acknowledge ${alert.id}`, 200) },
          { id: "s3", type: "end", status: "completed", summary: clip(`${to.name} cannot take ${alert.id}`, 200) },
          { id: "s4", type: "end", status: "completed", summary: clip(`${to.name} did not answer about ${alert.id}`, 200) },
        ],
      },
      "SC-000000",
    ).scenario;
    const w = await workflows.start("custom", { scenario, guest: null, trigger: "escalation" });
    return { ok: true, detail: `${AGENTS[agentKey]?.name ?? "The agent"} is calling ${to.name} (${w.id})`, ref: w.id };
  }

  /** Reads the saved policies (once). */
  load() {
    this.#loaded ??= (async () => {
      const data = await readJson(FILE()).catch(() => null);
      if (data?.version === 1 && Array.isArray(data.policies)) this.#data = { version: 1, policies: data.policies };
    })();
    return this.#loaded;
  }

  #save() {
    this.#write ??= writeQueue(FILE(), "noc-escalation");
    return this.#write(JSON.stringify(this.#data, null, 1));
  }

  /** The tests: back to the built-in policies. */
  async reset() {
    this.#data = { version: 1, policies: null };
    await this.#save();
    this.emit("change");
  }

  /** Every policy, by order: the saved ones, else the built-in ones (their triage follows the NOC alerts setting). */
  list() {
    const list = this.#data.policies ?? builtIn().map((p) => ({ ...p, autoTriage: alertSetting("autoTriage", true) }));
    return [...list].sort((a, b) => a.order - b.order || a.name.localeCompare(b.name));
  }

  get(id) {
    return this.list().find((p) => p.id === String(id ?? "")) ?? null;
  }

  /** The policy an alert falls under: the first enabled one (by order) that matches it, or null. */
  match(alert) {
    return this.list().find((p) => p.enabled && policyMatches(p.match, alert)) ?? null;
  }

  /** The acknowledge and resolve targets an alert gets: its policy's, else the settings' for its severity. */
  slaFor(policy, severity) {
    const fallback = slaMinutes(severity);
    return { ackMinutes: policy?.ackMinutes ?? fallback.ackMinutes, resolveMinutes: policy?.resolveMinutes ?? fallback.resolveMinutes };
  }

  /** Whether the NOC agent triages an alert under a policy (the setting when there is none). */
  autoTriage(policy) {
    return policy ? policy.autoTriage !== false && (policy.autoTriage === true || alertSetting("autoTriage", true)) : alertSetting("autoTriage", true);
  }

  /** The console's page: the policies, which channels are set up, who can be told and the AI agents. */
  async view() {
    await this.load();
    let assignable = [];
    try {
      const { access } = await import("../access.js");
      assignable = access.view().roles.map((r) => ({ id: r.id, label: r.name, kind: "access" }));
    } catch {
      assignable = [];
    }
    return {
      policies: this.list(),
      channels: await this.channels(),
      notifyKinds: NOTIFY_KINDS,
      agents: Object.values(AGENTS)
        .filter((a) => a?.key)
        .sort((a, b) => (a.key === "operations" ? -1 : b.key === "operations" ? 1 : String(a.name).localeCompare(String(b.name))))
        .map((a) => ({ key: a.key, name: a.name, title: a.title ?? null })),
      roles: [...Object.entries(ROLE_LABEL).map(([id, label]) => ({ id, label, kind: "rota" })), ...assignable],
      severities: SEVERITIES.map((s) => ({ severity: s, label: SEVERITY_LABEL[s], ...slaMinutes(s) })),
      maxRepeats: MAX_REPEATS,
      // Whether the policies' notifications are sent (Admin › NOC & alerts › Notify people), else only recorded on the alerts.
      notify: alertSetting("notify", false) ? { on: true } : { on: false, why: "Notifications are recorded on the alerts, not sent: notifying people is off. A Global Administrator turns it on in Admin › NOC & alerts › Notify people, once Shifts & on-call names the organisation's real people." },
      source: this.#data.policies ? "saved" : "built-in",
    };
  }

  /** Which channels are set up: { id, label, available, why?, detail? } each. */
  async channels() {
    const [mail, tms, wa, ib] = await Promise.all(["../mailer.js", "../teams.js", "../whatsapp.js", "../infobip.js"].map((p) => import(p).catch(() => null)));
    const hosted = Boolean(config.hosted);
    const out = [];
    const add = (id, available, text) => out.push({ id, label: CHANNEL_NAME[id], available: Boolean(available), ...(available ? { detail: text } : { why: text }) });
    if (config.email?.enabled === false) add("email", false, "Email is switched off (Admin › Communications)");
    else if (mail?.mailer?.ready) add("email", true, config.email.mailbox ? `From ${config.email.mailbox}` : `From ${config.email.sender}`);
    else add("email", false, "No sending mailbox is set up (Admin › Communications)");
    const smsLine = config.sms?.from || ib?.infobip?.smsAvailable;
    if (config.sms?.enabled === false) add("sms", false, "Texts are switched off (Admin › Communications)");
    else if (!smsLine) add("sms", false, "No SMS number is set up (Admin › Communications: Azure Communication Services or Infobip)");
    else if (!hosted) add("sms", false, "Texts need the app's public address: this copy is not the hosted app");
    else add("sms", true, `From ${config.sms.from || "Infobip"}`);
    let provider = null;
    try {
      provider = wa?.whatsapp?.provider ?? null;
    } catch {
      provider = null;
    }
    if (config.whatsapp?.enabled === false) add("whatsapp", false, "WhatsApp is switched off (Admin › Communications)");
    else if (!provider) add("whatsapp", false, "WhatsApp is not set up (Admin › Communications)");
    else if (!hosted) add("whatsapp", false, "WhatsApp needs the app's public address: this copy is not the hosted app");
    else add("whatsapp", true, `Through ${provider === "infobip" ? "Infobip" : "Azure Communication Services"} · inside WhatsApp's 24-hour window`);
    let teamsOn = false;
    let people = 0;
    try {
      teamsOn = Boolean(tms?.teams?.enabled);
      people = teamsOn ? tms.teams.teamsPeople().length : 0;
    } catch {
      teamsOn = false;
    }
    add("teams", teamsOn, teamsOn ? `${people} ${people === 1 ? "person has" : "people have"} the app` : "Microsoft Teams is not set up (Admin › Microsoft Teams)");
    if (!hosted) add("call", false, "Calls need the app's public address and Azure Communication Services: this copy is not the hosted app");
    else if (!config.acs?.callerId) add("call", false, "No phone number for calls yet (Admin › Communications)");
    else add("call", true, `From ${config.acs.callerId} · the NOC agent calls the person's own phone`);
    return out;
  }

  /** A Global Administrator adds a policy. */
  async create(input, identity = null) {
    await this.load();
    const list = this.list();
    if (list.length >= MAX_POLICIES) throw fail(409, `At most ${MAX_POLICIES} escalation policies`);
    let id;
    do id = `EP-${randomBytes(3).toString("hex").toUpperCase()}`;
    while (list.some((p) => p.id === id));
    const policy = { ...checkPolicy(input, { id }), updatedAt: new Date().toISOString(), updatedBy: identity?.name ?? null };
    this.#data.policies = [...list, policy];
    await this.#save();
    this.#audit(identity, `Added the escalation policy “${policy.name}”`, policy);
    this.emit("change");
    return { policy };
  }

  async update(id, input, identity = null) {
    await this.load();
    const list = this.list();
    const previous = list.find((p) => p.id === id);
    if (!previous) throw fail(404, "There is no such escalation policy");
    const policy = { ...checkPolicy(input, { id, previous }), updatedAt: new Date().toISOString(), updatedBy: identity?.name ?? null };
    this.#data.policies = list.map((p) => (p.id === id ? policy : p));
    await this.#save();
    this.#audit(identity, `Changed the escalation policy “${policy.name}”`, policy);
    this.emit("change");
    return { policy };
  }

  async remove(id, identity = null) {
    await this.load();
    const list = this.list();
    const policy = list.find((p) => p.id === id);
    if (!policy) throw fail(404, "There is no such escalation policy");
    if (policy.builtIn) throw fail(409, "A built-in policy can be switched off or changed, not deleted");
    this.#data.policies = list.filter((p) => p.id !== id);
    await this.#save();
    this.#audit(identity, `Deleted the escalation policy “${policy.name}”`, policy);
    this.emit("change");
    return { ok: true };
  }

  #audit(identity, action, p) {
    auditLog.record({
      category: "admin",
      action,
      actor: identity ?? undefined,
      target: "NOC › Escalation policies",
      detail: `${p.enabled ? "On" : "Off"} · ${p.match.severities.length ? p.match.severities.join(", ") : "any severity"}${p.match.sources.length ? ` · sources ${p.match.sources.join(", ")}` : ""} · ${p.levels.map((l, i) => `level ${i + 1} after ${l.afterMinutes} min: ${l.notify.map((t) => t.label || t.kind).join(", ")} by ${l.channels.join(", ") || "the AI workforce"}`).join(" → ")}`,
      source: "noc-alerts",
      data: { policyId: p.id, levels: p.levels.length, autoTriage: p.autoTriage, agentAck: p.agentAck, assignOnCall: p.assignOnCall },
    });
  }

  /** A test notification to everyone the policy reaches, on their level's channels: nothing escalates, no call is placed. */
  async test(id, identity = null, { now = Date.now() } = {}) {
    await this.load();
    const policy = this.get(id);
    if (!policy) throw fail(404, "There is no such escalation policy");
    const alert = {
      id: "AL-TEST00",
      title: `Test of the escalation policy “${policy.name}”`,
      description: "A test notification from the NOC's Alert centre: nothing is wrong and nothing escalates.",
      severity: policy.match.severities[0] ?? "major",
      source: { id: "manual", kind: "manual", name: "A test from the NOC" },
      resource: { name: "Test", type: null, site: null, segment: null },
      count: 1,
      createdAt: new Date(now).toISOString(),
      agent: null,
    };
    const deliveries = [];
    for (const [i, level] of policy.levels.entries()) for (const d of await this.deliver(alert, level, { now, test: true, levelNumber: i + 1, policy })) deliveries.push({ ...d, level: i + 1 });
    auditLog.record({ category: "admin", action: `Sent a test of the escalation policy “${policy.name}”`, actor: identity ?? undefined, target: "NOC › Escalation policies", detail: `${deliveries.filter((d) => d.ok).length} of ${deliveries.length} delivered`, source: "noc-alerts", data: { policyId: policy.id } });
    return { deliveries };
  }

  /** The people, addresses, numbers and agents a level's targets are now: { people, emails, phones, agents, missing }. */
  async targetsOf(notify, { at = Date.now() } = {}) {
    const people = new Map();
    const emails = new Map();
    const phones = new Map();
    const agents = [];
    const missing = [];
    const add = (p) => {
      if (!p) return;
      const key = p.identity?.id ? `id:${p.identity.id}` : p.realEmail || p.email ? `mail:${lower(p.realEmail || p.email)}` : p.phone ? `tel:${p.phone}` : `name:${lower(p.name)}`;
      if (!people.has(key)) people.set(key, p);
    };
    for (const t of notify ?? []) {
      const label = t.label || NOTIFY_KINDS.find((k) => k.kind === t.kind)?.label || t.kind;
      if (t.kind === "oncall") {
        const role = ["engineer", "lead"].includes(t.ref) ? t.ref : null;
        const all = shifts.onCallAt(at).filter((m) => m.role !== "duty-manager");
        const list = role && all.some((m) => m.role === role) ? all.filter((m) => m.role === role) : all;
        if (!list.length) missing.push({ label, why: "Nobody is on call in this shift (NOC › Shifts & on-call)" });
        for (const m of list) add(await recipientOfMember(m));
      } else if (t.kind === "duty-manager") {
        const dm = shifts.shiftAt(at).members.find((m) => m.role === "duty-manager");
        if (dm) add(await recipientOfMember(dm));
        else missing.push({ label, why: "The crew on shift has no duty NOC manager (NOC › Shifts & on-call)" });
      } else if (t.kind === "role") {
        if (ROLE_LABEL[t.ref]) {
          const list = shifts.shiftAt(at).members.filter((m) => m.role === t.ref);
          if (!list.length) missing.push({ label, why: `Nobody on this shift is a ${ROLE_LABEL[t.ref].toLowerCase()}` });
          for (const m of list) add(await recipientOfMember(m));
        } else {
          const list = await peopleWithRole(t.ref);
          if (!list.length) missing.push({ label, why: `Nobody has the role “${t.ref}” in Access management` });
          for (const p of list) add(p);
        }
      } else if (t.kind === "person") {
        const p = await personFor(t.ref);
        if (p) add(p);
        else missing.push({ label, why: "No longer in Microsoft Entra ID or the organisation's contacts" });
      } else if (t.kind === "group") {
        let g = null;
        try {
          g = (await import("../directory.js")).directory.group(t.ref);
        } catch {
          g = null;
        }
        if (!g) {
          missing.push({ label, why: "No longer a group in Microsoft Entra ID" });
          continue;
        }
        if (g.mail) emails.set(lower(g.mail), { name: g.displayName, address: g.mail, realEmail: g.mail, label: g.displayName });
        for (const id of (g.memberIds ?? []).slice(0, 50)) {
          const p = await personFor(`user:${id}`);
          if (p) add({ ...p, viaGroupMail: Boolean(g.mail) });
        }
      } else if (t.kind === "email") emails.set(lower(t.ref), { name: t.label || t.ref, address: t.ref, realEmail: t.ref, label: t.label || t.ref });
      else if (t.kind === "phone") phones.set(t.ref, { name: t.label || t.ref, phone: t.ref, label: t.label || t.ref });
      else if (t.kind === "agent") {
        if (AGENTS[t.ref]) agents.push({ key: t.ref, name: AGENTS[t.ref].name });
        else missing.push({ label, why: "That AI agent is not installed" });
      }
    }
    return { people: [...people.values()], emails: [...emails.values()], phones: [...phones.values()], agents, missing };
  }

  /** What the people get about an alert at a level (the wording is Admin › Messages'). */
  message(alert, level, { levelNumber = 1, repeat = false, test = false } = {}) {
    const t = alertMessages.get();
    const where = [alert.resource?.name, alert.resource?.site].filter(Boolean).join(" · ") || alert.source?.name || "";
    const vars = { organisation: config.hotel.name, id: alert.id, title: alert.title, severity: SEVERITY_LABEL[alert.severity] ?? alert.severity, where, source: alert.source?.name ?? "", level: String(levelNumber), levelName: level.name, count: String(alert.count ?? 1), since: clockOf(Date.parse(alert.createdAt) || Date.now()), link: alertLink(alert.id) };
    const mark = test ? "Test · " : repeat ? "Reminder · " : "";
    const facts = [
      ["Alert", `${alert.id} · ${alert.title}`],
      ["Severity", vars.severity],
      alert.resource?.name ? ["Resource", where] : null,
      alert.service ? ["Service", alert.service] : null,
      ["Raised by", `${alert.source?.name ?? "A monitoring tool"} at ${vars.since}`],
      (alert.count ?? 1) > 1 ? ["Fired", `${alert.count} times`] : null,
      ["Escalation", `Level ${levelNumber} · ${level.name}`],
    ].filter(Boolean);
    return {
      subject: `${mark}${line(t.subject, vars)}`,
      heading: line(t.heading, vars),
      subheading: `Level ${levelNumber} · ${level.name}`,
      blocks: [...paragraphs(t.intro, vars), { type: "facts", rows: facts }, alert.agent?.summary ? { type: "callout", tone: "info", title: `${alert.agent.by ?? "The NOC agent"}'s triage`, text: clip(alert.agent.summary, 900) } : null, { type: "paragraph", text: vars.link }].filter(Boolean),
      text: `${mark}${fill(t.text, vars)}`.slice(0, 480),
      summary: `${mark}${line(t.cardSummary, vars)}`,
      callGoal: fill(t.callGoal, vars),
      card: {
        kicker: `${test ? "Test · " : ""}NOC alert · level ${levelNumber}`,
        title: alert.title,
        subtitle: where,
        status: vars.severity,
        tone: alert.severity === "critical" ? "Attention" : alert.severity === "major" ? "Warning" : "Accent",
        line: clip(alert.description, 300) || null,
        facts,
        links: [["Open the alert", vars.link]],
        footer: `${alert.id} · ${config.hotel.product ?? ""}`.replace(/ · $/, ""),
      },
    };
  }

  /**
   * Tells a level's people about an alert on the level's channels (and hands it to its AI agents): one delivery per
   * recipient and channel, { to, channel, ok, detail }. Quiet hours hold texts and calls below critical.
   */
  async deliver(alert, level, { now = Date.now(), repeat = false, test = false, levelNumber = 1, policy = null } = {}) {
    const t = await this.targetsOf(level.notify ?? [], { at: now });
    const quiet = !test && policy?.quietHours && alert.severity !== "critical" && inQuietHours(policy.quietHours, now);
    const m = this.message(alert, level, { levelNumber, repeat, test });
    const out = [];
    for (const a of t.agents) out.push(test ? { to: `${a.name} (AI agent)`, channel: "agent", ok: true, detail: "Would triage the alert" } : await this.#toAgent(alert, a));
    // Notifying people switched off (a copy that is not the hosted app, by default): recorded on the alert, not sent.
    if (!test && !alertSetting("notify", false)) {
      const names = [...new Set([...t.people.map((p) => p.name), ...t.emails.map((e) => e.label), ...t.phones.map((p) => p.label)])];
      if (names.length && (level.channels ?? []).length) out.push({ to: names.join(", "), channel: null, ok: false, held: true, detail: "not sent: notifying people is off (Admin › NOC & alerts › Notify people)" });
      for (const x of t.missing) out.push({ to: x.label, channel: null, ok: false, detail: x.why });
      return out;
    }
    const jobs = [];
    for (const channel of level.channels ?? []) {
      const list = reach(channel, t);
      // The people of the level this channel cannot reach are named, with why.
      for (const p of t.people) if (!reaches(channel, p)) out.push({ to: p.name, channel, ok: false, detail: UNREACHABLE[channel] });
      if (!list.length) continue;
      if (quiet && LOUD.has(channel)) {
        out.push({ to: list.map((x) => x.label).join(", "), channel, ok: false, held: true, detail: `Held: quiet hours ${policy.quietHours.from}–${policy.quietHours.to} (critical alerts are never held)` });
        continue;
      }
      for (const to of list.slice(0, MAX_PER_CHANNEL))
        jobs.push(
          withTimeout(Promise.resolve().then(() => this.senders[channel](to, m, { alert, test, level })), 25_000, CHANNEL_NAME[channel])
            .catch((error) => ({ ok: false, detail: error.message }))
            .then((r) => ({ to: to.label, channel, ok: Boolean(r?.ok), detail: clip(r?.detail, 200) || null, ...(r?.ref ? { ref: clip(r.ref, 80) } : {}) })),
        );
    }
    out.push(...(await Promise.all(jobs)));
    for (const x of t.missing) out.push({ to: x.label, channel: null, ok: false, detail: x.why });
    return out;
  }

  /** An AI agent at a level: the alert is handed to it to triage (once). */
  async #toAgent(alert, a) {
    try {
      const { alertCentre } = await import("./alert-centre.js");
      const state = alertCentre.raw(alert.id)?.agent?.triage;
      if (state === "running" || state === "done") return { to: `${a.name} (AI agent)`, channel: "agent", ok: true, detail: state === "done" ? "Already triaged it" : "Triaging it" };
      alertCentre.triage(alert.id, { agent: a.key, auto: true }).catch((error) => console.warn(`[noc alerts] ${alert.id}: ${a.name}'s triage failed: ${error.message}`));
      return { to: `${a.name} (AI agent)`, channel: "agent", ok: true, detail: "Handed the alert to triage" };
    } catch (error) {
      return { to: `${a.name} (AI agent)`, channel: "agent", ok: false, detail: clip(error.message, 200) };
    }
  }

  /** The loop: every 30 seconds the alert centre escalates what is due (unref, so it never keeps the process alive). */
  start() {
    if (this.#timer) return;
    this.#timer = setInterval(() => this.tick().catch((error) => console.error("[noc alerts] the escalation loop failed:", error.message)), TICK_MS);
    this.#timer.unref?.();
  }

  stop() {
    if (this.#timer) clearInterval(this.#timer);
    this.#timer = null;
  }

  /** One turn of the loop (also what the tests call with their own clock). */
  async tick(now = Date.now()) {
    if (this.#busy) return 0;
    this.#busy = true;
    try {
      const { alertCentre } = await import("./alert-centre.js");
      return await alertCentre.escalateDue(now);
    } finally {
      this.#busy = false;
    }
  }
}

export const alertEscalation = new AlertEscalation();
