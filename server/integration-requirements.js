// What the app needs in a customer's Dynamics 365 and Microsoft Fabric, read from the code: the tables, columns, keys and
// lookups each edition reads and writes in Dataverse, and the KQL tables and functions it streams to and queries. These
// are the definitions the setup scripts use (scripts/d365-setup.js and scripts/qnbn-d365.js for Dataverse,
// scripts/fabric-setup.js and scripts/qnbn-fabric.js for Fabric), so Admin › Integrations checks and prepares an
// environment as they would, and the request to the customer's administrators lists exactly these.
import { config } from "./config.js";
import { CASE_BOOKING, CATEGORIES, DEPARTMENTS, SUBJECT_ROOT } from "./crm-ops.js";
import { DV_KEYS, DV_LOOKUPS, DV_TABLES, keyFor, lookupFor, OPPORTUNITY as DV_OPPORTUNITY, PRICE_ITEM, PRICE_LIST, PRODUCT } from "./dataverse-only.js";
import { historyShiftCommand, HOTEL_UTC_OFFSET_H, TABLES, TIMELINE } from "./fabric-schema.js";
import { NETWORK_TABLES, NETWORK_TIMELINE, SHARED_TABLES } from "./fabric-telecom.js";
import { BOOKING_COLUMNS, BOOKINGS } from "./guestbooking.js";
import { B2B_KEYS, B2B_LOOKUPS, B2B_TABLES, CASE_COLUMNS_B2B } from "./qnbn-d365-commercial.js";
import { ACCOUNT_360_COLUMNS, CONTACT_360_COLUMNS, INDUSTRY_OPTIONS } from "./qnbn-d365-crm.js";
import { INVENTORY_KEYS, INVENTORY_LOOKUPS, INVENTORY_TABLES } from "./qnbn-d365-inventory.js";
import { ACCOUNT_COLUMNS, CASE_COLUMNS, CONTACT_COLUMNS, FIBRE, KEYS, LOOKUPS, OPPORTUNITY_COLUMNS, ORDER, PUBLISHER, SOLUTION } from "./qnbn-d365-schema.js";
import { VENDOR_COLUMNS, VENDOR_KEY, WORK_ORDER, WORK_ORDER_KEY, WORK_ORDER_LOOKUPS } from "./qnbn-d365-vendors.js";
import { dohaMidnight, QNBN_ANCHOR } from "./qnbn-data.js";
import { editionOf } from "./vendors.js";

export const ROLE_LABEL = { service: "Customer Service", sales: "Sales", contactCenter: "Contact Center" };

// ---------- Dynamics 365: every edition but Telecommunications works on the hotel's columns (scripts/d365-setup.js) ----------
const text = (schema, label, maxLength, description) => ({ kind: "String", schema, label, maxLength, description });
const memo = (schema, label, maxLength, description) => ({ kind: "Memo", schema, label, maxLength, description });
const date = (schema, label) => ({ kind: "Date", schema, label });

