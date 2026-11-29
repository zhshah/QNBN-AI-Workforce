import { AsyncLocalStorage } from "node:async_hooks";
import { EventEmitter } from "node:events";
import fs from "node:fs/promises";
import path from "node:path";
import { randomBytes } from "node:crypto";
import sql from "mssql";
import { config } from "./config.js";
import { auditLog } from "./audit-log.js";
import { credential } from "./azure.js";
import { crm, hotelToday, isAutopilot, nextGuestNumber } from "./crm.js";
import { applyProfile, buildGuest, checkProfile, profileOf } from "./customers.js";
import { AGENTS, CONTACTS, organisationOf } from "./personas.js";
import { buildSeedGuests } from "./seed-data.js";
import { EXAMPLE_CONTACTS, EXAMPLE_SCENARIOS, LIVE_EXAMPLE } from "./designer-examples.js";

// The examples seeded before there were editions carry no industry, yet they are the hotel's (lost luggage, a chauffeur
// running late, turndown cover, an A/C breakdown): read as the hotel edition's, so no other edition lists or runs them.
const HOTEL_EXAMPLES = new Set([...EXAMPLE_SCENARIOS.map((s) => s.id), LIVE_EXAMPLE.scenario.id]);
const withEdition = (s) => (!s.industry && HOTEL_EXAMPLES.has(s.id) ? { ...s, industry: "hospitality" } : s);
import { ASSET_IDS, DEFAULT_ASSETS } from "./facility-assets.js";
import { readJson, writeQueue } from "./store.js";
import { checkFilter } from "./platform-events.js";
import { getAction, listActions } from "./platform-actions.js";
import { checkExpression, isExpression, MAX_LENGTH as MAX_EXPRESSION } from "./expressions.js";
import { telemetry } from "./telemetry.js";
import { AUTONOMY, BUILT_IN_SKILLS, LANGUAGES, SKILLS } from "./skills.js";
import { agentMemory } from "./agent-memory.js";
import { agentAccess } from "./agent-access.js";
import { agentJobs } from "./agent-jobs.js";
import { industry } from "./industry.js";
import { crmPerson } from "./crm-people.js";
import { agentMesh } from "./agent-mesh.js";
import { cleanRecord, RECORD_ACTIONS } from "./qnbn-actions.js";
import { cleanFilters, fieldOf, MAX_ROWS, sourcesFor, useDataSources } from "./designer-data.js";
import { checkSource } from "./integration-sources.js";
import { editionOf, STRATEGIES, VENDOR_CATEGORIES } from "./vendors.js";
import { BRAND, BRAND_NAMES, SEARCH_TERMS, rebrand, rebrandDeep } from "./rebrand.js";

// DESIGNER_CACHE_FILE: a different file for the local copy (the tests use a temporary one).
const CACHE_FILE = process.env.DESIGNER_CACHE_FILE || path.join(import.meta.dirname, "..", "data", "designer-cache.json");
const writeCacheFile = writeQueue(CACHE_FILE, "designer");
// DESIGNER_VERSIONS_FILE: the processes' earlier versions while Azure SQL is not set up (the tests use a temporary one).
const VERSIONS_FILE = process.env.DESIGNER_VERSIONS_FILE || path.join(import.meta.dirname, "..", "data", "designer-versions.json");
const writeVersionsFile = writeQueue(VERSIONS_FILE, "designer-versions");
// How many versions of each process are kept.
export const KEEP_VERSIONS = 25;

/**
 * Who is saving a process, when the save comes from a request whose route does not pass the person on: a feature route
 * (server/routes/designer-versions.js) runs the Designer's saves inside it, so each version records who saved it.
 */
export const savingAs = new AsyncLocalStorage();

// The driver asks for a token on every new pool connection, and the Azure CLI sign-in takes seconds per token (enough
// to time out a reconnect after the pool has been idle), so one token is reused until shortly before it expires.
const sqlTokens = new Map();
const sqlCredential = {
  async getToken(scopes, options) {
    const key = [scopes].flat().join(" ");
    const cached = sqlTokens.get(key);
    if (cached && cached.expiresOnTimestamp - Date.now() > 5 * 60_000) return cached;
    const token = await credential.getToken(scopes, options);
    sqlTokens.set(key, token);
    return token;
  },
};

/** Voices the designer offers (each is checked by `npm run preflight`). */
export const VOICES = [
  ["en-US-Ava:DragonHDLatestNeural", "Ava · US English · female · HD"],
  ["en-US-Emma:DragonHDLatestNeural", "Emma · US English · female · HD"],
  ["en-US-Aria:DragonHDLatestNeural", "Aria · US English · female · HD"],
  ["en-US-Jenny:DragonHDLatestNeural", "Jenny · US English · female · HD"],
  ["en-US-Andrew:DragonHDLatestNeural", "Andrew · US English · male · HD"],
  ["en-US-Brian:DragonHDLatestNeural", "Brian · US English · male · HD"],
  ["en-US-Davis:DragonHDLatestNeural", "Davis · US English · male · HD"],
  ["en-US-ChristopherNeural", "Christopher · US English · male"],
  ["en-US-EmmaMultilingualNeural", "Emma · multilingual (English, Arabic) · female"],
  ["en-GB-SoniaNeural", "Sonia · British English · female"],
  ["en-GB-LibbyNeural", "Libby · British English · female"],
  ["en-GB-RyanNeural", "Ryan · British English · male"],
  ["en-GB-ThomasNeural", "Thomas · British English · male"],
  ["en-AU-WilliamNeural", "William · Australian English · male"],
  ["en-IE-EmilyNeural", "Emily · Irish English · female"],
  ["en-IN-AaravNeural", "Aarav · Indian English · male"],
  ["en-IN-PrabhatNeural", "Prabhat · Indian English · male"],
  ["en-KE-ChilembaNeural", "Chilemba · Kenyan English · male"],
  ["en-NG-AbeoNeural", "Abeo · Nigerian English · male"],
  ["en-PH-RosaNeural", "Rosa · Filipino English · female"],
  ["en-ZA-LeahNeural", "Leah · South African English · female"],
  ["en-CA-ClaraNeural", "Clara · Canadian English · female"],
  ["en-CA-LiamNeural", "Liam · Canadian English · male"],
  ["ar-QA-AmalNeural", "Amal · Qatari Arabic · female"],
  ["ar-QA-MoazNeural", "Moaz · Qatari Arabic · male"],
].map(([id, label]) => ({ id, label }));
const VOICE_IDS = new Set(VOICES.map((v) => v.id));

/** Who the built-in scenarios call or email, so the designer can show what editing a contact changes. */
export const BUILT_IN_CONTACTS = {
  airport_transfer: ["transport_vendor", "finance_manager"],
  maintenance: ["duty_engineer", "engineering_team"],
  it_incident: ["it_oncall", "it_servicedesk"],
  staff_cover: ["staff_maria", "staff_joseph", "hr_manager"],
  late_arrival: ["transport_vendor", "chauffeur", "front_office_manager", "revenue_manager", "housekeeping_supervisor"],
  waitlist_offer: ["revenue_manager"],
  late_checkout: ["housekeeping_supervisor", "front_office_manager"],
  guest_request: ["front_office_manager", "housekeeping_supervisor"],
  frontier_medical: ["oncall_doctor", "duty_manager", "security_desk", "housekeeping_supervisor", "front_office_manager"],
  frontier_group: ["travel_partner", "coach_partner", "fnb_team", "revenue_manager"],
  frontier_occasion: ["dhow_partner", "florist", "photographer", "fnb_team", "housekeeping_supervisor"],
};

export const PLACEHOLDERS = ["{guest}", "{room}", "{hotel}", "{time}", "{agent}", "{contact}", "{recipient}", "{outcome}", "{answers}", "{alarm}"];
// What an Approval step can gate: the agents' operations a person can be asked to approve (Access management › AI agents).
export const APPROVAL_OPS = ["po.approve", "po.request", "charge.post", "fee.waive", "rate.change", "booking.change", "bms.control", "handoff.start"];

// The verbs an Approval step's title may start with ("Approve the upgrade of KH-SIM-01"), as the workforce cards read
// them; not one joined to a hyphen ("Sign-off for…") or followed by a colon, "of" or nothing ("Upgrade of WB-MS-01").
const ASK_VERB = /^(?:approve|agree|authori[sz]e|sign off|sign|confirm|pay|waive|release|upgrade|book|order|buy|spend|issue|raise|grant|extend|accept|renew|credit|refund|allocate|commit|award|place|hire|replace|repair|build|fund|invest|open|start|send|deploy|dispatch|add|move|change|cancel|close|use|offer|write off|reroute|lease|rent|reserve|escalate|launch|run)\b(?!-)(?!\s*(?::|$|of\b))/i;

/**
 * What an agent asks a person to approve, worded to follow "asks to" (the mission's "Amira asks to …", the Teams card's
 * "Asks to …", "may not …"): a title that starts with a verb keeps its words, the verb in lower case ("approve the
 * upgrade of KH-SIM-01: the CTO's sign-off"); any other is asked for by name ("approve “Emergency splicing”"). The
 * step's title itself is never changed.
 */
export function askToApprove(title) {
  const text = String(title ?? "").replace(/\s+/g, " ").trim();
  const verb = text.match(ASK_VERB)?.[0];
  if (verb) return `${verb.toLowerCase()}${text.slice(verb.length)}`;
  if (!text) return "approve it";
  return /^[“"].*[”"]$/.test(text) ? `approve ${text}` : `approve “${text}”`;
}
// What a Condition step can compare; fields are any captured answer or one of CONDITION_FIELDS. "expression": the value
// is an expression ("={Score} > 7 and {Region} = \"West Bay\"", server/expressions.js) and the field is not used.
export const CONDITION_OPERATORS = ["equals", "not_equals", "contains", "not_contains", "greater", "less", "is_empty", "not_empty", "expression"];
export const CONDITION_FIELDS = ["outcome", "guest tier", "guest language", "guest nationality", "room type", "nights", "stay value", "booking status", "booking channel", "time"];

// ---- V6 steps: several things at once (parallel), a wait, another process run as a sub-process, a Dynamics 365 record ----
/** The literal a step's route takes to end its branch of a parallel step. */
export const JOIN = "join";
export const JOIN_MODES = ["all", "any"];
export const WAIT_FOR = ["reply", "time", "condition"];
// The steps whose reply a Wait step can wait for: a message or call to someone, a partner's agent, a person's task.
export const REPLY_STEPS = ["email", "sms", "whatsapp", "call", "partner", "human"];
export const D365_RECORD_OPS = ["create", "update"];
export const D365_RECORD_TABLES = ["opportunity", "workorder", "case", "task", "note", "account"];
/** What a "Write to Dynamics 365" step keeps when it names nothing: the record's reference ({Opportunity}) and its link. */
export const D365_RECORD_LABEL = { opportunity: "Opportunity", workorder: "Work order", case: "Case", task: "Task", note: "Note", account: "Account" };

// ---- V7: platform actions, AI agent jobs, values, error routes and retries, schedules and event triggers ----
/** The days a schedule runs on (none chosen: every day). */
export const CLOCK_DAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"];
/** A schedule that repeats: every so many minutes, from 5 to a day. */
export const EVERY_RANGE = { min: 5, max: 1440 };
/** An event trigger starts at most so many runs an hour (default 20). */
export const PER_HOUR_RANGE = { min: 1, max: 120, default: 20 };
/** The kinds of results an AI agent job returns. */
export const AGENT_OUTPUT_TYPES = ["text", "number", "boolean", "list"];
/** An error route and retries: at most this many tries again, this many minutes apart. */
export const RETRY_RANGE = { times: 5, delayMinutes: 60 };
/**
 * What "when a booking arrives from Dynamics 365" (trigger "d365") starts on in an edition whose customers have no
 * bookings (an industry pack with bookingWatch: false): the Dynamics 365 list that plays the booking's part there, by
 * edition (Telecommunications: its pack's “booking table pattern”, the service orders). Each new record of the list
 * ("created"), or each change to one ("changed"), starts one run about it (server/designer-watch.js).
 */
export const D365_TRIGGER_LISTS = { telecom: { source: "orders", noun: "service order" } };
/** The list a "d365" trigger watches in this edition ({ source, noun }), or null where it is about bookings (or nothing plays their part). */
export function d365ListOf(editionId = industry.active().id) {
  if (industry.pack?.(editionId)?.bookingWatch !== false) return null;
  return D365_TRIGGER_LISTS[editionOf(editionId)] ?? null;
}
const ACTION_ID = /^[a-z][a-z0-9-]*(\.[a-z0-9-]+){1,2}$/;
const INPUT_KEY = /^[a-zA-Z][a-zA-Z0-9_]{0,39}$/;
// A path in an action's result: "items.0.id" (a list's first item's id), "" or "summary" for its summary.
const RESULT_PATH = /^[A-Za-z0-9_-]+(\.[A-Za-z0-9_-]+){0,7}$/;
const MAX_INPUTS = 30;
const MAX_INPUT_TEXT = 2_000;
const MAX_OUTPUTS = 12;
const MAX_SET_VALUES = 20;
const MAX_JOB_ACTIONS = 20;
/** The label a step's own summary is kept under when it has no title. */
const SUMMARY_LABEL = { action: "Action result", agent: "Agent's job", set: "" };
/** Whether the platform's action catalog has loaded (server/actions/, at startup): until then any well-formed id is accepted. */
const catalogLoaded = () => listActions({ edition: null }).length > 0;
const MAX_BRANCHES = 6;
// The longest a wait, its time-out or an SLA can be (minutes): a week.
const MAX_WAIT_MINUTES = 10_080;
const FIELD_KEY = /^[A-Za-z][A-Za-z0-9_]{0,49}$/;

