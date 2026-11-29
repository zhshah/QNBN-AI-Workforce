import { config } from "./config.js";
import { odataString } from "./dataverse.js";
import { networkTwin } from "./network-twin.js";
import { qnbn } from "./qnbn.js";
import { CAUSES, CLIENTS, ORDER_STAGES, PRODUCTS, SLA } from "./qnbn-data.js";
import { COMPLAINT_CATEGORIES, DISPUTE_REASONS, SEVERITIES } from "./qnbn-commercial.js";
import { CHOICES, FIBRE, ORDER } from "./qnbn-d365-schema.js";
import { AGREEMENT, B2B_CHOICES, INVOICE } from "./qnbn-d365-commercial.js";
import { qnbnDynamics } from "./qnbn-dynamics.js";
import { qnbnInventory, WAREHOUSES } from "./qnbn-inventory.js";
import { representativesOf } from "./crm-people.js";
import { barsOf, donutOf, kpiTiles, timelineOf } from "./visuals.js";
import { cablesMap, cutImpact, permitsMap, worksVisuals } from "./visuals-network.js";
import { loadNoc, nocViews } from "./noc/registry.js";
import { allClaims } from "./noc/claims.js";
import { dashboards } from "./dashboards.js";

/**
 * The Telecommunications edition's data tools for Ask and the AI Orchestrator: QNBN's business records live in the app
 * (query_network: the same records Dynamics 365 and Microsoft Fabric hold) and QNBN's own Dynamics 365 app
 * (query_crm: trouble-ticket cases, clients, fibre services, service orders and the pipeline, read with Dataverse's
 * Web API). Both read only; every item carries a numbered reference the answer cites.
 */

const fn = (name, description, properties, required = []) => ({ type: "function", function: { name, description, parameters: { type: "object", properties, required, additionalProperties: false } } });
const clip = (text, max) => {
  const flat = String(text ?? "").replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
};
const lower = (text) => String(text ?? "").toLowerCase().trim();
const qar = (n) => `QAR ${Math.round(n ?? 0).toLocaleString("en-US")}`;
const pct = (v, digits = 1) => (v == null ? "n/a" : `${(v * 100).toFixed(digits)}%`);
const plural = (n, word, many = `${word}s`) => `${Number(n).toLocaleString("en-US")} ${n === 1 ? word : many}`;
const failure = (error) => ({ error });
const oneOf = (value, allowed, fallback) => (allowed.includes(value) ? value : fallback);
const at = (iso) => (iso ? Date.parse(iso) : null);
const when = (iso) => (iso ? new Date(iso).toLocaleString("en-GB", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: config.hotel.timeZone || "Asia/Qatar" }) : null);
const day = (iso) => (iso ? new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: config.hotel.timeZone || "Asia/Qatar" }) : null);
const hoursLeft = (iso) => (iso ? Math.round(((at(iso) - Date.now()) / 3_600_000) * 10) / 10 : null);
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;

function columnsOf(rows) {
  return Object.keys(rows[0] ?? {}).map((name) => {
    const values = rows.map((r) => r[name]).filter((v) => v != null && v !== "");
    const type = !values.length ? "string" : values.every((v) => typeof v === "number") ? (values.every(Number.isInteger) ? "int" : "real") : values.every((v) => typeof v === "boolean") ? "bool" : values.every((v) => typeof v === "string" && ISO.test(v)) ? "datetime" : "string";
    return { name, type };
  });
}
const table = (title, rows, more = {}) => (rows.length ? { type: "table", title, columns: columnsOf(rows), rows, ...more } : null);

/** A client by ID, name or short name ("Ooredoo", "MoI", "C-OOR"); several words or a part of a name also match. */
export function findClient(text) {
  const q = lower(text);
  if (!q) return null;
  return CLIENTS.find((c) => lower(c.id) === q || lower(c.short) === q || lower(c.name) === q) ?? CLIENTS.find((c) => lower(`${c.name} ${c.short}`).includes(q)) ?? CLIENTS.find((c) => q.split(/\s+/).every((w) => lower(`${c.name} ${c.short} ${c.sector}`).includes(w))) ?? null;
}

// ---------------- the tools ----------------

export const TELECOM_KIND = { query_network: "qnbn" };
export const TELECOM_SYSTEM = { qnbn: "QNBN operations" };
export const TELECOM_DOING = { query_network: "Reading QNBN's operations", query_crm: "Reading QNBN's Dynamics 365" };
export const TELECOM_DONE = { query_network: "Read QNBN's operations", query_crm: "Read QNBN's Dynamics 365" };
// The platform's read actions these tools already answer (Ask leaves them out): a client's services, an order's stage
// and the network's alarms are in QNBN's records (query_network), and in Dynamics 365 when it is connected.
export const TELECOM_COVERS = { "client.services": ["query_network", "query_crm"], "order.status": ["query_network", "query_crm"], "network.alarms": ["query_network"] };

const VIEWS = ["overview", "clients", "client", "services", "service", "tickets", "ticket", "orders", "order", "incidents", "qos", "revenue", "permits", "crews", "quote", "feasibility", "impact", "complaints", "complaint", "complaint_stats", "billing", "invoices", "invoice", "disputes", "dispute", "agreements", "agreement", "works", "work", "access", "reviews", "claims", "inventory"];

export const NETWORK_DATA_TOOL = fn(
  "query_network",
  "QNBN's business records, live (the same records Dynamics 365 and Microsoft Fabric hold). overview: active services, monthly recurring revenue, open trouble tickets and their repair clocks, orders in flight, the regulator's QoS, incidents and digging; clients: the clients with their services, revenue and open tickets (search a name or sector); client: one client's 360 (services by product, tickets, orders, incidents, people, revenue, SLA and credits); services / service: fibre services by client, product, status, criticality or cable; tickets / ticket: trouble tickets with priority, SLA repair deadline, repair hours, breach and service credit; orders / order: service orders by stage with supply time and risk; incidents: major incidents (cable cuts); qos: CRA quality of service R5 supply time and R6 fault repair time with credits paid, this quarter or the last N days; revenue: month by month recurring and set-up charges and credits; permits: third-party dig permits near the cables and their risk; crews: field jobs; quote: a price at QNBN's published tariffs; feasibility: a new link between two places (route, diverse route, permits on it, lead time and price); impact: what a set of cables down would take out (services down or on their diverse route, clients, credits at stake). QNBN's clients are organisations, so the client-service records are B2B: complaints / complaint: complaints from the clients' representatives (repair time, repeated faults, late delivery, planned works, service credits, invoicing, central office access, outage communication, account management, crew conduct) with channel, severity, status, the 1-working-day acknowledgement and 10-working-day resolution, escalation and the related ticket, order, invoice or works (filter by days, client, category, severity, status); complaint_stats: complaint handling over N days (volumes, acknowledgement and resolution performance, escalations, CSAT, by category, channel and client); billing: receivables (outstanding, overdue and aged, DSO, the last and next billing run, open disputes, late-payment charges) for all clients or one; invoices / invoice: monthly invoices with lines, payments and balance; disputes / dispute: billing disputes under the framework agreement; agreements / agreement: Master Services Framework Agreements and sub-framework agreements per product family, with term, renewal notice date and representatives; works / work: scheduled maintenance with notice given and the clients and services affected; access: central office access requests; reviews: monthly and quarterly service reviews with each client (KPIs, CSAT, NPS, actions); claims: damage claims against contractors who cut QNBN's cables; inventory: spare parts in QNBN's stores (kept live in Dynamics 365's Spare Parts and Stock Levels: the central store, field stores, central office spares cages, the duty engineer's van and a contractor's consignment) with available, reserved and minimum stock by store and bin, open reservations and purchase orders (id = a SKU, search = words in a part's name such as OLT line card, rectifier, splice closure; status low = below minimum).",
  {
    view: { type: "string", enum: VIEWS },
    client: { type: "string", description: "A client's name, short name or ID, e.g. Ooredoo, MoI, Hamad Medical" },
    id: { type: "string", description: "One record's ID: service QN-…, ticket TT-…, order SO-…, complaint CMP-…, invoice INV-…, dispute BD-…, agreement MSFA-… or SFA-…, works PW-…" },
    search: { type: "string", description: "clients, services: words in a name, a sector or an ID" },
    status: { type: "string", description: "tickets: open (default) or resolved; orders: open (default) or completed; services: active (default), pending or ceased; complaints: open, all, or New, Acknowledged, Investigating, Awaiting client, Resolved, Closed; invoices: open (every unpaid one), overdue, disputed, part paid, paid; disputes: open or all; agreements: active, renewal, renewing, negotiation; works: upcoming (default), completed, overran, cancelled, all; access: Requested, Approved, Rejected, Completed; all = every status" },
    category: { type: "string", enum: Object.keys(COMPLAINT_CATEGORIES), description: `complaints: one category (${Object.entries(COMPLAINT_CATEGORIES).map(([k, v]) => `${k} = ${v.label}`).join("; ")})` },
    severity: { type: "string", enum: SEVERITIES, description: "complaints: one severity" },
    period: { type: "string", description: "invoices: a billing period YYYY-MM (the month the 27th cut-off closes)" },
    priority: { type: "string", enum: ["P1", "P2", "P3", "P4"], description: "tickets: one priority" },
    product: { type: "string", enum: Object.keys(PRODUCTS), description: "services, quote, feasibility: the product code" },
    criticality: { type: "string", enum: ["critical", "high", "standard"], description: "services: one criticality" },
    cable: { type: "string", description: "services: services routed over a cable (segment ID like WB-MS-01)" },
    days: { type: "integer", enum: [1, 7, 14, 30, 60, 90, 365], description: "tickets, qos, crews, complaints, complaint_stats, works: the last N days (qos: default this quarter; complaints: registered in the last N days)" },
    from: { type: "string", description: "feasibility: one end (a central office, POP or site name or ID)" },
    to: { type: "string", description: "feasibility: the other end" },
    distance_km: { type: "number", description: "quote: the radial distance in km" },
    connections: { type: "integer", minimum: 1, maximum: 200, description: "quote, feasibility: connections on the route (default 1)" },
    cables: { type: "array", items: { type: "string" }, description: "impact: the cables (segment IDs) assumed down; empty = the cables down now" },
  },
  ["view"],
);
// The NOC features' views (server/noc/*-views.js: the war room, OTDR, planning, the CEO's and CTO's views…) join the
// tool once they are read: their names in its list of views, what each answers in its description.
loadNoc().then(
  () => {
    const added = Object.entries(nocViews()).filter(([name]) => !VIEWS.includes(name));
    for (const [name] of added) VIEWS.push(name);
    if (added.length) NETWORK_DATA_TOOL.function.description += ` QNBN's NOC, planning and executive views: ${added.map(([name, v]) => clip(v.describe, 400) || name).join("; ")}.`;
  },
  () => {},
);

const CRM_ACTIONS = ["cases", "complaints", "disputes", "invoices", "agreements", "client", "contacts", "entitlements", "activities", "products", "services", "orders", "pipeline", "overview"];
export const TELECOM_CRM_TOOL = fn(
  "query_crm",
  "Dynamics 365, QNBN Network Operations, read live with the Dataverse Web API. cases: trouble-ticket cases and major-incident parent cases with priority, cause, repair deadline, repair hours, breach and service credit (search a ticket TT-…, an incident MI-…, a client or words in a title); complaints: complaint cases from the clients (category, severity, QNBN status, resolve-by date, escalation; search a client or CMP-…); disputes: billing dispute cases (invoice, amount disputed, status); invoices: QNBN invoices with paid and balance (state active = overdue only; search a client); agreements: framework agreements with their signature, commencement, current term (start and end), renewal notice date and monthly value (search a client; months = only those whose notice date or term end falls within that many months); client: a client 360 from the CRM: the account (account number, legal name, industry, ownership and listing, employees, revenue, head office, website, tier, account manager, client since), its contract (framework agreement, current term, renewal notice date, monthly and annual value, credit limit, payment terms), its figures (active services, open orders, latest order number, open tickets and complaints, outstanding and overdue balances, availability, last and next review), its people with their roles and escalation levels, its support entitlement and recent timeline activities, with its fibre services, service orders, cases and, from Dynamics 365 Sales, opportunities; contacts: the clients' representatives (contacts on their accounts: name, job title, department, role and escalation level, and to people who may contact them their email and phone), each with the key a plan uses to email, text or call them (search a client, or leave it empty for every client); entitlements: the clients' support entitlements (start, end, status; search a client); activities: the timeline of a client's account (service review meetings, account and P1 calls, renewal, collection and order tasks, the account plan; search a client, or empty for the latest across clients); products: QNBN's product catalogue with list prices (QAR a month) and tariffs; services: fibre service records; orders: service order records with stage, committed date and risk; pipeline: QNBN's open opportunities in Dynamics 365 Sales; overview: the counts.",
  {
    action: { type: "string", enum: CRM_ACTIONS },
    search: { type: "string", description: "A client's name or QNBN ID, a ticket TT-…, an incident MI-…, an order SO-…, a service QN-… or words in a title" },
    state: { type: "string", enum: ["active", "resolved", "all"], description: "cases: active (default), resolved or all; orders: active = open" },
    priority: { type: "string", enum: ["P1", "P2", "P3", "P4"], description: "cases: one priority" },
    months: { type: "integer", description: "agreements: only agreements whose renewal notice date or current term end falls within this many months from today (e.g. 6)" },
  },
  ["action"],
);

// ---------------- query_network: the app's live records ----------------

function ticketItem(ctx, t) {
  const due = hoursLeft(t.frtDueAt);
  return {
    ref: ctx.cite({ label: `QNBN operations · Ticket ${t.id}`, title: `${t.id} · ${t.priority} · ${clip(t.title, 90)}`, detail: [t.clientName, t.status === "open" ? (due == null ? "open" : due >= 0 ? `repair due in ${due} h` : `${Math.abs(due)} h past the repair deadline`) : `restored ${when(t.restoredAt)}`, t.creditQar ? `credit ${qar(t.creditQar)}` : null].filter(Boolean).join(" · ") }),
    id: t.id,
    priority: t.priority,
    client: t.clientName,
    title: ctx.data(t.title, 120),
    status: t.status,
    cause: CAUSES[t.cause] ?? t.cause,
    sla: t.slaProfile,
    opened: when(t.openedAt),
    repairDue: when(t.frtDueAt),
    hoursToDeadline: t.status === "open" ? due : null,
    restored: when(t.restoredAt),
    repairHours: t.frtHours ?? null,
    breach: Boolean(t.breach),
    creditQar: t.creditQar ?? 0,
    services: t.services?.length ?? 1,
    incident: t.incident ?? null,
    cable: t.segment ?? null,
  };
}

