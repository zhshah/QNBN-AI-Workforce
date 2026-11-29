// Vendor management in Dynamics 365 (Customer Service, the QNBN Network Operations solution): vendors and partners are
// accounts of relationship type Vendor, Partner or Supplier with their category, status, service area, rates, contract,
// compliance and performance; their people are contacts; every job they do is a Vendor Work Order (from QNBN's field
// jobs, and raised live when an agent dispatches a vendor). Both editions' vendors live here (Edition tells them apart).
// Shared by scripts/qnbn-d365.js (schema and history) and server/vendor-directory.js (reads, and live work orders).
import { odataString } from "./dataverse.js";
import { CLIENT_REACH, DAY, dohaDay, hash, reachColumns, round } from "./qnbn-data.js";
import { accountRef, col } from "./qnbn-d365-schema.js";
import { CRM_CHOICES } from "./qnbn-d365-crm.js";
import { RELATIONSHIP_CODE, VENDOR_STATUSES } from "./vendors.js";

const V = (i) => 736400000 + i;
const options = (list) => Object.fromEntries(list.map((item, i) => [item, { value: V(i), label: item }]));
export const VENDOR_CHOICES = {
  status: options(VENDOR_STATUSES),
  workOrderStatus: options(["Requested", "Accepted", "En route", "On site", "Completed", "Cancelled"]),
};
export const WORK_ORDER_OPEN = ["Requested", "Accepted", "En route", "On site"];

export const VENDOR_COLUMNS = [
  col("qnbn_VendorId", "String", "Vendor ID", { maxLength: 20 }),
  col("qnbn_Edition", "String", "Edition", { maxLength: 20 }),
  col("qnbn_VendorCategory", "String", "Vendor category", { maxLength: 80 }),
  col("qnbn_VendorStatus", "Picklist", "Vendor status", { options: VENDOR_CHOICES.status }),
  col("qnbn_StatusReason", "String", "Status reason", { maxLength: 200 }),
  col("qnbn_VendorServices", "String", "Services", { maxLength: 300 }),
  col("qnbn_ServiceArea", "String", "Service area", { maxLength: 200 }),
  col("qnbn_Coverage", "String", "Hours of cover", { maxLength: 80 }),
  col("qnbn_VendorSinceYear", "String", "Vendor since", { maxLength: 4 }),
  col("qnbn_ResponseMinutes", "Integer", "Contracted response (minutes)"),
  col("qnbn_CallOutFee", "Money", "Call-out fee"),
  col("qnbn_HourlyRate", "Money", "Hourly rate"),
  col("qnbn_RateCard", "Memo", "Rate card", { maxLength: 1000 }),
  col("qnbn_VendorContract", "String", "Vendor agreement", { maxLength: 40 }),
  col("qnbn_VendorContractStart", "Date", "Agreement starts"),
  col("qnbn_VendorContractEnd", "Date", "Agreement ends"),
  col("qnbn_AnnualCap", "Money", "Annual spend cap"),
  col("qnbn_SpendYtd", "Money", "Spend this year"),
  col("qnbn_VendorRating", "Decimal", "Rating (1-5)"),
  col("qnbn_OnTimePct", "Decimal", "On time (%)"),
  col("qnbn_Jobs90", "Integer", "Jobs, last 90 days"),
  col("qnbn_AvgResponseMinutes", "Integer", "Average response (minutes)"),
  col("qnbn_LastJobOn", "Date", "Last job on"),
  col("qnbn_LicenceExpiry", "Date", "Trade licence expires"),
  col("qnbn_InsuranceExpiry", "Date", "Insurance expires"),
  col("qnbn_HseCertified", "Boolean", "HSE certified"),
  col("qnbn_SecurityCleared", "Boolean", "Security cleared"),
  col("qnbn_A2aAgent", "String", "A2A agent", { maxLength: 60 }),
];
export const VENDOR_KEY = ["account", "qnbn_vendorid", "qnbn_VendorIdKey", "Vendor ID"];

