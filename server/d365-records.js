// The Dynamics 365 records the AI workforce creates and updates as it works: opportunities, vendor work orders, cases,
// tasks, notes and accounts, from plain field names ("value", "close date", "vendor") or the standard column names
// ("estimatedvalue", "scheduledend"). Each record goes where the environment keeps it: with the Dynamics 365 apps the
// standard tables (opportunities in Sales); in Dataverse-only mode (server/dataverse-only.js) QNBN's own tables stand in
// for cases and opportunities, and a task about one of them goes on its client's account (QNBN's tables take notes, not
// activities). Related records are found by their QNBN numbers, a client's QNBN ID or name, or a vendor's. It writes with
// the app's own Dataverse client and Microsoft Entra identity, like QNBN's sync (server/qnbn-dynamics.js), the mission
// activities (server/crm-activity.js) and the vendors' work orders (server/vendor-directory.js, which raises them).
// While Dynamics 365 does not answer, the write waits in the outbox (server/d365-outbox.js) and is written as soon as
// it answers; a copy of the app without Dynamics 365 keeps the record here. Nothing throws into a mission: every write
// returns { ok, id, table, pending, local, link, summary }, the summary in plain words for the people who read it.
import path from "node:path";
import { auditLog } from "./audit-log.js";
import { config } from "./config.js";
import { Dataverse, odataString } from "./dataverse.js";
import { offline } from "./d365-health.js";
import { outbox } from "./d365-outbox.js";
import { entityFor, FLAVOUR, flavoured, linkEntity, setsFor, translateRequest } from "./dataverse-only.js";
import { moduleState } from "./integration-modules.js";
import { CLIENTS, dohaDay } from "./qnbn-data.js";
import { CHOICES, PRIORITY_CODE, QNBN_ACCOUNT, serviceRef } from "./qnbn-d365-schema.js";
import { B2B_CHOICES } from "./qnbn-d365-commercial.js";
import { VENDOR_CHOICES, WORK_ORDER, workOrderBody, vendorRef } from "./qnbn-d365-vendors.js";
import { vendorDirectory } from "./vendor-directory.js";
import { readJson, writeQueue } from "./store.js";

const DV = FLAVOUR.dataverse;
const DAY = 86_400_000;
const MAX_LOCAL = 400;
const FILE = process.env.D365_RECORDS_FILE || path.join(import.meta.dirname, "..", "data", "d365-records.json");
const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CONTROL = /[\u0000-\u0008\u000B-\u001F\u007F]/g;

export const RECORD_TABLES = ["opportunity", "workorder", "case", "task", "note", "account"];
export const RECORD_LABEL = { opportunity: "Opportunity", workorder: "Work order", case: "Case", task: "Task", note: "Note", account: "Account" };
/** The label a record step keeps for the steps after it: {Opportunity} is the new opportunity's QNBN number. */
export const RECORD_CAPTURE = { opportunity: "Opportunity", workorder: "Work order", case: "Case", task: "Task", note: "Note", account: "Account" };
/** Writes a person approves first: an opportunity worth more than QAR 500,000, a work order costing more than QAR 150,000. */
export const APPROVAL_OVER_QAR = { opportunity: 500_000, workorder: 150_000 };

