// QNBN's client-service and commercial records in Dynamics 365 Customer Service (the QNBN Network Operations solution):
// complaints and billing disputes are cases beside the trouble tickets (Case kind tells them apart, addressed by the same
// QNBN ID key), and invoices, framework agreements, planned works, central office access requests, service reviews and
// damage claims are tables of their own. Shared by scripts/qnbn-d365.js (schema and history) and server/qnbn-dynamics.js
// (live sync). Statuses are worked out for the moment the row is written, from the record's own dates.
import { CLIENTS, dohaDay, round } from "./qnbn-data.js";
import { accountRef, CHOICES, col, serviceRef } from "./qnbn-d365-schema.js";
import { accessStatus, agreementStatus, agreementTerm, claimStatus, COMPLAINT_CATEGORIES, complaintStatus, disputeStatus, ESCALATION, escalationOf, invoiceState, reviewStatus, SEVERITIES, workStatus } from "./qnbn-commercial.js";

const V = (i) => 736400000 + i;
const options = (list) => Object.fromEntries(list.map((item, i) => [item, { value: V(i), label: item }]));
export const B2B_CHOICES = {
  caseKind: options(["Trouble ticket", "Major incident", "Complaint", "Billing dispute"]),
  complaintCategory: options(Object.values(COMPLAINT_CATEGORIES).map((c) => c.label)),
  severity: options(SEVERITIES),
  escalation: options(ESCALATION),
  invoiceStatus: options(["Open", "Part paid", "Paid", "Paid late", "Overdue", "Part paid, overdue", "Disputed", "Draft"]),
  agreementType: options(["Master Services Framework Agreement", "Sub-framework agreement"]),
  agreementStatus: options(["Active", "Renewal decision due", "Renewing (notice date passed)", "In negotiation", "Expired"]),
  workStatus: options(["Planned", "Notified", "In progress", "Completed", "Overran", "Cancelled"]),
  accessStatus: options(["Requested", "Approved", "Rejected", "On site", "Completed", "No-show", "Cancelled"]),
  reviewStatus: options(["Scheduled", "Held"]),
  claimStatus: options(["Raised", "Acknowledged by the contractor", "Under negotiation", "Recovered in full", "Settled", "Rejected by the contractor", "Referred to legal"]),
};

/** Case columns for complaints and billing disputes (and the kind of every QNBN case). */
export const CASE_COLUMNS_B2B = [
  col("qnbn_CaseKind", "Picklist", "QNBN case kind", { options: B2B_CHOICES.caseKind }),
  col("qnbn_ComplaintCategory", "Picklist", "Complaint category", { options: B2B_CHOICES.complaintCategory }),
  col("qnbn_Severity", "Picklist", "Severity", { options: B2B_CHOICES.severity }),
  col("qnbn_Channel", "String", "Channel", { maxLength: 80 }),
  col("qnbn_CaseStatus", "String", "QNBN status", { maxLength: 40 }),
  col("qnbn_AckDue", "DateTime", "Acknowledge by"),
  col("qnbn_AcknowledgedOn", "DateTime", "Acknowledged on"),
  col("qnbn_ResolutionDue", "DateTime", "Resolve by"),
  col("qnbn_EscalationLevel", "Picklist", "Escalation", { options: B2B_CHOICES.escalation }),
  col("qnbn_RootCause", "String", "Root cause", { maxLength: 200 }),
  col("qnbn_Compensation", "String", "Compensation", { maxLength: 160 }),
  col("qnbn_Satisfaction", "Integer", "Client satisfaction (1-5)"),
  col("qnbn_RelatedRecord", "String", "Related QNBN record", { maxLength: 40 }),
  col("qnbn_ClientContact", "String", "Client representative", { maxLength: 120 }),
  col("qnbn_DisputedAmount", "Money", "Disputed amount"),
  col("qnbn_InvoiceNumber", "String", "Invoice", { maxLength: 30 }),
];