export const HOTEL_PUBLISHER = { uniquename: "althuraya", friendlyname: "Al Thuraya Grand Hotel", customizationprefix: "thur", customizationoptionvalueprefix: 72180, description: "Al Thuraya Grand Hotel & Resorts" };
export const HOTEL_SOLUTION = { uniquename: "AlThurayaConcierge", friendlyname: "Al Thuraya AI Concierge", version: "1.0.0.0", description: "Hotel guest columns, AI mission cases, views and queues used by the Al Thuraya AI concierge app" };
const GUEST_ID = text("thur_GuestId", "Hotel guest ID", 20, "The guest's ID in the Al Thuraya AI concierge app (kept in sync by the app)");
export const HOTEL_CONTACT_COLUMNS = [
  GUEST_ID,
  text("thur_LoyaltyTier", "Thuraya Rewards tier", 20),
  text("thur_LoyaltyNumber", "Thuraya Rewards number", 20),
  text("thur_BookingRef", "Booking reference", 20),
  text("thur_RoomType", "Room type", 100),
  text("thur_RoomNumber", "Room", 10),
  date("thur_Arrival", "Arrival"),
  date("thur_Departure", "Departure"),
  text("thur_StayStatus", "Stay status", 30),
  text("thur_Nationality", "Nationality", 60),
  text("thur_Language", "Preferred language", 30),
  memo("thur_Preferences", "Guest preferences", 2000),
  memo("thur_ConciergeNotes", "Notes for the AI concierge", 2000, "What the hotel team wants the AI concierge to know about this guest: the app reads it within a minute"),
];
const MISSION_ID = text("thur_MissionId", "AI mission ID", 40, "The mission or hand-off in the Al Thuraya AI concierge app that this case follows");
const RESERVATION_ID = text("thur_ReservationId", "AI reservation ID", 40, "The booking the Al Thuraya AI concierge made");
const CONVERSATION_ID = text("thur_ConversationId", "AI conversation ID", 40, "The Al Thuraya AI concierge conversation this activity records");
// Alternate keys: [table, column, key name, label] (the scripts name a key after its column).
const HOTEL_KEYS = {
  guest: ["contact", "thur_guestid", "thur_GuestIdKey", GUEST_ID.label],
  mission: ["incident", "thur_missionid", "thur_MissionIdKey", MISSION_ID.label],
  reservation: ["opportunity", "thur_reservationid", "thur_ReservationIdKey", RESERVATION_ID.label],
};
const MISSIONS_QUEUE = { name: "Al Thuraya AI missions", description: "Cases for the missions the Al Thuraya AI agents run (guest requests, room issues, IoT alerts). They resolve themselves when the mission completes." };
const RELATIONS_QUEUE = { name: "Al Thuraya Guest Relations", description: "Guests the Al Thuraya AI concierge handed to a person: call them back, then resolve the case and the AI concierge sees it." };
const DEPARTMENT_QUEUES = Object.values(DEPARTMENTS).map((d) => ({ name: d.queue, description: `${d.name}: ${d.description} The Al Thuraya AI agents route their mission cases here.` }));
/** The security role the app gives its own identity on the tables it adds (the scripts' name, so both meet the same role). */
export const APP_ROLE = "Al Thuraya AI concierge (app)";

// The GuestBooking table was the hotel team's own (publisher prefix cr9ef, solution Cr353be): an environment without it gets
// the same table under a publisher with that prefix, so every column keeps the name the app writes.
const BOOKING_PUBLISHER = { uniquename: "guestbookings", friendlyname: "Guest bookings", customizationprefix: "cr9ef", customizationoptionvalueprefix: 36266, description: "The hotel's guest bookings, kept in sync by the AI Workforce" };
const BOOKING_SOLUTION = { uniquename: BOOKINGS.solution, friendlyname: "Guest bookings", version: "1.0.0.0", description: "The GuestBooking table the AI Workforce keeps in sync" };
export const BOOKING_TABLE = { schema: "cr9ef_GuestBooking", logical: BOOKINGS.entity, set: BOOKINGS.set, display: "Guest Booking", plural: "Guest Bookings", description: "One row per hotel booking: the guest, the stay, its value and what the AI concierge did for it", primary: { schema: "cr9ef_Name", kind: "String", label: "Booking", maxLength: 200 }, columns: BOOKING_COLUMNS };

// ---------- Dynamics 365: the Telecommunications edition's (scripts/qnbn-d365.js and scripts/qnbn-dataverse.js) ----------
const QNBN_TABLES = [FIBRE, ORDER, ...B2B_TABLES, WORK_ORDER, ...INVENTORY_TABLES];
const OPPORTUNITY_KEY = ["opportunity", "qnbn_opportunitynumber", "qnbn_OpportunityNumberKey", "QNBN opportunity"];

// The standard tables the plans add to, and the Dynamics 365 app that brings the ones a plain Dataverse environment lacks.
const STANDARD = { account: ["Account"], contact: ["Contact"], incident: ["Case", "Dynamics 365 Customer Service"], opportunity: ["Opportunity", "Dynamics 365 Sales"], phonecall: ["Phone Call"], task: ["Task"] };
// The other standard tables each edition reads or writes (the request to the administrator lists them too).
const USES = {
  hospitality: { annotation: "Note", email: "Email", appointment: "Appointment", queue: "Queue", queueitem: "Queue Item", subject: "Subject", incidentresolution: "Case Resolution", quote: "Quote", transactioncurrency: "Currency", systemuser: "User", team: "Team" },
  telecom: { phonecall: "Phone Call", task: "Task", annotation: "Note", email: "Email", appointment: "Appointment", opportunity: "Opportunity", entitlement: "Entitlement", product: "Product", pricelevel: "Price List", connection: "Connection", quote: "Quote", transactioncurrency: "Currency", systemuser: "User" },
};
const ADDED_TABLES = [BOOKING_TABLE, ...QNBN_TABLES, ...DV_TABLES];
/** A table's name as people know it (Case for incident). */
export const tableLabel = (logical) => STANDARD[logical]?.[0] ?? ADDED_TABLES.find((t) => t.logical === logical)?.display ?? logical;

