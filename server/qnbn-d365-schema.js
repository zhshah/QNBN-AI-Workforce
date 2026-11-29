// QNBN in Dynamics 365: the solution's tables, columns, choices and alternate keys, and how a QNBN record (server/qnbn.js)
// becomes a Dataverse row. Shared by scripts/qnbn-d365.js (schema and history) and server/qnbn-dynamics.js (live sync), so
// a record written by either is the same. Every row is addressed by its QNBN ID (alternate keys): no GUID bookkeeping.
import { odataString } from "./dataverse.js";
import { CLIENT_REACH, CLIENTS, dohaDay, ORDER_STAGES, PRODUCTS, reachColumns, SLA_PROFILES } from "./qnbn-data.js";
import { TELECOM } from "./industry-telecom.js";

export const PUBLISHER = { uniquename: "qnbn", friendlyname: "Qatar National Broadband Network", customizationprefix: "qnbn", customizationoptionvalueprefix: 73640, description: "QNBN network operations, run with the Al Thuraya AI Workforce (Telecommunications edition)" };
export const SOLUTION = { uniquename: "QnbnNetworkOperations", friendlyname: "QNBN Network Operations (AI Workforce)", version: "1.0.0.0", description: "Fibre services, service orders, trouble tickets with SLA clocks and service credits, and QNBN's clients: kept in sync by the AI Workforce" };
const V = (i) => 736400000 + i;
const options = (list) => Object.fromEntries(list.map((item, i) => [item, { value: V(i), label: item }]));
export const CHOICES = {
  product: options(Object.keys(PRODUCTS)),
  serviceStatus: options(["Active", "Pending activation", "Suspended", "Ceased"]),
  criticality: options(["Critical", "High", "Standard"]),
  sla: options(Object.keys(SLA_PROFILES)),
  stage: options([...ORDER_STAGES, "Cancelled"]),
  orderStatus: options(["Open", "Completed", "Cancelled"]),
  priority: options(["P1", "P2", "P3", "P4"]),
};
export const STATUS_LABEL = { active: "Active", pending: "Pending activation", suspended: "Suspended", ceased: "Ceased" };
export const CRIT_LABEL = { critical: "Critical", high: "High", standard: "Standard" };
export const col = (schema, kind, lbl, extra = {}) => ({ schema, kind, label: lbl, ...extra });

