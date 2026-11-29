// The order intake: how a client's new service order enters the platform and runs end to end. The platform never creates
// an order: QNBN's people place it in Dynamics 365, or an operator's BSS sends it through the TM Forum Product Ordering API
// (TMF622, server/tmf.js). The intake watches the Dynamics 365 list new orders come from (a record trigger it arms for the
// process Admin › Processes › New orders chose: server/designer-watch.js), makes each new order one of QNBN's orders (so it
// is on Network planning › Orders and in every view), starts that process for it once (never twice: the orders it took are
// remembered by their number, whichever way they came), follows the run (waiting for approval, approved, rejected,
// completed, or needs a person) and writes where the order stands back to Dynamics 365 when it is connected. An order
// that cannot start is tried again at the next looks, then left for a person with the reason (and the person Admin names
// is emailed). Without Dynamics 365 nothing is read: that intake is paused (the platform's own records are never taken
// for new orders), and the TM Forum API still takes orders.
import { EventEmitter } from "node:events";
import path from "node:path";
import { config } from "./config.js";
import { Dataverse, odataString } from "./dataverse.js";
import { offline } from "./d365-health.js";
import { designer } from "./designer.js";
import { cleanFilters, describeQuery, designerData, fieldOf, OPERATOR_TEXT, OPERATORS, sourcesFor } from "./designer-data.js";
import { designerWatch } from "./designer-watch.js";
import { industry } from "./industry.js";
import { MODULE, MODULES, moduleState } from "./integration-modules.js";
import { orderJourney } from "./noc/order-journey.js";
import { CONTACTS } from "./personas.js";
import { ORDER_NUMBER, qnbn } from "./qnbn.js";
import { CHOICES, ORDER } from "./qnbn-d365-schema.js";
import { CLIENTS, dohaDay, PRODUCTS } from "./qnbn-data.js";
import { fill, settings } from "./settings.js";
import { readJson, writeQueue } from "./store.js";

// ORDER_INTAKE_FILE: a different file for the orders taken and the intake log (the tests use a temporary one).
const FILE = process.env.ORDER_INTAKE_FILE || path.join(import.meta.dirname, "..", "data", "order-intake.json");
/** The intake's watch in server/designer-watch.js. */
export const WATCH = "intake:orders";
/** The edition's ready-made process for a new order (server/industry-telecom.js). */
export const READY_MADE = "New service order (from Dynamics 365)";
const EDITION = "telecom";
const MAX_ORDERS = 500;
const MAX_EVENTS = 300;
const MAX_WRITE_TRIES = 10;
const TICK_MS = 60_000;
const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const F = "@OData.Community.Display.V1.FormattedValue";
const FORMATTED = { Prefer: 'odata.include-annotations="OData.Community.Display.V1.FormattedValue"' };
const VALUELESS = new Set(["is_empty", "not_empty", "passed", "is_true", "is_false"]);
const OPS = [...new Set(Object.values(OPERATORS).flat())];
const PLACEHOLDER = /\{\{\s*([A-Za-z][A-Za-z0-9_.]*)\s*\}\}/g;
const STATUS_PLACEHOLDERS = ["reason", "process", "order"];

/** The parts of an order another Dynamics 365 list must say where it keeps (QNBN's own table needs none). */
export const PARTS = [
  { part: "number", label: "Order number", needed: false },
  { part: "client", label: "Client", needed: true },
  { part: "product", label: "Product", needed: true },
  { part: "aEnd", label: "A-end", needed: true },
  { part: "bEnd", label: "B-end", needed: true },
  { part: "quantity", label: "Quantity", needed: false },
  { part: "title", label: "Title", needed: false },
];
/** What is written back to Dynamics 365 at each step, and the step's name. */
export const STATUS_STEPS = [
  { key: "statusPickedUp", step: "picked_up", label: "Picked up", default: "Picked up by the AI workforce" },
  { key: "statusStarted", step: "started", label: "In progress", default: "In progress: {{process}}" },
  { key: "statusWaiting", step: "waiting_approval", label: "Waiting for approval", default: "Waiting for approval" },
  { key: "statusApproved", step: "approved", label: "Approved", default: "Approved" },
  { key: "statusRejected", step: "rejected", label: "Rejected", default: "Rejected" },
  { key: "statusCompleted", step: "completed", label: "Completed", default: "Completed: accepted and planned" },
  { key: "statusAttention", step: "attention", label: "Needs a person", default: "Needs a person: {{reason}}" },
  { key: "statusFailed", step: "failed", label: "Could not start", default: "Could not start: {{reason}}" },
];
const STATUS_FIELD = Object.fromEntries(STATUS_STEPS.map((s) => [s.step, s.key]));
const STATE_TEXT = { new: "Being picked up", picked_up: "Picked up", started: "In progress", waiting_approval: "Waiting for approval", approved: "Approved", rejected: "Rejected", completed: "Completed", attention: "Needs a person", cancelled: "Cancelled", retrying: "Could not start yet", failed: "Could not start", skipped: "Not taken" };
const EVENT_LABEL = { picked_up: "Order intake: picked up", started: "Order intake: process started", waiting_approval: "Waiting for approval", approved: "Approved", rejected: "Rejected", completed: "Process completed", attention: "Needs a person", cancelled: "Process cancelled", retrying: "Could not start yet", failed: "Could not start: left for a person", skipped: "Not taken", written: "Dynamics 365 not updated", kept: "Status kept in the app" };
const EVENT_TONE = { picked_up: "info", started: "ai", waiting_approval: "warn", approved: "ok", rejected: "bad", completed: "ok", attention: "warn", cancelled: "warn", retrying: "warn", failed: "bad", skipped: "info", written: "warn", kept: "info" };
const ORDER_STATUS = { open: "Open", completed: "Completed", cancelled: "Cancelled" };

const iso = (t = Date.now()) => new Date(t).toISOString();
const clip = (text, max) => String(text ?? "").replace(/\s+/g, " ").trim().slice(0, max);
const lower = (text) => String(text ?? "").trim().toLowerCase();
const fail = (status, message) => Object.assign(new Error(message), { status });
const readUrl = () => config.dynamics.service || process.env.D365_READ_URL?.trim().replace(/\/+$/, "") || "";
/**
 * The Dataverse environments this deployment reaches, each once: for reading, the ones it runs with, the read-only copy
 * (D365_READ_URL) and those of the read-only modules that are on (Admin › Integrations › Dynamics 365 › Modules); for
 * writing, only the ones it runs with: the modules never write.
 */
const dataverseUrls = ({ write = false } = {}) => [...new Set([config.dynamics.service, config.dynamics.sales, config.dynamics.contactCenter, ...(write ? [] : [process.env.D365_READ_URL, ...moduleState.dataverseUrls()])].map((u) => String(u ?? "").trim().replace(/\/+$/, "")).filter(Boolean))];
const originOf = (url) => {
  try {
    return new URL(String(url)).origin.toLowerCase();
  } catch {
    return "";
  }
};
const hostOf = (url) => originOf(url).replace(/^https:\/\//, "") || "its environment";
/** The key an order is remembered by: its number as given, in capitals. */
export const keyOf = (number) =>
  String(number ?? "")
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9._-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);

// ---------- what is configured: Admin › Processes › New orders ----------