const table = (schema, display, plural, description, primaryLabel, columns) => ({ schema, logical: schema.toLowerCase(), set: `${schema.toLowerCase()}s`, display, plural, description, primary: col("qnbn_Name", "String", primaryLabel, { maxLength: 40 }), columns: [col("qnbn_Title", "String", display, { maxLength: 200 }), ...columns] });
export const WORK_ORDER = table("qnbn_VendorWorkOrder", "Vendor Work Order", "Vendor Work Orders", "A job given to a vendor or partner (a splicing crew, civil works, generators, an escort, a limousine): who, what, where, when they arrived and finished, whether on time, the cost and the rating", "Work order", [
  col("qnbn_Category", "String", "Category", { maxLength: 80 }),
  col("qnbn_WorkType", "String", "Type of work", { maxLength: 120 }),
  col("qnbn_Crew", "String", "Crew", { maxLength: 100 }),
  col("qnbn_Region", "String", "Region", { maxLength: 60 }),
  col("qnbn_Site", "String", "Site or cable", { maxLength: 100 }),
  col("qnbn_TicketNumber", "String", "Trouble ticket", { maxLength: 30 }),
  col("qnbn_OrderNumber", "String", "Service order", { maxLength: 30 }),
  col("qnbn_RequestedOn", "DateTime", "Requested on"),
  col("qnbn_ArrivedOn", "DateTime", "Arrived on site"),
  col("qnbn_CompletedOn", "DateTime", "Completed on"),
  col("qnbn_ResponseMinutes", "Integer", "Response (minutes)"),
  col("qnbn_WorkMinutes", "Integer", "Work (minutes)"),
  col("qnbn_WorkOrderStatus", "Picklist", "Work order status", { options: VENDOR_CHOICES.workOrderStatus }),
  col("qnbn_OnTime", "Boolean", "On time"),
  col("qnbn_Cost", "Money", "Cost"),
  col("qnbn_Rating", "Integer", "Rating (1-5)"),
  col("qnbn_RaisedBy", "String", "Raised by", { maxLength: 120 }),
  col("qnbn_MissionId", "String", "Mission", { maxLength: 40 }),
  col("qnbn_Notes", "Memo", "Notes", { maxLength: 2000 }),
]);
// Lookups: [schema, referenced, referencing, label]
export const WORK_ORDER_LOOKUPS = [
  ["qnbn_Vendor", "account", WORK_ORDER.logical, "Vendor"],
  ["qnbn_Client", "account", WORK_ORDER.logical, "Client"],
];
export const WORK_ORDER_KEY = [WORK_ORDER.logical, "qnbn_name", "qnbn_WorkOrderKey", "Work order"];

const clip = (text, max) => (text == null ? null : String(text).slice(0, max));
const iso = (ms) => (typeof ms === "number" && Number.isFinite(ms) ? new Date(ms).toISOString() : null);
const day = (ms) => (typeof ms === "number" && Number.isFinite(ms) ? dohaDay(ms) : null);
export const vendorRef = (id) => `/accounts(qnbn_vendorid=${odataString(id)})`;