// A plan is the list of what one environment needs, in the order it is prepared:
//   solution (publisher and solution) · standard (a table Dynamics 365 has: never created by the app) · table (one the app
//   adds) · columns · options (choices on a standard choice column) · lookup ([schema, referenced, referencing, label,
//   relationship]) · key ([table, column, key name, label]) · queues · subjects · currency · role (the app's own rights).
const part = {
  solution: (publisher, solution) => ({ id: `solution:${solution.uniquename.toLowerCase()}`, type: "solution", publisher, solution }),
  standard: (logical) => ({ id: `standard:${logical}`, type: "standard", logical, label: STANDARD[logical][0], app: STANDARD[logical][1] ?? null }),
  table: (table, solution) => ({ id: `table:${table.logical}`, type: "table", table, solution }),
  columns: (entity, columns, solution) => ({ id: `columns:${entity}`, type: "columns", entity, label: tableLabel(entity), columns, solution }),
  options: (entity, attribute, label, options, solution) => ({ id: `options:${entity}.${attribute}`, type: "options", entity, attribute, label, options, solution }),
  lookup: (lookup, solution) => ({ id: `lookup:${lookup[2]}.${lookup[0].toLowerCase()}`, type: "lookup", lookup, solution }),
  key: (key, solution) => ({ id: `key:${key[0]}.${key[1]}`, type: "key", key, solution }),
  queues: (queues) => ({ id: "queues", type: "queues", queues }),
  subjects: () => ({ id: "subjects", type: "subjects", root: SUBJECT_ROOT, titles: [...new Set(Object.values(CATEGORIES))] }),
  currency: () => ({ id: "currency", type: "currency", code: "QAR", name: "Qatari Riyal", rate: 3.64 }),
  role: (tables, extra = []) => ({ id: "role", type: "role", name: APP_ROLE, tables, extra }),
};
const ORDER_OF = ["solution", "standard", "table", "columns", "options", "lookup", "key", "queues", "subjects", "currency", "role"];

// Vendors and partners are accounts with QNBN's vendor columns in both editions, and their jobs Vendor Work Orders.
function vendorParts() {
  const q = SOLUTION.uniquename;
  return [part.solution(PUBLISHER, SOLUTION), part.standard("account"), part.columns("account", VENDOR_COLUMNS, q), part.key(VENDOR_KEY, q), part.table(WORK_ORDER, q), part.columns(WORK_ORDER.logical, WORK_ORDER.columns, q), ...WORK_ORDER_LOOKUPS.map((l) => part.lookup(l, q)), part.key(WORK_ORDER_KEY, q)];
}

function hotelParts(role) {
  const thur = HOTEL_SOLUTION.uniquename;
  const guests = [part.solution(HOTEL_PUBLISHER, HOTEL_SOLUTION), part.standard("contact"), part.columns("contact", HOTEL_CONTACT_COLUMNS, thur), part.key(HOTEL_KEYS.guest, thur)];
  const activities = [part.standard("phonecall"), part.standard("task"), part.columns("phonecall", [CONVERSATION_ID], thur), part.columns("task", [CONVERSATION_ID], thur)];
  if (role === "service") {
    return [
      ...guests,
      part.standard("incident"),
      part.columns("incident", [MISSION_ID], thur),
      part.key(HOTEL_KEYS.mission, thur),
      ...activities,
      part.solution(BOOKING_PUBLISHER, BOOKING_SOLUTION),
      part.table(BOOKING_TABLE, BOOKINGS.solution),
      part.columns(BOOKINGS.entity, BOOKING_COLUMNS, BOOKINGS.solution),
      part.lookup([BOOKINGS.contact, "contact", BOOKINGS.entity, "Guest (contact)", "cr9ef_contact_cr9ef_guestbooking"], BOOKINGS.solution),
      part.key([BOOKINGS.entity, BOOKINGS.key, "cr9ef_BookingRefKey", "Booking reference"], BOOKINGS.solution),
      part.lookup([CASE_BOOKING, BOOKINGS.entity, "incident", "Guest booking", `thur_${BOOKINGS.entity}_incident`], thur),
      ...vendorParts(),
      part.queues([MISSIONS_QUEUE, RELATIONS_QUEUE, ...DEPARTMENT_QUEUES]),
      part.subjects(),
      part.currency(),
      part.role([BOOKINGS.entity, WORK_ORDER.logical], ["prvAppendToContact"]),
    ];
  }
  if (role === "sales") return [...guests, part.standard("opportunity"), part.columns("opportunity", [RESERVATION_ID], thur), part.key(HOTEL_KEYS.reservation, thur), ...activities, part.currency()];
  return [...guests, part.standard("incident"), part.columns("incident", [MISSION_ID], thur), part.key(HOTEL_KEYS.mission, thur), part.queues([RELATIONS_QUEUE])];
}

