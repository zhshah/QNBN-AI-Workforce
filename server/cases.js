// Cases: one business job, end to end, across everyone it involves. An AI Orchestrator plan someone confirmed, a
// designed process whose steps ask parties outside the organisation for something, an email or a message the desks
// turn into work, or a person in the console opens a case; it ties the job's threads, missions, alerts and records
// together, names its parties (customers, partners, suppliers, regulators, the organisation's people and agents) and
// keeps what each of them owes by when (a commitment, with a short reference such as "Ref K7P3QA"). The case's AI agent
// asks for it on the party's own channel, reminds them before it is due and chases them after (working hours only,
// as Admin › Cases & parties says), tells the case owner when one is overdue or held up, captures their answers
// wherever they come from (a reply quoting the reference, their address or number, their partner agent, or their own
// update link, with no sign-in), resumes the mission step that waited for it, and closes the case only once its
// verification checklist is done (or a person says why not). The status leaders see is worked out from all of it.
import { EventEmitter } from "node:events";
import path from "node:path";
import { randomBytes } from "node:crypto";
import { config } from "./config.js";
import { callbackBase } from "./addresses.js";
import { readJson, writeQueue } from "./store.js";
import { settings } from "./settings.js";
import { platformEvents } from "./platform-events.js";
import { auditLog } from "./audit-log.js";
import { AGENTS } from "./personas.js";
import { chatText } from "./azure.js";
import { DAY, dueText, HHMM, HOUR, localDay, localParts, MINUTE, minutesOf, nextWorkingTime, WEEKDAYS, zonedTime, zoneOf } from "./case-time.js";
import { asks, emailKey, isRef, newRef, phoneKey, plausibleReply, readReply, refCodesIn } from "./case-replies.js";
import { findLink, issueLink, liveLinks } from "./party-links.js";
import { channelFor, deliver, reachOf, tellOwner, thanksFor } from "./case-channels.js";

export const CASES_FILE = process.env.CASES_FILE || path.join(import.meta.dirname, "..", "data", "cases.json");
export const CASES_ARCHIVE_FILE = process.env.CASES_ARCHIVE_FILE || path.join(import.meta.dirname, "..", "data", "cases-archive.json");
export const AREA = "Cases & parties";
const TICK_MS = 60_000;
const ARCHIVE_EVERY_MS = 3_600_000;
const MAX_CASES = 2_000;
const MAX_ARCHIVE = 5_000;
const MAX_TIMELINE = 300;
const MAX_PARTIES = 30;
const MAX_COMMITMENTS = 60;
const MAX_LINKS_PER_PARTY = 10;

export const KINDS = [
  { value: "service-order", label: "Service order" },
  { value: "fault", label: "Fault" },
  { value: "complaint", label: "Complaint" },
  { value: "change", label: "Change" },
  { value: "request", label: "Request" },
  { value: "other", label: "Other" },
];
export const PRIORITIES = ["critical", "high", "normal", "low"];
export const ROLES = [
  { value: "customer", label: "Customer" },
  { value: "partner", label: "Partner" },
  { value: "supplier", label: "Supplier" },
  { value: "internal", label: "Our people" },
  { value: "regulator", label: "Regulator or authority" },
  { value: "agent", label: "AI agent" },
];
export const PARTY_KINDS = ["external", "person", "agent"];
export const CHANNELS = ["email", "whatsapp", "sms", "a2a", "teams", "call", "link"];
export const ORIGINS = ["orchestrator", "mission", "email", "whatsapp", "sms", "call", "alert", "order", "a2a", "manual"];
export const STATUSES = ["open", "waiting", "at-risk", "overdue", "resolved", "closed", "cancelled"];
const KIND_SET = new Set(KINDS.map((k) => k.value));
const ROLE_SET = new Set(ROLES.map((r) => r.value));
const OPEN = new Set(["requested", "acknowledged", "in-progress", "overdue"]);
const SETTLED = new Set(["done", "declined", "cancelled"]);
const LIVE = new Set(["open", "waiting", "at-risk", "overdue"]);
const ENDED = new Set(["closed", "cancelled"]);
const VIA = new Set(["email", "whatsapp", "sms", "a2a", "link", "manual"]);
const VIA_WORD = { email: "by email", whatsapp: "on WhatsApp", sms: "by SMS", a2a: "through their AI agent (A2A)", link: "on their update link", manual: "by phone or in person", teams: "in Microsoft Teams", call: "by phone" };
const CHANNEL_WORD = { email: "email", whatsapp: "WhatsApp", sms: "SMS", a2a: "their AI agent (A2A)", teams: "Microsoft Teams", call: "phone", link: "their update link" };
const ROLE_WORD = Object.fromEntries(ROLES.map((r) => [r.value, r.label.toLowerCase()]));
const ID = { case: /^CS-[0-9A-F]{6}$/, party: /^PT-[0-9A-F]{6}$/, commitment: /^CM-[0-9A-F]{6}$/, thread: /^TH-[0-9A-F]{6}$/, mission: /^WF-[0-9A-F]{6}$/, alert: /^[A-Z]{2,5}-[0-9A-Z-]{3,24}$/ };
const RECORD_SYSTEMS = new Set(["d365", "qnbn"]);
const RECORD_KINDS = new Set(["case", "workorder", "opportunity", "ticket", "order", "complaint"]);
const MISSION_FINAL = new Set(["completed", "cancelled", "rejected"]);

const nowIso = () => new Date().toISOString();
const clip = (value, max) => String(value ?? "").replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
const lower = (value) => String(value ?? "").trim().toLowerCase();
const bad = (message, status = 400, extra = {}) => Object.assign(new Error(message), { status, ...extra });
const isoOf = (value) => {
  if (value == null || value === "") return null;
  const ms = Date.parse(String(value));
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
};
const ms = (iso) => Date.parse(iso ?? "");
const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
/** The first sentence of a message, as what it asks (a WhatsApp or SMS has no subject). */
const firstSentence = (text) => clip(String(text ?? "").split(/(?<=[.!?])\s+/)[0], 200);
const round1 = (n) => Math.round(n * 10) / 10;
const pct = (part, whole) => (whole ? Math.round((part / whole) * 100) : null);
const mean = (values) => (values.length ? values.reduce((s, v) => s + v, 0) / values.length : null);
// A party's update link is opened outside the network (Front Door's address while the console is private).
const baseUrl = () => callbackBase();

// ---------- what a Global Administrator sets (Admin › Cases & parties) ----------

const DEFAULT_WINDOWS = [
  { role: "customer", hours: 24 },
  { role: "partner", hours: 8 },
  { role: "supplier", hours: 8 },
  { role: "internal", hours: 4 },
  { role: "regulator", hours: 72 },
  { role: "agent", hours: 1 },
];
const DEFAULT_CHECKLISTS = [
  { kind: "fault", checks: "Service restored and tested\nCustomer confirmed\nRoot cause recorded" },
  { kind: "service-order", checks: "Delivered and tested\nCustomer accepted\nBilling started" },
  { kind: "complaint", checks: "Customer told the outcome\nFix confirmed" },
  { kind: "change", checks: "Change verified\nNo customer impact" },
  { kind: "request", checks: "Done as asked" },
];

export const caseRules = settings.define({
  id: "cases.rules",
  title: "Chasing, escalation and verification",
  area: AREA,
  description: "How a case's AI agent follows up what customers, partners, suppliers and the organisation's people owe it: a reminder before it is due, chases at and after the due time in working hours, the owner told when it is overdue, the time each kind of party has to answer, how long their update links work, and what must be checked before a case closes.",
  read: "admin",
  fields: [
    { key: "reminderPct", label: "Remind before it is due", type: "number", integer: true, min: 0, max: 90, unit: "% of the time given", default: 25, help: "A request given 8 hours is reminded 2 hours before it is due. 0: no reminder." },
    { key: "reminderMinHours", label: "Remind at least", type: "number", min: 0, max: 72, unit: "hours before it is due", default: 1 },
    { key: "chaseAtDue", label: "Chase when it falls due", type: "toggle", default: true },
    { key: "chaseEveryHours", label: "Then chase every", type: "number", min: 0.25, max: 168, unit: "hours", default: 4 },
    { key: "maxChases", label: "Chase at most", type: "number", integer: true, min: 0, max: 10, unit: "times", default: 3, help: "Then only the owner follows up." },
    { key: "workingHoursOnly", label: "Remind and chase in working hours only", type: "toggle", default: true, help: "In the organisation's time zone (Admin › Organisation). The owner is told whenever it happens." },
    { key: "workDays", label: "Working days", type: "tags", options: WEEKDAYS, default: ["sun", "mon", "tue", "wed", "thu"] },
    { key: "workFrom", label: "Working hours from", type: "text", max: 5, pattern: HHMM, patternHelp: "a time such as 08:00", required: true, default: "08:00" },
    { key: "workTo", label: "Working hours until", type: "text", max: 5, pattern: HHMM, patternHelp: "a time such as 17:00", required: true, default: "17:00" },
    { key: "graceHours", label: "Overdue after", type: "number", min: 0, max: 72, unit: "hours past the due time", default: 1 },
    { key: "escalate", label: "Tell the case owner when a commitment is overdue or held up", type: "toggle", default: true, help: "A person who owns the case; a case an AI agent owns tells the person who opened it, else the edition's hand-off contact." },
    { key: "escalateVia", label: "Tell them by", type: "tags", options: [{ value: "email", label: "Email" }, { value: "teams", label: "Microsoft Teams" }], default: ["email", "teams"] },
    { key: "riskHours", label: "At risk within", type: "number", min: 0, max: 720, unit: "hours of the case's due time", default: 8 },
    { key: "linkDays", label: "Update links work for", type: "number", integer: true, min: 1, max: 90, unit: "days", default: 14 },
    { key: "linkInMessages", label: "Put the party's update link in requests and chases", type: "toggle", default: true, help: "A page where they answer without signing in (email, WhatsApp and SMS)." },
    {
      key: "windows",
      label: "Time a party has to answer",
      type: "list",
      unique: "role",
      max: 6,
      addLabel: "Add a role",
      help: "When a request gives no due time.",
      fields: [
        { key: "role", label: "Party", type: "select", options: ROLES, default: "partner" },
        { key: "hours", label: "Hours", type: "number", min: 0.25, max: 2160, unit: "hours", default: 8 },
      ],
      default: DEFAULT_WINDOWS,
    },
    {
      key: "checklists",
      label: "Verified before a case closes",
      type: "list",
      unique: "kind",
      max: 6,
      addLabel: "Add a kind of case",
      help: "One check per line. A case closes when every check is done, or a person gives the reason it closes without them.",
      fields: [
        { key: "kind", label: "Kind of case", type: "select", options: KINDS, default: "request" },
        { key: "checks", label: "Checks", type: "text", multiline: true, max: 1000, default: "Done as asked" },
      ],
      default: DEFAULT_CHECKLISTS,
    },
    { key: "autoResolve", label: "Resolve a case when all its work is done", type: "toggle", default: true, help: "Every commitment done and every mission of it finished: the case shows as resolved until it is verified and closed." },
    { key: "autoClose", label: "Close a resolved case when nothing is left to check", type: "toggle", default: false },
    { key: "keepDays", label: "Keep closed cases for", type: "number", integer: true, min: 30, max: 3650, unit: "days", default: 180, help: "Then they move to the archive." },
  ],
  validate: (v) => {
    const errors = [];
    const from = minutesOf(v.workFrom);
    const to = minutesOf(v.workTo);
    if (v.workingHoursOnly && !v.workDays.length) errors.push("Working days: keep at least one, or chase at any time");
    if (from != null && to != null && from >= to) errors.push("Working hours: they end after they start");
    return errors;
  },
});

/** A role's time to answer, in hours. */
const windowOf = (role, rules) => rules.windows.find((w) => w.role === role)?.hours ?? 24;

/** The verification a new case of this kind starts with. */
function checklistFor(kind, rules = caseRules.get()) {
  const lines = String(rules.checklists.find((c) => c.kind === kind)?.checks ?? "")
    .split("\n")
    .map((s) => clip(s, 120))
    .filter(Boolean)
    .slice(0, 12);
  return { required: lines.length > 0, checks: lines.map((label, i) => ({ id: `VC-${i + 1}`, label, done: false, by: null, at: null, evidence: null })), verifiedAt: null, verifiedBy: null };
}

// ---------- platform events (they reach the audit log as category "case") ----------

