// The console's CRM: Microsoft Dynamics 365 (Dataverse) read live, so the hotel's customers, bookings, cases, sales
// pipeline, knowledge and activity show inside the app. Read-only; every OData query is built here from validated input.
import { randomUUID } from "node:crypto";
import { config } from "./config.js";
import { crm, hotelToday } from "./crm.js";
import { odataString } from "./dataverse.js";
import { dynamics, QUEUE } from "./dynamics.js";
import { BOOKINGS, CHANNELS, LANGUAGES, ROOMS, STATUS, TIERS } from "./guestbooking.js";

const NOT_CONNECTED = "Dynamics 365 isn't connected in this environment";
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const BOOKING_REF = /^(ATH-\d{6}|CGD-\d{5,6})$/;
// Booking references, featured guests (G…), past guests (P…), ledger reservations (R…) and history stays (HG-/HX-).
export const CUSTOMER_REF = /^(ATH-\d{6}|CGD-\d{5,6}|[GP]\d{4}|R\d{6}|H[GX]-\d{3,4})$/;
// Featured and past guests are contacts; the ledger's and the history's guests have a booking row only.
const CONTACT_GUEST = /^[GP]\d{4}$/;
const PAGE_TOKEN = /^[0-9a-f-]{36}$/;
const PAGE_MS = 10 * 60_000;
const FRESH_MS = 5000;
const SEARCH_MAX = 60;
const COUNT_CAP = 5000;
const F = "@OData.Community.Display.V1.FormattedValue";
const PRIORITY = { 1: "High", 2: "Normal", 3: "Low" };
const OPPORTUNITY_STATE = { 0: "open", 1: "won", 2: "lost" };
const OPPORTUNITY_LABEL = { 0: "Open", 1: "Won", 2: "Lost" };
const CASE_STATE = { 0: "active", 1: "resolved", 2: "cancelled" };

const ACTIVITY_TYPES = "(activitytypecode eq 'phonecall' or activitytypecode eq 'task' or activitytypecode eq 'email' or activitytypecode eq 'appointment')";
const HANDOFF_CASES = "(startswith(thur_missionid,'T-') or startswith(thur_missionid,'HT-'))";
// Corporate deals (CP-…) are the sales team's; every other opportunity with a reservation ID is an extra the AI sold.
const AI_UPSELLS = "not startswith(thur_reservationid,'CP-')";
const HOTEL_ARTICLES = "startswith(title,'Al Thuraya') and isrootarticle eq false";
const OPPORTUNITY_TOTALS = "opportunities?$apply=filter(thur_reservationid ne null)/groupby((statecode),aggregate($count as n,estimatedvalue with sum as estimated,actualvalue with sum as actual))";
const AI_WON = `opportunities?$apply=filter(statecode eq 1 and thur_reservationid ne null and ${AI_UPSELLS})/aggregate($count as n,actualvalue with sum as actual)`;

const BOOKING_SELECT = [BOOKINGS.id, "cr9ef_bookingref", "cr9ef_guestid", "cr9ef_guestname", "cr9ef_firstname", "cr9ef_lastname", "cr9ef_nationality", "cr9ef_loyaltytier", "cr9ef_roomnumber", "cr9ef_roomtype", "cr9ef_arrivaldate", "cr9ef_departuredate", "cr9ef_nights", "cr9ef_bookingchannel", "cr9ef_bookingstatus", "cr9ef_nightlyrate", "cr9ef_totalvalue", "cr9ef_airevenue", "cr9ef_recordsource", "createdon", "modifiedon"];
const BOOKING_DETAIL = [...BOOKING_SELECT, "cr9ef_email", "cr9ef_language", "cr9ef_loyaltynumber", "cr9ef_adults", "cr9ef_children", "cr9ef_rateplan", "cr9ef_expectedarrival", "cr9ef_specialrequests", "cr9ef_preferences", "cr9ef_conciergenotes", "cr9ef_aiconversations", "cr9ef_lastaicontact", "cr9ef_sentiment", "cr9ef_lastaisummary", "cr9ef_checkinmethod", "cr9ef_extrasrevenue"];
const BOOKING_SORT = { checkIn: ["cr9ef_arrivaldate"], checkOut: ["cr9ef_departuredate"], name: ["cr9ef_lastname", "cr9ef_firstname"], room: ["cr9ef_roomnumber"], total: ["cr9ef_totalvalue"], modified: ["modifiedon"] };
// What a demo guest is made from (Designer → Customers): the guest, the stay and their requests.
const DEMO_SELECT = ["cr9ef_bookingref", "cr9ef_guestid", "cr9ef_salutation", "cr9ef_firstname", "cr9ef_lastname", "cr9ef_guestname", "cr9ef_email", "cr9ef_nationality", "cr9ef_language", "cr9ef_loyaltytier", "cr9ef_bookingstatus", "cr9ef_bookingchannel", "cr9ef_roomtype", "cr9ef_roomnumber", "cr9ef_arrivaldate", "cr9ef_departuredate", "cr9ef_nights", "cr9ef_adults", "cr9ef_children", "cr9ef_rateplan", "cr9ef_expectedarrival", "cr9ef_specialrequests", "cr9ef_preferences"];
const CONTACT_SELECT = "contactid,fullname,emailaddress1,mobilephone,jobtitle,thur_guestid,thur_loyaltytier,thur_loyaltynumber,thur_nationality,thur_language,thur_preferences,thur_conciergenotes,createdon,modifiedon";
const ACTIVITY_SELECT = "activityid,activitytypecode,subject,description,createdon,actualend,statecode,_regardingobjectid_value";
const CASE_SELECT = "incidentid,ticketnumber,title,prioritycode,statecode,statuscode,caseorigincode,createdon,modifiedon,thur_missionid,_customerid_value,_ownerid_value";
const OPPORTUNITY_SELECT = "opportunityid,name,estimatedvalue,actualvalue,estimatedvalue_base,actualvalue_base,closeprobability,statecode,statuscode,createdon,actualclosedate,estimatedclosedate,thur_reservationid,_customerid_value,_transactioncurrencyid_value";
const ARTICLE_SELECT = "knowledgearticleid,title,articlepublicnumber,statecode,statuscode,majorversionnumber,minorversionnumber,keywords,description,createdon,modifiedon";