const table = (schema, display, plural, description, primaryLabel, columns) => ({ schema, logical: schema.toLowerCase(), set: `${schema.toLowerCase()}s`, display, plural, description, primary: col("qnbn_Name", "String", primaryLabel, { maxLength: 40 }), columns: [col("qnbn_Title", "String", display, { maxLength: 200 }), ...columns] });
export const INVOICE = table("qnbn_Invoice", "QNBN Invoice", "QNBN Invoices", "A monthly invoice to a client (billing cut-off on the 27th, due 30 days after issue): charges, credits, late-payment charges, payments and balance", "Invoice number", [
  col("qnbn_Period", "String", "Billing period", { maxLength: 7 }), col("qnbn_PeriodStart", "Date", "Period from"), col("qnbn_PeriodEnd", "Date", "Period to"), col("qnbn_IssuedOn", "Date", "Issued on"), col("qnbn_DueOn", "Date", "Due on"),
  col("qnbn_Total", "Money", "Total"), col("qnbn_Recurring", "Money", "Recurring charges"), col("qnbn_OneTime", "Money", "Set-up and patching"), col("qnbn_Credits", "Money", "Service credits"), col("qnbn_LateCharges", "Money", "Late-payment charges"),
  col("qnbn_Paid", "Money", "Paid"), col("qnbn_Balance", "Money", "Balance"), col("qnbn_InvoiceStatus", "Picklist", "Invoice status", { options: B2B_CHOICES.invoiceStatus }), col("qnbn_DaysOverdue", "Integer", "Days overdue"), col("qnbn_LastPaymentOn", "Date", "Last payment on"),
  col("qnbn_DisputeNumber", "String", "Billing dispute", { maxLength: 30 }), col("qnbn_DisputedAmount", "Money", "Disputed amount"), col("qnbn_CreditNote", "String", "Credit note", { maxLength: 30 }), col("qnbn_Credited", "Money", "Credited"), col("qnbn_Lines", "Memo", "Invoice lines", { maxLength: 4000 }),
]);
export const AGREEMENT = table("qnbn_Agreement", "Framework Agreement", "Framework Agreements", "A client's Master Services Framework Agreement (five-year term, renewed for five unless notice is served a year before expiry) or a sub-framework agreement for one product family", "Agreement ID", [
  col("qnbn_AgreementType", "Picklist", "Agreement type", { options: B2B_CHOICES.agreementType }), col("qnbn_Family", "String", "Product family", { maxLength: 20 }), col("qnbn_AgreementStatus", "Picklist", "Agreement status", { options: B2B_CHOICES.agreementStatus }),
  col("qnbn_CommencedOn", "Date", "Commenced on"), col("qnbn_TermEndOn", "Date", "Current term ends"), col("qnbn_NoticeByOn", "Date", "Non-renewal notice by"), col("qnbn_SlaProfile", "Picklist", "SLA profile", { options: CHOICES.sla }),
  col("qnbn_Services", "Integer", "Services"), col("qnbn_MonthlyValue", "Money", "Monthly value"), col("qnbn_QnbnRepresentative", "String", "QNBN representative", { maxLength: 100 }), col("qnbn_ClientRepresentative", "String", "Client representative", { maxLength: 100 }), col("qnbn_ParentAgreement", "String", "Framework agreement", { maxLength: 40 }),
  col("qnbn_SignedOn", "Date", "Signed on"), col("qnbn_TermStartOn", "Date", "Current term started"), col("qnbn_Renewals", "Integer", "Renewals so far"), col("qnbn_Edition", "String", "Agreement edition", { maxLength: 100 }), col("qnbn_Products", "String", "Products covered", { maxLength: 200 }), col("qnbn_MinTermMonths", "Integer", "Minimum term (months)"),
]);
export const WORKS = table("qnbn_PlannedWork", "Planned Works", "Planned Works", "Scheduled maintenance on a cable or at a central office, notified to every client with a service there (10 working days' notice expected)", "Works ID", [
  col("qnbn_WorkType", "String", "Type of works", { maxLength: 80 }), col("qnbn_Segment", "String", "Cable", { maxLength: 30 }), col("qnbn_Site", "String", "Site", { maxLength: 30 }), col("qnbn_Region", "String", "Region", { maxLength: 60 }),
  col("qnbn_NotifiedOn", "DateTime", "Clients notified on"), col("qnbn_WindowStart", "DateTime", "Window starts"), col("qnbn_WindowEnd", "DateTime", "Window ends"), col("qnbn_NoticeDays", "Integer", "Notice (working days)"), col("qnbn_ShortNotice", "Boolean", "Short notice"), col("qnbn_Emergency", "Boolean", "Emergency works"),
  col("qnbn_Clients", "Integer", "Clients affected"), col("qnbn_Services", "Integer", "Services affected"), col("qnbn_ServicesDown", "Integer", "Services interrupted"), col("qnbn_WorkStatus", "Picklist", "Works status", { options: B2B_CHOICES.workStatus }), col("qnbn_OverranMin", "Integer", "Overran (minutes)"),
  col("qnbn_TicketNumber", "String", "Trouble ticket", { maxLength: 30 }), col("qnbn_Permit", "String", "Dig permit", { maxLength: 30 }), col("qnbn_Crew", "String", "Crew", { maxLength: 100 }), col("qnbn_ClientList", "Memo", "Clients notified", { maxLength: 2000 }),
]);
export const ACCESS = table("qnbn_AccessRequest", "Central Office Access", "Central Office Access Requests", "A colocated client's request to reach its equipment in a QNBN central office (2 working days ahead; emergencies through the duty NOC manager)", "Request ID", [
  col("qnbn_Site", "String", "Central office", { maxLength: 100 }), col("qnbn_Purpose", "String", "Purpose", { maxLength: 160 }), col("qnbn_Visitors", "Integer", "Visitors"), col("qnbn_Emergency", "Boolean", "Emergency"),
  col("qnbn_RequestedOn", "DateTime", "Requested on"), col("qnbn_SlotStart", "DateTime", "Visit starts"), col("qnbn_SlotEnd", "DateTime", "Visit ends"), col("qnbn_AccessStatus", "Picklist", "Access status", { options: B2B_CHOICES.accessStatus }), col("qnbn_DecidedBy", "String", "Decided by", { maxLength: 100 }), col("qnbn_RejectReason", "String", "Reason refused", { maxLength: 200 }),
]);
export const REVIEW = table("qnbn_ServiceReview", "Service Review", "Service Reviews", "A monthly or quarterly service review with a client (framework agreement clause 12): service levels, complaints, satisfaction, the forecast and the actions agreed", "Review ID", [
  col("qnbn_Period", "String", "Period", { maxLength: 12 }), col("qnbn_Cadence", "String", "Cadence", { maxLength: 12 }), col("qnbn_HeldOn", "DateTime", "Held on"), col("qnbn_ReviewStatus", "Picklist", "Review status", { options: B2B_CHOICES.reviewStatus }),
  col("qnbn_Tickets", "Integer", "Trouble tickets"), col("qnbn_Outages", "Integer", "Outages"), col("qnbn_Breaches", "Integer", "SLA breaches"), col("qnbn_R5OnTime", "Decimal", "R5 on time (%)"), col("qnbn_R6WithinTarget", "Decimal", "R6 within target (%)"), col("qnbn_Availability", "Decimal", "Availability (%)"),
  col("qnbn_Credits", "Money", "Service credits"), col("qnbn_Complaints", "Integer", "Complaints"), col("qnbn_Csat", "Decimal", "CSAT (1-5)"), col("qnbn_Nps", "Integer", "NPS", { min: -100 }), col("qnbn_Forecast", "String", "Forecast", { maxLength: 200 }), col("qnbn_Actions", "Memo", "Actions agreed", { maxLength: 2000 }),
  col("qnbn_QnbnRepresentative", "String", "QNBN representative", { maxLength: 100 }), col("qnbn_ClientRepresentative", "String", "Client representative", { maxLength: 100 }),
]);
export const CLAIM = table("qnbn_DamageClaim", "Damage Claim", "Damage Claims", "A claim against the contractor whose works cut a QNBN cable: repair cost, service credits paid and investigation, with the dig permit and the evidence", "Claim ID", [
  col("qnbn_Contractor", "String", "Contractor", { maxLength: 100 }), col("qnbn_PermitHolder", "String", "Permit holder", { maxLength: 120 }), col("qnbn_Permit", "String", "Dig permit", { maxLength: 30 }), col("qnbn_Segment", "String", "Cable", { maxLength: 30 }),
  col("qnbn_IncidentNumber", "String", "Major incident", { maxLength: 30 }), col("qnbn_TicketNumber", "String", "Trouble ticket", { maxLength: 30 }), col("qnbn_DamageOn", "DateTime", "Damage on"), col("qnbn_RaisedOn", "DateTime", "Claim raised on"),
  col("qnbn_Repair", "Money", "Repair cost"), col("qnbn_Credits", "Money", "Service credits paid"), col("qnbn_ClaimAmount", "Money", "Amount claimed"), col("qnbn_ClaimStatus", "Picklist", "Claim status", { options: B2B_CHOICES.claimStatus }), col("qnbn_Recovered", "Money", "Recovered"), col("qnbn_ClosedOn", "DateTime", "Closed on"),
]);
export const B2B_TABLES = [INVOICE, AGREEMENT, WORKS, ACCESS, REVIEW, CLAIM];
export const B2B_LOOKUPS = [INVOICE, AGREEMENT, ACCESS, REVIEW].map((t) => ["qnbn_Account", "account", t.logical, "Client"]);
export const B2B_KEYS = B2B_TABLES.map((t) => [t.logical, "qnbn_name", `${t.schema}IdKey`, t.primary.label]);