// A Wait step's condition in plain words, each phrase read as a Condition step's operator (the first that fits wins).
const UNTIL_RULES = [
  [/^(.+?)\s+(?:is|are)\s+(?:filled in|not empty|captured|recorded|known|given|in)$/i, "not_empty"],
  [/^(.+?)\s+(?:has|have)\s+(?:a value|arrived|come in|been captured|been recorded|been given)$/i, "not_empty"],
  [/^(.+?)\s+(?:arrives|comes in|is there|exists)$/i, "not_empty"],
  [/^(.+?)\s+(?:is|are)\s+(?:empty|missing|not recorded|not captured|not known)$/i, "is_empty"],
  [/^(.+?)\s+(?:does not|doesn't|do not|don't)\s+(?:contain|mention|include|say)\s+(.+)$/i, "not_contains"],
  [/^(.+?)\s+(?:contains|mentions|includes|says)\s+(.+)$/i, "contains"],
  [/^(.+?)\s+(?:is|are)\s+(?:more than|greater than|above|over|higher than|bigger than)\s+(.+)$/i, "greater"],
  [/^(.+?)\s+exceeds?\s+(.+)$/i, "greater"],
  [/^(.+?)\s*>\s*(.+)$/, "greater"],
  [/^(.+?)\s+(?:is|are)\s+(?:less than|below|under|lower than|smaller than)\s+(.+)$/i, "less"],
  [/^(.+?)\s*<\s*(.+)$/, "less"],
  [/^(.+?)\s+(?:is not|isn't|are not|aren't|does not equal|doesn't equal|is other than)\s+(.+)$/i, "not_equals"],
  [/^(.+?)\s*!=\s*(.+)$/, "not_equals"],
  [/^(.+?)\s+(?:is|are|equals|is equal to)\s+(.+)$/i, "equals"],
  [/^(.+?)\s*=\s*(.+)$/, "equals"],
];

/**
 * A Wait step's condition, in plain words on what the work captured: "{Crew ETA} is filled in", "Permit status is
 * granted", "{Quote} is more than 5000", "Ooredoo reply contains agreed", with up to four of them joined by "and" (all
 * hold) or "or" (one holds). Returns { any, clauses: [{ field, operator, value }] } (operators as a Condition step's), or
 * null when it can't be read.
 */
export function parseUntil(text) {
  const raw = String(text ?? "").replace(/\s+/g, " ").trim().replace(/[.;!]+$/, "");
  if (!raw) return null;
  const any = /\s+or\s+/i.test(raw) && !/\s+and\s+/i.test(raw);
  const parts = raw.split(any ? /\s+or\s+/i : /\s+and\s+/i).map((p) => p.trim()).filter(Boolean);
  if (!parts.length || parts.length > 4) return null;
  const clauses = [];
  for (const part of parts) {
    const rule = UNTIL_RULES.map(([re, operator]) => [re.exec(part), operator]).find(([m]) => m);
    if (!rule) return null;
    const [m, operator] = rule;
    const field = m[1].trim().replace(/^the\s+/i, "").replace(/[{}]/g, "").trim();
    const value = String(m[2] ?? "").trim().replace(/^["“'‘](.*)["”'’]$/, "$1").replace(/[{}]/g, "").trim();
    const bare = ["is_empty", "not_empty"].includes(operator);
    if (!field || field.length > 40 || (!bare && !value)) return null;
    clauses.push({ field, operator, value: bare ? "" : value.slice(0, 100) });
  }
  return { any, clauses };
}

/** How each built-in scenario starts and what it does (they are code playbooks; the designer shows them read-only). */
export const BUILT_IN_INFO = {
  airport_transfer: { trigger: "A guest asks for a car on a call", describe: (a) => `${a.concierge.name} agrees a transfer with the guest; ${a.transport.name} books it with the transport partner by phone, ${a.finance.name} drafts the purchase order, the finance manager approves above the threshold, and the emails go out.` },
  maintenance: { trigger: "A guest reports a room fault", describe: (a) => `${a.operations.name} raises a work order and phones the duty engineer; ${a.concierge.name} calls the guest back with the ETA.` },
  it_incident: { trigger: "A guest reports a Wi-Fi problem", describe: (a) => `${a.it.name} diagnoses the network, escalates to the on-call engineer by phone and the guest is updated.` },
  staff_cover: { trigger: "Operations center", describe: (a) => `${a.hr.name} checks the roster rules and phones standby staff in turn until someone accepts the shift.` },
  late_arrival: { trigger: "AI watch: arrival time + 2 h", describe: (a) => `${a.frontoffice.name} calls the guest: not coming → no-show fee, room released, waitlist; running late → room held and pickup moved by ${a.transport.name}; lost at the airport → the chauffeur is added to the live call.` },
  waitlist_offer: { trigger: "Dashboard waitlist match", describe: (a) => `${a.frontoffice.name} calls the waitlisted guest with the released room and books it.` },
  late_checkout: { trigger: "AI watch: check-out + 30 min", describe: (a) => `${a.operations.name} flags the room, ${a.finance.name} prices the options, ${a.concierge.name} calls the guest and can book the airport car.` },
  guest_request: { trigger: "A guest asks for anything else", describe: (a) => `Any request no other flow covers (the car from valet parking, amenities, luggage…): the agent for that kind of request (${a.frontoffice.name} for the car, luggage and celebrations, ${a.operations.name} for housekeeping and laundry, ${a.transport.name} for rides) raises a service ticket, picks the right person from the contacts and phones them to arrange it (the duty manager if they can't), and ${a.concierge.name} calls the guest back with the time. Designed scenarios set to "When a guest asks" take priority.` },
  frontier_medical: { trigger: "A guest asks for a doctor (call, WhatsApp, SMS, email or the lobby avatar)", describe: (a) => `${a.concierge.name} calls the guest back and brings the on-call doctor into the same call; the doctor decides (a room visit or the emergency department) and ${a.concierge.name} records only that. The duty manager is told, security escorts the doctor, housekeeping brings blankets and water, ${a.finance.name} posts the visit fee only with the guest's consent, and a wellbeing call is set for tomorrow. Emergency signs: the guest is told to call 999 and the duty manager is called at once. The AI never gives medical advice.` },
  frontier_group: { trigger: "A group's flight is cancelled (any channel)", describe: (a) => `${a.frontoffice.name} holds rooms for the group tonight at a distressed-group rate (the designated rates approver decides beyond her limit), ${a.transport.name} calls the travel agency and adds the coach company to the same call to rebook the flight and the airport coach, ${a.finance.name} raises the coach order, dinner and breakfast boxes are arranged and the group lead gets the itinerary.` },
  frontier_occasion: { trigger: "A guest asks for a special occasion (any channel)", describe: (a) => `${a.concierge.name} prices a package (private dhow, flowers, photographer, dinner on board, room surprise) and books it only after the guest says yes to the total; ${a.transport.name} calls the dhow charter and adds the florist to the same call, ${a.finance.name}'s partner orders go to the designated approver, and the guest gets the itinerary.` },
};

// Defaults come from the code and .env; saved designer values override them (and "reset" restores them).
const DEFAULT_CONTACTS = structuredClone(CONTACTS);
const DEFAULT_AGENTS = structuredClone(AGENTS);
const seedGuests = () => buildSeedGuests({ today: hotelToday(), demoPhone: config.demoGuestPhone });
const SEED_GUEST_IDS = new Set(seedGuests().map((g) => g.id));
const GUEST_ID = /^G\d{4}$/;

const MAX_STEPS = 30;
// What a designed process can say to each record, and how often a record trigger looks (minutes).
export const EACH_CHANNELS = ["email", "sms", "whatsapp", "task", "note"];
export const WATCH_EVERY = [15, 60, 240, 1440];
/** The labels a step keeps for the steps after it: a vendor step its vendor, contact, phone, rating, ETA and work order. */
export function capturedLabels(step) {
  const label = String(step?.capture ?? "").trim();
  if (step?.type === "vendor") {
    const l = label || "Vendor";
    return [l, `${l} contact`, `${l} phone`, `${l} rating`, `${l} ETA`, `${l} work order`];
  }
  if (step?.type === "crm") {
    const l = label || "Records";
    return [l, `${l} count`];
  }
  if (step?.type === "decide") {
    const l = label || "Decision";
    return [l, `${l} reason`];
  }
  if (step?.type === "subprocess") return [label || "Sub-process outcome"];
  if (step?.type === "d365record") {
    const l = label || D365_RECORD_LABEL[step.table] || "Record";
    return [l, `${l} link`];
  }
  if (step?.type === "wait") return step.for === "reply" ? [label || "Reply"] : [];
  if (step?.type === "parallel") return [];
  // A platform action or an AI agent job keeps its summary under its title and each result under its own label; a
  // "Set values" step keeps each value it works out.
  if (step?.type === "action" || step?.type === "agent") {
    const title = String(step.title ?? "").replace(/\s+/g, " ").trim().slice(0, 60) || (step.type === "action" ? getAction(String(step.action ?? ""))?.title.slice(0, 60) : null) || SUMMARY_LABEL[step.type];
    return [title, ...(Array.isArray(step.outputs) ? step.outputs.map((o) => String(o?.label ?? "").trim()).filter(Boolean) : [])];
  }
  if (step?.type === "set") return Array.isArray(step.values) ? step.values.map((v) => String(v?.label ?? "").trim()).filter(Boolean) : [];
  if (Array.isArray(step?.capture)) return step.capture;
  return label ? [label] : [];
}
const PHONE = /^\+[1-9]\d{6,14}$/;
const EMAIL = /^[^\s@<>"',;]+@[^\s@<>"',;]+\.[^\s@<>"',;]{2,}$/;
const NAME = /^\p{L}[\p{L}\p{M} .'-]{0,39}$/u;
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const STEP_ID = /^s[0-9a-z]{1,10}$/;
const SCENARIO_ID = /^SC-[0-9A-F]{6}$/;
const CONTACT_KEY = /^[a-z][a-z0-9_]{1,39}$/;
const CONTROL = /[\u0000-\u0008\u000B-\u001F\u007F]/g;

const line = (value, max) => String(value ?? "").replace(CONTROL, "").replace(/\s+/g, " ").trim().slice(0, max);
const para = (value, max) =>
  String(value ?? "")
    .replace(/\r\n?/g, "\n")
    .replace(CONTROL, "")
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
    .slice(0, max);
export const slug = (text) =>
  String(text)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 24) || "item";

class InvalidInput extends Error {
  constructor(errors) {
    super(errors.join(" · "));
    this.status = 400;
    this.errors = errors;
  }
}

class Unavailable extends Error {
  constructor(reason) {
    super(`Azure SQL is not reachable, so changes can't be saved right now (${reason}). Use "Reconnect" once it is back.`);
    this.status = 503;
  }
}

// ---------- validation ----------
function checkContact(input, key) {
  const c = {
    key,
    name: line(input.name, 80),
    role: line(input.role, 80),
    organisation: line(input.organisation, 100),
    department: line(input.department, 80),
    phone: line(input.phone, 24).replace(/[\s().-]/g, ""),
    email: line(input.email, 254),
    deliverTo: line(input.deliverTo, 254),
    standInName: line(input.standInName, 80),
    standInVoice: line(input.standInVoice, 64),
    persona: para(input.persona, 1000),
    // "phone" or "ai" fixes who answers this person's calls whatever the Operations center setting; "" follows it.
    answer: ["phone", "ai"].includes(input.answer) ? input.answer : "",
  };
  const errors = [];
  if (!c.name) errors.push("Name is required");
  if (!c.role) errors.push("Role is required");
  if (c.phone && !PHONE.test(c.phone)) errors.push("Phone must be in international format, e.g. +97455512345");
  if (c.answer === "phone" && !c.phone) errors.push('Add the phone number to ring for "Always real phone"');
  if (c.email && !EMAIL.test(c.email)) errors.push("Email address is not valid");
  if (c.deliverTo && !EMAIL.test(c.deliverTo)) errors.push("Delivery email address is not valid");
  if (c.standInVoice && !VOICE_IDS.has(c.standInVoice)) errors.push("Choose a voice from the list");
  if (errors.length) throw new InvalidInput(errors);
  return c;
}

/**
 * A contact as the AI Orchestrator would save it: an existing one (`key`) with `changes` on top (only the fields given),
 * or someone new, checked like Designer → Contacts. { input (what saveContact takes), errors }.
 */
export function contactDraft(key, changes) {
  const given = Object.fromEntries(Object.entries(changes ?? {}).filter(([, v]) => v !== undefined && v !== null && v !== ""));
  const input = { ...(key && CONTACTS[key] ? contactRow(key) : {}), ...given };
  try {
    checkContact(input, key ?? "c_draft");
    return { input, errors: [] };
  } catch (error) {
    return { input, errors: error.errors ?? [error.message] };
  }
}

const PERSON_ID = /^[\w.:@-]{1,120}$/;

/** The approver a plan named, as its approval step keeps them: { id, upn, name }, or null. */
function cleanApprover(a) {
  if (!a || typeof a !== "object") return null;
  const id = line(a.id, 120);
  const upn = line(a.upn, 254).toLowerCase();
  const person = { id: PERSON_ID.test(id) ? id : null, upn: EMAIL.test(upn) ? upn : null };
  const name = line(a.name, 80) || person.upn;
  return name && (person.id || person.upn) ? { ...person, name } : null;
}

function checkAgent(input, key, { custom = false } = {}) {
  const spend = Number(input.autonomy?.spendLimitQar);
  const a = {
    key,
    name: line(input.name, 40),
    title: line(input.title, 80),
    voice: line(input.voice, 64),
    department: line(input.department, 80),
    summary: para(input.summary, 300),
    persona: para(input.persona, 2000),
    skills: [...new Set((Array.isArray(input.skills) ? input.skills : []).filter((s) => SKILLS[s]))].slice(0, 12),
    autonomy: { mode: Object.hasOwn(AUTONOMY, input.autonomy?.mode) ? input.autonomy.mode : "approve", spendLimitQar: Number.isFinite(spend) ? Math.min(1_000_000, Math.max(0, Math.round(spend))) : 0 },
    languages: [...new Set((Array.isArray(input.languages) ? input.languages : []).filter((l) => LANGUAGES.includes(l)))].slice(0, 6),
    memory: input.memory !== false,
    custom,
    // Where a custom agent came from: the Agent Studio, an industry pack (scoped to that edition) or the orchestrator
    // (a just-in-time agent for one job, removed after `expiresAt` unless a saved process still uses it).
    industry: custom && /^[a-z][a-z0-9-]{1,30}$/.test(input.industry ?? "") ? input.industry : null,
    origin: custom && AGENT_ORIGINS.includes(input.origin) ? input.origin : custom ? "studio" : null,
    expiresAt: custom && input.expiresAt && Number.isFinite(Date.parse(input.expiresAt)) ? new Date(Date.parse(input.expiresAt)).toISOString() : null,
    createdBy: custom ? line(input.createdBy, 120) || null : null,
  };
  const errors = [];
  if (!NAME.test(a.name)) errors.push("Name: letters only, up to 40 characters");
  if (!a.title) errors.push("Title is required");
  if (!VOICE_IDS.has(a.voice)) errors.push("Choose a voice from the list");
  if (custom && !a.department) errors.push("Say which department the agent works for");
  if (custom && !a.summary) errors.push("Describe in one or two sentences what the agent does");
  if (custom && !a.skills.length) errors.push("Give the agent at least one skill");
  if (errors.length) throw new InvalidInput(errors);
  return a;
}

// The V6 steps that run under the lead agent when they name none, and the V7 ones (an action, an agent's job, values).
const FLOW_STEPS = new Set(["parallel", "wait", "subprocess", "d365record", "action", "agent", "set"]);
const minutesIn = (value) => {
  const n = Math.round(Number(value));
  return value !== null && value !== "" && Number.isFinite(n) && n >= 1 && n <= MAX_WAIT_MINUTES ? n : null;
};

/**
 * Whom a missed time limit (SLA) goes to, as the key they have here: a contact (an industry pack's own key for one it
 * installed too), a client's or vendor's person in the CRM, or an AI agent (a pack's specialist by its reference too).
 */
export function slaTarget(key) {
  const k = String(key ?? "").trim();
  if (!k) return null;
  if (CONTACTS[k] || AGENTS[k]) return k;
  const installed = industry.contactKey(k);
  if (installed !== k && CONTACTS[installed]) return installed;
  if (AGENTS[`x_${k}`]) return `x_${k}`;
  return crmPerson(k) ? k : null;
}

/** A step's time limit (SLA): { minutes, escalateTo, message }, or null when none is set. */
function checkSla(input, where, errors) {
  if (!input || typeof input !== "object") return null;
  const given = line(input.escalateTo, 50);
  if ((input.minutes === undefined || input.minutes === null || input.minutes === "") && !given) return null;
  const minutes = minutesIn(input.minutes);
  const escalateTo = slaTarget(given);
  if (minutes === null) errors.push(`${where}: the time limit (SLA) must be from 1 minute to 7 days`);
  if (!given) errors.push(`${where}: say who is told when the time limit (SLA) is missed`);
  else if (!escalateTo) errors.push(`${where}: the time limit (SLA) goes to someone who is not in your contacts or AI agents`);
  return { minutes: minutes ?? 1, escalateTo: escalateTo ?? given, message: para(input.message, 600) };
}

/** Every route out of a step, its error route too (a parallel step's own branches are walked on their own). */
const routesOf = (step) => (step.type === "parallel" ? [step.next] : [step.next, step.otherwise, step.noAnswer, step.timeout, step.onError, ...(step.outcomes ?? []).map((o) => o.next), ...(step.routes ?? []).map((o) => o.next)]).filter(Boolean);

/** A parallel step's branches each reach "join" (a step with no route out ends its branch too); "join" only ends a branch. */
function checkBranches(steps, errors) {
  const byId = new Map(steps.map((step, i) => [step.id, { step, n: i + 1 }]));
  const reachesJoin = (start) => {
    const seen = new Set();
    const stack = [start];
    while (stack.length) {
      const id = stack.pop();
      if (id === JOIN) return true;
      if (seen.has(id) || !byId.has(id)) continue;
      seen.add(id);
      const step = byId.get(id).step;
      if (step.type === "end") continue;
      const out = routesOf(step);
      if (!out.length) return true;
      stack.push(...out);
    }
    return false;
  };
  const main = new Set();
  const walk = (id) => {
    if (!id || id === JOIN || main.has(id) || !byId.has(id)) return;
    main.add(id);
    for (const next of routesOf(byId.get(id).step)) walk(next);
  };
  walk(steps[0]?.id);
  for (const id of main) if (routesOf(byId.get(id).step).includes(JOIN)) errors.push(`Step ${byId.get(id).n}: “join” only ends a branch of a parallel step, and this step is not in one`);
  for (const { step, n } of byId.values()) {
    if (step.type !== "parallel") continue;
    step.branches.forEach((b, k) => {
      if (byId.has(b) && !reachesJoin(b)) errors.push(`Step ${n}: branch ${k + 1} never reaches “join”: route its last step to “join”`);
    });
  }
}

const DAY_NAMES = { mon: "Mon", tue: "Tue", wed: "Wed", thu: "Thu", fri: "Fri", sat: "Sat", sun: "Sun" };
const daysText = (days) => {
  const set = new Set(days ?? []);
  if (!set.size || set.size === 7) return "every day";
  if (set.size === 5 && ["mon", "tue", "wed", "thu", "fri"].every((d) => set.has(d))) return "on weekdays";
  if (set.size === 5 && ["sun", "mon", "tue", "wed", "thu"].every((d) => set.has(d))) return "from Sunday to Thursday";
  if (set.size === 2 && set.has("sat") && set.has("sun")) return "at weekends";
  return `on ${CLOCK_DAYS.filter((d) => set.has(d)).map((d) => DAY_NAMES[d]).join(", ")}`;
};

/** How a process starts, in a few words ("At 08:00 on weekdays", "Every 30 minutes", "When email.received happens"). */
export function triggerText(t, editionId = industry.active().id) {
  const off = t?.armed === false && ["clock", "event"].includes(t?.type) ? " (switched off)" : "";
  if (t?.type === "clock") return `${t.every ? `Every ${t.every} minutes` : `At ${t.at}`} ${daysText(t.days)}${off}`;
  if (t?.type === "event") return `When ${(t.events ?? []).join(" or ") || "an event"} happens${t.where?.length ? " (with conditions)" : ""}${off}`;
  if (t?.type === "d365") return `When a ${d365ListOf(editionId)?.noun ?? "booking"} is ${t.d365?.event === "changed" ? "changed" : "created"} in Dynamics 365`;
  if (t?.type === "record") return `When a Dynamics 365 record matches${t.record?.armed ? "" : " (switched off)"}`;
  if (t?.type === "request") return `When a guest asks: ${t.when ?? ""}`.trim();
  if (t?.type === "signal") return `When a signal appears: ${t.signal?.match ?? ""}`.trim();
  return "When someone runs it";
}

/**
 * A schedule: { type: "clock", at: "HH:MM" | null, every: minutes | null (exactly one of them), days: ["mon", …] (none:
 * every day), armed } in the organisation's time zone. A schedule saved before there were days, repeats and a switch
 * ({ at }) is the same time every day, off until someone turns it on (server/designer-schedule.js starts it).
 */
function checkClock(t, errors) {
  const given = (v) => v !== null && v !== undefined && String(v).trim() !== "";
  const at = given(t?.at) ? line(t.at, 8) : null;
  const every = given(t?.every) ? Math.round(Number(t.every)) : null;
  const days = Array.isArray(t?.days) ? t.days.map((d) => String(d ?? "").trim().toLowerCase().slice(0, 3)) : [];
  if (at !== null && every !== null) errors.push("A schedule runs at a time of day or every so many minutes, not both");
  else if (at === null && every === null) errors.push("Say when the schedule runs: a time of day (HH:MM) or every so many minutes");
  else if (at !== null && !HHMM.test(at)) errors.push("The trigger time must be HH:MM (the organisation's time zone)");
  else if (every !== null && !(Number.isFinite(every) && every >= EVERY_RANGE.min && every <= EVERY_RANGE.max)) errors.push(`A repeating schedule runs every ${EVERY_RANGE.min} to ${EVERY_RANGE.max} minutes`);
  if (days.some((d) => !CLOCK_DAYS.includes(d))) errors.push(`Choose the schedule's days from ${CLOCK_DAYS.join(", ")} (none: every day)`);
  return { type: "clock", at: every === null ? at : null, every: at === null && Number.isFinite(every) ? every : null, days: CLOCK_DAYS.filter((d) => days.includes(d)), armed: t?.armed === true };
}

/**
 * An event trigger: { type: "event", events: ["module.event" or "module.*", …], where: [{ field, op, value }], perHour,
 * armed } checked as the event bus checks a filter (server/platform-events.js). Off until someone turns it on
 * (server/designer-events.js starts it).
 */
function checkEventTrigger(t, errors) {
  let filter = { types: [], where: [] };
  try {
    filter = checkFilter({ types: Array.isArray(t?.events) ? t.events : [], where: t?.where });
  } catch (error) {
    for (const e of error.errors ?? [error.message]) errors.push(`The trigger: ${e}`);
  }
  if (filter.types.includes("*")) errors.push("The trigger: choose which events start it (a process can't start on every event)");
  const given = t?.perHour !== undefined && t?.perHour !== null && String(t.perHour).trim() !== "";
  const perHour = given ? Math.round(Number(t.perHour)) : PER_HOUR_RANGE.default;
  const fits = Number.isFinite(perHour) && perHour >= PER_HOUR_RANGE.min && perHour <= PER_HOUR_RANGE.max;
  if (!fits) errors.push(`The trigger starts at most ${PER_HOUR_RANGE.min} to ${PER_HOUR_RANGE.max} runs an hour`);
  return { type: "event", at: null, events: filter.types, where: filter.where, perHour: fits ? perHour : PER_HOUR_RANGE.default, armed: t?.armed === true };
}

/** A step's retries: { times: 1-5, delayMinutes: 0-60 }, or null for none (times 0 is none). */
function checkRetry(input, where, errors) {
  if (!input || typeof input !== "object") return null;
  const times = Math.round(Number(input.times ?? 0));
  const delayMinutes = Math.round(Number(input.delayMinutes ?? 0));
  const timesOk = Number.isFinite(times) && times >= 0 && times <= RETRY_RANGE.times;
  const delayOk = Number.isFinite(delayMinutes) && delayMinutes >= 0 && delayMinutes <= RETRY_RANGE.delayMinutes;
  if (!timesOk) errors.push(`${where}: try again 0 to ${RETRY_RANGE.times} times`);
  if (!delayOk) errors.push(`${where}: wait 0 to ${RETRY_RANGE.delayMinutes} minutes between tries`);
  return timesOk && delayOk && times > 0 ? { times, delayMinutes } : null;
}

/** A label a step keeps a value under: up to 40 characters, no braces; "" when it is not one. */
const labelOf = (value) => {
  const label = String(value ?? "").replace(/\s+/g, " ").trim();
  return label && label.length <= 40 && !/[{}]/.test(label) ? label : "";
};

/**
 * An action step's or an agent job's results: [{ label, from }] (a path in the action's result) or [{ label, type,
 * description }] (what the agent returns). Labels are unique, and none is the step's own summary label (`taken`).
 */
function checkOutputs(list, where, errors, { kind, taken = [] }) {
  const out = [];
  const seen = new Set(taken.filter(Boolean).map((l) => l.toLowerCase()));
  const given = Array.isArray(list) ? list : [];
  if (given.length > MAX_OUTPUTS) errors.push(`${where}: at most ${MAX_OUTPUTS} results to keep`);
  for (const o of given.slice(0, MAX_OUTPUTS)) {
    const label = labelOf(o?.label);
    if (!label) {
      errors.push(`${where}: give each result a label of up to 40 characters (no braces), to use it as {Label} later`);
      continue;
    }
    if (seen.has(label.toLowerCase())) {
      errors.push(`${where}: “${label}” is kept twice: give each result its own label`);
      continue;
    }
    seen.add(label.toLowerCase());
    if (kind === "action") {
      const from = line(o?.from, 120);
      if (from && !RESULT_PATH.test(from)) errors.push(`${where}: “${from}” is not a path in the action's result (e.g. items.0.id, or summary)`);
      out.push({ label, from });
    } else {
      const type = AGENT_OUTPUT_TYPES.includes(o?.type) ? o.type : null;
      if (!type) errors.push(`${where}: “${label}” is text, a number, yes or no, or a list`);
      out.push({ label, type: type ?? "text", description: para(o?.description, 300) });
    }
  }
  return out;
}

/** An action step's inputs: { key: "text with {placeholders}" }, at most 30, each at most 2,000 characters. */
function checkInputs(raw, where, errors) {
  const inputs = {};
  const given = raw && typeof raw === "object" && !Array.isArray(raw) ? Object.entries(raw) : [];
  if (given.length > MAX_INPUTS) errors.push(`${where}: at most ${MAX_INPUTS} inputs`);
  for (const [k, v] of given.slice(0, MAX_INPUTS)) {
    const key = String(k ?? "").trim();
    if (!INPUT_KEY.test(key)) {
      errors.push(`${where}: “${clipText(key, 40) || "(empty)"}” is not an input of a platform action`);
      continue;
    }
    if (v === null || v === undefined) continue;
    const text = typeof v === "string" ? v : typeof v === "number" || typeof v === "boolean" ? String(v) : JSON.stringify(v);
    if (text.length > MAX_INPUT_TEXT) errors.push(`${where}: the input “${key}” is longer than ${MAX_INPUT_TEXT.toLocaleString("en-US")} characters`);
    const value = para(text, MAX_INPUT_TEXT);
    if (value) inputs[key] = value;
  }
  return inputs;
}
const clipText = (value, max) => String(value ?? "").replace(/\s+/g, " ").trim().slice(0, max);

/** Normalises a scenario from the designer; returns it with warnings, or throws with every problem found. */
export function checkScenario(input, id) {
  const errors = [];
  // Warnings beyond the steps nothing reaches: a trigger that can't start the process in this edition, an input the action does not take.
  const notes = [];
  const type = ["clock", "request", "signal", "d365", "record", "event"].includes(input.trigger?.type) ? input.trigger.type : "manual";
  // Dynamics 365 lists, vendors and record triggers belong to an edition: the scenario's pack, else the running one.
  const editionId = /^[a-z][a-z0-9-]{1,30}$/.test(input.industry ?? "") ? input.industry : industry.active().id;
  const edition = editionOf(editionId);
  const sources = sourcesFor(edition);
  const knownSource = (key) => sources.some((x) => x.key === key);
  const watch = type === "record" ? input.trigger?.record ?? {} : null;
  const watchSource = watch ? line(watch.source, 20) : null;
  const signalKind = ["predictive", "detection", "business", "any"].includes(input.trigger?.signal?.kind) ? input.trigger.signal.kind : "any";
  // Where the edition's customers have no bookings, a "d365" trigger starts on a Dynamics 365 list's records instead.
  const d365List = type === "d365" ? d365ListOf(editionId) : null;
  const s = {
    id,
    name: line(input.name, 80),
    description: para(input.description, 400),
    leadAgent: line(input.leadAgent, 20),
    // "request": the concierge starts it when a guest asks for what `when` describes, for that guest.
    // "signal": autonomous operations start it when a signal of that kind whose title or category matches appears.
    // "clock": a schedule (server/designer-schedule.js); "event": a platform event (server/designer-events.js).
    trigger:
      type === "clock"
        ? checkClock(input.trigger, errors)
        : type === "event"
          ? checkEventTrigger(input.trigger, errors)
          : type === "request"
            ? { type, at: null, when: para(input.trigger.when, 300) }
            : type === "signal"
              ? { type, at: null, signal: { kind: signalKind, match: line(input.trigger.signal?.match, 80) } }
              : type === "d365"
                ? { type, at: null, d365: { event: ["created", "changed"].includes(input.trigger.d365?.event) ? input.trigger.d365.event : "created" } }
                : type === "record"
                  ? { type, at: null, record: { source: watchSource, filters: knownSource(watchSource) ? cleanFilters(watchSource, watch.filters) : [], every: WATCH_EVERY.includes(Number(watch.every)) ? Number(watch.every) : 60, max: Math.max(1, Math.min(5, Math.round(Number(watch.max) || 3))), armed: watch.armed === true } }
                  : { type, at: null },
    // "d365": a booking created (or changed) in Dynamics 365 starts it, for that guest (server/designer-watch.js); in an
    // edition without bookings, each new (or changed) record of the list that plays their part, about that record.
    // "record": a record of a Dynamics 365 list (a client, an agreement, a vendor…): the record trigger's, or chosen when run.
    // "event": the event that started the run is its record ({record.<field>} reads the event's data).
    subject:
      type === "request" || (type === "d365" && !d365List)
        ? { type: "guest", guestId: null }
        : type === "d365"
          ? { type: "record", guestId: null, source: d365List.source, recordId: null }
          : type === "record"
            ? { type: "record", guestId: null, source: watchSource, recordId: null }
            : type === "event"
              ? { type: "none", guestId: null }
              : input.subject?.type === "guest"
                ? { type: "guest", guestId: line(input.subject.guestId, 12) || null }
                : input.subject?.type === "record"
                  ? { type: "record", guestId: null, source: line(input.subject.source, 20), recordId: line(input.subject.recordId, 40) || null }
                  : { type: "none", guestId: null },
    // The industry pack a scenario was installed from (Industry Studio); null for the hotel's own.
    industry: /^[a-z][a-z0-9-]{1,30}$/.test(input.industry ?? "") ? input.industry : null,
    steps: [],
  };
  if (!s.name) errors.push("Give the scenario a name");
  if (!AGENTS[s.leadAgent]) errors.push("Choose the agent who leads the scenario");
  if (s.trigger.type === "request" && s.trigger.when.length < 8) errors.push(`Describe what the guest asks for, so ${AGENTS.concierge.name} knows when to start it`);
  if (s.trigger.type === "signal" && s.trigger.signal.match.length < 3) errors.push("Say which signals start it (words in the signal's title, e.g. \"cold room\" or \"Platinum arrival\")");
  // Bookings reach the booking system from Dynamics 365 only where the edition's customers have stays; elsewhere a list
  // plays their part (D365_TRIGGER_LISTS), or nothing does.
  if (s.trigger.type === "d365" && !d365List && industry.pack?.(editionId)?.bookingWatch === false) notes.push("No bookings come from Dynamics 365 in this edition, so this trigger never starts the process: use “When a Dynamics 365 record matches” or “When something happens” instead");
  if (s.subject.guestId && !crm.get(s.subject.guestId)) errors.push("The chosen guest is not in the booking system");
  if (s.trigger.type === "clock" && s.subject.type === "guest" && !s.subject.guestId) errors.push("A timed scenario about a guest needs the guest chosen");
  if (s.trigger.type === "record") {
    if (!knownSource(watchSource)) errors.push("Choose the Dynamics 365 list whose records start the scenario");
    else if (!s.trigger.record.filters.length) errors.push("Add at least one condition to the record trigger, so it starts only for the records that matter");
  }
  if (s.subject.type === "record" && !knownSource(s.subject.source)) errors.push("Choose which kind of record the scenario is about");
  // Started by the clock or a signal, nobody is there to choose the record: it is saved with the process.
  if (s.subject.type === "record" && !s.subject.recordId && ["clock", "signal"].includes(s.trigger.type)) errors.push("A process about a record that starts by itself needs its record chosen in “About” (or let each matching Dynamics 365 record start it)");

  const raw = Array.isArray(input.steps) ? input.steps : [];
  if (!raw.length) errors.push("Add at least one step");
  if (raw.length > MAX_STEPS) errors.push(`At most ${MAX_STEPS} steps`);
  const ids = raw.map((r) => String(r?.id ?? ""));
  if (new Set(ids).size !== ids.length) errors.push("Two steps share an id");
  // The labels the scenario's steps capture (calls' answers, a partner agent's reply): an approval can read its amount from one.
  // `knownLabels`: what an orchestrated plan's other workstreams hand over before this one starts.
  const captured = new Set(
    [...raw.flatMap((r) => capturedLabels(r)), ...(Array.isArray(input.knownLabels) ? input.knownLabels : [])]
      .map((label) => line(label, 40).toLowerCase())
      .filter(Boolean),
  );
  // What "Choose a vendor" steps keep (reached as "pick:<label>") and the lists "Find in Dynamics 365" steps keep.
  const vendorLabels = new Set(raw.filter((r) => r?.type === "vendor").map((r) => (line(r.capture, 40) || "Vendor").toLowerCase()));
  const listLabels = new Set(raw.filter((r) => r?.type === "crm").map((r) => (line(r.capture, 40) || "Records").toLowerCase()));
  // A route to "join" ends a branch: only a process with a parallel step has branches.
  const hasParallel = raw.some((r) => r?.type === "parallel");

  raw.slice(0, MAX_STEPS).forEach((r, i) => {
    const where = `Step ${i + 1}`;
    const id = String(r?.id ?? "");
    if (!STEP_ID.test(id)) errors.push(`${where}: invalid id`);
    const target = (value, what) => {
      const next = String(value ?? "");
      if (next === JOIN) {
        if (!hasParallel) errors.push(`${where}: ${what} goes to “join”, but no parallel step has branches to join`);
        return next;
      }
      if (next && !ids.includes(next)) errors.push(`${where}: ${what} goes to a step that no longer exists`);
      if (next && next === id) errors.push(`${where}: ${what} cannot go back to the same step`);
      return next;
    };
    const agent = line(r?.agent, 20);
    // Parallel, wait, sub-process and Dynamics 365 record steps run under the lead agent when they name none.
    const flowStep = FLOW_STEPS.has(r?.type);
    if (r?.type !== "end" && r?.type !== "condition" && (flowStep ? agent && !AGENTS[agent] : !AGENTS[agent])) errors.push(`${where}: choose an agent`);
    const stepAgent = flowStep && !agent ? s.leadAgent : agent;
    const person = (key, what) => {
      if (key === "guest") {
        if (s.subject.type !== "guest") errors.push(`${where}: ${what} is the guest, so set "About" to a guest`);
      } else if (key === "record") {
        if (s.subject.type !== "record") errors.push(`${where}: ${what} is the record's contact, so set "About" to a record`);
      } else if (key.startsWith("pick:")) {
        if (!vendorLabels.has(key.slice(5).toLowerCase())) errors.push(`${where}: no "Choose a vendor" step keeps “${key.slice(5)}” for ${what}`);
      } else if (!CONTACTS[key] && !crmPerson(key)) errors.push(`${where}: choose ${what} from your contacts, a client's representatives or a vendor's people in the CRM`);
      return key;
    };

    if (r?.type === "call") {
      const outcomes = [];
      for (const o of Array.isArray(r.outcomes) ? r.outcomes.slice(0, 6) : []) {
        const label = line(o?.label, 60);
        if (!label) continue;
        let key = slug(label);
        while (outcomes.some((x) => x.key === key)) key = `${key.slice(0, 21)}_${outcomes.length + 1}`;
        outcomes.push({ key, label, next: target(o?.next, `"${label}"`) });
      }
      const capture = [...new Set((Array.isArray(r.capture) ? r.capture : []).map((c) => line(c, 40)).filter(Boolean))].slice(0, 6);
      const contact = person(line(r.contact, 50), "who to call");
      const partner = r.partner?.contact ? { contact: line(r.partner.contact, 40), when: para(r.partner.when, 300), behaviour: para(r.partner.behaviour, 800) } : null;
      if (partner) {
        if (!CONTACTS[partner.contact]) errors.push(`${where}: choose who can be added to the call from your contacts`);
        else if (partner.contact === contact) errors.push(`${where}: the person added to the call must be someone else`);
      }
      const goal = para(r.goal, 400);
      if (!goal) errors.push(`${where}: describe the goal of the call`);
      if (!outcomes.length) errors.push(`${where}: add at least one possible outcome`);
      if (new Set(capture.map(slug)).size !== capture.length) errors.push(`${where}: two "information to capture" labels are too similar`);
      s.steps.push({
        id,
        type: "call",
        agent,
        contact,
        title: line(r.title, 80),
        goal,
        facts: para(r.facts, 1500),
        script: para(r.script, 800),
        outcomes,
        capture,
        noAnswer: target(r.noAnswer, "No answer"),
        partner,
        behaviour: para(r.behaviour, 800),
      });
    } else if (r?.type === "email") {
      const to = person(line(r.to, 50), "the recipient");
      const subject = line(r.subject, 120);
      const message = para(r.message, 1500);
      if (!subject) errors.push(`${where}: the email needs a subject`);
      if (!message) errors.push(`${where}: the email needs a message`);
      s.steps.push({ id, type: "email", agent, to, subject, message, next: target(r.next, "Then") });
    } else if (r?.type === "whatsapp") {
      const to = person(line(r.to, 50), "the recipient");
      const message = para(r.message, 1500);
      if (!message) errors.push(`${where}: the WhatsApp message needs a text`);
      s.steps.push({ id, type: "whatsapp", agent, to, message, next: target(r.next, "Then") });
    } else if (r?.type === "condition") {
      const field = line(r.field, 40).replace(/[{}]/g, "");
      const operator = CONDITION_OPERATORS.includes(r.operator) ? r.operator : "equals";
      if (operator === "expression") {
        // The value is an expression that is true or false: the field is not used.
        const value = line(r.value, MAX_EXPRESSION + 20);
        if (!isExpression(value)) errors.push(`${where}: write the expression after an “=”, e.g. ={Score} > 7`);
        else {
          const problem = checkExpression(value);
          if (problem) errors.push(`${where}: ${problem}`);
        }
        s.steps.push({ id, type: "condition", agent: AGENTS[agent] ? agent : s.leadAgent, title: line(r.title, 80), field, operator, value, next: target(r.next, "Yes"), otherwise: target(r.otherwise, "No") });
      } else {
        const value = line(r.value, 100);
        if (!field) errors.push(`${where}: choose what the condition checks`);
        if (!["is_empty", "not_empty"].includes(operator) && !value) errors.push(`${where}: give the value to compare with`);
        s.steps.push({ id, type: "condition", agent: AGENTS[agent] ? agent : s.leadAgent, title: line(r.title, 80), field, operator, value, next: target(r.next, "Yes"), otherwise: target(r.otherwise, "No") });
      }
    } else if (r?.type === "task") {
      const title = line(r.title, 80);
      if (!title) errors.push(`${where}: say what the agent does`);
      s.steps.push({ id, type: "task", agent, title, detail: para(r.detail, 400), next: target(r.next, "Then") });
    } else if (r?.type === "d365") {
      const title = line(r.title, 120);
      if (!title) errors.push(`${where}: give the Dynamics 365 task a subject`);
      s.steps.push({ id, type: "d365", agent, title, detail: para(r.detail, 800), next: target(r.next, "Then") });
    } else if (r?.type === "sms") {
      const to = person(line(r.to, 50), "the recipient");
      const message = para(r.message, 600);
      if (!message) errors.push(`${where}: the SMS needs a text`);
      s.steps.push({ id, type: "sms", agent, to, message, next: target(r.next, "Then") });
    } else if (r?.type === "approval") {
      // A gate: the agent's access policy decides, and above its limit (or when signOff is set) a person approves.
      const title = line(r.title, 120);
      const op = APPROVAL_OPS.includes(r.op) ? r.op : "po.approve";
      const amount = r.amount === null || r.amount === undefined || r.amount === "" ? null : Math.round(Number(r.amount));
      // The one person who decides, when a plan named them ({ id, upn, name }: the plan check made sure they may).
      const approver = cleanApprover(r.approver);
      // The amount, when only a captured answer has it (a quote on a call) or a field of the record the process is about
      // ("record.Monthly charge (QAR)": a new order's value): read from it when the step runs, and then a person always decides.
      const amountFrom = amount === null ? line(r.amountFrom, 40).replace(/[{}]/g, "") || null : null;
      const fromRecord = /^record\.(.+)$/i.exec(amountFrom ?? "")?.[1]?.trim();
      if (!title) errors.push(`${where}: say what needs approving`);
      if (amount !== null && !(Number.isFinite(amount) && amount >= 0 && amount <= 100_000_000)) errors.push(`${where}: the amount must be a number of QAR (or empty)`);
      if (r.approver && !approver) errors.push(`${where}: the approver needs a name and their directory ID or account`);
      if (fromRecord) {
        if (s.subject.type !== "record") errors.push(`${where}: the amount is read from the record's “${fromRecord}”, so set "About" to a record`);
        else if (!knownSource(s.subject.source) || !fieldOf(s.subject.source, fromRecord)) errors.push(`${where}: the record has no field “${fromRecord}” to read the amount from`);
      } else if (amountFrom && !captured.has(amountFrom.toLowerCase())) errors.push(`${where}: no step captures “${amountFrom}”, the answer the amount is read from`);
      s.steps.push({ id, type: "approval", agent, title, op, amount: Number.isFinite(amount) ? amount : null, signOff: r.signOff !== false || Boolean(approver) || Boolean(amountFrom), ...(approver ? { approver } : {}), ...(amountFrom ? { amountFrom } : {}), detail: para(r.detail, 400), next: target(r.next, "Approved"), otherwise: target(r.otherwise, "Declined") });
    } else if (r?.type === "partner") {
      // A request to a partner organisation's AI agent over A2A (the Agent Mesh): its reply is kept for later steps.
      const partner = line(r.partner, 40);
      const message = para(r.message, 1500);
      if (!agentMesh.known(partner)) errors.push(`${where}: choose a partner agent from the Agent Mesh`);
      if (!message) errors.push(`${where}: write what the agent asks the partner's agent`);
      s.steps.push({ id, type: "partner", agent, partner, title: line(r.title, 100), message, capture: line(r.capture, 40) || `${agentMesh.known(partner)?.organisation.split(" (")[0] ?? "Partner"} reply`, next: target(r.next, "Then") });
    } else if (r?.type === "record") {
      // An action on QNBN's records (Telecommunications): a complaint, a billing dispute, central office access, planned works, a ticket or an order.
      const record = cleanRecord(r.record);
      if (!RECORD_ACTIONS[r.record?.action]) errors.push(`${where}: choose what the agent does to QNBN's records`);
      s.steps.push({ id, type: "record", agent, title: line(r.title, 120) || RECORD_ACTIONS[record.action].label, record, next: target(r.next, "Then") });
    } else if (r?.type === "human") {
      // A person's task: a colleague in Microsoft Entra ID (assignee) or a contact (to); the mission waits until it is
      // marked done. Done → next, can't do it → otherwise.
      const assignee = cleanApprover(r.assignee);
      const to = !assignee && r.to ? person(line(r.to, 50), "who does the task") : null;
      const title = line(r.title, 120);
      const dueMinutes = Number.isFinite(Number(r.dueMinutes)) && Number(r.dueMinutes) > 0 ? Math.min(10_080, Math.round(Number(r.dueMinutes))) : null;
      if (!title) errors.push(`${where}: say what the person does`);
      if (!assignee && !to) errors.push(`${where}: choose who does the task (a colleague or a contact)`);
      if (to === "guest") errors.push(`${where}: a task goes to a colleague or a contact, not the guest`);
      s.steps.push({ id, type: "human", agent, title, message: para(r.message, 800), ...(assignee ? { assignee } : { to }), ...(dueMinutes ? { dueMinutes } : {}), channel: ["sms", "whatsapp", "email"].includes(r.channel) ? r.channel : null, capture: line(r.capture, 40) || null, next: target(r.next, "Done"), otherwise: target(r.otherwise, "Not done") });
    } else if (r?.type === "data") {
      // The agent reads the connected systems (read only) during the work; the answer is captured for later steps.
      const question = para(r.question, 400);
      if (question.length < 8) errors.push(`${where}: write the question the agent asks the systems`);
      s.steps.push({ id, type: "data", agent, title: line(r.title, 120), question, capture: line(r.capture, 40) || "Data check", ...(r.verify === true ? { verify: true, otherwise: target(r.otherwise, "Not verified") } : {}), next: target(r.next, "Then") });
    } else if (r?.type === "crm") {
      // Finds records in a Dynamics 365 list with no code (the list, a few filters, the order, how many); kept for later steps.
      const source = line(r.source, 20);
      if (!knownSource(source)) errors.push(`${where}: choose which Dynamics 365 list to look in`);
      const sortField = knownSource(source) && r.sort?.field ? fieldOf(source, r.sort.field) : null;
      s.steps.push({ id, type: "crm", agent, title: line(r.title, 120), source, filters: knownSource(source) ? cleanFilters(source, r.filters) : [], sort: sortField ? { field: sortField.key, dir: r.sort.dir === "desc" ? "desc" : "asc" } : null, limit: Math.max(1, Math.min(MAX_ROWS, Math.round(Number(r.limit) || 10))), capture: line(r.capture, 40) || "Records", next: target(r.next, "Then"), otherwise: target(r.otherwise, "None found") });
    } else if (r?.type === "each") {
      // The same email, SMS, WhatsApp, Dynamics 365 task or note for each record a Find step kept, with the record's fields.
      const list = line(r.list, 40);
      const channel = EACH_CHANNELS.includes(r.channel) ? r.channel : "email";
      const subject = line(r.subject, 120);
      const message = para(r.message, 1500);
      if (!listLabels.has(list.toLowerCase())) errors.push(`${where}: choose the records to go through (what a "Find in Dynamics 365" step keeps)`);
      if (!message) errors.push(`${where}: write what goes to each record`);
      if (["email", "task", "note"].includes(channel) && !subject) errors.push(`${where}: give the ${channel === "email" ? "email a subject" : channel === "task" ? "task a subject" : "note a title"}`);
      s.steps.push({ id, type: "each", agent, title: line(r.title, 120), list, channel, subject, message, max: Math.max(1, Math.min(25, Math.round(Number(r.max) || 10))), capture: line(r.capture, 40) || `${list} reached`, next: target(r.next, "Then") });
    } else if (r?.type === "vendor") {
      // The best vendor for the job from Dynamics 365 (category or service, area, strategy, requirements); coming back to
      // this step picks the next one. The chosen vendor's contact is reached as "pick:<label>".
      const category = line(r.category, 80);
      const service = line(r.service, 80);
      const known = VENDOR_CATEGORIES[edition].includes(category);
      if (!known && !service) errors.push(`${where}: choose the kind of vendor (a category) or name the service`);
      s.steps.push({ id, type: "vendor", agent, title: line(r.title, 120), category: known ? category : "", service, area: line(r.area, 80), strategy: STRATEGIES[r.strategy] ? r.strategy : "best", security: r.security === true, allDay: r.allDay === true, workOrder: r.workOrder === true, capture: line(r.capture, 40) || "Vendor", next: target(r.next, "Then"), otherwise: target(r.otherwise, "No vendor available") });
    } else if (r?.type === "decide") {
      // The agent weighs what the work knows and takes one of the routes, saying why.
      const question = para(r.question, 400);
      const routes = [];
      for (const o of Array.isArray(r.routes) ? r.routes.slice(0, 4) : []) {
        const label = line(o?.label, 60);
        if (!label || routes.some((x) => x.label.toLowerCase() === label.toLowerCase())) continue;
        routes.push({ label, when: para(o?.when, 300), next: target(o?.next, `"${label}"`) });
      }
      if (question.length < 8) errors.push(`${where}: write what the agent decides`);
      if (routes.length < 2) errors.push(`${where}: give at least two routes to choose between`);
      s.steps.push({ id, type: "decide", agent, title: line(r.title, 120), question, routes, capture: line(r.capture, 40) || "Decision" });
    } else if (r?.type === "parallel") {
      // Several things at once: each branch is a chain of steps from its first one, ended by a route to "join"; the
      // process carries on at "Then" when every branch is done ("all") or the first one is ("any": the others stop).
      const branches = [...new Set((Array.isArray(r.branches) ? r.branches : []).map((b) => String(b ?? "").trim()).filter(Boolean))];
      if (branches.length < 2) errors.push(`${where}: give the parallel step at least two branches`);
      if (branches.length > MAX_BRANCHES) errors.push(`${where}: at most ${MAX_BRANCHES} branches`);
      for (const b of branches.slice(0, MAX_BRANCHES)) {
        if (b === JOIN) errors.push(`${where}: a branch starts at a step, not at “join”`);
        else target(b, "a branch");
      }
      const next = target(r.next, "Then");
      if (next && branches.includes(next)) errors.push(`${where}: “Then” goes to one of its own branches: route it to the step after the branches join`);
      s.steps.push({ id, type: "parallel", agent: stepAgent, title: line(r.title, 120), branches: branches.slice(0, MAX_BRANCHES).filter((b) => b !== JOIN), join: JOIN_MODES.includes(r.join) ? r.join : "all", next });
    } else if (r?.type === "wait") {
      // The process waits: some minutes, a reply to an earlier step (a message, a call, a partner's agent, a person's
      // task) or a condition on what was captured. A reply or condition that does not come in time takes the time-out
      // route (else "Then"); a reply is kept for the steps after it.
      const kind = WAIT_FOR.includes(r.for) ? r.for : "time";
      const minutes = minutesIn(r.minutes);
      const timeoutMinutes = r.timeoutMinutes === undefined || r.timeoutMinutes === null || r.timeoutMinutes === "" ? 60 : minutesIn(r.timeoutMinutes);
      const from = kind === "reply" ? String(r.from ?? "").trim() : "";
      const until = kind === "condition" ? para(r.until, 300) : "";
      if (kind === "time" && minutes === null) errors.push(`${where}: say how many minutes to wait (1 minute to 7 days)`);
      if (kind !== "time" && timeoutMinutes === null) errors.push(`${where}: the time-out must be from 1 minute to 7 days`);
      if (kind === "reply") {
        const source = raw.find((x) => String(x?.id ?? "") === from);
        if (!from || !source) errors.push(`${where}: choose the step whose reply to wait for`);
        else if (from === id) errors.push(`${where}: a wait cannot wait for its own reply`);
        else if (!REPLY_STEPS.includes(source.type)) errors.push(`${where}: nobody replies to that step: wait for a reply to a message, a call, a partner's agent or a person's task`);
      }
      if (kind === "condition") {
        const parsed = parseUntil(until);
        if (!parsed) errors.push(`${where}: write the condition as what was captured and what it should be, e.g. “{Crew ETA} is filled in” or “{Permit status} is granted”`);
        else for (const c of parsed.clauses) if (!captured.has(c.field.toLowerCase()) && !CONDITION_FIELDS.includes(c.field.toLowerCase())) errors.push(`${where}: no step captures “${c.field}”, which the wait checks`);
      }
      s.steps.push({ id, type: "wait", agent: stepAgent, title: line(r.title, 120), for: kind, from, minutes: kind === "time" ? minutes : null, until, timeoutMinutes: kind === "time" ? null : timeoutMinutes, ...(kind === "reply" ? { capture: line(r.capture, 40) || "Reply" } : {}), next: target(r.next, "Then"), timeout: kind === "time" ? "" : target(r.timeout, "the time-out") });
    } else if (r?.type === "subprocess") {
      // Another saved process, run as a child mission (found by its id or name when the step runs): it is handed the
      // inputs, this process waits for it and keeps its outcome and what it captured.
      const ref = line(r.scenario, 80);
      if (!ref) errors.push(`${where}: choose the process to run as a sub-process`);
      else if (ref === s.id || ref.toLowerCase() === s.name.toLowerCase()) errors.push(`${where}: a process cannot run itself as a sub-process`);
      const inputs = {};
      for (const [k, v] of Object.entries(r.inputs && typeof r.inputs === "object" && !Array.isArray(r.inputs) ? r.inputs : {}).slice(0, 12)) {
        const key = line(k, 40).replace(/[{}]/g, "").trim();
        if (key) inputs[key] = para(v, 400);
      }
      s.steps.push({ id, type: "subprocess", agent: stepAgent, title: line(r.title, 120), scenario: ref, inputs, capture: line(r.capture, 40) || "Sub-process outcome", next: target(r.next, "Then"), otherwise: target(r.otherwise, "If it does not complete") });
    } else if (r?.type === "d365record") {
      // Creates or updates a record in Dynamics 365 (an opportunity, a work order, a case, a task, a note or an account),
      // its fields filled from the work ({Capture}); its reference and link are kept for the steps after it.
      const op = D365_RECORD_OPS.includes(r.op) ? r.op : "create";
      const table = D365_RECORD_TABLES.includes(r.table) ? r.table : null;
      if (!table) errors.push(`${where}: choose what to write in Dynamics 365: an opportunity, a work order, a case, a task, a note or an account`);
      const fields = {};
      for (const [k, v] of Object.entries(r.fields && typeof r.fields === "object" && !Array.isArray(r.fields) ? r.fields : {}).slice(0, 20)) {
        const key = line(k, 50);
        if (!FIELD_KEY.test(key)) {
          errors.push(`${where}: “${key || "(empty)"}” is not a Dynamics 365 field name`);
          continue;
        }
        const value = typeof v === "number" || typeof v === "boolean" ? String(v) : para(v, 2000);
        if (value) fields[key] = value;
      }
      if (!Object.keys(fields).length) errors.push(`${where}: give the record at least one field to ${op === "update" ? "change" : "fill in"}`);
      const match = op === "update" ? { field: line(r.match?.field, 50), value: para(r.match?.value, 400) } : null;
      if (match && (!FIELD_KEY.test(match.field) || !match.value)) errors.push(`${where}: say which record to update: a field and the value it has (e.g. name is “Ooredoo 5G batch”)`);
      // Optional: the record it is about (a note or task on the opportunity an earlier step created: { table, id: "{Opportunity}" }).
      const about = r.regarding && typeof r.regarding === "object" ? { table: D365_RECORD_TABLES.includes(r.regarding.table) ? r.regarding.table : null, id: para(r.regarding.id, 200) } : null;
      if (about && (about.table || about.id) && !(about.table && about.id)) errors.push(`${where}: the record it is about needs its kind and its reference`);
      s.steps.push({ id, type: "d365record", agent: stepAgent, title: line(r.title, 120), op, table, fields, ...(match ? { match } : {}), ...(about?.table && about.id ? { regarding: about } : {}), capture: line(r.capture, 40) || D365_RECORD_LABEL[table] || "Record", next: target(r.next, "Then"), otherwise: target(r.otherwise, "If it can't be written") });
    } else if (r?.type === "action") {
      // A platform action (server/platform-actions.js: a message, a CRM record, a Fabric query, a connected system…) run
      // by the step's agent: its inputs filled from the work ({placeholders}), its summary kept under the step's title
      // and each output under its label (`from`: a path in the action's result). Done → "Then", else "If it does not
      // succeed" (else the error route, else a person decides). The catalog loads at startup: until it has, any
      // well-formed action id is accepted, and it is checked when the step runs.
      const actionId = line(r.action, 80);
      const action = ACTION_ID.test(actionId) ? getAction(actionId) : null;
      if (!ACTION_ID.test(actionId)) errors.push(`${where}: choose the platform action the step runs`);
      else if (!action && catalogLoaded()) errors.push(`${where}: “${actionId}” is not one of the platform's actions`);
      const inputs = checkInputs(r.inputs, where, errors);
      if (action) {
        for (const spec of action.inputs) if (spec.required && spec.default === undefined && !inputs[spec.key]) errors.push(`${where}: ${action.title} needs “${spec.label}”`);
        const unknown = Object.keys(inputs).filter((k) => !action.inputs.some((spec) => spec.key === k));
        if (unknown.length) notes.push(`${where}: ${action.title} does not take ${unknown.map((k) => `“${k}”`).join(", ")}: ${unknown.length === 1 ? "it is" : "they are"} left out when it runs`);
        if (action.editions && !action.editions.includes(editionId)) notes.push(`${where}: ${action.title} is not available in this edition, so the step will not succeed`);
      }
      const title = line(r.title, 60) || action?.title.slice(0, 60) || SUMMARY_LABEL.action;
      const outputs = checkOutputs(r.outputs, where, errors, { kind: "action", taken: [title] });
      s.steps.push({ id, type: "action", agent: stepAgent, title, action: actionId, inputs, outputs, next: target(r.next, "Then"), otherwise: target(r.otherwise, "If it does not succeed") });
    } else if (r?.type === "agent") {
      // An AI agent's job (server/agent-work.js): the goal, the actions it may use (none named: its skills' tools), whether
      // it searches the knowledge, and the results it returns, kept under their labels (its summary under the step's
      // title). Every tool it uses is checked against its permissions and the guardrails inside the job.
      const goalText = typeof r.goal === "string" ? r.goal : "";
      const goal = para(goalText, MAX_INPUT_TEXT);
      if (goal.length < 8) errors.push(`${where}: write the goal of the agent's job`);
      if (goalText.length > MAX_INPUT_TEXT) errors.push(`${where}: the goal is longer than ${MAX_INPUT_TEXT.toLocaleString("en-US")} characters`);
      const actions = [...new Set((Array.isArray(r.actions) ? r.actions : []).map((a) => line(a, 80)).filter(Boolean))];
      if (actions.length > MAX_JOB_ACTIONS) errors.push(`${where}: at most ${MAX_JOB_ACTIONS} actions for one job`);
      for (const a of actions.slice(0, MAX_JOB_ACTIONS)) {
        if (!ACTION_ID.test(a)) errors.push(`${where}: “${a}” is not a platform action`);
        else if (!getAction(a) && catalogLoaded()) errors.push(`${where}: “${a}” is not one of the platform's actions`);
      }
      const given = r.maxSteps === undefined || r.maxSteps === null || r.maxSteps === "" ? 6 : Math.round(Number(r.maxSteps));
      const maxSteps = Number.isFinite(given) && given >= 1 && given <= 12 ? given : null;
      if (maxSteps === null) errors.push(`${where}: an agent's job takes 1 to 12 steps`);
      const title = line(r.title, 60) || SUMMARY_LABEL.agent;
      const outputs = checkOutputs(r.outputs, where, errors, { kind: "agent", taken: [title] });
      s.steps.push({ id, type: "agent", agent: stepAgent, title, goal, actions: actions.slice(0, MAX_JOB_ACTIONS), knowledge: r.knowledge !== false, outputs, maxSteps: maxSteps ?? 6, next: target(r.next, "Then"), otherwise: target(r.otherwise, "If it does not succeed") });
    } else if (r?.type === "set") {
      // Values worked out from the work: text with {placeholders}, or an expression after "=" (server/expressions.js),
      // in order (a later value can use an earlier one). Each is kept under its label.
      const list = Array.isArray(r.values) ? r.values : [];
      if (!list.length) errors.push(`${where}: add a value to set`);
      if (list.length > MAX_SET_VALUES) errors.push(`${where}: at most ${MAX_SET_VALUES} values`);
      const values = [];
      const seen = new Set();
      for (const v of list.slice(0, MAX_SET_VALUES)) {
        const label = labelOf(v?.label);
        if (!label) {
          errors.push(`${where}: give each value a label of up to 40 characters (no braces), to use it as {Label} later`);
          continue;
        }
        if (seen.has(label.toLowerCase())) errors.push(`${where}: “${label}” is set twice`);
        seen.add(label.toLowerCase());
        const text = typeof v?.value === "string" ? v.value : v?.value === null || v?.value === undefined ? "" : String(v.value);
        if (isExpression(text)) {
          const expression = line(text, MAX_EXPRESSION + 20);
          const problem = checkExpression(expression);
          if (problem) errors.push(`${where}: “${label}”: ${problem}`);
          values.push({ label, value: expression });
        } else {
          if (text.length > MAX_INPUT_TEXT) errors.push(`${where}: “${label}” is longer than ${MAX_INPUT_TEXT.toLocaleString("en-US")} characters`);
          values.push({ label, value: para(text, MAX_INPUT_TEXT) });
        }
      }
      s.steps.push({ id, type: "set", agent: stepAgent, title: line(r.title, 120), values, next: target(r.next, "Then") });
    } else if (r?.type === "end") {
      s.steps.push({ id, type: "end", status: r.status === "needs_attention" ? "needs_attention" : "completed", summary: line(r.summary, 200) });
    } else errors.push(`${where}: unknown step type`);
    // A time limit (SLA) on any step but an end: when the step is not done in time, the person or agent named is told
    // and it is logged on the mission; the step carries on.
    const sla = r?.type !== "end" && s.steps.at(-1)?.id === id ? checkSla(r?.sla, where, errors) : null;
    if (sla) s.steps.at(-1).sla = sla;
    // If it fails (server/playbooks/custom.js says when a step fails): try again some times, some minutes apart, then
    // go to the error route. Neither on an end or a parallel step (its branches have their own).
    const onErrorGiven = String(r?.onError ?? "").trim();
    const retryGiven = r?.retry && typeof r.retry === "object" && Number(r.retry.times) > 0;
    if (["end", "parallel"].includes(r?.type)) {
      if (onErrorGiven || retryGiven) errors.push(`${where}: ${r.type === "end" ? "an end" : "a parallel step"} has no “If it fails” route or retries`);
    } else if (s.steps.at(-1)?.id === id) {
      const onError = onErrorGiven ? target(onErrorGiven, "If it fails") : "";
      const retry = checkRetry(r?.retry, where, errors);
      if (onError) s.steps.at(-1).onError = onError;
      if (retry) s.steps.at(-1).retry = retry;
    }
  });
  if (hasParallel) checkBranches(s.steps, errors);
  if (errors.length) throw new InvalidInput([...new Set(errors)]);
  // The labels an orchestrated plan's other workstreams hand this one when it starts: missing ones read "(not recorded)".
  const known = [...new Set((Array.isArray(input.knownLabels) ? input.knownLabels : []).map((l) => line(l, 40)).filter(Boolean))].slice(0, 40);
  if (known.length) s.known = known;
  // A process that reads an edition's Dynamics 365 lists or vendors belongs to that edition.
  if (!s.industry && (s.trigger.type === "record" || s.subject.type === "record" || s.steps.some((x) => ["crm", "vendor", "each"].includes(x.type)))) s.industry = industry.active().id;

  // Steps nothing leads to never run: allowed while building, but worth pointing out.
  const reached = new Set();
  const visit = (stepId) => {
    const step = s.steps.find((x) => x.id === stepId);
    if (!step || reached.has(stepId)) return;
    reached.add(stepId);
    for (const next of [step.next, step.otherwise, step.noAnswer, step.timeout, step.onError, ...(step.branches ?? []), ...(step.outcomes ?? []).map((o) => o.next), ...(step.routes ?? []).map((o) => o.next)]) if (next) visit(next);
  };
  visit(s.steps[0]?.id);
  const warnings = [...s.steps.map((step, i) => (reached.has(step.id) ? null : `Step ${i + 1} is never reached`)).filter(Boolean), ...new Set(notes)];
  return { scenario: s, warnings };
}

// ---------- runtime: saved values become the agents and contacts the app uses ----------
function restore(target, base) {
  for (const key of Object.keys(target)) delete target[key];
  Object.assign(target, structuredClone(base));
}

function contactRow(key) {
  const c = CONTACTS[key];
  return {
    key,
    name: c.name,
    role: c.role,
    organisation: c.organisation ?? "",
    department: c.department ?? "",
    phone: c.phone ?? "",
    email: c.email ?? "",
    deliverTo: c.realEmail ?? "",
    standInName: c.standIn?.name ?? "",
    standInVoice: c.standIn?.voice ?? "",
    persona: c.persona ?? "",
    answer: c.answer ?? "",
    builtIn: Boolean(DEFAULT_CONTACTS[key]),
  };
}

// Contacts saved in Azure SQL before the hotel was renamed still carry its old name and demo email domain.
const LEGACY_HOTEL = "Contoso Grand Hotel Doha";
const LEGACY_EMAIL = /@contosogrand\.example$/i;

function applyContact(row) {
  const base = DEFAULT_CONTACTS[row.key];
  const target = CONTACTS[row.key] ?? (CONTACTS[row.key] = {});
  restore(target, base ?? { key: row.key });
  Object.assign(target, {
    key: row.key,
    name: row.name,
    role: row.role,
    organisation: (row.organisation === LEGACY_HOTEL ? config.hotel.name : row.organisation) || null,
    department: row.department || null,
    phone: row.phone || "",
    email: row.email?.replace(LEGACY_EMAIL, "@althuraya.example") || null,
    realEmail: row.deliverTo || null,
    persona: row.persona || null,
    answer: row.answer || null,
    standIn: { ...(base?.standIn ?? {}), name: row.standInName || base?.standIn?.name, voice: row.standInVoice || base?.standIn?.voice || "en-GB-RyanNeural" },
  });
  if (!target.standIn.name) delete target.standIn.name;
}

const PROFILE_FIELDS = ["department", "summary", "persona", "skills", "autonomy", "languages", "memory", "industry", "origin", "expiresAt", "createdBy"];
const AGENT_ORIGINS = ["studio", "pack", "orchestrator"];

/** An agent of another edition (an industry pack's specialist) stays out of this edition's team. */
const otherEdition = (row) => Boolean(row.custom && row.industry && row.industry !== industry.active().id);

function applyAgent(row) {
  // An agent made in the Agent Studio: a full member of the team, used by scenarios like the built-in seven.
  if (row.custom) {
    if (otherEdition(row)) {
      delete AGENTS[row.key];
      return;
    }
    const target = AGENTS[row.key] ?? (AGENTS[row.key] = {});
    for (const k of Object.keys(target)) delete target[k];
    Object.assign(target, { key: row.key, name: row.name, title: row.title, department: row.department, voice: row.voice, tone: "blue", summary: row.summary, persona: row.persona || null, skills: row.skills ?? [], autonomy: row.autonomy ?? { mode: "approve", spendLimitQar: 0 }, languages: row.languages ?? [], memory: row.memory !== false, custom: true, industry: row.industry ?? null, origin: row.origin ?? "studio", expiresAt: row.expiresAt ?? null, createdBy: row.createdBy ?? null });
    return;
  }
  const target = AGENTS[row.key];
  if (!target) return;
  restore(target, DEFAULT_AGENTS[row.key]);
  Object.assign(target, { name: row.name, title: row.title, voice: row.voice });
  if (row.department) target.department = row.department;
  if (row.summary) target.summary = row.summary;
  if (row.persona) target.persona = row.persona;
  if (row.skills?.length) target.skills = row.skills;
  if (row.autonomy) target.autonomy = row.autonomy;
  if (row.languages?.length) target.languages = row.languages;
  target.memory = row.memory !== false;
}

const agentRow = (key) => {
  const a = AGENTS[key];
  return { key, name: a.name, title: a.title, voice: a.voice, department: a.department ?? "", summary: a.summary ?? "", persona: a.persona ?? "", skills: a.skills ?? BUILT_IN_SKILLS[key] ?? [], autonomy: a.autonomy ?? { mode: key === "finance" ? "approve" : "auto", spendLimitQar: key === "finance" ? config.finance.approvalThreshold : 0 }, languages: a.languages ?? [], memory: a.memory !== false, custom: Boolean(a.custom), industry: a.custom ? (a.industry ?? null) : null, origin: a.custom ? (a.origin ?? "studio") : null, expiresAt: a.custom ? (a.expiresAt ?? null) : null, createdBy: a.custom ? (a.createdBy ?? null) : null };
};

// ---------- Azure SQL ----------
const SCHEMA = `
IF OBJECT_ID(N'dbo.DesignerMeta', N'U') IS NULL
  CREATE TABLE dbo.DesignerMeta (MetaKey NVARCHAR(40) NOT NULL CONSTRAINT PK_DesignerMeta PRIMARY KEY, MetaValue NVARCHAR(400) NULL);
IF OBJECT_ID(N'dbo.DesignerContacts', N'U') IS NULL
  CREATE TABLE dbo.DesignerContacts (
    ContactKey NVARCHAR(40) NOT NULL CONSTRAINT PK_DesignerContacts PRIMARY KEY,
    Name NVARCHAR(80) NOT NULL,
    Role NVARCHAR(80) NOT NULL,
    Organisation NVARCHAR(100) NULL,
    Department NVARCHAR(80) NULL,
    Phone VARCHAR(16) NULL,
    Email NVARCHAR(254) NULL,
    DeliverTo NVARCHAR(254) NULL,
    StandInName NVARCHAR(80) NULL,
    StandInVoice VARCHAR(64) NULL,
    Persona NVARCHAR(1000) NULL,
    BuiltIn BIT NOT NULL CONSTRAINT DF_DesignerContacts_BuiltIn DEFAULT 0,
    UpdatedAt DATETIME2(0) NOT NULL CONSTRAINT DF_DesignerContacts_UpdatedAt DEFAULT SYSUTCDATETIME());
IF COL_LENGTH(N'dbo.DesignerContacts', N'AnswerMode') IS NULL
  EXEC(N'ALTER TABLE dbo.DesignerContacts ADD AnswerMode VARCHAR(8) NULL');
IF OBJECT_ID(N'dbo.DesignerAgents', N'U') IS NULL
  CREATE TABLE dbo.DesignerAgents (
    AgentKey VARCHAR(20) NOT NULL CONSTRAINT PK_DesignerAgents PRIMARY KEY,
    Name NVARCHAR(40) NOT NULL,
    Title NVARCHAR(80) NOT NULL,
    Voice VARCHAR(64) NOT NULL,
    UpdatedAt DATETIME2(0) NOT NULL CONSTRAINT DF_DesignerAgents_UpdatedAt DEFAULT SYSUTCDATETIME());
IF COL_LENGTH(N'dbo.DesignerAgents', N'Profile') IS NULL
  EXEC(N'ALTER TABLE dbo.DesignerAgents ADD Profile NVARCHAR(MAX) NULL, Custom BIT NOT NULL CONSTRAINT DF_DesignerAgents_Custom DEFAULT 0');
IF OBJECT_ID(N'dbo.DesignerScenarios', N'U') IS NULL
  CREATE TABLE dbo.DesignerScenarios (
    ScenarioId VARCHAR(12) NOT NULL CONSTRAINT PK_DesignerScenarios PRIMARY KEY,
    Name NVARCHAR(80) NOT NULL,
    Description NVARCHAR(400) NULL,
    LeadAgent VARCHAR(20) NOT NULL,
    TriggerType VARCHAR(10) NOT NULL,
    TriggerAt CHAR(5) NULL,
    SubjectType VARCHAR(10) NOT NULL,
    Definition NVARCHAR(MAX) NOT NULL CONSTRAINT CK_DesignerScenarios_Json CHECK (ISJSON(Definition) = 1),
    Version INT NOT NULL CONSTRAINT DF_DesignerScenarios_Version DEFAULT 1,
    CreatedAt DATETIME2(0) NOT NULL CONSTRAINT DF_DesignerScenarios_CreatedAt DEFAULT SYSUTCDATETIME(),
    UpdatedAt DATETIME2(0) NOT NULL CONSTRAINT DF_DesignerScenarios_UpdatedAt DEFAULT SYSUTCDATETIME());
IF OBJECT_ID(N'dbo.DesignerRuns', N'U') IS NULL
  CREATE TABLE dbo.DesignerRuns (
    RunId VARCHAR(12) NOT NULL CONSTRAINT PK_DesignerRuns PRIMARY KEY,
    ScenarioId VARCHAR(12) NOT NULL,
    ScenarioName NVARCHAR(80) NOT NULL,
    GuestName NVARCHAR(120) NULL,
    Mode VARCHAR(10) NULL,
    StartedAt DATETIME2(0) NOT NULL CONSTRAINT DF_DesignerRuns_StartedAt DEFAULT SYSUTCDATETIME(),
    FinishedAt DATETIME2(0) NULL,
    Status VARCHAR(20) NOT NULL,
    Path NVARCHAR(1000) NULL,
    Summary NVARCHAR(400) NULL);
IF OBJECT_ID(N'dbo.DesignerCustomers', N'U') IS NULL
  CREATE TABLE dbo.DesignerCustomers (
    GuestId VARCHAR(12) NOT NULL CONSTRAINT PK_DesignerCustomers PRIMARY KEY,
    Name NVARCHAR(140) NOT NULL,
    BuiltIn BIT NOT NULL CONSTRAINT DF_DesignerCustomers_BuiltIn DEFAULT 0,
    Definition NVARCHAR(MAX) NOT NULL CONSTRAINT CK_DesignerCustomers_Json CHECK (ISJSON(Definition) = 1),
    UpdatedAt DATETIME2(0) NOT NULL CONSTRAINT DF_DesignerCustomers_UpdatedAt DEFAULT SYSUTCDATETIME());
IF OBJECT_ID(N'dbo.DesignerSources', N'U') IS NULL
  CREATE TABLE dbo.DesignerSources (
    SourceKey VARCHAR(20) NOT NULL CONSTRAINT PK_DesignerSources PRIMARY KEY,
    Name NVARCHAR(80) NOT NULL,
    SystemName VARCHAR(10) NOT NULL,
    Kind VARCHAR(10) NOT NULL,
    Definition NVARCHAR(MAX) NOT NULL CONSTRAINT CK_DesignerSources_Json CHECK (ISJSON(Definition) = 1),
    CreatedBy NVARCHAR(120) NULL,
    CreatedAt DATETIME2(0) NOT NULL CONSTRAINT DF_DesignerSources_CreatedAt DEFAULT SYSUTCDATETIME(),
    UpdatedAt DATETIME2(0) NOT NULL CONSTRAINT DF_DesignerSources_UpdatedAt DEFAULT SYSUTCDATETIME());
IF OBJECT_ID(N'dbo.DesignerScenarioVersions', N'U') IS NULL
  CREATE TABLE dbo.DesignerScenarioVersions (
    ScenarioId VARCHAR(12) NOT NULL,
    Version INT NOT NULL,
    SavedAt DATETIME2(0) NOT NULL CONSTRAINT DF_DesignerScenarioVersions_SavedAt DEFAULT SYSUTCDATETIME(),
    SavedBy NVARCHAR(120) NULL,
    Definition NVARCHAR(MAX) NOT NULL CONSTRAINT CK_DesignerScenarioVersions_Json CHECK (ISJSON(Definition) = 1),
    CONSTRAINT PK_DesignerScenarioVersions PRIMARY KEY (ScenarioId, Version));`;

// The facility twin's asset registry; its own batch so a failure here never stops the designer from loading.
const FACILITY_SCHEMA = `
IF OBJECT_ID(N'dbo.FacilityAssets', N'U') IS NULL
  CREATE TABLE dbo.FacilityAssets (
    AssetId VARCHAR(20) NOT NULL CONSTRAINT PK_FacilityAssets PRIMARY KEY,
    Name NVARCHAR(80) NOT NULL,
    Kind VARCHAR(20) NOT NULL,
    Zone NVARCHAR(60) NOT NULL,
    SystemName NVARCHAR(40) NOT NULL,
    Spec NVARCHAR(120) NULL,
    Sensors INT NOT NULL CONSTRAINT CK_FacilityAssets_Sensors CHECK (Sensors BETWEEN 1 AND 100000),
    UpdatedAt DATETIME2(0) NOT NULL CONSTRAINT DF_FacilityAssets_UpdatedAt DEFAULT SYSUTCDATETIME());`;

/**
 * The scenario designer's settings: contacts (whom the agents call), agent names and voices, the demo's customers
 * (guests in the booking system), the scenarios a presenter designs and the data sources an administrator adds
 * (Admin › Integrations). Saved in Azure SQL (Entra ID sign-in); a local copy lets the demo start when SQL is
 * unreachable. Without Azure SQL set up at all, the data sources and the designed processes (with their earlier
 * versions) are kept in that local copy. Emits "change" after every load or save.
 */
class DesignerStore extends EventEmitter {
  #pool = null;
  #contacts = new Map();
  #agents = new Map();
  #customers = new Map();
  #scenarios = new Map();
  #sources = new Map();
  #runs = [];
  #facility = [];
  #facilitySource = "defaults";
  // The processes' earlier versions while Azure SQL is not set up: id → [{ version, savedAt, savedBy, definition }].
  #versions = null;
  status = { source: "defaults", connecting: false, server: config.designer.sqlServer || null, database: config.designer.sqlDatabase || null, error: null, loadedAt: null, savedAt: null };

  get configured() {
    return Boolean(config.designer.sqlServer && config.designer.sqlDatabase);
  }

  /** Startup: the last copy saved from Azure SQL (instant), so missions and screens never wait for the database. */
  async loadCache() {
    const cached = await readCache();
    this.#useCache(cached);
    Object.assign(this.status, { source: cached ? "cache" : "defaults", connecting: this.configured, error: null, loadedAt: new Date().toISOString() });
    this.#applyAll();
    await this.syncCustomers().catch((error) => console.error("[designer] customers could not be added:", error.message));
  }

  async load() {
    this.#pool?.close().catch(() => {});
    this.#pool = null;
    this.status.connecting = true;
    // Data sources and processes saved while Azure SQL was not set up go to it once it is.
    const fileOnly = [...this.#sources.values()].filter((r) => r.storage === "file");
    const fileScenarios = [...this.#scenarios.values()].filter((s) => s.storage === "file");
    try {
      if (!this.configured) throw new Error("SQL_SERVER and SQL_DATABASE are not set in .env");
      const pool = new sql.ConnectionPool({
        server: config.designer.sqlServer,
        database: config.designer.sqlDatabase,
        port: 1433,
        options: { encrypt: true, trustServerCertificate: false },
        authentication: { type: "token-credential", options: { credential: sqlCredential } },
        connectionTimeout: 30_000,
        requestTimeout: 20_000,
        pool: { max: 4, min: 0, idleTimeoutMillis: 60_000 },
      });
      pool.on("error", (error) => console.error("[designer] Azure SQL pool error:", error.message));
      await telemetry.time("sql", "connect", () => pool.connect());
      this.#pool = pool;
      await pool.request().batch(SCHEMA);
      await this.#seed();
      await telemetry.time("sql", "read", () => this.#readAll());
      for (const row of fileOnly.filter((r) => !this.#sources.has(r.key))) {
        await upsertSource(pool.request(), row).then(
          () => this.#sources.set(row.key, { ...row, storage: "sql" }),
          (error) => console.error(`[designer] data source ${row.key} could not be saved in Azure SQL: ${friendlyError(error)}`),
        );
      }
      for (const s of fileScenarios.filter((x) => !this.#scenarios.has(x.id))) {
        const { storage: _storage, ...row } = s;
        await upsertScenario(pool.request(), row).then(
          () => this.#scenarios.set(row.id, row),
          (error) => console.error(`[designer] process ${row.id} could not be saved in Azure SQL: ${friendlyError(error)}`),
        );
      }
      await this.#loadFacility().catch((error) => console.error(`[designer] facility asset registry unavailable: ${friendlyError(error)}`));
      Object.assign(this.status, { source: "sql", connecting: false, error: null, loadedAt: new Date().toISOString() });
      await this.#writeCache();
      console.log(`[designer] ${this.#scenarios.size} scenarios and ${this.#contacts.size} contacts loaded from Azure SQL (${config.designer.sqlDatabase}).`);
    } catch (error) {
      this.#pool?.close().catch(() => {});
      this.#pool = null;
      const reason = friendlyError(error);
      console.error(`[designer] Azure SQL unavailable: ${reason}`);
      const cached = await readCache();
      this.#useCache(cached);
      Object.assign(this.status, { source: cached ? "cache" : "defaults", connecting: false, error: reason, loadedAt: new Date().toISOString() });
    }
    this.#applyAll();
    await this.syncCustomers().catch((error) => console.error("[designer] customers could not be added:", error.message));
    this.emit("change");
    return this.view();
  }

  #useCache(cached) {
    this.#contacts = new Map((cached?.contacts ?? []).map((r) => [r.key, r]));
    this.#agents = new Map((cached?.agents ?? []).map((r) => [r.key, r]));
    this.#customers = new Map((cached?.customers ?? []).map((r) => [r.id, r]));
    this.#scenarios = new Map((cached?.scenarios ?? []).map((r) => [r.id, withEdition(r)]));
    this.#sources = new Map((cached?.sources ?? []).map((r) => [r.key, r]));
    this.#runs = cached?.runs ?? [];
    this.#facility = (cached?.facility ?? []).filter((r) => ASSET_IDS.has(r.id));
    this.#facilitySource = this.#facility.length ? "cache" : "defaults";
  }

  /** The facility twin's assets as saved in the asset registry (Azure SQL, or the local copy of it). */
  facilityRegistry() {
    return { rows: this.#facility.map((r) => ({ ...r })), source: this.#facilitySource, database: config.designer.sqlDatabase || null, loadedAt: this.status.loadedAt };
  }

  async #loadFacility() {
    await this.#pool.request().batch(FACILITY_SCHEMA);
    const have = new Set((await this.#pool.request().query("SELECT AssetId FROM dbo.FacilityAssets")).recordset.map((r) => r.AssetId));
    for (const a of DEFAULT_ASSETS.filter((x) => !have.has(x.id))) {
      await this.#pool
        .request()
        .input("id", sql.VarChar(20), a.id)
        .input("name", sql.NVarChar(80), a.name)
        .input("kind", sql.VarChar(20), a.kind)
        .input("zone", sql.NVarChar(60), a.zone)
        .input("system", sql.NVarChar(40), a.system)
        .input("spec", sql.NVarChar(120), a.spec)
        .input("sensors", sql.Int, a.sensors)
        .query("IF NOT EXISTS (SELECT 1 FROM dbo.FacilityAssets WHERE AssetId = @id) INSERT INTO dbo.FacilityAssets (AssetId, Name, Kind, Zone, SystemName, Spec, Sensors) VALUES (@id, @name, @kind, @zone, @system, @spec, @sensors)");
    }
    const rows = (await this.#pool.request().query("SELECT AssetId, Name, Zone, SystemName, Spec, Sensors FROM dbo.FacilityAssets")).recordset;
    this.#facility = rows.filter((r) => ASSET_IDS.has(r.AssetId)).map((r) => ({ id: r.AssetId, name: r.Name, zone: r.Zone, system: r.SystemName, spec: r.Spec ?? "", sensors: r.Sensors }));
    this.#facilitySource = "sql";
  }

  view() {
    const scenarios = [...this.#scenarios.values()].sort((a, b) => a.name.localeCompare(b.name));
    const usedBy = (key) => scenarios.filter((s) => s.steps.some((step) => [step.contact, step.to, step.partner?.contact].includes(key))).map((s) => s.id);
    return {
      status: { ...this.status },
      voices: VOICES,
      placeholders: PLACEHOLDERS,
      conditions: { operators: CONDITION_OPERATORS, fields: CONDITION_FIELDS },
      // What the editor offers for schedules, event triggers, retries and agents' jobs (checkScenario holds them to it).
      limits: { clockDays: CLOCK_DAYS, every: EVERY_RANGE, perHour: PER_HOUR_RANGE, retry: RETRY_RANGE, agentOutputTypes: AGENT_OUTPUT_TYPES, versions: KEEP_VERSIONS },
      agents: Object.keys(AGENTS).map((key) => ({
        ...agentRow(key),
        tone: AGENTS[key].tone,
        builtIn: Boolean(DEFAULT_AGENTS[key]),
        memories: agentMemory.counts()[key] ?? 0,
        usedBy: scenarios.filter((s) => s.leadAgent === key || s.steps.some((step) => step.agent === key)).map((s) => s.id),
        defaults: DEFAULT_AGENTS[key] ? { name: DEFAULT_AGENTS[key].name, title: DEFAULT_AGENTS[key].title, voice: DEFAULT_AGENTS[key].voice, department: DEFAULT_AGENTS[key].department, summary: DEFAULT_AGENTS[key].summary, skills: BUILT_IN_SKILLS[key] ?? [] } : null,
      })),
      skills: Object.entries(SKILLS).map(([key, s]) => ({ key, label: s.label, detail: s.detail })),
      autonomyModes: Object.entries(AUTONOMY).map(([key, label]) => ({ key, label })),
      languages: LANGUAGES,
      contacts: Object.keys(CONTACTS).map((key) => ({ ...contactRow(key), organisation: organisationOf(CONTACTS[key].organisation) ?? "", usedBy: usedBy(key), usedIn: Object.entries(BUILT_IN_CONTACTS).filter(([, keys]) => keys.includes(key)).map(([type]) => type) })),
      customers: crm.list().filter((g) => !isAutopilot(g)).map((g) => this.#customerView(g, scenarios)),
      scenarios,
      runs: this.#runs.slice(0, 60),
    };
  }

  #customerView(guest, scenarios = this.scenarios()) {
    return {
      ...profileOf(guest, hotelToday()),
      fullName: guest.fullName,
      bookingStatus: guest.booking.status,
      builtIn: SEED_GUEST_IDS.has(guest.id),
      saved: this.#customers.has(guest.id),
      usedBy: scenarios.filter((s) => s.subject.guestId === guest.id).map((s) => s.id),
    };
  }

  /** One demo guest as Designer → Customers shows them (null for an unknown ID or an autopilot guest). */
  customer(id) {
    const guest = crm.get(id);
    return guest && !isAutopilot(guest) ? this.#customerView(guest) : null;
  }

  scenario(id) {
    return this.#scenarios.get(id) ?? null;
  }

  scenarios() {
    return [...this.#scenarios.values()];
  }

  /** The scenarios that run in the active edition: the hotel's own (no industry) and the active industry pack's. */
  editionScenarios() {
    const edition = industry.active().id;
    return this.scenarios().filter((s) => !s.industry || s.industry === edition);
  }

  /** Scenarios the concierge starts when a guest asks for them ("When a guest asks" trigger). */
  requestScenarios() {
    return this.editionScenarios().filter((s) => s.trigger.type === "request" && s.trigger.when);
  }

  // ---- contacts ----
  async saveContact(key, input) {
    const isNew = !key;
    if (!isNew && !CONTACTS[key]) throw Object.assign(new Error("Contact not found"), { status: 404 });
    const row = { ...checkContact(input, key ?? `c_${randomBytes(3).toString("hex")}`), builtIn: Boolean(DEFAULT_CONTACTS[key]) };
    await this.#write((pool) => upsertContact(pool.request(), row));
    this.#contacts.set(row.key, row);
    applyContact(row);
    await this.#saved();
    return contactRow(row.key);
  }

  async deleteContact(key) {
    if (!CONTACTS[key]) throw Object.assign(new Error("Contact not found"), { status: 404 });
    if (DEFAULT_CONTACTS[key]) throw Object.assign(new Error("Built-in contacts can be edited or reset, not deleted"), { status: 400 });
    const users = this.scenarios().filter((s) => s.steps.some((step) => [step.contact, step.to, step.partner?.contact].includes(key)));
    if (users.length) throw Object.assign(new Error(`Used by ${users.map((s) => `"${s.name}"`).join(", ")}: change those steps first`), { status: 409 });
    await this.#write((pool) => pool.request().input("key", sql.NVarChar(40), key).query("DELETE FROM dbo.DesignerContacts WHERE ContactKey = @key"));
    this.#contacts.delete(key);
    delete CONTACTS[key];
    await this.#saved();
  }

  /** Built-in contact back to its default from the code and .env. */
  async resetContact(key) {
    if (!DEFAULT_CONTACTS[key]) throw Object.assign(new Error("Only built-in contacts have defaults"), { status: 400 });
    restore(CONTACTS[key], DEFAULT_CONTACTS[key]);
    await this.saveContact(key, contactRow(key));
    return contactRow(key);
  }

  // ---- agents ----
  async saveAgent(key, input) {
    if (!AGENTS[key]) throw Object.assign(new Error("Agent not found"), { status: 404 });
    const custom = !DEFAULT_AGENTS[key];
    const row = checkAgent({ ...agentRow(key), ...input }, key, { custom });
    await this.#write((pool) => upsertAgent(pool.request(), row));
    this.#agents.set(key, row);
    applyAgent(row);
    await this.#saved();
    // An agent of another edition is saved but not in this edition's team.
    return AGENTS[key] ? agentRow(key) : { ...row };
  }

  /** Every saved agent, those of other editions included (an industry pack checks which of its specialists exist). */
  agentRows() {
    return [...this.#agents.values()].map((row) => ({ ...row }));
  }

  /** A new agent from the Agent Studio: its key comes from its name and never changes. */
  async createAgent(input) {
    const base = `x_${slug(input.name ?? "agent")}`.slice(0, 16);
    let key = base;
    // Agents of other editions are not in AGENTS, but their keys are taken too.
    for (let n = 2; AGENTS[key] || this.#agents.has(key); n++) key = `${base.slice(0, 14)}_${n}`;
    const row = checkAgent(input, key, { custom: true });
    await this.#write((pool) => upsertAgent(pool.request(), row));
    this.#agents.set(key, row);
    applyAgent(row);
    await this.#saved();
    return AGENTS[key] ? agentRow(key) : { ...row };
  }

  async deleteAgent(key, runningMissions = []) {
    if (!AGENTS[key]) throw Object.assign(new Error("Agent not found"), { status: 404 });
    if (DEFAULT_AGENTS[key]) throw Object.assign(new Error("The seven built-in agents can be edited or reset, not deleted"), { status: 400 });
    const users = this.scenarios().filter((s) => s.leadAgent === key || s.steps.some((step) => step.agent === key));
    if (users.length) throw Object.assign(new Error(`Used by ${users.map((s) => `"${s.name}"`).join(", ")}: give those steps to another agent first`), { status: 409 });
    if (runningMissions.some((w) => w.lead === key || w.calls?.some((c) => c.agent === key))) throw Object.assign(new Error("A mission of this agent is still running: finish or cancel it first"), { status: 409 });
    await this.#write((pool) => pool.request().input("key", sql.VarChar(20), key).query("DELETE FROM dbo.DesignerAgents WHERE AgentKey = @key"));
    this.#agents.delete(key);
    delete AGENTS[key];
    await agentMemory.forgetAgent(key);
    // Keys come from names, so a later agent may get this one: it must not inherit raised limits or job rules.
    await agentAccess.forget(key);
    await agentJobs.forget(key);
    await this.#saved();
  }

  resetAgent(key) {
    if (!DEFAULT_AGENTS[key]) throw Object.assign(new Error("Agent not found"), { status: 404 });
    const { name, title, voice, department, summary } = DEFAULT_AGENTS[key];
    return this.saveAgent(key, { name, title, voice, department, summary, persona: "", skills: BUILT_IN_SKILLS[key] ?? [], languages: [], memory: true });
  }

  // ---- customers (the demo's guests) ----
  /**
   * Saves a customer and writes it into the booking system. The stay is applied for new customers and when the editor
   * says it changed (`applyStay`). Without Azure SQL the customer is saved in the app only (a demo reset removes it).
   */
  async saveCustomer(id, input) {
    const current = id ? crm.get(id) : null;
    if (id && !current) throw Object.assign(new Error("Customer not found"), { status: 404 });
    const applyStay = !current || input.applyStay === true;
    const { profile, errors } = checkProfile(input, VOICE_IDS, { stay: applyStay });
    if (errors.length) throw new InvalidInput(errors);
    const guestId = id ?? this.#nextGuestId();
    const builtIn = SEED_GUEST_IDS.has(guestId);
    const previous = this.#customers.get(guestId);
    // The CRM booking a guest was made from stays with them unless the editor sends one.
    if (input.crmRef === undefined) {
      const kept = previous?.profile?.crmRef ?? current?.crmRef;
      profile.crmRef = typeof kept === "string" ? kept : "";
    }
    // Without a stay change the designed stay stays as saved (a demo reset brings it back), not what a mission made of it.
    const kept = applyStay ? profile : (previous?.profile ?? profileOf(current, hotelToday()));
    const row = { id: guestId, builtIn, stayCustom: !builtIn || applyStay || Boolean(previous?.stayCustom), profile: { ...profile, stay: kept.stay, arrival: kept.arrival }, updatedAt: new Date().toISOString() };
    const inSql = Boolean(this.#pool);
    if (inSql) {
      await this.#write((pool) => upsertCustomer(pool.request(), row));
      this.#customers.set(guestId, row);
    }
    const guest = await this.#applyCustomer(row, { stay: applyStay });
    if (inSql) await this.#saved();
    else this.emit("change");
    return { customer: this.#customerView(guest), savedIn: inSql ? "sql" : "app" };
  }

  /** A demo guest back to the demo data (the saved changes are removed from Azure SQL). */
  async resetCustomer(id) {
    const seed = seedGuests().find((g) => g.id === id);
    if (!seed) throw Object.assign(new Error("Only the demo guests have defaults"), { status: 400 });
    if (this.#customers.has(id)) {
      await this.#write((pool) => pool.request().input("id", sql.VarChar(12), id).query("DELETE FROM dbo.DesignerCustomers WHERE GuestId = @id"));
      this.#customers.delete(id);
    }
    const guest = await crm.put(seed, "Demo seed");
    await this.#saved();
    return { customer: this.#customerView(guest), savedIn: this.#pool ? "sql" : "app" };
  }

  async deleteCustomer(id) {
    if (!crm.get(id) && !this.#customers.has(id)) throw Object.assign(new Error("Customer not found"), { status: 404 });
    if (SEED_GUEST_IDS.has(id)) throw Object.assign(new Error("Demo guests can be edited or reset, not deleted"), { status: 400 });
    const users = this.scenarios().filter((s) => s.subject.guestId === id);
    if (users.length) throw Object.assign(new Error(`Used by ${users.map((s) => `"${s.name}"`).join(", ")}: choose another guest there first`), { status: 409 });
    if (this.#customers.has(id)) {
      await this.#write((pool) => pool.request().input("id", sql.VarChar(12), id).query("DELETE FROM dbo.DesignerCustomers WHERE GuestId = @id"));
      this.#customers.delete(id);
    }
    await crm.remove(id);
    await this.#saved();
  }

  /**
   * Puts saved customers into the booking system: at startup only the ones it does not have yet; after a demo reset
   * (`all`) every one, so a designed demo survives "Reset demo".
   */
  async syncCustomers({ all = false } = {}) {
    for (const row of this.#customers.values()) {
      const guest = crm.get(row.id);
      if (guest ? !all : row.builtIn) continue;
      await this.#applyCustomer(row, { stay: row.stayCustom });
    }
  }

  #applyCustomer(row, { stay }) {
    const today = hotelToday();
    const vendor = CONTACTS.transport_vendor?.name ?? config.transport.vendorName;
    const current = crm.get(row.id);
    const record = current ? applyProfile(structuredClone(current), row.profile, { stay, today, vendor }) : buildGuest(row.id, row.profile, { today, vendor });
    return crm.put(record, "Designer");
  }

  #nextGuestId() {
    return `G${nextGuestNumber([...crm.list().map((g) => g.id), ...this.#customers.keys()], 2000)}`;
  }

  // ---- scenarios ----
  /**
   * Saves a process: in Azure SQL when it is set up (refused while it can't be reached, like every designer change), else
   * in the local copy. Every save keeps a version (the last KEEP_VERSIONS): `by` is who saved it (else the person whose
   * request is being answered, savingAs).
   */
  async saveScenario(id, input, { by = null } = {}) {
    const existing = id ? this.#scenarios.get(id) : null;
    if (id && !existing) throw Object.assign(new Error("Scenario not found"), { status: 404 });
    const { scenario, warnings } = checkScenario(input, id ?? `SC-${randomBytes(3).toString("hex").toUpperCase()}`);
    const now = new Date().toISOString();
    const saved = { ...scenario, version: (existing?.version ?? 0) + 1, createdAt: existing?.createdAt ?? now, updatedAt: now };
    const savedBy = clipText(by?.name ?? savingAs.getStore()?.by?.name ?? "", 120) || null;
    if (this.#local) {
      this.#scenarios.set(saved.id, { ...saved, storage: "file" });
      await this.#keepVersion(saved, savedBy);
    } else {
      await this.#write(async (pool) => {
        await upsertScenario(pool.request(), saved);
        // A version that can't be kept never undoes the save: the process is saved, its history misses this one.
        await insertVersion(pool, saved, savedBy).catch((error) => console.error(`[designer] version ${saved.version} of ${saved.id} not kept: ${friendlyError(error)}`));
      });
      this.#scenarios.set(saved.id, saved);
    }
    await this.#saved();
    // The platform event "process.saved" (server/platform-events-wiring.js) listens for this.
    this.#tell({ type: "saved", scenario: saved });
    return { scenario: saved, warnings };
  }

  /** Tells the listeners a process was saved or deleted; one that fails never undoes the change. */
  #tell(event) {
    try {
      this.emit("scenario", event);
    } catch (error) {
      console.error(`[designer] a listener of ${event.type} processes failed:`, error.message);
    }
  }

  async deleteScenario(id) {
    const existing = this.#scenarios.get(id);
    if (!existing) throw Object.assign(new Error("Scenario not found"), { status: 404 });
    if (this.#local) {
      const versions = await this.#versionFile();
      if (versions[id]) {
        delete versions[id];
        await this.#writeVersions();
      }
    } else
      await this.#write(async (pool) => {
        await pool.request().input("id", sql.VarChar(12), id).query("DELETE FROM dbo.DesignerScenarios WHERE ScenarioId = @id");
        await pool.request().input("id", sql.VarChar(12), id).query("DELETE FROM dbo.DesignerScenarioVersions WHERE ScenarioId = @id").catch(() => {});
      });
    this.#scenarios.delete(id);
    await this.#saved();
    this.#tell({ type: "deleted", scenario: { id, name: existing.name } });
    // Saving a process is the platform's process.saved event; deleting one is in the audit log here.
    auditLog.record({ category: "admin", action: `Deleted the process “${existing.name}”`, target: id, detail: `version ${existing.version ?? 1}${existing.leadAgent ? ` · lead agent ${AGENTS[existing.leadAgent]?.name ?? existing.leadAgent}` : ""} · its kept versions went with it`, source: "designer", data: { processId: id, version: existing.version ?? null } });
  }

  /** A process's kept versions, newest first: [{ version, savedAt, savedBy, definition }]. */
  async versions(id) {
    if (!this.#scenarios.has(id)) throw Object.assign(new Error("Scenario not found"), { status: 404 });
    if (this.#local) return structuredClone((await this.#versionFile())[id] ?? []);
    if (!this.#pool) throw new Unavailable(this.status.error ?? "not connected");
    try {
      const rows = (await this.#pool.request().input("id", sql.VarChar(12), id).input("keep", sql.Int, KEEP_VERSIONS).query("SELECT TOP (@keep) Version, SavedAt, SavedBy, Definition FROM dbo.DesignerScenarioVersions WHERE ScenarioId = @id ORDER BY Version DESC")).recordset;
      return rows.flatMap((r) => {
        try {
          return [{ version: r.Version, savedAt: new Date(r.SavedAt).toISOString(), savedBy: r.SavedBy ?? null, definition: JSON.parse(r.Definition) }];
        } catch {
          console.error(`[designer] version ${r.Version} of ${id} has an unreadable definition; skipped.`);
          return [];
        }
      });
    } catch (error) {
      throw new Unavailable(friendlyError(error));
    }
  }

  /** One kept version of a process, or null. */
  async scenarioVersion(id, version) {
    return (await this.versions(id)).find((v) => v.version === Number(version)) ?? null;
  }

  // Without Azure SQL set up at all, the designed processes live in the local copy (as the data sources do).
  get #local() {
    return !this.#pool && !this.configured;
  }

  async #versionFile() {
    if (!this.#versions) {
      const data = await readJson(VERSIONS_FILE);
      this.#versions = data?.version === 1 && data.scenarios && typeof data.scenarios === "object" ? data.scenarios : {};
    }
    return this.#versions;
  }

  #writeVersions() {
    return writeVersionsFile(JSON.stringify({ version: 1, scenarios: this.#versions ?? {} }, null, 1));
  }

  async #keepVersion(saved, savedBy) {
    const versions = await this.#versionFile();
    const entry = { version: saved.version, savedAt: saved.updatedAt, savedBy, definition: definitionOf(saved) };
    versions[saved.id] = [entry, ...(versions[saved.id] ?? []).filter((v) => v.version !== saved.version)].slice(0, KEEP_VERSIONS);
    await this.#writeVersions();
  }

  // ---- data sources (Admin › Integrations: server/integration-sources.js) ----
  dataSources() {
    return [...this.#sources.values()].map((r) => structuredClone(r));
  }

  dataSource(key) {
    const row = this.#sources.get(key);
    return row ? structuredClone(row) : null;
  }

  /** The processes that read a data source (a Find step, a record trigger or what they are about). */
  sourceUsers(key) {
    return this.scenarios()
      .filter((s) => s.trigger?.record?.source === key || (s.subject?.type === "record" && s.subject.source === key) || s.steps.some((step) => step.type === "crm" && step.source === key))
      .map((s) => ({ id: s.id, name: s.name }));
  }

  /** The fields of a data source the processes filter or sort on: field → the names of the processes. */
  sourceFieldUsers(key) {
    const used = new Map();
    const note = (field, s) => used.set(field, [...new Set([...(used.get(field) ?? []), s.name])]);
    for (const s of this.scenarios()) {
      if (s.trigger?.record?.source === key) for (const q of s.trigger.record.filters ?? []) note(q.field, s);
      for (const step of s.steps.filter((x) => x.type === "crm" && x.source === key)) {
        for (const q of step.filters ?? []) note(q.field, s);
        if (step.sort?.field) note(step.sort.field, s);
      }
    }
    return used;
  }

  /**
   * Saves a data source: in Azure SQL when it is set up (refused while it can't be reached, like every designer change),
   * else in the local copy. It is a list for the Designer at once.
   */
  async saveDataSource(input) {
    const row = checkSource(input);
    const storage = this.#pool || this.configured ? "sql" : "file";
    if (storage === "sql") await this.#write((pool) => upsertSource(pool.request(), row));
    const saved = { ...row, storage };
    this.#sources.set(saved.key, saved);
    useDataSources(this.#sources.values());
    await this.#saved();
    return structuredClone(saved);
  }

  async deleteDataSource(key) {
    if (!this.#sources.has(key)) throw Object.assign(new Error("Data source not found"), { status: 404 });
    const users = this.sourceUsers(key);
    if (users.length) throw Object.assign(new Error(`Used by ${users.map((s) => `“${s.name}”`).join(", ")}: change those processes first`), { status: 409 });
    if (this.#pool || this.configured) await this.#write((pool) => pool.request().input("key", sql.VarChar(20), key).query("DELETE FROM dbo.DesignerSources WHERE SourceKey = @key"));
    this.#sources.delete(key);
    useDataSources(this.#sources.values());
    await this.#saved();
  }

  // ---- run history (best effort: a mission never waits for or fails because of it) ----
  runStarted(w) {
    const run = { runId: w.id, scenarioId: w.data.scenarioId, scenarioName: w.data.scenario.name, guestName: w.guestName ?? null, mode: null, startedAt: w.createdAt, finishedAt: null, status: "running", path: "", summary: null };
    this.#runs = [run, ...this.#runs.filter((r) => r.runId !== run.runId)].slice(0, 100);
    this.#logRun(run);
  }

  runFinished(w) {
    const run = this.#runs.find((r) => r.runId === w.id);
    if (!run) return;
    const modes = new Set(w.calls.map((c) => c.mode).filter(Boolean));
    Object.assign(run, {
      finishedAt: new Date().toISOString(),
      status: w.status,
      mode: modes.size > 1 ? "mixed" : ([...modes][0] ?? null),
      path: w.data.log.map((e) => (e.type === "call" ? `${e.title}: ${e.label ?? e.result}` : e.title)).join(" → ").slice(0, 1000),
      summary: w.statusText?.slice(0, 400) ?? null,
    });
    this.#logRun(run);
  }

  #logRun(run) {
    this.emit("change");
    if (!this.#pool) return;
    this.#pool
      .request()
      .input("id", sql.VarChar(12), run.runId)
      .input("scenarioId", sql.VarChar(12), run.scenarioId)
      .input("scenarioName", sql.NVarChar(80), run.scenarioName)
      .input("guestName", sql.NVarChar(120), run.guestName)
      .input("mode", sql.VarChar(10), run.mode)
      .input("finishedAt", sql.DateTime2(0), run.finishedAt ? new Date(run.finishedAt) : null)
      .input("status", sql.VarChar(20), run.status)
      .input("path", sql.NVarChar(1000), run.path || null)
      .input("summary", sql.NVarChar(400), run.summary)
      .query(`MERGE dbo.DesignerRuns AS t USING (SELECT @id AS RunId) AS s ON t.RunId = s.RunId
        WHEN MATCHED THEN UPDATE SET FinishedAt = @finishedAt, Status = @status, Mode = @mode, Path = @path, Summary = @summary
        WHEN NOT MATCHED THEN INSERT (RunId, ScenarioId, ScenarioName, GuestName, Mode, Status, Path, Summary) VALUES (@id, @scenarioId, @scenarioName, @guestName, @mode, @status, @path, @summary);`)
      .catch((error) => console.error("[designer] could not log the run:", error.message));
  }

  // ---- internals ----
  async #write(action) {
    if (!this.#pool) throw new Unavailable(this.status.error ?? "not connected");
    try {
      await telemetry.time("sql", "write", () => action(this.#pool));
    } catch (error) {
      if (error.status) throw error;
      console.error("[designer] Azure SQL write failed:", error.message);
      throw new Unavailable(friendlyError(error));
    }
  }

  async #saved() {
    this.status.savedAt = new Date().toISOString();
    await this.#writeCache();
    this.emit("change");
  }

  async #seed() {
    const meta = new Map((await this.#pool.request().query("SELECT MetaKey, MetaValue FROM dbo.DesignerMeta")).recordset.map((r) => [r.MetaKey, r.MetaValue]));
    const mark = (key) => this.#pool.request().input("key", sql.NVarChar(40), key).query("INSERT INTO dbo.DesignerMeta (MetaKey, MetaValue) VALUES (@key, SYSUTCDATETIME())");
    if (!meta.has("contacts.seeded")) {
      for (const example of EXAMPLE_CONTACTS) applyContact({ ...example, phone: example.phone ?? config.demoGuestPhone ?? "" });
      for (const key of Object.keys(CONTACTS)) await upsertContact(this.#pool.request(), contactRow(key));
      await mark("contacts.seeded");
    }
    if (!meta.has("agents.seeded")) {
      for (const key of Object.keys(AGENTS)) {
        const a = agentRow(key);
        await this.#pool.request().input("key", sql.VarChar(20), key).input("name", sql.NVarChar(40), a.name).input("title", sql.NVarChar(80), a.title).input("voice", sql.VarChar(64), a.voice).query(`IF NOT EXISTS (SELECT 1 FROM dbo.DesignerAgents WHERE AgentKey = @key) INSERT INTO dbo.DesignerAgents (AgentKey, Name, Title, Voice) VALUES (@key, @name, @title, @voice)`);
      }
      await mark("agents.seeded");
    }
    if (!meta.has("scenarios.seeded")) {
      for (const example of EXAMPLE_CONTACTS) if (!CONTACTS[example.key]) applyContact({ ...example, phone: example.phone ?? config.demoGuestPhone ?? "" });
      const now = new Date().toISOString();
      for (const example of EXAMPLE_SCENARIOS) {
        const { scenario } = checkScenario(example, example.id);
        await upsertScenario(this.#pool.request(), { ...scenario, version: 1, createdAt: now, updatedAt: now });
      }
      await mark("scenarios.seeded");
    }
    // Added later, so it has its own mark: the "you take one role on your real phone" example.
    if (!meta.has("example.live_engineer")) {
      applyContact({ ...LIVE_EXAMPLE.contact, organisation: config.hotel.name, phone: config.demoGuestPhone ?? "" });
      await upsertContact(this.#pool.request(), contactRow(LIVE_EXAMPLE.contact.key));
      const now = new Date().toISOString();
      const { scenario } = checkScenario(LIVE_EXAMPLE.scenario, LIVE_EXAMPLE.scenario.id);
      await upsertScenario(this.#pool.request(), { ...scenario, version: 1, createdAt: now, updatedAt: now });
      await mark("example.live_engineer");
    }
    // The Telecommunications edition's organisation was renamed (QNBN, the Al Thuraya name for a while, QNBN again): its
    // people, processes and runs take the code's name once each time it changes. Until telecom.brand was recorded, the
    // rows had the Al Thuraya name if the first rename had run. A failure never keeps the designer from loading: it is
    // tried again at the next start.
    const rowsBrand = meta.get("telecom.brand") ?? (meta.has("rebrand.atbn") ? "althuraya" : BRAND);
    if (rowsBrand !== BRAND) {
      try {
        const renamed = await rebrandTables(this.#pool, BRAND);
        await this.#pool.request().input("key", sql.NVarChar(40), "telecom.brand").input("value", sql.NVarChar(400), BRAND).query("UPDATE dbo.DesignerMeta SET MetaValue = @value WHERE MetaKey = @key; IF @@ROWCOUNT = 0 INSERT INTO dbo.DesignerMeta (MetaKey, MetaValue) VALUES (@key, @value)");
        console.log(`[designer] ${renamed} rows in Azure SQL now name ${BRAND_NAMES[BRAND]}`);
      } catch (error) {
        console.error(`[designer] could not rename the organisation in Azure SQL (tried again at the next start): ${friendlyError(error)}`);
      }
    }
  }

  async #readAll() {
    const [contacts, agents, customers, scenarios, runs, sources] = await Promise.all([
      this.#pool.request().query("SELECT * FROM dbo.DesignerContacts"),
      this.#pool.request().query("SELECT * FROM dbo.DesignerAgents"),
      this.#pool.request().query("SELECT * FROM dbo.DesignerCustomers"),
      this.#pool.request().query("SELECT * FROM dbo.DesignerScenarios"),
      this.#pool.request().query("SELECT TOP (100) * FROM dbo.DesignerRuns ORDER BY StartedAt DESC"),
      this.#pool.request().query("SELECT SourceKey, Name, Definition FROM dbo.DesignerSources"),
    ]);
    this.#contacts = new Map(
      contacts.recordset
        .filter((r) => CONTACT_KEY.test(r.ContactKey))
        .map((r) => [
          r.ContactKey,
          { key: r.ContactKey, name: r.Name, role: r.Role, organisation: r.Organisation ?? "", department: r.Department ?? "", phone: r.Phone ?? "", email: r.Email ?? "", deliverTo: r.DeliverTo ?? "", standInName: r.StandInName ?? "", standInVoice: r.StandInVoice ?? "", persona: r.Persona ?? "", answer: r.AnswerMode ?? "", builtIn: r.BuiltIn },
        ]),
    );
    this.#agents = new Map(
      agents.recordset
        .filter((r) => AGENTS[r.AgentKey] || r.Custom)
        .map((r) => {
          let profile = {};
          try {
            profile = r.Profile ? JSON.parse(r.Profile) : {};
          } catch {
            console.error(`[designer] agent ${r.AgentKey} has an unreadable profile; using its name and voice only.`);
          }
          return [r.AgentKey, { key: r.AgentKey, name: r.Name, title: r.Title, voice: r.Voice, ...Object.fromEntries(PROFILE_FIELDS.filter((k) => profile[k] !== undefined).map((k) => [k, profile[k]])), custom: Boolean(r.Custom) }];
        }),
    );
    this.#customers = new Map();
    for (const r of customers.recordset.filter((x) => GUEST_ID.test(x.GuestId))) {
      try {
        const { stayCustom, profile } = JSON.parse(r.Definition);
        this.#customers.set(r.GuestId, { id: r.GuestId, builtIn: r.BuiltIn, stayCustom: Boolean(stayCustom), profile, updatedAt: r.UpdatedAt.toISOString() });
      } catch {
        console.error(`[designer] customer ${r.GuestId} has an unreadable definition; skipped.`);
      }
    }
    this.#scenarios = new Map();
    for (const r of scenarios.recordset.filter((x) => SCENARIO_ID.test(x.ScenarioId))) {
      try {
        const definition = JSON.parse(r.Definition);
        this.#scenarios.set(r.ScenarioId, withEdition({ ...definition, id: r.ScenarioId, version: r.Version, createdAt: r.CreatedAt.toISOString(), updatedAt: r.UpdatedAt.toISOString() }));
      } catch {
        console.error(`[designer] scenario ${r.ScenarioId} has an unreadable definition; skipped.`);
      }
    }
    this.#runs = runs.recordset.map((r) => ({ runId: r.RunId, scenarioId: r.ScenarioId, scenarioName: r.ScenarioName, guestName: r.GuestName, mode: r.Mode, startedAt: r.StartedAt.toISOString(), finishedAt: r.FinishedAt?.toISOString() ?? null, status: r.Status, path: r.Path ?? "", summary: r.Summary }));
    this.#sources = new Map();
    for (const r of sources.recordset) {
      try {
        this.#sources.set(r.SourceKey, { ...JSON.parse(r.Definition), key: r.SourceKey, name: r.Name, storage: "sql" });
      } catch {
        console.error(`[designer] data source ${r.SourceKey} has an unreadable definition; skipped.`);
      }
    }
  }

  #applyAll() {
    for (const key of Object.keys(CONTACTS)) if (!DEFAULT_CONTACTS[key]) delete CONTACTS[key];
    for (const [key, base] of Object.entries(DEFAULT_CONTACTS)) restore(CONTACTS[key], base);
    for (const key of Object.keys(AGENTS)) if (!DEFAULT_AGENTS[key]) delete AGENTS[key];
    for (const [key, base] of Object.entries(DEFAULT_AGENTS)) restore(AGENTS[key], base);
    for (const row of this.#contacts.values()) applyContact(row);
    for (const row of this.#agents.values()) applyAgent(row);
    useDataSources(this.#sources.values());
  }

  /** Puts the saved agents and contacts back in place (e.g. after an industry pack recast the agents). */
  reapply() {
    this.#applyAll();
    this.emit("change");
  }

  async #writeCache() {
    const snapshot = { version: 1, savedAt: new Date().toISOString(), contacts: [...this.#contacts.values()], agents: [...this.#agents.values()], customers: [...this.#customers.values()], scenarios: [...this.#scenarios.values()], sources: [...this.#sources.values()], runs: this.#runs, facility: this.#facility };
    await writeCacheFile(JSON.stringify(snapshot, null, 2));
  }
}

function upsertAgent(request, row) {
  const profile = Object.fromEntries(PROFILE_FIELDS.map((k) => [k, row[k]]));
  return request
    .input("key", sql.VarChar(20), row.key)
    .input("name", sql.NVarChar(40), row.name)
    .input("title", sql.NVarChar(80), row.title)
    .input("voice", sql.VarChar(64), row.voice)
    .input("profile", sql.NVarChar(sql.MAX), JSON.stringify(profile))
    .input("custom", sql.Bit, Boolean(row.custom))
    .query(`MERGE dbo.DesignerAgents WITH (HOLDLOCK) AS t USING (SELECT @key AS AgentKey) AS s ON t.AgentKey = s.AgentKey
      WHEN MATCHED THEN UPDATE SET Name = @name, Title = @title, Voice = @voice, Profile = @profile, Custom = @custom, UpdatedAt = SYSUTCDATETIME()
      WHEN NOT MATCHED THEN INSERT (AgentKey, Name, Title, Voice, Profile, Custom) VALUES (@key, @name, @title, @voice, @profile, @custom);`);
}

function upsertContact(request, row) {
  return request
    .input("key", sql.NVarChar(40), row.key)
    .input("name", sql.NVarChar(80), row.name)
    .input("role", sql.NVarChar(80), row.role)
    .input("organisation", sql.NVarChar(100), row.organisation || null)
    .input("department", sql.NVarChar(80), row.department || null)
    .input("phone", sql.VarChar(16), row.phone || null)
    .input("email", sql.NVarChar(254), row.email || null)
    .input("deliverTo", sql.NVarChar(254), row.deliverTo || null)
    .input("standInName", sql.NVarChar(80), row.standInName || null)
    .input("standInVoice", sql.VarChar(64), row.standInVoice || null)
    .input("persona", sql.NVarChar(1000), row.persona || null)
    .input("answer", sql.VarChar(8), row.answer || null)
    .input("builtIn", sql.Bit, Boolean(row.builtIn))
    .query(`MERGE dbo.DesignerContacts WITH (HOLDLOCK) AS t USING (SELECT @key AS ContactKey) AS s ON t.ContactKey = s.ContactKey
      WHEN MATCHED THEN UPDATE SET Name = @name, Role = @role, Organisation = @organisation, Department = @department, Phone = @phone, Email = @email,
        DeliverTo = @deliverTo, StandInName = @standInName, StandInVoice = @standInVoice, Persona = @persona, AnswerMode = @answer, BuiltIn = @builtIn, UpdatedAt = SYSUTCDATETIME()
      WHEN NOT MATCHED THEN INSERT (ContactKey, Name, Role, Organisation, Department, Phone, Email, DeliverTo, StandInName, StandInVoice, Persona, AnswerMode, BuiltIn)
        VALUES (@key, @name, @role, @organisation, @department, @phone, @email, @deliverTo, @standInName, @standInVoice, @persona, @answer, @builtIn);`);
}

function upsertCustomer(request, row) {
  const p = row.profile;
  return request
    .input("id", sql.VarChar(12), row.id)
    .input("name", sql.NVarChar(140), `${p.title} ${p.firstName} ${p.lastName}`)
    .input("builtIn", sql.Bit, Boolean(row.builtIn))
    .input("definition", sql.NVarChar(sql.MAX), JSON.stringify({ stayCustom: row.stayCustom, profile: p }))
    .query(`MERGE dbo.DesignerCustomers WITH (HOLDLOCK) AS t USING (SELECT @id AS GuestId) AS s ON t.GuestId = s.GuestId
      WHEN MATCHED THEN UPDATE SET Name = @name, BuiltIn = @builtIn, Definition = @definition, UpdatedAt = SYSUTCDATETIME()
      WHEN NOT MATCHED THEN INSERT (GuestId, Name, BuiltIn, Definition) VALUES (@id, @name, @builtIn, @definition);`);
}

/** A process as it is saved and versioned (what the editor gives back, without its id, version and dates). */
export function definitionOf(s) {
  // `known`: the labels an orchestrated plan's other workstreams hand this process (they must survive a restart too).
  return { name: s.name, description: s.description, leadAgent: s.leadAgent, trigger: s.trigger, subject: s.subject, industry: s.industry ?? null, steps: s.steps, ...(s.known?.length ? { known: s.known } : {}) };
}

function upsertScenario(request, s) {
  const definition = definitionOf(s);
  return request
    .input("id", sql.VarChar(12), s.id)
    .input("name", sql.NVarChar(80), s.name)
    .input("description", sql.NVarChar(400), s.description || null)
    .input("lead", sql.VarChar(20), s.leadAgent)
    .input("triggerType", sql.VarChar(10), s.trigger.type)
    .input("triggerAt", sql.Char(5), s.trigger.at)
    .input("subject", sql.VarChar(10), s.subject.type)
    .input("definition", sql.NVarChar(sql.MAX), JSON.stringify(definition))
    .input("version", sql.Int, s.version)
    .query(`MERGE dbo.DesignerScenarios WITH (HOLDLOCK) AS t USING (SELECT @id AS ScenarioId) AS src ON t.ScenarioId = src.ScenarioId
      WHEN MATCHED THEN UPDATE SET Name = @name, Description = @description, LeadAgent = @lead, TriggerType = @triggerType, TriggerAt = @triggerAt,
        SubjectType = @subject, Definition = @definition, Version = @version, UpdatedAt = SYSUTCDATETIME()
      WHEN NOT MATCHED THEN INSERT (ScenarioId, Name, Description, LeadAgent, TriggerType, TriggerAt, SubjectType, Definition, Version)
        VALUES (@id, @name, @description, @lead, @triggerType, @triggerAt, @subject, @definition, @version);`);
}

/** A saved process's version, kept with who saved it; only the last KEEP_VERSIONS of each process stay. */
function insertVersion(pool, s, savedBy) {
  return pool
    .request()
    .input("id", sql.VarChar(12), s.id)
    .input("version", sql.Int, s.version)
    .input("savedAt", sql.DateTime2(0), new Date(s.updatedAt))
    .input("savedBy", sql.NVarChar(120), savedBy)
    .input("definition", sql.NVarChar(sql.MAX), JSON.stringify(definitionOf(s)))
    .input("keep", sql.Int, KEEP_VERSIONS)
    .query(`DELETE FROM dbo.DesignerScenarioVersions WHERE ScenarioId = @id AND Version = @version;
      INSERT INTO dbo.DesignerScenarioVersions (ScenarioId, Version, SavedAt, SavedBy, Definition) VALUES (@id, @version, @savedAt, @savedBy, @definition);
      DELETE FROM dbo.DesignerScenarioVersions WHERE ScenarioId = @id AND Version NOT IN (SELECT TOP (@keep) Version FROM dbo.DesignerScenarioVersions WHERE ScenarioId = @id ORDER BY Version DESC);`);
}

function upsertSource(request, s) {
  const { storage: _storage, ...definition } = s;
  return request
    .input("key", sql.VarChar(20), s.key)
    .input("name", sql.NVarChar(80), s.name)
    .input("system", sql.VarChar(10), s.system)
    .input("kind", sql.VarChar(10), s.kind)
    .input("definition", sql.NVarChar(sql.MAX), JSON.stringify(definition))
    .input("createdBy", sql.NVarChar(120), s.createdBy || null)
    .query(`MERGE dbo.DesignerSources WITH (HOLDLOCK) AS t USING (SELECT @key AS SourceKey) AS src ON t.SourceKey = src.SourceKey
      WHEN MATCHED THEN UPDATE SET Name = @name, SystemName = @system, Kind = @kind, Definition = @definition, UpdatedAt = SYSUTCDATETIME()
      WHEN NOT MATCHED THEN INSERT (SourceKey, Name, SystemName, Kind, Definition, CreatedBy) VALUES (@key, @name, @system, @kind, @definition, @createdBy);`);
}

// The text columns (with their sizes) and JSON columns that can name the Telecommunications edition's organisation.
const REBRAND_TABLES = [
  { table: "DesignerContacts", key: "ContactKey", type: () => sql.NVarChar(40), text: { Name: 80, Role: 80, Organisation: 100, Department: 80, Email: 254, DeliverTo: 254, StandInName: 80, Persona: 1000 } },
  { table: "DesignerAgents", key: "AgentKey", type: () => sql.VarChar(20), text: { Name: 40, Title: 80 }, json: ["Profile"] },
  { table: "DesignerScenarios", key: "ScenarioId", type: () => sql.VarChar(12), text: { Name: 80, Description: 400 }, json: ["Definition"] },
  { table: "DesignerRuns", key: "RunId", type: () => sql.VarChar(12), text: { ScenarioName: 80, GuestName: 120, Path: 1000, Summary: 400 } },
  { table: "DesignerCustomers", key: "GuestId", type: () => sql.VarChar(12), text: { Name: 140 }, json: ["Definition"] },
];

/** Every row that names the organisation by the other name than `to`, renamed (server/rebrand.js); returns how many changed. */
async function rebrandTables(pool, to) {
  // SQL Server's LIKE ignores case: each pattern also finds the name in capitals.
  const terms = SEARCH_TERMS[to];
  let renamed = 0;
  for (const t of REBRAND_TABLES) {
    const columns = [...Object.keys(t.text), ...(t.json ?? [])];
    const where = columns.map((c) => terms.map((term) => `${c} LIKE N'%${term}%'`).join(" OR ")).join(" OR ");
    const rows = (await pool.request().query(`SELECT ${t.key}, ${columns.join(", ")} FROM dbo.${t.table} WHERE ${where}`)).recordset;
    for (const row of rows) {
      const request = pool.request().input("key", t.type(), row[t.key]);
      const sets = [];
      for (const [column, max] of Object.entries(t.text)) {
        const next = rebrand(row[column], to);
        if (next === row[column]) continue;
        request.input(column, sql.NVarChar(max), next.slice(0, max));
        sets.push(`${column} = @${column}`);
      }
      for (const column of t.json ?? []) {
        try {
          const before = JSON.parse(row[column]);
          const next = JSON.stringify(rebrandDeep(before, undefined, to));
          if (next === JSON.stringify(before)) continue;
          request.input(column, sql.NVarChar(sql.MAX), next);
          sets.push(`${column} = @${column}`);
        } catch {
          // An unreadable definition is skipped here as it is when the designer loads.
        }
      }
      if (!sets.length) continue;
      await request.query(`UPDATE dbo.${t.table} SET ${sets.join(", ")} WHERE ${t.key} = @key`);
      renamed++;
    }
  }
  return renamed;
}

async function readCache() {
  try {
    const data = JSON.parse(await fs.readFile(CACHE_FILE, "utf8"));
    return data.version === 1 ? data : null;
  } catch {
    return null;
  }
}

/** The part of a driver error a presenter can act on (firewall, sign-in, network). */
function friendlyError(error) {
  const text = [error.message, ...(error.originalError?.errors ?? []).map((e) => e.message), error.originalError?.message].filter(Boolean).join(" ");
  const ip = text.match(/Client with IP address '([\d.]+)' is not allowed/)?.[1];
  if (ip) return `the SQL firewall does not allow this computer's IP ${ip}`;
  if (/az login|AADSTS70043|refresh token has expired|Interaction ?Required/i.test(text)) return "the Azure sign-in has expired: run az login";
  if (/ETIMEOUT|ESOCKET|ENOTFOUND|getaddrinfo/i.test(text)) return "the database server cannot be reached from this network";
  return String(error.message ?? error).slice(0, 200);
}

export const designer = new DesignerStore();