/** `has`: whether the environment has cases and opportunities; one without them (Dataverse only) gets QNBN's stand-ins. */
function qnbnParts(role, has) {
  const q = SOLUTION.uniquename;
  const tables = (list) => list.flatMap((t) => [part.table(t, q), part.columns(t.logical, t.columns, q)]);
  const base = [part.solution(PUBLISHER, SOLUTION), part.currency(), part.standard("account"), part.standard("contact"), part.options("account", "industrycode", "Industry", INDUSTRY_OPTIONS, q)];
  const people = [part.columns("account", [...ACCOUNT_COLUMNS, ...ACCOUNT_360_COLUMNS, ...(role === "service" ? VENDOR_COLUMNS : [])], q), part.columns("contact", [...CONTACT_COLUMNS, ...CONTACT_360_COLUMNS], q)];
  if (role === "service") {
    const only = has.incident === false;
    const list = only ? [...QNBN_TABLES, ...DV_TABLES] : QNBN_TABLES;
    const lookups = [...(only ? LOOKUPS.map(lookupFor) : LOOKUPS), ...B2B_LOOKUPS, ...WORK_ORDER_LOOKUPS, ...INVENTORY_LOOKUPS, ...(only ? DV_LOOKUPS : [])];
    const keys = [...(only ? KEYS.map(keyFor) : KEYS), ...B2B_KEYS, VENDOR_KEY, WORK_ORDER_KEY, ...INVENTORY_KEYS, ...(only ? DV_KEYS : [])];
    return [...base, ...(only ? [] : [part.standard("incident"), part.columns("incident", [...CASE_COLUMNS, ...CASE_COLUMNS_B2B], q)]), ...tables(list), ...people, ...lookups.map((l) => part.lookup(l, q)), ...keys.map((k) => part.key(k, q)), part.role(list.map((t) => t.logical))];
  }
  if (role === "sales") {
    if (has.opportunity === false) {
      const list = [DV_OPPORTUNITY, PRODUCT, PRICE_LIST, PRICE_ITEM];
      const here = new Set(["account", ...list.map((t) => t.logical)]);
      const lookups = DV_LOOKUPS.filter(([, referenced, referencing]) => here.has(referenced) && here.has(referencing));
      return [...base, ...tables(list), ...people, ...lookups.map((l) => part.lookup(l, q)), ...[KEYS[2], KEYS[3], ...DV_KEYS.filter(([entity]) => here.has(entity))].map((k) => part.key(k, q)), part.role(list.map((t) => t.logical))];
    }
    return [...base, part.standard("opportunity"), ...people, part.columns("opportunity", OPPORTUNITY_COLUMNS, q), ...[KEYS[2], KEYS[3], OPPORTUNITY_KEY].map((k) => part.key(k, q))];
  }
  return [];
}

/** One environment serving several roles needs all of theirs, each once (columns, queues and the role's tables merged). */
function merge(parts) {
  const byId = new Map();
  for (const p of parts) {
    const had = byId.get(p.id);
    if (!had) {
      byId.set(p.id, { ...p });
      continue;
    }
    if (p.type === "columns") had.columns = [...had.columns, ...p.columns.filter((c) => !had.columns.some((x) => x.schema.toLowerCase() === c.schema.toLowerCase()))];
    if (p.type === "queues") had.queues = [...had.queues, ...p.queues.filter((x) => !had.queues.some((y) => y.name === x.name))];
    if (p.type === "role") Object.assign(had, { tables: [...new Set([...had.tables, ...p.tables])], extra: [...new Set([...had.extra, ...p.extra])] });
  }
  return [...byId.values()].map((p, i) => [p, i]).sort((a, b) => ORDER_OF.indexOf(a[0].type) - ORDER_OF.indexOf(b[0].type) || a[1] - b[1]).map(([p]) => p);
}