/** A Dynamics 365 list new orders can come from: QNBN's service orders, or one an administrator added (Admin › Integrations). */
export function sourceOf(key) {
  const s = sourcesFor(EDITION).find((x) => x.key === key);
  if (!s || s.system !== "Dynamics 365" || !(key === "orders" || s.custom)) return null;
  const saved = s.custom ? designer.dataSource(key) : null;
  return { key, label: s.label, fields: s.fields, custom: Boolean(s.custom), kind: saved?.kind ?? null, url: saved?.url ?? null, set: saved?.set ?? ORDER.set, entity: saved?.entity ?? ORDER.logical };
}

/** Whether this deployment reads (and writes, `write`) the Dynamics 365 environment a list lives in. */
function connectedTo(src, { write = false } = {}) {
  if (!src) return false;
  if (!src.custom) return Boolean(write ? config.dynamics.service : readUrl());
  return dataverseUrls({ write }).some((u) => originOf(u) === src.url);
}

/**
 * The read-only Dynamics 365 module a list belongs to (its table's module, else the one whose own environment it is read
 * from), or null. The modules never write: where an order from one of their lists stands is kept in the app.
 */
function readOnlyModule(src) {
  if (!src?.custom) return null;
  const owner = MODULE[moduleState.sourceModule(designer.dataSource(src.key))];
  if (owner) return owner.role ? null : owner;
  if (connectedTo(src, { write: true })) return null;
  return MODULES.find((m) => m.home === "dataverse" && !m.role && moduleState.on(m.id) && originOf(moduleState.dataverseUrl(m.id)) === src.url) ?? null;
}

/** Why a process can't run for new orders, or null when it can. */
function unfit(s) {
  if (s.industry && s.industry !== EDITION) return `“${s.name}” belongs to another edition`;
  if (s.subject?.type === "guest") return `“${s.name}” is about a guest: choose a process about service orders`;
  if (s.subject?.type === "record" && s.subject.source !== "orders") return `“${s.name}” is about another list (${s.subject.source}): choose a process about service orders`;
  return null;
}

const contactOf = (key) => (key ? (CONTACTS[industry.contactKey(key)] ?? CONTACTS[key] ?? null) : null);
const placeholdersIn = (text) => [...String(text ?? "").matchAll(PLACEHOLDER)].map((m) => m[1]);
const mapped = (v, part) => v.mapping.find((m) => m.part === part)?.field || null;

function problems(v) {
  const errors = [];
  const src = sourceOf(v.source);
  if (!src) errors.push(`The Dynamics 365 list: “${v.source}” is not QNBN's service orders or a Dynamics 365 data source (Admin › Integrations › Data sources)`);
  else {
    if (!v.filters.length && !(src.custom && src.kind === "view")) errors.push("Which of its records are new orders: add at least one condition (a Dynamics 365 view needs none)");
    v.filters.forEach((q, i) => {
      const f = fieldOf(v.source, q.field);
      if (!f) errors.push(`Condition ${i + 1}: ${src.label} has no field “${q.field}”`);
      else if (!OPERATORS[f.type].includes(q.op)) errors.push(`Condition ${i + 1}: “${f.label}” is not checked with “${OPERATOR_TEXT[q.op]}”`);
      else if (!VALUELESS.has(q.op) && !q.value) errors.push(`Condition ${i + 1}: give the value “${f.label}” is compared with`);
    });
    if (src.custom) {
      for (const p of PARTS) {
        const field = mapped(v, p.part);
        if (!field && p.needed) errors.push(`Where the list keeps each part: choose the field that holds the ${p.label.toLowerCase()}`);
        else if (field && !fieldOf(v.source, field)) errors.push(`Where the list keeps each part: ${src.label} has no field “${field}” (${p.label.toLowerCase()})`);
      }
    }
  }
  const parts = v.mapping.map((m) => m.part);
  if (parts.length !== PARTS.length || PARTS.some((p) => !parts.includes(p.part))) errors.push(`Where the list keeps each part: the ${PARTS.length} parts of an order, each once`);
  if (v.process) {
    const s = designer.scenario(v.process);
    if (!s) errors.push(`The process: ${v.process} is not in the Designer`);
    else if (unfit(s)) errors.push(`The process: ${unfit(s)}`);
  }
  if (v.notify && !contactOf(v.notify)) errors.push(`Who is emailed: there is no contact “${v.notify}” (Designer › Contacts)`);
  for (const s of STATUS_STEPS) {
    const unknown = placeholdersIn(v[s.key]).filter((p) => !STATUS_PLACEHOLDERS.includes(p));
    if (unknown.length) errors.push(`${s.label}: {{${unknown[0]}}} is not filled in (it can use {{reason}}, {{process}} and {{order}})`);
  }
  return errors;
}