// ---------- records → rows (times as epoch milliseconds; `now` = when the row is written) ----------
const CLIENT = Object.fromEntries(CLIENTS.map((c) => [c.id, c]));
const iso = (ms) => (typeof ms === "number" && Number.isFinite(ms) ? new Date(ms).toISOString() : null);
const day = (ms) => (typeof ms === "number" && Number.isFinite(ms) ? dohaDay(ms) : null);
const past = (ms, now) => (typeof ms === "number" && ms <= now ? ms : null);
const clip = (text, max) => (text == null ? null : String(text).slice(0, max));
const qarText = (n) => `QAR ${Math.round(Number(n) || 0).toLocaleString("en-US")}`;
const choice = (set, label) => B2B_CHOICES[set][label]?.value ?? null;
const PRIORITY = { Critical: 1, High: 1, Medium: 2, Low: 3 };
const ORIGIN = (channel) => (/phone|support line/i.test(channel) ? 1 : /email|notice/i.test(channel) ? 2 : /website|portal/i.test(channel) ? 3 : null);
/** The resolution a closed complaint or dispute case gets in Dynamics 365 (CloseIncident). */
export const resolutionSubject = (kind, r) => clip(kind === "complaint" ? `Complaint resolved: ${r.resolution ?? "resolved with the client"}` : `Billing dispute settled: ${r.outcome ?? "settled"}${r.creditNote ? ` (credit note ${r.creditNote})` : ""}`, 200);