// Each table's fields: the plain name, the other ways a step may write it (standard column names among them), and what it is.
const FIELDS = {
  opportunity: {
    name: [["name", "topic", "title", "subject", "opportunity"], "what QNBN sells, e.g. 12 5G backhaul links in Lusail"],
    client: [["client", "account", "customer", "customerid", "company", "clientid", "parentaccountid", "potentialcustomer"], "the client: its QNBN ID (ACC-OOREDOO) or name"],
    value: [["value", "amount", "estimatedvalue", "estimatedrevenue", "revenue", "dealvalue", "price", "quote", "total", "valueqar"], "estimated value in QAR"],
    probability: [["probability", "closeprobability", "chance", "likelihood"], "per cent"],
    closeDate: [["closedate", "estimatedclosedate", "close", "closeby", "expectedclose", "by", "deadline", "due", "duedate"], "expected close date"],
    stage: [["stage", "salesstage", "stepname", "step"], "sales stage, e.g. Qualify, Propose"],
    status: [["status", "statuscode", "state", "statecode", "outcome"], "Won closes it as won"],
    product: [["product", "productcode", "tariff"], "QNBN product code, e.g. P2P-2"],
    description: [["description", "detail", "details", "notes", "note", "summary", "about"], ""],
    number: [["number", "opportunitynumber", "reference", "ref", "id", "qnbnopportunity"], "its QNBN number (OP-…), given when it is created"],
  },
  workorder: {
    title: [["title", "name", "job", "subject", "workorder"], "the job, e.g. Splice 12 tower links in Lusail"],
    vendor: [["vendor", "partner", "contractor", "supplier", "vendorid"], "the vendor (Gulf FiberWorks or VND-GFW); left out, the preferred vendor for the work"],
    client: [["client", "account", "customer", "clientid"], "the client it is for"],
    workType: [["worktype", "type", "work", "kindofwork", "category"], "e.g. Fibre splicing"],
    site: [["site", "location", "cable", "segment", "where"], "the site or cable"],
    region: [["region", "area", "district"], ""],
    ticket: [["ticket", "troubleticket", "ticketnumber"], ""],
    order: [["order", "serviceorder", "ordernumber"], ""],
    cost: [["cost", "value", "amount", "price", "quote", "estimatedcost"], "cost in QAR"],
    status: [["status", "workorderstatus", "state", "statuscode"], "Requested, Accepted, En route, On site, Completed or Cancelled"],
    rating: [["rating", "score"], "1 to 5"],
    notes: [["notes", "note", "description", "detail", "details", "instructions"], ""],
    mission: [["mission", "missionid"], ""],
    number: [["number", "id", "reference", "ref", "workordernumber"], "its number (VWO-…), given when it is raised"],
  },
  case: {
    title: [["title", "subject", "name", "case"], ""],
    client: [["client", "account", "customer", "customerid", "clientid"], "the client; left out, QNBN's own account"],
    description: [["description", "detail", "details", "notes", "note", "summary"], ""],
    priority: [["priority", "prioritycode", "severity", "urgency"], "P1 to P4, or High, Normal, Low"],
    kind: [["kind", "casekind", "casetype", "casetypecode", "type"], "trouble ticket or complaint; left out, a service request"],
    status: [["status", "statuscode", "state", "statecode"], "Resolved closes it"],
    resolution: [["resolution", "resolvedwith", "outcome"], "what resolved it"],
    service: [["service", "circuit", "fibreservice"], "the client's fibre service (QN-…)"],
    number: [["number", "ticket", "ticketnumber", "reference", "ref", "id"], "its QNBN number (SR-…), given when it is opened"],
  },
  task: {
    subject: [["subject", "title", "name", "task"], ""],
    description: [["description", "detail", "details", "notes", "message", "text", "body"], ""],
    due: [["due", "duedate", "scheduledend", "by", "deadline", "when", "duby"], "a date, or e.g. in 3 days, next week"],
    priority: [["priority", "prioritycode", "urgency"], "High, Normal or Low"],
    status: [["status", "statuscode", "state", "statecode"], "Completed closes it"],
    client: [["client", "account", "customer"], "the client's account it goes on when nothing else is given"],
  },
  note: {
    subject: [["subject", "title", "name"], ""],
    text: [["text", "notetext", "note", "description", "detail", "details", "message", "body"], ""],
    client: [["client", "account", "customer"], "the client's account it goes on when nothing else is given"],
  },
  account: {
    name: [["name", "title", "company", "accountname"], ""],
    clientId: [["clientid", "qnbnclientid", "client", "id", "accountnumber"], "QNBN client ID, e.g. ACC-OOREDOO"],
    sector: [["sector", "industry"], ""],
    type: [["type", "clienttype", "kind"], ""],
    phone: [["phone", "telephone", "telephone1", "mobile"], ""],
    email: [["email", "mail", "emailaddress", "emailaddress1"], ""],
    website: [["website", "web", "url", "websiteurl"], ""],
    city: [["city", "town", "address1city"], ""],
    description: [["description", "detail", "details", "notes", "about"], ""],
  },
};
const keyOf = (k) => String(k ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
const ALIAS = Object.fromEntries(Object.entries(FIELDS).map(([table, fields]) => [table, new Map(Object.entries(fields).flatMap(([field, [aliases]]) => [[keyOf(field), field], ...aliases.map((a) => [keyOf(a), field])]))]));

/** A table's fields in plain words, for the planner and the Designer: [{ field, hint }]. */
export function recordFields(table) {
  return Object.entries(FIELDS[table] ?? {}).map(([field, [, hint]]) => ({ field, hint }));
}

// ---------------- words, figures and dates ----------------
const line = (value, max) => String(value ?? "").replace(CONTROL, " ").replace(/\s+/g, " ").trim().slice(0, max);
const para = (value, max) =>
  String(value ?? "")
    .replace(/\r\n?/g, "\n")
    .replace(CONTROL, "")
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
    .slice(0, max);
const fold = (text) =>
  String(text ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
const qar = (n) => `QAR ${Math.round(n).toLocaleString("en-US")}`;
const quoted = (text) => `“${line(text, 90)}”`;
const possessive = (name) => (/s$/i.test(name) ? `${name}'` : `${name}'s`);
/** A client's everyday name: "Hamad Medical Corporation (HMC)" is Hamad Medical Corporation. */
const plainName = (name) => String(name ?? "").replace(/\s*\([^)]*\)\s*$/, "") || String(name ?? "");

/** A field's value as a step gives it: text (an unfilled {Placeholder} or "(not recorded)" counts as nothing), a number or a yes/no. */
function cleanValue(v) {
  if (v == null) return null;
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (typeof v === "boolean") return v;
  const s = para(v, 2000);
  if (!s || s === "(not recorded)" || /^\{[^{}\n]{1,40}\}$/.test(s)) return null;
  return s;
}

/** The fields under their plain names; anything else a step gives is kept as words in the description ("extra"). */
function normalise(table, fields, { keepSlots = false } = {}) {
  const out = {};
  const extra = [];
  for (const [k, raw] of Object.entries(fields && typeof fields === "object" ? fields : {})) {
    // While a plan is checked, a {Label} filled in during the work counts as given.
    const value = keepSlots && typeof raw === "string" && /\{[^{}\n]{1,40}\}/.test(raw) ? para(raw, 2000) : cleanValue(raw);
    if (value == null) continue;
    const key = ALIAS[table]?.get(keyOf(k));
    if (key) {
      if (out[key] == null) out[key] = value;
    } else if (keyOf(k) === "regarding") out.regarding = value;
    else extra.push(`${line(k, 40).replace(/[_-]+/g, " ")}: ${line(value, 300)}`);
  }
  if (extra.length) out.extra = extra.join("\n");
  return out;
}

/**
 * QAR from what a step wrote: the figure next to the currency ("QAR 186,000", "1.2m riyals"), else the only figure
 * ("186000", "450k"); null when there is none, or several and no currency to tell which.
 */
export function moneyOf(value) {
  if (typeof value === "number") return Number.isFinite(value) && value >= 0 ? Math.round(value) : null;
  const s = String(value ?? "").replace(/(\d),(?=\d{3}\b)/g, "$1");
  const SCALE = { k: 1e3, thousand: 1e3, m: 1e6, mn: 1e6, million: 1e6, bn: 1e9, billion: 1e9 };
  const value_ = (m) => {
    const n = Number(m[1]) * (SCALE[String(m[2] ?? "").trim().toLowerCase()] ?? 1);
    return Number.isFinite(n) && n >= 0 && n <= 10_000_000_000 ? Math.round(n) : null;
  };
  const unit = "(\\s*(?:k|thousand|mn|m|million|bn|billion)\\b)?";
  const near = new RegExp(`(?:QAR|QR|riyals?|rials?)\\s*(\\d+(?:\\.\\d+)?)${unit}`, "i").exec(s) ?? new RegExp(`(\\d+(?:\\.\\d+)?)${unit}\\s*(?:QAR|QR|riyals?|rials?)\\b`, "i").exec(s);
  if (near) return value_(near);
  const all = [...s.matchAll(new RegExp(`(\\d+(?:\\.\\d+)?)${unit}`, "gi"))];
  return all.length === 1 ? value_(all[0]) : null;
}

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const lastDay = (y, m) => new Date(Date.UTC(y, m + 1, 0)).toISOString().slice(0, 10);
const plusDays = (now, n) => dohaDay(now + n * DAY);
/**
 * A day (YYYY-MM-DD, Doha) from what a step wrote: a date ("2027-01-31", "31 Jan 2027"), a month ("January 2027", "by
 * January": its last day, the next one to come), a quarter ("Q1 2027") or a span ("in 3 days", "next week", "tomorrow").
 * Null when it is none of these.
 */
export function dayOf(value, now = Date.now()) {
  if (value == null || value === "") return null;
  if (typeof value === "number" && Number.isFinite(value)) return dohaDay(value);
  const s = String(value).trim().toLowerCase().replace(/(\d)(st|nd|rd|th)\b/g, "$1");
  const iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;
  const today = dohaDay(now);
  const [ty, tm] = [Number(today.slice(0, 4)), Number(today.slice(5, 7)) - 1];
  if (/\btoday\b/.test(s)) return today;
  if (/\btomorrow\b/.test(s)) return plusDays(now, 1);
  const span = /\b(?:in|within|after)?\s*(\d{1,3})\s*(day|week|month)s?\b/.exec(s);
  if (span && !/\b\d{4}\b/.test(s)) return plusDays(now, Number(span[1]) * (span[2] === "week" ? 7 : span[2] === "month" ? 30 : 1));
  if (/\bnext week\b/.test(s)) return plusDays(now, 7);
  if (/\bnext month\b/.test(s)) return lastDay(tm === 11 ? ty + 1 : ty, (tm + 1) % 12);
  if (/\bend of (?:the )?month\b/.test(s)) return lastDay(ty, tm);
  if (/\bend of (?:the )?year\b/.test(s)) return `${ty}-12-31`;
  const quarter = /\bq([1-4])\b(?:\s*(\d{4}))?/.exec(s);
  if (quarter) {
    const q = Number(quarter[1]);
    const y = quarter[2] ? Number(quarter[2]) : q * 3 - 1 < tm ? ty + 1 : ty;
    return lastDay(y, q * 3 - 1);
  }
  const month = new RegExp(`\\b(${MONTHS.join("|")})[a-z]*\\b`).exec(s);
  if (month) {
    const m = MONTHS.indexOf(month[1]);
    const year = /\b(\d{4})\b/.exec(s);
    const dayNumber = /(?:^|\s)(\d{1,2})(?=\s|$)/.exec(s.replace(/\b\d{4}\b/, ""));
    const y = year ? Number(year[1]) : m < tm || (m === tm && dayNumber && Number(dayNumber[1]) < Number(today.slice(8))) ? ty + 1 : ty;
    if (dayNumber && Number(dayNumber[1]) >= 1 && Number(dayNumber[1]) <= 31) {
      const d = new Date(Date.UTC(y, m, Number(dayNumber[1])));
      return d.getUTCMonth() === m ? d.toISOString().slice(0, 10) : lastDay(y, m);
    }
    return lastDay(y, m);
  }
  return null;
}
/** "31 Jan" (this year) or "31 Jan 2027". */
function dayText(day, now = Date.now()) {
  if (!day) return null;
  const d = new Date(`${day}T12:00:00Z`);
  const sameYear = day.slice(0, 4) === dohaDay(now).slice(0, 4);
  return d.toLocaleDateString("en-GB", { day: "numeric", month: "short", ...(sameYear ? {} : { year: "numeric" }), timeZone: "UTC" });
}
/** Per cent from "40%", "0.4" or 40. */
function percentOf(value) {
  const n = typeof value === "number" ? value : Number(String(value ?? "").replace(/[%\s]/g, ""));
  if (!Number.isFinite(n) || n < 0) return null;
  return Math.max(0, Math.min(100, Math.round(n <= 1 && !/%/.test(String(value)) ? n * 100 : n)));
}

// ---------------- who and what the records are about ----------------

/** A QNBN client from its ID, everyday name or short name ("ACC-HMC", "Hamad Medical Corporation", "HMC"), or null. */
export function clientOf(text) {
  const q = fold(text);
  if (!q) return null;
  if (q === "qnbn" || q === fold(QNBN_ACCOUNT.id) || q.startsWith("qatar national broadband")) return { id: QNBN_ACCOUNT.id, name: QNBN_ACCOUNT.name, short: "QNBN" };
  const exact = CLIENTS.find((c) => [c.id, c.short, c.name, plainName(c.name)].some((x) => fold(x) === q));
  if (exact) return exact;
  if (q.length < 3) return null;
  return (
    CLIENTS.find((c) => fold(`${c.name} ${c.short}`).includes(q)) ??
    CLIENTS.find((c) => q.split(" ").every((w) => fold(`${c.name} ${c.short} ${c.sector}`).includes(w))) ??
    // "Ooredoo Qatar", "HMC's new hospital": the client whose name is in the words, the longest first.
    [...CLIENTS].sort((a, b) => fold(b.short).length - fold(a.short).length).find((c) => fold(c.short).length >= 3 && ` ${q} `.includes(` ${fold(c.short)} `)) ??
    null
  );
}

const vendorList = () => {
  try {
    return vendorDirectory.listNow();
  } catch {
    return [];
  }
};
/** A vendor from its ID, name or A2A agent ("VND-GFW", "Gulf FiberWorks", "gulf-fiberworks"), or null. */
export function vendorOf(text) {
  const q = fold(text);
  if (!q) return null;
  const list = vendorList();
  return list.find((v) => [v.id, v.name, v.a2a, v.legalName, v.legal].some((x) => x && fold(x) === q)) ?? (q.length >= 4 ? list.find((v) => fold(v.name).includes(q) || ` ${q} `.includes(` ${fold(v.name)} `)) : null) ?? null;
}
// The kind of vendor a job needs, from its words.
const CATEGORY_WORDS = [
  [/civil|duct|trench|excavat|manhole|chamber|road crossing/i, "Civil works & ducting"],
  [/splic|fibre|fiber|closure|otdr|reseal|joint|tower link|backhaul/i, "Fibre splicing & restoration"],
  [/power|cooling|generator|\bups\b|rectifier|hvac|chiller/i, "Critical facilities (power & cooling)"],
  [/survey|locat|as.?built/i, "Cable locating & surveys"],
  [/traffic/i, "Traffic management"],
  [/drone|aerial/i, "Drone & aerial inspection"],
  [/escort|security|guard/i, "Security escorts"],
  [/material|equipment|optic|sfp|drum/i, "Fibre equipment & materials"],
  [/logistic|spare|warehouse|deliver/i, "Logistics & spares"],
  [/test|certif|acceptance|commission/i, "Testing & certification"],
];
const STANDING = { Preferred: 0, Approved: 1, Onboarding: 2 };
/** The preferred vendor for a job when a step names none: its kind of work from the words, the best standing first. */
export function pickVendor(words) {
  const list = vendorList();
  const categories = CATEGORY_WORDS.filter(([pattern]) => pattern.test(String(words ?? ""))).map(([, category]) => category);
  const wanted = categories.length ? categories : [list[0]?.category].filter(Boolean);
  for (const category of wanted) {
    const pool = list.filter((v) => v.category === category && Object.hasOwn(STANDING, v.status)).sort((a, b) => STANDING[a.status] - STANDING[b.status] || (b.performance?.rating ?? 0) - (a.performance?.rating ?? 0));
    if (pool[0]) return pool[0];
  }
  return null;
}

/** Which table a record's number or ID belongs to (OP-… an opportunity, VWO-… a work order, TT-… a case, ACC-… an account). */
export function tableOfId(id) {
  const s = String(id ?? "").trim().toUpperCase();
  if (/^OP-/.test(s)) return "opportunity";
  if (/^VWO-/.test(s)) return "workorder";
  if (/^(TT|CMP|BD|SR|NI|CS|INC)-/.test(s)) return "case";
  if (/^(ACC|VND)-/.test(s)) return "account";
  return null;
}
const REGARDING_WORDS = { account: "account", client: "account", vendor: "account", customer: "account", case: "case", ticket: "case", complaint: "case", opportunity: "opportunity", deal: "opportunity", workorder: "workorder", "work order": "workorder", job: "workorder" };
/**
 * The record a task or a note is about: { table, id } as given, "case:TT-26-1234", a number (OP-…, VWO-…, TT-…), a QNBN
 * client ID, or a client's or vendor's name (their account). Null for nothing.
 */
export function regardingOf(value) {
  if (!value) return null;
  if (typeof value === "object") {
    const id = line(value.id, 120);
    const given = RECORD_TABLES.includes(value.table) && value.table !== "task" && value.table !== "note" ? value.table : null;
    // A number says its own table ("account" is only the default: {Case} filled in with SR-26-… is that case).
    const table = (given === "account" || !given ? tableOfId(id) : null) ?? given ?? labelTable(id) ?? (id && !GUID.test(id) ? "account" : null);
    return id && table ? { table, id } : null;
  }
  const text = line(value, 160);
  if (!text) return null;
  const m = /^(account|client|vendor|customer|case|ticket|complaint|opportunity|deal|work ?order|job)\s*[:#]\s*(.+)$/i.exec(text);
  if (m) return { table: REGARDING_WORDS[m[1].toLowerCase().replace(/^work ?order$/, "workorder")] ?? "account", id: m[2].trim() };
  return { table: tableOfId(text) ?? labelTable(text) ?? "account", id: text };
}
/** The table a {Label} filled in during the work names ({Opportunity}, {Fibre case}, {Work order}), or null. */
function labelTable(text) {
  const label = /^\{([^{}\n]{1,40})\}$/.exec(String(text ?? "").trim())?.[1];
  if (!label) return null;
  const words = fold(label);
  const word = Object.keys(REGARDING_WORDS).find((w) => new RegExp(`(?:^| )${w}(?: |$)`).test(words));
  return word ? REGARDING_WORDS[word] : null;
}

// ---------------- where each table is written ----------------
// The standard tables (Dynamics 365): entity set, primary key, the column holding the QNBN number (an alternate key).
const STD = {
  opportunity: { set: "opportunities", logical: "opportunity", id: "opportunityid", key: "qnbn_opportunitynumber", text: "name" },
  workorder: { set: WORK_ORDER.set, logical: WORK_ORDER.logical, id: `${WORK_ORDER.logical}id`, key: "qnbn_name", text: "qnbn_title" },
  case: { set: "incidents", logical: "incident", id: "incidentid", key: "qnbn_ticketnumber", text: "title" },
  task: { set: "tasks", logical: "task", id: "activityid", key: null, text: "subject" },
  note: { set: "annotations", logical: "annotation", id: "annotationid", key: null, text: "subject" },
  account: { set: "accounts", logical: "account", id: "accountid", key: "qnbn_clientid", text: "name" },
};

/**
 * Where a table is written in a flavour of environment: { table, logical, set, id, key, env } (env: "sales" for
 * opportunities, else "service"). Dataverse-only mode writes cases to QNBN Case and opportunities to QNBN Opportunity.
 */
export function tableMap(table, flavour = FLAVOUR.dynamics, url = null) {
  const s = STD[table];
  if (!s) return null;
  const env = table === "opportunity" ? "sales" : "service";
  if (flavour !== DV || !["opportunity", "case"].includes(table)) return { table, logical: s.logical, set: s.set, id: s.id, key: s.key, env };
  const logical = entityFor(s.logical, DV);
  return { table, logical, set: setsFor(url)(logical), id: `${logical}id`, key: s.key, env };
}

// Opportunities go to Sales' environment, else Customer Service's while Sales is on (Admin › Integrations › Modules).
const urlFor = (env) => (env === "sales" ? config.dynamics.sales || (moduleState.switched("sales") ? config.dynamics.service : "") : config.dynamics.service);
/** Whether the app writes to Dynamics 365 (it keeps it in sync); without it the records are kept in the app's own store. */
export const connected = (table = "case") => Boolean(urlFor(table === "opportunity" ? "sales" : "service"));
const clients = new Map();
const clientFor = (url) => {
  if (!clients.has(url)) clients.set(url, flavoured(new Dataverse(url)));
  return clients.get(url);
};

/** A record in Dynamics 365, for the people who open it (in Dataverse-only mode, the stand-in table's record). */
function recordLink(url, logical, guid) {
  return url && guid && GUID.test(guid) ? `${url}/main.aspx?pagetype=entityrecord&etn=${linkEntity(url, logical)}&id=${guid}` : null;
}

// A refusal of our own (a record not found, a note with nowhere to go): reported like Dynamics 365's, never retried.
class RecordProblem extends Error {
  constructor(message) {
    super(message);
    this.status = 400;
  }
}

/** A client's account in Dynamics 365: { ref, name, clientId?, vendorId?, guid? }. Names it does not know are looked up there (when it can be read). */
async function accountRef(value, dv = null) {
  const v = line(value, 160);
  if (!v) return null;
  if (GUID.test(v)) return { ref: `/accounts(${v})`, guid: v, name: null };
  const c = clientOf(v);
  if (c) return { ref: `/accounts(qnbn_clientid=${odataString(c.id)})`, name: plainName(c.name), clientId: c.id };
  const vendor = vendorOf(v);
  if (vendor) return { ref: vendorRef(vendor.id), name: vendor.name, vendorId: vendor.id };
  if (!dv) return null;
  for (const filter of [`name eq ${odataString(v)}`, `contains(name,${odataString(v)})`]) {
    let rows;
    try {
      rows = await dv.request("GET", `accounts?$select=accountid,name,qnbn_clientid&$filter=${encodeURIComponent(filter)}&$orderby=name&$top=1`);
    } catch (error) {
      if (offline(error)) throw error;
      return null;
    }
    const row = rows?.value?.[0];
    if (row?.accountid) return { ref: `/accounts(${row.accountid})`, guid: row.accountid, name: row.name ?? v, clientId: row.qnbn_clientid ?? null };
  }
  return null;
}

/**
 * Where a task or a note goes: { bind, ref, text } (bind null: nowhere to link it, the record is named in its words).
 * Notes go on any record; a task goes on an account, a case or an opportunity, and in Dataverse-only mode (QNBN's own
 * tables take no activities) a task about a case, an opportunity or a work order goes on its client's account.
 */
async function regardingRef(reg, activity, { dv = null, flavour = FLAVOUR.dynamics, url = null } = {}) {
  if (!reg) return null;
  const prop = (logical) => (activity === "task" ? `regardingobjectid_${logical}@odata.bind` : `objectid_${logical}@odata.bind`);
  if (reg.table === "account") {
    const a = await accountRef(reg.id, dv);
    return a ? { bind: prop("account"), ref: a.ref, text: `${possessive(a.name ?? reg.id)} account`, account: a } : { bind: null, ref: null, text: reg.id };
  }
  const s = STD[reg.table];
  if (!s || !s.key) return null;
  const keyPart = GUID.test(reg.id) ? reg.id : `${s.key}=${odataString(reg.id)}`;
  const text = `${RECORD_LABEL[reg.table].toLowerCase()} ${reg.id}`;
  const mine = tableMap(reg.table, flavour, url);
  const activities = reg.table !== "workorder" && flavour !== DV;
  if (activity === "note" || activities) return { bind: prop(mine.logical), ref: `/${mine.set}(${keyPart})`, text };
  // A task about a record that takes no activities: on the record's client account (else its vendor's).
  const accountColumns = reg.table === "workorder" ? ["_qnbn_client_value", "_qnbn_vendor_value"] : ["_qnbn_account_value"];
  let row = null;
  if (dv) {
    const filter = GUID.test(reg.id) ? `${mine.id} eq ${reg.id}` : `${s.key} eq ${odataString(reg.id)}`;
    try {
      row = (await dv.request("GET", `${mine.set}?$select=${accountColumns.join(",")}&$filter=${encodeURIComponent(filter)}&$top=1`))?.value?.[0] ?? null;
    } catch (error) {
      if (offline(error)) throw error;
    }
  }
  const account = accountColumns.map((c) => row?.[c]).find(Boolean);
  return { bind: account ? prop("account") : null, ref: account ? `/accounts(${account})` : null, text, named: reg.id };
}

// ---------------- the rows ----------------
const dropEmpty = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && v !== null && v !== ""));
const PRIORITY_WORD = { high: 1, urgent: 1, critical: 1, normal: 2, medium: 2, low: 3 };
const TASK_PRIORITY = { 1: 2, 2: 1, 3: 0 };
/** A case priority: P1-P4 (QNBN's) or High, Normal, Low: { code (1 High, 2 Normal, 3 Low), qnbn (P1-P4 or null) }. */
function priorityOf(value) {
  const s = String(value ?? "").trim();
  const p = /^p([1-4])$/i.exec(s);
  if (p) return { code: PRIORITY_CODE[`P${p[1]}`], qnbn: `P${p[1]}` };
  const code = PRIORITY_WORD[s.toLowerCase()] ?? (Number(s) >= 1 && Number(s) <= 3 ? Number(s) : null);
  return code ? { code, qnbn: null } : null;
}
const WORK_STATUS = [
  [/cancel/i, "Cancelled"],
  [/complet|done|finish|closed/i, "Completed"],
  [/on ?site|arriv/i, "On site"],
  [/en ?route|dispatch|on (?:the|its) way|travel/i, "En route"],
  [/accept|confirm/i, "Accepted"],
  [/request|raised|new/i, "Requested"],
];
const workStatusOf = (value) => WORK_STATUS.find(([pattern]) => pattern.test(String(value ?? "")))?.[1] ?? null;
const won = (value) => /\bwon\b|\bwin\b|closed won|signed/i.test(String(value ?? ""));
const resolved = (value) => /resolv|closed|fixed|done|complet/i.test(String(value ?? ""));
const finished = (value) => /complet|done|closed|finish/i.test(String(value ?? ""));
const caseKindOf = (value) => (/complain/i.test(String(value ?? "")) ? "Complaint" : /ticket|fault|repair|incident|outage/i.test(String(value ?? "")) ? "Trouble ticket" : null);
const byLine = (by) => (by ? `Raised by ${by} for the AI workforce.` : null);