export const intakeSettings = settings.define({
  id: "process.intake",
  title: "New orders",
  area: "Processes",
  description:
    "How a client's new service order enters the platform and runs end to end. Orders are placed in Dynamics 365 by QNBN's people, or sent by an operator's BSS through the TM Forum Product Ordering API (TMF622): the platform never creates one itself. It picks up each new order, makes it one of QNBN's orders (Network planning › Orders), runs the Designer process chosen here once (feasibility, approvals as that process says, the plan and work orders, the client's confirmation) and writes where the order stands back to Dynamics 365. The order's approvals go to the approvers for New service orders (Access management › Approvers); its price changes and discounts keep their own.",
  editions: [EDITION],
  read: "admin",
  fields: [
    { key: "fromDynamics", label: "Take new orders from Dynamics 365", help: "The list below is read on its schedule and each new order starts the process once. Without a Dynamics 365 connection this waits: the platform's own records are never taken for orders.", type: "toggle", default: true },
    { key: "source", label: "The Dynamics 365 list", help: "QNBN's service orders (orders), or a Dynamics 365 view or table added in Admin › Integrations › Data sources (its key, ds_…).", type: "text", required: true, max: 20, pattern: /^(orders|ds_[a-z0-9_]{1,17})$/, patternHelp: "orders, or a data source's key (ds_…)", default: "orders" },
    {
      key: "filters",
      label: "Which of its records are new orders",
      help: "Every condition holds. The first look after switching this on (or after a change here) only notes the orders already there: the ones placed after that start by themselves, and Network planning › Orders can start the others.",
      type: "list",
      max: 8,
      addLabel: "Add a condition",
      fields: [
        { key: "field", label: "Field", type: "text", required: true, max: 60, default: "stage" },
        { key: "op", label: "Condition", type: "select", options: OPS.map((o) => ({ value: o, label: OPERATOR_TEXT[o] })), default: "equals" },
        { key: "value", label: "Value", type: "text", max: 100, default: "" },
      ],
      default: [
        { field: "stage", op: "equals", value: "Received" },
        { field: "status", op: "equals", value: "Open" },
      ],
    },
    {
      key: "mapping",
      label: "Where another list keeps each part of an order",
      help: "Only for a list from Admin › Integrations: the field holding each part (the order number, the client, the product, the two ends, the quantity and the title). QNBN's service orders need none.",
      type: "list",
      unique: "part",
      min: PARTS.length,
      max: PARTS.length,
      fields: [
        { key: "part", label: "Part of the order", type: "text", locked: true, max: 20, default: PARTS[0].part },
        { key: "field", label: "Field of the list", type: "text", max: 60, pattern: /^([a-z][a-z0-9_]{0,59})?$/, patternHelp: "a field's key", default: "" },
      ],
      default: PARTS.map((p) => ({ part: p.part, field: "" })),
    },
    { key: "fromTmf", label: "Take new orders from the operators' BSS (TM Forum TMF622)", help: "A product order sent to the Product Ordering API becomes one of QNBN's orders and starts the process. Off: the API refuses new orders and says why.", type: "toggle", default: true },
    { key: "process", label: "The process each new order runs", help: "A Designer process about service orders (its ID). Empty: the edition's ready-made “New service order (from Dynamics 365)”.", type: "text", max: 9, pattern: /^(SC-[0-9A-F]{6})?$/, patternHelp: "a process's ID (SC-…), or empty", default: "" },
    { key: "every", label: "Look for new orders every", type: "number", integer: true, min: 5, max: 1440, unit: "minutes", default: 15 },
    { key: "max", label: "Orders started at each look", help: "The others start at the next looks.", type: "number", integer: true, min: 1, max: 25, default: 10 },
    { key: "retries", label: "Tries before an order is left for a person", help: "An order that cannot start (a client or place the platform does not know, the lead agent's working hours) is tried again at the next looks, then left with the reason on Network planning › Orders.", type: "number", integer: true, min: 1, max: 10, default: 3 },
    { key: "notify", label: "Who is emailed when an order is left for a person", help: "A contact's key (Designer › Contacts). Empty: nobody is emailed; the order waits on Network planning › Orders.", type: "text", max: 40, pattern: /^([a-z][a-z0-9_]{1,39})?$/, patternHelp: "a contact's key", default: "c_account_manager" },
    { key: "writeBack", label: "Write where each order stands back to Dynamics 365", help: "On the order's own record in Dynamics 365, at each step below. An empty value writes nothing at that step. A list of a read-only module (Field Service, for example) is never written to: its orders' status is kept in the app.", type: "toggle", default: true },
    { key: "statusColumn", label: "The Dynamics 365 column", help: "Its logical name (qnbn_intakestatus on QNBN's service orders). A whole number is written as a number (a choice's value); {{reason}}, {{process}} and {{order}} are filled in.", type: "text", required: true, max: 64, pattern: /^[a-z_][a-z0-9_]{0,63}$/, patternHelp: "a column's logical name (lower case)", default: "qnbn_intakestatus" },
    ...STATUS_STEPS.map((s) => ({ key: s.key, label: s.label, type: "text", max: 200, default: s.default })),
  ],
  validate: problems,
});

// ---------- an order as the platform keeps it ----------

/** A QNBN client a list names: its account ID, or its name or short name (any case). */
export function clientOf(who) {
  const w = lower(who);
  return w ? (CLIENTS.find((c) => lower(c.id) === w || lower(c.name) === w || lower(c.short) === w) ?? null) : null;
}

/** A QNBN product a list names: its code (P2P-2), its choice value in Dynamics 365 or its name. */
export function productOf(value) {
  const s = String(value ?? "").trim();
  if (!s) return null;
  if (Object.hasOwn(PRODUCTS, s)) return s;
  if (/^\d+$/.test(s)) return Object.values(CHOICES.product).find((o) => o.value === Number(s))?.label ?? null;
  return Object.keys(PRODUCTS).find((k) => lower(k) === lower(s) || lower(PRODUCTS[k].name) === lower(s)) ?? null;
}

/** The order number a record carries (QNBN's table: its order number; another list: the field Admin chose, else its name). */
function numberOf(record, v) {
  if (v.source === "orders" || record.source === "orders") return record.values?.name ?? record.id;
  const field = mapped(v, "number");
  return (field ? record.values?.[field] : null) ?? record.name ?? record.id;
}

/** A QNBN order as a run's record: the service orders list's fields, from the platform's own order. */
export function runRecord(o, entry = null) {
  return {
    source: "orders",
    id: o.id,
    name: `${o.id} · ${o.title}`,
    recipient: `client:${o.client}`,
    link: entry?.link ?? null,
    values: { name: o.id, title: o.title, client: o.clientName ?? o.client, stage: o.stage, status: ORDER_STATUS[o.status] ?? o.status, ordered: o.orderedAt ? String(o.orderedAt).slice(0, 10) : null, committed: o.committedAt ? String(o.committedAt).slice(0, 10) : null, atRisk: Boolean(o.atRisk), mrc: o.mrc ?? null },
  };
}

/** A run's milestones so far: waiting for approval, approved, rejected, and how it ended. */
function progressOf(w) {
  const approvals = (w?.data?.log ?? []).filter((x) => x.type === "approval");
  return {
    waiting: w?.status === "awaiting_approval",
    approved: approvals.some((a) => a.result === "approved"),
    rejected: approvals.some((a) => a.result === "declined"),
    end: w?.status === "completed" ? "completed" : w?.status === "cancelled" ? "cancelled" : ["needs_attention", "failed", "rejected"].includes(w?.status) ? "attention" : null,
    text: clip(w?.statusText, 200),
  };
}

/** A value for a Dynamics 365 column: a whole number for a choice, else text. */
const columnValue = (text) => (/^-?\d{1,10}$/.test(text) ? Number(text) : clip(text, 200));

// ---------- reaching Dynamics 365 (the tests put their own in) ----------

async function fetchQnbnOrder(record) {
  const url = readUrl();
  if (!url) throw fail(503, "Dynamics 365 is not connected");
  const where = GUID.test(record.d365Id ?? "") ? `(${record.d365Id})` : `(qnbn_name=${odataString(record.id)})`;
  return new Dataverse(url).get(`${ORDER.set}${where}?$select=qnbn_name,qnbn_title,qnbn_product,qnbn_aend,qnbn_bend,qnbn_readyforservice,qnbn_orderedon&$expand=qnbn_Account($select=qnbn_clientid,name)`, FORMATTED);
}

async function emailPerson({ contact, entry }) {
  const { mailer } = await import("./mailer.js");
  const first = String(contact.name ?? "").replace(/^(Eng\.|Dr\.)\s+/, "").split(/\s+/)[0] || "there";
  const title = `New order ${entry.key} could not start`;
  return mailer.send({
    agentKey: "frontoffice",
    to: { key: contact.key, name: contact.name, role: contact.role, email: contact.email, realEmail: contact.realEmail },
    kind: "designed",
    subject: title,
    heading: title,
    subheading: `${entry.clientName ?? "A client"} · from ${entry.from}`,
    blocks: [
      { type: "paragraph", text: `Dear ${first},` },
      { type: "paragraph", text: `The platform picked up a new order but could not start its process after ${entry.tries} ${entry.tries === 1 ? "try" : "tries"}, so it waits for a person.` },
      { type: "facts", rows: [["Order", entry.orderId && entry.orderId !== entry.key ? `${entry.key} (${entry.orderId})` : entry.key], ["Client", entry.clientName ?? "–"], ["Came in from", entry.from], ["Why", entry.reason ?? "–"]] },
      { type: "paragraph", text: "Fix what stops it (in Dynamics 365, or in Admin › Processes › New orders), then press Try again on Network planning › Orders." },
    ],
  });
}