export function complaintCaseBody(c, now, currency = {}) {
  const status = complaintStatus(c, now);
  const level = escalationOf(c, now);
  const done = ["Resolved", "Closed"].includes(status);
  const origin = ORIGIN(c.channel);
  const contact = c.contact ? `${c.contact}${c.contactRole ? `, ${c.contactRole}` : ""}` : null;
  return {
    title: clip(`${c.id} · Complaint: ${c.subject}`, 200),
    description: clip([c.description, "", `Category: ${c.categoryLabel}. Channel: ${c.channel}. From: ${contact ?? "the client"}.`, c.related ? `Related: ${c.relatedType ?? "record"} ${c.related}.` : null].filter((x) => x != null).join("\n"), 2000),
    "customerid_account@odata.bind": accountRef(c.client),
    ...(c.service ? { "qnbn_FibreService@odata.bind": serviceRef(c.service) } : {}),
    prioritycode: PRIORITY[c.severity] ?? 2,
    ...(origin ? { caseorigincode: origin } : {}),
    casetypecode: 2,
    qnbn_ticketnumber: c.id,
    qnbn_casekind: choice("caseKind", "Complaint"),
    qnbn_complaintcategory: choice("complaintCategory", c.categoryLabel),
    qnbn_severity: choice("severity", c.severity),
    qnbn_channel: clip(c.channel, 80),
    qnbn_casestatus: status,
    qnbn_ackdue: iso(c.ackDueAt),
    qnbn_acknowledgedon: iso(past(c.acknowledgedAt, now)),
    qnbn_resolutiondue: iso(c.resolveDueAt),
    qnbn_escalationlevel: choice("escalation", ESCALATION[level]),
    qnbn_rootcause: done ? clip(c.rootCause, 200) : null,
    qnbn_compensation: done ? clip(c.compensation, 160) : null,
    qnbn_satisfaction: status === "Closed" ? (c.satisfaction ?? null) : null,
    qnbn_relatedrecord: clip(c.related, 40),
    qnbn_clientcontact: clip(contact, 120),
    ...currency,
  };
}