function orderItem(ctx, o) {
  return {
    ref: ctx.cite({ label: `QNBN operations · Order ${o.id}`, title: `${o.id} · ${clip(o.title, 90)}`, detail: [o.clientName, o.stage, o.status === "open" ? `committed ${day(o.committedAt)}` : `ready for service ${day(o.rfsAt)}`, o.atRisk ? "at risk" : null].filter(Boolean).join(" · ") }),
    id: o.id,
    client: o.clientName,
    title: ctx.data(o.title, 120),
    product: o.product,
    stage: o.stage,
    status: o.status,
    ordered: day(o.orderedAt),
    committed: day(o.committedAt),
    readyForService: day(o.rfsAt),
    supplyWorkingDays: o.supplyDays ?? null,
    onTime: o.onTime ?? null,
    atRisk: Boolean(o.atRisk || (o.status === "open" && at(o.committedAt) < Date.now())),
    firstYearQar: o.quoteQar ?? null,
    channel: o.channel ?? null,
  };
}

function serviceItem(ctx, s) {
  return {
    ref: ctx.cite({ label: `QNBN operations · Service ${s.id}`, title: `${s.id} · ${clip(s.name, 90)}`, detail: [s.clientName, s.product, s.status, s.criticality, `${qar(s.mrc)} a month`, s.protected || s.protection?.length ? "diverse route" : null].filter(Boolean).join(" · ") }),
    id: s.id,
    client: s.clientName,
    name: ctx.data(s.name, 120),
    product: s.product,
    status: s.status,
    criticality: s.criticality,
    sla: s.sla,
    mrcQar: s.mrc,
    distanceKm: s.distanceKm ?? null,
    diverseRoute: Boolean(s.protected || s.protection?.length),
    region: s.region ?? null,
    activated: day(s.activatedOn),
  };
}

const networkRef = (ctx, title, detail) => ctx.cite({ label: "QNBN operations", title, detail });

function complaintItem(ctx, c) {
  return {
    ref: ctx.cite({ label: `QNBN client service · Complaint ${c.id}`, title: `${c.id} · ${c.clientName} · ${clip(c.subject, 80)}`, detail: [c.status, c.severity, c.categoryLabel, `opened ${when(c.openedAt)}`, c.escalation ? c.escalationLabel : null, c.overdue ? "past its 10 working days" : null].filter(Boolean).join(" · ") }),
    id: c.id,
    client: c.clientName,
    contact: c.contact ? `${c.contact}${c.contactRole ? ` (${c.contactRole})` : ""}` : null,
    channel: c.channel,
    category: c.categoryLabel,
    severity: c.severity,
    status: c.status,
    subject: ctx.data(c.subject, 140),
    opened: when(c.openedAt),
    openedOn: day(c.openedAt),
    acknowledged: when(c.acknowledgedAt),
    resolveBy: day(c.resolveDueAt),
    resolved: when(c.resolvedAt),
    escalation: c.escalation ? c.escalationLabel : null,
    owner: c.ownerName,
    related: c.related ? `${c.relatedType} ${c.related}` : null,
    ageDays: c.ageDays,
  };
}

function invoiceItem(ctx, i) {
  return {
    ref: ctx.cite({ label: `QNBN billing · Invoice ${i.id}`, title: `${i.id} · ${i.clientName} · ${i.period} · ${qar(i.total)}`, detail: [i.status, i.balance > 0.5 ? `${qar(i.balance)} to pay` : "paid", `due ${day(i.dueAt)}`, i.daysOverdue ? `${i.daysOverdue} days overdue` : null, i.dispute ? `dispute ${i.dispute}` : null].filter(Boolean).join(" · ") }),
    id: i.id,
    client: i.clientName,
    period: i.period,
    issued: day(i.issuedAt),
    due: day(i.dueAt),
    totalQar: i.total,
    paidQar: i.paid,
    balanceQar: i.balance,
    status: i.status,
    daysOverdue: i.daysOverdue,
    dispute: i.dispute,
    lastPayment: day(i.lastPaymentAt),
  };
}

/**
 * A client's representative as the AI may use them: key is how a plan reaches them (an email, a text or a call), and
 * their email and phone show only to people allowed to contact them.
 */
function repItem(ctx, r) {
  return { key: r.contactKey ?? `rep:${r.id}`, name: r.name, role: r.role, primary: r.primary, ...(ctx.contactDetails ? { email: r.email, phone: r.phone } : {}) };
}

function agreementItem(ctx, a) {
  const primary = a.client ? (representativesOf(a.client).find((r) => r.primary) ?? representativesOf(a.client)[0]) : null;
  return {
    ref: ctx.cite({ label: `QNBN contracts · ${a.id}`, title: `${a.id} · ${clip(a.title, 90)}`, detail: [a.status, a.termEndAt ? `term ends ${day(a.termEndAt)}` : null, a.noticeByAt ? `notice by ${day(a.noticeByAt)}` : null, a.monthlyValue ? `${qar(a.monthlyValue)} a month` : null].filter(Boolean).join(" · ") }),
    id: a.id,
    type: a.type === "msfa" ? "Master Services Framework Agreement" : "Sub-framework agreement",
    client: a.clientName,
    clientId: a.client ?? null,
    representative: primary ? repItem(ctx, primary) : null,
    status: a.status,
    commenced: day(a.commencedAt),
    termEnds: day(a.termEndAt),
    noticeBy: day(a.noticeByAt),
    daysToNotice: a.daysToNotice,
    renewals: a.renewals ?? null,
    slaProfile: a.slaProfile,
    services: a.services,
    monthlyQar: a.monthlyValue,
    qnbnRepresentative: a.qnbnRepresentative,
    clientRepresentative: a.clientRepresentative,
  };
}

function workItem(ctx, w) {
  const window = `${when(w.windowStartAt)} to ${new Date(w.windowEndAt).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: config.hotel.timeZone || "Asia/Qatar" })}`;
  return {
    ref: ctx.cite({ label: `QNBN operations · Planned works ${w.id}`, title: `${w.id} · ${clip(w.title, 90)}`, detail: [w.status, window, `${w.noticeWorkingDays} working days' notice`, `${plural(w.clients?.length ?? 0, "client")} · ${plural(w.servicesAffected ?? 0, "service")}`, w.shortNotice ? "short notice" : null].filter(Boolean).join(" · ") }),
    id: w.id,
    title: ctx.data(w.title, 120),
    status: w.status,
    window,
    notified: when(w.notifiedAt),
    noticeWorkingDays: w.noticeWorkingDays,
    shortNotice: Boolean(w.shortNotice),
    emergency: Boolean(w.emergency),
    clientsAffected: w.clients?.length ?? 0,
    servicesAffected: w.servicesAffected ?? 0,
    servicesDownExpected: w.servicesDown ?? 0,
    clientNames: w.clientNames,
    outcome: w.outcome,
    overranMin: w.overranMin || null,
  };
}