const DEFAULT_DEPS = {
  read: (source, filters) => designerData.matches(source, filters, { force: true }),
  recordOf: (source, id) => designerData.record(source, id),
  fetchOrder: fetchQnbnOrder,
  createOrder: (input) => qnbn.createOrder(input),
  order: (id) => qnbn.order(id),
  write: (target, body) => new Dataverse(target.url).patch(target.path, body, { "If-Match": "*" }),
  notify: emailPerson,
  startRun: null,
  missions: null,
};

// ---------- the service ----------

class OrderIntake extends EventEmitter {
  #deps = { ...DEFAULT_DEPS };
  #orders = new Map();
  #events = [];
  #byOrder = new Map();
  #byMission = new Map();
  #working = new Map();
  #writes = new Map();
  #backlog = { at: null, count: 0, rows: [] };
  #loaded = null;
  #started = false;
  #timer = null;
  #ticking = false;
  #emitTimer = null;
  #write = writeQueue(FILE, "order-intake");
  // The ready-made process when it was renamed in the designer (found through the edition's install record).
  #readyMadeId = { at: 0, id: null };

  /**
   * Starts taking orders: `startRun(scenario, record)` starts a run (a mission) and `missions` follows them (get(id),
   * "workflow" events); `tmf` is the TM Forum gateway whose new orders the intake takes. The other dependencies are the
   * real ones unless given (the tests give their own).
   */
  async start({ tmf = null, ...deps } = {}) {
    this.use(deps);
    await this.#load();
    if (this.#started) return;
    this.#started = true;
    designerWatch.attach(WATCH, () => this.#watch());
    orderJourney.useIntake?.((orderId) => this.journeyInfo(orderId));
    tmf?.useIntake?.({ open: () => this.tmfOpen(), placed: (order) => this.fromTmf(order) });
    this.#deps.missions?.on?.("workflow", (w) => this.#follow(w));
    settings.on("change", ({ id }) => id === "process.intake" && this.#changed());
    this.#timer = setInterval(() => this.tick().catch((error) => console.error("[order-intake]", error.message)), TICK_MS);
    this.#timer.unref?.();
  }

  /** Replaces dependencies (only the ones given). */
  use(deps = {}) {
    for (const [k, v] of Object.entries(deps)) if (v !== undefined && Object.hasOwn(DEFAULT_DEPS, k)) this.#deps[k] = v ?? DEFAULT_DEPS[k];
  }

  stop() {
    clearInterval(this.#timer);
    this.#timer = null;
  }

  #load() {
    this.#loaded ??= readJson(FILE).then((data) => {
      if (data?.version !== 1) return;
      for (const e of data.orders ?? []) if (e?.key) this.#orders.set(e.key, e);
      this.#events = [...(data.events ?? []), ...this.#events].slice(0, MAX_EVENTS);
      this.#reindex();
      // Runs that moved on while the app was stopped.
      for (const e of this.#orders.values()) if (e.missionId) this.#follow(this.#deps.missions?.get?.(e.missionId));
    });
    return this.#loaded;
  }

  #reindex() {
    this.#byOrder = new Map([...this.#orders.values()].filter((e) => e.orderId).map((e) => [e.orderId, e]));
    this.#byMission = new Map([...this.#orders.values()].filter((e) => e.missionId).map((e) => [e.missionId, e]));
  }

  #save() {
    return this.#write(JSON.stringify({ version: 1, orders: [...this.#orders.values()], events: this.#events })).catch((error) => console.error("[order-intake] could not save:", error.message));
  }