export function disputeCaseBody(x, now, currency = {}) {
  const status = disputeStatus(x, now);
  const done = Boolean(x.resolvedAt && x.resolvedAt <= now);
  const level = x.craAt && x.craAt <= now ? 3 : x.escalatedAt && x.escalatedAt <= now ? 1 : 0;
  return {
    title: clip(`${x.id} · Billing dispute: ${x.reasonLabel} on ${x.invoice}`, 200),
    description: clip(`${x.contact ?? "The client"} disputes ${qarText(x.amount)} of invoice ${x.invoice} (${qarText(x.invoiceTotal)}): ${x.reasonLabel}. Notified by ${x.channel}. The undisputed amount stays payable; 30 days to settle, then senior management, the CEOs and the CRA (framework agreement clauses 7 and 14).${x.note ? `\n${x.note}` : ""}`, 2000),
    "customerid_account@odata.bind": accountRef(x.client),
    prioritycode: x.amount > 50_000 ? 1 : 2,
    caseorigincode: 2,
    casetypecode: 2,
    qnbn_ticketnumber: x.id,
    qnbn_casekind: choice("caseKind", "Billing dispute"),
    qnbn_channel: clip(x.channel, 80),
    qnbn_casestatus: status,
    qnbn_ackdue: iso(x.noticeAt + 86_400_000),
    qnbn_acknowledgedon: iso(past(x.investigatingAt, now)),
    qnbn_resolutiondue: iso(x.negotiationDueAt),
    qnbn_escalationlevel: choice("escalation", ESCALATION[level]),
    qnbn_compensation: done ? clip(x.creditNote ? `Credit note ${x.creditNote}: ${qarText(x.creditAmount)}` : x.outcome, 160) : null,
    qnbn_relatedrecord: x.invoice,
    qnbn_invoicenumber: x.invoice,
    qnbn_disputedamount: x.amount,
    qnbn_clientcontact: clip(x.contact, 120),
    ...currency,
  };
}