const f = (key, label, type = "text") => ({ key, label, type });
const CASE_FIELDS = [f("caseId", "Case ID (CS-…)"), f("title", "What the job is"), f("kind", "Kind: service-order, fault, complaint, change, request or other"), f("priority", "Priority: critical, high, normal or low"), f("customer", "Customer"), f("owner", "Owner")];
const PARTY_FIELDS = [f("commitmentId", "Commitment ID (CM-…)"), f("ref", "Its reference (what a reply quotes)"), f("party", "Who owes it"), f("organisation", "Their organisation"), f("role", "Their role: customer, partner, supplier, internal, regulator or agent")];
platformEvents.define({
  type: "case.opened",
  module: "Cases",
  title: "A case was opened",
  description: "A business job became a case: from an AI Orchestrator plan someone confirmed, a designed process that asks parties for something, an email or message a desk took on, an alert, or a person.",
  fields: [...CASE_FIELDS, f("origin", "Where it came from: orchestrator, mission, email, whatsapp, sms, call, alert, order, a2a or manual"), f("originRef", "The thread, mission or alert it came from"), f("dueAt", "Due", "date"), f("parties", "Parties", "number")],
  sample: { caseId: "CS-7F3A92", title: "Ooredoo: 12 new 5G tower links in Lusail by January", kind: "service-order", priority: "high", customer: "Ooredoo", owner: "Hamad Saleh", origin: "orchestrator", originRef: "TH-4K2P9Q", dueAt: "2027-01-15T14:00:00.000Z", parties: 4 },
});
platformEvents.define({
  type: "case.commitment-requested",
  module: "Cases",
  title: "A party was asked for something",
  description: "A case asked a customer, partner, supplier or colleague for something by a due time, with its reference: by email, WhatsApp, SMS, their partner agent (A2A), Microsoft Teams or their update link.",
  fields: [f("caseId", "Case ID (CS-…)"), ...PARTY_FIELDS, f("what", "What they are asked"), f("channel", "Channel: email, whatsapp, sms, a2a, teams, call or link"), f("dueAt", "Due", "date"), f("missionId", "The mission step that asked (WF-…)")],
  sample: { caseId: "CS-7F3A92", commitmentId: "CM-1B2C3D", ref: "K7P3QA", party: "Eng. Tariq Mansour", organisation: "Gulf FiberWorks", role: "partner", what: "Confirm the splicing crew and its arrival time for MH-114", channel: "a2a", dueAt: "2026-11-27T15:00:00.000Z", missionId: "WF-3F9A21" },
});
platformEvents.define({
  type: "case.reply-received",
  module: "Cases",
  title: "A party answered",
  description: "A party's answer to what a case asked, captured from their email, WhatsApp, SMS, partner agent or update link (or recorded by a person): done, in progress or held up, with an ETA and a note.",
  fields: [f("caseId", "Case ID (CS-…)"), ...PARTY_FIELDS, f("via", "How: email, whatsapp, sms, a2a, link or manual"), f("status", "What they said: done, in-progress or blocked"), f("eta", "When they say it will be done", "date"), f("note", "Their words, short"), f("resumed", "A mission step waiting for it carried on", "boolean")],
  sample: { caseId: "CS-7F3A92", commitmentId: "CM-1B2C3D", ref: "K7P3QA", party: "Eng. Tariq Mansour", organisation: "Gulf FiberWorks", role: "partner", via: "whatsapp", status: "in-progress", eta: "2026-11-27T11:30:00.000Z", note: "Crew B on site at 14:30", resumed: true },
});
platformEvents.define({
  type: "case.commitment-overdue",
  module: "Cases",
  title: "A party is overdue",
  description: "What a party owes a case is past its due time and the grace after it, not done: the case owner is told.",
  fields: [f("caseId", "Case ID (CS-…)"), ...PARTY_FIELDS, f("what", "What they were asked"), f("dueAt", "Due", "date"), f("overdueMinutes", "Minutes past due", "number"), f("chases", "Times chased", "number"), f("escalatedTo", "Who was told")],
  sample: { caseId: "CS-7F3A92", commitmentId: "CM-1B2C3D", ref: "K7P3QA", party: "Public Works Authority (Ashghal)", organisation: "Ashghal", role: "regulator", what: "Issue the road-opening permit for Lusail Marina", dueAt: "2026-11-27T09:00:00.000Z", overdueMinutes: 75, chases: 2, escalatedTo: "Hamad Saleh" },
});
platformEvents.define({
  type: "case.closed",
  module: "Cases",
  title: "A case was closed",
  description: "A case ended: closed with its outcome once verified (or with a person's reason to close without every check), or cancelled.",
  fields: [...CASE_FIELDS.slice(0, 3), f("status", "closed or cancelled"), f("outcome", "Outcome"), f("onTime", "Closed by its due time", "boolean"), f("cycleHours", "Hours from opened to closed", "number"), f("override", "Closed without every check", "boolean"), f("reason", "Why it closed without every check"), f("notDone", "The checks not done"), f("closedBy", "Who closed it")],
  sample: { caseId: "CS-7F3A92", title: "Fibre cut on LUS-WB-02 at km 2.4", kind: "fault", status: "closed", outcome: "Restored and tested", onTime: true, cycleHours: 6.8, override: false, reason: null, notDone: null, closedBy: "Hamad Saleh" },
});

// ---------- who does what ----------

/** Who acted, as a timeline entry names them. */
function actorOf(identity) {
  if (!identity) return { by: null, byKind: "system" };
  if (identity.kind === "service") return { by: identity.name, byKind: "agent" };
  return { by: identity.name ?? "A person", byKind: "person" };
}
const agentActor = (key) => ({ by: AGENTS[key]?.name ?? "The AI workforce", byKind: "agent" });
/** A person as a case owner: { kind: "person", id, name, upn }. */
const personOwner = (identity) => ({ kind: "person", id: identity?.id ?? identity?.upn ?? null, name: identity?.name ?? "A person", upn: identity?.upn ?? null });
/** Whether a case's owner is this person. */
function isMine(owner, identity) {
  if (!owner || owner.kind !== "person" || !identity) return false;
  if (owner.id && (owner.id === identity.id || lower(owner.id) === lower(identity.upn))) return true;
  if (owner.upn && lower(owner.upn) === lower(identity.upn)) return true;
  return !owner.id && !owner.upn && owner.name === identity.name;
}
const partyName = (p) => p?.org || p?.name || "The party";
/** Whether what a party owes waits on someone outside the case's own team. */
const othersOwe = (p) => Boolean(p) && p.role !== "internal" && p.role !== "agent";
const pendingAsk = (cm) => cm.request?.outcome === "pending";
const askedAt = (cm) => ms(cm.request?.at) || ms(cm.requestedAt);

// ---------- what a person sends, checked ----------

function customerFrom(input, errors) {
  if (input == null || input === "") return null;
  const name = clip(typeof input === "string" ? input : input.name, 120);
  if (!name) {
    errors.push("Customer: a name");
    return null;
  }
  return { id: clip(typeof input === "object" ? input.id : null, 80) || null, name };
}

function ownerFrom(input, errors) {
  const kind = input?.kind === "agent" ? "agent" : "person";
  const name = clip(input?.name, 120);
  if (kind === "agent") {
    const key = clip(input?.id, 40);
    if (!AGENTS[key]) {
      errors.push("Owner: an AI agent of this edition");
      return null;
    }
    return { kind, id: key, name: AGENTS[key].name };
  }
  if (!name) {
    errors.push("Owner: a person's name");
    return null;
  }
  return { kind, id: clip(input?.id, 120) || null, name, upn: clip(input?.upn, 200) || null };
}

function contactFrom(input = {}, errors, where) {
  const out = {};
  if (input.email) {
    const e = emailKey(input.email);
    if (!e) errors.push(`${where}: the email address is not one`);
    out.email = e;
  }
  for (const k of ["phone", "whatsapp"]) {
    if (!input[k]) continue;
    const p = phoneKey(input[k]);
    if (!p) errors.push(`${where}: the ${k === "phone" ? "mobile number" : "WhatsApp number"} needs its country code (+974…)`);
    out[k] = p;
  }
  if (input.a2a) {
    const id = clip(input.a2a, 60);
    if (!/^[\w-]{2,60}$/.test(id)) errors.push(`${where}: the partner agent is not one of the Agent Mesh's`);
    out.a2a = id;
  }
  return out;
}

function partyFrom(input, errors, where = "Party") {
  const role = input?.role ?? "partner";
  if (!ROLE_SET.has(role)) errors.push(`${where}: role is one of ${ROLES.map((r) => r.value).join(", ")}`);
  const kind = input?.kind ?? (role === "internal" ? "person" : role === "agent" ? "agent" : "external");
  if (!PARTY_KINDS.includes(kind)) errors.push(`${where}: kind is external, person or agent`);
  const name = clip(input?.name, 120);
  if (name.length < 2) errors.push(`${where}: a name`);
  const org = clip(input?.org, 120) || null;
  const contact = contactFrom(input?.contact ?? {}, errors, where);
  const ref = clip(input?.ref, 120) || null;
  return { role, kind, name, org, contact, ref };
}

function linksFrom(input, errors) {
  const links = { threads: [], missions: [], alerts: [], records: [] };
  if (!input) return links;
  const ids = (list, pattern, label) =>
    (Array.isArray(list) ? list : []).slice(0, 20).map((x) => {
      const id = clip(x, 40).toUpperCase();
      if (!pattern.test(id)) errors.push(`Links: ${clip(x, 20)} is not ${label}`);
      return id;
    });
  links.threads = ids(input.threads, ID.thread, "a conversation (TH-…)");
  links.missions = ids(input.missions, ID.mission, "a mission (WF-…)");
  links.alerts = ids(input.alerts, ID.alert, "an alert");
  links.records = (Array.isArray(input.records) ? input.records : []).slice(0, 20).map((r) => {
    const rec = { system: r?.system, kind: r?.kind, id: clip(r?.id, 60), label: clip(r?.label, 120) || null };
    if (!RECORD_SYSTEMS.has(rec.system) || !RECORD_KINDS.has(rec.kind) || !rec.id) errors.push("Links: a record is { system: d365 or qnbn, kind, id, label }");
    return rec;
  });
  return links;
}

/** A time a person gave: ISO, or a local "YYYY-MM-DDTHH:MM" (a date-time field) in the organisation's time zone. */
function timeFrom(value) {
  const text = String(value ?? "").trim();
  const local = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})$/.exec(text);
  if (local) return new Date(zonedTime(Number(local[1]), Number(local[2]), Number(local[3]), Number(local[4]) * 60 + Number(local[5]))).toISOString();
  return isoOf(text);
}

// ---------- the view (what the console reads) ----------

function commitmentStatus(cm, now, graceMs) {
  return OPEN.has(cm.status) && !pendingAsk(cm) && ms(cm.dueAt) + graceMs < now ? "overdue" : cm.status;
}

function statusOf(c, commitments, byId, now, riskMs) {
  if (c.state !== "active") return c.state;
  const due = ms(c.dueAt);
  const open = commitments.filter((x) => OPEN.has(x.status) && !pendingAsk(x));
  if ((Number.isFinite(due) && now > due) || open.some((x) => x.status === "overdue")) return "overdue";
  if (Number.isFinite(due) && due - now <= riskMs) return "at-risk";
  if (open.some((x) => x.reply?.fields?.eta && ms(x.reply.fields.eta) > ms(x.dueAt))) return "at-risk";
  if (open.length && open.every((x) => othersOwe(byId.get(x.partyId)))) return "waiting";
  return "open";
}

/** A case for the console: its derived status, time left, who it waits on and each party's update link (never the token). */
function caseView(c, tokens, { now = Date.now(), rules = caseRules.get(), lite = false } = {}) {
  const graceMs = rules.graceHours * HOUR;
  const riskMs = rules.riskHours * HOUR;
  const byId = new Map(c.parties.map((p) => [p.id, p]));
  const commitments = c.commitments.map(({ taskRequestId, exchanges, ...cm }) => ({ ...cm, status: commitmentStatus(cm, now, graceMs) }));
  const status = statusOf(c, commitments, byId, now, riskMs);
  const due = ms(c.dueAt);
  const ended = c.state !== "active";
  const closedAt = ms(c.closedAt ?? c.resolvedAt);
  const waitingOn = commitments
    .filter((cm) => OPEN.has(cm.status) && !pendingAsk(cm) && othersOwe(byId.get(cm.partyId)))
    .map((cm) => {
      const p = byId.get(cm.partyId);
      return { partyId: cm.partyId, commitmentId: cm.id, name: partyName(p), person: p?.name ?? null, role: p?.role ?? null, what: cm.what, dueAt: cm.dueAt, overdue: cm.status === "overdue" };
    });
  const parties = c.parties.map((p) => {
    const live = liveLinks(tokens, c.id, p.id, now);
    return { ...p, link: live.length ? { active: live.length, expiresAt: live.map((t) => t.expiresAt).sort().at(-1), lastUsedAt: live.map((t) => t.lastUsedAt).filter(Boolean).sort().at(-1) ?? null } : null };
  });
  return {
    id: c.id,
    title: c.title,
    kind: c.kind,
    status,
    priority: c.priority,
    customer: c.customer,
    owner: c.owner,
    agent: c.agent ? { key: c.agent, name: AGENTS[c.agent]?.name ?? c.agent } : null,
    createdAt: c.createdAt,
    updatedAt: c.updatedAt,
    dueAt: c.dueAt,
    closedAt: c.closedAt,
    resolvedAt: c.resolvedAt ?? null,
    origin: c.origin,
    links: c.links,
    parties,
    commitments,
    ...(lite ? {} : { timeline: c.timeline }),
    verification: c.verification,
    sla: {
      dueAt: c.dueAt ?? null,
      remainingMin: Number.isFinite(due) && !ended ? Math.round((due - now) / MINUTE) : null,
      atRisk: Number.isFinite(due) && !ended && due >= now && due - now <= riskMs,
      breached: Number.isFinite(due) && (ended ? Number.isFinite(closedAt) && closedAt > due : now > due),
    },
    summary: c.summary ?? null,
    summaryAt: c.summaryAt ?? null,
    summaryBy: c.summaryBy ?? null,
    closure: c.closure ?? null,
    waitingOn,
  };
}