/**
 * What an environment serving `roles` (service, sales, contactCenter) needs for an edition. `has`: whether it has the
 * case and opportunity tables, when known (a Telecommunications environment without them gets QNBN's own tables instead).
 */
export function dataversePlan({ edition, roles, has = {} }) {
  const telecom = editionOf(edition) === "telecom";
  const parts = roles.flatMap((role) => (telecom ? qnbnParts(role, has) : hotelParts(role)));
  const dataverseOnly = telecom && ((roles.includes("service") && has.incident === false) || (roles.includes("sales") && has.opportunity === false));
  return { edition: telecom ? "telecom" : "hospitality", roles, flavour: dataverseOnly ? "dataverse" : "dynamics365", components: merge(parts) };
}

/** Every table a plan for these roles may look for, both flavours (the first read tells which flavour it is). */
export function candidateTables({ edition, roles }) {
  const names = new Set(["incident", "opportunity"]);
  for (const has of [{}, { incident: false, opportunity: false }]) {
    for (const c of dataversePlan({ edition, roles, has }).components) {
      if (c.type === "standard") names.add(c.logical);
      if (c.type === "table") names.add(c.table.logical);
      if (c.type === "columns" || c.type === "options") names.add(c.entity);
      if (c.type === "lookup") names.add(c.lookup[1]).add(c.lookup[2]);
    }
  }
  return [...names];
}