async function queryNetwork(args, ctx) {
  const view = oneOf(args.view, VIEWS, "overview");
  const client = args.client ? findClient(args.client) : null;
  if (args.client && !client && !["clients", "quote"].includes(view)) return failure(`No QNBN client matches “${clip(args.client, 40)}”. Try its short name (e.g. Ooredoo, MoI, HMC) or view clients.`);

  if (view === "overview") {
    const o = qnbn.overview();
    const ref = networkRef(ctx, `The network today: ${plural(o.services.active, "active service")}, ${plural(o.tickets.open, "open ticket")}`, `${qar(o.mrcQar)} a month · R5 ${pct(o.qos.r5.value)} · R6 ${pct(o.qos.r6.value)} · ${plural(o.orders.open, "order")} in flight · ${o.availability30}% availability (30 days)`);
    const open = qnbn.tickets({ status: "open", limit: 12 }).items.map((t) => ticketItem(ctx, t));
    return {
      output: { ref, at: when(o.at), services: o.services, clients: o.clients, monthlyRecurringQar: o.mrcQar, availability30DaysPct: o.availability30, qos90Days: { r5SupplyTime: o.qos.r5, r6FaultRepair: o.qos.r6, creditsQar: o.qos.contractual.creditsQar, breaches: o.qos.contractual.breaches }, tickets: o.tickets, orders: o.orders, majorIncidents90Days: o.incidents90, digging: o.permits, faultCauses90Days: o.causes90.slice(0, 8), revenueByProduct: o.products.slice(0, 8).map((p) => ({ product: p.product, name: p.name, services: p.services, mrcQar: p.mrc })), topClients: o.topClients.slice(0, 6).map((c) => ({ name: c.name, sector: c.sector, mrcQar: c.mrc })), openTickets: open },
      rows: open.length,
      visuals: [
        kpiTiles("QNBN today", [
          { label: "Active services", value: o.services.active, tone: "info", hint: `${o.clients} clients · ${o.services.critical} critical` },
          { label: "Monthly recurring revenue", value: o.mrcQar, format: "qar", tone: "ai" },
          { label: "Availability (30 days)", value: o.availability30, format: "pct", tone: o.availability30 >= 99.9 ? "ok" : "warn" },
          { label: "Open trouble tickets", value: o.tickets.open, tone: o.tickets.byPriority?.P1 ? "bad" : o.tickets.open ? "warn" : "ok", hint: Object.entries(o.tickets.byPriority ?? {}).filter(([, n]) => n).map(([p, n]) => `${n} ${p}`).join(" · ") || null },
          { label: "R6 fault repair", value: o.qos.r6.value, format: "ratio", tone: o.qos.r6.value >= o.qos.r6.target ? "ok" : "bad", hint: `target ${pct(o.qos.r6.target, 0)} under 24 working hours` },
          { label: "Orders in flight", value: o.orders.open, tone: o.orders.atRisk ? "warn" : "ok", hint: `${o.orders.atRisk} at risk` },
        ]),
        donutOf("Monthly recurring revenue by product", o.products.slice(0, 8).map((p) => [p.name, p.mrc]), { label: "Product", value: "MrcQar", format: "qar" }),
        barsOf("Fault causes · last 90 days", o.causes90.map((c) => [c.label ?? CAUSES[c.cause] ?? c.cause, c.count]), { label: "Cause", value: "Faults", limit: 8 }),
        table("Open trouble tickets", open.map((t) => ({ Ticket: t.id, Priority: t.priority, Client: t.client, Title: clip(t.title, 60), DueInHours: t.hoursToDeadline }))),
      ],
      args: "overview",
    };
  }

  if (view === "clients") {
    const list = qnbn.clients({ q: args.search || args.client || "" });
    const ref = networkRef(ctx, `${plural(list.length, "client")}${args.search ? ` matching “${clip(args.search, 30)}”` : ""}`, `${qar(list.reduce((s, c) => s + c.mrcQar, 0))} a month in all`);
    const items = list.slice(0, 25).map((c) => ({ name: c.name, id: c.id, sector: c.sector, sla: c.slaLabel, services: c.services, mrcQar: c.mrcQar, openTickets: c.openTickets, openOrders: c.openOrders, availability30Pct: c.availability30 }));
    return { output: { ref, total: list.length, clients: items }, rows: list.length, visual: table("Clients", items.map((c) => ({ Client: c.name, Sector: c.sector, Services: c.services, MrcQar: c.mrcQar, OpenTickets: c.openTickets })), { formats: { MrcQar: "qar" } }), args: args.search || "all" };
  }

  if (view === "client") {
    if (!client) return failure("Name the client (its name, short name or ID).");
    const c = qnbn.client(client.id);
    const ref = ctx.cite({ label: `QNBN operations · ${c.name}`, title: `${c.name}: ${plural(c.services, "service")}, ${qar(c.mrcQar)} a month`, detail: `${c.sector} · ${c.slaLabel} · ${plural(c.openTickets, "open ticket")} · ${plural(c.openOrders, "open order")} · ${c.availability30}% availability (30 days)` });
    const tickets = c.tickets.slice(0, 8).map((t) => ticketItem(ctx, { ...t, clientName: c.name }));
    const orders = c.orders.slice(0, 6).map((o) => orderItem(ctx, { ...o, clientName: c.name }));
    return {
      output: { ref, client: { name: c.name, sector: c.sector, type: c.type, sla: c.slaLabel, since: c.since, openTickets: c.openTickets, p1Tickets: c.p1, openComplaints: c.openComplaints ?? 0, outstandingQar: c.outstandingQar ?? 0, overdueQar: c.overdueQar ?? 0, services: c.services, pending: c.pending, criticalServices: c.critical, mrcQar: c.mrcQar, availability30DaysPct: c.availability30 }, products: c.products, sla90Days: { creditsQar: c.sla.credits90, breaches: c.sla.breaches90, faultsRepaired: c.sla.frt90 }, revenueLast3Months: c.revenue.slice(-3), people: representativesOf(c.id).map((r) => repItem(ctx, r)), majorIncidents: c.incidents.slice(-3).map((i) => ({ id: i.id, title: ctx.data(i.title, 100), opened: when(i.openedAt), hours: i.durationH ?? null })), opportunities: c.opportunities.slice(0, 4).map((o) => ({ id: o.id, title: ctx.data(o.title, 90), valueQar: o.value ?? null, stage: o.stage ?? null, probability: o.probability ?? null })), tickets, orders },
      rows: 1 + tickets.length + orders.length,
      visuals: [
        kpiTiles(c.name, [
          { label: "Active services", value: c.services, tone: "info", hint: `${c.critical} critical · ${c.slaLabel}` },
          { label: "Monthly recurring", value: c.mrcQar, format: "qar", tone: "ai" },
          { label: "Availability (30 days)", value: c.availability30, format: "pct", tone: c.availability30 >= 99.9 ? "ok" : "warn" },
          { label: "Open tickets", value: c.openTickets, tone: c.p1 ? "bad" : c.openTickets ? "warn" : "ok", hint: c.p1 ? `${c.p1} P1` : null },
          { label: "Open complaints", value: c.openComplaints ?? 0, tone: c.openComplaints ? "warn" : "ok" },
          { label: "Overdue", value: c.overdueQar ?? 0, format: "qar", tone: c.overdueQar ? "bad" : "ok", hint: c.outstandingQar ? `${qar(c.outstandingQar)} outstanding` : null },
        ]),
        donutOf(`${c.short}: monthly charges by product`, c.products.map((p) => [p.name, p.mrc]), { label: "Product", value: "MrcQar", format: "qar" }),
        table(`${c.short}: services by product`, c.products.map((p) => ({ Product: p.name, Services: p.services, MrcQar: p.mrc })), { formats: { MrcQar: "qar" } }),
      ],
      args: c.name,
    };
  }

  if (view === "services") {
    const status = oneOf(args.status, ["active", "pending", "ceased", "all"], "active");
    const r = qnbn.services({ client: client?.id ?? "", product: args.product ?? "", status: status === "all" ? "" : status, criticality: args.criticality ?? "", segment: args.cable ?? "", q: args.search ?? "", limit: 25 });
    const ref = networkRef(ctx, `${plural(r.total, "fibre service")}${client ? ` for ${client.name}` : ""}${args.cable ? ` over ${args.cable}` : ""}`, [status, args.product, args.criticality].filter(Boolean).join(" · "));
    const items = r.items.map((s) => serviceItem(ctx, s));
    return { output: { ref, total: r.total, shown: items.length, services: items }, rows: r.total, visual: table("Fibre services", items.map((s) => ({ Service: s.id, Client: s.client, Product: s.product, Criticality: s.criticality, MrcQar: s.mrcQar }))), args: [client?.short, args.product, args.cable].filter(Boolean).join(" · ") || status };
  }

  if (view === "service") {
    const s = qnbn.service(String(args.id ?? "").trim().toUpperCase());
    if (!s) return failure(`No service ${clip(args.id, 30)}.`);
    const item = serviceItem(ctx, s);
    return { output: { ...item, route: s.pathNames, diverseRoute: s.protectionNames, aEnd: s.aEndName, bEnd: s.bEndName, tariff: s.tariff, availability90DaysPct: s.availability90, recentTickets: (s.tickets ?? []).slice(-5).map((t) => ({ id: t.id, priority: t.priority, opened: when(t.openedAt), status: t.status, creditQar: t.creditQar ?? 0 })) }, rows: 1, args: s.id };
  }

  if (view === "tickets") {
    const status = oneOf(args.status, ["open", "resolved", "all"], "open");
    const r = qnbn.tickets({ status: status === "all" ? "" : status, priority: args.priority ?? "", client: client?.id ?? "", days: args.days ?? (status === "open" ? 0 : 30), limit: 25 });
    const items = r.items.map((t) => ticketItem(ctx, t));
    // Every matching ticket for the figures (the list shows the first 25): the model gets the same totals the tiles show.
    const all = qnbn.tickets({ status: status === "all" ? "" : status, priority: args.priority ?? "", client: client?.id ?? "", days: args.days ?? (status === "open" ? 0 : 30), limit: 5000 }).items;
    const urgent = all.filter((t) => t.priority === "P1" || t.priority === "P2").length;
    const tight = all.filter((t) => t.status === "open" && hoursLeft(t.frtDueAt) != null && hoursLeft(t.frtDueAt) < 4).length;
    const breaches = all.filter((t) => t.breach).length;
    const allCredits = all.reduce((s, t) => s + (t.creditQar ?? 0), 0);
    const byCause = all.reduce((m, t) => ({ ...m, [t.causeLabel ?? t.cause ?? "Other"]: (m[t.causeLabel ?? t.cause ?? "Other"] ?? 0) + 1 }), {});
    const byPriority = all.reduce((m, t) => ({ ...m, [t.priority]: (m[t.priority] ?? 0) + 1 }), {});
    const ref = networkRef(ctx, `${plural(r.total, `${status === "all" ? "" : `${status} `}trouble ticket`)}${client ? ` for ${client.name}` : ""}`, [args.priority, args.days ? `last ${args.days} days` : null, allCredits ? `${qar(allCredits)} in credits` : null].filter(Boolean).join(" · "));
    const visuals = [
      kpiTiles(`${status === "all" ? "Trouble tickets" : `${status[0].toUpperCase()}${status.slice(1)} trouble tickets`}${client ? ` · ${client.short}` : ""}`, [
        { label: status === "open" ? "Open tickets" : "Tickets", value: r.total, tone: "info" },
        { label: "P1 and P2", value: urgent, tone: all.some((t) => t.priority === "P1") ? "bad" : urgent ? "warn" : "ok" },
        status === "resolved" ? { label: "SLA breaches", value: breaches, tone: breaches ? "bad" : "ok" } : { label: "Repair clock under 4 h", value: tight, tone: tight ? "bad" : "ok" },
        { label: "Service credits", value: allCredits, format: "qar", tone: allCredits ? "warn" : "ok" },
      ]),
      donutOf("By cause", Object.entries(byCause), { label: "Cause", value: "Tickets" }),
      table("Trouble tickets", items.map((t) => ({ Ticket: t.id, Priority: t.priority, Client: t.client, Status: t.status, Opened: t.opened, DueInHours: t.hoursToDeadline, CreditQar: t.creditQar }))),
    ];
    const totals = { p1AndP2: urgent, ...(status === "resolved" ? { slaBreaches: breaches } : { repairClockUnder4Hours: tight }), serviceCreditsQar: allCredits, byPriority, byCause };
    return { output: { ref, total: r.total, shown: items.length, totals, tickets: items }, rows: r.total, visuals, args: [status, args.priority, client?.short].filter(Boolean).join(" · ") };
  }

  if (view === "ticket") {
    const t = qnbn.ticket(String(args.id ?? "").trim().toUpperCase());
    if (!t) return failure(`No ticket ${clip(args.id, 30)}.`);
    return { output: { ...ticketItem(ctx, t), description: ctx.data(t.description, 400), detectedBy: t.detectedBy ?? null, resolution: ctx.data(t.resolution, 200) || null, closure: t.closure ?? null, faultAtKm: t.otdrKm ?? null, expectedRestore: when(t.expectedRestoreAt) }, rows: 1, args: t.id };
  }

  if (view === "orders") {
    const status = oneOf(args.status, ["open", "completed", "cancelled", "all"], "open");
    const r = qnbn.orders({ status: status === "all" ? "" : status, client: client?.id ?? "", limit: 25 });
    const items = r.items.map((o) => orderItem(ctx, o));
    const ref = networkRef(ctx, `${plural(r.total, `${status === "all" ? "" : `${status} `}service order`)}${client ? ` for ${client.name}` : ""}`, `${items.filter((o) => o.atRisk).length} at risk · ${qar(items.reduce((s, o) => s + (o.firstYearQar ?? 0), 0))} first-year value shown`);
    const stages = Object.fromEntries(ORDER_STAGES.map((s) => [s, r.items.filter((o) => o.stage === s).length]).filter(([, n]) => n));
    return { output: { ref, total: r.total, byStage: stages, orders: items }, rows: r.total, visual: table("Service orders", items.map((o) => ({ Order: o.id, Client: o.client, Stage: o.stage, Committed: o.committed, AtRisk: o.atRisk, FirstYearQar: o.firstYearQar })), { formats: { FirstYearQar: "qar" } }), args: [status, client?.short].filter(Boolean).join(" · ") };
  }

  if (view === "order") {
    const o = qnbn.order(String(args.id ?? "").trim().toUpperCase());
    if (!o) return failure(`No order ${clip(args.id, 30)}.`);
    return { output: { ...orderItem(ctx, o), product: o.productName, stages: o.stagesAll, aEnd: o.aEnd ?? null, bEnd: o.bEnd ?? null, stagesDone: (o.stages ?? []).slice(-10).map((h) => ({ stage: h.stage, at: day(h.at) })) }, rows: 1, args: o.id };
  }

  if (view === "incidents") {
    const list = qnbn.incidents().slice(0, 12);
    const statusOf = (i) => i.status ?? (i.restoredAt && at(i.restoredAt) <= Date.now() ? "resolved" : "open");
    const ref = networkRef(ctx, `${plural(list.length, "major incident")} (newest first)`, list.filter((i) => statusOf(i) === "open").length ? `${list.filter((i) => statusOf(i) === "open").length} open now` : "none open now");
    const items = list.map((i) => ({ ref: ctx.cite({ label: `QNBN operations · Incident ${i.id}`, title: `${i.id} · ${clip(i.title, 90)}`, detail: [statusOf(i), when(i.openedAt), i.durationH ? `${i.durationH} h` : null, i.servicesDown != null ? `${i.servicesDown} services down` : null, i.creditsQar ? `${qar(i.creditsQar)} credits` : null].filter(Boolean).join(" · ") }), id: i.id, title: ctx.data(i.title, 120), status: statusOf(i), cause: CAUSES[i.cause] ?? i.cause ?? null, cable: i.segment ?? null, opened: when(i.openedAt), restored: when(i.restoredAt), hours: i.durationH ?? null, servicesDown: i.servicesDown ?? null, clients: i.clients ?? null, creditsQar: i.creditsQar ?? null, recoveredQar: i.recoveryQar ?? null }));
    const timeline = timelineOf(
      "Major incidents",
      list.map((i) => ({ id: i.id, label: `${i.id} · ${clip(i.title, 70)}`, detail: [i.durationH ? `${i.durationH} h` : null, i.servicesDown != null ? `${i.servicesDown} services down` : null, i.creditsQar ? `${qar(i.creditsQar)} credits` : null].filter(Boolean).join(" · "), start: i.openedAt, end: i.restoredAt, tone: statusOf(i) === "open" ? "bad" : "ok", kind: "incident" })),
    );
    return { output: { ref, incidents: items }, rows: items.length, visuals: [timeline, table("Major incidents", items.map((i) => ({ Incident: i.id, Opened: i.opened, Hours: i.hours, ServicesDown: i.servicesDown, CreditsQar: i.creditsQar })))], args: "incidents" };
  }

  if (view === "qos") {
    const now = Date.now();
    const q = args.days ? qnbn.qos({ from: now - args.days * 86_400_000, to: now }) : qnbn.qos();
    const ref = networkRef(ctx, `CRA quality of service ${args.days ? `over the last ${args.days} days` : "this quarter"}: R5 ${pct(q.r5.value)}, R6 ${pct(q.r6.value)}`, `R5 target ${pct(q.r5.target, 0)} (${plural(q.r5.orders, "order")}) · R6 target ${pct(q.r6.target, 0)} under 24 working hours and ${pct(q.r6.target2, 0)} under 48 (${plural(q.r6.faults, "fault")}) · ${qar(q.contractual.creditsQar)} credits · ${q.availability}% availability`);
    return { output: { ref, from: day(q.from), to: day(q.to), r5: q.r5, r6: q.r6, contractual: q.contractual, availabilityPct: q.availability, rules: SLA.source }, rows: 1, args: args.days ? `${args.days} days` : "this quarter" };
  }

  if (view === "revenue") {
    const months = qnbn.revenue({ client: client?.id ?? "", months: 12 });
    const ref = networkRef(ctx, `Revenue month by month${client ? ` for ${client.name}` : ""}`, `last month ${qar(months.at(-2)?.mrc)} recurring, ${qar(months.at(-2)?.credits)} credits`);
    return { output: { ref, months }, rows: months.length, visual: { type: "column", title: `Monthly recurring revenue${client ? ` · ${client.short}` : ""}`, columns: [{ name: "Month", type: "string" }, { name: "MrcQar", type: "int" }, { name: "CreditsQar", type: "int" }], rows: months.map((m) => ({ Month: m.month, MrcQar: m.mrc, CreditsQar: m.credits })), x: "Month", y: ["MrcQar"], formats: { MrcQar: "qar", CreditsQar: "qar" } }, args: client?.short ?? "all" };
  }

  if (view === "permits") {
    const list = qnbn.permits({ state: "active" }).concat(qnbn.permits({ state: "upcoming" })).sort((a, b) => b.risk - a.risk).slice(0, 15);
    const ref = networkRef(ctx, `${plural(list.length, "dig permit")} near QNBN's cables, active or coming`, `${list.filter((p) => p.risk >= 0.7).length} high risk`);
    const items = list.map((p) => ({ id: p.id, holder: p.holder, authority: p.authority ?? null, works: ctx.data(p.project, 100), cable: p.segment, state: p.state, starts: day(p.startsAt), ends: day(p.endsAt), riskPct: Math.round(p.risk * 100) }));
    return { output: { ref, permits: items }, rows: items.length, visuals: [permitsMap(list), table("Dig permits near the cables", items.map((p) => ({ Permit: p.id, Holder: p.holder, Cable: p.cable, State: p.state, RiskPct: p.riskPct })))], args: "permits" };
  }

  if (view === "crews") {
    const jobs = qnbn.jobs({ days: args.days ?? 7 });
    const ref = networkRef(ctx, `${plural(jobs.length, "field job")} in the last ${args.days ?? 7} days`, `${jobs.filter((j) => j.status !== "done").length} not finished`);
    const items = jobs.slice(-15).reverse().map((j) => ({ id: j.id, crew: j.crew, contractor: j.contractor ?? null, kind: j.kind, work: j.type, ticket: j.ticket ?? null, order: j.order ?? null, region: j.region ?? null, status: j.status, dispatched: when(j.dispatchedAt), arrived: when(j.arrivedAt), completed: when(j.completedAt) }));
    return { output: { ref, jobs: items }, rows: jobs.length, args: `${args.days ?? 7} days` };
  }

  if (view === "quote") {
    const product = args.product ?? "P2P-2";
    let q;
    try {
      q = qnbn.quote({ product, distanceKm: Number(args.distance_km) || 0, connections: args.connections ?? 1, education: Boolean(client?.education) });
    } catch (error) {
      return failure(error.message);
    }
    const ref = ctx.cite({ label: "QNBN operations · Published tariffs", title: `${product} quote: ${qar(q.mrc)} a month, ${qar(q.nrc)} set-up`, detail: `${q.name} · tariff ${q.tariff}${q.band ? ` · ${q.band}` : ""}${q.demoPrice ? " · demo price" : ""}${q.projectAnalysis ? " · over 30 km: project analysis" : ""}` });
    return { output: { ref, ...q }, rows: q.lines?.length ?? 1, args: `${product} ${args.distance_km ?? 0} km` };
  }

  if (view === "feasibility") {
    if (!args.from || !args.to) return failure("Give both ends (from and to).");
    const f = qnbn.feasibility({ from: args.from, to: args.to, product: args.product ?? "P2P-2", connections: args.connections ?? 1, client: client?.id ?? "" });
    if (f.error) return failure(f.error);
    const ref = ctx.cite({ label: "QNBN operations · Feasibility", title: `${f.from.name} to ${f.to.name}: ${f.feasible ? "feasible" : "no route on cables that are up"}`, detail: [f.route ? `${f.route.km} km over ${plural(f.route.segments.length, "cable")}` : null, f.diverse ? `diverse route ${f.diverse.km} km` : "no diverse route", f.leadTime, f.quote ? `${qar(f.quote.mrc)} a month` : null].filter(Boolean).join(" · ") });
    return { output: { ref, ...f }, rows: 1, args: `${f.from.name} → ${f.to.name}` };
  }

  if (view === "impact") {
    const down = (Array.isArray(args.cables) && args.cables.length ? args.cables : (networkTwin.downSegments?.() ?? [])).map((s) => String(s).trim().toUpperCase()).filter(Boolean).slice(0, 12);
    if (!down.length) return { output: { ref: networkRef(ctx, "No cable is down on the network now", "Name cables (segment IDs) to see what a cut would take out"), down: [] }, rows: 0, args: "none down" };
    const impact = qnbn.impactOf(down);
    const ref = networkRef(ctx, `${down.join(", ")} down: ${plural(impact.services.down, "service")} out`, `${plural(impact.clients.length, "client")} · ${impact.services.rerouted} on their diverse route · ${qar(impact.mrcAffectedQar)} a month of charges affected · credits ${qar(impact.creditsIfRestoredIn["8h"])} if restored in 8 h`);
    const { serviceIds, ...rest } = impact;
    const cutNow = down.every((id) => (networkTwin.downSegments?.() ?? []).includes(id));
    const visuals = [cutImpact(down, { label: down.join(" + "), cutNow }).visual, cablesMap(down), table("Clients hit", (impact.clients ?? []).slice(0, 20).map((c) => ({ Client: c.name, Down: c.down, Rerouted: c.rerouted, Critical: c.critical, MrcQar: c.mrcQar })), { formats: { MrcQar: "qar" } })];
    return { output: { ref, cables: down, ...rest, clients: impact.clients.slice(0, 15), serviceIds: serviceIds.slice(0, 20) }, rows: impact.clients?.length ?? 0, visuals, args: down.join(", ") };
  }
  if (view === "complaints") {
    const st = lower(args.status);
    const filters = { days: Number(args.days) || 0, client: client?.id ?? "", category: args.category ?? "", severity: args.severity ?? "", limit: 40 };
    if (st === "open") filters.open = true;
    else if (st && st !== "all") filters.status = args.status;
    else if (!st && !filters.days) filters.open = true;
    const r = qnbn.complaints(filters);
    const scope = [filters.days ? `registered in the last ${filters.days} days` : filters.open ? "open" : st || "all", client ? `for ${client.name}` : null, args.category ? COMPLAINT_CATEGORIES[args.category]?.label : null].filter(Boolean).join(" ");
    const ref = networkRef(ctx, `${plural(r.total, "complaint")} ${scope}`, `${r.open} open · ${r.overdue} past 10 working days · ${r.escalated} escalated · by status: ${Object.entries(r.byStatus).map(([k, v]) => `${k} ${v}`).join(", ") || "none"}`);
    const items = r.items.map((c) => complaintItem(ctx, c));
    const severe = (r.bySeverity?.High ?? 0) + (r.bySeverity?.Critical ?? 0);
    const visuals = [
      kpiTiles(`Complaints ${scope}`, [
        { label: "Complaints", value: r.total, tone: "info", hint: scope },
        { label: "Still open", value: r.open, tone: r.open ? "warn" : "ok" },
        { label: "Past 10 working days", value: r.overdue, tone: r.overdue ? "bad" : "ok", hint: "the resolution target" },
        { label: "Escalated", value: r.escalated, tone: r.escalated ? "bad" : "ok" },
        { label: "High or critical", value: severe, tone: r.bySeverity?.Critical ? "bad" : severe ? "warn" : "ok" },
      ]),
      donutOf("By category", Object.entries(r.byCategory).map(([k, v]) => [COMPLAINT_CATEGORIES[k]?.label ?? k, v]), { label: "Category", value: "Complaints" }),
      table("Complaints", items.map((c) => ({ Complaint: c.id, Client: c.client, Category: c.category, Severity: c.severity, Status: c.status, Opened: c.openedOn }))),
    ];
    return { output: { ref, total: r.total, open: r.open, overdue: r.overdue, escalated: r.escalated, byStatus: r.byStatus, byCategory: Object.fromEntries(Object.entries(r.byCategory).map(([k, v]) => [COMPLAINT_CATEGORIES[k]?.label ?? k, v])), bySeverity: r.bySeverity, byChannel: r.byChannel, complaints: items }, rows: r.total, visuals, args: scope };
  }

  if (view === "complaint") {
    const c = args.id ? qnbn.complaint(String(args.id).trim().toUpperCase()) : null;
    if (!c) return failure(`No complaint ${clip(args.id, 20) || "given"}: use its ID (CMP-…) or view complaints.`);
    const item = complaintItem(ctx, c);
    return { output: { ...item, description: ctx.data(c.description, 600), contactRole: c.contactRole, ackDue: when(c.ackDueAt), resolveBy: when(c.resolveDueAt), escalations: c.escalations.map((e) => ({ level: e.to, at: when(e.at) })), rootCause: c.rootCause, resolution: c.resolution ? ctx.data(c.resolution, 300) : null, compensation: c.compensation, satisfaction: c.satisfaction, relatedRecord: c.relatedRecord, accountManager: c.accountManager, history: (c.log ?? []).slice(-6).map((l) => ({ at: when(l.at), action: l.action, by: l.by })) }, rows: 1, args: c.id };
  }

  if (view === "complaint_stats") {
    const days = Number(args.days) || 90;
    const r = qnbn.complaintStats({ days });
    const ref = networkRef(ctx, `Complaint handling, last ${days} days: ${plural(r.total, "complaint")}`, `${r.open} open · acknowledged within 1 working day ${pct(r.ackWithin1WorkingDay)} · resolved within 10 working days ${pct(r.resolvedWithin10WorkingDays)} · ${r.escalated} escalated · CSAT ${r.csat ?? "n/a"} of 5`);
    const visuals = [
      kpiTiles(`Complaint handling · last ${days} days`, [
        { label: "Complaints", value: r.total, tone: "info", hint: `${r.last7Days} in the last 7 days · ${r.open} open` },
        { label: "Acknowledged in 1 working day", value: r.ackWithin1WorkingDay, format: "ratio", tone: r.ackWithin1WorkingDay >= 0.95 ? "ok" : "warn" },
        { label: "Resolved in 10 working days", value: r.resolvedWithin10WorkingDays, format: "ratio", tone: r.resolvedWithin10WorkingDays >= 0.9 ? "ok" : "warn" },
        { label: "Escalated", value: r.escalated, tone: r.escalated ? "warn" : "ok", hint: r.referredByCra ? `${r.referredByCra} referred by the CRA` : null },
        { label: "Client satisfaction", value: r.csat, format: "num1", unit: "/ 5", tone: r.csat >= 4 ? "ok" : "warn" },
        { label: "Average time to resolve", value: r.avgResolveDays, format: "num1", unit: "days", tone: "info" },
      ]),
      donutOf(`By category · last ${days} days`, r.byCategory.map((x) => [x.label, x.count]), { label: "Category", value: "Complaints" }),
      barsOf("By client", (r.byClient ?? []).map((x) => [x.name, x.count]), { label: "Client", value: "Complaints", limit: 10 }),
    ];
    return { output: { ref, ...r, rules: undefined }, rows: r.total, visuals, args: `${days} days` };
  }

  if (view === "billing") {
    const b = qnbn.billing({ client: client?.id ?? "" });
    const ref = networkRef(ctx, `Receivables${client ? ` · ${client.name}` : ""}: ${qar(b.outstandingQar)} outstanding, ${qar(b.overdueQar)} overdue`, `${b.overdueInvoices} overdue invoices · DSO ${b.dsoDays ?? "n/a"} days · last run ${b.lastRun.period} ${qar(b.lastRun.billedQar)} · next invoices ${day(b.nextRun.issueAt)} · ${b.disputesOpen} open billing disputes (${qar(b.disputedQar)})`);
    return { output: { ref, ...b, nextRun: { period: b.nextRun.period, cutOff: day(b.nextRun.cutoffAt), invoicesIssued: day(b.nextRun.issueAt), due: day(b.nextRun.dueAt) }, rules: "Invoices monthly (cut-off on the 27th), due 30 days after issue, late-payment charges from the 15th day after the due date, disputes notified within 30 days of the invoice." }, rows: b.topOverdue.length, visuals: [
      kpiTiles(`Receivables${client ? ` · ${client.short}` : ""}`, [
        { label: "Outstanding", value: b.outstandingQar, format: "qar", tone: "info" },
        { label: "Overdue", value: b.overdueQar, format: "qar", tone: b.overdueQar ? "bad" : "ok", hint: `${plural(b.overdueInvoices, "invoice")}` },
        { label: "Days sales outstanding", value: b.dsoDays, format: "num1", unit: "days", tone: b.dsoDays > 45 ? "bad" : b.dsoDays > 35 ? "warn" : "ok" },
        { label: "Collected in 30 days", value: b.collected30Qar, format: "qar", tone: "ok" },
        { label: "Open billing disputes", value: b.disputesOpen, tone: b.disputesOpen ? "warn" : "ok", hint: `${qar(b.disputedQar)} disputed` },
      ]),
      { type: "column", title: `Receivables by age${client ? ` · ${client.short}` : ""}`, columns: [{ name: "Age", type: "string" }, { name: "Qar", type: "int" }], rows: Object.entries(b.aging).map(([k, v]) => ({ Age: k === "current" ? "Not yet due" : `${k} days overdue`, Qar: v })), x: "Age", y: ["Qar"], formats: { Qar: "qar" } },
      client ? null : barsOf("Most overdue", b.topOverdue.map((x) => [x.name, x.overdueQar]), { label: "Client", value: "OverdueQar", format: "qar", limit: 8 }),
    ], args: client?.short ?? "all" };
  }

  if (view === "invoices") {
    const st = lower(args.status);
    // open = every unpaid invoice (overdue and disputed ones too); paid = nothing left to pay.
    const r = qnbn.invoices({ client: client?.id ?? "", period: args.period ?? "", status: ["overdue", "disputed", "part paid"].includes(st) ? st : "", open: st === "open" ? true : st === "paid" ? false : null, limit: 30 });
    const ref = networkRef(ctx, `${plural(r.total, "invoice")}${client ? ` for ${client.name}` : ""}${args.period ? ` for ${args.period}` : ""}${st && st !== "all" ? ` (${st})` : ""}`, `${qar(r.balanceQar)} still to pay · ${Object.entries(r.byStatus).map(([k, v]) => `${k} ${v}`).join(", ")}`);
    const items = r.items.map((i) => invoiceItem(ctx, i));
    return { output: { ref, total: r.total, balanceQar: r.balanceQar, byStatus: r.byStatus, invoices: items }, rows: r.total, visual: table("Invoices", items.map((i) => ({ Invoice: i.id, Client: i.client, Period: i.period, TotalQar: i.totalQar, BalanceQar: i.balanceQar, Status: i.status, Due: i.due })), { formats: { TotalQar: "qar", BalanceQar: "qar" } }), args: [client?.short, args.period, st].filter(Boolean).join(" ") || "latest" };
  }

  if (view === "invoice") {
    const inv = args.id ? qnbn.invoice(String(args.id).trim().toUpperCase()) : null;
    if (!inv) return failure(`No invoice ${clip(args.id, 20) || "given"}: use its ID (INV-…) or view invoices.`);
    const item = invoiceItem(ctx, inv);
    return { output: { ...item, lines: inv.lines.map((l) => ({ line: l.label, services: l.services ?? null, amountQar: l.amount })), payments: inv.payments.map((p) => ({ id: p.id, paid: day(p.at), amountQar: p.amount, remittanceAdvice: p.remittance })), creditNote: inv.creditNote, creditedQar: inv.credited, latePaymentChargeQar: inv.latePaymentCharge }, rows: 1, visual: table(`${inv.id} lines`, inv.lines.map((l) => ({ Line: l.label, AmountQar: l.amount })), { formats: { AmountQar: "qar" } }), args: inv.id };
  }

  if (view === "disputes" || view === "dispute") {
    const r = view === "dispute" ? null : qnbn.disputes({ client: client?.id ?? "", open: lower(args.status) === "all" ? null : true });
    const list = view === "dispute" ? [qnbn.dispute(String(args.id ?? "").trim().toUpperCase())].filter(Boolean) : r.items;
    if (view === "dispute" && !list.length) return failure(`No billing dispute ${clip(args.id, 20) || "given"}: use its ID (BD-…) or view disputes.`);
    const items = list.slice(0, 25).map((x) => ({ ref: ctx.cite({ label: `QNBN billing · Dispute ${x.id}`, title: `${x.id} · ${x.clientName} · ${qar(x.amount)} on ${x.invoice}`, detail: [x.status, x.reasonLabel, `notified ${day(x.noticeAt)}`, x.outcome].filter(Boolean).join(" · ") }), id: x.id, client: x.clientName, invoice: x.invoice, reason: x.reasonLabel, disputedQar: x.amount, invoiceTotalQar: x.invoiceTotal, status: x.status, notified: day(x.noticeAt), negotiationEnds: day(x.negotiationDueAt), outcome: x.outcome, creditQar: x.creditAmount || null, creditNote: x.creditNote, contact: x.contact }));
    const ref = view === "dispute" ? items[0].ref : networkRef(ctx, `${plural(r.total, lower(args.status) === "all" ? "billing dispute" : "open billing dispute")}${client ? ` for ${client.name}` : ""}: ${qar(r.disputedOpenQar)} disputed`, Object.entries(r.byStatus).map(([k, v]) => `${k} ${v}`).join(", ") || "none");
    const escalated = r ? Object.entries(r.byStatus).filter(([k]) => /escalat|cra|referred/i.test(k)).reduce((s, [, v]) => s + v, 0) : 0;
    const visuals = [
      r ? kpiTiles(`Billing disputes${client ? ` · ${client.short}` : ""}`, [
        { label: lower(args.status) === "all" ? "Disputes" : "Open disputes", value: r.total, tone: r.total ? "warn" : "ok" },
        { label: "Amount disputed", value: r.disputedOpenQar, format: "qar", tone: r.disputedOpenQar ? "warn" : "ok", hint: "still open" },
        { label: "Escalated", value: escalated, tone: escalated ? "bad" : "ok", hint: "senior management, CEOs or the CRA" },
      ]) : null,
      r ? donutOf("By status", Object.entries(r.byStatus), { label: "Status", value: "Disputes" }) : null,
      table("Billing disputes", items.map((x) => ({ Dispute: x.id, Client: x.client, Invoice: x.invoice, DisputedQar: x.disputedQar, Status: x.status, Notified: x.notified })), { formats: { DisputedQar: "qar" } }),
    ];
    return { output: { ref, total: r?.total ?? items.length, ...(r ? { disputedOpenQar: r.disputedOpenQar, byStatus: r.byStatus } : {}), disputes: items, rule: "Billing disputes are notified within 30 days of the invoice; the undisputed part is paid on time; 30 days to settle, then senior management, the CEOs and the CRA (framework agreement clauses 7 and 14)." }, rows: items.length, visuals, args: view === "dispute" ? args.id : client?.short ?? "all" };
  }

  if (view === "agreements" || view === "agreement") {
    if (view === "agreement") {
      const a = args.id ? qnbn.agreement(String(args.id).trim().toUpperCase()) : client ? qnbn.agreement(`MSFA-${client.id.replace(/^ACC-/, "")}`) : null;
      if (!a) return failure("Name the agreement (MSFA-… or SFA-…) or the client.");
      const item = agreementItem(ctx, a);
      return { output: { ...item, subAgreements: (a.subAgreements ?? []).map((x) => agreementItem(ctx, x)) }, rows: 1 + (a.subAgreements?.length ?? 0), args: a.id };
    }
    const st = lower(args.status);
    const r = qnbn.agreements({ client: client?.id ?? "", type: client ? "" : "msfa", status: st === "renewal" ? "decision due" : st === "renewing" ? "renewing" : st === "negotiation" ? "negotiation" : st === "active" ? "active" : "" });
    const items = r.items.slice(0, 30).map((a) => agreementItem(ctx, a));
    const ref = networkRef(ctx, `${plural(r.total, "agreement")}${client ? ` with ${client.name}` : " (framework agreements)"}`, `${Object.entries(r.byStatus).map(([k, v]) => `${k} ${v}`).join(", ")} · ${r.renewalsDue.length} renewal decision${r.renewalsDue.length === 1 ? "" : "s"} due`);
    const renewals = timelineOf(
      "Renewal notice dates",
      r.renewalsDue.map((x) => ({ id: x.id, label: `${x.client} · notice by`, detail: `${x.id} · ${x.daysToNotice} days left to decide`, start: x.noticeByAt, tone: x.daysToNotice < 60 ? "bad" : x.daysToNotice < 120 ? "warn" : "info", kind: "renewal" })),
    );
    return { output: { ref, total: r.total, byStatus: r.byStatus, renewalsDue: r.renewalsDue.map((x) => ({ id: x.id, client: x.client, noticeBy: day(x.noticeByAt), daysToNotice: x.daysToNotice })), agreements: items, rule: "Framework agreements run 5 years and renew for 5 unless notice is served a year before expiry; one sub-framework agreement per product family." }, rows: r.total, visuals: [renewals, table("Agreements", items.map((a) => ({ Agreement: a.id, Client: a.client, Status: a.status, TermEnds: a.termEnds, NoticeBy: a.noticeBy, MonthlyQar: a.monthlyQar })), { formats: { MonthlyQar: "qar" } })], args: client?.short ?? st ?? "all" };
  }

  if (view === "works" || view === "work") {
    if (view === "work") {
      const w = args.id ? qnbn.work(String(args.id).trim().toUpperCase()) : null;
      if (!w) return failure("Name the planned works (PW-…) or view works.");
      return { output: { ...workItem(ctx, w), clients: w.clientNames, services: w.services?.length ?? w.servicesAffected, permit: w.permit, crew: w.crew, approvedBy: w.approvedBy }, rows: 1, args: w.id };
    }
    const st = lower(args.status);
    const r = qnbn.works({ client: client?.id ?? "", segment: args.cable ?? "", upcoming: !st || st === "upcoming" ? true : null, status: ["completed", "overran", "cancelled", "notified", "in progress"].includes(st) ? args.status : "", days: Number(args.days) || (st && st !== "upcoming" ? 30 : 0), limit: 25 });
    const items = r.items.map((w) => workItem(ctx, w));
    const ref = networkRef(ctx, `${plural(r.total, "planned works", "planned works")}${!st || st === "upcoming" ? " coming up" : ` (${st})`}${client ? ` affecting ${client.name}` : ""}`, `${r.shortNotice} with less than 10 working days' notice · ${Object.entries(r.byStatus).map(([k, v]) => `${k} ${v}`).join(", ")}`);
    return { output: { ref, total: r.total, shortNotice: r.shortNotice, works: items, rule: "Scheduled maintenance is notified 10 working days ahead (emergency works with less); its interruptions are excused outages." }, rows: r.total, visuals: [...worksVisuals(r.items), table("Planned works", items.map((w) => ({ Works: w.id, Window: w.window, Title: clip(w.title, 60), NoticeDays: w.noticeWorkingDays, Clients: w.clientsAffected, Status: w.status })))], args: st || "upcoming" };
  }

  if (view === "access") {
    const r = qnbn.accessRequests({ client: client?.id ?? "", status: args.status && lower(args.status) !== "all" ? args.status : "", days: Number(args.days) || 30, limit: 25 });
    const items = r.items.map((a) => ({ ref: ctx.cite({ label: `QNBN operations · Access ${a.id}`, title: `${a.id} · ${a.clientName} at ${a.siteName}`, detail: [a.status, when(a.slotStartAt), a.emergency ? "emergency" : null, a.rejectReason].filter(Boolean).join(" · ") }), id: a.id, client: a.clientName, site: a.siteName, purpose: a.purpose, visitors: a.visitors, slot: when(a.slotStartAt), emergency: a.emergency, status: a.status, decidedBy: a.decidedBy, rejectReason: a.rejectReason }));
    const ref = networkRef(ctx, `${plural(r.total, "central office access request")}${client ? ` from ${client.name}` : ""}`, `${r.pending} waiting for a decision · ${Object.entries(r.byStatus).map(([k, v]) => `${k} ${v}`).join(", ")}`);
    const visits = timelineOf(
      "Central office visits",
      r.items.map((a) => ({ id: a.id, label: `${a.id} · ${a.clientName} at ${a.siteName}`, detail: [a.status, a.purpose, a.emergency ? "emergency" : null].filter(Boolean).join(" · "), start: a.slotStartAt, end: a.slotEndAt, tone: a.status === "Rejected" ? "bad" : a.status === "Requested" ? "warn" : a.status === "Approved" ? "ok" : "info", kind: "visit" })),
    );
    return { output: { ref, total: r.total, pending: r.pending, requests: items, rule: "Requests 2 working days ahead with the visitors' names; emergencies through the duty NOC manager; a QNBN escort and permit to work on site." }, rows: r.total, visuals: [visits, table("Central office access", items.map((a) => ({ Request: a.id, Client: a.client, Site: a.site, Slot: a.slot, Status: a.status })))], args: client?.short ?? "all" };
  }

  if (view === "reviews") {
    const r = qnbn.reviews({ client: client?.id ?? "" });
    const items = r.items.slice(0, 25).map((x) => ({ ref: ctx.cite({ label: `QNBN account management · Review ${x.id}`, title: `${x.id} · ${x.clientName} · ${x.period} (${x.cadence.toLowerCase()})`, detail: [x.status, `held ${day(x.heldAt)}`, x.csat ? `CSAT ${x.csat}` : null, x.nps != null ? `NPS ${x.nps}` : null].filter(Boolean).join(" · ") }), id: x.id, client: x.clientName, period: x.period, cadence: x.cadence, status: x.status, held: day(x.heldAt), attendees: x.attendees, tickets: x.tickets, breaches: x.breaches, r6WithinTargetPct: x.r6WithinTarget, availabilityPct: x.availability, creditsQar: x.creditsQar, complaints: x.complaints, csat: x.csat, nps: x.nps, forecast: x.forecast, actions: x.actions }));
    const ref = networkRef(ctx, `${plural(r.total, "service review")}${client ? ` with ${client.name}` : ""}`, Object.entries(r.byStatus).map(([k, v]) => `${k} ${v}`).join(", "));
    return { output: { ref, total: r.total, reviews: items }, rows: r.total, visual: table("Service reviews", items.map((x) => ({ Review: x.id, Client: x.client, Period: x.period, Status: x.status, Csat: x.csat, Complaints: x.complaints }))), args: client?.short ?? "all" };
  }

  if (view === "inventory") {
    // Spare parts in the stores (kept live in Dynamics 365's Spare Parts and Stock Levels): one part by SKU or words, or every part.
    const one = args.id ? qnbnInventory.item(args.id) : null;
    const found = !one && args.search ? qnbnInventory.find(args.search) : null;
    const v = qnbnInventory.view({ q: one || found ? "" : args.search || "", status: lower(args.status) === "low" ? "low" : "" });
    const items = (one ? [one] : found ? [qnbnInventory.item(found.sku)] : v.items).slice(0, 20);
    const ref = ctx.cite({ label: "Dynamics 365 · QNBN spare parts", title: one || found ? `${items[0].sku} · ${items[0].name}: ${items[0].available} available` : `${plural(v.items.length, "part")}: ${qar(v.summary.valueQar)} in stock, ${v.summary.belowMinimum} below minimum`, detail: `${v.summary.openReservations} open reservations · ${v.summary.openOrders} purchase orders open · ${WAREHOUSES.length} stores` });
    const parts = items.map((x) => ({ sku: x.sku, name: x.name, category: x.category, available: x.available, onHand: x.onHand, reserved: x.reserved, minimum: x.minimum, status: x.status, unitCostQar: x.unitCost, vendor: x.vendor, leadTimeDays: x.leadTimeDays, onOrder: x.ordered, stores: x.stores.filter((s) => s.onHand > 0).map((s) => ({ store: s.warehouse, name: s.warehouseName, bin: s.bin, available: s.available, reserved: s.reserved })) }));
    return {
      output: { ref, summary: v.summary, parts, openReservations: (one || found ? items[0].reservations.filter((r) => r.status === "Reserved") : v.reservations).slice(0, 10).map((r) => ({ id: r.id, sku: r.sku, qty: r.qty, store: r.warehouse, for: r.for })), purchaseOrders: v.orders.slice(0, 6).map((o) => ({ id: o.id, sku: o.sku, qty: o.qty, vendor: o.vendor, due: o.dueAt.slice(0, 10), status: o.status })), stores: WAREHOUSES.map((w) => ({ id: w.id, name: w.name, kind: w.kind, site: w.site, hours: w.hours })), rule: "A part for a fault is reserved at the store nearest the central office (part.reserve with the site), issued to the engineer who collects it (part.issue) and reordered from its vendor when it falls below its minimum (part.reorder)." },
      rows: items.length,
      visual: table(one || found ? `${items[0].name}: stock by store` : "Spare parts in stock", one || found ? items[0].stores.map((s) => ({ Store: s.warehouseName, Bin: s.bin, Available: s.available, Reserved: s.reserved })) : parts.map((p) => ({ Part: p.name, Sku: p.sku, Available: p.available, Minimum: p.minimum, Status: p.status }))),
      args: one?.sku ?? found?.sku ?? (args.search || "all"),
    };
  }

  if (view === "claims") {
    const r = allClaims({ status: args.status && lower(args.status) !== "all" ? args.status : "" });
    const items = r.items.slice(0, 25).map((c) => ({ ref: ctx.cite({ label: `QNBN third-party damage · Claim ${c.id}`, title: `${c.id} · ${c.contractor} · ${qar(c.claimQar)}`, detail: [c.status, c.incident ?? c.ticket, `permit ${c.permit}`, c.outcome ? `recovered ${qar(c.recoveredQar)}` : null].filter(Boolean).join(" · ") }), id: c.id, contractor: c.contractor, permitHolder: c.permitHolder, incident: c.incident, ticket: c.ticket, cable: c.segment, damaged: day(c.damageAt), raised: day(c.raisedAt), claimQar: c.claimQar, status: c.status, recoveredQar: c.recoveredQar }));
    const ref = networkRef(ctx, `${plural(r.total, "damage claim")}: ${qar(r.claimedQar)} claimed, ${qar(r.recoveredQar)} recovered`, `${qar(r.openQar)} still open · ${Object.entries(r.byStatus).map(([k, v]) => `${k} ${v}`).join(", ")}`);
    return { output: { ref, ...r, items: undefined, claims: items }, rows: r.total, visual: table("Damage claims", items.map((c) => ({ Claim: c.id, Contractor: c.contractor, ClaimQar: c.claimQar, Status: c.status, RecoveredQar: c.recoveredQar })), { formats: { ClaimQar: "qar", RecoveredQar: "qar" } }), args: "all" };
  }
  const noc = nocViews()[view];
  if (noc) {
    // A leader's dashboard (the CEO's, the CTO's) while Admin › Dashboards restricts it: only for those whose role opens it.
    if (noc.dashboard && !ctx.can?.(dashboards.permissionFor(noc.dashboard))) return failure(`${view} is on the ${dashboards.label(noc.dashboard)} dashboard, and this person's role doesn't open it: say so plainly (an administrator can grant it in Access management) and answer from the views they may read.`);
    return noc.run(args, ctx);
  }
  return failure(`Unknown view ${clip(view, 20)}.`);
}