const URGENCY = { overdue: 0, "at-risk": 1, open: 2, waiting: 3, resolved: 4, closed: 5, cancelled: 6 };
const PRIORITY_RANK = { critical: 0, high: 1, normal: 2, low: 3 };
function byUrgency(a, b) {
  return (URGENCY[a.status] ?? 9) - (URGENCY[b.status] ?? 9) || (PRIORITY_RANK[a.priority] ?? 9) - (PRIORITY_RANK[b.priority] ?? 9) || (ms(a.dueAt) || Infinity) - (ms(b.dueAt) || Infinity) || String(b.updatedAt).localeCompare(String(a.updatedAt));
}

/** A case as kept, with every list in place (a file written by an older version reads as a current one). */
function kept(c) {
  return {
    ...c,
    links: { threads: [], missions: [], alerts: [], records: [], ...(c.links ?? {}) },
    parties: c.parties ?? [],
    commitments: (c.commitments ?? []).map((cm) => ({ chases: [], ...cm })),
    timeline: c.timeline ?? [],
    verification: c.verification ?? { required: false, checks: [], verifiedAt: null, verifiedBy: null },
    missionStates: c.missionStates ?? {},
    state: c.state ?? "active",
  };
}

/** A simple summary from the facts, when the AI cannot write one. */
function factsSummary(v) {
  const done = v.commitments.filter((cm) => cm.status === "done").length;
  const late = v.commitments.filter((cm) => cm.status === "overdue");
  const waiting = v.waitingOn.slice(0, 3).map((w) => `${w.name} (${w.what}, due ${dueText(w.dueAt)})`);
  const state = { open: "is open", waiting: "is waiting on others", "at-risk": "is at risk of missing its due time", overdue: "is overdue", resolved: "is resolved and waits for its checks", closed: "is closed", cancelled: "was cancelled" }[v.status] ?? `is ${v.status}`;
  return [
    `${v.title} ${state}${v.dueAt ? ` (due ${dueText(v.dueAt)})` : ""}.`,
    v.commitments.length ? `${done} of ${plural(v.commitments.length, "commitment")} ${done === 1 ? "is" : "are"} done${late.length ? `; ${late.length} overdue` : ""}.` : "Nobody has been asked for anything yet.",
    waiting.length ? `It waits on ${waiting.join("; ")}.` : null,
    v.verification.required ? `${v.verification.checks.filter((x) => x.done).length} of ${v.verification.checks.length} checks are done.` : null,
  ]
    .filter(Boolean)
    .join(" ");
}

// ---------- the store and the work ----------

class Cases extends EventEmitter {
  #cases = [];
  #tokens = [];
  #loaded = false;
  #write = writeQueue(CASES_FILE, "cases");
  #archive = writeQueue(CASES_ARCHIVE_FILE, "cases archive");
  #timer = null;
  #ticking = false;
  #archivedAt = 0;
  #listening = false;
  // The engine each mission runs on (a test's own; the app's when none is known): a reply resumes the step there.
  #engines = new Map();
  #seen = new Set();

  constructor() {
    super();
    this.setMaxListeners(0);
  }

  /** Whether the store is read: before that (a test that never loads it) nothing is recorded, sent or written. */
  get ready() {
    return this.#loaded;
  }

  async load() {
    const data = await readJson(CASES_FILE);
    this.#cases = data?.version === 1 && Array.isArray(data.cases) ? data.cases.map(kept) : [];
    this.#tokens = Array.isArray(data?.tokens) ? data.tokens : [];
    this.#loaded = true;
  }