// ---------- Microsoft Fabric (scripts/fabric-setup.js and scripts/qnbn-fabric.js) ----------
const kqlString = (value) => `"${String(value).replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
/** The command that creates a table or adds the columns it lacks (never drops or changes one). */
export const tableCommand = (t) => `.create-merge table ${t.name} (${t.columns.map(([column, type]) => `${column}:${type}`).join(", ")}) with (docstring=${kqlString(t.doc)}, folder=${kqlString(t.folder)})`;
// The platform's shared reports call the hotel's names: in NetworkOps they read the same rows.
const ALIASES = { HotelDayStart: "NetDayStart", HotelMissions: "NetMissions", HotelMissionEvents: "NetMissionEvents", HotelConversations: "NetConversations", HotelMessages: "NetMessages", HotelDecisions: "NetDecisions", HotelValue: "NetValue", HotelAiUsage: "NetAiUsage", HotelIntegration: "NetIntegration" };
const shifted = (t) => t.columns.filter(([, type]) => type === "datetime").map(([column]) => `${column} = ${column} + shift`).join(", ");

function telecomFabric() {
  const anchorUtc = new Date(dohaMidnight(QNBN_ANCHOR)).toISOString();
  const timeline = Object.entries(NETWORK_TIMELINE).map(([fn, name]) => {
    const t = NETWORK_TABLES[name];
    // Calendar records (invoices, payments, agreements, reviews) keep their real dates: the history as it is, then the live rows.
    const body = t.fixed ? `{ union (${name} | where Source == "history"), (${name} | where Source == "live" and ${t.time} >= datetime(${anchorUtc})) }` : `{ let shift = HistoryShift(); let today = NetDayStart(); union (${name} | where Source == "history" | extend ${shifted(t)}), (${name} | where Source == "live" and ${t.time} >= today) }`;
    return { name: fn, table: name, uses: t.fixed ? [] : ["HistoryShift", "NetDayStart"], command: `.create-or-alter function with (folder="Timeline", docstring=${kqlString(`${t.doc}: the history up to yesterday, then today's live rows`)}) ${fn}() ${body}` };
  });
  return {
    tables: Object.entries(NETWORK_TABLES).map(([name, t]) => ({ name, doc: t.doc, columns: t.columns, folder: SHARED_TABLES.includes(name) ? "Platform" : "Network" })),
    functions: [
      { name: "NetDayStart", command: `.create-or-alter function with (folder="Timeline", docstring="Start of today in Doha (UTC+3), in UTC") NetDayStart() { startofday(now() + 3h) - 3h }` },
      { name: "HistoryShift", uses: ["NetDayStart"], command: `.create-or-alter function with (folder="Timeline", docstring="How far the 90-day history moves forward so it always ends yesterday (generated for the Doha day ${QNBN_ANCHOR})") HistoryShift() { NetDayStart() - datetime(${anchorUtc}) }` },
      ...timeline,
      ...Object.entries(ALIASES).map(([alias, to]) => ({ name: alias, uses: [to], command: `.create-or-alter function with (folder="Compatibility", docstring="The platform's shared name for ${to}() (the same rows)") ${alias}() { ${to}() }` })),
    ],
  };
}

function hotelFabric() {
  const h = HOTEL_UTC_OFFSET_H;
  // A database without history starts it today; one that has it keeps its own (HistoryShift is only made when missing).
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: config.hotel.timeZone }).format(new Date());
  const timeline = Object.entries(TIMELINE).map(([fn, name]) => {
    const t = TABLES[name];
    const todayStart = t.time === "Date" ? `startofday(now() + ${h}h)` : "HotelDayStart()";
    const body = `{ let shift = HistoryShift(); let today = ${todayStart}; union (${name} | where Source == "history" | extend ${shifted(t)}), (${name} | where Source == "live" and ${t.time} >= today) }`;
    return { name: fn, table: name, uses: ["HistoryShift", ...(t.time === "Date" ? [] : ["HotelDayStart"])], command: `.create-or-alter function with (folder="Timeline", docstring=${kqlString(`${t.doc}: the history up to yesterday, then today's live rows`)}) ${fn}() ${body}` };
  });
  return {
    tables: Object.entries(TABLES).map(([name, t]) => ({ name, doc: t.doc, columns: t.columns, folder: "Hotel" })),
    functions: [{ name: "HotelDayStart", command: `.create-or-alter function with (folder="Timeline", docstring="Start of today in hotel time (Doha, UTC+${h}), in UTC") HotelDayStart() { startofday(now() + ${h}h) - ${h}h }` }, { name: "HistoryShift", uses: ["HotelDayStart"], command: historyShiftCommand(today) }, ...timeline],
  };
}

/** What a KQL database needs: "database" (the app's operational data) or "databaseTelecom" (the Telecommunications edition's). */
export function fabricPlan(target) {
  return { target, label: target === "databaseTelecom" ? "the Telecommunications edition's network data" : "the app's operational data", streaming: true, ...(target === "databaseTelecom" ? telecomFabric() : hotelFabric()) };
}

// ---------- the requests to the customer's administrators ----------
const sentence = (list) => (list.length <= 1 ? list.join("") : `${list.slice(0, -1).join(", ")} and ${list.at(-1)}`);
const appOf = (identity) => identity.clientId ?? "<the app's client ID: Admin › Integrations shows it once the app runs in Azure>";
const tenantOf = (identity) => identity.tenantId ?? "<our tenant ID>";

/**
 * The request to the Dynamics 365 (Power Platform) administrator: a dedicated non-production environment for the app.
 * `more`: lines added after section 4 (the read-only modules that are on, server/integration-modules.js).
 */
export function dynamicsRequest({ identity, editionName, organisation, plan, more = [] }) {
  const standard = plan.components.filter((c) => c.type === "standard");
  const columnsOn = (logical) => plan.components.find((c) => c.type === "columns" && c.entity === logical)?.columns.length ?? 0;
  const added = plan.components.filter((c) => c.type === "table");
  const apps = [...new Set(standard.map((c) => c.app).filter(Boolean))];
  const uses = Object.entries(USES[plan.edition]).filter(([logical]) => !standard.some((c) => c.logical === logical));
  const withColumns = (c) => (columnsOn(c.logical) ? `, ${columnsOn(c.logical)} column${columnsOn(c.logical) === 1 ? "" : "s"} added` : "");
  const lines = [
    "Hello,",
    "",
    `We are connecting ${organisation}'s AI Workforce to Dynamics 365. So that it never works on production data, please prepare a dedicated non-production environment for it.`,
    "",
    "1. The environment",
    "- A new Sandbox environment, or a copy of production without its data (Copy › Customizations and schemas only). Never the production environment itself.",
    `- In our tenant (${tenantOf(identity)}), in the same region as our other Dynamics 365 environments.`,
    `- With ${sentence(apps.length ? apps : ["the Dynamics 365 apps"])} installed, English (1033) as its base language or enabled, and the Qatari riyal (QAR) among its currencies (the app can add it).`,
    "",
    "2. An application user for the app",
    "- Power Platform admin center › Environments › the new environment › Settings › Users + permissions › Application users › New app user.",
    `- App (client) ID ${appOf(identity)} in tenant ${tenantOf(identity)}: the app's managed identity. It signs in with Microsoft Entra ID, so no secret or password is needed.`,
    `- Business unit: the root one. Security role: System Administrator, in this environment only (the app creates its own tables there, from Admin › Integrations). Once it is set up, System Customizer and the role the app makes for its own tables (“${APP_ROLE}”) are enough.`,
    "",
    `3. What the app uses there (${editionName} edition)`,
    `- Standard tables it reads and writes: ${sentence([...standard.map((c) => `${c.label} (${c.logical}${withColumns(c)})`), ...uses.map(([logical, label]) => `${label} (${logical})`)])}.`,
    `- Tables the app adds: ${sentence(added.map((c) => `${c.table.display} (${c.table.logical}, ${c.table.columns.length + 1} columns)`))}.`,
    "- The app creates them itself once it is connected (Admin › Integrations › Prepare), or your team can: scripts/d365-setup.js and scripts/qnbn-d365.js in the app's repository make the same.",
    "",
    "4. Please send back",
    "- The environment's URL (https://<name>.crm<N>.dynamics.com) and its type (Sandbox or Developer).",
    "- The security role the app's application user has.",
    ...more,
    "",
    "Please do not give the app a production environment: it writes records there (cases, activities and its own tables) and is set up to run only in a non-production one.",
    "",
    "Thank you",
  ];
  return { subject: `Request: a non-production Dynamics 365 environment for ${organisation}'s AI Workforce`, text: lines.join("\n") };
}