// ---------------- query_crm: QNBN's Dynamics 365 app ----------------

const F = "@OData.Community.Display.V1.FormattedValue";
const label = (row, column) => row[`${column}${F}`] ?? row[column] ?? null;
const choice = (set, name) => set[name]?.value ?? null;
const CASE_SELECT = "incidentid,title,ticketnumber,qnbn_ticketnumber,qnbn_priority,qnbn_cause,qnbn_detectedby,qnbn_frtdue,qnbn_restoredon,qnbn_frthours,qnbn_breach,qnbn_servicecredit,qnbn_segment,qnbn_majorincident,qnbn_servicecount,statecode,createdon,_customerid_value,_parentcaseid_value";
const SERVICE_SELECT = `${FIBRE.logical}id,qnbn_name,qnbn_title,qnbn_product,qnbn_status,qnbn_criticality,qnbn_slaprofile,qnbn_mrc,qnbn_protected,qnbn_region,qnbn_activatedon,_qnbn_account_value`;
const ORDER_SELECT = `${ORDER.logical}id,qnbn_name,qnbn_title,qnbn_product,qnbn_stage,qnbn_orderstatus,qnbn_orderedon,qnbn_committedon,qnbn_rfson,qnbn_atrisk,qnbn_quote,qnbn_supplydays,_qnbn_account_value`;