export const FIBRE = {
  schema: "qnbn_FibreService", logical: "qnbn_fibreservice", set: "qnbn_fibreservices", display: "Fibre Service", plural: "Fibre Services",
  description: "A fibre connection QNBN rents to a client (P2P, CO-CO, mobile backhaul, cabinet rings, GPON, colocation): its route, charges, SLA and status",
  primary: col("qnbn_Name", "String", "Service ID", { maxLength: 40 }),
  columns: [col("qnbn_Title", "String", "Service", { maxLength: 200 }), col("qnbn_Product", "Picklist", "Product", { options: CHOICES.product }), col("qnbn_Status", "Picklist", "Status", { options: CHOICES.serviceStatus }), col("qnbn_Criticality", "Picklist", "Criticality", { options: CHOICES.criticality }), col("qnbn_SlaProfile", "Picklist", "SLA profile", { options: CHOICES.sla }), col("qnbn_AEnd", "String", "A-end", { maxLength: 100 }), col("qnbn_BEnd", "String", "B-end", { maxLength: 100 }), col("qnbn_DistanceKm", "Decimal", "Radial distance (km)"), col("qnbn_RouteKm", "Decimal", "Route length (km)"), col("qnbn_Route", "Memo", "Route (cables)", { maxLength: 1000 }), col("qnbn_Protected", "Boolean", "Diverse route"), col("qnbn_Mrc", "Money", "Monthly charge"), col("qnbn_Nrc", "Money", "Set-up charge"), col("qnbn_Region", "String", "Region", { maxLength: 60 }), col("qnbn_ActivatedOn", "Date", "Activated on"), col("qnbn_CeasedOn", "Date", "Ceased on"), col("qnbn_Bandwidth", "String", "Capacity", { maxLength: 60 })],
};
export const ORDER = {
  schema: "qnbn_ServiceOrder", logical: "qnbn_serviceorder", set: "qnbn_serviceorders", display: "Service Order", plural: "Service Orders",
  description: "A client's order for a fibre service, from the request through feasibility, quote, survey, permits, civil works, splicing and the OTDR acceptance test to handover, against the 10-working-day supply time",
  primary: col("qnbn_Name", "String", "Order number", { maxLength: 30 }),
  columns: [col("qnbn_Title", "String", "Order", { maxLength: 200 }), col("qnbn_Product", "Picklist", "Product", { options: CHOICES.product }), col("qnbn_Stage", "Picklist", "Stage", { options: CHOICES.stage }), col("qnbn_OrderStatus", "Picklist", "Order status", { options: CHOICES.orderStatus }), col("qnbn_OrderedOn", "DateTime", "Ordered on"), col("qnbn_CommittedOn", "DateTime", "Committed date"), col("qnbn_RfsOn", "DateTime", "Ready for service on"), col("qnbn_ReadyForService", "Boolean", "Building ready for service"), col("qnbn_SupplyDays", "Integer", "Supply time (working days)"), col("qnbn_DelayDays", "Integer", "Delay (working days)"), col("qnbn_CompensationDays", "Integer", "Compensation (free days)"), col("qnbn_AtRisk", "Boolean", "At risk"), col("qnbn_Quote", "Money", "First-year value"), col("qnbn_Mrc", "Money", "Monthly charge"), col("qnbn_Nrc", "Money", "Set-up charge"), col("qnbn_AEnd", "String", "A-end", { maxLength: 100 }), col("qnbn_BEnd", "String", "B-end", { maxLength: 100 }),   col("qnbn_Region", "String", "Region", { maxLength: 60 }), col("qnbn_Channel", "String", "Channel", { maxLength: 60 }), col("qnbn_IntakeStatus", "String", "Intake status", { maxLength: 200, description: "Where the AI workforce stands with this new order: written by the platform at each step (Admin › Processes › New orders)" })],
};
export const ACCOUNT_COLUMNS = [col("qnbn_ClientId", "String", "QNBN client ID", { maxLength: 30 }), col("qnbn_Sector", "String", "QNBN sector", { maxLength: 60 }), col("qnbn_ClientType", "String", "QNBN client type", { maxLength: 60 }), col("qnbn_SlaProfile", "Picklist", "QNBN SLA profile", { options: CHOICES.sla })];
export const CONTACT_COLUMNS = [col("qnbn_ContactKey", "String", "QNBN contact key", { maxLength: 40 })];
export const CASE_COLUMNS = [col("qnbn_TicketNumber", "String", "QNBN ticket", { maxLength: 30 }), col("qnbn_Priority", "Picklist", "QNBN priority", { options: CHOICES.priority }), col("qnbn_Cause", "String", "Fault cause", { maxLength: 100 }), col("qnbn_DetectedBy", "String", "Detected by", { maxLength: 60 }), col("qnbn_SlaProfile", "Picklist", "SLA profile", { options: CHOICES.sla }), col("qnbn_FrtDue", "DateTime", "Repair due (FRT)"), col("qnbn_RestoredOn", "DateTime", "Restored on"), col("qnbn_FrtHours", "Decimal", "Repair time (h)"), col("qnbn_Breach", "Boolean", "SLA breached"), col("qnbn_ServiceCredit", "Money", "Service credit"), col("qnbn_MrcAffected", "Money", "Monthly charges affected"), col("qnbn_Segment", "String", "Cable", { maxLength: 30 }), col("qnbn_MajorIncident", "String", "Major incident", { maxLength: 30 }), col("qnbn_ServiceCount", "Integer", "Services affected")];
export const OPPORTUNITY_COLUMNS = [col("qnbn_OpportunityNumber", "String", "QNBN opportunity", { maxLength: 30 }), col("qnbn_ProductCode", "String", "QNBN product", { maxLength: 20 })];
// Lookups: [schema, referenced, referencing, label]
export const LOOKUPS = [["qnbn_Account", "account", FIBRE.logical, "Client"], ["qnbn_Account", "account", ORDER.logical, "Client"], ["qnbn_FibreService", FIBRE.logical, ORDER.logical, "Fibre service"], ["qnbn_FibreService", FIBRE.logical, "incident", "Fibre service"]];
export const KEYS = [[FIBRE.logical, "qnbn_name", "qnbn_ServiceIdKey", "Service ID"], [ORDER.logical, "qnbn_name", "qnbn_OrderNumberKey", "Order number"], ["account", "qnbn_clientid", "qnbn_ClientIdKey", "QNBN client ID"], ["contact", "qnbn_contactkey", "qnbn_ContactKeyKey", "QNBN contact key"], ["incident", "qnbn_ticketnumber", "qnbn_TicketNumberKey", "QNBN ticket"]];