export function invoiceBody(inv, now, currency = {}) {
  const st = invoiceState(inv, now);
  const sum = (kind) => round((inv.lines ?? []).filter((l) => l.kind === kind).reduce((s, l) => s + l.amount, 0), 2);
  const disputed = inv.dispute && inv.disputeNoticeAt && inv.disputeNoticeAt <= now;
  return {
    qnbn_name: inv.id,
    qnbn_title: clip(`${CLIENT[inv.client]?.short ?? inv.client} · ${inv.period} · ${qarText(inv.total)}`, 200),
    "qnbn_Account@odata.bind": accountRef(inv.client),
    qnbn_period: inv.period,
    qnbn_periodstart: day(inv.periodStartAt),
    qnbn_periodend: day(inv.periodEndAt),
    qnbn_issuedon: day(inv.issuedAt),
    qnbn_dueon: day(inv.dueAt),
    qnbn_total: inv.total,
    qnbn_recurring: sum("recurring"),
    qnbn_onetime: sum("one-time"),
    qnbn_credits: Math.abs(sum("credit")),
    qnbn_latecharges: sum("late"),
    qnbn_paid: st.paid,
    qnbn_balance: st.balance,
    qnbn_invoicestatus: choice("invoiceStatus", st.status),
    qnbn_daysoverdue: st.daysOverdue,
    qnbn_lastpaymenton: day(st.lastPaymentAt),
    qnbn_disputenumber: disputed ? inv.dispute : null,
    qnbn_disputedamount: st.disputed,
    qnbn_creditnote: st.credited ? (inv.creditNote ?? null) : null,
    qnbn_credited: st.credited,
    qnbn_lines: clip((inv.lines ?? []).map((l) => `${l.label}: ${qarText(l.amount)}`).join("\n"), 4000),
    ...currency,
  };
}

export function agreementBody(a, now, currency = {}) {
  const term = a.type === "msfa" && a.commencedAt ? agreementTerm(a, now) : null;
  return {
    qnbn_name: a.id,
    qnbn_title: clip(a.title, 200),
    "qnbn_Account@odata.bind": accountRef(a.client),
    qnbn_agreementtype: choice("agreementType", a.type === "msfa" ? "Master Services Framework Agreement" : "Sub-framework agreement"),
    qnbn_family: a.family ?? null,
    qnbn_agreementstatus: choice("agreementStatus", agreementStatus(a, now)),
    qnbn_commencedon: day(a.commencedAt),
    qnbn_termendon: day(term?.termEndAt ?? null),
    qnbn_noticebyon: day(term?.noticeByAt ?? null),
    qnbn_slaprofile: CHOICES.sla[a.slaProfile]?.value ?? null,
    qnbn_services: a.services ?? 0,
    qnbn_monthlyvalue: a.monthlyValue ?? 0,
    qnbn_qnbnrepresentative: clip(a.qnbnRepresentative, 100),
    qnbn_clientrepresentative: clip(a.clientRepresentative, 100),
    qnbn_parentagreement: a.parent ?? null,
    qnbn_signedon: day(a.signedAt ?? null),
    qnbn_termstarton: day(term?.termStartAt ?? null),
    qnbn_renewals: term ? term.renewals : null,
    qnbn_edition: a.edition ? clip(a.edition, 100) : null,
    qnbn_products: clip((a.type === "msfa" ? (a.families ?? []) : (a.products ?? [])).join(", "), 200) || null,
    qnbn_mintermmonths: a.minTermMonths ?? (a.type === "msfa" ? 60 : null),
    ...currency,
  };
}

export function workBody(w, now) {
  const status = workStatus(w, now);
  return {
    qnbn_name: w.id,
    qnbn_title: clip(w.title, 200),
    qnbn_worktype: clip(w.type, 80),
    qnbn_segment: w.segment ?? null,
    qnbn_site: w.site ?? null,
    qnbn_region: w.region ?? null,
    qnbn_notifiedon: iso(w.notifiedAt),
    qnbn_windowstart: iso(w.windowStartAt),
    qnbn_windowend: iso(w.windowEndAt),
    qnbn_noticedays: w.noticeWorkingDays ?? 0,
    qnbn_shortnotice: Boolean(w.shortNotice),
    qnbn_emergency: Boolean(w.emergency),
    qnbn_clients: w.clients?.length ?? 0,
    qnbn_services: w.servicesAffected ?? 0,
    qnbn_servicesdown: w.servicesDown ?? 0,
    qnbn_workstatus: choice("workStatus", status),
    qnbn_overranmin: status === "Overran" ? (w.overranMin ?? 0) : 0,
    qnbn_ticketnumber: status === "Overran" ? (w.ticket ?? null) : null,
    qnbn_permit: w.permit ?? null,
    qnbn_crew: clip(w.crew, 100),
    qnbn_clientlist: clip((w.clients ?? []).map((id) => CLIENT[id]?.name ?? id).join("; "), 2000),
  };
}