function d365Ref(ctx, part, title, detail, link = null, query = null) {
  return ctx.cite({ label: `Dynamics 365 · QNBN Network Operations · ${part}`, title, detail, link, query });
}

function caseItem(ctx, r) {
  const ticket = r.qnbn_ticketnumber ?? r.ticketnumber;
  return {
    ref: d365Ref(ctx, `Case ${ticket}`, `${ticket} · ${clip(r.title, 90)}`, [label(r, "_customerid_value"), label(r, "qnbn_priority"), r.statecode === 0 ? "active" : "resolved", r.qnbn_servicecredit ? `credit ${qar(r.qnbn_servicecredit)}` : null].filter(Boolean).join(" · "), qnbnDynamics.link("incident", r.incidentid)),
    ticket,
    caseNumber: r.ticketnumber ?? null,
    title: ctx.data(r.title, 120),
    client: label(r, "_customerid_value"),
    priority: label(r, "qnbn_priority"),
    cause: ctx.data(r.qnbn_cause, 60) || null,
    detectedBy: r.qnbn_detectedby ?? null,
    state: r.statecode === 0 ? "active" : "resolved",
    created: when(r.createdon),
    repairDue: when(r.qnbn_frtdue),
    restored: when(r.qnbn_restoredon),
    repairHours: r.qnbn_frthours ?? null,
    breach: r.qnbn_breach ?? null,
    creditQar: r.qnbn_servicecredit ?? null,
    cable: r.qnbn_segment ?? null,
    majorIncident: r.qnbn_majorincident ?? null,
    services: r.qnbn_servicecount ?? null,
    parentCase: r._parentcaseid_value ? label(r, "_parentcaseid_value") : null,
  };
}