  /** Chases and overdue checks every minute; follows the missions, people's tasks, partner agents and the inbox. */
  start({ tickMs = TICK_MS } = {}) {
    if (!this.#timer) {
      this.#timer = setInterval(() => this.tick().catch((error) => console.error("[cases] could not follow up:", error.message)), tickMs);
      this.#timer.unref?.();
    }
    if (this.#listening) return;
    this.#listening = true;
    const warn = (what) => (error) => console.error(`[cases] ${what}:`, error.message);
    import("./workflows.js").then(({ workflows }) => workflows.on("workflow", (w) => this.#onMission(w))).catch(warn("missions"));
    import("./agent-access.js").then(({ agentAccess }) => agentAccess.on("decided", (r) => this.#onDecided(r).catch(warn("a person's task")))).catch(warn("tasks"));
    import("./agent-mesh.js").then(({ agentMesh }) => agentMesh.on("exchange", (ex) => this.#onExchange(ex).catch(warn("a partner agent's answer")))).catch(warn("agent mesh"));
    import("./inbox.js").then(({ inbox }) => inbox.on("message", (m) => this.#onInbox(inbox, m).catch(warn("an email")))).catch(warn("inbox"));
  }

  stop() {
    clearInterval(this.#timer);
    this.#timer = null;
  }

  #persist() {
    if (!this.#loaded) return Promise.resolve();
    return this.#write(JSON.stringify({ version: 1, cases: this.#cases, tokens: this.#tokens }, null, 1));
  }

  #changed(c, type = "updated") {
    if (c) c.updatedAt = nowIso();
    this.#persist();
    this.emit("change", { caseId: c?.id ?? null, type });
  }

  #note(c, kind, text, { by = null, byKind = "system", partyId = null, ref = null, ...extra } = {}) {
    c.timeline.push({ at: nowIso(), kind, by, byKind, partyId, text: clip(text, 400), ref, ...extra });
    if (c.timeline.length > MAX_TIMELINE) c.timeline = c.timeline.slice(-MAX_TIMELINE);
  }

  #newId(prefix, taken) {
    for (;;) {
      const id = `${prefix}-${randomBytes(3).toString("hex").toUpperCase()}`;
      if (!taken.some((x) => x.id === id)) return id;
    }
  }

  #case(id) {
    const c = ID.case.test(String(id ?? "")) ? this.#cases.find((x) => x.id === id) : null;
    if (!c) throw bad("Case not found", 404);
    return c;
  }

  /** A case that can still change (not closed or cancelled). */
  #live(id) {
    const c = this.#case(id);
    if (ENDED.has(c.state)) throw bad(`This case is ${c.state}: reopen it first`, 409);
    return c;
  }

  #need() {
    if (!this.#loaded) throw bad("Cases are not available yet", 503);
  }

  #view(c, options) {
    return caseView(c, this.#tokens, options);
  }

  #publish(type, c, data, { actor = null, summary = null } = {}) {
    platformEvents.publish(type, { caseId: c.id, ...data }, { source: "cases", subject: { kind: "case", id: c.id, name: c.title }, actor, correlationId: c.id, summary });
  }

  // ---- reading ----

  /** The board: cases (without their timelines), the counts, and who the open ones wait on. */
  list(query = {}, identity = null) {
    this.#need();
    const now = Date.now();
    const rules = caseRules.get();
    const views = this.#cases.map((c) => this.#view(c, { now, rules, lite: true }));
    const live = views.filter((v) => LIVE.has(v.status));
    const week = now - 7 * DAY;
    const counts = {
      open: live.length,
      waiting: live.filter((v) => v.status === "waiting").length,
      atRisk: live.filter((v) => v.status === "at-risk").length,
      overdue: live.filter((v) => v.status === "overdue").length,
      resolved7d: views.filter((v) => (v.status === "resolved" && ms(v.resolvedAt) >= week) || (v.status === "closed" && ms(v.closedAt) >= week)).length,
      mine: live.filter((v) => isMine(v.owner, identity)).length,
    };
    let rows = views;
    const status = String(query.status ?? "").trim();
    if (status) {
      const wanted = new Set(status.split(",").map((s) => s.trim()));
      rows = rows.filter((v) => wanted.has(v.status) || (wanted.has("active") && LIVE.has(v.status)));
    }
    if (query.owner === "me") rows = rows.filter((v) => isMine(v.owner, identity));
    else if (query.owner) rows = rows.filter((v) => v.owner?.id === query.owner || lower(v.owner?.name) === lower(query.owner));
    if (query.kind) rows = rows.filter((v) => v.kind === query.kind);
    const has = (value, q) => lower(value).includes(q);
    if (query.customer) {
      const q = lower(query.customer);
      rows = rows.filter((v) => v.customer && (lower(v.customer.id) === q || has(v.customer.name, q)));
    }
    if (query.party) {
      const q = lower(query.party);
      rows = rows.filter((v) => v.parties.some((p) => p.id === query.party || has(p.org, q) || has(p.name, q)));
    }
    if (query.q) {
      const q = lower(query.q);
      rows = rows.filter((v) => [v.id, v.title, v.customer?.name, v.owner?.name, ...v.parties.flatMap((p) => [p.name, p.org]), ...v.commitments.flatMap((cm) => [cm.ref, cm.what]), ...v.links.threads, ...v.links.missions, ...v.links.alerts, ...v.links.records.map((r) => r.id)].some((x) => has(x, q)));
    }
    rows.sort(byUrgency);
    const limit = Math.max(1, Math.min(500, Number.parseInt(query.limit, 10) || 200));
    const orgs = new Map();
    for (const v of live) {
      for (const w of v.waitingOn) {
        const p = v.parties.find((x) => x.id === w.partyId);
        const key = lower(w.name);
        const row = orgs.get(key) ?? { org: w.name, name: p?.name ?? w.name, role: p?.role ?? null, open: 0, overdue: 0 };
        row.open += 1;
        row.overdue += w.overdue ? 1 : 0;
        orgs.set(key, row);
      }
    }
    return { cases: rows.slice(0, limit), total: rows.length, counts, waitingOn: [...orgs.values()].sort((a, b) => b.overdue - a.overdue || b.open - a.open || a.org.localeCompare(b.org)) };
  }

  get(id) {
    this.#need();
    return this.#view(this.#case(id));
  }

  /** The case of a thread, a mission or an alert, if one holds it (other modules link to it). */
  find({ thread = null, mission = null, alert = null } = {}) {
    if (!this.#loaded) return null;
    const c = this.#cases.find((x) => (thread && x.links.threads.includes(thread)) || (mission && x.links.missions.includes(mission)) || (alert && x.links.alerts.includes(alert)));
    return c ? this.#view(c, { lite: true }) : null;
  }

  // ---- opening and changing a case ----

  #open({ title, kind = "request", priority = "normal", dueAt = null, customer = null, owner, agent = null, parties = [], links = {}, origin, by = { by: null, byKind: "system" }, createdBy = null, opened = null }) {
    const rules = caseRules.get();
    const now = nowIso();
    const c = kept({
      id: this.#newId("CS", this.#cases),
      title: clip(title, 160) || "Case",
      kind: KIND_SET.has(kind) ? kind : "request",
      priority: PRIORITIES.includes(priority) ? priority : "normal",
      customer,
      owner,
      agent: AGENTS[agent] ? agent : owner?.kind === "agent" && AGENTS[owner.id] ? owner.id : "concierge",
      createdAt: now,
      updatedAt: now,
      dueAt,
      closedAt: null,
      resolvedAt: null,
      state: "active",
      origin,
      links: { threads: [], missions: [], alerts: [], records: [], ...links },
      verification: checklistFor(kind, rules),
      summary: null,
      closure: null,
      createdBy,
    });
    this.#note(c, "created", opened ?? `${by.by ?? "The AI workforce"} opened the case${origin?.label ? `: ${origin.label}` : ""}`, { ...by, ref: origin?.ref ?? null });
    for (const spec of parties) this.#partyFor(c, spec, by, { quiet: true });
    if (customer && !c.parties.some((p) => p.role === "customer")) this.#partyFor(c, { role: "customer", kind: "external", name: customer.name, org: customer.name, contact: {}, ref: customer.id ? `customer:${customer.id}` : null }, by, { quiet: true });
    this.#cases.unshift(c);
    if (this.#cases.length > MAX_CASES) this.#archiveSoon();
    this.#publish("case.opened", c, { title: c.title, kind: c.kind, priority: c.priority, customer: customer?.name ?? null, owner: owner?.name ?? null, origin: origin?.kind ?? "manual", originRef: origin?.ref ?? null, dueAt, parties: c.parties.length }, { actor: by.byKind === "person" ? { kind: "person", name: by.by } : { kind: "agent", name: by.by }, summary: `Case ${c.id} opened: ${c.title}` });
    this.#changed(c, "opened");
    return c;
  }

  /** A case a person opens in the console: { title, kind, priority?, customer?, dueAt?, owner?, parties?, links? }. */
  async create(input = {}, identity = null) {
    this.#need();
    const errors = [];
    const title = clip(input.title, 160);
    if (title.length < 3) errors.push("Title: say what the job is");
    const kind = input.kind ?? "request";
    if (!KIND_SET.has(kind)) errors.push(`Kind: one of ${[...KIND_SET].join(", ")}`);
    const priority = input.priority ?? "normal";
    if (!PRIORITIES.includes(priority)) errors.push(`Priority: one of ${PRIORITIES.join(", ")}`);
    const dueAt = input.dueAt == null || input.dueAt === "" ? null : timeFrom(input.dueAt);
    if (input.dueAt && !dueAt) errors.push("Due: a date and time");
    const customer = customerFrom(input.customer, errors);
    const owner = input.owner ? ownerFrom(input.owner, errors) : personOwner(identity);
    const parties = (Array.isArray(input.parties) ? input.parties : []).slice(0, MAX_PARTIES).map((p, i) => partyFrom(p, errors, `Party ${i + 1}`));
    const links = linksFrom(input.links, errors);
    if (errors.length) throw bad(errors.join(" · "), 400, { errors });
    const by = actorOf(identity);
    const c = this.#open({ title, kind, priority, dueAt, customer, owner, parties, links, origin: { kind: "manual", ref: null, label: `Opened by ${identity?.name ?? "a person"}` }, by, createdBy: personOwner(identity), opened: `${by.by ?? "A person"} opened the case` });
    return this.#view(c);
  }

  /** { title?, priority?, dueAt?, owner?, status? ("resolved" | "cancelled" | "open") }. */
  async patch(id, input = {}, identity = null) {
    this.#need();
    const c = this.#case(id);
    const by = actorOf(identity);
    const errors = [];
    const changes = [];
    if (input.title !== undefined) {
      const title = clip(input.title, 160);
      if (title.length < 3) errors.push("Title: say what the job is");
      else if (title !== c.title) changes.push(() => ((c.title = title), `renamed it “${title}”`));
    }
    if (input.priority !== undefined) {
      if (!PRIORITIES.includes(input.priority)) errors.push(`Priority: one of ${PRIORITIES.join(", ")}`);
      else if (input.priority !== c.priority) changes.push(() => ((c.priority = input.priority), `set the priority to ${input.priority}`));
    }
    if (input.dueAt !== undefined) {
      const dueAt = input.dueAt === null || input.dueAt === "" ? null : timeFrom(input.dueAt);
      if (input.dueAt && !dueAt) errors.push("Due: a date and time");
      else if (dueAt !== c.dueAt) changes.push(() => ((c.dueAt = dueAt), dueAt ? `moved the due time to ${dueText(dueAt)}` : "took the due time off"));
    }
    if (input.owner !== undefined) {
      const owner = ownerFrom(input.owner, errors);
      if (owner && (owner.id !== c.owner?.id || owner.name !== c.owner?.name)) changes.push(() => ((c.owner = owner), `gave the case to ${owner.name}`));
    }
    if (input.status !== undefined && !["resolved", "cancelled", "open"].includes(input.status)) errors.push("Status: resolved, cancelled or open");
    if (errors.length) throw bad(errors.join(" · "), 400, { errors });
    if (ENDED.has(c.state) && changes.length && input.status !== "open") throw bad(`This case is ${c.state}: reopen it first`, 409);
    for (const change of changes) this.#note(c, "status", `${by.by ?? "Someone"} ${change()}`, by);
    if (input.status === "resolved" && c.state !== "resolved") {
      if (ENDED.has(c.state)) throw bad(`This case is ${c.state}: reopen it first`, 409);
      Object.assign(c, { state: "resolved", resolvedAt: nowIso() });
      this.#note(c, "status", `${by.by ?? "Someone"} marked it resolved: it waits for its checks before it closes`, by);
    } else if (input.status === "cancelled" && c.state !== "cancelled") {
      this.#end(c, "cancelled", { outcome: "Cancelled", note: null, override: null, by });
    } else if (input.status === "open" && c.state !== "active") {
      Object.assign(c, { state: "active", resolvedAt: null, closedAt: null, closure: null });
      this.#note(c, "status", `${by.by ?? "Someone"} reopened the case`, by);
    }
    this.#changed(c, "updated");
    return this.#view(c);
  }

  // ---- parties ----

  /** The party for this person or organisation on the case: the one there already, else added. */
  #partyFor(c, spec, by = { by: null, byKind: "system" }, { quiet = false } = {}) {
    const email = emailKey(spec.contact?.email);
    const same = c.parties.find((p) => (spec.ref && p.ref === spec.ref) || (spec.contact?.a2a && p.contact?.a2a === spec.contact.a2a) || (email && emailKey(p.contact?.email) === email && lower(p.name) === lower(spec.name)) || (!spec.ref && lower(p.name) === lower(spec.name) && lower(p.org) === lower(spec.org)));
    if (same) {
      for (const k of ["email", "phone", "whatsapp", "a2a"]) if (spec.contact?.[k] && !same.contact?.[k]) same.contact = { ...same.contact, [k]: spec.contact[k] };
      return same;
    }
    // The customer named before anyone of theirs was known: this person of the customer is that party.
    const blank = spec.role === "customer" && c.parties.find((p) => p.role === "customer" && !reachOf(p).length && (lower(p.org) === lower(spec.org) || lower(p.name) === lower(spec.org)));
    if (blank) {
      Object.assign(blank, { name: spec.name, kind: spec.kind, org: spec.org ?? blank.org, contact: { ...spec.contact }, ref: spec.ref ?? blank.ref });
      return blank;
    }
    if (c.parties.length >= MAX_PARTIES) throw bad(`A case has at most ${MAX_PARTIES} parties`, 409);
    const p = { id: this.#newId("PT", c.parties), role: spec.role, kind: spec.kind, name: spec.name, org: spec.org ?? null, contact: { ...(spec.contact ?? {}) }, ref: spec.ref ?? null, addedAt: nowIso() };
    c.parties.push(p);
    if (!quiet) this.#note(c, "handoff", `${by.by ?? "The AI workforce"} added ${p.name}${p.org && p.org !== p.name ? ` (${p.org})` : ""} as ${ROLE_WORD[p.role] ?? p.role}`, { ...by, partyId: p.id });
    return p;
  }

  /** { role, kind, name, org?, contact? }. */
  async addParty(id, input = {}, identity = null) {
    this.#need();
    const c = this.#live(id);
    const errors = [];
    const spec = partyFrom(input, errors);
    if (errors.length) throw bad(errors.join(" · "), 400, { errors });
    this.#partyFor(c, spec, actorOf(identity));
    this.#changed(c, "party");
    return this.#view(c);
  }

  /** A party's details changed: { name?, org?, role?, contact? } (a contact field set to "" is taken off). */
  async patchParty(id, pid, input = {}, identity = null) {
    this.#need();
    const c = this.#live(id);
    const p = c.parties.find((x) => x.id === pid);
    if (!p) throw bad("Party not found", 404);
    const errors = [];
    const spec = partyFrom({ ...p, ...input, contact: {} }, errors);
    const contact = { ...p.contact };
    for (const [k, v] of Object.entries(input.contact ?? {})) {
      if (!["email", "phone", "whatsapp", "a2a"].includes(k)) continue;
      if (v === "" || v === null) delete contact[k];
      else Object.assign(contact, contactFrom({ [k]: v }, errors, "Party"));
    }
    if (errors.length) throw bad(errors.join(" · "), 400, { errors });
    Object.assign(p, { name: spec.name, org: spec.org, role: spec.role, kind: spec.kind, contact });
    this.#note(c, "note", `${actorOf(identity).by ?? "Someone"} updated ${p.name}'s details`, { ...actorOf(identity), partyId: p.id });
    this.#changed(c, "party");
    return this.#view(c);
  }

  // ---- commitments ----

  #allRefs() {
    return new Set(this.#cases.flatMap((c) => c.commitments.map((cm) => cm.ref)));
  }

  /** A commitment on the case: what a party owes by when, with its reference. */
  #commit(c, party, { what, channel, dueAt, source, step = null, request = null, taskRequestId = null, by = { by: null, byKind: "system" } }) {
    if (c.commitments.length >= MAX_COMMITMENTS) {
      const old = c.commitments.findIndex((x) => SETTLED.has(x.status));
      if (old < 0) throw bad(`A case holds at most ${MAX_COMMITMENTS} commitments`, 409);
      c.commitments.splice(old, 1);
    }
    const cm = { id: this.#newId("CM", c.commitments), partyId: party.id, what: clip(what, 300), requestedAt: nowIso(), dueAt, status: "requested", channel, ref: newRef(this.#allRefs()), chases: [], nextChaseAt: null, reply: null, step, escalatedTo: null, request, source, ...(taskRequestId ? { taskRequestId } : {}) };
    c.commitments.push(cm);
    // Something new asked of a party: a case that was resolved is open again until it is answered.
    if (c.state === "resolved") Object.assign(c, { state: "active", resolvedAt: null });
    const pending = request?.outcome === "pending";
    this.#note(c, "commitment", `${pending ? "The plan will ask" : `${by.by ?? "The AI workforce"} asked`} ${partyName(party)}: ${cm.what} · due ${dueText(dueAt)} (Ref ${cm.ref})`, { ...by, partyId: party.id, ref: cm.ref });
    if (!pending) this.#requested(c, cm, party);
    return cm;
  }

  #requested(c, cm, party) {
    this.#publish("case.commitment-requested", c, { commitmentId: cm.id, ref: cm.ref, party: party.name, organisation: party.org ?? null, role: party.role, what: cm.what, channel: cm.channel, dueAt: cm.dueAt, missionId: cm.step?.missionId ?? null }, { actor: { kind: "agent", name: AGENTS[c.agent]?.name ?? null, id: c.agent }, summary: `${partyName(party)} asked: ${clip(cm.what, 120)} (Ref ${cm.ref})` });
  }

  /** A party's update link, made for a message (or for a person to share): { url, expiresAt }. */
  #issueLink(c, party, cm, by, rules = caseRules.get()) {
    const { token, record } = issueLink({ caseId: c.id, partyId: party.id, commitmentId: cm?.id ?? null, days: rules.linkDays, by: by?.by ?? null });
    this.#tokens.push(record);
    // A party keeps its newest links; older ones stop working.
    const live = liveLinks(this.#tokens, c.id, party.id);
    for (const old of live.slice(0, Math.max(0, live.length - MAX_LINKS_PER_PARTY))) old.revokedAt = nowIso();
    return { url: `${baseUrl()}/api/public/party/${token}`, expiresAt: record.expiresAt };
  }

  /** Sends the request for a commitment now: the request's outcome is kept; a partner agent's answer is taken at once. */
  async #sendRequest(c, cm, party, { byPerson = false, by } = {}) {
    const rules = caseRules.get();
    if (cm.channel === "call") {
      cm.request = { at: nowIso(), channel: "call", outcome: "manual", detail: "Ask them by phone, then record their answer", id: null, to: party.contact?.phone ?? null };
      return;
    }
    // A request on the update link carries the link whatever the rules say about links in messages.
    const link = (cm.channel === "link" || rules.linkInMessages) && !["a2a", "teams"].includes(channelFor(party, cm.channel)) ? this.#issueLink(c, party, cm, by, rules) : null;
    const r = await deliver({ purpose: "request", c, cm, party, agent: c.agent, link, byPerson });
    cm.request = { at: nowIso(), channel: r.channel, outcome: r.outcome, detail: r.detail ?? null, id: r.id ?? null, to: r.to ?? null };
    const agent = AGENTS[c.agent]?.name ?? "The AI workforce";
    this.#note(c, "message-out", r.outcome === "failed" ? `${agent} could not ask ${partyName(party)} by ${CHANNEL_WORD[r.channel] ?? r.channel}: ${r.detail ?? "not sent"}` : `${agent} asked ${partyName(party)} by ${CHANNEL_WORD[r.channel] ?? r.channel}${r.outcome === "preview" ? " (a preview: this channel is not set up to send)" : ""}: ${cm.what} (Ref ${cm.ref})`, { ...agentActor(c.agent), partyId: party.id, ref: cm.ref });
    if (r.reply) await this.#exchangeReply(c, cm, party, r.reply);
  }

  /** Asks a party for something: { partyId, what, dueAt?, channel?, send? (default true) }. */
  async request(id, input = {}, identity = null) {
    this.#need();
    const c = this.#live(id);
    const rules = caseRules.get();
    const errors = [];
    const party = c.parties.find((p) => p.id === input.partyId);
    if (!party) errors.push("Party: one of this case's parties");
    const what = clip(input.what, 300);
    if (what.length < 3) errors.push("What: say what they are asked for");
    const channel = input.channel ?? (party ? channelFor(party, "email") ?? "call" : "email");
    if (!CHANNELS.includes(channel)) errors.push(`Channel: one of ${CHANNELS.join(", ")}`);
    const dueAt = input.dueAt ? timeFrom(input.dueAt) : party ? new Date(Date.now() + windowOf(party.role, rules) * HOUR).toISOString() : null;
    if (input.dueAt && !dueAt) errors.push("Due: a date and time");
    else if (dueAt && ms(dueAt) <= Date.now()) errors.push("Due: a time still to come");
    if (party && channel !== "call" && input.send !== false && !channelFor(party, channel)) errors.push(`${party.name} cannot be reached by ${CHANNEL_WORD[channel] ?? channel}: add their contact details first`);
    if (errors.length) throw bad(errors.join(" · "), 400, { errors });
    const by = actorOf(identity);
    const cm = this.#commit(c, party, { what, channel, dueAt, source: { kind: "manual" }, by, request: input.send === false ? { at: nowIso(), channel, outcome: "recorded", detail: "Asked outside the app", id: null, to: null } : null });
    if (input.send !== false) await this.#sendRequest(c, cm, party, { byPerson: true, by });
    cm.nextChaseAt = this.#nextChase(c, cm, rules);
    this.#changed(c, "commitment");
    return this.#view(c);
  }

  /** When the next reminder or chase goes, by the rules: null when nothing more goes on its own. */
  #nextChase(c, cm, rules = caseRules.get(), now = Date.now()) {
    if (!OPEN.has(cm.status) || !cm.request || pendingAsk(cm) || cm.reply?.fields?.status === "blocked") return null;
    const party = c.parties.find((p) => p.id === cm.partyId);
    if (!party || !channelFor(party, cm.channel)) return null;
    const every = rules.chaseEveryHours * HOUR;
    const requested = askedAt(cm);
    const due = ms(cm.dueAt);
    const eta = ms(cm.reply?.fields?.eta);
    const base = Number.isFinite(eta) && eta > due ? eta : due;
    const auto = cm.chases.filter((x) => x.kind === "chase");
    const last = cm.chases.filter((x) => x.kind !== "reminder").at(-1);
    const candidates = [];
    if (!cm.reply && !cm.chases.some((x) => x.kind === "reminder") && rules.reminderPct > 0 && now < due) {
      const at = due - Math.max(rules.reminderMinHours * HOUR, ((due - requested) * rules.reminderPct) / 100);
      if (at > requested) candidates.push(Math.max(at, now));
    }
    if (auto.length < rules.maxChases) {
      let at = auto.length ? ms(auto.at(-1).at) + every : rules.chaseAtDue ? base : base + every;
      if (last) at = Math.max(at, ms(last.at) + every);
      candidates.push(Math.max(at, now));
    }
    if (!candidates.length) return null;
    let at = Math.min(...candidates);
    if (rules.workingHoursOnly) at = nextWorkingTime(at, rules, zoneOf());
    return new Date(at).toISOString();
  }

  /** A reminder (before it is due) or a chase (after), on the party's channel: kept with the commitment. */
  async #chaseNow(c, cm, { kind, byPerson = false, by }) {
    const party = c.parties.find((p) => p.id === cm.partyId);
    if (!party) return;
    const rules = caseRules.get();
    const before = Date.now() < ms(cm.dueAt);
    const channel = channelFor(party, cm.channel);
    const link = (cm.channel === "link" || rules.linkInMessages) && channel && !["a2a", "teams"].includes(channel) ? this.#issueLink(c, party, cm, by, rules) : null;
    const r = await deliver({ purpose: before ? "reminder" : "chase", c, cm, party, agent: c.agent, link, byPerson });
    const sent = r.outcome === "sent";
    cm.chases.push({ at: nowIso(), channel: r.channel, outcome: sent ? "sent" : "failed", kind, detail: sent ? null : (r.detail ?? (r.outcome === "preview" ? "Preview only: this channel is not set up to send" : null)), id: r.id ?? null, to: r.to ?? null, by: by?.by ?? null });
    const verb = kind === "reminder" || (kind === "manual" && before) ? "reminded" : "chased";
    this.#note(c, "chase", `${by?.by ?? AGENTS[c.agent]?.name ?? "The AI workforce"} ${verb} ${partyName(party)} by ${CHANNEL_WORD[r.channel] ?? r.channel ?? "message"}${sent ? "" : `: not sent (${r.detail ?? r.outcome})`} · ${cm.what} (Ref ${cm.ref})`, { ...(by ?? agentActor(c.agent)), partyId: party.id, ref: cm.ref });
    if (!byPerson) auditLog.record({ category: "case", action: `${verb === "reminded" ? "Reminded" : "Chased"} ${partyName(party)}`, outcome: sent ? "success" : "failure", actor: { kind: "agent", name: AGENTS[c.agent]?.name ?? "AI agent", id: c.agent }, target: `${c.id} · ${clip(cm.what, 120)}`, detail: `Ref ${cm.ref} by ${CHANNEL_WORD[r.channel] ?? r.channel ?? "message"}${sent ? "" : `: ${clip(r.detail ?? r.outcome, 200)}`}`, source: "cases", correlationId: c.id });
    if (r.reply) await this.#exchangeReply(c, cm, party, r.reply);
  }

  /** A person chases a party now (whatever the schedule says). */
  async chase(id, cid, identity = null) {
    this.#need();
    const c = this.#live(id);
    const cm = c.commitments.find((x) => x.id === cid);
    if (!cm) throw bad("Commitment not found", 404);
    if (!OPEN.has(cm.status)) throw bad(`Nothing to chase: it is ${cm.status}`, 409);
    if (pendingAsk(cm)) throw bad("Not asked yet: its mission step has not run", 409);
    const party = c.parties.find((p) => p.id === cm.partyId);
    if (!party || !channelFor(party, cm.channel)) throw bad(`${party?.name ?? "The party"} cannot be reached from here: add their contact details first`, 409);
    await this.#chaseNow(c, cm, { kind: "manual", byPerson: true, by: actorOf(identity) });
    cm.nextChaseAt = this.#nextChase(c, cm);
    this.#changed(c, "chase");
    return this.#view(c);
  }

  /** A reply taken by phone or in person: { status: done | in-progress | blocked | declined | cancelled, eta?, note? }. */
  async update(id, cid, input = {}, identity = null) {
    this.#need();
    const c = this.#live(id);
    const cm = c.commitments.find((x) => x.id === cid);
    if (!cm) throw bad("Commitment not found", 404);
    const errors = [];
    const status = input.status;
    if (!["done", "in-progress", "blocked", "declined", "cancelled"].includes(status)) errors.push("Status: done, in-progress, blocked, declined or cancelled");
    const eta = input.eta ? timeFrom(input.eta) : null;
    if (input.eta && !eta) errors.push("ETA: a date and time");
    const note = clip(input.note, 500) || null;
    if (errors.length) throw bad(errors.join(" · "), 400, { errors });
    const by = actorOf(identity);
    if (status === "cancelled") {
      if (SETTLED.has(cm.status)) throw bad(`It is ${cm.status} already`, 409);
      Object.assign(cm, { status: "cancelled", nextChaseAt: null, cancelledAt: nowIso() });
      const party = c.parties.find((p) => p.id === cm.partyId);
      this.#note(c, "status", `${by.by ?? "Someone"} took back the request to ${partyName(party)}: ${cm.what}${note ? ` · ${note}` : ""}`, { ...by, partyId: cm.partyId, ref: cm.ref });
      this.#settle(c);
      this.#changed(c, "commitment");
      return this.#view(c);
    }
    await this.#reply(c, cm, { via: "manual", text: note ?? { done: "Done", "in-progress": "In progress", blocked: "Held up", declined: "Declined" }[status], fields: { status: status === "declined" ? "blocked" : status, eta, note }, declined: status === "declined", by });
    return this.#view(c);
  }

  // ---- replies ----

  /**
   * Records a party's answer on its commitment and the case: its status (done, in progress, declined), ETA and note; the
   * mission step that waits for it carries on, the owner hears when they are held up, and the case resolves itself when
   * all its work is done. { resumed }.
   */
  async #reply(c, cm, { via, at = nowIso(), text, fields, declined = false, by = null, resume = true, how = null }) {
    const rules = caseRules.get();
    const party = c.parties.find((p) => p.id === cm.partyId);
    // A party who said it was done and now says it is not (their link's "send another update"): it is open again.
    const reopened = cm.status === "done" && fields.status !== "done" && !declined;
    const settled = SETTLED.has(cm.status) && !reopened;
    const eta = fields.status === "done" ? null : (fields.eta ?? null);
    cm.reply = { at, via, text: clip(text, 500), fields: { status: fields.status, eta, note: clip(fields.note, 200) || null } };
    cm.firstReplyAt ??= at;
    cm.replies = (cm.replies ?? 0) + 1;
    if (!settled) {
      if (declined) cm.status = "declined";
      else if (fields.status === "done") Object.assign(cm, { status: "done", doneAt: at });
      else if (fields.status === "in-progress") cm.status = "in-progress";
      else if (cm.status === "requested" || reopened) cm.status = "acknowledged";
      if (reopened) cm.doneAt = null;
      cm.nextChaseAt = SETTLED.has(cm.status) ? null : this.#nextChase(c, cm, rules);
    }
    if (reopened && c.state === "resolved") Object.assign(c, { state: "active", resolvedAt: null });
    const said = declined ? "declined" : fields.status === "done" ? "done" : fields.status === "blocked" ? "held up" : "in progress";
    const person = via === "manual" ? `${by?.by ?? "Someone"} recorded ${partyName(party)}'s answer` : `${partyName(party)} answered ${VIA_WORD[via] ?? via}`;
    const words = clip(fields.note || text, 160);
    this.#note(c, settled ? "message-in" : "reply", `${person}: ${said}${reopened ? " (it was marked done before)" : ""}${eta ? `, ETA ${dueText(eta)}` : ""}${words && words.toLowerCase() !== said ? ` · “${words}”` : ""} (Ref ${cm.ref})`, { ...(via === "manual" ? (by ?? { by: null, byKind: "person" }) : { by: party?.name ?? null, byKind: party?.kind === "agent" ? "agent" : party?.kind === "person" ? "person" : "external" }), partyId: party?.id ?? null, ref: cm.ref, via, ...(how ? { how } : {}) });
    let resumed = false;
    if (resume && !settled && cm.step?.missionId) resumed = await this.#resume(c, cm, { via, text, at, done: fields.status === "done", from: party?.name ?? "The party" });
    this.#publish("case.reply-received", c, { commitmentId: cm.id, ref: cm.ref, party: party?.name ?? null, organisation: party?.org ?? null, role: party?.role ?? null, via, status: declined ? "blocked" : fields.status, eta, note: clip(fields.note || text, 200), resumed }, { actor: via === "manual" ? { kind: "person", name: by?.by ?? null } : { kind: "external", name: party?.name ?? null }, summary: `${partyName(party)}: ${said} (Ref ${cm.ref})` });
    if (!settled && (declined || fields.status === "blocked")) await this.#escalate(c, cm, declined ? "declined" : "blocked", fields.note || text);
    this.#settle(c);
    this.#changed(c, "reply");
    return { resumed };
  }