/** The request to the Fabric administrator: an Eventhouse with the app's KQL databases and the app's roles on them. */
export function fabricRequest({ identity, editionName, organisation, databases }) {
  const principal = `aadapp=${appOf(identity)};${tenantOf(identity)}`;
  const lines = [
    "Hello,",
    "",
    `We are connecting ${organisation}'s AI Workforce to Microsoft Fabric Real-Time Intelligence: it streams its operational data there and reads the history back with KQL. Please prepare:`,
    "",
    "1. The workspace and the Eventhouse",
    "- A Fabric workspace on a capacity (F2 or larger, or a Fabric trial), dedicated to the app or holding no production data, with an Eventhouse.",
    `- In the Eventhouse, the KQL database${databases.length > 1 ? "s" : ""} ${sentence(databases.map((d) => `${d.name} (${d.plan.label})`))}.`,
    "",
    `2. The app's roles on ${databases.length > 1 ? "each database" : "the database"}`,
    `- The app's identity: app (client) ID ${appOf(identity)} in tenant ${tenantOf(identity)} (Microsoft Entra ID: no key or secret).`,
    "- Viewer: the reports, the dashboards' trends and Ask Fabric query the data.",
    "- Ingestor: the app streams its rows (missions, conversations, telemetry) into its tables.",
    "- Admin: only if the app should create and update its own tables from Admin › Integrations (Prepare); without it, your team runs the commands the app shows there.",
    "- In the query editor of the KQL database:",
    ...databases.flatMap((d) => [`  .add database ['${d.name}'] viewers ('${principal}') 'AI Workforce app'`, `  .add database ['${d.name}'] ingestors ('${principal}') 'AI Workforce app'`, `  .add database ['${d.name}'] admins ('${principal}') 'AI Workforce app (setup)'`, `  .alter database ['${d.name}'] policy streamingingestion enable`]),
    "- Or in the workspace: Manage access › add the app as a Contributor (it is then an admin of the workspace's databases).",
    "",
    `3. What the app keeps there (${editionName} edition)`,
    ...databases.map((d) => `- ${d.name}: ${d.plan.tables.length} tables (${sentence(d.plan.tables.map((t) => t.name))}) and ${d.plan.functions.length} functions.`),
    "",
    "4. Please send back",
    "- The Eventhouse's Query URI (https://<name>.<region>.kusto.fabric.microsoft.com) and its Ingestion URI (https://ingest-<name>.<region>.kusto.fabric.microsoft.com).",
    "- The KQL database names and, if you can, the workspace ID, the Eventhouse ID and each database's ID (for links into the Fabric portal).",
    "",
    "Thank you",
  ];
  return { subject: `Request: a Microsoft Fabric Eventhouse for ${organisation}'s AI Workforce`, text: lines.join("\n") };
}