const serviceRow = (ctx, r) => ({ id: r.qnbn_name, title: ctx.data(r.qnbn_title, 100), client: label(r, "_qnbn_account_value"), product: label(r, "qnbn_product"), status: label(r, "qnbn_status"), criticality: label(r, "qnbn_criticality"), sla: label(r, "qnbn_slaprofile"), mrcQar: r.qnbn_mrc ?? null, diverseRoute: r.qnbn_protected ?? null, region: r.qnbn_region ?? null, activated: r.qnbn_activatedon ?? null });
const orderRow = (ctx, r) => ({ id: r.qnbn_name, title: ctx.data(r.qnbn_title, 100), client: label(r, "_qnbn_account_value"), product: label(r, "qnbn_product"), stage: label(r, "qnbn_stage"), status: label(r, "qnbn_orderstatus"), ordered: day(r.qnbn_orderedon), committed: day(r.qnbn_committedon), readyForService: day(r.qnbn_rfson), atRisk: r.qnbn_atrisk ?? null, firstYearQar: r.qnbn_quote ?? null, supplyWorkingDays: r.qnbn_supplydays ?? null });

const ACCOUNT_BASIC = "accountid,name,qnbn_clientid,qnbn_sector,qnbn_clienttype,qnbn_slaprofile";
// The client record (scripts/qnbn-d365.js --setup adds these columns; an environment without them gets the basic record).
const ACCOUNT_360 = `${ACCOUNT_BASIC},accountnumber,websiteurl,industrycode,sic,ownershipcode,numberofemployees,revenue,tickersymbol,stockexchange,telephone1,emailaddress1,address1_composite,description,creditlimit,paymenttermscode,_parentaccountid_value,_primarycontactid_value,qnbn_legalname,qnbn_tier,qnbn_accountmanager,qnbn_clientsinceyear,qnbn_foundedyear,qnbn_ownership,qnbn_group,qnbn_groupheadquarters,qnbn_revenueyear,qnbn_licence,qnbn_msfa,qnbn_contractstatus,qnbn_contractstart,qnbn_termstart,qnbn_contractend,qnbn_renewalnoticeby,qnbn_renewals,qnbn_monthlyrecurring,qnbn_annualvalue,qnbn_activeservices,qnbn_pendingservices,qnbn_openorders,qnbn_lastordernumber,qnbn_lastorderon,qnbn_opentickets,qnbn_opencomplaints,qnbn_outstanding,qnbn_overdue,qnbn_availability,qnbn_lastreviewon,qnbn_nextreviewon,qnbn_products,qnbn_billingcycle,qnbn_porequired,qnbn_kpisupdatedon`;
async function accountOf(search, { full = false } = {}) {
  const c = findClient(search);
  const filter = c ? `qnbn_clientid eq ${odataString(c.id)}` : `contains(name,${odataString(clip(search, 60))}) and qnbn_clientid ne null`;
  const read = (select) => qnbnDynamics.read(`accounts?$select=${select}&$filter=${encodeURIComponent(filter)}&$top=3`);
  const rows = (full ? await read(ACCOUNT_360).catch(() => read(ACCOUNT_BASIC)) : await read(ACCOUNT_BASIC)).value ?? [];
  return rows[0] ?? null;
}
const amount = (n) => (n == null ? null : Math.round(n * 100) / 100);
/** The account as the client 360 reads it: company, contract and figures (null fields when the environment lacks them). */
function accountView(ctx, a) {
  return {
    account: { name: a.name, accountNumber: a.accountnumber ?? null, qnbnId: a.qnbn_clientid, legalName: a.qnbn_legalname ?? null, tier: label(a, "qnbn_tier"), sector: a.qnbn_sector, type: a.qnbn_clienttype, sla: label(a, "qnbn_slaprofile"), industry: label(a, "industrycode"), isic: a.sic ?? null, ownership: a.qnbn_ownership ?? label(a, "ownershipcode"), listing: a.tickersymbol ? `${a.tickersymbol} (${a.stockexchange ?? "listed"})` : null, employees: a.numberofemployees ?? null, revenueQar: a.revenue ?? null, revenueBasis: a.qnbn_revenueyear ?? null, founded: a.qnbn_foundedyear ?? null, group: a.qnbn_group ?? null, groupHeadquarters: a.qnbn_groupheadquarters ?? null, parent: label(a, "_parentaccountid_value"), website: a.websiteurl ?? null, headOffice: a.address1_composite ? clip(a.address1_composite.replace(/\s*\n\s*/g, ", "), 240) : null, licence: a.qnbn_licence ?? null, accountManager: a.qnbn_accountmanager ?? null, clientSince: a.qnbn_clientsinceyear ?? null, primaryContact: label(a, "_primarycontactid_value"), about: a.description ? ctx.data(a.description, 700) : null },
    contract: a.qnbn_msfa ? { agreement: a.qnbn_msfa, status: a.qnbn_contractstatus ?? null, commenced: a.qnbn_contractstart ?? null, currentTermStarts: a.qnbn_termstart ?? null, currentTermEnds: a.qnbn_contractend ?? null, renewalNoticeBy: a.qnbn_renewalnoticeby ?? null, renewalsSoFar: a.qnbn_renewals ?? null, monthlyQar: amount(a.qnbn_monthlyrecurring), annualQar: amount(a.qnbn_annualvalue), creditLimitQar: amount(a.creditlimit), paymentTerms: label(a, "paymenttermscode"), purchaseOrderRequired: a.qnbn_porequired ?? null, billingCycle: a.qnbn_billingcycle ?? null } : null,
    figures: a.qnbn_kpisupdatedon || a.qnbn_activeservices != null ? { activeServices: a.qnbn_activeservices ?? null, servicesBeingDelivered: a.qnbn_pendingservices ?? null, openOrders: a.qnbn_openorders ?? null, latestOrder: a.qnbn_lastordernumber ?? null, latestOrderOn: a.qnbn_lastorderon ?? null, openTickets: a.qnbn_opentickets ?? null, openComplaints: a.qnbn_opencomplaints ?? null, outstandingQar: amount(a.qnbn_outstanding), overdueQar: amount(a.qnbn_overdue), availability30Pct: a.qnbn_availability ?? null, lastReview: a.qnbn_lastreviewon ?? null, nextReview: a.qnbn_nextreviewon ?? null, products: a.qnbn_products ?? null, updated: when(a.qnbn_kpisupdatedon) } : null,
  };
}