/** What a write sets, in the standard tables' terms: { body, changes (words for the summary), facts }. */
function opportunityRow(f, { create, number, by, now }) {
  const notes = [];
  const changes = [];
  const body = {};
  if (f.name) body.name = line(f.name, 300);
  if (create) body.qnbn_opportunitynumber = number;
  const value = f.value != null ? moneyOf(f.value) : null;
  if (value != null) {
    Object.assign(body, { isrevenuesystemcalculated: false, estimatedvalue: value });
    changes.push(`value ${qar(value)}`);
  } else if (f.value != null) notes.push(`Value: ${f.value}`);
  const probability = f.probability != null ? percentOf(f.probability) : null;
  if (probability != null) {
    body.closeprobability = probability;
    changes.push(`probability ${probability}%`);
  } else if (f.probability != null) notes.push(`Probability: ${f.probability}`);
  const close = f.closeDate != null ? dayOf(f.closeDate, now) : null;
  if (close) {
    body.estimatedclosedate = close;
    changes.push(`expected to close ${dayText(close, now)}`);
  } else if (f.closeDate != null) notes.push(`Expected close: ${f.closeDate}`);
  const stage = f.stage && !won(f.stage) ? line(f.stage, 60) : null;
  if (stage) {
    body.stepname = stage;
    changes.push(`stage ${stage}`);
  }
  if (f.product) body.qnbn_productcode = line(f.product, 20);
  const description = [f.description, ...notes, f.extra, create ? byLine(by) : null].filter(Boolean).join("\n");
  if (description) body.description = para(description, 2000);
  if (!create && f.description) changes.push("description");
  return { body, changes, value, close, win: won(f.status) || won(f.stage) };
}