  /** A partner agent's answer over A2A, as a reply ("rejected": declined; "input-required": held up until they hear more). */
  async #exchangeReply(c, cm, party, { text, state }) {
    const rules = caseRules.get();
    const read = await readReply({ text, what: cm.what, dueAt: cm.dueAt, endOfDay: minutesOf(rules.workTo) ?? 17 * 60 });
    const declined = state === "rejected" || read.declined;
    const status = state === "input-required" ? "blocked" : read.status;
    return this.#reply(c, cm, { via: "a2a", text, fields: { status, eta: read.eta, note: read.note }, declined });
  }

  /** The mission step that waits for this answer carries on (server/playbooks/custom.js). */
  async #resume(c, cm, { via, text, at, done, from }) {
    try {
      const { partyReplied } = await import("./playbooks/custom.js");
      const r = await partyReplied(this.#engines.get(cm.step.missionId) ?? null, cm.step.missionId, { stepId: cm.step.stepId, key: cm.step.key, channel: via, from, text, at, done });
      if (r?.resumed) this.#note(c, "mission", `${cm.step.missionId} carried on with ${partyName(c.parties.find((p) => p.id === cm.partyId))}'s answer`, { by: null, byKind: "system", ref: cm.step.missionId });
      return Boolean(r?.resumed);
    } catch (error) {
      console.error(`[cases] ${c.id}: ${cm.step.missionId} could not carry on with the answer:`, error.message);
      return false;
    }
  }

  /** Who hears about a party that is overdue or held up: the owner (a person), else whoever opened it, else the hand-off contact. */
  async #escalationTarget(c) {
    if (c.owner?.kind === "person") return c.owner;
    if (c.createdBy?.kind === "person" && c.createdBy.name) return c.createdBy;
    try {
      const { industry } = await import("./industry.js");
      const h = industry.handoffContact?.();
      return h ? { kind: "person", id: null, name: h.name, email: h.email ?? null, realEmail: h.realEmail ?? null, contactKey: h.key ?? null } : null;
    } catch {
      return null;
    }
  }

  /** Tells the person who follows the case up that a party is overdue (once) or held up (each time they say so). */
  async #escalate(c, cm, reason, note = null) {
    const rules = caseRules.get();
    if (!rules.escalate) return;
    const party = c.parties.find((p) => p.id === cm.partyId);
    const target = await this.#escalationTarget(c);
    if (!target) {
      this.#note(c, "handoff", `Nobody to tell that ${partyName(party)} is ${reason === "overdue" ? "overdue" : "held up"}: give the case to a person`, { partyId: party?.id ?? null, ref: cm.ref });
      return;
    }
    const r = await tellOwner({ c, cm, party, owner: target, reason: reason === "overdue" ? "overdue" : "blocked", via: rules.escalateVia, note, agent: c.agent }).catch((error) => ({ told: [], name: target.name, detail: error.message }));
    if (reason === "overdue") cm.escalatedTo = { name: r.name ?? target.name, at: nowIso(), via: r.told };
    this.#note(c, "handoff", r.told.length ? `Told ${r.name ?? target.name} by ${r.told.map((x) => CHANNEL_WORD[x] ?? x).join(" and ")}: ${partyName(party)} is ${reason === "overdue" ? "overdue" : reason === "declined" ? "declining" : "held up"} on ${cm.what}` : `Could not tell ${r.name ?? target.name} that ${partyName(party)} is ${reason === "overdue" ? "overdue" : "held up"}: ${r.detail ?? "no channel reached them"}`, { by: AGENTS[c.agent]?.name ?? null, byKind: "agent", partyId: party?.id ?? null, ref: cm.ref });
  }

  /**
   * The case after a change: resolved by itself once every commitment is done (or taken back) and its missions have
   * finished (Admin › Cases & parties), and closed too when nothing is left to verify.
   */
  #settle(c) {
    const rules = caseRules.get();
    if (c.state !== "active" || !rules.autoResolve) return;
    const asked = c.commitments.filter((cm) => !pendingAsk(cm));
    if (!asked.length || !asked.every((cm) => cm.status === "done" || cm.status === "cancelled") || !asked.some((cm) => cm.status === "done")) return;
    if (c.commitments.some(pendingAsk)) return;
    // A mission still at work (or waiting for a person) holds it open; one never heard of is not waited for.
    if (c.links.missions.some((id) => c.missionStates?.[id] && !MISSION_FINAL.has(c.missionStates[id]))) return;
    Object.assign(c, { state: "resolved", resolvedAt: nowIso() });
    this.#note(c, "status", "Resolved: every commitment is done and its work has finished; it closes once its checks are done", { by: AGENTS[c.agent]?.name ?? null, byKind: "agent" });
    const unchecked = c.verification.checks.filter((x) => !x.done);
    if (rules.autoClose && !unchecked.length) this.#end(c, "closed", { outcome: "Done", note: c.verification.checks.length ? "Every check was done" : "Nothing to verify", override: null, by: agentActor(c.agent) });
  }

  /** Closes or cancels a case: what is still asked is taken back; the closing is an event (with the reason to close without every check). */
  #end(c, state, { outcome, note, override, notDone = [], by }) {
    const now = nowIso();
    for (const cm of c.commitments) if (OPEN.has(cm.status)) Object.assign(cm, { status: "cancelled", nextChaseAt: null, cancelledAt: now });
    Object.assign(c, { state, closedAt: now, closure: { outcome, note, override, by: { kind: by?.byKind ?? "system", name: by?.by ?? null }, at: now } });
    this.#note(c, "closed", state === "cancelled" ? `${by?.by ?? "Someone"} cancelled the case${note ? `: ${note}` : ""}` : `${by?.by ?? "Someone"} closed the case: ${outcome}${note ? `. ${note}` : ""}${override ? ` (without every check: ${override})` : ""}`, by ?? {});
    const cycleHours = round1((ms(now) - ms(c.createdAt)) / HOUR);
    this.#publish("case.closed", c, { title: c.title, kind: c.kind, status: state, outcome, onTime: c.dueAt ? ms(now) <= ms(c.dueAt) : null, cycleHours, override: Boolean(override), reason: override || null, notDone: notDone.join(", ") || null, closedBy: by?.by ?? null }, { actor: by?.byKind === "person" ? { kind: "person", name: by.by } : { kind: "agent", name: by?.by ?? null }, summary: `Case ${c.id} ${state}: ${outcome}${override ? ` · without every check (not done: ${notDone.join(", ")}) · reason: ${override}` : ""}` });
  }

  /**
   * The commitment a message answers, by the reference it quotes, else (unless `strict`) by who sent it: the one party
   * whose address or number it is, their newest open commitment, when the message reads as a reply. { caseId,
   * commitmentId, how } or null.
   */
  matchReply({ channel, from = null, subject = "", text = "" } = {}, { strict = false } = {}) {
    if (!this.#loaded) return null;
    const known = new Map();
    for (const c of this.#cases) if (c.state === "active" || c.state === "resolved") for (const cm of c.commitments) if (!pendingAsk(cm)) known.set(cm.ref, { caseId: c.id, commitmentId: cm.id });
    for (const code of refCodesIn(`${subject ?? ""}\n${text ?? ""}`, new Set(known.keys()))) if (known.has(code)) return { ...known.get(code), how: "reference" };
    if (strict) return null;
    const email = channel === "email" ? emailKey(from) : null;
    const phone = channel === "whatsapp" || channel === "sms" ? phoneKey(from) : null;
    const a2a = channel === "a2a" ? String(from ?? "").replace(/^a2a:/, "").split(":")[0] : null;
    if (!email && !phone && !a2a) return null;
    const hits = [];
    for (const c of this.#cases) {
      if (c.state !== "active") continue;
      for (const cm of c.commitments) {
        if (!OPEN.has(cm.status) || pendingAsk(cm) || !cm.request) continue;
        const p = c.parties.find((x) => x.id === cm.partyId);
        if (!p) continue;
        const reached = [cm.request.to, ...cm.chases.map((x) => x.to)].filter(Boolean);
        const own = email ? [p.contact?.email, ...reached].some((v) => emailKey(v) === email) : phone ? [p.contact?.phone, p.contact?.whatsapp, ...reached].some((v) => phoneKey(v) === phone) : p.contact?.a2a === a2a;
        if (own) hits.push({ c, cm, p });
      }
    }
    if (!hits.length) return null;
    // One party only: an address or number several parties share (a team mailbox, a demo's) says nothing about who wrote.
    if (new Set(hits.map(({ p }) => p.ref ?? `${lower(p.name)}|${lower(p.org)}`)).size > 1) return null;
    if (!plausibleReply({ subject, text })) return null;
    hits.sort((a, b) => askedAt(b.cm) - askedAt(a.cm));
    return { caseId: hits[0].c.id, commitmentId: hits[0].cm.id, how: "sender" };
  }

  /**
   * A message that may answer what a case asked (an email, WhatsApp, SMS or a partner agent's message): matched by
   * reference or sender (matchReply), read (rules, then the AI when unsure) and recorded; the waiting mission step
   * carries on. { matched, caseId, commitmentId, ref, how, status, eta, note, resumed, missionId, party, title, agent, thanks }
   * (`thanks`: the words to send back on WhatsApp, SMS or A2A, null when none).
   */
  async captureReply({ channel, from = null, fromName = null, subject = "", text = "", receivedAt = null, raw = null } = {}, { match = null, strict = false } = {}) {
    const hit = match ?? this.matchReply({ channel, from, subject, text }, { strict });
    const c = hit ? this.#cases.find((x) => x.id === hit.caseId) : null;
    const cm = c?.commitments.find((x) => x.id === hit.commitmentId);
    if (!c || !cm) return { matched: false };
    const rules = caseRules.get();
    const words = String(text || subject || "").slice(0, 4000);
    const read = await readReply({ text: words, what: cm.what, dueAt: cm.dueAt, endOfDay: minutesOf(rules.workTo) ?? 17 * 60 });
    const via = VIA.has(channel) ? channel : "email";
    if (raw?.inboundId) cm.inbound = [...(cm.inbound ?? []), raw.inboundId].slice(-10);
    const { resumed } = await this.#reply(c, cm, { via, at: isoOf(receivedAt) ?? nowIso(), text: words, fields: { status: read.status, eta: read.eta, note: read.note }, declined: read.declined, how: hit.how });
    const party = c.parties.find((p) => p.id === cm.partyId);
    const thanks = via === "whatsapp" || via === "sms" || via === "a2a" ? thanksFor({ c, cm, party, agent: c.agent }) : null;
    return { matched: true, caseId: c.id, commitmentId: cm.id, ref: cm.ref, how: hit.how, status: read.declined ? "declined" : read.status, eta: read.eta, note: read.note, resumed, missionId: cm.step?.missionId ?? null, party: partyName(party), title: c.title, from: fromName ?? from, agent: c.agent ?? null, thanks };
  }

  // ---- verification and closing ----

  /** { checkId, done, evidence? }. */
  async verify(id, input = {}, identity = null) {
    this.#need();
    const c = this.#live(id);
    const check = c.verification.checks.find((x) => x.id === input.checkId);
    if (!check) throw bad("Check not found", 404);
    if (typeof input.done !== "boolean") throw bad("Done: true or false");
    const by = actorOf(identity);
    const evidence = clip(input.evidence, 500) || null;
    Object.assign(check, input.done ? { done: true, by: by.by, at: nowIso(), evidence } : { done: false, by: null, at: null, evidence: null });
    const all = c.verification.checks.every((x) => x.done);
    Object.assign(c.verification, all ? { verifiedAt: nowIso(), verifiedBy: by.by } : { verifiedAt: null, verifiedBy: null });
    this.#note(c, "verification", `${by.by ?? "Someone"} ${input.done ? "checked" : "unchecked"} “${check.label}”${evidence && input.done ? `: ${evidence}` : ""}`, by);
    const rules = caseRules.get();
    if (all && c.state === "resolved" && rules.autoClose) this.#end(c, "closed", { outcome: "Done", note: "Every check was done", override: null, by });
    this.#changed(c, "verification");
    return this.#view(c);
  }

  /** { outcome, note?, override? }: closes once every check is done, or with a person's reason to close without them. */
  async close(id, input = {}, identity = null) {
    this.#need();
    const c = this.#case(id);
    if (ENDED.has(c.state)) throw bad(`This case is ${c.state} already`, 409);
    const outcome = clip(input.outcome, 160);
    if (outcome.length < 2) throw bad("Outcome: say how it ended");
    const missing = c.verification.checks.filter((x) => !x.done);
    const override = clip(input.override, 300);
    if (missing.length && override.length < 5) throw bad(`Every check must be done, or give a reason to close without them: ${missing.map((x) => `“${x.label}”`).join(", ")}`, 409, { errors: missing.map((x) => x.label) });
    const by = actorOf(identity);
    this.#end(c, "closed", { outcome, note: clip(input.note, 1000) || null, override: missing.length ? override : null, notDone: missing.map((x) => x.label), by });
    this.#changed(c, "closed");
    return this.#view(c);
  }

  /** { text }: a note on the timeline. */
  async note(id, input = {}, identity = null) {
    this.#need();
    const c = this.#case(id);
    const text = clip(input.text, 2000);
    if (!text) throw bad("Write the note");
    this.#note(c, "note", text, actorOf(identity));
    this.#changed(c, "note");
    return this.#view(c);
  }

  /** The AI's paragraph for leaders, from the case and its timeline (workload "cases"); the facts alone when the AI cannot. */
  async summarize(id) {
    this.#need();
    const c = this.#case(id);
    const v = this.#view(c);
    let text = null;
    let by = "ai";
    try {
      const facts = {
        case: { id: v.id, title: v.title, kind: v.kind, status: v.status, priority: v.priority, customer: v.customer?.name ?? null, owner: v.owner?.name ?? null, opened: dueText(v.createdAt), due: v.dueAt ? dueText(v.dueAt) : null },
        parties: v.parties.map((p) => `${p.name}${p.org && p.org !== p.name ? ` (${p.org})` : ""}: ${p.role}`),
        commitments: v.commitments.map((cm) => ({ party: partyName(v.parties.find((p) => p.id === cm.partyId)), what: cm.what, status: cm.status, due: dueText(cm.dueAt), chased: cm.chases.length, answer: cm.reply ? `${cm.reply.fields.status}${cm.reply.fields.eta ? `, ETA ${dueText(cm.reply.fields.eta)}` : ""}: ${clip(cm.reply.text, 160)}` : null })),
        checks: v.verification.checks.map((x) => `${x.label}: ${x.done ? "done" : "not done"}`),
        timeline: (c.timeline ?? []).slice(-30).map((e) => `${dueText(e.at)} · ${e.text}`),
      };
      const answer = await chatText(
        [
          { role: "system", content: `You write the state of a business case for leaders of ${config.hotel.name}: one paragraph of two to four short sentences, plain and factual. Say what the job is, where it stands, who it waits on and what is late or at risk, using only the facts given. No greetings, lists, headings or advice.` },
          { role: "user", content: JSON.stringify(facts) },
        ],
        { maxTokens: 350, workload: "cases" },
      );
      text = clip(answer, 1200) || null;
    } catch (error) {
      console.warn(`[cases] ${c.id}: the AI could not write the summary (${error.message}): written from the facts`);
    }
    if (!text) {
      text = factsSummary(v);
      by = "facts";
    }
    Object.assign(c, { summary: text, summaryAt: nowIso(), summaryBy: by });
    this.#changed(c, "summary");
    return this.#view(c);
  }

  // ---- update links ----

  /** A party's update link for a person to share: { url, expiresAt }. */
  async link(id, pid, identity = null) {
    this.#need();
    const c = this.#live(id);
    const party = c.parties.find((p) => p.id === pid);
    if (!party) throw bad("Party not found", 404);
    const asked = [...c.commitments].reverse().find((cm) => cm.partyId === pid && OPEN.has(cm.status)) ?? [...c.commitments].reverse().find((cm) => cm.partyId === pid);
    if (!asked) throw bad(`${party.name} has not been asked for anything yet: ask them first`, 409);
    const by = actorOf(identity);
    const link = this.#issueLink(c, party, null, by);
    this.#note(c, "note", `${by.by ?? "Someone"} made an update link for ${partyName(party)} (it works until ${dueText(link.expiresAt)})`, { ...by, partyId: party.id });
    auditLog.record({ category: "case", action: `Made an update link for ${partyName(party)}`, target: `${c.id} · ${c.title}`, detail: `Works until ${link.expiresAt}: they answer without signing in`, source: "cases", correlationId: c.id });
    this.#changed(c, "link");
    return link;
  }

  /** Stops every update link of a party. */
  async revokeLinks(id, pid, identity = null) {
    this.#need();
    const c = this.#case(id);
    const party = c.parties.find((p) => p.id === pid);
    if (!party) throw bad("Party not found", 404);
    const live = liveLinks(this.#tokens, c.id, pid);
    for (const t of live) t.revokedAt = nowIso();
    const by = actorOf(identity);
    if (live.length) {
      this.#note(c, "note", `${by.by ?? "Someone"} stopped ${partyName(party)}'s update links`, { ...by, partyId: party.id });
      auditLog.record({ category: "case", action: `Stopped ${partyName(party)}'s update links`, target: `${c.id} · ${c.title}`, detail: plural(live.length, "link"), source: "cases", correlationId: c.id });
    }
    this.#changed(c, "link");
    return this.#view(c);
  }

  /** What a token's page shows, or null when the token proves nothing: { case, party, commitment, expired, done }. */
  partyPage(token, now = Date.now()) {
    if (!this.#loaded) return null;
    const found = findLink(this.#tokens, token, now);
    const c = found ? this.#cases.find((x) => x.id === found.record.caseId) : null;
    const party = c?.parties.find((p) => p.id === found.record.partyId);
    if (!c || !party) return null;
    const own = c.commitments.filter((cm) => cm.partyId === party.id && !pendingAsk(cm));
    const cm = own.find((x) => x.id === found.record.commitmentId && OPEN.has(x.status)) ?? [...own].reverse().find((x) => OPEN.has(x.status)) ?? own.find((x) => x.id === found.record.commitmentId) ?? own.at(-1) ?? null;
    const rules = caseRules.get();
    const status = cm ? commitmentStatus(cm, now, rules.graceHours * HOUR) : null;
    const ended = ENDED.has(c.state);
    // A customer sees their case's title; anyone else the organisation's request, never another party's business.
    const title = party.role === "customer" ? c.title : `${config.hotel.name} · ${KINDS.find((k) => k.value === c.kind)?.label ?? "Request"} ${c.id}`;
    return {
      found,
      caseId: c.id,
      commitmentId: cm?.id ?? null,
      ended,
      withdrawn: Boolean(cm && (cm.status === "cancelled" || cm.status === "declined")),
      model: {
        party: { name: party.name, org: party.org ?? null, role: party.role },
        case: { id: c.id, title },
        commitment: cm ? { what: cm.what, dueAt: cm.dueAt, status, ref: cm.ref } : { what: "Nothing is asked of you right now", dueAt: null, status: "cancelled", ref: null },
        timeZone: zoneOf(),
        expired: found.state !== "ok" || ended,
        done: Boolean(cm) && cm.status === "done",
      },
    };
  }

  /**
   * A party's answer on their update link: { status: done | in-progress | blocked, eta?, note? }. Taken while the link
   * works and the request stands (one marked done takes another update: it may be open again).
   */
  async partyAnswer(token, input = {}) {
    const page = this.partyPage(token);
    if (!page) throw bad("Not found", 404);
    if (page.found.state !== "ok" || page.ended) throw bad("This link no longer works: reply to the message you received, or ask us for a new link", 410, { expired: true });
    if (!page.commitmentId || page.withdrawn) throw bad("This request was withdrawn: no update is needed", 409);
    const errors = [];
    if (!["done", "in-progress", "blocked"].includes(input.status)) errors.push("Choose where it stands: done, in progress or held up");
    const eta = input.eta ? timeFrom(input.eta) : null;
    if (input.eta && !eta) errors.push("When it will be done: a date and time");
    const note = clip(input.note, 1000) || null;
    if (errors.length) throw bad(errors.join(" · "), 400, { errors });
    const c = this.#cases.find((x) => x.id === page.caseId);
    const cm = c.commitments.find((x) => x.id === page.commitmentId);
    Object.assign(page.found.record, { lastUsedAt: nowIso(), uses: (page.found.record.uses ?? 0) + 1 });
    await this.#reply(c, cm, { via: "link", text: note ?? { done: "Done", "in-progress": "In progress", blocked: "Held up" }[input.status], fields: { status: input.status, eta, note } });
    const rules = caseRules.get();
    return { ok: true, ref: cm.ref, status: commitmentStatus(cm, Date.now(), rules.graceHours * HOUR), eta: cm.reply?.fields?.eta ?? null };
  }

  // ---- following up (every minute) ----

  /** Overdue commitments marked and their owners told; reminders and chases that are due sent; old closed cases archived. */
  async tick(now = Date.now()) {
    if (!this.#loaded || this.#ticking) return;
    this.#ticking = true;
    try {
      const rules = caseRules.get();
      const graceMs = rules.graceHours * HOUR;
      for (const c of this.#cases.filter((x) => x.state === "active")) {
        let touched = false;
        for (const cm of c.commitments) {
          if (!OPEN.has(cm.status) || !cm.request || pendingAsk(cm)) continue;
          if (!cm.overdueAt && ms(cm.dueAt) + graceMs < now) {
            cm.overdueAt = new Date(now).toISOString();
            touched = true;
            const party = c.parties.find((p) => p.id === cm.partyId);
            this.#note(c, "status", `${partyName(party)} is overdue: ${cm.what} was due ${dueText(cm.dueAt)} (Ref ${cm.ref})`, { partyId: party?.id ?? null, ref: cm.ref });
            await this.#escalate(c, cm, "overdue");
            this.#publish("case.commitment-overdue", c, { commitmentId: cm.id, ref: cm.ref, party: party?.name ?? null, organisation: party?.org ?? null, role: party?.role ?? null, what: cm.what, dueAt: cm.dueAt, overdueMinutes: Math.round((now - ms(cm.dueAt)) / MINUTE), chases: cm.chases.length, escalatedTo: cm.escalatedTo?.name ?? null }, { actor: { kind: "system", name: "Cases" }, summary: `${partyName(party)} is overdue: ${clip(cm.what, 100)} (Ref ${cm.ref})` });
          }
          if (cm.nextChaseAt && ms(cm.nextChaseAt) <= now) {
            const reminder = !cm.reply && !cm.chases.some((x) => x.kind === "reminder") && now < ms(cm.dueAt);
            await this.#chaseNow(c, cm, { kind: reminder ? "reminder" : "chase", byPerson: false, by: agentActor(c.agent) });
            cm.nextChaseAt = this.#nextChase(c, cm, rules, now);
            touched = true;
          }
        }
        if (touched) this.#changed(c, "follow-up");
      }
      if (now - this.#archivedAt >= ARCHIVE_EVERY_MS) await this.#archiveOld(now, rules);
    } finally {
      this.#ticking = false;
    }
  }

  #archiveSoon() {
    this.#archivedAt = 0;
  }

  /** Closed and cancelled cases older than the rules keep, and the oldest beyond the store's size, moved to the archive. */
  async #archiveOld(now, rules) {
    this.#archivedAt = now;
    const cutoff = now - rules.keepDays * DAY;
    const ended = this.#cases.filter((c) => ENDED.has(c.state)).sort((a, b) => ms(a.closedAt) - ms(b.closedAt));
    const old = new Set(ended.filter((c) => ms(c.closedAt ?? c.updatedAt) < cutoff));
    for (const c of ended) if (this.#cases.length - old.size > MAX_CASES) old.add(c);
    if (!old.size) return;
    const archived = (await readJson(CASES_ARCHIVE_FILE))?.cases ?? [];
    const moved = [...old].map((c) => ({ ...c, archivedAt: new Date(now).toISOString() }));
    await this.#archive(JSON.stringify({ version: 1, cases: [...moved, ...archived].slice(0, MAX_ARCHIVE) }));
    this.#cases = this.#cases.filter((c) => !old.has(c));
    this.#tokens = this.#tokens.filter((t) => this.#cases.some((c) => c.id === t.caseId));
    this.#persist();
    console.log(`[cases] ${plural(old.size, "closed case")} moved to the archive`);
  }

  // ---- performance ----

  /** { kpis, byParty, byKind, trend } for the last 7, 30 or 90 days. */
  performance({ range = "30d" } = {}) {
    this.#need();
    const days = { "7d": 7, "30d": 30, "90d": 90 }[range] ?? 30;
    const now = Date.now();
    const from = now - days * DAY;
    const rules = caseRules.get();
    const graceMs = rules.graceHours * HOUR;
    const inRange = (iso) => ms(iso) >= from && ms(iso) <= now;
    const closed = this.#cases.filter((c) => c.state === "closed" && inRange(c.closedAt));
    const onTime = (list) => pct(list.filter((c) => c.dueAt && ms(c.closedAt) <= ms(c.dueAt)).length, list.filter((c) => c.dueAt).length);
    const cycle = (list) => {
      const m = mean(list.map((c) => (ms(c.closedAt) - ms(c.createdAt)) / HOUR));
      return m == null ? null : round1(m);
    };
    const all = this.#cases.flatMap((c) => c.commitments.map((cm) => ({ c, cm, p: c.parties.find((x) => x.id === cm.partyId) })));
    const kpis = {
      open: this.#cases.filter((c) => c.state === "active").length,
      closed: closed.length,
      onTimePct: onTime(closed),
      avgCycleHours: cycle(closed),
      overdueCommitments: all.filter(({ c, cm }) => c.state === "active" && commitmentStatus(cm, now, graceMs) === "overdue").length,
      chasesSent: all.reduce((n, { cm }) => n + cm.chases.filter((x) => x.outcome === "sent" && inRange(x.at)).length, 0),
      repliesCaptured: this.#cases.reduce((n, c) => n + c.timeline.filter((e) => (e.kind === "reply" || e.kind === "message-in") && e.via && e.via !== "manual" && inRange(e.at)).length, 0),
      autoClosedPct: pct(closed.filter((c) => c.closure?.by?.kind !== "person").length, closed.length),
    };
    const parties = new Map();
    for (const { cm, p } of all.filter(({ cm }) => inRange(cm.requestedAt) && !pendingAsk(cm))) {
      const key = lower(p?.org || p?.name || "?");
      const row = parties.get(key) ?? { org: p?.org || p?.name || "Unknown", role: p?.role ?? null, list: [] };
      row.list.push(cm);
      parties.set(key, row);
    }
    const byParty = [...parties.values()]
      .map(({ org, role, list }) => {
        const done = list.filter((cm) => cm.status === "done");
        const replied = list.filter((cm) => cm.firstReplyAt);
        const reply = mean(replied.map((cm) => (ms(cm.firstReplyAt) - askedAt(cm)) / HOUR));
        return { org, role, commitments: list.length, onTimePct: pct(done.filter((cm) => ms(cm.doneAt) <= ms(cm.dueAt)).length, done.length), avgReplyHours: reply == null ? null : round1(reply), overdue: list.filter((cm) => cm.overdueAt).length };
      })
      .sort((a, b) => b.commitments - a.commitments || a.org.localeCompare(b.org));
    const kinds = new Map();
    for (const c of closed) kinds.set(c.kind, [...(kinds.get(c.kind) ?? []), c]);
    const byKind = KINDS.filter((k) => kinds.has(k.value)).map((k) => ({ kind: k.value, closed: kinds.get(k.value).length, onTimePct: onTime(kinds.get(k.value)), avgCycleHours: cycle(kinds.get(k.value)) }));
    const zone = zoneOf();
    const today = localParts(now, zone);
    const trend = [];
    for (let i = days - 1; i >= 0; i--) {
      const t = new Date(Date.UTC(today.y, today.m - 1, today.d - i));
      const day = { y: t.getUTCFullYear(), m: t.getUTCMonth() + 1, d: t.getUTCDate() };
      const key = `${day.y}-${String(day.m).padStart(2, "0")}-${String(day.d).padStart(2, "0")}`;
      trend.push({ at: new Date(zonedTime(day.y, day.m, day.d, 12 * 60, zone)).toISOString(), day: key, opened: 0, closed: 0 });
    }
    const index = new Map(trend.map((t, i) => [t.day, i]));
    for (const c of this.#cases) {
      const o = index.get(localDay(ms(c.createdAt), zone));
      if (o != null) trend[o].opened += 1;
      if (c.state === "closed" && c.closedAt) {
        const k = index.get(localDay(ms(c.closedAt), zone));
        if (k != null) trend[k].closed += 1;
      }
    }
    return { range: `${days}d`, kpis, byParty, byKind, trend };
  }

  // ---- where cases come from ----

  /**
   * An AI Orchestrator plan was confirmed (server/orchestrator.js): its case (one per conversation) with the customer,
   * the parties its steps reach, and a commitment for each step that asks a party outside for something (asked when its
   * mission step runs). The thread and the missions it started are linked. Returns the case, or null.
   */
  async fromPlan({ thread, plan, identity = null, streams = [], contactOf = (key) => key } = {}) {
    if (!this.#loaded || !thread?.id || !plan) return null;
    const sources = await import("./case-sources.js");
    const facts = sources.planFacts({ thread, plan, identity, streams, contactOf });
    const missions = (thread.execution?.missions ?? []).map((m) => m.id).filter((id) => ID.mission.test(id));
    let c = this.#cases.find((x) => x.links.threads.includes(thread.id) && x.state === "active");
    if (!c) c = this.#open({ ...facts.open, links: { threads: [thread.id], missions, alerts: [], records: [] } });
    else {
      c.links.missions = [...new Set([...c.links.missions, ...missions])];
      this.#note(c, "status", `${facts.open.by.by ?? "Someone"} confirmed version ${plan.version ?? 1} of the plan`, { ...facts.open.by, ref: thread.id });
    }
    for (const m of thread.execution?.missions ?? []) c.missionStates[m.id] ??= m.status;
    for (const spec of facts.parties) this.#partyFor(c, spec, facts.open.by, { quiet: true });
    const rules = caseRules.get();
    for (const ask of facts.asks) {
      const party = this.#partyFor(c, ask.party, facts.open.by, { quiet: true });
      if (c.commitments.some((x) => x.source?.kind === "plan" && x.source.stepId === ask.stepId && x.source.stream === ask.stream && pendingAsk(x))) continue;
      const dueAt = new Date(Date.now() + (ask.dueMinutes ? ask.dueMinutes * MINUTE : windowOf(party.role, rules) * HOUR)).toISOString();
      this.#commit(c, party, { what: ask.what, channel: ask.channel, dueAt, source: { kind: "plan", n: ask.n, stream: ask.stream, stepId: ask.stepId, missionId: thread.execution?.streams?.[ask.stream]?.mission ?? null }, request: { at: null, channel: ask.channel, outcome: "pending", detail: "Asked when its step runs", id: null, to: null }, by: facts.open.by });
    }
    this.#changed(c, "plan");
    return this.#view(c, { lite: true });
  }

  /** The case a mission belongs to: linked already, else its conversation's. */
  #caseOfMission(w) {
    const linked = this.#cases.find((c) => c.links.missions.includes(w.id) && c.state !== "cancelled");
    if (linked) return linked;
    const thread = w.data?.scenario?.thread;
    return thread ? (this.#cases.find((c) => c.links.threads.includes(thread) && c.state === "active") ?? null) : null;
  }

  /**
   * A designed process's step asked a party outside the organisation (server/playbooks/custom.js): { step, key, kind:
   * "message" | "partner" | "task" | "workorder", channel, to (a person as the steps resolve them), partner (an Agent
   * Mesh partner's id), what, text, result: { status, id, to }, dueMinutes, taskRequestId, workOrder }. A message that
   * only tells them something is noted on the case; an ask becomes a commitment (the plan's own when the plan holds it),
   * with the step a reply resumes. Practice runs and Human in the loop's own calls make no case.
   */
  async missionAsked(engine, w, ask = {}) {
    if (!this.#loaded || !w?.id || w.data?.autopilot || w.data?.humanLoop || ask.result?.status === "simulated") return null;
    const sources = await import("./case-sources.js");
    const spec = ask.partner ? sources.partyFromPartner(ask.partner) : sources.partyFromPerson(ask.to);
    if (!spec || (spec.role === "internal" && ask.kind !== "task")) return null;
    const wait = (w.data?.scenario?.steps ?? []).find((s) => s.type === "wait" && s.for === "reply" && s.from === ask.step?.id) ?? null;
    const asking = ["partner", "task", "workorder"].includes(ask.kind) || Boolean(wait) || asks(`${ask.subject ?? ""} ${ask.text ?? ""}`);
    let c = this.#caseOfMission(w);
    if (!c && !asking) return null;
    if (!c) {
      const facts = sources.missionFacts(w);
      c = this.#open({ ...facts, links: { threads: [], missions: [w.id], alerts: facts.alerts ?? [], records: [] } });
    }
    if (!c.links.missions.includes(w.id)) c.links.missions.push(w.id);
    c.missionStates[w.id] ??= w.status;
    if (engine) this.#engines.set(w.id, engine);
    const by = agentActor(ask.step?.agent ?? w.lead);
    const party = this.#partyFor(c, spec, by);
    const outcome = { sent: "sent", queued: "sent", sending: "sent", delivered: "sent", held: "sent", handset: "sent", preview: "preview" }[ask.result?.status] ?? (ask.result?.status ? "failed" : "sent");
    const channel = ask.channel ?? (ask.partner ? "a2a" : "email");
    if (!asking) {
      this.#note(c, "message-out", `${by.by ?? "An agent"} wrote to ${partyName(party)} by ${CHANNEL_WORD[channel] ?? channel}: ${ask.what || ask.subject || firstSentence(ask.text)}`, { ...by, partyId: party.id, ref: w.id });
      this.#changed(c, "message");
      return this.#view(c, { lite: true });
    }
    const rules = caseRules.get();
    const stepRef = { missionId: w.id, stepIndex: Math.max(0, (w.steps ?? []).findIndex((s) => s.key === ask.key)), key: ask.key ?? null, stepId: ask.step?.id ?? null };
    const minutes = ask.dueMinutes ?? (wait ? (wait.timeoutMinutes ?? 60) : null);
    const dueAt = new Date(Date.now() + (minutes ? minutes * MINUTE : windowOf(party.role, rules) * HOUR)).toISOString();
    const request = { at: nowIso(), channel, outcome, detail: outcome === "failed" ? clip(ask.result?.reason ?? ask.result?.detail ?? "not sent", 200) : null, id: ask.result?.id ?? null, to: ask.result?.to ?? null };
    const stream = Math.max(0, (w.data?.stream?.index ?? 1) - 1);
    let cm = c.commitments.find((x) => x.source?.kind === "plan" && pendingAsk(x) && x.source.stepId === stepRef.stepId && x.source.stream === stream && (!x.source.missionId || x.source.missionId === w.id));
    if (cm) {
      Object.assign(cm, { partyId: party.id, requestedAt: nowIso(), dueAt, channel, step: stepRef, request, ...(ask.taskRequestId ? { taskRequestId: ask.taskRequestId } : {}) });
      cm.source = { ...cm.source, missionId: w.id };
      this.#note(c, "message-out", `${by.by ?? "An agent"} asked ${partyName(party)} by ${CHANNEL_WORD[channel] ?? channel}${outcome === "failed" ? ` (not sent: ${request.detail})` : ""}: ${cm.what} · due ${dueText(dueAt)} (Ref ${cm.ref})`, { ...by, partyId: party.id, ref: cm.ref });
      this.#requested(c, cm, party);
    } else {
      cm = this.#commit(c, party, { what: ask.what || ask.subject || firstSentence(ask.text) || "What the step asks", channel, dueAt, source: { kind: "mission", missionId: w.id, stepId: stepRef.stepId }, step: stepRef, request, taskRequestId: ask.taskRequestId ?? null, by });
    }
    if (ask.workOrder?.id && !c.links.records.some((r) => r.id === ask.workOrder.id)) c.links.records.push({ system: "d365", kind: "workorder", id: ask.workOrder.id, label: clip(ask.workOrder.label ?? `Work order for ${partyName(party)}`, 120) });
    cm.nextChaseAt = this.#nextChase(c, cm, rules);
    this.#changed(c, "commitment");
    return this.#view(c, { lite: true });
  }

  // ---- following the platform ----

  /** A mission linked to a case (or started for its conversation): linked, and its end on the timeline. */
  #onMission(w) {
    if (!this.#loaded || !w?.id) return;
    const linked = this.#cases.find((c) => c.links.missions.includes(w.id));
    if (!linked) {
      const thread = w.data?.scenario?.thread;
      const c = thread ? this.#cases.find((x) => x.links.threads.includes(thread) && x.state === "active") : null;
      if (!c) return;
      c.links.missions.push(w.id);
      c.missionStates[w.id] = w.status;
      const stream = Math.max(0, (w.data?.stream?.index ?? 1) - 1);
      for (const cm of c.commitments) if (cm.source?.kind === "plan" && pendingAsk(cm) && !cm.source.missionId && cm.source.stream === stream) cm.source = { ...cm.source, missionId: w.id };
      this.#note(c, "mission", `${w.id} started: ${clip(w.title, 140)}`, { by: AGENTS[w.lead]?.name ?? null, byKind: "agent", ref: w.id });
      this.#changed(c, "mission");
      return;
    }
    const c = linked;
    if (c.missionStates[w.id] === w.status) return;
    c.missionStates[w.id] = w.status;
    if (!MISSION_FINAL.has(w.status) && w.status !== "needs_attention") {
      this.#persist();
      return;
    }
    this.#note(c, "mission", `${w.id} ${w.status === "completed" ? "completed" : w.status === "needs_attention" ? "needs a person" : w.status}: ${clip(w.statusText, 160)}`, { by: AGENTS[w.lead]?.name ?? null, byKind: "agent", ref: w.id });
    if (MISSION_FINAL.has(w.status)) {
      for (const cm of c.commitments) {
        if (!pendingAsk(cm) || cm.source?.missionId !== w.id) continue;
        Object.assign(cm, { status: "cancelled", nextChaseAt: null, cancelledAt: nowIso(), request: { ...cm.request, outcome: "not-asked", detail: `Not asked: ${w.id} ended before its step` } });
      }
    }
    this.#settle(c);
    this.#changed(c, "mission");
  }

  /** A task given to a contact outside the organisation was marked done (or not) in the app or Microsoft Teams. */
  async #onDecided(r) {
    if (!this.#loaded || !r?.payload?.task) return;
    for (const c of this.#cases) {
      const cm = c.commitments.find((x) => x.taskRequestId === r.id);
      if (!cm || SETTLED.has(cm.status)) continue;
      const by = { by: r.decidedBy ?? "A person", byKind: "person" };
      if (r.status === "approved") await this.#reply(c, cm, { via: "manual", text: r.comment || "Marked done", fields: { status: "done", eta: null, note: r.comment ?? null }, by, resume: false });
      else if (r.status === "declined") await this.#reply(c, cm, { via: "manual", text: r.comment || "Could not do it", fields: { status: "blocked", eta: null, note: r.comment ?? null }, declined: true, by, resume: false });
      else {
        Object.assign(cm, { status: "cancelled", nextChaseAt: null, cancelledAt: nowIso() });
        this.#note(c, "status", `The task for ${partyName(c.parties.find((p) => p.id === cm.partyId))} is no longer waiting: ${clip(r.decidedBy, 120)}`, { partyId: cm.partyId, ref: cm.ref });
        this.#changed(c, "commitment");
      }
      return;
    }
  }

  /** A partner agent answered a mission's request over A2A: the commitment it answers takes the answer. */
  async #onExchange(ex) {
    if (!this.#loaded || !ex || ex.state === "working" || ex.purpose === "case" || this.#seen.has(ex.id) || (!ex.missionId && !ex.threadId)) return;
    for (const c of this.#cases) {
      if (c.state !== "active") continue;
      const cm = c.commitments.filter((x) => x.channel === "a2a" && OPEN.has(x.status) && !pendingAsk(x) && (ex.missionId ? x.step?.missionId === ex.missionId : c.links.threads.includes(ex.threadId)) && c.parties.find((p) => p.id === x.partyId)?.contact?.a2a === ex.partner).at(-1);
      if (!cm) continue;
      this.#seen.add(ex.id);
      if (this.#seen.size > 2000) this.#seen.delete(this.#seen.values().next().value);
      const party = c.parties.find((p) => p.id === cm.partyId);
      if (ex.state === "failed") {
        cm.request = { ...cm.request, outcome: "failed", detail: clip(ex.error ?? "The partner agent did not answer", 200) };
        this.#note(c, "message-out", `${partyName(party)}'s agent did not answer: ${clip(ex.error, 160)}`, { partyId: party?.id ?? null, ref: cm.ref });
        this.#changed(c, "commitment");
        return;
      }
      await this.#exchangeReply(c, cm, party, { text: ex.reply ?? "", state: ex.state });
      return;
    }
  }

  /**
   * An email the inbox handled without the email desk (a reply in the thread of a case's own request, or a mission's):
   * recorded on the case; one left for a person is noted instead, as the case follows it up now.
   */
  async #onInbox(inbox, m) {
    if (!this.#loaded || !m?.id || m.status === "processing" || this.#seen.has(m.id) || ["case", "own", "automatic", "alarm", "human-loop"].includes(m.route)) return;
    const ours = m.originalEmailId ? this.#byEmail(m.originalEmailId) : null;
    const record = inbox.get(m.id);
    const input = { channel: "email", from: m.from?.address ?? null, fromName: m.from?.name ?? null, subject: m.subject ?? "", text: record?.text ?? m.preview ?? "", receivedAt: m.receivedAt, raw: { inboundId: m.id } };
    const match = ours ? { ...ours, how: "thread" } : this.matchReply(input, { strict: true });
    if (!match) return;
    this.#seen.add(m.id);
    const r = await this.captureReply(input, { match });
    if (!r.matched || m.status !== "needs_person" || m.startedMissionId) return;
    await inbox.update(m.id, { route: "case", status: "logged", statusText: `Recorded on case ${r.caseId}: ${r.party} answered (Ref ${r.ref})${r.status ? `, ${r.status}` : ""}`, caseId: r.caseId }, [`Recorded on case ${r.caseId} (Ref ${r.ref}): the case follows it up`]);
  }

  /** The commitment whose request or chase was this email (a reply in its thread answers it). */
  #byEmail(emailId) {
    for (const c of this.#cases) {
      if (ENDED.has(c.state)) continue;
      const cm = c.commitments.find((x) => x.request?.id === emailId || x.chases.some((y) => y.id === emailId));
      if (cm) return { caseId: c.id, commitmentId: cm.id };
    }
    return null;
  }

  /** For the tests: empty, loaded or not, and no timers. */
  resetForTests({ loaded = true } = {}) {
    this.stop();
    this.#cases = [];
    this.#tokens = [];
    this.#engines.clear();
    this.#seen.clear();
    this.#loaded = loaded;
    this.#archivedAt = 0;
  }
}

export const cases = new Cases();