  /** Every console is told (a little after a burst of changes): the intake strip, and the order journey's board. */
  #changed() {
    clearTimeout(this.#emitTimer);
    this.#emitTimer = setTimeout(() => {
      this.emit("change");
      orderJourney.events?.emit?.("change", { type: "intake" });
    }, 250);
    this.#emitTimer.unref?.();
  }

  // ---- the process, and where each way in stands ----

  #readyMade() {
    const s = designer.scenarios().find((x) => x.industry === EDITION && x.name === READY_MADE);
    if (s) return s;
    // Renamed in the designer: the edition's install record still knows which one it is.
    if (Date.now() - this.#readyMadeId.at > 300_000) {
      let id = null;
      try {
        id = industry.view().packs.find((p) => p.id === EDITION)?.installed?.processes?.[READY_MADE] ?? null;
      } catch {
        id = null;
      }
      this.#readyMadeId = { at: Date.now(), id };
    }
    return this.#readyMadeId.id ? designer.scenario(this.#readyMadeId.id) : null;
  }

  /** The process each new order runs: { scenario, readyMade, problem }. */
  process(v = intakeSettings.get()) {
    if (v.process) {
      const s = designer.scenario(v.process);
      if (!s) return { scenario: null, readyMade: false, problem: `The process chosen for new orders (${v.process}) is no longer in the Designer: choose another in Admin › Processes › New orders` };
      const why = unfit(s);
      return why ? { scenario: null, readyMade: false, problem: `${why} (Admin › Processes › New orders)` } : { scenario: s, readyMade: false, problem: null };
    }
    const s = this.#readyMade();
    if (!s) return { scenario: null, readyMade: true, problem: designer.status.source === "sql" ? `The ready-made process “${READY_MADE}” is not in the Designer: Admin › Industry installs it again, or choose another process in Admin › Processes › New orders` : `The ready-made process “${READY_MADE}” is added to the Designer once it is connected to Azure SQL: until then choose a process in Admin › Processes › New orders` };
    const why = unfit(s);
    return why ? { scenario: null, readyMade: true, problem: why } : { scenario: s, readyMade: true, problem: null };
  }

  /** Where taking orders from Dynamics 365 stands: off, paused (not connected), a problem, or watching. */
  #dynamics(v, proc, src) {
    if (industry.active().id !== EDITION) return { state: "off", text: "New orders come in through the Telecommunications edition" };
    if (!v.fromDynamics) return { state: "off", text: "Switched off: new orders are not read from Dynamics 365 (Admin › Processes › New orders)" };
    if (!src) return { state: "problem", text: `“${v.source}” is no longer one of the Designer's Dynamics 365 lists: choose the list in Admin › Processes › New orders` };
    if (!connectedTo(src)) return { state: "paused", text: src.custom ? `${src.label} lives in ${hostOf(src.url)}, which this deployment is not connected to (Admin › Integrations): new orders from it wait until it is. The TM Forum API still takes orders.` : "Dynamics 365 is not connected (Admin › Integrations): new orders from it wait until it is. The TM Forum API still takes orders." };
    if (!proc.scenario) return { state: "problem", text: proc.problem };
    return { state: "watching", text: describeQuery(v.source, cleanFilters(v.source, v.filters), null, null) };
  }

  /** The intake's watch for server/designer-watch.js, as it is now (null while it is off). */
  #watch() {
    if (industry.active().id !== EDITION) return null;
    const v = intakeSettings.get();
    if (!v.fromDynamics) return null;
    const proc = this.process(v);
    const d = this.#dynamics(v, proc, sourceOf(v.source));
    return {
      name: "New orders",
      label: "Admin › Processes › New orders",
      scenario: proc.scenario,
      record: { source: v.source, filters: cleanFilters(v.source, v.filters), every: v.every, max: v.max },
      liveOnly: true,
      paused: d.state === "watching" ? null : d.text,
      read: (source, filters) => this.#deps.read(source, filters),
      start: (scenario, record) => this.#fromDynamics(scenario, record),
      onLook: (result) => this.#looked(result),
    };
  }

  /** Whether the TM Forum API takes new orders now ({ ok, reason }). */
  tmfOpen() {
    if (industry.active().id !== EDITION || intakeSettings.get().fromTmf) return { ok: true };
    return { ok: false, reason: "New orders through the TM Forum Product Ordering API are switched off in this deployment (Admin › Processes › New orders): place the order with QNBN's service desk." };
  }

  // ---- taking an order ----

  /** A new record of the Dynamics 365 list: the watch's start. Never throws: an order that can't start yet is tried again here. */
  #fromDynamics(scenario, record) {
    const v = intakeSettings.get();
    const key = keyOf(numberOf(record, v));
    if (!key) return { skipped: "The record has no order number" };
    const proc = scenario ? { scenario, problem: null } : this.process(v);
    return this.#take({ key, channel: "d365", from: v.source === "orders" ? "Dynamics 365" : `Dynamics 365 (${sourceOf(v.source)?.label ?? v.source})`, scenario: proc.scenario, problem: proc.problem, record });
  }

  /** An order the TM Forum API just placed (it is already one of QNBN's orders): its process starts. { note, state, missionId }. */
  async fromTmf(order) {
    await this.#load();
    if (industry.active().id !== EDITION || !intakeSettings.get().fromTmf || !order?.id) return null;
    const proc = this.process();
    const out = await this.#take({ key: keyOf(order.id), channel: "tmf", from: order.channel ?? "The operators' BSS (TMF622)", scenario: proc.scenario, problem: proc.problem, order });
    const e = this.#orders.get(keyOf(order.id)) ?? this.#byOrder.get(order.id);
    const note = out?.id ? `Picked up by the AI workforce: “${e?.process}” started (${out.id})` : out?.skipped ? `Taken into QNBN's records. ${out.skipped}` : null;
    return { note, state: e?.state ?? null, missionId: e?.missionId ?? null };
  }

  #take(job) {
    const pending = this.#working.get(job.key);
    if (pending) return pending;
    const p = this.#takeNow(job).finally(() => this.#working.delete(job.key));
    this.#working.set(job.key, p);
    return p;
  }

  async #takeNow({ key, channel, from, scenario, problem = null, record = null, order = null, again = false }) {
    await this.#load();
    const v = intakeSettings.get();
    let e = this.#orders.get(key) ?? this.#byOrder.get(order?.id ?? key) ?? null;
    if (e?.missionId) return { skipped: `Already started (${e.missionId})` };
    if (e?.state === "skipped") return { skipped: e.reason };
    if (e?.state === "failed" && !again) return { skipped: `Left for a person: ${e.reason}` };
    if (!e) {
      // Never twice: an order the platform already has (its own, or taken another way) is not taken again.
      const existing = channel === "d365" ? this.#deps.order(key) : null;
      if (existing) {
        e = this.#entry({ key, channel, from, record });
        Object.assign(e, { state: "skipped", orderId: existing.id, clientName: existing.clientName ?? null, title: existing.title, reason: `Already one of QNBN's orders (${existing.channel ?? "from another channel"}): not started again` });
        this.#remember(e);
        this.#log(e, "skipped", e.reason);
        await this.#save();
        this.#changed();
        return { skipped: e.reason };
      }
      e = this.#entry({ key, channel, from, record });
    }
    this.#remember(e);
    try {
      if (!e.orderId) {
        const o = order ?? (await this.#makeOrder(record, v, from));
        Object.assign(e, { orderId: o.id, title: o.title, client: o.client, clientName: o.clientName ?? clientOf(o.client)?.name ?? o.client, state: "picked_up" });
        this.#byOrder.set(o.id, e);
        this.#log(e, "picked_up", channel === "d365" ? `From ${from}${o.id !== key ? ` · numbered ${o.id} in the platform` : ""}` : `From ${from}`);
        this.#writeBack(e, "picked_up");
      }
      if (!scenario) throw new Error(problem ?? "No process is chosen for new orders (Admin › Processes › New orders)");
      if (!this.#deps.startRun) throw new Error("The platform is still starting: tried again in a moment");
      const o = this.#deps.order(e.orderId);
      if (!o) throw new Error(`${e.orderId} is no longer in QNBN's records`);
      if (o.status !== "open") {
        Object.assign(e, { state: "skipped", reason: `${o.id} is already ${o.status}: nothing to start` });
        this.#log(e, "skipped", e.reason);
        return { skipped: e.reason };
      }
      const run = await this.#deps.startRun(scenario, runRecord(o, e));
      Object.assign(e, { missionId: run.id, scenarioId: scenario.id, process: scenario.name, state: "started", reason: null, retryAt: null, startedAt: iso() });
      this.#byMission.set(run.id, e);
      this.#log(e, "started", `“${scenario.name}” started (${run.id})`, { missionId: run.id });
      this.#writeBack(e, "started");
      this.#follow(this.#deps.missions?.get?.(run.id) ?? run);
      return run;
    } catch (error) {
      const reason = clip(error.message, 200);
      e.tries = (e.tries ?? 0) + 1;
      e.reason = reason;
      if (e.tries >= v.retries) {
        Object.assign(e, { state: "failed", retryAt: null });
        this.#log(e, "failed", `${reason} (after ${e.tries} ${e.tries === 1 ? "try" : "tries"})`);
        this.#writeBack(e, "failed", { reason });
        this.#tell(e);
        return { skipped: `Could not start: ${reason} (left for a person)`, failed: true };
      }
      Object.assign(e, { state: "retrying", retryAt: iso(Date.now() + v.every * 60_000) });
      this.#log(e, "retrying", `${reason} · tried again in ${v.every} minutes`);
      return { skipped: `Could not start yet: ${reason} (tried again)`, failed: true };
    } finally {
      e.updatedAt = iso();
      await this.#save();
      this.#changed();
    }
  }

  #entry({ key, channel, from, record = null }) {
    const now = iso();
    return { key, channel, from, source: record?.source ?? null, recordId: record?.id ?? null, d365Id: record?.d365Id ?? null, link: record?.link ?? null, orderId: null, title: record?.values?.title ?? record?.name ?? null, client: null, clientName: record?.values?.client ?? null, state: "new", reason: null, tries: 0, retryAt: null, missionId: null, scenarioId: null, process: null, milestones: {}, lastStatus: null, writeBack: null, told: null, at: now, updatedAt: now };
  }

  /** Keeps an order taken (the latest last), forgetting the oldest beyond the limit. */
  #remember(e) {
    this.#orders.delete(e.key);
    this.#orders.set(e.key, e);
    while (this.#orders.size > MAX_ORDERS) {
      const oldest = this.#orders.values().next().value;
      this.#orders.delete(oldest.key);
      this.#byOrder.delete(oldest.orderId);
      this.#byMission.delete(oldest.missionId);
    }
  }

  #log(e, kind, text, extra = {}) {
    const at = iso();
    e.milestones ??= {};
    e.milestones[kind] ??= at;
    this.#events = [{ at, key: e.key, orderId: e.orderId ?? null, channel: e.channel, kind, text: clip(text, 300), ...extra }, ...this.#events].slice(0, MAX_EVENTS);
    this.emit("milestone", this.#events[0], e);
  }

  /** A record of the Dynamics 365 list made one of QNBN's orders (its number kept when it is QNBN's own form). */
  async #makeOrder(record, v, from) {
    const src = sourceOf(v.source);
    let input;
    if (!src?.custom) {
      const r = await this.#deps.fetchOrder(record);
      input = {
        number: String(r.qnbn_name ?? record.values?.name ?? record.id).trim(),
        client: r.qnbn_Account?.qnbn_clientid ?? (String(record.recipient ?? "").startsWith("client:") ? record.recipient.slice(7) : null) ?? r.qnbn_Account?.name ?? record.values?.client,
        product: r[`qnbn_product${F}`] ?? r.qnbn_product,
        from: r.qnbn_aend,
        to: r.qnbn_bend,
        connections: 1,
        title: r.qnbn_title ?? record.values?.title ?? "",
        orderedAt: r.qnbn_orderedon ?? null,
        // A switch that is off by default says nothing: the route decides unless the record says the building is ready.
        rfsBuilding: r.qnbn_readyforservice === true ? true : null,
      };
      // The platform writes its orders to this table under their number: another form would make the order twice there.
      if (!ORDER_NUMBER.test(keyOf(input.number))) throw new Error(`Order number “${clip(input.number, 30)}” is not in QNBN's form (SO-yy-nnnn): give the order a QNBN order number in Dynamics 365`);
    } else {
      const value = (part) => {
        const field = mapped(v, part);
        const x = field ? record.values?.[field] : null;
        return x === null || x === undefined || x === "" ? null : x;
      };
      const quantity = Math.round(Number(value("quantity")));
      input = { number: String(numberOf(record, v)).trim(), client: value("client"), product: value("product"), from: value("aEnd"), to: value("bEnd"), connections: Number.isFinite(quantity) && quantity > 0 ? Math.min(48, quantity) : 1, title: value("title") ?? record.name ?? "", orderedAt: null, rfsBuilding: null };
    }
    const client = clientOf(input.client);
    if (!client) throw new Error(input.client ? `“${clip(input.client, 80)}” is not one of QNBN's clients in the platform` : "The order names no client");
    const product = productOf(input.product);
    if (!product) throw new Error(input.product ? `“${clip(input.product, 40)}” is not one of QNBN's products (${Object.keys(PRODUCTS).join(", ")})` : "The order names no product");
    if (!input.from || !input.to) throw new Error("The order does not say where the fibre runs from and to (its A-end and B-end)");
    return this.#deps.createOrder({ id: ORDER_NUMBER.test(keyOf(input.number)) ? keyOf(input.number) : null, externalId: clip(input.number, 60), orderedAt: input.orderedAt, client: client.id, product, from: String(input.from), to: String(input.to), connections: input.connections, title: clip(input.title, 200), rfsBuilding: input.rfsBuilding, by: "Order intake", channel: from });
  }

  /** What a look at the list found: the orders it only noted (there before it watched) wait for a person to start them. */
  #looked(result) {
    const v = intakeSettings.get();
    const rows = result.rows.filter((r) => result.seen?.has(r.id) && !this.#orders.has(keyOf(numberOf(r, v))));
    this.#backlog = { at: iso(), count: rows.length, rows: rows.slice(0, 50).map((r) => ({ id: r.id, name: r.name })) };
    this.#changed();
  }

  // ---- following the runs ----

  /** A run moved on: its milestones are logged once each, and written back to Dynamics 365. */
  #follow(w) {
    const e = w?.id ? this.#byMission.get(w.id) : null;
    if (!e) return;
    const p = progressOf(w);
    let moved = false;
    if (p.waiting && e.lastStatus !== "awaiting_approval") {
      this.#log(e, "waiting_approval", p.text || "Waiting for a person's approval", { missionId: w.id });
      this.#writeBack(e, "waiting_approval");
      moved = true;
    }
    for (const kind of ["approved", "rejected"]) {
      if (!p[kind] || e.milestones?.[kind]) continue;
      this.#log(e, kind, kind === "approved" ? "The approval was given" : "The approval was refused", { missionId: w.id });
      this.#writeBack(e, kind);
      moved = true;
    }
    if (p.end && !e.milestones?.[p.end]) {
      this.#log(e, p.end, p.text || STATE_TEXT[p.end], { missionId: w.id });
      // A refused approval is what happened to the order: how the run ends after it does not overwrite it.
      if (!p.rejected) this.#writeBack(e, p.end === "cancelled" ? "attention" : p.end, { reason: p.end === "cancelled" ? "the run was cancelled" : p.text });
      moved = true;
    }
    const state = p.rejected ? "rejected" : (p.end ?? (p.waiting ? "waiting_approval" : p.approved ? "approved" : "started"));
    if (state !== e.state || w.status !== e.lastStatus) moved = true;
    Object.assign(e, { state, lastStatus: w.status, reason: state === "attention" ? p.text || e.reason : state === "started" ? null : e.reason });
    if (moved) {
      e.updatedAt = iso();
      this.#save();
      this.#changed();
    }
  }

  // ---- writing back to Dynamics 365 ----

  /**
   * Where an order's own record is in Dynamics 365, for writing: { ok, url, path }, { ok: false, reason }, or { ok: false,
   * kept: true, reason } for a read-only module's list (its status stays in the app).
   */
  #target(e) {
    if (e.channel === "tmf") {
      // The platform keeps its orders in QNBN's table in Dynamics 365 (server/qnbn-dynamics.js) under their number.
      if (!config.dynamics.service) return { ok: false, reason: "QNBN's orders are not kept in Dynamics 365 here" };
      return { ok: true, url: config.dynamics.service, path: `${ORDER.set}(qnbn_name=${odataString(e.orderId ?? e.key)})` };
    }
    const src = sourceOf(e.source ?? "orders");
    if (!src) return { ok: false, reason: `The list ${e.source} is no longer one of the Designer's` };
    const module = readOnlyModule(src);
    if (module) return { ok: false, kept: true, reason: `Status kept in the app: ${module.name} is read only` };
    if (!connectedTo(src, { write: true })) return { ok: false, reason: readUrl() && !src.custom ? "This deployment reads Dynamics 365 without writing to it" : "Dynamics 365 is not connected" };
    const url = src.custom ? dataverseUrls({ write: true }).find((u) => originOf(u) === src.url) : config.dynamics.service;
    if (GUID.test(e.d365Id ?? "")) return { ok: true, url, path: `${src.set}(${e.d365Id})` };
    if (!src.custom) return { ok: true, url, path: `${ORDER.set}(qnbn_name=${odataString(e.key)})` };
    return { ok: false, reason: "The record's Dynamics 365 ID is not known" };
  }

  /** Writes a step's value on the order's record in Dynamics 365, after the ones before it (never holding up the caller). */
  #writeBack(e, step, { reason = null } = {}) {
    const v = intakeSettings.get();
    const template = v.writeBack ? v[STATUS_FIELD[step]] : "";
    if (!template) return;
    const value = columnValue(fill(template, { reason: clip(reason ?? e.reason ?? "", 120), process: e.process ?? "", order: e.orderId ?? e.key }).trim());
    if (value === "") return;
    e.writeBack = { step, column: v.statusColumn, value, at: iso(), ok: null, error: null, pending: true, tries: 0 };
    this.#flush(e);
  }

  #flush(e) {
    const chain = (this.#writes.get(e.key) ?? Promise.resolve()).then(() => this.#writeNow(e)).catch((error) => console.error("[order-intake] write-back:", error.message));
    this.#writes.set(e.key, chain);
    chain.finally(() => this.#writes.get(e.key) === chain && this.#writes.delete(e.key));
  }

  async #writeNow(e) {
    const wb = e.writeBack;
    if (!wb?.pending) return;
    const target = this.#target(e);
    wb.tries += 1;
    if (target.kept) {
      // Said once for each order: nothing of it is written to a read-only module.
      Object.assign(wb, { ok: null, pending: false, error: null, kept: true });
      if (!e.keptInApp) this.#log(e, "kept", target.reason);
      e.keptInApp = true;
    } else if (!target.ok) Object.assign(wb, { ok: false, pending: false, error: target.reason });
    else {
      try {
        await this.#deps.write(target, { [wb.column]: wb.value });
        Object.assign(wb, { ok: true, pending: false, error: null, at: iso() });
      } catch (error) {
        // Dynamics 365 does not answer, or the record is not there yet (the platform's sync writes it): tried again.
        const again = (offline(error) || [404, 412].includes(error.status)) && wb.tries < MAX_WRITE_TRIES;
        Object.assign(wb, { ok: false, pending: again, error: clip(error.message, 200) });
        if (!again) this.#log(e, "written", `“${wb.value}” could not be written to ${wb.column}: ${wb.error}`);
      }
    }
    await this.#save();
    this.#changed();
  }

  /** The write-backs still under way (the tests wait for them). */
  settled() {
    return Promise.all([...this.#writes.values()]);
  }

  /** The person Admin names is emailed about an order left for them. */
  #tell(e) {
    const contact = contactOf(intakeSettings.get().notify);
    if (!contact) return;
    Promise.resolve()
      .then(() => this.#deps.notify({ contact, entry: { ...e } }))
      .then(
        (mail) => (e.told = { at: iso(), to: contact.name, ok: !["failed"].includes(mail?.status), status: mail?.status ?? null }),
        (error) => (e.told = { at: iso(), to: contact.name, ok: false, status: clip(error.message, 120) }),
      )
      .then(() => this.#save());
  }

  // ---- the minute's work: write-backs and starts tried again, runs followed ----

  async tick() {
    if (this.#ticking) return;
    this.#ticking = true;
    try {
      await this.#load();
      for (const e of this.#orders.values()) if (e.writeBack?.pending && !this.#writes.has(e.key)) this.#flush(e);
      for (const e of this.#orders.values()) if (e.missionId && !["completed", "cancelled", "rejected"].includes(e.lastStatus)) this.#follow(this.#deps.missions?.get?.(e.missionId));
      await this.#retryDue();
    } finally {
      this.#ticking = false;
    }
  }

  async #retryDue() {
    if (industry.active().id !== EDITION) return;
    const now = Date.now();
    const due = [...this.#orders.values()].filter((e) => e.state === "retrying" && Date.parse(e.retryAt ?? 0) <= now);
    if (!due.length) return;
    const v = intakeSettings.get();
    const proc = this.process(v);
    let rows = null;
    for (const e of due) {
      if (e.channel === "tmf") {
        const order = e.orderId ? this.#deps.order(e.orderId) : null;
        await this.#take({ key: e.key, channel: "tmf", from: e.from, scenario: proc.scenario, problem: proc.problem, order });
        continue;
      }
      // A Dynamics 365 order is read again, and only while it still is a new order of the list (it may have been cancelled).
      const src = sourceOf(e.source ?? v.source);
      if (!v.fromDynamics || !src || !connectedTo(src)) continue;
      if (rows === null) {
        const result = await this.#deps.read(v.source, cleanFilters(v.source, v.filters)).catch(() => null);
        rows = result && result.live && !result.fallback ? result.rows : undefined;
      }
      if (rows === undefined) continue;
      const record = e.source === v.source ? rows.find((r) => r.id === e.recordId) : null;
      if (!record && !e.orderId) {
        Object.assign(e, { state: "skipped", reason: "No longer a new order in Dynamics 365 (it no longer matches the list's conditions)", retryAt: null, updatedAt: iso() });
        this.#log(e, "skipped", e.reason);
        await this.#save();
        this.#changed();
        continue;
      }
      await this.#take({ key: e.key, channel: "d365", from: e.from, scenario: proc.scenario, problem: proc.problem, record: record ?? { id: e.recordId, source: e.source, d365Id: e.d365Id, link: e.link, values: {} } });
    }
  }

  // ---- what people do on Network planning › Orders ----

  /** Looks at the Dynamics 365 list now. */
  async lookNow() {
    if (industry.active().id !== EDITION) throw fail(409, "New orders come in through the Telecommunications edition");
    if (!intakeSettings.get().fromDynamics) throw fail(409, "Taking new orders from Dynamics 365 is switched off (Admin › Processes › New orders)");
    const out = await designerWatch.look(WATCH, { manual: true });
    return { ...out, intake: this.view() };
  }

  /** Tries an order that could not start once more, now. */
  async retry(key) {
    await this.#load();
    const e = this.#orders.get(keyOf(key));
    if (!e) throw fail(404, `No order ${clip(key, 48)} was taken`);
    if (!["failed", "retrying"].includes(e.state)) throw fail(409, `${e.key} is ${STATE_TEXT[e.state]?.toLowerCase() ?? e.state}: nothing to try again`);
    const v = intakeSettings.get();
    const proc = this.process(v);
    let record = null;
    if (e.channel === "d365" && !e.orderId) {
      const src = sourceOf(e.source ?? v.source);
      if (!src || !connectedTo(src)) throw fail(503, "Dynamics 365 is not connected: try again when it is");
      record = await this.#deps.recordOf(e.source ?? v.source, e.recordId);
      if (!record) throw fail(404, `${e.key} is no longer in Dynamics 365`);
    }
    // One more try: if it fails again, it is left for a person again.
    e.tries = Math.max(0, v.retries - 1);
    await this.#take({ key: e.key, channel: e.channel, from: e.from, scenario: proc.scenario, problem: proc.problem, record, order: e.orderId ? this.#deps.order(e.orderId) : null, again: true });
    return this.orderView(this.#orders.get(e.key));
  }

  /** Starts the new orders that were already in the list when it began watching (only noted then), up to the max. */
  async startWaiting() {
    if (industry.active().id !== EDITION) throw fail(409, "New orders come in through the Telecommunications edition");
    const v = intakeSettings.get();
    const proc = this.process(v);
    const d = this.#dynamics(v, proc, sourceOf(v.source));
    if (d.state !== "watching") throw fail(409, d.text);
    const result = await this.#deps.read(v.source, cleanFilters(v.source, v.filters));
    if (result.fallback || !result.live) throw fail(503, result.note ?? "Dynamics 365 could not be read: nothing started");
    const rows = result.rows.filter((r) => !this.#orders.has(keyOf(numberOf(r, v))));
    const started = [];
    for (const r of rows) {
      if (started.filter((x) => x.missionId).length >= v.max) break;
      const out = await this.#fromDynamics(proc.scenario, r);
      started.push({ record: r.name, missionId: out?.id ?? null, note: out?.skipped ?? null });
    }
    this.#looked({ ...result, seen: new Set(result.rows.map((r) => r.id)) });
    return { started, left: Math.max(0, rows.length - started.length), intake: this.view() };
  }

  // ---- views ----

  orderView(e) {
    if (!e) return null;
    return { key: e.key, orderId: e.orderId, title: e.title, clientName: e.clientName, channel: e.channel, from: e.from, state: e.state, stateText: STATE_TEXT[e.state] ?? e.state, reason: e.reason, tries: e.tries, retryAt: e.retryAt, missionId: e.missionId, process: e.process, link: e.link, at: e.at, updatedAt: e.updatedAt, writeBack: e.writeBack ? { step: e.writeBack.step, value: e.writeBack.value, ok: e.writeBack.ok, pending: e.writeBack.pending, error: e.writeBack.error, kept: Boolean(e.writeBack.kept) } : null, told: e.told ?? null };
  }

  /** The order journey's view of an order that came in through the intake (server/noc/order-journey.js). */
  journeyInfo(orderId) {
    const e = this.#byOrder.get(orderId);
    if (!e) return null;
    const events = this.#events
      .filter((x) => x.key === e.key && EVENT_LABEL[x.kind])
      .slice(0, 12)
      .reverse()
      .map((x) => ({ at: x.at, label: x.kind === "picked_up" ? `Order intake: picked up from ${e.from}` : x.kind === "started" ? `Order intake: ${e.process ?? "the process"} started` : EVENT_LABEL[x.kind], detail: x.text, tone: EVENT_TONE[x.kind] ?? "info" }));
    return { channel: e.channel, from: e.from, reference: e.key !== e.orderId ? e.key : null, link: e.link, state: e.state, stateText: STATE_TEXT[e.state] ?? e.state, reason: e.reason, missionId: e.missionId, process: e.process, events };
  }

  /** Where the intake stands: each way in, the process, today's orders, the ones that could not start, the latest. */
  view() {
    const telecom = industry.active().id === EDITION;
    const v = intakeSettings.get();
    const proc = telecom ? this.process(v) : { scenario: null, readyMade: !v.process, problem: null };
    const src = sourceOf(v.source);
    const d = this.#dynamics(v, proc, src);
    const watch = telecom && v.fromDynamics ? designerWatch.statusOf(WATCH) : null;
    const today = dohaDay(Date.now());
    const todays = this.#events.filter((x) => dohaDay(Date.parse(x.at)) === today);
    const count = (kind) => todays.filter((x) => x.kind === kind).length;
    const entries = [...this.#orders.values()].reverse();
    const lastTmf = this.#events.find((x) => x.channel === "tmf" && x.kind === "picked_up")?.at ?? null;
    const writable = src && connectedTo(src, { write: true });
    const keptBy = v.writeBack ? readOnlyModule(src) : null;
    return {
      edition: industry.active().id,
      on: telecom,
      process: proc.scenario ? { id: proc.scenario.id, name: proc.scenario.name, readyMade: proc.readyMade, lead: proc.scenario.leadAgent } : null,
      problem: proc.problem,
      channels: [
        { key: "d365", label: "Dynamics 365", on: v.fromDynamics, state: d.state, text: d.text, source: src ? { key: src.key, label: src.label, custom: src.custom } : { key: v.source, label: v.source, custom: true }, every: v.every, max: v.max, lastAt: watch?.lastAt ?? null, nextAt: d.state === "watching" ? (watch?.nextAt ?? null) : null, watching: Boolean(watch?.watching), lastMatched: watch?.lastMatched ?? null, error: d.state === "watching" ? (watch?.error ?? null) : null, waiting: d.state === "watching" ? this.#backlog.count : 0 },
        { key: "tmf", label: "Operators' BSS · TM Forum TMF622", on: v.fromTmf, state: !telecom ? "off" : v.fromTmf ? (proc.scenario ? "open" : "problem") : "off", text: !telecom ? "New orders come in through the Telecommunications edition" : !v.fromTmf ? "Switched off: the Product Ordering API refuses new orders and says why" : proc.scenario ? "The Product Ordering API takes new orders: each one starts the process" : `The Product Ordering API takes new orders, but none can start: ${proc.problem}`, lastAt: lastTmf },
      ],
      today: { pickedUp: count("picked_up"), started: count("started"), waitingApproval: count("waiting_approval"), approved: count("approved"), rejected: count("rejected"), completed: count("completed"), failed: count("failed"), attention: count("attention") },
      failures: entries.filter((e) => ["failed", "retrying"].includes(e.state)).slice(0, 8).map((e) => this.orderView(e)),
      recent: entries.filter((e) => e.state !== "skipped").slice(0, 8).map((e) => this.orderView(e)),
      skipped: entries.filter((e) => e.state === "skipped").slice(0, 5).map((e) => this.orderView(e)),
      writeBack: { on: v.writeBack, column: v.statusColumn, connected: Boolean(writable && !keptBy), kept: Boolean(keptBy), text: !v.writeBack ? "Off: where orders stand is not written to Dynamics 365" : keptBy ? `Status kept in the app: ${keptBy.name} is read only` : writable ? `Written to ${v.statusColumn} on each order's record` : readUrl() && src && !src.custom ? "This deployment reads Dynamics 365 without writing to it: nothing is written back" : "Written back once Dynamics 365 is connected" },
      at: iso(),
    };
  }

  /** What Admin › Processes › New orders offers: the lists, the processes about service orders, and the people to email. */
  options() {
    const sources = sourcesFor(EDITION)
      .filter((s) => s.system === "Dynamics 365" && (s.key === "orders" || s.custom))
      .map((s) => {
        const src = sourceOf(s.key);
        return { key: s.key, label: s.label, describe: s.describe, custom: Boolean(s.custom), kind: src?.kind ?? null, connected: connectedTo(src), fields: s.fields };
      });
    const readyMade = this.#readyMade();
    const processes = designer
      .scenarios()
      .filter((s) => !unfit(s))
      .map((s) => ({ id: s.id, name: s.name, description: s.description ?? "", trigger: s.trigger?.type ?? "manual", about: s.subject?.type === "record" ? "orders" : "none", readyMade: s.id === readyMade?.id }))
      .sort((a, b) => b.readyMade - a.readyMade || (a.about === "orders" ? 0 : 1) - (b.about === "orders" ? 0 : 1) || a.name.localeCompare(b.name));
    const contacts = Object.values(CONTACTS)
      .filter((c) => c?.key && c.name && (c.email || c.realEmail))
      .map((c) => ({ key: c.key, name: c.name, role: c.role ?? "", organisation: c.organisation ?? "" }))
      .sort((a, b) => a.name.localeCompare(b.name));
    return { sources, processes, readyMade: { name: READY_MADE, id: readyMade?.id ?? null }, contacts, parts: PARTS, statuses: STATUS_STEPS.map(({ key, label }) => ({ key, label })), operators: OPERATOR_TEXT };
  }
}

export const orderIntake = new OrderIntake();