function caseRow(f, { create, number, by }) {
  const body = {};
  const changes = [];
  if (f.title) body.title = line(f.title, 200);
  const p = f.priority != null ? priorityOf(f.priority) : null;
  if (p) {
    body.prioritycode = p.code;
    if (p.qnbn) body.qnbn_priority = CHOICES.priority[p.qnbn].value;
    changes.push(`priority ${p.qnbn ?? f.priority}`);
  }
  if (create) {
    Object.assign(body, { caseorigincode: 3, qnbn_ticketnumber: number, qnbn_detectedby: "AI workforce" });
    const kind = caseKindOf(f.kind);
    if (kind) body.qnbn_casekind = B2B_CHOICES.caseKind[kind].value;
    if (f.service) body["qnbn_FibreService@odata.bind"] = serviceRef(line(f.service, 40));
  }
  const description = [f.description, f.priority != null && !p ? `Priority: ${f.priority}` : null, f.extra, create ? byLine(by) : null].filter(Boolean).join("\n");
  if (description) body.description = para(description, 2000);
  if (!create && f.description) changes.push("description");
  if (!create && f.title) changes.push("title");
  return { body, changes, close: f.status != null && resolved(f.status) ? line(f.resolution || f.status, 200) : null };
}

function taskRow(f, { create, by, now }) {
  const body = {};
  const changes = [];
  if (f.subject) body.subject = line(f.subject, 200);
  const due = f.due != null ? dayOf(f.due, now) : create ? plusDays(now, 3) : null;
  // Due at 17:00 in Doha.
  if (due) {
    body.scheduledend = `${due}T14:00:00.000Z`;
    if (!create || f.due != null) changes.push(`due ${dayText(due, now)}`);
  }
  const p = f.priority != null ? priorityOf(f.priority) : null;
  if (p) {
    body.prioritycode = TASK_PRIORITY[p.code];
    changes.push(`priority ${String(f.priority)}`);
  } else if (create) body.prioritycode = 1;
  const description = [f.description, f.due != null && !dayOf(f.due, now) ? `Needed: ${f.due}` : null, f.extra, create ? byLine(by) : null].filter(Boolean).join("\n");
  if (description) body.description = para(description, 2000);
  if (!create && f.description) changes.push("description");
  if (f.status != null && finished(f.status)) {
    Object.assign(body, { statecode: 1, statuscode: 5 });
    changes.push("completed");
  }
  return { body, changes, due };
}

function noteRow(f, { create, by }) {
  const text = [f.text, f.extra, create ? byLine(by) : null].filter(Boolean).join("\n");
  const body = dropEmpty({ subject: f.subject ? line(f.subject, 500) : create ? line(f.text, 80) : null, notetext: text ? para(text, 10_000) : null, ...(create ? { isdocument: false } : {}) });
  return { body, changes: [f.subject ? "subject" : null, f.text ? "text" : null].filter(Boolean) };
}

function accountRow(f, { create }) {
  const body = dropEmpty({
    name: f.name ? line(f.name, 160) : null,
    qnbn_clientid: f.clientId ? line(f.clientId, 30).toUpperCase() : null,
    qnbn_sector: f.sector ? line(f.sector, 60) : null,
    qnbn_clienttype: f.type ? line(f.type, 60) : null,
    telephone1: f.phone ? line(f.phone, 50) : null,
    emailaddress1: f.email ? line(f.email, 100) : null,
    websiteurl: f.website ? line(f.website, 200) : null,
    address1_city: f.city ? line(f.city, 80) : null,
    ...(create ? { address1_country: "Qatar" } : {}),
    description: [f.description, f.extra].filter(Boolean).join("\n") || null,
  });
  const words = { name: "name", qnbn_sector: "sector", qnbn_clienttype: "type", telephone1: "phone", emailaddress1: "email", websiteurl: "website", address1_city: "city", description: "description" };
  return { body, changes: Object.keys(body).map((k) => words[k]).filter(Boolean) };
}