async function queryCrmTelecom(args, ctx) {
  if (!qnbnDynamics.readable) return failure("Dynamics 365 is not connected, so QNBN's CRM records cannot be read from it. query_network has the same records, live in the app.");
  const action = oneOf(args.action, CRM_ACTIONS, "overview");
  const search = clip(args.search, 80);
  const state = oneOf(args.state, ["active", "resolved", "all"], "active");

  if (action === "overview") {
    const count = async (path, env = "service") => (await qnbnDynamics.read(`${path}&$count=true&$top=1`, { env }).catch(() => null))?.["@odata.count"] ?? null;
    const [openCases, p1, services, openOrders, atRisk, pipeline] = await Promise.all([
      count(`incidents?$select=incidentid&$filter=qnbn_ticketnumber ne null and statecode eq 0`),
      count(`incidents?$select=incidentid&$filter=qnbn_ticketnumber ne null and statecode eq 0 and qnbn_priority eq ${choice(CHOICES.priority, "P1")}`),
      count(`${FIBRE.set}?$select=qnbn_name&$filter=qnbn_status eq ${choice(CHOICES.serviceStatus, "Active")}`),
      count(`${ORDER.set}?$select=qnbn_name&$filter=qnbn_orderstatus eq ${choice(CHOICES.orderStatus, "Open")}`),
      count(`${ORDER.set}?$select=qnbn_name&$filter=qnbn_orderstatus eq ${choice(CHOICES.orderStatus, "Open")} and qnbn_atrisk eq true`),
      config.dynamics.sales ? count("opportunities?$select=opportunityid&$filter=qnbn_opportunitynumber ne null and statecode eq 0", "sales") : null,
    ]);
    const ref = d365Ref(ctx, "Overview", `QNBN in Dynamics 365: ${plural(openCases ?? 0, "active case")}, ${plural(services ?? 0, "active fibre service")}`, `${p1 ?? 0} P1 · ${openOrders ?? 0} open orders (${atRisk ?? 0} at risk)${pipeline != null ? ` · ${pipeline} open opportunities in Sales` : ""}`);
    return { output: { ref, activeCases: openCases, activeP1Cases: p1, activeFibreServices: services, openOrders, ordersAtRisk: atRisk, openOpportunities: pipeline }, rows: 1, args: "overview" };
  }

  if (action === "cases") {
    const filters = ["qnbn_ticketnumber ne null"];
    if (state !== "all") filters.push(`statecode eq ${state === "active" ? 0 : 1}`);
    if (args.priority) filters.push(`qnbn_priority eq ${choice(CHOICES.priority, args.priority)}`);
    let account = null;
    if (/^(TT|MI)-[\w-]+$/i.test(search)) filters.push(`(qnbn_ticketnumber eq ${odataString(search.toUpperCase())} or qnbn_majorincident eq ${odataString(search.toUpperCase())})`);
    else if (search) {
      account = findClient(search) ? await accountOf(search) : null;
      filters.push(account ? `_customerid_value eq ${account.accountid}` : `contains(title,${odataString(search)})`);
    }
    const path = `incidents?$select=${CASE_SELECT}&$filter=${encodeURIComponent(filters.join(" and "))}&$orderby=createdon desc&$top=25&$count=true`;
    const page = await qnbnDynamics.read(path);
    const rows = page.value ?? [];
    const items = rows.map((r) => caseItem(ctx, r));
    const ref = d365Ref(ctx, "Cases", `${plural(page["@odata.count"] ?? rows.length, `${state === "all" ? "" : `${state} `}QNBN case`)}${account ? ` for ${account.name}` : search ? ` matching “${search}”` : ""}`, "Trouble tickets and major-incident parent cases, newest first", null, `GET ${path}`);
    return { output: { ref, total: page["@odata.count"] ?? rows.length, cases: items }, rows: rows.length, visual: table("Cases in Dynamics 365", items.map((c) => ({ Ticket: c.ticket, Client: c.client, Priority: c.priority, State: c.state, Created: c.created, CreditQar: c.creditQar }))), query: `GET ${path}`, args: [state, args.priority, search].filter(Boolean).join(" · ") };
  }

  if (action === "client") {
    if (!search) return failure("Name the client.");
    const account = await accountOf(search, { full: true });
    if (!account) return failure(`No QNBN client account matches “${search}” in Dynamics 365.`);
    const id = account.accountid;
    const details = Boolean(ctx.contactDetails);
    const optional = (path) => qnbnDynamics.read(path).catch(() => ({ value: [] }));
    const [people, entitlements, activities] = await Promise.all([
      optional(`contacts?$select=contactid,fullname,jobtitle,department,emailaddress1,telephone1,qnbn_contactkey,qnbn_contactrole,qnbn_escalationlevel&$filter=_parentcustomerid_value eq ${id}&$orderby=fullname&$top=20`),
      optional(`entitlements?$select=entitlementid,name,startdate,enddate,statecode,remainingterms&$filter=_customerid_value eq ${id}&$top=5`),
      optional(`activitypointers?$select=activityid,subject,activitytypecode,statecode,scheduledend,actualend,createdon&$filter=_regardingobjectid_value eq ${id}&$orderby=createdon desc&$top=8`),
    ]);
    const [services, orders, cases, sales] = await Promise.all([
      qnbnDynamics.read(`${FIBRE.set}?$select=${SERVICE_SELECT}&$filter=_qnbn_account_value eq ${id} and qnbn_status eq ${choice(CHOICES.serviceStatus, "Active")}&$orderby=qnbn_mrc desc&$top=12&$count=true`),
      qnbnDynamics.read(`${ORDER.set}?$select=${ORDER_SELECT}&$filter=_qnbn_account_value eq ${id}&$orderby=qnbn_orderedon desc&$top=6&$count=true`),
      qnbnDynamics.read(`incidents?$select=${CASE_SELECT}&$filter=_customerid_value eq ${id}&$orderby=createdon desc&$top=8&$count=true`),
      config.dynamics.sales
        ? qnbnDynamics
            .read(`accounts?$select=accountid&$filter=qnbn_clientid eq ${odataString(account.qnbn_clientid)}&$top=1`, { env: "sales" })
            .then((r) => (r.value?.[0] ? qnbnDynamics.read(`opportunities?$select=name,estimatedvalue,closeprobability,estimatedclosedate,statecode,qnbn_opportunitynumber,qnbn_productcode&$filter=_customerid_value eq ${r.value[0].accountid}&$orderby=estimatedvalue desc&$top=6`, { env: "sales" }) : { value: [] }))
            .catch(() => ({ value: [] }))
        : { value: [] },
    ]);
    const mrc = (services.value ?? []).reduce((s, r) => s + (r.qnbn_mrc ?? 0), 0);
    const ref = d365Ref(ctx, account.name, `${account.name} in Dynamics 365: ${plural(services["@odata.count"] ?? 0, "active fibre service")}`, [account.accountnumber, label(account, "qnbn_tier") ? `${label(account, "qnbn_tier")} client` : null, label(account, "qnbn_sector") ?? account.qnbn_sector, label(account, "qnbn_slaprofile"), `${orders["@odata.count"] ?? 0} orders`, `${cases["@odata.count"] ?? 0} cases`, account.qnbn_contractend ? `term ends ${account.qnbn_contractend}` : null].filter(Boolean).join(" · "), qnbnDynamics.link("account", id));
    return {
      output: {
        ref,
        ...accountView(ctx, account),
        people: (people.value ?? []).map((r) => ({ key: r.qnbn_contactkey ? `rep:${r.qnbn_contactkey}` : null, name: r.fullname, jobTitle: r.jobtitle ?? null, department: r.department ?? null, role: label(r, "qnbn_contactrole"), escalation: label(r, "qnbn_escalationlevel"), ...(details ? { email: r.emailaddress1 ?? null, phone: r.telephone1 ?? null } : {}) })),
        entitlements: (entitlements.value ?? []).map((e) => ({ name: e.name, starts: day(e.startdate), ends: day(e.enddate), status: label(e, "statecode"), remainingCases: e.remainingterms ?? null })),
        recentActivities: (activities.value ?? []).map((x) => ({ subject: ctx.data(x.subject, 120), type: label(x, "activitytypecode"), status: label(x, "statecode"), due: day(x.scheduledend), done: day(x.actualend) })),
        activeServices: services["@odata.count"] ?? null, topServicesMrcQar: mrc, services: (services.value ?? []).map((r) => serviceRow(ctx, r)), orders: (orders.value ?? []).map((r) => orderRow(ctx, r)), cases: (cases.value ?? []).map((r) => caseItem(ctx, r)), opportunities: (sales.value ?? []).map((o) => ({ name: ctx.data(o.name, 100), number: o.qnbn_opportunitynumber ?? null, product: o.qnbn_productcode ?? null, valueQar: o.estimatedvalue ?? null, probabilityPct: o.closeprobability ?? null, closes: day(o.estimatedclosedate), state: label(o, "statecode") })) },
      rows: (services.value ?? []).length + (orders.value ?? []).length + (cases.value ?? []).length,
      args: account.name,
    };
  }

  if (action === "contacts") {
    const account = search ? await accountOf(search) : null;
    if (search && !account) return failure(`No QNBN client matches “${clip(search, 40)}” in Dynamics 365.`);
    const filters = ["qnbn_contactkey ne null", ...(account ? [`_parentcustomerid_value eq ${account.accountid}`] : [])];
    const select = "contactid,fullname,jobtitle,emailaddress1,telephone1,qnbn_contactkey,_parentcustomerid_value";
    const tail = `&$filter=${encodeURIComponent(filters.join(" and "))}&$orderby=fullname&$top=80&$count=true`;
    const path = `contacts?$select=${select},department,qnbn_contactrole,qnbn_escalationlevel${tail}`;
    // An environment without the client contact columns still answers with names and job titles.
    const page = await qnbnDynamics.read(path).catch(() => qnbnDynamics.read(`contacts?$select=${select}${tail}`));
    const rows = page.value ?? [];
    const details = Boolean(ctx.contactDetails);
    const items = rows.map((r) => ({
      ref: d365Ref(ctx, `Contact ${r.fullname}`, `${r.fullname}${r.jobtitle ? ` · ${clip(r.jobtitle, 60)}` : ""}`, label(r, "_parentcustomerid_value") ?? "", qnbnDynamics.link("contact", r.contactid)),
      key: `rep:${r.qnbn_contactkey}`,
      name: r.fullname,
      role: r.jobtitle ?? null,
      department: r.department ?? null,
      contactRole: label(r, "qnbn_contactrole"),
      escalation: label(r, "qnbn_escalationlevel"),
      client: label(r, "_parentcustomerid_value"),
      ...(details ? { email: r.emailaddress1 ?? null, phone: r.telephone1 ?? null } : { hasEmail: Boolean(r.emailaddress1), hasPhone: Boolean(r.telephone1) }),
    }));
    const ref = d365Ref(ctx, "Contacts", `${plural(page["@odata.count"] ?? items.length, "client representative")}${account ? ` at ${account.name}` : ""}`, details ? "Names, job titles, emails and phones on the client accounts" : "Names and job titles (this person's role does not show contact details)", account ? qnbnDynamics.link("account", account.accountid) : null, `GET ${path}`);
    return { output: { ref, total: page["@odata.count"] ?? items.length, contactDetails: details ? "shown" : "hidden for this role", contacts: items }, rows: items.length, visual: table(`Client representatives in Dynamics 365${account ? ` · ${account.name}` : ""}`, items.map((c) => ({ Name: c.name, Role: c.role, Client: c.client, ...(details ? { Email: c.email ?? "—", Phone: c.phone ?? "—" } : {}) }))), query: `GET ${path}`, args: ["contacts", search].filter(Boolean).join(" · ") };
  }

  if (action === "services" || action === "orders") {
    const isOrders = action === "orders";
    const filters = [];
    let account = null;
    if (search && /^(QN|SO)-/i.test(search)) filters.push(`qnbn_name eq ${odataString(search.toUpperCase())}`);
    else if (search) {
      account = await accountOf(search);
      filters.push(account ? `_qnbn_account_value eq ${account.accountid}` : `contains(qnbn_title,${odataString(search)})`);
    }
    if (isOrders && state !== "all") filters.push(`qnbn_orderstatus eq ${choice(CHOICES.orderStatus, state === "active" ? "Open" : "Completed")}`);
    if (!isOrders && state === "active") filters.push(`qnbn_status eq ${choice(CHOICES.serviceStatus, "Active")}`);
    const set = isOrders ? ORDER.set : FIBRE.set;
    const path = `${set}?$select=${isOrders ? ORDER_SELECT : SERVICE_SELECT}${filters.length ? `&$filter=${encodeURIComponent(filters.join(" and "))}` : ""}&$orderby=${isOrders ? "qnbn_orderedon desc" : "qnbn_mrc desc"}&$top=25&$count=true`;
    const page = await qnbnDynamics.read(path);
    const rows = (page.value ?? []).map((r) => (isOrders ? orderRow(ctx, r) : serviceRow(ctx, r)));
    const ref = d365Ref(ctx, isOrders ? "Service orders" : "Fibre services", `${plural(page["@odata.count"] ?? rows.length, isOrders ? "service order" : "fibre service")}${account ? ` for ${account.name}` : search ? ` matching “${search}”` : ""}`, isOrders ? "Newest first" : "Highest monthly charge first", null, `GET ${path}`);
    return { output: { ref, total: page["@odata.count"] ?? rows.length, [isOrders ? "orders" : "services"]: rows }, rows: rows.length, visual: table(isOrders ? "Service orders in Dynamics 365" : "Fibre services in Dynamics 365", rows.map((r) => (isOrders ? { Order: r.id, Client: r.client, Stage: r.stage, Committed: r.committed, AtRisk: r.atRisk } : { Service: r.id, Client: r.client, Product: r.product, Status: r.status, MrcQar: r.mrcQar }))), query: `GET ${path}`, args: [state, search].filter(Boolean).join(" · ") };
  }

  if (action === "complaints" || action === "disputes") {
    const kind = action === "complaints" ? "Complaint" : "Billing dispute";
    const filters = [`qnbn_casekind eq ${B2B_CHOICES.caseKind[kind].value}`];
    if (state !== "all") filters.push(`statecode eq ${state === "active" ? 0 : 1}`);
    if (/^(CMP|BD)-[\w-]+$/i.test(search)) filters.push(`qnbn_ticketnumber eq ${odataString(search.toUpperCase())}`);
    else if (search) {
      const account = findClient(search) ? await accountOf(search) : null;
      filters.push(account ? `_customerid_value eq ${account.accountid}` : `contains(title,${odataString(search)})`);
    }
    const path = `incidents?$select=incidentid,title,qnbn_ticketnumber,qnbn_complaintcategory,qnbn_severity,qnbn_channel,qnbn_casestatus,qnbn_resolutiondue,qnbn_escalationlevel,qnbn_invoicenumber,qnbn_disputedamount,qnbn_rootcause,statecode,createdon,_customerid_value&$filter=${encodeURIComponent(filters.join(" and "))}&$orderby=createdon desc&$top=25&$count=true`;
    const page = await qnbnDynamics.read(path);
    const items = (page.value ?? []).map((r) => ({ ref: d365Ref(ctx, `${kind} ${r.qnbn_ticketnumber}`, `${r.qnbn_ticketnumber} · ${clip(r.title, 90)}`, [label(r, "_customerid_value"), r.qnbn_casestatus, r.statecode === 0 ? "active" : "resolved", r.qnbn_disputedamount ? `${qar(r.qnbn_disputedamount)} disputed` : null].filter(Boolean).join(" · "), qnbnDynamics.link("incident", r.incidentid)), id: r.qnbn_ticketnumber, title: ctx.data(r.title, 120), client: label(r, "_customerid_value"), category: label(r, "qnbn_complaintcategory"), severity: label(r, "qnbn_severity"), channel: r.qnbn_channel ?? null, status: r.qnbn_casestatus ?? (r.statecode === 0 ? "active" : "resolved"), resolveBy: day(r.qnbn_resolutiondue), escalation: label(r, "qnbn_escalationlevel"), invoice: r.qnbn_invoicenumber ?? null, disputedQar: r.qnbn_disputedamount ?? null, rootCause: r.qnbn_rootcause ?? null, created: when(r.createdon) }));
    const ref = d365Ref(ctx, kind === "Complaint" ? "Complaints" : "Billing disputes", `${plural(page["@odata.count"] ?? items.length, `${state === "all" ? "" : `${state} `}${kind === "Complaint" ? "complaint case" : "billing dispute case"}`)}${search ? ` for “${clip(search, 30)}”` : ""}`, "Newest first", null, `GET ${path}`);
    return { output: { ref, total: page["@odata.count"] ?? items.length, cases: items }, rows: items.length, visual: table(`${kind === "Complaint" ? "Complaint" : "Billing dispute"} cases in Dynamics 365`, items.map((c) => ({ Case: c.id, Client: c.client, ...(kind === "Complaint" ? { Category: c.category, Severity: c.severity } : { Invoice: c.invoice, DisputedQar: c.disputedQar }), Status: c.status, Created: c.created })), { formats: { DisputedQar: "qar" } }), query: `GET ${path}`, args: `${action} · ${state}` };
  }

  if (action === "invoices" || action === "agreements") {
    const t = action === "invoices" ? INVOICE : AGREEMENT;
    const filters = ["qnbn_name ne null"];
    if (action === "invoices" && state === "active") filters.push("qnbn_daysoverdue gt 0");
    if (action === "agreements") filters.push(`qnbn_agreementtype eq ${B2B_CHOICES.agreementType["Master Services Framework Agreement"].value}`);
    const months = action === "agreements" && Number.isFinite(Number(args.months)) && Number(args.months) > 0 ? Math.min(60, Math.round(Number(args.months))) : null;
    if (months) {
      const today = new Date().toISOString().slice(0, 10);
      const until = new Date(Date.now() + months * 30.44 * 86_400_000).toISOString().slice(0, 10);
      filters.push(`qnbn_termendon ge ${today} and (qnbn_noticebyon le ${until} or qnbn_termendon le ${until})`);
    }
    const account = search ? await accountOf(search) : null;
    if (search && !account) return failure(`No QNBN client matches “${clip(search, 40)}” in Dynamics 365.`);
    if (account) filters.push(`_qnbn_account_value eq ${account.accountid}`);
    const select = action === "invoices" ? "qnbn_invoiceid,qnbn_name,qnbn_period,qnbn_issuedon,qnbn_dueon,qnbn_total,qnbn_paid,qnbn_balance,qnbn_invoicestatus,qnbn_daysoverdue,qnbn_disputenumber,_qnbn_account_value" : "qnbn_agreementid,qnbn_name,qnbn_title,qnbn_agreementstatus,qnbn_signedon,qnbn_commencedon,qnbn_termstarton,qnbn_termendon,qnbn_noticebyon,qnbn_renewals,qnbn_services,qnbn_monthlyvalue,qnbn_qnbnrepresentative,qnbn_clientrepresentative,_qnbn_account_value";
    const order = action === "invoices" ? (state === "active" ? "qnbn_balance desc" : "qnbn_issuedon desc") : "qnbn_noticebyon asc";
    const path = `${t.set}?$select=${select}&$filter=${encodeURIComponent(filters.join(" and "))}&$orderby=${order}&$top=25&$count=true`;
    // An environment without the agreement term columns still answers with commencement, term end and notice date.
    const page = await qnbnDynamics.read(path).catch((error) => (action === "agreements" ? qnbnDynamics.read(path.replace(/,qnbn_(signedon|termstarton|renewals|services)\b/g, "")) : Promise.reject(error)));
    const rows = page.value ?? [];
    const items = action === "invoices"
      ? rows.map((r) => ({ ref: d365Ref(ctx, `Invoice ${r.qnbn_name}`, `${r.qnbn_name} · ${label(r, "_qnbn_account_value")} · ${r.qnbn_period}`, [label(r, "qnbn_invoicestatus"), `${qar(r.qnbn_balance)} to pay`, `due ${r.qnbn_dueon}`].join(" · "), qnbnDynamics.link(INVOICE.logical, r.qnbn_invoiceid)), id: r.qnbn_name, client: label(r, "_qnbn_account_value"), period: r.qnbn_period, issued: r.qnbn_issuedon, due: r.qnbn_dueon, totalQar: r.qnbn_total, paidQar: r.qnbn_paid, balanceQar: r.qnbn_balance, status: label(r, "qnbn_invoicestatus"), daysOverdue: r.qnbn_daysoverdue ?? 0, dispute: r.qnbn_disputenumber ?? null }))
      : rows.map((r) => ({ ref: d365Ref(ctx, `Agreement ${r.qnbn_name}`, `${r.qnbn_name} · ${label(r, "_qnbn_account_value")}`, [label(r, "qnbn_agreementstatus"), `notice by ${r.qnbn_noticebyon}`].join(" · "), qnbnDynamics.link(AGREEMENT.logical, r.qnbn_agreementid)), id: r.qnbn_name, client: label(r, "_qnbn_account_value"), status: label(r, "qnbn_agreementstatus"), signed: r.qnbn_signedon ?? null, commenced: r.qnbn_commencedon, currentTermStarts: r.qnbn_termstarton ?? null, termEnds: r.qnbn_termendon, noticeBy: r.qnbn_noticebyon, renewalsSoFar: r.qnbn_renewals ?? null, services: r.qnbn_services ?? null, monthlyQar: r.qnbn_monthlyvalue, qnbnRepresentative: r.qnbn_qnbnrepresentative, clientRepresentative: r.qnbn_clientrepresentative }));
    const ref = d365Ref(ctx, action === "invoices" ? "Invoices" : "Framework agreements", `${plural(page["@odata.count"] ?? items.length, action === "invoices" ? (state === "active" ? "overdue invoice" : "invoice") : "framework agreement")}${account ? ` for ${account.name}` : ""}${months ? ` with the renewal notice or term end within ${months} months` : ""}`, action === "invoices" ? (state === "active" ? "Largest balance first" : "Newest first") : "Soonest renewal notice first", null, `GET ${path}`);
    return { output: { ref, total: page["@odata.count"] ?? items.length, [action]: items }, rows: items.length, visual: table(action === "invoices" ? "Invoices in Dynamics 365" : "Framework agreements in Dynamics 365", action === "invoices" ? items.map((i) => ({ Invoice: i.id, Client: i.client, Period: i.period, TotalQar: i.totalQar, BalanceQar: i.balanceQar, Status: i.status })) : items.map((a) => ({ Agreement: a.id, Client: a.client, Status: a.status, TermStarts: a.currentTermStarts, TermEnds: a.termEnds, NoticeBy: a.noticeBy, MonthlyQar: a.monthlyQar })), { formats: { TotalQar: "qar", BalanceQar: "qar", MonthlyQar: "qar" } }), query: `GET ${path}`, args: `${action}${account ? ` · ${account.name}` : ""}${months ? ` · ${months} months` : ""}` };
  }

  if (action === "entitlements") {
    const account = search ? await accountOf(search) : null;
    if (search && !account) return failure(`No QNBN client matches “${clip(search, 40)}” in Dynamics 365.`);
    const filters = ["startswith(name,'MSFA-')", ...(account ? [`_customerid_value eq ${account.accountid}`] : []), ...(state === "active" ? ["statecode eq 1"] : [])];
    const path = `entitlements?$select=entitlementid,name,startdate,enddate,statecode,remainingterms,totalterms,_customerid_value&$filter=${encodeURIComponent(filters.join(" and "))}&$orderby=enddate asc&$top=50&$count=true`;
    const page = await qnbnDynamics.read(path);
    const items = (page.value ?? []).map((e) => ({ ref: d365Ref(ctx, `Entitlement ${e.name}`, e.name, [label(e, "_customerid_value"), `${day(e.startdate)} to ${day(e.enddate)}`, label(e, "statecode")].filter(Boolean).join(" · "), qnbnDynamics.link("entitlement", e.entitlementid)), name: e.name, client: label(e, "_customerid_value"), starts: day(e.startdate), ends: day(e.enddate), status: label(e, "statecode"), remainingCases: e.remainingterms ?? null }));
    const ref = d365Ref(ctx, "Support entitlements", `${plural(page["@odata.count"] ?? items.length, "support entitlement")}${account ? ` for ${account.name}` : ""}`, "Each client's support under its framework agreement's current term, the soonest end first", null, `GET ${path}`);
    return { output: { ref, total: page["@odata.count"] ?? items.length, entitlements: items }, rows: items.length, visual: table("Support entitlements in Dynamics 365", items.map((e) => ({ Entitlement: e.name, Client: e.client, Starts: e.starts, Ends: e.ends, Status: e.status }))), query: `GET ${path}`, args: ["entitlements", search].filter(Boolean).join(" · ") };
  }

  if (action === "activities") {
    const account = search ? await accountOf(search) : null;
    if (search && !account) return failure(`No QNBN client matches “${clip(search, 40)}” in Dynamics 365.`);
    // A timeline is everything on it unless open activities are asked for.
    const open = args.state === "active" ? " and (statecode eq 0 or statecode eq 3)" : "";
    const select = "activityid,subject,statecode,scheduledstart,scheduledend,actualend,createdon,_regardingobjectid_value";
    // One client's timeline (every activity regarding the account), or QNBN's account activities across clients (by type).
    const paths = account
      ? [`activitypointers?$select=${select},activitytypecode&$filter=${encodeURIComponent(`_regardingobjectid_value eq ${account.accountid}${open}`)}&$orderby=createdon desc&$top=25&$count=true`]
      : ["phonecalls", "appointments", "tasks"].map((set) => `${set}?$select=${select}&$filter=${encodeURIComponent(`startswith(subcategory,'qnbn:')${open}`)}&$orderby=createdon desc&$top=15&$count=true`);
    const pages = await Promise.all(paths.map((p) => qnbnDynamics.read(p)));
    const TYPE = { phonecalls: "Phone Call", appointments: "Appointment", tasks: "Task" };
    const rows = pages.flatMap((pg, i) => (pg.value ?? []).map((x) => ({ ...x, type: label(x, "activitytypecode") ?? TYPE[paths[i].split("?")[0]] }))).sort((a, b) => String(b.createdon).localeCompare(String(a.createdon))).slice(0, 25);
    const page = { "@odata.count": pages.reduce((s, pg) => s + (pg["@odata.count"] ?? 0), 0) };
    const path = paths.join(" | ");
    const items = rows.map((x) => ({ subject: ctx.data(x.subject, 140), type: x.type, status: label(x, "statecode"), client: label(x, "_regardingobjectid_value"), starts: when(x.scheduledstart), due: day(x.scheduledend), completed: day(x.actualend), created: day(x.createdon) }));
    const ref = d365Ref(ctx, "Activities", `${plural(page["@odata.count"] ?? items.length, "activity", "activities")}${account ? ` on ${account.name}'s timeline` : ""}`, "Service reviews, account and P1 calls, renewal, collection and order tasks, newest first", account ? qnbnDynamics.link("account", account.accountid) : null, `GET ${path}`);
    return { output: { ref, total: page["@odata.count"] ?? items.length, activities: items }, rows: items.length, visual: table(`Activities in Dynamics 365${account ? ` · ${account.name}` : ""}`, items.map((x) => ({ Activity: clip(x.subject, 60), Type: x.type, Client: x.client, Status: x.status, Due: x.due ?? x.completed }))), query: `GET ${path}`, args: ["activities", args.state === "active" ? "open" : "all", search].filter(Boolean).join(" · ") };
  }

  if (action === "products") {
    const path = `products?$select=productid,name,productnumber,price,description,statecode&$filter=${encodeURIComponent("startswith(productnumber,'QNBN-')")}&$orderby=productnumber asc&$top=40`;
    const page = await qnbnDynamics.read(path);
    const items = (page.value ?? []).map((p) => ({ number: p.productnumber, name: p.name, listPriceQarMonthly: p.price ?? null, status: label(p, "statecode"), terms: ctx.data(p.description, 400) }));
    const ref = d365Ref(ctx, "Product catalogue", `${plural(items.length, "QNBN product")} in the price list`, "Published tariffs (R-02 to R-06) and reference-offer prices, QAR a month", null, `GET ${path}`);
    return { output: { ref, total: items.length, products: items }, rows: items.length, visual: table("QNBN product catalogue in Dynamics 365", items.map((p) => ({ Product: p.number, Name: clip(p.name, 50), ListPriceQar: p.listPriceQarMonthly, Status: p.status })), { formats: { ListPriceQar: "qar" } }), query: `GET ${path}`, args: "products" };
  }

  if (action === "pipeline") {
    if (!config.dynamics.sales) return failure("Dynamics 365 Sales is not connected.");
    const path = `opportunities?$select=name,estimatedvalue,closeprobability,estimatedclosedate,statecode,qnbn_opportunitynumber,qnbn_productcode,_customerid_value&$filter=${encodeURIComponent(`qnbn_opportunitynumber ne null and statecode eq ${state === "resolved" ? 1 : 0}`)}&$orderby=estimatedvalue desc&$top=25&$count=true`;
    const page = await qnbnDynamics.read(path, { env: "sales" });
    const rows = (page.value ?? []).map((o) => ({ name: ctx.data(o.name, 100), client: label(o, "_customerid_value"), number: o.qnbn_opportunitynumber, product: o.qnbn_productcode ?? null, valueQar: o.estimatedvalue ?? null, probabilityPct: o.closeprobability ?? null, closes: day(o.estimatedclosedate) }));
    const total = rows.reduce((s, o) => s + (o.valueQar ?? 0), 0);
    const ref = ctx.cite({ label: "Dynamics 365 Sales · QNBN pipeline", title: `${plural(page["@odata.count"] ?? rows.length, state === "resolved" ? "won opportunity" : "open opportunity", state === "resolved" ? "won opportunities" : "open opportunities")}: ${qar(total)}`, detail: "Highest value first", query: `GET ${path}` });
    return { output: { ref, total: page["@odata.count"] ?? rows.length, valueQar: total, opportunities: rows }, rows: rows.length, visual: table("QNBN pipeline", rows.map((o) => ({ Opportunity: clip(o.name, 50), Client: o.client, ValueQar: o.valueQar, ProbabilityPct: o.probabilityPct, Closes: o.closes })), { formats: { ValueQar: "qar" } }), query: `GET ${path}`, args: state };
  }
  return failure(`Unknown action ${clip(action, 20)}.`);
}

export const TELECOM_HANDLERS = { query_network: queryNetwork, query_crm: queryCrmTelecom };

/** The assistant's lines about QNBN's systems, for its instructions. */
export function telecomPromptLines({ fabricOn, d365On }) {
  return `- query_network: QNBN's business records, live: clients and their fibre services, trouble tickets with their SLA repair clocks and service credits, service orders through their stages, major incidents, the regulator's R5 and R6 quality of service, revenue month by month, dig permits near the cables, field crews, quotes at the published tariffs, feasibility for a new link and the impact of cables down; and the client-service and commercial records: complaints (view complaints, complaint, complaint_stats), receivables and invoices (billing, invoices, invoice), billing disputes (disputes), framework agreements and renewals (agreements, agreement), scheduled maintenance (works), central office access (access), monthly service reviews (reviews) and damage claims against contractors (claims). Use it first for the network and anything that changes by the minute (services, tickets, orders, incidents, quality of service, permits, crews, prices, feasibility), for statistics across clients (complaint_stats, billing) and whenever Dynamics 365 is not connected or misses a record.
- query_fabric (Microsoft Fabric, KQL database ${config.fabric.databases?.telecom || "NetworkOps"}): the record over time, 90 days up to yesterday plus today's live rows: RFTS fibre telemetry (OTDR loss, DAS vibration, closure humidity, power), network alarms, trouble tickets, major incidents, service orders, revenue, dig permits, field jobs, the AI's missions and value. Use it for trends and comparisons over days or weeks.${fabricOn ? "" : " Not connected in this environment."}
- query_crm (Dynamics 365, the QNBN Network Operations app): the CRM's own records: the full client account (account number, legal name, industry, ownership and stock listing, employees, revenue, head office address, website, tier, account manager, client since; the framework agreement with its commencement, current term start and end and renewal notice date; monthly and annual contract value, credit limit and payment terms; active services, open and latest orders with their order numbers, open tickets and complaints, outstanding and overdue balances, availability, last and next service review), the client's people with their roles and escalation levels, support entitlements, the account timeline (review meetings, calls, tasks), cases (trouble tickets and major incidents), complaint and billing-dispute cases, invoices, framework agreements (months = renewals due within that many months), service orders, fibre services, QNBN's product catalogue and price list, and the sales pipeline. It is QNBN's system of record for clients: read it first for anything about a client (who they are, where they are, their contract, its dates and value, their order numbers, their people), its renewals, invoices and cases, and cite it; then use query_network for live network detail.${d365On ? "" : " Not connected in this environment: use query_network, which holds the same records."}`;
}