const fail = (status, message) => Object.assign(new Error(message), { status, expose: true });
const label = (row, field) => row?.[`${field}${F}`] ?? null;
const keyOf = (choices, value) => (value == null ? null : (Object.keys(choices).find((key) => choices[key].value === value) ?? null));
// A visitor's text as an OData string literal: quotes doubled, then URL-encoded.
const literal = (text) => encodeURIComponent(odataString(text));
const query = (set, options) =>
  `${set}?${Object.entries(options)
    .filter(([, value]) => value !== undefined && value !== null && value !== "")
    .map(([key, value]) => `${key}=${value}`)
    .join("&")}`;
const addDays = (date, days) => new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
// Doha is UTC+3 all year: the hotel's day starts at 21:00 UTC the evening before.
const dayStart = (date) => new Date(`${date}T00:00:00+03:00`).toISOString();
const unique = (list) => [...new Set(list.filter(Boolean))];
const round = (value) => (value == null ? null : Math.round(value));
const byNewest = (a, b) => String(b.createdOn ?? "").localeCompare(String(a.createdOn ?? ""));
const maxAge = (fresh) => (fresh ? FRESH_MS : undefined);
const short = (error) => String(error?.message ?? error).replace(/\s+/g, " ").slice(0, 200);
const read = (key, path, options) => dynamics.read(key, path, options);

function snippet(text, max = 240) {
  const flat = String(text ?? "").replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
}

// ---- query parameters ----
function param(q, name) {
  const value = q?.[name];
  if (value === undefined || value === "") return undefined;
  if (typeof value !== "string") throw fail(400, `${name}: give one value`);
  return value;
}

function dateParam(q, name) {
  const value = param(q, name);
  if (value !== undefined && (!DATE.test(value) || Number.isNaN(Date.parse(`${value}T00:00:00Z`)))) throw fail(400, `${name} must be a date (YYYY-MM-DD)`);
  return value;
}

/** A page size, clamped to 1…max. */
function topParam(q, fallback, max) {
  const value = param(q, "top");
  if (value === undefined) return fallback;
  if (!/^\d{1,4}$/.test(value)) throw fail(400, "top must be a whole number");
  return Math.min(max, Math.max(1, Number(value)));
}

function oneOf(q, name, allowed, fallback) {
  const value = param(q, name) ?? fallback;
  if (!allowed.includes(value)) throw fail(400, `${name} must be one of ${allowed.join(", ")}`);
  return value;
}

function choiceParam(q, name, choices) {
  const value = param(q, name);
  if (value !== undefined && !Object.hasOwn(choices, value)) throw fail(400, `${name}: unknown value`);
  return value;
}