/** A vendor as its Dynamics 365 account: company, contract and rates, compliance, and its performance figures. */
export function vendorAccountBody(v, perf, { currency = {} } = {}) {
  return {
    name: v.name,
    accountnumber: v.accountNumber,
    qnbn_vendorid: v.id,
    qnbn_edition: v.edition,
    customertypecode: RELATIONSHIP_CODE[v.relationship] ?? RELATIONSHIP_CODE.Vendor,
    qnbn_legalname: clip(v.legalName, 200),
    qnbn_vendorcategory: clip(v.category, 80),
    qnbn_vendorstatus: VENDOR_CHOICES.status[v.status]?.value ?? VENDOR_CHOICES.status.Approved.value,
    qnbn_statusreason: clip(v.statusReason, 200),
    qnbn_vendorservices: clip((v.services ?? []).join(", "), 300),
    qnbn_servicearea: clip((v.regions ?? []).join(", "), 200),
    qnbn_coverage: clip(v.hours, 80),
    qnbn_vendorsinceyear: v.since ? String(v.since) : null,
    qnbn_responseminutes: v.responseMin ?? null,
    qnbn_calloutfee: v.callOut ?? 0,
    qnbn_hourlyrate: v.hourly ?? 0,
    qnbn_ratecard: clip(v.rates, 1000),
    qnbn_vendorcontract: v.contract?.id ?? null,
    qnbn_vendorcontractstart: v.contract?.start ?? null,
    qnbn_vendorcontractend: v.contract?.end ?? null,
    qnbn_annualcap: v.contract?.cap ?? 0,
    qnbn_spendytd: perf?.spendYtd ?? 0,
    qnbn_vendorrating: perf?.rating ?? null,
    qnbn_ontimepct: perf?.onTimePct ?? null,
    qnbn_jobs90: perf?.jobs ?? 0,
    qnbn_avgresponseminutes: perf?.avgResponseMin ?? null,
    qnbn_lastjobon: day(perf?.lastJobAt),
    qnbn_licenceexpiry: v.licenceExpiry,
    qnbn_insuranceexpiry: v.insuranceExpiry,
    qnbn_hsecertified: Boolean(v.hse),
    qnbn_securitycleared: Boolean(v.security),
    qnbn_a2aagent: v.a2a ?? null,
    ...reachColumns({ telephone1: CLIENT_REACH.phone, emailaddress1: CLIENT_REACH.email }),
    address1_name: clip(v.legalName, 200),
    address1_line1: clip(v.hq.line1, 250),
    address1_line2: v.hq.area && v.hq.area !== v.hq.city ? v.hq.area : null,
    address1_city: v.hq.city,
    address1_postofficebox: v.hq.po ?? null,
    address1_country: "Qatar",
    address1_latitude: v.hq.lat,
    address1_longitude: v.hq.lon,
    paymenttermscode: 3,
    description: clip(v.about, 2000),
    ...currency,
  };
}

const ROLE = (c) => (c.primary ? "Primary contact" : /dispatch|desk|line|control|warehouse|rental/i.test(`${c.title} ${c.department}`) ? "NOC & operations" : /account|commercial|sales|business|contracts/i.test(`${c.title} ${c.department}`) ? "Commercial & procurement" : "Technical");
const LEVEL = ["Level 1: operations", "Level 2: management", "Level 3: executive"];

/** A vendor's person as a Dynamics 365 contact on the vendor's account (reached at the test contact's email and phone, when set). */
export function vendorContactBody(c, v) {
  const words = String(c.name).replace(/^(Eng\.|Dr\.)\s+/, "").split(" ");
  return {
    firstname: words.slice(0, -1).join(" ") || words[0],
    lastname: words.length > 1 ? words.at(-1) : "-",
    jobtitle: clip(c.title, 100),
    department: clip(c.department, 100),
    ...reachColumns({ emailaddress1: CLIENT_REACH.email, telephone1: CLIENT_REACH.phone, mobilephone: CLIENT_REACH.phone }),
    preferredcontactmethodcode: c.level === 1 ? 3 : 2,
    accountrolecode: c.level >= 2 || c.primary ? 1 : 2,
    qnbn_contactkey: c.id,
    qnbn_contactrole: CRM_CHOICES.contactRole[ROLE(c)].value,
    qnbn_escalationlevel: CRM_CHOICES.escalation[LEVEL[Math.min(3, Math.max(1, c.level)) - 1]].value,
    qnbn_language: "Arabic and English",
    "parentcustomerid_account@odata.bind": vendorRef(v.id),
    description: clip(`${c.title} at ${v.name} (${v.category}).`, 2000),
  };
}

/**
 * The work orders behind QNBN's field jobs done by vendor crews (repairs and order stages), for the vendors' history:
 * the job ID is the work order number. Cost from the vendor's rates; on time when the crew reached a fault within the
 * contracted response; a rating from punctuality.
 */