function workOrderRow(f) {
  const body = {};
  const changes = [];
  const status = f.status != null ? workStatusOf(f.status) : null;
  if (status) {
    body.qnbn_workorderstatus = VENDOR_CHOICES.workOrderStatus[status].value;
    if (status === "On site") body.qnbn_arrivedon = new Date().toISOString();
    if (status === "Completed") body.qnbn_completedon = new Date().toISOString();
    changes.push(`status ${status}`);
  }
  if (f.title) body.qnbn_title = line(f.title, 200);
  if (f.workType) body.qnbn_worktype = line(f.workType, 120);
  if (f.site) body.qnbn_site = line(f.site, 100);
  if (f.region) body.qnbn_region = line(f.region, 60);
  const cost = f.cost != null ? moneyOf(f.cost) : null;
  if (cost != null) {
    body.qnbn_cost = cost;
    changes.push(`cost ${qar(cost)}`);
  }
  const rating = f.rating != null ? Math.round(Number(String(f.rating).replace(/[^\d.]/g, ""))) : null;
  if (rating >= 1 && rating <= 5) {
    body.qnbn_rating = rating;
    changes.push(`rated ${rating}/5`);
  }
  const notes = [f.notes, f.status != null && !status ? `Status: ${f.status}` : null, f.cost != null && cost == null ? `Cost: ${f.cost}` : null, f.extra].filter(Boolean).join("\n");
  if (notes) {
    body.qnbn_notes = para(notes, 2000);
    changes.push("notes");
  }
  return { body, changes, status, cost };
}

// ---------------- numbers ----------------
let lastSeq = -1;
/** A record number the AI workforce gives now (OP-26-123456, SR-26-123456): from the time, never twice from this app. */
export function newRecordNumber(prefix, now = Date.now()) {
  let seq = Math.floor(now / 100) % 900_000;
  if (seq <= lastSeq && lastSeq - seq < 6_000) seq = (lastSeq + 1) % 900_000;
  lastSeq = seq;
  return `${prefix}-${dohaDay(now).slice(2, 4)}-${100_000 + seq}`;
}

// ---------------- the records kept here (no Dynamics 365 in this copy) ----------------
class LocalRecords {
  #items = [];
  #loaded = null;
  #write = writeQueue(FILE, "dynamics");

  load() {
    this.#loaded ??= readJson(FILE)
      .then((data) => {
        if (Array.isArray(data?.items)) this.#items = [...data.items, ...this.#items].slice(-MAX_LOCAL);
      })
      .catch(() => {});
    return this.#loaded;
  }