export function accessBody(a, now) {
  const status = accessStatus(a, now);
  const decided = Boolean(a.decidedAt && a.decidedAt <= now);
  return {
    qnbn_name: a.id,
    qnbn_title: clip(`${CLIENT[a.client]?.short ?? a.client} at ${a.siteName}`, 200),
    "qnbn_Account@odata.bind": accountRef(a.client),
    qnbn_site: clip(a.siteName ?? a.site, 100),
    qnbn_purpose: clip(a.purpose, 160),
    qnbn_visitors: a.visitors ?? 1,
    qnbn_emergency: Boolean(a.emergency),
    qnbn_requestedon: iso(a.requestedAt),
    qnbn_slotstart: iso(a.slotStartAt),
    qnbn_slotend: iso(a.slotEndAt),
    qnbn_accessstatus: choice("accessStatus", status),
    qnbn_decidedby: decided ? clip(a.decidedBy, 100) : null,
    qnbn_rejectreason: decided ? clip(a.rejectReason, 200) : null,
  };
}

export function reviewBody(r, now, currency = {}) {
  return {
    qnbn_name: r.id,
    qnbn_title: clip(`${CLIENT[r.client]?.short ?? r.client} · ${r.period} ${r.cadence.toLowerCase()} review`, 200),
    "qnbn_Account@odata.bind": accountRef(r.client),
    qnbn_period: r.period,
    qnbn_cadence: r.cadence,
    qnbn_heldon: iso(r.heldAt),
    qnbn_reviewstatus: choice("reviewStatus", reviewStatus(r, now)),
    qnbn_tickets: r.tickets,
    qnbn_outages: r.outages,
    qnbn_breaches: r.breaches,
    qnbn_r5ontime: r.r5OnTime,
    qnbn_r6withintarget: r.r6WithinTarget,
    qnbn_availability: round(r.availability, 2),
    qnbn_credits: r.creditsQar ?? 0,
    qnbn_complaints: r.complaints,
    qnbn_csat: r.csat,
    qnbn_nps: r.nps,
    qnbn_forecast: clip(r.forecast, 200),
    qnbn_actions: clip((r.actions ?? []).map((x) => `- ${x}`).join("\n"), 2000),
    qnbn_qnbnrepresentative: clip(r.qnbnRepresentative, 100),
    qnbn_clientrepresentative: clip(r.clientRepresentative, 100),
    ...currency,
  };
}

export function claimBody(c, now, currency = {}) {
  const closed = Boolean(c.closedAt && c.closedAt <= now);
  return {
    qnbn_name: c.id,
    qnbn_title: clip(`${c.contractor} · ${c.segment} · ${qarText(c.claimQar)}`, 200),
    qnbn_contractor: clip(c.contractor, 100),
    qnbn_permitholder: clip(c.permitHolder, 120),
    qnbn_permit: c.permit ?? null,
    qnbn_segment: c.segment ?? null,
    qnbn_incidentnumber: c.incident ?? null,
    qnbn_ticketnumber: c.ticket ?? null,
    qnbn_damageon: iso(c.damageAt),
    qnbn_raisedon: iso(c.raisedAt),
    qnbn_repair: c.repairQar ?? 0,
    qnbn_credits: c.creditsQar ?? 0,
    qnbn_claimamount: c.claimQar ?? 0,
    qnbn_claimstatus: choice("claimStatus", claimStatus(c, now)),
    qnbn_recovered: closed ? (c.recoveredQar ?? 0) : 0,
    qnbn_closedon: iso(closed ? c.closedAt : null),
    ...currency,
  };
}