export function workOrdersFromJobs(vendors, { jobs = [], tickets = [], orders = [] } = {}, now = Date.now()) {
  const byCrew = new Map();
  for (const v of vendors) for (const crew of v.crews ?? []) byCrew.set(crew, v);
  const ticket = new Map(tickets.map((t) => [t.id, t]));
  const order = new Map(orders.map((o) => [o.id, o]));
  const out = [];
  for (const j of jobs) {
    const v = byCrew.get(j.crew);
    if (!v || j.dispatchedAt > now) continue;
    const client = j.ticket ? ticket.get(j.ticket)?.client : j.order ? order.get(j.order)?.client : null;
    const onTime = j.kind === "repair" ? j.travelMin <= v.responseMin : true;
    const status = j.status === "done" ? "Completed" : j.status === "on site" ? "On site" : "En route";
    const late = j.kind === "repair" ? Math.max(0, j.travelMin - v.responseMin) : 0;
    const rating = status !== "Completed" ? null : Math.max(2, Math.min(5, (onTime ? 5 : late <= 20 ? 4 : 3) - (hash(`rate:${j.id}`) % 7 === 0 ? 1 : 0)));
    out.push({
      id: j.id,
      vendor: v.id,
      client: client ?? null,
      title: `${v.name} · ${j.type}${j.ticket ? ` · ${j.ticket}` : j.order ? ` · ${j.order}` : ""}`,
      category: v.category,
      workType: j.type,
      crew: j.crew,
      region: j.region,
      site: j.segment ?? null,
      ticket: j.ticket ?? null,
      order: j.order ?? null,
      requestedAt: j.dispatchedAt,
      arrivedAt: j.arrivedAt ?? null,
      completedAt: j.completedAt ?? null,
      responseMin: j.travelMin,
      workMin: j.workMin ?? null,
      status,
      onTime,
      cost: round((v.callOut ?? 0) + ((v.hourly ?? 0) * (j.workMin ?? 0)) / 60, -1),
      rating,
      raisedBy: j.kind === "repair" ? "QNBN NOC (trouble ticket)" : "QNBN Service Delivery (order stage)",
      missionId: null,
      notes: null,
    });
  }
  return out;
}

/** A work order as its Dynamics 365 row. */
export function workOrderBody(wo, { currency = {} } = {}) {
  return {
    qnbn_name: wo.id,
    qnbn_title: clip(wo.title, 200),
    "qnbn_Vendor@odata.bind": vendorRef(wo.vendor),
    ...(wo.client ? { "qnbn_Client@odata.bind": accountRef(wo.client) } : {}),
    qnbn_category: clip(wo.category, 80),
    qnbn_worktype: clip(wo.workType, 120),
    qnbn_crew: clip(wo.crew, 100),
    qnbn_region: clip(wo.region, 60),
    qnbn_site: clip(wo.site, 100),
    qnbn_ticketnumber: wo.ticket ?? null,
    qnbn_ordernumber: wo.order ?? null,
    qnbn_requestedon: iso(wo.requestedAt),
    qnbn_arrivedon: iso(wo.arrivedAt),
    qnbn_completedon: iso(wo.completedAt),
    qnbn_responseminutes: wo.responseMin ?? null,
    qnbn_workminutes: wo.workMin ?? null,
    qnbn_workorderstatus: VENDOR_CHOICES.workOrderStatus[wo.status]?.value ?? VENDOR_CHOICES.workOrderStatus.Requested.value,
    qnbn_ontime: wo.onTime == null ? null : Boolean(wo.onTime),
    qnbn_cost: wo.cost ?? 0,
    qnbn_rating: wo.rating ?? null,
    qnbn_raisedby: clip(wo.raisedBy, 120),
    qnbn_missionid: clip(wo.missionId, 40),
    qnbn_notes: clip(wo.notes, 2000),
    ...currency,
  };
}

/**
 * The number of a work order an agent raises now: VWO-<yy>-<6 digits> from the time in tenths of a second, so a burst
 * of runs never gets the same number twice from this app (a number Dynamics 365 already holds is replaced and retried).
 */
let lastWorkOrderSeq = -1;
export function newWorkOrderId(now = Date.now()) {
  let seq = Math.floor(now / 100) % 900_000;
  if (seq <= lastWorkOrderSeq && lastWorkOrderSeq - seq < 6_000) seq = (lastWorkOrderSeq + 1) % 900_000;
  lastWorkOrderSeq = seq;
  return `VWO-${dohaDay(now).slice(2, 4)}-${100_000 + seq}`;
}
export const WORK_ORDER_WINDOW_DAYS = 90;
export const recentEnough = (ms, now = Date.now()) => ms > now - WORK_ORDER_WINDOW_DAYS * DAY;