// ---------- records → rows ----------
const iso = (ms) => (typeof ms === "number" && Number.isFinite(ms) ? new Date(ms).toISOString() : typeof ms === "string" ? ms : null);
const day = (ms) => (typeof ms === "number" && Number.isFinite(ms) ? dohaDay(ms) : typeof ms === "string" ? ms.slice(0, 10) : null);
const clip = (text, max) => String(text ?? "").slice(0, max);
const CLIENT = Object.fromEntries(CLIENTS.map((c) => [c.id, c]));
const PACK_CONTACT = Object.fromEntries(TELECOM.contacts.map((c) => [c.key, c]));
export const QNBN_ACCOUNT = { id: "ACC-QNBN", name: "Qatar National Broadband Network (QNBN)", sector: "Telecom operators", type: "Network operator (internal)", sla: "Critical", since: 2014 };
export const accountRef = (id) => `/accounts(qnbn_clientid=${odataString(id)})`;
export const serviceRef = (id) => `/${FIBRE.set}(qnbn_name=${odataString(id)})`;
export const caseRef = (ticket) => `/incidents(qnbn_ticketnumber=${odataString(ticket)})`;
export const PRIORITY_CODE = { P1: 1, P2: 1, P3: 2, P4: 3 };
// The Case kind choice (server/qnbn-d365-commercial.js): trouble tickets and major incidents are its first two options.
export const CASE_KIND = { ticket: 736400000, incident: 736400001 };

