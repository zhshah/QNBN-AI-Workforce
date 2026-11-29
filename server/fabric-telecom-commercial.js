// QNBN's client-service and commercial records in Microsoft Fabric (NetworkOps): complaints, invoices and payments,
// billing disputes, framework agreements, planned works, central office access, service reviews and damage claims, from
// the same generator as the app and Dynamics 365 (server/qnbn-commercial.js), so the IDs match everywhere. Invoices,
// payments, disputes, agreements and reviews keep their calendar dates (`fixed`: their timeline functions never move
// them, and keep the live rows from the history's last day on); the others move with the network's history.
import { CLIENTS, DAY, round } from "./qnbn-data.js";
import { accessStatus, agreementStatus, agreementTerm, claimStatus, complaintStatus, disputeStatus, ESCALATION, escalationOf, invoiceState, workStatus } from "./qnbn-commercial.js";

const CLIENT = Object.fromEntries(CLIENTS.map((c) => [c.id, c]));
const iso = (ms) => (typeof ms === "number" && Number.isFinite(ms) ? new Date(ms).toISOString() : null);
const past = (ms, at) => (typeof ms === "number" && ms <= at ? ms : null);
const nameOf = (id) => CLIENT[id]?.name ?? id ?? null;
const sectorOf = (id) => CLIENT[id]?.sector ?? null;
const slug = (text) => String(text ?? "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

export const COMMERCIAL_TABLES = {
  Complaints: {
    doc: "Complaints from QNBN's clients' representatives as they move (opened, acknowledged, investigating, awaiting client, resolved, closed, escalated): category, channel, severity, the related ticket, order, invoice or works, the 1-working-day acknowledgement and 10-working-day resolution targets, escalation level, root cause, compensation and satisfaction. Latest state: arg_max(Timestamp, *) by ComplaintId; registered = Event == \"opened\"",
    time: "Timestamp",
    columns: [["Timestamp", "datetime"], ["ComplaintId", "string"], ["Event", "string"], ["Status", "string"], ["ClientId", "string"], ["Client", "string"], ["Sector", "string"], ["Contact", "string"], ["ContactRole", "string"], ["Channel", "string"], ["Category", "string"], ["CategoryLabel", "string"], ["Severity", "string"], ["Subject", "string"], ["RelatedType", "string"], ["Related", "string"], ["ServiceId", "string"], ["Owner", "string"], ["OpenedAt", "datetime"], ["AckDueAt", "datetime"], ["AcknowledgedAt", "datetime"], ["ResolveDueAt", "datetime"], ["ResolvedAt", "datetime"], ["ClosedAt", "datetime"], ["EscalationLevel", "int"], ["Escalation", "string"], ["RootCause", "string"], ["CompensationQar", "real"], ["Satisfaction", "int"], ["Source", "string"]],
  },
  Invoices: {
    doc: "Monthly invoices (billing cut-off on the 27th, due 30 days after issue) as they change (issued, paid, part-paid, overdue, credited): recurring, set-up, service credits and late-payment charges, paid and balance, days overdue, the billing dispute and credit note. Real calendar dates. Latest state: arg_max(Timestamp, *) by InvoiceId",
    time: "Timestamp",
    fixed: true,
    columns: [["Timestamp", "datetime"], ["InvoiceId", "string"], ["Event", "string"], ["Status", "string"], ["ClientId", "string"], ["Client", "string"], ["Sector", "string"], ["Period", "string"], ["PeriodStart", "datetime"], ["PeriodEnd", "datetime"], ["IssuedAt", "datetime"], ["DueAt", "datetime"], ["TotalQar", "real"], ["RecurringQar", "real"], ["OneTimeQar", "real"], ["CreditsQar", "real"], ["LateChargesQar", "real"], ["PaidQar", "real"], ["BalanceQar", "real"], ["DaysOverdue", "int"], ["LastPaymentAt", "datetime"], ["DisputeId", "string"], ["DisputedQar", "real"], ["CreditedQar", "real"], ["CreditNote", "string"], ["Source", "string"]],
  },
  Payments: {
    doc: "Payments received against invoices (EFT in QAR): amount, whether a remittance advice came with it, days after the invoice and days late. Real calendar dates",
    time: "Timestamp",
    fixed: true,
    columns: [["Timestamp", "datetime"], ["PaymentId", "string"], ["InvoiceId", "string"], ["ClientId", "string"], ["Client", "string"], ["Sector", "string"], ["Period", "string"], ["AmountQar", "real"], ["Remittance", "bool"], ["DaysAfterIssue", "real"], ["DaysLate", "int"], ["Source", "string"]],
  },
  BillingDisputes: {
    doc: "Billing disputes under the framework agreement (notified within 30 days of the invoice; 30 days to settle; then senior management, the CEOs and the CRA) as they move: reason, amount disputed, outcome, credit note. Real calendar dates. Latest state: arg_max(Timestamp, *) by DisputeId",
    time: "Timestamp",
    fixed: true,
    columns: [["Timestamp", "datetime"], ["DisputeId", "string"], ["Event", "string"], ["Status", "string"], ["InvoiceId", "string"], ["ClientId", "string"], ["Client", "string"], ["Reason", "string"], ["ReasonLabel", "string"], ["DisputedQar", "real"], ["InvoiceTotalQar", "real"], ["NoticeAt", "datetime"], ["NegotiationDueAt", "datetime"], ["ResolvedAt", "datetime"], ["Outcome", "string"], ["CreditQar", "real"], ["CreditNote", "string"], ["Source", "string"]],
  },
  Agreements: {
    doc: "Master Services Framework Agreements (five-year term, renewed for five unless notice is served a year before expiry) and sub-framework agreements per product family: term, renewal notice date, SLA profile, services, monthly value and both representatives. Real calendar dates. Latest state: arg_max(Timestamp, *) by AgreementId",
    time: "Timestamp",
    fixed: true,
    columns: [["Timestamp", "datetime"], ["AgreementId", "string"], ["Type", "string"], ["ParentId", "string"], ["ClientId", "string"], ["Client", "string"], ["Family", "string"], ["Title", "string"], ["Status", "string"], ["CommencedAt", "datetime"], ["TermStartAt", "datetime"], ["TermEndAt", "datetime"], ["NoticeByAt", "datetime"], ["Renewals", "int"], ["SlaProfile", "string"], ["Services", "int"], ["MonthlyQar", "real"], ["QnbnRepresentative", "string"], ["ClientRepresentative", "string"], ["Source", "string"]],
  },
  PlannedWorks: {
    doc: "Scheduled maintenance (planned works) notified to the clients on a cable or at a central office: the window, working days of notice (10 expected), short-notice and emergency works, clients and services affected, and the outcome (completed, overran with its ticket, cancelled). Latest state: arg_max(Timestamp, *) by WorksId",
    time: "Timestamp",
    columns: [["Timestamp", "datetime"], ["WorksId", "string"], ["Event", "string"], ["Status", "string"], ["Type", "string"], ["Title", "string"], ["Segment", "string"], ["Site", "string"], ["Region", "string"], ["NotifiedAt", "datetime"], ["WindowStart", "datetime"], ["WindowEnd", "datetime"], ["NoticeDays", "int"], ["ShortNotice", "bool"], ["Emergency", "bool"], ["Clients", "int"], ["Services", "int"], ["ServicesDown", "int"], ["Outcome", "string"], ["OverranMin", "int"], ["TicketId", "string"], ["Permit", "string"], ["Crew", "string"], ["Source", "string"]],
  },
  AccessRequests: {
    doc: "Central office access requests from colocated clients (2 working days ahead, emergencies through the duty NOC manager): site, purpose, visitors, the decision and the visit's outcome. Latest state: arg_max(Timestamp, *) by RequestId",
    time: "Timestamp",
    columns: [["Timestamp", "datetime"], ["RequestId", "string"], ["Event", "string"], ["Status", "string"], ["ClientId", "string"], ["Client", "string"], ["Site", "string"], ["SiteName", "string"], ["Purpose", "string"], ["Visitors", "int"], ["Emergency", "bool"], ["RequestedAt", "datetime"], ["SlotStart", "datetime"], ["SlotEnd", "datetime"], ["Decision", "string"], ["DecidedAt", "datetime"], ["RejectReason", "string"], ["Outcome", "string"], ["EscortLateMin", "int"], ["Source", "string"]],
  },
  ServiceReviews: {
    doc: "Monthly and quarterly service reviews with QNBN's clients (framework agreement clause 12): the period's tickets, outages, SLA breaches, R5 and R6, availability, credits and complaints, the client's CSAT and NPS, the forecast and the actions agreed. Real calendar dates",
    time: "Timestamp",
    fixed: true,
    columns: [["Timestamp", "datetime"], ["ReviewId", "string"], ["ClientId", "string"], ["Client", "string"], ["Sector", "string"], ["Cadence", "string"], ["Period", "string"], ["HeldAt", "datetime"], ["Status", "string"], ["Services", "int"], ["Tickets", "int"], ["Outages", "int"], ["Breaches", "int"], ["R5OnTimePct", "real"], ["R6WithinTargetPct", "real"], ["AvailabilityPct", "real"], ["CreditsQar", "real"], ["Complaints", "int"], ["Csat", "real"], ["Nps", "int"], ["Forecast", "string"], ["Actions", "string"], ["QnbnRepresentative", "string"], ["ClientRepresentative", "string"], ["Source", "string"]],
  },
  DamageClaims: {
    doc: "Claims against the contractors whose works cut QNBN's cables (with the dig permit and the evidence): repair cost, service credits paid, investigation, the amount claimed and recovered. Latest state: arg_max(Timestamp, *) by ClaimId",
    time: "Timestamp",
    columns: [["Timestamp", "datetime"], ["ClaimId", "string"], ["Event", "string"], ["Status", "string"], ["Incident", "string"], ["TicketId", "string"], ["Permit", "string"], ["PermitHolder", "string"], ["Contractor", "string"], ["Segment", "string"], ["DamageAt", "datetime"], ["RaisedAt", "datetime"], ["RepairQar", "real"], ["CreditsQar", "real"], ["ClaimQar", "real"], ["Outcome", "string"], ["RecoveredQar", "real"], ["ClosedAt", "datetime"], ["Source", "string"]],
  },
};
export const COMMERCIAL_TIMELINE = { NetComplaints: "Complaints", NetInvoices: "Invoices", NetPayments: "Payments", NetDisputes: "BillingDisputes", NetAgreements: "Agreements", NetWorks: "PlannedWorks", NetAccess: "AccessRequests", NetReviews: "ServiceReviews", NetClaims: "DamageClaims" };

// ---------- rows (the history and the live stream use the same shapes; times as epoch milliseconds) ----------
export function complaintRow(c, event, at, source = "live") {
  const status = complaintStatus(c, at);
  const level = escalationOf(c, at);
  const done = ["Resolved", "Closed"].includes(status);
  return { Timestamp: iso(at), ComplaintId: c.id, Event: event, Status: status, ClientId: c.client, Client: nameOf(c.client), Sector: sectorOf(c.client), Contact: c.contact ?? null, ContactRole: c.contactRole ?? null, Channel: c.channel, Category: c.category, CategoryLabel: c.categoryLabel, Severity: c.severity, Subject: c.subject, RelatedType: c.relatedType ?? null, Related: c.related ?? null, ServiceId: c.service ?? null, Owner: c.owner, OpenedAt: iso(c.openedAt), AckDueAt: iso(c.ackDueAt), AcknowledgedAt: iso(past(c.acknowledgedAt, at)), ResolveDueAt: iso(c.resolveDueAt), ResolvedAt: iso(past(c.resolvedAt, at)), ClosedAt: iso(past(c.closedAt, at)), EscalationLevel: level, Escalation: ESCALATION[level], RootCause: done ? (c.rootCause ?? null) : null, CompensationQar: done ? (c.compensationQar ?? 0) : 0, Satisfaction: status === "Closed" ? (c.satisfaction ?? null) : null, Source: source };
}

export function invoiceRow(inv, event, at, source = "live") {
  const st = invoiceState(inv, at);
  const sum = (kind) => round((inv.lines ?? []).filter((l) => l.kind === kind).reduce((s, l) => s + l.amount, 0), 2);
  const disputed = inv.dispute && inv.disputeNoticeAt && inv.disputeNoticeAt <= at;
  return { Timestamp: iso(at), InvoiceId: inv.id, Event: event, Status: st.status, ClientId: inv.client, Client: nameOf(inv.client), Sector: sectorOf(inv.client), Period: inv.period, PeriodStart: iso(inv.periodStartAt), PeriodEnd: iso(inv.periodEndAt), IssuedAt: iso(inv.issuedAt), DueAt: iso(inv.dueAt), TotalQar: inv.total, RecurringQar: sum("recurring"), OneTimeQar: sum("one-time"), CreditsQar: -sum("credit"), LateChargesQar: sum("late"), PaidQar: st.paid, BalanceQar: st.balance, DaysOverdue: st.daysOverdue, LastPaymentAt: iso(st.lastPaymentAt), DisputeId: disputed ? inv.dispute : null, DisputedQar: st.disputed, CreditedQar: st.credited, CreditNote: st.credited ? (inv.creditNote ?? null) : null, Source: source };
}

export function paymentRow(p, inv, source = "live") {
  return { Timestamp: iso(p.at), PaymentId: p.id, InvoiceId: inv.id, ClientId: inv.client, Client: nameOf(inv.client), Sector: sectorOf(inv.client), Period: inv.period, AmountQar: p.amount, Remittance: Boolean(p.remittance), DaysAfterIssue: round((p.at - inv.issuedAt) / DAY, 1), DaysLate: Math.max(0, Math.floor((p.at - inv.dueAt) / DAY)), Source: source };
}

export function disputeRow(x, event, at, source = "live") {
  const done = Boolean(x.resolvedAt && x.resolvedAt <= at);
  return { Timestamp: iso(at), DisputeId: x.id, Event: event, Status: disputeStatus(x, at), InvoiceId: x.invoice, ClientId: x.client, Client: nameOf(x.client), Reason: x.reason, ReasonLabel: x.reasonLabel, DisputedQar: x.amount, InvoiceTotalQar: x.invoiceTotal, NoticeAt: iso(x.noticeAt), NegotiationDueAt: iso(x.negotiationDueAt), ResolvedAt: iso(done ? x.resolvedAt : null), Outcome: done ? x.outcome : null, CreditQar: done ? (x.creditAmount ?? 0) : 0, CreditNote: done ? (x.creditNote ?? null) : null, Source: source };
}

export function agreementRow(a, at, source = "live") {
  const term = a.type === "msfa" && a.commencedAt ? agreementTerm(a, at) : null;
  return { Timestamp: iso(at), AgreementId: a.id, Type: a.type === "msfa" ? "MSFA" : "SFA", ParentId: a.parent ?? null, ClientId: a.client, Client: nameOf(a.client), Family: a.family ?? null, Title: a.title, Status: agreementStatus(a, at), CommencedAt: iso(a.commencedAt), TermStartAt: iso(term?.termStartAt ?? null), TermEndAt: iso(term?.termEndAt ?? null), NoticeByAt: iso(term?.noticeByAt ?? null), Renewals: term?.renewals ?? null, SlaProfile: a.slaProfile ?? null, Services: a.services ?? 0, MonthlyQar: a.monthlyValue ?? 0, QnbnRepresentative: a.qnbnRepresentative ?? null, ClientRepresentative: a.clientRepresentative ?? null, Source: source };
}

export function workRow(w, event, at, source = "live") {
  const status = workStatus(w, at);
  const finished = ["Completed", "Overran", "Cancelled"].includes(status);
  return { Timestamp: iso(at), WorksId: w.id, Event: event, Status: status, Type: w.type, Title: w.title, Segment: w.segment ?? null, Site: w.site ?? null, Region: w.region ?? null, NotifiedAt: iso(w.notifiedAt), WindowStart: iso(w.windowStartAt), WindowEnd: iso(w.windowEndAt), NoticeDays: w.noticeWorkingDays, ShortNotice: Boolean(w.shortNotice), Emergency: Boolean(w.emergency), Clients: w.clients?.length ?? 0, Services: w.servicesAffected ?? 0, ServicesDown: w.servicesDown ?? 0, Outcome: finished ? status : null, OverranMin: status === "Overran" ? (w.overranMin ?? 0) : 0, TicketId: status === "Overran" ? (w.ticket ?? null) : null, Permit: w.permit ?? null, Crew: w.crew ?? null, Source: source };
}

export function accessRow(a, event, at, source = "live") {
  const status = accessStatus(a, at);
  const decided = Boolean(a.decidedAt && a.decidedAt <= at);
  return { Timestamp: iso(at), RequestId: a.id, Event: event, Status: status, ClientId: a.client, Client: nameOf(a.client), Site: a.site, SiteName: a.siteName, Purpose: a.purpose, Visitors: a.visitors, Emergency: Boolean(a.emergency), RequestedAt: iso(a.requestedAt), SlotStart: iso(a.slotStartAt), SlotEnd: iso(a.slotEndAt), Decision: decided ? a.decision : null, DecidedAt: iso(decided ? a.decidedAt : null), RejectReason: decided ? (a.rejectReason ?? null) : null, Outcome: ["Completed", "No-show", "Cancelled"].includes(status) ? status : null, EscortLateMin: status === "Completed" ? (a.escortLateMin ?? 0) : 0, Source: source };
}

export function reviewRow(r, source = "live") {
  return { Timestamp: iso(r.heldAt), ReviewId: r.id, ClientId: r.client, Client: nameOf(r.client), Sector: sectorOf(r.client), Cadence: r.cadence, Period: r.period, HeldAt: iso(r.heldAt), Status: "Held", Services: r.services, Tickets: r.tickets, Outages: r.outages, Breaches: r.breaches, R5OnTimePct: r.r5OnTime, R6WithinTargetPct: r.r6WithinTarget, AvailabilityPct: r.availability, CreditsQar: r.creditsQar, Complaints: r.complaints, Csat: r.csat, Nps: r.nps, Forecast: r.forecast, Actions: (r.actions ?? []).join(" | "), QnbnRepresentative: r.qnbnRepresentative, ClientRepresentative: r.clientRepresentative, Source: source };
}

export function claimRow(c, event, at, source = "live") {
  const closed = Boolean(c.closedAt && c.closedAt <= at);
  return { Timestamp: iso(at), ClaimId: c.id, Event: event, Status: claimStatus(c, at), Incident: c.incident ?? null, TicketId: c.ticket ?? null, Permit: c.permit, PermitHolder: c.permitHolder ?? null, Contractor: c.contractor, Segment: c.segment, DamageAt: iso(c.damageAt), RaisedAt: iso(c.raisedAt), RepairQar: c.repairQar, CreditsQar: c.creditsQar, ClaimQar: c.claimQar, Outcome: closed ? c.outcome : null, RecoveredQar: closed ? c.recoveredQar : 0, ClosedAt: iso(closed ? c.closedAt : null), Source: source };
}

/** The history rows for the generated records: every event up to the end of the history (the generator's anchor day). */
export function commercialHistoryRows(data) {
  const end = data.end;
  const out = Object.fromEntries(Object.keys(COMMERCIAL_TABLES).map((name) => [name, []]));
  const S = "history";
  const when = (list) => list.filter(([, at]) => typeof at === "number" && at <= end).sort((a, b) => a[1] - b[1]);
  for (const c of data.complaints) {
    const events = [["opened", c.openedAt], ["acknowledged", c.acknowledgedAt], ["investigating", c.investigatingAt], ["awaiting-client", c.awaitingClientAt], ["resolved", c.resolvedAt], ["closed", c.closedAt], ...(c.escalations ?? []).map((e) => ["escalated", e.at])];
    for (const [event, at] of when(events)) out.Complaints.push(complaintRow(c, event, at, S));
  }
  for (const inv of data.invoices) {
    const events = [["issued", inv.issuedAt], ...(inv.payments ?? []).map((p) => ["payment", p.at]), ["credited", inv.creditedAt]];
    const due = inv.dueAt + DAY;
    if (due <= end && invoiceState(inv, due).balance > 0.5) events.push(["overdue", due]);
    for (const [event, at] of when(events)) out.Invoices.push(invoiceRow(inv, event === "payment" ? slug(invoiceState(inv, at).status) : event, at, S));
    for (const p of inv.payments ?? []) if (p.at <= end) out.Payments.push(paymentRow(p, inv, S));
  }
  for (const x of data.disputes) {
    const events = [["notified", x.noticeAt], ["investigating", x.investigatingAt], ["joint-investigation", x.jointAt], ["escalated", x.escalatedAt], ["referred-to-cra", x.craAt], ["resolved", x.resolvedAt]];
    for (const [event, at] of when(events)) out.BillingDisputes.push(disputeRow(x, event, at, S));
  }
  for (const a of data.agreements) out.Agreements.push(agreementRow(a, end - 60_000, S));
  for (const w of data.works) {
    const finish = w.windowEndAt + (w.overranMin ?? 0) * 60_000;
    const events = [["notified", w.notifiedAt], ...(w.outcome === "Cancelled" ? [["cancelled", w.cancelledAt]] : [["finished", finish]])];
    for (const [event, at] of when(events)) out.PlannedWorks.push(workRow(w, event === "finished" ? slug(w.outcome) : event, at, S));
  }
  for (const a of data.access) {
    const events = [["requested", a.requestedAt], [a.decision === "Rejected" ? "rejected" : "approved", a.decidedAt], ...(a.decision === "Rejected" ? [] : a.outcome === "Cancelled" ? [["cancelled", a.cancelledAt]] : [[slug(a.outcome ?? "Completed"), a.slotEndAt]])];
    for (const [event, at] of when(events)) out.AccessRequests.push(accessRow(a, event, at, S));
  }
  for (const r of data.reviews) if (r.heldAt <= end) out.ServiceReviews.push(reviewRow(r, S));
  for (const c of data.claims) {
    const events = [["raised", c.raisedAt], ["acknowledged", c.acknowledgedAt], ["negotiating", c.negotiatingAt], ["closed", c.closedAt]];
    for (const [event, at] of when(events)) out.DamageClaims.push(claimRow(c, event, at, S));
  }
  return out;
}