  async add(entry) {
    await this.load();
    this.#items.push(entry);
    if (this.#items.length > MAX_LOCAL) this.#items.splice(0, this.#items.length - MAX_LOCAL);
    this.#write(JSON.stringify({ version: 1, items: this.#items }, null, 1)).catch(() => {});
    return entry;
  }

  /** The newest record kept here that an update names: its number, or a match on a field ("name", "title", "subject"). */
  async find(table, { id = null, match = null } = {}) {
    await this.load();
    const created = this.#items.filter((x) => x.table === table && x.op === "create").reverse();
    if (id) return created.find((x) => x.id === id || fold(x.name) === fold(id)) ?? null;
    if (!match?.value) return null;
    const want = fold(match.value);
    const field = ALIAS[table]?.get(keyOf(match.field)) ?? null;
    return created.find((x) => x.id === match.value || fold(x.name) === want || (field && fold(x.fields?.[field]) === want)) ?? null;
  }

  list({ table = null, limit = 50 } = {}) {
    return this.#items
      .filter((x) => !table || x.table === table)
      .slice(-limit)
      .reverse();
  }

  clear() {
    this.#items = [];
    this.#write(JSON.stringify({ version: 1, items: [] })).catch(() => {});
  }
}
const kept = new LocalRecords();

/** The records the AI workforce kept here because Dynamics 365 is not connected in this copy, newest first. */
export async function localRecords(options) {
  await kept.load();
  return kept.list(options);
}
/** Empties the records kept here (tests). */
export const clearLocalRecordsForTests = () => kept.clear();

// ---------------- writing ----------------

/** What a write is about, in plain words, before it reaches Dynamics 365 (QNBN's clients and vendors are known here). */
function describe(op) {
  const f = op.fields;
  const client = f.client ? clientOf(f.client) : null;
  const clientName = client ? plainName(client.name) : f.client ? line(f.client, 80) : null;
  if (op.table === "opportunity") return { ident: f.name ? quoted(f.name) : op.number ?? op.id, name: f.name ?? null, clientName, value: f.value != null ? moneyOf(f.value) : null };
  if (op.table === "case") return { ident: op.number ?? op.id ?? (f.title ? quoted(f.title) : null), name: f.title ?? null, clientName };
  if (op.table === "workorder") return { ident: op.number ?? op.id ?? (f.title ? quoted(f.title) : null), name: f.title ?? null, clientName };
  if (op.table === "task" || op.table === "note") return { ident: f.subject ? quoted(f.subject) : op.id ? op.id : null, name: f.subject ?? (op.table === "note" ? line(f.text, 80) : null), clientName };
  return { ident: f.name ? quoted(f.name) : op.id ? op.id : null, name: f.name ?? null, clientName };
}

/** The sentence a write leaves on the mission: what was done, for whom, and the figures. */
function sentence(op, done = {}) {
  const f = op.fields;
  const { ident, clientName, value } = describe(op);
  const who = done.clientName ?? clientName;
  const label = RECORD_LABEL[op.table];
  if (op.kind === "update") {
    const target = done.id ?? op.id ?? (op.match?.value ? quoted(op.match.value) : ident) ?? "";
    return `${label} ${target} updated${done.changes?.length ? `: ${done.changes.join(", ")}` : ""}`.replace(/\s+updated/, " updated");
  }
  const worth = done.value ?? value;
  if (op.table === "opportunity") return `${label} ${ident} created${who ? ` for ${who}` : ""}${worth != null ? `, ${qar(worth)}` : ""}`;
  if (op.table === "case") return `${label} ${op.number} opened${who ? ` for ${who}` : ""}: ${line(f.title, 120)}`;
  if (op.table === "workorder") return `${label} ${done.id ?? op.number ?? ""} raised for ${done.vendorName ?? "the vendor"}: ${line(f.title || f.workType || "the job", 120)}`.replace(/\s+raised/, " raised");
  if (op.table === "task") return `${label} ${quoted(f.subject)} added${done.on ? ` on ${done.on}` : ""}${done.due ? `, due ${dayText(done.due, op.now)}` : ""}`;
  if (op.table === "note") return `${label} ${ident ?? quoted(f.text)} added${done.on ? ` on ${done.on}` : ""}`;
  return `${label} ${ident} created${f.clientId ? ` (${line(f.clientId, 30).toUpperCase()})` : ""}`;
}
const PENDING = " · waits to sync: Dynamics 365 is reconnecting and it is written as soon as it answers";
const LOCAL = " · kept in the app: Dynamics 365 is not connected";

/** The writes a record needs, in the standard tables' terms (the flavoured client turns them into the stand-ins'). */
async function plan(op, ctx) {
  const f = op.fields;
  const { dv, flavour, url } = ctx;
  const s = STD[op.table];
  const done = { changes: [] };
  const writes = [];
  if (op.kind === "create") {
    if (op.table === "opportunity") {
      const row = opportunityRow(f, { create: true, number: op.number, by: op.by, now: op.now });
      const account = f.client ? await accountRef(f.client, dv) : null;
      if (account) row.body["customerid_account@odata.bind"] = account.ref;
      Object.assign(row.body, await currencyOf(dv));
      writes.push({ method: "POST", path: `${s.set}?$select=${s.id},name`, body: row.body, headers: { Prefer: "return=representation" } });
      Object.assign(done, { value: row.value, clientName: account?.name ?? null, id: op.number });
      if (row.win) writes.push({ method: "WIN", path: "WinOpportunity", body: { Status: 3, OpportunityClose: { subject: `Won: ${line(f.name, 160)}`, actualrevenue: row.value ?? undefined, actualend: dohaDay(op.now) } } });
    } else if (op.table === "case") {
      const row = caseRow(f, { create: true, number: op.number, by: op.by });
      const account = (f.client ? await accountRef(f.client, dv) : null) ?? { ref: `/accounts(qnbn_clientid=${odataString(QNBN_ACCOUNT.id)})`, name: plainName(QNBN_ACCOUNT.name) };
      row.body["customerid_account@odata.bind"] = account.ref;
      row.body.title = line(`${op.number} · ${f.title}`, 200);
      writes.push({ method: "POST", path: `${s.set}?$select=${s.id},title`, body: row.body, headers: { Prefer: "return=representation" } });
      Object.assign(done, { clientName: account.name, id: op.number });
    } else if (op.table === "task" || op.table === "note") {
      const row = op.table === "task" ? taskRow(f, { create: true, by: op.by, now: op.now }) : noteRow(f, { create: true, by: op.by });
      const where = await regardingRef(op.regarding, op.table, ctx);
      if (op.table === "note" && !where?.bind) throw new RecordProblem(`A note goes on a record, and ${where?.text ?? "none was given"} is not one Dynamics 365 has`);
      if (where?.bind) row.body[where.bind] = where.ref;
      // A task that cannot be linked to its own record (it goes on the client's account) names the record in its subject.
      if (where?.named) row.body.subject = line(`${where.named} · ${row.body.subject}`, 200);
      writes.push({ method: "POST", path: `${s.set}?$select=${s.id},${s.text}`, body: row.body, headers: { Prefer: "return=representation" } });
      Object.assign(done, { on: where?.text ?? null, due: row.due ?? null });
    } else if (op.table === "account") {
      const row = accountRow(f, { create: true });
      writes.push({ method: "POST", path: `${s.set}?$select=${s.id},name`, body: row.body, headers: { Prefer: "return=representation" } });
      done.id = row.body.qnbn_clientid ?? null;
    }
    return { writes, done, logical: tableMap(op.table, flavour, url).logical };
  }
  // An update: the record it names, then what changes.
  const target = await targetOf(op, ctx);
  const rows = {
    opportunity: () => opportunityRow(f, { create: false, now: op.now }),
    case: () => caseRow(f, { create: false }),
    task: () => taskRow(f, { create: false, now: op.now }),
    note: () => noteRow(f, { create: false }),
    account: () => accountRow(f, { create: false }),
    workorder: () => workOrderRow(f),
  };
  const row = rows[op.table]();
  if (op.table === "opportunity" && f.client) {
    const account = await accountRef(f.client, dv);
    if (account) {
      row.body["customerid_account@odata.bind"] = account.ref;
      row.changes.push(`client ${account.name}`);
    }
  }
  if (op.table === "opportunity" && row.value != null) Object.assign(row.body, await currencyOf(dv));
  if (Object.keys(row.body).length) writes.push({ method: "PATCH", path: target.path, body: row.body });
  if (op.table === "opportunity" && row.win) {
    if (!target.guid && dv) throw new RecordProblem(`Opportunity ${target.ident} is not in Dynamics 365`);
    writes.push({ method: "POST", path: "WinOpportunity", body: { Status: 3, OpportunityClose: { subject: `Won: ${line(f.name ?? target.ident, 160)}`, ...(row.value != null ? { actualrevenue: row.value } : {}), actualend: dohaDay(op.now), "opportunityid@odata.bind": `/opportunities(${target.guid ?? "…"})` } } });
    row.changes.push("won");
  }
  if (op.table === "case" && row.close) {
    writes.push({ method: "POST", path: "CloseIncident", body: { Status: 5, IncidentResolution: { subject: row.close, actualend: new Date(op.now).toISOString(), "incidentid@odata.bind": `/${target.path}` } } });
    row.changes.push("resolved");
  }
  if (!writes.length) throw new RecordProblem("Nothing to change: give the fields to update");
  return { writes, done: { changes: row.changes, guid: target.guid ?? null, id: target.number ?? null }, logical: tableMap(op.table, flavour, url).logical, target };
}

/** The record an update names: by its GUID, its QNBN number, or a match on a field ("name", "title", "subject"). */
async function targetOf(op, { dv }) {
  const t = op.table;
  const s = STD[t];
  const id = op.id ? line(op.id, 120) : null;
  if (id && GUID.test(id)) return { path: `${s.set}(${id})`, guid: id, ident: id };
  if (t === "account" && id) {
    const a = await accountRef(id, dv);
    if (!a) throw new RecordProblem(`There is no account ${quoted(id)} in Dynamics 365`);
    return { path: a.ref.slice(1), guid: a.guid ?? null, ident: a.name ?? id };
  }
  if (id && s.key && (tableOfId(id) === t || t === "workorder")) {
    const path = `${s.set}(${s.key}=${odataString(id)})`;
    // Winning an opportunity needs its GUID.
    if (t === "opportunity" && dv) {
      const row = await lookup(dv, `${s.set}?$select=${s.id}&$filter=${encodeURIComponent(`${s.key} eq ${odataString(id)}`)}&$top=1`);
      if (!row) throw new RecordProblem(`There is no opportunity ${id} in Dynamics 365`);
      return { path, guid: row[s.id], ident: id, number: id };
    }
    return { path, guid: null, ident: id, number: id };
  }
  const match = op.match ?? (id ? { field: s.text, value: id } : null);
  if (!match?.value) throw new RecordProblem(`Say which ${RECORD_LABEL[t].toLowerCase()} to update: its number, or a field and value to find it by`);
  if (GUID.test(match.value)) return { path: `${s.set}(${match.value})`, guid: match.value, ident: match.value };
  const field = ALIAS[t]?.get(keyOf(match.field));
  const keyField = { opportunity: "number", case: "number", workorder: "number", account: "clientId" }[t];
  if (t === "account") return targetOf({ ...op, id: match.value, match: null }, { dv });
  // A number written as the step's match ("number", or a field the table does not have, holding OP-…, TT-…, VWO-…).
  if (s.key && (field === keyField || (!field && tableOfId(match.value) === t))) {
    if (t === "opportunity") return targetOf({ ...op, id: match.value, match: null }, { dv });
    return { path: `${s.set}(${s.key}=${odataString(match.value)})`, guid: null, ident: match.value, number: match.value };
  }
  if (!dv) return { path: `${s.set}(…)`, guid: null, ident: quoted(match.value) };
  for (const filter of [`${s.text} eq ${odataString(match.value)}`, `contains(${s.text},${odataString(match.value)})`]) {
    const row = await lookup(dv, `${s.set}?$select=${s.id}${s.key ? `,${s.key}` : ""}&$filter=${encodeURIComponent(filter)}&$orderby=createdon desc&$top=1`);
    if (row?.[s.id]) return { path: `${s.set}(${row[s.id]})`, guid: row[s.id], ident: quoted(match.value), number: s.key ? (row[s.key] ?? null) : null };
  }
  throw new RecordProblem(`There is no ${RECORD_LABEL[t].toLowerCase()} ${quoted(match.value)} in Dynamics 365`);
}

async function lookup(dv, path) {
  return (await dv.request("GET", path))?.value?.[0] ?? null;
}

const currencies = new Map();
/** QAR on the row (Dynamics 365 would otherwise take the organisation's base currency), looked up once per environment. */
async function currencyOf(dv) {
  if (!dv) return {};
  if (currencies.has(dv.url)) return currencies.get(dv.url);
  try {
    const row = await lookup(dv, "transactioncurrencies?$select=transactioncurrencyid&$filter=isocurrencycode eq 'QAR'");
    const value = row?.transactioncurrencyid ? { "transactioncurrencyid@odata.bind": `/transactioncurrencies(${row.transactioncurrencyid})` } : {};
    currencies.set(dv.url, value);
    return value;
  } catch (error) {
    if (offline(error)) throw error;
    return {};
  }
}

const envOf = (op) => (op.table === "opportunity" || ((op.table === "task" || op.table === "note") && op.regarding?.table === "opportunity") ? "sales" : "service");

/** Writes a record to Dynamics 365 now (the outbox calls it again for one that waited): throws when it is not written. */
async function writeNow(op) {
  if (op.table === "workorder" && op.kind === "create") throw new RecordProblem("Work orders are raised by the vendor register");
  const url = urlFor(envOf(op));
  if (!url) throw new RecordProblem("Dynamics 365 is not connected");
  const dv = clientFor(url);
  const flavour = (await dv.flavour?.()) === DV ? DV : FLAVOUR.dynamics;
  const { writes, done, logical } = await plan({ ...op, now: op.now ?? Date.now() }, { dv, flavour, url });
  let guid = done.guid ?? null;
  for (const w of writes) {
    let body = w.body;
    // Winning the opportunity just created: its GUID comes from the row.
    if (w.method === "WIN") {
      if (!guid) continue;
      body = { ...body, OpportunityClose: { ...body.OpportunityClose, "opportunityid@odata.bind": `/opportunities(${guid})` } };
    }
    const answer = await dv.request(w.method === "WIN" ? "POST" : w.method, w.path, { body, headers: w.headers });
    if (w.method === "POST" && w.headers?.Prefer && !guid) guid = answer?.[STD[op.table].id] ?? answer?.id ?? null;
  }
  return { ...done, guid, link: op.table === "note" ? null : recordLink(url, logical, guid) };
}

outbox.handle("record", (item) => writeNow(item.record));

/** The result a write returns (never thrown into a mission). */
function result(op, { ok = true, pending = false, local = false, done = {}, error = null, summary = null } = {}) {
  const id = done.id ?? op.number ?? (op.kind === "update" ? (op.id ?? null) : null) ?? done.guid ?? null;
  const text = summary ?? `${sentence(op, done)}${pending ? PENDING : local ? LOCAL : ""}`;
  return { ok, id, table: op.table, pending, local, link: done.link ?? null, summary: text, ...(done.guid ? { guid: done.guid } : {}), ...(error ? { error } : {}) };
}

const reasonOf = (error) =>
  String(error?.message ?? error)
    .replace(/^(?:GET|POST|PATCH|DELETE) [^:]*: HTTP \d+ /, "")
    .slice(0, 220);

/** A write kept here (no Dynamics 365 in this copy): the change is recorded, with what it would have been. */
async function keepLocally(op, done = {}) {
  const { name } = describe(op);
  await kept.add({ id: done.id ?? op.number ?? op.id ?? null, table: op.table, op: op.kind, name, fields: op.fields, regarding: op.regarding ?? null, match: op.match ?? null, by: op.by ?? null, at: new Date(op.now).toISOString() });
  return result(op, { local: true, done });
}

const byOf = (by) => (typeof by === "string" ? line(by, 120) : by?.name ? line(by.name, 120) : null) || null;

/** Checks what a write needs before anything happens: a missing name, title or subject is said in plain words. */
function problemOf(op) {
  const f = op.fields;
  if (!RECORD_TABLES.includes(op.table)) return `Unknown kind of record: ${line(op.table, 30) || "none given"} (opportunity, workorder, case, task, note or account)`;
  if (op.kind === "update") return op.id || op.match?.value ? null : `Say which ${RECORD_LABEL[op.table].toLowerCase()} to update`;
  if (op.table === "opportunity" && !f.name) return "An opportunity needs a name (what QNBN sells)";
  if (op.table === "case" && !f.title) return "A case needs a title";
  if (op.table === "task" && !f.subject) return "A task needs a subject";
  if (op.table === "note" && !f.subject && !f.text) return "A note needs its text";
  if (op.table === "note" && !op.regarding) return "A note goes on a record: say which (a client, a case, an opportunity or a work order)";
  if (op.table === "account" && !f.name) return "An account needs a name";
  if (op.table === "workorder" && !f.title && !f.workType) return "A work order needs a title (the job)";
  return null;
}

/** Raises a vendor work order through the vendor register (Dynamics 365, the outbox, or kept here). */
async function raiseWorkOrder(op) {
  const f = op.fields;
  const vendor = (f.vendor ? vendorOf(f.vendor) : null) ?? (f.vendor ? null : pickVendor(`${f.workType ?? ""} ${f.title ?? ""} ${f.notes ?? ""}`));
  if (!vendor) return result(op, { ok: false, error: "No such vendor", summary: `There is no vendor ${quoted(f.vendor)} in the vendor register: name one of QNBN's vendors or partners` });
  const client = f.client ? clientOf(f.client) : null;
  const cost = f.cost != null ? moneyOf(f.cost) : null;
  const title = line(f.title || `${vendor.name} · ${f.workType || vendor.category}`, 200);
  const notes = [f.notes, f.cost != null && cost == null ? `Cost: ${f.cost}` : null, f.extra, op.by ? byLine(op.by) : null].filter(Boolean).join("\n") || null;
  const r = await vendorDirectory.raiseWorkOrder({ vendorId: vendor.id, title, workType: f.workType ? line(f.workType, 120) : null, region: f.region ? line(f.region, 60) : null, site: f.site ? line(f.site, 100) : null, ticket: f.ticket ? line(f.ticket, 30) : null, order: f.order ? line(f.order, 30) : null, client: client?.id ?? null, missionId: f.mission ? line(f.mission, 40) : null, raisedBy: op.by ?? "AI workforce", cost, notes });
  const done = { id: r.id, vendorName: vendor.name, clientName: client ? plainName(client.name) : null, link: r.url ?? null, guid: r.d365Id ?? null };
  if (r.status === "queued") return result(op, { pending: true, done });
  if (r.status === "preview") {
    await kept.add({ id: r.id, table: "workorder", op: "create", name: title, fields: f, regarding: null, by: op.by ?? null, at: new Date(op.now).toISOString() });
    return result(op, { local: true, done });
  }
  return result(op, { done });
}

/** One write, whatever happens: Dynamics 365 now, the outbox while it is away, or kept here without it. */
async function run(op) {
  const r = await runOnce(op);
  auditWrite(op, r);
  return r;
}

/**
 * A write in the audit log: created or updated in Dynamics 365, or refused, in the words the mission keeps. A work order
 * raised is the vendor register's entry, one that waits to sync the outbox's, and one kept here (no Dynamics 365) is not
 * a write to it.
 */
function auditWrite(op, r) {
  if (r.pending || r.local || (op.table === "workorder" && op.kind === "create")) return;
  const label = (RECORD_LABEL[op.table] ?? "record").toLowerCase();
  const a = /^[aeiou]/.test(label) ? "an" : "a";
  const verb = op.kind === "update" ? "update" : "create";
  auditLog.record({
    category: "integration",
    action: r.ok ? `${verb === "update" ? "Updated" : "Created"} ${a} ${label} in Dynamics 365` : `Could not ${verb} ${a} ${label} in Dynamics 365`,
    outcome: r.ok ? "success" : "failure",
    target: r.id ?? describe(op).ident ?? label,
    detail: [line(r.summary, 400), op.by ? `by ${op.by}` : null].filter(Boolean).join(" · "),
    source: "d365-records",
    correlationId: op.fields?.mission ?? undefined,
    data: { table: op.table, op: op.kind, id: r.id ?? null, guid: r.guid ?? null, link: r.link ?? null },
  });
}

async function runOnce(op) {
  const problem = problemOf(op);
  if (problem) return result(op, { ok: false, error: problem, summary: problem });
  try {
    if (op.table === "workorder" && op.kind === "create") return await raiseWorkOrder(op);
    if (!connected(envOf(op) === "sales" ? "opportunity" : op.table)) {
      // A work order the vendor register keeps here moves on there too.
      const status = op.table === "workorder" ? workStatusOf(op.fields.status) : null;
      if (status && op.kind === "update" && op.id) await vendorDirectory.updateWorkOrder(op.id, { status, notes: op.fields.notes ?? null }).catch(() => null);
      const row = op.kind === "update" ? await kept.find(op.table, { id: op.id, match: op.match }) : null;
      const changes = op.kind === "update" ? planChanges(op) : [];
      return await keepLocally(op, { changes, id: row?.id ?? op.id ?? null, clientName: null });
    }
    try {
      return result(op, { done: await writeNow(op) });
    } catch (error) {
      if (!offline(error)) throw error;
      outbox.hold("record", `${RECORD_LABEL[op.table]} ${describe(op).ident ?? ""} (${op.kind === "create" ? "new" : "change"})`.replace(/\s+\(/, " ("), { record: op });
      return result(op, { pending: true, done: op.kind === "update" ? { changes: planChanges(op) } : {} });
    }
  } catch (error) {
    const reason = error instanceof RecordProblem ? error.message : `Dynamics 365 refused the ${RECORD_LABEL[op.table]?.toLowerCase() ?? "record"}: ${reasonOf(error)}`;
    if (!(error instanceof RecordProblem)) console.warn(`[dynamics] ${op.kind} ${op.table}: ${reasonOf(error)}`);
    return result(op, { ok: false, error: reason, summary: reason });
  }
}

/** What an update changes, in words, without Dynamics 365 (the record kept here, or one waiting to sync). */
function planChanges(op) {
  const f = op.fields;
  const now = op.now;
  const rows = { opportunity: () => opportunityRow(f, { create: false, now }), case: () => caseRow(f, { create: false }), task: () => taskRow(f, { create: false, now }), note: () => noteRow(f, { create: false }), account: () => accountRow(f, { create: false }), workorder: () => workOrderRow(f) };
  const row = rows[op.table]?.() ?? { changes: [] };
  const extra = [];
  if (op.table === "opportunity" && row.win) extra.push("won");
  if (op.table === "case" && row.close) extra.push("resolved");
  if (op.table === "opportunity" && f.client) extra.push(`client ${clientOf(f.client) ? plainName(clientOf(f.client).name) : line(f.client, 60)}`);
  return [...row.changes, ...extra];
}

const PREFIX = { opportunity: "OP", case: "SR" };
const TABLE_ALIAS = { opportunities: "opportunity", deal: "opportunity", deals: "opportunity", workorders: "workorder", job: "workorder", cases: "case", incident: "case", incidents: "case", ticket: "case", tasks: "task", activity: "task", notes: "note", annotation: "note", annotations: "note", accounts: "account", client: "account", clients: "account" };
/** A table as a step may name it ("Work order", "opportunities", "incident"). */
export function tableName(table) {
  const t = String(table ?? "").toLowerCase().replace(/[^a-z]/g, "");
  return TABLE_ALIAS[t] ?? t;
}

/**
 * Creates a record in Dynamics 365: `table` opportunity, workorder, case, task, note or account; `fields` by plain or
 * standard names (a client by its QNBN ID or name, a vendor by its name); `regarding` ({ table, id }, or text such as
 * "case:TT-26-1234") where a task or note goes (else the client's account); `by`, who does it. Never throws.
 */
export async function createRecord({ table, fields = {}, regarding = null, by = null } = {}) {
  const name = tableName(table);
  const f = normalise(name, fields);
  const now = Date.now();
  const reg = regardingOf(regarding ?? f.regarding ?? null) ?? ((name === "task" || name === "note") && f.client ? { table: "account", id: String(f.client) } : null);
  const op = { kind: "create", table: name, fields: f, regarding: reg, by: byOf(by), number: PREFIX[name] ? (f.number ? line(f.number, 30) : newRecordNumber(PREFIX[name], now)) : null, now };
  return run(op);
}

/**
 * Updates a record in Dynamics 365: by `id` (its QNBN number, a client ID or a GUID) or `match` ({ field, value }, e.g.
 * { field: "name", value: "Diverse route for HMC" }), with the `fields` that change. Never throws.
 */
export async function updateRecord({ table, id = null, match = null, fields = {}, by = null } = {}) {
  const name = tableName(table);
  const cleanMatch = match && typeof match === "object" && cleanValue(match.value) != null ? { field: line(match.field, 40) || STD[name]?.text || "name", value: line(match.value, 200) } : null;
  const op = { kind: "update", table: name, id: cleanValue(id) == null ? null : line(id, 120), match: cleanMatch, fields: normalise(name, fields), regarding: null, by: byOf(by), number: null, now: Date.now() };
  return run(op);
}

/** createRecord or updateRecord, as a designed step says (`op`: "create" or "update"). */
export function writeRecord({ op = "create", ...rest } = {}) {
  return op === "update" ? updateRecord(rest) : createRecord(rest);
}

/** A write as a plan or a designed step gives it, ready to be checked or described (its {Labels} count as given). */
function planned({ op = "create", table, fields = {}, regarding = null, id = null, match = null } = {}) {
  const name = tableName(table);
  const f = normalise(name, fields, { keepSlots: true });
  const reg = regardingOf(regarding ?? f.regarding ?? null) ?? ((name === "task" || name === "note") && f.client ? { table: "account", id: String(f.client) } : null);
  return { kind: op === "update" ? "update" : "create", table: name, fields: f, regarding: reg, id: id ? line(id, 120) : null, match: match?.value ? { field: line(match.field, 40) || "name", value: line(match.value, 200) } : null, number: null, now: Date.now() };
}

/** What a planned write still needs, in plain words (a name, a title, a record to update), or null when it can run. */
export function checkRecord(input) {
  return problemOf(planned(input));
}

/**
 * A planned write in a few words, for the plan's check: "the opportunity “Diverse route for HMC” for Hamad Medical
 * Corporation, QAR 186,000", "the case SR-… for Ooredoo", "a task “Weekly update” on Ooredoo's account".
 */
export function describeRecord(input) {
  const op = planned(input);
  const f = op.fields;
  const slot = (v) => (typeof v === "string" && /\{[^{}\n]{1,40}\}/.test(v) ? line(v, 60) : null);
  const client = f.client ? (clientOf(f.client) ? plainName(clientOf(f.client).name) : line(f.client, 60)) : null;
  const money = (v) => (v == null ? null : (slot(v) ?? (moneyOf(v) != null ? qar(moneyOf(v)) : null)));
  const where = op.regarding ? (op.regarding.table === "account" ? `${possessive(clientOf(op.regarding.id) ? plainName(clientOf(op.regarding.id).name) : op.regarding.id)} account` : `${RECORD_LABEL[op.regarding.table]?.toLowerCase() ?? "record"} ${op.regarding.id}`) : null;
  if (op.kind === "update") {
    const target = op.id ?? (op.match ? quoted(op.match.value) : "");
    const changes = Object.entries(f)
      .filter(([k]) => k !== "extra")
      .map(([k, v]) => `${k.replace(/[A-Z]/g, (c) => ` ${c.toLowerCase()}`)} ${line(v, 40)}`)
      .slice(0, 4);
    return `the ${RECORD_LABEL[op.table]?.toLowerCase() ?? "record"} ${target}${changes.length ? ` (${changes.join(", ")})` : ""}`.replace(/\s+\(/, " (");
  }
  if (op.table === "opportunity") return `the opportunity ${quoted(f.name ?? "")}${client ? ` for ${client}` : ""}${money(f.value) ? `, ${money(f.value)}` : ""}`;
  if (op.table === "case") return `a case${client ? ` for ${client}` : ""}: ${line(f.title, 90)}`;
  if (op.table === "workorder") {
    const vendor = f.vendor ? (slot(f.vendor) ?? vendorOf(f.vendor)?.name ?? line(f.vendor, 60)) : pickVendor(`${f.workType ?? ""} ${f.title ?? ""}`)?.name;
    return `a work order for ${vendor ?? "the vendor"}: ${line(f.title || f.workType, 90)}${money(f.cost) ? `, ${money(f.cost)}` : ""}`;
  }
  if (op.table === "task") return `a task ${quoted(f.subject ?? "")}${where ? ` on ${where}` : ""}${f.due ? `, due ${slot(f.due) ?? dayText(dayOf(f.due)) ?? line(f.due, 30)}` : ""}`;
  if (op.table === "note") return `a note ${quoted(f.subject ?? f.text ?? "")}${where ? ` on ${where}` : ""}`;
  return `the account ${quoted(f.name ?? "")}`;
}

/**
 * Whether a person approves the write first: an opportunity worth more than QAR 500,000 or a work order costing more
 * than QAR 150,000. { amount, amountFrom, over, reason } or null. A figure only known during the work ({Quote}) is
 * always approved by a person (amountFrom names the label it is read from).
 */
export function approvalFor({ table: given, op = "create", fields = {} } = {}) {
  const table = tableName(given);
  const over = APPROVAL_OVER_QAR[table];
  if (over == null || op === "delete") return null;
  const field = table === "opportunity" ? "value" : "cost";
  const raw = Object.entries(fields ?? {}).find(([k]) => ALIAS[table]?.get(keyOf(k)) === field)?.[1];
  if (raw == null || raw === "") return null;
  const slot = /^\s*\{([^{}\n]{1,40})\}\s*$/.exec(String(raw));
  const label = table === "opportunity" ? "Opportunities" : "Work orders";
  if (slot) return { amount: null, amountFrom: slot[1].trim(), over, reason: `${label} over ${qar(over)} need a person's approval, and its ${field} is only known during the work` };
  const amount = moneyOf(raw);
  if (amount == null || amount <= over) return null;
  return { amount, amountFrom: null, over, reason: `${label} over ${qar(over)} need a person's approval` };
}

/**
 * What a write would do, without doing it (a plan's check, the Designer's test run): the summary and the request in the
 * environment's terms (Dataverse-only: the stand-in tables). Accounts are found by QNBN ID and QNBN's clients' and
 * vendors' names only; nothing is read or written.
 */
export async function previewRecord({ op = "create", table, fields = {}, regarding = null, id = null, match = null, flavour = FLAVOUR.dynamics, by = null } = {}) {
  const name = tableName(table);
  const f = normalise(name, fields);
  const now = Date.now();
  const record = { kind: op === "update" ? "update" : "create", table: name, fields: f, id: id ? line(id, 120) : null, match: match?.value ? { field: line(match.field, 40) || "name", value: line(match.value, 200) } : null, regarding: regardingOf(regarding ?? f.regarding ?? null) ?? ((name === "task" || name === "note") && f.client ? { table: "account", id: String(f.client) } : null), by: byOf(by), number: PREFIX[name] && op !== "update" ? (f.number ? line(f.number, 30) : "(new number)") : null, now };
  const problem = problemOf(record);
  if (problem) return { ok: false, table: name, summary: problem, request: null };
  const url = urlFor(record.table === "opportunity" ? "sales" : "service") || null;
  if (record.kind === "create" && name === "workorder") {
    const vendor = (f.vendor ? vendorOf(f.vendor) : null) ?? (f.vendor ? null : pickVendor(`${f.workType ?? ""} ${f.title ?? ""}`));
    if (!vendor) return { ok: false, table: name, summary: `There is no vendor ${quoted(f.vendor)} in the vendor register`, request: null };
    const client = f.client ? clientOf(f.client) : null;
    const body = workOrderBody({ id: "(new number)", vendor: vendor.id, client: client?.id ?? null, title: f.title || `${vendor.name} · ${f.workType || vendor.category}`, category: vendor.category, workType: f.workType ?? vendor.category, site: f.site ?? null, region: f.region ?? null, ticket: f.ticket ?? null, order: f.order ?? null, requestedAt: now, status: "Requested", cost: f.cost != null ? moneyOf(f.cost) : (vendor.callOut ?? null), raisedBy: record.by ?? "AI workforce", notes: f.notes ?? null });
    return { ok: true, table: name, summary: sentence(record, { id: "(new number)", vendorName: vendor.name, clientName: client ? plainName(client.name) : null }), request: { env: "service", method: "POST", path: WORK_ORDER.set, body } };
  }
  try {
    const { writes, done } = await plan(record, { dv: null, flavour, url });
    const requests = writes.map((w) => (flavour === DV ? translateRequest(w.method === "WIN" ? "POST" : w.method, w.path, w.body, setsFor(url)) : { method: w.method === "WIN" ? "POST" : w.method, path: w.path, body: w.body })).map(({ method, path: p, body }) => ({ env: envOf(record), method, path: p, body }));
    return { ok: true, table: name, summary: sentence(record, done), request: requests[0] ?? null, requests };
  } catch (error) {
    return { ok: false, table: name, summary: error.message, request: null };
  }
}