export function accountBody(c) {
  return { name: c.name, qnbn_clientid: c.id, qnbn_sector: c.sector, qnbn_clienttype: c.type, qnbn_slaprofile: CHOICES.sla[c.sla]?.value ?? null, ...(c.id === QNBN_ACCOUNT.id ? {} : { ...reachColumns({ emailaddress1: CLIENT_REACH.email, telephone1: CLIENT_REACH.phone }), websiteurl: c.domain && !/\.example$/i.test(c.domain) ? `https://${c.domain}` : null }), address1_city: "Doha", address1_country: "Qatar", description: c.id === QNBN_ACCOUNT.id ? "QNBN's own network operations: major incidents are recorded against it as parent cases." : `QNBN client since ${c.since}: ${c.type}, ${c.sector}. ${SLA_PROFILES[c.sla].label}.` };
}
/** The account's primary contact (its main representative), set once the contacts exist. */
export const primaryContactBody = (contactKey) => ({ "primarycontactid@odata.bind": `/contacts(qnbn_contactkey=${odataString(contactKey)})` });
export function contactBody(p) {
  const pack = p.fromPack ? PACK_CONTACT[p.id] : null;
  const name = pack?.name ?? p.name;
  const words = String(name).replace(/^(Eng\.|Dr\.)\s+/, "").split(" ");
  const client = CLIENT[p.client];
  const slug = String(name).toLowerCase().replace(/[^a-z ]/g, "").trim().replace(/\s+/g, ".");
  return { firstname: words.slice(0, -1).join(" ") || words[0], lastname: words.length > 1 ? words.at(-1) : "-", jobtitle: clip(pack?.role ?? p.role, 100), emailaddress1: p.email ?? pack?.reach?.email ?? `${slug}@${client.domain}`, ...reachColumns({ telephone1: p.phone ?? pack?.reach?.phone }), qnbn_contactkey: p.id, "parentcustomerid_account@odata.bind": accountRef(p.client), description: pack?.persona ? clip(pack.persona, 1800) : `${p.role} at ${client.name} (QNBN client).` };
}
export function serviceBody(s, currency = {}) {
  return { qnbn_name: s.id, qnbn_title: clip(s.name, 200), "qnbn_Account@odata.bind": accountRef(s.client), qnbn_product: CHOICES.product[s.product].value, qnbn_status: CHOICES.serviceStatus[STATUS_LABEL[s.status]].value, qnbn_criticality: CHOICES.criticality[CRIT_LABEL[s.criticality]].value, qnbn_slaprofile: CHOICES.sla[s.sla].value, qnbn_aend: clip(s.aEnd, 100), qnbn_bend: clip(s.bEnd, 100), qnbn_distancekm: s.distanceKm ?? 0, qnbn_routekm: s.routeKm ?? 0, qnbn_route: clip((s.path ?? []).join(" → "), 1000), qnbn_protected: Boolean(s.protection?.length), qnbn_mrc: s.mrc ?? 0, qnbn_nrc: s.nrc ?? 0, qnbn_region: s.region, qnbn_activatedon: day(s.activatedOn), qnbn_ceasedon: day(s.ceasedOn), qnbn_bandwidth: clip(s.bandwidth, 60), ...currency };
}
export function orderBody(o, currency = {}) {
  return { qnbn_name: o.id, qnbn_title: clip(o.title, 200), "qnbn_Account@odata.bind": accountRef(o.client), ...(o.service ? { "qnbn_FibreService@odata.bind": serviceRef(o.service) } : {}), qnbn_product: CHOICES.product[o.product]?.value ?? null, qnbn_stage: CHOICES.stage[o.status === "cancelled" ? "Cancelled" : o.stage].value, qnbn_orderstatus: CHOICES.orderStatus[{ open: "Open", completed: "Completed", cancelled: "Cancelled" }[o.status]].value, qnbn_orderedon: iso(o.orderedAt), qnbn_committedon: iso(o.committedAt), qnbn_rfson: iso(o.rfsAt), qnbn_readyforservice: Boolean(o.rfsBuilding), qnbn_supplydays: o.supplyDays ?? null, qnbn_delaydays: o.delayDays ?? 0, qnbn_compensationdays: o.compensationDays ?? 0, qnbn_atrisk: Boolean(o.atRisk), qnbn_quote: o.quoteQar ?? 0, qnbn_mrc: o.mrc ?? 0, qnbn_nrc: o.nrc ?? 0, qnbn_aend: clip(o.aEnd, 100), qnbn_bend: clip(o.bEnd, 100), qnbn_region: o.region, qnbn_channel: o.channel ?? null, ...currency };
}
export function caseBody(t, currency = {}) {
  const origin = /phone/i.test(t.detectedBy) ? 1 : 3;
  const body = [t.description, "", `Detected by: ${t.detectedBy}. Cause: ${t.causeLabel}. SLA: ${SLA_PROFILES[t.slaProfile]?.label ?? t.slaProfile}, repair due ${String(iso(t.frtDueAt) ?? "").slice(0, 16).replace("T", " ")} UTC.`, t.services?.length > 1 ? `Services affected: ${t.services.length} (${t.services.slice(0, 12).join(", ")}${t.services.length > 12 ? " ..." : ""}).` : ""].filter(Boolean).join("\n");
  return { title: clip(`${t.id} · ${t.title}`, 200), description: clip(body, 2000), "customerid_account@odata.bind": accountRef(t.client), "qnbn_FibreService@odata.bind": serviceRef(t.service), prioritycode: PRIORITY_CODE[t.priority], caseorigincode: origin, casetypecode: 2, qnbn_ticketnumber: t.id, qnbn_priority: CHOICES.priority[t.priority].value, qnbn_cause: clip(t.causeLabel, 100), qnbn_detectedby: clip(t.detectedBy, 60), qnbn_slaprofile: CHOICES.sla[t.slaProfile]?.value ?? null, qnbn_frtdue: iso(t.frtDueAt), qnbn_restoredon: iso(t.restoredAt), qnbn_frthours: t.frtHours ?? null, qnbn_breach: Boolean(t.breach), qnbn_servicecredit: t.creditQar ?? 0, qnbn_mrcaffected: t.mrcAffected ?? null, qnbn_segment: t.segment, qnbn_majorincident: t.incident ?? null, qnbn_servicecount: t.services?.length ?? 1, qnbn_casekind: CASE_KIND.ticket, ...currency };
}
export function incidentCaseBody(i, currency = {}) {
  return { title: clip(`${i.id} · Major incident: ${i.title}`, 200), description: clip(`${i.causeLabel} on ${i.segment ?? i.site ?? "the network"}${i.permit ? ` (works under dig permit ${i.permit})` : ""}. ${i.servicesDown} services down and ${i.servicesRerouted} moved to their diverse route; ${i.clients} clients, ${i.cellsAffected} 5G sites and ${Number(i.homesAffected ?? 0).toLocaleString("en-US")} homes affected.${i.durationH ? ` Restored in ${i.durationH} h.` : ""}${i.creditsQar ? ` Service credits QAR ${Math.round(i.creditsQar).toLocaleString("en-US")}.` : ""}${i.recoveryQar ? ` QAR ${Math.round(i.recoveryQar).toLocaleString("en-US")} claimed from the party at fault.` : ""}`, 2000), "customerid_account@odata.bind": accountRef(QNBN_ACCOUNT.id), prioritycode: 1, caseorigincode: 3, casetypecode: 2, qnbn_ticketnumber: i.id, qnbn_priority: CHOICES.priority.P1.value, qnbn_majorincident: i.id, qnbn_segment: i.segment ?? null, qnbn_servicecount: i.servicesDown, qnbn_cause: clip(i.causeLabel, 100), qnbn_detectedby: "RFTS (automatic)", qnbn_restoredon: iso(i.restoredAt), qnbn_frthours: i.durationH ?? null, qnbn_servicecredit: i.creditsQar ?? 0, qnbn_casekind: CASE_KIND.incident, ...currency };
}