/** Letters, digits, spaces and . @ ' - only, so no OData syntax or LIKE wildcard reaches Dataverse. */
function searchParam(q) {
  const value = param(q, "search");
  if (value === undefined) return undefined;
  if (value.length > SEARCH_MAX) throw fail(400, `search: up to ${SEARCH_MAX} characters`);
  return value.replace(/[^\p{L}\p{N}\s@.'-]/gu, " ").replace(/\s+/g, " ").trim() || undefined;
}

const isFresh = (q) => q?.fresh === "1";

/** GuestBooking rows matching a (validated) search: the guest's name, the reference, email, nationality, room or guest ID. */
function bookingSearch(search) {
  const s = literal(search);
  return `(contains(cr9ef_guestname,${s}) or contains(cr9ef_bookingref,${s}) or contains(cr9ef_email,${s}) or contains(cr9ef_nationality,${s}) or cr9ef_roomnumber eq ${s} or cr9ef_guestid eq ${s})`;
}

// ---- environments and links ----
const service = () => dynamics.environment("service");
const sales = () => dynamics.environment("sales");
/** Where the guests' timelines are read: Customer Service, else Sales. */
const timelineKey = () => (service() ? "service" : sales() ? "sales" : null);
const appUrl = (env) => (env ? `${env.url}/main.aspx?appid=${env.appId}` : null);
const listUrl = (env, entity, viewId = null) => (env ? `${env.url}/main.aspx?appid=${env.appId}&pagetype=entitylist&etn=${entity}${viewId ? `&viewid=${viewId}&viewType=1039` : ""}` : null);

function links() {
  const cs = service();
  const sa = sales();
  const handoffs = dynamics.handoffsIn ? dynamics.environment(dynamics.handoffsIn) : null;
  const tl = timelineKey() ? dynamics.environment(timelineKey()) : null;
  return {
    app: appUrl(cs ?? sa),
    dashboard: cs?.dashboardId ? `${cs.url}/main.aspx?appid=${cs.appId}&pagetype=dashboard&id=${cs.dashboardId}` : null,
    bookings: cs?.bookings ? listUrl(cs, BOOKINGS.entity) : null,
    contacts: listUrl(cs ?? sa, "contact"),
    cases: listUrl(cs, "incident", cs?.viewId),
    queue: listUrl(handoffs, "queueitem"),
    activities: listUrl(tl, "activitypointer"),
    knowledge: listUrl(cs ?? dynamics.environment("contactCenter"), "knowledgearticle"),
    opportunities: listUrl(sa, "opportunity"),
    sales: appUrl(sa),
  };
}

function orgOf(detail) {
  const env = service() ?? sales();
  if (!env) return null;
  const host = new URL(env.url).hostname;
  const all = links();
  return {
    url: env.url,
    host,
    name: detail?.FriendlyName || host.split(".")[0],
    uniqueName: detail?.UrlName || host.split(".")[0],
    version: detail?.OrganizationVersion ?? null,
    geo: detail?.Geo ?? null,
    product: service() ? "Customer Service" : "Sales",
    appName: env.appName,
    appUrl: appUrl(env),
    dashboardUrl: all.dashboard,
    bookingsUrl: all.bookings,
    links: all,
    environments: ["service", "sales", "contactCenter"]
      .map((key) => dynamics.environment(key))
      .filter(Boolean)
      .map(({ key, label: name, url, ok, error, at, appName }) => ({ key, label: name, url, ok, error, at, appName })),
  };
}

// ---- rows ----
function bookingRow(row) {
  const ref = row.cr9ef_bookingref ?? null;
  const statusKey = keyOf(STATUS, row.cr9ef_bookingstatus);
  return {
    id: row[BOOKINGS.id],
    ref,
    guestId: row.cr9ef_guestid ?? null,
    guest: row.cr9ef_guestname || [row.cr9ef_firstname, row.cr9ef_lastname].filter(Boolean).join(" ") || null,
    nationality: row.cr9ef_nationality ?? null,
    tier: label(row, "cr9ef_loyaltytier") ?? keyOf(TIERS, row.cr9ef_loyaltytier),
    roomNumber: row.cr9ef_roomnumber ?? null,
    roomType: label(row, "cr9ef_roomtype") ?? keyOf(ROOMS, row.cr9ef_roomtype),
    arrival: row.cr9ef_arrivaldate ?? null,
    departure: row.cr9ef_departuredate ?? null,
    nights: row.cr9ef_nights ?? null,
    channel: label(row, "cr9ef_bookingchannel"),
    channelKey: keyOf(CHANNELS, row.cr9ef_bookingchannel),
    status: label(row, "cr9ef_bookingstatus") ?? STATUS[statusKey]?.label ?? null,
    statusKey,
    rate: row.cr9ef_nightlyrate ?? null,
    total: row.cr9ef_totalvalue ?? null,
    aiRevenue: row.cr9ef_airevenue ?? null,
    source: label(row, "cr9ef_recordsource") ?? (ref?.startsWith("ATH-") ? "Hotel reservation ledger" : null),
    createdOn: row.createdon ?? null,
    modifiedOn: row.modifiedon ?? null,
    url: dynamics.recordLink("service", BOOKINGS.entity, row[BOOKINGS.id]),
  };
}

function bookingDetail(row) {
  return {
    ...bookingRow(row),
    email: row.cr9ef_email ?? null,
    language: label(row, "cr9ef_language"),
    loyaltyNumber: row.cr9ef_loyaltynumber ?? null,
    adults: row.cr9ef_adults ?? null,
    children: row.cr9ef_children ?? null,
    ratePlan: row.cr9ef_rateplan ?? null,
    eta: row.cr9ef_expectedarrival ?? null,
    specialRequests: row.cr9ef_specialrequests ?? null,
    preferences: row.cr9ef_preferences ?? null,
    notes: row.cr9ef_conciergenotes ?? null,
    aiConversations: row.cr9ef_aiconversations ?? null,
    lastAiContact: row.cr9ef_lastaicontact ?? null,
    sentiment: label(row, "cr9ef_sentiment"),
    lastAiSummary: row.cr9ef_lastaisummary ? snippet(row.cr9ef_lastaisummary, 600) : null,
    checkInMethod: label(row, "cr9ef_checkinmethod"),
    extras: row.cr9ef_extrasrevenue ?? null,
  };
}

function contactRow(row, key) {
  return {
    id: row.contactid,
    guestId: row.thur_guestid ?? null,
    name: row.fullname ?? null,
    email: row.emailaddress1 ?? null,
    phone: row.mobilephone ?? null,
    jobTitle: row.jobtitle ?? null,
    tier: row.thur_loyaltytier ?? null,
    loyaltyNumber: row.thur_loyaltynumber ?? null,
    nationality: row.thur_nationality ?? null,
    language: row.thur_language ?? null,
    preferences: row.thur_preferences ?? null,
    notes: row.thur_conciergenotes ?? null,
    createdOn: row.createdon ?? null,
    modifiedOn: row.modifiedon ?? null,
    environment: dynamics.environment(key)?.label ?? null,
    url: dynamics.recordLink(key, "contact", row.contactid),
  };
}

function activityRow(row, key) {
  return {
    id: row.activityid,
    type: row.activitytypecode ?? null,
    typeLabel: label(row, "activitytypecode") ?? row.activitytypecode ?? "Activity",
    subject: row.subject || "(no subject)",
    snippet: row.description ? snippet(row.description) : null,
    regarding: label(row, "_regardingobjectid_value"),
    createdOn: row.createdon ?? null,
    endedOn: row.actualend ?? null,
    state: label(row, "statecode"),
    stateCode: row.statecode ?? null,
    url: row.activitytypecode ? dynamics.recordLink(key, row.activitytypecode, row.activityid) : null,
    call: null,
  };
}

/** The app's record of a call logged in Dynamics 365: its recording (stereo, left = AI agent) and whether it has a transcript. */
export function callOf(conversationId) {
  const c = conversationId ? crm.getConversation(conversationId) : null;
  if (!c || (c.guestId && config.dynamics.skipGuests.has(c.guestId))) return null;
  const r = c.recording?.url ? c.recording : null;
  return {
    conversationId: c.id,
    agent: c.agentName ?? null,
    counterpart: c.counterpart ?? c.guestName ?? null,
    durationSec: r?.durationSec ?? c.durationSec ?? null,
    transcript: Array.isArray(c.transcript) && c.transcript.length > 0,
    recording: r ? { url: r.url, mimeType: r.mimeType ?? null, durationSec: r.durationSec ?? null, channels: r.channels ?? null } : null,
  };
}

/** Each phone call's conversation in the app (the call's thur_conversationid), so its recording plays where it is listed. */
async function addCalls(key, rows, opts) {
  const calls = rows.filter((row) => row.type === "phonecall" && GUID.test(row.id)).slice(0, 50);
  if (!calls.length || !dynamics.environment(key)?.activities) return;
  const page = await read(key, query("phonecalls", { $select: "activityid,thur_conversationid", $filter: `(${calls.map((row) => `activityid eq ${row.id}`).join(" or ")})` }), opts).catch(() => null);
  const byId = new Map((page?.value ?? []).map((p) => [p.activityid, p.thur_conversationid]));
  for (const row of calls) row.call = callOf(byId.get(row.id));
}

function caseRow(row, key) {
  const missionId = row.thur_missionid ?? null;
  return {
    id: row.incidentid,
    ticket: row.ticketnumber ?? null,
    title: row.title ?? null,
    customer: label(row, "_customerid_value"),
    kind: missionId?.startsWith("WF-") ? "AI mission" : /^H?T-/.test(missionId ?? "") ? "Hand-off to a person" : "Case",
    priority: label(row, "prioritycode") ?? PRIORITY[row.prioritycode] ?? null,
    priorityCode: row.prioritycode ?? null,
    state: label(row, "statecode"),
    stateCode: row.statecode ?? null,
    status: label(row, "statuscode"),
    origin: label(row, "caseorigincode"),
    owner: label(row, "_ownerid_value"),
    missionId,
    queue: null,
    createdOn: row.createdon ?? null,
    modifiedOn: row.modifiedon ?? null,
    environment: dynamics.environment(key)?.label ?? null,
    url: dynamics.recordLink(key, "incident", row.incidentid),
  };
}

function opportunityRow(row, env) {
  // A row's values are in its own currency (QAR for the hotel's); the base-currency copy converts any other.
  const inQar = (field) => {
    if (row[field] == null) return null;
    if (!env.currencyId || row._transactioncurrencyid_value === env.currencyId) return row[field];
    return row[`${field}_base`] == null ? row[field] : Math.round(row[`${field}_base`] * env.qarRate * 100) / 100;
  };
  const stateCode = row.statecode ?? null;
  const estimated = inQar("estimatedvalue");
  const actual = inQar("actualvalue");
  return {
    id: row.opportunityid,
    name: row.name ?? null,
    customer: label(row, "_customerid_value"),
    kind: row.thur_reservationid?.startsWith("CP-") ? "corporate" : "ai",
    estimatedQar: estimated,
    actualQar: actual,
    valueQar: stateCode === 1 ? (actual ?? estimated) : estimated,
    probability: row.closeprobability ?? null,
    state: label(row, "statecode") ?? OPPORTUNITY_LABEL[stateCode] ?? null,
    stateKey: OPPORTUNITY_STATE[stateCode] ?? null,
    status: label(row, "statuscode"),
    createdOn: row.createdon ?? null,
    closeDate: row.actualclosedate ?? row.estimatedclosedate ?? null,
    url: dynamics.recordLink("sales", "opportunity", row.opportunityid),
  };
}

/** Open, won and lost opportunities with their value in QAR (Dataverse adds money up in the base currency). */
function opportunityTotals(page, rate) {
  const totals = { open: { count: 0, valueQar: 0 }, won: { count: 0, valueQar: 0 }, lost: { count: 0, valueQar: 0 } };
  for (const row of page?.value ?? []) {
    const state = OPPORTUNITY_STATE[row.statecode];
    if (state) totals[state] = { count: Number(row.n) || 0, valueQar: Math.round((state === "won" ? (row.actual ?? 0) : (row.estimated ?? 0)) * rate) };
  }
  return totals;
}

/** Each open case's queue: from its queue item, else the queue the app put it in. */
async function addQueues(key, rows, opts) {
  const open = rows.filter((row) => row.stateCode === 0 && GUID.test(row.id)).slice(0, 50);
  if (!open.length) return;
  const byCase = await read(key, query("queueitems", { $select: "_objectid_value,_queueid_value", $filter: `statecode eq 0 and (${open.map((row) => `_objectid_value eq ${row.id}`).join(" or ")})` }), opts)
    .then((page) => new Map((page.value ?? []).map((item) => [item._objectid_value, label(item, "_queueid_value")])))
    .catch(() => null);
  for (const row of open) row.queue = byCase ? (byCase.get(row.id) ?? null) : row.missionId?.startsWith("WF-") ? QUEUE.missions : /^H?T-/.test(row.missionId ?? "") ? QUEUE.relations : null;
}

// ---- the pages ----

/** GET /api/crm/overview: the organisation, the counts the overview's tiles and charts show, and the latest writes. */
export async function crmOverview({ fresh = false } = {}) {
  const recent = dynamics.enabled ? dynamics.status().events.slice(0, 25) : [];
  const cs = service();
  const sa = sales();
  if (!cs && !sa) return { connected: false, reason: NOT_CONNECTED, recent };
  const opts = { maxAgeMs: maxAge(fresh) };
  const today = hotelToday();
  const since = dayStart(today);
  const B = BOOKINGS.set;
  const handoffs = dynamics.handoffsIn;
  const relations = handoffs ? dynamics.environment(handoffs) : null;
  const tl = timelineKey();
  const articles = cs ? "service" : dynamics.environment("contactCenter") ? "contactCenter" : null;
  const main = cs ? "service" : "sales";
  const count = (key, set, id, filter) => read(key, query(set, { $select: id, $filter: filter, $count: "true", $top: 1 }), opts).then((page) => page["@odata.count"] ?? 0);
  const openHandoffs = () => count(handoffs, "incidents", "incidentid", `statecode eq 0 and ${HANDOFF_CASES}`);
  const jobs = {
    org: read(main, "RetrieveCurrentOrganization(AccessType=@p1)?@p1=Microsoft.Dynamics.CRM.EndpointAccessType'Default'", opts),
    contacts: count(main, "contacts", "contactid", "thur_guestid ne null"),
    // Every guest with a booking (most have a booking row only); an aggregate, as a $count stops at 5,000.
    guests: cs?.bookings && read("service", `${B}?$apply=filter(statecode eq 0)/aggregate(cr9ef_guestid with countdistinct as n)`, opts),
    bookings: cs?.bookings && read("service", `${B}?$apply=filter(statecode eq 0)/groupby((cr9ef_bookingstatus,cr9ef_bookingchannel),aggregate($count as n))`, opts),
    arrivals: cs?.bookings && count("service", B, BOOKINGS.id, `statecode eq 0 and cr9ef_arrivaldate ge ${today} and cr9ef_arrivaldate le ${addDays(today, 6)} and cr9ef_bookingstatus ne ${STATUS.Cancelled.value} and cr9ef_bookingstatus ne ${STATUS.NoShow.value}`),
    value: cs?.bookings && read("service", `${B}?$apply=filter(statecode eq 0)/aggregate(cr9ef_totalvalue with sum as total,cr9ef_airevenue with sum as ai)`, opts),
    priorities: cs && read("service", "incidents?$apply=filter(statecode eq 0 and thur_missionid ne null)/groupby((prioritycode),aggregate($count as n))", opts),
    resolvedToday: cs && count("service", "incidents", "incidentid", `statecode eq 1 and thur_missionid ne null and modifiedon ge ${since}`),
    queue: relations && (relations.relationsQueueId ? count(handoffs, "queueitems", "queueitemid", `_queueid_value eq ${relations.relationsQueueId} and statecode eq 0`).catch(openHandoffs) : openHandoffs()),
    activities: tl && count(tl, "activitypointers", "activityid", `createdon ge ${since} and ${ACTIVITY_TYPES}`),
    knowledge: articles && count(articles, "knowledgearticles", "knowledgearticleid", `${HOTEL_ARTICLES} and statecode eq 3`),
    opportunities: sa && read("sales", OPPORTUNITY_TOTALS, opts),
    upsells: sa && read("sales", AI_WON, opts),
  };
  const result = {};
  const errors = [];
  await Promise.all(
    Object.entries(jobs).map(async ([name, job]) => {
      if (!job) return;
      try {
        result[name] = await job;
      } catch (error) {
        errors.push(error);
      }
    }),
  );
  if (!Object.keys(result).length) return { connected: false, configured: true, reason: `Dynamics 365 could not be reached${errors.length ? `: ${short(errors[0])}` : ""}`, org: orgOf(null), recent };

  const byStatus = Object.fromEntries(Object.keys(STATUS).map((key) => [key, 0]));
  const byChannel = {};
  let bookings = null;
  if (result.bookings) {
    bookings = 0;
    for (const row of result.bookings.value ?? []) {
      const n = Number(row.n) || 0;
      bookings += n;
      const status = keyOf(STATUS, row.cr9ef_bookingstatus);
      if (status) byStatus[status] += n;
      const channel = keyOf(CHANNELS, row.cr9ef_bookingchannel) ?? "other";
      byChannel[channel] = (byChannel[channel] ?? 0) + n;
    }
  }
  let casesByPriority = null;
  let openCases = null;
  if (result.priorities) {
    casesByPriority = { High: 0, Normal: 0, Low: 0 };
    openCases = 0;
    for (const row of result.priorities.value ?? []) {
      const n = Number(row.n) || 0;
      const name = PRIORITY[row.prioritycode] ?? "Other";
      casesByPriority[name] = (casesByPriority[name] ?? 0) + n;
      openCases += n;
    }
  }
  const opportunities = result.opportunities ? opportunityTotals(result.opportunities, sa.qarRate) : null;
  const value = result.value?.value?.[0];
  const upsells = "upsells" in result ? (result.upsells.value?.[0] ?? {}) : null;
  const csRate = cs?.qarRate ?? 1;
  return {
    connected: true,
    at: new Date().toISOString(),
    today,
    org: orgOf(result.org?.Detail),
    counts: {
      contacts: result.contacts ?? null,
      guests: result.guests?.value?.[0] ? Number(result.guests.value[0].n) || 0 : null,
      bookings,
      bookingsByStatus: result.bookings ? byStatus : null,
      bookingsByChannel: result.bookings ? byChannel : null,
      bookingValueQar: value ? round((value.total ?? 0) * csRate) : null,
      arrivalsNext7: result.arrivals ?? null,
      inHouse: result.bookings ? byStatus.CheckedIn : null,
      openCases,
      casesResolvedToday: result.resolvedToday ?? null,
      casesByPriority,
      guestRelationsQueue: result.queue ?? null,
      opportunitiesOpen: opportunities?.open.count ?? null,
      opportunitiesWon: opportunities?.won.count ?? null,
      opportunitiesLost: opportunities?.lost.count ?? null,
      pipelineValueQar: opportunities?.open.valueQar ?? null,
      wonValueQar: opportunities?.won.valueQar ?? null,
      aiOpportunitiesWon: upsells ? Number(upsells.n) || 0 : null,
      aiWonValueQar: upsells ? round((upsells.actual ?? 0) * (sa?.qarRate ?? 1)) : null,
      aiRevenueQar: value ? round((value.ai ?? 0) * csRate) : null,
      activitiesToday: result.activities ?? null,
      knowledgeArticles: result.knowledge ?? null,
    },
    unavailable: errors.length,
    recent,
  };
}

// Pages of a Dataverse list: the server keeps each page's next link and gives the browser an opaque token for it.
const pages = new Map();

function savePage(link, meta) {
  const now = Date.now();
  for (const [token, page] of pages) if (now - page.at > PAGE_MS) pages.delete(token);
  if (pages.size >= 500) pages.delete(pages.keys().next().value);
  const token = randomUUID();
  pages.set(token, { link, at: now, ...meta });
  return token;
}

/** GET /api/crm/bookings: GuestBooking rows read live from Customer Service, filtered like the reservation ledger. */
export async function crmBookings(q = {}) {
  const cs = service();
  if (!cs?.bookings) return { connected: false, reason: cs ? "The GuestBooking table isn't available to the app in Dynamics 365 Customer Service" : NOT_CONNECTED };
  const fresh = maxAge(isFresh(q));
  const token = param(q, "page");
  let page;
  let size;
  let offset = 0;
  let total;
  if (token) {
    const saved = PAGE_TOKEN.test(token) ? pages.get(token) : null;
    if (!saved || Date.now() - saved.at > PAGE_MS) throw fail(410, "This page has expired: load the list again");
    ({ top: size, offset, total } = saved);
    page = await read("service", saved.link, { formatted: true, pageSize: size, maxAgeMs: fresh });
  } else {
    size = topParam(q, 50, 100);
    const from = dateParam(q, "from");
    const to = dateParam(q, "to");
    if (from && to && from > to) throw fail(400, "from must be on or before to");
    const status = choiceParam(q, "status", STATUS);
    const roomType = choiceParam(q, "roomType", ROOMS);
    const channel = choiceParam(q, "channel", CHANNELS);
    const search = searchParam(q);
    const [, descending, field] = /^(-?)(.*)$/.exec(param(q, "sort") ?? "checkIn");
    if (!Object.hasOwn(BOOKING_SORT, field)) throw fail(400, `sort must be one of ${Object.keys(BOOKING_SORT).join(", ")} (prefix - for descending)`);
    const match = oneOf(q, "match", ["stay", "arrival"], "stay");
    const filters = ["statecode eq 0"];
    if (match === "arrival") {
      // Expected arrivals: arriving between the dates; cancellations and no-shows only when asked for by status.
      if (from) filters.push(`cr9ef_arrivaldate ge ${from}`);
      if (to) filters.push(`cr9ef_arrivaldate le ${to}`);
      if (!status) filters.push(`cr9ef_bookingstatus ne ${STATUS.Cancelled.value} and cr9ef_bookingstatus ne ${STATUS.NoShow.value}`);
    } else {
      // Stays touching [from, to], as in the ledger: leaving on or after `from`, arriving by `to`.
      if (from) filters.push(`cr9ef_departuredate ge ${from}`);
      if (to) filters.push(`cr9ef_arrivaldate le ${to}`);
    }
    if (status) filters.push(`cr9ef_bookingstatus eq ${STATUS[status].value}`);
    if (roomType) filters.push(`cr9ef_roomtype eq ${ROOMS[roomType].value}`);
    if (channel) filters.push(`cr9ef_bookingchannel eq ${CHANNELS[channel].value}`);
    if (search) filters.push(bookingSearch(search));
    const order = [...BOOKING_SORT[field].map((column) => `${column} ${descending ? "desc" : "asc"}`), "cr9ef_bookingref asc"].join(",");
    page = await read("service", query(BOOKINGS.set, { $select: BOOKING_SELECT.join(","), $filter: filters.join(" and "), $orderby: order, $count: "true" }), { formatted: true, pageSize: size, maxAgeMs: fresh });
    total = page["@odata.count"] ?? null;
  }
  const rows = (page.value ?? []).map(bookingRow);
  const nextLink = page["@odata.nextLink"];
  const next = typeof nextLink === "string" && nextLink.startsWith(`${cs.url}/api/data/`) ? savePage(nextLink, { top: size, offset: offset + rows.length, total }) : null;
  return { connected: true, table: BOOKINGS.entity, total, totalCapped: total != null && total >= COUNT_CAP, offset, rows, next, listUrl: listUrl(cs, BOOKINGS.entity), at: new Date().toISOString() };
}

/**
 * Designer → Customers: every guest with an active booking in the GuestBooking table (the system of record), by name, a
 * page at a time. The first page also counts the matching bookings and distinct guests with an aggregate (a $count
 * stops at 5,000); later pages carry those totals in their token.
 */
export async function crmGuestDirectory(q = {}) {
  const cs = service();
  if (!cs?.bookings) return { connected: false, reason: cs ? "The GuestBooking table isn't available to the app in Dynamics 365 Customer Service" : NOT_CONNECTED };
  const fresh = maxAge(isFresh(q));
  const token = param(q, "page");
  let page;
  let size;
  let offset = 0;
  let total = null;
  let guests = null;
  if (token) {
    const saved = PAGE_TOKEN.test(token) ? pages.get(token) : null;
    if (!saved || Date.now() - saved.at > PAGE_MS) throw fail(410, "This page has expired: load the list again");
    ({ top: size, offset, total, guests } = saved);
    page = await read("service", saved.link, { formatted: true, pageSize: size, maxAgeMs: fresh });
  } else {
    size = topParam(q, 50, 100);
    const status = choiceParam(q, "status", STATUS);
    const search = searchParam(q);
    const filters = ["statecode eq 0"];
    if (status) filters.push(`cr9ef_bookingstatus eq ${STATUS[status].value}`);
    if (search) filters.push(bookingSearch(search));
    const filter = filters.join(" and ");
    const [list, counts] = await Promise.all([
      read("service", query(BOOKINGS.set, { $select: BOOKING_SELECT.join(","), $filter: filter, $orderby: "cr9ef_lastname asc,cr9ef_firstname asc,cr9ef_bookingref asc" }), { formatted: true, pageSize: size, maxAgeMs: fresh }),
      // The list still shows if the totals can't be read.
      read("service", `${BOOKINGS.set}?$apply=filter(${filter})/aggregate($count as n,cr9ef_guestid with countdistinct as guests)`, { maxAgeMs: fresh }).catch((error) => {
        console.warn(`[crm] guest directory totals: ${short(error)}`);
        return null;
      }),
    ]);
    page = list;
    const row = counts?.value?.[0];
    if (row) {
      total = Number(row.n) || 0;
      guests = Number(row.guests) || 0;
    }
  }
  const rows = (page.value ?? []).map(bookingRow);
  const nextLink = page["@odata.nextLink"];
  const next = typeof nextLink === "string" && nextLink.startsWith(`${cs.url}/api/data/`) ? savePage(nextLink, { top: size, offset: offset + rows.length, total, guests }) : null;
  return { connected: true, label: cs.label, total, guests, offset, rows, next, listUrl: listUrl(cs, BOOKINGS.entity), at: new Date().toISOString() };
}

const lines = (text) =>
  String(text ?? "")
    .split(/\r?\n|;\s*/)
    // A request line in the table also says its status and source ("Airport pickup · confirmed · Booking").
    .map((x) => x.split(" · ")[0].trim())
    .filter(Boolean);

/** One booking in the GuestBooking table as Designer → Customers makes a demo guest from it (404 when it isn't there). */
export async function crmBookingForDemo(ref) {
  if (!BOOKING_REF.test(ref)) throw fail(404, "Booking not found");
  const cs = service();
  if (!cs?.bookings) throw fail(404, `Booking ${ref} isn't in the reservation ledger, and Dynamics 365 isn't connected`);
  const row = (await read("service", query(BOOKINGS.set, { $select: DEMO_SELECT.join(","), $filter: `statecode eq 0 and cr9ef_bookingref eq ${literal(ref)}`, $top: 1 }), { formatted: true, maxAgeMs: FRESH_MS })).value?.[0];
  if (!row) throw fail(404, `Booking ${ref} isn't in Dynamics 365`);
  return {
    ref,
    guestId: row.cr9ef_guestid ?? null,
    title: row.cr9ef_salutation ?? null,
    firstName: row.cr9ef_firstname ?? null,
    lastName: row.cr9ef_lastname ?? null,
    fullName: row.cr9ef_guestname ?? null,
    email: row.cr9ef_email ?? null,
    nationality: row.cr9ef_nationality ?? null,
    language: keyOf(LANGUAGES, row.cr9ef_language) ?? "en",
    tier: keyOf(TIERS, row.cr9ef_loyaltytier),
    status: keyOf(STATUS, row.cr9ef_bookingstatus),
    channel: label(row, "cr9ef_bookingchannel"),
    roomType: label(row, "cr9ef_roomtype") ?? keyOf(ROOMS, row.cr9ef_roomtype),
    roomNumber: row.cr9ef_roomnumber ?? null,
    checkIn: row.cr9ef_arrivaldate?.slice(0, 10) ?? null,
    checkOut: row.cr9ef_departuredate?.slice(0, 10) ?? null,
    nights: row.cr9ef_nights ?? null,
    adults: row.cr9ef_adults ?? null,
    children: row.cr9ef_children ?? null,
    ratePlan: row.cr9ef_rateplan ?? null,
    eta: row.cr9ef_expectedarrival ?? null,
    requests: [...lines(row.cr9ef_specialrequests), ...lines(row.cr9ef_preferences)],
  };
}

/**
 * GET /api/crm/customers/:ref: a booking reference or guest ID as Dynamics 365 knows it: the booking rows, the contact
 * (featured and past guests), its timeline, cases and opportunities. A ledger guest has a booking row and no contact.
 */
export async function crmCustomer(ref, { fresh = false } = {}) {
  if (!CUSTOMER_REF.test(ref)) throw fail(404, "Customer not found");
  const cs = service();
  const sa = sales();
  const empty = { ref, found: false, skipped: false, guestId: null, booking: null, bookings: [], contact: null, contactLinks: {}, timeline: [], timelineIn: null, cases: [], opportunities: [] };
  if (!cs && !sa) return { connected: false, reason: NOT_CONNECTED, ...empty };
  const opts = { formatted: true, maxAgeMs: maxAge(fresh) };
  let guestId = BOOKING_REF.test(ref) ? null : ref;
  let booking = null;
  if (!guestId && cs?.bookings) {
    const row = (await read("service", query(BOOKINGS.set, { $select: BOOKING_DETAIL.join(","), $filter: `cr9ef_bookingref eq ${literal(ref)}`, $top: 1 }), opts)).value?.[0];
    if (row) {
      booking = bookingDetail(row);
      guestId = row.cr9ef_guestid ?? null;
    }
  }
  // The presenter's own record is never mirrored to Dynamics 365.
  if (guestId && config.dynamics.skipGuests.has(guestId)) return { connected: true, ...empty, guestId, skipped: true };
  const handoffs = dynamics.handoffsIn;
  const keys = guestId && CONTACT_GUEST.test(guestId) ? unique([cs && "service", sa && "sales", handoffs]) : [];
  const contacts = await Promise.all(keys.map((key) => read(key, query("contacts", { $select: CONTACT_SELECT, $filter: `thur_guestid eq ${literal(guestId)}`, $top: 1 }), opts).then((page) => [key, page.value?.[0] ?? null])));
  const contactIn = Object.fromEntries(contacts.filter(([, row]) => row && GUID.test(row.contactid)));
  const tl = contactIn.service ? "service" : contactIn.sales ? "sales" : null;
  const [bookings, timeline, cases, opportunities] = await Promise.all([
    guestId && cs?.bookings
      ? read("service", query(BOOKINGS.set, { $select: BOOKING_DETAIL.join(","), $filter: `statecode eq 0 and cr9ef_guestid eq ${literal(guestId)}`, $orderby: "cr9ef_arrivaldate desc", $top: 20 }), opts).then((page) => (page.value ?? []).map(bookingDetail))
      : booking ? [booking] : [],
    tl ? read(tl, query("activitypointers", { $select: ACTIVITY_SELECT, $filter: `_regardingobjectid_value eq ${contactIn[tl].contactid}`, $orderby: "createdon desc", $top: 30 }), opts).then((page) => (page.value ?? []).map((row) => activityRow(row, tl))) : [],
    Promise.all(
      unique(["service", handoffs])
        .filter((key) => contactIn[key])
        .map((key) => read(key, query("incidents", { $select: CASE_SELECT, $filter: `_customerid_value eq ${contactIn[key].contactid}`, $orderby: "createdon desc", $top: 20 }), opts).then((page) => (page.value ?? []).map((row) => caseRow(row, key)))),
    ).then((lists) => lists.flat().sort(byNewest)),
    contactIn.sales ? read("sales", query("opportunities", { $select: OPPORTUNITY_SELECT, $filter: `_customerid_value eq ${contactIn.sales.contactid}`, $orderby: "createdon desc", $top: 20 }), opts).then((page) => (page.value ?? []).map((row) => opportunityRow(row, sa))) : [],
  ]);
  if (tl) await addCalls(tl, timeline, opts);
  const primary = booking ?? bookings[0] ?? null;
  const mainKey = contactIn.service ? "service" : contactIn.sales ? "sales" : Object.keys(contactIn)[0];
  return {
    connected: true,
    ...empty,
    found: Boolean(primary || mainKey),
    guestId,
    booking: primary,
    bookings: booking && !bookings.some((b) => b.id === booking.id) ? [booking, ...bookings] : bookings,
    contact: mainKey ? contactRow(contactIn[mainKey], mainKey) : null,
    contactLinks: Object.fromEntries(Object.entries(contactIn).map(([key, row]) => [key, { label: dynamics.environment(key)?.label ?? key, url: dynamics.recordLink(key, "contact", row.contactid) }])),
    timeline,
    timelineIn: tl ? dynamics.environment(tl)?.label : null,
    cases,
    opportunities,
  };
}

/** GET /api/crm/cases: the AI's mission cases and hand-offs to people, newest first, with their queue. */
export async function crmCases(q = {}) {
  const state = oneOf(q, "state", ["active", "resolved", "all"], "active");
  const top = topParam(q, 50, 100);
  // Only cases opened since this instant (the list and the counts by state).
  const since = typeof q.since === "string" && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/.test(q.since) && !Number.isNaN(Date.parse(q.since)) ? q.since : null;
  const opened = since ? ` and createdon ge ${since}` : "";
  const handoffs = dynamics.handoffsIn;
  const keys = unique([service() && "service", handoffs]);
  if (!keys.length) return { connected: false, reason: NOT_CONNECTED };
  const opts = { formatted: true, maxAgeMs: maxAge(isFresh(q)) };
  const byState = { active: " and statecode eq 0", resolved: " and statecode eq 1", all: "" }[state];
  const lists = await Promise.all(
    keys.map(async (key) => {
      // Customer Service holds every AI mission case (and the hand-offs when they go there); Contact Center hand-offs only.
      const scope = key === "service" ? "thur_missionid ne null" : HANDOFF_CASES;
      const [page, states] = await Promise.all([
        read(key, query("incidents", { $select: CASE_SELECT, $filter: `${scope}${opened}${byState}`, $orderby: "createdon desc", $top: top }), opts),
        read(key, `incidents?$apply=filter(${scope}${opened})/groupby((statecode),aggregate($count as n))`, { maxAgeMs: opts.maxAgeMs }),
      ]);
      const rows = (page.value ?? []).map((row) => caseRow(row, key));
      await addQueues(key, rows, opts);
      return { rows, states: states.value ?? [] };
    }),
  );
  const counts = { active: 0, resolved: 0, cancelled: 0 };
  for (const list of lists) {
    for (const row of list.states) if (CASE_STATE[row.statecode]) counts[CASE_STATE[row.statecode]] += Number(row.n) || 0;
  }
  const cs = service();
  return {
    connected: true,
    state,
    since,
    counts,
    rows: lists.flatMap((list) => list.rows).sort(byNewest).slice(0, top),
    environments: keys.map((key) => dynamics.environment(key)?.label),
    listUrl: cs ? listUrl(cs, "incident", cs.viewId) : listUrl(dynamics.environment(keys[0]), "incident"),
    queueUrl: handoffs ? listUrl(dynamics.environment(handoffs), "queueitem") : null,
    at: new Date().toISOString(),
  };
}

/** GET /api/crm/pipeline: opportunities in Sales (the AI's won upsells and the corporate deals) with totals in QAR. */
export async function crmPipeline(q = {}) {
  const sa = sales();
  if (!sa) return { connected: false, reason: "Dynamics 365 Sales isn't connected in this environment" };
  const state = oneOf(q, "state", ["all", "open", "won", "lost"], "all");
  const kind = oneOf(q, "kind", ["all", "ai", "corporate"], "all");
  const top = topParam(q, 100, 200);
  const opts = { maxAgeMs: maxAge(isFresh(q)) };
  const filters = ["thur_reservationid ne null"];
  if (state !== "all") filters.push(`statecode eq ${{ open: 0, won: 1, lost: 2 }[state]}`);
  if (kind === "ai") filters.push(AI_UPSELLS);
  if (kind === "corporate") filters.push("startswith(thur_reservationid,'CP-')");
  const [page, totals, upsells] = await Promise.all([
    read("sales", query("opportunities", { $select: OPPORTUNITY_SELECT, $filter: filters.join(" and "), $orderby: "createdon desc", $top: top }), { ...opts, formatted: true }),
    read("sales", OPPORTUNITY_TOTALS, opts),
    read("sales", AI_WON, opts),
  ]);
  const won = upsells.value?.[0] ?? {};
  return {
    connected: true,
    state,
    kind,
    currency: "QAR",
    totals: opportunityTotals(totals, sa.qarRate),
    ai: { won: Number(won.n) || 0, valueQar: Math.round((won.actual ?? 0) * sa.qarRate) },
    rows: (page.value ?? []).map((row) => opportunityRow(row, sa)),
    listUrl: listUrl(sa, "opportunity"),
    at: new Date().toISOString(),
  };
}

/** GET /api/crm/knowledge: the hotel's knowledge articles in Customer Service (the AI concierge answers from the same). */
export async function crmKnowledge(q = {}) {
  const key = service() ? "service" : dynamics.environment("contactCenter") ? "contactCenter" : null;
  if (!key) return { connected: false, reason: NOT_CONNECTED };
  const page = await read(key, query("knowledgearticles", { $select: ARTICLE_SELECT, $filter: HOTEL_ARTICLES, $orderby: "title asc", $top: 50 }), { formatted: true, maxAgeMs: maxAge(isFresh(q)) });
  return {
    connected: true,
    environment: dynamics.environment(key)?.label,
    rows: (page.value ?? []).map((row) => ({
      id: row.knowledgearticleid,
      title: row.title ?? null,
      number: row.articlepublicnumber ?? null,
      state: label(row, "statecode"),
      stateCode: row.statecode ?? null,
      status: label(row, "statuscode"),
      version: row.majorversionnumber != null ? `${row.majorversionnumber}.${row.minorversionnumber ?? 0}` : null,
      keywords: row.keywords ?? null,
      description: row.description ? snippet(row.description, 160) : null,
      createdOn: row.createdon ?? null,
      modifiedOn: row.modifiedon ?? null,
      url: dynamics.recordLink(key, "knowledgearticle", row.knowledgearticleid),
    })),
    listUrl: listUrl(dynamics.environment(key), "knowledgearticle"),
    at: new Date().toISOString(),
  };
}

/** GET /api/crm/activities: the newest phone calls, tasks, emails and appointments in Dynamics 365. */
export async function crmActivities(q = {}) {
  const key = timelineKey();
  if (!key) return { connected: false, reason: NOT_CONNECTED };
  const top = topParam(q, 50, 100);
  const opts = { formatted: true, maxAgeMs: maxAge(isFresh(q)) };
  const page = await read(key, query("activitypointers", { $select: ACTIVITY_SELECT, $filter: ACTIVITY_TYPES, $orderby: "createdon desc", $top: top }), opts);
  const rows = (page.value ?? []).map((row) => activityRow(row, key));
  await addCalls(key, rows, opts);
  return { connected: true, environment: dynamics.environment(key)?.label, rows, listUrl: listUrl(dynamics.environment(key), "activitypointer"), at: new Date().toISOString() };
}
